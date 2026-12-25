/**
 * Where the storage notices stand (src/ui/file-copy-ui.ts "changes only in
 * this browser tab", src/ui/encryption-ui.ts): CSS pins them under the top
 * bar. In the Table view the table's own controls are there (the row types,
 * Scope ▾, Columns, Export, the column headers): a notice there covered
 * Scope ▾ until it was closed (P1a, verification of 3.30.0). In the Table a
 * notice stands below the table's bar and head rows, over the rows; back
 * under the top bar in every other view. Measured, not by breakpoints: the
 * bar wraps by language and width, the chips row comes and goes.
 *
 * The backups window makes such a notice itself ("Create a backup now" over
 * the limit): under the top bar it covered the window's title, its × and the
 * switch on a phone. While that window is open and a notice would reach into
 * its top, the notice stands over the list, its bottom edge above the
 * window's buttons.
 */

/** A notice of the body this module places (the storage notices). */
const NOTICES = 'body > .storage-notice';
/** The Table's controls a notice must leave free, top to bottom. */
const TABLE_TOP = ['#table-container > .tv-bar', '#table-container .tv-head'];
/** The gap between a notice and what it must leave free. */
const GAP = 8;
/** The backups window, what of it stays free at the top, and its buttons. */
const BACKUPS = '#snapshots-modal';
const BACKUPS_TOP = ['.modal-header', '.snapshots-auto'];
const BACKUPS_FOOT = '.snapshots-footer';
/** A notice standing over that window's list. */
const OVER_BACKUPS = 'over-backups';

let installed = false;
let frame = 0;
let sizes: ResizeObserver | null = null;

function inTable(): boolean {
    return document.body.dataset.viewMode === 'table';
}

/** The lowest edge of the Table's bar and head rows (null: not the Table, or not drawn). */
export function tableControlsBottom(): number | null {
    if (!inTable()) return null;
    let bottom = -Infinity;
    for (const sel of TABLE_TOP) {
        const el = document.querySelector<HTMLElement>(sel);
        if (!el || getComputedStyle(el).display === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.height > 0) bottom = Math.max(bottom, r.bottom);
    }
    return bottom > -Infinity ? bottom : null;
}

/**
 * The `top` a notice `height` tall gets over the open backups window: null
 * where its own place (`top`) is clear of the window's top part (`from`–`to`),
 * else its bottom edge above the buttons (`foot`), never over that top part.
 */
export function topOverBackups(top: number, height: number, from: number, to: number, foot: number): number | null {
    if (top + height <= from || top >= to) return null;
    return Math.max(to + GAP, foot - GAP - height);
}

/** Its boxes to keep free (null: the window is closed). */
function backupsBoxes(): { from: number; to: number; foot: number } | null {
    const win = document.querySelector<HTMLElement>(`${BACKUPS}.active`);
    const foot = win?.querySelector<HTMLElement>(BACKUPS_FOOT);
    if (!win || !foot) return null;
    const tops = BACKUPS_TOP.flatMap(sel => win.querySelector<HTMLElement>(sel)?.getBoundingClientRect() ?? []);
    return { from: Math.min(...tops.map(r => r.top)), to: Math.max(...tops.map(r => r.bottom)), foot: foot.getBoundingClientRect().top };
}

/** Place every storage notice now: below the Table's controls, clear of the backups window's, or where CSS puts it. */
export function placeStorageNotices(): void {
    frame = 0;
    const notices = [...document.querySelectorAll<HTMLElement>(NOTICES)];
    const below = notices.length ? tableControlsBottom() : null;
    for (const n of notices) n.style.top = below === null ? '' : `${Math.round(below + GAP)}px`;
    const backups = notices.length ? backupsBoxes() : null;
    // Its own place first, from the layout: the notice still glides in.
    for (const n of notices) {
        n.classList.remove(OVER_BACKUPS);
        if (!backups) continue;
        if (topOverBackups(n.offsetTop, n.offsetHeight, backups.from, backups.to, backups.foot) === null) continue;
        // Wide, so low: its height counts from there.
        n.classList.add(OVER_BACKUPS);
        n.style.top = `${Math.round(topOverBackups(backups.from, n.offsetHeight, backups.from, backups.to, backups.foot)!)}px`;
    }
    // The bar and the head change height (a wrap, the chips row, pinned rows): place again then; the window with its list too.
    sizes?.disconnect();
    if ((below === null && !backups) || typeof ResizeObserver === 'undefined') return;
    sizes ??= new ResizeObserver(() => schedule());
    for (const sel of [...(below === null ? [] : TABLE_TOP), ...(backups ? [`${BACKUPS} > .modal`, `${BACKUPS} ${BACKUPS_FOOT}`] : [])]) {
        const el = document.querySelector<HTMLElement>(sel);
        if (el) sizes.observe(el);
    }
}

function schedule(): void {
    if (frame) return;
    frame = requestAnimationFrame(placeStorageNotices);
}

/**
 * A storage notice was added to the page: place it, and keep placing the
 * notices while any shows (a view change, a resize, the Table's bar wrapping,
 * the backups window opened or closed).
 */
export function watchStorageNotices(): void {
    if (!installed) {
        installed = true;
        new MutationObserver(() => schedule()).observe(document.body, { attributes: true, attributeFilter: ['data-view-mode'] });
        const backups = document.querySelector(BACKUPS);
        if (backups) {
            new MutationObserver(() => schedule()).observe(backups, { attributes: true, attributeFilter: ['class'] });
            // The window slides in: its boxes are right once it stands.
            backups.addEventListener('animationend', schedule);
        }
        window.addEventListener('resize', schedule);
    }
    placeStorageNotices();
}
