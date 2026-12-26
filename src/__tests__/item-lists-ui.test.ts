/** The parts of the detail of a list of houses or files (spec 191 §5, §6): a missing house, dates, the highlight, notes. */
import { describe, expect, it } from 'vitest';
import { goneHouse, itemListDetailHtml, itemListMeta, type ItemDetailState, type ItemRow } from '../ui/item-lists-ui.js';
import { materialSortDate } from '../item-list-media-files.js';
import { itemAlertSectionHtml, itemNoteHtml } from '../ui/person-list-alert-detail.js';
import { houseIdOf } from '../houses.js';
import { strings } from '../strings.js';
import type { ItemList } from '../list-kinds.js';

const houses = (over: Partial<ItemList> = {}): ItemList => ({
    id: 'l1', name: 'To visit', kind: 'houses', dynamic: false, personIds: [], houses: [], created: '2026-12-25T10:00:00Z', updated: '2026-12-25T10:00:00Z', ...over,
} as unknown as ItemList);
const st: ItemDetailState = {
    ro: false, narrow: false, nameRow: acts => `<h3>x</h3>${acts}`, ruleRow: '', ruleNote: '', editRule: '', menuOpen: false, sortOpen: false, symOpen: false, uaOpen: false,
    noteDraft: null, menuRow: null, noteEdit: null, focusRow: null,
};
const row = (over: Partial<ItemRow> = {}): ItemRow => ({ id: 'a|1', keys: ['a|1'], name: 'čp. 1', title: 'Bělokamen čp. 1', meta: 'Bělokamen', years: '', note: '', gone: false, ...over });
const alert = { on: true, symbol: { t: 'emoji', v: '⭐' }, preset: 'story', where: { card: true, table: false }, gift: false };

describe('the detail of a list of houses or files (191)', () => {
    it('a missing house: its number, and the town after what became of it', () => {
        expect(goneHouse('Horní Bělokamen čp. 4', houseIdOf('Horní Bělokamen', 'čp. 4')))
            .toEqual({ name: 'čp.\u00a04', meta: `${strings.lists.items.gone} · Horní Bělokamen` });
        expect(goneHouse('Something else', 'x|9')).toEqual({ name: 'Something else', meta: strings.lists.items.gone });
    });

    it('a file is ordered by a date of the tree or of the archive', () => {
        expect(materialSortDate('1924-05-03')).toBe('1924-05-03');
        expect(materialSortDate('3 MAY 1924')).toBe('1924-05-03');
        expect(materialSortDate(undefined)).toBeUndefined();
    });

    it('the overview line and the detail count the missing houses; a missing one has Remove in words', () => {
        const rows = [row(), row({ id: 'a|2', keys: ['a|2'], name: 'čp. 2', gone: true })];
        expect(itemListMeta(houses(), rows)).toBe('Houses · 2 · 1 missing');
        const html = itemListDetailHtml(houses(), rows, st);
        expect(html.match(/pl-gone-x/g)).toHaveLength(1);
        expect(html.match(/class="pl-x"/g)).toHaveLength(1);
        expect(html).not.toContain(strings.lists.items.openInMaterials);
    });

    it('a read-only tree has nothing to change, only to show and to sort', () => {
        const html = itemListDetailHtml(houses({ alert } as unknown as Partial<ItemList>), [row({ note: 'n' }), row({ id: 'a|2', gone: true })], { ...st, ro: true });
        expect(html.match(/data-act="[^"]*"/g)).toEqual(['data-act="play"', 'data-act="sort"']);
        expect(html).not.toContain('pl-handle');
    });

    it('the highlight: the symbol, the note and for recipients, its own symbol named', () => {
        const html = itemAlertSectionHtml(houses({ alert } as unknown as Partial<ItemList>), { ro: false, noteDraft: null, symOpen: false, open: true });
        expect(html).toContain('Interesting story · house page, Houses window, Table');
        expect(html).toContain('id="ua-note"');
        expect(html).not.toContain('ua-where');
        expect(html).toMatch(/data-key="ua-gift"><span>/);
        const gift = itemAlertSectionHtml(houses({ alert: { ...alert, gift: true } } as unknown as Partial<ItemList>), { ro: false, noteDraft: null, symOpen: false, open: true });
        expect(gift).toContain('data-key="ua-gift" checked>');
        expect(gift).toContain('Table · for recipients');
    });

    it('a house has a note without a highlight; a file shows its own in the row', () => {
        expect(itemNoteHtml('a|1', '', { ro: false, edit: null, label: 'l', inline: false }).cls).toBe(' has-ua-add');
        expect(itemNoteHtml('sha:1', 'n', { ro: false, edit: null, label: 'l', inline: true }).html).toBe('');
    });
});
