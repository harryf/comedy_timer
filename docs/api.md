# The show for other apps

Two parts. Reading the show (who is on stage; first user: Comedy Cam) needs no key. Stepping the show with cues (first user: the Soundboard) needs one: see "Cues" below.

## Reading the show

### Finding the tablet

The tablet advertises itself on the WiFi as a Bonjour service (since v1.7.0):

- type `_stagetimer._tcp`, name `Stage Timer`, port 8080

An iPhone app browses for that type (`NWBrowser`; `NSBonjourServices` and the local network permission in its Info.plist). Without Bonjour, the address is the one under the QR code in the tablet's drawer. It changes with every network.

### The call

`GET http://<tablet>:8080/api/state`

```json
{ "v": 951, "now": 1765546000000, "clients": 2, "state": { ... } }
```

- `now` is the tablet's clock in ms. Every time in `state` is on that clock, so compare against `now`, not against the caller's own clock: `offset = now - (own clock at the answer)`.
- `v` goes up by one with every change. `GET /api/state?wait=<v>` holds the answer up to 8 s until the show changes: a cheap way to follow it. Give up on a silent request after 12 s.
- Do not send `c=<id>`: that counts the caller as a remote on the phones' screens.

### Fields another app may rely on

| Field | Meaning |
|---|---|
| `state.show.name`, `state.show.slug` | The show |
| `state.screen` | `idle`, `start`, `set`, `link` (host between acts), `break`, `end` |
| `state.onStage` | Slot id of who is on, or null |
| `state.timer.startedAt` | When the running set began (null when no set runs) |
| `state.slots[]` | Running order: `id`, `name`, `handle`, `slug` (website slug, absent for a guest), `role` (`spot`, `headliner`, `host`), `half`, `done` |
| `state.hosts[]` | The host or hosts: `name`, `handle`, `slug` |
| `state.log[]` | The sets as they happened, oldest first |
| `state.cue` | The last cue that changed the show: `id`, `name`, `at`; null before the first |

The same person can stand in two slots (double bill), so go by slot id, never by slug.

### The log of the night

```json
{ "id": "s14", "name": "Ann", "handle": "ann", "slug": "ann", "role": "spot", "startedAt": 1765545000000, "endedAt": null }
```

- One entry per set. `endedAt` is null while they are on stage.
- A host spot is logged under the host's own name with role `host`.
- Entries stay 36 hours (at most 200). Reset show and a new lineup do not empty the log.
- A plain timer with no name is not logged.
- Restart clock moves `startedAt` of the open entry.

So an app does not need a live link all night. It can read the log once after the show and match its own timestamps (corrected by the clock offset) against `startedAt` and `endedAt`.

Everything else in `state` belongs to the timer's own pages and may change.

## Cues: stepping the show from another app

Since v1.8.0. A cue is a moment of the night, named as the Soundboard names its moments. The tablet decides what the moment means from where the show stands, so the sender needs to know nothing about the lineup.

`POST http://<tablet>:8080/api/cue`, header `X-Timer-Key: <key>`, body:

```json
{ "cue": "next", "id": "k3f9-0042" }
```

- `id` is the sender's own name for this one press: 1 to 40 of `A-Z a-z 0-9 _ -`, new for every press. Send the same id again when an answer got lost: a press is never applied twice. Without an id the tablet makes one, and a retry is then a new press.
- The answer comes when the tablet's screen has made the change, most often within 100 ms. Give up after 6 s.

| Cue | Sent when | What the timer does |
|---|---|---|
| `preshow` | the pre-show playlist starts | The show goes back to the top: pre-show screen, every act still to come, same lineup and minutes |
| `open` | the jingle that opens the show | The host's opening spot starts. Only at the top of the show |
| `next` | the "next comedian" jingle | A toggle: starts the next row of the running order, or ends the set that is on. The same step as the big button on the phone |
| `break` | the break playlist starts | The break cards (ends a set that is still on). The first half is then behind the show: the second half is next, wherever the show stood |
| `restart` | the jingle for the host after the break | The host's second spot starts. On a show nobody has touched since a reset it still starts the second half |
| `end` | the closing playlist starts | The thank you card (ends a set that is still on) |
| `undo` | a cue was sent by mistake | The show goes back to where it stood before the last cue |

Things worth knowing:

- When the last act of the first half ends, the break cards come up by themselves, and after the last act of the show the thank you card. `break` and `end` then answer `already`. Send them all the same.
- While the host's spot runs, `next` starts the first act and ends the host spot in one step.
- A cue says where the night is and the lineup follows (since 1.11.0). So after a `preshow` sent by mistake in the interval, `break` puts the show back at the break: every row of the first half counts as done. A lineup with no interval has no first half to close: there `break` is only the screen. `end` is only the screen as well.
- A lineup with a host but no host rows (built by hand): `open` and `restart` bring up the host card. A double bill with no host: they start the act who opens that half. No lineup at all: `next` starts and stops the plain timer, `open` and `restart` answer `lineup`.
- `undo` works for 30 s after a cue and only while nobody else has changed the show since (a phone tap, another cue). It takes back one cue, once.
- A phone can always correct what a cue did. The cue and the phones use the same rules, so the two never fight: when a phone tap and a cue land in the same moment, the first one counts and the cue answers `changed`.

### Answers

`200` with a body like this, whether or not the cue did something:

```json
{ "id": "k3f9-0042", "ok": true, "did": "start", "v": 1012, "screen": "set", "onStage": "Ann" }
```

`v`, `screen` and `onStage` (a name, or null) are the show after the cue. With `ok: true`, `did` is one of `reset`, `start`, `end` (a set ended; `screen` says what came up), `host` (the host card), `break`, `finish`, `undo`, `repeat` (this id was applied before). With `ok: false` nothing changed and `why` says why:

| `why` | Meaning |
|---|---|
| `already` | The show is where this cue would put it |
| `soon` | A second `next` within 2 s of the last one: taken as the same press |
| `begun` | `open` after the show has started |
| `running` | `restart` while a set is on the clock |
| `nothing` | `next` with no act left |
| `lineup` | `open` or `restart` with no lineup |
| `changed` | A phone changed the show in the same moment; for `undo`: the show has moved on since the cue |
| `none`, `late` | `undo` with nothing to take back, or after 30 s |
| `offline`, `denied` | The tablet's screen could not write (should not happen; try again) |

Other status codes: `403` wrong or missing key. `400` unknown cue, bad id or no JSON body. `503` with `"why": "display"`: the tablet's screen did not take the cue within 4 s (the app is restarting). It is then dropped, never run late; the same id may be sent again. `404` or `405`: the tablet runs a version before 1.8.0.

### The key

Reading needs none. A cue needs one of three in `X-Timer-Key`:

- The soundboard key: made for this. It may send cues, ask for the desk pass (next section) and keep boards on the tablet ("Boards"), and nothing else: by itself it cannot load or clear a lineup, write the state, add phones or read any lasting key. It does not run out and stays the same on every WiFi. A phone paired by the tablet's own QR code shows it under Setup, Soundboard, and can replace it there (the old one stops at once). `POST /api/cuekey` (`?new=1` for a new one) with the tablet's own key is the call behind that.
- The tablet's own key, or the pass of an added phone (12 hours): they may do everything anyway.

Keep the key in the Keychain, not in a file or a board. It travels in a header over plain HTTP on the venue WiFi, as the phones' key does. Somebody who took the trouble to read it off the air could step the show back and forth, and since v1.10.0 open the controls as the soundboard does. "Make a new key" under Setup, Soundboard shuts them out again.

### Opening the controls

The tablet's control page (the one the phones use) lays out for a laptop in a window 1100 px wide or more. To open it paired from the soundboard:

```
POST http://<tablet>:8080/api/desk
X-Timer-Key: <the soundboard key>
```

answers `{"pass": "k3m9...", "until": 1765750000000}`. Open `http://<tablet>:8080/#k=<pass>` in the browser. The page keeps the pass and takes it out of the address bar.

- Ask each time the page is opened, never store the pass: every ask gives it another 12 hours (`until`, tablet clock), and the tablet's address changes with the WiFi anyway.
- The pass stays the same while it lasts, so a page already open keeps working after a second ask.
- The page it opens may do all a phone may. It cannot read the soundboard key or the tablet's own key.
- It is apart from the link for more phones: "Stop this link" on a phone leaves the laptop paired. A new soundboard key ends it.
- `403`: wrong key. `404` or `405`: the tablet runs a version before 1.10.0.
- Put the pass after `#`, never after `?`: what follows `#` is not sent over the network.

## Boards: soundboards kept on the tablet

Since 1.12.0 the tablet keeps board files for the Soundboard, so a board made on one Mac can be fetched on another at the venue. The tablet does not open them: a board is one file of bytes under a name. Boards have nothing to do with the lineup or the show: no reset touches them, and they stay through app updates (only removing the app from the tablet, or clearing its data, deletes them).

Every call needs the soundboard key or the tablet's own key in `X-Timer-Key`, the list too. A phone's pass and the desk pass are refused.

| Call | Does |
|---|---|
| `GET /api/boards` | The list |
| `PUT /api/boards/<name>` | Keeps the body under that name; a board of that name is replaced |
| `GET /api/boards/<name>` | The file back, byte for byte |
| `DELETE /api/boards/<name>` | Removes it |

```
GET http://<tablet>:8080/api/boards
X-Timer-Key: <the soundboard key>

{ "boards": [ { "name": "IN YOUR FACE 2026-12-14 1143", "bytes": 109051904,
                "sha256": "5e0c5c9c...", "saved": 1797254032174 } ],
  "free": 74336088064, "max": 1073741824 }
```

`saved` is the tablet's clock in ms when the board arrived, `free` the room left on the tablet, `max` the largest board it takes (1 GB). The list is in order of name.

**The name** is the last part of the address, percent-encoded as UTF-8, without the `.soundboard` ending. It starts with a letter or digit and ends with one (or a closing bracket); in between letters, digits, spaces and `. _ - ( ) & '`; 80 characters at most. Umlauts are fine. So the pack names the Soundboard makes (`IN YOUR FACE 2026-12-14 1143`) pass as they are. Upper and lower case count: `Brew` and `brew` are two boards.

**Storing.** The body is the pack file as it is, with `Content-Length` (no chunked upload). The answer is `{"name", "bytes", "sha256", "saved", "replaced"}`: compare `sha256` with the file's own to know it arrived whole. A board is kept whole or not at all: an upload that breaks off leaves the board that was there.

**Fetching.** `Content-Length` is the size and the header `X-Board-Sha256` the same sum as in the list, so the Soundboard can tell "I have this one" from the list alone and check a download after.

| Status | Meaning |
|---|---|
| `200` | Done |
| `400` | `"error": "name"`: not a name the tablet takes. `"body"`: nothing sent. `"short"`: the upload broke off |
| `403` | Wrong or missing key |
| `404` | No board of that name. On `GET /api/boards` itself: the tablet runs a version before 1.12.0 |
| `411` | A chunked upload: send `Content-Length` |
| `413` | Larger than `max` |
| `507` | `"room"`: the tablet would be left with under 1 GB free. `"count"`: 50 boards are kept already |

Ask for the list before an upload. A refused upload of a large file is not read to its end: the tablet answers and closes the connection, and the sender may see a broken connection in place of the `403`. The list tells the same with a few bytes.

`bun run remote boards` on the paired Mac lists them, `boards put <file>`, `boards get <name> [folder]` and `boards rm <name>` do the rest.

### Trying it

`bun run remote cue next` on the paired Mac sends a cue with the Mac's key. Against the dev shell (`bun run dev 8099`, display page open, key `dev`):

```
curl -s -X POST http://127.0.0.1:8099/api/cue -H "X-Timer-Key: dev" -d '{"cue":"next","id":"t1"}'
```
