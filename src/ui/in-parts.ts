/**
 * A computation in parts (waiting buttons §8): a generator whose steps are run one after another, the page let go
 * every `sliceMs` of work (a frame painted: the working state, its step) and the last step said to `onStep`.
 * A large GEDCOM file read this way keeps its "Loading family.ged… 2,400 people" moving instead of a frozen page.
 */

/** Let the page paint a frame, then go on (a hidden page, whose frames do not come, goes on after 100 ms). */
export function paintPause(): Promise<void> {
    return new Promise(resolve => {
        let done = false;
        const go = (): void => { if (!done) { done = true; resolve(); } };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(go, 0));
        setTimeout(go, 100);
    });
}

/**
 * A pause between pieces of work that cannot be cut themselves: the page is let go only when `sliceMs` of work
 * passed since the last one (a small tree is not made to wait for frames).
 */
export function pauseWhenLong(sliceMs: number): () => Promise<void> {
    let since = Date.now();
    return async () => {
        if (Date.now() - since < sliceMs) return;
        await paintPause();
        since = Date.now();
    };
}

/**
 * `run` in a task of its own, once for however many calls came before it (`own`), when `own()` says so; else at
 * once. A phone taking a version of its research puts the tree in place first and draws what tells of it after
 * (spec 160 K6.1).
 */
export function inOwnTask(own: () => boolean, run: () => void): () => void {
    let waiting = false;
    return () => {
        if (!own()) { run(); return; }
        if (waiting) return;
        waiting = true;
        setTimeout(() => { waiting = false; run(); }, 0);
    };
}

export interface InPartsOpts<S> {
    /** The step at each pause (its words for the working state). */
    onStep?: (step: S) => void;
    /** Work between two pauses (ms). */
    sliceMs?: number;
    /** The pause (default: a painted frame). */
    pause?: () => Promise<void>;
}

/** Run `steps` to their end in parts; resolves with the generator's result. */
export async function runInParts<S, T>(steps: Generator<S, T, void>, opts: InPartsOpts<S> = {}): Promise<T> {
    const slice = opts.sliceMs ?? 40;
    const pause = opts.pause ?? paintPause;
    let since = Date.now();
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
        if (Date.now() - since < slice) continue;
        opts.onStep?.(r.value);
        await pause();
        since = Date.now();
    }
}
