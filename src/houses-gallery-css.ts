/**
 * The house gallery's content CSS (spec 145 T29 §1, §4, §8): the app's page (with the house page's CSS,
 * ensureHousePageCss), the family pages' page and the saved file. Tokens and `--r-*` only; the app's own rules (the
 * Houses window's button, the page window, print, the viewer's panel) are in index.html.
 */
export const HOUSES_GALLERY_CSS = `
.hg-hero { display: flex; flex-direction: column; gap: 6px; padding-bottom: 4px; }
.hg-hero .pp-name { margin: 0; }
.hg-lede { margin: 0; font-size: 14px; color: var(--text-light); }
.hg-town .pp-sec-head h2 .hg-town-n { font-family: var(--font-sans); font-size: 14px; font-weight: 400; color: var(--text-light); }
.pp-gal.pp-gal--houses { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 18px 14px; }
.pp-gal--houses .pp-gal-item { position: relative; gap: 7px; padding: 0 0 6px; border-radius: var(--r-lg) var(--r-lg) 0 0; }
.pp-gal--houses .pp-gal-thumb { aspect-ratio: 1 / 1; border-radius: var(--r-lg); }
.pp-gal--houses .pp-gal-cap { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
.pp-gal--houses .pp-gal-cap b { font-weight: 600; font-variant-numeric: tabular-nums; }
.pp-gal--houses .pp-gal-cap .hg-hn { font-family: var(--font-serif); color: var(--text-light); }
.pp-gal--houses .pp-gal-sub { margin-top: 3px; }
.hg .house-tag { display: inline-flex; align-items: center; max-width: 100%; padding: 0 6px; border: 1px solid var(--border); white-space: nowrap;
  border-radius: var(--r-tag); background: var(--surface-2); font-size: 11.5px; line-height: 18px; color: var(--text-light); }
.pp-gal--houses .pp-gal-item.is-selected { margin: -6px -6px 0; padding: 6px 6px 8px; background: var(--sel-fill); box-shadow: inset 0 -2px 0 var(--sel-line); }
.pp-gal--houses .pp-gal-thumb:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.hg-missing { margin: 14px 0 0; font-size: 13.5px; line-height: 1.5; color: var(--text-light); }
.hg-missing .pp-act { margin-top: 0; font-size: 13.5px; }
.hg-rest { margin-top: 4px; padding-top: 18px; border-top: 1px solid var(--divider); }
.hg-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 8px 0 24px; font-size: 14px; color: var(--text-light); }
.hg-empty p { margin: 0; }
@container (max-width: 900px) { .pp-gal.pp-gal--houses { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px 12px; } }
@container (max-width: 560px) { .pp-gal.pp-gal--houses { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 12px; } }
@media (pointer: coarse) { .hg-missing .pp-act { min-height: 44px; } }
.hp-portrait-col .hp-gal-link, .pp-portrait-col .hp-gal-link { display: inline-block; margin-top: 2px; }
.hg-ixline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: 0 0 16px; font-size: 13.5px; color: var(--text-light); }
.hg-ixline .pp-act { margin-top: 0; padding: 0; font-size: 14px; }
.sp-page--housesGallery .pp-gal-cap .pp-link { font-weight: 600; text-decoration: none; color: var(--primary); }
.hg-lb .pp-lb-img { width: 100%; max-width: 512px; align-self: center; object-fit: contain; }
.hg-lb .pp-lb-foot { flex-wrap: wrap; }
.hg-lb .pp-lb-cap { flex: 1 1 260px; }
.pp-lb .pp-lb-navs .hg-lb-page { font-weight: 600; }
@media print {
  .hg .pp-gal.pp-gal--houses { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14pt 10pt; }
  .hg-town .pp-sec-head { break-after: avoid; }
  .pp-gal--houses .pp-gal-item { break-inside: avoid; }
  .pp-gal--houses .pp-gal-thumb { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .hg-walk-w { display: none; }
}
`;
