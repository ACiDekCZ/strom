/**
 * Storage safety net of spec 160 (E3), group "the released version": what
 * 3.43.0 stored is read, edited and stored by today's app, and 3.43.0 reads it
 * all again. The older app is its own code from the tag
 * (scripts/e3-released-layer.mjs), not a copy of its rules.
 *
 * The samples in test/fixtures/e3 were stored by 3.43.0 itself. Again:
 *   STROM_E3_RECORD=1 npx vitest run src/__tests__/e3-released.test.ts
 * A really large tree (25 000 people) on request: STROM_E3_LARGE=25000.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HouseUserData, StromData, TreeId } from '../types.js';
import { closeAllPages, openPage, RELEASED, resetPages, type AppPage, type PageOptions } from './helpers/app-page.js';
import { hasSample, readSample, writeSample } from './helpers/disk-file.js';
import { FakeDisk } from './helpers/fake-disk.js';
import { mulberry32 } from './helpers/merge-trees.js';
import { brokenLinks, EDITS as ALL_EDITS, expectSame, HOUSE, house, HOUSES, lock, pass, printOf, printOfData, richTree as wholeTree, settle, storedTree, WAY, WAYS } from './helpers/e3-world.js';
import { giantGedcom } from '../../scripts/giant-tree.mjs';

beforeEach(resetPages);
afterEach(closeAllPages);

/**
 * 3.43.0 throws a house's view from above away whenever it reads a tree (its
 * list of places of images did not know it). The comparisons of the versions
 * go without it; what becomes of it has its own test below.
 */
function withoutView(h: HouseUserData): HouseUserData {
    const { topView: _view, topViewSource: _source, ...rest } = h;
    return rest;
}
function richTree(...args: Parameters<typeof wholeTree>): StromData {
    const data = wholeTree(...args);
    data.houses = { ...data.houses, [HOUSE]: withoutView(data.houses![HOUSE]) };
    return data;
}
const EDITS: typeof ALL_EDITS = {
    ...ALL_EDITS,
    housePictures: (p, r, n) => p.data.setHouseUserData(HOUSES[Math.floor(r() * HOUSES.length)], withoutView(house(7000 + 10 * n)), 'dům'),
    houseView: () => undefined,
};

const PARTS = { persons: 20, backPersons: 10, partSize: 8 };
const PASSWORD = 'vymyšlené heslo 343';
const older = (disk: FakeDisk, o: PageOptions = {}): Promise<AppPage> => openPage(disk, { build: 'released', ...o });

interface Sample { name: string; persons: number; parts?: PageOptions['parts']; password?: string; make?(page: AppPage, id: TreeId): unknown }
const SAMPLES: readonly Sample[] = [
    { name: 'small', persons: 12 },
    { name: 'parts', persons: 45, parts: PARTS },
    { name: 'locked', persons: 12, password: PASSWORD },
    { name: 'locked-parts', persons: 45, parts: PARTS, password: PASSWORD },
    { name: 'photos', persons: 20, make: p => { for (let i = 0; i < 6; i++) EDITS.addPhoto(p, mulberry32(i + 1), i); } },
    { name: 'photos-parts', persons: 45, parts: PARTS, make: p => { for (let i = 0; i < 6; i++) EDITS.addPhoto(p, mulberry32(i + 1), i); } },
    {
        name: 'watched', persons: 20, make: async (p, id) => {
            const data = p.data.getData();
            p.trees.setResearchLink(id, { id: 'vyzkum-smysleny', fingerprint: p.app.contentFingerprint(data), syncedAt: '2026-06-10T09:00:00.000Z', head: 'abc123', live: true } as never);
            await p.app.saveBaseline(id, 'research:vyzkum-smysleny', await p.app.expandedData(data), 1, 'full');
        },
    },
    { name: 'several', persons: 15, make: p => { p.trees.createTreeFromImport(richTree(10, 21), 'Druhý'); p.trees.createTreeFromImport(richTree(8, 22, 0), 'Třetí'); } },
];

/** The print of every tree of the list, as a window reads it. */
async function allPrints(page: AppPage): Promise<Record<string, string>> {
    const open = page.data.getCurrentTreeId()!;
    const out: Record<string, string> = {};
    for (const t of page.trees.getTrees()) {
        await page.data.switchTree(t.id);
        out[t.id] = await printOf(WAY, page);
    }
    await page.data.switchTree(open);
    await settle(page);
    return out;
}
function expectAll(got: Record<string, string>, want: Record<string, string>, what: string): void {
    expect(Object.keys(got).sort(), what).toEqual(Object.keys(want).sort());
    for (const id of Object.keys(want)) expectSame(got[id], want[id], `${what}: ${id}`);
}

it.runIf(process.env.STROM_E3_RECORD)('record the samples', { timeout: 120_000 }, async () => {
    for (const s of SAMPLES) {
        resetPages();
        const way = { ...WAY, form: { name: s.name, parts: s.parts, password: s.password } };
        const { disk, id } = await storedTree(way, richTree(s.persons, 343), { build: 'released' });
        const page = await older(disk, { parts: s.parts, password: s.password });
        await s.make?.(page, id);
        EDITS.editPerson(page, mulberry32(9), 9);
        await settle(page);
        await page.data.snapshotNow('manual');
        pass();
        EDITS.addPerson(page, mulberry32(10), 10);
        await settle(page);
        const prints = await allPrints(page);
        page.close();
        await writeSample(s.name, disk, { by: RELEASED, password: s.password, prints });
    }
});

describe.runIf(!process.env.STROM_E3_RECORD).each(SAMPLES)(`stored by ${RELEASED}: $name`, s => {
    const o: PageOptions = { parts: s.parts, password: s.password };

    it('is read whole, edited and stored; the released version reads the same and goes on', async () => {
        expect(hasSample(s.name)).toBe(true);
        const { disk, about } = readSample(s.name);
        const a = await openPage(disk, o);
        const id = a.data.getCurrentTreeId()!;
        expect(a.trees.isStoredInParts(id)).toBe(!!s.parts);
        expectAll(await allPrints(a), about.prints, 'read today');
        expect(brokenLinks(a.data.getData())).toEqual([]);
        if (s.name === 'watched') expect(a.trees.getTreeMetadata(id)?.research).toMatchObject({ id: 'vyzkum-smysleny', head: 'abc123' });
        const rnd = mulberry32(12);
        for (const [i, e] of Object.values(EDITS).entries()) { pass(); e(a, rnd, i); }
        await settle(a);
        const edited = await allPrints(a);
        a.close();

        const b = await older(disk, o);
        expectAll(await allPrints(b), edited, `read by ${RELEASED}`);
        for (const [i, e] of Object.values(EDITS).entries()) { pass(); e(b, rnd, i + 20); }
        await settle(b);
        const further = await allPrints(b);
        expect(b.events).toEqual([]);
        b.close();

        const c = await openPage(disk, o);
        expectAll(await allPrints(c), further, 'read today again');
        expect([...a.events, ...c.events]).toEqual([]);
    });

    it('a backup of the one is restored by the other', async () => {
        const { disk } = readSample(s.name);
        const a = await openPage(disk, o);
        const id = a.data.getCurrentTreeId()!;
        const [old] = (await a.app.listSnapshots(id)).filter(x => x.reason === 'manual');
        expect(old).toBeDefined();
        const made = await a.data.snapshotNow('manual');
        const then = await printOf(WAY, a);
        expect(await a.data.restoreSnapshot(old.id)).toEqual({ missingImages: 0 });
        await settle(a);
        // What the backup of 3.43.0 holds: the tree without the last person.
        expect(Object.keys(a.data.getData().persons).length).toBe(Object.keys(JSON.parse(then).persons).length - 1);
        expect(brokenLinks(a.data.getData())).toEqual([]);
        a.close();
        const b = await older(disk, o);
        expect(await b.data.restoreSnapshot(made!)).toEqual({ missingImages: 0 });
        await settle(b);
        expectSame(await printOf(WAY, b), then, 'the backup of today');
    });
});

describe.runIf(!process.env.STROM_E3_RECORD).each(WAYS)('$name, beside the released version', way => {
    it('the same edits leave the same records on the disk as in the released version', async () => {
        // Under the limit of E3 nothing may change: not one byte of what is stored.
        const dumps: string[] = [];
        // Someone with no parents is deleted: a deleted child stayed among its
        // parents' couple's children up to 3.44 (the one intended difference).
        const edits: typeof EDITS = {
            ...EDITS, deletePerson: p => { p.data.deletePerson(Object.values(p.data.getData().persons).find(x => x.parentIds.length === 0)!.id); },
        };
        for (const build of ['released', 'today'] as const) {
            resetPages();
            const { disk } = await storedTree(way, richTree(40), { build });
            const page = await way.open(disk, { build });
            const rnd = mulberry32(5);
            for (const [i, e] of Object.values(edits).entries()) { pass(); e(page, rnd, i); await settle(page); }
            const rows = [...disk.rows('trees')].filter(([k]) => k !== '_index').sort(([x], [y]) => (String(x) < String(y) ? -1 : 1));
            dumps.push(JSON.stringify(rows));
            closeAllPages();
        }
        expectSame(dumps[1], dumps[0], 'the stored records');
    });

    it('two windows, one of them older: the one behind is refused, whichever it is', async () => {
        for (const first of ['today', 'released'] as const) {
            resetPages();
            const { disk, id } = await storedTree(way, richTree(40));
            const a = await way.open(disk, { build: first });
            const b = await way.open(disk, { build: first === 'today' ? 'released' : 'today' });
            EDITS.addPhoto(a, mulberry32(1), 1);
            EDITS.deletePerson(a, mulberry32(2), 2);
            await settle(a);
            await new Promise(r => setTimeout(r, 5));
            const want = await printOf(way, a);
            EDITS.editPerson(b, mulberry32(3), 3);
            await settle(b);
            expect(b.events, first).toContain('strom:save-stale');
            for (const build of ['today', 'released'] as const) {
                const c = await way.open(disk, { build });
                expect(c.trees.isTreeUnreadable(id)).toBe(false);
                expectSame(await printOf(way, c), want, `${first} first, read by ${build}`);
                c.crash();
            }
            closeAllPages();
        }
    });

    it('a house\'s view from above stays in today\'s app; the released version loses it and nothing else', async () => {
        const { disk } = await storedTree(way, wholeTree(40));
        const a = await way.open(disk);
        a.data.updatePerson(Object.values(a.data.getData().persons)[2].id, { birthPlace: 'Hájovna' } as never);
        await settle(a);
        const whole = await printOf(way, a);
        a.close();
        const again = await way.open(disk);
        expectSame(await printOf(way, again), whole, 'read today');
        expect((JSON.parse(whole) as StromData).houses![HOUSE]).toMatchObject(house(90));
        again.close();
        const without = (print: string): string => {
            const data = JSON.parse(print) as StromData;
            data.houses![HOUSE] = withoutView(data.houses![HOUSE]);
            return printOfData(data);
        };
        const b = await way.open(disk, { build: 'released' });
        const old = await printOf(way, b);
        // Once 3.43.0 is replaced by a release that keeps the view, this line fails: compare the whole trees then.
        expect((JSON.parse(old) as StromData).houses![HOUSE].topView).toBeUndefined();
        expectSame(without(old), without(whole), `read by ${RELEASED}`);
        pass();
        EDITS.editPerson(b, mulberry32(4), 4);
        await settle(b);
        const further = await printOf(way, b);
        b.close();
        const c = await way.open(disk);
        expectSame(without(await printOf(way, c)), without(further), 'read today again');
        expect(c.events).toEqual([]);
    });

    it('the released version reads the tree whole wherever today\'s save was cut', async () => {
        const { disk, id } = await storedTree(way, richTree(40));
        const a = await way.open(disk);
        const before = await printOf(way, a);
        const disks: FakeDisk[] = [];
        disk.onWritten = () => { disks.push(disk.copy()); };
        EDITS.addPhoto(a, mulberry32(1), 1);
        EDITS.marry(a, mulberry32(2), 2);
        await settle(a);
        disk.onWritten = null;
        const after = await printOf(way, a);
        for (const [i, d] of disks.entries()) {
            const b = await way.open(d, { build: 'released' });
            expect(b.trees.isTreeUnreadable(id)).toBe(false);
            const print = await printOf(way, b);
            if (print !== after) expectSame(print, before, `after write ${i}`);
            b.crash();
        }
    });
});

it.runIf(!process.env.STROM_E3_RECORD)('a large tree goes between the versions whole', { timeout: 600_000 }, async () => {
    const persons = Number(process.env.STROM_E3_LARGE ?? 1500);
    // In CI a smaller tree over a lower limit; on request the real limits with a really large one.
    const parts = process.env.STROM_E3_LARGE ? undefined : { persons: 1000, backPersons: 800, partSize: 300 };
    const disk = new FakeDisk();
    const maker = await older(disk, { parts });
    const tree = maker.app.convertToStrom(maker.app.parseGedcom(giantGedcom(persons, { photos: 'tiny' }).text)).data;
    const id = maker.trees.createTreeFromImport(tree, 'Velký');
    await settle(maker);
    await maker.data.switchTree(id);
    await settle(maker);
    const print = await printOf(WAY, maker);
    expect(Object.keys(maker.data.getData().persons).length).toBe(persons);
    expect(maker.trees.isStoredInParts(id)).toBe(persons > 1000);
    maker.close();
    const a = await openPage(disk, { parts });
    await a.data.switchTree(id);
    expectSame(await printOf(WAY, a), print);
    expect(brokenLinks(a.data.getData())).toEqual([]);
    const rnd = mulberry32(1);
    for (const [i, e] of Object.values(EDITS).entries()) e(a, rnd, i);
    await settle(a);
    const edited = await printOf(WAY, a);
    a.close();
    const b = await older(disk, { parts });
    await b.data.switchTree(id);
    expectSame(await printOf(WAY, b), edited);
    expect([...a.events, ...b.events]).toEqual([]);
});

