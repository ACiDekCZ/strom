/**
 * The ancestors' path on the map in the colours of the family lines (spec 166
 * C34): the choice "All" in the legend of the lines colours every line by the
 * family line (rod, src/lineage.ts) of the parent it comes from, as the fan's
 * "Family lines" colours do, instead of the four grandparent lines (quarters)
 * or the eight great-grandparent lines (eighths) of src/map-line-colors.ts.
 *
 * Which line gets which slot is the fan's assignment (assignFanRodColors) run
 * on the path's ancestors, so a line keeps its hue band: the father's side
 * greens and blues, the mother's pinks and corals, the target's own line the
 * centre's slot. The shades are a line's on a map (darker than a fan's
 * sector in the light theme, lighter in the dark one). The page draws with
 * CSS variables (`--map-rod-<slot>`, mapRodCss), so the theme switch needs no
 * redraw. The trunk (parents and grandparents) stays the trunk.
 *
 * No DOM: every function returns strings and numbers for the SVG and the
 * legend.
 */

import type { PersonId } from './types.js';
import { pointClassOf, type LineClass, type PathAncestor, type PathModel } from './map-lines.js';
import { rodLabels, rodOf, type LineageIndex, type RodId } from './lineage.js';
import { assignFanRodColors, type FanRodModel } from './fan-rod-assign.js';
import { FAN_ROD_SLOTS, fanRodSlots, oklchToHex, parseFanRodSlot, type FanRodSlot } from './fan-colors.js';
import { LINE_FOCUS_DIM, lineStyle, type LineStyle, type LineTheme } from './map-line-colors.js';

/** The legend's rows of single lines; the smaller lines go under one "Other" row. */
export const MAP_ROD_ROWS = 10;

/** One family line of the path: its name, its ancestors on the map, its slot. */
export interface MapRodRow {
    id: RodId;
    label: string;
    /** Distinct ancestors of the line on the map (grandparents and further: the trunk's parents not counted). */
    count: number;
    slot: FanRodSlot;
    /** The chosen person's own line. */
    focus: boolean;
}

/** The family lines of one path and their colours. */
export interface MapRods {
    index: LineageIndex;
    slotOf: ReadonlyMap<RodId, FanRodSlot>;
    /** Lines with an ancestor on the map, by count, then by the fan's rank. */
    rows: MapRodRow[];
    /** Ancestors on the map (outside the trunk) without a family line: grey. */
    noRod: number;
}

/**
 * The family lines of a path: the fan's slots of its ancestors (the chosen
 * person in the centre, each ancestor a sector by its ahnentafel number).
 * `labels`: the tree's names of the lines (default rodLabels of the index).
 */
export function mapRods(model: PathModel, index: LineageIndex, labels?: ReadonlyMap<RodId, string>): MapRods {
    const data = index.data;
    const focus = data.persons[model.targetId];
    const slotOf = new Map<RodId, FanRodSlot>();
    if (!focus) return { index, slotOf, rows: [], noRod: 0 };
    const fan: FanRodModel = {
        focus, shape: 'half', desc: [],
        sectors: model.ancestors.map(a => ({ ahnentafel: a.rel, generation: a.gen, person: data.persons[a.personId] ?? null })),
    };
    const assigned = assignFanRodColors(fan, index);
    for (const [id, slot] of assigned.slotOf) slotOf.set(id, slot);
    const rank = new Map(assigned.rods.map((r, i) => [r.id, i]));

    const members = new Map<RodId, Set<PersonId>>();
    const without = new Set<PersonId>();
    for (const a of model.onMap) {
        if (pointClassOf(a, 'quarter') === 'trunk') continue;
        const id = rodOf(index, a.personId);
        if (!id) { without.add(a.personId); continue; }
        let set = members.get(id);
        if (!set) members.set(id, set = new Set());
        set.add(a.personId);
    }
    const focusRod = rodOf(index, focus.id);
    let names: ReadonlyMap<RodId, string> | null = labels ?? null;
    const rows: MapRodRow[] = [];
    for (const [id, set] of members) {
        const slot = slotOf.get(id);
        if (!slot) continue;
        names ??= rodLabels(index);
        rows.push({ id, label: names.get(id) ?? '', count: set.size, slot, focus: id === focusRod });
    }
    rows.sort((a, b) => b.count - a.count || (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    return { index, slotOf, rows, noRod: without.size };
}

/** The family line of a person in the path's lines, or null. */
export function mapRodOf(rods: MapRods, personId: PersonId): RodId | null {
    return rodOf(rods.index, personId);
}

// ---------------------------------------------------------------- colours

/** OKLCH lightness, chroma and lightness step of a map line by tier and theme; H the centre's line. */
const ROD_LINE: Record<LineTheme, { S: [number, number, number]; T: [number, number, number]; H: [number, number] }> = {
    light: { S: [0.50, 0.13, 0.05], T: [0.60, 0.075, 0.04], H: [0.40, 0.12] },
    dark: { S: [0.76, 0.12, 0.04], T: [0.66, 0.075, 0.04], H: [0.84, 0.10] },
};

/** A line without a family line (grey, as the fan's people without one). */
export const MAP_ROD_NONE: Record<LineTheme, string> = { light: '#8c877c', dark: '#7b766c' };

/** A slot's colour as a map line (sRGB hex): the fan slot's hue, a line's lightness. */
export function mapRodHex(slot: FanRodSlot, theme: LineTheme): string {
    const s = parseFanRodSlot(slot);
    if (!s) return MAP_ROD_NONE[theme];
    const [hue, step] = FAN_ROD_SLOTS[s.group][s.tier][s.index];
    const spec = ROD_LINE[theme];
    if (slot === 'PS0') return oklchToHex(spec.H[0], spec.H[1], hue);
    const [L, C, dL] = spec[s.tier];
    return oklchToHex(L + dL * step, C, hue);
}

/** The stroke/fill of a slot as a CSS value (no slot: the grey). */
export function mapRodVar(slot: FanRodSlot | null | undefined): string {
    return slot ? `var(--map-rod-${slot})` : 'var(--map-rod-none)';
}

/** The colour of a person's line as a CSS value: the trunk's `--text`, else the line's slot. */
export function mapRodColorOf(rods: MapRods, a: Pick<PathAncestor, 'personId' | 'gen' | 'quarter' | 'eighth'>): string {
    if (pointClassOf(a, 'quarter') === 'trunk') return 'var(--text)';
    const id = mapRodOf(rods, a.personId);
    return mapRodVar(id ? rods.slotOf.get(id) : null);
}

/** The variables of every slot in both themes (a `<style>` of the page; the theme switch needs no redraw). */
export function mapRodCss(): string {
    const vars = (theme: LineTheme): string =>
        fanRodSlots().map(slot => `--map-rod-${slot}:${mapRodHex(slot, theme)};`).join('') + `--map-rod-none:${MAP_ROD_NONE[theme]};`;
    return `:root{${vars('light')}}\n[data-theme="dark"]{${vars('dark')}}`;
}

// ---------------------------------------------------------------- lines and points

/**
 * The style of one path line in the family lines' colours: the parent's
 * line's colour, solid (the trunk keeps its look). `focus`: the highlighted
 * line; a line of another one fades (the trunk less). `fade`, `trunkThin` (the trunk thinner while a line is hidden): as lineStyle.
 */
export function mapRodLineStyle(
    seg: { cls: LineClass; age: number; group?: string | null }, rods: MapRods, focus: RodId | null, fade = true, trunkThin = false,
): LineStyle {
    const st = lineStyle(seg.cls, { age: seg.age, fade, trunkThin });
    const trunk = seg.cls === 'trunk';
    if (!trunk) {
        const id = (seg.group ?? null) as RodId | null;
        st.stroke = mapRodVar(id ? rods.slotOf.get(id) : null);
        st.dash = null;
        st.cap = 'round';
    }
    if (focus && (trunk || seg.group !== focus)) st.opacity *= trunk ? LINE_FOCUS_DIM.trunk : LINE_FOCUS_DIM.line;
    return st;
}

/**
 * The fill of a point: the colour of its one line, or a `conic-gradient` of
 * equal slices (in the legend's order, the trunk last) when several lines
 * meet there.
 */
export function mapRodPointFill(rods: MapRods, ancestors: readonly Pick<PathAncestor, 'personId' | 'gen' | 'quarter' | 'eighth'>[]): string {
    const order = new Map(rods.rows.map((r, i) => [r.slot as string, i]));
    const cols = [...new Set(ancestors.map(a => mapRodColorOf(rods, a)))];
    if (cols.length === 0) return 'var(--text)';
    if (cols.length === 1) return cols[0];
    const pos = (c: string): number => {
        const m = /^var\(--map-rod-(.+)\)$/.exec(c);
        return m ? order.get(m[1]) ?? rods.rows.length : rods.rows.length + 1;
    };
    cols.sort((a, b) => pos(a) - pos(b));
    const pct = (i: number) => `${+(i / cols.length * 100).toFixed(3)}%`;
    return `conic-gradient(${cols.map((c, i) => `${c} ${pct(i)} ${pct(i + 1)}`).join(', ')})`;
}

/** A point holds an ancestor of the line `focus` (outside the trunk). */
export function mapRodPointHas(rods: MapRods, ancestors: readonly Pick<PathAncestor, 'personId' | 'gen' | 'quarter' | 'eighth'>[], focus: RodId): boolean {
    return ancestors.some(a => pointClassOf(a, 'quarter') !== 'trunk' && mapRodOf(rods, a.personId) === focus);
}
