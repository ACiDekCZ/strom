/**
 * A redraw under a pressed pointer waits for the release. The research's overview and its panel are drawn anew with
 * every status of the bridge (about once a second, more often while the bridge comes back after an update): a
 * button replaced between its pointerdown and its pointerup never gets its click, so the first click after an
 * update ("Work on the queue…") did nothing and only the second one went through. While a pointer is pressed inside
 * a part that would be drawn anew, its redraw is held; it runs once the press ends (after the click it makes) or
 * after PRESS_HOLD_MAX_MS at the latest, so a long press or a drag never stops the drawing for good. A key that
 * activates a button (Space clicks only at its keyup; Enter at its keydown) is a press too: from its keydown on a
 * button inside the part to its keyup, so a Space on "Work on the queue…" is not lost to a redraw either.
 */

/** The longest a redraw waits for a press to end. */
export const PRESS_HOLD_MAX_MS = 1500;

let pressed: { target: Node; at: number; key: string | null } | null = null;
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

/** Keys whose press activates a focused button. */
const ACTIVATING_KEYS = new Set([' ', 'Enter']);
/** What a key activates: a button (or one drawn as such), a checkbox, a radio, a summary. */
const KEY_PRESSABLE = 'button, [role="button"], input[type="button"], input[type="submit"], input[type="checkbox"], input[type="radio"], summary';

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
        pressed = e.target instanceof Node ? { target: e.target, at: Date.now(), key: null } : null;
    }, true);
    const releasePointer = (): void => { if (pressed && pressed.key === null) release(); };
    document.addEventListener('pointerup', releasePointer, true);
    document.addEventListener('pointercancel', releasePointer, true);
    document.addEventListener('keydown', (e) => {
        if (!ACTIVATING_KEYS.has(e.key)) return;
        if (e.repeat && pressed?.key === e.key) return; // a key held down: the press began at its first keydown
        const target = e.target instanceof Element ? e.target.closest(KEY_PRESSABLE) : null;
        if (target) pressed = { target, at: Date.now(), key: e.key };
    }, true);
    // Wherever the focus went meanwhile (Enter opened a dialog), the key's release ends its press.
    document.addEventListener('keyup', (e) => { if (pressed && pressed.key === e.key) release(); }, true);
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
