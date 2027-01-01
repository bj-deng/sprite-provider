# SPDX-License-Identifier: Apache-2.0
"""The pieces the two OpenAI-shaped image endpoints share: Qwen (DashScope compatible mode) and Doubao (Ark).

Both answer `{"data": [{"b64_json" | "url": ...}]}`, take a reference as a data URL in `image`, and hand back a URL
a picture can be fetched from. Written once here, so the two adapters keep only what is genuinely different: their
field names, their size vocabulary and their transparency switch.

Neither of them becomes a "generic OpenAI-compatible provider": a field one endpoint documents and the other does
not (Qwen's `force_rgba`, Doubao's `background` + `output_format`) is never sent to the one that does not, which is
the whole point of one adapter per vendor.
"""
from __future__ import annotations

import base64
import binascii
from pathlib import Path
from typing import Any

from . import address, xai
from .base import GEN_TIMEOUT_SECONDS, publish_png, read_reference


def data_url(path: Path, *, label: str) -> str:
    """A reference image as a data URL, the form both endpoints take beside a JSON body."""
    mime, data = read_reference(path, label=label)
    return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"


def items(reply: Any) -> list[dict]:
    """The pictures of an answer: the OpenAI shape's `data`, or the native `output.results` DashScope answers with."""
    if not isinstance(reply, dict):
        return []
    data = reply.get("data")
    if isinstance(data, list) and data:
        return [item for item in data if isinstance(item, dict)]
    output = reply.get("output")
    results = output.get("results") if isinstance(output, dict) else None
    if isinstance(results, list):
        return [item for item in results if isinstance(item, dict)]
    return []


def download(provider: str, url: str, *, label: str, deadline: float | None) -> bytes:
    """The bytes behind a URL an answer handed back, through `address.fetched` when that base was moved."""
    where = address.fetched(provider, url)
    try:
        with xai.urllib.request.urlopen(where, timeout=xai.time_left(GEN_TIMEOUT_SECONDS, deadline)) as response:
            return xai.read_whole(response, GEN_TIMEOUT_SECONDS, deadline)
    except xai.NO_ANSWER as exc:
        raise xai.no_answer(exc) from exc


def publish(provider: str, item: dict, path: Path, *, label: str, deadline: float | None) -> None:
    """Write the item's picture: inline base64 when the answer carries it, else the URL it points at.

    Every byte goes through `base.publish_png`, so a corrupt or non-image payload fails before anything is
    published, and the raw the engine measures is a PNG it decoded itself.
    """
    encoded = item.get("b64_json")
    if isinstance(encoded, str) and encoded:
        try:
            data = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as exc:
            raise SystemExit(f"{label}: response image is invalid; nothing published") from exc
    elif isinstance(item.get("url"), str) and item["url"]:
        data = download(provider, str(item["url"]), label=label, deadline=deadline)
    else:
        raise SystemExit(f"{label}: response carries neither b64_json nor url; nothing published")
    publish_png(data, path, label=label)
