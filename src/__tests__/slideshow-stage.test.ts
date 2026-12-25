/** The slides of the slideshow as HTML and the times inside a stop (spec 056 part 2). */

import { describe, expect, it } from 'vitest';
import { endView, introView, lifeYears, portraitHtml, progressHtml, shownYears, stopView } from '../ui/slideshow-stage.js';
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

    it('keeps no place for a detail this version does not draw', () => {
        const view = stopView(person({ extra: { kind: 'birthMap', place: 'Hollowmere', lat: 1, lon: 1 } }), { lang: 'en', portrait: 'none' })!;
        expect(view.extra).toBe(false);
        expect(view.html).not.toContain('extra');
    });

    it('has nothing yet for a house', () => {
        expect(stopView({ kind: 'house' } as never, { lang: 'en', portrait: 'none' })).toBeNull();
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
