/**
 * "Add to the tree…" of a house's row off the tree (spec 145 T34 §3): the name split, the residence's date, what is
 * attached, the write as one undo step (person, relation, residence with its citations, the row's link), the row a
 * person of the tree at once (the app's page and an output), a sibling without parents, the link kept over a version
 * of the research, and the link sent to the research only once the person has its research id. Invented names only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../house-bridge.js', async (orig) => ({ ...await orig<typeof import('../house-bridge.js')>(), linkHouseResident: vi.fn() }));

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { linkHouseResident, type HouseResearch } from '../house-bridge.js';
import { collectHouses, keepHouses, sanitizeHouseUserData, type TreeHouse } from '../houses.js';
import { houseAddCandidates, houseAddPreset, houseAddSources, houseFactPlace, houseStayDate, splitRowName } from '../house-add.js';
import { houseOutputFilter, housePrivacyContext, houseRowPerson } from '../house-privacy.js';
import { buildHousePage } from '../house-page.js';
import { houseAddMethods, resetHouseAddState } from '../ui/house-add-ui.js';
import { relationModalMethods } from '../ui/relation-modal.js';
import { personsPrevToNext } from '../research-link.js';
import { setLanguage, strings } from '../strings.js';
import type { PersonId, StromData, TreeId } from '../types.js';
import { HOUSE_ID, HOUSE_NOW, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const TREE = 'house-add-tree' as TreeId;
const houseOf = (data: StromData): TreeHouse => collectHouses(data).find(h => h.id === HOUSE_ID)!;

function treeWithSources(): StromData {
    const data = houseTree();
    data.sources = {
        s1: { id: 's1', title: 'Matrika Bělokamen 1820–1860', refn: 'S0001', reference: 'f. 2' },
        s3: { id: 's3', title: 'Pozemková kniha Bělokamen', refn: 'S0003', url: 'https://example.org/pk' },
    } as unknown as StromData['sources'];
    return data;
}

/** Radegunda's row (r1) off the tree in the research: maybe Svatobor's sister, with her own sources. */
function research(): HouseResearch {
    const r = houseResearch();
    r.residents = r.residents.map(x => (x.id !== 'r1' ? x : {
        ...x, name: 'Zbyhněva Prouzalová', sources: [{ source: 'S0001', page: 'f. 14' }],
        family: {
            hypothesis: 'H0012', to: 'P0001', relation: 'sibling' as const, certainty: 'medium' as const,
            sources: [{ source: 'S0003' }], status: 'open' as const, check: { status: 'none' as const },
        },
    }));
    return r;
}

/** The UI of the add dialog and of Add relative, the rest answered by silent stubs (`own` wins). */
function fakeUi(own: Record<string, unknown> = {}): Record<string, (...a: unknown[]) => unknown> {
    const methods = { ...relationModalMethods, ...houseAddMethods } as Record<PropertyKey, unknown>;
    const stubs = new Map<PropertyKey, unknown>();
    const ui: Record<string, (...a: unknown[]) => unknown> = new Proxy(own, {
        get(t, k) {
            if (k in t) return t[k as string];
            if (k in methods) return methods[k];
            if (!stubs.has(k)) stubs.set(k, vi.fn());
            return stubs.get(k);
        },
    }) as never;
    return ui;
}

function load(data: StromData): void {
    const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
    dm.data = data;
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

beforeEach(() => {
    setLanguage('en');
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    resetHouseAddState();
});
afterEach(() => vi.restoreAllMocks());

describe('what the dialog is filled with', () => {
    it('exactly two words are the given name and the surname, anything else is the given name', () => {
        expect(splitRowName('Zbyhněva Prouzalová')).toEqual({ first: 'Zbyhněva', last: 'Prouzalová' });
        expect(splitRowName('  Zbyhněva   Prouzalová ')).toEqual({ first: 'Zbyhněva', last: 'Prouzalová' });
        expect(splitRowName('Anna Zbyhněva Prouzalová')).toEqual({ first: 'Anna Zbyhněva Prouzalová', last: '' });
        expect(splitRowName('Zbyhněva')).toEqual({ first: 'Zbyhněva', last: '' });
    });

    it('the residence from–to as a period; a field that does not read is null', () => {
        expect(houseStayDate('1845', '1891')).toBe('1845/1891');
        expect(houseStayDate('1845', '')).toBe('1845/');
        expect(houseStayDate('', '1891')).toBe('/1891');
        expect(houseStayDate('', '')).toBe('');
        expect(houseStayDate('about 1845', '1891')).toBe('1845/1891');
        expect(houseStayDate('1845', '1845')).toBe('1845');
        expect(houseStayDate('31. 2. 1845', '')).toBeNull();
    });

    it('the place and the house field of a fact of the house; the residence then lands in the house', () => {
        const data = houseTree();
        expect(houseFactPlace(data, houseOf(data))).toEqual({ place: 'Bělokamen', address: 'čp. 16' });
    });

    it('the row\'s sources: the record of the tree, another page a copy to make (then the copy), the hypothesis\' marked', () => {
        const data = treeWithSources();
        const row = research().residents.find(x => x.id === 'r1')!;
        expect(houseAddSources(data, row)).toEqual([
            { label: 'Matrika Bělokamen 1820–1860, f. 14', hypothesis: false, make: { title: 'Matrika Bělokamen 1820–1860', reference: 'f. 14' } },
            { label: 'Pozemková kniha Bělokamen', hypothesis: true, id: 's3' },
        ]);
        (data.sources as Record<string, unknown>).s9 = { id: 's9', title: 'Matrika Bělokamen 1820–1860', reference: 'f. 14' };
        expect(houseAddSources(data, row)[0]).toEqual({ label: 'Matrika Bělokamen 1820–1860, f. 14', hypothesis: false, id: 's9' });
        // The record's own page is the record; a source the tree does not have is left out.
        expect(houseAddSources(data, { sources: [{ source: 'S0001', page: 'f. 2' }, { source: 'S0099' }] })).toEqual([
            { label: 'Matrika Bělokamen 1820–1860, f. 2', hypothesis: false, id: 's1' },
        ]);
    });

    it('the people the relation may go to: the hypothesis\' person first, then the holders of the tree; a relative preselects nothing', () => {
        const data = houseTree();
        const r = research();
        const row = r.residents.find(x => x.id === 'r1')!;
        const ids = houseAddCandidates(data, houseOf(data), r, housePrivacyContext(data, HOUSE_NOW), row);
        expect(ids.slice(0, 3)).toEqual(['svatobor', 'hostivit', 'lubor']);
        expect(new Set(ids).size).toBe(ids.length);
        expect(houseAddPreset('sibling')).toBe('sibling');
        expect(houseAddPreset('relative')).toBeNull();
    });
});

describe('the link of a row as stored', () => {
    it('kept by its row id with a person and a relation; anything else left out', () => {
        expect(sanitizeHouseUserData(HOUSE_ID, {
            links: { r1: { person: 'p1', relation: 'sibling' }, r2: { person: 'p2', relation: 'cousin' }, 'bad id!': { person: 'p3' }, r4: { relation: 'none' } },
        })).toEqual({ links: { r1: { person: 'p1', relation: 'sibling' }, r2: { person: 'p2' } } });
    });

    it('follows its person to the id a version of the research gives it; a person gone drops the link', () => {
        const previous = houseTree();
        previous.persons['new1' as PersonId] = { ...previous.persons['radegunda' as PersonId], id: 'new1' as PersonId, firstName: 'Zbyhněva', parentIds: [], childIds: [], partnerships: [], birthDate: undefined };
        previous.houses![HOUSE_ID] = { ...previous.houses![HOUSE_ID], links: { r1: { person: 'new1' as PersonId, relation: 'sibling' }, r9: { person: 'gone' as PersonId } } };
        const next = structuredClone(previous);
        delete next.houses;
        next.persons['I77' as PersonId] = { ...next.persons['new1' as PersonId], id: 'I77' as PersonId, refn: 'P0042' };
        delete next.persons['new1' as PersonId];
        const kept = keepHouses(next, previous, () => personsPrevToNext(next, previous));
        expect(kept.houses?.[HOUSE_ID]?.links).toEqual({ r1: { person: 'I77', relation: 'sibling' } });
        expect(kept.houses?.[HOUSE_ID]?.name).toBe('U Prouzalů');
    });
});

describe('Add to the tree: the write', () => {
    const input = (o: Record<string, unknown> = {}) => ({
        firstName: 'Zbyhněva', lastName: 'Prouzalová', gender: 'female' as const, from: '1845', to: '1891',
        personId: 'svatobor' as PersonId, relation: 'sibling' as const, ...o,
    });

    it('one undo step: the person, the relation, the residence with its citations and the row\'s link; Undo takes all of it back', () => {
        const data = treeWithSources();
        load(data);
        const before = structuredClone(DataManager.getData());
        const ui = fakeUi();
        const r = research();
        const row = r.residents.find(x => x.id === 'r1')!;
        const id = ui.houseAddSave(houseOf(DataManager.getData()), row, input()) as PersonId;
        expect(id).toBeTruthy();
        const after = DataManager.getData();
        const p = after.persons[id]!;
        expect([p.firstName, p.lastName, p.gender]).toEqual(['Zbyhněva', 'Prouzalová', 'female']);
        const stay = p.events?.find(e => e.type === 'residence');
        expect(stay).toMatchObject({ date: '1845/1891', place: 'Bělokamen', address: 'čp. 16' });
        const copy = Object.values(after.sources ?? {}).find(s => s.reference === 'f. 14')!;
        expect(copy.title).toBe('Matrika Bělokamen 1820–1860');
        expect(stay?.sourceIds).toEqual([copy.id, 's3']);
        expect(after.houses?.[HOUSE_ID]?.links).toEqual({ r1: { person: id, relation: 'sibling' } });
        // Svatobor had no parents: both get shared unknown parents, as Add sibling makes them.
        const sv = after.persons['svatobor' as PersonId]!;
        expect(sv.parentIds).toHaveLength(2);
        expect(p.parentIds.slice().sort()).toEqual(sv.parentIds.slice().sort());
        expect(sv.parentIds.every(pid => after.persons[pid]!.isPlaceholder)).toBe(true);
        // collectHouses finds the new person in the house.
        expect(houseOf(after).personIds).toContain(id);
        // The toast's "Open person" before Undo.
        expect(ui.addUndoToastLead).toHaveBeenCalledWith('Open person', expect.any(Function));
        expect(DataManager.undo()).not.toBeNull();
        expect(DataManager.getData()).toEqual(before);
    });

    it('the Undo toast names the person added (made inside the write), with a relation and without one', () => {
        for (const relation of ['sibling', 'none'] as const) {
            load(treeWithSources());
            const seen: (string | undefined)[] = [];
            DataManager.onMutationCommitted = (_d, toast) => seen.push(toast?.text);
            try {
                const row = research().residents.find(x => x.id === 'r1')!;
                expect(fakeUi().houseAddSave(houseOf(DataManager.getData()), row, input({ relation }))).toBeTruthy();
            } finally {
                DataManager.onMutationCommitted = null;
            }
            expect(seen).toEqual(['Zbyhněva Prouzalová is in the tree.']);
        }
    });

    it('a parent only into a free slot; no relation, only the house', () => {
        load(treeWithSources());
        const ui = fakeUi();
        const row = research().residents.find(x => x.id === 'r1')!;
        // Hostivít has both parents: a third one is refused, nothing written.
        expect(ui.houseAddSave(houseOf(DataManager.getData()), row, input({ personId: 'hostivit', relation: 'parent' }))).toBeNull();
        expect(ui.showToast).toHaveBeenCalledWith(strings.relationModal.linkRefused);
        expect(DataManager.getData().houses?.[HOUSE_ID]?.links).toBeUndefined();
        const id = ui.houseAddSave(houseOf(DataManager.getData()), row, input({ relation: 'none' })) as PersonId;
        const p = DataManager.getData().persons[id]!;
        expect(p.parentIds).toEqual([]);
        expect(DataManager.getData().houses?.[HOUSE_ID]?.links?.r1).toEqual({ person: id, relation: 'none' });
    });

    it('the row is the person of the tree at once: the app\'s page and an output draw it as one', () => {
        load(treeWithSources());
        const ui = fakeUi();
        const r = research();
        const row = r.residents.find(x => x.id === 'r1')!;
        const id = ui.houseAddSave(houseOf(DataManager.getData()), row, input()) as PersonId;
        const data = DataManager.getData();
        const house = houseOf(data);
        expect(houseRowPerson(data, HOUSE_ID, housePrivacyContext(data, HOUSE_NOW), row)).toBe(id);
        const html = buildHousePage(data, house, r, 'app', { lang: 'en', now: HOUSE_NOW, app: { family: { canAct: true, agent: true, link: true } } });
        expect(html).toContain(`data-person-id="${id}"`);
        expect(html).not.toContain('data-hp-row="r1"');
        expect(html).not.toContain('possible relative');
        const out = houseOutputFilter(house, r, data, HOUSE_NOW);
        expect(out.residents.find(x => x.item.id === 'r1')?.personId).toBe(id);
    });

    it('a tree that cannot be changed writes nothing', () => {
        load(treeWithSources());
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(true);
        const ui = fakeUi();
        const row = research().residents.find(x => x.id === 'r1')!;
        expect(ui.houseAddSave(houseOf(DataManager.getData()), row, input())).toBeNull();
    });
});

describe('the link to the research', () => {
    const BASE = 'http://127.0.0.1:7777/t0k3n';
    const bridge = (features: string[]) => ({ researchId: 'r-1', base: BASE, features });
    const FT = ['house', 'house.family', 'house.residentLink'];

    function added(): { ui: Record<string, (...a: unknown[]) => unknown>; id: PersonId } {
        load(treeWithSources());
        const ui = fakeUi({
            houseResearchBridge: () => bridge(FT),
            houseResearchRow: () => ({ id: 'A0001', key: HOUSE_ID }),
            housePageResearch: () => null,
            houseResearchItem: () => null,
        });
        const row = research().residents.find(x => x.id === 'r1')!;
        const id = ui.houseAddSave(houseOf(DataManager.getData()), row, input()) as PersonId;
        return { ui, id };
    }
    const input = () => ({
        firstName: 'Zbyhněva', lastName: 'Prouzalová', gender: 'female' as const, from: '1845', to: '1891',
        personId: 'svatobor' as PersonId, relation: 'sibling' as const,
    });

    it('waits until the person has its research id; 404 person-unknown keeps it waiting; then it goes once', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(HOUSE_NOW);
        try {
            const send = vi.mocked(linkHouseResident);
            send.mockReset();
            const { ui, id } = added();
            await ui.flushHouseLinks();
            expect(send).not.toHaveBeenCalled();
            // The tree was sent: the person has P0042.
            DataManager.getData().persons[id]!.refn = 'P0042';
            send.mockResolvedValueOnce({ ok: false, code: 'person-unknown', status: 404, reason: '', bridgeCode: 'house.person.unknown' });
            await ui.flushHouseLinks();
            expect(send).toHaveBeenCalledWith(BASE, 'A0001', 'r1', 'P0042', 'sibling', FT);
            // Not asked again at once; after a while again, and once it is in, never again.
            await ui.flushHouseLinks();
            expect(send).toHaveBeenCalledTimes(1);
            vi.setSystemTime(new Date(HOUSE_NOW.getTime() + 61_000));
            send.mockResolvedValueOnce({ ok: true, house: null, materials: [], head: '', parent: '' });
            await ui.flushHouseLinks();
            expect(send).toHaveBeenCalledTimes(2);
            expect(ui.houseRowLinked).toHaveBeenCalledWith('r1', null);
            vi.setSystemTime(new Date(HOUSE_NOW.getTime() + 200_000));
            await ui.flushHouseLinks();
            expect(send).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    it('without house.residentLink, or with no research, nothing is sent', async () => {
        const send = vi.mocked(linkHouseResident);
        send.mockReset();
        const { id } = added();
        DataManager.getData().persons[id]!.refn = 'P0042';
        for (const b of [bridge(['house', 'house.family']), null]) {
            const ui = fakeUi({ houseResearchBridge: () => b, houseResearchRow: () => ({ id: 'A0001', key: HOUSE_ID }) });
            await ui.flushHouseLinks();
        }
        expect(send).not.toHaveBeenCalled();
    });

    it('the page offers "Add to the tree…" only with house.residentLink', () => {
        const data = treeWithSources();
        const r = research();
        const page = (link: boolean): string => buildHousePage(data, houseOf(data), r, 'app',
            { lang: 'en', now: HOUSE_NOW, app: { family: { canAct: true, agent: true, link }, openRow: 'r1' } });
        expect(page(true)).toContain('data-hp-act="family-add"');
        expect(page(false)).not.toContain('data-hp-act="family-add"');
    });
});
