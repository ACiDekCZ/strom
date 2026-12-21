/**
 * "⭐ Recommended" lit up once per opening of a file (spec 189 §11) — after
 * the recipient's start closes when the start is open (1221 §2), at once
 * otherwise. The session key is written only when it lights.
 */

export const REC_BTN_ID = 'ua-rec-btn';
export const REC_HL_MS = 4000;

let timer: ReturnType<typeof setTimeout> | null = null;
let queued = false;
/** The key of the light waiting for the start to close; null: none waits. */
let pending: string | null = null;

/** The start's window is open over the tree. */
const startOpen = (): boolean => !!document.getElementById('share-welcome-modal')?.classList.contains('active');

function light(key: string): void {
    try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, '1');
    } catch { return; /* storage refused: no light */ }
    const btn = document.getElementById(REC_BTN_ID);
    if (!btn) return;
    btn.classList.add('is-hl');
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; document.getElementById(REC_BTN_ID)?.classList.remove('is-hl'); }, REC_HL_MS);
}

/**
 * The button is there: light it unless this opening lit it already. Decided a
 * moment later (a microtask), when the start opened in the same step is open.
 */
export function requestRecLight(key: string): void {
    try { if (sessionStorage.getItem(key)) return; } catch { return; }
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
        queued = false;
        if (startOpen()) pending = key;
        else light(key);
    });
}

/** The start closed: the light that waited for it. */
export function flashRecLight(): void {
    const key = pending;
    pending = null;
    if (key) light(key);
}

/** For tests: nothing waits, nothing lit. */
export function resetRecLight(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    queued = false;
    pending = null;
}
