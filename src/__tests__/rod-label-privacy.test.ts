/**
 * A lineage's name in a protected output takes nothing of a protected living
 * person (spec 166 D-b): two Brambořík lineages are told apart by the place
 * each lived most; the second one's place, Ostružinov, is only the birthplace
 * of its four living members. Under Full details the lineage is "Brambořík
 * (Ostružinov)"; under Initials, Surname only, Hide names and Leave out the
 * place stays out of the book (its chapters, running heads, title page and
 * file title) and of the family pages (titles, links and the pages' files),
 * as the hidden births themselves do. Invented names and places only.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { setLanguage } from '../strings.js';
import { buildLineages, rodLabels, rodOf } from '../lineage.js';
import { bookTitlePage, buildFamilyBook } from '../book.js';
import { autoBookTitle } from '../book-options.js';
import { buildPageSet } from '../family-pages.js';
import { renderPage } from '../family-pages-html.js';
import { protectPersonPageTree } from '../person-page.js';
import type { PrivacyMode } from '../privacy.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const PROTECTING: readonly PrivacyMode[] = ['initials', 'minimal', 'anonymous', 'omit'];
const id = (s: string) => s as PersonId;

function p(pid: string, first: string, last: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

function u(uid: string, a: string, b: string, kids: string[]): Partnership {
    return { id: uid as PartnershipId, person1Id: id(a), person2Id: id(b), status: 'married', childIds: kids.map(id) } as Partnership;
}

/**
 * Bohumil Brambořík (1850–1920, Kapradinov) ⚭ Ludmila Pastiňáková, four dead
 * sons born in Kapradinov; Radim Brambořík (1880–1950, no place) ⚭ Zdeňka
 * Fazolová, four living sons born in Ostružinov.
 */
function fixture(): StromData {
    const a = ['a1', 'a2', 'a3', 'a4'];
    const b = ['b1', 'b2', 'b3', 'b4'];
    const persons: Person[] = [
        p('a0', 'Bohumil', 'Brambořík', 'male', { birthDate: '1850', birthPlace: 'Kapradinov', deathDate: '1920', isDeceased: true, partnerships: ['ua' as PartnershipId], childIds: a.map(id) }),
        p('aw', 'Ludmila', 'Pastiňáková', 'female', { birthDate: '1855', deathDate: '1925', isDeceased: true, partnerships: ['ua' as PartnershipId], childIds: a.map(id) }),
        ...a.map((x, i) => p(x, ['Kryštof', 'Vavřinec', 'Teodor', 'Matouš'][i], 'Brambořík', 'male', {
            birthDate: String(1880 + i), birthPlace: 'Kapradinov', deathDate: '1950', isDeceased: true, parentIds: [id('a0'), id('aw')],
        })),
        p('b0', 'Radim', 'Brambořík', 'male', { birthDate: '1880', deathDate: '1950', isDeceased: true, partnerships: ['ub' as PartnershipId], childIds: b.map(id) }),
        p('bw', 'Zdeňka', 'Fazolová', 'female', { birthDate: '1885', deathDate: '1960', isDeceased: true, partnerships: ['ub' as PartnershipId], childIds: b.map(id) }),
        ...b.map((x, i) => p(x, ['Ctirad', 'Bořek', 'Svatopluk', 'Dalibor'][i], 'Brambořík', 'male', {
            birthDate: String(1950 + i), birthPlace: 'Ostružinov', isDeceased: false, parentIds: [id('b0'), id('bw')],
        })),
    ];
    return {
        persons: Object.fromEntries(persons.map(x => [x.id, x])) as StromData['persons'],
        partnerships: Object.fromEntries([u('ua', 'a0', 'aw', a), u('ub', 'b0', 'bw', b)].map(x => [x.id, x])) as StromData['partnerships'],
    };
}

const LIVING = new Set(['b1', 'b2', 'b3', 'b4'].map(id));

beforeAll(() => setLanguage('cs'));

describe('the names of lineages take nothing of a protected living person', () => {
    it('rodLabels: the place of the living alone no longer tells the lineage apart; the year of its founder does', () => {
        const index = buildLineages(fixture());
        const a = rodOf(index, id('a0'))!;
        const b = rodOf(index, id('b0'))!;
        const whole = rodLabels(index);
        expect(whole.get(a)).toBe('Brambořík (Kapradinov)');
        expect(whole.get(b)).toBe('Brambořík (Ostružinov)');
        const shown = rodLabels(index, LIVING);
        expect(shown.get(a)).toBe('Brambořík (Kapradinov)');
        expect(shown.get(b)).toBe('Brambořík (1880)');
        // Nobody hidden: the same names as without the set.
        expect(rodLabels(index, new Set())).toEqual(whole);
    });

    it('rodLabels: a hidden founder gives neither the year nor the first name', () => {
        const index = buildLineages(fixture());
        const b = rodOf(index, id('b0'))!;
        const label = rodLabels(index, new Set([...LIVING, id('b0')])).get(b)!;
        expect(label).not.toContain('1880');
        expect(label).not.toContain('Radim');
        expect(label).not.toContain('Ostružinov');
    });

    it('the book: chapters, running heads and the title page without the place under every protecting mode; with it in full', () => {
        const book = (privacy: PrivacyMode) => buildFamilyBook(fixture(), { lang: 'cs', privacy, detail: 'all' }, { now: NOW, dateLabel: 'sestaveno 20. 11. 2026' });
        expect(book('full')).toContain('Brambořík (Ostružinov)');
        for (const mode of PROTECTING) expect(book(mode), mode).not.toContain('Ostružinov');
        expect(book('initials')).toContain('Brambořík (1880)');
    });

    it('a book of the one lineage: its title (the dialog\'s, the title page\'s, the file\'s) without the place', () => {
        const data = fixture();
        const rod = rodOf(buildLineages(data), id('b0'))!;
        const selection = { kind: 'rods' as const, rods: [rod] };
        expect(bookTitlePage(data, { lang: 'cs', privacy: 'full', detail: 'all', selection } as never, { now: NOW }).title).toContain('Ostružinov');
        for (const mode of PROTECTING) {
            const title = bookTitlePage(data, { lang: 'cs', privacy: mode, detail: 'all', selection } as never, { now: NOW }).title;
            expect(title, mode).not.toContain('Ostružinov');
            const html = buildFamilyBook(data, { lang: 'cs', privacy: mode, detail: 'all', selection } as never, { now: NOW, dateLabel: 'x' });
            expect(html, mode).not.toContain('Ostružinov');
        }
        expect(autoBookTitle(data, selection, 'cs', { hidden: LIVING })).not.toContain('Ostružinov');
    });

    it('the family pages: titles, links and file names without the place under every protecting mode; with it in full', () => {
        const pages = (privacy: PrivacyMode) => {
            const set = buildPageSet(fixture(), { kind: 'tree' }, { lang: 'cs', now: NOW, privacy }, { treeName: 'Rodokmen z Kapradinova' });
            return [...set.bySlug.keys()].join('\n') + '\n' + [...set.bySlug.keys()].map(slug => renderPage(set, slug)).join('\n');
        };
        expect(pages('full')).toContain('Brambořík (Ostružinov)');
        for (const mode of PROTECTING) expect(pages(mode), mode).not.toMatch(/ostru[zž]inov/i);
    });

    it('the person page\'s protection names the lineages the same way', () => {
        const index = buildLineages(fixture());
        const b = rodOf(index, id('b0'))!;
        expect(protectPersonPageTree(fixture(), 'full', NOW).rodLabels.get(b)).toBe('Brambořík (Ostružinov)');
        expect(protectPersonPageTree(fixture(), 'initials', NOW).rodLabels.get(b)).toBe('Brambořík (1880)');
    });
});
