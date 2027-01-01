/**
 * A list of very many rows (the sources of a large tree): its rows are made in parts of `PART_ROWS` and only the
 * parts near the view are on the page, the others keep their place by their height. A list of up to `LONG_ROWS`
 * rows is drawn whole, as any other. What works with the rows (a click, a picture) is bound by the caller on the
 * container or in `filled`, as a part comes and goes while the list is scrolled.
 */

/** Up to so many rows the list is drawn whole. */
export const LONG_ROWS = 300;
/** Rows of one part. */
export const PART_ROWS = 50;
/** Parts this far from the view (px) are kept on the page, so a scroll does not meet an empty one. */
const NEAR = 1500;
/** A row's height before the first part is measured. */
const ROW_GUESS = 44;

export interface LongList {
    /** Put the row of this index on the page (before looking for it there). */
    show(index: number): void;
}

const observers = new WeakMap<HTMLElement, IntersectionObserver>();

/** The element the list scrolls in (null: the page). */
function scrollerOf(el: HTMLElement): HTMLElement | null {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
    }
    return null;
}

/** Empty the list and stop following it (its window closed). */
export function clearLongList(container: HTMLElement): void {
    observers.get(container)?.disconnect();
    observers.delete(container);
    container.innerHTML = '';
}

export function drawLongList<T>(
    container: HTMLElement, items: readonly T[], rowHtml: (item: T) => string, filled: (root: HTMLElement) => void = () => { /* nothing to bind */ },
): LongList {
    observers.get(container)?.disconnect();
    observers.delete(container);
    if (items.length <= LONG_ROWS || typeof IntersectionObserver === 'undefined') {
        container.innerHTML = items.map(rowHtml).join('');
        filled(container);
        return { show: () => { /* every row is there */ } };
    }
    const parts: HTMLElement[] = [];
    for (let at = 0; at < items.length; at += PART_ROWS) {
        const part = document.createElement('div');
        part.className = 'long-part';
        part.style.height = `${Math.min(PART_ROWS, items.length - at) * ROW_GUESS}px`;
        parts.push(part);
    }
    const indexOf = new Map(parts.map((p, i) => [p as Element, i]));
    const on = new Set<HTMLElement>();
    const fill = (part: HTMLElement): void => {
        if (on.has(part)) return;
        on.add(part);
        const at = indexOf.get(part)! * PART_ROWS;
        part.innerHTML = items.slice(at, at + PART_ROWS).map(rowHtml).join('');
        part.style.height = '';
        filled(part);
    };
    const empty = (part: HTMLElement): void => {
        // The row with the focus stays: the keyboard goes on from it.
        if (!on.has(part) || part.contains(document.activeElement)) return;
        const height = part.offsetHeight;
        if (!height) return;
        on.delete(part);
        part.style.height = `${height}px`;
        part.innerHTML = '';
    };
    container.replaceChildren(...parts);
    fill(parts[0]);
    // The window around the list is put together in this task; what it scrolls in is known once it stands.
    requestAnimationFrame(() => {
        if (parts[0].parentElement !== container || observers.has(container)) return;
        const row = parts[0].offsetHeight / PART_ROWS;
        if (row) parts.forEach((p, i) => { if (!on.has(p)) p.style.height = `${Math.round(Math.min(PART_ROWS, items.length - i * PART_ROWS) * row)}px`; });
        const observer = new IntersectionObserver(entries => {
            for (const e of entries) (e.isIntersecting ? fill : empty)(e.target as HTMLElement);
        }, { root: scrollerOf(container), rootMargin: `${NEAR}px 0px` });
        observers.set(container, observer);
        parts.forEach(p => observer.observe(p));
    });
    return { show: index => { const part = parts[Math.floor(index / PART_ROWS)]; if (part) fill(part); } };
}
