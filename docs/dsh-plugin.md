# The DSH plugin — image generation as DeepSeek Harness tools

`src/hosts/dsh/index.ts` is a cordis plugin that puts the UniImage provider layer into the DeepSeek
Harness. It is a **host**, and that is the whole point of it: it reads credentials from a DSH config and
registers tools that call `src/core`. It never builds a vendor request, never calls `fetch`, and never
imports a provider transport — so a new provider reaches DSH without touching this file.

## Plugin shape

| Export | Value |
|---|---|
| `name` | `dsh-sprite-provider` |
| `inject` | `["tools"]` — `ctx.tools` must exist before a tool can be registered |
| `withDefaults(input)` | fills and normalises every default below in one place (`CONFIG_DEFAULTS`), dropping unknown provider names |
| `apply(ctx, config)` | registers the providers, then the tools through `ctx.effect(() => ctx.tools.register(...))` |
| default | the same as an object, for a host that does not load named exports |

There is no `Config` export: `@deepseek-ai/schemastery` is not in the profile either, so the plugin carries
its own defaults (`CONFIG_DEFAULTS` / `withDefaults` in `src/hosts/dsh/index.ts`) instead of a schema object.

Real signatures used here (`@deepseek-ai/dsh-tools@0.4.0-rc.2`, `@deepseek-ai/cordis@4.3.0`):
`ctx.tools.register(defineTool({ name, description, parameters, output, execute }))` returning a disposer.
The task's sketch called `resolveProvider(...)` and returned a string; the shipped API wants a canonical
output value plus a `render`, which is what this plugin does.

## Configuration

There are two doors into the same settings. The **settings page** (below) is the one to recommend; the
YAML entry is what a profile can carry without any UI.

```yaml
- name: dsh-sprite-provider
  config:
    providers: [qwen, doubao, openai-compatible]
    dashscopeApiKey: ""            # empty: DASHSCOPE_API_KEY from the environment
    qwenBaseUrl: ""                # empty: the Beijing compatible-mode root
    qwenModel: ""                  # empty: qwen-image-3.5
    doubaoApiKey: ""               # empty: ARK_API_KEY
    openaiCompatibleBaseUrl: http://127.0.0.1:7861/v1
    openaiCompatibleApiKey: local  # empty: OPENAI_COMPAT_API_KEY
    openaiCompatibleModel: ""      # empty: the body carries no `model`
    outputDir: ""                  # empty: <cwd>/output
    timeoutMs: 0                   # 0 keeps the provider's own timeout
```

Rules the config keeps:

- **No key is ever written in the file or the repository.** A config field wins; an empty one falls back to
  the vendor's own environment variable; a missing one is the provider's loud `missing-credential` **per
  call**, never a silent fallback to another provider or another key. `dashscopeApiKey` / `doubaoApiKey` /
  `openaiCompatibleApiKey` are declared `role("secret")`, so a config UI renders them masked.
- **The variable is read live, not just at startup.** `process.env` is a snapshot taken when the app starts,
  and "install the plugin, then discover it wants a key" is the order a first-time user hits: the variable
  they just set stays invisible and the page keeps saying 未设置 until they restart. `src/core/userenv.ts`
  therefore looks at the snapshot first and then at the Windows user environment
  (`reg query HKCU\Environment`), which is where `setx` and the system-properties dialog write. A variable set
  a second ago is usable a second later, with nothing written anywhere. The snapshot still wins: that is what
  the process is actually running with. Off Windows, or when `reg` is unavailable, only the snapshot exists —
  exactly the behaviour before this file.
- **Registering is free.** No key is read at load time; a key is read when a call is made, so a plugin that
  registers three providers and only uses one never fails on the other two.
- **`providers` is a real choice**: names are filtered to the known ones, and a list that filters down to
  nothing means "enable everything" rather than "enable none".

## The settings page (and why a bundle needs one written by hand)

The harness renders an automatic form only for its own plugins. A third-party bundle gets **slots**, and the
one that *is* the plugin page's 设置 tab is `plugins.bundle.config`, keyed by the installed package name:

```js
slots.inject("plugins.bundle.config", () => slots.register({
  name: "plugins.bundle.config",
  key: "sprite-provider",          // the package name, not the plugin id
  inject: () => ({}),
}, MyPanel));                       // rendered inside the plugin's 设置 tab
```

`src/hosts/dsh/client.js` is that panel, hand-written in the harness's module format
(`window.__ModuleLoader__.load({ id, factory })`, `require("react")`, `require("react/jsx-runtime")`) — no
bundler, no build step beyond copying the file into `dist/`. It registers four views of one component:

| Slot | Key / id | What it renders |
|---|---|---|
| `plugins.bundle.config` | `sprite-provider` | the plugin page's 设置 tab |
| `plugins.bundle.config` | `dsh-sprite-provider` | same, for a profile that holds the plugin id as the name |
| `settings.section` | `sprite-provider` | the same panel in the app-level settings list |
| `plugins.bundle.activation` | `sprite-provider` | the one-line summary in the plugin list |

`package.json` declares it: `"dsh": { "client": { "platform": "web", "inject": [] } }` and
`"exports": { "./client": "./dist/hosts/dsh/client.js" }`.

Data comes from three host routes, registered on the harness's `connection.fetch` registry (the host never
talks to a vendor itself):

| Route | Answers |
|---|---|
| `GET /api/sprite-provider/config` | the settings, every key masked |
| `POST /api/sprite-provider/config` | saves a **patch**, merges it into `~/.dsh/sprite-provider.config.json`, returns the merged settings |
| `POST /api/sprite-provider/test` | `GET <base>/models` with the key: reachable or not, **no image, no bill** |

`GET /config` answers with more than what the file holds. Each provider carries the mask of the key a call
would actually use — file, then the profile's YAML, then the environment variable — plus `apiKeySet` so the
page can tell "nothing configured" from "configured, and here is a fingerprint of it", and the endpoint and
model in effect together with `baseUrlInherited` / `modelInherited`. The page draws that mask as text inside
the same box that would take a new key, which is why it can be made unselectable (`user-select: none`); an
`<input value>` would be copyable. Pressing「更换」swaps that box for an input in place, so one field never
turns into two. The defaults it draws use the same input style as a saved value, only dimmer, and a save sends
an endpoint or model only for the boxes someone typed into, so an untouched install never pins today's default
into the file.

**One path, one registration.** The first version registered `/config` twice — once for `GET`, once for
`POST`. The registry refuses the second registration on the same path, the route loop caught that refusal to
keep the rest of the page alive, and the result was a page whose reads worked and whose saves answered
`not found`: `saveSettings` never ran, the file was never written, and the panel's fallback re-read the old
in-memory values and reported success. The fix is boring and the test is not: `check:dsh` now runs a fake
`connection.fetch` that throws on a duplicate path+method pair, and asserts the `POST` really lands in the
settings file.

Saving then splits in two, because a save may need to re-register providers (a key changed) or may not (a
frame count changed). The reply is built from the file just written and returned first; a provider-level
change re-registers 400 ms later, off the reply path.

Precedence is per field: **defaults ← the cordis patch ← that JSON file**. A field the file does not
mention keeps whatever the patch said, so the page cannot quietly wipe an install that was configured in
YAML. Every tool call re-reads the file, which is why **saving needs no restart**; a corrupt file is caught
and the last good settings stay in use (`npm run check:settings` pins all of this down, 52 checks).

## The three tools

**`generate_image`** — parameters: `prompt` (required), `provider` (required, one of the three), `transparent`,
`size`, `model`, `referenceImage`, `outputDir`. Returns a canonical object
`{ files, provider, model, transparent, warnings }`; the model-facing render is one text block naming every
file and stating whether the transparency was **measured** (the providers measure it — see
`src/core/providers/openai-compatible.ts`).

A failure is one line carrying the provider's own code, e.g.
`generate_image failed — missing-credential: qwen: no API key. Set DASHSCOPE_API_KEY …`. The provider error
reaches the model intact instead of being flattened into "something went wrong".

**`generate_sprite_sheet`** — an animation sheet, cut and repaired. Parameters: `prompt` (required),
`provider` (required), `frames` (default 8), `layout`, `cols`, `rows`, `frameSize` (default 128), `margin`,
`align`, `action` (`walk|run|idle|attack|jump|cast`, a pose script named cell by cell), `poses`, `anchor`
(draw the character first, then use it as the reference: two billed calls), `normalize` (`height` evens out
frames drawn at different sizes), `alphaFloor`, `defringe`, `size`, `model`, `referenceImage`, `outputDir`,
`name`, `contact`. Returns `{ files, sheet, frames, atlas, atlasJson, frameSize, provider, model, grid,
cellsWithArt, bottoms, overlap, emptyCells, clippedCells, scale, baselineSpread, veilFraction, warnings }`.

The work it does is in `src/core/sheet.ts` and `src/core/sheet-run.ts`, not in the host: the host only
registers the tool and hands the arguments over. [sprite-sheet.md](sprite-sheet.md) owns the contracts.

**`list_image_providers`** — the registry's own capability table (name, transparency, image-to-image, seed,
batch), so a model can pick a provider before it spends anything. It reads `resolve()`/`list()`, so it never
drifts from what is actually registered.

## Verification

`npm run check:dsh` — 61 checks, no DSH process, no key, no network beyond loopback:

| Group | What it pins |
|---|---|
| config | the schema fills the defaults; the three providers are the default; an unknown provider is refused |
| registration | all three tools register, `prompt`/`provider` are required, the provider enum is exactly the three, the registry holds all three |
| a model call | `generate_image.execute(...)` against a loopback compatible endpoint writes a real RGBA PNG under the configured `outputDir`, with one HTTP request made |
| render + list | the canonical value renders the file path and the measured transparency; `list_image_providers` returns the registry's capabilities |
| refusals | a missing key fails with `missing-credential` and sends **no** request |
| the sheet tool | the fake endpoint answers a veiled 3x3 sheet at the requested size; the tool cuts it into nine frames, floors the veil, lands one ground line, writes 13 files, a 288x32 atlas and a rect table, and renders the grid it achieved |
| the boundary | the host source contains no `fetch(`, no vendor address and no provider-transport import |

**What it does not prove:** that `pnpm dsh web --patch` lists `generate_image` in a real DSH's tool picker.
That needs a DSH install, and this repository does not carry one; the checks above stop at the seam where
the DSH tool pipeline takes over (argument validation, the `tools/execute` wrapper, session logging).

## Adding a provider

Write it in `src/core/providers/`, register it in `bootstrap()`, add its name to `PROVIDER_NAMES` here.
Nothing else in the host changes — which is the reason this file has no vendor code in it.

## Installing it into a profile — and the step that is easy to miss

**The normal way is the plugin page:** 插件 → 添加插件 → 安装第三方插件, paste a local folder path (or an npm
name, or a git URL), press 安装 → 立即启用. The installer copies the folder into the profile's `node_modules`
and composes it; that is the whole procedure.

The package has **no runtime dependencies**, so this step is only a file copy plus one entry in the lockfile:
`Packages: +1`, `Done in 1.6s` on the app's own pnpm. Everything the host can resolve nothing of — the PNG
codec, the GIF writer, the config defaults — is compiled into `dist/hosts/dsh/index.js` by
`scripts/bundle-dsh.mjs`, and `dist` imports nothing outside `node:`.

That also settles the old caveat: a **local folder** is linked, not copied (`link:<path>`), and Node resolves
the symlink to a path outside the profile. Until 0.8.0 the package therefore had to carry its own
`node_modules` (`sharp` + its `@img` binary, `@deepseek-ai/schemastery`), or the component read 未运行 and
the settings page went blank after a restart. With zero dependencies there is nothing left to resolve, so a
linked install survives restarts as it is, and the 30 MB of native binaries and the ~24 s install are gone.
An npm or git install behaves the same way.

The rest of this section is the manual path — what the installer does, and what to do when there is no plugin
page to click (another profile, a headless box).

`dsh plugin --profile <name> add file:<path>` **only installs the package**; it forwards its arguments to
pnpm inside the profile directory and writes nothing into the loader. A package is loaded because its name
is in that profile's `dsh.profile.bundles` in `package.json`:

```json
{
  "dependencies": { "sprite-provider": "file:C:/path/to/sprite-provider" },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "sprite-provider"] } }
}
```

Only then does the composed tree contain an entry, and only then does a `cordis.patch.yml` patch targeting
`id: dsh-sprite-provider` land on anything. Miss the bundles line and the install looks successful — the
package is on disk, `import "sprite-provider"` works — while the app registers no tools at all and the
plugin page never lists it. `dsh --profile <name> --dump-config` shows the composed tree for any profile
except the one the Electron app owns; that output is where this is settled: an entry under
`# == sprite-provider, patched by .../cordis.patch.yml`, or nothing.

Two more things that bite in practice:

- **Restart the app.** The tree is composed at startup; a running window keeps its old tool list.
- **Do not run `dsh plugin add/remove` while the app is open.** Replacing `@img/sharp-win32-x64` fails with
  `ERR_PNPM_ENOTEMPTY` because the running app holds the native `.node`, and pnpm can leave that package
  without its `package.json`/`index.cjs` — `sharp` then refuses to load and every tool dies at import.
