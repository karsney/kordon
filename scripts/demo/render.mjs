import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordDemo } from "./record.mjs";

const source = fileURLToPath(new URL(".", import.meta.url));
const output = fileURLToPath(new URL("../../docs/media/", import.meta.url));
const toolDirectory = resolve(process.env.KORDON_DEMO_TOOLS || join(tmpdir(), "kordon-demo-tools"));
const requireTool = createRequire(join(toolDirectory, "package.json"));
const chrome = process.env.KORDON_DEMO_BROWSER || join(
  process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe",
);
const ffmpeg = process.env.HYPERFRAMES_FFMPEG_PATH || requireTool("ffmpeg-static");
const ffprobe = process.env.HYPERFRAMES_FFPROBE_PATH || join(
  toolDirectory, "node_modules", "@ffprobe-installer", "win32-x64", "ffprobe.exe",
);
const cli = join(toolDirectory, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
const env = {
  ...process.env,
  HYPERFRAMES_FFMPEG_PATH: ffmpeg,
  HYPERFRAMES_FFPROBE_PATH: ffprobe,
  HYPERFRAMES_NO_TELEMETRY: "1",
  PUPPETEER_EXECUTABLE_PATH: chrome,
};

function inspect(file) {
  return JSON.parse(execFileSync(ffprobe, [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,codec_name,avg_frame_rate,nb_frames:format=duration",
    "-of", "json", file,
  ], { encoding: "utf8", windowsHide: true }));
}

function escapeHtml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const savedRecording = process.argv[2];
const directory = savedRecording ? resolve(savedRecording) : await mkdtemp(join(tmpdir(), "kordon-walkthrough-"));
const manifest = join(directory, "chapters.json");
console.log(`Demo çalışma klasörü: ${directory}`);
const chapters = savedRecording
  ? JSON.parse(await readFile(manifest, "utf8"))
  : await recordDemo({
      chromium: requireTool("playwright-core").chromium,
      browserPath: chrome,
      directory,
      mapPath: join(source, "alsancak.png"),
    });
await writeFile(manifest, JSON.stringify(chapters, null, 2));

const raw = inspect(join(directory, "recording.webm"));
const duration = Number(raw.format.duration);
assert(duration >= 25 && duration <= 75, `Beklenmeyen demo süresi: ${duration}`);
assert.equal(raw.streams[0].width, 1920);
assert.equal(raw.streams[0].height, 1080);
assert.equal(chapters.length, 7);
assert.equal(chapters[0].at, 0);
const captions = chapters.map(({ at: position, title, detail }, index) => {
  const at = Number(position.toFixed(3));
  const end = Number((chapters[index + 1]?.at ?? duration).toFixed(3));
  assert(end - at > 1.5 && !/[?\uFFFD]/.test(title + detail));
  return `<section id="chapter-${index + 1}" class="caption clip" data-start="${at.toFixed(3)}" data-duration="${(end - at).toFixed(3)}" data-track-index="1">
    <span class="step">${index + 1}/${chapters.length}</span>
    <span role="heading" aria-level="2" class="caption-title">${escapeHtml(title)}</span>
    <span class="caption-detail">${escapeHtml(detail)}</span>
  </section>`;
}).join("\n");

await copyFile(requireTool.resolve("gsap/dist/gsap.min.js"), join(directory, "gsap.min.js"));
const html = await readFile(join(source, "composition.html"), "utf8");
await writeFile(join(directory, "index.html"), html
  .replaceAll("{{DURATION}}", duration.toFixed(3))
  .replace("{{CAPTIONS}}", captions), "utf8");

const runHyperFrames = (...args) => execFileSync(process.execPath, [cli, ...args], { env, stdio: "inherit", windowsHide: true });
const mp4 = join(directory, "kurulum-demosu.mp4");
const gif = join(directory, "kurulum-demosu.gif");
runHyperFrames("lint", directory);
runHyperFrames("render", directory, "--output", mp4, "--fps", "25", "--workers", "2", "--no-browser-gpu",
  "--quality", "delivery", "--crf", "16", "--video-frame-format", "png", "--keyframe-interval", "2");
const result = inspect(mp4);
const [track] = result.streams;
assert.equal(track.codec_name, "h264");
assert.equal(track.width, 1920);
assert.equal(track.height, 1218);
assert.equal(track.avg_frame_rate, "25/1");
assert(Math.abs(Number(result.format.duration) - duration) <= 0.12);
assert(Number(track.nb_frames) >= 25 * 25);
execFileSync(ffmpeg, [
  "-v", "error", "-y", "-i", mp4,
  "-filter_complex", "fps=10,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
  "-loop", "0", gif,
], { stdio: "inherit", windowsHide: true });
const animated = inspect(gif);
assert.equal(animated.streams[0].width, 960);
assert(Number(animated.streams[0].nb_frames) > 200);
assert(Math.abs(Number(animated.format.duration) - duration) <= 1);

await copyFile(gif, join(output, "kurulum-demosu.gif"));
console.log(`MP4 (geçici): ${result.format.duration} sn, ${track.nb_frames} kare. GIF: ${animated.streams[0].nb_frames} kare.`);
