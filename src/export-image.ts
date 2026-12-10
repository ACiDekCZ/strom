/**
 * Poster export — build a clean, self-contained SVG of the currently laid-out
 * tree from the layout result (positions, connections, spouse lines). This is
 * the source of truth for the SVG download, the PNG raster and the tiled PDF.
 *
 * It reads a LayoutResult but never touches the layout engine.
 */

import {
    StromData, LayoutConfig, PartnershipStatus, PersonId, 
    CardPhotoSize, CardPhotoShape, 
} from './types.js';
import { DEFAULT_LAYOUT_CONFIG, personCardHeight, NORMAL_PHOTO_BOX, NORMAL_PHOTO_ABOVE_BOX, NORMAL_PHOTO_ABOVE_PAD } from './layout-config.js';
import { LayoutResult } from './layout/pipeline/types.js';
import { personInitials } from './initials.js';
import { parentRelKind, parentRelDash, connectionDash } from './parent-rel-style.js';
import type { CardLine, CardLineStyle, CardValueLines, CardYearForm } from './card-fields.js';
import { cardYear } from './card-fields.js';
import type { CardStatusClass } from './reliability.js';
import type { StoryMark } from './card-signals.js';
import {
    CARD_MARK_WIDTH, CARD_COLUMN_GAP, CUSTOM_CARD_PAD_X, CARD_ROW_HEIGHT, CARD_DETAIL_GAP, CARD_LABEL_GAP,
    CARD_VALUE_DATE_GAP, CARD_NAME_ROW_HEIGHT, CARD_YEARS_ROW_HEIGHT, CARD_BIRTH_ROW_HEIGHT, CARD_AVATAR_WIDTH, CARD_HEAD_GAP,
    MeasureTexts, CardRow, cardPlaceOffset, cardLinesTop, customCardRows, cardHeadBlock, CARD_STATUS_MARK_ROOM,
    CARD_NAME_MAX_ROWS, normalCardNameRows, NORMAL_CARD_NAME_ROW_HEIGHT, normalCardTextWidth, cardAvatarSize, avatarInitialsSize,
    CARD_PHOTO_ABOVE_GAP,
} from './card-width.js';
import { shownName, shownNameParts, birthNoteText } from './person-name.js';
import { strings } from './strings.js';
import { unionOrderGlyphLift } from './union-order-measure.js';
import type { BranchSet } from './branch-colors.js';
import type { BranchMarker } from './types.js';
import { branchMarkerSvg, branchMarkerDefs, branchTintFill, branchLetters } from './branch-marker-svg.js';
import { isClusterBoundary } from './ged-exporter.js';
import {
    unionOrderBadges, UnionOrderBadge, PillMetrics, estimatePillMetrics, estimateShortPillMetrics, placeUnionOrderPill, viewLineSegments,
    shortPillLabelForm, shortPillNumber, PILL_HEIGHT,
    segmentsNearCard, EDGE_INSET, PillLabel, pillLabelForms, pillLabelWidths, PillSegment, EDGE_GAP, lineLinksOf, lineLinkTabs, LineLinkTab,
} from './marriage-order.js';

/** The subset of a LayoutResult the poster needs (no diagnostics required). */
export type PosterLayout = Pick<LayoutResult, 'positions' | 'connections' | 'spouseLines' | 'omittedEdges'>;

/** Light-theme colors matching the on-canvas card styles. */
// "Letopis" poster palette (parity with the on-screen light theme). Cards are
// the neutral surface with a hairline border; gender is the avatar RING, not a
// card fill. Tree lines use the same muted --line-color as the app.
const COLORS = {
    male: '#5b7f9e',        // avatar ring
    female: '#a1706e',      // avatar ring
    unknown: '#857d6c',     // avatar ring: a sex the records do not give (--unknown)
    placeholderRing: '#b8ae99',
    cardBg: '#fffdf8',
    cardBorder: '#ddd4c2',
    avatarBg: '#f0e9da',
    initials: '#5c5546',
    line: '#b8ae99',
    spouse: '#8a8272',
    text: '#2b2822',
    textLight: '#5c5546',
    textFaint: '#746c5c',
    accent: '#b0703c',      // the ∞ of the marriage-order pill (--accent)
    markBg: '#f6f2ea',      // the status mark's fill (--surface-2)
    storyFold: '#a39880',   // the story's folded corner (--story-fold = --text-ghost)
    printBorder: '#b8ad98',
    footer: '#8a8272',
    background: '#ffffff',
};

const FONT = "'Strom Serif', Georgia, 'Times New Roman', serif";
const PADDING = 40;
/** The footer strip of one row; each further row adds FOOTER_ROW_GAP. */
export const FOOTER_HEIGHT = 44;
/** Between the middles of two footer rows. */
const FOOTER_ROW_GAP = 20;
/** The footer takes at most this many rows; the last ends in "…" when the text goes on. */
const FOOTER_MAX_ROWS = 2;
const FOOTER_SEPARATOR = '  ·  ';

/** Poster geometry/style shared with other poster builders (e.g. the fan). */
export const POSTER_PADDING = PADDING;
export const POSTER_FONT = FONT;
export const POSTER_BG = COLORS.background;

// The lineage markers (spec 112) are drawn by src/branch-marker-svg.ts, shared with other posters.
export { branchStripePath, BRANCH_COLORS, BRANCH_INK, BRANCH_TINT } from './branch-marker-svg.js';

/** The status mark's place (index.html .card-status-mark): 4px above the bottom, 15px in beside a fold, 5px without. */
const STATUS_MARK_H = 12;
const STATUS_MARK_BOTTOM = 4;

/** The status mark's width: two dots (or ✓) inside a 3px padding and the 1px frame, at least 18px. */
function statusMarkWidth(cls: CardStatusClass): number {
    const content = cls === 'cs-p2' || cls === 'cs-p1' || cls === 'cs-import' ? 12 : cls === 'cs-res' ? 5 : cls === 'cs-human' ? 6 : 0;
    return Math.max(18, content + 8);
}

/** The corner of the card-edge marks (the screen's --r-sm, 4 px, on the 1 px hairline's middle). */
const EDGE_PILL_RX = 3.5;

/**
 * The card's status mark (spec 066 P4 §1, §7) as the screen draws it: a 12px
 * pill in the card's bottom-right corner, its frame and glyphs from the
 * screen's light colours — ✓ in a firm frame, two dots full or half, one
 * hollow dot, two hollow dots in a dashed frame (from the family tree), an
 * empty dotted frame (no source). `right`/`bottom`: the card's outer edges.
 */
export function statusMarkSvg(cls: CardStatusClass, right: number, bottom: number, hasFold: boolean): string {
    const w = statusMarkWidth(cls);
    // Inside the card's 1px border, as the absolute mark of the screen.
    const x = right - 1 - (hasFold ? 15 : 5) - w;
    const y = bottom - 1 - STATUS_MARK_BOTTOM - STATUS_MARK_H;
    const frame = cls === 'cs-human' || cls === 'cs-import' ? COLORS.textLight : cls === 'cs-none' ? COLORS.line : COLORS.cardBorder;
    const dash = cls === 'cs-import' ? ' stroke-dasharray="3,2"' : cls === 'cs-none' ? ' stroke-dasharray="1,1.5"' : '';
    const fill = cls === 'cs-none' ? 'none' : COLORS.markBg;
    const ink = cls === 'cs-human' ? COLORS.text : cls === 'cs-none' ? COLORS.textFaint : COLORS.textLight;
    const out = [`<g class="card-status-mark" data-status="${cls}">`,
        `<rect x="${(x + 0.5).toFixed(1)}" y="${(y + 0.5).toFixed(1)}" width="${w - 1}" height="${STATUS_MARK_H - 1}" rx="${EDGE_PILL_RX}" fill="${fill}" stroke="${frame}" stroke-width="1"${dash}/>`];
    const cx = x + w / 2;
    const cy = y + STATUS_MARK_H / 2;
    const dot = (dx: number, on: boolean): string =>
        `<circle cx="${(cx + dx).toFixed(1)}" cy="${cy.toFixed(1)}" r="2" fill="${on ? ink : 'none'}" stroke="${ink}" stroke-width="1"/>`;
    if (cls === 'cs-human') out.push(`<text x="${cx.toFixed(1)}" y="${(cy + 3).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${ink}">✓</text>`);
    else if (cls === 'cs-p2') out.push(dot(-3.5, true), dot(3.5, true));
    else if (cls === 'cs-p1') out.push(dot(-3.5, true), dot(3.5, false));
    else if (cls === 'cs-res') out.push(dot(0, false));
    else if (cls === 'cs-import') out.push(dot(-3.5, false), dot(3.5, false));
    out.push('</g>');
    return out.join('');
}

/**
 * The story's folded corner (spec 066 P4 §6, §7): the card's bottom-right
 * 14px folded over, full for the person's own approved story, a band along
 * the fold for a couple's story alone or a draft. `right`/`bottom`: the
 * card's outer edges; the fold follows the card's 8px corner.
 */
export function storyFoldSvg(story: StoryMark, right: number, bottom: number): string {
    const r = (n: number) => n.toFixed(1);
    if (story.final && story.kind === 'own') {
        return `<g class="card-story"><path d="M${r(right - 14)},${r(bottom)} L${r(right)},${r(bottom - 14)} L${r(right)},${r(bottom - 8)} A8,8 0 0 1 ${r(right - 8)},${r(bottom)} Z" fill="${COLORS.storyFold}"/>`
            + `<line x1="${r(right - 14)}" y1="${r(bottom - 7)}" x2="${r(right - 7)}" y2="${r(bottom - 14)}" stroke="${COLORS.textFaint}" stroke-width="0.6"/></g>`;
    }
    // Hollow: the band between the fold line and a parallel line 4.5px towards the corner.
    return `<g class="card-story hollow"><path d="M${r(right - 14)},${r(bottom)} L${r(right)},${r(bottom - 14)} L${r(right)},${r(bottom - 9.5)} L${r(right - 9.5)},${r(bottom)} Z" fill="${COLORS.storyFold}"/></g>`;
}

/** Spouse-line dash per partnership status (mirror of the renderer). */
function statusDash(status: PartnershipStatus | undefined): { dash?: string; color?: string } {
    switch (status) {
        case 'divorced': return { dash: '8,4', color: '#999999' };
        case 'separated': return { dash: '4,4', color: '#999999' };
        case 'partners': return { dash: '2,2' };
        default: return {};
    }
}

/** Non-biological kind of a child's link (mirror of the renderer). */
function relKind(data: StromData, childId: string) {
    return parentRelKind(data.persons[childId as keyof typeof data.persons]);
}

/**
 * Estimated text width (px) for the export's font stack — close enough to
 * pick a shrink step; textLength clamps whatever estimation misses.
 */
function estWidth(text: string, fontSize: number, bold: boolean): number {
    return text.length * fontSize * (bold ? 0.62 : 0.58);
}

/**
 * Text that FITS a max width like the on-screen cards do: shrink through the
 * same steps the renderer uses, then hard-clamp with textLength so long names
 * can never overflow the card (they used to run across neighbours).
 */
function fittedText(
    text: string, x: number, y: number, maxW: number,
    sizes: number[], bold: boolean, fill: string, anchor: 'middle' | 'start' = 'middle'
): string {
    let fs = sizes[0];
    for (const size of sizes) {
        fs = size;
        if (estWidth(text, size, bold) <= maxW) break;
    }
    const clamp = estWidth(text, fs, bold) > maxW
        ? ` textLength="${maxW.toFixed(0)}" lengthAdjust="spacingAndGlyphs"` : '';
    const weight = bold ? ' font-weight="600"' : '';
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${fs}"${weight} fill="${fill}"${clamp}>${escapeXml(text)}</text>`;
}

/**
 * How far a Compact card's name may be narrowed (textLength) before it is
 * shortened with "…" instead: a name only a little too wide stays whole,
 * a long one is never squeezed unreadable (1110).
 */
export const COMPACT_NAME_MIN_SQUEEZE = 0.9;

/** The Compact card's name as drawn: its text, font size and the width it is drawn at. */
export interface CompactName { text: string; size: number; width: number; squeezed: boolean }

/**
 * The Compact card's name as the screen fits it (renderer.ts fitCardNames):
 * 13px, then 12.5px, then shortened with "…" (the card's ellipsis). A name
 * at most 1/COMPACT_NAME_MIN_SQUEEZE times the room is drawn whole, narrowed
 * to the room. `widths` measures texts at 600 12.5px in the card's serif.
 */
export function fitCompactName(name: string, maxW: number, widths: (texts: string[]) => Map<string, number>): CompactName {
    const w = widths([name]).get(name) ?? 0;
    if (w * 13 / 12.5 <= maxW) return { text: name, size: 13, width: w * 13 / 12.5, squeezed: false };
    if (w <= maxW) return { text: name, size: 12.5, width: w, squeezed: false };
    if (w * COMPACT_NAME_MIN_SQUEEZE <= maxW) return { text: name, size: 12.5, width: maxW, squeezed: true };
    const chars = [...name];
    const cuts: string[] = [];
    for (let n = chars.length - 1; n >= 1; n--) {
        const head = chars.slice(0, n).join('').trimEnd();
        if (head) cuts.push(`${head}…`);
    }
    const cutWidths = widths(cuts);
    for (const text of cuts) {
        const cw = cutWidths.get(text) ?? 0;
        if (cw <= maxW) return { text, size: 12.5, width: cw, squeezed: false };
    }
    const last = cuts[cuts.length - 1] ?? '…';
    return { text: last, size: 12.5, width: maxW, squeezed: (cutWidths.get(last) ?? 0) > maxW };
}

/**
 * The birth surname's row ("roz. Dvořáková") as it fits `maxW`: whole, or
 * shortened with "…" (never squeezed with textLength), or '' when fewer than
 * 4 letters of the surname would show — the screen's rule (fitCardBirths).
 * `width` measures a text in the row's font.
 */
export function fitBirthRow(birth: string, maxW: number, width: (text: string) => number): string {
    const full = birthNoteText(birth);
    if (!full || width(full) <= maxW) return full;
    const head = full.length - birth.length;
    for (let n = birth.length - 1; n >= Math.min(4, birth.length); n--) {
        const text = `${full.slice(0, head + n).trimEnd()}…`;
        if (width(text) <= maxW) return text;
    }
    return '';
}

/**
 * A marriage-order pill (T13) with its left edge at `x`, its top at `y`:
 * "1. ∞ 1866" in an 18px mark — the screen's .union-order-pill (its parts
 * where the screen's measure puts them, a 1px hairline), without its shadow;
 * with the shorter `label` the screen shows where the whole does not fit in
 * its half of the card ("2nd ∞", "2nd"), or the dense spacing's short
 * one ("∞ 2", its parts placed by `m` in the order of its text).
 */
export function unionOrderPillSvg(b: UnionOrderBadge, m: PillMetrics, x: number, y: number, dimmed = false, label: PillLabel = 'full'): string {
    // The dense spacing's short pill ("∞ 2"): its number, the ∞ drawn as the glyph.
    const num = label === 'short' ? shortPillNumber(strings.marriageOrder.short(b.number)) : strings.focus.unionOrdinal(b.number);
    const base = (y + 12.5).toFixed(1);
    const font = `${LINE_FONT} font-size="10" font-weight="600" fill="${COLORS.textLight}"`;
    const parts = [
        `<rect x="${(x + 0.5).toFixed(2)}" y="${(y + 0.5).toFixed(1)}" width="${(m.width - 1).toFixed(2)}" height="17" rx="${EDGE_PILL_RX}" fill="${COLORS.cardBg}" stroke="${COLORS.cardBorder}" stroke-width="1"/>`,
        `<text x="${(x + m.numX).toFixed(2)}" y="${base}" ${font}>${escapeXml(num)}</text>`,
    ];
    if (label !== 'ordinal') {
        // The ∞ lifted level with the digits, as on the screen (T47).
        const glyphBase = (y + 12.5 - unionOrderGlyphLift().ink).toFixed(2);
        parts.push(`<text x="${(x + m.glyphX).toFixed(2)}" y="${glyphBase}" text-anchor="middle" ${LINE_FONT} font-size="11" font-weight="600" fill="${COLORS.accent}">∞</text>`);
    }
    if (b.year && label === 'full') parts.push(`<text x="${(x + m.yearX).toFixed(2)}" y="${base}" ${font}>${escapeXml(b.year)}</text>`);
    return `<g class="union-order-pill" data-union-order="${b.number}" data-person="${escapeXml(b.personId)}" data-toward="${escapeXml(b.towardId)}"${dimmed ? ' opacity="0.5"' : ''}${label !== 'full' ? ` data-label="${label}"` : ''}>${parts.join('')}</g>`;
}

/**
 * The text of a line-link label (a line the layout left out, step 7): the
 * screen's tab as a static label naming the other end ("parents: Jan Novák,
 * Marie Nováková"), shortened with "…" to `maxW` (text width, px).
 */
export function lineLinkLabel(kind: LineLinkTab, names: readonly string[], maxW: number): string {
    const text = (list: string) => kind === 'linkParents' ? strings.focus.linkPosterParents(list)
        : kind === 'linkChild' ? strings.focus.linkPosterChild(list) : strings.focus.linkPosterChildren(list);
    const full = text(names.join(', '));
    if (estWidth(full, 10, true) <= maxW) return full;
    for (let n = full.length - 1; n > 1; n--) {
        const cut = `${full.slice(0, n).trimEnd()}…`;
        if (estWidth(cut, 10, true) <= maxW) return cut;
    }
    return full.slice(0, 1) + '…';
}

/** A line-link label's pill (the screen's tab look, no glyph, no shadow): its left edge at `x`, its top at `y`. */
export function lineLinkPillSvg(text: string, personId: string, x: number, y: number, dimmed = false): { svg: string; width: number } {
    const width = estWidth(text, 10, true) + 16;
    const svg = `<g class="line-link-pill" data-person="${escapeXml(personId)}"${dimmed ? ' opacity="0.5"' : ''}>`
        + `<rect x="${(x + 0.5).toFixed(2)}" y="${(y + 0.5).toFixed(1)}" width="${(width - 1).toFixed(2)}" height="17" rx="${EDGE_PILL_RX}" fill="${COLORS.cardBg}" stroke="${COLORS.cardBorder}" stroke-width="1"/>`
        + `<text x="${(x + 8).toFixed(2)}" y="${(y + 12.5).toFixed(1)}" ${LINE_FONT} font-size="10" font-weight="600" fill="${COLORS.textLight}">${escapeXml(text)}</text></g>`;
    return { svg, width };
}

/** Whether a pill (absolute box) lies on one of the lines. */
function pillHitsLine(x: number, y: number, w: number, h: number, segments: ReadonlyArray<PillSegment>): boolean {
    return segments.some(s => Math.max(s.x1, s.x2) >= x - 2 && Math.min(s.x1, s.x2) <= x + w + 2
        && Math.max(s.y1, s.y2) >= y - 2 && Math.min(s.y1, s.y2) <= y + h + 2);
}

export interface SvgBounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
}

export interface PosterOptions extends PosterFooterMeta {
    /** Footer title (tree name). */
    treeName?: string;
    /** Footer date/subtitle. */
    dateLabel?: string;
    /** Footer view label (e.g. "Family — from Jan Novák (depth 3/3)"). */
    viewLabel?: string;
    config?: LayoutConfig;
    /**
     * The card density the layout was made for (the size is `config`'s):
     * compact = the name only, centred in the whole card; normal (default) =
     * the avatar, the name and the years. The cards of details (Detailed,
     * Register, Custom) are drawn from `cardLines`.
     */
    cardDensity?: 'compact' | 'normal';
    /**
     * The lineage of each marked person (src/branch-colors.ts classifyBranches;
     * both ancestral lines at once for pedigree collapse, R4). Absent or null:
     * no markers.
     */
    branchMap?: Map<string, BranchSet> | null;
    /** The marker's shape from Settings (spec 112 R1); default arc. 'none' draws no shape (the tint may still fill the card). */
    branchMarker?: BranchMarker;
    /** The marked cards' ground in their line's tint (Settings, R1). */
    branchTint?: boolean;
    /** Two same-gender parents (R5): the tag's letters are 1 and 2. */
    branchNumbered?: boolean;
    /** Persons drawn with the † marker. */
    deceasedSet?: Set<string>;
    /**
     * "Leave out the living" (spec 151 P2): these people's cards drawn empty —
     * the outline only, no name, no avatar, no years, no marks.
     */
    blankIds?: ReadonlySet<string>;
    /**
     * Context-only persons drawn de-emphasized (opacity 0.5), matching the
     * on-screen `indirect` class in the descendants / family views.
     */
    dimmedIds?: Set<string>;
    /**
     * The custom card density (src/card-fields.ts): each person's lines. When
     * set, a card is the avatar and the name on one row and these lines under
     * them, at the size in `config` — what the screen shows.
     */
    cardLines?: Map<string, PosterCardLine[]>;
    /** The custom card's date column (the view's longest ordinary date, src/card-width.ts); a longer date is drawn on its own. */
    cardDateColumn?: number;
    /**
     * Rows a custom card's detail may take (src/card-fields.ts `lines`): 1
     * (default) shortens it to one row, 2 to two rows, 0 shows it whole; the
     * rows are the screen's (src/card-width.ts customCardRows).
     */
    cardValueLines?: CardValueLines;
    /**
     * Rows a custom card's name may take when details may wrap
     * (src/card-width.ts cardNameMaxRows): 2 (default, the Register and
     * Custom cards, the last ends in "…"), 0 the whole name (the Detailed
     * card, T40).
     */
    cardNameMaxRows?: CardValueLines;
    /** The custom card's line style: marks (default) or labels (the event's word before the value). */
    cardStyle?: CardLineStyle;
    /** Labels style: the label column (the view's longest label, src/card-width.ts). */
    cardLabelColumn?: number;
    /** The years under the name per person (the option "Years under the name"; src/card-fields.ts cardYears). */
    cardYears?: Map<string, string>;
    /**
     * Text widths in the card's fonts (the screen measures them); estimated
     * when absent. The Normal card wraps its name on rows by them (T40).
     */
    measureCardTexts?: MeasureTexts;
    /**
     * @font-face rules of the app's fonts (src/poster-fonts.ts), embedded so
     * the SVG and the PNG made from it draw in the screen's fonts.
     */
    fontFaceCss?: string;
    /**
     * The data the marriage-order pills are numbered from (T13): the app's
     * own, where `data` is a privacy-filtered copy that may leave a wedding
     * date out — the numbers stay the screen's, the years shown are `data`'s.
     */
    orderData?: StromData;
    /** The person in focus: decides whose marriage a pill counts when both partners have several (T13). */
    focusId?: string | null;
    /**
     * The pill measured as the screen draws it (src/union-order-measure.ts);
     * estimated when absent. `glyph` false: the ordinal alone; `short`: the
     * dense spacing's short pill ("∞ 2", its whole text in `ordinal`).
     */
    measureUnionOrderPill?: (ordinal: string, year: string, glyph?: boolean, short?: boolean) => PillMetrics;
    /**
     * The card marks the image carries (spec 066 P4 §7), per person as the
     * screen shows them: the status mark of sources and reliability and the
     * story's folded corner, each only when its switch in Settings → Show on
     * card is on. Absent: none (the family book's tree page).
     */
    cardMarks?: Map<string, PosterCardMarks>;
    /**
     * The photo on the card (spec 096), as the screen draws it: `size` the
     * view's photo size (the chosen one when someone laid out has an avatar,
     * else small: the layout's card box was made for it), `shape` the
     * photo's and the initials' shape. `photoIds`: the people laid out with
     * the avatar of that size, a photo or the initials (spec 103 K2.1; absent:
     * everyone with an avatar); a living-privacy mode takes the photo from the
     * data drawn, and such a card keeps its box, its initials in the photo's
     * place. `above`: the photo above the name (spec 176 K2.2), `hidden`: no
     * photo on any card (K2.1). Absent: small and a circle beside the name,
     * the card as it always was.
     */
    cardPhoto?: PosterCardPhoto;
}

/** The photo on the card in the image (PosterOptions.cardPhoto). */
export interface PosterCardPhoto {
    size: CardPhotoSize;
    shape: CardPhotoShape;
    photoIds?: ReadonlySet<string>;
    /** The photo above the name (spec 176 K2.2): the layout's cards were made for it. */
    above?: boolean;
    /** No photo on the cards (spec 176 K2.1): no avatar, the text in the whole card. */
    hidden?: boolean;
}

/**
 * The rounded square's radius by the avatar's size (index.html, spec 096 §5):
 * the cards of details 30 / 44 / 72px, the Normal card 34 / 48 / 80px.
 */
export const ROUNDED_AVATAR_RADIUS: Readonly<Record<number, number>> = { 30: 4, 34: 5, 44: 6, 48: 7, 72: 10, 80: 12 };

/**
 * An avatar of `size` px centred on (cx, cy): the photo clipped to the shape
 * with the gender ring over it, or the initials on the avatar's ground inside
 * the ring. The circle is drawn as it always was (the image unchanged by default).
 */
function avatarSvg(a: {
    cx: number; cy: number; size: number; shape: CardPhotoShape; ring: string; stroke: number;
    photo?: string; clipId: string; initials: string; initialsSize: number;
}): string[] {
    const r = a.size / 2;
    // The initials' baseline: 4px below the middle at 11–12px, in proportion at a larger size.
    const baseline = a.initialsSize <= 12 ? 4 : a.initialsSize * 0.35;
    const outline = (attrs: string): string => a.shape === 'rounded'
        ? `<rect x="${(a.cx - r).toFixed(1)}" y="${(a.cy - r).toFixed(1)}" width="${a.size}" height="${a.size}" rx="${ROUNDED_AVATAR_RADIUS[a.size] ?? 5}"${attrs}/>`
        : `<circle cx="${a.cx.toFixed(1)}" cy="${a.cy.toFixed(1)}" r="${r}"${attrs}/>`;
    if (a.photo) {
        return [
            `<clipPath id="${a.clipId}">${outline('')}</clipPath>`,
            `<image href="${escapeXml(a.photo)}" x="${(a.cx - r).toFixed(1)}" y="${(a.cy - r).toFixed(1)}" width="${a.size}" height="${a.size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${a.clipId})"/>`,
            outline(` fill="none" stroke="${a.ring}" stroke-width="${a.stroke}"`),
        ];
    }
    return [
        outline(` fill="${COLORS.avatarBg}" stroke="${a.ring}" stroke-width="${a.stroke}"`),
        `<text x="${a.cx.toFixed(1)}" y="${(a.cy + baseline).toFixed(1)}" text-anchor="middle" font-size="${a.initialsSize}" font-weight="600" fill="${COLORS.initials}">${escapeXml(a.initials)}</text>`,
    ];
}

/** What a card's bottom-right corner carries in the image. */
export interface PosterCardMarks {
    status?: CardStatusClass;
    story?: StoryMark;
}

/** What the poster needs of a custom card line. */
export type PosterCardLine = Pick<CardLine, 'mark' | 'date' | 'rest' | 'more' | 'wide' | 'place' | 'cause' | 'label' | 'dateLong'>;

/** The font of the custom card's lines (the screen's --font-sans), digits of one width. */
const LINE_FONT = `font-family="'Instrument Sans', -apple-system, 'Segoe UI', sans-serif" style="font-variant-numeric: tabular-nums"`;

/** Widths estimated per character, for a poster built without the screen's measure. */
const estimateCardTexts: MeasureTexts = (kind, texts) => {
    const out = new Map<string, number>();
    for (const t of texts) {
        out.set(t, kind === 'name' ? estWidth(t, 15, true) : kind === 'nameSmall' ? estWidth(t, 12.5, true)
            : kind === 'posterTitle' ? estWidth(t, 16, true)
            : kind === 'label' || kind === 'more' ? estWidth(t, 12, true)
            : kind === 'years' ? estWidth(t, 11, false) : estWidth(t, 12, false));
    }
    return out;
};

/** How a custom card is drawn: its columns, the rows a detail may take, its style. */
interface CustomCardLook {
    dateColumn: number;
    labelColumn: number;
    valueLines: CardValueLines;
    /** Rows the name may take when details may wrap (0: the whole name). */
    nameMaxRows: CardValueLines;
    style: CardLineStyle;
    measure: MeasureTexts;
    /** Widths measured by the screen: texts are drawn at them. */
    exact: boolean;
    /** The card carries the status mark: its last line keeps clear of it, as on screen (CARD_STATUS_MARK_ROOM). */
    statusRoom?: boolean;
}

/**
 * A custom-density card's content (src/card-fields.ts), in the on-screen
 * geometry: 10/12px padding, a 30px avatar and the name (and the years under
 * it) in the header, then 17px rows of 12px text. Marks: the mark in an 11px
 * column, the date, and the place where the view's date column ends
 * (separate texts, so the places of all cards start at one x); a long date
 * takes its row alone and the place starts under it, or, on the one-row
 * card, the place follows it 6px after it. Labels: the
 * event's word in the label column, the value 8px after it (the date, 5px,
 * the place; every row at the value's start). The rows are the screen's (the
 * same wrapping, src/card-width.ts customCardRows), one text a row, 3px
 * between details that may wrap. When details may wrap a long name takes the
 * screen's rows (two at most, or the whole name on the Detailed card, T40);
 * with one row a detail it shrinks to 13px and only then
 * shortens, as on screen. With `exact` (widths measured by the screen) texts
 * are drawn at their measured widths, so the geometry holds in whatever font
 * a viewer sets them.
 */
function customCardSvg(
    person: StromData['persons'][keyof StromData['persons']], pos: { x: number; y: number }, cw: number,
    lines: PosterCardLine[], ring: string, clipId: string, years: string, look: CustomCardLook,
    photo?: CardPhotoSize, shape: CardPhotoShape = 'circle', photoPlace: { above?: boolean; hidden?: boolean } = {},
): string {
    const { dateColumn, labelColumn, valueLines, nameMaxRows, style, measure, exact, statusRoom } = look;
    const out: string[] = [];
    const left = pos.x + CUSTOM_CARD_PAD_X;
    const right = pos.x + cw - CUSTOM_CARD_PAD_X;
    const name = shownName(person, '?');
    const birth = shownNameParts(person, '?').birthNote;
    const birthRow = birthNoteText(birth);
    const metrics = { cardWidth: cw, dateColumn, ...(style === 'labels' ? { labelColumn } : {}) };
    // No photo (spec 176 K2.1): no avatar, as a placeholder; above the name (K2.2): the avatar on its own row.
    const hasAvatar = !person.isPlaceholder && !photoPlace.hidden;
    const above = hasAvatar && !!photoPlace.above;
    const entry = { name, avatar: hasAvatar, lines, ...(years ? { years } : {}), ...(birthRow ? { birth: birthRow } : {}),
        ...(photo ? { photo } : {}), ...(above ? { above: true } : {}) };
    let { rows, heads } = customCardRows([entry], metrics, measure, valueLines, style, nameMaxRows);
    // The last line clear of the status mark, as the screen wraps it, unless that
    // takes a row more than the card was laid out with (then it stays as it was).
    if (statusRoom && lines.length > 0) {
        const kept = customCardRows([{ ...entry, lastLineReserve: CARD_STATUS_MARK_ROOM }], metrics, measure, valueLines, style, nameMaxRows);
        const count = (r: typeof rows) => lines.reduce((n, l) => n + Math.max(1, r.get(l)?.rows.length ?? 0), 0);
        if (count(kept.rows) === count(rows)) ({ rows, heads } = kept);
    }
    const head = heads[0];
    let textX = left;
    // Above the name: the header's text under the avatar, centred in the card's width.
    let textTop = pos.y + 10;
    if (hasAvatar) {
        // A medium or large avatar (spec 096 §3; a photo or the initials, spec 103 K2.1):
        // 44 / 72px at the header's top left, a 2px ring; above the name centred on top.
        const size = photo ? cardAvatarSize(photo) : CARD_AVATAR_WIDTH;
        const cx = above ? pos.x + cw / 2 : left + size / 2;
        // The small avatar where a one-row name puts it (the middle of that header), however many rows the name takes (T39).
        const cy = photo || above ? pos.y + 10 + size / 2 : pos.y + 10 + Math.min(head.block, cardHeadBlock(1, !!head.years)) / 2;
        out.push(...avatarSvg({
            cx, cy, size, shape, ring, stroke: photo ? 2 : 1.5, clipId, photo: person.photo,
            initials: personInitials(person.firstName, shownNameParts(person, '', false).surname) || '?',
            initialsSize: photo ? avatarInitialsSize(size) : 11,
        }));
        if (above) textTop = pos.y + 10 + size + CARD_PHOTO_ABOVE_GAP;
        else textX = left + size + CARD_HEAD_GAP;
    }
    const nameRoom = right - textX;
    // Above the name the texts stand in the middle of the card.
    const tx = above ? left + nameRoom / 2 : textX;
    const anchor = above ? ' text-anchor="middle"' : '';
    // The name's rows and the years, as a block in the middle of the header; a 15px text's baseline 14.5px into its 19px row.
    // Beside a medium or large photo the block keeps the place it has beside the small avatar (D13: the header's top).
    const birthH = head.birth ? CARD_BIRTH_ROW_HEIGHT : 0;
    const textBlock = above ? head.block - (textTop - pos.y - 10)
        : photo ? cardHeadBlock(head.name.length, !!head.years, !!head.birth) : head.block;
    const blockTop = textTop + (textBlock - CARD_NAME_ROW_HEIGHT * head.name.length - birthH - (head.years ? CARD_YEARS_ROW_HEIGHT : 0)) / 2;
    if (valueLines === 1) {
        const nameAt15 = measure('name', [name]).get(name) ?? 0;
        let fs = 15;
        for (const size of [15, 14, 13]) {
            fs = size;
            if (nameAt15 * size / 15 <= nameRoom) break;
        }
        // Measured in the screen's font, the name is drawn at that width: a viewer
        // that sets it in another (wider) font still keeps it inside the card.
        const nameW = Math.min(nameAt15 * fs / 15, nameRoom);
        const clamp = exact && nameW > 0
            ? ` textLength="${nameW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
            : nameAt15 * fs / 15 > nameRoom ? ` textLength="${nameRoom.toFixed(0)}" lengthAdjust="spacingAndGlyphs"` : '';
        out.push(`<text x="${tx.toFixed(1)}" y="${(blockTop + 14.5).toFixed(1)}"${anchor} font-size="${fs}" font-weight="600" fill="${COLORS.text}"${clamp}>${escapeXml(name)}</text>`);
    } else {
        // The rows the screen draws (two at most, or all of the Detailed card's), each at its measured width.
        const widths = measure('name', head.name);
        head.name.forEach((row, i) => {
            const w = Math.min(widths.get(row) ?? 0, nameRoom);
            const clamp = exact && w > 0 ? ` textLength="${w.toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
                : (widths.get(row) ?? 0) > nameRoom ? ` textLength="${nameRoom.toFixed(0)}" lengthAdjust="spacingAndGlyphs"` : '';
            out.push(`<text class="card-name-row" x="${tx.toFixed(1)}" y="${(blockTop + CARD_NAME_ROW_HEIGHT * i + 14.5).toFixed(1)}"${anchor} font-size="15" font-weight="600" fill="${COLORS.text}"${clamp}>${escapeXml(row)}</text>`);
        });
    }
    // The 11px years 10.5px into their 14px row, under the name.
    const pin = (w: number): string => exact && w > 0 ? ` textLength="${w.toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : '';
    // The birth surname 10.5px into its 14px row under the name: shortened, never squeezed.
    const birthText = head.birth ? fitBirthRow(birth, nameRoom, t => measure('years', [t]).get(t) ?? 0) : '';
    if (birthText) {
        const y = blockTop + CARD_NAME_ROW_HEIGHT * head.name.length + 10.5;
        out.push(`<text class="card-birth" x="${tx.toFixed(1)}" y="${y.toFixed(1)}"${anchor} font-size="11" fill="${COLORS.textFaint}" ${LINE_FONT}>${escapeXml(birthText)}</text>`);
    }
    if (head.years) {
        const w = Math.min(measure('years', [head.years]).get(head.years) ?? 0, nameRoom);
        const y = blockTop + CARD_NAME_ROW_HEIGHT * head.name.length + birthH + 10.5;
        out.push(`<text class="card-years" x="${tx.toFixed(1)}" y="${y.toFixed(1)}"${anchor} font-size="11" fill="${COLORS.textLight}"${pin(w)} ${LINE_FONT}>${escapeXml(head.years)}</text>`);
    }

    const labels = style === 'labels';
    const dateX = left + CARD_MARK_WIDTH + CARD_COLUMN_GAP;
    const valueX = left + labelColumn + CARD_LABEL_GAP;
    // The date and the place at their measured widths: in another font the
    // date still ends before the place's column and a shortened place inside the card.
    const detailGap = valueLines === 1 ? 0 : CARD_DETAIL_GAP;
    let top = pos.y + cardLinesTop(head.block);
    const place = (text: string, x: number, y: string): string => {
        const w = measure('place', [text]).get(text) ?? 0;
        return `<text class="card-line-place" x="${x.toFixed(1)}" y="${y}" font-size="12" fill="${COLORS.textLight}"${pin(Math.min(w, right - x))} ${LINE_FONT}>${escapeXml(text)}</text>`;
    };
    // A row of the place column: its text, then the "+1" right after it, at 600 (as on screen).
    const placeRow = (row: CardRow, x: number, y: string): string => {
        const out: string[] = [];
        if (row.text.trim()) out.push(place(row.text, x, y));
        if (row.tail) {
            const tx = x + (row.text ? measure('place', [row.text]).get(row.text) ?? 0 : 0);
            const w = measure('more', [row.tail]).get(row.tail) ?? 0;
            out.push(`<text class="card-line-more" x="${tx.toFixed(1)}" y="${y}" font-size="12" font-weight="600" fill="${COLORS.textLight}" xml:space="preserve"${pin(Math.min(w, right - tx))} ${LINE_FONT}>${escapeXml(row.tail)}</text>`);
        }
        return out.join('');
    };
    const date = (text: string, x: number, y: string): string => {
        const w = measure('date', [text]).get(text) ?? 0;
        return `<text class="card-line-date" x="${x.toFixed(1)}" y="${y}" font-size="12" font-weight="500" fill="${COLORS.text}"${pin(Math.min(w, right - x))} ${LINE_FONT}>${escapeXml(text)}</text>`;
    };
    for (const l of lines) {
        // The text's baseline in its 17px row (12px text).
        const y = (top + 12.5).toFixed(1);
        const drawn = rows.get(l)?.rows ?? [];
        if (labels) {
            if (l.label) {
                const w = measure('label', [l.label]).get(l.label) ?? 0;
                out.push(`<text class="card-line-label" x="${left.toFixed(1)}" y="${y}" font-size="12" font-weight="600" fill="${COLORS.textFaint}"${pin(Math.min(w, labelColumn))} ${LINE_FONT}>${escapeXml(l.label)}</text>`);
            }
            drawn.forEach((row, k) => {
                const rowY = (top + CARD_ROW_HEIGHT * k + 12.5).toFixed(1);
                let x = valueX;
                if (row.date) {
                    out.push(date(row.date, x, rowY));
                    // As the screen sets it: the date's own width, then 5px.
                    x += (measure('date', [row.date]).get(row.date) ?? 0) + CARD_VALUE_DATE_GAP;
                }
                out.push(placeRow(row, x, rowY));
            });
        } else {
            if (l.mark) out.push(`<text x="${(left + CARD_MARK_WIDTH / 2).toFixed(1)}" y="${y}" text-anchor="middle" font-size="12" fill="${COLORS.textFaint}" ${LINE_FONT}>${escapeXml(l.mark)}</text>`);
            if (!l.wide && l.date) out.push(date(l.date, dateX, y));
            // A long date (src/card-width.ts): on one row the place follows it 6px after it;
            // with rows its first row is the date's alone and the place goes on in its column.
            const longOneRow = !!rows.get(l)?.longDate && valueLines === 1;
            const placeX = l.wide ? dateX
                : longOneRow ? dateX + (measure('date', [l.date]).get(l.date) ?? 0) + CARD_COLUMN_GAP
                    : left + cardPlaceOffset(dateColumn);
            drawn.forEach((row, k) => {
                out.push(placeRow(row, placeX, (top + CARD_ROW_HEIGHT * k + 12.5).toFixed(1)));
            });
        }
        top += CARD_ROW_HEIGHT * Math.max(1, drawn.length) + detailGap;
    }
    return out.join('');
}

/** The view a poster prints, as its footer names it. */
export interface PosterView {
    mode: 'family' | 'descendants' | 'fan' | 'timeline';
    /** The fan: ancestors and descendants (else ancestors only), its generations up and down. */
    fanTwoWay?: boolean;
    fanGenerations?: number;
    fanDescGenerations?: number;
    /** The tree of cards: the depth laid out up and down. */
    depthUp?: number;
    depthDown?: number;
}

/**
 * The footer's label of the view ("Fan — ancestors of Jan Novák, 4
 * generations"), naming the focus as `name` gives it; null: a focus left out
 * ("Leave out the living", spec 151 P2) — the view without a name.
 */
export function posterViewLabel(view: PosterView, name: string | null): string {
    const P = strings.poster;
    const up = view.depthUp ?? 0, down = view.depthDown ?? 0;
    const gens = view.fanGenerations ?? 0, desc = view.fanDescGenerations ?? 0;
    switch (view.mode) {
        case 'fan':
            if (view.fanTwoWay) return name === null ? P.viewFanTwoWayNoName(gens, desc) : P.viewFanTwoWay(name, gens, desc);
            return name === null ? P.viewFanNoName(gens) : P.viewFan(name, gens);
        case 'timeline':
            return name === null ? P.viewTimelineNoName : P.viewTimeline(name);
        case 'descendants':
            return name === null ? P.viewDescendantsNoName : P.viewDescendants(name);
        default:
            return name === null ? P.viewFamilyNoName(up, down) : P.viewFamily(name, up, down);
    }
}

/** Fields the shared poster footer needs (a subset of PosterOptions). */
export interface PosterFooterMeta {
    treeName?: string;
    viewLabel?: string;
    dateLabel?: string;
    /**
     * Widths of the footer's texts in the image's fonts ('posterTitle' the
     * tree name, 'posterNote' the rest; the screen measures them); estimated
     * when absent.
     */
    measureFooterTexts?: MeasureTexts;
}

/** The footer as drawn: its text, its rows and its height. */
export interface PosterFooterLayout {
    /** The tree name, then the view label and the date, each after "  ·  ". */
    text: string;
    /** Where the tree name ends in `text` (it is drawn larger and bold). */
    titleEnd: number;
    /** The rows as [start, end) in `text`: one after another, all of it unless `cut`. */
    rows: Array<[number, number]>;
    /** The text did not fit the rows: the last one ends in "…". */
    cut: boolean;
    /** The footer strip's height (0: no footer). */
    height: number;
}

const FOOTER_SPACE = /\s/;
const FOOTER_BREAK_AFTER = /[-–]/;
/** Scripts written without spaces: a row may break between any two of their characters. */
const FOOTER_NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * The footer's rows in an image `width` px wide: one row when the whole text
 * fits between the paddings (as before); otherwise the text wraps onto a
 * second row, after a space, "-" or "–" (between characters where no such
 * break fits, never inside a character: an accent, an emoji or a flag stays
 * whole; between any two CJK characters), and when two rows do not take it,
 * the second ends in "…". Widths come from `meta.measureFooterTexts`.
 */
export function posterFooterLayout(meta: PosterFooterMeta, width: number): PosterFooterLayout {
    const title = meta.treeName ?? '';
    let text = title;
    for (const note of [meta.viewLabel, meta.dateLabel]) if (note) text += (text ? FOOTER_SEPARATOR : '') + note;
    const titleEnd = title.length;
    if (!text) return { text, titleEnd, rows: [], cut: false, height: 0 };
    const measure = meta.measureFooterTexts ?? estimateCardTexts;
    const room = width - 2 * PADDING;
    const len = text.length;

    // The widths of the rows from `a` to each end, `tail` after the row.
    const widths = (a: number, ends: readonly number[], tail = ''): number[] => {
        const parts = ends.map(b => footerRowParts(text, titleEnd, a, b, tail));
        const t = measure('posterTitle', parts.map(p => p[0]).filter(Boolean));
        const n = measure('posterNote', parts.map(p => p[1]).filter(Boolean));
        return parts.map(([x, y]) => (x ? t.get(x) ?? 0 : 0) + (y ? n.get(y) ?? 0 : 0));
    };
    const longestFitting = (a: number, ends: readonly number[], tail = ''): number | undefined => {
        const w = widths(a, ends, tail);
        let best: number | undefined;
        ends.forEach((b, k) => { if (w[k] <= room + 0.01) best = b; });
        return best;
    };
    // Where a row may end: between two characters (never inside one) ...
    const charBreaks = (a: number): number[] => {
        const out: number[] = [];
        for (let i = a + 1; i < len; i++) if (isClusterBoundary(text, i)) out.push(i);
        return out;
    };
    // ... and preferably after a space, "-" or "–", or beside a CJK character.
    const wordBreaks = (a: number): number[] => charBreaks(a).filter(i =>
        (FOOTER_SPACE.test(text[i - 1]) || FOOTER_BREAK_AFTER.test(text[i - 1])) && !FOOTER_SPACE.test(text[i])
        || FOOTER_NO_SPACES.test(text.slice(i - 2, i)) || FOOTER_NO_SPACES.test(text.slice(i, i + 2)));

    const rows: Array<[number, number]> = [];
    let cut = false;
    let a = 0;
    while (a < len) {
        if (widths(a, [len])[0] <= room + 0.01) {
            rows.push([a, len]);
            break;
        }
        if (rows.length === FOOTER_MAX_ROWS - 1) {
            // The last row: as much as fits with "…" after it.
            rows.push([a, longestFitting(a, charBreaks(a), '…') ?? a]);
            cut = true;
            break;
        }
        const chars = charBreaks(a);
        const end = longestFitting(a, wordBreaks(a)) ?? longestFitting(a, chars) ?? chars[0] ?? len;
        rows.push([a, end]);
        a = end;
    }
    const height = FOOTER_HEIGHT + Math.max(0, rows.length - 1) * FOOTER_ROW_GAP;
    return { text, titleEnd, rows, cut, height };
}

/** The footer strip's height in an image `width` px wide (0: no footer). */
export function posterFooterHeight(meta: PosterFooterMeta, width: number): number {
    return posterFooterLayout(meta, width).height;
}

/**
 * A footer row's text in its two fonts: the tree name's part and the rest's,
 * without the spaces at the row's ends, `tail` after the last part.
 */
function footerRowParts(text: string, titleEnd: number, a: number, b: number, tail = ''): [string, string] {
    const row = text.slice(a, b);
    const start = a + (row.length - row.trimStart().length);
    const end = start + row.trim().length;
    const t = text.slice(start, Math.max(start, Math.min(end, titleEnd)));
    const n = text.slice(Math.max(start, titleEnd), Math.max(end, titleEnd));
    return end > titleEnd ? [t, n + tail] : [t + tail, n];
}

/**
 * Shared poster footer: "<tree name>  ·  <view label>  ·  <date>" on the
 * bottom-left. Title, view label and date sit TOGETHER on the left — a lone
 * date in the far-right corner used to force a nearly-empty last print sheet.
 * Within the image's `width` it wraps onto a second row (posterFooterLayout).
 * Returns '' when there is nothing to show. Positioned against `totalHeight`
 * (the poster's full pixel height, footer strip included).
 */
export function posterFooterSvg(meta: PosterFooterMeta, totalHeight: number, width: number): string {
    const layout = posterFooterLayout(meta, width);
    if (layout.rows.length === 0) return '';
    const titleTspan = (t: string): string => `<tspan font-size="16" font-weight="600" fill="${COLORS.text}">${escapeXml(t)}</tspan>`;
    const noteTspan = (t: string): string => `<tspan font-size="12" fill="${COLORS.footer}">${escapeXml(t)}</tspan>`;
    if (layout.rows.length === 1 && !layout.cut) {
        // One row: the parts as they have always been drawn.
        const fy = totalHeight - FOOTER_HEIGHT / 2;
        const parts: string[] = [];
        if (meta.treeName) parts.push(titleTspan(meta.treeName));
        if (meta.viewLabel) parts.push(noteTspan(`${parts.length ? FOOTER_SEPARATOR : ''}${meta.viewLabel}`));
        if (meta.dateLabel) parts.push(noteTspan(`${parts.length ? FOOTER_SEPARATOR : ''}${meta.dateLabel}`));
        return `<text x="${PADDING}" y="${fy.toFixed(1)}" dominant-baseline="middle">${parts.join('')}</text>`;
    }
    const top = totalHeight - layout.height + FOOTER_HEIGHT / 2;
    return layout.rows.map(([a, b], k) => {
        const tail = layout.cut && k === layout.rows.length - 1 ? '…' : '';
        const [t, n] = footerRowParts(layout.text, layout.titleEnd, a, b, tail);
        const y = top + k * FOOTER_ROW_GAP;
        return `<text x="${PADDING}" y="${y.toFixed(1)}" dominant-baseline="middle">${t ? titleTspan(t) : ''}${n ? noteTspan(n) : ''}</text>`;
    }).join('');
}

/**
 * Bounding box of all cards (card top-left..bottom-right) in layout space;
 * each card as tall as its own height (config.personHeights) when it has one.
 */
export function computeBounds(result: PosterLayout, config: LayoutConfig = DEFAULT_LAYOUT_CONFIG): SvgBounds {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [id, pos] of result.positions) {
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + config.cardWidth);
        maxY = Math.max(maxY, pos.y + personCardHeight(config, id));
    }
    if (!isFinite(minX)) {
        minX = minY = maxX = maxY = 0;
    }
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function escapeXml(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function line(x1: number, y1: number, x2: number, y2: number, stroke: string, dash?: string): string {
    const d = dash ? ` stroke-dasharray="${dash}"` : '';
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="1.5"${d}/>`;
}

/**
 * Build a self-contained SVG string for the laid-out tree. Deterministic:
 * cards are emitted in id order. A card is as tall as the person's own
 * height (config.personHeights, the custom card "by content"), else
 * config.cardHeight.
 */
export function buildTreeSvg(data: StromData, result: PosterLayout, options: PosterOptions = {}): string {
    const config = options.config ?? DEFAULT_LAYOUT_CONFIG;
    const cw = config.cardWidth;
    const heightOf = (id: string): number => personCardHeight(config, id as keyof StromData['persons']);
    const bounds = computeBounds(result, config);

    const width = bounds.width + PADDING * 2;
    const footer = posterFooterHeight(options, width);
    const hasFooter = footer > 0;
    const height = bounds.height + PADDING * 2 + footer;
    const ox = -bounds.minX + PADDING;
    const oy = -bounds.minY + PADDING;

    const out: string[] = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(0)}" height="${height.toFixed(0)}" viewBox="0 0 ${width.toFixed(0)} ${height.toFixed(0)}" font-family="${FONT}">`);
    // The app's fonts travel with the image (CDATA: the CSS is not markup).
    if (options.fontFaceCss) out.push(`<defs><style><![CDATA[\n${options.fontFaceCss}\n]]></style></defs>`);
    out.push(`<rect x="0" y="0" width="${width.toFixed(0)}" height="${height.toFixed(0)}" fill="${COLORS.background}"/>`);
    out.push(`<g transform="translate(${ox.toFixed(1)}, ${oy.toFixed(1)})">`);

    // --- Connections (parent -> children bus routing) ---
    out.push('<g class="connections">');
    for (const conn of result.connections) {
        // All children adopted (step/foster): the whole path is dashed, as on
        // screen; with a biological sibling only the drops are.
        const shared = connectionDash(conn.drops.map(d => relKind(data, d.personId)));
        // Stem — down to the CONNECTOR lane, not stemBottomY: lane allocation
        // can place the connector lower (secondary unions in partner chains),
        // and stopping short left visible gaps in the printed lines.
        out.push(line(conn.stemX, conn.stemTopY, conn.stemX, conn.connectorY, COLORS.line, shared));
        if (Math.abs(conn.connectorFromX - conn.connectorToX) > 0.5) {
            // Connector (horizontal), then its drop to the bus lane.
            out.push(line(conn.connectorFromX, conn.connectorY, conn.connectorToX, conn.connectorY, COLORS.line, shared));
            if (Math.abs(conn.connectorY - conn.branchY) > 0.5) {
                out.push(line(conn.connectorToX, conn.connectorY, conn.connectorToX, conn.branchY, COLORS.line, shared));
            }
        } else if (Math.abs(conn.connectorY - conn.branchY) > 0.5) {
            // Stem sits within the bus range — extend it straight to the bus.
            out.push(line(conn.stemX, conn.connectorY, conn.stemX, conn.branchY, COLORS.line, shared));
        }
        // Bus (horizontal branch)
        if (Math.abs(conn.branchRightX - conn.branchLeftX) > 0.5) {
            out.push(line(conn.branchLeftX, conn.branchY, conn.branchRightX, conn.branchY, COLORS.line, shared));
        }
        // Drops to each child (adoptive dashed, step/foster dotted — parity
        // with the on-screen renderer)
        for (const drop of conn.drops) {
            out.push(line(drop.x, drop.topY ?? conn.branchY, drop.x, drop.bottomY, COLORS.line, parentRelDash(relKind(data, drop.personId))));
        }
    }
    out.push('</g>');

    // --- Spouse lines (status-styled, split around intervening cards in
    //     partner chains — same algorithm as the renderer) ---
    out.push('<g class="spouse-lines">');
    const cardGap = 4;
    for (const sl of result.spouseLines) {
        if (Math.abs(sl.xMax - sl.xMin) <= 0.5) continue;
        const partnership = sl.partnershipId ? data.partnerships[sl.partnershipId] : undefined;
        const style = statusDash(partnership?.status);
        const stroke = style.color ?? COLORS.spouse;

        const gaps: { left: number; right: number }[] = [];
        for (const [personId, pos] of result.positions) {
            if (personId === sl.person1Id || personId === sl.person2Id) continue;
            const cardLeft = pos.x;
            const cardRight = pos.x + cw;
            if (cardRight > sl.xMin && cardLeft < sl.xMax) {
                const h = heightOf(personId);
                if (Math.abs(pos.y + h / 2 - sl.y) < h / 2 + 2) {
                    gaps.push({ left: cardLeft - cardGap, right: cardRight + cardGap });
                }
            }
        }
        if (gaps.length === 0) {
            out.push(line(sl.xMin, sl.y, sl.xMax, sl.y, stroke, style.dash));
        } else {
            gaps.sort((a, b) => a.left - b.left);
            let currentX = sl.xMin;
            for (const gap of gaps) {
                if (gap.left > currentX) out.push(line(currentX, sl.y, gap.left, sl.y, stroke, style.dash));
                currentX = Math.max(currentX, gap.right);
            }
            if (currentX < sl.xMax) out.push(line(currentX, sl.y, sl.xMax, sl.y, stroke, style.dash));
        }
    }
    out.push('</g>');

    // --- Cards (id order for deterministic output) ---
    out.push('<g class="cards">');
    let clipCounter = 0;
    // Lineage markers (spec 112): the shape chosen in Settings, the tint, R4 and R5.
    const branchMarker: BranchMarker = options.branchMap ? (options.branchMarker ?? 'arc') : 'none';
    const branchTint = !!options.branchTint && !!options.branchMap;
    const branchDraw = {
        marker: branchMarker,
        compact: !options.cardLines && options.cardDensity === 'compact',
        letters: branchLetters(!!options.branchNumbered),
        nextId: () => `bm${clipCounter++}`,
    };
    const branchDefs = options.branchMap ? branchMarkerDefs(options.branchMap.values(), branchMarker, branchTint) : '';
    if (branchDefs) out.push(branchDefs);
    // The photo on the card (spec 096): a card laid out with a medium or large avatar is drawn
    // with it, a photo or the initials (spec 103 K2.1).
    const photoView = options.cardPhoto?.size ?? 'small';
    const photoShape = options.cardPhoto?.shape ?? 'circle';
    const photoIds = options.cardPhoto?.photoIds;
    // No photo on the cards (spec 176 K2.1); the photo above the name (K2.2).
    const photoHidden = !!options.cardPhoto?.hidden;
    const photoAbove = !photoHidden && !!options.cardPhoto?.above;
    const laidOutWithPhoto = (id: string, p: StromData['persons'][keyof StromData['persons']] | undefined): boolean =>
        photoView !== 'small' && !!p && !p.isPlaceholder && (photoIds ? photoIds.has(id) : true);
    const entries = [...result.positions.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    // The Normal cards' names on one line, measured in one batch: one layout of the page, not one per
    // card (the first poster of a large family view took 10–25 s, verification of 3.30.0, N4).
    const namesAt15 = new Map<string, number>();
    if (options.measureCardTexts && !options.cardLines && options.cardDensity !== 'compact') {
        const names = new Set<string>();
        for (const [personId] of entries) {
            const p = data.persons[personId];
            if (p && !p.isPlaceholder) names.add(shownName(p, '?'));
        }
        if (names.size > 0) for (const [text, w] of options.measureCardTexts('name', [...names])) namesAt15.set(text, w);
    }
    for (const [personId, pos] of entries) {
        const person = data.persons[personId];
        const ch = heightOf(personId);
        const isPlaceholder = person?.isPlaceholder;
        const ring = isPlaceholder ? COLORS.placeholderRing
            : (person?.gender === 'male' ? COLORS.male : person?.gender === 'unknown' ? COLORS.unknown : COLORS.female);

        // Context-only person (step-relative / in-law): dim the whole card group
        // to 50%, matching the on-screen `indirect` de-emphasis (draw parity).
        const dimmed = !!options.dimmedIds?.has(personId);
        if (dimmed) out.push('<g opacity="0.5">');
        // The card's corner (spec 066 P4 §7): the status mark and the story's fold, as the screen shows them.
        const marks = person && !isPlaceholder ? options.cardMarks?.get(personId) : undefined;
        const markCls = marks?.status;
        // Text that could reach the mark ends before it, as on screen (index.html: compact padding-right 36px, a last row 28px).
        const markRoom = markCls ? 28 : 0;

        // "Letopis" card: neutral surface, hairline border (dashed for placeholders).
        // Custom cards are made to be printed: a firmer border on paper.
        const borderDash = isPlaceholder ? ' stroke-dasharray="4,3"' : '';
        const border = options.cardLines ? COLORS.printBorder : COLORS.cardBorder;
        // The lineage (a placeholder carries none, as on screen).
        const branchSet = isPlaceholder || (branchMarker === 'none' && !branchTint) ? undefined : options.branchMap?.get(personId);
        const cardFill = (branchTint && branchTintFill(branchSet)) || COLORS.cardBg;
        if (person && !isPlaceholder && options.blankIds?.has(personId)) {
            // An empty card (spec 151 P2): its place in the tree kept, nothing of the person drawn.
            out.push(`<rect class="card-blank" x="${pos.x.toFixed(1)}" y="${pos.y.toFixed(1)}" width="${cw}" height="${ch}" rx="8" fill="${COLORS.cardBg}" stroke="${border}" stroke-width="1"/>`);
            if (dimmed) out.push('</g>');
            continue;
        }
        out.push(`<rect x="${pos.x.toFixed(1)}" y="${pos.y.toFixed(1)}" width="${cw}" height="${ch}" rx="8" fill="${cardFill}" stroke="${border}" stroke-width="1"${borderDash}/>`);

        // The lineage marker as on screen: the arc, stripe and corner on the card, the tag over its content.
        const branchMarks = branchMarkerSvg(branchSet, { x: pos.x, y: pos.y, w: cw, h: ch }, branchDraw);
        out.push(...branchMarks.under);

        if (person && options.cardLines) {
            out.push(customCardSvg(person, pos, cw, options.cardLines.get(personId) ?? [], ring, `av${clipCounter++}`,
                options.cardYears?.get(personId) ?? '', {
                    dateColumn: options.cardDateColumn ?? 0, labelColumn: options.cardLabelColumn ?? 0,
                    valueLines: options.cardValueLines ?? 1, nameMaxRows: options.cardNameMaxRows ?? CARD_NAME_MAX_ROWS,
                    style: options.cardStyle ?? 'marks',
                    measure: options.measureCardTexts ?? estimateCardTexts, exact: !!options.measureCardTexts,
                    statusRoom: !!markCls,
                }, laidOutWithPhoto(personId, person) ? photoView : undefined, photoShape, { above: photoAbove, hidden: photoHidden }));
        } else if (person && !isPlaceholder && options.cardDensity === 'compact') {
            // Compact: the name only (no avatar, no meta), centred in the whole
            // box at 13px — the screen's 10px side padding inside the border.
            // Beside the mark the name keeps 36px on the right (the screen's padding).
            // A long name is shortened with "…" as on the screen, never squeezed unreadable (1110).
            const nameShift = markCls ? 13 : 0;
            const measure = options.measureCardTexts ?? estimateCardTexts;
            const fit = fitCompactName(shownName(person, '?'), cw - 22 - 2 * nameShift, texts => measure('nameSmall', texts));
            const clamp = fit.squeezed ? ` textLength="${fit.width.toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : '';
            out.push(`<text x="${(pos.x + cw / 2 - nameShift).toFixed(1)}" y="${(pos.y + ch / 2 + 4.5).toFixed(1)}" text-anchor="middle" font-size="${fit.size}" font-weight="600" fill="${COLORS.text}"${clamp}>${escapeXml(fit.text)}</text>`);
        } else if (person && !isPlaceholder) {
            // Avatar: gender-ring circle with a photo or initials (like on
            // screen), 34px (r=17) centred on the card's height; 10px left
            // padding (border + padding) — matches the CSS. A card laid out
            // with a medium or large avatar (spec 096 §2, NORMAL_PHOTO_BOX):
            // the avatar's size and the card's padding of that box, a photo or
            // the initials alike (spec 103 K2.1).
            // No photo on the cards (spec 176 K2.1): no avatar, the text in the card's whole width.
            // The photo above the name (K2.2, NORMAL_PHOTO_ABOVE_BOX): the avatar centred on top,
            // the text centred in the band under it (textTop/textH: the 64px card's text placed so
            // its middle is the band's).
            const photoCard = laidOutWithPhoto(personId, person) || (photoAbove && !!photoIds?.has(personId));
            const box = photoAbove ? NORMAL_PHOTO_ABOVE_BOX[photoView] : NORMAL_PHOTO_BOX[photoCard ? photoView : 'small'];
            const pad = 1 + box.padX;
            const r = box.avatar / 2;
            let contentX = pos.x + pad;
            let textTop = pos.y;
            if (photoAbove) {
                const bandTop = pos.y + NORMAL_PHOTO_ABOVE_PAD.top + box.avatar + NORMAL_PHOTO_ABOVE_PAD.gap;
                const bandH = pos.y + ch - NORMAL_PHOTO_ABOVE_PAD.bottom - bandTop;
                textTop = bandTop + bandH / 2 - 32;
            }
            if (!photoHidden) {
                const cxAv = photoAbove ? pos.x + cw / 2 : pos.x + pad + r;
                const cyAv = photoAbove ? pos.y + NORMAL_PHOTO_ABOVE_PAD.top + r : pos.y + ch / 2;
                out.push(...avatarSvg({
                    cx: cxAv, cy: cyAv, size: box.avatar, shape: photoShape, ring, stroke: 2,
                    photo: person.photo, clipId: person.photo ? `av${clipCounter++}` : '',
                    initials: personInitials(person.firstName, shownNameParts(person, '', false).surname) || '?',
                    initialsSize: photoCard ? avatarInitialsSize(box.avatar) : 12,
                }));
                // Text column right of the avatar (padding + avatar + gap): 125px beside a photo of any size.
                if (!photoAbove) contentX = pos.x + pad + 2 * r + 9;
            }
            const contentW = cw - (contentX - pos.x) - pad;
            const cx = contentX + contentW / 2;
            // The 64px card's text box: the card itself, above the name the one around the band.
            const textH = photoAbove ? 64 : ch;
            // Above the name the dates stay in the middle, clear of the status mark on both sides.
            const metaX = photoAbove ? cx : cx - markRoom / 2;
            const metaW = contentW - (photoAbove ? 2 * markRoom : markRoom);

            const fullName = shownName(person, '?');
            // Meta row: life-year range + place; the range carries the deceased cue.
            // An estimate in words as on the screen's card (spec 178 §17), its short words
            // ("kol. 1855 – př. 1919") when the row is too narrow for them at the smallest size.
            const isDeceasedP = !!options.deceasedSet?.has(personId);
            const yearsOf = (form: CardYearForm): string => {
                const birthY = cardYear(person.birthDate, form);
                const deathY = cardYear(person.deathDate, form);
                if (deathY) return `${birthY || '?'} – ${deathY}`;
                if (birthY) return isDeceasedP ? `${birthY} †` : `* ${birthY}`;
                return isDeceasedP ? '†' : '';
            };
            const metaPlace = person.birthPlace?.trim() || '';
            const metaOf = (form: CardYearForm): string => [yearsOf(form), metaPlace].filter(Boolean).join(' · ');
            const meta = estWidth(metaOf('words'), 9, false) <= metaW ? metaOf('words') : metaOf('short');
            const parts = shownNameParts(person, '?');
            const birthText = parts.birthNote ? fitBirthRow(parts.birthNote, contentW, t => estWidth(t, 11, false)) : '';
            // The name on the screen's rows (renderer.ts fitCardNames, src/card-width.ts
            // normalCardNameRows): given names, then the surname, each wrapped at 12.5px,
            // never shortened. More than two rows: the card was laid out taller for them
            // (T40, config.personHeights).
            const measure = options.measureCardTexts ?? estimateCardTexts;
            // In a view of a medium or large photo the column of its box (src/card-width.ts normalCardTextWidth).
            const split = normalCardNameRows([{ given: parts.given, surname: parts.surname, avatar: !photoHidden,
                ...(photoAbove ? { textWidth: normalCardTextWidth(photoView, true, true) }
                    : photoView === 'small' || photoHidden ? {} : { textWidth: normalCardTextWidth(photoView, true) }) }], measure)[0];
            const nameRows = [...split.given, ...split.surname];
            const wrapped = nameRows.length > 2;
            // One line as the screen fits it (renderer.ts fitCardNamesNow): 15 → 14 → 13px, measured in the
            // screen's font; still too wide, the rows (step 2) — never smaller than the screen's 13px floor.
            const nameAt15 = namesAt15.get(fullName) ?? measure('name', [fullName]).get(fullName) ?? 0;
            const oneLine = wrapped ? undefined : [15, 14, 13].find(fs => nameAt15 * fs / 15 <= contentW);
            if (!wrapped && !birthText && oneLine) {
                // Measured by the screen: drawn at that width (inside the column in any font).
                const nameW = nameAt15 * oneLine / 15;
                const clamp = options.measureCardTexts && nameW > 0 ? ` textLength="${nameW.toFixed(1)}" lengthAdjust="spacingAndGlyphs"` : '';
                out.push(`<text x="${cx.toFixed(1)}" y="${(textTop + 28).toFixed(1)}" text-anchor="middle" font-size="${oneLine}" font-weight="600" fill="${COLORS.text}"${clamp}>${escapeXml(fullName)}</text>`);
                if (meta) {
                    out.push(fittedText(meta, metaX, textTop + 45, metaW, [11, 10, 9], false, COLORS.textLight));
                }
            } else if (oneLine && birthText) {
                out.push(`<text x="${cx.toFixed(1)}" y="${(textTop + 24).toFixed(1)}" text-anchor="middle" font-size="${oneLine}" font-weight="600" fill="${COLORS.text}">${escapeXml(fullName)}</text>`);
                out.push(`<text class="card-birth" x="${cx.toFixed(1)}" y="${(textTop + 38.5).toFixed(1)}" text-anchor="middle" font-size="11" fill="${COLORS.textFaint}">${escapeXml(birthText)}</text>`);
                if (meta) out.push(fittedText(meta, metaX, textTop + 52.5, metaW, [11, 10, 9], false, COLORS.textLight));
            } else {
                // The rows (12.5px, 14.375px a row), then "roz. …" at 11px, then the
                // years only, in 13.5px rows: one block in the middle of the card.
                const smallRow = 13.5;
                const blockH = nameRows.length * NORMAL_CARD_NAME_ROW_HEIGHT + (birthText ? smallRow : 0) + (meta ? smallRow : 0);
                // Beside a large photo (D13): centred on y = 32 as on the 64px card, at least 15px from the top, growing down.
                const top = photoCard && photoView === 'large' && !photoAbove ? pos.y + Math.max(15, 32 - blockH / 2)
                    : textTop + (textH - nameRows.length * NORMAL_CARD_NAME_ROW_HEIGHT - (birthText ? smallRow : 0) - (meta ? smallRow : 0)) / 2;
                const widths = measure('nameSmall', nameRows);
                nameRows.forEach((row, i) => {
                    const w = widths.get(row) ?? 0;
                    // Measured by the screen: drawn at that width (inside the column in any font).
                    const clamp = options.measureCardTexts && w > 0
                        ? ` textLength="${Math.min(w, contentW).toFixed(1)}" lengthAdjust="spacingAndGlyphs"`
                        : w > contentW ? ` textLength="${contentW.toFixed(0)}" lengthAdjust="spacingAndGlyphs"` : '';
                    const y = top + NORMAL_CARD_NAME_ROW_HEIGHT * i + 10.9;
                    out.push(`<text class="card-name-row" x="${cx.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${COLORS.text}"${clamp}>${escapeXml(row)}</text>`);
                });
                let y = top + NORMAL_CARD_NAME_ROW_HEIGHT * nameRows.length + 10;
                if (birthText) {
                    out.push(`<text class="card-birth" x="${cx.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="11" fill="${COLORS.textFaint}">${escapeXml(birthText)}</text>`);
                    y += smallRow;
                }
                const metaYears = estWidth(yearsOf('words'), 10.5, false) <= metaW ? yearsOf('words') : yearsOf('short');
                if (metaYears) out.push(fittedText(metaYears, metaX, y, metaW, [10.5], false, COLORS.textLight));
            }
        }

        if (marks?.story) out.push(storyFoldSvg(marks.story, pos.x + cw + 0.5, pos.y + ch + 0.5));
        if (markCls) out.push(statusMarkSvg(markCls, pos.x + cw + 0.5, pos.y + ch + 0.5, !!marks?.story));
        out.push(...branchMarks.over);

        if (dimmed) out.push('</g>');
    }
    out.push('</g>');

    // --- Marriage-order pills (T13): always whole, the screen's size,
    //     colours and place (placeUnionOrderPill; the image draws no tabs),
    //     no shadow; above the cards they straddle. The dense spacing (D1,
    //     spec 069 §4): as on its screen, the short "∞ 2" on the card's edge
    //     only, never in the row above it, which would reach the bus ---
    const badges = unionOrderBadges(data, result, options.orderData ?? data, (options.focusId ?? null) as PersonId | null);
    if (badges.size > 0) {
        const dense = !!config.dense;
        const measure = (ordinal: string, year: string, glyph: boolean, short: boolean): PillMetrics =>
            options.measureUnionOrderPill ? options.measureUnionOrderPill(ordinal, year, glyph, short)
                : short ? estimateShortPillMetrics(ordinal) : estimatePillMetrics(ordinal, year, glyph);
        const segments = viewLineSegments(result);
        out.push('<g class="union-order-pills">');
        for (const [personId, b] of [...badges.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
            const pos = result.positions.get(personId);
            if (!pos || options.blankIds?.has(personId)) continue;
            // Each label measured: the shorter one where the whole does not fit in its half.
            const forms = dense ? [shortPillLabelForm(strings.marriageOrder.short(b.number))]
                : pillLabelForms(strings.focus.unionOrdinal(b.number), b.year);
            const metrics = forms.map(f => measure(f.ordinal, f.year, f.glyph, !!f.short));
            // The card's 1px border: the screen's corner groups stand 12px inside it.
            const slot = placeUnionOrderPill({
                cardWidth: cw, side: b.side, ...pillLabelWidths(forms, metrics.map(m => m.width)), leftTabs: 0, rightTabs: 0,
                leftInset: 1 + EDGE_INSET, rightInset: 1 + EDGE_INSET,
                segments: segmentsNearCard(segments, pos.x, pos.y, cw),
                edgeOnly: dense,
            });
            if (!slot) continue;
            const m = metrics[forms.findIndex(f => f.label === slot.label)];
            out.push(unionOrderPillSvg(b, m, pos.x + slot.x, pos.y + slot.y, !!options.dimmedIds?.has(personId), slot.label));
        }
        out.push('</g>');
    }

    // --- Line links: a line the layout left out (step 7) — the screen's tab
    //     as a static label under the card, naming the other end; in one row
    //     where a card has two, clear of the lines where there is room ---
    const links = lineLinksOf(result.omittedEdges ?? []);
    if (links.size > 0) {
        const segments = viewLineSegments(result);
        const nameOf = (id: PersonId) => { const p = data.persons[id]; return p ? shownName(p, '?') : '?'; };
        out.push('<g class="line-link-pills">');
        for (const [personId, link] of [...links.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) {
            const pos = result.positions.get(personId);
            if (!pos) continue;
            const kinds = lineLinkTabs(link);
            const inset = 1 + EDGE_INSET;
            const budget = (cw - 2 * inset - EDGE_GAP * (kinds.length - 1)) / kinds.length;
            const texts = kinds.map(k => lineLinkLabel(k, (k === 'linkParents' ? link.parentIds : link.childIds).map(nameOf), budget - 16));
            const widths = texts.map(t => estWidth(t, 10, true) + 16);
            const rowW = widths.reduce((a, w) => a + w, 0) + EDGE_GAP * (kinds.length - 1);
            const below = pos.y + heightOf(personId) + 3;
            // Left, centred or right under the card: the first clear of the lines
            const starts = [pos.x + inset, pos.x + (cw - rowW) / 2, pos.x + cw - inset - rowW];
            // The dense spacing's bus may run 16px under the card (a lane toward
            // it): with no place clear there, the row sits on the card's bottom
            // edge, as the screen's tabs do, before it would cross the line.
            const rows = config.dense ? [below, pos.y + heightOf(personId) - PILL_HEIGHT / 2] : [below];
            let x = starts[0], y = below;
            found: for (const ry of rows) {
                for (const sx of starts) {
                    if (!pillHitsLine(sx, ry, rowW, 18, segments)) { x = sx; y = ry; break found; }
                }
            }
            texts.forEach((t, i) => {
                out.push(lineLinkPillSvg(t, personId, x, y, !!options.dimmedIds?.has(personId)).svg);
                x += widths[i] + EDGE_GAP;
            });
        }
        out.push('</g>');
    }

    out.push('</g>'); // translate

    // --- Footer (tree name · view label · date) ---
    if (hasFooter) {
        out.push(posterFooterSvg(options, height, width));
    }

    out.push('</svg>');
    return out.join('\n');
}

/** A canvas every browser makes (the PNG's usual limit): its side. */
export const PNG_SAFE_SIDE_PX = 15000;
/** The largest canvas a browser makes: its side (Chrome; Firefox 32 767) and its area (all of them). */
export const PNG_MAX_SIDE_PX = 65535;
export const PNG_FIREFOX_SIDE_PX = 32767;
export const PNG_MAX_AREA_PX = 16384 * 16384;
/** A PNG is normally the poster at twice its own resolution. */
export const PNG_SCALE = 2;
/** Below half the poster's size its texts are not readable any more: no PNG then (SVG or PDF instead). */
export const PNG_MIN_SCALE = 0.5;

/**
 * The scales a poster of `widthPx` × `heightPx` is drawn to a PNG at, to be
 * tried in this order (a browser that cannot make the canvas gives an empty
 * image: the next one is tried). Twice its size within the usual limit;
 * a larger poster as large as fits that limit, and when that is below its
 * own size, first at its own size or as large as the largest canvas holds
 * (Chrome's, then Firefox's), then within the usual limit. Never below the
 * readable PNG_MIN_SCALE: no scale at all for a poster too large for a PNG
 * (an empty file before, verification of 3.30.0, N3).
 */
export function posterPngScales(widthPx: number, heightPx: number): number[] {
    if (!(widthPx > 0 && heightPx > 0)) return [];
    const safe = Math.min(PNG_SAFE_SIDE_PX / widthPx, PNG_SAFE_SIDE_PX / heightPx);
    if (safe >= PNG_SCALE) return [PNG_SCALE];
    if (safe >= 1) return [safe];
    const area = Math.sqrt(PNG_MAX_AREA_PX / (widthPx * heightPx));
    const within = (side: number) => Math.min(1, side / widthPx, side / heightPx, area);
    const scales = [within(PNG_MAX_SIDE_PX), within(PNG_FIREFOX_SIDE_PX), safe].filter(scale => scale >= PNG_MIN_SCALE);
    return scales.filter((scale, i) => scales.indexOf(scale) === i);
}
