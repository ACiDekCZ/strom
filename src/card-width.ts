/**
 * The "Custom" card's width: as wide as the longest text of the view needs.
 *
 * Every card of a view has one width (the layout spaces cards by a single
 * size): the longest name row or detail line among the persons drawn, plus
 * the card's 12px side padding and its 1px border, rounded up to 4px, at
 * least 200 and at most the chosen width's cap (240 narrow, 320 medium, 400
 * wide; Settings → Person card). Below the cap nothing wraps. Above it only
 * the place column gives: with one row a detail it shortens (ellipsis, the
 * full text in a native tooltip, customCardCutLines), with two rows or the
 * whole detail it wraps into rows (wrapCardTexts, customCardRows) and the
 * card grows (customCardViewHeight; with the height "by content" each card
 * by its own rows, customCardRows heights). The date always fits, unless it alone is
 * wider than its column; a name wider than the widest card shrinks on the
 * one-row card and wraps into two rows otherwise (customCardRows).
 *
 * A detail line is a grid: the mark (11px), the date, the place, 6px apart.
 * The date column is as wide as the longest date of the view, so the places
 * of all cards start at one x, but never wider than the longest ordinary date
 * of the language and the date setting (cardDateReferences: the real days and
 * months, the year written with the widest digit). A date long by its kind (a
 * range with a whole date, "about" a whole date, a text that is no date:
 * cardDateIsLong) or wider than that is a long date, drawn whole and never
 * wrapped. When a detail may take more rows it takes
 * the line's first row across the date and the place columns and the place
 * starts on the next row in its column; on the one-row
 * card the place follows it, 6px after it, and shortens. In the labels style
 * a line is the event's word (the label column, as wide as the longest label
 * of the view, 8px) and its value: the date, 5px, the place, wrapping under
 * the value's start. The image export draws the same geometry with the same
 * numbers (src/export-image.ts).
 *
 * The arithmetic is pure; the browser part measures the texts in the card's
 * real fonts (one hidden batch, every string cached), so a tree of thousands
 * costs one layout for the strings it has not seen yet.
 */

import type { CardHeightMode, CardLine, CardLineStyle, CardValueLines } from './card-fields.js';
import type { CardDensity, CardPhotoSize } from './types.js';
import { NORMAL_PHOTO_BOX, NORMAL_PHOTO_ABOVE_BOX } from './layout-config.js';

export const CUSTOM_CARD_MIN_WIDTH = 200;
/** The medium width's cap: the card before the width choice, and the default. */
export const CUSTOM_CARD_MAX_WIDTH = 320;
/** Side padding of the card's content. */
export const CUSTOM_CARD_PAD_X = 12;
/** The card's border on each side (the focused card trims its padding for its 2px). */
export const CUSTOM_CARD_BORDER = 1;
/** The column of the line's mark. */
export const CARD_MARK_WIDTH = 11;
/** Between the grid columns of a line. */
export const CARD_COLUMN_GAP = 6;
/** The avatar and the gap after it on the name row. */
export const CARD_AVATAR_WIDTH = 30;
export const CARD_HEAD_GAP = 8;
/** Labels style: between the label column and the value. */
export const CARD_LABEL_GAP = 8;
/** Labels style: between the date and the place in the value. */
export const CARD_VALUE_DATE_GAP = 5;

/** The card width for the widest content: padding and border added, up to 4px, within 200 and the cap. */
export function customCardWidth(contentWidth: number, cap: number = CUSTOM_CARD_MAX_WIDTH): number {
    const raw = Math.ceil(Math.max(0, contentWidth)) + 2 * (CUSTOM_CARD_PAD_X + CUSTOM_CARD_BORDER);
    const rounded = Math.ceil(raw / 4) * 4;
    return Math.min(Math.max(CUSTOM_CARD_MIN_WIDTH, cap), Math.max(CUSTOM_CARD_MIN_WIDTH, rounded));
}

/** The room inside a card of a given width (between its paddings). */
export function customCardContentWidth(cardWidth: number): number {
    return cardWidth - 2 * (CUSTOM_CARD_PAD_X + CUSTOM_CARD_BORDER);
}

/** Where a line's place starts, from the content's left edge. */
export function cardPlaceOffset(dateColumn: number): number {
    return CARD_MARK_WIDTH + CARD_COLUMN_GAP + dateColumn + CARD_COLUMN_GAP;
}

/**
 * The card's text styles: the name, a date, a place, a label (labels style),
 * the years under the name, the "+1" after the marriage's place (with its
 * space; the place's font at 600), the Normal card's name on its rows
 * (12.5px, index.html .name-fit-2lines); and the image export's footer: the
 * tree name and the rest (src/export-image.ts posterFooterLayout).
 */
export type CardTextKind = 'name' | 'date' | 'place' | 'label' | 'years' | 'more' | 'nameSmall' | 'posterTitle' | 'posterNote';

/** Widths of texts in one style; returns a width for every text asked for. */
export type MeasureTexts = (kind: CardTextKind, texts: Iterable<string>) => Map<string, number>;

/** What the width and the rows read of a line (src/card-fields.ts CardLine). */
export type CardLineText = Pick<CardLine, 'date' | 'rest' | 'more' | 'wide' | 'place' | 'cause' | 'label' | 'dateLong'>;

/** One card of the view: its name, whether it has an avatar, its lines, the years under the name (src/card-fields.ts cardYears). */
export interface CustomCardEntry<L extends CardLineText = CardLine> {
    name: string;
    avatar: boolean;
    lines: readonly L[];
    /** The life years under the name ("1841 – 1922"); absent or empty: no such row. */
    years?: string;
    /**
     * The birth-surname note under the name ("roz. Dvořáková", src/person-name.ts);
     * absent or empty: no such row. It shortens to the card's width and never
     * widens the card (the width counts the name and the years only).
     */
    birth?: string;
    /**
     * The room (px) the last line keeps free beside the status mark in the
     * bottom-right corner (CARD_STATUS_MARK_ROOM) on a card without pills on
     * its bottom edge (those keep their room below the text, CARD_EDGE_PILL_ROOM).
     * Its rows are wrapped that much narrower, so a text either fits beside
     * the mark or ends in "…".
     */
    lastLineReserve?: number;
    /** The room (px) the name's rows keep free at their right (the lock on a locked card, index.html). */
    nameReserve?: number;
    /**
     * The size of the photo the card shows (spec 096 §3, cardAvatarSize):
     * a medium or large one makes the avatar beside the name 44 / 72px;
     * absent (initials, the small photo) 30px.
     */
    photo?: CardPhotoSize;
    /**
     * The avatar stands above the name (Settings → Photo on the card → Place,
     * spec 176 K2.2): the header is the avatar, CARD_PHOTO_ABOVE_GAP and the
     * name's rows under it, each across the card's whole width.
     */
    above?: boolean;
}

export interface CustomCardMetrics {
    cardWidth: number;
    /** The width of the date column (0 when no line of the view has a date, and in the labels style). */
    dateColumn: number;
    /** Labels style: the width of the label column, the view's longest label (0 or absent in the marks style). */
    labelColumn?: number;
}

/** A piece of the place column: the text and what stays glued to its last word ("+1"). */
interface CardLinePart {
    text: string;
    tail?: string;
    cause?: boolean;
}

/**
 * What a line draws in its place column. A whole detail (`valueLines` 0)
 * puts the cause of death on rows of its own under the place; a detail of one
 * or two rows keeps it after the place with " · " (it shortens first).
 */
function cardLineParts(l: CardLineText, valueLines: CardValueLines): CardLinePart[] {
    if (valueLines === 0 && l.cause) {
        return [
            ...(l.place ? [{ text: l.place }] : []),
            { text: l.cause, cause: true },
        ];
    }
    if (!l.rest && !l.more) return [];
    return [{ text: l.rest, ...(l.more ? { tail: ` ${l.more}` } : {}) }];
}

const DIGITS = '0123456789';

/** The year the ordinary dates of src/card-fields.ts cardDateReferences are written with (the cap writes it with the widest digit). */
export const CARD_REFERENCE_YEAR = '1888';

/**
 * Whether a line's date is a long date: long by its kind (CardLine.dateLong,
 * src/card-fields.ts cardDateIsLong) or wider than the view's date column.
 * It does not go into the column (see the top of this file). `dateWidth` is
 * the date's measured width.
 */
export function isLongCardDate(l: CardLineText, dateWidth: number, dateColumn: number): boolean {
    return !l.wide && !!l.date && (!!l.dateLong || Math.ceil(dateWidth) > dateColumn);
}

/**
 * How wide the date column may get: the widest of `dateReferences` (src/card-fields.ts
 * cardDateReferences, the real days and months, no leading zero) with their year
 * (CARD_REFERENCE_YEAR) written in the widest digit of the card font ("1888" →
 * "0000"): the card font's digits are not all equally wide, and an ordinary date of
 * any year fits under it. No references: no such limit (Infinity).
 */
export function customCardDateCap(dateReferences: Iterable<string>, measure: MeasureTexts): number {
    const refList = [...dateReferences];
    if (!refList.length) return Infinity;
    const digitW = measure('date', DIGITS);
    const widest = [...DIGITS].reduce((a, b) => (digitW.get(b) ?? 0) > (digitW.get(a) ?? 0) ? b : a);
    const refs = new Set(refList.map(r => r.split(CARD_REFERENCE_YEAR).join(widest.repeat(CARD_REFERENCE_YEAR.length))));
    const refW = measure('date', refs);
    let cap = 0;
    for (const r of refs) cap = Math.max(cap, Math.ceil(refW.get(r) ?? 0));
    return cap;
}

/**
 * The view's card width (at most `cap`) and its date column (marks) or label
 * column (labels) from its cards' texts. The labels counted are the ones the
 * lines show: a stand-in says its own event ("Baptism" on the birth line).
 * `dateReferences` (src/card-fields.ts cardDateReferences): the date column
 * is at most as wide as the widest of them (customCardDateCap); none, no such
 * limit. A date long by its kind (CardLine.dateLong) never sets the column.
 */
export function customCardMetrics<L extends CardLineText>(entries: Iterable<CustomCardEntry<L>>, measure: MeasureTexts,
    cap: number = CUSTOM_CARD_MAX_WIDTH, valueLines: CardValueLines = 1, style: CardLineStyle = 'marks',
    dateReferences: Iterable<string> = []): CustomCardMetrics {
    const list = [...entries];
    const labels = style === 'labels';
    const names = new Set<string>();
    const years = new Set<string>();
    const dates = new Set<string>();
    /** The dates that may go into the date column (not long by their kind). */
    const ordinaryDates = new Set<string>();
    const places = new Set<string>();
    const tails = new Set<string>();
    const labelTexts = new Set<string>();
    for (const e of list) {
        names.add(e.name);
        if (e.years) years.add(e.years);
        for (const l of e.lines) {
            if (l.date) dates.add(l.date);
            if (l.date && !l.dateLong && !l.wide) ordinaryDates.add(l.date);
            if (labels && l.label) labelTexts.add(l.label);
            for (const p of cardLineParts(l, valueLines)) {
                places.add(p.text);
                if (p.tail) tails.add(p.tail);
            }
        }
    }
    const nameW = measure('name', names);
    const yearsW = years.size ? measure('years', years) : new Map<string, number>();
    const dateW = measure('date', dates);
    const placeW = measure('place', places);
    const tailW = tails.size ? measure('more', tails) : new Map<string, number>();
    const labelW = labelTexts.size ? measure('label', labelTexts) : new Map<string, number>();
    const w = (m: Map<string, number>, t: string): number => Math.ceil(m.get(t) ?? 0);

    let dateColumn = 0;
    let labelColumn = 0;
    if (labels) for (const t of labelTexts) labelColumn = Math.max(labelColumn, w(labelW, t));
    else {
        // The widest ordinary date of the view that fits under the widest ordinary date of the
        // language; a date long by its kind or wider than that goes its own way.
        const dateCap = customCardDateCap(dateReferences, measure);
        for (const d of ordinaryDates) if (w(dateW, d) <= dateCap) dateColumn = Math.max(dateColumn, w(dateW, d));
    }

    let content = 0;
    for (const e of list) {
        const head = Math.max(w(nameW, e.name), e.years ? w(yearsW, e.years) : 0);
        // Above the name the avatar takes no room beside it (spec 176 K2.2).
        content = Math.max(content, e.avatar && e.above ? Math.max(cardAvatarSize(e.photo), head)
            : (e.avatar ? cardAvatarSize(e.photo) + CARD_HEAD_GAP : 0) + head);
        for (const l of e.lines) {
            // Unwrapped: each piece of the place column on one row.
            // The place and its "+1" (set at 600) side by side.
            const parts = cardLineParts(l, valueLines)
                .map(p => Math.ceil((placeW.get(p.text) ?? 0) + (p.tail ? tailW.get(p.tail) ?? 0 : 0)));
            let row: number;
            if (labels) {
                // The date, 5px and the first piece on one row; a whole cause on a row of its own.
                const date = l.date ? w(dateW, l.date) : 0;
                const first = parts.length === 0 ? date : date ? date + CARD_VALUE_DATE_GAP + parts[0] : parts[0];
                row = labelColumn + CARD_LABEL_GAP + Math.max(first, ...parts.slice(1));
            } else {
                const place = Math.max(0, ...parts);
                const date = l.date ? w(dateW, l.date) : 0;
                if (isLongCardDate(l, date, dateColumn)) {
                    // A long date: the place 6px after it on the one-row card, else on the rows under it.
                    const dateRow = CARD_MARK_WIDTH + CARD_COLUMN_GAP + date;
                    row = valueLines === 1
                        ? dateRow + (place > 0 ? CARD_COLUMN_GAP + place : 0)
                        : Math.max(dateRow, place > 0 ? cardPlaceOffset(dateColumn) + place : 0);
                } else {
                    row = l.wide
                        ? CARD_MARK_WIDTH + CARD_COLUMN_GAP + place
                        : place > 0 ? cardPlaceOffset(dateColumn) + place : CARD_MARK_WIDTH + CARD_COLUMN_GAP + dateColumn;
                }
            }
            content = Math.max(content, row);
        }
    }
    return { cardWidth: customCardWidth(content, cap), dateColumn, ...(labels ? { labelColumn } : {}) };
}

// ============= Wrapping a value into rows =============

/** One text to wrap into a column. */
export interface WrapRequest {
    /** The text; it breaks after a space, "-", "–" and "/". */
    text: string;
    /** Glued to the text's last word and never cut ("+1" after a place, with its space). */
    tail?: string;
    /** The column's width (px). */
    width: number;
    /**
     * The room on the first row when something stands before the text there
     * (the date in the labels style). When not even the first word fits
     * there and another row is allowed, the first row stays empty (text '')
     * and the text starts on the next one.
     */
    firstWidth?: number;
    /** At most this many rows (the last ends in "…" when the text goes on); 0 = the whole text. */
    maxLines: CardValueLines;
    /** The text's style (default: the place's). */
    kind?: CardTextKind;
}

/** A row as drawn: its text and, on the row that ends the text, the tail. */
export interface WrappedRow {
    text: string;
    tail?: string;
}

export interface WrapResult {
    rows: WrappedRow[];
    /** The text did not fit the rows allowed: the last row ends in "…". */
    cut: boolean;
}

const BREAK_AFTER = /[-–/\s]/;
const SPACE = /\s/;

/** The text in pieces that end where a row may break (a space run, "-", "–", "/"). */
function breakPieces(text: string): string[] {
    const chars = Array.from(text);
    const out: string[] = [];
    let cur = '';
    for (let i = 0; i < chars.length; i++) {
        cur += chars[i];
        if (!BREAK_AFTER.test(chars[i])) continue;
        // Spaces after a break belong to it: a row never starts with one.
        while (i + 1 < chars.length && SPACE.test(chars[i + 1])) cur += chars[++i];
        out.push(cur);
        cur = '';
    }
    if (cur) out.push(cur);
    return out;
}

interface WrapState {
    req: WrapRequest;
    pieces: string[];
    /** The first piece of the row being filled. */
    at: number;
    rows: WrappedRow[];
    cut: boolean;
    done: boolean;
    /** fill: whole pieces; chars: a piece wider than the column, by characters; ellipsis: the last row. */
    phase: 'fill' | 'chars' | 'ellipsis';
    /** Ellipsis: try at most this many characters of what is left. */
    bound: number;
    /** The rows to try this round: the text, and whether the tail follows it. */
    candidates: Candidate[];
}

/** A row to try: its text, and whether the tail follows it on that row. */
interface Candidate {
    text: string;
    tail: boolean;
}

const SLACK = 0.01;

/** A surname broken within a word: this many letters at least go on the next row ("…berge|rová", never "…bergerov|á"). */
const NAME_END_MIN = 4;

/** Where a name's word breaks when `k` of its characters fit: earlier when only a letter or two would be left; never before a combining mark. */
function nameBreak(word: readonly string[], k: number): number {
    const rest = word.slice(k).join('').trimEnd();
    let at = Array.from(rest).length < NAME_END_MIN && word.length >= 2 * NAME_END_MIN ? Math.min(k, word.length - NAME_END_MIN) : k;
    while (at > 1 && /^\p{M}/u.test(word[at] ?? '')) at--;
    return at;
}

/**
 * Split texts into rows of a column, measured in the card's fonts (the same
 * measure, and cache, the width comes from): the screen draws these rows
 * (each its own element, never wrapped by the browser) and the image export
 * draws the same ones, so both have the same rows and height.
 *
 * Rules: a row breaks after a space, "-", "–" or "/". A word wider than the
 * column breaks between characters when the whole text is shown
 * (`maxLines` 0); otherwise the text stops there with "…". When a limited text
 * goes on past its last row, that row ends in "…" (as many characters as fit).
 * The tail ("+1") stays glued to the last word and is never cut: after "…"
 * when the text is cut. It is measured in its own style ('more', the place's
 * font at 600) and added to the width of the text before it. A text that fits is one row; an empty text with a tail
 * is a row of the tail alone; nothing at all is no row. With `firstWidth` the
 * first row has less room (see WrapRequest).
 *
 * All texts are wrapped together, a measuring round per row, so a view of
 * thousands of cards measures in a few batches.
 */
export function wrapCardTexts(requests: readonly WrapRequest[], measure: MeasureTexts): WrapResult[] {
    const states: WrapState[] = requests.map(req => {
        const pieces = breakPieces(req.text.trim());
        const s: WrapState = { req, pieces, at: 0, rows: [], cut: false, done: false, phase: 'fill', bound: 0, candidates: [] };
        if (pieces.length === 0) {
            if (req.tail) s.rows.push({ text: '', tail: req.tail });
            s.done = true;
        }
        return s;
    });
    const tailOf = (s: WrapState): string => s.req.tail ?? '';
    const rowOf = (s: WrapState, from: number, to: number): WrappedRow => {
        const text = s.pieces.slice(from, to + 1).join('').trimEnd();
        return to === s.pieces.length - 1 && s.req.tail ? { text, tail: s.req.tail } : { text };
    };
    // A candidate row: the text and, on the last row, the tail after it.
    const fillCandidate = (s: WrapState, to: number): Candidate =>
        ({ text: s.pieces.slice(s.at, to + 1).join('').trimEnd(), tail: to === s.pieces.length - 1 && !!tailOf(s) });
    const ellipsisCandidates = (s: WrapState): Candidate[] => {
        const left = Array.from(s.pieces.slice(s.at).join(''));
        const out: Candidate[] = [];
        for (let k = Math.min(s.bound, left.length); k >= 1; k--) out.push({ text: `${left.slice(0, k).join('').trimEnd()}…`, tail: !!tailOf(s) });
        return out;
    };

    for (let round = 0; round < 10000; round++) {
        const active = states.filter(s => !s.done);
        if (active.length === 0) break;
        // What every active text needs measured this round, in one batch per style.
        const byKind = new Map<CardTextKind, Set<string>>();
        for (const s of active) {
            if (s.phase === 'fill') {
                s.candidates = [];
                for (let j = s.at; j < s.pieces.length; j++) s.candidates.push(fillCandidate(s, j));
            } else if (s.phase === 'chars') {
                const piece = Array.from(s.pieces[s.at]);
                s.candidates = [];
                for (let k = 1; k < piece.length; k++) s.candidates.push({ text: piece.slice(0, k).join('').trimEnd(), tail: false });
            } else {
                s.candidates = ellipsisCandidates(s);
            }
            const add = (kind: CardTextKind, text: string): void => {
                const set = byKind.get(kind) ?? new Set<string>();
                set.add(text);
                byKind.set(kind, set);
            };
            for (const c of s.candidates) {
                add(s.req.kind ?? 'place', c.text);
                if (c.tail) add('more', tailOf(s));
            }
        }
        const widths = new Map<CardTextKind, Map<string, number>>();
        for (const [kind, texts] of byKind) widths.set(kind, measure(kind, texts));

        for (const s of active) {
            const width = (c: Candidate): number => (widths.get(s.req.kind ?? 'place')?.get(c.text) ?? 0)
                + (c.tail ? widths.get('more')?.get(tailOf(s)) ?? 0 : 0);
            const firstRow = s.rows.length === 0 && s.req.firstWidth !== undefined;
            const room = firstRow ? Math.min(s.req.width, s.req.firstWidth!) : s.req.width;
            const fits = (c: Candidate): boolean => width(c) <= room + SLACK;
            const last = s.pieces.length - 1;
            if (s.phase === 'fill') {
                let to = -1;
                s.candidates.forEach((c, i) => { if (fits(c)) to = s.at + i; });
                const lastRowAllowed = s.req.maxLines !== 0 && s.rows.length + 1 >= s.req.maxLines;
                if (to < s.at && firstRow && room < s.req.width && !lastRowAllowed) {
                    // Nothing fits beside what stands before it: the text starts on the next row.
                    s.rows.push({ text: '' });
                    continue;
                }
                if (to === last) {
                    s.rows.push(rowOf(s, s.at, last));
                    s.done = true;
                } else if (to >= s.at && !lastRowAllowed) {
                    s.rows.push(rowOf(s, s.at, to));
                    s.at = to + 1;
                } else if (to >= s.at) {
                    // The last row allowed and the text goes on: as much as fits, then "…".
                    s.phase = 'ellipsis';
                    s.bound = Array.from(s.pieces.slice(s.at, to + 2).join('')).length;
                } else if (s.req.maxLines === 0) {
                    s.phase = 'chars';
                    if (Array.from(s.pieces[s.at]).length <= 1) {
                        // One character wider than the column: nothing to break.
                        s.rows.push(rowOf(s, s.at, s.at));
                        s.at++;
                        s.phase = 'fill';
                        if (s.at > last) s.done = true;
                    }
                } else {
                    // A word wider than the column in a limited text: it stops there with "…".
                    s.phase = 'ellipsis';
                    s.bound = Array.from(s.pieces[s.at]).length;
                }
            } else if (s.phase === 'chars') {
                // The longest start of the piece that fits (one character at least); the rest goes on.
                let k = 1;
                s.candidates.forEach((c, i) => { if (fits(c)) k = i + 1; });
                const piece = Array.from(s.pieces[s.at]);
                if (s.req.kind === 'name' || s.req.kind === 'nameSmall') k = nameBreak(piece, k);
                s.rows.push({ text: piece.slice(0, k).join('').trimEnd() });
                s.pieces[s.at] = piece.slice(k).join('');
                s.phase = 'fill';
            } else {
                const text = s.candidates.find(fits)?.text ?? '…';
                const tail = tailOf(s);
                s.rows.push(tail ? { text, tail } : { text });
                s.cut = true;
                s.done = true;
            }
        }
    }
    return states.map(s => ({ rows: s.rows, cut: s.cut }));
}

/** One text into rows (wrapCardTexts). */
export function wrapCardText(request: WrapRequest, measure: MeasureTexts): WrapResult {
    return wrapCardTexts([request], measure)[0];
}

// ============= Rows and height of the cards =============

/**
 * A row of a line's value as drawn: in the place column (marks), or the
 * value after the label (labels), where a row may start with (a piece of) the
 * date; `cause` on the rows of the cause of death of its own.
 */
export interface CardRow extends WrappedRow {
    cause?: boolean;
    /** Labels style: the date (or the piece of it) the row starts with; the text follows 5px after it. */
    date?: string;
}

/** A line's value as drawn: its rows (none without a place in the marks style) and whether it ended in "…". */
export interface CardLineRows {
    rows: CardRow[];
    cut: boolean;
    /**
     * Marks style: the date is wider than the view's date column (a long
     * date). When a detail may take more rows the first row is the date's
     * alone (an empty row here) and the place starts on the next; on the
     * one-row card the place follows the date (the room after it).
     */
    longDate?: boolean;
}

/** The name and the years under it as a card draws them. */
export interface CardHead {
    /** The name's rows: one, or up to two when details may wrap (the last ends in "…" when cut). */
    name: string[];
    /** The name did not fit its two rows. */
    cut: boolean;
    /** The years row under the name ('' = none). */
    years: string;
    /** The birth-surname row between the name and the years ('' = none). */
    birth: string;
    /** The height of the header's content: the avatar's 30px, or the name's rows, the birth surname and the years when taller. */
    block: number;
}

/** The avatar: the header's content is at least this tall. */
export const CARD_AVATAR_SIZE = 30;

/**
 * The avatar of a card of details by the view's photo size (spec 096 §3,
 * D5; a photo or the initials alike, spec 103 K2.1): 30px (small, or none:
 * null), 44px medium, 72px large. MUST match index.html body[data-card-fields][data-card-photo].
 */
export function cardAvatarSize(photo?: CardPhotoSize | null): number {
    return photo === 'large' ? 72 : photo === 'medium' ? 44 : CARD_AVATAR_SIZE;
}

/**
 * The initials' font size in an avatar of `avatar` px (spec 103 K2.1): in
 * proportion to it, 12px in the Normal card's 34px avatar and 11px in the
 * 30px one of a card of details as before; 17 / 29px in the Normal card's
 * medium and large avatar, 16 / 26px in a card of details'. MUST match
 * index.html .avatar-initials under body[data-card-photo].
 */
export function avatarInitialsSize(avatar: number): number {
    return Math.round(avatar * 0.36);
}
/** A row of the name (15px text). */
export const CARD_NAME_ROW_HEIGHT = 19;
/** Between the avatar above the name and the name (spec 176 K2.2; MUST match index.html body[data-card-photo-place="above"]). */
export const CARD_PHOTO_ABOVE_GAP = 4;
/** The years under the name (11px text). */
export const CARD_YEARS_ROW_HEIGHT = 14;
/** The birth surname under the name ("roz. Dvořáková", 11px text). */
export const CARD_BIRTH_ROW_HEIGHT = 14;
/** A name wraps into at most this many rows (when details may wrap) on the Register and Custom cards. */
export const CARD_NAME_MAX_ROWS = 2;

/**
 * How many rows a card type's name may take: the Normal and the Detailed
 * card show the whole name on as many rows as it needs (0, T40; the card
 * grows), the Register and Custom cards at most CARD_NAME_MAX_ROWS (the last
 * ends in "…"). The Compact card keeps one row (the screen shortens it).
 * The one source for the screen and the image export.
 */
export function cardNameMaxRows(density: CardDensity): CardValueLines {
    if (density === 'normal' || density === 'detailed') return 0;
    if (density === 'compact') return 1;
    return CARD_NAME_MAX_ROWS;
}
/** The card's header: 10px padding, the 30px name row, 10px padding. A card without lines is this tall. */
export const CARD_HEAD_HEIGHT = 50;
/** Between the header and the first line. */
export const CARD_LINES_GAP = 6;
/** Where the first line starts, from the card's top: 10px padding, the 30px name row, 6px. */
export const CARD_LINES_TOP = 10 + 30 + CARD_LINES_GAP;
/** A row of a line. */
export const CARD_ROW_HEIGHT = 17;
/** Between two details when a detail may take more than one row (the rows of one stay apart from the next). */
export const CARD_DETAIL_GAP = 3;
/**
 * The room a card of details takes at its bottom for the pills on its bottom
 * edge (∞ on the left, ⇄ and the sibling order on the right): 18px tall, they
 * reach 9px into the card, so the card grows by 12px (padding 10 → 22) and the
 * pills cover no text. With the height "by content" that card grows; with one
 * height for the view the view's height makes room for it (1113: its last line
 * keeps the card's whole width, never wrapped narrow beside the pills).
 */
export const CARD_EDGE_PILL_ROOM = 12;
/**
 * The room a line of a card of details keeps at its right where it may reach
 * the height of the status mark in the bottom-right corner (index.html
 * .has-status-room, spec 066 P4 §2: padding-right 22px).
 */
export const CARD_STATUS_MARK_ROOM = 22;
/** The room a locked card of details keeps at the right of its name for the lock (index.html .locked .name: padding-right). */
export const CARD_LOCK_NAME_ROOM = 5;
/** The partner line on a card taller than one row a detail: the middle of its header. */
export const CARD_HEAD_LINE_Y = 25;
/** The same with the years under the name: the middle of the taller header (10 + 33 / 2). */
export const CARD_HEAD_LINE_Y_YEARS = 10 + (CARD_NAME_ROW_HEIGHT + CARD_YEARS_ROW_HEIGHT) / 2;

/**
 * The height of a header's content: the name's rows (19px each), the birth
 * surname (14px) and the years (14px) when there are any, at least the
 * avatar's 30px. One row: 30; with years 33; two rows 38; two rows and years
 * 52; one row, the birth surname and years 47. `avatar`: the avatar's size
 * (cardAvatarSize, spec 096 §3): beside a 44 or 72px photo the name, the
 * birth surname and the years fit without a taller header (three rows and
 * the years beside the 72px one). `above`: the avatar above the name (spec 176
 * K2.2): its size, CARD_PHOTO_ABOVE_GAP and the text's rows under it.
 */
export function cardHeadBlock(nameRows: number, years: boolean, birth = false, avatar: number = CARD_AVATAR_SIZE,
    above = false): number {
    const text = CARD_NAME_ROW_HEIGHT * Math.max(1, nameRows)
        + (birth ? CARD_BIRTH_ROW_HEIGHT : 0) + (years ? CARD_YEARS_ROW_HEIGHT : 0);
    // Above the name (spec 176 K2.2): the avatar, 4px, then the text under it.
    if (above) return avatar + CARD_PHOTO_ABOVE_GAP + text;
    return Math.max(avatar, text);
}

/** Where the first line starts on a card with this header content, from the card's top. */
export function cardLinesTop(block: number = CARD_AVATAR_SIZE): number {
    return 10 + block + CARD_LINES_GAP;
}

/**
 * Every line's rows on the cards of a view laid out with `metrics`, and each
 * card's header.
 *
 * Marks: the place column (or the occupation's, from the date column) wrapped
 * by wrapCardTexts, the cause of death on rows of its own when a detail is
 * whole. Labels: the value after the label column: the date first (wrapped
 * like the value when it does not fit), then the place 5px after it on the
 * date's row when its first word fits there, else from the next row; every
 * row starts at the value's start. The rows a detail may take count the date's.
 *
 * The name: one row with one row a detail (the screen shrinks a long one, as
 * before); otherwise it wraps into at most two rows, the second ending in
 * "…". The years row comes under it when the entry has years.
 *
 * `heights`: each card's height for those rows and its header
 * (customCardHeight), in the entries' order: the card's own height (the
 * height "by content"). With one row a detail the rows only say what is cut
 * (the screen shortens that row itself) and a card is its header and 17px a
 * line, no gap between details; the view's one height is customCardViewHeight.
 */
export function customCardRows<L extends CardLineText>(entries: Iterable<CustomCardEntry<L>>, metrics: CustomCardMetrics,
    measure: MeasureTexts, valueLines: CardValueLines, style: CardLineStyle = 'marks',
    nameMaxRows: CardValueLines = CARD_NAME_MAX_ROWS,
): { rows: Map<L, CardLineRows>; heights: number[]; heads: CardHead[] } {
    const list = [...entries];
    const room = customCardContentWidth(metrics.cardWidth);
    const rows = new Map<L, CardLineRows>();
    for (const e of list) for (const l of e.lines) rows.set(l, { rows: [], cut: false });
    const reserveOf = new Map<L, number>();
    for (const e of list) if (e.lastLineReserve && e.lines.length) reserveOf.set(e.lines[e.lines.length - 1], e.lastLineReserve);

    if (style === 'labels') {
        const fullWidth = Math.max(1, room - (metrics.labelColumn ?? 0) - CARD_LABEL_GAP);
        // The last line beside the status mark is that much narrower.
        const valueWidthOf = (l: L): number => Math.max(1, fullWidth - (reserveOf.get(l) ?? 0));
        // The dates first: what is left of the date's last row is the place's first.
        const dated = list.flatMap(e => e.lines.filter(l => !!l.date));
        const dates = wrapCardTexts(dated.map(l => ({ text: l.date, width: valueWidthOf(l), maxLines: valueLines, kind: 'date' as const })), measure);
        const dateRows = new Map<L, WrapResult>();
        dated.forEach((l, i) => dateRows.set(l, dates[i]));
        const lastDates = new Set<string>();
        for (const d of dates) if (d.rows.length) lastDates.add(d.rows[d.rows.length - 1].text);
        const lastW = measure('date', lastDates);

        const requests: WrapRequest[] = [];
        const owners: { line: L; first: boolean; cause: boolean }[] = [];
        for (const e of list) {
            for (const l of e.lines) {
                const d = dateRows.get(l);
                const entry = rows.get(l)!;
                if (d) {
                    entry.rows.push(...d.rows.map(r => ({ text: '', date: r.text })));
                    entry.cut = d.cut;
                    // A date cut short leaves no room for the rest.
                    if (d.cut) continue;
                }
                const k = d?.rows.length ?? 0;
                const valueWidth = valueWidthOf(l);
                cardLineParts(l, valueLines).forEach((p, i) => {
                    const first = i === 0;
                    const lead = first && k > 0
                        ? valueWidth - Math.ceil(lastW.get(d!.rows[k - 1].text) ?? 0) - CARD_VALUE_DATE_GAP : undefined;
                    requests.push({
                        text: p.text, ...(p.tail ? { tail: p.tail } : {}), width: valueWidth,
                        ...(lead !== undefined ? { firstWidth: lead } : {}),
                        // The date's rows count: the place may share only its last one.
                        maxLines: valueLines === 0 ? 0 : Math.max(1, valueLines - Math.max(0, k - 1)) as CardValueLines,
                    });
                    owners.push({ line: l, first: first && k > 0, cause: !!p.cause });
                });
            }
        }
        wrapCardTexts(requests, measure).forEach((r, i) => {
            const { line, first, cause } = owners[i];
            const entry = rows.get(line)!;
            const drawn: CardRow[] = r.rows.map(row => cause ? { ...row, cause: true } : { ...row });
            if (first && drawn.length) {
                // The first row goes on the date's last row, after the date.
                const dateRow = entry.rows[entry.rows.length - 1];
                const head = drawn.shift()!;
                entry.rows[entry.rows.length - 1] = { ...head, date: dateRow.date };
            }
            entry.rows.push(...drawn);
            entry.cut = entry.cut || r.cut;
        });
    } else {
        const dates = new Set<string>();
        for (const e of list) for (const l of e.lines) if (!l.wide && l.date) dates.add(l.date);
        const dateW = dates.size ? measure('date', dates) : new Map<string, number>();
        const requests: WrapRequest[] = [];
        const owners: { line: L; cause: boolean }[] = [];
        for (const e of list) {
            for (const l of e.lines) {
                const date = l.date ? dateW.get(l.date) ?? 0 : 0;
                const long = isLongCardDate(l, date, metrics.dateColumn);
                if (long) rows.get(l)!.longDate = true;
                // One row with a long date: the place in the room 6px after the date;
                // the last line beside the status mark that much narrower.
                const width = Math.max(1, room - (reserveOf.get(l) ?? 0) - (l.wide ? CARD_MARK_WIDTH + CARD_COLUMN_GAP
                    : long && valueLines === 1 ? CARD_MARK_WIDTH + CARD_COLUMN_GAP + date + CARD_COLUMN_GAP
                        : cardPlaceOffset(metrics.dateColumn)));
                cardLineParts(l, valueLines).forEach((p, i) => {
                    // Rows with a long date: the date's row stays empty here, the place has one row less.
                    const under = long && valueLines !== 1 && i === 0;
                    if (under) rows.get(l)!.rows.push({ text: '' });
                    const maxLines = under && valueLines === 2 ? 1 : valueLines;
                    requests.push({ text: p.text, ...(p.tail ? { tail: p.tail } : {}), width, maxLines });
                    owners.push({ line: l, cause: !!p.cause });
                });
            }
        }
        wrapCardTexts(requests, measure).forEach((r, i) => {
            const { line, cause } = owners[i];
            const entry = rows.get(line)!;
            entry.rows.push(...r.rows.map(row => cause ? { ...row, cause: true } : row));
            entry.cut = entry.cut || r.cut;
        });
    }

    // The name: when details may wrap, two rows at most (`nameMaxRows`, the
    // Register and Custom cards) or the whole name (0: the Detailed card, T40);
    // else one (shrunk on screen when long).
    const names = valueLines === 1 ? null : wrapCardTexts(list.map(e => ({
        text: e.name, kind: 'name' as const, maxLines: nameMaxRows,
        width: Math.max(1, room - (e.avatar && !e.above ? cardAvatarSize(e.photo) + CARD_HEAD_GAP : 0) - (e.nameReserve ?? 0)),
    })), measure);
    const heads: CardHead[] = list.map((e, i) => {
        const wrapped = names?.[i];
        const name = wrapped && wrapped.rows.length ? wrapped.rows.map(r => r.text) : [e.name];
        const years = e.years ?? '';
        const birth = e.birth ?? '';
        const avatar = e.avatar ? cardAvatarSize(e.photo) : CARD_AVATAR_SIZE;
        return { name, cut: !!wrapped?.cut, years, birth, block: cardHeadBlock(name.length, !!years, !!birth, avatar, e.avatar && !!e.above) };
    });
    const detailGap = valueLines === 1 ? 0 : CARD_DETAIL_GAP;
    const heights = list.map((e, i) => customCardHeight(e.lines.map(l => valueLines === 1 ? 1 : rows.get(l)!.rows.length),
        heads[i].block, detailGap));
    return { rows, heights, heads };
}

/**
 * A card's height for its lines' row counts (a line without a place is one
 * row) and its header's content (cardHeadBlock, the avatar's 30px by
 * default): 10px, the header, then 6px, 17px a row and `detailGap` (3px)
 * between details, 10px; the header alone (with its paddings) without lines.
 * The one-row card has no gap between details (`detailGap` 0).
 */
export function customCardHeight(rowCounts: readonly number[], headBlock: number = CARD_AVATAR_SIZE,
    detailGap: number = CARD_DETAIL_GAP): number {
    const head = CARD_HEAD_HEIGHT - CARD_AVATAR_SIZE + headBlock;
    if (rowCounts.length === 0) return head;
    const rows = rowCounts.reduce((sum, n) => sum + Math.max(1, n), 0);
    return head + CARD_LINES_GAP + CARD_ROW_HEIGHT * rows + detailGap * (rowCounts.length - 1);
}

/**
 * The one card height of a view (the height "equal": the layout spaces every
 * card by it). One row a detail: 56 + 17 × the details on (3px more with the
 * years under the name), the card as it always was (it does not change with
 * the focus); taller by the birth-surname row when a card of the view has one
 * (`birth`). Two rows or the whole detail: the tallest card of the view
 * (`heights`, customCardRows). With the height "by content" every card is
 * its own height (customCardRows heights, LayoutConfig.personHeights).
 */
export function customCardViewHeight(detailsOn: number, valueLines: CardValueLines, heights: Iterable<number>,
    years = false, birth = false, avatar: number = CARD_AVATAR_SIZE, above = false): number {
    if (valueLines === 1) {
        // `birth`: a card of the view has the birth surname under its name
        // (src/person-name.ts); the header of every card makes room for it.
        // `avatar`: the view's largest avatar (a card with a medium or large
        // photo, spec 096 §3); every card is as tall as that one.
        // `above`: the avatar above the name (spec 176 K2.2), the header that much taller.
        return customCardHeight([], cardHeadBlock(1, years, birth, avatar, above)) + CARD_LINES_GAP + CARD_ROW_HEIGHT * Math.max(0, detailsOn);
    }
    let tallest = CARD_HEAD_HEIGHT;
    for (const h of heights) tallest = Math.max(tallest, h);
    return tallest;
}

/**
 * Where the partner line runs on the custom card (LayoutConfig.spouseLineY):
 * the card's middle on the one-row card of one height (undefined), the
 * middle of the header on a card whose details may take more rows or whose
 * height is its own ("by content"), so it stays by the names however tall
 * the card is: 25px, 26.5px with the years under the name (one value for
 * every card of the view).
 */
export function customCardSpouseLineY(valueLines: CardValueLines, years = false, height: CardHeightMode = 'view'): number | undefined {
    if (valueLines === 1 && height !== 'content') return undefined;
    return years ? CARD_HEAD_LINE_Y_YEARS : CARD_HEAD_LINE_Y;
}

/**
 * The lines whose place shortens (an ellipsis) on the one-row cards of a view
 * laid out with `metrics`: the card says their place in full in a native
 * tooltip (cardLineHtml). Measured as the width is, in the same fonts and
 * grid, so it agrees with what the card draws; texts are already cached by
 * then. The width's cap is in `metrics.cardWidth` already.
 */
export function customCardCutLines<L extends CardLineText>(entries: Iterable<CustomCardEntry<L>>, metrics: CustomCardMetrics,
    measure: MeasureTexts, valueLines: CardValueLines = 1, style: CardLineStyle = 'marks'): Set<L> {
    const cut = new Set<L>();
    for (const [line, r] of customCardRows(entries, metrics, measure, valueLines, style).rows) if (r.cut) cut.add(line);
    return cut;
}

// ============= The Normal card's name on rows (T40) =============

/** The Normal card's height with a name of at most two rows (layout-config.ts CARD_SIZE, index.html .person-card). */
export const NORMAL_CARD_HEIGHT = 64;
/**
 * The Normal card's text column: 188 − 2 × 1 (border) − 2 × 9 (padding) − 34
 * (avatar) − 8 (gap) = 126px; a card without an avatar (a placeholder) has
 * the 34px and the gap back: 168px (index.html .person-card).
 */
export const NORMAL_CARD_NAME_WIDTH = 126;
export const NORMAL_CARD_NAME_WIDTH_BARE = 168;
/** A row of the Normal card's name on rows: 12.5px × 1.15 (index.html .name-fit-2lines). */
export const NORMAL_CARD_NAME_ROW_HEIGHT = 14.375;

/**
 * One Normal card's name, as the card splits it: the given names, the
 * surname, and whether the avatar stands beside it. `textWidth`: the card's
 * text column when the view's cards are not the small ones (spec 096 §2,
 * normalCardTextWidth); absent = by `avatar`, 126 or 168px. `photo`: the
 * size of the avatar the card shows, a photo or the initials (absent: none,
 * or the small one).
 */
export interface NormalCardName {
    given: string;
    surname: string;
    avatar: boolean;
    textWidth?: number;
    photo?: CardPhotoSize;
    /**
     * The view's cards have the photo above the name (spec 176 K2.2), of this
     * size: every card is that box's height (NORMAL_PHOTO_ABOVE_BOX), taller
     * for a name of more than two rows.
     */
    above?: CardPhotoSize;
}

/**
 * The Normal card's text column in a view of a photo size (spec 096 §2,
 * layout-config.ts NORMAL_PHOTO_BOX): beside the avatar 126px in every size (the box
 * grows with the avatar, a photo or the initials alike, spec 103 K2.1); a
 * card without an avatar (a placeholder) the card's width less its border
 * and padding of 9.
 */
export function normalCardTextWidth(view: CardPhotoSize, avatar: boolean, above = false): number {
    // Above the name (spec 176 K2.2) the text takes the narrower card's whole width.
    if (above) {
        const up = NORMAL_PHOTO_ABOVE_BOX[view];
        return up.cardWidth - 2 - 2 * up.padX;
    }
    const box = NORMAL_PHOTO_BOX[view];
    if (!avatar) return box.cardWidth - 2 - 2 * NORMAL_PHOTO_BOX.small.padX;
    return box.cardWidth - 2 - 2 * box.padX - box.avatar - 8;
}

/** The rows of a Normal card's name: the given names' rows, then the surname's. */
export interface NormalCardNameRows {
    given: string[];
    surname: string[];
}

/**
 * The Normal card's name on rows (the step after the two-line one in the
 * screen's name fitting, renderer.ts fitCardNames): the given names on rows
 * of their own, the surname on the next, each wrapped at 12.5px into the text
 * column (wrapCardTexts: after a space, "-", "–" or "/"; a word wider than the
 * column between characters), never shortened. A name that fits its two rows
 * has one row each (none for an empty part). All names in one batch.
 */
export function normalCardNameRows(names: readonly NormalCardName[], measure: MeasureTexts): NormalCardNameRows[] {
    const requests: WrapRequest[] = [];
    for (const n of names) {
        const width = n.textWidth ?? (n.avatar ? NORMAL_CARD_NAME_WIDTH : NORMAL_CARD_NAME_WIDTH_BARE);
        requests.push({ text: n.given, width, maxLines: 0, kind: 'nameSmall' });
        requests.push({ text: n.surname, width, maxLines: 0, kind: 'nameSmall' });
    }
    const wrapped = wrapCardTexts(requests, measure);
    return names.map((_, i) => ({
        given: wrapped[2 * i].rows.map(r => r.text),
        surname: wrapped[2 * i + 1].rows.map(r => r.text),
    }));
}

/** The large Normal card with a photo (spec 096 §2): its height, and where its text block starts and ends below the rows. */
export const NORMAL_LARGE_PHOTO_HEIGHT = 96;
const LARGE_TEXT_TOP = 15;      // the first row of the name, as on the 64px card (D13)
const LARGE_META_ROW = 14;      // the row of the dates
const LARGE_BOTTOM = 9;         // the bottom margin and the border

/**
 * The Normal card's height for its name's rows: the card as it always was
 * (64px) for two rows or fewer, 14.375px more for each row after the second,
 * rounded up to whole pixels (the layout's card height, LayoutConfig.personHeights).
 * With a large photo (spec 096 §2) 96px, the name's rows beside the photo
 * from y = 15 and the dates under them; taller from the fifth row on.
 * A medium photo fits the 64px card: as without one. `above`: the view's
 * photo above the name, of that size (spec 176 K2.2, NORMAL_PHOTO_ABOVE_BOX).
 */
export function normalCardHeight(nameRows: number, photo?: CardPhotoSize, above?: CardPhotoSize): number {
    // The photo above the name (spec 176 K2.2): the box of its size, a name of more
    // than two rows 14.375px taller a row (the text band under the photo grows).
    if (above) {
        const base = NORMAL_PHOTO_ABOVE_BOX[above].cardHeight;
        return nameRows <= 2 ? base : base + Math.ceil((nameRows - 2) * NORMAL_CARD_NAME_ROW_HEIGHT);
    }
    if (photo === 'large') {
        return Math.max(NORMAL_LARGE_PHOTO_HEIGHT,
            LARGE_TEXT_TOP + Math.ceil(nameRows * NORMAL_CARD_NAME_ROW_HEIGHT) + LARGE_META_ROW + LARGE_BOTTOM);
    }
    if (nameRows <= 2) return NORMAL_CARD_HEIGHT;
    return NORMAL_CARD_HEIGHT + Math.ceil((nameRows - 2) * NORMAL_CARD_NAME_ROW_HEIGHT);
}

/**
 * The cards of a view whose name takes more than two rows, or that show a
 * large photo, and their height (normalCardHeight); null when every name fits
 * its two rows and no card has a large photo (the layout then spaces every
 * card by the one 64px height, as before).
 */
export function normalCardHeights<K>(names: ReadonlyMap<K, NormalCardName>, measure: MeasureTexts): Map<K, number> | null {
    const keys = [...names.keys()];
    const rows = normalCardNameRows(keys.map(k => names.get(k)!), measure);
    let out: Map<K, number> | null = null;
    rows.forEach((r, i) => {
        const n = r.given.length + r.surname.length;
        const { photo, above } = names.get(keys[i])!;
        if (n <= 2 && (above || photo !== 'large')) return;
        (out ??= new Map()).set(keys[i], normalCardHeight(n, photo, above));
    });
    return out;
}

/**
 * Where a text's rows were broken: the text between one row and the next (a
 * space when the row broke after one, '' after "-" or inside a word). The
 * screen puts it between the rows' elements, so the name reads whole as text.
 */
export function rowSeparators(text: string, rows: readonly string[]): string[] {
    const out: string[] = [];
    let at = 0;
    rows.forEach((row, i) => {
        const found = text.indexOf(row, at);
        const end = found < 0 ? at : found + row.length;
        if (i > 0) out.push(found < 0 ? '' : text.slice(at, found));
        at = end;
    });
    return out;
}

// ============= Browser: measuring in the card's fonts =============

/** The CSS each kind is set in on the card (index.html, the custom density). */
const KIND_STYLE: Record<CardTextKind, string> = {
    name: 'font: 600 15px var(--font-serif);',
    date: 'font: 500 12px var(--font-sans); font-variant-numeric: tabular-nums;',
    place: 'font: 400 12px var(--font-sans); font-variant-numeric: tabular-nums;',
    label: 'font: 600 12px var(--font-sans); font-variant-numeric: tabular-nums;',
    more: 'font: 600 12px var(--font-sans); font-variant-numeric: tabular-nums;',
    years: 'font: 400 11px var(--font-sans); font-variant-numeric: tabular-nums;',
    nameSmall: 'font: 600 12.5px var(--font-serif);',
    posterTitle: 'font: 600 16px var(--font-serif);',
    posterNote: 'font: 400 12px var(--font-serif);',
};
/** The faces those styles use, to know whether they are loaded yet. */
const KIND_FACES = ['600 15px "Strom Serif"', '500 12px "Instrument Sans"', '400 12px "Instrument Sans"', '600 12px "Instrument Sans"'];

const measured = new Map<string, number>();
let fontsPending: Promise<void> | null = null;
/** Waited for the fonts once: whatever came (a face may fail), measure with what there is. */
let fontsSettled = false;

function fontsReady(): boolean {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fontsSettled || !fonts?.check) return true;
    try {
        return KIND_FACES.every(f => fonts.check(f));
    } catch {
        return true;
    }
}

/**
 * Null when the card fonts are in; otherwise a promise that settles once they
 * load (texts measured before then are not cached and are measured again).
 */
export function cardFontsPending(): Promise<void> | null {
    if (fontsReady()) return null;
    if (!fontsPending) {
        const fonts = document.fonts;
        fontsPending = Promise.all(KIND_FACES.map(f => fonts.load(f).catch(() => [])))
            .then(() => undefined)
            .finally(() => { fontsPending = null; fontsSettled = true; });
    }
    return fontsPending;
}

/** Measure texts in the card's fonts: one hidden batch for the ones not cached yet. */
export const measureCardTexts: MeasureTexts = (kind, texts) => {
    const out = new Map<string, number>();
    const todo: string[] = [];
    for (const t of texts) {
        const hit = measured.get(kind + '\u0000' + t);
        if (hit !== undefined) out.set(t, hit);
        else if (!out.has(t)) { out.set(t, 0); todo.push(t); }
    }
    if (todo.length === 0 || typeof document === 'undefined' || !document.body) return out;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;contain:layout style;';
    const els = todo.map(t => {
        const el = document.createElement('div');
        el.style.cssText = `${KIND_STYLE[kind]}display:block;width:max-content;white-space:pre;letter-spacing:normal;`;
        el.textContent = t;
        host.appendChild(el);
        return el;
    });
    document.body.appendChild(host);
    const cache = fontsReady();
    todo.forEach((t, i) => {
        const width = els[i].getBoundingClientRect().width;
        out.set(t, width);
        if (cache) measured.set(kind + '\u0000' + t, width);
    });
    host.remove();
    return out;
};
