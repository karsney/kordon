import assert from "node:assert/strict";
import { test } from "node:test";
import { AudioDeviceRecovery } from "../src/lib/audioDeviceRecovery.ts";

function createFakeDeviceTarget() {
  const listeners = new Set();
  return {
    addEventListener(type, fn) {
      if (type === "devicechange") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "devicechange") listeners.delete(fn);
    },
    emitChange() {
      for (const fn of listeners) fn();
    },
    count: () => listeners.size,
  };
}

test("AudioDeviceRecovery debounces rapid devicechange bursts and retries until recovered", async () => {
  const target = createFakeDeviceTarget();
  const recovery = new AudioDeviceRecovery([15, 25, 40], target);
  let calls = 0;

  recovery.start(async () => {
    calls += 1;
    return calls >= 2;
  });
  assert.equal(target.count(), 1);

  target.emitChange();
  target.emitChange();
  target.emitChange();

  await new Promise((r) => setTimeout(r, 90));
  assert.equal(calls, 2);

  recovery.stop();
  assert.equal(target.count(), 0);
});

test("AudioDeviceRecovery cancels scheduled retries on stop()", async () => {
  const target = createFakeDeviceTarget();
  const recovery = new AudioDeviceRecovery([20, 40], target);
  let calls = 0;

  recovery.start(async () => {
    calls += 1;
    return false;
  });
  recovery.trigger();
  await new Promise((r) => setTimeout(r, 5));
  recovery.stop();

  await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, 0);
});
