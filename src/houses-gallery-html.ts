/**
 * The house gallery's page as HTML (spec 145 T29 §1, §8): one article for the app's page, the family pages' page
 * and the saved file, and the file's enlargements (`.pp-lb`, one per house). Pure functions, no DOM.
 */

import type { HouseId } from './types.js';
import { getStringsForLang, type Language } from './strings.js';
import { imageAddrAttr, remoteThumbSha } from './image-ref.js';
import { housePortraitCredit, houseStreetLinksHtml } from './house-page.js';
import { pictureHost } from './house-portrait-candidates.js';
import type { GalleryExtraPicture, GalleryExtras } from './houses-gallery-extras.js';
import { createdWithStromHtml, personPageDocumentShell } from './person-page.js';
import { formatFlexDate } from './dates.js';
import { safeFileName, asciiSlug } from './filenames.js';
import { HOUSE_PAGE_FILE_TOKENS, HOUSE_PAGE_CSS } from './house-page-css.js';
import { HOUSES_GALLERY_CSS } from './houses-gallery-css.js';
import type { GalleryItem, GalleryModel } from './houses-gallery.js';

function esc(text: string): string {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export interface GalleryHtmlOptions {
    lang: Language;
    /** The app's page (buttons) or a file's (anchors to its enlargements). */
    mode: 'app' | 'file';
    /** The hero's heading: the tree's name, or the town of one town's gallery. */
    name: string;
    /** One town's gallery: its lede counts the town's houses ("10 of 14 houses with a picture"). */
    town?: boolean;
    /** The app: the lines of the houses without a picture; `walk`: "Go through the town's houses" where it can be done. */
    missing?: { walk: boolean };
    /** A file: the prefix of the enlargements' ids (`<anchor>--obr-N`). */
    anchor?: string;
    /** A file: the house's number as a link to its page (HTML), none: plain text. */
    houseLink?: (item: GalleryItem, labelHtml: string) => string | null;
    /** A file: the address of the house's page for its enlargement ("House page ›"); none: no such link. */
    housePageHref?: (item: GalleryItem) => string | null;
    /** A file: where an enlargement's Close goes (`#…`). */
    closeHref?: string;
    /**
     * The app: a house's open hypotheses of the family (spec 145 T34), its tile's "maybe family N"; never in a file
     * (no hypothesis goes out).
     */
    family?: (id: HouseId) => number;
    /** The app: the house whose tile is selected (Linka). */
    selected?: HouseId | null;
    /** The app: a ⋯ on every tile (spec 191 §3), where something can be done with the house from it. */
    more?: boolean;
    /** The app: the symbols of the lists that highlight a house (spec 191 §6), under its name; '' none. */
    syms?: (id: HouseId) => string;
    /** The app: what an empty gallery shows under its hero (§9). */
    emptyHtml?: string;
    /** A family pages' file: a picture as the set's image (its registry), none: an `<img>` with its address. */
    image?: (src: string, alt: string, cls: 'pp-gal-img' | 'pp-lb-img') => string;
}

/** The town sections' ids, in the gallery's order. */
export function galleryTownId(index: number): string {
    return `hg-t-${index + 1}`;
}

/** The contents' items (the app's page from three towns): the towns. */
export function galleryTocItems(model: GalleryModel): { id: string; label: string }[] {
    return model.towns.map((t, i) => ({ id: galleryTownId(i), label: t.town }));
}

/** The little house printed in the place of a picture only the research has (spec 145 T38). */
const PRINT_HOUSE = '<span class="hg-print-house hg-print-only" aria-hidden="true"><svg viewBox="0 0 16 16" width="44" height="44" focusable="false">'
    + '<path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h8V6.5M6.75 13V9.75h2.5V13" fill="none" stroke="currentColor" stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';

/** The tile shows the research's picture, no portrait of the tree: on the screen only, never printed. */
function researchOnly(it: GalleryItem): boolean {
    return !!remoteThumbSha(it.src);
}

/** A line whose counts differ in print, where the research's pictures are not ('' : no such line there). */
function screenOrPrint(screen: string, print: string): string {
    if (screen === print) return esc(screen);
    return (screen ? `<span class="hg-screen-only">${esc(screen)}</span>` : '') + (print ? `<span class="hg-print-only">${esc(print)}</span>` : '');
}

function captionHtml(it: GalleryItem, o: GalleryHtmlOptions): string {
    const G = getStringsForLang(o.lang).houses;
    const title = [it.label, it.name].filter(Boolean).join(' · ');
    const label = esc(it.label);
    const num = (o.mode === 'file' && o.houseLink?.(it, label)) || `<b>${label}</b>`;
    const name = it.name ? ` · <span class="hg-hn">${esc(it.name)}</span>` : '';
    const fam = o.mode === 'app' && o.family ? o.family(it.id) : 0;
    const tags = (it.view === 'map' ? `<span class="house-tag">${esc(G.portrait.mapView)}</span>` : '')
        + (fam > 0 ? `<span class="house-tag house-tag--family" title="${esc(G.page.familySummary(fam))}">${esc(G.familyTag(fam))}</span>` : '');
    const syms = o.mode === 'app' ? o.syms?.(it.id) ?? '' : '';
    const sub = syms || tags ? `<span class="pp-gal-sub">${syms}${tags}</span>` : '';
    // The app: the name is a link to the house's page (1221); the picture above it enlarges.
    const cap = o.mode === 'app'
        ? `<a class="hg-page" href="#" data-house="${esc(it.id)}" aria-label="${esc(G.gallery.pageOf(title))}">${num}${name}</a>`
        : `${num}${name}`;
    const more = o.mode === 'app' && o.more
        ? `<button type="button" class="hg-more" data-house="${esc(it.id)}" aria-haspopup="menu" aria-label="${esc(G.rowMenu(it.label))}">⋯</button>` : '';
    return `<figcaption${more ? ' class="has-more"' : ''}><span class="pp-gal-cap" title="${esc(title)}">${cap}</span>${sub}${more}</figcaption>`;
}

/**
 * The gallery's article (§1): the hero, a section per town with its tiles, under each (the app) its houses without
 * a picture, and the towns without one at the end. An empty app gallery says so (§9).
 */
export function galleryArticleHtml(model: GalleryModel, o: GalleryHtmlOptions): string {
    const S = getStringsForLang(o.lang);
    const G = S.houses.gallery;
    const ledeOf = (count: number, towns: number): string => !count ? ''
        : o.town && model.towns[0] ? G.ledeTown(count, model.towns[0].all) : G.lede(count, towns);
    const printed = model.towns.map(t => t.items.filter(it => !researchOnly(it)).length);
    const lede = screenOrPrint(ledeOf(model.count, model.towns.length), ledeOf(printed.reduce((a, b) => a + b, 0), printed.filter(k => k > 0).length));
    const hero = `<header class="pp-sec hg-hero" id="hg-sec-top"><p class="pp-kicker">${esc(G.title)}</p>`
        + `<h1 class="pp-name">${esc(o.name)}</h1>${lede ? `<p class="hg-lede">${lede}</p>` : ''}</header>`;
    let n = 0;
    const towns = model.towns.map((t, ti) => {
        const tiles = t.items.map((it) => {
            n++;
            const alt = esc(it.title);
            const img = o.image ? o.image(it.src, it.title, 'pp-gal-img')
                : `<img class="pp-gal-img" ${imageAddrAttr(it.src)} alt="${alt}" loading="lazy" decoding="async">`;
            const aria = esc(G.zoom(it.title));
            const thumb = o.mode === 'app'
                ? `<button type="button" class="pp-gal-thumb" data-hg-i="${n - 1}" aria-label="${aria}">${img}${researchOnly(it) ? PRINT_HOUSE : ''}</button>`
                : `<a class="pp-gal-thumb" href="#${esc(o.anchor ?? 'hg')}--obr-${n}" aria-label="${aria}">${img}</a>`;
            const sel = o.selected === it.id ? ' is-selected' : '';
            return `<figure class="pp-gal-item pp-gal-item--house${researchOnly(it) ? ' hg-research-pic' : ''}${sel}" data-house="${esc(it.id)}">${thumb}${captionHtml(it, o)}</figure>`;
        }).join('');
        // In print the houses with the research's picture alone are without one.
        const noPic = t.missing + t.items.length - (printed[ti] ?? 0);
        const missing = o.missing && noPic > 0
            ? `<p class="hg-missing${t.missing > 0 ? '' : ' hg-print-only'}">${screenOrPrint(t.missing > 0 ? G.missing(t.missing) : '', G.missing(noPic))}${o.missing.walk && t.walkN > 0
                ? `<span class="hg-walk-w"> · <button type="button" class="pp-act hg-walk" data-town="${esc(t.townKey)}">${esc(S.houses.portrait.walk)}</button></span>` : ''}</p>`
            : '';
        return `<section class="pp-sec hp-sec hg-town" id="${galleryTownId(ti)}" aria-label="${esc(t.town)}" data-town="${esc(t.townKey)}">`
            + `<div class="pp-sec-head"><h2>${esc(t.town)} <span class="hg-town-n">· ${esc(G.townCount(t.all))}</span></h2></div>`
            + `<div class="pp-gal pp-gal--houses pp-wide">${tiles}</div>${missing}</section>`;
    }).join('');
    // "Other towns" only under towns shown: an empty gallery says only that no house has a picture (§9, N2 of the 1219 check).
    const rest = o.missing && model.count > 0 && model.restTowns > 0 ? `<p class="hg-missing hg-rest">${esc(G.restTowns(model.restTowns))}</p>` : '';
    const empty = !model.count ? o.emptyHtml ?? '' : '';
    return `<article class="pp hg" lang="${esc(o.lang)}">${hero}${empty}${towns}${rest}</article>`;
}

/** A link out (↗, a new window, no referrer). */
function outLinkHtml(url: string, text: string, cls = ''): string {
    return `<a${cls ? ` class="${cls}"` : ''} href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;
}

/**
 * The lines an enlargement adds under its caption (spec 145 T32): the street view's links, "More pictures (N)" (its
 * first picture: `moreHref`, the file; none: a button of the app, `data-hg-more`) and the pictures shown only as links.
 */
export function galleryExtrasLinesHtml(x: GalleryExtras | undefined, lang: Language, moreHref: string | null): string {
    if (!x) return '';
    const G = getStringsForLang(lang).houses.gallery;
    const street = x.street.length ? houseStreetLinksHtml(x.street, lang).replace('<p class="hps-links">', '<p class="hps-links hg-x-street">') : '';
    const n = x.pictures.length;
    const more = !n ? '' : moreHref
        ? `<p class="hg-x-more"><a class="pp-lb-nav hg-lb-more" href="${esc(moreHref)}">${esc(G.morePictures(n))}</a></p>`
        : `<p class="hg-x-more"><button type="button" class="mv-act hg-lb-more" data-hg-more>${esc(G.morePictures(n))}</button></p>`;
    const links = x.links.length
        ? `<p class="hg-x-links"><span class="hps-l">${esc(G.pictureLinks)}</span>`
            + x.links.map(l => `<span class="hg-x-link">${l.caption ? `${esc(l.caption)} · ` : ''}${outLinkHtml(l.url, pictureHost(l.url))}</span>`)
                .join('<span class="hps-sep" aria-hidden="true">·</span>')
            + '</p>'
        : '';
    return street || more || links ? `<div class="hg-x">${street}${more}${links}</div>` : '';
}

/** An extra picture's caption with its source (↗): "author · licence · Source: host ↗". */
export function galleryExtraCaptionHtml(pic: GalleryExtraPicture, lang: Language): string {
    const PT = getStringsForLang(lang).houses.portrait;
    const link = pic.url ? outLinkHtml(pic.url, PT.source(pictureHost(pic.url)).replace(/\s*↗$/, '')) : '';
    return [pic.caption ? esc(pic.caption) : '', link].filter(Boolean).join(' · ');
}

/**
 * The enlargements of a file (§8): one per house in the grid's order, ←/→ through all of them; a house with more
 * pictures (spec 145 T32) has one more per picture after its own (`<anchor>--obr-N-K`), → from the last one on to the
 * next house, ← from the first one back to the house's.
 */
export function galleryLightboxesHtml(model: GalleryModel, o: GalleryHtmlOptions): string {
    const S = getStringsForLang(o.lang);
    const P = S.personPage;
    const G = S.houses.gallery;
    const items = model.towns.flatMap(t => t.items);
    const m = items.length;
    const anchor = esc(o.anchor ?? 'hg');
    const close = `<a class="pp-lb-close" href="${esc(o.closeHref ?? '#hg-sec-top')}" data-pp-lb="close">${esc(P.gal.closeZoom)}</a>`;
    const nav = (href: string, dir: 'prev' | 'next'): string =>
        `<a class="pp-lb-nav" href="#${href}" data-pp-lb="${dir}">${esc(dir === 'prev' ? P.gal.prev : P.gal.next)}</a>`;
    return items.map((it, i) => {
        const n = i + 1;
        const pics = it.extras?.pictures ?? [];
        const prev = n > 1 ? nav(`${anchor}--obr-${n - 1}`, 'prev') : '';
        const nextHref = n < m ? `${anchor}--obr-${n + 1}` : '';
        const next = nextHref ? nav(nextHref, 'next') : '';
        const href = o.housePageHref?.(it);
        const page = href ? `<a class="pp-lb-nav hg-lb-page" href="${esc(href)}">${esc(S.houses.page.open)}</a>` : '';
        const cap = [it.title, it.name ? G.quoted(it.name) : '', housePortraitCredit(it.source, o.lang)].filter(Boolean).join(' · ');
        const house = `<div class="pp-lb hg-lb" id="${anchor}--obr-${n}" role="dialog" aria-label="${esc(it.title)}">`
            + `<div class="pp-lb-top"><span class="pp-lb-count">${esc(P.gal.counter(n, m))}</span>${close}</div>`
            + (o.image ? o.image(it.src, it.title, 'pp-lb-img') : `<img class="pp-lb-img" ${imageAddrAttr(it.src)} alt="${esc(it.title)}">`)
            + `<div class="pp-lb-foot"><div class="hg-lb-text"><span class="pp-lb-cap">${esc(cap)}</span>`
            + `${galleryExtrasLinesHtml(it.extras, o.lang, pics.length ? `#${anchor}--obr-${n}-1` : null)}</div>`
            + `<span class="pp-lb-navs">${prev}${next}${page}</span></div></div>`;
        const more = pics.map((pic, k) => {
            const id = `${anchor}--obr-${n}-${k + 1}`;
            const back = nav(k > 0 ? `${anchor}--obr-${n}-${k}` : `${anchor}--obr-${n}`, 'prev');
            const fwd = k + 1 < pics.length ? nav(`${anchor}--obr-${n}-${k + 2}`, 'next') : next;
            const alt = `${it.title} · ${G.picturePos(k + 1, pics.length)}`;
            const src = pic.src ?? '';
            const img = o.image && src.startsWith('data:') ? o.image(src, alt, 'pp-lb-img')
                : src.startsWith('data:') ? `<img class="pp-lb-img" ${imageAddrAttr(src)} alt="${esc(alt)}">`
                    : `<img class="pp-lb-img hg-lb-web" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
            const capHtml = galleryExtraCaptionHtml(pic, o.lang);
            return `<div class="pp-lb hg-lb hg-lb--more" id="${id}" role="dialog" aria-label="${esc(alt)}">`
                + `<div class="pp-lb-top"><span class="pp-lb-count">${esc(`${P.gal.counter(n, m)} · ${G.picturePos(k + 1, pics.length)}`)}</span>${close}</div>`
                + img
                + `<div class="pp-lb-foot"><div class="hg-lb-text"><span class="pp-lb-cap"><b class="hg-lb-of">${esc(it.title)}</b>${capHtml ? ` · ${capHtml}` : ''}</span></div>`
                + `<span class="pp-lb-navs">${back}${fwd}${page}</span></div></div>`;
        }).join('');
        return house + more;
    }).join('');
}

/**
 * Swiping through an open enlargement of a file (§8): a horizontal move of at least 50 px, clearly more across than
 * down, clicks its ‹ or ›, as the app's viewer does.
 */
export const GALLERY_SWIPE_SCRIPT = `(function(){var d=document,x=0,y=0,box=null;
d.addEventListener('touchstart',function(e){var t=e.target;box=t&&t.closest?t.closest('.pp-lb'):null;if(!box||e.touches.length!==1){box=null;return}x=e.touches[0].clientX;y=e.touches[0].clientY},{passive:true});
d.addEventListener('touchend',function(e){if(!box)return;var b=box;box=null;var c=e.changedTouches[0];if(!c)return;var dx=c.clientX-x,dy=c.clientY-y;
if(Math.abs(dx)<50||Math.abs(dx)<=1.5*Math.abs(dy))return;var l=b.querySelector('[data-pp-lb="'+(dx<0?'next':'prev')+'"]');if(l)l.click()},{passive:true});
})();`;

/**
 * The saved gallery (§5, O3): one self-contained file with the gallery and its enlargements, without links to the
 * house pages (they are not in it). `model` from `galleryOutputModel` (whole pictures, the output's rules).
 */
export function buildHousesGalleryDocument(model: GalleryModel, opts: { lang: Language; name: string; town?: boolean; now: Date; fontCss?: string }): string {
    const o: GalleryHtmlOptions = { lang: opts.lang, mode: 'file', name: opts.name, anchor: 'hg', closeHref: '#hg-sec-top', ...(opts.town ? { town: true } : {}) };
    const d = opts.now;
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const foot = `<footer class="pp-foot">${createdWithStromHtml(opts.lang, formatFlexDate(iso, opts.lang))}</footer>`;
    const article = galleryArticleHtml(model, o).replace(/<\/article>$/, `${foot}</article>`);
    const title = `${getStringsForLang(opts.lang).houses.gallery.title} · ${opts.name}`;
    return personPageDocumentShell(opts.lang, title, article, opts.fontCss ?? '', '', {
        css: HOUSE_PAGE_FILE_TOKENS + HOUSE_PAGE_CSS + HOUSES_GALLERY_CSS,
        afterMain: galleryLightboxesHtml(model, o),
        script: GALLERY_SWIPE_SCRIPT,
    });
}

/** "galerie-domu-lomnava.html" (the tree's or the town's name). */
export function housesGalleryFileName(lang: Language, name: string): string {
    const stem = getStringsForLang(lang).houses.gallery.fileName;
    return `${safeFileName([stem, asciiSlug(name)].filter(Boolean).join('-'), stem)}.html`;
}
