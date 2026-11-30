import { expect, test } from "bun:test";
import { initialState, normalize, reduce, type Action, type State } from "../src/core/state";
import { actsBeforeBreak, actsSinceBreak, nextShows, slidesFor, startsAt, type Slide } from "../src/core/slides";
import type { Pack } from "../src/core/lineup";

const NOW = Date.parse("2026-11-19T19:00:00+01:00");

const pack: Pack = {
  built: "x",
  comedians: [],
  shows: [
    { slug: "comedybrew", name: "Comedy Brew", hosts: [], tagline: "Open mic", flyer: "pack/flyers/comedybrew.jpg", url: "https://inyourfacecomedy.ch/comedybrew/" },
    { slug: "jokesjokesjokes", name: "Jokes, Jokes, Jokes", hosts: [] },
  ],
  events: [
    { show: "comedybrew", name: "Comedy Brew", start: "2026-11-19T19:30:00+01:00", venue: "ROBIN's" },
    { show: "jokesjokesjokes", name: "Jokes, Jokes, Jokes", start: "2026-11-24T20:00:00+01:00", venue: "ROBIN's" },
    { show: "comedybrew", name: "Comedy Brew", start: "2026-11-26T19:30:00+01:00", venue: "ROBIN's" },
    { show: "jackpotcomedy", name: "Jackpot Comedy", start: "2026-11-25T20:00:00+01:00", venue: "Bar OTRO" },
    { show: "mike-casa", name: "Mike Casa", start: "2026-12-02T20:00:00+01:00", venue: "ROBIN's" },
  ],
};

const run = (actions: Action[], from: State = initialState()) => actions.reduce((s, a, i) => reduce(s, a, NOW + i * 1000), from);

// Host spots stand in the running order since v1.5.0 (test/shows.test.ts). These tests are about the acts.
const actsOnly = (s: State): State => s.slots.filter((x) => x.role === "host").reduce((acc, h) => reduce(acc, { type: "removeSlot", id: h.id }, 0), s);

const loaded = () =>
  actsOnly(run([
    {
      type: "loadLineup",
      show: { slug: "comedybrew", name: "Comedy Brew" },
      hosts: [{ name: "Harry", handle: "harryf.cks", photo: "pack/photos/harry.jpg" }],
      acts: [
        { name: "Ana", handle: "ana", role: "spot", half: 1 },
        { name: "Ben", handle: "ben", role: "spot", half: 1 },
        { name: "Cy", handle: "", role: "spot", half: 1 },
        { name: "Dee", handle: "dee", role: "headliner", half: 1 },
      ],
    },
  ]));

const names = (slides: Slide[]) => slides.map((x) => (x.kind === "person" ? `${x.role}:${x.person.name}` : x.kind === "show" ? `show:${x.event.show}` : x.kind));

test("pre-show: the flyer and the host, and never an act", () => {
  const s = loaded();
  expect(s.screen).toBe("start");
  const slides = slidesFor(s, pack, NOW);
  expect(names(slides)).toEqual(["flyer", "host:Harry"]);
  expect(JSON.stringify(slides)).not.toMatch(/Ana|Ben|Cy|Dee/);
  const flyer = slides[0];
  expect(flyer.kind === "flyer" && flyer.show?.tagline).toBe("Open mic");
  expect(flyer.kind === "flyer" && flyer.startsAt).toBe("2026-11-19T19:30:00+01:00");
});

test("break: the flyer, the acts seen so far one by one, then the host", () => {
  const s = run([{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "screen", screen: "break" }], loaded());
  expect(s.seenAtBreak.length).toBe(2);
  expect(names(slidesFor(s, pack, NOW))).toEqual(["flyer", "act:Ana", "act:Ben", "host:Harry"]);
});

test("end after an unplanned break: thank you, every act not shown at the break, host, calendar, the next three different shows", () => {
  const s = run(
    [{ type: "start" }, { type: "endSet" }, { type: "screen", screen: "break" }, { type: "start" }, { type: "endSet" }, { type: "start" }, { type: "screen", screen: "end" }],
    loaded(),
  );
  const late = NOW + 3 * 3600_000;
  expect(names(slidesFor(s, pack, late))).toEqual([
    "flyer",
    "act:Ben",
    "act:Cy",
    "act:Dee",
    "host:Harry",
    "calendar",
    "show:jokesjokesjokes",
    "show:jackpotcomedy",
    "show:comedybrew",
  ]);
});

test("a straight through show: the end shows every act, timed or not", () => {
  const s = run([{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "screen", screen: "end" }], loaded());
  expect(actsSinceBreak(s).map((x) => x.name)).toEqual(["Ana", "Ben", "Cy", "Dee"]);
  const untimed = run([{ type: "screen", screen: "end" }], loaded());
  expect(actsSinceBreak(untimed).length).toBe(4);
});

test("a lineup with an interval: break shows the first half, end the second, even when no set was timed", () => {
  const two = run([
    {
      type: "loadLineup",
      show: { slug: "comedybrew", name: "Comedy Brew" },
      hosts: [{ name: "Harry", handle: "harryf.cks" }],
      acts: [
        { name: "Ana", handle: "ana", role: "spot", half: 1 },
        { name: "Ben", handle: "ben", role: "spot", half: 1 },
        { name: "Cy", handle: "", role: "spot", half: 2 },
        { name: "Dee", handle: "dee", role: "headliner", half: 2 },
      ],
    },
  ]);
  expect(names(slidesFor(two, pack, NOW))).toEqual(["flyer", "host:Harry"]);
  const atBreak = run([{ type: "screen", screen: "break" }], two);
  expect(names(slidesFor(atBreak, pack, NOW))).toEqual(["flyer", "act:Ana", "act:Ben", "host:Harry"]);
  const atEnd = run([{ type: "screen", screen: "end" }], atBreak);
  expect(names(slidesFor(atEnd, pack, NOW + 3 * 3600_000)).slice(0, 4)).toEqual(["flyer", "act:Cy", "act:Dee", "host:Harry"]);
  expect(actsBeforeBreak(atEnd).map((x) => x.name)).toEqual(["Ana", "Ben"]);
});

test("no lineup: one flyer slide, and the end still sells the next shows", () => {
  const s = run([{ type: "screen", screen: "start" }]);
  expect(names(slidesFor(s, pack, NOW))).toEqual(["flyer"]);
  const end = run([{ type: "screen", screen: "end" }]);
  expect(names(slidesFor(end, pack, NOW))).toEqual(["flyer", "calendar", "show:comedybrew", "show:jokesjokesjokes", "show:jackpotcomedy"]);
  expect(slidesFor(run([{ type: "start", id: null }]), pack, NOW)).toEqual([]);
});

test("start time is today's date of this show only", () => {
  expect(startsAt("jokesjokesjokes", pack.events, NOW)).toBeNull();
  expect(startsAt("comedybrew", pack.events, NOW + 3600_000)).toBe("2026-11-19T19:30:00+01:00");
  expect(nextShows(pack.events, NOW, 2).map((e) => e.show)).toEqual(["comedybrew", "jokesjokesjokes"]);
});

test("a state saved by v1.1.1 loads with the new fields at their defaults", () => {
  const old = JSON.parse(JSON.stringify(loaded()));
  delete old.seenAtBreak;
  delete old.localControl;
  const s = normalize(old);
  expect(s.localControl).toBe(false);
  expect(s.seenAtBreak).toEqual([]);
  expect(s.slots.length).toBe(4);
  expect(normalize(null)).toEqual(initialState());
  expect(run([{ type: "screen", screen: "break" }], s).screen).toBe("break");
});

test("local control is off by default, survives a cleared lineup, and a picked show and host keep slug and photo", () => {
  let s = run([{ type: "setLocalControl", on: true }, { type: "clearLineup" }], loaded());
  expect(s.localControl).toBe(true);
  expect(initialState().localControl).toBe(false);
  s = run([{ type: "setShowName", name: "Comedy Brew", slug: "comedybrew" }, { type: "setHost", name: "Harry", handle: "@harryf.cks", slug: "harryf.cks", photo: "pack/photos/harryf.cks.jpg" }], s);
  expect(s.show).toEqual({ slug: "comedybrew", name: "Comedy Brew" });
  expect(s.hosts[0]).toEqual({ name: "Harry", handle: "harryf.cks", slug: "harryf.cks", photo: "pack/photos/harryf.cks.jpg" });
});
