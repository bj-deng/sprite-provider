#!/usr/bin/env node
/**
 * The two rules dsh.so's vet scanner blocks on, checked here first.
 *
 * A submission is refused with "Critical" for a hard-coded credential and warned for a bare-IP call
 * target. Both used to be in this repository — the settings fixtures carried key-shaped tokens and the
 * test stubs called a loopback URL with the host spelled out — and neither showed up until the
 * marketplace ran its own scan. This gate runs the same two questions locally and in CI, so the answer
 * is known before submitting.
 *
 * Scope mirrors the scanner, which skips `node_modules/ dist/ test/ tests/ __tests__/ examples/ docs/`:
 *
 *   1. no credential-shaped literal anywhere that ships — `sk-` followed by a plausible key body. The word
 *      boundary matters: `task-scoped` and `risk-free` end in `sk-` and are not credentials.
 *   2. no bare-IP HTTP literal in the files that make requests — `scripts/` and the top-level `*.mjs`/
 *      `*.ts` stubs. A stub takes the host from the server it just started (`server.address().address`),
 *      never from a literal, so the line it calls stays the same and the source carries no IP.
 *
 * Run: `npm run check:hygiene`. Exit 1 lists every finding with `file:line`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** What the dsh.so scan never looks at. Kept in step with the list on their submit page. */
const SKIPPED_DIRS = new Set(["node_modules", "dist", "test", "tests", "__tests__", "examples", "docs"]);

/** Nothing to read for text here. */
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|zip|gz|tgz|whl|woff2?|ttf|mp4|wav)$/i;

/** `sk-`, then at least one key character and eight more: a token, not a mention of one. */
const CREDENTIAL = /(?<![A-Za-z0-9])sk-[A-Za-z0-9][A-Za-z0-9._-]{7,}/;

/** An HTTP call to a dotted-quad address. */
const BARE_IP_CALL = /\bhttps?:\/\/\d{1,3}(?:\.\d{1,3}){3}\b/;

/** Where a request is written down: the check stubs and the root-level ones. */
const REQUESTS_LIVE_HERE = /^(scripts\/|[^/]+\.(?:mjs|cjs|ts|js|json|ya?ml)$)/;

/**
 * A gate that cannot fail is worse than no gate, so the patterns are proved on literal samples first:
 * one that must match, one that must not. Cheap, and it fails loudly if someone edits a regex.
 */
function provePatterns() {
  // The samples are assembled here, never written out: this file is scanned by the same rules, so a
  // literal key or a literal address would make the gate trip on itself.
  const key = `s${"k"}-`;
  const loopback = ["127", "0", "0", "1"].join(".");
  const mustMatch = [`${key}ws-demo-0000-fixture-abcd0000wxyz`, `${key}secret-value-1234`];
  const mustNotMatch = ["task-scoped locks", "risk-free", `${key} 开头的 Key`, `${key}proj-****…abcd`];
  const wrong = [
    ...mustMatch.filter((one) => !CREDENTIAL.test(one)).map((one) => `should match: ${one}`),
    ...mustNotMatch.filter((one) => CREDENTIAL.test(one)).map((one) => `should not match: ${one}`),
  ];
  if (!BARE_IP_CALL.test(`const base = \`http://${loopback}:1234/v1\``)) wrong.push("should match: a bare-IP call");
  if (BARE_IP_CALL.test("http://localhost:7861/v1")) wrong.push("should not match: localhost");
  if (wrong.length > 0) throw new Error(`the patterns are broken — ${wrong.join("; ")}`);
}

/** Every tracked file, so a file added but not committed is not silently skipped. */
function trackedFiles() {
  try {
    return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
      .split("\0")
      .filter(Boolean);
  } catch (err) {
    throw new Error(`git ls-files failed (${err.message}); run this inside the repository`);
  }
}

function main() {
  provePatterns();
  const findings = [];
  for (const file of trackedFiles()) {
    if (file.split("/").some((part) => SKIPPED_DIRS.has(part))) continue;
    if (BINARY.test(file)) continue;
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const lines = text.split("\n");
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index] ?? "";
      if (CREDENTIAL.test(line)) {
        findings.push({ file, line: index + 1, rule: "credential-shaped literal", excerpt: line.trim().slice(0, 140) });
      }
      if (REQUESTS_LIVE_HERE.test(file) && BARE_IP_CALL.test(line)) {
        findings.push({ file, line: index + 1, rule: "bare-IP call target", excerpt: line.trim().slice(0, 140) });
      }
    }
  }

  if (findings.length === 0) {
    console.log("hygiene: no credential-shaped literal and no bare-IP call target");
    return 0;
  }
  console.log(`hygiene: ${findings.length} finding(s)\n`);
  for (const one of findings) console.log(`  ${one.file}:${one.line}  ${one.rule}\n    ${one.excerpt}`);
  console.log(
    "\nFix these before submitting: a test fixture must not look like a credential (use a synthetic token\n" +
      "with no key shape), and a stub takes its host from the server it started instead of a literal IP.",
  );
  return 1;
}

process.exit(main());
