import { describe, it, expect } from 'vitest';
import { bookReference, bookUrl, entryDateLine, sameBookReference, nextImage, imageNumberInUrl, urlForImage, makeOtherPage } from '../source-page.js';

describe('another page of the same book', () => {
    it('keeps the book of a reference, without its page', () => {
        expect(bookReference('Voss, Ministerialbok 1820–1835, s. 112')).toBe('Voss, Ministerialbok 1820–1835, s. ');
        expect(bookReference('Matrika N 1784–1820, fol. 12v')).toBe('Matrika N 1784–1820, fol. ');
        expect(bookReference('Taufbuch 3 Seite 7')).toBe('Taufbuch 3 Seite ');
        expect(bookReference('Register, p. 12–13')).toBe('Register, p. ');
    });

    it('nothing when it is only a page or no page is seen', () => {
        expect(bookReference('s. 113')).toBe('');
        expect(bookReference('Ministerialbok 1820–1835')).toBe('');
        expect(bookReference('')).toBe('');
    });

    it('a line with only a recording date belongs to the entry', () => {
        expect(entryDateLine('Zapsáno: 20 MAR 1825')).toBe(true);
        expect(entryDateLine('Recorded 1825-03-20')).toBe(true);
        expect(entryDateLine('eingetragen am 20. 3. 1825')).toBe(true);
        expect(entryDateLine('Kniha je poškozená, 1825 chybí')).toBe(false);
        expect(entryDateLine('Farní úřad Voss')).toBe(false);
    });
});

describe('another entry from the same book: the reference without the entry', () => {
    const cut = (ref: string) => sameBookReference(ref);

    it('leaves out the entry number and its date (cs, en, de, pl)', () => {
        expect(cut('kn. 704, sn. 88, str. 169, 6. zápis (21./22. 2. 1755)')).toEqual({ reference: 'kn. 704, sn. 88, str. 169', whole: false });
        expect(cut('kn. 704, sn. 88, str. 169, zápis č. 6')).toEqual({ reference: 'kn. 704, sn. 88, str. 169', whole: false });
        expect(cut('Register 12, image 88, p. 169, entry 6 (21/22 Feb 1755)')).toEqual({ reference: 'Register 12, image 88, p. 169', whole: false });
        expect(cut('Register 12, p. 169, 6th entry')).toEqual({ reference: 'Register 12, p. 169', whole: false });
        expect(cut('Taufbuch 3, Bild 88, S. 169, 6. Eintrag (21./22. 2. 1755)')).toEqual({ reference: 'Taufbuch 3, Bild 88, S. 169', whole: false });
        expect(cut('Taufbuch 3, S. 169, Eintrag Nr. 6')).toEqual({ reference: 'Taufbuch 3, S. 169', whole: false });
        expect(cut('Księga 3, skan 88, s. 169, wpis 6 (21/22.02.1755)')).toEqual({ reference: 'Księga 3, skan 88, s. 169', whole: false });
        expect(cut('Księga 3, s. 169, 2. wpis')).toEqual({ reference: 'Księga 3, s. 169', whole: false });
        expect(cut('pag. 228, 2. zápis')).toEqual({ reference: 'pag. 228', whole: false });
    });

    it('keeps the book after the entry, its separators and a bracket with a comma', () => {
        expect(cut('kn. 704, 6. zápis, sn. 88')).toEqual({ reference: 'kn. 704, sn. 88', whole: false });
        expect(cut('kn. 704; str. 169; 6. zápis; 21. 2. 1755')).toEqual({ reference: 'kn. 704; str. 169', whole: false });
        expect(cut('kn. Velkohrádek 12, oddaní fol. 31 (sn. 64, pravá), 1. zápis května (3. na straně)'))
            .toEqual({ reference: 'kn. Velkohrádek 12, oddaní fol. 31 (sn. 64, pravá)', whole: false });
        // An entry written in decomposed letters (NFD) is recognized too.
        expect(cut('kn. 704, 6. zápis'.normalize('NFD'))).toEqual({ reference: 'kn. 704', whole: false });
    });

    it('a shape not recognized stays whole, to be checked by hand', () => {
        expect(cut('Týnec 17')).toEqual({ reference: 'Týnec 17', whole: true });
        expect(cut('kn. 704 str. 169 šestý zápis')).toEqual({ reference: 'kn. 704 str. 169 šestý zápis', whole: true });
        expect(cut('Zápisy 1750–1760, str. 3')).toEqual({ reference: 'Zápisy 1750–1760, str. 3', whole: true });
        expect(cut('Matrika N 1784–1820, fol. 12v')).toEqual({ reference: 'Matrika N 1784–1820, fol. 12v', whole: true });
        // Only the entry: nothing of the book would stay.
        expect(cut('6. zápis (21. 2. 1755)')).toEqual({ reference: '6. zápis (21. 2. 1755)', whole: true });
        expect(cut('')).toEqual({ reference: '', whole: true });
    });
});

describe('the book\'s link for another page', () => {
    it('leaves out the image of the entry, wherever the link names it', () => {
        expect(bookUrl('https://archiv.example/matriky/voss-n/48', '48')).toBe('https://archiv.example/matriky/voss-n/');
        expect(bookUrl('https://archiv.example/matriky/voss-n/48/', '48')).toBe('https://archiv.example/matriky/voss-n/');
        expect(bookUrl('https://archiv.example/book/01-005/?pg=48', '48')).toBe('https://archiv.example/book/01-005/');
        expect(bookUrl('https://archiv.example/view/10467?lang=cs&strana=048', '48')).toBe('https://archiv.example/view/10467?lang=cs');
        expect(bookUrl('https://archiv.example/view/10467#page=57', '57–58')).toBe('https://archiv.example/view/10467');
    });

    it('a link that does not show the image, or no image known: kept as it is', () => {
        expect(bookUrl('https://archiv.example/matriky/voss-n', '48')).toBe('https://archiv.example/matriky/voss-n');
        expect(bookUrl('https://archiv.example/view/10467/', '48')).toBe('https://archiv.example/view/10467/');
        expect(bookUrl('https://archiv.example/matriky/voss-n/48', undefined)).toBe('https://archiv.example/matriky/voss-n/48');
        expect(bookUrl('not a link 48', '48')).toBe('not a link 48');
        expect(bookUrl(undefined, '48')).toBeUndefined();
    });
});

describe('another page: the next image and the link that follows it (spec 178 §6)', () => {
    it('the image + 1 when it is a plain number, as many digits as it had', () => {
        expect(nextImage('48')).toBe('49');
        expect(nextImage(' 9 ')).toBe('10');
        expect(nextImage('048')).toBe('049');
        expect(nextImage('099')).toBe('100');
        expect(nextImage('48v')).toBeNull();
        expect(nextImage('57–58')).toBeNull();
        expect(nextImage('')).toBeNull();
        expect(nextImage(undefined)).toBeNull();
    });

    it('a link ending with the image ("/48", "=48", "_048") takes the new number, its digits kept', () => {
        expect(urlForImage('https://example.org/matrika/lindvik-n/48', '48', '49')).toBe('https://example.org/matrika/lindvik-n/49');
        expect(urlForImage('https://example.org/matrika/lindvik-n/48/', '48', '49')).toBe('https://example.org/matrika/lindvik-n/49/');
        expect(urlForImage('https://example.org/view?book=7&pg=48', '48', '52')).toBe('https://example.org/view?book=7&pg=52');
        expect(urlForImage('https://example.org/scans/img_048', '48', '49')).toBe('https://example.org/scans/img_049');
        expect(urlForImage('https://example.org/scans/img_048', '048', '100')).toBe('https://example.org/scans/img_100');
        expect(imageNumberInUrl('https://example.org/scans/img_048', '48')).toBe('048');
    });

    it('a link without the number, or with another number at its end, is not changed', () => {
        expect(urlForImage('https://example.org/matrika/lindvik-n', '48', '49')).toBeNull();
        expect(urlForImage('https://example.org/matrika/lindvik-n/1848', '48', '49')).toBeNull();
        expect(urlForImage('https://example.org/view?pg=48&lang=cs', '48', '49')).toBeNull();
        expect(urlForImage('https://example.org/matrika/12', '48', '49')).toBeNull();
        expect(urlForImage('https://example.org/matrika/48', undefined, '49')).toBeNull();
        expect(urlForImage('https://example.org/matrika/48', '48', '')).toBeNull();
        expect(urlForImage('https://example.org/matrika/48', '48', '49v')).toBeNull();
        expect(urlForImage(undefined, '48', '49')).toBeNull();
    });

    it('makeOtherPage: the book with the next image and its link; the entry\'s page, transcript and refn left out', () => {
        const book = {
            id: 's1', title: 'Birth – Velimír Ostrovid, 1851', repository: 'Parish archive Ostrovidov', callNumber: 'Register N 1845–1860',
            folio: '45', image: '48', url: 'https://example.org/register/lindvik-n/48', transcript: 'Anno 1851', refn: 'S1', quality: 3,
            note: 'Register N\nRecorded 1851-03-02',
        };
        expect(makeOtherPage(book, { title: 'Birth – Vendula Ostrovidová, 1855', image: '49' })).toEqual({
            title: 'Birth – Vendula Ostrovidová, 1855', repository: 'Parish archive Ostrovidov', callNumber: 'Register N 1845–1860',
            url: 'https://example.org/register/lindvik-n/49', image: '49', note: 'Register N', quality: 3,
        });
        // No next image: the link without the entry's image, as before.
        expect(makeOtherPage(book, { title: 'x' }).url).toBe('https://example.org/register/lindvik-n/');
        expect(makeOtherPage({ ...book, url: 'https://example.org/register/lindvik-n' }, { title: 'x', image: '49' }).url)
            .toBe('https://example.org/register/lindvik-n');
    });
});
