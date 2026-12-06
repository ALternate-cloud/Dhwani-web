import { cp, mkdir, rm } from "node:fs/promises";
import { build } from "esbuild";

const publicFiles = [
  "index.html", "style.css", "assets", "vinyl-library.css", "vinyl-library.mjs",
  "youtube-player.mjs", "player.mjs", "library-sync.mjs", "library-sync-model.mjs",
  "firebase-library.mjs", "collections.mjs", "spectrum.mjs", "catalog-tools.mjs", "catalog.mjs"
];

await rm("dist", { recursive: true, force: true });
await mkdir("dist");
await Promise.all(publicFiles.map((path) => cp(path, `dist/${path}`, { recursive: true })));
await build({
  entryPoints: ["pages-worker.mjs"],
  outfile: "dist/_worker.js",
  bundle: true,
  format: "esm",
  platform: "node",
  define: { "import.meta.main": "false" },
  external: ["cloudflare:node"]
});
