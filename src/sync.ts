// Talks to the tablet shell: long polls the state, writes with compare and swap.
// `now()` is the tablet's clock as seen from this device.

import { initialState, reduce, type Action, type State } from "./core/state";

type Envelope = { v: number; now: number; state: State | null };

export class Sync {
  state: State = initialState();
  v = -1;
  online = false;
  private offset = 0;
  private key = "";

  constructor(private onChange: () => void) {}

  now(): number {
    return Math.round(Date.now() + this.offset);
  }

  setKey(key: string) {
    this.key = key;
  }

  private take(env: Envelope, sentAt: number, waited: boolean) {
    // A long poll that hung tells nothing about clock offset; a quick answer does.
    if (!waited) this.offset = env.now - (sentAt + Date.now()) / 2;
    if (env.v !== this.v) {
      this.v = env.v;
      this.state = env.state ?? initialState();
    }
  }

  async run(): Promise<never> {
    for (;;) {
      try {
        const first = this.v < 0;
        const sentAt = Date.now();
        const res = await fetch(first ? "/api/state" : `/api/state?wait=${this.v}`, { cache: "no-store" });
        const env = (await res.json()) as Envelope;
        const quick = Date.now() - sentAt < 1500;
        this.take(env, sentAt, !quick);
        this.online = true;
        this.onChange();
      } catch {
        if (this.online) {
          this.online = false;
          this.onChange();
        }
        await new Promise((r) => setTimeout(r, 1000));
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
      const res = await fetch(`/api/state?v=${this.v}`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", "x-timer-key": this.key },
        body: JSON.stringify(next),
      });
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
      this.online = false;
      this.onChange();
      return "conflict";
    }
  }
}
