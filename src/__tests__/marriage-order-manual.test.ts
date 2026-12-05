/**
 * The order of a person's marriages set by hand (spec 152): one rule for
 * every place (marriageOrder), the clash with the dates and its finding in
 * the tree check, the DataManager writes, GEDCOM and JSON, and a research
 * version that does not keep the order (keepMarriageOrder).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    marriageOrder, marriagesInOrder, marriagesLatestFirst, marriageOrderClash, marriageClashDetail, unionSummaries, unionOrderBadges,
} from '../marriage-order.js';
import { marriageClashText } from '../marriage-order-text.js';
import { partnershipsInOrder, coupleStories } from '../story-text.js';
import { validateTreeData, translateValidationType, qualityFinding, qualityFindingKey } from '../validation.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { DataManager, migrateData } from '../data.js';
import { validateJsonImport } from '../merge/validation.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { extractSubtree } from '../subtree.js';
import { keepMarriageOrder, MARRIAGE_ORDER_FEATURE } from '../research-link.js';
import { applyLivingPrivacy } from '../privacy.js';
import { runLayoutPipeline } from '../layout/pipeline/index.js';
import { DEFAULT_LAYOUT_CONFIG } from '../layout-config.js';
import { setLanguage, strings } from '../strings.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { StromData, Person, PersonId, PartnershipId, Partnership, TreeId } from '../types.js';

const P = (id: string) => id as PersonId;
const U = (id: string) => id as PartnershipId;

/**
 * Josef Ostružina (H) and three wives, data order u2, u3, u1: u1 ⚭ 1866
 * (Anna Kmínková), u3 ⚭ 1880 (Terezie Jeřabinová), u2 ⚭ 1908 (Marie
 * Pomněnková); a "?" stand-in family u0 of a child with one parent recorded.
 */
function family(): StromData {
    const persons: Record<string, Person> = {};
    const partnerships: Record<string, Partnership> = {};
    const person = (id: string, firstName: string, lastName: string, gender: 'male' | 'female', over: Partial<Person> = {}) => {
        persons[id] = { id: P(id), firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn: `R-${id}`, ...over };
    };
    const union = (id: string, a: string, b: string, startDate: string | undefined, kids: string[], over: Partial<Partnership> = {}) => {
        partnerships[id] = { id: U(id), person1Id: P(a), person2Id: P(b), childIds: kids.map(P), status: 'married', ...(startDate ? { startDate } : {}), ...over };
        persons[a].partnerships.push(U(id));
        persons[b].partnerships.push(U(id));
        for (const k of kids) {
            persons[k].parentIds.push(P(a), P(b));
            persons[a].childIds.push(P(k));
            persons[b].childIds.push(P(k));
        }
    };
    person('H', 'Josef', 'Ostružina', 'male', { birthDate: '1841', deathDate: '1920' });
    person('W1', 'Anna', 'Kmínková', 'female', { birthDate: '1845', deathDate: '1878' });
    person('W2', 'Marie', 'Pomněnková', 'female', { birthDate: '1870', deathDate: '1940' });
    person('W3', 'Terezie', 'Jeřabinová', 'female', { birthDate: '1855', deathDate: '1905' });
    person('c1', 'Jan', 'Ostružina', 'male', { birthDate: '1867', deathDate: '1930' });
    person('c3', 'Eva', 'Ostružinová', 'female', { birthDate: '1881', deathDate: '1950' });
    union('u2', 'H', 'W2', '1908', []);
    union('u3', 'H', 'W3', '1880', ['c3']);
    union('u1', 'H', 'W1', '1866', ['c1']);
    return { persons, partnerships } as unknown as StromData;
}

/** The family with H's order set by hand: 1908, 1866, 1880. */
function manual(): StromData {
    const d = family();
    d.persons[P('H')].partnerships = [U('u2'), U('u1'), U('u3')];
    d.persons[P('H')].marriageOrderManual = true;
    return d;
}

/** A child of H with no other parent recorded: the "?" stand-in family u0. */
function withStandIn(d: StromData): StromData {
    d.persons[P('Q')] = { id: P('Q'), firstName: '', lastName: '', gender: 'female', isPlaceholder: true, partnerships: [U('u0')], parentIds: [], childIds: [P('c0')] };
    d.persons[P('c0')] = { id: P('c0'), firstName: 'Petr', lastName: 'Ostružina', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [P('H'), P('Q')], childIds: [], birthDate: '1870' };
    d.partnerships[U('u0')] = { id: U('u0'), person1Id: P('H'), person2Id: P('Q'), childIds: [P('c0')], status: 'married' };
    const h = d.persons[P('H')];
    h.partnerships = [U('u0'), ...h.partnerships];
    h.childIds.push(P('c0'));
    return d;
}

afterEach(() => setLanguage('en'));

describe('marriageOrder (one rule, spec 152 §0)', () => {
    it('by dates: the wedding date, whatever the data order', () => {
        expect(marriageOrder(family(), P('H'))).toEqual(['u1', 'u3', 'u2']);
    });

    it('set by hand: the order of the person\'s list', () => {
        expect(marriageOrder(manual(), P('H'))).toEqual(['u2', 'u1', 'u3']);
        expect(marriagesInOrder(manual(), P('H'))).toEqual(['u2', 'u1', 'u3']);
    });

    it('a "?" stand-in family is never part of it: left out, or last', () => {
        const d = withStandIn(manual());
        expect(marriageOrder(d, P('H'))).toEqual(['u2', 'u1', 'u3']);
        expect(marriageOrder(d, P('H'), { standIns: 'last' })).toEqual(['u2', 'u1', 'u3', 'u0']);
        const byDates = withStandIn(family());
        expect(marriageOrder(byDates, P('H'), { standIns: 'last' })).toEqual(['u1', 'u3', 'u2', 'u0']);
    });

    it('the partner keeps an order of their own: the mark belongs to the person', () => {
        const d = manual();
        expect(marriageOrder(d, P('W2'))).toEqual(['u2']);
    });

    it('the last marriage first: by dates as before, set by hand simply reversed', () => {
        expect(marriagesLatestFirst(family(), P('H'))).toEqual(['u2', 'u3', 'u1']);
        expect(marriagesLatestFirst(manual(), P('H'))).toEqual(['u3', 'u1', 'u2']);
    });

    it('the hover card and the pills count in that order', () => {
        const d = manual();
        expect(unionSummaries(d, P('H')).unions.map(u => [u.partnershipId, u.number])).toEqual([['u2', 1], ['u1', 2], ['u3', 3]]);
        const result = runLayoutPipeline({
            data: d, focusPersonId: P('H'), config: DEFAULT_LAYOUT_CONFIG, ancestorDepth: 2, descendantDepth: 2,
            includeSpouseAncestors: true, includeParentSiblings: true, includeParentSiblingDescendants: true,
            displayPolicy: { mode: 'standard', autoExpand: true },
        });
        const badges = unionOrderBadges(d, result, d, P('H'));
        expect(badges.get(P('W2'))?.number).toBe(1);
        expect(badges.get(P('W1'))?.number).toBe(2);
        expect(badges.get(P('W3'))?.number).toBe(3);
        // The image export's privacy-filtered copy keeps the mark and the list (orderData).
        const filtered = applyLivingPrivacy(d, 'initials', 2026);
        expect(filtered.persons[P('H')].marriageOrderManual).toBe(true);
        expect(filtered.persons[P('H')].partnerships).toEqual(['u2', 'u1', 'u3']);
    });

    it('the partner chain reads left to right in that order', () => {
        const xs = (d: StromData) => {
            const r = runLayoutPipeline({
                data: d, focusPersonId: P('H'), config: DEFAULT_LAYOUT_CONFIG, ancestorDepth: 2, descendantDepth: 2,
                includeSpouseAncestors: true, includeParentSiblings: true, includeParentSiblingDescendants: true,
                displayPolicy: { mode: 'standard', autoExpand: true },
            });
            return ['W1', 'W2', 'W3'].sort((a, b) => r.positions.get(P(a))!.x - r.positions.get(P(b))!.x);
        };
        // By dates 1866, 1880, 1908; set by hand 1908, 1866, 1880.
        expect(xs(family())).toEqual(['W1', 'W3', 'W2']);
        expect(xs(manual())).toEqual(['W2', 'W1', 'W3']);
    });

    it('one rule "by dates" everywhere: a union without a wedding date but a divorce in 1870 comes before ⚭ 1875', () => {
        const d = family();
        // Only two unions: u1 without a wedding date, divorced 1870, u3 ⚭ 1875.
        d.persons[P('H')].partnerships = [U('u3'), U('u1')];
        delete d.partnerships[U('u2')];
        d.persons[P('W2')].partnerships = [];
        d.partnerships[U('u3')].startDate = '1875';
        delete d.partnerships[U('u1')].startDate;
        d.partnerships[U('u1')].endDate = '1870';
        d.partnerships[U('u1')].status = 'divorced';
        // No child of u1 (its birth would count as well).
        d.partnerships[U('u1')].childIds = [];
        delete d.persons[P('c1')];
        for (const id of ['H', 'W1']) d.persons[P(id)].childIds = d.persons[P(id)].childIds.filter(c => c !== 'c1');
        expect(marriageOrder(d, P('H'))).toEqual(['u1', 'u3']);
        const unions = d.persons[P('H')].partnerships.map(id => d.partnerships[id]);
        expect(partnershipsInOrder(d, unions, P('H')).map(u => u.id)).toEqual(['u1', 'u3']);
        // Without a person: the story key as before (no wedding year: last).
        expect(partnershipsInOrder(d, unions).map(u => u.id)).toEqual(['u3', 'u1']);
        // GEDCOM FAMS lines: the same order.
        const ged = exportToGedcom(d).content;
        const records = ged.split(/\r?\n0 /);
        const indi = records.find(r => r.includes('NAME Josef /Ostružina/'))!;
        const wives = indi.split(/\r?\n/).filter(l => l.startsWith('1 FAMS')).map(l => {
            const fam = records.find(r => r.startsWith(`${l.slice(7)} FAM`))!;
            const wife = /1 WIFE (@[^@]+@)/.exec(fam)![1];
            return /1 NAME ([^\r\n]+)/.exec(records.find(r => r.startsWith(`${wife} INDI`))!)![1];
        });
        expect(wives).toEqual(['Anna /Kmínková/', 'Terezie /Jeřabinová/']);
    });

    it('the couple stories of a person follow the order', () => {
        const d = manual();
        for (const id of ['u1', 'u2', 'u3']) d.partnerships[U(id)].story = { text: `Story ${id}` } as NonNullable<Partnership['story']>;
        expect(coupleStories(d, d.persons[P('H')]).map(u => u.id)).toEqual(['u2', 'u1', 'u3']);
        expect(coupleStories(family(), family().persons[P('H')]).map(u => u.id)).toEqual([]);
    });
});

describe('marriageOrderClash (spec 152 §4)', () => {
    it('by dates never clashes', () => {
        expect(marriageOrderClash(family(), P('H'))).toEqual({ clash: false, pairs: [] });
    });

    it('every pair placed against its dates, [placed first, placed after]', () => {
        // 1908, 1866, 1880: 1908 before 1866 and before 1880.
        expect(marriageOrderClash(manual(), P('H'))).toEqual({ clash: true, pairs: [['u2', 'u1'], ['u2', 'u3']] });
    });

    it('a union with no date at all never clashes (K2.1); the end or the first child count', () => {
        const d = manual();
        delete d.partnerships[U('u2')].startDate;
        expect(marriageOrderClash(d, P('H')).clash).toBe(false);
        // u1 without a wedding date: its first child (1867) counts; 1867 before 1880 is in order.
        delete d.partnerships[U('u1')].startDate;
        expect(marriageOrderClash(d, P('H')).pairs).toEqual([]);
        d.persons[P('H')].partnerships = [U('u3'), U('u1'), U('u2')];
        expect(marriageOrderClash(d, P('H')).pairs).toEqual([['u3', 'u1']]);
    });

    it('an order and dates of an editing session not saved yet', () => {
        const d = family();
        expect(marriageOrderClash(d, P('H'), [U('u1'), U('u2'), U('u3')]).pairs).toEqual([['u2', 'u3']]);
        expect(marriageOrderClash(d, P('H'), [U('u1'), U('u2'), U('u3')], { [U('u2')]: { startDate: '1870' } }).pairs).toEqual([]);
    });

    it('the detail names the first pair, the union placed later first, and counts the rest', () => {
        setLanguage('cs');
        const d = manual();
        const detail = marriageClashDetail(d, P('H'))!;
        expect(detail.later).toMatchObject({ partnershipId: 'u1', number: 2, partnerId: 'W1', whenKind: 'wedding', year: '1866' });
        expect(detail.earlier).toMatchObject({ partnershipId: 'u2', number: 1, partnerId: 'W2', whenKind: 'wedding', year: '1908' });
        expect(detail.more).toBe(1);
        expect(marriageClashText(d, P('H'))).toBe('2. Anna Kmínková (⚭ 1866) až po 1. Marie Pomněnková (⚭ 1908) … a další 1');
        // Children and the end as the date ("děti od 1867", "konec 1870").
        delete d.partnerships[U('u1')].startDate;
        expect(marriageClashText(d, P('H'))).toContain('2. Anna Kmínková (děti od 1867) až po 1. Marie Pomněnková (⚭ 1908)');
        d.partnerships[U('u1')].endDate = '1865';
        expect(marriageClashText(d, P('H'))).toContain('(konec 1865)');
        setLanguage('en');
        expect(marriageClashText(d, P('H'))).toBe('2nd Anna Kmínková (end 1865) after 1st Marie Pomněnková (⚭ 1908) … and 1 more');
        expect(marriageClashText(family(), P('H'))).toBe('');
    });
});

describe('the tree check (spec 152 §4, 091)', () => {
    it('one warning per person with the first pair and its detail, nothing to repair', () => {
        setLanguage('cs');
        const found = validateTreeData(manual()).issues.filter(i => i.type === 'marriageOrderClash');
        expect(found).toHaveLength(1);
        expect(found[0]).toMatchObject({
            severity: 'warning', personIds: ['H'], partnershipIds: ['u2', 'u1'], marriageOrder: ['u2', 'u1', 'u3'],
            message: 'Josef Ostružina: ruční pořadí sňatků neodpovídá datům',
            detail: '2. Anna Kmínková (⚭ 1866) až po 1. Marie Pomněnková (⚭ 1908) … a další 1',
        });
        expect(found[0].subject).toBeUndefined();
        expect(translateValidationType('marriageOrderClash')).toBe('Ruční pořadí sňatků neodpovídá datům');
        expect(DataManager.isFixableIssue(found[0])).toBe(false);
        expect(validateTreeData(family()).issues.some(i => i.type === 'marriageOrderClash')).toBe(false);
    });

    it('"Not an error" holds for that order: another order is another finding', () => {
        const key = (d: StromData) => qualityFindingKey(qualityFinding(validateTreeData(d).issues.find(i => i.type === 'marriageOrderClash')!));
        const a = manual();
        const b = manual();
        b.persons[P('H')].partnerships = [U('u2'), U('u3'), U('u1')];
        expect(key(a)).toBe(key(manual()));
        expect(key(a)).not.toBe(key(b));
    });

    it('the mark of a dismissed finding names the person, never the order key', async () => {
        const { healthErrorsMethods } = await import('../ui/tree-health-errors-ui.js');
        const what = (healthErrorsMethods as unknown as { qualityMarkWhat(m: object, d: StromData, y?: boolean): string }).qualityMarkWhat;
        const f = qualityFinding(validateTreeData(manual()).issues.find(i => i.type === 'marriageOrderClash')!);
        expect(f.subject).toBe('u2 u1 u3');
        expect(what.call(healthErrorsMethods, f, manual(), false)).toBe('Josef Ostružina');
    });
});

describe('DataManager (spec 152 §0, §6)', () => {
    const TREE = 'marriage-order-test-tree' as TreeId;

    beforeEach(() => {
        setLanguage('cs');
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = withStandIn(family());
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    });

    const h = () => DataManager.getData().persons[P('H')];

    it('sets an order by hand: a permutation of the marriages, the stand-in families after them, one undo step', () => {
        expect(DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1')])).toBe(false);
        expect(DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u1')])).toBe(false);
        expect(DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u0')])).toBe(false);
        expect(DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u3')])).toBe(true);
        expect(h().partnerships).toEqual(['u2', 'u1', 'u3', 'u0']);
        expect(h().marriageOrderManual).toBe(true);
        expect(UndoManager.peekUndoDescription()).toBe('Pořadí sňatků: Josef Ostružina (*1841)');
        // The same again changes nothing.
        expect(DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u3')])).toBe(false);
        DataManager.undo();
        expect(h().marriageOrderManual).toBeUndefined();
        expect(h().partnerships).toEqual(['u0', 'u2', 'u3', 'u1']);
    });

    it('back to by dates: the mark goes, the list stays', () => {
        DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u3')]);
        expect(DataManager.clearMarriageOrder(P('H'))).toBe(true);
        expect(h().marriageOrderManual).toBeUndefined();
        expect(h().partnerships).toEqual(['u2', 'u1', 'u3', 'u0']);
        expect(marriageOrder(DataManager.getData(), P('H'))).toEqual(['u1', 'u3', 'u2']);
        expect(DataManager.clearMarriageOrder(P('H'))).toBe(false);
    });

    it('a new union goes at the end of an order set by hand', () => {
        DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u3')]);
        const w4 = DataManager.createPerson({ firstName: 'Eva', lastName: 'Sasanková', gender: 'female' });
        const u4 = DataManager.createPartnership(P('H'), w4.id)!;
        DataManager.updatePartnership(u4.id, { startDate: '1850' });
        expect(marriageOrder(DataManager.getData(), P('H'))).toEqual(['u2', 'u1', 'u3', u4.id]);
    });

    it('a removed union: the rest keep the order; with one marriage left the mark goes', () => {
        DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u3')]);
        DataManager.removePartnership(P('H'), P('W1'));
        expect(marriageOrder(DataManager.getData(), P('H'))).toEqual(['u2', 'u3']);
        expect(h().marriageOrderManual).toBe(true);
        DataManager.deletePerson(P('W3'));
        expect(h().marriageOrderManual).toBeUndefined();
    });

    it('merging two persons: the kept one keeps its order and mark, the other\'s unions after them, never its mark', () => {
        DataManager.setMarriageOrder(P('H'), [U('u2'), U('u1'), U('u3')]);
        const dup = DataManager.createPerson({ firstName: 'Josef', lastName: 'Ostružina', gender: 'male' });
        const w4 = DataManager.createPerson({ firstName: 'Eva', lastName: 'Sasanková', gender: 'female' });
        const w5 = DataManager.createPerson({ firstName: 'Jana', lastName: 'Kmínková', gender: 'female' });
        const u4 = DataManager.createPartnership(dup.id, w4.id)!;
        const u5 = DataManager.createPartnership(dup.id, w5.id)!;
        expect(DataManager.setMarriageOrder(dup.id, [u5.id, u4.id])).toBe(true);
        expect(DataManager.mergePersons(P('H'), dup.id, {}, new Map())).toBe(true);
        expect(marriageOrder(DataManager.getData(), P('H'))).toEqual(['u2', 'u1', 'u3', u5.id, u4.id]);
        expect(h().marriageOrderManual).toBe(true);
        // The other way round: the kept person by dates stays by dates.
        DataManager.undo();
        DataManager.clearMarriageOrder(P('H'));
        expect(DataManager.mergePersons(P('H'), dup.id, {}, new Map())).toBe(true);
        expect(h().marriageOrderManual).toBeUndefined();
    });
});

describe('JSON (data v28)', () => {
    it('is out (v29 since spec 160 U3a)', () => {
        expect(STROM_DATA_VERSION).toBeGreaterThanOrEqual(28);
    });

    it('a load keeps the mark true and the order, drops any other value, rewrites nothing', () => {
        const loaded = migrateData(structuredClone(manual()));
        expect(loaded.persons[P('H')].marriageOrderManual).toBe(true);
        expect(loaded.persons[P('H')].partnerships).toEqual(['u2', 'u1', 'u3']);
        for (const bad of [false, 'true', 1, null, {}]) {
            const d = structuredClone(family()) as unknown as { persons: Record<string, Record<string, unknown>> };
            d.persons.H.marriageOrderManual = bad;
            const l = migrateData(d);
            expect('marriageOrderManual' in l.persons[P('H')]).toBe(false);
            expect(l.persons[P('H')].partnerships).toEqual(['u2', 'u3', 'u1']);
        }
    });

    it('a JSON import and a part of the tree carry the order and the mark', () => {
        const imported = validateJsonImport(JSON.stringify({ version: STROM_DATA_VERSION, ...manual() }));
        expect(imported.valid).toBe(true);
        expect(imported.data!.persons[P('H')]).toMatchObject({ partnerships: ['u2', 'u1', 'u3'], marriageOrderManual: true });
        const part = extractSubtree(manual(), new Set([P('H'), P('W1'), P('W2'), P('W3'), P('c1'), P('c3')]));
        expect(part.persons[P('H')]).toMatchObject({ partnerships: ['u2', 'u1', 'u3'], marriageOrderManual: true });
        const two = extractSubtree(manual(), new Set([P('H'), P('W2')]));
        expect(two.persons[P('H')].partnerships).toEqual(['u2']);
        expect('marriageOrderManual' in two.persons[P('H')]).toBe(false);
    });
});

describe('GEDCOM (spec 152 §5)', () => {
    const indiOf = (ged: string, name: string) => ged.split(/\r?\n0 /).find(r => r.includes(`NAME ${name}`))!;
    const famsOf = (record: string) => record.split(/\r?\n/).filter(l => l.startsWith('1 FAMS')).map(l => l.slice(7));
    const wifeOf = (ged: string, famXref: string) => {
        const fam = ged.split(/\r?\n0 /).find(r => r.startsWith(`${famXref} FAM`))!;
        const wife = /1 WIFE (@[^@]+@)/.exec(fam)![1];
        return /1 NAME ([^\r\n]+)/.exec(ged.split(/\r?\n0 /).find(r => r.startsWith(`${wife} INDI`))!)![1];
    };

    it('writes the FAMS lines in the valid order, the order set by hand marked', () => {
        const byDates = exportToGedcom(family()).content;
        const hd = indiOf(byDates, 'Josef /Ostružina/');
        expect(famsOf(hd).map(x => wifeOf(byDates, x))).toEqual(['Anna /Kmínková/', 'Terezie /Jeřabinová/', 'Marie /Pomněnková/']);
        expect(hd).not.toContain('_STROM_FAMS_ORDER');
        const ged = exportToGedcom(manual()).content;
        const hm = indiOf(ged, 'Josef /Ostružina/');
        expect(famsOf(hm).map(x => wifeOf(ged, x))).toEqual(['Marie /Pomněnková/', 'Anna /Kmínková/', 'Terezie /Jeřabinová/']);
        expect(hm.split(/\r?\n/)).toContain('1 _STROM_FAMS_ORDER MANUAL');
        // The partner (one union) has no mark.
        expect(indiOf(ged, 'Marie /Pomněnková/')).not.toContain('_STROM_FAMS_ORDER');
    });

    it('round trip: the order and the mark come back', () => {
        const back = convertToStrom(parseGedcom(exportToGedcom(manual()).content)).data;
        const h = Object.values(back.persons).find(p => p.firstName === 'Josef' && p.lastName === 'Ostružina')!;
        expect(h.marriageOrderManual).toBe(true);
        const wives = marriageOrder(back, h.id).map(uid => {
            const u = back.partnerships[uid];
            return back.persons[u.person1Id === h.id ? u.person2Id : u.person1Id].lastName;
        });
        expect(wives).toEqual(['Pomněnková', 'Kmínková', 'Jeřabinová']);
        const again = convertToStrom(parseGedcom(exportToGedcom(back).content)).data;
        const h2 = Object.values(again.persons).find(p => p.firstName === 'Josef' && p.lastName === 'Ostružina')!;
        expect(h2.marriageOrderManual).toBe(true);
        // A protected file keeps the order and the mark (spec 151 privacy filter).
        const prot = convertToStrom(parseGedcom(exportToGedcom(applyLivingPrivacy(manual(), 'initials', 2026)).content)).data;
        const h3 = Object.values(prot.persons).find(p => p.firstName === 'Josef' && p.lastName === 'Ostružina')!;
        expect(h3.marriageOrderManual).toBe(true);
    });

    const foreign = (sour: string, mark: boolean) => [
        '0 HEAD', `1 SOUR ${sour}`, '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8',
        '0 @I1@ INDI', '1 NAME Josef /Ostružina/', '1 SEX M', '1 FAMS @F2@', '1 FAMS @F1@', ...(mark ? ['1 _STROM_FAMS_ORDER MANUAL'] : []),
        '0 @I2@ INDI', '1 NAME Anna /Kmínková/', '1 SEX F', '1 FAMS @F1@',
        '0 @I3@ INDI', '1 NAME Terezie /Jeřabinová/', '1 SEX F', '1 FAMS @F2@',
        '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@',
        '0 @F2@ FAM', '1 HUSB @I1@', '1 WIFE @I3@',
        '0 TRLR', '',
    ].join('\n');

    it('a file of another program: the unions in the order of the FAMS lines (not of the FAM records), by dates', () => {
        for (const mark of [false, true]) {
            const d = convertToStrom(parseGedcom(foreign('OTHERPROG', mark))).data;
            const h = Object.values(d.persons).find(p => p.firstName === 'Josef')!;
            const wives = h.partnerships.map(uid => {
                const u = d.partnerships[uid];
                return d.persons[u.person1Id === h.id ? u.person2Id : u.person1Id].lastName;
            });
            expect(wives).toEqual(['Jeřabinová', 'Kmínková']);
            expect(marriageOrder(d, h.id)).toEqual(h.partnerships);
            // The mark only from Strom's own files.
            expect(h.marriageOrderManual).toBeUndefined();
        }
    });
});

describe('a research version (spec 152 K3.2, keepMarriageOrder)', () => {
    /** The research's version: fresh ids, the families in record order, no mark. */
    function researchVersion(): StromData {
        const d = family();
        const rename = <T,>(rec: Record<string, T>, fn: (id: string) => string) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [fn(k), v]));
        const pid = (id: string) => `n_${id}`;
        const uid = (id: string) => `nu_${id}`;
        const persons = rename(d.persons, pid) as Record<string, Person>;
        for (const p of Object.values(persons)) {
            p.id = P(pid(p.id));
            p.partnerships = p.partnerships.map(u => U(uid(u))).sort();
            p.parentIds = p.parentIds.map(x => P(pid(x)));
            p.childIds = p.childIds.map(x => P(pid(x)));
        }
        const partnerships = rename(d.partnerships, uid) as Record<string, Partnership>;
        for (const u of Object.values(partnerships)) {
            u.id = U(uid(u.id));
            u.person1Id = P(pid(u.person1Id));
            u.person2Id = P(pid(u.person2Id));
            u.childIds = u.childIds.map(x => P(pid(x)));
        }
        return { persons, partnerships } as unknown as StromData;
    }

    it('a research without the feature: each person keeps the previous order and mark, unions matched by the partner', () => {
        const next = researchVersion();
        expect(next.persons[P('n_H')].partnerships).toEqual(['nu_u1', 'nu_u2', 'nu_u3']);
        const kept = keepMarriageOrder(next, manual(), ['person.marriedSurname']);
        expect(kept.persons[P('n_H')].partnerships).toEqual(['nu_u2', 'nu_u1', 'nu_u3']);
        expect(kept.persons[P('n_H')].marriageOrderManual).toBe(true);
        expect(next.persons[P('n_H')].marriageOrderManual).toBeUndefined();
        // Unknown features (an older research) likewise.
        expect(keepMarriageOrder(next, manual(), null).persons[P('n_H')].partnerships).toEqual(['nu_u2', 'nu_u1', 'nu_u3']);
    });

    it('a union new from the research goes after the others; nothing to change gives `next` back', () => {
        const next = researchVersion();
        const prev = manual();
        prev.persons[P('H')].partnerships = [U('u2'), U('u1')];
        prev.partnerships[U('u3')] = undefined as unknown as Partnership;
        delete (prev.partnerships as Record<string, unknown>).u3;
        expect(keepMarriageOrder(next, prev, []).persons[P('n_H')].partnerships).toEqual(['nu_u2', 'nu_u1', 'nu_u3']);
        const same = researchVersion();
        const prevSame = family();
        prevSame.persons[P('H')].partnerships = [U('u1'), U('u2'), U('u3')];
        expect(keepMarriageOrder(same, prevSame, [])).toBe(same);
    });

    it('a research with the feature decides', () => {
        const next = researchVersion();
        expect(keepMarriageOrder(next, manual(), [MARRIAGE_ORDER_FEATURE])).toBe(next);
        expect(MARRIAGE_ORDER_FEATURE).toBe('person.marriageOrder');
        expect(strings.marriageOrder.title).toBeTruthy();
    });
});
