/**
 * A redraw under a pressed pointer waits for the release. The research's overview and its panel are drawn anew with
 * every status of the bridge (about once a second, more often while the bridge comes back after an update): a
 * button replaced between its pointerdown and its pointerup never gets its click, so the first click after an
 * update ("Work on the queue…") did nothing and only the second one went through. While a pointer is pressed inside
 * a part that would be drawn anew, its redraw is held; it runs once the press ends (after the click it makes) or
 * after PRESS_HOLD_MAX_MS at the latest, so a long press or a drag never stops the drawing for good. A key that
 * activates a button (Space clicks only at its keyup; Enter at its keydown) is a press too: from its keydown on a
 * button inside the part to its keyup, so a Space on "Work on the queue…" is not lost to a redraw either.
 *
 * A scroll under way (the wheel, a finger and its momentum, the scrollbar held, the keys) holds the redraw of the
 * part it moves the same way: the scrolled element replaced or scrolled by the redraw would stop it. The redraw
 * runs once the part stands still; the user's scroll alone counts, never one the app makes.
 */

/** The longest a redraw waits for a press to end. */
export const PRESS_HOLD_MAX_MS = 1500;

/** A scroll is over once nothing moved for this long. */
export const SCROLL_STILL_MS = 120;
/** A finger or the scrollbar held without moving holds a redraw no longer than this. */
export const SCROLL_HOLD_STILL_MAX_MS = 10_000;
/** A scroll this soon after a key is the key's. */
const KEY_SCROLL_MS = 200;

let scrolling: { target: Node; at: number; down: boolean } | null = null;
let scrollKeyAt = -KEY_SCROLL_MS;
const heldScroll = new Map<Element, () => void>();
let still: ReturnType<typeof setTimeout> | null = null;

function scrollLeft(): number {
    if (!scrolling) return 0;
    return (scrolling.down ? SCROLL_HOLD_STILL_MAX_MS : SCROLL_STILL_MS) - (performance.now() - scrolling.at);
}

function waitStill(): void {
    if (still) return;
    still = setTimeout(() => {
        still = null;
        if (scrollLeft() > 0) {
            waitStill();
            return;
        }
        scrolling = null;
        const runs = [...heldScroll.values()];
        heldScroll.clear();
        for (const run of runs) run();
    }, SCROLL_STILL_MS);
}

/** Whether the redraw of `part` waits for the user's scroll inside it to end; then `redraw` runs once (the later one of two). */
export function holdRedrawWhileScrolled(part: Element | null, redraw: () => void): boolean {
    install();
    if (!part || !scrolling || scrollLeft() <= 0 || !part.contains(scrolling.target)) return false;
    heldScroll.set(part, redraw);
    waitStill();
    return true;
}

/** Pressed on the scrollbar of the element (outside its content). */
function onScrollbar(e: PointerEvent): boolean {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t.clientWidth === 0) return false;
    const r = t.getBoundingClientRect();
    return (t.scrollHeight > t.clientHeight && e.clientX >= r.left + t.clientLeft + t.clientWidth && e.clientX < r.right)
        || (t.scrollWidth > t.clientWidth && e.clientY >= r.top + t.clientTop + t.clientHeight && e.clientY < r.bottom);
}

function installScroll(): void {
    const passive = { capture: true, passive: true } as const;
    const by = (target: EventTarget | null, down: boolean): void => {
        if (target instanceof Node) scrolling = { target, at: performance.now(), down };
    };
    const up = (): void => { if (scrolling?.down) scrolling = { ...scrolling, down: false, at: performance.now() }; };
    document.addEventListener('wheel', (e) => { if (!e.ctrlKey) by(e.target, false); }, passive);
    document.addEventListener('touchmove', (e) => by(e.target, true), passive);
    document.addEventListener('touchend', up, passive);
    document.addEventListener('touchcancel', up, passive);
    document.addEventListener('pointerdown', (e) => {
        // A press stops the scroll; on the scrollbar it is one.
        if (e.pointerType !== 'touch') scrolling = null;
        if (onScrollbar(e)) by(e.target, true);
    }, passive);
    document.addEventListener('pointerup', up, passive);
    document.addEventListener('mousemove', (e) => { if (e.buttons === 0) up(); }, passive);
    // What a click or a key does is drawn at once.
    document.addEventListener('click', () => { scrolling = null; }, passive);
    document.addEventListener('keydown', () => {
        scrolling = null;
        scrollKeyAt = performance.now();
    }, passive);
    document.addEventListener('scroll', (e) => {
        if (scrolling) scrolling.at = performance.now();
        else if (performance.now() - scrollKeyAt < KEY_SCROLL_MS) by(e.target, false);
    }, passive);
    window.addEventListener('blur', up);
}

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
    installScroll();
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
    if (holdRedrawWhileScrolled(part, redraw)) return true;
    if (!part || !pressed || !part.contains(pressed.target)) return false;
    const left = PRESS_HOLD_MAX_MS - (Date.now() - pressed.at);
    if (left <= 0) return false;
    held.set(part, redraw);
    if (!expiry) expiry = setTimeout(() => { pressed = null; flush(); }, left);
    return true;
}

// Listening from the start: a press before the first redraw is seen too.
install();
