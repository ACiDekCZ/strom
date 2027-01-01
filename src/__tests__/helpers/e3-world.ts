/**
 * The trees, the ways of storing and loading them and the comparisons of the
 * storage safety net (spec 160, E3). A new way of loading or storing a tree is
 * one more entry in LOADING_MODES or STORED_FORMS: every test of the net then
 * runs for it as well.
 */
import { createHash } from 'node:crypto';
import type { HouseUserData, PersonId, StromData, TreeId } from '../../types.js';
import { bigTree } from './big-tree.js';
import { mulberry32 } from './merge-trees.js';
import { FakeDisk } from './fake-disk.js';
import { clock, openPage, type AppPage, type PageOptions, type PartsLimits } from './app-page.js';

// ---- the parameters ----

export interface LoadingMode {
    name: string;
    /** Open a window over the disk with the tree open, the way this mode loads it. */
    open(disk: FakeDisk, o: PageOptions): Promise<AppPage>;
    /** The whole tree as the mode gives it to one who asks for all of it. */
    whole(page: AppPage): Promise<StromData>;
}

/** How a tree comes from the disk. Today only whole; E3 adds "in parts" here. */
export const LOADING_MODES: readonly LoadingMode[] = [
    { name: 'whole', open: openPage, whole: async page => page.app.expandedData(page.data.getData()) },
];

export interface StoredForm { name: string; parts?: PartsLimits; password?: string }
const SMALL_PARTS: PartsLimits = { persons: 20, backPersons: 10, partSize: 8 };
const PASSWORD = 'vymyšlené heslo 160';

/** What a tree looks like on the disk. */
export const STORED_FORMS: readonly StoredForm[] = [
    { name: 'one record' },
    { name: 'parts', parts: SMALL_PARTS },
    { name: 'one record, locked', password: PASSWORD },
    { name: 'parts, locked', parts: SMALL_PARTS, password: PASSWORD },
];

export interface Way { name: string; mode: LoadingMode; form: StoredForm; open(disk: FakeDisk, o?: PageOptions): Promise<AppPage> }
/** Every loading mode with every stored form. */
export const WAYS: readonly Way[] = LOADING_MODES.flatMap(mode => STORED_FORMS.map(form => ({
    name: `${mode.name} / ${form.name}`, mode, form,
    open: (disk: FakeDisk, o: PageOptions = {}) => mode.open(disk, { parts: form.parts, password: form.password, ...o }),
})));
export const WAY = WAYS[0];

// ---- a tree with something of everything ----

/** An invented picture: a data URL of `bytes` random bytes, its first ones those of a JPEG. */
export function picture(seed: number, bytes = 900): string {
    const rnd = mulberry32(seed);
    const b = Buffer.alloc(bytes, 0);
    for (let i = 0; i < bytes; i++) b[i] = Math.floor(rnd() * 256);
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b);
    return `data:image/jpeg;base64,${b.toString('base64')}`;
}

/** A house of the tree, with a picture in each place a house may keep one (HOUSE_IMAGE_FIELDS of image-places.ts). */
export const HOUSE = 'Mrholín|12';
export const HOUSES: readonly string[] = [HOUSE, 'Sklenná|7'];
export function house(seed: number): HouseUserData {
    const crop = { region: { x: 0, y: 0, w: 1, h: 1 } };
    return {
        portrait: picture(seed), portraitSource: { ...crop, by: 'user', from: { kind: 'own' }, view: 'street' }, photo: picture(seed + 1),
        topView: picture(seed + 2), topViewSource: { ...crop, by: 'user', from: { kind: 'web', url: 'https://example.invalid/mapa' }, view: 'map' },
    };
}

/** An invented tree of `persons` people with every kind of record the app stores. */
export function richTree(persons: number, seed = 160, photos = 3): StromData {
    const data = bigTree(persons, seed) as StromData & Record<string, unknown>;
    const people = Object.values(data.persons);
    const at = '2026-05-01T08:00:00.000Z';
    data.media = {};
    for (let i = 0; i < Math.min(photos, people.length); i++) {
        const p = people[i];
        // The first two are the same picture: stored once, named twice.
        data.media[`m${i}`] = {
            id: `m${i}`, name: `snímek ${i}.jpg`, mimeType: 'image/jpeg', dataUrl: picture(Math.max(1, i)), sizeBytes: 900,
            places: [{ on: 'person', id: p.id }], addedAt: at,
        } as never;
    }
    people[0].photo = picture(77);
    people[0].events = [
        { id: 'e1', type: 'occupation', date: '1700', place: 'Mrholín', description: 'Rychtář 👨‍🌾', sourceIds: ['s1'] },
        { id: 'e2', type: 'residence', date: '1710', place: 'Sklenná 12' },
    ] as never;
    people[1].story = { title: 'Příběh', status: 'draft', text: 'První řádek\n\nDruhý s „uvozovkami“ a znakem é (e\u0301).' } as never;
    Object.assign(data.sources!.s1, { transcript: 'Léta Páně 1700…', excerpts: [], url: 'https://example.invalid/kniha' });
    data.places = { mrholín: { lat: 49.5, lon: 15.25, at } } as never;
    data.surnameVariants = [['Trubanec', 'Trubanecz']];
    data.houses = { [HOUSE]: house(90), 'Mrholín|3': { name: 'U Smyšlenců' } };
    data.personLists = [{ id: 'l1', name: 'K prověření', dynamic: false, personIds: people.slice(0, 3).map(p => p.id), createdAt: at, updatedAt: at }] as never;
    return data;
}

// ---- comparisons ----

/**
 * The print of a tree: its whole text, images with their data. Two same prints
 * are the same tree byte by byte; only the sections of the tree stand in one
 * order, and the format's number (not kept in memory) is left out.
 */
export const printOf = async (way: Pick<Way, 'mode'>, page: AppPage): Promise<string> => printOfData(await way.mode.whole(page));
export function printOfData(data: StromData): string {
    const d = data as unknown as Record<string, unknown>;
    return JSON.stringify(Object.fromEntries(Object.keys(d).filter(k => k !== 'version' && d[k] !== undefined).sort().map(k => [k, d[k]])));
}
export const shaOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Where two prints part, for a readable failure (never the whole trees). */
export function differenceOf(got: string, want: string): string | null {
    if (got === want) return null;
    let i = 0;
    while (i < got.length && got[i] === want[i]) i++;
    const cut = (s: string): string => s.slice(Math.max(0, i - 60), i + 60);
    return `at ${i} of ${want.length} (got ${got.length}):\n  got  …${cut(got)}…\n  want …${cut(want)}…`;
}

/** What is wrong with the links of a tree: an end that does not exist, a link of one side only, a link twice, a house's picture gone from beside its source. */
export function brokenLinks(data: StromData): string[] {
    const out: string[] = [];
    const twice = (what: string, ids: readonly string[]): void => { if (new Set(ids).size !== ids.length) out.push(`${what}: twice`); };
    for (const [id, p] of Object.entries(data.persons)) {
        if (p.id !== id) out.push(`person ${id} under another id`);
        twice(`${id} parents`, p.parentIds); twice(`${id} children`, p.childIds); twice(`${id} partnerships`, p.partnerships);
        for (const x of p.parentIds) if (!data.persons[x]?.childIds.includes(p.id)) out.push(`${id} ← parent ${x}`);
        for (const x of p.childIds) if (!data.persons[x]?.parentIds.includes(p.id)) out.push(`${id} → child ${x}`);
        for (const x of p.partnerships) {
            const u = data.partnerships[x];
            if (!u || (u.person1Id !== id && u.person2Id !== id)) out.push(`${id} partnership ${x}`);
        }
    }
    for (const [id, u] of Object.entries(data.partnerships)) {
        twice(`${id} children`, u.childIds);
        for (const x of [u.person1Id, u.person2Id]) if (x && !data.persons[x]?.partnerships.includes(u.id)) out.push(`${id} partner ${x}`);
    }
    // A picture of a house and its source go together: one thrown away leaves the source behind.
    for (const [id, h] of Object.entries(data.houses ?? {})) {
        if (h.portraitSource && !h.portrait) out.push(`${id} without its portrait`);
        if (h.topViewSource && !h.topView) out.push(`${id} without its view from above`);
    }
    return out;
}

/** Children of a couple the tree does not have (what deletePerson leaves: see the known fault in e3-today.test.ts). */
export const goneChildren = (data: StromData): string[] =>
    Object.values(data.partnerships).flatMap(u => u.childIds.filter(c => !data.persons[c]).map(c => `${u.id} child ${c}`));

/** Check that two prints are the same tree; the failure shows where they part, not the trees. */
export function expectSame(got: string, want: string, what = 'the tree'): void {
    const d = differenceOf(got, want);
    if (d) throw new Error(`${what} differs ${d}`);
}

// ---- steps ----

/** Time goes on (two edits never stand at the same moment). */
export const pass = (ms = 1000): void => { clock.now += ms; };

/** Everything the window wanted to store is stored (or the window died on the way). */
export const settle = (page: AppPage): Promise<void> => page.orDeath(page.trees.flush()).then(() => undefined);

/** Encryption on, as the user switches it on. */
export async function lock(page: AppPage, password: string): Promise<void> {
    await page.app.CryptoSession.unlock(password);
    const r = await page.app.switchEncryption('on');
    if (r !== 'done') throw new Error(`encryption: ${r}`);
}

/** A disk with one tree stored in the way's form, and the tree's id. The window that made it is closed. */
export async function storedTree(way: Way, tree: StromData, o: PageOptions = {}): Promise<{ disk: FakeDisk; id: TreeId }> {
    const disk = new FakeDisk();
    const page = await openPage(disk, { parts: way.form.parts, ...o });
    if (way.form.password) await lock(page, way.form.password);
    const first = page.data.getCurrentTreeId();
    const id = page.trees.createTreeFromImport(structuredClone(tree), 'Zkušební strom');
    await settle(page);
    await page.data.switchTree(id);
    if (first) await page.trees.deleteTree(first);
    await settle(page);
    page.close();
    pass();
    return { disk, id };
}

// ---- edits ----

type Edit = (page: AppPage, rnd: () => number, n: number) => unknown;
const people = (page: AppPage): PersonId[] => Object.keys(page.data.getData().persons) as PersonId[];
const one = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
const someone = (page: AppPage, rnd: () => number): PersonId => one(rnd, people(page));
const newPerson = (rnd: () => number, n: number): never => ({
    firstName: one(rnd, ['Zvonimil', 'Bořislava', 'Ctirad', 'Dobrava']), lastName: `Smyšlenec ${n}`,
    gender: rnd() < 0.5 ? 'male' : 'female', birthDate: `${1700 + Math.floor(rnd() * 200)}`,
} as never);

/** The edits a user makes, each by the data's public call. */
export const EDITS: Readonly<Record<string, Edit>> = {
    addPerson: (p, r, n) => p.data.createPerson(newPerson(r, n)),
    editPerson: (p, r, n) => p.data.updatePerson(someone(p, r), { birthPlace: `Místo ${n}`, notes: r() < 0.3 ? `Poznámka ${n}\ns řádkem` : undefined } as never),
    deletePerson: (p, r) => { if (people(p).length > 5) p.data.deletePerson(someone(p, r)); },
    addChild: (p, r, n) => {
        const u = one(r, Object.values(p.data.getData().partnerships));
        if (!u) return;
        const child = p.data.createPerson(newPerson(r, n));
        for (const parent of [u.person1Id, u.person2Id]) if (p.data.getPerson(parent)) p.data.addParentChild(parent, child.id, u.id);
    },
    marry: (p, r, n) => { const who = someone(p, r); p.data.createPartnership(who, p.data.createPerson(newPerson(r, n)).id); },
    partWays: (p, r) => { const u = one(r, Object.values(p.data.getData().partnerships)); if (u?.person2Id) p.data.removePartnership(u.person1Id, u.person2Id); },
    takeFromParent: (p, r) => {
        const c = one(r, Object.values(p.data.getData().persons).filter(x => x.parentIds.length > 0));
        if (c) p.data.removeParentChild(c.parentIds[0], c.id);
    },
    addEvent: (p, r, n) => p.data.addLifeEvent(someone(p, r), { type: 'residence', date: `${1700 + (n % 200)}`, place: 'Bučinov' } as never),
    addSource: (p, r, n) => { const s = p.data.addSource({ title: `Kniha ${n}` } as never); if (s) p.data.citePerson(someone(p, r), s.id); },
    removeSource: (p, r) => { const s = one(r, Object.keys(p.data.getData().sources ?? {})); if (s) p.data.removeSource(s); },
    addPhoto: (p, r, n) => p.data.addAttachment(someone(p, r), { name: `foto ${n}.jpg`, mimeType: 'image/jpeg', dataUrl: picture(5000 + n), sizeBytes: 900 } as never),
    housePictures: (p, r, n) => p.data.setHouseUserData(one(r, HOUSES), house(7000 + 10 * n), 'dům'),
    houseView: p => {
        // The portrait removed: the view from above takes its place.
        const was = p.data.getData().houses?.[HOUSE];
        if (was?.topView) p.data.setHouseUserData(HOUSE, { portrait: was.topView, portraitSource: was.topViewSource }, 'dům');
    },
    editCouple: (p, r, n) => { const u = one(r, Object.values(p.data.getData().partnerships)); if (u) p.data.updatePartnership(u.id, { startPlace: `Mrholín ${n}` } as never); },
};
