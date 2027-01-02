/**
 * Storage safety net of spec 160 (E3), group "let go": a tree in parts is
 * written part by part and the page goes on between them. Whatever happens in
 * such a moment — an edit, the tree deleted or another one opened, the page
 * closed, another window's save, the encryption switched on, records lost —
 * the disk holds whole trees only, and the last of them in the end.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StromData, TreeId } from '../types.js';
import { clock, closeAllPages, resetPages, type AppPage } from './helpers/app-page.js';
import type { FakeDisk } from './helpers/fake-disk.js';
import { mulberry32 } from './helpers/merge-trees.js';
import { EDITS, expectSame, lock, printOf, richTree, settle, storedTree, WAYS, type Way } from './helpers/e3-world.js';

/** Called each time a window lets its page go, with how many times it did before; the window goes on once it is done, or can wait no longer. */
let onPause: (n: number) => unknown = () => undefined;
let pauses = 0;
const turn = (): Promise<void> => new Promise(r => { setImmediate(r); });
const turns = async (n: number): Promise<void> => { while (n-- > 0) await turn(); };

// Every pause of a save is a save of its own here: on a busy computer that takes its time.
vi.setConfig({ testTimeout: 60_000 });

beforeEach(() => {
    resetPages();
    onPause = () => undefined;
    pauses = 0;
    // The frame a pause waits for.
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { void Promise.race([Promise.resolve(onPause(pauses++)), turns(60)]).then(turn).then(cb); return 0; });
});
afterEach(() => { closeAllPages(); vi.unstubAllGlobals(); });

const keysOf = (disk: FakeDisk, id: TreeId): string[] => [...disk.rows('trees').keys()].filter(k => k.startsWith(id)).sort();

async function treeOn(way: Way, disk: FakeDisk, id: TreeId): Promise<string> {
    const page = await way.open(disk.copy());
    expect(page.trees.getTreeMetadata(id), 'the tree is in the list').not.toBeNull();
    if (page.data.getCurrentTreeId() !== id) await page.data.switchTree(id);
    expect(page.trees.isTreeUnreadable(id)).toBe(false);
    const print = await printOf(way, page);
    page.crash();
    return print;
}

/** With pictures a save holds the lock of their store, which every window waits for; without any it holds none. */
function treeWith(pictures: boolean, persons = 40, seed = 160): StromData {
    const tree = richTree(persons, seed, pictures ? 3 : 0);
    if (!pictures) { delete tree.houses; delete tree.media; for (const p of Object.values(tree.persons)) delete p.photo; }
    return tree;
}

interface Moment { page: AppPage; disk: FakeDisk; id: TreeId; before: string; edited: string }
/**
 * An edit is saved with `at(n)` done in its n-th pause, for every n there is;
 * `check` after each.
 */
async function atEachPause(way: Way, pictures: boolean, at: (m: Moment) => unknown, check: (m: Moment, n: number) => Promise<void>, before?: (m: Moment) => Promise<void>): Promise<void> {
    const { disk: first, id } = await storedTree(way, treeWith(pictures));
    // What the edit gives when nothing comes in between.
    resetPages();
    const calm = await way.open(first.copy());
    EDITS.editPerson(calm, mulberry32(1), 1);
    const edited = await printOf(way, calm);
    closeAllPages();
    let done = 0;
    for (let n = 0; ; n++) {
        resetPages();
        const disk = first.copy();
        const page = await way.open(disk);
        const m: Moment = { page, disk, id, before: await printOf(way, page), edited };
        await before?.(m);
        let reached = false;
        const doing: unknown[] = [];
        pauses = 0;
        onPause = async k => {
            if (k !== n || reached) return;
            reached = true;
            clock.step = 0;
            const job = at(m);
            doing.push(job);
            await job;
        };
        EDITS.editPerson(page, mulberry32(1), 1);
        clock.step = 50;
        await settle(page);
        await page.orDeath(Promise.all(doing));
        await settle(page);
        clock.step = 0;
        onPause = () => undefined;
        if (!reached) break;
        done++;
        await check(m, n);
        closeAllPages();
    }
    expect(done, 'the save let the page go between its parts').toBeGreaterThan(5);
}

/** After the save the window goes on: its next edit is stored whole. */
async function goesOn(way: Way, m: Moment, what: string): Promise<void> {
    EDITS.addPerson(m.page, mulberry32(70), 70);
    await settle(m.page);
    expectSame(await treeOn(way, m.disk, m.id), await printOf(way, m.page), `${what}: the next edit`);
}

describe.each(WAYS.filter(w => w.form.parts))('$name', way => {
    describe.each([{ tree: 'without pictures', pictures: false }, { tree: 'with pictures', pictures: true }])('a tree $tree', ({ pictures }) => {
        it('an edit made meanwhile is stored after it', async () => {
            await atEachPause(way, pictures, m => { EDITS.addPerson(m.page, mulberry32(8), 8); EDITS.addPhoto(m.page, mulberry32(9), 9); }, async (m, n) => {
                expectSame(await treeOn(way, m.disk, m.id), await printOf(way, m.page), `pause ${n}`);
                await goesOn(way, m, `pause ${n}`);
            });
        });

        it('Undo made meanwhile is stored after it', async () => {
            await atEachPause(way, pictures, m => { m.page.data.undo(); }, async (m, n) => {
                expectSame(await treeOn(way, m.disk, m.id), m.before, `pause ${n}`);
                await goesOn(way, m, `pause ${n}`);
            });
        });

        it('the tree deleted meanwhile leaves nothing', async () => {
            await atEachPause(way, pictures, async m => { await m.page.trees.deleteTree(m.id); }, async (m, n) => {
                expect(keysOf(m.disk, m.id), `pause ${n}`).toEqual([]);
                expect(m.page.events).not.toContain('strom:save-failed');
            });
        });

        it('another tree opened meanwhile: both are whole', async () => {
            let other: TreeId;
            let otherPrint = '';
            await atEachPause(way, pictures, async m => { await m.page.data.switchTree(other); }, async (m, n) => {
                expectSame(await treeOn(way, m.disk, m.id), m.edited, `pause ${n}: the edited tree`);
                expectSame(await treeOn(way, m.disk, other), otherPrint, `pause ${n}: the other tree`);
                expectSame(await printOf(way, m.page), otherPrint, `pause ${n}: the open tree`);
            }, async m => {
                other = m.page.trees.createTreeFromImport(treeWith(pictures, 30, 7), 'Jiný strom');
                await settle(m.page);
                otherPrint = await treeOn(way, m.disk, other);
            });
        });

        it('the page closed meanwhile keeps the edit (a locked tree stays as it was)', async () => {
            await atEachPause(way, pictures, m => { m.page.close(); }, async (m, n) => {
                expectSame(await treeOn(way, m.disk, m.id), way.form.password ? m.before : m.edited, `pause ${n}`);
            });
        });

        it('another window saving meanwhile: one of the two trees, whole', async () => {
            let other: AppPage;
            let otherPrint = '';
            let between = 0;
            await atEachPause(way, pictures, async m => {
                const gen = (): number => (m.disk.rows('trees').get(`${m.id}~h`) as { gen: number }).gen;
                const was = gen();
                await settle(other);
                if (gen() > was && m.page.trees.hasUnsettledSave(m.id)) between++;
            }, async (m, n) => {
                const now = await treeOn(way, m.disk, m.id);
                if (now !== otherPrint) expectSame(now, m.edited, `pause ${n}: a mix of two windows`);
            }, async m => {
                other = await way.open(m.disk);
                const save = other.trees.saveTreeData.bind(other.trees);
                let run = (): void => undefined;
                // The other window's edit is made now and handed to its save in the pause.
                other.trees.saveTreeData = (...a: Parameters<typeof save>) => { run = () => { save(...a); }; };
                EDITS.deletePerson(other, mulberry32(5), 5);
                EDITS.addPerson(other, mulberry32(6), 6);
                other.trees.saveTreeData = save;
                otherPrint = await printOf(way, other);
                const flush = other.trees.flush.bind(other.trees);
                other.trees.flush = (...a: Parameters<typeof flush>) => { run(); run = () => undefined; return flush(...a); };
            });
            // With pictures the other one waits for the lock; without any it writes in the middle of this save.
            expect(between > 5, `${between} saves of the other window in the middle`).toBe(!pictures);
        });

        it('the tree no longer whole in the window: what was handed over before is stored whole', async () => {
            await atEachPause(way, pictures, m => { (m.page.data as unknown as { held: StromData | null }).held = null; }, async (m, n) => {
                expectSame(await treeOn(way, m.disk, m.id), m.edited, `pause ${n}`);
            });
        });

        it('records of the tree lost meanwhile are written again', async () => {
            await atEachPause(way, pictures, m => { for (const k of keysOf(m.disk, m.id)) m.disk.rows('trees').delete(k); }, async (m, n) => {
                expectSame(await treeOn(way, m.disk, m.id), m.edited, `pause ${n}`);
            });
        });

        if (!way.form.password) it('the encryption switched on meanwhile: the tree is whole and nothing of it is readable', async () => {
            await atEachPause(way, pictures, async m => { await lock(m.page, 'vymyšlené heslo 161'); }, async (m, n) => {
                const again = await way.mode.open(m.disk.copy(), { parts: way.form.parts, password: 'vymyšlené heslo 161' });
                expectSame(await printOf(way, again), m.edited, `pause ${n}`);
                expect(JSON.stringify([...m.disk.rows('trees')]), `pause ${n}`).not.toContain('Zvonimil');
                for (const k of keysOf(m.disk, m.id).filter(x => /part|body/.test(x))) expect(m.disk.rows('trees').get(k), k).toHaveProperty('encrypted');
            });
        });
    });
});
