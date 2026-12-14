// Laptop remote for the tablet: steer the show from this Mac over WiFi.
//
//   bun run remote pair              cable in: read the tablet's address and pairing key over adb, save them
//   bun run remote ip [address]      the tablet moved network: read the address again (cable) or set it
//   bun run remote status [--json]   what the tablet shows, who is on, the clock, the running order
//   bun run remote open [browser]    the host page (the phone controls) in a browser on this Mac, e.g. open brave
//   bun run remote start [act]       start the next act, or the one named (name, @handle, position, id)
//   bun run remote timer             plain timer, no act
//   bun run remote end               end the set (host card)
//   bun run remote restart           restart the clock of the set on stage
//   bun run remote add <s|m:ss>      add or take time: add 30, add -1:00
//   bun run remote minutes <act> <n> set an act's minutes
//   bun run remote next <act>        who goes on next
//   bun run remote screen <name>     idle, start, link, break, end
//   bun run remote lineup <link>     load a Lineup Maker link
//   bun run remote touch on|off      touch control on the tablet
//   bun run remote reset             start the show over: every act still to come, pre-show screen
//   bun run remote undo              put back the state from before this tool's last change
//   bun run remote cue <name>        send a cue as the soundboard does: preshow, open, next, break, restart, end, undo
//   bun run remote boards            the soundboards kept on the tablet
//   bun run remote boards put <file> [name]   keep a board file (.soundboard) there, under its file name or the name given
//   bun run remote boards get <name> [folder] copy one back to this Mac (default: the current folder)
//   bun run remote boards rm <name>  delete one from the tablet
//
// Add --usb to any command to go over the cable (adb forward, port 18080) instead of WiFi.
// The address and key live in .timer-remote.json (mode 600, gitignored). The key is never printed.

import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { normalize, reduce, type Action, type State } from "../src/core/state";
import { commandFor, summary } from "../src/core/remote";
import type { Pack } from "../src/core/lineup";

const ROOT = join(import.meta.dir, "..");
const CONFIG = join(ROOT, ".timer-remote.json");
const UNDO = join(ROOT, ".timer-remote-undo.json");
const USB_PORT = 18080;
const TIMEOUT_MS = 5_000;

type Config = { ip: string; port: number; key: string; pairedAt: string };
type Envelope = { v: number; now: number; state: unknown };

const argv = process.argv.slice(2);
const usb = argv.includes("--usb");
const asJson = argv.includes("--json");
const args = argv.filter((a) => a !== "--usb" && a !== "--json");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function writePrivate(path: string, data: unknown) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
}

function readConfig(): Config {
  if (!existsSync(CONFIG)) fail("Not paired. Plug the tablet in (USB debugging on) and run: bun run remote pair");
  return JSON.parse(readFileSync(CONFIG, "utf8")) as Config;
}

function adb(cmd: string[]): { ok: boolean; out: string } {
  const r = Bun.spawnSync(["adb", ...cmd]);
  return { ok: r.exitCode === 0, out: (r.stdout.toString() + r.stderr.toString()).trim() };
}

function forwardUsb() {
  const devices = adb(["devices"]).out.split("\n").slice(1).filter((l) => /\tdevice$/.test(l));
  if (devices.length !== 1) fail("Need exactly one tablet on adb (cable in, USB debugging on, prompt accepted).");
  if (!adb(["forward", `tcp:${USB_PORT}`, "tcp:8080"]).ok) fail("adb forward failed.");
}

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
}

/** Asks the tablet for its address and key. /api/info answers the tablet itself only; adb forward arrives as 127.0.0.1. */
async function readInfoOverUsb(): Promise<Config> {
  forwardUsb();
  const res = await get(`http://127.0.0.1:${USB_PORT}/api/info`).catch(() => fail("The app does not answer over USB. Is it running on the tablet?"));
  if (!res.ok) fail(`The tablet refused /api/info (${res.status}).`);
  const info = (await res.json()) as { ip: string; port: number; key: string };
  if (!info.key) fail("The tablet sent no key.");
  return { ip: info.ip, port: info.port, key: info.key, pairedAt: new Date().toISOString() };
}

async function reachable(base: string): Promise<boolean> {
  // The first packet after a quiet spell can get lost at some venues (see CLAUDE.md, WiFi): try twice.
  for (let i = 0; i < 2; i++) {
    try {
      if ((await get(`${base}/api/state`)).ok) return true;
    } catch {}
  }
  return false;
}

function base(cfg: Config): string {
  if (usb) {
    forwardUsb();
    return `http://127.0.0.1:${USB_PORT}`;
  }
  if (!cfg.ip) fail("No WiFi address saved (the tablet had no network when paired). Run: bun run remote ip");
  return `http://${cfg.ip}:${cfg.port}`;
}

async function fetchState(url: string): Promise<{ env: Envelope; state: State; tabletNow: () => number }> {
  let res: Response | null = null;
  for (let i = 0; i < 2 && !res; i++) res = await get(`${url}/api/state`).catch(() => null);
  if (!res) fail(`Cannot reach the tablet at ${url}. Same WiFi as the tablet? With the cable in: bun run remote ip, or add --usb.`);
  const received = Date.now();
  const env = (await res.json()) as Envelope;
  return { env, state: normalize(env.state), tabletNow: () => env.now + (Date.now() - received) };
}

/** Compare and swap, as the host page does: read, reduce, write against the version read; retry on a clash. */
async function write(url: string, cfg: Config, next: (s: State, now: number) => State): Promise<{ before: State; after: State; now: number }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { env, state, tabletNow } = await fetchState(url);
    const now = tabletNow();
    const after = next(state, now);
    const res = await get(`${url}/api/state?v=${env.v}`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": cfg.key },
      body: JSON.stringify(after),
    }).catch(() => fail("The write did not arrive. Run status to see what the tablet has."));
    if (res.status === 403) fail("The tablet refused the key. Pair again with the cable in: bun run remote pair");
    if (res.status === 409) continue;
    if (!res.ok) fail(`The tablet answered ${res.status}.`);
    return { before: state, after, now };
  }
  fail("Someone else kept changing the show at the same moment. Run the command again.");
}

const verb = args[0];

if (!verb || verb === "help" || verb === "--help") {
  console.log(readFileSync(import.meta.path, "utf8").split("\n").filter((l) => l.startsWith("//")).slice(0, 21).map((l) => l.slice(3)).join("\n"));
  process.exit(0);
}

if (verb === "pair" || (verb === "ip" && !args[1])) {
  const fresh = await readInfoOverUsb();
  const old = existsSync(CONFIG) ? (JSON.parse(readFileSync(CONFIG, "utf8")) as Config) : null;
  writePrivate(CONFIG, verb === "ip" && old ? { ...old, ip: fresh.ip, port: fresh.port } : fresh);
  console.log(verb === "pair" ? `Paired. Key saved to .timer-remote.json (not shown).` : "Address updated.");
  if (!fresh.ip) fail("The tablet has no WiFi address right now. Connect it to the venue WiFi, then: bun run remote ip");
  const url = `http://${fresh.ip}:${fresh.port}`;
  console.log((await reachable(url)) ? `Tablet reachable over WiFi at ${url}.` : `Saved ${url}, but this Mac cannot reach it over WiFi. Same network?`);
  process.exit(0);
}

const cfg = readConfig();

if (verb === "ip") {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(args[1])) fail("Give an IPv4 address, e.g. bun run remote ip 192.168.34.252");
  writePrivate(CONFIG, { ...cfg, ip: args[1] });
  console.log(`Address set to ${args[1]}.`);
  process.exit(0);
}

const url = base(cfg);

if (verb === "open") {
  // The key rides in the fragment, which the browser never sends; the host page stores it and strips it from the address bar.
  // Each browser keeps its own pairing, so pairing one does not pair another.
  const apps: Record<string, string> = { brave: "Brave Browser", chrome: "Google Chrome", safari: "Safari", firefox: "Firefox" };
  const name = args[1]?.toLowerCase();
  if (name && !apps[name]) fail(`Browser must be one of: ${Object.keys(apps).join(", ")}.`);
  const r = Bun.spawnSync(name ? ["open", "-a", apps[name], `${url}/#k=${cfg.key}`] : ["open", `${url}/#k=${cfg.key}`]);
  if (r.exitCode !== 0) fail(`Could not open ${name ? apps[name] : "the default browser"}.`);
  console.log(`Opened the host page at ${url} in ${name ? apps[name] : "the default browser"}, paired.`);
  process.exit(0);
}

if (verb === "status") {
  const { state, tabletNow, env } = await fetchState(url);
  console.log(asJson ? JSON.stringify({ v: env.v, now: tabletNow(), state }, null, 2) : summary(state, tabletNow()));
  process.exit(0);
}

if (verb === "cue") {
  // The same call the soundboard makes (docs/api.md), with this Mac's key. The tablet's screen runs it.
  const res = await fetch(`${url}/api/cue`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": cfg.key },
    body: JSON.stringify({ cue: args[1] ?? "", id: `mac-${Date.now().toString(36)}` }),
    signal: AbortSignal.timeout(8_000),
  }).catch(() => fail(`Cannot reach the tablet at ${url}.`));
  if (res.status === 400) fail("Cue must be one of: preshow, open, next, break, restart, end, undo.");
  if (res.status === 403) fail("The tablet refused the key. Pair again with the cable in: bun run remote pair");
  if (res.status === 404 || res.status === 405) fail("The tablet's app is too old for cues. It needs v1.8.0.");
  console.log(`${res.status} ${await res.text()}`);
  process.exit(res.ok ? 0 : 1);
}

if (verb === "boards") {
  // The store the Soundboard uses (docs/api.md, "Boards"), with this Mac's key.
  const headers = { "x-timer-key": cfg.key };
  const at = (name: string) => `${url}/api/boards/${encodeURIComponent(name)}`;
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  const ask = async (address: string, init: RequestInit & { duplex?: string } = {}) => {
    const res = await fetch(address, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } }).catch(() => fail(`Cannot reach the tablet at ${url}, or it closed the connection.`));
    if (res.status === 403) fail("The tablet refused the key. Pair again with the cable in: bun run remote pair");
    if (res.status === 405 || (res.status === 404 && !address.includes("/api/boards/"))) fail("The tablet's app is too old to keep boards. It needs v1.12.0.");
    if (res.status === 400) fail(`The tablet refused the name or the file: ${await res.text()}`);
    if (res.status === 404) fail("No board of that name on the tablet.");
    if (res.status === 413) fail("That board is over the tablet's size limit (1 GB).");
    if (res.status === 507) fail(`The tablet has no room for it: ${await res.text()}`);
    if (!res.ok) fail(`The tablet answered ${res.status}.`);
    return res;
  };
  const [, what, first, second] = args;
  if (what === undefined) {
    const { boards, free } = (await (await ask(`${url}/api/boards`)).json()) as { boards: { name: string; bytes: number; sha256: string; saved: number }[]; free: number };
    for (const b of boards) console.log(`${b.name}   ${mb(b.bytes)}   ${new Date(b.saved).toLocaleString("sv-SE").slice(0, 16)}   ${b.sha256.slice(0, 12)}`);
    console.log(`${boards.length} board${boards.length === 1 ? "" : "s"} on the tablet, ${(free / 1024 ** 3).toFixed(1)} GB free.`);
  } else if (what === "put" && first) {
    const file = Bun.file(first);
    if (!(await file.exists())) fail(`No file at ${first}.`);
    const name = second ?? basename(first).replace(/\.soundboard$/, "");
    const b = (await (await ask(at(name), { method: "PUT", body: file })).json()) as { bytes: number; sha256: string; replaced: boolean };
    console.log(`${b.replaced ? "Replaced" : "Stored"} "${name}" on the tablet: ${mb(b.bytes)}, sha256 ${b.sha256.slice(0, 12)}.`);
  } else if (what === "get" && first) {
    const res = await ask(at(first));
    const target = join(second ?? ".", first + ".soundboard");
    const bytes = await Bun.write(target, res);
    console.log(`Copied "${first}" to ${target}: ${mb(bytes)}, sha256 ${(res.headers.get("x-board-sha256") ?? "").slice(0, 12)}.`);
  } else if (what === "rm" && first) {
    await ask(at(first), { method: "DELETE" });
    console.log(`Deleted "${first}" from the tablet.`);
  } else fail("Use: boards | boards put <file> [name] | boards get <name> [folder] | boards rm <name>");
  process.exit(0);
}

if (verb === "undo") {
  if (!existsSync(UNDO)) fail("Nothing to undo.");
  const saved = JSON.parse(readFileSync(UNDO, "utf8")) as { state: State; label: string };
  const { now } = await write(url, cfg, () => normalize(saved.state));
  Bun.spawnSync(["rm", "-f", UNDO]);
  console.log(`Undone: ${saved.label}\n`);
  const { state } = await fetchState(url);
  console.log(summary(state, now));
  process.exit(0);
}

// Every other verb is a show action, built the same way the host page builds it.
let pack: Pack = { built: "", comedians: [], shows: [], events: [] };
if (verb === "lineup") {
  const res = await get(`${url}/pack/pack.json`).catch(() => null);
  if (!res?.ok) fail("Could not read the content pack from the tablet.");
  pack = (await res.json()) as Pack;
}

let action: Action | null = null;
const { after, before, now } = await write(url, cfg, (s, t) => {
  const cmd = commandFor(args, s, pack);
  if ("error" in cmd) fail(cmd.error);
  action = cmd.action;
  return reduce(s, cmd.action, t);
});
writePrivate(UNDO, { label: args.join(" "), state: before });
console.log(`Done: ${(action as Action | null)?.type ?? verb}\n`);
console.log(summary(after, now));
