/**
 * The kept version of the research (research-copy.ts): the last save asked for is the one kept, also when an earlier
 * one takes longer (160 U11: a load's copy rested for a frame and landed over that of the send written meanwhile; the
 * changes could not be listed after a reload).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({ writes: [] as string[], delays: [] as number[] }));
vi.mock('../share-baselines.js', () => ({
    saveBaselineJson: async (_tree: string, _id: string, json: string) => {
        await new Promise(r => setTimeout(r, store.delays.shift() ?? 0));
        store.writes.push((JSON.parse(json) as { copyFp: string }).copyFp);
        return true;
    },
    saveBaseline: async () => true,
    loadBaseline: async () => null,
}));

import { saveResearchCopy } from '../research-copy.js';
import type { StromData } from '../types.js';

const data = (): StromData => ({ persons: {}, partnerships: {} }) as unknown as StromData;

describe('the kept version of the research, saved twice at once', () => {
    beforeEach(() => { store.writes = []; store.delays = []; });

    it('a save resting for the page never lands over a later one', async () => {
        await Promise.all([saveResearchCopy('t1', data(), 'load', true, true), saveResearchCopy('t1', data(), 'send')]);
        expect(store.writes[store.writes.length - 1]).toBe('send');
    });

    it('a slow write never lands over a later one', async () => {
        store.delays = [40, 0];
        const first = saveResearchCopy('t2', data(), 'load', true);
        await new Promise(r => setTimeout(r, 5));
        await Promise.all([first, saveResearchCopy('t2', data(), 'send')]);
        expect(store.writes).toEqual(['load', 'send']);
    });

    it('of several waiting only the last is written; another tree does not wait', async () => {
        store.delays = [40];
        const all = [saveResearchCopy('t3', data(), 'a', true)];
        await new Promise(r => setTimeout(r, 5));
        all.push(saveResearchCopy('t3', data(), 'b'), saveResearchCopy('t3', data(), 'c'), saveResearchCopy('t4', data(), 'other'));
        await Promise.all(all);
        expect(store.writes).toEqual(['other', 'a', 'c']);
    });
});
