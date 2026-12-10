import { describe, it, expect } from 'vitest';
import type { PersonId, Source, StromData } from '../types.js';
import { imagePlus, siblingNamesList, siblingSourceOffer, siblingSourceRows, siblingSourceSeed } from '../sibling-sources.js';

const person = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, firstName: id, lastName: 'Ostrovid', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });

/** Hostivít's parents f + m; with f and his second wife w a half-brother; a cousin under another couple. */
function tree(): StromData {
    return {
        persons: {
            f: person('f', { childIds: ['h', 'a', 'b', 'c', 'half'] }),
            m: person('m', { gender: 'female', childIds: ['h', 'a', 'b', 'c'] }),
            w: person('w', { gender: 'female', childIds: ['half'] }),
            h: person('h', { parentIds: ['f', 'm'], birthDate: '1855', birthSourceIds: ['book'] }),
            a: person('a', { parentIds: ['f', 'm'], birthDate: '1862' }),
            b: person('b', { parentIds: ['f', 'm'], birthDate: '1851', birthSourceIds: ['other'] }),
            c: person('c', { parentIds: ['f', 'm'], birthDate: '1857' }),
            half: person('half', { parentIds: ['f', 'w'], birthDate: '1870' }),
            u: person('u', { childIds: ['cousin'] }),
            cousin: person('cousin', { parentIds: ['u'], birthDate: '1858' }),
        },
        partnerships: {},
    } as unknown as StromData;
}

describe('the siblings of the same book (spec 178 §7)', () => {
    it('both parents the same or one shared, by birth, whether the birth is cited', () => {
        const rows = siblingSourceRows(tree(), 'h' as PersonId);
        expect(rows).toEqual([
            { id: 'b', hasBirthSource: true },
            { id: 'c', hasBirthSource: false },
            { id: 'a', hasBirthSource: false },
            { id: 'half', hasBirthSource: false },
        ]);
        expect(siblingSourceOffer(rows)).toEqual({ without: 3, total: 4 });
    });

    it('a sibling that cannot be changed is left out; no parents, no siblings', () => {
        const rows = siblingSourceRows(tree(), 'h' as PersonId, id => id === 'half');
        expect(rows.map(r => r.id)).toEqual(['b', 'c', 'a']);
        expect(siblingSourceRows(tree(), 'f' as PersonId)).toEqual([]);
        expect(siblingSourceOffer([])).toEqual({ without: 0, total: 0 });
    });

    it('the images follow the book\'s one by one, the digits kept', () => {
        expect([1, 2, 3].map(k => imagePlus('49', k))).toEqual(['50', '51', '52']);
        expect(imagePlus('048', 2)).toBe('050');
        expect(imagePlus('099', 1)).toBe('100');
        expect(imagePlus('57–58', 1)).toBeNull();
        expect(imagePlus('', 1)).toBeNull();
        expect(imagePlus(undefined, 1)).toBeNull();
    });

    it('the names: a surname all share once at the end, otherwise whole', () => {
        expect(siblingNamesList([{ given: 'Ctislav', surname: 'Ostrovid' }, { given: 'Hostivít', surname: 'Ostrovid' }]))
            .toBe('Ctislav, Hostivít Ostrovid');
        expect(siblingNamesList([{ given: 'Ctislav', surname: 'Ostrovid' }])).toBe('Ctislav Ostrovid');
        expect(siblingNamesList([{ given: 'Ctislav', surname: 'Ostrovid' }, { given: 'Jarka', surname: 'Ostrovidová' }]))
            .toBe('Ctislav Ostrovid, Jarka Ostrovidová');
    });
});

describe('a sibling\'s source: another page of the book', () => {
    const book: Source = {
        id: 'book', title: 'Narození – Hostivít Ostrovid, 1855', repository: 'Farní archiv Lindvik', callNumber: 'Matrika N 1845–1860',
        folio: '46', image: '49', url: 'https://example.org/matrika/lindvik-n/49', quality: 3,
    };

    it('the archive, call number and the link with the sibling\'s image; the folio typed', () => {
        const seed = siblingSourceSeed(book, { title: 'Birth – Ctislav Ostrovid, 1857', folio: '47', image: '50', todoPage: 'add the page' });
        expect(seed).toEqual({
            title: 'Birth – Ctislav Ostrovid, 1857', repository: 'Farní archiv Lindvik', callNumber: 'Matrika N 1845–1860',
            folio: '47', image: '50', url: 'https://example.org/matrika/lindvik-n/50', quality: 3,
        });
    });

    it('without a folio the note says the page is to be added; an image typed as text leaves the link without one', () => {
        const seed = siblingSourceSeed({ ...book, note: 'Kniha poškozená.' }, { title: 'T', image: 'x', todoPage: 'add the page' });
        expect(seed.folio).toBeUndefined();
        expect(seed.note).toBe('Kniha poškozená.\nadd the page');
        expect(seed.url).toBe('https://example.org/matrika/lindvik-n/');
    });

    it('a book with its reference only: the page at the reference\'s end', () => {
        const old: Source = { id: 'old', title: 'Voss', reference: 'Voss, Ministerialbok 1820–1835, s. 112' };
        expect(siblingSourceSeed(old, { title: 'T', folio: '113', todoPage: 'add the page' }))
            .toEqual({ title: 'T', reference: 'Voss, Ministerialbok 1820–1835, s. 113' });
        expect(siblingSourceSeed(old, { title: 'T', folio: '', todoPage: 'add the page' }))
            .toEqual({ title: 'T', reference: 'Voss, Ministerialbok 1820–1835, s.', note: 'add the page' });
    });
});
