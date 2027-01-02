/**
 * What the windows share of the open tree (its houses, places, family lines: tree-held.ts) and the lineage index made
 * ahead: after an edit, Undo, Redo and a switch of the tree they are those of the tree as it is now — also when the
 * change comes in the middle of a reading in parts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { collectHouses } from '../houses.js';
import { buildLineages } from '../lineage.js';
import { collectPlaces } from '../places.js';
import { livingPersonIds } from '../privacy.js';
import { lineagesOf, treeHouses, treePlaces } from '../tree-held.js';
import { bigTree } from './helpers/big-tree.js';
import type { PersonId, StromData, TreeId } from '../types.js';

const TREE = 'held-readings-tree' as TreeId;
const inner = DataManager as unknown as {
    data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null;
    derivedValues: Map<string, { data: StromData }>; lineageIndexCache: { data: StromData } | null;
};

beforeEach(() => {
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    inner.data = structuredClone(bigTree(400, 11));
    inner.currentTreeId = TREE;
    inner.viewMode = false;
    inner.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
});
afterEach(() => { vi.restoreAllMocks(); });

const living = (): ReadonlySet<PersonId> => DataManager.derived('living-ids', String(new Date().getFullYear()), d => livingPersonIds(d));

/** Everything held is what the tree as it is now gives. */
function fresh(): void {
    const d = structuredClone(DataManager.getData());
    expect(treeHouses()).toEqual(collectHouses(d));
    expect([...treePlaces()]).toEqual([...collectPlaces(d)]);
    expect(lineagesOf(DataManager.getData())).toEqual(buildLineages(d));
    expect([...living()].sort()).toEqual([...livingPersonIds(d)].sort());
}
const first = (): PersonId => Object.keys(DataManager.getData().persons)[0] as PersonId;
const edit = (): void => { DataManager.updatePerson(first(), { lastName: 'Přejmenovaná', birthPlace: 'Novohrady 7', birthDate: '2015', deathDate: '' } as never); };

describe('shared readings of the open tree', () => {
    it('follow an edit, Undo, Redo and another tree', () => {
        fresh();
        edit(); fresh();
        expect([...treePlaces().values()].length).toBeGreaterThan(0);
        expect(DataManager.undo()).toBeTruthy(); fresh();
        expect(DataManager.redo()).toBeTruthy(); fresh();
        expect(DataManager.undo()).toBeTruthy();
        edit(); fresh();
        inner.data = structuredClone(bigTree(60, 5)); fresh();
    });

    for (const [what, change] of [['an edit', edit], ['Undo', () => { DataManager.undo(); }],
        ['another tree', () => { inner.data = structuredClone(bigTree(60, 5)); }]] as const) {
        it(`${what} in the middle of a reading in parts: nothing of it is held`, async () => {
            if (what === 'Undo') edit();
            let more = 0;
            const now = Date.now;
            vi.spyOn(Date, 'now').mockImplementation(() => now.call(Date) + (more += 60));
            let steps = 0;
            const done = await DataManager.deriveInParts('places', '', function* (d) {
                const half = Object.keys(d.persons).length;
                while (steps++ < 3) yield;
                if (half) change();
                yield;
                return collectPlaces(d);
            });
            expect(done).toBe(false);
            const ahead = DataManager.lineageIndexAhead();
            change === edit ? DataManager.updatePerson(first(), { lastName: 'Jiná' } as never) : (inner.data = structuredClone(bigTree(80, 6)));
            expect(await ahead).toBe(false);
            fresh();
            expect(await DataManager.lineageIndexAhead()).toBe(true);
            fresh();
        });
    }

    it('a closed window does not end the work another one waits for; with nobody waiting it ends', async () => {
        let open = true;
        const closed = DataManager.lineageIndexAhead(() => open);
        const waits = DataManager.lineageIndexAhead();
        open = false;
        expect(await waits).toBe(true);
        expect(await closed).toBe(true);
        edit();
        expect(await DataManager.lineageIndexAhead(() => false)).toBe(false);
        expect(DataManager.lineageIndexHeld()).toBe(false);
        expect(await DataManager.lineageIndexAhead()).toBe(true);
        fresh();
    });

    it('a tree that is no longer open is not kept in memory by them', () => {
        fresh();
        const old = inner.data;
        inner.data = structuredClone(bigTree(60, 5));
        living();
        expect([...inner.derivedValues.values()].filter(v => v.data === old)).toEqual([]);
        expect(inner.lineageIndexCache?.data === old).toBe(false);
    });
});
