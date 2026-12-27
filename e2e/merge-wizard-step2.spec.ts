import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, mergeCompare, mergeCurrentStep, mergeDecide, mergeOpenList, mergePair, mergeRow, expectMergeCount, mergeGoToStep, mergeDecButton, mergeCounts } from './helpers.js';
import { syntheticTree } from '../src/__tests__/helpers/synthetic-tree';
import { calibrationWorkload, machineFactor, normalizedMs } from '../src/__tests__/helpers/perf-budget';
import type { StromData } from '../src/types';

/**
 * Step 2 of the import guide (spec 134 §4, K3.3–K3.5): the comparison in
 * parts with its progress and Stop, the recalculated suggestions after a
 * decision, several candidates of the tree, the joins undone. One question
 * about one pair (spec 204 §5): by the mouse, by touch and by the keys, a
 * decision changed, the rest decided at once from ten pairs, everyone in one
 * overview, no sideways scroll at any width. The family Modřín and the places Křemenná and Mechová are
 * invented; the trees are built here.
 */

type P = StromData['persons'][string];

function person(id: string, firstName: string, lastName: string, gender: 'male' | 'female', extra: Partial<P> = {}): P {
    return { id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra } as P;
}

/**
 * The tree Modřínovi (Kvido 1921, Florentýna 1924, their son Teofil 1950,
 * all of Křemenná) and, with `namesake`, another Teofil Modřín (1953, Mechová).
 */
function modrinovi(namesake: boolean): StromData {
    const d = {
        version: 26,
        persons: {
            m_kvido: person('m_kvido', 'Kvido', 'Modřín', 'male', { birthDate: '1921', birthPlace: 'Křemenná', partnerships: ['m_u1'], childIds: ['m_teofil'] } as Partial<P>),
            m_florentyna: person('m_florentyna', 'Florentýna', 'Modřínová', 'female', { birthDate: '1924', birthPlace: 'Křemenná', partnerships: ['m_u1'], childIds: ['m_teofil'] } as Partial<P>),
            m_teofil: person('m_teofil', 'Teofil', 'Modřín', 'male', { birthDate: '1950', birthPlace: 'Křemenná', parentIds: ['m_kvido', 'm_florentyna'] } as Partial<P>),
        },
        partnerships: { m_u1: { id: 'm_u1', person1Id: 'm_kvido', person2Id: 'm_florentyna', childIds: ['m_teofil'], status: 'married' } },
    } as unknown as StromData;
    if (namesake) d.persons['m_teofil2' as never] = person('m_teofil2', 'Teofil', 'Modřín', 'male', { birthDate: '1953', birthPlace: 'Mechová' } as Partial<P>);
    return d;
}

/**
 * The file: Kvido Modřín 1921 (The same), Florentýna and their son Teofil
 * without dates (Maybe the same) and, with `namesake`, a Teofil Modřín 1953 of
 * Mechová (The same as the tree's namesake).
 */
function modrinoviFile(namesake: boolean): StromData {
    const d = {
        version: 26,
        persons: {
            i_kvido: person('i_kvido', 'Kvido', 'Modřín', 'male', { birthDate: '1921', partnerships: ['i_u1'], childIds: ['i_teofil'] } as Partial<P>),
            i_flor: person('i_flor', 'Florentýna', 'Modřínová', 'female', { partnerships: ['i_u1'], childIds: ['i_teofil'] } as Partial<P>),
            i_teofil: person('i_teofil', 'Teofil', 'Modřín', 'male', { parentIds: ['i_kvido', 'i_flor'] } as Partial<P>),
        },
        partnerships: { i_u1: { id: 'i_u1', person1Id: 'i_kvido', person2Id: 'i_flor', childIds: ['i_teofil'], status: 'married' } },
    } as unknown as StromData;
    if (namesake) d.persons['i_teofil_b' as never] = person('i_teofil_b', 'Teofil', 'Modřín', 'male', { birthDate: '1953', birthPlace: 'Mechová' } as Partial<P>);
    return d;
}

/** The tree opened, the file merged into it: the guide on step 1. */
async function openGuide(page: Page, tree: StromData, file: StromData, name = 'Modřínovi'): Promise<Locator> {
    await page.evaluate(async ({ tree, file, name }) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree(tree, name);
        S.MergerUI.startMerge(file, 'modrinovi-2.json');
    }, { tree, file, name });
    const wizard = page.locator('#merge-modal');
    await expect(wizard).toBeVisible();
    await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
    return wizard;
}

test.describe('the comparison of a large tree (K3.5)', () => {
    /** The calibration of e2e/card-photo.spec.ts (script + DOM, src/__tests__/helpers/perf-budget.ts). */
    const PERF_CALIBRATION_ROUNDS = 16;
    const PERF_CALIBRATION_REFERENCE_MS = 155;
    /**
     * The longest pause between two frames while the comparison runs, on the
     * reference machine at rest (normalized ms): the parts take about 40 ms
     * each, so a pause stays well under 200 ms; the comparison in one piece
     * (about 12 s for these trees) is far over it.
     */
    const PERF_BUDGET_FRAME_MS = 600;

    async function calibrate(page: Page): Promise<number> {
        const script = await page.evaluate(([fn, rounds]) => {
            const w = window as unknown as { __calibration?: (r: number) => number };
            w.__calibration ??= new Function(`return (${fn})`)() as (r: number) => number;
            const t = performance.now();
            w.__calibration(rounds);
            return performance.now() - t;
        }, [calibrationWorkload.toString(), PERF_CALIBRATION_ROUNDS] as const);
        const dom = await page.evaluate(() => {
            const t = performance.now();
            const box = document.createElement('div');
            box.style.cssText = 'position:absolute;left:0;top:0;width:1200px;visibility:hidden';
            for (let i = 0; i < 2000; i++) {
                const el = document.createElement('div');
                el.className = 'tov-card';
                el.style.cssText = 'display:inline-block;width:110px;padding:4px;margin:2px;border:1px solid';
                el.textContent = `Calibration ${i} · ${1700 + (i % 300)}`;
                box.appendChild(el);
            }
            document.body.appendChild(box);
            let h = 0;
            for (let i = 0; i < 2000; i += 100) h += (box.children[i] as HTMLElement).offsetTop;
            box.remove();
            return h >= 0 ? performance.now() - t : 0;
        });
        return script + dom;
    }

    test('a 10 000-person tree: the progress grows, the window keeps working, Stop returns to step 1 with its choices', async ({ page }) => {
        test.setTimeout(240_000);
        await openApp(page);
        const tree = syntheticTree({ persons: 10_000, seed: 5 }).data;
        const file = syntheticTree({ persons: 10_000, seed: 6 }).data;
        const wizard = await openGuide(page, tree, file, 'Křemenná');
        await calibrate(page); // warm-up
        const cal = await calibrate(page);

        // The frames are counted from the press of the primary button on.
        await page.evaluate(() => {
            const w = window as unknown as { __gaps: number[]; __frames: boolean };
            w.__gaps = [];
            w.__frames = true;
            let last = performance.now();
            const tick = (t: number) => {
                w.__gaps.push(t - last);
                last = t;
                if (w.__frames) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        });
        await wizard.locator('#merge-next').click();

        // Step 2 "comparing…": the bar, how far, the note and Stop; Continue waits.
        const comparing = wizard.locator('.merge-comparing');
        await expect(comparing).toBeVisible();
        await expect(comparing).toHaveAttribute('aria-busy', 'true');
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
        await expect(wizard.locator('#merge-next')).toBeDisabled();
        const bar = comparing.locator('[role="progressbar"]');
        await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 60_000 }).toBeGreaterThan(0);
        const first = Number(await bar.getAttribute('aria-valuenow'));
        // "i of n people of the tree Křemenná": n is the tree's named people, near 10 000.
        await expect(comparing.locator('.merge-comparing-of')).toHaveText(/^\d+ of (9 ?9\d\d|10 ?000) people of the tree Křemenná/);

        // The window answers meanwhile: the way's button is taken (it has the focus).
        const stepOne = wizard.locator('.merge-progress-short');
        await stepOne.focus();
        await expect(stepOne).toBeFocused();
        await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 60_000 }).toBeGreaterThan(first);

        const gaps = await page.evaluate(() => {
            const w = window as unknown as { __gaps: number[]; __frames: boolean };
            w.__frames = false;
            return w.__gaps;
        });
        expect(gaps.length).toBeGreaterThan(10);
        const longest = Math.max(...gaps.slice(1));
        const normalized = normalizedMs(longest, cal, PERF_CALIBRATION_REFERENCE_MS);
        console.log(`[merge compare] ${gaps.length} frames, longest pause ${longest.toFixed(0)} ms (×${
            machineFactor(cal, PERF_CALIBRATION_REFERENCE_MS).toFixed(2)}) = ${normalized.toFixed(0)} normalized`);
        expect(normalized).toBeLessThan(PERF_BUDGET_FRAME_MS);

        // Stop: back on step 1, nothing compared, the primary compares again.
        await comparing.locator('#merge-compare-stop').click();
        await expect(comparing).toBeHidden();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
        await expect(wizard.locator('#merge-next')).toBeEnabled();
        await expect(wizard.locator('#merge-next')).toContainText('Křemenná');
        expect(await page.evaluate(() => (window.Strom.MergerUI as unknown as { mergeState?: { matches: unknown[] } }).mergeState?.matches.length ?? 0)).toBe(0);
    });
});

/** Vojmír Modřín (1930 in the tree, no date in the file) without a family in either: only offered, decided with the rest. */
function withVojmir(): { tree: StromData; file: StromData } {
    const tree = modrinovi(false);
    tree.persons['m_vojmir' as never] = person('m_vojmir', 'Vojmír', 'Modřín', 'male', { birthDate: '1930' } as Partial<P>);
    const file = modrinoviFile(false);
    file.persons['i_vojmir' as never] = person('i_vojmir', 'Vojmír', 'Modřín', 'male');
    return { tree, file };
}

/** `n` more people like Vojmír, each of another surname. */
function withMany(n: number): { tree: StromData; file: StromData } {
    const both = { tree: modrinovi(false), file: modrinoviFile(false) };
    const surnames = ['Břekový', 'Dřínovský', 'Hložinkový', 'Jeřabinkový', 'Kalinový', 'Klokočný', 'Oskerušák', 'Tavolník', 'Vřesový', 'Zimolezný'];
    for (let i = 0; i < n; i++) {
        both.tree.persons[`m_x${i}` as never] = person(`m_x${i}`, 'Vojmír', surnames[i], 'male', { birthDate: String(1830 + i) } as Partial<P>);
        both.file.persons[`i_x${i}` as never] = person(`i_x${i}`, 'Vojmír', surnames[i], 'male');
    }
    return both;
}

const state = (wizard: Locator): Locator => wizard.locator('#merge-task .merge-task-state');
const title = (wizard: Locator): Locator => wizard.locator('#merge-pair .merge-pair-title');
const decided = (wizard: Locator): Locator => wizard.locator('#merge-pair .merge-decided');

/** The page and everything in the guide: what scrolls or reaches sideways. */
const sideways = (page: Page): Promise<{ page: boolean; wide: string[] }> => page.evaluate(() => {
    const wide = [document.documentElement, ...document.querySelectorAll<HTMLElement>('#merge-modal *')]
        .filter(el => el.clientWidth > 0 && getComputedStyle(el).overflowX !== 'visible' && !el.matches('.merge-progress-names, .sr-only') && el.scrollWidth > el.clientWidth + 1
            && getComputedStyle(el).textOverflow !== 'ellipsis')
        .map(el => `${el.tagName}.${el.className}`);
    return { page: document.documentElement.scrollWidth <= window.innerWidth, wide };
});

test.describe('step 2: decisions (K3.3, K3.4)', () => {
    test('a merge saved for later: its row in Manage trees says "N to decide" as step 2 counts it, not conflicts (134 S-P2)', async ({ page }) => {
        await openApp(page);
        const wizard = await openGuide(page, modrinovi(false), modrinoviFile(false));
        await mergeCompare(wizard);
        await expectMergeCount(wizard, 'pending', 2);
        await wizard.locator('#merge-save-later').click();
        await expect(wizard).toBeHidden();
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const stats = page.locator('#tree-manager-modal .tree-manager-item-pending .tree-manager-pending-text');
        await expect(stats).toContainText(' · 2 to decide · 0/3 reviewed · saved ');
        await expect(stats).not.toContainText('conflict');
    });

    test('by the mouse: one pair after another, No stands beside Yes, a decision changed stays on its pair', async ({ page }) => {
        await openApp(page);
        const { tree, file } = withVojmir();
        const wizard = await openGuide(page, tree, file);
        await mergeCompare(wizard);
        await expectMergeCount(wizard, 'pending', 3);
        await expect(wizard.locator('#merge-task .merge-step-title')).toHaveText('Is it the same person?');
        await expect(state(wizard)).toHaveText('3 of 4 pairs left to decide. 1 person was recognised automatically.');
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        // The answers in place of the primary button, Yes first; no bulk action for so few.
        await expect(wizard.locator('#merge-next')).toBeHidden();
        await expect(wizard.locator('#merge-answer .merge-dec')).toHaveText([/^Yes, the same person/, /^No, a different person/]);
        await expect(wizard.locator('#merge-rest')).toHaveCount(0);

        await mergeDecButton(wizard, 'same').click();
        await expect(title(wizard)).toHaveText('Pair 2 of 3');
        await expect(title(wizard)).toBeFocused();
        await expectMergeCount(wizard, 'pending', 2);
        await mergeDecButton(wizard, 'new').click();
        await expect(title(wizard)).toHaveText('Pair 3 of 3');
        await mergeDecButton(wizard, 'skip').click();
        // The last one: it stays on the screen as decided, the way on has the focus.
        await expect(title(wizard)).toHaveText('Pair 3 of 3');
        await expect(decided(wizard)).toContainText('not added');
        await expect(state(wizard)).toHaveText(/^All decided\./);
        await expect(wizard.locator('#merge-next')).toBeFocused();
        const c = await mergeCounts(wizard);
        expect([c.joined, c.added, c.skipped, c.pending]).toEqual([2, 1, 1, 0]);

        // Back to the first pair by its arrow: Change asks again, the answer that holds marked; No replaces it.
        await wizard.locator('.merge-pair-move[data-move="-1"]').click();
        await wizard.locator('.merge-pair-move[data-move="-1"]').click();
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        await expect(decided(wizard)).toContainText('Decided: Yes, the same person');
        await wizard.locator('.merge-change').click();
        await expect(mergeDecButton(wizard, 'same')).toHaveAttribute('aria-pressed', 'true');
        await expect(mergeDecButton(wizard, 'new')).toHaveAttribute('aria-pressed', 'false');
        await mergeDecButton(wizard, 'new').click();
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        await expect(decided(wizard)).toContainText('Decided: No, a different person');
        await expect(wizard.locator('.merge-change')).toBeFocused();
        await expectMergeCount(wizard, 'joined', 1);
        await expectMergeCount(wizard, 'added', 2);
    });

    test('by the keys: ↑ ↓ go between the pairs, the letters answer, Enter answers nothing, Esc takes Change back', async ({ page }) => {
        await openApp(page);
        const { tree, file } = withVojmir();
        const wizard = await openGuide(page, tree, file);
        await mergeCompare(wizard);
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        await page.keyboard.press('ArrowDown');
        await expect(title(wizard)).toHaveText('Pair 2 of 3');
        await expect(title(wizard)).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        await page.keyboard.press('Enter');
        await expectMergeCount(wizard, 'pending', 3);
        await page.keyboard.press('s');
        await expect(title(wizard)).toHaveText('Pair 2 of 3');
        await page.keyboard.press('n');
        await expect(title(wizard)).toHaveText('Pair 3 of 3');
        // Another person: its dialog, Esc closes only that.
        await page.keyboard.press('a');
        const dialog = page.locator('#merge-manual-dialog');
        await expect(dialog).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(dialog).not.toHaveClass(/active/);
        await expect(title(wizard)).toHaveText('Pair 3 of 3');
        await title(wizard).focus();
        await page.keyboard.press('x');
        await expectMergeCount(wizard, 'pending', 0);
        await expect(wizard.locator('#merge-next')).toBeFocused();
        // Change by the keys, Esc keeps the decision and the guide.
        await wizard.locator('.merge-change').focus();
        await page.keyboard.press('Enter');
        await expect(wizard.locator('#merge-answer')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(wizard.locator('#merge-answer')).toBeHidden();
        await expect(page.locator('#merge-close-confirm')).not.toHaveClass(/active/);
        await expectMergeCount(wizard, 'skipped', 1);
        // Changed: the letter answers again.
        await wizard.locator('.merge-change').focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('s');
        await expectMergeCount(wizard, 'skipped', 0);
        await expectMergeCount(wizard, 'joined', 3);
    });

    test('ten and more pairs left: the rest decided at once but for the pairs of one family; Undo brings them back (134 N2)', async ({ page }) => {
        await openApp(page);
        const { tree, file } = withMany(10);
        const wizard = await openGuide(page, tree, file);
        await mergeCompare(wizard);
        await expectMergeCount(wizard, 'pending', 12);
        // Without Florentýna (her partner is the tree's) and Teofil (his parents are the tree's).
        const rest = wizard.locator('#merge-rest');
        await expect(rest.locator('.merge-rest-label')).toHaveText('12 pairs left. Decide all at once:');
        await expect(rest.locator('[data-rest]')).toHaveText(['Add all as new (10)', 'Add none (10)']);
        await expect(rest.locator('.merge-rest-note')).toContainText('2 pairs');
        await rest.locator('[data-rest="skip"]').click();
        await expectMergeCount(wizard, 'pending', 2);
        await expectMergeCount(wizard, 'skipped', 10);
        await expect(wizard.locator('#merge-rest')).toHaveCount(0);
        await expect(state(wizard)).toHaveText(/^2 of \d+ pairs left to decide\./);
        const toast = page.locator('.toast.show', { hasText: '10 people will not be added.' });
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expectMergeCount(wizard, 'pending', 12);
        await wizard.locator('#merge-rest [data-rest="reject"]').click();
        await expectMergeCount(wizard, 'pending', 2);
        await expectMergeCount(wizard, 'added', 10);
        // One of them changed by itself.
        await mergeDecide(wizard, /Hložinkový/, 'same');
        await expectMergeCount(wizard, 'joined', 2);
        await expectMergeCount(wizard, 'added', 9);
    });

    test('a decision recalculates the undecided pairs: the sentence names them, Show lists only them', async ({ page }) => {
        await openApp(page);
        const wizard = await openGuide(page, modrinovi(true), modrinoviFile(true));
        await mergeCompare(wizard);
        await expect(wizard.locator('.merge-recalc')).toHaveCount(0);
        // The file's Teofil without a date is in fact the tree's Teofil of 1953: Another person…
        await mergeDecide(wizard, /Teofil/, 'other', 'maybe');
        const dialog = page.locator('#merge-manual-dialog');
        await expect(dialog).toHaveClass(/active/);
        await dialog.locator('.person-picker-input').fill('Teofil');
        await dialog.locator('.person-picker-item', { hasText: '1953' }).first().click();
        await dialog.locator('.buttons button.primary').click();
        await expect(dialog).not.toHaveClass(/active/);

        // So the file's Teofil of 1953 has no pair any more: the sentence says so, decided pairs stay.
        const recalc = wizard.locator('.merge-recalc');
        await expect(recalc).toContainText('The decision recalculated 1 suggestion for relatives (Teofil Modřín). Decided pairs do not change.');
        await expectMergeCount(wizard, 'joined', 2);
        await recalc.locator('.merge-recalc-show').click();
        const rows = wizard.locator('#merge-match-list .merge-item');
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText('1953');
        // Everyone again.
        await wizard.locator('.merge-recalc-show').click();
        await expect(rows).toHaveCount(4);
    });

    test('several candidates of the tree: the chosen one stands in the pair and is the one joined', async ({ page }) => {
        await openApp(page);
        const tree = modrinovi(true);
        const wizard = await openGuide(page, tree, modrinoviFile(false));
        await mergeCompare(wizard);
        await mergePair(wizard, /Teofil/, 'maybe');
        const pane = wizard.locator('#merge-pair');
        // The candidates have their own head.
        await expect(pane.locator('.merge-cands-head')).toContainText('2 candidates in the tree Modřínovi');
        const cands = pane.locator('.merge-cand');
        await expect(cands).toHaveCount(2);
        // A candidate row is a flex row (radio, name, reason), not a block label.
        await expect(cands.first()).toHaveCSS('display', 'flex');
        await expect(cands.first().locator('input')).toBeChecked();
        await expect(pane.locator('.pair')).toContainText('1950');
        // The other candidate: the pair shows the Teofil of 1953 of Mechová.
        await cands.nth(1).click();
        await expect(cands.nth(1).locator('input')).toBeChecked();
        await expect(pane.locator('.pair')).toContainText('1953');
        await expect(pane.locator('.pair')).not.toContainText('1950');
        await mergeDecButton(wizard, 'same').click();
        const decision = await page.evaluate(() => {
            const s = (window.Strom.MergerUI as unknown as { mergeState: { decisions: Map<string, { type: string; targetId?: string }>; matches: { incomingId: string; existingId: string }[] } }).mergeState;
            return { d: s.decisions.get('i_teofil'), pair: s.matches.find(m => m.incomingId === 'i_teofil')?.existingId };
        });
        expect(decision.pair).toBe('m_teofil2');
        expect(['manual_match', 'confirm']).toContain(decision.d?.type);
        await expectMergeCount(wizard, 'joined', 2);
        await expectMergeCount(wizard, 'pending', 1);
    });

    test('Undo the joins of the selected: the chosen rows of the overview become new people', async ({ page }) => {
        await openApp(page);
        const wizard = await openGuide(page, modrinovi(true), modrinoviFile(true));
        await mergeCompare(wizard);
        await mergeOpenList(wizard);
        const unjoin = wizard.locator('.merge-unjoin');
        await expect(unjoin).toBeDisabled();
        await expectMergeCount(wizard, 'joined', 2);
        await mergeRow(wizard, 'Kvido').locator('.merge-item-check').check();
        await expect(unjoin).toBeEnabled();
        await unjoin.click();
        await expectMergeCount(wizard, 'joined', 1);
        await expect(mergeRow(wizard, 'Kvido')).toHaveAttribute('data-fate', 'added');
        await expect(wizard.locator('.merge-unjoin')).toBeDisabled();
    });
});

for (const vp of [{ width: 390, height: 844, name: 'a phone' }, { width: 844, height: 390, name: 'a phone held sideways' }]) {
    test.describe(`step 2 by touch on ${vp.name}`, () => {
        test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true });

        test('the answers in view, a pair decided and changed, the overview, no sideways scroll', async ({ page }) => {
            await openApp(page);
            const { tree, file } = withVojmir();
            const wizard = await openGuide(page, tree, file, 'Modřínovi z Křemenné a okolí');
            await mergeCompare(wizard);
            await expect(title(wizard)).toHaveText('Pair 1 of 3');
            const inReach = async (list: Locator): Promise<void> => {
                for (const b of await list.all()) {
                    await expect(b).toBeInViewport({ ratio: 1 });
                    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
                }
            };
            const answers = wizard.locator('#merge-answer .merge-dec');
            await expect(answers).toHaveCount(2);
            await inReach(answers);
            await inReach(wizard.locator('.merge-pair-move'));
            // No letters of keys where there are none.
            await expect(wizard.locator('#merge-modal .kbd:visible')).toHaveCount(0);
            expect(await sideways(page)).toEqual({ page: true, wide: [] });
            // Upright what is the same in both stands once, what differs under each other; sideways the two stand side by side.
            await expect(wizard.locator('#merge-pair .pair.is-stack')).toHaveCount(vp.width < 641 ? 1 : 0);

            await mergeDecButton(wizard, 'same').tap();
            await expect(title(wizard)).toHaveText('Pair 2 of 3');
            await wizard.locator('.merge-pair-move[data-move="-1"]').tap();
            await expect(decided(wizard)).toContainText('Decided: Yes, the same person');
            await wizard.locator('.merge-change').tap();
            await inReach(answers);
            await mergeDecButton(wizard, 'new').tap();
            await expect(decided(wizard)).toContainText('Decided: No, a different person');
            await expect(wizard.locator('#merge-next')).toHaveText('Next to decide (2)');

            await wizard.locator('.merge-show-all').tap();
            const row = mergeRow(wizard, 'Kvido');
            await expect(row).toHaveAttribute('data-part', 'auto');
            expect(await sideways(page)).toEqual({ page: true, wide: [] });
            await row.tap();
            await expect(wizard.locator('#merge-pair .pair')).toContainText('Kvido');
            await wizard.locator('#merge-next').tap();
            await expect(title(wizard)).toHaveText('Pair 2 of 3');
            await mergeDecButton(wizard, 'skip').tap();
            await expectMergeCount(wizard, 'skipped', 1);
            await expectMergeCount(wizard, 'pending', 1);
        });
    });
}

/** K10.5: step 2 opens at the first pair still to decide whenever one waits; "Next to decide (N)" goes to it. */
test.describe('step 2 opens where a pair waits; "Next to decide (N)" goes to it (K10.5)', () => {
    test('opened again from step 1, resumed, or from the summary: a waiting pair first; nobody waiting: the overview', async ({ page }) => {
        await openApp(page);
        const { tree, file } = withVojmir();
        const wizard = await openGuide(page, tree, file);
        await mergeCompare(wizard);
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        await mergeOpenList(wizard);
        await expect(wizard.locator('#merge-task .merge-step-title')).toContainText('All 4 people');
        // Back on step 1 and on again: the step opens on the pairs that wait.
        await mergeGoToStep(wizard, 1);
        await wizard.locator('#merge-next').click();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
        await expect(title(wizard)).toHaveText('Pair 1 of 3');

        // Saved for later on the overview, resumed: the pair again.
        await mergeOpenList(wizard);
        await wizard.locator('#merge-save-later').click();
        await expect(wizard).toBeHidden();
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        await page.locator('#tree-manager-modal .pending-merge-resume').first().click();
        await expect(wizard).toBeVisible();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
        await expect(title(wizard)).toHaveText('Pair 1 of 3');

        for (const d of ['same', 'skip', 'skip'] as const) {
            const n = (await mergeCounts(wizard)).pending;
            await mergeDecButton(wizard, d).click();
            await expectMergeCount(wizard, 'pending', n - 1);
        }
        await wizard.locator('#merge-next').click();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '5');
        await mergeGoToStep(wizard, 2);
        await expect(wizard.locator('#merge-match-list')).toBeVisible();
        // The parts of the overview: nobody waits, three decided, one joined by itself.
        await expect(wizard.locator('.merge-item[data-part="waiting"]')).toHaveCount(0);
        await expect(wizard.locator('.merge-item[data-part="decided"]')).toHaveCount(3);
        await expect(wizard.locator('.merge-item[data-part="auto"]')).toHaveCount(1);
    });

    test('"Next to decide (N)" from the overview, from a decided pair and from step 1', async ({ page }) => {
        await openApp(page);
        const { tree, file } = withVojmir();
        const wizard = await openGuide(page, tree, file);
        await mergeCompare(wizard);
        const next = wizard.locator('#merge-next');
        await expect(next).toBeHidden();
        await mergePair(wizard, /Kvido/, 'same');
        await expect(next).toHaveText('Next to decide (3)');
        await next.click();
        await expect(title(wizard)).toHaveText('Pair 1 of 3');
        await expect(title(wizard)).toBeFocused();
        await mergeDecButton(wizard, 'skip').click();
        await expect(title(wizard)).toHaveText('Pair 2 of 3');
        await mergeOpenList(wizard);
        await expect(next).toHaveText('Next to decide (2)');
        await next.click();
        await expect(title(wizard)).toHaveText('Pair 2 of 3');
        await expect(title(wizard)).toBeFocused();
        await wizard.locator('#merge-back').click();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '1');
        await next.click();
        await expect(mergeCurrentStep(wizard)).toHaveAttribute('data-step', '2');
        await expect(wizard.locator('#merge-answer')).toBeVisible();
    });
});
