/**
 * Frames of people and houses on a photo (spec 188): pure math and rules,
 * no DOM.
 *
 * - which frames a file shows (`materialRegions`): a file the research has
 *   takes them from the research (`MaterialFile.regions`), else the tree's
 *   (`Attachment.regions`); a proposal over a confirmed frame of the same
 *   person is not shown;
 * - the research's frames to the tree's ids and back (`regionsFromResearch`,
 *   `regionsToResearch`);
 * - reading frames defensively (`sanitizePhotoRegions`), keeping one inside
 *   the image (`clampRegion`, shared with the crop editor);
 * - hit test, reading order, a quarter turn of the file, the portrait cut
 *   from a head, the labels of "Names" (`placeLabels`) and short names;
 * - one edit of the list, to be applied again on a list that changed in the
 *   research meanwhile (`regionEditBetween`, `applyRegionEdit`).
 */

import type { MaterialItem, MaterialRegion } from './materials.js';
import type { ZoomBox, ZoomView } from './image-zoom.js';
import type { Person, PersonId, PhotoRegion, PhotoRegionBase, PortraitCrop } from './types.js';
import { clampPortraitCrop } from './photo.js';

/** The smallest frame on the screen, in px (§2: a smaller drawing makes none). */
export const REGION_MIN_SCREEN_PX = 20;
/** §6: the least height of a head's frame in the original's pixels for a portrait cut from it. */
export const PORTRAIT_MIN_HEAD_PX = 80;
/** The most frames on one picture (as the research keeps them). */
export const REGIONS_MAX = 200;
/** The smallest side of a frame, as a fraction of the image (as the research checks it). */
export const REGION_MIN_SIDE = 0.002;

const REGION_ID = /^r[0-9A-Za-z_-]{1,40}$/;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keep a region inside the image with a positive size (at least `min` of a side); the rest of it stays. */
export function clampRegion<T extends { x: number; y: number; w: number; h: number }>(r: T, min = 0.001): T {
    const w = clamp(r.w, min, 1), h = clamp(r.h, min, 1);
    return { ...r, x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

/** A new frame's id ('r' + 12 random hex). */
export function newRegionId(): string {
    const bytes = new Uint8Array(6);
    globalThis.crypto.getRandomValues(bytes);
    return 'r' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** A region with its person in a string: the tree's PersonId or the research's P…. */
type AnyRegion = PhotoRegionBase & { personId?: string; suggestPersonId?: string };

/**
 * Frames as read from stored data or from the bridge: valid ones only, each
 * id once, at most REGIONS_MAX, inside the image, and only the fields that
 * fit their kind and state (a proposal names nobody, a confirmed frame has no
 * confidence nor suggestion, a house no person nor part, a person no house).
 * `person` / `house` check (and may rewrite) an id; null drops it.
 */
export function sanitizePhotoRegions(
    raw: unknown,
    person: (id: string) => string | null = id => id,
    house: (id: string) => string | null = id => id,
): AnyRegion[] {
    if (!Array.isArray(raw)) return [];
    const out: AnyRegion[] = [];
    const seen = new Set<string>();
    const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
    const ref = (v: unknown, check: (id: string) => string | null): string | null =>
        typeof v === 'string' && v.trim() && v.length <= 80 ? check(v.trim()) : null;
    for (const item of raw) {
        if (out.length >= REGIONS_MAX) break;
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        if (typeof o.id !== 'string' || !REGION_ID.test(o.id) || seen.has(o.id)) continue;
        const x = num(o.x), y = num(o.y), w = num(o.w), h = num(o.h);
        if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || x < -0.01 || y < -0.01 || x > 1 || y > 1) continue;
        if (o.kind !== 'person' && o.kind !== 'house') continue;
        if (o.by !== 'user' && o.by !== 'agent') continue;
        if (o.state !== 'confirmed' && o.state !== 'proposal') continue;
        if (o.state === 'proposal' && o.by !== 'agent') continue;
        const r: AnyRegion = { ...clampRegion({ x, y, w, h }, REGION_MIN_SIDE), id: o.id, kind: o.kind, by: o.by, state: o.state };
        if (o.kind === 'person' && (o.part === 'head' || o.part === 'figure')) r.part = o.part;
        if (o.state === 'confirmed') {
            const id = o.kind === 'person' ? ref(o.personId, person) : ref(o.houseId, house);
            if (id && o.kind === 'person') r.personId = id;
            if (id && o.kind === 'house') r.houseId = id;
        } else {
            if (o.confidence === 'high' || o.confidence === 'low') r.confidence = o.confidence;
            const id = o.kind === 'person' ? ref(o.suggestPersonId, person) : ref(o.suggestHouseId, house);
            if (id && o.kind === 'person') r.suggestPersonId = id;
            if (id && o.kind === 'house') r.suggestHouseId = id;
        }
        if (o.stale === true) r.stale = true;
        seen.add(o.id);
        out.push(r);
    }
    return out;
}

// ==================== THE RESEARCH'S FRAMES AND THE TREE'S ====================

/** The tree's person and house of the research's P… / A… (null: the tree does not hold it). */
export interface RegionRefs {
    person(ref: string): PersonId | null;
    house(ref: string): string | null;
}

/** The research's P… / A… of the tree's person and house (null: the research does not know it yet). */
export interface RegionRefsBack {
    person(id: PersonId): string | null;
    house(id: string): string | null;
}

/**
 * The research's frames with the tree's people and houses: a person or a
 * house the tree does not hold keeps the research's id in `ref`; a
 * suggestion the tree cannot name is left out (the proposal goes back as the
 * research has it, regionsToResearch).
 */
export function regionsFromResearch(list: readonly MaterialRegion[] | undefined, refs: RegionRefs): PhotoRegion[] {
    return (list ?? []).map(src => {
        const { personId, suggestPersonId, houseId, suggestHouseId, ...rest } = src;
        const r: PhotoRegion = { ...rest };
        if (personId) {
            const id = refs.person(personId);
            if (id) r.personId = id; else r.ref = personId;
        }
        if (houseId) {
            const id = refs.house(houseId);
            if (id) r.houseId = id; else r.ref = houseId;
        }
        if (suggestPersonId) {
            const id = refs.person(suggestPersonId);
            if (id) r.suggestPersonId = id;
        }
        if (suggestHouseId) {
            const id = refs.house(suggestHouseId);
            if (id) r.suggestHouseId = id;
        }
        return r;
    });
}

/**
 * The frames as the research takes them (`POST /material/regions`): people
 * by P…, houses by A…; a proposal still in `original` (by its id) goes back
 * exactly as the research has it. Null when a confirmed frame names a person
 * or a house the research does not know yet (sent only after "Send").
 */
export function regionsToResearch(list: readonly PhotoRegion[], back: RegionRefsBack, original: readonly MaterialRegion[] = []): MaterialRegion[] | null {
    const had = new Map(original.map(r => [r.id, r]));
    const out: MaterialRegion[] = [];
    for (const r of list) {
        const was = had.get(r.id);
        if (r.state === 'proposal' && was?.state === 'proposal') { out.push(was); continue; }
        const { personId, suggestPersonId, houseId, suggestHouseId, ref, ...rest } = r;
        const m: MaterialRegion = { ...rest };
        if (r.state === 'confirmed') {
            if (personId && r.kind === 'person') {
                const p = back.person(personId) ?? (ref && /^P\d/.test(ref) ? ref : null);
                if (!p) return null;
                m.personId = p;
            } else if (r.kind === 'person' && ref && /^P\d/.test(ref)) m.personId = ref;
            if (houseId && r.kind === 'house') {
                const a = back.house(houseId) ?? (ref && /^A\d/.test(ref) ? ref : null);
                if (!a) return null;
                m.houseId = a;
            } else if (r.kind === 'house' && ref && /^A\d/.test(ref)) m.houseId = ref;
        } else {
            if (suggestPersonId) { const p = back.person(suggestPersonId); if (p) m.suggestPersonId = p; }
            if (suggestHouseId) { const a = back.house(suggestHouseId); if (a) m.suggestHouseId = a; }
        }
        out.push(m);
    }
    return out;
}

/** How much of the smaller of two frames the other covers (0–1). */
export function regionOverlap(a: Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'>, b: Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'>): number {
    const iw = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const ih = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (iw <= 0 || ih <= 0) return 0;
    const small = Math.min(a.w * a.h, b.w * b.h);
    return small > 0 ? (iw * ih) / small : 0;
}

/** A proposal over (more than half of it) a confirmed frame of the same person or house is not shown. */
function withoutCoveredProposals(list: PhotoRegion[]): PhotoRegion[] {
    const confirmed = list.filter(r => r.state === 'confirmed');
    return list.filter(r => r.state !== 'proposal' || !confirmed.some(c =>
        ((r.suggestPersonId && c.personId === r.suggestPersonId) || (r.suggestHouseId && c.houseId === r.suggestHouseId))
        && regionOverlap(c, r) > 0.5));
}

/**
 * The frames a file shows. A file the research has (`item.file`, the
 * research says `material.regions`: `research`) takes them from the research
 * alone; when the research has no confirmed frame and the tree's record has
 * some (drawn before the tree was linked), the tree's are shown with the
 * research's proposals, and the first write sends them all (taking them
 * over). Any other file: the tree's (`Attachment.regions`).
 */
export function materialRegions(item: Pick<MaterialItem, 'file' | 'attachment'>, opts: { research: boolean; refs: RegionRefs }): PhotoRegion[] {
    const tree = item.attachment?.regions ?? [];
    if (!item.file || !opts.research) return withoutCoveredProposals([...tree]);
    const fromResearch = regionsFromResearch(item.file.regions, opts.refs);
    if (tree.length && !fromResearch.some(r => r.state === 'confirmed')) {
        const ids = new Set(tree.map(r => r.id));
        return withoutCoveredProposals([...tree, ...fromResearch.filter(r => !ids.has(r.id))]);
    }
    return withoutCoveredProposals(fromResearch);
}

// ==================== ON THE PICTURE ====================

/** The frame under a point (fractions of the image): the smallest that holds it (a person before a house), or null. */
export function regionAt(regions: readonly PhotoRegion[], fx: number, fy: number): PhotoRegion | null {
    let best: PhotoRegion | null = null;
    for (const r of regions) {
        if (fx < r.x || fx > r.x + r.w || fy < r.y || fy > r.y + r.h) continue;
        if (!best || r.w * r.h < best.w * best.h) best = r;
    }
    return best;
}

/**
 * The reading order: people by rows from the top (a frame joins a row when
 * more than half of the lower of the two heights overlaps the row's first
 * frame), in a row from the left; the houses after them in the same order.
 */
export function regionOrder<T extends Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h' | 'kind' | 'id'>>(regions: readonly T[]): T[] {
    const rows = (list: T[]): T[] => {
        const byTop = [...list].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2) || a.x - b.x || a.id.localeCompare(b.id));
        const out: T[][] = [];
        for (const r of byTop) {
            const row = out[out.length - 1];
            const first = row?.[0];
            const overlap = first ? Math.min(first.y + first.h, r.y + r.h) - Math.max(first.y, r.y) : 0;
            if (first && overlap > 0.5 * Math.min(first.h, r.h)) row.push(r);
            else out.push([r]);
        }
        return out.flatMap(row => row.sort((a, b) => a.x - b.x || a.id.localeCompare(b.id)));
    };
    return [...rows(regions.filter(r => r.kind !== 'house')), ...rows(regions.filter(r => r.kind === 'house'))];
}

// ==================== PAGES (§8) ====================

/** A person's confirmed frame on a photo (a head's first), or null. */
export function personFrameOn<T extends Pick<PhotoRegion, 'kind' | 'state' | 'personId' | 'part'>>(regions: readonly T[] | undefined, personId: string): T | null {
    const own = (regions ?? []).filter(r => r.kind === 'person' && r.state === 'confirmed' && r.personId === personId);
    return own.find(r => r.part === 'head') ?? own[0] ?? null;
}

/** A house's confirmed frame on a photo, or null. */
export function houseFrameOn<T extends Pick<PhotoRegion, 'kind' | 'state' | 'houseId'>>(regions: readonly T[] | undefined, houseId: string): T | null {
    return (regions ?? []).find(r => r.kind === 'house' && r.state === 'confirmed' && r.houseId === houseId) ?? null;
}

/**
 * How many others are confirmed in the photo besides the person (§8: "and 14
 * others in the photo"): each other person once, each unknown person's frame;
 * no proposals, no houses.
 */
export function othersOnPhoto(regions: readonly Pick<PhotoRegion, 'kind' | 'state' | 'personId'>[] | undefined, personId: string): number {
    const people = new Set<string>();
    let unknown = 0;
    for (const r of regions ?? []) {
        if (r.kind !== 'person' || r.state !== 'confirmed' || r.personId === personId) continue;
        if (r.personId) people.add(r.personId); else unknown++;
    }
    return people.size + unknown;
}

/**
 * Other people's frames shown in the portrait editor (§6): one confirmed
 * frame (the head first) for each other person named on the photo; no
 * proposals, no unknown people, not the person whose portrait is cut.
 */
export function portraitOtherFrames<T extends Pick<PhotoRegion, 'kind' | 'state' | 'personId' | 'part'>>(regions: readonly T[] | undefined, personId: string): T[] {
    const ids: string[] = [];
    for (const r of regions ?? []) {
        if (r.kind === 'person' && r.state === 'confirmed' && r.personId && r.personId !== personId && !ids.includes(r.personId)) ids.push(r.personId);
    }
    return ids.map(id => personFrameOn(regions, id)).filter((r): r is T => !!r);
}

/** A preview aimed at a frame (§8): its centre in percent, for `object-position` / `background-position`. */
export function regionFocus(r: Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'>): string {
    const pct = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 1000) / 10}%`;
    return `${pct(r.x + r.w / 2)} ${pct(r.y + r.h / 2)}`;
}

/**
 * The frames after the file was turned clockwise by `quarterTurns` (§12): the
 * same parts of the picture, marked `stale` (they may not fit). No turn: as
 * they are.
 */
export function rotateRegions<T extends Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'> & { stale?: true }>(regions: readonly T[], quarterTurns: number): T[] {
    const q = (((Math.round(quarterTurns) % 4) + 4) % 4);
    if (!q) return regions.map(r => ({ ...r }));
    const round = (v: number) => Math.round(v * 1e6) / 1e6;
    return regions.map(r => {
        const { x, y, w, h } = r;
        const turned = q === 1 ? { x: 1 - y - h, y: x, w: h, h: w }
            : q === 2 ? { x: 1 - x - w, y: 1 - y - h, w, h }
            : { x: y, y: 1 - x - w, w: h, h: w };
        return { ...r, x: round(turned.x), y: round(turned.y), w: round(turned.w), h: round(turned.h), stale: true as const };
    });
}

/**
 * The portrait cut from a head's frame (§6): a square of 1.6 × the frame's
 * longer side in pixels (a margin of about 30 %), its centre the frame's
 * moved down by 0.15 of its height (caps, hats), kept by the rules of
 * PortraitCrop (its centre on the photo, the zoom within its range).
 */
export function regionPortraitCrop(r: Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'>, nw: number, nh: number): PortraitCrop {
    const side = 1.6 * Math.max(r.w * nw, r.h * nh);
    const cx = (r.x + r.w / 2) * nw;
    const cy = (r.y + r.h / 2) * nh + 0.15 * r.h * nh;
    return clampPortraitCrop({ region: { x: (cx - side / 2) / nw, y: (cy - side / 2) / nh, w: side / nw, h: side / nh } }, nw, nh);
}

/**
 * Whether a portrait may be cut from a frame (§6): a confirmed person's
 * frame, not unsure, not the whole figure, at least PORTRAIT_MIN_HEAD_PX high
 * in the original (`nw` × `nh`). Whether the person has that portrait already
 * is the caller's (sameRegionPortrait).
 */
export function canPortraitFrom(r: PhotoRegion, nw: number, nh: number): boolean {
    return r.kind === 'person' && !!r.personId && r.state === 'confirmed' && r.confidence !== 'low'
        && r.part !== 'figure' && nw > 0 && r.h * nh >= PORTRAIT_MIN_HEAD_PX;
}

/** Whether a portrait's crop is the one cut from this frame (regionPortraitCrop, within a hair). */
export function sameRegionPortrait(crop: PortraitCrop | undefined, r: Pick<PhotoRegion, 'x' | 'y' | 'w' | 'h'>, nw: number, nh: number): boolean {
    if (!crop || crop.quarterTurns || crop.angle || crop.mirror) return false;
    const a = crop.region, b = regionPortraitCrop(r, nw, nh).region;
    const eps = 1e-3;
    return Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.w - b.w) < eps && Math.abs(a.h - b.h) < eps;
}

// ==================== LABELS ====================

/** How a label is written: the whole name, shortened (shortName), or a number. */
export type LabelLevel = 'full' | 'short' | 'num';

/** A label's height in px (its 20 px line). */
export const LABEL_HEIGHT = 20;
const LABEL_GAP = 4;
const LABEL_EDGE = 6;
/** Two labels touch when their tops are less than this apart and their sides less than LABEL_GAP. */
const LABEL_TOUCH_Y = 22;

/** Whether a frame has a label: every confirmed frame (an unnamed one says "?"), a proposal only with a suggestion. */
export function regionHasLabel(r: PhotoRegion): boolean {
    return r.state === 'confirmed' || !!r.suggestPersonId || !!r.suggestHouseId;
}

/** The numbers of the numbered labels (1…N in regionOrder): the confirmed frames, as the panel numbers its names. */
export function regionNumbers(regions: readonly PhotoRegion[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const r of regionOrder(regions.filter(x => x.state === 'confirmed'))) out.set(r.id, out.size + 1);
    return out;
}

export interface PlacedLabel { id: string; x: number; y: number; text: string; short: boolean; num?: number }

/**
 * The labels of "Names" (§1.4), in screen px (left, top) of the viewer's
 * stage: each under its frame (above it at the photo's bottom edge; a house
 * taller than 45 % of the picture inside at its top), always inside the
 * stage horizontally. Each label whole; one that would touch a neighbour
 * shortened; when shortened ones still touch, the whole photo goes to the
 * numbers 1…N (regionNumbers). Frames off the screen get none.
 * `measure` gives a label's width in px.
 */
export function placeLabels(input: {
    regions: readonly PhotoRegion[]; view: ZoomView; box: ZoomBox; measure: (text: string, short: boolean) => number;
    name: (r: PhotoRegion) => { full: string; short: string };
    /** Parts of the stage covered by the viewer's own bars (the zoom bar, §1/§7): a label there goes under them. */
    avoid?: ReadonlyArray<{ left: number; top: number; right: number; bottom: number }>;
}): { level: 'names' | 'num'; labels: PlacedLabel[] } {
    const { view, box } = input;
    const avoid = input.avoid ?? [];
    const iw = box.nw * view.scale, ih = box.nh * view.scale;
    const area = {
        left: Math.max(0, view.x), top: Math.max(0, view.y),
        right: Math.min(box.vw, view.x + iw), bottom: Math.min(box.vh, view.y + ih),
    };
    type Item = { r: PhotoRegion; left: number; top: number; right: number; bottom: number; full: string; short: string };
    const items: Item[] = [];
    for (const r of regionOrder(input.regions)) {
        if (!regionHasLabel(r)) continue;
        const left = view.x + r.x * iw, top = view.y + r.y * ih, right = left + r.w * iw, bottom = top + r.h * ih;
        if (right <= area.left || left >= area.right || bottom <= area.top || top >= area.bottom) continue;
        const n = input.name(r);
        if (!n.full) continue;
        items.push({ r, left, top, right, bottom, full: n.full, short: n.short || n.full });
    }
    const place = (it: Item, text: string, short: boolean): { x: number; y: number; w: number } => {
        const w = input.measure(text, short);
        let y: number;
        if (it.r.kind === 'house' && it.r.h > 0.45) y = it.top + LABEL_GAP;
        else if (it.bottom + LABEL_GAP + LABEL_HEIGHT <= area.bottom) y = it.bottom + LABEL_GAP;
        else if (it.top - LABEL_GAP - LABEL_HEIGHT >= area.top) y = it.top - LABEL_GAP - LABEL_HEIGHT;
        else y = area.bottom - LABEL_GAP - LABEL_HEIGHT;
        const cx = (it.left + it.right) / 2;
        let x = Math.max(LABEL_EDGE, Math.min(box.vw - LABEL_EDGE - w, cx - w / 2));
        // Under a bar of the viewer: below it (a house's label then inside its frame), else beside it.
        for (const a of avoid) {
            if (x >= a.right || x + w <= a.left || y >= a.bottom || y + LABEL_HEIGHT <= a.top) continue;
            if (a.bottom + LABEL_GAP + LABEL_HEIGHT <= area.bottom) y = a.bottom + LABEL_GAP;
            else if (a.left - LABEL_GAP - w >= LABEL_EDGE) x = a.left - LABEL_GAP - w;
        }
        return { x, y, w };
    };
    const touch = (a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }): boolean =>
        Math.abs(a.y - b.y) < LABEL_TOUCH_Y && Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)) < LABEL_GAP;
    const full = items.map(it => place(it, it.full, false));
    const isShort = full.map((p, i) => full.some((q, j) => j !== i && touch(p, q)));
    const now = items.map((it, i) => (isShort[i] ? place(it, it.short, true) : full[i]));
    const stillTouch = now.some((p, i) => now.some((q, j) => j > i && touch(p, q)));
    if (!stillTouch) {
        return {
            level: 'names',
            labels: items.map((it, i) => ({ id: it.r.id, x: now[i].x, y: now[i].y, text: isShort[i] ? it.short : it.full, short: isShort[i] })),
        };
    }
    const numbers = regionNumbers(input.regions);
    const labels: PlacedLabel[] = [];
    for (const it of items) {
        const num = numbers.get(it.r.id);
        if (num === undefined) continue;
        const p = place(it, String(num), true);
        labels.push({ id: it.r.id, x: p.x, y: p.y, text: String(num), short: false, num });
    }
    return { level: 'num', labels };
}

/**
 * A short name for a label (§1.4): the first given name and the first
 * letter of the first part of the surname ("Jan P.", "Bohumila K." for
 * Kvitelková-Prouzalová; "Ch." for a Czech Ch). Without a surname the
 * given name; without a given name the surname.
 */
export function shortName(p: Pick<Person, 'firstName' | 'lastName'>): string {
    const first = (p.firstName ?? '').trim().split(/\s+/)[0] ?? '';
    const last = (p.lastName ?? '').trim().split(/[\s-]+/)[0] ?? '';
    if (!last) return first;
    if (!first) return last;
    const initial = /^ch/i.test(last) ? last.slice(0, 2) : Array.from(last)[0];
    return `${first} ${initial}.`;
}

// ==================== ONE EDIT, APPLIED AGAIN ====================

/** One action on a picture's frames: frames added or changed (by id), frames taken away, stale cleared on all. */
export interface RegionEdit<R extends { id: string }> {
    put: R[];
    remove: string[];
    clearStale?: true;
}

/** The edit that makes `after` of `before` (frames compared as JSON). */
export function regionEditBetween<R extends { id: string; stale?: true }>(before: readonly R[], after: readonly R[]): RegionEdit<R> {
    const had = new Map(before.map(r => [r.id, r]));
    const ids = new Set(after.map(r => r.id));
    const clearStale = before.some(r => r.stale) && !after.some(r => r.stale) && after.length > 0;
    const plain = (r: R) => { const { stale: _s, ...rest } = r; return JSON.stringify(rest); };
    const put = after.filter(r => {
        const was = had.get(r.id);
        return !was || (clearStale ? plain(was) !== plain(r) : JSON.stringify(was) !== JSON.stringify(r));
    });
    return { put, remove: before.filter(r => !ids.has(r.id)).map(r => r.id), ...(clearStale ? { clearStale: true as const } : {}) };
}

/**
 * An edit applied to a list (the research's, changed meanwhile: 409
 * `material.regions-changed`): a frame put replaces the one of its id in
 * place, or is added at the end; removed ones go; `clearStale` clears it on
 * all. Frames of others stay as the list has them.
 */
export function applyRegionEdit<R extends { id: string; stale?: true }>(list: readonly R[], edit: RegionEdit<R>): R[] {
    const put = new Map(edit.put.map(r => [r.id, r]));
    const gone = new Set(edit.remove);
    const out: R[] = [];
    for (const r of list) {
        if (gone.has(r.id)) continue;
        const next = put.get(r.id) ?? r;
        put.delete(r.id);
        out.push(next);
    }
    for (const r of put.values()) out.push(r);
    if (!edit.clearStale) return out;
    return out.map(r => { if (!r.stale) return r; const { stale: _s, ...rest } = r; return rest as R; });
}

/**
 * An action made on `before` (giving `after`) applied on the list the research has now (`current`, 409
 * `material.regions-changed`): frames added or changed by it, removed by it, stale cleared by it; the rest
 * (an agent's new proposals) as the research has it.
 */
export function rebaseRegions<R extends { id: string; stale?: true }>(before: readonly R[], after: readonly R[], current: readonly R[]): R[] {
    return applyRegionEdit(current, regionEditBetween(before, after));
}
