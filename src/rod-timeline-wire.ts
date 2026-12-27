/**
 * How near two symbols may stand where the width is not known (without the script, on paper), in % of the overview:
 * a mark of 18 px with a gap beside the narrowest overview (a phone of 390 px).
 */
export const TIMELINE_SYMBOL_GAP = 7.8;

/**
 * The symbols of one row put together: those nearer than `gap` are one, in the middle of their places; the groups
 * from the left with the indexes of their symbols. Two groups are never nearer than the gap. Self-contained (the
 * saved file carries its source text).
 */
export function joinTimelineSymbols(xs: readonly number[], gap: number): { at: number[]; x: number }[] {
    const order = xs.map((_, i) => i).sort((p, q) => xs[p] - xs[q] || p - q);
    const out: { at: number[]; x: number }[] = [];
    order.forEach(i => {
        // From the left: a group only moves to the right as it grows, away from the one before it.
        const last = out[out.length - 1];
        if (!last || xs[i] - last.x >= gap) { out.push({ at: [i], x: xs[i] }); return; }
        last.x = (last.x * last.at.length + xs[i]) / (last.at.length + 1);
        last.at.push(i);
    });
    return out;
}

/**
 * The controls of a line's timeline page (1102 §5.2), for the saved file
 * (embedded in PAGE_SET_SCRIPT as source text) and for the app's window
 * (called on the rendered page). Self-contained: no imports, no names from
 * outside the function, so its source text runs on its own.
 *
 * The century segment zooms the overview to the century ±10 years and opens
 * only that century's events ("All": the whole period, the century with the
 * most events open). The chips filter the rows by kind (`data-off` on the
 * timeline; the stylesheet hides them on screen only); History also hides the
 * bands, the symbols and the row of the kinds of history. That row (121 §9)
 * filters history by its kind: "All" or the kinds chosen (`data-hk-off` lists
 * the kinds left out; rows, bands and symbols carry `data-hk`). Printing shows
 * the whole period with every century open. The symbols that would touch are
 * joined anew (`join`) for the width, the century and the kinds shown; on
 * paper as in the file (`gap`), every kind.
 */
export function wireRodTimelines(root: Document | Element, join: typeof joinTimelineSymbols, gap: number): void {
    const doc = root.ownerDocument || (root as Document);
    const all = Array.prototype.slice.call(root.querySelectorAll('.sp-tl:not([data-tl-on])')) as HTMLElement[];
    all.forEach(tl => {
        tl.setAttribute('data-tl-on', '');
        const A = +(tl.getAttribute('data-a') || 0), B = +(tl.getAttribute('data-b') || 0);
        const main = tl.getAttribute('data-main') || '';
        const groups = Array.prototype.slice.call(tl.querySelectorAll('details.sp-tl-c')) as HTMLDetailsElement[];
        let cent = '';
        const range = (a: number, b: number): void => {
            const span = b - a;
            if (!(span > 0)) return;
            Array.prototype.slice.call(tl.querySelectorAll('[data-f]')).forEach((el: HTMLElement) => {
                const f = +(el.getAttribute('data-f') || 0), t = +(el.getAttribute('data-t') || 0);
                const x = Math.max(f, a), y = Math.min(t, b);
                if (y < a || x > b) { el.style.display = 'none'; return; }
                el.style.display = '';
                // A symbol is a point: the middle of its year, no width.
                if (el.hasAttribute('data-pt')) { el.style.left = ((Math.min(x, b - 1) + 0.5 - a) / span * 100).toFixed(2) + '%'; return; }
                el.style.left = ((x - a) / span * 100).toFixed(2) + '%';
                el.style.width = (Math.max(y - x, 0.5) / span * 100).toFixed(2) + '%';
            });
            const ticks = tl.querySelector('.sp-tl-ticks');
            if (ticks) {
                const step = span > 200 ? 100 : span > 80 ? 50 : 25;
                let html = '';
                for (let y = Math.ceil(a / step) * step; y <= b; y += step) html += '<span style="left:' + ((y - a) / span * 100).toFixed(2) + '%">' + y + '</span>';
                ticks.innerHTML = html;
            }
            symbols();
        };
        let printing = false;
        // The symbols of each row: joined where they would touch, the joined ones hidden behind a mark with their count.
        const symbols = (): void => {
            const plot = tl.querySelector('.sp-tl-plot');
            const width = plot ? plot.getBoundingClientRect().width : 0;
            const least = printing || !width ? gap : 20 / width * 100;
            const off = printing ? [] : (tl.getAttribute('data-hk-off') || '').split(' ');
            Array.prototype.slice.call(tl.querySelectorAll('.sp-tl-r--hist, .sp-tl-r--pl')).forEach((row: HTMLElement) => {
                Array.prototype.slice.call(row.querySelectorAll('.sp-tl-symn')).forEach((n: HTMLElement) => row.removeChild(n));
                const syms = (Array.prototype.slice.call(row.querySelectorAll('[data-pt]')) as HTMLElement[]).filter(el => {
                    el.classList.remove('is-in');
                    return el.style.display !== 'none' && off.indexOf(el.getAttribute('data-hk') || '-') < 0;
                });
                join(syms.map(el => parseFloat(el.style.left)), least).forEach(g => {
                    if (g.at.length < 2) return;
                    const n = doc.createElement('span');
                    n.className = syms[g.at[0]].className + ' sp-tl-symn';
                    n.style.left = g.x.toFixed(2) + '%';
                    n.title = g.at.map(i => syms[i].title).join('\n');
                    n.setAttribute('aria-hidden', 'true');
                    n.textContent = String(g.at.length);
                    row.appendChild(n);
                    g.at.forEach(i => syms[i].classList.add('is-in'));
                });
            });
        };
        const openOnly = (c: string): void => { groups.forEach(g => { g.open = g.getAttribute('data-c') === c; }); };
        const century = (c: string): void => {
            cent = c;
            Array.prototype.slice.call(tl.querySelectorAll('[data-tl-c]')).forEach((b: HTMLElement) => {
                b.setAttribute('aria-checked', String(b.getAttribute('data-tl-c') === c));
            });
            if (c) { const n = +c; range((n - 1) * 100 - 10, n * 100 + 10); openOnly(c); }
            else { range(A, B); openOnly(main); }
        };
        const filter = (): void => {
            const off: string[] = [];
            Array.prototype.slice.call(tl.querySelectorAll('[data-tl-k]')).forEach((b: HTMLElement) => {
                if (b.getAttribute('aria-pressed') === 'false') off.push(b.getAttribute('data-tl-k') || '');
            });
            if (off.length) tl.setAttribute('data-off', off.join(' ')); else tl.removeAttribute('data-off');
            // The kinds of history: none chosen is "All"; else the kinds not chosen are left out.
            const kinds = Array.prototype.slice.call(tl.querySelectorAll('[data-tl-hk]:not([data-tl-hk=""])')) as HTMLElement[];
            const chosen = kinds.filter(b => b.getAttribute('aria-pressed') === 'true');
            const hkOff = chosen.length ? kinds.filter(b => chosen.indexOf(b) < 0).map(b => b.getAttribute('data-tl-hk') || '') : [];
            if (hkOff.length) tl.setAttribute('data-hk-off', hkOff.join(' ')); else tl.removeAttribute('data-hk-off');
            const all = tl.querySelector('[data-tl-hk=""]');
            if (all) all.setAttribute('aria-pressed', String(!chosen.length));
            symbols();
            groups.forEach(g => {
                const rows = Array.prototype.slice.call(g.querySelectorAll('.sp-tl-row')) as HTMLElement[];
                const shown = rows.some(x => off.indexOf(x.getAttribute('data-k') || '') < 0 && hkOff.indexOf(x.getAttribute('data-hk') || '') < 0);
                g.classList.toggle('sp-tl-none', !shown);
            });
        };
        tl.addEventListener('click', e => {
            const t = e.target as Element;
            const c = t.closest ? t.closest('[data-tl-c]') : null;
            if (c) { century(c.getAttribute('data-tl-c') || ''); return; }
            const k = t.closest ? t.closest('[data-tl-k]') : null;
            if (k) { k.setAttribute('aria-pressed', String(k.getAttribute('aria-pressed') === 'false')); filter(); return; }
            const hk = t.closest ? t.closest('[data-tl-hk]') : null;
            if (hk) {
                // "All" drops the chosen kinds; a kind joins or leaves them.
                if (hk.getAttribute('data-tl-hk')) hk.setAttribute('aria-pressed', String(hk.getAttribute('aria-pressed') !== 'true'));
                else Array.prototype.slice.call(tl.querySelectorAll('[data-tl-hk]')).forEach((b: HTMLElement) => { b.setAttribute('aria-pressed', 'false'); });
                filter();
            }
        });
        // Printing: the whole period, every century open; then back as it was.
        let was: boolean[] | null = null;
        (tl as unknown as { spTlPrint: (on: boolean) => void }).spTlPrint = (on: boolean): void => {
            if (on) { was = groups.map(g => g.open); groups.forEach(g => { g.open = true; }); printing = true; range(A, B); }
            else if (was) { const w = was; groups.forEach((g, i) => { g.open = w[i]; }); was = null; printing = false; century(cent); }
        };
        openOnly(main);
        // The width: when the page comes on the screen, and with every change of it.
        const plot = tl.querySelector('.sp-tl-plot');
        const RO = (doc.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null)?.ResizeObserver;
        if (plot && RO) {
            let last = -1;
            new RO(() => {
                const w = Math.round(plot.getBoundingClientRect().width);
                if (w === last) return;
                last = w;
                symbols();
            }).observe(plot);
        }
    });
    const win = doc.defaultView as (Window & { spTlPrintOn?: boolean }) | null;
    if (win && !win.spTlPrintOn) {
        win.spTlPrintOn = true;
        const each = (on: boolean): void => {
            Array.prototype.slice.call(doc.querySelectorAll('.sp-tl[data-tl-on]')).forEach((tl: HTMLElement) => {
                const f = (tl as unknown as { spTlPrint?: (on: boolean) => void }).spTlPrint;
                if (f) f(on);
            });
        };
        win.addEventListener('beforeprint', () => each(true));
        win.addEventListener('afterprint', () => each(false));
    }
}

/** The source text for a saved file: runs the wiring on the document. */
export function rodTimelineScript(): string {
    return `(${wireRodTimelines.toString()})(document,${joinTimelineSymbols.toString()},${TIMELINE_SYMBOL_GAP});`;
}
