import { describe, expect, test } from "bun:test";
import { clock, cleanHandle, initialState, mmss, reduce, stillMeant, type State } from "../src/core/state";
import { parseLineupLink, type Pack } from "../src/core/lineup";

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

const LINK = "https://inyourfacecomedy.ch/lineup/?show=comedybrew&host=harryf.cks&first=joana,nik&second=omar&headliner=woocash&type=split";
const T0 = 1_000_000;

// Host spots stand in the running order since v1.5.0 (test/shows.test.ts). These tests are about the acts.
const actsOnly = (s: State): State => s.slots.filter((x) => x.role === "host").reduce((acc, h) => reduce(acc, { type: "removeSlot", id: h.id }, 0), s);

function loaded(): State {
  const parsed = parseLineupLink(LINK, pack)!;
  return actsOnly(reduce(initialState(), parsed.action, T0));
}

describe("lineup link (C3)", () => {
  test("parses host, halves and a headliner who closes", () => {
    const p = parseLineupLink(LINK, pack)!;
    expect(p.unknown).toEqual([]);
    expect(p.action.show).toEqual({ slug: "comedybrew", name: "Comedy Brew" });
    expect(p.action.hosts.map((h) => h.name)).toEqual(["Harry Fücks"]);
    expect(p.action.acts.map((a) => [a.slug, a.half, a.role])).toEqual([
      ["joana", 1, "spot"],
      ["nik", 1, "spot"],
      ["omar", 2, "spot"],
      ["woocash", 2, "headliner"],
    ]);
  });

  test("role default times and catalog data land on the slots", () => {
    const s = loaded();
    expect(s.slots.map((x) => x.minutes)).toEqual([5, 5, 5, 15]);
    expect(s.slots[0]).toMatchObject({ name: "Joana", handle: "joana.jokes", photo: "pack/photos/joana.jpg" });
    expect(s.screen).toBe("start");
    expect(s.nextId).toBe(s.slots[0].id);
  });

  test("flat lineup, bare query string, unknown slug kept", () => {
    const p = parseLineupLink("lineup=nik,new-person,joana&host=harryf.cks", pack)!;
    expect(p.action.acts.map((a) => a.name)).toEqual(["Nik", "New Person", "Joana"]);
    expect(p.unknown).toEqual(["new-person"]);
    expect(p.action.acts.every((a) => a.half === 1)).toBe(true);
  });

  test("a host is not also an act; a comedian is placed once", () => {
    const p = parseLineupLink("host=joana&lineup=joana,nik,nik", pack)!;
    expect(p.action.acts.map((a) => a.slug)).toEqual(["nik"]);
  });

  test("garbage gives null", () => {
    expect(parseLineupLink("", pack)).toBeNull();
    expect(parseLineupLink("hello there", pack)).toBeNull();
  });
});

describe("running a show", () => {
  test("start puts the next act on the set screen with its limit (C1)", () => {
    const s = reduce(loaded(), { type: "start" }, T0 + 500);
    expect(s.screen).toBe("set");
    expect(s.onStage).toBe(s.slots[0].id);
    expect(s.timer).toEqual({ startedAt: T0 + 500, limitSec: 300 });
    expect(s.nextId).toBe(s.slots[1].id);
  });

  test("endSet marks done, shows the host card, keeps next (C4)", () => {
    let s = reduce(loaded(), { type: "start" }, T0);
    s = reduce(s, { type: "endSet" }, T0 + 400_000);
    expect(s.screen).toBe("link");
    expect(s.screenSince).toBe(T0 + 400_000);
    expect(s.slots[0].done).toBe(true);
    expect(s.onStage).toBeNull();
    expect(s.timer).toBeNull();
    expect(s.nextId).toBe(s.slots[1].id);
  });

  test("a whole show is start, end, start, end", () => {
    let s = loaded();
    for (let i = 0; i < 4; i++) {
      s = reduce(s, { type: "start" }, T0 + i);
      expect(s.onStage).toBe(s.slots[i].id);
      s = reduce(s, { type: "endSet" }, T0 + i);
    }
    expect(s.slots.every((x) => x.done)).toBe(true);
    expect(s.nextId).toBeNull();
  });

  test("starting another act while one is on finishes the first", () => {
    let s = reduce(loaded(), { type: "start" }, T0);
    s = reduce(s, { type: "start", id: s.slots[2].id }, T0 + 9);
    expect(s.slots[0].done).toBe(true);
    expect(s.onStage).toBe(s.slots[2].id);
    expect(s.nextId).toBe(s.slots[3].id);
  });

  test("picking a done act as next brings it back", () => {
    let s = reduce(loaded(), { type: "start" }, T0);
    s = reduce(s, { type: "endSet" }, T0);
    s = reduce(s, { type: "setNext", id: s.slots[0].id }, T0);
    expect(s.slots[0].done).toBe(false);
    expect(s.nextId).toBe(s.slots[0].id);
  });

  test("basic timer: no lineup, default time, restart to zero (C5)", () => {
    let s = reduce(initialState(), { type: "setDefaults", defaults: { basic: 7 } }, T0);
    s = reduce(s, { type: "start" }, T0);
    expect(s.screen).toBe("set");
    expect(s.onStage).toBeNull();
    expect(s.timer).toEqual({ startedAt: T0, limitSec: 420 });
    s = reduce(s, { type: "restart" }, T0 + 99_000);
    expect(s.timer!.startedAt).toBe(T0 + 99_000);
    s = reduce(s, { type: "endSet" }, T0 + 100_000);
    expect(s.screen).toBe("idle");
  });

  test("time override changes the slot and the running limit (C6)", () => {
    let s = reduce(loaded(), { type: "setMinutes", id: "s2", minutes: 8 }, T0);
    expect(s.slots[1].minutes).toBe(8);
    s = reduce(s, { type: "start" }, T0);
    s = reduce(s, { type: "setMinutes", id: s.onStage!, minutes: 10 }, T0);
    expect(s.timer!.limitSec).toBe(600);
    s = reduce(s, { type: "adjust", deltaSec: 60 }, T0);
    expect(s.timer!.limitSec).toBe(660);
    expect(s.slots[0].minutes).toBe(11);
  });

  test("defaults can be applied to acts still to come only", () => {
    let s = reduce(loaded(), { type: "start" }, T0);
    s = reduce(s, { type: "setDefaults", defaults: { spot: 7, headliner: 20 }, apply: true }, T0);
    expect(s.slots.map((x) => x.minutes)).toEqual([5, 7, 7, 20]);
  });

  test("screens: break ends a running set; undo is a plain state swap (C22)", () => {
    const before = reduce(loaded(), { type: "start" }, T0);
    const after = reduce(before, { type: "screen", screen: "break" }, T0 + 5);
    expect(after.screen).toBe("break");
    expect(after.timer).toBeNull();
    expect(before.timer).toEqual({ startedAt: T0, limitSec: 300 }); // reduce never mutates its input
  });

  test("edit, add, remove, move (C20)", () => {
    let s = loaded();
    s = reduce(s, { type: "editSlot", id: "s1", name: "Joana B", handle: "https://instagram.com/jb/" }, T0);
    expect(s.slots[0]).toMatchObject({ name: "Joana B", handle: "jb" });
    s = reduce(s, { type: "addSlot", name: "Walk In", handle: "@walkin" }, T0);
    expect(s.slots.at(-1)).toMatchObject({ name: "Walk In", handle: "walkin", minutes: 5, half: 2 });
    s = reduce(s, { type: "moveSlot", id: "s1", dir: 1 }, T0);
    expect(s.slots.map((x) => x.id).slice(0, 2)).toEqual(["s2", "s1"]);
    s = reduce(s, { type: "moveSlot", id: "s1", dir: 1 }, T0); // crosses the interval
    expect(s.slots.find((x) => x.id === "s1")!.half).toBe(2);
    s = reduce(s, { type: "removeSlot", id: "s2" }, T0);
    expect(s.slots.map((x) => x.name)).toEqual(["Joana B", "Omar", "Woocash", "Walk In"]);
    expect(s.nextId).toBe("s1");
  });
});

describe("clock (C2)", () => {
  const timer = { startedAt: T0, limitSec: 300 };
  test("phases", () => {
    expect(clock(timer, 60, T0 + 239_999).phase).toBe("ok");
    expect(clock(timer, 60, T0 + 240_000).phase).toBe("warn");
    expect(clock(timer, 60, T0 + 299_999).phase).toBe("warn");
    expect(clock(timer, 60, T0 + 300_000).phase).toBe("over");
  });
  test("one short flash as the last minute starts", () => {
    expect(clock(timer, 60, T0 + 239_000).flash).toBe(false);
    expect(clock(timer, 60, T0 + 240_100).flash).toBe(true);
    expect(clock(timer, 60, T0 + 242_000).flash).toBe(false);
    expect(clock(timer, 60, T0 + 300_100).flash).toBe(false);
  });
  test("keeps counting past the limit", () => {
    const c = clock(timer, 60, T0 + 383_000);
    expect(c.elapsedSec).toBe(383);
    expect(c.overSec).toBe(83);
    expect(mmss(c.elapsedSec)).toBe("6:23");
  });
  test("a one minute set has no warning", () => {
    const c = clock({ startedAt: T0, limitSec: 60 }, 60, T0 + 1000);
    expect(c.phase).toBe("ok");
    expect(c.flash).toBe(false);
  });
});

test("cleanHandle", () => {
  expect(cleanHandle("https://instagram.com/adoniscomedy_")).toBe("adoniscomedy_");
  expect(cleanHandle("@harryf.cks")).toBe("harryf.cks");
  expect(cleanHandle("")).toBe("");
});

describe("reset show (start over after a test run)", () => {
  test("every act is open again, nothing runs, pre-show screen; lineup and minutes stay", () => {
    let s = loaded();
    s = reduce(s, { type: "setMinutes", id: s.slots[1].id, minutes: 9 }, T0);
    s = reduce(s, { type: "start" }, T0);
    s = reduce(s, { type: "endSet" }, T0 + 60_000);
    s = reduce(s, { type: "screen", screen: "break" }, T0 + 70_000);
    s = reduce(s, { type: "start" }, T0 + 80_000);
    const r = reduce(s, { type: "resetShow" }, T0 + 90_000);
    expect(r.slots.map((x) => x.done)).toEqual(s.slots.map(() => false));
    expect(r.slots.map((x) => x.id)).toEqual(s.slots.map((x) => x.id));
    expect(r.slots[1].minutes).toBe(9);
    expect(r.show).toEqual(s.show);
    expect(r.hosts).toEqual(s.hosts);
    expect(r.onStage).toBeNull();
    expect(r.timer).toBeNull();
    expect(r.seenAtBreak).toEqual([]);
    expect(r.nextId).toBe(r.slots[0].id);
    expect(r.screen).toBe("start");
    expect(r.screenSince).toBe(T0 + 90_000);
  });
});

describe("a tap that lost the race to another phone", () => {
  const acts = ["Ann", "Bob", "Cy"].map((name) => ({ name, handle: "", role: "spot" as const, half: 1 as const }));
  const seen = reduce(initialState(), { type: "loadLineup", show: { slug: "", name: "X" }, hosts: [], acts }, 0);

  test("a step is dropped when the stage changed meanwhile", () => {
    const fresh = reduce(seen, { type: "start" }, 1000);
    expect(stillMeant({ type: "start" }, seen, fresh)).toBe(false);
    expect(stillMeant({ type: "screen", screen: "break" }, seen, fresh)).toBe(false);
    const ended = reduce(fresh, { type: "endSet" }, 2000);
    expect(stillMeant({ type: "endSet" }, fresh, ended)).toBe(false);
    expect(stillMeant({ type: "restart" }, fresh, ended)).toBe(false);
    expect(stillMeant({ type: "adjust", deltaSec: 60 }, fresh, ended)).toBe(false);
  });

  test("a step stays when the other phone only edited the lineup", () => {
    const fresh = reduce(seen, { type: "setMinutes", id: seen.slots[2].id, minutes: 9 }, 1000);
    expect(stillMeant({ type: "start" }, seen, fresh)).toBe(true);
  });

  test("an edit by id stays whatever happened on stage", () => {
    const fresh = reduce(seen, { type: "start" }, 1000);
    expect(stillMeant({ type: "setMinutes", id: seen.slots[2].id, minutes: 9 }, seen, fresh)).toBe(true);
    expect(stillMeant({ type: "addSlot", name: "Di", handle: "" }, seen, fresh)).toBe(true);
  });

  test("moving a row is dropped when the order changed under it", () => {
    const fresh = reduce(seen, { type: "moveSlot", id: seen.slots[1].id, dir: 1 }, 1000);
    expect(stillMeant({ type: "moveSlot", id: seen.slots[1].id, dir: 1 }, seen, fresh)).toBe(false);
  });
});
