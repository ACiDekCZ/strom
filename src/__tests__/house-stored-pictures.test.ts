/**
 * The research's stored pictures of houses in saved outputs (spec 145 T14 §8): the file itself drawn at most 800 px,
 * else its preview of 512 px, a picture that does not come left out; each once; only the house's own stored pictures.
 */
import { describe, expect, it } from 'vitest';
import type { HouseResearch } from '../house-bridge.js';
import { WEB_PICTURE_EDGE_PX } from '../web-pictures.js';
import { houseStoredPictureShas, loadHouseStoredPictures, storedPictureLookup, type StoredPictureDeps } from '../house-stored-pictures.js';

const A = 'a1'.repeat(32);
const B = 'b2'.repeat(32);
const C = 'c3'.repeat(32);

const blob = (type: string, text: string) => new Blob([text], { type });

describe('house stored pictures', () => {
    it('the shas of the stored pictures of the house, each once: not an address, not an overview', () => {
        const r = (images: NonNullable<HouseResearch['look']>['images']) => ({ look: { text: '', images } }) as unknown as HouseResearch;
        expect(houseStoredPictureShas([
            r([{ file: 'I1', sha: A.toUpperCase(), house: true }, { url: 'https://example.org/x.jpg', license: 'CC0', house: true },
                { file: 'I2', sha: B, house: false }, { file: 'I3', sha: 'kratky', house: true }]),
            r([{ file: 'I1', sha: A, house: true }, { file: 'I4', sha: C, house: true }]),
            null,
        ])).toEqual([A, C]);
    });

    it('the file drawn at most 800 px; without it the preview of 512 px; one that does not come is left out', async () => {
        const edges: number[] = [];
        const thumbs: string[] = [];
        const deps: StoredPictureDeps = {
            file: async (sha) => (sha === A ? blob('image/jpeg', 'file-a') : sha === B ? blob('application/json', '{}') : null),
            thumb: async (sha) => { thumbs.push(sha); return sha === B ? blob('image/jpeg', 'thumb-b') : null; },
            encode: async (b, edge) => { edges.push(edge); return `data:image/jpeg;base64,${btoa(await b.text())}`; },
        };
        const got = await loadHouseStoredPictures([A, B, C, A.toUpperCase()], deps);
        expect(got.get(A)).toBe(`data:image/jpeg;base64,${btoa('file-a')}`);
        expect(got.get(B)).toBe(`data:image/jpeg;base64,${btoa('thumb-b')}`);
        expect(got.has(C)).toBe(false);
        expect(thumbs.sort()).toEqual([B, C].sort());
        expect(new Set(edges)).toEqual(new Set([WEB_PICTURE_EDGE_PX]));
        expect(WEB_PICTURE_EDGE_PX).toBe(800);
        const look = storedPictureLookup(got)!;
        expect(look(A.toUpperCase())).toBe(got.get(A));
        expect(look('d'.repeat(64))).toBeNull();
        expect(storedPictureLookup(new Map())).toBeUndefined();
    });

    it('nothing asked without the bridge or without a picture', async () => {
        expect((await loadHouseStoredPictures([A], null)).size).toBe(0);
        let asked = 0;
        const deps: StoredPictureDeps = { file: async () => { asked++; return null; }, thumb: async () => null, encode: async () => null };
        expect((await loadHouseStoredPictures([], deps)).size).toBe(0);
        expect(asked).toBe(0);
    });
});
