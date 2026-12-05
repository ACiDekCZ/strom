/**
 * What the map's search did not find, kept in the tree (mista-dohledani D2),
 * the picked origin (D1), and the "zero send": the app's own bookkeeping of
 * places — who gave a location (hand, pick, map, none from an older build)
 * and what the map did not find — never makes a change for the research.
 * All data is invented.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../snapshots.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../snapshots.js')>()),
    createSnapshot: vi.fn(async () => undefined),
}));

import { DataManager } from '../data.js';
import { migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { contentFingerprint } from '../research-link.js';
import { diffOther } from '../research-changes.js';
import { carryOverTreeDecisions } from '../quality-dismiss.js';
import { sanitizePlacesMissed, cleanPlaceGeoMeta } from '../place-records.js';
import { placeIdentity } from '../place-identity.js';
import { stampedGeo } from '../place-find.js';
import { placeKey } from '../places.js';
import { toPersonId } from '../ids.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { Person, PersonId, StromData, TreeId } from '../types.js';

const TREE = 'places-missed' as TreeId;
const KVETOSLAV = toPersonId('p_kvetoslav');

function person(id: PersonId, extra: Partial<Person> = {}): Person {
    return { id, firstName: 'Květoslav', lastName: 'Lhoták', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra };
}

function tree(extra: Partial<StromData> = {}): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: { [KVETOSLAV]: person(KVETOSLAV, { birthPlace: 'Lhotka u Jinova', deathPlace: 'Horní Lhotínek', events: [{ id: 'e1', type: 'residence', place: 'Jinov' }] }) },
        partnerships: {},
        ...extra,
    } as StromData;
}

function reset(data: StromData): void {
    vi.restoreAllMocks();
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
    dm.data = data;
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

const LHOTKA = placeKey('Lhotka u Jinova');
const JINOV = placeKey('Jinov');
const at = { lat: 49.31, lon: 15.12 };

describe('D2: what the map did not find survives a reload', () => {
    beforeEach(() => reset(tree()));

    it('is kept, read back by a load and shown as "missed"; places with a location are skipped', () => {
        DataManager.setPlaceGeos(new Map([[JINOV, { ...at, origin: 'map' as const }]]));
        DataManager.markPlacesMissed([LHOTKA, JINOV], '2026-12-05', new Map([[LHOTKA, ['Lhotka']]]));
        const data = DataManager.getData();
        expect(data.placesMissed).toEqual({ [LHOTKA]: { at: '2026-12-05', q: ['Lhotka'] } });
        const loaded = migrateData(structuredClone(data));
        expect(loaded.placesMissed).toEqual({ [LHOTKA]: { at: '2026-12-05', q: ['Lhotka'] } });
        expect(placeIdentity(LHOTKA, { data: loaded }).state).toBe('missed');
    });

    it('is not an edit: no undo step', () => {
        const before = UndoManager.canUndo();
        DataManager.markPlacesMissed([LHOTKA], '2026-12-05');
        expect(UndoManager.canUndo()).toBe(before);
    });

    it('goes when the place gets a location or a new name', () => {
        DataManager.markPlacesMissed([LHOTKA, JINOV], '2026-12-05');
        DataManager.setPlaceGeos(new Map([[LHOTKA, stampedGeo({ ...at }, 'pick', { now: new Date('2026-12-05T10:00:00Z') })]]));
        expect(DataManager.getData().placesMissed).toEqual({ [JINOV]: { at: '2026-12-05' } });
        DataManager.renamePlaceTo(JINOV, 'Jinov u Lhotky');
        expect(DataManager.getData().placesMissed).toBeUndefined();
    });

    it('stays over a research version, except for a place the research located', () => {
        const previous = tree({ placesMissed: { [LHOTKA]: { at: '2026-12-01' }, [JINOV]: { at: '2026-12-01' } } });
        const next = carryOverTreeDecisions(tree({ places: { [JINOV]: { ...at } } }), previous);
        expect(next.placesMissed).toEqual({ [LHOTKA]: { at: '2026-12-01' } });
    });

    it('reads only valid entries from outside', () => {
        expect(sanitizePlacesMissed({ a: { at: '2026-12-01', q: ['x', 3, ''] }, b: { at: 'yesterday' }, c: 'no' })).toEqual({ a: { at: '2026-12-01', q: ['x'] } });
        expect(sanitizePlacesMissed([])).toBeUndefined();
    });
});

describe('D1: a picked result is "pick"', () => {
    it('is written and read back; an older value never breaks a load', () => {
        expect(stampedGeo({ ...at }, 'pick', { now: new Date('2026-12-05T10:00:00Z') })).toEqual({ ...at, origin: 'pick', at: '2026-12-05' });
        expect(cleanPlaceGeoMeta({ origin: 'pick' })).toEqual({ origin: 'pick' });
        expect(cleanPlaceGeoMeta({ origin: 'agent' })).toEqual({});
        const loaded = migrateData(tree({ places: { [LHOTKA]: { ...at, origin: 'pick', at: '2026-12-05' }, [JINOV]: { ...at, origin: 'nonsense' as 'map' } } }));
        expect(loaded.places?.[LHOTKA]?.origin).toBe('pick');
        expect(loaded.places?.[JINOV]).toEqual({ ...at });
    });
});

describe('zero send: the app’s own bookkeeping of places is no change for the research', () => {
    it('an unchanged tree has 0 place changes and the research’s fingerprint, whatever the origins and misses', () => {
        // The research's version: plain coordinates (GEDCOM MAP), no origin.
        const research = tree({ places: { [LHOTKA]: { ...at }, [JINOV]: { lat: 49.2, lon: 15.3 } } });
        // The tree here: the same coordinates, with every origin an app may write, an older location without one, and a miss.
        const here = migrateData(tree({
            places: {
                [LHOTKA]: { ...at, origin: 'pick', at: '2026-12-05' },
                [JINOV]: { lat: 49.2, lon: 15.3 },
            },
            placesMissed: { [placeKey('Horní Lhotínek')]: { at: '2026-12-05', q: ['Lhotínek'] } },
        }));
        expect(diffOther(research, here)?.places).toEqual({ count: 0, items: [] });
        expect(contentFingerprint(here)).toBe(contentFingerprint(research));
        for (const origin of ['hand', 'map', 'pick'] as const) {
            const other = tree({ places: { [LHOTKA]: { ...at, origin }, [JINOV]: { lat: 49.2, lon: 15.3 } } });
            expect(contentFingerprint(other)).toBe(contentFingerprint(research));
        }
    });
});
