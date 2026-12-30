import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { scene, gw, writes, startScene, stopScene, paired, openKnows, knows, hypoCard, noSideways } from './device-decide.js';
import type { TunnelReply } from './device-gateway.js';

/**
 * What a paired device decides and starts since its gateway takes it (spec 157 K3.2, K3.8, K3.9): a story approved
 * with its text whole first and the very text shown (a text changed meanwhile is read again), a hypothesis opened
 * again, a support, an objection and a variant added under a key of the ask, and the person menu's review and new
 * direction opened on the computer once asked. Each only by the name the gateway announces; without it nothing is
 * offered, and what stays the computer's (the seal, an archive's signature and permission, pairing, a research taken
 * over) is refused whatever is announced. Invented data only. `STROM_SHOTS_DIR` set: screenshots go there.
 */

const REV1 = '0123456789abcdef';
const REV2 = 'fedcba9876543210';
const DRAFT = 'Hřibík se narodil v Mlýnkách jako třetí dítě mlynáře Bonifáce.';
const CHANGED = 'Hřibík se narodil v Mlýnkách jako čtvrté dítě mlynáře Bonifáce.';
/** The gateway's writes of this package, by path; the story is answered from here. */
let story: { rev: string; text: string; gone?: boolean };
let asks: (string | undefined)[];
let decided: boolean;

test.beforeEach(async () => {
    await startScene();
    story = { rev: REV1, text: DRAFT };
    asks = [];
    decided = false;
    const inner = gw.onTunnel;
    gw.onTunnel = async (req, device): Promise<TunnelReply | undefined> => {
        const body = (typeof req.b === 'string' ? JSON.parse(req.b) : req.b ?? {}) as Record<string, unknown>;
        if (req.p.startsWith('device/story/')) {
            scene.writes.push(req);
            if (story.gone) return { s: 409, body: { code: 'story.final', text: 'Already approved.' } };
            const ask = { ask: { who: 'Hřibík Pýchavka', do: body.do, kind: 'draft', title: 'Mlynářův syn', text: story.text }, rev: story.rev };
            if (!body.rev) return { s: 200, body: ask };
            if (body.rev !== story.rev) return { s: 409, body: { code: 'story.changed', text: 'The text changed.' } };
            return { s: 200, body: { done: true, id: 'P0003', do: body.do, status: 'final', head: scene.head } };
        }
        const hypo = /^device\/hypothesis\/H0031\/(reopen|argue|variant)$/.exec(req.p);
        if (hypo) {
            scene.writes.push(req);
            const h = Object.fromEntries(Object.entries(req.h ?? {}).map(([k, v]) => [k.toLowerCase(), v])) as Record<string, string>;
            asks.push(h['x-strom-ask']);
            return { s: 200, body: { id: 'H0031', ...(hypo[1] === 'variant' ? { variant: 'C' } : {}), head: scene.head } };
        }
        const reply = await inner(req, device);
        if (req.p !== 'tree.ged' || !reply) return reply;
        // Hřibík's story, a draft of the research; the hypothesis decided when the test says so.
        let text = String(reply.body).replace('1 BIRT\n2 DATE 1901', `1 BIRT\n2 DATE 1901\n1 _STORY\n2 STAT navrh\n2 TEXT ${DRAFT}`);
        if (decided) text = text.replace('2 STAT open\n2 _PICK Y\n2 _PROP A\n3 DECI Matrika Mlýnků jmenuje Bonifáce.', '2 STAT decided\n2 _PICK Y\n2 _CHOSEN A\n2 DECI Rozhodnuto dříve');
        return { ...reply, body: text };
    };
});
test.afterEach(stopScene);
test.use({ hasTouch: true, isMobile: true, locale: 'en-US' });

const more = (...names: string[]): void => { scene.actions = [...scene.actions, ...names]; };
const idOf = (page: Page, refn: string) => page.evaluate((refn) => window.Strom.DataManager.getAllPersons().find((x: { refn?: string }) => x.refn === refn)!.id, refn);
const menuOf = async (page: Page, refn: string): Promise<string[]> => {
    const id = await idOf(page, refn);
    return page.evaluate((id) => window.Strom.UI.personResearchActions(id).map(a => a.action), id);
};
const openStory = async (page: Page): Promise<void> => {
    const id = await idOf(page, 'P0003');
    await page.evaluate((id) => window.Strom.UI.showPersonStoryDialog(id), id);
};
const storyAsk = (page: Page) => page.locator('#device-story-modal');
const form = (page: Page) => page.locator('#device-hypothesis-modal');

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.STROM_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
}

/** The dialog within the window, its buttons at least 44 px high. */
async function fits(page: Page, id: string): Promise<void> {
    await noSideways(page);
    const bad = await page.evaluate((id) => {
        const m = document.querySelector(`#${id} .modal`)!;
        const r = m.getBoundingClientRect();
        const over = r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.bottom > window.innerHeight + 0.5 || m.scrollWidth > m.clientWidth + 1;
        const small = [...m.querySelectorAll<HTMLElement>('.buttons button')].filter(b => !b.hidden && b.getBoundingClientRect().height < 43.5).map(b => b.textContent);
        return { over, small };
    }, id);
    expect(bad).toEqual({ over: false, small: [] });
}

test('a story approved: the text whole first, changed meanwhile read again, only the text shown approved', async ({ page }) => {
    more('story.approve');
    await paired(page, { width: 390 });
    await openStory(page);
    const btn = page.locator('#person-story-approve');
    await expect(btn).toHaveText('Approve…');
    await expect(btn.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
    await btn.tap();
    await expect(storyAsk(page)).toContainText(DRAFT);
    await expect(storyAsk(page)).toContainText('Mlynářův syn');
    expect(writes()).toEqual(['device/story/P0003 {"do":"final"}']);
    await fits(page, 'device-story-modal');
    // Written anew at the research before the yes: nothing approved, the new text asked.
    story = { rev: REV2, text: CHANGED };
    await storyAsk(page).getByRole('button', { name: 'Approve', exact: true }).tap();
    await expect(storyAsk(page)).toContainText(CHANGED);
    await expect(storyAsk(page)).toContainText('The text changed in the research meanwhile.');
    await storyAsk(page).getByRole('button', { name: 'Approve', exact: true }).tap();
    await expect(storyAsk(page)).toHaveCount(0);
    expect(writes()).toEqual([
        'device/story/P0003 {"do":"final"}', `device/story/P0003 {"do":"final","rev":"${REV1}"}`,
        'device/story/P0003 {"do":"final"}', `device/story/P0003 {"do":"final","rev":"${REV2}"}`,
    ]);
});

test('a story approved elsewhere meanwhile: said, nothing asked', async ({ page }) => {
    more('story.approve');
    await paired(page, { width: 390 });
    story.gone = true;
    await openStory(page);
    await page.locator('#person-story-approve').tap();
    await expect(page.locator('.toast', { hasText: 'Nothing waits for approval at this story any more.' })).toBeVisible();
    await expect(storyAsk(page)).toHaveCount(0);
});

test('an open hypothesis: a support, then a variant, each under a key of its own', async ({ page }) => {
    more('ask', 'hypothesis.argue');
    await paired(page, { width: 390 });
    await openKnows(page);
    await hypoCard(page).locator('[data-hypo-act="argue"]').tap();
    await expect(form(page)).toBeVisible();
    await fits(page, 'device-hypothesis-modal');
    const add = form(page).locator('[data-hypo-send]');
    await expect(add).toBeDisabled();
    await form(page).locator('select').selectOption('B');
    await form(page).locator('textarea').fill('Kmotrem byl\nHlívák.');
    await add.tap();
    await expect(form(page)).toHaveCount(0);
    await hypoCard(page).locator('[data-hypo-act="argue"]').tap();
    await form(page).locator('label', { hasText: 'A new version' }).tap();
    await expect(form(page).locator('select')).toBeHidden();
    await form(page).locator('textarea').fill('Syn neznámého otce');
    await form(page).locator('[data-hypo-send]').tap();
    await expect(form(page)).toHaveCount(0);
    expect(writes()).toEqual([
        'device/hypothesis/H0031/argue {"variant":"B","for":"Kmotrem byl Hlívák."}',
        'device/hypothesis/H0031/variant {"claim":"Syn neznámého otce"}',
    ]);
    expect(asks.every(k => /^[\w-]{16,64}$/.test(k ?? ''))).toBe(true);
    expect(new Set(asks).size).toBe(2);
});

test('a decided hypothesis opened again with a reason; a refusal keeps what was written', async ({ page }) => {
    more('hypothesis.reopen');
    decided = true;
    await paired(page, { width: 390 });
    await openKnows(page);
    const reopen = knows(page).locator('[data-hypo-act="reopen"]');
    await expect(reopen).toHaveCount(1);
    await expect(reopen.locator('.research-open-mark')).toHaveCount(0);
    await hypoCard(page).locator('summary').first().tap();
    await reopen.tap();
    await fits(page, 'device-hypothesis-modal');
    await form(page).locator('textarea').fill('Nový zápis');
    const inner = gw.onTunnel;
    gw.onTunnel = (req, d) => req.p.endsWith('/reopen') ? { s: 409, body: { code: 'hypothesis.reopen.work', text: 'Three tasks follow from it.', params: { n: 3 } } } : inner(req, d);
    await form(page).locator('[data-hypo-send]').tap();
    await expect(form(page).locator('[role="alert"]')).toContainText('Three tasks follow from it.');
    await expect(form(page).locator('textarea')).toHaveValue('Nový zápis');
    gw.onTunnel = inner;
    await form(page).locator('[data-hypo-send]').tap();
    await expect(form(page)).toHaveCount(0);
    expect(writes()).toEqual(['device/hypothesis/H0031/reopen {"reason":"Nový zápis"}']);
});

test('the person menu: a review and a new direction opened on the computer once asked, no price of an agent', async ({ page }) => {
    gw.agent = {};
    more('link.review', 'link.research');
    await paired(page, { width: 390 });
    expect(await menuOf(page, 'P0003')).toEqual(['research-review', 'research-ancestors', 'research-descendants']);
    const id = await idOf(page, 'P0003');
    await page.evaluate((id) => window.Strom.UI.runPersonResearchAction(id, 'research-ancestors'), id);
    const sheet = page.locator('.device-agent');
    await expect(sheet).toBeVisible();
    await expect(sheet).not.toContainText('subscription');
    expect(gw.agentRequests[0].link).toMatch(/:\/\/research\?/);
    expect(gw.agentRequests[0].yes).toBeUndefined();
    gw.agentSteps = ['started'];
    await sheet.locator('button.primary').tap();
    await expect.poll(() => gw.agentRequests.length).toBe(2);
    expect(gw.agentRequests[1].yes).toBeTruthy();
});

test('nothing announced: no approval, no argument, no reopening, no review and no new direction', async ({ page }) => {
    decided = true;
    await paired(page, { width: 390 });
    await openStory(page);
    await expect(page.locator('#person-story-approve')).toHaveCount(0);
    await page.evaluate(() => window.Strom.UI.closePersonStoryDialog());
    await openKnows(page);
    await expect(knows(page).locator('[data-hypo-act="reopen"], [data-hypo-act="argue"]')).toHaveCount(0);
    expect(await menuOf(page, 'P0003')).toEqual([]);
});

test('the seal, an archive, pairing and a research taken over stay the computer\'s whatever is announced', async ({ page }) => {
    gw.agent = { start: true, bridge: true };
    more('seal', 'seal.adopt', 'archives.sign', 'archives.allow', 'pair', 'device.pair', 'adopt', 'link.seal', 'link.pair', 'link.adopt', 'link.allow', 'link.setup');
    await paired(page, { width: 390 });
    const links = await page.evaluate(() => (['seal', 'pair', 'adopt', 'allow', 'setup', 'archive', 'update'] as never[])
        .map(a => window.Strom.UI.activeResearchLink(a)));
    expect(links.every(l => l === null)).toBe(true);
    expect(writes()).toEqual([]);
    expect(gw.agentRequests).toEqual([]);
});

for (const v of [{ name: '390', width: 390, dark: false }, { name: '390-dark', width: 390, dark: true }, { name: '1024', width: 1024, dark: false }, { name: '1024-dark', width: 1024, dark: true },
    { name: '1440', width: 1440, dark: false }]) {
    test(`German at ${v.name}: the story's question and the hypothesis's form fit`, async ({ page }) => {
        more('story.approve', 'hypothesis.argue');
        await paired(page, { width: v.width, dark: v.dark, lang: 'de' });
        await openStory(page);
        await page.locator('#person-story-approve').click();
        await expect(storyAsk(page)).toBeVisible();
        await fits(page, 'device-story-modal');
        await shot(page, `pribeh-${v.name}`);
        await page.keyboard.press('Escape');
        await expect(storyAsk(page)).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closePersonStoryDialog());
        await openKnows(page);
        await hypoCard(page).locator('[data-hypo-act="argue"]').click();
        await fits(page, 'device-hypothesis-modal');
        await shot(page, `hypoteza-${v.name}`);
    });
}
