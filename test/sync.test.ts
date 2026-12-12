// Several phones on one tablet: Sync instances against an in-memory tablet whose answers can be
// delayed or lost, the way a venue WiFi does it.
import { afterEach, expect, test } from "bun:test";
import { Sync } from "../src/sync";
import type { Action, State } from "../src/core/state";

type Init = { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal };
type Hold = { match: (url: string, init: Init) => boolean; ms: number; lose?: boolean; once?: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** The tablet's API as `tools/dev.ts` and `TimerServer.kt` serve it. `presence: false` is a tablet from before v1.6.0. */
function tablet(opts: { presence?: boolean } = {}) {
  let v = 0;
  let state = "null";
  let waiters: (() => void)[] = [];
  const remotes = new Map<string, number>();
  const holds: Hold[] = [];
  const count = () => {
    for (const [id, at] of remotes) if (Date.now() - at > 15_000) remotes.delete(id);
    return remotes.size;
  };
  const body = () => (opts.presence === false ? `{"v":${v},"now":${Date.now()},"state":${state}}` : `{"v":${v},"now":${Date.now()},"clients":${count()},"state":${state}}`);
  const wake = () => {
    const w = waiters;
    waiters = [];
    w.forEach((f) => f());
  };
  async function serve(url: string, init: Init = {}): Promise<Response> {
    const u = new URL(url, "http://tablet");
    let res: Response;
    if (init.method === "POST") {
      if (init.headers?.["x-timer-key"] !== "dev") res = new Response(`{"error":"key"}`, { status: 403 });
      else if (Number(u.searchParams.get("v")) !== v) res = new Response(body(), { status: 409 });
      else {
        state = init.body!;
        v++;
        wake();
        res = new Response(body());
      }
    } else {
      const c = u.searchParams.get("c");
      if (c && !remotes.has(c)) wake();
      if (c) remotes.set(c, Date.now());
      const wait = u.searchParams.get("wait");
      if (wait !== null && Number(wait) === v) {
        await new Promise<void>((r) => {
          const t = setTimeout(r, 8000);
          waiters.push(() => (clearTimeout(t), r()));
          init.signal?.addEventListener("abort", () => r());
        });
      }
      res = new Response(body());
    }
    const i = holds.findIndex((h) => h.match(url, init));
    const hold = i >= 0 ? holds[i] : null;
    if (hold?.once) holds.splice(i, 1);
    if (hold) await sleep(hold.ms);
    if (hold?.lose || init.signal?.aborted) throw new Error("no answer");
    return res;
  }
  globalThis.fetch = ((url: string, init: Init) => serve(url, init)) as unknown as typeof fetch;
  return {
    holds,
    posts: 0,
    get v() {
      return v;
    },
    get state(): State {
      return JSON.parse(state);
    },
  };
}

function phone(key = "dev", client = "") {
  const frames: State[] = [];
  const sync: Sync = new Sync(() => frames.push(sync.state));
  sync.setKey(key);
  if (client) sync.setClient(client);
  void sync.run();
  return { sync, frames };
}

const lineup: Action = {
  type: "loadLineup",
  show: { slug: "x", name: "X" },
  hosts: [],
  acts: ["Ann", "Bob", "Cy"].map((name) => ({ name, handle: "", role: "spot" as const, half: 1 as const })),
};
const names = (s: State, pick: (x: State["slots"][number]) => boolean) => s.slots.filter(pick).map((x) => x.name);
const onStage = (s: State) => s.slots.find((x) => x.id === s.onStage)?.name ?? null;

test("two phones tap START at the same moment: one act starts, nobody is skipped", async () => {
  const t = tablet();
  const a = phone("dev", "aaaa");
  const b = phone("dev", "bbbb");
  await sleep(30);
  await a.sync.dispatch(lineup);
  await sleep(30);
  // B hears about changes 100 ms late, so its START is made on the screen from before A's.
  t.holds.push({ match: (u, i) => i.method !== "POST" && u.includes("c=bbbb"), ms: 100 });
  const ra = await a.sync.dispatch({ type: "start" });
  await sleep(5);
  const rb = await b.sync.dispatch({ type: "start" });
  await sleep(150);
  expect(onStage(t.state)).toBe("Ann");
  expect(names(t.state, (x) => x.done)).toEqual([]);
  expect(ra.ok).toBe(true);
  expect(rb).toEqual({ ok: false, why: "changed" });
  // Both phones show the same thing afterwards.
  expect(onStage(a.sync.state)).toBe("Ann");
  expect(onStage(b.sync.state)).toBe("Ann");
});

test("an edit that lost the race to another phone is still made", async () => {
  const t = tablet();
  const a = phone();
  const b = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  await sleep(30);
  const cy = b.sync.state.slots[2].id;
  const [ra, rb] = await Promise.all([a.sync.dispatch({ type: "start" }), b.sync.dispatch({ type: "setMinutes", id: cy, minutes: 9 })]);
  await sleep(30);
  expect(ra.ok && rb.ok).toBe(true);
  expect(onStage(t.state)).toBe("Ann");
  expect(t.state.slots[2].minutes).toBe(9);
});

test("a write whose answer got lost does not wipe what another phone did meanwhile", async () => {
  const t = tablet();
  const a = phone();
  const b = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  await sleep(30);
  // A's write reaches the tablet, the answer never comes back; B starts the first act meanwhile.
  t.holds.push({ match: (_u, i) => i.method === "POST" && String(i.body).includes('"localControl":true'), ms: 150, lose: true, once: true });
  const pending = a.sync.dispatch({ type: "setLocalControl", on: true });
  await sleep(30);
  const rb = await b.sync.dispatch({ type: "start" });
  const ra = await pending;
  await sleep(900);
  expect(rb.ok).toBe(true);
  expect(onStage(t.state)).toBe("Ann");
  expect(t.state.localControl).toBe(true);
  expect(onStage(a.sync.state)).toBe("Ann");
  expect(a.sync.v).toBe(t.v);
  expect(ra.ok).toBe(true);
});

test("a START whose answer got lost is not made twice", async () => {
  const t = tablet();
  const a = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  await sleep(30);
  t.holds.push({ match: (_u, i) => i.method === "POST", ms: 50, lose: true, once: true });
  const r = await a.sync.dispatch({ type: "start" });
  await sleep(900);
  expect(r.ok).toBe(true);
  expect(onStage(t.state)).toBe("Ann");
  expect(names(t.state, (x) => x.done)).toEqual([]);
});

test("an older answer that arrives late never puts a phone back", async () => {
  const t = tablet();
  const a = phone();
  await sleep(30);
  await a.sync.dispatch(lineup); // v1
  await sleep(30);
  // The poll waiting at v1 is answered with v2 but arrives 200 ms late, after the phone's own v3.
  t.holds.push({ match: (u) => u.includes("wait=1"), ms: 200, once: true });
  await a.sync.dispatch({ type: "start" }); // v2
  await a.sync.dispatch({ type: "endSet" }); // v3
  a.frames.length = 0;
  await sleep(400);
  expect(t.v).toBe(3);
  expect(a.frames.map((s) => s.screen).filter((x) => x === "set")).toEqual([]);
  expect(a.sync.v).toBe(3);
});

test("a tablet that started over with a lower version is still followed", async () => {
  const t1 = tablet();
  const a = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  await a.sync.dispatch({ type: "start" });
  expect(a.sync.v).toBe(2);
  void t1;
  tablet(); // a new tablet at v0 with no state
  a.sync.kick();
  await sleep(900);
  expect(a.sync.v).toBe(0);
  expect(a.sync.state.slots).toEqual([]);
});

test("a phone without the key: the tap changes nothing on its screen and says why", async () => {
  const t = tablet();
  const a = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  const c = phone("");
  await sleep(30);
  c.frames.length = 0;
  const r = await c.sync.dispatch({ type: "start" });
  expect(r).toEqual({ ok: false, why: "denied" });
  expect(c.frames.map((s) => s.screen)).not.toContain("set");
  expect(t.v).toBe(1);
  expect(c.sync.failures.at(-1)?.why).toBe("denied");
});

test("a phone with a wrong key is refused once, then stops trying", async () => {
  tablet();
  const a = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  const c = phone("stale");
  await sleep(30);
  expect((await c.sync.dispatch({ type: "start" })).ok).toBe(false);
  expect(c.sync.refused).toBe(true);
  c.frames.length = 0;
  expect(await c.sync.dispatch({ type: "start" })).toEqual({ ok: false, why: "denied" });
  expect(c.frames.map((s) => s.screen)).not.toContain("set");
  // A new key from the QR code is tried again.
  c.sync.setKey("dev");
  expect((await c.sync.dispatch({ type: "start" })).ok).toBe(true);
});

test("no answer from the tablet: the tap is shown once, taken back once, and reported", async () => {
  const t = tablet();
  const a = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  await sleep(30);
  // Writes never arrive at all.
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init: Init) => (init?.method === "POST" ? Promise.reject(new Error("down")) : real(url, init as RequestInit))) as unknown as typeof fetch;
  a.frames.length = 0;
  const r = await a.sync.dispatch({ type: "start" });
  expect(r).toEqual({ ok: false, why: "offline" });
  const screens = a.frames.map((s) => s.screen);
  expect(screens.filter((x, i) => x !== screens[i - 1])).toEqual(["set", "start"]);
  expect(t.v).toBe(1);
  expect(a.sync.failures.at(-1)?.why).toBe("offline");
});

test("undo puts the show back only while nobody else has changed it", async () => {
  const t = tablet();
  const a = phone();
  const b = phone();
  await sleep(30);
  await a.sync.dispatch(lineup);
  await sleep(30);
  const started = await a.sync.dispatch({ type: "start" });
  if (!started.ok) throw new Error("start failed");
  await sleep(30);
  await b.sync.dispatch({ type: "setLocalControl", on: true });
  await sleep(30);
  expect(await a.sync.restore(started.before, started.v)).toBe(false);
  expect(onStage(t.state)).toBe("Ann");
  expect(t.state.localControl).toBe(true);

  const ended = await a.sync.dispatch({ type: "endSet" });
  if (!ended.ok) throw new Error("end failed");
  expect(await a.sync.restore(ended.before, ended.v)).toBe(true);
  expect(onStage(t.state)).toBe("Ann");
});

test("every phone learns how many remotes are open", async () => {
  tablet();
  const a = phone("dev", "aaaa");
  await sleep(30);
  expect(a.sync.clients).toBe(1);
  const b = phone("dev", "bbbb");
  const display = phone("dev"); // the tablet's own screen sends no id and is not counted
  await sleep(60);
  expect(a.sync.clients).toBe(2);
  expect(b.sync.clients).toBe(2);
  expect(display.sync.clients).toBe(2);
});

test("a tablet from before the count says nothing about remotes", async () => {
  tablet({ presence: false });
  const a = phone("dev", "aaaa");
  await sleep(30);
  expect(a.sync.clients).toBeNull();
});

test("waking the phone asks again at once and never shows a lost connection", async () => {
  tablet();
  const a = phone();
  await sleep(30);
  const offline: boolean[] = [];
  const watch = setInterval(() => offline.push(!a.sync.online), 5);
  a.sync.kick();
  await sleep(100);
  clearInterval(watch);
  expect(offline).not.toContain(true);
  expect(a.sync.drops).toEqual([]);
});
