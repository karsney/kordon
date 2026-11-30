import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordDemo } from "./record.mjs";

const source = fileURLToPath(new URL(".", import.meta.url));
const gifOutputDir = fileURLToPath(new URL("../../docs/media/", import.meta.url));
const mp4OutputDir = resolve(
  process.env.KORDON_DEMO_MP4_DIR ||
    "C:/Users/ibrah/.gemini/antigravity/brain/74921b5d-0234-43f4-9195-4ba3eb6de59e/demo_videos",
);
const toolDirectory = resolve(process.env.KORDON_DEMO_TOOLS || join(tmpdir(), "kordon-demo-tools"));
const requireTool = createRequire(join(toolDirectory, "package.json"));
const chrome =
  process.env.KORDON_DEMO_BROWSER ||
  join(
    process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)",
    "Microsoft",
    "Edge",
    "Application",
    "msedge.exe",
  );
const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH || requireTool("ffmpeg-static");
const ffprobe =
  process.env.HYPERFRAMES_FFPROBE_PATH ||
  join(toolDirectory, "node_modules", "@ffprobe-installer", "win32-x64", "ffprobe.exe");
const cli = join(toolDirectory, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
const env = {
  ...process.env,
  HYPERFRAMES_FFMPEG_PATH: ffmpeg,
  HYPERFRAMES_FFPROBE_PATH: ffprobe,
  HYPERFRAMES_NO_TELEMETRY: "1",
  PUPPETEER_EXECUTABLE_PATH: chrome,
};

const TARGETS = {
  en: {
    lang: "en",
    docTitle: "Kordon setup guide",
    brandTag: "Setup Guide",
    mp4Name: "kordon-demo-en.mp4",
    gifName: "setup-demo-en.gif",
  },
  tr: {
    lang: "tr",
    docTitle: "Kordon kurulum rehberi",
    brandTag: "Kurulum Rehberi",
    mp4Name: "kordon-demo-tr.mp4",
    gifName: "kurulum-demosu.gif",
  },
};

function parseCliArgs(argv) {
  let lang = "all";
  let recordingDir = "";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--lang" && argv[i + 1]) {
      lang = argv[i + 1].toLowerCase();
      i += 1;
    } else if (arg.startsWith("--lang=")) {
      lang = arg.slice("--lang=".length).toLowerCase();
    } else if (arg === "--recording" && argv[i + 1]) {
      recordingDir = resolve(argv[i + 1]);
      i += 1;
    } else if (!arg.startsWith("--") && !recordingDir) {
      recordingDir = resolve(arg);
    }
  }
  assert(
    lang === "en" || lang === "tr" || lang === "all",
    `Expected --lang en, tr, or all. Received: ${lang}`,
  );
  if (recordingDir) {
    assert(lang !== "all", "Pass --lang en or --lang tr when re-rendering a saved recording directory.");
  }
  return {
    languages: lang === "all" ? ["en", "tr"] : [lang],
    recordingDir,
  };
}

function inspect(file) {
  return JSON.parse(
    execFileSync(
      ffprobe,
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,codec_name,avg_frame_rate,nb_frames:format=duration",
        "-of",
        "json",
        file,
      ],
      { encoding: "utf8", windowsHide: true },
    ),
  );
}

function escapeHtml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function assertCleanCopy(text) {
  assert(!/[\u2013\u2014()\uFFFD?]/.test(text), `Forbidden punctuation or replacement char in: ${text}`);
}

const runHyperFrames = (...args) =>
  execFileSync(process.execPath, [cli, ...args], { env, stdio: "inherit", windowsHide: true });

async function renderLanguage(lang, savedRecordingDir) {
  const target = TARGETS[lang];
  const ownedTemp = !savedRecordingDir;
  const directory = savedRecordingDir || (await mkdtemp(join(tmpdir(), `kordon-walkthrough-${lang}-`)));
  const manifest = join(directory, "chapters.json");

  console.log(`[${lang}] Demo work directory: ${directory}`);
  try {
    const chapters = savedRecordingDir
      ? JSON.parse(await readFile(manifest, "utf8"))
      : await recordDemo({
          chromium: requireTool("playwright-core").chromium,
          browserPath: chrome,
          directory,
          screenPath: join(source, "screen-share-mock.png"),
          lang,
        });
    await writeFile(manifest, JSON.stringify(chapters, null, 2));

    const raw = inspect(join(directory, "recording.webm"));
    const duration = Number(raw.format.duration);
    assert(duration >= 25 && duration <= 75, `[${lang}] Unexpected demo duration: ${duration}`);
    assert.equal(raw.streams[0].width, 1920);
    assert.equal(raw.streams[0].height, 1080);
    assert.equal(chapters.length, 7);
    assert.equal(chapters[0].at, 0);

    const captions = chapters
      .map(({ at: position, title, detail }, index) => {
        const at = Number(position.toFixed(3));
        const end = Number((chapters[index + 1]?.at ?? duration).toFixed(3));
        assert(end - at > 1.5, `[${lang}] Chapter ${index + 1} too short: ${end - at}s`);
        assertCleanCopy(title);
        assertCleanCopy(detail);
        return `<section id="chapter-${index + 1}" class="caption clip" data-start="${at.toFixed(3)}" data-duration="${(end - at).toFixed(3)}" data-track-index="1">
      <span class="step">${index + 1}/${chapters.length}</span>
      <span role="heading" aria-level="2" class="caption-title">${escapeHtml(title)}</span>
      <span class="caption-detail">${escapeHtml(detail)}</span>
    </section>`;
      })
      .join("\n");

    await copyFile(requireTool.resolve("gsap/dist/gsap.min.js"), join(directory, "gsap.min.js"));
    const template = await readFile(join(source, "composition.html"), "utf8");
    await writeFile(
      join(directory, "index.html"),
      template
        .replaceAll("{{LANG}}", target.lang)
        .replaceAll("{{DOC_TITLE}}", escapeHtml(target.docTitle))
        .replaceAll("{{BRAND_TAG}}", escapeHtml(target.brandTag))
        .replaceAll("{{DURATION}}", duration.toFixed(3))
        .replace("{{CAPTIONS}}", captions),
      "utf8",
    );

    const tempMp4 = join(directory, target.mp4Name);
    const tempGif = join(directory, target.gifName);
    runHyperFrames("lint", directory);
    runHyperFrames(
      "render",
      directory,
      "--output",
      tempMp4,
      "--fps",
      "30",
      "--workers",
      "2",
      "--no-browser-gpu",
      "--quality",
      "delivery",
      "--crf",
      "16",
      "--video-frame-format",
      "png",
      "--keyframe-interval",
      "2",
    );

    const mp4Info = inspect(tempMp4);
    const [mp4Track] = mp4Info.streams;
    assert.equal(mp4Track.codec_name, "h264");
    assert.equal(mp4Track.width, 1920);
    assert.equal(mp4Track.height, 1218);
    assert.equal(mp4Track.avg_frame_rate, "30/1");
    assert(Math.abs(Number(mp4Info.format.duration) - duration) <= 0.15);
    assert(Number(mp4Track.nb_frames) >= 25 * 30);

    execFileSync(
      ffmpeg,
      [
        "-v",
        "error",
        "-y",
        "-i",
        tempMp4,
        "-filter_complex",
        "fps=10,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
        "-loop",
        "0",
        tempGif,
      ],
      { stdio: "inherit", windowsHide: true },
    );

    const gifInfo = inspect(tempGif);
    assert.equal(gifInfo.streams[0].width, 960);
    assert(Number(gifInfo.streams[0].nb_frames) > 200);
    assert(Math.abs(Number(gifInfo.format.duration) - duration) <= 1.2);

    await mkdir(mp4OutputDir, { recursive: true });
    await mkdir(gifOutputDir, { recursive: true });
    const finalMp4 = join(mp4OutputDir, target.mp4Name);
    const finalGif = join(gifOutputDir, target.gifName);
    await copyFile(tempMp4, finalMp4);
    await copyFile(tempGif, finalGif);

    const [mp4Stats, gifStats] = await Promise.all([stat(finalMp4), stat(finalGif)]);
    console.log(
      `[${lang}] MP4: ${finalMp4} (${(mp4Stats.size / 1048576).toFixed(2)} MB, ${Number(mp4Info.format.duration).toFixed(2)}s, ${mp4Track.nb_frames} frames)`,
    );
    console.log(
      `[${lang}] GIF: ${finalGif} (${(gifStats.size / 1048576).toFixed(2)} MB, ${Number(gifInfo.format.duration).toFixed(2)}s, ${gifInfo.streams[0].nb_frames} frames)`,
    );
  } finally {
    if (ownedTemp) {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

const { languages, recordingDir } = parseCliArgs(process.argv.slice(2));
for (const lang of languages) {
  await renderLanguage(lang, recordingDir);
}
