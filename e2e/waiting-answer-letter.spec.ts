import { test, expect, Page } from '@playwright/test';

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
const LINKS = ['send', 'excerpt', 'app', 'open', 'chat', 'task', 'review', 'research', 'live'];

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
    /** The answers the next answers get, in turn (none left: 200, the task leaves the list for the queue). */
    replies: Reply[];
    /** Every write in turn: answers, changes of an answer, files (with the header saying the text follows). */
    writes: { kind: 'answer' | 'edit' | 'file'; task: string; body?: Record<string, unknown>; follows?: string }[];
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
        queue: bridge.queue, features: bridge.features, accepts: { media: { task: true } },
    });
    const json = (s: number, body: unknown) => ({ status: s, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const answered = (task: string) => {
        const i = bridge.waiting.findIndex(w => w.id === task);
        if (i < 0) return false;
        const [w] = bridge.waiting.splice(i, 1);
        bridge.queue.unshift({ id: task, text: w.what, state: 'next' });
        return true;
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
        const answer = /\/waiting\/(T\d+)$/.exec(path) ?? /\/tasks\/(T\d+)\/answer$/.exec(path);
        if (answer && req.method() === 'POST') {
            const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
            bridge.writes.push({ kind: path.endsWith('/answer') ? 'edit' : 'answer', task: answer[1], body });
            const next = bridge.replies.shift();
            if (next) return route.fulfill(json(next.status, next.body));
            if (!answered(answer[1]) && !path.endsWith('/answer')) return route.fulfill(json(404, { error: 'not waiting', code: 'waiting.none' }));
            return route.fulfill(json(200, { task: answer[1], head: '', pos: 1 }));
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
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

/** Elements in `root` wider than their box (what scrolls sideways on purpose excluded). */
const spillOf = (page: Page, root: string) => page.locator(root).evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
    .filter(n => n.scrollWidth > n.clientWidth + 1 && !['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(n).overflowX) && n.clientWidth > 0)
    .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));

test.describe('German: the letter\'s answer fits', () => {
    test.use({ locale: 'de-DE' });
    for (const width of [1440, 1024]) {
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
