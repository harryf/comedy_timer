// Set times from the Lineup Maker link: minutes on each name, host spots (open=) and shape=double.
import { describe, expect, test } from "bun:test";
import { clock, hostTimer, initialState, normalize, reduce, type Action, type State } from "../src/core/state";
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
const MIN = 60_000;

const load = (link: string, from: State = initialState()) => reduce(from, parseLineupLink(link, pack)!.action, T0);
const run = (s: State, actions: Action[], at = T0) => actions.reduce((acc, a, i) => reduce(acc, a, at + i), s);

describe("minutes in the link", () => {
  test("each act's slot gets its minutes; keys match whatever their case", () => {
    const s = load(TIMED);
    expect(s.slots.map((x) => [x.slug, x.minutes])).toEqual([
      ["joana", 5],
      ["nik", 7],
      ["omar", 10],
      ["woocash", 20],
    ]);
    expect(s.slots.map((x) => [x.half, x.role])).toEqual([
      [1, "spot"],
      [1, "spot"],
      [2, "spot"],
      [2, "headliner"],
    ]);
  });

  test("percent-encoded and plain forms read the same", () => {
    const enc = `show=comedybrew&host=harryf.cks&first=${encodeURIComponent("joana:6,nik")}&second=omar&headliner=woocash&open=${encodeURIComponent("12,")}`;
    const s = load(enc);
    expect(s.slots[0].minutes).toBe(6);
    expect(s.hostSpots).toEqual({ 1: 12 });
  });

  test("an act without an entry keeps the default for its role", () => {
    const s = load(BASE.replace("joana,", "joana:8,"));
    expect(s.slots.map((x) => [x.slug, x.minutes])).toEqual([["joana", 8], ["nik", 5], ["omar", 5], ["woocash", 15]]);
    expect(s.hostSpots).toEqual({});
  });

  test("no minutes, or times=0, is the old behaviour", () => {
    expect(load(BASE).slots.map((x) => x.minutes)).toEqual([5, 5, 5, 15]);
    expect(load(`${BASE}&times=0&shape=brew`).slots.map((x) => x.minutes)).toEqual([5, 5, 5, 15]);
    expect(load(BASE).hostSpots).toEqual({});
    const a = parseLineupLink(BASE, pack)!.action;
    expect(a.acts.every((x) => x.minutes === undefined)).toBe(true);
  });

  test("rubbish entries are skipped, not loaded as zero", () => {
    const s = load("show=comedybrew&host=harryf.cks&first=joana:0,nik&second=omar:0.0&headliner=woocash&open=x,-3,9&mins=joana:9,@1:9");
    expect(s.slots.map((x) => [x.slug, x.minutes])).toEqual([["joana", 5], ["nik", 5], ["omar", 5], ["woocash", 15]]);
    expect(s.hostSpots).toEqual({});
    expect(load(`${BASE}&open=,10`).hostSpots).toEqual({ 2: 10 });
  });

  test("a guest keeps the plain name as typed and gets their minutes (key split at the last colon)", () => {
    const p = parseLineupLink("host=harryf.cks&lineup=nik:7,guest:Bob Smith:5,GUEST:Ann O'Neil:4", pack)!;
    expect(p.action.acts.map((a) => [a.name, a.minutes, a.slug])).toEqual([
      ["Nik", 7, "nik"],
      ["Bob Smith", 5, undefined],
      ["Ann O'Neil", 4, undefined],
    ]);
    expect(p.unknown).toEqual([]);
    const s = reduce(initialState(), p.action, T0);
    expect(s.slots.map((x) => x.minutes)).toEqual([7, 5, 4]);
  });

  test("a guest without minutes has the plain name and the default time; the same guest is placed once", () => {
    const p = parseLineupLink("lineup=guest:Bob Smith,guest:bob smith", pack)!;
    expect(p.action.acts.map((a) => a.name)).toEqual(["Bob Smith"]);
    // a guest whose name is a number is a name, not a time
    expect(parseLineupLink("lineup=guest:007,guest:008:6", pack)!.action.acts.map((a) => [a.name, a.minutes])).toEqual([["007", undefined], ["008", 6]]);
    expect(reduce(initialState(), p.action, T0).slots[0].minutes).toBe(5);
  });
});

describe("host spots (@1, @2)", () => {
  test("are kept in the state, and a new lineup without them clears them", () => {
    const s = load(TIMED);
    expect(s.hostSpots).toEqual({ 1: 12, 2: 10 });
    expect(load(BASE, s).hostSpots).toEqual({});
  });

  test("normalize fills hostSpots for a document saved by an older version", () => {
    const old = structuredClone(load(TIMED)) as Partial<State>;
    delete old.hostSpots;
    expect(normalize(old).hostSpots).toEqual({});
    expect(normalize({ ...old, hostSpots: "x" }).hostSpots).toEqual({});
    expect(normalize(structuredClone(load(TIMED))).hostSpots).toEqual({ 1: 12, 2: 10 });
    expect(initialState().hostSpots).toEqual({});
  });

  test("normalize fills hostOpening; a card saved by an older version has no target", () => {
    const old = structuredClone(run(load(TIMED), [{ type: "screen", screen: "link" }])) as Partial<State>;
    expect(old.hostOpening).toBe(true);
    delete old.hostOpening;
    const s = normalize(old);
    expect(s.hostOpening).toBe(false);
    expect(hostTimer(s)).toBeNull();
    expect(initialState().hostOpening).toBe(false);
  });

  test("reset show keeps them; clear lineup drops them", () => {
    const s = load(TIMED);
    expect(run(s, [{ type: "resetShow" }]).hostSpots).toEqual({ 1: 12, 2: 10 });
    expect(run(s, [{ type: "clearLineup" }]).hostSpots).toEqual({});
  });

  test("the host opening half 1 has a target; the clock runs ok, warn, over from when the card came up", () => {
    const s = reduce(load(TIMED), { type: "screen", screen: "link" }, T0 + 5000);
    const t = hostTimer(s)!;
    expect(t).toEqual({ startedAt: T0 + 5000, limitSec: 720 });
    expect(clock(t, s.defaults.warnSec, t.startedAt + 10 * MIN).phase).toBe("ok");
    expect(clock(t, s.defaults.warnSec, t.startedAt + 11 * MIN + 1).phase).toBe("warn");
    expect(clock(t, s.defaults.warnSec, t.startedAt + 12 * MIN).phase).toBe("over");
  });

  test("no target on other screens, nor between acts", () => {
    let s = load(TIMED);
    expect(hostTimer(s)).toBeNull(); // pre-show
    s = run(s, [{ type: "start" }]);
    expect(hostTimer(s)).toBeNull(); // set
    s = run(s, [{ type: "endSet" }]);
    expect(s.screen).toBe("link");
    expect(hostTimer(s)).toBeNull(); // ordinary link: joana is done, nik is next
    s = run(s, [{ type: "start" }, { type: "endSet" }]);
    expect(hostTimer(s)).toBeNull(); // half 1 over, card still up before the break
    s = run(s, [{ type: "screen", screen: "break" }]);
    expect(hostTimer(s)).toBeNull();
  });

  test("the host opening half 2 has the @2 target", () => {
    let s = run(load(TIMED), [{ type: "screen", screen: "link" }, { type: "start" }, { type: "endSet" }, { type: "start" }, { type: "endSet" }, { type: "screen", screen: "break" }]);
    s = reduce(s, { type: "screen", screen: "link" }, T0 + 90 * MIN);
    expect(s.slots.find((x) => x.id === s.nextId)!.slug).toBe("omar");
    expect(hostTimer(s)).toEqual({ startedAt: T0 + 90 * MIN, limitSec: 600 });
    s = run(s, [{ type: "start" }, { type: "endSet" }], T0 + 100 * MIN);
    expect(hostTimer(s)).toBeNull();
  });

  test("Host tapped during a set, or on a card that followed a set, is not an opening spot", () => {
    // The last set of half 1 is running and Host is tapped in place of END SET.
    let s = run(load(TIMED), [{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "screen", screen: "link" }]);
    expect(s.slots.find((x) => x.id === s.nextId)!.slug).toBe("omar");
    expect(hostTimer(s)).toBeNull();
    // END SET, then Host tapped again before the break.
    s = run(load(TIMED), [{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "endSet" }, { type: "screen", screen: "link" }]);
    expect(hostTimer(s)).toBeNull();
    // After the break the Host button is the opening spot.
    s = run(s, [{ type: "screen", screen: "break" }, { type: "screen", screen: "link" }]);
    expect(hostTimer(s)!.limitSec).toBe(600);
    // Tapping Host again while opening starts the target clock again; it stays a target.
    const again = reduce(s, { type: "screen", screen: "link" }, T0 + 5 * MIN);
    expect(hostTimer(again)).toEqual({ startedAt: T0 + 5 * MIN, limitSec: 600 });
  });

  test("picking a later act as next keeps the opening spot (the opener dropped out)", () => {
    let s = run(load(TIMED), [{ type: "screen", screen: "link" }]);
    s = run(s, [{ type: "setNext", id: s.slots[1].id }]);
    expect(hostTimer(s)!.limitSec).toBe(720);
  });

  test("with no open= nothing changes; a flat show uses its first number only", () => {
    expect(hostTimer(run(load(BASE), [{ type: "screen", screen: "link" }]))).toBeNull();
    expect(hostTimer(run(load(BASE.replace("joana,", "joana:5,")), [{ type: "screen", screen: "link" }]))).toBeNull();
    const flat = run(load("host=harryf.cks&lineup=joana:5,nik:5&open=8"), [{ type: "screen", screen: "link" }]);
    expect(hostTimer(flat)!.limitSec).toBe(480);
  });
});

describe("shape=double", () => {
  const DOUBLE = "show=comedybrew&shape=double&first=joana:30&second=woocash:25&open=10,8";

  test("four slots: X opens, Y long set, break, Y opens, X long set", () => {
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
    const s = load("shape=double&first=joana&second=woocash");
    expect(s.slots.map((x) => x.minutes)).toEqual([5, 15, 5, 15]);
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
        const names = slidesFor(s, pack, T0).flatMap((x) => (x.kind === "person" ? [x.person.name] : []));
        expect(names).toEqual(["Woocash", "Joana"]);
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
    expect(s.slots.map((x) => x.slug)).toEqual(["joana", "woocash"]);
    expect(s.hostSpots).toEqual({ 1: 10 });
    expect(load("shape=double&first=joana,nik&second=woocash").slots.length).toBe(3);
  });
});
