/**
 * The ancestor fan's page of the family book (spec 169 §2–§4): half a fan of
 * the centre's ancestors on one A4 landscape page (`@page fan`, src/book-css.ts)
 * after the contents and "How to read this book", with its heading, the line
 * of counts the family pages' "Ancestors" page has, the fan in print sizes and
 * the legend of the family lines. In the book's window the fan stands in a
 * frame with the zoom ＋ − ⛶ (fanZoomInlineScript); print hides the frame.
 *
 * The fan is drawn from the protected tree of the WHOLE tree (D5: ancestors
 * without a chapter too); colours always by family line, the style and the
 * Kekulé numbers from Settings (D3). Pure and DOM-free.
 */

import { PersonId, StromData } from './types.js';
import { getCurrentLanguage, getStringsForLang, setLanguage } from './strings.js';
import { yearSpanOf } from './dates.js';
import { shownName } from './person-name.js';
import type { LineageIndex } from './lineage.js';
import { buildFanModel, buildFanSvg, fanLegendParts, type FanModel, type PosterLegendItem } from './fan-chart.js';
import { assignFanRodColors } from './fan-rod-assign.js';
import { FAN_PATTERNS, fanPalette, fanPatternMarks, fanStyleFont, type FanPatternId, type FanStyle } from './fan-colors.js';
import { fanMeasureFor, fanNameZoomPpu, fanPrintSizes, fanScreenSizes, type FanMeasure } from './fan-labels.js';
import type { BookLang } from './book-options.js';

/** The type area of `@page fan` under the heading (mm): A4 landscape less its margins and the heading. */
export const BOOK_FAN_AREA_MM = { w: 253, h: 146 } as const;

/** The ink of a black-and-white swatch's pattern (as the poster's legend). */
const SWATCH_INK = '#2b2822';

export interface BookFanInput {
    /** The protected tree of the WHOLE tree (§4). */
    data: StromData;
    centerId: PersonId;
    /** 4–6. */
    generations: number;
    /** D3: Settings' default fan look. */
    look: { style: FanStyle; kekule: boolean };
    /** The book's lineages (the same family lines as the chapters). */
    lineages: LineageIndex;
    lang: BookLang;
    /** "Leave out the living" (§4): the people drawn; the others are empty outlines. */
    keepOnly?: ReadonlySet<PersonId>;
    /** "Leave out the living" of a living centre: an empty focus disc, a heading without a name. */
    blankFocus?: boolean;
    /** The anchor of the chapter that tells the person (the window's links), or null. */
    chapterOf?: (id: PersonId) => string | null;
    /** fanMeasureFor(fanStyleFont(style)) by default; tests: estimateFanMeasure. */
    measure?: FanMeasure;
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Fan units → mm on the page: the half fan fits the type area. */
export function bookFanMmPerUnit(model: Pick<FanModel, 'bounds'>): number {
    const b = model.bounds;
    return Math.min(BOOK_FAN_AREA_MM.w / b.w, BOOK_FAN_AREA_MM.h / b.h);
}

/** The model of the page's half fan, or null (no centre, or not a single known ancestor: no page). */
export function bookFanModel(data: StromData, centerId: PersonId, generations: number): FanModel | null {
    const model = buildFanModel(data, centerId, { generations, shape: 'half' });
    return model && model.sectors.some(s => !!s.person) ? model : null;
}

/** Is the person shown by the fan (not left out under "Leave out the living")? */
function shown(keepOnly: ReadonlySet<PersonId> | undefined, id: PersonId): boolean {
    return !keepOnly || keepOnly.has(id);
}

/**
 * The line under the heading (familyPages.ancMeta, as the family pages' "Ancestors" page): the generations, the
 * known ancestors the fan shows of the 2^(n+1)−2 places, the oldest birth.
 */
export function bookFanMeta(model: FanModel, lang: BookLang, keepOnly?: ReadonlySet<PersonId>): string {
    const people = model.sectors.filter(s => !!s.person && shown(keepOnly, s.person.id)).map(s => s.person!);
    const oldest = yearSpanOf(people.map(p => p.birthDate));
    const n = model.generations;
    return getStringsForLang(lang).familyPages.ancMeta(n, people.length, Math.pow(2, n + 1) - 2,
        oldest ? oldest.fromLabel ?? String(oldest.from) : '');
}

/** The model as the legend sees it: the people left out not counted, so no line of theirs is named. */
function keptModel(model: FanModel, keepOnly: ReadonlySet<PersonId> | undefined): FanModel {
    if (!keepOnly) return model;
    return {
        ...model,
        sectors: model.sectors.map(s => {
            if (!s.person || keepOnly.has(s.person.id)) return s;
            const { repeatOf: _r, ...rest } = s;
            return { ...rest, person: null };
        }),
    };
}

/** One swatch of the legend: a colour (or two halves), a pattern of the black-and-white style, the repeats' hatching. */
function swatchHtml(item: PosterLegendItem, style: FanStyle, n: number): string {
    const T = fanPalette('print', style);
    if (item.hatch) {
        return `<i class="book-fan-sw book-fan-sw--pat" aria-hidden="true"><svg viewBox="0 0 10 10" width="10" height="10">`
            + `<rect width="10" height="10" fill="${T.unknown}"/><path d="M0 10l10 -10M0 5l5 -5M5 10l5 -5" stroke="${T.hatch}" stroke-opacity="0.3" stroke-width="1"/></svg></i>`;
    }
    if (item.pattern || item.pattern2) {
        const defs: string[] = [];
        const pat = (p: FanPatternId | undefined, x: number, w: number): string => {
            if (!p) return '';
            const id = `bookfan-lp-${n}-${defs.length}`;
            const unit = 0.7;
            const cell = FAN_PATTERNS[p].cell * unit;
            defs.push(`<pattern id="${id}" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse">${fanPatternMarks(p, unit, SWATCH_INK)}</pattern>`);
            return `<rect x="${x}" width="${w}" height="10" fill="url(#${id})"/>`;
        };
        const fills = item.color2
            ? `<rect width="5" height="10" fill="${item.color ?? 'none'}"/><rect x="5" width="5" height="10" fill="${item.color2}"/>`
                + pat(item.pattern, 0, 5) + pat(item.pattern2 ?? item.pattern, 5, 5)
            : `<rect width="10" height="10" fill="${item.color ?? 'none'}"/>` + pat(item.pattern, 0, 10);
        return `<i class="book-fan-sw book-fan-sw--pat" aria-hidden="true"><svg viewBox="0 0 10 10" width="10" height="10">`
            + `<defs>${defs.join('')}</defs>${fills}</svg></i>`;
    }
    const a = item.color ?? 'transparent';
    const bg = item.color2 && item.color2 !== a ? `linear-gradient(90deg, ${a} 50%, ${item.color2} 50%)` : a;
    return `<i class="book-fan-sw" aria-hidden="true" style="--sw:${esc(bg)}"></i>`;
}

/**
 * The fan's page as a section of the book, or '' (no single known ancestor: the page is not printed).
 * `title`: the heading ("Ancestor fan – Ilsa Quellmayerová", or "Ancestor fan" for a centre left out).
 */
export function bookFanHtml(input: BookFanInput, title: string): string {
    const { data, centerId, lang, keepOnly } = input;
    const style = input.look.style;
    const model = bookFanModel(data, centerId, input.generations);
    // No known ancestor, or none left once the living are left out: no page (not one of empty outlines).
    if (!model || (keepOnly && !model.sectors.some(s => !!s.person && keepOnly.has(s.person.id)))) return '';
    const S = getStringsForLang(lang);
    const F = S.fan;
    const mmPerUnit = bookFanMmPerUnit(model);
    const measure = input.measure ?? fanMeasureFor(fanStyleFont(style));
    const kept = keptModel(model, keepOnly);
    // Colours over the people drawn: the legend's assignment is the drawing's.
    const rodColors = assignFanRodColors(kept, input.lineages, undefined, { style });
    const chapterOf = input.chapterOf;
    // The fan speaks the interface's language; the book lends it its own for the drawing and the legend.
    const ui = getCurrentLanguage();
    if (ui !== lang) setLanguage(lang);
    let svg: string;
    let legend: ReturnType<typeof fanLegendParts>;
    try {
        // Inline SVG in HTML needs no namespace (as the person page's fan).
        svg = buildFanSvg(model, {
            esc, editable: false, addParentLabel: '', embedStyles: true, theme: 'print', uid: 'bookfan', ppu: 1,
            viewport: model.bounds, sizes: fanPrintSizes(mmPerUnit), measure, colorMode: 'rod', rodColors, style,
            content: 'years', showKekule: input.look.kekule, relTypeLabel: t => S.parentRelType[t],
            ...(keepOnly ? { keepOnly } : {}),
            ...(input.blankFocus ? { blankFocus: true } : {}),
            ...(chapterOf ? { linkFor: (id: PersonId) => (shown(keepOnly, id) ? chapterOf(id) : null) } : {}),
        }).replace(' xmlns="http://www.w3.org/2000/svg"', '');
        legend = fanLegendParts(kept, 'rod', 'print', input.lineages, style);
    } finally {
        if (ui !== lang) setLanguage(ui);
    }

    let swatches = 0;
    const legendHtml = legend.map(part => {
        const items = part.items.map(it => `<li class="book-fan-lg-i">${swatchHtml(it, style, swatches++)}<span>${esc(it.text)}</span></li>`).join('');
        return items ? `<div class="book-fan-lg-part">${part.head ? `<div class="book-fan-lg-h">${esc(part.head)}</div>` : ''}<ul class="book-fan-lg-items">${items}</ul></div>` : '';
    }).join('');

    const btn = (act: 'in' | 'out' | 'fit', glyph: string, label: string): string =>
        `<button type="button" class="book-fan-zbtn book-fan-z${act}" data-fan-zoom-act="${act}" title="${esc(label)}" aria-label="${esc(label)}">${glyph}</button>`;
    // The buttons' corner stays clear of the half fan (nothing of it below y = 0 but the focus disc).
    const zoom = `<div class="book-fan-zoom" data-fan-zoom-reserve="0">${btn('in', '＋', F.zoomIn)}${btn('out', '−', F.zoomOut)}${btn('fit', '⛶', F.zoomFit)}</div>`
        + `<div class="book-fan-hint" data-fan-zoom-hint hidden aria-live="polite" data-mac="${esc(F.ctrlHint('⌘'))}">${esc(F.ctrlHint('Ctrl'))}</div>`;
    const namePpu = fanNameZoomPpu(model.sectors, fanScreenSizes(true).min);
    const taps = svg.includes('<a ');
    const cls = `book-sheet book-fan${fanStyleFont(style) === 'serif' ? ' book-fan--serif' : ''}`;
    return `<section class="${cls}" id="book-fan" aria-labelledby="book-fan-h">`
        + `<h2 id="book-fan-h">${esc(title)}</h2>`
        + `<p class="book-fan-meta">${esc(bookFanMeta(model, lang, keepOnly))}</p>`
        + `<figure class="book-fan-fig" data-fan-zoom${namePpu > 0 ? ` data-fan-zoom-ppu="${namePpu.toFixed(3)}"` : ''} role="group" aria-label="${esc(title)}">${svg}${zoom}</figure>`
        + (legendHtml ? `<div class="book-fan-legend">${legendHtml}</div>` : '')
        + (taps ? `<p class="book-fan-tap">${esc(S.book.fanTap)}</p>` : '')
        + `</section>`;
}

/** The heading of the fan's page: "Ancestor fan – {name}" from the protected tree; a centre left out: "Ancestor fan". */
export function bookFanTitle(data: StromData, centerId: PersonId, lang: BookLang, blankFocus = false): string {
    const B = getStringsForLang(lang).book;
    const p = data.persons[centerId];
    return blankFocus || !p ? B.parts.fan : B.fanTitle(shownName(p));
}
