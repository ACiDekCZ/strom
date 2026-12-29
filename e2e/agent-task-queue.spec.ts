import { test, expect, Page } from '@playwright/test';
import {
    agentTaskOf, fakeAgentTasks, fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE,
    type FakeAgentTasks, type FakeBridge,
} from './research-bridge.js';

/**
 * A task for the agent in the research overview (spec 173 U4 §1, §3–§4, §6–§7): "Task for the agent…" in the
 * Queue's heading (missing while the research is off), the empty queue with it, an instruction's row (its tag,
 * its second line, Whole instruction / Less with its materials), its row shown from the toast, the toast when it is
 * done, Finished tasks for the agent, the overview of changes (groups, a person a link to the tree), undoing them
 * (preview, confirmed, the toast) and an undo refused by later changes; German and a phone without a sideways
 * scroll. Invented data.
 */

const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Josef Fíšek (1898–1960)', P0003: 'Jan Fíšek (1925–1990)' };
const FEATURES = [...MATERIAL_FEATURES, 'material.edit', 'task.instruction', 'task.undo'];
/** The page's clock where times are read (not midnight UTC). */
const T = new Date('2026-12-06T10:30:00Z');
const LONG = 'Add the children of Jan Fíšek from the drawing.\nAlso their spouses, and the places of the weddings where the drawing says them.';

const overview = (page: Page) => page.locator('#research-overview');
const queueHead = (page: Page) => overview(page).locator('.live-section__headrow:has(.live-section__head[aria-controls="ov-sec-queue"])');
const row = (page: Page, id: string) => overview(page).locator(`li.live-queue-row[data-task="${id}"]`);
const changes = (page: Page) => page.locator('.mdlg--changes');
const undoDialog = (page: Page) => page.locator('.mdlg-task-undo');
const toast = (page: Page) => page.locator('.toast.show').last();

const DONE_CHANGES = {
    task: 'T0900', state: 'done',
    groups: {
        persons: [{ id: 'P0010', name: 'Aino Fíšková', span: '1954–', living: true }, { id: 'P0011', name: 'Eero Fíšek', span: '1956–' }],
        families: [{ id: 'F0010', partners: ['P0003'], children: ['P0010', 'P0011'] }],
        // As the research's bridge says a fact (1206 finding 2): the tag its kind, the tag first in its text.
        facts: [{ id: 'E0101', owner: 'P0010', kind: 'BIRT', date: '1954', place: 'Ostrovid', status: 'lead', text: 'BIRT 1954 Ostrovid' }],
        sources: [{ id: 'S0009', title: 'Drawing of the family, 1960' }],
    },
    commits: [{ head: 'c0ffee1', at: '2026-12-06T09:40:00Z' }],
};

function tasksOf(extra: Record<string, unknown>[] = []): FakeAgentTasks {
    return fakeAgentTasks([
        agentTaskOf('T0900', 'Add the children of Jan Fíšek.', { state: 'done', at: '2026-12-06T09:40:00Z', materials: [{ id: 'I0001' }] }),
        agentTaskOf('T0901', LONG, { materials: [{ id: 'I0001' }, { id: 'I0002' }] }),
        ...extra,
    ], { changes: { T0900: DONE_CHANGES } });
}

/** Nothing has drawn the overview again for 500 ms (real timers: the clock here is only fixed). */
async function overviewStill(page: Page): Promise<void> {
    const draws = () => page.evaluate(() => {
        const w = window as unknown as { __ovDraws?: number };
        if (w.__ovDraws === undefined) {
            w.__ovDraws = 0;
            new MutationObserver(ms => { if (ms.some(m => (m.target as HTMLElement).id === 'research-overview')) w.__ovDraws!++; })
                .observe(document.body, { childList: true, subtree: true });
        }
        return w.__ovDraws;
    });
    let seen = await draws();
    let since = Date.now();
    await expect.poll(async () => {
        const now = await draws();
        if (now !== seen) { seen = now; since = Date.now(); }
        return Date.now() - since;
    }, { intervals: [100], timeout: 10_000 }).toBeGreaterThanOrEqual(500);
}

async function setup(page: Page, opts: { tasks?: FakeAgentTasks; features?: string[]; width?: number; lang?: string; clock?: boolean } = {}):
    Promise<{ bridge: FakeBridge; tasks: FakeAgentTasks }> {
    if (opts.clock) await page.clock.setFixedTime(T);
    if (opts.width) await page.setViewportSize({ width: opts.width, height: 844 });
    const material = fakeMaterial({ files: [1, 2].map(n => materialFile(n, { name: `Fisek_drawing_${n}.jpg` })), people: PEOPLE });
    const tasks = opts.tasks ?? tasksOf();
    const bridge = await fakeBridge(page, { accepts: MEDIA_ACCEPTS, features: opts.features ?? FEATURES, material, treeGed: researchGed(), agentTasks: tasks });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    if (opts.lang) await page.evaluate((lang) => window.Strom.UI.setLanguage(lang as never), opts.lang);
    await poll(page);
    return { bridge, tasks };
}

const queueToggle = (page: Page) => overview(page).locator('.live-section__head[aria-controls="ov-sec-queue"]');

/** The research overview with its Queue unfolded. */
async function openOverview(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(overview(page)).toBeVisible();
    if (await queueToggle(page).getAttribute('aria-expanded') === 'false') await queueToggle(page).click();
    await expect(queueToggle(page)).toHaveAttribute('aria-expanded', 'true');
}

async function openChanges(page: Page, id: string): Promise<void> {
    await page.evaluate((id) => (window.Strom.UI as unknown as { openAgentTaskChanges(id: string): void }).openAgentTaskChanges(id), id);
    await expect(changes(page)).toBeVisible();
    await expect(changes(page).locator('.dv-found')).toBeVisible();
}

/** The box's own sideways scroll and its elements wider than their box (not cut with an ellipsis). */
async function sideways(page: Page, selector: string): Promise<{ own: number; wide: number }> {
    return page.locator(selector).first().evaluate((el) => ({
        own: el.scrollWidth - el.clientWidth,
        wide: [...el.querySelectorAll('*')].filter((x) => {
            const e = x as HTMLElement;
            const s = getComputedStyle(e);
            return e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis' && s.overflowX !== 'visible';
        }).length,
    }));
}

test.describe('A task for the agent in the queue (spec 173 U4 §1, §4)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the Queue\'s heading offers the task (AI), opening its dialog without materials; missing while the research is off', async ({ page }) => {
        const { bridge } = await setup(page);
        await openOverview(page);
        const btn = queueHead(page).locator('.queue-task-btn');
        await expect(btn).toBeVisible();
        await expect(btn).toContainText('Task for the agent…');
        await expect(btn.locator('.research-ai-badge')).toHaveCount(1);
        await expect(btn.locator('.research-open-mark')).toHaveCount(0);
        // First in the heading's tail (before "Work on the queue…" where it is, ⧉ and ?).
        const order = await queueHead(page).locator('.live-section__tail button').evaluateAll(els => els.map(e => e.className));
        expect(order[0]).toContain('queue-task-btn');
        await btn.click();
        await expect(page.locator('.mdlg--task')).toBeVisible();
        await expect(page.locator('.mdlg--task .mdlg-task-file')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('.mdlg--task')).toHaveCount(0);
        bridge.down = true;
        await poll(page);
        await expect(queueHead(page).locator('.queue-task-btn')).toHaveCount(0);
    });

    test('an empty queue keeps its section with the action and its sentence', async ({ page }) => {
        await setup(page, { tasks: fakeAgentTasks([]) });
        await openOverview(page);
        await expect(queueHead(page).locator('.queue-task-btn')).toBeVisible();
        await expect(overview(page).locator('#ov-sec-queue .live-empty')).toHaveText('The queue is empty.');
    });

    test('an instruction\'s row: its tag, where and when given, Whole instruction with its materials, Less', async ({ page }) => {
        await setup(page, { clock: true });
        await openOverview(page);
        const r = row(page, 'T0901');
        await expect(r.locator('.live-queue-text')).toContainText('Add the children of Jan Fíšek from the drawing.');
        await expect(r.locator('.live-queue-kind[data-kind="instruction"]')).toHaveText('Instructions');
        await expect(r.locator('.live-queue-instr-note')).toContainText(/^2 materials · Given in the app \d/);
        const toggle = r.locator('.live-queue-instr-toggle');
        await expect(toggle).toHaveText('Whole instruction');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(r.locator('.live-queue-instr')).toHaveCount(0);
        // The overview is drawn again a moment after a poll (the sync state's refresh, the research's marks): "Less"
        // keeps the focus by its focus key (it had none, and a drawing right after the click took it on a loaded runner).
        await overviewStill(page);
        await toggle.click();
        await expect(row(page, 'T0901').locator('.live-queue-instr-text')).toHaveText(/^Also their spouses/);
        await expect(row(page, 'T0901').locator('.live-queue-instr .mdlg-task-file')).toHaveCount(2);
        const less = row(page, 'T0901').locator('.live-queue-instr-toggle');
        await expect(less).toHaveText('Less');
        await expect(less).toHaveAttribute('aria-expanded', 'true');
        await expect(less).toBeFocused();
        // A redraw of the research followed live keeps the focus on "Less" (its focus key).
        await page.evaluate(() => window.Strom.UI.renderResearchOverview());
        await expect(row(page, 'T0901').locator('.live-queue-instr-toggle')).toBeFocused();
        await less.click();
        await expect(row(page, 'T0901').locator('.live-queue-instr')).toHaveCount(0);
    });

    test('In the queue ›: the overview at the task\'s row, focused and lit', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => (window.Strom.UI as unknown as { showQueueTask(id: string): void }).showQueueTask('T0901'));
        await expect(overview(page)).toBeVisible();
        await expect(row(page, 'T0901')).toHaveClass(/research-queue__row--flash/);
        await expect(row(page, 'T0901')).toBeFocused();
    });

    test('a task gone from the queue and done: its toast once, Show changes opens what it changed', async ({ page }) => {
        const { tasks } = await setup(page);
        await openOverview(page);
        await expect(row(page, 'T0901')).toBeVisible();
        const t = tasks.tasks.find(x => x.id === 'T0901')!;
        t.state = 'done';
        tasks.changes!.T0901 = { task: 'T0901', state: 'done', groups: { persons: [{ id: 'P0020', name: 'Ilsa Fíšková' }], families: [{ id: 'F0020', partners: ['P0003', 'P0020'], children: [] }] } };
        await poll(page);
        await expect(toast(page)).toContainText('Task for the agent done: 1 person, 1 relationship.');
        await toast(page).getByRole('button', { name: 'Show changes' }).click();
        await expect(changes(page)).toBeVisible();
        await expect(changes(page).locator('ul[data-group="persons"] li')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(changes(page)).toHaveCount(0);
        // Told once (remembered for the tree): the next statuses say nothing more.
        await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
        await poll(page);
        await poll(page);
        await expect(page.locator('.toast', { hasText: 'Task for the agent done' })).toHaveCount(0);
    });

    test('Finished tasks for the agent: folded, unfolded its rows with their state and Show changes', async ({ page }) => {
        await setup(page, { clock: true });
        await openOverview(page);
        const done = overview(page).locator('.research-queue__done');
        const head = done.locator('> .research-overview__group-more');
        await expect(head).toHaveText('Finished tasks for the agent (1) ›');
        await expect(head).toHaveAttribute('aria-expanded', 'false');
        await head.click();
        await expect(overview(page).locator('.research-queue__done > .research-overview__group-more')).toHaveAttribute('aria-expanded', 'true');
        const r = overview(page).locator('.research-queue__done li.live-queue-row[data-task="T0900"]');
        await expect(r.locator('.live-queue-state')).toContainText(/^done · \d/);
        await r.getByRole('button', { name: 'Show changes' }).click();
        await expect(changes(page)).toBeVisible();
    });
});

test.describe('What the task changed and undoing it (spec 173 U4 §6–§7)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the overview: its instruction, its groups as the Diary, a person of the tree a link', async ({ page }) => {
        await setup(page, { clock: true });
        await openChanges(page, 'T0900');
        const d = changes(page);
        await expect(d.locator('.mdlg-title')).toHaveText('What the task changed');
        await expect(d.locator('.mdlg-sub')).toContainText(/^Task for the agent · ended .+ · 5 changes$/);
        await expect(d.locator('.mdlg-task-instr')).toHaveText('Add the children of Jan Fíšek.');
        await expect(d.locator('h5.dv-sub')).toHaveText(['Added people · 2', 'Added relationships · 2', 'Added details and events · 1', 'Sources · 1']);
        const people = d.locator('ul[data-group="persons"] li');
        await expect(people.first()).toContainText('Aino Fíšková');
        await expect(people.first().locator('.dv-tag')).toHaveText('living');
        await expect(d.locator('ul[data-group="families"] li').first()).toHaveText('Jan Fíšek → child Aino Fíšková');
        await expect(d.locator('ul[data-group="facts"] .dv-fact-kind')).toHaveText('Birth');
        await expect(d.locator('ul[data-group="facts"] .dv-facts li')).toContainText('1954, Ostrovid');
        await expect(d.locator('ul[data-group="facts"]')).not.toContainText('BIRT');
        // The foot: undo on the left, Close.
        await expect(d.locator('.mdlg-changes-undo')).toHaveText('Undo the task\'s changes…');
        await expect(d.locator('.mdlg-foot-acts button')).toHaveText('Close');
    });

    test('a task that asked to take back (task.takeBack): what the answer allowed and what it did not', async ({ page }) => {
        const tasks = fakeAgentTasks([
            agentTaskOf('T0900', 'Add the children of Jan Fíšek.', { state: 'done', at: '2026-12-06T09:40:00Z', takeBack: { asked: ['E0101', 'E0102'], allowed: ['E0101'] } }),
        ], { changes: { T0900: DONE_CHANGES } });
        await setup(page, { tasks, features: [...FEATURES, 'task.takeBack'] });
        await openChanges(page, 'T0900');
        await expect(changes(page).locator('.mdlg-task-take-back.is-allowed')).toHaveText('Allowed to take back: E0101');
        await expect(changes(page).locator('.mdlg-task-take-back.is-refused')).toHaveText('Not allowed to take back: E0102');
        await page.keyboard.press('Escape');
        // No: nothing allowed; a task that did not ask: no line.
        tasks.tasks[0] = agentTaskOf('T0900', 'Add the children of Jan Fíšek.', { state: 'done', at: '2026-12-06T09:40:00Z', takeBack: { asked: ['E0101'], allowed: [] } });
        await openChanges(page, 'T0900');
        await expect(changes(page).locator('.mdlg-task-take-back')).toHaveText(['Not allowed to take back: E0101']);
    });

    test('a person of the tree: the link closes the overview at that person', async ({ page }) => {
        const tasks = tasksOf();
        tasks.changes!.T0900 = { ...DONE_CHANGES, groups: { facts: [{ id: 'E0102', owner: 'P0003', kind: 'OCCU', value: 'teacher', status: 'proven', text: 'OCCU teacher' }] } };
        await setup(page, { tasks });
        await openChanges(page, 'T0900');
        const link = changes(page).locator('ul[data-group="facts"] .live-person-link');
        await expect(link).toHaveText('Jan Fíšek');
        await link.click();
        await expect(changes(page)).toHaveCount(0);
    });

    test('undo: the preview lists what goes, confirmed it is undone, the toast, the overview says so', async ({ page }) => {
        const { tasks } = await setup(page);
        await openChanges(page, 'T0900');
        await changes(page).locator('.mdlg-changes-undo').click();
        const u = undoDialog(page);
        await expect(u).toBeVisible();
        await expect(u.locator('.mdlg-title')).toHaveText('Undo the task\'s changes?');
        await expect(u.locator('.mdlg-undo-list li')).toHaveCount(4);
        await expect(u.locator('.mdlg-undo-list li[data-group="persons"] .n')).toHaveText('2');
        await expect(u).toContainText('The research saves a backup before undoing.');
        expect(tasks.undos).toEqual([]);
        await u.getByRole('button', { name: 'Undo changes' }).click();
        await expect.poll(() => tasks.undos).toEqual(['T0900']);
        await expect(page.locator('.toast', { hasText: 'The task\'s changes undone.' })).toBeVisible();
        await expect(changes(page)).toBeVisible();
        await expect(changes(page).locator('.mdlg-changes-undone')).toContainText('Changes undone');
        await expect(changes(page).locator('.mdlg-changes-undo')).toHaveCount(0);
    });

    test('undo refused by later changes: who made them, the sentence, nothing to confirm', async ({ page }) => {
        const tasks = tasksOf();
        tasks.undo = { T0900: { task: 'T0900', can: false, counts: { back: 0, out: 0, tasks: 0 }, blocked: [
            { id: 'E0101', what: 'Birth of Aino Fíšková', by: { user: true, via: 'terminal' }, at: '2026-12-06T10:00:00Z' },
            { id: 'F0010', what: 'Family of Jan Fíšek', by: { session: 'N0031' } },
            // A person's change without its place (an older research): the place not guessed (1206 finding 3).
            { id: 'P0010', what: 'Name of Aino Fíšková changed', by: { user: true } },
            // The research's identifiers of persons the tree knows in words (drobnosti 1207); one it does not know stays.
            { id: 'P0003', what: 'Edited: Jan Fíšek (1925–1990) [P0003]', by: { user: true, via: 'app' } },
            { id: 'E0102', what: 'Edits sent from the Strom app (with P0003 of the task) [P0999]', by: { send: true } },
        ] } };
        await setup(page, { tasks });
        await openChanges(page, 'T0900');
        await changes(page).locator('.mdlg-changes-undo').click();
        const u = undoDialog(page);
        await expect(u.locator('.mdlg-warn-title')).toHaveText('Later changes build on the task\'s changes');
        await expect(u.locator('.mdlg-warn-row')).toHaveCount(5);
        await expect(u.locator('.mdlg-warn-row').first()).toContainText('in the terminal');
        await expect(u.locator('.mdlg-warn-row').nth(1)).toContainText('the agent');
        await expect(u.locator('.mdlg-warn-row').nth(2)).toContainText('Name of Aino Fíšková changed');
        await expect(u.locator('.mdlg-warn-row').nth(2)).not.toContainText('in the app');
        await expect(u.locator('.mdlg-warn-row .mdlg-warn-ref').nth(3)).toHaveText('Edited: Jan Fíšek (1925–1990)');
        await expect(u.locator('.mdlg-warn-row .mdlg-warn-ref').nth(4)).toHaveText('Edits sent from the Strom app (with Jan Fíšek of the task) [P0999]');
        await expect(u).toContainText('So the changes cannot be undone now.');
        await expect(u.getByRole('button', { name: 'Undo changes' })).toBeDisabled();
        expect(tasks.undos).toEqual([]);
        // Cancel: the overview again.
        await u.getByRole('button', { name: 'Cancel' }).click();
        await expect(changes(page)).toBeVisible();
    });

    test('undo refused: a busy research says so and it goes again, the seal and the cloud in the app\'s language', async ({ page }) => {
        const { tasks } = await setup(page, { lang: 'cs' });
        await openChanges(page, 'T0900');
        await changes(page).locator('.mdlg-changes-undo').click();
        const u = undoDialog(page);
        const go = u.getByRole('button', { name: 'Vrátit změny' });
        const refusals = [
            { status: 503, body: { error: 'research.busy', code: 'research.busy', text: 'the research is being written: try again in a moment', retry: 5 },
                said: 'Výzkum je teď zaneprázdněný. Za chvíli to půjde znovu.' },
            { status: 409, body: { error: 'Strom je zapečetěný.', code: 'seal.foreign', text: 'the tree is sealed on another computer' },
                said: 'Strom je zapečetěný na jiném počítači: zapsat do něj tady půjde, až se převezme na tomto počítači.' },
            { status: 409, body: { error: 'Soubory nejsou stažené.', code: 'tree.not-downloaded', text: '3 files are not downloaded', params: { n: 3 } },
                said: 'Ze složky v cloudu ještě nejsou stažené soubory stromu (3): do té doby se nic nezapíše.' },
        ];
        for (const [i, r] of refusals.entries()) {
            tasks.undoReply = r;
            await go.click();
            await expect.poll(() => tasks.undos.length).toBe(i + 1);
            await expect(u.locator('.mdlg-error')).toHaveText(r.said);
            await expect(go).toBeEnabled();
        }
        tasks.undoReply = undefined;
        await go.click();
        await expect(u).toHaveCount(0);
        await expect(changes(page).locator('.mdlg-changes-undone')).toBeVisible();
    });

    test('the research off: undo greyed with its sentence', async ({ page }) => {
        const { bridge } = await setup(page);
        await openChanges(page, 'T0900');
        await page.keyboard.press('Escape');
        bridge.down = true;
        await poll(page);
        await openChanges(page, 'T0900');
        const undo = changes(page).locator('.mdlg-changes-undo');
        await expect(undo).toBeDisabled();
        await expect(undo).toHaveAttribute('title', 'The task\'s changes can be undone while the research is running.');
    });
});

test.describe('German and a phone (spec 173 U4)', () => {
    for (const width of [1440, 1024, 390]) {
        test(`German at ${width}: the queue and the overview of changes without a sideways scroll`, async ({ page }) => {
            await setup(page, { lang: 'de', width, clock: true });
            await openOverview(page);
            await expect(row(page, 'T0901').locator('.live-queue-kind')).toHaveText('Anweisungen');
            await row(page, 'T0901').locator('.live-queue-instr-toggle').click();
            await expect(row(page, 'T0901').locator('.live-queue-instr')).toBeVisible();
            const q = await sideways(page, '#ov-sec-queue');
            expect(q.own).toBeLessThanOrEqual(0);
            // The heading: the task's action beside its title or in ⋯, never over the edge.
            const head = await queueHead(page).evaluate(e => e.scrollWidth - e.clientWidth);
            expect(head).toBeLessThanOrEqual(1);
            await expect(queueHead(page).locator('.queue-task-btn, .live-section__more')).toHaveCount(1);
            await openChanges(page, 'T0900');
            await expect(changes(page).locator('.mdlg-title')).toHaveText('Was die Aufgabe geändert hat');
            const d = await sideways(page, '.mdlg--changes');
            expect(d).toEqual({ own: 0, wide: 0 });
            const box = await changes(page).boundingBox();
            expect(box!.x).toBeGreaterThanOrEqual(0);
            expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
        });
    }

    test('the heading\'s ⋯ opens the task\'s dialog when the action does not fit', async ({ page }) => {
        // A tablet's overview: the heading too narrow for the German action beside "Work on the queue…".
        await setup(page, { lang: 'de', width: 800 });
        await openOverview(page);
        const more = queueHead(page).locator('.live-section__more');
        await expect(more).toBeVisible();
        await expect(queueHead(page).locator('.queue-task-btn')).toHaveCount(0);
        await expect(more).toHaveAttribute('aria-label', 'Weitere Aktionen der Warteschlange');
        await more.click();
        const item = page.locator('#live-task-menu [data-action="agent-task"]');
        await expect(item).toContainText('Aufgabe für den Agenten…');
        await item.click();
        await expect(page.locator('.mdlg--task')).toBeVisible();
    });
});

test.describe('A task for the agent in the overview\'s own window (spec 173 U4 §9)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the Queue\'s heading offers the task there; it and Show changes open in the main window, the window asks no bridge', async ({ page }) => {
        await setup(page);
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        const asked: string[] = [];
        popup.on('request', (req) => { if (req.url().startsWith(BRIDGE)) asked.push(req.url()); });
        await popup.waitForLoadState('domcontentloaded');
        await expect(overview(popup)).toBeVisible();
        await expect(overview(popup)).toHaveClass(/research-overview--window/);
        if (await queueToggle(popup).getAttribute('aria-expanded') === 'false') await queueToggle(popup).click();
        const btn = queueHead(popup).locator('.queue-task-btn');
        await expect(btn).toBeVisible();
        await expect(btn).toContainText('Task for the agent…');
        await btn.click();
        // The dialog in the main window, without materials (the queue its place).
        await expect(page.locator('.mdlg--task')).toBeVisible();
        await expect(page.locator('.mdlg--task .mdlg-task-file')).toHaveCount(0);
        await expect(popup.locator('.mdlg--task')).toHaveCount(0);
        await page.locator('.mdlg--task').getByRole('button', { name: 'Cancel' }).click();
        await expect(page.locator('.mdlg--task')).toHaveCount(0);
        // The tasks the main window knows: Finished tasks for the agent there too, Show changes in the main window.
        const head = overview(popup).locator('.research-queue__done > .research-overview__group-more');
        await expect(head).toHaveText('Finished tasks for the agent (1) ›');
        await head.click();
        await overview(popup).locator('.research-queue__done li.live-queue-row[data-task="T0900"]').getByRole('button', { name: 'Show changes' }).click();
        await expect(changes(page)).toBeVisible();
        await expect(changes(page).locator('.dv-found')).toBeVisible();
        await expect(popup.locator('.mdlg--changes')).toHaveCount(0);
        expect(asked).toEqual([]);
        await popup.close();
    });
});
