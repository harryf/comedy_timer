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

1. Join the tablet to the venue WiFi (or the host's phone hotspot) and open Stage Timer. It opens by itself when the tablet starts; otherwise it is in the app list (swipe up on the home screen).
2. Hold the gear in the bottom left corner of the tablet for a second. The drawer that opens has the same controls as the phone, and under "Phone remote" the tablet's address and a QR code. Scan it with the host phone on the same network. The phone stays paired. A second phone pairs the same way, or from the first phone: Setup, "Add a phone" shows a QR code and a link to send by WhatsApp. That link works on the venue WiFi for 12 hours, gives the same controls, and can be stopped there. A link copied from the browser's address bar carries no key and opens a page that says "not paired". The number next to the green dot is how many remotes are open right now.
3. Setup tab: paste the Lineup Maker link, check the times. A link made with set times brings the minutes for every act; without them each act gets the default for a spot or a headliner. A comedian the tablet does not know yet is looked up on the website (name, Instagram, photo) when the tablet is online. With a host in the lineup, the host's spots are rows in the running order: one opens each half (minutes from the link, else the Host spot default). START runs them like a set, and while the host is on the big button already offers the next act. Between acts the host card is a plain count. A set of 20 minutes or more turns yellow with five minutes left, a shorter one in the last minute. An act added while the show runs goes into the half now running, before its last act.
4. Live tab: one big button runs the whole night. It is START, then END SET, then START; END SET on the last act before the interval brings up the break cards by itself, END SET on the last act of the show brings up the end card, and then the button rests until Reset show. Screen buttons switch to pre-show, break and end. Every big action has a ten second Undo.

With no lineup loaded the Live tab is a plain timer: pick the minutes, START, STOP.

## From the laptop

With the cable in once: `bun run remote pair`. It saves the address and key of the tablet in `.timer-remote.json` (private, not committed). Then, on the same WiFi as the tablet, no cable needed:

- `bun run remote open [brave|chrome|safari|firefox]`: the phone controls in a browser on this Mac, already paired. Each browser keeps its own pairing: a page that says "not paired" was opened in another browser, so run open again naming that browser. In a window 1100 px wide or more the page lays out for a laptop: the big button and the screen buttons on the left, the lineup on the right, and every row has its own minutes, earlier, later, headliner, edit and remove.
- `bun run remote status`, `start [act]`, `end`, `add 30`, `add -1:00`, `next <act>`, `minutes <act> <n>`, `screen break`, `lineup <link>`, `undo`. An act is a name, @handle, position or id.
- New venue, new address: `bun run remote ip` (cable in) or `bun run remote ip <address>`.
- WiFi gone but cable in: add `--usb` to any command.

## Without a phone

Everything the phone does is in the tablet's drawer (hold the gear): paste a Lineup Maker link, or pick the show and host under Setup and add acts one by one. Switch on "Touch control on this tablet" and a tap on the screen brings up START, END SET and the screen buttons for a few seconds. It is off by default so that a guest's tap changes nothing.

## What the room sees

| Screen | Slides |
|---|---|
| Pre-show | The show's flyer with title, tagline, start time and a QR code to /follow/; then the host. No act is named before they have been on. |
| Break | The flyer with BREAK across it; then one slide per act of the first half (photo, name, Instagram handle, QR code to their profile); then the host. |
| End | Thank you; one slide per act of the second half, or every act when the show ran straight through; the host; the calendar; the next three shows, each with flyer and a "Find out more" QR code. |

Slides change by themselves every 12 to 15 seconds. Swipe to move, tap to hold a slide for 30 seconds (tap again to let go).

## The clock

Counts up. Yellow digits and one screen flash when one minute is left. At the limit the screen pulses red and keeps counting, with the overrun shown top right.
