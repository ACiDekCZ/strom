/**
 * Table view, spec 178 §16: rows selected together (a range by Shift, one row
 * in or out by Cmd / Ctrl) and "Fill in for the selected…" — the preview
 * (only empty cells or filled ones too, the rows left unchanged and why) and
 * the write as one undo step that undoes every person at once. Invented data.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { PersonId, StromData, TreeId } from '../types.js';
import { setLanguage } from '../strings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { defaultTypeState, selectOnlyRow, selectRowRange, selectedRows, toggleRowSelected } from '../ui/table-view/table-state.js';
import { fillChanges, fillCount, fillPreview, writeFill, type FillChange } from '../ui/table-view/table-fill.js';

const P = (id: string) => id as PersonId;

/** Five invented people: two without a birthplace, one with it, one with the value already, one with two residences. */
function tree(): StromData {
    const person = (id: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });
    const persons = {
        a: person('a', 'Ivar', 'Ostrovid'),
        b: person('b', 'Lena', 'Ostrovid', { gender: 'female' }),
        c: person('c', 'Tor', 'Lindvik', { birthPlace: 'Velmora' }),
        d: person('d', 'Siv', 'Norhamn', { birthPlace: 'Kestrow' }),
        e: person('e', 'Aud', 'Berghall', {
            events: [{ id: 'r1', type: 'residence', place: 'Velmora' }, { id: 'r2', type: 'residence', place: 'Kestrow' }],
        }),
    };
    return { persons, partnerships: {} } as unknown as StromData;
}

const ALL = ['a', 'b', 'c', 'd', 'e'].map(P);

beforeEach(() => setLanguage('en'));

describe('rows selected together (spec 178 §16)', () => {
    const order = ['p:a', 'p:b', 'p:c', 'p:d', 'p:e'];

    it('Shift + click selects the range from the anchor, in the order drawn, either way', () => {
        const st = defaultTypeState('persons');
        selectOnlyRow(st, 'p:b');
        selectRowRange(st, 'p:d', order);
        expect([...st.selectedRowKeys]).toEqual(['p:b', 'p:c', 'p:d']);
        expect(st.selected).toBe('p:d');
        // The anchor stays: a second Shift + click above it takes the other side.
        selectRowRange(st, 'p:a', order);
        expect([...st.selectedRowKeys]).toEqual(['p:a', 'p:b']);
    });

    it('Cmd / Ctrl + click adds a row (keeping the one selected before) and takes it out again', () => {
        const st = defaultTypeState('persons');
        selectOnlyRow(st, 'p:a');
        toggleRowSelected(st, 'p:c');
        expect([...st.selectedRowKeys].sort()).toEqual(['p:a', 'p:c']);
        toggleRowSelected(st, 'p:e');
        toggleRowSelected(st, 'p:c');
        expect([...st.selectedRowKeys].sort()).toEqual(['p:a', 'p:e']);
        expect(st.selected).toBe('p:e');
        // Only rows still shown, in their order; under two rows: none.
        expect(selectedRows(st, ['p:e', 'p:a'])).toEqual(['p:e', 'p:a']);
        expect(selectedRows(st, ['p:a'])).toEqual([]);
        // A plain click: that row alone.
        selectOnlyRow(st, 'p:b');
        expect(st.selectedRowKeys.size).toBe(0);
    });
});

describe('Fill in for the selected: the preview (spec 178 §16)', () => {
    it('only empty cells: the filled ones are kept and said so, the same value is unchanged', () => {
        const rows = fillPreview(tree(), ALL, 'bPlace', ' Kestrow ', false);
        expect(rows.map(r => [r.personId, r.status])).toEqual([
            ['a', 'change'], ['b', 'change'], ['c', 'filled'], ['d', 'same'], ['e', 'change'],
        ]);
        expect(fillCount(rows)).toBe(3);
        expect(rows.find(r => r.personId === 'c')!.old).toBe('Velmora');
    });

    it('overwrite filled too: the filled one changes, the same value still does not', () => {
        const rows = fillPreview(tree(), ALL, 'bPlace', 'Kestrow', true);
        expect(rows.filter(r => r.status === 'change').map(r => r.personId)).toEqual(['a', 'b', 'c', 'e']);
        expect(rows.find(r => r.personId === 'd')!.status).toBe('same');
    });

    it('several residences are a history the fill leaves; a locked person is not changed; an empty value changes nobody', () => {
        const rows = fillPreview(tree(), ALL, 'res', 'Velmora', true, id => id === 'a');
        expect(rows.find(r => r.personId === 'e')!.status).toBe('several');
        expect(rows.find(r => r.personId === 'a')!.status).toBe('locked');
        expect(fillCount(fillPreview(tree(), ALL, 'bPlace', '  ', true))).toBe(0);
    });

    it('a residence or a religion is added as an event, a surname written as the cell writes it', () => {
        const data = tree();
        const res = fillChanges(data, fillPreview(data, [P('a')], 'res', 'Velmora', false), 'Velmora');
        expect(res).toEqual([{ kind: 'event', personId: 'a', type: 'residence', eventId: null, updates: { type: 'residence', place: 'Velmora' } }]);
        const rel = fillChanges(data, fillPreview(data, [P('b')], 'rel', 'Lutheran', false), 'Lutheran');
        expect(rel).toEqual([{ kind: 'event', personId: 'b', type: 'religion', eventId: null, updates: { type: 'religion', note: 'Lutheran' } }]);
        const sur = fillChanges(data, fillPreview(data, [P('c')], 'birthSurname', 'Rossi', true), 'Rossi');
        expect(sur).toEqual([{ kind: 'person', personId: 'c', updates: { lastName: 'Rossi' } }]);
    });
});

describe('Fill in for the selected: the write (spec 178 §16)', () => {
    const TREE = 'table-fill-test-tree' as TreeId;

    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = tree();
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    });

    /** The cell's own writes, as the Table makes them (an occupation is not filled here). */
    const apply = (c: FillChange): void => {
        if (c.kind === 'person') DataManager.updatePerson(c.personId, c.updates);
        else if (c.kind === 'event' && !c.eventId) DataManager.addLifeEvent(c.personId, { ...c.updates, type: c.type });
    };

    it('every person in one undo step named after the column and the count; one Undo takes all back', () => {
        const data = DataManager.getData();
        const changes = fillChanges(data, fillPreview(data, ALL, 'bPlace', 'Kestrow', false), 'Kestrow');
        expect(writeFill('bPlace', changes, apply)).toBe(3);
        const now = DataManager.getData().persons;
        expect([now[P('a')].birthPlace, now[P('b')].birthPlace, now[P('c')].birthPlace, now[P('e')].birthPlace]).toEqual(['Kestrow', 'Kestrow', 'Velmora', 'Kestrow']);
        expect(UndoManager.peekUndoDescription()).toBe('filling in the birthplace for 3 people');
        DataManager.undo();
        const back = DataManager.getData().persons;
        expect([back[P('a')].birthPlace, back[P('b')].birthPlace, back[P('e')].birthPlace]).toEqual([undefined, undefined, undefined]);
        expect(UndoManager.canUndo()).toBe(false);
    });

    it('Czech: the undo step says the column in the genitive', () => {
        setLanguage('cs');
        const data = DataManager.getData();
        writeFill('bPlace', fillChanges(data, fillPreview(data, [P('a'), P('b')], 'bPlace', 'Kestrow', false), 'Kestrow'), apply);
        expect(UndoManager.peekUndoDescription()).toBe('vyplnění místa narození u 2 osob');
    });
});
