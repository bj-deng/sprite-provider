# SPDX-License-Identifier: Apache-2.0
"""Doubao Seedream image generation on Volcengine Ark, with an API key and no login.

One `POST /images/generations` with `ARK_API_KEY`; Beijing region by default, and `SPRITE_GEN_DOUBAO_BASE_URL` moves
the address (docs/gen.md "Provider addresses"). The model, the address and the key belong to one region.

Transparency is native here too, but it is not Qwen's switch: Seedream asks for `background: "transparent"` together
with `output_format: "png"`, since a transparent background is only honoured in a lossless format. Sharing one
"transparent" field name between the two vendors is exactly the assumption this adapter exists to avoid — the
`force_rgba` name is never sent here, and `background` never goes to DashScope.

`size` stays in Seedream's own vocabulary: a tier (`1K`, `2K`) or a pixel `WIDTHxHEIGHT`. `--resolution` maps onto the
tiers (`1k` and `2k`); this adapter never derives a pixel size from a tier name — the service sizes, and a provider
that reshapes an asked-for size is a silent downgrade the report would not show.

Billed per call, so it runs only when the user chose it: named by `--provider doubao`, or put in a provider order or
SPRITE_GEN_DEFAULT_PROVIDER by them (docs/gen.md "Doubao Seedream"). Every call says the charge on stderr before it
leaves. No fallback to another key or provider; `retry` says which refusals are sent again.

Field shapes below are the task's specification for this endpoint (address, model, `background` + `output_format`, the
tier-or-pixels `size`). A live answer that differs is a wrong fact in `_fields` here, corrected the first time a real
key is used — `tests/gen/test_doubao_provider.py` pins the body, so the correction stays one small diff.
"""
from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Any

from . import address, compat_image, refusal, retry, xai
from .base import (
    CAUSE_LOGIN,
    CAUSE_USAGE,
    GEN_TIMEOUT_SECONDS,
    PROVIDER_DOUBAO,
    TRANSPARENCY_NATIVE,
    GenRequest,
    ProviderCannotRun,
    ProviderRun,
    announce_api_billing,
    env_api_key,
)

WHO = "doubao-gen"
AUTH_ENV = "ARK_API_KEY"
AUTH_SOURCE_API_KEY = AUTH_ENV
DEFAULT_MODEL = "doubao-seedream-5-5-261028"
ENDPOINT = "/images/generations"
MAX_REFS = 10
# `size`: Seedream's own tiers, plus a pixel `WIDTHxHEIGHT`.
SIZE_TIERS = ("1K", "1.5K", "2K")
# `--resolution` as the tiers name them. 1.5k has no tier here, so it is refused instead of rounded.
RESOLUTION_TIERS = {"1k": "1K", "1.5k": "1.5K", "2k": "2K"}
BACKGROUND_TRANSPARENT = "transparent"
OUTPUT_FORMAT_PNG = "png"
# `--aspect-ratio` -> a pixel size, sides multiples of 32, the ratio exact. A ratio with no entry is refused.
SIZES = {
    "1:1": "1024x1024",
    "4:3": "1152x864",
    "3:4": "864x1152",
    "16:9": "1280x720",
    "9:16": "720x1280",
    "3:2": "1248x832",
    "2:3": "832x1248",
}
DEFAULT_SIZE = SIZES["1:1"]
# Seedream 5.5's own limits on a pixel size: total pixels from 1280x720 (921,600) to 2880x2880 (8,294,400), and a
# long side at most 16 times the short one.
SIZE_MIN_AREA = 921_600
SIZE_MAX_AREA = 8_294_400
SIZE_MAX_ASPECT = 16
NO_VISION = f"{WHO}: sprite-gen makes pictures with the Ark endpoint and asks it to read none, so {{what}} cannot run on it"

_SIZE_PATTERN = re.compile(r"([0-9]+)\s*[x*]\s*([0-9]+)", re.IGNORECASE)


def resolve_credential(env: dict[str, str] | None = None) -> str:
    """The Ark API key (`base.env_api_key`), or a refusal naming the variable that is missing."""
    key = env_api_key(AUTH_ENV, env, who=WHO, also=". It must belong to the region the address names.")
    if key:
        return key
    raise ProviderCannotRun(
        f"{WHO}: no Ark credential — {AUTH_ENV} is not set.\n"
        f"  export {AUTH_ENV}=<your Volcengine Ark API key> (console.volcengine.com/ark). The key, the model and "
        f"{address.PROVIDERS[address.DOUBAO].env} must belong to the same region.",
        cause=CAUSE_LOGIN, said=f"{AUTH_ENV} is not set",
    )


def check_size(size: str, aspect_ratio: str | None = None) -> str:
    """`size` as it is sent: a Seedream tier, or `WIDTHxHEIGHT` inside the endpoint's pixel limits. A size outside them,
    or one whose shape contradicts the `aspect_ratio` also given, is refused, not silently reshaped."""
    if not isinstance(size, str) or not size.strip():
        raise SystemExit(f"{WHO}: empty --size")
    text = size.strip()
    if text.upper() in SIZE_TIERS:
        if aspect_ratio not in (None, "", "auto"):
            raise SystemExit(f"{WHO}: give either --size {text} or --aspect-ratio {aspect_ratio}, not both")
        return text.upper()
    matched = _SIZE_PATTERN.fullmatch(text)
    if matched is None:
        raise SystemExit(f"{WHO}: size {size!r} is neither WIDTHxHEIGHT in pixels nor one of {', '.join(SIZE_TIERS)}")
    width, height = int(matched[1]), int(matched[2])
    area = width * height
    if area < SIZE_MIN_AREA:
        raise SystemExit(f"{WHO}: size {size!r} is below Seedream's 921,600-pixel floor (1280x720)")
    if area > SIZE_MAX_AREA or width > 2880 or height > 2880:
        raise SystemExit(f"{WHO}: size {size!r} is over Seedream's 8,294,400-pixel ceiling (2880x2880)")
    if max(width, height) > SIZE_MAX_ASPECT * min(width, height):
        raise SystemExit(f"{WHO}: size {size!r} is wider than 16:1; Seedream takes a long side at most 16 times the "
                         "short one")
    if aspect_ratio not in (None, "", "auto"):
        ratio = re.fullmatch(r"([0-9]+):([0-9]+)", aspect_ratio)
        if ratio is None:
            raise SystemExit(f"{WHO}: aspect ratio {aspect_ratio!r} is not W:H")
        if width * int(ratio[2]) != height * int(ratio[1]):
            raise SystemExit(f"{WHO}: size {size!r} is not aspect ratio {aspect_ratio!r}; "
                             "give one of them, or two that agree")
    return f"{width}x{height}"


def _size(request: GenRequest) -> str:
    """`--size`, else the tier `--resolution` names, else the aspect ratio's pixel size, else the default."""
    if request.size is not None and request.resolution is not None:
        raise SystemExit(f"{WHO}: give either --size or --resolution, not both")
    if request.size is not None:
        return check_size(request.size, request.aspect_ratio)
    if request.resolution is not None:
        tier = RESOLUTION_TIERS.get(request.resolution)
        if tier is None:
            raise SystemExit(f"{WHO}: resolution {request.resolution!r} has no Seedream tier; "
                             f"expected one of {', '.join(RESOLUTION_TIERS)}")
        return tier
    if request.aspect_ratio is None:
        return DEFAULT_SIZE
    if request.aspect_ratio in SIZES:
        return SIZES[request.aspect_ratio]
    raise SystemExit(f"{WHO}: aspect ratio {request.aspect_ratio!r} has no size here; "
                     f"expected one of {', '.join(SIZES)}, or --size")


def _fields(request: GenRequest) -> dict[str, Any]:
    """The request body, validated offline wherever it can be."""
    if not request.prompt.strip():
        raise SystemExit(f"{WHO}: empty prompt")
    if len(request.refs) > MAX_REFS:
        raise SystemExit(f"{WHO}: at most {MAX_REFS} reference image per request")
    if request.quality is not None:
        raise SystemExit(f"{WHO}: quality {request.quality!r} is not a knob of this endpoint; "
                         "use --size or --resolution, or another provider")
    if request.mask is not None:
        raise SystemExit(f"{WHO}: this endpoint takes no mask; say in the prompt what may change")
    body: dict[str, Any] = {
        "model": request.model or DEFAULT_MODEL,
        "prompt": request.prompt,
        "n": 1,
        "size": _size(request),
        # Ark writes "AI 生成" into the corner by default; a sprite that carries it is a sprite that has to be redrawn.
        "watermark": False,
    }
    if request.native_alpha:
        # Seedream's own pair, not Qwen's `force_rgba`: transparent background, and a lossless format to keep it.
        body["background"] = BACKGROUND_TRANSPARENT
        body["output_format"] = OUTPUT_FORMAT_PNG
    return body


def _ask(url: str, token: str, body: dict) -> tuple[int, Any, Any, int]:
    """POST one request, sent again as `retry` says within GEN_TIMEOUT_SECONDS from the first send."""
    deadline = time.monotonic() + GEN_TIMEOUT_SECONDS
    return retry.ask(
        lambda: (*xai.http_json("POST", url, token, body, timeout=GEN_TIMEOUT_SECONDS, deadline=deadline), None),
        provider=address.DOUBAO,
        who="doubao",
        label="gen",
        kind=refusal.provider_code,
        deadline=deadline,
    )


class DoubaoProvider:
    name = PROVIDER_DOUBAO
    # `background: transparent` + `output_format: png`; the alpha is measured downstream all the same.
    transparency = TRANSPARENCY_NATIVE

    def inspect_facing(self, path: Path, workdir: Path) -> tuple[str, dict]:
        raise SystemExit(NO_VISION.format(what="the facing check"))

    def inspect_image(self, path: Path, workdir: Path, prompt: str, *, label: str = "vision check") -> tuple[str, dict]:
        raise SystemExit(NO_VISION.format(what=label))

    def generate(self, request: GenRequest, workdir: Path) -> ProviderRun:
        body = _fields(request)
        if request.refs:
            # Seedream 5.5 takes up to ten references in one request; one is a string, more are an array.
            urls = [compat_image.data_url(Path(path), label=WHO) for path in request.refs]
            body["image"] = urls[0] if len(urls) == 1 else urls
        alpha_prompt_added = False
        if body.get("background"):
            body["prompt"], alpha_prompt_added = compat_image.ask_for_alpha(body["prompt"])
        token = resolve_credential()
        announce_api_billing(self.name, AUTH_ENV, f" (model={body['model']}, size={body['size']}).")
        started = time.monotonic()
        status, reply, _headers, asks = _ask(address.url(address.DOUBAO, ENDPOINT), token, body)
        refused = refusal.read(PROVIDER_DOUBAO, reply) if status != 200 else None
        if status in (401, 403):
            raise SystemExit(
                f"{WHO}: credential {AUTH_SOURCE_API_KEY} rejected (HTTP {status}){refused.suffix()}; check the key's "
                f"value and that it belongs to the region {address.base(address.DOUBAO)} serves"
                f"{refusal.said(reply, token)}"
            )
        if refused is not None:
            line = (f"{WHO}: {refused.reason('image request failed')} (HTTP {status}){refused.suffix()}; "
                    f"{retry.tail(asks)}{refusal.said(reply, token)}")
            if status == 402 and retry.act_first(address.DOUBAO, reply):
                raise ProviderCannotRun(line, cause=CAUSE_USAGE, said=f"HTTP {status}{refused.suffix()}")
            raise SystemExit(line)
        items = compat_image.items(reply)
        if len(items) != 1:
            raise SystemExit(f"{WHO}: expected exactly one image in the response (got {len(items)}); "
                             "nothing published")
        compat_image.publish(PROVIDER_DOUBAO, items[0], request.raw, label=WHO,
                             deadline=time.monotonic() + GEN_TIMEOUT_SECONDS)
        usage = reply.get("usage") if isinstance(reply, dict) else None
        return ProviderRun(
            provider=self.name,
            elapsed_seconds=time.monotonic() - started,
            model=body["model"],
            extra={
                "auth_source": AUTH_SOURCE_API_KEY,
                "transport": "volcengine-ark",
                "endpoint": ENDPOINT,
                "size": body["size"],
                "background": body.get("background"),
                "watermark": body["watermark"],
                "alpha_prompt_added": alpha_prompt_added,
                "image_to_image": bool(request.refs),
                **({"usage": usage} if isinstance(usage, dict) else {}),
            },
        )
