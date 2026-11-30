import { describe, expect, test } from "bun:test";
import { initialState, reduce, type State } from "../src/core/state";
import { parseLineupLink, type Pack } from "../src/core/lineup";
import { commandFor, findSlot, summary } from "../src/core/remote";

const pack: Pack = {
  built: "test",
  comedians: [
    { slug: "harryf.cks", name: "Harry Fücks", handle: "harryf.cks", photo: "" },
    { slug: "joana", name: "Joana", handle: "joana.jokes", photo: "" },
    { slug: "nik", name: "Nik", handle: "nik", photo: "" },
    { slug: "woocash", name: "Woocash", handle: "woocash", photo: "" },
  ],
  shows: [{ slug: "comedybrew", name: "Comedy Brew", hosts: ["harryf.cks"] }],
  events: [],
};
const LINK = "https://inyourfacecomedy.ch/lineup/?show=comedybrew&host=harryf.cks&first=joana,nik&headliner=woocash&type=split";
const T0 = 1_000_000;

// Host spots stand in the running order since v1.5.0 (test/shows.test.ts). These tests are about the acts.
const actsOnly = (s: State): State => s.slots.filter((x) => x.role === "host").reduce((acc, h) => reduce(acc, { type: "removeSlot", id: h.id }, 0), s);

function loaded(): State {
  return actsOnly(reduce(initialState(), parseLineupLink(LINK, pack)!.action, T0));
}

describe("remote: finding an act", () => {
  test("by id, by name fragment, by handle, by position", () => {
    const s = loaded();
    const [joana, nik] = s.slots;
    expect(findSlot(s, joana.id)).toEqual({ slot: joana });
    expect(findSlot(s, "NIK")).toEqual({ slot: nik });
    expect(findSlot(s, "@joana.jokes")).toEqual({ slot: joana });
    expect(findSlot(s, "2")).toEqual({ slot: nik });
  });

  test("an unknown or ambiguous name is an error, never a guess", () => {
    const s = loaded();
    expect("error" in findSlot(s, "zz")).toBe(true);
    const twin = reduce(s, { type: "addSlot", name: "Nikki", handle: "nikki" }, T0);
    expect("error" in findSlot(twin, "nik")).toBe(false); // exact name wins
    expect("error" in findSlot(twin, "ni")).toBe(true);
  });
});

describe("remote: the same person in two slots (double bill)", () => {
  test("a name that is in the lineup twice is refused and the answer names the slot ids", () => {
    const s = reduce(initialState(), parseLineupLink("shape=double&first=joana:30&second=woocash:25&open=10,8", pack)!.action, T0);
    const found = findSlot(s, "joana");
    expect("error" in found && found.error).toContain(s.slots[1].id);
    expect("error" in found && found.error).toContain(s.slots[2].id);
    expect(findSlot(s, s.slots[2].id)).toEqual({ slot: s.slots[2] });
  });
});

describe("remote: commands to actions", () => {
  const s = loaded();
  test("start, end, restart, screens", () => {
    expect(commandFor(["start"], s, pack)).toEqual({ action: { type: "start" } });
    expect(commandFor(["start", "nik"], s, pack)).toEqual({ action: { type: "start", id: s.slots[1].id } });
    expect(commandFor(["timer"], s, pack)).toEqual({ action: { type: "start", id: null } });
    expect(commandFor(["end"], s, pack)).toEqual({ action: { type: "endSet" } });
    expect(commandFor(["restart"], s, pack)).toEqual({ action: { type: "restart" } });
    expect(commandFor(["screen", "break"], s, pack)).toEqual({ action: { type: "screen", screen: "break" } });
    expect("error" in commandFor(["screen", "set"], s, pack)).toBe(true);
  });

  test("time changes take seconds or m:ss, with a sign", () => {
    expect(commandFor(["add", "30"], s, pack)).toEqual({ action: { type: "adjust", deltaSec: 30 } });
    expect(commandFor(["add", "-1:00"], s, pack)).toEqual({ action: { type: "adjust", deltaSec: -60 } });
    expect("error" in commandFor(["add", "soon"], s, pack)).toBe(true);
    expect(commandFor(["minutes", "joana", "7.5"], s, pack)).toEqual({ action: { type: "setMinutes", id: s.slots[0].id, minutes: 7.5 } });
    expect("error" in commandFor(["minutes", "joana", "0"], s, pack)).toBe(true);
  });

  test("next, lineup, touch control", () => {
    expect(commandFor(["next", "woocash"], s, pack)).toEqual({ action: { type: "setNext", id: s.slots[2].id } });
    const lineup = commandFor(["lineup", LINK], s, pack);
    expect("action" in lineup && lineup.action.type).toBe("loadLineup");
    expect("error" in commandFor(["lineup", "https://example.com"], s, pack)).toBe(true);
    expect(commandFor(["touch", "on"], s, pack)).toEqual({ action: { type: "setLocalControl", on: true } });
    expect("error" in commandFor(["dance"], s, pack)).toBe(true);
  });
});

describe("remote: summary", () => {
  test("names the screen, who is on, the clock and the running order", () => {
    const s = reduce(loaded(), { type: "start" }, T0);
    const text = summary(s, T0 + 4 * 60_000 + 10_000);
    expect(text).toContain("Screen: set");
    expect(text).toContain("On stage: Joana");
    expect(text).toContain("4:10 of 5:00 (last minute)");
    expect(text).toMatch(/1\. Joana .*on stage/);
    expect(text).toMatch(/2\. Nik .*next/);
  });
});
