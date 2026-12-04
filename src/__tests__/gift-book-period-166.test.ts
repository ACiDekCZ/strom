/**
 * The gift's book is built under Full details over the package's protected data, so the book itself
 * cannot tell who the package protects: the package names them (BookBuildEnv.periodHidden) and their
 * records say nothing in a period, as in a book under the same mode (spec 166 B1, B2; visual check W:
 * "H. · 1944–1988" from the union of two protected living people). Invented data.
 */

import { describe, expect, it } from 'vitest';
import { buildFamilyBook } from '../book.js';
import { defaultBookOptions } from '../book-options.js';
import { buildGiftPackage } from '../gift-package.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import type { PersonId, StromData } from '../types.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date(2026, 10, 20, 12, 0, 0);

/**
 * The Kelvorn line: Aldwic (1798–1870) ⚭ 1822 Ennara, Bastien (1825–1890), Thorvane (1860–1930),
 * Gavric (1920–2015); Gavric's children Drevan
 * (living, b. 1950, the recipient) ⚭ 1975 Corisande (living, b. 1952) and Elowyth (living, b. 1946)
 * ⚭ 1988 Jorund Pellwick (living, b. 1944): his small lineage "Pellwick" of one person.
 */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            al: { ...base, id: 'al', firstName: 'Aldwic', lastName: 'Kelvorn', gender: 'male', birthDate: '1798', deathDate: '1870', partnerships: ['u1'], childIds: ['ba'] },
            en: { ...base, id: 'en', firstName: 'Ennara', lastName: 'Kelvorn', gender: 'female', birthDate: '1800', deathDate: '1868', partnerships: ['u1'], childIds: ['ba'] },
            ba: { ...base, id: 'ba', firstName: 'Bastien', lastName: 'Kelvorn', gender: 'male', birthDate: '1825', deathDate: '1890', partnerships: ['u2'], parentIds: ['al', 'en'], childIds: ['ce'] },
            ce: { ...base, id: 'ce', firstName: 'Thorvane', lastName: 'Kelvorn', gender: 'male', birthDate: '1860', deathDate: '1930', partnerships: ['u3'], parentIds: ['ba'], childIds: ['ga'] },
            ga: { ...base, id: 'ga', firstName: 'Gavric', lastName: 'Kelvorn', gender: 'male', birthDate: '1920', deathDate: '2015', partnerships: ['u4'], parentIds: ['ce'], childIds: ['dr', 'el'] },
            dr: { ...base, id: 'dr', firstName: 'Drevan', lastName: 'Kelvorn', gender: 'male', birthDate: '1950', partnerships: ['u5'], parentIds: ['ga'] },
            co: { ...base, id: 'co', firstName: 'Corisande', lastName: 'Kelvorn', gender: 'female', birthDate: '1952', partnerships: ['u5'] },
            el: { ...base, id: 'el', firstName: 'Elowyth', lastName: 'Kelvorn', gender: 'female', birthDate: '1946', partnerships: ['u6'], parentIds: ['ga'] },
            jo: { ...base, id: 'jo', firstName: 'Jorund', lastName: 'Pellwick', gender: 'male', birthDate: '1944', partnerships: ['u6'] },
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'al', person2Id: 'en', status: 'married', startDate: '1822', childIds: ['ba'] },
            u2: { id: 'u2', person1Id: 'ba', person2Id: '', status: 'married', childIds: ['ce'] },
            u3: { id: 'u3', person1Id: 'ce', person2Id: '', status: 'married', childIds: ['ga'] },
            u4: { id: 'u4', person1Id: 'ga', person2Id: '', status: 'married', childIds: ['dr', 'el'] },
            u5: { id: 'u5', person1Id: 'dr', person2Id: 'co', status: 'married', startDate: '1975', childIds: [] },
            u6: { id: 'u6', person1Id: 'jo', person2Id: 'el', status: 'partners', startDate: '1988', childIds: [] },
        },
    } as unknown as StromData;
}

/** The text of the sheet with `id` (up to the next sheet). */
function sheet(html: string, sid: string): string {
    const at = html.indexOf(`id="${sid}"`);
    if (at < 0) return '';
    const end = html.indexOf('class="book-sheet', at);
    return html.slice(at, end < 0 ? undefined : end);
}

async function giftBook(): Promise<string> {
    const settings: GiftSettings = {
        cut: { recipients: ['dr' as PersonId], depth: 'all', branches: {} },
        privacy: { ...defaultGiftPrivacy(), others: 'initials' },
        parts: { ...defaultGiftParts(), app: false, pages: false, fan: false, gedcom: false, book: true },
        photos: false,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'en', motif: 'xmas', salutation: 'Dear Drevan', message: 'Happy holidays.', signature: 'Gran', date: '2026-12-20' },
    };
    const r = await buildGiftPackage({ data: tree(), settings, treeName: 'Kelvorn', env: { now: NOW, cover: () => '<html></html>' } });
    const dec = new TextDecoder();
    for (const [path, bytes] of zipFiles(await blobBytes(r.blob))) {
        const text = path.endsWith('.html') ? dec.decode(bytes) : '';
        if (text.includes('id="book-title-page"')) return text;
    }
    return '';
}

describe('the gift\'s book: the living the package protects say nothing in a period (spec 166 B1, B2)', () => {
    it('a book under Full details with periodHidden: no year of the hidden in a small lineage nor on the title page', () => {
        const opts = { ...defaultBookOptions('en'), selection: { kind: 'tree' as const }, privacy: 'full' as const };
        const plain = buildFamilyBook(tree(), opts, { now: NOW, dateLabel: 'x', treeName: 'T' });
        expect(sheet(plain, 'book-small-rods')).toContain('1944–1988');
        const hidden = new Set(['el', 'jo'] as PersonId[]);
        const html = buildFamilyBook(tree(), opts, { now: NOW, dateLabel: 'x', treeName: 'T', periodHidden: hidden });
        const small = sheet(html, 'book-small-rods');
        expect(small).toContain('Pellwick');
        expect(small).not.toMatch(/19[48]\d/);
        expect(sheet(html, 'book-title-page')).toContain('1798–2015');
    });

    it('the gift\'s book: the sister\'s partner\'s lineage without the years of their union', async () => {
        const html = await giftBook();
        expect(html).not.toBe('');
        const small = sheet(html, 'book-small-rods');
        expect(small).toContain('P.');
        expect(small).not.toContain('1988');
        expect(small).not.toContain('1944');
    });
});
