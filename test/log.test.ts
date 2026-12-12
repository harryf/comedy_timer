import { describe, expect, test } from "bun:test";
import { initialState, normalize, reduce, type State } from "../src/core/state";

const T0 = 1_700_000_000_000;
const MIN = 60_000;

function show(): State {
  return reduce(
    initialState(),
    {
      type: "loadLineup",
      show: { slug: "comedybrew", name: "Comedy Brew" },
      hosts: [{ slug: "harry", name: "Harry", handle: "harryf.cks" }],
      acts: [
        { slug: "ann", name: "Ann", handle: "ann", role: "spot", half: 1 },
        { name: "Bob Smith", handle: "", role: "spot", half: 1 },
        { slug: "cy", name: "Cy", handle: "cy", role: "headliner", half: 2 },
      ],
    },
    T0,
  );
}

describe("log of the night (C76)", () => {
  test("a set is logged with who, when it began and when it ended", () => {
    let s = show();
    expect(s.log).toEqual([]);
    s = reduce(s, { type: "start" }, T0 + MIN); // host opens
    s = reduce(s, { type: "start" }, T0 + 10 * MIN); // Ann; ends the host spot
    expect(s.log).toEqual([
      { id: s.slots[0].id, name: "Harry", handle: "harryf.cks", slug: "harry", role: "host", startedAt: T0 + MIN, endedAt: T0 + 10 * MIN },
      { id: s.slots[1].id, name: "Ann", handle: "ann", slug: "ann", role: "spot", startedAt: T0 + 10 * MIN, endedAt: null },
    ]);
    s = reduce(s, { type: "endSet" }, T0 + 16 * MIN);
    expect(s.log[1].endedAt).toBe(T0 + 16 * MIN);
    expect(s.log.filter((e) => e.endedAt === null)).toEqual([]);
  });

  test("a screen button, a reset, a new lineup and a cleared lineup all close the open entry and keep the log", () => {
    const on = reduce(reduce(show(), { type: "start" }, T0), { type: "start" }, T0 + MIN);
    for (const a of [{ type: "screen", screen: "break" }, { type: "resetShow" }, { type: "clearLineup" }] as const) {
      const s = reduce(on, a, T0 + 5 * MIN);
      expect(s.log.length).toBe(2);
      expect(s.log[1]).toMatchObject({ name: "Ann", endedAt: T0 + 5 * MIN });
    }
    const again = reduce(on, { type: "loadLineup", show: { slug: "", name: "X" }, hosts: [], acts: [] }, T0 + 5 * MIN);
    expect(again.log[1]).toMatchObject({ name: "Ann", endedAt: T0 + 5 * MIN });
  });

  test("restarting the clock moves the start of the open entry", () => {
    let s = reduce(reduce(show(), { type: "start" }, T0), { type: "start" }, T0 + MIN);
    s = reduce(s, { type: "restart" }, T0 + 2 * MIN);
    expect(s.log.at(-1)).toMatchObject({ name: "Ann", startedAt: T0 + 2 * MIN, endedAt: null });
    expect(s.log.length).toBe(2);
  });

  test("a guest without a slug and a plain timer", () => {
    let s = show();
    s = reduce(s, { type: "start", id: s.slots[2].id }, T0);
    expect(s.log[0]).toEqual({ id: s.slots[2].id, name: "Bob Smith", handle: "", role: "spot", startedAt: T0, endedAt: null });
    s = reduce(s, { type: "start", id: null }, T0 + MIN); // plain timer: nobody named
    expect(s.log.length).toBe(1);
    expect(s.log[0].endedAt).toBe(T0 + MIN);
  });

  test("entries older than 36 hours fall out, and the log never grows past 200", () => {
    let s = reduce(reduce(show(), { type: "start" }, T0), { type: "endSet" }, T0 + MIN);
    s = reduce(s, { type: "start" }, T0 + 37 * 60 * MIN);
    expect(s.log.map((e) => e.name)).toEqual(["Ann"]);
    for (let i = 0; i < 250; i++) s = reduce(s, { type: "start", id: s.slots[1].id }, T0 + 37 * 60 * MIN + i * 1000);
    expect(s.log.length).toBe(200);
  });

  test("a state saved by an older version reads with an empty log", () => {
    const old = { ...initialState() } as Partial<State>;
    delete old.log;
    expect(normalize(old).log).toEqual([]);
    expect(normalize({ ...old, log: "x" }).log).toEqual([]);
  });
});
