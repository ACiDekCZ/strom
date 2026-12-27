import { test, expect, type Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, BRIDGE, UUID } from './research-bridge.js';

/**
 * An automatic list of materials (spec 202) from its making to its freezing: the tiles of the dialog New list with their
 * counts, a rule of its own, fixed or automatic, a file coming and going with the tree, a tree without materials, the
 * counts once the research's list of files is read (which stores and sends nothing); its overview, detail and menu in the
 * window Lists, the filter List of the window Materials, a slideshow, a family tree file; and the same on a phone, where
 * the choices are a sheet from the bottom. Every name is invented.
 */

const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const NOW = new Date('2026-06-15T10:00:00Z');
const person = (id: string, firstName: string, more: object = {}) => ({
    id, firstName, lastName: 'Želvíř', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], birthDate: '1820',
    birthPlace: 'Horní Lhotka', birthAddress: 'čp. 12', ...more,
});

/** Radovan, his son Čeněk and grandson Blahomil of one line, Vendelín apart; `files`: two of Radovan, one of Čeněk, one of Vendelín. */
async function open(page: Page, files = true): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await page.evaluate(async ({ persons, partnerships, files, PX }) => {
        const S = window.Strom;
        const dm = S.DataManager;
        await dm.importAsNewTree({ persons, partnerships } as never, 'Želvíř');
        await S.TreeRenderer.setFocus('a' as never);
        dm.createPersonList({ name: 'Kin', dynamic: false, personIds: ['a', 'c'] as never[], sort: 'old' });
        if (files) {
            for (const [who, name, kind] of [['a', 'portrait', 'photo'], ['a', 'deed', 'document'], ['c', 'wedding', 'photo'], ['e', 'letter', 'document']]) {
                const a = dm.addAttachment(who as never, { name: `${name}.png`, mimeType: 'image/png', dataUrl: `${PX}#${name}`, sizeBytes: 70, kind } as never)!;
                dm.setMediaDetails(a.id, { title: name });
            }
        }
        S.UI.dismissUndoToast();
    }, {
        persons: {
            a: person('a', 'Radovan', { childIds: ['c'], partnerships: ['u'] }), c: person('c', 'Čeněk', { parentIds: ['a', 'z'], birthDate: '1850', childIds: ['b'] }),
            b: person('b', 'Blahomil', { parentIds: ['c'], birthDate: '1880' }),
            z: person('z', 'Zdislava', { lastName: 'Krápalová', gender: 'female', childIds: ['c'], partnerships: ['u'] }),
            e: person('e', 'Vendelín', { lastName: 'Šlapetný' }),
        },
        partnerships: { u: { id: 'u', person1Id: 'a', person2Id: 'z', childIds: ['c'], status: 'married' } }, files, PX,
    });
}

const lists = (page: Page) => page.locator('#person-lists-modal');
const form = (page: Page) => page.locator('#person-list-new');
const tile = (page: Page, opt: string) => form(page).locator(`.pln-opt[data-opt="${opt}"]`);
const row = (page: Page, name: string) => lists(page).locator('.pl-row', { has: page.locator('.pl-row-name').getByText(name, { exact: true }) });
const total = (page: Page) => form(page).locator('.pln-total');

/** The files a list gives now by their names, the stored ones too, and whether it is kept by its rule. */
const live = (page: Page, name: string) => page.evaluate((name) => {
    const dm = window.Strom.DataManager;
    const l = dm.getItemLists('media').find(x => x.name === name)!;
    const names = (x: typeof l) => x.media!.map(m => m.name).sort();
    return { auto: l.custom?.auto ?? null, now: names(dm.liveItemList(l)), stored: names(l) };
}, name);
const shown = (page: Page): Promise<number> => lists(page).locator('.pl-item').count();

/** An automatic list of the files of these kinds; its id. */
const autoOf = (page: Page, name: string, kinds: string[]): Promise<string> => page.evaluate(({ name, kinds }) => {
    const made = window.Strom.DataManager.createItemList({ kind: 'media', name, custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'mKind', p: { kinds } }] } } } as never);
    window.Strom.UI.dismissUndoToast();
    return (made as { list: { id: string } }).list.id;
}, { name, kinds });
const openLists = (page: Page, listId: string) => page.evaluate(id => (window.Strom.UI as unknown as { showPersonLists(o: unknown): void }).showPersonLists({ listId: id }), listId);
const openMaterials = (page: Page, o: object = {}) => page.evaluate(o => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials(o), o);
const detail = (page: Page) => lists(page).locator('.pl-detail');
const materials = (page: Page) => page.locator('#materials-modal');
const tiles = (page: Page) => materials(page).locator('.mw-canvas .mw-tile');
const run = (page: Page, id: string) => page.locator(`.pl-menu-item[data-run="${id}"]`);
/** A file more of Čeněk, a photo. */
const addPhoto = (page: Page, name: string) => page.evaluate(({ PX, name }) => {
    const dm = window.Strom.DataManager;
    const a = dm.addAttachment('c' as never, { name: `${name}.png`, mimeType: 'image/png', dataUrl: `${PX}#${name}`, sizeBytes: 70, kind: 'photo' } as never)!;
    dm.setMediaDetails(a.id, { title: name });
    window.Strom.UI.dismissUndoToast();
}, { PX, name });
/** A family tree file of the research beside two photos. */
const withTreeFile = () => fakeMaterial({
    files: [materialFile(1, { persons: ['P0001'], kind: 'photo' }), materialFile(2, { persons: ['P0002'], kind: 'photo' }),
        materialFile(3, { name: 'talvanen.ged', mime: 'text/plain', bytes: 62_000, kind: 'tree', state: 'processed' })],
    batches: [], people: { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová' },
});

async function newList(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showPersonLists());
    await lists(page).locator('.pl-new').first().click();
    await form(page).locator('[data-act="kind"][data-kind="media"]').click();
}
async function finish(page: Page, name: string): Promise<void> {
    await form(page).locator('#pln-name').fill(name);
    await form(page).locator('[data-act="create"]').click();
    await expect(form(page)).toHaveCount(0);
}

test.describe('a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the tiles with their counts; Keep up to date is off: a fixed list keeps its files, an automatic one follows the tree', async ({ page }) => {
        await open(page);
        await newList(page);
        await expect(form(page).locator('.pln-opt')).toHaveCount(4);
        await expect(tile(page, 'iRod')).toContainText('Materials of a family line');
        // The line chosen in the tile gives the count.
        await tile(page, 'iRod').locator('.pln-opt-label').click();
        await tile(page, 'iRod').locator('select').selectOption({ label: 'Želvíř (3)' });
        await expect(tile(page, 'iRod').locator('.pln-count')).toHaveText('3 materials');
        await expect(tile(page, 'iList')).toContainText('Materials of people in a list');
        await expect(tile(page, 'iList')).toContainText('3 materials');
        await tile(page, 'iList').locator('.pln-opt-label').click();
        await expect(form(page).locator('[data-key="keep"]')).not.toBeChecked();
        await finish(page, 'Chosen now');
        await newList(page);
        await tile(page, 'iList').locator('.pln-opt-label').click();
        await form(page).locator('[data-key="keep"]').click();
        await finish(page, 'Of the kin');
        const three = ['deed', 'portrait', 'wedding'];
        expect(await live(page, 'Chosen now')).toEqual({ auto: false, now: three, stored: three });
        expect(await live(page, 'Of the kin')).toEqual({ auto: true, now: three, stored: three });
        await expect.poll(() => shown(page)).toBe(3);

        // A new file of one of them comes to the automatic list only, the open window shows it.
        await page.evaluate((PX) => {
            const dm = window.Strom.DataManager;
            const a = dm.addAttachment('c' as never, { name: 'map.png', mimeType: 'image/png', dataUrl: `${PX}#map`, sizeBytes: 70 } as never)!;
            dm.setMediaDetails(a.id, { title: 'map' });
            window.Strom.UI.dismissUndoToast();
        }, PX);
        await expect.poll(() => shown(page)).toBe(4);
        expect((await live(page, 'Of the kin')).now).toEqual(['deed', 'map', 'portrait', 'wedding']);
        expect((await live(page, 'Chosen now')).now).toEqual(three);

        // Frozen, it stays.
        await lists(page).locator('.pl-detail [data-act="menu-detail"]').click();
        await page.locator('.pl-menu-item[data-run="freeze"]').click();
        await expect.poll(async () => (await live(page, 'Of the kin')).auto).toBe(false);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            dm.removeAttachment(Object.values(dm.getData().media!).find(a => a.title === 'map')!.id);
            window.Strom.UI.dismissUndoToast();
        });
        expect((await live(page, 'Of the kin')).stored).toHaveLength(4);
    });

    test('a rule of its own: photos of the kin; the counts, the change of a stored rule, another kind remembers its choice', async ({ page }) => {
        await open(page);
        await newList(page);
        await tile(page, 'iList').locator('.pln-opt-label').click();
        await form(page).locator('[data-act="kind"][data-kind="houses"]').click();
        await expect(tile(page, 'iList')).toContainText('Houses of people in a list');
        await form(page).locator('[data-act="kind"][data-kind="media"]').click();
        await expect(tile(page, 'iList')).toHaveClass(/is-on/);

        // The rule in the builder begins with the tile's own condition.
        await tile(page, 'custom').locator('.pln-opt-label').click();
        const add = form(page).locator('.plr > .plr-add [data-rb="add"]');
        const menu = page.locator('.plr-menu');
        const pick = async (name: RegExp) => { await menu.locator('.pl-menu-item', { hasText: name }).first().click(); };
        await expect(add).toBeVisible();
        await expect(form(page).locator('.plr-row')).toHaveCount(1);
        await expect(form(page).locator('.plr-row')).toContainText('Kin');
        await add.click();
        await pick(/photo, document/);
        await menu.locator('.pl-menu-item', { hasText: 'Photo' }).click();
        await page.keyboard.press('Escape');
        await expect(total(page)).toHaveText('Matching: 2 materials');
        await expect(form(page).locator('.plr-row .plr-k').last()).toHaveText('2 materials');
        await form(page).locator('[data-key="keep"]').click();
        await finish(page, 'Photos of the kin');
        expect(await live(page, 'Photos of the kin')).toEqual({ auto: true, now: ['portrait', 'wedding'], stored: ['portrait', 'wedding'] });

        // The stored rule changed: the kind is a document.
        await lists(page).locator('.pl-detail [data-act="edit-rule"], .pl-detail [data-act="whole-rule"]').first().click();
        await form(page).locator('.plr-row [data-pc="kinds"]').click();
        await menu.locator('.pl-menu-item', { hasText: 'Photo' }).click();
        await menu.locator('.pl-menu-item', { hasText: 'Document' }).click();
        await page.keyboard.press('Escape');
        await expect(total(page)).toContainText('Matching: 1 material');
        await form(page).locator('.pln-foot .primary, .pln-foot [data-act="create"], .pln-foot [data-act="save"]').first().click();
        await expect(form(page)).toHaveCount(0);
        expect(await live(page, 'Photos of the kin')).toMatchObject({ auto: true, now: ['deed'] });
    });

    test('the overview and the detail: how many, automatic, nothing by hand, no order by hand; Freeze and Keep by the rule', async ({ page }) => {
        await open(page);
        const id = await autoOf(page, 'Photos', ['photo']);
        const none = await autoOf(page, 'Others', ['other']);
        await openLists(page, id);
        await expect(row(page, 'Photos').locator('.pl-row-meta')).toHaveText('Materials · 2 · automatic');
        await expect(row(page, 'Photos')).toHaveAttribute('aria-label', 'Photos, Materials, 2, automatic');
        await expect(detail(page)).toContainText('Automatic list of materials');
        await expect(detail(page)).toContainText('Materials in the list · 2');
        await expect(detail(page).locator('.pl-item')).toHaveCount(2);
        await expect(detail(page).locator('.pl-x, .pl-handle, .pl-person-dots')).toHaveCount(0);
        await expect(detail(page).locator('[data-act="sort"]')).toContainText(/date/i);
        await detail(page).locator('[data-act="sort"]').click();
        await expect(page.locator('[data-act="set-sort"]').first()).toBeVisible();
        await expect(page.locator('[data-act="set-sort"][data-sort="manual"]')).toHaveCount(0);
        await page.keyboard.press('Escape');

        // Nothing matches: said, with the way to the rule.
        await openLists(page, none);
        await expect(detail(page)).toContainText('No material matches the rule now.');
        await expect(detail(page).locator('[data-act="edit-rule"]').first()).toBeVisible();

        // Frozen, it is ordered and changed by hand; kept by the rule again it has back what was taken off (nothing by hand would go: no question).
        await openLists(page, id);
        await detail(page).locator('[data-act="menu-detail"]').click();
        await expect(run(page, 'freeze')).toContainText('materials it has now');
        await run(page, 'freeze').click();
        await expect(detail(page).locator('.pl-x')).toHaveCount(2);
        await detail(page).locator('.pl-x').first().click();
        await expect(detail(page).locator('.pl-item')).toHaveCount(1);
        await page.evaluate(() => window.Strom.UI.dismissUndoToast());
        await detail(page).locator('[data-act="menu-detail"]').click();
        await run(page, 'keep-by-rule').click();
        await expect.poll(() => live(page, 'Photos')).toMatchObject({ auto: true, now: ['portrait', 'wedding'] });
        await expect(detail(page).locator('.pl-item')).toHaveCount(2);
        await expect(detail(page).locator('.pl-x')).toHaveCount(0);
    });

    test('the Materials window: List ▾ filters by the automatic list, a new file comes in by itself, nothing moves nor is added by hand', async ({ page }) => {
        await open(page);
        await autoOf(page, 'Photos', ['photo']);
        await page.evaluate(() => { window.Strom.DataManager.createItemList({ kind: 'media', name: 'Chosen' }); window.Strom.UI.dismissUndoToast(); });
        await openMaterials(page);
        await expect(tiles(page)).toHaveCount(4);
        await materials(page).locator('.mw-tools [data-mw="list"]').click();
        const pop = page.locator('.mw-pop-list');
        await expect(pop.locator('.mw-check-row', { hasText: 'Photos' })).toContainText('2');
        await pop.locator('.mw-check-row', { hasText: 'Photos' }).click();
        await expect(tiles(page)).toHaveCount(2);
        await expect(materials(page).locator('.mw-summary')).toContainText('2 materials in the list Photos');

        // The order is the rule's: the keys that move a file in a list filled by hand do nothing.
        await expect(materials(page)).toBeVisible();
        const before = await tiles(page).evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
        await tiles(page).first().focus();
        await page.keyboard.press('Alt+ArrowRight');
        await expect(materials(page).locator('.mw-live')).not.toContainText('Moved');
        expect(await tiles(page).evaluateAll(els => els.map(e => e.getAttribute('aria-label')))).toEqual(before);

        await addPhoto(page, 'harvest');
        await expect(tiles(page)).toHaveCount(3);
        await expect(materials(page).locator('.mw-summary')).toContainText('3 materials in the list Photos');

        await tiles(page).first().focus();
        await page.keyboard.press('ControlOrMeta+a');
        await materials(page).locator('[data-mw="sel-list"]').click();
        const menu = page.locator('body > .tv-menu');
        await expect(menu.locator('.tv-menu-item', { hasText: 'Chosen' })).toBeVisible();
        await expect(menu.locator('.tv-menu-item', { hasText: 'Photos' })).toHaveCount(0);
    });

    test('a slideshow of the automatic list plays what the rule gives now', async ({ page }) => {
        await open(page);
        const id = await autoOf(page, 'Photos', ['photo']);
        await addPhoto(page, 'harvest');
        await openLists(page, id);
        await detail(page).locator('[data-act="play"]').click();
        await expect(page.locator('.ssd-summary')).toContainText('3');
    });

    test('a family tree file of the research: the automatic list has it, the same count in both windows, freezing keeps it', async ({ page }) => {
        await fakeBridge(page, { features: [...MATERIAL_FEATURES, 'material.delete', 'material.sourceOf', 'material.trees'], material: withTreeFile(), treeGed: researchGed() });
        await openResearch(page);
        await poll(page);
        const id = await autoOf(page, 'Photos and trees', ['photo', 'tree']);
        await openMaterials(page, { list: id });
        await expect(tiles(page)).toHaveCount(3);
        await expect(materials(page).locator('.mw-summary')).toContainText('3 materials in the list Photos and trees');
        await openLists(page, id);
        await expect(detail(page)).toContainText('Materials in the list · 3');
        await expect(detail(page).locator('.pl-item', { hasText: 'talvanen' })).toHaveCount(1);
        await detail(page).locator('[data-act="menu-detail"]').click();
        await run(page, 'freeze').click();
        await expect.poll(async () => (await live(page, 'Photos and trees')).auto).toBe(false);
        expect((await live(page, 'Photos and trees')).stored).toHaveLength(3);
        await expect(detail(page).locator('.pl-item')).toHaveCount(3);
    });

    test('the window Lists open while the files of the research come: the content and the count fill in', async ({ page }) => {
        await fakeBridge(page, { features: [...MATERIAL_FEATURES, 'material.delete', 'material.sourceOf', 'material.trees'], material: withTreeFile(), treeGed: researchGed() });
        let letGo = (): void => {};
        const held = new Promise<void>(done => { letGo = done; });
        await page.route(url => url.href.startsWith(`${BRIDGE}/material`) && !/[?&](files|batch|person)=/.test(url.search), async (route) => { await held; await route.fallback(); });
        await openResearch(page);
        await poll(page);
        const id = await autoOf(page, 'Photos', ['photo']);
        await openLists(page, id);
        await expect(row(page, 'Photos').locator('.pl-row-meta')).toHaveText('Materials · – · automatic');
        await expect(detail(page)).not.toContainText('No material matches');
        // The list of files is read as the Materials window reads it, under the window Lists.
        await openMaterials(page, {});
        letGo();
        await expect(row(page, 'Photos').locator('.pl-row-meta')).toHaveText('Materials · 2 · automatic');
        await expect(detail(page).locator('.pl-item')).toHaveCount(2);
    });

    test('a tree without materials: only the empty list', async ({ page }) => {
        await open(page, false);
        await newList(page);
        await expect(form(page).locator('.pln-opt')).toHaveCount(1);
        await expect(tile(page, 'empty')).toBeVisible();
        await finish(page, 'For later');
        expect(await live(page, 'For later')).toEqual({ auto: null, now: [], stored: [] });
    });

    test('beside a research the counts wait for its list of files; its coming fills them and stores and sends nothing', async ({ page }) => {
        const material = fakeMaterial({
            files: [materialFile(1, { persons: ['P0001'] }), materialFile(2, { persons: ['P0001', 'P0003'] }), materialFile(3, { persons: ['P0002'] }), materialFile(4, { persons: ['P0001'], hidden: { reason: 'duplicate' } })],
            batches: [], people: { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' },
        });
        await fakeBridge(page, { features: MATERIAL_FEATURES, material, treeGed: researchGed() });
        // The whole list is on its way until it is let go.
        let letGo = (): void => {};
        const held = new Promise<void>(done => { letGo = done; });
        await page.route(url => url.href.startsWith(`${BRIDGE}/material`) && !/[?&](files|batch|person)=/.test(url.search), async (route) => { await held; await route.fallback(); });
        await openResearch(page);
        await poll(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const josef = (Object.values(dm.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Josef')!;
            dm.createPersonList({ name: 'Josef alone', dynamic: false, personIds: [josef.id] as never[], sort: 'old' });
            window.Strom.UI.dismissUndoToast();
        });
        await newList(page);
        await expect(tile(page, 'iList')).toBeVisible();
        await expect(tile(page, 'iList').locator('.pln-count')).toHaveText('–');
        const stored = () => page.evaluate(() => JSON.stringify([window.Strom.DataManager.getData().personLists, window.Strom.DataManager.getRevision(), window.Strom.TreeManager.getActiveTreeMetadata()?.lastModifiedAt]));
        const before = await stored();
        const sent: string[] = [];
        page.on('request', r => { if (r.url().startsWith(BRIDGE) && r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`); });

        // The Materials window reads the research's list, as it always does; the dialog under it counts again.
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        letGo();
        await expect(page.locator('#materials-modal .mw-canvas .mw-tile')).toHaveCount(3);
        await expect(tile(page, 'iList')).toContainText('2 materials');
        expect(await stored()).toBe(before);
        expect(sent).toEqual([]);
    });
    for (const into of [true, false]) {
        test(`a JSON file of a tree with a research, ${into ? 'into the open tree' : 'as a new tree'}: the list keeps the files of the research it came with`, async ({ page }) => {
            await openApp(page);
            if (into) await page.evaluate(() => { (window.Strom.UI as unknown as { importToCurrentTree: boolean }).importToCurrentTree = true; });
            const json = {
                persons: { a: person('a', 'Radovan') }, partnerships: {}, research: { id: UUID },
                personLists: [{
                    id: 'pl-foto', kind: 'media', name: 'Photos', dynamic: false, sort: 'date', updated: '2026-06-01T10:00:00.000Z', personIds: [],
                    media: [{ sha: 'ab'.repeat(32), file: 'I0001', name: 'wedding.jpg' }],
                    custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'mKind', p: { kinds: ['photo'] } }] } },
                }],
            };
            await page.locator('#file-input').setInputFiles({ name: 'zelvir.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
            if (!into) await page.locator('#import-tree-modal .buttons .primary').click();
            await expect.poll(() => page.evaluate(() => !!window.Strom.TreeManager.getActiveTreeMetadata()?.research)).toBe(true);
            // Its files are only known once the research lists them: an edit until then keeps them too.
            await page.evaluate(() => window.Strom.DataManager.updatePerson('a' as never, { firstName: 'Radoslav' } as never));
            expect(await page.evaluate(() => (window.Strom.DataManager.getData().personLists ?? []).map(l => (l as { media?: { file?: string }[] }).media?.map(m => m.file))))
                .toEqual([['I0001']]);
        });
    }
});

test.describe('a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('made from a tile and by a rule of its own; the choices are a sheet from the bottom, nothing overflows', async ({ page }) => {
        await open(page);
        await newList(page);
        await tile(page, 'custom').locator('.pln-opt-label').click();
        const add = form(page).locator('.plr > .plr-add [data-rb="add"]');
        await add.click();
        const sheet = page.locator('.plr-sheet');
        await expect(sheet).toBeVisible();
        await expect.poll(() => sheet.evaluate(e => Math.round(innerHeight - e.getBoundingClientRect().bottom))).toBeLessThanOrEqual(0);
        await sheet.getByRole('menuitem', { name: /photo, document/ }).click();
        await sheet.locator('.pl-menu-item, [role^="menuitem"]').filter({ hasText: 'Photo' }).click();
        // A tap beside the sheet closes it.
        await page.touchscreen.tap(195, 20);
        await expect(sheet).toHaveCount(0);
        await expect(total(page)).toHaveText('Matching: 2 materials');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await form(page).locator('[data-key="keep"]').click();
        await finish(page, 'Photos of the whole family');
        expect(await live(page, 'Photos of the whole family')).toMatchObject({ auto: true, now: ['portrait', 'wedding'] });
        await expect.poll(() => shown(page)).toBe(2);
        expect(await page.evaluate(() => {
            const el = document.querySelector<HTMLElement>('#person-lists-modal .pl-detail')!;
            return document.documentElement.scrollWidth <= 390 && el.scrollWidth <= el.clientWidth;
        })).toBe(true);
    });
});
