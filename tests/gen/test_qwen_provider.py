# SPDX-License-Identifier: Apache-2.0
"""`gen --provider qwen`: Qwen Image on the DashScope compatible-mode endpoint, one endpoint for both directions,
`force_rgba` for transparency. The transport is fake: nothing leaves and nothing is billed.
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
from sprite_gen.gen import base, qwen_provider, retry, xai

KEY = "synthetic-dashscope-key"
URL = "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1/images/generations"


def _png_bytes(*, transparent: bool = True) -> bytes:
    """A PNG whose left half is fully transparent, so a native-alpha run has real alpha to measure."""
    image = Image.new("RGBA", (8, 8), (200, 30, 40, 255))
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
    """DASHSCOPE_API_KEY set and the endpoint answered offline with `replies`, the last one again when they run out."""
    monkeypatch.setenv("DASHSCOPE_API_KEY", KEY)
    monkeypatch.setattr(retry, "_sleep", lambda seconds: None)
    state = {"replies": [(200, {"data": [{"b64_json": _png()}]})], "requests": [], "downloads": []}

    def answer(request, *, timeout):
        if isinstance(request, str):  # a URL an answer handed back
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
    assert gen.run(provider="qwen", prompt="a red potion icon", out=tmp_path / "out.png", report=report,
                   **kwargs) == 0
    return json.loads(report.read_text(encoding="utf-8"))


def test_a_transparent_picture_is_one_request_and_its_charge_is_said_first(tmp_path, api, capsys):
    report = _run(tmp_path, transparent=True)
    request, = api["requests"]
    assert request.full_url == URL
    headers = {name.lower(): value for name, value in request.header_items()}
    assert headers["authorization"] == f"Bearer {KEY}"
    assert _sent(api) == {"model": "qwen-image-3.5", "prompt": "a red potion icon", "n": 1,
                          "size": "1024x1024", "force_rgba": True}
    assert report["provider"] == "qwen" and report["model"] == "qwen-image-3.5"
    assert report["transparent"] is True and report["alpha"]["strategy"] == "native"
    # the charge is on stderr before the request, never only on the invoice
    said = capsys.readouterr().err
    assert f"[gen] qwen: running on {qwen_provider.AUTH_ENV}" in said and "per-call API charge" in said


def test_without_transparency_no_alpha_is_asked_for(tmp_path, api):
    report = _run(tmp_path)
    assert _sent(api) == {"model": "qwen-image-3.5", "prompt": "a red potion icon", "n": 1, "size": "1024x1024"}
    assert report["transparent"] is False and report["alpha"] is None


def test_a_reference_goes_to_the_same_endpoint_as_a_data_url(tmp_path, api):
    reference = tmp_path / "ref.png"
    reference.write_bytes(_png_bytes())
    _run(tmp_path, ref=[reference], aspect_ratio="16:9")
    request, = api["requests"]
    assert request.full_url == URL and "/images/edits" not in request.full_url
    body = _sent(api)
    assert body["size"] == "1280x720" and "force_rgba" not in body
    assert body["image"].startswith("data:image/png;base64,")
    assert "consistent_edit" not in body


def test_a_url_answer_is_downloaded_and_published(tmp_path, api):
    api["replies"] = [(200, {"data": [{"url": "https://cdn.example.test/qwen-1.png"}]})]
    report = _run(tmp_path, transparent=True)
    assert api["downloads"] == ["https://cdn.example.test/qwen-1.png"]
    assert report["out"].endswith("out.png") and Image.open(tmp_path / "out.png").getbands()[-1] == "A"


def test_a_rejected_key_names_the_variable(tmp_path, api):
    api["replies"] = [(401, {"error": {"code": "invalid_api_key", "message": "Invalid API-key provided."}})]
    with pytest.raises(SystemExit, match="credential DASHSCOPE_API_KEY rejected"):
        _run(tmp_path)


def test_a_rate_limit_is_asked_again_once_then_refused(tmp_path, api):
    api["replies"] = [(429, {"error": {"code": "rate_limit", "message": "slow down"}}),
                      (429, {"error": {"code": "rate_limit", "message": "slow down"}})]
    with pytest.raises(SystemExit, match=r"\(HTTP 429\)"):
        _run(tmp_path)
    assert len(api["requests"]) == retry.ASKS_AGAIN + 1  # the first send plus the two it may send again


def test_no_key_refuses_loudly(tmp_path, monkeypatch):
    monkeypatch.delenv("DASHSCOPE_API_KEY", raising=False)
    with pytest.raises(base.ProviderCannotRun, match="DASHSCOPE_API_KEY is not set"):
        _run(tmp_path)


def test_the_address_variable_moves_the_call(tmp_path, api, monkeypatch):
    monkeypatch.setenv("SPRITE_GEN_QWEN_BASE_URL", "http://127.0.0.1:9/compatible-mode/v1")
    _run(tmp_path)
    assert api["requests"][-1].full_url == "http://127.0.0.1:9/compatible-mode/v1/images/generations"


@pytest.mark.parametrize("kwargs, said", [
    ({"resolution": "2k"}, "grok Imagine's vocabulary"),
    ({"quality": "high"}, "not a knob of this endpoint"),
    ({"size": "100x100"}, "below"),
    ({"aspect_ratio": "1:2"}, "has no size here"),
    ({"prompt": "  "}, "empty prompt"),
])
def test_what_this_endpoint_cannot_do_is_refused_offline(tmp_path, api, kwargs, said):
    kwargs.setdefault("prompt", "a red potion icon")
    with pytest.raises(SystemExit, match=said):
        gen.run(provider="qwen", out=tmp_path / "out.png", **kwargs)
    assert api["requests"] == []  # nothing was sent, so nothing was billed


def test_it_runs_only_where_the_user_put_it(monkeypatch):
    monkeypatch.setenv("DASHSCOPE_API_KEY", KEY)
    monkeypatch.setattr(gen, "_codex_available", lambda: (False, "not signed in"))
    with pytest.raises(base.CodexUnavailableAsk) as asked:
        gen.resolve_default_provider()
    assert "qwen" not in asked.value.question["choices"]
    monkeypatch.setenv(gen.PROVIDER_ORDER_ENV, "codex,qwen")
    assert gen.resolve_default_provider()[0] == "qwen"
    assert qwen_provider.QwenProvider.name in gen.PROVIDERS
    assert qwen_provider.QwenProvider.transparency == base.TRANSPARENCY_NATIVE
