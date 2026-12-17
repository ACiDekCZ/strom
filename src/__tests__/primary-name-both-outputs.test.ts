/**
 * Both surnames in the outputs (spec 192 K1.2): the family book, a set of
 * pages, a person page and the saved HTML's data name a woman with the choice
 * "both" "Jana Zástěrová Lhotová" wherever her whole name shows. The book's
 * index stays by the birth surname (BOOK_INDEX_BY_BIRTH_SURNAME) with the
 * married one as a cross-reference; a protected living person goes without
 * the choice, as with 'birth' and 'married' (spec 024). Invented data only.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { buildFamilyBook } from '../book.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { preparePersonPageData, buildPersonPageDocument, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions } from '../person-page.js';
import { protectForOutput } from '../output-privacy.js';
import { shownName } from '../person-name.js';
import { setLanguage } from '../strings.js';
import type { Gender, Person, PersonId, StromData } from '../types.js';

const NOW = new Date('2026-10-29T12:00:00Z');
const FULL = 'Jana Zástěrová Lhotová';

function p(id: string, firstName: string, lastName: string, gender: Gender, x: Record<string, unknown> = {}): Person {
    return { id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...x } as unknown as Person;
}

/** Ota and Eva Lhota; their daughter Jana married Karel Zástěra (choice "both"); their children Petr and Iva. */
function tree(): StromData {
    const ps = [
        p('ota', 'Ota', 'Lhota', 'male', { birthDate: '1870', deathDate: '1940', partnerships: ['u0'], childIds: ['jana'] }),
        p('eva', 'Eva', 'Lhotová', 'female', { birthDate: '1872', deathDate: '1945', partnerships: ['u0'], childIds: ['jana'] }),
        p('jana', 'Jana', 'Lhotová', 'female', {
            birthDate: '1900', deathDate: '1980', marriedSurname: 'Zástěrová', primaryName: 'both',
            parentIds: ['ota', 'eva'], partnerships: ['u1'], childIds: ['petr', 'iva'],
        }),
        p('karel', 'Karel', 'Zástěra', 'male', { birthDate: '1898', deathDate: '1970', partnerships: ['u1'], childIds: ['petr', 'iva'] }),
        p('petr', 'Petr', 'Zástěra', 'male', { birthDate: '1925', deathDate: '1990', parentIds: ['karel', 'jana'] }),
        p('iva', 'Iva', 'Zástěrová', 'female', { birthDate: '1927', deathDate: '1995', parentIds: ['karel', 'jana'] }),
    ];
    return {
        persons: Object.fromEntries(ps.map(x => [x.id, x])),
        partnerships: {
            u0: { id: 'u0', person1Id: 'ota', person2Id: 'eva', status: 'married', childIds: ['jana'] },
            u1: { id: 'u1', person1Id: 'karel', person2Id: 'jana', status: 'married', childIds: ['petr', 'iva'], startDate: '1924' },
        },
    } as unknown as StromData;
}

/** The visible text of an output (no scripts, styles or attributes). */
function text(html: string): string {
    return html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

/** Her whole name with one surname only, as the old outputs would write it. */
const ONE_SURNAME = /Jana (?:Lhotová|Zástěrová(?! Lhotová))/;

afterEach(() => setLanguage('cs'));

describe('both surnames in the outputs (spec 192 K1.2)', () => {
    for (const lang of ['cs', 'en'] as const) {
        it(`the family book (${lang}): the whole name with both surnames; the index by the birth surname`, () => {
            setLanguage(lang);
            const t = text(buildFamilyBook(tree(), { lang, detail: 'all' } as never, { now: NOW, dateLabel: 'x' }));
            expect(t).toContain(FULL);
            expect(t).not.toMatch(ONE_SURNAME);
            // The index: the birth surname first, the married one as a cross-reference.
            expect(t).toContain('Lhotová Jana,');
            expect(t).toContain('Zástěrová Jana → Lhotová Jana');
        });

        it(`a set of pages and a person page (${lang})`, () => {
            setLanguage(lang);
            const set = text(buildPageSetHtml(buildPageSet(tree(), { kind: 'descendants', person: 'ota' as PersonId }, { lang, now: NOW })));
            expect(set).toContain(FULL);
            expect(set).toContain('Zástěrová Lhotová, Jana');
            expect(set).not.toMatch(ONE_SURNAME);
            for (const id of ['jana', 'petr', 'ota', 'karel']) {
                const op = {
                    personId: id as PersonId, lang, mode: 'file', links: 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS },
                    privacy: 'full', toggles: { history: true, childEvents: true }, research: true, now: NOW,
                } as unknown as PersonPageOptions;
                const page = text(buildPersonPageDocument(preparePersonPageData(tree(), op), op));
                expect(page, id).toContain(FULL);
                expect(page, id).not.toMatch(ONE_SURNAME);
            }
        });
    }

    it("the saved HTML's data keep the choice; a protected living person goes without it (it hints at a divorce)", () => {
        const dead = protectForOutput(tree(), 'full', 'html', { year: 2026 });
        expect(shownName(dead.persons['jana' as PersonId])).toBe(FULL);
        // Living: the names kept as the mode keeps them, both surnames still in their order.
        const jana = p('jana', 'Jana', 'Lhotová', 'female', { birthDate: '1990', marriedSurname: 'Zástěrová', primaryName: 'both' });
        const living = { persons: { jana }, partnerships: {} } as unknown as StromData;
        expect(shownName(protectForOutput(living, 'full', 'html', { year: 2026 }).persons['jana' as PersonId])).toBe(FULL);
        const masked = protectForOutput(living, 'initials', 'html', { year: 2026 }).persons['jana' as PersonId];
        expect(masked.primaryName).toBeUndefined();
        expect(masked.marriedSurname).toBe('Z.');
    });
});
