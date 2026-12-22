# Desktop shell — Electron over the user's own instance

The Electron window onto a running Metis server: its own pages, the `native` sign-in protocol, device pairing and connection tickets the mobile shell shares, the shell core both shells import, downloads, settings, update notices, history, connectivity and packaged-build lockdown.
Paths without a workspace prefix are in `apps/desktop/`; web paths are written in full.
See also [AGENTS.md](../AGENTS.md), [mobile.md](mobile.md), [auth.md](auth.md), [connections.md](connections.md), [downloads.md](downloads.md), [ui.md](ui.md).

## Code map

| Concern                               | Where                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main process                          | `src/main.ts` → `route`, `openSettings`, `reconnectOrRefresh`, `fromLocalPage`                                                                                                                                                                                                                                                                                                              |
| Shell core (both shells)              | `packages/shell-core/src/` → `links.ts` (`SCHEME`, `USER_AGENT_TOKEN`, `SETTINGS_PATH`, `parseDeepLink`), `navigation.ts` (`decide`, `SIGN_IN_PATHS`, `BROWSER_ONLY_PREFIXES`, `SLOW_LOAD_MS`), `store.ts` (`normalizeServer`, `isRestorablePath`, `storedSchema`), `pair.ts` (`planPairing`, `parsePairInput`, `normalizePairCode`, `PAIR_CODE_ALPHABET`), `update.ts` · tests `*.test.ts` |
| Navigation rules                      | `src/navigation.ts` → `attachNavigation` (applies `decide`)                                                                                                                                                                                                                                                                                                                                 |
| Login, session, tickets               | `src/auth.ts` → `beginLogin`, `connectTicketUrl`, `redeemPairing` · `src/http.ts` → `requestJson`                                                                                                                                                                                                                                                                                           |
| Deep links from launch arguments      | `src/links.ts` → `findDeepLink`                                                                                                                                                                                                                                                                                                                                                             |
| Stored state (`userData/config.json`) | `src/store.ts` → `readServer`                                                                                                                                                                                                                                                                                                                                                               |
| Update notices                        | `src/update.ts` → `scheduleUpdateChecks`, `checkForUpdates`, `downloadUpdate` · version file URL in `packages/shell-core/src/update.ts`                                                                                                                                                                                                                                                     |
| Back and forward                      | `src/main.ts` → `navigateHistory`, `historyTarget` · `src/preload.ts` (`metis:history`)                                                                                                                                                                                                                                                                                                     |
| Settings                              | `src/settings-types.ts` → `Settings` · `src/settings.ts` → `readSettings`, `writeSettings` · `src/tray.ts`, `src/autostart.ts`                                                                                                                                                                                                                                                              |
| Preload                               | `src/preload.ts` (`contextBridge.exposeInMainWorld("metis", …)`, typed `MetisBridge`)                                                                                                                                                                                                                                                                                                       |
| Downloads                             | `src/downloads.ts` → `handleDownloads`                                                                                                                                                                                                                                                                                                                                                      |
| Step log                              | `src/log.ts` → `log`                                                                                                                                                                                                                                                                                                                                                                        |
| Renderer pages                        | `renderer/*.html` → `renderer/src/pages/*.tsx` · shared page frame `renderer/src/screen.tsx` → `Screen`, `useServer` · `renderer/src/mount.tsx` · `renderer/src/styles.css` · `vite.config.mts`                                                                                                                                                                                             |
| Packaging                             | `package.json` → `build.electronFuses`, `build.linux.publish`, `desktopName` · icons `static/icon.png`, `static/trayTemplate{,@2x}.png`, `icons/` ([ui.md](ui.md))                                                                                                                                                                                                                          |
| Web: native plugin                    | `apps/web/src/auth/native.ts` → `native` (login codes, connect tickets, pairings)                                                                                                                                                                                                                                                                                                           |
| Web: ticket consumption               | `apps/web/src/auth/native-ticket.ts` → `consumeNativeConnectTicket` · `apps/web/src/app/api/connections/start/[provider]/[resource]/route.ts`, `apps/web/src/app/api/connections/[provider]/callback/route.ts`                                                                                                                                                                              |
| Web: link builders                    | `apps/web/src/auth/native-link.ts` → `isNativeUserAgent`, `nativeAuthLink` (constants re-exported from `@metis/shell-core/links`)                                                                                                                                                                                                                                                           |
| Web: browser pages                    | `apps/web/src/app/(auth)/native/{login,return,settings}/`                                                                                                                                                                                                                                                                                                                                   |
| Web: "App settings" menu item         | `apps/web/src/components/app-rail.tsx`                                                                                                                                                                                                                                                                                                                                                      |
| Web: Add device dialog                | `apps/web/src/components/add-device-dialog.tsx` → `AddDeviceDialog` · opened from `apps/web/src/components/sessions-section.tsx`                                                                                                                                                                                                                                                            |
| Device pairing (shell side)           | `src/main.ts` → `pairDevice`, `isPairPage`, `cameraAllowed` · `renderer/src/pages/pair.tsx` (`Scanner`, decoded with `jsqr`)                                                                                                                                                                                                                                                                |

## Rules

### Isolation

- **The shell is a window onto a running server and bundles nothing of Metis.** The first run asks for the instance address and checks it against `/api/auth/ok`; from then on the window loads that origin.
- **The remote page gets `contextIsolation`, `sandbox` and no Node integration.** Its preload only forwards the OS's `online` / `offline` events and the mouse's back / forward buttons (`metis:history`) to the main process.
  - The main process accepts both messages only from `mainWindow.webContents`, and acts on `metis:history` only on macOS, because `app-command` already reports the same buttons on Windows and Linux.
- **Only the shell's own `file:` pages get the `window.metis` bridge, and every IPC handler re-checks that the sender is a `file:` frame** (`fromLocalPage`).
- **The shell's own pages stay `file:` pages**: Vite builds them with `base: "./"` into `dist/renderer/` and `main.ts` opens them with `loadFile`, which keeps the `file:` checks true. Each page's CSP meta tag allows only `'self'`; the pair page also allows `media-src blob: mediastream:` for the camera preview.
- **Every control on a shell page is a shadcn primitive from `packages/ui`**; the pages use `@metis/ui`'s neutral tokens and `@fontsource` fonts ([ui.md](ui.md)).
- **`src/settings-types.ts` imports only types, from `@metis/shell-core`**, so the main process, the preload (`satisfies MetisBridge`) and the renderer share one definition and the preload bundle gains no code.

### The shell core

- **Logic both shells need lives once in `@metis/shell-core`**: the protocol constants, deep-link parsing, the navigation `decide()` rules, server normalization, the restorable-path check, the stored-state schema, the pairing code format and plan, and the update check.
  - Anything touching Electron, React Native, `fs`, secure storage, crypto or `Linking` stays in each shell, and so do the settings schemas, which differ per shell.
  - The package depends only on `zod` and the global WHATWG `URL`; the mobile entry loads `react-native-url-polyfill/auto` first ([mobile.md](mobile.md)).
- **`bun test` in `packages/shell-core` covers every security check in it** (sign-in paths, origins, deep links, server addresses, restorable paths, pairing payloads, codes and server confirmation), and CI runs it.
- **A server address without `scheme://` gets `https://`** (`normalizeServer`), so `mail.example.com` and `localhost:3000` both work; plain HTTP must be typed and is accepted only on loopback.
  - It tests for `://` rather than relying on `new URL` throwing, because `new URL("localhost:3000")` parses with the scheme `localhost:`.

### Sign-in and the native protocol

- **Sign-in happens in the system browser or with a device code from a signed-in client, and provider OAuth always in the browser.** Google refuses OAuth in embedded webviews, and a password typed into the shell would be a second sign-in surface.
  - When the shell is about to show a sign-in page (`SIGN_IN_PATHS`; `will-navigate`, `will-redirect`, `did-navigate-in-page`), it shows its local "Sign in with browser" screen instead.
  - Paths under `BROWSER_ONLY_PREFIXES` open in the browser; `/native/settings` is checked first and opens the shell's settings.
- **The deep link carries only a code useless without the verifier, which stays in the shell**, because on Windows and Linux any app can register the same scheme.
- **The login confirm page always asks the user to confirm**, so a local app cannot silently take a session.
- **The exchange creates a new, separate session in the shell's own `persist:metis-suite` partition**, so signing out in the browser does not sign the app out.
- **Only the browser that started a connection can finish it.** The callback trusts the ticket's user only together with that browser's own nonce cookie, and the callback page names the Metis account the grant goes into before anything is exchanged ([connections.md](connections.md)).
  - A ticket still binds the flow to whoever minted it, so a ticket link opened by someone else ends in the minter's account if they click Connect; that limit is recorded in [connections.md](connections.md).
- **Codes, tickets and pairings are single-use and race-safe**: stored in Better Auth's `verification` table under `native-login:` / `native-connect:` / `native-pair-token:` / `native-pair-code:` + sha256 of the secret, and spent with `consumeVerificationValue`.
- **The web takes `NATIVE_SCHEME`, `NATIVE_USER_AGENT_TOKEN` and `NATIVE_SETTINGS_PATH` from `@metis/shell-core/links`**, the module both shells read, so the scheme, user-agent token and settings path cannot drift.
- **The routes and their copy are shell-neutral** (`native`, "the Metis app"), because the mobile shell speaks the same protocol.

### Device pairing

- **Only a signed-in client starts a pairing, and starting it is the approval.** `POST /api/auth/native/pair` needs a session, 2FA set up and a fresh second factor in `x-totp-code` (`hooks.before` in `apps/web/src/auth/server.ts`), so nobody can start one and talk a user into approving it.
- **A pairing lives 60 seconds and signs in one device once.** The QR token and the typed code are two keys to the same pairing: redeeming either consumes the pairing row (`consumeVerificationValue`, race-safe) and deletes the other, and a new pairing deletes the account's previous one.
- **Redeeming needs no session and returns the new session's cookie in the same response**, so the new device makes one request and never polls; only the creator's dialog polls `GET /api/auth/native/pair/status` every 2 seconds.
  - A refused redeem shows the server's message; a rate-limited one shows `tooManyRequestsMessage` with the wait from `X-Retry-After`, which `requestJson` returns as `retryAfter`.
- **Status and cancel answer only the session that created the pairing.** Any other caller gets `expired`, and status never returns a credential.
- **The typed code is 10 Crockford base32 characters (`0-9` and `A-Z` without `I L O U`, `PAIR_CODE_ALPHABET`)**, shown as `XXXXX-XXXXX` with a slashed zero; input is uppercased and loses dashes and spaces, and a character outside the alphabet is refused on the device without a request.
  - Redeem cannot tell which pairing a guess targets, so a guess hits any live code on the server; 50 bits keep a long, many-address guessing run hopeless at the per-IP redeem limit.
- **The QR holds `metis-pair:v1?server=<origin>&token=<token>`, never a `metis-suite://` link**, so a code in an email or on a web page cannot open the app and sign it in; only the shells' own scanners and code fields read it.
- **A scanned or pasted payload's server is used only after the user confirms it** (`planPairing`): with no server saved the shell asks "Sign in to this server?", and with a different one saved it asks to switch, which signs out of the old server first, as a server change does.
  - A redeem that fails after a switch leaves the app with no server, so the desktop reloads the pair page with the error and the **Server address** field; the mobile screen reads the server from `useShell` and shows the field at once.
- **The redeem request carries `MetisSuite/<version>` in its user agent**, so the session, the sign-in alert, the audit event (`device.linked`) and the creator's dialog name the device "Metis app on <OS>" (`describeUserAgent`).
- **The desktop camera is granted only to the pair page, for video only.** `guardPermissions` answers `media` for that `file:` page alone, asks macOS through `systemPreferences.askForMediaAccess("camera")` (`NSCameraUsageDescription` in `build.mac.extendInfo`), and refuses every other local page.
  - Decoding uses `jsqr` in the page, because Chromium's `BarcodeDetector` exists only on macOS, ChromeOS and Android.

### Settings and windows

- **Settings belong to the shell, and the remote page can only link to them.**
  - The "App settings" item in `app-rail.tsx` shows only when `isNativeUserAgent()` finds the `MetisSuite/<version>` token the shell adds to its user agent.
  - The item is a plain `<a href="/native/settings">`, because a Next `<Link>`'s `pushState` reaches no shell; `navigation.ts` turns it into `openSettings()`.
  - Opened in a normal browser, `/native/settings` says to use the app.
- **Settings validate key by key** (`src/settings.ts` → `settingsFrom`, a zod schema whose every field `.catch`es to the current value), so a bad or old `config.json` or IPC patch falls back per key.
  - `src/store.ts` parses `config.json` the same way: a malformed `server`, `pendingLogin` or `lastPath` reads as absent.
- **Shell pages use the shell's neutral black and white and follow the system theme** (`renderer/src/mount.tsx`).
- **Both windows take their background color from `nativeTheme` and update it when the system theme changes**, so a load never flashes the other color.
- **Every server load goes through the loading page first**, so a deep link always changes what the window shows.
  - A load replaced by another, or by the shell's own sign-in interception (`ERR_ABORTED`), is expected and only logged.
  - Any other failure surfaces on the sign-in screen.
  - After `SLOW_LOAD_MS` the loading page adds "Try again" (`metis:reopen`, which runs `route()`), "Use a different server" and "Settings", so a hung request never strands the user on a spinner.
- **Back and forward move only to a history entry on the paired server that `decide()` allows** (`historyTarget` walks `webContents.navigationHistory`), and otherwise do nothing.
  - The history holds the shell's own `file:` pages (loading, sign-in, offline) between server pages, so a plain `goBack()` would land on a spinner.
  - Triggers: View → Back / Forward (Alt+Left / Alt+Right, Cmd+[ / Cmd+] on macOS), `app-command` on Windows and Linux, and on macOS `swipe` plus `metis:history` from the preload.
- **The main process keeps `config.json` parsed in memory** (`src/store.ts`) and updates the copy on every write, because navigation and permission checks read it on every event; the main process is its only writer.
- **Google downloads go to the system browser**, because `webContentLink` needs the viewer's Google browser session (`needsBrowserSession`).
- **An interrupted download always shows a "Download failed" notification**, even with "Notify when a download finishes" off; a cancelled one stays silent.
- **The shell has no spelling settings.** Chromium's spellchecker underlines misspellings with its default languages, but suggestions would need a native menu, and Blink raises Electron's `context-menu` from the `contextmenu` event's default action, which never runs once the page calls `preventDefault` for its own right-click menus.

### Update notices

- **Update notices live only in shell-owned UI**: an OS notification once per new version (clicking it opens Settings → About), the "Updates" row in About, and "Check for updates…" in the tray and File menus (the app menu on macOS). The rendered page never shows them.
- **Update checks contact `downloads.trymetis.email`, never the user's server**: `GET /desktop/latest/version.txt` through `net.fetch` on the default session, so no server cookie is sent ([downloads.md](downloads.md)).
  - A check runs at start-up while "Check for updates" (General, on by default) is on, then at most once a day; a failed check is logged and retried next time, never announced.
  - `announcedVersion` in settings remembers the last version notified, so a dismissed notice does not repeat; a manual check marks the version it finds as announced.
- **"Download" opens the platform's `latest/` file in the browser**, chosen from `process.platform` and `process.arch`; nothing installs in place.
  - Linux reads `resources/package-type` (`deb` or `rpm`), which electron-builder writes only when a Linux publish config exists, hence `build.linux.publish`; without the file it opens the docs download page (`DOWNLOAD_PAGE`).

### Packaged builds

- **The main process, preload and renderer bundle every package they import, so every package is a `devDependency` and `dependencies` stays empty.**
  - `bun build` bundles `src/main.ts` and `src/preload.ts` into `dist/` as CommonJS with only `electron` external: the npm `electron` package exports the path to the binary, and the API is the runtime's built-in `electron` module.
  - The sandboxed preload's `require` loads only `electron` and no files, so the preload must be one self-contained file.
  - electron-builder packs only `dependencies` (its bun collector walks `node_modules`), so a package left external would be missing from the packaged app; the renderer is bundled by Vite.
- **Main-process code builds file paths from `app.getAppPath()`, never `__dirname`.** `bun build` replaces `__dirname` with the build machine's `src/` folder, so a packaged app would look for its pages, preload and icons on the machine that built it; `app.getAppPath()` is `apps/desktop` under `bun run start` and `resources/app.asar` once packaged.

- **DevTools and debuggers exist only when `!app.isPackaged`.** A packaged build:
  - leaves Toggle Developer Tools out of the View menu;
  - gives every window (main, popups, Settings) `webPreferences.devTools: false`, so `openDevTools()` cannot open them;
  - removes `remote-debugging-port` and `remote-debugging-pipe` with `app.commandLine.removeSwitch()` before `ready`, since no fuse covers them (check: launch it with `--remote-debugging-port=9333`; `127.0.0.1:9333/json` must not answer);
  - sets `build.electronFuses` to turn off `runAsNode`, `enableNodeOptionsEnvironmentVariable` and `enableNodeCliInspectArguments`, and to turn on `enableCookieEncryption`, so the session cookie on disk is sealed with the OS keychain.
- **The step log records page loads by origin and path only** (`urlPath`), so codes, states, verifiers and cookies never reach it.
- **Sign-out is best effort**: the shell clears its own cookies even when the server is unreachable.
- **"Clear cache" keeps the user signed in.** `metis:clear-cache` clears the HTTP cache and the partition's `indexdb` and `filesystem` storage, which hold the web's shell cache ([orpc.md](orpc.md)) and drive previews; cookies and local storage stay.
- **On Ubuntu 24.04+ Electron's sandbox needs the AppArmor profile the `.deb` installs** (electron-builder's built-in `after-install.tpl`). The kernel there restricts unprivileged user namespaces unless a profile allows them ([downloads.md](downloads.md)).
- **`desktopName` + `linux.syncDesktopName` keep Electron's Wayland `app_id`, the `.desktop` file name and `StartupWMClass` identical**, so the dock links the window to the entry.

## How it works

- **Login (PKCE over a deep link).**
  - The shell keeps `verifier` + `state` in `userData/config.json` for `PENDING_LOGIN_TTL_MS` (on disk, because a deep link may launch the app cold) and opens `/native/login?challenge=sha256(verifier)&state=…`.
  - `/native/login` sends a browser with no session to `/?next=…`; the sign-in page stores `next` with `rememberTwoFactorCallback` before a password sign-in, so it survives `/2fa/verify` ([auth.md](auth.md)).
  - The confirm button calls `POST /api/auth/native/code`, then goes to `/native/return?to=metis-suite://auth?code&state`.
  - The shell checks `state` and posts `{code, verifier}` to `/api/auth/native/exchange` from `persist:metis-suite`; the endpoint sets the new session's cookie there.
- **Pairing.**
  - The signed-in client's Add device dialog (Settings → Account) asks for a second factor, calls `POST /api/auth/native/pair` and shows the QR and the code; closing it while the code is live calls `/native/pair/cancel`.
  - The setup and sign-in screens offer "Sign in with another device", which opens the pair page: a server field when none is saved, a code field that also takes the pasted QR text, and "Scan a QR code" when a camera is present.
  - `metis:pair` runs `pairDevice`: `planPairing`, the server's `/api/auth/ok`, then `POST /api/auth/native/pair/redeem` from `persist:metis-suite`, and the server is saved only once the session check passes.
  - Rows: `native-pair:<id>` (owner and digests), the two secret rows pointing at it, `native-pair-user:<userId>` (the account's live pairing) and, after redeem, `native-paired:<id>` (device and new session, for the creator's dialog, 2 minutes).
- **Connecting an account.**
  - The shell intercepts `/api/connections/start/*`, gets a single-use ticket bound to that pathname (`POST /api/auth/native/connect-ticket`, valid for `CONNECT_TICKET_TTL_MS`), and opens `start?…&nativeTicket=…` in the browser.
  - The start route consumes the ticket in place of a browser session and writes `nativeUserId` into the HMAC-signed OAuth state.
  - After consent the browser shows the callback page, which picks the workspace with no browser session.
  - Connect and Cancel end at `/native/return?to=metis-suite://open?path=<the destination the web would use>`; a failed check shows a "Nothing was connected" card whose Go back link goes through the same return page.
- **Downloads.** A top-level navigation to `/api/drive/download` that redirects to another origin goes to `downloadURL` (Electron's save dialog), except Google hosts. Every other cross-origin link, including `window.open`, opens in the system browser. Same-origin links that open a new window, such as Print and View original, open in an in-app child window.
- **Reopen where you left off.**
  - Every main-frame navigation under `/w/` on the paired server is written to `lastPath` (beside `server`, not under `settings`); start-up opens it instead of `/w` while `restoreLastPage` is on.
  - It is cleared on sign-out, server change, reset, and when the setting is turned off; a deep link and a fresh sign-in land where they point.
  - Window size, position and maximized state are Electron's `windowStatePersistence`, keyed by the window `name` (`main`, `settings`).
- **Window title.** The web page's own title ([ui.md](ui.md)), with the shell's offline suffix while offline.
- **Offline.**
  - The offline page takes over only when a load fails with a network error, or the start-up session check cannot reach the server; a drop while the app is open only marks the title.
  - The server is asked again (one `get-session`) only on an `online` event, `powerMonitor` `resume`, or "Try again", and only while the offline page is showing.
  - A stale sign-in link loads the app when the shell already holds a session.
- **Builds.** `bun run build` bundles the main process and preload with `bun build` and the renderer with `vite build`; `typecheck` runs `tsc` on both projects. `bun run start` keeps DevTools, and is where the DevTools "Offline" test works.
- **Linux deep links.** `metis-suite://` resolves only once a `.desktop` file declares the scheme: the installed packages declare it, `bun run start` does not.

## Deliberate limits

- **Connectivity is event-driven and never polls the server**, because every check is a request a serverless host bills.
- **The offline page has no automatic retry**; it waits for one of the triggers above.
- **Updates are notify-and-link.** In-place installs would need a signed macOS build with a `zip` target, and electron-updater skips `.deb` / `.rpm` installs because they elevate.
