# Stage Timer: shelved ideas

Written 1 December 2026, after v1.5.3. Nothing here is built or planned. The app works well, and Harry's rule is to change it from what a real show teaches, not from a list. This file is where an idea waits until a show asks for it.

Where a line says "guess", it was not checked on the tablet or against a service.

## How the tablet sits

It hangs at the back of the room, above the heads of the audience. The screen faces the comedian. So the front camera sees the stage, the back camera sees a wall, and the microphone sits close to the audience. The tablet is a Galaxy Tab A11+ with WiFi only and 128 GB of storage. The WiFi at ROBIN's holds, but its internet drops out, so anything new must work with no internet and hand its results over later.

## Harry's picks

These are the ideas Harry liked on 1 December.

### Tell the host when time runs out

The phone alerts the host when the act on stage reaches the warning, and again when they go over. Today the host has to look at the phone to know.

The host page is a web page. While it is open it can buzz, play a sound or flash. With the phone locked or the page in the background it most likely cannot (guess). A real notification would need the page installed as an app, or a small phone app. Find out what a locked phone allows before building anything.

### Night report

After the show: every act with planned minutes, real minutes and the overrun, as a text to paste into WhatsApp. The data is nearly there: each set has a start and an end, but the app keeps no log of them today.

Harry's second use is training data. Real set lengths per comedian, show and position, kept over many nights, could teach the Lineup Maker better defaults. That needs a store that outlives Reset show, and a way off the tablet.

### One recording per night, cut by the clock

The tablet records the whole show from the back of the room. The app knows when each set started and ended, so each act's set falls out as its own file with no work from anyone. The comedian gets their set. Harry gets an audio track near the audience, with the laughter that a stage microphone misses.

- Files stay on the tablet and are collected later, over USB or the room WiFi.
- Recording must survive the screen changing and a restart of the page.
- Recording needs real code in the Kotlin shell, which today only stores and mirrors.
- Before any of it: consent from the acts, and a sign for the audience.

### Best 30 seconds

From the night recording, find where the room was loudest in each set and point at that half minute. That is the moment Harry hunts for by hand when he cuts a reel. The pointer could go straight to comedy-cutter as a time code. It can run on the Mac after the show, so the tablet only has to record.

### Comedy analytics

Laughs per minute for each set, from the audience sound. Harry called it silly but possibly fun: something to share after a show. It needs the same recording as the two ideas above.

Open question: who sees the numbers. A score can sting, so the first version should go to Harry only.

## Other ideas from the same round

### A pocket clicker

A cheap Bluetooth presenter remote or foot pedal pairs with the tablet as a keyboard. One key is the big button. The host needs no phone and no WiFi on stage. This is the smallest build on the list (guess: the app can read the key press when it is in front).

### The jingle as the button

Comedy Brew plays a fixed sound when an act walks on and when they leave. The tablet could hear it and press START and END SET itself. Matching a known sound file is far easier than hearing sounds in general.

Run it silent first: for a few shows it only logs what it would have pressed, and that log is compared with what the host did. Only then let it press, and keep Undo.

The reverse is also possible: the big button plays the jingle, so one press does both (guess: depends on how the playlist reaches the PA).

### Own media on the cards

A looping video, a sponsor card or a photo for the pre-show, break and end screens. It is uploaded from the phone and stored on the tablet, so it plays with no network. An extra: the host takes a photo of the crowd before the show and it turns up on the break cards.

### The front camera

It faces the stage. It could take one photo of each act a minute into their set, for the "Who you saw" card and for the comedian. A wide safety video of the stage is possible too, but the front camera is likely poor (guess).

### Smaller ones

- A message from the phone to the act: "wrap up", "one more", "louder".
- Intro notes for the next act on the host page: credits, how to say the name.
- The tablet as its own hotspot, so a show never depends on venue WiFi. Untested, see `ISA.md`, "Not yet specified".

## From the show shapes report of 30 November

That report looked at the four show shapes (brew, even, bill, double). Most of it was built in v1.4.1 and v1.5.0. These parts were not.

- **Show clock.** Read `start`, `end`, `brk` and `gap` from the link. The phone says "ends 22:06, 6 late" and the break slide says "back at 20:38". This is the large one. It would make the timer depend on four link fields it ignores today, and the site owns the link.
- **Slides name only acts who went on**, once any set in that half was timed. This touches Harry's rule of 18 November that halves come from the lineup, so it needs his word.
- **Finer warnings.** Built: five minutes left on sets of 20 minutes or more, the last minute below that. Not built: two minutes on sets of 12 to 20, 30 seconds on spots under 4.
- **Double bill break.** The break names only the long set just seen.

## Set aside

- **Tip code and walk-in ticket code on the cards, sold count on the host page.** Harry, 1 December: not compelling. Door sales stay with the Eventfrog Cashless app.
- **Counting phones over WiFi or Bluetooth to guess the crowd.** Phones hide who they are, the number would be rough, and scanning guests' devices is a privacy problem for little gain.

## What a build would cost

| Idea | Needs Kotlin | Needs internet | Size |
|---|---|---|---|
| Host alert | No, unless it must reach a locked phone | No | Small |
| Night report | No | No | Small |
| Lengths kept as training data | Maybe, for a store that lasts | Later, to hand over | Medium |
| Night recording | Yes | No | Large |
| Best 30 seconds, laughs per minute | No, runs on the Mac | No | Medium, after recording |
| Pocket clicker | Maybe | No | Small |
| Jingle listener | Yes | No | Large |
| Own media on cards | A little, for the upload | No | Medium |
| Front camera photos | Yes | No | Medium |

The sizes are estimates made without trying anything.
