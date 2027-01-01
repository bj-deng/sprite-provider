/**
 * Offline check for the settings layer — no harness, no key, no network.
 *
 * What it pins down: the precedence the panel promises (defaults ← loader config ← the file), that a
 * field the file does not mention keeps the patch's value, that a save is a merge rather than a
 * overwrite, that a key never leaves the process unmasked, and that a corrupt file cannot take the
 * tools down. Every case runs against a temporary file via `SPRITE_PROVIDER_CONFIG`.
 *
 * `npm run check:settings`
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  keySource,
  loadSettings,
  maskKey,
  publicSettings,
  resolveSettings,
  saveSettings,
  settingsPath,
} from "../src/core/settings.js";
import { forget, lookup } from "../src/core/userenv.js";

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

const checks: Check[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  checks.push({ name, ok, detail });
}

const sha = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

async function main(): Promise<number> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sprite-settings-"));
  process.env["SPRITE_PROVIDER_CONFIG"] = path.join(dir, "sprite-provider.config.json");
  delete process.env["DASHSCOPE_API_KEY"];

  check("path honours SPRITE_PROVIDER_CONFIG", settingsPath() === process.env["SPRITE_PROVIDER_CONFIG"], settingsPath());

  // --- defaults ---------------------------------------------------------------------------------
  const bare = resolveSettings();
  check("default providers are qwen + openai-compatible", sha(bare.providers, ["qwen", "openai-compatible"]), bare.providers.join(","));
  check("default frames 8", bare.sheet.frames === 8, String(bare.sheet.frames));
  check("default frameSize 128", bare.sheet.frameSize === 128, String(bare.sheet.frameSize));
  check("default action is empty (free-form)", bare.sheet.action === "", JSON.stringify(bare.sheet.action));
  check("default alphaFloor 16", bare.sheet.alphaFloor === 16, String(bare.sheet.alphaFloor));
  check("default palette 0 (the model's own colours)", bare.sheet.palette === 0, String(bare.sheet.palette));
  check("default align bottom-centroid", bare.sheet.align === "bottom-centroid", bare.sheet.align);
  check("default timeout 0", bare.timeoutMs === 0, String(bare.timeoutMs));

  // --- the loader config is understood in both spellings -----------------------------------------
  const fromPatch = resolveSettings({ providers: ["qwen"], dashscopeApiKey: "fx-from-patch", qwenModel: "qwen-image-test", outputDir: "C:/out", timeoutMs: 90000 });
  check("patch: flat dashscopeApiKey becomes qwen.apiKey", fromPatch.qwen.apiKey === "fx-from-patch", fromPatch.qwen.apiKey);
  check("patch: qwenModel becomes qwen.model", fromPatch.qwen.model === "qwen-image-test", fromPatch.qwen.model);
  check("patch: providers respected", sha(fromPatch.providers, ["qwen"]), fromPatch.providers.join(","));
  check("patch: outputDir respected", fromPatch.outputDir === "C:/out", fromPatch.outputDir);
  check("patch: timeoutMs respected", fromPatch.timeoutMs === 90000, String(fromPatch.timeoutMs));

  const nested = resolveSettings({ qwen: { apiKey: "fx-nested", baseUrl: "https://x/v1", model: "m" } });
  check("patch: nested qwen block wins over the flat name", nested.qwen.apiKey === "fx-nested", nested.qwen.apiKey);
  check("patch: nested baseUrl read", nested.qwen.baseUrl === "https://x/v1", nested.qwen.baseUrl);

  // --- precedence: the file wins per field, and only where it speaks ------------------------------
  const merged = resolveSettings(
    { providers: ["qwen"], dashscopeApiKey: "fx-from-patch", outputDir: "C:/patch-out", timeoutMs: 5000 },
    { qwen: { apiKey: "fx-from-file" }, sheet: { frames: 6 } },
  );
  check("file key beats patch key", merged.qwen.apiKey === "fx-from-file", merged.qwen.apiKey);
  check("file silence keeps the patch's outputDir", merged.outputDir === "C:/patch-out", merged.outputDir);
  check("file silence keeps the patch's timeoutMs", merged.timeoutMs === 5000, String(merged.timeoutMs));
  check("file sheet.frames applied", merged.sheet.frames === 6, String(merged.sheet.frames));

  // --- nothing a hand-edited file says can crash a tool call -------------------------------------
  const junk = resolveSettings({ providers: ["qwen"] }, "not an object");
  check("a string where an object belongs is ignored", sha(junk.providers, ["qwen"]), junk.providers.join(","));
  const badValues = resolveSettings(undefined, {
    providers: ["nope", "qwen"],
    timeoutMs: "abc",
    sheet: { frames: -3, frameSize: 0, action: "dance", align: "middle", normalize: "width", alphaFloor: "x" },
  });
  check("unknown providers are dropped", sha(badValues.providers, ["qwen"]), badValues.providers.join(","));
  check("non-numeric timeout falls back to 0", badValues.timeoutMs === 0, String(badValues.timeoutMs));
  check("frames floored at 1", badValues.sheet.frames === 1, String(badValues.sheet.frames));
  check("frameSize floored at 8", badValues.sheet.frameSize === 8, String(badValues.sheet.frameSize));
  check("unknown action becomes empty", badValues.sheet.action === "", JSON.stringify(badValues.sheet.action));
  check("unknown align falls back", badValues.sheet.align === "bottom-centroid", badValues.sheet.align);
  check("unknown normalize falls back", badValues.sheet.normalize === "height", badValues.sheet.normalize);
  check("non-numeric alphaFloor falls back to 16", badValues.sheet.alphaFloor === 16, String(badValues.sheet.alphaFloor));
  // A cap of 1 is not a palette and 400 is beyond what the quantizer can answer: both become "off"/256.
  const paletteEdge = resolveSettings(undefined, { sheet: { palette: 1 } });
  check("palette: 1 is treated as off, not as a one-colour sheet", paletteEdge.sheet.palette === 0, String(paletteEdge.sheet.palette));
  const paletteHigh = resolveSettings(undefined, { sheet: { palette: 400 } });
  check("palette: above 256 is clamped to what a PNG can hold", paletteHigh.sheet.palette === 256, String(paletteHigh.sheet.palette));
  const paletteOk = resolveSettings({ sheet: { palette: 24 } });
  check("palette: a real cap is taken from the loader config", paletteOk.sheet.palette === 24, String(paletteOk.sheet.palette));

  // --- a missing file is not an error -------------------------------------------------------------
  const missing = await loadSettings({ providers: ["qwen"] });
  check("missing file: load settings still answers", sha(missing.providers, ["qwen"]), missing.providers.join(","));

  // --- save is a merge, and it round-trips --------------------------------------------------------
  await saveSettings({ qwen: { apiKey: "fx-first" }, sheet: { frames: 4 } });
  const first = await loadSettings({ providers: ["qwen"] });
  check("save writes the key", first.qwen.apiKey === "fx-first", first.qwen.apiKey);
  check("save writes sheet.frames", first.sheet.frames === 4, String(first.sheet.frames));

  await saveSettings({ qwen: { model: "qwen-image-3.5" } });
  const second = await loadSettings({ providers: ["qwen"] });
  check("second save keeps the earlier key", second.qwen.apiKey === "fx-first", second.qwen.apiKey);
  check("second save keeps the earlier frames", second.sheet.frames === 4, String(second.sheet.frames));
  check("second save adds the model", second.qwen.model === "qwen-image-3.5", second.qwen.model);

  // A cap typed into the panel has to survive the same merge as every other sheet field.
  await saveSettings({ sheet: { palette: 32 } });
  const capped = await loadSettings({ providers: ["qwen"] });
  check("save writes sheet.palette and keeps the rest of the sheet block", capped.sheet.palette === 32 && capped.sheet.frames === 4,
    `palette ${capped.sheet.palette}, frames ${capped.sheet.frames}`);
  await saveSettings({ sheet: { palette: 0 } });
  const uncapped = await loadSettings({ providers: ["qwen"] });
  check("0 written by the panel turns the cap back off", uncapped.sheet.palette === 0, String(uncapped.sheet.palette));

  await saveSettings({ qwen: { apiKey: "" } });
  const cleared = await loadSettings({ providers: ["qwen"] });
  check("an explicit empty string clears a key", cleared.qwen.apiKey === "", JSON.stringify(cleared.qwen.apiKey));

  const raw = JSON.parse(await readFile(settingsPath(), "utf8")) as Record<string, unknown>;
  check("the file is plain JSON with the merged shape", typeof raw["qwen"] === "object" && typeof raw["sheet"] === "object",
    Object.keys(raw).sort().join(","));

  // --- a corrupt file is survived, not obeyed -----------------------------------------------------
  await writeFile(settingsPath(), "{ this is not json", "utf8");
  const survived = await loadSettings({ providers: ["qwen"], dashscopeApiKey: "fx-patch" });
  check("corrupt file: the patch still answers", survived.qwen.apiKey === "fx-patch", survived.qwen.apiKey);
  await saveSettings({ qwen: { apiKey: "fx-after-corruption" } });
  const repaired = await loadSettings();
  check("a save repairs a corrupt file", repaired.qwen.apiKey === "fx-after-corruption", repaired.qwen.apiKey);

  // --- a key never leaves the process unmasked ----------------------------------------------------
  // The fixture is deliberately synthetic, and deliberately not shaped like a credential: a test must
  // carry neither the prefix nor the suffix of a real key, and a string that looks like one makes every
  // secret scanner downstream shout at the repository. maskKey does not care about the shape.
  check("maskKey keeps the prefix and suffix only", maskKey("qwen-image-fixture-0000-abcd0000wxyz") === "qwen-i…wxyz",
    maskKey("qwen-image-fixture-0000-abcd0000wxyz"));
  check("maskKey of a short key is opaque", maskKey("short") === "••••", maskKey("short"));
  check("maskKey of an empty key is empty", maskKey("") === "", JSON.stringify(maskKey("")));

  const settings = resolveSettings(undefined, { qwen: { apiKey: "fx-secret-value-1234" } });
  const exposed = publicSettings(settings);
  check("public settings carry the masked key", exposed.qwen.apiKey === "fx-sec…1234", exposed.qwen.apiKey);
  check("public settings never carry the raw key", !JSON.stringify(exposed).includes("fx-secret-value-1234"));
  check("public settings name the file", exposed.path === settingsPath(), exposed.path);

  // --- where a key comes from ---------------------------------------------------------------------
  // The mask looks the same whichever door a key came through, so the page has to say which one it was.
  const fromFile = { qwen: { apiKey: "fx-in-the-file" } };
  check(
    "keySource: the settings file reads as file",
    keySource(settings, fromFile, "qwen") === "file",
    keySource(settings, fromFile, "qwen"),
  );
  check(
    "keySource: a key only the patch knows reads as patch",
    keySource(settings, {}, "qwen") === "patch",
    keySource(settings, {}, "qwen"),
  );
  check(
    "keySource: a flat patch key counts too",
    keySource(settings, { dashscopeApiKey: "fx-flat" }, "qwen") === "file",
    keySource(settings, { dashscopeApiKey: "fx-flat" }, "qwen"),
  );
  process.env["DASHSCOPE_API_KEY"] = "fx-from-env";
  check(
    "keySource: an env key reads as environment",
    keySource(resolveSettings(), {}, "qwen") === "environment",
    keySource(resolveSettings(), {}, "qwen"),
  );
  delete process.env["DASHSCOPE_API_KEY"];
  // A developer machine may still carry a user-level variable, so "nothing" is only nothing when the
  // lookup also finds nothing. CI has no such variable; this box does. Same question, asked of whoever
  // actually holds the answer.
  const envPresent = lookup("DASHSCOPE_API_KEY").from !== "none";
  check(
    "keySource: nothing reads as none only when there is no variable",
    keySource(resolveSettings(), {}, "qwen") === (envPresent ? "environment" : "none"),
    keySource(resolveSettings(), {}, "qwen"),
  );
  check(
    "public settings pass the stored file through",
    publicSettings(resolveSettings(undefined, fromFile), fromFile).keySource.qwen === "file",
    publicSettings(resolveSettings(undefined, fromFile), fromFile).keySource.qwen,
  );

  // --- a working install must not look like an empty one --------------------------------------------
  // A key kept only in the variable used to leave the box blank, so every install that worked looked
  // like an install with no credentials. The mask of the effective key answers "filled in?" at a glance.
  process.env["DASHSCOPE_API_KEY"] = "fx-from-env";
  const envOnly = publicSettings(resolveSettings(), {});
  check("public settings mask an env key", envOnly.qwen.apiKey === "fx-fro…-env", envOnly.qwen.apiKey);
  check("public settings say that mask is set", envOnly.qwen.apiKeySet === true, String(envOnly.qwen.apiKeySet));
  check("public settings name the environment as the source", envOnly.qwen.apiKeySource === "environment",
    envOnly.qwen.apiKeySource);
  check("public settings never carry the raw env key", !JSON.stringify(envOnly).includes("fx-from-env"));
  delete process.env["DASHSCOPE_API_KEY"];

  const blank = publicSettings(resolveSettings(), {});
  // Whether a box is filled in must agree with where the key came from, on every machine: a developer
  // box with a user-level variable set and a CI box without one both have to pass, so the assertion is
  // relational rather than "this box is definitely empty here".
  const consistent = ["qwen", "doubao", "openai-compatible"].every((one) => {
    const name = one as "qwen" | "doubao" | "openai-compatible";
    const slot = one === "qwen" ? blank.qwen : one === "doubao" ? blank.doubao : blank.openaiCompatible;
    const source = blank.keySource[name];
    return source === "none" ? slot.apiKey === "" && slot.apiKeySet === false : slot.apiKey !== "" && slot.apiKeySet === true;
  });
  check("public settings show a mask exactly when a key exists", consistent,
    JSON.stringify(["qwen", "doubao", "openai-compatible"].map((one) => {
      const name = one as "qwen" | "doubao" | "openai-compatible";
      const slot = one === "qwen" ? blank.qwen : one === "doubao" ? blank.doubao : blank.openaiCompatible;
      return [name, blank.keySource[name], slot.apiKey];
    })));

  // Endpoint and model are filled in with what a call would actually use, so an untouched box cannot be
  // mistaken for a missing one. The inherited flags are what lets the page say "default, not stored".
  check(
    "public settings fill the qwen defaults",
    blank.qwen.baseUrl === "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1" &&
      blank.qwen.model === "qwen-image-3.5" &&
      blank.qwen.baseUrlInherited === true &&
      blank.qwen.modelInherited === true,
    JSON.stringify([blank.qwen.baseUrl, blank.qwen.model]),
  );
  check(
    "public settings fill the doubao defaults",
    blank.doubao.baseUrl === "https://ark.cn-beijing.volces.com/api/v3" &&
      blank.doubao.model === "doubao-seedream-5-5-261028" &&
      blank.doubao.modelInherited === true,
    JSON.stringify([blank.doubao.baseUrl, blank.doubao.model]),
  );
  const storedUrl = publicSettings(resolveSettings(undefined, { qwen: { baseUrl: "https://fx.local/v1", model: "fx-model" } }));
  check(
    "a stored endpoint wins over the default and is not marked inherited",
    storedUrl.qwen.baseUrl === "https://fx.local/v1" &&
      storedUrl.qwen.model === "fx-model" &&
      storedUrl.qwen.baseUrlInherited === false &&
      storedUrl.qwen.modelInherited === false,
    JSON.stringify([storedUrl.qwen.baseUrl, storedUrl.qwen.baseUrlInherited]),
  );

  // --- a variable set after the app started -------------------------------------------------------
  // `process.env` is a snapshot; the user environment behind it is not. These cases pin the order
  // (snapshot wins) and the fallback, without touching a real registry: the reader is injected.
  const empty: NodeJS.ProcessEnv = {};
  check(
    "user env: the running process wins",
    lookup("DASHSCOPE_API_KEY", { env: { DASHSCOPE_API_KEY: "fx-process" }, readUser: () => "fx-user" }).from === "process",
    JSON.stringify(lookup("DASHSCOPE_API_KEY", { env: { DASHSCOPE_API_KEY: "fx-process" }, readUser: () => "fx-user" })),
  );
  check(
    "user env: the user environment answers when the snapshot is empty",
    lookup("DASHSCOPE_API_KEY", { env: empty, readUser: () => "fx-user" }).value === "fx-user",
    JSON.stringify(lookup("DASHSCOPE_API_KEY", { env: empty, readUser: () => "fx-user" })),
  );
  check(
    "user env: a variable nobody set reads as none",
    lookup("ARK_API_KEY", { env: empty, readUser: () => "" }).from === "none",
    JSON.stringify(lookup("ARK_API_KEY", { env: empty, readUser: () => "" })),
  );
  check(
    "user env: a blank snapshot is not a value",
    lookup("DASHSCOPE_API_KEY", { env: { DASHSCOPE_API_KEY: "   " }, readUser: () => "fx-user" }).from === "user",
    JSON.stringify(lookup("DASHSCOPE_API_KEY", { env: { DASHSCOPE_API_KEY: "   " }, readUser: () => "fx-user" })),
  );
  forget();
  check("user env: the cache can be dropped", (() => {
    let calls = 0;
    const read = (): string => (++calls === 1 ? "" : "fx-second");
    lookup("SPRITE_TEST_VAR", { env: empty, now: 1000 }); // warm the real reader's cache under a fake name
    forget();
    const first = lookup("SPRITE_TEST_VAR", { env: empty, readUser: read }).value;
    const second = lookup("SPRITE_TEST_VAR", { env: empty, readUser: read }).value;
    return first === "" && second === "fx-second";
  })());
  {
    const source = await readFile(new URL("../src/core/userenv.ts", import.meta.url), "utf8");
    check("user env: only a variable name reaches the registry", /\/\^\[A-Za-z_\]\[A-Za-z0-9_\]\*\$\/\.test\(name\)/.test(source));
    check("user env: the shell is never asked to expand anything", !/shell:\s*true/.test(source));
    check("user env: a Windows-only read is guarded by the platform", /process\.platform !== "win32"/.test(source));
  }
  {
    const configSource = await readFile(new URL("../src/core/config.ts", import.meta.url), "utf8");
    check("user env: every provider's key goes through the fallback", (configSource.match(/keyFromEnv\(env, apiKeyEnv\)/g) ?? []).length === 3);
    check("user env: a caller's own env stays closed", /if \(env !== process\.env\) return undefined;/.test(configSource));
  }
  {
    const settingsSource = await readFile(new URL("../src/core/settings.ts", import.meta.url), "utf8");
    check("user env: the panel's key source asks the same question", /lookup\(envName\)\.from === "none"/.test(settingsSource));
  }

  // --- the optional CLI block ---------------------------------------------------------------------
  check("default cli command is empty", bare.cli.command === "", JSON.stringify(bare.cli.command));
  check("default cli timeout 180000", bare.cli.timeoutMs === 180000, String(bare.cli.timeoutMs));
  const withCli = resolveSettings(undefined, { cli: { root: " D:/code/sprite-provider ", python: "python3", timeoutMs: 90000 } });
  check("cli: the file's root is read and trimmed", withCli.cli.root === "D:/code/sprite-provider", withCli.cli.root);
  check("cli: python read", withCli.cli.python === "python3", withCli.cli.python);
  check("cli: timeout read", withCli.cli.timeoutMs === 90000, String(withCli.cli.timeoutMs));
  check("cli: a bad timeout falls back, never NaN", Number.isFinite(resolveSettings(undefined, { cli: { timeoutMs: "abc" } }).cli.timeoutMs));
  check(
    "cli: public settings carry the block",
    publicSettings(withCli).cli.root === "D:/code/sprite-provider",
    JSON.stringify(publicSettings(withCli).cli),
  );
  check("cli: a save merges the block without dropping the rest", (await saveSettings({ cli: { python: "py" } }), (await loadSettings()).cli.python === "py"), (await loadSettings()).cli.python);

  // --- the settings path must not drag the image pipeline in --------------------------------------
  // A settings page that cannot load is a page nobody can use to fix anything, so it reads the files
  // and nothing else: measurement of a generated PNG is the only reason the CLI module touches pixels,
  // and the codec it uses is our own — there is no native module left to be missing on that path.
  const settingsSource = await readFile(new URL("../src/core/settings.ts", import.meta.url), "utf8");
  check("settings: no native image library on the settings path", !/from "sharp"|require\("sharp"\)/.test(settingsSource));
  check("settings: pose scripts come from poses.ts", /from "\.\/poses\.js"/.test(settingsSource));
  const cliSource = await readFile(new URL("../src/core/cli.ts", import.meta.url), "utf8");
  check("settings: the CLI module needs no native image library", !/\bsharp\b/.test(cliSource));

  await rm(dir, { recursive: true, force: true });

  const failed = checks.filter((one) => !one.ok);
  for (const one of checks) {
    console.log(`${one.ok ? "PASS" : "FAIL"}  ${one.name}${one.detail ? `  (${one.detail})` : ""}`);
  }
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  return failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
