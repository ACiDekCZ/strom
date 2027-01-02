import { test, expect, Page } from '@playwright/test';
import { openApp, closeHandedOver } from './helpers.js';

/**
 * A tree so large that the research writes it longer than its answer waits: `POST /adopt` says
 * `202 {pending}`, its version has nobody in it until it is done (Strom Research 1.48.0, 1.49.0-beta.8).
 * The tree here is never replaced by that empty version and nothing is asked; done, it is tied and its
 * version comes with the images kept; not taken, no tie stays. The bridge is page.route, the data invented.
 */

const UUID = '7c1e2d30-4b5a-4c72-9f3c-0d1e2f3a4b5c';
const BRIDGE = 'http://127.0.0.1:5996/fedcba9876543210fedcba9876543210';
const cors = { 'access-control-allow-origin': '*' };
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

type Phase = 'waits' | 'writes' | 'done' | 'failed' | 'down';
interface Bridge { phase: Phase; posts: number; treeReads: number; token: string; busyTree?: boolean; adoption?: { done: number; total: number }; adoptMs?: number; features?: string[] }

const HEAD = ['0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 3 OCT 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Horákovi z Lipové'];
function version(full: boolean): string {
    if (!full) return [...HEAD, '0 TRLR'].join('\n');
    const indi = (n: number, name: string, sex: string, extra: string[]) => [`0 @P000${n}@ INDI`, `1 NAME ${name}`, `1 SEX ${sex}`, `1 REFN P000${n}`, '2 TYPE strom-research', ...extra];
    return [...HEAD, '1 _STROM_HEAD abc1234',
        ...indi(1, 'Bohumil /Horák/', 'M', ['1 FAMS @F1@']), ...indi(2, 'Vlasta /Horáková/', 'F', ['1 FAMS @F1@']),
        // Two namesakes without a date: told apart only by their order.
        ...indi(3, 'Jan /Horák/', 'M', ['1 FAMC @F1@']), ...indi(4, 'Jan /Horák/', 'M', ['1 FAMC @F1@']),
        '0 @F1@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@', '1 CHIL @P0004@', '0 TRLR'].join('\n');
}

async function routeBridge(page: Page, init: Partial<Bridge> = {}): Promise<Bridge> {
    const b: Bridge = { phase: 'waits', posts: 0, treeReads: 0, token: 'A'.repeat(43), ...init };
    await page.route(`${BRIDGE}/**`, async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        const json = (status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        if (b.phase === 'down') return route.abort('connectionrefused');
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*' } });
        if (path.endsWith('/adopt') && req.method() === 'GET') {
            if (b.adoptMs) await new Promise(r => setTimeout(r, b.adoptMs));
            return b.phase === 'done' ? json(410, { adopted: true, tree: UUID }) : json(200, { token: b.token, name: 'Horákovi z Lipové' });
        }
        if (path.endsWith('/adopt')) {
            b.posts++;
            b.phase = 'writes';
            return json(202, { tree: UUID, pending: true });
        }
        if (path.endsWith('/surnames')) return b.phase === 'writes' ? json(503, { code: 'research.busy', holding: 'adoption' }) : json(200, { groups: [] });
        if (path.endsWith('/status')) {
            const full = b.phase === 'done';
            return json(200, { tree: { id: UUID, name: 'Horákovi z Lipové' }, head: full ? 'abc1234' : '0000001', persons: full ? 4 : 0, links: ['send', 'open', 'new'],
                accepts: { sync: { auto: 'off' }, sources: true, verified: true, media: null }, ...(b.features ? { features: b.features } : {}), inbox: { trees: [], material: 0 }, sends: [],
                ...(b.adoption && b.phase === 'writes' ? { adoption: { state: 'running', ...b.adoption } } : {}) });
        }
        if (path.endsWith('/tree.ged')) {
            b.treeReads++;
            if (b.busyTree && b.phase === 'writes') return json(503, { code: 'research.busy', retry: 5, holding: 'adoption' });
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: version(b.phase === 'done') });
        }
        if (path.endsWith('/cancel')) return json(200, {});
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    return b;
}

/** The family (with photos of the namesakes, or without any), waiting to be handed over. */
async function family(page: Page, photos = true): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await page.evaluate(async ({ photo, token }) => {
        const p = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) => ({
            id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra,
        });
        const img = photo ? { photo } : {};
        await window.Strom.DataManager.importAsNewTree({
            persons: {
                a: p('a', 'Bohumil', 'Horák', 'male', { partnerships: ['u'], childIds: ['c', 'd'] }),
                b: p('b', 'Vlasta', 'Horáková', 'female', { partnerships: ['u'], childIds: ['c', 'd'] }),
                c: p('c', 'Jan', 'Horák', 'male', { parentIds: ['a', 'b'] }),
                d: p('d', 'Jan', 'Horák', 'male', { parentIds: ['a', 'b'], ...img }),
            },
            partnerships: { u: { id: 'u', person1Id: 'a', person2Id: 'b', childIds: ['c', 'd'], status: 'married' } },
        }, 'Horákovi z Lipové');
        const { TreeManager, DataManager, UI } = window.Strom;
        TreeManager.setResearchAdoptToken(DataManager.getCurrentTreeId(), { token, at: new Date().toISOString() });
        UI.updateTreeSwitcher();
    }, { photo: photos ? PHOTO : '', token: 'A'.repeat(43) });
}

const open = (page: Page, params: Record<string, string>) => page.evaluate((q) => { window.Strom.UI.openExternalRequest(new URLSearchParams(q)); }, params);
async function handOver(page: Page): Promise<void> {
    await open(page, { adopt: BRIDGE });
    await page.locator('#research-adopt-confirm').click();
}
const tree = (page: Page) => page.evaluate(() => {
    const { DataManager, TreeManager } = window.Strom;
    const people = DataManager.getAllPersons().filter(p => !p.isPlaceholder);
    const meta = TreeManager.getActiveTreeMetadata();
    return { people: people.length, photoOf: people.filter(p => p.photo).map(p => p.refn ?? ''), trees: TreeManager.getTrees().length,
        refns: people.map(p => p.refn ?? '').sort(), tie: meta?.research?.id ?? null, awaiting: !!meta?.research?.awaitingIds, pending: !!meta?.researchAdoptPending };
});
const dialog = (page: Page) => page.locator('#research-adopt-modal');
const unknownResult = (page: Page) => page.locator('.toast', { hasText: 'the result is not known' });
const noQuestion = (page: Page) => expect(page.locator('.modal-overlay.active:not(#research-adopt-modal)')).toHaveCount(0);

for (const photos of [true, false]) {
    test(`the research still writes the tree: no empty version over it, then its numbers and version (${photos ? 'with' : 'without'} photos)`, async ({ page }) => {
        const b = await routeBridge(page, photos ? {} : { busyTree: true });
        await family(page, photos);
        await handOver(page);
        await expect.poll(() => b.phase).toBe('writes');
        await page.waitForTimeout(2500);
        await noQuestion(page);
        expect(b.treeReads).toBe(0);
        expect(await tree(page)).toMatchObject({ people: 4, tie: null, pending: true });
        await expect(dialog(page).locator('ul.steps > li').nth(2)).toHaveClass('run');
        b.phase = 'done';
        await closeHandedOver(page, { timeout: 15_000 });
        await noQuestion(page);
        // The photo stays with the second of the two namesakes.
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, awaiting: false, pending: false,
            refns: ['P0001', 'P0002', 'P0003', 'P0004'], photoOf: photos ? ['P0004'] : [] });
        expect(b.posts).toBe(1);
    });
}

test('the count beside "takes over the tree" ends at the whole once it is done, not just under it', async ({ page }) => {
    const b = await routeBridge(page, { adoption: { done: 3, total: 4 } });
    await family(page);
    await handOver(page);
    const count = dialog(page).locator('ul.steps > li[data-step="taking"] .meta');
    await expect(count).toContainText('3 / 4', { timeout: 15_000 });
    b.phase = 'done';
    await expect(dialog(page).locator('.research-adopt-end')).toBeVisible({ timeout: 15_000 });
    await expect(count).toHaveText('4 / 4');
    await closeHandedOver(page);
});

test('its writing failed: the tree as it was, no tie, said; Try again hands it over', async ({ page }) => {
    const b = await routeBridge(page);
    await family(page);
    await handOver(page);
    await expect.poll(() => b.phase).toBe('writes');
    b.phase = 'failed';
    const end = dialog(page).locator('.research-adopt-end');
    await expect(end).toContainText('The research did not take the tree.', { timeout: 20_000 });
    expect(await tree(page)).toMatchObject({ people: 4, tie: null, pending: false, photoOf: [''] });
    await end.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => b.posts).toBe(2);
    b.phase = 'done';
    await closeHandedOver(page, { timeout: 15_000 });
    expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, photoOf: ['P0004'] });
});

test('Try again after a failed hand-over is a touch target on a phone\'s width, in the dialog and in the toast', async ({ page }) => {
    const b = await routeBridge(page);
    await family(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await handOver(page);
    await expect.poll(() => b.phase).toBe('writes');
    b.phase = 'failed';
    const again = dialog(page).locator('.research-adopt-end').getByRole('button', { name: 'Try again' });
    await expect(again).toBeVisible({ timeout: 20_000 });
    expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await again.click();
    await expect.poll(() => b.posts).toBe(2);
    await dialog(page).locator('#research-adopt-background').click();
    b.phase = 'failed';
    const inToast = page.locator('.toast').getByRole('button', { name: 'Try again' });
    await expect(inToast).toBeVisible({ timeout: 20_000 });
    expect((await inToast.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('the research falls silent: no tie, said; running again, Try again only asks how it ended', async ({ page }) => {
    test.setTimeout(90_000);
    const b = await routeBridge(page);
    await family(page);
    await handOver(page);
    await expect.poll(() => b.phase).toBe('writes');
    b.phase = 'down';
    const end = dialog(page).locator('.research-adopt-end');
    await expect(end).toContainText('The research fell silent', { timeout: 50_000 });
    expect(await tree(page)).toMatchObject({ people: 4, tie: null, pending: true });
    b.phase = 'done';
    await end.getByRole('button', { name: 'Try again' }).click();
    await closeHandedOver(page, { timeout: 15_000 });
    expect(b.posts).toBe(1);
    expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, pending: false, photoOf: ['P0004'] });
});

test('the page reloaded meanwhile: goes on in the background by itself, nothing asked or sent again', async ({ page }) => {
    const b = await routeBridge(page);
    await family(page);
    await handOver(page);
    await expect.poll(() => b.phase).toBe('writes');
    await dialog(page).locator('#research-adopt-background').click();
    page.on('dialog', d => void d.accept());
    await page.reload();
    await expect.poll(async () => (await tree(page).catch(() => null))?.people).toBe(4);
    await expect(page.locator('.toast--progress, #research-adopt-modal').first()).toContainText('The research takes over the tree', { timeout: 15_000 });
    expect(await tree(page)).toMatchObject({ tie: null, pending: true });
    // Its state is known: never "the result is not known", while it writes or after.
    await expect(unknownResult(page)).toHaveCount(0);
    b.phase = 'done';
    await expect.poll(async () => (await tree(page)).tie, { timeout: 20_000 }).toBe(UUID);
    await expect.poll(async () => (await tree(page)).photoOf).toEqual(['P0004']);
    await noQuestion(page);
    await expect(unknownResult(page)).toHaveCount(0);
    expect(b.posts).toBe(1);
});

test('the page reloaded meanwhile, the research not running: the result is not known, and Find out shows it once it runs', async ({ page }) => {
    const b = await routeBridge(page);
    await family(page);
    await handOver(page);
    await expect.poll(() => b.phase).toBe('writes');
    page.on('dialog', d => void d.accept());
    b.phase = 'down';
    await page.reload();
    await page.locator('#research-connect-failed').getByRole('button', { name: 'Close' }).click({ timeout: 15_000 });
    await expect(unknownResult(page)).toBeVisible();
    b.phase = 'done';
    await unknownResult(page).getByRole('button', { name: 'Find out' }).click();
    await expect(dialog(page).locator('.research-adopt-end')).toContainText('The tree is linked with the research', { timeout: 20_000 });
    await expect(unknownResult(page)).toHaveCount(0);
    expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, pending: false, photoOf: ['P0004'] });
    expect(b.posts).toBe(1);
});

test('the window closed, the research opens the app again once done: the same tree, never a second one', async ({ page }) => {
    const b = await routeBridge(page);
    await family(page);
    await handOver(page);
    await expect.poll(() => b.phase).toBe('writes');
    page.on('dialog', d => void d.accept());
    b.phase = 'done';
    const before = (await tree(page)).trees;
    await page.evaluate(() => sessionStorage.removeItem('strom-pending-adopt'));
    await page.goto(`${page.url().split('?')[0]}?live=${encodeURIComponent(BRIDGE)}`);
    await expect.poll(async () => (await tree(page).catch(() => null))?.tie, { timeout: 20_000 }).toBe(UUID);
    await expect.poll(async () => (await tree(page)).photoOf).toEqual(['P0004']);
    expect((await tree(page)).trees).toBe(before);
});

test.describe('a tree an older app left tied to a research that had nobody in it', () => {
    async function leftTied(page: Page, sendMode = 'manual'): Promise<void> {
        await family(page);
        await page.evaluate(({ id, base, sendMode }) => {
            const { TreeManager, DataManager, UI } = window.Strom;
            const treeId = DataManager.getCurrentTreeId();
            TreeManager.setResearchAdoptToken(treeId, null);
            const link = { id, fingerprint: 'x', syncedAt: new Date().toISOString(), awaitingIds: true, sendMode };
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            TreeManager.setResearchLink(treeId, { ...link, fingerprint: (UI as any).researchSyncFingerprints(treeId, link).current } as any);
            localStorage.setItem(`strom-research-bridge:${id}`, JSON.stringify({ base }));
            localStorage.setItem(`strom-research-auto:${treeId}`, JSON.stringify({ modeAsked: true, placesOffer: 'done' }));
        }, { id: UUID, base: BRIDGE, sendMode });
    }
    const poll = (page: Page) => page.evaluate(() => window.Strom.UI.pollResearchBridge());

    test('its writing failed: the tie goes by itself and the tree can be handed over again', async ({ page }) => {
        const b = await routeBridge(page);
        await leftTied(page);
        b.phase = 'failed';
        await poll(page);
        await expect.poll(async () => (await tree(page)).tie).toBe(null);
        const toast = page.locator('.toast', { hasText: 'The tree was not handed over.' });
        // A touch target on a phone's width.
        await page.setViewportSize({ width: 390, height: 844 });
        expect((await toast.getByRole('button', { name: 'Try again' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        // Its text has the toast's width, the action is under it.
        // Both measured in one frame: the toast may still be sliding in.
        const under = await toast.evaluate(t => t.querySelector('.toast-actions')!.getBoundingClientRect().top
            - t.querySelector('.toast-body')!.getBoundingClientRect().bottom);
        expect(under).toBeGreaterThanOrEqual(-0.5);
        await toast.getByRole('button', { name: 'Try again' }).click();
        await page.locator('#research-adopt-confirm').click();
        await expect.poll(() => b.posts).toBe(1);
        b.phase = 'done';
        await closeHandedOver(page, { timeout: 15_000 });
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, photoOf: ['P0004'] });
    });

    test('the question how changes go, open when the tie goes, closes: it covered the message about it', async ({ page }) => {
        const b = await routeBridge(page);
        await leftTied(page);
        await page.evaluate(() => {
            const { UI, DataManager } = window.Strom, treeId = DataManager.getCurrentTreeId()!;
            localStorage.setItem(`strom-research-auto:${treeId}`, JSON.stringify({ placesOffer: 'done' }));
            (UI as unknown as { maybeAskResearchSendMode(id: string): void }).maybeAskResearchSendMode(treeId);
        });
        const ask = page.locator('#research-mode-ask-modal');
        await expect(ask).toBeVisible();
        b.phase = 'failed';
        await poll(page);
        await expect(page.locator('.toast[data-kind="adopt-not-taken"]')).toContainText('the research stayed empty');
        await expect(ask).toHaveCount(0);
    });

    /** "Start research with this tree", the links it would open kept in the page. */
    const start = (page: Page) => page.evaluate(() => {
        const w = window as unknown as { __launched?: string[] };
        w.__launched ??= [];
        window.Strom.UI.handOverResearchLink = (url: string) => { w.__launched!.push(url); };
        window.Strom.UI.startResearchAdopt(window.Strom.DataManager.getCurrentTreeId());
    });
    const launched = (page: Page) => page.evaluate(() => (window as unknown as { __launched?: string[] }).__launched ?? []);
    async function untied(page: Page): Promise<Bridge> {
        const b = await routeBridge(page);
        await page.addInitScript(() => localStorage.setItem('strom-research-links', JSON.stringify({ actions: ['new', 'send', 'open'], at: new Date().toISOString() })));
        await leftTied(page);
        b.phase = 'failed';
        await poll(page);
        await expect.poll(async () => (await tree(page)).tie).toBe(null);
        await expect(page.locator('.toast[data-kind="adopt-not-taken"]')).toContainText('the research stayed empty');
        return b;
    }

    test('research started for the tree while that empty research answers: handed over right to it, no other research set up', async ({ page }) => {
        const b = await untied(page);
        await start(page);
        await page.locator('#research-adopt-confirm').click();
        await expect.poll(() => b.posts).toBe(1);
        b.phase = 'done';
        await closeHandedOver(page, { timeout: 15_000 });
        expect(await launched(page)).toEqual([]);
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, photoOf: ['P0004'] });
    });

    test('research started while that one does not answer: set up as ever; Try again still hands the tree over once it answers', async ({ page }) => {
        const b = await untied(page);
        b.phase = 'down';
        await start(page);
        await expect.poll(async () => (await launched(page)).length).toBe(1);
        expect((await launched(page))[0]).toContain('strom-research://new');
        await expect(page.locator('#research-adopt-modal, #research-connect-failed')).toHaveCount(0);
        b.phase = 'failed';
        await page.getByRole('button', { name: 'Stop waiting' }).click();
        await page.locator('.toast[data-kind="adopt-not-taken"]').getByRole('button', { name: 'Try again' }).click();
        await page.locator('#research-adopt-confirm').click();
        await expect.poll(() => b.posts).toBe(1);
        b.phase = 'done';
        await closeHandedOver(page, { timeout: 15_000 });
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, photoOf: ['P0004'] });
    });

    test('a hand-over that failed and was closed: research started again goes right to the same empty research', async ({ page }) => {
        const b = await routeBridge(page);
        await family(page);
        await handOver(page);
        await expect.poll(() => b.phase).toBe('writes');
        b.phase = 'failed';
        await expect(dialog(page).locator('.research-adopt-end')).toBeVisible({ timeout: 20_000 });
        await dialog(page).locator('#research-adopt-close').click();
        await start(page);
        await page.locator('#research-adopt-confirm').click();
        await expect.poll(() => b.posts).toBe(2);
        expect(await launched(page)).toEqual([]);
    });

    test('opened with something waiting to go by itself: no "Not sent", only how the hand-over ended', async ({ page }) => {
        const b = await routeBridge(page);
        await leftTied(page, 'auto');
        b.phase = 'failed';
        // A large research answers how it ended later than what it holds.
        b.adoptMs = 1500;
        // It keeps the app's files: the tree's photo is to go by itself at once.
        b.features = ['media.app'];
        // Everything the person is told from the load on.
        await page.addInitScript(() => {
            const said: string[] = [];
            (window as unknown as { __said: string[] }).__said = said;
            new MutationObserver(() => document.querySelectorAll('.toast').forEach(t => {
                const text = t.textContent ?? '';
                if (said[said.length - 1] !== text) said.push(text);
            })).observe(document, { childList: true, subtree: true, characterData: true });
        });
        await page.evaluate(() => {
            const { TreeManager, DataManager } = window.Strom;
            TreeManager.patchResearchLink(DataManager.getCurrentTreeId(), { fingerprint: 'sent-before-the-edit' });
        });
        await page.reload();
        await expect(page.locator('.toast', { hasText: 'The tree was not handed over.' })).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(3000);
        const said = await page.evaluate(() => (window as unknown as { __said: string[] }).__said);
        expect(said.filter(t => t.includes('Not sent'))).toEqual([]);
        expect(await tree(page)).toMatchObject({ people: 4, tie: null });
    });

    test('it still writes: nothing happens; once done its version comes by itself, the photos stay', async ({ page }) => {
        const b = await routeBridge(page, { phase: 'writes' });
        await leftTied(page);
        await poll(page);
        await page.waitForTimeout(500);
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, awaiting: true });
        b.phase = 'done';
        await poll(page);
        await expect.poll(async () => (await tree(page)).photoOf).toEqual(['P0004']);
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, awaiting: false });
        await noQuestion(page);
    });

    test('an empty version never replaces a tree with people, loaded, followed or sent after', async ({ page }) => {
        await routeBridge(page, { phase: 'writes' });
        await leftTied(page);
        await open(page, { 'import-url': `${BRIDGE}/tree.ged` });
        await expect(page.locator('.toast', { hasText: "The research's version has nobody in it. The tree stays unchanged." })).toBeVisible();
        await noQuestion(page);
        await open(page, { live: BRIDGE });
        await page.waitForTimeout(1000);
        await noQuestion(page);
        expect(await tree(page)).toMatchObject({ people: 4, tie: UUID, photoOf: [''] });
    });
});
