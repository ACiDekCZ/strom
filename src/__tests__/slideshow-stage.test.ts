/** The slides of the slideshow as HTML and the times inside a stop (spec 056 part 2). */

import { describe, expect, it } from 'vitest';
import { endView, introView, lifeYears, portraitHtml, progressHtml, shownYears, stopView, timelineHtml } from '../ui/slideshow-stage.js';
import { extraAt, SLIDESHOW_TEMPO, stopDuration, stopHold } from '../slideshow-tempo.js';
import type { SlideshowStop } from '../slideshow-stop.js';

const person = (o: object = {}): SlideshowStop => ({ kind: 'person', personId: 'p1', living: false, name: 'Yselda Fennick', ...o }) as unknown as SlideshowStop;
const html = (stop: SlideshowStop): string => stopView(stop, { lang: 'en', portrait: 'none' })!.html;

describe('times inside a stop', () => {
    it('holds the fades and the time it stands', () => {
        const stop = { kind: 'person' as const, birth: {} };
        expect(stopHold(stop, 'medium')).toBe(SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs + stopDuration(stop, 'medium'));
    });

    it('brings the detail in before the quiet end of every pace, or not at all', () => {
        const stop = { kind: 'person' as const, birth: {}, extra: {} };
        for (const pace of ['slow', 'medium', 'fast'] as const) {
            const at = extraAt(stop, pace);
            expect(at).not.toBeNull();
            expect(at! + SLIDESHOW_TEMPO.fadeOutMs).toBeLessThanOrEqual(stopHold(stop, pace) - SLIDESHOW_TEMPO.quietTailMs);
        }
        expect(extraAt({ kind: 'person', living: true }, 'medium')).toBeNull();
    });
});

describe('a stop of a person', () => {
    it('writes only the lines there is something for', () => {
        expect(html(person())).not.toMatch(/sst-(years|places|rule|story|sentence|kicker|portrait|extra)/);
        const rich = html(person({ birth: { year: '1834', place: 'Hollowmere' }, death: { year: '1901' }, story: 'She kept the mill.' }));
        expect(rich).toContain('1834 – 1901');
        expect(rich).toContain('* Hollowmere');
        expect(rich).toContain('sst-story');
        // The story stands instead of the sentence of the facts.
        expect(rich).not.toContain('sst-sentence');
    });

    it('escapes everything that comes from the tree', () => {
        const bad = '<img src=x onerror=1>';
        const out = html(person({
            name: bad, kicker: bad, story: bad, birth: { year: '1834', place: bad }, death: { year: '1901', place: bad },
            extra: { kind: 'morePhotos', photos: [{ id: 'm', src: 'data:image/png;base64,AA', title: bad, year: bad }] },
        }));
        expect(out).not.toContain('<img src=x');
    });

    it('draws the region of the birthplace with a border or a coast in it, its point and the town (K6.6)', () => {
        for (const [lat, lon] of [[49.5, 15.5], [52.3, 19.2], [51.2, 10.4], [39.1, -84.5], [-33.9, 151.2]]) {
            const view = stopView(person({ extra: { kind: 'birthMap', town: '<b>Hollowmere', lat, lon } }), { lang: 'en', portrait: 'none' })!;
            expect(view.extra).toBe(true);
            expect(view.html).toContain('data-extra="birthMap"');
            expect(view.html).toMatch(/<path class="sst-map-(border|coast|land)" d="M/);
            expect(view.html).toContain('&lt;b&gt;Hollowmere');
        }
    });

    it('draws the entry of a register as a picture without a word', () => {
        const out = html(person({ extra: { kind: 'registerEntry', src: 'data:image/png;base64,AA' } }));
        expect(out).toMatch(/<div class="sst-extra" data-extra="registerEntry"><img class="sst-entry" [^>]*alt=""[^>]*><\/div>/);
    });

    it('lays the points of a life by their years, never closer than their words need (K6.6)', () => {
        const points = (...years: number[]) => years.map(at => ({ what: 'wedding' as const, year: `${at}`, at }));
        const places = (...years: number[]) => [...timelineHtml(points(...years)).matchAll(/left:([\d.]+)%;width:([\d.]+)%/g)].map(m => [Number(m[1]) + Number(m[2]) / 2, Number(m[2])]);
        expect(places(1800, 1850, 1900).map(p => p[0])).toEqual([12, 50, 88]);
        for (const years of [[1800, 1801, 1802, 1803, 1900], [1800, 1897, 1898, 1899, 1900], [1850, 1850, 1850], [1800, 1801, 1899, 1900]]) {
            const at = places(...years);
            const gap = at[0][1];
            expect(at[0][0]).toBeGreaterThanOrEqual(gap / 2 - 0.1);
            expect(at[at.length - 1][0]).toBeLessThanOrEqual(100 - gap / 2 + 0.1);
            for (let i = 1; i < at.length; i++) expect(at[i][0] - at[i - 1][0]).toBeGreaterThanOrEqual(gap - 0.11);
        }
    });

    it('keeps no place for a detail this version does not know', () => {
        const view = stopView(person({ extra: { kind: 'later' } }), { lang: 'en', portrait: 'none' })!;
        expect(view.extra).toBe(false);
        expect(view.html).not.toContain('extra');
    });

    it('writes the years without a dash where one is missing', () => {
        expect(lifeYears({ year: '1868' }, { year: '1940' })).toBe('1868 – 1940');
        expect(lifeYears({ year: '1868' })).toBe('* 1868');
        expect(lifeYears(undefined, { year: '1940' })).toBe('† 1940');
        expect(lifeYears({ place: 'Hollowmere' })).toBe('');
    });

    it('leaves no empty frame for a portrait that is not there', () => {
        expect(portraitHtml(undefined, 'ready')).toBe('');
        expect(portraitHtml('data:image/png;base64,AA', 'none')).toBe('');
        expect(portraitHtml(undefined, 'loading')).toContain('sst-dots');
    });
});

describe('a stop of a house', () => {
    const house = (o: object = {}): SlideshowStop =>
        ({ kind: 'house', id: 'h1', number: 'No. 16', town: 'Hollowmere', olderNumbers: [], families: [], moreFamilies: 0, ...o }) as unknown as SlideshowStop;
    const view = (o: object = {}) => stopView(house(o), { lang: 'en', portrait: 'none' })!;

    it('the number is one piece with the short word before it; a street breaks only between its words (145 T38)', () => {
        expect(view({ number: 'čp. 12' }).html).toContain('<div class="sst-house-number">čp. 12</div>');
        expect(view({ number: 'Dlouhá ulice 318' }).html).toContain('<div class="sst-house-number"><span class="sst-w">Dlouhá</span> <span class="sst-w">ulice</span> <span class="sst-w is-no">318</span></div>');
        expect(view({ number: 'Ulice čp. 318/4' }).html).toContain('<span class="sst-w">Ulice</span> <span class="sst-w is-no">čp. 318/4</span>');
    });

    it('writes only the lines there is something for', () => {
        const bare = view();
        expect(bare.html).toContain('No. 16');
        expect(bare.html).toContain('Hollowmere');
        expect(bare.html).toContain('has-no-map');
        expect(bare.html).not.toMatch(/sst-(house-title|house-old|families|family-years|axis|story|born-here|extra|house-credit)/);
        expect(bare.extra).toBe(false);
        expect(view({ location: { lat: 1, lng: 2, exact: true } }).html).not.toContain('has-no-map');
    });

    it('the families have their years on one axis; one record is a point, one without a year has no mark', () => {
        const out = view({ families: [{ surname: 'Fennick', from: 1784, to: 1861 }, { surname: 'Thornby', from: 1861, to: 1861 }, { surname: 'Quill' }], moreFamilies: 2 }).html;
        expect(out.match(/class="sst-family"/g)).toHaveLength(3);
        expect(out.match(/class="sst-axis"/g)).toHaveLength(2);
        expect(out).toContain('<span>1784</span><span>1861</span>');
        expect(out).toContain('sst-more-families');
        // One year alone makes no axis.
        expect(view({ families: [{ surname: 'Quill', from: 1800, to: 1800 }] }).html).not.toContain('sst-axis');
    });

    it('without families the years of the records stand; the story goes before the births', () => {
        expect(view({ period: { from: 1784, to: 1861 } }).html).toContain('1784');
        const told = view({ story: 'A mill by the brook.', bornHere: ['Yselda'] }).html;
        expect(told).toContain('sst-story');
        expect(told).not.toContain('sst-born-here');
        expect(view({ bornHere: ['Yselda', 'Orrin'] }).html).toContain('sst-born-here');
    });

    it('the picture comes later with its credit, and everything of the tree is escaped', () => {
        const bad = '<img src=x onerror=1>';
        const out = view({
            number: bad, houseName: bad, town: bad, olderNumbers: [bad], story: bad, families: [{ surname: bad, from: 1, to: 2 }],
            picture: { src: 'data:image/png;base64,AA', credit: bad },
        });
        expect(out.extra).toBe(true);
        expect(out.html).toContain('sst-house-credit');
        expect(out.html).not.toContain('<img src=x');
        expect(view({ bornHere: [bad] }).html).not.toContain('<img src=x');
    });
});

describe('a stop of a photo', () => {
    const photo = (o: object = {}): SlideshowStop => ({ kind: 'photo', id: 'f', src: '', faces: [], people: [], ...o }) as unknown as SlideshowStop;

    it('writes only the lines there is something for', () => {
        expect(html(photo())).not.toMatch(/sst-(caption-line|photo-title|photo-date|under)/);
        const rich = html(photo({ title: 'The mill', date: '1912', people: ['Yselda Fennick'], house: 'Hollowmere 16' }));
        expect(rich).toContain('The mill');
        expect(rich).toContain('In the photo: Yselda Fennick · Hollowmere 16');
    });

    it('names four people and counts the others', () => {
        const out = html(photo({ people: ['Ab', 'Cd', 'Ef', 'Gh', 'Ij', 'Kl'] }));
        expect(out).toContain('Ab, Cd, Ef, Gh');
        expect(out).toContain('2');
        expect(out).not.toContain('Ij');
    });

    it('escapes everything that comes from the tree', () => {
        const bad = '<img src=x onerror=1>';
        expect(html(photo({ title: bad, date: bad, people: [bad], house: bad }))).not.toContain('<img src=x');
    });
});

describe('the opening slide, the end and the line', () => {
    it('tells the years of the dead only, and only when a third of the stops have them', () => {
        const dated = person({ birth: { year: '~1834' }, death: { year: '1901' } });
        expect(shownYears([dated, person({ living: true, birth: { year: '1990' } })])).toBe('1834–1901');
        expect(shownYears([dated, person(), person()])).toBe('1834–1901');
        expect(shownYears([dated, person(), person(), person()])).toBe('');
        expect(shownYears([person({ birth: { year: '1834' } })])).toBe('1834');
        expect(shownYears([])).toBe('');
    });

    it('escapes the title; the end tells of photos that did not come only when some did not', () => {
        expect(introView('<b>x</b>', '3 people', '').html).not.toContain('<b>');
        expect(endView('<b>x</b>', 0).html).not.toContain('<b>');
        expect(endView('x', 0).html).not.toContain('sst-failed');
        expect(endView('x', 2).html).toContain('sst-failed');
    });

    it('draws pieces up to sixty stops, one line over that, nothing for one', () => {
        expect(progressHtml(1, 1)).toBe('');
        expect(progressHtml(4, 21).match(/<i/g)).toHaveLength(21);
        expect(progressHtml(4, 21).match(/is-done/g)).toHaveLength(4);
        expect(progressHtml(60, 60).match(/<i/g)).toHaveLength(60);
        expect(progressHtml(61, 61)).toContain('width:100.00%');
        expect(progressHtml(30, 300)).toContain('width:10.00%');
    });
});
