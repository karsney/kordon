# Kordon installation, roles, and troubleshooting

Canonical repository: [karsney/kordon](https://github.com/karsney/kordon).

Kordon is a Windows desktop app built for small groups that want voice chat, text chat, and screen sharing on a server they control. The client uses React, TypeScript, and WebRTC inside a Rust/Tauri shell that adds native capture and updates. The signaling and chat service is a separate TypeScript Worker. The code is licensed under MIT.

## Choose the setup path

| Goal | Start here | Requirements |
| --- | --- | --- |
| Join a friend's room | [Join a room](#join-a-room) | Windows 10/11 x64 and a Kordon invite. |
| Host a new room | [Host a server](#host-a-server) | A Cloudflare account and access to the Worker sources. |
| Build or troubleshoot source | [Develop locally](#develop-locally) | Node.js 22 and npm; Windows MSVC/Rust tooling only for the desktop build. |

## Join a room

1. Open [GitHub Releases](https://github.com/karsney/kordon/releases). If a published, stable Windows x64 release exists, use its `_x64-setup.exe` asset. If the repository or release is private, use an installer provided by the project owner.
2. Open Kordon and choose a display name.
3. Select **Davetle Katıl** (Join by invite) and paste the invite. A short `KRD-XXXX` code works when Kordon is already configured to use the default or host’s server. For a self-hosted server, paste the full copied invite link that also carries the server address. Enter the room PIN if the host enabled one.

Windows 11 x64 is the verified platform. The guest does not need a Cloudflare account or Node.js. Tauri verifies in-app update signatures using Ed25519/minisign. The initial Windows installer does not yet have a Windows Authenticode certificate, so a Windows SmartScreen warning on first install is expected.

## Host a server

The app can launch Cloudflare’s official deployment page from **Kendi Sunucunu Kur → Cloudflare’da Kur** when an eligible public repository build is available. Choose your Cloudflare account and finish deployment there. Cloudflare may ask to connect your GitHub account. Kordon does not receive those credentials.

For a manual deployment, download or clone this repository. Run these commands from its root in a terminal. Wrangler opens a browser for login. Confirm the Cloudflare account that will own this Worker before deploying.

```powershell
cd server-worker
npm ci
npx wrangler login
npx wrangler deploy
```

Paste the displayed Worker address into Kordon’s **Kendi Sunucunu Kur** screen. Select **Bağlantıyı Test Et**, name the room, and open it. From the room menu select **Daveti Kopyala** (Copy invite) and send the copied invite link (which carries the server address for self-hosted rooms). Deploying the Worker creates the required Durable Objects bindings from the included Wrangler configuration. Node.js and npm are needed for the terminal path.

## Troubleshoot

| Symptom | Check next |
| --- | --- |
| No installer appears under Releases | Check whether a stable release was actually published and whether the viewer can access the repository. A tag or draft by itself does not make an installer publicly available. |
| Cloudflare button is missing | Use the manual deployment path. Deploy to Cloudflare needs an eligible source repository. |
| Kordon cannot validate the Worker address | Use the deployed Worker host, check that deployment finished, and ensure the network permits WebSockets. The setup dialog verifies the Kordon signaling protocol before saving. |
| A friend cannot join | Send the full `kordon://` link again, verify the room PIN if enabled, and check that the Worker is running. |
| In-app updates do not appear | Use a Windows desktop build. Check the configured update channel and whether a newer published release contains `latest.json` and the signed Windows asset. |
| Calls connect only on some networks | Verify that each client can reach the Worker. A host may configure their own TURN service with the optional Cloudflare TURN bindings when direct WebRTC paths fail. |

## Develop locally

```powershell
npm ci
npm --prefix server-worker ci
npm run verify
node --test scripts/server-setup.test.mjs
```

Use `npm run dev:server` for a local signaling server. In a second PowerShell terminal, set `$env:VITE_KORDON_SERVER_URL = 'ws://127.0.0.1:8787/ws'` and run `npm run dev` for the web frontend. To compile a native Windows executable with the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/), run `npm run tauri -- build --no-bundle`. Building the signed update installers requires a private signing key matching the updater public key, managed separately from the source files.

Main paths: `src/` for the UI and WebRTC session logic, `src-tauri/` for the Windows host, `server-worker/` for Cloudflare deployment, and `server-dev/` for the development server. The Worker directory includes its own shared protocol files.

The deployed Worker stores room state and chat history in its owner’s Cloudflare Durable Objects. The current Worker keeps at most 150 messages and 20 uploaded attachments per room, with a 1,500,000-byte limit per uploaded attachment. The client keeps its local profile and saved room order on the device.
