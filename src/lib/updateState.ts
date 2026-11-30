/**
 * Pure state machine behind the desktop auto-update banner.
 *
 * Deliberately free of React/Tauri imports so a local fixture
 * (`scripts/update-state-test.mjs`) can exercise the exact transitions the app
 * runs after every poll, dismissal and install attempt.
 */

export type InstallUpdate = (onPct: (pct: number) => void) => Promise<void>;

export interface UpdateCandidate<T> {
  /** Version announced by the update manifest. */
  version: string;
  /** Version reported by the running binary. */
  currentVersion: string;
  /** Update resource handle (installer closure). */
  payload: T;
}

export interface UpdateUiState<T> {
  announced: UpdateCandidate<T> | null;
  /**
   * Version the user dismissed (or that was installed) during this session.
   * The same version never comes back; a newer announcement still shows up.
   */
  settledVersion: string | null;
}

export function createUpdateUiState<T>(): UpdateUiState<T> {
  return { announced: null, settledVersion: null };
}

/** Numeric x.y.z comparison; returns null when the version is not plain numeric. */
export function compareVersions(a: string, b: string): number | null {
  const parse = (raw: string): number[] | null => {
    const core = raw.trim().split("+")[0];
    if (!/^\d+(\.\d+)*$/.test(core)) return null;
    return core.split(".").map((part) => Number(part));
  };
  const left = parse(a);
  const right = parse(b);
  if (!left || !right) return null;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * True when `version` is strictly newer than `currentVersion`.
 * Uncomparable (prerelease / malformed) strings are left to the Tauri updater,
 * which already applied a semver comparison before handing us the candidate.
 */
export function isNewerThanInstalled(version: string, currentVersion: string): boolean {
  const order = compareVersions(version, currentVersion);
  if (order === null) return true;
  return order > 0;
}

/** Result of a single update check. `null` means the updater found nothing. */
export function onCheckResult<T>(
  state: UpdateUiState<T>,
  candidate: UpdateCandidate<T> | null
): UpdateUiState<T> {
  if (!candidate) {
    // No update: a banner left over from an earlier poll must not survive.
    return state.announced ? { ...state, announced: null } : state;
  }
  if (!isNewerThanInstalled(candidate.version, candidate.currentVersion)) {
    return state.announced ? { ...state, announced: null } : state;
  }
  if (state.settledVersion === candidate.version) return state;
  if (state.announced?.version === candidate.version && state.announced.payload === candidate.payload) {
    return state;
  }
  return { ...state, announced: candidate };
}

/** Banner closed by the user: hide this version for the rest of the session. */
export function onBannerDismissed<T>(state: UpdateUiState<T>): UpdateUiState<T> {
  if (!state.announced) return state;
  return { announced: null, settledVersion: state.announced.version };
}

/**
 * Install finished: drop the banner so a successful update cannot keep
 * advertising itself. A failed install never reaches this reducer, so the
 * banner (and the retry button) stays available.
 */
export function onInstallSucceeded<T>(state: UpdateUiState<T>): UpdateUiState<T> {
  if (!state.announced) return state;
  return { announced: null, settledVersion: state.announced.version };
}
