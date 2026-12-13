/**
 * Kordon RTC dayanıklılık regresyonu (yalnız yerel, canlı servis yok).
 *
 * Deterministik iki eş: üretimdeki `RtcEngine` + gerçek RTCPeerConnection,
 * sahte mikrofon ve sentetik ekran. Senaryolar normal kullanım sırasındaki
 * geçici kopmaları taklit eder:
 *   1. Temel akış: ses + yayın.
 *   2. İzlemeyi bırak → yeniden izle.
 *   3. Yayıncının soketi, eskisi sunucuda kayıtlıyken yeniden hello atar
 *      (Worker "Replaced by new session": karşı tarafa peer-left gitmez).
 *   4. İzleyicinin soketi aynı sırayla yeniden hello atar.
 *   5. "Yeniden Dene" eylemi (sınırlı tek oturum tazelemesi).
 *
 * Kullanım: node scripts/rtc-regression-test.mjs
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = path.join(ROOT, "scripts", "fixtures", "rtc");
const OUT = path.join(os.tmpdir(), `kordon-rtc-regression-${Date.now()}`);
const EDGE = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 5213;
const CDP = 9361;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(label, ok, detail = "") {
  results.push({ label, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` :: ${detail}` : ""}`);
}

if (!fs.existsSync(EDGE)) {
  console.error(`Microsoft Edge bulunamadı: ${EDGE} (EDGE_PATH ile belirtin)`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

const vite = spawn(
  process.execPath,
  [path.join(ROOT, "node_modules/vite/bin/vite.js"), "--config", path.join(FIXTURE, "vite.config.mjs"), "--port", String(PORT)],
  { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] }
);
let viteLog = "";
vite.stdout.on("data", (d) => (viteLog += d.toString()));
vite.stderr.on("data", (d) => (viteLog += d.toString()));

async function waitFor(url, tries = 160) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {}
    await sleep(250);
  }
  return false;
}

let edge = null;
let ws = null;
try {
  if (!(await waitFor(`http://localhost:${PORT}/`))) throw new Error(`Vite başlamadı\n${viteLog}`);

  edge = spawn(
    EDGE,
    [
      "--headless=new",
      `--remote-debugging-port=${CDP}`,
      `--user-data-dir=${path.join(OUT, "profile")}`,
      "--window-size=1280,900",
      "--disable-background-networking",
      "--no-first-run",
      "--no-default-browser-check",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      `http://localhost:${PORT}/`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  let edgeLog = "";
  edge.stderr.on("data", (d) => (edgeLog += d.toString()));

  let target = null;
  for (let i = 0; i < 160 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      target = list.find((t) => t.type === "page" && t.url.includes(`:${PORT}`)) || null;
    } catch {}
    if (!target) await sleep(250);
  }
  if (!target) throw new Error(`CDP hedefi yok\n${edgeLog}`);

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = (e) => rej(new Error(`CDP ws: ${String(e)}`));
  });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else resolve(msg.result);
    }
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  async function js(expression) {
    const r = await cdp("Runtime.evaluate", {
      expression: `(async () => (${expression}))()`,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`eval: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ""}`);
    }
    return r.result.value;
  }

  async function until(label, fn, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const value = await fn();
      if (value) return value;
      await sleep(250);
    }
    return null;
  }

  const ready = await until("fixture", async () => {
    const has = await js("Boolean(document.getElementById('log'))");
    return has && (await js("document.getElementById('log').textContent")) === "fixture-ready";
  }, 15000);
  if (!ready) throw new Error("Fixture hazır olmadı");

  // --- Saf politika kontrolleri ---
  const units = await js("window.__fx.unitChecks()");
  for (const [key, ok] of Object.entries(units)) check(`unit:${key}`, ok);

  const staleSignals = await js("await window.__fx.signalingStaleEvents()");
  check("sinyal: eski soket olayları yeni oturumu bozmuyor", staleSignals === true);

  await js("window.__fx.boot()");
  const cues = await js("window.__fx.membershipCues()");
  check("üyelik: aynı eşin kısa dönüşü giriş sesi çalmıyor", cues.dedupe === true);
  check("üyelik: gerçek yeni katılım giriş sesi çalıyor", cues.realJoin === true);
  check("üyelik: peer-resumed sessiz medya tazelemesi", cues.resumeSilent === true);
  const mediaPolicy = await js("window.__fx.mediaResumePolicy()");
  check("medya: aynı eşin kısa dönüşü sağlıklı PeerConnection'ı yıkmıyor", mediaPolicy.joinedSame === true && mediaPolicy.resumed === true, JSON.stringify(mediaPolicy));
  check("medya: gerçek yeni katılımda oturum kuruluyor", mediaPolicy.newJoin === true, JSON.stringify(mediaPolicy));
  const pendingCues = await js("window.__fx.streamPendingPolicy()");
  check("yayın: geçici resume izleme niyetini silmiyor", pendingCues.pendingKeeps === true);
  check("yayın: bilinçli durdurma izleme niyetini temizliyor", pendingCues.stopClears === true);
  check("yayın: gerçek yayın dönünce niyet otomatik sürüyor", pendingCues.liveRestarts === true);
  check("yayın: gerçek ayrılış izleme niyetini temizliyor", pendingCues.leaveClears === true);
  const started = await js("await window.__fx.startStream()");
  check("yayın başladı", started === true);

  await js("window.__fx.watch('B','A')");
  const baseline = await until("baseline", async () => {
    const s = await js("await window.__fx.stats('B','A')");
    const snap = await js("window.__fx.snapshot('B')");
    const ok = (s.videoFrames ?? 0) > 5
      && (s.audioBytes ?? 0) > 0
      && snap.remote.some((r) => r.peerId === "A" && r.video.some((v) => v.readyState === "live"));
    if (!ok) return null;
    return await until("audio-meter", async () => {
      const again = await js("window.__fx.snapshot('B')");
      return again.speaking.A === true ? { stats: s, snap: again } : null;
    }, 10000) ?? { stats: s, snap };
  });
  check("temel: ses + yayın akıyor", Boolean(baseline?.stats?.videoFrames > 5 && baseline?.stats?.audioBytes > 0),
    JSON.stringify(baseline?.stats ?? {}));
  check("temel: uzak ses gerçekten duyuluyor", baseline?.snap?.speaking?.A === true);
  const baselineDiag = await js("window.__fx.diag('B')");
  const voiceSession = baselineDiag?.sessions?.find((s) => s.pid === "A");
  check(
    "temel: ses ve ekran sesi ayrı sınıflandırılıyor",
    Boolean(
      voiceSession &&
      voiceSession.hasAudioNodes === true &&
      voiceSession.voiceStreamId &&
      voiceSession.voiceStreamId !== voiceSession.expectedScreenStreamId
    ),
    JSON.stringify({ voiceStreamId: voiceSession?.voiceStreamId, screen: voiceSession?.expectedScreenStreamId })
  );

  // --- 2. İzlemeyi bırak → yeniden izle ---
  await js("window.__fx.unwatch('B','A')");
  await sleep(800);
  const unwatched = await js("window.__fx.snapshot('B')");
  check("bırakınca yayın kartı kalkıyor", unwatched.remote.length === 0);
  await js("window.__fx.watch('B','A')");
  const rewatched = await until("rewatch", async () => {
    const snap = await js("window.__fx.snapshot('B')");
    const s = await js("await window.__fx.stats('B','A')");
    return snap.remote.some((r) => r.peerId === "A" && r.video.some((v) => v.readyState === "live"))
      && (s.videoFrames ?? 0) > 0
      ? { snap, s }
      : null;
  }, 12000);
  check("yeniden izleme yayını geri getiriyor", Boolean(rewatched), JSON.stringify(rewatched?.s ?? {}));

  // --- 3. Yayıncı yeniden hello (peer-left yok) ---
  const beforeA = await js("await window.__fx.stats('B','A')");
  await js("window.__fx.reconnectReplacing('A')");
  const afterA = await until("afterA", async () => {
    const first = await js("await window.__fx.stats('B','A')");
    await sleep(1500);
    const second = await js("await window.__fx.stats('B','A')");
    const snap = await js("window.__fx.snapshot('B')");
    const recovered = snap.remote.some((r) => r.peerId === "A")
      && Number(second.videoFrames ?? 0) > Number(first.videoFrames ?? 0) + 3
      && second.audioBytes > 0
      && snap.errors.length === 0;
    return recovered ? { first, second, snap } : null;
  }, 25000);
  check("yayıncı yeniden bağlanınca yayın sürüyor", Boolean(afterA),
    afterA ? `frames ${afterA.first.videoFrames}→${afterA.second.videoFrames}` : `önce ${beforeA.videoFrames}`);
  check("yayıncı soket değişiminde sağlıklı PeerConnection korunuyor",
    Boolean(afterA?.first?.pcId) && afterA?.first?.pcId === beforeA?.pcId,
    `pc ${beforeA.pcId}→${afterA?.first?.pcId}`);
  check("yayıncı yeniden bağlanınca izleme niyeti korunuyor", Boolean(afterA?.snap?.watched?.includes("A")));
  check("yayıncı yeniden bağlanınca ses geri geliyor",
    (await until("audioA", async () => (await js("window.__fx.snapshot('B')")).speaking.A === true, 12000)) === true);

  // --- 4. İzleyici yeniden hello (peer-left yok) ---
  await js("window.__fx.reconnectReplacing('B')");
  const afterB = await until("afterB", async () => {
    const first = await js("await window.__fx.stats('B','A')");
    await sleep(1500);
    const second = await js("await window.__fx.stats('B','A')");
    const snap = await js("window.__fx.snapshot('B')");
    const recovered = snap.remote.some((r) => r.peerId === "A")
      && Number(second.videoFrames ?? 0) > Number(first.videoFrames ?? 0) + 3
      && second.audioBytes > 0
      && snap.errors.length === 0;
    return recovered ? { first, second, snap } : null;
  }, 25000);
  check("izleyici yeniden bağlanınca yayın sürüyor", Boolean(afterB),
    afterB ? `frames ${afterB.first.videoFrames}→${afterB.second.videoFrames}` : "kurtarılamadı");
  check("izleyici yeniden bağlanınca ses geri geliyor",
    (await until("audioB", async () => (await js("window.__fx.snapshot('B')")).speaking.A === true, 12000)) === true);

  // --- 4b. Kısa dönüş: peer-updated + peer-resumed, üyelik sıçraması yok ---
  const beforeResume = await js("await window.__fx.stats('B','A')");
  await js("window.__fx.resumeReplacing('A')");
  const afterResume = await until("resume", async () => {
    const first = await js("await window.__fx.stats('B','A')");
    await sleep(1500);
    const second = await js("await window.__fx.stats('B','A')");
    const snap = await js("window.__fx.snapshot('B')");
    const recovered = snap.remote.some((r) => r.peerId === "A")
      && Number(second.videoFrames ?? 0) > Number(first.videoFrames ?? 0) + 3
      && second.audioBytes > 0
      && snap.errors.length === 0;
    return recovered ? { first, second, snap } : null;
  }, 25000);
  check("kısa dönüş: yayın ve ses üyelik düşmeden sürüyor", Boolean(afterResume),
    afterResume ? `frames ${afterResume.first.videoFrames}→${afterResume.second.videoFrames}` : `önce ${beforeResume.videoFrames}`);
  check("kısa dönüş: sağlıklı PeerConnection korunuyor",
    Boolean(afterResume?.first?.pcId) && afterResume?.first?.pcId === beforeResume?.pcId,
    `pc ${beforeResume.pcId}→${afterResume?.first?.pcId}`);
  const resumePendingSnap = await js("window.__fx.snapshot('B')");
  check("kısa dönüş: geçici streaming:false izleme niyetini silmiyor",
    Array.isArray(resumePendingSnap.pendingWatched) && resumePendingSnap.pendingWatched.includes("A"));
  check("kısa dönüş: izleme niyeti korunuyor", Boolean(afterResume?.snap?.watched?.includes("A")));
  check("kısa dönüş: ses geri geliyor",
    (await until("audioResume", async () => (await js("window.__fx.snapshot('B')")).speaking.A === true, 12000)) === true);

  // --- 4c. Eski istemci sözleşmesi: yalnız peer-updated, peer-resumed yok ---
  await js("window.__fx.resumeOldClient('A')");
  const afterOldClient = await until("resumeOld", async () => {
    const first = await js("await window.__fx.stats('B','A')");
    await sleep(1500);
    const second = await js("await window.__fx.stats('B','A')");
    const snap = await js("window.__fx.snapshot('B')");
    const recovered = snap.remote.some((r) => r.peerId === "A")
      && Number(second.videoFrames ?? 0) > Number(first.videoFrames ?? 0) + 3
      && second.audioBytes > 0
      && snap.errors.length === 0;
    return recovered ? { first, second, snap } : null;
  }, 25000);
  check("eski istemci: peer-updated ile medya yeniden kuruluyor", Boolean(afterOldClient),
    afterOldClient ? `frames ${afterOldClient.first.videoFrames}→${afterOldClient.second.videoFrames}` : "kurtarılamadı");
  check("eski istemci: izleme niyeti korunuyor", Boolean(afterOldClient?.snap?.watched?.includes("A")));

  // --- 5. Kullanıcı "Yeniden Dene": sınırlı tek tazeleme ---
  await js("window.__fx.unwatch('B','A')");
  await sleep(400);
  await js("window.__fx.retryWatch('B','A')");
  const retried = await until("retry", async () => {
    const snap = await js("window.__fx.snapshot('B')");
    const s = await js("await window.__fx.stats('B','A')");
    return snap.remote.some((r) => r.peerId === "A") && (s.videoFrames ?? 0) > 0 ? { snap, s } : null;
  }, 15000);
  check("Yeniden Dene yayını geri getiriyor", Boolean(retried));
  const failedAfterRetry = await js("window.__fx.snapshot('B').failed");
  check("normal kullanımda hata durumu yok", Array.isArray(failedAfterRetry) && failedAfterRetry.length === 0);

  // --- 6. F1: aynı ağ arızasının iki durum olayı + no-progress denetimi ---
  await js("window.__fx.clearRecovery('B','A')");
  const f1Before = await js("window.__fx.recoveryState('B','A')");
  await js("window.__fx.forceRecover('B','A','ice')");
  await js("window.__fx.forceRecover('B','A','ice')");
  const f1After = await js("window.__fx.recoveryState('B','A')");
  check(
    "F1: aynı arızanın ikinci olayı ucuz toparlanmada birleşiyor",
    f1After.pc === f1Before.pc && f1After.iceAttempts === 1 && f1After.resetAttempts === 0,
    JSON.stringify({ before: f1Before, after: f1After })
  );
  check("F1: ucuz toparlanma sürerken ilerleme denetimi kurulu", f1After.iceTimer === true);
  await js("window.__fx.forceHealthy('B','A')");
  const f1Healthy = await js("window.__fx.recoveryState('B','A')");
  check("F1: sağlıklı durumda denetim zamanlayıcısı temizleniyor", f1Healthy.iceTimer === false);

  await js("window.__fx.exhaustIce('B','A')");
  await js("window.__fx.clearResetBudget('B','A')");
  const f1Exhausted = await js("window.__fx.recoveryState('B','A')");
  await js("window.__fx.forceRecover('B','A','ice')");
  const f1Reset = await until("f1-reset", async () => {
    const s = await js("window.__fx.recoveryState('B','A')");
    return s.pc !== f1Exhausted.pc ? s : null;
  }, 6000);
  check(
    "F1: gerçek deneme tükenince sınırlı reset yapılıyor",
    Boolean(f1Reset) && Number(f1Reset?.resetAttempts ?? 0) >= 1,
    JSON.stringify({ exhausted: f1Exhausted, reset: f1Reset })
  );

  // --- 7. F2: SDP sonucu ile ICE adayı eklemeleri ayrı ---
  const f2 = await js("await window.__fx.negotiationCandidateIsolation()");
  check(
    "F2: geçersiz kuyruk adayı sağlıklı SDP'yi düşürmüyor",
    f2.result === "ok" && f2.sdpApplied === true,
    JSON.stringify(f2)
  );
  check(
    "F2: tek kullanılamayan aday kalan adayları engellemiyor",
    f2.attempted === 2 && f2.pendingDrained === true,
    JSON.stringify(f2)
  );
  const f2Sdp = await js("await window.__fx.negotiationSdpFailure()");
  check("F2: gerçek SDP hatası hâlâ bildiriliyor", f2Sdp === "sdp-failed", String(f2Sdp));

  // --- 8. F4: açık Yeniden Dene tüm toparlanma bütçelerini sıfırlar ---
  await js("window.__fx.exhaustRecoveryBudgets('B','A')");
  await js("window.__fx.exhaustResetBudget('B','A')");
  const f4Before = await js("window.__fx.recoveryState('B','A')");
  const f4Retried = await js("await window.__fx.retryPeerOnly('B','A')");
  const f4After = await js("window.__fx.recoveryState('B','A')");
  check(
    "F4: Yeniden Dene ilgili eşin tüm toparlanma bütçelerini sıfırlıyor",
    f4Retried === true &&
      f4After.iceAttempts === 0 &&
      f4After.sdpAttempts === 0 &&
      f4After.resetAttempts === 0 &&
      f4After.resetBudgetOk === true,
    JSON.stringify({ before: f4Before, after: f4After, retried: f4Retried })
  );
  check("F4: Yeniden Dene oturumu gerçekten tazeliyor", f4After.pc !== f4Before.pc);
} catch (err) {
  console.error("TEST ERROR:", err instanceof Error ? err.message : String(err));
  results.push({ label: "test-harness", ok: false, detail: String(err) });
} finally {
  try {
    ws?.close();
  } catch {}
  try {
    if (edge) execFileSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { stdio: "ignore" });
  } catch {}
  try {
    vite.kill();
  } catch {}
  await sleep(400);
  try {
    fs.rmSync(OUT, { recursive: true, force: true });
  } catch {}
}

const failed = results.filter((r) => !r.ok);
console.log(`\nRTC REGRESSION: ${results.length - failed.length}/${results.length} PASS`);
if (failed.length > 0) {
  for (const f of failed) console.log(`FAILED: ${f.label} — ${f.detail}`);
  process.exit(1);
}
console.log("RTC REGRESSION PASSED");
