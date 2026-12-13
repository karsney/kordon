import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createKordonDevServer } from "../../server-dev/dev-server.mjs";

const DEMO_DIR = fileURLToPath(new URL(".", import.meta.url));
const SETTINGS_STORAGE_KEY = "kordon.settings.v3";

const LOCALE_CONTENT = {
  tr: {
    browserLocale: "tr-TR",
    hostNickname: "Deniz",
    guestNickname: "Ece",
    peerNames: ["Arda", "Selin"],
    serverName: "Akşam Ekibi",
    peerChatLine: "ben ses kanalına geçiyorum",
    guestChatReply: "geliyorum hemen",
    selectors: {
      usernamePlaceholder: "Kullanıcı adın",
      continueButton: "Devam Et",
      joinWithInviteRegex: /^Davetle Katıl/,
      setupServerRegex: /^Kendi Sunucunu Kur/,
      getCloudflareTokenButton: "Cloudflare Anahtarı Al",
      existingServerTab: "Mevcut Sunucu",
      testConnectionButton: "Bağlantıyı Test Et",
      connectionVerifiedText: "Bağlantı doğrulandı.",
      createServerButton: "Sunucuyu Oluştur ve Başlat",
      serversNav: "Sunucular",
      copyInviteButton: "Daveti Kopyala",
      inviteCopiedText: "Davet kopyalandı",
      joinButton: "Katıl",
      chatPlaceholder: "#genel kanalına mesaj gönder",
      sendAria: "Gönder",
      voiceChannelName: "Genel",
      voiceConnectedText: "Ses Bağlandı",
      shareScreenAria: "Ekran Paylaş",
      screensTab: "Ekranlar",
      startShareButton: "Yayına Başla",
    },
    chapters: [
      {
        title: "Kordon’u aç",
        detail: "Bir kullanıcı adı seç. Sunucuyu gruptan bir kişinin kurması yeterli.",
      },
      {
        title: "Cloudflare anahtarını al",
        detail: "Cloudflare Anahtarı Al’a tıkla, Workers şablonuyla anahtarını oluştur.",
      },
      {
        title: "Sunucuyu bağla",
        detail: "Anahtarla otomatik kur ya da Mevcut Sunucu sekmesinden adresi doğrula.",
      },
      {
        title: "Daveti paylaş",
        detail: "Sunucu menüsünden davet kodunu kopyala ve arkadaşına gönder.",
      },
      {
        title: "Arkadaşın katılsın",
        detail: "Davetle Katıl’ı seç, kodu yapıştır ve sohbete katıl.",
      },
      {
        title: "Ses kanalına geç",
        detail: "Genel kanalına tıkla ve arkadaşlarınla sesli görüşmeye başla.",
      },
      {
        title: "Ekranını paylaş",
        detail: "Ekran Paylaş’tan kaliteyi seç ve Yayına Başla’ya tıkla.",
      },
    ],
  },
  en: {
    browserLocale: "en-US",
    hostNickname: "Alex",
    guestNickname: "Maya",
    peerNames: ["Liam", "Noah"],
    serverName: "Evening Squad",
    peerChatLine: "hopping into voice now",
    guestChatReply: "on my way",
    selectors: {
      usernamePlaceholder: "Your username",
      continueButton: "Continue",
      joinWithInviteRegex: /^Join with Invite/,
      setupServerRegex: /^Host Your Own Server/,
      getCloudflareTokenButton: "Get Cloudflare Token",
      existingServerTab: "Existing Server",
      testConnectionButton: "Test Connection",
      connectionVerifiedText: "Connection verified.",
      createServerButton: "Create Server & Start",
      serversNav: "Servers",
      copyInviteButton: "Copy Invite",
      inviteCopiedText: "Invite copied",
      joinButton: "Join",
      chatPlaceholder: "Message #general",
      sendAria: "Send",
      voiceChannelName: "General",
      voiceConnectedText: "Voice Connected",
      shareScreenAria: "Share Screen",
      screensTab: "Screens",
      startShareButton: "Start Sharing",
    },
    chapters: [
      {
        title: "Open Kordon",
        detail: "Pick a username. Only one friend needs to host the server.",
      },
      {
        title: "Get your Cloudflare token",
        detail: "Click Get Cloudflare Token and create an Edit Cloudflare Workers token.",
      },
      {
        title: "Connect your server",
        detail: "Deploy automatically with your token or verify an existing Worker URL.",
      },
      {
        title: "Share the invite",
        detail: "Open the server menu, copy the invite code, and send it to friends.",
      },
      {
        title: "Join with a code",
        detail: "Choose Join with Invite, paste the invite code, and jump into chat.",
      },
      {
        title: "Hop into voice",
        detail: "Click the General voice channel to talk with your friends live.",
      },
      {
        title: "Share your screen",
        detail: "Pick your stream settings in Screen Share and click Start Sharing.",
      },
    ],
  },
};

function installDemoEnvironment({ targetLang, settingsKey }) {
  // Force Kordon UI language before app bootstrap, including across reloads.
  try {
    const raw = localStorage.getItem(settingsKey);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed.language !== targetLang) {
      localStorage.setItem(settingsKey, JSON.stringify({ ...parsed, language: targetLang }));
    }
  } catch {
    localStorage.setItem(settingsKey, JSON.stringify({ language: targetLang }));
  }

  // A real browser pointer drives the app. This layer makes it visible in the recording.
  const pointer = document.createElement("div");
  pointer.dataset.demoCursor = "";
  pointer.setAttribute("aria-hidden", "true");
  pointer.style.cssText =
    "position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;display:none";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "27");
  svg.setAttribute("height", "31");
  svg.setAttribute("viewBox", "0 0 27 31");
  const cursorPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  cursorPath.setAttribute("d", "M3 2 3 24 9 19 13 28 17 26 13 17 22 16Z");
  cursorPath.setAttribute("fill", "white");
  cursorPath.setAttribute("stroke", "#141418");
  cursorPath.setAttribute("stroke-width", "2");
  cursorPath.setAttribute("stroke-linejoin", "round");
  svg.appendChild(cursorPath);
  pointer.appendChild(svg);

  window.addEventListener(
    "pointermove",
    ({ clientX, clientY }) => {
      if (!pointer.isConnected) document.documentElement.append(pointer);
      pointer.style.display = "block";
      pointer.style.transform = `translate(${clientX - 3}px, ${clientY - 2}px)`;
    },
    true,
  );

  window.addEventListener(
    "pointerdown",
    ({ clientX, clientY }) => {
      const ring = document.createElement("div");
      ring.style.cssText = `position:fixed;left:${clientX - 17}px;top:${clientY - 17}px;width:34px;height:34px;box-sizing:border-box;border:2px solid #ff7b7b;border-radius:50%;z-index:2147483646;pointer-events:none`;
      document.documentElement.append(ring);
      ring
        .animate(
          [
            { transform: "scale(.45)", opacity: 0.95 },
            { transform: "scale(1.5)", opacity: 0 },
          ],
          { duration: 420, easing: "ease-out" },
        )
        .finished.then(() => ring.remove());
    },
    true,
  );

  // Capture the deployment handoff in the app without using a real Cloudflare account.
  window.open = (url) => {
    window.demoDeploymentUrl = String(url);
    return null;
  };
}

async function joinFixture(serverAddress, roomId, nickname, avatarColor) {
  const socket = new WebSocket(`ws://${serverAddress}/ws`);
  try {
    const deadline = AbortSignal.timeout(5000);
    await once(socket, "open", { signal: deadline });
    const ready = new Promise((resolve, reject) => {
      socket.addEventListener(
        "message",
        ({ data }) => {
          if (JSON.parse(data).type === "room-snapshot") resolve();
        },
        { signal: deadline },
      );
      deadline.addEventListener("abort", () => reject(deadline.reason), { once: true });
    });
    socket.send(
      JSON.stringify({
        type: "hello",
        action: "join",
        roomId,
        clientId: `demo-${nickname.toLowerCase()}`,
        nickname,
        avatarColor,
      }),
    );
    await ready;
    return socket;
  } catch (error) {
    socket.close();
    throw error;
  }
}

export async function recordDemo({
  chromium,
  browserPath,
  directory,
  screenPath = join(DEMO_DIR, "screen-share-mock.png"),
  lang = "tr",
}) {
  assert(lang === "en" || lang === "tr", `Unsupported demo language: ${lang}`);
  const copy = LOCALE_CONTENT[lang];
  const sel = copy.selectors;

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
      viewport,
      locale: copy.browserLocale,
      recordVideo: { dir: directory, size: viewport },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    await context.addInitScript(installDemoEnvironment, {
      targetLang: lang,
      settingsKey: SETTINGS_STORAGE_KEY,
    });
    const start = performance.now();
    const page = await context.newPage();
    const video = page.video();
    const chapters = [];
    const markChapter = (index) => {
      const { title, detail } = copy.chapters[index];
      const at = chapters.length ? (performance.now() - start) / 1000 : 0;
      chapters.push({ at, title, detail });
    };
    const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
    let mouse = { x: 930, y: 550 };
    const move = async (x, y, duration = 420) => {
      const from = mouse;
      const distance = Math.hypot(x - from.x, y - from.y);
      const steps = Math.max(8, Math.min(26, Math.ceil(distance / 20)));
      for (let i = 1; i <= steps; i++) {
        const fraction = i / steps;
        const progress = fraction * fraction * (3 - 2 * fraction);
        await page.mouse.move(
          from.x + (x - from.x) * progress,
          from.y + (y - from.y) * progress - Math.sin(Math.PI * fraction) * Math.min(24, distance / 8),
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
      await target.click({ position: { x: box.width * 0.47, y: box.height / 2 }, delay: 70 });
    };
    const type = async (target, value) => {
      await click(target);
      for (const character of value) {
        await page.keyboard.insertText(character);
        await pause(52);
      }
    };
    const completeProfile = async (nickname) => {
      await type(page.getByPlaceholder(sel.usernamePlaceholder), nickname);
      await click(button(sel.continueButton));
      await button(sel.joinWithInviteRegex).waitFor();
    };
    // The copied value carries the server address. The recording shows only the invite code
    // on top of the field so the address is never exposed, while the real value still joins.
    const maskInviteField = async (code) => {
      await page.evaluate((inviteMask) => {
        const input = document.querySelector("#welcome-invite");
        if (!(input instanceof HTMLInputElement)) throw new Error("Invite field missing");
        const rect = input.getBoundingClientRect();
        const style = getComputedStyle(input);
        const cover = document.createElement("div");
        cover.dataset.demoInviteCode = "";
        cover.textContent = inviteMask;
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

    // 1. Open Kordon & create host profile
    markChapter(0);
    await page.goto(clientUrl);
    await page.getByPlaceholder(sel.usernamePlaceholder).waitFor();
    await page.mouse.move(mouse.x, mouse.y);
    await page.locator("[data-demo-cursor]").waitFor();
    await pause(700);
    await completeProfile(copy.hostNickname);
    await pause(600);

    // 2. Host Your Own Server -> Automatic Setup (Get Cloudflare Token)
    markChapter(1);
    await click(button(sel.setupServerRegex));
    await pause(600);
    await click(button(sel.getCloudflareTokenButton));
    const deployment = new URL(await page.evaluate(() => window.demoDeploymentUrl));
    assert.equal(deployment.origin, "https://dash.cloudflare.com");
    assert.equal(deployment.pathname, "/profile/api-tokens");
    await pause(1400);

    // 3. Switch to Existing Server tab, verify server address & create room
    markChapter(2);
    await click(page.getByRole("tab", { name: sel.existingServerTab }));
    await type(page.locator("#setup-server-address"), serverAddress);
    await click(button(sel.testConnectionButton));
    await page.getByText(sel.connectionVerifiedText).waitFor();
    await assert.rejects(readFile(roomFile), { code: "ENOENT" });
    await pause(650);
    await type(page.locator("#setup-server-name"), copy.serverName);
    await click(button(sel.createServerButton));
    const rail = page.getByRole("navigation", { name: sel.serversNav });
    await rail.getByRole("button", { name: copy.serverName }).waitFor();
    await pause(600);

    // 4. Share invite from ChannelSidebar server menu
    markChapter(3);
    await click(page.locator("aside").getByRole("button", { name: copy.serverName }));
    const inviteButton = button(sel.copyInviteButton);
    await inviteButton.waitFor();
    await pause(850);
    await click(inviteButton);
    await page.getByText(sel.inviteCopiedText, { exact: true }).first().waitFor();
    const invite = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(invite, /^kordon:\/\/ws:\/\/127\.0\.0\.1:\d+\/KRD-[A-Z0-9]{4}$/);
    await pause(700);

    // 5. Switch to friend profile, join by invite, exchange chat via ChatComposer
    markChapter(4);
    await page.evaluate(
      ({ key, targetLang }) => {
        localStorage.clear();
        localStorage.setItem(key, JSON.stringify({ language: targetLang }));
      },
      { key: SETTINGS_STORAGE_KEY, targetLang: lang },
    );
    await page.reload();
    await completeProfile(copy.guestNickname);
    await click(button(sel.joinWithInviteRegex));
    const inviteInput = page.locator("#welcome-invite");
    await click(inviteInput);
    await page.keyboard.insertText(invite);
    assert.equal(await inviteInput.inputValue(), invite);
    const inviteCode = invite.match(/KRD-[A-Z0-9]{4}$/)?.[0];
    assert(inviteCode, "Copied invite must end with the invite code");
    await maskInviteField(inviteCode);
    await pause(800);
    await click(button(sel.joinButton));
    await rail.getByRole("button", { name: copy.serverName }).waitFor();
    const [room] = await page.evaluate(() => JSON.parse(localStorage.getItem("kordon.rooms.v2")));
    peers.push(await joinFixture(serverAddress, room.roomId, copy.peerNames[0], "#a44b2a"));
    peers.push(await joinFixture(serverAddress, room.roomId, copy.peerNames[1], "#6d28d9"));
    peers[0].send(
      JSON.stringify({ type: "chat-send", channelId: "txt-genel", text: copy.peerChatLine }),
    );
    await page.getByText(copy.peerChatLine, { exact: true }).waitFor();
    await pause(550);
    await type(page.getByPlaceholder(sel.chatPlaceholder), copy.guestChatReply);
    await click(page.locator(`button[aria-label="${sel.sendAria}"]`));
    await page.getByText(copy.guestChatReply, { exact: true }).waitFor();
    await pause(650);

    // 6. Join voice channel
    markChapter(5);
    await click(page.locator("aside").getByText(sel.voiceChannelName, { exact: true }));
    await page.getByText(sel.voiceConnectedText).waitFor();
    for (const peer of peers) {
      peer.send(JSON.stringify({ type: "join-channel", channelId: "vc-genel" }));
    }
    const timer = page.locator("header").getByText(/^\d\d:\d\d$/);
    await timer.waitFor();
    const firstTime = await timer.innerText();
    const timerBox = await timer.boundingBox();
    await move(timerBox.x + timerBox.width + 10, timerBox.y + timerBox.height + 4);
    await pause(2300);
    assert.notEqual(await timer.innerText(), firstTime, "The captured voice timer must advance");

    // 7. Open symmetric ScreenShareModal and share screen-share-mock.png
    markChapter(6);
    const screenBase64 = await readFile(screenPath, "base64");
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
        track.stop = () => {
          clearInterval(refresh);
          stop();
        };
        return stream;
      };
    }, screenBase64);
    await click(page.locator(`button[aria-label="${sel.shareScreenAria}"]`));
    await page.getByRole("tab", { name: sel.screensTab }).waitFor();
    await pause(550);
    await click(button("60 FPS"));
    await click(button(sel.startShareButton));
    await page.waitForFunction(() =>
      [...document.querySelectorAll("video")].some((element) => element.videoWidth > 0),
    );
    const lastTime = await timer.innerText();
    await pause(3000);
    const finalTime = await timer.innerText();
    assert.notEqual(finalTime, lastTime, "The voice timer must continue during screen sharing");
    console.log(
      `[${lang}] Verified setup, invite, guest join, chat, share. Voice timer: ${firstTime} -> ${lastTime} -> ${finalTime}`,
    );
    await context.close();
    await rename(await video.path(), join(directory, "recording.webm"));
    return chapters;
  } finally {
    for (const peer of peers) peer.close();
    await browser?.close();
    await vite.close();
    worker.closeAllConnections();
    await new Promise((resolveClose) => worker.close(resolveClose));
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  let lang = "tr";
  let outDir = "";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--lang" && args[i + 1]) {
      lang = args[i + 1].toLowerCase();
      i += 1;
    } else if (args[i] === "--out" && args[i + 1]) {
      outDir = resolve(args[i + 1]);
      i += 1;
    }
  }
  assert(lang === "en" || lang === "tr", `Expected --lang en or --lang tr, received: ${lang}`);
  const toolDirectory = resolve(
    process.env.KORDON_DEMO_TOOLS || join(tmpdir(), "kordon-demo-tools"),
  );
  const requireTool = createRequire(join(toolDirectory, "package.json"));
  const browserPath =
    process.env.KORDON_DEMO_BROWSER ||
    join(
      process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)",
      "Microsoft",
      "Edge",
      "Application",
      "msedge.exe",
    );
  const ownedTemp = !outDir;
  const directory = outDir || (await mkdtemp(join(tmpdir(), `kordon-record-${lang}-`)));
  try {
    const chapters = await recordDemo({
      chromium: requireTool("playwright-core").chromium,
      browserPath,
      directory,
      lang,
    });
    console.log(JSON.stringify({ lang, directory, chapters }, null, 2));
  } finally {
    if (ownedTemp) {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCli();
}
