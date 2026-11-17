// The tablet screen. Reads the shared state and draws one of: the set clock,
// the host card, a room-facing promo screen (start, break, end) or idle.

import { clock, mmss, minutesLabel, type Person, type Slot, type State } from "./core/state";
import type { Pack, PackEvent } from "./core/lineup";
import { Sync } from "./sync";
import { at, avatar, esc, qrSvg, SITE_HANDLE, SITE_LABEL, SITE_QR } from "./ui";

const EVENTS_URL = "https://inyourfacecomedy.ch/events.json";
const SLIDE_MS = 14_000;
const CONNECT_MS = 120_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $("root");
const flashEl = $("flash");
const connectEl = $("connect");

let pack: Pack = { built: "", comedians: [], shows: [], events: [] };
let events: PackEvent[] = [];
let info: { ip: string; port: number; key: string } | null = null;
let connectUntil = 0;
let drawn = "";

const sync = new Sync(() => frame());

// ---- clock fitting ---------------------------------------------------------
// Digits sit in equal cells so the clock does not wobble as numbers change.
// Sizes come from the font's real metrics, measured once the font is loaded.

type Metrics = { digitEm: number; colonEm: number; inkEm: number; inkCentreEm: number };
let metrics: Metrics = { digitEm: 0.5, colonEm: 0.26, inkEm: 0.72, inkCentreEm: 0.5 };

function measureFont() {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const px = 200;
  ctx.font = `${px}px Anton`;
  let digit = 0;
  let ascent = 0;
  for (const d of "0123456789") {
    const m = ctx.measureText(d);
    digit = Math.max(digit, m.width);
    ascent = Math.max(ascent, m.actualBoundingBoxAscent);
  }
  const any = ctx.measureText("0");
  const fontAscent = any.fontBoundingBoxAscent;
  const fontDescent = any.fontBoundingBoxDescent;
  // With line-height 1 the baseline sits here inside the 1em line box:
  const baseline = (px - (fontAscent + fontDescent)) / 2 + fontAscent;
  metrics = {
    digitEm: (digit / px) * 1.04,
    colonEm: (ctx.measureText(":").width / px) * 1.1,
    inkEm: ascent / px,
    inkCentreEm: (baseline - ascent / 2) / px,
  };
}

function clockHtml(text: string): string {
  return [...text].map((c) => (c === ":" ? `<i class="c">:</i>` : `<i>${c}</i>`)).join("");
}

/** Size the clock so `shape` (for example "0:00" or "00:00") fills its box. */
function fitClock(el: HTMLElement, shape: string, maxStretch: number) {
  const box = el.parentElement!.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const digits = [...shape].filter((c) => c !== ":").length;
  const widthEm = digits * metrics.digitEm + metrics.colonEm;
  const size = Math.min(box.width / widthEm, box.height / metrics.inkEm);
  const stretch = Math.min(maxStretch, box.height / (size * metrics.inkEm));
  el.style.fontSize = `${size}px`;
  el.style.setProperty("--digit", `${metrics.digitEm}em`);
  el.style.setProperty("--colon", `${metrics.colonEm}em`);
  // Move the ink (not the line box) to the middle of the box, then stretch around it.
  const shift = box.height / 2 - metrics.inkCentreEm * size;
  el.style.transformOrigin = `50% ${metrics.inkCentreEm * size}px`;
  el.style.transform = `translateY(${shift}px) scaleY(${stretch})`;
}

// ---- pieces ----------------------------------------------------------------

const hostNames = (s: State) => s.hosts.map((h) => h.name).join(" & ");
const hostHandles = (s: State) => s.hosts.map((h) => at(h.handle)).filter(Boolean).join("  ");
const slotById = (s: State, id: string | null) => s.slots.find((x) => x.id === id) ?? null;

function setScreen(s: State): string {
  const act = slotById(s, s.onStage);
  const mins = minutesLabel(s.timer!.limitSec / 60);
  return `
  <section class="set">
    <header class="set__head">
      <img class="set__logo" src="/logo.png" alt="">
      <div class="set__who">
        ${act ? `<div class="set__name">${esc(act.name)}</div><div class="set__handle">${esc(at(act.handle))}</div>` : `<div class="set__name set__name--plain">${SITE_LABEL}</div>`}
      </div>
      <div class="set__limit"><b>${mins}</b><span>MIN</span><em id="over"></em></div>
    </header>
    <div class="clockbox"><div class="clock" id="clock"></div></div>
    <div class="bar"><i id="bar"></i></div>
  </section>`;
}

function linkScreen(s: State): string {
  const next = slotById(s, s.nextId);
  return `
  <section class="link">
    <header class="link__head">
      <img class="link__logo" src="/logo.png" alt="">
      <div>
        <div class="eyebrow">${s.hosts.length > 1 ? "Your hosts" : "Your host"}</div>
        <div class="link__name">${esc(hostNames(s) || "Host")}</div>
        <div class="link__handle">${esc(hostHandles(s))}</div>
      </div>
    </header>
    <div class="clockbox clockbox--link"><div class="clock clock--link" id="clock"></div></div>
    ${
      next
        ? `<footer class="next">
            <span class="next__label">NEXT</span>
            ${avatar(next, "avatar next__photo")}
            <span class="next__who"><b>${esc(next.name)}</b><small>${esc(at(next.handle))}</small></span>
            <span class="next__min"><b>${minutesLabel(next.minutes)}</b> MIN</span>
          </footer>`
        : `<footer class="next next--none"><span class="next__label">${SITE_LABEL}</span></footer>`
    }
  </section>`;
}

function upcoming(now: number): PackEvent[] {
  return events
    .filter((e) => Date.parse(e.start) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .slice(0, 6);
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Zurich" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" });

function personCard(p: Person, tag: string, dim: boolean): string {
  return `<li class="card${dim ? " card--dim" : ""}">
    ${avatar(p, "avatar card__photo")}
    ${tag ? `<span class="card__tag">${tag}</span>` : ""}
    <b>${esc(p.name)}</b>
    <small>${esc(at(p.handle))}</small>
  </li>`;
}

function promoScreen(s: State, slide: "lineup" | "upcoming" | "plain", now: number): string {
  const kind = s.screen as "start" | "break" | "end";
  const eyebrow = { start: "Tonight", break: "Break, back soon", end: "That's the show. Thank you!" }[kind];
  const people = s.hosts.length + s.slots.length;
  const cols = people <= 3 ? Math.max(people, 1) : people <= 9 ? 3 : people <= 16 ? 4 : 5;
  const rows = Math.ceil(people / cols) || 1;

  let body = "";
  if (slide === "lineup") {
    const head = kind === "end" ? "Follow tonight's comedians" : kind === "break" ? "On tonight" : "On stage tonight";
    body = `<h2 class="promo__sub">${head}</h2>
      <ul class="cards" style="--cols:${cols};--rows:${rows};--name:${cols >= 4 ? 4 : 4.8}vh;--handle:${cols >= 5 ? 1.9 : cols === 4 ? 2.4 : 2.9}vh">
        ${s.hosts.map((h) => personCard(h, "HOST", false)).join("")}
        ${s.slots.map((x: Slot) => personCard(x, "", kind === "break" && x.done)).join("")}
      </ul>`;
  } else if (slide === "upcoming") {
    body = `<h2 class="promo__sub">Coming up</h2>
      <ul class="events">
        ${upcoming(now)
          .map((e) => {
            const d = new Date(e.start);
            return `<li><span class="events__date">${dayFmt.format(d)}<small>${timeFmt.format(d)}</small></span><b>${esc(e.name)}</b><em>${esc(e.venue)}</em></li>`;
          })
          .join("")}
      </ul>`;
  } else {
    body = `<div class="plain"><p>Live stand-up comedy in Zürich</p><p class="plain__big">${SITE_LABEL}</p></div>`;
  }

  return `
  <section class="promo promo--${kind}">
    <div class="promo__main">
      <header class="promo__head">
        <div class="eyebrow eyebrow--marker">${eyebrow}${kind === "break" ? ` <span id="clock" class="promo__clock"></span>` : ""}</div>
        <h1 class="promo__title">${esc(s.show.name || "IN YOUR FACE Comedy")}</h1>
      </header>
      <div class="promo__body">${body}</div>
    </div>
    <aside class="promo__side">
      <img class="promo__logo" src="/logo-spin.gif" alt="">
      <div class="promo__qr">${qrSvg(SITE_QR)}</div>
      <div class="promo__cta">More shows</div>
      <div class="promo__site">${SITE_LABEL}</div>
      <div class="promo__ig">@${SITE_HANDLE}</div>
    </aside>
  </section>`;
}

function idleScreen(): string {
  return `
  <section class="idle">
    <img class="idle__logo" src="/logo-spin.gif" alt="">
    <div class="idle__site">${SITE_LABEL}</div>
    <div class="idle__hint">Tap the screen to connect a host phone</div>
  </section>`;
}

function connectPanel(): string {
  if (!info) return "";
  if (!info.ip) return `<div class="connect__card"><h3>No WiFi</h3><p>Join the tablet to a WiFi network or a phone hotspot, then tap again.</p></div>`;
  const base = `http://${info.ip}:${info.port}`;
  return `<div class="connect__card">
    <div class="connect__qr">${qrSvg(`${base}/#k=${info.key}`)}</div>
    <div>
      <h3>Host remote</h3>
      <p>Join the same WiFi as the tablet, then scan.</p>
      <p class="connect__url">${base}</p>
      <p class="connect__small">Tap to hide</p>
    </div>
  </div>`;
}

// ---- frame -----------------------------------------------------------------

function frame() {
  const s = sync.state;
  const now = sync.now();

  let slide: "lineup" | "upcoming" | "plain" = "plain";
  if (s.screen === "start" || s.screen === "break" || s.screen === "end") {
    const slides: ("lineup" | "upcoming")[] = [];
    if (s.hosts.length + s.slots.length > 0) slides.push("lineup");
    if (upcoming(now).length > 0) slides.push("upcoming");
    if (slides.length) slide = slides[Math.floor(Math.max(0, now - s.screenSince) / SLIDE_MS) % slides.length];
  }
  const screen = s.screen === "set" && !s.timer ? "idle" : s.screen;

  // Redraw the static parts only when something they show has changed.
  const sig = `${sync.v}|${screen}|${slide}|${events.length}`;
  if (sig !== drawn) {
    drawn = sig;
    document.body.className = `scr-${screen}`;
    root.innerHTML =
      screen === "set" ? setScreen(s) : screen === "link" ? linkScreen(s) : screen === "idle" ? idleScreen() : promoScreen(s, slide, now);
    lastShape = "";
  }

  const clockEl = document.getElementById("clock");
  if (screen === "set" && s.timer && clockEl) {
    const c = clock(s.timer, s.defaults.warnSec, now);
    const text = mmss(c.elapsedSec);
    // Size for the longest value this set should reach, so the digits do not jump.
    const shape = Math.max(s.timer.limitSec, c.elapsedSec) >= 600 ? "00:00" : "0:00";
    paintClock(clockEl, text, shape, 1.3);
    document.body.dataset.phase = c.phase;
    flashEl.classList.toggle("on", c.flash);
    $("bar").style.width = `${c.used * 100}%`;
    $("over").textContent = c.phase === "over" ? `+${mmss(c.overSec)} OVER` : "";
  } else {
    delete document.body.dataset.phase;
    flashEl.classList.remove("on");
    if (clockEl && (screen === "link" || screen === "break")) {
      const text = mmss((now - s.screenSince) / 1000);
      if (screen === "link") paintClock(clockEl, text, text.length > 4 ? "00:00" : "0:00", 1);
      else clockEl.textContent = text;
    }
  }

  const showConnect = Date.now() < connectUntil;
  connectEl.hidden = !showConnect;
}

let lastText = "";
let lastShape = "";
function paintClock(el: HTMLElement, text: string, shape: string, maxStretch: number) {
  if (shape !== lastShape) {
    fitClock(el, shape, maxStretch);
    lastShape = shape;
    lastText = "";
  }
  if (text !== lastText) {
    el.innerHTML = clockHtml(text);
    lastText = text;
  }
}

// ---- start -----------------------------------------------------------------

async function loadInfo() {
  try {
    info = await (await fetch("/api/info", { cache: "no-store" })).json();
  } catch {
    info = null;
  }
  connectEl.innerHTML = connectPanel();
}

async function refreshEvents() {
  try {
    const res = await fetch(EVENTS_URL, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) return;
    type Live = { show: string; name: string; start: string; venue_name: string; status?: string };
    const live = ((await res.json()) as { events: Live[] }).events
      .filter((e) => e.status !== "EventCancelled")
      .map((e) => ({ show: e.show, name: e.name, start: e.start, venue: e.venue_name }));
    if (live.length) {
      events = live;
      try {
        localStorage.setItem("events", JSON.stringify(live));
      } catch {}
    }
  } catch {
    // Offline is the normal case in a venue.
  }
}

document.addEventListener("click", () => {
  if (Date.now() < connectUntil) {
    connectUntil = 0;
  } else {
    connectUntil = Date.now() + CONNECT_MS;
    void loadInfo();
  }
  frame();
});
window.addEventListener("resize", () => {
  lastShape = "";
  drawn = "";
  frame();
});

(async () => {
  try {
    pack = await (await fetch("/pack/pack.json")).json();
  } catch {}
  events = pack.events;
  try {
    const saved = JSON.parse(localStorage.getItem("events") ?? "null") as PackEvent[] | null;
    if (saved?.length) events = saved;
  } catch {}
  await document.fonts.load("200px Anton").catch(() => {});
  await document.fonts.ready;
  measureFont();
  setInterval(frame, 100);
  void refreshEvents();
  setInterval(refreshEvents, 6 * 3600_000);
  void sync.run();
})();
