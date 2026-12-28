/**
 * The family book's typesetting (1031 §5.1, §5.2, §5.11): A4, Source Serif
 * ('Strom Serif'), the running head of each lineage as a named page, the page
 * number in the footer, the breaks. The book window is always light.
 */

import { PERSON_PAGE_CHART_CSS, PERSON_PAGE_VIZ_LIGHT_TOKENS } from './person-page-viz-css.js';
import { STORY_COMPARE_CSS } from './story-compare.js';
import { SEL_LIGHT_DECLS, SEL_RULES_CSS } from './ui/sel-css.js';

/** A text as a CSS string literal: quotes, backslashes and line breaks escaped ("Rod O\"Brien"). */
export function cssString(text: string): string {
    return '"' + text.replace(/[\\"]/g, m => '\\' + m).replace(/[\n\r\f]/g, ' ').replace(/[<>]/g, m => '\\' + m.charCodeAt(0).toString(16) + ' ') + '"';
}

/** The named pages of the lineages: `@page rod-N { @top-left { content: "Rod Fíšek" } }`. */
export function rodPagesCss(heads: readonly string[]): string {
    return heads.map((h, i) => `.rod-${i + 1} { page: rod-${i + 1}; }\n@page rod-${i + 1} { @top-left { content: ${cssString(h)}; font: italic 9pt 'Strom Serif', Georgia, serif; color: #5c5546; } }`).join('\n');
}

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export const BOOK_CSS = `
:root { ${PERSON_PAGE_VIZ_LIGHT_TOKENS} --r-sm: 4px; --r-md: 6px; --r-lg: 8px; --r-tag: 3px; --text: #1f1c17; --text-light: #4a4438; --text-faint: #5c5546; --accent: #8a5528; --accent-text: #8a5528;
    --primary: #3f6b4f; --divider: #e3dccd; --pp-bg: #fffdf8; --hover-bg: #f3eee2;
    ${SEL_LIGHT_DECLS} color-scheme: light; }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: #f1ece2; color: #1f1c17; font: 12pt/1.5 'Strom Serif', Georgia, 'Times New Roman', serif; font-kerning: normal; }
.book { max-width: 210mm; margin: 0 auto; }
.book-sheet { background: #fffdf8; padding: 20mm 22mm 22mm; }
@media screen { .book-sheet { margin: 24px auto; box-shadow: 0 2px 14px rgba(0,0,0,.12); } }
h1, h2, h3, h4 { font-weight: 600; margin: 0; line-height: 1.2; }
p { margin: 0 0 .6em; orphans: 3; widows: 3; }
a { color: inherit; }
.book-rule { width: 15mm; height: 0; border: 0; border-top: 1px solid #8a5528; margin: 14px 0; }
.book-sub { font-size: 10pt; font-variant: small-caps; letter-spacing: .08em; color: #8a5528; font-weight: 600; text-transform: lowercase; margin: 16px 0 6px; }
.book-muted { color: #5c5546; }
.book-p { color: #8a5528; font-size: 8.5pt; font-family: ${SANS}; font-weight: 600; margin-left: 1px; vertical-align: super; line-height: 0; }

/* Title page and contents */
.book-front { page: front; }
.book-title-page { min-height: 230mm; display: flex; flex-direction: column; justify-content: center; }
.book-title-page h1 { font-size: 34pt; font-weight: 600; letter-spacing: .01em; overflow-wrap: anywhere; }
.book-title-sub { font-size: 15pt; color: #4a4438; margin-top: 6px; }
.book-title-meta { font-size: 10pt; color: #5c5546; line-height: 1.8; }
.book-toc h2 { font-size: 22.5pt; margin-bottom: 14px; }
.book-toc ol { list-style: none; margin: 0; padding: 0; }
.book-toc li { break-inside: avoid; }
.book-toc-rod { font-weight: 600; margin-top: 10px; }
.book-toc-rod .book-muted { font-weight: 400; }
.book-toc-fam { font-size: 11pt; line-height: 1.55; }
.book-toc-fam a, .book-toc-rod a { text-decoration: none; }
.book-toc-no { display: inline-block; min-width: 2.2em; color: #8a5528; font-variant-numeric: tabular-nums; }
.book-toc-sub { font-size: 10.5pt; color: #4a4438; }

/* The ancestor fan's page (spec 169 §2): heading, counts, the half fan, the legend of the family lines */
.book-fan h2 { font-size: 22.5pt; margin-bottom: 4px; overflow-wrap: anywhere; }
.book-fan-meta { font: 10pt/1.45 ${SANS}; color: var(--text-faint); margin: 0 0 12px; }
.book-fan-fig { position: relative; margin: 0; break-inside: avoid; }
.book-fan-fig svg { display: block; width: 100%; height: auto; }
.book-fan-legend { display: flex; flex-direction: column; gap: 3px; margin-top: 10px; font: 8.5pt/1.35 ${SANS}; color: var(--text-faint); break-inside: avoid; }
.book-fan-lg-part { display: flex; align-items: baseline; gap: 2px 10px; min-width: 0; }
.book-fan-lg-h { flex: 0 0 auto; min-width: 88px; }
.book-fan-lg-items { display: flex; flex-wrap: wrap; gap: 2px 14px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.book-fan-lg-i { display: inline-flex; align-items: center; gap: 5px; color: var(--text-light); }
.book-fan-sw { flex: 0 0 auto; width: 10px; height: 10px; border-radius: var(--r-tag, 3px); border: 1px solid rgba(0, 0, 0, 0.18); background: var(--sw, transparent);
    -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.book-fan-sw--pat { border: 0; background: none; overflow: hidden; }
.book-fan-sw--pat svg { display: block; width: 10px; height: 10px; }
.book-fan--serif .book-fan-legend { font-family: 'Strom Serif', Georgia, serif; }
.book-fan-tap { display: none; margin: 8px 0 0; font: 13px/1.45 ${SANS}; color: var(--text-faint); }
.book-fan-zoom, .book-fan-hint { display: none; }

/* A lineage */
.book-rod { break-before: page; }
.book-kicker { font: 600 10pt ${SANS}; letter-spacing: .14em; text-transform: uppercase; color: #8a5528; }
/* A long surname without spaces breaks inside the page (screen, print, PDF). */
.book-rod-name { font-size: 30pt; margin: 4px 0 0; overflow-wrap: anywhere; }
.book-grid { display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 4px 16px; margin: 0; }
.book-grid dt { color: #5c5546; font-size: 10.5pt; padding-top: 2px; }
.book-grid dd { margin: 0; }
/* One grid for all the rows: the count column is as wide as its longest count ("13 Personen" never wraps) and the axes stay aligned. */
.book-places { margin: 6px 0 0; display: grid; grid-template-columns: 150px minmax(0, 1fr) max-content; gap: 0 12px; align-items: center; font-size: 10.5pt; }
.book-places > .book-sub, .book-places > .book-muted { grid-column: 1 / -1; }
.book-place { display: contents; }
.book-place-axis { position: relative; height: 8px; border-bottom: 1px solid #e3dccd; }
.book-place-bar { position: absolute; top: 1px; height: 6px; border-radius: 3px; background: #8a5528; opacity: .7; min-width: 4px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.book-place-n { text-align: right; color: #5c5546; white-space: nowrap; }
.book-place-years { grid-column: 2; font-size: 9pt; color: #5c5546; display: flex; justify-content: space-between; }
.book-maleline { margin-top: 12px; }
.book-maleline-gen { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; margin: 6px 0; break-inside: avoid; }
.book-maleline-card { font-size: 12.5px; line-height: 1.25; border: 1px solid #e3dccd; border-radius: 4px; padding: 3px 7px; background: #fbf8f1; text-align: center; }
.book-rod-lineage { margin-top: 18px; }
.book-rod-lineage.book-break { break-before: page; }
.book-rod-lineage h2 { font-size: 18pt; margin-bottom: 8px; }
.book-lineage-row { display: grid; grid-template-columns: 40px minmax(0, 1fr) 64px; gap: 8px; font-size: 11pt; line-height: 1.45; padding: 2px 0; break-inside: avoid; }
.book-lineage-gen { color: #8a5528; font-variant: small-caps; font-weight: 600; text-align: right; }
.book-lineage-ref { text-align: right; color: #8a5528; font-size: 10pt; white-space: nowrap; }
.book-lineage-ref a { text-decoration: none; }
.book-lineage-text .is-family { font-weight: 600; }
.book-lineage-text .is-out { font-style: italic; color: #4a4438; }
.book-lineage-text .book-marr { display: block; color: #4a4438; font-size: 10.5pt; }
.book-lineage-text .book-young { color: #5c5546; font-size: 10.5pt; }

/* A family */
.book-family { margin-top: 26px; }
.book-family-head { break-inside: avoid; break-after: avoid; border-top: 1px solid #e3dccd; padding-top: 14px; }
.book-family-head h2 { font-size: 22.5pt; margin: 4px 0 2px; overflow-wrap: anywhere; }
.book-family.is-sub .book-family-head h2 { font-size: 18pt; }
.book-family-line { color: #4a4438; }
.book-section { border-top: 1px solid #e3dccd; margin-top: 14px; padding-top: 4px; }
.book-person { margin-top: 12px; }
.book-person h3 { font-size: 15pt; }
.book-person h3 .book-years { font-weight: 400; color: #4a4438; }
.book-person h3 .book-from { font-weight: 400; font-size: 11pt; color: #5c5546; }
.book-person .book-grid { margin-top: 6px; }
.book-aka { margin: 0 0 4px; font-size: 10.5pt; color: #5c5546; overflow-wrap: anywhere; }
.book-person-see { color: #4a4438; font-size: 11pt; }
.book-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; }
.book-mark { font: 10pt ${SANS}; color: #5c5546; margin-left: 6px; white-space: nowrap; }
.book-dot { display: inline-block; width: 0.62em; height: 0.62em; margin-right: 0.3em; border: 1px solid currentColor; border-radius: 50%; box-sizing: border-box; vertical-align: 0.02em; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.book-dot-full { background: currentColor; }
.book-dot-half { background: linear-gradient(90deg, currentColor 50%, transparent 50%); }
/* The facts' reliability marks (spec 167 §3): a pill in the book's colours, its dots drawn as .book-dot; black and white in print. */
.book .fact-status { display: inline-flex; align-items: center; gap: .3em; box-sizing: border-box; height: 1.55em; margin-left: 6px; padding: 0 .5em;
    font: 600 7.5pt/1 ${SANS}; color: #5c5546; background: transparent;
    border: 1px solid #b8ae99; border-radius: 3px; vertical-align: .12em; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.book .fact-status-human { border-color: #5c5546; color: #2b2822; }
.book .fact-status-import { border-style: dashed; border-color: #5c5546; }
.book .fact-status-none { border-style: dotted; border-color: #746c5c; }
.book .fact-status .fs-check { font-size: 1.15em; line-height: 1; }
.book .fact-status .fs-dots { display: inline-flex; gap: .2em; }
.book .fact-status .fs-dots i { display: block; width: .8em; height: .8em; box-sizing: border-box; border: 1px solid currentColor; border-radius: 50%; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.book .fact-status .fs-dots i.on { background: currentColor; }
.book .book-mark { margin-left: 8px; }
.book-nw { white-space: nowrap; }
.book-howto h2 { font-size: 22.5pt; margin-bottom: 14px; }
.book-howto h3 { font-size: 13pt; margin: 22px 0 6px; }
.book-howto p { font-size: 11pt; line-height: 1.55; }
.book-legend { list-style: none; margin: 8px 0 0; padding: 0; display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; align-items: center; font-size: 10.5pt; break-inside: avoid; }
.book-legend .fact-status, .book-legend .book-mark { margin-left: 0; justify-self: start; }
.book-legend dt, .book-legend dd { margin: 0; }
.book-legend dd { color: #4a4438; }
.book-proof { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10.5pt; break-inside: avoid; }
.book-proof th { text-align: left; font: 600 9pt/1.3 ${SANS}; color: #5c5546; padding: 4px 8px 4px 0; border-bottom: 1px solid #b8ae99; }
.book-proof td { padding: 5px 8px 5px 0; border-bottom: 1px solid #e6dfd0; vertical-align: middle; }
.book-proof .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.book-proof .fact-status { margin-left: 0; }
.book-story { margin-top: 10px; text-align: justify; hyphens: auto; }
.book-story h4 { font-size: 12pt; margin: 8px 0 4px; }
.book-story h4 .book-story-title { font-weight: 400; font-style: italic; color: #4a4438; }
.book-story .story-subhead { font-size: 12pt; font-style: italic; margin: 10px 0 4px; break-after: avoid; }
.book-story ul { margin: 0 0 .6em 1.2em; padding: 0; }
.book-children { break-inside: avoid; }
.book-children ul { list-style: none; margin: 0; padding: 0; }
.book-child { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; }
.book-child-ref { color: #8a5528; font-size: 10.5pt; text-align: right; }
.book-child-ref a { text-decoration: none; }
.book-child-ref .is-out { color: #5c5546; font-style: italic; }
.book-chapter-sources { font-size: 10pt; color: #4a4438; }
.book-chapter-sources p { margin: 0 0 2px; }
.book-chapter-sources .book-pn { color: #8a5528; font-weight: 600; font-family: ${SANS}; font-size: 9pt; margin-right: 6px; }
.book-notes { font: 10pt/1.5 ${SANS}; color: #4a4438; margin-top: 8px; }
.book-notes p { margin: 0 0 4px; }
.book-research { font: 10pt/1.5 ${SANS}; color: #4a4438; margin-top: 8px; }
.book-research ul { margin: 0; padding-left: 1.1em; }
.book-chart { break-inside: avoid; margin: 10px 0; }
.book-clips { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
.book-clip { break-inside: avoid; margin: 8px 0; }
.book-clip img { display: block; max-width: 100%; max-height: 60mm; object-fit: contain; }
.book-clip figcaption { font-size: 9.5pt; color: #4a4438; margin-top: 3px; }
/* The person's own images and documents (spec 166 C33): a grid of three, a tile never split over two pages */
.book-mats-block { margin-top: 10px; }
.book-mats-block .book-sub { break-after: avoid; page-break-after: avoid; }
.book-mats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-top: 6px; align-items: start; }
.book-mat { margin: 0; break-inside: avoid; page-break-inside: avoid; min-width: 0; }
.book-mat--wide { grid-column: span 2; }
.book-mat img { display: block; max-width: 100%; max-height: 60mm; object-fit: contain; border-radius: 2px; }
.book-mat figcaption { font-size: 9.5pt; color: #4a4438; margin-top: 3px; overflow-wrap: anywhere; }
.book-mat .pp-gal-kind { display: block; font: 600 8pt ${SANS}; letter-spacing: .04em; text-transform: uppercase; color: #8a5528; }
.book-mat .pp-gal-cap { display: block; }
.book-mat .pp-gal-sub { display: block; color: #5c5546; font-size: 9pt; }
.book-docs { list-style: none; margin: 6px 0 0; padding: 0; font-size: 10.5pt; }
.book-doc { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; margin: 0 0 3px; break-inside: avoid; page-break-inside: avoid; overflow-wrap: anywhere; min-width: 0; }
.book-doc-ic { font: 700 7.5pt ${SANS}; color: #fff; background: #8a5528; border-radius: 2px; padding: 1px 4px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.book-doc-name { min-width: 0; }
.book-doc-meta { color: #5c5546; font-size: 9.5pt; }
.book-pair .book-mats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.book-photo { width: 34mm; float: right; margin: 0 0 6px 12px; border-radius: 4px; }
/* The couple's photo (spec 107 §8): the column's width above the couple's events. */
.book-photo--couple { width: auto; float: none; margin: 4mm 0; break-inside: avoid; page-break-inside: avoid; }
.book-photo--couple img { display: block; width: 100%; max-height: 110mm; object-fit: contain; border-radius: 4px; }
.book-photo--couple figcaption { margin-top: 1.5mm; font-size: 10pt; color: #5c5546; }
/* A house's portrait in the Houses chapter (spec 145 T14 §8): as a person's photo, its source in a caption; whole on a printed page. */
.book-house-portrait { break-inside: avoid; page-break-inside: avoid; }
.book-house-portrait img { display: block; width: 100%; border-radius: 4px; }
.book-house-portrait figcaption { margin-top: 1.5mm; font-size: 8pt; color: #5c5546; overflow-wrap: anywhere; }
.book-house-portrait a { color: #8a5a2b; }
/* "Family together" (spec 085 §2h): the family's shared events once, between two rules */
.book-together { border-top: 1px solid #e3dccd; border-bottom: 1px solid #e3dccd; padding: 2px 0 8px; break-inside: avoid; }
.book-together .book-sub { margin-top: 8px; }
.book-together-line { margin: 3px 0; font-size: 11pt; line-height: 1.5; }
.book-couple-events .book-ce { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 12px; font-size: 11pt; }

/* The person page's timeline rows, set for paper */
.pp-seg { margin-top: 6px; }
.pp-seg-title { font-size: 10pt; font-variant: small-caps; letter-spacing: .08em; color: #8a5528; text-transform: lowercase; font-weight: 600; margin: 10px 0 2px; break-after: avoid; }
.pp-seg-years { margin-left: 8px; color: #5c5546; font-variant: normal; letter-spacing: 0; font-weight: 400; }
.pp-row { display: grid; grid-template-columns: 62px 20px minmax(0, 1fr); gap: 4px; font-size: 11pt; line-height: 1.45; break-inside: avoid; }
.pp-y { font-weight: 600; font-variant-numeric: tabular-nums; }
.pp-y small { display: block; font-size: 8.5pt; font-weight: 400; }
.pp-yr { display: inline-flex; flex-direction: column; }
.pp-m { color: #8a5528; line-height: 1; padding-top: 3px; }
.pp-mk svg { width: 13px; height: 13px; }
.pp-dt { display: block; color: #4a4438; font-size: 10pt; }
.pp-place { color: #4a4438; }
.pp-row--hist { color: #6a5a3f; }
.pp-row--hist .pp-m { color: #6a5a3f; }
.pp-hist-text { margin: 0; font-size: 10.5pt; }
.pp-hist-none { margin: 4pt 0 0; font-size: 9.5pt; color: #6a5a3f; }
.pp-fig { margin: 6px 0; }
.pp-fig img { display: block; max-width: 100%; max-height: 60mm; object-fit: contain; }
.pp-fig figcaption { font-size: 9.5pt; color: #4a4438; }
.pp-link { all: unset; }
.pp-more-kids { color: #4a4438; }
/* The relation to the person in the timeline's rows (spec 164 §12): the notes' muted colour. */
.ev-rel { color: #4a4438; font-weight: 400; }
${PERSON_PAGE_CHART_CSS}
.pp-chart { font-family: ${SANS}; }
/* The chart's legend: its items apart (the app's page spaces them under .pp, which the book has not). */
.pp-chart-legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 9.5pt; color: #5c5546; }

/* Other families, sources, index */
.book-back { break-before: page; }
.book-back h2 { font-size: 22.5pt; margin-bottom: 12px; }
.book-small-rod { margin: 0 0 8px; font-size: 11pt; break-inside: avoid; }
.book-sources { font-size: 10pt; }
.book-sources.is-long { column-count: 2; column-gap: 8mm; }
.book-source { break-inside: avoid; margin: 0 0 6px; }
.book-source .book-pn { color: #8a5528; font-weight: 600; font-family: ${SANS}; font-size: 9pt; margin-right: 6px; }
.book-source-scan, .book-source-refs { display: block; color: #5c5546; }
.book-source-scan a { word-break: break-all; }
.book-index { column-count: 2; column-gap: 8mm; font-size: 10pt; line-height: 1.45; }
.book-index-letter { font-weight: 600; color: #8a5528; margin: 8px 0 2px; break-after: avoid; }
.book-index-row { display: flex; align-items: baseline; gap: 4px; break-inside: avoid; }
.book-index-name { min-width: 0; }
.book-index-dots { flex: 1; border-bottom: 1px dotted #c9bfa9; min-width: 8px; }
.book-index-refs { white-space: nowrap; }
.book-index-refs b { font-weight: 600; }
.book-index-see { font-style: italic; color: #4a4438; }
.book-sources-page { page: sources; }
.book-index-page { page: index; }
/* The index of houses (spec 030 §8): by town, a house's numbers and name after the farm, its people */
.book-house-index-note { font-size: 10pt; color: #5c5546; margin: 0 0 10px; }
.book-house { break-inside: avoid; margin: 0 0 8px; }
.book-house-head { margin: 4px 0 1px; }
.book-house-head strong { font-weight: 600; }
.book-house-numbers { display: block; color: #5c5546; font-size: 9.5pt; }
.book-house-person { padding-left: 10px; }
.book-house-history { margin: 2px 0 0 10px; color: #4a4438; font-size: 9.5pt; }
/* The Houses chapter (spec 030 §8, K7.3): a house's heading, its name after the farm, rows of years, tables, notes */
.book-houses-h { font-size: 22.5pt; margin-bottom: 8px; }
.book-houses-intro { color: #4a4438; }
.book-house-ch { margin-top: 18px; border-top: 1px solid #e3dccd; padding-top: 10px; }
.book-house-ch h3 { font-size: 15pt; break-after: avoid; overflow-wrap: anywhere; }
.book-house-alias { color: #4a4438; margin: 1px 0 6px; }
.book-house-text { text-align: justify; hyphens: auto; }
/* A house's location (spec 145 T3): the cut of today's map, never split across pages, its coordinates and the attribution */
.book-house-map { margin: 6px 0 10px; break-inside: avoid; page-break-inside: avoid; max-width: 100%; }
.book-house-map-img { display: block; width: 100%; max-width: 100%; height: auto; border: 1px solid #e3dccd; }
.book-house-map figcaption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1px 12px; margin-top: 3px; font: 9pt ${SANS}; color: #5c5546; }
.book-house-map--words figcaption { margin-top: 0; }
.book-house-map-pos, .book-house-map-attr { overflow-wrap: anywhere; min-width: 0; }
.book-house-map-else { margin: -4px 0 10px; font: 9pt ${SANS}; color: #5c5546; }
.book-house-map-else .hmap-else { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.book-house-map-else a { color: inherit; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
.book-house-map-else .hmap-else-sep { color: #a39a86; }
.book-house-map-else .hmap-else-note { font-style: italic; }
.book-house-story { margin: 4px 0 10px; }
.book-house-story h4.book-house-story-title { font-style: italic; font-weight: 400; color: #4a4438; }
.book-house-story-src { margin: 2px 0 0; text-align: left; }
/* A draft story (spec 145 T8): a small tag above it */
/* The pictures of a house and its town (spec 145 T8): from the web without a fixed size (one that cannot load takes no
   room, its caption with the link stays), never split across pages */
.book-house-figs { display: flex; flex-wrap: wrap; gap: 8px 14px; margin: 6px 0 10px; }
.book-house-fig { margin: 0; flex: 1 1 200px; min-width: 0; max-width: 100%; break-inside: avoid; page-break-inside: avoid; }
.book-house-fig--link { flex-basis: 100%; }
.book-house-img { display: block; max-width: 100%; max-height: 220px; width: auto; height: auto; }
.book-house-fig figcaption { margin-top: 3px; font: 9pt ${SANS}; color: #5c5546; overflow-wrap: anywhere; }
.book-house-fig-what { display: block; color: #4a4438; }
.book-house-fig a { color: #8a5a2b; }
.book-story-houses { font: 12px ${SANS}; margin: 4px 0 0; text-align: left; }
.book-story-houses a { color: #8a5a2b; margin-right: 10px; }
.book-house-rows { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 1px 12px; font-size: 10.5pt; }
.book-house-rows b { font-weight: 600; color: #8a5528; font-variant-numeric: tabular-nums; }
.book-house-table { width: 100%; border-collapse: collapse; font-size: 10.5pt; break-inside: avoid; }
.book-house-table th { text-align: left; font-weight: 600; color: #5c5546; border-bottom: 1px solid #e3dccd; padding: 2px 8px 2px 0; }
.book-house-table td { padding: 2px 8px 2px 0; vertical-align: top; overflow-wrap: anywhere; }
.book-house-fn-mark { color: #8a5528; font: 600 7.5pt ${SANS}; margin-left: 1px; }
.book-house-note { margin-top: 6px; font-size: 10.5pt; }
.book-house-fns { margin-top: 18px; border-top: 1px solid #e3dccd; padding-top: 6px; font-size: 9.5pt; color: #4a4438; }
.book-house-fns p { margin: 0 0 2px; }
.book-house-fns .book-pn { color: #8a5528; font-weight: 600; font-family: ${SANS}; font-size: 9pt; margin-right: 6px; }

/* The window's own controls (the toolbar, the side contents: src/book-window.ts): on screen only */
.book-nv { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin: 0 0 12px; padding: 10px 14px; border-radius: 8px; background: #f6ecd3; color: #7f5500; font: 13px/1.45 ${SANS}; text-align: left; }
.book-nv > span { flex: 1; min-width: 200px; }
.book-nv-compare, .bc-btn { padding: 6px 12px; border-radius: 7px; border: 1px solid #e2cf9f; background: #fffdf8; color: #2b2822; font: 500 13px ${SANS}; cursor: pointer; text-decoration: none; }
.book-compare { width: min(720px, 92vw); max-height: 88vh; padding: 0; border: 1px solid #ddd4c2; border-radius: var(--r-lg, 8px); box-shadow: var(--shadow-lg, 0 4px 14px rgba(20,16,8,.14)); background: #fffdf8; color: #2b2822; font-family: ${SANS}; }
.book-compare[open] { display: flex; flex-direction: column; }
.book-compare::backdrop { background: rgba(20,16,8,.45); }
.bc-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 20px 24px 14px; border-bottom: 1px solid #ece5d6; }
.bc-head h2 { margin: 0; font-size: 19px; }
.bc-sub { margin-top: 2px; font-size: 13px; color: #5c5546; }
.bc-x { width: 32px; height: 32px; border: 0; background: none; font-size: 22px; color: #5c5546; cursor: pointer; }
.bc-body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 24px 24px; }
.bc-foot { display: flex; align-items: center; gap: 8px; padding: 14px 24px; background: #f6f2ea; border-top: 1px solid #ece5d6; }
.bc-btn--primary { background: #3f6b4f; border-color: #3f6b4f !important; color: #fff; font-weight: 600; }
.bc-gap { flex: 1; }
.bc-msg { flex: 1; font-size: 13px; color: #5c5546; }
.book-open-mark { display: inline-flex; vertical-align: -2px; margin-left: 6px; opacity: .8; }
.book-story-approve { font: 13px ${SANS}; margin: 6px 0 0; }
.book-story-approve a { color: #8a5a2b; }
${STORY_COMPARE_CSS}

/* Phone, tablet, a phone held sideways */
@media (max-width: 1024px) { .book-sheet { padding: 32px 28px; } }
@media (max-width: 640px) {
    body { font-size: 16px; }
    .book-sheet { padding: 24px 16px; margin: 0; box-shadow: none; }
    .book-title-page { min-height: 70vh; }
    .book-title-page h1 { font-size: 28px; }
    .book-rod-name { font-size: 26px; }
    .book-family-head h2 { font-size: 22px; }
    .book-grid { grid-template-columns: minmax(0, 1fr); gap: 0; }
    .book-grid dd { margin-bottom: 6px; }
    .book-places { grid-template-columns: 96px minmax(0, 1fr) max-content; column-gap: 8px; }
    .book-lineage-row { grid-template-columns: 30px minmax(0, 1fr) 52px; gap: 6px; }
    .book-lineage-text { padding-left: calc(var(--lv, 0) * 12px) !important; }
    .book-pair { grid-template-columns: minmax(0, 1fr); }
    .book-clips { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .book-mats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .book-mat--wide { grid-column: 1 / -1; }
    .book-index, .book-sources.is-long { column-count: 1; }
    .book-house-person, .book-house-history { padding-left: 6px; margin-left: 0; }
    .book-house-rows { grid-template-columns: 64px minmax(0, 1fr); gap: 1px 8px; }
    .pp-row { grid-template-columns: 52px 18px minmax(0, 1fr); }
    .book-howto h2 { font-size: 22px; }
    .book-legend { gap: 6px 10px; }
    .book-proof th, .book-proof td { padding-right: 6px; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) { .book-title-page { min-height: auto; padding: 24px 0; } }

@page { size: A4; margin: 20mm 22mm 22mm; @bottom-center { content: counter(page); font: 10pt 'Strom Serif', Georgia, serif; color: #5c5546; } }
@page front { @bottom-center { content: none; } @top-left { content: none; } }
/* The fan's page turned (spec 169 §3, D2): A4 landscape in the middle of the portrait book; a browser without named
   pages prints the same section on a portrait page, the fan scaled to the type area's width. */
.book-fan { page: fan; }
@page fan { size: A4 landscape; margin: 16mm 22mm 16mm; @bottom-center { content: counter(page); font: 10pt 'Strom Serif', Georgia, serif; color: #5c5546; } }
@media print {
    body { background: #fff; font-size: 12pt; }
    .book { max-width: none; }
    .book-sheet { padding: 0; margin: 0; box-shadow: none; background: #fff; }
    .book-sheet + .book-sheet { break-before: page; }
    .book-toolbar, .book-nv, .book-compare, .book-story-approve, .book-research-controls, .book-house-map-else { display: none !important; }
    .book-title-page { min-height: 240mm; }
    a { text-decoration: none; }
    .book-source-scan a[data-print]::after { content: attr(data-print); }
    .book-source-scan a[data-print] span { display: none; }
    .book-fan { break-inside: avoid; }
    .book-fan h2 { font-size: 18pt; break-after: avoid; }
    .book-fan-meta { margin-bottom: 4mm; break-after: avoid; }
    .book-fan-fig svg { max-height: 146mm; }
    .book-fan-zoom, .book-fan-hint, .book-fan-tap { display: none !important; }
    .book-fan a { pointer-events: none; }
}

/* The selection indicator (src/ui/sel-css.ts), last: the story comparison's tabs */
${SEL_RULES_CSS}`;
