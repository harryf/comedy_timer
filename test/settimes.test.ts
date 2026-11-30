// Set times from the Lineup Maker link: minutes on each name, host spots (open=) and shape=double.
import { describe, expect, test } from "bun:test";
import { HOST_CLOSE_MIN, initialState, normalize, reduce, type Action, type State } from "../src/core/state";
import { parseLineupLink, type Pack } from "../src/core/lineup";
import { slidesFor } from "../src/core/slides";

const pack: Pack = {
  built: "test",
  comedians: [
    { slug: "harryf.cks", name: "Harry Fücks", handle: "harryf.cks", photo: "pack/photos/harryf.cks.jpg" },
    { slug: "joana", name: "Joana", handle: "joana.jokes", photo: "pack/photos/joana.jpg" },
    { slug: "nik", name: "Nik", handle: "nik", photo: "pack/photos/nik.jpg" },
    { slug: "omar", name: "Omar", handle: "omar", photo: "pack/photos/omar.jpg" },
    { slug: "woocash", name: "Woocash", handle: "woocash", photo: "pack/photos/woocash.jpg" },
  ],
  shows: [{ slug: "comedybrew", name: "Comedy Brew", hosts: ["harryf.cks"] }],
  events: [],
};

const BASE = "https://inyourfacecomedy.ch/lineup/?show=comedybrew&host=harryf.cks&first=joana,nik&second=omar&headliner=woocash";
const TIMED = "https://inyourfacecomedy.ch/lineup/?show=comedybrew&host=harryf.cks&first=joana:5,NIK:7&second=omar:10&headliner=woocash:20&shape=brew&start=1950&end=2200&brk=15&gap=1&open=12,10&pin=@1&want1=joana&times=1";
const T0 = 1_000_000;

const load = (link: string, from: State = initialState()) => reduce(from, parseLineupLink(link, pack)!.action, T0);
const run = (s: State, actions: Action[], at = T0) => actions.reduce((acc, a, i) => reduce(acc, a, at + i), s);
const acts = (s: State) => s.slots.filter((x) => x.role !== "host");
/** Minutes of the host spots that open the halves (the closing spot left out). */
const opens = (s: State) => s.slots.filter((x) => x.role === "host").slice(0, -1).map((x) => x.minutes);

describe("minutes in the link", () => {
  test("each act's slot gets its minutes; keys match whatever their case", () => {
    const s = load(TIMED);
    expect(acts(s).map((x) => [x.slug, x.minutes])).toEqual([["joana", 5], ["nik", 7], ["omar", 10], ["woocash", 20]]);
    expect(acts(s).map((x) => [x.half, x.role])).toEqual([[1, "spot"], [1, "spot"], [2, "spot"], [2, "headliner"]]);
  });

  test("percent-encoded and plain forms read the same", () => {
    const enc = `show=comedybrew&host=harryf.cks&first=${encodeURIComponent("joana:6,nik")}&second=omar&headliner=woocash&open=${encodeURIComponent("12,")}`;
    const s = load(enc);
    expect(acts(s)[0].minutes).toBe(6);
    expect(opens(s)).toEqual([12, 10]); // the blank side takes the host default
  });

  test("an act without an entry keeps the default for its role", () => {
    const s = load(BASE.replace("joana,", "joana:8,"));
    expect(acts(s).map((x) => [x.slug, x.minutes])).toEqual([["joana", 8], ["nik", 5], ["omar", 5], ["woocash", 15]]);
  });

  test("no minutes, or times=0: role defaults for the acts, the host default for the host spots", () => {
    expect(acts(load(BASE)).map((x) => x.minutes)).toEqual([5, 5, 5, 15]);
    expect(acts(load(`${BASE}&times=0&shape=brew`)).map((x) => x.minutes)).toEqual([5, 5, 5, 15]);
    expect(opens(load(BASE))).toEqual([10, 10]);
    const a = parseLineupLink(BASE, pack)!.action;
    expect(a.acts.every((x) => x.minutes === undefined)).toBe(true);
  });

  test("rubbish entries are skipped, not loaded as zero", () => {
    const s = load("show=comedybrew&host=harryf.cks&first=joana:0,nik&second=omar:0.0&headliner=woocash&open=x,-3,9&mins=joana:9,@1:9");
    expect(acts(s).map((x) => [x.slug, x.minutes])).toEqual([["joana", 5], ["nik", 5], ["omar", 5], ["woocash", 15]]);
    expect(opens(s)).toEqual([10, 10]);
    expect(opens(load(`${BASE}&open=,10.5`))).toEqual([10, 10.5]);
  });

  test("a guest keeps the plain name as typed and gets their minutes (key split at the last colon)", () => {
    const p = parseLineupLink("host=harryf.cks&lineup=nik:7,guest:Bob Smith:5,GUEST:Ann O'Neil:4", pack)!;
    expect(p.action.acts.map((a) => [a.name, a.minutes, a.slug])).toEqual([["Nik", 7, "nik"], ["Bob Smith", 5, undefined], ["Ann O'Neil", 4, undefined]]);
    expect(p.unknown).toEqual([]);
    expect(acts(reduce(initialState(), p.action, T0)).map((x) => x.minutes)).toEqual([7, 5, 4]);
  });

  test("a guest without minutes has the plain name and the default time; the same guest is placed once", () => {
    const p = parseLineupLink("lineup=guest:Bob Smith,guest:bob smith", pack)!;
    expect(p.action.acts.map((a) => a.name)).toEqual(["Bob Smith"]);
    // a guest whose name is a number is a name, not a time
    expect(parseLineupLink("lineup=guest:007,guest:008:6", pack)!.action.acts.map((a) => [a.name, a.minutes])).toEqual([["007", undefined], ["008", 6]]);
    expect(reduce(initialState(), p.action, T0).slots[0].minutes).toBe(5);
  });
});

describe("host spots from open=", () => {
  test("stand in the running order: one opens each half with its minutes, one closes the show", () => {
    const s = load(TIMED);
    expect(s.slots.map((x) => `${x.role === "host" ? "HOST" : x.slug} ${x.minutes} h${x.half}`)).toEqual([
      "HOST 12 h1", "joana 5 h1", "nik 7 h1", "HOST 10 h2", "omar 10 h2", "woocash 20 h2", `HOST ${HOST_CLOSE_MIN} h2`,
    ]);
    expect(s.slots.find((x) => x.id === s.nextId)!.role).toBe("host");
  });

  test("a flat show has an opening and a closing spot; its second number is not used", () => {
    const s = load("host=harryf.cks&lineup=joana:5,nik:5&open=8,6");
    expect(s.slots.map((x) => `${x.role === "host" ? "HOST" : x.slug} ${x.minutes}`)).toEqual(["HOST 8", "joana 5", "nik 5", `HOST ${HOST_CLOSE_MIN}`]);
  });

  test("a state saved by v1.4.1 (hostSpots, hostOpening, no host default) still loads", () => {
    const old = { ...structuredClone(load(BASE)), hostSpots: { 1: 13 }, hostOpening: true } as Record<string, unknown>;
    delete (old.defaults as Record<string, unknown>).host;
    const s = normalize(old);
    expect(s.defaults.host).toBe(10);
    expect(run(s, [{ type: "start" }]).screen).toBe("set");
  });
});

describe("shape=double", () => {
  const DOUBLE = "show=comedybrew&shape=double&first=joana:30&second=woocash:25&open=10,8";

  test("four slots: X opens, Y long set, break, Y opens, X long set; no host spots", () => {
    const p = parseLineupLink(DOUBLE, pack)!;
    expect(p.action.hosts).toEqual([]);
    expect(p.action.hostSpots).toEqual({});
    const s = reduce(initialState(), p.action, T0);
    expect(s.slots.map((x) => [x.slug, x.half, x.role, x.minutes])).toEqual([
      ["woocash", 1, "spot", 10],
      ["joana", 1, "headliner", 30],
      ["joana", 2, "spot", 8],
      ["woocash", 2, "headliner", 25],
    ]);
    expect(new Set(s.slots.map((x) => x.id)).size).toBe(4);
    expect(s.slots[2]).toMatchObject({ name: "Joana", handle: "joana.jokes", photo: "pack/photos/joana.jpg" });
    expect(p.unknown).toEqual([]);
  });

  test("without minutes the openers and long sets take the role defaults", () => {
    expect(load("shape=double&first=joana&second=woocash").slots.map((x) => x.minutes)).toEqual([5, 15, 5, 15]);
  });

  test("a whole double show runs slot by slot, and the slides name both people in each half", () => {
    let s = load(DOUBLE);
    const order: string[] = [];
    for (let i = 0; i < 4; i++) {
      s = run(s, [{ type: "start" }]);
      const on = s.slots.find((x) => x.id === s.onStage)!;
      order.push(`${on.slug}:${s.timer!.limitSec}`);
      s = run(s, [{ type: "endSet" }]);
      if (i === 1) {
        s = run(s, [{ type: "screen", screen: "break" }]);
        expect(slidesFor(s, pack, T0).flatMap((x) => (x.kind === "person" ? [x.person.name] : []))).toEqual(["Woocash", "Joana"]);
      }
    }
    expect(order).toEqual(["woocash:600", "joana:1800", "joana:480", "woocash:1500"]);
    expect(s.slots.every((x) => x.done)).toBe(true);
    expect(s.nextId).toBeNull();
    s = run(s, [{ type: "screen", screen: "end" }]);
    expect(slidesFor(s, pack, T0).flatMap((x) => (x.kind === "person" ? [x.person.name] : []))).toEqual(["Joana", "Woocash"]);
  });

  test("double with a host, or without exactly one act each side, is read as an ordinary lineup", () => {
    const s = load("shape=double&host=harryf.cks&first=joana:30&second=woocash&open=10");
    expect(acts(s).map((x) => x.slug)).toEqual(["joana", "woocash"]);
    expect(opens(s)).toEqual([10, 10]);
    expect(load("shape=double&first=joana,nik&second=woocash").slots.length).toBe(3);
  });
});
