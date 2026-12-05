import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openApp, seedTree, type SeedPerson } from './helpers.js';

/**
 * The Timeline's name column (DEV osa-jmena §1–§7): as wide as the names
 * need within the window's bounds, a long name readable on a phone (the
 * surname whole, on two lines at its hyphen), whole on a wide screen; a
 * finger held on a name shows the card with the whole name. Fictional data.
 */

const PEOPLE: Record<string, SeedPerson> = {
    max: { firstName: 'Maximiliána', lastName: 'Novotná-Habsburská', gender: 'female', birthDate: '1705', deathDate: '1760', parents: ['vojtech', 'ludmila'], partners: ['kristof'] },
    vojtech: { firstName: 'Vojtěch', lastName: 'Bramborník', gender: 'male', birthDate: '1670', deathDate: '1731' },
    ludmila: { firstName: 'Ludmila', lastName: 'Hrachovcová', gender: 'female', birthDate: '1678', deathDate: '1744', partners: ['vojtech'] },
    bedriska: { firstName: 'Bedřiška', lastName: 'Kedlubnová-Bramborníková', gender: 'female', birthDate: '1703', deathDate: '1771', parents: ['vojtech', 'ludmila'] },
    leopold: { firstName: 'Leopold', lastName: 'Bramborník', gender: 'male', deathDate: '1709', parents: ['vojtech', 'ludmila'] },
    kristof: { firstName: 'Kryštof', lastName: 'Ječný', gender: 'male', birthDate: '1699', deathDate: '1752' },
    jan: { firstName: 'Jan', lastName: 'Ječný', gender: 'male', birthDate: '1728', deathDate: '1790', parents: ['max', 'kristof'] },
    johana: { firstName: 'Johana', lastName: 'Ječná', gender: 'female', birthDate: '1731', deathDate: '1799', parents: ['max', 'kristof'] },
    ferda: { firstName: 'Ferdinand Maxmilián', lastName: 'Ječný', gender: 'male', birthDate: '1735', deathDate: '1801', parents: ['max', 'kristof'] },
    ota: { firstName: 'Ota', lastName: 'Ječný', gender: 'male', birthDate: '1760', deathDate: '1820', parents: ['jan'] },
    eliska: { firstName: 'Eliška', lastName: 'Ječná', gender: 'female', birthDate: '1950', parents: ['ota'] },
};
const SURNAME = Object.fromEntries(Object.entries(PEOPLE).map(([id, p]) => [id, p.lastName]));

const bars = (page: Page) => page.locator('#timeline-container .timeline-bar:not(.is-pinned)');
const row = (page: Page, id: string) => page.locator(`#timeline-container .timeline-bar:not(.is-pinned)[data-person-id="${id}"]`);

async function treeAxis(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, PEOPLE, 'Ječný', 'max');
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-toolbar')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
    await expect(bars(page).first()).toBeVisible();
    // The column is planned again once the web fonts are in: read it after that draw.
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => r(null))); });
}

interface Label { id: string; text: string; lines: number; sub: string | null; cut: boolean; out: boolean; subCut: boolean }

/** Each row's label as drawn: its text, lines, the small line, whether anything is cut or past the column. */
async function labels(page: Page): Promise<{ labelW: number; rows: Label[] }> {
    return page.evaluate(() => {
        const svg = document.querySelector<SVGSVGElement>('#timeline-container svg.timeline-svg')!;
        const labelW = Number(svg.dataset.labelW);
        const left = svg.getBoundingClientRect().left;
        const rows = [...svg.querySelectorAll<SVGGElement>('.timeline-bar:not(.is-pinned)')].map(b => {
            const nm = b.querySelector<HTMLElement>('.tl-name .tl-nm')!;
            const sub = b.querySelector<HTMLElement>('.tl-with-sub');
            const yr = b.querySelector<HTMLElement>('.tl-yr');
            const parts = [nm, sub, yr].filter((e): e is HTMLElement => !!e);
            return {
                id: b.dataset.personId ?? '',
                text: nm.textContent ?? '',
                lines: nm.querySelectorAll('br').length + 1,
                sub: sub?.textContent ?? yr?.textContent ?? null,
                cut: nm.scrollWidth > nm.clientWidth + 0.5,
                subCut: !!sub && sub.textContent !== '' && /^\d|†/.test(sub.textContent ?? '') && sub.scrollWidth > sub.clientWidth + 0.5,
                out: parts.some(e => e.getBoundingClientRect().right > left + labelW + 0.5),
            };
        });
        return { labelW, rows };
    });
}

/**
 * No name cut or past the column, the years under a name with no note whole; every surname whole
 * (no ellipsis) where its pieces fit the column (`surnameFits`; all of them when not given).
 */
function readable(l: { rows: Label[] }, surnameFits?: Set<string>): void {
    for (const r of l.rows) {
        expect.soft(r.cut, `${r.id} cut: ${r.text}`).toBe(false);
        expect.soft(r.out, `${r.id} past the column`).toBe(false);
        expect.soft(r.subCut, `${r.id} years cut`).toBe(false);
        if (surnameFits && !surnameFits.has(r.id)) continue;
        expect.soft(r.text, r.id).toContain(SURNAME[r.id]);
        expect.soft(r.text).not.toContain('…');
    }
}

/**
 * What fits the column in this platform's font (the canvas, as the app measures): each person's whole
 * name on one line, and each piece of the surname broken at its hyphen. The column's bounds, padding
 * and sign slot as in timeline-names.ts. A Linux font draws a semibold name some pixels wider than a
 * Mac's: a name at the edge is whole on one and shortened on the other, by the same rule.
 */
async function fitting(page: Page, narrow: boolean, width: number): Promise<{ whole: Set<string>; surname: Set<string> }> {
    const people = Object.entries(PEOPLE).map(([id, p]) => ({ id, whole: `${p.firstName} ${p.lastName}`, pieces: p.lastName.replace(/-/g, '-\n').split('\n') }));
    const r = await page.evaluate(({ people, narrow, width }) => {
        const family = getComputedStyle(document.getElementById('timeline-container')!).fontFamily;
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.font = `600 12px ${family}`;
        const w = (t: string): number => Math.ceil(ctx.measureText(t).width) + 1;
        const max = narrow ? Math.max(96, Math.floor(width / 3)) : Math.min(300, Math.max(220, Math.floor(width / 4)));
        const avail = max - 10 - 24 - (narrow ? 6 : 0);
        return {
            whole: people.filter(p => w(p.whole) <= avail).map(p => p.id),
            surname: people.filter(p => p.pieces.every(x => w(x) <= avail)).map(p => p.id),
        };
    }, { people, narrow, width });
    return { whole: new Set(r.whole), surname: new Set(r.surname) };
}

const SIZES = [
    { tag: '390', viewport: { width: 390, height: 844 }, touch: true },
    { tag: '844x390', viewport: { width: 844, height: 390 }, touch: true },
    { tag: '1024', viewport: { width: 1024, height: 768 }, touch: false },
    { tag: '1440', viewport: { width: 1440, height: 900 }, touch: false },
];

for (const s of SIZES) {
    test.describe(`Timeline names ${s.tag}`, () => {
        test.use({ viewport: s.viewport, hasTouch: s.touch, isMobile: s.touch });
        test(`every name readable, its surname whole (light, dark, de) ${s.tag}`, async ({ page }) => {
            await treeAxis(page);
            const wide = s.viewport.width >= 1024;
            for (const mode of ['light', 'dark', 'de'] as const) {
                if (mode === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
                if (mode === 'de') await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
                await expect(bars(page).first()).toBeVisible();
                const l = await labels(page);
                const fit = await fitting(page, s.touch, s.viewport.width);
                // The edge person's surname fits on a Mac; elsewhere at least the others must.
                expect(fit.surname.size).toBeGreaterThanOrEqual(Object.keys(PEOPLE).length - 1);
                readable(l, fit.surname);
                if (s.tag === '390') expect(l.labelW).toBeLessThanOrEqual(130);
                // A wide screen: every name whole that fits whole, nothing shortened.
                if (wide) {
                    const names = await page.evaluate(() => Object.fromEntries((window.Strom.TreeRenderer.getTimelineModel()?.rows ?? []).map(r => [r.personId, r.name])));
                    for (const r of l.rows) {
                        if (fit.whole.has(r.id)) expect.soft(r.text, r.id).toBe(names[r.id]);
                        else expect.soft(r.text, r.id).toContain(SURNAME[r.id]);
                    }
                }
            }
            // The phone's long name on two lines at its hyphen, the years under it.
            if (s.tag === '390') {
                await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'light'); window.Strom.UI.setLanguage('en' as never); });
                const max = (await labels(page)).rows.find(r => r.id === 'max')!;
                expect(max.text).toContain('Novotná-Habsburská');
                expect(max.sub).toBe('1705–1760');
                expect((await labels(page)).rows.find(r => r.id === 'eliska')!.sub).toBe('1950–');
            }
        });
    });
}

test.describe('Timeline names: a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a finger held on a name shows the card with the whole name, no detail; a tap opens the detail', async ({ page }) => {
        await treeAxis(page);
        const name = row(page, 'bedriska').locator('.tl-name');
        const b = (await name.boundingBox())!;
        const x = b.x + 20, y = b.y + b.height / 2;
        const touch = { pointerType: 'touch', pointerId: 7, isPrimary: true, bubbles: true, clientX: x, clientY: y };
        await name.dispatchEvent('pointerdown', touch);
        await page.waitForTimeout(650);
        const card = page.locator('.tl-hover');
        await expect(card).toBeVisible();
        await expect(card.locator('.tl-hover-t')).toHaveText('Bedřiška Kedlubnová-Bramborníková');
        // Over the row: the finger under it.
        expect((await card.boundingBox())!.y + (await card.boundingBox())!.height).toBeLessThanOrEqual(b.y + 1);
        await name.dispatchEvent('pointerup', touch);
        await name.dispatchEvent('click', { bubbles: true, clientX: x, clientY: y });
        await expect(card).toHaveCount(0);
        await page.waitForTimeout(300);
        await expect(page.locator('.tld-sheet-overlay')).toHaveCount(0);
        // A short tap: the detail.
        await name.tap();
        await expect(page.locator('.tld-sheet-overlay')).toHaveCount(1);
    });

    test('the open row breaks its name only at spaces and hyphens; no birth year: † under the name', async ({ page }) => {
        await treeAxis(page);
        await page.evaluate(() => window.Strom.UI.showFamilyOnAxis('max' as never, 2));
        await expect(row(page, 'leopold')).toBeVisible();
        await expect(row(page, 'leopold').locator('.tl-with-sub')).toHaveText('† 1709');
        await row(page, 'bedriska').locator('.tl-name').tap();
        const open = page.locator('#timeline-container .timeline-bar.is-open .tl-open-name .tl-nm');
        await expect(open).toBeVisible();
        const words = await open.evaluate((el) => {
            const text = el.firstChild as Text;
            const out: { word: string; rects: number; cut: boolean }[] = [];
            const re = /[^\s-]+-?/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(text.data))) {
                const r = document.createRange();
                r.setStart(text, m.index);
                r.setEnd(text, m.index + m[0].length);
                out.push({ word: m[0], rects: [...r.getClientRects()].filter(x => x.width > 0).length, cut: false });
            }
            return { out, overflow: el.scrollWidth > el.clientWidth + 0.5 };
        });
        expect(words.overflow).toBe(false);
        for (const w of words.out) expect(w.rects, w.word).toBe(1);
        // The row is as tall as its name and meta.
        const fit = await page.evaluate(() => {
            const g = document.querySelector('#timeline-container .timeline-bar.is-open')!;
            const nm = g.querySelector('.tl-open-name')!.getBoundingClientRect();
            const band = g.querySelector('.tl-open-band')!.getBoundingClientRect();
            return nm.bottom <= band.bottom + 1;
        });
        expect(fit).toBe(true);
    });
});

test.describe('Timeline names: a wide screen', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('a title goes first; the hover card says the whole name', async ({ page }) => {
        await treeAxis(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            dm.updatePerson('max' as never, { titleBefore: 'Ing. arch.', firstName: 'Maximiliána Leopoldina' });
            window.Strom.TreeRenderer.render();
        });
        await expect(row(page, 'max').locator('.tl-nm')).not.toContainText('Ing.');
        await expect(row(page, 'max').locator('.tl-nm')).toContainText('Novotná-Habsburská');
        await row(page, 'max').locator('.tl-nm').hover();
        await expect(page.locator('.tl-hover .tl-hover-t')).toHaveText('Ing. arch. Maximiliána Leopoldina Novotná-Habsburská');
    });
});

test.describe('Timeline names: 1440', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the detail open keeps the column; the poster has every name whole, no ellipsis', async ({ page }) => {
        await treeAxis(page);
        const before = (await labels(page)).labelW;
        await row(page, 'jan').locator('.tl-name').click();
        await expect(page.locator('#timeline-container .timeline-bar.is-open')).toHaveCount(1);
        expect((await labels(page)).labelW).toBe(before);
        await page.evaluate(() => window.Strom.UI.showPosterDialog());
        const poster = page.locator('#poster-modal');
        await expect(poster).toBeVisible();
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            poster.locator('.menu-option', { hasText: 'SVG' }).click(),
        ]);
        const svg = readFileSync(await download.path(), 'utf-8');
        expect(svg).toContain('Bedřiška Kedlubnová-Bramborníková');
        expect(svg).toContain('Maximiliána Novotná-Habsburská');
        expect(svg).not.toContain('…');
    });

    test('the browser\'s print (A4 across): every name whole in the column', async ({ page }) => {
        await page.setViewportSize({ width: 1123, height: 794 });
        await treeAxis(page);
        // The print's draw (its own bounds, the whole axis), measured on the screen as it lays out alike.
        await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
        await expect(bars(page).first()).toBeVisible();
        const l = await labels(page);
        readable(l);
        expect(l.labelW).toBeLessThanOrEqual(300);
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    });
});

test.describe('Timeline names: the web font in late', () => {
    test.use({ viewport: { width: 1024, height: 768 } });
    // An axis drawn before the embedded font is in measures a fallback face: here a wider one,
    // which shortens or breaks the name until the font comes and the column is planned again.
    test('planned with a wider fallback face, drawn again with the names whole once the font is in', async ({ page }) => {
        await page.addInitScript(() => {
            const w = window as unknown as { __fontGate: { open: boolean; release: () => void } };
            let release = (): void => undefined;
            const gate = new Promise<void>(r => { release = r; });
            w.__fontGate = { open: false, release: () => { w.__fontGate.open = true; release(); } };
            const fonts = document.fonts;
            const check = fonts.check.bind(fonts);
            const load = fonts.load.bind(fonts);
            fonts.check = (font: string, text?: string) => w.__fontGate.open && check(font, text);
            fonts.load = (font: string, text?: string) => gate.then(() => load(font, text));
            const measure = CanvasRenderingContext2D.prototype.measureText;
            CanvasRenderingContext2D.prototype.measureText = function (this: CanvasRenderingContext2D, text: string) {
                const m = measure.call(this, text);
                // The fallback face of the names (semibold 12 px) a third wider until the font is in.
                return !w.__fontGate.open && this.font.startsWith('600 12px') ? ({ width: m.width * 1.3 } as TextMetrics) : m;
            };
        });
        await openApp(page);
        await seedTree(page, PEOPLE, 'Ječný', 'max');
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
        await expect(bars(page).first()).toBeVisible();
        const whole = 'Maximiliána Novotná-Habsburská';
        // The label as drawn: its text, or how many lines it takes.
        const name = async (): Promise<string> => {
            const r = (await labels(page)).rows.find(x => x.id === 'max');
            return r ? (r.lines > 1 ? `${r.lines} lines` : r.text) : '';
        };
        expect(await name()).not.toBe(whole);
        await page.evaluate(() => (window as unknown as { __fontGate: { release: () => void } }).__fontGate.release());
        await expect.poll(name).toBe(whole);
        readable(await labels(page), (await fitting(page, false, 1024)).surname);
    });
});
