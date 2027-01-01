/**
 * The harness loads `main` with the host's own resolver: whatever the plugin needs has to sit inside
 * the package folder, or the install turns into "copy dist, keep node_modules/gifenc, do not forget
 * sharp". Bundling every pure-JS dependency into the entry point removes that requirement.
 *
 * Kept external on purpose:
 *   sharp                     native binary, the host profile already provides one, and a bundled
 *                             copy would be platform-specific
 *   @deepseek-ai/schemastery  the harness owns the schema object it hands to the registry, two copies
 *                             of it would not compare equal
 *
 * gifenc is pure JS and small, so it goes inside the bundle. After this step `dist/hosts/dsh/index.js`
 * runs with an empty `node_modules` of its own.
 */
import { build } from "esbuild";

const external = ["sharp", "@deepseek-ai/schemastery"];

const entries = [
  ["src/hosts/dsh/index.ts", "dist/hosts/dsh/index.js"],
  ["src/core/index.ts", "dist/core/index.js"],
];

for (const [entry, outfile] of entries) {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    external,
    legalComments: "none",
    sourcemap: false,
    logLevel: "warning",
  });
  console.log(`bundled ${entry} → ${outfile} (external: ${external.join(", ")})`);
}
