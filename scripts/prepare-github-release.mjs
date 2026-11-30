import { readFileSync, writeFileSync } from "node:fs";

const [tag, repository, output] = process.argv.slice(2);

function read(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function prepareRelease() {
  if (!tag || !repository || !output) {
    throw new Error("Usage: node scripts/prepare-github-release.mjs <tag> <owner/repo> <config-output>");
  }

  const { version } = JSON.parse(read("../package.json"));
  const tauriVersion = JSON.parse(read("../src-tauri/tauri.conf.json")).version;
  const cargoPackage = read("../src-tauri/Cargo.toml").split(/^\[/m)[1];
  const cargoVersion = cargoPackage?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];

  if (!/^\d+\.\d+\.\d+$/.test(version) || tauriVersion !== version || cargoVersion !== version) {
    throw new Error("package.json, Tauri and Cargo must share the same stable release version");
  }
  if (tag !== `v${version}`) {
    throw new Error(`Release tag ${tag} does not match v${version}`);
  }
  if (!/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(repository) || /\/\.{1,2}$/.test(repository)) {
    throw new Error("Invalid GitHub repository. Expected owner/repo");
  }

  const endpoint = `https://github.com/${repository}/releases/latest/download/latest.json`;
  const config = { plugins: { updater: { endpoints: [endpoint] } } };
  writeFileSync(output, JSON.stringify(config, null, 2) + "\n", "utf8");
  console.log(`Prepared ${tag} with updater endpoint ${endpoint}`);
}

try {
  prepareRelease();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
