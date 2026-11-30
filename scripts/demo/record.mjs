import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";
import { createServer } from "vite";
import { createKordonDevServer } from "../../server-dev/dev-server.mjs";

function installRecordingCursor() {
  // A real browser pointer drives the app. This layer makes it visible in the recording.
  const pointer = document.createElement("div");
  pointer.dataset.demoCursor = "";
  pointer.setAttribute("aria-hidden", "true");
  pointer.style.cssText = "position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;display:none";
  pointer.innerHTML = '<svg width="27" height="31" viewBox="0 0 27 31"><path d="M3 2 3 24 9 19 13 28 17 26 13 17 22 16Z" fill="white" stroke="#141418" stroke-width="2" stroke-linejoin="round"/></svg>';
  window.addEventListener("pointermove", ({ clientX, clientY }) => {
    if (!pointer.isConnected) document.documentElement.append(pointer);
    pointer.style.display = "block";
    pointer.style.transform = `translate(${clientX - 3}px, ${clientY - 2}px)`;
  }, true);
  window.addEventListener("pointerdown", ({ clientX, clientY }) => {
    const ring = document.createElement("div");
    ring.style.cssText = `position:fixed;left:${clientX - 17}px;top:${clientY - 17}px;width:34px;height:34px;box-sizing:border-box;border:2px solid #ff7b7b;border-radius:50%;z-index:2147483646;pointer-events:none`;
    document.documentElement.append(ring);
    ring.animate(
      [{ transform: "scale(.45)", opacity: 0.95 }, { transform: "scale(1.5)", opacity: 0 }],
      { duration: 420, easing: "ease-out" },
    ).finished.then(() => ring.remove());
  }, true);
  // Capture the deployment handoff in the app without using a real Cloudflare account.
  window.open = (url) => { window.demoDeploymentUrl = String(url); };
}

async function joinFixture(serverAddress, roomId, nickname, avatarColor) {
  const socket = new WebSocket(`ws://${serverAddress}/ws`);
  try {
    const deadline = AbortSignal.timeout(5000);
    await once(socket, "open", { signal: deadline });
    const ready = new Promise((resolve, reject) => {
      socket.addEventListener("message", ({ data }) => {
        if (JSON.parse(data).type === "room-snapshot") resolve();
      }, { signal: deadline });
      deadline.addEventListener("abort", () => reject(deadline.reason), { once: true });
    });
    socket.send(JSON.stringify({
      type: "hello", action: "join", roomId, clientId: `demo-${nickname}`, nickname, avatarColor,
    }));
    await ready;
    return socket;
  } catch (error) {
    socket.close();
    throw error;
  }
}

export async function recordDemo({ chromium, browserPath, directory, mapPath }) {
  process.env.VITE_KORDON_SERVER_URL = "";
  process.env.VITE_KORDON_PUBLIC_REPOSITORY = "karsney/kordon";
  const roomFile = join(directory, "fixture-rooms.json");
  const worker = createKordonDevServer({ dataFile: roomFile });
  const vite = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false } });
  const peers = [];
  let browser;
  try {
    worker.listen(0, "127.0.0.1");
    await once(worker, "listening");
    await vite.listen();
    const serverAddress = `127.0.0.1:${worker.address().port}`;
    const clientUrl = `http://127.0.0.1:${vite.httpServer.address().port}`;
    browser = await chromium.launch({
      executablePath: browserPath,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    });
    const viewport = { width: 1920, height: 1080 };
    const context = await browser.newContext({
      viewport, recordVideo: { dir: directory, size: viewport },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await context.addInitScript(installRecordingCursor);
    const start = performance.now();
    const page = await context.newPage();
    const video = page.video();
    const chapters = [];
    const chapter = (title, detail) => {
      const at = chapters.length ? (performance.now() - start) / 1000 : 0;
      chapters.push({ at, title, detail });
    };
    const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
    let mouse = { x: 930, y: 550 };
    const move = async (x, y, duration = 440) => {
      const from = mouse;
      const distance = Math.hypot(x - from.x, y - from.y);
      const steps = Math.max(8, Math.min(28, Math.ceil(distance / 19)));
      for (let i = 1; i <= steps; i++) {
        const fraction = i / steps;
        const progress = fraction * fraction * (3 - 2 * fraction);
        await page.mouse.move(
          from.x + (x - from.x) * progress,
          from.y + (y - from.y) * progress - Math.sin(Math.PI * fraction) * Math.min(26, distance / 8),
        );
        await pause(duration / steps);
      }
      mouse = { x, y };
    };
    const click = async (target) => {
      await target.waitFor();
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      assert(box, "Visible recording target expected");
      await move(box.x + box.width * 0.47, box.y + box.height / 2);
      await target.click({ position: { x: box.width * 0.47, y: box.height / 2 }, delay: 75 });
    };
    const type = async (target, value) => {
      await click(target);
      for (const character of value) {
        await page.keyboard.insertText(character);
        await pause(58);
      }
    };
    const profile = async (nickname) => {
      await type(page.getByPlaceholder("Kullanıcı adın"), nickname);
      await click(button("Devam Et"));
      await button(/^Davetle Katıl/).waitFor();
    };
    // The copied value carries the server address. The recording shows only the invite code
    // on top of the field so the address is never exposed, while the real value still joins.
    const maskInviteField = async (code) => {
      await page.evaluate((code) => {
        const input = document.querySelector("#welcome-invite");
        if (!(input instanceof HTMLInputElement)) throw new Error("Invite field missing");
        const rect = input.getBoundingClientRect();
        const style = getComputedStyle(input);
        const cover = document.createElement("div");
        cover.dataset.demoInviteCode = "";
        cover.textContent = code;
        cover.setAttribute("aria-hidden", "true");
        cover.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;display:flex;align-items:center;box-sizing:border-box;padding:0 ${style.paddingRight} 0 ${style.paddingLeft};background:${style.backgroundColor};border:1px solid ${style.borderColor};border-radius:${style.borderRadius};color:${style.color};font-family:${style.fontFamily};font-size:${style.fontSize};font-weight:${style.fontWeight};line-height:${style.lineHeight};letter-spacing:${style.letterSpacing};z-index:60;pointer-events:none;`;
        document.documentElement.append(cover);
        const observer = new MutationObserver(() => {
          if (input.isConnected) return;
          observer.disconnect();
          cover.remove();
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }, code);
    };

    chapter("Kordon’u aç", "Bir kullanıcı adı seç. Sunucuyu gruptan bir kişinin kurması yeterli.");
    await page.goto(clientUrl);
    await page.getByPlaceholder("Kullanıcı adın").waitFor();
    await page.mouse.move(mouse.x, mouse.y);
    await page.locator("[data-demo-cursor]").waitFor();
    await pause(750);
    await profile("Deniz");
    await pause(650);

    chapter("Sunucunu kur", "Cloudflare’da Kur’u aç ve hesabından dağıtımı onayla.");
    await click(button(/^Kendi Sunucunu Kur/));
    await click(button("Cloudflare'da Kur"));
    const deployment = new URL(await page.evaluate(() => window.demoDeploymentUrl));
    assert.equal(deployment.origin, "https://deploy.workers.cloudflare.com");
    assert.equal(deployment.searchParams.get("url"), "https://github.com/karsney/kordon/tree/main/server-worker");
    await pause(1700);

    chapter("Adresi doğrula", "Cloudflare’ın verdiği adresi gir. Bu kayıtta yerel bir örnek sunucu kullanılıyor.");
    await type(page.locator("#setup-server-address"), serverAddress);
    await click(button("Bağlantıyı Test Et"));
    await page.getByText("Bağlantı doğrulandı.").waitFor();
    await assert.rejects(readFile(roomFile), { code: "ENOENT" });
    await pause(750);
    await type(page.locator("#setup-server-name"), "Akşam Ekibi");
    await click(button("Sunucu Oluştur"));
    const rail = page.getByRole("navigation", { name: "Sunucular" });
    await rail.getByRole("button", { name: "Akşam Ekibi" }).waitFor();
    await pause(650);

    chapter("Daveti paylaş", "Sunucu menüsünden davet kodunu kopyala ve arkadaşına gönder.");
    await click(page.locator("aside").getByRole("button", { name: "Akşam Ekibi" }));
    const inviteButton = button(/^Daveti Kopyala/);
    assert.match(await inviteButton.innerText(), /KRD-[A-Z0-9]{4}/);
    await pause(1050);
    await click(inviteButton);
    await page.getByText("Davet kopyalandı", { exact: true }).waitFor();
    const invite = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(invite, /^kordon:\/\/ws:\/\/127\.0\.0\.1:\d+\/KRD-[A-Z0-9]{4}$/);
    await pause(750);

    chapter("Arkadaşın katılsın", "Diğer profilde Davetle Katıl’ı seç, davet kodunu yapıştır.");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await profile("Ece");
    await click(button(/^Davetle Katıl/));
    const inviteInput = page.locator("#welcome-invite");
    await click(inviteInput);
    await page.keyboard.insertText(invite);
    assert.equal(await inviteInput.inputValue(), invite);
    const inviteCode = invite.match(/KRD-[A-Z0-9]{4}$/)?.[0];
    assert(inviteCode, "Copied invite must end with the invite code");
    await maskInviteField(inviteCode);
    await pause(900);
    await click(button("Katıl"));
    await rail.getByRole("button", { name: "Akşam Ekibi" }).waitFor();
    const [room] = await page.evaluate(() => JSON.parse(localStorage.getItem("kordon.rooms.v2")));
    peers.push(await joinFixture(serverAddress, room.roomId, "Arda", "#a44b2a"));
    peers.push(await joinFixture(serverAddress, room.roomId, "Selin", "#6d28d9"));
    peers[0].send(JSON.stringify({ type: "chat-send", channelId: "txt-genel", text: "ben ses kanalına geçiyorum" }));
    await page.getByText("ben ses kanalına geçiyorum", { exact: true }).waitFor();
    await pause(1100);

    chapter("Ses kanalına geç", "Genel’e tıkla ve arkadaşlarınla ses kanalında buluş.");
    await click(page.locator("aside").getByText("Genel", { exact: true }));
    await page.getByText("Ses Bağlandı").waitFor();
    for (const peer of peers) peer.send(JSON.stringify({ type: "join-channel", channelId: "vc-genel" }));
    const timer = page.locator("header").getByText(/^\d\d:\d\d$/);
    await timer.waitFor();
    const firstTime = await timer.innerText();
    const timerBox = await timer.boundingBox();
    await move(timerBox.x + timerBox.width + 10, timerBox.y + timerBox.height + 4);
    await pause(2450);
    assert.notEqual(await timer.innerText(), firstTime, "The captured voice timer must advance");

    chapter("Ekranını paylaş", "Ekran Paylaş’a tıkla ve Yayına Başla’yı seç. Kayıtta örnek görüntü kullanılıyor.");
    const map = await readFile(mapPath, "base64");
    await page.evaluate((base64) => {
      navigator.mediaDevices.getDisplayMedia = async () => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const drawing = canvas.getContext("2d");
        const stream = canvas.captureStream(15);
        const draw = () => drawing.drawImage(image, 0, 0);
        draw();
        const refresh = setInterval(draw, 70);
        const track = stream.getVideoTracks()[0];
        const stop = track.stop.bind(track);
        track.stop = () => { clearInterval(refresh); stop(); };
        return stream;
      };
    }, map);
    await click(page.locator('button[aria-label="Ekran Paylaş"]'));
    await click(button("Yayına Başla"));
    await page.waitForFunction(() => [...document.querySelectorAll("video")].some((element) => element.videoWidth > 0));
    const lastTime = await timer.innerText();
    await pause(3200);
    const finalTime = await timer.innerText();
    assert.notEqual(finalTime, lastTime, "The voice timer must continue during screen sharing");
    console.log(`Verified setup, invite, guest join, share. Voice timer: ${firstTime} → ${lastTime} → ${finalTime}`);
    await context.close();
    await rename(await video.path(), join(directory, "recording.webm"));
    return chapters;
  } finally {
    for (const peer of peers) peer.close();
    await browser?.close();
    await vite.close();
    worker.closeAllConnections();
    await new Promise((resolve) => worker.close(resolve));
  }
}
