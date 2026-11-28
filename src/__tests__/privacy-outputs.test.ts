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
} from '../privacy.js';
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

    it.todo('Share (person / view link): the deceased keep sources and attachments — D3');
    it.todo('Poster (SVG / PNG / PDF): the living protected by the chosen mode — D3');
    it.todo('Table (export of the person table): the living protected — D5');
    it.todo('House page: the living protected — D5');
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
