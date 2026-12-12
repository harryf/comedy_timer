// Stand-in for the tablet shell, for work on the Mac. Same API as the Kotlin
// server: GET /api/state (long poll), POST /api/state, GET /api/info.
//   bun tools/dev.ts [port]        then open /display.html and /host.html#k=dev

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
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
function paired(req: Request): boolean {
  const sent = req.headers.get("x-timer-key");
  return sent === KEY || (pass !== null && sent === pass && Date.now() < passUntil);
}

const body = () => `{"v":${v},"now":${Date.now()},"clients":${openRemotes()},"state":${state}}`;
const json = (text: string, status = 200) =>
  new Response(text, { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 60,
  async fetch(req) {
    const url = new URL(req.url);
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
        pass = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
        passUntil = Date.now() + PASS_MS;
      }
      return json(JSON.stringify({ pass, until: passUntil }));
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
