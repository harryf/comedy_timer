// Talks to the tablet shell: long polls the state, writes with compare and swap.
// `now()` is the tablet's clock as seen from this device.
//
// Several phones can be open at once. What keeps them in step:
//  - `confirmed` and `v` are only ever what the tablet said, taken together. A tap is drawn at
//    once as `pending` on top and never mixed into them, so a failed write leaves no trace.
//  - Every write names the version it was built on. When another phone was first, the tap is
//    made again on the new state only if it still means the same there (`stillMeant`).
//  - Answers can overtake each other on a WiFi; an older one that arrives late is dropped.

import { initialState, normalize, reduce, stillMeant, type Action, type State } from "./core/state";

type Envelope = { v: number; now: number; state: State | null; clients?: number };

// The tablet answers a waiting poll after 8 s at the latest, so traffic flows both
// ways all the time and a dead connection is noticed in seconds, not minutes.
const POLL_TIMEOUT_MS = 12_000;
const QUICK_TIMEOUT_MS = 5_000;

export type Drop = { at: number; ms: number };
/** Why a tap did nothing: no (valid) pairing key, no answer from the tablet, or another phone changed the show first. */
export type Why = "denied" | "offline" | "changed";
export type Failure = { at: number; why: Why };
/** `before` and `v` are what an undo needs: the state to put back and the version this change made. */
export type Result = { ok: true; before: State; v: number } | { ok: false; why: Why };

const same = (a: State, b: State) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

export class Sync {
  v = -1;
  online = false;
  /** Remotes open right now, this one included; null when the tablet does not say (before v1.6.0). */
  clients: number | null = null;
  /** The tablet turned this phone's key down. Stays until a new key is set. */
  refused = false;
  /** Times this page lost the tablet and for how long: evidence for WiFi trouble. */
  drops: Drop[] = [];
  /** Taps on this page that did not go through, newest last. */
  failures: Failure[] = [];
  private confirmed: State = initialState();
  private pending: State | null = null;
  private offset = 0;
  private key = "";
  private client = "";
  private lostAt = 0;
  private poll: AbortController | null = null;
  /** Ask without waiting: first request, and after a failure. */
  private fresh = true;
  private kicked = false;
  private sent = 0;
  private newest = 0;

  constructor(private onChange: () => void) {}

  /** What to draw: the tablet's state, with a tap that is on its way already applied. */
  get state(): State {
    return this.pending ?? this.confirmed;
  }

  now(): number {
    return Math.round(Date.now() + this.offset);
  }

  setKey(key: string) {
    this.key = key;
    this.refused = false;
  }

  /** Count this page as an open remote. The tablet's own screen sets none. */
  setClient(id: string) {
    this.client = id;
  }

  /** Drop the request in flight and ask again now: the phone woke up or changed network. */
  kick() {
    this.kicked = true;
    this.poll?.abort();
  }

  private async request(url: string, init: RequestInit, timeoutMs: number, track = false): Promise<Response> {
    const control = new AbortController();
    if (track) this.poll = control;
    const timer = setTimeout(() => control.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, cache: "no-store", signal: control.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private setOnline(on: boolean) {
    if (on && this.lostAt) {
      this.drops = [...this.drops.slice(-19), { at: this.lostAt, ms: Date.now() - this.lostAt }];
      this.lostAt = 0;
    }
    if (!on && !this.lostAt && this.v >= 0) this.lostAt = Date.now();
    this.online = on;
  }

  /** Take what the tablet said. `seq` is the order in which the requests were sent. */
  private take(env: Envelope, seq: number, sentAt: number, waited: boolean) {
    // An answer to an older request that carries an older version was overtaken on the way.
    // (A lower version on a newer request is a tablet that started over: that one counts.)
    if (seq < this.newest && env.v < this.v) return;
    this.newest = Math.max(this.newest, seq);
    // A long poll that hung tells nothing about clock offset; a quick answer does.
    if (!waited) this.offset = env.now - (sentAt + Date.now()) / 2;
    this.clients = typeof env.clients === "number" ? env.clients : null;
    if (env.v !== this.v) {
      this.v = env.v;
      this.confirmed = normalize(env.state);
    }
  }

  async run(): Promise<never> {
    for (;;) {
      try {
        this.kicked = false;
        const quickAsk = this.fresh || this.v < 0;
        const seq = ++this.sent;
        const sentAt = Date.now();
        const query = [this.client ? `c=${this.client}` : "", quickAsk ? "" : `wait=${this.v}`].filter(Boolean).join("&");
        const res = await this.request(`/api/state${query ? `?${query}` : ""}`, {}, quickAsk ? QUICK_TIMEOUT_MS : POLL_TIMEOUT_MS, true);
        const env = (await res.json()) as Envelope;
        const quick = Date.now() - sentAt < 1500;
        this.take(env, seq, sentAt, !quick);
        this.fresh = false;
        this.setOnline(true);
        this.onChange();
      } catch {
        // After a failure ask without waiting, so the answer says at once whether the tablet is back.
        this.fresh = true;
        if (this.kicked) {
          // Dropped on purpose (the phone woke up): that is no lost connection, ask again at once.
          this.kicked = false;
          continue;
        }
        if (this.online) {
          this.setOnline(false);
          this.onChange();
        }
        this.fresh = true;
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  private settle(result: Result): Result {
    this.pending = null;
    if (!result.ok) this.failures = [...this.failures.slice(-19), { at: Date.now(), why: result.why }];
    this.onChange();
    return result;
  }

  /** Apply an action. The tap is drawn at once and taken back if it does not go through. */
  async dispatch(action: Action): Promise<Result> {
    if (!this.key || this.refused) return this.settle({ ok: false, why: "denied" });
    if (this.v < 0) return this.settle({ ok: false, why: "offline" });
    const seen = this.confirmed;
    let base = seen;
    let baseV = this.v;
    let next: State | null = null;
    let lost = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (next && this.v !== baseV) {
        // The show moved since this write was built. It may have been this very write (its
        // answer got lost); otherwise another phone was first.
        if (same(this.confirmed, next)) return this.settle({ ok: true, before: base, v: this.v });
        if (!stillMeant(action, seen, this.confirmed)) return this.settle({ ok: false, why: "changed" });
        next = null;
      }
      if (!next) {
        base = this.confirmed;
        baseV = this.v;
        next = reduce(base, action, this.now());
      }
      this.pending = next;
      this.onChange();
      const r = await this.write(next, baseV);
      if (r === "ok") return this.settle({ ok: true, before: base, v: this.v });
      if (r === "denied") return this.settle({ ok: false, why: "denied" });
      if (r === "lost" && ++lost > 1) return this.settle({ ok: false, why: "offline" });
    }
    return this.settle({ ok: false, why: "changed" });
  }

  /** Put a whole state back (undo), only while the show is still at the version `v` that the undone change made. */
  async restore(state: State, v: number): Promise<boolean> {
    if (!this.key || this.refused) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.v !== v) {
        // Either the first try landed and its answer got lost, or somebody changed the show.
        const landed = attempt > 0 && same(this.confirmed, state);
        this.settle(landed ? { ok: true, before: state, v: this.v } : { ok: false, why: "changed" });
        return landed;
      }
      this.pending = state;
      this.onChange();
      const r = await this.write(state, v);
      if (r === "ok") return this.settle({ ok: true, before: state, v: this.v }).ok;
      if (r === "denied") return this.settle({ ok: false, why: "denied" }).ok;
    }
    return this.settle({ ok: false, why: this.v !== v ? "changed" : "offline" }).ok;
  }

  /** One write built on version `based`. After "conflict" `confirmed` and `v` are what the tablet holds now. */
  private async write(next: State, based: number): Promise<"ok" | "conflict" | "denied" | "lost"> {
    try {
      const seq = ++this.sent;
      const sentAt = Date.now();
      const res = await this.request(
        `/api/state?v=${based}`,
        { method: "POST", headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": this.key }, body: JSON.stringify(next) },
        QUICK_TIMEOUT_MS,
      );
      if (res.status === 403) {
        this.refused = true;
        return "denied";
      }
      if (res.status !== 200 && res.status !== 409) return "lost";
      this.take((await res.json()) as Envelope, seq, sentAt, false);
      return res.status === 409 ? "conflict" : "ok";
    } catch {
      this.setOnline(false);
      this.kick();
      // Find out what the tablet holds before trying again: the write may have landed.
      await this.refresh();
      return "lost";
    }
  }

  /** One read without waiting, outside the poll loop. */
  private async refresh() {
    try {
      const seq = ++this.sent;
      const sentAt = Date.now();
      const res = await this.request("/api/state", {}, QUICK_TIMEOUT_MS);
      this.take((await res.json()) as Envelope, seq, sentAt, false);
      this.setOnline(true);
    } catch {}
  }
}

/** Reconnect the moment the page is looked at again or the phone regains a network. */
export function wakeWith(sync: Sync) {
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && sync.kick());
  window.addEventListener("online", () => sync.kick());
  window.addEventListener("pageshow", () => sync.kick());
}
