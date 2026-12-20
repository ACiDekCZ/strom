/**
 * What a house's enlargement in the house gallery adds to its portrait (spec 145 T32): the street view's links
 * ("Street view: Mapy.com ↗ · Google ↗", as on the house page), the house's other pictures from its page (The
 * building: the research's stored picture and the pictures from the web; in the app the photos among House materials
 * too), listed one by one under "More pictures (N)", and the pictures the page only links to (↗). The app's gallery,
 * the saved gallery, the family pages and the Gift alike. Pure functions, no DOM.
 *
 * Outputs follow the house page's rules (webPhotos, privatePictures, the research's stored pictures put in) and the
 * house's privacy (src/house-privacy.ts): only the location an output may show, and a house where living people of
 * the tree lived gets nothing added (K32.4).
 */

import type { PersonId, StromData } from './types.js';
import type { HouseLookImage, HouseMaterial, HouseResearch } from './house-bridge.js';
import type { TreeHouse } from './houses.js';
import type { HouseMapPoint } from './house-map.js';
import { housePanoramaLinksAt, houseShownPoint, pictureSrc } from './house-page.js';
import { houseOutputFilter, housePrivacyContext, type HousePrivacyContext } from './house-privacy.js';
import { isStoredHousePicture } from './house-stored-pictures.js';
import { getStringsForLang, type Language } from './strings.js';
import { safeHttpUrl } from './validation.js';

export interface GalleryStreetLink { id: string; label: string; url: string }

/** One of the house's other pictures in its enlargement. */
export interface GalleryExtraPicture {
    /** Its address (a file: a data URL or the web's; the app: a blob URL too); null while the app reads it. */
    src: string | null;
    /** "View from above · author · licence", or a material's title. */
    caption: string;
    /** Its source on the web (↗), when it has one. */
    url?: string;
}

/** A picture the enlargement only links to (no file, a page not a picture, one for private use in an output for others). */
export interface GalleryPictureLink { caption: string; url: string }

export interface GalleryExtras {
    street: GalleryStreetLink[];
    pictures: GalleryExtraPicture[];
    links: GalleryPictureLink[];
}

export const NO_GALLERY_EXTRAS: GalleryExtras = Object.freeze({ street: [], pictures: [], links: [] }) as GalleryExtras;

export function galleryExtrasEmpty(x: GalleryExtras | null | undefined): boolean {
    return !x || (!x.street.length && !x.pictures.length && !x.links.length);
}

export interface GalleryExtrasOptions {
    lang: Language;
    mode: 'app' | 'file';
    /** The street view's point (an output's: the location it may show); none given: the house's shown point. */
    point?: HouseMapPoint | null;
    /** A file: the pictures from the web shown (default) or linked only ("Web photos in outputs", spec 145 T8). */
    webPhotos?: boolean;
    /** A file for others: a picture for private use only (spec 145 T15) as its link alone. */
    privatePictures?: boolean;
    /** The research's stored picture of the house by its SHA-256 (a file: put in by the save; the app: its preview); null: none (yet). */
    stored?: (sha: string) => string | null;
    /** The app: null from `stored`/`material` means "still coming", not "none" (the research reads it). */
    pending?: boolean;
    /** The app: a photo among House materials by its SHA-256 (its preview); none: no materials' photos. */
    material?: (sha: string) => string | null;
    /** The picture the enlargement shows already (the research's picture the portrait was cut from): not again. */
    skipSha?: string | null;
}

const isImageMaterial = (m: HouseMaterial): boolean => m.kind !== 'memory' && !!m.sha
    && (/^image\//i.test(m.mime ?? '') || (!!m.file && /\.(png|jpe?g|gif|webp|heic|heif|tiff?|bmp)$/i.test(m.file)));

/**
 * A house's additions to its enlargement (spec 145 T32): the street view's links at its point, its pictures from its page
 * in the house page's order (the stored picture of the house, then the pictures from the web under a free
 * licence or for private use; the overviews of the town and the town's pictures are not the house), in the app then
 * the photos among its materials, and the pictures shown only as links.
 */
export function houseGalleryExtras(data: StromData, house: TreeHouse, research: HouseResearch | null, opts: GalleryExtrasOptions): GalleryExtras {
    const PT = getStringsForLang(opts.lang).houses.portrait;
    const file = opts.mode === 'file';
    const point = opts.point !== undefined ? opts.point : houseShownPoint(data, house, research);
    const street = housePanoramaLinksAt(point, opts.lang);
    const pictures: GalleryExtraPicture[] = [];
    const links: GalleryPictureLink[] = [];
    const skip = opts.skipSha?.toLowerCase() ?? null;
    const web = !file || opts.webPhotos !== false;
    const hidden = (im: HouseLookImage): boolean => file && !!im.private && opts.privatePictures === false;
    const credit = (im: HouseLookImage): string => hidden(im) ? PT.privateOnlyLink
        : [im.kind === 'map' ? PT.mapView : '', im.credit ?? '', im.private ? PT.privateUse : im.license ?? ''].filter(Boolean).join(' · ');
    const all = (research?.look?.images ?? []).filter(im => im.house !== false);
    const takenUrls = new Set(all.filter(isStoredHousePicture).map(im => im.url).filter((u): u is string => !!u));
    const seen = new Set<string>();
    for (const im of all) {
        const url = im.url ? safeHttpUrl(im.url) : null;
        if (isStoredHousePicture(im)) {
            const sha = im.sha.toLowerCase();
            if (sha === skip || seen.has(sha)) continue;
            seen.add(sha);
            const src = web && !hidden(im) && opts.stored ? opts.stored(sha) : null;
            if (src || (src === null && opts.pending && web && !hidden(im) && !!opts.stored)) {
                pictures.push({ src: src ?? null, caption: credit(im) || PT.housePhoto, ...(url ? { url } : {}) });
            } else if (url) links.push({ caption: credit(im) || PT.housePhoto, url });
            continue;
        }
        // As the house page: a picture from the web only with a free licence or for private use, an address taken over not twice.
        if (!url || !(im.license || im.private) || takenUrls.has(url) || seen.has(url)) continue;
        seen.add(url);
        const src = web && !hidden(im) ? pictureSrc(url) : null;
        if (src) pictures.push({ src, caption: credit(im), url });
        else links.push({ caption: credit(im), url });
    }
    if (!file && opts.material) {
        for (const m of research?.materials ?? []) {
            if (!isImageMaterial(m)) continue;
            const sha = m.sha!.toLowerCase();
            if (sha === skip || seen.has(sha)) continue;
            seen.add(sha);
            const src = opts.material(sha);
            if (!src && !opts.pending) continue;
            pictures.push({ src: src ?? null, caption: m.title || m.file || getStringsForLang(opts.lang).houses.matKind.photo });
        }
    }
    return { street, pictures, links };
}

/** What an output knows for its houses' additions (one per output). */
export interface GalleryOutputExtrasInput {
    lang: Language;
    now: Date;
    /** The output's judge of the living (housePrivacyContext of its tree); none: built from `data`. */
    ctx?: HousePrivacyContext;
    /** "House location and map" of the output (spec 145 T10): false leaves the street view out. */
    location?: boolean;
    webPhotos?: boolean;
    privatePictures?: boolean;
    stored?: (sha: string) => string | null;
    /**
     * The house's people as the whole tree knows them (a protected tree's house may not name its living, as an
     * output with them left out or without their facts); none: the house's own.
     */
    people?: readonly PersonId[];
}

/**
 * A house's additions in an output (K32.2–K32.4): none where living people of the tree lived (the house's privacy,
 * house-privacy.ts), the street view only at the location the output may show (houseOutputFilter: hidden by hand or by
 * the output's choice, none), the pictures by the output's choices as its house page shows them.
 */
export function houseGalleryOutputExtras(data: StromData, house: TreeHouse, research: HouseResearch | null, o: GalleryOutputExtrasInput): GalleryExtras {
    const ctx = o.ctx ?? housePrivacyContext(data, o.now);
    if ([...house.personIds, ...(o.people ?? [])].some(id => ctx.living(id))) return NO_GALLERY_EXTRAS;
    const out = houseOutputFilter(house, research, data, o.now, ctx, o.location === false ? { location: false } : {});
    return houseGalleryExtras(data, house, research, {
        lang: o.lang, mode: 'file', point: out.location,
        ...(o.webPhotos === false ? { webPhotos: false } : {}),
        ...(o.privatePictures === false ? { privatePictures: false } : {}),
        ...(o.stored ? { stored: o.stored } : {}),
    });
}
