/**
 * Both surnames as one official name (spec 192, K1.1–K1.9, P2):
 * Person.primaryName 'both' — "Jana Zástěrová Lhotová" (the surname after
 * marriage, then the birth one) wherever the name shows, whatever the
 * Settings' surname display; found under either surname and the whole;
 * GEDCOM: a file has the official name of two first (`TYPE birth` and
 * `TYPE married` beside it), the research gets today's names with
 * `2 _STROM_PRIMARY BOTH`; a research without `person.primary.both` keeps it
 * here. A tree without the choice exports as before. Invented data only.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { migrateData } from '../data.js';
import { keepMarriedSurname, keepPrimaryName, PRIMARY_BOTH_FEATURE, PRIMARY_NAME_FEATURE } from '../research-link.js';
import {
    shownName, shownNameFull, shownNameParts, shownSurnameIsBirth, showsBothSurnames, shownInitials, nameHtml,
} from '../person-name.js';
import { hiddenSurnameMatchHtml } from '../person-picker.js';
import { surnameMatchesQuery, nameMatchesQuery } from '../name-search.js';
import { findMatches } from '../merge/matching.js';
import { buildPersonsCsv } from '../csv-export.js';
import { setLanguage } from '../strings.js';
import { Person, PrimaryName, StromData, SurnameDisplay } from '../types.js';
import { toPersonId } from '../ids.js';
import { bothSurnames, isPrimaryName, mergedPrimaryName } from '../model-values.js';

const importGed = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
const people = (data: StromData): Person[] => Object.values(data.persons);
const GED = (lines: string[], source = 'MYHERITAGE'): string =>
    ['0 HEAD', `1 SOUR ${source}`, '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', ...lines, '0 TRLR'].join('\n');
const byFirst = (data: StromData, first: string): Person => people(data).find(p => p.firstName === first)!;
const byRefn = (data: StromData, refn: string): Person => people(data).find(p => p.refn === refn)!;
/** The NAME lines of a person's record (from its first NAME) with their level-2 lines. */
const nameBlock = (ged: string, first: string): string[] => {
    const lines = ged.split(/\r?\n/);
    const out: string[] = [];
    for (let i = lines.findIndex(l => l.startsWith(`1 NAME ${first}`)); i >= 0 && i < lines.length; i++) {
        if (lines[i].startsWith('0 ') || (lines[i].startsWith('1 ') && !lines[i].startsWith('1 NAME'))) break;
        out.push(lines[i]);
    }
    return out;
};

function person(id: string, firstName: string, lastName: string, extra: Partial<Person> = {}): Person {
    return {
        id: toPersonId(id), firstName, lastName, gender: 'female', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...extra,
    };
}
const tree = (...ps: Person[]): StromData => ({
    persons: Object.fromEntries(ps.map(p => [p.id, p])) as StromData['persons'],
    partnerships: {},
});
const jana = (primaryName?: PrimaryName, extra: Partial<Person> = {}): Person =>
    person('j', 'Jana', 'Lhotová', { marriedSurname: 'Zástěrová', ...(primaryName ? { primaryName } : {}), ...extra });
const DISPLAYS: SurnameDisplay[] = ['birth', 'both', 'married'];
const RESEARCH_OPTS = { research: { id: '0b4c7a52-1c1f-4d7e-9a53-2f4a3c1e8b10' } };

beforeEach(() => setLanguage('cs'));
afterEach(() => setLanguage('cs'));

describe('the name with both surnames (K1.2, K1.6, K1.8, P2)', () => {
    it('the married surname, then the birth one, under every surname display, no "roz." or "dříve"', () => {
        const p = jana('both');
        for (const display of DISPLAYS) {
            expect(shownName(p, '', true, display)).toBe('Jana Zástěrová Lhotová');
            expect(shownNameFull(p, '', true, display)).toBe('Jana Zástěrová Lhotová');
            const parts = shownNameParts(p, '', true, display);
            expect(parts.birthNote).toBe('');
            expect(parts.formerNote).toBe('');
            expect(shownSurnameIsBirth(p, display)).toBe(false);
            expect(nameHtml(p, { display, show: true, former: true })).not.toMatch(/roz\.|dříve/);
        }
        expect(showsBothSurnames(p)).toBe(true);
        expect(showsBothSurnames(jana('married'))).toBe(false);
    });

    it('a man too, with the married given name', () => {
        const petr = person('p', 'Petr', 'Novák', { gender: 'male', marriedSurname: 'Dvořák', primaryName: 'both' });
        for (const display of DISPLAYS) expect(shownName(petr, '', true, display)).toBe('Petr Dvořák Novák');
        expect(shownName(jana('both', { marriedFirstName: 'Johana' }), '', true, 'birth')).toBe('Johana Zástěrová Lhotová');
    });

    it('the initials are the given name and the first surname; nothing is made feminine', () => {
        expect(shownInitials(jana('both'), 'birth')).toBe('JZ');
        // Surnames as written: a woman's unchanged surnames stay unchanged.
        const anna = person('a', 'Anna', 'Smith', { marriedSurname: 'Novák', primaryName: 'both' });
        expect(shownName(anna, '', true, 'both')).toBe('Anna Novák Smith');
    });

    it('bothSurnames: one surname when the two are the same or one is missing', () => {
        expect(bothSurnames({ lastName: 'Lhotová', marriedSurname: 'Zástěrová' })).toBe('Zástěrová Lhotová');
        expect(bothSurnames({ lastName: 'Lhotová', marriedSurname: 'Lhotová' })).toBe('Lhotová');
        expect(bothSurnames({ lastName: '', marriedSurname: 'Zástěrová' })).toBe('Zástěrová');
        expect(bothSurnames({ lastName: 'Lhotová' })).toBe('Lhotová');
        expect(shownName(jana('both', { marriedSurname: 'Lhotová' }), '', true, 'both')).toBe('Jana Lhotová');
    });

    it('without a married surname the choice means nothing', () => {
        const p = person('j', 'Jana', 'Lhotová', { primaryName: 'both' });
        for (const display of DISPLAYS) expect(shownName(p, '', true, display)).toBe('Jana Lhotová');
    });
});

describe('the choice in the data (data version 32)', () => {
    it('a load keeps both with a married surname, drops it without one', () => {
        expect(isPrimaryName('both')).toBe(true);
        const ok = migrateData({ persons: { j: jana('both') }, partnerships: {} });
        expect(ok.persons[toPersonId('j')].primaryName).toBe('both');
        const none = migrateData({ persons: { j: person('j', 'Jana', 'Lhotová', { primaryName: 'both' }) }, partnerships: {} });
        expect('primaryName' in none.persons[toPersonId('j')]).toBe(false);
    });

    it('a merge carries it with the same married surname', () => {
        expect(mergedPrimaryName(jana(), jana('both'), 'Zástěrová')).toBe('both');
        expect(mergedPrimaryName(jana(), jana('both', { marriedSurname: 'Nováková' }), 'Zástěrová')).toBeUndefined();
    });

    it('the CSV says both', () => {
        setLanguage('en');
        expect(buildPersonsCsv(tree(jana('both'))).split('\r\n')[1]).toContain('Jana;Lhotová;Zástěrová;both;');
        setLanguage('cs');
        expect(buildPersonsCsv(tree(jana('both'))).split('\r\n')[1]).toContain('Jana;Lhotová;Zástěrová;obě;');
    });
});

describe('search and duplicates (K1.3)', () => {
    const data = tree(jana('both'));
    const p = data.persons[toPersonId('j')];

    it('found under either surname and the whole', () => {
        for (const q of ['Zástěrová', 'Lhotová', 'Zástěrová Lhotová', 'zasterova lhotova']) {
            expect(surnameMatchesQuery(p, q, data)).toBe(true);
        }
        expect(nameMatchesQuery(p, 'Jana Zástěrová Lhotová', data)).toBe(true);
        // Only with the choice is the whole a written surname.
        expect(surnameMatchesQuery(jana('married'), 'Zástěrová Lhotová', tree(jana('married')))).toBe(false);
    });

    it('the search row says nothing more: the name shows both surnames', () => {
        expect(hiddenSurnameMatchHtml(p, 'Lhotová', null, 'married')).toBe('');
        expect(hiddenSurnameMatchHtml(p, 'Zástěrová', null, 'birth')).toBe('');
    });

    it('a duplicate in a file that has the two surnames as one', () => {
        const pairs = (existing: StromData) => findMatches(existing, tree(person('b', 'Jana', 'Zástěrová Lhotová')))
            .filter(x => x.existingPerson && x.incomingPerson);
        expect(pairs(tree(jana('both')))).toHaveLength(1);
    });
});

describe('GEDCOM out (K1.7)', () => {
    it('a file: the official name of two first, the birth and married names beside it', () => {
        expect(nameBlock(exportToGedcom(tree(jana('both')), 'T').content, 'Jana')).toEqual([
            '1 NAME Jana /Zástěrová Lhotová/', '2 _STROM_PRIMARY BOTH',
            '1 NAME Jana /Lhotová/', '2 TYPE birth',
            '1 NAME Jana /Zástěrová/', '2 TYPE married',
        ]);
    });

    it('the research (and an adoption): today\'s names, the mark under the married one', () => {
        const want = ['1 NAME Jana /Lhotová/', '1 NAME Jana /Zástěrová/', '2 TYPE married', '2 _STROM_PRIMARY BOTH'];
        expect(nameBlock(exportToGedcom(tree(jana('both', { refn: 'P0001' })), 'T', RESEARCH_OPTS).content, 'Jana')).toEqual(want);
        expect(nameBlock(exportToGedcom(tree(jana('both')), 'T', { bothNamesFirst: false }).content, 'Jana')).toEqual(want);
    });

    it('the same surnames: no name of two; no married surname: no mark', () => {
        expect(nameBlock(exportToGedcom(tree(jana('both', { marriedSurname: 'Lhotová' })), 'T').content, 'Jana'))
            .toEqual(['1 NAME Jana /Lhotová/', '1 NAME Jana /Lhotová/', '2 TYPE married', '2 _STROM_PRIMARY BOTH']);
        expect(exportToGedcom(tree(person('j', 'Jana', 'Lhotová', { primaryName: 'both' })), 'T').content).not.toContain('_STROM_PRIMARY');
    });

    it('zero send (K1.5): a tree without the choice writes no mark and the same names either way', () => {
        for (const pn of [undefined, 'birth', 'married'] as const) {
            const d = tree(jana(pn, { refn: 'P0001' }));
            const file = exportToGedcom(d, 'T').content;
            const research = exportToGedcom(d, 'T', RESEARCH_OPTS).content;
            expect(file + research).not.toContain('BOTH');
            expect(nameBlock(file, 'Jana')).toEqual(nameBlock(research, 'Jana'));
            expect(nameBlock(file, 'Jana')[0]).toBe('1 NAME Jana /Lhotová/');
        }
    });
});

describe('GEDCOM in (K1.4, K1.7)', () => {
    const indi = (...names: string[]): string => GED(['0 @I1@ INDI', ...names, '1 SEX F']);
    const want = { lastName: 'Lhotová', marriedSurname: 'Zástěrová', primaryName: 'both' };

    it('round trip of a file and of the research\'s shape', () => {
        for (const opts of [{}, RESEARCH_OPTS, { bothNamesFirst: false }]) {
            const back = byFirst(importGed(exportToGedcom(tree(jana('both', { refn: 'P0001' })), 'T', opts).content), 'Jana');
            expect(back).toMatchObject(want);
            expect(back.nameVariants ?? []).toEqual([]);
        }
        const man = person('p', 'Petr', 'Novák', { gender: 'male', marriedSurname: 'Dvořák', primaryName: 'both' });
        expect(byFirst(importGed(exportToGedcom(tree(man), 'T').content), 'Petr'))
            .toMatchObject({ lastName: 'Novák', marriedSurname: 'Dvořák', primaryName: 'both' });
    });

    it('BOTH in any case, under the married name or first', () => {
        expect(byFirst(importGed(indi('1 NAME Jana /Lhotová/', '1 NAME Jana /Zástěrová/', '2 TYPE married', '2 _STROM_PRIMARY both')), 'Jana'))
            .toMatchObject(want);
        expect(byFirst(importGed(indi('1 NAME Jana /Zástěrová Lhotová/', '2 _STROM_PRIMARY Both', '1 NAME Jana /Lhotová/', '2 TYPE birth',
            '1 NAME Jana /Zástěrová/', '2 TYPE married')), 'Jana')).toMatchObject(want);
    });

    it('another program\'s double surname is one surname, never both (K1.7)', () => {
        const p = byFirst(importGed(indi('1 NAME Jana /Zástěrová Lhotová/')), 'Jana');
        expect(p.lastName).toBe('Zástěrová Lhotová');
        expect('primaryName' in p).toBe(false);
        expect('marriedSurname' in p).toBe(false);
        // The first name of two without a birth name beside it stays as written.
        const alone = byFirst(importGed(indi('1 NAME Jana /Zástěrová Lhotová/', '2 _STROM_PRIMARY BOTH')), 'Jana');
        expect(alone.lastName).toBe('Zástěrová Lhotová');
        expect('primaryName' in alone).toBe(false);
    });

    it('is never counted as unsupported', () => {
        const result = convertToStrom(parseGedcom(exportToGedcom(tree(jana('both')), 'T').content));
        expect(result.stats.unsupportedTags).toBe(0);
        expect(result.stats.droppedTagSummary ?? '').not.toMatch(/_STROM_PRIMARY/);
    });
});

describe('the research and both surnames (K1.4: the gate)', () => {
    const RESEARCH = (names: string[]): string => [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 VERS 1.22.0', '2 NAME Strom Research', '1 CHAR UTF-8',
        '0 @P0001@ INDI', '1 NAME Jana /Lhotová/', ...names, '1 SEX F', '1 REFN P0001',
        '0 TRLR',
    ].join('\n');
    const MARRIED = ['1 NAME Jana /Zástěrová/', '2 TYPE married'];
    const here = (): StromData => {
        const d = importGed(RESEARCH(MARRIED));
        byRefn(d, 'P0001').primaryName = 'both';
        return d;
    };

    it('a research without person.primary.both gives the names back without it: both stays', () => {
        const next = importGed(RESEARCH(MARRIED));
        for (const features of [null, [], [PRIMARY_NAME_FEATURE], ['person.marriedSurname', PRIMARY_NAME_FEATURE]]) {
            expect(byRefn(keepPrimaryName(next, here(), features), 'P0001').primaryName).toBe('both');
            expect(byRefn(keepMarriedSurname(next, here(), features), 'P0001').primaryName).toBe('both');
        }
        // A choice the version has (made in the research) stays.
        const own = importGed(RESEARCH([...MARRIED, '2 _STROM_PRIMARY Y']));
        expect(byRefn(keepPrimaryName(own, here(), [PRIMARY_NAME_FEATURE]), 'P0001').primaryName).toBe('married');
        // An older research that reads BOTH as no mark: a version with the mark unread gives the same.
        expect(byRefn(keepPrimaryName(importGed(RESEARCH(['1 NAME Jana /Zástěrová/', '2 TYPE married'])), here(), null), 'P0001').primaryName)
            .toBe('both');
    });

    it('a research with person.primary.both decides it', () => {
        const next = importGed(RESEARCH(MARRIED));
        expect(keepPrimaryName(next, here(), [PRIMARY_NAME_FEATURE, PRIMARY_BOTH_FEATURE])).toBe(next);
        expect(PRIMARY_BOTH_FEATURE).toBe('person.primary.both');
    });
});
