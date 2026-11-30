/**
 * The diary's "What happened" of a day (spec 142 story 5, K5.2–K5.7): the
 * headings count what is drawn and agree with the day's own counts, the
 * direction filter splits the day without losing or doubling anything,
 * the same question searched again is one row, a task waits once, and
 * "where" comes from the research's record (never an id). Fictional data.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readDiary, type DiaryDay, type DiaryEntry, type DiaryFact, type DiarySearch } from '../research-diary.js';
import { diaryEntriesOf, diaryFound, foundWhere, type DiaryFound, type DiaryLinePick } from '../research-diary-found.js';

const G1 = { id: 'G1', name: 'Ancestors of Ottilie Melichárková' };
const G2 = { id: 'G2', name: 'The Talvanens of Dolní Vranov' };

let n = 0;
function entry(started: string, extra: Partial<DiaryEntry> = {}): DiaryEntry {
    n++;
    return {
        id: `N${n}`, started, ended: started, state: 'closed', line: null, about: [], searches: [], searchCount: extra.searches?.length ?? 0,
        persons: [], facts: [], interrupted: false, ...extra,
    };
}

function fact(owner: string, name: string, kind: string, extra: Partial<DiaryFact> = {}): DiaryFact {
    return { owner, name, kind, ...extra };
}

function search(question: string, result: DiarySearch['result'], extra: Partial<DiarySearch> = {}): DiarySearch {
    return { question, ...(result ? { result } : {}), ...extra };
}

/** A day whose own counts are what its sessions hold. */
function dayOf(entries: DiaryEntry[], extra: Partial<DiaryDay> = {}): DiaryDay {
    const persons = new Set(entries.flatMap(e => e.persons.map(p => p.id))).size;
    const facts = entries.reduce((k, e) => k + e.facts.length, 0);
    return {
        day: '2026-11-30', sessions: entries.length, tasksDone: 0, tasksParked: 0, persons, facts, summary: [], about: [], entries, ...extra,
    };
}

/** What is drawn: the rows of each heading. */
function drawn(f: DiaryFound): { persons: number; facts: number } {
    return { persons: f.persons.length, facts: f.persons.reduce((k, p) => k + p.facts.length, 0) + f.known.reduce((k, o) => k + o.facts.length, 0) };
}

/** The sample day of the design: 7 sessions in two directions and one without, 3 new people, 8 details. */
function sampleDay(): DiaryDay {
    const zofie = { id: 'P0101', name: 'Žofie Zbořilová', years: '* 1838' };
    const kaarlo = { id: 'P0102', name: 'Kaarlo Talvanen', years: '1862–1931' };
    const ivan = { id: 'P0103', name: 'Иван Зборил' };
    return dayOf([
        entry('2026-11-30T08:00:00Z', {
            line: G1, task: { id: 'T1', what: 'Find the baptism of Ottilie', outcome: 'done' }, result: 'found',
            persons: [zofie, ivan],
            facts: [
                fact('P0101', zofie.name, 'BIRT', { date: '2. 2. 1838', place: 'Dolní Vranov', status: 'clue', source: 'Baptism of Žofie Zbořilová, 1838' }),
                fact('P0101', zofie.name, 'OCCU', { value: 'seamstress', source: 'Baptism of Žofie Zbořilová, 1838' }),
                fact('P0090', 'Ottilie Melichárková', 'BIRT', { date: '14. 3. 1861', source: 'Baptism of Ottilie Melichárková, 1861' }),
            ],
            searches: [search('Death of Tomas Melichárek', 'negative', { book: 'Dolní Vranov 9', pages: '1-22', years: '1873-1890', method: 'index' })],
            next: 'Check the baptism of Žofie in the 1832–1849 book.',
        }),
        entry('2026-11-30T09:00:00Z', {
            line: G1, task: { id: 'T2', what: 'Marriage of Ottilie\'s parents', outcome: 'waiting' },
            facts: [fact('F0007', 'Tomas Melichárek & Žofie Zbořilová', 'MARR', { date: '1859', source: 'Marriage Melichárek – Zbořilová, 1859' })],
            searches: [search('Death of Tomas Melichárek', 'negative', { book: 'Dolní Vranov 9', pages: '40-58', years: '1873-1890' })],
        }),
        entry('2026-11-30T10:00:00Z', {
            line: G1, task: { id: 'T3', what: 'Read the new images of Dolní Vranov 9', outcome: 'waiting' }, result: 'waiting-images',
        }),
        entry('2026-11-30T08:30:00Z', {
            line: G2, task: { id: 'T4', what: 'Baptism of Kaarlo', outcome: 'done' }, result: 'found',
            persons: [kaarlo],
            facts: [fact('P0102', kaarlo.name, 'CHR', { date: '7. 6. 1862', source: 'Baptism of Kaarlo Talvanen, 1862' })],
            searches: [search('Godparents at the baptism of Kaarlo', 'inconclusive', { book: 'Dolní Vranov 7', pages: '31' })],
            next: 'Go through the 1900 census for house 7.',
        }),
        entry('2026-11-30T11:00:00Z', {
            line: G2, task: { id: 'T5', what: 'Aarno in the censuses', outcome: 'done' },
            facts: [
                fact('P0091', 'Aarno Talvanen', 'OCCU', { value: 'weaver', date: '1890', source: 'Census 1890, house 7' }),
                fact('P0091', 'Aarno Talvanen', 'DEAT', { date: '3. 1. 1921', status: 'proven', source: 'Death of Aarno Talvanen, 1921' }),
            ],
        }),
        entry('2026-11-30T12:00:00Z', {
            task: { id: 'T6', what: 'Johan in the births', outcome: 'parked' },
            facts: [fact('P0092', 'Eetu Talvanen', 'BIRT', { date: '1855', source: 'Baptism of Eetu Talvanen, 1855' })],
        }),
        entry('2026-11-30T13:00:00Z', { interrupted: true, state: 'interrupted' }),
    ], { tasksDone: 3, tasksParked: 1 });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T14:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('diaryFound: the headings count what is drawn (K5.7)', () => {
    it('the sample day: 3 new people, 8 details, as the day says', () => {
        const day = sampleDay();
        const f = diaryFound(day, 'all');
        expect(f.counts.persons).toBe(day.persons);
        expect(f.counts.facts).toBe(day.facts);
        expect(drawn(f)).toEqual({ persons: 3, facts: 8 });
        expect(f.counts).toMatchObject({ sessions: 7, tasksDone: 3, tasksParked: 1 });
        // New people in the order named, each with its own details; one without any.
        expect(f.persons.map(p => [p.who.name, p.facts.length])).toEqual([['Žofie Zbořilová', 2], ['Иван Зборил', 0], ['Kaarlo Talvanen', 1]]);
        // Known people and the family in the order of their first detail.
        expect(f.known.map(o => [o.name, o.family, o.facts.length])).toEqual([
            ['Ottilie Melichárková', false, 1], ['Tomas Melichárek & Žofie Zbořilová', true, 1], ['Aarno Talvanen', false, 2], ['Eetu Talvanen', false, 1],
        ]);
    });

    it('"where" once for a person when all its details share it, else at each detail', () => {
        const f = diaryFound(sampleDay(), 'all');
        expect(f.persons[0].where).toBe('Baptism of Žofie Zbořilová, 1838');
        expect(f.persons[1].where).toBe('');
        const aarno = f.known.find(o => o.owner === 'P0091');
        expect(aarno?.where).toBe('');
        expect(aarno?.facts.map(x => x.where)).toEqual(['Census 1890, house 7', 'Death of Aarno Talvanen, 1921']);
    });

    it('a big day: 131 sessions, 42 new people, 100 details (58 of them new people\'s, 42 at 31 known ones), 27 in vain, 5 waiting', () => {
        const entries: DiaryEntry[] = [];
        const lines = [G1, G2, { id: 'G3', name: 'Line three' }, null];
        let pid = 0;
        let kid = 0;
        for (let i = 0; i < 131; i++) {
            const at = `2026-11-30T${String(6 + Math.floor(i / 10)).padStart(2, '0')}:${String((i % 10) * 5).padStart(2, '0')}:00Z`;
            const persons = i < 42 ? [{ id: `P${String(1000 + pid++).padStart(5, '0')}`, name: `Person ${i}` }] : [];
            const facts: DiaryFact[] = [];
            // 58 details of new people: 16 of them get two.
            if (i < 42) {
                facts.push(fact(persons[0].id, persons[0].name, 'BIRT'));
                if (i < 16) facts.push(fact(persons[0].id, persons[0].name, 'DEAT'));
            }
            // 42 details at 31 known people: 11 of them get two.
            if (i >= 42 && i < 84) {
                const k = kid++ % 31;
                facts.push(fact(`P${String(9000 + k)}`, `Known ${k}`, 'RESI'));
            }
            const searches = i < 27 ? [search(`Question ${i}`, 'negative', { book: 'Book' })] : [search(`Found ${i}`, 'found')];
            const waiting = i >= 100 && i < 105;
            entries.push(entry(at, {
                line: lines[i % 4], persons, facts, searches,
                task: { id: `T${i + 1}`, what: `Task ${i}`, outcome: waiting ? 'waiting' : 'done' },
            }));
        }
        const day = dayOf(entries);
        expect(day.persons).toBe(42);
        expect(day.facts).toBe(100);
        const f = diaryFound(day, 'all');
        expect(f.counts.persons).toBe(day.persons);
        expect(f.counts.facts).toBe(day.facts);
        expect(f.known).toHaveLength(31);
        expect(f.known.reduce((k, o) => k + o.facts.length, 0)).toBe(42);
        expect(f.persons.reduce((k, p) => k + p.facts.length, 0)).toBe(58);
        expect(f.vain).toHaveLength(27);
        expect(f.waiting).toHaveLength(5);
        expect(f.counts.sessions).toBe(131);
    });

    it('an owner neither among the new people nor in the tree (a merged person) is drawn and counted', () => {
        const day = dayOf([entry('2026-11-30T08:00:00Z', {
            persons: [{ id: 'P0200', name: 'Kvido Zbořil' }],
            facts: [fact('P0199', 'Kvido Zbořil', 'BIRT', { date: '1801' }), fact('P0200', 'Kvido Zbořil', 'DEAT')],
        })]);
        const f = diaryFound(day, 'all');
        expect(f.known.map(o => o.owner)).toEqual(['P0199']);
        expect(f.counts.facts).toBe(2);
        expect(f.counts.facts).toBe(day.facts);
    });
});

describe('diaryFound: one direction (K5.6)', () => {
    it('people and details of all directions and of none add up to all', () => {
        const day = sampleDay();
        const picks: DiaryLinePick[] = ['G1', 'G2', 'none'];
        const sum = picks.map(p => diaryFound(day, p)).reduce((a, f) => ({ persons: a.persons + f.counts.persons, facts: a.facts + f.counts.facts }), { persons: 0, facts: 0 });
        expect(sum).toEqual({ persons: diaryFound(day, 'all').counts.persons, facts: diaryFound(day, 'all').counts.facts });
        expect(diaryEntriesOf(day, 'none')).toHaveLength(2);
        expect(diaryEntriesOf(day, 'G1')).toHaveLength(3);
    });

    it('its counts come from its sessions: tasks by task id, the cost summed, partial when one lacks it', () => {
        const day = dayOf([
            entry('2026-11-30T08:00:00Z', { line: G1, task: { id: 'T1', what: 'a', outcome: 'continued' }, costUsd: 0.5, readersUsd: 0.1 }),
            entry('2026-11-30T09:00:00Z', { line: G1, task: { id: 'T1', what: 'a', outcome: 'done' }, costUsd: 0.25 }),
            entry('2026-11-30T10:00:00Z', { line: G1, task: { id: 'T2', what: 'b', outcome: 'parked' } }),
            entry('2026-11-30T11:00:00Z', { line: G2, task: { id: 'T3', what: 'c', outcome: 'done' }, costUsd: 1 }),
        ], { tasksDone: 2, tasksParked: 1, costUsd: 1.75, costPartial: true });
        const g1 = diaryFound(day, 'G1').counts;
        expect(g1).toMatchObject({ sessions: 3, tasksDone: 1, tasksParked: 1, costUsd: 0.75, costPartial: true, readersUsd: 0.1 });
        const g2 = diaryFound(day, 'G2').counts;
        expect(g2).toMatchObject({ sessions: 1, tasksDone: 1, tasksParked: 0, costUsd: 1, costPartial: false });
        expect(g2.readersUsd).toBeUndefined();
        // All: the day's own numbers.
        expect(diaryFound(day, 'all').counts).toMatchObject({ sessions: 4, tasksDone: 2, tasksParked: 1, costUsd: 1.75, costPartial: true });
        // A direction not on that day: nothing.
        expect(diaryFound(day, 'G9').counts).toMatchObject({ sessions: 0, persons: 0, facts: 0, costPartial: false });
    });

    it('is worked out once per day and choice', () => {
        const day = sampleDay();
        expect(diaryFound(day, 'G1')).toBe(diaryFound(day, 'G1'));
        expect(diaryFound(day, 'G1')).not.toBe(diaryFound(day, 'G2'));
    });
});

describe('diaryFound: searched in vain', () => {
    it('the same question in the same book is one row, its images and years merged', () => {
        const f = diaryFound(sampleDay(), 'all');
        expect(f.vain).toHaveLength(2);
        expect(f.vain[0]).toMatchObject({ times: 2, pages: ['1-22', '40-58'], years: ['1873-1890'], unclear: false });
        expect(f.vain[0].first.method).toBe('index');
        expect(f.vain[1]).toMatchObject({ times: 1, unclear: true });
    });

    it('another book is another row; spaces and case do not matter; unclear only when every time was', () => {
        const day = dayOf([entry('2026-11-30T08:00:00Z', {
            searches: [
                search('Death of  Jan', 'inconclusive', { book: 'A' }),
                search('death of jan ', 'negative', { book: 'A' }),
                search('Death of Jan', 'negative', { book: 'B' }),
                search('Death of Jan', 'found', { book: 'C' }),
                search('Death of Jan', 'partial', { book: 'D' }),
                search('Death of Jan', undefined, { book: 'E' }),
            ],
        })]);
        const f = diaryFound(day, 'all');
        expect(f.vain.map(v => [v.first.book, v.times, v.unclear])).toEqual([['A', 2, false], ['B', 1, false]]);
    });
});

describe('diaryFound: waiting and next', () => {
    it('two sessions of one task wait once; a task done later that day not at all; a session without a task on its own', () => {
        const day = dayOf([
            entry('2026-11-30T08:00:00Z', { line: G1, task: { id: 'T1', what: 'Read the images', outcome: 'waiting' } }),
            entry('2026-11-30T09:00:00Z', { line: G1, task: { id: 'T1', what: 'Read the images', outcome: 'waiting' }, result: 'waiting-images' }),
            entry('2026-11-30T10:00:00Z', { line: G1, task: { id: 'T2', what: 'Marriage', outcome: 'waiting' } }),
            entry('2026-11-30T15:00:00Z', { line: G1, task: { id: 'T2', what: 'Marriage', outcome: 'done' } }),
            entry('2026-11-30T11:00:00Z', { result: 'waiting-images', summary: 'Waits for the new book. More later.' }),
        ]);
        const f = diaryFound(day, 'all');
        expect(f.waiting.map(w => [w.taskId, w.what, w.images])).toEqual([['T1', 'Read the images', true], [undefined, 'Waits for the new book.', true]]);
    });

    it('each direction\'s last step said, unless its task was finished or dropped', () => {
        const day = dayOf([
            entry('2026-11-30T08:00:00Z', { line: G1, task: { id: 'T1', what: 'a', outcome: 'continued' }, next: 'First step' }),
            entry('2026-11-30T09:00:00Z', { line: G1, task: { id: 'T1', what: 'a', outcome: 'continued' }, next: 'Second step' }),
            entry('2026-11-30T10:00:00Z', { line: G2, task: { id: 'T2', what: 'b', outcome: 'dropped' }, next: 'Never' }),
            entry('2026-11-30T11:00:00Z', { next: 'Without a direction' }),
        ]);
        expect(diaryFound(day, 'all').next).toEqual([{ line: G1, next: 'Second step' }, { line: null, next: 'Without a direction' }]);
        expect(diaryFound(day, 'G2').next).toEqual([]);
    });
});

describe('foundWhere: where a detail was found', () => {
    it('the research\'s place of finding first, else the record\'s title, else nothing', () => {
        const base = fact('P0001', 'Jan', 'BIRT');
        expect(foundWhere({ ...base, source: 'Baptism of Jan', where: { book: 'Births 1840–1860', archive: 'Land archive', image: '24' } }))
            .toBe('Births 1840–1860 · Land archive · image 24');
        expect(foundWhere({ ...base, source: 'Baptism of Jan', where: {} })).toBe('Baptism of Jan');
        expect(foundWhere({ ...base, source: 'Baptism of Jan' })).toBe('Baptism of Jan');
        expect(foundWhere(base)).toBe('');
    });

    it('the bridge\'s fact.source is read, without record ids', () => {
        const d = readDiary({
            from: '2026-11-30', to: '2026-11-30',
            days: [{
                day: '2026-11-30', sessions: 1, tasksDone: 0, tasksParked: 0, persons: 0, facts: 1, summary: [], about: [],
                entries: [{
                    id: 'N1', started: '2026-11-30T08:00:00Z', line: null, about: [], searches: [], persons: [],
                    facts: [{ owner: 'P0001', name: 'Jan', fact: { id: 'E1', kind: 'BIRT', source: 'Baptism of Jan [S0042], 1850' } }],
                }],
            }],
        });
        const f = d?.days[0].entries[0].facts[0];
        expect(f?.source).toBe('Baptism of Jan, 1850');
        expect(foundWhere(f as DiaryFact)).toBe('Baptism of Jan, 1850');
    });
});
