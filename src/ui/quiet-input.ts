/**
 * When a finger or the wheel moved last (spec 160 K6.1): work that can wait a
 * moment lets a pan of the tree finish first, but never waits for long.
 */

/** This long without a move: the person rests. */
const QUIET_MS = 300;
let movedAt = -Infinity;
let listening = false;

function listen(): void {
    if (listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    listening = true;
    const moved = (): void => { movedAt = performance.now(); };
    for (const name of ['pointerdown', 'pointermove', 'touchmove', 'wheel', 'keydown']) {
        window.addEventListener(name, moved, { passive: true, capture: true });
    }
}

/** Resolves once nothing moved for QUIET_MS, at the latest after `atMost` ms; `true` when it had to wait. */
export async function inputRests(atMost: number): Promise<boolean> {
    listen();
    const until = performance.now() + atMost;
    let waited = false;
    for (;;) {
        const now = performance.now();
        const left = Math.min(movedAt + QUIET_MS, until) - now;
        if (left <= 0) return waited;
        waited = true;
        await new Promise(done => setTimeout(done, left));
    }
}
