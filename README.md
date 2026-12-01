<div align="center">

<img src="docs/media/kordon-kapak-en.png" alt="Kordon voice chat and screen sharing" width="100%" />

# Kordon

Self-hosted voice chat, text channels, and smooth HD screen sharing for friend groups, running on your own free Cloudflare account.

[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows-23A55A?style=flat-square)](https://github.com/karsney/kordon/releases)
[![License](https://img.shields.io/badge/license-MIT-23A55A?style=flat-square)](LICENSE)

[English](README.md) · [Türkçe](README.tr.md) · [Self-hosting guide](docs/ai-kurulum.md) · [Contributing](CONTRIBUTING.md) · [Releases](https://github.com/karsney/kordon/releases)

</div>

## Why Kordon?

- **Zero hosting cost.** Channels, messages, and invites run in your own free Cloudflare account with no account registration required for guests.
- **Lightweight desktop client and direct media.** A ~4.8 MB Windows installer with low-latency peer-to-peer WebRTC voice and hardware-accelerated screen sharing targeting up to 1440p and 60 FPS depending on hardware, with optional system audio.
- **Built for friend groups.** Multi-server support, optional room PINs, `Ctrl + K` quick switching, local profile backup and restore, ownership transfer, and automatic English and Turkish language support.
- **Open source.** MIT-licensed client and Worker server code you can inspect, modify, and self-host.

## Screenshots

<div align="center">
  <img src="docs/media/voice-en.png" alt="Kordon voice channel" width="860" />
</div>

| Text chat | Screen sharing |
|:---:|:---:|
| <img src="docs/media/chat-en.png" alt="Kordon text chat" width="420" /> | <img src="docs/media/screen-share-en.png" alt="Kordon screen sharing" width="420" /> |

## Quick Start

### Install on Windows

Download `Kordon_x.y.z_x64-setup.exe` from [Releases](https://github.com/karsney/kordon/releases) and run the installer; because the binary is not yet Authenticode-signed, click **More info → Run anyway** on the Windows SmartScreen prompt.

### Join a server

1. Open Kordon and choose a display name.
2. Select **Join with Invite** and paste a `KRD-XXXX` invite code or full self-hosted invite link.
3. Enter the room PIN if the host set one, then press `Ctrl + K` anytime to jump between rooms, channels, or servers.

### Host your own server

Only one person in the group needs to deploy a server:

1. In Kordon, open **Host Your Server → Deploy to Cloudflare**.
2. Pick your Cloudflare account and approve the Worker deployment.
3. Paste your `*.workers.dev` URL into Kordon and test the connection.
4. Create a room and share the copied invite link with friends.

<div align="center">
  <img src="docs/media/setup-demo-en.gif" alt="Kordon setup walkthrough" width="860" />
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
3. Paste the printed `*.workers.dev` URL into Kordon, test the connection, and share your room invite.

</details>

## Architecture & Development

- **Desktop client:** Tauri v2, React, TypeScript, WebRTC voice, and native Windows hardware H.264 screen capture in `src/` and `src-tauri/`.
- **Signaling and state:** Cloudflare Workers and Durable Objects in `server-worker/` for rooms, text history, invites, and WebSocket signaling.
- **TURN relay:** Optional Cloudflare Calls TURN configuration when direct peer-to-peer connections cannot traverse strict NATs.

```bash
npm install
npm run dev
npm run verify
```

## Contributing & Community

Want to add a new interface language in minutes, open a pull request, or customize Kordon for your own server? Read [CONTRIBUTING.md](CONTRIBUTING.md) for the modular i18n workflow and local verification gates.

## License & Disclaimer

[MIT](LICENSE), provided `"AS IS"` without warranty of any kind. Kordon is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Cloudflare. Anyone who self-hosts a server operates their own instance under Cloudflare's terms of service.
