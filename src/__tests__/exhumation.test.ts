/**
 * The exhumation event type (spec 196 K5.1): no GEDCOM tag, so it is written
 * as `1 EVEN` + `2 TYPE <its name in the UI language>` and read back from that
 * name in any language the app speaks (or the word `exhumation`); after the
 * death it is no finding. Invented data only.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { setLanguage, type Language } from '../strings.js';
import { validateTreeData } from '../validation.js';
import { SELECTABLE_EVENT_TYPES, isPosthumousEvent } from '../events.js';
import { Person, StromData } from '../types.js';
import { toPersonId } from '../ids.js';

const GED = (lines: string[]): string =>
    ['0 HEAD', '1 SOUR TEST', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', ...lines, '0 TRLR'].join('\n');
const importGed = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
const only = (data: StromData): Person => Object.values(data.persons)[0];
const withEven = (...even: string[]): string => GED([
    '0 @I1@ INDI', '1 NAME Bořivoj /Smrkovec/', '1 SEX M', '1 BIRT', '2 DATE 1850', '1 DEAT', '2 DATE 1900',
    '1 EVEN', ...even, '2 PLAC Kozlotín',
]);

const tree = (): StromData => {
    const id = toPersonId('p1');
    return {
        persons: {
            [id]: {
                id, firstName: 'Bořivoj', lastName: 'Smrkovec', gender: 'male', isPlaceholder: false, birthDate: '1850', deathDate: '1900',
                partnerships: [], parentIds: [], childIds: [],
                events: [{ id: 'e1', type: 'exhumation', date: '1925', place: 'Kozlotín' }],
            },
        },
        partnerships: {},
    };
};

afterEach(() => setLanguage('en'));

describe('exhumation (spec 196 K5.1)', () => {
    it('is offered in the editor and sorts after the death', () => {
        expect(SELECTABLE_EVENT_TYPES).toContain('exhumation');
        expect(isPosthumousEvent('exhumation')).toBe(true);
    });

    const LABELS: Record<Language, string> = { en: 'Exhumation', cs: 'Exhumace', de: 'Exhumierung', pl: 'Ekshumacja' };
    for (const lang of ['en', 'cs', 'de', 'pl'] as Language[]) {
        it(`exports as EVEN + TYPE ${LABELS[lang]} in ${lang} and reads back as an exhumation in every language`, () => {
            setLanguage(lang);
            const ged = exportToGedcom(tree(), 'T').content;
            const lines = ged.split(/\r?\n/);
            const at = lines.indexOf('1 EVEN');
            expect(at).toBeGreaterThan(0);
            expect(lines.slice(at + 1, at + 4)).toEqual([`2 TYPE ${LABELS[lang]}`, '2 DATE 1925', '2 PLAC Kozlotín']);
            for (const readIn of ['en', 'cs', 'de', 'pl'] as Language[]) {
                setLanguage(readIn);
                const ev = only(importGed(ged)).events?.[0];
                expect(ev?.type, `${lang} → ${readIn}`).toBe('exhumation');
                expect(ev?.customLabel).toBeUndefined();
                expect(ev?.date).toBe('1925');
                expect(ev?.place).toBe('Kozlotín');
            }
        });
    }

    it('reads the TYPE without case and diacritics, and the word exhumation', () => {
        for (const type of ['Exhumace', 'EXHUMACE', '  exhumace ', 'Exhumace'.normalize('NFD'), 'exhumation', 'Exhumierung', 'ekshumacja']) {
            expect(only(importGed(withEven(`2 TYPE ${type}`))).events?.[0].type, type).toBe('exhumation');
        }
    });

    it('another TYPE stays a custom event; 1 EVEN Exhumace without TYPE is an exhumation, as the research reads it', () => {
        const other = only(importGed(withEven('2 TYPE Přenesení ostatků'))).events?.[0];
        expect(other?.type).toBe('custom');
        expect(other?.customLabel).toBe('Přenesení ostatků');
        // The research's labelkind (cf04a686) takes the bare value as an exhumation: so does the app (1220).
        for (const word of ['Exhumace', 'EXHUMATION', 'Exhumierung', 'ekshumacja']) {
            const ged = GED(['0 @I1@ INDI', '1 NAME Bořivoj /Smrkovec/', '1 SEX M', '1 DEAT', '2 DATE 1900', `1 EVEN ${word}`, '2 DATE 1925']);
            const data = importGed(ged);
            const onLine = only(data).events?.[0];
            expect(onLine?.type, word).toBe('exhumation');
            expect(onLine?.customLabel, word).toBeUndefined();
            expect(validateTreeData(data).issues.filter(i => i.type === 'eventAfterDeath'), word).toEqual([]);
        }
        // Another value on the EVEN line stays the custom event's label.
        const ged = GED(['0 @I1@ INDI', '1 NAME Bořivoj /Smrkovec/', '1 SEX M', '1 EVEN Přenesení ostatků', '2 DATE 1925']);
        const kept = only(importGed(ged)).events?.[0];
        expect(kept?.type).toBe('custom');
        expect(kept?.customLabel).toBe('Přenesení ostatků');
    });

    it('after the death gives no eventAfterDeath; another custom event still does', () => {
        const ex = validateTreeData(importGed(withEven('2 TYPE Exhumace', '2 DATE 1925')));
        expect(ex.issues.filter(i => i.type === 'eventAfterDeath')).toEqual([]);
        const other = validateTreeData(importGed(withEven('2 TYPE Přenesení ostatků', '2 DATE 1925')));
        expect(other.issues.filter(i => i.type === 'eventAfterDeath').length).toBe(1);
    });

    it('before the birth still gives eventBeforeBirth', () => {
        const data = tree();
        only(data).events![0].date = '1840';
        expect(validateTreeData(data).issues.some(i => i.type === 'eventBeforeBirth')).toBe(true);
    });
});
