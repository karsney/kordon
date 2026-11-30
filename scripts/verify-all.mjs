import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const results = [];

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

function runGate(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail });
    console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail: msg });
    console.error(`[FAIL] ${name} — ${msg}`);
  }
}

// Gate 1: Zero-Hardcoding Audit
runGate("Gate 1: Zero-Hardcoding Audit", () => {
  const files = walkFiles(path.join(rootDir, "src"), [".ts", ".tsx"]);
  const forbidden = /(ws:\/\/|wss:\/\/|127\.0\.0\.1|workers\.dev|stun:)/i;
  const violations = [];

  for (const file of files) {
    const rel = path.relative(rootDir, file).replace(/\\/g, "/");
    if (rel === "src/config/appConfig.ts") continue;
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (forbidden.test(line)) {
        violations.push(`${rel}:${idx + 1}: ${line.trim()}`);
      }
    });
  }

  if (violations.length > 0) {
    throw new Error(`Hardcoded URL/STUN found:\n  ${violations.join("\n  ")}`);
  }
  return `${files.length} files clean`;
});

// Gate 2: Anti-AI-Slop UI Audit
runGate("Gate 2: Anti-AI-Slop UI Audit", () => {
  const files = walkFiles(path.join(rootDir, "src", "components"), [".tsx"]);
  const bannedPatterns = [
    /<input[^>]+type=["']range["']/i,
    /<input[^>]+type=["']checkbox["']/i,
    /<select[\s>]/,
    /Ekran Paylaşımı Motoru/i,
    /0% GPU/i,
    /Ctrl\+V WebP/i,
    /Oyun içi sıfatını/i,
  ];
  const violations = [];

  for (const file of files) {
    const rel = path.relative(rootDir, file).replace(/\\/g, "/");
    const content = fs.readFileSync(file, "utf8");
    for (const pat of bannedPatterns) {
      if (pat.test(content)) {
        violations.push(`${rel} matched ${pat}`);
      }
    }
  }

  if (violations.length > 0) {
    throw new Error(`AI-slop or raw form control found:\n  ${violations.join("\n  ")}`);
  }
  return `${files.length} components clean`;
});

// Gate 3: Modularity Size Guard
runGate("Gate 3: Modularity Size Guard (<= 550 lines)", () => {
  const files = [
    ...walkFiles(path.join(rootDir, "src"), [".ts", ".tsx"]),
    ...walkFiles(path.join(rootDir, "src-tauri", "src"), [".rs"]),
  ];
  const oversized = [];

  for (const file of files) {
    const rel = path.relative(rootDir, file).replace(/\\/g, "/");
    const count = fs.readFileSync(file, "utf8").split(/\r?\n/).length;
    if (count > 550) {
      oversized.push(`${rel} (${count} lines)`);
    }
  }

  if (oversized.length > 0) {
    throw new Error(`Files exceed 550-line modularity budget:\n  ${oversized.join("\n  ")}`);
  }
  return `${files.length} source modules within budget`;
});

// Gate 4: Frontend TypeScript & Production Build
runGate("Gate 4: Frontend TypeScript & Vite Build", () => {
  execSync("npm.cmd run build", { cwd: rootDir, stdio: "pipe" });
  return "tsc && vite build OK";
});

// Gate 5: Cloudflare Worker Typecheck
runGate("Gate 5: Cloudflare Worker Typecheck", () => {
  execSync("npx.cmd tsc --noEmit", {
    cwd: path.join(rootDir, "server-worker"),
    stdio: "pipe",
  });
  return "server-worker tsc --noEmit OK";
});

// Gate 6: Backend Protocol & Persistence Smoke Test
runGate("Gate 6: Backend Protocol & Persistence Smoke Test", () => {
  const out = execSync("node server-dev/smoke-test.mjs", {
    cwd: rootDir,
    encoding: "utf8",
  });
  if (!out.includes("ALL SMOKE TESTS PASSED")) {
    throw new Error("Smoke test did not report pass");
  }
  return "ALL SMOKE TESTS PASSED";
});

console.log("\n=== Kordon Verification Summary ===");
const failed = results.filter((r) => !r.ok);
console.log(`Passed: ${results.length - failed.length}/${results.length}`);

if (failed.length > 0) {
  process.exit(1);
}
console.log("ALL GATES PASSED");
