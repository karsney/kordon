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
      'export { SUPPORTED_LOCALES, isSupportedLocale, getLocaleEntry } from "./src/i18n/registry.ts";',
      'export { resolveLocale, plural, translatePlural, getDateLocale, setActiveLocale } from "./src/i18n/runtime.ts";',
      'export { resolveServerError } from "./src/i18n/serverErrors.ts";',
    ].join("\n"),
    resolveDir: rootDir,
  },
  bundle: true,
  format: "esm",
  write: false,
  logLevel: "silent",
});

const {
  SUPPORTED_LOCALES,
  isSupportedLocale,
  getLocaleEntry,
  resolveLocale,
  plural,
  translatePlural,
  getDateLocale,
  setActiveLocale,
  resolveServerError,
} = await import(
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

const baseEntry = SUPPORTED_LOCALES.find((entry) => entry.code === "en");
assert.ok(baseEntry, 'SUPPORTED_LOCALES must include "en"');
const baseKeys = flattenLocale(baseEntry.messages);
const flatLocales = SUPPORTED_LOCALES.map((entry) => ({
  entry,
  keys: flattenLocale(entry.messages),
}));

test("registry entries are valid, unique, and expose tray labels", () => {
  const seenCodes = new Set();
  for (const entry of SUPPORTED_LOCALES) {
    assert.ok(entry.code && !seenCodes.has(entry.code), `Duplicate or empty code: ${entry.code}`);
    seenCodes.add(entry.code);
    assert.ok(entry.nativeLabel.trim().length > 0, `Empty nativeLabel for ${entry.code}`);
    assert.ok(entry.shortCode.trim().length > 0, `Empty shortCode for ${entry.code}`);
    assert.ok(entry.dateLocale.trim().length > 0, `Empty dateLocale for ${entry.code}`);
    assert.equal(isSupportedLocale(entry.code), true);
    assert.equal(getLocaleEntry(entry.code).code, entry.code);
    assert.ok(entry.messages.common?.trayShow, `Missing common.trayShow for ${entry.code}`);
    assert.ok(entry.messages.common?.trayQuit, `Missing common.trayQuit for ${entry.code}`);
  }
  assert.equal(isSupportedLocale("xx-invalid"), false);
});

test("all registered locale directories have matching module files with en", () => {
  const enFiles = fs.readdirSync(path.join(rootDir, "src/i18n/locales/en")).sort();
  for (const { entry } of flatLocales) {
    if (entry.code === "en") continue;
    const localeDir = path.join(rootDir, "src/i18n/locales", entry.code);
    assert.ok(fs.existsSync(localeDir), `Missing locale directory for ${entry.code}`);
    const files = fs.readdirSync(localeDir).sort();
    assert.deepEqual(files, enFiles, `Module files mismatch for ${entry.code}`);
  }
});

test("all registered locale dictionaries have 100% key parity with en", () => {
  assert.ok(baseKeys.size > 0, "Expected non-empty base dictionary");
  for (const { entry, keys } of flatLocales) {
    if (entry.code === "en") continue;
    const missing = [...baseKeys.keys()].filter((k) => !keys.has(k));
    const extra = [...keys.keys()].filter((k) => !baseKeys.has(k));
    assert.deepEqual(missing, [], `Keys missing in ${entry.code}: ${missing.join(", ")}`);
    assert.deepEqual(extra, [], `Extra keys in ${entry.code}: ${extra.join(", ")}`);
  }
});

test("all registered locale values are non-empty strings", () => {
  for (const { entry, keys } of flatLocales) {
    const empty = [];
    for (const [key, value] of keys) {
      if (typeof value !== "string" || value.trim().length === 0) empty.push(key);
    }
    assert.deepEqual(empty, [], `Empty or non-string ${entry.code} keys: ${empty.join(", ")}`);
  }
});

test("all registered locale translations preserve identical {param} placeholders", () => {
  const mismatches = [];
  for (const { entry, keys } of flatLocales) {
    if (entry.code === "en") continue;
    for (const [key, baseValue] of baseKeys) {
      const value = keys.get(key);
      if (typeof baseValue !== "string" || typeof value !== "string") continue;
      const baseParams = extractPlaceholders(baseValue);
      const localeParams = extractPlaceholders(value);
      if (JSON.stringify(baseParams) !== JSON.stringify(localeParams)) {
        mismatches.push(
          `${entry.code}.${key}: en=[${baseParams.join(", ")}] ${entry.code}=[${localeParams.join(", ")}]`
        );
      }
    }
  }
  assert.deepEqual(mismatches, [], `Placeholder mismatches:\n  ${mismatches.join("\n  ")}`);
});

test("runtime helpers resolveLocale, getDateLocale, and plural work via registry", () => {
  for (const entry of SUPPORTED_LOCALES) {
    assert.equal(resolveLocale(entry.code), entry.code);
    assert.equal(getDateLocale(entry.code), entry.dateLocale);
  }
  setActiveLocale("en");
  assert.equal(getDateLocale(), "en-US");
  assert.equal(plural(1, "common.unread.message", "common.unread.mention"), "unread message");
  assert.equal(plural(2, "common.unread.message", "common.unread.mention"), "unread mention");
  assert.equal(
    translatePlural("tr", 1, "common.unread.message", "common.unread.mention"),
    "okunmamış mesaj"
  );
  assert.equal(
    translatePlural("tr", 2, "common.unread.message", "common.unread.mention"),
    "okunmamış etiket"
  );
  assert.equal(
    translatePlural("en", 5, "chat.composer.typingOne", "chat.composer.typingMany"),
    "5 people are typing..."
  );
  assert.equal(plural(1, "voice.stage.viewerCountOne", "voice.stage.viewerCountOther"), "1 viewer");
  assert.equal(plural(3, "voice.stage.viewerCountOne", "voice.stage.viewerCountOther"), "3 viewers");
  assert.equal(plural(1, "chat.reactions.countTitleOne", "chat.reactions.countTitleOther"), "1 reaction");
  assert.equal(plural(4, "chat.reactions.countTitleOne", "chat.reactions.countTitleOther"), "4 reactions");
  assert.equal(
    resolveServerError({ code: "PIN_REQUIRED", remaining: 1 }),
    "Incorrect PIN. 1 attempt left."
  );
  assert.equal(
    resolveServerError({ code: "PIN_REQUIRED", remaining: 3 }),
    "Incorrect PIN. 3 attempts left."
  );
  setActiveLocale("tr");
  assert.equal(getDateLocale(), "tr-TR");
  assert.equal(plural(1, "voice.stage.viewerCountOne", "voice.stage.viewerCountOther"), "1 izleyici");
  assert.equal(
    resolveServerError({ code: "PIN_REQUIRED", remaining: 1 }),
    "PIN kodu hatalı. Kalan deneme: 1."
  );
});

test("no registered locale value contains em-dash or en-dash", () => {
  const forbidden = /[\u2014\u2013]/;
  const hits = [];
  for (const { entry, keys } of flatLocales) {
    for (const [key, value] of keys) {
      if (typeof value === "string" && forbidden.test(value)) {
        hits.push(`${entry.code}.${key}: ${value}`);
      }
    }
  }
  assert.deepEqual(hits, [], `Disallowed dash characters found:\n  ${hits.join("\n  ")}`);
});

const failed = results.filter((r) => !r.ok).length;
console.log(
  `\nI18N PARITY (${SUPPORTED_LOCALES.length} locales, ${baseKeys.size} keys) ${results.length - failed}/${results.length} PASS`
);
process.exit(failed ? 1 : 0);
