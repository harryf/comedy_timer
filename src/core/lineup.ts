// Turns a Lineup Maker 2000 link (or its bare query string) into hosts and acts.
// The link carries slugs only; names, handles and photos come from the pack.

import type { Action, Person, Role } from "./state";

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

const list = (v: string | null) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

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
  const person = (slug: string): Person => {
    const c = bySlug.get(slug);
    if (c) return { slug: c.slug, name: c.name, handle: c.handle, photo: c.photo };
    unknown.push(slug);
    return { slug, name: titleFromSlug(slug), handle: "" };
  };

  const hostSlugs = list(params.get("host"));
  const headliners = list(params.get("headliner"));
  const first = list(params.get("first"));
  const second = list(params.get("second"));
  const flat = list(params.get("lineup"));

  const seen = new Set<string>(hostSlugs);
  const acts: (Person & { role: Role; half: 1 | 2 })[] = [];
  const add = (slug: string, half: 1 | 2) => {
    if (seen.has(slug)) return;
    seen.add(slug);
    acts.push({ ...person(slug), role: headliners.includes(slug) ? "headliner" : "spot", half });
  };
  const closers = headliners.filter((h) => ![...first, ...second, ...flat].includes(h));

  for (const s of first) add(s, 1);
  for (const s of flat) add(s, first.length ? 2 : 1);
  for (const s of second) add(s, 2);
  // A headliner named only in `headliner=` closes the show.
  const lastHalf: 1 | 2 = second.length || (first.length && flat.length) ? 2 : acts.length ? acts[acts.length - 1].half : 1;
  for (const s of closers) add(s, lastHalf);
  // A headliner listed mid-order still closes: the site features them, the stage ends on them.
  acts.sort((a, b) => a.half - b.half || Number(a.role === "headliner") - Number(b.role === "headliner"));

  const showSlug = (params.get("show") ?? "").trim().toLowerCase();
  const show = pack.shows.find((s) => s.slug === showSlug);
  const hosts = hostSlugs.map(person);

  if (!acts.length && !hosts.length && !showSlug) return null;
  return {
    action: {
      type: "loadLineup",
      show: { slug: showSlug, name: show?.name ?? titleFromSlug(showSlug) },
      hosts,
      acts,
    },
    unknown,
  };
}
