// The cue calls end to end: the dev shell (which answers as TimerServer.kt does), a Sync as the
// tablet's display page with the cue runner, and plain HTTP posts as the soundboard (C90, C91, C93, A12).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Sync } from "../src/sync";
import { CueRunner, CUE_UNDO_MS, type CueAnswer } from "../src/cues";
import type { Action, State } from "../src/core/state";

const PORT = 8124;
const base = `http://127.0.0.1:${PORT}`;
const realFetch = globalThis.fetch;
let shell: ReturnType<typeof Bun.spawn>;
let sync: Sync;
let runner: CueRunner;
let serving = true;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const post = (path: string, key?: string, body?: unknown) =>
  realFetch(base + path, { method: "POST", headers: key ? { "x-timer-key": key } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
const send = async (key: string | undefined, cue: string, id?: string) => {
  const res = await post("/api/cue", key, id ? { cue, id } : { cue });
  return { status: res.status, ...((await res.json()) as Partial<CueAnswer> & { error?: string }) };
};
const tablet = async () => (await (await realFetch(base + "/api/state")).json()) as { v: number; state: State };

const lineup: Action = {
  type: "loadLineup",
  show: { slug: "x", name: "X" },
  hosts: [{ name: "Harry", handle: "" }],
  acts: [
    { name: "Ann", handle: "", role: "spot", half: 1 },
    { name: "Bob", handle: "", role: "spot", half: 2 },
  ],
};

/** The display page's loop (serveCues), with a switch so a test can take the display away. */
async function display() {
  const headers = { "x-timer-key": "dev" };
  while (shell.exitCode === null) {
    if (!serving) {
      await sleep(20);
      continue;
    }
    try {
      const res = await realFetch(base + "/api/cue?wait=1", { headers, signal: AbortSignal.timeout(500) });
      const { cues } = (await res.json()) as { cues: { id: string; cue: string }[] };
      for (const ask of cues) await post(`/api/cue?done=${ask.id}`, "dev", await runner.run(ask));
    } catch {}
  }
}

beforeAll(async () => {
  shell = Bun.spawn(["bun", join(import.meta.dir, "../tools/dev.ts"), String(PORT)], { env: { ...process.env, TIMER_CUE_MS: "600" }, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; ; i++) {
    try {
      await realFetch(base + "/api/state");
      break;
    } catch {
      if (i > 50) throw new Error("dev shell did not start");
      await sleep(50);
    }
  }
  // The pages ask with relative addresses.
  globalThis.fetch = ((url: string, init?: RequestInit) => realFetch(url.startsWith("/") ? base + url : url, init)) as typeof fetch;
  sync = new Sync(() => {});
  sync.setKey("dev");
  void sync.run();
  runner = new CueRunner(sync);
  await sleep(100);
  await sync.dispatch(lineup);
  void display();
});
afterAll(() => {
  globalThis.fetch = realFetch;
  shell.kill();
});

describe("cues over HTTP (C91)", () => {
  test("no key and a wrong key are refused; a bad cue or id is a bad request", async () => {
    expect((await send(undefined, "next")).status).toBe(403);
    expect((await send("wrong", "next")).status).toBe(403);
    expect((await send("dev", "dance")).status).toBe(400);
    expect((await send("dev", "next", "no spaces")).status).toBe(400);
    expect((await post("/api/cue", "dev")).status).toBe(400);
    expect((await tablet()).state.screen).toBe("start");
  });

  test("a cue changes the show on the tablet and the answer says what happened", async () => {
    const before = (await tablet()).v;
    const open = await send("dev", "open", "p1");
    expect(open).toMatchObject({ status: 200, id: "p1", ok: true, did: "start", screen: "set", onStage: "Harry", v: before + 1 });
    const now = await tablet();
    expect(now.v).toBe(before + 1);
    expect(now.state.slots.find((x) => x.id === now.state.onStage)?.role).toBe("host");

    // The same press sent again (its answer got lost): the first answer, and the show does not move.
    expect(await send("dev", "open", "p1")).toMatchObject({ status: 200, ok: true, did: "start" });
    // Even when the shell has forgotten the press, the show remembers the last id it applied.
    expect(await runner.run({ id: "p1", cue: "open" })).toMatchObject({ ok: true, did: "repeat" });
    expect((await tablet()).v).toBe(before + 1);

    expect(await send("dev", "open", "p2")).toMatchObject({ status: 200, ok: false, why: "begun", onStage: "Harry" });
    expect((await tablet()).v).toBe(before + 1);

    expect(await send("dev", "next")).toMatchObject({ ok: true, did: "start", onStage: "Ann" });
    expect(await send("dev", "next")).toMatchObject({ ok: false, why: "soon", onStage: "Ann" });
  });

  test("the pass for further phones may send cues", async () => {
    const { pass } = (await (await post("/api/pass", "dev")).json()) as { pass: string };
    expect(await send(pass, "restart")).toMatchObject({ status: 200, ok: false, why: "running" });
    await post("/api/pass?end=1", "dev");
    expect((await send(pass, "restart")).status).toBe(403);
  });

  test("with no display to run it the cue is turned down after the wait and never run later", async () => {
    serving = false;
    await sleep(600);
    const v = (await tablet()).v;
    expect(await send("dev", "end", "lost1")).toMatchObject({ status: 503, ok: false, why: "display", id: "lost1" });
    serving = true;
    await sleep(700);
    expect((await tablet()).v).toBe(v);
    expect((await tablet()).state.screen).toBe("set");
  });
});

describe("undo (C90)", () => {
  test("takes the last cue back; not twice, not after a phone changed the show, not after 30 s", async () => {
    await sync.dispatch({ type: "resetShow" });
    await send("dev", "open");
    const before = (await tablet()).state;
    expect(await send("dev", "next")).toMatchObject({ ok: true, onStage: "Ann" });
    expect(await send("dev", "undo")).toMatchObject({ status: 200, ok: true, did: "undo", onStage: "Harry", screen: "set" });
    const back = (await tablet()).state;
    expect(back.timer).toEqual(before.timer);
    expect(back.slots).toEqual(before.slots);
    expect(back.log).toEqual(before.log);
    expect(await send("dev", "undo")).toMatchObject({ ok: false, why: "none" });

    await sleep(2100);
    await send("dev", "next");
    await sync.dispatch({ type: "adjust", deltaSec: 60 });
    expect(await send("dev", "undo")).toMatchObject({ ok: false, why: "changed", onStage: "Ann" });

    await sleep(2100);
    expect(await send("dev", "next")).toMatchObject({ ok: true, did: "end", screen: "break" });
    const realNow = sync.now.bind(sync);
    sync.now = () => realNow() + CUE_UNDO_MS + 1000;
    expect(await send("dev", "undo")).toMatchObject({ ok: false, why: "late", screen: "break" });
    sync.now = realNow;
  }, 15_000);
});

describe("the soundboard key (C93, A12)", () => {
  test("it opens the control page: a desk pass that may write the state, lasts through a stopped phone link and goes with the soundboard key (C99)", async () => {
    const { key } = (await (await post("/api/cuekey", "dev")).json()) as { key: string };
    expect((await post("/api/desk")).status).toBe(403);
    expect((await post("/api/desk", "nope")).status).toBe(403);
    const phone = ((await (await post("/api/pass", "dev")).json()) as { pass: string }).pass;
    expect((await post("/api/desk", phone)).status).toBe(403);

    const first = (await (await post("/api/desk", key)).json()) as { pass: string; until: number };
    expect(first.pass).toMatch(/^[a-z0-9]{10}$/);
    expect(first.pass).not.toBe(phone);
    expect(first.pass).not.toBe("dev");
    expect(first.until).toBeGreaterThan(Date.now() + 11 * 3600_000);
    await new Promise((r) => setTimeout(r, 15));
    const again = (await (await post("/api/desk", key)).json()) as { pass: string; until: number };
    expect(again.pass).toBe(first.pass);
    expect(again.until).toBeGreaterThan(first.until);
    expect(((await (await post("/api/desk", "dev")).json()) as { pass: string }).pass).toBe(first.pass);

    // It is a full remote, but it reads no lasting key.
    const now = await tablet();
    expect((await post(`/api/state?v=${now.v}`, first.pass, now.state)).status).toBe(200);
    expect((await post("/api/cuekey", first.pass)).status).toBe(403);
    expect((await post("/api/desk", first.pass)).status).toBe(403);

    // A phone's link is stopped: the laptop stays.
    await post("/api/pass?end=1", "dev");
    const later = await tablet();
    expect((await post(`/api/state?v=${later.v}`, phone, later.state)).status).toBe(403);
    expect((await post(`/api/state?v=${later.v}`, first.pass, later.state)).status).toBe(200);

    // A new soundboard key takes the page opened with the old one with it.
    await post("/api/cuekey?new=1", "dev");
    const last = await tablet();
    expect((await post(`/api/state?v=${last.v}`, first.pass, last.state)).status).toBe(403);
    expect((await post("/api/desk", key)).status).toBe(403);
  });

  test("only the tablet's own key gets it; besides cues and the desk pass it can do nothing; a new key stops the old one", async () => {
    expect((await post("/api/cuekey")).status).toBe(403);
    const { pass } = (await (await post("/api/pass", "dev")).json()) as { pass: string };
    expect((await post("/api/cuekey", pass)).status).toBe(403);

    const { key } = (await (await post("/api/cuekey", "dev")).json()) as { key: string };
    expect(key).toMatch(/^[a-z0-9]{16}$/);
    expect(((await (await post("/api/cuekey", "dev")).json()) as { key: string }).key).toBe(key);

    expect(await send(key, "end")).toMatchObject({ status: 200, ok: true, did: "finish", screen: "end" });

    const v = (await tablet()).v;
    expect((await post(`/api/state?v=${v}`, key, { show: { name: "mine now" } })).status).toBe(403);
    expect((await post("/api/pass", key)).status).toBe(403);
    expect((await post("/api/cuekey", key)).status).toBe(403);
    expect((await post("/api/cuekey?new=1", key)).status).toBe(403);
    expect((await post("/api/pack", key, {})).status).toBe(403);
    expect((await post("/api/mirror", key, { items: [] })).status).toBe(403);
    expect((await post("/api/cue?done=x", key, { ok: true })).status).toBe(403);
    expect((await realFetch(base + "/api/cue?wait=1", { headers: { "x-timer-key": key } })).status).toBe(403);
    expect((await realFetch(base + "/api/net", { headers: { "x-timer-key": key } })).status).toBe(403);
    expect((await tablet()).v).toBe(v);

    const fresh = ((await (await post("/api/cuekey?new=1", "dev")).json()) as { key: string }).key;
    expect(fresh).not.toBe(key);
    expect((await send(key, "preshow")).status).toBe(403);
    expect(await send(fresh, "preshow")).toMatchObject({ status: 200, ok: true, did: "reset", screen: "start" });
  });
});
