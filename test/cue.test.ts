// Cues from the soundboard: what each moment does from every place in a show (C88, C89, A13).
import { describe, expect, test } from "bun:test";
import { cueStep, initialState, normalize, reduce, stillMeant, type Action, type CueName, type Person, type State } from "../src/core/state";

const harry: Person = { name: "Harry", handle: "harry" };
const act = (name: string, half: 1 | 2) => ({ name, handle: "", role: "spot" as const, half });
const load = (hosts: Person[], acts: ReturnType<typeof act>[]): State => reduce(initialState(), { type: "loadLineup", show: { slug: "x", name: "X" }, hosts, acts }, 0);
const twoHalves = () => load([harry], [act("Ann", 1), act("Bob", 1), act("Cy", 2), act("Di", 2)]);

let n = 0;
let clock = 1_000_000;
/** Send a cue as a fresh press, 10 s after the last one. */
const cue = (s: State, name: CueName): State => reduce(s, { type: "cue", cue: name, id: `c${++n}` }, (clock += 10_000));
const on = (s: State) => {
  const x = s.slots.find((y) => y.id === s.onStage);
  return x ? (x.role === "host" ? "Host" : x.name) : null;
};
const why = (s: State, name: CueName) => {
  const step = cueStep(s, name, clock + 10_000);
  return "why" in step ? step.why : null;
};

describe("a whole night from the soundboard (C88, C89)", () => {
  test("two halves with a host: open, next as a toggle, break by itself, restart, end by itself", () => {
    let s = twoHalves();
    s = cue(s, "open");
    expect([s.screen, on(s)]).toEqual(["set", "Host"]);
    s = cue(s, "next");
    expect([s.screen, on(s)]).toEqual(["set", "Ann"]);
    s = cue(s, "next");
    expect([s.screen, on(s)]).toEqual(["link", null]);
    s = cue(s, "next");
    expect(on(s)).toBe("Bob");
    s = cue(s, "next");
    // The last act of the first half ends: the break cards come up by themselves.
    expect(s.screen).toBe("break");
    expect(why(s, "break")).toBe("already");
    const since = s.screenSince;
    expect(cue(s, "break").screenSince).toBe(since);
    s = cue(s, "restart");
    expect([s.screen, on(s), s.slots.find((x) => x.id === s.onStage)!.half]).toEqual(["set", "Host", 2]);
    s = cue(s, "next");
    expect(on(s)).toBe("Cy");
    s = cue(s, "next");
    s = cue(s, "next");
    expect(on(s)).toBe("Di");
    s = cue(s, "next");
    expect(s.screen).toBe("end");
    expect(why(s, "end")).toBe("already");
    expect(why(s, "next")).toBe("nothing");
    expect(s.slots.every((x) => x.done)).toBe(true);
    expect(s.log.map((e) => e.name)).toEqual(["Harry", "Ann", "Bob", "Harry", "Cy", "Di"]);
  });

  test("preshow puts the show back to the top with the same lineup, and does nothing when it is there", () => {
    let s = twoHalves();
    expect(why(s, "preshow")).toBe("already");
    s = cue(cue(cue(s, "open"), "next"), "next");
    const rows = s.slots.map((x) => [x.name, x.minutes]);
    s = cue(s, "preshow");
    expect([s.screen, s.onStage, s.timer]).toEqual(["start", null, null]);
    expect(s.slots.some((x) => x.done)).toBe(false);
    expect(s.slots.map((x) => [x.name, x.minutes])).toEqual(rows);
    expect(s.nextId).toBe(s.slots[0].id);
    // The log of the night survives a reset.
    expect(s.log.length).toBe(2);
  });

  test("open only opens: once the show has begun it does nothing", () => {
    let s = cue(twoHalves(), "open");
    expect(why(s, "open")).toBe("begun");
    s = cue(cue(s, "next"), "next");
    expect(why(s, "open")).toBe("begun");
  });

  test("restart while a set is on the clock does nothing; the break playlist while an act is on ends the set", () => {
    let s = cue(cue(twoHalves(), "open"), "next");
    expect(why(s, "restart")).toBe("running");
    s = cue(s, "break");
    expect([s.screen, s.onStage]).toEqual(["break", null]);
    expect(s.slots.find((x) => x.name === "Ann")!.done).toBe(true);
  });

  test("the end playlist while an act is on ends the set and shows the thank you card", () => {
    let s = cue(cue(twoHalves(), "open"), "next");
    s = cue(s, "end");
    expect([s.screen, s.onStage, s.timer]).toEqual(["end", null, null]);
  });

  test("straight through, a lineup made by hand with a host but no host rows: open and restart show the host card", () => {
    let s = reduce(initialState(), { type: "setHost", name: "Harry", handle: "" }, 0);
    for (const name of ["Ann", "Bob"]) s = reduce(s, { type: "addSlot", name, handle: "" }, 0);
    s = cue(s, "open");
    expect([s.screen, s.onStage]).toEqual(["link", null]);
    expect(why(s, "restart")).toBe("already");
    s = cue(s, "next");
    expect(on(s)).toBe("Ann");
    s = cue(s, "next");
    expect(s.screen).toBe("link");
    s = cue(s, "next");
    s = cue(s, "next");
    expect(s.screen).toBe("end");
  });

  test("double bill, no host: open starts the act who opens, restart the one who opens the second half", () => {
    let s = load([], [act("X", 1), act("Y", 1), act("Y", 2), act("X", 2)]);
    s = cue(s, "open");
    expect(on(s)).toBe("X");
    s = cue(s, "next");
    s = cue(s, "next");
    expect(on(s)).toBe("Y");
    s = cue(s, "next");
    expect(s.screen).toBe("break");
    s = cue(s, "restart");
    expect([on(s), s.slots.find((x) => x.id === s.onStage)!.half]).toEqual(["Y", 2]);
  });

  test("no lineup: next starts and stops the plain timer, open and restart do nothing", () => {
    let s = initialState();
    expect(why(s, "open")).toBe("lineup");
    expect(why(s, "restart")).toBe("lineup");
    expect(why(s, "preshow")).toBe("already");
    s = cue(s, "next");
    expect([s.screen, s.onStage, s.timer?.limitSec]).toEqual(["set", null, 300]);
    s = cue(s, "next");
    expect([s.screen, s.timer]).toEqual(["idle", null]);
  });

  test("a set ended by a screen button: next still starts the next act", () => {
    let s = cue(cue(twoHalves(), "open"), "next");
    s = reduce(s, { type: "screen", screen: "link" }, clock);
    s = cue(s, "next");
    expect(on(s)).toBe("Bob");
  });
});

describe("one press never steps the show twice (A13)", () => {
  test("the same id sent again changes nothing", () => {
    const a: Action = { type: "cue", cue: "next", id: "same" };
    const once = reduce(cue(twoHalves(), "open"), a, 5_000_000);
    expect(on(once)).toBe("Ann");
    const twice = reduce(once, a, 5_060_000);
    expect(twice).toEqual(once);
    expect(cueStep(once, "next", 5_060_000, "same")).toEqual({ why: "repeat" });
  });

  test("a second next inside 2 s is the same press; after 2 s it is the next one", () => {
    const s = reduce(cue(twoHalves(), "open"), { type: "cue", cue: "next", id: "a" }, 5_000_000);
    expect(reduce(s, { type: "cue", cue: "next", id: "b" }, 5_001_500)).toEqual(s);
    expect(cueStep(s, "next", 5_001_500, "b")).toEqual({ why: "soon" });
    expect(reduce(s, { type: "cue", cue: "next", id: "b" }, 5_002_500).screen).toBe("link");
    // Another cue is not held up by the toggle's guard.
    expect(reduce(s, { type: "cue", cue: "break", id: "b" }, 5_000_500).screen).toBe("break");
  });

  test("a cue that lost the race to a phone tap is not made again on the changed stage", () => {
    const seen = cue(twoHalves(), "open");
    const fresh = reduce(seen, { type: "start" }, clock);
    expect(stillMeant({ type: "cue", cue: "next", id: "z" }, seen, fresh)).toBe(false);
    expect(stillMeant({ type: "cue", cue: "next", id: "z" }, seen, reduce(seen, { type: "setShowName", name: "Y" }, clock))).toBe(true);
  });

  test("a state saved before v1.8.0 reads with no last cue", () => {
    const old = JSON.parse(JSON.stringify(twoHalves()));
    delete old.cue;
    expect(normalize(old).cue).toBeNull();
  });
});
