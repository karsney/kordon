import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const { outputFiles } = await build({
  stdin: {
    contents: [
      'export { en } from "./src/i18n/locales/en/index.ts";',
      'export { tr } from "./src/i18n/locales/tr/index.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
});

const { en, tr } = await import(
  "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
);

function flattenLocale(obj, prefix = "", out = new Map()) {
  assert.equal(typeof obj, "object", `Expected object at ${prefix || "<root>"}`);
  assert.notEqual(obj, null, `Expected non-null object at ${prefix || "<root>"}`);
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      flattenLocale(value, fullKey, out);
    } else {
      out.set(fullKey, value);
    }
  }
  return out;
}

function extractPlaceholders(text) {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.error(`FAIL ${name} :: ${err.message}`);
  }
}

const enKeys = flattenLocale(en);
const trKeys = flattenLocale(tr);

test("en and tr locale directories have matching module files", () => {
  const enFiles = fs.readdirSync(path.join(rootDir, "src/i18n/locales/en")).sort();
  const trFiles = fs.readdirSync(path.join(rootDir, "src/i18n/locales/tr")).sort();
  assert.deepEqual(trFiles, enFiles);
});

test("en and tr dictionaries have 100% key parity", () => {
  const missingInTr = [...enKeys.keys()].filter((k) => !trKeys.has(k));
  const extraInTr = [...trKeys.keys()].filter((k) => !enKeys.has(k));
  assert.deepEqual(missingInTr, [], `Keys missing in tr: ${missingInTr.join(", ")}`);
  assert.deepEqual(extraInTr, [], `Extra keys in tr: ${extraInTr.join(", ")}`);
  assert.ok(enKeys.size > 0, "Expected non-empty locale dictionaries");
});

test("all en and tr values are non-empty strings", () => {
  const emptyEn = [];
  const emptyTr = [];
  for (const [key, value] of enKeys) {
    if (typeof value !== "string" || value.trim().length === 0) emptyEn.push(key);
  }
  for (const [key, value] of trKeys) {
    if (typeof value !== "string" || value.trim().length === 0) emptyTr.push(key);
  }
  assert.deepEqual(emptyEn, [], `Empty or non-string en keys: ${emptyEn.join(", ")}`);
  assert.deepEqual(emptyTr, [], `Empty or non-string tr keys: ${emptyTr.join(", ")}`);
});

test("en and tr translations preserve identical {param} placeholders", () => {
  const mismatches = [];
  for (const [key, enValue] of enKeys) {
    const trValue = trKeys.get(key);
    if (typeof enValue !== "string" || typeof trValue !== "string") continue;
    const enParams = extractPlaceholders(enValue);
    const trParams = extractPlaceholders(trValue);
    if (JSON.stringify(enParams) !== JSON.stringify(trParams)) {
      mismatches.push(`${key}: en=[${enParams.join(", ")}] tr=[${trParams.join(", ")}]`);
    }
  }
  assert.deepEqual(mismatches, [], `Placeholder mismatches:\n  ${mismatches.join("\n  ")}`);
});

const failed = results.filter((r) => !r.ok).length;
console.log(`\nI18N PARITY (${enKeys.size} keys) ${results.length - failed}/${results.length} PASS`);
process.exit(failed ? 1 : 0);
