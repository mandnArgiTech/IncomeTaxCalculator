# Security design

## What is protected, and how

| Data | Where it lives | Protection |
|---|---|---|
| Documents (ITRs, AIS, statements) | `<app data>/data/uploads/*.bin` | AES-256-GCM, one random IV per file; file names are kept only in an encrypted index |
| Return drafts | `<app data>/data/returns/*.enc` | AES-256-GCM |
| Indian shares & funds (trades, sales, holdings, dividends) | `<app data>/data/investments/*.enc` | AES-256-GCM; imported statements are also kept as encrypted documents |
| Saved logins, PDF passwords, Claude API key | `<app data>/data/secrets.enc` | AES-256-GCM |
| "About me" notes | `<app data>/data/profile.enc` | AES-256-GCM |
| Data key | `vault.json`, wrapped | Wrapped with a key derived from your passcode by scrypt (N=2^17, r=8, p=1); held in memory only while unlocked, zeroed on lock |

Spreadsheets are read by the app's own small .xlsx/.csv reader (no third-party parser, no macros or formulas run), with limits on file size, the number of entries and the size of each unpacked part.

Wrong passcodes add an increasing delay after the third attempt. The app locks after 15 minutes without activity, which also forgets the conversation and closes any fetch window.

## Network

- **Claude API** (`api.anthropic.com`): your messages, the documents you attach to them, and tool results. Sent over HTTPS with your own API key. Anthropic's API terms and data-retention policy apply.
- **Your accounts** (`eportal.incometax.gov.in`, Schwab, Fidelity): only when you press *Fetch documents*, in a separate browser window. Saved logins are typed only on the listed hosts for that site and only over HTTPS. The window uses a throwaway profile that's deleted when it closes, so no cookies or sign-ins remain.
- Nothing else: no analytics, telemetry, crash reporting or update checks. Chromium's background spell-check dictionary download is turned off, and the app window can only load pages from the local server (every other request is cancelled). Checked by recording the packaged app's network log at start-up.

## Local API

- Listens on `127.0.0.1` on a random port; requests with any other `Host` header are refused (blocks DNS-rebinding pages).
- Every call except lock, unlock and first-time setup needs a 256-bit token issued at unlock; the token changes on every unlock and is kept in page memory only.
- Strict Content-Security-Policy, `X-Frame-Options: DENY`, `no-store` caching.
- Passwords are never returned by the API; user IDs are shown masked.

## Desktop shell

Context isolation, sandbox, no Node.js in the page, no `<webview>`, every permission request denied, navigation outside the app blocked, only `https://` links opened, in the system browser. Packaged builds have DevTools off and these Electron fuses: RunAsNode off, NODE_OPTIONS and inspect arguments ignored, cookie encryption on, ASAR integrity validation on, load app only from ASAR.

## Dependencies

Exact versions with a lockfile. CI runs the tests and `npm audit --omit=dev` on every push; the shipped dependencies have no known vulnerabilities as of 15 December 2026. `npm audit` reports advisories in `tar`, `glob` and `minimatch`, used only by the installer builder (`electron-builder`) at build time and not shipped in the app.

## Remaining risks

- **Malware on your computer** running as your user can read the screen, log keystrokes (including the passcode) or read memory while the app is unlocked. Encryption protects data at rest, not a compromised machine.
- **Forgotten passcode** means the data can't be recovered. You can erase and start again; documents can be fetched again.
- **Downloads touch the disk briefly.** A fetched file is written to a temporary file in the app folder, read into memory and deleted within moments, before it's stored encrypted.
- **Documents sent to Claude** leave your computer. Attach only what a question needs.
- **Prompt injection.** A document could contain text that tries to steer the assistant. The assistant is told to treat document text as data. Its tools can only read the tax catalogue, edit the return draft (which you review) or open one of your three account sites, and it never sees your passwords.
- **Unsigned installers.** Until the app is code-signed, check that you download it from this repository's Actions or Releases page.
