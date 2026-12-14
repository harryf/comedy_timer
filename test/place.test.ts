// Where the show stands after a jump: a cue or a start that lands in the middle of the lineup
// leaves the rows above it behind (C102, C103, C104), and an act added at a chosen place (C105).
import { describe, expect, test } from "bun:test";
import { bigStep, cueStep, initialState, reduce, type CueName, type Person, type State } from "../src/core/state";

const harry: Person = { name: "Harry", handle: "harry" };
const act = (name: string, half: 1 | 2) => ({ name, handle: "", role: "spot" as const, half });
const load = (hosts: Person[], acts: ReturnType<typeof act>[]): State => reduce(initialState(), { type: "loadLineup", show: { slug: "x", name: "X" }, hosts, acts }, 0);
/** Host, Ann, Bob | Host, Cy, Di */
const twoHalves = () => load([harry], [act("Ann", 1), act("Bob", 1), act("Cy", 2), act("Di", 2)]);

let n = 0;
let clock = 1_000_000;
const cue = (s: State, name: CueName): State => reduce(s, { type: "cue", cue: name, id: `p${++n}` }, (clock += 10_000));
const label = (s: State, id: string | null) => {
  const x = s.slots.find((y) => y.id === id);
  return x ? (x.role === "host" ? `Host ${x.half}` : x.name) : null;
};
const next = (s: State) => label(s, s.nextId);
const on = (s: State) => label(s, s.onStage);
const done = (s: State) => s.slots.filter((x) => x.done).map((x) => label(s, x.id));
const order = (s: State) => s.slots.map((x) => label(s, x.id));
const id = (s: State, name: string) => s.slots.find((x) => label(s, x.id) === name)!.id;

describe("the break closes the first half (C102)", () => {
  test("a show reset by mistake: the break cue puts the show at the break, the second half is next", () => {
    let s = twoHalves();
    for (const c of ["open", "next", "next", "next", "next"] as const) s = cue(s, c);
    expect(s.screen).toBe("break");
    s = cue(s, "preshow");
    expect([s.screen, next(s), done(s)]).toEqual(["start", "Host 1", []]);
    s = cue(s, "break");
    expect(s.screen).toBe("break");
    expect(done(s)).toEqual(["Host 1", "Ann", "Bob"]);
    expect(next(s)).toBe("Host 2");
    expect(bigStep(s)).toBe("start");
    s = cue(s, "restart");
    expect(on(s)).toBe("Host 2");
    s = cue(s, "next");
    expect(on(s)).toBe("Cy");
    s = cue(s, "next");
    s = cue(s, "next");
    expect(on(s)).toBe("Di");
    s = cue(s, "next");
    expect([s.screen, bigStep(s)]).toEqual(["end", "over"]);
  });

  test("the Break button on a phone does the same", () => {
    const s = reduce(twoHalves(), { type: "screen", screen: "break" }, 5);
    expect([next(s), done(s)]).toEqual(["Host 2", ["Host 1", "Ann", "Bob"]]);
  });

  test("an act left in the first half is left behind, the set on the clock is ended", () => {
    let s = twoHalves();
    s = cue(s, "open");
    s = cue(s, "next");
    expect(on(s)).toBe("Ann");
    s = cue(s, "break");
    expect([s.screen, on(s), next(s)]).toEqual(["break", null, "Host 2"]);
    expect(done(s)).toEqual(["Host 1", "Ann", "Bob"]);
  });

  test("in the second half a break cue takes nobody out of the list", () => {
    let s = twoHalves();
    for (const c of ["open", "next", "next", "next", "next", "restart", "next"] as const) s = cue(s, c);
    expect(on(s)).toBe("Cy");
    s = cue(s, "break");
    expect(next(s)).toBe("Di");
    expect(done(s)).toEqual(["Host 1", "Ann", "Bob", "Host 2", "Cy"]);
  });

  test("a lineup with no interval: the break is only a screen", () => {
    let s = load([harry], [act("Ann", 1), act("Bob", 1)]);
    s = cue(s, "break");
    expect([s.screen, next(s), done(s)]).toEqual(["break", "Host 1", []]);
  });

  test("the host's return on a reset show starts the second half, not the first", () => {
    let s = twoHalves();
    s = cue(s, "restart");
    expect(on(s)).toBe("Host 2");
    expect(done(s)).toEqual(["Host 1", "Ann", "Bob"]);
  });

  test("the host's return in a running first half is still only the host card", () => {
    let s = twoHalves();
    s = cue(s, "open");
    s = cue(s, "next");
    s = cue(s, "next");
    expect(s.screen).toBe("link");
    const step = cueStep(s, "restart", clock + 10_000);
    expect(step).toEqual({ why: "already" });
  });

  test("with no host (double bill) the break leaves the opener of the second half next", () => {
    let s = load([], [act("Ann", 1), act("Bob", 1), act("Cy", 2)]);
    s = cue(s, "break");
    expect([next(s), done(s)]).toEqual(["Cy", ["Ann", "Bob"]]);
  });
});

describe("a show that starts in the middle goes on from there (C103)", () => {
  test("after a reset, starting Bob leaves the rows above behind: his set ends in the break", () => {
    let s = twoHalves();
    s = reduce(s, { type: "setNext", id: id(s, "Bob") }, 1);
    expect(done(s)).toEqual([]);
    s = reduce(s, { type: "start" }, 2);
    expect([on(s), next(s)]).toEqual(["Bob", "Host 2"]);
    expect(done(s)).toEqual(["Host 1", "Ann"]);
    s = reduce(s, { type: "endSet" }, 3);
    expect([s.screen, next(s)]).toEqual(["break", "Host 2"]);
  });

  test("starting in the second half leaves the whole first half behind", () => {
    let s = twoHalves();
    s = reduce(s, { type: "start", id: id(s, "Di") }, 2);
    expect(done(s)).toEqual(["Host 1", "Ann", "Bob", "Host 2", "Cy"]);
    s = reduce(s, { type: "endSet" }, 3);
    expect([s.screen, bigStep(s)]).toEqual(["end", "over"]);
  });

  test("the first row started first leaves nothing behind", () => {
    const s = reduce(twoHalves(), { type: "start" }, 2);
    expect([on(s), done(s)]).toEqual(["Host 1", []]);
  });

  test("A17: in a running show a jump is a change of order: the act passed over stays open", () => {
    let s = twoHalves();
    s = reduce(s, { type: "start" }, 1);
    s = reduce(s, { type: "start", id: id(s, "Bob") }, 2);
    expect(done(s)).toEqual(["Host 1"]);
    s = reduce(s, { type: "endSet" }, 3);
    // Ann has not been on: no break by itself, the button offers it (as before this rule).
    expect([s.screen, bigStep(s)]).toEqual(["link", "break"]);
    expect(done(s)).toEqual(["Host 1", "Bob"]);
  });
});

describe("an act added at a chosen place (C105)", () => {
  const add = (s: State, after?: string | null) => reduce(s, { type: "addSlot", name: "Zed", handle: "", ...(after === undefined ? {} : { after }) }, 9);

  test("after a row: it stands right behind it, in that row's half", () => {
    let s = twoHalves();
    s = add(s, id(s, "Ann"));
    expect(order(s)).toEqual(["Host 1", "Ann", "Zed", "Bob", "Host 2", "Cy", "Di"]);
    expect(s.slots.find((x) => x.name === "Zed")!.half).toBe(1);
    s = add(twoHalves(), id(twoHalves(), "Host 2"));
    expect(order(s)).toEqual(["Host 1", "Ann", "Bob", "Host 2", "Zed", "Cy", "Di"]);
    expect(s.slots.find((x) => x.name === "Zed")!.half).toBe(2);
  });

  test("after the last row of the first half it closes that half", () => {
    let s = twoHalves();
    s = add(s, id(s, "Bob"));
    expect(order(s)).toEqual(["Host 1", "Ann", "Bob", "Zed", "Host 2", "Cy", "Di"]);
    expect(s.slots.find((x) => x.name === "Zed")!.half).toBe(1);
  });

  test("at the top before the show: it is first and next", () => {
    const s = add(twoHalves(), null);
    expect(order(s)[0]).toBe("Zed");
    expect(next(s)).toBe("Zed");
  });

  test("after the act on stage: it is next", () => {
    let s = twoHalves();
    s = reduce(s, { type: "start" }, 1);
    s = reduce(s, { type: "start" }, 2);
    expect([on(s), next(s)]).toEqual(["Ann", "Bob"]);
    s = add(s, id(s, "Ann"));
    expect(next(s)).toBe("Zed");
  });

  test("further down the list the next act stays the next act", () => {
    let s = twoHalves();
    s = reduce(s, { type: "start" }, 1);
    s = add(s, id(s, "Cy"));
    expect(next(s)).toBe("Ann");
    expect(order(s)).toEqual(["Host 1", "Ann", "Bob", "Host 2", "Cy", "Zed", "Di"]);
  });

  test("a row that is gone: the act goes where it would without a place", () => {
    const s = add(twoHalves(), "s999");
    expect(order(s)).toEqual(order(add(twoHalves())));
  });

  test("with no place named nothing changes: a drop-in joins the running half before its closer", () => {
    let s = twoHalves();
    s = reduce(s, { type: "start" }, 1);
    s = add(s);
    expect(order(s)).toEqual(["Host 1", "Ann", "Zed", "Bob", "Host 2", "Cy", "Di"]);
  });
});
