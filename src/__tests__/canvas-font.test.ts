/**
 * The font shorthand of getComputedStyle is "" while font-variant-emoji is set
 * (index.html: html { font-variant-emoji: text }, 1129), so a canvas or a
 * probe given it measured in 10px sans-serif / the default 16px: the Table's
 * "fit the column" came out too narrow and an e2e probe of the search
 * placeholder too wide (CI of 3.34.0-beta.1). Fonts are built from longhands.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { canvasFont } from '../ui/canvas-font.js';

const root = new URL('../../', import.meta.url).pathname;

function tsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) out.push(...tsFiles(p));
        else if (p.endsWith('.ts')) out.push(p);
    }
    return out;
}

describe('canvas fonts from longhands (1129)', () => {
    it('style, weight, size and family in the order ctx.font reads them', () => {
        expect(canvasFont({ fontStyle: 'italic', fontWeight: '600', fontSize: '13px', fontFamily: '"Instrument Sans", sans-serif' }))
            .toBe('italic 600 13px "Instrument Sans", sans-serif');
        expect(canvasFont({ fontStyle: 'normal', fontWeight: '400', fontSize: '12px', fontFamily: 'serif' })).toBe('normal 400 12px serif');
    });

    it('the page still asks for text presentation, the reason the shorthand is empty', () => {
        expect(readFileSync(join(root, 'index.html'), 'utf8')).toMatch(/html \{ font-variant-emoji: text; \}/);
    });

    it('no code or e2e spec reads the computed font shorthand', () => {
        const shorthand = /getComputedStyle\([^()]*(?:\([^()]*\)[^()]*)*\)\.font(?![A-Za-z-])|\bcs\.font(?![A-Za-z-])/;
        const files = [...tsFiles(join(root, 'src')), ...tsFiles(join(root, 'e2e'))]
            .filter(f => !f.endsWith('canvas-font.test.ts') && !f.endsWith('canvas-font.ts'));
        const hits = files.filter(f => shorthand.test(readFileSync(f, 'utf8'))).map(f => f.slice(root.length));
        expect(hits).toEqual([]);
    // A scan of every source file and spec, not a measure of speed: under 1 s alone, past the default 5 s under a
    // full local run's load (1214), so it gets room to finish.
    }, 60_000);
});
