/**
 * The person's detail on the Timeline (spec 128 §2): pure model, fixed clock.
 */

import { describe, it, expect } from 'vitest';
import { computeTimelineDetail, personFamilyIds, type TimelineHistoryItem, type TimelineLocalItem } from '../timeline.js';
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

    it('lists the kin two and three generations away whose life met the person\'s', () => {
        const det = computeTimelineDetail(family(), 'm', { now: NOW })!;
        expect(det.contemporaries.map(w => [w.rel, w.personId, w.diedAtAge ?? null, w.knewYears ?? null])).toEqual([
            ['greatGrandparent', 'gg', 3, null],
            ['grandparent', 'g', 6, null],
            ['grandchild', 'gc1', null, 7],
            ['grandchild', 'gc2', null, 1],
        ]);
        expect(det.contemporaries.find(w => w.personId === 'g')!.estimated).toBe(true);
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

describe('personFamilyIds', () => {
    it('the person, parents, siblings, partners and children', () => {
        expect(personFamilyIds(family(), 'm').sort()).toEqual(['c', 'f', 'm', 'mo', 'o', 's', 'w'].sort());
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
