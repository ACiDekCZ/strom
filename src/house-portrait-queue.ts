/**
 * The background queue of houses' automatic portraits (spec 145 T14 §3, D2): one job at a time, at most
 * `perMinute` starts in any window of `windowMs`, a key queued or running once only. Pure scheduling, no bridge,
 * no tree: the job does the work and the clock and the timer can be given (tests).
 */

export interface AutoPortraitQueueOptions {
    /** Starts in one window at most (5). */
    perMinute?: number;
    /** The window of `perMinute` in ms (60 000). */
    windowMs?: number;
    now?: () => number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
}

export interface AutoPortraitQueue {
    /** Queue a job under its key; false when that key is already queued or running. */
    add(key: string, run: () => Promise<void>): boolean;
    /** Keys queued or running. */
    size(): number;
    /** Drop all queued jobs (one running finishes; nothing starts after it). */
    clear(): void;
}

export function createAutoPortraitQueue(opts: AutoPortraitQueueOptions = {}): AutoPortraitQueue {
    const perMinute = Math.max(1, opts.perMinute ?? 5);
    const windowMs = opts.windowMs ?? 60_000;
    const now = opts.now ?? (() => Date.now());
    const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
    const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    const waiting: { key: string; run: () => Promise<void> }[] = [];
    const keys = new Set<string>();
    const starts: number[] = [];
    let running = false;
    let timer: unknown = null;

    const pump = (): void => {
        if (running || timer !== null || !waiting.length) return;
        const t = now();
        while (starts.length && t - starts[0]! >= windowMs) starts.shift();
        if (starts.length >= perMinute) {
            timer = setTimer(() => { timer = null; pump(); }, starts[0]! + windowMs - t);
            return;
        }
        const job = waiting.shift()!;
        starts.push(t);
        running = true;
        const done = (): void => {
            running = false;
            keys.delete(job.key);
            pump();
        };
        let p: Promise<void>;
        try { p = job.run(); } catch { p = Promise.resolve(); }
        void p.then(done, done);
    };

    return {
        add(key, run) {
            if (keys.has(key)) return false;
            keys.add(key);
            waiting.push({ key, run });
            pump();
            return true;
        },
        size: () => keys.size,
        clear() {
            for (const job of waiting.splice(0)) keys.delete(job.key);
            if (timer !== null) { clearTimer(timer); timer = null; }
        },
    };
}
