/**
 * The family book's Materials (spec 166 C33): the people's own images and PDF
 * documents in their chapters, as the person page's gallery takes them, at
 * every detail; a part of its own after the photos and clippings, on by
 * default; a protected living person's files never in the book; the gift's
 * book inherits it. Invented data.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Attachment, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { setLanguage } from '../strings.js';
import { buildFamilyBook } from '../book.js';
import { BOOK_PART_KEYS, bookPartAvailability, defaultBookOptions, defaultBookParts, estimateBook, type BookOptions } from '../book-options.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, giftProtectedLivingIds, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import type { PrivacyMode } from '../privacy.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const ENV = { now: NOW, dateLabel: 'built 20 Nov 2026' };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF = 'data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PC9UeXBlIC9QYWdlPj4KZW5kb2JqCg==';
const id = (s: string) => s as PersonId;

function p(pid: string, first: string, last: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}
function u(uid: string, a: string, b: string, kids: string[], extra: Partial<Partnership> = {}): Partnership {
    return { id: uid as PartnershipId, person1Id: id(a), person2Id: id(b), status: 'married', childIds: kids.map(id), ...extra } as Partnership;
}
function file(fid: string, pid: string, name: string, mimeType: string, dataUrl: string, extra: Partial<Attachment> = {}): Attachment {
    return { id: fid, name, mimeType, dataUrl, sizeBytes: 70, places: [{ personId: id(pid) }], ...extra } as Attachment;
}

/**
 * Ermolaj Šalvějník (1850–1920) ⚭ 1878 Hyacinta; Ermolaj has the wedding's
 * announcement (an image), a deed of 1901 (a PDF) and a scan kept only as the
 * research's original. Their daughter Zbyslava (* 1984, living) ⚭ 2008 Kunibert
 * Kardamon (living); Zbyslava has her school certificate (an image) and a
 * contract (a PDF), Kunibert his diploma.
 */
function tree(): StromData {
    const persons = [
        p('e', 'Ermolaj', 'Šalvějník', 'male', { birthDate: '1850', deathDate: '1920', partnerships: [id('u1') as never], childIds: [id('z')] }),
        p('h', 'Hyacinta', 'Šalvějníková', 'female', { birthDate: '1855', deathDate: '1930', partnerships: [id('u1') as never], childIds: [id('z')] }),
        p('z', 'Zbyslava', 'Šalvějníková', 'female', { birthDate: '1984', parentIds: [id('e'), id('h')], partnerships: [id('u2') as never] }),
        p('k', 'Kunibert', 'Kardamon', 'male', { birthDate: '1982', partnerships: [id('u2') as never] }),
    ];
    const media = [
        file('m1', 'e', 'oznameni.png', 'image/png', PNG, { title: 'Ermolajův kozí rejstřík', date: '1878', kind: 'document' }),
        file('m2', 'e', 'predavaci-list-1901.pdf', 'application/pdf', PDF, { title: 'Soupis chmelnice u Pastvinky' , date: '1901' }),
        file('m3', 'e', 'velky-sken.tif', 'image/tiff', '', { originalOnly: true, original: { sha256: 'a'.repeat(64) } as never, title: 'Obří sken lučin' }),
        file('m4', 'z', 'vysvedceni.png', 'image/png', PNG, { title: 'Zbyslavin kvítkový herbář', date: '2002' }),
        file('m5', 'z', 'smlouva.pdf', 'application/pdf', PDF, { title: 'Zbyslavina úmluva o kozách', date: '2010' }),
        file('m6', 'k', 'diplom.png', 'image/png', PNG, { title: 'Diplom Kuniberta', date: '2005' }),
    ];
    return {
        version: 28,
        persons: Object.fromEntries(persons.map(x => [x.id, x])),
        partnerships: {
            u1: u('u1', 'e', 'h', ['z'], { startDate: '1878' }),
            u2: u('u2', 'k', 'z', [], { startDate: '2008' }),
        },
        sources: {},
        media: Object.fromEntries(media.map(m => [m.id, m])),
    } as unknown as StromData;
}

const book = (o: Partial<BookOptions> = {}): string => buildFamilyBook(tree(), { lang: 'cs', privacy: 'full', ...o }, ENV);
const personOf = (html: string, name: string): string => {
    const a = html.indexOf(`<h3>${name}`);
    return a < 0 ? '' : html.slice(a, html.indexOf('</section>', a));
};

beforeAll(() => setLanguage('cs'));
afterAll(() => setLanguage('cs'));

describe('the book\'s Materials (spec 166 C33)', () => {
    it('is a part after the photos and clippings, on by default', () => {
        expect(BOOK_PART_KEYS.indexOf('materials')).toBe(BOOK_PART_KEYS.indexOf('media') + 1);
        expect(defaultBookParts().materials).toBe(true);
        expect(defaultBookOptions('cs').parts.materials).toBe(true);
    });

    it('the person\'s images in a grid with kind, caption and year, the documents as names; not a file kept only as the original', () => {
        const e = personOf(book(), 'Ermolaj Šalvějník');
        expect(e).toContain('<div class="book-mats-block"><h4 class="book-sub">Obrázky a dokumenty</h4>');
        expect(e).toMatch(/<div class="book-mats"><figure class="book-mat book-mat--document"><img src="data:image\/png;base64,[^"]+" alt="Ermolajův kozí rejstřík">/);
        expect(e).toContain('<span class="pp-gal-cap">Ermolajův kozí rejstřík</span><span class="pp-gal-sub">1878</span>');
        expect(e).toMatch(/<ul class="book-docs"><li class="book-doc"><span class="book-doc-ic" aria-hidden="true">PDF<\/span><span class="book-doc-name">Soupis chmelnice u Pastvinky<\/span> <span class="book-doc-meta">PDF · 1 strana · 1901<\/span><\/li><\/ul>/);
        expect(e).not.toContain('Obří sken lučin');
        // Not a link to download: a printed book.
        expect(e).not.toContain('download=');
    });

    it('at every detail; the part off: none; the photos and clippings off: the materials still', () => {
        for (const detail of ['brief', 'normal', 'all'] as const) expect(personOf(book({ detail }), 'Ermolaj Šalvějník')).toContain('Ermolajův kozí rejstřík');
        const off = book({ parts: { ...defaultBookParts(), materials: false } });
        expect(off).not.toContain('class="book-mats-block"');
        expect(off).not.toContain('Ermolajův kozí rejstřík');
        const noPhotos = book({ parts: { ...defaultBookParts(), media: false } });
        expect(personOf(noPhotos, 'Ermolaj Šalvějník')).toContain('Ermolajův kozí rejstřík');
        expect(personOf(noPhotos, 'Ermolaj Šalvějník')).toContain('Soupis chmelnice u Pastvinky');
    });

    it('the print layout: a grid of three, a tile never split over two pages, two on a phone', () => {
        const html = book();
        expect(html).toMatch(/\.book-mats \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
        expect(html).toMatch(/\.book-mat \{[^}]*break-inside: avoid; page-break-inside: avoid;/);
        expect(html).toMatch(/@media \(max-width: 640px\) \{[^}]*?[\s\S]*?\.book-mats \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
    });

    it('availability: the selection\'s people without files have none, with the reason', () => {
        const opts = { ...defaultBookOptions('en') };
        expect(bookPartAvailability(tree(), opts).materials).toEqual({ available: true, reason: '' });
        const bare = tree();
        delete bare.media;
        expect(bookPartAvailability(bare, opts).materials).toEqual({ available: false, reason: 'The selection’s people have no images or documents.' });
        expect(bookPartAvailability(bare, { ...defaultBookOptions('cs') }).materials.reason).toBe('Lidé ve výběru nemají obrázky ani dokumenty.');
    });

    it('the estimate counts them', () => {
        const on = estimateBook(tree(), { ...defaultBookOptions('cs'), privacy: 'full' }, { now: NOW });
        const off = estimateBook(tree(), { ...defaultBookOptions('cs'), privacy: 'full', parts: { ...defaultBookParts(), materials: false } }, { now: NOW });
        expect(on.pages).toBeGreaterThanOrEqual(off.pages);
    });
});

describe('the Materials protect the living (spec 151)', () => {
    it('Full details: the living daughter\'s files too', () => {
        const html = book({ privacy: 'full' });
        expect(html).toContain('Zbyslavin kvítkový herbář');
        expect(html).toContain('Zbyslavina úmluva o kozách');
    });

    for (const privacy of ['initials', 'anonymous', 'omit'] as PrivacyMode[]) {
        it(`${privacy}: none of the living daughter\'s files, the dead father\'s all`, () => {
            const html = book({ privacy });
            expect(html).not.toContain('Zbyslavin kvítkový herbář');
            expect(html).not.toContain('Zbyslavina úmluva o kozách');
            expect(html).not.toContain('vysvedceni.png');
            expect(html).not.toContain('Diplom Kuniberta');
            expect(html).toContain('Ermolajův kozí rejstřík');
            expect(html).toContain('Soupis chmelnice u Pastvinky');
        });
    }
});

describe('the gift\'s book inherits the Materials (spec 166 C33)', () => {
    const settings = (photos: boolean): GiftSettings => ({
        cut: { recipients: [id('e')], depth: 'all', branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), app: false, fan: false, gedcom: false, pages: false },
        photos,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'cs', motif: 'none', salutation: 'Milý Ermolaji', message: 'Kniha.', signature: 'Teta', date: '2026-11-20' },
    });
    const bookOf = async (photos: boolean): Promise<string> => {
        const r = await buildGiftPackage({
            data: tree(), settings: settings(photos), treeName: 'Šalvějník',
            env: { now: NOW, cover: () => '<html></html>', png: async () => new Blob([]) },
        });
        const files = zipFiles(await blobBytes(r.blob));
        return new TextDecoder().decode([...files].find(([path]) => path.endsWith('/Kniha rodu.html'))![1]);
    };

    it('with photos: the dead father\'s files, the household\'s in full, never a protected living person\'s; without photos: none', { timeout: 20_000 }, async () => {
        // The package's rule: the recipient's household (his daughter) in full, the son-in-law protected.
        expect([...giftProtectedLivingIds(tree(), settings(true).cut, settings(true).privacy, 2026)]).toEqual(['k']);
        const html = await bookOf(true);
        expect(html).toContain('Ermolajův kozí rejstřík');
        expect(html).toContain('Soupis chmelnice u Pastvinky');
        expect(html).toContain('Zbyslavin kvítkový herbář');
        expect(html).not.toContain('Diplom Kuniberta');
        const lean = await bookOf(false);
        expect(lean).not.toContain('Ermolajův kozí rejstřík');
    });
});
