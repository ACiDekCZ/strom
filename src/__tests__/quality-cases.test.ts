/**
 * The tree checks of spec 196 (K1.1 alternative birth/death records, K2.1/K2.2
 * siblings of one name, K3.1 siblings born too close, K4.1 a surname after the
 * husband, K5.1 exhumation) on the cases shared with Strom Research
 * (test/fixtures/quality/cases.json, a byte-identical copy of the research's original):
 * every case read by the GEDCOM parser gives exactly its findings of the
 * kinds the app computes, also decomposed (NFD). Then the edges the cases do
 * not pin down. Invented data only.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { qualityFinding, translateValidationType, validateTreeData, type ValidationIssue } from '../validation.js';
import { setLanguage, type Language } from '../strings.js';
import { issueTargets } from '../ui/table-view/table-checks.js';
import { Person, PersonId, StromData } from '../types.js';

const here = dirname(fileURLToPath(import.meta.url));
const CASES = join(here, '..', '..', 'test', 'fixtures', 'quality', 'cases.json');

interface Finding { kind: string; persons: string[]; subject?: string }
interface Cases { kinds: string[]; cases: { name: string; ged: string; findings: Finding[] }[] }

const shared = JSON.parse(readFileSync(CASES, 'utf8')) as Cases;
const importGed = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;

/** The findings of the given kinds, people as their REFN, in one order. */
function findingsOf(data: StromData, kinds: readonly string[], issues = validateTreeData(data).issues): Finding[] {
    const refn = (id: string): string => data.persons[id as PersonId]?.refn ?? id;
    return issues.filter(i => kinds.includes(i.type)).map(i => {
        const key = qualityFinding(i);
        return { kind: key.kind, persons: key.persons.map(refn).sort(), ...(key.subject ? { subject: key.subject } : {}) };
    }).sort(byKey);
}
const byKey = (a: Finding, b: Finding): number => JSON.stringify(a).localeCompare(JSON.stringify(b));

describe('the shared cases of spec 196 (test/fixtures/quality/cases.json)', () => {
    it('has every case of the minimum', () => {
        expect(shared.cases.length).toBeGreaterThanOrEqual(27);
        expect(shared.kinds).toEqual(expect.arrayContaining(['altBirthDiffers', 'altDeathDiffers', 'sameNameSibling',
            'siblingsTooClose', 'surnameAsHusband', 'eventAfterDeath', 'possibleDuplicate']));
    });

    for (const c of shared.cases) {
        it(c.name, () => {
            const want = [...c.findings].sort(byKey);
            expect(findingsOf(importGed(c.ged), shared.kinds)).toEqual(want);
            expect(findingsOf(importGed(c.ged.normalize('NFD')), shared.kinds), 'NFD').toEqual(want);
        });
    }

    it('the summary leaves out the lead of K4.1 and keeps the rest', () => {
        const c = shared.cases.find(x => x.findings.some(f => f.kind === 'surnameAsHusband'))!;
        const data = importGed(c.ged);
        expect(findingsOf(data, ['surnameAsHusband'], validateTreeData(data, { summary: true }).issues)).toEqual([]);
        const k3 = shared.cases.find(x => x.findings.some(f => f.kind === 'siblingsTooClose'))!;
        const d3 = importGed(k3.ged);
        expect(findingsOf(d3, shared.kinds, validateTreeData(d3, { summary: true }).issues)).toEqual(k3.findings);
    });
});

// ==================== edges ====================

let seq = 0;
// Development only: the copy must stay byte-identical to the research's
// original. CI has no research checkout next to the app, so it skips.
const RESEARCH_CASES = join(here, '..', '..', '..', 'strom-research', 'test', 'fixtures', 'quality', 'cases.json');
describe.skipIf(!existsSync(RESEARCH_CASES))('copy of the research\'s shared cases', () => {
    it('cases.json is byte-identical to ../strom-research', () => {
        expect(readFileSync(CASES).equals(readFileSync(RESEARCH_CASES)),
            'test/fixtures/quality/cases.json differs from strom-research/test/fixtures/quality/cases.json').toBe(true);
    });
});

const person = (first: string, last: string, gender: Person['gender'], extra: Partial<Person> = {}): Person => ({
    id: `p${++seq}` as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false,
    partnerships: [], parentIds: [], childIds: [], ...extra,
});
const tree = (...people: Person[]): StromData => ({ persons: Object.fromEntries(people.map(p => [p.id, p])), partnerships: {} });
const childOf = (parent: Person, ...children: Person[]): void => {
    for (const c of children) { c.parentIds.push(parent.id); parent.childIds.push(c.id); }
};
const issuesOf = (data: StromData, type: string): ValidationIssue[] => validateTreeData(data).issues.filter(i => i.type === type);
const alt = (label: string, date?: string) => ({ id: `e${++seq}`, type: 'custom' as const, customLabel: label, ...(date ? { date } : {}) });

afterEach(() => setLanguage('en'));

describe('K1.1 alternative birth and death records', () => {
    it('the label of any language counts, whatever the UI language; the finding carries the year, the field and the dates as written', () => {
        for (const label of ['Birth (alternative record)', 'Narození (alternativní záznam)', 'Geburt (alternativer Eintrag)',
            'Urodzenie (alternatywny zapis)', '  NAROZENÍ (alternativní záznam) ']) {
            setLanguage('de');
            const p = person('Bořivoj', 'Smrkovec', 'male', { birthDate: '1850-03-12', events: [alt(label, '1848')] });
            const [issue, ...rest] = issuesOf(tree(p), 'altBirthDiffers');
            expect(rest, label).toEqual([]);
            expect(issue.year).toBe(1848);
            expect(issue.field).toBe('birth');
            expect(issue.detail).toBe('* 1850-03-12 / 1848');
            expect(qualityFinding(issue)).toEqual({ kind: 'altBirthDiffers', persons: [p.id], subject: '1848' });
        }
    });

    it('~1849 reaches 1851 and so overlaps 1850: no finding; a range by its earliest year', () => {
        const p = person('Bořivoj', 'Smrkovec', 'male', { birthDate: '1850', events: [alt('Birth (alternative record)', '~1849')] });
        expect(issuesOf(tree(p), 'altBirthDiffers')).toEqual([]);
        const q = person('Bořivoj', 'Smrkovec', 'male', { birthDate: '1855', events: [alt('Birth (alternative record)', '1849..1851')] });
        expect(issuesOf(tree(q), 'altBirthDiffers').map(i => i.year)).toEqual([1849]);
    });

    it('one finding for two alternatives of one year; the death side by the death date', () => {
        const p = person('Bořivoj', 'Smrkovec', 'male', {
            birthDate: '1830', deathDate: '1901-05-02',
            events: [alt('Death (alternative record)', '1902-01-01'), alt('Úmrtí (alternativní záznam)', '1902-06'), alt('Death (alternative record)', '1901-05')],
        });
        const issues = issuesOf(tree(p), 'altDeathDiffers');
        expect(issues.map(i => [i.year, i.field])).toEqual([[1902, 'death']]);
        expect(issuesOf(tree(p), 'eventAfterDeath')).toEqual([]);
    });

    it('no main date, an open conflict of the research on the fact: none; a decided one does not hide it', () => {
        const noMain = person('Bořivoj', 'Smrkovec', 'male', { events: [alt('Birth (alternative record)', '1849')] });
        expect(issuesOf(tree(noMain), 'altBirthDiffers')).toEqual([]);
        const conflict = (status: 'open' | 'decided') => person('Bořivoj', 'Smrkovec', 'male', {
            birthDate: '1850', events: [alt('Birth (alternative record)', '1848')],
            research: { conflicts: [{ id: 'X0001', fact: 'BIRT', status } as never] },
        });
        expect(issuesOf(tree(conflict('open')), 'altBirthDiffers')).toEqual([]);
        expect(issuesOf(tree(conflict('decided')), 'altBirthDiffers')).toHaveLength(1);
    });

    it('a placeholder is not checked', () => {
        const p = person('', '', 'male', { isPlaceholder: true, birthDate: '1850', events: [alt('Birth (alternative record)', '1848')] });
        expect(issuesOf(tree(p), 'altBirthDiffers')).toEqual([]);
    });
});

describe('K2.1 siblings of the same given name', () => {
    it('three of one name: each pair by the rule; diacritics and case do not matter', () => {
        const father = person('Václav', 'Smrkovec', 'male');
        const a = person('Josef', 'Smrkovec', 'male', { birthDate: '1801' });
        const b = person('JOSEF', 'Smrkovec', 'male', { birthDate: '1805', deathDate: '1806' });
        const c = person('Jósef', 'Smrkovec', 'male', { birthDate: '1809' });
        childOf(father, a, b, c);
        const pairs = issuesOf(tree(father, a, b, c), 'sameNameSibling').map(i => i.personIds);
        expect(pairs).toEqual(expect.arrayContaining([[a.id, b.id], [a.id, c.id]]));
        expect(pairs).toHaveLength(2);   // b died before c was born
    });

    it('a common mother counts, another father too; step and foster links make no siblings; the pair is reported once', () => {
        const mother = person('Marie', 'Lomnavská', 'female');
        const f1 = person('Václav', 'Smrkovec', 'male');
        const a = person('Josef', 'Smrkovec', 'male', { birthDate: '1801' });
        const b = person('Josef', 'Kozlotínský', 'male', { birthDate: '1809' });
        childOf(mother, a, b);
        childOf(f1, a);
        expect(issuesOf(tree(mother, f1, a, b), 'sameNameSibling')).toHaveLength(1);
        for (const rel of ['step', 'foster', 'adoptive'] as const) {
            const m = person('Marie', 'Lomnavská', 'female');
            const x = person('Josef', 'Smrkovec', 'male', { birthDate: '1801' });
            const y = person('Josef', 'Smrkovec', 'male', { birthDate: '1809', parentRelTypes: {} });
            childOf(m, x, y);
            y.parentRelTypes = { [m.id]: rel };
            expect(issuesOf(tree(m, x, y), 'sameNameSibling'), rel).toEqual([]);
        }
        const both = person('Václav', 'Smrkovec', 'male');
        const m2 = person('Marie', 'Lomnavská', 'female');
        const x = person('Josef', 'Smrkovec', 'male', { birthDate: '1801' });
        const y = person('Josef', 'Smrkovec', 'male', { birthDate: '1809' });
        childOf(both, x, y);
        childOf(m2, x, y);
        expect(issuesOf(tree(both, m2, x, y), 'sameNameSibling')).toHaveLength(1);
    });

    it('a burial dates the death of the elder; another sex is no pair; no year: none', () => {
        const father = person('Václav', 'Smrkovec', 'male');
        const a = person('Josef', 'Smrkovec', 'male', { birthDate: '1801', events: [{ id: 'b1', type: 'burial', date: '1802' }] });
        const b = person('Josef', 'Smrkovec', 'male', { birthDate: '1805' });
        const c = person('Josef', 'Smrkovec', 'female', { birthDate: '1809' });
        const d = person('Josef', 'Smrkovec', 'male');
        childOf(father, a, b, c, d);
        const pairs = issuesOf(tree(father, a, b, c, d), 'sameNameSibling').map(i => i.personIds);
        expect(pairs).toEqual([]);   // a buried before b; c another sex; d no year
    });
});

describe('K3.1 siblings born less than nine months apart', () => {
    const family = (...dates: string[]) => {
        const mother = person('Marie', 'Lomnavská', 'female');
        const kids = dates.map((d, k) => person(`Dítě${k}`, 'Lomnavský', 'unknown', { birthDate: d }));
        childOf(mother, ...kids);
        return { data: tree(mother, ...kids), kids };
    };

    it('nine calendar months from the earliest day: 10 MAR → before 10 DEC; the end of a month clamps', () => {
        expect(issuesOf(family('1850-03-10', '1850-12-09').data, 'siblingsTooClose')).toHaveLength(1);
        expect(issuesOf(family('1850-03-10', '1850-12-10').data, 'siblingsTooClose')).toEqual([]);
        expect(issuesOf(family('1850-05-31', '1851-02-27').data, 'siblingsTooClose')).toHaveLength(1);
        expect(issuesOf(family('1850-05-31', '1851-02-28').data, 'siblingsTooClose')).toEqual([]);
    });

    it('a qualifier, a range or only the year: none; a father alone: none', () => {
        expect(issuesOf(family('1850-03-10', '~1850-06').data, 'siblingsTooClose')).toEqual([]);
        expect(issuesOf(family('1850-03-10', '1850-06..1850-07').data, 'siblingsTooClose')).toEqual([]);
        expect(issuesOf(family('1850', '1850-06').data, 'siblingsTooClose')).toEqual([]);
        const father = person('Václav', 'Smrkovec', 'male');
        const a = person('Anna', 'Smrkovcová', 'female', { birthDate: '1850-03-10' });
        const b = person('Karel', 'Smrkovec', 'male', { birthDate: '1850-06-10' });
        childOf(father, a, b);
        expect(issuesOf(tree(father, a, b), 'siblingsTooClose')).toEqual([]);
    });

    it('the finding names the earlier first, with both dates as written', () => {
        const { data, kids } = family('1850-11', '1850-03-10');
        const [issue] = issuesOf(data, 'siblingsTooClose');
        expect(issue.personIds).toEqual([kids[1].id, kids[0].id]);
        expect(issue.detail).toBe('* 1850-03-10 / * 1850-11');
        expect(issue.severity).toBe('warning');
    });
});

describe('K4.1 the birth surname may be the husband\'s', () => {
    const couple = (wife: Person, husband: Person, status: 'married' | 'divorced' | 'partners' = 'married'): StromData => {
        const data = tree(wife, husband);
        data.partnerships = { u1: { id: 'u1', person1Id: husband.id, person2Id: wife.id, status, childIds: [] } } as never;
        wife.partnerships.push('u1' as never);
        husband.partnerships.push('u1' as never);
        return data;
    };

    it('a lead (info) keyed by the wife and the husband; also a divorced marriage; partners only: none', () => {
        const w = person('Marie', 'Nováková', 'female');
        const h = person('Jan', 'Novák', 'male');
        const [issue] = issuesOf(couple(w, h), 'surnameAsHusband');
        expect(issue.severity).toBe('info');
        expect(issue.detail).toBe('Nováková ~ Novák');
        expect(qualityFinding(issue)).toEqual({ kind: 'surnameAsHusband', persons: [w.id, h.id].sort() });
        expect(issuesOf(couple(person('Marie', 'Nováková', 'female'), person('Jan', 'Novák', 'male'), 'divorced'), 'surnameAsHusband')).toHaveLength(1);
        expect(issuesOf(couple(person('Marie', 'Nováková', 'female'), person('Jan', 'Novák', 'male'), 'partners'), 'surnameAsHusband')).toEqual([]);
    });

    it('a step father does not count as her father; a married surname does not change the rule', () => {
        const w = person('Marie', 'Nováková', 'female', { marriedSurname: 'Nováková' });
        const h = person('Jan', 'Novák', 'male');
        const step = person('Václav', 'Novák', 'male');
        const data = couple(w, h);
        data.persons[step.id] = step;
        childOf(step, w);
        w.parentRelTypes = { [step.id]: 'step' };
        expect(issuesOf(data, 'surnameAsHusband')).toHaveLength(1);
    });
});

describe('texts and the table of spec 196', () => {
    it('every new kind has a title in every language, none addressing anyone', () => {
        const kinds = ['altBirthDiffers', 'altDeathDiffers', 'sameNameSibling', 'siblingsTooClose', 'surnameAsHusband'];
        const addressing: Record<Language, RegExp> = {
            en: /\b(you|your)\b/i, cs: /\b(vy|ty|váš|vaše|tvůj|tvoje)\b/i, de: /\b(Sie|Ihr|Ihre|du|dein)\b/, pl: /\b(ty|twój|pan|pani)\b/i,
        };
        for (const lang of ['en', 'cs', 'de', 'pl'] as Language[]) {
            setLanguage(lang);
            for (const kind of kinds) {
                const title = translateValidationType(kind);
                expect(title, `${lang} ${kind}`).not.toBe(kind);
                expect(title, `${lang} ${kind}`).not.toMatch(addressing[lang]);
            }
        }
    });

    it('the table marks the cells: the date, both births, both names, the wife\'s name and birth surname', () => {
        const at = (issue: Partial<ValidationIssue>) => issueTargets({ id: 'i', severity: 'warning', message: '', ...issue } as ValidationIssue, tree())
            .map(t => `${t.id}:${t.col}`);
        expect(at({ type: 'altBirthDiffers', personIds: ['a' as PersonId] })).toEqual(['a:bDate']);
        expect(at({ type: 'altDeathDiffers', personIds: ['a' as PersonId] })).toEqual(['a:dDate']);
        expect(at({ type: 'siblingsTooClose', personIds: ['a', 'b'] as PersonId[] })).toEqual(['a:bDate', 'b:bDate']);
        expect(at({ type: 'sameNameSibling', personIds: ['a', 'b'] as PersonId[] })).toEqual(['a:name', 'b:name']);
        expect(at({ type: 'surnameAsHusband', personIds: ['w', 'h'] as PersonId[] })).toEqual(['w:name', 'w:birthSurname']);
    });
});
