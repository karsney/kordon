import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const version = pkg.version;

const bundleDir = path.join(rootDir, "src-tauri", "target", "release", "bundle", "nsis");
const exeName = `Kordon_${version}_x64-setup.exe`;
const exePath = path.join(bundleDir, exeName);
const sigPath = `${exePath}.sig`;

if (!fs.existsSync(exePath) || !fs.existsSync(sigPath)) {
  console.error(`Missing installer or signature: ${exePath}`);
  process.exit(1);
}

const outDir = path.join(rootDir, "server-worker", "public", "updates");
fs.mkdirSync(outDir, { recursive: true });

// Remove stale setup installers so Assets stays well within Cloudflare free limits
for (const entry of fs.readdirSync(outDir)) {
  if (entry.endsWith(".exe") && entry !== exeName) {
    fs.unlinkSync(path.join(outDir, entry));
  }
}

fs.copyFileSync(exePath, path.join(outDir, exeName));
const signature = fs.readFileSync(sigPath, "utf8").trim();

const manifest = {
  version,
  notes: `Kordon v${version} guncellemesi hazir.`,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://kordon-worker.traniti57.workers.dev/updates/${exeName}`,
    },
  },
};

fs.writeFileSync(
  path.join(outDir, "latest.json"),
  JSON.stringify(manifest, null, 2),
  "utf8"
);
console.log(`Staged v${version} update assets in ${outDir}`);
