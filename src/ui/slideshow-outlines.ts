/**
 * The outlines the app carries (map-outlines.ts) drawn for the slideshow: the
 * map under the houses and the small map of a person's birthplace. HTML only,
 * nothing is loaded.
 */

import { escapeHtml } from '../merge/steps/context.js';
import { outlinePaths, outlineResolution, viewBounds, type OutlineView } from '../map-outlines.js';
import { birthCamera, BIRTH_ANCHOR, BIRTH_MAP_SIZE, type MapCamera, type ScreenSize } from '../slideshow-map.js';

/** A sheet of outlines is drawn this many screens beyond each edge. */
const OUTLINE_MARGIN = 0.6;

const svgPath = (cls: string, d: string): string => (d ? `<path class="${cls}" d="${d}"/>` : '');

export function outlineSvg(camera: MapCamera, size: ScreenSize): string {
    const k = 2 ** camera.zoom, margin = Math.max(size.w, size.h) * OUTLINE_MARGIN;
    const view: OutlineView = { x0: camera.x - size.w / 2 / k, y0: camera.y - size.h / 2 / k, k, width: size.w, height: size.h, margin };
    const res = outlineResolution(viewBounds(view));
    const paths = outlinePaths(view, res, { land: true });
    // The world drawn by its land lies on water; nearer by there are the lines only.
    return `<svg class="${paths.land ? 'has-land' : ''}" width="${size.w}" height="${size.h}" viewBox="0 0 ${size.w} ${size.h}" aria-hidden="true">`
        + (paths.land ? `<rect class="sst-map-water" x="${-margin}" y="${-margin}" width="${size.w + 2 * margin}" height="${size.h + 2 * margin}"/>` : '')
        + `${svgPath('sst-map-land', paths.land)}${svgPath('sst-map-coast', paths.coast)}${svgPath('sst-map-border', paths.borders)}</svg>`;
}

/** The region of a birthplace with its point and the town's name (spec 056 §5). */
export function birthMapHtml(place: { lat: number; lon: number; town: string }): string {
    const at = (part: number): string => `${100 * part}%`;
    return `<div class="sst-birth-map"><div class="sst-map-sheet">${outlineSvg(birthCamera(place), BIRTH_MAP_SIZE)}</div>`
        + `<div class="sst-birth-dot" style="left:${at(BIRTH_ANCHOR.x)};top:${at(BIRTH_ANCHOR.y)}"><i></i><span>${escapeHtml(place.town)}</span></div></div>`;
}
