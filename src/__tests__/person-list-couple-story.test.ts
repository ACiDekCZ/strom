/**
 * A story told only at a couple (Partnership.story) counts for both partners
 * in the lists of people: the condition "has a story" and its opposite, the
 * text in a story, the summary's count and the highlight on the cards.
 * A fictional family.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DataManager } from '../data.js';
import { buildLineages } from '../lineage.js';
import { alertIndex, PRESET_EMOJI } from '../person-list-alerts.js';
import { evalNode } from '../person-list-rules.js';
import { listSummary } from '../person-lists.js';
import { personHasStory, personStoryTexts } from '../story-text.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { Partnership, PartnershipId, Person, PersonId, PersonList, RuleGroup, StromData } from '../types.js';

const id = (s: string) => s as PersonId;
const told = (text: string) => ({ text, status: 'final' }) as Partnership['story'];

/**
 * Ada has her own story. Bruno + Cilka have one as a couple. Bruno's other
 * union, with Dora, has an empty text. Emil + Flora have none.
 */
function family(coupleText = 'They kept the FERRY at Vrbatín.', lists: PersonList[] = []): StromData {
    const p = (pid: string, unions: string[], o: Partial<Person> = {}): Person =>
        ({ id: id(pid), firstName: pid, lastName: 'Ostrovid', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: unions as PartnershipId[], ...o });
    const u = (uid: string, a: string, b: string, story?: Partnership['story']): Partnership =>
        ({ id: uid as PartnershipId, person1Id: id(a), person2Id: id(b), childIds: [], status: 'married', ...(story ? { story } : {}) });
    return {
        version: STROM_DATA_VERSION,
        persons: {
            ada: p('ada', [], { story: told('Ada kept the bakery.') }),
            bruno: p('bruno', ['u0', 'u1'], { notes: 'A ferry of paper.' }), cilka: p('cilka', ['u1']), dora: p('dora', ['u0']),
            emil: p('emil', ['u2']), flora: p('flora', ['u2']),
        } as StromData['persons'],
        partnerships: {
            u0: u('u0', 'bruno', 'dora', told('  \n ')), u1: u('u1', 'bruno', 'cilka', told(coupleText)), u2: u('u2', 'emil', 'flora'),
        } as StromData['partnerships'],
        ...(lists.length ? { personLists: lists } : {}),
    } as StromData;
}

const has = (have: boolean): RuleGroup => ({ t: 'group', op: 'all', items: [{ t: 'cond', c: 'has', p: { what: 'story', have } }] });
const text = (query: string, where: 'story' | 'note' | 'both'): RuleGroup => ({ t: 'group', op: 'all', items: [{ t: 'cond', c: 'text', p: { query, where } }] });
const people = (data: StromData, rule: RuleGroup): string[] => [...evalNode(buildLineages(data), rule)].sort();
const starred = (): PersonList => ({
    id: 'pl-story', name: 'Told', dynamic: false, custom: { v: 1, root: has(true), auto: true }, sort: 'old', updated: '',
    alert: { on: true, symbol: { t: 'emoji', v: PRESET_EMOJI.story }, preset: 'story', where: { card: true, table: false }, gift: false },
});

describe('a couple\'s story counts for both partners', () => {
    it('"has a story": the own one, or one of any couple; an empty text is none', () => {
        expect(people(family(), has(true))).toEqual(['ada', 'bruno', 'cilka']);
        expect(people(family('   '), has(true))).toEqual(['ada']);
    });

    it('"no story" leaves such a couple out', () => {
        expect(people(family(), has(false))).toEqual(['dora', 'emil', 'flora']);
    });

    it('a text in the story is looked for in the couple\'s too, never across two stories', () => {
        expect(people(family(), text('ferry', 'story'))).toEqual(['bruno', 'cilka']);
        expect(people(family(), text('ferry', 'both'))).toEqual(['bruno', 'cilka']);
        expect(people(family(), text('ferry', 'note'))).toEqual(['bruno']);
        expect(people(family(), text('bakery', 'story'))).toEqual(['ada']);
        const d = family('begins here');
        d.persons[id('bruno')].story = told('it ends');
        expect(personStoryTexts(d, d.persons[id('bruno')])).toEqual(['it ends', 'begins here']);
        expect(people(d, text('ends begins', 'story'))).toEqual([]);
    });

    it('the summary counts them', () => {
        const all: PersonList = { id: 'pl', name: 'All', dynamic: false, personIds: ['ada', 'bruno', 'cilka', 'dora', 'emil', 'flora'].map(id), sort: 'manual', updated: '' };
        expect(listSummary(buildLineages(family()), all).withStory).toBe(3);
    });

    it('a union no longer in the tree is no story', () => {
        const d = family();
        delete (d.partnerships as Record<string, Partnership>).u1;
        expect(personHasStory(d, d.persons[id('cilka')])).toBe(false);
    });
});

describe('the highlight on the cards', () => {
    beforeEach(() => { DataManager.loadStromData(family('', [starred()])); });
    afterEach(() => { DataManager.loadStromData({ version: STROM_DATA_VERSION, persons: {}, partnerships: {} } as StromData); });

    const marked = (): string[] => [...alertIndex(DataManager.getLineageIndex(), { mode: 'edit', where: 'card' }).keys()].sort();

    it('both partners have the star; a couple\'s story that came or went is worked out anew', () => {
        expect(marked()).toEqual(['ada']);
        DataManager.loadStromData(family('They kept the ferry.', [starred()]));
        expect(marked()).toEqual(['ada', 'bruno', 'cilka']);
        DataManager.loadStromData(family('', [starred()]));
        expect(marked()).toEqual(['ada']);
    });
});
