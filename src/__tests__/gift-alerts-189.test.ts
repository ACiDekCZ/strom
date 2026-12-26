/**
 * The gift's highlights (spec 189 U4, K1.5, K1.6): which lists with a
 * highlight the package carries (by default the lists for recipients, D2),
 * an automatic list carried as a fixed one, the protected living left out of
 * the lists, a list's note and a person's note that name a protected living
 * person (in the cut or outside it, by name or by number) left out, only the
 * chosen lists in the package's data, the relation to the recipient, the
 * cover page's section "Worth a look" and the memory that keeps no choice.
 * An invented family.
 */

import { describe, it, expect } from 'vitest';
import type { Gender, PartnershipId, Person, PersonId, PersonList, StromData } from '../types.js';
import { defaultGiftPrivacy, giftAlertPlans, giftProtectedData, type GiftCut } from '../gift-tree.js';
import { applyGiftAlerts, defaultGiftAlertLists, giftAlertRelations, giftAlertSummary, listForRecipient } from '../gift-alerts.js';
import { recommendSectionHtml } from '../gift-cover.js';
import { saveGiftMemory } from '../gift-memory.js';

const YEAR = 2026;
const pid = (k: string) => `ga_${k}` as PersonId;

function person(k: string, firstName: string, lastName: string, gender: Gender, extra: Partial<Person> = {}): Person {
    return { id: pid(k), firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra } as Person;
}

const alert = (gift: boolean, note?: string): NonNullable<PersonList['alert']> => ({
    on: true, symbol: { t: 'emoji', v: '⭐' }, ...(note ? { note } : {}), where: { card: true, table: true }, gift,
});

/**
 * Grandfather Orvald (dead) and grandmother Mirela (dead); their son Tobin
 * (dead) with Senna (dead); Tobin's children: the recipient Ilsa (living) and
 * her brother Fenwick (living, not in her household: protected). Outside the
 * cut a living stranger, Quillon Marrow (P0099), no kin of anybody.
 */
function tree(): StromData {
    const list: Person[] = [
        person('orv', 'Orvald', 'Brask', 'male', { birthDate: '1900', deathDate: '1970', partnerships: ['ga_u0' as PartnershipId], childIds: [pid('tob')] }),
        person('mir', 'Mirela', 'Brask', 'female', { birthDate: '1905', deathDate: '1980', partnerships: ['ga_u0' as PartnershipId], childIds: [pid('tob')] }),
        person('tob', 'Tobin', 'Brask', 'male', { birthDate: '1930', deathDate: '2000', parentIds: [pid('orv'), pid('mir')], partnerships: ['ga_u1' as PartnershipId], childIds: [pid('ils'), pid('fen')] }),
        person('sen', 'Senna', 'Brask', 'female', { birthDate: '1935', deathDate: '2005', partnerships: ['ga_u1' as PartnershipId], childIds: [pid('ils'), pid('fen')] }),
        person('ils', 'Ilsa', 'Brask', 'female', { birthDate: '1960', parentIds: [pid('tob'), pid('sen')] }),
        person('fen', 'Fenwick', 'Brask', 'male', { birthDate: '1962', parentIds: [pid('tob'), pid('sen')], refn: 'P0012' }),
        person('qui', 'Quillon', 'Marrow', 'male', { birthDate: '1958', refn: 'P0099' }),
    ];
    const persons = Object.fromEntries(list.map(p => [p.id, p]));
    return {
        persons,
        partnerships: {
            ga_u0: { id: 'ga_u0', person1Id: pid('orv'), person2Id: pid('mir'), status: 'married', childIds: [pid('tob')] },
            ga_u1: { id: 'ga_u1', person1Id: pid('tob'), person2Id: pid('sen'), status: 'married', childIds: [pid('ils'), pid('fen')] },
        },
        personLists: [
            {
                id: 'farm', name: 'The farm', dynamic: false, sort: 'manual', updated: '2026-06-01T10:00:00Z',
                personIds: [pid('orv'), pid('fen'), pid('tob')],
                alert: alert(true, 'The barn they built together'),
                personNotes: [
                    { person: pid('orv'), note: 'Built the barn in 1931' },
                    { person: pid('tob'), note: 'Ask Fenwick Brask about the tractor' },
                    { person: pid('fen'), note: 'Has the deeds' },
                ],
            },
            {
                id: 'work', name: 'Open questions', dynamic: false, sort: 'manual', updated: '2026-06-01T10:00:00Z',
                personIds: [pid('mir')],
                alert: alert(false, 'Quillon Marrow may know more'),
            },
            {
                id: 'number', name: 'Letters', dynamic: false, sort: 'manual', updated: '2026-06-01T10:00:00Z',
                personIds: [pid('sen')],
                alert: alert(false, 'From the box of P0012'),
            },
            {
                id: 'anc', name: 'Ancestors', dynamic: true, rule: { kind: 'ancestors', personId: pid('ils') }, sort: 'gen', updated: '2026-06-01T10:00:00Z',
                alert: alert(true),
            },
            {
                id: 'quiet', name: 'Quiet', dynamic: false, sort: 'manual', updated: '2026-06-01T10:00:00Z', personIds: [pid('orv')],
            },
        ],
    } as unknown as StromData;
}

const cut = (): GiftCut => ({ recipients: [pid('ils')], depth: 'all' as GiftCut['depth'], branches: {} });

describe('gift highlights (spec 189 U4)', () => {
    it('plans every list with a highlight, the lists for recipients first; the protected living left out', () => {
        const plans = giftAlertPlans(tree(), cut(), defaultGiftPrivacy(), YEAR);
        expect(plans.map(p => p.listId)).toEqual(['farm', 'anc', 'work', 'number']);
        const farm = plans.find(p => p.listId === 'farm')!;
        expect(farm.inCut).toBe(3);
        expect(farm.people).toEqual([pid('orv'), pid('tob')]);
        expect(farm.omitted).toBe(1);
        // The note of Tobin names the protected brother: left out; Fenwick's own note goes with him.
        expect(farm.personNotesHidden).toBe(1);
        expect(farm.noteHidden).toBe(false);
        expect(farm.list!.personNotes).toEqual([{ person: pid('orv'), note: 'Built the barn in 1931' }]);
    });

    it("hides a list's note naming a protected living person outside the cut or by number", () => {
        const plans = giftAlertPlans(tree(), cut(), defaultGiftPrivacy(), YEAR);
        const work = plans.find(p => p.listId === 'work')!;
        expect(work.noteHidden).toBe(true);
        expect(work.list!.alert!.note).toBeUndefined();
        const number = plans.find(p => p.listId === 'number')!;
        expect(number.noteHidden).toBe(true);
    });

    it('carries an automatic list as a fixed one of its people now', () => {
        const anc = giftAlertPlans(tree(), cut(), defaultGiftPrivacy(), YEAR).find(p => p.listId === 'anc')!;
        expect(anc.auto).toBe(true);
        expect(new Set(anc.people)).toEqual(new Set([pid('ils'), pid('orv'), pid('mir'), pid('tob'), pid('sen')]));
        expect(anc.list!.dynamic).toBe(false);
        expect(anc.list!.rule).toBeUndefined();
        expect(anc.list!.personIds).toEqual(anc.people);
    });

    it('by default the package carries the lists for recipients only (D2), the others only when chosen', () => {
        expect(defaultGiftAlertLists(tree())).toEqual(['farm', 'anc']);
        const out = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR });
        expect((out.personLists ?? []).map(l => l.id).sort()).toEqual(['anc', 'farm']);
        // The protected brother is in no list and no note names him.
        const json = JSON.stringify(out.personLists);
        expect(json).not.toContain(pid('fen'));
        expect(json).not.toContain('Fenwick');
        expect(json).not.toContain('Quillon');

        const chosen = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR, alertLists: ['work'] });
        expect((chosen.personLists ?? []).map(l => l.id)).toEqual(['work']);
        expect(chosen.personLists![0].alert!.note).toBeUndefined();

        const none = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR, alertLists: [] });
        expect(none.personLists).toBeUndefined();
    });

    it("carries the chosen lists in the order of the choice, the giver's order (1221)", () => {
        const out = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR, alertLists: ['work', 'anc', 'farm'] });
        expect((out.personLists ?? []).map(l => l.id)).toEqual(['work', 'anc', 'farm']);
        const plans = giftAlertPlans(tree(), cut(), defaultGiftPrivacy(), YEAR);
        const sub = applyGiftAlerts({ persons: {}, partnerships: {} } as unknown as StromData, plans, ['anc', 'farm', 'anc']);
        expect(sub.personLists!.map(l => l.id)).toEqual(['anc', 'farm']);
    });

    it("sums up what the package carries and what the protection left out (V6)", () => {
        const plans = giftAlertPlans(tree(), cut(), defaultGiftPrivacy(), YEAR);
        const sum = giftAlertSummary(plans, ['farm', 'work']);
        expect(sum.lists.map(l => l.listId)).toEqual(['farm', 'work']);
        expect(sum.people).toBe(3);
        expect(sum.omitted).toEqual([{ listId: 'farm', name: 'The farm', count: 1 }]);
        expect(sum.omittedPeople).toBe(1);
        expect(sum.notesHidden.map(n => n.listId)).toEqual(['work']);
        expect(sum.personNotesHidden).toBe(1);
    });

    it('counts a protected living person left out of two chosen lists once (N1)', () => {
        const data = tree();
        data.personLists!.push({
            id: 'deeds', name: 'Deeds', dynamic: false, sort: 'manual', updated: '2026-06-01T10:00:00Z',
            personIds: [pid('fen'), pid('orv')], alert: alert(true),
        } as PersonList);
        const plans = giftAlertPlans(data, cut(), defaultGiftPrivacy(), YEAR);
        const sum = giftAlertSummary(plans, ['farm', 'deeds']);
        expect(sum.omittedPeople).toBe(1);
        // The breakdown by list stays.
        expect(sum.omitted.map(o => [o.listId, o.count])).toEqual([['farm', 1], ['deeds', 1]]);
        expect(sum.people).toBe(2);
    });

    it("works out the highlighted people's relation to the recipient (V3)", () => {
        const out = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR });
        const rel = new Map(giftAlertRelations(out, [pid('ils')], 'en').map(r => [r.person, r.text]));
        expect(rel.get(pid('orv'))).toMatch(/grandfather/i);
        expect(rel.get(pid('tob'))).toMatch(/father/i);
        expect(rel.has(pid('ils'))).toBe(false);
    });

    it('the cover page shows the lists with their people, links and the way to the app (§15)', () => {
        const out = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR });
        const html = recommendSectionHtml(out, {
            lang: 'en',
            files: [{ part: 'app', path: 'Ilsa Brask - app.html', bytes: 1 }],
            parts: { app: true, pages: true, book: false, fan: false, gedcom: false } as never,
            alertRelations: [{ person: pid('orv'), text: 'grandfather of Ilsa' }],
            alertPages: new Map([[pid('orv'), 'Pages/people/orvald-brask.html']]),
        });
        expect(html).toContain('class="gl-sec ua-cover"');
        expect(html).toContain('The farm');
        expect(html).toContain('The barn they built together');
        expect(html).toContain('href="Pages/people/orvald-brask.html"');
        expect(html).toContain('grandfather of Ilsa');
        expect(html).toContain('Built the barn in 1931');
        expect(html).toContain('href="Ilsa%20Brask%20-%20app.html"');
        expect(html).not.toContain('Fenwick');
        const bare = recommendSectionHtml({ ...out, personLists: [] }, { lang: 'en', files: [], parts: { app: true } as never });
        expect(bare).toBe('');
    });

    it('the cover page links each list to its tour and slideshow in the app, only with the app (1221, spec 203)', () => {
        const data = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR, alertLists: ['work', 'farm'] });
        // Seven people in the farm's list: five on the page, the rest in the app.
        const extra = ['a1', 'a2', 'a3', 'a4', 'a5'].map(k => person(k, `Aster${k}`, 'Brask', 'male', { birthDate: '1800', deathDate: '1850' }));
        for (const p of extra) data.persons[p.id] = p;
        const farm = data.personLists!.find(l => l.id === 'farm')!;
        farm.personIds = [...(farm.personIds ?? []), ...extra.map(p => p.id)];
        const withApp = recommendSectionHtml(data, {
            lang: 'en',
            files: [{ part: 'app', path: 'Ilsa Brask - app.html', bytes: 1 }],
            parts: { app: true } as never,
        });
        const links = [...withApp.matchAll(/<a class="sp-card-go ua-cover-tour" href="([^"]*)">([^<]*)</g)].map(m => [m[1], m[2]]);
        // In the order of the gift's lists (the giver's order).
        expect(links).toEqual([
            ['Ilsa%20Brask%20-%20app.html#tour=work', 'Tour of this list in the app ›'],
            ['Ilsa%20Brask%20-%20app.html#play=work', 'Slideshow in the app ›'],
            ['Ilsa%20Brask%20-%20app.html#tour=farm', 'Tour of this list in the app ›'],
            ['Ilsa%20Brask%20-%20app.html#play=farm', 'Slideshow in the app ›'],
        ]);
        expect(withApp).toContain('and 2 more in the app<span class="ua-cover-sep"> · </span><a class="sp-card-go ua-cover-tour"');
        expect(withApp).toContain('>Look in the app ›</a>');
        const cs = recommendSectionHtml(data, { lang: 'cs', files: [{ part: 'app', path: 'app.html', bytes: 1 }], parts: { app: true } as never });
        expect(cs).toContain('href="app.html#tour=farm">Prohlídka seznamu v aplikaci ›</a>');
        const noApp = recommendSectionHtml(data, { lang: 'en', files: [], parts: { app: false, pages: true } as never });
        expect(noApp).not.toContain('#tour=');
        expect(noApp).not.toContain('ua-cover-more');
    });

    it("the cover page writes a person's years as the gift's app does (1217)", () => {
        const out = giftProtectedData(tree(), cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR });
        const html = (birthDate: string, deathDate?: string): string => {
            const orv = { ...out.persons[pid('orv')], birthDate, ...(deathDate ? { deathDate } : { deathDate: undefined }) };
            const data = { ...out, persons: { ...out.persons, [pid('orv')]: orv } };
            const m = /ua-cover-pn">Orvald Brask<span class="ua-cover-py">([^<]*)</.exec(
                recommendSectionHtml(data, { lang: 'en', files: [], parts: { app: true } as never }));
            return m?.[1] ?? '';
        };
        // A birth range and a death before a year: not "1802–1804–<1850".
        expect(html('1802..1804', '<1850')).toBe('* 1802–1804 † &lt;1850');
        expect(html('1900', '1970')).toBe('1900 – 1970');
        expect(html('~1900', '1970')).toBe('~1900 – 1970');
        expect(html('1900')).toBe('* 1900');
    });

    it('the memory of a gift keeps no choice of lists (D2)', () => {
        const store = new Map<string, string>();
        const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
        saveGiftMemory('t1', pid('ils'), { lastAt: '2026-12-01', cutSize: 4, settings: { alertLists: ['work'] } as never }, storage);
        expect([...store.values()].join('')).not.toContain('alertLists');
    });
});

describe('a gift\'s automatic list about the sender\'s home person (1220)', () => {
    /** The sender's home person Tobin; the recipient Ilsa has a daughter Kaia (living, her household). */
    function senderTree(): StromData {
        const d = tree();
        d.defaultPersonId = pid('tob');
        d.persons[pid('kai')] = person('kai', 'Kaia', 'Brask', 'female', { birthDate: '1990', parentIds: [pid('ils')] });
        d.persons[pid('ils')].childIds = [pid('kai')];
        const base = { sort: 'gen', updated: '2026-06-01T10:00:00Z', alert: alert(true) } as const;
        d.personLists = [
            // Rules about the home person: the recipient's in the gift, their names as they are.
            { id: 'desc', name: 'Tobin\'s line', dynamic: true, rule: { kind: 'descendants', personId: pid('tob'), personName: 'Tobin Brask' }, ...base },
            {
                id: 'cust', name: 'Before Tobin', dynamic: false, ...base,
                custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'ancestors', p: { personId: pid('tob'), personName: 'Tobin Brask' } }] } },
            },
            // Another person in the rule, a fixed list naming the home person: as they are.
            { id: 'other', name: 'Mirela\'s line', dynamic: true, rule: { kind: 'descendants', personId: pid('mir'), personName: 'Mirela Brask' }, ...base },
            { id: 'fixed', name: 'Tobin alone', dynamic: false, personIds: [pid('tob')], ...base, sort: 'manual' },
        ] as unknown as PersonList[];
        return d;
    }
    const people = (d: StromData, id: string) => d.personLists!.find(l => l.id === id)?.personIds;

    it('the gift\'s list is worked out for the recipient; another person, a fixed list and the names stay; the sender\'s tree unchanged', () => {
        const sender = senderTree();
        const before = structuredClone(sender.personLists);
        const out = giftProtectedData(sender, cut(), defaultGiftPrivacy(), { photos: false, currentYear: YEAR, alertLists: ['desc', 'cust', 'other', 'fixed'] });
        // Ilsa and her descendants (Kaia), not Tobin and his (Fenwick protected).
        expect(people(out, 'desc')).toEqual([pid('ils'), pid('kai')]);
        // Ilsa and her ancestors: her parents and grandparents, not Tobin and his parents alone.
        expect([...people(out, 'cust')!].sort()).toEqual([pid('ils'), pid('mir'), pid('orv'), pid('sen'), pid('tob')].sort());
        expect([...people(out, 'other')!].sort()).toEqual([pid('ils'), pid('kai'), pid('mir'), pid('tob')].sort());
        expect(people(out, 'fixed')).toEqual([pid('tob')]);
        expect(out.personLists!.map(l => l.name)).toEqual(['Tobin\'s line', 'Before Tobin', 'Mirela\'s line', 'Tobin alone']);
        expect(sender.personLists).toEqual(before);
        // The guide's preview counts the same people.
        const plans = giftAlertPlans(senderTree(), cut(), defaultGiftPrivacy(), YEAR);
        expect(plans.find(p => p.listId === 'desc')!.people).toEqual([pid('ils'), pid('kai')]);
        expect(plans.find(p => p.listId === 'desc')!.name).toBe('Tobin\'s line');
    });

    it('listForRecipient: Ancestors, Descendants and Family of the home person in a custom rule, nested; nothing else', () => {
        const d = senderTree();
        const family = { t: 'cond', c: 'family', p: { personId: pid('tob'), personName: 'Tobin Brask', up: 1, via: 'both', down: 1, width: 'line', spouses: 'none' } };
        const list = {
            id: 'x', name: 'Mixed', dynamic: false, sort: 'gen', updated: '2026-06-01T10:00:00Z',
            custom: { v: 1, auto: true, root: { t: 'group', op: 'any', items: [
                family,
                { t: 'group', op: 'all', items: [{ t: 'cond', c: 'descendants', p: { personId: pid('tob'), personName: 'Tobin Brask' } }, { t: 'cond', c: 'gender', p: { value: 'female' } }] },
                { t: 'cond', c: 'ancestors', p: { personId: pid('sen'), personName: 'Senna Brask' } },
            ] } },
        } as unknown as PersonList;
        const out = listForRecipient(list, pid('tob'), pid('ils'), d);
        const text = JSON.stringify(out.custom);
        expect(text).not.toContain(pid('tob'));
        expect(text.match(new RegExp(pid('ils'), 'g'))).toHaveLength(2);
        expect(text).toContain(pid('sen'));
        expect(out.name).toBe('Mixed');
        expect(list.custom!.root.items[0]).toEqual(family);
        // A fixed custom list, a list about someone else, the recipient as the home person: the same list.
        const fixed = { ...list, custom: { ...list.custom!, auto: false } } as PersonList;
        expect(listForRecipient(fixed, pid('tob'), pid('ils'), d)).toBe(fixed);
        expect(listForRecipient(list, pid('orv'), pid('ils'), d)).toBe(list);
        expect(listForRecipient(list, pid('ils'), pid('ils'), d)).toBe(list);
    });
});
