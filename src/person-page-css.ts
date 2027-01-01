/**
 * Styles and script of the person page (spec 025). One source for the window
 * (the app injects PERSON_PAGE_CSS; its tokens come from index.html, dark mode
 * included) and for the saved file (personPageFileCss: the light token values
 * on :root, the fonts, the same rules). The window chrome (.modal--page,
 * .pp-head, .pp-toc) is the window's own and is not here.
 */

import { PERSON_PAGE_VIZ_CSS, PERSON_PAGE_VIZ_LIGHT_TOKENS } from './person-page-viz-css.js';
import { SEL_LIGHT_DECLS, SEL_RULES_CSS } from './ui/sel-css.js';

/** The light ("paper") values of the app tokens the page uses — the file's :root and print. */
export const PERSON_PAGE_LIGHT_TOKENS = [
    '--surface: #fffdf8', '--surface-2: #f6f2ea', '--surface-modal: #fbf8f1', '--card-bg-2: #f6f1e6',
    '--text: #2b2822', '--text-light: #5c5546', '--text-faint: #746c5c',
    '--border: #ddd4c2', '--divider: #ece5d6', '--line-color: #b8ae99',
    '--primary: #3f6b4f', '--primary-soft: #e6efe8', '--on-primary: #ffffff',
    '--accent-text: #8a5528', '--hover-bg: #f3eee2',
    '--hist-bg: #f5f1e7', '--hist-mark: #746c5c', '--hist-place: #3d7a8c', '--hist-local: #b5772a',
    '--hist-text: #5c5546', '--hist-place-text: #245868', '--hist-local-text: #7f5500',
    '--r-sm: 4px', '--r-md: 6px', '--r-lg: 8px', '--r-tag: 3px',
].join('; ') + ';';

/** The font stacks of the app (the file falls back to Georgia / the system sans without the embedded faces). */
export const FONT_STACKS = "--font-serif: 'Strom Serif', Georgia, 'Times New Roman', serif; --font-sans: 'Instrument Sans', -apple-system, 'Segoe UI', sans-serif;";

/**
 * The Ancestors section (spec 029 §8): the fan on a tinted surface (desktop
 * 380 px high, a phone the column's full width × 236 px; the zoom adds
 * `--fan-grow` where the buttons' corner needs room), ＋ − ⛶ bottom
 * right (touch: ⛶ only), the Ctrl hint bottom centre, on touch a line on
 * what a tap does. The SVG fills the surface; its viewBox is the zoom.
 * Print: light, unfolded, the whole fan, no controls (§8.6).
 */
const PERSON_PAGE_FAN_CSS = `
.pp-anc-meta { font-size: 13px; color: var(--text-faint); font-weight: 400; font-family: var(--font-sans); }
.pp-anc-fan { position: relative; height: calc(380px + var(--fan-grow, 0px)); margin-top: 8px; border-radius: var(--r-lg, 8px); background: var(--surface-2); overflow: hidden; outline: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.pp-anc-fan:focus-visible { box-shadow: inset 0 0 0 2px var(--primary); }
.pp-anc-fan .fan-svg { display: block; width: 100%; height: 100%; }
.pp-anc-fan a { cursor: pointer; }
.pp-anc-fan--links .fan-sector[data-fan-kind="anc"] { cursor: pointer; }
.pp-anc-zoom { position: absolute; right: 14px; bottom: 14px; z-index: 2; display: flex; gap: 4px; padding: 4px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg, 8px); box-shadow: var(--shadow-sm, 0 1px 3px rgba(43, 40, 34, 0.12)); }
.pp .pp-anc-zbtn { width: 40px; height: 40px; padding: 0; margin: 0; border: 0; border-radius: 8px; background: transparent; color: var(--text-light); font-family: var(--font-sans); font-size: 20px; line-height: 1; cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
.pp .pp-anc-zbtn:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
.pp-anc-hint { position: absolute; left: 50%; bottom: 14px; z-index: 3; transform: translateX(-50%); max-width: calc(100% - 28px); padding: 6px 12px; border-radius: 8px; background: rgba(43, 40, 34, 0.88); color: #fffdf8; font-family: var(--font-sans); font-size: 13px; line-height: 1.35; text-align: center; pointer-events: none; }
.pp-anc-hint[hidden] { display: none; }
.pp .pp-anc-tap { display: none; margin: 8px 0 0; font-size: 12.5px; line-height: 1.45; color: var(--text-faint); }
.pp-anc-fan--two { height: calc(560px + var(--fan-grow, 0px)); }
.pp-anc-switch { display: flex; flex-wrap: wrap; gap: 8px 12px; margin-top: 8px; }
.pp-fsw { display: inline-flex; max-width: 100%; border: 1.5px solid var(--border); border-radius: var(--sel-r, 4px); background: var(--surface); overflow: hidden; }
.pp .pp-fsw-b { min-height: 32px; min-width: 0; margin: 0; padding: 0 11px; border: 0; border-left: 1px solid var(--border); border-radius: 0; background: transparent; color: var(--text); font: inherit; font-family: var(--font-sans); font-size: 13px; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.pp .pp-fsw-b:first-child { border-left: 0; }
.pp .pp-fsw-b[aria-pressed="true"] { background: color-mix(in oklab, var(--primary) 14%, var(--surface)); color: var(--text); font-weight: 600; box-shadow: inset 0 -2px 0 var(--primary); }
.pp .pp-fsw-b:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.pp-anc-legend { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; font-family: var(--font-sans); font-size: 12.5px; line-height: 1.35; color: var(--text-light); }
.pp-anc-lg-part { display: flex; align-items: baseline; gap: 4px 10px; min-width: 0; }
.pp-anc-lg-h { flex: 0 0 auto; min-width: 96px; color: var(--text-faint); }
.pp .pp-anc-lg-items { display: flex; flex-wrap: wrap; gap: 2px 14px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.pp .pp-anc-lg-i { display: inline-flex; align-items: center; gap: 6px; min-width: 0; margin: 0; overflow-wrap: anywhere; }
.pp-anc-lg-i--hl { font-weight: 600; }
.pp-anc-sw { flex: 0 0 auto; width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(0, 0, 0, 0.18); background: var(--sw, transparent); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
[data-theme="dark"] .pp-anc-sw { background: var(--swd, var(--sw, transparent)); border-color: rgba(255, 255, 255, 0.2); }
.pp-anc-sw--rep { background: repeating-linear-gradient(45deg, var(--text-faint) 0 1.5px, transparent 1.5px 4px); }
[data-theme="dark"] .pp-anc-sw--rep { background: repeating-linear-gradient(45deg, var(--text-faint) 0 1.5px, transparent 1.5px 4px); }
@media (hover: hover) {
  .pp .pp-anc-zbtn:hover { background: var(--hover-bg); color: var(--text); }
  .pp .pp-fsw-b:hover { background: var(--hover-bg); }
  .pp .pp-fsw-b[aria-pressed="true"]:hover { background: color-mix(in oklab, var(--primary) 20%, var(--surface)); }
}
@media (pointer: coarse) {
  .pp .pp-fsw-b { min-height: 44px; }
  .pp-anc-zoom { padding: 0; gap: 0; border: 0; background: none; box-shadow: none; right: 12px; bottom: 12px; }
  .pp .pp-anc-zin, .pp .pp-anc-zout { display: none; }
  .pp .pp-anc-zfit { width: 48px; height: 48px; border-radius: 50%; background: var(--surface); border: 1px solid var(--border); box-shadow: var(--shadow-sm, 0 1px 3px rgba(43, 40, 34, 0.12)); font-size: 22px; }
  .pp .pp-anc-tap { display: block; }
}
@media (min-width: 641px) and (max-width: 1024px) {
  .pp-anc-fan { height: calc(340px + var(--fan-grow, 0px)); }
  .pp-anc-fan--two { height: calc(500px + var(--fan-grow, 0px)); }
}
@media (max-width: 640px) {
  .pp-anc-fan { height: calc(236px + var(--fan-grow, 0px)); margin-inline: -16px; border-radius: 0; }
  .pp-anc-fan--two { height: calc(380px + var(--fan-grow, 0px)); }
  .pp-anc-switch { gap: 8px; }
  .pp-fsw { flex: 1 1 100%; }
  .pp .pp-fsw-b { flex: 1 1 0; padding: 0 6px; }
  .pp-anc-lg-part { flex-direction: column; gap: 2px; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .pp-anc-fan { height: calc(260px + var(--fan-grow, 0px)); margin-inline: 0; border-radius: var(--r-lg, 8px); }
  .pp-anc-fan--two { height: calc(300px + var(--fan-grow, 0px)); }
  .pp-fsw { flex: 0 1 auto; }
  .pp .pp-fsw-b { flex: 0 1 auto; padding: 0 11px; }
  .pp-anc-lg-part { flex-direction: row; }
}
@media print {
  #pp-sec-ancestors { break-inside: avoid; }
  #pp-sec-ancestors .pp-fold-body { display: block !important; }
  details#pp-ancestors-fold::details-content { content-visibility: visible; display: contents; }
  .pp-anc-fan { height: 90mm; margin-inline: 0; border-radius: 0; background: none; }
  .pp-anc-fan--two { height: 130mm; }
  .pp-anc-zoom, .pp-anc-hint, .pp-anc-tap, .pp-anc-switch { display: none !important; }
  [data-theme="dark"] .pp-anc-sw { background: var(--sw, transparent); border-color: rgba(0, 0, 0, 0.18); }
  .pp-anc-legend { color: #444; }
}
`;

/** The key of the marks (spec 167 §1): a page's, the family pages' introduction's, the gift's cover page's. */
const PP_MARKS_CSS = `.pp .pp-marks { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--text-light); }
.pp .pp-marks-items { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 6px 0 0; padding: 0; list-style: none; }
.pp .pp-marks-items li { display: inline-flex; align-items: center; gap: 6px; }
.pp .pp-marks-items .fact-status { margin: 0; }
.pp .pp-marks-items .fs-legend-conflict { margin: 6px 0 0; }
`;

/** The page's content rules (`.pp-*`), for the window and the file alike. */
export const PERSON_PAGE_CSS = `
.pp { flex: 1 1 auto; min-width: 0; max-width: 680px; display: flex; flex-direction: column; gap: 32px; color: var(--text); font-family: var(--font-sans); font-size: 15px; line-height: 1.5; }
.pp *, .pp *::before, .pp *::after { box-sizing: border-box; }
.pp > section { border-top: 1px solid var(--divider); padding-top: 22px; scroll-margin-top: 8px; }
.pp h1, .pp h2, .pp h3 { margin: 0; font-family: var(--font-serif); font-weight: 600; color: var(--text); }
.pp h2 { font-size: 18px; line-height: 1.3; }
/* A paragraph's own margin is written as ".pp .pp-x", or this reset wins over it. */
.pp p { margin: 0; }
.pp a { color: var(--primary); }
.pp .pn-note { font-size: 0.5em; font-weight: 400; color: var(--text-faint); white-space: nowrap; font-family: var(--font-sans); }
/* Above .pp h2: a kicker or a story title may be an h2. */
.pp .pp-eyebrow, .pp .pp-kicker { font-family: var(--font-sans); font-size: 11.5px; line-height: 1.4; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent-text); }
.pp-hero { display: flex; gap: 18px; align-items: flex-start; }
/* The portrait (§3.1): a rounded square, a click shows it large; without a photo the initials. */
.pp-portrait { position: relative; flex: 0 0 auto; display: block; width: 128px; height: 128px; padding: 0; border: 1px solid var(--border); border-radius: var(--r-md, 6px); overflow: hidden; background-color: var(--surface-2); cursor: zoom-in; }
span.pp-portrait { cursor: default; }
.pp-portrait .pp-photo { display: block; width: 100%; height: 100%; object-fit: cover; background-size: cover; background-position: center; background-repeat: no-repeat; }
.pp-portrait .pp-photo--sharp { position: absolute; inset: 0; }
.pp-portrait-zoom { position: absolute; right: 6px; bottom: 6px; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 6px; background: rgba(255, 253, 248, 0.92); color: #2b2822; font-size: 13px; line-height: 1; }
.pp-initials { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; width: 84px; height: 84px; border-radius: 50%; background: var(--surface-2); color: var(--text-light); font-family: var(--font-serif); font-size: 30px; }
.pp-initials--small { width: 64px; height: 64px; font-size: 23px; }
.pp-living-note { margin-top: 6px; font-size: 14px; color: var(--text-light); }
/* Images of the file: a box painted by the image's class (each image is embedded once). */
.pp-img { display: block; background-repeat: no-repeat; background-position: center; background-size: cover; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pp-hero-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.pp-name { font-size: clamp(26px, 4.8cqi, 36px); line-height: 1.15; overflow-wrap: anywhere; text-wrap: balance; }
.pp-we { white-space: nowrap; }
.pp-aka { font-size: 13.5px; color: var(--text-faint); overflow-wrap: anywhere; }
.pp-facts { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 6px 0 0; font-size: 15px; }
.pp-facts dt { color: var(--text-light); }
.pp-facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
/* The family line (spec 1031 §3): in the window the names lead to the overview; a file and print say it as text. */
.pp .pp-rod-link { color: var(--primary); text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
.pp-fact-rod:has(.pp-rod-link) .pp-rod-join { color: var(--text-light); }
.pp-differs { display: inline-block; margin-left: 6px; padding: 1px 6px; border: 1px solid var(--border); border-radius: var(--r-tag, 3px); background: var(--surface-2); color: var(--accent-text); font: inherit; font-size: 11.5px; font-weight: 600; line-height: 18px; text-decoration: none; cursor: pointer; white-space: nowrap; }
.pp-link { display: inline; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: inherit; text-decoration: underline dotted; text-underline-offset: 3px; cursor: pointer; }
a.pp-link { color: inherit; }
.pp-pdf-name { font-size: 14.5px; font-weight: 600; color: var(--primary); text-align: left; overflow-wrap: anywhere; }
.pp .pp-pdf-name.pp-link { color: var(--primary); text-decoration: none; }
span.pp-pdf-name { color: var(--text); }
.pp-sec-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin-bottom: 14px; }
.pp { --pp-bg: var(--surface); }
.pp-body .pp { --pp-bg: var(--surface-modal); }
/* In brief (§0.3): under the header, 3 or 4 cells. */
.pp-sum { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1px; margin-top: -8px; background: var(--divider); border: 1px solid var(--divider); border-radius: var(--r-lg, 8px); overflow: hidden; }
.pp-sum--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
/* Fewer cells (a house page may have one or two): the grid as wide as its cells, no empty tinted room (1221). */
.pp-sum--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.pp-sum--1 { grid-template-columns: minmax(0, 1fr); }
.pp-sum-cell { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 12px 14px; background: var(--surface); }
.pp-sum-big { font-family: var(--font-serif); font-size: 21px; font-weight: 600; line-height: 1.2; overflow-wrap: anywhere; }
.pp-sum-lab { font-size: 12.5px; line-height: 1.35; color: var(--text-light); overflow-wrap: anywhere; }
/* The open question (§0.4). */
.pp > section.pp-sec--question { border-top: 0; padding-top: 0; }
.pp-question { padding: 16px 18px; border: 1px dashed var(--border); border-radius: var(--r-lg, 8px); }
.pp-question-text { margin-top: 6px; font-family: var(--font-serif); font-size: 17px; line-height: 1.55; white-space: pre-line; overflow-wrap: anywhere; }
/* People around (§0.5). */
.pp-people { display: flex; flex-direction: column; gap: 10px; margin: 12px 0 0; }
.pp-people-row { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 2px 16px; }
.pp-people dt { padding-top: 2px; font-size: 13.5px; color: var(--text-light); }
.pp-people dd { margin: 0; min-width: 0; }
.pp-people ul { display: block; margin: 0; padding: 0; list-style: none; font-size: 15px; line-height: 1.55; overflow-wrap: anywhere; }
.pp-people li { display: inline; }
.pp-people-sep { color: var(--text-faint); }
.pp-people-note, .pp-people-more { font-size: 13.5px; color: var(--text-light); }
/* The family tree (§4): absolute cards and 1 px lines on a 680 px column (in %), the rail when narrow. */
.pp-fam { display: flex; flex-direction: column; gap: 0; margin-top: 12px; }
.pp-ft, .pp-ft9 { position: relative; width: 100%; container: pp-ft / inline-size; }
/* The tree's wide variant (round 5, K5-37): only in the 960 px column, see the wide screens below. */
.pp-ft9 { display: none; }
.pp-ft-h, .pp-ft-v { position: absolute; border: 0 solid var(--border); }
.pp-ft-h { height: 0; border-top-width: 1px; }
.pp-ft-v { width: 0; border-left-width: 1px; }
.pp-ft-dash { border-style: dashed; }
.pp-ft-lab { position: absolute; z-index: 1; display: flex; flex-direction: column; align-items: center; transform: translateX(-50%); font-size: 12px; line-height: 17px; color: var(--text-light); white-space: nowrap; }
.pp-ft-lab > * { padding: 0 4px; background: var(--pp-bg); }
.pp-ft-story { padding: 0; border: 0; background: none; color: var(--primary); font: inherit; font-size: 12px; font-weight: 600; text-decoration: none; cursor: pointer; }
.pp-ft-lab > .pp-ft-story { background: var(--pp-bg); padding: 0 4px; }
.pp-ft-lab > * { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
/* "story ↓", only "↓" where the gap between the cards (115/680 of the tree) is under 84 px (round 3 §4.1). */
.pp-ft-story-s { display: none; }
@container pp-ft (max-width: 496px) { .pp-ft-story-l { display: none; } .pp-ft-story-s { display: inline; } }
.pp-rail-story { white-space: nowrap; }
.pp-ft-nokids { color: var(--text-faint); }
.pp-ft-card { display: flex; flex-direction: column; justify-content: center; min-width: 0; margin: 0; padding: 4px 10px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--surface); color: inherit; font: inherit; text-align: left; text-decoration: none; overflow: hidden; }
.pp-ft .pp-ft-card, .pp-ft9 .pp-ft-card { position: absolute; box-sizing: border-box; z-index: 2; }
button.pp-ft-card, a.pp-ft-card { cursor: pointer; }
.pp-ft-name { font-size: 13.5px; font-weight: 600; line-height: 1.25; color: var(--text); overflow-wrap: anywhere; }
/* A column under 680 px: the cards narrow with it and the names too, so a name keeps the lines its row's height was counted with (person-page.ts). */
@container pp-ft (max-width: 679px) { .pp-ft-card { padding-inline: 8px; } .pp-ft-name { font-size: max(11px, 1.985cqw); } }
.pp-ft-link .pp-ft-name { color: var(--primary); }
.pp-ft-years, .pp-ft-rel { font-size: 12px; line-height: 1.3; color: var(--text-light); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pp-ft-rel { color: var(--accent-text); }
.pp-ft-card--me { border-color: var(--primary); background: var(--primary-soft); }
.pp-ft-card--living { border-style: dashed; }
.pp-rail { display: none; flex-direction: column; gap: 8px; }
.pp-rail-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.pp-rail-card { min-height: 50px; }
.pp-rail-stem { display: block; width: 0; height: 12px; margin: -4px 0 -4px 50%; border-left: 1px solid var(--border); }
.pp-rail-u { display: flex; flex-direction: column; gap: 8px; margin: 4px 0 0 24px; padding-left: 14px; border-left: 1px solid var(--border); }
.pp-rail-side, .pp-rail-kids { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.pp-rail-lab { display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: 13px; color: var(--text-light); overflow-wrap: anywhere; }
/* 3 unions and more, wider than 640 px (§4.2, round 2): the upright tree with each union's block as a grid,
   the label and partner on the left, the children in 3 columns on the right; the parents in a 4-column grid
   (the narrow rules below put it back into one column). */
.pp-rail--wide { display: flex; }
.pp-rail--wide .pp-rail-parents { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.pp-rail--wide .pp-rail-stem { margin-left: 24px; }
.pp-rail--wide .pp-rail-u { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 8px 14px; align-items: start; padding-left: 16px; }
.pp-rail--wide .pp-rail-kidgrid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pp-ft-more { display: flex; flex-direction: column; margin-top: 14px; }
.pp-ft-row--open { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-height: 48px; }
.pp-ft-row-h { font-size: 13.5px; font-weight: 600; color: var(--text-light); }
.pp-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0 6px; }
.pp-chip { display: inline-flex; align-items: baseline; gap: 4px; min-height: 30px; padding: 4px 10px; border: 1px solid var(--border); border-radius: var(--sel-r, 4px); background: var(--surface); color: inherit; font: inherit; font-size: 13px; text-decoration: none; }
button.pp-chip, a.pp-chip { cursor: pointer; }
.pp-chip-name { font-weight: 600; }
.pp-chip-link .pp-chip-name { color: var(--primary); }
.pp-chip-years { font-size: 12px; color: var(--text-light); }
.pp-chip--living { border-style: dashed; }
.pp-coll > .pp-disc, .pp-coll > summary { list-style: none; cursor: pointer; }
.pp-coll > summary::-webkit-details-marker, .pp-dtx > summary::-webkit-details-marker, .pp-quote > summary::-webkit-details-marker { display: none; }
.pp-disc { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 48px; padding: 6px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
.pp-disc--inline { display: inline-flex; width: auto; min-height: 32px; color: var(--primary); font-weight: 600; font-size: 13.5px; }
.pp-fold-state { margin-left: auto; font-family: var(--font-sans); font-weight: 400; font-size: 13px; color: var(--text-faint); white-space: nowrap; }
.pp-fold-state .pp-st-open, .pp-coll[open] > summary .pp-st-closed, .pp-disc[aria-expanded="true"] .pp-st-closed { display: none; }
.pp-coll[open] > summary .pp-st-open, .pp-disc[aria-expanded="true"] .pp-st-open { display: inline; }
.pp-count { font-size: 13.5px; color: var(--text-faint); font-weight: 400; font-family: var(--font-sans); }
.pp-peek { display: block; margin-top: 2px; font-family: var(--font-sans); font-size: 13.5px; font-weight: 400; line-height: 1.45; color: var(--text-light); overflow-wrap: anywhere; }
.pp-coll[open] > summary .pp-peek, .pp-coll:has(> .pp-fold-h > .pp-disc[aria-expanded="true"]) > .pp-peek { display: none; }
/* In the file the peek sits inside the summary: the heading keeps the full row, the peek wraps below it. */
.pp-coll > summary.pp-disc { flex-wrap: wrap; }
.pp-coll > summary > .pp-fold-h { display: flex; flex: 1 1 auto; min-width: 0; }
.pp-coll > summary > .pp-peek { flex: 0 0 100%; margin-top: -4px; }
.pp-sum-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; flex: 1 1 auto; min-width: 0; }
.pp .pp-draft-tag { display: inline-block; font-family: var(--font-sans); font-weight: 600; margin-left: 8px; padding: 1px 6px; border-radius: var(--r-tag, 3px); background: var(--surface-2); color: var(--text-light); font-size: 11.5px; line-height: 16px; letter-spacing: 0; text-transform: none; vertical-align: 1px; }
.pp .pp-story-title { font-size: clamp(21px, 3.6cqi, 26px); line-height: 1.25; margin: 6px 0 12px; overflow-wrap: anywhere; hyphens: auto; }
/* A couple's story under the person's own (Partnership.story). */
.pp .pp-couple-story { margin-top: 24px; }
.pp .pp-story-kicker + .pp-couple-story { margin-top: 4px; }
.pp .pp-couple-story-title { font-size: clamp(18px, 3cqi, 21px); line-height: 1.3; margin: 0 0 10px; overflow-wrap: anywhere; hyphens: manual; }
.pp-prose { font-family: var(--font-serif); font-size: clamp(16px, 2.5cqi, 17.5px); line-height: 1.65; overflow-wrap: anywhere; }
.pp-prose p, .pp-prose ul { margin: 0 0 0.9em; }
.pp-prose .story-subhead { font-size: 1.05em; margin: 1.1em 0 0.4em; }
/* What the story's text is based on: one folded section under each story (sources, facts, the caveat). */
.pp-basis { margin-top: 10px; }
.pp-basis .pp-disc--inline { gap: 6px; }
.pp-basis-body { padding: 10px 14px; border-radius: 8px; background: var(--surface-2); font-family: var(--font-sans); font-size: 13.5px; overflow-wrap: anywhere; }
.pp .pp-basis-h { margin: 0 0 4px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent-text); }
.pp-basis-list { margin: 0 0 10px; padding-left: 18px; }
.pp-basis-list li { margin: 2px 0; }
.pp-basis-note { margin: 0; font-style: italic; }
@media (pointer: coarse) { .pp-basis-src a { display: inline-flex; align-items: center; min-height: 44px; } }
.pp-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--text-faint); margin-left: 4px; white-space: nowrap; }
.pp .pp-notes-text { margin-top: 8px; font-size: 15px; white-space: pre-line; overflow-wrap: anywhere; }
.pp .pp-contact { margin-top: 8px; font-size: 15px; overflow-wrap: anywhere; }
.pp-toggles { display: flex; flex-wrap: wrap; gap: 8px; }
.pp-toggle { display: inline-flex; align-items: center; gap: 7px; min-height: 34px; padding: 0 12px; border: 1.5px solid var(--border); border-radius: var(--sel-r, 4px); background: var(--surface); color: var(--text); font: inherit; font-size: 13.5px; white-space: nowrap; cursor: pointer; }
.pp-toggle::before { content: ''; width: 14px; height: 14px; border: 1.5px solid var(--border); border-radius: 3px; background: var(--surface); }
.pp-toggle[aria-checked="true"] { border-color: var(--primary); background: color-mix(in oklab, var(--primary) 12%, var(--surface)); }
.pp-toggle[aria-checked="true"]::before { content: '\\2713'; display: flex; align-items: center; justify-content: center; border-color: var(--primary); background: var(--primary); color: var(--on-primary); font-size: 11px; line-height: 1; }
.pp .pp-legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: -4px 0 14px; font-size: 12.5px; color: var(--text-faint); }
.pp-legend .pp-hm { margin-right: 4px; }
/* The kinds of history the page shows (round 3 §10): the symbol, its name; only the kinds present. */
.pp .pp-legend-kinds { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: -8px 0 14px; font-size: 12.5px; color: var(--text-light); }
.pp-legend-kinds > span { display: inline-flex; align-items: center; gap: 5px; }
.pp-lk { display: inline-flex; color: var(--hist-text); }
.pp-lk svg { display: block; }
.pp-seg { display: flex; flex-direction: column; }
.pp-seg + .pp-seg { margin-top: 14px; }
.pp-seg-title { padding: 0 0 6px 82px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent-text); }
.pp-seg-years { margin-left: 8px; color: var(--text-faint); font-weight: 400; letter-spacing: 0; white-space: nowrap; }
/* Every year (own, children's, history, a span) ends at the marker and sits on the first line of its text. */
.pp-row { display: grid; grid-template-columns: 46px 28px minmax(0, 1fr); column-gap: 8px; align-items: baseline; }
.pp-y { min-width: 0; padding: 6px 0; text-align: right; font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: normal; }
.pp-m { align-self: stretch; display: flex; justify-content: center; align-items: flex-start; padding-top: 6px; background: linear-gradient(var(--divider), var(--divider)) center / 2px 100% no-repeat; }
.pp-mk { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; background: var(--surface); color: var(--primary); font-size: 18px; line-height: 1; }
.pp-t { min-width: 0; padding: 6px 0 10px; font-size: 15.5px; overflow-wrap: anywhere; }
.pp-place { color: var(--text-light); }
.pp-dt { display: block; margin-top: 2px; font-size: 13.5px; color: var(--text-light); overflow-wrap: anywhere; }
/* A shared event's "with …" line (spec 085 §2b): the circles, the given names as links (the whole name in the title). */
.pp .shared-line { display: flex; align-items: baseline; gap: 6px; margin-top: 3px; font-size: 13.5px; line-height: 1.45; color: var(--text-light); }
.pp .shared-line--open { cursor: pointer; }
.pp .shared-line-mark { flex: none; display: inline-flex; color: var(--primary); transform: translateY(1px); }
.pp .shared-line-mark svg { display: block; }
.pp .shared-line-text { min-width: 0; overflow-wrap: anywhere; }
.pp .shared-line .pp-link { color: var(--primary); font-weight: 500; text-decoration: none; }
.pp .shared-line button.pp-link { white-space: nowrap; max-width: calc(100% - 6px); overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; text-align: start; }
.pp .shared-line-item:has(> button) { white-space: nowrap; }
.pp-dtx > summary { display: block; list-style: none; cursor: pointer; }
.pp-dtx .pp-dt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pp-dtx[open] .pp-dt { display: block; overflow: visible; }
.pp-more { font-size: 13px; font-weight: 600; color: var(--primary); white-space: nowrap; }
.pp-dtx[open] .pp-more { display: none; }
.pp-row--hist .pp-y { font-size: 13px; font-weight: 400; color: var(--text-faint); }
/* A span of years in the year column (round 3 §2.8): the start in bold, "–1790" on the line under it. */
.pp-yr { display: inline-flex; flex-direction: column; align-items: flex-end; white-space: nowrap; }
.pp-yr b { font-weight: 600; }
.pp-yr small { display: block; font-size: 12px; font-weight: 400; line-height: 1.3; color: var(--text-light); white-space: nowrap; }
.pp-nw { white-space: nowrap; }
.pp-hm--place { color: var(--hist-place); }
.pp-hm--local { color: var(--hist-local); }
.pp-hm--region { color: var(--hist-mark); }
/* A history row (round 3 §10, 10c): the kind's symbol in the circle in the origin's colour, the origin
   (◇ ▲ ■) small at the circle's corner; the circle, its place and the line stay as they are. */
.pp-mk svg { display: block; }
.pp-row--own .pp-mk { color: var(--text-light); }
.pp-mk-h { position: relative; }
/* Optical centring in the circle only (HISTORY_KIND_OPTICAL_DY, set as --dy on the circle). */
.pp-mk-h svg { transform: translateY(var(--dy, 0)); }
.pp-mk-h.is-region { color: var(--hist-text); }
.pp-mk-h.is-place { color: var(--hist-place-text); }
.pp-mk-h.is-local { color: var(--hist-local-text); }
.pp-mk-o { position: absolute; right: -4px; bottom: -3px; width: 10px; height: 10px; display: flex; align-items: center; justify-content: center; }
.is-region .pp-mk-o::before { content: ''; width: 5px; height: 5px; border: 1.5px solid var(--hist-mark); background: var(--surface-modal); transform: rotate(45deg); }
.is-place .pp-mk-o::before { content: ''; border-left: 4.5px solid transparent; border-right: 4.5px solid transparent; border-bottom: 8px solid var(--hist-place); }
.is-local .pp-mk-o::before { content: ''; width: 6px; height: 6px; background: var(--hist-local); box-shadow: 0 0 0 1.5px var(--surface-modal); }
/* The page's border-box would shrink the drawn sizes (the diamond's 5 px are its inside, as in the card). */
.pp-mk-o::before { box-sizing: content-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pp-hist { padding: 8px 12px; border-radius: 8px; background: var(--hist-bg); font-size: 14.5px; }
.pp .pp-hist-none { margin: 10px 0 0; font-size: 13px; color: var(--text-faint); }
.pp-hist-meta { display: flex; flex-wrap: wrap; gap: 2px 10px; margin-top: 4px; font-size: 12px; color: var(--text-faint); }
.pp-hist-kind { text-transform: uppercase; letter-spacing: 0.06em; font-weight: 600; }
.pp-hist-meta a { color: inherit; }
.pp-quote > summary { display: inline; cursor: pointer; color: var(--primary); font-weight: 600; list-style: none; }
.pp-quote[open] { flex-basis: 100%; }
.pp-quote blockquote { margin: 4px 0 0; font-family: var(--font-serif); font-style: italic; font-size: 14px; color: var(--text-light); }
.pp-row--kid .pp-y { font-size: 13px; font-weight: 400; color: var(--text-light); }
.pp-row--kid .pp-mk { font-size: 15px; color: var(--text-faint); }
.pp-row--kid .pp-t { font-size: 14px; color: var(--text-light); }
/* A part at another's event (spec 085 §5): the chain, the role muted, a dashed line under it, no marks. */
.pp-row--part .pp-y { font-weight: 400; color: var(--text-faint); }
.pp-row--part .pp-mk { color: var(--text-faint); }
.pp-row--part .pp-t { border-bottom: 1px dashed var(--border); }
.pp-part-role { font-weight: 500; color: var(--text-light); }
/* The relation to the person in the timeline's rows (spec 164 §12): muted, the text's font, before the name. */
.pp .ev-rel { color: var(--text-light); font-family: var(--font-sans); font-weight: 400; }
.pp .pp-part-open { font: inherit; font-weight: 500; color: var(--text-light); background: none; border: 0; padding: 0; cursor: pointer; text-align: left; text-decoration: underline dotted; text-underline-offset: 3px; }
@media (hover: hover) { .pp .pp-part-open:hover { color: var(--primary); } }
.pp-no-history .pp-row--hist, .pp-no-history .pp-hist-none, .pp-no-history .pp-legend, .pp-no-history .pp-legend-kinds, .pp-no-kids .pp-row--kid { display: none; }
.pp-no-kids .pp-seg:not(.pp-seg--own):not(.pp-seg--hist), .pp-no-history .pp-seg:not(.pp-seg--own):not(.pp-seg--kid),
.pp-no-history.pp-no-kids .pp-seg:not(.pp-seg--own) { display: none; }
.pp-fig { display: grid; grid-template-columns: minmax(0, 1fr); margin: 10px 0 4px; max-width: 460px; }
.pp-fig img { grid-area: 1 / 1; display: block; width: 100%; height: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); }
.pp-fig figcaption { grid-row: 2; margin-top: 4px; font-size: 12.5px; color: var(--text-light); overflow-wrap: anywhere; }
.pp-fig-scan { grid-row: 3; margin: 2px 0 0; font-size: 12.5px; overflow-wrap: anywhere; }
.pp-zoom { grid-area: 1 / 1; align-self: end; justify-self: end; margin: 6px; width: 28px; height: 28px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); font-size: 15px; line-height: 1; cursor: pointer; }
.pp-fig-link { grid-area: 1 / 1; display: grid; grid-template-columns: minmax(0, 1fr); color: inherit; text-decoration: none; cursor: zoom-in; }
.pp-fig-link > .pp-img, .pp-fig > .pp-img { grid-area: 1 / 1; }
.pp-fig-link .pp-zoom { display: flex; align-items: center; justify-content: center; }
.pp-fig .pp-fig-img { width: 100%; aspect-ratio: var(--pp-ar, 4 / 3); background-size: contain; background-color: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; }
/* Images and documents (§3.2): one gallery, 6 at once, the PDFs as rows under it. */
.pp-gal { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-flow: dense; gap: 16px 12px; }
.pp-gal-item { display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; }
.pp-gal-thumb { display: block; width: 100%; aspect-ratio: 4 / 3; padding: 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background-color: var(--surface-2); cursor: zoom-in; }
span.pp-gal-thumb { cursor: default; }
.pp-gal-img { display: block; width: 100%; height: 100%; object-fit: cover; }
/* Round 4 (K4-31): a register entry or a document whole on a paper ground, a photo cropped; a wide one over two columns. */
.pp-gal-item--record .pp-gal-thumb, .pp-gal-item--document .pp-gal-thumb { box-sizing: border-box; padding: 6px; background-color: var(--card-bg-2); }
.pp-gal-item--record .pp-gal-img, .pp-gal-item--document .pp-gal-img { object-fit: contain; background-size: contain; }
.pp-gal-item--wide { grid-column: span 2; }
.pp-gal-item--wide .pp-gal-thumb { aspect-ratio: 8 / 3; }
.pp-gal-item figcaption { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pp-gal-kind { font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent-text); }
.pp-gal-cap { font-size: 13.5px; line-height: 1.35; overflow-wrap: anywhere; }
.pp-gal-sub { font-size: 12px; line-height: 1.35; color: var(--text-light); overflow-wrap: anywhere; }
.pp-gal-more { margin-top: 6px; }
.pp-gal-more .pp-fold-body > .pp-gal { margin-top: 6px; }
.pp-sec-head .pp-gal-open { margin-top: 0; }
.pp-pdfs { display: flex; flex-direction: column; gap: 8px; margin: 16px 0 0; padding: 0; list-style: none; }
.pp-pdf { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--surface); }
.pp-pdf-ic { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; width: 34px; height: 40px; border-radius: 4px; background: var(--surface-2); color: var(--accent-text); font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em; }
.pp-pdf-main { display: flex; flex-direction: column; min-width: 0; }
.pp-pdf-meta { font-size: 12px; color: var(--text-light); }
/* The file's light box (§3.4): :target shows it over the page, anchors move between images. */
.pp-lb { display: none; }
.pp-lb:target { position: fixed; inset: 0; z-index: 1000; display: flex; flex-direction: column; background: #1c1a15; color: #e8e3d6; }
.pp-lb-top, .pp-lb-foot { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 12px; font-size: 14px; }
.pp-lb a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 10px; color: #e8e3d6; text-decoration: none; }
.pp-lb .pp-lb-img { flex: 1 1 auto; min-height: 0; margin: 0 12px; background-size: contain; }
.pp-lb-cap { min-width: 0; color: #c9c2b0; overflow-wrap: anywhere; }
.pp-lb-navs { flex: 0 0 auto; display: flex; gap: 4px; }
.pp-open-mark { display: inline-flex; vertical-align: -1px; margin-left: 5px; opacity: .8; }
.pp-act { display: inline-block; margin-top: 8px; padding: 0; border: 0; background: none; color: var(--primary); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; }
/* An answer waiting for the agent (spec 185 §4): its text under the task's row, indented, without a frame. */
.pp-task-code { color: var(--text-faint); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.pp-answer { display: block; margin-top: 3px; padding-left: 12px; font-size: 13.5px; line-height: 1.45; color: var(--text-light); white-space: pre-wrap; overflow-wrap: anywhere; }
.pp .pp-src-intro { margin: 4px 0 12px; font-size: 14px; color: var(--text-light); }
.pp-src-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.pp-src { border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--surface); padding: 0 14px; }
.pp-src .pp-disc { min-height: 48px; flex-wrap: nowrap; align-items: flex-start; padding: 10px 0; }
.pp-src-lines { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pp-src-title { font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
.pp-src-sup { font-size: 13.5px; color: var(--text-light); overflow-wrap: anywhere; }
.pp-src-from { font-size: 12px; color: var(--text-light); overflow-wrap: anywhere; }
.pp-src-ref { font-size: 12.5px; color: var(--text-faint); overflow-wrap: anywhere; }
/* The person's sources (spec 166 B-N5): a fact's main citation ★, the reliability as a tag, "Mark as main" after "Open source". */
.pp-src-main { color: var(--accent-text); }
.pp-src-q { display: inline-block; padding: 0 6px; border-radius: var(--r-tag, 3px); background: var(--surface-2); color: var(--text-light); font-size: 11.5px; font-weight: 600; line-height: 1.5; vertical-align: 1px; overflow-wrap: normal; }
.pp-src-cite { white-space: nowrap; }
/* Each fact's mark (spec 167 §2): the pill after the value, glued to its last word (.pp-nw); the whole wraps when it does not fit. */
.pp .fact-status { margin: 0 0 0 6px; vertical-align: 2px; font-family: var(--font-sans); letter-spacing: 0; text-transform: none; }
.pp .pp-name .fact-status { vertical-align: 0.35em; margin-left: 10px; font: 600 11px/1 var(--font-sans); }
.pp .sp-famcard-t .fact-status { margin-left: 6px; vertical-align: 1px; }
.pp-nw { white-space: nowrap; }
@media (max-width: 640px) { .pp .pp-facts .pp-nw, .pp .pp-name .pp-nw { white-space: normal; } }
.pp .pp-origin { margin: 10px 0 0; font-size: 13px; line-height: 1.45; color: var(--text-light); }
.pp .pp-origin .fact-status { margin: 0 6px 0 0; }
/* The key of the marks at the end of a saved page; in the window for print only. */
${PP_MARKS_CSS}.pp .pp-print-only { display: none; }
@media print {
  .pp .pp-print-only { display: block; }
  .pp .pp-sec--marks { break-inside: avoid; }
}
.pp-src-acts { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 20px; }
.pp-src-acts .pp-act { margin-top: 0; text-align: left; }
@media (pointer: coarse) { .pp-src-acts .pp-act { min-height: 44px; } }
.pp-src-body { padding: 0 0 12px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; }
.pp-transcript { font-family: var(--font-serif); font-size: 15px; white-space: pre-line; overflow-wrap: anywhere; }
.pp-translation > summary { display: flex; align-items: center; gap: 6px; min-height: 32px; width: fit-content; max-width: 100%; list-style: none; cursor: pointer; }
.pp-translation > summary::-webkit-details-marker { display: none; }
.pp-translation > summary::after { content: '▸'; font-size: 12px; letter-spacing: 0; }
.pp-translation[open] > summary::after { content: '▾'; }
.pp-translation > summary:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: 4px; }
.pp-translation > .pp-transcript { margin: 4px 0 0; }
@media (hover: hover) { .pp-translation > summary:hover { text-decoration: underline; } }
@media (pointer: coarse) { .pp-translation > summary { min-height: 44px; } }
@media print { .pp-translation > summary::after { content: none; } }
.pp-research-intro { display: block; font-size: 14px; color: var(--text-light); }
.pp-rgroup { margin-top: 14px; }
.pp-rgroup ul { margin: 6px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 14px; }
.pp-rgroup li { overflow-wrap: anywhere; }
.pp-ids li { list-style: none; margin-left: -18px; display: flex; gap: 10px; }
.pp-ids code { flex: 0 0 auto; min-width: 52px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--text-faint); }
.pp-foot { font-size: 12.5px; color: var(--text-faint); border-top: 1px solid var(--divider); padding-top: 14px; }
/* The app's name in the footer leads to the website: the footer's colour, underlined; a taller target on touch. */
.pp-site { color: inherit; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px; }
.pp-site:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: 2px; }
@media (hover: hover) { .pp-site:hover { color: var(--primary); text-decoration-thickness: 2px; } }
@media (pointer: coarse) { .pp-site { padding: 12px 0; } }
/* Wide screens (round 4 §0.8, K4-32): a column of up to 960 px; text keeps its reading width (660 px), the picture
   blocks (.pp-wide: In brief, the map, the chart, the gallery, the family tree) take the whole column. Print unchanged. */
@media screen and (min-width: 1280px) {
  .pp { max-width: 960px; }
  .pp > :not(section):not(.pp-wide):not(.pp-lb), .pp > section > :not(.pp-wide):not(.pp-kv), .pp-kv > :not(.pp-wide) { max-width: 660px; }
  .pp-fam.pp-wide .pp-ft { max-width: 680px; margin-inline: auto; }
  /* The tree keeps 680 px in the middle; the variant whose children's row uses the whole column replaces it (K5-37). */
  .pp-fam.pp-wide .pp-ft9 { display: block; max-width: 960px; margin-inline: auto; }
  .pp-fam.pp-wide .pp-ft9 + .pp-ft { display: none; }
  .pp-gal { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
/* Narrow page (a phone, a window under 641 px): the window's body and the file's column are containers. */
@container (max-width: 640px) {
  .pp-hero--photo { flex-direction: column; }
  .pp-facts .pp-fact-rod { grid-column: 1 / -1; }
  .pp-portrait { width: 96px; height: 96px; }
  .pp-initials { width: 64px; height: 64px; font-size: 23px; }
  .pp-initials--small { width: 52px; height: 52px; font-size: 19px; }
  .pp-sum, .pp-sum--3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-sum--3 .pp-sum-cell:last-child { grid-column: span 2; }
  .pp-sum--1 { grid-template-columns: minmax(0, 1fr); }
  .pp-people-row { grid-template-columns: minmax(0, 1fr); }
  .pp-gal { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-gal-item--wide { grid-column: 1 / -1; }
  .pp-ft, .pp-fam.pp-wide .pp-ft9 { display: none; }
  .pp-rail { display: flex; }
  .pp-rail--wide .pp-rail-parents, .pp-rail--wide .pp-rail-kidgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-rail--wide .pp-rail-stem { margin-left: 50%; }
  .pp-rail--wide .pp-rail-u { display: flex; padding-left: 14px; }
}
@media (hover: hover) {
  .pp-portrait-zoom { opacity: 0; transition: opacity 0.15s; }
  .pp-portrait:hover .pp-portrait-zoom, .pp-portrait:focus-visible .pp-portrait-zoom { opacity: 1; }
  button.pp-ft-card:hover, a.pp-ft-card:hover, .pp-chip-link:hover, .pp-pdf:hover { background: var(--hover-bg); }
  .pp-gal-thumb:hover { border-color: var(--primary); }
  .pp-ft-story:hover { text-decoration: underline; }
  .pp-src > .pp-disc:hover, .pp-src > summary:hover { background: var(--hover-bg); }
  .pp-toggle:hover { border-color: var(--primary); }
  .pp-link:hover, .pp-act:hover { text-decoration-style: solid; }
  .pp .shared-line .pp-link:hover { text-decoration: underline; }
}
@media (pointer: coarse) {
  .pp-toggle, .pp-disc--inline, .pp-chip { min-height: 44px; }
  .pp-chip { align-items: center; }
  .pp-ft-story { min-height: 32px; }
  .pp-zoom { width: 44px; height: 44px; }
  .pp-fig-scan a { display: inline-flex; align-items: center; min-height: 44px; }
  /* A link in the text (a name, a place) is 5 px taller above and below for a finger, without
     moving the lines: an inline box's padding takes no room, a button's negative margin gives it back. */
  .pp-link { padding-block: 5px; margin-block: -5px; }
}
@media (max-width: 640px) {
  .pp-hero--photo { flex-direction: column; }
  .pp-facts .pp-fact-rod { grid-column: 1 / -1; }
  .pp-portrait { width: 96px; height: 96px; }
  .pp-initials { width: 64px; height: 64px; font-size: 23px; }
  .pp-initials--small { width: 52px; height: 52px; font-size: 19px; }
  .pp-sum, .pp-sum--3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-sum--3 .pp-sum-cell:last-child { grid-column: span 2; }
  .pp-sum--1 { grid-template-columns: minmax(0, 1fr); }
  .pp-people-row { grid-template-columns: minmax(0, 1fr); }
  .pp-gal { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-gal-item--wide { grid-column: 1 / -1; }
  .pp-ft, .pp-fam.pp-wide .pp-ft9 { display: none; }
  .pp-rail { display: flex; }
  .pp-rail--wide .pp-rail-parents, .pp-rail--wide .pp-rail-kidgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pp-rail--wide .pp-rail-stem { margin-left: 50%; }
  .pp-rail--wide .pp-rail-u { display: flex; padding-left: 14px; }
  .pp { gap: 26px; }
  .pp-hero { gap: 14px; }
  .pp-fig { max-width: 100%; }
}
@media (min-width: 641px) and (max-width: 1024px) {
  .pp-fig { max-width: 460px; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .pp { gap: 24px; }
  .pp-portrait { width: 80px; height: 80px; }
  .pp-initials { width: 56px; height: 56px; font-size: 20px; }
}
@media print {
  body.printing-person-page > :not(.modal-overlay--page) { display: none !important; }
  .pp, .pp-body { ${PERSON_PAGE_LIGHT_TOKENS} }
  .pp-head, .pp-toc, .pp-toc-m, .pp-toggles, .pp-zoom, .pp-fold-state, .pp-differs, .pp-act, .pp-more, .pp-lb, .pp-portrait-zoom, .js-only { display: none !important; }
  /* Print: the desktop tree, every image and relative (the folds open). */
  .pp-ft { display: block !important; }
  .pp-ft9 { display: none !important; }
  .pp-rail:not(.pp-rail--wide) { display: none !important; }
  .pp-rail--wide { display: flex !important; }
  .pp-rail-u { break-inside: avoid; }
  .pp-gal-more .pp-fold-body, #pp-sibs .pp-fold-body, #pp-grand .pp-fold-body { display: block !important; }
  .pp-gal-more > .pp-disc { display: none !important; }
  .pp-gal { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .pp-gal-item, .pp-ft, .pp-sum, .pp-question, .pp-people-row { break-inside: avoid; }
  .pp-ft-card--me { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .pp-body { overflow: visible !important; height: auto !important; }
  .pp { font-size: 11pt; gap: 18pt; max-width: none; }
  .pp .shared-line { font-size: 10pt; }
  .pp-aka, .pp-dt, .pp-hist-meta, .pp-hist-none, .pp-src-sup, .pp-src-ref, .pp-foot, .pp-fig figcaption, .pp-fig-scan { font-size: 10pt; }
  #pp-sec-timeline { break-before: page; }
  .pp-ft-link .pp-ft-name, .pp-chip-link .pp-chip-name { color: var(--text); }
  .pp-row, .pp-fig, .pp-src { break-inside: avoid; }
  .pp-fig { max-width: 100%; }
  .pp-dtx .pp-dt { display: block; overflow: visible; }
  #pp-sec-sources .pp-fold-body { display: block !important; }
  #pp-sec-sources .pp-src-list { list-style: decimal; padding-left: 20pt; gap: 4pt; }
  #pp-sec-sources .pp-src { display: list-item; border: 0; padding: 0; }
  #pp-sec-sources .pp-src-body, #pp-sec-sources .pp-src-intro, #pp-sec-sources .pp-peek { display: none !important; }
  a[href^="http"]::after { content: " (" attr(href) ")"; font-size: 8pt; }
}
/* ── A couple's story as a chapter (spec 027 §5.2, §6.1) ──
   The kicker with the years, the title; after the person's own story it
   folds to its first paragraph ("Read all ▾"). From two chapters on the page
   (own + marriages) a tinted surface (--card-bg-2) and a double monogram;
   a single chapter has neither. Print: everything unfolded, the tinted
   surface a thin frame. */
.pp .pp-couple-story { margin-top: 20px; scroll-margin-top: 16px; outline: none; }
.pp .pp-couple-story--tint { padding: 20px 22px; border-radius: var(--r-lg, 8px); background: var(--card-bg-2); }
.pp .pp-story-kicker + .pp-couple-story, .pp .pp-story-title + .pp-couple-story { margin-top: 8px; }
.pp .pp-couple-story:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.pp-ch-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.pp-ch-headtext { min-width: 0; }
.pp-ch-mono { display: inline-flex; flex-shrink: 0; }
.pp-ch-mono > span { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; box-sizing: border-box; border-radius: 50%; border: 2px solid var(--card-bg-2); background: var(--surface); color: var(--accent-text); font-family: var(--font-sans); font-size: 12px; font-weight: 600; line-height: 1; }
.pp-ch-mono > span + span { margin-left: -9px; }
.pp .pp-ch-kicker { margin: 0; }
.pp .pp-ch-pair { margin: 1px 0 0; font-family: var(--font-sans); font-size: 13px; color: var(--text-light); overflow-wrap: anywhere; }
.pp .pp-ch-title { font-family: var(--font-serif); font-size: 22px; font-weight: 600; line-height: 1.3; margin: 0 0 10px; overflow-wrap: anywhere; hyphens: manual; }
.pp-ch-rest[hidden] { display: none; }
.pp .pp-ch-more { display: inline; padding: 0; border: 0; background: none; font: inherit; font-family: var(--font-sans); font-size: 14px; font-weight: 500; color: var(--primary); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; list-style: none; }
.pp-ch-more::-webkit-details-marker { display: none; }
.pp-ch-more .pp-st-open, .pp-ch-more[aria-expanded="true"] .pp-st-closed, .pp-ch-fold[open] > summary .pp-st-closed { display: none; }
.pp-ch-more[aria-expanded="true"] .pp-st-open, .pp-ch-fold[open] > summary .pp-st-open { display: inline; }
.pp-ch-fold > summary { margin: 0 0 0.9em; }
/* The file: an opened chapter's control is "Collapse ▴" after its last paragraph (the summary hides; without a script it stays). */
html.js .pp-ch-fold[open] > summary { display: none; }
.pp-ch-fold:not([open]) ~ .pp-ch-foot .pp-ch-less, .pp-ch-fold:not([open]) ~ .pp-ch-foot--less, html.no-js .pp-ch-foot--less { display: none; }
.pp .pp-ch-foot { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin: 10px 0 0; font-family: var(--font-sans); font-size: 13px; color: var(--text-faint); }
.pp-ch-also { flex: 1 1 auto; min-width: 0; }
.pp .pp-story-cont { margin: 14px 0 0; font-family: var(--font-sans); font-size: 14px; color: var(--text-light); }
.pp-story-cont > span { margin-right: 4px; }
.pp-story-jump { margin-right: 10px; color: var(--primary); }
a.pp-story-jump { text-decoration: underline; text-underline-offset: 3px; }
/* The houses the person lived in with their story (spec 145 T4). */
.pp .pp-story-houses { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 14px 0 0; font-family: var(--font-sans); font-size: 14px; }
.pp-story-houses .pp-house-link { min-width: 0; overflow-wrap: anywhere; }
@media (hover: hover) {
  .pp .pp-ch-more:hover { text-decoration-thickness: 2px; }
}
@media (pointer: coarse) {
  .pp .pp-ch-more, .pp-story-jump, .pp-story-houses .pp-house-link { display: inline-flex; align-items: center; min-height: 44px; }
}
@media (max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
  .pp .pp-couple-story--tint { padding: 16px; }
  .pp .pp-ch-title { font-size: 20px; }
}
@media print {
  .pp .pp-couple-story { break-inside: auto; }
  .pp .pp-couple-story--tint { background: transparent; border: 1px solid var(--border); }
  .pp-ch-rest[hidden] { display: block !important; }
  .pp-ch-more, .pp-story-cont { display: none !important; }
  details.pp-ch-fold { display: block; }
  details.pp-ch-fold > * { display: block; }
  details.pp-ch-fold > summary { display: none !important; }
  details.pp-ch-fold::details-content { content-visibility: visible; display: contents; }
}
` + PERSON_PAGE_FAN_CSS + PERSON_PAGE_VIZ_CSS;

/** The saved file's own frame (paper look, centred column) and the no-JS rules. */
const FILE_FRAME_CSS = `
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--surface); color: var(--text); font-family: var(--font-sans); -webkit-font-smoothing: antialiased; }
.pp-file { max-width: 760px; margin: 0 auto; padding: clamp(20px, 5vw, 44px) clamp(16px, 4vw, 40px) 56px; container-type: inline-size; }
/* The contents "On this page" (round 3 §0.7): a sticky column on the left from 900 px, a closed fold under the
   header below; plain anchors (the section reached is :target), none in print. */
.pp-file [id^="pp-sec-"] { scroll-margin-top: 16px; }
.pp-toc-m { display: none; }
.pp-file-layout { display: flex; justify-content: center; gap: 40px; padding: 0 clamp(16px, 3vw, 32px); }
.pp-file-layout > .pp-file { flex: 0 1 760px; min-width: 0; margin: 0; }
.pp-file-layout > .pp-toc { flex: 0 0 150px; position: sticky; top: 24px; align-self: flex-start; margin-top: 44px; }
/* Wide screens (round 4 §0.8, K4-32): the contents 150 px, 48 px apart, a column of up to 960 px, all centred. */
@media screen and (min-width: 1280px) {
  .pp-file { max-width: 1040px; }
  .pp-file-layout { gap: 48px; }
  .pp-file-layout > .pp-file { flex-basis: 960px; max-width: 960px; padding-inline: 0; }
}
.pp-toc-h { font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: var(--accent-text); margin: 4px 0 10px 10px; }
.pp-toc ol, .pp-toc-m ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.pp-toc-link { display: block; padding: 5px 10px; font-size: 13.5px; text-decoration: none; overflow-wrap: anywhere; }
.pp-toc-m-link:focus-visible, .pp-toc-m summary:focus-visible { outline: 2px solid var(--primary); outline-offset: 1px; }
.pp-file .pp-sec:target > h2, .pp-file .pp-sec:target > .pp-sec-head h2 { color: var(--accent-text); }
@media (hover: hover) { .pp-toc-m-link:hover { color: var(--text); background: var(--surface-2); } }
@media (max-width: 899px) {
  .pp-file-layout { display: block; padding: 0; }
  .pp-file-layout > .pp-toc { display: none; }
  .pp-file-layout > .pp-file { margin: 0 auto; }
  .pp-toc-m { display: block; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--pp-bg); }
  .pp-toc-m summary { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 14px; box-sizing: border-box; cursor: pointer; list-style: none; font-size: 14px; font-weight: 600; color: var(--text); }
  .pp-toc-m summary::-webkit-details-marker { display: none; }
  .pp-toc-m-arr { color: var(--text-light); transition: transform .15s; }
  .pp-toc-m[open] .pp-toc-m-arr { transform: rotate(180deg); }
  .pp-toc-m nav { padding: 0 6px 6px; }
  .pp-toc-m-link { display: flex; align-items: center; min-height: 36px; padding: 0 10px; border-radius: 6px; font-size: 14px; color: var(--text-light); text-decoration: none; }
}
@media print { .pp-file-layout { display: block; padding: 0; } .pp-toc, .pp-toc-m { display: none !important; } }
html.no-js .js-only { display: none !important; }
html.no-js .pp-fig { max-width: 100%; }
`;

/**
 * The fact's pill of a saved page (spec 167 §1): the app's rules (index.html, `.fact-status`), an
 * inert span without fill, dark tones on paper. The window has them from the app.
 */
const FACT_STATUS_FILE_CSS = `
.fact-status { display: inline-flex; align-items: center; gap: 4px; position: relative; box-sizing: border-box; height: 20px; margin: 0 0 0 6px; padding: 0 7px; border-radius: var(--r-tag, 3px); font-size: 11px; font-weight: 600; line-height: 1; vertical-align: 1px; white-space: nowrap; background: var(--surface-2); color: var(--text-light); border: 1px solid var(--border); }
.fact-status-import { border: 1px dashed var(--text-light); }
.fact-status-human { border: 1px solid var(--text-light); color: var(--text); }
.fact-status-none { border: 1px dotted var(--line-color); background: transparent; color: var(--text-faint); }
.fact-status .fs-check { font-size: 10px; line-height: 1; }
.fact-status .fs-dots { display: inline-flex; gap: 2px; }
.fact-status .fs-dots i { display: block; width: 6px; height: 6px; box-sizing: border-box; border-radius: 50%; border: 1px solid currentColor; background: transparent; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.fact-status .fs-dots i.on { background: currentColor; }
.fact-status--out { background: transparent; }
@media (max-width: 640px) { .fact-status { font-size: 10.5px; height: 18px; padding: 0 6px; } }
@media (min-width: 641px) and (max-width: 1024px) { .fact-status { margin-left: 5px; } }
@media print {
  .fact-status { background: transparent !important; color: var(--text) !important; border-color: var(--text-light) !important; }
  .fact-status-none { border-color: var(--text-faint) !important; color: var(--text-light) !important; }
}
`;

/** The pills and the key of the marks for an output outside the person page (the gift's cover page, spec 167 §4). */
export const OUTPUT_MARKS_CSS = FACT_STATUS_FILE_CSS + PP_MARKS_CSS;

/**
 * The whole <style> content of the saved file: the embedded font faces (as the
 * app supplies them; empty = the fallback fonts), the light tokens on :root
 * (no prefers-color-scheme: the file is always "paper"), the frame and the page,
 * the rules a file adds (`moreCss`: the family pages'), then the selection
 * indicator's rules last (src/ui/sel-css.ts; in the app they come from index.html).
 */
export function personPageFileCss(fontCss = '', moreCss = ''): string {
    // A font face never ends the <style> element early.
    const fonts = fontCss.replace(/<\//g, '<\\/');
    return `${fonts}\n:root { ${PERSON_PAGE_LIGHT_TOKENS} ${PERSON_PAGE_VIZ_LIGHT_TOKENS} ${FONT_STACKS} ${SEL_LIGHT_DECLS} color-scheme: light; }\n${FILE_FRAME_CSS}${FACT_STATUS_FILE_CSS}${PERSON_PAGE_CSS}${moreCss}${SEL_RULES_CSS}`;
}

/**
 * The saved file's script (inline, no libraries): the History / Children's
 * events switches, history excerpts closed on load (open without JS), the
 * :target light boxes made nicer (closing goes back where it was opened,
 * ‹ › replace the history entry, Esc and the arrow keys), "sources differ"
 * opening the researchers' section, and the folds open for printing. It
 * listens on the document and finds its page by `closest('article.pp')`, so
 * one file may hold many pages whose ids carry a prefix (spec 026 §0.3).
 */
export const PERSON_PAGE_SCRIPT = `(function(){var d=document;
var q=function(s,r){return Array.prototype.slice.call((r||d).querySelectorAll(s))};
var own=function(n){return '[id="'+n+'"],[id$="--'+n+'"]'};
var lb=/^#(?:[\\w.-]+--)?obr-/;
q('details.pp-quote[open]').forEach(function(e){e.open=false});
var opened=false;
d.addEventListener('click',function(e){var t=e.target;if(!t.closest)return;
var b=t.closest('[data-pp-switch]'),a=b&&b.closest('article.pp');if(a){var on=b.getAttribute('aria-checked')!=='true';b.setAttribute('aria-checked',on?'true':'false');a.classList.toggle(b.getAttribute('data-pp-switch')==='history'?'pp-no-history':'pp-no-kids',!on);return}
var f=t.closest('a.pp-differs'),fa=f&&f.closest('article.pp'),r=fa&&fa.querySelector(own('pp-research'));if(r)r.open=true;
var c=t.closest('a[data-pp-lb="close"]');if(c){if(opened){e.preventDefault();opened=false;history.back()}return}
var l=t.closest('a[href^="#"]');if(!l||!lb.test(l.getAttribute('href')))return;if(l.hasAttribute('data-pp-lb')){e.preventDefault();location.replace(l.getAttribute('href'));return}opened=true});
d.addEventListener('keydown',function(e){var h=location.hash,t=lb.test(h)?d.getElementById(decodeURIComponent(h.slice(1))):null;if(!t)return;var k=e.key==='Escape'?'close':e.key==='ArrowLeft'?'prev':e.key==='ArrowRight'?'next':'';var l=k?t.querySelector('[data-pp-lb="'+k+'"]'):null;if(l){e.preventDefault();l.click()}});
var was=[],folds=[];
window.addEventListener('beforeprint',function(){folds=q(own('pp-sources-fold')+','+own('pp-ancestors-fold')+',details.pp-gal-more,details.pp-sibs,details.pp-grand');was=folds.map(function(f){var o=f.open;f.open=true;return o})});
window.addEventListener('afterprint',function(){folds.forEach(function(f,i){f.open=!!was[i]});folds=[]});
})();`;

/**
 * The saved file's script for the couples' chapters (spec 027 §6.1): a link
 * to a chapter opens its fold before the jump; "Collapse ▴" at an opened
 * chapter's end closes it (the focus back on "Read all ▾"); printing opens every fold
 * (and closes them again afterwards).
 */
export const PERSON_PAGE_STORY_SCRIPT = `(function(){var d=document;
var q=function(s){return Array.prototype.slice.call(d.querySelectorAll(s))};
d.addEventListener('click',function(e){var t=e.target;if(!t.closest)return;
var l=t.closest('a[data-pp-story]');if(l){var c=d.getElementById(l.getAttribute('data-pp-story'));var f=c&&c.querySelector('details.pp-ch-fold');if(f)f.open=true;return}
var b=t.closest('[data-pp-fold-close]');if(!b)return;var s=b.closest('.pp-couple-story');var g=s&&s.querySelector('details.pp-ch-fold');if(!g)return;g.open=false;var m=g.querySelector('summary');if(m)m.focus()});
var shut=[];
window.addEventListener('beforeprint',function(){shut=q('details.pp-ch-fold:not([open])');shut.forEach(function(f){f.open=true})});
window.addEventListener('afterprint',function(){shut.forEach(function(f){f.open=false});shut=[]});
})();`;

/**
 * The app's window only (spec 116 §5): an image of the page still on its
 * way, or that did not come. A saved page and print never carry a state
 * (they wait for the images), so this is never part of a file's CSS; the
 * veil itself is the app's ([data-img-state], index.html).
 */
export const PERSON_PAGE_WAIT_CSS = `
/* The person's check (spec 184 §4): "[dot] Person check · {state}  Report ›  Check again…", the app's window only.
   A phone: the actions under the text, 44px to touch. */
.pp-health { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: 4px 0 0; font-size: 13.5px; }
.pp-health-text { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 4px; min-width: 0; }
.pp-health-text .kst-dot { align-self: center; margin-right: 2px; }
.pp-health-t { font-weight: 600; }
.pp-health-last { color: var(--text-light); }
.pp-health-acts { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
.pp-health .pp-act { margin-top: 0; }
@media (pointer: coarse) {
    .pp-health-acts { flex-basis: 100%; gap: 0 16px; }
    .pp-health-acts .pp-act { display: inline-flex; align-items: center; min-height: 44px; }
}
/* The order of the marriages (spec 152 §2, §4): the Family section's link and the quiet note of a clash, the window only. */
.pp-sec-head .pp-act[data-pp-action="marriage-order"] { margin-top: 0; }
.pp .mo-ppnote { display: flex; align-items: baseline; gap: 7px; margin: 6px 0 0; font-size: 13.5px; line-height: 1.45; color: var(--text-light); }
.pp .pp-sec-head + .mo-ppnote { margin-top: -6px; }
.pp .mo-ppnote .mo-dot { flex: none; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--warning); transform: translateY(-1px); }
@media (pointer: coarse) { .pp-sec-head .pp-act[data-pp-action="marriage-order"] { min-height: 44px; } }
.pp-portrait--wait { display: flex; align-items: center; justify-content: center; cursor: default; }
.pp-portrait--wait .pp-initials-text { font-family: var(--font-serif); font-size: 30px; line-height: 1; color: var(--text-light); }
.pp-portrait-col { flex: 0 0 auto; display: flex; flex-direction: column; gap: 2px; width: 128px; }
.pp-portrait-col .pp-img-msg { margin-top: 4px; }
/* A person without a portrait who has photos to cut one from (spec 107 §2): the initials and the link open the picker. */
.pp-portrait-col--pick { align-items: center; gap: 6px; width: auto; max-width: 128px; }
button.pp-initials--pick { border: 0; padding: 0; margin: 0; cursor: pointer; }
button.pp-initials--pick:focus-visible { outline: 2px solid var(--primary); outline-offset: 3px; }
.pp-portrait-col .pp-portrait-link { font-size: 13px; line-height: 1.35; padding: 0; text-align: center; overflow-wrap: anywhere; }
@media (pointer: coarse) { .pp-portrait-col .pp-portrait-link { min-height: 44px; } }
.pp-img-wait { display: flex; align-items: center; justify-content: center; cursor: default; }
.pp-fig > .pp-fig-img.pp-img-wait { grid-area: 1 / 1; box-sizing: border-box; }
@container (max-width: 640px) {
  .pp-portrait-col { width: auto; max-width: 100%; }
  .pp-portrait--wait .pp-initials-text { font-size: 23px; }
}
/* Printed after "Continue without": what did not come is left out, as in a file (§8). */
@media print {
  .pp-fig:has(> .pp-img-wait), .pp-gal-item:has(.pp-img-wait), .sp-clipbox:has(.sp-img-wait),
  .sp-portrait.sp-img-wait, .pp-img-msg, .pp-portrait-link { display: none !important; }
  button.pp-initials--pick { cursor: default; }
}
`;
