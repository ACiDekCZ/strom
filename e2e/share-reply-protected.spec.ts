import { test, expect, Page, Browser, TestInfo, Locator } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, seedTree, waitForPersist, choosePrivacyIn, chooseSendBack, mergeCompare, mergeSetScope, mergeWrite, mergeDone, mergeToStep5, expectMergeCount, mergeDetail } from './helpers.js';

/**
 * "Send to family" there and back with the living protected (Initials, the
 * default), as a relative really answers (1210):
 * - C4: the reply to the FIRST of two shares of the tree is still a reply
 *   (the merge offer, not "Import as a new tree"), the whole file and the
 *   change packet alike;
 * - C5: merging the returned whole file joins the protected living with the
 *   tree's people by their ids: step 2 has nothing to decide and only the
 *   relative's addition is new;
 * - C9: written into the tree (whole file and change packet), the protected
 *   living take nothing of their shape in the reply: no initials as other
 *   spellings of the name, the dates stay whole;
 * - C8: the relative's edit of the protected Radim does not vanish silently:
 *   step 5 of the merge and the change packet's preview list it as not taken
 *   over, with the details, never their values;
 *
 * Shared files are served AS strom.html (route), as in share-packets.spec.ts.
 * All people are invented.
 */

test.describe.configure({ timeout: 90_000 });

/** Living: Radim, Alena, Petra, Ondřej (protected by Initials); the rest died. */
const FAMILY = {
    radim: { firstName: 'Radim', lastName: 'Klenovec', birthDate: '1958-06-12', birthPlace: 'Tábor', parents: ['otakar', 'zdenka'], partners: ['alena'] },
    otakar: { firstName: 'Otakar', lastName: 'Klenovec', birthDate: '1931-05-14', deathDate: '2004-02-01', parents: ['bohuslav', 'marta'], partners: ['zdenka'] },
    zdenka: { firstName: 'Zdenka', lastName: 'Klenovcová', gender: 'female' as const, birthDate: '1934-08-30', deathDate: '2010-10-10', partners: ['otakar'] },
    bohuslav: { firstName: 'Bohuslav', lastName: 'Klenovec', birthDate: '1901-03-02', deathDate: '1968-11-20', partners: ['marta'] },
    marta: { firstName: 'Marta', lastName: 'Klenovcová', gender: 'female' as const, birthDate: '1905-04-17', deathDate: '1983-01-09', partners: ['bohuslav'] },
    alena: { firstName: 'Alena', lastName: 'Klenovcová', gender: 'female' as const, birthDate: '1960-09-03', partners: ['radim'] },
    petra: { firstName: 'Petra', lastName: 'Klenovcová', gender: 'female' as const, birthDate: '1985-01-20', parents: ['radim', 'alena'] },
    ondrej: { firstName: 'Ondřej', lastName: 'Klenovec', birthDate: '1988-07-07', parents: ['radim', 'alena'] },
};

/** Serve `filePath` as /strom.html for the next navigation(s) of `page`, then open it. */
async function openFileAsApp(page: Page, filePath: string): Promise<void> {
    const body = readFileSync(filePath, 'utf-8');
    await page.route('**/strom.html', route => route.fulfill({ body, contentType: 'text/html; charset=utf-8' }));
    await openApp(page);
    await page.unroute('**/strom.html');
}

/**
 * Share dialog → Create file to send; the file's path. A relative's "Send
 * back" (spec 179 §1) picks its tile and keeps the share's protection;
 * `privacy: 'full'` there is the whole file a relative on an older app (3.37)
 * could make with Full chosen.
 */
async function createShareFile(page: Page, testInfo: TestInfo, file: string, opts: { privacy?: 'full'; scope?: 'changes' } = {}): Promise<string> {
    const share = page.locator('#share-modal');
    await expect(share).toBeVisible();
    await share.locator('#share-sender-name').fill(opts.scope || opts.privacy ? 'Bratranec' : 'Radim');
    const back = await share.locator('#share-back-scope').isVisible();
    if (back && opts.privacy === 'full') {
        await share.getByRole('button', { name: 'Cancel' }).click();
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.evaluate(() => {
                const S = window.Strom;
                const treeId = S.TreeManager.getActiveTreeId()!;
                const replyToExportId = S.TreeManager.getTreeMetadata(treeId)!.receivedExportId!;
                return S.AppExporter.exportApp(treeId, null, 'full', false, { shared: true, senderName: 'Bratranec', replyToExportId });
            }),
        ]);
        const path = testInfo.outputPath(file);
        await download.saveAs(path);
        return path;
    }
    if (back) {
        // No choice of protection: the share's (spec 179 K1.1).
        await expect(share.locator('#share-privacy-section input[type="radio"]')).toHaveCount(0);
        await chooseSendBack(share, opts.scope === 'changes' ? 'changes' : 'whole');
    } else if (opts.privacy) {
        await choosePrivacyIn(share, '#share-privacy-section', opts.privacy);
    } else {
        // The default protects the living: Initials.
        await expect(share.locator('#share-privacy-section input[type="radio"][value="initials"]')).toBeChecked();
    }
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        share.locator('#share-submit').click(),
    ]);
    const path = testInfo.outputPath(file);
    await download.saveAs(path);
    await expect(share).toBeHidden();
    return path;
}

/** Owner: the family seeded, shared whole twice (A, then B): returns A. */
async function ownerSharesTwice(page: Page, testInfo: TestInfo): Promise<string> {
    await openApp(page);
    await seedTree(page, FAMILY, 'Klenovcovi', 'radim');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const first = await createShareFile(page, testInfo, 'share-a.html');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    await createShareFile(page, testInfo, 'share-b.html');
    return first;
}

/**
 * Relative: opens share A, adds Otakar's sister Jaroslava, edits the protected
 * Radim (birth place, note), and sends back the whole file (full data, as an
 * older app could) and the change packet. Returns both paths.
 */
async function relativeAnswers(browser: Browser, sharedPath: string, testInfo: TestInfo): Promise<{ whole: string; packet: string }> {
    const ctx = await browser.newContext();
    const rel = await ctx.newPage();
    await openFileAsApp(rel, sharedPath);
    const welcome = rel.locator('#share-welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();
    // Radim reaches the relative protected: initials and the birth year only.
    const radim = await rel.evaluate(() => window.Strom.DataManager.getData().persons['radim' as never] as { firstName: string; birthDate?: string; birthPlace?: string });
    expect(radim).toMatchObject({ firstName: 'R.', birthDate: '1958' });
    expect(radim.birthPlace).toBeUndefined();
    await rel.evaluate(() => {
        const DM = window.Strom.DataManager;
        const sister = DM.createPerson({ firstName: 'Jaroslava', lastName: 'Klenovcová', gender: 'female', birthDate: '1936-02-11', deathDate: '2015-06-01' } as never);
        DM.addParentChild('bohuslav' as never, sister.id);
        DM.updatePerson('radim' as never, { birthPlace: 'Jihlava', notes: 'Doplnil bratranec.' });
    });
    await waitForPersist(rel, 'Jaroslava');
    await waitForPersist(rel, 'Jihlava');

    await rel.locator('#collab-bar .collab-send').click();
    const whole = await createShareFile(rel, testInfo, 'reply-whole.html', { privacy: 'full' });
    await rel.locator('#collab-bar .collab-send').click();
    const packet = await createShareFile(rel, testInfo, 'reply.strom-changes.json', { scope: 'changes' });
    await ctx.close();
    return { whole, packet };
}

test('C4: a reply to the first of two shares is recognised (whole file and change packet)', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { whole, packet } = await relativeAnswers(browser, first, testInfo);

    await page.locator('#html-input').setInputFiles(whole);
    const reply = page.locator('#share-reply-modal');
    await expect(reply).toBeVisible();
    await expect(page.locator('#share-reply-title')).toHaveText('Bratranec returned the tree');
    await reply.locator('[data-dismiss]').click();
    await expect(reply).toBeHidden();

    await page.locator('#file-input').setInputFiles(packet);
    await expect(page.locator('#share-packet-modal')).toBeVisible();
    await expect(page.locator('#share-packet-title')).toHaveText('Bratranec sent changes');
});

/** Owner: open the reply file → Review and merge → step 2 compared. */
async function mergeReply(page: Page, replyPath: string) {
    await page.locator('#html-input').setInputFiles(replyPath);
    const reply = page.locator('#share-reply-modal');
    await expect(reply).toBeVisible();
    await reply.getByRole('button', { name: 'Review and merge' }).click();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    return wizard;
}

test('C5: the returned whole file joins the protected living by id, nothing doubles', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { whole } = await relativeAnswers(browser, first, testInfo);
    const wizard = await mergeReply(page, whole);
    await expectMergeCount(wizard, 'pending', 0);
    await expectMergeCount(wizard, 'added', 1);
    await expectMergeCount(wizard, 'joined', Object.keys(FAMILY).length);
});

test('a reply whose kept state was deleted: said so, and it merges all the same (B093)', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { whole, packet } = await relativeAnswers(browser, first, testInfo);
    await page.evaluate(() => new Promise<void>(resolve => {
        const open = indexedDB.open('strom-db');
        open.onsuccess = () => {
            const tx = open.result.transaction('shareBaselines', 'readwrite');
            tx.objectStore('shareBaselines').clear();
            tx.oncomplete = () => { open.result.close(); resolve(); };
        };
    }));
    // The changes alone need that state: said, nothing opens.
    await page.locator('#file-input').setInputFiles(packet);
    await expect(page.getByText('The state these changes follow is not kept in this browser')).toBeVisible();
    await expect(page.locator('#share-packet-modal')).toBeHidden();
    await page.keyboard.press('Escape');
    // The whole tree merges.
    await page.locator('#html-input').setInputFiles(whole);
    await expect(page.locator('#share-reply-privacy')).toContainText('is not kept in this browser, so the reply cannot be compared with it');
    await page.locator('#share-reply-modal').getByRole('button', { name: 'Review and merge' }).click();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toContainText('is not kept in this browser');
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'added', 1);
    await expectMergeCount(wizard, 'joined', Object.keys(FAMILY).length);
});

/** The tree's protected living after the write: names, other spellings and birth dates. */
async function livingAfter(page: Page) {
    return page.evaluate(() => {
        const persons = window.Strom.DataManager.getData().persons as Record<string, { firstName: string; lastName: string; birthDate?: string; birthPlace?: string; nameVariants?: unknown[] }>;
        return ['radim', 'alena', 'petra', 'ondrej'].map(id => {
            const p = persons[id];
            return { id, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, birthPlace: p.birthPlace, variants: p.nameVariants?.length ?? 0 };
        });
    });
}

function expectUntouched(rows: Awaited<ReturnType<typeof livingAfter>>) {
    for (const r of rows) {
        const f = FAMILY[r.id as keyof typeof FAMILY] as { firstName: string; lastName: string; birthDate: string; birthPlace?: string };
        expect(r, r.id).toEqual({ id: r.id, firstName: f.firstName, lastName: f.lastName, birthDate: f.birthDate, birthPlace: f.birthPlace, variants: 0 });
    }
}

test('C9: the whole reply written with the differences leaves the protected living as they are', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { whole } = await relativeAnswers(browser, first, testInfo);
    const wizard = await mergeReply(page, whole);
    await mergeSetScope(page, 'c');
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    expectUntouched(await livingAfter(page));
    const sisters = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).filter(p => p.firstName === 'Jaroslava').length);
    expect(sisters).toBe(1);
});

test('C9: the change packet reviewed in detail and written leaves the protected living as they are', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { packet } = await relativeAnswers(browser, first, testInfo);
    await page.locator('#file-input').setInputFiles(packet);
    const preview = page.locator('#share-packet-modal');
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: 'Review in detail' }).click();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'pending', 0);
    await mergeSetScope(page, 'b');
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    expectUntouched(await livingAfter(page));
});

/** Step 5: Not taken over holds Radim with the details the relative changed. */
async function expectHeldBackInStep5(wizard: Locator) {
    await mergeToStep5(wizard);
    await mergeDetail(wizard);
    const head = wizard.locator('.merge-s5-gh[data-group="notTaken"]');
    await expect(head.locator('.merge-s5-gsum')).toHaveText('protected living people 1');
    await wizard.locator('[data-toggle="notTaken"]').click();
    const row = wizard.locator('.merge-s5-row[data-key="h:radim"]');
    await expect(row.locator('.merge-s5-name')).toHaveText('Radim Klenovec');
    await expect(row.locator('.merge-s5-text')).toHaveText('protected living person, changed in the reply: Birth place, Notes');
    await expect(row.locator('input')).not.toBeChecked();
}

test('C8: the relative\'s edit of a protected person is listed as not taken over (whole file)', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { whole } = await relativeAnswers(browser, first, testInfo);
    const wizard = await mergeReply(page, whole);
    await expectHeldBackInStep5(wizard);
});

test('C8: the relative\'s edit of a protected person is listed as not taken over (change packet)', async ({ page, browser }, testInfo) => {
    const first = await ownerSharesTwice(page, testInfo);
    const { packet } = await relativeAnswers(browser, first, testInfo);
    const raw = readFileSync(packet, 'utf-8');
    expect(JSON.parse(raw).heldBack).toEqual([{ id: 'radim', fields: ['birthPlace', 'notes'] }]);
    expect(raw).not.toContain('Jihlava');

    await page.locator('#file-input').setInputFiles(packet);
    const preview = page.locator('#share-packet-modal');
    await expect(preview).toBeVisible();
    const held = preview.locator('.share-packet-held');
    await expect(held.locator('h3')).toHaveText('Not taken over: protected living people');
    await expect(held.locator('li')).toHaveText(['Radim Klenovec (*1958) — changed: Birth place, Notes']);
    await preview.getByRole('button', { name: 'Review in detail' }).click();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await expectHeldBackInStep5(wizard);
});

/**
 * Spec 179 (K1.2, K5.1, K5.2): Otakar and Radim born at Tábor čp. 7, the house
 * named "Na Vršku" with its location hidden. The relative renames the house
 * (the share carried no name: Radim lives) and adds Radim's living grandson
 * Vilém with details; both the change packet and the whole file (Initials)
 * carry Vilém whole, and neither writes the house's name into the tree.
 */
const HOUSE = 'tabor|7';
const FAMILY_HOUSE = {
    ...FAMILY,
    otakar: { ...FAMILY.otakar, birthPlace: 'Tábor', birthAddress: 'čp. 7' },
    radim: { ...FAMILY.radim, birthAddress: 'čp. 7' },
};

async function ownerSharesHouse(page: Page, testInfo: TestInfo): Promise<string> {
    await openApp(page);
    await seedTree(page, FAMILY_HOUSE, 'Klenovcovi', 'radim');
    const stored = await page.evaluate((id) => window.Strom.DataManager.setHouseUserData(id as never,
        { name: 'Na Vršku', location: { lat: 49.41, lng: 14.67, how: 'manual' }, hideLocation: true } as never, 'Tábor čp. 7'), HOUSE);
    expect(stored).toBe(true);
    await waitForPersist(page, 'Na Vršku');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    return createShareFile(page, testInfo, 'share-house.html');
}

async function relativeAddsAndRenames(browser: Browser, sharedPath: string, testInfo: TestInfo): Promise<{ whole: string; wholeFull: string; packet: string }> {
    const ctx = await browser.newContext();
    const rel = await ctx.newPage();
    await openFileAsApp(rel, sharedPath);
    const welcome = rel.locator('#share-welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();
    // The share carried the house without its name and location.
    expect(await rel.evaluate((id) => window.Strom.DataManager.getData().houses?.[id as never] ?? null, HOUSE)).toEqual({ hideLocation: true });
    await rel.evaluate((id) => {
        const DM = window.Strom.DataManager;
        const grandson = DM.createPerson({ firstName: 'Vilém', lastName: 'Klenovec', gender: 'male', birthDate: '2012-05-04', birthPlace: 'Písek', notes: 'Vnuk.' } as never);
        DM.addParentChild('petra' as never, grandson.id);
        DM.setHouseUserData(id as never, { name: 'U Vršků', hideLocation: true } as never, 'Tábor čp. 7');
    }, HOUSE);
    await waitForPersist(rel, 'Vilém');
    await waitForPersist(rel, 'U Vršků');

    await rel.locator('#collab-bar .collab-send').click();
    const whole = await createShareFile(rel, testInfo, 'reply-house.html');
    await rel.locator('#collab-bar .collab-send').click();
    const wholeFull = await createShareFile(rel, testInfo, 'reply-house-full.html', { privacy: 'full' });
    await rel.locator('#collab-bar .collab-send').click();
    const packet = await createShareFile(rel, testInfo, 'reply-house.strom-changes.json', { scope: 'changes' });
    await ctx.close();
    return { whole, wholeFull, packet };
}

async function treeAfter(page: Page) {
    return page.evaluate((id) => {
        const data = window.Strom.DataManager.getData();
        const vilem = Object.values(data.persons).find(p => p.firstName === 'Vilém' || p.lastName === 'K.' && p.birthDate?.startsWith('2012'));
        return { house: data.houses?.[id as never]?.name, vilem: vilem && { firstName: vilem.firstName, lastName: vilem.lastName, birthDate: vilem.birthDate, birthPlace: vilem.birthPlace } };
    }, HOUSE);
}
const VILEM = { firstName: 'Vilém', lastName: 'Klenovec', birthDate: '2012-05-04', birthPlace: 'Písek' };

test('179: the change packet carries the added grandson whole and names the protected house, Accept keeps its name', async ({ page, browser }, testInfo) => {
    const shared = await ownerSharesHouse(page, testInfo);
    const { packet } = await relativeAddsAndRenames(browser, shared, testInfo);
    const raw = readFileSync(packet, 'utf-8');
    const json = JSON.parse(raw);
    expect(json.heldBack).toEqual([{ id: HOUSE, kind: 'house', name: 'Tábor čp. 7', fields: ['houseName'] }]);
    expect(raw).not.toContain('U Vršků');
    expect(json.persons.added).toEqual([expect.objectContaining(VILEM)]);

    await page.locator('#file-input').setInputFiles(packet);
    const preview = page.locator('#share-packet-modal');
    await expect(preview).toBeVisible();
    const held = preview.locator('.share-packet-held');
    await expect(held.locator('h3')).toHaveText('Not taken over: protected living people and houses');
    await expect(held.locator('li.share-packet-house')).toHaveText('Tábor čp. 7 · Na Vršku — protected house, changed: Name');
    await expect(preview.locator('.share-packet-section', { hasText: 'New people' })).toContainText('Vilém Klenovec');
    await preview.getByRole('button', { name: 'Accept changes' }).click();
    await expect(preview).toBeHidden();
    await expect.poll(() => treeAfter(page)).toEqual({ house: 'Na Vršku', vilem: VILEM });
});

/** Owner: open a returned whole file, the share's protection known (no note), step 2 compared. */
async function mergeHouseReply(page: Page, path: string): Promise<Locator> {
    await page.locator('#html-input').setInputFiles(path);
    const reply = page.locator('#share-reply-modal');
    await expect(reply).toBeVisible();
    await expect(page.locator('#share-reply-privacy')).toBeHidden();
    await reply.getByRole('button', { name: 'Review and merge' }).click();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await expectMergeCount(wizard, 'added', 1);
    return wizard;
}

test('179: the whole file under Initials carries the added grandson whole, no house name, and names the protected house', async ({ page, browser }, testInfo) => {
    const shared = await ownerSharesHouse(page, testInfo);
    const { whole } = await relativeAddsAndRenames(browser, shared, testInfo);
    // The file names the changed protected house, which details only (spec 179 K5.2), never the relative's name for it.
    const html = readFileSync(whole, 'utf8');
    expect(html).not.toContain('U Vršků');
    const wizard = await mergeHouseReply(page, whole);
    await mergeToStep5(wizard);
    await mergeDetail(wizard);
    // Step 5 lists it under Not taken over, by the tree's name for it (paired by its id).
    await expect(wizard.locator('.merge-s5-gh[data-group="notTaken"] .merge-s5-gsum')).toHaveText('protected houses 1');
    await wizard.locator('[data-toggle="notTaken"]').click();
    const row = wizard.locator(`.merge-s5-row[data-key="hh:${HOUSE}"]`);
    await expect(row.locator('.merge-s5-name')).toHaveText('Tábor čp.\u00a07 · Na Vršku');
    await expect(row.locator('.merge-s5-text')).toHaveText('protected house, changed in the reply: Name');
    await expect(row.locator('input')).toBeDisabled();
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    await expect.poll(() => treeAfter(page)).toEqual({ house: 'Na Vršku', vilem: VILEM });
});

test('179: the whole file in full names the protected house in step 5, the write keeps its name', async ({ page, browser }, testInfo) => {
    const shared = await ownerSharesHouse(page, testInfo);
    const { wholeFull } = await relativeAddsAndRenames(browser, shared, testInfo);
    const wizard = await mergeHouseReply(page, wholeFull);
    await mergeToStep5(wizard);
    await mergeDetail(wizard);
    await expect(wizard.locator('.merge-s5-gh[data-group="notTaken"] .merge-s5-gsum')).toHaveText('protected houses 1');
    await wizard.locator('[data-toggle="notTaken"]').click();
    const row = wizard.locator(`.merge-s5-row[data-key="hh:${HOUSE}"]`);
    await expect(row.locator('.merge-s5-name')).toHaveText('Tábor čp.\u00a07 · Na Vršku');
    await expect(row.locator('.merge-s5-text')).toHaveText('protected house, changed in the reply: Name');
    await expect(row.locator('input')).not.toBeChecked();
    await expect(row.locator('input')).toBeDisabled();
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    await expect.poll(() => treeAfter(page)).toEqual({ house: 'Na Vršku', vilem: VILEM });
});

/**
 * Spec 179 §5 (K2.1): the relative corrects Bohuslav's birth date and adds a
 * note to Otakar (both died: shared whole). The reply window counts what it
 * brings against the share, Import as a new tree a link under the two
 * choices; step 1 starts at "Changes from the share" with its counts, on a
 * phone a)–d) wait behind More options; merged, the fixes are in the tree.
 */
test('179: a reply\'s fixes of people already in the tree are merged under scope s)', async ({ page, browser }, testInfo) => {
    await openApp(page);
    await seedTree(page, FAMILY, 'Klenovcovi', 'radim');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const shared = await createShareFile(page, testInfo, 'share-fixes.html');

    const ctx = await browser.newContext();
    const rel = await ctx.newPage();
    await openFileAsApp(rel, shared);
    await rel.locator('#share-welcome-modal').getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();
    await rel.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.updatePerson('bohuslav' as never, { birthDate: '1901-03-12' });
        DM.updatePerson('otakar' as never, { notes: 'Pracoval na dráze.' });
    });
    await waitForPersist(rel, 'Pracoval na dráze.');
    await rel.locator('#collab-bar .collab-send').click();
    const whole = await createShareFile(rel, testInfo, 'reply-fixes.html', { privacy: 'full' });
    await ctx.close();

    await page.locator('#html-input').setInputFiles(whole);
    const reply = page.locator('#share-reply-modal');
    await expect(reply).toBeVisible();
    await expect(page.locator('#share-reply-intro')).toHaveText(/^The file replies to the share “Klenovcovi” \(.+\) and brings changes to 2 people \(date, note\)\.$/);
    const buttons = reply.locator('.share-welcome-buttons > button');
    await expect(buttons).toHaveText(['Just look first', 'Review and merge', 'Import as a new tree']);
    await expect(reply.locator('.share-reply-import')).toHaveClass(/link-button/);
    await reply.getByRole('button', { name: 'Review and merge' }).click();

    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    // The reply's own option is the recommended one: said in a sentence, a)-d) behind More options (spec 204 §4).
    await expect(wizard.locator('.merge-s1-scope')).toHaveCount(0);
    await expect(wizard.locator('#merge-s1-said')).toBeVisible();
    await expect(wizard.locator('#merge-s1-share')).toHaveText(/^Against the share of .+ the file brings: fixes to people already in the tree 2 \(date, note\)\.$/);

    // On a phone the same.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await wizard.locator('.merge-s1-more').click();
    await expect(wizard.locator('.merge-s1-scope[data-scope="s"] input')).toBeChecked();
    await expect(wizard.locator('.merge-s1-scope')).toHaveCount(5);
    await mergeSetScope(page, 'a');
    await expect(wizard.locator('#merge-s1-share-warn')).toHaveText('The file changes 2 details of people already in the tree; the option “Only missing people” does not take them over.');
    await mergeSetScope(page, 's');
    await expect(wizard.locator('#merge-s1-share-warn')).toHaveCount(0);
    await page.setViewportSize(size);

    await mergeCompare(wizard);
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    await expect.poll(() => page.evaluate(() => {
        const persons = window.Strom.DataManager.getData().persons as Record<string, { birthDate?: string; notes?: string }>;
        return { bohuslav: persons.bohuslav.birthDate, otakar: persons.otakar.notes };
    })).toEqual({ bohuslav: '1901-03-12', otakar: 'Pracoval na dráze.' });
});

/**
 * B078: Otakar and Bohuslav were born at places named by a living person each;
 * the share writes both "dům R. K., Tábor". The relative moves that place and
 * renames the house there: nobody can tell which of the two it is, so the tree
 * keeps its own of each, and the preview and the merge say so.
 */
const [DUM_RADIM, DUM_RUT] = ['dům Radim Klenovec, Tábor', 'dům Rút Klenovcová, Tábor'];
const FAMILY_ALIKE = {
    ...FAMILY,
    otakar: { ...FAMILY.otakar, birthPlace: DUM_RADIM, birthAddress: 'čp. 7' },
    bohuslav: { ...FAMILY.bohuslav, birthPlace: DUM_RUT, birthAddress: 'čp. 7' },
    rut: { firstName: 'Rút', lastName: 'Klenovcová', gender: 'female' as const, birthDate: '1990-02-03', parents: ['radim', 'alena'] },
};
const ownPlaces = (page: Page) => page.evaluate(() => {
    const d = window.Strom.DataManager.getData();
    return { otakar: d.persons['otakar' as never]['birthPlace' as never], bohuslav: d.persons['bohuslav' as never]['birthPlace' as never], places: d.places, houses: d.houses };
});

test('B078: a place moved under words two places were shared with is told, each keeps its own (packet and whole file)', async ({ page, browser }, testInfo) => {
    await openApp(page);
    await seedTree(page, FAMILY_ALIKE, 'Klenovcovi', 'radim');
    await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.setPlaceGeos(new Map([['dum radim klenovec tabor', { lat: 49.41, lon: 14.67, origin: 'hand' }]]) as never);
        DM.setPlaceGeos(new Map([['dum rut klenovcova tabor', { lat: 49.52, lon: 14.71, origin: 'hand' }]]) as never);
        DM.setHouseUserData('dum radim klenovec tabor|7' as never, { name: 'Na Vršku' } as never, 'x');
        DM.setHouseUserData('dum rut klenovcova tabor|7' as never, { name: 'Na Potoce' } as never, 'x');
    });
    await waitForPersist(page, 'Na Potoce');
    const before = await ownPlaces(page);
    expect(Object.keys(before.places ?? {})).toHaveLength(2);
    expect(Object.keys(before.houses ?? {})).toHaveLength(2);
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const shared = await createShareFile(page, testInfo, 'share-alike.html');

    const ctx = await browser.newContext();
    const rel = await ctx.newPage();
    await openFileAsApp(rel, shared);
    await rel.locator('#share-welcome-modal').getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();
    expect(await rel.evaluate(() => window.Strom.DataManager.getData().persons['otakar' as never]['birthPlace' as never])).toBe('dům R. K., Tábor');
    await rel.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.setPlaceGeos(new Map([['dum r k tabor', { lat: 1, lon: 2, origin: 'hand' }]]) as never);
        DM.updatePerson('otakar' as never, { notes: 'Pracoval na dráze.' });
    });
    await waitForPersist(rel, 'Pracoval na dráze.');
    await rel.locator('#collab-bar .collab-send').click();
    const whole = await createShareFile(rel, testInfo, 'reply-alike.html');
    await rel.locator('#collab-bar .collab-send').click();
    const packet = await createShareFile(rel, testInfo, 'reply-alike.strom-changes.json', { scope: 'changes' });
    await ctx.close();

    // The whole file: step 5 lists both places as not taken over.
    await page.locator('#html-input').setInputFiles(whole);
    await page.locator('#share-reply-modal').getByRole('button', { name: 'Review and merge' }).click();
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await mergeCompare(wizard);
    await mergeToStep5(wizard);
    await mergeDetail(wizard);
    await expect(wizard.locator('.merge-s5-gh[data-group="notTaken"] .merge-s5-gsum')).toHaveText('places written alike in the share 2');
    await wizard.locator('[data-toggle="notTaken"]').click();
    const rows = wizard.locator('.merge-s5-row[data-key^="hp:"]');
    await expect(rows.locator('.merge-s5-name')).toHaveText([DUM_RADIM, DUM_RUT]);
    await expect(rows.first().locator('.merge-s5-text')).toHaveText('Location: changed in the reply, written in the share as another place');
    await mergeWrite(wizard, 'tree');
    await mergeDone(wizard);
    expect(await ownPlaces(page)).toEqual(before);

    // The change packet: the same two in the preview, Accept keeps them.
    await openApp(page);
    await page.locator('#file-input').setInputFiles(packet);
    const preview = page.locator('#share-packet-modal');
    await expect(preview).toBeVisible();
    await expect(preview.locator('.share-packet-decide li')).toHaveCount(2);
    await expect(preview.locator('.share-packet-decide li').first()).toContainText(DUM_RADIM);
});

/**
 * The same, but the owner changed the tree between the share and the reply: the
 * words of the share fit one place only now. The share as it was sent (kept
 * here) says it was two, so the change is still nobody's.
 */
test('B078: a place shared alike with another is told also when the tree changed since the share', async ({ page, browser }, testInfo) => {
    await openApp(page);
    await seedTree(page, FAMILY_ALIKE, 'Klenovcovi', 'radim');
    await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.setPlaceGeos(new Map([['dum radim klenovec tabor', { lat: 49.41, lon: 14.67, origin: 'hand' }]]) as never);
        DM.setPlaceGeos(new Map([['dum rut klenovcova tabor', { lat: 49.52, lon: 14.71, origin: 'hand' }]]) as never);
        DM.setHouseUserData('dum rut klenovcova tabor|7' as never, { name: 'Na Potoce' } as never, 'x');
    });
    await waitForPersist(page, 'Na Potoce');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const shared = await createShareFile(page, testInfo, 'share-since.html');

    const ctx = await browser.newContext();
    const rel = await ctx.newPage();
    await openFileAsApp(rel, shared);
    await rel.locator('#share-welcome-modal').getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();
    await rel.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.setPlaceGeos(new Map([['dum r k tabor', { lat: 1, lon: 2, origin: 'hand' }]]) as never);
        DM.updatePerson('otakar' as never, { notes: 'Pracoval na dráze.' });
    });
    await waitForPersist(rel, 'Pracoval na dráze.');
    await rel.locator('#collab-bar .collab-send').click();
    const packet = await createShareFile(rel, testInfo, 'since.strom-changes.json', { scope: 'changes' });
    await ctx.close();

    const edits: [string, object, object][] = [
        ['radim', { deathDate: '2026-01-05' }, { deathDate: '' }],
        ['radim', { lastName: 'Vranovský' }, { lastName: 'Klenovec' }],
        ['otakar', { birthPlace: 'Tábor' }, { birthPlace: DUM_RADIM }],
        ['otakar', { birthPlace: '', birthAddress: '' }, { birthPlace: DUM_RADIM, birthAddress: 'čp. 7' }],
    ];
    const preview = page.locator('#share-packet-modal');
    for (const [id, edit, back] of edits) {
        await page.evaluate(([who, what]) => window.Strom.DataManager.updatePerson(who as never, what as never), [id, edit] as const);
        const before = await ownPlaces(page);
        await page.locator('#file-input').setInputFiles(packet);
        await expect(preview).toBeVisible();
        await expect(preview.locator('.share-packet-decide li').filter({ hasText: DUM_RUT })).toHaveCount(1);
        await preview.getByRole('button', { name: 'Accept changes' }).click();
        await expect(preview).toBeHidden();
        expect(await ownPlaces(page)).toEqual(before);
        expect(await page.evaluate(() => window.Strom.DataManager.getData().persons['otakar' as never]['notes' as never])).toBe('Pracoval na dráze.');
        await page.evaluate(([who, what]) => window.Strom.DataManager.updatePerson(who as never, what as never), [id, back] as const);
    }
});
