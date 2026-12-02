# Kordon installation, architecture, and troubleshooting

Canonical repository: [karsney/kordon](https://github.com/karsney/kordon) · [English README](../README.md) · [Türkçe README](../README.tr.md) · [Contributing](../CONTRIBUTING.md)

Kordon is a self-hosted Windows desktop app built for friend groups that want voice chat, text channels, and smooth HD screen sharing targeting up to 1440p and 60 FPS depending on hardware. In the v1.3.x architecture, the client runs React 19, TypeScript, and WebRTC inside a Rust and Tauri v2 shell that handles Windows Graphics Capture, stereo screen audio, D3D11 GPU NV12 processing, MediaFoundation hardware H.264 encoding, smoother live WebCodecs decoding over an ordered `kordon-h264` DataChannel, unified action confirmations, and direct in-app Cloudflare Worker deployment. Signaling and room state run in a TypeScript Cloudflare Worker backed by Durable Objects with hibernation support, including owner and admin rejoin approval requests for kicked users. The code is licensed under MIT.

## Choose the setup path

| Goal | Start here | Requirements |
| --- | --- | --- |
| Join a friend's room | [Join a room](#join-a-room) | Windows 10/11 x64 and a Kordon invite. |
| Host a new room | [Host a server](#host-a-server) | A free Cloudflare account and access to the Worker sources. |
| Add a language or develop locally | [Develop locally](#develop-locally) | Node.js 22 and npm; Windows MSVC and Rust tooling only for native desktop builds. |

## Join a room

1. Open [GitHub Releases](https://github.com/karsney/kordon/releases). If a published Windows x64 release exists, download its `_x64-setup.exe` installer. If the repository or release is private, use the installer shared by the host.
2. Run the installer on Windows 10 or 11 x64. Because the installer is not yet signed with a Windows Authenticode certificate, Windows SmartScreen may warn on first run; download only from official [GitHub Releases](https://github.com/karsney/kordon/releases) and verify with `SHA256SUMS.txt`.
3. Open Kordon and choose a display name.
4. Select **Join with Invite**, or **Davetle Katıl** in Turkish, and paste the invite. A short `KRD-XXXX` code works when Kordon already points to the host's server; for a separate self-hosted server, paste the full copied `kordon://` invite link.
5. Enter the room PIN if the host set one. Press `Ctrl + K` anytime to switch rooms, channels, or connected servers.

Guests do not need a Cloudflare account or Node.js.

## Host a server

Only one person in the group needs to deploy the Worker:

1. In Kordon, open **Host Your Server**, or **Kendi Sunucunu Kur** in Turkish, and select **Get Cloudflare Token**.
2. Sign in to Cloudflare, click **Create Token**, select **Edit Cloudflare Workers**, and enter a name in **Token name**. Click **Continue to summary**, select **All zones** under **Edit Zone policy** and click **Continue to summary** again, then select **All accounts** under **Edit Account policy** and complete **Continue to summary** and **Create Token**.
3. Paste the token into Kordon and click **Deploy Server Automatically**. Kordon uses the token once in memory to deploy the bundled Worker to your Cloudflare account, verifies health, and never stores the token.
4. For manual CLI deployment instead, clone or download this repository and run the commands below from the repository root:

```powershell
cd server-worker
npm ci
npx wrangler login
npx wrangler deploy
```

5. For manual setup, paste the printed `https://*.workers.dev` URL into the **Existing Server** tab in Kordon, click **Test Connection** or **Bağlantıyı Test Et**, create a room, and share the link from **Copy Invite** or **Daveti Kopyala**.

## Add a new interface language

Kordon uses a modular locale registry so contributors and AI assistants can add a language in minutes:

1. Copy `src/i18n/locales/en/` to `src/i18n/locales/<code>/` with all seven files: `chat.ts`, `common.ts`, `errors.ts`, `modals.ts`, `settings.ts`, `voice.ts`, and `index.ts`.
2. Translate all string values while keeping every `{param}` placeholder identical and avoiding em-dash or en-dash characters.
3. Import and register the new locale object in `SUPPORTED_LOCALES` inside `src/i18n/registry.ts` with `code`, `nativeLabel`, `shortCode`, `dateLocale`, and `messages`.
4. Run `npm run test:i18n` to verify directory parity, key parity, placeholders, and formatting rules.

## Troubleshoot

| Symptom | Check next |
| --- | --- |
| No installer appears under Releases | Check whether a release was published and whether you have access to the repository. A tag or draft alone does not expose a public installer. |
| Automatic setup token fails | Confirm you picked **Edit Cloudflare Workers** with **All zones** and **All accounts** selected, or use the manual `wrangler deploy` CLI commands in `server-worker/`. |
| Kordon cannot validate the Worker address | Confirm deployment succeeded, copy the full `https://*.workers.dev` URL, and check that your network allows WebSocket connections. |
| A friend cannot join | Send the full `kordon://` invite link again, verify the room PIN if enabled, and confirm the Worker is reachable. |
| In-app updates do not appear | Check that you are running the Windows desktop build and that the configured update endpoint serves `latest.json` and the Windows installer asset. |
| Calls connect only on some networks | Configure optional Cloudflare Calls TURN credentials via `CF_TURN_TOKEN_ID` and dashboard secrets when strict NAT blocks peer-to-peer WebRTC. |

## Develop locally

```powershell
npm ci
npm --prefix server-worker ci
npm run verify
npm run test:i18n
```

Run `npm run dev:server` in one PowerShell window for the local signaling server. In a second PowerShell window, set `$env:VITE_KORDON_SERVER_URL = 'ws://127.0.0.1:8787/ws'` and run `npm run dev` for the frontend. To build the native Windows binary with the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/), run `npm run tauri -- build --no-bundle`.

Main directories: `src/` for React UI, i18n, and WebRTC session logic, `src-tauri/` for Rust native Windows capture and desktop integration, `server-worker/` for the Cloudflare Worker and `server-worker/shared/` protocol modules, and `server-dev/` for the local dev server and smoke tests.

Each room in the deployed Worker keeps up to 150 messages and 20 uploaded attachments with a 1,500,000-byte limit per attachment. Local profiles, settings, and server bookmarks stay on the user's device and can be exported or restored from Settings.
