/**
 * The house page's own rules (spec 030 §3), on top of the person page's
 * (PERSON_PAGE_CSS: .pp, .pp-sec, .pp-facts, .pp-sum, .pp-link, .pp-foot).
 * In the app they are injected beside the person page's; in the saved file
 * they follow them, with the few app tokens the file's :root lacks.
 */

/** The light values of the app tokens the house page adds (the file's :root). */
export const HOUSE_PAGE_FILE_TOKENS = ':root { --research: #3d4a7a; --research-soft: #e9ebf3; --research-line: #c9cfe3; '
    + '--read-amber-line: #e8d7ae; --line-color: #b8ae99; }\n';

export const HOUSE_PAGE_CSS = `
.hp .hp-aka { margin: 2px 0 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 15px; color: var(--text-light); }
.hp .hp-name { font-family: var(--font-serif); font-size: 18px; color: var(--text); overflow-wrap: anywhere; }
.hp .hp-name-edit { padding: 0; border: 0; background: none; color: var(--primary); font: inherit; font-size: 13.5px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.hp .hp-name-input { font: inherit; font-family: var(--font-serif); font-size: 18px; padding: 2px 6px; min-width: 0; width: min(100%, 320px); border: 1px solid var(--border); border-radius: var(--r-sm, 4px); background: var(--surface); color: var(--text); }
.hp .hp-state { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
.hp .hp-out { margin: 10px 0 0; font-size: 13px; color: var(--text-light); }
.hp .hp-sec-note { font-size: 12.5px; color: var(--text-faint); font-weight: 400; }
.hp .hp-h3 { margin: 18px 0 8px; font-family: var(--font-sans); font-size: 13.5px; font-weight: 600; color: var(--text-light); }
.hp .hp-h3-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; margin: 18px 0 8px; }
.hp .hp-h3-row .hp-h3 { margin: 0; }
/* The link to the Materials window beside the heading of materials (spec 145 T9 §8, the app only). */
.hp .hp-h3-row .pp-act { margin-top: 0; }
@media (pointer: coarse) { .hp .hp-h3-row .pp-act { min-height: 44px; } }
.hp .hp-note { margin: 18px 0 0; font-size: 14px; color: var(--text-light); }
/* The house's portrait (spec 145 T14 §1): the person page's column (also where the person page's window rules are not
   loaded, and in the file), its line of the source under it; the column as wide as that line needs (at most 200 px). */
.hp .pp-portrait-col { flex: 0 0 auto; display: flex; flex-direction: column; gap: 2px; width: 128px; }
.hp .pp-portrait-col--pick { align-items: center; gap: 6px; width: auto; max-width: 128px; }
.hp .pp-portrait-col .pp-portrait-link { font-size: 13px; line-height: 1.35; padding: 0; text-align: center; overflow-wrap: anywhere; }
.hp .hp-portrait-by { margin: 4px 0 0; font-size: 12px; line-height: 1.35; color: var(--text-faint); overflow-wrap: normal; }
.hp .hp-portrait-by a { color: inherit; }
.hp .pp-hero--photo > .pp-portrait-col { width: auto; max-width: 200px; }
.hp .pp-hero--photo > .pp-portrait-col--pick { max-width: 128px; }
/* A wide page (the person page's 960 px column, its text 660 px): the header with the portrait takes the column, its
   text keeps the reading width beside the portrait, so the house's name breaks between words, not inside one. */
@media screen and (min-width: 1280px) {
  .pp.hp > header.hp-hero.pp-hero--photo { max-width: none; }
  .pp.hp > header.hp-hero.pp-hero--photo > .pp-hero-main { max-width: 660px; }
}
/* State 2: a muted square with the little house (the list's mark, 44 px). */
.hp .hp-portrait-sym { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; color: var(--text-ghost); }
.hp button.hp-portrait-add { cursor: pointer; }
.hp button.hp-portrait-add:focus-visible { outline: 2px solid var(--primary); outline-offset: 3px; }
/* The file's light box of the portrait (state 5): the picture whole in the box. */
.hp .hp-lb .pp-lb-img { display: block; width: calc(100% - 24px); object-fit: contain; }
.hp .hp-lb .pp-lb-cap a { display: inline; min-height: 0; padding: 0; color: inherit; text-decoration: underline; }
/* The research's stored picture of the house in The building (§6). */
.hp .hp-look-take { margin-top: 10px; }
/* Looking up the portrait (spec 145 T15): its task and "Portrait not found". */
.hp .hp-look-find { margin-top: 10px; }
.hp .hp-look-nf { margin: 10px 0 12px; }
.hp .hp-look-nf > .hp-note { margin: 0 0 4px; }
/* Street view (spec 145 T28 §2, §3, §6): the row of links, the steps and Paste snapshot… under the header's
   facts; the second picture "View from above" under the portrait (§1). Tokens and radii of the app only. */
.hp .hps { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; font-size: 13.5px; }
.hp .hps-links { margin: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; overflow-wrap: anywhere; }
.hp .hps-l { color: var(--text-light); margin-right: 2px; }
.hp .hps-links a { color: var(--primary); text-decoration: underline; text-underline-offset: 2px; }
.hp .hps-sep { color: var(--text-light); }
.hp .hps-steps { margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.6; color: var(--text-light); max-width: 52ch; }
.hp .hps-steps .kbd { color: var(--text); font-size: 11.5px; white-space: nowrap; }
.hp .hps-how > summary { display: inline; cursor: pointer; list-style: none; color: var(--primary); font-size: 13px; text-decoration: underline; text-underline-offset: 2px; }
.hp .hps-how > summary::-webkit-details-marker { display: none; }
.hp .hps-how[open] > summary { display: inline-block; margin-bottom: 4px; }
.hp .hps-acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.hp .hps-none { margin: 10px 0 0; font-size: 13px; color: var(--text-light); }
.hp .hps-none a { color: var(--primary); text-underline-offset: 2px; }
.hp .hps-top { display: flex; align-items: center; gap: 8px; margin-top: 10px; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: zoom-in; }
.hp figure.hps-top { margin: 10px 0 0; cursor: default; }
.hp .hps-top-img { flex: none; width: 48px; height: 48px; object-fit: cover; border: 1px solid var(--border); border-radius: var(--r-sm); }
.hp .hps-top-t { display: flex; flex-direction: column; min-width: 0; }
.hp .hps-top-h { font-size: 12.5px; font-weight: 600; color: var(--text-light); }
.hp .hps-top-by { font-size: 12px; line-height: 1.35; color: var(--text-faint); }
.hp .hps-top:focus-visible, .hp .hps-how > summary:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: var(--r-sm); }
@media (hover: hover) {
    .hp .hps-links a:hover, .hp .hps-how > summary:hover, .hp .hps-none a:hover { color: var(--text); }
}
@media (pointer: coarse) {
    .hp .hps-links a { padding-block: 10px; margin-block: -10px; }
    .hp .hps-how > summary { padding-block: 8px; }
    .hp .hps-top { min-height: 44px; }
}
@media print { .hp .hps, .hp .hps-none { display: none !important; } }

/* origin tags: research, own research, conjecture, married in */
.hp .hp-otag { display: inline-block; padding: 0 6px; border: 1px solid var(--border); border-radius: var(--r-tag, 3px); font-size: 11px; line-height: 17px; white-space: nowrap; color: var(--text-light); }
.hp .hp-otag--res { border-color: var(--research-line); background: var(--research-soft); color: var(--research); }
.hp .hp-otag--own { border-color: var(--read-amber-line); background: var(--hist-bg); color: var(--hist-local-text); }
.hp .hp-otag--guess { border-style: dashed; background: transparent; font-style: italic; }
.hp .hp-otag--mar { background: transparent; }

/* numbers over time */
.hp .hp-nums { display: grid; grid-template-columns: 110px minmax(90px, max-content) minmax(0, 1fr); column-gap: 12px; }
.hp .hp-num { grid-column: 1 / -1; display: grid; grid-template-columns: 110px minmax(90px, max-content) minmax(0, 1fr); grid-template-columns: subgrid; gap: 4px 12px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--divider); }
.hp .hp-num:first-child { border-top: 0; }
.hp .hp-num--prop { padding: 8px 10px; border-radius: var(--r-md, 6px); background: var(--surface-2); border-top-color: transparent; }
.hp .hp-num-y { font-variant-numeric: tabular-nums; color: var(--text-light); font-size: 14px; }
/* A label longer than 220 px ("Hauptstraßenverlängerungsweg 12", its number kept to the street by a no-break space) breaks inside its column, never runs over what follows. */
.hp .hp-num-n { font-family: var(--font-serif); font-size: 16px; max-width: 220px; min-width: 0; overflow-wrap: anywhere; hyphens: auto; }
.hp .hp-num-w { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 13.5px; color: var(--text-light); min-width: 0; overflow-wrap: anywhere; }
.hp .hp-num-acts { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.hp .hp-mini { padding: 3px 10px; border: 1px solid var(--border); border-radius: var(--r-md, 6px); background: var(--surface); color: var(--text); font: inherit; font-size: 13px; cursor: pointer; }
.hp .hp-mini--primary { border-color: var(--primary); background: var(--primary); color: var(--on-primary); }
.hp .hp-src { color: var(--text-light); font-size: 12.5px; overflow-wrap: anywhere; }
.hp a.hp-src { color: var(--primary); }

/* timeline */
.hp .hp-tl { position: relative; display: flex; flex-direction: column; }
.hp .hp-tl::before { content: ''; position: absolute; left: 61px; top: 8px; bottom: 8px; width: 1.5px; background: var(--line-color); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.hp .hp-tl-r { position: relative; display: grid; grid-template-columns: 48px 28px minmax(0, 1fr); align-items: start; padding: 5px 0; }
.hp .hp-tl-y { font-variant-numeric: tabular-nums; color: var(--text-light); font-size: 14px; text-align: right; }
.hp .hp-tl-d { justify-self: center; width: 9px; height: 9px; margin-top: 6px; border: 1.5px solid var(--line-color); border-radius: 50%; background: var(--surface-modal); position: relative; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.hp .hp-tl-r--tree .hp-tl-d { background: var(--text-light); border-color: var(--text-light); }
.hp .hp-tl-r--res .hp-tl-d { border-color: var(--research); }
.hp .hp-tl-r--own .hp-tl-d { border-color: var(--hist-local); }
.hp .hp-tl-t { display: flex; flex-direction: column; gap: 2px; min-width: 0; overflow-wrap: anywhere; font-size: 15px; }
.hp .hp-tl-m { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 12.5px; color: var(--text-faint); }
.hp .hp-tl-r--hidden .hp-tl-t > span:first-child { color: var(--text-light); }
.hp .hp-hid { font-style: italic; }
.hp .hp-reveal { padding: 0; border: 0; background: none; color: var(--primary); font: inherit; font-size: 12.5px; text-decoration: underline; cursor: pointer; }

/* holders and residents */
.hp .hp-table { width: 100%; border-collapse: collapse; font-size: 14.5px; }
.hp .hp-table th { text-align: left; font-size: 12px; font-weight: 600; color: var(--text-light); padding: 4px 10px 6px 0; border-bottom: 1px solid var(--border); }
/* Only the first column (name, description) breaks anywhere and takes the rest; When and Role / How keep their words
   whole and take their content's width (1127: "nájem|ník" no more). */
.hp .hp-table td { padding: 7px 10px 7px 0; border-bottom: 1px solid var(--divider); vertical-align: top; }
.hp .hp-table td:first-child { overflow-wrap: anywhere; }
.hp .hp-table td.hp-y { font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--text-light); width: 1%; }
.hp .hp-table td.hp-role { white-space: nowrap; width: 1%; }
.hp .hp-table td.hp-unk { font-style: italic; color: var(--text-faint); }
.hp .hp-ext-rl { color: var(--text-faint); font-size: 12.5px; }
.hp .hp-ext--out { font-style: italic; }
/* a row off the tree that may be family (spec 145 T34 §2): its name opens its detail under the row, one at a time */
.hp .hp-ext-btn { display: inline; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: inherit; cursor: pointer; overflow-wrap: anywhere; }
.hp .hp-ext-btn:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: var(--r-sm); }
.hp .hp-ext-rl--fam { color: var(--research); }
.hp .hp-ext-chev { display: inline-block; margin-left: 1px; }
.hp .hp-ext-btn[aria-expanded="true"] ~ .hp-ext-rl .hp-ext-chev, .hp .hp-ext-btn[aria-expanded="true"] .hp-ext-chev { transform: rotate(90deg); }
@media (hover: hover) { .hp .hp-ext-btn:hover .hp-ext-nm, .hp .hp-lk .hp-ext-btn:hover .hp-ext-rl { text-decoration: underline dotted; text-underline-offset: 3px; } }
@media (pointer: coarse) { .hp .hp-ext-btn { padding-block: 10px; margin-block: -10px; } }
.hp .hp-table tr.is-open > td { background: var(--sel-fill); border-bottom-color: transparent; }
.hp .hp-table tr.is-open > td:first-child { box-shadow: -10px 0 0 var(--sel-fill); }
.hp .hp-table tr.is-open > td:last-child { box-shadow: 10px 0 0 var(--sel-fill); }
.hp .hp-table tr.hp-dt > td { padding: 0; }
.hp .hp-dt-box { padding: 2px 0 14px; background: var(--sel-fill); box-shadow: inset 0 -2px 0 var(--sel-line), -10px -2px 0 var(--sel-fill), 10px -2px 0 var(--sel-fill), -10px 0 0 var(--sel-line), 10px 0 0 var(--sel-line); font-size: 13.5px; }
.hp .hp-dt-box .pp-facts { margin: 0; gap: 4px 14px; font-size: 13.5px; }
.hp .hp-dt-m { display: block; font-size: 12.5px; color: var(--text-faint); }
.hp .hp-dt-m .pp-link { color: var(--text-light); }
.hp .hp-dt-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 10px; }
.hp .hp-dt-acts .pp-act { margin-top: 0; }
.hp .hp-dt-note { margin: 8px 0 0; font-size: 12.5px; color: var(--text-faint); }
.hp .hp-mini .research-ai-badge { margin-left: 6px; }
@media (max-width: 640px) {
    .hp .hp-table tr.is-open { background: var(--sel-fill); box-shadow: -10px 0 0 var(--sel-fill), 10px 0 0 var(--sel-fill); border-bottom-color: transparent; }
    .hp .hp-table tr.is-open > td, .hp .hp-table tr.is-open > td:first-child, .hp .hp-table tr.is-open > td:last-child { background: none; box-shadow: none; }
    .hp .hp-table tr.hp-dt { padding: 0; border-bottom: 0; }
    .hp .hp-dt-box .pp-facts { grid-template-columns: minmax(0, 1fr); gap: 0; }
    .hp .hp-dt-box .pp-facts dd + dt { margin-top: 6px; }
}
@media print { .hp .hp-dt, .hp .hp-lk, .hp .hp-ext-chev { display: none !important; } }
/* the years the house's research went through, under Holders (spec 145 T35 §6) */
.hp .hp-win { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; margin: 8px 0 0; font-size: 13px; color: var(--text-light); }
.hp .hp-win-acts { display: inline-flex; flex-wrap: wrap; gap: 2px 14px; }
.hp .hp-win .hmap-act .research-ai-badge { margin-left: 5px; text-decoration: none; display: inline-block; }
@media (pointer: coarse) { .hp .hp-win .hmap-act { min-height: 44px; } }
@media print { .hp .hp-win { display: none !important; } }
/* a row's sources by their numbers, each a link to the source in the list (spec 145 T33) */
.hp .hp-cites { white-space: nowrap; }
.hp a.hp-cite { position: relative; margin-left: 2px; font-family: var(--font-sans); font-size: 11px; font-weight: 600; line-height: 0; vertical-align: super; color: var(--accent-text); text-decoration: none; font-variant-numeric: tabular-nums; }
.hp a.hp-cite + a.hp-cite { margin-left: 5px; }
.hp a.hp-cite:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; border-radius: var(--r-sm); }
@media (hover: hover) { .hp a.hp-cite:hover { color: var(--text); text-decoration: underline; text-underline-offset: 2px; } }
@media (pointer: coarse) {
    .hp a.hp-cite { font-size: 12px; }
    .hp a.hp-cite + a.hp-cite { margin-left: 14px; }
    .hp a.hp-cite::before { content: ""; position: absolute; inset: -16px -8px; }
}
.hp .hp-sr { scroll-margin-top: 16px; }
.hp .hp-sr-n { margin-right: 6px; font-family: var(--font-sans); font-size: 12.5px; font-weight: 600; color: var(--accent-text); font-variant-numeric: tabular-nums; }
.hp .hp-sr:target, .hp .hp-sr.is-flash { animation: hp-sr-flash 1.6s ease-out; }
@keyframes hp-sr-flash { 0%, 60% { background: var(--hover-bg); border-color: var(--text-light); } 100% { background: transparent; border-color: var(--border); } }
@media (prefers-reduced-motion: reduce) { .hp .hp-sr:target, .hp .hp-sr.is-flash { animation: none; border-color: var(--text-light); } }
.hp .hp-sr-back { align-self: flex-start; margin-top: 4px; padding: 0; border: 0; background: none; color: var(--primary); font: inherit; font-size: 12.5px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
@media (pointer: coarse) { .hp .hp-sr-back { min-height: 44px; } }

/* the building */
.hp .hp-look { margin: 0 0 12px; font-size: 15px; }
.hp .hp-fig { margin: 0 0 12px; }
.hp .hp-img { display: block; max-width: 100%; height: 190px; object-fit: cover; border-radius: var(--r-md, 6px); border: 1px solid var(--border); }
.hp .hp-fig figcaption { margin-top: 4px; font-size: 12px; color: var(--text-faint); overflow-wrap: anywhere; }
.hp .hp-look-more, .hp .hp-look-unk { margin: 0 0 12px; }
.hp .hp-look-hand { margin-bottom: 4px; }
.hp .hp-figs--img { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.hp .hp-figs--img .hp-fig { margin: 0; min-width: 0; }
.hp .hp-figs--img .hp-img { width: 100%; height: 150px; }
/* The saved file's pictures from the web (spec 145 T8): no fixed height and no border, so a picture that cannot load
   takes no room (empty alt: no broken mark) and its caption stays; a loaded one keeps its proportions up to a height. */
.hp .hp-img.hp-img--web { height: auto; max-height: 240px; width: auto; border: 0; }
.hp .hp-figs--img .hp-img.hp-img--web { width: 100%; height: auto; max-height: 200px; }
.hp .hp-fig-what { display: block; font-size: 13px; color: var(--text-light); }
.hp .hp-fig-by { display: block; }
.hp .hp-fn { min-width: 0; overflow-wrap: anywhere; }
.hp .hp-fn--this .hp-fn { font-weight: 600; }
/* The rest of the town's field names: one wrapped line, smaller and muted (1211). */
.hp .hp-fns-town { margin: 0 0 12px; font-size: 13px; line-height: 1.6; color: var(--text-faint); overflow-wrap: anywhere; }

/* what is not known, what was searched */
.hp .hp-ql { display: flex; flex-direction: column; }
.hp .hp-ql-i { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 8px 0; border-top: 1px solid var(--divider); overflow-wrap: anywhere; }
.hp .hp-ql-i:first-child { border-top: 0; }
.hp .hp-qt { font-family: var(--font-serif); font-size: 16px; flex: 1 1 260px; min-width: 0; }
.hp .hp-ql-r { flex: 0 0 auto; }
/* A contradiction (spec 208 K2): its actions, its live reading and the readings done under its text. */
.hp .hp-contra-acts { display: inline-flex; flex-wrap: wrap; gap: 6px; max-width: 100%; }
.hp .hp-reread-live { color: var(--text-light); }
.hp .hp-reread-live .hs-pulse { display: inline-block; margin-right: 6px; vertical-align: 1px; }
.hp .hp-reread-live:not([data-state="running"]) .hs-pulse { display: none; }
.hp .hp-reread-reads { flex: 1 1 100%; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.hp .hp-reread-read { display: flex; flex-direction: column; font-size: 14px; }
.hp .hp-reread-h { font-size: 12.5px; color: var(--text-faint); }
/* What of the house's look is not known (1214): the section's note, not a question's serif heading. */
.hp .hp-look-unk-t { flex: 1 1 260px; min-width: 0; font-size: 14px; color: var(--text-light); }
.hp .hp-ql-s { flex: 1 1 100%; font-size: 12.5px; color: var(--text-faint); }

/* the sources not gone through yet (spec 210) */
.hp .hpp-t { flex: 1 1 260px; min-width: 0; font-size: 14px; line-height: 1.45; }
.hp .hp-unpassed .hp-reveal { margin-top: 4px; }
.hp .hp-unpassed .hp-note { margin-top: 12px; }

/* sources and materials */
.hp .hp-srcs { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; }
.hp .hp-sr { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r-md, 6px); min-width: 0; overflow-wrap: anywhere; font-size: 14px; }
.hp .hp-sr-s, .hp .hp-sr-ref { font-size: 12.5px; color: var(--text-light); }
.hp .hp-sr-ref a { color: var(--primary); }
.hp .hp-mats { display: flex; flex-direction: column; }
.hp .hp-mat { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--divider); }
.hp .hp-mat:first-child { border-top: 0; }
.hp .hp-mat-t { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; font-size: 14.5px; }
.hp .hp-mat-s, .hp .hp-mat-k { font-size: 12.5px; color: var(--text-faint); }
.hp .hp-mat--img { grid-template-columns: 48px minmax(0, 1fr) auto; align-items: center; }
.hp .hp-mat-img { width: 48px; height: 48px; object-fit: cover; border-radius: 4px; background: var(--surface-2, var(--divider)); }
.hp .hp-acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }

/* The house's story (spec 145 T4): a draft's tag in the heading, a new version's notice above the approved text. */
.hp .hp-story-tag { display: inline-block; font-family: var(--font-sans); font-weight: 600; padding: 1px 6px; border-radius: var(--r-tag, 3px); background: var(--surface-2); color: var(--text-light); font-size: 11.5px; line-height: 16px; white-space: normal; overflow-wrap: anywhere; }
.hp .hp-story-title { font-size: clamp(19px, 3.2cqi, 23px); line-height: 1.3; margin: 0 0 10px; overflow-wrap: anywhere; hyphens: auto; }
.hp .hp-story-prose { max-width: 68ch; }
.hp .hp-story-prose p:last-child { margin-bottom: 0; }
.hp .hp-story-src { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 10px; font-size: 13px; }
.hp .hp-story-nv { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 0 0 14px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r-md, 6px); background: var(--surface-2); font-size: 14px; }
.hp .hp-story-nv > span { flex: 1 1 240px; min-width: 0; overflow-wrap: anywhere; }
.hp .hp-story-task { margin-top: 12px; }
.hp .hp-story-task:first-child { margin-top: 0; }

/* The map (§4): the frame the window draws tiles into, the point, the line under it. */
.hp .hmap-wrap { display: flex; flex-direction: column; gap: 10px; }
.hp .hmap-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.hp .hmap-layers { background: var(--surface); max-width: 100%; overflow-x: auto; }
.hp .hmap-layer { min-height: 30px; padding: 0 11px; border: 0; background: none; color: var(--text-light); font: inherit; font-size: 12.5px; white-space: nowrap; cursor: pointer; }
.hp .hmap-layer[aria-checked="true"] { color: var(--sel-fg, var(--text)); font-weight: 600; }
.hp .hmap-note { margin: 0; font-size: 13px; color: var(--text-light); }
.hp .hmap { position: relative; height: 280px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); overflow: hidden; background: var(--map-land, var(--surface-2)); user-select: none; -webkit-user-select: none; }
.hp .hmap-tiles { position: absolute; inset: 0; overflow: hidden; }
.hp .hmap-tiles img { position: absolute; width: 256px; height: 256px; max-width: none; -webkit-user-drag: none; pointer-events: none; }
.hp .hmap-tiles .hmap-img { left: 0; top: 0; width: 100%; height: 100%; object-fit: cover; }
.hp .hpt { position: absolute; z-index: 2; display: flex; align-items: center; justify-content: center; min-width: 24px; height: 24px; padding: 0 6px; box-sizing: border-box; transform: translate(-50%, -50%); border-radius: var(--r-pill, 999px); background: var(--surface); border: 1.5px solid var(--primary); color: var(--primary-dark, var(--primary)); font-size: 11.5px; font-weight: 600; box-shadow: var(--shadow-sm); white-space: nowrap; }
.hp .hpt.main { background: var(--primary); color: var(--on-primary, #fff); border: 2px solid #fff; min-width: 26px; height: 26px; font-size: 12px; }
.hp .hpt.town { background: var(--primary); border: 2px solid #fff; min-width: 18px; width: 18px; height: 18px; padding: 0; }
.hp .hpt.drag { outline: 2px dashed var(--text); outline-offset: 3px; cursor: grab; touch-action: none; }
.hp .hpt.drag.dragging { cursor: grabbing; }
.hp .hmap-notice { position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 16px; text-align: center; background: var(--surface-2); color: var(--text-light); font-size: 13px; }
.hp .hmap-notice p { margin: 0; max-width: 46ch; }
.hp .hmap-zoom { position: absolute; z-index: 3; right: 8px; top: 8px; display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: var(--r-md, 6px); background: var(--surface); overflow: hidden; }
.hp .hmap-zoom button { width: 30px; height: 30px; padding: 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 16px; line-height: 1; cursor: pointer; }
.hp .hmap-zoom button + button { border-top: 1px solid var(--divider); }
.hp .hmap-zoom button:disabled { color: var(--text-faint, var(--text-light)); cursor: default; }
.hp .hmap-attr { position: absolute; z-index: 3; right: 0; bottom: 0; max-width: 100%; padding: 1px 6px; box-sizing: border-box; font-size: 10.5px; color: var(--text-light); background: var(--map-label-bg, var(--surface)); border-top-left-radius: var(--r-sm, 4px); overflow-wrap: anywhere; }
.hp .hmap-attr a { color: inherit; }
.hp .hmap-u { display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
.hp .hmap-pos { color: var(--text-light); display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; }
.hp .hmap-acts { display: inline-flex; flex-wrap: wrap; gap: 4px 14px; }
.hp .hmap-act { padding: 0; border: 0; background: none; color: var(--primary); font: inherit; font-size: 13px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.hp .hmap-man { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.hp .hmap-mu { color: var(--text-light); }
.hp .hmap-else { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.hp .hmap-else .hmap-mu { margin-right: 2px; }
.hp .hmap-else-sep { color: var(--text-light); }
.hp .hmap-else-note { color: var(--text-light); font-size: 12px; font-style: italic; }
.hp .hmap-man a, .hp .hmap-coords a, .hp .hmap-else a { color: var(--primary); text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
/* The cuts of the map in a file (spec 145 T3): pictures made for the output, today's map first, a historical layer beside it. */
.hp .hmap-shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 12px; margin-bottom: 10px; }
.hp .hmap-shot { margin: 0; min-width: 0; break-inside: avoid; page-break-inside: avoid; }
.hp .hmap-shot-img { display: block; width: 100%; max-width: 100%; height: auto; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); background: var(--surface-2); }
.hp .hmap-shot figcaption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 10px; margin-top: 4px; font-size: 11.5px; color: var(--text-light); }
.hp .hmap-shot-l { font-weight: 600; }
.hp .hmap-shot-attr { overflow-wrap: anywhere; min-width: 0; }
.hp .hmap-shot-attr a { color: inherit; }
/* The file's layer switch (spec 145 T10): radios and CSS only; without :has (and in print) every picture shows. */
.hp .hmap-sw-bar { display: none; }
.hp .hmap-sw-opt { position: relative; display: inline-flex; align-items: center; border-radius: var(--r-sm, 4px); }
.hp .hmap-sw-in { position: absolute; width: 1px; height: 1px; margin: 0; opacity: 0; pointer-events: none; }
.hp .hmap-sw-opt:has(.hmap-sw-in:checked) { background: var(--surface-2); color: var(--text); font-weight: 600; }
.hp .hmap-sw-opt:has(.hmap-sw-in:focus-visible) { outline: 2px solid var(--primary); outline-offset: 1px; }
@supports selector(:has(*)) {
    .hp .hmap-sw { grid-template-columns: minmax(0, 1fr); }
    .hp .hmap-sw-bar { display: inline-flex; justify-self: start; gap: 2px; padding: 2px; border: 1px solid var(--border); border-radius: var(--r-md, 6px); }
    .hp .hmap-sw .hmap-shot { display: none; }
    .hp .hmap-sw:has(.hmap-sw-in[data-i="0"]:checked) .hmap-shot[data-i="0"], .hp .hmap-sw:has(.hmap-sw-in[data-i="1"]:checked) .hmap-shot[data-i="1"], .hp .hmap-sw:has(.hmap-sw-in[data-i="2"]:checked) .hmap-shot[data-i="2"], .hp .hmap-sw:has(.hmap-sw-in[data-i="3"]:checked) .hmap-shot[data-i="3"], .hp .hmap-sw:has(.hmap-sw-in[data-i="4"]:checked) .hmap-shot[data-i="4"], .hp .hmap-sw:has(.hmap-sw-in[data-i="5"]:checked) .hmap-shot[data-i="5"], .hp .hmap-sw:has(.hmap-sw-in[data-i="6"]:checked) .hmap-shot[data-i="6"], .hp .hmap-sw:has(.hmap-sw-in[data-i="7"]:checked) .hmap-shot[data-i="7"] { display: block; }
}
/* The app: what outputs do with the location, with Hide / Show location in outputs (spec 145 T3). */
.hp .hmap-out { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; margin: 0; font-size: 13px; color: var(--text-light); }
.hp .hmap-out-t { min-width: 0; overflow-wrap: anywhere; }
@media (hover: hover) {
    .hp .hp-name-edit:hover, .hp .hp-reveal:hover { color: var(--text); }
    .hp .hp-mini:hover { background: var(--hover-bg); }
    .hp .hmap-layer:hover, .hp .hmap-zoom button:hover:not(:disabled) { background: var(--hover-bg); }
    .hp .hmap-act:hover { color: var(--text); }
    .hp .hp-mini--primary:hover { background: var(--primary); filter: brightness(1.08); }
}
@media (pointer: coarse) {
    .hp .pp-portrait-col .pp-portrait-link { min-height: 44px; }
    .hp .hp-mini, .hp .hp-name-edit, .hp .hp-reveal { min-height: 44px; }
    .hp .hp-mini { padding: 6px 14px; }
    .hp .hmap-act, .hp .hmap-layer { min-height: 44px; }
    .hp .hmap-zoom button { width: 40px; height: 40px; }
    .hp .hpt.drag { min-width: 36px; height: 36px; }
}
@media (min-width: 641px) and (max-width: 1024px) {
    .hp .hp-nums { grid-template-columns: 96px minmax(80px, max-content) minmax(0, 1fr); }
}
@media (max-width: 640px) {
    .hp .pp-hero--photo > .pp-portrait-col { max-width: 100%; }
    .hp .pp-portrait-col--pick { align-items: flex-start; }
    .hp .pp-portrait-col .pp-portrait-link { text-align: left; }
    .hp .hp-nums { grid-template-columns: auto minmax(0, 1fr); }
    .hp .hp-story-nv > span { flex-basis: 100%; }
    .hp .hp-num-w { grid-column: 1 / -1; }
    .hp .hp-tl::before { left: 55px; }
    .hp .hp-tl-r { grid-template-columns: 42px 28px minmax(0, 1fr); }
    .hp .hp-table thead { display: none; }
    .hp .hp-table, .hp .hp-table tbody, .hp .hp-table tr, .hp .hp-table td { display: block; width: auto; }
    .hp .hp-table tr { padding: 7px 0; border-bottom: 1px solid var(--divider); }
    .hp .hp-table td { padding: 0; border: 0; }
    .hp .hp-table td.hp-y { font-size: 13px; width: auto; }
    .hp .hp-table td.hp-role { white-space: normal; width: auto; }
    .hp .hp-srcs { grid-template-columns: minmax(0, 1fr); }
    .hp .hp-figs--img { grid-template-columns: minmax(0, 1fr); }
    .hp .hmap { height: 240px; }
    .pp-body .hp .hmap { margin: 0 -16px; border-radius: 0; border-left: 0; border-right: 0; }
    .hp .hmap-wrap .hmap-top { order: 2; }
    .hp .hmap-wrap .hmap { order: 1; }
    .hp .hmap-wrap .hmap-u { order: 3; }
    .hp .hmap-wrap .hmap-out { order: 4; }
}
@media (max-width: 1024px) and (max-height: 500px) and (orientation: landscape) {
    .hp .hp-nums { grid-template-columns: 96px minmax(80px, max-content) minmax(0, 1fr); }
    .hp .hp-img { height: 140px; }
    .hp .hp-img.hp-img--web { height: auto; max-height: 160px; }
    .hp .hmap { height: 200px; }
}
@media print {
    .hp .hmap-sw-bar { display: none !important; }
    .hp .hmap-sw { grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); }
    .hp .hmap-sw .hmap-shot { display: block !important; }
    .hp .hp-name-edit, .hp .hp-reveal, .hp .hp-mini, .hp .hp-acts, .hp .hp-out, .hp .hmap-zoom, .hp .hmap-acts, .hp .hmap-top, .hp .hmap-out { display: none !important; }
    .hp .hp-num, .hp .hp-tl-r, .hp .hp-table tr, .hp .hp-sr, .hp .hp-mat { break-inside: avoid; }
    .hp .hp-story-nv { display: none !important; }
    .hp .hp-fig { break-inside: avoid; }
    .hp .pp-portrait-col--pick, .hp .hp-lb { display: none !important; }
    .hp .hp-sr-back { display: none !important; }
    .hp a.hp-cite { color: inherit; }
}
`;
