// The host's remote page. One big button runs the show; everything else is
// below it. All changes go through reduce() and are written to the tablet.
// In a window 1100 px wide or more (a laptop) it lays out as a desk: the controls
// on the left, the lineup on the right with every row's controls in the row.

import { findKey, iconName, keyCookie } from "./core/key";
import { afterEnd, bigStep, clock, hostSpotLabel, mmss, reduce, stepAction, minutesLabel, type Action, type Screen, type Slot, type State } from "./core/state";
import { parseLineupLink, type Pack } from "./core/lineup";
import { Sync, wakeWith, type Why } from "./sync";
import { at, esc, qrSvg, versionLine, type Version } from "./ui";
import { refreshContent } from "./refresh";

type Tab = "live" | "setup";
type Sheet = { kind: "slot"; id: string } | { kind: "add" } | null;

const root = document.getElementById("root")!;
const sync = new Sync(() => render());

let pack: Pack = { built: "", comedians: [], shows: [], events: [] };
let tab: Tab = "live";
let sheet: Sheet = null;
/** `v` is the version the undoable change made: once the show has moved on, the offer is gone. */
let undo: { label: string; state: State; v: number; until: number } | null = null;
let notice = "";
/** Why the last tap did nothing, shown for a few seconds. */
let flash: { text: string; until: number } | null = null;
let confirmClear = 0;
let confirmReset = 0;
let version: Version | null = null;
let refreshing = false;
let refreshNote = "";

type Net = {
  ip: string;
  gateway: string;
  upSec: number;
  multicastLock: boolean;
  keepAlive: { sent: number; failed: number; lastError: string };
  clients: { ip: string; agoSec: number }[];
  events: { at: number; text: string }[];
};
// The link for one more phone: the tablet's pass (a second key that runs out), asked for on a tap.
let share: { pass: string; until: number } | null = null;
let shareNote = "";
let confirmEndShare = 0;
// The soundboard key (cues only), shown on a tap. Never kept in storage on the phone.
let cueKey: string | null = null;
let cueNote = "";
let confirmNewCueKey = 0;
let homeReady = false;
let net: Net | null = null;
let netNote = "";

// ---- pairing key: arrives once in the QR link, then lives on this phone ------
const KEY_STORE = "timer-key";
function readKey(): string {
  let stored = "";
  try {
    stored = localStorage.getItem(KEY_STORE) ?? "";
  } catch {}
  const found = findKey({ hash: location.hash, search: location.search, stored, cookie: document.cookie });
  if (found.from === "link") history.replaceState(null, "", location.pathname);
  if (found.key) {
    try {
      localStorage.setItem(KEY_STORE, found.key);
    } catch {}
    // Not from the tablet's own drawer: that copy holds the owner key and needs no icon.
    if (window.top === window.self) document.cookie = keyCookie(found.key);
  }
  return found.key;
}
let key = readKey();
sync.setKey(key);

// Count this page among the open remotes. The copy inside the tablet's own drawer is not one.
function clientId(): string {
  const fresh = Math.random().toString(36).slice(2, 10);
  try {
    const kept = sessionStorage.getItem("timer-client") ?? fresh;
    sessionStorage.setItem("timer-client", kept);
    return kept;
  } catch {
    return fresh;
  }
}
const embedded = window.top !== window.self;
/** A laptop window: narrower than this and the rows have no room for a name. The tablet's drawer (480 px) and phones stay on the phone layout. host.css uses the same width. */
const desk = window.matchMedia("(min-width: 1100px)");
desk.addEventListener("change", () => rerender());
// The iPhone offers this as the icon's name when the page is added. Set as the page loads, not by the
// Setup button: Harry adds the page straight after scanning the QR code (15:26, name was "Stage Timer").
if (!embedded) document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", iconName(new Date()));
/** True when the page was opened from its home screen icon (no browser bar). */
const standalone =
  (navigator as { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches;
/**
 * A home screen icon has its own storage, apart from the browser's, and opens the address the page
 * had when it was added. So the key has to be in that address for those few taps, and only then.
 * In the query, not the hash: v1.7.2 used the hash and Harry's iPhone opened the icon unpaired.
 */
function homeAddress(on: boolean) {
  homeReady = on;
  history.replaceState(null, "", location.pathname + (on ? `?k=${key}` : ""));
}
if (!embedded) sync.setClient(clientId());

// ---- actions ---------------------------------------------------------------

const UNDOABLE: Partial<Record<Action["type"], string>> = {
  setLocalControl: "Touch control",
  start: "Start",
  endSet: "End set",
  restart: "Restart clock",
  screen: "Screen change",
  removeSlot: "Remove act",
  clearLineup: "Clear lineup",
  resetShow: "Reset show",
  loadLineup: "Load lineup",
};

const WHY: Record<Why, string> = {
  denied: "Not paired: nothing was changed.",
  offline: "The tablet did not answer: nothing was changed.",
  changed: "Another remote changed the show at the same moment. Look again, then tap.",
};
const WHY_SHORT: Record<Why, string> = { denied: "not paired", offline: "no answer from the tablet", changed: "another remote was first" };

function say(why: Why) {
  flash = { text: WHY[why], until: Date.now() + 5_000 };
}

async function act(action: Action, label = UNDOABLE[action.type]) {
  const r = await sync.dispatch(action);
  if (!r.ok) {
    say(r.why);
    forceRender = true;
    render();
    return;
  }
  flash = null;
  undo = label ? { label, state: r.before, v: r.v, until: Date.now() + 10_000 } : null;
  render();
}

const paired = () => !!key && !sync.refused;
const remotes = (n: number) => `${n} remote${n === 1 ? "" : "s"}`;

const slotOf = (s: State, id: string | null) => s.slots.find((x) => x.id === id) ?? null;
/** A row's name on this page: the act, or which host spot it is. */
const label = (s: State, x: Slot) => (x.role === "host" ? hostSpotLabel(s, x) : x.name);

// ---- views -----------------------------------------------------------------

function statusLine(s: State): string {
  const cur = slotOf(s, s.onStage);
  switch (s.screen) {
    case "set":
      return cur ? esc(label(s, cur)) : "Timer";
    case "link":
      return "Host card";
    case "start":
      return "Pre-show screen";
    case "break":
      return "Break screen";
    case "end":
      return "End screen";
    default:
      return "Logo";
  }
}

function liveView(s: State): string {
  const running = s.screen === "set" && s.timer;
  const next = slotOf(s, s.nextId);
  const hasLineup = s.slots.length > 0;

  // One button runs the night: start, end set, break, start, ..., end of show. While the host is
  // on it already offers the next act: starting them ends the host spot.
  const step = bigStep(s);
  const big =
    step === "end"
      ? `<button class="big big--end" data-do="big"><b>${hasLineup ? "END SET" : "STOP"}</b><span>${{ link: "back to host card", break: "then the break screen", end: "then the end screen", idle: "back to logo" }[afterEnd(s)]}</span></button>`
      : step === "start"
        ? `<button class="big big--start" data-do="big"><b>START</b><span>${esc(label(s, next!))} · ${minutesLabel(next!.minutes)} min</span></button>`
        : step === "break"
          ? `<button class="big big--screen" data-do="big"><b>BREAK</b><span>interval screen, then ${esc(label(s, next!))}</span></button>`
          : step === "finish"
            ? `<button class="big big--screen" data-do="big"><b>END SHOW</b><span>thank you screen</span></button>`
            : step === "over"
              ? `<button class="big big--over" disabled><b>SHOW OVER</b><span>Reset show is under Setup</span></button>`
              : `<button class="big big--start" data-do="big"><b>START TIMER</b><span>${minutesLabel(s.defaults.basic)} min</span></button>`;

  const tools = running
    ? `<div class="row row--3">
        <button class="btn" data-do="restart">Restart 0:00</button>
        <button class="btn" data-do="adj" data-v="-60">− 1 min</button>
        <button class="btn" data-do="adj" data-v="60">+ 1 min</button>
      </div>`
    : !hasLineup
      ? `<div class="chips">${[3, 5, 7, 10, 15, 20]
          .map((m) => `<button class="chip${s.defaults.basic === m ? " chip--on" : ""}" data-do="basic" data-v="${m}">${m}</button>`)
          .join("")}<span class="chips__unit">min</span></div>`
      : "";

  const scr = (id: Exclude<Screen, "set">, label: string) =>
    `<button class="btn btn--screen${s.screen === id ? " btn--on" : ""}" data-do="screen" data-v="${id}">${label}</button>`;
  const screens = `<h2>Tablet screen</h2><div class="row row--${hasLineup ? 4 : 4}">
      ${scr("start", "Pre-show")}${scr("break", "Break")}${scr("end", "End")}${hasLineup ? scr("link", "Host") : scr("idle", "Logo")}
    </div>`;

  let list = "";
  if (hasLineup) {
    let half = 0;
    const rows = s.slots
      .map((x: Slot) => {
        const state = x.id === s.onStage ? "on" : x.id === s.nextId && !running ? "next" : x.id === s.nextId ? "next" : x.done ? "done" : "";
        const divider = x.half !== half && half !== 0 ? `<li class="interval">Interval</li>` : "";
        half = x.half;
        return `${divider}<li class="slot slot--${state}${x.role === "host" ? " slot--host" : ""}${desk.matches ? " line" : ""}">
          <button class="slot__main" data-do="next" data-v="${x.id}">
            <i class="slot__mark">${state === "on" ? "ON" : state === "next" ? "NEXT" : x.done ? "✓" : ""}</i>
            <span><b>${esc(label(s, x))}${x.role === "headliner" ? " ★" : ""}</b><small>${esc(x.role === "host" ? s.hosts.map((h) => h.name).join(" & ") : at(x.handle))}</small></span>
          </button>
          ${desk.matches ? deskTools(s, x) : `<button class="slot__min" data-do="sheet" data-v="${x.id}"><b>${minutesLabel(x.minutes)}</b> min</button>`}
        </li>`;
      })
      .join("");
    list = desk.matches
      ? `<div class="desk__head"><h2>Lineup <small>click a name to make it next</small></h2><button class="btn" data-do="add">+ Add an act</button></div>
      <ul class="slots">${rows}</ul>`
      : `<h2>Lineup <small>tap a name to make it next, tap the time to change it</small></h2>
      <ul class="slots">${rows}</ul>
      <button class="btn btn--ghost" data-do="add">+ Add an act</button>`;
  } else {
    list = `<p class="hint">No lineup loaded: this is the plain timer. Paste a Lineup Maker link under Setup, or build one here.</p>
      <button class="btn btn--ghost" data-do="add">+ Add an act</button>`;
  }

  const controls = `
    <div class="pin">
      <section class="status" id="status">
        <small>On the tablet</small>
        <div class="status__row"><b>${statusLine(s)}</b><span id="mirror"></span></div>
      </section>
      ${big}
    </div>
    ${tools}
    ${screens}`;
  if (desk.matches) return `<div class="desk"><div class="desk__side">${controls}</div><div class="desk__main">${list}</div></div>`;
  return `${controls}
    ${list}`;
}

/**
 * A lineup row's controls on the desk layout: what the phone keeps in the sheet behind the time.
 * Every button names its row in `data-id`, so no sheet has to be open.
 */
function deskTools(s: State, x: Slot): string {
  const i = s.slots.indexOf(x);
  const mini = (what: string, v: string, text: string, title: string, more = "") =>
    `<button class="mini${more.includes("on") ? " mini--on" : ""}${more.includes("danger") ? " mini--danger" : ""}" data-do="${what}" data-id="${x.id}" data-v="${v}" title="${title}" aria-label="${title}"${more.includes("off") ? " disabled" : ""}>${text}</button>`;
  const act = x.role !== "host";
  return `<span class="line__min">${mini("min", "-1", "−", "One minute less", x.minutes <= 1 ? "off" : "")}<output><b>${minutesLabel(x.minutes)}</b> min</output>${mini("min", "1", "+", "One minute more")}</span>
    ${mini("move", "-1", "↑", "Earlier", i === 0 ? "off" : "")}
    ${mini("move", "1", "↓", "Later", i === s.slots.length - 1 ? "off" : "")}
    ${act ? mini("role", "", "★", x.role === "headliner" ? "Headliner: click to make it a spot" : "Make headliner", x.role === "headliner" ? "on" : "") : "<i></i>"}
    ${act ? `<button class="mini" data-do="sheet" data-v="${x.id}" title="Name, Instagram, minutes">Edit</button>` : "<i></i>"}
    ${mini("remove", "", "Remove", x.id === s.onStage ? "On stage now: end the set first" : "Remove from the lineup", x.id === s.onStage ? "danger off" : "danger")}`;
}

/** Template tag: wraps each `<h2>` and what follows it, up to the next one, in a section. */
const sections = (parts: TemplateStringsArray, ...vals: unknown[]) =>
  String.raw({ raw: parts }, ...vals)
    .split(/(?=<h2>)/)
    .map((p) => (p.trim() ? `<section>${p}</section>` : ""))
    .join("");

const stepper = (name: string, value: number, label: string) => `
  <label class="field field--step"><span>${label}</span>
    <div class="step"><button class="btn" data-do="step" data-v="${name}:-1">−</button><output>${minutesLabel(value)} min</output><button class="btn" data-do="step" data-v="${name}:1">+</button></div>
  </label>`;

function setupView(s: State): string {
  const host = s.hosts[0];
  // One <section> per heading, so the desk layout can set them in columns without cutting one in two.
  return sections`
    <h2>Lineup Maker link</h2>
    <textarea id="link" rows="3" placeholder="Paste the link from inyourfacecomedy.ch/lineup/"></textarea>
    <button class="btn btn--primary" data-do="load">Load lineup</button>
    ${notice ? `<p class="notice">${notice}</p>` : ""}

    <h2>Show</h2>
    <label class="field"><span>Show name</span><input id="showname" value="${esc(s.show.name)}" placeholder="Comedy Brew" list="shows"></label>
    <datalist id="shows">${pack.shows.map((x) => `<option value="${esc(x.name)}">`).join("")}</datalist>
    <label class="field"><span>Host</span><input id="hostname" value="${esc(s.hosts.map((h) => h.name).join(" & "))}" placeholder="Name" list="hostpeople" autocomplete="off" ${s.hosts.length > 1 ? "disabled" : ""}></label>
    <datalist id="hostpeople">${pack.comedians.map((c) => `<option value="${esc(c.name)}">`).join("")}</datalist>
    <label class="field"><span>Host Instagram</span><input id="hosthandle" value="${esc(host?.handle ?? "")}" placeholder="handle" autocapitalize="off" ${s.hosts.length > 1 ? "disabled" : ""}></label>
    <button class="btn" data-do="saveshow">Save show details</button>

    <h2>Default set times</h2>
    ${stepper("spot", s.defaults.spot, "Spot")}
    ${stepper("headliner", s.defaults.headliner, "Headliner ★")}
    ${stepper("host", s.defaults.host, "Host spot")}
    ${stepper("basic", s.defaults.basic, "Plain timer")}
    <button class="btn" data-do="applydefaults">Apply to acts still to come</button>

    ${shareView()}
    ${homeView()}
    ${soundboardView(s)}

    <h2>Tablet touch control</h2>
    <button class="btn${s.localControl ? " btn--on" : ""}" data-do="local">${s.localControl ? "On: tap to switch off" : "Off: tap to switch on"}</button>
    <p class="hint">When on, a tap on the tablet shows START, END SET and the screen buttons, so a show can run with no phone. Leave it off when the audience can reach the tablet.</p>

    <h2>Reset</h2>
    <button class="btn btn--danger" data-do="reset" ${s.slots.length ? "" : "disabled"}>${confirmReset > Date.now() ? "Tap again to start the show over" : "Reset show"}</button>
    <p class="hint">Back to the pre-show screen with every act still to come. The lineup and set lengths stay. Use it after a test run.</p>
    <button class="btn btn--danger" data-do="clear">${confirmClear > Date.now() ? "Tap again to clear everything" : "Clear lineup"}</button>

    <h2>Comedians and shows</h2>
    <button class="btn" data-do="refresh" ${refreshing ? "disabled" : ""}>${refreshing ? "Updating…" : "Update from the website"}</button>
    ${refreshNote ? `<p class="notice">${esc(refreshNote)}</p>` : ""}
    <p class="hint">The tablet fetches names, handles, photos and dates from inyourfacecomedy.ch. It needs internet for this, never during a set.</p>

    <h2>Connection</h2>
    <button class="btn" data-do="net">Check the tablet's network</button>
    ${netView()}

    <p class="hint">${paired() ? "This phone is paired with the tablet." : "Not paired."}<br>${esc(versionLine(version, pack))}</p>`;
}

const clockTime = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(ms));

const shortTime = (ms: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
const shareLink = (pass: string) => `${location.origin}/#k=${pass}`;

/** Setup, home screen icon. Not in the tablet's drawer, and not once the page already runs from the icon. */
function homeView(): string {
  if (embedded || standalone || desk.matches || !paired()) return "";
  if (!homeReady) {
    return `<h2>On this phone's home screen</h2>
    <button class="btn" data-do="home">Make a home screen icon</button>
    <p class="hint">One tap to open, no browser bar. The icon holds the tablet's address on this WiFi, so make a new one for each show.</p>`;
  }
  return `<h2>On this phone's home screen</h2>
    <ol class="steps">
      <li>Tap <b>Share</b> in the browser bar (the square with the arrow).</li>
      <li>Choose <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>.</li>
    </ol>
    <p class="hint">The icon is named ${esc(iconName(new Date()))}, after today, so old ones are easy to spot and delete. Open Stage Timer from it. A phone added by a link keeps its icon only until that link stops.</p>
    <button class="btn" data-do="homedone">Done</button>`;
}

/** Setup, Add a phone. Not in the tablet's own drawer: that page has no WiFi address, and the drawer has its QR code. */
function shareView(): string {
  if (embedded) return "";
  const live = share && share.until > sync.now() ? share : null;
  if (!live) {
    return `<h2>Add a phone</h2>
    <button class="btn" data-do="share" ${paired() ? "" : "disabled"}>Show a link for another phone</button>
    ${shareNote ? `<p class="notice">${esc(shareNote)}</p>` : ""}
    <p class="hint">Gives a QR code and a link to send. The other phone gets the same controls as this one. The link stops working after 12 hours.</p>`;
  }
  const link = shareLink(live.pass);
  const until = shortTime(live.until + (Date.now() - sync.now()));
  const text = `Stage Timer remote: join the venue WiFi, then open ${link} (works until ${until})`;
  return `<h2>Add a phone</h2>
    <div class="share__qr">${qrSvg(link)}</div>
    <p class="hint">Scan this with the other phone, on the same WiFi as the tablet. Works until ${until}.</p>
    <a class="btn btn--primary share__send" href="whatsapp://send?text=${encodeURIComponent(text)}">Send by WhatsApp</a>
    <input id="sharelink" readonly value="${esc(link)}">
    <button class="btn" data-do="copylink">Copy the link</button>
    ${shareNote ? `<p class="notice">${esc(shareNote)}</p>` : ""}
    <button class="btn btn--danger" data-do="endshare">${confirmEndShare > Date.now() ? "Tap again: phones with this link lose control" : "Stop this link"}</button>`;
}

/** Setup, Soundboard: the key another app needs to send cues (docs/api.md). */
function soundboardView(s: State): string {
  const last = s.cue ? `<p class="hint">Last cue from the soundboard: ${esc(s.cue.name)} at ${clockTime(s.cue.at + (Date.now() - sync.now()))}.</p>` : "";
  const hint = `<p class="hint">The soundboard on the Mac can step the show: its playlists and jingles reset it, open it, start and end sets, and bring up the break and the end. It finds the tablet on the WiFi by itself and needs this key once. With it the soundboard sends those cues and opens this control page on the Mac, paired for 12 hours. "Make a new key" stops both.</p>`;
  if (!cueKey) {
    return `<h2>Soundboard</h2>
    <button class="btn" data-do="cuekey" ${paired() ? "" : "disabled"}>Show the soundboard key</button>
    ${cueNote ? `<p class="notice">${esc(cueNote)}</p>` : ""}
    ${hint}${last}`;
  }
  return `<h2>Soundboard</h2>
    <input id="cuekeyfield" class="keyfield" readonly value="${esc(cueKey)}">
    <button class="btn" data-do="copycuekey">Copy the key</button>
    ${cueNote ? `<p class="notice">${esc(cueNote)}</p>` : ""}
    ${hint}${last}
    <button class="btn btn--danger" data-do="newcuekey">${confirmNewCueKey > Date.now() ? "Tap again: the soundboard needs the new key" : "Make a new key"}</button>
    <button class="btn btn--gap" data-do="hidecuekey">Hide</button>`;
}

/** Ask the tablet for the soundboard key, or with `fresh` for a new one (the old one stops). */
async function askCueKey(fresh = false) {
  cueNote = "";
  try {
    const r = await fetch(`/api/cuekey${fresh ? "?new=1" : ""}`, { method: "POST", cache: "no-store", headers: { "x-timer-key": key }, signal: AbortSignal.timeout(8_000) });
    if (r.status === 403) cueNote = "Only a phone paired by the tablet's own QR code can show this key, not one added by a link.";
    else if (r.status === 404 || r.status === 405) cueNote = "The tablet's app is too old for this. It needs v1.8.0.";
    else if (!r.ok) cueNote = "The tablet refused.";
    else {
      cueKey = ((await r.json()) as { key: string }).key;
      if (fresh) cueNote = "New key made. The old one no longer works.";
    }
  } catch {
    cueNote = "The tablet did not answer.";
  }
  rerender();
}

/** Ask the tablet for the pass, or with `end` withdraw it. */
async function askPass(end = false) {
  shareNote = "";
  try {
    const r = await fetch(`/api/pass${end ? "?end=1" : ""}`, { method: "POST", cache: "no-store", headers: { "x-timer-key": key }, signal: AbortSignal.timeout(8_000) });
    if (r.status === 403) shareNote = "This phone is not paired, so it cannot add another.";
    else if (r.status === 404) shareNote = "The tablet's app is too old for this. It needs v1.7.0.";
    else if (!r.ok) shareNote = "The tablet refused.";
    else {
      const got = (await r.json()) as { pass: string | null; until: number };
      share = got.pass ? { pass: got.pass, until: got.until } : null;
      if (end) shareNote = "The link is stopped. Phones that used it have lost control.";
    }
  } catch {
    shareNote = "The tablet did not answer.";
  }
  rerender();
}

function netView(): string {
  let drops = sync.drops.length
    ? `<p class="hint">This phone lost the tablet ${sync.drops.length} time${sync.drops.length > 1 ? "s" : ""} since the page opened:<br>${sync.drops
        .slice(-6)
        .map((d) => `${clockTime(d.at)} for ${Math.round(d.ms / 1000)} s`)
        .join("<br>")}</p>`
    : `<p class="hint">This phone has not lost the tablet since the page opened.</p>`;
  const open = sync.clients === null ? "" : `<p class="hint">Open right now: ${remotes(sync.clients)}${embedded ? "" : ", this one included"}.</p>`;
  const failed = sync.failures.length
    ? `<p class="hint">Taps on this phone that did not go through:<br>${sync.failures
        .slice(-6)
        .map((f) => `${clockTime(f.at)} ${WHY_SHORT[f.why]}`)
        .join("<br>")}</p>`
    : "";
  drops = open + drops + failed;
  if (!net) return (netNote ? `<p class="notice">${esc(netNote)}</p>` : "") + drops;
  const k = net.keepAlive;
  return `<p class="notice">Tablet ${esc(net.ip || "has no WiFi address")}, router ${esc(net.gateway || "unknown")}, app up ${Math.round(net.upSec / 60)} min.<br>
    Keep-alive: ${k.sent} sent, ${k.failed} failed${k.lastError ? ` (${esc(k.lastError)})` : ""}. Multicast lock ${net.multicastLock ? "held" : "NOT held"}.<br>
    Devices seen: ${net.clients.map((c) => `${esc(c.ip)} (${c.agoSec} s ago)`).join(", ") || "none"}.</p>
    ${net.events.length ? `<p class="hint">${net.events.slice(-8).map((e) => `${clockTime(e.at)} ${esc(e.text)}`).join("<br>")}</p>` : ""}
    ${drops}`;
}

/**
 * Where a new act goes: by itself (the reducer's drop-in rule, named here so the host sees it),
 * or right after a row of the lineup. No field for an empty lineup.
 */
function placeField(s: State): string {
  if (!s.slots.length) return "";
  const tried = reduce(s, { type: "addSlot", name: "?", handle: "" }, 0).slots;
  const at = tried.findIndex((x) => !s.slots.some((y) => y.id === x.id));
  const before = at > 0 ? slotOf(s, tried[at - 1].id) : undefined;
  const auto = before ? `after ${label(s, before)}` : "first";
  const rows = s.slots
    .map((x) => `<option value="${esc(x.id)}">After ${esc(label(s, x))}${x.done ? " (done)" : x.id === s.onStage ? " (on stage)" : ""}</option>`)
    .join("");
  return `<label class="field"><span>Place in the lineup</span><select id="addafter">
    <option value="">Automatic: ${esc(auto)}</option><option value="top">First in the show</option>${rows}</select></label>`;
}

function sheetView(s: State): string {
  if (!sheet) return "";
  if (sheet.kind === "add") {
    return `<div class="sheet" data-do="closesheet"><form class="sheet__card" id="addform">
      <h2>Add an act</h2>
      <label class="field"><span>Name</span><input id="addname" list="people" autocomplete="off" required></label>
      <datalist id="people">${pack.comedians.map((c) => `<option value="${esc(c.name)}">`).join("")}</datalist>
      <label class="field"><span>Instagram</span><input id="addhandle" autocapitalize="off" placeholder="filled in for known comedians"></label>
      ${placeField(s)}
      <button class="btn btn--primary" type="submit">Add act</button>
      <button class="btn btn--ghost" type="button" data-do="closesheet!">Cancel</button>
    </form></div>`;
  }
  const x = slotOf(s, sheet.id);
  if (!x) return "";
  const on = x.id === s.onStage;
  return `<div class="sheet" data-do="closesheet"><div class="sheet__card">
    <h2>${esc(label(s, x))}</h2>
    <div class="step step--big"><button class="btn" data-do="min" data-v="-1">−</button><output>${minutesLabel(x.minutes)} min</output><button class="btn" data-do="min" data-v="1">+</button></div>
    <div class="chips">${[3, 5, 7, 10, 12, 15, 20]
      .map((m) => `<button class="chip${x.minutes === m ? " chip--on" : ""}" data-do="minset" data-v="${m}">${m}</button>`)
      .join("")}</div>
    ${
      x.role === "host"
        ? ""
        : `<label class="field"><span>Name</span><input id="editname" value="${esc(x.name)}"></label>
    <label class="field"><span>Instagram</span><input id="edithandle" value="${esc(x.handle)}" autocapitalize="off"></label>
    <div class="row row--2">
      <button class="btn" data-do="savename">Save name</button>
      <button class="btn${x.role === "headliner" ? " btn--on" : ""}" data-do="role">★ Headliner</button>
    </div>`
    }
    <div class="row row--3">
      <button class="btn" data-do="move" data-v="-1">↑ Earlier</button>
      <button class="btn" data-do="move" data-v="1">↓ Later</button>
      <button class="btn btn--danger" data-do="remove" ${on ? "disabled" : ""}>Remove</button>
    </div>
    <button class="btn btn--primary" data-do="closesheet!">Done</button>
  </div></div>`;
}

function render() {
  // Leave the page alone while someone is typing; the next change redraws it.
  const active = document.activeElement;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") && root.contains(active) && !forceRender) return;
  forceRender = false;
  const s = sync.state;
  const undoLive = undo && undo.until > Date.now() && undo.v === sync.v;
  const flashLive = flash && flash.until > Date.now();
  root.innerHTML = `
    <header class="top">
      <img src="/logo.png" alt="">
      <div class="top__id">
        <b>Stage Timer</b>
        <span class="who" title="remotes open right now"><i class="dot${sync.online ? " dot--ok" : ""}"></i>${!sync.online ? "No connection" : sync.clients !== null ? remotes(sync.clients) : "Connected"}</span>
      </div>
      <nav>
        <button class="tab${tab === "live" ? " tab--on" : ""}" data-do="tab" data-v="live">Live</button>
        <button class="tab${tab === "setup" ? " tab--on" : ""}" data-do="tab" data-v="setup">Setup</button>
      </nav>
    </header>
    ${!sync.online ? `<p class="banner">No connection to the tablet. Same WiFi?</p>` : ""}
    ${!paired() ? `<p class="banner">This phone is not paired, so its buttons do nothing. On the tablet, hold the gear for a second and scan the QR code.</p>` : ""}
    <main class="${tab}">${tab === "live" ? liveView(s) : setupView(s)}</main>
    ${undoLive ? `<button class="undo" data-do="undo">Undo: ${undo!.label}</button>` : ""}
    ${flashLive ? `<p class="toast" role="alert">${esc(flash!.text)}</p>` : ""}
    ${sheetView(s)}`;
  tick();
}
let forceRender = false;
const rerender = () => {
  forceRender = true;
  render();
};

function tick() {
  const s = sync.state;
  const mirror = document.getElementById("mirror");
  const status = document.getElementById("status");
  if (mirror && status) {
    const timed = s.screen === "set" ? s.timer : null;
    if (timed) {
      const c = clock(timed, s.defaults.warnSec, sync.now());
      mirror.textContent = `${mmss(c.elapsedSec)} / ${minutesLabel(timed.limitSec / 60)} min`;
      status.dataset.phase = c.phase;
    } else {
      mirror.textContent = s.screen === "link" || s.screen === "break" ? mmss((sync.now() - s.screenSince) / 1000) : "";
      delete status.dataset.phase;
    }
  }
  if ((undo && undo.until <= Date.now()) || (flash && flash.until <= Date.now())) {
    if (undo && undo.until <= Date.now()) undo = null;
    if (flash && flash.until <= Date.now()) flash = null;
    render();
  }
}

// ---- events ----------------------------------------------------------------

const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? "";

root.addEventListener("click", (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-do]");
  if (!el) return;
  const what = el.dataset.do!;
  const v = el.dataset.v ?? "";
  const s = sync.state;

  // A tap on the dark backdrop closes the sheet; taps inside the card do not.
  if (what === "closesheet") {
    if (ev.target !== el) return;
    sheet = null;
    return rerender();
  }
  ev.preventDefault();

  switch (what) {
    case "tab":
      if (homeReady) homeAddress(false);
      cueKey = null;
      cueNote = "";
      tab = v as Tab;
      notice = "";
      return rerender();
    case "big": {
      const a = stepAction(s);
      return a ? void act(a) : undefined;
    }
    case "restart":
      return void act({ type: "restart" });
    case "adj":
      return void act({ type: "adjust", deltaSec: Number(v) });
    case "basic":
      return void act({ type: "setDefaults", defaults: { basic: Number(v) } });
    case "screen":
      return void act({ type: "screen", screen: v as Exclude<Screen, "set"> });
    case "next":
      return void act({ type: "setNext", id: v });
    case "sheet":
      sheet = { kind: "slot", id: v };
      return rerender();
    case "add":
      sheet = { kind: "add" };
      rerender();
      // A laptop has its keyboard out already; on a phone the focus would throw the keyboard over the sheet.
      if (desk.matches) document.getElementById("addname")?.focus();
      return;
    case "closesheet!":
      sheet = null;
      return rerender();
    case "undo": {
      const u = undo;
      undo = null;
      if (u)
        void sync.restore(u.state, u.v).then((ok) => {
          if (!ok) say(sync.failures.at(-1)?.why ?? "changed");
          rerender();
        });
      return;
    }
    case "load":
      return void loadLink(val("link"));
    case "saveshow": {
      // A show or host picked from the roster brings its flyer, photo and handle with it.
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      const show = pack.shows.find((x) => same(x.name, val("showname")));
      const person = pack.comedians.find((c) => same(c.name, val("hostname")));
      // Read the form before the first write: the page redraws from the state in between.
      const showName = show?.name ?? val("showname");
      const hostName = person?.name ?? val("hostname");
      const typed = val("hosthandle");
      const current = s.hosts[0];
      // A newly picked comedian brings their own handle, unless the handle field was edited too.
      const picked = person && !same(person.name, current?.name ?? "") && typed === (current?.handle ?? "");
      const handle = picked ? person.handle : typed || person?.handle || "";
      forceRender = true;
      void act({ type: "setShowName", name: showName, slug: show?.slug ?? "" }).then(() => {
        if (sync.state.hosts.length <= 1) {
          forceRender = true;
          void act({ type: "setHost", name: hostName, handle, slug: person?.slug, photo: person?.photo || undefined });
        }
      });
      return;
    }
    case "local":
      return void act({ type: "setLocalControl", on: !s.localControl });
    case "home":
      homeAddress(true);
      return rerender();
    case "homedone":
      homeAddress(false);
      return rerender();
    case "share":
      return void askPass();
    case "endshare":
      if (confirmEndShare > Date.now()) {
        confirmEndShare = 0;
        return void askPass(true);
      }
      confirmEndShare = Date.now() + 4000;
      setTimeout(rerender, 4100);
      return rerender();
    case "copylink": {
      // No clipboard API on a plain http page: select the field and use the old copy command.
      const field = document.getElementById("sharelink") as HTMLInputElement | null;
      field?.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {}
      shareNote = ok ? "Copied." : "Hold the link above to copy it.";
      return rerender();
    }
    case "cuekey":
      return void askCueKey();
    case "hidecuekey":
      cueKey = null;
      cueNote = "";
      return rerender();
    case "newcuekey":
      if (confirmNewCueKey > Date.now()) {
        confirmNewCueKey = 0;
        return void askCueKey(true);
      }
      confirmNewCueKey = Date.now() + 4000;
      setTimeout(rerender, 4100);
      return rerender();
    case "copycuekey": {
      const field = document.getElementById("cuekeyfield") as HTMLInputElement | null;
      field?.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {}
      cueNote = ok ? "Copied." : "Hold the key above to copy it.";
      return rerender();
    }
    case "net": {
      netNote = "Asking the tablet…";
      rerender();
      void fetch("/api/net", { cache: "no-store", headers: { "x-timer-key": key } })
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          net = (await r.json()) as Net;
          netNote = "";
        })
        .catch(() => {
          net = null;
          netNote = "The tablet did not answer.";
        })
        .then(rerender);
      return;
    }
    case "step": {
      const [name, dir] = v.split(":") as ["spot" | "headliner" | "host" | "basic", string];
      return void act({ type: "setDefaults", defaults: { [name]: Math.max(1, s.defaults[name] + Number(dir)) } });
    }
    case "refresh": {
      if (refreshing) return;
      refreshing = true;
      refreshNote = "";
      rerender();
      void refreshContent(key).then(async (r) => {
        refreshing = false;
        refreshNote = r.message;
        if (r.ok) await loadPack();
        rerender();
      });
      return;
    }
    case "applydefaults":
      // This overwrites the minutes a lineup link brought, so it can be undone.
      return void act({ type: "setDefaults", defaults: {}, apply: true }, "Apply defaults");
    case "reset":
      if (confirmReset > Date.now()) {
        confirmReset = 0;
        tab = "live";
        return void act({ type: "resetShow" });
      }
      confirmReset = Date.now() + 4000;
      setTimeout(rerender, 4100);
      return rerender();
    case "clear":
      if (confirmClear > Date.now()) {
        confirmClear = 0;
        return void act({ type: "clearLineup" });
      }
      confirmClear = Date.now() + 4000;
      setTimeout(rerender, 4100);
      return rerender();
  }

  // A row's own button on the desk layout names its row; on the phone the open sheet does.
  const id = el.dataset.id ?? (sheet?.kind === "slot" ? sheet.id : "");
  const x = slotOf(s, id);
  if (!x) return;
  forceRender = true;
  switch (what) {
    case "min":
      return void act({ type: "setMinutes", id, minutes: Math.max(1, Math.floor(x.minutes) + Number(v)) });
    case "minset":
      return void act({ type: "setMinutes", id, minutes: Number(v) });
    case "savename":
      return void act({ type: "editSlot", id, name: val("editname"), handle: val("edithandle") });
    case "role":
      return void act({ type: "editSlot", id, role: x.role === "headliner" ? "spot" : "headliner" });
    case "move":
      return void act({ type: "moveSlot", id, dir: Number(v) as -1 | 1 });
    case "remove":
      sheet = null;
      return void act({ type: "removeSlot", id });
  }
});

root.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const name = val("addname").trim();
  if (!name) return;
  const known = pack.comedians.find((c) => c.name.toLowerCase() === name.toLowerCase());
  const place = val("addafter");
  sheet = null;
  forceRender = true;
  void act({
    type: "addSlot",
    name: known?.name ?? name,
    handle: val("addhandle") || known?.handle || "",
    slug: known?.slug,
    photo: known?.photo || undefined,
    ...(place === "" ? {} : { after: place === "top" ? null : place }),
  });
});

// Esc closes an open sheet, as a dialog on a laptop does.
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape" || !sheet) return;
  sheet = null;
  rerender();
});

// Fill the handle as soon as a known comedian is picked in the add sheet.
root.addEventListener("input", (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.id !== "addname") return;
  const known = pack.comedians.find((c) => c.name.toLowerCase() === t.value.trim().toLowerCase());
  const handle = document.getElementById("addhandle") as HTMLInputElement | null;
  if (known && handle && !handle.value) handle.value = known.handle;
});

/**
 * Load a pasted Lineup Maker link. A comedian the tablet does not know yet (added to the site
 * after its last update) is looked up first: the tablet fetches the roster and the new photos
 * from the website, when it is online, and the link is read again.
 */
let loading = false;
async function loadLink(text: string) {
  if (loading) return;
  let parsed = parseLineupLink(text, pack);
  if (!parsed) {
    notice = "That does not look like a Lineup Maker link.";
    return rerender();
  }
  if (parsed.unknown.length && key) {
    loading = true;
    notice = `Looking up ${esc(parsed.unknown.join(", "))} on the website…`;
    rerender();
    const gaveUp = new Promise<null>((done) => setTimeout(() => done(null), 25_000));
    const r = await Promise.race([refreshContent(key), gaveUp]);
    if (r?.ok) {
      await loadPack();
      parsed = parseLineupLink(text, pack) ?? parsed;
    }
    loading = false;
  }
  notice = `Loaded ${parsed.action.acts.length} acts.` + (parsed.unknown.length ? ` Not on the website or no internet (check name and handle): ${esc(parsed.unknown.join(", "))}.` : "");
  tab = "live";
  forceRender = true;
  await act(parsed.action);
}

async function loadPack() {
  try {
    pack = await (await fetch("/pack/pack.json", { cache: "no-store" })).json();
  } catch {}
}

(async () => {
  await loadPack();
  try {
    version = await (await fetch("/version.json", { cache: "no-store" })).json();
  } catch {}
  render();
  setInterval(tick, 250);
  wakeWith(sync);
  void sync.run();
})();
