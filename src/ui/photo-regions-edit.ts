/**
 * Marking frames of people and houses on a photo in the viewer (spec 188 §2,
 * §7): "Mark in the photo" turns the viewer into marking.
 *
 * - The bar "Marking · …" with Done takes the position's place; ‹ › go,
 *   a swipe and ← → never go to a neighbour (image-viewer.ts asks the
 *   marking first: setViewerMarking); Names is on and locked.
 * - A drag outside the selected frame draws a new one (smaller than
 *   REGION_MIN_SCREEN_PX on the screen: none), inside it moves it, its eight
 *   handles resize it; nothing goes outside the photo. A click selects a frame
 *   (white, its handles, its menu §2.3), a click on nothing drops the
 *   selection. The photo moves with Space + drag (two fingers, the wheel
 *   zooms) and with the arrows while no frame is selected.
 * - Keys: Tab / Shift+Tab the next / previous frame (reading order), arrows
 *   move it by a screen pixel (Shift ×10), Alt+arrows resize it, Delete /
 *   Backspace delete it, Enter asks who it is (§3), Esc drops the selection,
 *   then ends marking (not the viewer).
 * - Every action is written at once (one undo step each: the tree's file
 *   through DataManager.setMediaRegions, the research's through
 *   `POST /material/regions`); keys moving a frame are written together once
 *   they stop. Done and Esc only go back to viewing.
 *
 * The first part is the marking itself (no UI class: unit tested with a host
 * of its own); `photoRegionsEditMethods` ties it to a material of the viewer.
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager, MutationToast } from '../data.js';
import { PersonId, PhotoRegion } from '../types.js';
import { strings } from '../strings.js';
import {
    MaterialFile, MaterialItem, MaterialRegion, RegionsWriteAnswer, cachedMaterialList, materialErrorAction, materialFilesQueries, materialType,
    mergeAssignIntoCache, saveMaterialRegions, regionsAssigned, regionsUnassign,
} from '../materials.js';
import { regionsWriteBegins, regionsWriteDone, regionsWriteFailed, resetRegionsPendingForTests } from './photo-regions-pending.js';
import {
    REGION_MIN_SCREEN_PX, REGION_MIN_SIDE, REGIONS_MAX, RegionRefsBack, applyRegionEdit, clampRegion, newRegionId,
    regionAt, regionEditBetween, regionOrder, regionsToResearch,
} from '../photo-regions.js';
import { researchPersonRef } from '../research-link.js';
import { acceptedProposal, proposalMaybe } from '../photo-region-pick.js';
import { RECT_HANDLES, moveRect, resizeRect } from './crop-editor.js';
import { StagePoint, ViewerMarking, redrawViewerList, setViewerMarking, showViewerHint, viewerView } from './image-viewer.js';
import { RegionLabelNote, SMALL_FRAME_PX, ViewerRegions, setViewerRegions, setViewerRegionsMarking } from './photo-regions-layer.js';
import type { MaterialsContext } from './materials-ui.js';
import type { RegionMenuRow } from './material-regions-ui.js';
import { uiModule } from './module.js';

/** Movement that turns a press into a drag (as the viewer's). */
const DRAG_SLOP = 6;
/** A handle is hit this near its middle (a finger: the 44 px area of §7). */
const HANDLE_HIT_MOUSE = 8;
const HANDLE_HIT_TOUCH = 22;
/** Keys moving a frame are written together once they stop this long. */
const NUDGE_MS = 500;
/** The hint "Space + drag moves the photo" was shown on this device (first marking only). */
const HINT_KEY = 'strom.viewer.markHint';

/** Where marking writes and asks (the viewer's material, or a test's). */
export interface MarkingHost {
    /** The frames as stored now (after a write, an undo). */
    stored(): PhotoRegion[];
    /** A frame's label words (as the viewer's). */
    name(r: PhotoRegion): { full: string; short: string; serif: boolean };
    /** One action on the frames, to be written: the list it was made on and the list it made. */
    save(before: PhotoRegion[], after: PhotoRegion[], what: 'draw' | 'move' | 'delete', r: PhotoRegion): void;
    /** A frame drawn without a person given (§3 asks who it is). */
    drawn(r: PhotoRegion, anchor: DOMRect): void;
    /** The selected frame's menu beside it (§2.3). */
    menu(r: PhotoRegion, anchor: DOMRect): void;
    /** Enter on the selected frame (§3: change who it is). */
    enter(r: PhotoRegion, anchor: DOMRect): void;
    /** The frame shown hot changed (the panel marks its name). */
    hot(id: string | null): void;
    numbered?(on: boolean): void;
    /** A frame label's quiet note (its write going on, or refused). */
    note?(r: PhotoRegion): RegionLabelNote | null;
    /** Marking ended (Done, Esc; `byViewer`: the viewer closed or went on, it draws anew itself). */
    ended(byViewer: boolean): void;
}

export interface MarkingOpts {
    /** "Mark" of a person of the photo without a frame: the frame drawn is theirs at once (no §3). */
    personId?: PersonId;
}

interface Drag {
    kind: 'draw' | 'move' | 'resize';
    handle?: string;
    start: StagePoint;
    /** The frame as it was at the press (move, resize). */
    from?: PhotoRegion;
    /** The frame under the press (draw: a click selects it). */
    hit?: string | null;
    moved: boolean;
}

interface Marking {
    host: MarkingHost;
    /** The frames shown (the stored ones with the action in hand). */
    regions: PhotoRegion[];
    selected: string | null;
    draft: { x: number; y: number; w: number; h: number } | null;
    drag: Drag | null;
    space: boolean;
    personId?: PersonId;
    /** Keys moving the selected frame: the list before the first of them (written once they stop). */
    nudge: { before: PhotoRegion[]; timer: ReturnType<typeof setTimeout> } | null;
    keyUp: (e: KeyboardEvent) => void;
    blur: () => void;
}

let mk: Marking | null = null;

function el<T extends HTMLElement>(id: string): T | null {
    return document.getElementById(id) as T | null;
}

function media(q: string): boolean {
    try { return !!window.matchMedia?.(q).matches; } catch { return false; }
}

function coarse(): boolean { return media('(pointer: coarse)'); }

/** Is marking on. */
export function regionMarkingOn(): boolean {
    return !!mk;
}

/** The selected frame's id (null: none, or marking is off). */
export function regionMarkingSelected(): string | null {
    return mk?.selected ?? null;
}

/** The frames as marking shows them now (tests, the panel). */
export function regionMarkingRegions(): PhotoRegion[] {
    return mk ? mk.regions.map(r => ({ ...r })) : [];
}

// ==================== GEOMETRY ====================

function scaleNow(): { iw: number; ih: number; x: number; y: number } {
    const { view, box } = viewerView();
    return { iw: box.nw * view.scale, ih: box.nh * view.scale, x: view.x, y: view.y };
}

function fractionOf(at: StagePoint): { fx: number; fy: number } | null {
    const s = scaleNow();
    if (!s.iw || !s.ih) return null;
    return { fx: (at.x - s.x) / s.iw, fy: (at.y - s.y) / s.ih };
}

function pxOf(r: { x: number; y: number; w: number; h: number }): { left: number; top: number; w: number; h: number } {
    const s = scaleNow();
    return { left: s.x + r.x * s.iw, top: s.y + r.y * s.ih, w: r.w * s.iw, h: r.h * s.ih };
}

/** A frame's rect on the screen (the anchor of its menu and of §3's bubble). */
function anchorOf(r: { x: number; y: number; w: number; h: number }): DOMRect {
    const stage = el('image-viewer-stage');
    const at = stage && typeof stage.getBoundingClientRect === 'function' ? stage.getBoundingClientRect() : { left: 0, top: 0 };
    const p = pxOf(r);
    return new DOMRect(at.left + p.left, at.top + p.top, p.w, p.h);
}

/** The handle of the selected frame at a stage point (null: none). */
function handleAt(r: PhotoRegion, at: StagePoint, touch: boolean): string | null {
    const p = pxOf(r);
    const tol = touch ? HANDLE_HIT_TOUCH : HANDLE_HIT_MOUSE;
    let best: string | null = null;
    let bestD = Infinity;
    for (const hd of RECT_HANDLES) {
        // A small frame's middle handles are not shown (the layer's SMALL_FRAME_PX).
        if ((hd === 'n' || hd === 's') && p.w < SMALL_FRAME_PX) continue;
        if ((hd === 'e' || hd === 'w') && p.h < SMALL_FRAME_PX) continue;
        const hx = p.left + (hd.includes('w') ? 0 : hd.includes('e') ? p.w : p.w / 2);
        const hy = p.top + (hd.includes('n') ? 0 : hd.includes('s') ? p.h : p.h / 2);
        const d = Math.max(Math.abs(at.x - hx), Math.abs(at.y - hy));
        if (d <= tol && d < bestD) { best = hd; bestD = d; }
    }
    return best;
}

function inside(r: PhotoRegion, at: StagePoint): boolean {
    const p = pxOf(r);
    return at.x >= p.left && at.x <= p.left + p.w && at.y >= p.top && at.y <= p.top + p.h;
}

/** The smallest size of a frame in fractions (REGION_MIN_SCREEN_PX on the screen now). */
function minSize(): { w: number; h: number } {
    const s = scaleNow();
    return {
        w: Math.max(REGION_MIN_SIDE, s.iw ? REGION_MIN_SCREEN_PX / s.iw : 0),
        h: Math.max(REGION_MIN_SIDE, s.ih ? REGION_MIN_SCREEN_PX / s.ih : 0),
    };
}

/** The frames marking can select and change: all (an agent's proposal moved or resized is taken as the person's own, §4). */
function editable(m: Marking): PhotoRegion[] {
    return m.regions;
}

/**
 * A proposal moved or resized while marking (§4): a confirmed frame by the
 * person, nobody in it; its "Perhaps" kept for §3's Suggested (never assigned).
 */
function accepted(m: Marking, r: PhotoRegion, was: PhotoRegion | undefined): PhotoRegion {
    if (was?.state !== 'proposal') return r;
    const maybe = proposalMaybe(was);
    if (maybe) acceptedMaybe.set(r.id, maybe);
    const next = { ...acceptedProposal(r) };
    m.regions = replace(m, next);
    return next;
}

/** The "Perhaps" of proposals taken by a move (§4): the picker offers it first. */
const acceptedMaybe = new Map<string, { personId: PersonId } | { houseId: string }>();

/** The "Perhaps" a frame had as a proposal taken while marking (none: never one). */
export function regionAcceptedMaybe(id: string): { personId?: PersonId; houseId?: string } | undefined {
    return acceptedMaybe.get(id);
}

const CURSORS: Record<string, string> = {
    nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
};

// ==================== SHOWING ====================

function show(m: Marking): void {
    setViewerRegionsMarking({ selected: m.selected, draft: m.draft });
    setViewerRegions(viewerRegionsOf(m));
    bar(m);
}

/** Marking's frames as the viewer draws them. */
function viewerRegionsOf(m: Marking): ViewerRegions {
    return {
        regions: m.regions,
        name: (r) => m.host.name(r),
        onPick: () => { /* marking picks frames itself */ },
        hot: (id) => m.host.hot(id),
        editable: true,
        ...(m.host.numbered ? { numbered: (on: boolean) => m.host.numbered!(on) } : {}),
        ...(m.host.note ? { note: (r: PhotoRegion) => m.host.note!(r) } : {}),
    };
}

/** The bar: "Marking · Drag to draw a frame" (the selected frame's name), the keys, Done. */
function bar(m: Marking): void {
    const b = el('image-viewer-mark');
    if (!b) return;
    const R = strings.materials.regions;
    const touch = coarse();
    const sel = m.selected ? m.regions.find(r => r.id === m.selected) : undefined;
    if (!b.firstChild) {
        const text = document.createElement('span');
        text.className = 'iv-mark-text';
        const head = document.createElement('b');
        head.textContent = R.mode;
        const what = document.createElement('span');
        what.className = 'iv-mark-what';
        text.append(head, ' · ', what);
        const keys = document.createElement('span');
        keys.className = 'k';
        const done = document.createElement('button');
        done.type = 'button';
        done.className = 'image-viewer-media-btn iv-mark-done';
        done.textContent = R.modeDone;
        done.addEventListener('click', () => endRegionMarking());
        b.append(text, keys, done);
    }
    const what = b.querySelector<HTMLElement>('.iv-mark-what');
    if (what) what.textContent = sel ? m.host.name(sel).full : touch ? R.modeDrawTouch : R.modeDraw;
    const keys = b.querySelector<HTMLElement>('.k');
    if (keys) keys.textContent = sel ? R.modeKeysSel : R.modeKeys;
    b.hidden = false;
}

function setCursor(value: string): void {
    const stage = el('image-viewer-stage');
    if (stage) stage.style.cursor = value;
}

// ==================== START, END ====================

/** Keys go to marking (the overlay), not to a control of the panel that had them. */
function letGoOfFocus(ov: HTMLElement): void {
    const a = document.activeElement;
    if (a && a !== ov && ov.contains(a) && typeof ov.focus === 'function') ov.focus({ preventScroll: true });
}

/**
 * Marking on over the viewer's image now shown (its frames from `host`).
 * Returns false when the viewer shows no image.
 */
export function startMarking(host: MarkingHost, opts: MarkingOpts = {}): boolean {
    const ov = el('attachment-overlay');
    const { box } = viewerView();
    if (!ov || !box.nw || !box.nh) return false;
    if (mk) finish(false);
    const keyUp = (e: KeyboardEvent) => { if (e.key === ' ' && mk) spaceOff(mk); };
    const blur = () => { if (mk) spaceOff(mk); };
    const m: Marking = {
        host, regions: host.stored().map(r => ({ ...r })), selected: null, draft: null, drag: null, space: false,
        ...(opts.personId ? { personId: opts.personId } : {}), nudge: null, keyUp, blur,
    };
    mk = m;
    ov.classList.add('is-marking');
    letGoOfFocus(ov);
    document.addEventListener('keyup', keyUp, true);
    window.addEventListener?.('blur', blur);
    setViewerMarking(handlers);
    show(m);
    setCursor('crosshair');
    // The first time on this device: how the photo moves now that a drag draws.
    let seen = false;
    try { seen = localStorage.getItem(HINT_KEY) === '1'; } catch { /* private mode */ }
    if (!seen) {
        const R = strings.materials.regions;
        showViewerHint(coarse() ? R.panHintTouch : R.panHint);
        try { localStorage.setItem(HINT_KEY, '1'); } catch { /* private mode: again next time */ }
    }
    return true;
}

/** Marking ends (Done, Esc): back to viewing; everything is written already (keys moving a frame now). */
export function endRegionMarking(): void {
    finish(true);
}

function finish(tellViewer: boolean): void {
    const m = mk;
    if (!m) return;
    flushNudge(m);
    mk = null;
    if (tellViewer) setViewerMarking(null);
    el('attachment-overlay')?.classList.remove('is-marking', 'is-space');
    const b = el('image-viewer-mark');
    if (b) b.hidden = true;
    document.removeEventListener('keyup', m.keyUp, true);
    window.removeEventListener?.('blur', m.blur);
    setCursor('');
    setViewerRegionsMarking(null);
    m.host.ended(!tellViewer);
}

/** The stored frames changed (a write answered, an undo): shown anew unless a drag or keys are at work. */
export function refreshRegionMarking(): void {
    const m = mk;
    if (!m || m.drag || m.nudge) return;
    m.regions = m.host.stored().map(r => ({ ...r }));
    if (m.selected && !m.regions.some(r => r.id === m.selected)) m.selected = null;
    show(m);
}

/** The frames marking shows as the viewer's (a redraw of the panel during marking keeps them). */
export function regionMarkingViewerRegions(): ViewerRegions | null {
    return mk ? viewerRegionsOf(mk) : null;
}

// ==================== ACTIONS ====================

/** Select a frame (null: none); marking keeps it hot and the bar says its name. */
export function selectRegion(id: string | null): void {
    const m = mk;
    if (!m) return;
    if (id && !m.regions.some(r => r.id === id)) return;
    if (id !== m.selected) flushNudge(m);
    m.selected = id;
    show(m);
}

function replace(m: Marking, r: PhotoRegion): PhotoRegion[] {
    return m.regions.map(x => x.id === r.id ? r : x);
}

/** Delete a frame (its menu, Delete): written at once, its undo in the toast. */
export function deleteMarkedRegion(id: string): void {
    const m = mk;
    if (!m) return;
    flushNudge(m);
    const r = m.regions.find(x => x.id === id);
    if (!r) return;
    const before = m.regions;
    m.regions = m.regions.filter(x => x.id !== id);
    if (m.selected === id) m.selected = null;
    show(m);
    m.host.save(before, m.regions, 'delete', r);
}

function flushNudge(m: Marking): void {
    const n = m.nudge;
    if (!n) return;
    clearTimeout(n.timer);
    m.nudge = null;
    const sel = m.selected ? m.regions.find(r => r.id === m.selected) : undefined;
    const was = sel ? n.before.find(r => r.id === sel.id) : undefined;
    if (sel && was && (sel.x !== was.x || sel.y !== was.y || sel.w !== was.w || sel.h !== was.h)) {
        const r = accepted(m, sel, was);
        m.host.save(n.before, m.regions, 'move', r);
        show(m);
    }
}

function nudge(m: Marking, change: (r: PhotoRegion) => PhotoRegion): void {
    const sel = m.selected ? m.regions.find(r => r.id === m.selected) : undefined;
    if (!sel) return;
    if (m.nudge) clearTimeout(m.nudge.timer);
    const timer = setTimeout(() => { if (mk === m) flushNudge(m); }, NUDGE_MS);
    m.nudge = { before: m.nudge?.before ?? m.regions, timer };
    m.regions = replace(m, change(sel));
    show(m);
}

function spaceOff(m: Marking): void {
    if (!m.space) return;
    m.space = false;
    el('attachment-overlay')?.classList.remove('is-space');
    setCursor('crosshair');
}

// ==================== POINTER ====================

function down(e: PointerEvent, at: StagePoint): boolean {
    const m = mk;
    if (!m || m.space) return false;
    if (!fractionOf(at)) return false;
    const ov = el('attachment-overlay');
    if (ov) letGoOfFocus(ov);
    flushNudge(m);
    const touch = e.pointerType !== 'mouse';
    const sel = m.selected ? m.regions.find(r => r.id === m.selected) : undefined;
    if (sel) {
        const handle = handleAt(sel, at, touch);
        if (handle) { m.drag = { kind: 'resize', handle, start: at, from: { ...sel }, moved: false }; return true; }
        if (inside(sel, at)) { m.drag = { kind: 'move', start: at, from: { ...sel }, moved: false }; return true; }
    }
    const f = fractionOf(at)!;
    m.drag = { kind: 'draw', start: at, hit: regionAt(editable(m), f.fx, f.fy)?.id ?? null, moved: false };
    return true;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function move(_e: PointerEvent, at: StagePoint): void {
    const m = mk;
    const d = m?.drag;
    if (!m || !d) return;
    if (!d.moved && Math.hypot(at.x - d.start.x, at.y - d.start.y) < DRAG_SLOP) return;
    d.moved = true;
    const s = scaleNow();
    if (!s.iw || !s.ih) return;
    if (d.kind === 'draw') {
        const a = fractionOf(d.start)!, b = fractionOf(at)!;
        const x1 = clamp01(Math.min(a.fx, b.fx)), x2 = clamp01(Math.max(a.fx, b.fx));
        const y1 = clamp01(Math.min(a.fy, b.fy)), y2 = clamp01(Math.max(a.fy, b.fy));
        m.draft = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
        setViewerRegionsMarking({ selected: m.selected, draft: m.draft });
        return;
    }
    const dx = (at.x - d.start.x) / s.iw, dy = (at.y - d.start.y) / s.ih;
    const min = minSize();
    const next = d.kind === 'move' ? moveRect(d.from!, dx, dy) : resizeRect(d.from!, d.handle ?? '', dx, dy, min.w, min.h);
    m.regions = replace(m, next);
    show(m);
}

function up(_e: PointerEvent, _at: StagePoint, cancel: boolean): void {
    const m = mk;
    const d = m?.drag;
    if (!m || !d) return;
    m.drag = null;
    if (cancel) {
        // A second finger (the two pinch) or a cancelled pointer: what was in hand goes back.
        m.draft = null;
        if (d.from) m.regions = replace(m, d.from);
        show(m);
        return;
    }
    if (d.kind === 'draw') {
        const draft = m.draft;
        m.draft = null;
        // Smaller than REGION_MIN_SCREEN_PX on the screen: no frame, a click.
        const small = !draft || pxOf(draft).w < REGION_MIN_SCREEN_PX || pxOf(draft).h < REGION_MIN_SCREEN_PX;
        if (!d.moved || small) {
            // A click: on a frame selects it and offers its menu; on nothing drops the selection.
            const hit = d.hit ? m.regions.find(r => r.id === d.hit) : undefined;
            m.selected = hit?.id ?? null;
            show(m);
            if (hit) m.host.menu(hit, anchorOf(hit));
            return;
        }
        if (!draft || m.regions.length >= REGIONS_MAX) {
            show(m);
            return;
        }
        const r: PhotoRegion = clampRegion({
            id: newRegionId(), ...draft, kind: 'person', by: 'user', state: 'confirmed',
            ...(m.personId ? { personId: m.personId } : {}),
        }, REGION_MIN_SIDE);
        const preset = !!m.personId;
        delete m.personId;
        const before = m.regions;
        m.regions = [...m.regions, r];
        m.selected = r.id;
        show(m);
        m.host.save(before, m.regions, 'draw', r);
        if (!preset) m.host.drawn(r, anchorOf(r));
        return;
    }
    const now = m.regions.find(r => r.id === d.from!.id);
    if (!d.moved) {
        // A click on the selected frame: its menu again.
        if (now) m.host.menu(now, anchorOf(now));
        return;
    }
    if (now && (now.x !== d.from!.x || now.y !== d.from!.y || now.w !== d.from!.w || now.h !== d.from!.h)) {
        const before = replace(m, d.from!);
        const r = accepted(m, now, d.from);
        if (r !== now) show(m);
        m.host.save(before, m.regions, 'move', r);
    }
}

function hover(at: StagePoint): void {
    const m = mk;
    if (!m) return;
    if (m.space) { setCursor('grab'); return; }
    const sel = m.selected ? m.regions.find(r => r.id === m.selected) : undefined;
    const handle = sel ? handleAt(sel, at, false) : null;
    setCursor(handle ? CURSORS[handle] : sel && inside(sel, at) ? 'move' : 'crosshair');
}

// ==================== KEYS ====================

/** A key's target is a control of its own (a button of the bar, the panel's links): only Esc is marking's there. */
function ownControl(t: EventTarget | null): boolean {
    if (!(t instanceof Element) || t.id === 'attachment-overlay') return false;
    // Outside the viewer (the toast's Undo just clicked): the keys are marking's.
    let inViewer = false;
    for (let n: Node | null = t; n; n = n.parentNode) if ((n as Element).id === 'attachment-overlay') { inViewer = true; break; }
    return inViewer && !!t.closest('button, a, input, textarea, select, [role="menu"], .image-viewer-panel');
}

function key(e: KeyboardEvent): boolean {
    const m = mk;
    if (!m) return false;
    if (e.key === 'Escape') {
        if (m.selected) selectRegion(null);
        else endRegionMarking();
        return true;
    }
    if (ownControl(e.target) || e.ctrlKey || e.metaKey) return false;
    const sel = m.selected ? m.regions.find(r => r.id === m.selected) : undefined;
    switch (e.key) {
        case ' ':
            if (!m.space) {
                m.space = true;
                el('attachment-overlay')?.classList.add('is-space');
                setCursor('grab');
            }
            return true;
        case 'Tab': {
            const order = regionOrder(editable(m));
            if (!order.length) return false;
            const i = sel ? order.findIndex(r => r.id === sel.id) : -1;
            const next = i < 0 ? (e.shiftKey ? order[order.length - 1] : order[0]) : order[(i + (e.shiftKey ? order.length - 1 : 1)) % order.length];
            selectRegion(next.id);
            return true;
        }
        case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
            // No frame selected: the viewer moves the photo.
            if (!sel) return false;
            const s = scaleNow();
            if (!s.iw || !s.ih) return true;
            const step = e.shiftKey ? 10 : 1;
            const dx = (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0) / s.iw;
            const dy = (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0) / s.ih;
            const min = minSize();
            nudge(m, r => e.altKey ? resizeRect(r, `${dx ? 'e' : ''}${dy ? 's' : ''}`, dx, dy, min.w, min.h) : moveRect(r, dx, dy));
            return true;
        }
        case 'Delete': case 'Backspace':
            if (!sel) return false;
            deleteMarkedRegion(sel.id);
            return true;
        case 'Enter':
            if (!sel) return false;
            flushNudge(m);
            m.host.enter(sel, anchorOf(sel));
            return true;
        default:
            return false;
    }
}

const handlers: ViewerMarking = { down, move, up, hover, key, end: () => finish(false) };

/** Tests: the marking's pointer and keys as the viewer hands them over. */
export const regionMarkingHandlers: ViewerMarking = handlers;

// ==================== THE VIEWER'S MATERIAL ====================

/**
 * What later parts add to marking (spec 188 §3, §6): methods of the UI that,
 * once there, marking calls. `openRegionPicker`: who is in the frame (a frame
 * just drawn without a person: `drawn`; "Change person or house…" and Enter);
 * `openRegionPortrait`: "Use as portrait…" from a person's frame.
 */
export interface RegionMarkingHooks {
    openRegionPicker?(item: MaterialItem, r: PhotoRegion, anchor: DOMRect, opts: { drawn: boolean; maybe?: { personId?: PersonId; houseId?: string } }): void;
    openRegionPortrait?(item: MaterialItem, r: PhotoRegion): void;
}

/** Is a material a picture the viewer shows (marking draws on it). */
function isPicture(item: MaterialItem): boolean {
    return materialType(item.mime, item.file?.name ?? item.attachment?.name ?? item.title) === 'image';
}

/** Writes of one file's frames go one after another (each on the version the one before left). */
const writing = new Map<string, Promise<unknown>>();

/** "Mark in the photo" in the viewer's panel (§2.1, §12): offered or not, greyed (bridge, older research). */
export type RegionMarkOffer = { write: boolean } | { older: true };

export const photoRegionsEditMethods = uiModule({
    /**
     * "Mark in the photo" for a material (null: not offered): a picture, not a
     * family tree file, the tree neither read-only nor viewed; the tree's file
     * as its other data (canEditMedia), the research's with `material.regions`
     * (greyed while the research is off: `write`), an older research's file
     * only greyed with its sentence (`older`).
     */
    regionMarkOffer(item: MaterialItem, ctx: MaterialsContext | null): RegionMarkOffer | null {
        if (item.tree || !isPicture(item) || DataManager.isReadOnly() || DataManager.isBrowse()) return null;
        if (item.file && ctx?.caps.regions) return { write: true };
        if (item.attachment && DataManager.getMedia(item.attachment.id)) return DataManager.canEditMedia(item.attachment.id) ? { write: false } : null;
        if (item.file && ctx?.caps.list) return { older: true };
        return item.file ? { write: true } : null;
    },

    /** Marking on over the viewer's image of `item` (§2.2); `personId`: the frame drawn is theirs. */
    startRegionMarking(item: MaterialItem, opts: { personId?: PersonId } = {}): void {
        this.closeRegionMenu();
        const key = item.key;
        const fresh = (): MaterialItem => this.freshMaterialItem(item);
        const host: MarkingHost = {
            stored: () => this.materialShownRegions(fresh(), this.materialsContext()),
            note: (r) => this.materialRegionNote(fresh(), r, false),
            name: (r) => this.materialRegionName(fresh(), r),
            save: (before, after, what, r) => void this.writePhotoRegions(fresh(), before, after, { what, region: r }),
            drawn: (r, anchor) => this.regionMarkingPick(fresh(), r, anchor, true),
            menu: (r, anchor) => this.showRegionMenu(fresh(), r, anchor),
            enter: (r, anchor) => this.regionMarkingPick(fresh(), r, anchor, false),
            hot: (id) => {
                document.querySelectorAll<HTMLElement>('#image-viewer-panel .mv-op-name.is-hot').forEach(b => b.classList.remove('is-hot'));
                if (id) document.querySelectorAll<HTMLElement>(`#image-viewer-panel .mv-op-name[data-region="${CSS.escape(id)}"]`).forEach(b => b.classList.add('is-hot'));
            },
            numbered: (on) => document.querySelectorAll<HTMLElement>('#image-viewer-panel .mv-onphoto').forEach(b => b.classList.toggle('is-num', on)),
            ended: (byViewer) => {
                this.closeRegionMenu();
                markingKey = null;
                if (!byViewer) redrawViewerList();
            },
        };
        if (startMarking(host, opts)) markingKey = key;
    },

    /** Is marking on over this material. */
    regionMarkingFor(item: MaterialItem): boolean {
        return regionMarkingOn() && markingKey === item.key;
    },

    /** Who is in the frame (§3, when there): a frame just drawn, "Change person or house…", Enter; else its menu. */
    regionMarkingPick(item: MaterialItem, r: PhotoRegion, anchor: DOMRect, drawn: boolean): void {
        const open = (this as unknown as RegionMarkingHooks).openRegionPicker;
        const maybe = regionAcceptedMaybe(r.id);
        if (typeof open === 'function') { open.call(this, item, r, anchor, { drawn, ...(maybe ? { maybe } : {}) }); return; }
        if (!drawn) this.showRegionMenu(item, r, anchor);
    },

    /** The selected frame's menu while marking (§2.3): change who, use as portrait (both when there), delete. */
    regionMarkingMenuRows(item: MaterialItem, r: PhotoRegion): RegionMenuRow[] {
        const R = strings.materials.regions;
        const hooks = this as unknown as RegionMarkingHooks;
        const rows: RegionMenuRow[] = [];
        if (typeof hooks.openRegionPicker === 'function') {
            rows.push({ id: 'changeWho', label: R.changeWho, run: () => this.regionMarkingPick(item, r, regionScreenRect(r), false) });
        }
        if (typeof hooks.openRegionPortrait === 'function' && this.regionPortraitOffered(item, r)) {
            rows.push({ id: 'portrait', label: strings.materials.useAsPortrait, run: () => hooks.openRegionPortrait!.call(this, item, r) });
        }
        rows.push({ id: 'deleteFrame', label: R.deleteFrame, run: () => deleteMarkedRegion(r.id), danger: true, divider: rows.length > 0 });
        return rows;
    },

    /** The research's P… and A… of the tree's people and houses (a frame written to the research). */
    regionRefsBack(item: MaterialItem): RegionRefsBack {
        return {
            person: (id) => researchPersonRef(DataManager.getPerson(id as PersonId)?.refn) ?? null,
            house: (id) => {
                const own = item.file?.houses?.find(mh => mh.id && this.treeHouseOf(mh.key)?.id === id)?.id;
                if (own) return own;
                // A house of the tree the research keeps as a record (its row's A…), not at this file yet.
                const house = this.treeHouseOf(id);
                return (house ? this.houseResearchRow(house)?.id : undefined) ?? null;
            },
        };
    },

    /**
     * One action on a photo's frames written (§2.4, §3): the tree's file as one
     * undo step (DataManager.setMediaRegions), the research's file through
     * `POST /material/regions` on the version it has now (the action applied on
     * its list, saveMaterialRegions). A delete says so with its undo over the
     * viewer. True: written.
     */
    async writePhotoRegions(item: MaterialItem, before: readonly PhotoRegion[], after: readonly PhotoRegion[],
        opts: {
            what?: 'draw' | 'move' | 'delete' | 'pick'; region?: PhotoRegion; toast?: MutationToast; undo?: boolean;
            answer?: (a: RegionsWriteAnswer) => void;
            /** Said after the write with its Undo (the research's file; the tree's says it as its undo step). */
            undoToast?: MutationToast | ((a: RegionsWriteAnswer) => MutationToast | null);
            /** The research's proposals as it had them before (an undo sends them back exactly). */
            originals?: readonly MaterialRegion[];
            /** People (P…) an earlier write of these names put at the file: taken off it with the names, unless a frame still names them. */
            unassign?: readonly string[] | (() => readonly string[]);
        } = {}): Promise<boolean> {
        const R = strings.materials.regions;
        const ctx = this.materialsContext();
        const r = opts.region;
        const personName = r?.kind === 'person' && r.personId ? this.materialRegionName(item, r).full : '';
        const deleteToast: MutationToast | undefined = opts.what === 'delete'
            ? r?.state === 'proposal' ? { text: R.droppedN(1) } : { text: R.deleted, ...(personName ? { note: R.deletedKept(personName) } : {}) } : undefined;
        if (item.file && ctx?.caps.regions) {
            const fileId = item.file.id;
            // Who is in the frame: on it at once, "saving…" until the research has it (a refusal takes it back).
            const shownAtOnce = opts.what === 'pick' && !opts.undo;
            const token = shownAtOnce ? regionsWriteBegins(fileId, regionEditBetween(before, after)) : 0;
            if (token) { refreshRegionMarking(); redrawViewerList(); }
            const who = r ? this.materialRegionName(item, r).full : '';
            const run = async (): Promise<boolean> => {
                const mc = this.materialsContext();
                if (!mc?.base) {
                    if (token) regionsWriteDone(fileId, token);
                    refreshRegionMarking();
                    redrawViewerList();
                    return false;
                }
                const file: MaterialFile | undefined = cachedMaterialList(mc.treeId)?.files.find(f => f.id === fileId) ?? item.file ?? undefined;
                const now = file ? this.materialPhotoRegions({ ...item, file }, mc) : [...before];
                const edit = regionEditBetween(before, after);
                const target = applyRegionEdit(now, edit);
                const back = this.regionRefsBack({ ...item, ...(file ? { file } : {}) });
                // The research's frames, its proposals as they were before when an undo brings them back.
                const orig = new Map((opts.originals ?? []).map(o => [o.id, o]));
                const was: MaterialRegion[] = [...(file?.regions ?? []).map(x => orig.get(x.id) ?? x),
                    ...(opts.originals ?? []).filter(o => !file?.regions?.some(x => x.id === o.id))];
                const beforeM = regionsToResearch(now, back, was);
                const afterM = regionsToResearch(target, back, was);
                if (!beforeM || !afterM) {
                    if (token) regionsWriteDone(fileId, token);
                    refreshRegionMarking();
                    redrawViewerList();
                    return false;
                }
                const head = await this.researchHeadBeforeWrite(mc.researchId);
                const query = file ? materialFilesQueries([file], 1)[0] : undefined;
                const res = await saveMaterialRegions(mc.base, {
                    id: fileId, base: file?.regionsVersion ?? '', before: beforeM, after: afterM, ...(query ? { query } : {}),
                });
                const again = () => void this.writePhotoRegions(item, before, after, opts);
                if (!res.ok) {
                    if (token) {
                        // The frame back as it was, "Couldn't save · Try again" by it; the research's own way out
                        // (Reload, a seal taken over elsewhere) still in a toast.
                        regionsWriteFailed(fileId, token, { retry: again, who, ...(res.error.said ? { why: res.error.said } : {}) });
                        if (materialErrorAction(res.error) === 'reload' || res.error.held) this.materialErrorToast(mc, res.error, again);
                    } else this.materialErrorToast(mc, res.error, again);
                    refreshRegionMarking();
                    redrawViewerList();
                    return false;
                }
                this.researchTakeOwnWriteHead(mc.researchId, head, res.value.head, res.value.parent);
                await mergeAssignIntoCache(mc.treeId, res.value.files, res.value.people);
                if (token) regionsWriteDone(fileId, token);
                refreshRegionMarking();
                redrawViewerList();
                const value: RegionsWriteAnswer = { ...res.value, assigned: regionsAssigned(res.value, file, beforeM, afterM) };
                opts.answer?.(value);
                await this.unassignWithNames(fileId, typeof opts.unassign === 'function' ? opts.unassign() : opts.unassign ?? []);
                const said = deleteToast ?? (typeof opts.undoToast === 'function' ? opts.undoToast(value) : opts.undoToast);
                if (said && !opts.undo) {
                    // The undo sends back the research's own proposals as they were (never made up anew).
                    const originals = [...was.filter(x => x.state === 'proposal'), ...(opts.originals ?? [])];
                    this.showToast(said.text, 6000, {
                        ...(said.note ? { note: said.note } : {}), kind: 'materials',
                        action: { label: strings.undo.undo, run: () => void this.writePhotoRegions(item, after, before, { ...opts, undo: true, originals, unassign: value.assigned }) },
                    });
                }
                return true;
            };
            const prev = writing.get(fileId) ?? Promise.resolve();
            const next = prev.then(run, run);
            writing.set(fileId, next);
            void next.finally(() => { if (writing.get(fileId) === next) writing.delete(fileId); });
            return next;
        }
        const att = item.attachment;
        if (!att) return false;
        const stored = DataManager.getMedia(att.id)?.regions ?? [];
        const target = applyRegionEdit(stored, regionEditBetween(before, after));
        const plain = typeof opts.undoToast === 'object' ? opts.undoToast : undefined;
        const toast = deleteToast ?? opts.toast ?? plain;
        const done = DataManager.setMediaRegions(att.id, target, toast ? { toast } : {});
        refreshRegionMarking();
        return done;
    },

    /**
     * Names taken back from a photo of the research: the people their naming put at the file (`refs`) go off it
     * too. Whoever a frame still names stays; so does whoever was at the file before (never in `refs`).
     */
    async unassignWithNames(fileId: string, refs: readonly string[]): Promise<void> {
        const mc = this.materialsContext();
        if (!refs.length || !mc?.base || !mc.caps.assign) return;
        const file = cachedMaterialList(mc.treeId)?.files.find(f => f.id === fileId);
        const remove = regionsUnassign(file, refs);
        if (!remove.length) return;
        const res = await this.writeAssign(mc, { files: [fileId], remove });
        if (!res.ok) this.materialErrorToast(mc, res.error, () => void this.unassignWithNames(fileId, refs));
    },
});

/** The material whose image marking is on (its key). */
let markingKey: string | null = null;

/** A frame's rect on the screen now (a picker or menu by it). */
export function regionScreenRect(r: PhotoRegion): DOMRect {
    return anchorOf(r);
}

/** Tests: marking off without its host. */
export function resetRegionMarkingForTests(): void {
    if (mk) {
        if (mk.nudge) clearTimeout(mk.nudge.timer);
        document.removeEventListener?.('keyup', mk.keyUp, true);
    }
    mk = null;
    markingKey = null;
    writing.clear();
    acceptedMaybe.clear();
    resetRegionsPendingForTests();
}
