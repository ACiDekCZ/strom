/**
 * A redraw under a pressed pointer waits for the release. The research's overview and its panel are drawn anew with
 * every status of the bridge (about once a second, more often while the bridge comes back after an update): a
 * button replaced between its pointerdown and its pointerup never gets its click, so the first click after an
 * update ("Work on the queue…") did nothing and only the second one went through. While a pointer is pressed inside
 * a part that would be drawn anew, its redraw is held; it runs once the press ends (after the click it makes) or
 * after PRESS_HOLD_MAX_MS at the latest, so a long press or a drag never stops the drawing for good.
 */

/** The longest a redraw waits for a press to end. */
export const PRESS_HOLD_MAX_MS = 1500;

let pressed: { target: Node; at: number } | null = null;
const held = new Map<Element, () => void>();
let expiry: ReturnType<typeof setTimeout> | null = null;
let installed = false;

function flush(): void {
    if (expiry) clearTimeout(expiry);
    expiry = null;
    const runs = [...held.values()];
    held.clear();
    for (const run of runs) run();
}

function release(): void {
    if (!pressed) return;
    pressed = null;
    // After the click the release makes (dispatched in this same task, on the element still in place).
    if (held.size) setTimeout(flush, 0);
}

function install(): void {
    if (installed || typeof document === 'undefined' || typeof window === 'undefined') return;
    installed = true;
    document.addEventListener('pointerdown', (e) => {
        pressed = e.target instanceof Node ? { target: e.target, at: Date.now() } : null;
    }, true);
    document.addEventListener('pointerup', release, true);
    document.addEventListener('pointercancel', release, true);
    // A press that ends outside the page (the window lost the pointer) ends here too.
    window.addEventListener('blur', release);
}

/**
 * Whether the redraw of `part` waits for a press inside it to end; then `redraw` runs once at the release (or at
 * the limit). Two redraws held for one part run once, the later one.
 */
export function holdRedrawWhilePressed(part: Element | null, redraw: () => void): boolean {
    install();
    if (!part || !pressed || !part.contains(pressed.target)) return false;
    const left = PRESS_HOLD_MAX_MS - (Date.now() - pressed.at);
    if (left <= 0) return false;
    held.set(part, redraw);
    if (!expiry) expiry = setTimeout(() => { pressed = null; flush(); }, left);
    return true;
}

// Listening from the start: a press before the first redraw is seen too.
install();
