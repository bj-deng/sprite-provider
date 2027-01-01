# SPDX-License-Identifier: Apache-2.0
"""`gen --provider doubao`: Doubao Seedream on Volcengine Ark, transparency by `background` + `output_format`, and a
`size` that stays in Seedream's own tiers. The transport is fake: nothing leaves and nothing is billed.
"""
from __future__ import annotations

import base64
import io
import json
import urllib.error

import pytest
from PIL import Image

from http_answer import Answer
from sprite_gen import gen
from sprite_gen.gen import base, doubao_provider, retry, xai

KEY = "synthetic-ark-key"
URL = "https://ark.cn-beijing.volces.com/api/v3/images/generations"


def _png_bytes(*, transparent: bool = True) -> bytes:
    image = Image.new("RGBA", (8, 8), (30, 90, 200, 255))
    if transparent:
        for x in range(4):
            for y in range(8):
                image.putpixel((x, y), (0, 0, 0, 0))
    data = io.BytesIO()
    image.save(data, format="PNG")
    return data.getvalue()


def _png() -> str:
    return base64.b64encode(_png_bytes()).decode()


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setenv("ARK_API_KEY", KEY)
    monkeypatch.setattr(retry, "_sleep", lambda seconds: None)
    state = {"replies": [(200, {"data": [{"b64_json": _png()}]})], "requests": [], "downloads": []}

    def answer(request, *, timeout):
        if isinstance(request, str):
            state["downloads"].append(request)
            return Answer(_png_bytes())
        state["requests"].append(request)
        status, body = state["replies"][min(len(state["requests"]), len(state["replies"])) - 1]
        if status != 200:
            raise urllib.error.HTTPError(request.full_url, status, "error", {}, Answer(body, status=status))
        return Answer(body)

    monkeypatch.setattr(xai.urllib.request, "urlopen", answer)
    return state


def _sent(api) -> dict:
    return json.loads(api["requests"][-1].data)


def _run(tmp_path, **kwargs) -> dict:
    report = tmp_path / "out.json"
    assert gen.run(provider="doubao", prompt="a red potion icon", out=tmp_path / "out.png", report=report,
                   **kwargs) == 0
    return json.loads(report.read_text(encoding="utf-8"))


def test_transparency_is_background_plus_png_not_force_rgba(tmp_path, api, capsys):
    report = _run(tmp_path, transparent=True)
    request, = api["requests"]
    assert request.full_url == URL
    headers = {name.lower(): value for name, value in request.header_items()}
    assert headers["authorization"] == f"Bearer {KEY}"
    body = _sent(api)
    assert body == {"model": "doubao-seedream-5-5-261028", "prompt": "a red potion icon", "n": 1,
                    "size": "1024x1024", "background": "transparent", "output_format": "png"}
    # the other vendor's switch never travels here
    assert "force_rgba" not in body and "consistent_edit" not in body
    assert report["provider"] == "doubao" and report["alpha"]["strategy"] == "native"
    said = capsys.readouterr().err
    assert f"[gen] doubao: running on {doubao_provider.AUTH_ENV}" in said and "per-call API charge" in said


def test_a_resolution_becomes_a_seedream_tier(tmp_path, api):
    _run(tmp_path)
    assert _sent(api)["size"] == "1024x1024"
    _run(tmp_path, resolution="2k")
    assert _sent(api)["size"] == "2K"
    _run(tmp_path, size="1K")
    assert _sent(api)["size"] == "1K"


def test_a_reference_is_a_data_url_on_the_same_endpoint(tmp_path, api):
    reference = tmp_path / "ref.png"
    reference.write_bytes(_png_bytes())
    _run(tmp_path, ref=[reference], size="1536x1024")
    assert api["requests"][-1].full_url == URL
    body = _sent(api)
    assert body["size"] == "1536x1024" and body["image"].startswith("data:image/png;base64,")
    assert "background" not in body and "force_rgba" not in body


def test_a_url_answer_is_downloaded_and_published(tmp_path, api):
    api["replies"] = [(200, {"data": [{"url": "https://ark-result.example.test/1.png"}]})]
    _run(tmp_path, transparent=True)
    assert api["downloads"] == ["https://ark-result.example.test/1.png"]
    assert Image.open(tmp_path / "out.png").getbands()[-1] == "A"


def test_a_rejected_key_names_the_variable(tmp_path, api):
    api["replies"] = [(401, {"error": {"code": "AuthenticationError", "message": "invalid api key"}})]
    with pytest.raises(SystemExit, match="credential ARK_API_KEY rejected"):
        _run(tmp_path)


def test_no_key_refuses_loudly(tmp_path, monkeypatch):
    monkeypatch.delenv("ARK_API_KEY", raising=False)
    with pytest.raises(base.ProviderCannotRun, match="ARK_API_KEY is not set"):
        _run(tmp_path)


@pytest.mark.parametrize("kwargs, said", [
    ({"resolution": "1.5k"}, "has no Seedream tier"),
    ({"quality": "xhigh"}, "not a knob of this endpoint"),
    ({"size": "1024x1024", "resolution": "2k"}, "not both"),
    ({"aspect_ratio": "1:2"}, "has no size here"),
])
def test_what_this_endpoint_cannot_do_is_refused_offline(tmp_path, api, kwargs, said):
    with pytest.raises(SystemExit, match=said):
        gen.run(provider="doubao", prompt="a red potion icon", out=tmp_path / "out.png", **kwargs)
    assert api["requests"] == []


def test_it_runs_only_where_the_user_put_it(monkeypatch):
    monkeypatch.setenv("ARK_API_KEY", KEY)
    monkeypatch.setattr(gen, "_codex_available", lambda: (False, "not signed in"))
    with pytest.raises(base.CodexUnavailableAsk) as asked:
        gen.resolve_default_provider()
    assert "doubao" not in asked.value.question["choices"]
    monkeypatch.setenv(gen.PROVIDER_ORDER_ENV, "codex,doubao")
    assert gen.resolve_default_provider()[0] == "doubao"
    assert doubao_provider.DoubaoProvider.transparency == base.TRANSPARENCY_NATIVE
