/**
 * The sample tree's places are where they belong: none is marked "Check"
 * (UX review 1210, O5 — an emigrant family's places lie far apart, and the
 * free check marked each of them, so every event of the editor said
 * "suspicious").
 */
import { describe, it, expect } from 'vitest';
import { getDemoTree } from '../demo-tree.js';
import { checkPlaces } from '../place-check.js';

describe('sample tree places', () => {
    it('none is marked Check', () => {
        const data = getDemoTree();
        expect(Object.keys(data.places ?? {}).length).toBeGreaterThan(5);
        expect([...checkPlaces(data).keys()]).toEqual([]);
    });
});
