// Changes after walking the four show shapes through the timer (30 Nov 2026).
import { describe, expect, test } from "bun:test";
import { clock, hostSpotAhead, hostTimer, initialState, reduce, type Action, type State } from "../src/core/state";
import { parseLineupLink, type Pack } from "../src/core/lineup";

const pack: Pack = {
  built: "test",
  comedians: ["harry", "a1", "a2", "a3", "b1", "b2"].map((n) => ({ slug: n, name: n.toUpperCase(), handle: n, photo: "" })),
  shows: [],
  events: [],
};
const BREW = "host=harry&first=a1:7,a2:5,a3:7&second=b1:10,b2:15&shape=brew&open=13,12";
const T0 = 1_000_000;
const load = (link: string) => reduce(initialState(), parseLineupLink(link, pack)!.action, T0);
const run = (s: State, actions: Action[]) => actions.reduce((acc, a, i) => reduce(acc, a, T0 + i), s);
const order = (s: State) => s.slots.map((x) => `${x.name}${x.half}`).join(" ");

describe("host spot", () => {
  test("the target survives an opener who is skipped by picking the next name", () => {
    let s = run(load(BREW), [{ type: "screen", screen: "link" }]);
    s = run(s, [{ type: "setNext", id: s.slots[1].id }]);
    expect(hostTimer(s)!.limitSec).toBe(780);
  });

  test("hostSpotAhead says what the Host button would start: the target when it opens a half, else nothing", () => {
    let s = load(BREW);
    expect(hostSpotAhead(s)).toBe(13);
    s = run(s, [{ type: "screen", screen: "link" }]);
    expect(hostSpotAhead(s)).toBe(13); // already up: a second tap starts it again
    s = run(s, [{ type: "start" }]);
    expect(hostSpotAhead(s)).toBeNull();
    s = run(s, [{ type: "endSet" }]);
    expect(hostSpotAhead(s)).toBeNull();
    s = run(s, [{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "endSet" }, { type: "screen", screen: "break" }]);
    expect(hostSpotAhead(s)).toBe(12);
    expect(hostSpotAhead(load("host=harry&first=a1,a2"))).toBeNull();
  });
});

describe("a drop-in", () => {
  test("before the show starts an added act goes to the end, so a lineup built by hand keeps its order", () => {
    const s = run(load(BREW), [{ type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("A11 A21 A31 B12 B22 Walk In2");
  });

  test("once the show runs, goes into the half now running, before its closer", () => {
    let s = run(load(BREW), [{ type: "start" }, { type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("A11 A21 Walk In1 A31 B12 B22");
    expect(s.slots[2].minutes).toBe(5);
    expect(s.slots.find((x) => x.id === s.nextId)!.name).toBe("A2");
  });

  test("added while the closer is next: the drop-in goes before the closer and is next", () => {
    let s = run(load(BREW), [{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "endSet" }]);
    expect(s.slots.find((x) => x.id === s.nextId)!.name).toBe("A3");
    s = run(s, [{ type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("A11 A21 Walk In1 A31 B12 B22");
    expect(s.slots.find((x) => x.id === s.nextId)!.name).toBe("Walk In");
  });

  test("added while the closer of the half is on stage: goes after them, same half", () => {
    let s = load(BREW);
    s = run(s, [{ type: "start", id: s.slots[0].id }, { type: "start", id: s.slots[2].id }, { type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("A11 A21 A31 Walk In1 B12 B22");
  });

  test("added in the second half: before the closer of the show", () => {
    let s = load(BREW);
    s = run(s, [{ type: "start", id: s.slots[3].id }, { type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("A11 A21 A31 B12 Walk In2 B22");
  });
});

describe("warning on long sets", () => {
  const phaseAt = (limitMin: number, min: number, sec = 0) => clock({ startedAt: 0, limitSec: limitMin * 60 }, 60, (min * 60 + sec) * 1000).phase;
  test("a set of 20 minutes or more turns yellow with five minutes left", () => {
    expect(phaseAt(30, 24, 59)).toBe("ok");
    expect(phaseAt(30, 25)).toBe("warn");
    expect(phaseAt(30, 30)).toBe("over");
    expect(phaseAt(20, 15)).toBe("warn");
    expect(clock({ startedAt: 0, limitSec: 1800 }, 60, 25 * 60_000 + 500).flash).toBe(true);
  });
  test("shorter sets keep the last minute; warning switched off stays off", () => {
    expect(phaseAt(15, 13, 59)).toBe("ok");
    expect(phaseAt(15, 14)).toBe("warn");
    expect(phaseAt(5, 3, 59)).toBe("ok");
    expect(phaseAt(5, 4)).toBe("warn");
    expect(clock({ startedAt: 0, limitSec: 1800 }, 0, 29 * 60_000).phase).toBe("ok");
  });
});
