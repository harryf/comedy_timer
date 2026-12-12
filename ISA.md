---
phase: climbing
progress: 91/98
iteration: 5
task: stage timer tablet app with host remote
slug: comedy-timer
project: comedy_timer
started: 2026-11-17T17:45:00+01:00
updated: 2026-12-12T14:06:00+01:00
---

## Problem

Comedians at IN YOUR FACE shows cannot see how long they have been on stage. Set lengths differ per act (experience, place in the lineup), so the host signals by hand while running the room. Harry bought a Samsung Galaxy Tab A11+ to mount across the room, about 6 m from the stage, and it has no software for the job.

## Vision

The tablet hangs opposite the stage. A comedian walks up, the host taps one big button on a phone, and digits as tall as the screen start counting up from 0:00 next to the act's name, Instagram handle and set length. One minute before the end the screen flashes once; at the limit it pulses red and keeps counting. The host taps once more and the tablet shows the host card with the next act. Before the show, in the break and at the end, the same tablet sells the night: show name, logo, lineup with handles and photos, upcoming shows, a QR code to the website. No internet is needed at any point.

## Out of Scope

A published app in the Play Store. Any change to the IYF website repo (a public `comedians.json` for over-the-air content updates is a later step and needs Harry's word). A locked kiosk launcher. Audio signals. Recording set lengths for later. Multiple tablets in one room.

## Principles

- The tablet is the single source of truth: one state document, every phone reads and writes that.
- A clock is a start time plus a limit, never a ticking counter, so no message can make it drift.
- The host is under pressure: the live view is one large button that always does the next obvious thing, and every destructive tap can be undone.
- Everything shown in a show is on the tablet before the show.

## Constraints

- Native shell is thin Kotlin (approved 2026-11-17); all logic and both screens are TypeScript and HTML, built with bun.
- No external network request is needed during a show. Fonts, logos, photos, the QR code generator and the comedian catalog ship inside the APK.
- Design follows the IYF design system tokens (colours, Anton, Inter, Permanent Marker).
- The site repo is read only for this project.
- No em dashes anywhere. No hardcoded home paths.

## Goal

"this tablet would be mounted opposite the comedian across the room (e.g. ~ 6 meters away) and show them how much time they have used (so it counts up from zero)", driven by "a web app served over HTTP to allow the host of the show to do things like load the lineup, configure the default time of a comedians set, overide time values in the lineup, reset the clock for the next comedian, set the screen for the beginning, middle (break) or end of the show". Done means: an Android app on the Tab A11+ shows the display, serves the host page over WiFi, and a full show (lineup load, start, one minute flash, red overtime, host link, break, end, basic timer) runs from a phone with no internet.

Second goal, 2026-11-18, Harry after the first show: "it was still loosing connectivity - the wifi connection got put on standby I think - what if we have some kind of websocket or similar between the app on the tablet and the web app on the phone to keep the wifi connection alive? Then another thing would be making it possible to use the app _without_ the phone e.g. the gear icon for settings (the "Host Remote" can be accessed from here as well as loading the lineup and configuring it) and perhaps some kind of "local control" mode which, which enabled, allows the timer etc to be started from the tablet (this is on by default - we don't want the audience messing with it). Then for the "Pre-show" it could be great to show the flyer for the show, basic info like when it starts, the title (And perhaps tagline) for the show plus the inyourface logo and a QR code that takes people to https://inyourfacecomedy.ch/follow/ - in general we shouldn't reveal the names of the comedians _before_ the show begins - only right before the they go on stage (in case the host forgets the name). During a break (if there is one) we can alternate between the flyer (with text showing "break" on top of something) plus comedians seen in the first half - don't fade them out though ... something like "Who you saw" and show one comedian at a time with their face, name, instagram handle and a QR code to follow them on Instagram (takes people to their profile) - it should be possible to swipe between these screens and allow enough time for people to scan them. Same at the end of the show but here in addition to the calendar list of upcoming shows we show the next 3 shows as individual screens with the flyer and a QR code to to visit that page on https://inyourfacecomedy.ch (Find out more) and the comedians that appeared in the second half, one comedian per screen. There should be a Thank You. Also we should put the host with face, name, instagram (+ QR) in various places in the pre-show, break and after the show. Perhaps also if someone just taps the screen, it pauses for 30 seconds between rotation between screens."

Third goal, 2026-11-30, Harry's handoff: "Finish the set times feature in the Stage Timer. The code is already written and tested on a local branch. Your job is to check it, merge it, and get v1.4.0 onto the tablet." The Lineup Maker link now carries minutes on each name (`first=alejandra:7`), host spot minutes (`open=13,12`) and `shape=double`; the contract is the site repo's `docs/show-promo-links.md`, "Set times".

Fourth goal, 2026-12-12, Harry: "there may be a bug when multiple phones are connected to the app, that state is not correctly passed to each client - this has manifested in one person when they use the app, tapping the button flickers but does not do anything. The state needs to be consistent across all clients using the webapp. It might be useful to also include a display for how many clients are connected right now."

Fifth goal, 2026-12-12, Harry: "when connecting via the QR code no login or otherwise is needed and that the client control app has the ability to share a link [...] that contains a code that allows other clients to connect (then I can share that link via WhatsApp)", and "the app that lives at ~/Code/personal/crowd_camera should be able to read the current state of the show from the timer app, to find out which comedian is performing while it takes pictures [...] possibly even by discovery on the WIFI [...] the API should allow reading the state only", with "the most important part is keeping it fast and simple to use". Later the same day: "let's cancel the approach with ngrok", "forget about internet access", and "each client app should have the same functionality - the idea of a 'guest' is simply a 2nd more device connecting".

## Claims

- [x] C1: `start` on a lineup slot puts the display on the set screen with a clock starting at the given time and a limit equal to the slot's minutes.
- [x] C2: The clock phase is `ok` before limit minus 60 s, `warn` after it, `over` from the limit on, and the single flash window opens at limit minus 60 s and lasts under 2 s.
- [x] C3: A Lineup Maker link (`show`, `host`, `first`, `second`, `lineup`, `headliner`) parses into hosts and ordered slots, with role default times and the catalog's names, handles and photos.
- [x] C4: `endSet` marks the act done, shows the host card and points `next` at the following act.
- [x] C5: With no lineup, `start` runs a plain timer with the basic default time and `restart` puts it back to zero.
- [x] C6: Overriding a slot's minutes changes the slot and, when that act is on stage, the running limit.
- [x] C7: The content pack holds at least 70 comedians, each with a name and a photo file that exists, plus the show names and upcoming events.
- [x] C8: Set screen at 1280x800 shows logo, name, handle, set length and the clock (after: C1).
- [x] C9: Past the limit the set screen is red and the clock keeps counting (after: C8).
- [x] C10: The host card screen shows host name and handle, a running clock and the next act with its minutes.
- [x] C11: Start, break and end screens each show the show name, the logo, the lineup with handles and photos, a QR code and upcoming shows.
- [x] C12: The host page at 390 px runs a whole show from one large button (start, end set, start), with screen buttons for start, break and end.
- [x] C13: A tap on the host page changes the display within one second.
- [x] C14: `./gradlew assembleDebug` exits 0 and produces an APK.
- [x] C15: The app is installed on the Tab A11+ and the display renders there (after: C14).
- [x] C16: The tablet screen stays on while the app is in front (after: C15).
- [x] C17: The host page loads from another device over WiFi at the tablet's address (after: C15).
- [x] C18: State survives an app restart: a running clock is still running with the same start time (after: C15).
- [x] C19: A write without the pairing key is refused with 403.
- [x] C20: The lineup can be edited from the host page: rename, retime, add a walk-in, remove, reorder.
- [x] C21: Role default times (spot, headliner, basic timer) can be set from the host page.
- [x] C22: Restart and end set each offer an undo that restores the previous state.
- [x] C23: `https://inyourfacecomedy.ch/comedians.json` is live and lists every comedian (slug, name, instagram, photo, updated) and every bookable show.
- [x] C24: A content refresh takes names, handles, shows and dates from the site and fetches only photos that are new or changed; a failed photo is retried next time.
- [x] C25: The logo screen and the host Setup tab show the app version, commit, build time and content freshness.
- [x] A4: Anti: the mirror endpoint refuses a missing key, any host other than inyourfacecomedy.ch, and any path outside the pack folder.
- [ ] C28: After 30 minutes with no host connected, a phone on the same WiFi reaches the tablet on the first try.
- [x] C29: The tablet sends a keep-alive broadcast every few seconds while the app runs.
- [ ] C26: The refreshed app (v1.1.0) is installed on the tablet and its logo screen shows the version line (after: C25).
- [x] C27: A refresh run on the tablet itself reports the comedian count from the live site (after: C26).
- [x] C30: The tablet holds its WiFi multicast lock for as long as the app runs (`dumpsys wifi` lists it under "Multicast Locks held").
- [x] C31: The keep-alive makes the tablet send address lookups (ARP) every few seconds and a packet to every phone that has talked to it, so the network and the phones keep learning where the tablet is (`ip neigh` on the tablet shows the probe targets).
- [x] C32: An open host page exchanges traffic with the tablet at least every 8 s, gives up on a silent request after 12 s, and reconnects at once when the phone wakes or regains the network.
- [x] C33: The tablet keeps a network log (address, phones seen, keep-alive counts, network changes) that the host Setup tab shows.
- [x] C34: A gear on the tablet, held for about a second, opens a settings drawer with the host controls (lineup, times, live buttons) and the phone remote QR code; nothing in it needs a phone.
- [x] C35: Local control is off until switched on; when on, a tap on the tablet shows start, end set and screen buttons, and they change the state. When off, a tap never changes the show.
- [x] C36: A lineup can be built without a link: show and host picked from the roster get their slug, photo and handle.
- [x] C37: The pre-show slides never contain an act's name; they show the flyer, show title, tagline, start time, logo and a QR code to /follow/, and a host slide with face, name, handle and Instagram QR.
- [x] C38: Break slides: the flyer with BREAK on it, then one slide per act of the first half, timed or not ("Who you saw": face, name, handle, Instagram QR, full brightness), then the host.
- [x] C39: End slides: a thank you, one slide per act of the second half (all acts when the lineup has no interval), the host, the calendar list, and the next three shows one per slide with flyer and a "Find out more" QR code to the show page.
- [x] C40: Slides rotate by themselves, a swipe moves to the next or previous one, and a tap holds the current slide for 30 s.
- [x] C41: The content pack and the website refresh carry a flyer per show; the tagline comes from the site repo at build time.
- [x] C42: A state document saved by v1.1.1 still loads (missing fields get defaults).
- [x] C43: v1.2.0 is installed on the tablet, its saved state survives, and the new slides and the drawer render there (after: C34, C37).
- [ ] C44: After the tablet restarts, the app is on screen without anyone touching it. [DEFERRED-VERIFY: one restart of the tablet, then a screencap]
- [x] C45: A Lineup Maker link with minutes on the names loads each act with those minutes (guests included, `guest:007` stays a name); a name without minutes, a link without any, or `times=0` gives the role defaults as in v1.3.1.
- [x] C46: `open=13,12` lands in the state as the host spot minutes of half 1 and half 2; either side may be blank.
- [x] C47: `shape=double` with no host and one act each side loads four slots: X opens, Y long set, break, Y opens, X long set.
- [x] C48: When the host opens a half with the Host button and the link gave that spot a time, the tablet's host card shows the target, turns yellow in the last minute and red when over, and the phone page shows the same clock against its target (after: C46).
- [x] C49: A host card that follows a set never carries a target: not after END SET, and not when Host is tapped during a set or on a card that followed a set.
- [x] C50: A state document saved by v1.3.1 (no `hostSpots`, no `hostOpening`) still loads.
- [x] C51: "Apply to acts still to come" offers an Undo, and the laptop remote names the slot ids when a name is in the lineup twice.
- [x] C52: `bun test` passes on the merged `main` and a type check of `src/core` and `test` is clean.
- [x] C53: v1.4.0 is installed on the tablet and its saved state survives (after: C52).
- [x] C54: The host spot target survives an opener who is skipped by picking the next name.
- [x] C55: The phone's Host button shows the host spot minutes whenever a tap on it would start that target.
- [x] C56: An act added while the show runs goes into the half now running, before its closer (after a closer who is on or done); before the show an added act goes to the end.
- [x] C57: A set of 20 minutes or more turns yellow with five minutes left; a shorter set keeps the last minute.
- [x] C58: With no host in the lineup (double bill) the card between sets shows the show name, not "Your host: Host".
- [x] C59: Loading a link that names a comedian the tablet does not know (and who is not a guest) first fetches the roster and photos from the website; the act then carries name, Instagram handle and photo.
- [x] C60: On the phone, status and the START / END SET button stay on screen however far the lineup is scrolled.
- [x] C61: With a host in the lineup, host spots are rows in the running order (one opens each half, one closes the show), started and ended with the big button, with minutes that can be changed; the room slides do not list them as acts.
- [x] C62: The set length on the tablet's timer screen is larger than before (15.5vh digits, 8vh MIN) without making the clock smaller.
- [x] C63: The host card has no site address footer and looks like a comedian's card with "Your host" above the name.
- [x] C64: The one big button runs the whole night with START and END SET only: END SET on the last act of the first half brings up the break cards by itself, END SET on the last act of the show brings up the end card; after the end the button does nothing until Reset show. (refined 18:48: was BREAK and END SHOW as button presses)
- [x] C65: On the room slides (start, break, end) every picture moves a little: a slow zoom over 16 s, photos by 12% toward the face (upper middle), flyers by 5%; the text, stamp and QR code stay still.
- [x] C66: Two remotes that tap START at the same moment start one act; nobody is skipped or marked done. The tap that came second is dropped with a message when the stage changed under it, and made again when it is an edit by id (`stillMeant`). Probe: test/sync.test.ts, test/core.test.ts, two real Chrome tabs.
- [x] C67: A write whose answer got lost never wipes what another remote did meanwhile, and is never made twice: the page keeps the tablet's state and version together and draws a tap on top (`pending`). Probe: test/sync.test.ts.
- [x] C68: An older answer that arrives late never puts a page back; a tablet that started over with a lower version is still followed. Probe: test/sync.test.ts.
- [x] C69: A remote without a valid key does not flicker: the tap changes nothing on its screen, a message says "Not paired", and the banner says how to pair. A tap with no answer from the tablet is drawn once, taken back once and named. Probe: test/sync.test.ts, real Chrome.
- [x] C70: Undo is offered and works only while the show is still at the version the undone change made. Probe: test/sync.test.ts.
- [x] C71: Every remote shows how many remotes are open right now, next to the connection dot and under Setup, Connection; the tablet's own screen and drawer are not counted; a new remote shows on the others at once, one that left is gone within about 25 s. Probe: test/sync.test.ts, three real Chrome tabs.
- [x] C72: Setup, Connection lists the taps on this phone that did not go through, with the time and the reason, so the cause can be read off the phone after a show.
- [x] C73: Waking the phone asks the tablet again at once and no longer shows "No connection" for a moment.
- [x] C74: v1.6.0 is installed on the tablet, the saved state survives, and the tablet counts the remotes that ask.
- [x] C75: Two real phones both show "2 remotes" and follow each other's taps.
- [x] A9: Anti: the tablet shell stays a store: the count is a map of ids and times, no show logic moved into Kotlin.
- [x] C76: The state keeps a log of the night: one entry per set with who, start and end, for 36 hours, and no reset or new lineup empties it. Probe: `test/log.test.ts` (6 tests).
- [x] C77: `docs/api.md` tells another app how to find the tablet, what to call and which fields it may rely on. Probe: Read.
- [x] C78: A paired phone gets a pass from the tablet that writes like the key, stays the same for the night, stops after 12 hours and can be withdrawn. Probe: `test/pass.test.ts` against the dev shell.
- [x] C79: Setup, "Add a phone" shows the pass as QR code, WhatsApp link and copy field; a page opened from it runs the show; after "Stop this link" that page says it is not paired. Probe: real Chrome, two origins against the dev shell.
- [x] C80: v1.7.0 is on the tablet, the saved state survives (an old state reads with an empty log), and the tablet's own server follows the pass rules. Probe: dumpsys, state before and after, the pass calls over the USB forward with the key never printed.
- [ ] C81: The tablet can be found on the WiFi as `_stagetimer._tcp` (after: C80). Probe: `dns-sd -B _stagetimer._tcp` on the Mac, same WiFi.
- [ ] C82: Harry adds a second real phone from his own phone, by QR code and by WhatsApp (after: C80). Probe: his word.
- [x] C83: The phone page carries the iPhone home screen tags (web app capable, title, black status bar) and a 180 px icon, and no manifest. Probe: real Chrome reads the tags; `/touch-icon.png` answers 200 image/png.
- [x] C84: Setup, "On this phone's home screen" puts the key in the address only while its three steps show; Done or leaving Setup takes it out again; a page opened from that address with empty storage is paired. Probe: real Chrome against the dev shell.
- [x] C85: On Harry's iPhone the icon opens Stage Timer with no browser bar, paired, with the logo as icon. Probe: his word.
- [x] C86: The Setup button names the icon after the day ("ST 12.12" on 12 December). Probe: `test/key.test.ts`; real Chrome reads the title tag after the tap.
- [ ] C87: The iPhone offers "ST" plus the day as the icon's name. Probe: Harry's word.
- [x] A10: Anti: the owner key never leaves through "Add a phone" (the link carries the pass only), and the tablet is not reachable from the internet. Probe: link shape read in Chrome; no tunnel code in the repo.
- [x] A7: Anti: nothing is pushed, deployed, force-stopped or started on the tablet without Harry's word, and never during a show.
- [x] A8: Anti: the pairing key appears in no output, log or commit of this work.
- [x] A5: Anti: the pairing QR code is on screen only inside the settings drawer, which closes by itself after three minutes untouched.
- [x] A6: Anti: nothing new makes the set clock smaller or adds a moving element to the set screen.
- [x] Antecedent: every QR slide stays at least 12 s and the code is at least a quarter of the screen height, so a phone at the bar can scan it.
- [x] Antecedent: on the set screen the clock digits are at least half the screen height, so they read from 6 m on an 11 inch panel.
- [x] A1: Anti: the built `www` folder references no external URL for anything it needs to render (QR targets and the site base for the refresh are the only outside addresses).
- [x] A2: Anti: the site repo has no change from this work.
- [x] A3: Anti: no screen shown to the room exposes the host pairing key unless someone opens the tablet's settings (was: taps the tablet; see A5).

## Not yet specified

- Whether venue WiFi at ROBIN's and OTRO lets a phone reach the tablet (client isolation). Fallback is the host's phone hotspot.
- Whether this Tab A11+ can open its own hotspot: it is the WiFi only SM-X230, yet dumpsys wifi shows a saved access point name, so it may. Untested.
- System bars: one capture 3 s after switching back from Settings showed the status bar and taskbar over the app; the first launch showed none. Recheck once the tablet is left alone; if they stay, re-hide on inset changes.
- Mounting, power and brightness in the real room.

## Test Strategy

| isc | type | check | threshold | tool |
|---|---|---|---|---|
| C1 to C6, C22 | bun-test | `bun test` | 0 fail | bash |
| C7 | bash | count comedians in pack.json, stat photos | at least 70, 0 missing | bash |
| C8 to C12, C20, C21, Antecedent, A3 | screenshot | real browser and tablet screencap, read | visible as claimed | Claude-in-Chrome, adb |
| C13 | screenshot | host tap then display read | under 1 s | browser |
| C14 | bash | gradle exit code, APK exists | exit 0 | bash |
| C15, C16, C18 | bash | adb install, screencap, dumpsys power, state read | as claimed | adb |
| C17, C19 | curl | `curl -i` to the tablet address | 200, 403 | curl |
| A1 | rg | external URLs in `www` | only the two named | rg |
| A2 | bash | `git status --porcelain` in the site repo, before and after | same | bash |

## Decisions

- 2026-12-12 A tap that lost the race is not blindly made again. Steps of the show are dropped unless the stage is as the tapper saw it; edits by id are made again. Undo is tied to the version it would undo. Presence is counted by an id each remote sends with its poll, kept 15 s; no heartbeat goes through the state document.
- 2026-12-12 No independent second look was run on this change: local commit only, nothing on the tablet, 91 tests and a browser pass. Offer one before the deploy.

- 2026-11-17 Harry: lineup comes from a Lineup Maker link; host card with a clock between acts; venue WiFi first, host hotspot as fallback; thin Kotlin shell approved.
- 2026-11-17 Shell is a dumb store: `GET /api/state` (long poll), `POST /api/state` (compare and swap on a version, key in a header), static files. The reducer runs in the host page. This keeps Kotlin near 250 lines and lets a bun dev server stand in for the tablet.
- 2026-11-17 Content is baked into the APK from the local site repo by `tools/pack.ts`. Upcoming events also refresh from the live `events.json` when the tablet happens to be online.
- 2026-11-17 QR target: `https://inyourfacecomedy.ch/calendar/?utm_source=qr&utm_medium=referral&utm_campaign=stage-timer` (source `qr` is the site's own vocabulary for venue codes).
- 2026-11-17 refined: lineup cards are stacked (photo, name, handle) in 3 or 4 columns; a side by side card cut the names and a 5 column grid cut the handles.
- 2026-11-17 No second look by Max: local build, nothing published, no auth beyond a pairing key on a LAN.
- 2026-11-17 Blocked: `adb devices` lists nothing although macOS sees SAMSUNG_Android on USB. USB debugging is off on the tablet; C15 to C19 wait on Harry.
- 2026-11-17 18:42 Harry turned USB debugging on; deployed to SM-X230 (Android 16, 1920x1200). Private repo github.com/harryf/comedy_timer on his word.
- 2026-11-17 USB forward moved to Mac port 18080: 8080 on the Mac belongs to another service (it answered 401).
- 2026-11-17 19:52 Harry: "This was amazing! It already works." First real use the same night at Jokes, Jokes, Jokes. Minor improvements to follow in a later session.
- 2026-11-17 20:06 Harry: "add the comedians.json to the site so the tablet can refresh. Then install the app again on the tablet" and "I want the current version visible on the homescreen of the tablet". Read as the app's logo screen.
- 2026-11-17 refined: the earlier events refresh from the display page never worked on the tablet: the site (Netlify) sends no cross-origin header. The shell now mirrors site files; the pages plan and write the pack. No `_headers` change to the site: the site change stays one new page.
- 2026-11-17 The site health check had one failure before and after the new page ("jokesjokesjokes: emits Event JSON-LD", tonight's show had started). Not caused by this work, left alone.
- 2026-11-17 20:15 Install not possible: the tablet is at the show, not on USB and not on the Mac's network. C26 and C27 wait for it.
- 2026-11-17 20:15 Deployed v1.1.0 once the tablet was back on USB with debugging on (it had come up as file transfer only). C26 stays open on one point: the tablet was on the pre-show screen for the running show, so the version line on the logo screen was not looked at there; I did not switch the screen.
- 2026-11-17 20:17 Harry could not reach the tablet over WiFi. Reproduced from the Mac (ARP incomplete) while USB answered 200; it recovered when the tablet sent traffic. Cause is a guess: the network forgets an idle tablet. 20:20 Harry: "add the keep-alive fix and deploy - right now it's unusable". Shipped v1.1.1 mid-show on that word.
- 2026-11-17 Not built: start on boot and kiosk launcher (Android blocks background activity starts; making the app a Home launcher is a choice for Harry).
- 2026-11-18 Evidence from the tablet (`dumpsys wifi`, read only) on the 17 Nov dropouts: the tablet stayed associated with "Intern Smalls" the whole show; the only disconnect (21:02:03, reason 3, locally generated) was someone switching WiFi off and on from the quick settings. So the tablet was unreachable while connected, as measured at 20:17. Found: the v1.1.1 multicast lock was never held (the lock object was not kept, so it was released when collected). Still a guess: the access point answers address lookups from a table it learns from ARP, and UDP keep-alives do not feed it. v1.2.0 makes the tablet send ARP itself and talk to each phone. A websocket would add nothing the long poll does not already do; the poll gets shorter and gains timeouts instead.
- 2026-11-18 Read "this is on by default" as: local control is OFF by default (the reason given is the audience). The gear needs a one second hold. No PIN.
- 2026-11-18 "Flyer" is the show's square or portrait image (`thumbnail` in the post), else its wide image. Acts "seen since the break" are tracked by remembering who was done when the break screen came up, not by the lineup's halves, so a show without an interval in its link still works.
- 2026-11-18 The tablet's settings drawer embeds the host page instead of a second setup UI: one set of controls to keep right.

- 2026-11-30 Set times (v1.4.0): branch `lineup-set-times` read, merged into main by fast forward (154f369, dee365d), fixes in 411bfd6. No second look by Max: local merge, nothing pushed or installed, and this session is itself the second look at another session's branch.
- 2026-11-30 Fixed now: the Host button started the second half's target when tapped after (or during) the last set of the first half. It is an opening spot only from pre-show, break, end or idle. Cost, accepted: a show that never uses the Break screen gets no target for the second host spot.
- 2026-11-30 Fixed now: "Apply to acts still to come" wipes link minutes, so it has an Undo. The remote already refused a name that is in the lineup twice; its answer now names the slot ids.
- 2026-11-30 Left as is, for Harry to overrule: the host target runs only when Host is tapped (the tablet cannot know when the host walks on; pre-show straight to START gives no host clock); host spot minutes cannot be edited or seen on the host page before the card is up (the link is the source, loading it again starts the show over); `omar:-3` loads as an unknown name and is reported as such (the site never writes it).
- 2026-11-30 17:33 Harry on the four shapes report: "you're a little bit over thinking this but let's implement what changes make sense right now ... iteration based on doing shows itself". Built the five small ones (C54 to C58, v1.4.1). Not built, waiting for show feedback: a host step on the big button, a show clock from `start`, `end`, `brk`, slides that leave out acts who never went on (his 18 Nov rule stands), the double bill break slides.
- 2026-11-30 17:54 Harry, five asks after Saturday's show: fetch an unknown comedian's picture and handle from the site; START and END always visible ("if the Start / Stop button needs a little less vertical space ... that's fine"); "the host sets should also be subject to stop and start at the beginning, middle and end of the show so they appear as times in the lineup"; the total time text bigger; no "inyourfacecomedy.ch" on the host card, which "can generally look like those for the other comedians but just with YOUR HOST visible".
- 2026-11-30 Host spots became slots with role `host` (v1.5.0). That replaces the Host button target of v1.4.0 and v1.4.1 (`hostSpots`, `hostOpening`, `hostTimer`): C46, C48, C49, C54 and C55 described that mechanism and are superseded by C61. My reads, for Harry to overrule: the closing spot gets 2 minutes (the link carries none); a link without `open=` gets host spots of the new "Host spot" default, 10 minutes; while the host is on, the big button is START for the next act (one tap, no END SET in between).
- 2026-11-30 18:31 Harry: "This is looking good! Now also if we also have the interval and end of the show 'wired' to the start / stop button in the sequence of the lineup ... it's one button that needs to be pressed at any time and it's super simple to use". Built as `bigStep()` (v1.5.1). My read: after END SHOW the button rests (a stray press would otherwise start a plain timer over the thank you screen). The screen buttons stay for going off script.
- 2026-11-30 18:48 Harry on v1.5.1: "Ah no not quite right - when the last comedian in the first half ends (i.e. the user hits end set) it should show the 'Break' cards. Then at the end of the show it should show the 'End' card ... automatically after the last comedian in each half - when their set finishes". Built as `afterEnd()` (v1.5.2). With the end card coming after the last comedian, the "Host closes" row of v1.5.0 has no place in the sequence and is gone (my read; the goodbye is untimed, over the end card). BREAK and END SHOW stay on the button only as a fallback: a set ended with a screen button, or an act left in the list who never went on.
- 2026-12-12: No internet route. ngrok was weighed (free plan 20,000 requests a month against about 4,000 per show at the 8 s poll) and Harry dropped it. The tablet stays WiFi only.
- 2026-12-12: A further phone gets a pass, not the owner key, so a link in a WhatsApp chat stops working after 12 hours. One pass at a time, the same for everyone that night: asking again never cuts off a phone already in. A phone with the pass can do everything, on Harry's word.
- 2026-12-12: The pass check lives in Kotlin (it is the store's lock, not show logic); the dev shell carries the same rules and the test. No second look was run on this auth change: the Kotlin side is probed on the tablet at deploy (C80) instead.
- 2026-12-12: Comedy Cam reads `/api/state` as it is, with a log in the state, not a new endpoint: no Kotlin, and the camera can catch up after the show if the WiFi dropped.

## Verification

- C1 to C6, C22: `bun test`, 20 pass, 0 fail (test/core.test.ts). C22 also in Chrome: restart then Undo put startedAt back; end set then Undo put the set screen and its start time back.
- C7: pack.json holds 77 comedians, 0 missing photo files, 14 shows, 65 events.
- C8, Antecedent: Chrome, display in a 1280x800 frame: logo, ADONIS, @adoniscomedy_, 5 MIN, clock 0:02; digit ink about 72% of the screen height (four digits), about 67% at 11:25 (five digits, stretched 1.22).
- C9: at 11:25 on a 5 min set the body colour alternated rgb(110,15,15) and rgb(229,57,53), clock went 11:24 to 11:25, "+6:25 OVER" shown. C2 on screen: flash overlay on at 4:00, off by 4:03, digits yellow.
- C10: host card showed YOUR HOST, HARRY FÜCKS, @harryf.cks, clock 0:03, NEXT AHMET BILGE @ahmetbilgecomedy 5 MIN.
- C11: start, break and end screens read in Chrome: COMEDY BREW, logo, QR, lineup with photos and handles (9 and 12 people, no handle cut), Coming up list with six events; break dims the two acts already done.
- C12, C20, C21: host page in a 390 px frame: no sideways scroll, big button 248 px tall, smallest button 44 px; start, end set, time 10 then 11, move later, spot default 5 to 6, plain timer 7 min all written to the state.
- C13: display showed the set screen 22 ms after the START tap.
- C14: `./gradlew assembleDebug` exit 0, app-debug.apk 11.4 MB with www inside.
- C19 (dev shell only, so still open): POST without the key gave 403. The Kotlin path has not run yet.
- A1: URLs in the built www: the QR target, events.json, the SVG namespace. Nothing else.
- A2: `git status --porcelain` hash of the site repo is the same before and after.
- A3: connect panel hidden on idle until the display was tapped.
- C15: `adb install` Success on SM-X230; screencap read: idle screen with logo full screen, then set screen ADONIS, @adoniscomedy_, 5 MIN, clock 0:17 in the tablet WebView.
- C16: dumpsys power shows SCREEN_BRIGHT_WAKE_LOCK held for ch.inyourfacecomedy.timer and mHoldScreenWindow is MainActivity while it is in front. Caveat: the tablet also has "stay awake while charging" on, so no timed test past the 30 s timeout on battery was run.
- C18: state before and after `am force-stop` plus relaunch: v 2, screen set, startedAt 1794937417928 both times.
- C19: on the tablet over USB forward: POST with no key 403, wrong key 403, right key 200.
- C17: from the Mac over WiFi (network Intern Smalls), `curl -i http://<tablet address>:8080/` gave 200 text/html, /api/state 200 in 34 ms, /api/info 403 from outside.
- C23: `curl` of the live URL: 200, 77 comedians, 14 shows; site commit 8dd78c0f on master.
- C24: `bun test` (test/refresh.test.ts, 4 tests); in Chrome against the dev shell: first refresh "77 comedians, 14 shows, 65 dates. No photo changes."; after staling one stamp and removing one comedian: "2 new photos", the photo file served 200 image/jpeg 144 KB.
- C25: Chrome, logo screen read: "v1.1.0 (652be6d+), built 17 Nov, 20:10 · 77 comedians, refreshed 17 Nov, 20:11"; same line in the Setup tab.
- A4: dev shell: no key 403; example.com item and "../escape.json" item both ok:false. The Kotlin checks are the same rules but have not run on the tablet yet (covered by C27).
- C26 (part): `adb install` Success; `dumpsys package` versionName=1.1.0; the tablet serves version.json 1.1.0 (bfd0228). State kept across the install: v 81, pre-show screen, host Woocash. Screencap read: app in front, full screen, no system bars. Version line on the logo screen not yet seen on the tablet.
- C27: 11 s after the install the tablet's pack.json carried refreshed 2026-11-17T19:15:18Z with 77 comedians, 14 shows, 65 events, and the tablet served its mirrored site-comedians.json (200, 21 KB): the Kotlin fetch ran against the live site. Mirror without the key on the tablet: 403.
- C29: v1.1.1 (8a527af) on the tablet; a UDP listener on the Mac heard "stage-timer" from the tablet's address twice in 10 s. State before and after the install: v 81, pre-show, 8 acts.
- C28 open: needs a cold connect after a long idle; not possible mid-show.
- v1.2.0 (commit 46ebc78), 2026-11-18. `bun test`: 33 pass, 0 fail (test/slides.test.ts covers C35 default, C37 to C39, C42; test/refresh.test.ts covers C41). APK builds (`bun tools/android.ts apk` exit 0, version.json 1.2.0 46ebc78).
- C34, A5: Chrome, display in a 1280x800 frame against the dev shell: a short press on the gear gave the toast "Hold the gear for a second to open settings" and no drawer; a 1.3 s hold opened the drawer with the host page inside (START, screen buttons, lineup) and a "Phone remote" tab with QR code and address. Left untouched, the drawer closed by itself after 180 s and its iframe was gone. No other screen draws the pairing code.
- C35: Chrome: with touch control off a tap changed nothing (state version 0 before and after, strip hidden). Switched on in the drawer, a tap showed START (Andy Cameron, 15 min), Pre-show, Break, End, Host; START put the tablet on the set screen (state: screen set, on stage s5), the strip then offered END SET, Restart and Undo and hid itself within 8 s.
- C36: Chrome, host page in a 390 px frame: show "comedy brew" and host "adonis" typed and saved gave show slug comedybrew and host Adonis with slug and photo; picking Woocash next brought his own handle. No sideways scroll (375 of 390).
- C37: Chrome: pre-show showed the Jokes, Jokes, Jokes flyer, title, tagline and "Follow us" QR; 10 s later the host slide (WOOCASH, @woocash.comedy, Instagram QR). No start time line on the day checked: the show had no date that day (start time itself is in the test).
- C38: Chrome: break showed the flyer with a red BREAK stamp and a running break clock, then "Who you saw" ADONIS with photo, handle and QR at full brightness.
- C39: Chrome: end showed THANK YOU on the flyer, then Alex Blue, Amanda Palmer (the two acts after the break), the host, the calendar with six dates, then Jackpot Comedy, Promessi Spassi and Comedy Brew each with flyer, date, venue and a "Find out more" QR. A portrait flyer is shown whole (768x800 box, letterboxed).
- C40, Antecedent: flyer to host slide by itself between the 3 s and 13 s captures; a swipe moved one slide and showed "holding 29 s", still the same slide 17 s later ("holding 12 s"). QR codes are 240 px of 800 (30% of the height); slide times are 12 s and 15 s.
- C41: `bun run pack`: 14 shows, 14 flyers, 3 taglines. A refresh against the live site in the dev shell kept every flyer and tagline and added page addresses.
- A6: set screen after the change: clock box 651 px of 800 high, as before; the gear is static at 18% opacity above the progress bar.
- C32 (part, dev shell): an idle poll came back after 8003 ms; with the shell stopped the page showed "no connection" 70 ms later and was back 330 ms after the restart; a request that hung was given up after 12 s. The Kotlin side has not run yet.
- A1 again: outside addresses in the built www: calendar QR, /follow/, the site base, instagram.com, the SVG namespace.
- Open, all waiting for the tablet on USB: C30, C31, C33 (Kotlin only), C32 on the tablet, C43, and from before C26 and C28. The tablet left adb at about 15:46 while the APK was building; nothing was installed.
- 2026-11-18 15:53 v1.2.0 installed on the tablet on Harry's "Deploy!" (`adb install` Success, versionName 1.2.0, version.json 46ebc78). The app was not running and no show was on.
- C43: saved state before (read from files/state.json) and after: v 143, pre-show, Jokes, Jokes, Jokes, host Woocash, 8 acts; the old document had no seenAtBreak or localControl and loaded. Screencaps read: flyer slide with title, tagline and QR, then the host slide, full screen with no system bars; a 1.4 s press on the gear opened the drawer with the host page (START Ludovica 10 min, screen buttons, lineup); Close closed it; a swipe showed "holding 28 s". State version still 143 after all touches.
- C30: `dumpsys wifi`, Multicast Locks held: `Multicaster{stage-timer uid=10325}`.
- C31: `ip neigh` on the tablet 6 s after start: three random subnet addresses in FAILED or INCOMPLETE (ARP requests went out). `/api/net`: keep-alive 20 sent, 0 failed; the Mac and one more device listed as clients.
- C32: over WiFi from the Mac, an idle `GET /api/state?wait=<v>` returned after 8.04 s; state 200 in 0.22 s.
- C33: `/api/net` on the tablet: address, router, lock held, counts, clients, events ("network up", "address ... on wlan0", "... connected"); 403 without the key from outside, as is `/api/info`.
- The tablet's own refresh ran after the install: pack refreshed 14:52Z, 77 comedians, 14 flyers, 3 taglines.
- Still open: C26 (the tablet is on the pre-show screen, the logo screen was not shown) and C28 (needs 30 idle minutes on the venue WiFi, then a cold connect). The keep-alive is proven to run; that it cures the dropout at ROBIN's is not.
- 2026-11-18 16:00 Harry: "Can you make it possible to swipe on the screen between slides". Reproduced on the tablet: a 900 ms swipe (`adb shell input swipe`) did nothing on v1.2.0, only a 200 ms flick had worked, so C40 had passed on too easy a probe. Cause: no `touch-action: none`, so Android took a finger drag as a page pan and cancelled it. v1.2.1 (46b8c1a), installed on his word: 900 ms swipe left, 150 ms swipe left and 1200 ms swipe right each moved one slide and showed "holding 30 s" (screencaps read); state v 148 before and after, multicast lock held.
- 2026-11-18 16:03 Harry: "what's missing in the break and the end slides is the slides for the comedians that performed in the previous half. Note that some shows don't have a break just a straight through". Reproduced from the tablet's state: Promessi Spassi, six acts in two halves, break screen, no act marked done because no set had been timed, so no act slide. C38 and C39 reworded: halves come from the lineup. v1.2.2 (7d08b5d) installed on his word: state v 149 before and after; break deck on the tablet has seven dots (flyer, four first half acts, two hosts) and a swipe showed "Who you saw, FRANCES D., @fradalla" (screencap read). `bun test` 34 pass.
- 2026-11-18 16:03 Harry: "add the tagline to comedians.json on the site". Site commit ce6838ea pushed on that word (one file, `pages/comedians.json`); site health check 166/166; live JSON carries `tagline` on all 14 shows, 3 non-empty. The tablet's refresh after the install kept 3 taglines and 14 flyers.
- 2026-11-19 18:56 Harry: "I quit the app and it's gone". Not gone: `pm list packages` showed v1.2.2 installed; an adb install puts no icon on the home screen, only in the app list. Launched it for him.
- 2026-11-19 18:57 Harry: "make it start by itself when the tablet powers on". v1.3.0 (ce26613): `BootReceiver` on BOOT_COMPLETED opens MainActivity; Android allows that from the background only with "Appear on top" (SYSTEM_ALERT_WINDOW), granted over adb. Chosen over making the app the Home launcher: no change to how the tablet is used. Installed on his word, "Install now, no restart" (Comedy Brew at 19:30). Read back: versionName 1.3.0, appop allow, receiver registered for BOOT_COMPLETED, state v 310 (Comedy Brew, 8 acts) before and after, lock held. C44 itself is NOT proven: it needs a restart. Unknown until then: whether a lock screen PIN delays it until the first unlock, and whether Samsung holds the boot signal back.
- v1.4.0 set times, 2026-11-30 (main 411bfd6). `bun test`: 63 pass, 0 fail (test/settimes.test.ts covers C45, C46, C47, C49, C50; test/remote.test.ts the double bill answer in C51). C52: `tsc --noEmit --strict` over src/core, src, test and tools exit 0, and the same tsc reports TS2322 on a file with a planted error.
- C45 to C47: real Chrome against the dev shell, host page in a 390 px frame (375 of 375, no sideways scroll), the handoff's example link typed into Setup and loaded: Alejandra 7, Ali 5, Bob Smith 5, Adonis 10, Ahmet Bilge 15, hostSpots 13 and 12, host Harry Fücks. Same names without minutes: 5, 5, 5, 5 and headliner 15, no hostSpots. `times=0`: 5 each. `shape=double&first=adonis:30&second=ahmet-bilge:25&open=10,8`: Ahmet Bilge 10, Adonis 30, Adonis 8, Ahmet Bilge 25, four ids, no host.
- C48: real Chrome, display in a 1280x800 frame, link with `open=1.5,12`, Host tapped from pre-show (screens read): at 0:04 cream digits, "1:30 MIN" top right, phone "0:04 / 1:30 min"; at 0:40 yellow digits, phone status yellow (phase warn both); at 1:40 red screen, "+0:10 OVER", phone status red (phase over both). After the break, Host: "12 MIN", phone "0:01 / 12 min".
- C49: same session: after END SET the card is the plain grey count, no target; Host tapped during the last set of half 1 and again on that card: hostOpening false, no target, next act Adonis; Break then Host: target 12.
- C51: "Apply to acts still to come" turned 7, 5, 5, 10, 15 into 5 each and showed "Undo: Apply defaults"; the undo brought 7, 5, 5, 10, 15 back. No console errors.
- A7, A8: no push; adb used for `adb devices` only (tablet listed); `.timer-remote.json` not read. C53 waits on Harry's word.
- C53: 2026-11-30 17:20 on Harry's "deploy and push" (no show on; the tablet's state was last written 28 Nov 22:10). `bun run deploy` exit 0, `adb install` Success; versionName 1.3.1 before, 1.4.0 after (www built from ce42820). State before and after: v 530, end screen, The NERDY COMEDY Show, three acts done; the old document has no hostSpots and loads. Screencap read: the thank you slide, full screen. Appear on top: allow; multicast lock `stage-timer` held. Pushed 5083105..ce42820.
- v1.4.1, 2026-11-30. `bun test`: 72 pass, 0 fail (test/shows.test.ts covers C54 to C57); type check exit 0. Real Chrome against the dev shell: C55 the Host button reads "Host 13 min" on pre-show and "Host" during a set; C56 "Walk In" added during the first set landed between Ali and Adonis in half 1; C58 a double bill link, first set ended: the card reads COMEDY BREW over a plain count. No console errors.
- v1.4.1 on the tablet, 2026-11-30 17:40, on Harry's "deploy": versionName 1.4.0 before, 1.4.1 after (www f416c59). State v 538 before and after: Comedy Brew, 9 acts with minutes from a real maker link, hostSpots 15 and 15. Screencap read: host card with the 15 MIN target. Lock held, appear on top allowed.
- v1.5.0, 2026-11-30. `bun test`: 66 pass, 0 fail (test/shows.test.ts "host spots in the running order" covers C61; older act tests strip the host rows). Type check exit 0. Real Chrome against the dev shell, display 1280x800, phone 390 px, screens read. C59: pack made stale by one comedian (woocash), link loaded: notice "Looking up woocash on the website", then Woocash with @woocash.comedy and a photo that serves 200 image/jpeg. C60: lineup scrolled to the end, status and START still on screen (pin 58 to 318 of 800). C61: rows Host opens 13, Host, second half 12, Host closes 2; START ran the host spot ("YOUR HOST, HARRY FÜCKS, 13 MIN", phone "Host opens 0:01 / 13 min"), the button then read "START Alejandra 7 min" and one tap put her on with the host spot done. C62: "13 MIN" and "0:30 MIN" read large beside the longest name (Prak The Comedian, not cut), "+0:04 OVER" under it, clock box 566 px as before. C63: host card after END SET: Your host, name, handle, plain count, no footer. No console errors.
- v1.5.0 on the tablet, 2026-11-30 18:07, on Harry's "deploy and push": versionName 1.4.1 before, 1.5.0 after (www ba93620). State v 550 before and after: Comedy Brew, 9 rows, 2 done, host card up. Screencap read: the new host card (Your host, name, handle, plain count, no footer). Lock held, appear on top allowed. Pushed c38828a..ba93620.
- v1.5.1, 2026-11-30. `bun test`: 71 pass, 0 fail (test/shows.test.ts "one button runs the night": two halves, straight through, double bill, break offered once, plain timer). Type check exit 0. C64 in real Chrome against the dev shell, only the big button pressed: START Host opens 13, START Alejandra, END SET, START Ali, END SET, BREAK (break screen), START Host second half 12, START Adonis, END SET, START Host closes 2, END SHOW (end screen). Second run, flat show: after END SHOW the button reads SHOW OVER, is disabled, and a press left the state version at 6. No console errors.
- v1.5.1 on the tablet, 2026-11-30 18:45, on Harry's "deploy and push": versionName 1.5.0 before, 1.5.1 after (www 1c53b97). State v 586 before and after: Comedy Brew, 12 rows with host rows, 4 done. Screencap read: host card. Lock held, appear on top allowed. Pushed bffd8e3..1c53b97.
- v1.5.2, 2026-11-30. `bun test`: 74 pass, 0 fail (test/shows.test.ts: the screen after each END SET is link, link, break, link, end; straight through; double bill; act left in the list; off script; a lineup with an old Host closes row). Type check exit 0. C64 in real Chrome against the dev shell, only the big button pressed: START Host opens, START Alejandra, END SET (host card), START Ali, END SET "then the break screen" (BREAK slide up, button START Host, second half 12), START Adonis, END SET "then the end screen" (THANK YOU slide up, button SHOW OVER, disabled). No console errors.
- v1.5.2 on the tablet, 2026-11-30 19:00, on Harry's "deploy and push": versionName 1.5.1 before, 1.5.2 after (www 86efd4c). A test set was running (no show on a Monday). State v 631 before (Damian Hummel on, 2 done), v 633 after (host spot on, 0 done): two writes from Harry's phone around the install, same show and 12 rows. Screencap read. Lock held, appear on top allowed. Pushed ff48b37..86efd4c.
- v1.5.3, 2026-11-30 20:30. `bun test`: 74 pass, 0 fail; type check exit 0. C65 in real Chrome against the dev shell (display frame 1280x800): start flyer scale 1.007 then 1.025 four seconds later; host photo 1.107 near the end of its slide, face still in frame; break flyer 1.026 with the BREAK stamp unmoved. The zoom carries a negative delay from the slide's start, so a redraw after a state write does not restart it (read from the code, not provoked in the browser). Not yet on the tablet.
- v1.5.3 on the tablet, 2026-11-30 20:35, on Harry's "deploy and push": versionName 1.5.2 before, 1.5.3 after (www 2cf2bb7). State v 655 before and after: Comedy Brew, 12 rows, all done, end screen. Two screencaps 7 s apart read: THANK YOU flyer slide, then a comedian photo slide, both whole and sharp. Lock held, appear on top allowed. The motion itself cannot be judged from stills.
- 2026-12-12 Multi phone consistency (v1.6.0, not on the tablet). Reproduced before the fix with two Sync instances against a fake tablet: two START taps put Bob on stage with Ann marked done; a write with a lost answer, retried, wiped the other phone's START; a tap without a key drew the set screen and took it back. Which of these Harry's guest hit is not known: no evidence from that night. After: `bun test` 91 pass, 0 fail (test/sync.test.ts 13, core.test.ts stillMeant 4); tsc --strict over src, test, tools/dev.ts exit 0; `bun run apk` builds. Real Chrome against the dev shell, three tabs (two paired, one on another origin without a key): "3 remotes" on each; unpaired START left the page on START with "Not paired: nothing was changed." and the tablet at v1; paired START showed on the other two; both paired tabs clicked START 3 ms apart: Bob on stage, only Ann done, the slower tab got the "another remote" message; Setup, Connection read; display page showed the running clock, no console errors. Not seen: 390 px width (Chrome window stayed wide; the page column is 460 px), real phones, the tablet.
- v1.6.0 on the tablet, 2026-12-12 13:59, on Harry's "deploy and push": versionName 1.5.3 before, 1.6.0 after (www 3b1ad85). No show running (Comedy Brew, end screen, no clock). State v 949 before and after, 14 rows, all done. Over the USB forward the envelope carries `clients`: 1 after one id asked, 2 after a second. Screencap read: THANK YOU flyer slide, whole and sharp. Multicast lock held, appear on top allowed. Pushed 58e8097..3b1ad85.
- C75, 2026-12-12 14:05, Harry's hand test on v1.6.0 with two phones: "it works well", and yes to both showing "2 remotes" and following each other's taps. His word, not seen by me; not at a venue (the tablet was on his cable).
- 2026-12-12 14:45, v1.7.0 (not on the tablet). `bun test`: 98 pass, 0 fail; strict type check clean; `bun run apk` builds with the Kotlin pass and Bonjour code. Real Chrome against the dev shell: Add a phone drew a 280 px QR code, the link ended in a 10 character pass (not the key), the WhatsApp text read right, Copy said "Copied." on a real click; a second origin opened from the link showed "2 remotes" and its START moved the tablet from v 0 to v 1; after Stop this link (two taps) its next tap left v at 1 and showed "Not paired". No console errors. Not seen: a real phone, WhatsApp opening, 390 px, the Kotlin side running.
- v1.7.0 on the tablet, 2026-12-12 14:35, on Harry's "deploy and push": versionName 1.6.0 before, 1.7.0 after (www 46b4325). No show running (Comedy Brew, end screen, no clock); state v 963 before and after the install, 14 rows. Pass rules on the tablet's own server over USB, key and pass never printed: 403 without and with a wrong key; a 10 character pass that is not the key, 12.00 hours; the same pass on a second ask and for the guest; a write with the pass took v 963 to 964 with the state unchanged; after end=1 the same write got 403. Screencap read: THANK YOU flyer slide. Multicast lock held, appear on top allowed. Bonjour (C81, still open): the tablet's log says "advertised as Stage Timer" and `dumpsys servicediscovery` lists Stage Timer._stagetimer._tcp on port 8080, but the Mac sat on another network (phone hotspot), so no other device has found it yet. Once in this probe a request right after a refused POST came back as BAD REQUEST; a repeat did not show it (cause not found).
- v1.7.1, 2026-12-12 14:46, after Harry saw the green dot squeezed into an oval: reproduced in a 390 px frame in real Chrome (dot 7.5 by 12 px, title on two lines), fixed by standing the name over the status line; after: dot 10 by 10, title one line, no overflow at 320 and 390 px; zoomed screenshot read. `bun test` 98 pass. On the tablet on his "deploy and push": versionName 1.7.0 before, 1.7.1 after (www e8de563), state v 973 before and after, `host.css` served with the new header; pushed e8de563. Not seen: the header on a real phone. Resume here: open claims are C81 (another device finds `_stagetimer._tcp`), C82 (Harry's Add a phone test), and the old C28, C26, C44; the Comedy Cam side of docs/api.md is not built.
- v1.7.2, 2026-12-12 15:05 (not on the tablet), after Harry asked for an easier home screen install with no browser bar. Sources read: a home screen web app has its own storage apart from Safari (WebKit bug 181849), so the key must be in the saved address; a fixed `.local` name for the tablet is not in Android's public API (`setHostname` is hidden), so the icon is tied to the tablet's address on that WiFi. `bun test`: 98 pass, 0 fail; type check of host.ts exit 0. Real Chrome against the dev shell: tags and icon present; address empty at start, key in it after "Make a home screen icon", empty again after Done and after leaving Setup; a page opened from the keyed address with cleared storage was paired; no console errors. Seen at desktop width only: in a frame the section is hidden on purpose (same switch as the tablet's drawer). Nothing of this seen on an iPhone (C85). Guess, unchecked: iOS saves the address with its hash when adding to the home screen.
- v1.7.2 on the tablet, 2026-12-12 15:11, on Harry's "deploy" (pushed 15:07 as 9340053 on his "deploy and push"; adb had lost the tablet then): versionName 1.7.1 before, 1.7.2 after; version.json names 9340053. No show running (Comedy Brew, start screen, no clock). State v 981 before and after, 14 rows, log 4 entries. The tablet serves the web app tags in host.html and /touch-icon.png (200 image/png). Multicast lock held, appear on top allowed, screenshot read. Open: C85 (the icon on Harry's iPhone).
- 2026-12-12 15:13 Harry on v1.7.2: "the one launched from the homescreen says 'not paired' but in Safari on the same phone is says paired". C85 failed. Not reproducible off an iPhone; the tablet keeps no request log, so which address the icon opened is unknown. Two possible causes, neither proven: the iPhone drops the hash from the saved address, or the icon was added without the Setup button. v1.7.3 (not on the tablet) covers both: the key rides in the query (`?k=`) for the taps, and in a cookie, which an iPhone copies into a new icon since iOS 17.2 (firt.dev table; igen.fr; not seen by me). `bun test`: 102 pass, 0 fail (test/key.test.ts, 4 tests); type check exit 0. Real Chrome against the dev shell: `?k=` link with empty storage paired, stored the key, set the cookie and cleared the address; with storage cleared and only the cookie left the page was paired again; the Setup button put `?k=` in the address and Done took it out; no console errors.
- v1.7.3 on the tablet 2026-12-12 15:18 (pushed d67d25a, state v 981 before and after). C85, 15:19, Harry on his iPhone: "It works now, opens paired with no browser bar." His word. Which of the two changes cured it (query or cookie) is not known.
- 2026-12-12 15:19 Harry: a new icon is needed per show (address), so "put the date in the app name e.g. 'ST 12.12'". v1.7.4 (not on the tablet): the Setup button sets the page's home screen title to `iconName()`. `bun test`: 103 pass, 0 fail; type check exit 0. Real Chrome against the dev shell: title tag "Stage Timer" before the tap, "ST 12.12" after; hints read; no console errors. Guess, unchecked: the iPhone reads the title tag at the moment of Add to Home Screen, not at page load.
- v1.7.4 on the tablet 2026-12-12 15:26 (pushed 9286294, state v 990 before and after). 15:27 Harry's iPhone screenshot of the Add to Home Screen box (read): name offered "Stage Timer", address `http://192.168.8.168:8080/` with no `?k=`, reached from the Camera (QR scan). So he adds the page straight after the scan, without the Setup button, and C87 failed for that path. v1.7.5 (not on the tablet): the name is set as the page loads. `bun test`: 103 pass; type check exit 0; real Chrome against the dev shell: title tag reads "ST 12.12" right after load, page paired, no console errors. Still a guess: that the iPhone reads the tag as changed by script.
