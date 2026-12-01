/**
 * Who is living in the outputs (spec 151 K1.1, decisions A1 and A2): the table
 * of cases the app shares with strom-research (test/fixtures/living-rule-cases.json,
 * judged there over the GEDCOM the research writes). Both must give the same
 * answer for every row; the field names of the file are the research's.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyLivingPrivacy, applyOutputPrivacy, inferBirthUpperBounds, isLivingPerson, countLivingPersons, readPrivacyMark } from '../privacy.js';
import { latestYearOf, yearOf } from '../dates.js';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import type { LifeEvent, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

interface Case {
    id: string;
    firstName?: string;
    lastName?: string;
    birthDate?: string;
    deathDate?: string;
    burialDate?: string;
    /** A death the research took back: never in its GEDCOM, so nothing in the app's data. */
    retractedDeathDate?: string;
    isDeceased?: boolean;
    events?: { type?: string; date?: string }[];
    parentIds?: string[];
}
interface Cases {
    currentYear: number;
    persons: Case[];
    unions: { id: string; person1Id: string; person2Id: string; startDate?: string; events?: { type?: string; date?: string }[] }[];
    expect: Record<string, boolean>;
}

const cases = JSON.parse(readFileSync(join(__dirname, '..', '..', 'test', 'fixtures', 'living-rule-cases.json'), 'utf8')) as Cases;

/** The table as the app's own data: a burial as the life event, a retracted death left out. */
function toStromData(c: Cases): StromData {
    const persons: Record<string, Person> = {};
    for (const p of c.persons) {
        const events: LifeEvent[] = (p.events ?? []).map((e, i) => ({
            id: `${p.id}-e${i}`, type: (e.type ?? 'custom') as LifeEvent['type'], ...(e.date ? { date: e.date } : {}),
        }));
        if (p.burialDate) events.push({ id: `${p.id}-burial`, type: 'burial', date: p.burialDate });
        persons[p.id] = {
            id: p.id as PersonId,
            firstName: p.firstName ?? '',
            lastName: p.lastName ?? '',
            gender: 'male',
            isPlaceholder: false,
            partnerships: [],
            parentIds: (p.parentIds ?? []) as PersonId[],
            childIds: [],
            ...(p.birthDate ? { birthDate: p.birthDate } : {}),
            ...(p.deathDate ? { deathDate: p.deathDate } : {}),
            ...(p.isDeceased !== undefined ? { isDeceased: p.isDeceased } : {}),
            ...(events.length ? { events } : {}),
        };
    }
    for (const p of c.persons) for (const parent of p.parentIds ?? []) persons[parent].childIds.push(p.id as PersonId);
    const partnerships: Record<string, Partnership> = {};
    for (const u of c.unions) {
        partnerships[u.id] = {
            id: u.id as PartnershipId,
            person1Id: u.person1Id as PersonId,
            person2Id: u.person2Id as PersonId,
            childIds: [],
            status: 'married',
            ...(u.startDate ? { startDate: u.startDate } : {}),
            ...(u.events?.length ? { events: u.events.map((e, i) => ({ id: `${u.id}-e${i}`, type: (e.type ?? 'custom') as 'custom', ...(e.date ? { date: e.date } : {}) })) } : {}),
        } as Partnership;
        persons[u.person1Id].partnerships.push(u.id as PartnershipId);
        persons[u.person2Id].partnerships.push(u.id as PartnershipId);
    }
    return { persons, partnerships } as StromData;
}

describe('who is living: the table of cases shared with strom-research (spec 151 K1.1)', () => {
    beforeAll(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterAll(() => { vi.useRealTimers(); });

    it('has the twenty rows of the table, judged in 2026', () => {
        expect(cases.currentYear).toBe(2026);
        expect(Object.keys(cases.expect)).toHaveLength(20);
    });

    const data = toStromData(cases);
    const bounds = inferBirthUpperBounds(data);
    for (const [id, living] of Object.entries(cases.expect)) {
        const row = cases.persons.find(p => p.id === id)!;
        it(`${id} ${row.firstName} ${row.lastName}: ${living ? 'living' : 'deceased'}`, () => {
            // The year of the output is today's: the default of isLivingPerson.
            expect(isLivingPerson(data.persons[id as PersonId], undefined, bounds)).toBe(living);
            expect(isLivingPerson(data.persons[id as PersonId], cases.currentYear, bounds)).toBe(living);
        });
    }

    it('the latest possible years of birth behind the rows', () => {
        expect(bounds.get('p05')).toBe(1878);   // a child born in 1890
        expect(bounds.get('p06')).toBe(1917);   // married in 1931
        expect(bounds.get('p09')).toBe(1916);   // a grandchild born in 1940
        expect(bounds.get('p16')).toBeUndefined(); // born after 1900: no upper bound (A2)
        expect(bounds.get('p17')).toBe(1930);   // born 1910..1930: by its end (A2)
        expect(bounds.get('p18')).toBe(1950);   // buried in 1950
    });

    it('the count of the living over the table and the filter agree with the rule', () => {
        const all = Object.keys(data.persons);
        const living = all.filter(id => isLivingPerson(data.persons[id as PersonId], 2026, bounds));
        expect(countLivingPersons(data, 2026)).toBe(living.length);
        const out = applyLivingPrivacy(data, 'anonymous', 2026);
        for (const id of Object.keys(cases.expect)) {
            const masked = out.persons[id as PersonId].firstName !== data.persons[id as PersonId].firstName;
            expect(masked).toBe(cases.expect[id]);
        }
    });
});

/**
 * The table as the research writes its full GEDCOM (the same writing as its
 * test: a death with a date, `DEAT Y`, a burial, residences, weddings): the
 * app importing that file judges every row the same.
 */
function asGedcom(c: Cases): string {
    const ged = (flex: string): string => {
        if (flex.startsWith('~')) return `ABT ${flex.slice(1)}`;
        if (flex.startsWith('<')) return `BEF ${flex.slice(1)}`;
        if (flex.startsWith('>')) return `AFT ${flex.slice(1)}`;
        const range = /^(\d{3,4})(\.\.|\/)(\d{3,4})$/.exec(flex);
        if (range) return range[2] === '..' ? `BET ${range[1]} AND ${range[3]}` : `FROM ${range[1]} TO ${range[3]}`;
        return flex;
    };
    const out = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
    const fams: { partners: string[]; date?: string; children: string[] }[] = c.unions.map(u => ({ partners: [u.person1Id, u.person2Id], date: u.startDate, children: [] }));
    for (const p of c.persons) {
        if (!p.parentIds?.length) continue;
        const key = [...p.parentIds].sort().join('+');
        let f = fams.find(x => [...x.partners].sort().join('+') === key);
        if (!f) fams.push(f = { partners: [...p.parentIds], children: [] });
        f.children.push(p.id);
    }
    for (const p of c.persons) {
        out.push(`0 @${p.id}@ INDI`, `1 NAME ${p.firstName ?? ''} /${p.lastName ?? ''}/`);
        if (p.birthDate) out.push('1 BIRT', `2 DATE ${ged(p.birthDate)}`);
        if (p.deathDate) out.push('1 DEAT', `2 DATE ${ged(p.deathDate)}`);
        else if (p.isDeceased) out.push('1 DEAT Y');
        if (p.burialDate) out.push('1 BURI', `2 DATE ${ged(p.burialDate)}`);
        for (const e of p.events ?? []) if (e.date) out.push(e.type === 'residence' ? '1 RESI' : '1 EVEN', `2 DATE ${ged(e.date)}`);
    }
    fams.forEach((f, i) => {
        out.push(`0 @F${i + 1}@ FAM`, ...f.partners.map((id, k) => `1 ${k ? 'WIFE' : 'HUSB'} @${id}@`), ...f.children.map(id => `1 CHIL @${id}@`));
        if (f.date) out.push('1 MARR', `2 DATE ${ged(f.date)}`);
    });
    out.push('0 TRLR');
    return `${out.join('\n')}\n`;
}

describe('the same table through the research\'s full GEDCOM, imported by the app', () => {
    it('every row judged the same as in the table', () => {
        const data = convertToStrom(parseGedcom(asGedcom(cases))).data;
        const bounds = inferBirthUpperBounds(data);
        const byName = new Map(Object.values(data.persons).map(p => [`${p.firstName} ${p.lastName}`, p]));
        const judged = Object.fromEntries(Object.keys(cases.expect).map(id => {
            const row = cases.persons.find(p => p.id === id)!;
            const p = byName.get(`${row.firstName} ${row.lastName}`)!;
            return [id, isLivingPerson(p, cases.currentYear, bounds)];
        }));
        expect(judged).toEqual(cases.expect);
    });

    it('a death with a place only, or a cremation, imported: deceased', () => {
        const ged = ['0 HEAD', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Ivo /Beránek/', '1 DEAT', '2 PLAC Brno',
            '0 @I2@ INDI', '1 NAME Eda /Beránek/', '1 BIRT', '2 DATE 1990', '1 CREM', '0 TRLR', ''].join('\n');
        const data = convertToStrom(parseGedcom(ged)).data;
        for (const p of Object.values(data.persons)) expect(isLivingPerson(p, 2026, inferBirthUpperBounds(data))).toBe(false);
    });
});

describe('the table through the app\'s own GEDCOM and back (spec 151 K1.1)', () => {
    it('a manual Deceased goes out as DEAT Y and every row comes back judged the same', () => {
        const data = toStromData(cases);
        const ged = exportToGedcom(data).content;
        const manual = cases.persons.filter(p => p.isDeceased === true && !p.deathDate);
        expect(manual.length).toBeGreaterThan(0);
        const blocks = ged.split(/\n(?=0 )/);
        for (const p of manual) {
            const block = blocks.find(b => b.includes(`1 NAME ${p.firstName ?? ''} /${p.lastName ?? ''}/`))!;
            expect(block, p.id).toMatch(/^1 DEAT Y$/m);
        }
        const back = convertToStrom(parseGedcom(ged)).data;
        const bounds = inferBirthUpperBounds(back);
        const byName = new Map(Object.values(back.persons).map(p => [`${p.firstName} ${p.lastName}`, p]));
        const judged = Object.fromEntries(Object.keys(cases.expect).map(id => {
            const row = cases.persons.find(p => p.id === id)!;
            return [id, isLivingPerson(byName.get(`${row.firstName} ${row.lastName}`)!, cases.currentYear, bounds)];
        }));
        expect(judged).toEqual(cases.expect);
    });

    it('a bare DEAT, a bare BURI and BURI Y imported: deceased', () => {
        const ged = ['0 HEAD', '1 CHAR UTF-8', '0 @I1@ INDI', '1 NAME Ivo /Beránek/', '1 BIRT', '2 DATE 1990', '1 DEAT',
            '0 @I2@ INDI', '1 NAME Eda /Beránek/', '1 BIRT', '2 DATE 1990', '1 BURI',
            '0 @I3@ INDI', '1 NAME Ota /Beránek/', '1 BIRT', '2 DATE 1990', '1 BURI Y', '0 TRLR', ''].join('\n');
        const data = convertToStrom(parseGedcom(ged)).data;
        expect(Object.keys(data.persons)).toHaveLength(3);
        for (const p of Object.values(data.persons)) expect(isLivingPerson(p, 2026, inferBirthUpperBounds(data)), p.firstName).toBe(false);
    });
});

describe('the rule beyond the table (spec 151 A1, A2)', () => {
    const base = (over: Partial<Person> = {}): Person => ({
        id: 'x' as PersonId, firstName: 'Ivo', lastName: 'Beránek', gender: 'male', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...over,
    });

    it('a cremation, a place of death without a date (GEDCOM DEAT with a place only) mean deceased', () => {
        expect(isLivingPerson(base({ events: [{ id: 'e', type: 'cremation' }] }), 2026)).toBe(false);
        expect(isLivingPerson(base({ birthDate: '1990', events: [{ id: 'e', type: 'burial' }] }), 2026)).toBe(false);
        expect(isLivingPerson(base({ deathPlace: 'Brno' }), 2026)).toBe(false);
    });

    it('a manual "Living" still wins over a burial', () => {
        expect(isLivingPerson(base({ isDeceased: false, events: [{ id: 'e', type: 'burial', date: '1950' }] }), 2026)).toBe(true);
    });

    it('a period by its end, a period from a year by its start', () => {
        expect(isLivingPerson(base({ birthDate: '1900/1930' }), 2026)).toBe(true);
        const d: StromData = { persons: { x: base({ events: [{ id: 'e', type: 'residence', date: '1910/' }] }) }, partnerships: {} } as StromData;
        expect(inferBirthUpperBounds(d).get('x')).toBe(1910);
    });

    it('a divorce filed or an annulment does not bound the partners (as the research)', () => {
        const a = base({ id: 'a' as PersonId, partnerships: ['u' as PartnershipId] });
        const b = base({ id: 'b' as PersonId, partnerships: ['u' as PartnershipId] });
        const u = {
            id: 'u' as PartnershipId, person1Id: a.id, person2Id: b.id, childIds: [], status: 'divorced',
            events: [{ id: 'd', type: 'divorceFiled', date: '1925' }, { id: 'n', type: 'annulment', date: '1926' }],
        } as unknown as Partnership;
        const d = { persons: { a, b }, partnerships: { u } } as unknown as StromData;
        expect(inferBirthUpperBounds(d).get('a')).toBeUndefined();
        expect(isLivingPerson(a, 2026, inferBirthUpperBounds(d))).toBe(true);
    });
});

describe('latestYearOf (spec 151 A2) beside yearOf', () => {
    it('reads the latest year a date can mean', () => {
        expect(latestYearOf('1950-03-12')).toBe(1950);
        expect(latestYearOf('~1915')).toBe(1915);
        expect(latestYearOf('<1920')).toBe(1920);
        expect(latestYearOf('>1900')).toBeNull();
        expect(latestYearOf('1910..1930')).toBe(1930);
        expect(latestYearOf('1910/1930')).toBe(1930);
        expect(latestYearOf('1910/')).toBe(1910);
        expect(latestYearOf('/1930')).toBe(1930);
        expect(latestYearOf('')).toBeNull();
        expect(latestYearOf(undefined)).toBeNull();
    });
    it('leaves yearOf as it was (the start of a range)', () => {
        expect(yearOf('1910..1930')).toBe(1910);
        expect(yearOf('>1900')).toBe(1900);
    });
});

describe('"Leave out the living" over the table of cases (spec 151 P2, K1.1)', () => {
    beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(`${cases.currentYear}-06-15T12:00:00Z`)); });
    afterAll(() => { vi.useRealTimers(); });

    it('exactly the rows the rule takes for deceased stay; the mark counts the rows it takes for living', () => {
        const data = toStromData(cases);
        const out = applyOutputPrivacy(data, 'omit', cases.currentYear);
        const kept = new Set(Object.values(out.persons).filter(p => !p.isPlaceholder).map(p => p.id as string));
        for (const [id, living] of Object.entries(cases.expect)) expect(kept.has(id), id).toBe(!living);
        // The data has more people than the judged rows (their parents): the mark counts every one the rule takes for living.
        const bounds = inferBirthUpperBounds(data);
        const living = Object.values(data.persons).filter(p => isLivingPerson(p, cases.currentYear, bounds));
        for (const p of living) expect(kept.has(p.id), p.id).toBe(false);
        expect(Object.keys(data.persons).length - kept.size).toBe(living.length);
        expect(readPrivacyMark(out)).toEqual({ mode: 'omit', living: countLivingPersons(data, cases.currentYear) });
        for (const u of Object.values(out.partnerships)) {
            expect(out.persons[u.person1Id], u.id).toBeDefined();
            expect(out.persons[u.person2Id], u.id).toBeDefined();
        }
    });
});
