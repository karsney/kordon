<div align="center">

<img src="docs/media/kordon-kapak-en.png" alt="Kordon voice chat and screen sharing" width="100%" />

# Kordon

Kordon is a lightweight Windows desktop app for voice chat, camera video, text channels, and screen sharing with friend groups. One person in the group hosts the server on their own Cloudflare account. Everyone else downloads Kordon and joins with an invite link, with no account required.

[![CI](https://github.com/karsney/kordon/actions/workflows/ci.yml/badge.svg)](https://github.com/karsney/kordon/actions/workflows/ci.yml)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-23A55A?style=flat-square)](https://github.com/karsney/kordon/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-23A55A?style=flat-square)](LICENSE)

[**Website**](https://kordon.karzni.com) · [**Watch Demo**](https://kordon.karzni.com/#showcase) · [**Download for Windows**](https://github.com/karsney/kordon/releases/latest) · [**Host your own server**](#host-your-own-server) · [English](README.md) / [Türkçe](README.tr.md) · [Contributing](CONTRIBUTING.md)

</div>

## Why Kordon?

- **Free tier friendly.** Small groups can start on Cloudflare's free plan. Usage limits and optional TURN media relay costs depend on the host's Cloudflare account.
- **Lightweight desktop client and direct media.** The Windows x64 installer is ~4.8 MB. Voice and live camera video run over low-latency peer-to-peer WebRTC, and hardware-accelerated screen sharing targets up to 1440p and 60 FPS depending on GPU, network, and viewer count, with stereo system audio and smoother live video.
- **Built for friend groups.** Multi-server support, optional room PINs, `Ctrl + K` quick switching, local profile backup and restore, ownership transfer, kicked-user rejoin approval requests for owners and admins, unified action confirmations across the app, and automatic English and Turkish language support.
- **Open source.** MIT-licensed client and Worker server code you can inspect, modify, and self-host.

## Screenshots

> **[Watch the 26-second 2K promo video on kordon.karzni.com](https://kordon.karzni.com/#showcase)**

<div align="center">
  <img src="docs/media/voice-en.png" alt="Kordon voice channel" width="860" />
  <p><em>Voice channel stage showing connected friends, active speaker indicators, and quick audio controls.</em></p>
</div>

| Text chat | Screen sharing |
|:---:|:---:|
| <img src="docs/media/chat-en.png" alt="Kordon text chat" width="420" /> | <img src="docs/media/screen-share-en.png" alt="Kordon screen sharing" width="420" /> |
| *Text channel with message history, file attachments, replies, and member list.* | *Hardware-accelerated screen share picker for windows or monitors with audio and quality presets.* |

## Quick Start

### Install on Windows

Download the `_x64-setup.exe` installer from the official [GitHub Releases](https://github.com/karsney/kordon/releases/latest) page and verify its checksum against `SHA256SUMS.txt` if desired. Files ending in `.sig` and `latest.json` are only used by the built-in auto-updater. Because the installer is not yet Authenticode-signed, Windows SmartScreen may show an unrecognized publisher warning on first launch.

### Join a server

1. Open Kordon and choose a display name.
2. Select **Join with Invite** and paste the **full invite link** from the host on your first join. The short `KRD-XXXX` code works once Kordon is already connected to that same server.
3. Enter the room PIN if the host set one, then press `Ctrl + K` anytime to jump between rooms, channels, or servers.

### Host your own server

Only one person in the group needs to deploy a server:

1. In Kordon, open **Host Your Own Server** and click **Get Cloudflare Token**.
2. Sign in to Cloudflare, click **Create Token**, select **Edit Cloudflare Workers**, and enter a name in **Token name**.
3. Click **Continue to summary**. Under **Edit Zone policy** select **All zones** and click **Continue to summary** again, then under **Edit Account policy** select **All accounts** and complete **Continue to summary** and **Create Token**.
4. Paste the token into Kordon and click **Deploy Server Automatically**. Kordon deploys the server directly to your Cloudflare account and connects it for you.
5. Name your server, create it, and share the invite link from **Copy Invite** with friends.

If you already have a running Worker server, switch to the **Existing Server** tab to test and connect its `*.workers.dev` address. For troubleshooting and manual deployment details, see the [Self-hosting guide](docs/ai-kurulum.md).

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
3. Paste the printed `*.workers.dev` URL into the **Existing Server** tab in Kordon, test the connection, and share your room invite.

</details>

### Updating your Cloudflare server

Desktop app auto-updates do not update your Cloudflare Worker automatically. To update an existing server to a newer release, open **Host Your Own Server** in Kordon and run **Automatic Setup** again with a Cloudflare token, or pull the latest code and redeploy from `server-worker`:

```bash
git pull
cd server-worker
npx wrangler deploy
```

## Where does your data live?

- **Local profile and backups:** Profile settings are saved locally on your device, while your display name, avatar, and per-server session key are sent to servers you connect to. `.kordon` backups are unencrypted JSON containing your session credentials and saved invites, so never share them publicly.
- **Messages and attachments:** Text messages and uploaded attachments are stored in the host's Cloudflare Worker room storage and are not end-to-end encrypted against the server host. History is kept per room for the latest 150 messages and 20 file uploads.
- **Voice and screen sharing:** Media uses direct peer-to-peer WebRTC whenever possible, falling back to a TURN relay only if configured on the host's server. During peer-to-peer connection setup, public Cloudflare and Google STUN servers may be used to discover network addresses; voice and video media do not pass through Google.
- **App updates:** Automatic update checks contact GitHub Releases only.
- **Third-party notices:** Game names shown in activity status belong to their respective owners.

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

Want to add a new interface language in minutes, open a pull request, or customize Kordon for your own server? Read [CONTRIBUTING.md](CONTRIBUTING.md) for the modular i18n workflow and local verification gates, [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards, and [SECURITY.md](SECURITY.md) for private vulnerability reporting.

## License & Disclaimer

[MIT](LICENSE), provided `"AS IS"` without warranty of any kind. Kordon is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Cloudflare. Anyone who self-hosts a server operates their own instance under Cloudflare's terms of service.
