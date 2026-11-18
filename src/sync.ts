// Talks to the tablet shell: long polls the state, writes with compare and swap.
// `now()` is the tablet's clock as seen from this device.

import { initialState, normalize, reduce, type Action, type State } from "./core/state";

type Envelope = { v: number; now: number; state: State | null };

// The tablet answers a waiting poll after 8 s at the latest, so traffic flows both
// ways all the time and a dead connection is noticed in seconds, not minutes.
const POLL_TIMEOUT_MS = 12_000;
const QUICK_TIMEOUT_MS = 5_000;

export type Drop = { at: number; ms: number };

export class Sync {
  state: State = initialState();
  v = -1;
  online = false;
  /** Times this page lost the tablet and for how long: evidence for WiFi trouble. */
  drops: Drop[] = [];
  private offset = 0;
  private key = "";
  private lostAt = 0;
  private poll: AbortController | null = null;

  constructor(private onChange: () => void) {}

  now(): number {
    return Math.round(Date.now() + this.offset);
  }

  setKey(key: string) {
    this.key = key;
  }

  /** Drop the request in flight and ask again now: the phone woke up or changed network. */
  kick() {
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

  private take(env: Envelope, sentAt: number, waited: boolean) {
    // A long poll that hung tells nothing about clock offset; a quick answer does.
    if (!waited) this.offset = env.now - (sentAt + Date.now()) / 2;
    if (env.v !== this.v) {
      this.v = env.v;
      this.state = normalize(env.state);
    }
  }

  async run(): Promise<never> {
    for (;;) {
      try {
        const first = this.v < 0;
        const sentAt = Date.now();
        const res = await this.request(first ? "/api/state" : `/api/state?wait=${this.v}`, {}, first ? QUICK_TIMEOUT_MS : POLL_TIMEOUT_MS, true);
        const env = (await res.json()) as Envelope;
        const quick = Date.now() - sentAt < 1500;
        this.take(env, sentAt, !quick);
        this.setOnline(true);
        this.onChange();
      } catch {
        // After a failure ask without waiting, so the answer says at once whether the tablet is back.
        if (this.online) {
          this.setOnline(false);
          this.onChange();
        }
        this.v = Math.min(this.v, -1);
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  /** Apply an action. Returns the state before it (for undo), or null when the write failed. */
  async dispatch(action: Action): Promise<State | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = this.state;
      const next = reduce(before, action, this.now());
      const ok = await this.write(next);
      if (ok === "ok") return before;
      if (ok === "denied") return null;
    }
    return null;
  }

  /** Put a whole state back (undo). */
  async restore(state: State): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if ((await this.write(state)) === "ok") return true;
    }
    return false;
  }

  private async write(next: State): Promise<"ok" | "conflict" | "denied"> {
    const optimisticFrom = this.state;
    this.state = next;
    this.onChange();
    try {
      const sentAt = Date.now();
      const res = await this.request(
        `/api/state?v=${this.v}`,
        { method: "POST", headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": this.key }, body: JSON.stringify(next) },
        QUICK_TIMEOUT_MS,
      );
      if (res.status === 403) {
        this.state = optimisticFrom;
        this.onChange();
        return "denied";
      }
      const env = (await res.json()) as Envelope;
      this.v = -2; // force take() to accept what the tablet says
      this.take(env, sentAt, false);
      this.onChange();
      return res.status === 409 ? "conflict" : "ok";
    } catch {
      this.state = optimisticFrom;
      this.setOnline(false);
      this.onChange();
      this.kick();
      return "conflict";
    }
  }
}

/** Reconnect the moment the page is looked at again or the phone regains a network. */
export function wakeWith(sync: Sync) {
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && sync.kick());
  window.addEventListener("online", () => sync.kick());
  window.addEventListener("pageshow", () => sync.kick());
}
