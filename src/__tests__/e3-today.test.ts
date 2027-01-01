/**
 * Storage safety net of spec 160 (E3), group "today's behaviour": whatever the
 * way a tree is stored and loaded (helpers/e3-world.ts WAYS), the tree read
 * back is the tree in the window byte by byte, and what goes out of the app is
 * the same whether it goes from the window that edited or from one that read.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StromData } from '../types.js';
import { closeAllPages, openPage, resetPages, type AppPage } from './helpers/app-page.js';
import { mulberry32 } from './helpers/merge-trees.js';
import type { FakeDisk } from './helpers/fake-disk.js';
import {
    brokenLinks, EDITS, expectSame, goneChildren, HOUSE, house, pass, picture, printOf, printOfData, richTree, settle, storedTree, WAYS, type Way,
} from './helpers/e3-world.js';

beforeEach(resetPages);
afterEach(closeAllPages);

/** The tree as a window that starts now reads it. */
async function readAgain(way: Way, disk: FakeDisk): Promise<string> {
    const page = await way.open(disk);
    const print = await printOf(way, page);
    page.crash();
    return print;
}
const gedcomOf = (p: AppPage, d: StromData): string =>
    p.app.exportToGedcom(d, 'Zkušební strom', { research: { id: 'vyzkum-smysleny', head: 'abc123', appTree: 'x' }, titles: 'tags' }).content;
const download = async (p: AppPage): Promise<string> => p.downloads[p.downloads.length - 1].blob.text();

describe.each(WAYS)('$name', way => {
    it('a stored tree is read back as it was given', async () => {
        const tree = richTree(45);
        const { disk } = await storedTree(way, tree);
        const page = await way.open(disk);
        expectSame(await printOf(way, page), printOfData(page.app.migrateData(structuredClone(tree))));
        expect(brokenLinks(page.data.getData())).toEqual([]);
        expect(page.events).toEqual([]);
        // The form is the one asked for.
        const id = page.data.getCurrentTreeId()!;
        expect(page.trees.isStoredInParts(id)).toBe(!!way.form.parts);
        expect((await page.trees.storedForm(id))?.encrypted).toBe(!!way.form.password);
    });

    it('each kind of edit is stored, taken back by Undo and made again by Redo', async () => {
        const { disk } = await storedTree(way, richTree(45));
        const page = await way.open(disk);
        const rnd = mulberry32(7);
        let n = 0;
        for (const [name, edit] of Object.entries(EDITS)) {
            const before = await printOf(way, page);
            pass();
            edit(page, rnd, n++);
            await settle(page);
            const after = await printOf(way, page);
            expect(after === before, `${name} changed nothing`).toBe(false);
            expectSame(await readAgain(way, disk), after, `${name}, read again`);
            expect(brokenLinks(page.data.getData()), name).toEqual([]);
            // Some edits are two steps (a new person, then its link): back to where it was, and again.
            let steps = 0;
            while (await printOf(way, page) !== before && page.data.undo()) steps++;
            await settle(page);
            expectSame(await readAgain(way, disk), before, `${name}, undone`);
            while (steps-- > 0) page.data.redo();
            await settle(page);
            expectSame(await printOf(way, page), after, `${name}, redone in the window`);
            expectSame(await readAgain(way, disk), after, `${name}, redone`);
        }
        expect(page.events).toEqual([]);
    });

    it('a merge is stored whole, and Undo brings the tree before it', async () => {
        const { disk, id } = await storedTree(way, richTree(40));
        const page = await way.open(disk);
        const before = await printOf(way, page);
        const incoming = richTree(40);
        const first = Object.values(incoming.persons)[0];
        first.notes = 'Poznámka z druhého stromu';
        const extra = page.app.migrateData(richTree(12, 99));
        for (const [k, p] of Object.entries(extra.persons)) {
            const re = (x: string): never => `x${x}` as never;
            incoming.persons[re(k)] = { ...p, id: re(k), parentIds: p.parentIds.map(re), childIds: p.childIds.map(re), partnerships: p.partnerships.map(re) };
        }
        for (const [k, u] of Object.entries(extra.partnerships)) {
            const re = (x: string): never => `x${x}` as never;
            incoming.partnerships[re(k)] = { ...u, id: re(k), person1Id: re(u.person1Id), person2Id: re(u.person2Id), childIds: u.childIds.map(re) };
        }
        const backup = await page.data.backupBeforeMerge(id);
        const result = await page.app.executeMerge(page.app.createMergeState(page.data.getData(), incoming));
        expect(result.success).toBe(true);
        expect(await page.trees.saveTreeDataConfirmed(id, result.mergedData)).toBe(true);
        expect(page.data.adoptMergeResult(id, result.mergedData, 'merge')).toBe(true);
        await settle(page);
        const merged = await printOf(way, page);
        expect(Object.keys(page.data.getData().persons).length).toBeGreaterThan(40);
        expect(brokenLinks(page.data.getData())).toEqual([]);
        expectSame(await readAgain(way, disk), merged, 'merged');
        page.data.undo();
        await settle(page);
        expectSame(await readAgain(way, disk), before, 'after Undo');
        const kept = await page.app.getSnapshotPayload(backup.id);
        expectSame(printOfData(page.app.migrateData(JSON.parse(kept!.json))), before, 'the backup before the merge');
    });

    it('GEDCOM, JSON and the attached file go out the same from the tree edited and the tree read', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        const rnd = mulberry32(3);
        for (const [i, e] of Object.values(EDITS).entries()) e(a, rnd, i);
        await settle(a);
        const whole = await way.mode.whole(a);
        const b = await way.open(disk);
        expectSame(gedcomOf(b, await way.mode.whole(b)), gedcomOf(a, whole), 'GEDCOM');
        // Every person is in the GEDCOM, and comes back from it.
        const back = a.app.convertToStrom(a.app.parseGedcom(gedcomOf(a, whole))).data;
        const real = Object.values(whole.persons).filter(p => !p.isPlaceholder);
        expect(Object.values(back.persons).filter(p => !p.isPlaceholder).length).toBe(real.length);
        for (const p of [a, b]) await p.data.exportTreeJSON(id);
        expectSame(await download(b), await download(a), 'JSON');
        expectSame(printOfData(a.app.migrateData(JSON.parse(await download(a)))), printOfData(a.app.migrateData(whole)), 'the JSON read');
        if (!way.form.password) {
            const file = JSON.parse(await b.data.buildAttachedFileJson(id)) as StromData;
            expectSame(printOfData(file), printOfData(whole), 'the attached file');
        }
    });

    it('a send to the research holds what changed since the last one and nothing else', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        const base = await way.mode.whole(a);
        const fingerprint = a.app.contentFingerprint(a.data.getData());
        a.trees.setResearchLink(id, { id: 'vyzkum-smysleny', fingerprint, syncedAt: '2026-06-10T09:00:00.000Z', head: 'abc123' });
        await a.app.saveBaseline(id, 'research:vyzkum-smysleny', base, 1, 'full');
        await settle(a);
        const changes = async (p: AppPage): Promise<{ persons: string[]; other: number }> => {
            const sent = p.app.migrateData((await p.app.expandedData(await p.app.loadBaseline('research:vyzkum-smysleny')))!);
            const now = await way.mode.whole(p);
            return { persons: p.app.diffByPerson(sent, now).map(c => String(c.personId)), other: p.app.otherRowCount(p.app.diffOther(sent, now)) };
        };
        // A tree just read, nothing edited: nothing to send (the zero send).
        const b = await way.open(disk);
        expect(await changes(b)).toEqual({ persons: [], other: 0 });
        expect(b.app.contentFingerprint(b.data.getData())).toBe(b.trees.getTreeMetadata(id)!.research!.fingerprint);
        // One person edited: that one, also from a window that only read it.
        const who = Object.keys(b.data.getData().persons)[7];
        b.data.updatePerson(who as never, { birthPlace: 'Hájovna' } as never);
        await settle(b);
        const c = await way.open(disk);
        for (const p of [b, c]) {
            expect(await changes(p)).toEqual({ persons: [who], other: 0 });
            expect(p.app.contentFingerprint(p.data.getData())).not.toBe(fingerprint);
            expect(p.trees.researchBaseOf(id)).toMatchObject({ head: 'abc123', fingerprint });
        }
    });

    it('a backup gives the tree back as it was', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        const before = await printOf(way, a);
        const snap = await a.data.snapshotNow('manual');
        const rnd = mulberry32(11);
        for (const [i, e] of Object.values(EDITS).entries()) { pass(); e(a, rnd, i); }
        await settle(a);
        // In the edited window and in one that only read the edited tree.
        const b = await way.open(disk);
        expect((await b.app.listSnapshots(id)).map(s => s.id)).toContain(snap);
        expect(await b.data.restoreSnapshot(snap!)).toEqual({ missingImages: 0 });
        await settle(b);
        expectSame(await readAgain(way, disk), before);
        b.data.undo();
        await settle(b);
        expectSame(await readAgain(way, disk), await printOf(way, a), 'the restore undone');
    });

    it('switching trees leaves both as they were, also with an edit just made', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const page = await way.open(disk);
        const other = page.trees.createTreeFromImport(richTree(30, 5), 'Druhý');
        await settle(page);
        const prints: Record<string, string> = {};
        const rnd = mulberry32(4);
        for (let i = 0; i < 3; i++) {
            for (const t of [id, other]) {
                // The edit's save is still on its way when the next switch starts.
                expect(await page.data.switchTree(t)).toBe(true);
                if (prints[t]) expectSame(await printOf(way, page), prints[t], `${t}, round ${i}`);
                EDITS.addPerson(page, rnd, i);
                EDITS.addPhoto(page, rnd, i);
                prints[t] = await printOf(way, page);
            }
        }
        await settle(page);
        for (const t of [id, other]) {
            await page.data.switchTree(t);
            expectSame(await printOf(way, page), prints[t], t);
        }
    });

    it('the cleanup of images takes none a tree, its Undo or its backup still names', async () => {
        const { disk } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        // Another tree, not open when the cleanup runs: some pictures of this one, and one only it has.
        const second = richTree(8, 3);
        Object.values(second.persons)[1].photo = picture(4321);
        const other = a.trees.createTreeFromImport(structuredClone(second), 'Druhý');
        EDITS.addPhoto(a, mulberry32(1), 1);
        await settle(a);
        const withPhotos = await printOf(way, a);
        // Against the pictures as made, not only against what the window holds of them.
        expect((JSON.parse(withPhotos) as StromData).houses![HOUSE]).toMatchObject(house(90));
        const snap = await a.data.snapshotNow('manual');
        a.data.runBatch('no photos', () => {
            for (const m of Object.keys(a.data.getData().media ?? {})) a.data.removeMedia(m);
            a.data.setHouseUserData(HOUSE, undefined, 'dům');
        });
        expect(a.data.getData().houses?.[HOUSE]).toBeUndefined();
        await settle(a);
        // An image nothing names, so that the cleanup is seen to work.
        const media = disk.rows('media');
        const [key, value] = [...media].find(([k]) => String(k).startsWith('p:') || String(k).startsWith('e:'))!;
        const stray = `${String(key).slice(0, -4)}0000`;
        media.set(stray, value);
        // Long after: marked at the first run, gone at the second one past the days it waits.
        for (let i = 0; i < 2; i++) { await a.app.collectPoolGarbage(); pass(8 * 24 * 3600_000); }
        await a.app.collectPoolGarbage();
        expect(disk.rows('media').has(stray)).toBe(false);
        a.data.undo();
        await settle(a);
        expectSame(await readAgain(way, disk), withPhotos, 'after Undo');
        a.close();
        const b = await way.open(disk);
        for (let i = 0; i < 2; i++) { await b.app.collectPoolGarbage(); pass(8 * 24 * 3600_000); }
        expect(await b.data.restoreSnapshot(snap!)).toEqual({ missingImages: 0 });
        expectSame(await printOf(way, b), withPhotos, 'the backup');
        await b.data.switchTree(other);
        expectSame(await printOf(way, b), printOfData(b.app.migrateData(second)), 'the other tree');
    });

    it('a new version of the research takes the place of the whole tree, and nothing of the tree before stays', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        const next = richTree(38, 91);
        expect(a.data.replaceWithSourceData(id, structuredClone(next))).toBe(true);
        await settle(a);
        const want = printOfData(a.app.migrateData(next));
        expectSame(await printOf(way, a), want);
        expectSame(await readAgain(way, disk), want);
        expect(a.data.canUndo()).toBe(false);
    });

    it('a copy of a tree is the same tree, and an edit of the one leaves the other', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        EDITS.addPhoto(a, mulberry32(1), 1);   // not stored yet when the copy is asked for
        const print = await printOf(way, a);
        const copy = await a.trees.duplicateTree(id, 'Kopie');
        await settle(a);
        await a.data.switchTree(copy!);
        expectSame(await printOf(way, a), print, 'the copy');
        EDITS.deletePerson(a, mulberry32(2), 2);
        await settle(a);
        await a.data.switchTree(id);
        expectSame(await printOf(way, a), print, 'the tree it was copied from');
    });

    it('where the work stood is stored beside the tree, never over it', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const a = await way.open(disk);
        EDITS.addPerson(a, mulberry32(1), 1);
        const who = Object.keys(a.data.getData().persons)[9];
        await a.trees.saveLastFocus(id, who as never, 2, 3);
        await settle(a);
        const b = await way.open(disk);
        const [got, want] = [await way.mode.whole(b), await way.mode.whole(a)];
        for (const d of [got, want]) { delete d.lastFocusPersonId; delete d.lastFocusDepthUp; delete d.lastFocusDepthDown; }
        expectSame(printOfData(got), printOfData(want));
        // The focus itself is kept when it is asked for.
        await b.trees.setDefaultPerson(id, 'LAST_FOCUSED' as never);
        expect((await b.trees.getStartupFocus(id))?.personId ?? who).toBe(who);
    });

    it('an edit before the tree is read never stands in for the tree', async () => {
        const { disk } = await storedTree(way, richTree(45));
        const before = await readAgain(way, disk);
        const page = await way.open(disk, { bare: true });
        const started = page.begin(way.form.password);
        const edits: unknown[] = [];
        for (let i = 0; i < 40; i++) {
            try { edits.push(page.data.createPerson({ firstName: 'Brzká', lastName: `Osoba ${i}`, gender: 'female' } as never)); } catch { /* refused: as good */ }
            await new Promise(r => setImmediate(r));
        }
        await started;
        await settle(page);
        const now = JSON.parse(await readAgain(way, disk)) as StromData;
        const was = JSON.parse(before) as StromData;
        for (const id of Object.keys(was.persons)) expect(now.persons[id as never], id).toEqual(was.persons[id as never]);
        for (const id of Object.keys(was.partnerships)) expect(now.partnerships[id as never], id).toEqual(was.partnerships[id as never]);
    });

    it('a tree with a part missing or spoiled is not opened as a smaller one, and nothing is stored over it', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const keys = [...disk.rows('trees').keys()].filter(k => k === id || k.startsWith(`${id}~p`) || k === `${id}~b` || k === `${id}~h`);
        const whole = await readAgain(way, disk);
        for (const key of keys) {
            for (const spoil of ['gone', 'cut'] as const) {
                const d = disk.copy();
                const rows = d.rows('trees');
                const value = rows.get(key) as Record<string, unknown>;
                if (spoil === 'gone') {
                    if (key === id || key === `${id}~h`) continue;   // the head gone: the known fault below
                    rows.delete(key);
                } else {
                    const cut = (v: unknown): unknown => typeof v === 'string' ? v.slice(0, v.length >> 1)
                        : v && typeof v === 'object' && 'data' in v && typeof v.data === 'string' ? { ...v, data: v.data.slice(0, v.data.length >> 1) } : v;
                    const next = key === id && !way.form.password ? { ...value, data: undefined, encrypted: undefined } : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cut(v)]));
                    rows.set(key, next);
                }
                const was = JSON.stringify([...d.rows('trees')].filter(([k]) => k !== '_index'));
                // Refused as unreadable, or the start ends on an error: either way nothing stands in for the tree.
                const page = await way.open(d, { bare: true });
                await page.begin(way.form.password).catch(() => undefined);
                const found = Object.keys(page.data.getData().persons).length;
                if (found > 0) {
                    // What is missing was not needed: then the tree is the whole one.
                    expectSame(await printOf(way, page), whole, `${key} ${spoil}`);
                    page.crash();
                    continue;
                }
                try { page.data.createPerson({ firstName: 'Po', lastName: 'Škodě', gender: 'male' } as never); } catch { /* refused */ }
                await settle(page);
                expect(JSON.stringify([...d.rows('trees')].filter(([k]) => k !== '_index')) === was, `${key} ${spoil}: stored over`).toBe(true);
                page.crash();
            }
        }
    });
});

it('a tree that grows goes to parts, one that shrinks back to one record, each time the same tree', async () => {
    const limits = { persons: 20, backPersons: 15, partSize: 8 };
    const way = { ...WAYS[0], open: (d: FakeDisk) => WAYS[0].mode.open(d, { parts: limits }) };
    const { disk, id } = await storedTree({ ...way, form: { name: 'grows', parts: limits } }, richTree(18));
    const page = await way.open(disk);
    const forms: boolean[] = [page.trees.isStoredInParts(id)];
    for (let i = 0; i < 6; i++) page.data.createPerson({ firstName: 'Přibylá', lastName: `O ${i}`, gender: 'female' } as never);
    await settle(page);
    forms.push(page.trees.isStoredInParts(id));
    expectSame(await readAgain(way, disk), await printOf(way, page), 'grown');
    for (const p of Object.keys(page.data.getData().persons).slice(-12)) page.data.deletePerson(p as never);
    await settle(page);
    forms.push(page.trees.isStoredInParts(id));
    expectSame(await readAgain(way, disk), await printOf(way, page), 'shrunk');
    expect(forms).toEqual([false, true, false]);
    // No record of the form before stays behind.
    expect([...disk.rows('trees').keys()].filter(k => k.startsWith(`${id}~p`))).toEqual([]);
});

it('a deleted person leaves the children of its parents\' couple, and Undo brings it back among them', async () => {
    const { disk } = await storedTree(WAYS[0], richTree(45));
    const page = await openPage(disk);
    const child = Object.values(page.data.getData().persons).find(p => p.parentIds.length === 2)!;
    const before = await printOf(WAYS[0], page);
    page.data.deletePerson(child.id);
    expect(goneChildren(page.data.getData())).toEqual([]);
    await settle(page);
    expectSame(await readAgain(WAYS[0], disk), await printOf(WAYS[0], page));
    page.data.undo();
    expectSame(await printOf(WAYS[0], page), before);
});

// Found by the long random rows: the child got its "?" family only when the
// tree was read again, so the tree in the window and the same tree read differed.
it('a couple parted over a child of one of the two: the child has its "?" family at once, not only after the next load', async () => {
    const { disk } = await storedTree(WAYS[0], richTree(45));
    const page = await openPage(disk);
    const couple = Object.values(page.data.getData().partnerships)[0];
    const child = page.data.createPerson({ firstName: 'Zvonimil', lastName: 'Jednorodič', gender: 'male' } as never);
    page.data.addParentChild(couple.person1Id, child.id, couple.id);
    const before = await printOf(WAYS[0], page);
    page.data.removePartnership(couple.person1Id, couple.person2Id);
    await settle(page);
    expectSame(await readAgain(WAYS[0], disk), await printOf(WAYS[0], page));
    page.data.undo();
    expectSame(await printOf(WAYS[0], page), before);
});

// Trees stored before deletePerson let go of the couple's children hold ids of
// nobody: nothing goes out with them, and none of them makes a change to send.
it('an id of nobody among a couple\'s children, left by older versions, goes into no output and is no change', async () => {
    const { disk } = await storedTree(WAYS[0], richTree(45));
    const page = await openPage(disk);
    const child = Object.values(page.data.getData().persons).find(p => p.parentIds.length === 2)!;
    const unions = Object.values(page.data.getData().partnerships).filter(u => u.childIds.includes(child.id)).map(u => [u.id, [...u.childIds]] as const);
    expect(unions).toHaveLength(1);
    page.data.deletePerson(child.id);
    const now = structuredClone(page.data.getData());
    const old = structuredClone(now);
    for (const [uid, childIds] of unions) old.partnerships[uid].childIds = [...childIds];
    expect(goneChildren(old)).not.toEqual([]);
    const read = page.app.migrateData(structuredClone(old));
    expect(gedcomOf(page, read)).toBe(gedcomOf(page, now));
    // The print of the content does count it: reading the tree must not take it out,
    // or a tree already sent would say it has changes.
    expect(page.app.contentFingerprint(read)).toBe(page.app.contentFingerprint(old));
    expect(goneChildren(read)).toEqual(goneChildren(old));
    for (const [a, b] of [[read, now], [now, read]]) {
        expect(page.app.diffByPerson(a, b)).toEqual([]);
        expect(page.app.otherRowCount(page.app.diffOther(a, b))).toBe(0);
    }
});

// The head record of a tree is gone (the one record, or the head of its parts)
// while the index still says how many people it has; more in e3-remains.test.ts.
it.each(WAYS)('$name: a tree whose head is gone is never an empty one, and nothing is stored over it', async way => {
    const { disk, id } = await storedTree(way, richTree(45));
    const rows = disk.rows('trees');
    expect(rows.delete(way.form.parts ? `${id}~h` : id)).toBe(true);
    const was = JSON.stringify([...rows].filter(([k]) => k !== '_index'));
    const page = await way.open(disk, { bare: true });
    await page.begin(way.form.password).catch(() => undefined);
    try { page.data.createPerson({ firstName: 'Po', lastName: 'Škodě', gender: 'male' } as never); } catch { /* refused */ }
    await settle(page);
    expect(JSON.stringify([...disk.rows('trees')].filter(([k]) => k !== '_index')) === was).toBe(true);
});

it.each(WAYS)('$name: a list kept up to date by its rule is stored with everyone it holds', async way => {
    const tree = richTree(45);
    const ids = Object.keys(tree.persons);
    const last = ids[ids.length - 1];
    tree.personLists = [{
        id: 'auto', name: 'Předkové', dynamic: false, personIds: [], sort: 'name', updated: '2026-06-10T09:00:00.000Z',
        custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'ancestors', p: { personId: last, personName: 'x' } }] } },
    }] as never;
    const above = new Set<string>();
    const climb = (id: string): void => { for (const up of tree.persons[id as never]?.parentIds ?? []) if (!above.has(up)) { above.add(up); climb(up); } };
    climb(last);
    expect(above.size).toBeGreaterThan(2);
    const { disk } = await storedTree(way, tree);
    const page = await way.open(disk);
    page.data.updatePerson(ids[0] as never, { birthPlace: 'Hájovna' } as never);
    await settle(page);
    const again = JSON.parse(await readAgain(way, disk)) as StromData;
    const held = new Set<string>(again.personLists![0].personIds);
    for (const id of above) expect(held.has(id), id).toBe(true);
});
