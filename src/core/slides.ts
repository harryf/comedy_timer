// What the room-facing screens (pre-show, break, end) show, one slide at a time.
// Pure: the display turns each slide into HTML and decides when to move on.
//
// Rule from Harry: no act is named before they have been on. The pre-show never
// lists the lineup; break and end only show acts that are done.

import type { Pack, PackEvent, PackShow } from "./lineup";
import type { Person, Slot, State } from "./state";

export type Slide =
  /** The show's flyer with its title. `mode` picks the words on top: tonight, BREAK, THANK YOU. */
  | { kind: "flyer"; mode: "start" | "break" | "end"; show: PackShow | null; startsAt: string | null }
  /** One person, large, with a QR code to their Instagram. */
  | { kind: "person"; role: "host" | "act"; person: Person }
  /** The list of upcoming dates. */
  | { kind: "calendar"; events: PackEvent[] }
  /** One upcoming show with its flyer and a QR code to its page. */
  | { kind: "show"; event: PackEvent; show: PackShow | null };

export const SLIDE_MS: Record<Slide["kind"], number> = { flyer: 12_000, person: 15_000, calendar: 12_000, show: 15_000 };
export const HOLD_MS = 30_000;

const zurichDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit" });

export function upcomingEvents(events: PackEvent[], now: number): PackEvent[] {
  return events.filter((e) => Date.parse(e.start) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** Tonight's start time for this show: its date today (Zürich), even when it has already begun. */
export function startsAt(slug: string, events: PackEvent[], now: number): string | null {
  if (!slug) return null;
  const today = zurichDay.format(new Date(now));
  const hit = events.find((e) => e.show === slug && zurichDay.format(new Date(e.start)) === today);
  return hit ? hit.start : null;
}

/** The next dates of `count` different shows. A show that started earlier today is not "next". */
export function nextShows(events: PackEvent[], now: number, count: number): PackEvent[] {
  const out: PackEvent[] = [];
  for (const e of upcomingEvents(events, now)) {
    if (out.some((x) => x.show === e.show)) continue;
    out.push(e);
    if (out.length === count) break;
  }
  return out;
}

/** Acts to show at the end: the ones done since the break, or everyone who was on when there was no break. */
export function actsSinceBreak(s: State): Slot[] {
  const done = s.slots.filter((x) => x.done);
  const before = new Set(s.seenAtBreak);
  const after = done.filter((x) => !before.has(x.id));
  return after.length && after.length < done.length ? after : done;
}

export function slidesFor(s: State, pack: Pack, now: number): Slide[] {
  if (s.screen !== "start" && s.screen !== "break" && s.screen !== "end") return [];
  const show = pack.shows.find((x) => x.slug === s.show.slug) ?? null;
  const flyer: Slide = { kind: "flyer", mode: s.screen, show, startsAt: startsAt(s.show.slug, pack.events, now) };
  const hosts: Slide[] = s.hosts.map((person) => ({ kind: "person", role: "host", person }));
  const act = (x: Slot): Slide => ({ kind: "person", role: "act", person: x });

  if (s.screen === "start") return [flyer, ...hosts];
  if (s.screen === "break") return [flyer, ...s.slots.filter((x) => x.done).map(act), ...hosts];

  const coming = upcomingEvents(pack.events, now);
  const calendar: Slide[] = coming.length ? [{ kind: "calendar", events: coming.slice(0, 6) }] : [];
  const shows: Slide[] = nextShows(pack.events, now, 3).map((event) => ({
    kind: "show",
    event,
    show: pack.shows.find((x) => x.slug === event.show) ?? null,
  }));
  return [flyer, ...actsSinceBreak(s).map(act), ...hosts, ...calendar, ...shows];
}
