import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

// The dev shell answers as the tablet does (TimerServer.kt): these tests hold it to the pass rules.
const PORT = 8123;
const base = `http://127.0.0.1:${PORT}`;
let shell: ReturnType<typeof Bun.spawn>;

const post = (path: string, key?: string, body?: string) =>
  fetch(base + path, { method: "POST", headers: key ? { "x-timer-key": key } : {}, body });
const version = async () => ((await (await fetch(base + "/api/state")).json()) as { v: number }).v;
const write = async (key: string) => (await post(`/api/state?v=${await version()}`, key, `{"show":{"name":"x"}}`)).status;

beforeAll(async () => {
  shell = Bun.spawn(["bun", join(import.meta.dir, "../tools/dev.ts"), String(PORT)], { env: { ...process.env, TIMER_PASS_MS: "600" }, stdout: "ignore", stderr: "inherit" });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(base + "/api/state");
      return;
    } catch {
      await Bun.sleep(50);
    }
  }
  throw new Error("dev shell did not start");
});
afterAll(() => shell.kill());

describe("pass for further phones (C78)", () => {
  test("only a paired phone gets one; it writes like the key, stays the same, runs out, and can be ended", async () => {
    expect((await post("/api/pass")).status).toBe(403);
    expect((await post("/api/pass", "wrong")).status).toBe(403);

    const first = (await (await post("/api/pass", "dev")).json()) as { pass: string; until: number };
    expect(first.pass).toMatch(/^[a-z0-9]{10}$/);
    expect(first.pass).not.toBe("dev");
    expect(first.until).toBeGreaterThan(Date.now());
    expect(await write(first.pass)).toBe(200);

    // Asking again, from the owner or from the guest, gives the same pass: one link for the night.
    expect(((await (await post("/api/pass", "dev")).json()) as { pass: string }).pass).toBe(first.pass);
    expect(((await (await post("/api/pass", first.pass)).json()) as { pass: string }).pass).toBe(first.pass);

    await Bun.sleep(700);
    expect(await write(first.pass)).toBe(403);
    expect((await post("/api/pass", first.pass)).status).toBe(403);
    expect(await write("dev")).toBe(200);

    const second = (await (await post("/api/pass", "dev")).json()) as { pass: string };
    expect(second.pass).not.toBe(first.pass);
    expect(await write(second.pass)).toBe(200);
    expect((await post("/api/pass?end=1", "dev")).status).toBe(200);
    expect(await write(second.pass)).toBe(403);
  });
});
