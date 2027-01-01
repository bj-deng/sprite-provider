/**
 * Smoke test for an *installed* copy of this package, run with the harness's own Node.
 *
 *   node smoke.mjs            # offline: registers the tools, no network
 *   node smoke.mjs --live     # one real `generate_image` call on qwen (needs DASHSCOPE_API_KEY, costs money)
 *
 * It imports the built plugin exactly as a DSH profile would (`import pkg from "sprite-provider"`-shaped:
 * here the relative path to `dist/`), hands it a fake `ctx.tools`, and drives the registered tool. What it
 * cannot prove: that DSH itself mounts the plugin — that needs the app restarted with the bundle in the
 * profile.
 */
import path from "node:path";
import { mkdir, stat } from "node:fs/promises";

const live = process.argv.includes("--live");
const plugin = (await import("./dist/hosts/dsh/index.js")).default;

const registered = [];
const ctx = {
  tools: {
    register(definition) {
      registered.push(definition);
      return () => {};
    },
  },
  effect(run) {
    return run();
  },
};

const outputDir = path.resolve(process.env.SMOKE_OUTPUT_DIR ?? "./smoke-output");
await mkdir(outputDir, { recursive: true });

const config = plugin.Config({
  providers: ["qwen", "openai-compatible"],
  dashscopeApiKey: process.env.DASHSCOPE_API_KEY ?? "",
  openaiCompatibleBaseUrl: process.env.SMOKE_COMPAT_BASE_URL ?? "http://localhost:7861/v1",
  openaiCompatibleApiKey: "local",
  outputDir,
});

plugin.apply(ctx, config);

const names = registered.map((one) => one.name);
const ok = (label, value, detail) => console.log(`${value ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
console.log(`plugin: ${plugin.name}  inject: ${JSON.stringify(plugin.inject)}`);
ok("registers both tools", names.length === 2, names.join(","));

const generate = registered.find((one) => one.name === "generate_image");
const parameters = generate.parameters;
ok("prompt required", (parameters.required ?? []).includes("prompt"), JSON.stringify(parameters.required));
ok(
  "provider enum",
  JSON.stringify(parameters.properties.provider.enum) === JSON.stringify(["qwen", "doubao", "openai-compatible"]),
  JSON.stringify(parameters.properties.provider.enum),
);

const listTool = registered.find((one) => one.name === "list_image_providers");
const capabilities = await listTool.execute({}, { signal: new AbortController().signal });
console.log(`providers: ${capabilities.map((one) => `${one.name}/${one.transparent}`).join(", ")}`);

if (!live) {
  console.log("\noffline checks only; pass --live for one real qwen call");
  process.exit(0);
}

const value = await generate.execute(
  { prompt: "一个红色药水图标，像素风，正面，居中等大，纯浅灰背景", provider: "qwen", transparent: true, size: "1024x1024" },
  { signal: new AbortController().signal },
);
console.log(`\nmodel: ${value.model}`);
console.log(`files: ${value.files.join(", ")}`);
console.log(`transparent: ${value.transparent}`);
console.log(`warnings: ${value.warnings.join(" | ") || "(none)"}`);
const info = await stat(value.files[0]);
ok("live: file written", info.size > 0, `${info.size} bytes`);
ok("live: under outputDir", value.files[0].startsWith(outputDir), outputDir);
