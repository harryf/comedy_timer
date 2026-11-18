import { expect, test } from "bun:test";
import { applyFlyers, applyPhotos, flyerPath, planPack, type SiteComedians, type SiteEvents } from "../src/refresh";
import type { Pack } from "../src/core/lineup";

const old: Pack = {
  built: "2026-11-17T17:00:00Z",
  comedians: [
    { slug: "joana", name: "Joana", handle: "joana.jokes", photo: "pack/photos/joana.jpg", v: "A" },
    { slug: "nik", name: "Nik", handle: "nik", photo: "pack/photos/nik.jpg", v: "A" },
    { slug: "gone", name: "Gone", handle: "gone", photo: "pack/photos/gone.jpg", v: "A" },
  ],
  shows: [{ slug: "comedybrew", name: "Comedy Brew", hosts: [], tagline: "Open mic", flyer: "pack/flyers/comedybrew.jpg", flyerSrc: "https://inyourfacecomedy.ch/assets/img/thumbs/comedybrew.png" }],
  events: [{ show: "comedybrew", name: "Comedy Brew", start: "2026-11-19T19:30:00+01:00", venue: "ROBIN's" }],
};

const site: SiteComedians = {
  comedians: [
    { slug: "joana", name: "Joana B", instagram: "https://instagram.com/joana.b", photo: "https://inyourfacecomedy.ch/assets/img/comedians/joana.jpg", updated: "A" },
    { slug: "nik", name: "Nik", instagram: "https://instagram.com/nik", photo: "https://inyourfacecomedy.ch/assets/img/comedians/nik.jpg", updated: "B" },
    { slug: "new.one", name: "New One", instagram: "", photo: "https://inyourfacecomedy.ch/assets/img/comedians/new.one.jpg", updated: "C" },
  ],
  shows: [
    { slug: "comedybrew", name: "Comedy Brew", hosts: ["joana"] },
    { slug: "tall-order", name: "Tall Order", hosts: [] },
  ],
};

const siteEvents: SiteEvents = {
  events: [
    { show: "tall-order", name: "Tall Order", start: "2026-11-24T20:00:00+01:00", venue_name: "ROBIN's", url: "https://inyourfacecomedy.ch/tall-order/", image: "https://inyourfacecomedy.ch/assets/img/uploads/tall_wide.png", thumbnail: "https://inyourfacecomedy.ch/assets/img/uploads/tall.webp" },
    { show: "comedybrew", name: "Comedy Brew", start: "2026-11-26T19:30:00+01:00", venue_name: "ROBIN's", url: "https://inyourfacecomedy.ch/comedybrew/", thumbnail: "https://inyourfacecomedy.ch/assets/img/thumbs/comedybrew.png" },
    { show: "x", name: "Off", start: "2026-11-25T20:00:00+01:00", venue_name: "ROBIN's", status: "EventCancelled" },
  ],
};

test("plan: text follows the site, only new or changed photos are fetched", () => {
  const { pack, wanted } = planPack(old, site, siteEvents, "NOW");
  expect(pack.refreshed).toBe("NOW");
  expect(pack.comedians.map((c) => c.slug)).toEqual(["joana", "nik", "new.one"]);
  expect(pack.comedians[0]).toMatchObject({ name: "Joana B", handle: "joana.b", photo: "pack/photos/joana.jpg", v: "A" });
  expect(wanted.map((w) => w.slug)).toEqual(["nik", "new.one"]);
  expect(pack.shows.map((s) => s.slug)).toEqual(["comedybrew", "tall-order"]);
  expect(pack.events.map((e) => e.show)).toEqual(["tall-order", "comedybrew"]);
});

test("flyers: a show keeps its tagline and flyer, only a new or changed flyer is fetched", () => {
  const { pack, flyers } = planPack(old, site, siteEvents, "NOW");
  expect(pack.shows[0]).toMatchObject({ slug: "comedybrew", hosts: ["joana"], tagline: "Open mic", flyer: "pack/flyers/comedybrew.jpg", url: "https://inyourfacecomedy.ch/comedybrew/" });
  expect(flyers).toEqual([{ slug: "tall-order", url: "https://inyourfacecomedy.ch/assets/img/uploads/tall.webp", path: "flyers/tall-order.webp" }]);
  const failed = applyFlyers(pack, flyers, new Set());
  expect(failed.shows[1].flyer).toBeUndefined();
  expect(planPack(failed, site, siteEvents, "LATER").flyers.length).toBe(1);
  const next = applyFlyers(pack, flyers, new Set(["tall-order"]));
  expect(next.shows[1]).toMatchObject({ flyer: "pack/flyers/tall-order.webp", flyerSrc: "https://inyourfacecomedy.ch/assets/img/uploads/tall.webp" });
  expect(planPack(next, site, siteEvents, "LATER").flyers).toEqual([]);
  const withTag = { ...site, shows: [{ slug: "comedybrew", name: "Comedy Brew", hosts: [], tagline: "New line" }, { slug: "tall-order", name: "Tall Order", hosts: [], tagline: "" }] };
  expect(planPack(old, withTag, siteEvents, "NOW").pack.shows.map((s) => s.tagline)).toEqual(["New line", undefined]);
  const cleared = { ...site, shows: [{ slug: "comedybrew", name: "Comedy Brew", hosts: [], tagline: "" }] };
  expect(planPack(old, cleared, siteEvents, "NOW").pack.shows[0].tagline).toBeUndefined();
  expect(flyerPath("x", "https://inyourfacecomedy.ch/a.gif")).toBe("");
  expect(flyerPath("../x", "https://inyourfacecomedy.ch/a.png")).toBe("");
});

test("a photo that failed keeps its old file and old stamp, so it is retried", () => {
  const { pack } = planPack(old, site, siteEvents, "NOW");
  const next = applyPhotos(pack, site, new Set(["new.one"]));
  expect(next.comedians.find((c) => c.slug === "nik")).toMatchObject({ photo: "pack/photos/nik.jpg", v: "A" });
  expect(next.comedians.find((c) => c.slug === "new.one")).toMatchObject({ photo: "pack/photos/new.one.jpg", v: "C" });
  expect(planPack(next, site, siteEvents, "LATER").wanted.map((w) => w.slug)).toEqual(["nik"]);
});

test("site unreachable for one file: that part of the old pack stays", () => {
  const { pack, wanted } = planPack(old, null, siteEvents, "NOW");
  expect(pack.comedians).toEqual(old.comedians);
  expect(wanted).toEqual([]);
  expect(planPack(old, site, null, "NOW").pack.events).toEqual(old.events);
});

test("an empty roster from the site never wipes the pack", () => {
  const { pack } = planPack(old, { comedians: [], shows: [] }, null, "NOW");
  expect(pack.comedians.length).toBe(3);
});
