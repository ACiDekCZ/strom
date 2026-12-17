/**
 * A list from the agent end to end (spec 190 U4 §2–§7): New list's last tile gives the brief (`POST /lists/task`
 * with the name and the brief), the list waits in Lists of people until it comes with the research's version, then
 * its people the agent proposed carry the AI tag and ✓ Confirm; one confirmed, one taken out by hand ("Removed by
 * hand: 1 ›"); Add from the brief sends `{list}` alone, and the research's next version (its task done, the person
 * taken out kept in `removed` as the research keeps it) adds a new proposal without bringing the removed one back.
 * A fake bridge with invented data.
 */

import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, researchGed, FakeBridge, BRIDGE } from './research-bridge';

const BRIEF = 'Lidé z Čapkova, kteří sloužili ve válce, s pramenem ke každému.';
const LIST = 'pl-vojaci';
const NAME = 'Vojáci z Čapkova';
const T1 = 'T0901';
const T2 = 'T0902';
const NEW1 = 'a1b2c3d4e5f6';
const NEW2 = 'b2c3d4e5f6a7';
/** The page's clock starts here (away from midnight UTC) and runs on: the dates of the brief and of the proposals are known. */
const START = new Date('2026-12-17T14:00:00Z');

const lists = (page: Page) => page.locator('#person-lists-modal');
const form = (page: Page) => page.locator('#person-list-new');
const row = (page: Page, name: string) => lists(page).locator('.pl-person').filter({ hasText: name });
/** A toast shown with this text (others, such as the sync's own, may stand beside it). */
const toast = (page: Page, text: string) => page.locator('.toast.show').filter({ hasText: text });
/** The toast of a change with its Undo. */
const undoToast = (page: Page, text: string) => page.locator('.undo-toast', { hasText: text });

/** One list record of the research's GEDCOM (its JSON with the people as their xrefs). */
function listRecord(list: Record<string, unknown>): string[] {
    return ['0 @L1@ _STROM_LIST', `1 _STROM_ID ${String(list.id)}`, `1 _UPD ${String(list.updated)}`, `1 _DATA ${JSON.stringify(list)}`];
}

/** The research's version with one list in it: its header says it carries the lists. */
function gedWithList(head: string, list: Record<string, unknown>): string {
    return researchGed(head)
        .replace('1 CHAR UTF-8', '1 _STROM_LISTS Y\n1 CHAR UTF-8')
        .replace('0 TRLR', [...listRecord(list), '0 TRLR'].join('\n'));
}

/** The list's tasks posted; `done` takes a task out of the research's queue (the agent worked on it). */
interface ListTasks { posts: Record<string, unknown>[]; done: (id: string) => void }

/** `POST /lists/task` of the fake bridge: each task answered with the next id, in the queue (`taskKind: list`) until done. */
async function listTaskRoute(page: Page, bridge: FakeBridge): Promise<ListTasks> {
    let open: string[] = [];
    const next = [T1, T2];
    const queue = () => { bridge.statusExtra = { queue: open.map(id => ({ id, text: 'Seznam podle zadání', state: 'next', taskKind: 'list' })) }; };
    const t: ListTasks = { posts: [], done: (id) => { open = open.filter(x => x !== id); queue(); } };
    await page.route(url => url.href.startsWith(`${BRIDGE}/lists/task`), async (route: Route) => {
        if (route.request().method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, POST, DELETE', 'access-control-allow-headers': '*' } });
        }
        const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
        t.posts.push(body);
        const task = next.shift()!;
        open.push(task);
        queue();
        return route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
            body: JSON.stringify({ list: LIST, task, made: 'name' in body }),
        });
    });
    return t;
}

const headOf = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head);

/** The research's version taken into the tree: Load in "Load the research version?" (or "Update" over the edits) until it is. */
async function loaded(page: Page, head: string): Promise<void> {
    const ok = page.locator('#research-load-modal #research-load-ok, #confirmation-modal.active button:has-text("Update")').first();
    await expect(async () => {
        if (await ok.isVisible()) await ok.click();
        expect(await headOf(page)).toBe(head);
    }).toPass();
}

/** The app's list as stored, its people by their first names. */
const listOf = (page: Page) => page.evaluate((id) => {
    const dm = window.Strom.DataManager;
    const l = dm.getPersonList(id);
    if (!l) return null;
    const persons = dm.getData().persons as Record<string, { firstName: string }>;
    const name = (pid: string) => persons[pid]?.firstName ?? pid;
    return {
        people: (l.personIds ?? []).map(name),
        proposed: (l.proposed ?? []).map(p => name(p.person)),
        removed: (l.removed ?? []).map(name),
        updated: l.updated,
    };
}, LIST);

test.describe('a list from the agent, given, confirmed, taken out and added to (spec 190 §2–§7)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the removed person stays out after Add from the brief; the new proposal comes with the AI tag', async ({ page }) => {
        await page.clock.install({ time: START });
        const bridge = await fakeBridge(page, { features: ['lists.agent'] });
        const tasks = await listTaskRoute(page, bridge);
        await openResearch(page);
        await poll(page);

        // New list › the agent's tile: the brief and the name, Create gives the task.
        await page.evaluate(() => window.Strom.UI.showPersonLists());
        await lists(page).locator('.pl-new').first().click();
        await expect(form(page)).toBeVisible();
        await form(page).locator('.pln-opt[data-opt="agent"]').click();
        await form(page).locator('#pa-req').fill(BRIEF);
        await form(page).locator('#pln-name').fill(NAME);
        await form(page).locator('[data-act="create"]').click();
        await expect(form(page)).toBeHidden();
        await expect(toast(page, `Task given. The list “${NAME}” appears once the agent has worked on it.`)).toBeVisible();
        expect(tasks.posts).toEqual([{ name: NAME, request: BRIEF }]);
        // Waiting in Lists of people until the research's version brings it.
        await expect(lists(page).locator('.pl-row.is-pending .pl-row-name')).toHaveText(NAME);

        // The agent worked: its task gone, the research's version has the list with two people proposed.
        tasks.done(T1);
        // A second after the task was given, on the page's clock.
        const at = new Date(await page.evaluate(() => Date.now()) + 1000).toISOString();
        bridge.head = NEW1;
        bridge.treeGed = gedWithList(NEW1, {
            id: LIST, name: NAME, dynamic: false, sort: 'old', updated: at,
            request: { text: BRIEF, at },
            personIds: ['@P0001@', '@P0003@'],
            proposed: [{ person: '@P0001@', at, task: T1 }, { person: '@P0003@', at, task: T1 }],
            personNotes: [{ person: '@P0001@', note: 'Kmenový list 1866.' }, { person: '@P0003@', note: 'Odvodní seznam 1914.' }],
        });
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchActionLoadVersion(); });
        await loaded(page, NEW1);
        await expect(toast(page, `List “${NAME}” from the agent: 2 people, 2 to check`)).toBeVisible();
        await expect(lists(page).locator('.pl-row[aria-selected="true"] .pl-row-name')).toHaveText(NAME);
        await expect(row(page, 'Josef').locator('.research-ai-badge')).toBeVisible();
        await expect(row(page, 'Jan').locator('.research-ai-badge')).toBeVisible();

        // Jan confirmed: no AI tag, still in the list; Josef taken out by hand.
        await row(page, 'Jan').locator('[data-act="pa-ok"]').click();
        await expect(row(page, 'Jan').locator('.research-ai-badge')).toHaveCount(0);
        await row(page, 'Josef').locator('[data-act="remove"]').click();
        await expect(undoToast(page, 'The agent will not add them again.')).toBeVisible();
        await expect(row(page, 'Josef')).toHaveCount(0);
        await expect(lists(page).locator('[data-act="pa-removed"]')).toHaveText('Removed by hand: 1 ›');
        let mine = await listOf(page);
        expect(mine?.people).toEqual(['Jan']);
        expect(mine?.proposed).toEqual([]);
        expect(mine?.removed).toEqual(['Josef']);

        // The brief on one line; Whole brief › shows its date and the hint under it, Collapse folds it back
        // (spec 189 K1.13 §2.3).
        const req = lists(page).locator('.pl-rule.pa-req');
        await expect(req).toHaveClass(/is-line/);
        await expect(req.locator('.pa-req-meta, .pa-req-hint')).toHaveCount(0);
        await req.locator('[data-key="whole-req"]').click();
        await expect(req).toHaveClass(/is-whole/);
        await expect(req.locator('.pa-req-meta')).toContainText('Given ');
        await expect(req.locator('.pa-req-hint')).toBeVisible();
        await expect(req.locator('[data-key="fold-req"]')).toBeFocused();
        await req.locator('[data-key="fold-req"]').click();
        await expect(req).toHaveClass(/is-line/);
        await expect(req.locator('[data-key="whole-req"]')).toBeFocused();

        // Add from the brief: `{list}` alone, the task in the queue.
        await lists(page).locator('[data-act="pa-fill"]').first().click();
        await expect.poll(() => tasks.posts.length).toBe(2);
        expect(tasks.posts[1]).toEqual({ list: LIST });
        await expect(toast(page, 'Task given. The agent takes it at the next work on the queue.')).toBeVisible();
        await poll(page);

        // The agent added Anna; the research keeps Josef in `removed` (K1.2) and does not bring him back.
        mine = await listOf(page);
        const later = new Date(Date.parse(mine!.updated) + 1000).toISOString();
        const ref = (first: string) => ({ Josef: '@P0001@', Anna: '@P0002@', Jan: '@P0003@' } as Record<string, string>)[first];
        const research = gedWithList(NEW2, {
            id: LIST, name: NAME, dynamic: false, sort: 'old', updated: later,
            request: { text: BRIEF, at },
            personIds: [ref('Jan'), ref('Anna')],
            removed: [ref('Josef')],
            proposed: [{ person: ref('Anna'), at: later, task: T2 }],
            personNotes: [{ person: ref('Jan'), note: 'Odvodní seznam 1914.' }, { person: ref('Anna'), note: 'Ošetřovatelka 1915.' }],
        });
        // The research's next version (its agent's task done): loaded as any other.
        tasks.done(T2);
        bridge.head = NEW2;
        bridge.treeGed = research;
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchActionLoadVersion(); });
        await loaded(page, NEW2);
        await poll(page);
        await expect(toast(page, `${NAME}: the agent added 1 person`)).toBeVisible();

        mine = await listOf(page);
        expect(mine?.people).toEqual(['Jan', 'Anna']);
        expect(mine?.proposed).toEqual(['Anna']);
        expect(mine?.removed).toEqual(['Josef']);
        await page.evaluate(() => window.Strom.UI.showPersonLists());
        await expect(row(page, 'Josef')).toHaveCount(0);
        await expect(row(page, 'Anna').locator('.research-ai-badge')).toBeVisible();
        await expect(lists(page).locator('[data-act="pa-removed"]')).toHaveText('Removed by hand: 1 ›');
        // Its popup: Josef with Put back in the list.
        await lists(page).locator('[data-act="pa-removed"]').click();
        const popup = lists(page).locator('.pa-rm[role="dialog"]');
        await expect(popup.locator('.pa-rm-title')).toHaveText('People removed by hand · 1');
        await expect(popup.locator('.pa-rm-row .pa-rm-name')).toHaveText(['Josef Fíšek']);
        await expect(popup.getByRole('button', { name: 'Put back in the list: Josef Fíšek' })).toBeFocused();
    });
});
