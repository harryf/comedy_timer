// The board store end to end against the dev shell (which answers as TimerServer.kt does):
// soundboards kept on the tablet for the Soundboard app (C107 to C110, A19, A20).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 8125;
const base = `http://127.0.0.1:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "timer-boards-"));
let shell: ReturnType<typeof Bun.spawn>;
let soundboard = "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const at = (name: string) => `${base}/api/boards/${encodeURIComponent(name)}`;
const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);
const sha = (data: Uint8Array) => new Bun.CryptoHasher("sha256").update(data).digest("hex");
const call = (method: string, url: string, key?: string, body?: Uint8Array) => fetch(url, { method, headers: key ? { "x-timer-key": key } : {}, body: body as BodyInit | undefined });
const list = async (key = soundboard) => (await (await call("GET", `${base}/api/boards`, key)).json()) as { boards: { name: string; bytes: number; sha256: string; saved: number }[]; free: number; max: number };

async function start() {
  shell = Bun.spawn(["bun", join(import.meta.dir, "../tools/dev.ts"), String(PORT)], {
    env: { ...process.env, TIMER_BOARDS: dir, TIMER_BOARD_MAX: "5000" },
    stdout: "ignore",
    stderr: "inherit",
  });
  for (let i = 0; ; i++) {
    try {
      await fetch(base + "/api/state");
      return;
    } catch {
      if (i > 50) throw new Error("dev shell did not start");
      await sleep(50);
    }
  }
}

beforeAll(async () => {
  await start();
  soundboard = ((await (await call("POST", base + "/api/cuekey", "dev")).json()) as { key: string }).key;
});
afterAll(() => {
  shell.kill();
  rmSync(dir, { recursive: true, force: true });
});

describe("boards kept on the tablet", () => {
  test("a board is stored, listed, read back and deleted with the soundboard key", async () => {
    const pack = bytes(3000);
    const put = await call("PUT", at("IN YOUR FACE"), soundboard, pack);
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ name: "IN YOUR FACE", bytes: 3000, sha256: sha(pack), replaced: false });

    const all = await list();
    expect(all.boards.map((b) => b.name)).toEqual(["IN YOUR FACE"]);
    expect(all.boards[0]).toMatchObject({ bytes: 3000, sha256: sha(pack) });
    expect(Math.abs(all.boards[0].saved - Date.now())).toBeLessThan(5000);
    expect(all.free).toBeGreaterThan(0);
    expect(all.max).toBe(5000);

    const got = await call("GET", at("IN YOUR FACE"), soundboard);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-length")).toBe("3000");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(pack);

    const gone = await call("DELETE", at("IN YOUR FACE"), soundboard);
    expect(gone.status).toBe(200);
    expect((await list()).boards).toEqual([]);
    expect((await call("GET", at("IN YOUR FACE"), soundboard)).status).toBe(404);
    expect((await call("DELETE", at("IN YOUR FACE"), soundboard)).status).toBe(404);
  });

  test("storing under a name again replaces that board; other boards stay", async () => {
    await call("PUT", at("Christmas"), soundboard, bytes(100, 1));
    await call("PUT", at("brexiles"), soundboard, bytes(200, 2));
    const again = await call("PUT", at("Christmas"), soundboard, bytes(150, 3));
    expect(await again.json()).toMatchObject({ bytes: 150, sha256: sha(bytes(150, 3)), replaced: true });
    const all = await list();
    expect(all.boards.map((b) => [b.name, b.bytes])).toEqual([
      ["brexiles", 200],
      ["Christmas", 150],
    ]);
    expect(new Uint8Array(await (await call("GET", at("Christmas"), soundboard)).arrayBuffer())).toEqual(bytes(150, 3));
  });

  test("a name with an umlaut, a date and brackets comes back as sent", async () => {
    const name = "Fücks Brew 2026-12-14 1143 (v2)";
    expect((await call("PUT", at(name), soundboard, bytes(10))).status).toBe(200);
    expect((await list()).boards.map((b) => b.name)).toContain(name);
    // The same letters sent the way a Mac file name spells them (u plus a combining mark) are the same board.
    expect((await call("GET", at(name.normalize("NFD")), soundboard)).status).toBe(200);
    expect((await call("DELETE", at(name), soundboard)).status).toBe(200);
  });

  test("the tablet's own key may do the same", async () => {
    expect((await call("PUT", at("owner"), "dev", bytes(10))).status).toBe(200);
    expect((await list("dev")).boards.map((b) => b.name)).toContain("owner");
    expect((await call("GET", at("owner"), "dev")).status).toBe(200);
    expect((await call("DELETE", at("owner"), "dev")).status).toBe(200);
  });

  test("A19: no key, a wrong key, a phone's pass and the desk pass get nothing: no list, no board, no write, no delete", async () => {
    const before = await list();
    const pass = ((await (await call("POST", base + "/api/pass", "dev")).json()) as { pass: string }).pass;
    const desk = ((await (await call("POST", base + "/api/desk", soundboard)).json()) as { pass: string }).pass;
    for (const key of [undefined, "nope", pass, desk]) {
      expect((await call("GET", `${base}/api/boards`, key)).status).toBe(403);
      expect((await call("GET", at("Christmas"), key)).status).toBe(403);
      expect((await call("PUT", at("Christmas"), key, bytes(10))).status).toBe(403);
      expect((await call("PUT", at("fresh"), key, bytes(10))).status).toBe(403);
      expect((await call("DELETE", at("Christmas"), key)).status).toBe(403);
    }
    expect(await list()).toMatchObject({ boards: before.boards });
    // The old soundboard key stops with a new one.
    const old = soundboard;
    soundboard = ((await (await call("POST", base + "/api/cuekey?new=1", "dev")).json()) as { key: string }).key;
    expect((await call("GET", `${base}/api/boards`, old)).status).toBe(403);
    expect((await list()).boards.length).toBe(before.boards.length);
  });

  test("a name that could leave the folder, or is no name, is refused and stores nothing", async () => {
    const before = (await list()).boards.length;
    for (const name of ["../..", "../state", "a/b", "a\\b", ".hidden", "trailing.", "trailing ", " leading", "x".repeat(81), "a\nb", "a:b", "a?b"]) {
      const res = await call("PUT", at(name), soundboard, bytes(10));
      expect([name, res.status]).toEqual([name, 400]);
      expect((await call("GET", at(name), soundboard)).status).toBe(400);
      expect((await call("DELETE", at(name), soundboard)).status).toBe(400);
    }
    expect((await call("PUT", `${base}/api/boards/`, soundboard, bytes(10))).status).toBe(400);
    expect((await list()).boards.length).toBe(before);
    expect(readdirSync(dir).filter((f) => !f.endsWith(".soundboard") && !f.endsWith(".sha"))).toEqual([]);
  });

  test("a board over the size limit and an empty one are refused", async () => {
    expect((await call("PUT", at("big"), soundboard, bytes(5001))).status).toBe(413);
    expect((await call("PUT", at("exact"), soundboard, bytes(5000))).status).toBe(200);
    expect((await call("PUT", at("empty"), soundboard, new Uint8Array(0))).status).toBe(400);
    const names = (await list()).boards.map((b) => b.name);
    expect(names).toContain("exact");
    expect(names).not.toContain("big");
    expect(names).not.toContain("empty");
    await call("DELETE", at("exact"), soundboard);
  });

  test("an upload cut off half way stores nothing and keeps the board that was there", async () => {
    const before = await list();
    await new Promise<void>((resolve) => {
      const socket = connect(PORT, "127.0.0.1", () => {
        socket.write(`PUT /api/boards/Christmas HTTP/1.1\r\nHost: x\r\nX-Timer-Key: ${soundboard}\r\nContent-Length: 4000\r\n\r\n`);
        socket.write(Buffer.alloc(500, 7));
        setTimeout(() => (socket.destroy(), resolve()), 150);
      });
    });
    await sleep(300);
    expect(await list()).toMatchObject({ boards: before.boards });
    expect(new Uint8Array(await (await call("GET", at("Christmas"), soundboard)).arrayBuffer())).toEqual(bytes(150, 3));
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  test("A20: the boards are apart from the show: a new lineup state and a restart of the app leave them", async () => {
    const before = await list();
    expect(before.boards.length).toBeGreaterThan(0);
    const v = ((await (await fetch(base + "/api/state")).json()) as { v: number }).v;
    expect((await call("POST", `${base}/api/state?v=${v}`, "dev", new TextEncoder().encode(`{"slots":[]}`))).status).toBe(200);
    expect(await list()).toMatchObject({ boards: before.boards });

    shell.kill();
    await shell.exited;
    await start();
    // A fresh shell has a fresh soundboard key (the tablet keeps its own in the preferences).
    soundboard = ((await (await call("POST", base + "/api/cuekey", "dev")).json()) as { key: string }).key;
    expect(await list()).toMatchObject({ boards: before.boards });
    expect(new Uint8Array(await (await call("GET", at("brexiles"), soundboard)).arrayBuffer())).toEqual(bytes(200, 2));
  });

  test("other methods on the store are refused", async () => {
    expect((await call("POST", `${base}/api/boards`, soundboard, bytes(10))).status).toBe(405);
    expect((await call("POST", at("Christmas"), soundboard, bytes(10))).status).toBe(405);
  });
});
