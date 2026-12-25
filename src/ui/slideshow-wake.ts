/**
 * The screen stays on while a slideshow runs (spec 056 §3): the Screen Wake
 * Lock, asked for again when the page comes back into view (the browser takes
 * it away with a hidden page). Where the browser has none, or refuses, the
 * show runs without it and nothing is said.
 */

let wanted = false;
let lock: WakeLockSentinel | null = null;
let wired = false;

async function ask(): Promise<void> {
    if (!wanted || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    try {
        const got = await navigator.wakeLock?.request('screen');
        if (!got) return;
        // The show ended, or another request came first, while the browser was deciding.
        if (!wanted || (lock && !lock.released)) void got.release().catch(() => { /* already gone */ });
        else lock = got;
    } catch { /* refused (battery saver, no permission): the show runs without it */ }
}

export function holdScreen(): void {
    wanted = true;
    if (!wired) {
        wired = true;
        document.addEventListener('visibilitychange', () => void ask());
    }
    void ask();
}

export function releaseScreen(): void {
    wanted = false;
    const held = lock;
    lock = null;
    void held?.release().catch(() => { /* already gone */ });
}
