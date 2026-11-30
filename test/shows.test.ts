// How a night runs since v1.5.0: host spots are rows in the running order, started and ended like sets.
import { describe, expect, test } from "bun:test";
import { afterEnd, bigStep, clock, hostSpotLabel, initialState, reduce, stepAction, type Action, type State } from "../src/core/state";
import { parseLineupLink, type Pack } from "../src/core/lineup";
import { slidesFor } from "../src/core/slides";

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
const order = (s: State) => s.slots.map((x) => `${x.role === "host" ? "HOST" : x.name}${x.half}`).join(" ");
const next = (s: State) => s.slots.find((x) => x.id === s.nextId);
const on = (s: State) => s.slots.find((x) => x.id === s.onStage);
const people = (s: State) => slidesFor(s, pack, T0).flatMap((x) => (x.kind === "person" ? [`${x.role}:${x.person.name}`] : []));

describe("host spots in the running order", () => {
  test("a whole night: host opens, acts, the break by itself, host, acts, the end by itself", () => {
    let s = load(BREW);
    expect(order(s)).toBe("HOST1 A11 A21 A31 HOST2 B12 B22");
    expect(s.slots.filter((x) => x.role === "host").map((x) => hostSpotLabel(s, x))).toEqual(["Host opens", "Host, second half"]);
    s = run(s, [{ type: "start" }]);
    expect(on(s)!.role).toBe("host");
    expect(s.timer!.limitSec).toBe(780);
    expect(next(s)!.name).toBe("A1");
    // Starting the first act ends the host spot: one tap, no END SET in between.
    s = run(s, [{ type: "start" }]);
    expect(on(s)!.name).toBe("A1");
    expect(s.slots[0].done).toBe(true);
    s = run(s, [{ type: "endSet" }]);
    expect(s.screen).toBe("link");
    s = run(s, [{ type: "start" }, { type: "endSet" }, { type: "start" }]);
    expect(afterEnd(s)).toBe("break");
    // The last comedian of the first half ends: the break cards come up by themselves.
    s = run(s, [{ type: "endSet" }]);
    expect(s.screen).toBe("break");
    expect(people(s)).toEqual(["act:A1", "act:A2", "act:A3", "host:HARRY"]);
    expect(hostSpotLabel(s, next(s)!)).toBe("Host, second half");
    s = run(s, [{ type: "start" }]);
    expect(s.timer!.limitSec).toBe(720);
    s = run(s, [{ type: "start" }, { type: "endSet" }]);
    expect(s.screen).toBe("link");
    s = run(s, [{ type: "start" }]);
    expect(afterEnd(s)).toBe("end");
    // The last comedian of the show ends: the end card comes up by itself.
    s = run(s, [{ type: "endSet" }]);
    expect(s.screen).toBe("end");
    expect(people(s)).toEqual(["act:B1", "act:B2", "host:HARRY"]);
    expect(s.nextId).toBeNull();
  });

  test("a host spot is retimed, removed and reset like any row; Apply defaults leaves it alone", () => {
    let s = load(BREW);
    const open = s.slots[0];
    s = run(s, [{ type: "setMinutes", id: open.id, minutes: 9 }, { type: "setDefaults", defaults: {}, apply: true }]);
    expect(s.slots[0].minutes).toBe(9);
    expect(s.slots[1].minutes).toBe(5);
    s = run(s, [{ type: "start" }, { type: "resetShow" }]);
    expect(s.slots[0]).toMatchObject({ role: "host", minutes: 9, done: false });
    s = run(s, [{ type: "removeSlot", id: open.id }]);
    expect(order(s)).toBe("A11 A21 A31 HOST2 B12 B22");
    expect(next(s)!.name).toBe("A1");
  });

  test("no host, no host spots; a lineup built by hand has none either", () => {
    expect(order(load("first=a1&second=b1"))).toBe("A11 B12");
    const s = run(initialState(), [{ type: "addSlot", name: "X", handle: "" }, { type: "addSlot", name: "Y", handle: "" }]);
    expect(s.slots.map((x) => x.name)).toEqual(["X", "Y"]);
  });
});

describe("one button runs the night", () => {
  /** Press the big button until the show is over; the list of what it did. */
  const press = (s: State) => {
    const did: string[] = [];
    for (let i = 0; i < 40 && stepAction(s); i++) {
      const step = bigStep(s);
      did.push(step === "start" ? `start ${next(s)!.role === "host" ? "HOST" : next(s)!.name}` : step);
      s = reduce(s, stepAction(s)!, T0 + i);
    }
    return { did, s };
  };

  test("two halves with a host: START and END SET only; break and end come by themselves", () => {
    const { did, s } = press(load(BREW));
    expect(did).toEqual(["start HOST", "start A1", "end", "start A2", "end", "start A3", "end", "start HOST", "start B1", "end", "start B2", "end"]);
    expect(s.screen).toBe("end");
    // Over: a stray press does nothing. Reset show starts the button again.
    expect(bigStep(s)).toBe("over");
    expect(stepAction(s)).toBeNull();
    expect(bigStep(run(s, [{ type: "resetShow" }]))).toBe("start");
  });

  test("the screen after each END SET: host card between acts, break after the first half, end after the last act", () => {
    let s = load(BREW);
    const screens: string[] = [];
    for (let i = 0; i < 30 && stepAction(s); i++) {
      const ending = bigStep(s) === "end";
      s = reduce(s, stepAction(s)!, T0 + i);
      if (ending) screens.push(s.screen);
    }
    expect(screens).toEqual(["link", "link", "break", "link", "end"]);
  });

  test("straight through: no break, the end by itself", () => {
    const { did, s } = press(load("host=harry&lineup=a1:8,a2:8&open=8"));
    expect(did).toEqual(["start HOST", "start A1", "end", "start A2", "end"]);
    expect(s.screen).toBe("end");
  });

  test("double bill, no host: break after the two first half sets, end after the last", () => {
    let s = load("shape=double&first=a1:30&second=b1:25&open=10,8");
    s = run(s, [{ type: "start" }, { type: "endSet" }]);
    expect(s.screen).toBe("link");
    s = run(s, [{ type: "start" }, { type: "endSet" }]);
    expect(s.screen).toBe("break");
    s = run(s, [{ type: "start" }, { type: "endSet" }, { type: "start" }, { type: "endSet" }]);
    expect(s.screen).toBe("end");
  });

  test("an act left in the first half who never went on: no break by itself, the button offers BREAK", () => {
    let s = load(BREW);
    s = run(s, [{ type: "start", id: s.slots[1].id }, { type: "endSet" }, { type: "start", id: s.slots[3].id }, { type: "endSet" }]);
    expect(s.screen).toBe("link"); // A2 is still in the list
    expect(bigStep(s)).toBe("break");
    // Removed before the last set ends, the break comes by itself.
    let r = load(BREW);
    r = run(r, [{ type: "removeSlot", id: r.slots[2].id }, { type: "start", id: r.slots[1].id }, { type: "endSet" }, { type: "start", id: r.slots[3].id }, { type: "endSet" }]);
    expect(r.screen).toBe("break");
  });

  test("off script: a set ended with the Host button still gets BREAK and END SHOW on the big button", () => {
    let s = load(BREW);
    for (const id of [1, 2, 3].map((i) => s.slots[i].id)) s = run(s, [{ type: "start", id }, { type: "screen", screen: "link" }]);
    expect(bigStep(s)).toBe("break");
    s = run(s, [{ type: "screen", screen: "break" }]);
    expect(bigStep(s)).toBe("start");
    for (const id of [5, 6].map((i) => s.slots[i].id)) s = run(s, [{ type: "start", id }, { type: "screen", screen: "link" }]);
    expect(bigStep(s)).toBe("finish");
    expect(bigStep(run(s, [{ type: "screen", screen: "end" }]))).toBe("over");
  });

  test("a lineup loaded before v1.5.2 still has a Host closes row: the end card comes all the same and the button rests", () => {
    let s = load(BREW);
    s = { ...s, slots: [...s.slots, { id: "old", name: "Host", handle: "", minutes: 2, role: "host", half: 2, done: false }] };
    for (const id of [5, 6].map((i) => s.slots[i].id)) s = run(s, [{ type: "start", id }, { type: "endSet" }]);
    expect(s.screen).toBe("link"); // first half acts are still open
    for (const id of [1, 2, 3].map((i) => s.slots[i].id)) s = run(s, [{ type: "start", id }, { type: "endSet" }]);
    expect(s.screen).toBe("end");
    expect(bigStep(s)).toBe("over");
  });

  test("no lineup: the plain timer", () => {
    expect(bigStep(initialState())).toBe("plain");
    expect(stepAction(initialState())).toEqual({ type: "start", id: null });
    expect(bigStep(run(initialState(), [{ type: "start", id: null }]))).toBe("end");
  });
});

describe("a drop-in", () => {
  test("before the show starts an added act goes to the end, ahead of the host's closing spot", () => {
    const s = run(load(BREW), [{ type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("HOST1 A11 A21 A31 HOST2 B12 B22 Walk In2");
    expect(next(s)!.role).toBe("host");
  });

  test("during the host's opening spot, goes into the first half before its last act", () => {
    const s = run(load(BREW), [{ type: "start" }, { type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("HOST1 A11 A21 Walk In1 A31 HOST2 B12 B22");
    expect(s.slots[3].minutes).toBe(5);
    expect(next(s)!.name).toBe("A1");
  });

  test("added while the last act of the half is next: the drop-in goes before them and is next", () => {
    let s = load(BREW);
    s = run(s, [{ type: "start", id: s.slots[1].id }, { type: "endSet" }, { type: "start" }, { type: "endSet" }]);
    expect(next(s)!.name).toBe("A3");
    s = run(s, [{ type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("HOST1 A11 A21 Walk In1 A31 HOST2 B12 B22");
    expect(next(s)!.name).toBe("Walk In");
  });

  test("added while the last act of the half is on stage: goes after them, same half, and is next", () => {
    let s = load(BREW);
    s = run(s, [{ type: "start", id: s.slots[1].id }, { type: "start", id: s.slots[3].id }, { type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("HOST1 A11 A21 A31 Walk In1 HOST2 B12 B22");
  });

  test("added in the second half: before the last act of the show", () => {
    let s = load(BREW);
    s = run(s, [{ type: "start", id: s.slots[5].id }, { type: "addSlot", name: "Walk In", handle: "" }]);
    expect(order(s)).toBe("HOST1 A11 A21 A31 HOST2 B12 Walk In2 B22");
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
