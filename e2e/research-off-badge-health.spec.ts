import { test, expect, type Page, type Locator, type Route } from '@playwright/test';
import {
    fakeBridge, fakeDuplicates, fakeQuality, links, openResearch, poll, BRIDGE, HEAD, UUID, type FakeBridge,
} from './research-bridge.js';

/**
 * The mark "Research off · Switch on" in the tree check (spec 172 §7, M6): the choice names the research's own
 * checks greyed, without the sentence that they are missing; the report says it by its title and in Possible
 * duplicates under the group's head. Switched on from the mark, the open choice shows the research's rows, the
 * open report takes in only the research's part (its rows, its verdicts on the pairs) without being opened or run
 * again. A fake bridge with invented data: the Lhoták family, Josef and Karel each recorded twice.
 */

const LIVE = ['live.idle', 'live.stop', 'live.start'];
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const FEATURES = ['health', 'duplicates.judge', 'quality.dismiss', 'quality.read', ...LIVE];
const WHY = 'The research’s own checks complete once the research runs.';
const VERDICTS_WHY = 'The research adds its assessment of the pairs once it runs.';

const BUILTIN = {
    builtin: {
        at: '2026-11-28T09:40:00Z', head: 'h1',
        check: { ok: true, errors: 0, warnings: 0, unproven: 0 },
        growth: { persons: 8, facts: 12, sources: 3 },
        lines: [{ id: 'G0001', name: 'Předci: Jan Lhoták', state: 'active', tasks: 2, waiting: 1, stuck: true }],
        queue: { open: 1, parked: 0, empty: false },
        sentOld: [], decide: { conflicts: 0 }, fixes: [], verify: { waiting: 3 },
        tasksAudit: 0,
        steps: [{ kind: 'line-stuck', subject: 'Předci: Jan Lhoták', action: 'work?research=G0001' }],
    },
};

/** Jan and Marie Lhoták with their sons Josef and Karel, each recorded twice (two possible duplicates). */
function lhotakGed(): string {
    const indi = (ref: string, name: string, sex: 'M' | 'F', birth: string, extra: string[]): string[] => [
        `0 @${ref}@ INDI`, `1 NAME ${name}`, `1 SEX ${sex}`, '1 BIRT', `2 DATE ${birth}`, ...extra, `1 REFN ${ref}`, '2 TYPE strom-research',
    ];
    const sons: Array<[string, string, string]> = [['P0003', 'Josef', '1856'], ['P0004', 'Josef', '1856'], ['P0005', 'Karel', '1858'], ['P0006', 'Karel', '1858']];
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 27 SEP 2026',
        `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${HEAD}`, `1 _STROM_LINKS ${LINKS.join(' ')}`, '1 CHAR UTF-8', '1 NOTE Lhotákovi',
        ...indi('P0001', 'Jan /Lhoták/', 'M', '1820', ['1 FAMS @F0001@']),
        ...indi('P0002', 'Marie /Lhotáková/', 'F', '1825', ['1 FAMS @F0001@']),
        ...sons.flatMap(([ref, first, year]) => indi(ref, `${first} /Lhoták/`, 'M', year, ['1 FAMC @F0001@'])),
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', ...sons.map(([ref]) => `1 CHIL @${ref}@`),
        '0 TRLR',
    ].join('\n');
}

/** A research tree whose research ran once (its features known), then is off; `GET /health/builtin` counted. */
async function setup(page: Page): Promise<{ b: FakeBridge; asked: string[] }> {
    const b = await fakeBridge(page, {
        features: FEATURES, links: LINKS, live: { idleMinutes: 0, writes: [] }, quality: fakeQuality(),
        duplicates: fakeDuplicates({ verdicts: { 'P0003|P0004': { verdict: 'same', reason: 'same-parents', years: [1856, 1856] } } }),
    });
    const asked: string[] = [];
    await page.route(`${BRIDGE}/health/builtin*`, (route: Route) => {
        asked.push(new URL(route.request().url()).searchParams.get('scope') ?? '');
        return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(BUILTIN) });
    });
    await openResearch(page, { ged: lhotakGed() });
    await poll(page);
    b.down = true;
    await poll(page);
    return { b, asked };
}

const dlg = (page: Page): Locator => page.locator('#tree-health-dlg');
const report = (page: Page): Locator => page.locator('#tree-health-modal');
const section = (page: Page, id: string): Locator => report(page).locator(`[data-kst-sec="${id}"]`);
const dupGroup = (page: Page): Locator => report(page).locator('.vq-group[data-type="possibleDuplicate"]');

test.describe('Research off: the tree check', () => {
    test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
    });

    test('the choice: the mark in the header, the research\'s checks greyed without a sentence; switched on, they come in place', async ({ page }) => {
        const { b } = await setup(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(dlg(page)).toBeVisible();
        const badge = dlg(page).locator('.modal-header > .research-live--badge');
        const mark = badge.getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', WHY);
        await expect(badge.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // The research's ten rows named, greyed; no sentence that they are missing (the mark says it).
        const builtins = dlg(page).locator('[data-kdlg-sec="builtins"]');
        await expect(builtins.locator('.kst-builtins > span.is-off')).toHaveCount(10);
        await expect(builtins.locator('.kst-builtins > span.is-off').first()).toHaveText('Certainty of research facts');
        await expect(builtins.locator('.kst-faint')).toHaveCount(0);
        await expect(dlg(page)).not.toContainText('are missing');
        // What waits for the research stays said: the AI checks.
        await expect(dlg(page).locator('[data-kdlg-sec="ai"]')).toContainText('AI checks need the research running.');

        await mark.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        b.down = false;
        await poll(page);
        // Switched on: the mark's place stays, the rows are the research's own, the dialog was not opened again.
        await expect(badge).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(builtins.locator('.kst-builtins > span.is-off')).toHaveCount(0);
        await expect(builtins.locator('.kst-builtins')).toContainText('Certainty of research facts');
        await expect(dlg(page).locator('[data-kdlg-sec="ai"]')).not.toContainText('AI checks need the research running.');
        await expect(dlg(page)).toBeVisible();
    });

    test('the report: the mark by the title and under Possible duplicates; switched on, only the research\'s part comes in place', async ({ page }) => {
        const { b, asked } = await setup(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthReport({ section: 'errors' }));
        await expect(report(page)).toBeVisible();
        await report(page).evaluate(el => { el.dataset.testOpened = '1'; });
        const badge = report(page).locator('.stv-titlebar > .research-live--badge');
        await expect(badge.getByRole('button')).toHaveText('Research off·Switch on');
        await expect(badge.getByRole('button')).toHaveAttribute('title', WHY);
        // Built-in checks: no research rows, no sentence why.
        await expect(section(page, 'builtins').locator('[data-src^="r-"]')).toHaveCount(0);
        await expect(section(page, 'builtins').locator('.kst-src-why')).toHaveCount(0);
        // No research step in a report made while the research is off: nothing greyed, no sentence.
        await expect(report(page).locator('.tov-disabled-hint')).toHaveCount(0);
        // Possible duplicates: the mark under the group's head (not inside its button), no sentence of its own.
        const group = dupGroup(page);
        await expect(group.locator('.vq-group-badge .research-live--badge button.rs-mark')).toHaveAttribute('title', VERDICTS_WHY);
        await expect(group.locator('.vq-group-head .research-live--badge')).toHaveCount(0);
        await expect(group.locator('.vq-group-note')).toHaveCount(0);
        // On touch the mark's 32 px target keeps clear of the group's head (spec 172, question 13).
        const touchPad = await page.evaluate(() => {
            for (const sheet of Array.from(document.styleSheets)) {
                for (const rule of Array.from(sheet.cssRules)) {
                    if (!(rule instanceof CSSMediaRule) || rule.conditionText !== '(pointer: coarse)') continue;
                    const hit = Array.from(rule.cssRules).find(r => r instanceof CSSStyleRule && r.selectorText === '.vq-group-badge');
                    if (hit) return (hit as CSSStyleRule).style.paddingTop;
                }
            }
            return null;
        });
        expect(touchPad).toBe('4px');
        expect(asked).toEqual([]);
        expect(b.duplicates!.asks).toEqual([]);

        await badge.getByRole('button').click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        b.down = false;
        await poll(page);
        // Switched on: the research's rows and its step in place, the pairs assessed; the report the same window.
        await expect(badge).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(section(page, 'builtins').locator('[data-src="r-confirm"] .kst-src-v')).toHaveText('3 facts to confirm');
        await expect(section(page, 'steps').locator('.kst-step[data-step="line-stuck"]')).toBeVisible();
        await expect(group.locator('.vq-group-note')).toHaveText('Assessed by the research');
        await expect(group.locator('.vq-group-badge')).toHaveCount(0);
        expect(asked).toEqual(['tree']);
        expect(b.duplicates!.asks.length).toBe(1);
        await expect(report(page)).toHaveAttribute('data-test-opened', '1');
    });

    test('AI findings with the research off: no AI check said in words, an AI check that could not be asked said with Check with AI… (1215)', async ({ page }) => {
        await setup(page);
        const findings = section(page, 'findings');
        // A report without an AI check (A5.1.7): the sentence, not "Nothing.".
        await page.evaluate(() => window.Strom.UI.openTreeHealthReport({}));
        await expect(report(page)).toBeVisible();
        await expect(findings.locator('.tov-muted')).toHaveText('No AI check ran for this report.');
        // An AI check asked in the choice while the research went off: the report says it did not start.
        await page.evaluate(() => window.Strom.UI.openTreeHealthReport({ ai: { types: ['G'], changed: false } }));
        await expect(findings.locator('.tov-muted')).toHaveText('The AI check did not start: the research is not running. Check with AI…');
        await findings.locator('[data-kai="check"]').click();
        await expect(dlg(page)).toBeVisible();
    });

    test('a kept report with a research step, the research off since: the greyed button says why next to it (spec 184 §6)', async ({ page }) => {
        const { b } = await setup(page);
        b.down = false;
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthReport());
        const step = section(page, 'steps').locator('.kst-step[data-step="line-stuck"]');
        await expect(step.locator('[data-kst="step"]')).toBeEnabled({ timeout: 15_000 });
        const rep = await page.evaluate(() => (window.Strom.DataManager.getData().healthReports ?? [])[0].id);
        await page.keyboard.press('Escape');
        b.down = true;
        await poll(page);
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ reportId: id }), rep);
        await expect(step.locator('[data-kst="step"]')).toBeDisabled();
        // Never only a title (spec 172 had it so): the reason is visible beside the button.
        await expect(step.locator('.tov-disabled-wrap .tov-disabled-hint')).toBeVisible();
        await expect(step.locator('.tov-disabled-hint')).toHaveText('The research is not running now.');
    });

    test('phone (390 px): the report\'s mark on its own line under the title, nothing overflows', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await setup(page);
        await page.evaluate(() => window.Strom.UI.openTreeHealthReport());
        const badge = report(page).locator('.stv-titlebar > .research-live--badge');
        await expect(badge.getByRole('button')).toBeVisible();
        // The report's step on a phone (spec 184 §11): its scope is the title.
        const title = await report(page).locator('.kst-title-scope').boundingBox();
        const mark = await badge.boundingBox();
        expect(mark!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
        const overflow = await report(page).locator('.stv-head').evaluate(el => el.scrollWidth - el.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
});
