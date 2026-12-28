import assert from "node:assert/strict";
import { isValidNewPin, pinMatches, resolveNewPin } from "../server-worker/shared/pin.js";
import {
  GLOBAL_PIN_CONFIG,
  PIN_RATE_LIMIT,
  PIN_RATE_LIMITED_MESSAGE,
  createPinLimitState,
  evaluateDualPinAttempt,
  hasPinLimitEntry,
  pinFailureMessage,
  pinLimitCheck,
  pinLimitFailure,
  pinLimitSuccess,
  pinRateLimitedMessage,
} from "../server-worker/shared/pinRateLimit.js";
import {
  canAccessChannel,
  canPeerSignal,
  canRestoreVoiceChannel,
} from "../server-worker/shared/roomPolicy.js";

// New PINs must be exactly four ASCII digits so leading zeros survive as text.
assert.equal(isValidNewPin("0042"), true);
assert.equal(isValidNewPin("1234"), true);
assert.equal(isValidNewPin("042"), false);
assert.equal(isValidNewPin("00042"), false);
assert.equal(isValidNewPin("12 4"), false);
assert.equal(isValidNewPin("abcd"), false);
assert.equal(isValidNewPin("١٢٣٤"), false);
assert.equal(isValidNewPin(42), false);

// Optional / removal semantics stay separate from invalid input.
assert.deepEqual(resolveNewPin(undefined), { status: "absent" });
assert.deepEqual(resolveNewPin(null), { status: "clear" });
assert.deepEqual(resolveNewPin(""), { status: "clear" });
assert.deepEqual(resolveNewPin("0042"), { status: "set", pin: "0042" });
assert.deepEqual(resolveNewPin("12"), { status: "invalid" });
assert.deepEqual(resolveNewPin(" 1234"), { status: "invalid" });

// Existing (legacy) PINs of any stored length still compare with the old trimmed rules.
assert.equal(pinMatches("77", "77"), true);
assert.equal(pinMatches(" 77 ", "77"), true);
assert.equal(pinMatches("legacy", "legacy"), true);
assert.equal(pinMatches("0077", "77"), false);
assert.equal(pinMatches("", "77"), false);
assert.equal(pinMatches("77", undefined), false);

// --- PIN rate limiter: pure, time-based, bounded state transitions ---
const LIMIT = PIN_RATE_LIMIT;
let limits = createPinLimitState();
assert.equal(pinLimitCheck(limits, "room:a", 0).allowed, true);

// Normal wrong attempts count down without locking a legitimate first slip.
for (let i = 1; i < LIMIT.maxFailures; i += 1) {
  limits = pinLimitFailure(limits, "room:a", 1_000);
  const check = pinLimitCheck(limits, "room:a", 1_000);
  assert.equal(check.allowed, true);
  assert.equal(check.remaining, LIMIT.maxFailures - i);
}
assert.equal(pinFailureMessage(1).includes("Kalan deneme: 1"), true);
assert.equal(PIN_RATE_LIMITED_MESSAGE.includes("1 dakika"), true);

// The final failure starts a short lock instead of an indefinite one.
limits = pinLimitFailure(limits, "room:a", 1_000);
const locked = pinLimitCheck(limits, "room:a", 1_000);
assert.equal(locked.allowed, false);
assert.equal(locked.retryAfterMs, LIMIT.lockMs);
assert.equal(pinLimitCheck(limits, "room:a", 1_000 + LIMIT.lockMs).allowed, true);

// A successful attempt clears only its own entry.
limits = pinLimitSuccess(limits, "room:a");
assert.equal(hasPinLimitEntry(limits, "room:a"), false);
assert.equal(pinLimitCheck(limits, "room:a", 1_000).remaining, LIMIT.maxFailures);

// Window expiry resets the counter; a different key is unaffected.
let windowed = createPinLimitState();
for (let i = 0; i < LIMIT.maxFailures - 1; i += 1) {
  windowed = pinLimitFailure(windowed, "ch:a", 5_000);
}
windowed = pinLimitFailure(windowed, "ch:a", 5_000 + LIMIT.windowMs);
assert.equal(
  pinLimitCheck(windowed, "ch:a", 5_001 + LIMIT.windowMs).remaining,
  LIMIT.maxFailures - 1
);
assert.equal(pinLimitCheck(windowed, "ch:b", 5_001 + LIMIT.windowMs).allowed, true);

// Entry count stays bounded regardless of how many keys are seen.
let bounded = createPinLimitState();
for (let i = 0; i < LIMIT.maxEntries + 25; i += 1) {
  bounded = pinLimitFailure(bounded, `k:${i}`, 10_000 + i);
}
assert.equal(Object.keys(bounded.entries).length, LIMIT.maxEntries);

// --- Central channel policy: reconnect restore + voice signaling ---
const policyRoom = {
  ownerId: "owner",
  adminIds: ["admin"],
  channels: [
    { id: "txt-genel", kind: "text" },
    { id: "vc-open", kind: "voice" },
    { id: "vc-pin", kind: "voice", pin: "0042", unlockedBy: ["member"] },
    { id: "vc-pin-locked", kind: "voice", pin: "0042", unlockedBy: [] },
    { id: "vc-admin", kind: "voice", minRole: "admin" },
  ],
};
assert.equal(canAccessChannel(policyRoom, "member", policyRoom.channels[1]), true);
assert.equal(canAccessChannel(policyRoom, "member", policyRoom.channels[2]), true);
assert.equal(canAccessChannel(policyRoom, "member", policyRoom.channels[3]), false);

// Reconnect only restores a voice channel the member may still access.
assert.equal(canRestoreVoiceChannel(policyRoom, "member", "vc-open"), true);
assert.equal(canRestoreVoiceChannel(policyRoom, "member", "vc-pin"), true);
assert.equal(canRestoreVoiceChannel(policyRoom, "member", "vc-pin-locked"), false);
assert.equal(canRestoreVoiceChannel(policyRoom, "member", "vc-admin"), false);
assert.equal(canRestoreVoiceChannel(policyRoom, "owner", "vc-admin"), true);
assert.equal(canRestoreVoiceChannel(policyRoom, "member", "txt-genel"), false);
assert.equal(canRestoreVoiceChannel(policyRoom, "member", null), false);

// Only peers in the exact same active voice channel may exchange media signals.
assert.equal(
  canPeerSignal(policyRoom, { clientId: "member", channelId: "vc-open" }, { clientId: "admin", channelId: "vc-open" }),
  true
);
assert.equal(
  canPeerSignal(policyRoom, { clientId: "member", channelId: null }, { clientId: "admin", channelId: "vc-open" }),
  false
);
assert.equal(
  canPeerSignal(policyRoom, { clientId: "admin", channelId: "vc-open" }, { clientId: "member", channelId: null }),
  false
);
assert.equal(
  canPeerSignal(policyRoom, { clientId: "member", channelId: "vc-open" }, { clientId: "admin", channelId: "vc-admin" }),
  false
);
assert.equal(
  canPeerSignal(policyRoom, { clientId: "member", channelId: null }, { clientId: "owner", channelId: "vc-pin-locked" }),
  false
);
assert.equal(
  canPeerSignal(policyRoom, { clientId: "member", channelId: "txt-genel" }, { clientId: "admin", channelId: "txt-genel" }),
  false
);

// --- Dual PIN rate limiter: room-global bucket locks across distinct IPs ---
let dual = createPinLimitState();
for (let i = 1; i < GLOBAL_PIN_CONFIG.maxFailures; i += 1) {
  const res = evaluateDualPinAttempt(dual, `room:ip-${i}`, "room-global", () => false, 20_000);
  assert.equal(res.state, "invalid");
  dual = res.nextState;
}
const globalLocked = evaluateDualPinAttempt(dual, "room:ip-final", "room-global", () => false, 20_000);
assert.equal(globalLocked.state, "locked");
assert.equal(globalLocked.lockMs, GLOBAL_PIN_CONFIG.lockMs);
assert.equal(pinRateLimitedMessage(globalLocked.lockMs).includes("5 dakika"), true);
dual = globalLocked.nextState;
const brandNewIpBlocked = evaluateDualPinAttempt(dual, "room:ip-fresh", "room-global", () => true, 20_001);
assert.equal(brandNewIpBlocked.state, "locked");
const unlockedAfterGlobalWindow = evaluateDualPinAttempt(
  dual,
  "room:ip-fresh",
  "room-global",
  () => true,
  20_000 + GLOBAL_PIN_CONFIG.lockMs
);
assert.equal(unlockedAfterGlobalWindow.state, "ok");

console.log("PIN TESTS PASSED");
