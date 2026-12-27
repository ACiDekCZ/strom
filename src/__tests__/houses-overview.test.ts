/**
 * Houses in the tree overview (spec 145 T9): the Highlights' houses line
 * (§2) and a family line's houses with its main house (§6). The tree is
 * invented: the Prouzals of Bělokamen čp. 16, Kunhuta from Mlýnkovice čp. 8,
 * Dobromil Kvitelka of Hvozdnice čp. 3 outside the line.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { Person, PersonId, StromData } from '../types.js';
import type { Rod, RodId } from '../lineage.js';
import { collectHouses } from '../houses.js';
import { rodHouses } from '../rods-overview.js';
import { overviewHouses, overviewHousesLineHtml, rodHousesFactHtml } from '../ui/tree-overview.js';
import { getStringsForLang, setLanguage } from '../strings.js';

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o };
}

function rod(members: string[], spouses: string[] = []): Rod {
    return {
        id: 'prouzal' as RodId, rootId: members[0] as PersonId, founderId: members[0] as PersonId, surname: 'Prouzal', name: 'Prouzal', autoName: 'Prouzal', forms: ['Prouzal'], otherForms: [],
        memberIds: members as PersonId[],
        spouses: spouses.map(s => ({ personId: s as PersonId, spouseOfId: members[0] as PersonId, partnershipId: 'u' as never, birthRodId: null })),
        familyIds: [], realMemberCount: members.length, realSpouseCount: spouses.length, period: null, places: [], generations: 3,
        small: false, solitary: false, founderYear: null, founderYearApprox: false, manual: null, namedBy: null,
    } as Rod;
}

function village(): StromData {
    const persons = [
        person('svatobor', 'Svatobor', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1801', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1856' }),
        person('hostivit', 'Hostivít', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1838', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1901' }),
        person('lubor', 'Lubor', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1866', deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1934' }),
        person('kunhuta', 'Kunhuta', 'Prouzalová', { gender: 'female', birthPlace: 'Mlýnkovice', birthAddress: 'čp. 8', birthDate: '1840' }),
        person('dobromil', 'Dobromil', 'Kvitelka', { birthPlace: 'Hvozdnice', birthAddress: 'čp. 3', birthDate: '1700', deathPlace: 'Hvozdnice', deathAddress: 'čp. 3', deathDate: '1790' }),
        person('vratislav', 'Vratislav', 'Hejl', { birthPlace: 'Zálesí', birthDate: '1862' }),
    ];
    return { persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'], partnerships: {} };
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

describe('a family line\'s houses (§6)', () => {
    afterEach(() => setLanguage('cs'));
    const data = village();
    const houses = collectHouses(data);

    it('counts the houses of its members and those who married in; the main one has the longest span of their years', () => {
        const r = rodHouses(data, rod(['svatobor', 'hostivit', 'lubor'], ['kunhuta']), houses);
        expect(r.count).toBe(2);
        expect(r.main.map(h => [h.house.id, h.from, h.to, h.people])).toEqual([['belokamen|16', 1801, 1934, 3]]);
        // Somebody outside the line does not count (Hvozdnice čp. 3 has the longest span).
        expect(rodHouses(data, rod(['svatobor']), houses).count).toBe(1);
    });

    it('a tie: more of the line\'s people, then the earlier start; tied in all of it, every house (the first shown)', () => {
        const d: StromData = { persons: {
            a: person('a', 'Ada', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 5', birthDate: '1900', deathPlace: 'Bělokamen', deathAddress: 'čp. 7', deathDate: '1900' }),
        } as StromData['persons'], partnerships: {} };
        const tie = rodHouses(d, rod(['a']), collectHouses(d));
        expect(tie.count).toBe(2);
        expect(tie.main.map(h => h.house.id)).toEqual(['belokamen|5', 'belokamen|7']);
        const d2: StromData = { persons: {
            a: person('a', 'Ada', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 5', birthDate: '1900', deathPlace: 'Bělokamen', deathAddress: 'čp. 5', deathDate: '1910' }),
            b: person('b', 'Bořek', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 7', birthDate: '1890', deathPlace: 'Bělokamen', deathAddress: 'čp. 7', deathDate: '1900' }),
            c: person('c', 'Cyril', 'Prouzal', { birthPlace: 'Bělokamen', birthAddress: 'čp. 7', birthDate: '1895' }),
        } as StromData['persons'], partnerships: {} };
        expect(rodHouses(d2, rod(['a', 'b', 'c']), collectHouses(d2)).main.map(h => h.house.id)).toEqual(['belokamen|7']);
        expect(rodHouses(d2, rod(['a', 'b']), collectHouses(d2)).main.map(h => h.house.id)).toEqual(['belokamen|7']);
    });

    it('the fact: the number to the Statistics over the line, the main house to its page; plain number in a saved page', () => {
        setLanguage('cs');
        const r = rod(['svatobor', 'hostivit', 'lubor'], ['kunhuta']);
        expect(rodHousesFactHtml(data, r, houses, false, esc)).toBe(
            '<button type="button" class="tov-link" data-tov="stats" data-topic="houses" data-rod="prouzal">2 domy</button>'
            + ' · hlavní <button type="button" class="tov-link" data-tov="house" data-id="belokamen|16">Bělokamen čp. 16</button> (1801–1934)');
        expect(rodHousesFactHtml(data, r, houses, true, esc)).toMatch(/^2 domy · hlavní <button[^>]+data-tov="house"/);
        setLanguage('en');
        expect(rodHousesFactHtml(data, r, houses, true, esc)).toContain('2 houses · main <button');
        setLanguage('de');
        expect(rodHousesFactHtml(data, r, houses, true, esc)).toContain('2 Häuser · Stammhaus <button');
        setLanguage('pl');
        expect(rodHousesFactHtml(data, r, houses, true, esc)).toContain('2 domy · główny <button');
    });

    it('a line without a house, and a tree without houses: no fact', () => {
        expect(rodHousesFactHtml(data, rod(['vratislav']), houses, false, esc)).toBe('');
        const none: StromData = { persons: { vratislav: data.persons['vratislav' as PersonId]! } as StromData['persons'], partnerships: {} };
        expect(rodHouses(none, rod(['vratislav']), collectHouses(none))).toEqual({ count: 0, main: [] });
    });
});

describe('the Highlights\' houses line (§2)', () => {
    afterEach(() => setLanguage('cs'));
    const data = village();
    const houses = collectHouses(data);

    it('the number, those with history and the house one family held longest, each a link', () => {
        const h = overviewHouses(houses)!;
        expect(h.count).toBe(houses.length);
        expect(h.withHistory).toBe(houses.filter(x => x.overThreshold).length);
        setLanguage('cs');
        const line = overviewHousesLineHtml({ count: 12, withHistory: 5, longest: { id: 'belokamen|16' as never, title: 'Bělokamen čp. 16', years: 142 } }, esc);
        expect(line).toBe('<p class="ds-line"><button type="button" class="tov-link" data-tov="houses">Domy: 12</button>'
            + ', <button type="button" class="tov-link" data-tov="houses-history">s historií 5</button>'
            + ' <span class="ds-sep" aria-hidden="true">·</span> nejdéle jedna rodina: '
            + '<button type="button" class="tov-link" data-tov="house" data-id="belokamen|16">Bělokamen čp. 16</button>, 142 let</p>');
        // No house with history and none held long: the number only.
        expect(overviewHousesLineHtml({ count: 3, withHistory: 0 }, esc)).toBe('<p class="ds-line"><button type="button" class="tov-link" data-tov="houses">Domy: 3</button></p>');
    });

    it('in four languages', () => {
        const S = (l: 'cs' | 'en' | 'de' | 'pl') => getStringsForLang(l).treeOverview;
        expect(S('en').housesLongest('X', 142)).toBe('longest one family: X, 142 years');
        expect(S('de').housesHistory(5)).toBe('davon 5 mit Geschichte');
        expect(S('pl').housesLongest('X', 142)).toBe('najdłużej jedna rodzina: X, 142 lata');
        for (const l of ['cs', 'en', 'de', 'pl'] as const) {
            expect(S(l).housesTitle && S(l).housesCount(1) && S(l).rods.houses, l).toBeTruthy();
            expect(S(l).rods.mainHouse('X', '').includes('('), l).toBe(false);
        }
    });

    it('a tree without houses: no block', () => {
        expect(overviewHouses([])).toBeNull();
        const none: StromData = { persons: { vratislav: data.persons['vratislav' as PersonId]! } as StromData['persons'], partnerships: {} };
        expect(overviewHouses(collectHouses(none))).toBeNull();
    });
});
