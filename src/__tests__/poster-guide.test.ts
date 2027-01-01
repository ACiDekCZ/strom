import { describe, it, expect } from 'vitest';
import { GUIDE_NUMBER_MM, GuideGrid, guideGrid, guideLabelsFit, guideStripSvg, numberedColumns } from '../poster-guide.js';

/** A4 portrait: the sheet's content 190 x 277 mm, 36 mm of it the heading. */
const RATIO = 277 / 190, ROOM = [190, 241] as const;

const SIZES: Array<[rows: number, cols: number]> = [[3, 31], [4, 60], [5, 120], [6, 800], [6, 3000], [60, 3], [400, 30], [1, 40], [25, 25]];

interface Box { left: number; right: number; top: number; bottom: number; n: string }
/** The boxes of a strip's numbers, its text taken a little wider than the fonts draw it. */
const numberBoxes = (svg: string): Box[] => [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" text-anchor="(\w+)">(\d+)</g)].map(([, x, y, anchor, n]) => {
    const w = n.length * GUIDE_NUMBER_MM * 0.56, left = anchor === 'end' ? +x - w : +x - w / 2;
    return { left, right: left + w, top: +y - GUIDE_NUMBER_MM * 0.75, bottom: +y, n };
});
const overlaps = (boxes: Box[]): string[] => boxes.flatMap((a, i) => boxes.slice(i + 1)
    .filter(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(b => `${a.n}/${b.n}`));
const size = (svg: string): [number, number] => [+svg.match(/width="([\d.]+)mm"/)![1], +svg.match(/height="([\d.]+)mm"/)![1]];

describe('the assembly guide of a poster of many sheets', () => {
    it('the labels stay in the sheets of a small poster, not in those of a large one', () => {
        // 7 sheets in a row; 2 x 5; a low poster of 5 sheets with its labels in one line.
        expect(guideLabelsFit(26.6, 38)).toBe(true);
        expect(guideLabelsFit(38, 55)).toBe(true);
        expect(guideLabelsFit(38, 10)).toBe(true);
        // 31 columns in 186 mm.
        expect(guideLabelsFit(6.2, 9)).toBe(false);
    });

    it.each(SIZES)('%i x %i sheets: every sheet once, the numbers readable, apart and on the page', (rows, cols) => {
        const grid: GuideGrid = guideGrid(rows, cols, RATIO, ...ROOM);
        const seen = new Set<string>();
        for (const strips of grid.pages) {
            let height = 0;
            for (const strip of strips) {
                const svg = guideStripSvg(strip, grid, (r, c) => { seen.add(`${r}/${c}`); return true; });
                expect(+svg.match(/font-size="([\d.]+)"/)![1]).toBeGreaterThanOrEqual(2.8);
                const [w, h] = size(svg), boxes = numberBoxes(svg);
                height += h;
                expect(w).toBeLessThanOrEqual(ROOM[0] + 0.01);
                expect(overlaps(boxes)).toEqual([]);
                expect(boxes.filter(b => b.left < 0 || b.right > w || b.top < 0 || b.bottom > h)).toEqual([]);
                // Every row has its number, the first column too.
                expect(boxes.filter(b => b.right < 9).map(b => +b.n)).toEqual(Array.from({ length: strip.rows }, (_, i) => strip.row + i + 1));
                expect(numberedColumns(strip, grid.cellW)[0]).toBe(strip.col + 1);
            }
            expect(height).toBeLessThanOrEqual(ROOM[1] + 0.1);
        }
        expect(seen.size).toBe(rows * cols);
    });

    it('a poster of hundreds of sheets has its guide on one page', () => {
        expect(guideGrid(3, 31, RATIO, ...ROOM).pages).toHaveLength(1);
        expect(guideGrid(6, 600, RATIO, ...ROOM).pages).toHaveLength(1);
    });
});
