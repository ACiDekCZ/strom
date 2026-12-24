/**
 * spec 145 T9 §4: the lists' rules Has a house, Lived in a house with history and Married into a house —
 * who they take in, the years, in words in every language, kept by the list's data, offered only in a tree with houses.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { Person, PersonId, RuleCond, RuleNode, StromData } from '../types.js';
import { village } from './helpers/house-village-fixture.js';
import { lineageIndexOf } from '../person-lists.js';
import { condLabel, condMissing, condNeed, evalNode, hasHouseIds, marriedIntoHouseIds, ruleMarriedHouseChoices, stripTemplateParams } from '../person-list-rules.js';
import { sanitizeCustomRule, sanitizePersonLists } from '../person-lists-data.js';
import { ruleCatalog } from '../ui/person-list-rule-editors.js';
import '../ui/person-list-rule-near.js';
import '../ui/person-list-rule-house.js';
import { getStringsForLang, setLanguage } from '../strings.js';

/** The village and Ctibor, born 1900 at Zálesí čp. 3: a house of one fact, no history. */
function tree(): StromData {
    const d = village();
    const ctibor: Person = {
        id: 'ctibor' as PersonId, firstName: 'Ctibor', lastName: 'Hejl', gender: 'male', isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], birthPlace: 'Zálesí', birthAddress: 'čp. 3', birthDate: '1900',
    };
    d.persons[ctibor.id] = ctibor;
    return d;
}

function noHouses(): StromData {
    const d = village();
    for (const p of Object.values(d.persons)) { delete p.birthAddress; delete p.deathAddress; delete p.events; }
    for (const u of Object.values(d.partnerships)) delete u.address;
    delete d.houses;
    return d;
}

const sorted = (s: Set<PersonId>) => [...s].sort();
const cond = (c: RuleCond['c'], p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as RuleCond);

describe('the house rules of the lists (spec 145 T9 §4)', () => {
    afterEach(() => setLanguage('cs'));
    const index = lineageIndexOf(tree());

    it('Has a house: a birth, marriage, census, residence or death at any house; "except" leaves them out', () => {
        expect(sorted(hasHouseIds(index))).toEqual(['ctibor', 'dobromil', 'hostivit', 'kunhuta', 'lubor', 'radegunda', 'svatobor']);
        expect(evalNode(index, cond('hasHouse', {})).has('vratislav' as PersonId)).toBe(false);
        const root: RuleNode = { t: 'group', op: 'all', items: [cond('alive', { value: 'deceased' }), cond('hasHouse', {}, true)] };
        const out = evalNode(index, root);
        expect(out.has('hostivit' as PersonId)).toBe(false);
        expect(condNeed(cond('hasHouse', {}))).toBeNull();
    });

    it('Lived in a house with history: only the houses over the threshold, in the years when given', () => {
        expect(sorted(hasHouseIds(index, true))).toEqual(['dobromil', 'hostivit', 'kunhuta', 'lubor', 'radegunda', 'svatobor']);
        expect(sorted(evalNode(index, cond('livedInHistoryHouse', { years: { from: 1860 } })))).toEqual(['dobromil', 'hostivit', 'kunhuta', 'lubor']);
        expect(condNeed(cond('livedInHistoryHouse', { years: { from: 1900, to: 1800 } }))).toBe('years');
        expect(condNeed(cond('livedInHistoryHouse', {}))).toBeNull();
    });

    it('Married into a house: any house or one, the wedding in the years; a house gone is missing; a template forgets it', () => {
        expect(sorted(marriedIntoHouseIds(index, { house: '', houseName: '' }))).toEqual(['kunhuta', 'radegunda']);
        expect(sorted(marriedIntoHouseIds(index, { house: 'belokamen|9', houseName: '', years: { from: 1850 } }))).toEqual(['kunhuta']);
        expect(marriedIntoHouseIds(index, { house: 'mlynkovice|8', houseName: '' }).size).toBe(0);
        expect(condNeed(cond('marriedIntoHouse', { house: '', houseName: '' }))).toBeNull();
        expect(condMissing(index, cond('marriedIntoHouse', { house: 'zalesi|1', houseName: 'Zálesí čp. 1' }))).toEqual({ kind: 'place', name: 'Zálesí čp. 1' });
        expect(condMissing(index, cond('marriedIntoHouse', { house: '', houseName: '' }))).toBeNull();
        expect(evalNode(index, cond('marriedIntoHouse', { house: 'zalesi|1', houseName: '' })).size).toBe(0);
        const root = stripTemplateParams({ t: 'group', op: 'all', items: [cond('marriedIntoHouse', { house: 'belokamen|16', houseName: 'x', years: { from: 1800 } })] });
        expect(root.items[0]).toMatchObject({ p: { house: '', houseName: '', years: { from: 1800 } } });
        // The house menu counts the people who married into each house.
        expect(ruleMarriedHouseChoices(index).find(h => h.id === 'belokamen|16')?.persons).toBe(2);
    });

    it('in words, in every language', () => {
        setLanguage('cs');
        expect(condLabel(cond('hasHouse', {}), index)).toBe('má dům');
        expect(condLabel(cond('hasHouse', {}, true), index)).toBe('osob s domem');
        expect(condLabel(cond('livedInHistoryHouse', { years: { from: 1850, to: 1900 } }), index)).toBe('žil(a) v domě s historií v letech 1850–1900');
        expect(condLabel(cond('marriedIntoHouse', { house: 'belokamen|16', houseName: '', years: { from: 1850, to: 1900 } }), index))
            .toBe('přiženil(a) se nebo přivdala do domu Bělokamen čp. 16 v letech 1850–1900');
        expect(condLabel(cond('marriedIntoHouse', { house: '', houseName: '' }), index)).toBe('přiženil(a) se nebo přivdala do domu');
        setLanguage('en');
        expect(condLabel(cond('marriedIntoHouse', { house: '', houseName: '' }), index)).toBe('married into a house');
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const t = getStringsForLang(lang);
            for (const c of ['hasHouse', 'livedInHistoryHouse', 'marriedIntoHouse'] as const) {
                expect(t.lists.rules.cond[c], `${lang} ${c}`).toBeTruthy();
                expect(t.lists.rules.catalog.sub[c], `${lang} ${c}`).toBeTruthy();
            }
            expect(t.lists.rules.say.hasHouseNot, lang).toBeTruthy();
            expect(t.lists.rules.say.livedInHistoryHouse('1850–1900'), lang).toContain('1850–1900');
            expect(t.lists.rules.say.marriedIntoHouse('B 16', '1850–1900'), lang).toMatch(/B 16.*1850–1900/);
            expect(t.houses.integration.rulePreviewAny(5), lang).toMatch(/5/);
            expect(t.houses.integration.rulePreviewHistory(5), lang).toMatch(/5/);
            expect(t.houses.integration.rulePreviewMarried(5, null, null), lang).toMatch(/5/);
            expect(t.houses.integration.ruleAnyHouse, lang).toBeTruthy();
        }
    });

    it('is kept by the list\'s data; the years only when one end is set', () => {
        const rule = sanitizeCustomRule({ v: 1, root: { t: 'group', op: 'all', items: [
            { t: 'cond', c: 'hasHouse', p: { junk: 1 } },
            { t: 'cond', c: 'livedInHistoryHouse', p: { years: {} } },
            { t: 'cond', c: 'marriedIntoHouse', p: { house: 'belokamen|16', houseName: 'U Prouzalů', years: { from: 1850 } } },
        ] } });
        expect(rule?.root.items.map(i => (i as RuleCond).p)).toEqual([{}, {}, { house: 'belokamen|16', houseName: 'U Prouzalů', years: { from: 1850 } }]);
    });

    it('offered right after Lived in the house, only in a tree with houses', () => {
        const cat = ruleCatalog(index).map(e => e.c);
        const at = cat.indexOf('livedInHouse');
        expect(cat.slice(at, at + 4)).toEqual(['livedInHouse', 'hasHouse', 'livedInHistoryHouse', 'marriedIntoHouse']);
        const bare = ruleCatalog(lineageIndexOf(noHouses())).map(e => e.c);
        for (const c of ['hasHouse', 'livedInHistoryHouse', 'marriedIntoHouse']) expect(bare).not.toContain(c);
    });
});

describe('a list with a rule this version does not know (spec 198 P3)', () => {
    it('stays with its people, only its rule is not used; the other lists stay as they are', () => {
        const rule = (c: string) => ({ kind: 'custom', v: 1, root: { t: 'group', op: 'all', items: [{ t: 'cond', c, p: {} }] } });
        const list = (id: string, c: string) => ({ id, name: id, dynamic: false, personIds: ['ctibor'], sort: 'name', updated: '2026-01-01T00:00:00.000Z', rule: rule(c), custom: rule(c) });
        const kept = sanitizePersonLists([list('pl_new', 'houseOfTomorrow'), list('pl_known', 'hasHouse')] as never) ?? [];
        expect(kept.map(l => l.id)).toEqual(['pl_new', 'pl_known']);
        expect(JSON.stringify(kept[0])).toContain('ctibor');
        expect(sanitizeCustomRule(rule('houseOfTomorrow'))).toBeNull();
        expect(sanitizeCustomRule(rule('hasHouse'))).not.toBeNull();
    });
});
