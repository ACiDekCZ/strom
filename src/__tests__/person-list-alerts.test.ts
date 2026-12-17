/**
 * The highlights of lists of people (spec 189 U3, data version 32): the
 * stored highlight and the people's notes as kept on load, a newer app's
 * fields kept, the notes through a delete and a merge, the GEDCOM round trip
 * to a research, the cut of a note at its limit, and which lists highlight a
 * person where and in what order. A fictional family of Bělokamen.
 */
import { describe, it, expect } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import {
    ALERT_NOTE_MAX, ALERT_PERSON_NOTE_MAX, alertListsWithPerson, cleanEmoji, cleanNote, cleanShortText, clipGraphemes,
    onPersonDeleted, onPersonsMerged, sanitizePersonList, withNotesFitted,
} from '../person-lists-data.js';
import { alertIndex, alertLists, alertPillHtml, alertTipHtml, flagText, PRESET_EMOJI } from '../person-list-alerts.js';
import { buildLineages } from '../lineage.js';
import { graphemes } from '../text-clip.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { Partnership, PartnershipId, Person, PersonId, PersonList, PersonListAlert, StromData } from '../types.js';

const SVATOBOR = 'p_svatobor' as PersonId;
const DOBROMILA = 'p_dobromila' as PersonId;
const HOSTIVIT = 'p_hostivit' as PersonId;
const UNION = 'u_prouzal' as PartnershipId;

function person(id: PersonId, first: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return { id, firstName: first, lastName: 'Prouzal', gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...o };
}

const ALERT: PersonListAlert = { on: true, symbol: { t: 'emoji', v: PRESET_EMOJI.soldier }, preset: 'soldier', note: 'Padl u řeky.\nVzpomínka rodiny.', where: { card: true, table: false }, gift: false };

function list(id: string, name: string, o: Partial<PersonList> = {}): PersonList {
    return { id, name, dynamic: false, personIds: [SVATOBOR, HOSTIVIT], sort: 'manual', updated: '2026-12-17T08:00:00.000Z', ...o };
}

function family(lists: PersonList[]): StromData {
    const union: Partnership = { id: UNION, person1Id: SVATOBOR, person2Id: DOBROMILA, childIds: [HOSTIVIT], status: 'married' } as Partnership;
    return {
        version: STROM_DATA_VERSION,
        persons: {
            [SVATOBOR]: person(SVATOBOR, 'Svatobor', 'male', { partnerships: [UNION], childIds: [HOSTIVIT] }),
            [DOBROMILA]: person(DOBROMILA, 'Dobromila', 'female', { partnerships: [UNION], childIds: [HOSTIVIT] }),
            [HOSTIVIT]: person(HOSTIVIT, 'Hostivít', 'male', { parentIds: [SVATOBOR, DOBROMILA] }),
        },
        partnerships: { [UNION]: union },
        personLists: lists,
    } as StromData;
}

describe('the highlight as stored (data version 32)', () => {
    it('is version 32', () => {
        expect(STROM_DATA_VERSION).toBe(32);
    });

    it('a load keeps the highlight, the notes of the list\'s people and a newer app\'s fields', () => {
        const raw = {
            ...list('pl-war', 'Vojáci'),
            alert: { ...ALERT, extra: 1 },
            personNotes: [{ person: HOSTIVIT, note: '  Odveden 1914.  ' }, { person: DOBROMILA, note: 'není v seznamu' }, { person: HOSTIVIT, note: 'druhá' }, { person: SVATOBOR, note: '   ' }],
            futureField: { kind: 'x', n: [1, 2] },
            __proto__x: 'kept?',
        };
        const l = sanitizePersonList(JSON.parse(JSON.stringify(raw)))!;
        expect(l.alert).toEqual(ALERT);
        expect(l.personNotes).toEqual([{ person: HOSTIVIT, note: 'Odveden 1914.' }]);
        expect((l as unknown as Record<string, unknown>).futureField).toEqual({ kind: 'x', n: [1, 2] });
        expect((l as unknown as Record<string, unknown>).__proto__x).toBeUndefined();
    });

    it('a "__proto__" key of a file never becomes the list\'s prototype', () => {
        const l = sanitizePersonList(JSON.parse('{"id":"pl-a","name":"A","dynamic":false,"personIds":[],"sort":"old","updated":"","__proto__":{"polluted":true}}'))!;
        expect((l as unknown as Record<string, unknown>).polluted).toBeUndefined();
        expect(Object.getPrototypeOf(l)).toBe(Object.prototype);
    });

    it('defaults: the card on, the Table and recipients off; a bad symbol is none', () => {
        const l = sanitizePersonList({ ...list('pl-a', 'A'), alert: { on: true, symbol: { t: 'emoji', v: 'AB' }, where: {} } })!;
        expect(l.alert).toEqual({ on: true, symbol: null, where: { card: true, table: false }, gift: false });
        const off = sanitizePersonList({ ...list('pl-b', 'B'), alert: { on: 'yes', symbol: { t: 'text', v: 'ABCD' }, where: { card: false, table: true }, gift: 1 } })!;
        expect(off.alert).toEqual({ on: false, symbol: null, where: { card: false, table: true }, gift: false });
    });

    it('an automatic list has no notes of people', () => {
        const auto = sanitizePersonList({ id: 'pl-anc', name: 'Předci', dynamic: true, rule: { kind: 'ancestors', personId: HOSTIVIT }, sort: 'gen', updated: '', alert: ALERT, personNotes: [{ person: SVATOBOR, note: 'x' }] })!;
        expect(auto.alert?.on).toBe(true);
        expect(auto.personNotes).toBeUndefined();
        expect(withNotesFitted({ ...list('pl-a', 'A', { personIds: [SVATOBOR] }), personNotes: [{ person: HOSTIVIT, note: 'gone' }, { person: SVATOBOR, note: 'kept' }] }).personNotes)
            .toEqual([{ person: SVATOBOR, note: 'kept' }]);
    });

    it('symbols: one emoji (with its presentation selector), no flag, a short text of 1–3 letters or digits', () => {
        expect(cleanEmoji('\u2B50')).toBe('\u2B50');
        expect(cleanEmoji('\u{1F396}')).toBe('\u{1F396}\uFE0F');
        expect(cleanEmoji('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}')).toBe('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}');
        expect(cleanEmoji('\u{1F1F5}\u{1F1F1}')).toBeNull();
        expect(cleanEmoji('\u2B50\u2B50')).toBeNull();
        expect(cleanEmoji('A')).toBeNull();
        expect(flagText('\u{1F1F5}\u{1F1F1}')).toBe('PL');
        expect(cleanShortText('PL')).toBe('PL');
        expect(cleanShortText('Čš1')).toBe('Čš1');
        expect(cleanShortText('ABCD')).toBeNull();
        expect(cleanShortText('A-')).toBeNull();
    });
});

describe('the cut of a note at its limit', () => {
    const tricky = ['\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', 'e\u0301', '漢', '\u{1F44D}\u{1F3FD}', 'a', '\u{1F1E8}\u{1F1FF}', 'ř'];

    it('cut + rest = the text, never inside a character, at the limit exactly', () => {
        for (const max of [1, 2, 3, ALERT_PERSON_NOTE_MAX, ALERT_NOTE_MAX]) {
            for (let shift = 0; shift < tricky.length; shift++) {
                const chars = Array.from({ length: max + 5 }, (_, i) => tricky[(i + shift) % tricky.length]);
                const text = chars.join('');
                const cut = clipGraphemes(text, max);
                expect(text.startsWith(cut)).toBe(true);
                expect(cut + text.slice(cut.length)).toBe(text);
                expect(graphemes(cut)).toEqual(chars.slice(0, max));
                // A text at the limit stays whole.
                expect(clipGraphemes(chars.slice(0, max).join(''), max)).toBe(chars.slice(0, max).join(''));
            }
        }
    });

    it('a note keeps its lines, loses blank ends and is cut at its limit', () => {
        expect(cleanNote(' a\r\nb\rc ', 10)).toBe('a\nb\nc');
        expect(cleanNote('   ', 10)).toBeUndefined();
        expect(cleanNote('漢'.repeat(ALERT_NOTE_MAX + 3), ALERT_NOTE_MAX)).toBe('漢'.repeat(ALERT_NOTE_MAX));
    });
});

describe('the notes through a delete and a merge', () => {
    it('a deleted person loses the note; the toast counts the highlighting lists', () => {
        const data = family([
            list('pl-war', 'Vojáci', { alert: ALERT, personNotes: [{ person: HOSTIVIT, note: 'Odveden.' }, { person: SVATOBOR, note: 'Doma.' }] }),
            list('pl-off', 'Vypnuté', { alert: { ...ALERT, on: false } }),
        ]);
        expect(alertListsWithPerson(data, HOSTIVIT)).toBe(1);
        expect(onPersonDeleted(data, HOSTIVIT)).toBe(2);
        expect(data.personLists![0].personNotes).toEqual([{ person: SVATOBOR, note: 'Doma.' }]);
    });

    it('a merge passes the note to the kept person; both with one: joined by a line', () => {
        const data = family([
            list('pl-a', 'A', { personNotes: [{ person: SVATOBOR, note: 'První.' }, { person: HOSTIVIT, note: 'Druhá.' }] }),
            list('pl-b', 'B', { personIds: [HOSTIVIT], personNotes: [{ person: HOSTIVIT, note: 'Jen jeho.' }] }),
        ]);
        onPersonsMerged(data, SVATOBOR, HOSTIVIT);
        expect(data.personLists![0].personNotes).toEqual([{ person: SVATOBOR, note: 'První.\n—\nDruhá.' }]);
        expect(data.personLists![1].personIds).toEqual([SVATOBOR]);
        expect(data.personLists![1].personNotes).toEqual([{ person: SVATOBOR, note: 'Jen jeho.' }]);
    });
});

describe('the round trip through GEDCOM (a research)', () => {
    it('the highlight, the people\'s notes and a newer app\'s field come back unchanged', () => {
        const stored = list('pl-war', 'Vojáci 1914–1918', {
            alert: { ...ALERT, where: { card: true, table: true }, gift: true },
            personNotes: [{ person: HOSTIVIT, note: 'Padl u Doberdò.\n„Psal domů“ 🕯️' }],
        });
        (stored as unknown as Record<string, unknown>).futureField = { a: 'x' };
        const ged = exportToGedcom(family([stored]), 'Prouzalové', { appRecords: true }).content;
        expect(ged).toContain('_STROM_LIST');
        const back = convertToStrom(parseGedcom(ged)).data;
        const l = back.personLists?.find(x => x.id === 'pl-war');
        expect(l).toBeTruthy();
        const idOf = (first: string) => Object.values(back.persons).find(p => p.firstName === first)!.id;
        expect(l!.alert).toEqual(stored.alert);
        expect(l!.personNotes).toEqual([{ person: idOf('Hostivít'), note: stored.personNotes![0].note }]);
        expect((l as unknown as Record<string, unknown>).futureField).toEqual({ a: 'x' });
    });
});

describe('which lists highlight a person, where and in what order', () => {
    const lists = [
        list('pl-z', 'Zajímavé', { alert: { ...ALERT, symbol: { t: 'emoji', v: PRESET_EMOJI.story }, gift: false, note: undefined } }),
        list('pl-v', 'Vojáci', { alert: { ...ALERT, gift: true }, personNotes: [{ person: HOSTIVIT, note: 'Odveden.' }] }),
        list('pl-k', 'K ověření', { alert: { ...ALERT, symbol: { t: 'text', v: 'KO' }, gift: false, where: { card: false, table: true } } }),
        list('pl-o', 'Vypnuto', { alert: { ...ALERT, on: false, gift: true } }),
        list('pl-n', 'Bez upozornění'),
    ];

    it('edit mode: the card\'s lists, for recipients first, then by name', () => {
        const index = buildLineages(family(lists));
        expect(alertLists(lists, { mode: 'edit', where: 'card' }).map(l => l.id)).toEqual(['pl-v', 'pl-z']);
        expect(alertLists(lists, { mode: 'edit', where: 'table' }).map(l => l.id)).toEqual(['pl-k']);
        const marks = alertIndex(index, { mode: 'edit', where: 'card' }).get(HOSTIVIT)!;
        expect(marks.map(m => m.listId)).toEqual(['pl-v', 'pl-z']);
        expect(marks[0].personNote).toBe('Odveden.');
        expect(alertIndex(index, { mode: 'edit', where: 'card' }).get(DOBROMILA)).toBeUndefined();
    });

    it('browse mode: only the lists for recipients, wherever they show', () => {
        const index = buildLineages(family(lists));
        expect(alertLists(lists, { mode: 'browse', where: 'card' }).map(l => l.id)).toEqual(['pl-v']);
        expect(alertIndex(index, { mode: 'browse', where: 'card' }).get(SVATOBOR)!.map(m => m.listId)).toEqual(['pl-v']);
    });

    it('the mark: at most two symbols (one on a narrow card) and +k; the bubble at most three lists', () => {
        const marks = [1, 2, 3, 4].map(i => ({ listId: `l${i}`, name: `List ${i}`, symbol: null, gift: false, auto: false }));
        const pill = alertPillHtml('p1', marks, false);
        expect(pill.match(/class="ua-sym/g)!.length).toBe(2 + 3);
        expect(pill).toContain('<span class="ua-more">+2</span>');
        expect(alertPillHtml('p1', marks, true)).toContain('<span class="ua-more">+3</span>');
        const tip = alertTipHtml('p1', marks);
        expect(tip.match(/ua-tip-row/g)!.length).toBe(3);
        expect(tip).toContain('ua-tip-more');
    });
});
