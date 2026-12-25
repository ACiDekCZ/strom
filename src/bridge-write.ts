/**
 * Short writes to the research's bridge while the research is busy (a place
 * queued, a house asked for, a history or quality step). The research writes
 * one thing at a time: it may take the write at once and answer only when
 * the work before it is done. Giving up after 15 s then said "does not
 * answer" about a write that went through.
 *
 * So a write waits up to BRIDGE_WRITE_MAX_MS. Past BRIDGE_SLOW_MS it counts
 * as slow, and whoever shows its working state (src/ui/busy.ts,
 * src/ui/toast.ts, src/ui/switch-pend.ts) says that the research is busy.
 * A bridge that does not run refuses the connection at once: that end is
 * the same as before.
 *
 * The same write asked again while it is on its way is that one write
 * (nothing is queued twice).
 */

/** A write without an answer for this long is slow: the research is busy with something else. */
export const BRIDGE_SLOW_MS = 15_000;

/** The longest a short write waits for its answer. */
export const BRIDGE_WRITE_MAX_MS = 120_000;

/** What follows a write in the app (the state read, a list drawn) still belongs to it for this long. */
export const BRIDGE_WRITE_AFTER_MS = 5000;

/** The main window counts as closed for a satellite's write after it did not answer for this long. */
export const MAIN_GONE_MS = 10_000;

interface Flight {
    url: string;
    body: string;
    promise: Promise<unknown>;
}

type Listener = (ended: Promise<void>) => void;

/** The last write on its way to each address. */
const flights = new Map<string, Flight>();
const listeners = new Set<Listener>();

/**
 * One write to `url` with `body`, sent by `send`. Asked again with the same body while it is the last one on its
 * way there: the same write. `quiet`: a write of the background, shown by no element.
 */
export function bridgeWrite<T>(url: string, body: string, send: () => Promise<T>, opts: { quiet?: boolean } = {}): Promise<T> {
    const last = flights.get(url);
    const again = last?.body === body;
    const promise = again ? last.promise as Promise<T> : send();
    if (!again) {
        const flight: Flight = { url, body, promise };
        flights.set(url, flight);
        const done = (): void => { if (flights.get(url) === flight) flights.delete(url); };
        promise.then(done, done);
    }
    if (!opts.quiet) {
        const ended = promise.then(() => undefined, () => undefined);
        for (const l of [...listeners]) l(ended);
    }
    return promise;
}

/** What a working state needs to know of the writes that began while it lasts. */
export interface BridgeWriteWatch {
    /** A write of it is on its way now. */
    pending(): boolean;
    /** Resolves once none of its writes is on its way. */
    settled(): Promise<void>;
    stop(): void;
}

/**
 * Watch the writes that begin from now on: `onSlow(true)` when one has had no answer for BRIDGE_SLOW_MS,
 * `onSlow(false)` when no such write is left.
 */
export function watchBridgeWrites(onSlow: (slow: boolean) => void): BridgeWriteWatch {
    const open = new Set<Promise<void>>();
    const slow = new Set<Promise<void>>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let stopped = false;
    const listener: Listener = (ended) => {
        open.add(ended);
        const timer = setTimeout(() => {
            timers.delete(timer);
            slow.add(ended);
            if (slow.size === 1) onSlow(true);
        }, BRIDGE_SLOW_MS);
        timers.add(timer);
        void ended.then(() => {
            open.delete(ended);
            clearTimeout(timer);
            timers.delete(timer);
            if (slow.delete(ended) && !slow.size && !stopped) onSlow(false);
        });
    };
    listeners.add(listener);
    return {
        pending: () => open.size > 0,
        async settled() {
            while (open.size) await Promise.all([...open]);
        },
        stop() {
            stopped = true;
            listeners.delete(listener);
            for (const t of timers) clearTimeout(t);
            timers.clear();
        },
    };
}

/**
 * Wait for `run` at most `limitMs`; with a write of `watch` on its way at the limit, as long as that write lasts
 * (its own limit ends it) and BRIDGE_WRITE_AFTER_MS for what follows it.
 */
export async function withinLimit<T>(run: Promise<T>, limitMs: number, watch: BridgeWriteWatch): Promise<{ v: T } | 'timeout'> {
    const settled = run.then(v => ({ v }));
    const atMost = async (ms: number): Promise<{ v: T } | 'timeout'> => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
            return await Promise.race([settled, new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), ms); })]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    };
    settled.catch(() => { /* a failure after the limit is not shown */ });
    if (!Number.isFinite(limitMs)) return settled;
    let out = await atMost(limitMs);
    while (out === 'timeout' && watch.pending()) {
        const first = await Promise.race([settled, watch.settled()]);
        out = first ?? await atMost(BRIDGE_WRITE_AFTER_MS);
    }
    return out;
}

/** The main window, as a satellite asks it (see src/windows/window-sat-research.ts). */
interface MainWindow {
    mainOpen(): boolean;
    ask(id: string, args: unknown, waitMs: number): Promise<unknown>;
}

/**
 * A satellite's write through the main window's bridge: as patient as the main window's own, null (no answer) when
 * the main window is closed or closes meanwhile.
 */
export function relayBridgeWrite(main: MainWindow, id: string, args: unknown): Promise<unknown> {
    return bridgeWrite(`main:${id}`, JSON.stringify(args), async () => {
        let gone = 0;
        let timer: ReturnType<typeof setInterval> | null = null;
        const closed = new Promise<null>(resolve => {
            timer = setInterval(() => {
                gone = main.mainOpen() ? 0 : gone + 1000;
                if (gone >= MAIN_GONE_MS) resolve(null);
            }, 1000);
        });
        try {
            return await Promise.race([main.ask(id, args, BRIDGE_WRITE_MAX_MS + 3000), closed]);
        } finally {
            if (timer) clearInterval(timer);
        }
    });
}

/** Test hook: no write on its way. */
export function resetBridgeWrites(): void {
    flights.clear();
    listeners.clear();
}
