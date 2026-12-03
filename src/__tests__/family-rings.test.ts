/**
 * Circles of kinship (spec 164 §1, O2, K1.2): who is in each circle of a
 * person's family, the groups of the Family section, a step − / + from a
 * circle and from own axes, the window's selection "Family of a person"
 * (text form, people, label, gone, list condition) and the condition of a
 * list with a circle. A fictional family over nine generations only: every
 * name below is invented.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
    buildLineages, familySet, kinRings, kinRingOf, ringApproxAxes, ringGroups, groupByRing, ringOf, ringSet, stepRing,
    FAMILY_PRESETS, type FamilyRing,
} from '../lineage.js';
import { setLanguage, strings } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import {
    decodeSelectionRef, encodeSelectionRef, sanitizeSelectionRef, sameSelectionRef, selectionAsRule, selectionCenter, selectionFamilyCond,
    selectionGone, selectionLabel, selectionLabelShort, selectionLabelText, selectionPersonIds, type SelectionRef,
} from '../view-selection.js';
import { condLabel, customPersonIds, customToRule } from '../person-list-rules.js';
import { sanitizeCustomRule } from '../person-lists-data.js';

type Sex = 'male' | 'female';
interface Spec { first: string; last: string; sex: Sex; born?: string; parents?: string[]; placeholder?: boolean }

function tree(people: Record<string, Spec>, unions: [string, string, string, string[]][]): StromData {
    const persons: Record<string, Person> = {};
    for (const [id, s] of Object.entries(people)) {
        persons[id] = {
            id: id as PersonId, firstName: s.first, lastName: s.last, gender: s.sex, isPlaceholder: s.placeholder === true,
            partnerships: [], parentIds: (s.parents ?? []) as PersonId[], childIds: [], birthDate: s.born,
        } as Person;
    }
    for (const p of Object.values(persons)) for (const par of p.parentIds) persons[par]?.childIds.push(p.id);
    const partnerships: Record<string, Partnership> = {};
    for (const [uid, a, b, kids] of unions) {
        partnerships[uid] = { id: uid as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: kids as PersonId[], status: 'married' };
        persons[a].partnerships.push(uid as PartnershipId);
        persons[b].partnerships.push(uid as PartnershipId);
    }
    return { version: 13, persons, partnerships } as StromData;
}

const L = (first: string, sex: Sex, born: string, parents?: string[]): Spec =>
    ({ first, last: sex === 'male' ? 'Lísek' : 'Lísková', sex, born, ...(parents ? { parents } : {}) });
const B = (first: string, sex: Sex, born: string, parents?: string[]): Spec =>
    ({ first, last: sex === 'male' ? 'Bramborník' : 'Bramborníková', sex, born, ...(parents ? { parents } : {}) });

/**
 * Marie Lísková (x) in the middle of nine generations. Her father's line goes
 * four generations up; her mother's father is a placeholder (the mother's
 * half-brother hangs on him only); each ancestor has another child whose line
 * goes down, and so do her brother and her daughter.
 */
const lisci = (): StromData => tree({
    g4: L('Velimír', 'male', '1720'), g4w: L('Dobroslava', 'female', '1722'),
    ggu: L('Křesomysl', 'male', '1748', ['g4', 'g4w']),            // (4,1) great-great-uncle
    gguKid: L('Svatoboj', 'male', '1775', ['ggu']),                  // (4,2) → past circle 4
    g3: L('Hostivít', 'male', '1745', ['g4', 'g4w']), g3w: L('Pravoslava', 'female', '1747'),
    gu: L('Lubor', 'male', '1772', ['g3', 'g3w']),                   // (3,1) great-uncle
    pc: L('Bořivoj', 'male', '1800', ['gu']),                        // (3,2) parent's cousin
    pcKid: L('Kochan', 'male', '1830', ['pc']),                      // (3,3) → past circle 4
    g2: L('Ctibor', 'male', '1770', ['g3', 'g3w']), g2w: L('Ludiše', 'female', '1773'),
    unc: L('Kojata', 'male', '1798', ['g2', 'g2w']),                 // (2,1) uncle
    cous: L('Myslibor', 'male', '1825', ['unc']),                    // (2,2) cousin
    cousKid: L('Hrdoslav', 'male', '1850', ['cous']),                // (2,3) cousin's child
    cousGk: L('Ojíř', 'male', '1880', ['cousKid']),                  // (2,4) → past circle 4
    mgf: { first: '', last: '', sex: 'male', placeholder: true },     // the mother's father: a placeholder
    mgm: B('Zdeslava', 'female', '1775'),                            // (2,0) grandmother
    munc: B('Vlastimil', 'male', '1803', ['mgf']),                   // (2,1) through the placeholder only
    father: L('Drahobor', 'male', '1795', ['g2', 'g2w']),
    mother: B('Bohdana', 'female', '1800', ['mgf', 'mgm']),
    x: L('Marie', 'female', '1825', ['father', 'mother']),
    bro: L('Vratislav', 'male', '1822', ['father', 'mother']),       // (1,1)
    broW: { first: 'Jitka', last: 'Lísková', sex: 'female', born: '1824' }, // the brother's wife: in no circle
    neph: L('Dalibor', 'male', '1848', ['bro', 'broW']),             // (1,2)
    gneph: L('Kazimír', 'male', '1875', ['neph']),                   // (1,3)
    sibGgc: L('Radim', 'male', '1900', ['gneph']),                   // (1,4)
    husb: B('Bohuslav', 'male', '1820'),                             // partner, circle 1
    husbMum: B('Hrozněta', 'female', '1795'),                        // the partner's mother: in no circle
    dau: B('Libuše', 'female', '1850', ['husb', 'x']),               // (0,1)
    gch: B('Zbyněk', 'male', '1875', ['dau']),                       // (0,2)
    ggc: B('Doubravka', 'female', '1900', ['gch']),                  // (0,3)
    gggc: B('Sudivoj', 'male', '1925', ['ggc']),                     // (0,4)
}, [
    ['u1', 'g4', 'g4w', ['ggu', 'g3']],
    ['u2', 'g3', 'g3w', ['gu', 'g2']],
    ['u3', 'g2', 'g2w', ['unc', 'father']],
    ['u4', 'mgf', 'mgm', ['mother']],
    ['u5', 'father', 'mother', ['bro', 'x']],
    ['u6', 'bro', 'broW', ['neph']],
    ['u7', 'husb', 'x', ['dau']],
]);

const P = (s: string) => s as PersonId;
const sorted = (s: Iterable<string>) => [...s].sort();

/** Who each circle adds, by the spec's table and O2. */
const ADDED: Record<string, string[]> = {
    1: ['father', 'mother', 'bro', 'husb', 'dau'],
    2: ['g2', 'g2w', 'mgm', 'unc', 'munc', 'neph', 'gch'],
    3: ['g3', 'g3w', 'gu', 'cous', 'gneph', 'ggc'],
    4: ['g4', 'g4w', 'ggu', 'pc', 'cousKid', 'sibGgc', 'gggc'],
    all: ['gguKid', 'pcKid', 'cousGk'],
};

afterEach(() => setLanguage('en'));

describe('kinRingOf (spec table, O2)', () => {
    it('counts the direct line by generations and a side line one less than its steps', () => {
        expect([kinRingOf(1, 0), kinRingOf(1, 1), kinRingOf(0, 1)]).toEqual([1, 1, 1]);
        expect([kinRingOf(2, 0), kinRingOf(2, 1), kinRingOf(1, 2), kinRingOf(0, 2)]).toEqual([2, 2, 2, 2]);
        expect([kinRingOf(3, 0), kinRingOf(3, 1), kinRingOf(2, 2), kinRingOf(1, 3), kinRingOf(0, 3)]).toEqual([3, 3, 3, 3, 3]);
        expect([kinRingOf(4, 0), kinRingOf(4, 1), kinRingOf(3, 2), kinRingOf(2, 3), kinRingOf(1, 4), kinRingOf(0, 4)]).toEqual([4, 4, 4, 4, 4, 4]);
        expect([kinRingOf(3, 3), kinRingOf(4, 2), kinRingOf(2, 4)]).toEqual([5, 5, 5]);
    });
});

describe('kinRings and ringSet (K1.2)', () => {
    it('puts every relative in exactly the circle of the table, the person and placeholders never', () => {
        const data = lisci();
        const rings = kinRings(buildLineages(data), P('x'));
        expect(rings.has(P('x'))).toBe(false);
        expect(rings.has(P('mgf'))).toBe(false);
        for (const n of [1, 2, 3, 4] as const) {
            const got = sorted([...rings].filter(([, k]) => k.ring === n).map(([id]) => id));
            expect(got, `circle ${n}`).toEqual(sorted(ADDED[n]));
        }
        expect(sorted([...rings].filter(([, k]) => k.ring > 4).map(([id]) => id))).toEqual(sorted(ADDED.all));
        expect(rings.has(P('broW'))).toBe(false);
        expect(rings.has(P('husbMum'))).toBe(false);
    });

    it('adds exactly the group of each step, the sets nested', () => {
        const index = buildLineages(lisci());
        let below = new Set<PersonId>([P('x')]);
        for (const r of [1, 2, 3, 4, 'all'] as FamilyRing[]) {
            const set = ringSet(index, P('x'), r);
            const added = sorted([...set].filter(id => !below.has(id)));
            expect(added, `circle ${r}`).toEqual(sorted(ADDED[String(r)]));
            for (const id of below) expect(set.has(id)).toBe(true);
            below = set;
        }
    });

    it('walks through a placeholder grandparent: the half-uncle on him alone is in circle 2', () => {
        const rings = kinRings(lisci(), P('x'));
        expect(rings.get(P('munc'))).toEqual({ ring: 2, a: 2, b: 1 });
    });

    it('counts a person not in the tree as nobody', () => {
        const index = buildLineages(lisci());
        expect(ringSet(index, P('nobody'), 2).size).toBe(0);
        expect(kinRings(index, P('nobody')).size).toBe(0);
    });

    it('is cached per lineage index', () => {
        const index = buildLineages(lisci());
        expect(kinRings(index, P('x'))).toBe(kinRings(index, P('x')));
    });

    it('takes both parents of the same sex and their lines', () => {
        const data = tree({
            m1: L('Mlhoslava', 'female', '1900'), m2: B('Kvítoslava', 'female', '1902'),
            gm: B('Mlada', 'female', '1875'),
            y: L('Cyril', 'male', '1930', ['m1', 'm2']), sis: L('Dobromila', 'female', '1932', ['m1', 'm2']),
        }, [['u1', 'm1', 'm2', ['y', 'sis']]]);
        data.persons[P('m2')].parentIds = [P('gm')];
        data.persons[P('gm')].childIds = [P('m2')];
        const rings = kinRings(data, P('y'));
        expect(rings.get(P('m1'))?.ring).toBe(1);
        expect(rings.get(P('m2'))?.ring).toBe(1);
        expect(rings.get(P('sis'))?.ring).toBe(1);
        expect(rings.get(P('gm'))?.ring).toBe(2);
    });

    it('gives a relative reached by two lines (a marriage of relatives) the smaller circle', () => {
        // Marie marries her cousin Myslibor: he is her partner (circle 1), their son her child (1), not a cousin's child (4).
        const data = lisci();
        data.persons[P('son')] = {
            id: P('son'), firstName: 'Vlkodav', lastName: 'Lísek', gender: 'male', isPlaceholder: false,
            partnerships: [], parentIds: [P('cous'), P('x')], childIds: [], birthDate: '1852',
        } as unknown as Person;
        data.persons[P('cous')].childIds.push(P('son'));
        data.persons[P('x')].childIds.push(P('son'));
        data.partnerships['u8' as PartnershipId] = { id: 'u8' as PartnershipId, person1Id: P('cous'), person2Id: P('x'), childIds: [P('son')], status: 'married' } as Partnership;
        data.persons[P('cous')].partnerships.push('u8' as PartnershipId);
        data.persons[P('x')].partnerships.push('u8' as PartnershipId);
        const rings = kinRings(data, P('x'));
        expect(rings.get(P('cous'))).toEqual({ ring: 1, a: 0, b: 0 });
        expect(rings.get(P('son'))).toEqual({ ring: 1, a: 0, b: 1 });
        expect(ringSet(data, P('x'), 1).has(P('son'))).toBe(true);
    });

    it('familySet with a circle is ringSet, whatever the axes say (O1)', () => {
        const index = buildLineages(lisci());
        for (const r of [1, 2, 3, 4, 'all'] as FamilyRing[]) {
            const set = familySet(index, { personId: P('x'), ...FAMILY_PRESETS.ancestors, ring: r });
            expect(sorted(set)).toEqual(sorted(ringSet(index, P('x'), r)));
        }
    });
});

describe('ringGroups (§2)', () => {
    it('groups circle by circle in the order of the section', () => {
        const groups = ringGroups(buildLineages(lisci()), P('x'), 'all');
        expect(groups.map(g => [g.ring, g.groups.map(x => x.key)])).toEqual([
            [1, ['parents', 'siblings', 'partners', 'children']],
            [2, ['grandparents', 'uncles', 'nephews', 'grandchildren']],
            [3, ['ggp', 'greatUncles', 'cousins', 'greatNephews', 'ggc']],
            [4, ['gggp', 'greatGreatUncles', 'parentsCousins', 'cousinsKids', 'siblingsGgc', 'gggc']],
            [5, ['blood']],
        ]);
        const g1 = groups[0].groups;
        expect(g1[0].ids).toEqual(['father', 'mother']);   // by birth
        expect(g1[2].ids).toEqual(['husb']);
        // Past circle 4 by circle, then the generations up, then birth.
        expect(groups[4].groups[0].ids).toEqual(['cousGk', 'pcKid', 'gguKid']);
    });

    it('a smaller circle has fewer circles; own axes put the partners of relatives last', () => {
        const index = buildLineages(lisci());
        expect(ringGroups(index, P('x'), 1).map(g => g.ring)).toEqual([1]);
        const own = familySet(index, { personId: P('x'), ...FAMILY_PRESETS.closest });
        const groups = groupByRing(index, P('x'), own);
        expect(groups[groups.length - 1]).toEqual({ ring: 6, groups: [{ key: 'inLaws', ids: ['broW'] }] });
    });
});

describe('ringOf and stepRing (§1, K2.3)', () => {
    it('ringOf reads only a set circle', () => {
        expect(ringOf({ ring: 3 })).toBe(3);
        expect(ringOf({ ring: 'all' })).toBe('all');
        expect(ringOf({ ...FAMILY_PRESETS.closest })).toBeNull();
        expect(ringOf({ ring: 7 })).toBeNull();
    });

    it('steps from a circle to the next; none past 1 and all', () => {
        const d = lisci();
        expect(stepRing(d, P('x'), 1, 1)).toBe(2);
        expect(stepRing(d, P('x'), 4, 1)).toBe('all');
        expect(stepRing(d, P('x'), 'all', -1)).toBe(4);
        expect(stepRing(d, P('x'), 1, -1)).toBeNull();
        expect(stepRing(d, P('x'), 'all', 1)).toBeNull();
    });

    it('steps from own axes to the nearest circle that keeps or holds their people', () => {
        const d = lisci();
        // Parents and grandparents only: − nothing inside but the circle 1 fallback, + circle 2 holds them all.
        const up2 = { ...FAMILY_PRESETS.ancestors, up: 2 };
        expect(stepRing(d, P('x'), up2, -1)).toBe(1);
        expect(stepRing(d, P('x'), up2, 1)).toBe(2);
        // The closest preset (with the brother's wife, in no circle): − circle 1 is inside, + no circle holds her → all.
        expect(stepRing(d, P('x'), FAMILY_PRESETS.closest, -1)).toBe(1);
        expect(stepRing(d, P('x'), FAMILY_PRESETS.closest, 1)).toBe('all');
        // The whole family with spouses' families: − circle 'all' itself; every blood relative without
        // the partner: no circle is inside (each has the partner) → 1, + 'all' holds them.
        expect(stepRing(d, P('x'), FAMILY_PRESETS.wholeFamily, -1)).toBe('all');
        expect(stepRing(d, P('x'), FAMILY_PRESETS.blood, -1)).toBe(1);
        expect(stepRing(d, P('x'), FAMILY_PRESETS.blood, 1)).toBe('all');
    });

    it('approximate axes for an older app are near the circle', () => {
        const index = buildLineages(lisci());
        const approx = (r: FamilyRing) => familySet(index, { personId: P('x'), ...ringApproxAxes(r) });
        for (const id of ringSet(index, P('x'), 1)) expect(approx(1).has(id), id).toBe(true);
        for (const id of ringSet(index, P('x'), 1)) expect(approx(2).has(id), id).toBe(true);
        // Every blood relative (the partner is not blood: an older app shows the blood relatives).
        for (const id of ringSet(index, P('x'), 'all')) expect(approx('all').has(id) || id === 'husb', id).toBe(true);
    });
});

describe('the selection "Family of a person" (§3)', () => {
    const refs: [SelectionRef, string][] = [
        [{ kind: 'family', personId: P('x') }, 'fam:x'],
        [{ kind: 'family', personId: P('x'), ring: 1 }, 'fam:x'],
        [{ kind: 'family', personId: P('x'), ring: 3 }, 'fam:x:3'],
        [{ kind: 'family', personId: P('x'), ring: 'all' }, 'fam:x:all'],
        [{ kind: 'family', personId: P('a b'), axes: { ...FAMILY_PRESETS.closest } }, 'fam:a%20b:x:1.both.1.siblings.-.spouses'],
        [{ kind: 'family', personId: P('x'), axes: { up: 'all', via: 'father', down: 0, width: 'cousins', cousins: 2, spouses: 'families' } }, 'fam:x:x:all.father.0.cousins.2.families'],
    ];

    it('encodes and decodes', () => {
        for (const [ref, text] of refs) {
            expect(encodeSelectionRef(ref)).toBe(text);
            const back = decodeSelectionRef(text)!;
            expect(sameSelectionRef(back, ref)).toBe(true);
            expect(encodeSelectionRef(sanitizeSelectionRef(JSON.parse(JSON.stringify(back)))!)).toBe(text);
        }
        expect(decodeSelectionRef('fam:x:1')).toEqual({ kind: 'family', personId: 'x' });
    });

    it('refuses what it is not', () => {
        for (const bad of ['fam:', 'fam:x:5', 'fam:x:0', 'fam:x:two', 'fam:x:x', 'fam:x:x:1.both.1', 'fam:x:x:1.up.1.siblings.-.spouses', 'fam:x:3:4']) {
            expect(decodeSelectionRef(bad), bad).toBeNull();
        }
        expect(sanitizeSelectionRef({ kind: 'family' })).toBeNull();
        expect(sanitizeSelectionRef({ kind: 'family', personId: 'x', ring: 9 })).toEqual({ kind: 'family', personId: 'x' });
        expect(sanitizeSelectionRef({ kind: 'family', personId: 'x', ring: 2, axes: { up: 1 } })).toEqual({ kind: 'family', personId: 'x', ring: 2 });
    });

    it('has the people of its circle or axes, is gone with the person, centres on the person', () => {
        const data = lisci();
        const index = buildLineages(data);
        const ref: SelectionRef = { kind: 'family', personId: P('x'), ring: 2 };
        expect(sorted(selectionPersonIds(data, index, ref)!)).toEqual(sorted(ringSet(index, P('x'), 2)));
        const own: SelectionRef = { kind: 'family', personId: P('x'), axes: { ...FAMILY_PRESETS.closest } };
        expect(sorted(selectionPersonIds(data, index, own)!)).toEqual(sorted(familySet(index, { personId: P('x'), ...FAMILY_PRESETS.closest })));
        expect(selectionGone(data, index, ref)).toBeNull();
        expect(selectionCenter(data, index, ref, P('dau'))).toBe('x');
        const gone = lisci();
        delete gone.persons[P('x')];
        expect(selectionGone(gone, buildLineages(gone), ref)).toBe('person');
        expect(selectionPersonIds(gone, buildLineages(gone), ref)).toBeNull();
    });

    it('is named with its circle; the phone form short; the axis bar without the circle', () => {
        const data = lisci();
        setLanguage('cs');
        const label = selectionLabel({ kind: 'family', personId: P('x'), ring: 2 }, data, new Map());
        expect(selectionLabelText(label)).toBe('Rodina: Marie Lísková · kruh 2');
        expect(selectionLabelText(label, { ring: false })).toBe('Rodina: Marie Lísková');
        expect(selectionLabelShort(label)).toBe('Rodina: M. Lísková · 2');
        expect(selectionLabelShort(selectionLabel({ kind: 'family', personId: P('x'), ring: 'all' }, data, new Map()))).toBe('Rodina: M. Lísková · vše');
        expect(selectionLabelText(selectionLabel({ kind: 'family', personId: P('x'), axes: { ...FAMILY_PRESETS.closest } }, data, new Map())))
            .toBe('Rodina: Marie Lísková · vlastní');
        setLanguage('en');
        expect(selectionLabelText(selectionLabel({ kind: 'family', personId: P('x') }, data, new Map()))).toBe('Family: Marie Lísková · circle 1');
        // Other kinds unchanged.
        expect(selectionLabelShort(selectionLabel({ kind: 'ancestors', personId: P('x') }, data, new Map()))).toBe('Ancestors: Marie Lísková');
    });

    it('saves as the condition "Family of a person" with the circle and its approximate axes (§7)', () => {
        const data = lisci();
        const index = buildLineages(data);
        expect(selectionAsRule({ kind: 'family', personId: P('x') })).toBeNull();
        const cond = selectionFamilyCond({ kind: 'family', personId: P('x'), ring: 3 }, data)!;
        expect(cond).toEqual({ t: 'cond', c: 'family', p: { personId: 'x', personName: 'Marie Lísková', ...ringApproxAxes(3), ring: 3 } });
        const root = { t: 'group' as const, op: 'all' as const, items: [cond] };
        expect(sorted(customPersonIds(index, { v: 1, root }))).toEqual(sorted(ringSet(index, P('x'), 3)));
        expect(customToRule(root)).toBeNull();
        const own = selectionFamilyCond({ kind: 'family', personId: P('x'), axes: { ...FAMILY_PRESETS.descendants } }, data)!;
        expect(own.p.ring).toBeUndefined();
        expect(selectionFamilyCond({ kind: 'rod', rodId: 'r' as never }, data)).toBeNull();
    });
});

describe('the list condition with a circle (spec 164 §7, 136 K1.8)', () => {
    it('is read back with its circle; an unknown circle is dropped and the axes stay', () => {
        const read = (ring: unknown) => {
            const custom = sanitizeCustomRule({ v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'family', p: { personId: 'x', personName: 'Marie', ...ringApproxAxes(2), ring } }] } });
            const item = custom!.root.items[0];
            return item.t === 'cond' && item.c === 'family' ? item.p : null;
        };
        expect(read(2)?.ring).toBe(2);
        expect(read('all')?.ring).toBe('all');
        const bad = read(9)!;
        expect(bad.ring).toBeUndefined();
        expect(bad.up).toBe(2);
    });

    it('says the circle in words in four languages', () => {
        const c = { t: 'cond' as const, c: 'family' as const, p: { personId: P('x'), personName: 'Marie Lísková', ...ringApproxAxes(2), ring: 2 as const } };
        const want: Record<string, string> = {
            en: 'Family: Marie Lísková · circle 2', cs: 'Rodina: Marie Lísková · kruh 2',
            de: 'Familie: Marie Lísková · Kreis 2', pl: 'Rodzina: Marie Lísková · krąg 2',
        };
        for (const [lang, text] of Object.entries(want)) {
            setLanguage(lang as 'en');
            expect(condLabel(c)).toBe(text);
        }
    });
});

describe('the circle texts (§1)', () => {
    it('are impersonal in four languages and never "osobě"', () => {
        const banned: Record<string, RegExp> = {
            cs: /\b(vy|vás|váš|vaše|ty|tvůj|tvoje)\b|osobě/i, en: /\b(you|your)\b/i, de: /\b(Sie|Ihr|Ihre|du|dein)\b/, pl: /\b(ty|twój|pan|pani)\b/i,
        };
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const R = strings.timeline.ring;
            const texts = [R.label, R.fewer, R.more, R.all, R.custom, ...R.say, R.nobody, R.short(2), R.short('all'), R.people(1), R.people(5),
                strings.selection.prefix.family, strings.lists.rules.say.familyRing('Marie', 3)];
            expect(R.say).toHaveLength(5);
            for (const t of texts) {
                expect(t, `${lang}: ${t}`).toBeTruthy();
                expect(banned[lang].test(t), `${lang}: ${t}`).toBe(false);
            }
        }
    });
});
