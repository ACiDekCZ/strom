/**
 * The kind of a child's link to a parent in the Table (spec 166 C27): the
 * People table offers "Relationship to father" and "… to mother", the person
 * dialog's choice (biological unless set), "does not apply" without that
 * parent; labelled in every language.
 */

import { describe, it, expect, afterEach } from 'vitest';
import type { PersonId, StromData } from '../types.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { catalogColumns } from '../ui/table-view/table-state.js';
import { columnById } from '../ui/table-view/table-columns.js';
import { getStringsForLang, setLanguage } from '../strings.js';
import { buildTableCsv } from '../ui/table-view/table-export.js';
import { protectTableExport } from '../ui/table-view/table-privacy.js';
import type { PrivacyMode } from '../privacy.js';

afterEach(() => setLanguage('en'));

const P = (id: string, firstName: string, gender: 'male' | 'female', extra: Record<string, unknown> = {}) => ({
    id, firstName, lastName: 'Ludmír', gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra,
});

function tree(): StromData {
    return {
        version: 7,
        persons: {
            f: P('f', 'Zbyhněv', 'male', { childIds: ['c', 'd'] }),
            m: P('m', 'Ctibora', 'female', { childIds: ['c'] }),
            c: P('c', 'Kvirín', 'male', { parentIds: ['f', 'm'], parentRelTypes: { f: 'adoptive' } }),
            d: P('d', 'Ludmila', 'female', { parentIds: ['f'], parentRelTypes: { f: 'step' } }),
        },
        partnerships: {},
    } as unknown as StromData;
}

function cells(id: 'fRel' | 'mRel'): Record<string, { text: string; na: boolean }> {
    const m = buildTableModel(tree(), { rev: 1, homeId: null, lang: 'en', year: 2026 });
    const col = columnById('persons', id)!;
    const out: Record<string, { text: string; na: boolean }> = {};
    for (const row of m.persons) {
        const v = col.get(m.ctx, row, null);
        out[row.id] = { text: v.text, na: v.na };
    }
    return out;
}

describe('the Table\'s relationship to the parents (spec 166 C27)', () => {
    it('the People catalog offers both columns among the parents', () => {
        const ids = catalogColumns('persons').filter(c => c.group === 'parents').map(c => c.id);
        expect(ids).toEqual(expect.arrayContaining(['father', 'mother', 'fRel', 'mRel']));
        expect(ids.indexOf('fRel')).toBe(ids.indexOf('mother') + 1);
    });

    it('reads the person dialog\'s kind, biological when not set, "does not apply" without the parent', () => {
        setLanguage('en');
        const f = cells('fRel');
        const m = cells('mRel');
        expect(f.c).toEqual({ text: 'Adoptive', na: false });
        expect(m.c).toEqual({ text: 'Biological', na: false });
        expect(f.d).toEqual({ text: 'Step', na: false });
        expect(m.d.na).toBe(true);
        expect(f.f.na).toBe(true);
    });

    it('is named in every language, apart from the father\'s and the mother\'s own column', () => {
        for (const l of ['en', 'cs', 'de', 'pl'] as const) {
            const col = getStringsForLang(l).table.col;
            expect(col.fRel, l).toBeTruthy();
            expect(col.mRel, l).toBeTruthy();
            expect(col.fRel, l).not.toBe(col.father);
            expect(col.mRel, l).not.toBe(col.fRel);
        }
        expect(getStringsForLang('cs').table.col.fRel).toBe('Vztah k otci');
    });
});

describe('the columns in a protected export (spec 151 §8, spec 166 C27)', () => {
    /** Hroznata Ondrava † 1950 adopted Vlastimíra Ondrava (living, * 1984 — invented). */
    function living(): StromData {
        return {
            version: 7,
            persons: {
                h: P('h', 'Hroznata', 'male', { lastName: 'Ondrava', birthDate: '1890', deathDate: '1950', childIds: ['v'] }),
                v: P('v', 'Vlastimíra', 'female', { lastName: 'Ondrava', birthDate: '1984', parentIds: ['h'], parentRelTypes: { h: 'adoptive' } }),
            },
            partnerships: {},
        } as unknown as StromData;
    }

    it('a living person\'s row writes no kind of link; shown everything, it does', () => {
        setLanguage('en');
        const model = buildTableModel(living(), { rev: 1, homeId: null, lang: 'en', year: 2026 });
        const input = {
            model, type: 'persons' as const, rows: ['h', 'v'].map(id => model.personRows.get(id as PersonId)!),
            columns: ['name', 'fRel', 'mRel'].map(id => columnById('persons', id)!), pass: null,
        };
        expect(buildTableCsv(input).csv).toContain('Adoptive');
        for (const mode of ['initials', 'minimal', 'anonymous', 'omit'] as PrivacyMode[]) {
            const csv = buildTableCsv(protectTableExport(input, mode, 2026)).csv;
            expect(csv, mode).not.toContain('Adoptive');
            expect(csv, mode).not.toContain('Vlastimíra');
        }
    });
});
