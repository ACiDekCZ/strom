/**
 * Styles of the person page's places map and life chart (spec 025, §1.8 and
 * §2.7). Kept apart from person-page-css.ts: the page adds these strings to
 * its own (window and saved file alike). The window takes the token values
 * from index.html (light and dark); a saved file puts
 * PERSON_PAGE_VIZ_LIGHT_TOKENS on its :root next to PERSON_PAGE_LIGHT_TOKENS.
 * Print turns both blocks to greys (the tokens are overridden on the blocks
 * under @media print).
 */

/** Light values of the tokens the map and chart add (and --accent, which the file's token set lacks). */
export const PERSON_PAGE_VIZ_LIGHT_TOKENS = [
    '--accent: #b0703c',
    '--map-land: #f4efe4', '--map-land2: #e9e1d0', '--map-geo: #b9ab8e', '--map-label-bg: rgba(255, 253, 248, .82)',
    '--map-water: #b7c6cf', '--map-ring: #d4c8b0', '--map-anchor: #8f8574', '--map-region: #ddd2bd',
    '--chart-young: #e2d6bd', '--chart-life: #d6cebe', '--chart-married: #a8c0ad', '--chart-band1: #efe8da', '--chart-band2: #ddd2bc',
].join('; ') + ';';

/** Print values (greys) of the map and chart tokens. */
export const PERSON_PAGE_VIZ_PRINT_TOKENS = [
    '--map-land: #ffffff', '--map-land2: #eeeeee', '--map-geo: #9a9a9a', '--map-label-bg: rgba(255, 255, 255, .9)',
    '--map-water: #bdbdbd', '--map-ring: #c4c4c4', '--map-anchor: #6d6d6d', '--map-region: #e3e3e3',
    '--chart-young: #e0e0e0', '--chart-life: #d0d0d0', '--chart-married: #b8b8b8', '--chart-band1: #f0f0f0', '--chart-band2: #d9d9d9',
    '--primary: #444444', '--accent: #111111', '--hist-mark: #555555', '--hist-place: #333333', '--hist-local: #777777',
    '--hist-text: #333333', '--hist-place-text: #222222', '--hist-local-text: #555555',
].join('; ') + ';';

const LANDSCAPE = '(max-width: 1024px) and (max-height: 500px) and (orientation: landscape)';
/** A history glyph's touch target is never shorter than this, however it is clipped (round 6, point 45). */
export const HIST_TOUCH_MIN_H = 24;

/** The places map (§1). */
export const PERSON_PAGE_MAP_CSS = `
.pp-map { position: relative; aspect-ratio: 2 / 1; margin: 0 0 12px; border: 1px solid var(--border); border-radius: var(--r-lg, 8px); overflow: hidden; background: var(--map-land); }
.pp-map-in { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.pp-map-svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; overflow: hidden; }
.pp-map-grid { fill: none; stroke: var(--divider); stroke-width: 0.8; vector-effect: non-scaling-stroke; }
.pp-map-coast { fill: none; stroke: var(--map-geo); stroke-width: 1; vector-effect: non-scaling-stroke; }
.pp-map-border { fill: none; stroke: var(--map-geo); stroke-width: 1.4; stroke-dasharray: 5 4; vector-effect: non-scaling-stroke; }
.pp-map-route { fill: none; stroke: var(--accent); stroke-width: 2; stroke-dasharray: .5 6; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.pp-map-pt { position: absolute; z-index: 2; width: 22px; height: 22px; margin: -11px 0 0 -11px; padding: 0; border: 2px solid var(--surface); border-radius: 50%; background: var(--primary); color: var(--on-primary, #fff); font: 600 11.5px/18px var(--font-sans); text-align: center; box-shadow: 0 1px 3px rgba(30, 24, 12, .25); cursor: pointer; }
.pp-map-pt--rel { z-index: 1; width: 14px; height: 14px; margin: -7px 0 0 -7px; border: 2px solid var(--primary); background: var(--surface); box-shadow: none; }
.pp-map-pt.is-sel { z-index: 3; width: 26px; height: 26px; margin: -13px 0 0 -13px; line-height: 22px; background: var(--accent); }
.pp-map-pt--rel.is-sel { width: 18px; height: 18px; margin: -9px 0 0 -9px; border-color: var(--accent); background: var(--surface); }
.pp-map-pt:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* A point and a cluster (mapa-obci-shluky §1): tabular digits; a number of three digits in a 28 px point. */
.pp-map-pt { font-variant-numeric: tabular-nums; box-shadow: var(--shadow-sm, 0 1px 3px rgba(43, 40, 34, .12)); }
.pp-map-pt--n3 { width: 28px; height: 28px; margin: -14px 0 0 -14px; font-size: 10.5px; line-height: 24px; letter-spacing: -.02em; }
.pp-map-pt--n3.is-sel { width: 32px; height: 32px; margin: -16px 0 0 -16px; line-height: 28px; }
/* A cluster's pill: the count of its places in digits, 22 px high with a 1.5 px ring; it grows with the text
   rather than clipping it, and keeps its size when selected. */
.pp-map-cl { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; width: auto; height: 22px; min-width: 36px; min-height: 0; margin: 0; padding: 0 10px; border-radius: var(--r-pill, 999px); font: 600 12px/18px var(--font-sans); transform: translate(-50%, -50%); white-space: nowrap; box-shadow: 0 0 0 1.5px var(--primary), var(--shadow-sm, 0 1px 3px rgba(43, 40, 34, .12)); }
/* Selected: the same size (the point's is-sel sizes undone), the fill and the ring in the accent; the box's
   hiding of the other box's pill stays (no display here). */
.pp-map-cl.is-sel { width: auto; height: 22px; min-width: 36px; min-height: 0; margin: 0; padding: 0 10px; line-height: 18px; background: var(--accent); box-shadow: 0 0 0 1.5px var(--accent), var(--shadow-sm, 0 1px 3px rgba(43, 40, 34, .12)); }
.pp-map-cl--pt, .pp-map-cl--pt.is-sel { min-width: 22px; padding: 0 7px; box-shadow: var(--shadow-sm, 0 1px 3px rgba(43, 40, 34, .12)); }
.pp-map-cl:focus-visible { outline-offset: 3.5px; }
/* Round 5 (K5-33): a cluster with relatives' places has a hollow ring after the numbers; a cluster of those
   places only is a hollow pill with their count. */
.pp-map-cl-ring { display: inline-block; box-sizing: border-box; width: 8px; height: 8px; margin-left: 4px; border: 1.5px solid currentColor; border-radius: 50%; vertical-align: 0; }
.pp-map-cl--rel { border-color: var(--primary); background: var(--surface); color: var(--primary); box-shadow: none; }
.pp-map-cl--rel.is-sel { border-color: var(--accent); background: var(--surface); color: var(--accent); }
.pp-map-cl--rel, .pp-map-cl--rel.is-sel { box-shadow: none; }
.pp-map-lb--cl { font-weight: 600; }
/* A label stays legible over the coasts and borders of a zoomed-out map (a whole continent or the world):
   an almost opaque plate in the map's surface colour (the token's translucent one where color-mix is unknown). */
.pp-map-lb { --hw: 11px; --hh: 11px; position: absolute; z-index: 1; transform: translate(calc(var(--hw) + 5px), -50%); padding: 1px 6px; border-radius: var(--r-sm, 4px); background: var(--map-label-bg); background: color-mix(in srgb, var(--surface) 94%, transparent); color: var(--text); font-size: 12.5px; font-weight: 600; line-height: 18px; white-space: nowrap; pointer-events: none; }
.pp-map-lb--rel { font-weight: 500; color: var(--text-light); }
/* "and area" after a cluster's name (§2), and a label the page's script found no room for. */
.pp-map-lb-more { font-weight: 400; color: var(--text-light); }
.pp-map-lb.is-off { display: none; }
.pp-map-yr { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--text-faint); }
.pp-map-yr.y-p { display: none; }
.pp-map-attr { position: absolute; z-index: 4; top: 5px; right: 8px; padding: 0 4px; border-radius: 3px; background: var(--map-label-bg); color: var(--text-faint); font-size: 10px; line-height: 14px; }
.pp-map-scale { position: absolute; z-index: 4; left: 10px; bottom: 8px; width: calc(var(--u) * 100% / 640); color: var(--text-light); font-size: 11px; line-height: 13px; }
.pp-map-scale-bar { display: block; height: 5px; border: 1.5px solid var(--text-light); border-top: 0; }
.pp-map-scale-t { position: absolute; left: 0; bottom: 7px; white-space: nowrap; }
.pp-map-inset { position: absolute; z-index: 4; right: 8px; bottom: 8px; width: 31%; aspect-ratio: 2 / 1; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface); }
.pp-map-inset--tl { right: auto; bottom: auto; left: 8px; top: 8px; }
.pp-map-inset svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.pp-map-land { fill: var(--map-land2); fill-rule: evenodd; stroke: none; }
.pp-map-frame { fill: none; stroke: var(--accent); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.pp-map-arc { fill: none; stroke: var(--accent); stroke-width: 1.2; stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
.pp-map-ipt { fill: var(--surface); stroke: var(--primary); stroke-width: 1.5; vector-effect: non-scaling-stroke; }
.pp-map-ipt.is-sel { stroke: var(--accent); }
/* A dot of the world inset is clickable (round 5): 22 px, touch 44 px, narrowed to half the distance to a neighbour (--nd, --np). */
.pp-map-ihit { --n: var(--nd, 22px); position: absolute; z-index: 1; width: min(22px, calc(2 * var(--n))); height: min(22px, calc(2 * var(--n))); margin: 0; padding: 0; border: 0; border-radius: 50%; background: none; transform: translate(-50%, -50%); cursor: pointer; }
.pp-map-ihit:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
.pp-map-ilb { --tx: 6px; --ty: -50%; position: absolute; transform: translate(var(--tx), var(--ty)); padding: 0 3px; border-radius: 3px; background: var(--map-label-bg); color: var(--text-light); font-size: 10px; line-height: 13px; white-space: nowrap; }
.pp-map-ilb--l { --tx: calc(-100% - 6px); }
.pp-map-ilb--up { --ty: calc(-100% - 1px); }
.pp-map-ilb--dn { --ty: 1px; }
.pp-map-tools { align-items: center; }
.pp-map-tools .pp-act { margin-top: 0; min-height: 34px; }
.pp-map-path { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.pp-map-path-mark { font-size: 14px; }
.pp-map-path[aria-disabled="true"] { color: var(--text-faint); cursor: not-allowed; text-decoration: none; }
.pp-map-path-note { margin: -8px 0 12px; font-size: 12.5px; color: var(--text-light); text-align: right; }
.pp-places { scroll-margin-top: 12px; }
/* The person's houses (spec 030 §12): a quiet row under the places, each house with the years there. */
.pp-houses { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: 12px 0 0; font-size: 14px; color: var(--text); }
.pp-houses-k { font-size: 12.5px; font-weight: 600; color: var(--text-light); }
.pp-houses-list { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; padding: 0; list-style: none; }
.pp-house-y { white-space: nowrap; }
.pp-house-y { font-size: 12.5px; color: var(--text-light); font-variant-numeric: tabular-nums; }
/* The kinds of places (spec 031 P2): the main map's chips, in the page's flow above the map. */
.pp-map-kinds { display: flex; flex-wrap: wrap; gap: 2px; width: fit-content; max-width: 100%; margin: 0 0 10px; padding: 3px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
.pp-map-kind { display: flex; align-items: center; gap: 7px; padding: 5px 10px 5px 8px; border: none; border-radius: 6px; background: none; color: var(--text-faint); font: 400 13px/1.3 var(--font-sans); white-space: nowrap; cursor: pointer; }
.pp-map-kind-check { flex: none; display: grid; place-items: center; width: 14px; height: 14px; box-sizing: border-box; border: 1.5px solid var(--text-faint); border-radius: 4px; color: transparent; font-size: 10px; line-height: 1; }
.pp-map-kind-mark { flex: none; min-width: 9px; text-align: center; font-weight: 700; opacity: .6; }
.pp-map-kind[aria-pressed="true"] { background: var(--primary-soft); color: var(--primary-dark, var(--primary)); font-weight: 600; }
.pp-map-kind[aria-pressed="true"] .pp-map-kind-check { border-color: var(--primary); background: var(--primary); color: var(--on-primary, #fff); }
.pp-map-kind[aria-pressed="true"] .pp-map-kind-mark { opacity: 1; }
.pp-map-kind[aria-disabled="true"] { cursor: not-allowed; }
.pp-map-kind:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

.pp-map-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.pp-map-row { display: flex; align-items: flex-start; gap: 10px; padding: 6px 8px; border-radius: 8px; font-size: 14px; line-height: 1.45; }
.pp-map-row[data-pp-map-place] { cursor: pointer; }
/* A selected row: "Linka" (spec 046), a fill and a line under it. */
.pp-map-row.is-sel { border-radius: 0; background: var(--sel-fill, #f0e9da); box-shadow: inset 0 -2px 0 var(--sel-line, var(--text)); }
.pp-map-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.pp-map-rt { min-width: 0; overflow-wrap: anywhere; }
.pp-map-badge { flex: 0 0 auto; width: 20px; height: 20px; margin-top: 1px; border-radius: 50%; background: var(--primary); color: var(--on-primary, #fff); font-size: 11px; font-weight: 600; line-height: 20px; text-align: center; }
.pp-map-row.is-sel .pp-map-badge:not(.pp-map-badge--rel):not(.pp-map-badge--none) { background: var(--accent); }
.pp-map-badge--rel { width: 14px; height: 14px; margin: 4px 3px 0; border: 2px solid var(--primary); background: var(--surface); }
.pp-map-row.is-sel .pp-map-badge--rel { border-color: var(--accent); }
.pp-map-badge--none { width: 14px; height: 14px; margin: 4px 3px 0; border: 1.5px dashed var(--text-faint); background: none; }
.pp-map-badge--dot { width: 10px; height: 10px; margin: 6px 5px 0; }
.pp-map-badge--n3 { font-size: 9px; letter-spacing: -.03em; }
/* The panel under the map (§3): what was chosen on it, a cluster's places one click away. */
.pp-map-pick { margin: -2px 0 14px; font-size: 14px; line-height: 1.45; }
.pp-map-pick-h { margin: 0 0 6px; }
.pp-map-pick-h .pp-map-badge { display: inline-block; vertical-align: 1px; margin-right: 4px; }
.pp-map-pick-list { list-style: none; display: flex; flex-wrap: wrap; gap: 2px 16px; margin: 0 0 4px; padding: 0; }
.pp-map-pick-it { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0; border: 0; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.pp-map-pick-it .pp-map-badge { margin-top: 0; }
.pp-map-pick-it .sp-ix-y { font-size: 12.5px; color: var(--text-light); }
.pp-map-pick-acts { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 0; }
.pp-map-pick-acts .pp-act { margin-top: 0; }
.pp-map-pick-x { color: var(--text-light); font-weight: 500; }
.pp-map-pick-it:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
/* The key of the clusters (§5): in print and without JavaScript, where nothing unfolds a cluster. */
.pp-map-key { display: none; margin: -2px 0 14px; color: var(--text-light); font-size: 12.5px; line-height: 1.5; }
.pp-map-key-h { margin: 0 0 2px; color: var(--text-faint); }
.pp-map-key-it { margin: 0; }
.pp-map-key-it b { color: var(--text); font-weight: 600; }
html.no-js .pp-map-key { display: block; }
.pp-map-name { font-weight: 600; }
.pp-map-ev { color: var(--text-light); }
/* A shared event's "with …" line under the place's row (spec 085 §2g). */
.pp-map-with { display: block; }
.pp-map-with .shared-line { margin-top: 2px; font-size: 13px; }
.pp-map-amb { color: var(--text-faint); font-size: 13px; }
.pp-map-row--nopos { color: var(--text-light); }
.pp-map-note { margin-top: 8px !important; color: var(--text-faint); font-size: 13px; }
/* A small neighbourhood (§1.3a, round 3): rivers, distance rings, a town, an arrow, the region, "where in the country". */
.pp-map-river { fill: none; stroke: var(--map-water); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.pp-map-ring { fill: none; stroke: var(--map-ring); stroke-width: 1; stroke-dasharray: 3 4; vector-effect: non-scaling-stroke; }
.pp-map-rl { position: absolute; transform: translate(3px, -100%); color: var(--text-faint); font-size: 10.5px; line-height: 12px; white-space: nowrap; pointer-events: none; }
.pp-map-region { position: absolute; left: 50%; top: 40px; transform: translateX(-50%); color: var(--map-region); font-family: var(--font-serif, Georgia, serif); font-size: var(--fd, 22px); line-height: 1; letter-spacing: .32em; text-transform: uppercase; white-space: nowrap; pointer-events: none; }
.pp-map-rvl { position: absolute; transform: translate(4px, -110%); color: var(--text-faint); font-size: 10.5px; font-style: italic; line-height: 12px; white-space: nowrap; pointer-events: none; }
.pp-map-anc { position: absolute; transform: translate(-3.5px, -50%); padding-left: 12px; color: var(--text-light); font-size: 12px; line-height: 16px; white-space: nowrap; pointer-events: none; }
.pp-map-anc::before { content: ''; position: absolute; left: 0; top: 4.5px; width: 7px; height: 7px; background: var(--map-anchor); }
.pp-map-arrow { position: absolute; z-index: 4; padding: 2px 7px; border-radius: 5px; background: var(--map-label-bg); color: var(--text-light); font-size: 11.5px; line-height: 15px; white-space: nowrap; }
.pp-map-arrow--r { right: 8px; transform: translateY(-50%); }
.pp-map-arrow--l { left: 8px; transform: translateY(-50%); }
.pp-map-arrow--u, .pp-map-arrow--d { left: var(--xd); transform: translateX(-50%); }
.pp-map-arrow--u { top: 8px; }
.pp-map-arrow--d { bottom: 8px; }
.pp-map-where { position: absolute; z-index: 4; right: 12px; bottom: 12px; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
.pp-map-where--tl { right: auto; bottom: auto; left: 12px; top: 12px; align-items: flex-start; }
.pp-map-where svg { display: block; width: 150px; height: 86px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
.pp-map-cty { fill: var(--map-land2); fill-rule: evenodd; stroke: var(--map-geo); stroke-width: 1; vector-effect: non-scaling-stroke; }
.pp-map-wframe { stroke-width: 1.6; }
.pp-map-wdot { fill: var(--primary); }
.pp-map-wattr { color: var(--text-faint); font-size: 10px; line-height: 12px; }
.pp-map-where--side { position: static; flex: 0 0 auto; }
.pp-map-where--side svg { width: 96px; height: 56px; border-radius: 7px; background: var(--map-land); }
.pp-map-brief { display: flex; align-items: flex-start; gap: 16px; }
.pp-map-brief-main { flex: 1 1 auto; min-width: 0; }
.pp-map-sub { margin: -4px 0 8px !important; color: var(--text-light); font-size: 13px; }
.pp-map-from { color: var(--text-light); }
.pp-mini { display: inline-block; width: 15px; height: 15px; border-radius: 50%; background: var(--primary); color: var(--on-primary, #fff); font-size: 9.5px; font-weight: 600; line-height: 15px; text-align: center; vertical-align: 1px; }
@media (min-width: 641px) {
  .lb-d-l { transform: translate(calc(-100% - var(--hw) - 5px), -50%); }
  .lb-d-a { transform: translate(calc(-1 * var(--hw)), calc(-100% - var(--hh) - 2px)); }
  .lb-d-b { transform: translate(calc(-1 * var(--hw)), calc(var(--hh) + 2px)); }
  .lb-d-hide { display: none; }
  .pp-map-rl--p { display: none; }
  .pp-map-pt.cl-d, .pp-map-cl--p, .pp-map-route.r-p, .pp-map-i--p, .rg-d-hide { display: none; }
  /* Round 5 (K5-36): the region's name moved aside from a label, 16 px off the edge. */
  .pp-map-region.rg-d-l { left: 16px; transform: none; }
  .pp-map-region.rg-d-r { left: auto; right: 16px; transform: none; }
}
@media (max-width: 640px) {
  .pp-map-path-note { text-align: left; }
  .pp-map { aspect-ratio: 4 / 3; }
  .pp-map-in { left: -25%; width: 150%; }
  .lb-p-l { transform: translate(calc(-100% - var(--hw) - 5px), -50%); }
  .lb-p-a { transform: translate(calc(-1 * var(--hw)), calc(-100% - var(--hh) - 2px)); }
  .lb-p-b { transform: translate(calc(-1 * var(--hw)), calc(var(--hh) + 2px)); }
  .lb-p-hide { display: none; }
  .pp-map-pt.cl-p, .pp-map-cl--d, .pp-map-route.r-d, .pp-map-i--d, .rg-p-hide { display: none; }
  /* A point moved inside its grid cell differently on a phone (mapa-obci-shluky §3). */
  .pp-map-pt--mv { left: var(--xp) !important; top: var(--yp) !important; }
  .pp-map-ilb--wide { display: none; }
  .pp-map-yr.y-d { display: none; }
  .pp-map-yr.y-p { display: inline; }
  .pp-map-scale { width: calc(var(--u) * 100% / 426.667); }
  .pp-map-inset { width: 40%; }
  .pp-map-ihit { --n: var(--np, 22px); }
  .pp-map-row { font-size: 13.5px; }
  .pp-map-pick { font-size: 13.5px; }
  .pp-map-pick-list { gap: 0 14px; }
  .pp-map-ring--2, .pp-map-rl--2, .pp-map-rl--d, .pp-map-anc, .pp-map-rvl { display: none; }
  .pp-map-region { top: 14px; font-size: var(--fp, 15px); letter-spacing: .28em; }
  /* The phone shows the middle 2/3 of the map: 12 px off its edges. */
  .pp-map-region.rg-p-l { left: calc(100% / 6 + 12px); transform: none; }
  .pp-map-region.rg-p-r { left: auto; right: calc(100% / 6 + 12px); transform: none; }
  .pp-map-arrow { font-size: 11px; padding: 2px 6px; }
  .pp-map-arrow--u, .pp-map-arrow--d { left: var(--xp); }
  .pp-map-where { right: 8px; bottom: 8px; }
  .pp-map-where--tl { left: 8px; top: 8px; }
  .pp-map-where svg { width: 96px; height: 56px; border-radius: 7px; }
  .pp-map-brief { gap: 12px; }
  .pp-map-kind { padding: 5px 8px 5px 6px; gap: 6px; font-size: 12.5px; }
}
@media ${LANDSCAPE} {
  .pp-map { aspect-ratio: 3 / 1; }
  .pp-map-in { left: 0; width: 100%; top: -25%; height: 150%; }
  .pp-map-scale { width: calc(var(--u) * 100% / 640); }
  .pp-map-inset { width: 24%; }
  .pp-map-anc, .pp-map-rvl { display: none; }
  .pp-map-region { top: calc(100% / 6 + 8px); }
}
@media (hover: hover) {
  .pp-map-ihit:hover { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .pp-map-row[data-pp-map-place]:hover { background: var(--hover-bg); }
  .pp-map-pt:hover { filter: brightness(1.12); }
  .pp-map-pick-it:hover { text-decoration: underline; text-underline-offset: 3px; }
  .pp-map-kind[aria-pressed="false"]:hover { background: var(--surface-2); }
}
@media (pointer: coarse) {
  .pp-houses .pp-house-link { display: inline-block; padding: 12px 0; margin: -12px 0; }
  .pp-map-tools .pp-act { min-height: 44px; }
  .pp-map-pt::before { content: ''; position: absolute; inset: -11px; border-radius: 50%; }
  .pp-map-pt--rel::before { inset: -15px; }
  .pp-map-cl::before { content: ''; position: absolute; inset: -11px -4px; border-radius: var(--r-pill, 999px); }
  .pp-map-pick-it, .pp-map-pick-acts .pp-act { min-height: 44px; }
  .pp-map-ihit { width: min(44px, calc(2 * var(--n))); height: min(44px, calc(2 * var(--n))); }
  .pp-map-row { min-height: 44px; align-items: center; }
  .pp-map-kind { min-height: 44px; }
}
@media print {
  .pp-places, .pp-chart { ${PERSON_PAGE_VIZ_PRINT_TOKENS} -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .pp-map-tools { display: none !important; }
  .pp-map, .pp-map-list { break-inside: avoid; }
  .pp-map-pt { box-shadow: none; }
  .pp-map-cl { box-shadow: 0 0 0 1.5px var(--primary); }
  .pp-map-cl--rel { box-shadow: none; }
  .pp-map-pick { display: none !important; }
  .pp-map-key { display: block; }
  .pp-map-row.is-sel { box-shadow: none; border-bottom: 2px solid var(--sel-line, var(--text)); }
}
`;

/** The life chart (§2). */
export const PERSON_PAGE_CHART_CSS = `
.pp-chart { margin: 0 0 16px; color: var(--text-faint); font-size: 11px; line-height: 1.2; }
.pp-chart a { color: inherit; text-decoration: none; }
.pp-chart a:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.pp-chart-set { position: relative; }
.pp-chart-set--narrow { display: none; }
.pp-ch-row { position: relative; }
.pp-ch-ages { height: 16px; font-size: 10.5px; }
.pp-ch-ages span, .pp-ch-axis span { position: absolute; top: 2px; transform: translateX(-50%); white-space: nowrap; }
.pp-ch-ages .pp-ch-age--e { left: auto; right: 0; transform: none; }
/* History (round 3 §2.4): the bars of periods on a line of their own at the top, the glyphs under them
   (near ones clustered with a count), their labels in two lines under the glyphs (wide sets only).
   A glyph (round 3 §10, G3): the kind's symbol (13 px, 12 on a phone) in the origin's colour, the
   origin (◇ ▲ ■, 6 px) under it; the labels 4 px lower than before, under that mark. */
.pp-ch-hist { height: 58px; }
.pp-ch-hist--n { height: 32px; }
/* Periods at the same time in lines one above the other (historyBarLanes; the row's margin-top makes the room). */
.pp-ch-hbar { position: absolute; top: 0; height: 6px; border-radius: 3px; background: var(--hist-mark); opacity: .55; }
.pp-ch-hbl { position: absolute; left: 0; right: 0; bottom: 8px; overflow: hidden; font-size: 10px; line-height: 12px; white-space: nowrap; text-overflow: ellipsis; color: var(--text-faint); }
.pp-ch-hm { position: absolute; top: 12px; width: 0; height: 20px; }
.pp-ch-hg { position: absolute; left: 0; top: 0; transform: translateX(-50%); line-height: 0; color: var(--hist-text); }
.pp-ch-hg svg { display: block; }
.pp-ch-hg.is-place { color: var(--hist-place-text); }
.pp-ch-hg.is-local { color: var(--hist-local-text); }
.pp-ch-ho { position: absolute; left: -3px; top: 14px; width: 6px; height: 6px; display: flex; align-items: center; justify-content: center; }
.pp-ch-hist--n .pp-ch-ho { top: 13px; }
.pp-ch-ho::before { content: ''; box-sizing: content-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pp-ch-ho.is-region::before { width: 4px; height: 4px; border: 1.2px solid var(--hist-mark); transform: rotate(45deg); }
.pp-ch-ho.is-place::before { width: 0; height: 0; border-left: 3.5px solid transparent; border-right: 3.5px solid transparent; border-bottom: 6px solid var(--hist-place); }
.pp-ch-ho.is-local::before { width: 5px; height: 5px; background: var(--hist-local); }
.pp-ch-hn { position: absolute; left: 6px; top: 0; box-sizing: border-box; min-width: 13px; height: 13px; padding: 0 3px; border-radius: 7px; background: var(--hist-mark); color: var(--pp-bg, #fff); font-size: 9.5px; font-weight: 600; line-height: 13px; text-align: center; }
.pp-ch-hl { position: absolute; overflow: hidden; font-size: 10.5px; line-height: 12px; white-space: nowrap; text-overflow: ellipsis; color: var(--text-faint); }
.pp-ch-hl--c { font-weight: 600; color: var(--text-light); }
.pp-ch-plabels { height: 18px; }
.pp-ch-pl { position: absolute; bottom: 3px; overflow: hidden; padding-left: 2px; color: var(--text-light); font-size: 11.5px; font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
.pp-ch-bar { height: 16px; }
.pp-ch-barin { position: absolute; top: 0; height: 16px; border-radius: 4px; overflow: hidden; }
.pp-ch-bari { position: absolute; top: 0; height: 100%; }
.pp-ch-p { position: absolute; top: 0; height: 100%; display: block; }
.pp-ch-p--youth { background: var(--chart-young); }
.pp-ch-p--life { background: var(--chart-life); }
.pp-ch-p--marriage { background: var(--chart-married); }
.pp-ch-p--widowed { background: repeating-linear-gradient(135deg, var(--text-faint) 0 1.5px, transparent 1.5px 4px); }
.pp-ch-p--divorced, .pp-ch-p--separated, .pp-ch-p--bereaved { background: var(--chart-life); }
.pp-ch-fade-s { -webkit-mask-image: linear-gradient(90deg, rgba(0,0,0,.12), #000 18%); mask-image: linear-gradient(90deg, rgba(0,0,0,.12), #000 18%); }
.pp-ch-fade-e { -webkit-mask-image: linear-gradient(90deg, #000 82%, rgba(0,0,0,.12)); mask-image: linear-gradient(90deg, #000 82%, rgba(0,0,0,.12)); }
.pp-ch-fade-s.pp-ch-fade-e { -webkit-mask-image: linear-gradient(90deg, rgba(0,0,0,.12), #000 18%, #000 82%, rgba(0,0,0,.12)); mask-image: linear-gradient(90deg, rgba(0,0,0,.12), #000 18%, #000 82%, rgba(0,0,0,.12)); }
.pp-ch-dash { position: absolute; top: 0; height: 16px; border: 1.5px dashed var(--text-faint); border-left: 0; border-radius: 0 4px 4px 0; }
.pp-ch-band { height: 18px; margin-top: 2px; }
.pp-ch-res { position: absolute; top: 0; height: 100%; overflow: hidden; padding: 0 4px; color: var(--text-light) !important; font-size: 10.5px; line-height: 18px; white-space: nowrap; }
.pp-ch-res--1 { background: var(--chart-band1); }
.pp-ch-res--2 { background: var(--chart-band2); }
.pp-ch-marks { height: 34px; }
.pp-ch-mk, .pp-ch-end { position: absolute; top: 0; width: 0; height: 100%; display: block; color: var(--text-light); }
.pp-ch-mk::before { content: ''; position: absolute; left: -8px; top: 0; width: 16px; height: 100%; }
.pp-ch-tick { position: absolute; left: -0.5px; top: 0; width: 1px; height: 6px; background: var(--text-faint); }
.pp-ch-gl { position: absolute; left: 0; top: 6px; transform: translateX(-50%); color: var(--text); font-size: 12px; line-height: 13px; }
.pp-ch-ml { position: absolute; left: 0; top: 19px; transform: translateX(-50%); font-size: 10.5px; line-height: 13px; white-space: nowrap; }
.pp-ch-mk--event .pp-ch-tick { height: 10px; }
.pp-ch-mk--event .pp-ch-ml { top: 11px; }
.pp-ch-mk--s .pp-ch-ml { transform: none; }
.pp-ch-mk--e .pp-ch-ml { transform: translateX(-100%); }
.pp-ch-end .pp-ch-ml { top: 6px; }
.pp-ch-end--today .pp-ch-tick { height: 14px; background: var(--accent); }
.pp-ch-end--today .pp-ch-ml { top: 16px; color: var(--accent-text); }
.pp-ch-line { height: 24px; }
.pp-ch-ln { position: absolute; top: 15px; height: 3px; border-radius: 2px; display: block; }
.pp-ch-ln::before { content: ''; position: absolute; left: 0; right: 0; top: -15px; height: 24px; }
.pp-ch-ln--partner { background: var(--accent); }
.pp-ch-ln--child { background: var(--primary); }
.pp-ch-ln--on.pp-ch-ln--partner { background: linear-gradient(90deg, var(--accent) 80%, transparent); }
.pp-ch-ln--on.pp-ch-ln--child { background: linear-gradient(90deg, var(--primary) 80%, transparent); }
.pp-ch-ln--short { min-width: 6px; border-radius: 3px; }
/* An undated union: the partner's line starts at the first known point (the first common child), faded in. */
.pp-ch-ln--fs.pp-ch-ln--partner { background: linear-gradient(90deg, transparent, var(--accent) 30%); }
.pp-ch-ln--fs.pp-ch-ln--on.pp-ch-ln--partner { background: linear-gradient(90deg, transparent, var(--accent) 30%, var(--accent) 80%, transparent); }
/* A former partner: the line stops at the dated divorce or separation, faded out there. */
.pp-ch-ln--fe.pp-ch-ln--partner { background: linear-gradient(90deg, var(--accent) 80%, transparent); }
.pp-ch-ln--fs.pp-ch-ln--fe.pp-ch-ln--partner { background: linear-gradient(90deg, transparent, var(--accent) 30%, var(--accent) 80%, transparent); }
.pp-ch-lb { position: absolute; left: 0; bottom: 5px; color: var(--text-light); font-size: 10.5px; line-height: 12px; white-space: nowrap; }
.pp-ch-lb--end { left: auto; right: 0; }
.pp-ch-axis { height: 18px; border-top: 1px solid var(--divider); }
.pp-no-history .pp-ch-hist { display: none; }
.pp-no-kids .pp-ch-kid, .pp-no-kids .pp-ch-kid-lg { display: none; }
.pp-chart-legend { margin: 8px 0 0 !important; }
.pp-ch-lg { display: inline-flex; align-items: center; gap: 6px; }
.pp-ch-sw { display: inline-block; width: 16px; height: 10px; border-radius: 2px; }
.pp-ch-sw--partner { height: 3px; background: var(--accent); }
.pp-ch-sw--child { height: 3px; background: var(--primary); }
.pp-osa-flash { animation: pp-osa-flash 1.2s ease-out; }
.pp-osa-anchor { position: absolute; }
.pp-row:target, .pp-row:has(> .pp-t > .pp-osa-anchor:target) { animation: pp-osa-flash 1.2s ease-out; }
@keyframes pp-osa-flash { from { background: var(--hover-bg); } to { background: transparent; } }
@media (max-width: 640px) {
  .pp-chart-set--wide { display: none; }
  .pp-chart-set--narrow { display: block; }
}
@media ${LANDSCAPE} {
  .pp-ch-ages { height: 13px; }
  /* The shorter rows keep their labels apart: the ages above the periods, a mark above its year. */
  .pp-ch-ages span { top: 0; }
  .pp-ch-gl { line-height: 10px; }
  .pp-ch-hist--n { height: 28px; }
  .pp-ch-hist--n .pp-ch-hm { top: 9px; }
  .pp-ch-plabels { height: 15px; }
  .pp-ch-pl { bottom: 1px; line-height: 14px; }
  .pp-ch-bar, .pp-ch-barin, .pp-ch-dash { height: 13px; }
  .pp-ch-band { height: 14px; }
  .pp-ch-res { line-height: 14px; }
  .pp-ch-marks { height: 28px; }
  .pp-ch-ml { top: 16px; }
  .pp-ch-line { height: 19px; }
  .pp-ch-ln { top: 12px; }
  .pp-ch-ln::before { top: -12px; height: 19px; }
  .pp-ch-axis { height: 15px; }
  .pp-chart-legend { flex-wrap: nowrap !important; overflow-x: auto; white-space: nowrap; }
}
@media (hover: hover) {
  .pp-ch-p:hover, .pp-ch-res:hover { filter: brightness(.94); }
  .pp-ch-mk:hover .pp-ch-gl, .pp-ch-mk:hover .pp-ch-ml { color: var(--accent-text); }
  .pp-ch-ln:hover { filter: brightness(1.15); }
}
@media (pointer: coarse) {
  .pp-ch-mk::before { left: -22px; width: 44px; }
  /* At the chart's ends the touch area grows inwards, never past the column. */
  .pp-ch-mk--s::before { left: 0; }
  .pp-ch-mk--e::before { left: -44px; }
  /* History glyphs and clusters (round 4): 44 x 44 px around the glyph, narrowed to half the gap to a neighbour. */
  .pp-ch-hm::before { content: ''; position: absolute; top: -15px; left: calc(-1 * var(--tl, 22px)); width: calc(var(--tl, 22px) + var(--tr, 22px)); height: 44px; }
  /* Round 5 (K5-38): up into the ages and below into the period names the target may reach (nothing tappable there);
     a period bar over it (a link) stops it half way: the bar ends 6 px down the row, the glyph starts at 12 px. */
  .pp-ch-hm--ub::before { top: -3px; height: 32px; }
}
@media ${LANDSCAPE} and (pointer: coarse) {
  /* The phone's set held sideways: the glyph 9 px down a 22 px row, the bar of life 15 px under the row. The target
     stops half way to the bar (7 px under the glyph) and to a period bar over it (1.5 px above the glyph); clipped
     there it stays HIST_TOUCH_MIN_H tall (round 6, point 45): the missing height is taken downwards, from the bar of
     life's side (the larger target), the period bar keeps its half. */
  .pp-ch-hist--n .pp-ch-hm::before { top: -15px; height: 36px; }
  .pp-ch-hist--n .pp-ch-hm--ub::before { top: -1.5px; height: ${HIST_TOUCH_MIN_H}px; }
}
@media print {
  .pp-chart { break-inside: avoid; }
  .pp-chart-set--wide { display: block !important; }
  .pp-chart-set--narrow { display: none !important; }
}
`;

/** Both blocks' rules. */
export const PERSON_PAGE_VIZ_CSS = PERSON_PAGE_MAP_CSS + PERSON_PAGE_CHART_CSS;
