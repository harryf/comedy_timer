# Reading the show from another app

For apps that want to know who is on stage (first user: Comedy Cam). Read only. No key is needed to read; only writes need one.

## Finding the tablet

The tablet advertises itself on the WiFi as a Bonjour service (since v1.7.0):

- type `_stagetimer._tcp`, name `Stage Timer`, port 8080

An iPhone app browses for that type (`NWBrowser`; `NSBonjourServices` and the local network permission in its Info.plist). Without Bonjour, the address is the one under the QR code in the tablet's drawer. It changes with every network.

## The call

`GET http://<tablet>:8080/api/state`

```json
{ "v": 951, "now": 1765546000000, "clients": 2, "state": { ... } }
```

- `now` is the tablet's clock in ms. Every time in `state` is on that clock, so compare against `now`, not against the caller's own clock: `offset = now - (own clock at the answer)`.
- `v` goes up by one with every change. `GET /api/state?wait=<v>` holds the answer up to 8 s until the show changes: a cheap way to follow it. Give up on a silent request after 12 s.
- Do not send `c=<id>`: that counts the caller as a remote on the phones' screens.

## Fields another app may rely on

| Field | Meaning |
|---|---|
| `state.show.name`, `state.show.slug` | The show |
| `state.screen` | `idle`, `start`, `set`, `link` (host between acts), `break`, `end` |
| `state.onStage` | Slot id of who is on, or null |
| `state.timer.startedAt` | When the running set began (null when no set runs) |
| `state.slots[]` | Running order: `id`, `name`, `handle`, `slug` (website slug, absent for a guest), `role` (`spot`, `headliner`, `host`), `half`, `done` |
| `state.hosts[]` | The host or hosts: `name`, `handle`, `slug` |
| `state.log[]` | The sets as they happened, oldest first |

The same person can stand in two slots (double bill), so go by slot id, never by slug.

## The log of the night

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
