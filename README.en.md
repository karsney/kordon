<div align="center">

<img src="docs/media/kordon-kapak-en.png" alt="Kordon — voice chat and screen sharing with friends" width="100%" />

# Kordon

**Self-hosted voice chat, text chat, and screen sharing for friend groups.**
No accounts, no ads. One person deploys the server; everyone joins with an invite code or link.

[![Version](https://img.shields.io/github/v/release/karsney/kordon?style=flat-square&color=DC2626)](https://github.com/karsney/kordon/releases)
[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20%C2%B7%20Linux%2FmacOS%20planned-23A55A?style=flat-square)](#platforms)
[![License](https://img.shields.io/badge/license-MIT-23A55A?style=flat-square)](LICENSE)
[![Stack](https://img.shields.io/badge/stack-React%20%C2%B7%20TypeScript%20%C2%B7%20WebRTC%20%C2%B7%20Cloudflare-2B2D31?style=flat-square)](#architecture)

[English](README.en.md) · [Türkçe](README.md) · [Setup and troubleshooting](docs/ai-kurulum.md) · [Releases](https://github.com/karsney/kordon/releases) · [Roadmap](docs/ROADMAP.md)

</div>

---

Kordon is an open-source communication app for small friend groups. Unlike centralized chat platforms, there is no intermediary: the server runs in your own Cloudflare account, and message history and membership stay with you. Media flows directly between peers; the server only brokers the connection and falls back to TURN when needed.

It is a desktop app: a Windows x64 installer and Ed25519/minisign-signed Tauri automatic updates are ready today; Linux and macOS are on the roadmap. Because the installer is not yet signed with a Windows Authenticode certificate, a Windows SmartScreen warning on first install is expected.

## Why Kordon?

- **Your server, your data.** Channels, messages, and members live in your Cloudflare Workers account. No third party collects them.
- **One-click deploy.** The in-app **Cloudflare’da Kur** button connects your account, verifies the address, and opens the room. Guests never need a Cloudflare account.
- **No sign-up.** Your profile stays on the device; a short `KRD-XXXX` code works on the default or same server, while a self-hosted server uses the copied invite link that also carries the server address. Add an optional room PIN.
- **Light and low-latency.** WebRTC peer-to-peer media, adaptive bitrate, and screen sharing up to 1440p / native resolution at 60 FPS.

## Kordon in 30 seconds

<div align="center">
  <img src="docs/media/kurulum-demosu.gif" alt="Kordon setup demo: profile, server deploy, invite code, voice channel, and screen sharing" width="860" />
  <br />
  <sub>Profile → server setup → invite code → voice channel → screen sharing (Turkish captions)</sub>
</div>

## Features

### Voice
- Low-latency WebRTC audio with Cloudflare TURN fallback.
- Push-to-talk or voice activity, microphone/speaker selection, per-peer volume.
- Noise suppression, deafen, and a live call timer.
- Text chat beside the voice channel without leaving it.

### Screen sharing
- 720p / 1080p / 1440p / native resolution at 30 or 60 FPS.
- App or monitor picker with optional system/app audio (Windows).
- HDR → SDR tone mapping, adaptive bitrate, and viewer-aware quality.
- Fullscreen viewing, live indicator, and viewer count.

### Chat
- Text channels with replies, edit/delete, and file attachments.
- Emoji picker (frequent + search), `@mentions`, and unread badges.
- Per-server notification modes, channel mute, desktop alerts, and sound cues.

### Server and moderation
- Unique `KRD-XXXX` invite codes (and full server-bearing invite links for self-hosted servers) plus an optional room PIN.
- Create/rename channels, server icon, and drag-and-drop ordering.
- Move members, disconnect voice, and kick.
- A 5-second membership grace window keeps short drops from becoming rejoins.

### Desktop (Windows)
- System tray, single instance, and launch at login.
- Global push-to-talk hotkeys (game-safe keys).
- Ed25519/minisign-signed in-app updates through the Tauri updater.

## Screenshots

<div align="center">
  <img src="docs/media/sesli-sohbet.png" alt="Kordon voice room with four people" width="860" />
</div>

| Text chat | Screen sharing |
|:---:|:---:|
| <img src="docs/media/sohbet.png" alt="Kordon text chat" width="420" /> | <img src="docs/media/ekran-paylasimi.png" alt="Kordon screen sharing" width="420" /> |

The screen-sharing example uses map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

<details>
<summary>Promo poster (1080×1350)</summary>
<img src="docs/media/kordon-duyuru.png" alt="Kordon promo poster" width="420" />
</details>

## Quick start

### Join a room
1. Get the invite: a short `KRD-XXXX` code on the default or same server, or the full copied invite link carrying the server address for a self-hosted server.
2. Open Kordon → **Davetle Katıl** (Join by invite) → paste the code or full invite link.
3. Enter the room PIN if the host set one, then press **Katıl** (Join).

### Install on Windows
Download `Kordon_x.y.z_x64-setup.exe` from [Releases](https://github.com/karsney/kordon/releases), install it, and create your profile. Installation and in-app updates are verified on Windows 11 x64. Because there is no Windows Authenticode certificate yet, a SmartScreen warning on first install is expected; in-app updates are verified by the Tauri updater using Ed25519/minisign signatures.

### Host a server
One person in the group sets it up:

1. In Kordon, open **Kendi Sunucunu Kur** → **Cloudflare’da Kur**.
2. Pick your Cloudflare account and approve the deployment.
3. Paste the `*.workers.dev` address into Kordon and press **Bağlantıyı Test Et** (Test connection).
4. Name the server and share the copied invite link (which carries your server address) from **Daveti Kopyala** (Copy invite).

<details>
<summary><strong>Deploy from the command line</strong></summary>

1. Install Node.js and create a free [Cloudflare account](https://dash.cloudflare.com/sign-up).
2. From the repository root:
   ```bash
   cd server-worker
   npm ci
   npx wrangler login
   npx wrangler deploy
   ```
3. Paste the printed `*.workers.dev` address into Kordon and press **Bağlantıyı Test Et**.
4. Name the server, open the room, and share the copied invite link from **Daveti Kopyala**.

</details>

<details>
<summary><strong>Server limits</strong></summary>

- The last **150 messages** are kept per room.
- Attachments are stored separately: **20 files** per room, **1.5 MB** per file.
- The Cloudflare Workers Free plan is enough for small friend groups; check limits for heavy use.

</details>

## Platforms

| Platform | Status | Notes |
|---|:---:|---|
| **Windows 10/11 x64** | ✅ | App picker, system audio, HDR→SDR, tray, signed updates |
| **Linux** | 🚧 | Planned; the capture layer is Windows-specific |
| **macOS** | 🚧 | Planned |

Desktop features (app picker, system audio, global hotkeys, auto-update) are targeted on every platform; only the Windows package is verified today.

## Architecture

| Layer | Technology |
|---|---|
| Interface | React 19 · TypeScript · Vite · Tailwind CSS v4 · Radix UI |
| Desktop | Tauri v2 (Rust): Windows Graphics Capture, WASAPI, HDR→SDR, updater |
| Media | WebRTC peer-to-peer + Cloudflare TURN · adaptive bitrate |
| Server | Cloudflare Workers · Durable Objects · WebSocket |
| Storage | Durable Objects (SQLite); profile and preferences in device `localStorage` |

More: [architecture tree](docs/ARCHITECTURE_TREE.md) · [decision log](docs/DECISION_LOG.md).

## Roadmap

- [x] Text and voice channels, invite codes, PIN, moderation
- [x] Screen sharing, system audio, HDR→SDR
- [x] Notifications, unread badges, emoji picker
- [x] Windows desktop package and signed auto-updates
- [ ] Linux and macOS desktop packages
- [ ] GPU zero-copy encoding (NVENC/AMF)
- [ ] Windows code-signing certificate (SmartScreen)

Full list: [docs/ROADMAP.md](docs/ROADMAP.md).

## Development

```powershell
npm ci
npm --prefix server-worker ci
npm run verify
```

`npm run verify` runs six gates: hard-coded value audit, UI audit, module size, TypeScript + Vite build, Worker type check, and a protocol/storage smoke test.

To open the desktop app in development, use `npm run tauri dev`.

Additional tests: `npm run test:rtc`, `npm run test:unread`, `npm run test:update-state`.

## Contributing

Issues and pull requests are welcome. Open a short issue before larger changes so the approach is clear. For security issues, contact the repository owner instead of opening a public issue.

## License and disclaimer

[MIT](LICENSE) · Copyright (c) 2026 Kordon Contributors

This software is provided "as is", without warranty of any kind, under the MIT License. Kordon is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Cloudflare or any other third-party service. Each user who deploys a server is responsible for their own instance and for complying with the terms of service of any third-party providers they use.

<div align="center">
  <sub>Promo poster: <a href="docs/media/kordon-duyuru.png">1080×1350 PNG</a> · <a href="docs/media/kordon-duyuru.svg">SVG</a></sub>
</div>
