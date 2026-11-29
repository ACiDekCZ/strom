/**
 * View mode in the Table (spec 153 §4): what is still seen. No column of the
 * checks, reliability or completeness, no finding's or conflict's mark and no
 * chip of the findings; every other column and chip as in editing.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { PersonId, StromData } from '../types.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { PERSON_COLUMNS, UNION_COLUMNS, checksOffered, columnById, columnOffered, setChecksOffer, type ColumnDef } from '../ui/table-view/table-columns.js';
import { availableChips, chipAvailable } from '../ui/table-view/table-filter.js';
import { cellClasses, cellInner } from '../ui/table-view/table-grid.js';
import type { CellValue } from '../ui/table-view/table-model.js';
import { defaultTypeState, displayColumns, normalizeColumns } from '../ui/table-view/table-state.js';

afterEach(() => setChecksOffer(true));

function tree(): StromData {
    return {
        version: 7,
        persons: {
            a: { id: 'a' as PersonId, firstName: 'Anton', lastName: 'Novak', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], birthDate: '1900' },
        },
        partnerships: {},
    } as unknown as StromData;
}

const model = () => buildTableModel(tree(), { rev: 1, homeId: 'a' as PersonId, lang: 'en', year: 2026, reliability: { researchTree: true, originFeature: false } });

const value = (text: string): CellValue => ({ text, sortKey: text, empty: false, na: false, subst: null } as CellValue);

/** A column of the checks as the view mode reads it: Checks, Reliability and the completeness columns. */
const isCheckColumn = (c: ColumnDef): boolean => c.group === 'checks' || c.group === 'rel' || (c.kind === 'percent' && /^comp$|Comp$/.test(c.id));

describe('the Table in view mode (spec 153 §4)', () => {
    it('is offered the checks by default', () => {
        expect(checksOffered()).toBe(true);
        expect(columnOffered(columnById('persons', 'nFind')!)).toBe(true);
    });

    it('offers no column of the checks, reliability or completeness', () => {
        setChecksOffer(false);
        for (const id of ['nFind', 'topSev', 'unusual', 'comp', 'bComp', 'dComp', 'relN', 'relB', 'evid', 'certainty', 'personStatus']) {
            expect(columnOffered(columnById('persons', id)!), id).toBe(false);
        }
        expect(columnOffered(columnById('unions', 'uComp')!)).toBe(false);
    });

    it('keeps every other column (names, dates, places, partners)', () => {
        setChecksOffer(false);
        for (const id of ['name', 'bDate', 'bPlace', 'dDate', 'dAge', 'partner']) {
            expect(columnOffered(columnById('persons', id)!), id).toBe(true);
        }
        const others = [...PERSON_COLUMNS, ...UNION_COLUMNS].filter(c => !isCheckColumn(c) && !c.fromResearch && !c.needsHouses);
        expect(others.length).toBeGreaterThan(10);
        for (const c of others) expect(columnOffered(c), c.id).toBe(true);
    });

    it('back in editing the columns are offered again', () => {
        setChecksOffer(false);
        setChecksOffer(true);
        expect(columnOffered(columnById('persons', 'comp')!)).toBe(true);
        expect(columnOffered(columnById('persons', 'relN')!)).toBe(true);
    });

    it('keeps the checks\' columns in the view\'s state, only not drawn (back in editing they are there)', () => {
        const st = defaultTypeState('persons');
        const before = [...st.columns];
        expect(before).toContain('nFind');
        setChecksOffer(false);
        normalizeColumns('persons', st);
        expect(st.columns).toEqual(before);
        const shown = displayColumns('persons', st, false).columns.map(c => c.id);
        expect(shown).not.toContain('nFind');
        expect(shown).not.toContain('comp');
        expect(shown).toContain('bDate');
        setChecksOffer(true);
        normalizeColumns('persons', st);
        expect(displayColumns('persons', st, false).columns.map(c => c.id)).toEqual(before);
    });

    it('has no chip of the findings, the unusual or the unconfirmed', () => {
        const m = model();
        expect(chipAvailable(m, 'persons', 'finding')).toBe(true);
        expect(chipAvailable(m, 'persons', 'unconfirmed')).toBe(true);
        const before = availableChips(m, 'persons');
        setChecksOffer(false);
        for (const chip of ['finding', 'unusual', 'unconfirmed'] as const) expect(chipAvailable(m, 'persons', chip), chip).toBe(false);
        const after = availableChips(m, 'persons');
        expect(after).toEqual(before.filter(c => c !== 'finding' && c !== 'unusual' && c !== 'unconfirmed'));
        expect(after.length).toBeGreaterThan(0);
    });

    it('draws a cell without a finding\'s or a conflict\'s mark, only its value', () => {
        const col = columnById('persons', 'bDate')!;
        const v = value('1900');
        const issue = { severity: 'error' as const, label: 'Death before birth' };
        const conflict = { label: 'Research: 1901' } as never;
        expect(cellClasses(v, col, 'error', true)).toContain('has-issue');
        expect(cellInner(v, col, issue, '', conflict)).toContain('tv-mark');
        setChecksOffer(false);
        const cls = cellClasses(v, col, 'error', true);
        expect(cls).not.toContain('has-issue');
        expect(cls).not.toContain('has-conf');
        const html = cellInner(v, col, issue, '', conflict);
        expect(html).not.toContain('tv-mark');
        expect(html).toContain('1900');
    });
});
