# Contributing to Kordon

Thank you for helping improve Kordon. Whether you want to translate the interface into a new language, fix a bug, add a feature, or adapt the server for your own friend group, this guide covers the repository standards and checks.

## Adding a new language

Kordon uses a modular locale registry under `src/i18n/` so new interface languages can be added cleanly without touching UI components:

1. Copy `src/i18n/locales/en/` to a new folder such as `src/i18n/locales/de/`.
2. Keep the exact module structure: `chat.ts`, `common.ts`, `errors.ts`, `modals.ts`, `settings.ts`, `voice.ts`, and `index.ts`.
3. Translate every string value cleanly while keeping all `{param}` placeholders intact and avoiding em-dash or en-dash characters.
4. Register the new locale in `SUPPORTED_LOCALES` inside `src/i18n/registry.ts` with `code`, `nativeLabel`, `shortCode`, `dateLocale`, and `messages`.
5. Run `npm run test:i18n` and verify all 7 parity checks pass.

## Local development

Install dependencies for both the desktop frontend and the Cloudflare Worker:

```bash
npm ci
npm --prefix server-worker ci
```

Start the local signaling server in one terminal and the Vite frontend in a second terminal:

```bash
npm run dev:server
```

```powershell
$env:VITE_KORDON_SERVER_URL = 'ws://127.0.0.1:8787/ws'
npm run dev
```

For native Windows desktop builds, install the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) and run `npm run tauri -- dev` or `npm run tauri -- build --no-bundle`.

## Verification gates

Before opening a pull request, run the full repository verification suite and i18n parity tests:

```bash
npm run verify
npm run test:i18n
```

`npm run verify` enforces 6 gates:

1. Zero hardcoded server URLs or STUN endpoints inside `src/` outside `src/config/appConfig.ts`.
2. Radix UI component discipline with no raw HTML form controls or slop patterns in `src/components/`.
3. Modularity budget keeping every `.ts`, `.tsx`, and `.rs` source file at or below 550 lines.
4. Frontend TypeScript check and Vite production bundle via `npm run build`.
5. Cloudflare Worker TypeScript check inside `server-worker/`.
6. Backend protocol and persistence smoke tests via `server-dev/smoke-test.mjs`.

## Bug reports and pull requests

- Check existing issues and recent commits before reporting a bug or starting large work.
- Include your Windows version, Kordon version, reproduction steps, and whether the issue happens on a local dev server or a deployed Cloudflare Worker.
- Keep pull requests focused on one change, preserve existing comments and docstrings, and keep every source module within the 550-line budget.
- Never commit personal `.workers.dev` URLs, tokens, or TURN secrets into tracked files.
