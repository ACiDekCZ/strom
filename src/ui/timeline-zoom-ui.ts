/**
 * The Timeline's zoom and pan (spec 128 §7, §10, §11): the group − ＋ · the
 * years · Whole axis at the end of the view's bar (on a phone a floating
 * column bottom right), Ctrl/⌘ + wheel and a touchpad's pinch around the
 * pointer (the plain wheel scrolls the rows, a hint says the modifier), a
 * drag on the empty plot, Shift + wheel or a sideways wheel moves the years,
 * two fingers spread sideways zoom, a double tap on a line zooms to the life,
 * the keys + − 0 ← →, the years said in a live region.
 *
 * A slice of the years (spec 128 §9): a drag on the years' ruler (a mouse
 * or one finger) marks the years and shows them on release (at least 10);
 * Escape during the drag drops it, a move under 6 px is a click (a pin).
 *
 * The line of time (spec 128 §8): the mouse's year over the plot, the
 * bar's note in three states (the year under the pointer, one year pinned,
 * two years), a pinned year said in the live region.
 *
 * The renderer keeps the years shown (setTimelineView, zoomTimeline,
 * panTimeline in src/renderer.ts), the pinned years and the pointer's year
 * and draws them; this module turns the gestures into those calls.
 */

import { TreeRenderer } from '../renderer.js';
import { timelineAliveAt } from '../timeline.js';
import { TIMELINE_RULER_H } from '../timeline-chart.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { fanWheelFactor, fanZoomModifier } from '../fan-zoom.js';
import { MQ_MOBILE, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import type { PersonId } from '../types.js';
import { uiModule } from './module.js';

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** One step of the buttons and the keys + / −. */
const ZOOM_STEP = 1.5;
/** ← / → move the years by this share of the span. */
const PAN_KEY_SHARE = 0.1;
/** How long the wheel's hint stays (as the fan's page mode). */
const HINT_MS = 1500;
/** A drag starts past this many px (a mouse), a finger's direction is locked past 10 px. */
const DRAG_PX_MOUSE = 6;
const DRAG_PX_TOUCH = 10;
/** Two taps on a line this close in time are a double tap (zoom to the life). */
const DOUBLE_TAP_MS = 350;

/** The years as the bar says them: whole years. */
function yearsText(v: { from: number; to: number }): string {
    return `${Math.round(v.from)}–${Math.round(v.to)}`;
}

/** The phone's layout (upright or held sideways): the floating controls instead of the bar's group. */
function phoneBar(): boolean {
    return typeof matchMedia === 'function' && (matchMedia(MQ_MOBILE).matches || matchMedia(MQ_PHONE_LANDSCAPE).matches);
}

let hintTimer: ReturnType<typeof setTimeout> | null = null;
/** The plain wheel's hint shown once per visit of the axis (else only over the years' ruler). */
let hintShownThisVisit = false;
/** A drag (a pan, a slice) just ended: the click it ends with is not a click on the axis. */
let swallowClick = false;
let lastTap: { id: string; t: number } | null = null;

export const timelineZoomMethods = uiModule({
    /** The group at the end of the view's bar (spec 128 §7): − ＋, the years and Whole axis while zoomed. */
    timelineZoomHtml(): string {
        const Z = strings.timeline.zoom;
        return `<div class="tl-zoom" role="group" aria-label="${esc(Z.group)}">`
            + `<button type="button" class="fan-zoom-btn tl-zoom-out" aria-label="${esc(Z.outAria)}" title="${esc(Z.out)}">&#xFF0D;</button>`
            + `<button type="button" class="fan-zoom-btn tl-zoom-in" aria-label="${esc(Z.inAria)}" title="${esc(Z.in)}">&#xFF0B;</button>`
            + `<span class="tl-zoom-span" hidden></span>`
            + `<button type="button" class="fan-zoom-btn tl-zoom-whole" title="${esc(Z.wholeTitle)}" hidden>${esc(Z.whole)}</button>`
            + `</div><span class="tl-live" aria-live="polite"></span>`;
    },

    /** The bar's group, the phone's floating column and the hint: wired once, the years shown now. */
    syncTimelineZoom(): void {
        const onTimeline = TreeRenderer.getViewMode() === 'timeline';
        const view = TreeRenderer.getTimelineView();
        const rows = TreeRenderer.getTimelineModel()?.rows.length ?? 0;
        const Z = strings.timeline.zoom;
        const bar = document.querySelector<HTMLElement>('#timeline-toolbar .tl-zoom');
        if (bar) {
            this.wireTimelineZoomButtons(bar);
            const span = bar.querySelector<HTMLElement>('.tl-zoom-span');
            if (span) {
                span.hidden = !view;
                const t = view ? yearsText(view) : '';
                if (span.textContent !== t) span.textContent = t;
            }
            const whole = bar.querySelector<HTMLButtonElement>('.tl-zoom-whole');
            if (whole) whole.hidden = !view;
            bar.querySelectorAll<HTMLButtonElement>('.tl-zoom-in, .tl-zoom-out').forEach(b => { b.disabled = rows === 0; });
            const out = bar.querySelector<HTMLButtonElement>('.tl-zoom-out');
            if (out && !view) out.disabled = true;
        }
        // The phone's floating column (§11): ＋ − always, Whole axis once zoomed; hidden with the detail open.
        let fz = document.querySelector<HTMLElement>('#tree-container > .tl-fzoom');
        if (!onTimeline) { if (fz) fz.hidden = true; return; }
        if (!fz || fz.dataset.lang !== getCurrentLanguage()) {
            fz?.remove();
            fz = document.createElement('div');
            fz.className = 'fan-zoom-controls tl-fzoom';
            fz.setAttribute('role', 'group');
            fz.setAttribute('aria-label', Z.group);
            fz.dataset.lang = getCurrentLanguage();
            fz.innerHTML = `<button type="button" class="fan-zoom-btn tl-zoom-whole" title="${esc(Z.wholeTitle)}" hidden>${esc(Z.whole)}</button>`
                + `<button type="button" class="fan-zoom-btn tl-zoom-in" aria-label="${esc(Z.inAria)}">&#xFF0B;</button>`
                + `<button type="button" class="fan-zoom-btn tl-zoom-out" aria-label="${esc(Z.outAria)}">&#xFF0D;</button>`;
            document.getElementById('tree-container')?.appendChild(fz);
            this.wireTimelineZoomButtons(fz);
        }
        // Hidden while the detail is open on a phone: under the sheet, and held sideways beside the panel, where the
        // narrow axis left of it has no room the column would not lay over the open row's chart (pinch and the keys stay).
        const detailOpen = !!TreeRenderer.getTimelineDetail() && phoneBar();
        fz.hidden = detailOpen || rows === 0;
        const fw = fz.querySelector<HTMLButtonElement>('.tl-zoom-whole');
        if (fw) fw.hidden = !view;
        const fo = fz.querySelector<HTMLButtonElement>('.tl-zoom-out');
        if (fo) fo.disabled = !view;
    },

    wireTimelineZoomButtons(root: HTMLElement): void {
        if (root.dataset.wired) return;
        root.dataset.wired = '1';
        root.addEventListener('click', (e) => {
            const b = (e.target as Element).closest<HTMLButtonElement>('button');
            if (!b || b.disabled) return;
            if (b.classList.contains('tl-zoom-in')) TreeRenderer.zoomTimeline(ZOOM_STEP, this.timelineZoomAnchor());
            else if (b.classList.contains('tl-zoom-out')) TreeRenderer.zoomTimeline(1 / ZOOM_STEP, this.timelineZoomAnchor());
            else if (b.classList.contains('tl-zoom-whole')) {
                const hadFocus = document.activeElement === b;
                TreeRenderer.resetTimelineView();
                // The button hides with the zoom: the keyboard goes on to ＋.
                if (hadFocus) root.querySelector<HTMLButtonElement>('.tl-zoom-in')?.focus({ preventScroll: true });
            }
        });
    },

    /**
     * The year the buttons and the keys zoom around (spec 128 §10): the
     * middle of the life of the row with the keyboard or of the open detail,
     * else the first pinned year, else the middle of the years shown.
     */
    timelineZoomAnchor(): number | undefined {
        const model = TreeRenderer.getTimelineModel();
        if (!model) return undefined;
        const active = document.activeElement as Element | null;
        const rowId = active?.closest?.('#timeline-container .timeline-bar[data-person-id]')?.getAttribute('data-person-id')
            ?? TreeRenderer.getTimelineDetail()?.personId ?? null;
        const row = rowId ? model.rows.find(r => r.personId === rowId) : undefined;
        const view = TreeRenderer.getTimelineView();
        const mid = row && !row.noBirth ? (row.startYear + row.endYear) / 2 : undefined;
        if (mid !== undefined && (!view || (mid >= view.from && mid <= view.to))) return mid;
        return undefined;
    },

    /** The years said in the bar's live region ("Axis 1840–1905"; the whole axis by its name). */
    announceTimelineView(): void {
        const live = document.querySelector<HTMLElement>('#timeline-toolbar .tl-live');
        if (!live) return;
        const v = TreeRenderer.getTimelineView();
        live.textContent = v ? strings.timeline.zoom.announce(Math.round(v.from), Math.round(v.to)) : strings.timeline.zoom.whole;
    },

    /** A year pinned, said: "Year 1866, 7 people alive". */
    announceTimelinePin(year: number): void {
        const live = document.querySelector<HTMLElement>('#timeline-toolbar .tl-live');
        const rows = TreeRenderer.getTimelineModel()?.rows ?? [];
        if (live) live.textContent = strings.timeline.time.pinAnnounce(year, timelineAliveAt(rows, year));
    },

    /**
     * The bar's note (spec 128 §8): with the pointer's year "In 1866, 7 of 14
     * people alive", with one pinned year "1866 · 7 of 14 people alive", with
     * two "1866 → 1880 · 14 years"; else how many people the axis shows. The
     * pointer's text is not read out (the note is quiet while it follows the
     * mouse); a pin is said in the live region.
     */
    syncTimelineTimeNote(): void {
        const note = document.querySelector<HTMLElement>('#timeline-toolbar .tl-toolbar-note');
        if (!note) return;
        const T = strings.timeline.time;
        const rows = TreeRenderer.getTimelineModel()?.rows ?? [];
        const cursor = TreeRenderer.getViewMode() === 'timeline' ? TreeRenderer.getTimelineCursor() : null;
        const pins = [...TreeRenderer.getTimelinePins()].sort((a, b) => a - b);
        let text = note.dataset.base ?? '';
        if (rows.length && cursor !== null) text = T.aliveAt(cursor, timelineAliveAt(rows, cursor), rows.length);
        else if (rows.length && pins.length === 1) text = T.pinned(pins[0], timelineAliveAt(rows, pins[0]), rows.length);
        else if (rows.length && pins.length === 2) text = T.span(pins[0], pins[1]);
        note.setAttribute('aria-live', cursor !== null ? 'off' : 'polite');
        note.classList.toggle('is-time', text !== note.dataset.base);
        if (note.textContent !== text) note.textContent = text;
        note.title = text;
    },

    /** The wheel's hint: "Zoom: ⌘ + wheel" for 1.5 s (as the fan's page mode). */
    showTimelineZoomHint(): void {
        let el = document.querySelector<HTMLElement>('#tree-container > .tl-zoom-hint');
        if (!el) {
            el = document.createElement('div');
            el.className = 'tl-zoom-hint';
            el.setAttribute('aria-live', 'polite');
            document.getElementById('tree-container')?.appendChild(el);
        }
        el.textContent = strings.timeline.zoom.hint(fanZoomModifier());
        el.hidden = false;
        if (hintTimer) clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { hintTimer = null; if (el) el.hidden = true; }, HINT_MS);
    },

    /** The axis was left or opened anew: the plain wheel's hint may show once again. */
    resetTimelineZoomVisit(): void {
        hintShownThisVisit = false;
        const el = document.querySelector<HTMLElement>('#tree-container > .tl-zoom-hint');
        if (el) el.hidden = true;
    },

    /** A click that ends a drag on the axis is swallowed (the renderer's delegate never sees it). */
    timelineClickSwallowed(): boolean {
        if (!swallowClick) return false;
        swallowClick = false;
        return true;
    },

    /**
     * The gestures on the Timeline's container (wired once): the wheel, a
     * mouse's drag on the empty plot, a finger's sideways move, two fingers'
     * spread, a double tap on a line.
     */
    wireTimelineZoom(container: HTMLElement): void {
        if (container.dataset.zoomWired) return;
        container.dataset.zoomWired = '1';

        // ── The wheel ──
        container.addEventListener('wheel', (e) => {
            if (TreeRenderer.getViewMode() !== 'timeline') return;
            const plot = TreeRenderer.getTimelinePlot();
            if (!plot) return;
            if (e.ctrlKey || e.metaKey) {
                // Ctrl/⌘ + wheel, a touchpad's pinch (ctrlKey): around the year under the pointer.
                e.preventDefault();
                const anchor = TreeRenderer.timelineYearAt(e.clientX) ?? undefined;
                TreeRenderer.zoomTimeline(fanWheelFactor(e.deltaY, e.ctrlKey, e.deltaMode, container.clientHeight), anchor, { gesture: true });
                return;
            }
            const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
            const view = TreeRenderer.getTimelineView();
            if (sideways) {
                if (!view) return;
                e.preventDefault();
                const px = e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
                const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? plot.width : 1;
                TreeRenderer.panTimeline(px * unit * (view.to - view.from) / plot.width, { gesture: true });
                return;
            }
            // The plain wheel scrolls the rows; over the years' ruler (or once a visit) the modifier is said.
            const onRuler = e.clientY < plot.rowsTop && e.clientY >= plot.svgTop && e.clientX >= plot.left;
            if (onRuler || !hintShownThisVisit) {
                hintShownThisVisit = true;
                this.showTimelineZoomHint();
            }
        }, { passive: false });

        // ── The line of time under the mouse (spec 128 §8) ──
        container.addEventListener('pointermove', (e) => {
            if (e.pointerType !== 'mouse' || TreeRenderer.getViewMode() !== 'timeline') return;
            if (container.classList.contains('is-panning') || e.buttons) { TreeRenderer.setTimelineCursor(null); return; }
            const t = e.target as Element;
            const plot = TreeRenderer.getTimelinePlot();
            const onAxis = !!plot && !!t.closest?.('.tl-body') && !t.closest('.tl-chart, .tl-hist-row, .tl-pin-tag, .tl-pin-off')
                && e.clientY >= plot.svgTop;
            TreeRenderer.setTimelineCursor(onAxis ? TreeRenderer.timelineYearAt(e.clientX) : null);
        });
        container.addEventListener('pointerleave', () => TreeRenderer.setTimelineCursor(null));

        // ── A drag, a finger, two fingers ──
        const pts = new Map<number, { x: number; y: number; type: string }>();
        // On the ruler a drag marks a slice (§9), on the plot it moves the years (§7); 'cancelled': Escape dropped the slice.
        let drag: {
            id: number; type: string; x0: number; y0: number; lx: number; mode: 'pending' | 'pan' | 'slice' | 'cancelled';
            ruler: boolean; plot: { left: number; width: number };
            v0: { from: number; to: number }; ypp: number; shown: number; timer: ReturnType<typeof setTimeout> | null;
        } | null = null;
        let pinch: { d0: number; v0: { from: number; to: number }; anchor: number; left: number; width: number } | null = null;

        const panEls = (): SVGGElement[] => [...container.querySelectorAll<SVGGElement>('.tl-body .tl-pan')];
        const shiftDrawn = (px: number): void => {
            for (const g of panEls()) {
                if (Math.abs(px) < 0.01) g.removeAttribute('transform');
                else g.setAttribute('transform', `translate(${px.toFixed(1)} 0)`);
            }
        };
        // The years a drag of `dx` px asks for, kept inside the axis; and how far that moves the drawing.
        const panTarget = (dx: number): { from: number; to: number; px: number } | null => {
            const axis = TreeRenderer.getTimelineAxis();
            if (!drag || !axis) return null;
            const span = drag.v0.to - drag.v0.from;
            let from = drag.v0.from - dx * drag.ypp;
            from = Math.min(Math.max(from, axis.from), axis.to - span);
            return { from, to: from + span, px: (drag.v0.from - from) / drag.ypp };
        };
        const commitPan = (): void => {
            if (!drag || drag.mode !== 'pan') return;
            const t = panTarget(drag.lx - drag.x0);
            if (!t) return;
            TreeRenderer.setTimelineView({ from: t.from, to: t.to }, { announce: false });
            drag.shown = t.px;
            // The drawing is new (no shift); a further move shifts it from here.
            shiftDrawn(0);
        };
        // The year at a client x on the ruler, kept on the plot (the years as the drag started).
        const sliceYear = (x: number): number => {
            if (!drag) return 0;
            const f = Math.max(0, Math.min(1, (x - drag.plot.left) / drag.plot.width));
            return drag.v0.from + f * (drag.v0.to - drag.v0.from);
        };
        const swallowNextClick = (): void => {
            swallowClick = true;
            setTimeout(() => { swallowClick = false; }, 0);
        };
        const endDrag = (commit: boolean): void => {
            if (!drag) return;
            if (drag.timer) clearTimeout(drag.timer);
            const was = drag.mode;
            if (was === 'slice' || was === 'cancelled') {
                const slice = TreeRenderer.getTimelineDrag();
                TreeRenderer.setTimelineDrag(null);
                container.classList.remove('is-slicing');
                swallowNextClick();
                // Whole years, at least 10 (setTimelineView widens a shorter slice around its middle).
                if (commit && was === 'slice' && slice) TreeRenderer.setTimelineView({ from: slice.from, to: slice.to });
                drag = null;
                return;
            }
            if (was === 'pan') {
                if (commit) commitPan();
                container.classList.remove('is-panning');
                swallowNextClick();
                this.announceTimelineView();
            }
            drag = null;
        };

        container.addEventListener('pointerdown', (e) => {
            if (TreeRenderer.getViewMode() !== 'timeline') return;
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            const t = e.target as Element;
            if (!t.closest('.tl-body') || t.closest('.tl-hist, .tl-hist-btn, .tl-hist-clear, .tl-chart, button, a, .tl-pin-tag, .tl-pin-off')) return;
            const plot = TreeRenderer.getTimelinePlot();
            if (!plot) return;
            pts.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
            // Two fingers (§11): spread sideways zooms around the years between them.
            if (pts.size === 2 && e.pointerType === 'touch') {
                endDrag(false);
                const [a, b] = [...pts.values()];
                const v = TreeRenderer.getTimelineView() ?? TreeRenderer.getTimelineAxis();
                if (!v) return;
                const midX = (a.x + b.x) / 2;
                pinch = {
                    d0: Math.max(24, Math.abs(a.x - b.x)), v0: v, left: plot.left, width: plot.width,
                    anchor: v.from + ((midX - plot.left) / plot.width) * (v.to - v.from),
                };
                return;
            }
            if (pts.size > 1) return;
            // A mouse drags only on the empty plot (not on a line, not on the names); a finger anywhere on the plot.
            if (e.clientX < plot.left) return;
            if (e.pointerType === 'mouse' && t.closest('.tl-bar-hit, .tl-bar-rect, .tl-dot, .tl-arrow, .tl-loc, .tl-name')) return;
            const v = TreeRenderer.getTimelineView() ?? TreeRenderer.getTimelineAxis();
            if (!v) return;
            // The years' ruler (spec 128 §9): a drag there marks a slice, also on a whole axis.
            const ruler = e.clientY >= plot.svgTop && e.clientY < plot.svgTop + TIMELINE_RULER_H && e.clientX <= plot.left + plot.width;
            drag = {
                id: e.pointerId, type: e.pointerType, x0: e.clientX, y0: e.clientY, lx: e.clientX, mode: 'pending',
                ruler, plot: { left: plot.left, width: plot.width },
                v0: v, ypp: (v.to - v.from) / plot.width, shown: 0, timer: null,
            };
        });

        container.addEventListener('pointermove', (e) => {
            const p = pts.get(e.pointerId);
            if (!p) return;
            p.x = e.clientX;
            p.y = e.clientY;
            if (pinch && pts.size >= 2) {
                const [a, b] = [...pts.values()];
                const f = Math.max(24, Math.abs(a.x - b.x)) / pinch.d0;
                const axis = TreeRenderer.getTimelineAxis();
                if (!axis) return;
                const full = axis.to - axis.from;
                const span = Math.min(full, Math.max(Math.min(10, full), (pinch.v0.to - pinch.v0.from) / f));
                // The year that was between the fingers stays between them.
                const fm = ((a.x + b.x) / 2 - pinch.left) / pinch.width;
                const from = pinch.anchor - fm * span;
                TreeRenderer.setTimelineView({ from, to: from + span }, { gesture: true });
                return;
            }
            if (!drag || drag.id !== e.pointerId) return;
            drag.lx = e.clientX;
            const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
            if (drag.mode === 'cancelled') return;
            if (drag.mode === 'slice') {
                e.preventDefault();
                TreeRenderer.setTimelineDrag({ from: sliceYear(drag.x0), to: sliceYear(e.clientX) });
                return;
            }
            if (drag.mode === 'pending') {
                const limit = drag.type === 'mouse' ? DRAG_PX_MOUSE : DRAG_PX_TOUCH;
                if (Math.abs(dx) < limit && Math.abs(dy) < limit) return;
                if (drag.ruler) {
                    // Along the ruler a slice; a finger moving up or down scrolls the rows.
                    if (drag.type !== 'mouse' && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
                    drag.mode = 'slice';
                    container.classList.add('is-slicing');
                    try { container.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
                    e.preventDefault();
                    TreeRenderer.setTimelineCursor(null);
                    TreeRenderer.setTimelineDrag({ from: sliceYear(drag.x0), to: sliceYear(e.clientX) });
                    return;
                }
                // Sideways on a zoomed axis moves the years; else the rows scroll (a finger) or nothing (a mouse).
                if (!TreeRenderer.getTimelineView() || Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }
                drag.mode = 'pan';
                container.classList.add('is-panning');
                try { container.setPointerCapture(e.pointerId); } catch { /* the pointer is gone */ }
            }
            e.preventDefault();
            const t = panTarget(dx);
            if (!t) return;
            shiftDrawn(t.px - drag.shown);
            // The whole drawn anew 120 ms after the last move (the labels, the rows coming into the years).
            if (drag.timer) clearTimeout(drag.timer);
            drag.timer = setTimeout(() => { if (drag) { drag.timer = null; commitPan(); } }, 120);
        });

        const up = (e: PointerEvent): void => {
            const had = pts.get(e.pointerId);
            pts.delete(e.pointerId);
            if (pinch) {
                if (pts.size < 2) pinch = null;
                return;
            }
            if (drag && drag.id === e.pointerId) {
                const wasPan = drag.mode !== 'pending';
                endDrag(e.type === 'pointerup');
                if (wasPan) return;
            }
            // A double tap on a line (§11): zoom to that life.
            if (e.type === 'pointerup' && had?.type === 'touch') {
                const id = (e.target as Element).closest?.('.timeline-bar[data-person-id]')?.getAttribute('data-person-id');
                const onLine = !!(e.target as Element).closest?.('.tl-bar-hit, .tl-bar-rect, .tl-dot, .tl-name');
                const now = performance.now();
                if (id && onLine && lastTap && lastTap.id === id && now - lastTap.t < DOUBLE_TAP_MS) {
                    lastTap = null;
                    TreeRenderer.zoomTimelineToLife(id as PersonId);
                } else {
                    lastTap = id && onLine ? { id, t: now } : null;
                }
            }
        };
        container.addEventListener('pointerup', up);
        container.addEventListener('pointercancel', up);
        // Escape during a slice's drag drops it (nothing else on the axis hears that Escape); the release is no click.
        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || drag?.mode !== 'slice') return;
            e.preventDefault();
            e.stopImmediatePropagation();
            drag.mode = 'cancelled';
            container.classList.remove('is-slicing');
            TreeRenderer.setTimelineDrag(null);
        }, true);
    },

    /**
     * The keys of the axis (spec 128 §10), from the app's shortcuts while the
     * Timeline shows: + / − zoom around the row with the keyboard (or the
     * pinned year), 0 the whole axis, ← / → move the years by a tenth.
     * Returns whether the key was the axis'.
     */
    timelineZoomKey(e: KeyboardEvent): boolean {
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        if (TreeRenderer.getViewMode() !== 'timeline' || !TreeRenderer.getTimelineModel()?.rows.length) return false;
        const t = e.target as Element | null;
        if (t?.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"], [role="radiogroup"], .bottom-sheet, .tl-pop')) return false;
        // The larger detail over the axis (spec 128 §4): ← goes back to it, the zoom's keys wait.
        if (TreeRenderer.getTimelineDetail()?.big) {
            if (e.key === 'ArrowLeft') { this.closeTimelineBigDetail(); return true; }
            return e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_' || e.key === '0';
        }
        switch (e.key) {
            case '+': case '=': TreeRenderer.zoomTimeline(ZOOM_STEP, this.timelineZoomAnchor()); return true;
            case '-': case '_': TreeRenderer.zoomTimeline(1 / ZOOM_STEP, this.timelineZoomAnchor()); return true;
            case '0': TreeRenderer.resetTimelineView(); return true;
            case 'ArrowLeft': case 'ArrowRight': {
                // Not where the arrows have their own work (the bar's switch, the panel).
                if (t?.closest?.('#timeline-toolbar, aside.tld, .tld-sheet')) return false;
                const v = TreeRenderer.getTimelineView();
                if (!v) return false;
                TreeRenderer.panTimeline((e.key === 'ArrowLeft' ? -1 : 1) * PAN_KEY_SHARE * (v.to - v.from));
                return true;
            }
        }
        return false;
    },
});
