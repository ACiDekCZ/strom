import { test, expect, Page } from '@playwright/test';
import { HEAD, NEW_HEAD, fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';

/**
 * "Load the research version?" (data protection 3.2): every value here the
 * research's version changes or removes, one row each, what it adds, the
 * backup — and, when the tree only loads from the research, said in amber
 * that these values go ("Load and overwrite", or open it as a copy).
 */

const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const dialog = (page: Page) => page.locator('#research-load-modal');
const head = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head);

/** Values here the research's version does not have: three people, ten values. */
async function editMany(page: Page): Promise<void> {
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const by = (n: string) => (Object.values(dm.getData().persons) as any[]).find(p => p.firstName === n);
        dm.updatePerson(by('Jan').id, { birthPlace: 'Kolín', deathPlace: 'Brno', deathDate: '1932', notes: 'kovář', deathCause: 'tyfus' });
        dm.updatePerson(by('Josef').id, { birthPlace: 'Lipany', deathPlace: 'Chlumec', notes: 'sedlák' });
        dm.updatePerson(by('Anna').id, { birthPlace: 'Hořice', deathPlace: 'Jičín' });
    });
}

test.describe('loading the research version', () => {
    test('only loading: the values here that go, 8 rows then "and N more" (expand, hide), the amber box, Load and overwrite', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.setResearchSendMode(window.Strom.TreeManager.getActiveTreeId()!, 'off'));
        await editMany(page);
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, ['1 OCCU tesař']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page)).toContainText('Load the research version?');
        await expect(dialog(page).locator('.research-load-warn')).toHaveText('Changes from this tree are not sent to the research. These values here will be overwritten by the research version.');
        await expect(dialog(page).locator('thead')).toContainText('Person · 3');
        await expect(dialog(page).locator('thead')).toContainText('here → from research');
        const rows = dialog(page).locator('tbody tr');
        await expect(rows).toHaveCount(10);
        await expect(dialog(page).locator('tbody tr:visible')).toHaveCount(8);
        // A row: the person on its first row only, the fact, the value here struck through → none there.
        const jan = dialog(page).locator('tbody tr', { hasText: 'Birth · Place' }).filter({ hasText: 'Kolín' });
        await expect(jan.locator('.research-load-here')).toHaveText('Kolín');
        await expect(jan.locator('.research-load-there')).toHaveText('–');
        const more = dialog(page).locator('#research-load-more');
        await expect(more).toHaveText('and 2 more');
        await more.click();
        await expect(dialog(page).locator('tbody tr:visible')).toHaveCount(10);
        await expect(more).toHaveText('Hide');
        await more.click();
        await expect(dialog(page).locator('tbody tr:visible')).toHaveCount(8);
        await expect(dialog(page).locator('.research-load-added')).toHaveText('Added from the research: 1 fact');
        await expect(dialog(page).locator('.research-load-backup')).toHaveText('A backup is saved before loading; it can be restored.');
        await expect(dialog(page).getByRole('button', { name: 'Open as copy' })).toBeVisible();
        await dialog(page).getByRole('button', { name: 'Load and overwrite' }).click();
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
        expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Jan').birthPlace ?? '')).toBe('');
    });

    test('Cancel and Escape load nothing; a tree unchanged since: Load, nothing overwritten', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, ['1 BIRT', '2 PLAC Praha', '1 OCCU tesař']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page).locator('.research-load-warn')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        expect(await head(page)).not.toBe(NEW_HEAD);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await dialog(page).getByRole('button', { name: 'Cancel' }).click();
        expect(await head(page)).not.toBe(NEW_HEAD);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect(dialog(page).getByRole('button', { name: 'Open as copy' })).toHaveCount(0);
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
    });

    test('a married surname the research\'s version has and the tree here not: a row "– → Novák", not an added fact', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        bridge.head = NEW_HEAD;
        // Jan's record (the last before the family) gets the married NAME.
        bridge.treeGed = researchGed(NEW_HEAD, ['1 NAME Jan /Novák/', '2 TYPE married']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect(dialog(page)).toBeVisible();
        const row = dialog(page).locator('tbody tr', { hasText: 'Married surname' });
        await expect(row).toHaveCount(1);
        await expect(row).toContainText('Jan Fíšek');
        await expect(row.locator('.research-load-here')).toHaveText('–');
        await expect(row.locator('.research-load-there')).toHaveText('Novák');
        await expect(dialog(page).locator('.research-load-added')).toHaveCount(0);
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
        expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Jan').marriedSurname)).toBe('Novák');
    });

    test('a married surname suggestion hidden here stays hidden after the research\'s version loads (K3.1)', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        const anna = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Anna').dismissedMarriedSuggestion);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const id = (Object.values(dm.getData().persons) as any[]).find(p => p.firstName === 'Anna').id;
            dm.updatePerson(id, { dismissedMarriedSuggestion: 'Nováková' });
        });
        expect(await anna()).toBe('Nováková');
        // Nothing to send: hiding it leaves the tree in step with the research.
        await expect(page.locator('#research-menu-btn')).toHaveAttribute('aria-label', 'Research');
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, ['1 OCCU tesař']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
        expect(await anna()).toBe('Nováková');
    });
});

test.describe('loading the research version: the tree\'s settings (K077)', () => {
    const state = (page: Page) => page.evaluate(() => {
        const d = window.Strom.DataManager.getData();
        const name = (id: string | undefined) => id ? (d.persons as Record<string, { firstName: string }>)[id]?.firstName ?? id : null;
        const anna = (Object.values(d.persons) as any[]).find(p => p.firstName === 'Anna');
        return { person: d.defaultPersonId === '__last_focused__' ? 'last' : name(d.defaultPersonId), view: d.defaultView ?? null, focus: name(d.lastFocusPersonId),
            locked: !!anna?.isLocked, main: (Object.values(d.partnerships) as any[]).some(u => u.isPrimary) };
    });

    // A locked person and the main relationship are the app's settings: no change to send, the load asks nothing more and keeps them.
    test('a default person and the view last used stay after the research\'s version loads; "last viewed" keeps where the tree was left', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const by = (n: string) => (Object.values(dm.getData().persons) as any[]).find(p => p.firstName === n).id;
            dm.setDefaultPerson(by('Anna'));
            dm.setDefaultView('last');
            dm.updatePerson(by('Anna'), { isLocked: true });
            dm.updatePartnership((Object.values(dm.getData().partnerships)[0] as any).id, { isPrimary: true });
        });
        const set = { person: 'Anna', view: 'last', focus: null, locked: true, main: true };
        expect(await state(page)).toEqual(set);
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, ['1 OCCU tesař']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
        expect(await state(page)).toEqual(set);
        // "Last viewed": the person last focused stays too.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            dm.setDefaultPerson('__last_focused__' as any);
            dm.saveLastFocus((Object.values(dm.getData().persons) as any[]).find(p => p.firstName === 'Jan').id, 2, 1);
        });
        const third = 'a1b2c3d4e5f6';
        bridge.head = third;
        bridge.treeGed = researchGed(third, ['1 OCCU kovář']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(third);
        expect(await state(page)).toEqual({ ...set, person: 'last', focus: 'Jan' });
        expect(await page.evaluate(() => window.Strom.DataManager.getStartupFocus())).toMatchObject({ depthUp: 2, depthDown: 1 });
    });
});

test.describe('loading the research version: surname-variant groups', () => {
    const withGroups = (ged: string, groups: string[]) =>
        ged.replace('1 NOTE Fíškovi', ['1 NOTE Fíškovi', '1 NOTE Strom surname-variant groups', ...groups.map(g => `2 CONT ${g}`)].join('\n'));
    const groups = (page: Page) => page.evaluate(() => window.Strom.DataManager.getData().surnameVariants ?? null);

    test('a version without the groups keeps those of the tree; a version with groups brings its own', async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { ged: withGroups(researchGed(), ['Fíšek | Fyšek']) });
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        expect(await groups(page)).toEqual([['Fíšek', 'Fyšek']]);
        // A research that does not read the groups' NOTE sends its version without it.
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, ['1 OCCU tesař']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
        expect(await groups(page)).toEqual([['Fíšek', 'Fyšek']]);
        // Kept, the tree is still in step with the research: nothing waits to be sent.
        await expect(page.locator('#research-menu-btn')).toHaveAttribute('aria-label', 'Research');
        // A version with groups is the research's word.
        const third = 'a1b2c3d4e5f6';
        bridge.head = third;
        bridge.treeGed = withGroups(researchGed(third, ['1 OCCU tesař']), ['Fíšek | Fyšek | Fischek', 'Kmínková | Kminkowa']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(third);
        expect(await groups(page)).toEqual([['Fíšek', 'Fyšek', 'Fischek'], ['Kmínková', 'Kminkowa']]);
    });
});

test.describe('loading the research version: a note line by line', () => {
    const HERE_NOTE = 'Kovář v Smrkově.\n\nOženil se 1865 v Čapkově.';
    for (const width of [1440, 390]) {
        test(`${width} px: the research only added a paragraph – the note here not struck through, only the new paragraph marked`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await page.clock.install();
            await openResearch(page);
            const bridge = await fakeBridge(page, { accepts: ACCEPTS });
            await poll(page);
            await page.evaluate(() => window.Strom.UI.setResearchSendMode(window.Strom.TreeManager.getActiveTreeId()!, 'off'));
            await page.evaluate((note) => {
                const dm = window.Strom.DataManager;
                const jan = (Object.values(dm.getData().persons) as any[]).find(p => p.firstName === 'Jan');
                dm.updatePerson(jan.id, { notes: note });
            }, HERE_NOTE);
            bridge.head = NEW_HEAD;
            bridge.treeGed = researchGed(NEW_HEAD, ['1 NOTE Kovář v Smrkově.', '2 CONT', '2 CONT Oženil se 1865 v Čapkově.', '2 CONT', '2 CONT Křest v matrice Smrkov, fol. 12.']);
            await poll(page);
            await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
            await expect(dialog(page)).toBeVisible();
            const row = dialog(page).locator('tbody tr', { hasText: 'Note' });
            await expect(row).toHaveCount(1);
            const note = row.locator('.research-load-note');
            await expect(note).toBeVisible();
            // Nothing of the text here struck through: its lines kept as they are.
            await expect(row.locator('.research-load-here')).toHaveCount(0);
            await expect(note.locator('del')).toHaveCount(0);
            await expect(note.locator('.research-load-line--same').filter({ hasText: 'Kovář v Smrkově.' })).toHaveCount(1);
            await expect(note.locator('.research-load-line--same').filter({ hasText: 'Oženil se 1865 v Čapkově.' })).toHaveCount(1);
            expect(await note.locator('.research-load-line--same').first().evaluate(e => getComputedStyle(e).textDecorationLine)).toBe('none');
            // Only the new paragraph marked new.
            const added = note.locator('ins');
            await expect(added.filter({ hasText: /\S/ })).toHaveText(['Křest v matrice Smrkov, fol. 12.']);
            expect(await added.last().evaluate(e => getComputedStyle(e).fontWeight)).toBe('600');
            // Within the dialog.
            expect(await dialog(page).locator('.modal').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
            await dialog(page).locator('#research-load-ok').click();
            await expect.poll(() => head(page)).toBe(NEW_HEAD);
            expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Jan').notes))
                .toBe(`${HERE_NOTE}\n\nKřest v matrice Smrkov, fol. 12.`);
        });
    }

    test('a changed line: the old one struck through, the new one marked, the rest kept', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page, { accepts: ACCEPTS });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.setResearchSendMode(window.Strom.TreeManager.getActiveTreeId()!, 'off'));
        await page.evaluate((note) => {
            const dm = window.Strom.DataManager;
            const jan = (Object.values(dm.getData().persons) as any[]).find(p => p.firstName === 'Jan');
            dm.updatePerson(jan.id, { notes: note });
        }, HERE_NOTE);
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, ['1 NOTE Kovář a sedlák v Smrkově.', '2 CONT', '2 CONT Oženil se 1865 v Čapkově.']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        const note = dialog(page).locator('tbody tr', { hasText: 'Note' }).locator('.research-load-note');
        await expect(note.locator('del')).toHaveText(['Kovář v Smrkově.']);
        await expect(note.locator('ins')).toHaveText(['Kovář a sedlák v Smrkově.']);
        await expect(note.locator('.research-load-line--same').filter({ hasText: 'Oženil se 1865 v Čapkově.' })).toHaveCount(1);
        expect(await note.locator('del').evaluate(e => getComputedStyle(e).textDecorationLine)).toBe('line-through');
    });

    for (const width of [1440, 390]) {
        test(`${width} px: a child taken from its parents in the research: a row says the parents that go (B095)`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await page.clock.install();
            await openResearch(page);
            const bridge = await fakeBridge(page, { accepts: ACCEPTS });
            await poll(page);
            bridge.head = NEW_HEAD;
            bridge.treeGed = researchGed(NEW_HEAD).replace('\n1 FAMC @F0001@', '').replace('\n1 CHIL @P0003@', '');
            await poll(page);
            await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
            const rows = dialog(page).locator('tbody tr');
            await expect(rows).toHaveCount(1);
            await expect(rows.locator('.research-load-who')).toHaveText('Jan Fíšek');
            await expect(rows.locator('.research-load-field')).toHaveText('Parents');
            await expect(rows.locator('.research-load-here')).toHaveText('Josef Fíšek, Anna Svobodová');
            await expect(rows.locator('.research-load-there')).toHaveText('–');
            await expect(dialog(page)).not.toContainText('Nothing is overwritten here.');
            const box = dialog(page).locator('.modal-content, .modal').first();
            expect(await box.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
        });
    }
});

test.describe('loading the research version: a number added to a source', () => {
    const CITED = ['1 BIRT', '2 DATE 1866', '2 SOUR @S0001@', '1 OCCU kovář', '2 SOUR @S0001@'];
    const withImage = (ged: string): string => ged.replace('1 PAGE fol. 41\n1 REFN S0001',
        '1 PAGE fol. 41\n1 _STROM_IMAGE 51\n2 _STROM_DERIVED Y\n1 _STROM_LOCATOR fol. 41\n1 REFN S0001');
    for (const width of [1440, 390]) {
        test(`${width} px: the image found from the scans is one sentence, no row at each citation; loaded, the source has it`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await page.clock.install();
            await openResearch(page, { ged: researchGed(undefined, CITED) });
            const bridge = await fakeBridge(page, { accepts: ACCEPTS });
            await poll(page);
            bridge.head = NEW_HEAD;
            bridge.treeGed = withImage(researchGed(NEW_HEAD, CITED));
            await poll(page);
            await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
            await expect(dialog(page)).toBeVisible();
            await expect(dialog(page).locator('tbody tr')).toHaveCount(0);
            await expect(dialog(page).locator('.research-load-nothing')).toBeVisible();
            await expect(dialog(page).locator('.research-load-numbers')).toHaveText(['Image number added in 1 source.']);
            expect(await dialog(page).locator('.modal').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
            await dialog(page).locator('#research-load-ok').click();
            await expect.poll(() => head(page)).toBe(NEW_HEAD);
            const src = await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().sources ?? {}) as any[])
                .find(s => s.title === 'Oddací matrika Čapkov'));
            expect(src).toMatchObject({ image: '51', imageDerived: true, reference: 'fol. 41' });
        });
    }
});

test.describe('loading the research version: a census the research writes as EVEN / TYPE (K052)', () => {
    /** Jan's census as the research keeps a custom fact so named: the tree stores it as a census. */
    const CENSUS = ['1 EVEN', '2 TYPE Sčítání lidu', '2 DATE 31 DEC 1890', '2 PLAC Čapkov', '2 NOTE Zápis: „Fíšek Jan, syn“'];

    test('the same version under a new head is taken without asking; a newer one asks with no census row', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.clock.install();
        await openResearch(page, { ged: researchGed(HEAD, CENSUS) });
        const bridge = await fakeBridge(page, { accepts: ACCEPTS, treeGed: researchGed(HEAD, CENSUS) });
        await poll(page);
        const janEvents = () => page.evaluate(() => ((Object.values(window.Strom.DataManager.getData().persons) as any[])
            .find(p => p.firstName === 'Jan').events ?? []).map((e: { type: string; customLabel?: string }) => e.customLabel ? `${e.type}:${e.customLabel}` : e.type));
        expect(await janEvents()).toEqual(['census']);
        // The very same tree under the very same head (nothing new, e.g. a device paired again): nothing asked either.
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect(page.locator('.toast', { hasText: 'In sync with the research' }).first()).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        expect(await head(page)).toBe(HEAD);
        // The very same tree, its head moved on: taken, nothing asked.
        bridge.head = NEW_HEAD;
        bridge.treeGed = researchGed(NEW_HEAD, CENSUS);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect.poll(() => head(page)).toBe(NEW_HEAD);
        await expect(dialog(page)).toHaveCount(0);
        // A newer version adding an occupation: the census is no value that goes, nor one added.
        const NEWER = '5e4d3c2b1a09';
        bridge.head = NEWER;
        bridge.treeGed = researchGed(NEWER, [...CENSUS, '1 OCCU tesař']);
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page).locator('tbody tr')).toHaveCount(0);
        await expect(dialog(page).locator('.research-load-nothing')).toHaveText('Nothing here will be overwritten.');
        await expect(dialog(page).locator('.research-load-added')).toHaveText('Added from the research: 1 fact');
        await dialog(page).locator('#research-load-ok').click();
        await expect.poll(() => head(page)).toBe(NEWER);
        expect(await janEvents()).toEqual(['census', 'occupation']);
    });
});

test.describe('loading the research version: a source\'s note (N4, N5)', () => {
    const CITED = ['1 BIRT', '2 DATE 1866', '2 SOUR @S0001@'];
    const noted = (ged: string, note: string): string => ged.replace('1 REFN S0001', `1 NOTE ${note}\n1 REFN S0001`);
    for (const width of [1440, 390]) {
        test(`${width} px: a note here the version replaces is a row of its source, no citation gone, not "nothing"`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await page.clock.install();
            // The note as sent from here and taken; then undone in the research (sync undo): the old one under a new head.
            await openResearch(page, { ged: noted(researchGed(undefined, CITED), 'Folio torn, read by lamp') });
            const bridge = await fakeBridge(page, { accepts: ACCEPTS });
            await poll(page);
            bridge.head = NEW_HEAD;
            bridge.treeGed = noted(researchGed(NEW_HEAD, CITED), 'Folio torn');
            await poll(page);
            await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
            await expect(dialog(page)).toBeVisible();
            const rows = dialog(page).locator('tbody tr');
            await expect(rows).toHaveCount(1);
            await expect(rows.locator('.research-load-who')).toHaveText('Oddací matrika Čapkov');
            await expect(rows.locator('.research-load-field')).toHaveText('Source note');
            await expect(rows.locator('del')).toHaveText('Folio torn, read by lamp');
            await expect(rows.locator('ins')).toHaveText('Folio torn');
            await expect(dialog(page).locator('thead th').first()).toHaveText('Source');
            await expect(dialog(page).locator('.research-load-nothing')).toHaveCount(0);
            await expect(dialog(page)).toContainText('A backup is saved before loading');
            expect(await dialog(page).locator('.modal').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
            await dialog(page).locator('#research-load-ok').click();
            await expect.poll(() => head(page)).toBe(NEW_HEAD);
            expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().sources ?? {}) as any[]).find(s => s.refn === 'S0001').note)).toBe('Folio torn');
        });
    }
});
