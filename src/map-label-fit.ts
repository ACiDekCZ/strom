/**
 * The places map after drawing (DEV mapa-obci-shluky §2, §3): its labels
 * fitted to the box as it is, and the panel under it that shows what was
 * chosen on it. For the saved file (embedded in PLACES_MAP_SCRIPT as source
 * text) and for the app's window (called on the rendered page). Each function
 * is self-contained: no imports, no names from outside it, so its source text
 * runs on its own.
 */

/**
 * Fit the labels of every places map in `root` to the box as drawn (§2): in
 * the order of importance (`data-pp-lp`), each label of the current box
 * (desktop or phone) first on the side the plan gave it, then right, left,
 * above, below; the first side inside the map, clear of every shown mark, the
 * labels kept so far and the map's insets, arrow, scale and attribution wins,
 * else the label is left out (`is-off`). A label the plan left out tries too
 * (a wider box shows more names). The plan's classes stay in `data-pp-plan`:
 * print gets them back (`restore`), the plan being safe for any box width.
 */
export function fitMapLabels(root: ParentNode, restore?: boolean): void {
    const list = (el: ParentNode, sel: string): HTMLElement[] => Array.prototype.slice.call(el.querySelectorAll(sel));
    const maps = list(root, '.pp-map');
    if ((root as Element).classList && (root as Element).classList.contains('pp-map')) maps.push(root as HTMLElement);
    const win = (root as Node).ownerDocument ? (root as Node).ownerDocument!.defaultView : (root as Document).defaultView;
    const phone = !!win && win.matchMedia('(max-width: 640px)').matches;
    const mode = phone ? 'p' : 'd';
    const sideRe = new RegExp(`\\blb-${mode}-(\\w+)\\b`);
    maps.forEach(map => {
        const labels = list(map, '.pp-map-lb');
        // Back to the plan (every label, both boxes), then only the current box's labels move.
        labels.forEach(l => {
            const plan = l.getAttribute('data-pp-plan');
            if (plan === null) l.setAttribute('data-pp-plan', l.className);
            else l.className = plan;
            l.classList.remove('is-off');
        });
        if (restore) return;
        const mb = map.getBoundingClientRect();
        if (!(mb.width > 0)) return;
        const mine = labels.filter(l => {
            const m = l.getAttribute('data-pp-lm');
            return !m || m === mode;
        }).sort((a, b) => Number(a.getAttribute('data-pp-lp') || 0) - Number(b.getAttribute('data-pp-lp') || 0));
        // Measured on the right side (the transform the others are reckoned from).
        const planned = mine.map(l => {
            const m = sideRe.exec(l.className);
            const side = m ? m[1] : 'hide';
            l.className = l.className.replace(sideRe, `lb-${mode}-r`);
            return side;
        });
        const shown = (e: HTMLElement): boolean => e.getClientRects().length > 0;
        const marks = list(map, '.pp-map-pt').filter(shown).map(e => e.getBoundingClientRect());
        const obstacles = list(map, '.pp-map-inset, .pp-map-where, .pp-map-arrow, .pp-map-attr, .pp-map-scale, .pp-map-anc, .pp-map-region, .pp-map-rl, .pp-map-rvl')
            .filter(shown).map(e => e.getBoundingClientRect());
        const boxes = mine.map(l => {
            const r = l.getBoundingClientRect();
            const cs = win ? win.getComputedStyle(l) : null;
            const hw = parseFloat(cs ? cs.getPropertyValue('--hw') : '') || 11, hh = parseFloat(cs ? cs.getPropertyValue('--hh') : '') || 11;
            return { ax: r.left - hw - 5, ay: r.top + r.height / 2, w: r.width, h: r.height, hw, hh, ok: r.width > 0 };
        });
        type Box = { left: number; top: number; right: number; bottom: number };
        const hit = (a: Box, b: Box): boolean => a.left < b.right + 1 && b.left < a.right + 1 && a.top < b.bottom + 1 && b.top < a.bottom + 1;
        const kept: Box[] = [];
        const result = mine.map((l, i) => {
            const b = boxes[i];
            if (!b.ok) return '';
            const at = (side: string): Box => {
                const left = side === 'r' ? b.ax + b.hw + 5 : side === 'l' ? b.ax - b.hw - 5 - b.w : b.ax - b.hw;
                const top = side === 'a' ? b.ay - b.hh - 2 - b.h : side === 'b' ? b.ay + b.hh + 2 : b.ay - b.h / 2;
                return { left, top, right: left + b.w, bottom: top + b.h };
            };
            const order = ['r', 'l', 'a', 'b'];
            const sides = planned[i] === 'hide' ? order : [planned[i]].concat(order.filter(s => s !== planned[i]));
            for (const side of sides) {
                const r = at(side);
                if (r.left < mb.left - 0.5 || r.right > mb.right + 0.5 || r.top < mb.top - 0.5 || r.bottom > mb.bottom + 0.5) continue;
                if (marks.some(q => hit(q, r)) || kept.some(q => hit(q, r)) || obstacles.some(q => hit(q, r))) continue;
                kept.push(r);
                return side;
            }
            return '';
        });
        mine.forEach((l, i) => {
            if (result[i]) l.className = l.className.replace(sideRe, `lb-${mode}-${result[i]}`);
            else l.classList.add('is-off');
        });
    });
}

/**
 * The panel under a places map (§3) for a choice `key` (a place, or a
 * cluster's places tab-separated; null: none): a cluster's heading and counts
 * from its pill (`data-pp-pick-*`), its places from the list's rows, each a
 * button that chooses that place; one place: its number, name and events from
 * its row, "Show in the list" and "Clear selection" (texts on the panel).
 * `root`: the section of the map (or an element holding it).
 */
export function fillMapPick(root: ParentNode, key: string | null): void {
    const list = (el: ParentNode, sel: string): HTMLElement[] => Array.prototype.slice.call(el.querySelectorAll(sel));
    list(root, '.pp-map-pick').forEach(panel => {
        const sec = (panel.closest('.pp-places') || panel.parentNode) as HTMLElement;
        const doc = panel.ownerDocument;
        while (panel.firstChild) panel.removeChild(panel.firstChild);
        const keys = key ? key.split('\t') : [];
        const rowOf = (k: string): HTMLElement | undefined => list(sec, '.pp-map-row[data-pp-map-place]').filter(r => r.getAttribute('data-pp-map-place') === k)[0];
        const el = (tag: string, cls: string, text?: string): HTMLElement => {
            const e = doc.createElement(tag);
            if (cls) e.className = cls;
            if (text) e.textContent = text;
            return e;
        };
        const badge = (row: HTMLElement | undefined): HTMLElement => {
            const b = row && row.querySelector('.pp-map-badge');
            const out = el('span', b ? b.className : 'pp-map-badge', b ? b.textContent || '' : '');
            out.setAttribute('aria-hidden', 'true');
            return out;
        };
        const act = (cls: string, text: string): HTMLElement => {
            const b = el('button', `pp-act ${cls}`, text);
            b.setAttribute('type', 'button');
            return b;
        };
        const textOf = (row: HTMLElement | undefined, sel: string): string => {
            const e = row && row.querySelector(sel);
            return e ? (e.textContent || '').trim() : '';
        };
        if (!keys.length || !rowOf(keys[0])) { panel.hidden = true; return; }
        const head = el('p', 'pp-map-pick-h');
        const acts = el('p', 'pp-map-pick-acts');
        if (keys.length === 1) {
            const row = rowOf(keys[0]);
            head.appendChild(badge(row));
            head.appendChild(doc.createTextNode(' '));
            head.appendChild(el('b', 'pp-map-name', textOf(row, '.pp-map-name')));
            const ev = textOf(row, '.pp-map-ev');
            if (ev) head.appendChild(el('span', 'pp-map-ev', ` · ${ev}`));
            panel.appendChild(head);
            const show = act('pp-map-pick-show', panel.getAttribute('data-show') || '');
            show.setAttribute('data-pp-pick-row', keys[0]);
            acts.appendChild(show);
        } else {
            const pill = list(sec, '.pp-map-cl').filter(p => p.getAttribute('data-pp-map-place') === key)[0];
            head.appendChild(el('b', '', pill ? pill.getAttribute('data-pp-pick-h') || '' : ''));
            const ev = pill ? pill.getAttribute('data-pp-pick-ev') || '' : '';
            if (ev) head.appendChild(el('span', 'pp-map-ev', ` · ${ev}`));
            panel.appendChild(head);
            const ul = el('ul', 'pp-map-pick-list');
            keys.forEach(k => {
                const row = rowOf(k);
                if (!row) return;
                const li = el('li', '');
                const b = el('button', 'pp-map-pick-it');
                b.setAttribute('type', 'button');
                b.setAttribute('data-pp-map-place', k);
                b.appendChild(badge(row));
                b.appendChild(doc.createTextNode(textOf(row, '.pp-map-name')));
                const w = row.getAttribute('data-pp-w');
                if (w) b.appendChild(el('span', 'sp-ix-y', w));
                li.appendChild(b);
                ul.appendChild(li);
            });
            panel.appendChild(ul);
        }
        acts.appendChild(act('pp-map-pick-x', panel.getAttribute('data-clear') || ''));
        panel.appendChild(acts);
        panel.hidden = false;
    });
}

/**
 * Keep the labels of every places map in `root` fitted (§2): now, whenever a
 * map changes size (a turned phone, a resized window, a page shown), when the
 * fonts have come, and around print (the plan for print, fitted again after).
 * `fit` is `fitMapLabels` (its source in a saved file).
 */
export function wirePlacesMaps(root: ParentNode, fit: (root: ParentNode, restore?: boolean) => void): void {
    const doc = (root as Node).ownerDocument || (root as Document);
    const win = doc.defaultView as (Window & typeof globalThis & { __ppMapRO?: ResizeObserver; __ppMapPrint?: boolean }) | null;
    if (!win) return;
    fit(root);
    if (typeof win.ResizeObserver === 'function') {
        const ro: ResizeObserver = win.__ppMapRO || new win.ResizeObserver((entries: ResizeObserverEntry[]) => {
            entries.forEach(e => fit(e.target as HTMLElement));
        });
        win.__ppMapRO = ro;
        Array.prototype.slice.call(root.querySelectorAll('.pp-map')).forEach((m: HTMLElement & { __ppFit?: boolean }) => {
            if (m.__ppFit) return;
            m.__ppFit = true;
            ro.observe(m);
        });
    }
    const fonts = (doc as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts && fonts.ready) fonts.ready.then(() => fit(root), () => undefined);
    if (!win.__ppMapPrint) {
        win.__ppMapPrint = true;
        win.addEventListener('beforeprint', () => fit(doc, true));
        win.addEventListener('afterprint', () => fit(doc));
    }
}

/** The source text for a saved file: `F` fits, `P` fills the panel, `W` wires a root (the map script uses them). */
export function placesMapFitScript(): string {
    // A build that keeps function names wraps them in __name(): a no-op here.
    return `var __name=function(f){return f;};var F=${fitMapLabels.toString()};var P=${fillMapPick.toString()};var W=function(r){(${wirePlacesMaps.toString()})(r,F);};`;
}
