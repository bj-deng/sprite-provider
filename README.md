<h1 align="center">sprite-provider</h1>

<p align="center"><b>把 sprite-gen 的出图能力接成 DeepSeek Harness 上的工具：单图、精灵图集、能力表，以及可选的 sprite-gen CLI 后端。</b></p>

<p align="center"><sub>插件名 <code>dsh-sprite-provider</code>，包名 <code>sprite-provider</code>。模型服务按卡片注册：千问 <code>qwen-image-3.5</code> / 豆包 <code>doubao-seedream</code> / 任意 OpenAI 兼容端点（含本机 SDXL）。Python CLI 另支持 codex、grok、openai、higgsfield、antigravity、gemini、qwen、doubao 八个 provider。</sub></p>

这是 [sprite-gen](https://github.com/aldegad/sprite-gen) 的一个 fork：引擎（Python）不动，在它上面加了一层 TypeScript 兼容层和一个 DSH 插件，让**模型自己在对话里调出图**，而不是靠人敲 CLI。

## 装了哪四个工具

| 工具 | 它做什么 | 走哪条路 |
|---|---|---|
| `generate_image` | 一张图：文生图 / 图生图，透明通道实测后写盘 | 模型服务卡片（千问、豆包、OpenAI 兼容） |
| `generate_sprite_sheet` | 一次调用得到**可用的**精灵图集：按画出**实际的列数**切格、清背景、对齐基线、归一尺寸、整批共用一套色板，出 atlas + JSON + GIF 预览 + 测量报告；给 `directions` 就出**四方向整套**（朝右由朝左镜像，不多花一次调用） | 同上 |
| `list_image_providers` | 注册表的实时能力表（谁支持透明、图生图、seed、批量） | 不计费 |
| `sprite_gen_cli` | 调用仓库内的 Python CLI，跑原生工具未覆盖的能力：色度键透明、朝向校验、`compose-atlas`、`cutout` 等。`--provider` 指定后端，名字不在注册表里时在启动子进程前就拒绝并列出可选项 | 八个 provider；千问的 Key 自动注入 `DASHSCOPE_API_KEY` |

每个返回值里的每个数字都是**量出来的**：空格数、裁切数、对齐前后的基线漂移、被清成 alpha 0 的像素数、缩放因子、帧间轮廓重叠、循环首尾闭合与逐帧步进、整批用了几种颜色、模型实际画了几列。做不到的事情它写"做不到"。详见 [docs/sprite-sheet.md](docs/sprite-sheet.md)。

## 配置（有两条路，任选）

**路一：插件页里填（推荐）。** 插件页 → `sprite-provider` → **设置**。页面按分组折叠：模型服务（每个适配器一张卡，勾「启用」才会注册给模型）、出图默认值（帧数、单帧尺寸、动作脚本、对齐、缩放归一、透明阈值、颜色数上限 `palette`——默认 0 不限制，像素风填 24，调用里传 `palette` 就以调用为准）、高级后端（sprite-gen CLI）、维护（Key 与配置文件）。字段提示写的是用途与默认值，每个卡的按钮在自己下方回报结果。保存在 `~/.dsh/sprite-provider.config.json`。Key 只占一个框：已配好就以 `qwen-i…wxyz`（前 6 位 + 后 4 位）显示在同一框里，选不中也复制不到，右端「更换」把同一个框变成输入框，「取消」退回掩码；字段名右侧有「已配置 / 未填写」小胶囊，一眼看得出哪里填了。端点与模型框里是生效值，没存过时是默认值（字色淡一点），标签右侧标「默认 / 已保存」。「测试连接」只校验端点与 Key，不出图。

**环境变量怎么读**：Key 先在进程自己的环境里找，找不到再读 Windows 用户环境（`HKCU\Environment`，也就是 `setx` 和「系统属性」写的那份）。所以刚设好 `DASHSCOPE_API_KEY` 不必重启：回到设置页点「重新读取」就生效。读的是变量的当前值，不写任何地方；非 Windows 平台只读进程环境。

**路二：cordis patch（老办法）。**

```yaml
- id: dsh-sprite-provider
  name: sprite-provider
  config:
    providers: [qwen, openai-compatible]          # 豆包要在 providers 里加 doubao
    dashscopeApiKey: sk-...                       # 或留空、改用环境变量 DASHSCOPE_API_KEY
    qwenModel: qwen-image-3.5                     # 留空用默认
    doubaoApiKey: ""                              # 豆包：环境变量 ARK_API_KEY
    openaiCompatibleBaseUrl: http://127.0.0.1:7861/v1
    openaiCompatibleApiKey: local
    outputDir: C:\Users\<you>\Pictures\uniimage
    timeoutMs: 0                                  # 0 = 不超时（大图集一次的实测是 140-180s）
```

两处设置冲突时**以设置页存的 JSON 为准**，逐字段比较：JSON 里没提到的字段仍然沿用 patch 的值，所以老配置不会被设置页改坏。

## 安装（插件页里点两下）

1. 插件页 → **添加插件** → **安装第三方插件**，在「包名或地址」里填**本地目录路径**（也接受 npm 包名或 Git 仓库地址），点**安装** → **立即启用**。
2. 插件页出现 `sprite-provider`、组件 `dsh-sprite-provider` 运行中，工具里就有它了。
3. **配一个 Key**。装完不自带凭据，没有 Key 时第一次出图会直接报 `qwen: no API key. Set DASHSCOPE_API_KEY in the environment, or pass apiKey in the …`（缺 Key 是硬错误，不会悄悄回退）。千问用变量 `DASHSCOPE_API_KEY`：在 PowerShell 里 `setx DASHSCOPE_API_KEY "sk-..."`（写进用户环境），然后回设置页点「重新读取」→「测试连接」，出现 `✓ qwen：Key 已读到（环境变量 DASHSCOPE_API_KEY）；端点与 Key 都能用` 即通，不必重启 Harness。也可以不设变量，直接在「维护」卡里填 Key，页面上按 `qwen-i…wxyz` 掩码回显并标出来源。豆包（火山方舟）用 `ARK_API_KEY`，OpenAI 兼容端点用自己的 Key（本地服务随便填即可）。
4. 「模型服务」卡片决定注册哪些适配器：注册本身不需要 Key，所以三个默认全注册，缺 Key 的那个只在你真的调它时才报错。只保留你实际有 Key 的适配器更省心，`list_image_providers` 里也不会出现用不了的后端——注意三个全部取消勾选会回到「三个都注册」的默认。

包就是编译好的 `dist`，**运行时零依赖**：`gifenc`、PNG 编解码、配置默认值全在入口文件里（代码 200 KB）。因此安装只是把目录放进去，`pnpm` 只记一个 `+1`，实测 **1.6 秒**；不需要 `node_modules`，也不需要下载任何东西。

新机器上最省事的是这一份文件：`npm pack` 出来的 `sprite-provider-0.8.4.tgz`（164 KB），在「包名或地址」里填它的绝对路径 `file:C:/…/sprite-provider-0.8.4.tgz` 即可——实测 `Packages: +1`、`Done in 1.3s`，15 个文件 571 KB 落地，不需要 node、不联网。给目录路径也行，两者都由 pnpm 落地成同样的包。

> 0.8.4 只改设置页：**Key 只占一个框**——已配好时框里就是那段选不中、复制不到的 `qwen-i…wxyz` 掩码，右端「更换」把同一个框换成输入框（自动聚焦），下方「取消」退回掩码，空框只在真的没有 Key 时出现。字段名右侧加「已配置 / 未填写」小胶囊，端点与模型右侧标「默认 / 已保存」，想改就直接改框里的值，不再有第三行解释文案。默认值与自定义值共用同一种框样式（默认值只是字色淡），修掉 0.8.2–0.8.3 里「掩码叠一个空框」「端点框丢边框和内边距」两个毛病。保存仍只提交你动过的字段。

> 0.8.1 不动运行时代码：把 `typecheck` 与七个离线检查搬进 GitHub Actions，并加一个守卫脚本（`npm run check:hygiene`）在本地与 CI 上问市场扫描的那两个问题。0.8.0 到 0.8.1 之间，插件在 DSH 里的行为一模一样。


> 0.8.0 之前不是这样：那时依赖 `sharp`（30 MB 原生二进制）与 `@deepseek-ai/schemastery`，装一次要解析 37 个包、约 24 秒，还得让包自带 `node_modules` 才能在软链安装下活过重启。图片处理换成了自带的 PNG 编解码（`src/core/png.ts`），配置默认值换成了插件自己的 `withDefaults`，两个依赖一起消失，那些安装期的坑也就一起没了。

升级时先**卸载**再装 —— 同名插件已安装时安装器只提示"请卸载后重新安装"。卸载不会动 `~/.dsh/sprite-provider.config.json`，也不会动 profile patch 里的 `dsh-sprite-provider` 条目，所以 Key 与设置都还在。

> 旧的三步做法（`dsh plugin add file:...` + 手改 `dsh.profile.bundles` + 重启）仍然有效，但只在这台机器没有插件页、或要装到别的 profile 时才用得上。`dsh plugin add` 不会注册插件，漏掉第二步的表现就是"装好了但工具里没有它"。

## 验证过什么

| 检查 | 结果 |
|---|---|
| `npm run check:all` | 一条命令跑完下面全部离线检查（`typecheck` + 市场自检 + 六个 check + `verify:compat`）；GitHub Actions 上每次 push 与 PR 都跑同一套 |
| `npm run check:hygiene` | 市场扫描的两条硬规则：源码里不许有 `sk-` 造型的凭据字面量（用词边界，`task-scoped` 不算），会发请求的 `scripts/` 与根级 stub 里不许有裸 IP 的 HTTP 目标（stub 从自己刚起的 `server.address()` 取 host）。脚本先自检两条正则，再扫 `git ls-files`（跳过 dsh.so 也跳过的 `dist/ tests/ docs/` 等目录） |
| `npm run check:plumbing` | 67/67，离线 |
| `npm run check:dsh` | 118/118：假端点回一张带面纱的 3×3 图集，工具必须切、清、对齐、写 16 个文件；四方向那轮还断言「四个方向同一个身高」「报告有跨方向表」；假 `connection.fetch` 会拒绝同一路径的二次注册，并断言「保存」真的落到磁盘；另断言 CLI 段进 patch、`--provider` 名单与前置拒绝、每个卡的按钮在自己的卡里回报结果；`palette: 6` 的整批只剩 6 色；请求 2 列而画了 3 列时按 3 列切并把这句写进 warnings；打包后的入口文件除 `node:` 内建外**没有任何 import** |
| `npm run check:sheet` | 104/104：合成图里埋已知空格、已知裁切、已知高度差、已知细长离群帧；两张大图各自缩放到同一个目标身高；一张画成 5 列的图必须被数成 5 列、一个孤立脏点不算一帧；两帧渐变经一套色板后只剩 ≤N 色，且透明像素一个没动 |
| `npm run check:png` | 29/29：自带 PNG 编解码对上 `sharp`——灰度/灰度+alpha/RGB/调色板/RGBA/16 位/Adam7 隔行 7 种变体逐像素一致，alpha 判定一致，编解码往返无损，JPEG 只测尺寸不解码 |
| 真实文件比对 | 仓库 `output/` 下 **244 个真实生成的 PNG**，自带的解码器与 `sharp` 逐字节比对：244 一致、0 不符 |
| `npm run check:settings` | 78/78：设置优先级、保存是合并、坏文件不崩、Key 只在页面显示掩码、CLI 区块往返、`palette` 默认 0 且 1 归 0、400 截到 256 |
| `npm run check:cli` | 37/37：用 `node` 冒充解释器，断言参数是一个个数组元素（不过 shell）、退出码/超时/stderr 透传、目录 diff 与 alpha 实测、八个 provider 名与 `--provider=` 写法；本机有能 `import sprite_gen` 的 Python 时再跑一遍真实 `capabilities` |
| 真机（千问 `qwen-image-3.5`） | 8 轮图集，每轮 8/8 格有内容、无裁切、对齐后单一地面线；四方向整套（down/left/right/up，right 由 left 镜像）3 次计费调用；`palette: 24` 把 35,585 色压到 24 色且 alpha 不动；模型明明画了 5 列时按 5 列切（`regrid` 记名）；单图与图生图亦通 |
| DSH 真机 | 会话里一句话调起 `generate_sprite_sheet`，四方向整套跑通（32 帧 / 4 GIF / phaser 表 / 报告），Harness 侧自验 `right` 与 `left` 逐像素镜像一致；会话里让模型自己调 `sprite_gen_cli gen --provider qwen` 出一条 1024×1024 立绘（40 秒）；设置页在 GUI 里改字段、点保存，`~/.dsh/sprite-provider.config.json` 真的写出来，Key 打码；「测试连接」「检测 CLI」的结果显示在各自卡片内 |
| 一键安装（本地目录 = 软链） | 0.8.0 去掉全部运行时依赖后在插件页装回：`v0.8.0`、组件运行中、四张设置卡照常渲染，**重启后**依然如此；「测试连接」回报 `✓ qwen：Key 已读到（环境变量 DASHSCOPE_API_KEY）；端点与 Key 都能用（模型 qwen-image-3.5）`。安装耗时按同一套 pnpm 复测：`Packages: +1`、`Done in 1.6s`（0.7.x 带 `sharp` 时是 `+3` / `24.2s`） |
| Key 走环境变量，且设完不用重启 | `dashscopeApiKey: ""` + 用户级 `DASHSCOPE_API_KEY`：patch 文件里一个 Key 都不剩；直接打 `GET /compatible-mode/v1/models` 返回 200；插件页按变量名回显来源；`~/.dsh/sprite-provider.config.json` 里不含 Key。再用「进程环境里没有这个变量」的 Harness 启动一次（`Start-Process` 前不注入），设置页仍显示来源、`loadQwenConfig()` 仍拿到完整长度的 Key —— 说明是从用户环境实时读到的，不是启动快照 |
| 设置页看得出填了什么 | 0.8.4：Key 只占一个框，已配好时框里是 `qwen-i…wxyz` 掩码（`user-select: none`，选不中也复制不了），「更换」把同一个框换成输入框，「取消」退回；字段名右侧「已配置 / 未填写」胶囊，端点与模型右侧「默认 / 已保存」。端点与模型框里是生效值，未存过时是默认值（`https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1` / `qwen-image-3.5`、`https://ark.cn-beijing.volces.com/api/v3` / `doubao-seedream-5-5-261028`），默认值只是字色淡，框样式与自定义值一致；`check:settings` 86/86 覆盖这层数据，`check:dsh` 另加 5 条面板断言 |
| 豆包 Provider | **只写了代码，未真机验证**（没有 ARK Key） |
| 第三方实测（公开） | 在 Harness 官方 Discussions 发过一份兼容性报告：`deepseek-ai/deepseek-harness` Discussion #17233（dsh `0.4.0-rc.2` + `v0.8.1`，附两张真机图集原图）。dsh.so 的版本兼容矩阵会并入这类报告 |

## 文档

[docs/README.md](docs/README.md) 是索引。先看这四份：[dsh-plugin.md](docs/dsh-plugin.md)（插件契约与安装）· [sprite-sheet.md](docs/sprite-sheet.md)（图集流水线与实测数字）· [openai-compatible.md](docs/openai-compatible.md)（兼容端点）· [sprite-gen-cli.md](docs/sprite-gen-cli.md)（可选的 Python CLI 后端）。

## 跟随上游更新

上游是 [aldegad/sprite-gen](https://github.com/aldegad/sprite-gen)（本仓库是它的 fork），分叉点是 `354ca26`。用**一个专门的镜像分支**跟着上游走，`main` 不参与：

- `upstream/main` —— 远端跟踪引用，上游真实位置。
- `upstream-mirror` —— 本地镜像分支，只会被快进到 `upstream/main`，**永远不在上面提交**（脚本会拒绝那种状态）。
- `feat/qwen-doubao-image-providers` —— 我们的活。上游的更新以一次 `merge upstream-mirror` 落地。

`main` 留给 fork 自己（它等于 `origin/main`）。一个分支只该有一个主人：`main` 若同时当镜像，哪天有人在上面提交，快进就永久断了。

```bash
npm run sync:upstream              # 只报告：上游多了哪些提交、其中哪些文件我也动过
npm run sync:upstream -- --merge    # 快进镜像分支，再把镜像合进当前分支，冲突就列出来
npm run sync:upstream -- --mirror=<名字>   # 想换一个镜像分支名
```

`upstream` 远端由脚本自己加（`https://github.com/aldegad/sprite-gen.git`）。合并之后照常 `npm run typecheck && npm run check:dsh && npm run build`，再同步 `dist` 到安装目录。上游改的若正好是 `src/core/sheet.ts`、`cli.ts`、`providers/openai-compatible.ts` 这几个被我们改过实现的地方，冲突是必然的——脚本会先把这批重叠文件列出来，看清楚再合。

---

## 引擎：sprite-gen（上游原文，未改动）

<h1 align="center">sprite-gen</h1>

<p align="center"><b>One drawing in. Game-ready sprites out — as an atlas, or as transparent motion loops.</b></p>

<p align="center">
  <a href="https://youtu.be/zVu9YlbPtog"><img src="docs/assets/hero-v2-party.gif" width="960" alt="Animated sprite-gen v2 showcase: paladin, wolf and slime" /></a>
</p>

<p align="center"><sub>Each character started as <b>one still image</b>. Grok Imagine brought it to life; sprite-gen extracted the transparent loops, and HyperFrames assembled this showcase.</sub></p>

<p align="center">
  <img src="docs/assets/village-scene.gif" width="600" alt="A samurai and companions walking through a painted village with layered scenery and projected shadows" />
</p>

<p align="center"><sub>A separate village composition made from sprite-gen assets. This GIF preserves the 10-second video at 20 fps with a 256-colour palette.</sub></p>

---

Ask an image model for a "sprite sheet" and you know what you get: a character whose face changes every frame, a background that won't key out, poses that overlap and drift off-grid, and a PNG your game engine can't actually consume. Cute demo, useless asset.

`sprite-gen` is a Codex/Claude skill and a Python CLI that closes that gap. Give it **one base image** — it drives generation row by row, locks the character's identity, strips the chroma background to real alpha, extracts each pose as a clean transparent frame, and bakes a runtime atlas **with a machine-readable `manifest.json.frame_layout`**. Or hand the same still to a video model and get back a seamless, transparent loop per motion state. For the last 10% that generation never gets right, a **curation webview** lets you compare, reject, nudge and watch the loop live before you bake.

For side sprites, `video-set` uses `--facing right|left` consistently across canvas placement and clip prompts. Its direction detector is **record-only by default** (`--facing-fix none`) and can be wrong even at high confidence. Use `gen --ref image.png --facing right` to request orientation in the generation prompt; `gen` otherwise preserves orientation. Prompts request direction but cannot guarantee the result. Correction is opt-in: `--facing-fix mirror`, or `gen --facing-fix regen`; review the still before using either. See [facing options](SKILL.md#side-view-facing).

<p align="center">
  <img src="docs/assets/attack-claudecy-samurai.gif" height="160" alt="Samurai Claudecy two-handed katana cut loop">
  <img src="docs/assets/attack-claudecy-samurai-onehand.gif" height="160" alt="Samurai Claudecy one-handed katana cut loop">
  <img src="docs/assets/attack-slime.gif" height="160" alt="Slime attack loop">
  <img src="docs/assets/attack-fox-hood.gif" height="160" alt="Hooded fox attack loop">
  <img src="docs/assets/attack-paladin.gif" height="160" alt="Paladin attack loop">
</p>
<p align="center"><sub>v2.5.3 attack loops straight out of the video pipeline: one still each, Grok Imagine clip, frames gate, automatic loop selection. No manual cut points.</sub></p>

## Start with a request

Ask for **sprites** or **an image**. The agent checks access, asks only for missing provider/motion choices, runs the existing pipeline, and delivers the files. The curation view is optional. Save your choices once to reuse separate sprite and image defaults; a one-off request does not overwrite them. [User workflow and defaults](docs/user-workflow.md).

## Pipelines, independent tools and scenes

The two sprite pipelines are ordered generation flows. Tool groups contain independent commands; scene creation is an optional workflow that consumes finished assets. `sprite-gen --help` prints this map and groups commands by the code domain that owns them.

```mermaid
flowchart LR
    subgraph A["A · atlas rows"]
        direction LR
        a1[prepare] --> a2["gen · gen-set"] --> a3[extract] --> a5[compose-atlas]
        a5 -.-> a4["curation (optional)"]
        a4 --> a5
    end
    subgraph B["B · video → loop"]
        direction LR
        b1[video-canvas] --> b2[video] --> b3[video-frames] --> b4[video-loop]
    end
    subgraph C["C · utilities"]
        direction LR
        c1[cutout] ~~~ c2[slice-sheet] ~~~ c3[unpack-atlas]
    end
    subgraph D["D · post-processing"]
        direction LR
        d1[recolor] ~~~ d2[export-*]
    end
    subgraph E["E · asset tools (independent)"]
        e1[background-tile] ~~~ e2[shadow] ~~~ e3[inspect-motion]
    end
    subgraph S["S · scene (optional)"]
        s1["existing assets + scene.json"] --> s2[scene-render]
        s1 --> s3[scene-inspect]
    end
```

| Pipeline / tool group / workflow | What goes in → what comes out | Docs |
|---|---|---|
| **A · atlas rows** | one still + a list of states → `sprite-sheet-alpha.png` + `manifest.json.frame_layout`, with **Breathe** baked on idle poses | [run-contract](docs/run-contract.md) · [breathing](docs/breathing.md) |
| **B · video → loop** | one still → per state, a seamless transparent GIF / WebP / strip, animated by Grok Imagine and cut at its true period | [video-pipeline](docs/video-pipeline.md) · [video](docs/video.md) |
| **C · utilities** | an imported image or grid sheet → clean transparent cuts; a finished atlas → a curator-ready run | [sheet-slicing](docs/sheet-slicing.md) · [curation](docs/curation.md) |
| **D · post-processing** | a finished sheet → deterministic colourways, Aseprite / Phaser / Flame exports | [recolor](docs/recolor.md) · [engine-export](docs/engine-export.md) |
| **E · asset tools** | independent PNGs or animations → repeating tiles, projected shadows, motion/contact measurements | [asset-tools](docs/asset-tools.md) |
| **S · scene** | existing assets + placement, camera and lighting → PNG frames, MP4/GIF, inspection and placement metadata | [scene](docs/scene.md) |

Full index: [`docs/README.md`](docs/README.md). Architecture with domain and pipeline diagrams: [`docs/architecture.md`](docs/architecture.md).

## What you actually get

- **A transparent sprite atlas** (`sprite-sheet-alpha.png`) — real alpha, no leftover chroma fringe, verified against white backgrounds ([why the extractor unmixes instead of peeling](docs/chroma-alpha.md)).
- **A runtime manifest** (`manifest.json.frame_layout`) — absolute frame rectangles, per-state fps and loop flags. Your engine samples rectangles; it never guesses a grid.
- **Breathe** — a still idle becomes a living loop, deterministic squash & stretch baked on your curated frames from one sidecar field, anatomy-aware and pixel-true ([details](docs/breathing.md)).
- **Pixel-art that stays on grid** — the Backbone Lattice measures one grid for the whole subject and holds every cut to it ([details](docs/pixel-unfake.md)).
- **Motion loops from video** — jumps get a tall canvas, attacks a wide one, the loop point is the clip's own period, and a one-shot action is cut rest → action → rest. Walk cycles count foot crossovers into a clean two-step loop with smoothed seams ([details](docs/video-pipeline.md)).
- **Deterministic colourways** — `recolor` bakes N variant sheets from a palette map; same input, same output bytes ([details](docs/recolor.md)).
- **QA you can watch** — per-state GIFs and contact sheets, so motion is judged as motion before anything ships. Cyclic locomotion (walk/run) stays experimental unless motion QA actually passes.
- **Independent asset tools** — build repeating backgrounds, project shadows from a foot anchor, and inspect timing, duplicate poses and contact evidence. Ambiguous feet produce an unverified measurement ([details](docs/asset-tools.md)).
- **Optional scene creation** — place existing PNGs, external frame sequences, loop strips or runtime atlases on named planes, with camera motion and shared shadow projection. Sprite generation can finish before this step ([details](docs/scene.md)).

## Quickstart

```bash
# install (Pillow, NumPy) into a fresh virtualenv — the venv is the only supported interpreter
python3 -m venv .venv && source .venv/bin/activate
pip install -e .
sprite-gen --help
```

**A · atlas rows** — one still to a runtime atlas.

```bash
sprite-gen prepare --out-dir <run> --character-id <id> --base-image base.png   # request, guides, prompts
sprite-gen gen-set --run-dir <run> --provider codex                            # every state row, 4 at a time
sprite-gen extract --run-dir <run>                                             # chroma → transparent frames
sprite-gen compose-atlas --run-dir <run>                                       # sprite-sheet-alpha.png + manifest.json
sprite-gen curation --run-dir <run>                                            # (optional) pick, nudge, breathe
```

**B · video → loop** — one still to transparent loops (needs `ffmpeg`, `img2webp`, and your own `grok` login or `XAI_API_KEY`). Walk and run loops have their jump frames repaired and a direction set shares one cycle length through RIFE: install it once with `sprite-gen rife install`. Without it those loops are cut as filmed, with a warning ([loop-repair](docs/loop-repair.md)).

```bash
sprite-gen video-set --base side=still.png --states idle,walk,run,jump,attack --out-dir set/
# per item: video-canvas → video → video-frames → video-loop; set/table.md names every result
```

Making clips through a video MCP connected to your agent? With ZCRE's (지크), the agent makes the clip on your own ZCRE account and sprite-gen cuts it: `sprite-gen video-prompt --direction side --state walk --no-last-frame` prints the prompt, then `video-frames` and `video-loop` take the mp4, and `video-cycle-align` gives a walk cut in several directions one cycle length. Walk, run and jump only, because ZCRE's Grok Imagine 1.5 has no end frame ([how](docs/video-pipeline.md#a-clip-from-a-video-mcp-on-your-agent--zcre)).

A watch on one wrist, a pin on one side of the head? Turned over, a right-facing view puts it on the other side, so draw the left-facing views instead: `sprite-gen gen --direction side --facing left --handed "the black smartwatch=left wrist"` says where the item is in that view, `video-set --facing right,left --handed …` films each side and diagonal view both ways from its own still, and `sprite-gen handed-check` checks, frame by frame, that a colour-marked item is on the right side. Mirroring stays the default, since drawing the left views costs as much again ([how](docs/video-pipeline.md#handedness--an-item-on-one-side)).

A title logo whose letters the model draws freely? `sprite-gen logo --provider codex --text "STARFALL" --style "painted fantasy" --out-dir logo/` letters the title into a title screen first, redraws only its lettering on a chroma key and cuts it out with its glow kept, then reads the text back and refuses a misspelt logo ([logo](docs/logo.md)).

**C · utilities** — each stands alone.

```bash
sprite-gen cutout icon.png --white-check              # white/ivory → matte, magenta/green → chroma engine
sprite-gen slice-sheet --sheet sheet.png --chroma-key magenta --grid 3x2   # multi-figure sheet → per-cell cuts
sprite-gen unpack-atlas --atlas sheet.png             # finished atlas → curator-ready run (or --pngs-dir folder/)
```

**D · post-processing** — refine a finished sheet without regenerating.

```bash
sprite-gen recolor-palette --base <run>/sprite-sheet-alpha.png --out palette.draft.json
sprite-gen recolor --run-dir <run> --spec recolor.spec.json      # → <run>/variants/
sprite-gen export-aseprite --run-dir <run>                       # Aseprite JSON for Phaser / Flame
```

**E · asset tools** — each accepts existing assets, including artwork from other tools.

```bash
sprite-gen background-tile --source background.png --period 512 --overlap 32 --out tile.png
sprite-gen shadow --source walk.strip.json --out-dir shadows/
sprite-gen inspect-motion --source walk.strip.json --out motion.json
# Only with known same-foot contact and an isolated foot ROI:
sprite-gen inspect-motion --source walk.strip.json --contacts 0:4 --foot-box 20,70,32,10 --out stance.json
```

**S · scene** — an optional composition workflow. The [scene contract](docs/scene.md) includes a complete spec.

```bash
sprite-gen scene-render --spec scene.json --out-dir render/ --formats png,mp4 --export-layers
sprite-gen scene-inspect --spec scene.json --out scene-check.json
```

The agent-facing workflow, gates and contracts live in [`SKILL.md`](SKILL.md).

## Install as a skill

```bash
python3 ~/.codex/skills/.system/skill-installer/scripts/install-skill-from-github.py \
  --repo aldegad/sprite-gen --path . --name sprite-gen
```

Image generation is part of this engine (`sprite_gen.gen`, providers `codex` and `grok` on a subscription you already pay for, plus an `openai` provider for servers and SaaS that bills per call and runs only when you chose it; the general `image-gen` skill is a thin shuttle over it). Every call uses **your own** credential, the subscription login first and an API key only without one, and nothing is shipped with the repo:

| Calls | First | Without it | Docs |
|---|---|---|---|
| `gen --provider codex` | the `codex` ChatGPT login | (a codex signed in with an API key bills that key) | [gen](docs/gen.md) |
| `gen --provider grok`, `video*` | the `grok` CLI login | `XAI_API_KEY` | [gen](docs/gen.md#direct-grok-calls-and-authentication), [video](docs/video.md) |
| `gen --provider gemini` | `GEMINI_API_KEY`, billed per call; it has no login | | [gen](docs/gen.md#gemini-api--nano-banana-3) |
| `pixel-draw` | the `claude` (Claude Code) subscription login | `ANTHROPIC_API_KEY` | [pixel-draw](docs/pixel-draw.md#which-credential-a-call-runs-on) |
| `gen --provider openai` | — | `OPENAI_API_KEY`, only when you chose it | [gen](docs/gen.md#subscription-first--openai-runs-only-when-you-chose-it) |

A call on an API key is billed per call and says so on stderr before the request leaves, also inside `gen-set` and `video-set`. A call that names no provider runs on codex; when codex cannot run (not signed in, or its usage used up) it stops and asks (exit 75) — or runs what you chose for that with `sprite-gen defaults save --codex-unavailable grok|openai|antigravity` ([gen](docs/gen.md#when-codex-cannot-run--ask-or-what-you-chose)). `logo` makes its images and its text checks through `gen`'s providers, on the same credentials.

`sprite-gen` supports CPython 3.11+; CI runs only 3.14. Python 3.10 is no longer supported. The quickstart needs a Python with working `venv`/`ensurepip`.

## Attribution

The component-row workflow is inspired by the Apache-2.0 licensed `hatch-pet` skill, but targets generic game sprite atlases and includes no pet packages or pet visual assets.

Community contributions, experiments, and their originating pull requests are documented in [`CONTRIBUTORS.md`](CONTRIBUTORS.md).

## License

Apache-2.0
