/**
 * A photo of the agent's proposal with its frames (199 §4, §6): the preview of a row, the head beside a name, and the
 * photo enlarged in place of the list, where a single frame is looked at and taken off or put back. Draws and says
 * what was asked for; what is taken off is the proposal window's (material-sort-ui.ts), nothing is written here.
 */

import { ROW_FRAMES_MAX, type SortDropped, type SortRow } from '../material-sort.js';
import type { SortRegion } from '../materials.js';
import { ZOOM_STEP, clampView, fitView, isFitted, panBy, zoomAt, zoomPercent, type ZoomBox, type ZoomView } from '../image-zoom.js';
import { setImageSource } from '../image-src.js';
import { strings } from '../strings.js';
import { iconSvg } from '../icons.js';
import type { SortWords } from './sort-words.js';

/** The frames are enlarged up to this many times the fitted photo (§6: 400 %). */
const ZOOM_MAX = 4;
/** Above this zoom a finger's frame takes at least FINGER_PX: below it the frames of a big group would cover each other. */
const FINGER_ZOOM = 200;
const FINGER_PX = 44;
/** A press that moved this far drags the photo and picks no frame. */
const DRAG_PX = 5;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
}

function btn(cls: string, text: string, run: () => void): HTMLButtonElement {
    const b = h('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
}

export const regionOff = (d: SortDropped | undefined, id: string): boolean => d?.regions === 'all' || !!d?.regions?.has(id);

/** The picture of a preview once it is there (the preview itself may still be waited for). */
function whenPicture(preview: HTMLElement, run: (img: HTMLImageElement) => void): void {
    const go = (img: HTMLImageElement) => {
        if (img.naturalWidth) run(img);
        else img.addEventListener('load', () => run(img), { once: true });
    };
    const img = preview.querySelector('img');
    if (img) { go(img); return; }
    const wait = new MutationObserver(() => {
        const got = preview.querySelector('img');
        if (!got) return;
        wait.disconnect();
        go(got);
    });
    wait.observe(preview, { childList: true });
}

/** A frame by its shape: corners = sure, dashed = unsure (as in the photo viewer); placed in % of the photo. */
function frameShape(el: HTMLElement, r: SortRegion): HTMLElement {
    const unsure = r.confidence === 'low';
    el.classList.add('pr-frame', unsure ? 'is-unsure' : 'is-prop');
    el.dataset.region = r.id;
    el.style.left = `${r.x * 100}%`;
    el.style.top = `${r.y * 100}%`;
    el.style.width = `${r.w * 100}%`;
    el.style.height = `${r.h * 100}%`;
    if (!unsure) for (const c of ['tl', 'tr', 'bl', 'br']) el.appendChild(h('span', `pr-c ${c}`));
    return el;
}

const headsOf = (row: SortRow): number => (row.regions ?? []).filter(r => r.kind !== 'house').length;
export const sortRowBig = (row: SortRow): boolean => headsOf(row) > ROW_FRAMES_MAX;

/** A row's photo with its frames; a click enlarges it in place (`open` null: not a photo, or a row decided already). */
export function sortPhotoThumb(row: SortRow, preview: HTMLElement, s: SortWords, title: string, dropped: SortDropped | undefined, open: (() => void) | null): HTMLElement {
    const el = open ? btn('msp-pthumb', '', open) : h('span', 'msp-pthumb is-still');
    if (open) { el.setAttribute('aria-label', s.zoomIn(title)); el.dataset.part = 'photo'; }
    const box = h('span', 'msp-pbox');
    box.appendChild(preview);
    el.appendChild(box);
    const shown = (row.regions ?? []).filter(r => !regionOff(dropped, r.id));
    whenPicture(preview, img => {
        const ratio = img.naturalWidth / img.naturalHeight;
        box.style.aspectRatio = String(ratio);
        box.classList.toggle('is-tall', ratio < 4 / 3);
        if (sortRowBig(row) || box.querySelector('.pr-frame')) return;
        for (const r of shown) box.appendChild(frameShape(h('span'), r));
    });
    if (sortRowBig(row) && shown.length) el.appendChild(h('span', 'msp-pcount', s.bigCount(headsOf(row))));
    return el;
}

/** The head of a frame beside its name: cut out of the row's preview. */
export function sortHeadThumb(preview: HTMLElement, r: SortRegion): HTMLElement {
    const el = h('span', 'msp-chip-thumb is-head');
    el.setAttribute('aria-hidden', 'true');
    el.hidden = true;
    whenPicture(preview, img => {
        // A square around the frame, in the picture's px.
        const [W, H] = [img.naturalWidth, img.naturalHeight];
        const side = Math.min(Math.max(r.w * W, r.h * H) * 1.15, W, H);
        const x = Math.min(Math.max(0, (r.x + r.w / 2) * W - side / 2), W - side);
        const y = Math.min(Math.max(0, (r.y + r.h / 2) * H - side / 2), H - side);
        const cut = h('img');
        cut.alt = '';
        cut.src = img.currentSrc || img.src;
        Object.assign(cut.style, { width: `${(W / side) * 100}%`, height: `${(H / side) * 100}%`, left: `${(-x / side) * 100}%`, top: `${(-y / side) * 100}%` });
        el.replaceChildren(cut);
        el.hidden = false;
    });
    return el;
}

export interface SortZoomHost {
    s: SortWords;
    /** The rows ‹ › goes through. */
    rows(): SortRow[];
    title(row: SortRow): string;
    /** The whole photo (null: the preview only). */
    src(row: SortRow): string | null;
    preview(row: SortRow): HTMLElement;
    dropped(id: string): SortDropped | undefined;
    /** One frame taken off or put back; the window draws anew. */
    toggle(row: SortRow, region: string): void;
    /** The name of who or which house a frame is proposed as; `sure`: written with the acceptance. */
    who(row: SortRow, r: SortRegion): { name: string; sure: boolean } | null;
    /** What stands under the photo: chips, the frames' summary, the row's buttons. */
    under(row: SortRow): HTMLElement[];
    go(id: string): void;
    back(): void;
}

export interface SortZoom {
    el: HTMLElement;
    /** The row drawn (again); another row starts fitted. */
    show(row: SortRow): void;
    /** Esc: closes the frame's bubble first; false: nothing was open here. */
    escape(): boolean;
    focus(): void;
    end(): void;
}

export function sortZoom(host: SortZoomHost): SortZoom {
    const { s } = host;
    let row: SortRow | null = null;
    let view: ZoomView = { scale: 1, x: 0, y: 0 };
    /** The photo's sides, its longer one 4000: only their ratio matters, a small preview is enlarged as well. */
    let size = { nw: 0, nh: 0 };
    let onlyUnsure = false;
    let picked: string | null = null;

    const el = h('div', 'msp-zoom');
    el.setAttribute('role', 'group');
    const bar = h('div', 'msp-zoom-bar');
    const step = (by: number) => {
        const all = host.rows();
        const at = all.findIndex(x => x.id === row?.id);
        const to = all[at + by];
        if (to) host.go(to.id);
    };
    const prev = btn('mdlg-btn msp-zoom-step', '‹', () => step(-1));
    const next = btn('mdlg-btn msp-zoom-step', '›', () => step(1));
    prev.setAttribute('aria-label', s.zoomPrev);
    next.setAttribute('aria-label', s.zoomNext);
    const where = h('span', 'msp-zoom-where');
    where.setAttribute('role', 'status');
    const only = btn('mw-chip sel-opt msp-zoom-only', s.onlyUnsure, () => { onlyUnsure = !onlyUnsure; closeBubble(); drawFrames(); });
    const zoomBox = h('span', 'msp-zoom-scale');
    const less = btn('mdlg-btn', '−', () => scale(1 / ZOOM_STEP));
    less.setAttribute('aria-label', s.zoomLess);
    const percent = h('span', 'msp-zoom-percent');
    const bigger = btn('mdlg-btn', '+', () => scale(ZOOM_STEP));
    bigger.setAttribute('aria-label', s.zoomMore);
    zoomBox.append(less, percent, bigger);
    const back = btn('link-button msp-zoom-back', s.zoomBack, () => host.back());
    const esc = h('kbd', 'kbd msp-zoom-esc', 'Esc');
    esc.setAttribute('aria-hidden', 'true');
    bar.append(prev, next, where, only, zoomBox, back, esc);

    const scene = h('div', 'msp-zoom-scene');
    const stage = h('div', 'msp-zoom-stage');
    const img = h('img', 'msp-zoom-img');
    img.alt = '';
    img.draggable = false;
    const frames = h('div', 'msp-zoom-frames');
    stage.append(img, frames);
    scene.appendChild(stage);
    const under = h('div', 'msp-zoom-under');
    el.append(bar, scene, under);

    const box = (): ZoomBox => ({ ...size, vw: scene.clientWidth, vh: scene.clientHeight });
    /** The scale the names were thinned out at; null: the frames were drawn anew. */
    let labelsAt: number | null = null;
    /** Names of heads close together do not cover one another: the later one waits for the pointer, the focus or a closer look. */
    const thinLabels = () => {
        const shown: DOMRect[] = [];
        const all = [...el.querySelectorAll<HTMLElement>('.msp-zoom-frames .pr-label')].map(l => ({ l, r: l.getBoundingClientRect() }));
        for (const { l, r } of all) {
            const covered = shown.some(o => r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom);
            l.classList.toggle('is-covered', covered);
            if (!covered) shown.push(r);
        }
    };
    const place = () => {
        const b = box();
        if (!b.nw || !b.vw) return;
        Object.assign(stage.style, { left: `${view.x}px`, top: `${view.y}px`, width: `${b.nw * view.scale}px`, height: `${b.nh * view.scale}px` });
        const now = zoomPercent(view, b);
        percent.textContent = `${now} %`;
        if (now !== labelsAt) { labelsAt = now; thinLabels(); }
        less.disabled = isFitted(view, b);
        bigger.disabled = now >= ZOOM_MAX * 100;
        scene.classList.toggle('is-zoomed', !isFitted(view, b));
        // A finger needs FINGER_PX: what the frame lacks is added around it (CSS, coarse pointer only).
        const finger = now >= FINGER_ZOOM || !row || !sortRowBig(row);
        for (const f of frames.querySelectorAll<HTMLElement>('.pr-frame')) {
            const r = row?.regions?.find(x => x.id === f.dataset.region);
            if (!r) continue;
            const lack = (part: number) => (finger ? Math.max(0, (FINGER_PX - part) / 2) : 0);
            f.style.setProperty('--finger-x', `${-lack(r.w * b.nw * view.scale)}px`);
            f.style.setProperty('--finger-y', `${-lack(r.h * b.nh * view.scale)}px`);
        }
        placeBubble();
    };
    const scale = (factor: number, px = scene.clientWidth / 2, py = scene.clientHeight / 2) => {
        const b = box();
        if (!b.nw) return;
        const max = (fitView(b).scale * ZOOM_MAX) / view.scale;
        view = zoomAt(view, Math.min(factor, max), px, py, b);
        place();
    };
    const fit = () => { view = fitView(box()); place(); };
    const sized = new ResizeObserver(() => {
        const b = box();
        if (!b.nw || !b.vw) return;
        // Fitted stays fitted when the window changes its size.
        if (stage.dataset.fit !== `${b.vw}x${b.vh}`) {
            stage.dataset.fit = `${b.vw}x${b.vh}`;
            view = scene.classList.contains('is-zoomed') ? clampView(view, b) : fitView(b);
            place();
        }
    });
    sized.observe(scene);
    img.addEventListener('load', () => {
        const k = 4000 / Math.max(img.naturalWidth, img.naturalHeight, 1);
        const was = size.nw / (size.nh || 1);
        size = { nw: img.naturalWidth * k, nh: img.naturalHeight * k };
        // The whole photo coming after its preview keeps the place looked at.
        if (Math.abs(was - size.nw / (size.nh || 1)) < 0.02) place(); else fit();
    });

    // ---- one frame -------------------------------------------------------
    let bubble: HTMLElement | null = null;
    const kindOf = (r: SortRegion) => (row?.regions ?? []).filter(x => (x.kind === 'house') === (r.kind === 'house'));
    const whereOf = (r: SortRegion) => { const all = kindOf(r); return s.regionWhere(all.indexOf(r) + 1, all.length, r.kind === 'house'); };
    const saidOf = (r: SortRegion): { is: string[]; after: string; gone: boolean } => {
        const gone = regionOff(host.dropped(row!.id), r.id);
        const who = host.who(row!, r);
        const unsure = r.confidence === 'low';
        const name = who?.sure ? who.name : undefined;
        return { gone, is: s.regionIs({ house: r.kind === 'house', name, maybe: who && !who.sure ? who.name : undefined, unsure, gone }), after: s.regionAfter({ name, unsure, gone }) };
    };
    const frameOf = (id: string | null) => id === null ? null : frames.querySelector<HTMLElement>(`button[data-region="${CSS.escape(id)}"]`);
    function closeBubble(refocus = false): boolean {
        if (!bubble) return false;
        bubble.remove();
        bubble = null;
        const f = frameOf(picked);
        f?.classList.remove('is-hot');
        f?.setAttribute('aria-expanded', 'false');
        picked = null;
        if (refocus) f?.focus();
        return true;
    }
    function placeBubble(): void {
        const f = frameOf(picked);
        if (!bubble || !f) return;
        const [a, sc] = [f.getBoundingClientRect(), scene.getBoundingClientRect()];
        const [w, hh] = [bubble.offsetWidth, bubble.offsetHeight];
        const left = Math.min(Math.max(8, a.left - sc.left + a.width / 2 - w / 2), Math.max(8, sc.width - w - 8));
        const below = a.bottom - sc.top + 8;
        const top = below + hh <= sc.height - 4 ? below : a.top - sc.top - hh - 8;
        bubble.style.left = `${left}px`;
        bubble.style.top = `${Math.max(4, Math.min(top, sc.height - hh - 4))}px`;
    }
    function openBubble(r: SortRegion): void {
        closeBubble();
        picked = r.id;
        const f = frameOf(r.id);
        f?.classList.add('is-hot');
        f?.setAttribute('aria-expanded', 'true');
        const { is, after, gone } = saidOf(r);
        bubble = h('div', 'mdlg mdlg--bubble msp-bubble');
        bubble.setAttribute('role', 'group');
        bubble.setAttribute('aria-label', whereOf(r));
        const text = is.join(' · ');
        const acts = h('div', 'msp-bubble-acts');
        const turn = btn('mdlg-btn msp-region-toggle', gone ? s.regionBack : s.regionRemove, () => {
            closeBubble();
            host.toggle(row!, r.id);
            frameOf(r.id)?.focus();
        });
        acts.appendChild(turn);
        if (!gone) acts.appendChild(btn('mdlg-btn msp-region-keep', s.regionKeep, () => closeBubble(true)));
        bubble.append(h('b', 'msp-bubble-title', whereOf(r)), h('p', 'msp-bubble-text', `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}. ${after}`), acts);
        scene.appendChild(bubble);
        placeBubble();
        turn.focus({ preventScroll: true });
    }

    function drawFrames(): void {
        const had = document.activeElement instanceof HTMLElement && frames.contains(document.activeElement) ? document.activeElement.dataset.region : undefined;
        const all = row?.regions ?? [];
        const some = all.some(r => r.confidence === 'low');
        only.hidden = !some;
        if (!some) onlyUnsure = false;
        only.setAttribute('aria-pressed', String(onlyUnsure));
        frames.replaceChildren(...all.map(r => {
            const f = btn('', '', () => { if (picked === r.id) closeBubble(true); else openBubble(r); });
            frameShape(f, r);
            const { is, gone } = saidOf(r);
            f.classList.toggle('is-gone', gone);
            const dim = onlyUnsure && r.confidence !== 'low';
            f.classList.toggle('is-dim', dim);
            if (dim) f.tabIndex = -1;
            f.setAttribute('aria-label', [whereOf(r), ...is].join(', '));
            f.setAttribute('aria-expanded', 'false');
            // A finger's reach around a small frame.
            f.appendChild(h('span', 'msp-finger'));
            const who = host.who(row!, r);
            if (who?.sure && !gone && !onlyUnsure) {
                const label = h('span', 'pr-label is-short');
                label.setAttribute('aria-hidden', 'true');
                const ai = h('span', 'research-ai-badge', strings.research.aiBadge);
                if (r.kind === 'house') { const ic = h('span', 'pr-ic'); ic.innerHTML = iconSvg('home', { size: 13 }); label.append(ai, ic); } else label.append(ai);
                label.appendChild(h('span', '', who.name));
                f.appendChild(label);
            }
            return f;
        }));
        labelsAt = null;
        if (had) frameOf(had)?.focus({ preventScroll: true });
        place();
    }

    // ---- moving the photo ------------------------------------------------
    const at = (e: { clientX: number; clientY: number }) => { const r = scene.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const pointers = new Map<number, { x: number; y: number }>();
    let moved = 0;
    scene.addEventListener('wheel', e => { e.preventDefault(); const p = at(e); scale(Math.exp(-e.deltaY * 0.0022), p.x, p.y); }, { passive: false });
    scene.addEventListener('pointerdown', e => {
        if (bubble?.contains(e.target as Node)) return;
        if (!pointers.size) moved = 0;
        pointers.set(e.pointerId, at(e));
    });
    scene.addEventListener('pointermove', e => {
        const was = pointers.get(e.pointerId);
        if (!was) return;
        const now = at(e);
        const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
        moved += Math.hypot(now.x - was.x, now.y - was.y);
        if (moved > DRAG_PX && !scene.hasPointerCapture(e.pointerId)) scene.setPointerCapture(e.pointerId);
        if (other) {
            const d = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
            scale(d(now) / d(was), (now.x + other.x) / 2, (now.y + other.y) / 2);
        } else if (moved > DRAG_PX) { view = panBy(view, now.x - was.x, now.y - was.y, box()); place(); }
        pointers.set(e.pointerId, now);
    });
    for (const type of ['pointerup', 'pointercancel'] as const) scene.addEventListener(type, e => { pointers.delete(e.pointerId); });
    // A drag that ends on a frame picks nothing; a click beside the frames closes the bubble.
    scene.addEventListener('click', e => {
        if (moved > DRAG_PX && !bubble?.contains(e.target as Node)) { e.stopPropagation(); e.preventDefault(); moved = 0; return; }
        if (!(e.target as HTMLElement).closest('.pr-frame, .msp-bubble')) closeBubble();
    }, true);

    el.addEventListener('keydown', e => {
        if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('.msp-bubble')) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            const by = e.key === 'ArrowLeft' ? -1 : 1;
            if (!onlyUnsure) { step(by); return; }
            // Only the unsure frames are gone through.
            const list = [...frames.querySelectorAll<HTMLElement>('.pr-frame:not(.is-dim)')];
            const i = list.indexOf(document.activeElement as HTMLElement);
            list[i < 0 ? (by > 0 ? 0 : list.length - 1) : (i + by + list.length) % list.length]?.focus({ preventScroll: true });
        } else if (e.key === '+' || e.key === '=') { e.preventDefault(); scale(ZOOM_STEP); }
        else if (e.key === '-') { e.preventDefault(); scale(1 / ZOOM_STEP); }
        else if (e.key === '0') { e.preventDefault(); fit(); }
    });
    // A frame focused outside the enlarged part is moved into sight.
    frames.addEventListener('focusin', e => {
        scene.scrollTo(0, 0);
        const f = (e.target as HTMLElement).closest<HTMLElement>('.pr-frame');
        if (!f || !scene.classList.contains('is-zoomed')) return;
        const [a, sc] = [f.getBoundingClientRect(), scene.getBoundingClientRect()];
        const over = (lo: number, hi: number, from: number, to: number) => (lo < from ? from - lo + 12 : hi > to ? to - hi - 12 : 0);
        const [dx, dy] = [over(a.left, a.right, sc.left, sc.right), over(a.top, a.bottom, sc.top, sc.bottom)];
        if (dx || dy) { view = panBy(view, dx, dy, box()); place(); }
    });

    return {
        el,
        show(now) {
            const other = row?.id !== now.id;
            row = now;
            if (other) {
                closeBubble();
                size = { nw: 0, nh: 0 };
                delete stage.dataset.fit;
                scene.classList.remove('is-zoomed');
                img.removeAttribute('src');
                // The preview at once, the whole photo over it when it comes; it does not come: the preview stays.
                const src = host.src(now);
                whenPicture(host.preview(now), small => {
                    if (row?.id !== now.id || img.getAttribute('src')) return;
                    img.src = small.currentSrc || small.src;
                });
                // A copy the tree keeps is there at once.
                if (src && !/^https?:/.test(src)) setImageSource(img, src);
                else if (src) {
                    const whole = new Image();
                    whole.onload = () => { if (row?.id === now.id) img.src = whole.src; };
                    whole.src = src;
                }
            }
            const all = host.rows();
            const i = all.findIndex(x => x.id === now.id);
            where.textContent = s.zoomWhere(i + 1, all.length, host.title(now));
            where.title = where.textContent;
            prev.disabled = i <= 0;
            next.disabled = i >= all.length - 1;
            under.replaceChildren(...host.under(now));
            drawFrames();
        },
        escape: () => closeBubble(true),
        focus: () => { (next.disabled ? (prev.disabled ? back : prev) : next).focus(); },
        end: () => { sized.disconnect(); closeBubble(); },
    };
}
