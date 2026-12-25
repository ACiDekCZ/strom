import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, addRelation, card, importJsonAsNewTree, mergeCompare, mergeCurrentStep } from './helpers.js';

/**
 * Dialogs whose header is a bare <h2> — the confirm box, the event editor,
 * every form-modal — keep that heading as a direct child of .modal. The shared
 * skeleton drops the modal's own padding (header and body bring their own), so
 * the bare heading alone lost its inset and sat flush against the panel edge,
 * in the rounded corner, while the text under it was properly indented.
 */
async function insets(page: import('@playwright/test').Page) {
    return page.evaluate(() => {
        const modal = document.querySelector('#confirmation-modal .modal') as HTMLElement;
        const title = document.getElementById('confirm-title') as HTMLElement;
        const message = document.getElementById('confirm-message') as HTMLElement;
        const panel = modal.getBoundingClientRect();
        // A block heading fills the width, so its box says nothing about where
        // the text starts — measure the glyphs.
        const range = document.createRange();
        range.selectNodeContents(title);
        const text = range.getBoundingClientRect();
        return {
            title: Math.round(text.x - panel.x),
            titleTop: Math.round(text.y - panel.y),
            message: Math.round(message.getBoundingClientRect().x - panel.x),
        };
    });
}

// Desktop is checked in "the confirm dialog is the small width…" below.
for (const [label, width] of [['mobile', 420], ['tablet', 700]] as const) {
    test(`dialog title lines up with the dialog body (${label})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 760 });
        await openApp(page);
        await page.evaluate(() => {
            window.Strom.UI.showConfirm('Zkontrolovali jsme data.', 'Kontrola dat',
                { ok: 'Zobrazit', cancel: 'Zavrit' });
        });
        await expect(page.locator('#confirmation-modal')).toHaveClass(/active/);

        const m = await insets(page);
        expect(m.title, 'title text starts at the same inset as the body').toBe(m.message);
        expect(m.title, 'and is not flush against the panel edge').toBeGreaterThan(8);
        expect(m.titleTop, 'nor against the top edge').toBeGreaterThan(8);
    });
}

/**
 * Dialog rules (round 14, S6): three widths, footers only for actions (the
 * header × closes), at most one primary button and it sits last (bottom right).
 */
// The person modal keeps its own 560px.
const WIDTH_EXEMPT = new Set(['person-modal']);

test('every dialog has one of the three width classes', async ({ page }) => {
    await openApp(page);
    const missing = await page.evaluate((exempt) => {
        return Array.from(document.querySelectorAll('.modal-overlay'))
            .filter(o => !exempt.includes(o.id))
            .filter(o => {
                const m = o.querySelector(':scope > .modal');
                return m && !/\bmodal--(sm|md|lg)\b/.test(m.className);
            })
            .map(o => o.id);
    }, [...WIDTH_EXEMPT]);
    expect(missing).toEqual([]);
});

/**
 * Dialog kinds (dialogs unification): every dialog declares data-dialog-kind.
 * form / info / choice / picker: a header × AND exactly one footer button
 * [data-dismiss] — "Close" for info, "Cancel" otherwise — standing right
 * before the single primary (or last when there is none). Decisions have no ×.
 */
async function dialogRuleProblems(page: import('@playwright/test').Page): Promise<string[]> {
    return page.evaluate(() => {
        const out: string[] = [];
        document.querySelectorAll('.modal-overlay').forEach(o => {
            const modal = o.querySelector(':scope > .modal');
            if (!modal) return;
            const id = o.id || '(no id)';
            const kind = modal.getAttribute('data-dialog-kind');
            if (!kind) { out.push(`${id}: no data-dialog-kind`); return; }
            const hasX = !!modal.querySelector('.close-btn');
            const prim = Array.from(modal.querySelectorAll('.buttons .primary, .buttons .btn-primary'));
            if (prim.length > 1) out.push(`${id}: ${prim.length} primaries`);
            if (kind === 'decision') {
                // A decision may carry a hidden × for another state of the same window (the recipient's start
                // reopened from the menu shows ×, 1221); shown it must not be.
                if (modal.querySelector('.close-btn:not([hidden])')) out.push(`${id}: decision with ×`);
                return;
            }
            if (!['form', 'info', 'choice', 'picker'].includes(kind)) { out.push(`${id}: unknown kind ${kind}`); return; }
            if (!hasX) out.push(`${id}: no ×`);
            const dismiss = Array.from(modal.querySelectorAll('.buttons [data-dismiss]'));
            if (dismiss.length !== 1) { out.push(`${id}: ${dismiss.length} [data-dismiss]`); return; }
            const d = dismiss[0] as HTMLElement;
            const want = kind === 'info' ? 'Close' : 'Cancel';
            if ((d.textContent || '').trim() !== want) out.push(`${id}: dismiss says "${(d.textContent || '').trim()}", want ${want}`);
            if (!d.classList.contains('secondary')) out.push(`${id}: dismiss not secondary`);
            // Between it and the primary only the actions that do the same as the primary and more: "Save and
            // continue", "Add and another", "Add and continue" (spec 200 §2, §5).
            const andMore = ['btn-save-continue', 'rel-preview-btn', 'rel-submit-more', 'rel-submit-continue'];
            let next = d.nextElementSibling;
            while (next && andMore.includes(next.id)) next = next.nextElementSibling;
            if (prim.length === 1 ? next !== prim[0] : next !== null) out.push(`${id}: dismiss not right before the primary / last`);
        });
        return out;
    });
}

test('every dialog follows its kind: ×, one Close|Cancel before the primary', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'child', 'Petr', 'Novak');
    const janId = await card(page, 'Jan').getAttribute('data-id');
    const petrId = await card(page, 'Petr').getAttribute('data-id');
    // Built-per-open dialogs: open each, check, close.
    const dynamic: Array<[string, string]> = [
        ['kinship-modal', `window.Strom.UI.showRelationshipCalculator('${janId}')`],
        ['archives-modal', `window.Strom.UI.showArchiveSearch('${janId}')`],
        ['surnames-modal', 'window.Strom.UI.showSurnamesDialog()'],
        ['split-modal', 'window.Strom.UI.showSplitDialog()'],
        ['reassign-modal', `window.Strom.UI.openReassignPicker('${petrId}', '${janId}', 'parent')`],
        ['move-pair-modal', `window.Strom.UI.openMovePairPicker('${petrId}')`],
        ['research-info-modal', 'window.Strom.UI.showResearchInfoDialog()'],
        ['person-sources-modal', `window.Strom.UI.showPersonSourcesDialog('${janId}')`],
        ['person-story-modal', `window.Strom.UI.showPersonStoryDialog('${janId}')`],
        ['family-axes-modal', `window.Strom.UI.showFamilyAxesDialog('${janId}', { ring: 1 }, () => {})`],
    ];
    await page.evaluate((id) => window.Strom.DataManager.updatePerson(id, { story: { text: 'Kovar.' } }), janId!);
    expect(await dialogRuleProblems(page)).toEqual([]);
    for (const [id, open] of dynamic) {
        await page.evaluate(open);
        await expect(page.locator(`#${id}`), id).toBeVisible();
        expect(await dialogRuleProblems(page), id).toEqual([]);
        // Its footer Close/Cancel runs the dialog's own close (a click on
        // the title first folds away an open person-picker list).
        await page.locator(`#${id} .modal-header h2`).click();
        await page.locator(`#${id} [data-dismiss]`).click();
        await expect(page.locator(`#${id}`), id).toBeHidden();
    }
});

// Change structure… draws each step's footer; the dialog closed (the static
// audit above), every step keeps the rules: options Close (info), the steps
// that lead on Back · Cancel · primary (as the merge guide), the file Cancel.
test('Change structure: every step follows its kind, closed and open', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await addRelation(page, 'Jan', 'child', 'Petr', 'Novak');
    await page.evaluate(() => window.Strom.TreeManager.createTree('Rodina Kalinovských'));
    expect(await dialogRuleProblems(page)).toEqual([]);
    await page.evaluate(() => window.Strom.UI.showStructureDialog(window.Strom.TreeManager.getActiveTreeId()!));
    const dialog = page.locator('#structure-modal');
    const step = async (key: string) => {
        await expect(dialog).toHaveAttribute('data-step', key);
        expect(await dialogRuleProblems(page), key).toEqual([]);
    };
    await step('options');
    await dialog.locator('.menu-option[data-action="select"]').click();
    await step('who');
    await dialog.locator('#structure-footer [data-action="continue"]').click();
    await step('summary');
    await dialog.locator('#structure-back').click();
    await dialog.locator('#structure-back').click();
    await dialog.locator('.menu-option[data-action="into"]').click();
    await step('join-what');
    await dialog.locator('#structure-back').click();
    await dialog.locator('.menu-option[data-action="from"]').click();
    await step('from');
    await dialog.locator('#structure-back').click();
    await dialog.locator('.menu-option[data-action="file"]').click();
    await step('file');
    // Cancel of a step that leads on closes the whole dialog.
    await dialog.locator('#structure-back').click();
    await dialog.locator('.menu-option[data-action="select"]').click();
    await dialog.locator('#structure-footer [data-dismiss]').click();
    await expect(dialog).toBeHidden();
});

test('info dialogs close on the backdrop and on Close; forms ignore the backdrop', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    // Info: backdrop click closes.
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const settings = page.locator('#settings-modal');
    await expect(settings).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(settings).toBeHidden();
    // Info: the footer Close closes, and so does Escape.
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await settings.locator('[data-dismiss]').click();
    await expect(settings).toBeHidden();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await expect(settings).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    // Form: a backdrop click keeps it open.
    await page.evaluate(() => window.Strom.UI.showNewTreeDialog());
    const form = page.locator('#new-tree-modal');
    await expect(form).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(form).toBeVisible();
    await form.locator('[data-dismiss]').click();
    await expect(form).toBeHidden();
});

// A press inside a dialog released on its backdrop (text selected by dragging past the edge) fires the
// click on the backdrop: it closes nothing; a click on the backdrop itself still does.
test('a press inside a dialog released on the backdrop keeps it open', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(() => window.Strom.UI.showSurnamesDialog());
    const dlg = page.locator('#surnames-modal');
    const field = dlg.locator('#surname-other');
    await expect(field).toBeVisible();
    await field.fill('Kvapilecký');
    const box = (await dlg.locator('.modal').boundingBox())!;
    const f = (await field.boundingBox())!;
    await page.mouse.move(f.x + f.width - 10, f.y + f.height / 2);
    await page.mouse.down();
    await page.mouse.move(Math.max(2, box.x - 20), f.y + f.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(dlg).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dlg).toHaveCount(0);
});

// 600px is a phone too (the phone band runs to 640px, like the phone chrome).
for (const [id, width] of [['storage-status-modal', 360], ['storage-status-modal', 600]] as const) {
    test(`${width}px: ${id} footer stacks full width, primary on top`, async ({ page }) => {
        await page.setViewportSize({ width, height: 740 });
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await page.evaluate((dialog) => {
            if (dialog === 'tree-manager-modal') void window.Strom.UI.showTreeManagerDialog();
            else void window.Strom.UI.showStorageStatusDialog();
        }, id);
        const modal = page.locator(`#${id}`);
        await expect(modal).toBeVisible();
        const m = await page.evaluate((dialog) => {
            const footer = document.querySelector(`#${dialog} .buttons`) as HTMLElement;
            const btns = Array.from(footer.children).filter(b => (b as HTMLElement).offsetParent && !b.classList.contains('link-button')) as HTMLElement[];
            const f = footer.getBoundingClientRect();
            const primary = footer.querySelector('.primary') as HTMLElement;
            const dismiss = footer.querySelector('[data-dismiss]') as HTMLElement;
            return {
                overflow: btns.some(b => b.getBoundingClientRect().right > f.right + 0.5 || b.getBoundingClientRect().left < f.left - 0.5),
                fullWidth: btns.every(b => b.getBoundingClientRect().width > f.width - 40),
                primaryAbove: primary.getBoundingClientRect().top < dismiss.getBoundingClientRect().top,
                pageScroll: document.documentElement.scrollWidth > window.innerWidth,
            };
        }, id);
        expect(m).toEqual({ overflow: false, fullWidth: true, primaryAbove: true, pageScroll: false });
    });
}

test('360px: the tree manager footer has Export all and New tree side by side, no Close (× and the drag close it)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(() => void window.Strom.UI.showTreeManagerDialog());
    const modal = page.locator('#tree-manager-modal');
    await expect(modal).toBeVisible();
    const m = await page.evaluate(() => {
        const footer = document.querySelector('#tree-manager-modal .buttons') as HTMLElement;
        const btns = Array.from(footer.children).filter(b => (b as HTMLElement).offsetParent) as HTMLElement[];
        const f = footer.getBoundingClientRect();
        const [a, b] = btns.map(x => x.getBoundingClientRect());
        return {
            labels: btns.map(x => x.innerText.replace(/\s+/g, ' ').trim()),
            sideBySide: Math.abs(a.top - b.top) < 1,
            tall: btns.every(x => x.getBoundingClientRect().height >= 48),
            overflow: btns.some(x => x.getBoundingClientRect().right > f.right + 0.5 || x.getBoundingClientRect().left < f.left - 0.5),
            pageScroll: document.documentElement.scrollWidth > window.innerWidth,
        };
    });
    expect(m).toEqual({ labels: ['Export all', '+ New tree'], sideBySide: true, tall: true, overflow: false, pageScroll: false });
});

test('the confirm dialog is the small width and its title keeps the 20px/24px inset, lined up with the body (desktop)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await page.evaluate(() => {
        void window.Strom.UI.showConfirm('Zkontrolovali jsme data.', 'Kontrola dat',
            { ok: 'Zobrazit', cancel: 'Zavrit' });
    });
    await expect(page.locator('#confirmation-modal')).toHaveClass(/active/);
    const m = await page.evaluate(() => {
        const modal = document.querySelector('#confirmation-modal .modal') as HTMLElement;
        const h = getComputedStyle(document.getElementById('confirm-title')!);
        return { width: Math.round(modal.getBoundingClientRect().width), pad: `${h.paddingTop} ${h.paddingRight} ${h.paddingBottom} ${h.paddingLeft}` };
    });
    expect(m.width).toBe(440);
    expect(m.pad).toBe('20px 24px 0px 24px');

    const i = await insets(page);
    expect(i.title, 'title text starts at the same inset as the body').toBe(i.message);
    expect(i.title, 'and is not flush against the panel edge').toBeGreaterThan(8);
    expect(i.titleTop, 'nor against the top edge').toBeGreaterThan(8);
});

test('tree manager: no primary in the footer (the row under the pointer has it), Close last; rows offer "Open at startup"', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    const manager = page.locator('#tree-manager-modal');
    await expect(manager).toBeVisible();
    const footer = manager.locator('.tree-manager-footer');
    // spec 139 §7.1: New tree is secondary.
    await expect(footer.locator('button.primary')).toHaveCount(0);
    await expect(footer.locator('button')).toHaveCount(3);
    await expect(footer.locator('button').nth(1)).toHaveClass(/tree-manager-new-btn/);
    await expect(footer.locator('button').last()).toHaveAttribute('data-dismiss', '');
    await expect(footer.locator('[data-dismiss]')).toHaveText('Close');
    await expect(footer).not.toContainText('Default tree');

    const more = manager.locator('.tree-row-menu-btn').first();
    await expect(more).toHaveAttribute('aria-label', 'More actions');
    await more.click();
    const toggle = manager.locator('.tree-startup-toggle').first();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    const id = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
    expect(await page.evaluate(() => window.Strom.TreeManager.getDefaultTree())).toBe(id);
    await manager.locator('.tree-row-menu-btn').first().click();
    await expect(manager.locator('.tree-startup-toggle').first()).toHaveAttribute('aria-checked', 'true');
});

test('surname spellings: Link is the footer primary, typed spellings use an Add button', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.showSurnamesDialog());
    const modal = page.locator('#surnames-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.buttons #surnames-link')).toHaveClass(/primary/);
    await expect(modal.locator('.buttons button')).toHaveCount(2);
    await expect(modal.locator('.buttons [data-dismiss]')).toHaveText('Close');
    await expect(modal.locator('#surname-other-add')).toHaveText('Add');
    await expect(modal.locator('.surnames-none .empty-block-title')).toBeVisible();
});

test('1000px is a tablet: the dialog × is a 44px target (the tablet band runs to 1024px)', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 740 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(() => void window.Strom.UI.showStorageStatusDialog());
    const close = page.locator('#storage-status-modal .close-btn');
    await expect(close).toBeVisible();
    const box = (await close.boundingBox())!;
    expect(Math.round(box.width)).toBe(44);
    expect(Math.round(box.height)).toBe(44);
});

test('segment switches in dialogs: square inner buttons, the outer corners follow the rounded container that clips them (T02)', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await expect(page.locator('#person-modal')).toBeVisible();
    const m = await page.evaluate(() => ['#gender-segment', '#person-modal .primary-name-segment'].map(sel => {
        const seg = document.querySelector(sel) as HTMLElement;
        const radii = (el: Element) => {
            const cs = getComputedStyle(el);
            return [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
        };
        return {
            buttons: Array.from(seg.querySelectorAll('.segment-btn')).map(b => radii(b).join(' ')),
            container: radii(seg).every(r => parseFloat(r) > 0),
            clips: getComputedStyle(seg).overflow === 'hidden',
        };
    }));
    const square = '0px 0px 0px 0px';
    // The selection line (sel-css) runs inside the cell, so the end cells round
    // their outer corners to the container's inner radius: the dialog's text
    // fields' 8px (T54 H11) - 1px border.
    const first = '7px 0px 0px 7px';
    const last = '0px 7px 7px 0px';
    expect(m).toEqual([
        // Male | Female | Unknown (U01)
        { buttons: [first, square, last], container: true, clips: true },
        // Surname in use: Birth | Married | Both (spec 024, 192)
        { buttons: [first, square, last], container: true, clips: true },
    ]);
});

/** Where the person card's footer buttons are (edit mode of a saved person). */
async function personFooter(page: import('@playwright/test').Page) {
    return page.evaluate(() => {
        const modal = document.querySelector('#person-modal .modal') as HTMLElement;
        const footer = modal.querySelector('.pm-footer') as HTMLElement;
        const content = modal.querySelector('.modal-content') as HTMLElement;
        const shown = (id: string) => {
            const el = document.getElementById(id) as HTMLElement;
            return !!el.offsetParent && el.getBoundingClientRect().height > 0;
        };
        const del = document.getElementById('btn-delete') as HTMLElement;
        const save = document.getElementById('btn-save')!.getBoundingClientRect();
        const merge = document.getElementById('btn-merge')!.getBoundingClientRect();
        return {
            cancel: shown('pm-dismiss'),
            save: shown('btn-save'),
            merge: shown('btn-merge'),
            delete: shown('btn-delete'),
            // One row: the same vertical centre (a bordered secondary is 2px taller).
            saveMergeOneRow: Math.abs((save.top + save.bottom) / 2 - (merge.top + merge.bottom) / 2) < 1,
            deleteIn: footer.contains(del) ? 'footer' : content.contains(del) ? 'content' : 'elsewhere',
            // At the end of the content: nothing below it in the scroll body.
            deleteLast: content.contains(del) ? del.getBoundingClientRect().bottom >= Math.max(
                ...Array.from(content.querySelectorAll('*')).filter(e => !del.contains(e) && !e.contains(del)
                    && (e as HTMLElement).offsetParent).map(e => e.getBoundingClientRect().bottom)) - 0.5 : false,
            overflow: Array.from(footer.children).some(b => (b as HTMLElement).offsetParent
                && (b.getBoundingClientRect().right > footer.getBoundingClientRect().right + 0.5)),
        };
    });
}

test('phone: the person card footer has Merge and Save side by side, no Cancel, Delete person at the end of the content (T24)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const id = await card(page, 'Jan').getAttribute('data-id');
    await page.evaluate((pid) => window.Strom.UI.showEditPersonModal(pid as never), id);
    await expect(page.locator('#person-modal')).toBeVisible();
    expect(await personFooter(page)).toEqual({
        cancel: false, save: true, merge: true, delete: true, saveMergeOneRow: true,
        deleteIn: 'content', deleteLast: true, overflow: false,
    });
    // The × still closes it.
    await page.locator('#person-modal .pm-header .close-btn').click();
    await expect(page.locator('#person-modal')).toBeHidden();

    // A locked (read-only) card keeps its Close: nothing else would be in the footer.
    await page.evaluate((pid) => window.Strom.DataManager.updatePerson(pid as never, { isLocked: true }), id);
    await page.evaluate((pid) => window.Strom.UI.showEditPersonModal(pid as never), id);
    await expect(page.locator('#person-modal #pm-dismiss')).toBeVisible();
    await expect(page.locator('#person-modal #pm-dismiss')).toHaveText('Close');
    await page.locator('#person-modal #pm-dismiss').click();
    await page.evaluate((pid) => window.Strom.DataManager.updatePerson(pid as never, { isLocked: false }), id);

    // Back to a tablet width: the footer gets Delete and Cancel back.
    await page.setViewportSize({ width: 800, height: 844 });
    await page.evaluate((pid) => window.Strom.UI.showEditPersonModal(pid as never), id);
    const tablet = await personFooter(page);
    expect(tablet).toMatchObject({ cancel: true, save: true, merge: true, delete: true, saveMergeOneRow: true, deleteIn: 'footer' });
});

test('desktop: the person card footer keeps Delete person, Merge, Cancel and Save in one row (T24)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const id = await card(page, 'Jan').getAttribute('data-id');
    await page.evaluate((pid) => window.Strom.UI.showEditPersonModal(pid as never), id);
    await expect(page.locator('#person-modal')).toBeVisible();
    expect(await personFooter(page)).toMatchObject({ cancel: true, save: true, merge: true, delete: true, saveMergeOneRow: true, deleteIn: 'footer' });
});

// German has the longest footer words ("Person löschen…", "Zusammenführen
// mit…"): from a tablet up each footer button keeps its text on one line,
// in one row with the app's font, and nothing spills out of the footer with a
// much wider font (Verdana stands in for wider fonts on CI).
for (const vp of [
    { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 844, height: 390 },
]) {
    for (const font of ['default', 'wide'] as const) {
        test(`${vp.width}px (${font} font): the German person card footer buttons do not wrap`, async ({ page }) => {
            await page.setViewportSize(vp);
            await openApp(page);
            await createFirstPerson(page, 'Jan', 'Novak');
            const id = await card(page, 'Jan').getAttribute('data-id');
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            if (font === 'wide') await page.addStyleTag({ content: '#person-modal .pm-footer button { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
            await page.evaluate((pid) => window.Strom.UI.showEditPersonModal(pid as never), id);
            await expect(page.locator('#person-modal')).toBeVisible();
            const m = await page.evaluate(() => {
                const footer = document.querySelector('#person-modal .pm-footer') as HTMLElement;
                const fr = footer.getBoundingClientRect();
                const shown = [...footer.querySelectorAll<HTMLElement>(':scope > button')].filter(b => b.offsetParent);
                const lines = (b: HTMLElement) => {
                    const range = document.createRange();
                    range.selectNodeContents(b);
                    return new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top))).size;
                };
                return {
                    texts: shown.map(b => b.textContent!.trim()),
                    lines: shown.map(lines),
                    inFooter: shown.every(b => b.getBoundingClientRect().right <= fr.right + 0.5 && b.getBoundingClientRect().left >= fr.left - 0.5),
                    oneRow: new Set(shown.map(b => Math.round((b.getBoundingClientRect().top + b.getBoundingClientRect().bottom) / 2))).size <= 2
                        && Math.max(...shown.map(b => b.getBoundingClientRect().bottom)) - Math.min(...shown.map(b => b.getBoundingClientRect().top)) < 60,
                    pageScroll: document.documentElement.scrollWidth > window.innerWidth,
                };
            });
            expect(m.texts).toEqual(['Person löschen…', 'Zusammenführen mit…', 'Abbrechen', 'Speichern']);
            expect(m).toMatchObject({ lines: [1, 1, 1, 1], inFooter: true, pageScroll: false });
            // The app's own font keeps one row; a much wider one may put Delete person on its own.
            if (font === 'default') expect(m.oneRow).toBe(true);
        });
    }
}

// Settings > Person card > Spacing (spec 069 §1): the row right after the card
// type's block, before "Show on card"; the two options and their pictures fit
// in every language at the three widths.
for (const width of [1440, 1024, 390]) {
    test(`${width}px: the Spacing row sits after the card type, its options fit in en/cs/de/pl`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await openApp(page);
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), lang);
            await page.evaluate(() => window.Strom.UI.showSettingsDialog());
            const row = page.locator('#settings-modal #tree-spacing-setting');
            await expect(row).toBeVisible();
            const m = await row.evaluate((el) => {
                const seg = el.querySelector('.tree-spacing-options') as HTMLElement;
                const opts = [...seg.querySelectorAll<HTMLElement>('.settings-radio')];
                const modal = el.closest('.modal') as HTMLElement;
                return {
                    prev: el.previousElementSibling?.id,
                    next: el.nextElementSibling?.id,
                    group: el.closest('.settings-group')?.getAttribute('aria-labelledby'),
                    segFits: seg.scrollWidth <= seg.clientWidth,
                    rowInModal: el.getBoundingClientRect().right <= modal.getBoundingClientRect().right + 0.5,
                    labelsFit: [...seg.querySelectorAll<HTMLElement>('.spacing-opt-label')]
                        .every(l => l.scrollWidth <= l.clientWidth && l.getBoundingClientRect().right <= l.closest('.settings-radio')!.getBoundingClientRect().right),
                    glyphs: [...seg.querySelectorAll<HTMLElement>('.spacing-glyph')].map(g => `${g.offsetWidth}x${g.offsetHeight}`),
                    minHeight: Math.min(...opts.map(o => o.getBoundingClientRect().height)),
                    pageScroll: document.documentElement.scrollWidth > window.innerWidth,
                };
            });
            expect(m, lang).toEqual({
                prev: 'card-fields-settings', next: 'card-signals-settings', group: 'settings-group-card',
                segFits: true, rowInModal: true, labelsFit: true, glyphs: ['30x14', '30x14'],
                minHeight: m.minHeight, pageScroll: false,
            });
            expect(m.minHeight, lang).toBeGreaterThanOrEqual(width === 390 ? 44 : 38);
            await page.keyboard.press('Escape');
            await expect(page.locator('#settings-modal')).toBeHidden();
        }
    });
}

// The image export dialog's Spacing (spec 069 §4): after the format and the
// orientation, before the guide page; its options with their sheet counts
// fit in every language at the three widths, and on a phone the options are
// 48px and the fields 44px tall.
for (const width of [1440, 1024, 390]) {
    test(`${width}px: the export dialog's Spacing row sits under the paper, its options fit in en/cs/de/pl`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(page.locator('.person-card').first()).toBeVisible();
        let counted = 0;
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), lang);
            await page.evaluate(() => window.Strom.UI.showPosterDialog());
            const modal = page.locator('#poster-modal');
            const row = modal.locator('.poster-spacing');
            await expect(row).toBeVisible();
            for (const format of ['A4', 'A3']) {
                for (const orientation of ['portrait', 'landscape']) {
                    await modal.locator('#poster-format').selectOption(format);
                    await modal.locator('#poster-orientation').selectOption(orientation);
                    const m = await row.evaluate((el) => {
                        const seg = el.querySelector('.tree-spacing-options') as HTMLElement;
                        const opts = [...seg.querySelectorAll<HTMLElement>('.settings-radio')];
                        const dialog = el.closest('.modal') as HTMLElement;
                        const inside = (e: HTMLElement) => e.getBoundingClientRect().right <= e.closest('.settings-radio')!.getBoundingClientRect().right + 0.5;
                        const texts = [...seg.querySelectorAll<HTMLElement>('.spacing-opt-label, .poster-sheets')].filter(t => !t.hidden);
                        return {
                            prev: el.previousElementSibling?.className,
                            next: el.nextElementSibling?.querySelector('#poster-guide-page') ? 'guide' : null,
                            segFits: seg.scrollWidth <= seg.clientWidth,
                            rowInModal: el.getBoundingClientRect().right <= dialog.getBoundingClientRect().right + 0.5,
                            textsFit: texts.every(t => t.scrollWidth <= t.clientWidth + 0.5 && inside(t)),
                            counts: el.querySelectorAll('.poster-sheets:not([hidden])').length,
                            glyphs: [...seg.querySelectorAll<HTMLElement>('.spacing-glyph')].map(g => `${g.offsetWidth}x${g.offsetHeight}`),
                            minHeight: Math.min(...opts.map(o => o.getBoundingClientRect().height)),
                            fields: Math.min(...[...dialog.querySelectorAll<HTMLElement>('select')].filter(s => s.getClientRects().length > 0).map(s => s.getBoundingClientRect().height)),
                            dialogScroll: dialog.scrollWidth > dialog.clientWidth,
                            pageScroll: document.documentElement.scrollWidth > window.innerWidth,
                        };
                    });
                    const where = `${lang} ${format} ${orientation}`;
                    expect(m, where).toEqual({
                        prev: 'form-row', next: 'guide', segFits: true, rowInModal: true, textsFit: true,
                        counts: m.counts, glyphs: ['30x14', '30x14'], minHeight: m.minHeight, fields: m.fields,
                        dialogScroll: false, pageScroll: false,
                    });
                    expect([0, 2], where).toContain(m.counts);
                    counted += m.counts;
                    expect(m.minHeight, where).toBeGreaterThanOrEqual(width === 390 ? 48 : 42);
                    if (width === 390) expect(m.fields, where).toBeGreaterThanOrEqual(44);
                }
            }
            await page.evaluate(() => window.Strom.UI.closePosterDialog());
        }
        expect(counted, 'the sheet counts showed in some format').toBeGreaterThan(0);
    });
}

/**
 * The import guide's step 3 builds its dialogs per open (spec 134 §5): the
 * question when a person others link through is unticked (5a, a decision:
 * no ×, Cancel before the primary) and the choice of a person for
 * "Ancestors of…" (5c, a picker), both the small width. A file with Kvido
 * (joined with the tree), his father and grandfather; invented people.
 */
test('import guide step 3: the untick question (5a) and the person picker (5c) follow their kinds', async ({ page }) => {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    const file = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I1@ INDI', '1 NAME Kvido /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1921', '2 PLAC Křemenná', '1 FAMC @F1@',
        '0 @I2@ INDI', '1 NAME Budivoj /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1890', '1 FAMS @F1@', '1 FAMC @F2@',
        '0 @I3@ INDI', '1 NAME Bonifác /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1860', '1 FAMS @F2@',
        '0 @F1@ FAM', '1 HUSB @I2@', '1 CHIL @I1@', '0 @F2@ FAM', '1 HUSB @I3@', '1 CHIL @I2@', '0 TRLR'].join('\n');
    await page.locator('#gedcom-input').setInputFiles({ name: 'rodokmen.ged', mimeType: 'text/plain', buffer: Buffer.from(file, 'utf-8') });
    const wizard = page.locator('#merge-modal');
    await mergeCompare(wizard);
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');

    await wizard.locator('.merge-s3-row').filter({ has: page.locator('.merge-s3-name', { hasText: 'Budivoj' }) }).locator('input[type="checkbox"]').click();
    for (const [id, close] of [['merge-s3-unlink', '[data-dismiss]'], ['merge-s3-pick', '.buttons [data-dismiss]']] as const) {
        if (id === 'merge-s3-pick') await wizard.locator('.merge-s3-variants [data-v="ancestors"]').click();
        const dialog = page.locator(`#${id}`);
        await expect(dialog, id).toBeVisible();
        await expect(dialog.locator(':scope > .modal'), id).toHaveClass(/\bmodal--sm\b/);
        expect(await dialogRuleProblems(page), id).toEqual([]);
        // Focus is inside the dialog, and Tab keeps it there.
        for (let i = 0; i < 12; i++) {
            await page.keyboard.press('Tab');
            expect(await dialog.evaluate(el => el.contains(document.activeElement)), id).toBe(true);
        }
        await dialog.locator(close).click();
        await expect(dialog, id).toHaveCount(0);
    }
});

/**
 * The import guide's "Link to a person…" (spec 134 §6, 6b) is a picker of
 * the middle width: × in its header, Cancel before the primary, the focus
 * kept inside. A file with Kvido (joined with the tree) and a father and son
 * with no way to the tree; invented people.
 */
test('import guide: the dialog Link to a person… (6b) follows its kind', async ({ page }) => {
    await openApp(page);
    await importJsonAsNewTree(page, 'e2e/fixtures/modrinovi.json', 'Modřínovi');
    const file = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I1@ INDI', '1 NAME Kvido /Modřín/', '1 SEX M', '1 BIRT', '2 DATE 1921', '2 PLAC Křemenná',
        '0 @I2@ INDI', '1 NAME Radhost /Jilm/', '1 SEX M', '1 BIRT', '2 DATE 1860', '1 FAMS @F1@',
        '0 @I3@ INDI', '1 NAME Božetěch /Jilm/', '1 SEX M', '1 BIRT', '2 DATE 1890', '1 FAMC @F1@',
        '0 @F1@ FAM', '1 HUSB @I2@', '1 CHIL @I3@', '0 TRLR'].join('\n');
    await page.locator('#gedcom-input').setInputFiles({ name: 'rodokmen.ged', mimeType: 'text/plain', buffer: Buffer.from(file, 'utf-8') });
    const wizard = page.locator('#merge-modal');
    await mergeCompare(wizard);
    await wizard.locator('#merge-next').click();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '3');
    await wizard.locator('#merge-s3-tab-groups').click();
    await wizard.locator('#merge-s3-groups [data-decide="connect"]').first().click();
    const dialog = page.locator('#merge-connect-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(':scope > .modal')).toHaveClass(/\bmodal--md\b/);
    expect(await dialogRuleProblems(page)).toEqual([]);
    for (let i = 0; i < 12; i++) {
        await page.keyboard.press('Tab');
        expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
    }
    await dialog.locator('.buttons [data-dismiss]').click();
    await expect(dialog).toHaveCount(0);
});
