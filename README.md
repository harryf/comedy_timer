# Stage Timer

A stage clock for IN YOUR FACE Comedy shows. An Android tablet across the room shows the comedian how long they have been on; the host runs it from a phone browser. No internet is needed during a show.

## How it works

- The tablet app (`android/`) is a thin Kotlin shell: full screen, screen always on, a small web server on port 8080. It stores one JSON document (the show state) and serves the web app.
- The display (`src/display.ts`) and the host page (`src/host.ts`) are TypeScript. All timer logic is in `src/core/` and is covered by `bun test`.
- The content pack (`tools/pack.ts`) copies comedians (name, Instagram handle, photo), show names and upcoming events out of the site repo and ships inside the APK.

## Commands

| Command | Does |
|---|---|
| `bun test` | Logic tests |
| `bun run pack` | Rebuild the content pack from the site repo (`$IYF_SITE`, default `~/Code/personal/inyourfacecomedy`) |
| `bun run build` | Bundle the web app into the Android assets |
| `bun run dev` | A stand-in for the tablet on the Mac: `http://127.0.0.1:8080/display.html` and `/host.html#k=dev` |
| `bun run apk` | Pack, build, and make the debug APK |
| `bun run deploy` | The above, then install and launch on the tablet over USB |
| `bun tools/android.ts forward` | Reach the tablet's server at `http://127.0.0.1:18080` over the USB cable |

The app ships with a content pack, and refreshes it from the website by itself when the tablet is online (five seconds after start, then every six hours). The host can force it: Setup tab, "Update from the website". The logo screen shows the app version and when the content was last refreshed.

## One-time setup

Mac: `brew install openjdk@17 gradle` and `brew install --cask android-platform-tools android-commandlinetools`, then `sdkmanager "platforms;android-35" "build-tools;35.0.0"`.

Tablet: Settings, About tablet, Software information, tap Build number seven times. Then Settings, Developer options, USB debugging on, and accept the prompt from this Mac.

## On the night

1. Join the tablet to the venue WiFi (or the host's phone hotspot) and open Stage Timer.
2. Tap the tablet screen: it shows its address and a QR code. Scan it with the host phone on the same network. The phone stays paired.
3. Setup tab: paste the Lineup Maker link, check the times.
4. Live tab: the big button is START, then END SET, then START. Screen buttons switch to pre-show, break and end. Every big action has a ten second Undo.

With no lineup loaded the Live tab is a plain timer: pick the minutes, START, STOP.

## The clock

Counts up. Yellow digits and one screen flash when one minute is left. At the limit the screen pulses red and keeps counting, with the overrun shown top right.
