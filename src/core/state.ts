// The whole show is one state document. The tablet stores it; the host page
// changes it through reduce() and writes it back. Clocks are a start time plus
// a limit, so nothing has to tick in step.

export type Person = { slug?: string; name: string; handle: string; photo?: string };
export type Role = "spot" | "headliner";
export type Slot = Person & { id: string; minutes: number; role: Role; half: 1 | 2; done: boolean };
export type Screen = "idle" | "start" | "set" | "link" | "break" | "end";

/** Minutes for the host spot that opens half 1 and half 2, when the lineup link gave them. */
export type HostSpots = { 1?: number; 2?: number };

export type Defaults = { spot: number; headliner: number; basic: number; warnSec: number };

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
  /** Target minutes for the host's opening spot of each half. Empty when the link carried no set times. */
  hostSpots: HostSpots;
  /** True when the host card was put up by hand (the Host button), false when it followed a set. Only a card put up by hand can be an opening spot. */
  hostOpening: boolean;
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

export const DEFAULTS: Defaults = { spot: 5, headliner: 15, basic: 5, warnSec: 60 };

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
    hostSpots: {},
    hostOpening: false,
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
  s.localControl = s.localControl === true;
  s.hostSpots = cleanHostSpots(s.hostSpots);
  s.hostOpening = s.hostOpening === true;
  return s;
}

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

/**
 * The host's clock when they open a half: the host card was put up by hand and nobody in the
 * next act's half has been on (an opener who dropped out and was skipped changes nothing). Null between acts (the card that
 * follows a set, also the last set before the break) and when the link gave no host spot
 * time; the host card then shows its plain count as before.
 */
export function hostTimer(s: State): { startedAt: number; limitSec: number } | null {
  if (s.screen !== "link" || !s.hostOpening) return null;
  const next = s.slots.find((x) => x.id === s.nextId);
  if (!next) return null;
  const half = s.slots.filter((x) => x.half === next.half);
  if (half.some((x) => x.done)) return null;
  const minutes = s.hostSpots[next.half];
  return minutes ? { startedAt: s.screenSince, limitSec: Math.round(minutes * 60) } : null;
}

/** Minutes of the host spot a tap on Host would start now, or null when the card would be a plain count. */
export function hostSpotAhead(s: State): number | null {
  const t = hostTimer(reduce(s, { type: "screen", screen: "link" }, 0));
  return t ? t.limitSec / 60 : null;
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
  const finishCurrent = () => {
    const cur = slot(s.onStage);
    if (cur) cur.done = true;
    s.onStage = null;
    s.timer = null;
  };
  const go = (screen: Screen) => {
    s.screen = screen;
    s.screenSince = now;
    s.hostOpening = false;
  };

  switch (a.type) {
    case "loadLineup": {
      s.show = { ...a.show };
      s.hosts = a.hosts.map((h) => ({ ...h }));
      s.slots = a.acts.map((p) => ({
        ...p,
        id: `s${++s.seq}`,
        minutes: p.minutes !== undefined && p.minutes > 0 ? clampMin(p.minutes) : p.role === "headliner" ? s.defaults.headliner : s.defaults.spot,
        done: false,
      }));
      s.hostSpots = cleanHostSpots(a.hostSpots);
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
      return { ...initialState(), defaults: keep, seq, screenSince: now, localControl: s.localControl };
    }
    case "resetShow": {
      // Back to the top of the show after a test run: same lineup and minutes, nobody has been on.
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
      if (target) {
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
      const hadLineup = s.slots.length > 0;
      finishCurrent();
      if (!slot(s.nextId) || slot(s.nextId)!.done) s.nextId = firstOpen(s.slots);
      go(hadLineup ? "link" : "idle");
      return s;
    }
    case "restart": {
      if (s.timer) s.timer.startedAt = now;
      return s;
    }
    case "screen": {
      if (s.screen === "set") finishCurrent();
      if (!slot(s.nextId) || slot(s.nextId)!.done) s.nextId = firstOpen(s.slots);
      if (a.screen === "break") s.seenAtBreak = s.slots.filter((x) => x.done).map((x) => x.id);
      // The Host button opens a half only from pre-show, break, end or idle. Tapped during a set,
      // or on a card that followed a set, it is the host between acts: no target. Tapped again on
      // an opening card it starts that target again.
      const opening = a.screen === "link" && (prev.screen === "link" ? prev.hostOpening : prev.screen !== "set");
      go(a.screen);
      s.hostOpening = opening;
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
      // Once the show runs, a drop-in joins the half now running, before its closer (after a
      // closer who is on or done). Before the show an added act goes to the end.
      const here = slot(s.onStage) ?? slot(s.nextId);
      if (here && (s.onStage || s.slots.some((x) => x.done))) {
        const closer = s.slots.filter((x) => x.half === here.half).at(-1)!;
        const past = closer.done || closer.id === s.onStage;
        added.half = here.half;
        s.slots.splice(s.slots.indexOf(closer) + (past ? 1 : 0), 0, added);
        if (!past && s.nextId === closer.id) s.nextId = added.id;
      } else {
        s.slots.push(added);
      }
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
      if (d.basic !== undefined) s.defaults.basic = clampMin(d.basic);
      if (d.warnSec !== undefined) s.defaults.warnSec = Math.max(0, Math.round(d.warnSec));
      if (a.apply) {
        for (const x of s.slots) {
          if (x.done || x.id === s.onStage) continue;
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
