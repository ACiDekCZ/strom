/**
 * Spec 191 K5.5: the lists of people a released version stored read, save, travel and come back exactly as they were,
 * `updated` included. The trees in fixtures/lists-191 were made by the real builds of 3.27.0, 3.30.0, 3.37.0, 3.39.0,
 * 3.41.0 and 3.42.0-beta.2 (their own list API, backup, saved HTML, GEDCOM of the research and gift); every person is
 * invented. The expectation is always the fixture itself, never what this code makes of it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Stores = Map<string, Map<string, unknown>>;
const stores: Stores = new Map();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}
vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        set(store: string, key: string, value: unknown): Promise<void> { st(store).set(key, structuredClone(value)); return Promise.resolve(); },
        setTogether(writes: { store: string; key: string; value: unknown }[]): Promise<void> {
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
            return Promise.resolve();
        },
        async delete(store: string, key: string): Promise<void> { st(store).delete(key); },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string): Promise<string[]> { return [...st(store).keys()]; },
        async getAll<T>(store: string): Promise<T[]> { return [...st(store).values()] as T[]; },
        async flush(): Promise<void> {},
    },
}));

import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { carryOverMedia } from '../research-link.js';
import { keepPersonListData } from '../person-lists-data.js';
import { mergeListsIn, type RawAppItem } from '../ged-lists.js';
import { listSnapshots, getSnapshotJson } from '../snapshots.js';
import { noteFilesChanged, toldDifferences } from '../files-told.js';
import type { PersonList, StromData, TreeId, TreeMetadata } from '../types.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'lists-191');
interface Fixture { app: string; trees: { stored: StromData; backup: StromData; html: { data: StromData }; gedcom: string; gift?: { data: StromData } }[] }
const FIXTURES = readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Fixture);
const CASES = FIXTURES.flatMap(f => f.trees.map((t, i) => ({ name: `${f.app} #${i}`, ...t })));

/** All a tree holds of lists; what is missing stays missing. */
const lists = (d: StromData): Record<string, unknown> =>
    JSON.parse(JSON.stringify({ lists: d.personLists, dropped: d.personListsDropped, deleted: d.personListsDeleted }));
const read = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
const SENT_BY_33: Record<string, string> = {
    '3.27.0 #0': '95cb9b4f84ceff13',
    '3.27.0 #1': '95cb9b4f84ceff13',
    '3.30.0 #0': '820b98883cc41aea',
    '3.30.0 #1': '1fd9f150721aa02f',
    '3.37.0 #0': 'ac200a17f1a32111',
    '3.37.0 #1': '4104daa75318e16a',
    '3.39.0 #0': '388819836ec4fff2',
    '3.39.0 #1': '4bc2fa25efbb29ac',
    '3.41.0 #0': '5642a999a6cc9b97',
    '3.41.0 #1': '63535a2a5de3614b',
    '3.42.0-beta.2 #0': 'ec2c83d21e5db401',
    '3.42.0-beta.2 #1': '8a7de02ee4cfb4fe',
};
const T1 = 't1' as TreeId;
const T2 = 't2' as TreeId;
const meta = (id: TreeId, name: string): TreeMetadata => ({ id, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 });

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00Z') });
    stores.clear();
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.stubGlobal('window', new EventTarget());
    Object.assign(TreeManager as unknown as Record<string, unknown>, {
        index: { version: 1, activeTreeId: T1, trees: [meta(T1, 'Other'), meta(T2, 'Released')] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(), preMigrationStates: new Map(),
    });
    st('trees').set(T1, { version: 33, persons: {}, partnerships: {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the fixtures hold every form of a list of people a release could store', () => {
    it('one of each', () => {
        const all = CASES.flatMap(c => c.stored.personLists ?? []);
        const has = (what: string, f: (l: PersonList) => unknown): void => expect(all.some(l => !!f(l)), what).toBe(true);
        for (const k of ['added', 'rods', 'ancestors', 'descendants', 'tableFilter']) has(k, l => l.rule?.kind === k);
        has('fixed', l => !l.dynamic && !l.rule && !l.custom);
        has('frozen', l => !l.dynamic && l.rule && l.personIds?.length);
        has('checklist', l => l.checklist && l.done?.length);
        has('removed', l => l.removed?.length);
        has('own rule, automatic', l => l.custom?.auto);
        has('own rule, once', l => l.custom && !l.custom.auto);
        has('a rule of a newer app', l => l.customUnknown);
        has('proposed by an agent', l => l.proposed?.length && l.request && l.origin?.by === 'agent');
        has('alert on', l => l.alert?.on);
        has('alert off', l => l.alert && !l.alert.on);
        has('notes', l => l.personNotes?.length);
        expect(CASES.some(c => c.stored.personListsDropped?.length)).toBe(true);
        expect(CASES.some(c => c.stored.personListsDeleted?.length)).toBe(true);
        expect(CASES.some(c => !c.stored.personLists)).toBe(true);
        expect(all.some(l => 'kind' in l)).toBe(false);
    });
});

describe.each(CASES)('lists of $name', c => {
    const before = lists(c.stored);

    it('read: every field and time as stored, twice in a row too', () => {
        const once = migrateData(structuredClone(c.stored));
        expect(lists(once)).toEqual(before);
        expect(migrateData(structuredClone(once))).toEqual(once);
    });

    it('opened, a person added, saved and opened again; the state before is backed up as stored', async () => {
        st('trees').set(T2, structuredClone(c.stored));
        expect(await DataManager.switchTree(T2)).toBe(true);
        expect(lists(DataManager.getData())).toEqual(before);
        DataManager.createPerson({ firstName: 'Radegunda', lastName: 'Ostrovid', gender: 'female' });
        await TreeManager.flush();
        expect(lists(st('trees').get(T2) as StromData)).toEqual(before);
        const backups = (await listSnapshots(T2)).filter(m => m.reason === 'pre-migration');
        for (const b of backups) expect(JSON.parse((await getSnapshotJson(b.id))!)).toEqual(c.stored);
        expect(await DataManager.switchTree(T1)).toBe(true);
        expect(await DataManager.switchTree(T2)).toBe(true);
        expect(lists(DataManager.getData())).toEqual(before);
    });

    it('the backup, the saved HTML and the gift read as they were written', () => {
        for (const d of [c.backup, c.html.data, c.gift?.data]) if (d) expect(lists(migrateData(structuredClone(d)))).toEqual(lists(d));
        expect(lists(c.backup)).toEqual(before);
    });

    it('the GEDCOM of that version merges in without a change; so does one written now', () => {
        const own = migrateData(structuredClone(c.stored));
        const now = exportToGedcom(structuredClone(own), 'Ostrovid', { appRecords: true }).content;
        for (const ged of [c.gedcom, now]) {
            const next = { ...read(ged), persons: structuredClone(own.persons), partnerships: structuredClone(own.partnerships) };
            const back = keepPersonListData(carryOverMedia(next, own).data, own, '2026-12-24T12:00:00Z');
            expect(back.personLists).toEqual(own.personLists);
            expect(back.personListsDropped).toEqual(own.personListsDropped);
        }
        // Only the records of lists: the rest of the file is not this test's word.
        const records = (g: string): unknown[] => ((parseGedcom(g) as unknown as { appItems?: RawAppItem[] }).appItems ?? []).map(r => ({ ...r, data: r.data ? JSON.parse(r.data) as unknown : undefined }));
        if (c.gedcom.includes('_STROM_LISTS')) expect(records(now)).toEqual(records(c.gedcom));
    });

    it('the GEDCOM read as a new tree (a phone, an import) keeps each list under its id, name and time', () => {
        if (!c.gedcom.includes('_STROM_LISTS')) return;
        const d = read(c.gedcom);
        const stable = mergeListsIn(d, { persons: {}, partnerships: {} } as StromData).personLists ?? [];
        // The people have the file's own ids here; all else is the list itself.
        const bare = (l: PersonList): unknown => ({
            id: l.id, name: l.name, updated: l.updated, dynamic: l.dynamic, sort: l.sort, rule: l.rule?.kind, alert: l.alert, checklist: l.checklist,
            people: l.personIds?.length, removed: l.removed?.length, done: l.done?.length, notes: l.personNotes?.map(n => n.note), request: l.request, origin: l.origin,
        });
        expect(stable.map(bare)).toEqual((c.stored.personLists ?? []).map(bare));
    });

    it('an unchanged tree has nothing to tell the research, and its lists go out letter for letter as before', () => {
        const own = migrateData(structuredClone(c.stored));
        const kinds = { put: ['list'], off: ['list'] } as const;
        const told = noteFilesChanged(undefined, own, { ...own, personLists: undefined, personListsDropped: undefined });
        expect(Object.keys(told ?? {}).length).toBe((c.stored.personLists?.length ?? 0) + (c.stored.personListsDropped?.length ?? 0));
        const again = migrateData(JSON.parse(JSON.stringify(own)));
        expect(toldDifferences(told, again, kinds)).toEqual([]);
        // The words of data version 33, before the lists of houses and files came: a changed letter would be a change sent.
        expect(createHash('sha256').update(JSON.stringify([again.personLists, told])).digest('hex').slice(0, 16)).toBe(SENT_BY_33[c.name]);
    });
});
