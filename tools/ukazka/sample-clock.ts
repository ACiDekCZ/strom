// The order of time in the sample research (spec 143): strom checks a research by its operations ordered by their
// time across all its logs, so a write dated before one already made reads as a record "edited outside strom" (found
// in R1: `task sent` at 08:26 after a session's `task wait` at 08:35 — strom unpack and strom demo refused the
// package). Used by build-demo.ts (each command's moment) and build-ukazka.ts (strom check before strom pack).

/**
 * The clock of the sample's strom commands: each command at its moment of the demo (minutes before the sample's
 * "now"), but never before the end of the command before it — strom's own clock (fixed-clock.cjs) runs on from a
 * command's start, so everything a command wrote lies between its start and its start plus the real time it took.
 */
export class SampleClock {
  /** The end of the last command on the demo's clock (ms). */
  private last = Number.NEGATIVE_INFINITY;
  /** How many commands came later than their moment (said by the build). */
  moved = 0;

  /** The sample's "now" (ms). */
  readonly now: number;
  /** The least time between the end of one command and the start of the next (ms). */
  readonly gapMs: number;

  constructor(now: number, gapMs = 1000) {
    this.now = now;
    this.gapMs = gapMs;
  }

  /** The moment of the next command, `minutesAgo` minutes before now — or just after the last command's end. */
  next(minutesAgo: number): number {
    const want = this.now - minutesAgo * 60_000;
    if (want > this.last) return want;
    this.moved++;
    return this.last + this.gapMs;
  }

  /** A command started at `at` ran `ms` of real time: what it wrote lies before `at + ms`. */
  ran(at: number, ms: number): void {
    this.last = Math.max(this.last, at + Math.max(0, ms));
  }

  /** How long after the sample's "now" the last command ended (ms; 0 when it ended before it). */
  overrun(): number {
    return Math.max(0, this.last - this.now);
  }
}

/**
 * The last commands of a sample, in minutes before its "now" (build-demo.ts): the shared inbox's images taken, the
 * family synced in, the people marked on its photo, the tree exported. Each runs on strom's clock for as long as it
 * really takes, and the export writes its own time into the file (_STROM_ASOF): an export at the moment itself ends after
 * it (found in 1129: 2 s on a busy computer, check-sample failed), so the tail leaves room before the moment.
 */
export const SAMPLE_TAIL = { inbox: 4, sync: 2.2, frames: 1.3, export: 0.9 } as const;

/**
 * The research packed for `strom demo` only when strom finds it whole: `strom check` first (an error ends the build),
 * then `strom pack`. `strom` throws on a command that fails (exit other than 0).
 */
export function checkThenPack(strom: (...args: string[]) => unknown, out: string): void {
  strom("check");
  strom("pack", "--out", out);
}

/**
 * The bridge's day summary at the sample's moment (strom-research 1.40: `status.recent`, the last `hours` before the
 * bridge's "now"). The bridge of a sample runs on from the moment while the build asks it (fixed-clock.cjs), so its
 * `at` lies a fraction of a second after the moment and the file's check refused it (found in 1203: 0.575 s). The
 * file names the moment itself and the day before it; a summary at or before the moment stays as it is.
 */
export function recentAtMoment<T>(recent: T, asOf: string): T {
  if (!recent || typeof recent !== "object") return recent;
  const r = recent as Record<string, unknown>;
  const moment = Date.parse(asOf);
  if (typeof r.at !== "string" || !(Date.parse(r.at) > moment)) return recent;
  const hours = typeof r.hours === "number" ? r.hours : 24;
  return { ...r, at: new Date(moment).toISOString(), since: new Date(moment - hours * 3_600_000).toISOString() } as T;
}

/**
 * The bridge's suggestions of new lines at the sample's moment (strom-research 1.44, spec 183: `status.suggest`, worked
 * out when asked, its `at` the bridge's "now"): the same fraction of a second after the moment as `recent` (found in
 * 1213: 0.737 s), so its `at` is the moment; at or before it, it stays as it is.
 */
export function suggestAtMoment<T>(suggest: T, asOf: string): T {
  if (!suggest || typeof suggest !== "object") return suggest;
  const r = suggest as Record<string, unknown>;
  const moment = Date.parse(asOf);
  if (typeof r.at !== "string" || !(Date.parse(r.at) > moment)) return suggest;
  return { ...r, at: new Date(moment).toISOString() } as T;
}

/**
 * The tree's export at the sample's moment: the bridge writes its own "now" into the GEDCOM header
 * (`1 _STROM_ASOF`), and the bridge's clock runs on from the moment while it starts and answers (fixed-clock.cjs). On a
 * busy computer the export said 09:00:01 although it was asked first (1204, 1213, 1219: load 30+), and the file's check
 * refused it. A time at most `slackMs` after the moment becomes the moment (written as the bridge writes it, whole
 * seconds); one at or before it, or later than the slack, stays as it is (the check then says so).
 */
export function gedAtMoment(ged: string, asOf: string, slackMs = 10_000): string {
  const moment = Date.parse(asOf);
  return ged.replace(/^1 _STROM_ASOF (\S+)$/m, (line, t: string) => {
    const at = Date.parse(t);
    if (!(at > moment) || at - moment > slackMs) return line;
    return `1 _STROM_ASOF ${new Date(moment).toISOString().replace(/\.000Z$/, "Z")}`;
  });
}
