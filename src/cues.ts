// Cues from another app (the soundboard), run on the tablet's own screen. The shell only queues
// a cue and carries the answer back; what a cue means is decided here, with the same reducer and
// the same compare and swap write as a tap on a phone.

import { CUES, cueStep, type CueName, type Screen, type State } from "./core/state";
import type { Sync } from "./sync";

/** How long after a cue an undo still takes it back. */
export const CUE_UNDO_MS = 30_000;

export type CueAsk = { id: string; cue: string };
/** `why` is a CueWhy, or: `changed` (a phone changed the show first), `late` and `none` (undo), `offline`, `denied`, `unknown`. */
export type CueAnswer = { id: string; ok: boolean; did?: string; why?: string; v: number; screen: Screen; onStage: string | null };

export class CueRunner {
  /** The show from before the last cue, and the version that cue made: what an undo puts back. */
  private last: { before: State; v: number; at: number } | null = null;

  constructor(private sync: Sync) {}

  private answer(id: string, result: { did: string } | { why: string }): CueAnswer {
    const s = this.sync.state;
    const cur = s.slots.find((x) => x.id === s.onStage);
    const onStage = cur ? (cur.role === "host" ? (s.hosts[0]?.name ?? cur.name) : cur.name) : null;
    return { id, ok: "did" in result, ...result, v: this.sync.v, screen: s.screen, onStage };
  }

  async run(ask: CueAsk): Promise<CueAnswer> {
    const { sync } = this;
    if (ask.cue === "undo") return this.undo(ask.id);
    const cue = CUES.find((x) => x === ask.cue) as CueName | undefined;
    if (!cue) return this.answer(ask.id, { why: "unknown" });
    const step = cueStep(sync.state, cue, sync.now(), ask.id);
    // Asked a second time (a second display, or the sender tried again): it was done, say so.
    if (!("action" in step)) return this.answer(ask.id, step.why === "repeat" ? { did: "repeat" } : step);
    const at = sync.now();
    const r = await sync.dispatch({ type: "cue", cue, id: ask.id });
    if (!r.ok) return this.answer(ask.id, { why: r.why });
    this.last = { before: r.before, v: r.v, at };
    return this.answer(ask.id, { did: step.did });
  }

  /** Takes the last cue back, as Undo on a phone does: only while the show is still where that cue left it. */
  private async undo(id: string): Promise<CueAnswer> {
    const last = this.last;
    if (!last) return this.answer(id, { why: "none" });
    if (this.sync.v !== last.v) return this.answer(id, { why: "changed" });
    if (this.sync.now() - last.at > CUE_UNDO_MS) return this.answer(id, { why: "late" });
    this.last = null;
    const ok = await this.sync.restore(last.before, last.v);
    return this.answer(id, ok ? { did: "undo" } : { why: "changed" });
  }
}

/** Waits on the shell for cues and answers each one. Runs for as long as the page lives. */
export async function serveCues(sync: Sync, key: () => string | null): Promise<never> {
  const runner = new CueRunner(sync);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (;;) {
    const k = key();
    if (!k) {
      await sleep(2_000);
      continue;
    }
    const headers = { "x-timer-key": k, "content-type": "application/json; charset=utf-8" };
    try {
      const res = await fetch("/api/cue?wait=1", { headers, cache: "no-store", signal: AbortSignal.timeout(12_000) });
      if (!res.ok) throw new Error(String(res.status));
      const { cues } = (await res.json()) as { cues: CueAsk[] };
      for (const ask of cues) {
        const answer = await runner.run(ask);
        await fetch(`/api/cue?done=${encodeURIComponent(ask.id)}`, { method: "POST", headers, body: JSON.stringify(answer), cache: "no-store", signal: AbortSignal.timeout(5_000) });
      }
    } catch {
      // An older shell (404), no network yet, or a restart of the app: ask again shortly.
      await sleep(2_000);
    }
  }
}
