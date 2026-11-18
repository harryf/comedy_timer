// Builds the offline content pack from the IYF site repo (read only):
// comedians with handle and a small photo, show names with regular hosts,
// upcoming events. Output: pack/pack.json and pack/photos/*.jpg.
//
//   bun tools/pack.ts            site repo from $IYF_SITE, else ~/Code/personal/inyourfacecomedy

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanHandle } from "../src/core/state";
import type { Pack, PackComedian, PackEvent, PackShow } from "../src/core/lineup";

const ROOT = join(import.meta.dir, "..");
const SITE = process.env.IYF_SITE ?? join(process.env.HOME ?? "", "Code/personal/inyourfacecomedy");
const OUT = join(ROOT, "pack");
const EVENTS_URL = "https://inyourfacecomedy.ch/events.json";

if (!existsSync(join(SITE, "_comedians"))) {
  console.error(`No site repo at ${SITE}. Set IYF_SITE.`);
  process.exit(1);
}

/** Flat front matter: scalar keys and simple "- item" lists. Enough for these files. */
function frontMatter(file: string): Record<string, string | string[]> {
  const text = readFileSync(file, "utf8");
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const out: Record<string, string | string[]> = {};
  if (!m) return out;
  let listKey = "";
  for (const line of m[1].split("\n")) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      (out[listKey] as string[]).push(unquote(item[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    if (kv[2] === "") {
      listKey = kv[1];
      out[listKey] = [];
    } else {
      listKey = "";
      out[kv[1]] = unquote(kv[2]);
    }
  }
  return out;
}
const unquote = (v: string) => v.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
const str = (v: unknown) => (typeof v === "string" ? v : "");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "photos"), { recursive: true });
mkdirSync(join(OUT, "flyers"), { recursive: true });

// ---- comedians -------------------------------------------------------------
const comedians: PackComedian[] = [];
for (const f of readdirSync(join(SITE, "_comedians")).filter((f) => f.endsWith(".md")).sort()) {
  const fm = frontMatter(join(SITE, "_comedians", f));
  const slug = str(fm.slug) || f.replace(/\.md$/, "");
  const name = str(fm.title);
  if (!name) continue;
  let photo = "";
  const src = join(SITE, str(fm.photo));
  if (str(fm.photo) && existsSync(src) && statSync(src).isFile()) {
    const dest = join(OUT, "photos", `${slug}.jpg`);
    const r = Bun.spawnSync(["sips", "-Z", "480", "-s", "format", "jpeg", "-s", "formatOptions", "78", src, "--out", dest]);
    if (r.exitCode === 0 && existsSync(dest)) photo = `pack/photos/${slug}.jpg`;
    else console.warn(`photo failed: ${slug}`);
  }
  comedians.push({ slug, name, handle: cleanHandle(str(fm.instagram)), photo, v: str(fm.last_modified_at) });
}

// ---- events ----------------------------------------------------------------
type SiteEvent = { show: string; name: string; start: string; venue_name: string; status?: string; url?: string };
let siteEvents: SiteEvent[] = [];
let eventsFrom = "live";
try {
  const res = await fetch(EVENTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(String(res.status));
  siteEvents = ((await res.json()) as { events: SiteEvent[] }).events;
} catch {
  eventsFrom = "local _site copy";
  const local = join(SITE, "_site/events.json");
  if (existsSync(local)) siteEvents = (JSON.parse(readFileSync(local, "utf8")) as { events: SiteEvent[] }).events;
}
const events: PackEvent[] = siteEvents
  .filter((e) => e.status !== "EventCancelled")
  .map((e) => ({ show: e.show, name: e.name, start: e.start, venue: e.venue_name }));

// ---- shows -----------------------------------------------------------------
const shortName = new Map(siteEvents.map((e) => [e.show, e.name]));
const shows: PackShow[] = [];
for (const f of readdirSync(join(SITE, "_posts")).filter((f) => f.endsWith(".md"))) {
  const fm = frontMatter(join(SITE, "_posts", f));
  if (!str(fm.ticket_url) || !str(fm.permalink)) continue;
  const slug = str(fm.permalink).replace(/\//g, "");
  if (!slug || shows.some((s) => s.slug === slug)) continue;
  const name = shortName.get(slug) ?? str(fm.title).split(/:| - |, /)[0].trim();
  const show: PackShow = { slug, name, hosts: Array.isArray(fm.hosts) ? fm.hosts : [], url: `https://inyourfacecomedy.ch/${slug}/` };
  if (str(fm.tagline)) show.tagline = str(fm.tagline);
  // The flyer is the square or portrait image; the wide one only when there is no other.
  const art = [str(fm.thumbnail), str(fm.image), str(fm["feature-img"])].map((p) => p.replace(/^\//, "")).find((p) => p && existsSync(join(SITE, p)));
  if (art) {
    const dest = join(OUT, "flyers", `${slug}.jpg`);
    const width = Number(Bun.spawnSync(["sips", "-g", "pixelWidth", join(SITE, art)]).stdout.toString().match(/pixelWidth: (\d+)/)?.[1] ?? 0);
    const height = Number(Bun.spawnSync(["sips", "-g", "pixelHeight", join(SITE, art)]).stdout.toString().match(/pixelHeight: (\d+)/)?.[1] ?? 0);
    // Shrink large art to 1200 px; never blow small art up.
    const size = Math.max(width, height) > 1200 ? ["-Z", "1200"] : [];
    const r = Bun.spawnSync(["sips", ...size, "-s", "format", "jpeg", "-s", "formatOptions", "85", join(SITE, art), "--out", dest]);
    if (r.exitCode === 0 && existsSync(dest)) {
      show.flyer = `pack/flyers/${slug}.jpg`;
      show.flyerSrc = `https://inyourfacecomedy.ch/${art}`;
    } else console.warn(`flyer failed: ${slug}`);
  }
  shows.push(show);
}
shows.sort((a, b) => a.name.localeCompare(b.name));

const pack: Pack = { built: new Date().toISOString(), comedians, shows, events };
writeFileSync(join(OUT, "pack.json"), JSON.stringify(pack));
console.log(
  `pack: ${comedians.length} comedians (${comedians.filter((c) => c.photo).length} photos, ${comedians.filter((c) => c.handle).length} handles), ` +
    `${shows.length} shows (${shows.filter((s) => s.flyer).length} flyers, ${shows.filter((s) => s.tagline).length} taglines), ${events.length} events (${eventsFrom})`,
);
