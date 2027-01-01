/**
 * The whole tree in a window beside the main one (spec 160, E3): the same as
 * in the main window and as on the disk, record by record, after the window
 * opened, after edits made in either, after Undo and after a reload, whether
 * the tree is stored as one record or in parts.
 * Invented people (bigTree, the Brindak family).
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp, reloadApp, importAsNewTree, card } from './helpers';
import { bigTree } from '../src/__tests__/helpers/big-tree';

const PEOPLE = 60;
/** The smallest picture there is (1 × 1). */
const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface Tree { persons: Record<string, Record<string, unknown>>; [k: string]: unknown }

function tree(): Tree {
    const data = bigTree(PEOPLE) as unknown as Tree;
    const people = Object.values(data.persons);
    data.defaultPersonId = people[0].id;
    people[0].photo = PICTURE;
    people[0].events = [{ id: 'e1', type: 'occupation', date: '1700', place: 'Mrholín', description: 'Rychtář 👨‍🌾', sourceIds: ['s1'] }];
    people[1].story = { title: 'Příběh', status: 'draft', text: 'První řádek\n\nDruhý s „uvozovkami“.' };
    data.surnameVariants = [['Trubanec', 'Trubanecz']];
    data.personLists = [{
        id: 'l1', name: 'K prověření', dynamic: false, personIds: people.slice(0, 3).map(p => p.id),
        createdAt: '2026-05-01T08:00:00.000Z', updatedAt: '2026-05-01T08:00:00.000Z',
    }];
    return data;
}

/**
 * The whole tree as this window holds it: every section and field, keys in one
 * order, one line each. Of the time of a change only that it is there: each
 * window puts its own (data.ts commitMutation), a few ms apart.
 */
const printOf = (page: Page): Promise<string[]> => page.evaluate(() => {
    const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted)
        : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, k === 'changedAt' ? 'some time' : sorted(x)]))
        : v);
    const lines: string[] = [];
    for (const [section, value] of Object.entries(window.Strom.DataManager.getData())) {
        // The version is put on by the save, which only the main window does.
        if (value === undefined || section === 'version') continue;
        if (value && typeof value === 'object' && !Array.isArray(value)) for (const [id, x] of Object.entries(value)) lines.push(`${section} ${id} ${JSON.stringify(sorted(x))}`);
        else lines.push(`${section} ${JSON.stringify(sorted(value))}`);
    }
    return lines.sort();
});

const flush = (page: Page) => page.evaluate(() => window.Strom.TreeManager.flush());

/** Both windows hold `has` and then the very same tree; given back. */
async function same(main: Page, beside: Page, has: (text: string) => boolean): Promise<string[]> {
    for (const w of [main, beside]) await expect.poll(async () => has((await printOf(w)).join('\n')), w === main ? 'the main window' : 'the window beside').toBe(true);
    await expect.poll(async () => {
        const a = await printOf(main);
        const b = await printOf(beside);
        return [a.filter(l => !b.includes(l)), b.filter(l => !a.includes(l))];
    }).toEqual([[], []]);
    return printOf(main);
}

for (const parts of [false, true]) {
    test(`a window beside the main one holds the same whole tree after edits in both (${parts ? 'in parts' : 'one record'})`, async ({ page, context }) => {
        if (parts) await context.addInitScript(() => { (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS = { persons: 40, backPersons: 20, partSize: 15 }; });
        await openApp(page);
        const data = tree();
        const ids = Object.keys(data.persons);
        await importAsNewTree(page, data, 'Brindak');
        await expect(card(page, String(data.persons[ids[0]].firstName))).toBeVisible();
        await flush(page);
        const treeId = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        expect(await page.evaluate((id) => window.Strom.TreeManager.isStoredInParts(id as never), treeId)).toBe(parts);

        const sat = await context.newPage();
        await sat.goto(`/strom.html?okno=table&tree=${encodeURIComponent(treeId)}&w=st01aa`);
        await expect(sat.locator('#table-container .tv-status-ro')).toBeHidden();
        const first = await same(page, sat, t => t.includes('Mrholín'));
        for (const id of ids) expect(first.some(l => l.startsWith(`persons ${id} `)), id).toBe(true);

        // Edits in the main window: a field, a new child of a couple, someone deleted.
        const gone = ids[PEOPLE - 1];
        await page.evaluate(({ a, gone }) => {
            const dm = window.Strom.DataManager;
            dm.updatePerson(a as never, { birthPlace: 'Hájovna' } as never);
            const couple = Object.values(dm.getData().partnerships)[0];
            const child = dm.createPerson({ firstName: 'Nové', lastName: 'Dítě', gender: 'female' } as never);
            dm.addParentChild(couple.person1Id, child.id, couple.id);
            dm.addParentChild(couple.person2Id, child.id, couple.id);
            dm.deletePerson(gone as never);
        }, { a: ids[7], gone });
        const second = await same(page, sat, t => t.includes('Hájovna') && t.includes('"Dítě"') && !t.includes(`persons ${gone} `));
        expect(second.join('\n')).not.toContain(`"${gone}"`);

        // Edits in the window beside it, and in both one right after the other.
        await sat.evaluate((id) => window.Strom.DataManager.updatePerson(id as never, { birthPlace: 'Mlýn pod lesem' } as never), ids[20]);
        const third = await same(page, sat, t => t.includes('Mlýn pod lesem'));
        await sat.evaluate((id) => window.Strom.DataManager.updatePerson(id as never, { notes: 'z okna vedle' } as never), ids[30]);
        await same(page, sat, t => t.includes('z okna vedle'));
        await page.evaluate((id) => window.Strom.DataManager.updatePerson(id as never, { notes: 'z hlavního okna' } as never), ids[31]);
        await same(page, sat, t => t.includes('z okna vedle') && t.includes('z hlavního okna'));

        // Undo in either takes the step back in both.
        await sat.evaluate(() => window.Strom.DataManager.undo());
        await same(page, sat, t => !t.includes('z hlavního okna'));
        await page.evaluate(() => window.Strom.DataManager.undo());
        const back = await same(page, sat, t => !t.includes('z okna vedle'));
        expect(back).toEqual(third);

        // The window beside read anew, then the main one: what is stored is that same tree.
        await flush(page);
        await sat.reload();
        await expect(sat.locator('#table-container .tv-status-ro')).toBeHidden();
        expect(await same(page, sat, t => t.includes('Mlýn pod lesem'))).toEqual(back);
        await sat.close();
        await reloadApp(page);
        await expect.poll(() => printOf(page)).toEqual(back);
    });
}
