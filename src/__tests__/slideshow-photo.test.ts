import { describe, expect, it } from 'vitest';
import { faceRows, givenNamesOnly, nameGroups, pictureSize, placeNames, yearCardsBefore, zoomFaces, zoomView, type FrameBox } from '../slideshow-photo.js';
import type { PhotoFace, SlideshowStop } from '../slideshow-stop.js';

const row = (n: number, y: number, h = 0.12): FrameBox[] => Array.from({ length: n }, (_, i) => ({ x: 0.02 + i * 0.96 / n, y: y + (i % 2) * 0.01, w: 0.06, h }));
const photo = (year?: number, yearText = year === undefined ? undefined : String(year)): SlideshowStop =>
    ({ kind: 'photo', id: 'x', src: '', faces: [], people: [], ...(year === undefined ? {} : { year, yearText }) });

describe('names at faces (spec 056 §7)', () => {
    it('up to eight stand together, a crowd goes row by row, at most seven at once', () => {
        expect(nameGroups([])).toEqual([]);
        expect(nameGroups([...row(4, 0.1), ...row(4, 0.5)]).map(g => g.length)).toEqual([8]);
        expect(nameGroups([...row(7, 0.5), ...row(7, 0.1)]).map(g => [g.length, g[0].y])).toEqual([[7, 0.1], [7, 0.5]]);
        expect(nameGroups(row(9, 0.1)).map(g => g.length)).toEqual([5, 4]);
    });

    it('a row goes from the left whatever the order of its frames', () => {
        const faces = row(5, 0.3);
        expect(faceRows([...faces].reverse())).toEqual([faces]);
    });

    it('given names alone in a crowd, a narrow picture and beside ages', () => {
        const face = (age?: number): PhotoFace => ({ x: 0, y: 0, w: 0.1, h: 0.1, name: 'Kesmar Kroppwendt', given: 'Kesmar', ...(age ? { age: { years: age, approx: false } } : {}) }) as PhotoFace;
        expect(givenNamesOnly([face()], 900)).toBe(false);
        expect(givenNamesOnly([face()], 699)).toBe(true);
        expect(givenNamesOnly([face(), face(50)], 900)).toBe(true);
        expect(givenNamesOnly(Array.from({ length: 9 }, () => face()), 900)).toBe(true);
    });

    it('labels never lie over one another nor leave the picture', () => {
        const picture = { w: 1200, h: 800 };
        for (const faces of [row(7, 0.2), row(7, 0.85), [...row(4, 0.3), ...row(4, 0.42)], [{ x: 0.95, y: 0.9, w: 0.05, h: 0.1 }]]) {
            const sizes = faces.map(() => ({ w: 200, h: 34 }));
            const at = placeNames(faces, sizes, picture, true);
            at.forEach((a, i) => {
                expect(a.left >= 0 && a.left + 200 <= 1200 && a.top >= 0 && a.top + 34 <= 800).toBe(true);
                at.slice(i + 1).forEach(b => expect(Math.abs(a.left - b.left) >= 200 || Math.abs(a.top - b.top) >= 34).toBe(true));
            });
        }
    });

    it('every other label of a row lies lower, only when asked to', () => {
        const faces = row(3, 0.2).map(f => ({ ...f, y: 0.2 }));
        const sizes = faces.map(() => ({ w: 60, h: 30 }));
        const tops = (stagger: boolean) => placeNames(faces, sizes, { w: 1000, h: 1000 }, stagger).map(p => Math.round(p.top));
        expect(tops(false)).toEqual([320, 320, 320]);
        expect(tops(true)).toEqual([320, 395, 320]);
    });
});

describe('the picture and its zoom', () => {
    it('stands whole in its place and never over twice its pixels', () => {
        expect(pictureSize({ w: 4000, h: 3000 }, { w: 1728, h: 800 })).toEqual({ w: 1067, h: 800 });
        expect(pictureSize({ w: 300, h: 200 }, { w: 1728, h: 800 })).toEqual({ w: 600, h: 400 });
        expect(pictureSize({ w: 300, h: 200 }, { w: 1728, h: 800 }, 2)).toEqual({ w: 300, h: 200 });
    });

    it('goes to the four largest faces in their order', () => {
        const faces = [0.05, 0.2, 0.1, 0.15, 0.12].map((h, i) => ({ x: i / 5, y: 0.1, w: 0.1, h }));
        expect(zoomFaces(faces).map(f => f.h)).toEqual([0.2, 0.1, 0.15, 0.12]);
    });

    it('covers the whole picture’s place, is no sharper than twice the source, and leaves out a step not worth it', () => {
        const picture = { w: 1000, h: 750 };
        const v = zoomView({ x: 0, y: 0, w: 0.1, h: 0.15 }, picture, { w: 4000, h: 3000 })!;
        expect(v).toMatchObject({ x: 0, y: 0 });
        expect(v.scale).toBeCloseTo(2.8);
        const corner = zoomView({ x: 0.9, y: 0.85, w: 0.1, h: 0.15 }, picture, { w: 4000, h: 3000 })!;
        expect(corner.x).toBeCloseTo(1000 - 1000 * corner.scale);
        expect(corner.y).toBeCloseTo(750 - 750 * corner.scale);
        expect(zoomView({ x: 0.4, y: 0.4, w: 0.1, h: 0.15 }, picture, { w: 750, h: 562 })!.scale).toBeCloseTo(1.5);
        expect(zoomView({ x: 0.4, y: 0.4, w: 0.1, h: 0.15 }, picture, { w: 500, h: 375 })).toBeNull();
        expect(zoomView({ x: 0.2, y: 0.2, w: 0.4, h: 0.5 }, picture, { w: 4000, h: 3000 })).toBeNull();
    });
});

describe('cards with a year', () => {
    const cards = (years: (SlideshowStop | null)[], byDate = true) => [...yearCardsBefore(years, byDate)];

    it('stand between photos of different years, only by date and when two thirds have a year', () => {
        expect(cards([photo(1912), photo(1912), photo(1925), photo(), photo(1931)])).toEqual([[2, '1925'], [4, '1931']]);
        expect(cards([photo(1912), photo(1925)], false)).toEqual([]);
        expect(cards([photo(1912), photo(), photo(1925)])).toEqual([[2, '1925']]);
        expect(cards([photo(1912), photo(), photo(), photo(1925)])).toEqual([]);
    });

    it('a guessed year stays a guess unless a photo of that year has it for sure', () => {
        expect(cards([photo(1912), photo(1925, 'asi 1925')])).toEqual([[1, 'asi 1925']]);
        expect(cards([photo(1912), photo(1925, 'asi 1925'), photo(1925)])).toEqual([[1, '1925']]);
    });
});
