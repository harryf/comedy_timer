# Stage Timer (comedy_timer)

Stage clock for IN YOUR FACE Comedy shows. A Samsung Galaxy Tab A11+ (SM-X230, WiFi only, Android 16, 1920x1200, CSS viewport 1280x800) hangs opposite the stage and shows the comedian their time; the host drives it from a phone browser. `README.md` has the user view, `ISA.md` the claims and evidence.

## Shape

- `android/`: thin Kotlin shell, package `ch.inyourfacecomedy.timer`. `TimerServer.kt` (NanoHTTPD on port 8080) is a dumb store: one JSON state document plus a version, saved to `filesDir/state.json`, and the static web app from `assets/www`. It also mirrors files from inyourfacecomedy.ch into `filesDir/pack` on request (`POST /api/mirror`, `POST /api/pack`); files there win over the pack in the APK, and a newer APK install clears them. `MainActivity.kt` is a full screen WebView on `http://127.0.0.1:8080/display.html`, screen always on, full brightness. No timer logic lives in Kotlin.
- `src/core/state.ts`: the whole show as one `State`, changed only through `reduce(state, action, now)`. A clock is `startedAt` plus `limitSec`; nothing ticks. `clock()` gives phase `ok`, `warn`, `over` and the one flash window.
- `src/core/lineup.ts`: parses a Lineup Maker 2000 link (`show`, `host`, `first`, `second`, `lineup`, `headliner`) against the content pack.
- `src/sync.ts`: long polls `GET /api/state?wait=<v>`, writes with `POST /api/state?v=<v>` (compare and swap, header `X-Timer-Key`). The reducer runs in the host page; the tablet only stores.
- `src/display.ts` + `web/display.css`: the tablet screen (set, link, start, break, end, idle; connect panel on tap).
- `src/host.ts` + `web/host.css`: the phone page (Live and Setup tabs, slot sheet, undo).
- `src/refresh.ts`: content refresh from the website (`/comedians.json`, `/events.json`, changed photos). `planPack()` and `applyPhotos()` are pure and tested; the display runs a refresh 5 s after start and every six hours, the host page has a button under Setup.
- `tools/pack.ts`: content pack from the site repo, read only (`$IYF_SITE`, default `~/Code/personal/inyourfacecomedy`): comedians, 480 px photos, show names, events. Output `pack/` is generated and gitignored, as is `android/app/src/main/assets/www/`.
- `brand/`: the three source logos (EPS, PNG, spinning GIF); `tools/build.ts` copies the PNG and GIF into the web app.
- `tools/dev.ts`: bun stand-in for the Kotlin server with the same API (key `dev`).

## Commands

`bun test`, `bun run pack`, `bun run build`, `bun run dev [port]`, `bun run apk`, `bun run deploy` (pack, build, gradle, `adb install -r`, launch), `bun tools/android.ts forward` (tablet port 8080 on Mac port 18080 over USB).

## Rules for changes

- Logic changes go in `src/core/` with a test first. Kotlin stays a store and a mirror; if a feature seems to need Kotlin logic, look for a way to do it in the pages.
- The version lives in `package.json` only. Gradle reads it, and `tools/build.ts` writes `version.json` (version, commit, build time) for the logo screen and the Setup tab. Bump it for every deploy Harry will see.
- `State` is persisted on the tablet. A changed shape must still read an old saved document, or `initialState()` must be merged in on load.
- The display must render with no network. The only outside addresses in the built `www` are the QR target and the site base that the refresh hands to the shell.
- The pairing key never goes in chat, logs or commits. It lives in the app's SharedPreferences and reaches a phone only through the on-tablet QR code. `/api/info` answers to the tablet itself only.
- The site repo is read only from here.
- Verify UI in a real browser against `bun run dev` (display in a 1280x800 frame, host in a 390 px frame), then on the tablet with `adb exec-out screencap -p`.

## Gotchas found

- The website is served by Netlify with no `Access-Control-Allow-Origin` header, so a page on the tablet cannot fetch it. That is why the shell does the fetching. Do not move the refresh into page `fetch()` calls.
- `/comedians.json` is a page in the site repo (`pages/comedians.json`, added 2026-11-17 for this app). Its `updated` field is the comedian's `last_modified_at`; the tablet fetches a photo again only when it changes.
- Venue WiFi can lose an idle tablet (2026-11-17, ROBIN's): other devices got no answer until the tablet sent traffic itself. `TimerApp.startKeepAlive()` in `MainActivity.kt` sends a UDP broadcast and a packet to the router every 3 s (port 47474) and holds a MulticastLock. Do not remove it. To see it from the Mac, listen on UDP 47474.
- Port 8080 on Harry's Mac belongs to another service: use a different port for `bun run dev` (8099 worked) and 18080 for the USB forward.
- NanoHTTPD's body parser assumes ASCII; the server reads the raw request bytes itself so names like Fücks survive.
- Toolchain: `brew` openjdk@17, gradle, casks android-platform-tools and android-commandlinetools; SDK at `$(brew --prefix)/share/android-commandlinetools`. Gradle wrapper 8.11.1, AGP 8.7.3, Kotlin 2.0.21. `tools/android.ts` sets `JAVA_HOME` and `ANDROID_HOME` itself.
- The tablet gets a new address on every network; the host rescans the QR code there.
- adb authorisation on the tablet expires after 7 days without a connection (developer option "Disable adb authorisation timeout" is off).
- `adb shell am start` takes the screen away from whoever is using the tablet. Never run it, a force-stop or a deploy during a show.

## Open

See `ISA.md` "Not yet specified" and `~/.myos/MYOS/USER/PROJECTS/comedy-timer.md`.
