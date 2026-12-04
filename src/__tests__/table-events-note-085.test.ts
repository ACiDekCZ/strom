/**
 * The Events table's Note column (spec 085 K-D1): a census's household
 * description as a cell of its row, edited in the cell for every copy of a
 * shared event; an occupation's note is its value (the Value column) and has
 * no Note cell. Invented data.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { PersonId, StromData } from '../types.js';
import { setLanguage, strings } from '../strings.js';
import { buildTableModel, type TableModel } from '../ui/table-view/table-model.js';
import { cellOf, columnById, columnLabel } from '../ui/table-view/table-columns.js';
import { plainLines } from '../ui/table-view/table-subrows.js';
import { editChangeOf, editTargetOf, editValueOf } from '../ui/table-view/table-edit.js';
import { buildTableCsv, type TableCsvInput } from '../ui/table-view/table-export.js';
import { protectTableExport } from '../ui/table-view/table-privacy.js';
import type { PrivacyMode } from '../privacy.js';

function tree(): StromData {
    const person = (id: string, firstName: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName: 'Hrabalec', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], birthDate: '1870', deathDate: '1940', ...extra });
    const census = (id: string) => ({ id, type: 'census', date: '1921-02-15', place: 'Kozí Hřbet', shareId: 'sh_k', note: 'Domácnost s čeledínem Lubošem' });
    return {
        persons: {
            a: person('a', 'Radovan', { events: [census('ca'), { id: 'oa', type: 'occupation', date: '1900', note: 'kolář' }] }),
            b: person('b', 'Bořislav', { events: [census('cb')] }),
        },
        partnerships: {},
        sources: {},
    } as unknown as StromData;
}

const build = (data: StromData): TableModel =>
    buildTableModel(data, { rev: 1, homeId: 'a' as PersonId, lang: 'en', year: 2026, reliability: { researchTree: false, originFeature: false } });
const col = (id: string) => columnById('events', id)!;

beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-10T10:30:00Z'));
    setLanguage('en');
});
afterAll(() => { vi.useRealTimers(); setLanguage('cs'); });

describe('the Events table\'s Note column (spec 085 K-D1)', () => {
    it('is a column of the Events table named Note', () => {
        expect(col('evNote')).toBeTruthy();
        expect(columnLabel(col('evNote'))).toBe('Note');
        expect(strings.table.col.evNote).toBe('Note');
    });

    it('shows a shared census\'s note once on its row; an occupation\'s note only as its value', () => {
        const m = build(tree());
        const census = m.events.find(r => r.type === 'census')!;
        expect(census.refs).toHaveLength(2);
        expect(cellOf(m, census, col('evNote')).text).toBe('Domácnost s čeledínem Lubošem');
        const job = m.events.find(r => r.type === 'occupation')!;
        expect(cellOf(m, job, col('evNote')).empty).toBe(true);
        expect(cellOf(m, job, col('evValue')).text).toBe('kolář');
    });

    it('edits the note in the cell as a common field of every copy; no Note cell to edit at an occupation', () => {
        const data = tree();
        const m = build(data);
        const [line] = plainLines([m.events.find(r => r.type === 'census')!]);
        const t = editTargetOf('events', line, col('evNote'))!;
        expect(t).toMatchObject({ field: 'eventNote', input: 'text', personId: 'a', eventId: 'ca' });
        expect(editValueOf(data, t)).toBe('Domácnost s čeledínem Lubošem');
        expect(editChangeOf(data, t, 'Domácnost s pastýřem')).toEqual({
            ok: true, change: { kind: 'lifeEvent', personId: 'a', eventId: 'ca', field: 'note', value: 'Domácnost s pastýřem' },
        });
        expect(editChangeOf(data, t, '')).toEqual({ ok: true, change: { kind: 'lifeEvent', personId: 'a', eventId: 'ca', field: 'note', value: undefined } });
        const [jobLine] = plainLines([m.events.find(r => r.type === 'occupation')!]);
        expect(editTargetOf('events', jobLine, col('evNote'))).toBeNull();
    });
});

describe('the Note column in a protected export (spec 151 §8)', () => {
    /** A living person's own census with a note of the household (born 1984): the note is the person's data. */
    function input(): TableCsvInput {
        const data = tree();
        const living = { id: 'l', firstName: 'Ysolda', lastName: 'Hrabalcová', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
            birthDate: '1984', events: [{ id: 'cl', type: 'census', date: '2011-03-26', place: 'Kozí Hřbet', note: 'Domácnost se psem Pištalkou' }] };
        (data.persons as Record<string, unknown>).l = living;
        const model = build(data);
        const columns = ['evType', 'evWho', 'evNote'].map(col);
        return { model, type: 'events', rows: model.events, columns, pass: null };
    }

    it('Full details: both notes written', () => {
        const csv = buildTableCsv(input()).csv;
        expect(csv).toContain('Domácnost s čeledínem Lubošem');
        expect(csv).toContain('Domácnost se psem Pištalkou');
    });

    for (const mode of ['initials', 'minimal', 'anonymous', 'omit'] as PrivacyMode[]) {
        it(`${mode}: the living person's note is not written, the deceased's is`, () => {
            const csv = buildTableCsv(protectTableExport(input(), mode, 2026)).csv;
            expect(csv).toContain('Domácnost s čeledínem Lubošem');
            expect(csv).not.toContain('Pištalkou');
        });
    }
});
