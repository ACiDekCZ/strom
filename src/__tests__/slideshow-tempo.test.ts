import { describe, expect, it } from 'vitest';
import { SLIDESHOW_TEMPO, estimateMinutes, photoTimes, stopDuration, stopHold, type TimedStop } from '../slideshow-tempo.js';

const words = (n: number): string => Array(n).fill('slovo').join(' ');

describe('slideshow tempo (spec 056 §3)', () => {
    it('gives a person time by what there is to read, up to 12 s', () => {
        expect(stopDuration({ kind: 'person' }, 'medium')).toBe(4000);
        expect(stopDuration({ kind: 'person', living: true }, 'medium')).toBe(4000);
        expect(stopDuration({ kind: 'person', birth: {} }, 'medium')).toBe(5000);
        expect(stopDuration({ kind: 'person', birth: {}, occupation: 'x', partner: {}, children: 3 }, 'medium')).toBe(6600);
        expect(stopDuration({ kind: 'person', birth: {}, occupation: 'x', story: words(10) }, 'medium')).toBe(8000);
        expect(stopDuration({ kind: 'person', story: words(500), extra: {} }, 'medium')).toBe(11000);
    });

    it('the pace stretches and shortens; photos have their own times', () => {
        expect(stopDuration({ kind: 'person', birth: {} }, 'slow')).toBe(7500);
        expect(stopDuration({ kind: 'person', birth: {} }, 'fast')).toBe(3500);
        expect((['slow', 'medium', 'fast'] as const).map(p => stopDuration({ kind: 'photo' }, p))).toEqual([15000, 8000, 5000]);
    });

    it('names of a crowd come row by row, never in the quiet end', () => {
        const faces = [0.1, 0.5].flatMap(y => Array.from({ length: 7 }, (_, i) => ({ x: i / 7, y, w: 0.05, h: 0.1 })));
        const names = (p: 'slow' | 'medium' | 'fast') => photoTimes({ kind: 'photo', faces }, p).names;
        expect(names('medium')).toEqual([3000, 6000]);
        expect(names('fast')).toEqual([3000]);
        expect(photoTimes({ kind: 'photo', faces: faces.slice(0, 3) }, 'slow').names).toEqual([3000]);
    });

    it('zooming to faces starts after the names, goes back and makes the photo stand longer', () => {
        const t = photoTimes({ kind: 'photo', faces: [{ x: 0, y: 0, w: 0.1, h: 0.1 }], zooms: [1, 2] }, 'medium');
        expect(t).toEqual({ names: [3000], zooms: [4500, 7500], back: 10500, moveMs: 1600, hold: 14100 });
        expect(stopHold({ kind: 'photo' }, 'medium')).toBe(8800);
        expect(photoTimes({ kind: 'photo' }, 'medium')).toMatchObject({ zooms: [], back: null, hold: 8800 });
        const photos: TimedStop[] = Array(6).fill({ kind: 'photo' });
        expect(estimateMinutes(photos, { pace: 'medium', intro: false })).toBe(1); // 52.8 s
        expect(estimateMinutes(photos, { pace: 'medium', intro: false, yearCards: 2 })).toBe(2); // 60.4 s
    });

    it('a house by its families, story and picture', () => {
        expect(stopDuration({ kind: 'house' }, 'medium')).toBe(4000);
        expect(stopDuration({ kind: 'house', families: [1, 2], picture: {} }, 'medium')).toBe(5000 + 1400 + 1500);
        expect(stopDuration({ kind: 'house', families: [1, 2, 3], picture: {}, story: words(99) }, 'medium')).toBe(SLIDESHOW_TEMPO.maxMs);
    });

    it('estimates whole minutes with the fades and the opening slide', () => {
        const stops: TimedStop[] = Array(10).fill({ kind: 'person', birth: {} });
        expect(estimateMinutes(stops, { pace: 'medium', intro: false })).toBe(2); // 10 × 6.2 s
        expect(estimateMinutes([], { pace: 'medium', intro: false })).toBe(1);
        expect(estimateMinutes(Array(9).fill(stops[0]), { pace: 'medium', intro: false })).toBe(1); // 55.8 s
        expect(estimateMinutes(Array(9).fill(stops[0]), { pace: 'medium', intro: true })).toBe(2);
    });
});
