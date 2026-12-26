/**
 * The screens of the automatic lists of houses and of materials (spec 202) in German at 1440, 1024, 390 (touch) and a phone held
 * sideways, light and dark, with names around 30 characters: the overview of Lists, the dialog New list for houses,
 * the builder with several conditions (the number of people and the period open, a group, an exception), its
 * catalog, the detail of an automatic list, and the people's builder leading to a list of houses. Nothing is wider
 * inside than its box, the parts of a row do not overlap, the page does not scroll sideways and a phone's controls
 * are at least 44 px high. The shots go to SHOTS when it is set (the review folder; test-results is wiped at every
 * run). Invented names only.
 */

import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp, setHousesView } from './helpers';
import { form, lists, menuFaults, noOverflow, NOW, openMenu, overlapping, settled, smallTargets } from './list-rules-seed';

const SHOTS = process.env.STROM_ITEM_LIST_SHOTS ?? '';

const SIZES = [
    { name: '390', viewport: { width: 390, height: 844 }, touch: true },
    { name: '1024', viewport: { width: 1024, height: 768 }, touch: false },
    { name: '1440', viewport: { width: 1440, height: 900 }, touch: false },
    { name: 'sideways', viewport: { width: 844, height: 390 }, touch: true },
] as const;

const ROW_PARTS = '.plr-row .plr-n, .plr-row .plr-pick, .plr-row .plr-k, .plr-row .plr-k2, .plr-row .plr-d, .plr-row .plr-s, .plr-row .sel-seg, .plr-row input, .plr-row .plr-u, .plr-top > *, .pln-more';
const DETAIL_PARTS = '.pl-detail-head > *, .pl-item, .pl-rule > *, .pl-badges > *';

const PEOPLE_LIST = 'Familie Quellmoser aus Mlýnky';
const HOUSE_LIST = 'Häuser der Familie Quellmoser';
const DWELLERS = 'Bewohner der Quellmoser-Häuser';
const LONG_TOWN = 'Horní Vranice u Trnové Lhoty';

const MEDIA_LIST = 'Fotografien der Familie Quellmoser';
const PHOTO_BOX = 'Schachtel vom Dachboden in Horní Vranice';
const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** Files with long names, and an automatic list of materials with most of the conditions a tree without a research has. */
async function seedMaterials(page: Page): Promise<void> {
    await seed(page);
    await page.evaluate(({ PEOPLE_LIST, MEDIA_LIST, PHOTO_BOX, PX }) => {
        const S = window.Strom;
        const dm = S.DataManager;
        const files: [string, string, string, string][] = [
            ['a', 'photo', 'Hochzeit von Arvid Quellmoser und Dorota Talvanen vor der Mühle', '1846'], ['b', 'photo', 'Benedikt in Uniform', '1871'],
            ['k', 'photo', 'Bětka Ostrovidová-Quellmoserová', '1880'], ['g', 'document', 'Kaufvertrag über das Haus in Mlýnky', '1902'],
        ];
        for (const [who, kind, name, date] of files) {
            const a = dm.addAttachment(who as never, { name: `${name}.png`, mimeType: 'image/png', dataUrl: `${PX}#${who}`, sizeBytes: 70, kind } as never)!;
            dm.setMediaDetails(a.id, { title: name, date } as never);
        }
        const people = dm.getPersonLists().find(l => l.name === PEOPLE_LIST)!;
        const letter = Object.values(dm.getData().media!).find(a => a.kind === 'document')!;
        const must = (r: { ok: boolean }) => { if (!r.ok) throw new Error(JSON.stringify(r)); };
        must(dm.createItemList({ kind: 'media', name: PHOTO_BOX, items: [{ att: letter.id, name: letter.title! }] } as never));
        const box = dm.getItemLists('media').find(l => l.name === PHOTO_BOX)!;
        const cond = (c: string, p: object, not = false) => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) });
        must(dm.createItemList({ kind: 'media', name: MEDIA_LIST, custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [
            cond('mPeople', { by: 'list', listId: people.id, listName: PEOPLE_LIST }),
            { t: 'group', op: 'any', items: [cond('mKind', { kinds: ['photo', 'document', 'record'] }), cond('mYears', { from: 1840, to: 1900 }), cond('mText', { query: 'Hochzeit Quellmoser' })] },
            cond('mAdded', { days: 30 }),
            cond('mList', { listId: box.id, listName: PHOTO_BOX }, true),
            cond('mItem', { att: letter.id, name: letter.title }, true),
        ] } } } as never));
        S.UI.dismissUndoToast();
    }, { PEOPLE_LIST, MEDIA_LIST, PHOTO_BOX, PX });
}

async function seed(page: Page): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await page.evaluate(async ({ PEOPLE_LIST, HOUSE_LIST, DWELLERS, LONG_TOWN }) => {
        const S = window.Strom;
        const dm = S.DataManager;
        const persons: Record<string, unknown> = {};
        const add = (id: string, firstName: string, lastName: string, gender: string, from: [string, string], to: [string, string], born: number, more: object = {}) => {
            persons[id] = {
                id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
                birthPlace: from[0], birthAddress: `čp. ${from[1]}`, birthDate: String(born),
                deathPlace: to[0], deathAddress: `čp. ${to[1]}`, deathDate: String(born + 58), ...more,
            };
        };
        add('a', 'Arvid', 'Quellmoser', 'male', ['Mlýnky', '12'], ['Mlýnky', '12'], 1820, { childIds: ['b', 'k'] });
        add('b', 'Benedikt', 'Quellmoser', 'male', ['Mlýnky', '12'], ['Mlýnky', '48'], 1850, { parentIds: ['a'], childIds: ['g'] });
        add('k', 'Bětka', 'Ostrovidová-Quellmoserová', 'female', ['Mlýnky', '12'], [LONG_TOWN, '107'], 1855, { parentIds: ['a'] });
        add('g', 'Gustav', 'Quellmoser', 'male', ['Mlýnky', '48'], ['Vrbatín', '5'], 1880, { parentIds: ['b'] });
        add('t', 'Dorota', 'Talvanen', 'female', ['Vrbatín', '5'], ['Vrbatín', '5'], 1825);
        await dm.importAsNewTree({
            persons, partnerships: {},
            places: { 'mlynky': { lat: 49.5, lon: 15.0 }, 'vrbatin': { lat: 49.554, lon: 15.0 }, 'horni vranice u trnove lhoty': { lat: 49.52, lon: 15.01 } },
        } as never, 'Quellmoser');
        await S.TreeRenderer.setFocus('b' as never);
        S.UI.setLanguage('de' as never);
        const must = (r: { ok: boolean }) => { if (!r.ok) throw new Error(JSON.stringify(r)); };
        dm.createPersonList({ name: PEOPLE_LIST, dynamic: false, personIds: ['a', 'b', 'k', 'g'] as never[], sort: 'old' });
        const people = dm.getPersonLists().find(l => l.name === PEOPLE_LIST)!;
        must(dm.createItemList({ kind: 'houses', name: 'Besuch in Vrbatín im Sommer' }));
        const cond = (c: string, p: object, not = false) => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) });
        const root = { t: 'group', op: 'all', items: [
            cond('hPeople', { by: 'list', listId: people.id, listName: PEOPLE_LIST, min: 1, years: { from: 1800, to: 1950 } }),
            { t: 'group', op: 'any', items: [
                cond('hNear', { placeKey: 'mlynky', placeName: 'Mlýnky', km: 10 }),
                cond('hCount', { what: 'persons', cmp: 'min', n: 2 }),
                cond('hYears', { from: 1820, to: 1900 }),
            ] },
            cond('hHas', { have: true, what: 'portrait' }, true),
            cond('hItem', { house: 'vrbatin|5', houseName: 'Vrbatín 5' }, true),
        ] };
        must(dm.createItemList({ kind: 'houses', name: HOUSE_LIST, custom: { v: 1, auto: true, root } } as never));
        const houses = dm.getItemLists('houses').find(l => l.name === HOUSE_LIST)!;
        dm.createCustomPersonList({ name: DWELLERS, custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [
            cond('livedInHouseList', { listId: houses.id, listName: HOUSE_LIST, years: { from: 1800, to: 1950 } }),
            cond('gender', { value: 'male' }),
        ] } } } as never);
        S.UI.dismissUndoToast();
    }, { PEOPLE_LIST, HOUSE_LIST, DWELLERS, LONG_TOWN });
}

/** The ring of a row of the builder reached by the keyboard: whole, clear of the row's words and fields by 2 px and more, and nothing scrolls because of it. */
async function ringFaults(page: Page, path: string): Promise<string[]> {
    const row = form(page).locator(`.plr-row[data-path="${path}"]`);
    // The keyboard was used last: the browser draws the ring.
    await page.keyboard.press('Shift');
    await row.evaluate(el => { (el as HTMLElement).focus({ focusVisible: true } as FocusOptions); el.scrollIntoView({ block: 'center' }); });
    return row.evaluate(el => {
        const out: string[] = [];
        const ring = getComputedStyle(el);
        const width = parseFloat(ring.outlineWidth), away = parseFloat(ring.outlineOffset);
        if (ring.outlineStyle !== 'solid' || !(width >= 2)) return ['no ring'];
        const box = el.getBoundingClientRect();
        const inner = { left: box.left - away, right: box.right + away, top: box.top - away, bottom: box.bottom + away };
        // The words of the other rows: the ring lies in the space between them.
        const others = [...document.querySelectorAll('#person-list-new .plr .plr-w, #person-list-new .plr .plr-n, #person-list-new .plr .plr-s, #person-list-new .plr input, #person-list-new .plr select')].filter(e => !el.contains(e));
        for (const e of others) {
            const r = e.getBoundingClientRect();
            if (!r.width || r.right <= inner.left - width || r.left >= inner.right + width || e.contains(el)) continue;
            const over = Math.min(r.bottom, inner.bottom + width) - Math.max(r.top, inner.top - width);
            const inside = r.top >= inner.top && r.bottom <= inner.bottom;
            if (over > 0 && !inside) out.push(`over ${e.className} of another row by ${over.toFixed(1)} px`);
        }
        const check = (r: DOMRect, what: string) => {
            if (!r.width || !r.height) return;
            const gap = Math.min(r.left - inner.left, inner.right - r.right, r.top - inner.top, inner.bottom - r.bottom);
            if (gap < 2) out.push(`${what}: ${gap.toFixed(1)} px`);
        };
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            const parent = n.parentElement!;
            if (!n.textContent!.trim() || parent.closest('option, button, select')) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) check(r, `"${n.textContent}"`);
        }
        for (const c of el.querySelectorAll('button, input, select')) check(c.getBoundingClientRect(), c.className);
        for (let p = el.parentElement; p; p = p.parentElement) {
            const s = getComputedStyle(p);
            if (s.overflowX === 'visible') continue;
            const b = p.getBoundingClientRect();
            if (b.left > inner.left - width + 0.5 || b.right < inner.right + width - 0.5) out.push(`cut by ${p.className}`);
            if (p.scrollWidth > p.clientWidth) out.push(`${p.className} scrolls sideways`);
        }
        return out;
    });
}

test.describe('Automatic lists on a phone with a wide font', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('de: the choice goes under the word Conditions, ⋯ stays by the word', async ({ page }) => {
        await seed(page);
        await page.addStyleTag({ content: '#person-list-new * { font-family: Verdana, "DejaVu Sans", sans-serif !important; letter-spacing: 0.3px !important; }' });
        await page.evaluate(name => {
            const id = window.Strom.DataManager.getItemLists('houses').find(l => l.name === name)!.id;
            window.Strom.UI.showNewPersonList({ listId: id } as never);
        }, HOUSE_LIST);
        const f = form(page);
        await expect(f.locator('.plr-row[data-path="1.2"]')).toBeVisible();
        const at = await f.evaluate(el => {
            const box = (q: string) => { const r = el.querySelector(q)!.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2, left: r.left, right: r.right }; };
            return { more: box('.pln-more'), word: box('.plr-top .plr-tk'), seg: box('.plr-top .sel-seg') };
        });
        expect(at.seg.top, 'the choice is under the word').toBeGreaterThanOrEqual(at.word.bottom);
        expect(Math.abs(at.more.mid - at.word.mid)).toBeLessThanOrEqual(3);
        expect(at.seg.right <= at.more.left || at.seg.top >= at.more.bottom, 'the choice is clear of ⋯').toBe(true);
        await noOverflow(page, '#person-list-new', 390);
        if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, 'siroke-pismo-390.png') }); }
    });
});

for (const size of SIZES) {
    for (const scheme of ['light', 'dark'] as const) {
        test.describe(`Automatic lists at ${size.name}, ${scheme}`, () => {
            test.use({ viewport: size.viewport, colorScheme: scheme, hasTouch: size.touch, isMobile: size.touch && size.viewport.width < 640 });

            test('de: the overview, the dialog, the builder, the catalog, the detail and the people\'s builder fit', async ({ page }) => {
                await seed(page);
                const w = size.viewport.width;
                const phone = w < 640;
                const menu = size.touch ? '.plr-sheet' : '.plr-menu';
                const f = form(page);
                const shot = async (name: string): Promise<void> => {
                    if (!SHOTS || size.name === 'sideways') return;
                    mkdirSync(SHOTS, { recursive: true });
                    await page.screenshot({ path: join(SHOTS, `${name}-${size.name}-${scheme === 'light' ? 'svetly' : 'tmavy'}.png`) });
                };
                const idOf = (name: string) => page.evaluate(n => {
                    const dm = window.Strom.DataManager;
                    return [...dm.getPersonLists(), ...dm.getItemLists('houses')].find(l => l.name === n)!.id;
                }, name);
                const houses = await idOf(HOUSE_LIST);
                const dwellers = await idOf(DWELLERS);
                const row = (id: string) => lists(page).locator(`.pl-row[data-list="${id}"]`);

                // The overview.
                await page.evaluate(() => window.Strom.UI.showPersonLists());
                await expect(row(houses).locator('.pl-row-meta')).toHaveText('Häuser · 3 · automatisch');
                await noOverflow(page, '#person-lists-modal', w);
                // The ring of the row in focus is whole (inside the row; the column scrolls and cuts what sticks out).
                await lists(page).locator('.pl-row[tabindex="0"]').focus();
                await page.keyboard.press('ArrowDown');
                await expect(lists(page).locator('.pl-row:focus')).toHaveCSS('outline-offset', '-2px');
                await shot('prehled');

                // The detail of the automatic list: its rule in words and its houses.
                await row(houses).click();
                await expect(lists(page).locator('.pl-detail .pl-rule')).toContainText(PEOPLE_LIST);
                await expect(lists(page).locator('.pl-detail .pl-item')).toHaveCount(3);
                await noOverflow(page, '#person-lists-modal', w);
                await shot('detail');

                // The builder: the number of people and the period, a group and two exceptions.
                await lists(page).locator('.pl-rule [data-act="edit-rule"], .pl-rule [data-act="whole-rule"]').first().click();
                await expect(f.locator('.plr-row[data-path="0"] [data-pc="min"]')).toBeVisible();
                await expect(f.locator('.plr-row[data-path="1.2"]')).toBeVisible();
                await noOverflow(page, '#person-list-new', w);
                expect(await overlapping(page, '#person-list-new', ROW_PARTS), 'parts of a row overlap').toEqual([]);
                if (size.touch) expect(await smallTargets(page, '#person-list-new .plr')).toEqual([]);
                // ⋯ alone has no row of its own: it is by the word Conditions, also when a wide font puts the choice under it; a word stands by its field, in the middle of it; a choice is as wide as its words.
                expect(await f.evaluate(el => {
                    const mid = (e: Element) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
                    const out: string[] = [];
                    if (Math.abs(mid(el.querySelector('.pln-more')!) - mid(el.querySelector('.plr-top .plr-tk')!)) > 3) out.push('⋯ off the row of Conditions');
                    for (const unit of el.querySelectorAll('.plr-un')) {
                        const field = mid(unit.querySelector('input')!);
                        for (const c of unit.children) if (Math.abs(mid(c) - field) > 2) out.push(`${c.className} "${c.textContent}" off its field`);
                    }
                    const pick = el.querySelector('.plr-row[data-path="1.1"] select')!.getBoundingClientRect();
                    const seg = el.querySelector('.plr-row[data-path="1.1"] .sel-seg')!.getBoundingClientRect();
                    if (pick.width > 160) out.push(`select ${pick.width} px wide`);
                    if (innerWidth > 1000 && Math.abs(pick.top - seg.top) > 6) out.push('the count on two lines');
                    return out;
                })).toEqual([]);
                for (const path of ['0', '1', '1.2', '3']) expect(await ringFaults(page, path), `the ring of row ${path}`).toEqual([]);
                await settled(f.locator('.plr-row[data-path="0"]'));
                await shot('stavebnice');
                await f.locator('.plr-row[data-path="3"]').scrollIntoViewIfNeeded();
                await noOverflow(page, '#person-list-new', w);
                if (phone) await shot('stavebnice-dole');

                // The catalog of the conditions of houses.
                await openMenu(page, f.locator('.plr > .plr-add [data-rb="add"]'), menu);
                await noOverflow(page, menu, w);
                if (size.touch) expect(await smallTargets(page, menu)).toEqual([]);
                else expect(await menuFaults(page, menu), 'the catalog styled as a menu').toEqual([]);
                await shot('katalog');
                await page.keyboard.press('Escape');
                await expect(page.locator(menu)).toHaveCount(0);
                await page.evaluate(() => window.Strom.UI.closeNewPersonList());
                await expect(f).toHaveCount(0);

                // The people's builder with the list of houses.
                await page.evaluate(id => window.Strom.UI.showNewPersonList({ listId: id } as never), dwellers);
                await expect(f.locator('.plr-row[data-path="0"]')).toContainText(HOUSE_LIST);
                await noOverflow(page, '#person-list-new', w);
                expect(await overlapping(page, '#person-list-new', ROW_PARTS), 'parts of a row overlap').toEqual([]);
                if (size.touch) expect(await smallTargets(page, '#person-list-new .plr')).toEqual([]);
                expect(await ringFaults(page, '0')).toEqual([]);
                await shot('stavebnice-osob');
                await page.evaluate(() => window.Strom.UI.closeNewPersonList());
                await expect(f).toHaveCount(0);

                // New list › Houses › Houses of the people in a list, kept up to date.
                await page.evaluate(() => window.Strom.UI.showNewPersonList());
                await f.locator('[data-act="kind"][data-kind="houses"]').click();
                await f.locator('.pln-opt[data-opt="iList"] .pln-opt-label').click();
                await f.locator('[data-key="keep"]').click();
                await f.locator('#pln-name').fill('Häuser um Mlýnky – Quellmoser');
                await expect(f.locator('.pln-opt[data-opt="iList"]')).toHaveClass(/is-on/);
                await noOverflow(page, '#person-list-new', w);
                await shot('dialog');
            });

            test('de: the builder of materials, its catalog, its choices and the dialog fit', async ({ page }) => {
                await seedMaterials(page);
                const w = size.viewport.width;
                const menu = size.touch ? '.plr-sheet' : '.plr-menu';
                const f = form(page);
                const shot = async (name: string): Promise<void> => {
                    if (!SHOTS || size.name === 'sideways') return;
                    mkdirSync(SHOTS, { recursive: true });
                    await page.screenshot({ path: join(SHOTS, `materialy-${name}-${size.name}-${scheme === 'light' ? 'svetly' : 'tmavy'}.png`) });
                };
                const id = await page.evaluate(n => window.Strom.DataManager.getItemLists('media').find(l => l.name === n)!.id, MEDIA_LIST);

                await page.evaluate(id => window.Strom.UI.showNewPersonList({ listId: id } as never), id);
                await expect(f.locator('.plr-row[data-path="4"]')).toBeVisible();
                await expect(f.locator('.pln-total')).toContainText('3 Materialien');
                await noOverflow(page, '#person-list-new', w);
                expect(await overlapping(page, '#person-list-new', ROW_PARTS), 'parts of a row overlap').toEqual([]);
                if (size.touch) expect(await smallTargets(page, '#person-list-new .plr')).toEqual([]);
                await settled(f.locator('.plr-row[data-path="0"]'));
                await shot('stavebnice');
                await f.locator('.plr-row[data-path="4"]').scrollIntoViewIfNeeded();
                if (w < 640) await shot('stavebnice-dole');
                // On a phone the joining word, a long name (it wraps) and the count share a row.
                if (w < 640) {
                    expect(await f.locator('.plr-row > .plr-m').evaluateAll(els => els.filter((el) => {
                        const n = el.querySelector(':scope > .plr-n')!.getBoundingClientRect();
                        return [...el.querySelectorAll(':scope > .plr-ci, :scope > .plr-k2')].some((e) => {
                            const b = e.getBoundingClientRect();
                            const mid = (b.top + b.bottom) / 2;
                            return mid < n.top || mid > n.bottom;
                        });
                    }).map(el => el.textContent))).toEqual([]);
                }
                for (const path of ['0', '1', '1.1', '4']) expect(await ringFaults(page, path), `the ring of row ${path}`).toEqual([]);

                // The catalog and the choices of files and of kinds.
                const over = async (name: string): Promise<void> => {
                    await noOverflow(page, menu, w);
                    if (size.touch) expect(await smallTargets(page, menu)).toEqual([]);
                    else expect(await menuFaults(page, menu), `${name} styled as a menu`).toEqual([]);
                    await shot(name);
                    if (size.touch) await page.evaluate(() => window.Strom.UI.hideBottomSheet()); else await page.keyboard.press('Escape');
                    await expect(page.locator(menu)).toHaveCount(0);
                };
                await openMenu(page, f.locator('.plr > .plr-add [data-rb="add"]'), menu);
                await over('katalog');
                await openMenu(page, f.locator('.plr-row[data-path="4"] [data-pc="file"]'), menu);
                await over('vyber-souboru');
                await openMenu(page, f.locator('.plr-row[data-path="1.0"] [data-pc="kinds"]'), menu);
                await over('vyber-druhu');
                await page.evaluate(() => window.Strom.UI.closeNewPersonList());
                await expect(f).toHaveCount(0);

                // New list › Materials › of the people in a list, kept up to date.
                await page.evaluate(() => window.Strom.UI.showNewPersonList());
                await f.locator('[data-act="kind"][data-kind="media"]').click();
                await f.locator('.pln-opt[data-opt="iList"] .pln-opt-label').click();
                await f.locator('[data-key="keep"]').click();
                await expect(f.locator('.pln-opt[data-opt="iList"] .pln-count')).toHaveText('4 Materialien');
                // The suggested name is longer than a phone's field, which scrolls as every field does.
                await expect(f.locator('#pln-name')).toHaveValue(new RegExp(PEOPLE_LIST));
                await f.locator('#pln-name').fill('Quellmosers Fotokiste');
                await noOverflow(page, '#person-list-new', w);
                await shot('dialog');
            });

            test('de: the overview and the detail of a list of materials, and saving the filter of Materials and of Houses as a list fit', async ({ page }) => {
                await seedMaterials(page);
                const w = size.viewport.width;
                const f = form(page);
                const shot = async (name: string): Promise<void> => {
                    if (!SHOTS || size.name === 'sideways') return;
                    mkdirSync(SHOTS, { recursive: true });
                    await page.screenshot({ path: join(SHOTS, `${name}-${size.name}-${scheme === 'light' ? 'svetly' : 'tmavy'}.png`) });
                };
                const id = await page.evaluate(n => window.Strom.DataManager.getItemLists('media').find(l => l.name === n)!.id, MEDIA_LIST);

                // The overview, the detail with its rule in words and its menu.
                await page.evaluate(() => window.Strom.UI.showPersonLists());
                const row = lists(page).locator(`.pl-row[data-list="${id}"]`);
                await expect(row.locator('.pl-row-meta')).toHaveText('Materialien · 3 · automatisch');
                await noOverflow(page, '#person-lists-modal', w);
                if (size.touch) expect(await smallTargets(page, '#person-lists-modal')).toEqual([]);
                await row.scrollIntoViewIfNeeded();
                await shot('materialy-prehled');
                await row.click();
                const detail = lists(page).locator('.pl-detail');
                await expect(detail.locator('.pl-rule')).toContainText(PEOPLE_LIST);
                await expect(detail.locator('.pl-item')).toHaveCount(3);
                await noOverflow(page, '#person-lists-modal', w);
                expect(await overlapping(page, '#person-lists-modal', DETAIL_PARTS), 'parts of the detail overlap').toEqual([]);
                if (size.touch) expect(await smallTargets(page, '#person-lists-modal .pl-detail')).toEqual([]);
                await shot('materialy-detail');
                await detail.locator('[data-act="menu-detail"]').click();
                const freeze = page.getByRole('menuitem', { name: /^Einfrieren/ });
                await expect(freeze).toBeVisible();
                await settled(freeze);
                await noOverflow(page, size.touch ? '.bottom-sheet' : '.pl-menu', w);
                await shot('materialy-detail-nabidka');
                if (size.touch) await page.evaluate(() => window.Strom.UI.hideBottomSheet()); else await page.keyboard.press('Escape');
                await expect(freeze).toHaveCount(0);
                await page.evaluate(() => window.Strom.UI.closePersonLists());
                await expect(lists(page)).toHaveCount(0);

                // The dialog a filter opens: its sentence, the rule, the long name.
                const dialog = async (name: string): Promise<void> => {
                    await expect(f.locator('.pln-sentence')).toBeVisible();
                    await settled(f.locator('.plr-row').first());
                    await noOverflow(page, '#person-list-new', w);
                    expect(await overlapping(page, '#person-list-new', ROW_PARTS), 'parts of a row overlap').toEqual([]);
                    if (size.touch) expect(await smallTargets(page, '#person-list-new')).toEqual([]);
                    await shot(name);
                    await page.evaluate(() => window.Strom.UI.closeNewPersonList());
                    await expect(f).toHaveCount(0);
                };

                // Materials: a person with a long name.
                const mw = page.locator('#materials-modal');
                const save = page.locator('[data-pop="save-filter"]');
                const choice = async (): Promise<void> => {
                    const chip = mw.locator('.mw-tools [data-mw="list"]');
                    await (await chip.isVisible() ? chip : mw.locator('.mw-filters-btn')).click();
                    await expect(save).toBeVisible();
                    await save.scrollIntoViewIfNeeded();
                    await settled(save);
                    await noOverflow(page, '#materials-modal', w);
                    if (size.touch) expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
                };
                await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({ person: 'k' }));
                await expect(mw.locator('.mw-canvas .mw-tile')).toHaveCount(1);
                await choice();
                await expect(save).not.toHaveAttribute('aria-disabled', 'true');
                await shot('filtr-materialy');
                await save.click();
                await dialog('filtr-materialy-dialog');
                await page.evaluate(() => (window.Strom.UI as unknown as { closeMaterials(): void }).closeMaterials());

                // Houses: those with a history; then the search, which is no condition.
                await setHousesView(page, 'all');
                await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
                const more = page.locator('#houses-bar-more');
                const item = page.getByRole('menuitem', { name: /^Filter als Liste speichern/ });
                // The window's ⋯ have a tap area wider than their box, so the page and the menu are measured, not the window.
                const menuInside = async (): Promise<void> => {
                    await noOverflow(page, size.touch ? '.bottom-sheet' : '.houses-menu', w);
                    const box = (await item.boundingBox())!;
                    expect(box.x >= 0 && box.x + box.width <= w).toBe(true);
                };
                await page.locator('#houses-only-history').click();
                await more.click();
                await expect(item).toBeVisible();
                await settled(item);
                await menuInside();
                if (size.touch) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
                await shot('filtr-domy');
                await item.click();
                await dialog('filtr-domy-dialog');
                await page.locator('#houses-modal .hm-search input').first().fill('vranice');
                await more.click();
                await expect(item).toHaveAttribute('aria-disabled', 'true');
                await settled(item);
                await menuInside();
                await shot('filtr-domy-nejde');
            });
        });
    }
}
