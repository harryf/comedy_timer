// The tablet screen. Reads the shared state and draws one of: the set clock,
// the host card, a room-facing slide (pre-show, break, end) or the logo. A gear
// in the corner opens the settings drawer; with local control on, a tap brings
// up start, end set and screen buttons.

import { bigStep, clock, mmss, stepAction, minutesLabel, type Action, type Person, type Screen, type State } from "./core/state";
import type { Pack, PackEvent, PackShow } from "./core/lineup";
import { HOLD_MS, SLIDE_MS, slidesFor, type Slide } from "./core/slides";
import { Sync } from "./sync";
import { serveCues } from "./cues";
import { at, avatar, esc, FOLLOW_QR, igUrl, qrSvg, SITE_HANDLE, SITE_LABEL, SITE_QR, tracked, versionLine, type Version } from "./ui";
import { refreshContent } from "./refresh";

const GEAR_HOLD_MS = 900;
const STRIP_MS = 8_000;
const DRAWER_IDLE_MS = 180_000;
const UNDO_MS = 10_000;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const root = $("root");
const flashEl = $("flash");
const gearEl = $("gear");
const stripEl = $("strip");
const drawerEl = $("drawer");
const toastEl = $("toast");

let pack: Pack = { built: "", comedians: [], shows: [], events: [] };
let info: { ip: string; port: number; key: string } | null = null;
let version: Version | null = null;
let drawn = "";

/** Where the slide show is. Local to this screen: there is one tablet. */
let deck = { key: "", index: 0, since: 0, holdUntil: 0 };
let stripUntil = 0;
let stripDrawn = "";
let undo: { state: State; v: number; until: number } | null = null;
let drawer: { tab: "control" | "remote"; touched: number } | null = null;
let drawerDrawn = "";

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

/** Who the host card and a host spot name: the host or hosts, or the show when the lineup has no host (a double bill). */
function hostWho(s: State): string {
  if (!s.hosts.length) return `<div class="set__name">${esc(s.show.name || SITE_LABEL)}</div>`;
  return `<div class="eyebrow">${s.hosts.length > 1 ? "Your hosts" : "Your host"}</div>
        <div class="set__name">${esc(hostNames(s))}</div><div class="set__handle">${esc(hostHandles(s))}</div>`;
}

function setScreen(s: State): string {
  const act = slotById(s, s.onStage);
  const mins = minutesLabel(s.timer!.limitSec / 60);
  const host = act?.role === "host";
  return `
  <section class="set${host ? " set--host" : ""}">
    <header class="set__head">
      <img class="set__logo" src="/logo.png" alt="">
      <div class="set__who">
        ${host ? hostWho(s) : act ? `<div class="set__name">${esc(act.name)}</div><div class="set__handle">${esc(at(act.handle))}</div>` : `<div class="set__name set__name--plain">${SITE_LABEL}</div>`}
      </div>
      <div class="set__limit"><b>${mins}</b><span>MIN</span><em id="over"></em></div>
    </header>
    <div class="clockbox"><div class="clock" id="clock"></div></div>
    <div class="bar"><i id="bar"></i></div>
  </section>`;
}

/** The host between acts: the same card as a set, with a plain count and no target. The next act is never shown. */
function linkScreen(s: State): string {
  return `
  <section class="set set--host">
    <header class="set__head">
      <img class="set__logo" src="/logo.png" alt="">
      <div class="set__who">${hostWho(s)}</div>
    </header>
    <div class="clockbox"><div class="clock" id="clock"></div></div>
    <div></div>
  </section>`;
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Zurich" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" });

/** Anton is narrow, but a long title still has to fit a 37vw column in three lines. */
const titleSize = (text: string) => (text.length <= 11 ? 12 : text.length <= 20 ? 10 : text.length <= 32 ? 8 : 6.4);

const flyerArt = (show: PackShow | null) =>
  show?.flyer ? `<img class="slide__flyer drift" style="${drift()}" src="/${esc(show.flyer)}" alt="">` : `<img class="slide__nologo" src="/logo-spin.gif" alt="">`;

function qrBlock(url: string, caption: string, small: string): string {
  return `<div class="slide__scan">
    <div class="slide__qr">${qrSvg(url)}</div>
    <div class="slide__cta"><b>${caption}</b><small>${esc(small)}</small></div>
  </div>`;
}

/** The slow zoom picks up where it was when a slide is drawn again (any state write redraws it). */
const drift = () => `animation-delay:-${Math.max(0, Date.now() - deck.since)}ms`;

function slideHtml(s: State, slide: Slide, index: number, count: number): string {
  let art = "";
  let eyebrow = "";
  let title = "";
  let lines = "";
  let scan = "";
  let mod: string = slide.kind;

  if (slide.kind === "flyer") {
    mod = `flyer slide--${slide.mode}`;
    const stamp = slide.mode === "break" ? "BREAK" : slide.mode === "end" ? "THANK YOU!" : "";
    art = flyerArt(slide.show) + (stamp ? `<div class="stamp stamp--${slide.mode}">${stamp}</div>` : "");
    title = s.show.name || slide.show?.name || "IN YOUR FACE Comedy";
    if (slide.mode === "start") {
      eyebrow = "Tonight";
      if (slide.show?.tagline) lines += `<p class="slide__tag">${esc(slide.show.tagline)}</p>`;
      if (slide.startsAt) lines += `<p class="slide__when">Starts <b>${timeFmt.format(new Date(slide.startsAt))}</b></p>`;
      scan = qrBlock(FOLLOW_QR, "Follow us", "@" + SITE_HANDLE);
    } else if (slide.mode === "break") {
      eyebrow = `Back soon <span id="clock" class="slide__clock"></span>`;
      lines = `<p class="slide__tag">Grab a drink. We go again in a few minutes.</p>`;
      scan = qrBlock(FOLLOW_QR, "Follow us", "@" + SITE_HANDLE);
    } else {
      eyebrow = "That's the show";
      lines = `<p class="slide__tag">Thank you for coming. See you at the next one.</p>`;
      scan = qrBlock(FOLLOW_QR, "Follow us", "for the next show");
    }
  } else if (slide.kind === "person") {
    const p = slide.person;
    art = p.photo ? `<img class="slide__photo drift" style="${drift()}" src="/${esc(p.photo)}" alt="">` : avatar(p, "avatar slide__initials");
    eyebrow = slide.role === "host" ? (s.screen === "end" ? "Your host" : "Your host tonight") : "Who you saw";
    title = p.name;
    lines = p.handle ? `<p class="slide__handle">${esc(at(p.handle))}</p>` : "";
    scan = p.handle ? qrBlock(igUrl(p.handle), "Follow", "on Instagram") : qrBlock(FOLLOW_QR, "Follow us", "@" + SITE_HANDLE);
  } else if (slide.kind === "show") {
    const d = new Date(slide.event.start);
    art = flyerArt(slide.show);
    eyebrow = "Coming up";
    title = slide.event.name;
    lines = `<p class="slide__when"><b>${dayFmt.format(d)}</b> ${timeFmt.format(d)}</p><p class="slide__tag">${esc(slide.event.venue)}</p>`;
    scan = qrBlock(tracked(slide.show?.url || `https://${SITE_LABEL}/${slide.event.show}/`), "Find out more", SITE_LABEL);
  } else {
    art = `<div class="slide__list"><h2>Coming up</h2><ul class="events">${slide.events
      .map((e: PackEvent) => {
        const d = new Date(e.start);
        return `<li><span class="events__date">${dayFmt.format(d)}<small>${timeFmt.format(d)}</small></span><b>${esc(e.name)}</b><em>${esc(e.venue)}</em></li>`;
      })
      .join("")}</ul></div>`;
    eyebrow = "More shows";
    title = "Every week";
    lines = `<p class="slide__tag">English stand-up comedy in Zürich</p>`;
    scan = qrBlock(SITE_QR, "All dates", SITE_LABEL);
  }

  const dots = count > 1 ? `<div class="dots">${Array.from({ length: count }, (_, i) => `<i class="${i === index ? "on" : ""}"></i>`).join("")}<span id="hold"></span></div>` : "";
  return `
  <section class="slide slide--${mod}">
    <div class="slide__art">${art}${dots}</div>
    <div class="slide__info">
      <div class="slide__top">
        <div class="slide__head"><div class="eyebrow eyebrow--marker">${eyebrow}</div><img class="slide__logo" src="/logo.png" alt=""></div>
        <h1 class="slide__title" style="font-size:${titleSize(title)}vh">${esc(title)}</h1>
        ${lines}
      </div>
      ${scan}
    </div>
  </section>`;
}

function idleScreen(): string {
  return `
  <section class="idle">
    <img class="idle__logo" src="/logo-spin.gif" alt="">
    <div class="idle__site">${SITE_LABEL}</div>
    <div class="idle__hint">Hold the gear for settings and the phone remote</div>
    <div class="idle__version">${esc(versionLine(version, pack))}</div>
  </section>`;
}

// ---- local control: buttons on the tablet itself ----------------------------

async function act(action: Action) {
  const r = await sync.dispatch(action);
  if (!r.ok) return toast(r.why === "changed" ? "A remote changed the show at the same moment." : "The change did not go through.");
  if (action.type !== "setLocalControl") undo = { state: r.before, v: r.v, until: Date.now() + UNDO_MS };
  stripUntil = Date.now() + STRIP_MS;
  frame();
}

function stripHtml(s: State): string {
  const running = s.screen === "set" && s.timer;
  const next = s.slots.find((x) => x.id === s.nextId) ?? null;
  const hasLineup = s.slots.length > 0;
  // The same one button as on the phone: start, end set, break, end of show.
  const step = bigStep(s);
  const named = (x: { role: string; name: string }) => (x.role === "host" ? "Host" : x.name);
  const big =
    step === "end"
      ? `<button class="strip__big strip__big--end" data-do="big"><b>${hasLineup ? "END SET" : "STOP"}</b></button><button class="strip__btn" data-do="restart">Restart 0:00</button>`
      : step === "break"
        ? `<button class="strip__big" data-do="big"><b>BREAK</b><span>interval screen</span></button>`
        : step === "finish"
          ? `<button class="strip__big" data-do="big"><b>END SHOW</b><span>thank you screen</span></button>`
          : step === "over"
            ? ""
          : `<button class="strip__big" data-do="big"><b>START</b><span>${step === "start" && next ? `${esc(named(next))} · ${minutesLabel(next.minutes)} min` : `Timer · ${minutesLabel(s.defaults.basic)} min`}</span></button>`;
  const scr = (id: Exclude<Screen, "set">, label: string) => `<button class="strip__btn${s.screen === id ? " on" : ""}" data-do="screen" data-v="${id}">${label}</button>`;
  return `${big}${scr("start", "Pre-show")}${scr("break", "Break")}${scr("end", "End")}${hasLineup ? scr("link", "Host") : scr("idle", "Logo")}${
    undo && undo.until > Date.now() && undo.v === sync.v ? `<button class="strip__btn strip__btn--undo" data-do="undo">Undo</button>` : ""
  }`;
}

stripEl.addEventListener("click", (ev) => {
  ev.stopPropagation();
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-do]");
  if (!el || !sync.state.localControl) return;
  stripUntil = Date.now() + STRIP_MS;
  switch (el.dataset.do) {
    case "big": {
      const a = stepAction(sync.state);
      return a ? void act(a) : undefined;
    }
    case "restart":
      return void act({ type: "restart" });
    case "screen":
      return void act({ type: "screen", screen: el.dataset.v as Exclude<Screen, "set"> });
    case "undo": {
      const u = undo;
      undo = null;
      if (u) void sync.restore(u.state, u.v).then(frame);
      return;
    }
  }
});

// ---- settings drawer ---------------------------------------------------------

let toastTimer = 0;
function toast(text: string) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 2500) as unknown as number;
}

function remotePanel(): string {
  if (!info) return `<div class="remote"><h3>Phone remote</h3><p>The tablet did not answer. Close and try again.</p></div>`;
  if (!info.ip) return `<div class="remote"><h3>No WiFi</h3><p>Join the tablet to a WiFi network or a phone hotspot, then open this again.</p></div>`;
  const base = `http://${info.ip}:${info.port}`;
  return `<div class="remote">
    <h3>Phone remote</h3>
    <p>Join the same WiFi as the tablet, then scan. The phone stays paired.</p>
    <div class="remote__qr">${qrSvg(`${base}/#k=${info.key}`)}</div>
    <p class="remote__url">${base}</p>
  </div>`;
}

function drawDrawer() {
  const s = sync.state;
  const sig = drawer ? `${drawer.tab}|${s.localControl}|${info?.ip ?? ""}|${info ? 1 : 0}` : "";
  if (sig === drawerDrawn) return;
  const wasTab = drawerDrawn.split("|")[0];
  drawerDrawn = sig;
  drawerEl.hidden = !drawer;
  document.body.classList.toggle("drawer-open", !!drawer);
  if (!drawer) {
    drawerEl.innerHTML = "";
    return;
  }
  // Keep the embedded host page alive across redraws: only the bar and the remote tab are rebuilt.
  if (wasTab !== drawer.tab || !drawerEl.querySelector(".drawer__body")) {
    drawerEl.innerHTML = `<div class="drawer__bar"></div><div class="drawer__local"></div><div class="drawer__body"></div>`;
    const body = drawerEl.querySelector<HTMLElement>(".drawer__body")!;
    if (drawer.tab === "control") {
      const frameEl = document.createElement("iframe");
      frameEl.src = `/host.html#k=${info?.key ?? ""}`;
      frameEl.addEventListener("load", () => frameEl.contentDocument?.addEventListener("pointerdown", () => drawer && (drawer.touched = Date.now())));
      body.append(frameEl);
    }
  }
  drawerEl.querySelector(".drawer__bar")!.innerHTML = `
    <button class="${drawer.tab === "control" ? "on" : ""}" data-do="tab" data-v="control">Controls</button>
    <button class="${drawer.tab === "remote" ? "on" : ""}" data-do="tab" data-v="remote">Phone remote</button>
    <button class="drawer__close" data-do="close">Close ✕</button>`;
  drawerEl.querySelector(".drawer__local")!.innerHTML = `
    <span><b>Touch control on this tablet</b><small>${s.localControl ? "On: tap the screen for the buttons." : "Off: taps on the screen change nothing."}</small></span>
    <button class="switch${s.localControl ? " on" : ""}" data-do="local">${s.localControl ? "ON" : "OFF"}</button>`;
  if (drawer.tab === "remote") drawerEl.querySelector(".drawer__body")!.innerHTML = remotePanel();
}

function openDrawer() {
  drawer = { tab: "control", touched: Date.now() };
  void loadInfo().then(() => {
    drawerDrawn = "";
    frame();
  });
  frame();
}

drawerEl.addEventListener("pointerdown", () => drawer && (drawer.touched = Date.now()));
drawerEl.addEventListener("click", (ev) => {
  ev.stopPropagation();
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-do]");
  if (!el || !drawer) return;
  if (el.dataset.do === "close") drawer = null;
  else if (el.dataset.do === "tab") drawer.tab = el.dataset.v as "control" | "remote";
  if (el.dataset.do === "local") void act({ type: "setLocalControl", on: !sync.state.localControl });
  frame();
});

// The gear opens on a hold, so a passing hand or a curious guest does not land in the settings.
let gearTimer = 0;
gearEl.addEventListener("pointerdown", (ev) => {
  ev.stopPropagation();
  gearEl.classList.add("holding");
  gearTimer = setTimeout(() => {
    gearTimer = 0;
    gearEl.classList.remove("holding");
    openDrawer();
  }, GEAR_HOLD_MS) as unknown as number;
});
for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) {
  gearEl.addEventListener(type, (ev) => {
    ev.stopPropagation();
    gearEl.classList.remove("holding");
    if (!gearTimer) return;
    clearTimeout(gearTimer);
    gearTimer = 0;
    if (type === "pointerup") toast("Hold the gear for a second to open settings");
  });
}
gearEl.addEventListener("click", (ev) => ev.stopPropagation());

// ---- frame -----------------------------------------------------------------

function frame() {
  const s = sync.state;
  const now = sync.now();

  const screen = s.screen === "set" && !s.timer ? "idle" : s.screen;

  // The slide show restarts whenever the host puts up a room-facing screen.
  const slides = slidesFor(s, pack, now);
  const key = `${s.screen}|${s.screenSince}`;
  if (key !== deck.key) deck = { key, index: 0, since: Date.now(), holdUntil: 0 };
  if (slides.length) {
    deck.index = Math.min(deck.index, slides.length - 1);
    const due = Math.max(deck.since + SLIDE_MS[slides[deck.index].kind], deck.holdUntil);
    if (slides.length > 1 && Date.now() >= due) turn(1, slides.length, false);
  }
  const slide = slides[deck.index];

  // Redraw the static parts only when something they show has changed.
  const sig = `${sync.v}|${screen}|${slide ? `${deck.index}/${slides.length}` : ""}|${pack.refreshed ?? pack.built}|${version?.commit ?? ""}`;
  if (sig !== drawn) {
    drawn = sig;
    document.body.className = `scr-${screen}${drawer ? " drawer-open" : ""}`;
    root.innerHTML =
      screen === "set" ? setScreen(s) : screen === "link" ? linkScreen(s) : slide ? slideHtml(s, slide, deck.index, slides.length) : idleScreen();
    lastShape = "";
  }
  const holdEl = document.getElementById("hold");
  if (holdEl) holdEl.textContent = deck.holdUntil > Date.now() ? `holding ${Math.ceil((deck.holdUntil - Date.now()) / 1000)} s` : "";

  const clockEl = document.getElementById("clock");
  const timed = screen === "set" ? s.timer : null;
  if (timed && clockEl) {
    const c = clock(timed, s.defaults.warnSec, now);
    const text = mmss(c.elapsedSec);
    // Size for the longest value this set should reach, so the digits do not jump.
    const shape = Math.max(timed.limitSec, c.elapsedSec) >= 600 ? "00:00" : "0:00";
    paintClock(clockEl, text, shape, 1.3);
    document.body.dataset.phase = c.phase;
    flashEl.classList.toggle("on", c.flash);
    const bar = document.getElementById("bar");
    if (bar) bar.style.width = `${c.used * 100}%`;
    $("over").textContent = c.phase === "over" ? `+${mmss(c.overSec)} OVER` : "";
  } else {
    delete document.body.dataset.phase;
    flashEl.classList.remove("on");
    if (clockEl && (screen === "link" || screen === "break")) {
      const text = mmss((now - s.screenSince) / 1000);
      if (screen === "link") paintClock(clockEl, text, text.length > 4 ? "00:00" : "0:00", 1.3);
      else clockEl.textContent = text;
    }
  }

  // Local control strip: only when switched on, and only for a few seconds after a tap.
  const stripOn = s.localControl && !drawer && Date.now() < stripUntil;
  const stripSig = stripOn ? `${sync.v}|${undo && undo.until > Date.now() ? 1 : 0}` : "";
  if (stripSig !== stripDrawn) {
    stripDrawn = stripSig;
    stripEl.hidden = !stripOn;
    stripEl.innerHTML = stripOn ? stripHtml(s) : "";
  }

  if (drawer && Date.now() - drawer.touched > DRAWER_IDLE_MS) drawer = null;
  drawDrawer();
}

/** Move the slide show. A hand on the screen also holds the new slide so it can be scanned. */
function turn(dir: 1 | -1, count: number, byHand: boolean) {
  deck.index = (deck.index + dir + count) % count;
  deck.since = Date.now();
  deck.holdUntil = byHand ? Date.now() + HOLD_MS : 0;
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
  // The tablet's own screen may change the show (local control, the drawer): it uses the same key as a phone.
  if (info) sync.setKey(info.key);
}

async function loadPack() {
  try {
    pack = await (await fetch("/pack/pack.json", { cache: "no-store" })).json();
  } catch {
    // Keep what is on screen.
  }
}

/** Pull comedians, shows, dates and changed photos from the website when the tablet is online. */
async function refresh() {
  if (!info) await loadInfo();
  if (!info) return;
  const result = await refreshContent(info.key);
  if (result.ok) await loadPack();
}

// Tap and swipe on the screen itself (the gear, the strip and the drawer handle their own).
// The page sets touch-action: none on #root: without it Android treats a finger drag as a
// page pan and cancels the gesture, so only very fast flicks got through (seen 2026-11-18).
// The last known position is kept so that even a cancelled gesture still counts.
let down: { x: number; y: number; lastX: number; lastY: number } | null = null;
root.addEventListener("pointerdown", (ev) => {
  down = { x: ev.clientX, y: ev.clientY, lastX: ev.clientX, lastY: ev.clientY };
  try {
    root.setPointerCapture(ev.pointerId);
  } catch {}
});
root.addEventListener("pointermove", (ev) => {
  if (!down) return;
  down.lastX = ev.clientX;
  down.lastY = ev.clientY;
});
function endGesture(ev: PointerEvent, cancelled: boolean) {
  const from = down;
  down = null;
  if (!from || drawer) return;
  const dx = (cancelled ? from.lastX : ev.clientX) - from.x;
  const dy = (cancelled ? from.lastY : ev.clientY) - from.y;
  const count = slidesFor(sync.state, pack, sync.now()).length;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
    if (count > 1) turn(dx < 0 ? 1 : -1, count, true);
  } else if (!cancelled && Math.abs(dx) < 15 && Math.abs(dy) < 15) {
    // A tap holds the slide for 30 s; a second tap lets it run again.
    if (count > 1) deck.holdUntil = deck.holdUntil > Date.now() ? 0 : Date.now() + HOLD_MS;
    if (sync.state.localControl) stripUntil = Date.now() + STRIP_MS;
  }
  frame();
}
root.addEventListener("pointerup", (ev) => endGesture(ev, false));
root.addEventListener("pointercancel", (ev) => endGesture(ev, true));
window.addEventListener("resize", () => {
  lastShape = "";
  drawn = "";
  frame();
});

(async () => {
  await loadPack();
  void loadInfo();
  try {
    version = await (await fetch("/version.json", { cache: "no-store" })).json();
  } catch {}
  await document.fonts.load("200px Anton").catch(() => {});
  await document.fonts.ready;
  measureFont();
  setInterval(frame, 100);
  void sync.run();
  // Cues from the soundboard are run here, on the tablet's own screen: it is always open.
  void serveCues(sync, () => info?.key ?? null);
  // Content refresh never blocks the clock: it runs after the screen is up, then every six hours.
  setTimeout(refresh, 5000);
  setInterval(refresh, 6 * 3600_000);
})();
