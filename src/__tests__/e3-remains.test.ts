/**
 * Storage safety net of spec 160 (E3), group "a record is gone": the head of a
 * stored tree, its body or one of its parts is missing or damaged. The tree is
 * never an empty one, nothing the app does on its own writes over what is left
 * (nor takes its images), and what can still be read becomes a new tree.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PersonId, StromData, TreeId } from '../types.js';
import { closeAllPages, openPage, resetPages, type AppPage } from './helpers/app-page.js';
import type { FakeDisk } from './helpers/fake-disk.js';
import { brokenLinks, expectSame, goneChildren, pass, printOf, printOfData, richTree, settle, storedTree, WAYS, type Way } from './helpers/e3-world.js';

beforeEach(resetPages);
afterEach(closeAllPages);

interface Damage { name: string; parts?: true; sealed?: boolean; whole?: true; lost?: number; do(rows: Map<unknown, unknown>, id: string): void }
const gone = (suffix: string) => (rows: Map<unknown, unknown>, id: string): void => { expect(rows.delete(id + suffix)).toBe(true); };
/** The ciphertext of a part with one byte turned. */
function turn(rows: Map<unknown, unknown>, key: string): void {
    const rec = structuredClone(rows.get(key)) as { encrypted: { data: string } };
    const b = Buffer.from(rec.encrypted.data, 'base64');
    b[20] ^= 1;
    rec.encrypted.data = b.toString('base64');
    rows.set(key, rec);
}
const DAMAGES: readonly Damage[] = [
    { name: 'the record is gone', do: gone('') },
    { name: 'the head is gone', parts: true, whole: true, do: gone('~h') },
    { name: 'the head is not a head', parts: true, whole: true, do: (rows, id) => { rows.set(`${id}~h`, {}); } },
    { name: 'the body is gone', parts: true, do: gone('~b') },
    { name: 'a part is gone', parts: true, lost: 1, do: gone('~p1') },
    { name: 'the head and a part are gone', parts: true, lost: 1, do: (rows, id) => { gone('~h')(rows, id); gone('~p1')(rows, id); } },
    { name: 'a part is cut off', parts: true, sealed: false, lost: 2, do: (rows, id) => { rows.set(`${id}~p2`, { json: (rows.get(`${id}~p2`) as { json: string }).json.slice(0, 200) }); } },
    { name: 'a part lost its people', parts: true, sealed: false, lost: 2, do: (rows, id) => { rows.set(`${id}~p2`, { json: '{"persons":{},"partnerships":{}}' }); } },
    { name: 'a part cannot be decrypted', parts: true, sealed: true, lost: 1, do: (rows, id) => { turn(rows, `${id}~p1`); } },
];
const CASES = WAYS.flatMap(way => DAMAGES
    .filter(d => !!d.parts === !!way.form.parts && (d.sealed === undefined || d.sealed === !!way.form.password))
    .map(damage => ({ name: `${way.name}: ${damage.name}`, way, damage })));

/** All that is stored of the trees and their images, the list of trees aside. */
const stored = (disk: FakeDisk): string => JSON.stringify([...disk.rows('trees')].filter(([k]) => k !== '_index' && !String(k).startsWith('research')))
    + JSON.stringify([...disk.rows('media')].map(([k]) => k).filter(k => /^[pe]:/.test(String(k))).sort());
const edit = (page: AppPage): void => {
    try { page.data.createPerson({ firstName: 'Po', lastName: 'Škodě', gender: 'male' } as never); } catch { /* refused */ }
};
async function damaged(way: Way, damage: Damage): Promise<{ disk: FakeDisk; id: TreeId; tree: StromData }> {
    const tree = richTree(45);
    const { disk, id } = await storedTree(way, tree);
    damage.do(disk.rows('trees'), id);
    return { disk, id, tree };
}

it.each(CASES)('$name: not an empty tree, and nothing writes over what is left', async ({ way, damage }) => {
    const { disk, id, tree } = await damaged(way, damage);
    const was = stored(disk);
    expect(disk.rows('media').size).toBeGreaterThan(2);
    const a = await way.open(disk);
    expect(a.trees.treeFailure(id)).toBe(damage.name === 'the record is gone' ? 'missing' : 'damaged');
    expect(a.data.isLocked()).toBe(true);
    edit(a);
    // What saves on its own: the stand-in, the version of a research that is followed, the last focus.
    a.trees.saveTreeData(id, a.data.getData());
    a.data.replaceWithSourceData(id, structuredClone(tree));
    a.trees.saveViewState(id, { lastFocusPersonId: Object.keys(tree.persons)[3] as PersonId });
    await settle(a);
    const b = await way.open(disk);
    edit(b);
    await settle(b);
    // Long after, and with no other window.
    for (let i = 0; i < 2; i++) { await a.app.collectPoolGarbage(); pass(8 * 24 * 3600_000); }
    b.close(); a.close();
    const c = await way.open(disk);
    await c.app.collectPoolGarbage();
    expect(stored(disk) === was).toBe(true);
    expect(c.trees.getTreeMetadata(id)?.personCount).toBe(45);
});

it.each(CASES.filter(c => c.way.form.parts))('$name: what is left is saved as a new tree, the old records stay', async ({ way, damage }) => {
    const { disk, id, tree } = await damaged(way, damage);
    const own = (): string => JSON.stringify([...disk.rows('trees')].filter(([k]) => String(k).startsWith(id)));
    const was = own();
    const page = await way.open(disk);
    const saved = await page.data.saveTreeRemains(id, 'Zachráněno');
    const kept = damage.lost === undefined ? 45 : 37;
    expect(saved).toMatchObject({ persons: kept, of: 45 });
    expect(own() === was).toBe(true);
    expect(page.data.getCurrentTreeId()).toBe(saved!.treeId);
    expect(page.trees.getTreeMetadata(saved!.treeId)).toMatchObject({ name: 'Zachráněno', personCount: kept, fromTree: { treeId: id } });
    expect(page.trees.getTreeMetadata(saved!.treeId)?.research).toBeUndefined();

    const now = await way.mode.whole(page);
    expect(brokenLinks(now)).toEqual([]);
    expect(goneChildren(now)).toEqual([]);
    const before = page.app.migrateData(structuredClone(tree));
    if (damage.whole) expectSame(printOfData(now), printOfData(before));
    // Everyone read is as stored: the same facts, the same living relatives.
    const real = Object.values(now.persons).filter(p => !p.isPlaceholder);
    for (const p of real) {
        const q = before.persons[p.id];
        expect([p.firstName, p.lastName, p.birthDate, p.parentIds.filter(x => !now.persons[x].isPlaceholder)])
            .toEqual([q.firstName, q.lastName, q.birthDate, q.parentIds.filter(x => now.persons[x] && !now.persons[x].isPlaceholder)]);
        // Two parents stay two: a lost one is a "?".
        expect(p.parentIds).toHaveLength(q.parentIds.length);
    }
    for (const u of Object.values(before.partnerships)) {
        if (!now.persons[u.person1Id] || !now.persons[u.person2Id] || now.persons[u.person1Id].isPlaceholder || now.persons[u.person2Id].isPlaceholder) continue;
        expect(Object.values(now.partnerships).filter(x => [x.person1Id, x.person2Id].sort().join() === [u.person1Id, u.person2Id].sort().join())).toHaveLength(1);
    }
    // The new tree is a tree like any other: stored, read and edited.
    const print = await printOf(way, page);
    page.close();
    const again = await way.open(disk);
    await again.data.switchTree(saved!.treeId);
    expectSame(await printOf(way, again), print);
    edit(again);
    await settle(again);
    expect(Object.values(again.data.getData().persons).filter(p => !p.isPlaceholder)).toHaveLength(kept + 1);
    expect(own() === was).toBe(true);
});

it.each(CASES)('$name: a backup brings the tree back and nothing of the damaged one stays', async ({ way, damage }) => {
    const { disk, id } = await storedTree(way, richTree(45));
    const a = await way.open(disk);
    const want = await printOf(way, a);
    const snap = await a.data.snapshotNow('manual');
    await settle(a);
    a.close();
    const keys = [...disk.rows('trees').keys()].filter(k => String(k).startsWith(id) && !String(k).endsWith('~f')).sort();
    damage.do(disk.rows('trees'), id);
    const b = await way.open(disk);
    expect(await b.data.restoreFailedTree(id, snap!)).toEqual({ missingImages: 0 });
    expectSame(await printOf(way, b), want);
    expect([...disk.rows('trees').keys()].filter(k => String(k).startsWith(id) && !String(k).endsWith('~f')).sort()).toEqual(keys);
    b.close();
    const c = await way.open(disk);
    expectSame(await printOf(way, c), want);
});

describe.each(WAYS.filter(w => w.form.parts))('$name', way => {
    it('a smaller backup over a tree without its head leaves no old part behind', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        gone('~h')(disk.rows('trees'), id);
        const page = await way.open(disk);
        expect(await page.trees.replaceFailedTree(id, page.app.migrateData(richTree(21, 5)))).toBe(true);
        const parts = [...disk.rows('trees').keys()].filter(k => String(k).startsWith(`${id}~p`));
        expect(parts).toHaveLength(3);
    });

    it.each(['~h', '~b', '~p0', '~p3'])('%s lost while a window holds the whole tree: its next save puts it back', async suffix => {
        const { disk, id } = await storedTree(way, richTree(45));
        const page = await way.open(disk);
        gone(suffix)(disk.rows('trees'), id);
        edit(page);
        await settle(page);
        const want = await printOf(way, page);
        page.close();
        const again = await way.open(disk);
        expect(again.trees.treeFailure(id)).toBeNull();
        expectSame(await printOf(way, again), want);
    });

    it('a switch of the encryption never says it is done while parts of a damaged tree stay as they were', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        gone('~h')(disk.rows('trees'), id);
        const was = JSON.stringify([...disk.rows('trees')].filter(([k]) => String(k).startsWith(id)));
        const page = await way.open(disk);
        // Another tree, so that the switch has something to convert.
        page.trees.createTreeFromImport(richTree(6, 9), 'Druhý');
        await settle(page);
        if (!way.form.password) await page.app.CryptoSession.unlock('jiné vymyšlené heslo');
        expect(await page.app.switchEncryption(way.form.password ? 'off' : 'on')).toBe('unfinished');
        expect(JSON.stringify([...disk.rows('trees')].filter(([k]) => String(k).startsWith(id))) === was).toBe(true);
    });
});

it('nobody left, a readable tree or a locked one: nothing is offered', async () => {
    const parts = WAYS.find(w => w.form.parts && !w.form.password)!;
    const sealed = WAYS.find(w => w.form.parts && w.form.password)!;
    const one = await storedTree(parts, richTree(45));
    const a = await parts.open(one.disk);
    expect(await a.trees.readRemains(one.id)).toBeNull();
    for (const k of [...one.disk.rows('trees').keys()]) if (/~p\d+$/.test(String(k))) one.disk.rows('trees').delete(k);
    const b = await parts.open(one.disk);
    expect(b.trees.treeFailure(one.id)).toBe('damaged');
    expect(await b.trees.readRemains(one.id)).toBeNull();
    const two = await storedTree(sealed, richTree(45));
    two.disk.rows('trees').delete(`${two.id}~h`);
    const c = await openPage(two.disk, { parts: sealed.form.parts });
    expect(await c.trees.readRemains(two.id)).toBe('locked');
    expect(await c.trees.hasEncryptedTrees()).toBe(true);
});
