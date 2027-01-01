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

「高级后端（可选）」→ 「sprite-gen CLI」卡片：

| 字段 | 含义 |
|---|---|
| 仓库根目录 | 含 `sprite_gen/cli.py` 的那一层；留空从插件自身向上找 |
| Python 解释器 | `python3` / `python` / 绝对路径；留空按平台试（Windows 先 `python`，其它先 `python3`） |
| 完整命令 | 填了就用它，不再拼 `-m sprite_gen.cli`；适合 pipx、venv 包装脚本 |
| 单次超时 | 毫秒，`0` 等于 180000 |

卡片上的「检测 CLI（不花钱）」按钮只做一次 `import sprite_gen.cli`，不出图、不计费。

**0.6.2 修了一个真的存不进去的坑**：这四格的值原先没有进保存请求的 patch——只有 Key、模型、出图默认值进了——所以打完字一按「检测 CLI」（它会先保存再测），宿主用旧配置回复，字段被回滚，磁盘上的 JSON 也没变。现在 `cli` 段随同一次保存一起写，清空某格也会真的清空（不再被当成「没改」）。回归断言在 `npm run check:dsh`。

## 成本

`gen` / `gen-set` / `logo` / `pixel-draw` / 视频类动词按调用计费，与本插件自己的工具一样按次；`prepare`、`extract`、`compose-*`、`inspect`、`score`、`capabilities` 不联网、不花钱。

## 真机记录

- vm（python 3.12.11 / Pillow 10.4.0 / NumPy 1.26.4）：`capabilities` 一条 JSON 列出全部 64 个动词与 8 个 provider，其中 `gen.providers` 含 `qwen`；`gen --help` 有 `--transparent`。
- 参数透传、退出码、超时（`124`）、stderr、目录 diff、alpha 测量：见 `npm run check:cli`（用 `node` + stub 冒充解释器，所以没有 Python 的机器也能跑这些断言）。
- Windows（Harness 那台机，已装 0.6.0）：
  - **PATH 上没有 `python` / `python3`，但有 `py` 启动器**：`py -3 -V` → Python 3.14.5（`C:\Users\bjden\AppData\Local\Python\pythoncore-3.14-64`）。`py -m <module>` 的透传是通的（`py -m pip --version` 通过），所以 `interpreters()` 里 `py` 加 `-3` 探测、`-m sprite_gen.cli` 的拼法在这台机上成立——用最小 `sprite_gen` stub 包实测：`locateCli` 找到解释器与根目录，`runSpriteGen` 以 `exit 0` 把 `["gen","--provider","qwen","--out","...x.png","--prompt","a b"]` 原样送到模块（带空格的参数仍是一个元素）。
  - 这台机上**没有仓库副本**（`sprite_gen/` 只在云主机上），`py -3 -c "import PIL, numpy"` → `No module named 'numpy'`。所以现在调 `sprite_gen_cli` 得到的是这一句，而不是崩栈：
    `找不到 sprite-gen 命令行。试过：sprite-gen @ PATH。 在设置页「sprite-gen CLI（可选）」里填仓库根目录（含 sprite_gen/cli.py）与 Python 解释器，或直接填一条完整命令（例如 venv 里的 python）。`
  - 要在这台机启用这条路，两步即可：`py -m pip install "pillow>=13" "numpy>=2"`，再把设置页「仓库根目录」指向一个本仓库的检出（`sprite_gen/` 随仓库走）。不启用也不影响任何原生工具。
