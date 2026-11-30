// The laptop remote (tools/remote.ts) speaks in short commands. This turns a
// command into the same Action the host page would dispatch, and the state into
// a few lines of text. Pure: no network, no files.

import { clock, minutesLabel, mmss, type Action, type Slot, type State } from "./state";
import { parseLineupLink, type Pack } from "./lineup";

export type Found = { slot: Slot } | { error: string };
export type Command = { action: Action } | { error: string };

const SCREENS = ["idle", "start", "link", "break", "end"] as const;

/** An act by id (s3), running order position (3), handle (@nik) or name; ambiguous names are refused. */
export function findSlot(s: State, query: string): Found {
  const q = query.trim().toLowerCase().replace(/^@/, "");
  if (!q) return { error: "Which act? Give a name, handle, position or id." };
  const byId = s.slots.find((x) => x.id === q);
  if (byId) return { slot: byId };
  if (/^\d+$/.test(q)) {
    const at = s.slots[Number(q) - 1];
    return at ? { slot: at } : { error: `No act at position ${q} (${s.slots.length} in the lineup).` };
  }
  const exact = s.slots.filter((x) => x.name.toLowerCase() === q || x.handle.toLowerCase() === q);
  if (exact.length === 1) return { slot: exact[0] };
  const partial = s.slots.filter((x) => x.name.toLowerCase().includes(q) || x.handle.toLowerCase().includes(q));
  if (partial.length === 1) return { slot: partial[0] };
  if (partial.length === 0) return { error: `No act matches "${query}".` };
  // The same person can be in two slots (double bill): the ids tell them apart.
  return { error: `"${query}" matches ${partial.map((x) => `${x.name} (${x.id})`).join(", ")}. Be more specific or give the id.` };
}

/** "30", "-30", "+1:30", "-1:00" as seconds; null when it is not a time. */
function seconds(raw: string | undefined): number | null {
  const m = (raw ?? "").trim().match(/^([+-]?)(?:(\d+):)?(\d+)$/);
  if (!m) return null;
  const total = m[2] !== undefined ? Number(m[2]) * 60 + Number(m[3]) : Number(m[3]);
  return m[1] === "-" ? -total : total;
}

export function commandFor(args: string[], s: State, pack: Pack): Command {
  const [verb, ...rest] = args;
  const arg = rest.join(" ");
  const withSlot = (make: (slot: Slot) => Action): Command => {
    const found = findSlot(s, arg);
    return "slot" in found ? { action: make(found.slot) } : found;
  };
  switch (verb) {
    case "start":
      return arg ? withSlot((x) => ({ type: "start", id: x.id })) : { action: { type: "start" } };
    case "timer":
      return { action: { type: "start", id: null } };
    case "end":
      return { action: { type: "endSet" } };
    case "restart":
      return { action: { type: "restart" } };
    case "reset":
      return { action: { type: "resetShow" } };
    case "screen": {
      const screen = SCREENS.find((x) => x === arg);
      return screen ? { action: { type: "screen", screen } } : { error: `Screen must be one of: ${SCREENS.join(", ")}.` };
    }
    case "next":
      return withSlot((x) => ({ type: "setNext", id: x.id }));
    case "add": {
      const delta = seconds(rest[0]);
      return delta === null ? { error: 'Time as seconds or m:ss, e.g. "add 30" or "add -1:00".' } : { action: { type: "adjust", deltaSec: delta } };
    }
    case "minutes": {
      const minutes = Number(rest.at(-1));
      if (rest.length < 2 || !(minutes > 0 && minutes <= 120)) return { error: 'Usage: minutes <act> <minutes>, e.g. "minutes nik 7.5".' };
      const found = findSlot(s, rest.slice(0, -1).join(" "));
      return "slot" in found ? { action: { type: "setMinutes", id: found.slot.id, minutes } } : found;
    }
    case "lineup": {
      const parsed = parseLineupLink(arg, pack);
      return parsed ? { action: parsed.action } : { error: "That does not look like a Lineup Maker link." };
    }
    case "touch":
      return arg === "on" || arg === "off" ? { action: { type: "setLocalControl", on: arg === "on" } } : { error: 'Usage: touch on|off.' };
    default:
      return { error: `Unknown command "${verb ?? ""}".` };
  }
}

/** The show as plain text: what the tablet shows, who is on, the clock, the running order. */
export function summary(s: State, now: number): string {
  const lines = [`Show: ${s.show.name || "(no lineup)"}`, `Screen: ${s.screen}`];
  const cur = s.slots.find((x) => x.id === s.onStage);
  if (s.screen === "set") lines.push(`On stage: ${cur ? cur.name : "plain timer"}`);
  if (s.timer) {
    const c = clock(s.timer, s.defaults.warnSec, now);
    const note = c.phase === "over" ? ` (${mmss(c.overSec)} over)` : c.phase === "warn" ? " (last minute)" : "";
    lines.push(`Clock: ${mmss(c.elapsedSec)} of ${mmss(s.timer.limitSec)}${note}`);
  }
  if (s.slots.length) {
    lines.push("Lineup:");
    s.slots.forEach((x, i) => {
      const mark = x.id === s.onStage ? "on stage" : x.done ? "done" : x.id === s.nextId ? "next" : "";
      lines.push(`  ${i + 1}. ${x.name}${x.handle ? ` (@${x.handle})` : ""} ${minutesLabel(x.minutes)} min, half ${x.half}, ${x.role}, ${x.id}${mark ? `  <- ${mark}` : ""}`);
    });
  }
  lines.push(`Touch control: ${s.localControl ? "on" : "off"}`);
  return lines.join("\n");
}
