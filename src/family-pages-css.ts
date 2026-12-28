/**
 * The family pages' file (spec 026 §0.2, §8): the rules a file of many pages
 * adds after the person page's (personPageFileCss) — the column of 960 px,
 * one page shown at a time, the lineage's and the hub's blocks, the contents
 * of the file and the separators without the script, the dark scheme of the
 * system (§8.2), print of the shown page only (§8.3) — and PAGE_SET_SCRIPT,
 * which shows the page of the address's hash (§0.5).
 *
 * Breakpoints as everywhere (src/breakpoints.ts): phone ≤ 640, tablet
 * 641–1024, desktop > 1024, a phone held sideways; touch targets ≥ 44 px on
 * coarse pointers, hover only under (hover: hover).
 */

import { PERSON_PAGE_LIGHT_TOKENS } from './person-page-css.js';
import { PERSON_PAGE_VIZ_LIGHT_TOKENS } from './person-page-viz-css.js';
import { PAGE_SET_SEARCH_JS } from './family-pages-search.js';
import { rodTimelineScript } from './rod-timeline-wire.js';
import { SEL_DARK_DECLS } from './ui/sel-css.js';
import { HISTORY_KINDS } from './history.js';
import { HOUSE_PAGE_CSS } from './house-page-css.js';
import { HOUSES_GALLERY_CSS } from './houses-gallery-css.js';

/** The lineage bars' colour (light / dark), next to the person page's tokens. */
const LIGHT_EXTRA = '--rod-bar: #9fb8a6; --sp-frame: #d0c6b2; --tint: #f1ece1; --hist: #f3e3cf;';

/** §8.2: the person page's tokens in the dark of the system (the design's values). */
const DARK_TOKENS = [
    '--surface: #2c2a24', '--surface-2: #26241f', '--surface-modal: #2c2a24', '--card-bg-2: #26241f',
    '--text: #e8e3d6', '--text-light: #b3aa97', '--text-faint: #9e9683',
    '--border: #4a4538', '--divider: #3a362d',
    '--primary: #8fbf9f', '--primary-soft: #33403a', '--on-primary: #1c1a15',
    '--accent: #c98d59', '--accent-text: #d9a272', '--hover-bg: #35322a',
    '--hist-bg: #34312a', '--hist-mark: #a89f8d', '--hist-place: #6fb3c6', '--hist-local: #d19a4a',
    '--hist-text: #cfc6b4', '--hist-place-text: #9fd2e0', '--hist-local-text: #e9c77f',
    '--map-land: #26241f', '--map-land2: #34312a', '--map-geo: #5d5749', '--map-label-bg: rgba(44, 42, 36, .85)',
    '--map-water: #3f4d57', '--map-ring: #4a463c', '--map-anchor: #8a8270', '--map-region: #3a372f',
    '--chart-young: #5a503d', '--chart-life: #4a4538', '--chart-married: #4f6d58', '--chart-band1: #34312a', '--chart-band2: #433e33',
    '--rod-bar: #6f8f78', '--sp-frame: #575143', '--tint: #35322a', '--hist: #4d3d2a',
].join('; ') + ';';

/** The file's tokens: the lineage bars and the frame, the system's dark scheme (the selection indicator's dark tokens too). */
const ROOT_CSS = `
:root { ${LIGHT_EXTRA} }
@media screen and (prefers-color-scheme: dark) { :root { ${DARK_TOKENS} ${SEL_DARK_DECLS} color-scheme: dark; } }
`;

/** Paper's tokens in print (the file only: the app keeps its own). */
const PRINT_ROOT_CSS = `  :root { ${PERSON_PAGE_LIGHT_TOKENS} ${PERSON_PAGE_VIZ_LIGHT_TOKENS} ${LIGHT_EXTRA} color-scheme: light; }
`;

/** The pages' rules without the file's tokens (the app's window takes them, on the app's tokens). */
export const FAMILY_PAGES_BODY_CSS = `.pp-file.sp-file { max-width: 960px; padding: 28px 40px 40px; }
.sp-page { display: block; }
.sp-on .sp-page { display: none; }
.sp-on .sp-page.sp-cur, .sp-on .sp-page:target { display: block; }
/* Without the script every page under the other, a thin rule with the page's address between them (3i). */
html:not(.sp-on) .sp-page + .sp-page { margin-top: 40px; }
html:not(.sp-on) .sp-page + .sp-page::before { content: "#" attr(id); display: block; margin-bottom: 24px; padding-top: 8px; border-top: 1px solid var(--border); font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; color: var(--text-faint); text-align: center; overflow-wrap: anywhere; }
.sp-toc-file { display: none; }
html:not(.sp-on) .sp-toc-file { display: block; margin-bottom: 32px; padding: 18px 20px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); }
.no-js:not(.sp-zip) .sp-fbar, .no-js .sp-map { display: none !important; }
.no-js .sp-search, .no-js .sp-fbar-nav, .no-js .sp-fbar-lupa, .no-js .sp-fbar-menu, .no-js .sp-fbar-cancel { display: none !important; }
.sp-toc-h { margin: 0 0 8px; font-family: var(--font-serif); font-size: 20px; font-weight: 600; }
.sp-toc-row { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 12px; font-size: 14px; line-height: 1.55; }
.sp-toc-row > span:first-child { color: var(--text-light); }
.sp-toc-row a { color: var(--primary); overflow-wrap: anywhere; }
.sp-print-foot { display: none; }

/* The blocks of a lineage, a branch, the hub, a family and an index. */
.sp-body { display: flex; flex-direction: column; gap: 32px; color: var(--text); }
.sp-body .pp-link { color: var(--primary); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px; }
.sp-crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; margin: 0 0 16px; font-size: 13.5px; color: var(--text-light); }
.sp-crumbs a { color: var(--primary); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px; display: inline-flex; align-items: center; min-height: 32px; }
.sp-crumbs [aria-current] { display: inline-flex; align-items: center; min-height: 32px; overflow-wrap: anywhere; }
.sp-crumbs .sp-sep { color: var(--text-faint); }
/* "‹ the page above" is the phone's breadcrumb only (§3.2): wider, the whole path (no repeated target). */
.sp-crumbs > .sp-crumb-back { display: none; }
.sp-head { display: flex; flex-direction: column; gap: 10px; }
.sp-kicker { font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent-text); font-weight: 600; }
.sp-h1 { margin: 0; font-family: var(--font-serif); font-size: 38px; line-height: 1.12; font-weight: 600; text-wrap: balance; overflow-wrap: anywhere; }
.sp-h2 { margin: 0 0 4px; font-family: var(--font-serif); font-size: 22px; font-weight: 600; }
.sp-h3 { margin: 0 0 4px; font-size: 11px; font-weight: 400; color: var(--text-faint); }
.sp-founder, .sp-sub { margin: 0; font-size: 15.5px; color: var(--text-light); }
.sp-stats { margin: 0; display: flex; flex-wrap: wrap; gap: 4px 6px; font-size: 14px; color: var(--text-light); }
.sp-stat { white-space: nowrap; }
.sp-stat strong { color: var(--text); font-weight: 600; }
.sp-facts { margin: 0; padding-top: 4px; display: grid; grid-template-columns: minmax(80px, 120px) minmax(0, 1fr); gap: 6px 14px; font-size: 14.5px; }
.sp-facts dt { color: var(--text-light); }
.sp-facts dd { margin: 0; overflow-wrap: anywhere; }
.sp-faint { color: var(--text-faint); }
.sp-yrs { color: var(--text-light); font-size: 14px; white-space: nowrap; }
.sp-nw { white-space: nowrap; }
.sp-block { display: flex; flex-direction: column; gap: 6px; }
.sp-charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 18px 32px; }
.sp-chart { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.sp-bar-row { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 10px; align-items: center; min-height: 18px; }
.sp-bar-row--place { grid-template-columns: minmax(0, 150px) minmax(0, 1fr); }
.sp-bar-k { font-size: 12.5px; line-height: 1.25; overflow-wrap: anywhere; }
.sp-bar-gen { font-family: var(--font-serif); font-size: 13px; color: var(--text-light); }
.sp-bar-n { color: var(--text-faint); }
.sp-axis { position: relative; height: 9px; background: var(--surface-2); border-radius: 2px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sp-bar { position: absolute; top: 0; bottom: 0; background: var(--rod-bar); border-radius: 2px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sp-ticks { display: flex; justify-content: space-between; margin-left: 44px; font-size: 11px; color: var(--text-faint); }
.sp-chart:has(.sp-bar-row--place) .sp-ticks { margin-left: 0; }
/* "+ N more" / "Less" of a list of places: the fold holds its label only and stands at the list's end; what follows
   it (.sp-rest) opens in the layout of the list: a line of text, the bars of the chart, the timeline's two columns. */
.sp-morepl { order: 2; margin: 0; }
.sp-morepl > summary { display: inline-block; padding: 2px 0; font-size: 13px; color: var(--primary); cursor: pointer; list-style: none; white-space: nowrap; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px; }
.sp-morepl > summary::-webkit-details-marker { display: none; }
.sp-morepl > summary:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.sp-morepl-less, .sp-morepl[open] .sp-morepl-n, .sp-rest, .sp-pls-sep { display: none; }
.sp-morepl[open] .sp-morepl-less { display: inline; }
.sp-morepl[open] ~ .sp-rest, .sp-morepl[open] ~ .sp-tl-chart .sp-rest { display: contents; }
.sp-chart > .sp-ticks { order: 1; }
.sp-pls { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: .3em; }
.sp-pls:has(> .sp-morepl[open]) .sp-pls-sep { display: inline; }
.sp-pls-i { min-width: 0; }
.sp-pls .sp-morepl > summary { padding: 0; font-size: inherit; }
.sp-pls-end { order: 3; }
/* What follows the fold (the map): the dot stays with the fold, never starting a line. */
.sp-pls--on .sp-morepl > summary::after { content: "\\00a0\\00b7"; content: "\\00a0\\00b7" / ""; display: inline-block; color: var(--text-faint); }
.sp-tl-over > .sp-tl-chart { order: 1; }
.sp-tl-over > .sp-tl-note { order: 3; }
.sp-gen-h { display: flex; align-items: baseline; gap: 12px; margin: 0; padding: 14px 0 6px; border-bottom: 1px solid var(--border); font-weight: 400; }
.sp-roman { font-family: var(--font-serif); font-size: 22px; font-weight: 600; color: var(--accent-text); min-width: 40px; }
.sp-gen-meta { font-size: 13px; color: var(--text-light); }
.sp-row { display: flex; flex-direction: column; gap: 3px; padding: 10px 0 10px 4px; border-bottom: 1px solid var(--divider); }
.sp-row p { margin: 0; }
.sp-row-main { line-height: 1.5; overflow-wrap: anywhere; }
.sp-row-main > .pp-link:first-child, .sp-row-main > :first-child { font-size: 16px; font-weight: 600; }
.sp-meta { font-size: 13px; color: var(--text-faint); }
.sp-row-sub { font-size: 13px; color: var(--text-faint); }
.sp-row-note { font-size: 13px; font-style: italic; color: var(--text-light); }
.sp-row--young .sp-row-main { color: var(--text-light); }
.sp-unions { list-style: none; margin: 4px 0 0 2px; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sp-union { padding-left: 12px; border-left: 2px solid var(--divider); font-size: 14px; line-height: 1.6; }
.sp-union-line { overflow-wrap: anywhere; }
.sp-union-line .sp-nw { color: var(--accent-text); }
.sp-rodref { color: var(--text-light); }
.sp-kids > summary { display: inline-flex; align-items: center; min-height: 28px; color: var(--text-light); cursor: pointer; }
.sp-kid-list { margin: 2px 0; font-size: 13.5px; }
.sp-kid { white-space: normal; }
.sp-teaser { display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; border-radius: var(--r-lg, 8px); background: var(--surface-2); }
.sp-teaser-h { margin: 0; font-family: var(--font-serif); font-size: 18px; font-weight: 600; }
.sp-btns { display: flex; flex-wrap: wrap; gap: 8px; }
.sp-btn { min-height: 40px; display: inline-flex; align-items: center; padding: 0 14px; border-radius: 8px; border: 1px solid var(--sp-frame); background: var(--surface); color: var(--text); font: inherit; font-size: 14px; text-decoration: none; cursor: pointer; }
.sp-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
.sp-card { display: flex; flex-direction: column; gap: 8px; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--surface); color: var(--text); font: inherit; text-align: left; text-decoration: none; cursor: pointer; min-width: 0; }
.sp-card-t { font-family: var(--font-serif); font-size: 21px; font-weight: 600; overflow-wrap: anywhere; }
.sp-card-f { font-size: 13.5px; color: var(--text-light); overflow-wrap: anywhere; }
.sp-card-m { font-size: 13px; color: var(--text-faint); }
.sp-card-go { font-size: 14px; color: var(--primary); font-weight: 600; }
.sp-card .sp-axis { height: 8px; }
.sp-cross { display: flex; flex-direction: column; gap: 4px; }
.sp-cross-row { display: flex; flex-wrap: wrap; gap: 0 10px; align-items: baseline; padding: 8px 0; border-bottom: 1px solid var(--divider); font-size: 14.5px; overflow-wrap: anywhere; }
.sp-cross-rods { font-size: 13px; color: var(--text-faint); }
.sp-partners { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
.sp-partner { display: flex; flex-direction: column; gap: 4px; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); min-width: 0; }
.sp-partner-name { font-family: var(--font-serif); font-size: 20px; font-weight: 600; line-height: 1.25; overflow-wrap: anywhere; }
.sp-fam-page { display: flex; flex-direction: column; gap: 30px; }
.sp-sym { color: var(--accent-text); font-weight: 400; }
.sp-other { display: flex; flex-wrap: wrap; gap: 0 8px; align-items: baseline; padding: 10px 14px; border-radius: var(--r-lg, 8px); background: var(--card-bg-2); font-size: 14px; overflow-wrap: anywhere; }
.sp-other-pre { color: var(--text-light); }
.sp-partner { gap: 10px; }
.sp-partner-top { display: flex; gap: 14px; align-items: flex-start; }
.sp-portrait { width: 64px; height: 80px; flex: none; border-radius: 6px; object-fit: cover; background-color: var(--card-bg-2); }
.sp-partner-id { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sp-role { font-size: 12px; color: var(--text-faint); text-transform: uppercase; letter-spacing: 0.06em; }
.sp-pfacts, .sp-mfacts { margin: 0; display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 3px 10px; font-size: 14px; }
.sp-mfacts { flex: 1 1 280px; gap: 4px 10px; font-size: 14.5px; }
.sp-pfacts dt, .sp-mfacts dt { color: var(--text-light); }
.sp-pfacts dd, .sp-mfacts dd { margin: 0; overflow-wrap: anywhere; }
.sp-prow { font-size: 13.5px; color: var(--text-light); overflow-wrap: anywhere; }
.sp-go { align-self: flex-start; min-height: 36px; display: inline-flex; align-items: center; padding: 0 12px; border-radius: 8px; border: 1px solid var(--sp-frame); background: none; font: inherit; font-size: 13.5px; font-weight: 600; color: var(--primary); text-decoration: none; cursor: pointer; }
.sp-mar { display: flex; flex-wrap: wrap; gap: 16px 24px; align-items: flex-start; }
.sp-clipbox { flex: 0 1 300px; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sp-clip { display: flex; flex-direction: column; gap: 6px; color: inherit; text-decoration: none; cursor: zoom-in; min-width: 0; }
button.sp-clip { margin: 0; padding: 0; border: 0; background: none; font: inherit; text-align: start; }
.sp-clip-scan { margin: 0; font-size: 12.5px; overflow-wrap: anywhere; }
.sp-clip-img { width: 100%; aspect-ratio: var(--pp-ar, 5 / 2); border-radius: 6px; border: 1px solid var(--border); background-size: contain; object-fit: contain; }
.sp-clip-cap { font-size: 12.5px; color: var(--text-light); }
.sp-res, .sp-src { margin: 0; font-size: 15px; overflow-wrap: anywhere; }
.sp-houses-note { font-family: inherit; font-size: 12.5px; font-weight: 400; color: var(--text-light); }
.sp-houses-t { width: 100%; border-collapse: collapse; font-size: 15px; font-variant-numeric: tabular-nums; }
.sp-houses-t th { padding: 4px 12px 6px 0; text-align: left; font-size: 12.5px; font-weight: 600; color: var(--text-light); border-bottom: 1px solid var(--divider); }
.sp-houses-t td { padding: 8px 12px 8px 0; vertical-align: baseline; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.sp-houses-t td + td, .sp-houses-t th + th { white-space: nowrap; }
.sp-src { font-size: 14px; color: var(--text-light); }
.sp-kids-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
.sp-kidcard { display: flex; flex-direction: column; gap: 2px; padding: 11px 13px; border: 1px solid var(--divider); border-radius: var(--r-lg, 8px); min-width: 0; overflow-wrap: anywhere; }
.sp-kidcard--young { background: var(--card-bg-2); color: var(--text-light); }
.sp-kid-name { font-size: 15px; font-weight: 600; }
.sp-kid-note { font-size: 13px; color: var(--text-light); }
.sp-kid-rel { font-size: 13px; font-style: italic; color: var(--text-light); }
.sp-aka { font-size: 13.5px; color: var(--text-faint); overflow-wrap: anywhere; }
.sp-together-note { color: var(--text-light); }
.sp-couple-photo { margin: 0; max-width: 420px; display: flex; flex-direction: column; gap: 6px; }
.sp-couple-img { display: block; box-sizing: border-box; width: 100%; border-radius: 6px; border: 1px solid var(--border); }
img.sp-couple-img { height: auto; }
span.sp-couple-img { aspect-ratio: var(--pp-ar, 4 / 3); background-size: contain; }
.sp-couple-photo figcaption { font-size: 12.5px; color: var(--text-light); }
.sp-story .pp-couple-story { margin: 0; }
.sp-pfam { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
.sp-pfam-none { margin: 0; font-size: 14px; color: var(--text-light); }
.sp-famcard { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; width: 100%; box-sizing: border-box; padding: 12px 16px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: none; font: inherit; color: var(--text); text-align: left; text-decoration: none; cursor: pointer; overflow-wrap: anywhere; }
.sp-famcard-t { font-size: 15px; font-weight: 600; }
.sp-famcard-m { font-size: 13.5px; color: var(--text-light); }
.sp-famcard-go { margin-left: auto; font-size: 13.5px; font-weight: 600; color: var(--primary); }
.sp-oddil { display: flex; flex-direction: column; gap: 4px; padding: 12px 16px; border-radius: var(--r-lg, 8px); background: var(--card-bg-2); }
.sp-oddil-k { font-size: 12px; color: var(--text-faint); text-transform: uppercase; letter-spacing: 0.06em; }
.sp-oddil-t { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
.sp-oddil-l { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; font-size: 14px; overflow-wrap: anywhere; }
.sp-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
.sp-list > li { padding: 8px 0; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.sp-foot { margin-top: 40px; padding-top: 14px; border-top: 1px solid var(--divider); display: flex; flex-direction: column; gap: 2px; font-size: 12.5px; color: var(--text-faint); }
.sp-foot p { margin: 0; }
.sp-body .book-index { columns: 2 280px; column-gap: 32px; font-size: 14px; line-height: 1.6; }
.sp-body .book-index-letter { break-after: avoid; margin: 12px 0 4px; font-family: var(--font-serif); font-size: 18px; font-weight: 600; color: var(--accent-text); }
.sp-body .book-index-row { break-inside: avoid; overflow-wrap: anywhere; }
.sp-body .book-index-see { color: var(--text-faint); font-style: italic; }
@media (hover: hover) {
  .sp-card:hover, .sp-famcard:hover { border-color: var(--primary); }
  .sp-btn:hover, .sp-go:hover { background: var(--hover-bg); }
  .sp-body .pp-link:hover, .sp-crumbs a:hover { text-decoration-thickness: 2px; }
}
.sp-card:focus-visible, .sp-famcard:focus-visible, .sp-btn:focus-visible, .sp-go:focus-visible, .sp-clip:focus-visible, .sp-crumbs a:focus-visible, .sp-toc-row a:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
/* Tablet: a narrower margin. */
@media (min-width: 641px) and (max-width: 1024px) { .pp-file.sp-file { padding: 24px 28px 36px; } }
/* Phone: 16 px margins, a smaller heading, cards under each other, the breadcrumb only "‹ the page above". */
@media (max-width: 640px) {
  .pp-file.sp-file { padding: 16px 16px 28px; }
  .sp-houses-t { font-size: 14px; }
  .sp-houses-t td, .sp-houses-t th { padding-right: 8px; }
  .sp-h1 { font-size: 29px; }
  .sp-cards, .sp-partners { grid-template-columns: minmax(0, 1fr); }
  .sp-charts { grid-template-columns: minmax(0, 1fr); }
  .sp-toc-row { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .sp-crumbs > :not(.sp-crumb-back) { display: none; }
  .sp-crumbs > .sp-crumb-back { display: inline-flex; }
  .sp-facts { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .sp-facts dd { margin-bottom: 6px; }
  .sp-fam-page { gap: 24px; }
  .sp-partner { padding: 14px 14px; }
  .sp-clipbox { flex-basis: 100%; }
  .sp-couple-photo { max-width: 100%; }
}
/* A phone held sideways: the phone's margins, partners' cards beside each other (8c). */
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .pp-file.sp-file { padding: 16px 24px 28px; }
  .sp-h1 { font-size: 29px; }
  .sp-partners { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (pointer: coarse) {
  .sp-crumbs a, .sp-crumbs [aria-current], .sp-crumb-back { min-height: 44px; }
  .sp-crumb-back, .sp-kids > summary { min-width: 44px; }
  .sp-btn, .sp-kids > summary, .sp-go, .sp-famcard { min-height: 44px; }
  .sp-toc-row a { display: inline-block; padding: 10px 0; }
  .sp-clip-scan a { display: inline-flex; align-items: center; min-height: 44px; }
}
/* Chosen people (1102 §4.2): groups by line; a line of ancestors (§4.3): generations in Kekulé order. */
.sp-sel { display: flex; flex-direction: column; gap: 22px; }
.sp-sel-group { display: flex; flex-direction: column; }
.sp-sel-h { margin: 0 0 4px; padding-bottom: 6px; border-bottom: 1px solid var(--border); font-size: 15px; font-weight: 600; color: var(--text-light); overflow-wrap: anywhere; }
.sp-sel-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; padding: 9px 0; border-bottom: 1px solid var(--divider); font-size: 15px; overflow-wrap: anywhere; }
.sp-sel-n { font-weight: 600; min-width: 0; }
.sp-sel-d { flex: 1 1 200px; font-size: 13.5px; color: var(--text-light); }
.sp-anc { display: flex; flex-direction: column; gap: 18px; }
.sp-anc-gen { display: flex; flex-direction: column; }
.sp-anc-h { --gr: var(--accent-text); }
.sp-anc-h .sp-roman { color: var(--gr); }
.sp-anc-gt { font-family: var(--font-serif); font-size: 18px; font-weight: 600; }
.sp-anc-row { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 12px; align-items: baseline; padding: 9px 0; border-bottom: 1px solid var(--divider); }
.sp-anc-rel { font-size: 13px; color: var(--text-light); overflow-wrap: anywhere; }
.sp-anc-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; min-width: 0; font-size: 15px; overflow-wrap: anywhere; }
.sp-anc-n { font-weight: 600; }
.sp-anc-rod { font-size: 13px; color: var(--text-faint); }
.sp-anc-row--none .sp-anc-unk { font-style: italic; color: var(--text-faint); }
.sp-anc-sum { display: inline-flex; align-items: center; min-height: 36px; font-size: 14px; color: var(--primary); cursor: pointer; }
.sp-anc-more[open] > .sp-anc-sum { display: none; }
.sp-anc-sum:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
@media (hover: hover) { .sp-anc-sum:hover { text-decoration: underline; } }
@media (max-width: 640px) {
  .sp-anc-row { grid-template-columns: 84px minmax(0, 1fr); gap: 10px; }
  .sp-anc-rel { font-size: 12px; }
}
@media (pointer: coarse) {
  .sp-anc-sum { min-height: 44px; }
  .sp-sel-n > .pp-link, .sp-anc-n > .pp-link { display: inline-flex; align-items: center; min-height: 44px; padding-block: 0; margin-block: 0; }
  .sp-sel-row, .sp-anc-row { padding: 2px 0; }
}
/* The fan over the table of ancestors (spec 169 §5): the person page's Ancestors section (person-page-css), the column's
   whole width; a fan of six rings or more is taller (the phone's less), the touch line only on touch, the note always
   (in print too). */
.sp-anc-fan { margin: 4px 0 20px; width: 100%; align-self: stretch; }
.sp-anc-fan > .pp { width: 100%; max-width: none; margin: 0; padding: 0; background: none; gap: 0; }
.sp-anc-fan > .pp > * { max-width: none; }
.sp-anc-fan .pp-anc-fan { margin-top: 0; }
.sp-anc-fan .pp-anc-fan.sp-fan-deep { --fan-grow: 140px; }
.sp-anc-fan .pp-anc-tap { display: none; }
.sp-anc-fan .sp-anc-fan-note { display: block; }
@media (pointer: coarse) { .sp-anc-fan .pp-anc-tap { display: block; } }
@media (max-width: 640px) {
  /* Edge to edge as on a person page, the bleed on the section itself: nothing past its box. */
  .sp-anc-fan { margin-inline: -16px; width: auto; }
  .sp-anc-fan .pp-anc-fan { margin-inline: 0; }
  .sp-anc-fan .pp-anc-legend, .sp-anc-fan .pp-anc-tap { padding-inline: 16px; }
  .sp-anc-fan .pp-anc-fan.sp-fan-deep { --fan-grow: 84px; }
}
/* The whole tree (spec 026 P3 §1, §2.3): its introduction, the choice of a line, "Other families". */
.sp-counts { display: flex; flex-wrap: wrap; gap: 2px 6px; }
.sp-counts > span { white-space: nowrap; }
.sp-counts > span:not(:last-child)::after { content: "\\00a0\\00b7"; color: var(--text-faint); }
.sp-mainpl { margin: 0; font-size: 14.5px; color: var(--text-light); overflow-wrap: anywhere; }
.sp-mainpl .sp-sep { margin: 0 2px; color: var(--text-faint); }
.sp-rods, .sp-pairs, .sp-idx { display: flex; flex-direction: column; gap: 12px; }
.sp-rods-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.sp-rods-head .sp-h2 { margin: 0; }
.sp-sort { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 3px; border-radius: var(--r-lg, 8px); background: var(--tint, var(--surface-2)); }
.sp-sort button { min-height: 32px; margin: 0; padding: 6px 10px; border: 0; border-radius: 7px; background: none; font: inherit; font-size: 13.5px; color: var(--text-light); cursor: pointer; }
.sp-sort button[aria-checked="true"] { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, .12); }
.sp-rods .sp-cards { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
.sp-card--other { border-style: dashed; border-color: var(--sp-frame); background: var(--surface-2); }
.sp-rods-f .sp-search { max-width: 320px; }
.sp-rods-f .sp-q { height: 40px; }
.sp-raxis, .sp-rrow-a { display: grid; grid-template-columns: 210px minmax(0, 1fr) 48px; gap: 12px; }
.sp-raxis-t { grid-column: 2; position: relative; height: 16px; font-size: 11px; color: var(--text-faint); }
.sp-raxis-t > span { position: absolute; top: 0; transform: translateX(-50%); }
.sp-rrows { margin: 0; padding: 0; list-style: none; }
.sp-rrow[hidden] { display: none; }
.sp-rrow-a { box-sizing: border-box; width: 100%; align-items: center; min-height: 40px; padding: 8px 0; border-top: 1px solid var(--divider); color: var(--text); text-decoration: none; }
.sp-rrow-n { font-weight: 600; overflow-wrap: anywhere; }
.sp-rrow-c { text-align: right; font-size: 13.5px; color: var(--text-light); font-variant-numeric: tabular-nums; }
.sp-rrows-all { align-self: flex-start; min-height: 44px; margin: 0; padding: 0 4px; border: 0; background: none; font: inherit; font-size: 14.5px; color: var(--primary); cursor: pointer; }
.sp-rrows-all[hidden] { display: none; }
.sp-orow { box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; width: 100%; min-height: 48px; padding: 12px 0; border-top: 1px solid var(--border); color: var(--text); text-decoration: none; }
.sp-orow-n { font-weight: 600; }
.sp-orow-d { flex: 1 1 auto; font-size: 14px; color: var(--text-light); }
.sp-orow-go { color: var(--primary); }
.sp-pairs { gap: 0; }
.sp-pairs-head { margin: 0 0 6px; font-size: 14px; color: var(--text-light); }
.sp-pair { border-bottom: 1px solid var(--divider); }
.sp-pair-s { display: flex; flex-wrap: wrap; align-items: center; gap: 0 6px; min-height: 44px; font-size: 15px; cursor: pointer; list-style: none; }
.sp-pair-s::-webkit-details-marker { display: none; }
.sp-pair-s::after { content: "▸"; color: var(--text-faint); }
.sp-pair[open] > .sp-pair-s::after { content: "▾"; }
.sp-pair-n { font-weight: 600; overflow-wrap: anywhere; }
.sp-pair-c { font-size: 14px; color: var(--text-light); }
.sp-pair-l { margin: 0 0 10px 4px; padding: 0 0 0 12px; list-style: none; border-left: 2px solid var(--divider); font-size: 14px; line-height: 1.8; overflow-wrap: anywhere; }
.sp-pairs-more { margin: 10px 0 0; font-size: 14px; }
.sp-ofams { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 0 28px; }
.sp-ofam { min-width: 0; padding: 12px 0; border-top: 1px solid var(--divider); }
.sp-ofam-h { margin: 0; font-family: var(--font-serif); font-size: 18px; font-weight: 600; overflow-wrap: anywhere; }
.sp-ofam-m { margin: 2px 0 6px; font-size: 13px; color: var(--text-faint); }
.sp-ofam-l { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 14.5px; line-height: 1.5; }
.sp-ofam-p { overflow-wrap: anywhere; }
.sp-ofam-u, .sp-ofam-to { display: block; padding-left: 12px; font-size: 13.5px; color: var(--text-light); }
.sp-ofam--none { grid-column: 1 / -1; }
.sp-ofam-names { margin: 0; display: flex; flex-wrap: wrap; gap: 4px 18px; font-size: 14.5px; }
.sp-ofam-abc { margin: 0; }
.sp-rodpick { position: relative; flex: none; min-width: 0; }
.sp-rodpick-btn { box-sizing: border-box; display: inline-flex; align-items: center; gap: 6px; max-width: 300px; min-height: 34px; padding: 0 12px; border: 1px solid var(--sp-frame); border-radius: 8px; background: var(--surface); color: var(--text); font-size: 14px; white-space: nowrap; cursor: pointer; list-style: none; }
.sp-rodpick-btn::-webkit-details-marker { display: none; }
.sp-rodpick-v { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.sp-rodpick-chev { color: var(--text-faint); }
.sp-rodpick-pop { position: absolute; top: calc(100% + 6px); left: 0; z-index: 40; box-sizing: border-box; width: 380px; max-width: calc(100vw - 32px); padding: 8px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--surface); color: var(--text); box-shadow: var(--shadow-lg, 0 4px 14px rgba(20, 16, 8, .14)); }
.sp-rodpick-q { box-sizing: border-box; width: 100%; height: 40px; margin: 0 0 6px; padding: 0 10px; font: inherit; font-size: 16px; color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; -webkit-appearance: none; appearance: none; }
.sp-rodpick-q:focus { outline: 2px solid var(--primary); outline-offset: -1px; border-color: var(--primary); }
.sp-rodpick-list { margin: 0; padding: 0; list-style: none; max-height: 360px; overflow-y: auto; overscroll-behavior: contain; }
.sp-rodpick-list > li[hidden] { display: none; }
.sp-rodpick-a { box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr) 72px 36px; gap: 10px; align-items: center; width: 100%; min-height: 44px; padding: 6px 8px; border-radius: 8px; color: var(--text); font-size: 14.5px; text-decoration: none; }
.sp-rodpick-tree .sp-rodpick-a, .sp-rodpick-other .sp-rodpick-a { grid-template-columns: minmax(0, 1fr) auto; min-height: 48px; }
.sp-rodpick-other { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--divider); }
.sp-rodpick-n { min-width: 0; overflow-wrap: anywhere; }
.sp-rodpick-sub { color: var(--text-light); }
.sp-rodpick-bar { position: relative; height: 6px; border-radius: 3px; background: var(--tint, var(--surface-2)); }
.sp-rodpick-bar > span { position: absolute; top: 0; bottom: 0; border-radius: 3px; background: var(--rod-bar); }
.sp-rodpick-c { text-align: right; font-size: 13px; color: var(--text-light); font-variant-numeric: tabular-nums; }
/* A line's row is a .sel-opt row (src/ui/sel-css.ts) on its <li>: the current one has the fill and the line under it. */
.sp-rodpick-none { margin: 8px; font-size: 14px; color: var(--text-light); }
.sp-rodpick-none[hidden] { display: none; }
.sp-rodpick-btn:focus-visible, .sp-rodpick-a:focus-visible, .sp-sort button:focus-visible, .sp-pair-s:focus-visible, .sp-rrow-a:focus-visible, .sp-orow:focus-visible, .sp-rrows-all:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
@media (hover: hover) {
  .sp-rrow-a:hover, .sp-orow:hover { background: var(--hover-bg); }
  .sp-rodpick-btn:hover { border-color: var(--primary); }
  .sp-pair-s:hover, .sp-rrows-all:hover { color: var(--primary); }
}
@media (max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .sp-fbar--rod .sp-fbar-home { display: none; }
  .sp-fbar--rod .sp-rodpick { flex: 1 1 auto; }
  .sp-fbar--rod .sp-rodpick-btn { width: 100%; max-width: none; min-height: 40px; }
  .sp-rodpick { position: static; }
  .sp-rodpick-btn { max-width: 150px; }
  .sp-rodpick-pop { top: 100%; left: 0; right: 0; width: auto; max-width: none; border-width: 1px 0; border-radius: 0 0 var(--r-lg, 8px) var(--r-lg, 8px); }
  .sp-fbar--q .sp-rodpick { display: none; }
  .sp-raxis { display: none; }
  .sp-rrow-a { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; }
  .sp-rrow-a > .sp-axis { grid-column: 1 / -1; grid-row: 2; }
}
@media (max-width: 640px) { .sp-ofams { grid-template-columns: minmax(0, 1fr); } }
@media (pointer: coarse) {
  .sp-rodpick-btn, .sp-fbar--rod .sp-rodpick-btn, .sp-sort button, .sp-rrow-a { min-height: 44px; }
  .sp-sort button { min-width: 44px; }
  .sp-rodpick-q, .sp-rods-f .sp-q, .sp-fbar .sp-q { height: 44px; }
  .sp-fbar-home { min-height: 44px; line-height: 44px; }
  .sp-ofam-names > span, .sp-ofam-p > .pp-link:first-child { display: inline-flex; align-items: center; min-height: 44px; }
  .sp-ofam-p > .pp-link:first-child { padding-block: 0; margin-block: 0; }
}
/* The file's bar (§3.1): the name, the search, Index and Map of places; on a phone the magnifier and Menu. */
.sp-fbar { position: sticky; top: 0; z-index: 30; background: var(--surface); border-bottom: 1px solid var(--border); }
html:not(.sp-on):not(.sp-zip) body > .sp-fbar { display: none; }
/* A file of a whole tree's set keeps the bar without the script: its name and the choice of a line (§2.3, §9.2). */
/* An address of a page or of an anchor in it lands below the sticky bar (57px), not under it
   (on the targets only: a padding on the root would also shift the page while typing in the bar's field). */
html.sp-on main [id] { scroll-margin-top: 64px; }
/* A page's own address opens it at the very top (an opened Menu then pushes the page down, not over it). */
html.sp-on main section.sp-page[id] { scroll-margin-top: 100vh; }
/* The bar's name starts where the page's column does (the column: 960 px inside the file's 40 px margins). */
.sp-fbar-in { box-sizing: border-box; max-width: 1040px; height: 56px; margin: 0 auto; padding: 0 40px; display: flex; align-items: center; gap: 16px; }
.sp-fbar-home { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-family: var(--font-serif); font-size: 17px; font-weight: 600; color: var(--text); text-decoration: none; }
.sp-fbar-gap { flex: 1 1 auto; }
.sp-search { position: relative; display: flex; align-items: center; flex: 0 1 240px; min-width: 0; color: var(--text-light); }
.sp-search > .sp-ico { position: absolute; left: 11px; pointer-events: none; }
.sp-q { box-sizing: border-box; width: 100%; height: 36px; margin: 0; padding: 0 10px 0 33px; font: inherit; font-size: 14px; color: var(--text); background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; -webkit-appearance: none; appearance: none; }
.sp-q::placeholder { color: var(--text-faint); }
.sp-q:focus { outline: 2px solid var(--primary); outline-offset: -1px; border-color: var(--primary); }
.sp-ico { position: relative; display: inline-block; flex: none; box-sizing: border-box; width: 13px; height: 13px; border: 2px solid currentColor; border-radius: 50%; }
.sp-ico::after { content: ""; position: absolute; right: -5px; bottom: -4px; width: 2px; height: 6px; background: currentColor; border-radius: 1px; transform: rotate(-45deg); }
.sp-fbar-nav { display: flex; align-items: center; gap: 16px; }
.sp-fbar-a { display: inline-flex; align-items: center; min-height: 36px; white-space: nowrap; font-size: 14px; color: var(--text-light); text-decoration: none; }
.sp-fbar-cancel, .sp-fbar-lupa, .sp-fbar-menu { display: none; align-items: center; justify-content: center; flex: none; min-height: 44px; margin: 0; padding: 0 8px; font: inherit; font-size: 14px; color: var(--primary); background: none; border: 0; border-radius: 8px; cursor: pointer; }
.sp-fbar--has .sp-fbar-cancel { display: inline-flex; }
.sp-menu { display: none; }
/* The search's results replace the page while the field holds a query (§3.4). */
.sp-results[hidden] { display: none !important; }
.sp-searching .sp-page, .sp-searching .sp-toc-file { display: none !important; }
.sp-results { color: var(--text); }
.sp-res-head { margin: 0 0 12px; font-size: 13.5px; color: var(--text-light); }
.sp-res-list { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--divider); }
.sp-res-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; padding: 10px 0; border-bottom: 1px solid var(--divider); }
.sp-res-n { font-family: var(--font-serif); font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
.sp-res-y { font-size: 13.5px; color: var(--text-light); font-variant-numeric: tabular-nums; }
.sp-res-t { font-size: 12.5px; color: var(--text-faint); }
.sp-res-more { margin: 14px 0 0; font-size: 14px; }
.sp-res-none { padding: 8px 0; }
.sp-res-none-t { margin: 0 0 6px; font-family: var(--font-serif); font-size: 20px; font-weight: 600; overflow-wrap: anywhere; }
.sp-res-hint { max-width: 60ch; margin: 0 0 12px; font-size: 14px; line-height: 1.5; color: var(--text-light); }
.sp-results .pp-link, .sp-results a { color: var(--primary); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px; }
/* The indexes (§3.5): the tabs, the alphabet, the rows, the folds. */
.sp-tabs { display: flex; flex-wrap: wrap; gap: 0 4px; margin-top: -16px; border-bottom: 1px solid var(--border); }
.sp-tab { display: inline-flex; align-items: center; min-height: 40px; margin-bottom: -1px; padding: 0 14px; font-size: 14.5px; color: var(--text-light); text-decoration: none; }
.sp-ix { margin-top: -12px; }
.sp-letters { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 20px; }
.sp-letter { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; min-width: 32px; height: 32px; padding: 0 7px; font-size: 14px; color: var(--primary); text-decoration: none; border: 1px solid var(--border); border-radius: 6px; }
/* The index's letters are tabs of the one selection indicator (src/ui/sel-css.ts): no frame, the line under the chosen one. */
.sp-letter.sel-tab { border-color: transparent; color: var(--text-light); }
.sp-ix-group + .sp-ix-group { margin-top: 20px; }
.sp-ix-letter { margin: 0 0 4px; padding-bottom: 4px; font-family: var(--font-serif); font-size: 20px; font-weight: 600; border-bottom: 1px solid var(--divider); }
.sp-ix-h2 { margin: 28px 0 8px; font-family: var(--font-serif); font-size: 18px; font-weight: 600; }
.sp-ix-list, .sp-ix-sub { margin: 0; padding: 0; list-style: none; }
.sp-ix-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; padding: 6px 0; font-size: 15px; line-height: 1.4; }
.sp-ix-n { overflow-wrap: anywhere; }
.sp-ix-y { font-size: 13.5px; color: var(--text-light); font-variant-numeric: tabular-nums; }
.sp-ix-t, .sp-ix-dot { font-size: 12.5px; color: var(--text-faint); }
.sp-ix-more { border-bottom: 1px solid var(--divider); }
.sp-ix-sum { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 10px 0; font-size: 15px; cursor: pointer; list-style: none; }
.sp-ix-sum::-webkit-details-marker { display: none; }
.sp-ix-sum::after { content: "▸"; color: var(--text-faint); }
.sp-ix-more[open] > .sp-ix-sum::after { content: "▾"; }
.sp-ix-sub { padding: 0 0 10px 16px; font-size: 14.5px; line-height: 1.8; }
/* 1102 §7.4: an index split by letters - the alphabet (a letter without rows muted), the count, the groups by surname, "‹ K · M ›". */
.sp-abc { display: flex; flex-wrap: wrap; gap: 4px; margin: 0 0 12px; }
.sp-abc-l { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; min-width: 32px; height: 32px; padding: 0 6px; font-size: 14px; text-decoration: none; }
.sp-abc-meta { margin: 0 0 16px; font-size: 13.5px; color: var(--text-light); }
.sp-ix-forms { margin-left: 8px; font-family: var(--font-sans, inherit); font-size: 13px; font-weight: 400; color: var(--text-light); }
.sp-abc-pager { display: flex; align-items: center; gap: 12px; margin-top: 28px; padding-top: 12px; border-top: 1px solid var(--divider); font-size: 14.5px; }
.sp-abc-step { flex: none; min-width: 48px; color: var(--primary); text-decoration: none; }
.sp-abc-next { text-align: right; }
.sp-abc-hint { flex: 1 1 auto; text-align: center; font-size: 13px; color: var(--text-faint); }
.sp-abc-l:focus-visible, .sp-abc-step:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
@media (hover: hover) { a.sp-abc-step:hover, button.sp-abc-step:hover { text-decoration: underline; } }
@media (max-width: 640px) { .sp-abc-hint { display: none; } .sp-abc-pager { justify-content: space-between; } }
@media (pointer: coarse) { .sp-abc-l { min-width: 44px; height: 44px; } .sp-abc-step { display: inline-flex; align-items: center; min-height: 44px; } .sp-abc-next { justify-content: flex-end; } }
.sp-app button.sp-abc-l, .sp-app button.sp-abc-step { font: inherit; font-size: 14px; background: none; margin: 0; cursor: pointer; }
.sp-app button.sp-abc-l { border: 0; }
.sp-app button.sp-abc-step { border: 0; padding: 0; color: var(--primary); }
.sp-fbar-a:focus-visible, .sp-fbar-home:focus-visible, .sp-fbar-cancel:focus-visible, .sp-fbar-lupa:focus-visible, .sp-fbar-menu:focus-visible, .sp-menu-a:focus-visible,
.sp-tab:focus-visible, .sp-letter:focus-visible, .sp-ix-sum:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
@media (hover: hover) {
  .sp-fbar-home:hover, .sp-tab:hover { color: var(--text); }
  .sp-letter:not(.sel-tab):hover, .sp-fbar-lupa:hover, .sp-fbar-menu:hover, .sp-fbar-cancel:hover { background: var(--hover-bg); }
  .sp-ix-sum:hover { color: var(--primary); }
}
@media (min-width: 641px) and (max-width: 1024px) { .sp-fbar-in { max-width: 1016px; padding: 0 28px; } }
/* Phone and a phone held sideways: the name, the magnifier and Menu; the magnifier turns the bar into the field. */
@media (max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .sp-fbar-in { padding: 0 8px 0 16px; gap: 4px; }
  .sp-fbar-home { flex: 1 1 auto; }
  .sp-fbar-gap, .sp-fbar .sp-search, .sp-fbar-nav, .sp-fbar--has .sp-fbar-cancel { display: none; }
  .sp-fbar-lupa, .sp-fbar-menu { display: inline-flex; }
  .sp-fbar-lupa { width: 44px; padding: 0; color: var(--text); }
  .sp-fbar-lupa .sp-ico { width: 16px; height: 16px; }
  .sp-fbar-menu { min-width: 44px; font-size: 15px; }
  .sp-fbar--q .sp-fbar-home, .sp-fbar--q .sp-fbar-lupa, .sp-fbar--q .sp-fbar-menu { display: none; }
  .sp-fbar--q .sp-search { display: flex; flex: 1 1 auto; }
  .sp-fbar--q .sp-fbar-cancel { display: inline-flex; }
  .sp-q { height: 40px; font-size: 16px; }
  .sp-menu:not([hidden]) { display: block; padding: 4px 0 8px; background: var(--surface); border-top: 1px solid var(--divider); box-shadow: 0 8px 16px rgba(0, 0, 0, .08); }
  .sp-menu-a { box-sizing: border-box; display: flex; align-items: center; width: 100%; min-height: 48px; padding: 0 16px; font-size: 16px; text-decoration: none; }
  .sp-tabs { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .sp-tab { flex: none; padding: 0 12px; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) { .sp-fbar-in { padding: 0 16px 0 24px; } }
@media (pointer: coarse) {
  .sp-tab, .sp-fbar-a, .sp-ix-sum { min-height: 44px; }
  .sp-letter { min-width: 44px; height: 44px; }
  .sp-ix-sub li { padding: 4px 0; }
}
/* §3.7: the map of places - a point about the square root of its people, a selected place's row unfolds them.
   The number is the place's order in the list: on paper and without the script the only way from the point to
   its row, so it stays there (and a number of three digits makes its point wide enough, --pt); on the screen a
   click leads to the row, the number would read as a count, so it goes and the size says the people alone (--ps). */
.pp-map-pt.sp-map-sz { --d: var(--pt); box-sizing: border-box; width: var(--d); height: var(--d); margin: calc(var(--d) / -2) 0 0 calc(var(--d) / -2); line-height: calc(var(--d) - 4px); }
.pp-map-pt.sp-map-sz.is-sel { width: calc(var(--d) + 4px); height: calc(var(--d) + 4px); margin: calc(var(--d) / -2 - 2px) 0 0 calc(var(--d) / -2 - 2px); line-height: var(--d); }
@media screen {
  html:not(.no-js) .pp-map-pt.sp-map-sz { --d: var(--ps); }
  html:not(.no-js) .sp-map-n, html:not(.no-js) .sp-map-onum { display: none; }
}
.sp-map-people { display: none; }
.pp-map-row.is-sel .sp-map-people, html:not(.sp-on) .sp-file .sp-map-people { display: flex; flex-wrap: wrap; gap: 2px 14px; margin-top: 6px; font-size: 14px; line-height: 1.5; }
.sp-map-note { margin: 10px 0 0; font-size: 13px; color: var(--text-faint); }
.sp-map-marks { margin: 0 0 12px; }
@media (pointer: coarse) { .sp-map-who { display: inline-flex; align-items: center; min-height: 44px; } }
/* §3.6: the light boxes of the file's pages follow the script (opened by pushState, so not by :target); a hint under the image. */
html.sp-on .pp-lb:target:not(.sp-lb-on) { display: none; }
html.sp-on .pp-lb.sp-lb-on { position: fixed; inset: 0; z-index: 1000; display: flex; flex-direction: column; background: #1c1a15; color: #e8e3d6; }
html.sp-lb-open { overflow: hidden; }
.sp-lb-hint { flex: 0 0 auto; margin: 0; padding: 2px 16px 14px; font-size: 12.5px; line-height: 1.4; color: #c9c1b0; text-align: center; }
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) { .sp-lb-hint { display: none; } }
/* 1102 §5: a line's timeline - the controls, the overview (generations, places, history as bands), the events by century. */
.sp-tl-go { margin: 6px 0 0; font-size: 14.5px; }
.sp-cardw { position: relative; display: flex; min-width: 0; }
.sp-cardw > .sp-card { flex: 1 1 auto; }
.sp-cardw > .sp-card .sp-card-go { padding-right: 7em; }
.sp-cardw > .sp-card-tl { position: absolute; right: 18px; bottom: 16px; font-size: 14px; line-height: 21px; }
.sp-tl { display: flex; flex-direction: column; gap: 28px; }
.sp-tl-ctl { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.sp-tl-chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.sp-tl-chips-lab { margin-right: 4px; font-size: 12.5px; color: var(--text-light); }
/* The chips are .sel-opt options (src/ui/sel-css.ts, "Linka"): the frame, the surface and the chosen one's dark frame. */
.sp-tl-chip { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; margin: 0; padding: 0 12px; font: inherit; font-size: 13.5px; cursor: pointer; }
.sp-tl-chip .hist-kind-svg { flex: 0 0 auto; color: var(--hist-text); }
.sp-tl-sym { display: inline-block; min-width: 1em; font-size: 15px; font-weight: 700; line-height: 1; text-align: center; }
.sp-tl-chip[data-tl-k="birth"] .sp-tl-sym { position: relative; top: .2em; font-size: 17px; }
.sp-tl-chip[aria-pressed="false"] .sp-tl-sym, .sp-tl-chip[data-tl-k][aria-pressed="false"] .hist-kind-svg { color: var(--text-faint); }
.sp-tl-chip:focus-visible, .sp-tl-c > summary:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.sp-tl-chart { display: grid; grid-template-columns: 150px minmax(0, 1fr); column-gap: 10px; font-size: 13px; }
.sp-tl-labs, .sp-tl-plot { display: flex; flex-direction: column; min-width: 0; }
.sp-tl-plot { position: relative; }
.sp-tl-lab { display: flex; align-items: center; height: 22px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--text-light); }
.sp-tl-lab--gen { display: block; line-height: 22px; font-weight: 600; color: var(--text); }
.sp-tl-lab--pl { display: block; line-height: 22px; }
.sp-tl-first { border-top: 1px solid var(--divider); }
.sp-tl-ticks { position: relative; display: block; height: 22px; font-size: 11.5px; color: var(--text-faint); }
.sp-tl-ticks > span { position: absolute; top: 3px; transform: translateX(-50%); font-variant-numeric: tabular-nums; }
.sp-tl-r { position: relative; display: block; height: 22px; }
.sp-tl-bar { position: absolute; top: 7px; height: 8px; min-width: 3px; border-radius: 4px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sp-tl-bar--gen { background: var(--rod-bar); }
.sp-tl-bar--pl { background: var(--accent-text); }
/* The bands under the years: faint alone, darker where more of them meet, never dark enough to hide the bars. */
.sp-tl-bands { position: absolute; top: 22px; left: 0; right: 0; bottom: 0; overflow: hidden; opacity: .5; }
.sp-tl-band { position: absolute; top: 0; bottom: 0; min-width: 3px; background: var(--hist-text); opacity: .28; }
/* 121 §9: the kind's symbol on top of a band, in a row of its own under the years; a place's own history as a
   symbol on the place's row. Symbols that would touch are one, a round mark with their count (wireRodTimelines). */
.sp-tl-bandsym { position: absolute; top: 6px; display: flex; transform: translateX(-50%); color: var(--hist-text); }
.sp-tl-locsym { position: absolute; top: 2px; box-sizing: border-box; display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; transform: translateX(-50%); border: 1px solid currentColor; border-radius: var(--r-tag); background: var(--surface); color: var(--hist-place-text); }
.sp-tl-symn { top: 2px; box-sizing: border-box; align-items: center; justify-content: center; width: 18px; height: 18px; border: 1px solid currentColor; border-radius: 50%; background: var(--surface); font-size: 10.5px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; }
.sp-tl .is-in { display: none; }
.sp-tl-locsym.is-local { color: var(--hist-local-text); }
.sp-tl-note { margin: 4px 0 0; font-size: 12.5px; color: var(--text-light); }
.sp-tl-ev { gap: 0; }
.sp-tl-ev > .sp-h2 { margin-bottom: 6px; }
.sp-tl-c > summary { display: flex; align-items: center; gap: 10px; min-height: 44px; border-top: 1px solid var(--divider); cursor: pointer; list-style: none; }
.sp-tl-c > summary::-webkit-details-marker { display: none; }
.sp-tl-cn { flex: 1 1 auto; font-family: var(--font-serif); font-size: 17px; font-weight: 600; }
.sp-tl-cc { font-size: 13px; color: var(--text-light); }
.sp-tl-cc::after { content: " ▾"; }
.sp-tl-c[open] .sp-tl-cc::after { content: " ▴"; }
.sp-tl-rows { display: flex; flex-direction: column; margin: 0; padding: 0 0 8px; list-style: none; }
.sp-tl-row { display: grid; grid-template-columns: 64px minmax(0, 1fr); column-gap: 12px; border-radius: 6px; }
.sp-tl-row--hist { background: var(--hist, var(--surface-2)); }
.sp-tl-y { padding: 6px 0 6px 6px; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
.sp-tl-b { position: relative; display: flex; flex-direction: column; padding: 6px 8px 6px 14px; border-left: 2px solid var(--divider); font-size: 14px; line-height: 1.4; min-width: 0; overflow-wrap: anywhere; }
.sp-tl-b::before { content: ""; position: absolute; left: -5px; top: 12px; width: 8px; height: 8px; border-radius: 50%; background: var(--primary); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sp-tl-row--hist .sp-tl-b::before { background: var(--accent-text); }
.sp-tl-k { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; color: var(--text-light); }
.sp-tl-k .hist-kind-svg { flex: 0 0 auto; }
.sp-tl-row--hist .sp-tl-k { color: var(--hist-text); }
.sp-tl-row--hist.is-place .sp-tl-k { color: var(--hist-place-text); }
.sp-tl-row--hist.is-local .sp-tl-k { color: var(--hist-local-text); }
.sp-tl-pl { color: var(--text-light); }
@media screen {
  .sp-tl[data-off~="birth"] .sp-tl-row[data-k="birth"], .sp-tl[data-off~="marriage"] .sp-tl-row[data-k="marriage"],
  .sp-tl[data-off~="death"] .sp-tl-row[data-k="death"], .sp-tl[data-off~="move"] .sp-tl-row[data-k="move"],
  .sp-tl[data-off~="hist"] .sp-tl-row[data-k="hist"], .sp-tl[data-off~="hist"] .sp-tl-band, .sp-tl[data-off~="hist"] .sp-tl-note,
  .sp-tl[data-off~="hist"] .sp-tl-bandsym, .sp-tl[data-off~="hist"] .sp-tl-locsym, .sp-tl[data-off~="hist"] .sp-tl-hkrow,
  .sp-tl[data-off~="hist"] .sp-tl-lab--hist, .sp-tl[data-off~="hist"] .sp-tl-r--hist,
  .sp-tl-c.sp-tl-none { display: none; }
  ${HISTORY_KINDS.map(k => `.sp-tl[data-hk-off~="${k}"] [data-hk="${k}"]`).join(', ')} { display: none; }
}
@media (pointer: coarse) {
  .sp-morepl > summary, .sp-pls .sp-morepl > summary { min-height: 44px; line-height: 44px; padding: 0 4px; }
  .sp-tl-chip, .sp-tl-seg button { min-height: 44px; }
  .sp-tl-go .pp-link, .sp-card-tl { display: inline-flex; align-items: center; min-height: 44px; padding-block: 0; margin-block: 0; }
  .sp-cardw > .sp-card-tl { bottom: 4px; right: 10px; padding: 0 8px; }
}
@media (max-width: 640px) {
  .sp-tl-chart { grid-template-columns: 88px minmax(0, 1fr); column-gap: 8px; }
  .sp-tl-lab-n { display: none; }
  .sp-tl-lab--pl { display: flex; align-items: center; height: 32px; white-space: normal; font-size: 12px; line-height: 16px; }
  .sp-tl-pln { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; max-height: 32px; overflow: hidden; overflow-wrap: anywhere; }
  .sp-tl-r--pl { height: 32px; }
  .sp-tl-r--pl > .sp-tl-bar { top: 12px; }
  .sp-tl-locsym { top: 8px; width: 16px; height: 16px; }
  .sp-tl-locsym.sp-tl-symn { top: 7px; width: 18px; height: 18px; }
  .sp-tl-row { grid-template-columns: 44px minmax(0, 1fr); column-gap: 8px; }
  .sp-tl-y { padding-left: 2px; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .sp-tl-chart { grid-template-columns: 110px minmax(0, 1fr); }
}
/* §8.3: the shown page only (all of them without the script), no breadcrumbs or folds, links as text, paper. */
@media print {
${PRINT_ROOT_CSS}  body { background: #fff; }
  .pp-file.sp-file { max-width: none; padding: 0; }
  .sp-crumbs, .sp-fbar, .sp-results, .sp-toc-file { display: none !important; }
  .sp-body a, .sp-body .pp-link, .sp-crumbs a { color: inherit !important; text-decoration: none !important; }
  .sp-btns, .sp-card-go, .sp-go, .sp-famcard-go { display: none !important; }
  details.sp-kids > summary { display: none !important; }
  details.sp-kids::details-content { content-visibility: visible; display: contents; }
  .sp-letters, .sp-abc, .sp-abc-pager, .sp-tabs, .sp-ix-sum::after { display: none !important; }
  .sp-rodpick, .sp-sort, .sp-rods-f, .sp-rrows-all, .sp-pair-s::after { display: none !important; }
  .sp-rrow[hidden] { display: list-item !important; }
  details.sp-pair::details-content { content-visibility: visible; display: contents; }
  .sp-map-people { display: flex !important; flex-wrap: wrap; gap: 0 12px; }
  details.sp-ix-more::details-content, details.sp-anc-more::details-content { content-visibility: visible; display: contents; }
  .sp-anc-sum { display: none !important; }
  .sp-anc-fan .pp-anc-zoom, .sp-anc-fan .pp-anc-tap { display: none !important; }
  /* The touch line goes (here and in person-page-css); the note on the ten rings stays: it says why the fan ends before the table (169 V7). */
  .sp-anc-fan .sp-anc-fan-note { display: block !important; }
  .sp-anc-fan .pp-anc-fan { height: 90mm; margin-inline: 0; background: none; }
  .sp-on .sp-print-foot { display: block; margin-top: 24px; padding-top: 8px; border-top: 1px solid #cfcfcf; font-size: 11px; color: #4d4d4d; }
  .sp-card, .sp-row, .sp-union, .sp-partner, .sp-kidcard, .sp-mar, .sp-couple-photo { break-inside: avoid; }
  .sp-rest, .sp-pls-sep, .sp-morepl-less { display: none !important; }
  .sp-morepl .sp-morepl-n { display: inline !important; }
  .sp-morepl > summary { color: var(--text-faint); text-decoration: none; }
  .sp-tl-ctl, .sp-tl-go, .sp-card-tl { display: none !important; }
  .sp-tl-c > summary .sp-tl-cc::after { content: none; }
  details.sp-tl-c::details-content { content-visibility: visible; display: contents; }
  .sp-tl-row, .sp-tl-chart { break-inside: avoid; }
  .sp-tl-row--hist, .sp-tl-band { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}
`;

export const FAMILY_PAGES_CSS = ROOT_CSS + FAMILY_PAGES_BODY_CSS;

/**
 * The window's rules (§0.8): the pages' rules on the app's tokens (light and
 * dark from the app's theme), print without the file's paper tokens, and the
 * links as buttons (the window's `data-sp-open`) looking like the file's links.
 */
/** The window's rules in the app's document, once (the set's window and the person page's family cards). */
export function ensureFamilyPagesAppCss(doc: Document = document): void {
    if (doc.getElementById('family-pages-css')) return;
    const style = doc.createElement('style');
    style.id = 'family-pages-css';
    // A set's house pages (spec 030 §13): the house page's rules (all under .hp).
    style.textContent = FAMILY_PAGES_APP_CSS + HOUSE_PAGE_CSS + HOUSES_GALLERY_CSS;
    doc.head.appendChild(style);
}

export const FAMILY_PAGES_APP_CSS = FAMILY_PAGES_BODY_CSS.replace(PRINT_ROOT_CSS, '') + `
.sp-app { max-width: 960px; margin: 0 auto; padding: 24px 32px 40px; }
/* An image still on its way, or that did not come (spec 116 §5): the window only, a file never has one. */
.sp-img-wait { display: flex; align-items: center; justify-content: center; overflow: hidden; }
.sp-portrait.sp-img-wait { border-radius: var(--r-md, 6px); }
.sp-clip-img.sp-img-wait { box-sizing: border-box; background-color: var(--surface-2); }
/* The app's window shows full data; a living person's tag tells what the saved file protects (§3.3, §9.3). */
.sp-living { font-size: 12px; font-weight: 400; color: var(--text-faint); white-space: nowrap; }
.sp-app button.pp-link, .sp-app button.sp-crumb, .sp-app button.sp-crumb-back, .sp-app button.sp-toc-a {
  font: inherit; color: var(--primary); background: none; border: 0; padding: 0; margin: 0; cursor: pointer; text-align: inherit;
  text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px;
}
.sp-app .sp-crumbs button { display: inline-flex; align-items: center; min-height: 32px; }
.sp-app .sp-crumbs > .sp-crumb-back { display: none; }
.sp-app button.sp-card { width: 100%; font: inherit; color: inherit; cursor: pointer; text-align: left; }
.sp-app button.sp-btn { font: inherit; cursor: pointer; }
/* The timeline's tints on the app's tokens (1102 §5): the file has them in its root. */
.sp-app .sp-tl { --tint: #f1ece1; --hist: #f3e3cf; --sp-frame: var(--border); }
[data-theme="dark"] .sp-app .sp-tl { --tint: #35322a; --hist: #4d3d2a; }
.sp-app button.sp-card-tl { font-size: 14px; }
.sp-app button:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
@media (hover: hover) { .sp-app button.pp-link:hover, .sp-app .sp-crumbs button:hover { text-decoration-thickness: 2px; } }
@media (min-width: 641px) and (max-width: 1024px) { .sp-app { padding: 20px 24px 32px; } }
@media (max-width: 640px) {
  .sp-app { padding: 16px 16px 28px; }
  .sp-app .sp-crumbs > :not(.sp-crumb-back) { display: none; }
  .sp-app .sp-crumbs > .sp-crumb-back { display: inline-flex; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) { .sp-app { padding: 12px 24px 24px; } }
@media (pointer: coarse) {
  .sp-app .sp-crumbs button { min-height: 44px; }
  /* The links in the text as on the person page (5 px more above and below, the lines unmoved);
     the links already 44 px tall keep their size. */
  .sp-app button.pp-link { padding-block: 5px; margin-block: -5px; }
  .sp-app .sp-sel-n > button.pp-link, .sp-app .sp-anc-n > button.pp-link, .sp-app .sp-ofam-p > button.pp-link:first-child,
  .sp-app .sp-tl-go button.pp-link, .sp-app button.pp-link.sp-card-tl { padding-block: 0; margin-block: 0; }
}
.sp-appset .sp-fbar button.sp-fbar-home, .sp-appset .sp-fbar button.sp-fbar-a, .sp-appset button.sp-menu-a, .sp-app button.sp-tab, .sp-app button.sp-letter {
  font: inherit; background: none; margin: 0; cursor: pointer; text-align: inherit;
}
.sp-appset .sp-fbar button.sp-fbar-home { padding: 0; border: 0; font-family: var(--font-serif); font-size: 17px; font-weight: 600; color: var(--text); }
.sp-appset .sp-fbar button.sp-fbar-a { padding: 0; border: 0; font-size: 14px; color: var(--text-light); }
/* font: inherit above outweighs the indicator's cut and colour: the chosen one keeps them. */
.sp-appset .sp-fbar button.sp-fbar-a[aria-current] { color: var(--sel-fg); font-weight: 600; }
.sp-appset button.sp-menu-a { border: 0; font-size: 16px; }
.sp-app button.sp-tab { border: 0; font-size: 14.5px; font-weight: 500; color: var(--text-light); }
.sp-app button.sp-letter { font-size: 14px; }
.sp-app button.sp-letter:not(.sel-tab) { color: var(--primary); }
/* The window's bar over the page's column (.sp-app: 960 px, its own margins), its name where the page starts. */
.sp-appset .sp-fbar-in { max-width: 960px; padding: 0 32px; }
@media (min-width: 641px) and (max-width: 1024px) { .sp-appset .sp-fbar-in { padding: 0 24px; } }
@media (max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) { .sp-appset .sp-fbar-in { padding: 0 8px 0 16px; } }
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) { .sp-appset .sp-fbar-in { padding: 0 16px 0 24px; } }
.sp-appset button.sp-rodpick-a, .sp-app button.sp-rrow-a, .sp-app button.sp-orow, .sp-app button.sp-rrows-all {
  font: inherit; background: none; border: 0; margin: 0; cursor: pointer; text-align: inherit;
}
.sp-appset button.sp-rodpick-a { font-size: 14.5px; color: var(--text); }
.sp-app button.sp-rrow-a { border-top: 1px solid var(--divider); color: var(--text); }
.sp-app button.sp-orow { border-top: 1px solid var(--border); color: var(--text); }
.sp-app button.sp-rrows-all { color: var(--primary); }
.sp-appset .sp-fbar input.sp-rodpick-q { width: 100%; height: 40px; padding: 0 10px; font-size: 16px; border: 1px solid var(--border); border-radius: 8px; transition: none; }
.sp-app label.sp-search.sp-rods-s { display: flex; margin: 0; font-size: inherit; font-weight: inherit; color: var(--text-light); }
.sp-app .sp-rods-s input.sp-q { width: 100%; height: 40px; padding: 0 10px 0 33px; font-size: 14px; border: 1px solid var(--border); border-radius: 8px; transition: none; }
@media (pointer: coarse) { .sp-appset .sp-fbar input.sp-rodpick-q, .sp-app .sp-rods-s input.sp-q { height: 44px; } }
/* The window's preparing state of a large tree (§3.3): a sliding bar and the skeleton of the cards. */
.sp-prep { display: flex; flex-direction: column; gap: 8px; padding: 16px 18px; border-radius: var(--r-lg, 8px); background: var(--surface-2); }
.sp-prep-t { font-weight: 600; }
.sp-prep-bar { position: relative; height: 6px; overflow: hidden; border-radius: 3px; background: var(--border); }
.sp-prep-bar::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 35%; border-radius: 3px; background: var(--primary); animation: sp-prep 1.4s ease-in-out infinite; }
@keyframes sp-prep { from { transform: translateX(-100%); } to { transform: translateX(290%); } }
@media (prefers-reduced-motion: reduce) { .sp-prep-bar::after { animation: none; width: 100%; opacity: .4; } }
.sp-prep-note { margin: 0; font-size: 13.5px; color: var(--text-light); }
.sp-skel { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; }
.sp-skel > span { height: 112px; border-radius: var(--r-lg, 8px); background: var(--surface-2); }
/* The dialog's own label and field rules (.modal label / input) must not reach the bar's search:
   it keeps its row, its magnifier inside the field and, on a phone, stays folded until the magnifier. */
.sp-appset .sp-fbar label.sp-search { display: flex; margin: 0; font-size: inherit; font-weight: inherit; color: var(--text-light); }
.sp-appset .sp-fbar .sp-search input.sp-q { width: 100%; height: 36px; padding: 0 10px 0 33px; font-size: 14px; border: 1px solid var(--border); border-radius: 8px; transition: none; }
.sp-appset .sp-fbar .sp-search input.sp-q:focus { outline: 2px solid var(--primary); outline-offset: -1px; border-color: var(--primary); box-shadow: none; }
@media (max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .sp-appset .sp-fbar label.sp-search { display: none; }
  .sp-appset .sp-fbar.sp-fbar--q label.sp-search { display: flex; flex: 1 1 auto; }
  .sp-appset .sp-fbar .sp-search input.sp-q { height: 40px; font-size: 16px; }
}
@media (pointer: coarse) { .sp-appset .sp-fbar .sp-search input.sp-q { height: 44px; } }
`;

/**
 * The file's pages (§0.2, §0.5), inline, no libraries: only the page of the
 * address's hash is shown (none or an unknown one: the introduction); a hash
 * `{slug}--{id}` is an anchor inside the page `{slug}` (a fold of an index is
 * opened). A change of the hash switches the page and goes to its top, so
 * the browser's Back and Forward go page by page; an anchor inside a page is
 * scrolled to. The document's title and the bar's current item follow the
 * page. The children of a union and the folds of the indexes start folded
 * (open without the script) and are unfolded for printing.
 *
 * The bar (§3.1): the search (§3.4) draws its results over the pages while
 * the field holds a query, the address unchanged; Escape or Cancel brings
 * the page back where it was. On a phone the magnifier turns the bar into the
 * field and Menu opens its panel. The alphabet of the index of people
 * filters its groups (§3.5) instead of jumping to them.
 *
 * The light boxes (§3.6): opening one pushes `#{slug}--obr-N` and shows it;
 * a hash without `--obr-` (the browser's Back) closes it and the page stays
 * where it was. ×, Escape or a click beside the image go back when the box
 * was opened here, else (a link with `--obr-N` opened the file) replace the
 * address with the page's `#{slug}`; ‹ › replace the entry.
 *
 * The map of places (§3.7): a place of a lineage's header selects its row;
 * a hash `{map}--m-{key}` selects it on opening. In the set of files (§6.4)
 * each file holds one page, the search index comes from hledani.js
 * (`window.__spIndex`) and the results lead to the people's folder
 * (`{root}{pdir}{slug}.html`, 1102 §7.5), the index to its file.
 */
export const PAGE_SET_SCRIPT = `(function(){var d=document,h=d.documentElement;
var q=function(s,r){return Array.prototype.slice.call((r||d).querySelectorAll(s))};
var pages=q('section.sp-page');if(!pages.length)return;
var intro=d.querySelector('section.sp-page[data-sp-intro]')||pages[0],cur=null;
function hashId(){var x=location.hash.slice(1);try{return decodeURIComponent(x)}catch(e){return x}}
function pageOf(id){if(!id)return null;var e=d.getElementById(id);var s=e&&e.closest('section.sp-page');if(s)return s;var i=id.indexOf('--');if(i>0){e=d.getElementById(id.slice(0,i));if(e&&e.matches('section.sp-page'))return e}return null}
function cur1(e,on){if(on)e.setAttribute('aria-current','page');else e.removeAttribute('aria-current')}
function mark(s){var k=s.classList.contains('sp-page--index')?'index':s.classList.contains('sp-page--map')?'map':'';
q('[data-sp-nav]').forEach(function(a){cur1(a,a.getAttribute('data-sp-nav')===k)});
q('.sp-menu-a').forEach(function(a){cur1(a,a.getAttribute('href')==='#'+s.id)})}
function show(s){if(s===cur)return false;if(cur)cur.classList.remove('sp-cur');s.classList.add('sp-cur');cur=s;var t=s.getAttribute('data-sp-title');if(t)d.title=t;mark(s);pickMark(s);return true}
function route(first){var id=hashId(),s=pageOf(id)||intro,moved=show(s);
var e=id&&id!==s.id?d.getElementById(id):null;if(e&&e.tagName==='DETAILS'&&!e.open){e.open=true;if(!moved)e.scrollIntoView()}
if(!moved)return;
if(e){if(!/(^|--)obr-/.test(id))e.scrollIntoView()}else if(!first)window.scrollTo(0,0);
var mk=s.classList.contains('sp-page--map')&&/--m-(.+)$/.exec(id);if(mk)selPlace(s,mk[1])}
function selPlace(m,k){q('[data-pp-map-place]',m).forEach(function(x){x.classList.toggle('is-sel',x.getAttribute('data-pp-map-place').split('\\t').indexOf(k)>=0)})}
h.classList.add('sp-on');
q('details.sp-kids[open],details.sp-ix-more[open],details.sp-anc-more[open]').forEach(function(f){f.open=false});
var bar0=d.querySelector('.sp-fbar');
function pkey(s){return String(s||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().replace(/\\s+/g,' ').trim()}
var pick=d.querySelector('.sp-fbar .sp-rodpick'),pq=pick&&pick.querySelector('.sp-rodpick-q'),fine=window.matchMedia&&matchMedia('(pointer: fine)').matches;
function pickVis(){return q('.sp-rodpick-list > li:not([hidden]) .sp-rodpick-a',pick)}
function pickFilter(){var k=pkey(pq.value),n=0;q('.sp-rodpick-list > li',pick).forEach(function(li){var r=li.getAttribute('data-q'),v=!k||(r!==null&&r.indexOf(k)>=0);li.hidden=!v;if(v&&r!==null)n++});
pick.querySelector('.sp-rodpick-none').hidden=!k||n>0}
function pickShut(){if(pick&&pick.open){pick.open=false;if(pq&&pq.value){pq.value='';pickFilter()}}}
function pickMark(s){if(!pick)return;var u=s.getAttribute('data-sp-under');if(u===null)return;var b=bar0;if(b)b.classList.toggle('sp-fbar--rod',u!=='');
var v=pick.querySelector('.sp-rodpick-v'),lab='';q('.sp-rodpick-list > li',pick).forEach(function(li){var on=u!==''&&li.getAttribute('data-rod')===u;li.classList.toggle('is-cur',on);
if(on){li.setAttribute('aria-current','true');var n=li.querySelector('.sp-rodpick-n');lab=n?n.textContent:''}else li.removeAttribute('aria-current')});
if(!v)return;v.textContent='';if(!u){v.textContent=pick.getAttribute('data-all')||'';return}
var bb=d.createElement('b');if(u==='other')bb.textContent=pick.getAttribute('data-other')||'';else{v.appendChild(d.createTextNode((pick.getAttribute('data-pfx')||'')+' '));bb.textContent=lab}v.appendChild(bb)}
if(pick){
pick.addEventListener('toggle',function(){if(pick.open){if(pq&&fine)try{pq.focus({preventScroll:true})}catch(x){}}else if(pq&&pq.value){pq.value='';pickFilter()}});
if(pq){pq.addEventListener('input',pickFilter);pq.addEventListener('keydown',function(e){var a=pickVis();
if(e.key==='Enter'){if(a.length){e.preventDefault();a[0].click()}}else if(e.key==='ArrowDown'){if(a.length){e.preventDefault();a[0].focus()}}})}
pick.addEventListener('keydown',function(e){var k=e.key;if(k==='Escape'||k==='Esc'){if(pick.open){e.preventDefault();e.stopPropagation();pickShut();pick.querySelector('summary').focus()}return}
if(k!=='ArrowDown'&&k!=='ArrowUp')return;var a=pickVis(),i=a.indexOf(d.activeElement);if(i<0)return;e.preventDefault();
if(k==='ArrowDown'&&i<a.length-1)a[i+1].focus();else if(k==='ArrowUp'){if(i>0)a[i-1].focus();else if(pq)pq.focus()}});
pick.addEventListener('click',function(e){if(e.target.closest('.sp-rodpick-a'))setTimeout(pickShut,0)});
d.addEventListener('click',function(e){if(pick.open&&!pick.contains(e.target))pickShut()});
}
function hubSort(sec,k){q('[data-sp-sort]',sec).forEach(function(b){b.setAttribute('aria-checked',String(b.getAttribute('data-sp-sort')===String(k)))});
q('.sp-sortable',sec).forEach(function(box){var kids=Array.prototype.slice.call(box.children),keyed=kids.filter(function(c){return c.hasAttribute('data-sp-o')});
keyed.sort(function(a,b){return +a.getAttribute('data-sp-o').split(' ')[k]- +b.getAttribute('data-sp-o').split(' ')[k]});
var rest=kids.filter(function(c){return !c.hasAttribute('data-sp-o')});keyed.concat(rest).forEach(function(c){box.appendChild(c)})});hubRows(sec)}
function hubRows(sec){var ol=sec.querySelector('.sp-rrows');if(!ol)return;var inp2=sec.querySelector('.sp-rods-q'),k=inp2?pkey(inp2.value):'',cut=+(ol.getAttribute('data-sp-cut')||0),
all=ol.hasAttribute('data-sp-all'),i=0,n=0;q('.sp-rrow',ol).forEach(function(li){var m=!k||(li.getAttribute('data-q')||'').indexOf(k)>=0;
var v=m&&(k||all||!cut||i<cut);if(m){i++;n++}li.hidden=!v});
var more=sec.querySelector('.sp-rrows-all');if(more)more.hidden=!!k||all||!cut;var none=sec.querySelector('.sp-rrows-none');if(none)none.hidden=!k||n>0}
q('section.sp-page--tree').forEach(function(sec){hubRows(sec);
sec.addEventListener('click',function(e){var b=e.target.closest('[data-sp-sort]');if(b){hubSort(sec,+b.getAttribute('data-sp-sort'));return}
var m=e.target.closest('.sp-rrows-all');if(m){var ol=sec.querySelector('.sp-rrows');if(ol)ol.setAttribute('data-sp-all','');hubRows(sec)}});
var inp2=sec.querySelector('.sp-rods-q');if(inp2)inp2.addEventListener('input',function(){hubRows(sec)})});
q('details.sp-pair[data-sp-fold]').forEach(function(f){f.open=false});
route(true);
${PAGE_SET_SEARCH_JS}
function J(id){var e=d.getElementById(id);try{return e?JSON.parse(e.textContent):null}catch(x){return null}}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
var bar=d.querySelector('.sp-fbar'),inp=bar&&bar.querySelector('.sp-q'),res=d.getElementById('sp-results'),menu=d.getElementById('sp-menu'),
menuBtn=bar&&bar.querySelector('.sp-fbar-menu'),lang=h.lang||'en',ix=null,str=null,on=false,saved=0,pr=null;
try{pr=new Intl.PluralRules(lang)}catch(x){}
function pl(t,n){t=t||{};return String(t[pr?pr.select(n):'other']||t.other||'').replace('{n}',String(n))}
function fill(t,v){return String(t||'').replace('{q}',function(){return v})}
function to(slug){return !slug?'':str&&str.zip?esc((str.root||'')+(slug===str.idx?str.idxp:(str.pdir||'')+slug+'.html')):d.getElementById(slug)?'#'+esc(slug):''}
function link(slug,html){var u=to(slug);return u?'<a class="pp-link" href="'+u+'">'+html+'</a>':html}
function draw(v){ix=ix||window.__spIndex||J('sp-index')||[];str=str||J('sp-strings')||{};var r=spSearch(ix,v,lang,10),o;
if(!r.total)o='<div class="sp-res-none"><p class="sp-res-none-t">'+esc(fill(str.none,v))+'</p><p class="sp-res-hint">'+esc(str.hint||'')+'</p><p>'+link(str.idx,esc(str.toIdx||''))+'</p></div>';
else o='<p class="sp-res-head">'+esc(fill(pl(str.res,r.total),v))+'</p><ul class="sp-res-list">'+r.hits.map(function(e){
var u=to(e.s);return '<li class="sp-res-row">'+(u?'<a class="pp-link sp-res-n" href="'+u+'">'+esc(e.n)+'</a>':'<span class="sp-res-n">'+esc(e.n)+'</span>')
+(e.y?' <span class="sp-res-y">'+esc(e.y)+'</span>':'')+(e.t?' <span class="sp-res-t">'+esc(e.t)+'</span>':'')+'</li>'}).join('')+'</ul>'
+(r.total>r.hits.length?'<p class="sp-res-more">'+link(str.idx,esc(pl(str.more,r.total-r.hits.length)))+'</p>':'');
res.innerHTML=o}
function setQ(v,keep){var t=v.replace(/^\\s+|\\s+$/g,'');bar.classList.toggle('sp-fbar--has',v!=='');
if(t){if(!on){on=true;saved=window.pageYOffset;h.classList.add('sp-searching');res.hidden=false;window.scrollTo(0,0)}draw(t)}
else if(on){on=false;h.classList.remove('sp-searching');res.hidden=true;res.innerHTML='';if(!keep)window.scrollTo(0,saved)}}
function shut(){if(menu&&!menu.hidden){menu.hidden=true;menuBtn.setAttribute('aria-expanded','false')}}
function cancel(keep){if(!inp)return;inp.value='';setQ('',keep);bar.classList.remove('sp-fbar--q')}
if(bar&&inp&&res){
inp.addEventListener('input',function(){setQ(inp.value)});
inp.addEventListener('keydown',function(e){if(e.key==='Escape'||e.key==='Esc'){e.preventDefault();e.stopPropagation();cancel();inp.blur()}});
bar.querySelector('.sp-fbar-cancel').addEventListener('click',function(){cancel()});
bar.querySelector('.sp-fbar-lupa').addEventListener('click',function(){shut();bar.classList.add('sp-fbar--q');inp.focus()});
res.addEventListener('click',function(e){var a=e.target.closest('a[href^="#"]');if(!a)return;var same=a.getAttribute('href')===location.hash;cancel(true);if(same){route(false);window.scrollTo(0,0)}});
}
if(menu&&menuBtn){
menuBtn.addEventListener('click',function(){var o=menu.hidden;menu.hidden=!o;menuBtn.setAttribute('aria-expanded',String(o))});
menu.addEventListener('click',function(e){if(e.target.closest('a'))shut()});
d.addEventListener('keydown',function(e){if((e.key==='Escape'||e.key==='Esc')&&!menu.hidden){shut();menuBtn.focus()}});
d.addEventListener('click',function(e){if(!menu.hidden&&!e.target.closest('.sp-fbar'))shut()});
}
d.addEventListener('click',function(e){var L=e.target.closest('[data-sp-letter]');if(!L)return;e.preventDefault();
var v=L.getAttribute('data-sp-letter'),box=L.closest('.sp-ix')||d;
q('[data-sp-letter]',box).forEach(function(x){if(x===L)x.setAttribute('aria-current','true');else x.removeAttribute('aria-current')});
q('[data-sp-group]',box).forEach(function(g){g.hidden=v!==''&&g.getAttribute('data-sp-group')!==v})});
var lbRe=/(^|--)obr-/,lbEl=null,lbPushed=false,lbFrom=null,lbY=0;
function lbSync(){var id=hashId(),e=lbRe.test(id)?d.getElementById(id):null;if(e&&!e.classList.contains('pp-lb'))e=null;
if(lbEl&&lbEl!==e)lbEl.classList.remove('sp-lb-on');
if(e&&!lbEl)lbY=window.pageYOffset;
if(e&&e!==lbEl){e.classList.add('sp-lb-on');str=str||J('sp-strings')||{};
if(str.lbHint&&!e.querySelector('.sp-lb-hint')){var p=d.createElement('p');p.className='sp-lb-hint';p.textContent=str.lbHint;e.appendChild(p)}
var c=e.querySelector('.pp-lb-close');if(c)try{c.focus({preventScroll:true})}catch(x){}}
if(!e){lbPushed=false;if(lbEl){var y=lbY;window.scrollTo(0,y);requestAnimationFrame(function(){window.scrollTo(0,y)});if(lbFrom){try{lbFrom.focus({preventScroll:true})}catch(x){}lbFrom=null}}}
lbEl=e;h.classList.toggle('sp-lb-open',!!e)}
function lbClose(){if(!lbEl)return;if(lbPushed){lbPushed=false;history.back();return}
var s=lbEl.closest('section.sp-page');history.replaceState(null,'','#'+(s?s.id:''));lbSync()}
d.addEventListener('click',function(e){var t=e.target;if(!t.closest)return;
var a=t.closest('a[href^="#"]'),hr=a?a.getAttribute('href').slice(1):'',k=a?a.getAttribute('data-pp-lb'):null;
if(a&&lbRe.test(hr)&&d.getElementById(hr)){e.preventDefault();e.stopPropagation();
if(k==='prev'||k==='next'){history.replaceState(null,'','#'+hr);lbSync();return}
if(!lbEl){lbFrom=a;history.pushState(null,'','#'+hr);lbPushed=true}else history.replaceState(null,'','#'+hr);lbSync();return}
if(lbEl&&a&&k==='close'){e.preventDefault();e.stopPropagation();lbClose();return}
if(lbEl&&lbEl.contains(t)&&!t.closest('a,button,.pp-lb-img')){e.preventDefault();e.stopPropagation();lbClose()}},true);
window.addEventListener('keydown',function(e){if(!lbEl)return;var k=e.key;
if(k==='Escape'||k==='Esc'){e.preventDefault();e.stopPropagation();lbClose();return}
if(k==='ArrowLeft'||k==='ArrowRight'){e.preventDefault();e.stopPropagation();var l=lbEl.querySelector('[data-pp-lb="'+(k==='ArrowLeft'?'prev':'next')+'"]');if(l)l.click()}},true);
var sx=0,sy=0,sOn=false;
d.addEventListener('touchstart',function(e){sOn=!!lbEl&&e.touches.length===1&&lbEl.contains(e.target);if(sOn){sx=e.touches[0].clientX;sy=e.touches[0].clientY}},{passive:true});
d.addEventListener('touchend',function(e){if(!sOn||!lbEl)return;sOn=false;var c=e.changedTouches[0];if(!c)return;var dx=c.clientX-sx,dy=c.clientY-sy;
if(Math.abs(dx)<50||Math.abs(dx)<=1.5*Math.abs(dy))return;var l=lbEl.querySelector('[data-pp-lb="'+(dx<0?'next':'prev')+'"]');if(l)l.click()},{passive:true});
d.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[data-sp-place]');if(!a)return;
var m=d.getElementById((a.getAttribute('href')||'').slice(1));if(!m||!m.classList.contains('sp-page--map'))return;selPlace(m,a.getAttribute('data-sp-place'))});
window.addEventListener('popstate',lbSync);
lbSync();
window.addEventListener('hashchange',function(){if(on)cancel(true);shut();pickShut();route(false);lbSync()});
var opened=[];
window.addEventListener('beforeprint',function(){opened=q('details.sp-kids:not([open]),details.sp-ix-more:not([open]),details.sp-pair:not([open]),details.sp-anc-more:not([open])');opened.forEach(function(f){f.open=true})});
window.addEventListener('afterprint',function(){opened.forEach(function(f){f.open=false});opened=[]});
})();`
// The lines' timelines (1102 §5.2).
    + '\n' + rodTimelineScript();
