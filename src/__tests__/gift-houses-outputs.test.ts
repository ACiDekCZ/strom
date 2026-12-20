/**
 * Houses in the gift (spec 145 T8, T10; Milan 1 Dec 2026): the package's switch "Stories of
 * houses with living people" (off by default, remembered), the book's Houses chapter by the book dialog's default
 * (the research's done house), "Without photos – smaller" taking the pictures of houses and towns out with no gap
 * left (no web picture, no cut of the map, the location in words). Fictional houses (helpers/house-book-fixture.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseId, PersonId, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { parseGiftMemory } from '../gift-memory.js';
import { giftMergeOwn } from '../gift-batch.js';
import { buildGiftPackage, type GiftPackageEnv } from '../gift-package.js';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';
import { HOUSE_ID, HOUSE_NOW, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const STORY = 'Grunt na návsi založil Svatobor Prouzal.';
const HOUSE_IMG = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Belokamen_16.jpg';
const TOWN_IMG = 'https://upload.wikimedia.org/wikipedia/commons/c/cd/Belokamen_naves.jpg';

/** čp. 16 as the research has it: done, its story naming the living Bohuslava (P0005), the house's and the town's pictures. */
function research(state: HouseResearch['state'] = 'done'): HouseResearch {
    const r = houseResearch();
    r.state = state;
    r.story = { status: 'final', text: STORY, facts: [], sources: [], people: [{ id: 'P0001', died: true }, { id: 'P0005', died: false }] };
    r.look = { text: 'Zděné stavení se sedlovou střechou.', images: [{ url: HOUSE_IMG, license: 'CC BY-SA 4.0', credit: 'Ilsa Merta' }] };
    r.town = {
        text: 'Ves Bělokamen.', passed: [], manual: [], archiveOnly: [], maps: [], unknown: [],
        pictures: [{ id: 'p1', url: TOWN_IMG, license: 'CC BY 4.0', credit: 'Ilsa Merta', shows: 'Náves' }],
    };
    return r;
}

function settings(extra: Partial<GiftSettings> = {}): GiftSettings {
    return {
        cut: { recipients: ['bohuslava' as PersonId], depth: 'all', branches: {} }, privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), app: false, fan: false, gedcom: false, pages: true, book: true },
        photos: true, fan: defaultGiftFan(), cards: 'detailed',
        letter: { lang: 'en', motif: 'none', salutation: 'Dear', message: 'For [name].', signature: 'Aunt', date: '2026-12-20' },
        ...extra,
    };
}

interface Made { files: { path: string; text: string }[]; shotsAsked: number; embedded: number }

async function make(s: GiftSettings, env: Partial<GiftPackageEnv> = {}, r: HouseResearch | null = research(), data: StromData = houseTree()): Promise<Made> {
    let shotsAsked = 0;
    let embedded = 0;
    const shot = { view: 'today', label: 'Today', src: 'data:image/png;base64,TODAYCUT', width: 600, height: 300, attribution: 'OSM' };
    const result = await buildGiftPackage({
        data, settings: s, treeName: 'Prouzal',
        env: {
            now: HOUSE_NOW, pause: async () => {},
            book: { parts: { houses: true } },
            houseResearch: async () => (r ? new Map([[HOUSE_ID as HouseId, r]]) : null),
            houseShots: async () => { shotsAsked++; return new Map([[HOUSE_ID as HouseId, { today: shot, layers: [] }]]); },
            embedWeb: async (html) => { embedded++; return html; },
            ...env,
        },
    });
    const files = readZipEntries(await blobBytes(result.blob)).map(e => ({ path: e.path, text: new TextDecoder().decode(e.data) }));
    return { files, shotsAsked, embedded };
}

const bookOf = (m: Made) => m.files.find(f => f.text.includes('class="book-')) ?? null;
const housePageOf = (m: Made) => m.files.find(f => f.text.includes(`data-house="${HOUSE_ID}"`)) ?? null;

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(HOUSE_NOW); });
afterEach(() => { vi.useRealTimers(); });

describe('A. the gift\'s switch "Stories of houses with living people" (spec 145 T8)', () => {
    it('off by default: a story naming a living person stays out of the pages and the book; on: in both', async () => {
        const off = await make(settings());
        expect(housePageOf(off), 'the house page').toBeTruthy();
        expect(bookOf(off)!.text).toContain('id="book-houses"');
        for (const f of off.files) expect(f.text.includes(STORY), f.path).toBe(false);
        const on = await make(settings({ houseStoriesLiving: true }));
        expect(housePageOf(on)!.text).toContain(STORY);
        expect(bookOf(on)!.text).toContain(STORY);
    });

    it('remembered for the recipients (only a boolean), kept by a batch\'s row', () => {
        const stored = JSON.parse(JSON.stringify({ lastAt: '2026-12-01T10:00:00Z', settings: settings({ houseStoriesLiving: true }), cutSize: 9 }));
        expect(parseGiftMemory(stored, ['bohuslava' as PersonId])!.settings.houseStoriesLiving).toBe(true);
        stored.settings.houseStoriesLiving = 'yes';
        expect(parseGiftMemory(stored, ['bohuslava' as PersonId])!.settings.houseStoriesLiving).toBeUndefined();
        expect(giftMergeOwn(settings({ houseStoriesLiving: true }), undefined, ['vratislav' as PersonId], 'Dear').houseStoriesLiving).toBe(true);
    });
});

describe('B. the gift\'s book: the Houses chapter by the book dialog\'s default (spec 030 K7.3)', () => {
    it('not remembered: on when the research has done the house\'s history, off otherwise; remembered off stays off', async () => {
        const chapter = (m: Made) => bookOf(m)!.text.includes('id="book-houses"');
        expect(chapter(await make(settings(), { book: {} }))).toBe(true);
        expect(chapter(await make(settings(), { book: { parts: {} } }, research('running')))).toBe(false);
        expect(chapter(await make(settings(), { book: {} }, null))).toBe(false);
        expect(chapter(await make(settings(), { book: { parts: { houses: false } } }))).toBe(false);
    });
});

describe('D. "Without photos – smaller": no picture of a house or a town, no gap (spec 145 T8)', () => {
    /** Each picture of a house, a town or a cut of the map, by its markup. */
    const PICTURES = /<img[^>]*class="(?:hp-img|book-house-img|hmap-shot-img|book-house-map-img)/;

    it('with photos: the house\'s and the town\'s pictures and the cut of the map (the control)', async () => {
        const m = await make(settings());
        expect(m.shotsAsked).toBe(1);
        expect(housePageOf(m)!.text).toMatch(PICTURES);
        expect(housePageOf(m)!.text).toContain('TODAYCUT');
        expect(bookOf(m)!.text).toContain('class="book-house-img"');
        expect(bookOf(m)!.text).toContain('class="book-house-map-img"');
    });

    it('without: no cut asked for, nothing embedded, no <img> of a house or a town, no empty box or heading; the location in words', async () => {
        const m = await make(settings({ photos: false }));
        expect(m.shotsAsked).toBe(0);
        expect(m.embedded).toBe(0);
        for (const f of m.files) {
            expect(f.text, f.path).not.toMatch(PICTURES);
            expect(f.text, f.path).not.toContain('TODAYCUT');
            expect(f.text, f.path).not.toContain('class="hp-figs hp-figs--img"');
            expect(f.text, f.path).not.toContain('class="hmap-shots');
            // No empty figure, no figure of a picture without its words, no heading left without its body.
            expect(f.text, f.path).not.toMatch(/<figure[^>]*>\s*<\/figure>/);
            expect(f.text, f.path).not.toMatch(/<figure[^>]*>\s*<figcaption>\s*<\/figcaption>/);
            expect(f.text, f.path).not.toMatch(/<h3 class="hp-h3">[^<]*<\/h3>\s*(?:<h3|<\/section|<\/div>\s*<\/section)/);
            expect(f.text, f.path).not.toMatch(/<div class="book-sub">[^<]*<\/div>\s*(?:<div class="book-sub"|<h3|<\/section)/);
        }
        const page = housePageOf(m)!.text;
        // The pictures as their captions with a link (the "Web photos" off look), the location in words.
        expect(page).toContain(TOWN_IMG);
        expect(page).toContain('49.5000° N, 15.2000° E');
        const book = bookOf(m)!.text;
        expect(book).toContain('id="book-houses"');
        expect(book).toContain('book-house-fig--link');
        expect(book).toContain('book-house-map--words');
        expect(book).toContain('49.5000° N, 15.2000° E');
    });

    it('without photos the locations still follow their own switch (Hide: none in words either)', async () => {
        const m = await make(settings({ photos: false, houseLocations: false }));
        for (const f of m.files) expect(f.text.includes('49.5000° N'), f.path).toBe(false);
    });
});

describe('E. the house\'s portrait and the research\'s stored picture (spec 145 T14 §8, D6)', () => {
    const SHA = 'c3'.repeat(32);
    const PORTRAIT = 'data:image/jpeg;base64,UE9SVFJBSVQ=';
    const SOURCE = 'https://commons.wikimedia.org/wiki/File:Belokamen_16.jpg';
    const withPortrait = (): StromData => {
        const d = houseTree();
        d.houses = { ...(d.houses ?? {}), [HOUSE_ID]: { ...(d.houses?.[HOUSE_ID as HouseId] ?? {}), portrait: PORTRAIT, portraitSource: {
            by: 'auto', from: { kind: 'research', file: 'I0007', sha: SHA }, region: { x: 0, y: 0, w: 1, h: 1 },
            credit: 'Archiv Brodek', license: 'CC BY-SA 4.0', source: SOURCE,
        } } };
        return d;
    };
    const withStored = (): HouseResearch => {
        const r = research();
        r.look = { text: 'Zděné stavení.', images: [{ url: SOURCE, license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', file: 'I0007', sha: SHA, house: true, taken: true }] };
        return r;
    };
    const asked: string[][] = [];
    const stored: Partial<GiftPackageEnv> = {
        houseStoredPictures: async (r) => {
            const shas = [...r.values()].flatMap(x => (x.look?.images ?? []).map(im => im.sha ?? '')).filter(Boolean);
            asked.push(shas);
            return new Map([[SHA, 'data:image/jpeg;base64,U1RPUkVE']]);
        },
    };
    beforeEach(() => { asked.length = 0; });

    it('with photos: the portrait in the house page and the book, the stored picture from the bridge in both', async () => {
        const m = await make(settings(), stored, withStored(), withPortrait());
        expect(asked).toEqual([[SHA]]);
        const page = housePageOf(m)!.text;
        expect(page).toContain('class="pp-portrait"');
        expect(page).toContain(PORTRAIT);
        expect(page).toContain('src="data:image/jpeg;base64,U1RPUkVE"');
        const book = bookOf(m)!.text;
        expect(book).toContain('class="book-photo book-house-portrait"');
        expect(book).toContain('class="book-house-img book-house-img--stored" src="data:image/jpeg;base64,U1RPUkVE"');
    });

    it('"Without photos – smaller": no portrait anywhere, the stored picture not read, its caption with the link', async () => {
        const m = await make(settings({ photos: false }), stored, withStored(), withPortrait());
        expect(asked).toEqual([]);
        for (const f of m.files) {
            expect(f.text, f.path).not.toContain(PORTRAIT);
            expect(f.text, f.path).not.toContain('U1RPUkVE');
            expect(f.text, f.path).not.toContain('class="pp-portrait"');
            expect(f.text, f.path).not.toContain('class="book-photo book-house-portrait"');
        }
        expect(housePageOf(m)!.text).toMatch(/<figure class="hp-fig hp-fig--stored"><figcaption>Archiv Brodek · CC BY-SA 4\.0 · <a href="https:\/\/commons\.wikimedia\.org/);
        expect(bookOf(m)!.text).toContain('book-house-fig--link');
    });

    it('"Web photos in outputs" off: the portrait stays (photos on), the stored picture not read', async () => {
        const m = await make(settings(), { ...stored, webPhotos: false }, withStored(), withPortrait());
        expect(asked).toEqual([]);
        expect(housePageOf(m)!.text).toContain('class="pp-portrait"');
        expect(bookOf(m)!.text).toContain('class="book-photo book-house-portrait"');
        for (const f of m.files) expect(f.text, f.path).not.toContain('U1RPUkVE');
    });
});

describe('F. the cover page\'s card "House gallery" (1220)', () => {
    const PORTRAIT = 'data:image/jpeg;base64,R0FMTEVSWQ==';
    const withPortrait = (): StromData => {
        const d = houseTree();
        d.houses = { ...(d.houses ?? {}), [HOUSE_ID]: { ...(d.houses?.[HOUSE_ID as HouseId] ?? {}), portrait: PORTRAIT, portraitSource: {
            by: 'auto', from: { kind: 'research', file: 'I0007', sha: 'd4'.repeat(32) }, region: { x: 0, y: 0, w: 1, h: 1 },
            credit: 'Archiv Brodek', license: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Belokamen_16.jpg',
        } } };
        return d;
    };
    const startOf = (m: Made) => m.files.find(f => f.text.includes('class="sp-card gl-card')) ?? null;
    const cardsOf = (m: Made) => [...startOf(m)!.text.matchAll(/<a class="sp-card gl-card[^"]*" href="([^"]+)"><span class="sp-card-t">([^<]+)</g)]
        .map(x => ({ href: decodeURIComponent(x[1]), title: x[2] }));

    it('right after the family pages, the houses it shows, straight to the gallery\'s page in the package', async () => {
        const m = await make(settings(), {}, research(), withPortrait());
        const cards = cardsOf(m);
        expect(cards.map(c => c.title)).toEqual(['Family pages', 'House gallery', 'Family book']);
        const gallery = cards[1].href;
        const page = m.files.find(f => f.path.endsWith(`/${gallery}`) || f.path === gallery);
        expect(page, gallery).toBeTruthy();
        expect(page!.text).toContain('sp-page--housesGallery');
        expect(page!.text).toContain(`data-house="${HOUSE_ID}"`);
        expect(startOf(m)!.text).toContain('<span class="sp-card-m">1 house</span>');
    });

    it('in the letter\'s language (de)', async () => {
        const s = settings();
        const m = await make({ ...s, letter: { ...s.letter, lang: 'de' } }, {}, research(), withPortrait());
        expect(cardsOf(m).map(c => c.title)).toContain('Häusergalerie');
        expect(startOf(m)!.text).toContain('<span class="sp-card-m">1 Haus</span>');
    });

    it('none without a house portrait, without photos or without the family pages', async () => {
        const titles = async (s: GiftSettings, d: StromData) => cardsOf(await make(s, {}, research(), d)).map(c => c.title);
        expect(await titles(settings(), houseTree())).not.toContain('House gallery');
        expect(await titles(settings({ photos: false }), withPortrait())).not.toContain('House gallery');
        const s = settings();
        expect(await titles({ ...s, parts: { ...s.parts, pages: false } }, withPortrait())).toEqual(['Family book']);
    });
});
