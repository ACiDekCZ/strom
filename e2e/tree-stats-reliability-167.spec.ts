/**
 * The Statistics' topic "How the facts are backed" (spec 167 §6): the group Tree last with the number
 * of facts, the Fact choice with each kind's facts, the summary, a level's pill with the key's words,
 * the total and the note, a level's people in the Table and the CSV. In German at 1440, 1024, 390 and
 * a phone held sideways (844×390), light and dark, with a long tree name: nothing overflows or overlaps,
 * the choice wraps sideways and a phone shows the pill alone (§7). The fictional Jilmovi family
 * (Josef Kedlubna of Bělokamen čp. 16) in a tree without the origin that has sources: a cited fact is
 * "cited", the others "none".
 */

import { test, expect, Page, Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openApp } from './helpers.js';

/** Screenshots of the look check go to the package's folder (never test-results/, wiped at a run's start). */
const SHOTS = join(homedir(), 'Projects/strom-dirigent/prace/1205-app-167-u2/snimky');

async function seedJilmovi(page: Page, name: string, focus = 'josef'): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        josef: P('josef', 'Josef', 'Kedlubna', 'male', {
            birthDate: '1878-03-14', birthPlace: 'Bělokamen čp. 16', deathDate: '1941-02-02', deathPlace: 'Bělokamen',
            partnerships: ['u1'], childIds: ['vaclav'], birthSourceIds: ['s1'],
        }),
        bozena: P('bozena', 'Božena', 'Kedlubnová-Bramborníková', 'female', {
            birthDate: '1881-07-30', birthPlace: 'Lipnovice', deathDate: '1950-01-12', deathPlace: 'Bělokamen čp. 16',
            partnerships: ['u1'], childIds: ['vaclav'], birthSourceIds: ['s1'],
        }),
        vaclav: P('vaclav', 'Václav', 'Kedlubna', 'male', { birthDate: '1904', deathDate: '1980', parentIds: ['josef', 'bozena'] }),
    };
    const partnerships = {
        u1: { id: 'u1', person1Id: 'josef', person2Id: 'bozena', childIds: ['vaclav'], status: 'married', startDate: '1903-02-08', startPlace: 'Lipnovice', sourceIds: ['s2'] },
    };
    const sources = {
        s1: { id: 's1', title: 'Matrika narozených Bělokamen 1870–1890' },
        s2: { id: 's2', title: 'Matrika oddaných Lipnovice 1890–1910' },
    };
    // A list of a long name for the scope's picker.
    const personLists = [{ id: 'l1', name: 'Kedlubnovi a Bramborníkovi z Bělokamene čp. 16', dynamic: false, personIds: ['josef', 'bozena'], sort: 'manual', updated: '2026-11-01T10:00:00Z' }];
    await page.evaluate(async ({ persons, partnerships, sources, personLists, name, focus }) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree({ persons, partnerships, sources, personLists } as never, name);
        S.UI.updateTreeSwitcher?.();
        S.TreeRenderer.setFocus(focus as never);
        await S.TreeRenderer.renderAsync();
    }, { persons, partnerships, sources, personLists, name, focus });
}

async function openReliability(page: Page): Promise<Locator> {
    await page.evaluate(() => window.Strom.UI.showTreeStats(window.Strom.TreeManager.getActiveTreeId()!, { topic: 'reliability' }));
    const win = page.locator('#tree-stats-modal .modal.stv');
    await expect(win.locator('.stv-table')).toBeVisible();
    await expect(win.locator('.stv-topic[data-topic="reliability"]')).toHaveAttribute('aria-current', 'true');
    return win;
}

/** The level column of the shown rows (the pill's word or the row's text) and their numbers, top to bottom. */
async function levels(win: Locator): Promise<string[]> {
    return win.locator('.stv-vbody .stv-row').evaluateAll(rows => rows.map(r => {
        const pill = r.querySelector('.stv-rel-mark .fact-status');
        const key = pill ? [...pill.classList].find(c => c.startsWith('fact-status-') && c !== 'fact-status-out')?.slice(12) : 'text';
        return `${key}:${r.querySelector('.stv-rel-txt')?.textContent ?? r.querySelector('.stv-val')?.textContent ?? ''}=${r.querySelector('.stv-n')?.textContent ?? ''}`;
    }));
}

test.describe('Statistics: how the facts are backed (spec 167 §6)', () => {
    test('the topic, the Fact choice, the summary, the levels, the total; a level\'s people in the Table; the CSV', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await seedJilmovi(page, 'Jilmovi');
        await page.evaluate(() => window.Strom.UI.showActiveTreeStats());
        const win = page.locator('#tree-stats-modal .modal.stv');
        await expect(win.locator('.stv-table')).toBeVisible();
        // The group Tree last, its topic with the number of facts: 3 names, 3 births, 3 deaths, 1 marriage.
        await expect(win.locator('.stv-group').last()).toHaveText('Tree');
        const topicBtn = win.locator('.stv-topic[data-topic="reliability"]');
        await expect(topicBtn).toContainText('How the facts are backed');
        await expect(topicBtn.locator('.stv-topic-n')).toHaveText('10');
        await topicBtn.click();
        await expect(topicBtn).toHaveAttribute('aria-current', 'true');

        // The Fact choice with each kind's facts, no search and no sort box.
        const kinds = win.locator('.stv-opts .sel-opt[data-fact]');
        await expect(kinds).toHaveCount(5);
        await expect(kinds.nth(0)).toHaveAttribute('aria-pressed', 'true');
        expect(await kinds.evaluateAll(b => b.map(x => `${x.getAttribute('data-fact')}=${x.querySelector('.stv-seg-n')?.textContent}`)))
            .toEqual(['all=10', 'name=3', 'birth=3', 'death=3', 'marriage=1']);
        await expect(win.locator('.stv-tools')).toBeHidden();
        // The summary: the numbers in bold, the share not.
        await expect(win.locator('.stv-rel-sum')).toHaveText('Of 10 facts, 3 have a source (30 %); a person confirmed 0.');
        expect(await win.locator('.stv-rel-sum .num').allTextContents()).toEqual(['10', '3', '0']);

        // The levels: the pill and the key's words, most first.
        await expect.poll(() => levels(win)).toEqual(['none:no source=7', 'cited:backed by sources=3']);
        await expect(win.locator('.stv-hrow')).toContainText('Who stands behind the fact');
        await expect(win.locator('.stv-total')).toContainText('10');
        await expect(win.locator('.stv-total')).not.toContainText('conflict');
        await expect(win.locator('.stv-foot-what')).toContainText('How the facts are backed – all facts');

        // Births only.
        await kinds.nth(2).click();
        await expect(kinds.nth(2)).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => levels(win)).toEqual(['cited:backed by sources=2', 'none:no source=1']);

        // The CSV: the level's words, the count, the share; the total of facts.
        const [download] = await Promise.all([page.waitForEvent('download'), win.locator('.stv-btn[data-stv="export"]').click()]);
        const csv = readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, '');
        const lines = csv.trim().split(/\r?\n/);
        expect(lines).toContain('Level;Count;Share %');
        expect(lines).toContain('Backed by sources;2;66.7');
        expect(lines).toContain('No source;1;33.3');
        expect(lines.at(-1)).toMatch(/;3;$/);

        // A level's people in the Table: Josef and Božena (born with a source).
        await win.locator('.stv-vbody .stv-row').first().click();
        await expect(page.locator('#tree-stats-modal')).toHaveCount(0);
        await expect(page.locator('#table-container .tv-chip--stats .tv-chip-text')).toHaveText(/^Statistics: facts – backed by sources/);
        await expect(page.locator('#table-container .tv-status-count')).toHaveText(/^2 of \d+ people$/);
        const keys = await page.locator('#table-container .tv-body .tv-row[data-key^="p:"]').evaluateAll(rows => rows.map(r => (r as HTMLElement).dataset.key).sort());
        expect(keys).toEqual(['p:bozena', 'p:josef']);
    });
});

/** Visible boxes of the window that hold more than their width, and siblings that overlap. */
async function layoutProblems(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const out: string[] = [];
        const shown = (el: Element): boolean => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
        };
        const name = (el: Element): string => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`;
        if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways: ${document.documentElement.scrollWidth}`);
        for (const sel of ['.modal.stv', '.stv-main', '.stv-opts', '.stv-opt', '.stv-seg', '.stv-rel-sum', '.stv-table', '.stv-hrow', '.stv-vbody .stv-row',
            '.stv-val', '.stv-rel-mark', '.stv-hrow > span', '.stv-total', '.stv-note', '.stv-foot', '.stv-seg > .sel-opt', '.stv-topic']) {
            for (const el of document.querySelectorAll<HTMLElement>(`#tree-stats-modal ${sel}`)) {
                if (!shown(el) || getComputedStyle(el).textOverflow === 'ellipsis') continue;
                if (el.scrollWidth > el.clientWidth + 1) out.push(`${name(el)} overflows: ${el.scrollWidth} > ${el.clientWidth}`);
            }
        }
        for (const sel of ['.stv-main', '.stv-opts', '.stv-opt', '.stv-seg', '.stv-hrow', '.stv-vbody .stv-row', '.stv-val', '.stv-foot']) {
            for (const box of document.querySelectorAll<HTMLElement>(`#tree-stats-modal ${sel}`)) {
                if (!shown(box)) continue;
                const kids = [...box.children].filter(shown);
                const outer = box.getBoundingClientRect();
                for (let i = 0; i < kids.length; i++) {
                    const a = kids[i].getBoundingClientRect();
                    if (a.left < outer.left - 1 || a.right > outer.right + 1) out.push(`${name(kids[i])} sticks out of ${name(box)}`);
                    for (let j = i + 1; j < kids.length; j++) {
                        const b = kids[j].getBoundingClientRect();
                        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
                            out.push(`${name(kids[i])} overlaps ${name(kids[j])} in ${name(box)}`);
                        }
                    }
                }
            }
        }
        return out;
    });
}

test.describe('Statistics: how the facts are backed, the look (spec 167 §7)', () => {
    const SIZES: Array<[number, number]> = [[1440, 900], [1024, 768], [390, 844], [844, 390]];
    for (const theme of ['light', 'dark'] as const) {
        for (const [w, h] of SIZES) {
            test(`German, ${w}×${h}, ${theme}: nothing overflows or overlaps`, async ({ page }) => {
                await page.setViewportSize({ width: w, height: h });
                await openApp(page);
                await seedJilmovi(page, 'Kedlubnovi a Bramborníkovi z Bělokamene', 'bozena');
                await page.evaluate(t => {
                    window.Strom.UI.setLanguage('de' as never);
                    window.Strom.SettingsManager.setTheme(t);
                }, theme);
                await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
                const win = await openReliability(page);
                await expect(win.locator('.stv-rel-sum')).toBeVisible();
                await expect(win.locator('.stv-vbody .stv-row')).toHaveCount(2);
                const phone = w <= 640;
                // A phone shows the pill alone and the choice without its numbers.
                await expect(win.locator('.stv-rel-txt').first()).toBeVisible({ visible: !phone });
                await expect(win.locator('.stv-rel-opt .stv-seg-n').first()).toBeVisible({ visible: !phone });
                expect(await layoutProblems(page)).toEqual([]);
                const sideways = w > h && h <= 500;
                if (sideways) {
                    // Held sideways the choice wraps inside the window.
                    const seg = await win.locator('.stv-rel-opt .stv-seg').evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }));
                    expect(seg.sw).toBeLessThanOrEqual(seg.cw + 1);
                }
                await page.screenshot({ path: join(SHOTS, `stats-de-${w}x${h}-${theme}.png`) });
                // Deaths: the last kind of a long label.
                await win.locator('.stv-opts .sel-opt[data-fact="death"]').click();
                await expect(win.locator('.stv-opts .sel-opt[data-fact="death"]')).toHaveAttribute('aria-pressed', 'true');
                expect(await layoutProblems(page)).toEqual([]);
                // The scope's picker with a list of a long name.
                if (!phone && !sideways) {
                    await win.locator('.stv-scope-btn').click();
                    await expect(page.locator('.stv-scope-pick .sp-rodpick-pop')).toBeVisible();
                    await page.screenshot({ path: join(SHOTS, `stats-de-${w}x${h}-${theme}-rozsah.png`) });
                    await page.keyboard.press('Escape');
                } else {
                    await win.locator('.stv-pbtn[data-stv="scope-sheet"]').click();
                    await expect(page.locator('.stv-sheet')).toBeVisible();
                    await page.screenshot({ path: join(SHOTS, `stats-de-${w}x${h}-${theme}-rozsah.png`) });
                    await page.locator('.stv-sheet-x').click();
                    await win.locator('.stv-pbtn[data-stv="topic-sheet"]').click();
                    await expect(page.locator('.stv-sheet .stv-sheet-row[data-topic="reliability"]')).toBeVisible();
                    await page.screenshot({ path: join(SHOTS, `stats-de-${w}x${h}-${theme}-tema.png`) });
                }
            });
        }
    }
});
