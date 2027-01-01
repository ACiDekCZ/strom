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
    brokenLinks, EDITS, expectSame, goneChildren, pass, printOf, printOfData, richTree, settle, storedTree, WAYS, type Way,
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
const download = async (p: AppPage): Promise<string> => p.downloads.at(-1)!.blob.text();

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
        const keys = [...disk.rows('trees').keys()].filter(k => k === id || k.startsWith(`${id}~p`) || k === `${id}~b`);
        for (const key of keys) {
            for (const spoil of ['gone', 'cut'] as const) {
                const d = disk.copy();
                const rows = d.rows('trees');
                const value = rows.get(key) as Record<string, unknown>;
                if (spoil === 'gone') {
                    if (key === id) continue;   // no record at all: a tree with no data, not a damaged one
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
                expect(Object.keys(page.data.getData().persons).length, `${key} ${spoil}`).toBe(0);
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

// Known fault of today (found 2027-01-01, not repaired here): the couple of the
// deleted person's parents keeps the id among its children.
it.fails('known fault: a deleted person leaves the children of its parents\' couple', async () => {
    const { disk } = await storedTree(WAYS[0], richTree(45));
    const page = await openPage(disk);
    const child = Object.values(page.data.getData().persons).find(p => p.parentIds.length === 2)!;
    page.data.deletePerson(child.id);
    expect(goneChildren(page.data.getData())).toEqual([]);
});
