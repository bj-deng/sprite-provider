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
    };

    const PROVIDERS = [
      { id: "qwen", label: "千问（DashScope / qwen-image）" },
      { id: "doubao", label: "豆包（Seedream，代码已写、未真机验证）" },
      { id: "openai-compatible", label: "OpenAI 兼容端点（本机 SDXL 等）" },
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

      const keyHint = (provider, stored) => {
        const source = (draft.keySource && draft.keySource[provider]) || "none";
        if (stored) return "已保存：" + stored + "（" + (SOURCE_TEXT[source] || source) + "）";
        return "还没有 Key（" + (SOURCE_TEXT[source] || source) + "）";
      };

      const checkBoxes = jsx("div", {
        style: { display: "flex", flexDirection: "column", gap: "8px" },
        children: PROVIDERS.map((one) =>
          jsxs(
            "label",
            {
              style: S.check,
              children: [
                jsx("input", {
                  type: "checkbox",
                  checked: (draft.providers || []).indexOf(one.id) !== -1,
                  onChange: (event) => {
                    const on = event.target.checked;
                    edit((next) => {
                      const list = (next.providers || []).filter((id) => id !== one.id);
                      next.providers = on ? list.concat([one.id]) : list;
                    });
                  },
                }),
                jsx("span", { children: one.label }),
              ],
            },
            one.id,
          ),
        ),
      });

      return jsxs("div", {
        style: S.wrap,
        children: [
          jsxs("div", {
            style: S.section,
            children: [
              jsx("div", { style: S.title, children: "绘图模型" }),
              jsx("div", { style: S.caption, children: "勾上哪个，工具就能用哪个。没勾的不会注册。" }),
              checkBoxes,
            ],
          }),

          jsxs("div", {
            style: S.section,
            children: [
              jsx("div", { style: S.title, children: "千问（DashScope）" }),
              jsxs("div", {
                style: S.field,
                children: [
                  jsx("label", { style: S.label, children: "API Key" }),
                  jsx("input", {
                    style: S.input,
                    type: "password",
                    autoComplete: "off",
                    placeholder: draft.qwen.apiKey ? "留空 = 不改动" : "粘贴 sk- 开头的 Key",
                    value: keys.qwen,
                    onChange: (event) => setKeys({ ...keys, qwen: event.target.value }),
                  }),
                  jsx("span", { style: S.caption, children: keyHint("qwen", draft.qwen.apiKey) }),
                ],
              }),
              jsxs("div", {
                style: S.inline,
                children: [
                  jsx(Field, {
                    half: true,
                    label: "模型",
                    hint: "留空用默认 qwen-image-3.5",
                    children: jsx("input", {
                      style: S.input,
                      placeholder: "qwen-image-3.5",
                      value: draft.qwen.model,
                      onChange: (event) => edit((next) => (next.qwen.model = event.target.value)),
                    }),
                  }),
                  jsx(Field, {
                    half: true,
                    label: "端点（Base URL）",
                    hint: "留空用官方兼容模式地址",
                    children: jsx("input", {
                      style: S.input,
                      placeholder: "https://…/compatible-mode/v1",
                      value: draft.qwen.baseUrl,
                      onChange: (event) => edit((next) => (next.qwen.baseUrl = event.target.value)),
                    }),
                  }),
                ],
              }),
              jsx("div", {
                style: S.actions,
                children: jsx("button", {
                  style: S.button,
                  disabled: busy === "test-qwen",
                  onClick: () => test("qwen"),
                  children: busy === "test-qwen" ? "测试中…" : "测试千问 Key",
                }),
              }),
            ],
          }),

          jsxs("div", {
            style: S.section,
            children: [
              jsx("div", { style: S.title, children: "OpenAI 兼容端点" }),
              jsx("div", {
                style: S.caption,
                children: "本机 SDXL（http://127.0.0.1:7861/v1）之类，本地跑不花钱。",
              }),
              jsxs("div", {
                style: S.inline,
                children: [
                  jsx(Field, {
                    half: true,
                    label: "Base URL",
                    children: jsx("input", {
                      style: S.input,
                      placeholder: "http://127.0.0.1:7861/v1",
                      value: draft.openaiCompatible.baseUrl,
                      onChange: (event) => edit((next) => (next.openaiCompatible.baseUrl = event.target.value)),
                    }),
                  }),
                  jsx(Field, {
                    half: true,
                    label: "模型",
                    children: jsx("input", {
                      style: S.input,
                      placeholder: "留空让服务端自己选",
                      value: draft.openaiCompatible.model,
                      onChange: (event) => edit((next) => (next.openaiCompatible.model = event.target.value)),
                    }),
                  }),
                ],
              }),
              jsxs("div", {
                style: S.inline,
                children: [
                  jsx(Field, {
                    half: true,
                    label: "API Key",
                    hint: keyHint("openai-compatible", draft.openaiCompatible.apiKey),
                    children: jsx("input", {
                      style: S.input,
                      type: "password",
                      autoComplete: "off",
                      placeholder: draft.openaiCompatible.apiKey ? "留空 = 不改动" : "本机一般随便填，如 local",
                      value: keys.openaiCompatible,
                      onChange: (event) => setKeys({ ...keys, openaiCompatible: event.target.value }),
                    }),
                  }),
                  jsx("div", {
                    style: { ...S.half, justifyContent: "flex-end" },
                    children: jsx("button", {
                      style: S.button,
                      disabled: busy === "test-openai-compatible",
                      onClick: () => test("openai-compatible"),
                      children: busy === "test-openai-compatible" ? "测试中…" : "测试端点",
                    }),
                  }),
                ],
              }),
            ],
          }),

          jsxs("div", {
            style: S.section,
            children: [
              jsx("div", { style: S.title, children: "输出与超时" }),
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
          }),

          jsxs("div", {
            style: S.section,
            children: [
              jsx("div", { style: S.title, children: "精灵图默认值" }),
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
          }),

          jsxs("div", {
            style: { ...S.actions, paddingTop: "4px" },
            children: [
              jsx("button", { style: S.primary, disabled: busy === "save", onClick: save, children: busy === "save" ? "保存中…" : "保存" }),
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
              jsx("button", {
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
            ],
          }),

          note ? jsx("div", { style: { ...S.note, color: C.good }, children: note }) : null,
          tested
            ? jsx("div", {
                style: { ...S.note, color: tested.ok ? C.good : C.bad },
                children: (tested.ok ? "✓ " : "✗ ") + tested.provider + "：" + tested.detail,
              })
            : null,
          jsxs("div", {
            style: { ...S.caption, borderTop: "1px solid " + C.line, paddingTop: "10px" },
            children: [
              "设置存在 ",
              jsx("code", { style: { fontSize: "11.5px" }, children: draft.path }),
              "（只有你这个账号能读）。保存后下一次调用即生效，无需重启。",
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
