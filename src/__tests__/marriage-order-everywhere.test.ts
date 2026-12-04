/**
 * One order of marriages (spec 152) and one order of children by birth
 * (inBirthOrder) in every place that lists them (spec 166 K2.2: A-N2–N6,
 * C12–C17): the card's marriage line, the lineage's families (book chapters,
 * line tree, family pages), the CSV, the gift's suggested partner and
 * preview, the card to read, the timeline's Family section, the search's
 * distinguishing line, the person page and the Relationships dialog; and the
 * order of a protected output read on the tree before protection (C16).
 *
 * Invented data: Bořivoj Kapradina and his two wives, the first marriage
 * Ludmila Pryskyřníková, the last Karolína Šťovíčková, in two variants — by
 * dates against the data order ("about 1840" before 1845, which a comparison
 * of the texts put after it), and set by hand against the dates.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { StromData, Person, PersonId, PartnershipId, Partnership, Gender, TreeId } from '../types.js';
import { cardMarriage } from '../card-fields.js';
import { buildLineages, groupByRing, rods, selection, sortByBirth } from '../lineage.js';
import { buildPersonsCsv } from '../csv-export.js';
import { giftSuggestedPartner } from '../gift-guide.js';
import { giftPreviewModel } from '../gift-preview-model.js';
import { partnerNames } from '../picker-distinguish.js';
import { buildFamilyBook } from '../book.js';
import { preparePersonPageData, buildPersonPageBody, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions } from '../person-page.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { applyLivingPrivacy, type PrivacyMode } from '../privacy.js';
import { marriageOrderFrom, unionsInOrder, partnersInMarriageOrder } from '../marriage-order.js';
import { familyHtml } from '../ui/person-read-ui.js';
import { relKinInOrder } from '../ui/relationships-panel.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { setLanguage } from '../strings.js';

const P = (id: string) => id as PersonId;
const U = (id: string) => id as PartnershipId;
const NOW = new Date('2026-10-31T12:00:00Z');

type Variant = 'dates' | 'manual';
const VARIANTS: Variant[] = ['dates', 'manual'];

function person(id: string, firstName: string, lastName: string, gender: Gender, o: Partial<Person> = {}): Person {
    return { id: P(id), firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...o };
}

function build(persons: Person[], unions: Partnership[]): StromData {
    for (const u of unions) for (const k of u.childIds) {
        persons.find(x => x.id === k)!.parentIds.push(u.person1Id, u.person2Id);
        for (const par of [u.person1Id, u.person2Id]) persons.find(x => x.id === par)!.childIds.push(k);
    }
    return {
        persons: Object.fromEntries(persons.map(x => [x.id, x])) as StromData['persons'],
        partnerships: Object.fromEntries(unions.map(x => [x.id, x])) as StromData['partnerships'],
        sources: {},
    };
}

/**
 * Bořivoj (h) and his wives Ludmila (w1, u1, born 1822) and Karolína (w2, u2,
 * born 1818: by birth she comes first). Either way u1 is the first marriage
 * and u2 the last:
 * - 'dates': his list u2, u1; u1 ⚭ about 1840 ("~1840"), u2 ⚭ 1845;
 * - 'manual': his list u1, u2 set by hand; u1 ⚭ 1850, u2 ⚭ 1845.
 * Children of u1 listed Adam (1846-05-01), Bedřich (about 1842), Cyril
 * (1846-02-10): by birth Bedřich, Cyril, Adam. Dalibor (1852) of u2.
 */
function kapradina(variant: Variant): StromData {
    const dates = variant === 'dates';
    return build([
        person('h', 'Bořivoj', 'Kapradina', 'male', {
            birthDate: '1815', deathDate: '1890', partnerships: dates ? [U('u2'), U('u1')] : [U('u1'), U('u2')],
            ...(dates ? {} : { marriageOrderManual: true as const }),
        }),
        person('w1', 'Ludmila', 'Pryskyřníková', 'female', { birthDate: '1822', deathDate: '1880', partnerships: [U('u1')] }),
        person('w2', 'Karolína', 'Šťovíčková', 'female', { birthDate: '1818', deathDate: '1885', partnerships: [U('u2')] }),
        person('a', 'Adam', 'Kapradina', 'male', { birthDate: '1846-05-01', deathDate: '1900' }),
        person('b', 'Bedřich', 'Kapradina', 'male', { birthDate: '~1842', deathDate: '1901' }),
        person('c', 'Cyril', 'Kapradina', 'male', { birthDate: '1846-02-10', deathDate: '1902' }),
        person('d', 'Dalibor', 'Kapradina', 'male', { birthDate: '1852', deathDate: '1910' }),
    ], [
        { id: U('u1'), person1Id: P('h'), person2Id: P('w1'), status: 'married', childIds: [P('a'), P('b'), P('c')], startDate: dates ? '~1840' : '1850' },
        { id: U('u2'), person1Id: P('h'), person2Id: P('w2'), status: 'married', childIds: [P('d')], startDate: '1845' },
    ]);
}

/**
 * Radomír Kapradina (deceased) and two living wives, his list u2, u1: u1 ⚭
 * 1955 Ludmila (divorced 1960, son Ota), u2 ⚭ 1965 Karolína (son Pavel). The
 * sons have no birth date, so under "Hide names" and "Minimum" (the couples'
 * dates taken) nothing in the protected tree tells the order.
 */
function livingWives(): StromData {
    return build([
        person('h', 'Radomír', 'Kapradina', 'male', { birthDate: '1930', deathDate: '2010', partnerships: [U('u2'), U('u1')] }),
        person('w1', 'Ludmila', 'Pryskyřníková', 'female', { birthDate: '1935', partnerships: [U('u1')] }),
        person('w2', 'Karolína', 'Šťovíčková', 'female', { birthDate: '1945', partnerships: [U('u2')] }),
        person('o', 'Ota', 'Kapradina', 'male', { deathDate: '2000' }),
        person('v', 'Pavel', 'Kapradina', 'male', { deathDate: '2001' }),
    ], [
        { id: U('u1'), person1Id: P('h'), person2Id: P('w1'), status: 'divorced', childIds: [P('o')], startDate: '1955', endDate: '1960' },
        { id: U('u2'), person1Id: P('h'), person2Id: P('w2'), status: 'married', childIds: [P('v')], startDate: '1965' },
    ]);
}

/** `first` comes before `second` in `text`, both in it. */
function before(text: string, first: string, second: string): void {
    const a = text.indexOf(first);
    const b = text.indexOf(second);
    expect(a, `${first} in the text`).toBeGreaterThanOrEqual(0);
    expect(b, `${second} in the text`).toBeGreaterThanOrEqual(0);
    expect(a, `${first} before ${second}`).toBeLessThan(b);
}

function pageOpts(personId: string, privacy: PrivacyMode = 'full'): PersonPageOptions {
    return {
        personId: P(personId), lang: 'en', mode: 'file', links: 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS },
        privacy, toggles: { history: true, childEvents: true }, research: false, now: NOW,
    };
}

function pageHtml(data: StromData, personId: string, privacy: PrivacyMode = 'full'): string {
    const opts = pageOpts(personId, privacy);
    return buildPersonPageBody(preparePersonPageData(data, opts), opts);
}

beforeEach(() => setLanguage('en'));
afterEach(() => setLanguage('cs'));

describe('the helpers of one order (marriage-order.ts)', () => {
    it('unionsInOrder and partnersInMarriageOrder: the order of the marriages, set by hand or by dates', () => {
        for (const v of VARIANTS) {
            const d = kapradina(v);
            expect(unionsInOrder(d, P('h')), v).toEqual(['u1', 'u2']);
            expect(partnersInMarriageOrder(d, P('h')), v).toEqual(['w1', 'w2']);
            // Only the ones asked for; one no union names after them.
            expect(partnersInMarriageOrder(d, P('h'), [P('a'), P('w2'), P('w1')]), v).toEqual(['w1', 'w2', 'a']);
        }
    });

    it('marriageOrderFrom: a protected tree without the dates keeps the order of the tree before it (C16)', () => {
        const d = livingWives();
        const prot = applyLivingPrivacy(d, 'minimal', 2026);
        expect(prot.partnerships[U('u1')].startDate).toBeUndefined();
        expect(marriageOrderFrom(prot, prot, P('h'))).toEqual(['u2', 'u1']);
        expect(marriageOrderFrom(d, prot, P('h'))).toEqual(['u1', 'u2']);
    });
});

describe('the card\'s marriage line (C12)', () => {
    it('the first marriage of the order, "about 1840" before 1845, an order set by hand before the dates', () => {
        for (const v of VARIANTS) {
            const m = cardMarriage(kapradina(v).persons[P('h')], kapradina(v));
            expect(m?.union.id, v).toBe('u1');
            expect(m?.count, v).toBe(2);
        }
    });

    it('a union marked "Primary relationship" still goes first', () => {
        const d = kapradina('dates');
        d.partnerships[U('u2')].isPrimary = true;
        expect(cardMarriage(d.persons[P('h')], d)?.union.id).toBe('u2');
    });
});

describe('the lineage, the book and the family pages (N2, C13)', () => {
    it('the lineage\'s families and a selection\'s families in the order of the marriages', () => {
        for (const v of VARIANTS) {
            const d = kapradina(v);
            const rod = rods(buildLineages(d)).find(r => r.memberIds.includes(P('h')))!;
            expect(rod.familyIds, v).toEqual(['u1', 'u2']);
            expect(selection(d, { kind: 'descendants', personId: P('h') }).familyIds, v).toEqual(['u1', 'u2']);
            expect(selection(d, { kind: 'persons', personIds: [P('h'), P('w2'), P('w1')] }).familyIds, v).toEqual(['u1', 'u2']);
        }
    });

    it('the book: the line tree and the chapters, the first marriage first', () => {
        for (const v of VARIANTS) {
            const html = buildFamilyBook(kapradina(v), { lang: 'en', privacy: 'full', detail: 'all' }, { now: NOW });
            const lineage = html.slice(html.indexOf('<section class="book-rod-lineage'));
            before(lineage, 'Ludmila', 'Karolína');
            before(html.slice(html.indexOf('<article')), 'Ludmila', 'Karolína');
        }
    });

    it('the family pages: the families of the line in the order of the marriages', () => {
        for (const v of VARIANTS) {
            const d = kapradina(v);
            const set = buildPageSet(d, { kind: 'rods', rods: rods(buildLineages(d)).map(r => r.id) }, { lang: 'en', now: NOW });
            expect([...set.familySlug.keys()].filter(id => id === 'u1' || id === 'u2'), v).toEqual(['u1', 'u2']);
        }
    });
});

describe('the CSV of Export (N3)', () => {
    const row = (csv: string, first: string): string => csv.split('\n').find(l => l.startsWith(first)) ?? '';

    it('the partners in the order of the marriages, as the Table', () => {
        for (const v of VARIANTS) before(row(buildPersonsCsv(kapradina(v)), 'Bořivoj'), 'Pryskyřníková', 'Šťovíčková');
    });

    it('a protected tree: the order read on the tree before protection (C16)', () => {
        const d = livingWives();
        const prot = applyLivingPrivacy(d, 'minimal', 2026);
        before(row(buildPersonsCsv(prot, d), 'Radomír'), 'Pryskyřníková', 'Šťovíčková');
    });
});

describe('the gift (N4, C15)', () => {
    it('the suggested partner is the last marriage', () => {
        for (const v of VARIANTS) expect(giftSuggestedPartner(kapradina(v), P('h')), v).toBe('w2');
    });

    it('the preview draws the partners in the order of the marriages, the children by birth', () => {
        for (const v of VARIANTS) {
            const d = kapradina(v);
            const m = giftPreviewModel({ data: d, ids: new Set(Object.keys(d.persons) as PersonId[]), recipients: [P('h')], branches: [], stubLabel: () => '' });
            const x = (id: string): number => m.cards.find(c => c.id === id)!.x;
            expect(x('w1'), v).toBeLessThan(x('w2'));
            expect(x('b'), v).toBeLessThan(x('c'));
            expect(x('c'), v).toBeLessThan(x('a'));
        }
    });
});

describe('the card to read and the timeline\'s Family section (N5, N6)', () => {
    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('the card to read: the wives in the order of the marriages, the children by birth', () => {
        for (const v of VARIANTS) {
            const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null };
            dm.data = kapradina(v);
            dm.currentTreeId = 'marriage-order-everywhere' as TreeId;
            const html = familyHtml(dm.data.persons[P('h')]);
            before(html, 'Ludmila', 'Karolína');
            before(html, 'Bedřich', 'Cyril');
            before(html, 'Cyril', 'Adam');
        }
    });

    it('the Family section: the partners in the order of the marriages, not by their birth', () => {
        for (const v of VARIANTS) {
            const d = kapradina(v);
            const groups = groupByRing(d, P('h'), Object.keys(d.persons) as PersonId[]).flatMap(r => r.groups);
            expect(groups.find(g => g.key === 'partners')?.ids, v).toEqual(['w1', 'w2']);
            expect(groups.find(g => g.key === 'children')?.ids, v).toEqual(['b', 'c', 'a', 'd']);
        }
    });
});

describe('the search\'s distinguishing line (C14)', () => {
    it('the partner of the last marriage first', () => {
        for (const v of VARIANTS) {
            const d = kapradina(v);
            expect(partnerNames(d.persons[P('h')], d, false, 'birth'), v).toEqual(['Karolína Šťovíčková', 'Ludmila Pryskyřníková']);
        }
    });
});

describe('children and siblings by birth (C17)', () => {
    it('the lineage: "about 1842" before 1846, the month where known', () => {
        const d = kapradina('dates');
        expect(sortByBirth(d, [P('a'), P('b'), P('c')])).toEqual(['b', 'c', 'a']);
    });

    it('the person page: children and siblings by the whole birth date', () => {
        const d = kapradina('dates');
        const fam = (html: string): string => html.slice(html.indexOf('pp-sec--family'));
        const own = fam(pageHtml(d, 'h'));
        before(own, 'Bedřich', 'Cyril');
        before(own, 'Cyril', 'Adam');
        // Bedřich's siblings: Cyril (February 1846) before Adam (May 1846).
        before(fam(pageHtml(d, 'b')), 'Cyril', 'Adam');
    });

    it('the Relationships dialog: children and siblings by birth, the data order on a tie', () => {
        const d = kapradina('dates');
        expect(relKinInOrder(d, P('h'), []).children).toEqual(['b', 'c', 'a', 'd']);
        expect(relKinInOrder(d, P('a'), [P('d'), P('c'), P('b')]).siblings).toEqual(['b', 'c', 'd']);
        d.persons[P('c')].birthDate = '1846-05-01';
        expect(relKinInOrder(d, P('h'), []).children).toEqual(['b', 'a', 'c', 'd']);
    });
});

describe('a protected output keeps the order of the tree before protection (C16)', () => {
    for (const privacy of ['anonymous', 'minimal'] as const) {
        it(`${privacy}: the person page and the book, the first marriage first`, () => {
            const d = livingWives();
            before(pageHtml(d, 'h', privacy).slice(pageHtml(d, 'h', privacy).indexOf('pp-sec--family')), 'Ota', 'Pavel');
            const book = buildFamilyBook(d, { lang: 'en', privacy, detail: 'all' }, { now: NOW });
            before(book, '>Ota', '>Pavel');
        });
    }

    it('the family pages: "1st marriage" as the poster\'s pill counts', () => {
        const d = livingWives();
        const set = buildPageSet(d, { kind: 'rods', rods: rods(buildLineages(d)).map(r => r.id) }, { lang: 'en', now: NOW, privacy: 'minimal' });
        const others = (buildPageSetHtml(set).match(/sp-other-pre[^]*?<\/div>/g) ?? []).map(x => x.replace(/<[^>]+>/g, ''));
        expect(others.some(x => x.includes('1st marriage') && x.includes('Pryskyřníková'))).toBe(true);
        expect(others.some(x => x.includes('2nd marriage') && x.includes('Šťovíčková'))).toBe(true);
        // Nothing of the living the page does not show: no wedding year of theirs.
        expect(others.join(' ')).not.toMatch(/1955|1965/);
    });
});
