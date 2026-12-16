/**
 * Frames of people and houses over the viewer's image (spec 188 §1, §7).
 *
 * The layer (`#image-viewer-regions`, a sibling of the image on the stage)
 * draws in the stage's screen px, so labels keep their size at any zoom; it
 * takes no pointer events: the viewer (image-viewer.ts) asks it what is
 * under a point.
 *
 * - Calm: nothing on the photo.
 * - Mouse moving over the stage: a dot over each confirmed frame (person ●,
 *   unknown ○, house ■), gone 1.5 s after the last move and at once when the
 *   pointer leaves; the frame under the pointer outlined with its label (the
 *   smallest one where frames overlap).
 * - Touch: no dots and no hover; a tap into a frame pins its label until a
 *   tap elsewhere, a tap on the pinned label opens the frame's menu.
 * - "Names" (the toolbar's switch and the key N, remembered on the device):
 *   all frames and labels, shortened or numbered (placeLabels) anew at every
 *   change of the view.
 * - Marking (spec 188 §2, photo-regions-edit.ts): Names on and locked, the
 *   selected frame white with its eight handles, the frame being drawn.
 */

import { strings } from '../strings.js';
import { iconSvg } from '../icons.js';
import type { PhotoRegion } from '../types.js';
import type { ZoomBox, ZoomView } from '../image-zoom.js';
import { LABEL_HEIGHT, placeLabels, regionAt } from '../photo-regions.js';
import { RECT_HANDLES } from './crop-editor.js';

/** What the viewer shows over an image with frames (null: none, the viewer as without them). */
export interface ViewerRegions {
    regions: PhotoRegion[];
    /** The label's words: whole, shortened; serif for a person's name (a house and "?" are sans). */
    name: (r: PhotoRegion) => { full: string; short: string; serif: boolean };
    /** A click on a frame (a tap on its pinned label): its menu (§6) or the proposal's (§4). */
    onPick: (r: PhotoRegion, anchor: DOMRect) => void;
    /** The frame shown hot changed (the panel marks its name). */
    hot: (id: string | null) => void;
    /** The frames can change here (§2, §4 actions); false: only to read (§12). */
    editable: boolean;
    /** Opened from a person's or a house's page (§8): its frame shown at once. */
    highlight?: string;
    /** The labels went to the numbers 1…N (true) or back (false): the panel numbers its names. */
    numbered?: (on: boolean) => void;
    /** A quiet note after a frame's label: its write going on, or refused (`retry`: a click on the label tries again). */
    note?: (r: PhotoRegion) => RegionLabelNote | null;
}

/** The note of a frame's label (point 8 of the check of spec 188). */
export interface RegionLabelNote {
    text: string;
    failed?: boolean;
    retry?: () => void;
}

const NAMES_KEY = 'strom.viewer.names';
/** The dots stay this long after the last move of the mouse. */
const DOTS_MS = 1500;
/** As the image's own animated zoom (index.html, `.is-animating`). */
const ANIMATE_MS = 180;

let data: ViewerRegions | null = null;
let view: ZoomView = { scale: 1, x: 0, y: 0 };
let box: ZoomBox = { nw: 0, nh: 0, vw: 0, vh: 0 };
let names = readNames();
/** The frame shown hot: under the mouse, a name in the panel, a tapped one, the highlight. */
let hot: string | null = null;
/** The hot frame stays without the pointer over it (a tap, the highlight). */
let pinned = false;
/** Pinned by a tap (touch): its label is the way to its menu (underlined). */
let tapped = false;
/** Pinned as the page's highlight (§8): the first move of the mouse off it ends it. */
let lit = false;
let dotsTimer: ReturnType<typeof setTimeout> | null = null;
let numbered = false;

/** A frame in fractions of the image (the one being drawn). */
export interface RegionRect { x: number; y: number; w: number; h: number }

/** What marking shows over the frames (spec 188 §2): the selected one and the one being drawn. */
export interface ViewerMarkingShown {
    selected: string | null;
    draft: RegionRect | null;
}

let marking: ViewerMarkingShown | null = null;
/** The labels drawn, in stage px (their hit test). */
let drawn: Array<{ id: string; x: number; y: number; w: number }> = [];
const widths = new Map<string, number>();

function readNames(): boolean {
    try { return localStorage.getItem(NAMES_KEY) === '1'; } catch { return false; }
}

function layer(): HTMLElement | null { return document.getElementById('image-viewer-regions'); }
function namesButton(): HTMLElement | null { return document.getElementById('image-viewer-names'); }

function media(q: string): boolean {
    try { return !!window.matchMedia?.(q).matches; } catch { return false; }
}
function coarse(): boolean { return media('(pointer: coarse)'); }

/** Is a photo with frames shown. */
export function viewerHasRegions(): boolean {
    return !!data && data.regions.length > 0;
}

/** The frame shown hot now (the panel draws its name marked). */
export function viewerRegionHot(): string | null {
    return data ? hot : null;
}

/** Are all names shown ("Names" on; always while marking). */
export function viewerNamesOn(): boolean {
    return names || !!marking;
}

/**
 * Marking on (what it shows: the selected frame, the one being drawn) or off
 * (null). While on, Names is on and locked, and an image without frames keeps
 * its (empty) list: a frame can be drawn on it.
 */
export function setViewerRegionsMarking(next: ViewerMarkingShown | null): void {
    const was = marking;
    marking = next ? { selected: next.selected, draft: next.draft ? { ...next.draft } : null } : null;
    if (!marking && data && !data.regions.length) data = null;
    syncButton();
    const sel = marking?.selected ?? null;
    if (marking && sel !== (was?.selected ?? null)) setHot(sel, !!sel);
    else if (!marking && was?.selected && hot === was.selected) setHot(null, false);
    draw();
}

/** Are the labels numbered now (the panel numbers its names). */
export function viewerRegionsNumbered(): boolean {
    return !!data && numbered;
}

/**
 * The frames of the item shown (null: none). The same item's frames again
 * (a redraw after a change) keep the hot one when it is still there.
 */
export function setViewerRegions(next: ViewerRegions | null): void {
    const again = !!data && !!next;
    data = next && (next.regions.length || marking) ? next : null;
    if (!data) {
        hot = null;
        pinned = false;
        tapped = false;
        lit = false;
        stopDots(true);
    } else if (!again) {
        hot = data.highlight && data.regions.some(r => r.id === data!.highlight) ? data.highlight : null;
        pinned = !!hot;
        lit = !!hot;
    } else if (hot && !data.regions.some(r => r.id === hot)) {
        hot = null;
        pinned = false;
        lit = false;
    }
    syncButton();
    draw();
}

/** The viewer's view changed (zoom, pan, a new image): drawn anew; `animate` follows the image's transition. */
export function regionsView(v: ZoomView, b: ZoomBox, animate = false): void {
    const before = view;
    const sameImage = b.nw === box.nw && b.nh === box.nh;
    view = { ...v };
    box = { ...b };
    draw();
    if (animate && sameImage && data) flip(before);
}

/** The layer starts where the image was and follows it to the new view (else it would jump ahead of it). */
function flip(before: ZoomView): void {
    const el = layer();
    if (!el || !el.childNodes.length || media('(prefers-reduced-motion: reduce)') || typeof el.getBoundingClientRect !== 'function') return;
    const k = before.scale / view.scale;
    if (!Number.isFinite(k) || k <= 0) return;
    el.style.transition = 'none';
    el.style.transformOrigin = '0 0';
    el.style.transform = `translate(${before.x - view.x * k}px, ${before.y - view.y * k}px) scale(${k})`;
    void el.offsetWidth;
    el.style.transition = `transform ${ANIMATE_MS}ms ease-out`;
    el.style.transform = '';
}

function syncButton(): void {
    const btn = namesButton();
    if (!btn) return;
    btn.hidden = !data;
    btn.setAttribute('aria-pressed', String(!!data && (names || !!marking)));
    if (marking) btn.setAttribute('aria-disabled', 'true');
    else btn.removeAttribute('aria-disabled');
}

/** "Names" switched (the button, the key N); remembered on the device. */
export function toggleViewerNames(): void {
    if (!data || marking) return;
    names = !names;
    try { localStorage.setItem(NAMES_KEY, names ? '1' : '0'); } catch { /* private mode: for this time only */ }
    syncButton();
    draw();
}

/** The viewer's key: N switches Names (only with frames); true: handled. */
export function regionsKey(e: KeyboardEvent): boolean {
    if (!data || e.altKey || e.ctrlKey || e.metaKey) return false;
    if (e.key !== 'n' && e.key !== 'N') return false;
    // Marking: Names stays on (the key does nothing, nothing else gets it).
    toggleViewerNames();
    return true;
}

function setHot(id: string | null, pin: boolean, tap = false): void {
    const changed = id !== hot || tap !== tapped;
    lit = false;
    hot = id;
    pinned = !!id && pin;
    tapped = !!id && tap;
    if (!changed) return;
    draw();
    data?.hot(id);
}

/** A name in the panel hovered or focused (null: left): its frame hot; `pin` keeps it (a tap on a phone). */
export function setViewerRegionHot(id: string | null, opts: { pin?: boolean } = {}): void {
    if (!data) return;
    if (id && !data.regions.some(r => r.id === id)) return;
    if (!id && pinned && !opts.pin) return;
    setHot(id, !!opts.pin);
}

function fraction(x: number, y: number): { fx: number; fy: number } | null {
    const iw = box.nw * view.scale, ih = box.nh * view.scale;
    if (!iw || !ih) return null;
    return { fx: (x - view.x) / iw, fy: (y - view.y) / ih };
}

function labelAt(x: number, y: number, only?: string): PhotoRegion | null {
    if (!data) return null;
    for (const l of drawn) {
        if (only && l.id !== only) continue;
        if (x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + LABEL_HEIGHT) return data.regions.find(r => r.id === l.id) ?? null;
    }
    return null;
}

/** The frame (or its drawn label) under a point of the stage. */
export function viewerRegionAt(x: number, y: number): PhotoRegion | null {
    if (!data) return null;
    const label = labelAt(x, y);
    if (label) return label;
    const f = fraction(x, y);
    return f ? regionAt(data.regions, f.fx, f.fy) : null;
}

/** The mouse moved over the stage (no button down): dots, the frame under it hot; true: over a frame. */
export function regionsPointerMove(x: number, y: number): boolean {
    if (!data) return false;
    showDots();
    const r = viewerRegionAt(x, y);
    // The page's highlight (§8) stays while the mouse is over its frame, and goes with the first move off it.
    if (r) { if (!(lit && r.id === hot)) setHot(r.id, false); }
    else if (!pinned || lit) setHot(null, false);
    return !!r;
}

/** The mouse left the stage: the dots go at once; a frame not pinned stops being hot. */
export function regionsPointerLeave(): void {
    if (!data) return;
    stopDots(true);
    if (!pinned) setHot(null, false);
}

function showDots(): void {
    const el = layer();
    if (!el) return;
    el.classList.remove('is-leaving');
    el.classList.add('is-dots');
    if (dotsTimer) clearTimeout(dotsTimer);
    dotsTimer = setTimeout(() => { dotsTimer = null; layer()?.classList.remove('is-dots'); }, DOTS_MS);
}

function stopDots(now: boolean): void {
    if (dotsTimer) { clearTimeout(dotsTimer); dotsTimer = null; }
    const el = layer();
    if (!el) return;
    if (now) el.classList.add('is-leaving');
    el.classList.remove('is-dots');
}

function anchorOf(r: PhotoRegion, label: boolean): DOMRect {
    const stage = document.getElementById('image-viewer-stage');
    const at = stage && typeof stage.getBoundingClientRect === 'function' ? stage.getBoundingClientRect() : { left: 0, top: 0 };
    const l = label ? drawn.find(d => d.id === r.id) : undefined;
    const iw = box.nw * view.scale, ih = box.nh * view.scale;
    const left = l ? l.x : view.x + r.x * iw;
    const top = l ? l.y : view.y + r.y * ih;
    const w = l ? l.w : r.w * iw;
    const h = l ? LABEL_HEIGHT : r.h * ih;
    return new DOMRect(at.left + left, at.top + top, w, h);
}

/**
 * A tap or a click at a point of the stage (not a drag). Returns what it
 * does once no second tap follows (the viewer waits DOUBLE_TAP_MS: a double
 * tap zooms and opens nothing), or null when it is not on a frame. Touch:
 * into a frame pins its label, on the pinned label opens its menu; a tap
 * elsewhere unpins at once. Mouse: a click on a frame opens its menu.
 */
export function regionsTap(x: number, y: number, touch: boolean): (() => void) | null {
    if (!data) return null;
    const d = data;
    // A refused frame's label: "Not saved · Try again" tries the same write again.
    const onNote = labelAt(x, y);
    const retry = onNote ? d.note?.(onNote)?.retry : undefined;
    if (retry) return () => { if (data === d) retry(); };
    if (touch) {
        const onLabel = hot && pinned ? labelAt(x, y, hot) : null;
        if (onLabel) return () => { if (data === d) d.onPick(onLabel, anchorOf(onLabel, true)); };
        const f = fraction(x, y);
        const r = f ? regionAt(d.regions, f.fx, f.fy) : null;
        if (r) return () => { if (data === d) setHot(r.id, true, true); };
        if (pinned) setHot(null, false);
        return null;
    }
    const r = viewerRegionAt(x, y);
    if (!r) return null;
    return () => { if (data === d) d.onPick(r, anchorOf(r, false)); };
}

// ==================== DRAWING ====================

function frameEl(r: PhotoRegion, left: number, top: number, w: number, h: number, isHot: boolean): HTMLElement {
    const f = document.createElement('div');
    const prop = r.state === 'proposal';
    const unsure = prop && r.confidence === 'low';
    f.className = `pr-frame${prop && !unsure ? ' is-prop' : ''}${unsure ? ' is-unsure' : ''}${isHot ? ' is-hot' : ''}`;
    f.dataset.region = r.id;
    f.style.left = `${left}px`;
    f.style.top = `${top}px`;
    f.style.width = `${w}px`;
    f.style.height = `${h}px`;
    if (prop && !unsure) {
        for (const c of ['tl', 'tr', 'bl', 'br']) {
            const corner = document.createElement('span');
            corner.className = `pr-c ${c}`;
            f.appendChild(corner);
        }
    }
    return f;
}

function dotEl(r: PhotoRegion, left: number, top: number, w: number): HTMLElement {
    const d = document.createElement('span');
    const house = r.kind === 'house';
    const unknown = !house && !r.personId && !r.ref;
    d.className = `pr-dot${house ? ' is-house' : ''}${unknown ? ' is-unknown' : ''}`;
    // A person's on the top edge's middle (over the head, not on the face); a house's in its top left corner.
    d.style.left = `${house ? left : left + w / 2}px`;
    d.style.top = `${top}px`;
    return d;
}

function labelEl(r: PhotoRegion, text: string, opts: { short: boolean; num?: number; serif: boolean; pinned: boolean; note?: RegionLabelNote | null }): HTMLElement {
    const l = document.createElement('span');
    const prop = r.state === 'proposal';
    const sans = !opts.serif && opts.num === undefined;
    l.className = `pr-label${sans ? ' is-sans' : ''}${opts.short ? ' is-short' : ''}${opts.num !== undefined ? ' is-num' : ''}${opts.pinned ? ' is-pinned' : ''}`;
    l.dataset.region = r.id;
    if (opts.num !== undefined) {
        l.textContent = String(opts.num);
        return l;
    }
    if (prop) {
        const ai = document.createElement('span');
        ai.className = 'research-ai-badge';
        ai.setAttribute('aria-hidden', 'true');
        ai.textContent = strings.research.aiBadge;
        l.appendChild(ai);
    }
    if (r.kind === 'house' && !prop) {
        const ic = document.createElement('span');
        ic.className = 'pr-ic';
        ic.innerHTML = iconSvg('home', { size: 13 });
        l.appendChild(ic);
    }
    const words = document.createElement(opts.pinned ? 'u' : 'span');
    if (text === '?') words.className = 'pr-q';
    words.textContent = text;
    l.appendChild(words);
    if (opts.note) {
        const note = document.createElement('span');
        note.className = `pr-note${opts.note.failed ? ' is-failed' : ''}${opts.note.retry ? ' is-link' : ''}`;
        note.textContent = opts.note.text;
        l.classList.add(opts.note.failed ? 'is-failed' : 'is-saving');
        l.appendChild(note);
    }
    return l;
}

/** A label's width in px (measured once per kind and text). */
function measure(r: PhotoRegion, text: string, short: boolean, serif: boolean, el: HTMLElement, note?: RegionLabelNote | null): number {
    const key = `${r.kind}|${r.state}|${serif}|${short}|${text}|${note ? note.text : ''}`;
    const known = widths.get(key);
    if (known !== undefined) return known;
    const probe = labelEl(r, text, { short, serif, pinned: false, note });
    probe.style.visibility = 'hidden';
    el.appendChild(probe);
    const w = probe.offsetWidth || Math.ceil(text.length * 8 + 18);
    probe.remove();
    if (probe.offsetWidth !== undefined) widths.set(key, w);
    return w;
}

function setNumbered(on: boolean): void {
    if (on === numbered) return;
    numbered = on;
    data?.numbered?.(on);
}

/** A selected frame smaller than this (screen px) keeps only its corner handles (photo-regions-edit.ts hits the same). */
export const SMALL_FRAME_PX = 56;

function draw(): void {
    const el = layer();
    if (!el) return;
    el.replaceChildren();
    drawn = [];
    if (!data || !box.nw || !box.nh) {
        if (!data) setNumbered(false);
        return;
    }
    const d = data;
    const iw = box.nw * view.scale, ih = box.nh * view.scale;
    const px = (r: PhotoRegion) => ({ left: view.x + r.x * iw, top: view.y + r.y * ih, w: r.w * iw, h: r.h * ih });
    const touch = coarse();
    const all = names || !!marking;
    const sel = marking?.selected ?? null;
    // Frames: all with Names, else the hot one only; the selected one (marking) with its handles.
    // A frame whose write goes on or was refused is shown with its label also without Names (it was just acted on).
    const noted = (r: PhotoRegion) => !!d.note?.(r);
    for (const r of d.regions) {
        if (!all && r.id !== hot && !noted(r)) continue;
        const p = px(r);
        const f = frameEl(r, p.left, p.top, p.w, p.h, r.id === hot);
        if (r.id === sel) {
            f.classList.add('is-sel');
            if (p.w < SMALL_FRAME_PX) f.classList.add('is-small-w');
            if (p.h < SMALL_FRAME_PX) f.classList.add('is-small-h');
            for (const hd of RECT_HANDLES) {
                const handle = document.createElement('i');
                handle.className = `pr-handle pr-h-${hd}`;
                f.appendChild(handle);
            }
        }
        el.appendChild(f);
    }
    // The frame being drawn (marking).
    if (marking?.draft) {
        const r = marking.draft;
        const f = document.createElement('div');
        f.className = 'pr-frame is-draw';
        f.style.left = `${view.x + r.x * iw}px`;
        f.style.top = `${view.y + r.y * ih}px`;
        f.style.width = `${r.w * iw}px`;
        f.style.height = `${r.h * ih}px`;
        el.appendChild(f);
    }
    // Dots (a mouse only): the confirmed frames; shown while the mouse moves (not while marking: all are shown).
    if (!touch && !marking) {
        for (const r of d.regions) {
            if (r.state !== 'confirmed') continue;
            const p = px(r);
            el.appendChild(dotEl(r, p.left, p.top, p.w));
        }
    }
    // Labels: placed for all with Names; the hot one's alone otherwise (also a proposal without a name).
    const serifOf = new Map<string, boolean>();
    const byText = new Map<string, PhotoRegion>();
    const name = (r: PhotoRegion) => {
        const n = d.name(r);
        serifOf.set(r.id, n.serif);
        byText.set(n.full, r);
        byText.set(n.short || n.full, r);
        return n;
    };
    const measureText = (text: string, short: boolean): number => {
        const r = byText.get(text);
        return r ? measure(r, text, short, serifOf.get(r.id) ?? false, el, d.note?.(r)) : text.length * 8 + 18;
    };
    const put = (r: PhotoRegion, x: number, y: number, text: string, short: boolean, num?: number) => {
        const isPinned = tapped && r.id === hot;
        const l = labelEl(r, text, { short, num, serif: serifOf.get(r.id) ?? false, pinned: isPinned, note: num === undefined ? d.note?.(r) : null });
        l.style.left = `${x}px`;
        l.style.top = `${y}px`;
        el.appendChild(l);
        drawn.push({ id: r.id, x, y, w: num !== undefined ? Math.max(20, measureText(text, true)) : measureText(text, short) });
    };
    let level: 'names' | 'num' = 'names';
    if (all) {
        const placed = placeLabels({ regions: d.regions, view, box, measure: measureText, name, avoid: barsOver() });
        level = placed.level;
        for (const p of placed.labels) {
            const r = d.regions.find(x => x.id === p.id);
            if (r) put(r, p.x, p.y, p.text, p.short, p.num);
        }
    }
    const hotRegion = hot ? d.regions.find(r => r.id === hot) : undefined;
    const single = [...(hotRegion ? [hotRegion] : []), ...(all ? [] : d.regions.filter(r => r.id !== hot && noted(r)))];
    for (const one of single) {
        if (drawn.some(l => l.id === one.id)) continue;
        // A single label: placed as a confirmed one would be (a proposal without a name has "Person?").
        const placed = placeLabels({ regions: [{ ...one, state: 'confirmed' }], view, box, measure: measureText, name, avoid: barsOver() });
        const p = placed.labels[0];
        if (p) put(one, p.x, p.y, p.text, p.short);
    }
    setNumbered(all && level === 'num');
}

/** The viewer's zoom bar over the stage (stage px): labels keep out from under it (§1, a phone held sideways). */
function barsOver(): Array<{ left: number; top: number; right: number; bottom: number }> {
    const stage = document.getElementById('image-viewer-stage');
    const bar = document.getElementById('attachment-overlay')?.querySelector<HTMLElement>('.image-viewer-tools');
    if (!stage || !bar || typeof bar.getBoundingClientRect !== 'function' || typeof stage.getBoundingClientRect !== 'function') return [];
    const s = stage.getBoundingClientRect(), b = bar.getBoundingClientRect();
    if (!b.width || !b.height) return [];
    return [{ left: b.left - s.left, top: b.top - s.top, right: b.right - s.left, bottom: b.bottom - s.top }];
}

/** Tests: the remembered state back to the start. */
export function resetViewerRegionsForTests(): void {
    data = null;
    hot = null;
    pinned = false;
    tapped = false;
    lit = false;
    numbered = false;
    marking = null;
    drawn = [];
    widths.clear();
    names = readNames();
    if (dotsTimer) { clearTimeout(dotsTimer); dotsTimer = null; }
}
