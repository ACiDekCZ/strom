/**
 * The Timeline's name column (DEV osa-jmena §1–§3, §5, §7): how wide it is,
 * how tall the rows are and what each row's label says, worked out before a
 * draw from the names as measured. Pure: no DOM, the caller measures.
 *
 * Three layouts, one per draw (the rows keep one height):
 *   - 'line'  (not on a phone): the name and the years on one line, the years a column on the right;
 *   - 'under': the name, a small line under it (the phone's note of spec 164, else the years);
 *   - 'two':   a name that fits no line even shortened gets two lines, the small line under them.
 * A name too long for the column drops its titles, then the given names go to
 * initials; the surname is never cut and breaks only at its hyphen.
 */

import type { TimelineRow } from './timeline.js';
import { graphemes } from './text-clip.js';

/** The label's text widths: `measure(text, px, weight)` in px as drawn. */
export type TimelineNameMeasure = (text: string, px: number, weight: number) => number;

/** A row's name in parts (TimelineRow.nameParts). */
export interface TimelineNameParts {
    /** The titles before the name as shown ('' with titles off). */
    titles: string;
    /** The given names, no titles. */
    given: string;
    /** The surname as shown, no titles. */
    surname: string;
}

/** One row's label: its name's lines (one or two) and the small line under them ('' none). */
export interface TimelineLabel {
    lines: string[];
    sub: string;
}

export interface TimelineLabelPlan {
    layout: 'line' | 'under' | 'two';
    /** The name column's width (px). */
    labelW: number;
    /** Every row's height in this draw (px). */
    rowH: number;
    byId: Map<string, TimelineLabel>;
}

export interface TimelineLabelOptions {
    /** A phone's layout (isMobileViewport). */
    narrow: boolean;
    /** The axis' width (px), after the detail's panel took its part. */
    width: number;
    /** The browser's print (the whole axis on paper). */
    printing?: boolean;
    /** The lineage signs' slot before a row's name (px, its gap included); absent: no signs. */
    slotOf?: (r: TimelineRow) => number;
    measure: TimelineNameMeasure;
    /** The phone's note under the name (spec 164); '' none. */
    subOf?: (r: TimelineRow) => string;
}

/** The signs' slot with the markers on: the sign 18 + its margin 2 + the gap 4. */
export const TIMELINE_NAME_SLOT = 24;
/** The label's x 2, its width labelW − 6, its padding 4. */
const PAD = 10;
/** The gap between the name and the years on one line: the flex gap 4 + their offset 8. */
const GAP = 12;
/** The name's font: 12 px semibold (the open and the pinned row are bold: the width stays). */
const NAME_PX = 12, NAME_WEIGHT = 600;
const YEARS_PX = 11;
const SUB_PX = 10.5;
/** On a phone the open row's serif name (wrapped at spaces and hyphens) needs a little more than the sans. */
const PHONE_TWO_EXTRA = 6;

/** The column's bounds by the mode (§3). */
export function timelineLabelBounds(o: { narrow: boolean; width: number; printing?: boolean }): { min: number; max: number } {
    if (o.printing) return { min: 160, max: 300 };
    if (o.narrow) return { min: 96, max: Math.max(96, Math.floor(o.width / 3)) };
    return { min: 160, max: Math.min(300, Math.max(220, Math.floor(o.width / 4))) };
}

/** The years under or beside a name: "1705–1760", "1950–", "† 1709" without a birth year (spec 164 O3). */
export function labelYears(r: TimelineRow): string {
    if (r.noBirth) return r.deathYear !== undefined ? `† ${r.deathYear}` : '';
    return r.isLiving ? `${r.startYear}–` : r.endKnown ? `${r.startYear}–${r.endYear}` : `${r.startYear}–?`;
}

/** One initial: the first grapheme and a dot ("Ž.", "C." of "Ch…"); a hyphenated name each part's ("J.-P."). */
function initialOf(word: string): string {
    if (/^\p{L}\.$/u.test(word)) return word;
    return word.split('-').filter(Boolean).map(p => `${graphemes(p)[0] ?? ''}.`).join('-');
}

/** All given names to initials: "Ferdinand Maxmilián" → "F. M.". */
export function initials(given: string): string {
    return given.split(/\s+/).filter(Boolean).map(initialOf).join(' ');
}

/** The first given name whole, the others initials: "Ferdinand M.". */
export function firstPlusInitials(given: string): string {
    const words = given.split(/\s+/).filter(Boolean);
    return words.length < 2 ? words.join(' ') : [words[0], ...words.slice(1).map(initialOf)].join(' ');
}

const join = (...p: string[]): string => p.filter(Boolean).join(' ');

/** The one-line forms in order (§2 steps 1–4): whole, without titles, first + initials, initials. */
export function nameVariants(full: string, parts: TimelineNameParts | undefined): string[] {
    const out = [full];
    if (parts && parts.surname) {
        out.push(join(parts.given, parts.surname));
        out.push(join(firstPlusInitials(parts.given), parts.surname));
        out.push(join(initials(parts.given), parts.surname));
    }
    return [...new Set(out.filter(Boolean))];
}

/** Where a surname may break: after each hyphen ("Novotná-|Habsburská"). */
function surnameBreaks(surname: string): [string, string][] {
    const out: [string, string][] = [];
    for (let i = surname.indexOf('-'); i > 0 && i < surname.length - 1; i = surname.indexOf('-', i + 1)) {
        out.push([surname.slice(0, i + 1), surname.slice(i + 1)]);
    }
    return out;
}

/** The two-line forms in order (§2 step 5); the surname whole or broken at a hyphen only. */
export function twoLineVariants(parts: TimelineNameParts | undefined): [string, string][] {
    if (!parts || !parts.surname) return [];
    const { given, surname } = parts;
    const out: [string, string][] = [];
    if (given) {
        out.push([given, surname]);
        out.push([firstPlusInitials(given), surname]);
    }
    const breaks = surnameBreaks(surname);
    for (const [head, tail] of breaks) out.push([join(initials(given), head), tail]);
    for (const [head, tail] of breaks) out.push([join(given, head), tail]);
    if (given) out.push([initials(given), surname]);
    const seen = new Set<string>();
    return out.filter(([a, b]) => {
        const k = `${a}\n${b}`;
        if (!a || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}

/** `text` cut with an ellipsis to fit `max` px (graphemes, never mid-character). */
function ellipsize(text: string, max: number, w: (t: string) => number): string {
    if (w(text) <= max) return text;
    const g = graphemes(text);
    for (let n = g.length - 1; n > 0; n--) {
        const t = g.slice(0, n).join('').trimEnd() + '…';
        if (w(t) <= max) return t;
    }
    return '…';
}

interface Choice { lines: string[]; short: boolean }

/**
 * The plan of the name column for one draw (§1–§3): its width, the rows'
 * height, each row's lines. Tries one line with the years beside (not on a
 * phone), then each name on its line with a small line under it, then two
 * lines for the names that need them; an ellipsis only when nothing fits.
 */
export function planTimelineLabels(rows: readonly TimelineRow[], o: TimelineLabelOptions): TimelineLabelPlan {
    const { min, max } = timelineLabelBounds(o);
    const nameW = (t: string): number => o.measure(t, NAME_PX, NAME_WEIGHT);
    const slot = (r: TimelineRow): number => o.slotOf?.(r) ?? 0;
    const clamp = (need: number): number => Math.max(min, Math.min(max, Math.ceil(need)));

    // A: one line each, the years a column on the right — when every row fits whole.
    if (!o.narrow) {
        let need = 0;
        let fits = true;
        for (const r of rows) {
            const yrs = labelYears(r);
            const w = slot(r) + PAD + nameW(r.name) + (yrs ? GAP + o.measure(yrs, YEARS_PX, 400) : 0);
            if (w > max) { fits = false; break; }
            need = Math.max(need, w);
        }
        if (fits) {
            const byId = new Map<string, TimelineLabel>();
            for (const r of rows) byId.set(r.personId, { lines: [r.name], sub: labelYears(r) });
            return { layout: 'line', labelW: clamp(need), rowH: 30, byId };
        }
    }

    // B / D: the name on its own line (shortened if need be), two lines when even that does not fit.
    const subOf = (r: TimelineRow): string => (o.narrow ? o.subOf?.(r) : '') || labelYears(r);
    const reserve = o.narrow ? PHONE_TWO_EXTRA : 0;
    // Shortened: the given names no longer whole (a title dropped is no shortening of the name).
    const isShort = (r: TimelineRow, lines: string[]): boolean => {
        const g = r.nameParts?.given;
        if (!g) return false;
        const text = lines.join(' ');
        return text !== r.name && lines[0] !== g && !text.startsWith(`${g} `);
    };
    const choose = (r: TimelineRow, avail: number, twoAllowed: boolean): Choice | null => {
        for (const v of nameVariants(r.name, r.nameParts)) if (nameW(v) <= avail) return { lines: [v], short: isShort(r, [v]) };
        if (!twoAllowed) return null;
        for (const v of twoLineVariants(r.nameParts)) {
            if (Math.max(nameW(v[0]), nameW(v[1])) <= avail) return { lines: [...v], short: isShort(r, v) };
        }
        return null;
    };
    const avail = (r: TimelineRow): number => max - PAD - slot(r) - reserve;
    // One line each, if every name fits so (B); else two lines where needed (D).
    let two = false;
    const picks = new Map<string, Choice>();
    for (const r of rows) {
        const c = choose(r, avail(r), false);
        if (!c) { two = true; break; }
        picks.set(r.personId, c);
    }
    if (two) {
        picks.clear();
        for (const r of rows) {
            const a = avail(r);
            const c = choose(r, a, true);
            if (c) { picks.set(r.personId, c); continue; }
            // Nothing fits: the shortest form, its last line cut.
            const forms: string[][] = [...nameVariants(r.name, r.nameParts).map(v => [v]), ...twoLineVariants(r.nameParts).map(p => [...p])];
            const best = forms.reduce((b, f) => Math.max(...f.map(nameW)) < Math.max(...b.map(nameW)) ? f : b, forms[0] ?? ['']);
            const lines = [...best];
            for (let i = 0; i < lines.length; i++) lines[i] = ellipsize(lines[i], a, nameW);
            picks.set(r.personId, { lines, short: true });
        }
    }
    // Two rows shortened to the same form both keep their whole given name (§2).
    const byForm = new Map<string, TimelineRow[]>();
    for (const r of rows) {
        const c = picks.get(r.personId);
        if (!c?.short) continue;
        const k = c.lines.join(' ');
        const list = byForm.get(k);
        if (list) list.push(r); else byForm.set(k, [r]);
    }
    for (const same of byForm.values()) {
        if (same.length < 2) continue;
        for (const r of same) {
            const p = r.nameParts;
            if (!p || !p.given) continue;
            const whole = join(p.given, p.surname);
            if (nameW(whole) <= avail(r)) { picks.set(r.personId, { lines: [whole], short: false }); continue; }
            const a = avail(r);
            // Two lines with the given name whole: the surname under it, or broken at its hyphen.
            const pairs: [string, string][] = [[p.given, p.surname], ...surnameBreaks(p.surname).map(([h, t]): [string, string] => [join(p.given, h), t])];
            const fit = pairs.find(([x, y]) => Math.max(nameW(x), nameW(y)) <= a);
            if (fit) {
                picks.set(r.personId, { lines: [...fit], short: false });
                two = true;
            }
        }
    }
    let need = 0;
    const byId = new Map<string, TimelineLabel>();
    for (const r of rows) {
        const c = picks.get(r.personId) ?? { lines: [r.name], short: false };
        const sub = subOf(r);
        // The years under the name widen the column; a note may end in an ellipsis.
        const subW = sub && sub === labelYears(r) ? o.measure(sub, SUB_PX, 400) : 0;
        need = Math.max(need, slot(r) + PAD + Math.max(...c.lines.map(nameW)) + reserve, PAD + subW);
        byId.set(r.personId, { lines: c.lines, sub });
    }
    return {
        layout: two ? 'two' : 'under',
        labelW: clamp(need),
        rowH: two ? (o.narrow ? 40 : 44) : (o.narrow ? 28 : 30),
        byId,
    };
}

/** An estimate of a text's width without a page (the poster): graphemes × px × 0.55, 8 % more for the serif. */
export function estimateNameWidth(text: string, px: number): number {
    return graphemes(text).length * px * 0.55 * 1.08;
}

/**
 * The poster's name column (§7): the longest whole name with its years, from
 * 190 to 360 px; `slot` the lineage signs' width before the names.
 */
export function posterLabelW(rows: readonly TimelineRow[], slot = 0, measure?: (text: string, px: number) => number): number {
    const est = measure ?? estimateNameWidth;
    let need = 0;
    for (const r of rows) {
        const yrs = labelYears(r);
        need = Math.max(need, 4 + slot + est(r.name, 12) + (yrs ? 12 + est(yrs, 11) : 0) + 8);
    }
    return Math.max(190, Math.min(360, Math.ceil(need)));
}
