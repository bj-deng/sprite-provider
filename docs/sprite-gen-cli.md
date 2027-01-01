# 可选后端：把仓库自带的 `sprite-gen` CLI 接进来（0.6.0）

本仓库根目录的 `sprite_gen/` 是上游 `sprite-gen` 引擎（Python，Apache-2.0，未改动）。本插件自己的工具（`generate_image`、`generate_sprite_sheet`）用 TypeScript 直接打厂商 API，不依赖它；`sprite_gen/` 只作为**可选的高级后端**——当需要它独有的能力时才用得上：

- `gen --alpha-mode chroma --chroma-key magenta|green`：色度键透明（模型不给原生 alpha 时的兜底）
- `gen --facing` / `--facing-fix` / `--handed` / `--body-plan`：朝向与手持物的一致性约束
- `prepare` / `extract` / `compose-atlas` / `compose-cycle` / `compose-gif` / `preview` / `inspect` / `score`：它自己的整条组件行流水线
- `slice-sheet`：把多格大图切成站立图

## 怎么被调用

工具名 `sprite_gen_cli`，一个动词 + 一组参数：

```json
{
  "verb": "gen",
  "args": ["--provider", "qwen", "--prompt", "a grey knight, side view",
           "--out", "C:/Users/me/Pictures/uniimage/knight.png", "--transparent", "--json"],
  "out": "C:/Users/me/Pictures/uniimage/knight.png"
}
```

返回：CLI 的退出码、stdout/stderr（尾部若干行）、`out` 指向的 PNG **是否真的有 alpha 通道**（按像素量出来的，不是猜的）、以及这次调用在 `out` 同目录**新出现**的文件。

## 三条硬规则

1. **不过 shell。** 参数是数组元素，一个一个传给子进程（`spawn(..., {shell:false})`）。含换行或空字符的参数在启动前就被拒绝，`args` 不是字符串数组也拒绝。`--out "D:/a b/c.png"` 这种带空格的路径是一个元素，不需要引号。
2. **解释器是找出来的，不是假设的。** 顺序：设置页填的完整命令 → 填的仓库根目录 + Python 解释器（真的执行一次 `import sprite_gen.cli` 确认可用）→ 从插件自身目录向上找 `sprite_gen/cli.py` → `PATH` 里的 `sprite-gen`。都找不到就一句话说清试过哪些，并指到设置页，而不是等十秒后抛个 Python 栈。
3. **Key 不进命令行。** `ps` 对同机每个用户可见。设置页里存的千问 Key 只放进子进程环境变量 `DASHSCOPE_API_KEY`。

## 允许的动词

`gen`、`gen-set`、`prepare`、`extract`、`slice-sheet`、`compose-atlas`、`compose-cycle`、`compose-gif`、`preview`、`inspect`、`score`、`capabilities`。

`login` / `logout` / `whoami` / `anim` / `pull` / `open` 这些**不在列表里**，工具的参数 schema 直接拒绝——登录、登出、花云币的操作不该由模型猜一个参数就发生。

## provider 名单（0.6.1）

`gen` / `gen-set` / `logo` 认这 8 个 `--provider`，就是本仓库 `sprite_gen/gen/__init__.py` 里 `PROVIDERS` 的那 8 个：

| provider | 凭据 | 透明策略 |
|---|---|---|
| `codex` | ChatGPT 登录（`codex` CLI） | native |
| `grok` | Grok 登录 / `XAI_API_KEY` | chroma |
| `openai` | `OPENAI_API_KEY` | native |
| `higgsfield` | `higgsfield` CLI 登录 / API Key | chroma |
| `antigravity` | `agy` CLI 登录 | chroma |
| `gemini` | `GEMINI_API_KEY` | native |
| `qwen` | `DASHSCOPE_API_KEY`（插件自动注入设置页里那把） | native（`force_rgba`） |
| `doubao` | `ARK_API_KEY` | native |

**千问不是「CLI 不支持」**：`--provider qwen` 直接可用，插件会把设置页的 Key 放进子进程环境。它和原生工具 `generate_image` 走的是同一个 `qwen-image-3.5`，区别只是多一层子进程（慢十几秒）。传一个不在上表的名字，工具会在启动子进程之前就拒绝并列出这 8 个，而不是让 argparse 打印用法后由模型误读成「这个插件画不了」。

## 设置页

「高级后端」→ 「sprite-gen CLI」卡片：

| 字段 | 含义 |
|---|---|
| 仓库根目录 | 含 `sprite_gen/cli.py` 的那一层；留空从插件自身向上找 |
| Python 解释器 | `python3` / `python` / 绝对路径；留空按平台试（Windows 先 `python`，其它先 `python3`） |
| 完整命令 | 填了就用它，不再拼 `-m sprite_gen.cli`；适合 pipx、venv 包装脚本 |
| 单次超时 | 毫秒，`0` 等于 180000 |

卡片上的「检测 CLI」按钮只做一次 `import sprite_gen.cli` 探测，不发起出图调用；结果显示在该卡片内。

**0.6.2 修了一个真的存不进去的坑**：这四格的值原先没有进保存请求的 patch——只有 Key、模型、出图默认值进了——所以打完字一按「检测 CLI」（它会先保存再测），宿主用旧配置回复，字段被回滚，磁盘上的 JSON 也没变。现在 `cli` 段随同一次保存一起写，清空某格也会真的清空（不再被当成「没改」）。回归断言在 `npm run check:dsh`。

## 成本

`gen` / `gen-set` / `logo` / `pixel-draw` 与视频类动词每次都调模型，按次计费，与本插件自己的工具一致；`prepare`、`extract`、`compose-*`、`inspect`、`score`、`capabilities` 是本地处理，不发起网络调用。

## 真机记录

- vm（python 3.12.11 / Pillow 10.4.0 / NumPy 1.26.4）：`capabilities` 一条 JSON 列出全部 64 个动词与 8 个 provider，其中 `gen.providers` 含 `qwen`；`gen --help` 有 `--transparent`。
- 参数透传、退出码、超时（`124`）、stderr、目录 diff、alpha 测量：见 `npm run check:cli`（用 `node` + stub 冒充解释器，所以没有 Python 的机器也能跑这些断言）。
- Windows（Harness 那台机）：
  - **PATH 上没有 `python` / `python3`，但有 `py` 启动器**：`py -3 -V` → Python 3.14.5（`C:\Users\bjden\AppData\Local\Python\pythoncore-3.14-64`）。`py -m <module>` 的透传是通的（`py -m pip --version` 通过），所以 `interpreters()` 里 `py` 加 `-3` 探测、`-m sprite_gen.cli` 的拼法在这台机上成立——用最小 `sprite_gen` stub 包实测：`locateCli` 找到解释器与根目录，`runSpriteGen` 以 `exit 0` 把 `["gen","--provider","qwen","--out","...x.png","--prompt","a b"]` 原样送到模块（带空格的参数仍是一个元素）。
  - 这台机上原先**没有仓库副本**（`sprite_gen/` 只在云主机上），`py -3 -c "import PIL, numpy"` → `No module named 'numpy'`，所以调 `sprite_gen_cli` 得到的是找不到命令的提示，而不是崩栈。
  - 现在已就位：仓库检出 `D:\Projects\AI\sprite-provider`（`pip install -e .`，`sprite-gen 4.8.1`，已装 `pillow 13.0.0` / `numpy 2.6.0`），解释器 `py` = 3.14.5，命令行不在 PATH 上，所以设置页「完整命令」填的是
    `C:\Users\bjden\AppData\Local\Python\pythoncore-3.14-64\Scripts\sprite-gen.exe`。`检测 CLI` 回报：`找到了：设置里指定的命令 …（工作目录 D:\Projects\AI\sprite-provider）`。
  - 走这条路真跑通过：`gen --provider qwen --transparent --size 1024x1024` → exit 0、13 秒、`qwen-image-3.5`、alpha 来自原生 RGBA（`alpha_zero 4.5%`）；同一命令经插件链路（`runSpriteGen`，Key 自动注入 `DASHSCOPE_API_KEY`）再跑一次结果一致。Harness 会话里由模型自己调 `sprite_gen_cli gen --provider qwen` 也出过 1024×1024 立绘。
