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
      // The panel's own edge is the divider against the plugin list, so the fields need a gutter of
      // their own: flush against that edge they read as cut off rather than as a full-width form.
      wrap: {
        display: "flex",
        flexDirection: "column",
        gap: "18px",
        maxWidth: "756px",
        padding: "0 18px",
        boxSizing: "border-box",
        color: C.fg,
      },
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
        paddingBottom: "10px",
        borderTop: "1px solid " + C.line,
        // The page is taller than the viewport, so the save bar rides the bottom edge instead of the
        // end of the document. `Canvas` is the browser's own page colour, so it matches the theme.
        position: "sticky",
        bottom: "0",
        zIndex: 2,
        background: "Canvas",
        // Full bleed: the bar's background has to cover the whole width while the page scrolls under
        // it, but its buttons line up with the fields above, which start at the page's gutter.
        marginLeft: "-18px",
        marginRight: "-18px",
        paddingLeft: "18px",
        paddingRight: "18px",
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
      // A filled box nobody typed into: same shape as `input`, dimmed, so "this is what a call uses"
      // and "this is what I typed" never look alike.
      path: { fontSize: "11.5px", color: C.dim, wordBreak: "break-all", fontFamily: "ui-monospace, monospace" },
    };

    // Derived from `input`, not written out again: a value carried over from the defaults is still a
    // field, and a field with no border or padding reads as broken rather than as "not yours yet".
    S.inputDefault = { ...S.input, color: C.dim };
    // The key line: one box, whether it shows a key or waits for a new one.
    S.keyBox = {
      ...S.input,
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "10px",
      paddingRight: "6px",
    };
    S.keyValue = {
      fontFamily: "ui-monospace, monospace",
      fontSize: "12.5px",
      letterSpacing: ".02em",
      userSelect: "none",
      cursor: "default",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    };
    S.linkButton = {
      border: "none",
      background: "transparent",
      color: C.accent,
      fontSize: "12px",
      padding: "0 2px",
      cursor: "pointer",
    };
    // Label on the left, state on the right: the box says what the value is, the chip says where it
    // came from, and no third line is needed to explain it.
    S.fieldHead = { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "8px" };
    S.chip = {
      fontSize: "11px",
      lineHeight: "17px",
      padding: "0 7px",
      borderRadius: "999px",
      border: "1px solid " + C.line,
      color: C.dim,
      whiteSpace: "nowrap",
    };
    S.chipOn = { ...S.chip, color: C.good, borderColor: "rgba(47,158,107,.45)" };
    S.captionRow = { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" };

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
        modelHint: "默认 qwen-image-3.5",
        urlHint: "默认官方兼容模式端点",
        keyPlaceholder: "sk- 开头的 Key",
      },
      {
        id: "doubao",
        slot: "doubao",
        keysKey: "doubao",
        label: "豆包",
        sub: "火山方舟 / Seedream",
        fallback: "doubao-seedream-…",
        modelHint: "默认 Seedream 模型",
        urlHint: "默认方舟 v3 端点",
        keyPlaceholder: "方舟 ARK Key",
      },
      {
        id: "openai-compatible",
        slot: "openaiCompatible",
        keysKey: "openaiCompatible",
        label: "OpenAI 兼容",
        sub: "本机 SDXL、ComfyUI、自建网关",
        fallback: "服务端自选",
        modelHint: "默认由服务端选择",
        urlHint: "如 http://127.0.0.1:7861/v1",
        keyPlaceholder: "本机服务通常任意值，如 local",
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

    // Same names the host reads when a slot is empty (`core/settings.ts` keySource).
    const ENV_NAME = {
      qwen: "DASHSCOPE_API_KEY",
      doubao: "ARK_API_KEY",
      "openai-compatible": "OPENAI_COMPAT_API_KEY",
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
          jsxs("div", {
            style: S.fieldHead,
            children: [
              jsx("label", { style: S.label, children: props.label }),
              props.aside ? jsx("span", { style: props.asideOn ? S.chipOn : S.chip, children: props.aside }) : null,
            ],
          }),
          props.children,
          props.hint ? jsx("span", { style: S.caption, children: props.hint }) : null,
        ],
      });
    }

    function Panel() {
      const [draft, setDraft] = useState(null);
      const [keys, setKeys] = useState({ qwen: "", doubao: "", openaiCompatible: "" });
      // Which key line is open for typing. A card with a key shows the mask in a box; "更换" turns that
      // same box into an input, and 取消 turns it back.
      const [replacing, setReplacing] = useState({});

      // Everything on the page is a foldable card. Groups start folded except the one you came for:
      // the first provider is open, so a fresh install shows a Key box without hunting.
      const [open, setOpen] = useState({ sheet: false, output: false, cli: false, advanced: false });
      const [openProv, setOpenProv] = useState({ qwen: true, doubao: false, "openai-compatible": false });
      const [busy, setBusy] = useState("");
      const [error, setError] = useState("");
      const [note, setNote] = useState("");
      const [tested, setTested] = useState(null);
      // Which endpoint/model boxes a person actually typed into. A save sends only those: the boxes now
      // show the provider's defaults as their value, and writing those defaults into the file would pin
      // today's default forever, so an untouched box is left out of the patch entirely.
      const touched = useRef({});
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

      // `quiet` is for the buttons that save as a side effect (检测 CLI): they report the probe, not the write.
      const save = async (options) => {
        const quiet = !!(options && options.quiet);
        setBusy("save");
        if (!quiet) {
          setNote("");
          setTested(null);
        }
        try {
          // Endpoint and model go out only when someone typed into that box. Everything else on the
          // page is a plain value, so it is sent every time, empty strings included.
          const endpointPatch = (id, slot) => {
            const out = {};
            if (touched.current[id + ".baseUrl"]) out.baseUrl = String((slot && slot.baseUrl) || "").trim();
            if (touched.current[id + ".model"]) out.model = String((slot && slot.model) || "").trim();
            return out;
          };
          const patch = {
            providers: draft.providers,
            qwen: endpointPatch("qwen", draft.qwen),
            doubao: endpointPatch("doubao", draft.doubao),
            openaiCompatible: endpointPatch("openai-compatible", draft.openaiCompatible),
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
              palette: Number(draft.sheet.palette) || 0,
            },
          };
          // A key box is only sent when something was typed: an empty box means "keep the saved one".
          if (keys.qwen.trim()) patch.qwen.apiKey = keys.qwen.trim();
          if (keys.doubao.trim()) patch.doubao.apiKey = keys.doubao.trim();
          if (keys.openaiCompatible.trim()) patch.openaiCompatible.apiKey = keys.openaiCompatible.trim();
          const config = await writeConfig(patch);
          setDraft(config);
          touched.current = {};
          setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
          setReplacing({});
          setNote(quiet ? "" : "已保存。下一次调用生效。");
        } catch (err) {
          // The write may have landed and only the reply been lost: read back before claiming failure.
          try {
            setDraft(await readConfigPatiently(6));
            setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
          setReplacing({});
            setNote(quiet ? "" : "已保存（回复未返回，配置已重新读到）。");
          } catch {
            setError(err.message);
          }
        } finally {
          setBusy("");
        }
      };

      // A probe's answer is drawn inside the card that owns the button, not in the footer: the page is
      // taller than the viewport, so a status line at the bottom is off-screen exactly when it matters.
      const test = async (provider) => {
        setBusy("test-" + provider);
        setTested(null);
        try {
          const answer = await testProvider(provider);
          // The answer carries the config it judged, key source included: the Key line in the card follows
          // the same read, so a variable set a moment ago appears here without pressing 重新读取. Only the
          // provider blocks are adopted, so unsaved edits elsewhere on the page survive the click.
          if (answer && answer.config) {
            setDraft((one) =>
              one
                ? Object.assign({}, one, {
                    keySource: answer.config.keySource,
                    qwen: answer.config.qwen,
                    doubao: answer.config.doubao,
                    openaiCompatible: answer.config.openaiCompatible,
                  })
                : answer.config,
            );
          }
          setTested(Object.assign({ slot: provider }, answer));
        } catch (err) {
          setTested({ ok: false, slot: provider, provider: provider, detail: err.message });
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
        const slot = draft[one.slot] || {};
        const source = slot.apiKeySource || (draft.keySource && draft.keySource[one.id]) || "none";
        // Where the key came from, in as few words as the fact allows. The box above already shows the
        // mask, so printing it again here says nothing and reads as a second key.
        if (source === "file") return "来源：设置文件";
        if (source === "patch") return "来源：profile 配置";
        if (source === "environment") return "来源：环境变量 " + ENV_NAME[one.id];
        if (slot.apiKeySet) return "来源：已设置";
        // A line reading "not set" while a variable is named is not a contradiction once it says what to
        // do about it.
        return "未设置：填到上面的框，或设 " + ENV_NAME[one.id] + " 环境变量";
      };

      // The answer to a card's button, rendered under that button. `slot` is which button asked.
      const resultOf = (slot) =>
        tested && tested.slot === slot
          ? jsx("div", {
              style: { ...S.note, color: tested.ok ? C.good : C.bad },
              children: (tested.ok ? "✓ " : "✗ ") + tested.provider + "：" + tested.detail,
            })
          : null;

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
                      jsxs("div", {
                        style: S.fieldHead,
                        children: [
                          jsx("label", { style: S.label, children: "API Key" }),
                          jsx("span", {
                            style: slot.apiKeySet ? S.chipOn : S.chip,
                            children: slot.apiKeySet ? "已配置" : "未填写",
                          }),
                        ],
                      }),
                      // One box either way. With a key it shows the mask, which is text and so can be
                      // made unselectable ("更换" swaps that box for an input); stacking a second box
                      // under the mask read as two separate fields.
                      slot.apiKeySet && !replacing[one.id]
                        ? jsxs("div", {
                            style: S.keyBox,
                            children: [
                              jsx("span", {
                                style: S.keyValue,
                                title: "只显示前 6 位与后 4 位；不能选中复制",
                                children: slot.apiKey,
                              }),
                              jsx("button", {
                                type: "button",
                                style: S.linkButton,
                                onClick: () => setReplacing({ ...replacing, [one.id]: true }),
                                children: "更换",
                              }),
                            ],
                          })
                        : jsx("input", {
                            style: S.input,
                            type: "password",
                            autoComplete: "off",
                            autoFocus: !!replacing[one.id],
                            placeholder: slot.apiKeySet ? "粘贴新的 Key" : one.keyPlaceholder,
                            value: keys[one.keysKey],
                            onChange: (event) => setKeys({ ...keys, [one.keysKey]: event.target.value }),
                          }),
                      jsxs("div", {
                        style: S.captionRow,
                        children: [
                          jsx("span", { style: S.caption, children: keyHint(one) }),
                          replacing[one.id]
                            ? jsx("button", {
                                type: "button",
                                style: S.linkButton,
                                onClick: () => {
                                  setKeys({ ...keys, [one.keysKey]: "" });
                                  setReplacing({ ...replacing, [one.id]: false });
                                },
                                children: "取消",
                              })
                            : null,
                        ],
                      }),
                    ],
                  }),
                  jsxs("div", {
                    style: S.inline,
                    children: [
                      jsx(Field, {
                        half: true,
                        label: "模型",
                        aside: slot.modelInherited ? "默认" : slot.model ? "已保存" : "可选",
                        asideOn: !slot.modelInherited && !!slot.model,
                        children: jsx("input", {
                          style: slot.modelInherited ? S.inputDefault : S.input,
                          placeholder: one.fallback,
                          value: slot.model || "",
                          onChange: (event) => {
                            touched.current[one.id + ".model"] = true;
                            edit((next) => (next[one.slot].model = event.target.value));
                          },
                        }),
                      }),
                      jsx(Field, {
                        half: true,
                        label: "端点（Base URL）",
                        aside: slot.baseUrlInherited ? "默认" : "已保存",
                        asideOn: !slot.baseUrlInherited,
                        children: jsx("input", {
                          style: slot.baseUrlInherited ? S.inputDefault : S.input,
                          placeholder: "https://…",
                          value: slot.baseUrl || "",
                          onChange: (event) => {
                            touched.current[one.id + ".baseUrl"] = true;
                            edit((next) => (next[one.slot].baseUrl = event.target.value));
                          },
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
                  resultOf(one.id),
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
            children: "调用未指定这些参数时，使用下面的值。",
          }),
          jsxs("div", {
            style: S.inline,
            children: [
              jsx(Field, {
                half: true,
                label: "帧数",
                hint: "默认 8",
                children: jsx("input", {
                  style: S.input,
                  value: String(draft.sheet.frames),
                  onChange: (event) => edit((next) => (next.sheet.frames = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "单帧尺寸（像素）",
                hint: "默认 128；大精灵用 256",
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
                    jsx("option", { value: "bottom-centroid", children: "bottom-centroid（脚底对齐）" }, "a"),
                    jsx("option", { value: "bbox-center", children: "bbox-center（整体居中）" }, "b"),
                    jsx("option", { value: "none", children: "none（不平移）" }, "c"),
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
                    jsx("option", { value: "height", children: "height（按身高归一）" }, "a"),
                    jsx("option", { value: "none", children: "none（不缩放）" }, "b"),
                  ],
                }),
              }),
              jsx(Field, {
                half: true,
                label: "透明阈值（alphaFloor）",
                hint: "≤ 该值视为背景并清零；默认 16",
                children: jsx("input", {
                  style: S.input,
                  value: String(draft.sheet.alphaFloor),
                  onChange: (event) => edit((next) => (next.sheet.alphaFloor = event.target.value)),
                }),
              }),
              jsx(Field, {
                half: true,
                label: "颜色数上限（palette）",
                hint: "整批一套色板，透明不动；默认 0 不限制，像素风常填 24",
                children: jsx("input", {
                  style: S.input,
                  value: String(draft.sheet.palette ?? 0),
                  onChange: (event) => edit((next) => (next.sheet.palette = event.target.value)),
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
                      "先出角色设定图（anchor）",
                      jsx("br", {}),
                      jsx("span", {
                        style: S.caption,
                        children: "身份一致性更好，每次图集多一次模型调用。",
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
                  jsx("span", { children: "清除半透明近白边缘像素（浅色精灵可能误伤，默认关闭）" }),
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
                hint: "默认 <当前目录>/output",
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
                hint: "默认 0（用服务端默认）；大图通常 1–2 分钟",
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
            children: "设置保存在以下文件。Key 输入框留空时，读取同名环境变量。",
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
          setReplacing({});
                  setNote("已清除保存的 Key。");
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
        : (cli.root ? cli.root : "自动查找仓库") + (cli.python ? " · " + cli.python : " · 自动选择解释器");
      const cliBody = jsxs("div", {
        style: S.cardBody,
        children: [
          jsx("div", {
            style: S.caption,
            children:
              "调用仓库内的 sprite-gen Python CLI，用于原生工具未覆盖的能力：色度键透明、朝向校验、compose-atlas 等。不填时自动查找仓库与解释器。",
          }),
          jsxs("div", {
            style: S.inline,
            children: [
              jsx(Field, {
                half: true,
                label: "仓库根目录",
                hint: "含 sprite_gen/cli.py 的那一层；默认自动查找",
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
                hint: "默认自动选择（python3 / python / py）",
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
                label: "完整命令（优先于上面两项）",
                hint: "直接指定可执行文件，不再追加 -m sprite_gen.cli",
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
                hint: "默认 180000",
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
                  setTested(null);
                  try {
                    // Save first: the host reads the file, not this draft, so an unsaved path would be
                    // tested as the path it is not. Quietly — the answer to this button is the probe.
                    await save({ quiet: true });
                    setTested(Object.assign({ slot: "cli" }, await testProvider("cli")));
                  } catch (err) {
                    setTested({ ok: false, slot: "cli", provider: "sprite-gen CLI", detail: err.message });
                  } finally {
                    setBusy("");
                  }
                },
                children: busy === "cli" ? "检测中…" : "检测 CLI",
              }),
            ],
          }),
          resultOf("cli"),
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
                    children: onCount + " 个绘图服务已启用",
                  }),
                ],
              }),
            ],
          }),

          jsxs("div", {
            style: S.group,
            children: [
              jsx("div", { style: S.groupTitle, children: "模型服务" }),
              jsx("div", {
                style: S.caption,
                children: "卡片即适配器；未启用的不会注册给模型。",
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
              jsx("div", { style: S.groupTitle, children: "高级后端" }),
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
                    style: { ...S.primary, minWidth: "96px" },
                    disabled: busy === "save",
                    onClick: () => save(),
                    children: busy === "save" ? "保存中…" : "保存",
                  }),
                  jsx("button", {
                    style: { ...S.button, minWidth: "96px" },
                    disabled: busy === "reload",
                    onClick: async () => {
                      setBusy("reload");
                      setNote("");
                      try {
                        setDraft(await readConfig());
                        setKeys({ qwen: "", doubao: "", openaiCompatible: "" });
          setReplacing({});
                      } catch (err) {
                        setError(err.message);
                      } finally {
                        setBusy("");
                      }
                    },
                    children: busy === "reload" ? "读取中…" : "重新读取",
                  }),
                ],
              }),
              note ? jsx("div", { style: { ...S.note, color: C.good }, children: note }) : null,
            ],
          }),
        ],
      });
    }

    /** The one-liner the plugin list shows — and what a collapsed `plugins.bundle.config` renders. */
    function PanelEntry(props) {
      if (props && props.view === "summary") {
        return jsx("span", { style: { fontSize: "12px", color: C.dim }, children: "精灵图 / UniImage：模型服务、默认值与 CLI" });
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
