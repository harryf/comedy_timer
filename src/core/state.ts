// The whole show is one state document. The tablet stores it; the host page
// changes it through reduce() and writes it back. Clocks are a start time plus
// a limit, so nothing has to tick in step.

export type Person = { slug?: string; name: string; handle: string; photo?: string };
/** `host` is a host spot in the running order: timed and started like a set, never shown as an act on the room slides. */
export type Role = "spot" | "headliner" | "host";
export type Slot = Person & { id: string; minutes: number; role: Role; half: 1 | 2; done: boolean };
/** One set as it happened: who stood on stage and when (tablet clock, ms). `endedAt` is null while they are on. */
export type Entry = { id: string; name: string; handle: string; slug?: string; role: Role; startedAt: number; endedAt: number | null };
export type Screen = "idle" | "start" | "set" | "link" | "break" | "end";

/** Minutes for the host spot that opens half 1 and half 2, when the lineup link gave them. Only carried by loadLineup. */
export type HostSpots = { 1?: number; 2?: number };

export type Defaults = { spot: number; headliner: number; host: number; basic: number; warnSec: number };

export type State = {
  show: { slug: string; name: string };
  hosts: Person[];
  slots: Slot[];
  defaults: Defaults;
  screen: Screen;
  /** Tablet clock (ms) when the current screen began. Drives the link and break clocks. */
  screenSince: number;
  /** Slot id of the act on stage; null on a plain timer or when nobody is on. */
  onStage: string | null;
  nextId: string | null;
  timer: { startedAt: number; limitSec: number } | null;
  /** Counter for slot ids. */
  seq: number;
  /** Slot ids that were done when the break screen last came up: the end screen shows the acts after them. */
  seenAtBreak: string[];
  /** When true, a tap on the tablet shows start, end set and screen buttons. Off by default: the audience can reach the tablet. */
  localControl: boolean;
  /** The sets of the last 36 hours, oldest first. Only a start adds to it; no reset empties it. Read by other apps (docs/api.md). */
  log: Entry[];
};

export type Action =
  | {
      type: "loadLineup";
      show: { slug: string; name: string };
      hosts: Person[];
      /** `minutes` comes from the link's set times; without it the slot takes the default for its role. */
      acts: (Person & { role: Role; half: 1 | 2; minutes?: number })[];
      hostSpots?: HostSpots;
    }
  | { type: "clearLineup" }
  | { type: "resetShow" }
  | { type: "start"; id?: string | null }
  | { type: "endSet" }
  | { type: "restart" }
  | { type: "screen"; screen: Exclude<Screen, "set"> }
  | { type: "setNext"; id: string }
  | { type: "setMinutes"; id: string; minutes: number }
  | { type: "adjust"; deltaSec: number }
  | { type: "editSlot"; id: string; name?: string; handle?: string; role?: Role }
  | { type: "addSlot"; name: string; handle: string; minutes?: number; slug?: string; photo?: string }
  | { type: "removeSlot"; id: string }
  | { type: "moveSlot"; id: string; dir: -1 | 1 }
  | { type: "setShowName"; name: string; slug?: string }
  | { type: "setHost"; name: string; handle: string; slug?: string; photo?: string }
  | { type: "setLocalControl"; on: boolean }
  | { type: "setDefaults"; defaults: Partial<Defaults>; apply?: boolean };

export const DEFAULTS: Defaults = { spot: 5, headliner: 15, host: 10, basic: 5, warnSec: 60 };

export function initialState(): State {
  return {
    show: { slug: "", name: "" },
    hosts: [],
    slots: [],
    defaults: { ...DEFAULTS },
    screen: "idle",
    screenSince: 0,
    onStage: null,
    nextId: null,
    timer: null,
    seq: 0,
    seenAtBreak: [],
    localControl: false,
    log: [],
  };
}

/** A saved document from an older version, or nothing at all, as a full State. */
export function normalize(raw: unknown): State {
  const base = initialState();
  if (!raw || typeof raw !== "object") return base;
  const s = { ...base, ...(raw as Partial<State>) };
  s.defaults = { ...base.defaults, ...(s.defaults ?? {}) };
  s.show = { ...base.show, ...(s.show ?? {}) };
  if (!Array.isArray(s.hosts)) s.hosts = [];
  if (!Array.isArray(s.slots)) s.slots = [];
  if (!Array.isArray(s.seenAtBreak)) s.seenAtBreak = [];
  if (!Array.isArray(s.log)) s.log = [];
  s.localControl = s.localControl === true;
  return s;
}

const LOG_MS = 36 * 3600_000;
const LOG_MAX = 200;

const clampMin = (m: number) => Math.min(180, Math.max(0.5, Math.round(m * 2) / 2));

function cleanHostSpots(raw: unknown): HostSpots {
  const out: HostSpots = {};
  if (!raw || typeof raw !== "object") return out;
  for (const half of [1, 2] as const) {
    const m = (raw as Record<number, unknown>)[half];
    if (typeof m === "number" && Number.isFinite(m) && m > 0) out[half] = clampMin(m);
  }
  return out;
}

/** What a host spot is in the running order, from where it stands: it opens a half or closes the show. */
export function hostSpotLabel(s: State, x: Slot): string {
  const firstOfHalf = s.slots.find((y) => y.half === x.half)?.id === x.id;
  if (!firstOfHalf && s.slots.at(-1)?.id === x.id) return "Host closes";
  return x.half === 2 ? "Host, second half" : "Host opens";
}

/**
 * What the one big button does next, so a whole night is the same button pressed again and again:
 * start (the next row; while a host spot runs this also ends it), end (the running set), break
 * (the interval screen, once, when the first half is done and the second has not begun), finish
 * (the end screen, when nothing is left), over (the show has ended: the button does nothing, so a
 * stray press cannot take the thank you screen away), plain (the plain timer: no lineup).
 */
export type BigStep = "start" | "end" | "break" | "finish" | "over" | "plain";

export function bigStep(s: State): BigStep {
  const cur = s.slots.find((x) => x.id === s.onStage);
  const next = s.slots.find((x) => x.id === s.nextId);
  if (s.screen === "set" && s.timer) {
    if (cur?.role === "host") return next ? "start" : "finish";
    return "end";
  }
  if (!s.slots.length) return "plain";
  // The break and the end come up by themselves when the last act of a half ends (afterEnd).
  // They are on the button only when that set was ended another way, by a screen button.
  if (!actsOpen(s)) return s.screen === "end" ? "over" : "finish";
  const breakDue =
    next?.half === 2 &&
    s.screen !== "break" &&
    s.seenAtBreak.length === 0 &&
    s.slots.some((x) => x.half === 1 && x.done) &&
    !s.slots.some((x) => x.half === 2 && x.done);
  return breakDue ? "break" : "start";
}

/** Acts (not host spots) still to come, the one on stage left out. */
const actsOpen = (s: State, half?: 1 | 2) => s.slots.some((x) => x.role !== "host" && !x.done && x.id !== s.onStage && (half === undefined || x.half === half));

/**
 * The screen that follows END SET now. The last act of the first half is followed by the break
 * cards, the last act of the show by the end card, every other set by the host card.
 */
export function afterEnd(s: State): "link" | "break" | "end" | "idle" {
  if (!s.slots.length) return "idle";
  const cur = s.slots.find((x) => x.id === s.onStage);
  if (!cur || cur.role === "host" || actsOpen(s, cur.half)) return "link";
  if (!actsOpen(s)) return "end";
  return cur.half === 1 && actsOpen(s, 2) ? "break" : "link";
}

/** The action behind the big button right now; null once the show is over. */
export function stepAction(s: State): Action | null {
  switch (bigStep(s)) {
    case "start":
      return { type: "start" };
    case "end":
      return { type: "endSet" };
    case "break":
      return { type: "screen", screen: "break" };
    case "finish":
      return { type: "screen", screen: "end" };
    case "over":
      return null;
    case "plain":
      return { type: "start", id: null };
  }
}

const STEPS: ReadonlySet<Action["type"]> = new Set(["start", "endSet", "restart", "screen", "adjust"]);

/**
 * Two phones tapped at the same moment and the other one was first. Does this tap, made on the
 * screen `seen`, still mean the same on `fresh`? A step of the show (start, end set, a screen
 * button, the clock) only while the stage is as the tapper saw it: otherwise two START taps would
 * start two acts. Moving a row only while the order is the same. Everything else names what it
 * changes by id and is made again.
 */
export function stillMeant(a: Action, seen: State, fresh: State): boolean {
  if (a.type === "moveSlot") return seen.slots.map((x) => x.id).join() === fresh.slots.map((x) => x.id).join();
  if (!STEPS.has(a.type)) return true;
  return seen.screen === fresh.screen && seen.onStage === fresh.onStage && seen.nextId === fresh.nextId && seen.timer?.startedAt === fresh.timer?.startedAt;
}

/** The first act that has not been on yet, looking after `afterId` first, then from the top. */
export function firstOpen(slots: Slot[], afterId?: string | null): string | null {
  const from = afterId ? slots.findIndex((s) => s.id === afterId) + 1 : 0;
  const open = slots.slice(from).find((s) => !s.done) ?? slots.find((s) => !s.done && s.id !== afterId);
  return open ? open.id : null;
}

export function reduce(prev: State, a: Action, now: number): State {
  const s: State = structuredClone(prev);
  const slot = (id: string | null | undefined) => s.slots.find((x) => x.id === id);
  const closeLog = () => {
    for (const e of s.log) if (e.endedAt === null) e.endedAt = now;
  };
  const openLog = (x: Slot) => {
    // A host spot is a row called "Host": the log names the person.
    const who: Person = x.role === "host" ? (s.hosts[0] ?? x) : x;
    const entry: Entry = { id: x.id, name: who.name, handle: who.handle, role: x.role, startedAt: now, endedAt: null };
    if (who.slug) entry.slug = who.slug;
    s.log = [...s.log.filter((e) => e.startedAt > now - LOG_MS), entry].slice(-LOG_MAX);
  };
  const finishCurrent = () => {
    closeLog();
    const cur = slot(s.onStage);
    if (cur) cur.done = true;
    s.onStage = null;
    s.timer = null;
  };
  const go = (screen: Screen) => {
    s.screen = screen;
    s.screenSince = now;
  };

  switch (a.type) {
    case "loadLineup": {
      closeLog();
      s.show = { ...a.show };
      s.hosts = a.hosts.map((h) => ({ ...h }));
      const acts: Slot[] = a.acts.map((p) => ({
        ...p,
        id: `s${++s.seq}`,
        minutes: p.minutes !== undefined && p.minutes > 0 ? clampMin(p.minutes) : p.role === "headliner" ? s.defaults.headliner : s.defaults.spot,
        done: false,
      }));
      // With a host, their spots stand in the running order: one opens each half. The end of the
      // show is the end card, which comes up when the last act finishes; the goodbye is not timed.
      const spots = cleanHostSpots(a.hostSpots);
      const hostSlot = (half: 1 | 2, minutes: number): Slot => ({ id: `s${++s.seq}`, name: "Host", handle: "", minutes: clampMin(minutes), role: "host", half, done: false });
      s.slots = [];
      for (const half of [1, 2] as const) {
        const inHalf = acts.filter((x) => x.half === half);
        if (inHalf.length && s.hosts.length) s.slots.push(hostSlot(half, spots[half] ?? s.defaults.host));
        s.slots.push(...inHalf);
      }
      s.onStage = null;
      s.timer = null;
      s.seenAtBreak = [];
      s.nextId = firstOpen(s.slots);
      go("start");
      return s;
    }
    case "clearLineup": {
      const keep = s.defaults;
      const seq = s.seq;
      closeLog();
      return { ...initialState(), defaults: keep, seq, screenSince: now, localControl: s.localControl, log: s.log };
    }
    case "resetShow": {
      // Back to the top of the show after a test run: same lineup and minutes, nobody has been on.
      closeLog();
      for (const x of s.slots) x.done = false;
      s.onStage = null;
      s.timer = null;
      s.seenAtBreak = [];
      s.nextId = firstOpen(s.slots);
      go(s.slots.length ? "start" : "idle");
      return s;
    }
    case "start": {
      const target = a.id === undefined ? slot(s.nextId) : slot(a.id);
      if (s.onStage && s.onStage !== target?.id) finishCurrent();
      closeLog();
      if (target) {
        openLog(target);
        target.done = false;
        s.onStage = target.id;
        s.timer = { startedAt: now, limitSec: Math.round(target.minutes * 60) };
        s.nextId = firstOpen(s.slots, target.id);
      } else {
        s.onStage = null;
        s.timer = { startedAt: now, limitSec: Math.round(s.defaults.basic * 60) };
      }
      go("set");
      return s;
    }
    case "endSet": {
      if (s.screen !== "set") return s;
      const then = afterEnd(s);
      finishCurrent();
      if (!slot(s.nextId) || slot(s.nextId)!.done) s.nextId = firstOpen(s.slots);
      if (then === "break") s.seenAtBreak = s.slots.filter((x) => x.done).map((x) => x.id);
      go(then);
      return s;
    }
    case "restart": {
      if (s.timer) s.timer.startedAt = now;
      for (const e of s.log) if (e.endedAt === null) e.startedAt = now;
      return s;
    }
    case "screen": {
      if (s.screen === "set") finishCurrent();
      if (!slot(s.nextId) || slot(s.nextId)!.done) s.nextId = firstOpen(s.slots);
      if (a.screen === "break") s.seenAtBreak = s.slots.filter((x) => x.done).map((x) => x.id);
      go(a.screen);
      return s;
    }
    case "setNext": {
      const t = slot(a.id);
      if (!t || t.id === s.onStage) return s;
      t.done = false;
      s.nextId = t.id;
      return s;
    }
    case "setMinutes": {
      const t = slot(a.id);
      if (!t) return s;
      t.minutes = clampMin(a.minutes);
      if (s.onStage === t.id && s.timer) s.timer.limitSec = Math.round(t.minutes * 60);
      return s;
    }
    case "adjust": {
      if (!s.timer) return s;
      s.timer.limitSec = Math.max(30, s.timer.limitSec + a.deltaSec);
      const cur = slot(s.onStage);
      if (cur) cur.minutes = s.timer.limitSec / 60;
      return s;
    }
    case "editSlot": {
      const t = slot(a.id);
      if (!t) return s;
      if (a.name !== undefined) t.name = a.name.trim() || t.name;
      if (a.handle !== undefined) t.handle = cleanHandle(a.handle);
      if (a.role) t.role = a.role;
      return s;
    }
    case "addSlot": {
      const name = a.name.trim();
      if (!name) return s;
      const lastHalf = s.slots.length ? s.slots[s.slots.length - 1].half : 1;
      const added: Slot = {
        id: `s${++s.seq}`,
        name,
        handle: cleanHandle(a.handle),
        slug: a.slug,
        photo: a.photo,
        minutes: clampMin(a.minutes ?? s.defaults.spot),
        role: "spot",
        half: lastHalf,
        done: false,
      };
      // Once the show runs, a drop-in joins the half now running, before its last act (after a
      // last act who is on or done). Before the show an added act goes to the end, ahead of the
      // host's closing spot. Host spots are never the "last act".
      const here = slot(s.onStage) ?? slot(s.nextId);
      let at = s.slots.length;
      if (here && (s.onStage || s.slots.some((x) => x.done))) {
        added.half = here.half;
        const closer = s.slots.filter((x) => x.half === here.half && x.role !== "host").at(-1);
        at = closer ? s.slots.indexOf(closer) + (closer.done || closer.id === s.onStage ? 1 : 0) : s.slots.indexOf(here) + 1;
      } else if (s.slots.length > 1 && s.slots.at(-1)!.role === "host") {
        at = s.slots.length - 1;
      }
      const after = s.slots[at];
      s.slots.splice(at, 0, added);
      // Slotted in right before whoever was next: the drop-in is next.
      if (after && s.nextId === after.id && s.slots.some((x) => x.done || x.id === s.onStage)) s.nextId = added.id;
      if (!slot(s.nextId)) s.nextId = firstOpen(s.slots, s.onStage);
      return s;
    }
    case "removeSlot": {
      if (a.id === s.onStage) return s;
      s.slots = s.slots.filter((x) => x.id !== a.id);
      if (s.nextId === a.id) s.nextId = firstOpen(s.slots, s.onStage);
      return s;
    }
    case "moveSlot": {
      const i = s.slots.findIndex((x) => x.id === a.id);
      const j = i + a.dir;
      if (i < 0 || j < 0 || j >= s.slots.length) return s;
      const [a1, b1] = [s.slots[i], s.slots[j]];
      // Crossing the interval moves the act into the other half instead of swapping.
      if (a1.half !== b1.half) {
        a1.half = b1.half;
        return s;
      }
      s.slots[i] = b1;
      s.slots[j] = a1;
      return s;
    }
    case "setShowName": {
      s.show.name = a.name.trim();
      if (a.slug !== undefined) s.show.slug = a.slug;
      return s;
    }
    case "setHost": {
      const name = a.name.trim();
      s.hosts = name ? [{ name, handle: cleanHandle(a.handle), ...(a.slug ? { slug: a.slug } : {}), ...(a.photo ? { photo: a.photo } : {}) }] : [];
      return s;
    }
    case "setLocalControl": {
      s.localControl = a.on;
      return s;
    }
    case "setDefaults": {
      const d = a.defaults;
      if (d.spot !== undefined) s.defaults.spot = clampMin(d.spot);
      if (d.headliner !== undefined) s.defaults.headliner = clampMin(d.headliner);
      if (d.host !== undefined) s.defaults.host = clampMin(d.host);
      if (d.basic !== undefined) s.defaults.basic = clampMin(d.basic);
      if (d.warnSec !== undefined) s.defaults.warnSec = Math.max(0, Math.round(d.warnSec));
      if (a.apply) {
        for (const x of s.slots) {
          if (x.done || x.id === s.onStage || x.role === "host") continue;
          x.minutes = x.role === "headliner" ? s.defaults.headliner : s.defaults.spot;
        }
      }
      return s;
    }
  }
}

export function cleanHandle(raw: string): string {
  const h = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^@+/, "");
  return h;
}

// ---- Clock ---------------------------------------------------------------

export type Phase = "ok" | "warn" | "over";
export const FLASH_MS = 1500;

export type Clock = {
  elapsedSec: number;
  phase: Phase;
  /** True for a short moment as the last minute starts. */
  flash: boolean;
  overSec: number;
  /** 0..1 of the limit used. */
  used: number;
};

const LONG_SET_SEC = 20 * 60;
const LONG_WARN_SEC = 5 * 60;

export function clock(timer: { startedAt: number; limitSec: number }, warnSec: number, now: number): Clock {
  const ms = Math.max(0, now - timer.startedAt);
  const elapsedSec = Math.floor(ms / 1000);
  const limitMs = timer.limitSec * 1000;
  // A set of 20 minutes or more gets its sign with five minutes left: time to start the closer.
  if (warnSec > 0 && timer.limitSec >= LONG_SET_SEC) warnSec = Math.max(warnSec, LONG_WARN_SEC);
  // No warning on a set too short to have a "last minute".
  const warnAt = warnSec > 0 && timer.limitSec > warnSec ? limitMs - warnSec * 1000 : -1;
  const phase: Phase = ms >= limitMs ? "over" : warnAt >= 0 && ms >= warnAt ? "warn" : "ok";
  const flash = warnAt >= 0 && ms >= warnAt && ms < warnAt + FLASH_MS;
  return {
    elapsedSec,
    phase,
    flash,
    overSec: Math.max(0, Math.floor((ms - limitMs) / 1000)),
    used: Math.min(1, ms / limitMs),
  };
}

export function mmss(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function minutesLabel(minutes: number): string {
  return Number.isInteger(minutes) ? `${minutes}` : `${Math.floor(minutes)}:${String(Math.round((minutes % 1) * 60)).padStart(2, "0")}`;
}
