import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, createFirstPerson, chooseExportPrivacy } from './helpers.js';

/** Give the first (and only) person a sizeable inline photo. */
async function giveFirstPersonAPhoto(page: Page): Promise<void> {
    await page.evaluate(() => {
        const p = window.Strom.DataManager.getAllPersons()[0];
        window.Strom.DataManager.updatePerson(p.id, { photo: 'data:image/jpeg;base64,' + 'A'.repeat(4000) });
    });
}

/** Open the JSON export dialog (which surfaces the Content section). */
async function openJsonExportDialog(page: Page) {
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeJSON());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    return pwd;
}

test('export dialog shows the Content section: four checkboxes on by default, three presets, live estimate', { tag: '@smoke' }, async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1950' });

    const pwd = await openJsonExportDialog(page);
    const section = pwd.locator('#export-content-section');
    await expect(section).toBeVisible();

    // Four checkboxes, all ticked.
    for (const id of ['photos', 'attachments', 'notes', 'sources']) {
        await expect(pwd.locator(`#export-content-${id}`)).toBeChecked();
    }
    // Three presets, with "Complete archive" highlighted (matches all-on).
    await expect(pwd.locator('.content-preset')).toHaveCount(3);
    await expect(pwd.locator('.content-preset[data-preset="complete"]')).toHaveClass(/active/);

    // A live size estimate is shown.
    await expect(pwd.locator('#export-content-size')).toContainText(/Estimated size:/);
});

test('"Small file to send" produces a JSON without photos but with the persons', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1950' });
    await giveFirstPersonAPhoto(page);

    const pwd = await openJsonExportDialog(page);
    await chooseExportPrivacy(pwd, 'full');

    // Apply the "small file" preset: photos + attachments off, text kept.
    await pwd.locator('.content-preset[data-preset="small"]').click();
    await expect(pwd.locator('#export-content-photos')).not.toBeChecked();
    await expect(pwd.locator('#export-content-notes')).toBeChecked();

    const [download] = await Promise.all([
        page.waitForEvent('download'),
        pwd.locator('#export-submit-btn').click(),
    ]);
    const data = JSON.parse(readFileSync(await download.path(), 'utf-8'));

    // Persons survive; no person carries a photo.
    expect(Object.keys(data.persons).length).toBe(1);
    const withPhoto = Object.values(data.persons).filter((p: { photo?: string }) => p.photo);
    expect(withPhoto).toHaveLength(0);
    // Names (structure) are intact.
    expect(Object.values(data.persons).map((p: { firstName: string }) => p.firstName)).toContain('Jan');
});

test('size estimate shrinks when photos are unchecked', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1950' });
    await giveFirstPersonAPhoto(page);

    const pwd = await openJsonExportDialog(page);
    const sizeEl = pwd.locator('#export-content-size');
    const before = (await sizeEl.textContent())?.trim();

    // Unchecking photos drops the largest component; the estimate must change.
    await pwd.locator('#export-content-photos').uncheck();
    const after = (await sizeEl.textContent())?.trim();

    expect(after).not.toBe(before);
    // Custom mix: no preset stays highlighted.
    await expect(pwd.locator('.content-preset.active')).toHaveCount(0);
});

/**
 * Every privacy mode keeps the deceased's sources, citations and attachments
 * (spec 151 §12, K1.4): the content's checkboxes stay as chosen and the
 * estimate keeps the deceased's scan. The block "Protecting living people"
 * presets an output that leaves the tree from Settings (§2).
 */
test.describe('export with privacy of living people: sources and attachments', () => {
    /** A deceased man with a scan attached and a cited source, and his living grandson, as their own tree. */
    async function seedTreeWithSources(page: Page): Promise<void> {
        await page.evaluate(async () => {
            const scan = 'data:image/jpeg;base64,' + 'B'.repeat(60000);
            const persons = {
                p1: {
                    id: 'p1', firstName: 'Jan', lastName: 'Novak', gender: 'male', isPlaceholder: false,
                    birthDate: '1850', deathDate: '1920', partnerships: [], parentIds: [], childIds: [], sourceIds: ['src1'],
                    attachments: [{ id: 'att1', name: 'matrika.jpg', mimeType: 'image/jpeg', dataUrl: scan, sizeBytes: 45000, sourceId: 'src1' }],
                },
                p2: {
                    id: 'p2', firstName: 'Vilem', lastName: 'Novak', gender: 'male', isPlaceholder: false,
                    birthDate: '1960', partnerships: [], parentIds: [], childIds: [],
                },
            };
            const sources = { src1: { id: 'src1', title: 'Baptism of Jan 1850', reference: 'fol. 12', transcript: 'Johann, ehelicher Sohn '.repeat(40) } };
            await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {}, sources } as never, 'Novak');
            await window.Strom.TreeRenderer.setFocus('p1' as never);
        });
    }

    async function openGedcomExport(page: Page) {
        await page.evaluate(() => window.Strom.UI.showExportDialog());
        await page.evaluate(() => window.Strom.UI.exportTargetTreeGedcom());
        const pwd = page.locator('#export-password-modal');
        await expect(pwd).toBeVisible();
        return pwd;
    }

    async function openHtmlExport(page: Page) {
        await page.evaluate(() => window.Strom.UI.showExportDialog());
        await page.evaluate(() => window.Strom.UI.exportTargetTreeApp());
        const pwd = page.locator('#export-password-modal');
        await expect(pwd).toBeVisible();
        return pwd;
    }

    const bytes = (t?: string | null): number => {
        const m = /([\d.]+)\s*(B|KB|MB)/.exec(t ?? '');
        return m ? parseFloat(m[1]) * ({ B: 1, KB: 1024, MB: 1024 * 1024 } as Record<string, number>)[m[2]] : NaN;
    };

    for (const [format, open] of [['GEDCOM', openGedcomExport], ['HTML', openHtmlExport]] as const) {
        test(`${format} with the default privacy: the deceased keep sources and attachments, the checkboxes stay`, async ({ page }) => {
            await openApp(page);
            await seedTreeWithSources(page);
            const pwd = await open(page);
            const section = pwd.locator('#export-privacy-section');
            const size = pwd.locator('#export-content-size');
            // An output that leaves the tree: the Settings' default, said so.
            await expect(section.locator('input[value="initials"]')).toBeChecked();
            await expect(section.locator('.pv-origin')).toContainText('default from');
            await expect(section.locator('.pv-desc')).toContainText('The deceased stay complete');
            await expect(pwd.locator('#export-content-attachments')).toBeEnabled();
            await expect(pwd.locator('#export-content-attachments')).toBeChecked();
            await expect(pwd.locator('#export-content-sources')).toBeEnabled();
            await expect(pwd.locator('#export-content-sources')).toBeChecked();
            const withPrivacy = bytes(await size.textContent());
            // The scan stays in the estimate: Full data differs only by the living grandson's name.
            expect(withPrivacy).toBeGreaterThan(40 * 1024);
            await chooseExportPrivacy(pwd, 'full');
            // Chosen by hand: no longer "default from Settings".
            await expect(section.locator('.pv-origin')).toHaveCount(0);
            expect(Math.abs(bytes(await size.textContent()) - withPrivacy)).toBeLessThan(1024);
        });
    }

    test('a tree without sources or attachments: the choice and the content as they are', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1950' });
        const pwd = await openGedcomExport(page);
        await expect(pwd.locator('#export-privacy-section input[value="initials"]')).toBeChecked();
        await expect(pwd.locator('#export-content-section')).toBeVisible();
        await expect(pwd.locator('#export-content-attachments')).toBeEnabled();
        await expect(pwd.locator('#export-content-sources')).toBeEnabled();
    });
});

/**
 * The export dialog opened from the tree manager for a tree that is not the
 * open one: the estimate and the privacy note are the exported tree's, not
 * the open tree's (audit 017 follow-up). Invented data.
 */
test('export of another tree from the tree manager: the estimate and the privacy block are that tree\'s', async ({ page }) => {
    await openApp(page);
    // Tree B: small, with a cited source. Measured first while it is open.
    const treeB = await page.evaluate(async () => {
        const persons = {
            b1: {
                id: 'b1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
                birthDate: '1801', deathDate: '1870', partnerships: [], parentIds: [], childIds: [], sourceIds: ['s1'],
            },
        };
        const sources = { s1: { id: 's1', title: 'Baptism of Orvald 1801', reference: 'fol. 3' } };
        return window.Strom.DataManager.importAsNewTree({ persons, partnerships: {}, sources } as never, 'Tarnweck');
    });
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeGedcom());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    const size = pwd.locator('#export-content-size');
    await expect(size).not.toBeEmpty();
    const ownInitials = (await size.textContent())?.trim();
    await chooseExportPrivacy(pwd, 'full');
    const ownFull = (await size.textContent())?.trim();
    await page.evaluate(() => window.Strom.UI.closeExportPasswordDialog());
    await expect(pwd).toBeHidden();

    // Tree A: open now, a large photo, no sources.
    await page.evaluate(async () => {
        const persons = {
            a1: {
                id: 'a1', firstName: 'Bedrich', lastName: 'Sliva', gender: 'male', isPlaceholder: false,
                birthDate: '1950', partnerships: [], parentIds: [], childIds: [],
                photo: 'data:image/jpeg;base64,' + 'C'.repeat(90000),
            },
        };
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Sliva');
    });

    // From the tree manager, B's GEDCOM export: B's note and B's estimate.
    await page.evaluate((id) => window.Strom.UI.showExportDialogFromManager(id as never), treeB);
    await page.evaluate(() => window.Strom.UI.exportTargetTreeGedcom());
    await expect(pwd).toBeVisible();
    // B has no living people (spec 151 B2): once B is read, one sentence instead of the choice.
    await expect(pwd.locator('#export-privacy-section .pv-none')).toHaveText('There are no living people in this output.');
    await expect(pwd.locator('#export-privacy-section input[type="radio"]')).toHaveCount(0);
    await expect(size).toHaveText(ownInitials!);
    await expect(size).toHaveText(ownFull!);
});
