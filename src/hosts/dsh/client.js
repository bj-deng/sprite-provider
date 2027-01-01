/**
 * The plugin's own settings page in the harness.
 *
 * Why this file exists: the harness renders an automatic form only for its own plugins. A third-party
 * bundle gets the slot `plugins.bundle.config`, keyed by the installed package name, and whatever it
 * registers there *is* the plugin page's 设置 tab. `settings.section` is registered too, so the same
 * panel also appears in the app's own settings list — one component, two doors.
 *
 * No build step: this is the harness's module format, hand-written, and it only uses `react` and the
 * jsx runtime the app already holds. Data comes from the plugin's own host routes
 * (`/api/sprite-provider/config` and `/api/sprite-provider/test`), so nothing here knows a vendor
 * endpoint, a model name or a key.
 */
window.__ModuleLoader__.load({
  id: "sprite-provider",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const react = require("react");
    const jsxRuntime = require("react/jsx-runtime");
    const jsx = jsxRuntime.jsx;
    const jsxs = jsxRuntime.jsxs;
    const { useState, useEffect, useCallback, useRef } = react;

    const CONFIG_ROUTE = "/api/sprite-provider/config".slice(1);
    const TEST_ROUTE = "/api/sprite-provider/test".slice(1);

    async function readConfig() {
      const answer = await fetch(CONFIG_ROUTE, { credentials: "same-origin", cache: "no-store" });
      const body = await answer.json();
      if (!body || body.ok !== true) throw new Error((body && body.error) || "读取设置失败");
      return body.config;
    }

    async function writeConfig(patch) {
      const answer = await fetch(CONFIG_ROUTE, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ patch: patch }),
      });
      const body = await answer.json();
      if (!body || body.ok !== true) throw new Error((body && body.error) || "保存失败");
      return body.config;
    }

    async function testProvider(provider) {
      const answer = await fetch(TEST_ROUTE, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: provider }),
      });
      return answer.json();
    }

    const C = {
      fg: "inherit",
      dim: "rgba(140,140,150,1)",
      line: "rgba(128,128,128,.28)",
      fill: "rgba(128,128,128,.07)",
      accent: "#4f7cff",
      good: "#2f9e6b",
      bad: "#d9534f",
    };

    const S = {
      wrap: { display: "flex", flexDirection: "column", gap: "18px", maxWidth: "720px", color: C.fg },
      section: { display: "flex", flexDirection: "column", gap: "10px" },
      title: { fontSize: "13px", fontWeight: 600, letterSpacing: ".02em" },
      caption: { fontSize: "12px", color: C.dim, lineHeight: 1.5 },
      field: { display: "flex", flexDirection: "column", gap: "5px" },
      label: { fontSize: "12px", color: C.dim },
      input: {
        width: "100%",
        boxSizing: "border-box",
        padding: "7px 9px",
        fontSize: "13px",
        color: C.fg,
        background: C.fill,
        border: "1px solid " + C.line,
        borderRadius: "7px",
        outline: "none",
      },
      inline: { display: "flex", gap: "10px", flexWrap: "wrap" },
      half: { flex: "1 1 200px", display: "flex", flexDirection: "column", gap: "5px" },
      check: { display: "flex", alignItems: "flex-start", gap: "8px", fontSize: "13px", lineHeight: 1.5 },
      button: {
        padding: "7px 13px",
        fontSize: "13px",
        borderRadius: "7px",
        border: "1px solid " + C.line,
        background: C.fill,
        color: C.fg,
        cursor: "pointer",
      },
      primary: {
        padding: "7px 13px",
        fontSize: "13px",
        borderRadius: "7px",
        border: "1px solid " + C.accent,
        background: C.accent,
        color: "#fff",
        cursor: "pointer",
      },
      actions: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" },
      note: { fontSize: "12px", lineHeight: 1.55 },
      head: {
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: "12px",
        flexWrap: "wrap",
        paddingBottom: "10px",
        borderBottom: "1px solid " + C.line,
      },
      footer: {
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        paddingTop: "12px",
        borderTop: "1px solid " + C.line,
      },
      group: { display: "flex", flexDirection: "column", gap: "8px" },
      groupTitle: { fontSize: "11.5px", fontWeight: 600, letterSpacing: ".06em", color: C.dim, textTransform: "uppercase" },
      card: { border: "1px solid " + C.line, borderRadius: "10px", overflow: "hidden", background: "transparent" },
      cardHead: { display: "flex", alignItems: "center", gap: "10px", padding: "9px 12px", flexWrap: "wrap" },
      cardToggle: {
        display: "flex",
        alignItems: "baseline",
        gap: "7px",
        padding: 0,
        border: "none",
        background: "transparent",
        color: C.fg,
        cursor: "pointer",
        textAlign: "left",
        flex: "1 1 auto",
        minWidth: 0,
      },
      chevron: { fontSize: "9px", color: C.dim, width: "10px" },
      cardTitle: { fontSize: "13px", fontWeight: 600 },
      cardSub: { fontSize: "12px", color: C.dim },
      badge: { fontSize: "11.5px", whiteSpace: "nowrap" },
      cardSwitch: { display: "flex", alignItems: "center", gap: "6px" },
      cardBody: { display: "flex", flexDirection: "column", gap: "12px", padding: "2px 12px 13px" },
      path: { fontSize: "11.5px", color: C.dim, wordBreak: "break-all", fontFamily: "ui-monospace, monospace" },
    };

    // The three adapters `src/core/providers/` actually implements. A card can only exist here if the
    // code behind it exists: the panel never offers a vendor it cannot call.
    const PROVIDERS = [
      {
        id: "qwen",
        slot: "qwen",
        keysKey: "qwen",
        label: "千问",
        sub: "DashScope / qwen-image",
        fallback: "qwen-image-3.5",
        modelHint: "留空用默认 qwen-image-3.5",
        urlHint: "留空用官方兼容模式地址",
        keyPlaceholder: "粘贴 sk- 开头的 Key",
      },
      {
        id: "doubao",
        slot: "doubao",
        keysKey: "doubao",
        label: "豆包",
        sub: "火山方舟 / Seedream",
        fallback: "doubao-seedream-…",
        modelHint: "留空用默认 Seedream 模型",
        urlHint: "留空用官方 v3 地址",
        keyPlaceholder: "粘贴方舟的 ARK Key",
      },
      {
        id: "openai-compatible",
        slot: "openaiCompatible",
        keysKey: "openaiCompatible",
        label: "OpenAI 兼容",
        sub: "本机 SDXL、ComfyUI、自建网关",
        fallback: "服务端自选",
        modelHint: "留空让服务端自己选",
        urlHint: "如 http://127.0.0.1:7861/v1",
        keyPlaceholder: "本机一般随便填，如 local",
      },
    ];

    const ACTIONS = [
      ["", "不指定（自由发挥）"],
      ["walk", "walk 行走"],
      ["run", "run 奔跑"],
      ["idle", "idle 待机"],
      ["attack", "attack 攻击"],
      ["jump", "jump 跳跃"],
      ["cast", "cast 施法"],
    ];

    const SOURCE_TEXT = {
      file: "存在本机设置文件里的",
      patch: "写在 profile 的 YAML 里的",
      environment: "来自环境变量的",
      none: "还没有",
    };

    // A save reloads the plugin (the host re-registers the providers), and for a moment its route is
    // gone. The page must not answer that gap with "读不到设置" — it waits, and only then gives up.
    async function readConfigPatiently(tries) {
      let lastError;
      for (let attempt = 0; attempt < (tries || 8); attempt++) {
        try {
          return await readConfig();
        } catch (err) {
          lastError = err;
          await new Promise((resolve) => setTimeout(resolve, 250 + attempt * 150));
        }
      }
      throw lastError;
    }

    function copyWith(root, mutate) {
      const next = JSON.parse(JSON.stringify(root));
      mutate(next);
      return next;
    }

    function Field(props) {
      return jsxs("div", {
        style: props.half ? S.half : S.field,
        children: [
          jsx("label", { style: S.label, children: props.label }),
          props.children,
          props.hint ? jsx("span", { style: S.caption, children: props.hint }) : null,
        ],
      });
    }

    function Panel() {
      const [draft, setDraft] = useState(null);
      const [keys, setKeys] = useState({ qwen: "", doubao: "", openaiCompatible: "" });
      // Everything on the page is a foldable card. Groups start folded except the one you came for:
      // the first provider is open, so a fresh install shows a Key box without hunting.
      const [open, setOpen] = useState({ sheet: false, output: false, cli: false, advanced: false });
      const [openProv, setOpenProv] = useState({ qwen: true, doubao: false, "openai-compatible": false });
      const [busy, setBusy] = useState("");
      const [error, setError] = useState("");
      const [note, setNote] = useState("");
      const [tested, setTested] = useState(null);
      const alive = useRef(true);

      useEffect(() => {
        alive.current = true;
        readConfigPatiently()
          .then((config) => {
            if (alive.current) setDraft(config);
          })
          .catch((err) => {
            if (alive.current) setError(err.message);
          });
        return () => {
          alive.current = false;
        };
      }, []);

      const edit = useCallback((mutate) => {
        setDraft((current) => (current ? copyWith(current, mutate) : current));
      }, []);

      const reload = async () => {
        setBusy("reload");
        setError("");
        try {
          setDraft(await readConfigPatiently(12));
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy("");
        }
      };

      if (error) {
        return jsxs("div", {
          style: S.wrap,
          children: [
            jsx("div", { style: { ...S.note, color: C.bad }, children: "读不到设置：" + error }),
            jsxs("div", {
              style: S.actions,
              children: [
                jsx("button", {
                  style: S.primary,
                  disabled: busy === "reload",
                  onClick: reload,
                  children: busy === "reload" ? "重新读取中…" : "再读一次",
                }),
                jsx("span", {
                  style: S.caption,
                  children: "插件可能正在重新加载，或插件页的开关是关着的。",
                }),
              ],
            }),
          ],
        });
      }
      if (!draft) return jsx("div", { style: S.caption, children: "读取设置…" });

      const save = async () => {
        setBusy("save");
        setNote("");
        setTested(null);
        try {
          const patch = {
            providers: draft.providers,
            qwen: { baseUrl: draft.qwen.baseUrl, model: draft.qwen.model },
            doubao: { baseUrl: draft.doubao.baseUrl, model: draft.doubao.model },
            openaiCompatible: {
              baseUrl: draft.openaiCompatible.baseUrl,
              model: draft.openaiCompatible.model,
            },
            outputDir: draft.outputDir,
            timeoutMs: Number(draft.timeoutMs) || 0,
            // The CLI section is part of the same file, so it is part of the same patch. Leaving it out is
            // what made a typed repository root look unsavable: the page sent everything else, the host
            // answered with the cli it already had, and the field was repainted back to the old value
            // (2026-01). Sent on every save, empty strings included — clearing a box must clear the path.
            cli: {
              command: String((draft.cli && draft.cli.command) || "").trim(),
              python: String((draft.cli && draft.cli.python) || "").trim(),
              root: String((draft.cli && draft.cli.root) || "").trim(),
              timeoutMs: Number(draft.cli && draft.cli.timeoutMs) || 0,
            },
            sheet: {
              frames: Number(draft.sheet.frames) || 8,
              frameSize: Number(draft.sheet.frameSize) || 128,
              action: draft.sheet.action,
              anchor: !!draft.sheet.anchor,
              alphaFloor: Number(draft.sheet.alphaFloor) || 0,
              defringe: !!draft.sheet.defringe,
              align: draft.sheet.align,
              normalize: draft.sheet.normalize,
            },
          };
          // A key box is only sent when something was typed: an empty box means "keep the saved one".
          if (keys.qwen.trim()) patch.qwen.apiKey = keys.qwen.trim();
          if (keys.doubao.trim()) patch.doubao.apiKey = keys.doubao.trim();
          if (keys.openaiCompatible.trim()) patch.openaiCompatible.apiKey = keys.openaiCompatible.trim();
          const config = await writeConfig(patch);
          setDraft(config);
          setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
          setNote("已保存，下一次出图就用新设置——不用重启。");
        } catch (err) {
          // The write may have landed and only the reply been lost: read back before claiming failure.
          try {
            setDraft(await readConfigPatiently(6));
            setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
            setNote("已保存（回复没回来，但设置已经读到了），下一次出图就用新设置。");
          } catch {
            setError(err.message);
          }
        } finally {
          setBusy("");
        }
      };

      const test = async (provider) => {
        setBusy("test-" + provider);
        setTested(null);
        try {
          setTested(await testProvider(provider));
        } catch (err) {
          setTested({ ok: false, provider: provider, detail: err.message });
        } finally {
          setBusy("");
        }
      };

      const enabledOf = (id) => (draft.providers || []).indexOf(id) !== -1;
      const setEnabled = (id, on) =>
        edit((next) => {
          const list = (next.providers || []).filter((one) => one !== id);
          next.providers = on ? list.concat([id]) : list;
        });
      const keyHint = (one) => {
        const stored = draft[one.slot] && draft[one.slot].apiKey;
        const source = (draft.keySource && draft.keySource[one.id]) || "none";
        if (stored) return "已保存：" + stored + "（" + (SOURCE_TEXT[source] || source) + "）";
        return "还没有 Key（" + (SOURCE_TEXT[source] || source) + "）";
      };

      // One card per provider, one card per group of settings. A card states its own condition on the
      // header line, so the whole page can be read with everything folded: what is on, what is missing.
      const providerCard = (one) => {
        const slot = draft[one.slot] || {};
        const enabled = enabledOf(one.id);
        const expanded = !!openProv[one.id];
        const summary = enabled ? "模型 " + (slot.model || one.fallback) : "未启用";
        const header = jsxs("div", {
          style: S.cardHead,
          children: [
            jsx("button", {
              style: S.cardToggle,
              title: expanded ? "收起" : "展开",
              onClick: () => setOpenProv({ ...openProv, [one.id]: !expanded }),
              children: [
                jsx("span", { style: S.chevron, children: expanded ? "▼" : "▶" }),
                jsx("span", { style: S.cardTitle, children: one.label }),
                jsx("span", { style: S.cardSub, children: one.sub }),
              ],
            }),
            jsx("span", { style: { ...S.badge, color: enabled ? C.good : C.dim }, children: summary }),
            jsxs("label", {
              style: S.cardSwitch,
              children: [
                jsx("input", {
                  type: "checkbox",
                  checked: enabled,
                  onChange: (event) => setEnabled(one.id, event.target.checked),
                }),
                jsx("span", { style: S.caption, children: "启用" }),
              ],
            }),
          ],
        });
        if (!expanded) return jsx("div", { style: S.card, children: header }, "p-" + one.id);
        return jsx(
          "div",
          {
            style: S.card,
            children: [
              header,
              jsxs("div", {
                style: S.cardBody,
                children: [
                  jsxs("div", {
                    style: S.field,
                    children: [
                      jsx("label", { style: S.label, children: "API Key" }),
                      jsx("input", {
                        style: S.input,
                        type: "password",
                        autoComplete: "off",
                        placeholder: slot.apiKey ? "留空 = 不改动" : one.keyPlaceholder,
                        value: keys[one.keysKey],
                        onChange: (event) => setKeys({ ...keys, [one.keysKey]: event.target.value }),
                      }),
                      jsx("span", { style: S.caption, children: keyHint(one) }),
                    ],
                  }),
                  jsxs("div", {
                    style: S.inline,
                    children: [
                      jsx(Field, {
                        half: true,
                        label: "模型",
                        hint: one.modelHint,
                        children: jsx("input", {
                          style: S.input,
                          placeholder: one.fallback,
                          value: slot.model || "",
                          onChange: (event) => edit((next) => (next[one.slot].model = event.target.value)),
                        }),
                      }),
                      jsx(Field, {
                        half: true,
                        label: "端点（Base URL）",
                        hint: one.urlHint,
                        children: jsx("input", {
                          style: S.input,
                          placeholder: "https://…",
                          value: slot.baseUrl || "",
                          onChange: (event) => edit((next) => (next[one.slot].baseUrl = event.target.value)),
                        }),
                      }),
                    ],
                  }),
                  jsx("div", {
                    style: S.actions,
                    children: jsx("button", {
                      style: S.button,
                      disabled: busy === "test-" + one.id,
                      onClick: () => test(one.id),
                      children: busy === "test-" + one.id ? "测试中…" : "测试连接",
                    }),
                  }),
                ],
              }),
            ],
          },
          "p-" + one.id,
        );
      };

      const sheetSummary =
        String(draft.sheet.frames) +
        " 帧 · " +
        String(draft.sheet.frameSize) +
        "px" +
        (draft.sheet.action ? " · " + draft.sheet.action : " · 自由发挥") +
        (draft.sheet.anchor ? " · anchor" : "");
      const outputSummary =
        (draft.outputDir || "（当前目录）/output") +
        " · 超时 " +
        (Number(draft.timeoutMs) ? draft.timeoutMs + "ms" : "模型默认");

      const card = (key, title, summary, badgeColor, body) => {
        const expanded = !!open[key];
        return jsxs(
          "div",
          {
            style: S.card,
            children: [
              jsxs("div", {
                style: S.cardHead,
                children: [
                  jsx("button", {
                    style: S.cardToggle,
                    title: expanded ? "收起" : "展开",
                    onClick: () => setOpen({ ...open, [key]: !expanded }),
                    children: [
                      jsx("span", { style: S.chevron, children: expanded ? "▼" : "▶" }),
                      jsx("span", { style: S.cardTitle, children: title }),
                    ],
                  }),
                  jsx("span", { style: { ...S.badge, color: badgeColor || C.dim }, children: summary }),
                ],
              }),
              expanded ? jsx("div", { style: S.cardBody, children: body }) : null,
            ],
          },
          "g-" + key,
        );
      };

      const sheetBody = jsxs("div", {
        style: S.cardBody,
        children: [
          jsx("div", {
            style: S.caption,
            children: "调用时没写这些参数，就用这里的值。一句话让它出图时，这些就是它的默认。",
          }),
          jsxs("div", {
            style: S.inline,
            children: [
              jsx(Field, {
                half: true,
                label: "帧数",
                children: jsx("input", {
                  style: S.input,
                  value: String(draft.sheet.frames),
                  onChange: (event) => edit((next) => (next.sheet.frames = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "单帧尺寸（像素）",
                hint: "128 常规；256 大精灵",
                children: jsx("input", {
                  style: S.input,
                  value: String(draft.sheet.frameSize),
                  onChange: (event) => edit((next) => (next.sheet.frameSize = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "动作脚本",
                children: jsx("select", {
                  style: S.input,
                  value: draft.sheet.action,
                  onChange: (event) => edit((next) => (next.sheet.action = event.target.value)),
                  children: ACTIONS.map((one) => jsx("option", { value: one[0], children: one[1] }, one[0])),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "对齐方式",
                children: jsx("select", {
                  style: S.input,
                  value: draft.sheet.align,
                  onChange: (event) => edit((next) => (next.sheet.align = event.target.value)),
                  children: [
                    jsx("option", { value: "bottom-centroid", children: "bottom-centroid 贴地不抖" }, "a"),
                    jsx("option", { value: "bbox-center", children: "bbox-center 整体居中" }, "b"),
                    jsx("option", { value: "none", children: "none 保持原样" }, "c"),
                  ],
                }),
              }),
              jsx(Field, {
                half: true,
                label: "缩放归一",
                children: jsx("select", {
                  style: S.input,
                  value: draft.sheet.normalize,
                  onChange: (event) => edit((next) => (next.sheet.normalize = event.target.value)),
                  children: [
                    jsx("option", { value: "height", children: "height 按中位身高统一" }, "a"),
                    jsx("option", { value: "none", children: "none 同一比例" }, "b"),
                  ],
                }),
              }),
              jsx(Field, {
                half: true,
                label: "透明阈值 alphaFloor",
                hint: "≤ 这个值算背景，清零。默认 16",
                children: jsx("input", {
                  style: S.input,
                  value: String(draft.sheet.alphaFloor),
                  onChange: (event) => edit((next) => (next.sheet.alphaFloor = event.target.value)),
                }),
              }),
            ],
          }),
          jsxs("div", {
            style: { display: "flex", flexDirection: "column", gap: "8px" },
            children: [
              jsxs("label", {
                style: S.check,
                children: [
                  jsx("input", {
                    type: "checkbox",
                    checked: !!draft.sheet.anchor,
                    onChange: (event) => edit((next) => (next.sheet.anchor = event.target.checked)),
                  }),
                  jsxs("span", {
                    children: [
                      "先出角色设定图再出图集（anchor）",
                      jsx("br", {}),
                      jsx("span", {
                        style: S.caption,
                        children: "身份一致性最好，但一次图集 = 两次计费调用。",
                      }),
                    ],
                  }),
                ],
              }),
              jsxs("label", {
                style: S.check,
                children: [
                  jsx("input", {
                    type: "checkbox",
                    checked: !!draft.sheet.defringe,
                    onChange: (event) => edit((next) => (next.sheet.defringe = event.target.checked)),
                  }),
                  jsx("span", { children: "额外清掉「半透明 + 近白」的边缘像素（浅色精灵会误伤，默认关）" }),
                ],
              }),
            ],
          }),
        ],
      });

      const outputBody = jsxs("div", {
        style: S.cardBody,
        children: [
          jsxs("div", {
            style: S.inline,
            children: [
              jsx(Field, {
                half: true,
                label: "输出目录",
                hint: "留空写到 <当前目录>/output",
                children: jsx("input", {
                  style: S.input,
                  placeholder: "C:\\Users\\…\\Pictures\\uniimage",
                  value: draft.outputDir,
                  onChange: (event) => edit((next) => (next.outputDir = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "单次请求超时（毫秒）",
                hint: "0 = 用模型自带默认。一张大图常常一两分钟。",
                children: jsx("input", {
                  style: S.input,
                  placeholder: "0",
                  value: String(draft.timeoutMs),
                  onChange: (event) => edit((next) => (next.timeoutMs = event.target.value)),
                }),
              }),
            ],
          }),
        ],
      });

      const advancedBody = jsxs("div", {
        style: S.cardBody,
        children: [
          jsx("div", {
            style: S.caption,
            children: "设置存在下面这个文件里（只有你这个账号能读）。环境变量里的 Key 随时可用，不受这里影响。",
          }),
          jsx("code", { style: S.path, children: draft.path }),
          jsx("div", {
            style: S.actions,
            children: jsx("button", {
              style: S.button,
              disabled: busy === "clear",
              onClick: async () => {
                setBusy("clear");
                setNote("");
                try {
                  setDraft(await writeConfig({ qwen: { apiKey: "" }, doubao: { apiKey: "" }, openaiCompatible: { apiKey: "" } }));
                  setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
                  setNote("三个 Key 都清掉了（环境变量里的 Key 仍然可用）。");
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy("");
                }
              },
              children: "清除已保存的 Key",
            }),
          }),
        ],
      });

      // The optional Python door. It sits after 出图默认值 because it is a second way to draw, not a
      // provider: a card here can only pass arguments to the vendored CLI, so it shows where that CLI is,
      // not a key. Everything folded: one line saying whether a CLI was found.
      const cli = draft.cli || { command: "", python: "", root: "", timeoutMs: 180000 };
      // Edits to the CLI card go through this: the section is optional in the file, so a draft that never
      // had one must not make an assignment into a missing section throw inside a React event handler — an
      // exception there leaves the field looking typed and the draft untouched, which is how this section
      // stayed unsavable.
      const editCli = (mutate) =>
        edit((next) => {
          next.cli = { command: "", python: "", root: "", timeoutMs: 180000, ...(next.cli || {}) };
          mutate(next.cli);
        });
      const cliSummary = cli.command
        ? "自定义命令"
        : (cli.root ? cli.root : "自动查找仓库") + (cli.python ? " · " + cli.python : " · 自动选解释器");
      const cliBody = jsxs("div", {
        style: S.cardBody,
        children: [
          jsx("div", {
            style: S.caption,
            children:
              "可选。仓库里的 sprite-gen Python CLI 作为高级后端：模型可以用 sprite_gen_cli 工具调它的 gen / prepare / compose-atlas 等动词，做本插件核心层没实现的事（色度键透明、朝向检查）。不留空也可以——工具会在仓库里自己找。",
          }),
          jsxs("div", {
            style: S.inline,
            children: [
              jsx(Field, {
                half: true,
                label: "仓库根目录",
                hint: "含 sprite_gen/cli.py 的那一层；留空从插件自身向上找",
                children: jsx("input", {
                  style: S.input,
                  placeholder: "如 D:\\Projects\\AI\\sprite-provider",
                  value: cli.root || "",
                  onChange: (event) => editCli((one) => (one.root = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "Python 解释器",
                hint: "留空按平台试 python3 / python / py",
                children: jsx("input", {
                  style: S.input,
                  placeholder: "如 python3 或 venv 里的绝对路径",
                  value: cli.python || "",
                  onChange: (event) => editCli((one) => (one.python = event.target.value)),
                }),
              }),
            ],
          }),
          jsxs("div", {
            style: S.inline,
            children: [
              jsx(Field, {
                label: "完整命令（覆盖上面两项）",
                hint: "填了就用它，不再加 -m sprite_gen.cli；适合 pipx / venv 包装脚本",
                children: jsx("input", {
                  style: S.input,
                  placeholder: "如 sprite-gen 或 C:\\venv\\Scripts\\python.exe",
                  value: cli.command || "",
                  onChange: (event) => editCli((one) => (one.command = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "单次超时（毫秒）",
                hint: "0 = 180000",
                children: jsx("input", {
                  style: S.input,
                  value: String(cli.timeoutMs),
                  onChange: (event) => editCli((one) => (one.timeoutMs = event.target.value)),
                }),
              }),
            ],
          }),
          jsxs("div", {
            style: S.actions,
            children: [
              jsx("button", {
                style: S.button,
                disabled: busy === "cli",
                onClick: async () => {
                  setBusy("cli");
                  setNote("");
                  try {
                    // Save first: the host reads the file, not this draft, so an unsaved path would be
                    // tested as the path it is not.
                    await save();
                    setTested(await testProvider("cli"));
                  } catch (err) {
                    setTested({ ok: false, provider: "sprite-gen CLI", detail: err.message });
                  } finally {
                    setBusy("");
                  }
                },
                children: busy === "cli" ? "检测中…" : "检测 CLI（不花钱）",
              }),
              jsx("span", { style: S.caption, children: "只导入包看是否能跑，不出图，不计费" }),
            ],
          }),
        ],
      });

      const onCount = (draft.providers || []).length;
      return jsxs("div", {
        style: S.wrap,
        children: [
          jsxs("div", {
            style: S.head,
            children: [
              jsxs("div", {
                style: { display: "flex", flexDirection: "column", gap: "3px" },
                children: [
                  jsx("div", { style: S.title, children: "精灵图 / UniImage" }),
                  jsx("div", {
                    style: S.caption,
                    children: onCount + " 个绘图服务已启用 · 保存后下一次调用即生效，不用重启",
                  }),
                ],
              }),
              jsx("span", { style: S.caption, children: "改完在底部点保存" }),
            ],
          }),

          jsxs("div", {
            style: S.group,
            children: [
              jsx("div", { style: S.groupTitle, children: "模型服务" }),
              jsx("div", {
                style: S.caption,
                children:
                  "每个卡片是一个真实的适配器；没启用的不会注册给模型。这个仓库目前实现了三个——要加 Gemini、Flux 之类，得先有对应的适配器代码。",
              }),
              PROVIDERS.map(providerCard),
            ],
          }),

          jsxs("div", {
            style: S.group,
            children: [
              jsx("div", { style: S.groupTitle, children: "出图默认值" }),
              card("sheet", "精灵图", sheetSummary, C.fg, sheetBody),
              card("output", "输出与超时", outputSummary, C.dim, outputBody),
            ],
          }),

          jsxs("div", {
            style: S.group,
            children: [
              jsx("div", { style: S.groupTitle, children: "高级后端（可选）" }),
              card("cli", "sprite-gen CLI", cliSummary, cli.command || cli.root ? C.good : C.dim, cliBody),
            ],
          }),

          jsxs("div", {
            style: S.group,
            children: [
              jsx("div", { style: S.groupTitle, children: "维护" }),
              card("advanced", "Key 与配置文件", draft.path, C.dim, advancedBody),
            ],
          }),

          jsxs("div", {
            style: S.footer,
            children: [
              jsxs("div", {
                style: S.actions,
                children: [
                  jsx("button", {
                    style: S.primary,
                    disabled: busy === "save",
                    onClick: save,
                    children: busy === "save" ? "保存中…" : "保存",
                  }),
                  jsx("button", {
                    style: S.button,
                    disabled: busy === "reload",
                    onClick: async () => {
                      setBusy("reload");
                      setNote("");
                      try {
                        setDraft(await readConfig());
                        setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
                      } catch (err) {
                        setError(err.message);
                      } finally {
                        setBusy("");
                      }
                    },
                    children: "重新读取",
                  }),
                  jsx("span", { style: S.caption, children: "保存后下一次调用即生效，不用重启" }),
                ],
              }),
              note ? jsx("div", { style: { ...S.note, color: C.good }, children: note }) : null,
              tested
                ? jsx("div", {
                    style: { ...S.note, color: tested.ok ? C.good : C.bad },
                    children: (tested.ok ? "✓ " : "✗ ") + tested.provider + "：" + tested.detail,
                  })
                : null,
            ],
          }),
        ],
      });
    }

    /** The one-liner the plugin list shows — and what a collapsed `plugins.bundle.config` renders. */
    function PanelEntry(props) {
      if (props && props.view === "summary") {
        return jsx("span", { style: { fontSize: "12px", color: C.dim }, children: "精灵图 / UniImage：Key、模型与图集默认值" });
      }
      return jsx(Panel, {});
    }

    const inject = ["slots"];

    function apply(ctx) {
      const slots = ctx && (ctx.slots || (typeof ctx.get === "function" ? ctx.get("slots") : undefined));
      if (!slots || typeof slots.inject !== "function" || typeof slots.register !== "function") return;

      const registerFor = (slot, options) => {
        try {
          slots.inject(slot, () => slots.register({ name: slot, inject: () => ({}), ...options }, PanelEntry));
        } catch (err) {
          if (typeof console !== "undefined") console.warn("[sprite-provider] 注册 " + slot + " 失败:", err);
        }
      };

      // The plugin's own 设置 tab. Both names, because a profile may hold either.
      registerFor("plugins.bundle.config", { key: "sprite-provider" });
      registerFor("plugins.bundle.config", { key: "dsh-sprite-provider" });
      // And the app-level settings list, which needs no bundle name to be found.
      registerFor("settings.section", { id: "sprite-provider", order: 80, label: () => "精灵图 / UniImage" });
      registerFor("plugins.bundle.activation", { key: "sprite-provider" });
    }

    exports.apply = apply;
    exports.inject = inject;
    exports.Panel = Panel;
    module.exports = exports;
    return module.exports;
  },
});
