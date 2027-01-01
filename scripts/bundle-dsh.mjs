/**
 * The harness loads `main` with the host's own resolver: whatever the plugin needs has to sit inside
 * the package folder, or the install turns into "copy dist, keep node_modules, do not forget the
 * native binary". Bundling the one pure-JS dependency into the entry point removes that requirement.
 *
 * Nothing is external. gifenc, the PNG codec that replaced `sharp`, and the config defaults that
 * replaced the schema object are all inside, which is why installing this package resolves no
 * dependencies at all: `dist/hosts/dsh/index.js` runs with no `node_modules` of its own.
 */
import { build } from "esbuild";

const external = [];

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
  console.log(`bundled ${entry} → ${outfile} (external: none)`);
}
