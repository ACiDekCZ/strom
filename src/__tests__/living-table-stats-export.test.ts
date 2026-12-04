/**
 * The Table's and the Statistics' exports name no protected living person
 * (spec 151; C4 and C8 of the consistency review of 4 Dec 2026):
 * - C4: the research's columns of a protected Table export come from the
 *   protected data, the texts of the research's items (a task, the agent's
 *   work, a conflict) naming the living as the file does;
 * - C8: the Statistics' CSV of a scope with protected living people counts
 *   without them under every mode but "Full details" and says so.
 * Invented data.
 */

import { describe, expect, it } from 'vitest';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { columnById, setResearchOffer, type ColumnDef } from '../ui/table-view/table-columns.js';
import { buildTableCsv, type TableCsvInput } from '../ui/table-view/table-export.js';
import { protectTableExport } from '../ui/table-view/table-privacy.js';
import { researchTableEnv, researchOffer } from '../ui/table-view/table-research.js';
import { DEFAULT_STATS_OPTIONS, scopePersonIds, statsContext, statsCsv, statsTable } from '../tree-stats.js';
import { statsExport } from '../tree-stats-privacy.js';
import { buildLineages } from '../lineage.js';
import type { PrivacyMode } from '../privacy.js';
import type { PersonId, StromData } from '../types.js';

const YEAR = 2026;
const PROTECTED: PrivacyMode[] = ['initials', 'minimal', 'anonymous'];

/** Orvald Tarnweck † 1920 (P0001), his granddaughter Ysolde Quillfeather (living, P0002), Hedwig Tarnweck † 1930. */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            d1: { ...base, id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', birthDate: '1850', deathDate: '1920', refn: 'P0001', birthPlace: 'Harrowmoor' },
            d2: { ...base, id: 'd2', firstName: 'Hedwig', lastName: 'Tarnweck', gender: 'female', birthDate: '1860', deathDate: '1930', refn: 'P0003', birthPlace: 'Harrowmoor' },
            l1: { ...base, id: 'l1', firstName: 'Ysolde', lastName: 'Quillfeather', gender: 'female', birthDate: '1984', refn: 'P0002', birthPlace: 'Quenby' },
        },
        partnerships: {},
    } as unknown as StromData;
}

describe('the Table\'s research columns in a protected export (spec 151, C4)', () => {
    const columns = (): ColumnDef[] => ['name', 'rWait', 'rAgent'].map(id => columnById('persons', id)).filter((c): c is ColumnDef => !!c);

    function input(): TableCsvInput {
        const data = tree();
        const model = buildTableModel(data, { rev: 1, homeId: null, lang: 'en', year: YEAR });
        model.ctx.research = researchTableEnv(data, {
            kind: 'research', live: true, now: Date.parse('2026-06-15T12:00:00Z'),
            waiting: [{ id: 'T0001', what: 'Ask Ysolde Quillfeather about the letters', on: '', at: '2026-06-01T10:00:00Z', person: 'P0001' }],
            working: [{ person: 'P0003', task: 'Letters from Ysolde Quillfeather (P0002)', who: 'agent' }],
        });
        setResearchOffer(researchOffer(model.ctx.research));
        const rows = ['d1', 'd2', 'l1'].map(id => model.personRows.get(id as PersonId)!);
        return { model, type: 'persons', rows, columns: columns(), pass: null };
    }

    it('the columns are offered (the test reads them)', () => {
        const csv = buildTableCsv(input()).csv;
        expect(csv).toContain('Ask Ysolde Quillfeather about the letters');
        expect(csv).toContain('Letters from Ysolde Quillfeather');
        setResearchOffer({});
    });

    for (const mode of [...PROTECTED, 'omit'] as PrivacyMode[]) {
        it(`${mode}: the task and the agent's work without her name`, () => {
            const csv = buildTableCsv(protectTableExport(input(), mode, YEAR)).csv;
            setResearchOffer({});
            expect(csv).toContain('about the letters');
            expect(csv).toContain('Letters from');
            expect(csv).not.toContain('Ysolde');
            // "Surname only" keeps her surname, as on her own row.
            if (mode !== 'minimal') expect(csv).not.toContain('Quillfeather');
            expect(csv).not.toContain('P0002');
        });
    }
});

describe('the Statistics\' CSV of a scope with the living (spec 151, C8)', () => {
    const data = tree();
    const ids = scopePersonIds(data, buildLineages(data), { ref: null }).ids;
    const ctx = statsContext(data, { lang: 'en' });
    const OPTS = { ...DEFAULT_STATS_OPTIONS, sex: 'female' as const };
    const shown = (topic: 'firstNames' | 'birthPlaces') => statsTable(data, ids, topic, OPTS, ctx);
    const csv = (mode: PrivacyMode, topic: 'firstNames' | 'birthPlaces') => {
        const out = statsExport(data, ids, shown(topic), OPTS, ctx, mode, YEAR);
        return { out, csv: statsCsv(out.table, out.table.rows, { desc: 'd', head: ['Value', 'Count', 'Share %'], none: 'Not given', total: 'Total' }, 'en') };
    };

    it('Full details: the table as shown, her values counted', () => {
        const { out, csv: text } = csv('full', 'firstNames');
        expect(out.living).toBe(0);
        expect(text).toContain('Ysolde');
        expect(csv('full', 'birthPlaces').csv).toContain('Quenby');
    });

    for (const mode of [...PROTECTED, 'omit'] as PrivacyMode[]) {
        it(`${mode}: her values not counted, the living counted out`, () => {
            const names = csv(mode, 'firstNames');
            expect(names.out.living).toBe(1);
            expect(names.csv).not.toContain('Ysolde');
            expect(names.csv).toMatch(/Hedwig;1;100/);
            expect(names.csv).toContain('\r\nTotal;1;\r\n');
            const places = csv(mode, 'birthPlaces');
            expect(places.csv).not.toContain('Quenby');
            expect(places.csv).toMatch(/Harrowmoor;2;100/);
            expect(places.csv).toContain('\r\nTotal;2;\r\n');
        });
    }

    it('the note line under the description', () => {
        const text = statsCsv(shown('firstNames'), [], { desc: 'd', note: 'Living people not counted: 1', head: ['V', 'C', 'S'], none: 'n', total: 't' }, 'en');
        expect(text.split('\r\n').slice(0, 3)).toEqual(['﻿d', 'Living people not counted: 1', 'V;C;S']);
    });
});
