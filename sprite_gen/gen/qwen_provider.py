# SPDX-License-Identifier: Apache-2.0
"""Qwen image generation on the DashScope compatible-mode endpoint, with an API key and no login.

One `POST /images/generations` with `DASHSCOPE_API_KEY`; Beijing region by default, and `SPRITE_GEN_QWEN_BASE_URL`
moves the address (docs/gen.md "Provider addresses"). The model, the address and the key belong to one region, so
they are one configuration: this adapter reads all three and refuses rather than guessing a region.

One endpoint serves both directions, as the compatible mode is documented to: a body with no `image` is
text-to-image, a body with `image` (the reference as a data URL) is image-to-image. `/images/edits` does not exist
here — calling it would reach a different model family, so this adapter never builds that URL.

Transparency is native: `force_rgba: true` makes the endpoint answer an RGBA PNG. It is mutually exclusive with
`consistent_edit`, which this adapter therefore never sends, and it needs no sentence in the prompt — the prompt
goes exactly as the engine wrote it. What the bytes really hold is still `chroma.verify_native_alpha`'s answer
downstream, never this adapter's word.

Billed per call, so it runs only when the user chose it: named by `--provider qwen`, or put in a provider order or
SPRITE_GEN_DEFAULT_PROVIDER by them (docs/gen.md "Qwen API"). Every call says the charge on stderr before it leaves.
No fallback to another key or provider: a missing credential, a rejected key or a failed request is the outcome;
`retry` says which refusals are sent again.

Field shapes below are the task's specification for this endpoint (endpoint, model, `force_rgba`, the shared
text/image endpoint, `consistent_edit` exclusivity). Anything the live endpoint answers differently is a wrong fact
in `_fields` here, to be corrected the first time a real key is used — `tests/gen/test_qwen_provider.py` pins the
body this adapter builds, so the correction is one small diff, not a hunt.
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
    PROVIDER_QWEN,
    TRANSPARENCY_NATIVE,
    GenRequest,
    ProviderCannotRun,
    ProviderRun,
    announce_api_billing,
    env_api_key,
)

WHO = "qwen-gen"
AUTH_ENV = "DASHSCOPE_API_KEY"
AUTH_SOURCE_API_KEY = AUTH_ENV
DEFAULT_MODEL = "qwen-image-3.5"
ENDPOINT = "/images/generations"
# One reference per request: the compatible-mode edit takes `image`, one picture, not a list.
MAX_REFS = 1
# `--size` as the endpoint documents it: either a pixel `WIDTHxHEIGHT` or a tier name.
SIZE_TIERS = ("1K", "2K")
# `--aspect-ratio` -> a pixel size whose sides are multiples of 32 and whose ratio is exactly the asked one, so the
# shape a caller asks for is the shape billed. A ratio with no entry is refused, never rounded to a neighbour.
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
SIZE_MIN_SIDE = 256
NO_VISION = f"{WHO}: sprite-gen makes pictures with the DashScope endpoint and asks it to read none, so {{what}} cannot run on it"

_SIZE_PATTERN = re.compile(r"([0-9]+)\s*[x*]\s*([0-9]+)", re.IGNORECASE)


def resolve_credential(env: dict[str, str] | None = None) -> str:
    """The DashScope API key (`base.env_api_key`), or a refusal naming the variable that is missing."""
    key = env_api_key(AUTH_ENV, env, who=WHO, also=". It must belong to the region the address names.")
    if key:
        return key
    raise ProviderCannotRun(
        f"{WHO}: no DashScope credential — {AUTH_ENV} is not set.\n"
        f"  export {AUTH_ENV}=<your DashScope API key> (bailian.console.aliyun.com). The key, the model and "
        f"{address.PROVIDERS[address.QWEN].env} must belong to the same region.",
        cause=CAUSE_LOGIN, said=f"{AUTH_ENV} is not set",
    )


def check_size(size: str, aspect_ratio: str | None = None) -> str:
    """`size` as it is sent: a documented tier, or `WIDTHxHEIGHT` with both sides at least `SIZE_MIN_SIDE`. A size
    whose shape contradicts the `aspect_ratio` also given is refused, not silently reshaped."""
    if not isinstance(size, str) or not size.strip():
        raise SystemExit(f"{WHO}: empty --size")
    text = size.strip()
    if text.upper() in SIZE_TIERS:
        if aspect_ratio not in (None, "", "auto"):
            raise SystemExit(f"{WHO}: give either --size {text} or --aspect-ratio {aspect_ratio}, not both")
        return text.upper()
    matched = _SIZE_PATTERN.fullmatch(text)
    if matched is None:
        raise SystemExit(f"{WHO}: size {size!r} is neither WIDTHxHEIGHT in pixels nor one of "
                         f"{', '.join(SIZE_TIERS)}")
    width, height = int(matched[1]), int(matched[2])
    if width < SIZE_MIN_SIDE or height < SIZE_MIN_SIDE:
        raise SystemExit(f"{WHO}: size {size!r} is below {SIZE_MIN_SIDE} on a side")
    if aspect_ratio not in (None, "", "auto"):
        ratio = re.fullmatch(r"([0-9]+):([0-9]+)", aspect_ratio)
        if ratio is None:
            raise SystemExit(f"{WHO}: aspect ratio {aspect_ratio!r} is not W:H")
        ratio_w, ratio_h = int(ratio[1]), int(ratio[2])
        if width * ratio_h != height * ratio_w:
            raise SystemExit(f"{WHO}: size {size!r} is not aspect ratio {aspect_ratio!r}; "
                             "give one of them, or two that agree")
    return text


def _size(request: GenRequest) -> str:
    if request.size is not None:
        return check_size(request.size, request.aspect_ratio)
    if request.aspect_ratio is None:
        return DEFAULT_SIZE
    if request.aspect_ratio in SIZES:
        return SIZES[request.aspect_ratio]
    raise SystemExit(f"{WHO}: aspect ratio {request.aspect_ratio!r} has no size here; "
                     f"expected one of {', '.join(SIZES)}, or --size")


def _fields(request: GenRequest) -> dict[str, Any]:
    """The request body, validated offline wherever it can be: nothing is spent before it says yes.

    A knob this endpoint has no field for is refused rather than dropped from a paid call (No Silent Fallback):
    `--resolution` and `--quality` are grok's and gpt-image's words, and a mask is not an `image` edit here.
    """
    if not request.prompt.strip():
        raise SystemExit(f"{WHO}: empty prompt")
    if len(request.refs) > MAX_REFS:
        raise SystemExit(f"{WHO}: at most {MAX_REFS} reference image; this endpoint edits one picture per request")
    if request.resolution is not None:
        raise SystemExit(f"{WHO}: resolution {request.resolution!r} is grok Imagine's vocabulary; "
                         "a size here comes from --size or --aspect-ratio")
    if request.quality is not None:
        raise SystemExit(f"{WHO}: quality {request.quality!r} is not a knob of this endpoint; "
                         "use --size, or another provider")
    if request.mask is not None:
        raise SystemExit(f"{WHO}: this endpoint takes no mask; say in the prompt what may change")
    body: dict[str, Any] = {
        "model": request.model or DEFAULT_MODEL,
        "prompt": request.prompt,
        "n": 1,
        "size": _size(request),
    }
    if request.native_alpha:
        # The engine's strategy is the only thing that sets this; the prompt is not asked to help.
        body["force_rgba"] = True
    return body


def _ask(url: str, token: str, body: dict) -> tuple[int, Any, Any, int]:
    """POST one request, sent again as `retry` says within GEN_TIMEOUT_SECONDS from the first send."""
    deadline = time.monotonic() + GEN_TIMEOUT_SECONDS
    return retry.ask(
        lambda: (*xai.http_json("POST", url, token, body, timeout=GEN_TIMEOUT_SECONDS, deadline=deadline), None),
        provider=address.QWEN,
        who="qwen",
        label="gen",
        kind=refusal.provider_code,
        deadline=deadline,
    )


class QwenProvider:
    name = PROVIDER_QWEN
    # `force_rgba: true` returns an RGBA PNG; what it holds is measured downstream (`chroma.verify_native_alpha`).
    transparency = TRANSPARENCY_NATIVE

    def inspect_facing(self, path: Path, workdir: Path) -> tuple[str, dict]:
        raise SystemExit(NO_VISION.format(what="the facing check"))

    def inspect_image(self, path: Path, workdir: Path, prompt: str, *, label: str = "vision check") -> tuple[str, dict]:
        raise SystemExit(NO_VISION.format(what=label))

    def generate(self, request: GenRequest, workdir: Path) -> ProviderRun:
        body = _fields(request)
        if request.refs:
            body["image"] = compat_image.data_url(Path(request.refs[0]), label=WHO)
        token = resolve_credential()
        announce_api_billing(self.name, AUTH_ENV, f" (model={body['model']}, size={body['size']}).")
        started = time.monotonic()
        status, reply, _headers, asks = _ask(address.url(address.QWEN, ENDPOINT), token, body)
        # The provider's code goes in front, format-checked; the body it sent goes last, key-masked (refusal.said).
        refused = refusal.read(PROVIDER_QWEN, reply) if status != 200 else None
        if status in (401, 403):
            raise SystemExit(
                f"{WHO}: credential {AUTH_SOURCE_API_KEY} rejected (HTTP {status}){refused.suffix()}; check the key's "
                f"value and that it belongs to the region {address.base(address.QWEN)} serves"
                f"{refusal.said(reply, token)}"
            )
        if refused is not None:
            line = (f"{WHO}: {refused.reason('image request failed')} (HTTP {status}){refused.suffix()}; "
                    f"{retry.tail(asks)}{refusal.said(reply, token)}")
            if status == 402 and retry.act_first(address.QWEN, reply):
                raise ProviderCannotRun(line, cause=CAUSE_USAGE, said=f"HTTP {status}{refused.suffix()}")
            raise SystemExit(line)
        items = compat_image.items(reply)
        if len(items) != 1:
            raise SystemExit(f"{WHO}: expected exactly one image in the response (got {len(items)}); "
                             "nothing published")
        compat_image.publish(PROVIDER_QWEN, items[0], request.raw, label=WHO,
                             deadline=time.monotonic() + GEN_TIMEOUT_SECONDS)
        usage = reply.get("usage") if isinstance(reply, dict) else None
        return ProviderRun(
            provider=self.name,
            elapsed_seconds=time.monotonic() - started,
            model=body["model"],
            extra={
                "auth_source": AUTH_SOURCE_API_KEY,
                "transport": "dashscope-compatible-mode",
                "endpoint": ENDPOINT,
                "size": body["size"],
                "force_rgba": bool(body.get("force_rgba")),
                "image_to_image": bool(request.refs),
                **({"usage": usage} if isinstance(usage, dict) else {}),
            },
        )
