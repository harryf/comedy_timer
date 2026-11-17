// Stand-in for the tablet shell, for work on the Mac. Same API as the Kotlin
// server: GET /api/state (long poll), POST /api/state, GET /api/info.
//   bun tools/dev.ts [port]        then open /display.html and /host.html#k=dev

import { existsSync } from "node:fs";
import { join, normalize } from "node:path";

const WWW = join(import.meta.dir, "../android/app/src/main/assets/www");
const port = Number(process.argv[2] ?? 8080);
const KEY = "dev";

let v = 0;
let state = "null";
let waiters: (() => void)[] = [];

const body = () => `{"v":${v},"now":${Date.now()},"state":${state}}`;
const json = (text: string, status = 200) =>
  new Response(text, { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 60,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/state" && req.method === "GET") {
      const wait = url.searchParams.get("wait");
      if (wait !== null && Number(wait) === v) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 25_000);
          waiters.push(() => (clearTimeout(t), resolve()));
        });
      }
      return json(body());
    }
    if (url.pathname === "/api/state" && req.method === "POST") {
      if (req.headers.get("x-timer-key") !== KEY) return json(`{"error":"key"}`, 403);
      if (Number(url.searchParams.get("v")) !== v) return json(body(), 409);
      state = JSON.stringify(JSON.parse(await req.text()));
      v++;
      const wake = waiters;
      waiters = [];
      for (const w of wake) w();
      return json(body());
    }
    if (url.pathname === "/api/info") return json(JSON.stringify({ ip: "127.0.0.1", port, key: KEY }));

    const path = normalize(url.pathname === "/" ? "/host.html" : url.pathname);
    const file = join(WWW, path);
    if (!file.startsWith(WWW) || !existsSync(file)) return new Response("not found", { status: 404 });
    return new Response(Bun.file(file), { headers: { "cache-control": "no-cache" } });
  },
});
console.log(`dev shell on http://127.0.0.1:${port}  display: /display.html  host: /host.html#k=${KEY}`);
