/**
 * Storage safety net of spec 160 (E3), group "interrupted": whatever happens
 * in the middle of a save, the tree on the disk is whole, as it was before the
 * save or as it should be after it. Never a mix, never a tree with less.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TreeId } from '../types.js';
import { closeAllPages, openPage, resetPages, type AppPage, type PageOptions } from './helpers/app-page.js';
import type { FakeDisk } from './helpers/fake-disk.js';
import { mulberry32 } from './helpers/merge-trees.js';
import { EDITS, differenceOf, expectSame, lock, pass, printOf, richTree, settle, storedTree, WAYS, type Way } from './helpers/e3-world.js';

beforeEach(resetPages);
afterEach(closeAllPages);

interface Save { name: string; run(page: AppPage, id: TreeId): unknown }
/** The saves that write in a different way each. */
const SAVES: readonly Save[] = [
    { name: 'an edit of one person', run: p => EDITS.editPerson(p, mulberry32(1), 1) },
    { name: 'a new photo', run: p => EDITS.addPhoto(p, mulberry32(2), 2) },
    { name: 'a person deleted', run: p => EDITS.deletePerson(p, mulberry32(3), 3) },
    { name: 'many edits in one', run: p => p.data.runBatch('many', () => { for (let i = 0; i < 15; i++) { EDITS.addPerson(p, mulberry32(i + 9), i); EDITS.marry(p, mulberry32(i + 40), i); } }) },
];
/** Saves that change the form of the tree on the disk. */
const TURNS: readonly (Save & { from: PageOptions['parts']; to: PageOptions['parts'] })[] = [
    { name: 'one record becomes parts', from: undefined, to: { persons: 20, backPersons: 10, partSize: 8 }, run: p => EDITS.addPerson(p, mulberry32(1), 1) },
    { name: 'parts become one record', from: { persons: 20, backPersons: 10, partSize: 8 }, to: { persons: 900, backPersons: 800, partSize: 8 }, run: p => EDITS.addPerson(p, mulberry32(1), 1) },
];

async function treeOn(way: Way, disk: FakeDisk, id: TreeId, o: PageOptions = {}): Promise<{ print: string; page: AppPage }> {
    const page = await way.open(disk, o);
    expect(page.trees.getTreeMetadata(id), 'the tree is in the list').not.toBeNull();
    expect(page.trees.isTreeUnreadable(id)).toBe(false);
    return { print: await printOf(way, page), page };
}

/** The disk as it stood after each write of `run`, oldest first: what a window that died then leaves. */
async function disksDuring(disk: FakeDisk, run: () => Promise<unknown>): Promise<FakeDisk[]> {
    const out: FakeDisk[] = [disk.copy()];
    disk.onWritten = () => { out.push(disk.copy()); };
    try { await run(); } finally { disk.onWritten = null; }
    return out;
}

/** Each of the disks holds the tree before or after, and once after, always after. */
async function expectWhole(way: Way, disks: readonly FakeDisk[], id: TreeId, before: string, after: string, o: PageOptions = {}): Promise<void> {
    let isAfter = false;
    for (const [i, d] of disks.entries()) {
        const { print, page } = await treeOn(way, d, id, o);
        if (print !== after) {
            expect(isAfter, `write ${i} of ${disks.length}: back to the tree before`).toBe(false);
            expectSame(print, before, `the tree after write ${i} of ${disks.length}`);
        } else isAfter = true;
        // The window that starts over it goes on as if nothing had happened.
        EDITS.addPerson(page, mulberry32(50), 50);
        await settle(page);
        const want = await printOf(way, page);
        page.crash();
        const again = await treeOn(way, d, id, o);
        expectSame(again.print, want, `the next edit after write ${i}`);
        again.page.crash();
    }
    expect(isAfter, 'the last write is the tree after').toBe(true);
}

describe.each(WAYS)('$name', way => {
    it.each(SAVES)('the window dies at any moment of a save: $name', async save => {
        const { disk, id } = await storedTree(way, richTree(40));
        const page = await way.open(disk);
        const before = await printOf(way, page);
        const disks = await disksDuring(disk, async () => { save.run(page, id); await settle(page); });
        expect(disks.length).toBeGreaterThan(1);
        await expectWhole(way, disks, id, before, await printOf(way, page));
    });

    it('the window is closed at any step of a save', async () => {
        const { disk: first, id } = await storedTree(way, richTree(40));
        for (let step = 0, more = true; more; step++) {
            resetPages();
            const disk = first.copy();
            const page = await way.open(disk);
            const before = await printOf(way, page);
            SAVES[1].run(page, id);
            SAVES[0].run(page, id);
            const after = await printOf(way, page);
            let n = 0;
            let closing = false;
            disk.onStep = () => {
                if (closing || n++ < step) return 'ok';
                closing = true;
                page.close();   // the page is told first: what it can still keep, it keeps
                return 'crash';
            };
            await settle(page);
            disk.onStep = () => 'ok';
            more = closing;
            const { print } = await treeOn(way, disk, id);
            // A locked tree is never kept outside its encryption: closed too soon, it stays as it was.
            if (print !== after) {
                expect(!!way.form.password, `closed at step ${step}: the edit is gone: ${differenceOf(print, after)}`).toBe(true);
                expectSame(print, before, `closed at step ${step}`);
            }
            closeAllPages();
        }
    });

    it('the disk is full at any step of a save: the tree before stays, the edit is stored once there is room', async () => {
        const { disk: first, id } = await storedTree(way, richTree(40));
        for (let step = 0, more = true; more; step++) {
            resetPages();
            const disk = first.copy();
            const page = await way.open(disk);
            const before = await printOf(way, page);
            SAVES[1].run(page, id);
            SAVES[0].run(page, id);
            let n = 0;
            let full = false;
            // Full from this step on.
            disk.onStep = () => { if (n++ < step) return 'ok'; full = true; return 'quota'; };
            await settle(page);
            disk.onStep = () => 'ok';
            more = full;
            const after = await printOf(way, page);
            const copy = disk.copy();
            const { print } = await treeOn(way, copy, id);
            if (print !== after) {
                expectSame(print, before, `full at step ${step}`);
                expect(page.events, `full at step ${step}: nobody was told`).toContain('strom:save-failed');
                expect(page.trees.hasFailedWrite(id)).toBe(true);
            }
            // Room again: the next edit stores all of it.
            EDITS.addPerson(page, mulberry32(60), 60);
            await settle(page);
            const all = await printOf(way, page);
            expectSame((await treeOn(way, disk, id)).print, all, `room again after step ${step}`);
            closeAllPages();
        }
    });

    it('a new tree and a deleted tree leave the others whole at any moment', async () => {
        const { disk, id } = await storedTree(way, richTree(40));
        const page = await way.open(disk);
        const before = await printOf(way, page);
        let other = '' as TreeId;
        const disks = await disksDuring(disk, async () => {
            other = page.trees.createTreeFromImport(richTree(30, 8), 'Druhý');
            await settle(page);
            await page.trees.deleteTree(other);
            await settle(page);
        });
        for (const [i, d] of disks.entries()) {
            const again = await treeOn(way, d, id);
            expectSame(again.print, before, `write ${i}`);
            // A tree in the list has its data: whole, or none yet (then nothing of it stands on the disk).
            if (again.page.trees.getTreeMetadata(other)) {
                const read = await again.page.trees.readTreeData(other);
                if (read.status === 'ok') expect(Object.keys(read.data.persons).length, `write ${i}`).toBe(30);
                else expect(read.status, `write ${i}`).toBe('missing');
            }
            again.page.crash();
        }
        expect([...disk.rows('trees').keys()].filter(k => k.startsWith(other))).toEqual([]);
    });

    it('the tree and the version of the research it builds on are stored together at any moment', async () => {
        const { disk, id } = await storedTree(way, richTree(40));
        const page = await way.open(disk);
        page.trees.setResearchLink(id, { id: 'vyzkum-smysleny', fingerprint: 'otisk-1', syncedAt: '2026-06-10T09:00:00.000Z', head: 'hlava-1' });
        EDITS.addPerson(page, mulberry32(1), 1);
        await settle(page);
        const before = await printOf(way, page);
        const disks = await disksDuring(disk, async () => {
            page.trees.restoreResearchBase(id, { head: 'hlava-2', fingerprint: 'otisk-2' });
            EDITS.deletePerson(page, mulberry32(2), 2);
            await settle(page);
        });
        const after = await printOf(way, page);
        for (const [i, d] of disks.entries()) {
            const again = await treeOn(way, d, id);
            expect([before, after].includes(again.print), `write ${i}`).toBe(true);
            expect(again.page.trees.researchBaseOf(id)?.head, `write ${i}`).toBe(again.print === after ? 'hlava-2' : 'hlava-1');
            again.page.crash();
        }
    });

    it('two windows: the one behind is refused, and a tree is never a mix of both', async () => {
        const { disk, id } = await storedTree(way, richTree(40));
        const a = await way.open(disk);
        const b = await way.open(disk);
        EDITS.addPerson(a, mulberry32(1), 1);
        await settle(a);
        await new Promise(r => setTimeout(r, 5));
        const ofA = await printOf(way, a);
        EDITS.editPerson(b, mulberry32(2), 2);
        await settle(b);
        expect(b.events).toContain('strom:save-stale');
        const read = await treeOn(way, disk, id);
        expectSame(read.print, ofA, 'the window behind stored over the other');
        read.page.crash();
        // It reads the tree and goes on from it.
        await b.data.reloadCurrentTree();
        expectSame(await printOf(way, b), ofA);
        EDITS.editPerson(b, mulberry32(2), 2);
        await settle(b);
        expectSame((await treeOn(way, disk, id)).print, await printOf(way, b));
    });

    it('two windows storing at the same moment: one of the two trees, whole', async () => {
        const { disk: first, id } = await storedTree(way, richTree(40));
        for (let round = 0; round < 4; round++) {
            resetPages();
            const disk = first.copy();
            const a = await way.open(disk);
            const b = await way.open(disk);
            EDITS.deletePerson(a, mulberry32(round + 1), 1);
            EDITS.addPhoto(a, mulberry32(round + 1), 1);
            for (let i = 0; i < round; i++) await new Promise(r => setImmediate(r));
            SAVES[3].run(b, id);
            const prints = [await printOf(way, a), await printOf(way, b)];
            const disks = await disksDuring(disk, () => Promise.all([settle(a), settle(b)]));
            for (const [i, d] of [...disks.slice(1), disk].entries()) {
                const r = await treeOn(way, d.copy(), id);
                const was = disks[0];
                if (!prints.includes(r.print)) expectSame(r.print, (await treeOn(way, was.copy(), id)).print, `round ${round}, write ${i}: a mix of two windows`);
                r.page.crash();
            }
            closeAllPages();
        }
    });
});

describe.each(WAYS.filter(w => w.form.parts === undefined))('$name', way => {
    it.each(TURNS)('the window dies while $name', async turn => {
        const { disk, id } = await storedTree(way, richTree(40), { parts: turn.from });
        const page = await way.open(disk, { parts: turn.to });
        const before = await printOf(way, page);
        expect(page.trees.isStoredInParts(id)).toBe(!!turn.from);
        const disks = await disksDuring(disk, async () => { turn.run(page, id); await settle(page); });
        expect(page.trees.isStoredInParts(id)).toBe(!turn.from);
        await expectWhole(way, disks, id, before, await printOf(way, page), { parts: turn.to });
    });
});

it('the window dies while a tree in parts is joined for an older app', async () => {
    const parts = { persons: 20, backPersons: 10, partSize: 8 };
    const way = WAYS[0];
    const { disk, id } = await storedTree(way, richTree(40), { parts });
    const page = await way.open(disk, { parts });
    const print = await printOf(way, page);
    const disks = await disksDuring(disk, async () => { expect(await page.trees.joinTreeParts(id)).toBe(true); await settle(page); });
    for (const d of disks) {
        const again = await treeOn(way, d, id, { parts });
        expectSame(again.print, print);
        again.page.crash();
    }
    expect((await page.trees.storedForm(id))).toBeTruthy();
});

describe.each(WAYS.filter(w => !w.form.password))('$name', way => {
    it('the window dies while the encryption is switched on', async () => {
        const password = 'nové smyšlené heslo';
        const { disk, id } = await storedTree(way, richTree(40));
        const page = await way.open(disk);
        EDITS.addPhoto(page, mulberry32(1), 1);
        await page.data.snapshotNow('manual');
        await settle(page);
        const print = await printOf(way, page);
        const disks = await disksDuring(disk, () => lock(page, password));

        for (const [i, d] of disks.entries()) {
            const again = await openPage(d, { parts: way.form.parts, password });
            expect(again.trees.isTreeUnreadable(id), `write ${i}`).toBe(false);
            expectSame(await printOf(way, again), print, `write ${i} of ${disks.length}`);
            again.crash();
        }
    });
});

