import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers.js';

/**
 * The small tree on a person's page (Family) shows every name whole (1225):
 * a long double surname wraps, its row grows, and the lines, the marriage's
 * label and the other cards stay clear of it. Fictional people.
 */
const LONG = 'Hohenwarther-Schwarzenbrunnerová';

function family(long: boolean, years: boolean): Record<string, SeedPerson> {
    const name = (s: string) => long ? LONG : s;
    const y = (birthDate: string, deathDate: string) => years ? { birthDate, deathDate } : {};
    return {
        me: { firstName: 'Ottilie', lastName: name('Malá'), gender: 'female', parents: ['otec', 'matka'], partners: ['muz', 'druhy'], ...y('1860', '1930') },
        otec: { firstName: 'Bohumil', lastName: name('Malý'), parents: ['ded', 'baba'], partners: ['matka'], ...y('1830', '1890') },
        matka: { firstName: 'Kunhuta', lastName: name('Nová'), gender: 'female', ...y('1835', '1895') },
        ded: { firstName: 'Vavřinec', lastName: name('Malý'), partners: ['baba'], ...y('1800', '1870') },
        baba: { firstName: 'Rozálie', lastName: name('Dlouhá'), gender: 'female', ...y('1805', '1871') },
        muz: { firstName: 'Maxmilián', lastName: name('Krátký'), ...y('1858', '1899') },
        druhy: { firstName: 'Florian', lastName: name('Druhý'), ...y('1861', '1940') },
        ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`dite${i}`, {
            firstName: ['Adéla', 'Bedřich', 'Cecílie', 'Dominik', 'Emílie', 'Eda'][i], lastName: i % 2 ? 'Malý' : name('Malá'),
            gender: i % 2 ? 'male' : 'female', parents: ['me', i < 4 ? 'muz' : 'druhy'], ...y(String(1880 + i), '1950') } as SeedPerson])),
    };
}

async function open(page: Page, long: boolean, years: boolean): Promise<void> {
    await openApp(page);
    // People without years count as living: shown in full here.
    await page.evaluate(() => window.Strom.SettingsManager.setOutputPrivacy('full'));
    await seedTree(page, family(long, years), 'Names', 'me');
    await page.evaluate(() => window.Strom.UI.showPersonPage('me' as never));
    await expect(page.locator('#person-page-modal .pp-fam')).toBeVisible();
}

/** Every visible card of the tree: names cut, cards out of the tree, cards over each other or over a label. */
const faults = (page: Page) => page.evaluate(() => {
    const out: string[] = [];
    const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const root = document.querySelector('#person-page-modal .pp-fam')!;
    const names = [...root.querySelectorAll<HTMLElement>('.pp-ft-name')].filter(shown);
    if (names.length < 5) out.push(`only ${names.length} names`);
    for (const n of names) {
        if (n.scrollWidth > n.clientWidth) out.push(`cut: ${n.textContent} ${n.scrollWidth}>${n.clientWidth}`);
        const c = n.closest<HTMLElement>('.pp-ft-card');
        if (c && (c.scrollHeight > c.clientHeight + 1 || c.scrollWidth > c.clientWidth)) out.push(`over its card: ${n.textContent} ${c.scrollHeight}>${c.clientHeight}`);
    }
    for (const tree of [...root.querySelectorAll<HTMLElement>('.pp-ft, .pp-ft9')].filter(shown)) {
        const t = tree.getBoundingClientRect();
        const boxes = [...tree.querySelectorAll('.pp-ft-card, .pp-ft-lab')].filter(shown).map(e => ({ card: e.matches('.pp-ft-card'), t: e.textContent, r: e.getBoundingClientRect() }));
        boxes.forEach((a, i) => {
            if (a.card && (a.r.bottom > t.bottom + 1 || a.r.right > t.right + 1 || a.r.left < t.left - 1)) out.push(`out of the tree: ${a.t}`);
            for (const b of boxes.slice(i + 1)) {
                if (!a.card && !b.card) continue;
                if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) out.push(`${a.t} over ${b.t}`);
            }
        });
    }
    return out;
});

for (const [width, height] of [[1440, 900], [1024, 768], [720, 900], [390, 844]] as const) {
    test.describe(`${width} px`, () => {
        test.use({ viewport: { width, height } });
        for (const years of [true, false]) {
            test(`a long double surname ${years ? 'with' : 'without'} years is whole on every card, on paper too`, async ({ page }) => {
                await open(page, true, years);
                expect(await faults(page)).toEqual([]);
                // As printPersonPage() marks the page for the print.
                await page.evaluate(() => document.body.classList.add('printing-person-page'));
                await page.setViewportSize({ width: 720, height: 1000 });   // the width of an A4 sheet between its margins
                await page.emulateMedia({ media: 'print' });
                expect(await faults(page)).toEqual([]);
            });
        }
        test('short names: cards of the usual height', async ({ page }) => {
            await open(page, false, true);
            expect(await faults(page)).toEqual([]);
            const heights = await page.locator('#person-page-modal :is(.pp-ft, .pp-ft9) .pp-ft-card').evaluateAll(els => [...new Set(els.map(e => Math.round(e.getBoundingClientRect().height)).filter(h => h > 0))]);
            if (width > 640) expect(heights).toEqual([50]);
        });
    });
}
