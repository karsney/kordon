<div align="center">

<img src="docs/media/kordon-kapak-en.png" alt="Kordon — voice chat and screen sharing" width="100%" />

# Kordon

Self-hosted voice chat, text channels, and 60 FPS screen sharing for friend groups — running on your own free Cloudflare account.

[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows-23A55A?style=flat-square)](https://github.com/karsney/kordon/releases)
[![License](https://img.shields.io/badge/license-MIT-23A55A?style=flat-square)](LICENSE)

[English](README.md) · [Türkçe](README.tr.md) · [Self-hosting guide](docs/ai-kurulum.md) · [Releases](https://github.com/karsney/kordon/releases)

</div>

## Why Kordon?

- **Zero hosting cost.** Your channels, messages, and invites run in your own free Cloudflare account.
- **Direct peer-to-peer media.** Low-latency WebRTC voice and up to 1440p / 60 FPS screen sharing with optional system audio.
- **Built for friend groups.** Join multiple servers with invite codes and optional room PINs — no account registration required.
- **Open source.** MIT-licensed client and server code you can inspect, modify, and self-host.

## Screenshots

<div align="center">
  <img src="docs/media/sesli-sohbet.png" alt="Kordon voice channel" width="860" />
</div>

| Text chat | Screen sharing |
|:---:|:---:|
| <img src="docs/media/sohbet.png" alt="Kordon text chat" width="420" /> | <img src="docs/media/ekran-paylasimi.png" alt="Kordon screen sharing" width="420" /> |

## Quick Start

### Install (Windows)

Download `Kordon_x.y.z_x64-setup.exe` from [Releases](https://github.com/karsney/kordon/releases) and run the installer. The Windows installer is not yet signed with a Windows Authenticode certificate; click **More info → Run anyway** on first install.

### Join a server

1. Open Kordon and choose a display name.
2. Select **Join with Invite** and paste a `KRD-XXXX` invite code or a full self-hosted invite link.
3. Enter the room PIN if the host set one.

### Host your own server

Only one person in the group needs to deploy a server:

1. In Kordon, open **Host Your Server → Deploy to Cloudflare**.
2. Pick your Cloudflare account and approve the Worker deployment.
3. Paste your `*.workers.dev` URL into Kordon and test the connection.
4. Create a room and share the copied invite link with friends.

<div align="center">
  <img src="docs/media/kurulum-demosu.gif" alt="Kordon setup walkthrough" width="860" />
</div>

<details>
<summary>Deploy from the command line</summary>

1. Install Node.js and sign in to a free [Cloudflare account](https://dash.cloudflare.com/sign-up).
2. Deploy the Worker from the repository root:
   ```bash
   cd server-worker
   npm ci
   npx wrangler login
   npx wrangler deploy
   ```
3. Paste the printed `*.workers.dev` URL into Kordon, verify the connection, and share your room invite.

</details>

## Architecture

- **Desktop client:** Tauri v2, React, TypeScript, and WebRTC for audio, video, and native Windows screen/audio capture.
- **Signaling & state:** Cloudflare Workers and Durable Objects in `server-worker/` for rooms, text history, invites, and WebSocket signaling.
- **TURN relay:** Optional Cloudflare Calls TURN configuration when direct peer-to-peer connections cannot traverse strict NATs.

## Development

```bash
npm install
npm run dev
npm run verify
```

`npm run verify` runs all static checks, frontend production build, Worker typecheck, and backend protocol smoke tests.

## License & Disclaimer

[MIT](LICENSE) — provided `"AS IS"`, without warranty of any kind. Kordon is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Cloudflare. Anyone who self-hosts a server operates their own instance under Cloudflare's terms of service.
