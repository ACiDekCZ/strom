/**
 * What the slideshow draws (spec 056 §4, §5, §8): the opening slide, a stop,
 * the end, and the change from one to the next. slideshow.ts decides what is
 * shown and when; here is only how it looks.
 *
 * A stop is a StopView made by stopView() from the whitelisted stop
 * (src/slideshow-stop.ts). Another kind of stop adds its case there and its
 * own `.sst-<kind>` rules in index.html; the change (`show`), the fitting and
 * the detail that comes later are shared. The map of the houses is no part of
 * a slide: it lies under the stage and flies between them (slideshow-map.ts).
 */

import { joinAnd, strings, type Language } from '../strings.js';
import { escapeHtml } from '../merge/steps/context.js';
import { previewSource } from '../image-ref.js';
import { imgSrcAttr } from '../image-src.js';
import { factSentence } from '../slideshow-sentence.js';
import type { HouseStop, PersonExtra, PersonStop, PhotoFace, PhotoStop, SlideshowStop, StopFact, TimelinePoint } from '../slideshow-stop.js';
import { SLIDESHOW_TEMPO } from '../slideshow-tempo.js';
import { birthMapHtml } from './slideshow-outlines.js';
import { givenNamesOnly, pictureSize, placeNames, zoomView, type FrameBox, type Size } from '../slideshow-photo.js';

/** One picture of the show as HTML and the words a screen reader hears for it. */
export interface StopView {
    /** `person`, `photo`, `year`, `loading`, `intro`, `end`; also the class `sst-<kind>`. */
    kind: string;
    html: string;
    /** There is a detail that comes in later (`.sst-extra`). */
    extra: boolean;
    said: string;
}

/** The portrait's state: nothing to show, on its way, or there. */
export type StagePortrait = 'none' | 'loading' | 'ready';

const LONG_NAME = 28;
/** A title cut to fewer letters than this says nothing ("On …"): it is left out. */
const TITLE_LETTERS = 12;
/** The text gets smaller by these steps until it fits; after the last one the story loses lines. */
const FIT_STEPS = [1, 0.94, 0.88, 0.82, 0.76, 0.7];
/** Texts whose longest word is made to fit its line before it may be cut. */
const WORDS = '.sst-kicker, .sst-places, .sst-story, .sst-sentence, .sst-birth-dot span, .sst-photo-title, .sst-under, .sst-house-label, .sst-house-town, '
    + '.sst-house-title, .sst-house-place, .sst-house-old, .sst-family-name, .sst-born-here';

const lineCount = (el: HTMLElement): number => Math.round(el.offsetHeight / (parseFloat(getComputedStyle(el).lineHeight) || 1));
const wide = (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth + 1;

/** Make a text smaller until `fits`, at most to `least` of its size; false: it does not fit even so. */
function shrink(el: HTMLElement, least: number, fits: () => boolean): boolean {
    el.style.removeProperty('font-size');
    if (fits()) return true;
    const size = parseFloat(getComputedStyle(el).fontSize);
    for (let k = 95; k >= least * 100; k -= 5) {
        el.style.fontSize = `${(size * k / 100).toFixed(2)}px`;
        if (fits()) return true;
    }
    return false;
}

/** No word cut while it can be smaller; one too long even so is cut at its full size. */
function fitWords(root: Element): void {
    for (const el of root.querySelectorAll<HTMLElement>(WORDS)) {
        el.classList.remove('is-cut');
        if (shrink(el, 0.5, () => !wide(el))) continue;
        el.style.removeProperty('font-size');
        el.classList.add('is-cut');
    }
}

/** The slide's name smaller until it stands on `lines` lines with no word over the edge. */
function fitName(slide: HTMLElement, name: HTMLElement, lines: number): void {
    slide.style.setProperty('--name-fit', '1');
    for (let k = 1; k > 0.45 && (lineCount(name) > lines || wide(name)); k -= 0.08) slide.style.setProperty('--name-fit', k.toFixed(2));
}

/** A house's number on one line, smaller where it must be; a long street on two, broken between words, the number whole. */
function fitNumber(root: Element): void {
    for (const el of root.querySelectorAll<HTMLElement>('.sst-house-number, .sst-house-no')) {
        el.classList.remove('is-two', 'is-cut');
        if (shrink(el, el.classList.contains('sst-house-no') ? 0.7 : 0.5, () => !wide(el))) continue;
        el.classList.add('is-two');
        if (shrink(el, 0.25, () => !wide(el) && lineCount(el) <= 2)) continue;
        el.classList.add('is-cut');
        shrink(el, 0.25, () => !wide(el) && lineCount(el) <= 2);
    }
}

const line = (cls: string, text: string | undefined, tag = 'div'): string => (text ? `<${tag} class="${cls}">${escapeHtml(text)}</${tag}>` : '');

// ==================== PERSON ====================

/** "1868 – 1940", "* 1868", "† 1940", or nothing. */
export function lifeYears(birth?: StopFact, death?: StopFact): string {
    const [from, to] = [birth?.year, death?.year];
    return from && to ? `${from} – ${to}` : from ? `* ${from}` : to ? `† ${to}` : '';
}

/** The places on one line, or each on its own and then without the dot between (fitPlaces): a line never ends inside a place that would fit. */
function placesHtml(birth?: StopFact, death?: StopFact): string {
    const places = [birth?.place && `* ${birth.place}`, death?.place && `† ${death.place}`].filter((p): p is string => !!p);
    return places.length ? `<div class="sst-places">${places
        .map((p, i) => `<span>${escapeHtml(p)}${i < places.length - 1 ? '<i>\u00a0·</i>' : ''}</span>`).join(' ')}</div>` : '';
}

/** The portrait's place; `loading` keeps it with three quiet dots until the picture comes. */
export function portraitHtml(src: string | undefined, state: StagePortrait): string {
    if (state === 'none' || (state === 'ready' && !src)) return '';
    return `<div class="sst-portrait">${state === 'loading' ? '<span class="sst-dots" aria-hidden="true"><i></i><i></i><i></i></span>'
        : `<img ${imgSrcAttr(src!)} alt="" decoding="async">`}</div>`;
}

/** Under a further photo: a long title gives way, the year stays (fitTitles). */
function moreTitle(title?: string, year?: string): string {
    return title || year ? `<figcaption class="sst-more-title">${line('', title, 'span')}${year ? `<span>${title ? '<i>\u00a0· </i>' : ''}${escapeHtml(year)}</span>` : ''}</figcaption>` : '';
}

/** A life's time axis: the points lie by their years, but never so close that their words would meet. */
export function timelineHtml(points: readonly TimelinePoint[]): string {
    const words = strings.slideshow.axis;
    const n = points.length, gap = Math.min(24, 100 / n);
    const [from, to] = [points[0].at, points[n - 1].at];
    const places = points.map(p => (to > from ? gap / 2 + (100 - gap) * (p.at - from) / (to - from) : gap / 2));
    for (let i = 1; i < n; i++) places[i] = Math.max(places[i], places[i - 1] + gap);
    for (let i = n - 1, most = 100 - gap / 2; i >= 0; i--) {
        places[i] = Math.min(places[i], most);
        most = places[i] - gap;
    }
    return `<div class="sst-life">${points.map((p, i) => `<div class="sst-life-point" style="left:${(places[i] - gap / 2).toFixed(1)}%;width:${gap.toFixed(1)}%">`
        + `<b>${escapeHtml(p.year)}</b><i></i><span>${escapeHtml(p.what === 'children' ? words.children(p.children ?? 0) : words[p.what])}</span></div>`).join('')}</div>`;
}

/**
 * A house's number: words that do not break, the one with the number together with a short word before it ("čp. 16").
 * A line breaks only between them, and only once it cannot be made small enough for one (fitNumber).
 */
function numberHtml(cls: string, number: string, name = ''): string {
    const words = [...number.split(/\s+/), ...name.split(/\s+/)].filter(Boolean);
    const parts: string[] = [];
    for (const w of words) {
        const last = parts[parts.length - 1];
        if (/\d/.test(w) && last && /^\p{L}{1,4}\.$/u.test(last)) parts[parts.length - 1] = `${last} ${w}`;
        else parts.push(w);
    }
    if (parts.length < 2) return line(cls, parts[0]);
    return `<div class="${cls}">${parts.map(p => `<span class="sst-w${/\d/.test(p) ? ' is-no' : ''}">${escapeHtml(p)}</span>`).join(' ')}</div>`;
}

/** The detail as HTML; '' for one this version does not draw, so no place is kept for it. */
function extraHtml(extra: PersonExtra | undefined, stop: PersonStop, fine: boolean): string {
    const pic = (src: string): string => imgSrcAttr(fine ? src : previewSource(src));
    switch (extra?.kind) {
        case 'morePhotos':
            return extra.photos.slice(0, 2).map(p => `<figure class="sst-more"><img ${pic(p.src)} alt="" decoding="async">`
                + `${moreTitle(p.title, p.year)}</figure>`).join('');
        case 'house':
            return `<div class="sst-house-line">${extra.picture ? `<img ${pic(extra.picture.src)} alt="" decoding="async">` : ''}<div>`
                + line('sst-house-label', strings.slideshow.livedIn(stop.sex))
                + numberHtml('sst-house-no', extra.number, extra.houseName)
                + `${line('sst-house-town', extra.town)}</div></div>`;
        case 'birthMap': return birthMapHtml(extra);
        case 'registerEntry': return `<img class="sst-entry" ${pic(extra.src)} alt="" decoding="async">`;
        case 'timeline': return timelineHtml(extra.points);
        default: return '';
    }
}

function personView(stop: PersonStop, lang: Language, portrait: StagePortrait, fine: boolean): StopView {
    const years = lifeYears(stop.birth, stop.death);
    const sentence = stop.story ? '' : factSentence(stop, lang);
    const told = stop.story || sentence;
    const pic = portraitHtml(stop.portrait?.src, portrait);
    const detail = extraHtml(stop.extra, stop, fine);
    const extra = detail ? `<div class="sst-extra" data-extra="${stop.extra!.kind}">${detail}</div>` : '';
    const long = Array.from(stop.name).length > LONG_NAME;
    const text = line('sst-kicker', stop.kicker)
        + `<div class="sst-person-name${long ? ' is-long' : ''}">${escapeHtml(stop.name)}</div>`
        + line('sst-years', years) + placesHtml(stop.birth, stop.death)
        + (told ? '<div class="sst-rule"></div>' : '')
        + line('sst-story', stop.story) + line('sst-sentence', sentence);
    const cls = `sst-region${pic ? ' has-portrait' : ''}${extra ? ' has-extra' : ''}`;
    return {
        kind: 'person', extra: !!extra, said: [stop.name, years.replace(' – ', '–')].filter(Boolean).join(', '),
        html: `<div class="${cls}">${pic}<div class="sst-text">${text}${pic ? extra : ''}</div>${pic ? '' : extra}</div>`,
    };
}

// ==================== PHOTO ====================

/** At most so many people without a frame are named under a photo. */
const PEOPLE_MAX = 4;

function peopleLine(people: readonly string[], lang: Language): string {
    if (!people.length) return '';
    const s = strings.slideshow;
    const rest = people.length - PEOPLE_MAX;
    return s.inPhoto(rest > 0 ? `${people.slice(0, PEOPLE_MAX).join(', ')} ${s.andMore(rest)}`
        : joinAnd(lang, [...people]));
}

/** A photo without its picture: SlideshowStage.putPicture() puts it in and names its faces. The name of the file is never told. */
function photoView(stop: PhotoStop, lang: Language): StopView {
    const under = [peopleLine(stop.people, lang), stop.house].filter(Boolean).join(' · ');
    const title = line('sst-photo-title', stop.title, 'span') + line('sst-photo-date', stop.date, 'span');
    return {
        kind: 'photo', extra: false,
        said: [stop.title, stop.date, peopleLine([...stop.faces.map(f => f.name), ...stop.people], lang)].filter(Boolean).join(', '),
        html: `<div class="sst-region"><div class="sst-picture"><div class="sst-move"></div></div>`
            + `<div class="sst-caption">${title ? `<div class="sst-caption-line">${title}</div>` : ''}${line('sst-under', under)}</div></div>`,
    };
}

// ==================== HOUSE ====================

/** Who lived in the house: under each family one axis over the years of all of them, its first and last record marked. Nothing between the marks says it lived there all the time. */
function familiesHtml(stop: HouseStop): string {
    const s = strings.slideshow;
    const years = stop.families.flatMap(f => [f.from, f.to]).filter((y): y is number => y !== undefined);
    const [from, to] = [Math.min(...years), Math.max(...years)];
    const axis = years.length > 0 && to > from;
    const at = (year: number): string => (100 * (year - from) / (to - from)).toFixed(1);
    const rows = stop.families.map(f => {
        const known = f.from !== undefined && f.to !== undefined ? [f.from, f.to] as const : null;
        const marks = axis && known ? [...new Set(known.map(at))].map(x => `<i style="left:${x}%"></i>`).join('') : '';
        return `<div class="sst-family"><div class="sst-family-line">${line('sst-family-name', f.surname, 'span')}${line('sst-family-years', known ? s.records(...known) : '', 'span')}</div>`
            + `${marks ? `<div class="sst-axis" aria-hidden="true">${marks}</div>` : ''}</div>`;
    }).join('');
    const more = line('sst-more-families', stop.moreFamilies ? s.moreFamilies(stop.moreFamilies) : '');
    return rows ? `<div class="sst-families">${rows}${axis ? `<div class="sst-axis-years" aria-hidden="true"><span>${from}</span><span>${to}</span></div>` : ''}${more}</div>` : '';
}

/** A house over its map (slideshow-map.ts lies under the stage). Without a place there is no map to show: the slide has the plain ground. */
function houseView(stop: HouseStop, lang: Language): StopView {
    const s = strings.slideshow;
    const pic = stop.picture;
    const picture = pic ? `<div class="sst-extra sst-house-picture" data-extra="picture"><img ${imgSrcAttr(pic.src)} alt="" decoding="async">${line('sst-house-credit', pic.credit)}</div>` : '';
    const families = familiesHtml(stop);
    const told = stop.story ? line('sst-story', stop.story) : line('sst-born-here', stop.bornHere?.length ? s.bornHere(joinAnd(lang, [...stop.bornHere])) : '');
    const text = numberHtml('sst-house-number', stop.number) + line('sst-house-title', stop.houseName) + line('sst-house-place', stop.town)
        + line('sst-house-old', stop.olderNumbers.length ? s.formerly(stop.olderNumbers.join(', ')) : '')
        + (families || line('sst-family-years', stop.period ? s.records(stop.period.from, stop.period.to) : ''))
        + told;
    const cls = [!stop.location && 'has-no-map', !stop.location && !pic && 'is-bare', pic && 'has-picture'].filter(Boolean).join(' ');
    return {
        kind: 'house', extra: !!pic, said: [stop.number, stop.houseName, stop.town].filter(Boolean).join(', '),
        html: `<div class="sst-house-stop ${cls}"><div class="sst-region"><div class="sst-text">${text}</div></div>${picture}</div>`,
    };
}

/** A card with the year between two photos. */
export function yearView(year: string): StopView {
    return { kind: 'year', extra: false, said: year, html: `<div class="sst-region"><div class="sst-text">${line('sst-year', year)}<div class="sst-rule"></div></div></div>` };
}

/** Three quiet dots: the photo is still on its way. */
export function loadingView(): StopView {
    return { kind: 'loading', extra: false, said: '', html: '<span class="sst-dots is-in" aria-hidden="true"><i></i><i></i><i></i></span>' };
}

/** A stop as it is drawn. `fine` = its small pictures need more than a preview's pixels. */
export function stopView(stop: SlideshowStop, o: { lang: Language; portrait: StagePortrait; fine?: boolean }): StopView {
    return stop.kind === 'person' ? personView(stop, o.lang, o.portrait, !!o.fine) : stop.kind === 'photo' ? photoView(stop, o.lang) : houseView(stop, o.lang);
}

// ==================== OPENING SLIDE AND END ====================

/**
 * "1787–1940" over what the show tells (nobody living), or '' when fewer than
 * a third of the stops have a year: two dated people of fifty say nothing.
 */
export function shownYears(stops: Iterable<SlideshowStop>): string {
    let all = 0, dated = 0, from = Infinity, to = -Infinity;
    for (const stop of stops) {
        all++;
        if (stop.kind === 'person' && stop.living) continue;
        const years = stop.kind === 'photo' ? (stop.year === undefined ? [] : [stop.year])
            : stop.kind === 'house' ? (stop.period ? [stop.period.from, stop.period.to] : []) : [stop.birth?.year, stop.death?.year].flatMap(y => (y?.match(/\d{3,4}/g) ?? []).map(Number));
        if (!years.length) continue;
        dated++;
        from = Math.min(from, ...years);
        to = Math.max(to, ...years);
    }
    return !dated || dated * 3 < all ? '' : from === to ? `${from}` : `${from}–${to}`;
}

export function introView(title: string, count: string, years: string): StopView {
    const sub = [count, years].filter(Boolean).join(' · ');
    return {
        kind: 'intro', extra: false, said: `${title}, ${sub}`,
        html: `<div class="sst-region"><div class="sst-text">${line('sst-title', title)}${line('sst-sub', sub)}</div></div>`,
    };
}

export function endView(title: string, failed: number): StopView {
    const s = strings.slideshow;
    return {
        kind: 'end', extra: false, said: `${s.end}, ${title}`,
        html: `<div class="sst-region"><div class="sst-text">${line('sst-kicker', s.end)}${line('sst-title', title)}`
            + `<div class="sst-end-buttons"><button type="button" class="sst-again">${escapeHtml(s.again)}</button>`
            + `<button type="button" class="sst-close">${escapeHtml(s.close)}</button></div>`
            + `${failed ? line('sst-failed', s.notLoaded(failed)) : ''}</div></div>`,
    };
}

// ==================== PROGRESS ====================

const MOST_PIECES = 60;

/** The progress line: a piece for each stop, over 60 one line; nothing for a single stop. `done` counts the current one. */
export function progressHtml(done: number, all: number): string {
    if (all < 2) return '';
    if (all > MOST_PIECES) return `<span class="sst-bar"><i style="width:${(100 * done / all).toFixed(2)}%"></i></span>`;
    return Array.from({ length: all }, (_, i) => `<i${i < done ? ' class="is-done"' : ''}></i>`).join('');
}

// ==================== THE STAGE ====================

/** So far under a face (part of the picture's height) a name is read as that face's. */
const UNDER_FACE = 0.12;

interface PhotoOnStage {
    img: HTMLImageElement;
    /** What moves in a zoom: the picture with its names. */
    move: HTMLElement;
    faces: readonly PhotoFace[];
    labels: HTMLElement[];
    size: Size;
    named: PhotoFace[];
    zoom: FrameBox | null;
}

/** So long after it starts to come in a slide is still being laid out: a picture read ahead gets its place even without a flight before it. */
const SETTLED_MS = 200;

/**
 * The stage in the overlay. One slide stands on it; during a change the one
 * before it fades out above it. Everything older is gone from the page, and
 * its pictures with it.
 */
export class SlideshowStage {
    private slide: HTMLElement | null = null;
    /** Until when (performance.now) the change to the current slide runs. */
    private changing = 0;
    /** When the current slide starts to come in: until then it may still be redrawn unseen. */
    private seenAt = 0;
    private leaving: number | null = null;
    /** The photo standing now. */
    private photo: PhotoOnStage | null = null;

    constructor(private readonly host: HTMLElement, private readonly reduced: () => boolean) {}

    /** The last change still runs: what is asked for now is there at once, without a flight. */
    get hurried(): boolean { return performance.now() < this.changing; }

    /** The slide standing now (the one coming in, not the one fading out). */
    get current(): HTMLElement | null { return this.slide; }

    /**
     * Change to `view`: the old one fades out, then the new one comes in all
     * at once, `inAfter` ms from now (the flight between). Asked again before
     * the last change ended, the new one is there at once. `over` = it comes in
     * over the old one, which stands until it is covered (photos).
     */
    show(view: StopView, inAfter: number, over = false): void {
        const now = performance.now();
        const hurry = now < this.changing;
        this.dropOld();
        this.photo = null;
        const slide = document.createElement('div');
        slide.className = `sst-slide sst-${view.kind}`;
        slide.innerHTML = view.html;
        const old = this.slide;
        const delay = old && !hurry && !over && !this.reduced() ? inAfter : 0;
        const fade = hurry ? 0 : this.reduced() ? SLIDESHOW_TEMPO.reducedMs : SLIDESHOW_TEMPO.fadeInMs;
        if (old && !hurry && (over || !this.reduced())) {
            old.classList.add('is-out');
            old.setAttribute('aria-hidden', 'true');
            old.style.animation = over ? 'none' : `sst-out ${SLIDESHOW_TEMPO.fadeOutMs}ms ease both`;
            this.leaving = window.setTimeout(() => this.dropOld(), over ? fade : SLIDESHOW_TEMPO.fadeOutMs);
        } else old?.remove();
        if (fade) slide.style.animation = `sst-in ${fade}ms ease ${delay}ms both`;
        this.host.append(slide);
        this.slide = slide;
        const picture = slide.querySelector<HTMLImageElement>('.sst-house-picture > img');
        if (picture) this.frameHousePicture(picture);
        for (const img of slide.querySelectorAll('.sst-more img')) img.addEventListener('load', () => this.fitTitles());
        this.seenAt = now + delay;
        this.changing = now + delay + fade;
        this.fit();
        // A font this slide is the first to use comes after it was measured, and its lines are wider.
        if (document.fonts?.status === 'loading') void document.fonts.ready.then(() => { if (this.slide === slide) this.fit(); });
    }

    /** The detail comes in; `now` = without a fade (it is there with the text). */
    showExtra(atOnce = false): void {
        const el = this.slide?.querySelector<HTMLElement>('.sst-extra');
        if (!el || el.classList.contains('is-in')) return;
        el.classList.add('is-in');
        if (!atOnce) el.style.animation = `sst-in ${this.reduced() ? SLIDESHOW_TEMPO.reducedMs : SLIDESHOW_TEMPO.fadeOutMs}ms ease both`;
    }

    /** The picture of a house: its frame is never over twice its pixels; one that does not come leaves no frame. */
    private frameHousePicture(img: HTMLImageElement): void {
        const frame = img.parentElement!;
        const size = (): void => {
            if (img.naturalWidth) frame.style.setProperty('--most-w', `${Math.round(2 * Math.min(img.naturalWidth, img.naturalHeight * 1.5))}px`);
        };
        if (img.complete) size();
        img.addEventListener('load', size);
        img.addEventListener('error', () => {
            frame.parentElement?.classList.remove('has-picture');
            frame.remove();
        });
    }

    // ---- A photo ----

    /** The picture of the photo just shown, read and decoded; its faces wait without names. */
    putPicture(img: HTMLImageElement, faces: readonly PhotoFace[]): void {
        const move = this.slide?.querySelector<HTMLElement>('.sst-move');
        if (!move) return;
        const labels = faces.map(() => {
            const label = document.createElement('span');
            label.className = 'sst-face-name';
            return label;
        });
        move.replaceChildren(img, ...labels);
        this.photo = { img, move, faces, labels, size: { w: 0, h: 0 }, named: [], zoom: null };
        this.fit();
    }

    /** Name these faces and no others. */
    showNames(faces: readonly PhotoFace[]): void {
        if (!this.photo) return;
        this.photo.named = [...faces];
        this.placeLabels();
    }

    /** The faces there is a point in moving the picture to: enough pixels, and not large already. */
    zoomable<T extends FrameBox>(faces: readonly T[]): T[] {
        return faces.filter(f => this.viewOf(f));
    }

    /** Move the picture to a face, or back to the whole (null); `ms` = how long it takes. */
    zoomTo(face: FrameBox | null, ms: number): void {
        const photo = this.photo;
        if (!photo) return;
        photo.zoom = face;
        const view = face && this.viewOf(face);
        photo.move.style.setProperty('--move', `${ms}ms`);
        photo.move.style.setProperty('--zoom', String(view ? view.scale : 1));
        photo.move.style.transform = view ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})` : '';
    }

    private viewOf(face: FrameBox): { scale: number; x: number; y: number } | null {
        const photo = this.photo;
        return photo?.size.w ? zoomView(face, photo.size, { w: photo.img.naturalWidth, h: photo.img.naturalHeight }, devicePixelRatio) : null;
    }

    /** The picture whole and as large as its place and its pixels allow, the caption right under it. */
    private fitPhoto(photo: PhotoOnStage): void {
        const box = photo.move.parentElement!;
        const region = box.parentElement!;
        const caption = region.querySelector<HTMLElement>('.sst-caption')!;
        fitWords(caption);
        const css = getComputedStyle(region);
        const most = parseFloat(css.getPropertyValue('--most-high')) || 100;
        const height = Math.min(region.clientHeight - caption.offsetHeight - (parseFloat(css.rowGap) || 0), window.innerHeight * most / 100);
        const place = { w: region.clientWidth, h: Math.max(1, height) };
        photo.size = pictureSize({ w: photo.img.naturalWidth, h: photo.img.naturalHeight }, place, devicePixelRatio);
        box.style.width = `${photo.size.w}px`;
        box.style.height = `${photo.size.h}px`;
        box.style.marginTop = `${Math.max(0, Math.round((place.h - photo.size.h) / 2))}px`;
        this.placeLabels();
        this.zoomTo(photo.zoom, 0);
    }

    /** The names at their faces; where a whole name would stand at somebody else's face, the given ones. */
    private placeLabels(): void {
        const photo = this.photo;
        if (!photo?.size.w) return;
        const { faces, labels, named, size } = photo;
        const shown = faces.flatMap((f, i) => (named.includes(f) ? [i] : []));
        const place = (given: boolean): boolean => {
            for (const i of shown) {
                const { name, given: first, age } = faces[i];
                const said = given ? first : name;
                labels[i].textContent = age ? strings.slideshow.photoAge(said, age.years, age.approx) : said;
            }
            const sizes = shown.map(i => ({ w: labels[i].offsetWidth, h: labels[i].offsetHeight }));
            const at = placeNames(shown.map(i => faces[i]), sizes, size, shown.length > 2);
            shown.forEach((i, k) => {
                labels[i].style.left = `${at[k].left}px`;
                labels[i].style.top = `${at[k].top}px`;
            });
            // A label over or right under somebody else's face would name the wrong person.
            return !shown.some((i, k) => faces.some((f, j) => {
                const [x, top, low] = [(f.x + f.w / 2) * size.w, f.y * size.h, (f.y + f.h + UNDER_FACE) * size.h];
                return j !== i && x > at[k].left && x < at[k].left + sizes[k].w && low > at[k].top && top < at[k].top + sizes[k].h;
            }));
        };
        if (givenNamesOnly(faces, size.w) || !place(false)) place(true);
        labels.forEach((label, i) => label.classList.toggle('is-in', shown.includes(i)));
    }

    /** Put the portrait drawn large in the small one's place, unless the slide is already being seen (nothing changes under the eyes). */
    putSharpPortrait(canvas: HTMLCanvasElement): boolean {
        const place = this.slide?.querySelector<HTMLElement>('.sst-portrait');
        if (!place || performance.now() > this.seenAt + SETTLED_MS) return false;
        place.replaceChildren(canvas);
        place.classList.add('is-sharp');
        this.fit();
        return true;
    }

    /** The awaited portrait came (`src`) or never will: its place gets the picture, or is given up. */
    settlePortrait(src: string | null): void {
        const place = this.slide?.querySelector<HTMLElement>('.sst-portrait');
        if (!place?.querySelector('.sst-dots')) return;
        if (src) {
            place.outerHTML = portraitHtml(src, 'ready');
            return;
        }
        const region = place.parentElement;
        place.remove();
        region?.classList.remove('has-portrait');
        const extra = region?.querySelector('.sst-text > .sst-extra');
        if (region && extra) region.append(extra);
        this.fit();
    }

    /** The titles under further photos: whole, or cut where enough of them is left; otherwise only the year. */
    private fitTitles(): void {
        for (const line of this.slide?.querySelectorAll<HTMLElement>('.sst-more-title') ?? []) {
            line.classList.remove('is-short');
            const title = line.querySelector<HTMLElement>('span')!;
            if (title.scrollWidth <= title.clientWidth) continue;
            const seen = Array.from(title.textContent ?? '').length * title.clientWidth / title.scrollWidth;
            line.classList.toggle('is-short', seen < TITLE_LETTERS);
        }
    }

    /** Places on two lines need no dot between them. */
    private fitPlaces(): void {
        const places = this.slide?.querySelector<HTMLElement>('.sst-places');
        const [first, second] = places?.children ?? [];
        if (places && second) places.classList.toggle('is-apart', (second as HTMLElement).offsetTop > (first as HTMLElement).offsetTop);
    }

    /**
     * Make the slide fit its place: a name of at most two lines, then all of
     * it smaller, at last a shorter story. Measured, so it holds for every
     * language, name and screen.
     */
    fit(): void {
        if (this.photo) {
            this.fitPhoto(this.photo);
            return;
        }
        this.fitText();
        this.fitPlaces();
        this.fitTitles();
    }

    private fitText(): void {
        const slide = this.slide;
        const region = slide?.querySelector<HTMLElement>('.sst-region');
        if (!slide || !region) return;
        const story = slide.querySelector<HTMLElement>('.sst-story, .sst-sentence, .sst-born-here');
        const name = slide.querySelector<HTMLElement>('.sst-person-name, .sst-title, .sst-house-title');
        story?.style.removeProperty('-webkit-line-clamp');
        // A detail in a band of its own lies under the region: only the text has to fit in that one.
        const band = region.querySelector<HTMLElement>(':scope > .sst-extra');
        const box = band && getComputedStyle(band).position === 'absolute' ? region.querySelector<HTMLElement>('.sst-text')! : region;
        const over = (): boolean => Math.max(box.offsetHeight, box.scrollHeight) > region.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1;
        for (const step of FIT_STEPS) {
            slide.style.setProperty('--fit', String(step));
            name?.classList.remove('is-cut');
            if (name) fitName(slide, name, 2);
            // A word wider than the line even at the smallest (a long German compound): cut, larger again, on one line more.
            if (name && wide(name)) {
                name.classList.add('is-cut');
                fitName(slide, name, 3);
            }
            fitWords(slide);
            fitNumber(slide);
            if (!over()) return;
        }
        if (!story) return;
        for (let n = lineCount(story) - 1; n > 0 && over(); n--) story.style.setProperty('-webkit-line-clamp', String(n));
    }

    clear(): void {
        this.dropOld();
        this.slide = null;
        this.photo = null;
        this.changing = this.seenAt = 0;
        this.host.replaceChildren();
    }

    private dropOld(): void {
        if (this.leaving !== null) clearTimeout(this.leaving);
        this.leaving = null;
        for (const el of this.host.querySelectorAll('.sst-slide.is-out')) el.remove();
    }
}
