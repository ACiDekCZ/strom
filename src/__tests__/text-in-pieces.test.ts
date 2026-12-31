/**
 * A long text and a tree's JSON taken in pieces (spec 160 K6.1): the same
 * bytes and the same text as at once, also with a character right on the cut.
 */
import { describe, it, expect, vi } from 'vitest';
import { joinedBytes, packText, unpackText, utf8Pieces } from '../packed-text.js';
import { stringifyPooled, stringifyPooledSteps } from '../media-pool.js';
import { collectHouses } from '../houses.js';
import { offerSearchHouses, searchHousesOf, searchHousesSteps } from '../house-search.js';
import { runToEnd } from '../steps.js';
import type { StromData } from '../types.js';
import { syntheticTree } from './helpers/synthetic-tree.js';

const CUT = 1024 * 1024;

describe('a text in pieces', () => {
    it('has the bytes of the whole text, whatever character is on the cut', async () => {
        const chars = ['🌳', '👨‍👩‍👧', 'e\u0301', '家', 'ž', 'a', '\ud83c', '\udf33'];
        for (const c of chars) {
            for (let before = 0; before <= 3; before++) {
                const text = 'x'.repeat(CUT - before) + c + 'konec 家';
                const pieces = await utf8Pieces(text);
                expect(pieces.length).toBeGreaterThan(1);
                expect(Buffer.compare(joinedBytes(pieces), new TextEncoder().encode(text)), `${c} ${before}`).toBe(0);
            }
        }
        expect(joinedBytes(await utf8Pieces(''))).toHaveLength(0);
        expect([...joinedBytes(await utf8Pieces('b'), new Uint8Array([1, 2]))]).toEqual([1, 2, 98]);
    });

    it('is compressed in pieces, the page let go between them', async () => {
        // Numbers the compression has work with: megabytes of them take far longer than one piece.
        let text = '';
        for (let i = 0; text.length < 12 * CUT; i++) text += Math.imul(i, 2654435761).toString(36);
        let between = 0;
        const beat = setInterval(() => { between++; }, 0);
        const chunks = vi.spyOn(WritableStreamDefaultWriter.prototype, 'write');
        const packed = await packText(text, false);
        const largest = Math.max(...chunks.mock.calls.map(c => (c[0] as Uint8Array).byteLength));
        clearInterval(beat);
        chunks.mockRestore();
        expect(packed.gz).toBe(1);
        expect(largest).toBeLessThanOrEqual(128 * 1024);
        expect(between).toBeGreaterThan(3);
        expect(await unpackText(packed) === text).toBe(true);
    });

    it('comes back whole from its packed form', async () => {
        const text = 'x'.repeat(CUT - 1) + '🌳'.repeat(CUT / 2 + 3) + '家';
        expect(await unpackText(await packText(text, false)) === text).toBe(true);
    });
});

describe('a tree in pieces', () => {
    it('is the JSON of the whole tree', () => {
        const { data } = syntheticTree({ persons: 350 });
        const image = 'data:image/png;base64,' + 'A'.repeat(400);
        const persons = Object.values(data.persons);
        (persons[0] as { photo?: string }).photo = image;
        (persons[1] as { note?: unknown }).note = undefined;
        const odd = { ...data, gone: undefined, empty: {}, none: { a: undefined }, list: [1, undefined, 'x'], zero: 0, no: null };
        for (const ids of [new Map<string, string>(), new Map([[image, 'p:1']])]) {
            expect(runToEnd(stringifyPooledSteps(odd, ids))).toBe(stringifyPooled(odd, ids));
            expect(runToEnd(stringifyPooledSteps([1, 2], ids))).toBe('[1,2]');
        }
    });

    it('has the houses worked out ahead only while they are offered', () => {
        const { data } = syntheticTree({ persons: 350 });
        Object.values(data.persons).forEach((p, i) => { p.birthPlace = 'Lhota'; (p as { birthHouse?: string }).birthHouse = String(i % 40); });
        const value = runToEnd(searchHousesSteps(data));
        expect(value.houses).toEqual(collectHouses(data));
        const other = structuredClone(data) as StromData;
        offerSearchHouses({ data, value });
        expect(searchHousesOf(other, 7)).not.toBe(value);
        expect(searchHousesOf(data, 8)).toBe(value);
        offerSearchHouses(null);
        expect(searchHousesOf(data, 9)).not.toBe(value);
    });
});
