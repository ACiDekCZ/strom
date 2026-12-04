/**
 * The person's detail on the Timeline (spec 128 §2) and its Family section
 * (spec 164 §2): pure model, fixed clock.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeTimelineDetail, computeTimelineFamily, type TimelineHistoryItem, type TimelineLiving, type TimelineLocalItem } from '../timeline.js';
import { livingPersonIds } from '../privacy.js';
import { buildLineages } from '../lineage.js';
import { setLanguage, strings } from '../strings.js';
import { timelineRowTops, timelineRowAt } from '../timeline-chart.js';
import { StromData, PersonId, PartnershipId, Person, Partnership, Gender } from '../types.js';

function person(id: string, first: string, gender: Gender, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: 'Lísek', gender, isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], ...o,
    } as Person;
}
function link(parents: Person[], children: Person[]): void {
    for (const c of children) {
        c.parentIds = parents.map(p => p.id);
        for (const p of parents) p.childIds = [...p.childIds, c.id];
    }
}
function couple(id: string, a: Person, b: Person, startDate?: string): Partnership {
    a.partnerships = [...a.partnerships, id as PartnershipId];
    b.partnerships = [...b.partnerships, id as PartnershipId];
    return { id: id as PartnershipId, person1Id: a.id, person2Id: b.id, childIds: [], status: 'married', ...(startDate ? { startDate } : {}) } as unknown as Partnership;
}
function data(persons: Person[], partnerships: Partnership[] = []): StromData {
    return {
        persons: Object.fromEntries(persons.map(p => [p.id, p])) as StromData['persons'],
        partnerships: Object.fromEntries(partnerships.map(u => [u.id, u])) as StromData['partnerships'],
    };
}
const NOW = new Date(2026, 5, 15);

/** Four generations around Matěj (1843–1901): great-grandfather, grandfather, father, siblings, wife, a child, grandchildren. */
function family() {
    const gg = person('gg', 'Vojtěch', 'male', { birthDate: '1750', deathDate: '1846' });
    const g = person('g', 'Tomáš', 'male', { birthDate: '~1782', deathDate: '1850-03-01' });
    const f = person('f', 'Jan', 'male', { birthDate: '1815', deathDate: '1870-05-02' });
    const mo = person('mo', 'Marie', 'female', { birthDate: '1818', deathDate: '1880' });
    const m = person('m', 'Matěj', 'male', { birthDate: '1843-04-10', deathDate: '1901-08-20' });
    const older = person('o', 'Petr', 'male', { birthDate: '1840' });
    const sis = person('s', 'Anna', 'female', { birthDate: '1848-02-01', deathDate: '1865-03-01' });
    const w = person('w', 'Kateřina', 'female', { birthDate: '1846', deathDate: '1890-01-05' });
    const c = person('c', 'Josef', 'male', { birthDate: '1868', deathDate: '1950' });
    const gc1 = person('gc1', 'Božena', 'female', { birthDate: '1894', deathDate: '1970' });
    const gc2 = person('gc2', 'Jaroslav', 'male', { birthDate: '1900', deathDate: '1975' });
    const gc3 = person('gc3', 'Late', 'male', { birthDate: '1905', deathDate: '1980' });
    link([gg], [g]);
    link([g], [f]);
    link([f, mo], [older, m, sis]);
    link([m, w], [c]);
    link([c], [gc1, gc2, gc3]);
    const u = couple('u1', m, w, '1867-02-12');
    return data([gg, g, f, mo, m, older, sis, w, c, gc1, gc2, gc3], [u]);
}

describe('computeTimelineDetail', () => {
    it('heads with the years, the age and an estimated birth', () => {
        const d = family();
        const det = computeTimelineDetail(d, 'm', { now: NOW })!;
        expect(det.startYear).toBe(1843);
        expect(det.endYear).toBe(1901);
        expect(det.age).toEqual({ years: 58, approx: false });
        expect(det.birthEstimated).toBe(false);
        expect(computeTimelineDetail(d, 'g', { now: NOW })!.birthEstimated).toBe(true);
    });

    it('adds the family seen from the person within the life, with ages', () => {
        const det = computeTimelineDetail(family(), 'm', { now: NOW })!;
        const fam = det.chronology.filter(e => e.family).map(e => `${e.year} ${e.family!.event} ${e.family!.rel} ${e.family!.name.split(' ')[0]} ${e.age ?? ''} ${e.family!.age ?? ''}`.trim());
        // The older brother's birth is before the life.
        expect(fam).toEqual([
            '1848 birth sister Anna 4',
            '1865 death sister Anna 21 17',
            '1870 death father Jan 27 54',
            '1880 death mother Marie 37 62',
            '1890 death wife Kateřina 46 43',
        ]);
        const own = det.chronology.filter(e => e.point).map(e => `${e.year} ${e.point!.kind} ${e.age ?? ''}`.trim());
        expect(own).toEqual(['1843 birth 0', '1867 marriage 23', '1868 child 25', '1901 death 58']);
    });

    it('keeps the history during the life only, with the age at its year', () => {
        const ev = (id: string, year: number, year2?: number): TimelineHistoryItem =>
            ({ id, year, ...(year2 ? { year2 } : {}), kind: 'war', scope: 'region', text: id, persons: ['m'] } as TimelineHistoryItem);
        const local: TimelineLocalItem = { id: 'l', year: 1880, kind: 'disaster', scope: 'place', place: 'Hájek', text: 'Fire' } as TimelineLocalItem;
        const det = computeTimelineDetail(family(), 'm', {
            now: NOW, history: { events: [ev('before', 1800), ev('war', 1866), ev('span', 1830, 1848), ev('after', 1914)], local: [local] },
        })!;
        expect(det.history.map(h => [h.year, h.age ?? null, h.event?.id ?? h.local?.id])).toEqual([
            [1830, null, 'span'], [1866, 23, 'war'], [1880, 37, 'l'],
        ]);
        expect(computeTimelineDetail(family(), 'm', { now: NOW })!.history).toEqual([]);
    });

    it('a living person: the age today, no death; a dead one without a date: the last record', () => {
        const a = person('a', 'Eva', 'female', { birthDate: '1990-06-20' });
        const b = person('b', 'Old', 'male', { birthDate: '1800', events: [{ id: 'e', type: 'residence', date: '1830' }] as Person['events'] });
        const d = data([a, b]);
        const la = computeTimelineDetail(d, 'a', { now: NOW })!;
        expect(la.living).toBe(true);
        expect(la.age?.years).toBe(35);
        expect(la.endYear).toBe(2026);
        const lb = computeTimelineDetail(d, 'b', { now: NOW })!;
        expect(lb.living).toBe(false);
        expect(lb.lastRecord).toBe(1830);
    });
});

describe('computeTimelineFamily (spec 164 §2)', () => {
    const fam = (d: StromData, ring: 1 | 2 | 3 | 4 | 'all', opts: Parameters<typeof computeTimelineFamily>[4] = {}) =>
        computeTimelineFamily(d, buildLineages(d), 'm' as PersonId, { ring }, { now: NOW, ...opts });
    const groups = (f: ReturnType<typeof computeTimelineFamily>) =>
        f.rings.map(r => [r.ring, r.groups.map(g => [g.key, g.members.map(m => m.personId)])]);

    it('circle 1: parents, siblings, partners, children; the person not counted', () => {
        const f = fam(family(), 1);
        expect(groups(f)).toEqual([[1, [
            ['parents', ['f', 'mo']], ['siblings', ['o', 's']], ['partners', ['w']], ['children', ['c']],
        ]]]);
        expect(f.count).toBe(6);
    });

    it('circle 2 adds the grandparents and the grandchildren, circle 3 the great-grandfather', () => {
        expect(groups(fam(family(), 2)).map(r => r[0])).toEqual([1, 2]);
        const two = fam(family(), 2).rings[1].groups.map(g => [g.key, g.members.map(m => m.personId)]);
        expect(two).toEqual([['grandparents', ['g']], ['grandchildren', ['gc1', 'gc2', 'gc3']]]);
        const three = fam(family(), 3);
        expect(three.rings[2].groups.map(g => [g.key, g.members.map(m => m.personId)])).toEqual([['ggp', ['gg']]]);
        expect(three.count).toBe(11);
    });

    it('each relative with the word, the years and the shared time', () => {
        const f = fam(family(), 2);
        const by = new Map(f.rings.flatMap(r => r.groups.flatMap(g => g.members)).map(m => [m.personId, m]));
        expect(by.get('f' as PersonId)!.rel?.en).toBe('father');
        expect(by.get('s' as PersonId)!.rel?.cs).toBe('sestra');
        expect(by.get('g' as PersonId)!.rel?.de).toBe('Großvater');
        expect(by.get('f' as PersonId)!.shared).toEqual({ kind: 'died', age: 27, approx: false });
        expect(by.get('g' as PersonId)!).toMatchObject({ startYear: 1782, endYear: 1850, estimated: true });
        expect(by.get('gc1' as PersonId)!.shared?.kind).toBe('born');
        expect(by.get('gc3' as PersonId)!.shared).toEqual({ kind: 'never' });
    });

    it('a partner by the marriage: the wife, not "wife / partner"; without one the partner (N1 of 164 U2)', () => {
        const wOf = (d: StromData) => fam(d, 1).rings[0].groups.find(g => g.key === 'partners')!.members[0].rel;
        expect(wOf(family())).toEqual({ cs: 'manželka', en: 'wife', de: 'Ehefrau', pl: 'żona' });
        const d = family();
        (d.partnerships as Record<string, Partnership>)['u1'].status = 'partners';
        expect(wOf(d)).toEqual({ cs: 'partnerka', en: 'partner', de: 'Partnerin', pl: 'partnerka' });
    });

    it('computes only the rows shown; the group keeps its total', () => {
        let calls = 0;
        const f = fam(family(), 2, { shown: () => 1, relOf: (_x, _y, compute) => { calls++; return compute(); } });
        const gc = f.rings[1].groups.find(g => g.key === 'grandchildren')!;
        expect(gc.total).toBe(3);
        expect(gc.members.map(m => m.personId)).toEqual(['gc1']);
        expect(f.count).toBe(10);
        expect(calls).toBe(6);
    });

    it('a protected file\'s living relative: no years, no shared time; by the file\'s word, not the name (spec 166 K2.8)', () => {
        const d = family();
        const kid = person('k', 'K.', 'female', { lastName: 'L.', birthDate: '1990' });
        link([d.persons['c' as PersonId]], [kid]);
        d.persons[kid.id] = kid;
        const living = livingPersonIds(d, NOW.getFullYear());
        const kOf = (who?: TimelineLiving) => fam(d, 2, who ? { who } : {}).rings[1].groups.find(g => g.key === 'grandchildren')!.members.find(m => m.personId === 'k')!;
        const k = kOf({ living, protectedFile: true });
        expect(k).toMatchObject({ shielded: true, shared: null, living: true });
        expect(k.startYear).toBeUndefined();
        // The same initials in the own tree: a person like any other.
        const own = kOf();
        expect(own).toMatchObject({ shielded: false, living: true, startYear: 1990 });
        expect(own.shared).not.toBeNull();
        // A protected file with a full name ("Living person" under Hide names): protected all the same.
        kid.firstName = 'Žijící osoba';
        kid.lastName = '';
        expect(kOf({ living, protectedFile: true })).toMatchObject({ shielded: true, shared: null });
    });

    it('no guess from the shape of a name decides "protected living" anywhere on the Timeline (spec 166 K2.8)', () => {
        for (const file of ['timeline.ts', join('ui', 'timeline-detail-ui.ts')]) {
            const src = readFileSync(join(__dirname, '..', file), 'utf-8');
            expect(src, file).not.toContain('/^\\p{L}\\.?$/u');
            expect(src, file).not.toMatch(/isLivingPerson\(/);
        }
    });

    it('a relative without dates of their own but a child born long ago is not living (the bounds of the tree, spec 166 K2.8)', () => {
        const d = family();
        // No dates; a child born 1870 → born by 1858 at the latest.
        const h = person('h', 'Ondřej', 'male');
        const ch = person('hc', 'Vavřinec', 'male', { birthDate: '1870' });
        link([h], [ch]);
        d.persons[h.id] = h;
        d.persons[ch.id] = ch;
        expect(livingPersonIds(d, NOW.getFullYear()).has('h' as PersonId)).toBe(false);
        expect(computeTimelineDetail(d, 'h', { now: NOW })!.living).toBe(false);
    });

    it('nobody else in the tree: no rings', () => {
        const d = data([person('m', 'Matěj', 'male', { birthDate: '1843' })]);
        expect(fam(d, 'all')).toEqual({ count: 0, rings: [] });
    });
});

describe('the shared time said (spec 164 §2, K1.5)', () => {
    afterEach(() => setLanguage('en'));

    it('flowing sentences without the person\'s name, impersonal in four languages', () => {
        const want: Record<'en' | 'cs' | 'de' | 'pl', string[]> = {
            en: ['died when she was 31', '18 years together', 'at least 2 years together', 'died in the year he was born', 'born when he was ~4'],
            cs: ['zemřel, když jí bylo 31 let', 'spolu 18 let', 'spolu nejméně 2 roky', 'zemřela v roce jeho narození', 'narodil se, když mu byly ~4 roky'],
            de: ['starb, als sie 31 war', '18 Jahre gemeinsam', 'mindestens 2 Jahre gemeinsam', 'starb in seinem Geburtsjahr', 'geboren, als er ~4 war'],
            pl: ['zmarł, gdy miała 31 lat', 'razem 18 lat', 'razem co najmniej 2 lata', 'zmarła w roku jego urodzenia', 'urodził się, gdy miał ~4 lata'],
        };
        const banned: Record<string, RegExp> = {
            cs: /\b(vy|vás|váš|vaše|ty|tvůj|tvoje)\b|osobě/i, en: /\b(you|your)\b/i, de: /\b(Sie|Ihr|Ihre|du|dein)\b/, pl: /\b(ty|twój|pan|pani)\b/i,
        };
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const S = strings.timeline.shared;
            const D = strings.timeline.detail;
            expect([S.died('m', 'f', 31, false), S.together(18, false), S.atLeast(2), S.diedBirthYear('f', 'm'), S.born('m', 'm', 4, true)]).toEqual(want[lang]);
            const all = [S.never, S.bothLiving, S.born('u', 'u', 5, false), S.died('u', 'u', 1, false), S.bornBirthYear('f', 'f'),
                D.secFam, D.famShow, D.famSave, D.famNone, D.famMore(3), ...Object.values(D.famGroups),
                strings.scope.clearFamily('Marie Lísková'), strings.scope.clearFamilyTitle];
            for (const t of all) {
                expect(t, `${lang}: ${t}`).toBeTruthy();
                expect(banned[lang].test(t), `${lang}: ${t}`).toBe(false);
            }
        }
    });
});

describe('the shared time beside a line on the axis (spec 164 §4)', () => {
    afterEach(() => setLanguage('en'));

    it('short notes in four languages as the design says them, impersonal', () => {
        const want: Record<'en' | 'cs' | 'de' | 'pl', string[]> = {
            en: ['18 yrs together', '† when she was 31', '* when he was ~4', '† in her birth year', 'never met', 'at least 2 yrs together', 'birth year unknown'],
            cs: ['spolu 18 let', '† když jí bylo 31', '* když mu byly ~4', '† v roce jejího narození', 'nepotkali se', 'spolu nejméně 2 roky', 'rok narození neznámý'],
            de: ['18 J. gemeinsam', '† als sie 31 war', '* als er ~4 war', '† in ihrem Geburtsjahr', 'nie begegnet', 'mind. 2 J. gemeinsam', 'Geburtsjahr unbekannt'],
            pl: ['razem 18 lat', '† gdy miała 31', '* gdy miał ~4', '† w roku jej urodzenia', 'nie spotkali się', 'razem co najmniej 2 lata', 'rok urodzenia nieznany'],
        };
        const banned: Record<string, RegExp> = {
            cs: /\b(vy|vás|váš|vaše|ty|tvůj|tvoje)\b|osobě/i, en: /\b(you|your)\b/i, de: /\b(Sie|Ihr|Ihre|du|dein)\b/, pl: /\b(ty|twój|pan|pani)\b/i,
        };
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const S = strings.timeline.shared.short;
            expect([S.together(18, false), S.died('f', 31, false), S.born('m', 4, true), S.diedBirthYear('f'), S.never, S.atLeast(2), strings.timeline.noBirth]).toEqual(want[lang]);
            const all = [S.bothLiving, S.bornBirthYear('u'), S.died('u', 1, false), strings.timeline.shared.hover('otec', 'Marie Lísková', 'x')];
            for (const t of [...want[lang], ...all]) {
                expect(t, `${lang}: ${t}`).toBeTruthy();
                expect(banned[lang].test(t), `${lang}: ${t}`).toBe(false);
            }
        }
    });
});

describe('timelineRowTops / timelineRowAt', () => {
    it('stacks the rows, the open one taller, the pinned ones on top', () => {
        expect(timelineRowTops(4, 28)).toEqual([0, 28, 56, 84, 112]);
        expect(timelineRowTops(4, 28, { index: 1, height: 100 })).toEqual([0, 28, 128, 156, 184]);
        expect(timelineRowTops(3, 28, null, 1)).toEqual([28, 56, 84, 112]);
    });

    it('finds the row at a height by binary search', () => {
        const tops = timelineRowTops(5, 28, { index: 2, height: 200 });
        expect(timelineRowAt(tops, -5)).toBe(0);
        expect(timelineRowAt(tops, 0)).toBe(0);
        expect(timelineRowAt(tops, 55)).toBe(1);
        expect(timelineRowAt(tops, 56)).toBe(2);
        expect(timelineRowAt(tops, 255)).toBe(2);
        expect(timelineRowAt(tops, 256)).toBe(3);
        expect(timelineRowAt(tops, 9999)).toBe(5);
    });
});
