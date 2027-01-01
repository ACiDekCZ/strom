import { test, expect, Page } from '@playwright/test';
import {
    BridgeReply, CAPS, GED, MANAGED_DIRECTIONS, directionRow, directionWrites, followManaged, launchedLinks, openOverview, overview, UUID,
} from './live-directions-bridge.js';
import { card, openPersonSubmenu } from './helpers.js';

/**
 * The direction form through the research's bridge (spec 038 §2, §3.1) and
 * the person's research items (§2.9, §5.1): create from "+ New direction"
 * (the person picked, the name filled in, limits, the write, the new
 * direction last and lit, the toast with "Work on this direction"), a
 * question needs its question, a direction there already (running: Show it;
 * paused: Restart; the research's 409), a busy research said in the form,
 * an edit (person and kind locked, only what changed written, Undo), the
 * person menu opening the form without a mark, and "In direction".
 */

const form = (page: Page) => page.locator('#direction-form-modal');
const BUSY: BridgeReply = { status: 503, body: { error: 'research.busy' }, headers: { 'Retry-After': '3' } };

async function openNew(page: Page): Promise<void> {
    await overview(page).locator('.research-directions__new').click();
    await expect(form(page)).toBeVisible();
}

async function pick(page: Page, query: string, name: string): Promise<void> {
    await form(page).locator('#direction-form-search').fill(query);
    await form(page).locator('.direction-form__pick', { hasText: name }).click();
}

test.describe('the direction form', () => {
    test('create: person picked, name filled in, limits, written once, last and lit, a toast to work on it', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        // The dialog's rules: a form of the md width, its ×, Cancel right before the one primary.
        await expect(f.locator('.modal')).toHaveClass(/modal--md/);
        await expect(f.locator('.modal')).toHaveAttribute('data-dialog-kind', 'form');
        await expect(f.locator('h2')).toHaveText('New direction');
        await expect(f.locator('.audit-log-subtitle')).toHaveText('Fíškovi');
        await expect(f.locator('#direction-form-search')).toBeFocused();
        await expect(f.locator('.direction-form__kind')).toHaveText(['↑Ancestors', '↓Descendants', '?Question']);
        await expect(f.locator('.direction-form__kind[aria-checked="true"]')).toHaveText('↑Ancestors');
        await expect(f.locator('#direction-form-submit')).toHaveAttribute('aria-disabled', 'true');
        // Nobody of that name: a sentence, not a group head.
        await f.locator('#direction-form-search').fill('Zzyzx');
        await expect(f.locator('.direction-form__pick-none')).toHaveText('No person of that name.');
        await expect(f.locator('.direction-form__pick-head')).toHaveCount(0);
        // Search ignores the diacritics.
        await pick(page, 'fiskova', 'Marie Fíšková');
        await expect(f.locator('.direction-form__who-name')).toHaveText('Marie Fíšková');
        await expect(f.locator('#direction-form-name')).toHaveValue('Ancestors: Marie Fíšková');
        await expect(f.locator('.direction-form__name-hint')).toHaveText('Filled in from the kind and person until changed.');
        await expect(f.locator('.direction-form__dup')).toBeHidden();
        // Limit…: folded, it says what is set.
        await f.locator('.direction-form__disclosure').click();
        await f.locator('#direction-form-generations').selectOption('6');
        await f.locator('#direction-form-before').fill('1800');
        await f.locator('.direction-form__disclosure').click();
        // No question for ancestors: what is known about the person in its place, not under Limit… (1224).
        await expect(f.locator('#direction-form-question')).toBeHidden();
        await expect(f.locator('.direction-form__question + .direction-form__known')).toBeVisible();
        await f.locator('#direction-form-known').fill('narozena ve Smrkově');
        await expect(f.locator('.direction-form__limit-sum')).toHaveText('up to 6 generations · before 1800');
        await expect(f.locator('.direction-form__free')).toContainText('Creating it costs nothing.');
        // A backdrop click keeps the form.
        await page.mouse.click(5, 5);
        await expect(f).toBeVisible();
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => [w.path, w.body])).toEqual([['directions', {
            person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková',
            limits: { generations: 6, before: 1800 }, note: 'narozena ve Smrkově',
        }]]);
        await expect(f).toHaveCount(0);
        const row = directionRow(page, 'G0014');
        await expect(overview(page).locator('.research-direction--managed .research-direction__name').last()).toHaveText('Ancestors: Marie Fíšková');
        await expect(row).toHaveClass(/is-new/);
        await expect(row).not.toHaveClass(/is-new/, { timeout: 4000 });
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Direction created · at the end of the order');
        // "Work on this direction": AI and the terminal's mark.
        await expect(toast.locator('.toast-action .research-ai-badge')).toHaveCount(1);
        await expect(toast.locator('.toast-action .research-open-mark')).toHaveCount(1);
        await toast.locator('.toast-action').click();
        expect(await launchedLinks(page)).toEqual([`strom-research://chat?tree=${UUID}&research=G0014`]);
    });

    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        test(`the same name without years: a quiet line says who each one is (1128, ${size.width})`, async ({ page }) => {
            // Two Kateřina Brousilová without years: one Josef and Anna's daughter, the other of another couple.
            const ged = GED.replace('1 CHIL @P0012@', '1 CHIL @P0012@\n1 CHIL @P0060@').replace('0 TRLR', [
                '0 @P0060@ INDI', '1 NAME Kateřina /Brousilová/', '1 SEX F', '1 REFN P0060', '1 FAMC @F0001@',
                '0 @P0061@ INDI', '1 NAME Kateřina /Brousilová/', '1 SEX F', '1 REFN P0061', '1 FAMC @F0002@',
                '0 @P0070@ INDI', '1 NAME Vavřinec /Brousil/', '1 SEX M', '1 REFN P0070', '1 FAMS @F0002@',
                '0 @P0071@ INDI', '1 NAME Ludmila /Kapradníková-Ohnivcová/', '1 SEX F', '1 REFN P0071', '1 FAMS @F0002@',
                '0 @F0002@ FAM', '1 HUSB @P0070@', '1 WIFE @P0071@', '1 CHIL @P0061@',
                '0 TRLR',
            ].join('\n'));
            await followManaged(page, { ged, size });
            if (size.width > 640) {
                await openOverview(page);
                await openNew(page);
            } else {
                // A phone: the form as the person menu's Find ancestors opens it, then Change.
                await page.evaluate(() => window.Strom.UI.openDirectionForm({ mode: 'new' }));
                await expect(form(page)).toBeVisible();
            }
            const f = form(page);
            await f.locator('#direction-form-search').fill('katerina brous');
            const rows = f.locator('.direction-form__pick', { hasText: 'Kateřina Brousilová' });
            await expect(rows).toHaveCount(2);
            const hints = f.locator('.direction-form__pick-hint');
            await expect(hints).toHaveText(['daughter of Josef Fíšek and Anna Svobodová', 'daughter of Vavřinec Brousil and Ludmila Kapradníková-Ohnivcová']);
            // A row with years and a name of its own stays as it was.
            await f.locator('#direction-form-search').fill('fiskova');
            await expect(f.locator('.direction-form__pick', { hasText: 'Marie Fíšková' })).toHaveCount(1);
            await expect(hints).toHaveCount(0);
            // Nothing wider than the list: the line is cut, whole in its title.
            await f.locator('#direction-form-search').fill('katerina brous');
            await expect(hints).toHaveCount(2);
            const over = await f.locator('#direction-form-picks').evaluate(el => {
                const box = el.getBoundingClientRect();
                return el.scrollWidth > el.clientWidth + 1
                    || [...el.querySelectorAll('.direction-form__pick-hint')].some(h => h.getBoundingClientRect().right > box.right + 1);
            });
            expect(over).toBe(false);
            await expect(hints.last()).toHaveAttribute('title', 'daughter of Vavřinec Brousil and Ludmila Kapradníková-Ohnivcová');
            await rows.last().click();
            await expect(f.locator('#direction-form-name')).toHaveValue('Ancestors: Kateřina Brousilová');
        });
    }

    test('a question written, then another kind: it goes as what is known, never as a question (1224)', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'Marie', 'Marie Fíšková');
        await f.locator('.direction-form__kind[data-kind="question"]').click();
        await expect(f.locator('.direction-form__limits-body .direction-form__known')).toHaveCount(1);
        await f.locator('#direction-form-question').fill('Kdo byl kmotr Marie?');
        await f.locator('.direction-form__kind[data-kind="descendants"]').click();
        await expect(f.locator('#direction-form-question')).toBeHidden();
        await expect(f.locator('#direction-form-known')).toHaveValue('Kdo byl kmotr Marie?');
        await f.locator('.direction-form__kind[data-kind="question"]').click();
        await expect(f.locator('#direction-form-question')).toHaveValue('Kdo byl kmotr Marie?');
        await f.locator('.direction-form__kind[data-kind="ancestors"]').click();
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => w.body)).toEqual([{
            person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', note: 'Kdo byl kmotr Marie?',
        }]);
    });

    test('a question: needs its question (said after a try), the name from its first six words', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'Marie', 'Marie Fíšková');
        await f.locator('.direction-form__kind[data-kind="question"]').click();
        await expect(f.locator('label[for="direction-form-question"]')).toHaveText('Question · required');
        await expect(f.locator('#direction-form-name')).toHaveValue('Question: Marie Fíšková');
        await expect(f.locator('#direction-form-question-error')).toBeHidden();
        // aria-disabled, not disabled: a try still says what is missing.
        await f.locator('#direction-form-submit').click({ force: true });
        await expect(f.locator('#direction-form-question-error')).toHaveText('A question direction needs a question.');
        await expect(f.locator('#direction-form-question')).toBeFocused();
        expect(directionWrites(b)).toEqual([]);
        await f.locator('#direction-form-question').fill('Kdo byl kmotr Marie při křtu ve Smrkově roku 1871?');
        await expect(f.locator('#direction-form-name')).toHaveValue('Kdo byl kmotr Marie při křtu…');
        // The year field stays for a question; descendants have none.
        await f.locator('.direction-form__disclosure').click();
        await expect(f.locator('#direction-form-before')).toBeVisible();
        await f.locator('.direction-form__kind[data-kind="descendants"]').click();
        await expect(f.locator('#direction-form-before')).toBeHidden();
        await f.locator('.direction-form__kind[data-kind="question"]').click();
        // A year it does not take: said at the field, nothing written.
        await f.locator('#direction-form-before').fill('180');
        await f.locator('#direction-form-submit').click();
        await expect(f.locator('#direction-form-before-error')).toHaveText('A year between 1000 and 2100.');
        expect(directionWrites(b)).toEqual([]);
        await f.locator('#direction-form-before').fill('');
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => w.body)).toEqual([{
            person: 'P0050', direction: 'question', name: 'Kdo byl kmotr Marie při křtu…',
            question: 'Kdo byl kmotr Marie při křtu ve Smrkově roku 1871?',
        }]);
    });

    test('there already: running → Show it; paused → Restart through the bridge; the research\'s 409', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'Jan', 'Jan Fíšek');
        const dup = f.locator('.direction-form__dup');
        await expect(dup).toHaveText('The direction Předci: Jan Fíšek is already running.');
        await expect(dup).toHaveAttribute('role', 'status');
        await expect(f.locator('#direction-form-submit')).toHaveText('Show it');
        await f.locator('#direction-form-submit').click();
        await expect(f).toHaveCount(0);
        await expect(directionRow(page, 'G0001')).toHaveClass(/is-open/);
        expect(directionWrites(b)).toEqual([]);

        await openNew(page);
        await pick(page, 'Anna', 'Anna Svobodová');
        await expect(dup).toContainText('The direction Předci: Anna Svobodová is paused.');
        await expect(dup.locator('.direction-form__dup-sub')).toContainText('“matriky ještě nejsou online”');
        await expect(dup.locator('.direction-form__show')).toHaveText('Show it');
        await expect(f.locator('#direction-form-submit')).toHaveText('Restart');
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => [w.path, w.body])).toEqual([['directions/G0004/state', { do: 'resume' }]]);
        await expect(page.locator('.toast[data-kind="direction"]')).toContainText('Restarted');
        expect(await launchedLinks(page)).toEqual([]);

        // The research knows of one the panel does not show yet.
        b.replies.push({ status: 409, body: { error: 'directions.exists', existing: { id: 'G0031', name: 'Potomci: Marie Fíšková', state: 'active' } } });
        await openNew(page);
        await pick(page, 'Marie', 'Marie Fíšková');
        await f.locator('.direction-form__kind[data-kind="descendants"]').click();
        await f.locator('#direction-form-submit').click();
        await expect(dup).toHaveText('The direction Potomci: Marie Fíšková is already running.');
        await expect(f.locator('#direction-form-submit')).toHaveText('Show it');
        await expect(f.locator('.direction-form__problem')).toBeHidden();
    });

    test('busy: tried once more after 3 s, then said in the form with Try again; a refusal in the research\'s words', async ({ page }) => {
        // The 3 s before the second try run on Playwright's clock.
        await page.clock.install();
        const b = await followManaged(page);
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'Marie', 'Marie Fíšková');
        b.replies.push(BUSY, BUSY);
        await f.locator('#direction-form-submit').click();
        await expect(f.locator('#direction-form-submit')).toHaveText('Creating…');
        await expect(f.locator('.modal')).toHaveClass(/is-sending/);
        await expect.poll(() => directionWrites(b).length).toBe(1);
        await page.clock.runFor(3000);
        await expect.poll(() => directionWrites(b).length).toBe(2);
        const box = f.locator('.direction-form__problem');
        await expect(box).toContainText('Not saved, the research is busy.');
        await expect(box).toHaveAttribute('role', 'alert');
        await expect(page.locator('.toast[data-kind="direction"]')).toHaveCount(0);
        b.replies.push({ status: 400, body: { error: 'directions.body', text: 'limits: whole numbers from 1' } });
        await box.locator('.direction-form__retry').click();
        await expect(box).toHaveText('The direction was not created. The limits do not fit: whole numbers from 1.');
        await expect(box.locator('.direction-form__retry')).toHaveCount(0);
        await expect(f).toBeVisible();
        await f.locator('#direction-form-submit').click();
        await expect(f).toHaveCount(0);
        await expect(directionRow(page, 'G0014')).toBeVisible();
    });

    test('edit: person and kind locked, only what changed written, Saved with Undo; Esc and focus back', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        const more = directionRow(page, 'G0002').locator('.research-direction__more');
        await more.click();
        await page.locator('#live-direction-menu [data-do="edit"]').click();
        const f = form(page);
        await expect(f.locator('h2')).toHaveText('Edit direction');
        await expect(f.locator('.audit-log-subtitle')).toHaveText('Potomci: Josef Fíšek');
        await expect(f.locator('.direction-form__chosen')).toHaveClass(/is-locked/);
        await expect(f.locator('.direction-form__who-locked')).toHaveText('cannot change');
        await expect(f.locator('.direction-form__kind[data-kind="ancestors"]')).toHaveAttribute('aria-disabled', 'true');
        await expect(f.locator('.direction-form__kind-hint')).toHaveText('Kind and person cannot change. Another person means a new direction.');
        await expect(f.locator('#direction-form-name')).toBeFocused();
        await expect(f.locator('#direction-form-name')).toHaveValue('Potomci: Josef Fíšek');
        // A limit set: Limit… open; descendants have no year; nothing known is asked in an edit.
        await expect(f.locator('.direction-form__disclosure')).toHaveAttribute('aria-expanded', 'true');
        await expect(f.locator('#direction-form-before')).toBeHidden();
        await expect(f.locator('#direction-form-known')).toHaveCount(0);
        await expect(f.locator('#direction-form-question')).toBeHidden();
        await expect(f.locator('#direction-form-submit')).toHaveText('Save');
        await f.locator('#direction-form-generations').selectOption('4');
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => [w.path, w.body])).toEqual([['directions/G0002', { limits: { generations: 4 } }]]);
        await expect(f).toHaveCount(0);
        await expect(directionRow(page, 'G0002').locator('.research-direction__meta')).toContainText('up to 4 generations');
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Saved');
        await toast.locator('.toast-action').click();
        await expect.poll(() => directionWrites(b).length).toBe(2);
        expect(directionWrites(b)[1]).toMatchObject({ path: 'directions/G0002', body: { limits: { generations: null } } });

        // The research's sentence about tasks moved stands instead of Saved.
        await more.click();
        await page.locator('#live-direction-menu [data-do="edit"]').click();
        await f.locator('#direction-form-name').fill('Potomci Josefa');
        b.replies.push({ status: 200, body: { direction: { id: 'G0002', name: 'Potomci Josefa', state: 'active', direction: 'descendants', focus: 'P0001' },
            effect: { said: '2 úkoly jsou teď mimo linii.', outside: 2 } } });
        await page.keyboard.press('Enter');
        await expect(toast).toContainText('2 úkoly jsou teď mimo linii.');

        // Its Undo refused: said in the same toast (it stays, an alert, no action) with the research's sentence.
        b.replies.push({ status: 409, body: { error: 'directions.state', text: 'Linie má rozdělaný zápis.' } });
        await toast.locator('.toast-action').click();
        await expect(toast).toContainText('Undo failed, the change stays. · “Linie má rozdělaný zápis.”');
        await expect(toast).toHaveAttribute('role', 'alert');
        await expect(toast.locator('.toast-action')).toHaveCount(0);

        // Esc closes and focus goes back to the control it came from.
        await more.click();
        await page.locator('#live-direction-menu [data-do="edit"]').click();
        await expect(f).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(f).toHaveCount(0);
        await expect(overview(page)).toBeVisible();
        await expect(more).toBeFocused();
        // The overview drawn again (as the status read a while after a write does): the ⋯ drawn anew keeps the focus.
        const was = await more.elementHandle();
        await page.evaluate(() => window.Strom.UI.renderResearchOverview());
        expect(await was!.evaluate(e => e.isConnected)).toBe(false);
        await expect(more).toBeFocused();
    });

    test('a person\'s own note: written with a new direction, shown in the detail, changed, undone and removed; it goes nowhere else', async ({ page }) => {
        const b = await followManaged(page, { features: ['directions.ownNote'] });
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await expect(f.locator('label[for="direction-form-own-note"]')).toHaveText('Own note');
        await expect(f.locator('#direction-form-own-note-hint')).toContainText('the agent does not get it');
        await f.locator('#direction-form-own-note').fill('Kvůli tetě.\nZeptat se v červnu.');
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => w.body)).toEqual([
            { person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', ownNote: 'Kvůli tetě.\nZeptat se v červnu.' },
        ]);
        const row = directionRow(page, 'G0014');
        const note = row.locator('.research-direction__own-note-text');
        await row.locator('.research-direction__head').click();
        await expect(note).toHaveText('Kvůli tetě.\nZeptat se v červnu.');
        expect(await note.evaluate(e => getComputedStyle(e).whiteSpace)).toBe('pre-wrap');
        // Work on it: the link to the agent does not carry it, the tree's data does not either.
        await row.locator('[data-do="work"]').click();
        expect(JSON.stringify(await launchedLinks(page))).not.toMatch(/Kv|note/i);
        expect(await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()))).not.toContain('Kvůli tetě');

        const edit = async (text: string) => {
            await row.locator('.research-direction__more').click();
            await page.locator('#live-direction-menu [data-do="edit"]').click();
            await f.locator('#direction-form-own-note').fill(text);
            await f.locator('#direction-form-submit').click();
            await expect(f).toHaveCount(0);
        };
        await edit('Jen Smrkov.');
        await expect(note).toHaveText('Jen Smrkov.');
        expect(directionWrites(b)[1]).toMatchObject({ path: 'directions/G0014', body: { ownNote: 'Jen Smrkov.' } });
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Saved');
        await toast.locator('.toast-action').click();
        await expect(note).toHaveText('Kvůli tetě.\nZeptat se v červnu.');
        // Emptied: removed, no empty field in the detail.
        await edit('  ');
        await expect(note).toHaveCount(0);
        expect(directionWrites(b).at(-1)!.body).toEqual({ ownNote: null });
    });

    test('an older research has no own note: no field, nothing sent', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        await openNew(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await expect(form(page).locator('#direction-form-own-note')).toHaveCount(0);
        await form(page).locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).length).toBe(1);
        expect(directionWrites(b)[0].body).not.toHaveProperty('ownNote');
    });

    test('a paused direction\'s edit asks its reason', async ({ page }) => {
        const b = await followManaged(page);
        await openOverview(page);
        await directionRow(page, 'G0004').locator('.research-direction__more').click();
        await page.locator('#live-direction-menu [data-do="edit"]').click();
        const f = form(page);
        await expect(f.locator('label[for="direction-form-reason"]')).toHaveText('Reason for the pause (optional)');
        await expect(f.locator('#direction-form-reason')).toHaveValue('matriky ještě nejsou online');
        await f.locator('#direction-form-reason').fill('čeká se na sken matrik');
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => directionWrites(b).map(w => w.body)).toEqual([{ reason: 'čeká se na sken matrik' }]);
    });
});

test.describe('a new direction inside a wider one (spec 126 U10, K2.15)', () => {
    const MOVE = ['directions.move'];
    const sent = { person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková' };
    const previews = (b: Awaited<ReturnType<typeof followManaged>>) => directionWrites(b).filter(w => w.path === 'directions/preview');
    const creates = (b: Awaited<ReturnType<typeof followManaged>>) => directionWrites(b).filter(w => w.path === 'directions');

    test('the preview offers moving its tasks here, ticked; the create moves them and the toast counts them', async ({ page }) => {
        const b = await followManaged(page, { features: MOVE, preview: { inside: ['G0001'], move: 7 } });
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await expect(f.locator('.direction-form__move')).toBeHidden();
        await pick(page, 'fiskova', 'Marie Fíšková');
        const box = f.locator('#direction-form-move-tasks');
        await expect(f.locator('.direction-form__move-text'))
            .toHaveText('Move 7 open tasks here from the direction Předci: Jan Fíšek (about the people of this direction)');
        await expect(box).toBeChecked();
        await expect(f.locator('.direction-form__move-inside'))
            .toHaveText('The new direction lies inside the direction Předci: Jan Fíšek. The people in it stay in the wider direction too.');
        await expect(box).toHaveAttribute('aria-describedby', 'direction-form-move-inside');
        expect(previews(b).map(w => w.body)).toEqual([sent]);
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => creates(b).map(w => w.body)).toEqual([{ ...sent, moveTasks: true }]);
        await expect(f).toHaveCount(0);
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Direction created. 7 tasks moved.');
        // Undo the move first (through the bridge: no mark), then the work (AI + the terminal's mark).
        await expect(toast.locator('.toast-action')).toHaveText(['Undo the move', /Work on this direction/]);
        await expect(toast.locator('.toast-action').first().locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await expect(toast.locator('.toast-action').nth(1).locator('.research-ai-badge')).toHaveCount(1);
        await expect(toast.locator('.toast-action').nth(1).locator('.research-open-mark')).toHaveCount(1);
    });

    test('Undo the move in its toast: Reverting…, the tasks back in the wider direction, the direction stays (cs)', async ({ page }) => {
        const b = await followManaged(page, { features: MOVE, preview: { inside: ['G0001'], move: 7 } });
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await expect(f.locator('.direction-form__move-text')).toHaveText(/^Převést sem 7 otevřených úkolů/);
        await expect(f.locator('#direction-form-move-tasks')).toBeChecked();
        await f.locator('#direction-form-submit').click();
        await expect(f).toHaveCount(0);
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Linie založena. Převedeno 7 úkolů.');
        await expect(toast.locator('.toast-action')).toHaveText(['Vrátit převod', /Pracovat na této linii/]);
        // The bridge answers once let go: the toast says the work meanwhile.
        let release!: () => void;
        const held = new Promise<void>(res => { release = res; });
        await page.route(/\/directions\/G\d+\/gather\/undo/, async route => { await held; await route.fallback(); });
        await toast.locator('.toast-action', { hasText: 'Vrátit převod' }).click();
        await expect(toast.locator('.toast-title')).toHaveText('Vrací se…');
        await expect(toast.locator('.t-sub')).toHaveText('Předci: Marie Fíšková');
        release();
        await expect(toast).toContainText('Převod vrácen · 7 úkolů zpět v širší linii');
        await expect(toast.locator('.ok')).toHaveText('✓');
        expect(directionWrites(b).map(w => w.path)).toEqual(['directions/preview', 'directions', 'directions/G0014/gather/undo']);
        await expect(directionRow(page, 'G0014')).toHaveCount(1);
    });

    test('Undo the move when the tasks changed meanwhile: 409 gather.none says Nothing to undo, no Try again', async ({ page }) => {
        const b = await followManaged(page, { features: MOVE, preview: { inside: ['G0001'], move: 7 } });
        await openOverview(page);
        await openNew(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await expect(form(page).locator('.direction-form__move-text')).toHaveText(/^Move 7 open tasks here/);
        await form(page).locator('#direction-form-submit').click();
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Direction created. 7 tasks moved.');
        b.gathered = {};
        await toast.locator('.toast-action', { hasText: 'Undo the move' }).click();
        await expect(toast).toContainText('Nothing to undo.');
        await expect(toast).toHaveAttribute('role', 'alert');
        await expect(toast.locator('.toast-action')).toHaveCount(0);
        await expect(toast.locator('.toast-close')).toHaveCount(1);
        expect(directionWrites(b).map(w => w.path).at(-1)).toBe('directions/G0014/gather/undo');
        await expect(directionRow(page, 'G0014')).toHaveCount(1);
    });

    test('unticked, the create says moveTasks false and the toast is the usual one', async ({ page }) => {
        const b = await followManaged(page, { features: MOVE, preview: { inside: ['G0001'], move: 7 } });
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await f.locator('.direction-form__move-check').click();
        await expect(f.locator('#direction-form-move-tasks')).not.toBeChecked();
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => creates(b).map(w => w.body)).toEqual([{ ...sent, moveTasks: false }]);
        const toast = page.locator('.toast[data-kind="direction"]');
        await expect(toast).toContainText('Direction created · at the end of the order');
        // Nothing moved, nothing to take back: the work alone.
        await expect(toast.locator('.toast-action')).toHaveText([/Work on this direction/]);
    });

    test('nothing to move: the sentence alone, no question, the body as before', async ({ page }) => {
        const b = await followManaged(page, { features: MOVE, preview: { inside: ['G0001', 'G0002'], move: 0 } });
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await expect(f.locator('.direction-form__move-inside')).toHaveText(
            'The new direction lies inside the directions Předci: Jan Fíšek and Potomci: Josef Fíšek. The people in it stay in the wider directions too.');
        await expect(f.locator('.direction-form__move-check')).toBeHidden();
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => creates(b).map(w => w.body)).toEqual([sent]);
    });

    test('an older research without directions.move: no preview asked, the form as before', async ({ page }) => {
        const b = await followManaged(page, { preview: { inside: ['G0001'], move: 7 } });
        await openOverview(page);
        await openNew(page);
        const f = form(page);
        await pick(page, 'fiskova', 'Marie Fíšková');
        await page.waitForTimeout(600);
        await expect(f.locator('.direction-form__move')).toBeHidden();
        await f.locator('#direction-form-submit').click();
        await expect.poll(() => creates(b).map(w => w.body)).toEqual([sent]);
        expect(previews(b)).toEqual([]);
    });
});

test.describe('the person\'s research items with a research that manages its directions', () => {
    test('Find ancestors / descendants open the form without a mark; a paused one restarts through the bridge', async ({ page }) => {
        const b = await followManaged(page);
        await card(page, 'Josef').click();
        const sub = await openPersonSubmenu(page, 'research');
        const anc = sub.locator('[data-action="research-ancestors"]');
        await expect(anc.locator('.research-open-mark')).toHaveCount(0);
        await expect(anc.locator('.research-ai-badge')).toHaveCount(0);
        await anc.click();
        const f = form(page);
        await expect(f.locator('.direction-form__who-name')).toHaveText('Josef Fíšek');
        await expect(f.locator('.direction-form__kind[aria-checked="true"]')).toHaveText('↑Ancestors');
        await expect(f.locator('#direction-form-name')).toHaveValue('Ancestors: Josef Fíšek');
        await f.locator('[data-dismiss]').click();
        await expect(f).toHaveCount(0);

        await card(page, 'Anna').click();
        const sub2 = await openPersonSubmenu(page, 'research');
        const anna = sub2.locator('[data-action="research-ancestors"]');
        await expect(anna.locator('.menu-item-note')).toHaveText('Paused · restart');
        await expect(anna.locator('.research-open-mark')).toHaveCount(0);
        await anna.click();
        await expect.poll(() => directionWrites(b).map(w => [w.path, w.body])).toEqual([['directions/G0004/state', { do: 'resume' }]]);
        expect(await launchedLinks(page)).toEqual([]);
    });

    test('an older research: the items open the terminal with its mark, as before', async ({ page }) => {
        await followManaged(page, { caps: null });
        await card(page, 'Josef').click();
        const sub = await openPersonSubmenu(page, 'research');
        const anc = sub.locator('[data-action="research-ancestors"]');
        await expect(anc.locator('.research-open-mark')).toHaveCount(1);
        await anc.click();
        await expect(form(page)).toHaveCount(0);
        expect(await launchedLinks(page)).toEqual([`strom-research://research?tree=${UUID}&person=P0001&direction=ancestors`]);
    });

    test('In direction: on top of Research › and in the person detail, opening the overview on it', async ({ page }) => {
        const b = await followManaged(page, { features: ['directions.people'] });
        await expect.poll(() => b.writes.filter(w => w.method === 'GET').length).toBeGreaterThan(0);
        await card(page, 'Jan').click();
        const sub = await openPersonSubmenu(page, 'research');
        await expect(sub.locator('.menu-section-header').first()).toHaveText('In direction');
        const line = sub.locator('[data-action="research-in-line:G0001"]');
        await expect(line.locator('.menu-item-glyph')).toHaveText('↑');
        await expect(line.locator('.menu-item-line')).toHaveText('Předci: Jan Fíšek');
        await expect(line.locator('.menu-item-state')).toHaveText('in progress');
        await expect(line.locator('.research-open-mark')).toHaveCount(0);
        await line.click();
        await expect(directionRow(page, 'G0001')).toHaveClass(/is-open/);
        await page.keyboard.press('Escape');
    });

    test('In direction: more than two, two named and "and 1 more"', async ({ page }) => {
        const b = await followManaged(page, {
            features: ['directions.people'],
            researches: [
                ...MANAGED_DIRECTIONS,
                { id: 'G0021', name: 'Otázka: Jan Fíšek', state: 'active', direction: 'question', focus: 'P0012', question: 'Kdo byl kmotr?' },
                { id: 'G0022', name: 'Potomci: Jan Fíšek', state: 'paused', direction: 'descendants', focus: 'P0012' },
            ],
        });
        await expect.poll(() => b.writes.filter(w => w.method === 'GET').length).toBeGreaterThan(0);
        await card(page, 'Jan').click();
        const sub = await openPersonSubmenu(page, 'research');
        await expect(sub.locator('.menu-section-header').first()).toHaveText('In directions');
        await expect(sub.locator('[data-action^="research-in-line"] .menu-item-label'))
            .toHaveText(['Předci: Jan Fíšek', 'Otázka: Jan Fíšek', 'and 1 more']);
    });

    test('In direction in the person detail', async ({ page }) => {
        const b = await followManaged(page, { features: ['directions.people'], caps: { ...CAPS } });
        await expect.poll(() => b.writes.filter(w => w.method === 'GET').length).toBeGreaterThan(0);
        await card(page, 'Jan').click();
        await page.locator('.context-menu [data-action="edit"], .context-menu [data-action="view"]').first().click();
        const row = page.locator('#pm-in-line');
        await expect(row).toBeVisible();
        await expect(row.locator('.pm-in-line-label')).toHaveText('In direction');
        await expect(row.locator('.pm-in-line-link')).toHaveText('↑Předci: Jan Fíšek');
        await expect(row.locator('.pm-in-line-working')).toHaveText('in progress');
        await row.locator('.pm-in-line-link').click();
        await expect(directionRow(page, 'G0001')).toHaveClass(/is-open/);
    });
});
