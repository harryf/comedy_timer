// Stand-in for the tablet shell, for work on the Mac. Same API as the Kotlin
// server: GET /api/state (long poll), POST /api/state, GET /api/info.
//   bun tools/dev.ts [port]        then open /display.html and /host.html#k=dev

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";

const WWW = join(import.meta.dir, "../android/app/src/main/assets/www");
const port = Number(process.argv[2] ?? 8080);
const KEY = "dev";
// Refreshed content lands here and wins over the built pack, as filesDir/pack does on the tablet.
const OVERLAY = join(import.meta.dir, "../.dev-pack");
const SAFE_PATH = /^((photos|flyers)\/)?[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png|webp|json)$/;
const started = Date.now();

let v = 0;
let state = "null";
let waiters: (() => void)[] = [];
// Remotes that asked for the state lately, by the id they send as `c`.
const remotes = new Map<string, number>();
const REMOTE_MS = 15_000;
const REMOTE_ID = /^[A-Za-z0-9]{1,16}$/;

function openRemotes(): number {
  for (const [id, at] of remotes) if (Date.now() - at > REMOTE_MS) remotes.delete(id);
  return remotes.size;
}
function wakeAll() {
  const wake = waiters;
  waiters = [];
  for (const w of wake) w();
}

// A second key for further phones, as on the tablet: made on the first ask, good for 12 hours.
const PASS_MS = Number(process.env.TIMER_PASS_MS ?? 12 * 3600_000);
let pass: string | null = null;
let passUntil = 0;
// The desk pass: what the soundboard opens the control page with. Its own key, so "Stop this link"
// on a phone does not cut the laptop off, and every ask gives it another 12 hours.
let desk: string | null = null;
let deskUntil = 0;
function paired(req: Request): boolean {
  const sent = req.headers.get("x-timer-key");
  const now = Date.now();
  return sent === KEY || (pass !== null && sent === pass && now < passUntil) || (desk !== null && sent === desk && now < deskUntil);
}

const newKey = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");

// Cues from another app (the soundboard): queued here, run by the display page, answered to the sender.
// The soundboard key may send cues and nothing else.
const CUE_NAMES = new Set(["preshow", "open", "next", "break", "restart", "end", "undo"]);
const CUE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const CUE_WAIT_MS = Number(process.env.TIMER_CUE_MS ?? 4_000);
const CUE_KEEP_MS = 60_000;
type Cue = { id: string; cue: string; at: number; answer: string | null; wake: (() => void)[] };
let cues: Cue[] = [];
let cueWaiters: (() => void)[] = [];
let cueKey: string | null = null;
const mayCue = (req: Request) => paired(req) || (cueKey !== null && req.headers.get("x-timer-key") === cueKey);
// A cue is handed out until it is answered or too old. It is not marked as taken: a poll whose
// connection died would take the cue with it. The display page skips nothing twice by itself, and
// the state remembers the id of the last cue applied.
const open = (c: Cue) => c.answer === null && Date.now() - c.at < CUE_WAIT_MS;

// Soundboards kept for the Soundboard app (docs/api.md, "Boards"): one file per board in a folder
// of its own, apart from the show state. Only the soundboard key and the tablet's own key reach them.
const BOARDS = process.env.TIMER_BOARDS ?? join(import.meta.dir, "../.dev-boards");
const BOARD_MAX = Number(process.env.TIMER_BOARD_MAX ?? 1024 ** 3);
const BOARD_COUNT = 50;
const BOARD_KEEP_FREE = Number(process.env.TIMER_BOARD_FREE ?? 0);
// A letter or digit first and last (or a closing bracket last), 80 characters at most: no path, no hidden file.
const BOARD_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N} ._()&'-]{0,78}[\p{L}\p{N})])?$/u;
const boardFile = (name: string) => join(BOARDS, name + ".soundboard");
const boardFree = () => {
  mkdirSync(BOARDS, { recursive: true });
  const s = statfsSync(BOARDS);
  return s.bavail * s.bsize;
};
async function boardSha(file: string): Promise<string> {
  const note = file + ".sha";
  if (existsSync(note) && statSync(note).mtimeMs >= statSync(file).mtimeMs) return readFileSync(note, "utf8").trim();
  const hash = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(file).stream()) hash.update(chunk);
  const hex = hash.digest("hex");
  writeFileSync(note, hex);
  return hex;
}
const boardNames = () => (existsSync(BOARDS) ? readdirSync(BOARDS).filter((x) => x.endsWith(".soundboard")).map((x) => x.slice(0, -11).normalize("NFC")) : []);
async function boards(req: Request, url: URL): Promise<Response> {
  const sent = req.headers.get("x-timer-key");
  if (sent !== KEY && (cueKey === null || sent !== cueKey)) return json(`{"error":"key"}`, 403);
  if (url.pathname === "/api/boards") {
    if (req.method !== "GET") return json(`{"error":"method"}`, 405);
    const list = [];
    for (const name of boardNames().sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }))) {
      const s = statSync(boardFile(name));
      list.push({ name, bytes: s.size, sha256: await boardSha(boardFile(name)), saved: Math.round(s.mtimeMs) });
    }
    return json(JSON.stringify({ boards: list, free: boardFree(), max: BOARD_MAX }));
  }
  if (req.method !== "GET" && req.method !== "PUT" && req.method !== "DELETE") return json(`{"error":"method"}`, 405);
  let name: string;
  try {
    name = decodeURIComponent(url.pathname.slice("/api/boards/".length)).normalize("NFC");
  } catch {
    return json(`{"error":"name"}`, 400);
  }
  if (!BOARD_NAME.test(name)) return json(`{"error":"name"}`, 400);
  const file = boardFile(name);
  if (req.method === "GET") {
    if (!existsSync(file)) return json(`{"error":"not found"}`, 404);
    return new Response(Bun.file(file), {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.soundboard`,
        "x-board-sha256": await boardSha(file),
        "cache-control": "no-store",
      },
    });
  }
  if (req.method === "DELETE") {
    if (!existsSync(file)) return json(`{"error":"not found"}`, 404);
    rmSync(file);
    rmSync(file + ".sha", { force: true });
    return json(`{"ok":true}`);
  }
  const given = req.headers.get("content-length");
  if (given === null) return req.headers.has("transfer-encoding") ? json(`{"error":"length"}`, 411) : json(`{"error":"body"}`, 400);
  const length = Number(given);
  if (!Number.isInteger(length) || length <= 0) return json(`{"error":"body"}`, 400);
  if (length > BOARD_MAX) return json(`{"error":"size"}`, 413);
  const replaced = existsSync(file);
  if (!replaced && boardNames().length >= BOARD_COUNT) return json(`{"error":"count"}`, 507);
  if (boardFree() - length < BOARD_KEEP_FREE) return json(`{"error":"room"}`, 507);
  // Into a file of its own first: a board is there whole or not at all.
  const tmp = join(BOARDS, `up-${newKey(8)}.tmp`);
  const sink = Bun.file(tmp).writer();
  const hash = new Bun.CryptoHasher("sha256");
  let got = 0;
  try {
    if (req.body) {
      for await (const chunk of req.body) {
        got += chunk.length;
        if (got > length) break;
        hash.update(chunk);
        sink.write(chunk);
      }
    }
  } catch {
    got = -1;
  }
  await sink.end();
  if (got !== length) {
    rmSync(tmp, { force: true });
    return json(`{"error":"short"}`, 400);
  }
  const sha256 = hash.digest("hex");
  renameSync(tmp, file);
  writeFileSync(file + ".sha", sha256);
  return json(JSON.stringify({ name, bytes: length, sha256, saved: Math.round(statSync(file).mtimeMs), replaced }));
}
// An upload the shell did not live to finish.
if (existsSync(BOARDS)) for (const x of readdirSync(BOARDS)) if (x.endsWith(".tmp")) rmSync(join(BOARDS, x), { force: true });

const body = () => `{"v":${v},"now":${Date.now()},"clients":${openRemotes()},"state":${state}}`;
const json = (text: string, status = 200) =>
  new Response(text, { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 60,
  // A board with its audio is far over Bun's 128 MB default; the store has its own limit.
  maxRequestBodySize: BOARD_MAX + 1024,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/boards" || url.pathname.startsWith("/api/boards/")) return boards(req, url);
    if (url.pathname === "/api/state" && req.method === "GET") {
      const c = url.searchParams.get("c") ?? "";
      if (REMOTE_ID.test(c) && (remotes.has(c) || openRemotes() < 50)) {
        // A new remote: tell the waiting ones now, not at their next poll.
        if (!remotes.has(c)) wakeAll();
        remotes.set(c, Date.now());
      }
      const wait = url.searchParams.get("wait");
      if (wait !== null && Number(wait) === v) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 8_000);
          waiters.push(() => (clearTimeout(t), resolve()));
        });
      }
      return json(body());
    }
    if (url.pathname === "/api/state" && req.method === "POST") {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      if (Number(url.searchParams.get("v")) !== v) return json(body(), 409);
      state = JSON.stringify(JSON.parse(await req.text()));
      v++;
      wakeAll();
      return json(body());
    }
    if (url.pathname === "/api/pass" && req.method === "POST") {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      if (url.searchParams.has("end")) {
        pass = null;
        passUntil = 0;
        return json(`{"pass":null,"until":0}`);
      }
      if (pass === null || Date.now() >= passUntil) {
        pass = newKey(10);
        passUntil = Date.now() + PASS_MS;
      }
      return json(JSON.stringify({ pass, until: passUntil }));
    }
    if (url.pathname === "/api/cuekey" && req.method === "POST") {
      // Only the tablet's own key: a pass runs out after 12 hours and must not leave a lasting key behind.
      if (req.headers.get("x-timer-key") !== KEY) return json(`{"error":"key"}`, 403);
      if (cueKey === null || url.searchParams.has("new")) {
        cueKey = newKey(16);
        // A page opened with the old soundboard key goes with it.
        desk = null;
        deskUntil = 0;
      }
      return json(JSON.stringify({ key: cueKey }));
    }
    if (url.pathname === "/api/desk" && req.method === "POST") {
      // The soundboard key or the tablet's own key. Not a phone's pass: a link that runs out must not make one that lasts longer.
      const sent = req.headers.get("x-timer-key");
      if (sent !== KEY && (cueKey === null || sent !== cueKey)) return json(`{"error":"key"}`, 403);
      if (desk === null || Date.now() >= deskUntil) desk = newKey(10);
      deskUntil = Date.now() + PASS_MS;
      return json(JSON.stringify({ pass: desk, until: deskUntil }));
    }
    if (url.pathname === "/api/cue" && req.method === "GET") {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      if (!cues.some(open)) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 8_000);
          cueWaiters.push(() => (clearTimeout(t), resolve()));
        });
      }
      const ready = cues.filter(open);
      return json(JSON.stringify({ cues: ready.map((c) => ({ id: c.id, cue: c.cue })) }));
    }
    if (url.pathname === "/api/cue" && req.method === "POST" && url.searchParams.has("done")) {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      const c = cues.find((x) => x.id === url.searchParams.get("done"));
      const answer = JSON.stringify(JSON.parse(await req.text()));
      if (c && c.answer === null) {
        c.answer = answer;
        for (const w of c.wake.splice(0)) w();
      }
      return json(`{"ok":true}`);
    }
    if (url.pathname === "/api/cue" && req.method === "POST") {
      if (!mayCue(req)) return json(`{"error":"key"}`, 403);
      let ask: { cue?: unknown; id?: unknown };
      try {
        ask = JSON.parse(await req.text());
      } catch {
        return json(`{"error":"body"}`, 400);
      }
      if (typeof ask.cue !== "string" || !CUE_NAMES.has(ask.cue)) return json(`{"error":"cue"}`, 400);
      if (ask.id !== undefined && (typeof ask.id !== "string" || !CUE_ID.test(ask.id))) return json(`{"error":"id"}`, 400);
      cues = cues.filter((c) => Date.now() - c.at < CUE_KEEP_MS);
      const id = (ask.id as string | undefined) ?? newKey(12);
      // The same id again is the same press sent twice: it gets the first one's answer.
      let c = cues.find((x) => x.id === id);
      if (!c) {
        c = { id, cue: ask.cue, at: Date.now(), answer: null, wake: [] };
        cues.push(c);
        for (const w of cueWaiters.splice(0)) w();
      }
      if (c.answer === null) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, CUE_WAIT_MS);
          c.wake.push(() => (clearTimeout(t), resolve()));
        });
      }
      // No display page took it in time. It is not run later: a stale jingle must not step the show.
      return c.answer !== null ? json(c.answer) : json(JSON.stringify({ id, ok: false, why: "display" }), 503);
    }
    if (url.pathname === "/api/mirror" && req.method === "POST") {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      const { items } = (await req.json()) as { items: { url: string; path: string }[] };
      const results = [];
      for (const item of items) {
        let ok = false;
        try {
          const u = new URL(item.url);
          if (SAFE_PATH.test(item.path) && u.protocol === "https:" && u.host === "inyourfacecomedy.ch") {
            const res = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(12_000) });
            if (res.status === 200) {
              const target = join(OVERLAY, item.path);
              mkdirSync(join(target, ".."), { recursive: true });
              writeFileSync(target, new Uint8Array(await res.arrayBuffer()));
              ok = true;
            }
          }
        } catch {}
        results.push({ path: item.path, ok });
      }
      return json(JSON.stringify({ results }));
    }
    if (url.pathname === "/api/pack" && req.method === "POST") {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      mkdirSync(OVERLAY, { recursive: true });
      writeFileSync(join(OVERLAY, "pack.json"), JSON.stringify(JSON.parse(await req.text())));
      return json(`{"ok":true}`);
    }
    if (url.pathname === "/api/net") {
      if (!paired(req)) return json(`{"error":"key"}`, 403);
      return json(
        JSON.stringify({
          ip: "127.0.0.1",
          gateway: "",
          upSec: Math.round((Date.now() - started) / 1000),
          multicastLock: false,
          keepAlive: { sent: 0, failed: 0, lastError: "dev shell: no keep-alive" },
          clients: [],
          events: [{ at: started, text: "dev shell started" }],
        }),
      );
    }
    if (url.pathname === "/api/info") return json(JSON.stringify({ ip: "127.0.0.1", port, key: KEY }));

    const path = normalize(url.pathname === "/" ? "/host.html" : url.pathname);
    const refreshed = path.startsWith("/pack/") ? join(OVERLAY, path.slice(6)) : "";
    if (refreshed && refreshed.startsWith(OVERLAY) && existsSync(refreshed)) return new Response(Bun.file(refreshed), { headers: { "cache-control": "no-cache" } });
    const file = join(WWW, path);
    if (!file.startsWith(WWW) || !existsSync(file)) return new Response("not found", { status: 404 });
    return new Response(Bun.file(file), { headers: { "cache-control": "no-cache" } });
  },
});
console.log(`dev shell on http://127.0.0.1:${port}  display: /display.html  host: /host.html#k=${KEY}`);
