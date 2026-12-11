/**
 * A person added here, sent, then deleted and sent again: the research gave
 * the person its number in the answer to the first send (`ids`), taken by
 * the open tree while it was edited further. The copy of the research's
 * version carries that number too, so the deletion goes by it and what the
 * research did not write of it ("the file lacks the person") pairs with the
 * deletion — never "Change" without a name over "✓ … deleted" (1211).
 * Invented data.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import type { StromData, ResearchLink, ResearchSend, TreeId, TreeMetadata, PersonId } from '../types.js';

const TREE = 'sent-numbers-tree' as TreeId;

const store = vi.hoisted(() => ({
    copies: new Map<string, { data: unknown; fp: string }>(),
    local: new Map<string, string>(),
}));

vi.mock('../research-copy.js', () => ({
    saveResearchCopy: async (id: string, data: unknown, fp: string) => { store.copies.set(`c:${id}`, { data: structuredClone(data), fp }); },
    loadResearchCopy: async (id: string, fp?: string) => {
        const c = store.copies.get(`c:${id}`);
        return c && (fp === undefined || c.fp === fp) ? structuredClone(c.data) : null;
    },
    saveResearchPrevCopy: async (id: string, data: unknown, fp: string) => { store.copies.set(`p:${id}`, { data: structuredClone(data), fp }); },
    loadResearchPrevCopy: async (id: string, fp: string) => {
        const c = store.copies.get(`p:${id}`);
        return c && c.fp === fp ? structuredClone(c.data) : null;
    },
}));

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { contentFingerprint, applySyncIds, type ExportXrefs, type AdoptIds } from '../research-link.js';
import { pairNotWritten, type PersonChange } from '../research-changes.js';

const person = (id: string, firstName: string, refn?: string) => ({
    id, firstName, lastName: firstName ? 'Lánský' : '', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
    ...(refn ? { refn } : {}),
});
const tree = (...extra: ReturnType<typeof person>[]): StromData => ({
    persons: Object.fromEntries([person('p1', 'Vilém', 'P0001'), ...extra].map(p => [p.id, p])),
    partnerships: {},
} as unknown as StromData);

type Ui = {
    researchKeepCopy(treeId: TreeId, data: StromData, fp?: string): void;
    researchChangesReady(): Promise<PersonChange[] | null>;
    researchNoteSending(treeId: TreeId, data: StromData, fingerprint: string): void;
    researchNoteWritten(treeId: TreeId, fingerprint: string, at: string, retagged?: undefined, media?: undefined,
        retracted?: string[], numbers?: { xrefs: ExportXrefs; ids: AdoptIds }): void;
};

async function freshUi(): Promise<Ui> {
    vi.resetModules();
    const { researchChangesMethods } = await import('../ui/research-changes-ui.js');
    const { researchSyncMethods } = await import('../ui/research-sync-ui.js');
    return { ...researchSyncMethods, ...researchChangesMethods, refreshResearchSyncUi() {} } as unknown as Ui;
}

describe('a person added, sent, deleted and sent again (1211)', () => {
    let data: StromData;
    let link: ResearchLink;

    // The UI modules reach most of the app: loaded once here (see research-changes-took-nothing).
    beforeAll(async () => {
        await import('../ui/research-changes-ui.js');
        await import('../ui/research-sync-ui.js');
    }, 60_000);

    beforeEach(() => {
        store.copies.clear();
        store.local.clear();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.local.get(k) ?? null,
            setItem: (k: string, v: string) => { store.local.set(k, v); },
            removeItem: (k: string) => { store.local.delete(k); },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function stubs(): Promise<void> {
        const dm = (await import('../data.js')).DataManager as typeof DataManager;
        const tm = (await import('../tree-manager.js')).TreeManager as typeof TreeManager;
        vi.spyOn(dm, 'isViewMode').mockReturnValue(false);
        vi.spyOn(dm, 'getCurrentTreeId').mockReturnValue(TREE);
        vi.spyOn(dm, 'getData').mockImplementation(() => data);
        vi.spyOn(tm, 'getTreeMetadata').mockImplementation(() => ({ id: TREE, research: link } as unknown as TreeMetadata));
        vi.spyOn(tm, 'canSendToResearch').mockImplementation(id => id === TREE);
    }

    it('the deletion goes by the number the first send\'s answer gave; the research\'s word pairs with it', async () => {
        const base = tree();
        link = { id: '7d0b51e2-4a8c-4f19-b3e6-2c91a0f5d4b8', fingerprint: contentFingerprint(base), syncedAt: '2026-12-11T05:00:00.000Z' };
        data = base;
        const ui = await freshUi();
        await stubs();
        ui.researchKeepCopy(TREE, base, link.fingerprint);

        // A child without a name added and sent ("Add another child").
        data = tree(person('p3', ''));
        const f1 = contentFingerprint(data);
        ui.researchNoteSending(TREE, data, f1);
        // Another child added before the answer came; the tree takes the number of the first.
        const numbers = { xrefs: { persons: new Map([['p1', '@I1@'], ['p3', '@I3@']]), sources: new Map() },
            ids: { persons: { '@I3@': 'P1582' }, sources: {} } };
        data = applySyncIds(tree(person('p3', ''), person('p4', 'Otakar')), numbers.xrefs, numbers.ids).data;
        expect(data.persons['p3' as PersonId].refn).toBe('P1582');
        ui.researchNoteWritten(TREE, f1, '2026-12-11T05:17:00.000Z', undefined, undefined, [], numbers);
        link = { ...link, sent: { fingerprint: f1, at: '2026-12-11T05:17:00.000Z', changes: 1, state: 'written' } as ResearchSend };

        // The number alone is no change: only the second child waits.
        expect((await ui.researchChangesReady())?.map(c => `${c.personId}: ${c.kinds.join(',')}`)).toEqual(['p4: added']);

        // The nameless child deleted: the deletion carries the research's number.
        data = tree(person('p4', 'Otakar'));
        const list = (await ui.researchChangesReady()) ?? [];
        const removal = list.find(c => c.deleted);
        expect(removal).toMatchObject({ personId: 'p3', refn: 'P1582' });

        // The research kept the person (it never removes one the app added): its word pairs with the deletion.
        const paired = pairNotWritten([{ person: 'P1582', fact: '', why: '', code: 'gone' }], data, list);
        expect(paired.rows).toEqual([expect.objectContaining({ type: 'coded', personId: 'p3', deleted: { name: '?' } })]);
        expect(paired.unsure).toEqual([]);
    });
});
