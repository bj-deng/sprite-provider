/**
 * The settings page ships as a hand-written JS module (it is the harness's own module format, not a
 * bundle), so `tsc` never sees it. Copy it next to the compiled host, where `exports["./client"]` points.
 */
import { copyFile, mkdir } from "node:fs/promises";

await mkdir("dist/hosts/dsh", { recursive: true });
await copyFile("src/hosts/dsh/client.js", "dist/hosts/dsh/client.js");
console.log("copied src/hosts/dsh/client.js → dist/hosts/dsh/client.js");
