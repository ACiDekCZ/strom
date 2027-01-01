import { test, expect, Locator, Page } from '@playwright/test';
import {
    agentTaskOf, block, fakeAgentTasks, fakeBridge, fakeMaterial, HEAD, materialFile, MATERIAL_FEATURES, openResearch, openResearchMenu, poll, researchGed, UUID, BRIDGE,
    type FakeAgentTasks, type FakeBridge, type FakeMaterial, type FakeMaterialFile,
} from './research-bridge.js';

/**
 * A task for the agent from the Materials window (spec 173 U4 §1–§3, §5, §8–§9): "Task for the agent…" in the
 * selection bar behind its gate (greyed while the research is off, missing without `task.instruction` or an
 * agent), the dialog (an empty instruction gives nothing, Esc with text asks first, a refused material marked),
 * the task given (its body, the toast, the tag on the file), the material detail's tasks, a phone (the action
 * in ⋯, the dialog a sheet), German without a sideways scroll and the tile's tag with its state whole in every
 * language and width (3.37.0 note N2). Invented data.
 */

const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Aaro Quellmoser (1898–1960)', P0002: 'Ilsa Talvanenová (1901–1980)' };
const TASKS = [...MATERIAL_FEATURES, 'material.edit', 'task.instruction', 'task.undo'];
const TEXT = 'Add the people from the drawing missing in the tree.';

const win = (page: Page) => page.locator('#materials-modal');
const dialog = (page: Page) => page.locator('.mdlg--task');
const bar = (page: Page) => win(page).locator('.mw-selbar');
/** "Task for the agent…" of the selection: in the bar where it fits, else the first row of ⋯ (spec 191 §11: it leaves the bar first). */
const taskAction = async (page: Page): Promise<Locator> => {
    const inBar = bar(page).locator('[data-mw="sel-task"]');
    await expect(bar(page).locator('[data-mw="sel-more"]')).toBeVisible();
    if (await inBar.count()) return inBar;
    if (!await page.locator('.mw-pop-selMenu').count()) await bar(page).locator('[data-mw="sel-more"]').click();
    const first = page.locator('.mw-pop-selMenu [data-action]').first();
    await expect(first).toHaveAttribute('data-action', 'sel-task');
    return first;
};
const tile = (page: Page, id: string) => win(page).locator(`.mw-tile[data-key="m:${id}"]`);
const toast = (page: Page) => page.locator('.toast.show').last();

const photos = (): FakeMaterialFile[] => [1, 2, 3].map(n => materialFile(n, { name: `Quellmoser_Ostrovid_${1920 + n}.jpg` }));

async function setup(page: Page, opts: { features?: string[]; files?: FakeMaterialFile[]; tasks?: FakeAgentTasks; accepts?: Record<string, unknown>;
    statusExtra?: Record<string, unknown> } = {}):
    Promise<{ bridge: FakeBridge; material: FakeMaterial; tasks: FakeAgentTasks }> {
    const material = fakeMaterial({ files: opts.files ?? photos(), people: PEOPLE });
    const tasks = opts.tasks ?? fakeAgentTasks();
    const accepts = opts.accepts ?? MEDIA_ACCEPTS;
    const bridge = await fakeBridge(page, { accepts, features: opts.features ?? TASKS, material, treeGed: researchGed(), agentTasks: tasks,
        ...(opts.statusExtra ? { statusExtra: opts.statusExtra } : {}) });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts });
    await poll(page);
    return { bridge, material, tasks };
}

async function openWindow(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await expect(win(page)).toBeVisible();
    await expect(win(page).locator('.mw-canvas .mw-tile').first()).toBeVisible();
}

async function select(page: Page, ...ids: string[]): Promise<void> {
    await win(page).locator('[data-mw="select"]').click();
    for (const id of ids) await tile(page, id).click();
}

/** The box's own sideways scroll and its elements wider than their box (not cut with an ellipsis). */
async function sideways(page: Page, selector: string): Promise<{ own: number; wide: number; right: number }> {
    return page.locator(selector).evaluate((el) => ({
        own: el.scrollWidth - el.clientWidth,
        wide: [...el.querySelectorAll('*')].filter((x) => {
            const e = x as HTMLElement;
            const s = getComputedStyle(e);
            return e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis' && s.overflowX !== 'visible';
        }).length,
        right: el.getBoundingClientRect().right,
    }));
}

test.describe('Task for the agent (spec 173 U4)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the selection bar gives the task: an empty instruction nothing, sent its body, the toast and the tag on the files', async ({ page }) => {
        const { tasks } = await setup(page);
        await openWindow(page);
        await select(page, 'I0001', 'I0002');
        const act = await taskAction(page);
        await expect(act).toBeVisible();
        await expect(act).not.toHaveAttribute('aria-disabled', 'true');
        await expect(act).toContainText('Task for the agent…');
        await act.click();
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page).locator('.mdlg-task-file')).toHaveCount(2);
        await expect(dialog(page).locator('.mdlg-task-where')).toHaveText('The task will be first in the queue.');
        const go = dialog(page).locator('.mdlg-task-go');
        await expect(go).toBeDisabled();
        await expect(dialog(page).locator('.mdlg-task-text')).toBeFocused();
        await dialog(page).locator('.mdlg-task-text').fill('   ');
        await expect(go).toBeDisabled();
        // × takes a file off the task.
        await dialog(page).locator('.mdlg-task-file[data-id="I0002"] .mdlg-task-x').click();
        await expect(dialog(page).locator('.mdlg-task-file')).toHaveCount(1);
        await dialog(page).locator('.mdlg-task-text').fill(TEXT);
        await expect(go).toBeEnabled();
        await go.click();
        await expect(dialog(page)).toHaveCount(0);
        await expect.poll(() => tasks.posts.length).toBe(1);
        expect(tasks.posts[0]).toEqual({ instruction: TEXT, materials: ['I0001'] });
        await expect(toast(page)).toContainText('Task given.');
        // The selection is over, the file carries its task at once.
        await expect(win(page)).not.toHaveClass(/is-selecting/);
        await expect(tile(page, 'I0001').locator('.mw-task-tag')).toHaveText('Agent task: waiting');
        await expect(tile(page, 'I0002').locator('.mw-task-tag')).toHaveCount(0);
    });

    test('the task given is the tree\'s own commit: its head taken, no "newer version" (3.37.0-beta.5 note)', async ({ page }) => {
        const { bridge } = await setup(page);
        const linkHead = () => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head ?? '');
        expect(await linkHead()).toBe(HEAD);
        await openWindow(page);
        await select(page, 'I0001');
        await (await taskAction(page)).click();
        await dialog(page).locator('.mdlg-task-text').fill(TEXT);
        await dialog(page).locator('.mdlg-task-go').click();
        await expect(toast(page)).toContainText('Task given.');
        // The research committed the task (`+T… task`): its new head is the tree's version, nothing newer to load.
        expect(bridge.head).not.toBe(HEAD);
        await expect.poll(linkHead).toBe(bridge.head);
        await page.keyboard.press('Escape');
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
    });

    test('an instruction given earlier still waits: the new one comes after it, not first (1206 note)', async ({ page }) => {
        await setup(page, { tasks: fakeAgentTasks([agentTaskOf('T0950', 'Sort the letters of 1920.')]) });
        await openWindow(page);
        await select(page, 'I0001');
        await (await taskAction(page)).click();
        await expect(dialog(page).locator('.mdlg-task-where'))
            .toHaveText('The task comes after the instruction given earlier, before the other tasks in the queue.');
    });

    test('greyed while the research is off; missing without task.instruction or without an agent', async ({ page }) => {
        const { bridge } = await setup(page);
        await openWindow(page);
        await select(page, 'I0001');
        await expect(await taskAction(page)).not.toHaveAttribute('aria-disabled', 'true');
        if (await page.locator('.mw-pop-selMenu').count()) await page.keyboard.press('Escape');
        await expect(page.locator('.mw-pop-selMenu')).toHaveCount(0);
        bridge.down = true;
        await poll(page);
        const act = await taskAction(page);
        await expect(act).toHaveAttribute('aria-disabled', 'true');
        await expect(act).toHaveAttribute('title', 'A task for the agent can be given while the research is running.');
        await act.click({ force: true });
        await expect(dialog(page)).toHaveCount(0);
    });

    test('missing without task.instruction', async ({ page }) => {
        await setup(page, { features: [...MATERIAL_FEATURES, 'material.edit'] });
        await openWindow(page);
        await select(page, 'I0001');
        await expect(bar(page).locator('[data-mw="sel-title"]')).toBeVisible();
        await expect(bar(page).locator('[data-mw="sel-task"]')).toHaveCount(0);
        await win(page).locator('[data-mw="sel-more"]').click();
        await expect(page.locator('.mw-pop-selMenu [data-action]').first()).toBeVisible();
        await expect(page.locator('.mw-pop-selMenu [data-action="sel-task"]')).toHaveCount(0);
    });

    test('missing while the research waits for its agent', async ({ page }) => {
        await setup(page, { accepts: { ...MEDIA_ACCEPTS, mode: 'research', agentHere: false } });
        await openWindow(page);
        await select(page, 'I0001');
        await expect(bar(page).locator('[data-mw="sel-title"]')).toBeVisible();
        await expect(win(page).locator('[data-mw="sel-task"]')).toHaveCount(0);
        await win(page).locator('[data-mw="sel-more"]').click();
        await expect(page.locator('.mw-pop-selMenu [data-action]').first()).toBeVisible();
        await expect(page.locator('.mw-pop-selMenu [data-action="sel-task"]')).toHaveCount(0);
    });

    test('Esc with an instruction written asks first; a material the research refuses is marked', async ({ page }) => {
        const tasks = fakeAgentTasks([], { postReply: { status: 400, body: { error: 'task.material', code: 'task.material',
            text: 'The material I0002 is no longer in the research.', params: { ids: ['I0002'] } } } });
        await setup(page, { tasks });
        await openWindow(page);
        await select(page, 'I0001', 'I0002');
        await (await taskAction(page)).click();
        await dialog(page).locator('.mdlg-task-text').fill(TEXT);
        await page.keyboard.press('Escape');
        const ask = page.locator('.mdlg-task-discard');
        await expect(ask).toBeVisible();
        await expect(ask).toContainText('Discard the instruction?');
        await expect(ask.locator('.mdlg-task-keep')).toBeFocused();
        await ask.locator('.mdlg-task-keep').click();
        await expect(ask).toHaveCount(0);
        await expect(dialog(page).locator('.mdlg-task-text')).toHaveValue(TEXT);

        await dialog(page).locator('.mdlg-task-go').click();
        await expect.poll(() => tasks.posts.length).toBe(1);
        await expect(dialog(page)).toContainText('The material I0002 is no longer in the research.');
        await expect(dialog(page).locator('.mdlg-task-file[data-id="I0002"]')).toHaveClass(/is-gone/);
        await expect(dialog(page).locator('.mdlg-task-file[data-id="I0001"]')).not.toHaveClass(/is-gone/);
        await expect(dialog(page).locator('.mdlg-task-text')).toHaveValue(TEXT);

        await page.keyboard.press('Escape');
        await page.locator('.mdlg-task-discard .mdlg-task-drop').click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.mdlg-task-discard')).toHaveCount(0);
    });

    test('the material detail: a task set aside until it is tried again says why and when (queue[].later)', async ({ page }) => {
        const files = photos();
        files[0].tasks = [{ id: 'T0902', state: 'parked' }];
        const tasks = fakeAgentTasks([agentTaskOf('T0902', TEXT, { state: 'parked', materials: [{ id: 'I0001' }] })]);
        const later = { at: '2020-01-01T10:00:00Z', tries: 1, since: '2020-01-01T09:00:00Z', says: 'put aside until 1/1 10:00, tried again then — archiv.example did not answer (tries: 1)' };
        await setup(page, { files, tasks, statusExtra: { queue: [{ id: 'T0902', text: TEXT, state: 'parked', later }] } });
        await openWindow(page);
        await tile(page, 'I0001').click();
        await expect(page.locator('#image-viewer-panel .mv-tasks li .mv-task-later')).toHaveText(
            'Put aside until 1/1 10:00, tried again then — archiv.example did not answer (tries: 1). That time has passed; tried again with the next run.');
    });

    test('the material detail: Task for the agent… after Make a source, its tasks with state and instruction', async ({ page }) => {
        const files = photos();
        files[0].tasks = [{ id: 'T0901', state: 'done' }, { id: 'T0902', state: 'open' }];
        const tasks = fakeAgentTasks([
            agentTaskOf('T0901', 'Find the marriage of Aaro Quellmoser in the parish books of Ostrovid and add the witnesses.', { state: 'done', materials: [{ id: 'I0001' }] }),
            agentTaskOf('T0902', TEXT, { materials: [{ id: 'I0001' }] }),
        ]);
        await setup(page, { files, tasks });
        await openWindow(page);
        // The newest task on the tag, both in its title.
        await expect(tile(page, 'I0001').locator('.mw-task-tag')).toHaveText('Agent task: waiting');
        await expect(tile(page, 'I0001').locator('.mw-task-tag')).toHaveAttribute('title', /2 tasks for the agent/);
        await tile(page, 'I0001').click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        const panel = page.locator('#image-viewer-panel');
        await expect(panel.locator('.mv-act[data-action="agentTask"]')).toBeVisible();
        const rows = panel.locator('.mv-tasks li');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(0)).toHaveAttribute('data-task', 'T0902');
        await expect(rows.nth(0).locator('.mv-task-text')).toHaveText(TEXT);
        // Drop from the queue goes through the followed research's queue (queue.state): not offered without it.
        await expect(rows.nth(0).locator('.mv-task-drop')).toHaveCount(0);
        await expect(rows.nth(1).locator('.mv-task-state')).toContainText('done');
        await expect(rows.nth(1).locator('.mv-task-changes')).toHaveText('Show changes');
        await rows.nth(1).locator('.mv-task-whole').click();
        await expect(rows.nth(1).locator('.mv-task-text')).not.toHaveClass(/is-cut/);
        await expect(rows.nth(1).locator('.mv-task-whole')).toHaveAttribute('aria-expanded', 'true');

        await panel.locator('.mv-act[data-action="agentTask"]').click();
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page).locator('.mdlg-task-file')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
    });
});

test.describe('Task for the agent on a phone (spec 173 U4 §9)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the action first in ⋯, the dialog a sheet without a sideways scroll', async ({ page }) => {
        await setup(page);
        await openWindow(page);
        await select(page, 'I0001');
        await expect(bar(page).locator('[data-mw="sel-task"]')).toHaveCount(0);
        await win(page).locator('[data-mw="sel-more"]').click();
        const first = page.locator('.mw-pop-selMenu [data-action]').first();
        await expect(first).toHaveAttribute('data-action', 'sel-task');
        await first.click();
        await expect(dialog(page)).toBeVisible();
        const fit = await sideways(page, '.mdlg--task');
        expect(fit.own).toBeLessThanOrEqual(0);
        expect(fit.wide).toBe(0);
        expect(fit.right).toBeLessThanOrEqual(390);
    });
});

test.describe('Task for the agent in German (spec 173 U4)', () => {
    for (const width of [1440, 1024]) {
        test(`the dialog at ${width}: nothing scrolls sideways`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            const files = [1, 2, 3].map(n => materialFile(n, { name: `Hochzeitsfoto_Quellmoser_Talvanen_${1920 + n}.jpg` }));
            await setup(page, { files });
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            await openWindow(page);
            await select(page, 'I0001', 'I0002', 'I0003');
            await (await taskAction(page)).click();
            await expect(dialog(page)).toBeVisible();
            const fit = await sideways(page, '.mdlg--task');
            expect(fit.own).toBeLessThanOrEqual(0);
            expect(fit.wide).toBe(0);
            expect(fit.right).toBeLessThanOrEqual(width);
            // The selection bar fits its row: the count and "Clear selection" whole.
            await page.keyboard.press('Escape');
            const over = await bar(page).evaluate(el => el.scrollWidth - el.clientWidth);
            expect(over).toBeLessThanOrEqual(1);
            await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
        });
    }
});

/** Every state a tile's tag says (spec 173 U4 §5): one file each, the last one's changes undone. */
const TAG_STATES: { state: string; undone?: boolean }[] = [
    { state: 'open' }, { state: 'doing' }, { state: 'done' }, { state: 'parked' }, { state: 'dropped' }, { state: 'done', undone: true },
];

test.describe('The task tag on a tile (3.37.0 note N2)', () => {
    for (const width of [390, 1024, 1440]) {
        test(`at ${width} in cs, en, de and pl: the tag's words and its state whole, none cut off`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            const files = TAG_STATES.map((t, i) => {
                const f = materialFile(i + 1, { name: `Hochzeitsfoto_Quellmoser_Talvanen_${1920 + i}.jpg` });
                f.tasks = [{ id: `T09${10 + i}`, state: t.state, ...(t.undone ? { undone: true } : {}) }];
                return f;
            });
            await setup(page, { files });
            for (const lang of ['cs', 'en', 'de', 'pl']) {
                await page.evaluate(l => window.Strom.UI.setLanguage(l as never), lang);
                await openWindow(page);
                const tags = win(page).locator('.mw-thumb .mw-task-tag');
                await expect(tags).toHaveCount(TAG_STATES.length);
                // The state itself on the tag, not only in its title (a phone has no hover).
                const waiting = tags.and(page.locator('[data-state="waiting"]'));
                await expect(waiting).toBeVisible();
                await expect(waiting).toContainText(lang === 'de' ? 'wartet' : lang === 'pl' ? 'czeka' : lang === 'cs' ? 'čeká' : 'waiting');
                await expect(tags.last()).toBeVisible();
                // Measured once the window settles (the poll after opening draws its tiles again).
                await expect.poll(() => tags.evaluateAll(els => els.flatMap((el) => {
                    const box = el.getBoundingClientRect();
                    const words = [...el.querySelectorAll('.mw-task-tag-w')].map(w => w.getBoundingClientRect());
                    const bad = el.scrollHeight > el.clientHeight + 1 || words.length < 2
                        || words.some(w => w.right > box.right - 1 || w.left < box.left || w.bottom > box.bottom);
                    return bad ? [`${el.textContent} (${Math.round(box.width)}×${Math.round(box.height)}, ${words.length})`] : [];
                })), { message: `${lang} ${width}` }).toEqual([]);
                await page.evaluate(() => (window.Strom.UI as unknown as { closeMaterials(): void }).closeMaterials());
            }
            await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
        });
    }
});

test.describe('The task tag in a list row (1209)', () => {
    for (const width of [1024, 1440]) {
        test(`at ${width} in cs, en, de and pl: the tag a line of its own, its state whole, the people under it whole, all in the row`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            const files = TAG_STATES.map((t, i) => {
                const f = materialFile(i + 1, { name: `Hochzeitsfoto_Quellmoser_Talvanen_${1920 + i}.jpg` });
                f.tasks = [{ id: `T09${10 + i}`, state: t.state, ...(t.undone ? { undone: true } : {}) }];
                return f;
            });
            await setup(page, { files });
            for (const lang of ['cs', 'en', 'de', 'pl']) {
                await page.evaluate(l => window.Strom.UI.setLanguage(l as never), lang);
                await openWindow(page);
                await win(page).locator('[data-mw="view-list"]').click();
                const cells = win(page).locator('.mw-li-persons');
                await expect(cells.locator('[data-tag="task"]')).toHaveCount(TAG_STATES.length);
                await expect.poll(() => cells.evaluateAll(els => els.flatMap((cell) => {
                    const tag = cell.querySelector<HTMLElement>('[data-tag="task"]');
                    if (!tag) return [];
                    const c = cell.getBoundingClientRect(), box = tag.getBoundingClientRect();
                    const words = [...tag.querySelectorAll('.mw-task-tag-w')].map(w => w.getBoundingClientRect());
                    const people = [...cell.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();
                    // One line (the virtual list's rows keep their height): only the leading words may shorten, never the state.
                    const state = tag.querySelectorAll<HTMLElement>('.mw-task-tag-w')[1];
                    const row = cell.closest('.mw-li')!.getBoundingClientRect();
                    const bad = tag.scrollWidth > tag.clientWidth + 1 || box.right > c.right + 0.5 || words.length < 2 || box.height > 24
                        || !state || state.scrollWidth > state.clientWidth + 1
                        || words.some(w => w.right > box.right - 1 || w.left < box.left || w.bottom > box.bottom)
                        || cell.scrollWidth > cell.clientWidth + 1 || !people || box.top < row.top || c.bottom > row.bottom;
                    return bad ? [`${tag.textContent} | ${people} (${Math.round(c.width)}: tag ${Math.round(box.width)}×${Math.round(box.height)}, cell over ${cell.scrollWidth - cell.clientWidth})`] : [];
                })), { message: `${lang} ${width}` }).toEqual([]);
                await win(page).locator('[data-mw="view-grid"]').click();
                await page.evaluate(() => (window.Strom.UI as unknown as { closeMaterials(): void }).closeMaterials());
            }
            await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
        });
    }
});
