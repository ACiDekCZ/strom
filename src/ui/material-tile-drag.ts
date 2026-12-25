/**
 * A tile (or a row) of the Materials window carried by the mouse to another place of a list of files (spec 191 §2): it
 * starts after a few pixels, so a click still opens the file; a copy of it follows the pointer and a line says where it
 * goes. The window draws only the rows in view, so the place is looked for among the tiles drawn now.
 */

/** How far the pointer goes before a click is a drag (px). */
const START_PX = 6;
/** This near the edge of the view it scrolls by itself. */
const EDGE_PX = 48;
const SCROLL_PX = 12;

export interface TileDragOpts {
    cell: HTMLElement;
    key: string;
    canvas: HTMLElement;
    scroller: HTMLElement;
    /** Rows under each other (the list) instead of tiles side by side. */
    rows: boolean;
    started(): void;
    /** `before`: the key it goes in front of, null = the end, undefined = nowhere (cancelled, or only a click). */
    ended(before: string | null | undefined): void;
}

export interface TileDrag { end(drop: boolean): void }

export interface TilePlace { key: string; left: number; right: number; top: number; bottom: number }

/** Where a pointer at (x, y) puts a tile among the others: in front of `before` (null: the last), the line by the tile `at`. */
export function tilePlace(cells: readonly TilePlace[], x: number, y: number, rows: boolean): { before: string | null; at: TilePlace; after: boolean } | null {
    if (!cells.length) return null;
    let i = rows
        ? cells.findIndex(c => y < (c.top + c.bottom) / 2)
        // In reading order: a tile of a lower row, or of this row with its middle right of the pointer.
        : cells.findIndex(c => c.top > y || (y <= c.bottom && x < (c.left + c.right) / 2));
    if (i < 0) i = cells.length;
    const here = cells[i];
    const prev = cells[i - 1];
    // Past the last tile of a row the line stays at its end, not at the start of the next one.
    if (prev && (!here || (!rows && here.top > y && prev.bottom >= y))) return { before: here?.key ?? null, at: prev, after: true };
    return { before: here!.key, at: here!, after: false };
}

export function startTileDrag(e: PointerEvent, opts: TileDragOpts): TileDrag {
    const { cell, key, canvas, scroller, rows } = opts;
    const from = { x: e.clientX, y: e.clientY };
    let at = { ...from };
    let ghost: HTMLElement | null = null;
    let line: HTMLElement | null = null;
    let before: string | null | undefined;
    let raf = 0;

    const place = (): void => {
        if (!ghost || !line) return;
        ghost.style.transform = `translate(${Math.round(at.x + 10)}px, ${Math.round(at.y + 10)}px)`;
        // Rows can be drawn anew by the scrolling: the one carried is marked again.
        const cells = [...canvas.querySelectorAll<HTMLElement>('[role="gridcell"][data-key]')];
        for (const c of cells) c.classList.toggle('is-carried', c.dataset.key === key);
        const drawn = cells.filter(c => c.dataset.key !== key)
            .map(c => { const b = c.getBoundingClientRect(); return { key: c.dataset.key!, left: b.left, right: b.right, top: b.top, bottom: b.bottom }; })
            .sort((a, b) => a.top - b.top || a.left - b.left);
        const to = tilePlace(drawn, at.x, at.y, rows);
        line.hidden = !to;
        before = to ? to.before : undefined;
        if (!to) return;
        const base = canvas.getBoundingClientRect();
        const gap = 6;
        if (rows) {
            Object.assign(line.style, { left: '0px', width: '100%', height: '3px', top: `${Math.round((to.after ? to.at.bottom : to.at.top) - base.top - 1)}px` });
        } else {
            const x = (to.after ? to.at.right + gap : to.at.left - gap) - base.left - 1;
            Object.assign(line.style, {
                left: `${Math.round(Math.max(0, Math.min(base.width - 3, x)))}px`, width: '3px',
                top: `${Math.round(to.at.top - base.top)}px`, height: `${Math.round(Math.min(to.at.bottom - to.at.top, to.at.right - to.at.left))}px`,
            });
        }
    };
    const edge = (): void => {
        raf = 0;
        const view = scroller.getBoundingClientRect();
        const by = at.y < view.top + EDGE_PX ? -SCROLL_PX : at.y > view.bottom - EDGE_PX ? SCROLL_PX : 0;
        if (!by || !ghost) return;
        const was = scroller.scrollTop;
        scroller.scrollTop += by;
        if (scroller.scrollTop === was) return;
        place();
        raf = requestAnimationFrame(edge);
    };
    const move = (ev: PointerEvent): void => {
        if (ev.pointerId !== e.pointerId) return;
        at = { x: ev.clientX, y: ev.clientY };
        if (!ghost) {
            if (Math.hypot(at.x - from.x, at.y - from.y) < START_PX) return;
            ghost = document.createElement('div');
            ghost.className = 'mw-ghost';
            ghost.setAttribute('aria-hidden', 'true');
            const thumb = cell.querySelector('.mw-thumb')?.cloneNode(true);
            if (thumb) ghost.append(thumb);
            line = document.createElement('div');
            line.className = 'mw-drop-line';
            line.setAttribute('aria-hidden', 'true');
            canvas.append(line);
            (canvas.closest('.modal-overlay') ?? document.body).append(ghost);
            canvas.classList.add('is-ordering');
            opts.started();
        }
        ev.preventDefault();
        place();
        if (!raf) raf = requestAnimationFrame(edge);
    };
    const up = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) end(true); };
    const cancel = (ev: PointerEvent): void => { if (ev.pointerId === e.pointerId) end(false); };
    const esc = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Escape' || !ghost) return;
        ev.preventDefault();
        ev.stopPropagation();
        end(false);
    };
    let over = false;
    const end = (drop: boolean): void => {
        if (over) return;
        over = true;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        document.removeEventListener('keydown', esc, true);
        if (raf) cancelAnimationFrame(raf);
        const carried = !!ghost;
        ghost?.remove();
        line?.remove();
        ghost = null;
        canvas.classList.remove('is-ordering');
        canvas.querySelectorAll('.is-carried').forEach(c => c.classList.remove('is-carried'));
        opts.ended(drop && carried ? before : undefined);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    document.addEventListener('keydown', esc, true);
    return { end };
}
