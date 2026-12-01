/**
 * Protecting living people in every output that leaves the tree (spec 151
 * §12, K1.4): each one keeps the deceased's sources, citations and
 * attachments and drops the living's details; a protected file says so in
 * its mark (§13) and never carries the research's tie. One place for every
 * output, so the later ones (Share, poster, Table, house page) are added here.
 * Invented data, fixed clock.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StromData } from '../types.js';
import {
    applyLivingPrivacy, applyOutputPrivacy, privacyMarkFor, readPrivacyMark, parsePrivacyFileMode, protectedPersonIds,
    PRIVACY_ORDER, privacyModeLabel,
} from '../privacy.js';
import type { PersonId } from '../types.js';
import { strings } from '../strings.js';
import type { PrivacyMode } from '../privacy.js';
import { collectHouses } from '../houses.js';
import { buildHousePage } from '../house-page.js';
import { HOUSE_ID, HOUSE_NOW, LIVING_NAME, houseResearch, houseTree } from './helpers/house-book-fixture.js';
import { buildTreeSvg } from '../export-image.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { columnById, type ColumnDef } from '../ui/table-view/table-columns.js';
import { buildExportTable, buildTableCsv, type TableCsvInput } from '../ui/table-view/table-export.js';
import { protectTableExport } from '../ui/table-view/table-privacy.js';
import { buildPersonsCsv } from '../csv-export.js';
import { exportToGedcom } from '../ged-exporter.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { readResearchHeader } from '../research-link.js';

const SCAN = 'data:image/jpeg;base64,' + 'B'.repeat(400);

/** A deceased great-grandfather with a cited source and a scan, and a living great-granddaughter with her own. */
function tree(): StromData {
    return {
        version: 7,
        persons: {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
                birthDate: '1850-03-02', deathDate: '1920-11-05', partnerships: [], parentIds: [], childIds: [],
                sourceIds: ['s1'],
            },
            l1: {
                id: 'l1', firstName: 'Ysolde', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
                birthDate: '1984-07-19', partnerships: [], parentIds: [], childIds: [],
                sourceIds: ['s2'],
            },
        },
        partnerships: {},
        media: {
            a1: { id: 'a1', name: 'baptism.jpg', mimeType: 'image/jpeg', dataUrl: SCAN, sizeBytes: 300, places: [{ personId: 'd1' }] },
            a2: { id: 'a2', name: 'school.jpg', mimeType: 'image/jpeg', dataUrl: SCAN, sizeBytes: 300, places: [{ personId: 'l1' }] },
        },
        sources: {
            s1: { id: 's1', title: 'Baptisms Harrowmoor 1840-1860', reference: 'fol. 12' },
            s2: { id: 's2', title: 'School roll Quenby 1990', reference: 'p. 3' },
        },
    } as unknown as StromData;
}

describe('outputs that leave the tree keep the deceased whole (spec 151 §12)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    for (const mode of ['initials', 'minimal', 'anonymous'] as const) {
        it(`JSON and HTML (${mode}): the deceased keep source and scan, the living lose theirs; the file is marked`, () => {
            const out = applyOutputPrivacy(tree(), mode);
            const d = out.persons['d1' as never];
            const l = out.persons['l1' as never];
            expect(d.firstName).toBe('Orvald');
            expect(d.sourceIds).toEqual(['s1']);
            expect(Object.keys(out.media ?? {})).toEqual(['a1']);
            expect(out.sources?.['s1' as never]?.title).toBe('Baptisms Harrowmoor 1840-1860');
            expect(l.firstName).not.toBe('Ysolde');
            expect(l.sourceIds ?? []).toEqual([]);
            expect(JSON.stringify(out)).not.toContain('Ysolde');
            // The mark (§13): the file's mode names, the number of the protected.
            const mark = (out as StromData & { privacy?: unknown }).privacy;
            expect(mark).toEqual({ mode: mode === 'minimal' ? 'surname' : mode === 'anonymous' ? 'hidden' : 'initials', living: 1 });
        });
    }

    it('JSON at Full data: unchanged and not marked', () => {
        const out = applyOutputPrivacy(tree(), 'full');
        expect(out.persons['l1' as never].firstName).toBe('Ysolde');
        expect((out as StromData & { privacy?: unknown }).privacy).toBeUndefined();
    });

    it('no living people: nothing protected, no mark', () => {
        const data = tree();
        delete (data.persons as Record<string, unknown>).l1;
        expect(privacyMarkFor(data, 'initials')).toBeNull();
        expect((applyOutputPrivacy(data, 'initials') as StromData & { privacy?: unknown }).privacy).toBeUndefined();
    });

    it('CSV: the deceased\'s row whole, the living\'s shortened', () => {
        const csv = buildPersonsCsv(applyLivingPrivacy(tree(), 'initials', undefined, { keepDeceasedSources: true }));
        expect(csv).toContain('Orvald');
        expect(csv).not.toContain('Ysolde');
    });

    it('GEDCOM for sharing: the deceased\'s source stays, the mark in HEAD, never the research\'s tie', () => {
        const data = tree();
        const mark = privacyMarkFor(data, 'minimal')!;
        const filtered = applyLivingPrivacy(data, 'minimal', undefined, { keepDeceasedSources: true });
        const { content } = exportToGedcom(filtered, 'Tarnweck', { privacy: mark, research: { id: 'r-1', head: 'abc' } });
        expect(content).toContain('Baptisms Harrowmoor 1840-1860');
        expect(content).not.toContain('Ysolde');
        expect(content).not.toContain('School roll Quenby 1990');
        expect(content).toContain('1 _STROM_PRIVACY surname\n2 _LIVING 1\n');
        for (const tag of ['_STROM_TREE', '_STROM_HEAD', '_STROM_LINKS', '_STROM_ASOF']) expect(content).not.toContain(tag);
    });

    it('every export of JSON, HTML and CSV filters with the deceased\'s sources kept', () => {
        // A call without it would drop the deceased's sources again (K1.4).
        for (const file of ['data.ts', 'export.ts', join('ui', 'import-export.ts')]) {
            const src = readFileSync(join(__dirname, '..', file), 'utf-8');
            const calls = src.split('applyLivingPrivacy(').slice(1).map(rest => rest.slice(0, rest.indexOf(';')));
            for (const call of calls) expect(call, `${file}: applyLivingPrivacy(${call}`).toContain('keepDeceasedSources: true');
        }
    });

    it('Share and the poster filter with the deceased\'s sources kept, the poster\'s † by the rule of the living', () => {
        for (const file of [join('ui', 'export-image-ui.ts'), 'share-diff.ts']) {
            const src = readFileSync(join(__dirname, '..', file), 'utf-8');
            const calls = src.split('applyLivingPrivacy(').slice(1).map(rest => rest.slice(0, rest.indexOf(';')));
            expect(calls.length, file).toBeGreaterThan(0);
            for (const call of calls) expect(call, `${file}: applyLivingPrivacy(${call}`).toMatch(/keepDeceasedSources: true|\bopts\b/);
        }
        // The 120-year guess is gone from the poster (K1.1): one rule of who is living.
        expect(readFileSync(join(__dirname, '..', 'ui', 'export-image-ui.ts'), 'utf-8')).not.toContain('presumedDeceasedSet');
    });

    it('Poster (SVG): drawn from the protected data, † for the deceased by the rule of the living (K1.1)', () => {
        const data = tree();
        // Born 116 years ago without a death: deceased by the rule (110 years), not by the old 120-year guess.
        data.persons['o1' as never] = {
            id: 'o1', firstName: 'Dravessa', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
            birthDate: '1910-02-01', partnerships: [], parentIds: [], childIds: [],
        } as never;
        const living = new Set<string>(protectedPersonIds(data, 2026));
        const ids = ['d1', 'l1', 'o1'];
        const deceased = new Set(ids.filter(id => !living.has(id)));
        expect([...deceased].sort()).toEqual(['d1', 'o1']);
        const shown = applyLivingPrivacy(data, 'initials', 2026, { keepDeceasedSources: true });
        const positions = new Map(ids.map((id, i) => [id as PersonId, { x: i * 240, y: 0 }]));
        const svg = buildTreeSvg(shown, { positions, connections: [], spouseLines: [] }, { deceasedSet: deceased });
        expect(svg).not.toContain('Ysolde');
        expect(svg).toContain('Orvald');
        expect(svg).toContain('Dravessa');
        expect(svg).toContain('1910 †');
        expect(svg).toContain('* 1984');
    });

    it('Poster with "Leave out the living" (spec 151 P2): the living\'s cards empty, outline only; the deceased whole', () => {
        const data = tree();
        const living = new Set<string>(protectedPersonIds(data, 2026));
        const ids = ['d1', 'l1'];
        const shown = applyLivingPrivacy(data, 'omit', 2026, { keepDeceasedSources: true, omitAsBlank: true });
        const positions = new Map(ids.map((id, i) => [id as PersonId, { x: i * 240, y: 0 }]));
        const blankIds = new Set(ids.filter(id => living.has(id)));
        expect([...blankIds]).toEqual(['l1']);
        const svg = buildTreeSvg(shown, { positions, connections: [], spouseLines: [] },
            { deceasedSet: new Set(['d1']), blankIds });
        expect(svg).toContain('Orvald');
        expect(svg).not.toContain('Ysolde');
        expect(svg).not.toContain(strings.privacy.livingPerson);
        expect(svg).not.toContain('* 1984');
        // One empty card at the living's place (x 240), with no text inside it.
        const blanks = svg.match(/<rect class="card-blank" x="([\d.]+)"/g) ?? [];
        expect(blanks).toEqual(['<rect class="card-blank" x="240.0"']);
        const texts = [...svg.matchAll(/<text x="([\d.]+)"/g)].map(m => Number(m[1]));
        expect(texts.some(x => x >= 240 && x < 480)).toBe(false);
    });

    it('Table (CSV / XLSX): a living row stays with the protected name, its other columns empty; the deceased whole', () => {
        const data = tree();
        data.persons['l1' as never].birthPlace = 'Quenby';
        data.persons['d1' as never].birthPlace = 'Harrowmoor';
        const model = buildTableModel(data, { rev: 1, homeId: null, lang: 'en', year: 2026 });
        const columns = ['name', 'gender', 'bDate', 'bPlace', 'srcCount']
            .map(id => columnById('persons', id)).filter((c): c is ColumnDef => !!c);
        expect(columns).toHaveLength(5);
        const rows = ['d1', 'l1'].map(id => model.personRows.get(id as PersonId)!);
        const input: TableCsvInput = { model, type: 'persons', rows, columns, pass: null };
        expect(protectTableExport(input, 'full', 2026)).toBe(input);
        for (const mode of ['initials', 'minimal', 'anonymous'] as const) {
            const out = protectTableExport(input, mode, 2026);
            const lines = buildTableCsv(out).csv.slice(1).split('\r\n').filter(Boolean).slice(1).map(l => l.split(';'));
            expect(lines).toHaveLength(2);
            expect(lines[0][0]).toBe('Orvald Tarnweck');
            expect(lines[0][3]).toBe('Harrowmoor');
            expect(lines[0][4]).toBe('1');
            const name = { initials: 'Y. T.', minimal: 'Living person Tarnweck', anonymous: 'Living person' }[mode];
            expect(lines[1]).toEqual([name, '', mode === 'initials' ? '1984' : '', '', '']);
            // The XLSX is written from the same lines.
            const xlsx = buildExportTable(out);
            expect(xlsx.lines[1].texts).toEqual(lines[1]);
            expect(JSON.stringify(xlsx.lines.map(l => l.texts))).not.toContain('Quenby');
        }
    });

    it('Table with "Leave out the living" (spec 151 P2): no row of the living at all; the deceased whole', () => {
        const data = tree();
        data.persons['l1' as never].birthPlace = 'Quenby';
        const model = buildTableModel(data, { rev: 1, homeId: null, lang: 'en', year: 2026 });
        const columns = ['name', 'bPlace'].map(id => columnById('persons', id)).filter((c): c is ColumnDef => !!c);
        const rows = ['d1', 'l1'].map(id => model.personRows.get(id as PersonId)!);
        const out = protectTableExport({ model, type: 'persons', rows, columns, pass: null }, 'omit', 2026);
        expect(out.rows.map(r => r.id)).toEqual(['d1']);
        const csv = buildTableCsv(out).csv;
        expect(csv).toContain('Orvald Tarnweck');
        for (const word of ['Ysolde', 'Quenby', strings.privacy.livingPerson]) expect(csv).not.toContain(word);
    });

    it('Gift: the other living\'s modes in the order and with the names of every output (spec 151 §9)', () => {
        expect(PRIVACY_ORDER.map(m => privacyModeLabel(m))).toEqual(['Full details', 'Initials + birth year', 'Surname only', 'Hide names', 'Leave out the living']);
        const src = readFileSync(join(__dirname, '..', 'ui', 'gift-tree-ui.ts'), 'utf-8');
        expect(src).toContain('for (const m of PRIVACY_ORDER)');
        expect(src).toContain('privacyModeLabel(m)');
        expect(src).not.toContain("['initials', 'anonymous', 'minimal', 'full']");
    });

    it('House page (spec 151 §7): the living and the people of the last ~100 years named by the mode, the old in full', () => {
        const data = houseTree();
        const house = collectHouses(data).find(h => h.id === HOUSE_ID)!;
        const file = (privacyMode?: PrivacyMode): string => buildHousePage(data, house, houseResearch(), 'file', { lang: 'en', now: HOUSE_NOW, ...(privacyMode ? { privacyMode } : {}) });
        for (const mode of ['initials', 'anonymous', 'minimal'] as const) {
            const html = file(mode);
            // The living and the recently deceased (the holder Lubor †1950) never in full; the house of old times' people are.
            expect(html, mode).not.toContain(LIVING_NAME);
            expect(html, mode).not.toContain('Lubor');
            expect(html, mode).toContain('Svatobor');
        }
        expect(file('initials')).toContain('<span class="hp-nm">L. P.</span>');
        expect(file('minimal')).not.toContain('L. P.');
        // A mode without names: one who died is a person, never "Living person"; the living is.
        expect(file('anonymous')).toContain('<span class="hp-nm">Person</span>');
        expect(file('minimal')).toContain('<span class="hp-nm">Person Prouzal</span>');
        expect(file('minimal')).toContain('<span class="hp-nm">Living person Prouzalová</span>');
        // No mode given: the initials, as before.
        expect(file()).toContain('<span class="hp-nm">L. P.</span>');
        // Full details: the names in full, their years still left out (K1.4a).
        const full = file('full');
        expect(full).toContain('Lubor Prouzal');
        expect(full).toContain(LIVING_NAME);
        expect(full).not.toContain('1912–1950');
        // The file is filtered with the deceased's sources kept (§12).
        const src = readFileSync(join(__dirname, '..', 'house-page.ts'), 'utf-8');
        const calls = src.split('applyLivingPrivacy(').slice(1).map(rest => rest.slice(0, rest.indexOf(';')));
        expect(calls.length).toBeGreaterThan(0);
        for (const call of calls) expect(call).toContain('keepDeceasedSources: true');
    });
});

describe('the mark of a protected file (spec 151 §13)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('GEDCOM: written, read back by the parser and the conversion, the research header says protected', () => {
        const data = tree();
        const mark = privacyMarkFor(data, 'anonymous')!;
        const { content } = exportToGedcom(applyLivingPrivacy(data, 'anonymous', undefined, { keepDeceasedSources: true }), 'T', { privacy: mark });
        expect(content).toContain('1 _STROM_PRIVACY hidden\n2 _LIVING 1\n');
        const parsed = parseGedcom(content);
        expect(parsed.privacy).toEqual({ mode: 'anonymous', living: 1 });
        expect(convertToStrom(parsed).privacy).toEqual({ mode: 'anonymous', living: 1 });
        const header = readResearchHeader(content);
        expect(header.protected).toBe(true);
        expect(header.treeId ?? null).toBeNull();
        expect(header.head ?? null).toBeNull();
    });

    it('GEDCOM: both the file names and the app names are read; an unknown mode is no mark', () => {
        const head = (mode: string) => `0 HEAD\n1 SOUR Other\n1 _STROM_PRIVACY ${mode}\n2 _LIVING 4\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME A /B/\n0 TRLR\n`;
        expect(parseGedcom(head('surname')).privacy).toEqual({ mode: 'minimal', living: 4 });
        expect(parseGedcom(head('minimal')).privacy).toEqual({ mode: 'minimal', living: 4 });
        expect(parseGedcom(head('hidden')).privacy).toEqual({ mode: 'anonymous', living: 4 });
        expect(parseGedcom(head('initials')).privacy).toEqual({ mode: 'initials', living: 4 });
        expect(parseGedcom(head('full')).privacy).toBeUndefined();
        expect(parseGedcom(head('whatever')).privacy).toBeUndefined();
        expect(readResearchHeader(head('whatever')).protected).toBeUndefined();
    });

    it('a faithful file has no mark', () => {
        const { content } = exportToGedcom(tree(), 'T', { research: { id: 'r-1', head: 'abc' } });
        expect(content).not.toContain('_STROM_PRIVACY');
        expect(parseGedcom(content).privacy).toBeUndefined();
    });

    it('JSON: the field read back, in either name; Full or junk is no mark', () => {
        const out = JSON.parse(JSON.stringify(applyOutputPrivacy(tree(), 'minimal')));
        expect(readPrivacyMark(out)).toEqual({ mode: 'minimal', living: 1 });
        expect(readPrivacyMark({ privacy: { mode: 'anonymous', living: 2 } })).toEqual({ mode: 'anonymous', living: 2 });
        expect(readPrivacyMark({ privacy: { mode: 'full', living: 2 } })).toBeNull();
        expect(readPrivacyMark({ privacy: 'initials' })).toBeNull();
        expect(readPrivacyMark({})).toBeNull();
        expect(parsePrivacyFileMode('Hidden')).toBe('anonymous');
    });

    it('the living of a protected file are the ones the merge must not overwrite', () => {
        const out = applyOutputPrivacy(tree(), 'anonymous');
        expect(protectedPersonIds(out)).toEqual(['l1']);
    });
});
