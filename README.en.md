# Kordon

[Türkçe](README.md) · [Installation and troubleshooting](docs/ai-kurulum.md)

Kordon is an open-source Windows app for voice chat, text chat, and screen sharing with friends. One person deploys a server on their own Cloudflare Workers account. Friends join through a Kordon invite link.

## Install and join

If a stable Windows x64 release is available, download the `_x64-setup.exe` from [GitHub Releases](https://github.com/karsney/kordon/releases). Open Kordon, create a local profile, and paste your invite under **Davetle Katıl** (Join by invite). Installation and in-app updates have been tested on Windows 11 x64.

## Host a server

Open **Kendi Sunucunu Kur** (Set up your server). If the app presents **Cloudflare’da Kur**, complete the deployment in Cloudflare, copy the Worker address, and use **Bağlantıyı Test Et** (Test connection). Create a room and copy the invite from the room menu. [Manual deployment and troubleshooting](docs/ai-kurulum.md#host-a-server)

## What is included

- Invite-based rooms with text and voice channels
- Windows screen capture with optional system audio
- Self-hosted signaling and chat history on Cloudflare Workers and Durable Objects
- A Rust/Tauri Windows host with a TypeScript/React interface and WebRTC media

[Screen sharing](docs/media/ekran-paylasimi.png) · [Text chat](docs/media/sohbet.png) · [15-second setup demo](docs/media/kurulum-demosu.gif) · [MP4 video](docs/media/kurulum-demosu.mp4)

Kordon is a fit when a small Windows group can designate someone to host the server. The release path described here covers Windows x64 desktop clients.

[MIT License](LICENSE)
