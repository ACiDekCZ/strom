/**
 * The Houses chapter of the family book (spec 030 §8, K7.3): the part's
 * availability (a house of the book's people with its history done or above
 * the threshold) and its default (on when the tree has a house with its
 * history done), the index of houses only with the chapter (a book of a
 * house keeps it, K1.3), and the chapter as outputs show a house (§10): the
 * introduction, the house's heading, its name after the farm, its timeline,
 * holders and residents with the research's sources as notes — never the
 * living's name, the years of people of the last ~100 years, the sensitive
 * event, the stranger of today or the location.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseId, PersonId, StromData } from '../types.js';
import {
    applyBookPreset, bookHouseDefaults, bookPartAvailability, bookPresetOf, defaultBookOptions, defaultBookParts, effectiveBookParts,
    estimateBook, type BookSelectionSpec,
} from '../book-options.js';
import { buildFamilyBook } from '../book.js';
import { bookOptionsFromMemory, loadBookMemory, saveBookMemory } from '../book-memory.js';
import type { HouseResearch } from '../house-bridge.js';
import { HOUSE_ID, HOUSE_NOW, LIVING_NAME, OLD_HOUSE_ID, SENSITIVE_TEXT, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const HOUSE: BookSelectionSpec = { kind: 'house', place: 'Bělokamen', house: 'čp. 16' };

/** A tree whose only house has one person once: below the threshold. */
function smallHouseTree(): StromData {
    const data = houseTree();
    for (const p of Object.values(data.persons)) {
        delete p.birthAddress;
        delete p.deathAddress;
        delete p.events;
    }
    for (const u of Object.values(data.partnerships)) delete u.address;
    delete data.houses;
    data.persons['svatobor' as PersonId].birthAddress = 'čp. 16';
    return data;
}

const withSources = (data: StromData): StromData => {
    data.sources = {
        s1: { id: 's1', title: 'Pozemková kniha Bělokamen 1820–1900', refn: 'S0001' },
        s3: { id: 's3', title: 'Gruntovní kniha Zálesí', refn: 'S0003' },
    } as unknown as StromData['sources'];
    return data;
};

describe('the Houses chapter: the part', () => {
    it('off by default and outside the presets; on by default when the tree has a house with its history done', () => {
        const opts = defaultBookOptions('cs');
        expect(opts.parts.houses).toBe(false);
        expect(bookPresetOf({ ...opts, parts: { ...opts.parts, houses: true } })).toBe('family');
        expect(applyBookPreset({ ...opts, parts: { ...opts.parts, houses: true } }, 'research').parts.houses).toBe(true);
        expect(bookHouseDefaults({})).toBe(false);
        expect(bookHouseDefaults({ finishedHouses: new Set() })).toBe(false);
        expect(bookHouseDefaults({ finishedHouses: new Set([HOUSE_ID as HouseId]) })).toBe(true);
        expect(defaultBookParts(true)).toMatchObject({ houses: true, houseIndex: true, index: true });
    });

    it('available with a house above the threshold, with how many houses and pages; the outline names it', () => {
        const data = houseTree();
        const opts = { ...defaultBookOptions('cs'), parts: { ...defaultBookOptions('cs').parts, houses: true } };
        const avail = bookPartAvailability(data, opts);
        expect(avail.houses.available).toBe(true);
        expect(avail.houses.note).toMatch(/^2 domy · asi \d+ stran?y?$/);
        expect(estimateBook(data, opts).outline).toContain('Domy');
        expect(estimateBook(data, defaultBookOptions('cs')).outline).not.toContain('Domy');
    });

    it('unavailable without a house with history or above the threshold, with the reason; a house done by the research is in', () => {
        const data = smallHouseTree();
        const opts = { ...defaultBookOptions('en'), parts: { ...defaultBookOptions('en').parts, houses: true, houseIndex: true } };
        const avail = bookPartAvailability(data, opts);
        expect(avail.houses).toEqual({ available: false, reason: 'The tree has no house with history or above the threshold.' });
        // The index of houses goes with the chapter.
        expect(avail.houseIndex).toEqual({ available: false, reason: 'Only with the Houses chapter.' });
        expect(buildFamilyBook(data, opts, { dateLabel: 'x', now: HOUSE_NOW })).not.toContain('id="book-houses"');
        const done = new Set([HOUSE_ID as HouseId]);
        expect(bookPartAvailability(data, opts, { finishedHouses: done }).houses.available).toBe(true);
        expect(effectiveBookParts(data, opts, { finishedHouses: done })).toMatchObject({ houses: true, houseIndex: true });
        expect(buildFamilyBook(data, opts, { dateLabel: 'x', now: HOUSE_NOW, finishedHouses: done })).toContain('id="book-houses"');
    });

    it('the memory: the house parts follow the tree while it could not have them; a choice made with them is kept', () => {
        const map = new Map<string, string>();
        const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
        const tree = { kind: 'tree' } as const;
        // Saved while the tree had no house for the chapter: not kept, so a house done later turns them on.
        saveBookMemory(storage, 't1', defaultBookOptions('cs'), { omitParts: ['houses', 'houseIndex'] });
        const memory = loadBookMemory(storage, 't1');
        expect(memory?.parts).not.toHaveProperty('houses');
        expect(bookOptionsFromMemory('cs', memory, tree, true).parts).toMatchObject({ houses: true, houseIndex: true });
        expect(bookOptionsFromMemory('cs', memory, tree, false).parts).toMatchObject({ houses: false, houseIndex: false });
        // Unticked while available: kept off.
        saveBookMemory(storage, 't1', { ...defaultBookOptions('cs'), parts: { ...defaultBookParts(true), houses: false } });
        expect(bookOptionsFromMemory('cs', loadBookMemory(storage, 't1'), tree, true).parts.houses).toBe(false);
    });

    it('a book of a house keeps its index of houses without the chapter (K1.3)', () => {
        const data = smallHouseTree();
        const opts = { ...defaultBookOptions('cs'), selection: HOUSE, parts: { ...defaultBookOptions('cs').parts, houseIndex: true } };
        expect(bookPartAvailability(data, opts).houseIndex.available).toBe(true);
    });
});

describe('the Houses chapter in the book: as outputs show a house', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(HOUSE_NOW); });
    afterEach(() => { vi.useRealTimers(); });

    const book = (data: StromData, privacy: 'full' | 'initials', selection: BookSelectionSpec = { kind: 'tree' }): string =>
        buildFamilyBook(data, {
            ...defaultBookOptions('cs'), selection, privacy,
            parts: { ...defaultBookOptions('cs').parts, houses: true },
        }, { dateLabel: 'x', now: HOUSE_NOW, houseResearch: h => (h.id === HOUSE_ID ? houseResearch() : null) });
    const chapter = (html: string): string => {
        const at = html.indexOf('id="book-houses"');
        expect(at).toBeGreaterThan(0);
        return html.slice(at, html.indexOf('</section>', at));
    };

    it('the introduction, each house with its heading, timeline, holders and residents, the sources as notes; in the contents', () => {
        const html = book(withSources(houseTree()), 'full');
        const ch = chapter(html);
        expect(ch).toContain('Domy, ve kterých rod žil aspoň dvě generace nebo třicet let.');
        expect(ch).toContain('<h3>Bělokamen čp.\u00a016</h3>');
        expect(ch).toContain('<h3>Mlýnkovice čp.\u00a03</h3>');
        expect(ch).toContain('<em>U Prouzalů</em>');
        expect(ch).toContain('Časová osa');
        expect(ch).toContain('Stavení postaveno po rozdělení gruntu<sup class="book-house-fn-mark">1</sup>');
        expect(ch).toContain('Držitelé');
        expect(ch).toContain('Svatobor Prouzal');
        expect(ch).toContain('dědictví');
        expect(ch).toContain('Obyvatelé');
        expect(ch).toContain('hospodář');
        expect(ch).toContain('Pozemková kniha Bělokamen 1820–1900');
        expect(ch).toContain('Gruntovní kniha Zálesí');
        expect(ch).toContain('Zajímavosti:');
        // The contents and the side list name it.
        expect(html).toContain('<a href="#book-houses">Domy</a>');
        expect(html).toContain('href="#book-houses"');
    });

    it('a name off the tree in italics, one sentence under the first table; no number of the house page (spec 145 T33, T34 §5)', () => {
        const ch = chapter(book(withSources(houseTree()), 'full'));
        const h16 = ch.slice(ch.indexOf('Bělokamen čp.\u00a016'), ch.indexOf('Mlýnkovice čp.\u00a03'));
        expect(h16).toContain('<td><i>Radegunda Prouzalová</i>');
        expect(h16).not.toContain('<i>Svatobor');
        expect(h16.match(/Jména kurzívou nejsou v rodokmenu\./g)).toHaveLength(1);
        // Under the residents' table, where the italics are (the holders' table above has none).
        expect(h16.indexOf('Jména kurzívou')).toBeGreaterThan(h16.lastIndexOf('</table>'));
        expect(h16.indexOf('Jména kurzívou')).toBeGreaterThan(h16.indexOf('<i>Radegunda'));
        expect(ch).not.toContain('mimo strom');
        // The book numbers its own notes: nothing of the house page's numbers.
        for (const cls of ['hp-cite', 'hp-src-', 'hp-sr-n', 'hp-row-']) expect(ch).not.toContain(cls);
    });

    it('the sentence on the italics once in the chapter, under the first table with a name off the tree (1221)', () => {
        const SENT = /Jména kurzívou nejsou v rodokmenu\./g;
        // Na Mlýnku čp. 3 with its own holder and resident off the tree.
        const mill = (holderOff: boolean): HouseResearch => ({
            ...houseResearch(), id: 'A0002', key: OLD_HOUSE_ID, place: { key: 'mlynkovice', id: 'L0002', name: 'Mlýnkovice' }, house: '3',
            name: 'Na Mlýnku', persons: ['P0001'], years: { from: 1790, to: 1890 }, timeline: [], sensitive: [],
            holders: [
                ...(holderOff ? [{ id: 'm1', name: 'Drahobor Mlýnkovský', from: '1790', to: '1844', sources: [] }] : []),
                { id: 'm2', name: 'Svatobor Prouzal', person: 'P0001', from: '1844', to: '1890', sources: [] },
            ],
            residents: [{ id: 'm3', name: 'Vlastislava Mlýnkovská', role: 'farmer', from: '1790', to: '1840', sources: [] }],
        });
        const run = (of: (id: string) => HouseResearch | null): { ch: string; h16: string; h3: string } => {
            const ch = chapter(buildFamilyBook(withSources(houseTree()), {
                ...defaultBookOptions('cs'), selection: { kind: 'tree' }, privacy: 'full',
                parts: { ...defaultBookOptions('cs').parts, houses: true },
            }, { dateLabel: 'x', now: HOUSE_NOW, houseResearch: h => of(h.id) }));
            const at3 = ch.indexOf('Mlýnkovice čp.\u00a03');
            expect(at3).toBeGreaterThan(0);
            return { ch, h16: ch.slice(ch.indexOf('Bělokamen čp.\u00a016'), at3), h3: ch.slice(at3) };
        };

        // Two houses with names off the tree: once, in the first (under its residents' table), none in the second.
        const both = run(id => (id === HOUSE_ID ? houseResearch() : id === OLD_HOUSE_ID ? mill(true) : null));
        expect(both.h3).toContain('<i>Drahobor Mlýnkovský</i>');
        expect(both.h3).toContain('<i>Vlastislava Mlýnkovská</i>');
        expect(both.ch.match(SENT)).toHaveLength(1);
        expect(both.h16.match(SENT)).toHaveLength(1);
        expect(both.h3).not.toMatch(SENT);

        // The first house without a name off the tree: the sentence goes to the second, under its holders' table.
        const second = run(id => (id === OLD_HOUSE_ID ? mill(true) : null));
        expect(second.h16).not.toContain('book-house-table');
        expect(second.ch.match(SENT)).toHaveLength(1);
        const at = second.h3.search(SENT);
        expect(at).toBeGreaterThan(second.h3.indexOf('</table>'));
        expect(at).toBeLessThan(second.h3.lastIndexOf('<table'));

        // Only the residents' table has one: under it.
        const residents = run(id => (id === OLD_HOUSE_ID ? mill(false) : null));
        expect(residents.ch.match(SENT)).toHaveLength(1);
        expect(residents.h3.search(SENT)).toBeGreaterThan(residents.h3.lastIndexOf('</table>'));

        // No name off the tree anywhere: no sentence.
        const none = run(id => (id === OLD_HOUSE_ID ? { ...mill(false), residents: [] } : null));
        expect(none.h3).toContain('book-house-table');
        expect(none.ch).not.toMatch(SENT);
    });

    it('nothing protected leaks: the living, the years of the last ~100 years, the sensitive event, the stranger, the location', () => {
        for (const privacy of ['initials', 'full'] as const) {
            const ch = chapter(book(withSources(houseTree()), privacy));
            // The living as the book's privacy names them (full data names them, as the index of houses does).
            if (privacy === 'initials') expect(ch).not.toContain(LIVING_NAME);
            expect(ch).not.toContain(SENSITIVE_TEXT);
            expect(ch).not.toContain('Kvido Stranný');
            expect(ch).not.toContain('Přestavba stodoly');
            for (const year of ['1926', '1950', '1962', '1970', '2001', '2015']) expect(ch).not.toContain(year);
            // One family's years end with the last record shown (1820–1920), not with the living's of 2015.
            expect(ch).toContain('Jedna rodina 100 let');
            // The location is not personal data (spec 145 T10): the house with people of those years has it too.
            expect(ch).toContain('49.5000° N, 15.2000° E');
            // The note says what is left out: the events of those years.
            expect(ch).toContain('Události po roce 1925 se v knize neuvádějí.');
            // Lubor (1890–1950) is of the last ~100 years: a holder by name only.
            expect(ch).toMatch(/Lubor Prouzal(<sup[^>]*>\d+<\/sup>)?<\/td><td><\/td>/);
        }
    });

    it('under privacy the house of the last ~100 years loses its name after the farm', () => {
        expect(chapter(book(houseTree(), 'initials'))).not.toContain('U Prouzalů');
        expect(chapter(book(houseTree(), 'full'))).toContain('U Prouzalů');
    });
});

describe('the Houses chapter: the house\'s portrait and the research\'s stored picture (spec 145 T14 §8, D6)', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(HOUSE_NOW); });
    afterEach(() => { vi.useRealTimers(); });

    const SHA = 'c3'.repeat(32);
    const PORTRAIT = 'data:image/jpeg;base64,UE9SVFJBSVQ=';
    const SOURCE = 'https://commons.wikimedia.org/wiki/File:Belokamen_16.jpg';
    const withPortrait = (): StromData => {
        const data = houseTree();
        data.houses = { ...(data.houses ?? {}), [HOUSE_ID]: { ...(data.houses?.[HOUSE_ID as HouseId] ?? {}), portrait: PORTRAIT, portraitSource: {
            by: 'auto', from: { kind: 'research', file: 'I0007', sha: SHA }, region: { x: 0, y: 0, w: 1, h: 1 },
            credit: 'Archiv Brodek', license: 'CC BY-SA 4.0', source: SOURCE,
        } } };
        return data;
    };
    /** čp. 16's look with the picture the research took over (and its address, not drawn twice). */
    const research = () => {
        const r = houseResearch();
        r.look = { text: 'Zděné stavení.', images: [
            { url: SOURCE, license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', file: 'I0007', sha: SHA, house: true, taken: true },
            { url: SOURCE, license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', house: true },
        ] };
        return r;
    };
    const book = (data: StromData, media: boolean, env: { webPhotos?: boolean; houseStoredPicture?: (sha: string) => string | null } = {}): string =>
        buildFamilyBook(data, {
            ...defaultBookOptions('cs'), privacy: 'full',
            parts: { ...defaultBookOptions('cs').parts, houses: true, media },
        }, { dateLabel: 'x', now: HOUSE_NOW, houseResearch: h => (h.id === HOUSE_ID ? research() : null), ...env });
    const house16 = (html: string): string => {
        const at = html.indexOf('<h3>Bělokamen čp.\u00a016</h3>');
        expect(at).toBeGreaterThan(0);
        return html.slice(at, html.indexOf('class="book-house-ch"', at));
    };

    it('the portrait right after the house\'s heading with "Record excerpts and photos", its source in its caption', () => {
        const h = house16(book(withPortrait(), true));
        expect(h.startsWith('<h3>Bělokamen čp.\u00a016</h3><figure class="book-photo book-house-portrait">'
            + `<img src="${PORTRAIT}" alt="Portrét domu"><figcaption>Archiv Brodek · CC BY-SA 4.0 · `
            + `<a href="${SOURCE}" target="_blank" rel="noopener noreferrer">Zdroj: commons.wikimedia.org ↗</a></figcaption></figure>`)).toBe(true);
        // Without the group: no portrait (the photos of the people go too).
        expect(book(withPortrait(), false)).not.toContain('class="book-photo book-house-portrait"');
        // A portrait of one's own: no caption.
        const own = withPortrait();
        own.houses![HOUSE_ID as HouseId]!.portraitSource = { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } };
        expect(house16(book(own, true))).toContain(`<figure class="book-photo book-house-portrait"><img src="${PORTRAIT}" alt="Portrét domu"></figure>`);
        // One for private use is not in the book; a view from above that may go takes its place (0101).
        const TOP = 'data:image/jpeg;base64,VE9Q';
        const from = { by: 'user' as const, from: { kind: 'own' as const }, region: { x: 0, y: 0, w: 1, h: 1 } };
        own.houses![HOUSE_ID as HouseId]!.portraitSource = { ...from, private: true };
        expect(house16(book(own, true))).not.toContain('book-house-portrait');
        Object.assign(own.houses![HOUSE_ID as HouseId]!, { topView: TOP, topViewSource: { ...from, view: 'map' } });
        expect(house16(book(own, true))).toContain(`<img src="${TOP}"`);
        own.houses![HOUSE_ID as HouseId]!.topViewSource!.private = true;
        expect(house16(book(own, true))).not.toContain('book-house-portrait');
    });

    it('the stored picture from the file read over the bridge, not its address, once; without it or with web photos off its caption with the link', () => {
        const stored = (sha: string) => (sha === SHA ? 'data:image/jpeg;base64,U1RPUkVE' : null);
        const on = house16(book(houseTree(), true, { houseStoredPicture: stored }));
        expect(on).toContain('<img class="book-house-img book-house-img--stored" src="data:image/jpeg;base64,U1RPUkVE" alt="">');
        expect(on).not.toContain('upload.wikimedia.org');
        expect(on).not.toContain('Special:FilePath');
        expect(on.split('Zdroj: commons.wikimedia.org ↗').length - 1).toBe(1);
        for (const html of [book(houseTree(), true), book(houseTree(), true, { webPhotos: false, houseStoredPicture: stored })]) {
            const h = house16(html);
            expect(h).not.toContain('U1RPUkVE');
            expect(h).not.toContain('<img class="book-house-img');
            expect(h).toContain('<figure class="book-house-fig book-house-fig--link"><figcaption><span class="book-house-fig-by">Archiv Brodek · CC BY-SA 4.0 · '
                + `<a href="${SOURCE}" target="_blank" rel="noopener noreferrer">Zdroj: commons.wikimedia.org ↗</a></span></figcaption></figure>`);
        }
    });
});
