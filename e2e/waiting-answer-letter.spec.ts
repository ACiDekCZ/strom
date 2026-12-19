import { test, expect, Page, Locator } from '@playwright/test';
import { card } from './helpers.js';

/**
 * An answer to a letter, a family's question, another item written in the
 * Research overview (spec 185): the form rolled out in the item's detail with
 * the research's question, the heading by the kind and the sentence by the
 * state; files go before the text (each says the text follows), the answer
 * goes first in the queue, the toast's "Queue ›" lights the task's row; an
 * answer given meanwhile is quoted with "Replace with this one". A research
 * without `waiting.answer.edit` (D1): no `first`, "It cannot be changed
 * afterwards." Invented data only (Fíškovi, Smrkov).
 */

const UUID = '7c2e3f40-5b6c-4d7e-8f90-1a2b3c4d5e6f';
const BRIDGE = 'http://127.0.0.1:5996/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };
const LINKS = ['send', 'excerpt', 'app', 'open', 'chat', 'task', 'review', 'research', 'live', 'work'];

const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 2 DEC 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Fíškovi',
    '0 @P0001@ INDI', '1 NAME Josef /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1871', '1 REFN P0001',
    '0 TRLR',
].join('\n');

interface Reply { status: number; body: Record<string, unknown> }
interface Bridge {
    waiting: Record<string, unknown>[];
    queue: Record<string, unknown>[];
    features: string[];
    /** More of the research's status (e.g. `busy` while the agent works). */
    status?: Record<string, unknown>;
    /** The answers the next answers get, in turn (none left: 200, the task leaves the list for the queue). */
    replies: Reply[];
    /** Every write in turn: answers, changes of an answer, files (with the header saying the text follows). */
    writes: { kind: 'answer' | 'edit' | 'file'; task: string; body?: Record<string, unknown>; follows?: string }[];
    /** The whole texts of answers the queue gives only an excerpt of (`GET tasks/<T…>/answer`, `waiting.answer.whole`). */
    wholes?: Record<string, { whole: string; at: string }>;
}

const OFFICE = { key: 'to:Matriční úřad Smrkov', name: 'Matriční úřad Smrkov', kind: 'office' };
const FAMILY = { key: 'family', name: 'Rodina', kind: 'family' };
const ASK = 'Zeptat se matriky, zda má zápis o sňatku Josefa Fíška s Annou Svobodovou ze Smrkova (kolem roku 1898).';

function newWaiting(): Record<string, unknown>[] {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    return [
        {
            id: 'T0101', what: 'Napsat matrice Smrkov o sňatek Josefa Fíška', kind: 'letter', section: 'letter', group: OFFICE, to: 'Matriční úřad Smrkov',
            on: ASK, person: 'P0001', at, order: 0, actions: ['answer', 'file', 'note', 'sent', 'chat'],
        },
        {
            id: 'T0102', what: 'Dotaz na úmrtí Marie Fíškové', kind: 'family', section: 'family', group: FAMILY, person: 'P0001', at, order: 1,
            actions: ['answer', 'file'],
        },
    ];
}

async function follow(page: Page, setup: (b: Bridge) => void, size = { width: 1440, height: 900 }): Promise<Bridge> {
    await page.setViewportSize(size);
    await page.addInitScript((links) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
    }, LINKS);
    const bridge: Bridge = {
        waiting: newWaiting(), queue: [], features: ['waiting.groups', 'waiting.answer', 'waiting.answer.edit'], replies: [], writes: [],
    };
    setup(bridge);
    const status = () => ({
        tree: { id: UUID, name: 'Fíškovi' }, head: 'h1', persons: 1, working: [], waiting: bridge.waiting, links: LINKS,
        queue: bridge.queue, features: bridge.features, accepts: { media: { task: true } }, ...bridge.status,
    });
    const json = (s: number, body: unknown) => ({ status: s, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    // Answered: the task first in the queue, holding the answer until the agent takes it up (waiting.answer.edit, spec 185 §4).
    const taken = new Map<string, Record<string, unknown>>();
    const answered = (task: string, text: unknown) => {
        const i = bridge.waiting.findIndex(w => w.id === task);
        if (i < 0) return null;
        const [w] = bridge.waiting.splice(i, 1);
        taken.set(task, w);
        const kept = bridge.features.includes('waiting.answer.edit') && typeof text === 'string'
            ? { at: new Date().toISOString(), text, givenIn: 'app', by: 'person', undo: true } : null;
        bridge.queue.unshift({ id: task, text: w.what, state: 'next', pos: 1, person: w.person, ...(kept ? { answered: kept } : {}) });
        return kept ?? {};
    };
    // A change of the answer (its new text, a new at) or its take-back (the task waits again, out of the queue).
    const changeAnswer = (task: string, body: Record<string, unknown>) => {
        const q = bridge.queue.find(x => x.id === task);
        const a = q?.answered as Record<string, unknown> | undefined;
        if (!q || !a) return json(404, { error: 'no answer', code: 'answer.none' });
        if (body.do === 'undo') {
            bridge.queue = bridge.queue.filter(x => x !== q);
            const w = taken.get(task);
            if (w) bridge.waiting.unshift(w);
            return json(200, { task, state: 'waiting', head: '' });
        }
        q.answered = { ...a, text: body.text, at: new Date(Date.now() + 1000).toISOString() };
        return json(200, { task, state: 'open', head: '', answered: q.answered });
    };
    await page.route(`${BRIDGE}/**`, async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (req.method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-headers': '*' } });
        }
        if (path.endsWith('/status')) return route.fulfill(json(200, status()));
        if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: GED });
        if (path.endsWith('/events')) {
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
        }
        if (/\/media\/[0-9a-f]{64}$/.test(path) && req.method() === 'PUT') {
            const headers = req.headers();
            bridge.writes.push({ kind: 'file', task: headers['x-strom-task'] ?? '', ...(headers['x-strom-answer-follows'] ? { follows: headers['x-strom-answer-follows'] } : {}) });
            return route.fulfill(json(200, { id: 'M0001', state: 'waiting', follows: true }));
        }
        const whole = /\/tasks\/(T\d+)\/answer$/.exec(path);
        if (whole && req.method() === 'GET') {
            const w = bridge.features.includes('waiting.answer.whole') ? bridge.wholes?.[whole[1]] : undefined;
            return route.fulfill(w ? json(200, w) : { status: 404, headers: cors, body: '' });
        }
        const answer = /\/waiting\/(T\d+)$/.exec(path) ?? /\/tasks\/(T\d+)\/answer$/.exec(path);
        if (answer && req.method() === 'POST') {
            const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
            bridge.writes.push({ kind: path.endsWith('/answer') ? 'edit' : 'answer', task: answer[1], body });
            const next = bridge.replies.shift();
            if (next) return route.fulfill(json(next.status, next.body));
            if (path.endsWith('/answer')) {
                // A change of an answer given meanwhile ("Replace with this one") of a task no longer in the queue here: taken.
                if (!bridge.queue.some(x => x.id === answer[1])) {
                    const kept = answered(answer[1], body.text);
                    return route.fulfill(json(200, { task: answer[1], state: 'open', head: '', ...(kept && Object.keys(kept).length ? { answered: kept } : {}) }));
                }
                return route.fulfill(changeAnswer(answer[1], body));
            }
            const kept = answered(answer[1], body.text);
            if (!kept) return route.fulfill(json(404, { error: 'not waiting', code: 'waiting.none' }));
            return route.fulfill(json(200, { task: answer[1], head: '', pos: 1, ...(Object.keys(kept).length ? { answered: kept } : {}) }));
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    // The app ready before a test reaches into it (window.Strom comes after the page's load under load).
    await page.waitForFunction(() => !!window.Strom?.UI);
    return bridge;
}

async function openOverview(page: Page) {
    await page.locator('#live-panel .live-panel-expand').click();
    const ov = page.locator('#research-overview');
    await expect(ov).toBeVisible();
    await page.evaluate(() => {
        window.Strom.UI.handOverResearchLink = () => {};
    });
    return ov;
}

const itemOf = (page: Page, id: string) => page.locator(`#research-overview .research-overview__waiting-item[data-id="${id}"]`);

test.describe('Answer to a letter in the overview (spec 185)', () => {
    test('a letter: the form rolled out with the question, a file before the text, first in the queue, Queue › lights the row', async ({ page }) => {
        const bridge = await follow(page, () => {});
        await openOverview(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        const form = item.locator('.waiting-answer');
        await expect(form).toBeVisible();
        await expect(form.locator('.waiting-answer__ask')).toHaveText(ASK);
        await expect(form.locator('.waiting-answer__label')).toHaveText('Answer about the letter');
        await expect(form.locator('.waiting-answer__hint')).toHaveText('The answer is saved with the task and the task goes back to the queue as the first one. The agent takes it up in its next work.');
        // Opened, the caret in the field; the item's other actions as links under it, "Add a file" only in the form.
        await expect(form.locator('.waiting-answer__text')).toBeFocused();
        const more = item.locator('.waiting-answer__more');
        await expect(more).toContainText('Sent');
        await expect(more).toContainText('Query text');
        await expect(more).not.toContainText('Add a file');
        await expect(form.locator('.waiting-answer__file-add')).toHaveText('Add a file');

        await form.locator('.waiting-answer__text').fill('Matrika zápis má, kopie přijde poštou.');
        await form.locator('.waiting-answer__file-input').setInputFiles({ name: 'odpoved-matriky.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 smrkov') });
        await expect(form.locator('.waiting-answer__file-name')).toHaveText('odpoved-matriky.pdf');
        await form.locator('.waiting-answer__send').click();

        const toast = page.locator('.toast[data-kind="waiting-answered"]');
        await expect(toast).toContainText('Answered · task T0101 is first in the queue');
        expect(bridge.writes.map(w => w.kind)).toEqual(['file', 'answer']);
        expect(bridge.writes[0]).toEqual({ kind: 'file', task: 'T0101', follows: '1' });
        expect(bridge.writes[1].body).toMatchObject({ do: 'answer', text: 'Matrika zápis má, kopie přijde poštou.', first: true });
        await expect(item).toHaveCount(0);

        await toast.getByRole('button', { name: 'Queue ›' }).click();
        const row = page.locator('#research-overview li.live-queue-row[data-task="T0101"]');
        await expect(row).toHaveClass(/\bis-lit\b/);
        await expect(row).toBeInViewport();
        await expect(row).not.toHaveClass(/\bis-lit\b/, { timeout: 8000 });
    });

    test('a family\'s question answered meanwhile: the answer quoted, Replace with this one changes it', async ({ page }) => {
        const given = new Date(Date.now() - 3_600_000).toISOString();
        const bridge = await follow(page, b => {
            b.replies.push({ status: 409, body: { error: 'answered', code: 'waiting.answered', answer: { at: given, text: 'Teta říká, že zemřela v Smrkově.', givenIn: 'terminal' } } });
        });
        await openOverview(page);
        const item = itemOf(page, 'T0102');
        await item.locator('.research-overview__waiting-row').click();
        const form = item.locator('.waiting-answer');
        await expect(form.locator('.waiting-answer__label')).toHaveText('What the family said');
        await form.locator('.waiting-answer__text').fill('Podle tety zemřela v zimě ve Smrkově.');
        await form.locator('.waiting-answer__send').click();

        await expect(form.locator('.waiting-answer__answered-quote')).toHaveText('Teta říká, že zemřela v Smrkově.');
        await form.locator('.waiting-answer__replace').click();
        await expect(page.locator('.toast[data-kind="waiting-answered"]')).toContainText('Answered · task T0102 is first in the queue');
        expect(bridge.writes.map(w => w.kind)).toEqual(['answer', 'edit']);
        expect(bridge.writes[1]).toEqual({ kind: 'edit', task: 'T0102', body: { do: 'edit', text: 'Podle tety zemřela v zimě ve Smrkově.', expect: given } });
    });

    test('a research without waiting.answer.edit: no first, the answer cannot be changed afterwards', async ({ page }) => {
        const bridge = await follow(page, b => { b.features = ['waiting.groups', 'waiting.answer']; });
        await openOverview(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        const form = item.locator('.waiting-answer');
        await expect(form.locator('.waiting-answer__hint')).toHaveText('The answer is saved with the task and the task goes back to the queue. The agent takes it up in its next work. It cannot be changed afterwards.');
        await form.locator('.waiting-answer__text').fill('Matrika odpověděla, že zápis nemá.');
        await form.locator('.waiting-answer__send').click();
        await expect(page.locator('.toast[data-kind="waiting-answered"]')).toContainText('Answer saved, the task is back in the queue.');
        expect(bridge.writes).toHaveLength(1);
        expect(bridge.writes[0].body).toMatchObject({ do: 'answer', text: 'Matrika odpověděla, že zápis nemá.' });
        expect(bridge.writes[0].body).not.toHaveProperty('first');
    });
});

/** Research links handed over (the terminal): recorded, never launched. */
async function recordLinks(page: Page): Promise<() => Promise<string[]>> {
    await page.evaluate(() => {
        (window as unknown as { launched: string[] }).launched = [];
        window.Strom.UI.handOverResearchLink = (url: string) => { (window as unknown as { launched: string[] }).launched.push(url); };
    });
    return () => page.evaluate(() => (window as unknown as { launched: string[] }).launched);
}

/** The small panel's dialog of the letter: its question, heading and form; the answer sent first in the queue, no terminal. */
async function answerInDialog(page: Page, bridge: Bridge, text: string, launched: () => Promise<string[]>): Promise<void> {
    const dialog = page.locator('#waiting-dialog .waiting-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('data-id', 'T0101');
    await expect(dialog.locator('.waiting-answer__ask')).toHaveText(ASK);
    await expect(dialog.locator('.waiting-answer__label')).toHaveText('Answer about the letter');
    await expect(dialog.locator('.waiting-answer__hint')).toHaveText('The answer is saved with the task and the task goes back to the queue as the first one. The agent takes it up in its next work.');
    await expect(dialog.locator('.waiting-answer__file-add')).toHaveText('Add a file');
    await expect(dialog.locator('.waiting-answer__text')).toBeFocused();
    await dialog.locator('.waiting-answer__text').fill(text);
    await dialog.locator('.waiting-answer__send').click();
    await expect(page.locator('.toast[data-kind="waiting-answered"]')).toContainText('Answered · task T0101 is first in the queue');
    await expect(dialog).toHaveCount(0);
    expect(bridge.writes).toEqual([{ kind: 'answer', task: 'T0101', body: expect.objectContaining({ do: 'answer', text, first: true }) }]);
    expect(await launched()).toEqual([]);
}

/** "Answer" through the bridge: its plain label, no terminal mark, no AI badge. */
async function expectPlainAnswer(button: Locator): Promise<void> {
    await expect(button).toHaveText('Answer');
    await expect(button.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
}

/** The research takes the `work` link on chosen tasks (spec 181 §3) and reports when its agent works (`status.busy`). */
const WORK = ['waiting.groups', 'waiting.answer', 'waiting.answer.edit', 'work.link', 'work.tasks', 'status.busy'];

test.describe('Process now after the answer (spec 185 §6)', () => {
    test.beforeEach(async ({ page }) => {
        // "Now" fixed away from midnight: the line under the task says the answer's time.
        await page.clock.setFixedTime(new Date('2026-12-10T13:41:00Z'));
    });

    test('the form\'s Process now (AI + the terminal) sends the answer first, then opens the start on exactly this task with its answer', async ({ page }) => {
        const bridge = await follow(page, b => { b.features = WORK; });
        await openOverview(page);
        const launched = await recordLinks(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        const form = item.locator('.waiting-answer');
        const now = form.locator('.waiting-answer__now');
        await expect(now).toContainText('Process now');
        await expect(now.locator('.research-ai-badge')).toHaveCount(1);
        await expect(now.locator('.research-open-mark')).toHaveCount(1);
        // Send, Process now, Cancel – in this order; Process now waits for a text like Send.
        await expect(form.locator('.waiting-answer__buttons > *')).toHaveText([/Send answer/, /Process now/, /Cancel/]);
        await expect(now).toHaveAttribute('aria-disabled', 'true');
        await form.locator('.waiting-answer__text').fill('Matrika zápis má, kopie přijde poštou.');
        await expect(now).not.toHaveAttribute('aria-disabled', 'true');
        await now.click();
        await expect.poll(() => bridge.writes.length).toBe(1);
        expect(bridge.writes[0]).toMatchObject({ kind: 'answer', task: 'T0101', body: { text: 'Matrika zápis má, kopie přijde poštou.', first: true } });
        const dialog = page.locator('#queue-work-modal [role="dialog"]');
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('#queue-work-title')).toHaveText('Process now · 1 task');
        await expect(dialog.locator('.queue-work__first-task')).toContainText('T0101');
        await expect(dialog.locator('.queue-work__first-with')).toHaveText(/^with the answer of \d{1,2}:\d{2}/);
        await expect(dialog.locator('#queue-work-more-btn')).toHaveCount(0);
        expect(await launched()).toEqual([]);
        await dialog.locator('#queue-work-open').click();
        await expect.poll(launched).toEqual([expect.stringMatching(new RegExp(`^strom-research://work\\?tree=${UUID}&do=tasks&task=T0101$`))]);
    });

    test('a plain Send: the toast\'s second action is Process now, it opens the same start', async ({ page }) => {
        await follow(page, b => { b.features = WORK; });
        await openOverview(page);
        await recordLinks(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        await item.locator('.waiting-answer__text').fill('Matrika zápis má.');
        await item.locator('.waiting-answer__send').click();
        const toast = page.locator('.toast[data-kind="waiting-answered"]');
        await expect(toast).toContainText('Answered · task T0101 is first in the queue');
        const acts = toast.locator('.toast-action');
        await expect(acts).toHaveCount(2);
        await expect(acts.nth(1)).toContainText('Process now');
        await expect(acts.nth(1).locator('.research-ai-badge')).toHaveCount(1);
        await acts.nth(1).click();
        const dialog = page.locator('#queue-work-modal [role="dialog"]');
        await expect(dialog.locator('#queue-work-title')).toHaveText('Process now · 1 task');
    });

    test('the agent at work and no other run can start: Do next (no mark) sends the answer first, no start, no Process now in the toast', async ({ page }) => {
        const bridge = await follow(page, b => { b.features = WORK; b.status = { busy: { sessions: 1, runs: 0 } }; });
        await openOverview(page);
        const launched = await recordLinks(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        const now = item.locator('.waiting-answer__now');
        await expect(now).toHaveText('Do next');
        await expect(now.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await item.locator('.waiting-answer__text').fill('Matrika zápis má.');
        await now.click();
        const toast = page.locator('.toast[data-kind="waiting-answered"]');
        await expect(toast).toContainText('Answered · task T0101 is first in the queue');
        await expect(toast.locator('.toast-action')).toHaveCount(1);
        expect(bridge.writes[0]).toMatchObject({ kind: 'answer', task: 'T0101', body: { first: true } });
        await expect(page.locator('#queue-work-modal')).toHaveCount(0);
        expect(await launched()).toEqual([]);
    });

    test('without work.tasks: no second button', async ({ page }) => {
        await follow(page, () => {});
        await openOverview(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        await expect(item.locator('.waiting-answer')).toBeVisible();
        await expect(item.locator('.waiting-answer__now')).toBeHidden();
    });
});

test.describe('Answer to a letter from the other places (spec 185 §1)', () => {
    const oneLetter = (b: Bridge) => { b.waiting = b.waiting.filter(w => w.id === 'T0101'); };

    test('the small panel: Answer without a mark opens its dialog with the question and the form', async ({ page }) => {
        const bridge = await follow(page, () => {});
        const launched = await recordLinks(page);
        const row = page.locator('#live-panel .live-waiting-row[data-waiting-id="T0101"]');
        const answer = row.locator('.live-waiting-answer.is-bridge[data-action="answer"]');
        await expectPlainAnswer(answer);
        await answer.click();
        await answerInDialog(page, bridge, 'Matrika zápis má, kopie přijde poštou.', launched);
    });

    test('a research without waiting.answer (§8): the panel\'s Answer opens the terminal (its mark), the person\'s page has none', async ({ page }) => {
        await follow(page, b => { b.features = ['waiting.groups']; });
        const launched = await recordLinks(page);
        const answer = page.locator('#live-panel .live-waiting-row[data-waiting-id="T0101"] .live-waiting-answer');
        await expect(answer.locator('.research-open-mark')).toHaveCount(1);
        await expect(answer).not.toHaveClass(/\bis-bridge\b/);
        await page.evaluate(() => window.Strom.UI.showPersonPage(window.Strom.DataManager.getAllPersons().find(p => p.refn === 'P0001')!.id));
        const pp = page.locator('#person-page-modal');
        await pp.locator('#pp-sec-research .pp-fold-h').first().click();
        await expect(pp.getByText('Napsat matrice Smrkov o sňatek Josefa Fíška')).toBeVisible();
        await expect(pp.locator('[data-pp-action="research:answer"]')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closePersonPage());
        await answer.click();
        await expect(page.locator('#waiting-dialog')).toHaveCount(0);
        expect((await launched()).map(u => u.split('?')[0])).toEqual(['strom-research://task']);
    });

    test('the card\'s !: one letter of the person opens its answer in the app, not the terminal', async ({ page }) => {
        const bridge = await follow(page, oneLetter);
        const launched = await recordLinks(page);
        await card(page, 'Josef').locator('.card-signal').click();
        await answerInDialog(page, bridge, 'Matrika odpověděla dopisem.', launched);
    });

    test('the person\'s page: Answer after the task\'s text opens the form, the page steps aside', async ({ page }) => {
        const bridge = await follow(page, () => {});
        const launched = await recordLinks(page);
        await expect(card(page, 'Josef')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.showPersonPage(window.Strom.DataManager.getAllPersons().find(p => p.refn === 'P0001')!.id));
        const pp = page.locator('#person-page-modal');
        await expect(pp).toBeVisible();
        await pp.locator('#pp-sec-research .pp-fold-h').first().click();
        const answer = pp.locator('[data-pp-action="research:answer"][data-pp-arg="T0101"]');
        await expectPlainAnswer(answer);
        // The family's question is answered in the app too: its own Answer.
        await expect(pp.locator('[data-pp-action="research:answer"]')).toHaveCount(2);
        await answer.click();
        await expect(pp).toBeHidden();
        await answerInDialog(page, bridge, 'Zápis je v matrice Smrkov, svazek 3.', launched);
    });

    test('the Table\'s bubble: Answer of a waiting task without a mark opens the form', async ({ page }) => {
        const bridge = await follow(page, oneLetter);
        const launched = await recordLinks(page);
        await expect(card(page, 'Josef')).toBeVisible();
        // The small panel (not this place's subject) out of the way of the Columns panel.
        await page.addStyleTag({ content: '#live-panel { display: none !important; }' });
        await page.locator('#view-mode-table').click();
        await page.locator('#table-container .tv-cols-btn').click();
        const panel = page.getByRole('dialog', { name: 'Columns' });
        const group = panel.locator('.tv-cp-group[data-group="research"]');
        await group.locator('.tv-cp-gtoggle').click();
        await group.getByRole('button', { name: 'All columns: Research' }).click();
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        const index = await page.locator('#table-container .tv-headrow [data-col="rWait"]').getAttribute('aria-colindex');
        const cell = page.locator(`#table-container .tv-body .tv-row [aria-colindex="${index}"].has-res`).first();
        await cell.click();
        const bubble = page.locator('.tv-bubble--research');
        await expect(bubble).toBeVisible();
        const answer = bubble.locator('.tv-rbub-slot .live-waiting-answer.is-bridge');
        await expectPlainAnswer(answer);
        await answer.click();
        await answerInDialog(page, bridge, 'Odpověď přišla e-mailem.', launched);
    });
});

/** Elements in `root` wider than their box (what scrolls sideways on purpose excluded). */
const spillOf = (page: Page, root: string) => page.locator(root).evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
    .filter(n => n.scrollWidth > n.clientWidth + 1 && !['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(n).overflowX) && n.clientWidth > 0)
    .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));

test.describe('German: the letter\'s answer fits', () => {
    test.use({ locale: 'de-DE' });
    for (const width of [1440]) {
        test(`at ${width}px the rolled-out form and its links stay inside the item`, async ({ page }) => {
            await follow(page, () => {}, { width, height: 900 });
            await openOverview(page);
            const item = itemOf(page, 'T0101');
            await item.locator('.research-overview__waiting-row').click();
            await expect(item.locator('.waiting-answer__ask')).toHaveText(ASK);
            await expect(item.locator('.waiting-answer__more')).toBeVisible();
            expect(await spillOf(page, '#research-overview .research-overview__waiting-item[data-id="T0101"]')).toEqual([]);
            const host = (await item.boundingBox())!;
            for (const part of ['.waiting-answer', '.waiting-answer__more']) {
                const box = (await item.locator(part).boundingBox())!;
                expect(box.x + box.width).toBeLessThanOrEqual(host.x + host.width + 1);
            }
        });
    }

    for (const size of [{ width: 1024, height: 768, name: 'a tablet' }, { width: 844, height: 390, name: 'a phone held sideways' }]) {
        test(`${size.name}: the item's Answer opens the sheet from below, its buttons under each other the full width, 44 px (spec 185 §7)`, async ({ page }) => {
            await page.clock.setFixedTime(new Date('2026-12-10T13:41:00Z'));
            const bridge = await follow(page, b => { b.features = WORK; }, size);
            await expect(page.locator('#live-panel')).toBeVisible();
            await page.evaluate(() => window.Strom.UI.openResearchOverview());
            const ov = page.locator('#research-overview');
            await expect(ov).toBeVisible();
            for (const head of await ov.locator('.research-overview__waiting-group[aria-expanded="false"]').all()) await head.click();
            const item = itemOf(page, 'T0101');
            await item.locator('.research-overview__waiting-row').click();
            await expect(item.locator('.waiting-answer')).toHaveCount(0);
            const answer = item.locator('.waiting-answer__more .waiting-action').first();
            await expect(answer).toHaveText('Antworten');
            await answer.click();
            const list = page.locator('.bottom-sheet.waiting-answer-list');
            await expect(list).toBeVisible();
            await expect(list.locator('.bottom-sheet-handle')).toBeVisible();
            await expect(list.locator('.waiting-answer-list__title')).toHaveText('Antwort');
            await expect(list.locator('.waiting-answer__ask')).toHaveText(ASK);
            await expect(list.locator('.waiting-answer__file-add')).toBeVisible();
            await expect(list.locator('.waiting-answer__text')).toBeFocused();
            expect(await list.locator('.waiting-answer__text').evaluate((n) => getComputedStyle(n).fontSize)).toBe('16px');
            const buttons = list.locator('.waiting-answer__buttons > .waiting-action:visible');
            await expect(buttons).toHaveText([/Antwort senden/, /Jetzt bearbeiten/, /Abbrechen/]);
            const row = (await list.locator('.waiting-answer__buttons').boundingBox())!;
            for (const b of await buttons.all()) {
                const box = (await b.boundingBox())!;
                expect(box.height).toBeGreaterThanOrEqual(44);
                expect(Math.abs(box.width - row.width)).toBeLessThanOrEqual(1);
            }
            expect(await spillOf(page, '.waiting-answer-list')).toEqual([]);
            const sheet = (await list.boundingBox())!;
            expect(sheet.x + sheet.width).toBeLessThanOrEqual(size.width);
            expect(sheet.y + sheet.height).toBeLessThanOrEqual(size.height + 1);
            await list.locator('.waiting-answer__text').fill('Matrika zápis má.');
            await list.locator('.waiting-answer__send').click();
            await expect(list).toHaveCount(0);
            expect(bridge.writes[0]).toMatchObject({ kind: 'answer', task: 'T0101', body: { text: 'Matrika zápis má.', first: true } });
        });
    }

    test('a phone: the item\'s Answer opens the sheet, the question clamped to three lines', async ({ page }) => {
        await follow(page, () => {}, { width: 390, height: 844 });
        await page.locator('#live-panel .live-panel-toggle').click();
        const ov = page.locator('#research-overview');
        await expect(ov).toHaveClass(/research-overview--sheet/);
        for (const head of await ov.locator('.research-overview__waiting-group[aria-expanded="false"]').all()) await head.click();
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        const more = item.locator('.waiting-answer__more');
        await expect(more.locator('.waiting-action').first()).toHaveClass(/waiting-action--primary/);
        await expect(item.locator('.waiting-answer')).toHaveCount(0);
        expect(await spillOf(page, '#research-overview .research-overview__waiting-item[data-id="T0101"]')).toEqual([]);
        await more.locator('.waiting-action').first().click();
        const sheet = page.locator('.waiting-answer-sheet');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.waiting-answer__ask')).toHaveClass(/\bis-clamped\b/);
        expect(await spillOf(page, '.waiting-answer-sheet')).toEqual([]);
    });
});

test.describe('Answered tasks in the Queue: Edit answer, Take back (spec 185 §4, §5)', () => {
    const queueRow = (page: Page, id: string) => page.locator(`#research-overview li.live-queue-row[data-task="${id}"]`);
    const KEPT = 'Úřad zápis nenašel, matriky do roku 1910 předal okresnímu archivu ve Smrkově.';
    const keptTask = (undo: boolean) => ({
        id: 'T0105', text: 'Dopis na MěÚ Smrkov o křtu Anny Svobodové', state: 'next', pos: 1, person: 'P0001',
        answered: { at: new Date(Date.now() - 1_800_000).toISOString(), text: KEPT, givenIn: 'app', device: { id: 'dev-1', name: 'Telefon' }, by: 'person', undo },
    });
    const toastSaying = (page: Page, text: string) => page.locator('.toast[data-kind="queue-answer"]', { hasText: text });

    test('answered in the overview: Answered in the Queue with the answer under it, edited, taken back', async ({ page }) => {
        const bridge = await follow(page, () => {});
        await openOverview(page);
        const item = itemOf(page, 'T0101');
        await item.locator('.research-overview__waiting-row').click();
        await item.locator('.waiting-answer__text').fill('Matrika zápis má, kopie přijde poštou.');
        await item.locator('.waiting-answer__send').click();
        await page.locator('.toast[data-kind="waiting-answered"]').getByRole('button', { name: 'Queue ›' }).click();
        const row = queueRow(page, 'T0101');
        await expect(row.locator('.live-queue-kind[data-kind="answered"]')).toHaveText('Answered');
        await expect(row.locator('.research-queue__tag-next')).toHaveCount(0);
        await expect(row.locator('.live-queue-answered')).toContainText(/^Answered \S.* in the app · the agent takes it up/);
        await expect(row.locator('.live-queue-answer-text')).toHaveText('Matrika zápis má, kopie přijde poštou.');

        // Edit answer: the whole text in the field (no "only its beginning"), Save writes it with the answer's at as expected.
        await row.getByRole('button', { name: 'Edit answer' }).click();
        const edit = row.locator('.waiting-answer');
        await expect(edit.locator('.waiting-answer__text')).toHaveValue('Matrika zápis má, kopie přijde poštou.');
        await expect(edit.locator('.waiting-answer__hint')).toHaveText('The fix replaces the answer. The task keeps its place in the queue.');
        await expect(edit.locator('.waiting-answer__cut')).toHaveCount(0);
        const at = (bridge.queue[0].answered as { at: string }).at;
        // Opened, the caret in the field.
        await expect(edit.locator('.waiting-answer__text')).toBeFocused();
        await edit.locator('.waiting-answer__text').fill('Matrika zápis má, kopie přijde do týdne.');
        await edit.getByRole('button', { name: 'Save' }).click();
        await expect(toastSaying(page, 'Answer changed')).toBeVisible();
        expect(bridge.writes.at(-1)).toEqual({ kind: 'edit', task: 'T0101', body: { do: 'edit', text: 'Matrika zápis má, kopie přijde do týdne.', expect: at } });
        await expect(edit).toHaveCount(0);
        await expect(row.locator('.live-queue-answer-text')).toHaveText('Matrika zápis má, kopie přijde do týdne.');

        // Take back: its confirmation under the row ("Keep" leaves it), then the task waits again.
        await row.getByRole('button', { name: 'Take back' }).click();
        const undo = row.locator('.live-queue-undo');
        await expect(undo).toContainText('The answer is removed and the task waits again.');
        await undo.getByRole('button', { name: 'Keep' }).click();
        await expect(undo).toHaveCount(0);
        const at2 = (bridge.queue[0].answered as { at: string }).at;
        await row.getByRole('button', { name: 'Take back' }).click();
        await row.locator('.live-queue-undo').getByRole('button', { name: 'Take back' }).click();
        await expect(toastSaying(page, 'Answer taken back · the task waits again')).toBeVisible();
        expect(bridge.writes.at(-1)).toEqual({ kind: 'edit', task: 'T0101', body: { do: 'undo', expect: at2 } });
        await expect(row).toHaveCount(0);
        await expect(itemOf(page, 'T0101')).toBeVisible();
    });

    test('an answer the agent took up meanwhile: no tag, its sentence, the answer stays; no Take back where the research says undo: false', async ({ page }) => {
        const bridge = await follow(page, b => {
            b.queue = [keptTask(false)];
            b.replies.push({ status: 409, body: { error: 'taken', code: 'answer.taken', id: 'T0105', session: 'S0042' } });
        });
        await openOverview(page);
        await page.evaluate(() => window.Strom.UI.openQueueAt('T0105'));
        const row = queueRow(page, 'T0105');
        await expect(row.locator('.live-queue-answered')).toContainText(/^Answered \S.* on the device Telefon · the agent takes it up/);
        await expect(row.getByRole('button', { name: 'Take back' })).toHaveCount(0);
        // Its ⋯: Edit answer first, no Do next (first already), no Take back.
        await row.locator('.live-queue-more').click();
        const menu = page.locator('#live-task-menu');
        await expect(menu.locator('[data-action="answer-edit"]')).toHaveText('Edit answer');
        await expect(menu.locator('[data-action="answer-undo"]')).toHaveCount(0);
        await expect(menu.locator('[data-order="next"]')).toHaveCount(0);
        await menu.locator('[data-action="answer-edit"]').click();
        const edit = row.locator('.waiting-answer');
        await expect(edit.locator('.waiting-answer__text')).toHaveValue(KEPT);
        await expect(edit.locator('.waiting-answer__text')).toBeFocused();
        await edit.locator('.waiting-answer__text').fill(`${KEPT} Poplatek se neplatí.`);
        await edit.getByRole('button', { name: 'Save' }).click();
        await expect(row.locator('.live-queue-answered')).toHaveText('The agent is already working on the answer; it cannot be changed or taken back now.');
        await expect(row.locator('.live-queue-kind[data-kind="answered"]')).toHaveCount(0);
        await expect(row.locator('.live-queue-answer-text')).toHaveText(KEPT);
        await expect(row.getByRole('button', { name: 'Edit answer' })).toHaveCount(0);
        expect(bridge.writes).toHaveLength(1);
    });

    test('the person\'s page: the answered task with its answer, Edit answer opens its dialog', async ({ page }) => {
        const bridge = await follow(page, b => { b.queue = [keptTask(true)]; });
        await expect(card(page, 'Josef')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.showPersonPage(window.Strom.DataManager.getAllPersons().find(p => p.refn === 'P0001')!.id));
        const pp = page.locator('#person-page-modal');
        await pp.locator('#pp-sec-research .pp-fold-h').first().click();
        await expect(pp.getByText('Answered · the agent takes it up: Dopis na MěÚ Smrkov o křtu Anny Svobodové')).toBeVisible();
        await expect(pp.locator('.pp-answer')).toHaveText(KEPT);
        await expect(pp.locator('[data-pp-action="research:answer-undo"][data-pp-arg="T0105"]')).toHaveText('Take back');
        await pp.locator('[data-pp-action="research:answer-edit"][data-pp-arg="T0105"]').click();
        await expect(pp).toBeHidden();
        const dialog = page.locator('#queue-answer-dialog');
        await expect(dialog.locator('.waiting-answer__text')).toBeFocused();
        await expect(dialog.locator('.waiting-answer__text')).toHaveValue(KEPT);
        await dialog.locator('.waiting-answer__text').fill('Úřad zápis nenašel.');
        await dialog.getByRole('button', { name: 'Save' }).click();
        await expect(dialog).toHaveCount(0);
        expect(bridge.writes.at(-1)).toMatchObject({ kind: 'edit', task: 'T0105', body: { do: 'edit', text: 'Úřad zápis nenašel.' } });
    });

    test('the Table: an answered task alone is the empty circle; its bubble takes the answer back', async ({ page }) => {
        const bridge = await follow(page, b => { b.waiting = []; b.queue = [keptTask(true)]; });
        await expect(card(page, 'Josef')).toBeVisible();
        await page.addStyleTag({ content: '#live-panel { display: none !important; }' });
        await page.locator('#view-mode-table').click();
        await page.locator('#table-container .tv-cols-btn').click();
        const panel = page.getByRole('dialog', { name: 'Columns' });
        const group = panel.locator('.tv-cp-group[data-group="research"]');
        await group.locator('.tv-cp-gtoggle').click();
        await group.getByRole('button', { name: 'All columns: Research' }).click();
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        const index = await page.locator('#table-container .tv-headrow [data-col="rWait"]').getAttribute('aria-colindex');
        const cell = page.locator(`#table-container .tv-body .tv-row [aria-colindex="${index}"].has-res`).first();
        await expect(cell.locator('.tv-rmark--ext')).toHaveCount(1);
        await cell.click();
        const bubble = page.locator('.tv-bubble--research');
        await expect(bubble).toContainText('Answered · the agent takes it up');
        await expect(bubble).toContainText(KEPT);
        await bubble.getByRole('button', { name: 'Take back' }).click();
        const dialog = page.locator('#queue-answer-dialog');
        await expect(dialog).toContainText('The answer is removed and the task waits again.');
        await dialog.locator('.live-queue-undo__go').click();
        await expect(dialog).toHaveCount(0);
        expect(bridge.writes.at(-1)).toMatchObject({ kind: 'edit', task: 'T0105', body: { do: 'undo' } });
    });

    const LONG = `${'Úřad zápis nenašel. '.repeat(9)}Matriky do roku 1910 předal okresnímu archivu.`;
    const WHOLE_AT = new Date(Date.now() - 1_700_000).toISOString();
    const cutTask = () => ({ ...keptTask(true), answered: { ...keptTask(true).answered, text: `${LONG.slice(0, 199)}…`, cut: true } });

    test('an excerpt: Edit answer reads the whole answer into the field, Save sends it whole with what was added; the small panel has the tag and the line, its ⋯ a dialog', async ({ page }) => {
        const bridge = await follow(page, b => {
            // Nothing waiting: the small panel shows its queue.
            b.waiting = [];
            b.queue = [cutTask()];
            b.features = [...b.features, 'waiting.answer.whole'];
            b.wholes = { T0105: { whole: LONG, at: WHOLE_AT } };
        });
        const panelRow = page.locator('#live-panel li.live-queue-row[data-task="T0105"]');
        await expect(panelRow.locator('.live-queue-kind[data-kind="answered"]')).toHaveText('Answered');
        await expect(panelRow.locator('.live-queue-answered')).toContainText('the agent takes it up');
        await expect(panelRow.locator('.live-queue-answer-text')).toHaveCount(0);
        await panelRow.locator('.live-queue-more').click();
        await page.locator('#live-task-menu [data-action="answer-edit"]').click();
        const dialog = page.locator('#queue-answer-dialog');
        await expect(dialog.getByRole('heading', { name: 'Edit answer' })).toBeVisible();
        await expect(dialog.locator('.waiting-answer__text')).toHaveValue(LONG);
        await expect(dialog.locator('.waiting-answer__cut')).toHaveCount(0);
        await expect(dialog.locator('.waiting-answer__text')).toBeFocused();
        await dialog.locator('.waiting-answer__text').press('End');
        await dialog.locator('.waiting-answer__text').pressSequentially(' Archiv odpoví do měsíce.');
        await dialog.getByRole('button', { name: 'Save' }).click();
        await expect(dialog).toHaveCount(0);
        expect(bridge.writes.at(-1)?.body).toEqual({ do: 'edit', text: `${LONG} Archiv odpoví do měsíce.`, expect: WHOLE_AT });
    });

    test('an excerpt of a research without the whole answer: the field read only, Save locked with why, nothing sent', async ({ page }) => {
        const bridge = await follow(page, b => {
            b.queue = [cutTask()];
        });
        await openOverview(page);
        await page.evaluate(() => window.Strom.UI.openQueueAt('T0105'));
        const row = queueRow(page, 'T0105');
        await row.getByRole('button', { name: 'Edit answer' }).click();
        const text = row.locator('.waiting-answer__text');
        await expect(text).toHaveValue(LONG.slice(0, 199));
        await expect(text).toHaveJSProperty('readOnly', true);
        await expect(row.locator('.waiting-answer__cut')).toHaveText('The whole answer is not available here. Saving would cut it short, so it cannot be saved.');
        const save = row.getByRole('button', { name: 'Save' });
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        // Pressed anyway (and Ctrl/Cmd+Enter in the field): nothing goes.
        await save.dispatchEvent('click');
        await text.press('ControlOrMeta+Enter');
        await expect(row.locator('.waiting-answer')).toBeVisible();
        expect(bridge.writes.filter(w => w.kind === 'edit')).toEqual([]);
    });
});

test.describe('German: an answered task fits', () => {
    test.use({ locale: 'de-DE' });
    const LONG = 'Matriční úřad Smrkov nad Lipovou: zápis o křtu Anny Svobodové nenašel, matriky předal okresnímu archivu.';
    const task = () => ({
        id: 'T0105', text: 'Dopis na Matriční úřad Smrkov nad Lipovou o křtu Anny Svobodové', state: 'next', pos: 1, person: 'P0001',
        answered: { at: new Date(Date.now() - 1_800_000).toISOString(), text: LONG, givenIn: 'app', device: { id: 'dev-1', name: 'Tablet Fíškových v kuchyni 2' }, by: 'person', undo: true },
    });
    for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
        for (const theme of ['light', 'dark'] as const) {
            test(`at ${width}px (${theme}) the row, its edit form and its take-back stay inside the Queue`, async ({ page }) => {
                await page.emulateMedia({ colorScheme: theme });
                await follow(page, b => { b.queue = [task()]; }, { width, height });
                if (width > 640) await openOverview(page);
                else {
                    await page.locator('#live-panel .live-panel-toggle').click();
                    await expect(page.locator('#research-overview')).toHaveClass(/research-overview--sheet/);
                }
                await page.evaluate(() => window.Strom.UI.openQueueAt('T0105'));
                const row = page.locator('#research-overview li.live-queue-row[data-task="T0105"]');
                await expect(row.locator('.live-queue-kind[data-kind="answered"]')).toHaveText('Beantwortet');
                await expect(row.locator('.live-queue-answered')).toContainText('der Agent bearbeitet sie');
                const sel = '#research-overview li.live-queue-row[data-task="T0105"]';
                expect(await spillOf(page, sel)).toEqual([]);
                const snap = process.env.SNIMKY_185B;
                if (snap) await row.screenshot({ path: `${snap}/zeile-${width}-${theme}.png` });
                await row.getByRole('button', { name: 'Antwort ändern' }).click();
                await expect(row.locator('.waiting-answer__text')).toBeFocused();
                expect(await spillOf(page, sel)).toEqual([]);
                if (snap) await row.screenshot({ path: `${snap}/aendern-${width}-${theme}.png` });
                await row.getByRole('button', { name: 'Abbrechen' }).click();
                await row.getByRole('button', { name: 'Zurücknehmen' }).click();
                await expect(row.locator('.live-queue-undo')).toBeVisible();
                expect(await spillOf(page, sel)).toEqual([]);
                if (snap) await row.screenshot({ path: `${snap}/zuruecknehmen-${width}-${theme}.png` });
            });
        }
    }
});

/** Boxes of the visible parts under `root` that overlap one another (siblings only, as drawn): their classes. */
const overlapsIn = (page: Page, root: string, parts: string) => page.locator(root).evaluate((o, sel) => {
    const out: string[] = [];
    const groups = new Map<Element, DOMRect[]>();
    for (const n of o.querySelectorAll<HTMLElement>(sel)) {
        const r = n.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || getComputedStyle(n).visibility === 'hidden') continue;
        const list = groups.get(n.parentElement!) ?? [];
        for (const q of list) {
            if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) out.push(n.className);
        }
        list.push(r);
        groups.set(n.parentElement!, list);
    }
    return out;
}, parts);

/**
 * The UI check of spec 185 (the role's rule): the answer's form in German at 1440, 1024 and 390, light and dark,
 * with a long name (an office of 32 characters, a long task): the overview's form rolled out (1440), the sheet from
 * below (1024), a phone's full-screen sheet (390), the small panel's dialog (1440) and the start of Process now with
 * its answer's line. Nothing wider than its box, nothing over another. Screenshots when SNIMKY_185 names a folder.
 * The Queue's Answered and Edit answer were checked by 185B ("German: an answered task fits").
 */
test.describe('UI check (spec 185): the answer and Process now in German', () => {
    test.use({ locale: 'de-DE' });
    const LONG_OFFICE = { key: 'to:Matriční úřad Smrkov nad Lipovou', name: 'Matriční úřad Smrkov nad Lipovou', kind: 'office' };
    const long = (b: Bridge) => {
        b.features = WORK;
        b.waiting[0] = { ...b.waiting[0], group: LONG_OFFICE, to: LONG_OFFICE.name,
            what: 'Napsat Matričnímu úřadu Smrkov nad Lipovou o sňatek Josefa Fíška s Annou Svobodovou' };
    };
    const FORM_PARTS = '.waiting-answer > *, .waiting-answer__buttons > *, .waiting-answer__foot > *';
    const snap = process.env.SNIMKY_185;
    for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
        for (const theme of ['light', 'dark'] as const) {
            test(`at ${width}px (${theme}): the answer's form fits, Process now with it`, async ({ page }) => {
                await page.clock.setFixedTime(new Date('2026-12-10T13:41:00Z'));
                await page.emulateMedia({ colorScheme: theme });
                await follow(page, long, { width, height });
                if (width > 640) await openOverview(page);
                else {
                    await page.locator('#live-panel .live-panel-toggle').click();
                    await expect(page.locator('#research-overview')).toHaveClass(/research-overview--sheet/);
                }
                const ov = page.locator('#research-overview');
                for (const head of await ov.locator('.research-overview__waiting-group[aria-expanded="false"]').all()) await head.click();
                const item = itemOf(page, 'T0101');
                await item.locator('.research-overview__waiting-row').click();
                let root: string;
                if (width > 1024) {
                    root = '#research-overview .research-overview__waiting-item[data-id="T0101"]';
                    await expect(item.locator('.waiting-answer__now')).toContainText('Jetzt bearbeiten');
                } else {
                    await item.locator('.waiting-answer__more .waiting-action').first().click();
                    root = width > 640 ? '.waiting-answer-list' : '.waiting-answer-sheet';
                    await expect(page.locator(root)).toBeVisible();
                }
                const form = page.locator(root);
                await form.locator('.waiting-answer__text').fill('Matrika zápis má, kopie přijde poštou do konce měsíce.');
                await expect(form.locator('.waiting-answer__now')).toContainText('Jetzt bearbeiten');
                expect(await spillOf(page, root)).toEqual([]);
                expect(await overlapsIn(page, root, FORM_PARTS)).toEqual([]);
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
                if (snap) await page.screenshot({ path: `${snap}/185-formular-${width}-${theme}.png` });
                // Process now: the start of this task, its answer's line under it.
                await form.locator('.waiting-answer__now').click();
                const dialog = page.locator('#queue-work-modal [role="dialog"]');
                await expect(dialog).toBeVisible();
                await expect(dialog.locator('.queue-work__first-with')).toHaveText(/^mit der Antwort von /);
                expect(await spillOf(page, '#queue-work-modal [role="dialog"]')).toEqual([]);
                if (snap) await page.screenshot({ path: `${snap}/185-zpracovat-hned-${width}-${theme}.png` });
            });
        }
    }

    for (const theme of ['light', 'dark'] as const) {
        test(`the small panel's dialog at 1440 (${theme}) fits with Process now`, async ({ page }) => {
            await page.emulateMedia({ colorScheme: theme });
            await follow(page, long, { width: 1440, height: 900 });
            await page.locator('#live-panel .live-waiting-row[data-waiting-id="T0101"] .live-waiting-answer[data-action="answer"]').click();
            const root = '#waiting-dialog .waiting-dialog';
            const dialog = page.locator(root);
            await expect(dialog).toBeVisible();
            await dialog.locator('.waiting-answer__text').fill('Matrika zápis má.');
            await expect(dialog.locator('.waiting-answer__now')).toContainText('Jetzt bearbeiten');
            expect(await spillOf(page, root)).toEqual([]);
            expect(await overlapsIn(page, root, FORM_PARTS)).toEqual([]);
            if (snap) await page.screenshot({ path: `${snap}/185-dialog-1440-${theme}.png` });
        });
    }
});
