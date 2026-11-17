// Refreshes the tablet's offline content from the website: comedians, show
// names, upcoming events and any photo that changed. The pages cannot fetch
// the site themselves (it sends no cross-origin headers), so the shell mirrors
// the files and this code decides what to mirror and writes the new pack.

import { cleanHandle } from "./core/state";
import type { Pack, PackComedian, PackEvent, PackShow } from "./core/lineup";

const SITE = "https://inyourfacecomedy.ch";

export type SiteComedians = {
  comedians: { slug: string; name: string; instagram: string; photo: string | null; updated: string }[];
  shows: { slug: string; name: string; hosts: string[] }[];
};
export type SiteEvents = { events: { show: string; name: string; start: string; venue_name: string; status?: string }[] };
type MirrorResult = { path: string; ok: boolean };

export type RefreshResult = { ok: boolean; message: string; comedians: number; photos: number };

async function mirror(key: string, items: { url: string; path: string }[]): Promise<MirrorResult[]> {
  const res = await fetch("/api/mirror", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": key },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) throw new Error(res.status === 403 ? "This device is not paired with the tablet." : `The tablet answered ${res.status}.`);
  return ((await res.json()) as { results: MirrorResult[] }).results;
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(path, { cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** What the new pack should be, and which photos have to be fetched for it. Pure, tested. */
export function planPack(old: Pack, site: SiteComedians | null, siteEvents: SiteEvents | null, now: string) {
  const before = new Map(old.comedians.map((c) => [c.slug, c]));
  const wanted: { slug: string; url: string }[] = [];
  let comedians: PackComedian[] = old.comedians;
  let shows: PackShow[] = old.shows;
  if (site && site.comedians.length) {
    comedians = site.comedians.map((c) => {
      const had = before.get(c.slug);
      const fresh = had && had.photo && had.v === c.updated;
      if (!fresh && c.photo) wanted.push({ slug: c.slug, url: c.photo });
      return { slug: c.slug, name: c.name, handle: cleanHandle(c.instagram), photo: had?.photo ?? "", v: had?.v ?? "" };
    });
    if (site.shows.length) shows = site.shows.map((s) => ({ slug: s.slug, name: s.name, hosts: s.hosts ?? [] }));
  }
  let events: PackEvent[] = old.events;
  if (siteEvents && siteEvents.events.length) {
    events = siteEvents.events
      .filter((e) => e.status !== "EventCancelled")
      .map((e) => ({ show: e.show, name: e.name, start: e.start, venue: e.venue_name }));
  }
  const pack: Pack = { built: old.built, refreshed: now, comedians, shows, events };
  return { pack, wanted };
}

/** Mark the photos that arrived; the ones that did not keep their old file and are retried next time. */
export function applyPhotos(pack: Pack, site: SiteComedians, arrived: Set<string>): Pack {
  const updated = new Map(site.comedians.map((c) => [c.slug, c.updated]));
  return {
    ...pack,
    comedians: pack.comedians.map((c) => (arrived.has(c.slug) ? { ...c, photo: `pack/photos/${c.slug}.jpg`, v: updated.get(c.slug) ?? "" } : c)),
  };
}

export async function refreshContent(key: string): Promise<RefreshResult> {
  const fail = (message: string): RefreshResult => ({ ok: false, message, comedians: 0, photos: 0 });
  if (!key) return fail("This device is not paired with the tablet.");
  try {
    const got = await mirror(key, [
      { url: `${SITE}/comedians.json`, path: "site-comedians.json" },
      { url: `${SITE}/events.json`, path: "site-events.json" },
    ]);
    if (!got.some((r) => r.ok)) return fail("The tablet could not reach the website. Is its WiFi online?");
    const ok = (path: string) => got.find((r) => r.path === path)?.ok;
    const site = ok("site-comedians.json") ? await readJson<SiteComedians>("/pack/site-comedians.json") : null;
    const siteEvents = ok("site-events.json") ? await readJson<SiteEvents>("/pack/site-events.json") : null;
    const old = await readJson<Pack>("/pack/pack.json");
    if (!old) return fail("The tablet's content pack is unreadable.");

    const { pack, wanted } = planPack(old, site, siteEvents, new Date().toISOString());
    const arrived = new Set<string>();
    for (let i = 0; i < wanted.length; i += 12) {
      const batch = wanted.slice(i, i + 12);
      const res = await mirror(key, batch.map((w) => ({ url: w.url, path: `photos/${w.slug}.jpg` })));
      for (const w of batch) if (res.find((r) => r.path === `photos/${w.slug}.jpg`)?.ok) arrived.add(w.slug);
    }
    const next = site ? applyPhotos(pack, site, arrived) : pack;

    const saved = await fetch("/api/pack", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": key },
      body: JSON.stringify(next),
    });
    if (!saved.ok) return fail(`The tablet refused the new content (${saved.status}).`);
    const missed = wanted.length - arrived.size;
    return {
      ok: true,
      comedians: next.comedians.length,
      photos: arrived.size,
      message:
        `${next.comedians.length} comedians, ${next.shows.length} shows, ${next.events.length} dates. ` +
        (wanted.length ? `${arrived.size} new photos` + (missed ? `, ${missed} failed and will be retried.` : ".") : "No photo changes."),
    };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Refresh failed.");
  }
}
