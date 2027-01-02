/**
 * The first load of a research's tree cut in the middle (0102): a phone takes the page's memory away, and the page
 * starts anew. Whatever had been written by then, the tree is not in the list, or it is whole, or it is known as
 * one whose first load was cut: never a tree without its research, and never a tree with people loaded over.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ResearchLink, StromData, TreeId } from '../types.js';
import { closeAllPages, resetPages, type AppPage } from './helpers/app-page.js';
import type { FakeDisk } from './helpers/fake-disk.js';
import { mulberry32 } from './helpers/merge-trees.js';
import { EDITS, expectSame, pass, printOf, richTree, settle, storedTree, WAYS, type Way } from './helpers/e3-world.js';
import { firstLoadBegins, firstLoadEnded, firstLoadInterrupted, firstLoadMayRepeat } from '../first-load.js';

beforeEach(resetPages);
afterEach(closeAllPages);

const RESEARCH = '5b0c6f3e-0f0e-4b7e-9f43-000000000102';
const OTHER = '5b0c6f3e-0f0e-4b7e-9f43-000000000103';

/** The load as applyResearch makes it: the version migrated, its tie worked out, then the tree with both. */
async function firstLoad(page: AppPage, version: StromData, into?: TreeId): Promise<TreeId> {
    const data = page.app.migrateData(structuredClone(version));
    const person = Object.keys(data.persons)[0];
    const link: ResearchLink = { id: RESEARCH, fingerprint: page.app.contentFingerprint(data), syncedAt: new Date(Date.UTC(2026, 5, 10)).toISOString(), head: 'abcdef1' };
    return page.data.importAsNewTree(data, 'Výzkum', { migrated: true, arrival: {
        link, files: true, ...(into ? { into } : {}),
        pending: [{ key: `p:${person}:0`, ref: { hash: 'a'.repeat(64), type: 'image/jpeg' }, owner: { type: 'person', id: person } } as never],
    } });
}

/** The disk after each write of `run`: what a page that ended then leaves. */
async function disksDuring(disk: FakeDisk, run: () => Promise<unknown>): Promise<FakeDisk[]> {
    const out: FakeDisk[] = [disk.copy()];
    disk.onWritten = () => { out.push(disk.copy()); };
    try { await run(); } finally { disk.onWritten = null; }
    return out;
}

/** A page of a person with a tree of their own, and the version of the research about to be loaded. */
async function before(way: Way): Promise<{ disk: FakeDisk; own: TreeId; ownPrint: string; version: StromData }> {
    const { disk, id: own } = await storedTree(way, richTree(30));
    const page = await way.open(disk);
    const ownPrint = await printOf(way, page);
    page.close();
    return { disk, own, ownPrint, version: richTree(45, 102) };
}

async function expectOwn(way: Way, page: AppPage, own: TreeId, print: string): Promise<void> {
    await page.data.switchTree(own);
    expectSame(await printOf(way, page), print, 'the tree of the person');
}

describe.each(WAYS)('$name', way => {
    it('the page ends after any write of the first load: the tree is whole, or its load is made again in its place', async () => {
        const { disk, own, ownPrint, version } = await before(way);
        const page = await way.open(disk);
        let id = '' as TreeId;
        const disks = await disksDuring(disk, async () => { id = await firstLoad(page, version); await settle(page); });
        const whole = await printOf(way, page);
        page.close();
        const seen = { none: 0, cut: 0, whole: 0 };
        for (const [i, d] of disks.entries()) {
            const again = await way.open(d);
            const tree = again.trees.getTreeMetadata(id);
            const held = await again.trees.findHeldResearchTree(RESEARCH);
            if (!tree) {
                seen.none++;
                expect(again.trees.findTreeByResearchId(RESEARCH), `write ${i}`).toBeNull();
            } else {
                // In the list: with its research and its images to come, from the first moment.
                expect(tree.research?.id, `write ${i}`).toBe(RESEARCH);
                expect(Object.keys(tree.pendingImages ?? {}), `write ${i}`).toHaveLength(1);
                await again.data.switchTree(id);
                if (again.trees.isTreeUnreadable(id)) {
                    seen.cut++;
                    expect(again.trees.treeFailure(id)).toBe('missing');
                    expect(await again.trees.firstLoadBroken(id), `write ${i}: known as cut`).toBe(true);
                    expect(held).toBeNull();
                    // The empty stand-in on the screen is never written in its place.
                    again.data.resaveCurrent();
                    await settle(again);
                    expect(await again.trees.firstLoadBroken(id)).toBe(true);
                    expect(await firstLoad(again, version, id)).toBe(id);
                    await settle(again);
                    expect(again.trees.getTrees().filter(t => t.research?.id === RESEARCH)).toHaveLength(1);
                } else {
                    seen.whole++;
                    expect(held?.id).toBe(id);
                    expect(await again.trees.firstLoadBroken(id)).toBe(false);
                }
                expectSame(await printOf(way, again), whole, `the tree after write ${i}`);
                again.close();
                const after = await way.open(d);
                await after.data.switchTree(id);
                expectSame(await printOf(way, after), whole, `the tree opened after write ${i}`);
                expect(after.app.contentFingerprint(after.data.getData()), 'nothing to send').toBe(after.trees.getTreeMetadata(id)?.research?.fingerprint);
                await expectOwn(way, after, own, ownPrint);
                after.close();
                continue;
            }
            await expectOwn(way, again, own, ownPrint);
            again.close();
        }
        expect(seen.none).toBeGreaterThan(0);
        expect(seen.cut).toBeGreaterThan(0);
        expect(seen.whole).toBeGreaterThan(0);
    });

    it('the load made again is cut too, at any write', async () => {
        const { disk, version } = await before(way);
        const page = await way.open(disk);
        let id = '' as TreeId;
        const first = await disksDuring(disk, async () => { id = await firstLoad(page, version); await settle(page); });
        page.close();
        let cut: FakeDisk | null = null;
        for (const d of first) {
            const p = await way.open(d);
            if (await p.trees.firstLoadBroken(id)) cut = d.copy();
            p.close();
        }
        const second = await way.open(cut!);
        const disks = await disksDuring(cut!, async () => { await firstLoad(second, version, id); await settle(second); });
        const whole = await printOf(way, second);
        second.close();
        for (const [i, d] of disks.entries()) {
            const p = await way.open(d);
            if (await p.trees.firstLoadBroken(id)) { await firstLoad(p, version, id); await settle(p); }
            await p.data.switchTree(id);
            expectSame(await printOf(way, p), whole, `the tree after write ${i}`);
            p.close();
        }
    });

    it('a tree that was ever stored is never taken for one whose first load was cut', async () => {
        const { disk, own, version } = await before(way);
        const page = await way.open(disk);
        const id = await firstLoad(page, version);
        await settle(page);
        pass();
        EDITS.addPerson(page, mulberry32(7), 7);
        await settle(page);
        expect(await page.trees.firstLoadBroken(id)).toBe(false);
        expect(await page.trees.firstLoadBroken(own)).toBe(false);
        page.close();
        // The browser cleared the data, the list stays: the person's people were there, so nothing comes in their place by itself.
        for (const store of disk.databases.get('strom-db')!.stores.values()) {
            for (const key of [...store.keys()]) if (String(key).includes(id)) store.delete(key);
        }
        const again = await way.open(disk);
        await again.data.switchTree(id);
        expect(again.trees.treeFailure(id)).toBe('missing');
        expect(await again.trees.firstLoadBroken(id)).toBe(false);
        expect((await again.trees.findHeldResearchTree(RESEARCH))?.id).toBe(id);
    });
});

describe('the note of a first load', () => {
    const local = new Map<string, string>();
    beforeEach(() => {
        local.clear();
        (globalThis as { localStorage?: unknown }).localStorage = {
            getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v); }, removeItem: (k: string) => { local.delete(k); },
        };
    });
    afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

    it('names the load the page ended in, until it ends in the page', () => {
        expect(firstLoadInterrupted(RESEARCH)).toBe(false);
        firstLoadBegins(RESEARCH.toUpperCase());
        expect(firstLoadInterrupted(RESEARCH)).toBe(true);
        expect(firstLoadInterrupted(OTHER)).toBe(false);
        firstLoadEnded(OTHER);
        expect(firstLoadInterrupted(RESEARCH)).toBe(true);
        firstLoadEnded(RESEARCH);
        expect(firstLoadInterrupted(RESEARCH)).toBe(false);
    });

    it('after the load and two more by themselves ended the page, none starts by itself', () => {
        firstLoadBegins(RESEARCH);
        expect(firstLoadMayRepeat(RESEARCH)).toBe(true);
        firstLoadBegins(RESEARCH);
        expect(firstLoadMayRepeat(RESEARCH)).toBe(true);
        firstLoadBegins(RESEARCH);
        expect(firstLoadMayRepeat(RESEARCH)).toBe(false);
        expect(firstLoadMayRepeat(OTHER)).toBe(true);
        firstLoadEnded(RESEARCH);
        expect(firstLoadMayRepeat(RESEARCH)).toBe(true);
    });

    it('a note nobody can read stops nothing', () => {
        local.set('strom-first-load', '{"research":5');
        expect(firstLoadInterrupted(RESEARCH)).toBe(false);
        expect(firstLoadMayRepeat(RESEARCH)).toBe(true);
    });
});
