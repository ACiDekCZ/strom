/**
 * Anniversaries and "on this day" — pure, with a fixed injected `today`.
 */

import { describe, it, expect } from 'vitest';
import {
    upcomingAnniversaries, onThisDay, anniversaryDotLit, anniversaryListFingerprint, localDayKey,
    anniversaryCircle, circlePerson, withinCircle,
} from '../anniversaries.js';
import { StromData, PersonId, PartnershipId, Person, Partnership, Gender } from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';

interface POpts {
    birthDate?: string; deathDate?: string; isDeceased?: boolean; partnerships?: string[];
}
function person(id: string, first: string, gender: Gender, o: POpts = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: 'Test', gender, isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: (o.partnerships ?? []) as PartnershipId[],
        ...(o.birthDate ? { birthDate: o.birthDate } : {}),
        ...(o.deathDate ? { deathDate: o.deathDate } : {}),
        ...(o.isDeceased !== undefined ? { isDeceased: o.isDeceased } : {}),
    };
}
function union(id: string, p1: string, p2: string, startDate?: string): Partnership {
    return {
        id: id as PartnershipId, person1Id: p1 as PersonId, person2Id: p2 as PersonId,
        childIds: [], status: 'married', ...(startDate ? { startDate } : {}),
    };
}
function data(persons: Person[], partnerships: Partnership[] = []): StromData {
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: Object.fromEntries(partnerships.map(u => [u.id, u])) as StromData['partnerships'],
    };
}

const TODAY = new Date(2026, 5, 15);  // 15 June 2026 (month is 0-based)

describe('upcomingAnniversaries', () => {
    it('includes a living person\'s birthday tomorrow with the age they turn', () => {
        const p = person('a', 'Anna', 'female', { birthDate: '1990-06-16' });
        const res = upcomingAnniversaries(data([p]), TODAY);
        expect(res).toHaveLength(1);
        expect(res[0]).toMatchObject({ type: 'birthday', personIds: ['a'], years: 36, daysUntil: 1 });
    });

    it('includes a living couple\'s wedding anniversary', () => {
        const h = person('h', 'Jan', 'male', { birthDate: '1988-01-01', partnerships: ['u1'] });
        const w = person('w', 'Eva', 'female', { birthDate: '1990-01-01', partnerships: ['u1'] });
        const res = upcomingAnniversaries(data([h, w], [union('u1', 'h', 'w', '2010-06-20')]), TODAY);
        const wedding = res.find(r => r.type === 'wedding');
        expect(wedding).toMatchObject({ years: 16, personIds: ['h', 'w'], daysUntil: 5 });
    });

    it('includes a round birth milestone of a deceased person, not an off-round one', () => {
        const round = person('r', 'Karel', 'male', { birthDate: '1926-06-20', deathDate: '1990' });   // turns 100
        const offRound = person('o', 'Josef', 'male', { birthDate: '1930-06-20', deathDate: '1995' }); // 96, skipped
        const res = upcomingAnniversaries(data([round, offRound]), TODAY);
        const milestones = res.filter(r => r.type === 'birth-milestone');
        expect(milestones).toHaveLength(1);
        expect(milestones[0]).toMatchObject({ personIds: ['r'], years: 100 });
    });

    it('skips year-only flex dates (no month/day)', () => {
        const p = person('a', 'Anna', 'female', { birthDate: '1990' });
        expect(upcomingAnniversaries(data([p]), TODAY)).toHaveLength(0);
    });

    it('sorts by soonest first', () => {
        const soon = person('s', 'Soon', 'male', { birthDate: '2000-06-16' });
        const later = person('l', 'Later', 'male', { birthDate: '2000-07-01' });
        const res = upcomingAnniversaries(data([later, soon]), TODAY);
        expect(res.map(r => r.personIds[0])).toEqual(['s', 'l']);
    });

    it('wraps across the year boundary within the horizon', () => {
        const nye = new Date(2026, 11, 29);  // 29 Dec 2026
        const p = person('a', 'Anna', 'female', { birthDate: '1990-01-05' });
        const res = upcomingAnniversaries(data([p]), nye, 30);
        expect(res).toHaveLength(1);
        expect(res[0].daysUntil).toBe(7);
        expect(res[0].date.getFullYear()).toBe(2027);
    });

    it('respects the horizon (birthday beyond it is excluded)', () => {
        const p = person('a', 'Anna', 'female', { birthDate: '1990-08-01' });  // ~47 days out
        expect(upcomingAnniversaries(data([p]), TODAY, 30)).toHaveLength(0);
    });
});

describe('onThisDay', () => {
    it('returns births/deaths/weddings exactly on today\'s month and day', () => {
        const born = person('b', 'Old', 'male', { birthDate: '1900-06-15', deathDate: '1980-01-01' });
        const other = person('x', 'Nope', 'male', { birthDate: '1900-06-16' });
        const res = onThisDay(data([born, other]), TODAY);
        expect(res).toHaveLength(1);
        expect(res[0]).toMatchObject({ type: 'birth', personIds: ['b'], years: 126 });
    });

    it('returns nothing when no event matches the day', () => {
        const p = person('a', 'Anna', 'female', { birthDate: '1990-01-05' });
        expect(onThisDay(data([p]), TODAY)).toHaveLength(0);
    });
});

describe('death anniversaries (opt-in)', () => {
    it('yearly death anniversaries appear only when includeDeaths is on', () => {
        // A person who died on a date ~5 days out, 7 years ago (not a milestone).
        const today = new Date('2026-06-01T00:00:00');
        const data = {
            persons: {
                p1: { id: 'p1', firstName: 'A', lastName: 'B', gender: 'male', isPlaceholder: false,
                      parentIds: [], childIds: [], partnerships: [], deathDate: '2019-06-05' } as any,
            },
            partnerships: {},
        } as any;
        const without = upcomingAnniversaries(data, today, 30, false).filter(a => a.type === 'death');
        expect(without).toHaveLength(0);
        const withDeaths = upcomingAnniversaries(data, today, 30, true).filter(a => a.type === 'death');
        expect(withDeaths).toHaveLength(1);
        expect(withDeaths[0].years).toBe(7);
    });

    it('round milestones still surface without the setting (as death-milestone)', () => {
        const today = new Date('2026-06-01T00:00:00');
        const data = {
            persons: { p1: { id: 'p1', firstName: 'A', lastName: 'B', gender: 'male', isPlaceholder: false,
                parentIds: [], childIds: [], partnerships: [], deathDate: '1976-06-05' } as any },
            partnerships: {},
        } as any;
        const ms = upcomingAnniversaries(data, today, 30, false);
        expect(ms.some(a => a.type === 'death-milestone' && a.years === 50)).toBe(true);
        // With the setting on, the milestone is NOT duplicated as a plain death.
        const on = upcomingAnniversaries(data, today, 30, true);
        expect(on.filter(a => a.personIds[0] === 'p1' && a.daysUntil === ms[0].daysUntil)).toHaveLength(1);
    });
});

describe('the menu dot after the anniversaries were opened (T51)', () => {
    // Mid-afternoon local time: a day key must not slip across midnight UTC.
    const NOW = new Date(2026, 5, 15, 14, 30);
    const anna = person('a', 'Anna', 'female', { birthDate: '1990-06-17' });
    const jan = person('j', 'Jan', 'male', { birthDate: '1985-06-19' });
    const seenNow = (d: StromData, now = NOW) =>
        ({ day: localDayKey(now), list: anniversaryListFingerprint(upcomingAnniversaries(d, now, 7)) });

    it('is lit while anniversaries are coming up and the list was never opened', () => {
        expect(anniversaryDotLit(upcomingAnniversaries(data([anna]), NOW, 7), NOW, null)).toBe(true);
    });

    it('stays out without anniversaries, opened or not', () => {
        expect(anniversaryDotLit([], NOW, null)).toBe(false);
    });

    it('goes out once opened, the same day and the same list (later that day too)', () => {
        const d = data([anna, jan]);
        const seen = seenNow(d);
        const evening = new Date(2026, 5, 15, 23, 10);
        expect(anniversaryDotLit(upcomingAnniversaries(d, NOW, 7), NOW, seen)).toBe(false);
        expect(anniversaryDotLit(upcomingAnniversaries(d, evening, 7), evening, seen)).toBe(false);
    });

    it('is lit again the next day, though the list is the same', () => {
        const d = data([anna]);
        const seen = seenNow(d);
        const tomorrow = new Date(2026, 5, 16, 9, 15);
        const items = upcomingAnniversaries(d, tomorrow, 7);
        expect(anniversaryListFingerprint(items)).toBe(seen.list);
        expect(anniversaryDotLit(items, tomorrow, seen)).toBe(true);
    });

    it('is lit again when the list changes: a new anniversary, a date moved, one gone', () => {
        const seen = seenNow(data([anna]));
        expect(anniversaryDotLit(upcomingAnniversaries(data([anna, jan]), NOW, 7), NOW, seen)).toBe(true);
        const moved = person('a', 'Anna', 'female', { birthDate: '1990-06-18' });
        expect(anniversaryDotLit(upcomingAnniversaries(data([moved]), NOW, 7), NOW, seen)).toBe(true);
        const seenBoth = seenNow(data([anna, jan]));
        expect(anniversaryDotLit(upcomingAnniversaries(data([anna]), NOW, 7), NOW, seenBoth)).toBe(true);
    });

    it('the fingerprint does not depend on the order of the list', () => {
        const items = upcomingAnniversaries(data([anna, jan]), NOW, 7);
        expect(anniversaryListFingerprint([...items].reverse())).toBe(anniversaryListFingerprint(items));
    });

    it('the day key is the local calendar day', () => {
        expect(localDayKey(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05');
    });
});

describe('only relatives of the default person and their partners (spec 078)', () => {
    /**
     * me: parents dad + mom; uncle (dad's brother) + his wife aunt, their son cousin + wife cousinWife; my wife, our
     * daughter; the wife's father inLaw; a stranger. Everyone born on 16 June.
     */
    const family = (defaultPersonId?: string): StromData => {
        const born = { birthDate: '1990-06-16' };
        const ids: [string, Gender, string[], string[]][] = [
            ['grandpa', 'male', [], ['dad', 'uncle']], ['dad', 'male', ['grandpa'], ['me']], ['mom', 'female', [], ['me']],
            ['uncle', 'male', ['grandpa'], ['cousin']], ['aunt', 'female', [], ['cousin']], ['cousin', 'male', ['uncle', 'aunt'], []],
            ['cousinWife', 'female', [], []], ['me', 'male', ['dad', 'mom'], ['kid']], ['wife', 'female', ['inLaw', 'inLawWife'], ['kid']],
            ['kid', 'female', ['me', 'wife'], []], ['inLaw', 'male', [], ['wife']], ['inLawWife', 'female', [], ['wife']], ['stranger', 'male', [], []],
        ];
        const persons = ids.map(([id, g, parents, children]) => ({
            ...person(id, id, g, born), parentIds: parents as PersonId[], childIds: children as PersonId[] }));
        const d = data(persons, [
            union('u1', 'cousin', 'cousinWife', '2010-06-17'), union('u2', 'me', 'wife', '2010-06-17'),
            union('u3', 'inLaw', 'inLawWife', '2010-06-17'), union('u4', 'dad', 'mom', '2010-06-17'), union('u5', 'uncle', 'aunt', '2010-06-17'),
        ]);
        return defaultPersonId === undefined ? d : { ...d, defaultPersonId: defaultPersonId as PersonId };
    };
    const shown = (d: StromData) => {
        const items = withinCircle(upcomingAnniversaries(d, TODAY), anniversaryCircle(d));
        return {
            people: items.filter(i => i.type !== 'wedding').map(i => i.personIds[0] as string).sort(),
            weddings: items.filter(i => i.type === 'wedding').map(i => i.personIds.join('+')).sort(),
        };
    };

    it('blood relatives of any degree, the person and all their partners stay; in-laws\' families and strangers go (K1.2)', () => {
        expect(shown(family('me')).people).toEqual(['aunt', 'cousin', 'cousinWife', 'dad', 'grandpa', 'kid', 'me', 'mom', 'uncle', 'wife']);
    });

    it('a wedding stays when at least one of the couple is a blood relative (K1.2)', () => {
        expect(shown(family('me')).weddings).toEqual(['cousin+cousinWife', 'dad+mom', 'me+wife', 'uncle+aunt']);
    });

    it('"on this day" goes by the same people (K1.3)', () => {
        const d = family('me');
        const day = withinCircle(onThisDay(d, new Date(2026, 5, 16)), anniversaryCircle(d)).map(e => e.personIds[0]);
        expect(day).toContain('cousinWife');
        expect(day).not.toContain('inLaw');
        expect(day).not.toContain('stranger');
    });

    it('no specific default person, or one not in the tree: nothing is hidden, and why (K1.4)', () => {
        for (const [id, why] of [[undefined, 'notSet'], [LAST_FOCUSED, 'notSet'], ['gone', 'missing']] as const) {
            const d = family(id);
            expect(circlePerson(d)).toEqual({ none: why });
            expect(anniversaryCircle(d)).toBeNull();
            expect(shown(d).people).toHaveLength(13);
            expect(shown(d).weddings).toHaveLength(5);
        }
        expect(circlePerson(family('me'))).toEqual({ id: 'me' });
    });
});
