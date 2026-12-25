import { describe, expect, it } from 'vitest';
import { SLIDESHOW_TEMPO, estimateMinutes, stopDuration, type TimedStop } from '../slideshow-tempo.js';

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
