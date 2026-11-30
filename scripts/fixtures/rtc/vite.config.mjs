import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url)).replace(/\\/g, "/").replace(/\/$/, "");
const FIXTURE = `${ROOT}/scripts/fixtures/rtc`;

export default defineConfig({
  root: FIXTURE,
  cacheDir: path.join(os.tmpdir(), "kordon-rtc-vite-cache"),
  resolve: { alias: { "@app": `${ROOT}/src` } },
  server: {
    port: 5213,
    strictPort: true,
    open: false,
    fs: { allow: [ROOT] },
    watch: { ignored: ["**/node_modules/**"] },
  },
});
