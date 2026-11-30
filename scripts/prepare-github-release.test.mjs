import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./prepare-github-release.mjs", import.meta.url));
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function run(t, tag, repository) {
  const directory = mkdtempSync(join(tmpdir(), "kordon-release-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const config = join(directory, "tauri.json");
  const result = spawnSync(process.execPath, [script, tag, repository, config], { encoding: "utf8" });
  return { result, config };
}

test("matching tag configures the published repository as the update channel", (t) => {
  const { result, config } = run(t, `v${version}`, "example-org/kordon");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(config, "utf8")), {
    plugins: {
      updater: { endpoints: ["https://github.com/example-org/kordon/releases/latest/download/latest.json"] },
    },
  });
});

test("a tag for a different version cannot prepare a release", (t) => {
  const { result, config } = run(t, "v999.0.0", "example-org/kordon");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /tag.*does not match/i);
  assert.equal(existsSync(config), false);
});

test("an invalid repository cannot become the update channel", (t) => {
  const { result, config } = run(t, `v${version}`, "example-org/kordon?redirect=example.org");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid GitHub repository/i);
  assert.equal(existsSync(config), false);
});
