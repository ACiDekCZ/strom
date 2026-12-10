import { test, expect, Page } from '@playwright/test';
import { openApp, card, seedSetting, cardBoxesMatchLayout, mergeCreateNewTree } from './helpers.js';

/**
 * The "Custom" card is as wide as the view's longest text (T04, T12): one
 * width for every card, 200–320px in 4px steps (the medium width; narrow caps
 * it at 240, wide at 400, U02), the layout spaced by it and
 * the poster drawn with it. A line is a grid — mark, date, place — with one
 * date column for the view, so places of all cards start at one x (T05).
 * Invented data.
 */

function ged(childPlace: string, childName = 'Anna /Vlková/', janCause = ''): string {
    return [
        '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I1@ INDI', '1 NAME Jan /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE 1862', '2 PLAC Horní Lhota',
        '1 DEAT', '2 DATE 1919', '2 PLAC Brno', ...(janCause ? [`2 CAUS ${janCause}`] : []), '1 FAMS @F1@',
        '0 @I2@ INDI', '1 NAME Marie /Dvořáková/', '1 SEX F',
        '1 BIRT', '2 DATE 1869', '2 PLAC Dolní Lhota',
        '1 DEAT', '2 DATE AFT 1919', '2 PLAC Brno', '1 FAMS @F1@',
        '0 @I3@ INDI', '1 NAME ' + childName, '1 SEX F',
        '1 BIRT', '2 DATE 1890', '2 PLAC ' + childPlace,
        '1 DEAT', '2 DATE 1912', '2 PLAC Brno', '1 FAMC @F1@',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@',
        '0 TRLR',
    ].join('\n');
}

/**
 * Wide enough to widen the card, narrow enough to fit under 320px (with the
 * view's "after 1919" date column; "… nad Pernštejnem" was 0.48px too wide).
 */
const MEDIUM_PLACE = 'Horní Lhota u Bystřice pod Hostýnem';
/** Wider than any card: shortened with an ellipsis. */
const LONG_PLACE = 'Nové Město na Moravě, okres Žďár nad Sázavou, Kraj Vysočina, Česká republika';
/**
 * Longer still: more than three rows in the place column beside the view's
 * short dates (an estimate of a year is "c. 1880", spec 178 §17, so the date column is narrow).
 */
const LONGER_PLACE = `${LONG_PLACE}, Evropská unie, střední Evropa`;

async function dropFile(page: Page, content: string): Promise<void> {
    const dataTransfer = await page.evaluateHandle((content) => {
        const dt = new DataTransfer();
        dt.items.add(new File([content], 'vlkovi.ged', { type: 'text/plain' }));
        return dt;
    }, content);
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#tree-container', type, { dataTransfer });
}

/** The one-row card: a detail shortened to one row, one height for the view (U02 decision A). */
const ONE_ROW = { lines: 1, height: 'view' };

/**
 * The details these checks were written for unless a test picks its own: the
 * custom card's default before the age line (U03a) — birth, death, occupation.
 */
const PRE_AGE_ON = ['birth', 'death', 'occupation'];

async function setup(page: Page, childPlace: string, width = 1440, childName?: string,
    fields: Record<string, unknown> = ONE_ROW, janCause = ''): Promise<void> {
    await setupGed(page, ged(childPlace, childName, janCause), (childName ?? 'Anna').split(' ')[0], width, fields);
}

/** The custom card set up with `fields`, the GEDCOM imported, the cards measured in their fonts. */
async function setupGed(page: Page, content: string, shown: string, width = 1440,
    fields: Record<string, unknown> = ONE_ROW): Promise<void> {
    await page.setViewportSize({ width, height: 900 });
    await seedSetting(page, 'cardDensity', 'custom');
    await seedSetting(page, 'cardFields', { on: PRE_AGE_ON, ...fields });
    await openApp(page);
    await dropFile(page, content);
    await mergeCreateNewTree(page, page.locator('#merge-modal'));
    await expect(card(page, shown)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.body.dataset.cardDensity)).toBe('custom');
    // Measured in the card fonts: once they are in, the boxes match the layout.
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => cardBoxesMatchLayout(page)).toBe(true);
}

/** Every card's box size (not as zoomed on screen) and the layout's card size. */
async function cardWidths(page: Page): Promise<{ widths: number[]; layout: number; heights: number[]; layoutHeight: number }> {
    return page.evaluate(() => {
        const cards = [...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')];
        const config = (window.Strom.TreeRenderer as unknown as { config: { cardWidth: number; cardHeight: number } }).config;
        return {
            widths: cards.map(el => el.offsetWidth), layout: config.cardWidth,
            heights: cards.map(el => el.offsetHeight), layoutHeight: config.cardHeight,
        };
    });
}

/** Per line of a card: date and place cells, where the place starts in the card, whether a cell is cut. */
async function lineCells(page: Page, first: string) {
    return card(page, first).locator('.card-line').evaluateAll(lines => lines.map(line => {
        const cardEl = line.closest('.person-card') as HTMLElement;
        const date = line.querySelector('.card-line-date') as HTMLElement | null;
        const rest = line.querySelector('.card-line-rest') as HTMLElement | null;
        // Unscaled offset of the place from the card's border box (the canvas may be zoomed).
        const scale = cardEl.getBoundingClientRect().width / cardEl.offsetWidth;
        return {
            date: date?.textContent ?? '',
            dateCut: date ? date.scrollWidth > date.clientWidth : false,
            place: rest?.textContent ?? '',
            placeCut: rest ? rest.scrollWidth > rest.clientWidth : false,
            // Cut by any fraction of a pixel (an ellipsis is drawn), which scrollWidth rounds away.
            placeClipped: rest ? (() => {
                const range = document.createRange();
                range.selectNodeContents(rest);
                return range.getBoundingClientRect().width > rest.getBoundingClientRect().width + 0.01 * scale;
            })() : false,
            placeTitle: rest?.getAttribute('title') ?? null,
            placeX: rest ? Math.round((rest.getBoundingClientRect().left - cardEl.getBoundingClientRect().left) / scale) : -1,
        };
    }));
}

/** The poster's SVG, downloaded from the poster dialog. */
async function posterSvg(page: Page): Promise<string> {
    await page.evaluate(() => window.Strom.UI.showPosterDialog());
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#poster-modal .menu-option', { hasText: 'SVG' }).click(),
    ]);
    const { readFileSync } = await import('fs');
    return readFileSync(await download.path(), 'utf-8');
}

/** The SVG without its embedded faces and every family replaced by a wide fallback (monospace). */
function withoutAppFonts(svg: string): string {
    return svg.replace(/<defs><style>[\s\S]*?<\/style><\/defs>/, '').replace(/font-family="[^"]*"/g, 'font-family="monospace"');
}

/**
 * The SVG set on a page of its own (no app, no app fonts but what it carries).
 * Per card: its box and the drawn boxes of its name, dates, places; and the
 * faces the page loaded.
 */
async function renderStandalone(page: Page, svg: string) {
    const view = await page.context().newPage();
    await view.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
    await view.evaluate(() => document.fonts.ready);
    const loaded = await view.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => `${f.family.replace(/"/g, '')} ${f.weight}`).sort());
    const cards = await view.evaluate(() => {
        const box = (el: SVGGraphicsElement) => { const b = el.getBBox(); return { left: b.x, right: b.x + b.width }; };
        return [...document.querySelectorAll<SVGRectElement>('g.cards > rect[rx="8"]')].map(r => {
            const x = r.x.baseVal.value, y = r.y.baseVal.value, w = r.width.baseVal.value, h = r.height.baseVal.value;
            const inCard = (t: SVGTextElement) => {
                const tx = t.x.baseVal[0].value, ty = t.y.baseVal[0].value;
                return tx >= x && tx <= x + w && ty >= y && ty <= y + h;
            };
            const texts = [...document.querySelectorAll<SVGTextElement>('g.cards text')].filter(inCard);
            return {
                left: x, right: x + w, top: y, height: h,
                name: texts.filter(t => t.getAttribute('font-size') !== '12' && t.getAttribute('font-weight') === '600' && !t.hasAttribute('text-anchor'))
                    .map(t => ({ text: t.textContent ?? '', ...box(t) }))[0],
                lines: texts.filter(t => t.classList.contains('card-line-date') || t.classList.contains('card-line-place'))
                    .map(t => ({ kind: t.classList.contains('card-line-date') ? 'date' : 'place', y: t.y.baseVal[0].value, text: t.textContent ?? '', ...box(t) })),
            };
        });
    });
    await view.close();
    return { cards, loaded };
}

/** A card's lines in pairs: the date and the place drawn on one row. */
function rows(lines: { kind: string; y: number; text: string; left: number; right: number }[]) {
    const ys = [...new Set(lines.map(l => l.y))];
    return ys.map(y => ({ date: lines.find(l => l.y === y && l.kind === 'date'), place: lines.find(l => l.y === y && l.kind === 'place') }));
}

test.describe('the custom card width', () => {
    test('a long place widens every card of the view alike, in 4px steps, and the layout spaces by it', async ({ page }) => {
        await setup(page, MEDIUM_PLACE);
        const { widths, layout } = await cardWidths(page);
        expect(widths.length).toBe(3);
        const w = widths[0];
        expect(new Set(widths).size).toBe(1);
        expect(w).toBeGreaterThan(200);
        expect(w).toBeLessThan(320);
        expect(w % 4).toBe(0);
        expect(layout).toBe(w);
        // The place that set the width is shown whole, not a fraction of a pixel cut.
        const anna = await lineCells(page, 'Anna');
        expect(anna[0]).toMatchObject({ date: '1890', place: MEDIUM_PLACE, placeCut: false, placeClipped: false, placeTitle: null, dateCut: false });
        // A native tooltip says a place in full exactly when the card cuts it (U02).
        for (const c of [...anna, ...await lineCells(page, 'Jan'), ...await lineCells(page, 'Marie')]) {
            expect(c.placeTitle).toBe(c.placeClipped ? c.place : null);
        }
        // Cards spaced for that width never overlap.
        const overlaps = await page.evaluate(() => {
            const r = [...document.querySelectorAll('#tree-canvas .person-card')].map(c => c.getBoundingClientRect());
            let n = 0;
            for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
                if (r[i].left < r[j].right - 1 && r[j].left < r[i].right - 1 && r[i].top < r[j].bottom - 1 && r[j].top < r[i].bottom - 1) n++;
            }
            return n;
        });
        expect(overlaps).toBe(0);
    });

    test('above 320px only the place shortens; dates stay whole and places start at one x', async ({ page }) => {
        await setup(page, LONG_PLACE);
        const { widths } = await cardWidths(page);
        expect(widths).toEqual([320, 320, 320]);
        const anna = await lineCells(page, 'Anna');
        expect(anna[0]).toMatchObject({ date: '1890', place: LONG_PLACE, placeCut: true, dateCut: false });
        // The shortened place is said in full in a native tooltip (U02); whole places carry none.
        expect(anna[0].placeTitle).toBe(LONG_PLACE);
        // "after 1919" (an estimate in words, spec 178 §17) sets the date column; "1862" and "1890" leave it alone.
        const marie = await lineCells(page, 'Marie');
        const jan = await lineCells(page, 'Jan');
        expect(marie[1]).toMatchObject({ date: 'after 1919', dateCut: false, place: 'Brno', placeCut: false, placeTitle: null });
        expect([...jan, ...marie, ...anna.slice(1)].every(c => !c.placeClipped && c.placeTitle === null)).toBe(true);
        const xs = [...jan, ...marie, ...anna].map(c => c.placeX);
        expect(new Set(xs).size).toBe(1);
        expect(xs[0]).toBeGreaterThan(0);
    });

    test('a shortened place with quotes, angle brackets and an ampersand is said in full in its tooltip (U02)', async ({ page }) => {
        const place = 'Nové Město "na" Moravě <okres> Žďár & Sázava, Kraj Vysočina, Česká republika, Evropa';
        await setup(page, place);
        const anna = await lineCells(page, 'Anna');
        expect(anna[0]).toMatchObject({ place, placeCut: true, placeTitle: place });
    });

    test('the poster draws the same width and the date and the place as two texts at the date column', async ({ page }) => {
        await setup(page, MEDIUM_PLACE);
        const { widths } = await cardWidths(page);
        const dateCol = await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--card-date-col')));
        expect(dateCol).toBeGreaterThan(0);
        await page.evaluate(() => window.Strom.UI.showPosterDialog());
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#poster-modal .menu-option', { hasText: 'SVG' }).click(),
        ]);
        const { readFileSync } = await import('fs');
        const svg = readFileSync(await download.path(), 'utf-8');
        const rects = [...svg.matchAll(/<rect x="(-?[\d.]+)" y="-?[\d.]+" width="(\d+)" height="(\d+)" rx="8"/g)];
        expect(rects.length).toBe(3);
        for (const r of rects) expect(Number(r[2])).toBe(widths[0]);
        // Anna's birth line: the date and the place, each its own text.
        const date = svg.match(/<text class="card-line-date" x="([\d.-]+)" y="([\d.-]+)"[^>]*>1890<\/text>/);
        const place = svg.match(new RegExp(`<text class="card-line-place" x="([\\d.-]+)" y="([\\d.-]+)"[^>]*>${MEDIUM_PLACE}</text>`));
        expect(date).not.toBeNull();
        expect(place).not.toBeNull();
        expect(place![2]).toBe(date![2]);
        // place x = card left + 12 + 17 + date column + 6; the date at card left + 12 + 17.
        const annaRect = rects.find(r => Math.abs(Number(r[1]) + 29 - Number(date![1])) < 0.11);
        expect(annaRect).toBeTruthy();
        expect(Number(place![1])).toBeCloseTo(Number(annaRect![1]) + 12 + 17 + dateCol + 6, 1);
    });

    test('in the poster a long name stays inside its card also in a wider font than the screen\'s (T12)', async ({ page }) => {
        const name = 'Bartoloměj Wolfensteiner';
        await setup(page, 'Brno', 1440, `${name.split(' ')[0]} /${name.split(' ')[1]}/`);
        const { cards } = await renderStandalone(page, withoutAppFonts(await posterSvg(page)));
        const bart = cards.find(c => c.name?.text === name);
        expect(bart).toBeTruthy();
        // The name sets the card width; drawn in monospace it ran ~25px past without the fix.
        expect(bart!.name.right).toBeLessThanOrEqual(bart!.right - 12 + 0.5);
        for (const c of cards) expect(c.name.right).toBeLessThanOrEqual(c.right - 12 + 0.5);
    });

    test('the poster carries the app\'s fonts; the date ends 6px before the place and a shortened place stays in the card in any font (T05)', async ({ page }) => {
        await setup(page, LONG_PLACE);
        const svg = await posterSvg(page);
        const faces = [...svg.matchAll(/@font-face\s*\{[^}]*font-family:\s*"([^"]+)";[^}]*font-weight:\s*(\d+);[^}]*src:\s*url\("data:font\/woff2;base64,/g)]
            .map(m => `${m[1]} ${m[2]}`).sort();
        // The lines' faces: places 400, dates 500, labels 600 (U02).
        expect(faces).toEqual(['Instrument Sans 400', 'Instrument Sans 500', 'Instrument Sans 600', 'Strom Serif 400', 'Strom Serif 600']);
        const dateCol = await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--card-date-col')));
        for (const [variant, text] of [['app fonts', svg], ['fallback', withoutAppFonts(svg)]] as const) {
            const { cards, loaded } = await renderStandalone(page, text);
            if (variant === 'app fonts') {
                // The faces the cards are set in came with the file.
                expect(loaded).toEqual(expect.arrayContaining(['Instrument Sans 400', 'Instrument Sans 500', 'Strom Serif 600']));
            }
            let cut = 0;
            for (const c of cards) {
                for (const { date, place } of rows(c.lines)) {
                    if (date && place) {
                        expect(date.right + 6, `${variant}: ${date.text} | ${place.text}`).toBeLessThanOrEqual(place.left + 0.5);
                        expect(place.left - (c.left + 12 + 17), variant).toBeCloseTo(dateCol + 6, 0);
                    }
                    if (place) {
                        expect(place.right, `${variant}: ${place.text}`).toBeLessThanOrEqual(c.right - 12 + 0.5);
                        if (place.text.includes('…')) cut++;
                    }
                }
            }
            expect(cut, variant).toBe(1);
        }
    });

    test('the PNG is drawn in the app\'s fonts the SVG carries (T05)', async ({ page }) => {
        await setup(page, MEDIUM_PLACE);
        const svg = await posterSvg(page);
        await page.evaluate(() => window.Strom.UI.showPosterDialog());
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#poster-modal .menu-option', { hasText: 'PNG' }).click(),
        ]);
        const { readFileSync } = await import('fs');
        const png = `data:image/png;base64,${readFileSync(await download.path()).toString('base64')}`;
        // The downloaded PNG against the same SVG rasterised with its fonts and without them.
        const same = await page.evaluate(async ({ png, svg }) => {
            const load = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
                const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = src;
            });
            const shot = await load(png);
            const pixels = async (src: string) => {
                const img = await load(src);
                const c = document.createElement('canvas'); c.width = shot.naturalWidth; c.height = shot.naturalHeight;
                const ctx = c.getContext('2d')!; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
                ctx.drawImage(img, 0, 0, c.width, c.height);
                return ctx.getImageData(0, 0, c.width, c.height).data;
            };
            const toUrl = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;
            const [got, withFonts, without] = await Promise.all([pixels(png), pixels(toUrl(svg)),
                pixels(toUrl(svg.replace(/<defs><style>[\s\S]*?<\/style><\/defs>/, '')))]);
            const differ = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.some((v, i) => v !== b[i]);
            return { asWithFonts: !differ(got, withFonts), asWithout: !differ(got, without) };
        }, { png, svg });
        expect(same).toEqual({ asWithFonts: true, asWithout: false });
    });

    test('the width choice caps the card on screen and in the poster: narrow 240, medium 320, wide 400 (U02)', async ({ page }) => {
        await setup(page, LONG_PLACE);
        expect((await cardWidths(page)).widths).toEqual([320, 320, 320]);
        const posterWidths = async () => [...(await posterSvg(page)).matchAll(/<rect x="-?[\d.]+" y="-?[\d.]+" width="(\d+)" height="\d+" rx="8"/g)]
            .map(m => Number(m[1]));
        const choose = async (label: string, width: number) => {
            await page.evaluate(() => window.Strom.UI.showSettingsDialog());
            const segment = page.locator('#card-fields-settings .card-look-width');
            await expect(segment).toHaveAttribute('role', 'group');
            await segment.getByRole('button', { name: label, exact: true }).click();
            await expect(segment.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
            await expect(segment.locator('[aria-pressed="true"]')).toHaveCount(1);
            await expect.poll(async () => {
                const { widths, layout } = await cardWidths(page);
                return [...new Set(widths), layout];
            }).toEqual([width, width]);
            // The preview states the drawn card's size.
            await expect(page.locator('.card-preview-size')).toHaveText(`card ${width} × 107 px`);
            await page.keyboard.press('Escape');
            await expect(page.locator('#settings-modal')).not.toBeVisible();
            expect(await page.evaluate(() => window.Strom.SettingsManager.getCardFields().widthCap)).toBe(width);
            expect(await posterWidths()).toEqual([width, width, width]);
            await page.keyboard.press('Escape');
            // The place still too long for the widest card is cut and says itself in full.
            const anna = await lineCells(page, 'Anna');
            expect(anna[0]).toMatchObject({ placeClipped: true, placeTitle: LONG_PLACE });
        };
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await expect(page.locator('#card-fields-settings .card-look-width [aria-pressed="true"]')).toHaveText('Medium');
        await expect(page.locator('#card-fields-settings .card-look-scope')).toHaveText('Applies to the diagram and image export on this device.');
        await page.keyboard.press('Escape');
        await choose('Narrow', 240);
        await choose('Wide', 400);
        await choose('Medium', 320);
    });

    test('phone 360: the appearance segment spans the panel at 44px, a wide card\'s preview is scaled to it, nothing scrolls sideways (U02)', async ({ page }) => {
        await setup(page, LONG_PLACE, 360);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const segment = page.locator('#card-fields-settings .card-look-width');
        await segment.getByRole('button', { name: 'Wide', exact: true }).click();
        await expect.poll(async () => (await cardWidths(page)).layout).toBe(400);
        await expect(page.locator('.card-preview-size')).toHaveText('card 400 × 107 px');
        // The label above its segment, the segment across the panel, every button a thumb high.
        const label = await page.locator('#card-fields-settings .card-look-label').first().boundingBox();
        const seg = await segment.boundingBox();
        const grid = await page.locator('#card-fields-settings .card-look-grid').boundingBox();
        expect(label!.y + label!.height).toBeLessThanOrEqual(seg!.y + 0.5);
        expect(Math.abs(seg!.width - grid!.width)).toBeLessThan(1);
        for (const b of await segment.locator('.segment-btn').all()) expect(Math.round((await b.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
        // The detail length segment the same: across the panel, a thumb high, its words inside their buttons.
        const lengths = page.locator('#card-fields-settings .card-look-lines');
        expect(Math.abs((await lengths.boundingBox())!.width - grid!.width)).toBeLessThan(1);
        for (const b of await lengths.locator('.segment-btn').all()) {
            expect(Math.round((await b.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
            expect(await b.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        // The 400px preview card shrinks to the panel, in a box of its scaled height.
        await expect.poll(() => page.evaluate(() => {
            const box = document.querySelector<HTMLElement>('#card-preview-settings .card-signals-preview')!;
            const cardEl = box.querySelector<HTMLElement>('.person-card')!;
            const b = box.getBoundingClientRect(), c = cardEl.getBoundingClientRect();
            const pad = parseFloat(getComputedStyle(box).paddingLeft);
            return {
                scaled: c.width < cardEl.offsetWidth - 1,
                inside: c.left >= b.left + pad - 0.5 && c.right <= b.right - pad + 0.5,
                noEmptySpace: Math.abs(b.height - 2 * parseFloat(getComputedStyle(box).paddingTop) - c.height) < 1,
                noScroll: box.scrollWidth <= box.clientWidth,
            };
        })).toEqual({ scaled: true, inside: true, noEmptySpace: true, noScroll: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
        expect(await page.locator('#settings-modal .modal').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });

    test('phone 360: the same width rule, no page scroll', async ({ page }) => {
        await setup(page, MEDIUM_PLACE, 360);
        const { widths, layout } = await cardWidths(page);
        expect(new Set(widths).size).toBe(1);
        expect(widths[0]).toBeGreaterThan(200);
        expect(widths[0] % 4).toBe(0);
        expect(layout).toBe(widths[0]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    });
});

/** A cause of death that fits one row of the place column. */
const CAUSE = 'náhlé zapálení mozkových blan';

/** Per line of a card: its rows as drawn (text, position in the card, cut by its box), the place's title. */
async function lineRows(page: Page, first: string) {
    return card(page, first).locator('.card-line').evaluateAll(lines => lines.map(line => {
        const cardEl = line.closest('.person-card') as HTMLElement;
        const c = cardEl.getBoundingClientRect();
        const scale = c.width / cardEl.offsetWidth;
        const place = line.querySelector('.card-line-place');
        return {
            wrapped: line.classList.contains('card-line--rows'),
            title: place?.getAttribute('title') ?? null,
            bottom: (line.getBoundingClientRect().bottom - c.top) / scale,
            rows: [...line.querySelectorAll<HTMLElement>('.card-line-row')].map(r => {
                const b = r.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(r);
                return {
                    text: r.textContent ?? '',
                    cause: r.classList.contains('card-line-row--cause'),
                    x: Math.round((b.left - c.left) / scale),
                    top: Math.round((b.top - c.top) / scale),
                    clipped: range.getBoundingClientRect().width > b.width + 0.01 * scale,
                    nowrap: getComputedStyle(r).whiteSpace === 'nowrap',
                    color: getComputedStyle(r).color,
                    placeColor: getComputedStyle(place!).color,
                };
            }),
        };
    }));
}

type Lines = Awaited<ReturnType<typeof lineRows>>;
/** A card's height for its rows: 56, 17px a row, 3px between details. */
const heightFor = (lines: Lines) => 56 + 17 * lines.reduce((n, l) => n + Math.max(1, l.rows.length), 0) + 3 * (lines.length - 1);

/** Where the couple's partner line runs, from the top of the cards, and the "+ partner" pill's middle. */
async function partnerLine(page: Page): Promise<{ line: number; pill: number | null }> {
    return page.evaluate(() => {
        const r = window.Strom.TreeRenderer as unknown as {
            spouseLines: { y: number; person1Id: string }[]; positions: Map<string, { y: number }>;
        };
        const sl = r.spouseLines[0];
        const cardEl = document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${sl.person1Id}"]`)!;
        const pill = cardEl.querySelector<HTMLElement>('.edge-right-center');
        const c = cardEl.getBoundingClientRect();
        const scale = c.width / cardEl.offsetWidth;
        const p = pill?.getBoundingClientRect();
        return { line: sl.y - r.positions.get(sl.person1Id)!.y, pill: p ? Math.round(((p.top + p.bottom) / 2 - c.top) / scale) : null };
    });
}

test.describe('details that wrap (U02)', () => {
    test('whole (the default) and one height: a long place wraps in its column, the cause takes a row of its own, nothing is cut, every card is as tall as the tallest', async ({ page }) => {
        await setup(page, LONG_PLACE, 1440, undefined, { cause: true, height: 'view' }, CAUSE);
        expect(await page.evaluate(() => window.Strom.SettingsManager.getCardFields().lines)).toBe(0);
        const { widths, heights, layoutHeight } = await cardWidths(page);
        expect(widths).toEqual([320, 320, 320]);
        const [anna, jan, marie] = [await lineRows(page, 'Anna'), await lineRows(page, 'Jan'), await lineRows(page, 'Marie')];
        // Anna's birth place: rows in the place column, 17px apart, the whole text, each row drawn as it is.
        const birth = anna[0];
        expect(birth.wrapped).toBe(true);
        expect(birth.rows.length).toBeGreaterThan(1);
        expect(birth.rows.map(r => r.text).join(' ')).toBe(LONG_PLACE);
        birth.rows.forEach((r, i) => expect(r.top - birth.rows[0].top).toBe(17 * i));
        // Jan's death: the place, then the cause on a row of its own, no " · ".
        expect(jan[1].rows.map(r => [r.text, r.cause])).toEqual([['Brno', false], [CAUSE, true]]);
        const all = [...anna, ...jan, ...marie];
        // Every row starts at the one place column of the view (T05), nothing is cut, no tooltip.
        expect(new Set(all.flatMap(l => l.rows.map(r => r.x))).size).toBe(1);
        for (const l of all) {
            expect(l.title).toBeNull();
            for (const r of l.rows) expect(r).toMatchObject({ clipped: false, nowrap: true });
            for (const r of l.rows) expect(r.text).not.toContain('…');
        }
        // One height for the view (V1): the tallest card's rows.
        const tallest = Math.max(heightFor(anna), heightFor(jan), heightFor(marie));
        expect(tallest).toBe(heightFor(anna));
        expect(tallest).toBeGreaterThan(107);
        expect(new Set(heights)).toEqual(new Set([tallest]));
        expect(layoutHeight).toBe(tallest);
        expect(anna[anna.length - 1].bottom).toBeLessThanOrEqual(tallest);
        // The card grew: the partner line and the "+ partner" pill stay at the header, 25px from the top.
        expect(await partnerLine(page)).toEqual({ line: 25, pill: 25 });
        // The rows take the place's colour, in the light and the dark theme.
        const colors = async () => (await lineRows(page, 'Anna'))[0].rows.map(r => [r.color, r.placeColor]);
        const light = await colors();
        await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
        const dark = await colors();
        for (const [row, place] of [...light, ...dark]) expect(row).toBe(place);
        expect(dark[0][0]).not.toBe(light[0][0]);
    });

    test('two rows: no third row is drawn, the second ends in "…" and the title says the whole place', async ({ page }) => {
        await setup(page, LONGER_PLACE, 1440, undefined, { lines: 2, height: 'view' });
        const anna = await lineRows(page, 'Anna');
        const rows = anna[0].rows;
        expect(rows).toHaveLength(2);
        expect(rows[0].text.endsWith('…')).toBe(false);
        expect(rows[1].text.endsWith('…')).toBe(true);
        expect(LONGER_PLACE.startsWith(`${rows[0].text} ${rows[1].text.slice(0, -1)}`.trimEnd())).toBe(true);
        expect(anna[0].title).toBe(LONGER_PLACE);
        for (const r of rows) expect(r.clipped).toBe(false);
        // Lines that fit carry no title; the view is as tall as Anna's card.
        const jan = await lineRows(page, 'Jan');
        expect([...jan, anna[1]].every(l => l.title === null && l.rows.length === 1)).toBe(true);
        const { heights } = await cardWidths(page);
        expect(new Set(heights)).toEqual(new Set([heightFor(anna)]));
        expect(heights[0]).toBe(56 + 17 * 3 + 3);
        expect(await partnerLine(page)).toEqual({ line: 25, pill: 25 });
    });

    test('one row and one height: the card of before, 56 + 17 a detail, the partner line in its middle', async ({ page }) => {
        await setup(page, LONG_PLACE);
        const { heights, layoutHeight } = await cardWidths(page);
        // Three details on: 107px for everybody, also for Marie with two lines.
        expect(heights).toEqual([107, 107, 107]);
        expect(layoutHeight).toBe(107);
        await expect(page.locator('#tree-canvas .card-line--rows, #tree-canvas .card-lines--rows')).toHaveCount(0);
        expect(await partnerLine(page)).toEqual({ line: 53.5, pill: 54 });
    });

    test('the detail length segment re-draws the view: 1 line, 2 lines, Full', async ({ page }) => {
        await setup(page, LONG_PLACE, 1440, undefined, { cause: true, height: 'view' }, CAUSE);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const segment = page.locator('#card-fields-settings .card-look-lines');
        await expect(segment).toHaveAttribute('role', 'group');
        await expect(segment.locator('.segment-btn')).toHaveText(['1 line', '2 lines', 'Full']);
        await expect(segment.locator('[aria-pressed="true"]')).toHaveText('Full');
        const heightOf = async () => (await cardWidths(page)).layoutHeight;
        const full = await heightOf();
        await segment.getByRole('button', { name: '1 line', exact: true }).click();
        await expect(segment.getByRole('button', { name: '1 line', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(heightOf).toBe(107);
        await expect(page.locator('.card-preview-size')).toHaveText('card 320 × 107 px');
        expect(await page.evaluate(() => window.Strom.SettingsManager.getCardFields().lines)).toBe(1);
        await segment.getByRole('button', { name: '2 lines', exact: true }).click();
        await expect.poll(heightOf).toBe(56 + 17 * 3 + 3);
        await segment.getByRole('button', { name: 'Full', exact: true }).click();
        await expect.poll(heightOf).toBe(full);
        await expect(segment.locator('[aria-pressed="true"]')).toHaveCount(1);
    });

    test('the image export draws the same rows and the same height as the screen, the partner line at the header', async ({ page }) => {
        await setup(page, LONGER_PLACE, 1440, undefined, { cause: true }, CAUSE);
        const dom = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')].map(c => ({
            name: c.querySelector('.name-text')!.textContent ?? '',
            height: c.offsetHeight,
            rows: [...c.querySelectorAll('.card-line-row')].map(r => r.textContent ?? ''),
        })));
        expect(dom.some(c => c.rows.length > 3)).toBe(true);
        const svg = await posterSvg(page);
        const { cards } = await renderStandalone(page, svg);
        expect(cards).toHaveLength(dom.length);
        for (const d of dom) {
            const c = cards.find(x => x.name?.text === d.name)!;
            expect(c, d.name).toBeTruthy();
            expect(c.height, d.name).toBe(d.height);
            // One text a row, top to bottom, the same rows.
            const places = c.lines.filter(l => l.kind === 'place').sort((a, b) => a.y - b.y);
            expect(places.map(p => p.text), d.name).toEqual(d.rows);
            expect(new Set(places.map(p => p.y)).size).toBe(d.rows.length);
            for (const p of places) expect(p.right).toBeLessThanOrEqual(c.right - 12 + 0.5);
        }
        expect(svg).not.toContain('…');
        // The couple's line 25px below the top of their cards.
        const spouseY = Number(/<g class="spouse-lines">\s*<line x1="[\d.-]+" y1="([\d.-]+)"/.exec(svg)![1]);
        const tops = [...svg.matchAll(/<rect x="-?[\d.]+" y="(-?[\d.]+)" width="\d+" height="\d+" rx="8"/g)].map(m => Number(m[1]));
        expect(tops.some(t => Math.abs(t + 25 - spouseY) < 0.05)).toBe(true);
    });
});

/** Marie's birth is a range of whole dates (GEDCOM BET … AND …): a long date with the whole date shown. */
function gedLongDate(place: string): string {
    return [
        '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I1@ INDI', '1 NAME Jan /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE 15 JUN 1862', '2 PLAC Horní Lhota',
        '1 DEAT', '2 DATE 3 FEB 1919', '2 PLAC Brno', '1 FAMS @F1@',
        '0 @I2@ INDI', '1 NAME Marie /Dvořáková/', '1 SEX F',
        '1 BIRT', '2 DATE BET 22 NOV 1868 AND 28 DEC 1869', '2 PLAC ' + place,
        '1 DEAT', '2 DATE 12 MAR 1931', '2 PLAC Brno', '1 FAMS @F1@',
        '0 @I3@ INDI', '1 NAME Anna /Vlková/', '1 SEX F',
        '1 BIRT', '2 DATE 5 SEP 1890', '2 PLAC Dolní Lhota', '1 FAMC @F1@',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@',
        '0 TRLR',
    ].join('\n');
}

const RANGE_DATE = '22 Nov 1868–28 Dec 1869';

/**
 * The widest of the ordinary dates (English, whole dates: src/card-fields.ts
 * cardDateReferences) in the card's date font: every real day and month (no
 * leading zero), an estimate of a year, a range of years, the year, the year
 * written with the widest digit (the cap of the date column, N15/N25).
 */
async function referenceWidth(page: Page): Promise<number> {
    return page.evaluate(() => {
        const width = (t: string) => {
            const el = document.createElement('span');
            el.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font: 500 12px var(--font-sans); font-variant-numeric: tabular-nums;';
            el.textContent = t;
            document.body.appendChild(el);
            const w = el.getBoundingClientRect().width;
            el.remove();
            return w;
        };
        const digit = [...'0123456789'].reduce((a, b) => width(b) > width(a) ? b : a);
        const y = digit.repeat(4);
        const refs = ['c. Y', 'before Y', 'after Y', 'Y–Y', 'Y'];
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        for (let m = 1; m <= 12; m++) {
            refs.push(`${months[m - 1]} Y`);
            for (let d = 1; d <= new Date(Date.UTC(1888, m, 0)).getUTCDate(); d++) refs.push(`${d} ${months[m - 1]} Y`);
        }
        return Math.max(...refs.map(t => Math.ceil(width(t.split('Y').join(y)))));
    });
}

/** Every line of the view: its date and place boxes in its card (unscaled), its rows, its classes and titles. */
async function viewLines(page: Page) {
    return page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card .card-line')].map(line => {
        const cardEl = line.closest('.person-card') as HTMLElement;
        const c = cardEl.getBoundingClientRect();
        const scale = c.width / cardEl.offsetWidth;
        const rel = (el: Element) => {
            const b = el.getBoundingClientRect();
            return { left: (b.left - c.left) / scale, right: (b.right - c.left) / scale, top: (b.top - c.top) / scale };
        };
        const date = line.querySelector<HTMLElement>('.card-line-date');
        const place = line.querySelector<HTMLElement>('.card-line-place');
        const rest = line.querySelector<HTMLElement>('.card-line-rest');
        // The first text the place column draws: the one-row place, or its first row.
        const first = line.querySelector('.card-line-row') ?? rest;
        return {
            name: cardEl.querySelector('.name-text')?.textContent ?? '',
            long: line.classList.contains('card-line--longdate'),
            date: date ? { text: date.textContent ?? '', ...rel(date), cut: date.scrollWidth > date.clientWidth + 0.5, title: date.getAttribute('title') } : null,
            place: first ? rel(first) : null,
            rows: [...line.querySelectorAll('.card-line-row')].map(r => r.textContent ?? ''),
            title: (rest ?? place)?.getAttribute('title') ?? null,
            restCut: rest ? (() => {
                const range = document.createRange();
                range.selectNodeContents(rest);
                return range.getBoundingClientRect().width > rest.getBoundingClientRect().width + 0.01 * scale;
            })() : false,
        };
    }));
}

test.describe('a long date (U02)', () => {
    for (const [mode, fields] of [
        ['whole', { fullDate: true, lines: 0, height: 'view' }],
        ['two rows', { fullDate: true, lines: 2, height: 'view' }],
        ['one row', { fullDate: true, lines: 1, height: 'view' }],
    ] as const) {
        test(`${mode}: the range of whole dates does not widen the date column; it is drawn whole and the poster draws the same`, async ({ page }) => {
            await setupGed(page, gedLongDate(LONG_PLACE), 'Marie', 1440, fields);
            const dateCol = await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--card-date-col')));
            const ref = await referenceWidth(page);
            expect(dateCol).toBeGreaterThan(0);
            expect(dateCol).toBeLessThanOrEqual(ref);
            const lines = await viewLines(page);
            const long = lines.filter(l => l.long);
            expect(long).toHaveLength(1);
            const range = long[0];
            expect(range.name).toBe('Marie Dvořáková');
            // The date whole: not cut, no title, wider than the column it does not widen.
            expect(range.date).toMatchObject({ text: RANGE_DATE, cut: false, title: null });
            expect(range.date!.right - range.date!.left).toBeGreaterThan(dateCol + 6);
            // Every ordinary place starts at one x: the date column's end, 6px.
            const normal = lines.filter(l => !l.long && l.place);
            const xs = new Set(normal.map(l => Math.round(l.place!.left)));
            expect(xs.size).toBe(1);
            const placeX = [...xs][0];
            expect(placeX).toBe(Math.round(13 + 17 + dateCol + 6));
            if (mode === 'one row') {
                // On the date's row, 6px after the date, shortened with its title.
                expect(range.place!.top).toBeCloseTo(range.date!.top, 0);
                expect(range.place!.left).toBeCloseTo(range.date!.right + 6, 0);
                expect(range.restCut).toBe(true);
                expect(range.title).toBe(LONG_PLACE);
            } else {
                // The first row is the date's; the place starts under it in the place column.
                expect(Math.round(range.place!.left)).toBe(placeX);
                expect(range.place!.top - range.date!.top).toBeCloseTo(17, 0);
                if (mode === 'whole') {
                    expect(range.rows.join(' ')).toBe(LONG_PLACE);
                    expect(range.title).toBeNull();
                } else {
                    expect(range.rows).toHaveLength(1);
                    expect(range.rows[0].endsWith('…')).toBe(true);
                    expect(range.title).toBe(LONG_PLACE);
                }
                // The card is as tall as the date's row and the place's rows.
                const height = await card(page, 'Marie').evaluate(el => (el as HTMLElement).offsetHeight);
                const rowsOf = (l: typeof lines[number]) => (l.long ? 1 : 0) + Math.max(1, l.rows.length);
                const marie = lines.filter(l => l.name === 'Marie Dvořáková');
                const own = 56 + 17 * marie.reduce((n, l) => n + rowsOf(l), 0) + 3 * (marie.length - 1);
                expect(height).toBeGreaterThanOrEqual(own);
            }

            // The poster: the same date whole, the place where the screen has it.
            const { cards } = await renderStandalone(page, await posterSvg(page));
            const marieCard = cards.find(c => c.name?.text === 'Marie Dvořáková')!;
            expect(marieCard).toBeTruthy();
            const date = marieCard.lines.find(l => l.kind === 'date' && l.text === RANGE_DATE)!;
            expect(date).toBeTruthy();
            const places = marieCard.lines.filter(l => l.kind === 'place' && l.y >= date.y && l.y < date.y + 17 * 6)
                .sort((a, b) => a.y - b.y);
            const firstPlace = places[0];
            if (mode === 'one row') {
                expect(firstPlace.y).toBe(date.y);
                expect(firstPlace.left - date.right).toBeCloseTo(6, 0);
                expect(firstPlace.text.endsWith('…')).toBe(true);
                // The poster's content starts 12px into the card, the screen's 13px (its 1px border).
                expect(firstPlace.left - marieCard.left).toBeCloseTo(range.place!.left - 1, 0);
            } else {
                expect(firstPlace.y - date.y).toBeCloseTo(17, 1);
                expect(firstPlace.left - marieCard.left).toBeCloseTo(12 + 17 + dateCol + 6, 0);
                expect(places.slice(0, range.rows.length).map(p => p.text)).toEqual(range.rows);
            }
            // Ordinary places of every card at the screen's one x.
            for (const c of cards) {
                for (const { date: d, place } of rows(c.lines)) {
                    if (d && place && d.text !== RANGE_DATE) expect(place.left - (c.left + 12 + 17)).toBeCloseTo(dateCol + 6, 0);
                }
            }
        });
    }
});

/**
 * Ordinary dates written with wider digits than "1888" (the card font's digits
 * are not all equally wide) and one range of whole dates (Anna's birth).
 */
function gedWideDigits(): string {
    return [
        '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I0@ INDI', '1 NAME Josef /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE ABT 1755', '2 PLAC Brno',
        '1 DEAT', '2 DATE 20 OCT 1800', '2 PLAC Brno', '1 FAMS @F0@',
        '0 @I1@ INDI', '1 NAME Jan /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE ABT 1790', '2 PLAC Brno',
        '1 DEAT', '2 DATE 11 NOV 1869', '2 PLAC Brno', '1 FAMC @F0@', '1 FAMS @F1@',
        '0 @I2@ INDI', '1 NAME Marie /Dvořáková/', '1 SEX F',
        '1 BIRT', '2 DATE 11 NOV 1811', '2 PLAC Brno',
        '1 DEAT', '2 DATE ABT 1909', '2 PLAC Brno', '1 FAMS @F1@',
        '0 @I3@ INDI', '1 NAME Anna /Vlková/', '1 SEX F',
        '1 BIRT', '2 DATE BET 22 NOV 1830 AND 28 DEC 1831', '2 PLAC Brno',
        '1 DEAT', '2 DATE 30 NOV 1900', '2 PLAC Brno', '1 FAMC @F1@',
        '0 @F0@ FAM', '1 HUSB @I0@', '1 CHIL @I1@',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@',
        '0 TRLR',
    ].join('\n');
}

test.describe('the date column cap and the digits (N15)', () => {
    for (const fullDate of [true, false]) {
        test(`${fullDate ? 'whole dates' : 'years'}: an ordinary date with wide digits stays on one row with its place in cs, en and de; a range of whole dates stays long`, async ({ page }) => {
            await setupGed(page, gedWideDigits(), 'Jan', 1440, { fullDate, height: 'content' });
            for (const [lang, word, yearWord] of [['cs', 'kolem', 'kolem'], ['en', 'about', 'c.'], ['de', 'um', 'um']] as const) {
                // An estimate of a year in words: "about 1755" with whole dates, en "c. 1755" with years (spec 178 §17).
                const about = `${fullDate ? word : yearWord} `;
                await page.evaluate(l => window.Strom.UI.setLanguage(l), lang);
                await expect.poll(() => viewLines(page).then(ls => ls.some(l => l.date?.text.startsWith(about)))).toBe(true);
                await expect.poll(() => cardBoxesMatchLayout(page)).toBe(true);
                const lines = await viewLines(page);
                const dated = lines.filter(l => l.date);
                expect(dated.map(l => l.date!.text).filter(t => t.startsWith(about + '17') || t.startsWith(about + '19'))).toHaveLength(3);
                // Only the range of whole dates is long (with years only it is a range of years, an ordinary date).
                const long = lines.filter(l => l.long);
                expect(long.map(l => l.name), lang).toEqual(fullDate ? ['Anna Vlková'] : []);
                const dateCol = await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--card-date-col')));
                for (const l of dated.filter(x => !x.long)) {
                    // The place on the date's row, in the one place column.
                    expect(l.place!.top, `${lang} ${l.date!.text}`).toBeCloseTo(l.date!.top, 0);
                    expect(Math.round(l.place!.left), `${lang} ${l.date!.text}`).toBe(Math.round(13 + 17 + dateCol + 6));
                    expect(l.date!.right - l.date!.left).toBeLessThanOrEqual(dateCol + 0.01);
                }
                // Each card as tall as its details, one row each; Anna one row more for her long date.
                const heights = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')]
                    .map(c => [c.querySelector('.name-text')?.textContent?.trim() ?? '', c.offsetHeight])));
                const own = (n: number) => 56 + 17 * n + 3 * (n - 1);
                expect(heights, lang).toEqual({
                    'Josef Vlk': own(2), 'Jan Vlk': own(2), 'Marie Dvořáková': own(2),
                    'Anna Vlková': own(2) + (fullDate ? 17 : 0),
                });
                if (lang === 'cs') {
                    // The poster: the same rows and places, the same card heights.
                    const { cards } = await renderStandalone(page, await posterSvg(page));
                    expect(cards).toHaveLength(4);
                    for (const c of cards) {
                        expect(c.height, c.name?.text).toBe(heights[c.name!.text]);
                        for (const { date: d, place } of rows(c.lines)) {
                            if (!d || !place) continue;
                            expect(place.left - (c.left + 12 + 17), d.text).toBeCloseTo(dateCol + 6, 0);
                        }
                    }
                }
            }
        });
    }
});

/**
 * N15's ordinary dates with "about / before / after" a whole date beside
 * them (GEDCOM ABT / BEF / AFT with day, month and year), the narrowest such
 * date too ("AFT 1 JAN 1841").
 */
function gedQualifiedWhole(): string {
    return [
        '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
        '0 @I0@ INDI', '1 NAME Josef /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE ABT 1755', '2 PLAC Brno',
        '1 DEAT', '2 DATE 20 OCT 1800', '2 PLAC Brno', '1 FAMS @F0@',
        '0 @I1@ INDI', '1 NAME Jan /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE ABT 1790', '2 PLAC Brno',
        '1 DEAT', '2 DATE AFT 19 NOV 1862', '2 PLAC Brno', '1 FAMC @F0@', '1 FAMS @F1@',
        '0 @I2@ INDI', '1 NAME Marie /Dvořáková/', '1 SEX F',
        '1 BIRT', '2 DATE 11 NOV 1811', '2 PLAC Brno',
        '1 DEAT', '2 DATE ABT 1909', '2 PLAC Brno', '1 FAMS @F1@',
        '0 @I3@ INDI', '1 NAME Anna /Vlková/', '1 SEX F',
        '1 BIRT', '2 DATE ABT 12 MAR 1830', '2 PLAC Brno',
        '1 DEAT', '2 DATE BEF 25 JUL 1893', '2 PLAC Brno', '1 FAMC @F1@',
        '0 @I4@ INDI', '1 NAME Karel /Vlk/', '1 SEX M',
        '1 BIRT', '2 DATE AFT 1 JAN 1841', '2 PLAC Brno',
        '1 DEAT', '2 DATE 30 NOV 1900', '2 PLAC Brno', '1 FAMC @F1@',
        '0 @F0@ FAM', '1 HUSB @I0@', '1 CHIL @I1@',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@', '1 CHIL @I4@',
        '0 TRLR',
    ].join('\n');
}

test.describe('"about / before / after" a whole date is a long date (N25)', () => {
    test('in cs, en and de it takes its own row and never widens the date column; N15\'s dates stay ordinary; the poster draws the same', async ({ page }) => {
        await setupGed(page, gedQualifiedWhole(), 'Jan', 1440, { fullDate: true, height: 'content' });
        const words = { cs: ['kolem', 'před', 'po'], en: ['about', 'before', 'after'], de: ['um', 'vor', 'nach'] } as const;
        for (const lang of ['cs', 'en', 'de'] as const) {
            await page.evaluate(l => window.Strom.UI.setLanguage(l), lang);
            await expect.poll(() => viewLines(page).then(ls => ls.some(l => l.date?.text.startsWith(words[lang][0] + ' ')))).toBe(true);
            await expect.poll(() => cardBoxesMatchLayout(page)).toBe(true);
            const lines = await viewLines(page);
            const dated = lines.filter(l => l.date);
            expect(dated).toHaveLength(10);
            // A qualifier and a whole date (a day, a month, a year; English names the month): long. An estimate of a year: ordinary.
            const qualifiedWhole = (t: string) => words[lang].some(w => t.startsWith(w + ' ')) && /\d+\D+(\d+|[A-Z][a-z]{2})\D+\d{4}$/.test(t);
            const expectedLong = dated.filter(l => qualifiedWhole(l.date!.text)).map(l => l.date!.text);
            expect(expectedLong, lang).toHaveLength(4);
            expect(dated.filter(l => l.long).map(l => l.date!.text).sort(), lang).toEqual([...expectedLong].sort());
            const dateCol = await page.evaluate(() => parseFloat(getComputedStyle(document.body).getPropertyValue('--card-date-col')));
            // The column is the widest ordinary date of the view (none of the long ones widens it).
            const ordinary = dated.filter(l => !l.long);
            const widestOrdinary = Math.max(...ordinary.map(l => l.date!.right - l.date!.left));
            expect(dateCol, lang).toBeGreaterThanOrEqual(widestOrdinary - 0.01);
            expect(dateCol, lang).toBeLessThanOrEqual(Math.ceil(widestOrdinary + 0.01));
            for (const l of ordinary) {
                expect(l.place!.top, `${lang} ${l.date!.text}`).toBeCloseTo(l.date!.top, 0);
                expect(Math.round(l.place!.left), `${lang} ${l.date!.text}`).toBe(Math.round(13 + 17 + dateCol + 6));
            }
            for (const l of dated.filter(x => x.long)) {
                // The date's row alone, the place under it in the place column.
                expect(l.place!.top - l.date!.top, `${lang} ${l.date!.text}`).toBeCloseTo(17, 0);
                expect(Math.round(l.place!.left), `${lang} ${l.date!.text}`).toBe(Math.round(13 + 17 + dateCol + 6));
            }
            // Each card: its two details, one row more for each long date.
            const heights = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')]
                .map(c => [c.querySelector('.name-text')?.textContent?.trim() ?? '', c.offsetHeight])));
            const own = (longs: number) => 56 + 17 * 2 + 3 + 17 * longs;
            expect(heights, lang).toEqual({
                'Josef Vlk': own(0), 'Jan Vlk': own(1), 'Marie Dvořáková': own(0), 'Anna Vlková': own(2), 'Karel Vlk': own(1),
            });
            // The poster: the same heights, the long dates on their own row, every place at the screen's x.
            const { cards } = await renderStandalone(page, await posterSvg(page));
            expect(cards).toHaveLength(5);
            for (const c of cards) {
                expect(c.height, `${lang} ${c.name?.text}`).toBe(heights[c.name!.text]);
                for (const d of c.lines.filter(l => l.kind === 'date')) {
                    const place = c.lines.filter(l => l.kind === 'place' && l.y >= d.y).sort((a, b) => a.y - b.y)[0];
                    expect(place.y - d.y, `${lang} ${d.text}`).toBeCloseTo(expectedLong.includes(d.text) ? 17 : 0, 1);
                    expect(place.left - (c.left + 12 + 17), `${lang} ${d.text}`).toBeCloseTo(dateCol + 6, 0);
                }
            }
            await page.keyboard.press('Escape');
        }
    });
});

test.describe('avatar initials (U02)', () => {
    test('a word that does not start with a letter gives no initial; with none at all the avatar shows "?"', async ({ page }) => {
        const content = [
            '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
            '0 @I1@ INDI', '1 NAME František /[?]an[?]rlík/', '1 SEX M', '1 FAMS @F1@',
            '0 @I2@ INDI', '1 NAME ? /Nováková/', '1 SEX F', '1 FAMS @F1@',
            '0 @I3@ INDI', '1 NAME [?] /…/', '1 SEX F', '1 FAMC @F1@',
            '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@',
            '0 TRLR',
        ].join('\n');
        await setupGed(page, content, 'František');
        const initials = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')]
            .map(c => [c.querySelector('.name-text')?.textContent?.trim() ?? '', c.querySelector('.avatar-initials')?.textContent ?? ''])));
        const shown = await initials();
        expect(Object.values(shown).sort()).toEqual(['?', 'F', 'N']);
        // The poster's avatars the same.
        const svg = await posterSvg(page);
        const drawn = [...svg.matchAll(/<text [^>]*text-anchor="middle" font-size="11" font-weight="600"[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).sort();
        expect(drawn).toEqual(['?', 'F', 'N']);
    });
});

/** Marks style: a detail without a date starts in the date column, as the age does, no empty column before it (T36). */
test.describe('a detail without a date (T36)', () => {
    for (const lines of [1, 0] as const) {
        test(`the place starts where the dates do (${lines === 1 ? 'one row' : 'whole'})`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 900 });
            await seedSetting(page, 'cardDensity', 'custom');
            await seedSetting(page, 'cardFields', { on: ['age', 'birth', 'marriage'], style: 'marks', lines, fullDate: true });
            await openApp(page);
            await page.evaluate(async () => {
                const P = (id: string, o: Record<string, unknown>) => ({ id, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...o });
                const persons = {
                    j: P('j', { firstName: 'Jan', lastName: 'Junek', birthDate: '1977-05-09', partnerships: ['u'] }),
                    e: P('e', { firstName: 'Eva', lastName: 'Junková', gender: 'female', birthDate: '1979', partnerships: ['u'] }),
                };
                const partnerships = { u: { id: 'u', person1Id: 'j', person2Id: 'e', childIds: [], status: 'married', startPlace: 'Průhonice, Dendrologická zahrada' } };
                await window.Strom.DataManager.importAsNewTree({ persons, partnerships } as never, 'Junkovi');
                window.Strom.TreeRenderer.setFocus('j' as never);
            });
            const jan = card(page, 'Jan');
            await expect(jan.locator('.card-line--marriage')).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            await expect.poll(() => cardBoxesMatchLayout(page)).toBe(true);
            const x = (sel: string) => jan.locator(sel).evaluate(el => Math.round(el.getBoundingClientRect().left));
            const dateX = await x('.card-line--birth .card-line-date');
            await expect(jan.locator('.card-line--marriage .card-line-date')).toHaveCount(0);
            expect(await x('.card-line--marriage .card-line-place')).toBe(dateX);
            expect(await x('.card-line--age .card-line-place')).toBe(dateX);
            // The mark stays in its column.
            expect(await x('.card-line--marriage .card-line-mark')).toBe(await x('.card-line--birth .card-line-mark'));
            await expect(jan.locator('.card-line--marriage')).toContainText('Průhonice, Dendrologická zahrada');
        });
    }
});
