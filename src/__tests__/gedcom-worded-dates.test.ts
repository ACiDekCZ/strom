/**
 * Every date of only words a tree may hold (a birth, a wedding, a divorce, an
 * event of a person or of a couple) goes to a GEDCOM file as a date phrase
 * and reads back as it was; what goes to a research stays as it was, and
 * nothing of a protected living person is in it. A death: gedcom-said-deaths.
 * Invented data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom, type GedcomExportOptions } from '../ged-exporter.js';
import { applyLivingPrivacy, CONTENT_PRESETS, privacyMarkFor, type PrivacyMode } from '../privacy.js';
import { protectForOutput } from '../output-privacy.js';
import { researchGedcom } from '../ui/research-ui.js';
import type { StromData } from '../types.js';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

interface Words { birth: string; baptism: string; burial: string; custom: string; wedding: string; divorce: string; banns: string }
const KEYS = ['birth', 'baptism', 'burial', 'custom', 'wedding', 'divorce', 'banns'] as const;
const all = (words: string): Words => Object.fromEntries(KEYS.map(k => [k, words])) as unknown as Words;

/** A couple divorced long ago; the man's and the couple's dates are words. `alive`: both living. */
function tree(w: Words, alive = false): StromData {
    const p = { isPlaceholder: false, partnerships: ['u'], parentIds: [], childIds: [], ...(alive ? { isDeceased: false } : { deathDate: '1950' }) };
    return {
        version: 28,
        persons: {
            a: {
                ...p, id: 'a', firstName: 'Hromoslav', lastName: 'Ozubec', gender: 'male', birthDate: w.birth, birthPlace: 'Lhota',
                events: [
                    { id: 'e1', type: 'baptism', date: w.baptism, place: 'Lhota' },
                    { id: 'e2', type: 'burial', date: w.burial },
                    { id: 'e3', type: 'custom', customLabel: 'Pilgrimage', date: w.custom },
                ],
            },
            b: { ...p, id: 'b', firstName: 'Dobromila', lastName: 'Kvapilka', gender: 'female', birthDate: '1882' },
        },
        partnerships: {
            u: {
                id: 'u', person1Id: 'a', person2Id: 'b', childIds: [], status: 'divorced', startDate: w.wedding, startPlace: 'Lhota', endDate: w.divorce,
                events: [{ id: 'c1', type: 'banns', date: w.banns }],
            },
        },
    } as unknown as StromData;
}

/** The dates of the tree a file gives. */
function read(text: string): Words & { notes: unknown[] } {
    const { data } = convertToStrom(parseGedcom(text));
    const a = Object.values(data.persons).find(p => p.firstName === 'Hromoslav')!;
    const u = Object.values(data.partnerships)[0];
    const of = (type: string): string => a.events?.find(e => e.type === type)?.date ?? '';
    return {
        birth: a.birthDate ?? '', baptism: of('baptism'), burial: of('burial'), custom: of('custom'),
        wedding: u.startDate ?? '', divorce: u.endDate ?? '', banns: u.events?.[0]?.date ?? '',
        notes: [a.notes, u.note, ...(a.events ?? []).map(e => e.note), ...(u.events ?? []).map(e => e.note)].filter(Boolean),
    };
}

/** The lines of `1 tag` with what is under it, to the next `1`. */
function block(text: string, tag: string): string[] {
    const lines = text.split(/\r?\n/);
    const at = lines.findIndex(l => new RegExp(`^1 ${tag}\\b`).test(l));
    if (at < 0) return [];
    const end = lines.findIndex((l, i) => i > at && /^[01] /.test(l));
    return lines.slice(at, end);
}

const write = (data: StromData, options: GedcomExportOptions = { content: CONTENT_PRESETS.complete, origins: true }): string =>
    exportToGedcom(data, 'T', options).content;

describe('a GEDCOM file for other programs', () => {
    const words: Words = {
        birth: 'po wojnie', baptism: 'týden po narození', burial: '(snad) za války', custom: 'a@b @#D x', wedding: 'před válkou (snad)',
        divorce: 'as they said)', banns: '((',
    };

    it('says each date in words as a phrase, under its own fact', () => {
        const text = write(tree(words));
        expect(block(text, 'BIRT').slice(0, 4)).toEqual(['1 BIRT', '2 _STROM_DATE TEXT', '2 DATE (po wojnie)', '2 PLAC Lhota']);
        expect(block(text, 'BAPM|CHR').slice(1, 3)).toEqual(['2 _STROM_DATE TEXT', '2 DATE (týden po narození)']);
        expect(block(text, 'BURI').slice(1, 3)).toEqual(['2 _STROM_DATE TEXT', '2 DATE ((snad) za války)']);
        expect(block(text, 'EVEN').slice(1, 4)).toEqual(['2 TYPE Pilgrimage', '2 _STROM_DATE TEXT', '2 DATE (a@@b @@#D x)']);
        expect(block(text, 'MARR').slice(0, 4)).toEqual(['1 MARR', '2 _STROM_DATE TEXT', '2 DATE (před válkou (snad))', '2 PLAC Lhota']);
        expect(block(text, 'DIV').slice(0, 3)).toEqual(['1 DIV', '2 _STROM_DATE TEXT', '2 DATE (as they said))']);
        expect(block(text, 'MARB').slice(1, 3)).toEqual(['2 _STROM_DATE TEXT', '2 DATE ((()']);
    });

    it('reads each back to the letter, with no note of it, and writes the same again', () => {
        const text = write(tree(words));
        expect(read(text)).toEqual({ ...words, notes: [] });
        const again = write(convertToStrom(parseGedcom(text)).data);
        expect(read(again)).toEqual({ ...words, notes: [] });
    });

    it('long words are cut into lines and joined back whole', () => {
        const pieces = ['ž', '👨‍👩‍👧', 'e\u0301', '漢字', ' ', 'po', '🇨🇿', '@', '(', ')'];
        let seed = 11;
        const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
        for (let round = 0; round < 200; round++) {
            const w = all('');
            for (const k of KEYS) {
                w[k] = 'x'.repeat(150 + round % 55);
                for (let i = 0; i < 40; i++) w[k] += pieces[next(pieces.length)];
                w[k] += 'k';
            }
            expect(read(write(tree(w)))).toEqual({ ...w, notes: [] });
        }
    });

    it('a readable date is written as before', () => {
        const text = write(tree(all('Cca 5/1850')));
        expect(text.match(/^2 DATE ABT MAY 1850$/gm)).toHaveLength(KEYS.length);
        expect(text).not.toContain('_STROM_DATE');
    });

    it('the phrase of another program stays a note, no date', () => {
        const back = read(write(tree(words)).replace(/^1 SOUR STROM.*$/m, '1 SOUR OTHER'));
        expect(back.birth).toBe('');
        expect(back.notes.join('\n')).toContain('po wojnie');
    });
});

describe('what goes to a research is as it was', () => {
    const link = { id: '11111111-2222-3333-4444-555555555555', head: 'abcdef1' };
    const words = all('po wojnie');
    /** The file's people and couples as the exporter wrote them before the phrases. */
    const AS_BEFORE = `0 @I1@ INDI
1 NAME Hromoslav /Ozubec/
1 SEX M
1 BIRT
2 PLAC Lhota
1 DEAT
2 DATE 1950
1 BAPM
2 PLAC Lhota
1 BURI
1 EVEN
2 TYPE Pilgrimage
1 FAMS @F1@
0 @I2@ INDI
1 NAME Dobromila /Kvapilka/
1 SEX F
1 BIRT
2 DATE 1882
1 DEAT
2 DATE 1950
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 MARR
2 PLAC Lhota
1 DIV
1 MARB
0 TRLR`;
    const records = (text: string): string => text.slice(text.indexOf('0 @I')).replace(/\r/g, '').trimEnd();

    it('a send, a file that names its research, a tree handed over to a new one', () => {
        const out = [
            researchGedcom(tree(words), 'T', link, 'line'),
            write(tree(words), { research: link, content: CONTENT_PRESETS.complete, origins: true }),
            write(tree(words), { bothNamesFirst: false, sayDeaths: false }),
        ];
        for (const text of out) expect(text).not.toMatch(/po wojnie|_STROM_DATE/);
        expect(out.map(records)).toEqual([AS_BEFORE, AS_BEFORE, AS_BEFORE]);
    });
});

describe('a protected file', () => {
    const SECRET = 'after the harvest at the blue mill';
    it.each(['initials', 'minimal', 'anonymous', 'omit'] as PrivacyMode[])('%s: no words of a living person\'s or couple\'s dates', mode => {
        const data = tree(all(SECRET), true);
        const privacy = privacyMarkFor(data, mode, 2026) ?? undefined;
        expect(privacy?.living).toBe(2);
        const text = write(protectForOutput(data, mode, 'gedcom', { year: 2026 }), { privacy });
        expect(text).not.toMatch(/harvest|mill|_STROM_DATE/);
        // The same words of the dead go as they are.
        expect(write(protectForOutput(tree(all(SECRET)), mode, 'gedcom', { year: 2026 })).match(/^2 DATE \(after the harvest/gm)).toHaveLength(KEYS.length);
    });

    it('a living person shown in full without the date of birth: no words of it or of the baptism', () => {
        const sensitive = { birthDates: false, addresses: true, contacts: true, photos: true, notes: true, religion: true, sources: true };
        const w = { ...all('1850'), birth: SECRET, baptism: SECRET };
        const data = applyLivingPrivacy(tree(w, true), 'initials', 2026, { fullIds: new Set(['a', 'b']) as never, sensitive });
        const text = write(data);
        expect(text).toContain('1 BAPM');
        expect(text).not.toMatch(/harvest|mill|_STROM_DATE/);
    });
});
