/**
 * The outputs carry what the person page does (spec 166 D1: N1, O3, C21,
 * C25, C26, B-N2, B-N4): the history during a life on the family pages'
 * person pages (the dialog's "History" switches it) and in the gift, never
 * for a protected living person; the other spellings of a name in the book,
 * on the family page, in the Table (a column and the search) and in GEDCOM;
 * the parts at others' events (godparent, witness) in the book's timeline;
 * on the family page the child's relation, the couple's note, the partners'
 * cause of death and the couple's photo; the note of "Family together" in
 * the book and the pages. Every new field of a living person stays out under
 * Initials, Hide names and Leave out.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { getStringsForLang, setLanguage } from '../strings.js';
import { parseHistoryPayload } from '../history.js';
import { buildPageSet, type PageSet } from '../family-pages.js';
import { renderPage } from '../family-pages-html.js';
import { buildFamilyBook } from '../book.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { cellOf, columnById } from '../ui/table-view/table-columns.js';
import { cellText } from '../ui/table-view/table-grid.js';
import { filterRows, searchQuery } from '../ui/table-view/table-filter.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, giftProtectedLivingIds, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import type { PrivacyMode } from '../privacy.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PROTECTING: readonly PrivacyMode[] = ['initials', 'anonymous', 'omit'];
const id = (s: string) => s as PersonId;

function p(pid: string, first: string, last: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

function u(uid: string, a: string, b: string, kids: string[], extra: Partial<Partnership> = {}): Partnership {
    return { id: uid as PartnershipId, person1Id: id(a), person2Id: id(b), status: 'married', childIds: kids.map(id), ...extra } as Partnership;
}

/**
 * Hostivít Brambořík ("Hostík", "u Mlýnka") ⚭ 1928 Radoslava Zelníková, a
 * photo and a note of the wedding; their son Kvido and the adopted Dobromila,
 * the four in the census of 1950 with the household's note. Hostivít is the
 * godparent of Jonáš Pampelišák (dead) and of Libuše Pampelišáková (* 1950,
 * living, "Bambulka"), the daughter of Dobromila; Libuše ⚭ 1972 Ctibor
 * Fazolínek (living), a photo and a note, Hostivít the witness; the two in
 * the census of 1980 with its note.
 */
function fixture(): StromData {
    const census = (pid: string, age: string) => ({
        id: `c_${pid}`, type: 'census' as const, date: '1950-03-01', place: 'Kapradinov', age, shareId: 'sh_c1950', note: 'Domácnost s čeledínem',
    });
    const persons: Person[] = [
        p('hv', 'Hostivít', 'Brambořík', 'male', {
            birthDate: '1900-03-04', birthPlace: 'Kapradinov', deathDate: '1975-06-01', deathPlace: 'Kapradinov', deathCause: 'souchotiny', isDeceased: true,
            nameVariants: ['Hostík', 'u Mlýnka'], partnerships: ['u1' as PartnershipId], childIds: [id('kv'), id('ad')], events: [census('hv', '50')],
        }),
        p('rs', 'Radoslava', 'Zelníková', 'female', {
            birthDate: '1905', deathDate: '1980', deathCause: 'mrtvice', isDeceased: true,
            partnerships: ['u1' as PartnershipId], childIds: [id('kv'), id('ad')], events: [census('rs', '45')],
        }),
        p('kv', 'Kvido', 'Brambořík', 'male', {
            birthDate: '1930', deathDate: '2010', isDeceased: true, parentIds: [id('hv'), id('rs')], events: [census('kv', '20')],
        }),
        p('ad', 'Dobromila', 'Bramboříková', 'female', {
            birthDate: '1926', deathDate: '2000', isDeceased: true, parentIds: [id('hv'), id('rs')],
            parentRelTypes: { [id('hv')]: 'adoptive', [id('rs')]: 'adoptive' } as Person['parentRelTypes'],
            partnerships: ['u3' as PartnershipId], childIds: [id('ln')], events: [census('ad', '24')],
        }),
        p('bo', 'Bořivoj', 'Pampelišák', 'male', { birthDate: '1920', deathDate: '1990', isDeceased: true, partnerships: ['u3' as PartnershipId], childIds: [id('ln')] }),
        p('jo', 'Jonáš', 'Pampelišák', 'male', {
            birthDate: '1931', deathDate: '2001', isDeceased: true,
            events: [{ id: 'bj', type: 'baptism', date: '1931-05-02', participants: [{ id: 'g1', role: 'godparent', name: 'Hostivít Brambořík', personId: id('hv') }] }],
        }),
        p('ln', 'Libuše', 'Pampelišáková', 'female', {
            birthDate: '1950-04-02', birthPlace: 'Ostružinov', isDeceased: false, nameVariants: ['Bambulka'], parentIds: [id('bo'), id('ad')],
            partnerships: ['u2' as PartnershipId],
            events: [
                { id: 'bl', type: 'baptism', date: '1950-04-09', participants: [{ id: 'g2', role: 'godparent', name: 'Hostivít Brambořík', personId: id('hv') }] },
                { ...census('ln', '30'), id: 'c80_ln', date: '1980-11-01', shareId: 'sh_c1980', note: 'Byt v podkroví' },
            ],
        }),
        p('ct', 'Ctibor', 'Fazolínek', 'male', {
            birthDate: '1948', isDeceased: false, partnerships: ['u2' as PartnershipId],
            events: [{ ...census('ct', '32'), id: 'c80_ct', date: '1980-11-01', shareId: 'sh_c1980', note: 'Byt v podkroví' }],
        }),
    ];
    const unions: Partnership[] = [
        u('u1', 'hv', 'rs', ['kv', 'ad'], { startDate: '1928-05-02', startPlace: 'Kapradinov', photo: PNG, note: 'Svatba o masopustu' }),
        u('u3', 'bo', 'ad', ['ln'], { startDate: '1948' }),
        u('u2', 'ct', 'ln', [], {
            startDate: '1972-06-10', startPlace: 'Ostružinov', photo: PNG, note: 'Svatba na zámku',
            participants: [{ id: 'w1', role: 'witness', name: 'Hostivít Brambořík', personId: id('hv') }],
        }),
    ];
    return {
        persons: Object.fromEntries(persons.map(x => [x.id, x])) as StromData['persons'],
        partnerships: Object.fromEntries(unions.map(x => [x.id, x])) as StromData['partnerships'],
    };
}

/** The research's history: a flood at Kapradinov (in Hostivít's life), a storm at Ostružinov (in Libuše's). */
const history = {
    payload: parseHistoryPayload({
        state: { on: true, search: 'done', at: '2026-10-27T14:05:00Z' }, lang: 'cs', hidden: [],
        events: [
            {
                id: 'cz-x-0001', from: 1938, kind: 'war', scope: 'region', region: { id: 'cz-x', name: { cs: 'Kapradinsko' } },
                text: { cs: 'Velká povodeň na Kapradince' }, source: { title: 'Povodeň', publisher: 'Kronika', url: 'https://example.org/a', checked: '2026-10-27' },
            },
            {
                id: 'cz-x-0002', from: 1960, kind: 'war', scope: 'region', region: { id: 'cz-x', name: { cs: 'Kapradinsko' } },
                text: { cs: 'Ostružinová bouře' }, source: { title: 'Bouře', publisher: 'Kronika', url: 'https://example.org/b', checked: '2026-10-27' },
            },
        ],
        places: { Kapradinov: { events: ['cz-x-0001'] }, Ostružinov: { events: ['cz-x-0002'] } },
    }, '2026-10-27T14:05:00Z')!,
};

const ALL = ['hv', 'rs', 'kv', 'ad', 'bo', 'jo', 'ln', 'ct'].map(id);

function pagesOf(privacy: PrivacyMode, extra: Partial<Parameters<typeof buildPageSet>[2]> = {}): PageSet {
    return buildPageSet(fixture(), { kind: 'persons', ids: ALL }, { lang: 'cs', now: NOW, privacy, ...extra }, { treeName: 'Rodokmen z Kapradinova' });
}
const everyPage = (set: PageSet): string => [...set.bySlug.keys()].map(slug => renderPage(set, slug)).join('\n');
const familyPage = (set: PageSet, uid: string): string => {
    const slug = set.familySlug.get(uid as PartnershipId);
    return slug ? renderPage(set, slug) : '';
};
const personPage = (set: PageSet, pid: string): string => {
    const slug = set.personSlug.get(id(pid));
    return slug ? renderPage(set, slug) : '';
};
const book = (privacy: PrivacyMode, extra: Record<string, unknown> = {}): string =>
    buildFamilyBook(fixture(), { lang: 'cs', privacy, detail: 'all', ...extra }, { now: NOW, dateLabel: 'sestaveno 20. 11. 2026', ...extra });

beforeAll(() => setLanguage('cs'));
afterAll(() => setLanguage('cs'));

describe('the history during a life on the family pages (N1)', () => {
    it('a person page of the set has the history of its places; the dialog\'s "History" off: none', () => {
        const on = pagesOf('initials', { history });
        expect(personPage(on, 'hv')).toContain('Velká povodeň na Kapradince');
        const off = pagesOf('initials', { history, groups: { history: false } });
        expect(personPage(off, 'hv')).not.toContain('Velká povodeň na Kapradince');
        // Without the research's history: none.
        expect(personPage(pagesOf('initials'), 'hv')).not.toContain('Velká povodeň na Kapradince');
    });

    it('a living person under protection gets none (the places are gone); in full the person does', () => {
        for (const mode of PROTECTING) expect(everyPage(pagesOf(mode, { history }))).not.toContain('Ostružinová bouře');
        expect(personPage(pagesOf('full', { history }), 'ln')).toContain('Ostružinová bouře');
    });
});

describe('the gift: the history during a life in the pages and the book (O3)', () => {
    const settings = (): GiftSettings => ({
        cut: { recipients: [id('kv')], depth: 'all', branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), app: false, fan: false, gedcom: false },
        photos: true,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'cs', motif: 'none', salutation: 'Milý Kvido', message: 'Rodokmen.', signature: 'Teta', date: '2026-11-20' },
    });

    it('the protected living have no history; the dead have it, in the pages and in the book', { timeout: 20_000 }, async () => {
        const s = settings();
        expect(giftProtectedLivingIds(fixture(), s.cut, s.privacy, 2026).has(id('ln'))).toBe(true);
        const r = await buildGiftPackage({
            data: fixture(), settings: s, treeName: 'Brambořík',
            env: { now: NOW, history, cover: () => '<html></html>', png: async () => new Blob([]) },
        });
        const files = zipFiles(await blobBytes(r.blob));
        const dec = new TextDecoder();
        const pages = [...files].filter(([path]) => path.includes('/Stránky rodiny/')).map(([, b]) => dec.decode(b)).join('\n');
        const bookHtml = dec.decode([...files].find(([path]) => path.endsWith('/Kniha rodu.html'))![1]);
        expect(pages).toContain('Velká povodeň na Kapradince');
        expect(pages).not.toContain('Ostružinová bouře');
        expect(bookHtml).toContain('Velká povodeň na Kapradince');
        expect(bookHtml).not.toContain('Ostružinová bouře');
        // Without the research's history: none at all.
        const plain = await buildGiftPackage({
            data: fixture(), settings: s, treeName: 'Brambořík', env: { now: NOW, cover: () => '<html></html>', png: async () => new Blob([]) },
        });
        const all = [...zipFiles(await blobBytes(plain.blob)).values()].map(b => dec.decode(b)).join('\n');
        expect(all).not.toContain('Velká povodeň na Kapradince');
    });
});

describe('the other spellings of a name (C21)', () => {
    const also = getStringsForLang('cs').personPage.alsoKnown;

    it('the book and the family page say "též: …"', () => {
        expect(book('initials')).toContain(`<p class="book-aka">${also} Hostík, u Mlýnka</p>`);
        expect(familyPage(pagesOf('initials'), 'u1')).toMatch(new RegExp(`<span class="pp-aka sp-aka">${also} Hostík, u Mlýnka</span>`));
    });

    it('a protected living person: nothing, in the book and every page; in full the name is there', () => {
        for (const mode of PROTECTING) {
            expect(book(mode)).not.toContain('Bambulka');
            expect(everyPage(pagesOf(mode))).not.toContain('Bambulka');
        }
        expect(book('full')).toContain('Bambulka');
        expect(familyPage(pagesOf('full'), 'u2')).toContain('Bambulka');
    });

    it('the Table: its own column, the search finds a person by it while a name column is shown', () => {
        const m = buildTableModel(fixture(), { rev: 1, homeId: id('hv'), lang: 'cs', year: 2026, reliability: { researchTree: false, originFeature: false } });
        const aka = columnById('persons', 'aka')!;
        expect(aka).toBeDefined();
        const row = m.persons.find(r => r.id === 'hv')!;
        expect(cellText(cellOf(m, row, aka))).toBe('Hostík, u Mlýnka');
        const found = (columns: string[], q: string) => filterRows(m, 'persons', m.persons, { op: 'and', items: [] },
            { query: searchQuery(q), columns: columns.map(c => columnById('persons', c)!) }).rows.map(r => r.id);
        expect(found(['name'], 'mlynka')).toEqual(['hv']);
        expect(found(['name'], 'hostik')).toEqual(['hv']);
        // No name column shown: the variants are not searched (only the shown columns are).
        expect(found(['wPlace'], 'hostik')).toEqual([]);
    });
});

describe('godparent and witness for, in the book\'s timeline (C25)', () => {
    const chapterOfHostivit = (html: string): string => {
        const m = /<h3>(?:(?!<\/h3>)[^])*Hostivít(?:(?!<\/h3>)[^])*<\/h3>/.exec(html);
        return m ? html.slice(m.index, html.indexOf('</article>', m.index)) : '';
    };

    it('the dead godchild by name; the living godchild and the living couple whose witness he was: in full only', () => {
        const full = chapterOfHostivit(book('full'));
        expect(full).toContain('pp-row--own');
        expect(full).toMatch(/[Kk]motr[^<]*<\/span> [^]*Jonáš Pampelišák/);
        expect(full).toContain('Libuše Pampelišáková');
        expect(full).toMatch(/[Ss]vědek/);
        for (const mode of PROTECTING) {
            const html = book(mode);
            const ch = chapterOfHostivit(html);
            expect(ch).toContain('Jonáš Pampelišák');
            expect(html).not.toContain('Libuše');
            // (The line's surname forms keep "Pampelišáková" as a form of the name, not as her.)
            expect(html).not.toContain('Fazolínek');
        }
    });
});

describe('the family page: the child\'s relation, the note, the cause of death, the photo (C26, B-N4)', () => {
    it('the dead couple: the adopted child, the wedding\'s note, both causes of death, the photo with its caption', () => {
        const S = getStringsForLang('cs');
        const html = familyPage(pagesOf('initials'), 'u1');
        expect(html).toContain(`<span class="sp-kid-rel">${S.book.childRel.adoptive}</span>`);
        expect(html).toContain('Svatba o masopustu');
        expect(html).toContain('souchotiny');
        expect(html).toContain('mrtvice');
        expect(html).toMatch(/<figure class="sp-couple-photo">[^]*?<figcaption>[^<]*1928[^<]*<\/figcaption><\/figure>/);
        // No photos chosen: no couple's photo.
        expect(familyPage(pagesOf('initials', { photos: 'none' }), 'u1')).not.toContain('sp-couple-photo');
    });

    it('a living couple under protection: no note, no photo; in full both', () => {
        for (const mode of PROTECTING) {
            const all = everyPage(pagesOf(mode));
            expect(all).not.toContain('Svatba na zámku');
            expect(familyPage(pagesOf(mode), 'u2')).not.toContain('sp-couple-photo');
        }
        const full = familyPage(pagesOf('full'), 'u2');
        expect(full).toContain('Svatba na zámku');
        expect(full).toContain('sp-couple-photo');
    });
});

describe('the note of "Family together" (B-N2)', () => {
    it('the book and the family page carry the census\'s note after its line', () => {
        expect(book('initials')).toMatch(/<span class="book-together-note">Domácnost s čeledínem\.<\/span>/);
        expect(familyPage(pagesOf('initials'), 'u1')).toMatch(/<span class="sp-together-note">Domácnost s čeledínem\.<\/span>/);
    });

    it('a living couple\'s census: its note only in full', () => {
        for (const mode of PROTECTING) {
            expect(book(mode)).not.toContain('Byt v podkroví');
            expect(everyPage(pagesOf(mode))).not.toContain('Byt v podkroví');
        }
        expect(familyPage(pagesOf('full'), 'u2')).toContain('<span class="sp-together-note">Byt v podkroví.</span>');
    });
});
