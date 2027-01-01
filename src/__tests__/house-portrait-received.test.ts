/**
 * What the tree does with portraits of houses shared by a research's devices (spec 145 T38, B): a choice, a removal
 * and their undo noted beside the tree with the time; a portrait another device chose written without an undo step,
 * also while the tree follows the research, and into the states to go back to; nothing of it among what is to send;
 * the note gone with the tree, never read for another one. All data is invented.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { UndoManager } from '../undo.js';
import { AuditLogManager } from '../audit-log.js';
import { applyPrivatePictures } from '../privacy.js';
import { contentFingerprint } from '../research-link.js';
import { bookKey, portraitStep, readPortraitBook, receivedSource, type PortraitNote } from '../house-portrait-sync.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { HouseId, HousePortraitSource, HouseUserData, PersonId, StromData, TreeId } from '../types.js';

const TREE = 'portraits' as TreeId;
const OTHER = 'portraits-other' as TreeId;
const RESEARCH = '0f3c2a7e-5b1d-4c8e-9a6f-2d4e8b1c7a90';
const RESEARCH2 = '1f3c2a7e-5b1d-4c8e-9a6f-2d4e8b1c7a91';
const H = 'bělokamen|16' as HouseId;
const A = 'data:image/jpeg;base64,/9j/4AAQ';
const B = 'data:image/jpeg;base64,/9j/4BBQ';
const REGION = { x: 0.1, y: 0.1, w: 0.6, h: 0.6 };
const own = (credit: string): HousePortraitSource => ({ by: 'user', from: { kind: 'own' }, region: REGION, credit });
const chosen = (portrait: string, credit = 'Žofie Příkladná'): HouseUserData => ({ portrait, portraitSource: own(credit) });

interface Inner {
    data: StromData; currentTreeId: TreeId; viewMode: boolean;
    saveQuietWrite(): void; save(): void; isReadOnly(): boolean; isTreeLocked(o?: { exceptFollow?: boolean }): boolean;
}
const dm = DataManager as unknown as Inner;
let research: string | undefined;
let store: Map<string, string>;

function tree(houses?: Record<string, HouseUserData>): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: {
            a: {
                id: 'a' as PersonId, firstName: 'Matouš', lastName: 'Fíšek', gender: 'male', isPlaceholder: false,
                parentIds: [], childIds: [], partnerships: [], birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
            },
        },
        partnerships: {}, ...(houses ? { houses } : {}),
    } as StromData;
}
const note = (id = TREE, r = RESEARCH): PortraitNote | undefined => readPortraitBook(id, r).houses[bookKey(H)];
const houseNow = (): HouseUserData | undefined => DataManager.getData().houses?.[H];

beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-03-04T10:00:00.000Z'));
    store = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); }, key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; }, clear: () => store.clear(),
    });
    research = RESEARCH;
    vi.spyOn(TreeManager, 'getTreeMetadata').mockImplementation(() => (research ? { research: { id: research } } : {}) as never);
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    vi.spyOn(dm, 'saveQuietWrite').mockImplementation(() => {});
    vi.spyOn(dm, 'save').mockImplementation(() => {});
    vi.spyOn(dm, 'isTreeLocked').mockReturnValue(false);
    dm.data = tree();
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    DataManager.onHousePortraitNoted = null;
    UndoManager.clear();
});

describe('a choice by hand is noted with its time', () => {
    it('chosen, cut anew and removed: waits to be sent, the sync told after the edit', async () => {
        const told = vi.fn();
        DataManager.onHousePortraitNoted = told;
        DataManager.setHouseUserData(H, chosen(A), 'x');
        expect(note()).toMatchObject({ at: '2027-03-04T10:00:00.000Z', send: true });
        expect(told).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(told).toHaveBeenCalledTimes(1);
        vi.setSystemTime(new Date('2027-03-04T11:00:00.000Z'));
        DataManager.setHouseUserData(H, { ...chosen(A), portraitSource: { ...own('Žofie Příkladná'), angle: 2 } }, 'x');
        expect(note()).toMatchObject({ at: '2027-03-04T11:00:00.000Z', send: true });
    });

    it('a name of the house, a tree without a research and a tree only viewed note nothing', () => {
        DataManager.setHouseUserData(H, { name: 'U Fíšků' }, 'x');
        research = undefined;
        DataManager.setHouseUserData(H, chosen(A), 'x');
        expect([...store.keys()].filter(k => k.startsWith('strom-house-portraits'))).toEqual([]);
    });

    it('nothing of the note is in the tree, and it names no house', () => {
        DataManager.setHouseUserData(H, chosen(A), 'x');
        expect(houseNow()).toEqual(chosen(A));
        expect(store.get(`strom-house-portraits:${TREE}`)).not.toContain('bělokamen');
    });
});

describe('a portrait another device chose', () => {
    const put = (fields: Parameters<typeof DataManager.setHousePortraitsReceived>[0] extends ReadonlyMap<HouseId, infer F> ? F : never): boolean =>
        DataManager.setHousePortraitsReceived(new Map([[H, fields]]), 'log');

    it('comes without an undo step and is nothing to send; the house keeps its name', () => {
        dm.data = tree({ [H]: { name: 'U Fíšků' } });
        const before = contentFingerprint(DataManager.getData());
        const undo = DataManager.canUndo();
        expect(put(chosen(A))).toBe(true);
        expect(houseNow()).toEqual({ name: 'U Fíšků', ...chosen(A) });
        expect(DataManager.canUndo()).toBe(undo);
        expect(contentFingerprint(DataManager.getData())).toBe(before);
        expect(note()).toBeUndefined();
    });

    it('a removal leaves the lists asking for a picture to the device that took it away: nothing is to send', () => {
        dm.data = tree({ [H]: chosen(A) });
        dm.data.personLists = [{
            id: 'l1', name: 'S obrázkem', kind: 'houses', created: '2027-01-01T00:00:00.000Z', updated: '2027-01-01T00:00:00.000Z', personIds: [],
            houses: [{ house: H, name: 'Bělokamen čp. 16', pic: true }],
            custom: { auto: true, root: { t: 'group', op: 'and', items: [{ t: 'cond', c: 'hHas', p: { what: 'portrait' } }] } },
        }] as never;
        const lists = JSON.stringify(dm.data.personLists);
        const before = contentFingerprint(DataManager.getData());
        expect(DataManager.setHousePortraitsReceived(new Map([[H, { portraitOff: true as const }]]), 'x')).toBe(true);
        expect(JSON.stringify(DataManager.getData().personLists)).toBe(lists);
        expect(contentFingerprint(DataManager.getData())).toBe(before);
    });

    it('a removal takes the picture and its photo, and keeps the automatic one away', () => {
        dm.data = tree({ [H]: { ...chosen(A), photo: B } });
        expect(put({ portraitOff: true })).toBe(true);
        expect(houseNow()).toEqual({ portraitOff: true });
        // The same once more writes nothing.
        expect(put({ portraitOff: true })).toBe(false);
    });

    it('undoing another edit does not bring the older portrait back, nor note a choice', () => {
        dm.data = tree({ [H]: chosen(A) });
        DataManager.setHouseUserData(H, { ...chosen(A), name: 'U Fíšků' }, 'x');
        expect(put(chosen(B))).toBe(true);
        DataManager.undo();
        expect(houseNow()).toEqual(chosen(B));
        expect(note()).toBeUndefined();
    });

    it('is not written into a tree viewed or locked; one that follows its research takes it', () => {
        dm.viewMode = true;
        expect(put(chosen(A))).toBe(false);
        dm.viewMode = false;
        vi.mocked(dm.isTreeLocked).mockImplementation(o => !o?.exceptFollow);
        expect(put(chosen(A))).toBe(true);
        vi.mocked(dm.isTreeLocked).mockReturnValue(true);
        expect(put(chosen(B))).toBe(false);
        expect(houseNow()).toEqual(chosen(A));
    });
});

describe('two trees and two researches', () => {
    it('the note of one is not the other\'s, and another research gets nothing by itself', () => {
        DataManager.setHouseUserData(H, chosen(A), 'x');
        expect(note(OTHER)).toBeUndefined();
        const moved = note(TREE, RESEARCH2);
        expect(moved?.send).toBeUndefined();
        expect(moved?.foreign).toBe(true);
        expect(portraitStep({ note: moved, user: houseNow(), row: undefined, first: true })).toEqual({ do: 'none' });
    });
});

describe('a received portrait in what goes to others (B2)', () => {
    const web = { by: 'user', from: { kind: 'web', url: 'https://obrazky.example/a.jpg' }, region: REGION, credit: 'Žofie Příkladná', license: 'CC BY-SA 4.0' };

    it('a snapshot of a street and a source the app does not know leave only their link; a free one goes', () => {
        const sources: Record<string, unknown>[] = [{ ...web, view: 'street', private: true }, { ...web, view: 'drone' }, { ...web, from: { kind: 'hologram', url: 'https://obrazky.example/a.jpg' } }];
        for (const source of sources) {
            const portraitSource = receivedSource(source);
            expect(portraitSource.private, JSON.stringify(source)).toBe(true);
            const out = applyPrivatePictures(tree({ [H]: { portrait: A, photo: B, portraitSource } }), false);
            expect(JSON.stringify(out)).not.toMatch(/data:image/);
        }
        expect(receivedSource({ by: 'user', from: { kind: 'hologram' } }).region).toEqual({ x: 0, y: 0, w: 1, h: 1 });
        const free = receivedSource(web);
        expect(free.private).toBeUndefined();
        expect(applyPrivatePictures(tree({ [H]: { portrait: A, portraitSource: free } }), false).houses![H].portrait).toBe(A);
    });
});
