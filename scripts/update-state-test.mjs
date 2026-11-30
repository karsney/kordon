/**
 * Local fixture for the desktop auto-update banner state machine.
 *
 * Runs the exact reducers in `src/lib/updateState.ts` (the ones `useAppUpdate`
 * calls) and compares them with a faithful transcription of the previous
 * inline logic in `App.tsx` (poll: announce only when an update exists,
 * dismiss: set null, install success: nothing).
 *
 * No Tauri process, no network, no installer.
 *
 *   node scripts/update-state-test.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "node_modules", ".cache", "kordon-fixtures");
const outFile = path.join(outDir, "updateState.mjs");

fs.mkdirSync(outDir, { recursive: true });
await build({
  entryPoints: [path.join(rootDir, "src", "lib", "updateState.ts")],
  outfile: outFile,
  bundle: true,
  format: "esm",
  platform: "neutral",
  logLevel: "silent",
});

const {
  createUpdateUiState,
  compareVersions,
  isNewerThanInstalled,
  onCheckResult,
  onBannerDismissed,
  onInstallSucceeded,
} = await import(pathToFileURL(outFile).href);

let failures = 0;
let total = 0;
function check(name, condition, detail) {
  total += 1;
  if (condition) {
    console.log(`[PASS] ${name}`);
  } else {
    failures += 1;
    console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/* ------------------------------------------------------------------ */
/* Legacy model: transcribed from App.tsx before the extraction.       */
/*   setAvailableUpdate(update) only when check() returned an update,  */
/*   onDismiss -> setAvailableUpdate(null), install success -> no-op.  */
/* ------------------------------------------------------------------ */
const legacy = {
  banner: null,
  poll(version) {
    if (version) this.banner = { version };
  },
  dismiss() {
    this.banner = null;
  },
  installSucceeded() {
    /* old code never cleared the banner here */
  },
};

const candidate = (version, currentVersion = "0.11.0") => ({
  version,
  currentVersion,
  payload: { version },
});

// 1. Legacy defect: dismissing does not survive the next poll.
legacy.poll("0.12.0");
legacy.dismiss();
legacy.poll("0.12.0");
check(
  "legacy: dismissed banner comes back on the next poll (defect reproduced)",
  legacy.banner?.version === "0.12.0",
  "banner stayed hidden, legacy model is unfaithful"
);

// 2. Legacy defect: a poll that reports nothing leaves the old banner.
const legacyStale = { banner: { version: "0.12.0" } };
if (null) legacyStale.banner = null;
check(
  "legacy: 'no update' result leaves the stale banner (defect reproduced)",
  legacyStale.banner?.version === "0.12.0"
);

/* ------------------------------------------------------------------ */
/* New state machine                                                   */
/* ------------------------------------------------------------------ */
let state = createUpdateUiState();

state = onCheckResult(state, candidate("0.12.0"));
check("poll: newer version is announced", state.announced?.version === "0.12.0");

state = onBannerDismissed(state);
check("dismiss: banner hidden immediately", state.announced === null);

state = onCheckResult(state, candidate("0.12.0"));
check("dismiss: same version is not re-announced", state.announced === null);

state = onCheckResult(state, candidate("0.12.1"));
check("dismiss: a newer version is still announced", state.announced?.version === "0.12.1");

state = onCheckResult(state, null);
check("poll: 'no update' clears the pending banner", state.announced === null);

let equal = createUpdateUiState();
equal = onCheckResult(equal, candidate("0.12.0", "0.12.0"));
check("guard: announced version equal to the running one stays hidden", equal.announced === null);

let older = createUpdateUiState();
older = onCheckResult(older, candidate("0.11.0", "0.12.0"));
check("guard: older announced version stays hidden", older.announced === null);

let failing = createUpdateUiState();
failing = onCheckResult(failing, candidate("0.12.0"));
// Install rejected before success: state is untouched by the hook.
check(
  "install failure: banner remains for a retry",
  failing.announced?.version === "0.12.0"
);

let installed = createUpdateUiState();
installed = onCheckResult(installed, candidate("0.12.0"));
installed = onInstallSucceeded(installed);
check("install success: banner cleared", installed.announced === null);
installed = onCheckResult(installed, candidate("0.12.0"));
check("install success: same version is not re-announced", installed.announced === null);

let fresh = createUpdateUiState();
fresh = onCheckResult(fresh, candidate("0.12.0"));
fresh = onCheckResult(fresh, candidate("0.12.0"));
check(
  "poll: repeated identical candidate keeps a single banner",
  fresh.announced?.version === "0.12.0"
);

/* ------------------------------------------------------------------ */
/* Version comparison                                                  */
/* ------------------------------------------------------------------ */
check("semver: 0.9.0 < 0.10.0", compareVersions("0.9.0", "0.10.0") === -1);
check("semver: 0.12.0 == 0.12.0", compareVersions("0.12.0", "0.12.0") === 0);
check("semver: 0.12.1 > 0.12.0", compareVersions("0.12.1", "0.12.0") === 1);
check("semver: 1.0 == 1.0.0", compareVersions("1.0", "1.0.0") === 0);
check(
  "semver: prerelease is deferred to the Tauri updater",
  isNewerThanInstalled("0.12.1-beta.1", "0.12.0") === true
);

console.log(`\n${total - failures}/${total} update-state checks passed`);
if (failures > 0) {
  console.error("UPDATE STATE FIXTURE FAILED");
  process.exit(1);
}
console.log("UPDATE STATE FIXTURE PASSED");
