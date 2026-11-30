# Stage Timer (comedy_timer)

Stage clock for IN YOUR FACE Comedy shows. A Samsung Galaxy Tab A11+ (SM-X230, WiFi only, Android 16, 1920x1200, CSS viewport 1280x800) hangs opposite the stage and shows the comedian their time; the host drives it from a phone browser. `README.md` has the user view, `ISA.md` the claims and evidence.

## Shape

- `android/`: thin Kotlin shell, package `ch.inyourfacecomedy.timer`. `TimerServer.kt` (NanoHTTPD on port 8080) is a dumb store: one JSON state document plus a version, saved to `filesDir/state.json`, and the static web app from `assets/www`. It also mirrors files from inyourfacecomedy.ch into `filesDir/pack` on request (`POST /api/mirror`, `POST /api/pack`); files there win over the pack in the APK, and a newer APK install clears them. `MainActivity.kt` is a full screen WebView on `http://127.0.0.1:8080/display.html`, screen always on, full brightness, plus the keep-alive thread. `NetLog.kt` keeps a network log in memory (`GET /api/net`). No timer logic lives in Kotlin.
- `src/core/state.ts`: the whole show as one `State`, changed only through `reduce(state, action, now)`. A clock is `startedAt` plus `limitSec`; nothing ticks. `clock()` gives phase `ok`, `warn`, `over` and the one flash window. `hostTimer()` gives the host a target clock on the `link` screen only when they open a half: the card was put up with the Host button (`state.hostOpening`, false when the card follows a set), the next act is the first of its half, nobody in that half is done, and the link gave that half's `@` minutes. Otherwise the host card is the plain count.
- `src/core/slides.ts`: what the room-facing screens show, one slide at a time (`slidesFor`). Pre-show: flyer, then host. Break: flyer with BREAK, the first half's acts, host. End: thank you, the second half's acts (every act when the lineup has no interval), host, calendar, next three shows. Halves come from the lineup (`slot.half`), not from which sets were timed; only a lineup without an interval falls back to `done` and `seenAtBreak`. Rule from Harry: an act is never named before their half is over.
- `src/core/lineup.ts`: parses a Lineup Maker 2000 link (`show`, `host`, `first`, `second`, `lineup`, `headliner`) against the content pack. An act outside the catalog rides as `guest:Their Name` and keeps that name. Set times are optional and ride on the name: `first=woocash:7,guest:Bob Smith:5` (the minutes are the number after the last colon); an act without one takes the default for its role. `open=12,10` is the host spot that opens half 1 and half 2: it lands in `state.hostSpots`. `shape=double` with no host and one act each in `first` (Y) and `second` (X) loads four slots: X opens (first number of `open`), Y long set, interval, Y opens (second number), X long set; the same person is then in two slots, so always go by slot id, never by slug. The maker's other timing params (`start`, `end`, `brk`, `gap`, `pin`, `want1`, `want2`, `times`) are not read.
- `src/sync.ts`: long polls `GET /api/state?wait=<v>`, writes with `POST /api/state?v=<v>` (compare and swap, header `X-Timer-Key`). The reducer runs in the host page; the tablet only stores.
- `src/display.ts` + `web/display.css`: the tablet screen (set, link (host name and clock only: the next act is never shown, the host announces them), slides for start, break and end, idle). The slide show position is local to the display: it rotates by itself, a swipe moves it, a tap holds it 30 s. A gear (hold one second) opens the settings drawer, which embeds the host page in an iframe and has the phone remote QR code. With `state.localControl` on, a tap shows a strip with start, end set and the screen buttons; it is off by default because the audience can reach the tablet.
- `src/host.ts` + `web/host.css`: the phone page (Live and Setup tabs, slot sheet, undo; Setup, Reset show starts the show over with the same lineup, two taps). It is also what the tablet's drawer shows, so there is one set of controls. Setup has the touch control switch and a connection readout.
- `src/refresh.ts`: content refresh from the website (`/comedians.json`, `/events.json`, changed photos). `planPack()` and `applyPhotos()` are pure and tested; the display runs a refresh 5 s after start and every six hours, the host page has a button under Setup.
- `tools/pack.ts`: content pack from the site repo, read only (`$IYF_SITE`, default `~/Code/personal/inyourfacecomedy`): comedians, 480 px photos, shows (name, hosts, tagline, flyer, page address), events. The flyer is the post's `thumbnail` (square or portrait), else its wide image. The refresh takes flyers and page addresses from `events.json` and taglines from `comedians.json` (field added to the site 2026-11-18). Output `pack/` is generated and gitignored, as is `android/app/src/main/assets/www/`.
- `brand/`: the three source logos (EPS, PNG, spinning GIF); `tools/build.ts` copies the PNG and GIF into the web app.
- `tools/remote.ts` + `src/core/remote.ts`: laptop remote (`bun run remote <cmd>`). `pair` reads address and key over adb (the forward arrives as 127.0.0.1, so `/api/info` answers) into `.timer-remote.json` (mode 600, gitignored); every other command talks to the tablet over WiFi (or `--usb`) with the same read, `reduce`, compare and swap write as the host page. `status` prints the show, `open` opens the host page in the Mac browser, `undo` restores the state before its last write. Commands map to actions in `commandFor()`, tested.
- `tools/dev.ts`: bun stand-in for the Kotlin server with the same API (key `dev`).

## Commands

`bun test`, `bun run pack`, `bun run build`, `bun run dev [port]`, `bun run apk`, `bun run deploy` (pack, build, gradle, `adb install -r`, launch), `bun tools/android.ts forward` (tablet port 8080 on Mac port 18080 over USB).

## Rules for changes

- Logic changes go in `src/core/` with a test first. Kotlin stays a store and a mirror; if a feature seems to need Kotlin logic, look for a way to do it in the pages.
- The version lives in `package.json` only. Gradle reads it, and `tools/build.ts` writes `version.json` (version, commit, build time) for the logo screen and the Setup tab. Bump it for every deploy Harry will see.
- `State` is persisted on the tablet. Every read goes through `normalize()` in `state.ts`, which fills fields an older version did not save. A new field needs a default there and a test.
- The display must render with no network. The only outside addresses in the built `www` are QR targets (calendar, /follow/, show pages, Instagram profiles) and the site base that the refresh hands to the shell.
- The pairing key never goes in chat, logs or commits. It lives in the app's SharedPreferences and reaches a phone only through the QR code in the tablet's settings drawer (which closes after three minutes untouched), or to this Mac through `bun run remote pair` into the gitignored `.timer-remote.json`. Never print or cat that file. `/api/info` answers to the tablet itself only.
- The site repo is read only from here.
- Verify UI in a real browser against `bun run dev` (display in a 1280x800 frame, host in a 390 px frame), then on the tablet with `adb exec-out screencap -p`.

## Gotchas found

- The website is served by Netlify with no `Access-Control-Allow-Origin` header, so a page on the tablet cannot fetch it. That is why the shell does the fetching. Do not move the refresh into page `fetch()` calls.
- `/comedians.json` is a page in the site repo (`pages/comedians.json`, added 2026-11-17 for this app). Its `updated` field is the comedian's `last_modified_at`; the tablet fetches a photo again only when it changes.
- WiFi at ROBIN's ("Intern Smalls", 2026-11-17): the tablet stayed associated all night (`adb shell dumpsys wifi` shows no disconnect except a manual WiFi toggle at 21:02), yet other devices could not resolve its address until the tablet started a conversation itself. Cause not proven; the working guess is that the access point answers ARP from a table it learns from ARP traffic. `TimerApp.startKeepAlive()` in `MainActivity.kt` therefore sends, every 3 s on UDP 47474: a broadcast, a packet to the router, a packet to every device that talked to the tablet in the last six hours, and a packet to a random address on the subnet (which makes Android broadcast an ARP request carrying the tablet's address). Do not remove it. Evidence tools: `adb shell dumpsys wifi`, `adb shell ip neigh`, the host page's Setup, Connection, and UDP 47474 on the Mac.
- A `WifiManager.MulticastLock` releases itself when the object is garbage collected. v1.1.1 created it without keeping a reference and it was never held. It lives in a field of `TimerApp` now; check with `adb shell dumpsys wifi | grep -A3 "Multicast Locks held"`.
- The long poll is 8 s on purpose and `src/sync.ts` aborts a silent request after 12 s and reconnects on `visibilitychange`, `online` and `pageshow`. A websocket would add nothing to this.
- To stop the dev shell use `lsof -ti tcp:8099 -sTCP:LISTEN | xargs kill`. Without `-sTCP:LISTEN` the list includes Chrome's network process.
- `#root` has `touch-action: none`. Without it Android treats a finger drag as a page pan and fires `pointercancel`, and only a very fast flick gets through. Test swipes on the tablet slowly: `adb shell input swipe 1100 600 500 620 900`.
- Port 8080 on Harry's Mac belongs to another service: use a different port for `bun run dev` (8099 worked) and 18080 for the USB forward.
- NanoHTTPD's body parser assumes ASCII; the server reads the raw request bytes itself so names like Fücks survive.
- Toolchain: `brew` openjdk@17, gradle, casks android-platform-tools and android-commandlinetools; SDK at `$(brew --prefix)/share/android-commandlinetools`. Gradle wrapper 8.11.1, AGP 8.7.3, Kotlin 2.0.21. `tools/android.ts` sets `JAVA_HOME` and `ANDROID_HOME` itself.
- The tablet gets a new address on every network; the host rescans the QR code there.
- adb authorisation on the tablet expires after 7 days without a connection (developer option "Disable adb authorisation timeout" is off).
- Start with the tablet: `BootReceiver.kt` opens the app on BOOT_COMPLETED. Android blocks a background app from opening a screen unless it holds "Appear on top" (SYSTEM_ALERT_WINDOW); `bun run deploy` grants it with `adb shell appops set ch.inyourfacecomedy.timer SYSTEM_ALERT_WINDOW allow`. Not yet proven by a real restart (ISA C44).
- An adb install puts no icon on the home screen: the app is in the app list (swipe up), from where it can be added to Home.
- `adb shell am start` takes the screen away from whoever is using the tablet. Never run it, a force-stop or a deploy during a show.

## Open

See `ISA.md` "Not yet specified" and `~/.myos/MYOS/USER/PROJECTS/comedy-timer.md`.
