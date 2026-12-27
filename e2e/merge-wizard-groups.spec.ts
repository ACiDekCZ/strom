import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, importJsonAsNewTree, mergeCompare, mergeCurrentStep, mergeWrite, expectMergeCount, mergeCounts } from './helpers.js';

/**
 * The unlinked groups of step 3 (spec 134 §6, K4.4): a group of new people
 * with no way to the tree holds the guide up until it is decided; it can be
 * linked through one of its people to a person of the tree, added unlinked,
 * kept as a separate tree, or left out; when nothing of the import is joined
 * (6f) the tab explains it and offers its three ways.
 * The tree Modřínovi (e2e/fixtures/modrinovi.json) gets a file made here:
 * Kvido Modřín (joined), the Jilm family of three with no way to the tree,
 * and Ludiše Jilmová alone. Invented people.
 */

interface Indi { id: string; name: string; sex: 'M' | 'F'; born: number; died?: number; place?: string }
interface Fam { id: string; husb?: string; wife?: string; kids: string[] }

function ged(indis: Indi[], fams: Fam[]): string {
    const lines = ['0 HEAD', '1 SOUR FICTIVE', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
    for (const p of indis) {
        lines.push(`0 @${p.id}@ INDI`, `1 NAME ${p.name}`, `1 SEX ${p.sex}`, '1 BIRT', `2 DATE ${p.born}`);
        if (p.place) lines.push(`2 PLAC ${p.place}`);
        if (p.died) lines.push('1 DEAT', `2 DATE ${p.died}`);
        for (const f of fams) {
            if (f.husb === p.id || f.wife === p.id) lines.push(`1 FAMS @${f.id}@`);
            if (f.kids.includes(p.id)) lines.push(`1 FAMC @${f.id}@`);
        }
    }
    for (const f of fams) {
        lines.push(`0 @${f.id}@ FAM`);
        if (f.husb) lines.push(`1 HUSB @${f.husb}@`);
        if (f.wife) lines.push(`1 WIFE @${f.wife}@`);
        for (const k of f.kids) lines.push(`1 CHIL @${k}@`);
    }
    lines.push('0 TRLR');
    return lines.join('\n') + '\n';
}

const JILMS: Indi[] = [
    { id: 'J1', name: 'Radhost /Jilm/', sex: 'M', born: 1860, died: 1930, place: 'Křemenná' },
    { id: 'J2', name: 'Milohlava /Jilmová/', sex: 'F', born: 1865, died: 1935, place: 'Křemenná' },
    { id: 'J3', name: 'Božetěch /Jilm/', sex: 'M', born: 1890, died: 1960, place: 'Mechová' },
];
const JILM_FAM: Fam = { id: 'F9', husb: 'J1', wife: 'J2', kids: ['J3'] };
const LUDISE: Indi = { id: 'J4', name: 'Ludiše /Jilmová/', sex: 'F', born: 1900, died: 1970 };

/** Kvido (joined), the Jilm family (3) and Ludiše alone: 5 people, 2 groups. */
function groupsGed(): string {
    return ged([{ id: 'I1', name: 'Kvido /Modřín/', sex: 'M', born: 1921, place: 'Křemenná' }, ...JILMS, LUDISE], [JILM_FAM]);
}

/** The tree Modřínovi open, the file read into the guide and compared. */
async function compared(page: Page, file: string): Promise<Locator> {
    const wizard = await read(page, file);
    await mergeCompare(wizard);
    return wizard;
}

async function read(page: Page, file: string): Promise<Locator> {
    await page.clock.setFixedTime(new Date('2026-05-04T10:00:00Z'));
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    await page.locator('#gedcom-input').setInputFiles({ name: 'rodokmen-jilmovi.ged', mimeType: 'text/plain', buffer: Buffer.from(file, 'utf-8') });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

/** On to step 3 and its unlinked groups' tab. */
async function toGroups(page: Page, file: string): Promise<Locator> {
    const wizard = await compared(page, file);
    await expectMergeCount(wizard, 'joined', 1);
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await wizard.locator('#merge-s3-tab-groups').click();
    return wizard;
}

/** The answers to the question about a group, above the footer. */
const answer = (wizard: Locator): Locator => wizard.locator('#merge-answer .merge-dec');
const decide = (wizard: Locator, kind: 'loose' | 'connect' | 'own-tree' | 'skip'): Promise<void> => wizard.locator(`#merge-answer [data-dec="${kind}"]`).click();

const groupRow = (wizard: Locator, title: RegExp | string): Locator =>
    wizard.locator('#merge-s3-groups .merge-s3-grow').filter({ has: wizard.page().locator('.merge-s3-gname', { hasText: title }) });

async function sumIsWhole(wizard: Locator, total: number): Promise<void> {
    const c = await mergeCounts(wizard);
    expect(c.joined + c.added + c.skipped + c.pending).toBe(total);
}

/** Write into a new tree "Modřínovi + rodokmen-jilmovi" (step 5) and switch to it. */
async function writeAndSwitch(page: Page, wizard: Locator): Promise<void> {
    await mergeWrite(wizard);
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '6');
    await wizard.locator('.merge-s6-act[data-act="show"]').click();
    await expect(wizard).toBeHidden();
    await expect.poll(() => page.evaluate(() => {
        const S = window.Strom.TreeManager;
        return S.getTrees().find((t: { id: string }) => t.id === S.getActiveTreeId())?.name;
    })).toBe('Modřínovi + rodokmen-jilmovi');
}

test('an undecided group holds the guide: the primary leads to it and the task says how many are left until each is decided', async ({ page }) => {
    const wizard = await toGroups(page, groupsGed());
    await expect(wizard.locator('#merge-s3-tab-groups .cnt')).toHaveText('2');
    await expect(wizard.locator('.merge-s3-undecided')).toHaveText('· 2 undecided');
    // The question stands in place of the primary button; from the linked people the button leads back to it.
    await expect(wizard.locator('#merge-next')).toBeHidden();
    await wizard.locator('#merge-s3-tab-linked').click();
    await expect(wizard.locator('#merge-answer')).toBeHidden();
    await expect(wizard.locator('#merge-next')).toHaveText('Next to decide (2)');
    await wizard.locator('#merge-next').click();
    await expect(wizard.locator('#merge-s3-tab-groups')).toHaveAttribute('aria-selected', 'true');
    await expect(wizard.locator('#merge-task .merge-task-state')).toHaveText('2 groups with no link to the tree left to decide.');
    await expectMergeCount(wizard, 'pending', 4);
    await sumIsWhole(wizard, 5);

    // The first undecided group is asked about above the footer; its row is the current one.
    const family = groupRow(wizard, /surname Jilm/);
    await expect(family.locator('.merge-s3-gname')).toHaveText(/^3 people with the surname Jilm( and others)? have no link to the people of the tree Modřínovi\.$/);
    await expect(family.locator('.merge-s3-gtag')).toHaveText('waiting for a decision · the question is below');
    await expect(family).toHaveAttribute('aria-current', 'true');
    await expect(family.locator('.merge-s3-gwho')).toContainText('Radhost Jilm, Milohlava Jilmová, Božetěch Jilm');
    await expect(answer(wizard)).toHaveText([/^Add anyway/, /^Link to a person…/, /^Separate tree/, /^Do not add/]);
    await expect(wizard.locator('#merge-answer')).toContainText(/^3 people with the surname Jilm.*: what should happen to them\?/);
    const singles = groupRow(wizard, 'without relatives');
    await expect(singles.locator('.merge-s3-gtag')).toHaveText('undecided');
    await expect(singles.locator('.merge-s3-gsingles input[data-single]')).toHaveCount(1);

    await decide(wizard, 'loose');
    await expect(family.locator('.merge-s3-gresult')).toContainText('Added unlinked: 3 people');
    await expect(wizard.locator('#merge-task .merge-task-state')).toHaveText('1 group with no link to the tree left to decide.');
    // The next one is asked about: the individuals, two answers (6e).
    await expect(singles).toHaveAttribute('aria-current', 'true');
    await expect(answer(wizard)).toHaveCount(2);
    await decide(wizard, 'skip');
    // Not added: plain names, nothing ticked and nothing said about unticking.
    await expect(singles.locator('.merge-s3-gsingles input')).toHaveCount(0);
    await expect(singles.locator('.merge-s3-gsingles')).toContainText('Ludiše Jilmová');
    await expect(singles).not.toContainText(/untick/i);
    await expect(wizard.locator('.merge-s3-undecided')).toBeHidden();
    await expect(wizard.locator('#merge-answer')).toBeHidden();
    await expect(wizard.locator('#merge-next')).toHaveText('Continue to the summary');
    await expectMergeCount(wizard, 'added', 3);
    await expectMergeCount(wizard, 'skipped', 1);
    await sumIsWhole(wizard, 5);

    // Change asks again with the answer given; Esc leaves it as it was, the guide open.
    await family.locator('[data-gchange]').click();
    await expect(wizard.locator('#merge-answer [data-dec="loose"]')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(wizard.locator('#merge-answer')).toBeHidden();
    await expect(wizard).toBeVisible();
    await expect(family.locator('.merge-s3-gresult')).toContainText('Added unlinked: 3 people');
    await expectMergeCount(wizard, 'added', 3);
    // The ticked groups are decided at once.
    await family.locator('[data-gtick]').check();
    await singles.locator('[data-gtick]').check();
    await expect(wizard.locator('.merge-s3-gbulk-l')).toHaveText('Ticked (2):');
    await wizard.locator('.merge-s3-gbulk [data-bulk="skip"]').click();
    await expectMergeCount(wizard, 'skipped', 4);
    await sumIsWhole(wizard, 5);
});

test('Link to a person…: the group\'s person as a parent of the tree\'s person, 3 people linked, the sum whole and the link written', async ({ page }) => {
    const wizard = await toGroups(page, groupsGed());
    const family = groupRow(wizard, /surname Jilm/);
    await decide(wizard, 'connect');
    const dialog = page.locator('#merge-connect-modal');
    await expect(dialog.locator('h2')).toHaveText(/^Link the group Jilm/);
    await dialog.locator('.merge-connect-from').selectOption({ label: 'Radhost Jilm (1860–1930)' });
    await expect(dialog.locator('[data-rel="parent"]')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.locator('.merge-connect-go')).toBeDisabled();
    await dialog.locator('.merge-connect-q').fill('Florent');
    await dialog.locator('.merge-connect-list [role="option"]').filter({ hasText: 'Florentýna' }).click();
    await expect(dialog.locator('.merge-connect-sentence')).toHaveText('After linking, 3 people of the group are added with the link Radhost → Florentýna.');
    await expect(dialog.locator('.merge-connect-go')).toHaveText('Link 3 people');
    await dialog.locator('.merge-connect-go').click();
    await expect(dialog).toHaveCount(0);

    await expect(family.locator('.merge-s3-gresult')).toContainText('Radhost Jilm (1860–1930) – parent of Florentýna Modřínová');
    await decide(wizard, 'skip');
    await expect(wizard.locator('#merge-next')).toBeEnabled();
    await expectMergeCount(wizard, 'joined', 1);
    await expectMergeCount(wizard, 'added', 3);
    await expectMergeCount(wizard, 'skipped', 1);
    await expectMergeCount(wizard, 'pending', 0);
    await sumIsWhole(wizard, 5);

    await writeAndSwitch(page, wizard);
    const linked = await page.evaluate(() => {
        const d = window.Strom.DataManager.getData();
        const ps = Object.values(d.persons) as Array<{ id: string; firstName: string; parentIds: string[] }>;
        const flor = ps.find(p => p.firstName === 'Florentýna');
        const rad = ps.find(p => p.firstName === 'Radhost');
        return { linked: !!flor && !!rad && flor.parentIds.includes(rad.id), ludise: ps.some(p => p.firstName === 'Ludiše') };
    });
    expect(linked).toEqual({ linked: true, ludise: false });
});

test('Separate tree: after the write a new tree "{target} – {group}" holds the group\'s people, no question about separate families follows', async ({ page }) => {
    const wizard = await toGroups(page, groupsGed());
    const family = groupRow(wizard, /surname Jilm/);
    await decide(wizard, 'own-tree');
    await expect(family.locator('.merge-s3-gresult')).toContainText('After writing, a tree of its own: Modřínovi – Jilm');
    const title = /Modřínovi – (.+?) · Change/.exec(await family.locator('.merge-s3-gresult').innerText())![1];
    await decide(wizard, 'loose');
    await expect(wizard.locator('#merge-next')).toBeEnabled();
    await sumIsWhole(wizard, 5);

    await writeAndSwitch(page, wizard);
    const own = await page.evaluate(async (name) => {
        const t = window.Strom.TreeManager.getTrees().find((x: { name: string }) => x.name === name);
        if (!t) return null;
        const d = await window.Strom.TreeManager.getTreeData(t.id);
        return d ? (Object.values(d.persons) as Array<{ firstName: string; isPlaceholder?: boolean }>).filter(p => !p.isPlaceholder).map(p => p.firstName).sort() : [];
    }, `Modřínovi – ${title}`);
    expect(own).toEqual(['Božetěch', 'Milohlava', 'Radhost']);
    await expect(page.locator('.import-next-row--split')).toHaveCount(0);

    // Undoing the merge says that tree stays (204 K1).
    await page.evaluate(() => {
        const S = window.Strom;
        S.UI.showUndoMerge(S.DataManager.getCurrentTreeId(), S.DataManager.getData().merges[0].id);
    });
    await expect(page.locator('.merge-undo-own')).toHaveText(`The separate tree Modřínovi – ${title} made by the merge stays.`);
});

test('nothing in the import is linked (6f): the explanation and its three ways, Add unlinked lets the guide on', async ({ page }) => {
    const wizard = await read(page, ged([...JILMS, LUDISE], [JILM_FAM]));
    // Nobody is recognised: the comparison leads right to step 3.
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    // The groups' tab comes first: nobody is linked.
    const panel = wizard.locator('#merge-s3-groups');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.merge-s3-nolink-t')).toHaveText('Nothing in the import is linked to the tree Modřínovi');
    await expect(panel.locator('.merge-s3-nolink .merge-s3-glead')).toContainText('so 4 people have no path');
    await expect(panel.locator('[data-nl]')).toHaveText(['Make a new tree from it']);
    await expect(answer(wizard)).toHaveText([/^Add anyway/, /^Link to a person…/, /^Separate tree/, /^Do not add/]);
    await expect(wizard.locator('#merge-next')).toBeHidden();
    await decide(wizard, 'loose');
    await expect(wizard.locator('#merge-next')).toHaveText('Continue to the summary');
    await expectMergeCount(wizard, 'added', 4);
    await sumIsWhole(wizard, 4);
});
