/**
 * K087: a file for other programs says every recorded death (`1 DEAT Y` for a
 * burial or a cremation alone, a date of only words as a phrase), reads back
 * as the tree was, and what goes to a research stays as it was.
 * Invented data.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom, type GedcomExportOptions } from '../ged-exporter.js';
import { applyLivingPrivacy, CONTENT_PRESETS, type PrivacyMode } from '../privacy.js';
import { researchGedcom } from '../ui/research-ui.js';
import type { Person, PersonId, StromData } from '../types.js';

const FILE = `0 HEAD
1 SOUR MYHERITAGE
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Hromoslav /Ozubec/
1 SEX M
1 BIRT
2 DATE 1880
0 TRLR
`;

/** The one person of an imported tree, with `o` set on them in the app. */
function treeWith(o: Partial<Person>): StromData {
    const { data } = convertToStrom(parseGedcom(FILE), { importOrigin: { at: '2026-12-31', file: 'x.ged', encoding: 'utf-8' } });
    Object.assign(Object.values(data.persons)[0], o);
    return data;
}
const only = (data: StromData): Person => Object.values(data.persons)[0];
const read = (text: string): Person => only(convertToStrom(parseGedcom(text)).data);

const PURPOSES: [string, (data: StromData) => GedcomExportOptions][] = [
    ['back', data => ({ backTo: Object.keys(data.imports ?? {})[0], content: CONTENT_PRESETS.back, origins: true })],
    ['share', () => ({ content: CONTENT_PRESETS.complete, origins: true })],
];
/** The person's DEAT with the lines under it; [] without one. */
function deat(text: string): string[] {
    const lines = text.split(/\r?\n/);
    const at = lines.findIndex(l => /^1 DEAT\b/.test(l));
    if (at < 0) return [];
    const end = lines.findIndex((l, i) => i > at && /^[01] /.test(l));
    return lines.slice(at, end);
}
const burial = (type: 'burial' | 'cremation' = 'burial'): Partial<Person> =>
    ({ events: [{ id: 'e1', type, date: '1950-03-02', place: 'Lhota' }] });

describe.each(PURPOSES)('a GEDCOM file for other programs: %s', (_name, optionsOf) => {
    const write = (data: StromData): string => {
        const options = optionsOf(data);
        if ('backTo' in options) expect(options.backTo).toBeTruthy();
        return exportToGedcom(data, 'T', options).content;
    };

    it.each(['burial', 'cremation'] as const)('%s alone: DEAT Y, and nothing more after reading it back', type => {
        const data = treeWith(burial(type));
        const text = write(data);
        expect(deat(text)).toEqual(['1 DEAT Y', '2 _STROM_DEATH BURIAL']);
        expect(text).toMatch(type === 'burial' ? /^1 BURI$/m : /^1 CREM$/m);
        const back = read(text);
        expect(back.isDeceased).toBeUndefined();
        expect(back.deathDate).toBeUndefined();
        expect(back.notes).toBe(only(data).notes);
        expect(back.events?.map(e => [e.type, e.date, e.place])).toEqual([[type, '1950-03-02', 'Lhota']]);
    });

    it('known dead and buried stays known dead', () => {
        const text = write(treeWith({ ...burial(), isDeceased: true }));
        expect(deat(text)).toEqual(['1 DEAT Y']);
        expect(read(text).isDeceased).toBe(true);
    });

    it.each(['po wojnie', 'wiek', '(snad) za války', 'a@b @#D x'])('a death date of only words: %s', words => {
        const data = treeWith({ deathDate: words, deathPlace: 'Lhota' });
        const text = write(data);
        expect(deat(text).slice(0, 4)).toEqual(['1 DEAT Y', '2 _STROM_DEATH TEXT', `2 DATE (${words.replace(/@/g, '@@')})`, '2 PLAC Lhota']);
        const back = read(text);
        expect([back.deathDate, back.deathPlace, back.isDeceased, back.notes]).toEqual([words, 'Lhota', undefined, only(data).notes]);
    });

    it('long words are cut into lines and joined back whole', () => {
        const pieces = ['ž', '👨‍👩‍👧', 'e\u0301', '漢字', ' ', 'po', '🇨🇿', '@'];
        let seed = 7;
        const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
        for (let round = 0; round < 200; round++) {
            let words = 'x'.repeat(170 + round % 35);
            for (let i = 0; i < 40; i++) words += pieces[next(pieces.length)];
            words += 'k';
            expect(read(write(treeWith({ deathDate: words }))).deathDate).toBe(words);
        }
    });

    it('a readable date is written as before', () => {
        expect(deat(write(treeWith({ ...burial(), deathDate: '1950-02-28' })))[0]).toBe('1 DEAT');
        expect(deat(write(treeWith({ deathDate: 'Cca 5/1850' })))).toEqual(['1 DEAT', '2 DATE ABT MAY 1850']);
    });

    it('dead only by age, or said to be living: no DEAT', () => {
        expect(deat(write(treeWith({ birthDate: '1700' })))).toEqual([]);
        expect(deat(write(treeWith({ ...burial(), isDeceased: false })))).toEqual([]);
    });

    it('nothing of a protected living person', () => {
        for (const mode of ['initials', 'minimal', 'anonymous'] as PrivacyMode[]) {
            const text = write(applyLivingPrivacy(treeWith({ ...burial(), isDeceased: false }), mode));
            expect(text).not.toMatch(/DEAT|BURI|_STROM_DEATH/);
        }
    });
});

it('the DEAT Y of another program is still a known death, buried or not', () => {
    expect(read(FILE.replace('0 TRLR', '1 DEAT Y\n1 BURI\n2 DATE 1950\n0 TRLR')).isDeceased).toBe(true);
});

describe('what goes to a research is as it was', () => {
    const link = { id: '11111111-2222-3333-4444-555555555555', head: 'abcdef1' };

    it('a send, and a file that names its research', () => {
        for (const text of [
            researchGedcom(treeWith(burial()), 'T', link, 'line'),
            exportToGedcom(treeWith(burial()), 'T', { research: link, content: CONTENT_PRESETS.complete, origins: true }).content,
        ]) expect(deat(text)).toEqual([]);
        expect(deat(researchGedcom(treeWith({ deathDate: 'po wojnie' }), 'T', link, 'line'))).toEqual(['1 DEAT']);
    });

    it('a tree handed over to a new research', () => {
        expect(deat(exportToGedcom(treeWith(burial()), 'T', { bothNamesFirst: false, sayDeaths: false }).content)).toEqual([]);
        // The hand-over has no research to name yet: it says so itself.
        const handOver = readFileSync(new URL('../ui/research-adopt-ui.ts', import.meta.url), 'utf8');
        expect(handOver).toMatch(/const source = withoutResearchNumbers\(/);
        expect(handOver).toMatch(/exportGedcomWithImages\(source,.*sayDeaths: false/);
    });
});
