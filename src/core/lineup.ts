// Turns a Lineup Maker 2000 link (or its bare query string) into hosts and acts.
// The link carries slugs only; names, handles and photos come from the pack.
// An act that is not in the site's catalog rides as `guest:Their Name`.
// Set times are optional and ride on the name: `first=woocash:7,guest:Bob Smith:5`
// (the minutes are the number after the last colon). `open=12,10` is the minutes of
// the host spot that opens half 1 and half 2. `shape=double` is two headliners and
// no host. The other timing params (start, end, brk, gap, pin, want1, want2, times) are the
// Lineup Maker's own business and are not read here.

import type { Action, HostSpots, Person, Role } from "./state";

/** `v` is the site's last_modified_at for this comedian: a photo is fetched again only when it changes. */
export type PackComedian = { slug: string; name: string; handle: string; photo: string; v?: string };
/** `flyer` is a file in the pack; `flyerSrc` is the site address it came from, so a new flyer is fetched when that changes. */
export type PackShow = { slug: string; name: string; hosts: string[]; tagline?: string; flyer?: string; flyerSrc?: string; url?: string };
export type PackEvent = { show: string; name: string; start: string; venue: string };
export type Pack = { built: string; refreshed?: string; comedians: PackComedian[]; shows: PackShow[]; events: PackEvent[] };

export type ParsedLineup = {
  action: Extract<Action, { type: "loadLineup" }>;
  /** Slugs in the link that the pack does not know. They still get a slot. */
  unknown: string[];
};

const GUEST = /^guest:/i;
/** One act in the link: the key it is matched by (lower case), for a guest the name as typed, and the minutes when the link gives them. */
type Token = { key: string; guest?: string; minutes?: number };
/** `name:minutes`. A guest called "007" (`guest:007`) is a name, not seven minutes. */
const TIMED = /^(.+):(\d+(?:\.\d+)?)$/;

const tidy = (v: string) => v.replace(/\s+/g, " ").trim();

function token(raw: string): Token {
  let t = tidy(raw);
  let minutes: number | undefined;
  const m = TIMED.exec(t);
  if (m && tidy(m[1]).toLowerCase() !== "guest") {
    t = tidy(m[1]);
    // Zero is not a set time: the act keeps the default for its role.
    if (Number(m[2]) > 0) minutes = Number(m[2]);
  }
  const who: Token = GUEST.test(t) ? { key: `guest:${tidy(t.slice(6)).toLowerCase()}`, guest: tidy(t.slice(6)) } : { key: t.toLowerCase() };
  return minutes === undefined ? who : { ...who, minutes };
}

const tokens = (v: string | null) =>
  (v ?? "")
    .split(",")
    .map(token)
    .filter((t) => t.key && t.guest !== "");

const list = (v: string | null) => tokens(v).map((t) => t.key);

/** `open=12,10`: the minutes of the spot that opens half 1 and half 2. A side that is not a time above zero is left out. */
function openSpots(v: string | null): HostSpots {
  const out: HostSpots = {};
  (v ?? "").split(",").slice(0, 2).forEach((part, i) => {
    const text = part.trim();
    if (/^\d+(\.\d+)?$/.test(text) && Number(text) > 0) out[(i + 1) as 1 | 2] = Number(text);
  });
  return out;
}

function titleFromSlug(slug: string): string {
  return slug
    .split(/[-_.]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

export function parseLineupLink(input: string, pack: Pack): ParsedLineup | null {
  const text = input.trim();
  if (!text) return null;
  const q = text.includes("?") ? text.slice(text.indexOf("?") + 1) : text;
  const params = new URLSearchParams(q.replace(/#.*$/, ""));

  const bySlug = new Map(pack.comedians.map((c) => [c.slug.toLowerCase(), c]));
  const unknown: string[] = [];
  const person = (t: Token): Person => {
    // A guest is not in the catalog on purpose: plain name, no slug, not reported as unknown.
    if (t.guest !== undefined) return { name: t.guest, handle: "" };
    const c = bySlug.get(t.key);
    if (c) return { slug: c.slug, name: c.name, handle: c.handle, photo: c.photo };
    if (!unknown.includes(t.key)) unknown.push(t.key);
    return { slug: t.key, name: titleFromSlug(t.key), handle: "" };
  };

  const hostTokens = tokens(params.get("host"));
  const headliners = tokens(params.get("headliner"));
  const first = tokens(params.get("first"));
  const second = tokens(params.get("second"));
  const flat = tokens(params.get("lineup"));
  // The first time a name carries wins, wherever in the link it stands.
  const mins = new Map<string, number>();
  for (const t of [...first, ...flat, ...second, ...headliners]) if (t.minutes !== undefined && !mins.has(t.key)) mins.set(t.key, t.minutes);
  const open = openSpots(params.get("open"));
  const shape = (params.get("shape") ?? "").trim().toLowerCase();
  const isHeadliner = (t: Token) => headliners.some((h) => h.key === t.key);

  type Act = Extract<Action, { type: "loadLineup" }>["acts"][number];
  const act = (t: Token, role: Role, half: 1 | 2, minutes = mins.get(t.key)): Act => ({ ...person(t), role, half, ...(minutes === undefined ? {} : { minutes }) });

  const acts: Act[] = [];
  const hostSpots: HostSpots = {};
  if (shape === "double" && !hostTokens.length && first.length === 1 && second.length === 1 && first[0].key !== second[0].key) {
    // Two headliners, no host: each opens for the other. The open= minutes are the short opening spots.
    const [y, x] = [first[0], second[0]];
    acts.push(act(x, "spot", 1, open[1]), act(y, "headliner", 1), act(y, "spot", 2, open[2]), act(x, "headliner", 2));
  } else {
    const seen = new Set<string>(hostTokens.map((t) => t.key));
    const add = (t: Token, half: 1 | 2) => {
      if (seen.has(t.key)) return;
      seen.add(t.key);
      acts.push(act(t, isHeadliner(t) ? "headliner" : "spot", half));
    };
    const placed = new Set([...first, ...second, ...flat].map((t) => t.key));
    const closers = headliners.filter((h) => !placed.has(h.key));

    for (const t of first) add(t, 1);
    for (const t of flat) add(t, first.length ? 2 : 1);
    for (const t of second) add(t, 2);
    // A headliner named only in `headliner=` closes the show.
    const lastHalf: 1 | 2 = second.length || (first.length && flat.length) ? 2 : acts.length ? acts[acts.length - 1].half : 1;
    for (const t of closers) add(t, lastHalf);
    // A headliner listed mid-order still closes: the site features them, the stage ends on them.
    acts.sort((a, b) => a.half - b.half || Number(a.role === "headliner") - Number(b.role === "headliner"));

    Object.assign(hostSpots, open);
  }

  const showSlug = (params.get("show") ?? "").trim().toLowerCase();
  const show = pack.shows.find((s) => s.slug === showSlug);
  const hosts = hostTokens.map(person);

  if (!acts.length && !hosts.length && !showSlug) return null;
  return {
    action: {
      type: "loadLineup",
      show: { slug: showSlug, name: show?.name ?? titleFromSlug(showSlug) },
      hosts,
      acts,
      hostSpots,
    },
    unknown,
  };
}
