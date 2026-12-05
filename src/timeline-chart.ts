/**
 * Timeline chart SVG builder: turns a TimelineModel (see src/timeline.ts) into
 * an SVG string, in two modes:
 *   - 'screen': byte-identical to the on-canvas renderer output — relies on the
 *     page CSS classes in index.html and uses <foreignObject> HTML labels for
 *     the name column (ellipsis, flex layout).
 *   - 'poster': self-contained — embeds explicit light-theme colours and draws
 *     names as plain <text> (no <foreignObject>, no CSS variables) so the SVG
 *     stands alone in a browser, in Inkscape and when rasterised to PNG.
 *
 * buildTimelinePosterSvg wraps the FULL timeline (every row, the entire time
 * range — not the on-screen scroll viewport) on a white canvas with the shared
 * poster footer. Pure: no DOM access, the renderer wires the container.
 */

import {
    TimelineModel, TimelineRow, TimelineEvent, TimelineHistory, TimelineHistoryItem, TimelineSharedMark, TimelineLocalItem,
    TimelineAxis, TimelineDetailLevel,
    yearToFraction, viewFraction, axisTicks, axisLabelStep, clusterTimelineHistory, timelineHistoryYears,
    timelineClusterKind, timelineClusterKinds, timelinePeriodTracks, timelineHistoryRowState, timelineFilterKindCount,
    layoutTimelineLocal, timelineDetailLevel, placeTimelineLabels,
} from './timeline.js';
import { strings } from './strings.js';
import { formatFlexDate } from './dates.js';
import { historyKindSvg } from './history-symbols.js';
import { graphemes } from './text-clip.js';
import { labelYears, posterLabelW, type TimelineLabelPlan } from './timeline-names.js';
import {
    posterFooterSvg, posterFooterHeight, PosterFooterMeta, POSTER_PADDING, POSTER_FONT, POSTER_BG,
} from './export-image.js';
import type { BranchSet } from './branch-colors.js';
import type { BranchMarker } from './types.js';
import { branchSignLines, branchSignWidth, branchSignsHtml, branchSignsSvg } from './branch-sign.js';
import { branchLetters, branchMarkerDefs } from './branch-marker-svg.js';
import { branchLineText } from './branch-marker-attrs.js';

/**
 * The lineage signs before the names (spec 112 §3): the marker chosen in the
 * settings and each person's lines relative to the focused person
 * (classifyBranches). The life bar keeps the sex's colour.
 */
export interface TimelineBranchSigns {
    marker: BranchMarker;
    /** R5: two same-gender parents — the tag's letters are 1 and 2, the words "first / second parent's line". */
    numbered: boolean;
    lines: ReadonlyMap<string, BranchSet>;
}

/** The gap between the signs' slot and the name (px). */
const SIGN_NAME_GAP = 6;

/** Axis-label band above the rows, and the right-hand plot padding. */
const TOP = 40;
/** The ruler's height over the rows (the years' labels): a click on it pins a year, a drag on it cuts a slice (spec 128 §8, §9). */
export const TIMELINE_RULER_H = TOP;
const PAD_R = 16;
/**
 * Fallback life-bar colours — the light-theme `--male` / `--female` token
 * values. Callers pass resolved colours (screen: the `var(--male/--female)`
 * tokens directly; poster: hex read via getComputedStyle at export time);
 * these apply only when a caller supplies none.
 */
const FALLBACK_MALE = '#5b7f9e';
const FALLBACK_FEMALE = '#a1706e';
const FALLBACK_UNKNOWN = '#857d6c';

/**
 * Light-theme timeline colours as concrete values, mirroring the `.tl-*` rules
 * in index.html at their light values (and the print overrides used by the
 * DÁVKA-9 timeline print). Emitted inside the poster SVG so it renders
 * identically without the app stylesheet.
 */
const TIMELINE_LIGHT_STYLE =
    '.tl-grid{stroke:#e2e2e2;stroke-width:1}'
    + '.tl-grid--minor{stroke:#efefef}'
    + '.tl-cut{fill:none;stroke:#999;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}'
    + '.tl-tick{fill:#666;font-size:11px}'
    + '.tl-dot{fill:#444}'
    + '.tl-dot-wedding{fill:#fff;stroke:#d4a017;stroke-width:2}'
    + '.tl-arrow{fill:#aaa}'
    + '.tl-name-txt{fill:#222;font-size:12px}'
    + '.tl-yr-txt{fill:#999;font-size:11px}'
    + '.timeline-bar.focused .tl-bar-rect{stroke:#3f6b4f;stroke-width:2.5}'
    + '.tl-shared-mark{fill:#3f6b4f;opacity:.9}'
    + '.tl-shared-link{stroke:#3f6b4f;stroke-width:2;opacity:.5}'
    + '.tl-shared-label{fill:#2f5a3f;font-size:11.5px;font-weight:600;paint-order:stroke;stroke:#fff;stroke-width:3px;stroke-linejoin:round}';

export interface TimelineSvgOptions {
    /** Escape function for text content (renderer supplies its own). */
    esc: (t: string) => string;
    /** Total SVG width in px. */
    width: number;
    /** Row height in px. */
    rowH: number;
    /** Name-column width in px. */
    labelW: number;
    /** 'screen' uses CSS classes + foreignObject; 'poster' is self-contained. */
    mode: 'screen' | 'poster';
    /** Focused person's row gets the focus stroke. */
    focusId?: string | null;
    /** Search highlight/dim (screen only; the poster never dims content). */
    highlightIds?: ReadonlySet<string> | null;
    /** Male life-bar fill. Screen: 'var(--male)'. Poster: resolved hex. */
    maleColor?: string;
    /** Female life-bar fill. Screen: 'var(--female)'. Poster: resolved hex. */
    femaleColor?: string;
    /** Life-bar fill for a sex the records do not give. Screen: 'var(--unknown)'. Poster: resolved hex. */
    unknownColor?: string;
    /** A phone's narrow layout: the history row 26 px, its clusters 22 px apart. */
    narrow?: boolean;
    /** A shared mark's label width in px as drawn (screen: measured in the page's font); default an estimate. */
    measureLabel?: (text: string) => number;
    /** Lineage signs before the names (spec 112); absent or the marker off: none. */
    branches?: TimelineBranchSigns | null;
    /**
     * The window's selection highlighted (spec 098 §11a, screen only): its
     * rows framed (`evidence-hit`), the others dimmed (`evidence-dim`).
     */
    selection?: ReadonlySet<string> | null;
    /**
     * Only the rows `from` ≤ i < `to` drawn (a long timeline draws the rows
     * in view and a margin); the height, the axis and the grid stay the
     * whole timeline's. Absent: every row.
     */
    rowWindow?: { from: number; to: number } | null;
    /**
     * The row whose detail is open (spec 128 §1, screen only): `height` px tall,
     * its name with `meta` under it, the life chart (`chartHtml`) below its line.
     */
    openRow?: TimelineOpenRow | null;
    /**
     * Copies of rows pinned on top, under the history row (the focused person,
     * spec 128 §6; screen only): drawn whatever the window, a row height each.
     */
    pinnedIds?: readonly string[];
    /**
     * The years shown (spec 128 §7 zoom, §9 a poster of the slice): the rows'
     * lines past it are clipped at the plot's edges with a chevron; absent:
     * the model's whole axis.
     */
    view?: TimelineAxis | null;
    /**
     * How much the rows say (spec 128 §7): absent, from the pixels per year
     * (timelineDetailLevel); 'dots' while a gesture is on. The poster never
     * labels its dots.
     */
    detail?: TimelineDetailLevel;
    /** An event label's width in px as drawn (10.5 px); default an estimate. */
    measureEvent?: (text: string) => number;
    /**
     * The row the keyboard stops at (spec 128 §10, screen only): `tabindex="0"`,
     * the others -1 (one stop for the rows, ↑ / ↓ between them). Absent: the first row.
     */
    kbdId?: string | null;
    /** The detail's panel (the open row's `aria-controls`, spec 128 §10). */
    detailPanelId?: string;
    /**
     * The years' ruler and the pinned rows again in a layer of their own
     * (`g.tl-sticky`, spec 128 §6, screen only): hidden until the renderer
     * moves it under the view's bar while the rows scroll.
     */
    sticky?: boolean;
    /**
     * A person's family on the axis (spec 164 §4, screen only): the time each
     * relative shared with the person X — their line pale but for the years
     * shared, a note beside it (a phone: under the name), X's birth and end as
     * lines across the plot.
     */
    shared?: TimelineSharedTime | null;
    /**
     * The name column's plan (DEV osa-jmena §1–§3, screen only): each row's
     * lines and the small line under them; absent: the name and its years on
     * one line, cut by CSS.
     */
    labels?: TimelineLabelPlan | null;
}

/** A person's family on the axis (spec 164 §4): the person and each relative's relation and shared time. */
export interface TimelineSharedTime {
    /** The person X the family is of. */
    xId: string;
    /** Each relative: the relation to X, the shared time in short ('' none: a protected living person, no birth year). */
    byId: ReadonlyMap<string, { rel: string; text: string }>;
}

/** The note beside a relative's line (spec 164 §4): 11 px, an estimate from the 10.5 px event labels. */
const WITH_FS = 11;

/** The plot's clip of a zoomed axis (spec 128 §7): the lines end at its edges. */
const CLIP_ID = 'tl-clip';
const CLIP_AXIS_ID = 'tl-clip-axis';

/** Wrap a zoomed axis' plot content: clipped at the plot, moved as one by a drag (`.tl-pan`). */
function panGroup(inner: string, zoomed: boolean, clip = CLIP_ID): string {
    if (!zoomed || !inner) return inner;
    return `<g clip-path="url(#${clip})"><g class="tl-pan">${inner}</g></g>`;
}

/** An event's short word beside its dot (spec 128 §7, "short"): "⚭", "Census"; else the type's name. */
function eventShortLabel(ev: TimelineEvent): string {
    const S = strings.timeline.evShort as Record<string, string>;
    if (ev.type === 'custom' && ev.customLabel) return ev.customLabel;
    return S[ev.type] ?? eventLabelFor(ev);
}

/** An event's whole label (spec 128 §7, "full"): "Marriage 1867 · 23 years"; no age at birth or before it. */
function eventFullLabel(ev: TimelineEvent, r: TimelineRow): string {
    const age = ev.year - r.startYear;
    const ageText = age > 0 ? ` · ${r.birthApprox ? '~' : ''}${strings.timeline.detail.age(age)}` : '';
    return `${eventLabelFor(ev)} ${ev.year}${ageText}`;
}

/** An event label's width without a measure: the app's sans at 10.5 px. */
function estimateEventWidth(text: string): number {
    return graphemes(text).length * 10.5 * 0.56;
}

/** The open row of the Timeline's detail (spec 128 §1). */
export interface TimelineOpenRow {
    personId: string;
    /** The row's whole height in px (its line and the chart below). */
    height: number;
    /** The chart's HTML (lifeChartHtml with the axis), or a sentence. */
    chartHtml: string;
    /** "58 years · 7 events" under the name. */
    meta: string;
}

/**
 * Where each row starts below the rows' top (px), and after the last the rows'
 * whole height: the open row `open.height` tall, `pinned` copies on top.
 */
export function timelineRowTops(n: number, rowH: number, open?: { index: number; height: number } | null, pinned = 0): number[] {
    const tops: number[] = new Array(n + 1);
    let y = pinned * rowH;
    for (let i = 0; i <= n; i++) {
        tops[i] = y;
        y += open && open.index === i ? Math.max(rowH, open.height) : rowH;
    }
    return tops;
}

/** The row at a height below the rows' top (binary search over `tops`): 0 above the first, n below the last. */
export function timelineRowAt(tops: readonly number[], y: number): number {
    const n = tops.length - 1;
    if (n <= 0 || y < tops[0]) return 0;
    let lo = 0, hi = n;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (tops[mid] <= y) lo = mid; else hi = mid - 1;
    }
    return lo;
}

/** Whether the rows carry a lineage sign slot (the markers on). */
function signsOn(opts: TimelineSvgOptions): opts is TimelineSvgOptions & { branches: TimelineBranchSigns } {
    return !!opts.branches && opts.branches.marker !== 'none';
}

/** The history row's height (DEV symboly-dejin §9): 28 px, a phone 26 px. */
export function historyRowHeight(narrow: boolean): number {
    return narrow ? 26 : 28;
}

/** Events closer than this (px) to a cluster's first event join it: 16 px, a phone 22 px. */
export function historyClusterGap(narrow: boolean): number {
    return narrow ? 22 : 16;
}

/** A history cluster's count badge width: 13 px, wider for more digits. */
function historyBadgeWidth(n: number): number {
    return Math.max(13, 5 + String(n).length * 6);
}

/**
 * How far the next cluster of the history row must be from one of `n`
 * events: its badge (3 px right of the centre, `historyBadgeWidth` wide)
 * clear of the next 12 px symbol by 1 px; a single symbol clear of the next.
 */
export function historyClusterClearance(n: number): number {
    return n > 1 ? 3 + historyBadgeWidth(n) + 6 + 1 : 13;
}

/** A history event's year text: "1866", a period "1897–1901". */
function historyItemYears(e: TimelineHistoryItem): string {
    return e.year2 !== undefined ? `${e.year}–${e.year2}` : String(e.year);
}

function historyKindName(e: TimelineHistoryItem): string {
    return strings.history.kinds[e.kind] ?? strings.history.kinds.other;
}

/**
 * The label's filter: "· 3 kinds" (the kinds chosen the timeline has: "0 kinds"
 * when it has none of them, §10), "· Valdorie", "· 2 filters" (spec 121 §5);
 * empty without a filter.
 */
export function historyFilterText(h: TimelineHistory): string {
    const S = strings.history;
    const { kinds, region, regionName } = h.filtered;
    if (kinds && region) return S.timelineFilterBoth(2);
    if (kinds) return S.timelineFilterKinds(timelineFilterKindCount(h));
    if (region) return regionName ?? region;
    return '';
}

/**
 * The history row of the whole timeline under the axis band (spec 121 §1):
 * the label "History ▾" as the options' button (the filter in it), a tint
 * across the whole axis, the focused person's life as a thin line at its
 * bottom, the periods' stripes in two tracks (§4), each cluster the kind
 * most of its events have, coloured by its origin, a count badge for more,
 * an event a line on hover (<title>). A cluster is a button (Enter / a
 * click: the renderer opens a popover or, on a phone, a sheet) with a 44 × 44
 * touch target. Screen only: never printed, never on the poster.
 */
function historyRowSvg(
    h: TimelineHistory, rows: readonly TimelineRow[], opts: TimelineSvgOptions, xOf: (y: number) => number, rowH: number, plotX0: number,
    z: { view: TimelineAxis | null; detail: TimelineDetailLevel; plotX1: number } = { view: null, detail: 'dots', plotX1: Infinity },
): string {
    const { esc, labelW, width: W } = opts;
    const narrow = !!opts.narrow;
    const S = strings.history;
    const cy = TOP + rowH / 2;
    const filterText = historyFilterText(h);
    const label = `<foreignObject x="2" y="${TOP}" width="${labelW - 6}" height="${rowH}">`
        + `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-hist-label">`
        + `<button type="button" class="tl-hist-btn${filterText ? ' is-filtered' : ''}" aria-haspopup="dialog" aria-expanded="false"`
        + ` title="${esc(filterText ? `${S.timelineOptionsAria} (${filterText})` : S.timelineOptionsAria)}">`
        + `<b>${esc(S.timelineRowLabel)}</b>${filterText ? `<span class="tl-hist-meta">· ${esc(filterText)}</span>` : ''}`
        + `<span class="tl-hist-caret" aria-hidden="true">▾</span></button></div></foreignObject>`;
    const bx1 = plotX0 - 4;
    const band = `<rect class="tl-hist-band" x="${bx1.toFixed(1)}" y="${TOP + 3}" width="${Math.max(0, W - 2 - bx1).toFixed(1)}"`
        + ` height="${rowH - 6}" rx="6"/>`;
    const life = h.focus
        ? `<rect class="tl-hist-life" x="${xOf(h.focus.startYear).toFixed(1)}" y="${TOP + rowH - 5}"`
            + ` width="${Math.max(2, xOf(h.focus.endYear) - xOf(h.focus.startYear)).toFixed(1)}" height="2" rx="1"/>`
        : '';
    // A zoomed axis (spec 128 §7): only the events of the years shown.
    const v = z.view;
    const events = v ? h.events.filter(e => (e.year2 ?? e.year) >= v.minYear - 1 && e.year <= v.maxYear + 1) : h.events;
    const spans = events.filter(e => e.year2 !== undefined).map(e => ({ e, x1: xOf(e.year), x2: xOf(e.year2!) }));
    const tracks = timelinePeriodTracks(spans);
    const periods = spans.map(({ e, x1, x2 }, i) =>
        `<rect class="tl-hist-period is-${e.scope}" x="${x1.toFixed(1)}" y="${(cy + 7 + tracks[i] * 3.5).toFixed(1)}"`
        + ` width="${Math.max(2, x2 - x1).toFixed(1)}" height="2.5" rx="1.25"/>`).join('');
    const clustered = clusterTimelineHistory(events, xOf, historyClusterGap(narrow), historyClusterClearance);
    // Zoomed in to whole labels (spec 128 §7): each cluster's name right of it ("War +1") where it fits.
    let names = '';
    if (z.detail === 'full' && opts.mode === 'screen') {
        const measure = opts.measureEvent ?? estimateEventWidth;
        const items = clustered.map(c => {
            const text = c.items.length > 1 ? `${c.items[0].text} ${S.clusterMore(c.items.length - 1)}` : c.items[0].text;
            const off = c.items.length > 1 ? 3 + historyBadgeWidth(c.items.length) + 3 : 10;
            return { x1: c.x + off, w: measure(text), text };
        });
        const busy = clustered.map(c => ({ x1: c.x - 7, x2: c.x + 7 + (c.items.length > 1 ? 3 + historyBadgeWidth(c.items.length) : 0) }));
        const fits = placeTimelineLabels(items, busy, { x0: plotX0, x1: z.plotX1 }, 4);
        names = items.map((it, i) => fits[i] !== null
            ? `<text class="tl-hist-lbl" x="${fits[i]!.toFixed(1)}" y="${(TOP + rowH / 2 + 4).toFixed(1)}" aria-hidden="true">${esc(it.text)}</text>` : '').join('');
    }
    const clusters = clustered.map(c => {
        const main = timelineClusterKind(c.items);
        const x = c.x;
        const { kinds, more } = timelineClusterKinds(c.items);
        const names = kinds.map(k => S.kinds[k] ?? S.kinds.other);
        if (more) names.push(S.clusterMore(more));
        const persons = new Set(c.items.flatMap(e => e.persons)).size;
        const aria = S.timelineClusterAria(timelineHistoryYears(c.items), names.join(', '), persons);
        const tip = c.items.map(e => S.timelineEventLine(historyItemYears(e), historyKindName(e), e.region, e.text)).join('\n');
        const sym = historyKindSvg(main.kind, 12).replace('<svg ', `<svg x="${(x - 6).toFixed(1)}" y="${(cy - 6).toFixed(1)}" `);
        const n = c.items.length;
        let badge = '';
        if (n > 1) {
            const bw = historyBadgeWidth(n);
            const bx = x + 3, by = cy - 14;
            badge = `<rect class="tl-hist-n" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="13" rx="6.5"/>`
                + `<text class="tl-hist-n-txt" x="${(bx + bw / 2).toFixed(1)}" y="${(by + 6.5).toFixed(1)}"`
                + ` text-anchor="middle" dominant-baseline="central" aria-hidden="true">${n}</text>`;
        }
        const ids = c.items.map(e => encodeURIComponent(e.id)).join(' ');
        return `<g class="tl-hist is-${main.scope}" role="button" tabindex="0" aria-haspopup="dialog" aria-label="${esc(aria)}" data-hist-ids="${esc(ids)}">`
            + `<title>${esc(tip)}</title>`
            + `<rect class="tl-hist-hit" x="${(x - 22).toFixed(1)}" y="${(cy - 22).toFixed(1)}" width="44" height="44" fill="transparent"/>`
            + `<rect class="tl-hist-ring" x="${(x - 9).toFixed(1)}" y="${(cy - 9).toFixed(1)}" width="18" height="18" rx="5"/>`
            + `${sym}${badge}</g>`;
    }).join('');
    // A filter that leaves nothing (§10): a muted sentence and "Clear filter" in the row (a phone: short, the whole in its name).
    let empty = '';
    if (timelineHistoryRowState(h, rows) === 'emptyFilter') {
        const ex = plotX0 + 6;
        const text = narrow
            ? `<span class="tl-hist-empty-text" role="note" aria-label="${esc(S.timelineEmptyFilter)}" title="${esc(S.timelineEmptyFilter)}">${esc(S.timelineEmptyFilterShort)}</span>`
            : `<span class="tl-hist-empty-text">${esc(S.timelineEmptyFilter)}</span>`;
        empty = `<foreignObject x="${ex}" y="${TOP}" width="${Math.max(0, W - PAD_R - 6 - ex)}" height="${rowH}">`
            + `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-hist-empty">${text}`
            + `<button type="button" class="link-button tl-hist-clear">${esc(S.timelineClearFilter)}</button></div></foreignObject>`;
    }
    return `<g class="tl-hist-row">${label}${band}`
        + panGroup(`${life}<g aria-hidden="true">${periods}</g>${names}${clusters}`, !!v)
        + `${empty}</g>`;
}

/** Localized label for an event dot's tooltip (mirror of the renderer); the hover card's title (spec 128 §5). */
export function eventLabelFor(ev: TimelineEvent): string {
    if (ev.type === 'wedding') return strings.timeline.wedding;
    if (ev.type === 'custom' && ev.customLabel) return ev.customLabel;
    return strings.events.types[ev.type as keyof typeof strings.events.types] ?? String(ev.type);
}

/** Trim `text` to at most `max` characters, appending an ellipsis when cut. */
function truncate(text: string, max: number): string {
    return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text;
}

/** The "start–end" year label for a row (living / open-ended / closed). */
export function rowYears(r: TimelineRow): string {
    if (r.noBirth) return r.deathYear !== undefined ? `–${r.deathYear}` : '';
    return r.isLiving ? `${r.startYear}–` : r.endKnown ? `${r.startYear}–${r.endYear}` : `${r.startYear}–?`;
}

/** The mark's label: "Census 1921". */
export function sharedMarkLabel(m: TimelineSharedMark): string {
    return `${eventLabelFor({ year: m.year, type: m.type, ...(m.customLabel ? { customLabel: m.customLabel } : {}) })} ${m.year}`;
}

/** The shared marks' label font size (px), as `.tl-shared-label` sets it. */
const SHARED_LABEL_FS = 11.5;
/** A label's box around its baseline: the ascent above, the descent and halo below. */
const SHARED_LABEL_ASC = 11.5;
const SHARED_LABEL_DESC = 3.5;
/** Room kept between a label and a mark or another label. */
const SHARED_LABEL_PAD = 2;
/** A label beside its mark keeps at most this far from it (px), so it still reads as its own. */
const SHARED_LABEL_REACH = 30;

interface Box { x1: number; y1: number; x2: number; y2: number }

const boxesOverlap = (a: Box, b: Box): boolean => a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;

/** One shared mark's geometry: the bars over its runs of rows, the links between them. */
interface SharedMarkGeom {
    mark: TimelineSharedMark;
    x: number;
    bars: Box[];
    links: Box[];
    label: string;
}

function sharedMarkGeom(m: TimelineSharedMark, rowH: number, xOf: (y: number) => number, tops?: readonly number[]): SharedMarkGeom {
    const x = xOf(m.year);
    const barTop = (i: number): number => TOP + (tops ? tops[i] : i * rowH) + (rowH - 14) / 2;
    const runs: [number, number][] = [];
    for (const i of m.rows) {
        const last = runs[runs.length - 1];
        if (last && last[1] === i - 1) last[1] = i;
        else runs.push([i, i]);
    }
    const bars = runs.map(([a, b]) => ({ x1: x - 7, y1: barTop(a) - 3, x2: x + 7, y2: barTop(b) + 17 }));
    const links = runs.slice(1).map(([a], k) => ({ x1: x - 1, y1: barTop(runs[k][1]) + 17, x2: x + 1, y2: barTop(a) - 3 }));
    return { mark: m, x, bars, links, label: sharedMarkLabel(m) };
}

/** Where a mark's label goes: its text (cut short with "…" when nothing longer fits) and its box. */
interface SharedLabelSpot { text: string; x1: number; baseline: number }

/**
 * Places the marks' labels so that none lies over a mark (its own included)
 * or over another label: centred above the mark's top row when that is
 * free, else beside the mark (right, then left) in the gap above one of its
 * rows or below its last, the nearest such spot first; only when no spot
 * holds the whole label, the longest text cut with "…" that fits; none at
 * all when not even a few characters do (the tooltip still names it).
 * `topTaken`: the gap above the first row is not free (the history row lies
 * there, spec 121): a mark from the first row puts its label lower.
 */
export function placeSharedLabels(
    geoms: readonly { x: number; bars: readonly Box[]; links: readonly Box[]; label: string; rows: readonly number[] }[],
    o: { rowH: number; rowCount: number; plotX0: number; plotX1: number; measure: (text: string) => number; topTaken?: boolean; tops?: readonly number[] },
): (SharedLabelSpot | null)[] {
    const obstacles: Box[] = geoms.flatMap(g => [...g.bars, ...g.links]);
    const placed: Box[] = [];
    const out: (SharedLabelSpot | null)[] = geoms.map(() => null);
    const baselineOf = (gap: number): number => TOP + (o.tops ? o.tops[gap] : gap * o.rowH) + (o.rowH - 14) / 2 - 6.5;
    const order = geoms.map((g, i) => i).sort((a, b) => (geoms[a].rows[0] - geoms[b].rows[0]) || (geoms[a].x - geoms[b].x));
    for (const i of order) {
        const g = geoms[i];
        const first = g.rows[0], last = g.rows[g.rows.length - 1];
        const fit = (text: string): { spot: SharedLabelSpot; box: Box } | null => {
            const w = o.measure(text);
            if (w > o.plotX1 - o.plotX0) return null;
            let best: { spot: SharedLabelSpot; box: Box; cost: number } | null = null;
            for (let gap = o.topTaken ? Math.max(first, 1) : first; gap <= Math.min(last + 1, o.rowCount); gap++) {
                const baseline = baselineOf(gap);
                const y1 = baseline - SHARED_LABEL_ASC, y2 = baseline + SHARED_LABEL_DESC;
                const inBand = [...obstacles, ...placed].filter(b => b.y1 < y2 && y1 < b.y2);
                // Left edges to try: centred on the mark, right after each thing in the band, before each.
                const lefts = new Set<number>([g.x - w / 2]);
                for (const b of inBand) {
                    lefts.add(b.x2 + SHARED_LABEL_PAD);
                    lefts.add(b.x1 - SHARED_LABEL_PAD - w);
                }
                for (const raw of lefts) {
                    const x1 = Math.min(Math.max(raw, o.plotX0), o.plotX1 - w);
                    const box = { x1, y1, x2: x1 + w, y2 };
                    // Apart from the mark: no nearer than its bar's edge allows, no farther than the reach.
                    const away = Math.max(0, x1 - (g.x + 7), (g.x - 7) - (x1 + w));
                    if (away > SHARED_LABEL_REACH) continue;
                    const grown = { x1: box.x1 - SHARED_LABEL_PAD / 2, y1, x2: box.x2 + SHARED_LABEL_PAD / 2, y2 };
                    if (inBand.some(b => boxesOverlap(grown, b))) continue;
                    const cost = Math.abs(x1 + w / 2 - g.x) + (gap === first ? 0 : 20 + 4 * (gap - first));
                    if (!best || cost < best.cost - 0.01) best = { spot: { text, x1, baseline }, box, cost };
                }
            }
            return best;
        };
        let got = fit(g.label);
        if (!got) {
            const chars = graphemes(g.label);
            for (let n = chars.length - 1; n >= 4 && !got; n--) got = fit(`${chars.slice(0, n).join('').trimEnd()}…`);
        }
        if (got) {
            out[i] = got.spot;
            placed.push(got.box);
        }
    }
    return out;
}

/** A label's width (px) without a measure: a little wider than the app's sans at 11.5 px semibold. */
function estimateLabelWidth(text: string): number {
    return graphemes(text).length * SHARED_LABEL_FS * 0.62;
}

/**
 * A shared event's one mark across the rows of its persons (spec 085 §2e):
 * a 14 px wide rounded bar over each run of adjacent rows in it, a thin line
 * past the rows between that are not, the label once near the top where it
 * covers no mark and no other label. The mark lets clicks through to the
 * rows; its label names the persons.
 */
function sharedMarkSvg(g: SharedMarkGeom, spot: SharedLabelSpot | null, rows: readonly TimelineRow[], opts: TimelineSvgOptions): string {
    const { esc } = opts;
    const m = g.mark;
    const bars = g.bars.map(b =>
        `<rect class="tl-shared-mark" x="${b.x1.toFixed(1)}" y="${b.y1.toFixed(1)}" width="14" height="${(b.y2 - b.y1).toFixed(1)}" rx="7"/>`).join('');
    const links = g.links.map(b =>
        `<line class="tl-shared-link" x1="${g.x.toFixed(1)}" y1="${b.y1.toFixed(1)}" x2="${g.x.toFixed(1)}" y2="${b.y2.toFixed(1)}"/>`).join('');
    const who = m.rows.map(i => rows[i]?.name ?? '').filter(Boolean).join(', ');
    const text = spot
        ? `<text class="tl-shared-label" x="${spot.x1.toFixed(1)}" y="${spot.baseline.toFixed(1)}" text-anchor="start">${esc(spot.text)}</text>`
        : '';
    // On screen the hover card names the persons (spec 128 §5); the poster keeps its title.
    // A screen reader still hears the whole label and the persons.
    const whole = esc(`${g.label}: ${who}`);
    const tip = opts.mode === 'screen' ? '' : `<title>${whole}</title>`;
    const named = opts.mode === 'screen' ? ` role="img" aria-label="${whole}"` : '';
    return `<g class="tl-shared" data-share="${esc(m.shareId)}"><g class="tl-shared-bars" pointer-events="none">${links}${bars}</g>`
        + `<g class="tl-shared-tip"${named}>${tip}${text}</g></g>`;
}

/**
 * What a reader says of a row (spec 128 §10): "Matěj Lísek, 1843–1901,
 * 58 years, 7 events"; an estimated birth "born about 1782", the living "living".
 */
/**
 * The rows pinned on top of the axis (spec 128 §6): the focused person's, not
 * while it is the open row, not when it is absent, and not when it is itself
 * the first row (a small tree would show it twice).
 */
export function timelinePinnedIds(
    rows: readonly { personId: string }[], focusId: string | null | undefined, openId?: string | null, refId?: string | null,
): string[] {
    const out: string[] = [];
    // The person whose family is on the axis first (spec 164 §4), then the focused one (once).
    for (const id of [refId, focusId]) {
        if (!id || id === openId || out.includes(id)) continue;
        if (!rows.some(r => r.personId === id) || rows[0]?.personId === id) continue;
        out.push(id);
    }
    return out;
}

export function timelineRowAria(r: TimelineRow): string {
    const T = strings.timeline.detail;
    if (r.noBirth) {
        return [r.name, strings.timeline.noBirth, r.deathYear !== undefined ? `† ${r.deathYear}` : '', T.events(r.events.length)].filter(Boolean).join(', ');
    }
    // An estimated birth in the long form of the person's card, by the person's gender (spec 166 C18).
    const life = r.birthApprox ? T.rowBorn(r.gender === 'male' ? 'm' : r.gender === 'female' ? 'f' : 'u', formatFlexDate(r.birthDate ?? `~${r.startYear}`)) : r.isLiving ? `${r.startYear}–` : r.endKnown ? `${r.startYear}–${r.endYear}` : `${r.startYear}–?`;
    const age = r.isLiving || r.endKnown ? T.age(Math.max(0, r.endYear - r.startYear)) : '';
    return [r.name, life, r.isLiving ? T.rowLiving : '', age, T.events(r.events.length)].filter(Boolean).join(', ');
}

/** A relative's time shared with the person whose family is on the axis (spec 164 §4); null: none. */
function sharedOf(r: TimelineRow, opts: Pick<TimelineSvgOptions, 'mode' | 'shared'>): { rel: string; text: string } | null {
    return opts.mode === 'screen' && opts.shared && r.personId !== opts.shared.xId ? opts.shared.byId.get(r.personId) ?? null : null;
}

/**
 * The note under a row's name on a phone (spec 164 §4): the relation and the
 * time shared; '' none (not a phone, no relative, no birth year, nothing shared).
 */
export function timelineRowSub(r: TimelineRow, opts: Pick<TimelineSvgOptions, 'mode' | 'shared' | 'narrow'>): string {
    const sh = sharedOf(r, opts);
    if (!sh || !opts.narrow || r.noBirth || !sh.text) return '';
    return [sh.rel, sh.text].filter(Boolean).join(' · ');
}

/** SVG for one timeline row (name label + life-bar + event dots). */
function rowSvg(
    r: TimelineRow, y: number, opts: TimelineSvgOptions, xOf: (y: number) => number, marked: ReadonlySet<string> = new Set(),
    plot: {
        x0: number; pxPerYear: number; x1?: number; zoomed?: boolean; detail?: TimelineDetailLevel;
        /** The life of the person whose family is on the axis (spec 164 §4): the years shared are of it. */
        xLife?: { start: number; end: number } | null;
    } = { x0: opts.labelW, pxPerYear: Infinity },
    state: { open?: TimelineOpenRow; pinned?: boolean; kbd?: boolean; taken?: readonly { x1: number; x2: number }[] } = {},
): string {
    const { esc, rowH, labelW, width: rowWidth, mode } = opts;
    const barY = y + (rowH - 14) / 2;
    const x1 = xOf(r.startYear), x2 = xOf(r.endYear);
    // A relative of the person whose family is on the axis (spec 164 §4): what they shared, the relation.
    const sh = sharedOf(r, opts);
    const withText = sh ? [sh.rel, sh.text].filter(Boolean).join(' · ') : '';
    // A phone says it under the name (no room on the plot); not on the open row (its meta stands there).
    const subText = state.open ? '' : timelineRowSub(r, opts);
    const w = Math.max(2, x2 - x1);
    const color = r.gender === 'female'
        ? (opts.femaleColor ?? FALLBACK_FEMALE)
        : r.gender === 'unknown' ? (opts.unknownColor ?? FALLBACK_UNKNOWN)
        : (opts.maleColor ?? FALLBACK_MALE);
    // The focus stroke only on the poster: on screen the focused person is the chip and the pinned row (spec 128 §6).
    const focused = mode === 'poster' && r.personId === opts.focusId ? ' focused' : '';
    const open = state.open;
    const stateCls = open ? ' is-open' : state.pinned ? ' is-pinned' : '';
    const highlight = opts.highlightIds
        ? (opts.highlightIds.has(r.personId) ? ' search-hit' : ' search-dim') : '';
    const selected = opts.selection && mode === 'screen' && !(open && !opts.selection.has(r.personId))
        ? (opts.selection.has(r.personId) ? ' evidence-hit' : ' evidence-dim') : '';

    const nameEsc = esc(r.name);
    const yearsStr = rowYears(r);
    const yearsEsc = esc(yearsStr);
    const cy = (barY + 7).toFixed(1);
    const dots = r.events.filter(ev => !ev.shareId || !marked.has(ev.shareId)).map(ev => {
        const ex = xOf(ev.year).toFixed(1);
        // The event's house (spec 030 §12), on screen only.
        const house = ev.house && mode === 'screen' ? ` · ${strings.houses.integration.houseTip(ev.house)}` : '';
        const label = esc(`${eventLabelFor(ev)} (${ev.year})${house}`);
        const cls = ev.type === 'wedding' ? 'tl-dot tl-dot-wedding' : 'tl-dot';
        const rad = ev.type === 'wedding' ? 4.5 : 3;
        // The point the dot opens in the detail's chronology (spec 128 §1).
        // On screen the hover card names it (spec 128 §5), no system tooltip.
        if (mode === 'screen') return `<circle cx="${ex}" cy="${cy}" r="${rad}" class="${cls}" data-ev="${ev.year}" data-ev-type="${esc(ev.type)}"/>`;
        return `<circle cx="${ex}" cy="${cy}" r="${rad}" class="${cls}"><title>${label}</title></circle>`;
    }).join('');
    const arrow = r.isLiving
        ? `<polygon points="${x2.toFixed(1)},${barY} ${(x2 + 7).toFixed(1)},${(barY + 7).toFixed(1)} ${x2.toFixed(1)},${(barY + 14)}" class="tl-arrow"/>`
        : '';
    // Unknown end: fade the bar out to the right ("we don't know further").
    const fadeW = Math.max(0, Math.min(26, rowWidth - x2 - 2));
    const fade = !r.endKnown && fadeW > 4
        ? `<rect x="${x2.toFixed(1)}" y="${barY}" width="${fadeW.toFixed(1)}" height="14"`
          + ` fill="url(#tl-fade-${r.gender === 'female' || r.gender === 'unknown' ? r.gender : 'male'})"/>`
        : '';

    // Name label: HTML in <foreignObject> on screen (ellipsis, flex); a plain
    // <text> in the poster so the SVG needs no external CSS and rasterises to
    // PNG (foreignObject is dropped/tainting on canvas).
    // The lineage sign before the name (spec 112 §3): a slot on every row while the markers are on, so the names stay aligned.
    const signs = signsOn(opts) ? opts.branches : null;
    const set = signs?.lines.get(r.personId);
    const lines = signs ? branchSignLines(set, signs.marker) : [];
    let label: string;
    if (mode === 'poster') {
        // The column is as wide as the longest name with its years (DEV osa-jmena §7): the name whole,
        // the years a column on the right; cut only past the column's 360 px.
        const ty = (y + rowH / 2).toFixed(1);
        const slot = signs ? branchSignWidth(lines, signs.marker) + SIGN_NAME_GAP : 0;
        const avail = labelW - 8 - slot;
        const pYears = labelYears(r);
        const yearsW = graphemes(pYears).length * 11 * 0.55 * 1.08;
        const nameChars = Math.max(3, Math.floor((avail - yearsW - 12) / (12 * 0.55 * 1.08)));
        const nameFit = esc(graphemes(r.name).length > nameChars ? truncate(r.name, nameChars) : r.name);
        const signSvg = signs ? branchSignsSvg(lines, signs.marker, 4, y + rowH / 2, branchLetters(signs.numbered)) : '';
        label = signSvg + `<text x="${4 + slot}" y="${ty}" dominant-baseline="middle" class="tl-name-txt">${nameFit}</text>`
            + (pYears ? `<text x="${labelW - 6}" y="${ty}" dominant-baseline="middle" text-anchor="end" class="tl-yr-txt">${esc(pYears)}</text>` : '');
    } else if (open) {
        // The open row's name wraps, the length of the life and the events under it.
        const lineText = signs ? branchLineText(set, signs.numbered) : '';
        const slot = signs
            ? `<span class="branch-sign-slot"${lineText ? ` title="${esc(lineText)}"` : ''}>${branchSignsHtml(lines, signs.marker, signs.numbered)}</span>`
            : '';
        label = `<foreignObject x="2" y="${y}" width="${labelW - 6}" height="${open.height}">`
            + `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-name">`
            + `${slot}<span class="tl-open-name"><span class="tl-nm">${nameEsc}</span>`
            + `<span class="tl-open-meta">${esc(open.meta)}</span></span></div></foreignObject>`;
    } else {
        const lineText = signs ? branchLineText(set, signs.numbered) : '';
        const slot = signs
            ? `<span class="branch-sign-slot"${lineText ? ` title="${esc(lineText)}"` : ''}>${branchSignsHtml(lines, signs.marker, signs.numbered)}</span>`
            : '';
        const plan = opts.labels?.byId.get(r.personId);
        if (plan) {
            // The name column's plan (DEV osa-jmena §1): one line with the years beside, or the name's line(s) and a small line under.
            const nm = plan.lines.map(esc).join('<br/>');
            const wide = opts.labels!.layout === 'line';
            const two = plan.lines.length > 1;
            label = `<foreignObject x="2" y="${y}" width="${labelW - 6}" height="${rowH}">`
                + (wide
                    ? `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-name is-wide">${slot}<span class="tl-nm">${nm}</span>`
                        + `${plan.sub ? ` <span class="tl-yr">${esc(plan.sub)}</span>` : ''}</div>`
                    : `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-name has-sub${two ? ' is-2l' : ''}">${slot}<span class="tl-nm">${nm}</span>`
                        + `${plan.sub ? ` <span class="tl-with-sub">${esc(plan.sub)}</span>` : ''}</div>`)
                + '</foreignObject>';
        } else label = `<foreignObject x="2" y="${y}" width="${labelW - 6}" height="${rowH}">`
            + (subText
                ? `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-name has-sub">`
                    + `${slot}<span class="tl-nm">${nameEsc}</span> <span class="tl-with-sub">${esc(subText)}</span></div></foreignObject>`
                : `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-name">`
                    + `${slot}<span class="tl-nm">${nameEsc}</span>${yearsEsc ? ` <span class="tl-yr">${yearsEsc}</span>` : ''}</div></foreignObject>`);
    }

    const h = open ? open.height : rowH;
    // The open and the pinned row: the selection's band, its line under the name (spec 128 §1, §6).
    const band = open || state.pinned
        ? `<rect class="tl-open-band" x="0" y="${y}" width="${rowWidth}" height="${h}"/>`
            + `<rect class="tl-open-line" x="0" y="${y + h - 2}" width="${labelW - 4}" height="2"/>`
        : '';
    // The line's own target (spec 128 §1): its row high, 4 px past both ends; the rest of the row is no click.
    const hit = mode === 'screen' && !r.noBirth
        ? `<rect class="tl-bar-hit" x="${(x1 - 4).toFixed(1)}" y="${y}" width="${(w + 8).toFixed(1)}" height="${rowH}" fill="transparent"/>`
        : '';
    const chart = open
        ? `<foreignObject class="tl-chart-fo" x="${plot.x0}" y="${y + rowH}" width="${Math.max(0, rowWidth - plot.x0 - PAD_R)}" height="${Math.max(0, h - rowH - 4)}">`
            + `<div xmlns="http://www.w3.org/1999/xhtml" class="tl-chart">${open.chartHtml}</div></foreignObject>`
        : '';
    // A zoomed axis (spec 128 §7): the line clipped at the plot's edges, a chevron where it goes on.
    const zoomed = !!plot.zoomed;
    const px1 = plot.x1 ?? rowWidth - PAD_R;
    let cuts = '';
    if (zoomed && !r.noBirth) {
        const end = r.isLiving ? x2 + 7 : x2;
        if (x1 < plot.x0 - 0.5 && end > plot.x0) cuts += `<path class="tl-cut" d="M${(plot.x0 + 1).toFixed(1)} ${barY} l-4 5 4 5"/>`;
        if (end > px1 + 0.5 && x1 < px1) cuts += `<path class="tl-cut" d="M${(px1 - 1).toFixed(1)} ${barY} l4 5 -4 5"/>`;
    }
    // The events' words beside their dots (spec 128 §7): where they fit, none on a dimmed row.
    const level = mode === 'screen' ? plot.detail ?? 'dots' : 'dots';
    const dimmed = highlight === ' search-dim' || selected === ' evidence-dim';
    // The years shared with the person X (spec 164 §4): the line pale, those years in full colour, the note beside it.
    let apart = '', both = '', withSvg = '';
    let withBox: { x1: number; x2: number } | null = null;
    if (sh && !r.noBirth) {
        apart = ' is-apart';
        const xl = plot.xLife;
        if (xl) {
            const from = Math.max(r.startYear, xl.start), to = Math.min(r.endYear, xl.end);
            if (to >= from) {
                const bx1 = xOf(from), bx2 = xOf(to);
                both = `<rect x="${bx1.toFixed(1)}" y="${barY}" width="${Math.max(2, bx2 - bx1).toFixed(1)}" height="14" rx="3" fill="${color}" class="tl-both"/>`;
            }
        }
        // A protected living person's row says nothing (spec 151, §10): no shared time, no note.
        if (sh.text && !opts.narrow) {
            const tw = (opts.measureEvent ?? estimateEventWidth)(withText) * WITH_FS / 10.5;
            const after = x2 + (r.isLiving ? 8 : 0) + 6;
            const before = x1 - 6;
            const ty = (barY + 11).toFixed(1);
            const body = sh.rel ? `<tspan class="tl-with-r">${esc(sh.rel)}</tspan>${sh.text ? ` · ${esc(sh.text)}` : ''}` : esc(sh.text);
            if (after >= plot.x0 && after + tw <= px1) {
                withSvg = `<text class="tl-with" x="${after.toFixed(1)}" y="${ty}">${body}</text>`;
                withBox = { x1: after, x2: after + tw };
            } else if (before - tw >= plot.x0 && before <= px1) {
                withSvg = `<text class="tl-with" x="${before.toFixed(1)}" y="${ty}" text-anchor="end">${body}</text>`;
                withBox = { x1: before - tw, x2: before };
            }
        }
    }
    const taken = withBox ? [...(state.taken ?? []), withBox] : state.taken ?? [];
    const lblTexts = level === 'dots' || dimmed || r.noBirth ? '' : rowLabelsSvg(r, opts, xOf, level, marked, barY, { x0: plot.x0, x1: px1 }, taken);
    let plotPart: string;
    if (r.noBirth) {
        // No birth year (spec 164 O3): no line, the relation and what is known at the plot's start.
        const T = strings.timeline;
        const text = [sh?.rel ?? '', T.noBirth, r.deathYear !== undefined ? `† ${r.deathYear}` : ''].filter(Boolean).join(' · ');
        plotPart = `<text class="tl-nobirth" x="${(plot.x0 + 8).toFixed(1)}" y="${(barY + 11).toFixed(1)}">${esc(text)}</text>${chart}`;
    } else {
        plotPart = hit
            + `<rect x="${x1.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="14" rx="3" fill="${color}" class="tl-bar-rect${apart}"/>`
            + `${both}${fade}${arrow}${dots}${localSvg(r, opts, xOf, y, barY, x1, x1 + w, plot)}${lblTexts}${withSvg}${chart}`;
    }
    // The keyboard (spec 128 §10): a row a stop of its own with its name, life and events said; the pinned copies none.
    let kbd = '';
    if (mode === 'screen' && !state.pinned) {
        const tab = state.kbd ? '0' : '-1';
        const expanded = open ? ` aria-expanded="true"${opts.detailPanelId ? ` aria-controls="${esc(opts.detailPanelId)}"` : ''}` : ' aria-expanded="false"';
        kbd = ` role="button" tabindex="${tab}" aria-label="${esc(timelineRowAria(r))}"${expanded}`;
    }
    const ring = mode === 'screen' && !state.pinned
        ? `<rect class="tl-kbd-ring" x="1" y="${y + 1}" width="${Math.max(0, rowWidth - 2)}" height="${Math.max(0, h - 2)}" rx="4"/>` : '';
    return `<g class="timeline-bar${focused}${stateCls}${highlight}${selected}" data-person-id="${esc(r.personId)}"${kbd}>`
        + band + ring
        + `<rect x="0" y="${y}" width="${rowWidth}" height="${rowH}" class="tl-rowhit" fill="transparent"/>`
        + label
        + (r.noBirth ? plotPart : panGroup(plotPart, zoomed))
        + `${cuts}</g>`;
}

/**
 * The words of a row's events (spec 128 §7): "short" the kind ("⚭",
 * "Census"), "full" with the year and the age; each right of its dot, laid
 * left to right where it covers nothing (the dots, the local symbols, the
 * shared marks and their labels), else left out whole.
 */
function rowLabelsSvg(
    r: TimelineRow, opts: TimelineSvgOptions, xOf: (y: number) => number, level: TimelineDetailLevel, marked: ReadonlySet<string>,
    barY: number, bounds: { x0: number; x1: number }, taken: readonly { x1: number; x2: number }[],
): string {
    const measure = opts.measureEvent ?? estimateEventWidth;
    const evs = r.events.filter(ev => !ev.shareId || !marked.has(ev.shareId));
    const dots = evs.map(ev => ({ x: xOf(ev.year), r: ev.type === 'wedding' ? 4.5 : 3 }));
    const local = (r.local ?? []).map(e => ({ x1: xOf(e.year) - 7, x2: xOf(e.year) + 7 }));
    // One label per year (two events of a year: the first speaks).
    const seen = new Set<number>();
    const items: { x1: number; alt: number; w: number; text: string }[] = [];
    evs.forEach((ev, i) => {
        if (seen.has(ev.year)) return;
        seen.add(ev.year);
        const text = level === 'full' ? eventFullLabel(ev, r) : eventShortLabel(ev);
        const w = measure(text);
        items.push({ x1: dots[i].x + dots[i].r + 3, alt: dots[i].x - dots[i].r - 3 - w, w, text });
    });
    const busy = [...taken, ...local, ...dots.map(d => ({ x1: d.x - d.r, x2: d.x + d.r }))];
    const fits = placeTimelineLabels(items, busy, bounds, 2);
    const ty = (barY + 11).toFixed(1);
    return items.map((it, i) => fits[i] !== null
        ? `<text class="tl-dot-lbl" x="${fits[i]!.toFixed(1)}" y="${ty}" aria-hidden="true">${opts.esc(it.text)}</text>` : '').join('');
}

/** A local event's year text: "1891", a period "1845–1847". */
function localItemYears(e: TimelineLocalItem): string {
    return e.year2 !== undefined ? `${e.year}–${e.year2}` : String(e.year);
}

/** A finding's source in a local symbol's tooltip is cut to this many characters. */
const LOCAL_SOURCE_MAX = 60;

/**
 * A life line's local history (spec 121 §4, §6–§8), screen only: each symbol
 * on a 14 px box over the bar in its origin's colour, stepped aside from the
 * line's dots and shared marks, grouped like the history row with a count
 * badge at its top left (below 1.5 px per year one symbol with them all), a
 * period's stripe under the bar. A symbol is clicked, not tabbed to: its
 * target is 24 px wide and the row high, kept off the dots beside it; a line
 * per event on hover, a finding's source under it.
 */
function localSvg(
    r: TimelineRow, opts: TimelineSvgOptions, xOf: (y: number) => number, y: number, barY: number, barX1: number, barX2: number,
    plot: { x0: number; pxPerYear: number },
): string {
    if (opts.mode !== 'screen' || !r.local?.length) return '';
    const { esc, rowH } = opts;
    const S = strings.history;
    const obstacles = r.events.map(ev => xOf(ev.year));
    const layout = layoutTimelineLocal(r.local, {
        xOf, barX1, barX2, obstacles, gap: historyClusterGap(!!opts.narrow), pxPerYear: plot.pxPerYear,
    });
    const periods = layout.periods.map(({ item, x1, x2 }) =>
        `<rect class="tl-loc-period is-${item.scope}" x="${x1.toFixed(1)}" y="${(barY + 16).toFixed(1)}"`
        + ` width="${Math.max(2, x2 - x1).toFixed(1)}" height="2.5" rx="1.25"/>`).join('');
    // The dots a symbol's target must leave to their own tooltips.
    const dots = r.events.map(ev => ({ x: xOf(ev.year), r: ev.type === 'wedding' ? 5.5 : 3 }));
    const marks = layout.marks.map(m => {
        const x = m.x;
        const first = m.items[0];
        const kind = (e: TimelineLocalItem): string => S.kinds[e.kind] ?? S.kinds.other;
        const aria = m.items.map(e => S.timelineLocalAria(localItemYears(e), kind(e), e.place, e.text)).join('; ');
        const tip = m.items.map(e => S.timelineEventLine(localItemYears(e), kind(e), e.place, e.text)
            + (e.scope === 'local' && e.source ? `\n${S.timelineLocalSource(truncate(e.source, LOCAL_SOURCE_MAX))}` : '')).join('\n');
        let hx1 = x - 12, hx2 = x + 12;
        for (const d of dots) {
            if (d.x <= x) hx1 = Math.max(hx1, Math.min(x - 4, d.x + d.r + 1));
            else hx2 = Math.min(hx2, Math.max(x + 4, d.x - d.r - 1));
        }
        const sym = historyKindSvg(first.kind, 10).replace('<svg ', `<svg x="${(x - 5).toFixed(1)}" y="${(barY + 2).toFixed(1)}" `);
        const n = m.items.length;
        let badge = '';
        if (n > 1) {
            const bw = Math.max(11, 4 + String(n).length * 5);
            const bx = Math.max(plot.x0, x - 9), by = barY - 6;
            badge = `<rect class="tl-loc-n" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw}" height="11" rx="5.5" aria-hidden="true"/>`
                + `<text class="tl-loc-n-txt" x="${(bx + bw / 2).toFixed(1)}" y="${(by + 5.5).toFixed(1)}"`
                + ` text-anchor="middle" dominant-baseline="central" aria-hidden="true">${n}</text>`;
        }
        const ids = m.items.map(e => encodeURIComponent(e.id)).join(' ');
        return `<g class="tl-loc is-${first.scope}" role="img" aria-label="${esc(aria)}" data-hist-ids="${esc(ids)}">`
            + `<title>${esc(tip)}</title>`
            + `<rect class="tl-loc-hit" x="${hx1.toFixed(1)}" y="${y}" width="${(hx2 - hx1).toFixed(1)}" height="${rowH}" fill="transparent" aria-hidden="true"/>`
            + `<rect class="tl-loc-box" x="${(x - 7).toFixed(1)}" y="${barY}" width="14" height="14" rx="3" aria-hidden="true"/>`
            + `${sym}${badge}</g>`;
    }).join('');
    return (periods ? `<g aria-hidden="true">${periods}</g>` : '') + marks;
}

/**
 * Where the first row starts in the timeline's SVG (px): under the axis band
 * and, on screen, the history row. Row i starts `i * rowH` below it.
 */
/** The line of time over the drawn axis (spec 128 §8): what it shows and where the rows stand. */
export interface TimelineOverlayOptions {
    esc: (t: string) => string;
    /** The axis' SVG width and height (the overlay lies over it 1:1). */
    width: number;
    height: number;
    labelW: number;
    rowH: number;
    /** Where the rows start in the SVG (under the ruler and the history row). */
    rowsTop: number;
    /** The years shown (the model's axis when not zoomed). */
    view: TimelineAxis;
    /** The rows that carry an age: each with its top below `rowsTop` (the open row is left out: it has its chart). */
    rows: readonly { row: TimelineRow; top: number }[];
    /** The year under the pointer (a mouse), null without. */
    cursor: number | null;
    /** The years pinned (at most two). */
    pins: readonly number[];
    /** "about 23" for an estimated birth. */
    about: (n: number) => string;
    /** The × of a pinned year, and a year off the years shown (a click brings it in). */
    unpinLabel: (y: number) => string;
    showYearLabel: (y: number) => string;
    /** A slice dragged on the ruler (spec 128 §9): its years, whole; null without. */
    drag?: { from: number; to: number } | null;
}

/**
 * The line of time (spec 128 §8): an SVG of its own over the axis, drawn
 * anew as the pointer moves (the rows stay). A dashed line with its year on
 * the ruler at the pointer; a solid line with the year and × per pinned
 * year, the band between two; the age at each line (an estimated birth
 * "about 23", "†" after a known death, nothing before the birth); a pinned
 * year off the years shown as "‹ 1866" / "1900 ›" at the ruler's edge.
 */
export function buildTimelineOverlaySvg(o: TimelineOverlayOptions): { over: string; under: string } {
    const plotX0 = o.labelW;
    const plotW = Math.max(40, o.width - o.labelW - PAD_R);
    const plotX1 = plotX0 + plotW;
    const span = Math.max(1e-6, o.view.maxYear - o.view.minYear);
    const xOf = (y: number): number => plotX0 + ((y - o.view.minYear) / span) * plotW;
    const inView = (y: number): boolean => y >= o.view.minYear - 1e-6 && y <= o.view.maxYear + 1e-6;
    const lineTop = TOP - 4;
    const ageAt = (year: number): string => o.rows.map(({ row: r, top }) => {
        if (r.noBirth || year < r.startYear) return '';
        const y = (o.rowsTop + top + o.rowH / 2 + 4).toFixed(1);
        const x = (xOf(year) + 4).toFixed(1);
        if (year > r.endYear) {
            return !r.isLiving && r.endKnown ? `<text class="tl-age tl-age--dead" x="${x}" y="${y}">†</text>` : '';
        }
        const n = Math.max(0, Math.floor(year - r.startYear));
        return `<text class="tl-age" x="${x}" y="${y}">${o.esc(r.birthApprox ? o.about(n) : String(n))}</text>`;
    }).join('');
    const pins = [...o.pins].sort((a, b) => a - b);
    let out = '';
    // Two years: the band between them (cut to the years shown), under the rows.
    let band = '';
    if (pins.length === 2) {
        const x1 = Math.max(plotX0, Math.min(plotX1, xOf(pins[0])));
        const x2 = Math.max(plotX0, Math.min(plotX1, xOf(pins[1])));
        if (x2 - x1 > 0.5) band = `<rect class="tl-span" x="${x1.toFixed(1)}" y="${lineTop}" width="${(x2 - x1).toFixed(1)}" height="${Math.max(0, o.height - lineTop).toFixed(1)}"/>`;
    }
    const off: { y: number; left: boolean }[] = [];
    // Two years close together (a phone, a long axis): their tags side by side around the middle, the lines where they are.
    const shownPins = pins.filter(inView);
    const tagX = new Map<number, number>(shownPins.map(y => [y, xOf(y)]));
    if (shownPins.length === 2) {
        const [a, b] = shownPins.map(y => tagX.get(y)!);
        if (b - a < 54) {
            const mid = Math.max(plotX0 + 2, Math.min(plotX1 - 2, (a + b) / 2));
            tagX.set(shownPins[0], mid - 27);
            tagX.set(shownPins[1], mid + 27);
        }
    }
    for (const y of pins) {
        if (!inView(y)) { off.push({ y, left: y < o.view.minYear }); continue; }
        const x = xOf(y);
        const t = tagX.get(y) ?? x;
        out += `<line class="tl-pin" x1="${x.toFixed(1)}" y1="${lineTop}" x2="${x.toFixed(1)}" y2="${o.height}"/>`
            + `<g class="tl-pin-tag" data-pin="${y}"><title>${o.esc(o.unpinLabel(y))}</title>`
            + `<rect x="${(t - 25).toFixed(1)}" y="13" width="50" height="18" rx="4"/>`
            + `<text x="${(t - 6).toFixed(1)}" y="25.5" text-anchor="middle">${y}</text>`
            + `<text class="tl-pin-x" x="${(t + 15).toFixed(1)}" y="25.5" text-anchor="middle">×</text>`
            // The ×'s target: 24 px.
            + `<rect class="tl-pin-hit" x="${(t + 3).toFixed(1)}" y="10" width="24" height="24" fill="transparent"/></g>`
            + (o.cursor === null ? ageAt(y) : '');
    }
    // A pinned year off the years shown: at the ruler's edge, a click brings it in.
    let leftX = plotX0 + 2, rightX = plotX1 - 2;
    for (const p of off) {
        const text = p.left ? `‹ ${p.y}` : `${p.y} ›`;
        const x = p.left ? leftX : rightX;
        out += `<g class="tl-pin-off" data-pin-off="${p.y}"><title>${o.esc(o.showYearLabel(p.y))}</title>`
            + `<rect x="${(p.left ? x - 2 : x - 50).toFixed(1)}" y="2" width="52" height="18" fill="transparent"/>`
            + `<text x="${x.toFixed(1)}" y="14" text-anchor="${p.left ? 'start' : 'end'}">${o.esc(text)}</text></g>`;
        if (p.left) leftX += 52; else rightX -= 52;
    }
    // The pointer's year (not over a pinned one): the dashed line, its year, the ages at it.
    if (o.cursor !== null && inView(o.cursor) && !pins.includes(o.cursor)) {
        const x = xOf(o.cursor);
        out += `<line class="tl-cursor" x1="${x.toFixed(1)}" y1="${lineTop}" x2="${x.toFixed(1)}" y2="${o.height}"/>`
            + `<g class="tl-cursor-tag"><rect x="${(x - 17).toFixed(1)}" y="13" width="34" height="18" rx="4"/>`
            + `<text x="${x.toFixed(1)}" y="25.5" text-anchor="middle">${o.cursor}</text></g>`
            + ageAt(o.cursor);
    } else if (o.cursor !== null && pins.includes(o.cursor)) {
        out += ageAt(o.cursor);
    }
    // A slice dragged on the ruler (spec 128 §9): the band over the axis' height, under the rows; its years on the ruler.
    if (o.drag) {
        const a = Math.min(o.drag.from, o.drag.to), b = Math.max(o.drag.from, o.drag.to);
        const x1 = Math.max(plotX0, Math.min(plotX1, xOf(a)));
        const x2 = Math.max(plotX0, Math.min(plotX1, xOf(b)));
        band += `<rect class="tl-drag" x="${x1.toFixed(1)}" y="0" width="${Math.max(1, x2 - x1).toFixed(1)}" height="${o.height}"/>`;
        const text = `${a}–${b}`;
        const tagW = Math.max(76, text.length * 7 + 12);
        const cx = Math.max(plotX0 + tagW / 2, Math.min(plotX1 - tagW / 2, (x1 + x2) / 2));
        out += `<g class="tl-drag-tag"><rect x="${(cx - tagW / 2).toFixed(1)}" y="2" width="${tagW}" height="18" rx="4"/>`
            + `<text x="${cx.toFixed(1)}" y="14.5" text-anchor="middle">${o.esc(text)}</text></g>`;
    }
    const clip = `<clipPath id="tl-ov-clip"><rect x="${plotX0 - 26}" y="0" width="${plotW + 52}" height="${o.height}"/></clipPath>`;
    const head = `xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}" aria-hidden="true"`;
    return {
        over: out ? `<svg class="tl-overlay" ${head}><defs>${clip}</defs><g clip-path="url(#tl-ov-clip)"><g class="tl-pan">${out}</g></g></svg>` : '',
        under: band ? `<svg class="tl-overlay tl-underlay" ${head}><g class="tl-pan">${band}</g></svg>` : '',
    };
}

export function timelineRowsTop(model: TimelineModel, opts: Pick<TimelineSvgOptions, 'mode' | 'narrow'>): number {
    return TOP + (opts.mode === 'screen' && model.history ? historyRowHeight(!!opts.narrow) : 0);
}

/**
 * Build the timeline SVG string. In 'screen' mode this is byte-identical to the
 * former inline renderer markup; in 'poster' mode it embeds its own light-theme
 * styles and self-contained name labels.
 */
export function buildTimelineSvg(model: TimelineModel, opts: TimelineSvgOptions): string {
    const { width: W, rowH: ROW_H, labelW: LABEL_W, mode } = opts;
    const plotX0 = LABEL_W;
    const plotW = Math.max(40, W - LABEL_W - PAD_R);
    // The history row of the whole timeline (screen only): under the axis band, the rows below it.
    const hist = mode === 'screen' ? model.history : undefined;
    const histH = hist ? historyRowHeight(!!opts.narrow) : 0;
    // The open row and the pinned ones (spec 128 §1, §6), on screen only.
    const openIdx = mode === 'screen' && opts.openRow ? model.rows.findIndex(r => r.personId === opts.openRow!.personId) : -1;
    const pinned = mode === 'screen' ? (opts.pinnedIds ?? []).map(id => model.rows.find(r => r.personId === id))
        .filter((r): r is TimelineRow => !!r && r.personId !== opts.openRow?.personId) : [];
    const tops = timelineRowTops(model.rows.length, ROW_H, openIdx >= 0 ? { index: openIdx, height: opts.openRow!.height } : null, pinned.length);
    const H = TOP + histH + tops[model.rows.length] + 12;
    // A zoomed axis (spec 128 §7): its years across the plot, not clamped; the lines clipped at the plot.
    const view = opts.view && opts.view.maxYear > opts.view.minYear ? opts.view : null;
    const zoomed = !!view;
    const shown = view ?? model.axis;
    const xOf = view
        ? (year: number) => plotX0 + viewFraction(year, view) * plotW
        : (year: number) => plotX0 + yearToFraction(year, model.axis) * plotW;
    const pxPerYear = plotW / Math.max(1e-6, shown.maxYear - shown.minYear);
    const detail = mode === 'screen' ? opts.detail ?? timelineDetailLevel(pxPerYear) : 'dots';

    // A person's family on the axis (spec 164 §4): their birth and end as lines across the plot, tagged on the ruler.
    const xRow = mode === 'screen' && opts.shared ? model.rows.find(r => r.personId === opts.shared!.xId && !r.noBirth) ?? null : null;
    const xLife = xRow ? { start: xRow.startYear, end: xRow.endYear } : null;
    const refs: { x: number; tag: string; end: boolean }[] = [];
    if (xRow) {
        refs.push({ x: xOf(xRow.startYear), tag: `* ${xRow.startYear}`, end: false });
        // A living person's line goes on, an unknown end is no year: only the birth.
        if (!xRow.isLiving && xRow.endKnown) refs.push({ x: xOf(xRow.endYear), tag: `† ${xRow.endYear}`, end: true });
    }
    const measureTag = opts.measureEvent ?? estimateEventWidth;
    // A year of the ruler closer than 38 px to a tag gives way to it.
    const tagCenters = refs.map(f => f.end ? f.x - 3 - measureTag(f.tag) / 2 : f.x + 3 + measureTag(f.tag) / 2);
    const tickHidden = (x: number): string => tagCenters.some(c => Math.abs(c - x) < 38) ? ' opacity="0"' : '';
    const refTags = refs.length
        ? panGroup(`<g class="tl-refs-tags" aria-hidden="true">${refs.map(f =>
            `<text class="tl-ref-tag" x="${(f.end ? f.x - 3 : f.x + 3).toFixed(1)}" y="${TOP - 14}" text-anchor="${f.end ? 'end' : 'start'}">${opts.esc(f.tag)}</text>`).join('')}</g>`,
        zoomed, CLIP_AXIS_ID)
        : '';

    // Labels only as dense as they fit; decade lines unless they would merge
    // into a solid band, then only at the labels; zoomed in, fives and single years (minor lines).
    const labelStep = axisLabelStep(shown, plotW);
    const decadePx = 10 * pxPerYear;
    // A line at every label (a step of 2 years draws its lines every 2 years, not every 5).
    const gridStep = Math.min(labelStep, pxPerYear >= 40 ? 1 : pxPerYear >= 12 ? 5 : decadePx >= 8 ? 10 : labelStep);
    // Round years (1900, 1950), not steps from the first decade (860, 910).
    const grid = panGroup(axisTicks(shown, Math.min(10, gridStep)).filter(yr => yr % gridStep === 0).map(yr => {
        const x = xOf(yr).toFixed(1);
        return `<line x1="${x}" y1="${TOP - 6}" x2="${x}" y2="${H}" class="tl-grid${yr % 10 === 0 ? '' : ' tl-grid--minor'}"/>`
            + (yr % labelStep === 0
                ? `<text x="${x}" y="${TOP - 14}" text-anchor="middle" class="tl-tick"${tickHidden(xOf(yr))}>${yr}</text>` : '');
    }).join(''), zoomed, CLIP_AXIS_ID)
        // Under the rows: the person's birth and end across the plot (spec 164 §4).
        + (refs.length
            ? panGroup(`<g class="tl-refs" aria-hidden="true">${refs.map(f =>
                `<line class="tl-ref" x1="${f.x.toFixed(1)}" x2="${f.x.toFixed(1)}" y1="${TOP - 6}" y2="${H}"/>`).join('')}</g>`, zoomed)
            : '');

    // A shared event of two rows or more: one mark instead of the rows' dots, drawn over them (spec 085 §2e).
    // A window of rows (a long timeline): the rows in it, the marks over them.
    const win = opts.rowWindow ?? null;
    const inWindow = (i: number): boolean => !win || (i >= win.from && i < win.to);
    const allShared = model.shared ?? [];
    const marked = new Set(allShared.map(m => m.shareId));
    const shared = (win ? allShared.filter(m => m.rows[0] < win.to && m.rows[m.rows.length - 1] >= win.from) : allShared)
        .filter(m => !view || (m.year >= view.minYear - 1 && m.year <= view.maxYear + 1));
    const geoms = shared.map(m => sharedMarkGeom(m, ROW_H, xOf, tops));
    const spots = placeSharedLabels(geoms.map(g => ({ ...g, rows: g.mark.rows })), {
        rowH: ROW_H, rowCount: model.rows.length, plotX0, plotX1: plotX0 + plotW, measure: opts.measureLabel ?? estimateLabelWidth,
        topTaken: !!hist || pinned.length > 0, tops,
    });
    const marks = panGroup(geoms.map((g, i) => sharedMarkSvg(g, spots[i], model.rows, opts)).join(''), zoomed);
    // What a row's event labels must leave free (spec 128 §7): the shared marks on it, their labels in its band.
    const taken = new Map<number, { x1: number; x2: number }[]>();
    if (detail !== 'dots') {
        const measure = opts.measureLabel ?? estimateLabelWidth;
        const add = (i: number, b: { x1: number; x2: number }): void => { const a = taken.get(i); if (a) a.push(b); else taken.set(i, [b]); };
        geoms.forEach((g, k) => {
            for (const i of g.mark.rows) add(i, { x1: g.x - 7, x2: g.x + 7 });
            const spot = spots[k];
            if (!spot) return;
            const w = measure(spot.text);
            for (let i = 0; i < model.rows.length; i++) {
                if (!inWindow(i)) continue;
                const cy = TOP + tops[i] + ROW_H / 2;
                if (spot.baseline - SHARED_LABEL_ASC < cy + 6 && cy - 6 < spot.baseline + SHARED_LABEL_DESC) add(i, { x1: spot.x1, x2: spot.x1 + w });
            }
        });
    }
    // Local history on the lines (spec 121 §8): below 1.5 px per year one symbol per line.
    const plot = { x0: plotX0, x1: plotX0 + plotW, pxPerYear: zoomed ? pxPerYear : plotW / Math.max(1, model.axis.maxYear - model.axis.minYear), zoomed, detail, xLife };
    let rowsSvg = '';
    pinned.forEach((r, j) => { rowsSvg += rowSvg(r, TOP + j * ROW_H, opts, xOf, new Set(), plot, { pinned: true }); });
    // The keyboard's stop (spec 128 §10): the row asked for while it is drawn, else the first drawn.
    const kbdIdx = mode !== 'screen' ? -1 : (() => {
        const k = opts.kbdId ? model.rows.findIndex(r => r.personId === opts.kbdId) : -1;
        return k >= 0 && inWindow(k) ? k : model.rows.findIndex((_, i) => inWindow(i));
    })();
    model.rows.forEach((r, i) => {
        if (inWindow(i)) {
            rowsSvg += rowSvg(r, TOP + tops[i], opts, xOf, marked, plot,
                { ...(i === openIdx ? { open: opts.openRow! } : {}), ...(taken.has(i) ? { taken: taken.get(i)! } : {}), ...(i === kbdIdx ? { kbd: true } : {}) });
        }
    });
    rowsSvg += marks;
    // Shifted by the history row; print drops the row and the shift (index.html @media print).
    const rows = hist ? `<g class="tl-rows" transform="translate(0 ${histH})">${rowsSvg}</g>` : rowsSvg;
    // Drawn after the rows: a cluster's touch target may reach into the first row.
    const histRow = hist ? historyRowSvg(hist, model.rows, opts, xOf, histH, plotX0, { view, detail, plotX1: plotX0 + plotW }) : '';

    // Fade-out gradients for bars with an unknown end (deceased, no death date).
    const maleColor = opts.maleColor ?? FALLBACK_MALE;
    const femaleColor = opts.femaleColor ?? FALLBACK_FEMALE;
    const unknownColor = opts.unknownColor ?? FALLBACK_UNKNOWN;
    const fadeStops = (color: string) =>
        `<stop offset="0" stop-color="${color}" stop-opacity="0.85"/>`
        + `<stop offset="1" stop-color="${color}" stop-opacity="0"/>`;
    // The poster's maternal corner sign is hatched (the tree image's pattern).
    const signDefs = mode === 'poster' && signsOn(opts)
        ? branchMarkerDefs(model.rows.map(r => opts.branches!.lines.get(r.personId)).filter((x): x is BranchSet => !!x), opts.branches.marker, false)
        : '';
    const defs = signDefs + `<defs>`
        + `<linearGradient id="tl-fade-male" x1="0" y1="0" x2="1" y2="0">${fadeStops(maleColor)}</linearGradient>`
        + `<linearGradient id="tl-fade-female" x1="0" y1="0" x2="1" y2="0">${fadeStops(femaleColor)}</linearGradient>`
        + `<linearGradient id="tl-fade-unknown" x1="0" y1="0" x2="1" y2="0">${fadeStops(unknownColor)}</linearGradient>`
        // A zoomed axis' clips: the plot for the rows, a little wider for the years over it.
        + (zoomed
            ? `<clipPath id="${CLIP_ID}"><rect x="${plotX0}" y="0" width="${plotW}" height="${H}"/></clipPath>`
                + `<clipPath id="${CLIP_AXIS_ID}"><rect x="${plotX0 - 20}" y="0" width="${plotW + 20 + PAD_R}" height="${H}"/></clipPath>`
            : '')
        + `</defs>`;

    // The ruler and the pinned rows under the view's bar while the rows scroll (spec 128 §6): a copy the renderer moves.
    let sticky = '';
    if (mode === 'screen' && opts.sticky) {
        const ticks = panGroup(axisTicks(shown, Math.min(10, gridStep)).filter(yr => yr % labelStep === 0).map(yr =>
            `<text x="${xOf(yr).toFixed(1)}" y="${TOP - 14}" text-anchor="middle" class="tl-tick"${tickHidden(xOf(yr))}>${yr}</text>`).join(''), zoomed, CLIP_AXIS_ID)
            + refTags;
        const stH = TOP - 4 + pinned.length * ROW_H;
        let pins = '';
        pinned.forEach((r, j) => { pins += rowSvg(r, TOP - 4 + j * ROW_H, opts, xOf, new Set(), plot, { pinned: true }); });
        sticky = `<g class="tl-sticky" visibility="hidden" aria-hidden="true"><rect class="tl-sticky-bg" x="0" y="0" width="${W}" height="${stH + 2}"/>`
            + `${ticks}${pins}<rect class="tl-sticky-line" x="0" y="${stH + 1}" width="${W}" height="1"/></g>`;
    }
    const style = mode === 'poster' ? `<style>${TIMELINE_LIGHT_STYLE}</style>` : '';
    // On screen the rows and the history clusters are the reader's to reach (spec 128 §10); the poster is a picture.
    const role = mode === 'screen' ? `role="group" aria-label="${opts.esc(strings.timeline.segment)}"` : 'role="img"';
    return `<svg class="timeline-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-label-w="${LABEL_W}" ${role}>`
        + `${style}${defs}${grid}${rows}${histRow}${refTags}${sticky}</svg>`;
}

// ==================== TIMELINE POSTER ====================

/** Poster layout constants — generous, since the poster is not clamped to a
 *  screen width. Timeline posters are typically WIDE and SHORT. */
const POSTER_ROW_H = 30;
/** Horizontal spread: pixels per year across the axis (min plot width 600). */
const POSTER_PX_PER_YEAR = 8;

/**
 * The poster's name column (DEV osa-jmena §7): the longest whole name with its
 * years, 190–360 px; the lineage signs' widest slot before them.
 */
function posterLabelWidth(model: TimelineModel, branches?: TimelineBranchSigns | null): number {
    let slot = 0;
    if (branches && branches.marker !== 'none') {
        for (const r of model.rows) {
            slot = Math.max(slot, branchSignWidth(branchSignLines(branches.lines.get(r.personId), branches.marker), branches.marker) + SIGN_NAME_GAP);
        }
    }
    return posterLabelW(model.rows, slot);
}

/** Everything the poster tiler needs about a timeline poster. */
export interface TimelinePosterGeometry {
    /** Inner timeline SVG width (no poster padding). */
    innerW: number;
    /** Inner timeline SVG height (no poster padding / footer). */
    innerH: number;
    /** Total poster width in px (timeline + padding). */
    width: number;
    /** Total poster height in px (timeline + padding + footer). */
    height: number;
    hasContent: (x: number, y: number, w: number, h: number) => boolean;
}

/**
 * Poster-space geometry for a timeline: total pixel size (with padding and an
 * optional footer strip) and a content predicate for tile skipping. The
 * timeline is dense — a filled axis+rows band spans the whole inner rectangle —
 * so the predicate is simply "the inner band OR the footer strip". Conservative:
 * it never drops a sheet that could carry a bar. The footer strip is as tall
 * as `meta`'s footer takes in the poster's width (posterFooterHeight).
 */
export function timelinePosterGeometry(
    model: TimelineModel, meta: PosterFooterMeta, branches?: TimelineBranchSigns | null,
): TimelinePosterGeometry {
    const span = Math.max(0, model.axis.maxYear - model.axis.minYear);
    const plotW = Math.max(600, Math.round(span * POSTER_PX_PER_YEAR));
    const innerW = posterLabelWidth(model, branches) + plotW + PAD_R;
    const innerH = TOP + model.rows.length * POSTER_ROW_H + 12;
    const width = innerW + POSTER_PADDING * 2;
    const footer = posterFooterHeight(meta, width);
    const height = innerH + POSTER_PADDING * 2 + footer;

    const inner = { x: POSTER_PADDING, y: POSTER_PADDING, w: innerW, h: innerH };
    const footerRect = { x: POSTER_PADDING, y: height - footer, w: 420, h: footer };
    const overlaps = (o: { x: number; y: number; w: number; h: number }, x: number, y: number, w: number, h: number) =>
        o.x < x + w && o.x + o.w > x && o.y < y + h && o.y + o.h > y;
    const hasContent = (x: number, y: number, w: number, h: number): boolean => {
        if (footer > 0 && overlaps(footerRect, x, y, w, h)) return true;
        return overlaps(inner, x, y, w, h);
    };
    return { innerW, innerH, width, height, hasContent };
}

/**
 * Wrap the full timeline as a self-contained poster: white background, explicit
 * light-theme colours, and the shared poster footer (tree name · view label ·
 * date). Reuses `posterFooterSvg` so the timeline shares the tree/fan footer.
 */
export function buildTimelinePosterSvg(
    model: TimelineModel,
    opts: Pick<TimelineSvgOptions, 'esc' | 'focusId' | 'maleColor' | 'femaleColor' | 'unknownColor' | 'branches'> & {
        /**
         * Only the model's axis (spec 128 §9: a slice of the zoomed years, `computeTimelineModel` with `axis`):
         * the lines clipped at the plot's edges, a chevron where one goes on; the rows all of the scope's.
         */
        slice?: boolean;
    },
    meta: PosterFooterMeta
): string {
    const g = timelinePosterGeometry(model, meta, opts.branches);

    // Poster-safe timeline: self-contained colours, plain-text labels, no search
    // dimming (the poster prints every row at full opacity). Bar fills are the
    // resolved gender tokens (var() cannot be rasterised without a CSS context).
    const inner = buildTimelineSvg(model, {
        esc: opts.esc,
        focusId: opts.focusId ?? null,
        highlightIds: null,
        width: g.innerW,
        rowH: POSTER_ROW_H,
        labelW: posterLabelWidth(model, opts.branches),
        mode: 'poster',
        maleColor: opts.maleColor,
        femaleColor: opts.femaleColor,
        unknownColor: opts.unknownColor,
        branches: opts.branches ?? null,
        ...(opts.slice ? { view: model.axis } : {}),
    });
    // Embed the timeline as a nested SVG offset by the padding. buildTimelineSvg
    // already emits width="innerW" height="innerH" (== g.innerW/g.innerH), so we
    // add ONLY x/y here — re-adding width/height would duplicate those attributes
    // and make the SVG invalid XML, which silently fails to decode as an <img>
    // (blank print tiles / PNG). The existing viewport already maps 1:1 to px.
    const nested = inner.replace(
        '<svg class="timeline-svg"',
        `<svg class="timeline-svg" x="${POSTER_PADDING}" y="${POSTER_PADDING}"`);

    const out: string[] = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}" viewBox="0 0 ${g.width} ${g.height}" font-family="${POSTER_FONT}">`);
    out.push(`<rect x="0" y="0" width="${g.width}" height="${g.height}" fill="${POSTER_BG}"/>`);
    out.push(nested);
    const footer = posterFooterSvg(meta, g.height, g.width);
    if (footer) out.push(footer);
    out.push('</svg>');
    return out.join('\n');
}
