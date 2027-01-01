# OpenAI-compatible endpoints — one route, two layers

"OpenAI-compatible" is not a vendor. It is the OpenAI Images API shape (`POST <root>/images/generations`,
`POST <root>/images/edits`, `Authorization: Bearer <key>`, an answer of `data[].b64_json` or `data[].url`),
spoken by OpenAI itself, by local servers (a Stable Diffusion shim, vLLM, LM Studio), and by company
gateways. The point of supporting it is that a local server costs nothing per call and a hosted one bills
per call — and only the configuration knows which this is.

## Python engine: `--provider openai`, moved by its base URL

There is deliberately **no ninth adapter** for this. The `openai` adapter already sends the documented
Images API requests, and `SPRITE_GEN_OPENAI_BASE_URL` already moves its address
([provider addresses](gen.md#provider-addresses)), so pointing it at another compatible server is a
configuration change, not a code change:

```bash
# a local server that needs no real key (it also needs OPENAI_API_KEY set, this adapter has no keyless mode)
SPRITE_GEN_OPENAI_BASE_URL=http://127.0.0.1:7861/v1 OPENAI_API_KEY=local \
  sprite-gen gen --provider openai --prompt "a red potion icon" --transparent --out out.png
```

What it sends for a transparent still: `background: "transparent"`, `output_format: "png"`, `quality`,
`size` and `model` — every one of them pinned by `tests/gen/test_openai_provider.py`. A `--ref` goes to
`/images/edits` as multipart `image[]` parts on the same configured root.

`tests/gen/test_openai_compatible_endpoint.py` proves the claim against a **real HTTP server on
127.0.0.1** (no key, no network, nothing billed):

| Test | What it pins |
|---|---|
| text-to-image | the request reaches `<base>/images/generations` with `background: transparent` + `output_format: png` + the model asked for, and the published PNG is RGBA with alpha the engine measured |
| an edit | the request reaches `<base>/images/edits`, multipart with a boundary, `image[]` and `prompt` parts |
| a server that ignores the switch | the run **fails** instead of publishing an opaque picture — the answer is measured, never believed |

The last row is the rule this whole layer keeps: `background: transparent` is a request, not a promise.

## TypeScript layer: the `openai-compatible` provider

`src/core/providers/openai-compatible.ts`, registered by `bootstrap()` beside `qwen` and `doubao`. Unlike the vendors,
nothing about it is baked in — endpoint, key and model all come from configuration, and the three things
a compatible server may or may not do are **declarations the host makes**, never assumptions:

| Variable | Default | What it decides |
|---|---|---|
| `OPENAI_COMPAT_BASE_URL` | `https://api.openai.com/v1` | the API root; a trailing `/images/generations` is stripped |
| `OPENAI_COMPAT_API_KEY` | — | the bearer key. Missing is a loud `missing-credential`, no request sent |
| `OPENAI_COMPAT_MODEL` | *unset* | unset means the body carries **no** `model` and the server picks; the result then reports `(server default)`, never a guessed id |
| `OPENAI_COMPAT_TRANSPARENT` | `native` | `native` sends `background: "transparent"`; `chroma` sends no background field at all (a switch that would be ignored is not sent); `unsupported` sends neither |
| `OPENAI_COMPAT_EDIT_MODE` | `inline` | `inline`: a reference goes as a data URL in `image` on `/images/generations`; `multipart`: `/images/edits`, as OpenAI documents |
| `OPENAI_COMPAT_SEND_SEED` | off | whether `seed` may be sent. A caller who passed one and did not declare it gets a warning, not a silent drop |
| `OPENAI_COMPAT_OUTPUT_FORMAT` | *unset* | sent as `output_format` when set (a strict gpt-image endpoint needs `png` beside a transparent background) |
| `OPENAI_COMPAT_ALLOW_NO_KEY` | off | `1` lets a local endpoint run without a key. Without it, a missing key stays an error |

Three behaviours worth knowing:

- **Transparency is measured.** After the answer is written, the plugin's own PNG decoder (`src/core/png.ts`)
  reads the alpha channel and counts the fully transparent pixels. No alpha channel → `transparent: false` plus a
  warning naming the variable that fixes it; an alpha channel no pixel uses → the same, because a fourth channel
  is not a transparent background. This is the lesson the live Qwen run paid for (2027-01-01), reused here.
- **The transparent-background sentence is shared.** A prompt that names no transparency gets one
  documented sentence (`openai-shaped.ts` `TRANSPARENT_SENTENCE`), reported in `warnings`.
- **`negative_prompt` is a warning, not a feature.** `negativePrompt` is sent as `negative_prompt` with a
  warning, because a strict OpenAI endpoint has no such field. Nothing is dropped silently either way.

## Verification, at zero cost

| Command | What it proves | Cost |
|---|---|---|
| `python3 -m pytest tests/gen/test_openai_compatible_endpoint.py -q` | the Python route end to end over real HTTP | 0 |
| `npm run check:plumbing` | 50 checks: the request shape of both TS providers, including the compatible one's declarations, refusals and the RGB answer | 0 |
| `npm run verify:compat` | the TS provider through a loopback stub answering a real transparent PNG; prints `hasAlpha`, channels and the transparent-pixel ratio | 0 |
| `OPENAI_COMPAT_BASE_URL=... npm run verify:compat` | the same script against a real configured endpoint (mode says `live`) | the endpoint's price |

The stub mode says, in its own output, that it proves the plumbing and the alpha measurement and nothing
about a model. It is not a substitute for one live run against whatever endpoint you intend to use.

## Limits

- A strict OpenAI endpoint refuses `--mask` on the TS provider (no mask parameter is sent); the Python
  `openai` adapter does support `--mask`, on its edits path only.
- `quality`, `resolution` and `seed` mean whatever the server behind the endpoint decides. The TS provider
  refuses to pretend otherwise; the Python `openai` adapter validates them against the gpt-image rules and
  therefore expects an endpoint that follows them.
- A compatible server that answers a URL instead of base64 is handled by both layers (`data[].url` is
  fetched); a server that answers a different JSON shape is a `bad-response`, not a guess.
