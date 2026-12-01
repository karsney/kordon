import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const entryPoint = path.join(rootDir, "server-worker", "src", "index.ts");
const outFile = path.join(rootDir, "src-tauri", "resources", "kordon-worker.mjs");

async function loadEsbuild() {
  try {
    return await import("esbuild");
  } catch {
    const fallback = path.join(
      rootDir,
      "server-worker",
      "node_modules",
      "esbuild",
      "lib",
      "main.js",
    );
    return await import(pathToFileURL(fallback).href);
  }
}

async function main() {
  if (!fs.existsSync(entryPoint)) {
    throw new Error(`Worker entry point not found: ${entryPoint}`);
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const esbuild = await loadEsbuild();

  await esbuild.build({
    entryPoints: [entryPoint],
    outfile: outFile,
    bundle: true,
    minify: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    target: "es2022",
    external: ["cloudflare:workers"],
    legalComments: "none",
  });

  const stat = fs.statSync(outFile);
  console.log(
    `[bundle-worker] Bundled ${path.relative(rootDir, outFile)} (${stat.size} bytes)`,
  );
}

main().catch((err) => {
  console.error("[bundle-worker] Failed:", err);
  process.exit(1);
});
