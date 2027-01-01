# SPDX-License-Identifier: Apache-2.0
"""`--provider openai` is the engine's OpenAI-compatible route, proved against a real local endpoint.

The task's second provider is "OpenAI-compatible: endpoint, auth and model all come from configuration".
In this engine that is not a ninth provider — it is the `openai` adapter with
`SPRITE_GEN_OPENAI_BASE_URL` pointing somewhere else, which is why no adapter was added for it. This
file pins that claim instead of asserting it: a real HTTP server on a free loopback port answers the
Images API, and `gen.run` is driven end to end through the CLI's own transport, key handling and alpha
verification. Nothing reaches the network and nothing is billed.

What each test proves:

- a text-to-image run reaches `<base>/images/generations` with `background: transparent` and
  `output_format: png`, and the published file is a real RGBA PNG whose alpha the engine measured;
- an edit with a `--ref` reaches `<base>/images/edits` as multipart on the same configured base;
- a compatible server that ignores the transparent switch (it answers RGB) makes the run fail rather
  than publish an opaque picture — the endpoint's promise is measured, never believed.
"""
from __future__ import annotations

import base64
import http.server
import io
import json
import threading
import urllib.parse

import pytest
from PIL import Image

from sprite_gen import gen

KEY = "synthetic-compat-key"
PROMPT = "a red potion icon"


def fixture_png(*, alpha: bool = True, size: tuple[int, int] = (32, 32)) -> bytes:
    """A figure on a transparent field, or the same figure on an opaque one (what a server ignoring
    `background: transparent` answers)."""
    width, height = size
    if alpha:
        image = Image.new("RGBA", size, (0, 0, 0, 0))
        subject = (210, 45, 45, 255)
    else:
        image = Image.new("RGB", size, (250, 250, 250))
        subject = (210, 45, 45)
    for x in range(width // 4, width - width // 4):
        for y in range(height // 4, height - height // 4):
            image.putpixel((x, y), subject)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


class Endpoint:
    """A stand-in for an OpenAI-shaped images API on 127.0.0.1, keeping every request it answered."""

    def __init__(self, *, png: bytes) -> None:
        self.png = png
        self.requests: list[dict] = []
        self._server: http.server.ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    def __enter__(self) -> "Endpoint":
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args) -> None:  # noqa: D401 - silence the test run
                return

            def do_POST(self) -> None:  # noqa: N802 - http.server's own name
                length = int(self.headers.get("content-length") or 0)
                body = self.rfile.read(length) if length else b""
                split = urllib.parse.urlsplit(self.path)
                outer.requests.append({
                    "path": split.path,
                    "content_type": self.headers.get("content-type", ""),
                    "authorization": self.headers.get("authorization", ""),
                    "body": body,
                })
                payload = json.dumps({
                    "created": 1,
                    "data": [{"b64_json": base64.b64encode(outer.png).decode()}],
                    "usage": {"input_tokens": 10, "output_tokens": 100},
                }).encode()
                self.send_response(200)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self._server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
        if self._thread is not None:
            self._thread.join(timeout=5)

    @property
    def base_url(self) -> str:
        assert self._server is not None
        return f"http://127.0.0.1:{self._server.server_port}/v1"

    def json_body(self, index: int = 0) -> dict:
        return json.loads(self.requests[index]["body"] or b"{}")


@pytest.fixture
def keys(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    return KEY


def run(provider: str, out, **kwargs):
    """`gen.run` with the parser's own defaults, as the CLI calls it."""
    return gen.run(provider=provider, prompt=kwargs.pop("prompt", PROMPT), out=out, **kwargs)


def test_text_to_image_goes_to_the_configured_endpoint(monkeypatch, keys, tmp_path, capsys):
    with Endpoint(png=fixture_png()) as endpoint:
        monkeypatch.setenv("SPRITE_GEN_OPENAI_BASE_URL", endpoint.base_url)
        out = tmp_path / "still.png"
        code = run("openai", out, transparent=True, size="1024x1024", model="some-served-model")
    assert code == 0
    # `gen.run` is the CLI: its report is the JSON it printed, which is what a host reads.
    report = json.loads(capsys.readouterr().out)

    assert len(endpoint.requests) == 1, endpoint.requests
    asked = endpoint.requests[0]
    assert asked["path"] == "/v1/images/generations"
    assert asked["authorization"] == f"Bearer {KEY}"
    body = endpoint.json_body()
    assert body["model"] == "some-served-model"
    assert body["background"] == "transparent"
    assert body["output_format"] == "png"
    assert body["size"] == "1024x1024"

    # The engine measured the alpha it was handed instead of trusting the request it sent.
    assert out.is_file()
    with Image.open(out) as published:
        assert published.mode == "RGBA"
        assert published.getchannel("A").getextrema()[0] == 0
    assert report["alpha"]["strategy"] == "native"
    assert report["alpha"]["alpha_zero_pct"] > 0
    assert report["provider"] == "openai"


def test_an_edit_goes_to_edits_on_the_same_base(monkeypatch, keys, tmp_path):
    reference = tmp_path / "ref.png"
    reference.write_bytes(fixture_png())
    with Endpoint(png=fixture_png()) as endpoint:
        monkeypatch.setenv("SPRITE_GEN_OPENAI_BASE_URL", endpoint.base_url)
        run("openai", tmp_path / "edited.png", ref=[reference], transparent=True)

    asked = endpoint.requests[0]
    assert asked["path"] == "/v1/images/edits"
    assert asked["content_type"].startswith("multipart/form-data; boundary=")
    # The adapter sends references as repeated `image[]` parts, in order (openai_provider._multipart_request).
    assert b'name="image[]"' in asked["body"]
    assert b'name="prompt"' in asked["body"]


def test_an_endpoint_that_ignores_transparency_fails_loudly(monkeypatch, keys, tmp_path):
    """No alpha, no publication: a compatible server that answers RGB is not a transparent provider."""
    out = tmp_path / "opaque.png"
    with Endpoint(png=fixture_png(alpha=False)) as endpoint:
        monkeypatch.setenv("SPRITE_GEN_OPENAI_BASE_URL", endpoint.base_url)
        with pytest.raises(SystemExit) as refused:
            run("openai", out, transparent=True)

    assert "alpha" in str(refused.value).lower()
    assert not out.exists(), "an opaque picture must not be published as a transparent one"
