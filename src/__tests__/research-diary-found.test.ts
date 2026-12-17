/**
 * The diary's "What happened" of a day (spec 142 story 5, K5.2–K5.7): the
 * headings count what is drawn and agree with the day's own counts, the
 * direction filter splits the day without losing or doubling anything,
 * the same question searched again is one row, a task waits once, and
 * "where" comes from the research's record (never an id). Story 6 (§15):
 * the same over a period and narrowed by the filters and the search, every
 * combination counting what it draws, "By person" holding each item once,
 * the chips' numbers adding up. Fictional data.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readDiary, type DiaryDay, type DiaryEntry, type DiaryFact, type DiarySearch } from '../research-diary.js';
import {
    DIARY_KINDS, diaryByPerson, diaryChangeOf, diaryFactDate, diaryChangesIn, diaryChangesOf, diaryEntriesOf, diaryFilterCounts, diaryFiltersOn, diaryFound,
    diaryFoundOf, diaryHit, diarySessionsOf, foundWhere, type DiaryChangeIn, type DiaryFilters, type DiaryFound, type DiaryFoundOf, type DiaryKind,
    type DiaryLinePick, type DiaryPlace,
} from '../research-diary-found.js';
import { setLanguage } from '../strings.js';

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
            about: [{ id: 'P0090', name: 'Ottilie Melichárková', years: '1861–1932' }],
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
            about: [{ id: 'P0093', name: 'Tomas Melichárek' }, { id: 'P0101', name: 'Žofie Zbořilová' }],
            facts: [fact('F0007', 'Tomas Melichárek & Žofie Zbořilová', 'MARR', { date: '1859', source: 'Marriage Melichárek – Zbořilová, 1859' })],
            searches: [search('Death of Tomas Melichárek', 'negative', { book: 'Dolní Vranov 9', pages: '40-58', years: '1873-1890' })],
        }),
        entry('2026-11-30T10:00:00Z', {
            line: G1, task: { id: 'T3', what: 'Read the new images of Dolní Vranov 9', outcome: 'waiting' }, result: 'waiting-images',
        }),
        entry('2026-11-30T08:30:00Z', {
            line: G2, task: { id: 'T4', what: 'Baptism of Kaarlo', outcome: 'done' }, result: 'found',
            about: [kaarlo],
            persons: [kaarlo],
            facts: [fact('P0102', kaarlo.name, 'CHR', { date: '7. 6. 1862', source: 'Baptism of Kaarlo Talvanen, 1862' })],
            searches: [search('Godparents at the baptism of Kaarlo', 'inconclusive', { book: 'Dolní Vranov 7', pages: '31' })],
            next: 'Go through the 1900 census for house 7.',
        }),
        entry('2026-11-30T11:00:00Z', {
            line: G2, task: { id: 'T5', what: 'Aarno in the censuses', outcome: 'done' },
            about: [{ id: 'P0091', name: 'Aarno Talvanen' }],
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

/** The big day of the design: 131 sessions, 42 new people, 100 details, 27 in vain, 5 waiting; each session about its person. */
function bigDay(): DiaryDay {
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
            facts.push(fact(persons[0].id, persons[0].name, 'BIRT', i % 5 === 0 ? { place: 'Dolní Vranov', date: '1838' } : {}));
            if (i < 16) facts.push(fact(persons[0].id, persons[0].name, 'DEAT'));
        }
        // 42 details at 31 known people: 11 of them get two.
        if (i >= 42 && i < 84) {
            const k = kid++ % 31;
            facts.push(fact(`P${String(9000 + k)}`, `Known ${k}`, 'RESI'));
        }
        const searches = i < 27 ? [search(`Question ${i}`, 'negative', { book: 'Book', ...(i % 2 ? { archive: 'Land archive' } : {}) })] : [search(`Found ${i}`, 'found')];
        const waiting = i >= 100 && i < 105;
        entries.push(entry(at, {
            line: lines[i % 4], persons, facts, searches,
            about: persons.length > 0 ? persons : facts.length > 0 ? [{ id: facts[0].owner, name: facts[0].name }] : i % 3 === 0 ? [] : [{ id: 'P0101', name: 'Žofie Zbořilová' }],
            task: { id: `T${i + 1}`, what: `Task ${i}`, outcome: waiting ? 'waiting' : 'done' },
        }));
    }
    return dayOf(entries);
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
        const day = bigDay();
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

// ==================== story 6: periods, filters, search, by person ====================

/** The research's changes of the sample day (fictional): sources and stories by direction and person. */
const CHANGES: DiaryChangeIn[] = [
    { text: 'New source: Baptism register Dolní Vranov 7', at: '2026-11-30T08:40:00Z', kind: 'sources', personRefs: ['P0102'], line: 'G2' },
    { text: 'New source: Census 1890, house 7', at: '2026-11-30T11:10:00Z', kind: 'sources', personRefs: [], line: 'G2' },
    { text: 'The Talvanen mill', at: '2026-11-30T11:20:00Z', kind: 'stories', personRefs: ['P0091'], line: 'G2' },
    { text: 'The Melichárek farm in Dolní Vranov', at: '2026-11-30T09:10:00Z', kind: 'stories', personRefs: [], line: 'G1' },
    { text: 'Žofie Zbořilová: birth', at: '2026-11-30T08:10:00Z', kind: 'persons', personRefs: ['P0101'], line: 'G1' },
    { text: 'Settings of the research', at: '2026-11-30T12:30:00Z', kind: 'other', personRefs: [], line: null },
];

const ALL: DiaryFilters = { line: 'all', kinds: [] };

/** The rows of one kind in "What happened". */
function kindRows(x: DiaryFoundOf, k: DiaryKind): number {
    switch (k) {
        case 'persons': return x.persons.length + x.known.length;
        case 'houses': return x.houses.length;
        case 'sources': return x.sources.length;
        case 'stories': return x.stories.length;
        case 'vain': return x.vain.length;
        default: return x.waiting.length;
    }
}
const allRows = (x: DiaryFoundOf): number => DIARY_KINDS.reduce((n, k) => n + kindRows(x, k), 0);
const factsOf = (x: DiaryFoundOf): DiaryFact[] => [...x.persons.flatMap(p => p.facts), ...x.known.flatMap(o => o.facts)].map(f => f.fact);

/** Every combination: the headings count what is drawn, the chips add up, "By person" holds each detail once. */
function checkCombination(days: DiaryDay[], f: DiaryFilters, changes: DiaryChangeIn[], q: string): void {
    const hit = diaryHit(q);
    const label = JSON.stringify({ f, q });
    const x = diaryFoundOf(days, f, changes, hit);
    // K5.7: the headings are the rows.
    expect(x.counts.persons, label).toBe(x.persons.length);
    expect(x.counts.facts, label).toBe(drawn(x).facts);
    // What is drawn is what the filters ask for.
    const facts = factsOf(x);
    if (f.kinds.length > 0) {
        for (const k of DIARY_KINDS) if (!f.kinds.includes(k)) expect(kindRows(x, k), label).toBe(0);
    }
    if (f.person) {
        for (const fa of facts) expect(fa.owner === f.person || fa.owner.startsWith('F'), label).toBe(true);
        for (const p of x.persons) expect(p.who.id, label).toBe(f.person);
        for (const ch of [...x.sources, ...x.stories]) expect(ch.personRefs, label).toContain(f.person);
    }
    if (f.place?.kind === 'place') for (const fa of facts) expect(fa.place?.toLowerCase(), label).toContain(f.place.name.toLowerCase());
    if (f.place?.kind === 'book') for (const v of x.vain) expect(v.first.book, label).toBe(f.place.name);
    if (f.place?.kind === 'archive') for (const v of x.vain) expect(v.first.archive, label).toBe(f.place.name);
    if (f.place) expect(x.waiting.length + x.next.length, label).toBe(0);
    // The kind chips: each kind's number is that kind's rows; together they are all rows (no kind: everything).
    const fc = diaryFilterCounts(days, f, changes, 'found', hit);
    for (const k of DIARY_KINDS) expect(fc.kinds[k], `${label} ${k}`).toBe(kindRows(diaryFoundOf(days, { ...f, kinds: [k] }, changes, hit), k));
    const chosen = f.kinds.length > 0 ? f.kinds : DIARY_KINDS;
    expect(chosen.reduce((n, k) => n + fc.kinds[k], 0), label).toBe(allRows(x));
    // The direction chips: each is the new people of its direction; with All they add up.
    for (const l of fc.lines) expect(l.n, `${label} ${l.key}`).toBe(diaryFoundOf(days, { ...f, line: l.key }, changes, hit).persons.length);
    if (f.line === 'all') expect(fc.lines.reduce((n, l) => n + l.n, 0), label).toBe(x.persons.length);
    // The sessions counted are the sessions kept (All without filters: the days' own number).
    const sessions = diarySessionsOf(days, f, hit).reduce((n, d) => n + d.entries.length, 0);
    const plain = f.line === 'all' && !f.kinds.length && !f.place && !f.person && !q.trim();
    expect(x.counts.sessions, label).toBe(plain ? days.reduce((n, d) => n + d.sessions, 0) : sessions);
    // "By person": each detail drawn exactly once.
    const bp = diaryByPerson(days, f, changes, hit);
    const placed = bp.persons.flatMap(r => r.facts.map(ff => ff.fact));
    expect(placed.length, label).toBe(facts.length);
    expect(new Set(placed).size, label).toBe(facts.length);
    expect(bp.persons.filter(r => r.isNew).length, label).toBe(x.persons.length);
    // Nothing found: everything 0.
    if (allRows(x) === 0 && x.next.length === 0) {
        expect(bp.persons.length + bp.none.vain.length + bp.none.waiting.length + bp.none.sources.length + bp.none.stories.length, label).toBe(0);
    }
}

/**
 * One test for each direction and kind, the person, place and search combinations inside: all 3 200 combinations of
 * a day in one test spent its 5 s timeout under load (B083); the combinations and their checks stay the same.
 */
function eachLineAndKind(name: string, lines: string[], kinds: DiaryKind[][], run: (line: string, k: DiaryKind[]) => void): void {
    for (const line of lines) {
        for (const k of kinds) it(`${name}: ${line} × [${k.join(', ')}]`, () => run(line, k));
    }
}

describe('diaryFoundOf: every combination counts what it draws (K5.7)', () => {
    const kinds: DiaryKind[][] = [[], ['persons'], ['sources'], ['stories'], ['vain'], ['waiting'], ['persons', 'vain'], ['waiting', 'stories']];
    const places: (DiaryPlace | undefined)[] = [
        undefined, { kind: 'book', name: 'Dolní Vranov 9' }, { kind: 'place', name: 'vranov' }, { kind: 'archive', name: 'Land archive' },
    ];

    eachLineAndKind('the sample day: direction × kind × person × archive or place × search', ['all', 'G1', 'G2', 'none', 'G9'], kinds, (line, k) => {
        const days = [sampleDay()];
        for (const person of [undefined, 'P0101', 'P0091', 'P0093']) {
            for (const place of places) {
                for (const q of ['', 'zbořil', 'dolni vranov 1838', 'census', 'xyzzy']) {
                    checkCombination(days, { line, kinds: k, ...(place ? { place } : {}), ...(person ? { person } : {}) }, CHANGES, q);
                }
            }
        }
    });

    eachLineAndKind('the big day: direction × kind × person × archive or place × search', ['all', 'G1', 'none'], [[], ['persons'], ['vain'], ['waiting']], (line, k) => {
        const days = [bigDay()];
        for (const person of [undefined, 'P01000', 'P0101']) {
            for (const place of [undefined, { kind: 'book', name: 'Book' }, { kind: 'archive', name: 'Land archive' }, { kind: 'place', name: 'Dolní Vranov' }] as (DiaryPlace | undefined)[]) {
                for (const q of ['', 'person 1', 'question']) {
                    checkCombination(days, { line, kinds: k, ...(place ? { place } : {}), ...(person ? { person } : {}) }, [], q);
                }
            }
        }
    });

    it('without filters it is the day of story 5, with the sources and stories of the changes', () => {
        const day = sampleDay();
        const x = diaryFoundOf([day], ALL, CHANGES);
        const one = diaryFound(day, 'all');
        expect(x.persons.map(p => p.who.id)).toEqual(one.persons.map(p => p.who.id));
        expect(x.counts).toEqual(one.counts);
        expect(x.sources.map(c => c.text)).toEqual(['New source: Baptism register Dolní Vranov 7', 'New source: Census 1890, house 7']);
        expect(x.stories.map(c => c.text)).toEqual(['The Talvanen mill', 'The Melichárek farm in Dolní Vranov']);
    });

    it('the lines\' people and details add up to all; the kinds add up to all without a kind', () => {
        for (const day of [sampleDay(), bigDay()]) {
            const all = diaryFoundOf([day], ALL, CHANGES);
            const parts = ['G1', 'G2', 'G3', 'none'].map(line => diaryFoundOf([day], { line, kinds: [] }, CHANGES));
            expect(parts.reduce((n, p) => n + p.counts.persons, 0)).toBe(all.counts.persons);
            expect(parts.reduce((n, p) => n + p.counts.facts, 0)).toBe(all.counts.facts);
            expect(DIARY_KINDS.reduce((n, k) => n + kindRows(diaryFoundOf([day], { line: 'all', kinds: [k] }, CHANGES), k), 0)).toBe(allRows(all));
        }
    });

    it('a filter without a result: everything 0', () => {
        const days = [sampleDay()];
        const f: DiaryFilters = { line: 'G1', kinds: ['stories'], person: 'P0102' };
        const x = diaryFoundOf(days, f, CHANGES);
        expect(allRows(x) + x.next.length + x.counts.persons + x.counts.facts + x.counts.sessions + x.counts.tasksDone).toBe(0);
        const bp = diaryByPerson(days, f, CHANGES);
        expect(bp.persons).toEqual([]);
        expect(bp.none).toEqual({ sources: [], stories: [], vain: [], waiting: [] });
        expect(diarySessionsOf(days, f)).toEqual([]);
        expect(Object.values(diaryFilterCounts(days, f, CHANGES, 'found').kinds)).toEqual([0, 0, 0, 0, 0, 0]);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('xyzzy')).counts).toMatchObject({ sessions: 0, persons: 0, facts: 0 });
    });
});

describe('diaryFoundOf: the filters', () => {
    it('a person: its details, the family by its name, what its sessions searched and wait for', () => {
        const x = diaryFoundOf([sampleDay()], { line: 'all', kinds: [], person: 'P0101' }, CHANGES);
        expect(x.persons.map(p => [p.who.name, p.facts.length])).toEqual([['Žofie Zbořilová', 2]]);
        expect(x.known.map(o => o.owner)).toEqual(['F0007']);
        expect(x.vain.map(v => [v.first.question, v.times, v.pages])).toEqual([['Death of Tomas Melichárek', 1, ['40-58']]]);
        expect(x.waiting.map(w => w.taskId)).toEqual(['T2']);
        expect(x.sources).toEqual([]);
        expect(x.counts.sessions).toBe(2);
    });

    it('an archive, a book, a place (in any case and without diacritics), and the changes naming it', () => {
        const days = [sampleDay()];
        const place = diaryFoundOf(days, { line: 'all', kinds: [], place: { kind: 'place', name: 'dolni VRANOV' } }, CHANGES);
        expect(factsOf(place).map(f => f.kind)).toEqual(['BIRT']);
        expect(place.vain).toEqual([]);
        expect(place.sources.map(c => c.text)).toEqual(['New source: Baptism register Dolní Vranov 7']);
        expect(place.stories.map(c => c.text)).toEqual(['The Melichárek farm in Dolní Vranov']);
        const book = diaryFoundOf(days, { line: 'all', kinds: [], place: { kind: 'book', name: 'Dolní Vranov 7' } }, CHANGES);
        expect(book.vain.map(v => v.first.question)).toEqual(['Godparents at the baptism of Kaarlo']);
        expect(factsOf(book)).toEqual([]);
        expect(book.counts.sessions).toBe(1);
    });

    it('kinds: several at once are their union; Waiting brings Next along', () => {
        const days = [sampleDay()];
        const x = diaryFoundOf(days, { line: 'all', kinds: ['vain', 'stories'] }, CHANGES);
        expect([x.persons.length, x.known.length, x.sources.length, x.stories.length, x.vain.length, x.waiting.length]).toEqual([0, 0, 0, 2, 2, 0]);
        expect(x.next).toEqual([]);
        const w = diaryFoundOf(days, { line: 'all', kinds: ['waiting'] }, CHANGES);
        expect(w.waiting.map(t => t.taskId)).toEqual(['T2', 'T3']);
        expect(w.next.map(n => n.next)).toEqual(diaryFound(days[0], 'all').next.map(n => n.next));
    });

    it('the sources and stories by direction and person', () => {
        const days = [sampleDay()];
        expect(diaryFoundOf(days, { line: 'G2', kinds: [] }, CHANGES).sources).toHaveLength(2);
        expect(diaryFoundOf(days, { line: 'G2', kinds: [] }, CHANGES).stories.map(c => c.text)).toEqual(['The Talvanen mill']);
        expect(diaryFoundOf(days, { line: 'G1', kinds: [] }, CHANGES).stories.map(c => c.text)).toEqual(['The Melichárek farm in Dolní Vranov']);
        expect(diaryFoundOf(days, { line: 'none', kinds: [] }, CHANGES).sources).toEqual([]);
        expect(diaryFoundOf(days, { line: 'all', kinds: [], person: 'P0102' }, CHANGES).sources.map(c => c.text))
            .toEqual(['New source: Baptism register Dolní Vranov 7']);
        expect(diaryChangesOf(CHANGES, ALL)).toHaveLength(6);
        expect(diaryChangesOf(CHANGES, { line: 'all', kinds: ['persons'] }).map(c => c.text)).toEqual(['Žofie Zbořilová: birth']);
        expect(diaryChangesOf(CHANGES, { line: 'none', kinds: [] }).map(c => c.kind)).toEqual(['other']);
    });

    it('the search: every word, in any case and without diacritics, over names, years, details, where, questions, tasks and changes', () => {
        const days = [sampleDay()];
        const name = diaryFoundOf(days, ALL, CHANGES, diaryHit('ZBORILOVA'));
        expect(name.persons.map(p => [p.who.name, p.facts.length])).toEqual([['Žofie Zbořilová', 2]]);
        expect(name.known.map(o => o.owner)).toEqual(['F0007']);
        const two = diaryFoundOf(days, ALL, CHANGES, diaryHit('dolni 1838'));
        expect(two.persons.map(p => p.facts.map(f => f.fact.kind))).toEqual([['BIRT']]);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('census')).known.map(o => o.owner)).toEqual(['P0091']);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('census')).sources.map(c => c.text)).toEqual(['New source: Census 1890, house 7']);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('godparents')).vain).toHaveLength(1);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('images vranov')).waiting.map(w => w.taskId)).toEqual(['T3']);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('seamstress')).persons[0].facts.map(f => f.fact.kind)).toEqual(['OCCU']);
        // A new person without details by its name; Cyrillic is not found by Latin letters.
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('иван')).persons.map(p => p.who.id)).toEqual(['P0103']);
        expect(diaryFoundOf(days, ALL, CHANGES, diaryHit('ivan')).persons).toEqual([]);
    });

    it('diaryHit: the same function for the same text; an empty one keeps everything', () => {
        expect(diaryHit('zbořil')).toBe(diaryHit('zbořil'));
        expect(diaryHit('  ')('anything')).toBe(true);
        expect(diaryHit('Zbořil  Žofie')('Žofie Zbořilová')).toBe(true);
        expect(diaryHit('zbořil talvanen')('Žofie Zbořilová')).toBe(false);
        expect(diaryFoundOf([sampleDay()], ALL, CHANGES, diaryHit('')).counts.sessions).toBe(7);
    });

    it('diaryFiltersOn: a direction, a kind, a place or a person; not the search', () => {
        expect(diaryFiltersOn(ALL)).toBe(false);
        expect(diaryFiltersOn({ line: 'G1', kinds: [] })).toBe(true);
        expect(diaryFiltersOn({ line: 'all', kinds: ['vain'] })).toBe(true);
        expect(diaryFiltersOn({ line: 'all', kinds: [], person: 'P0101' })).toBe(true);
    });
});

describe('diaryFoundOf: a period', () => {
    function weekDays(): DiaryDay[] {
        const kvido = { id: 'P0200', name: 'Kvido Zbořil', years: '1801–1870' };
        const d1 = dayOf([entry('2026-11-24T08:00:00Z', {
            line: G1, task: { id: 'T20', what: 'Kvido', outcome: 'done' }, persons: [kvido], facts: [fact('P0200', kvido.name, 'BIRT', { date: '1801' })],
        })], { day: '2026-11-24', tasksDone: 1, costUsd: 0.5 });
        const d2 = dayOf([entry('2026-11-26T08:00:00Z', {
            line: G1, task: { id: 'T1', what: 'Find the baptism of Ottilie', outcome: 'waiting' },
            facts: [fact('P0200', kvido.name, 'DEAT', { date: '1870' })],
            searches: [search('Burial of Kvido Zbořil', 'negative', { book: 'Dolní Vranov 3' })],
        })], { day: '2026-11-26', costUsd: 1, costPartial: true });
        return [sampleDay(), d2, d1];
    }

    it('7 days are the sum of the days: a person new on one day and given details on another is one new person', () => {
        const days = weekDays();
        const x = diaryFoundOf(days, ALL, []);
        const one = days.map(d => diaryFound(d, 'all'));
        expect(x.counts.sessions).toBe(one.reduce((n, f) => n + f.counts.sessions, 0));
        expect(x.counts.tasksDone).toBe(one.reduce((n, f) => n + f.counts.tasksDone, 0));
        expect(x.counts.persons).toBe(one.reduce((n, f) => n + f.counts.persons, 0));
        expect(x.counts.facts).toBe(one.reduce((n, f) => n + f.counts.facts, 0));
        expect(x.vain).toHaveLength(one.reduce((n, f) => n + f.vain.length, 0));
        expect(x.counts).toMatchObject({ costUsd: 1.5, costPartial: true });
        const kvido = x.persons.find(p => p.who.id === 'P0200');
        expect(kvido?.facts.map(f => [f.fact.kind, f.day])).toEqual([['BIRT', '2026-11-24'], ['DEAT', '2026-11-26']]);
        expect(x.known.some(o => o.owner === 'P0200')).toBe(false);
        expect(x.persons[0].who.id).toBe('P0200');
        // The day of the first finding.
        expect(x.firstDay.get('P0200')).toBe('2026-11-24');
        expect(x.firstDay.get('P0090')).toBe('2026-11-30');
        expect(x.firstDay.get('P0103')).toBe('2026-11-30');
    });

    it('a task waiting on one day and done on a later one does not wait', () => {
        const days = weekDays();
        expect(diaryFound(days[1], 'all').waiting.map(w => w.taskId)).toEqual(['T1']);
        expect(diaryFoundOf(days, ALL, []).waiting.map(w => w.taskId)).toEqual(['T2', 'T3']);
    });

    it('the sessions view by day, newest first', () => {
        const by = diarySessionsOf(weekDays(), { line: 'G1', kinds: [] });
        expect(by.map(d => [d.day, d.entries.length])).toEqual([['2026-11-30', 3], ['2026-11-26', 1], ['2026-11-24', 1]]);
        expect(diarySessionsOf(weekDays(), { line: 'all', kinds: ['vain'] }).map(d => d.day)).toEqual(['2026-11-30', '2026-11-26']);
    });

    it('is worked out once for the same days and filters', () => {
        const days = weekDays();
        const f: DiaryFilters = { line: 'G1', kinds: ['persons'] };
        expect(diaryFoundOf(days, f, CHANGES).persons).toBe(diaryFoundOf([...days], { line: 'G1', kinds: ['persons'] }, CHANGES).persons);
        expect(diaryFoundOf(days, f, CHANGES).persons).not.toBe(diaryFoundOf(days, { line: 'G2', kinds: ['persons'] }, CHANGES).persons);
    });
});

describe('diaryByPerson', () => {
    it('each detail once; a search in vain and a waiting task at each person of its session, or without a person', () => {
        const bp = diaryByPerson([sampleDay()], ALL, CHANGES);
        const row = (id: string) => bp.persons.find(r => r.who?.id === id);
        expect(bp.persons.map(r => r.who?.name)).toEqual([
            'Žofie Zbořilová', 'Aarno Talvanen', 'Kaarlo Talvanen', 'Ottilie Melichárková', 'Eetu Talvanen',
            'Tomas Melichárek & Žofie Zbořilová', 'Tomas Melichárek', 'Иван Зборил',
        ]);
        expect(bp.persons.filter(r => r.isNew).map(r => r.who?.id)).toEqual(['P0101', 'P0102', 'P0103']);
        expect(row('F0007')?.family).toBe(true);
        expect(row('P0090')?.vain.map(v => v.pages)).toEqual([['1-22']]);
        expect(row('P0093')?.vain.map(v => v.pages)).toEqual([['40-58']]);
        expect(row('P0101')?.vain.map(v => v.pages)).toEqual([['40-58']]);
        expect(row('P0102')?.vain.map(v => v.unclear)).toEqual([true]);
        expect(row('P0093')?.waiting.map(w => w.taskId)).toEqual(['T2']);
        expect(row('P0101')?.waiting.map(w => w.taskId)).toEqual(['T2']);
        expect(bp.none.waiting.map(w => w.taskId)).toEqual(['T3']);
        expect(bp.none.vain).toEqual([]);
        // The sources and stories: at the people they name, else without a person.
        expect(row('P0102')?.sources.map(c => c.text)).toEqual(['New source: Baptism register Dolní Vranov 7']);
        expect(row('P0091')?.stories.map(c => c.text)).toEqual(['The Talvanen mill']);
        expect(bp.none.sources.map(c => c.text)).toEqual(['New source: Census 1890, house 7']);
        expect(bp.none.stories.map(c => c.text)).toEqual(['The Melichárek farm in Dolní Vranov']);
        // Every detail once.
        const facts = bp.persons.flatMap(r => r.facts);
        expect(facts).toHaveLength(8);
        expect(new Set(facts.map(f => f.fact)).size).toBe(8);
    });

    it('a person chosen: its row and its family\'s, nothing at the others', () => {
        const bp = diaryByPerson([sampleDay()], { line: 'all', kinds: [], person: 'P0101' }, CHANGES);
        expect(bp.persons.map(r => r.who?.id)).toEqual(['P0101', 'F0007']);
        expect(bp.persons[0]).toMatchObject({ isNew: true });
        expect(bp.persons[0].waiting.map(w => w.taskId)).toEqual(['T2']);
    });

    it('the order: most details, then most items, then by name (Cyrillic after Latin)', () => {
        const day = dayOf([entry('2026-11-30T08:00:00Z', {
            persons: [{ id: 'P0103', name: 'Иван Зборил' }, { id: 'P0101', name: 'Žofie Zbořilová' }, { id: 'P0092', name: 'Eetu Talvanen' }],
        })]);
        expect(diaryByPerson([day], ALL, []).persons.map(r => r.who?.name)).toEqual(['Eetu Talvanen', 'Žofie Zbořilová', 'Иван Зборил']);
    });

    it('a family is one row placed by its first partner; a person only a source names keeps its id', () => {
        const partners = [{ id: 'P0092', name: 'Eetu Talvanen' }, { id: 'P0101', name: 'Žofie Zbořilová' }];
        const day = dayOf([entry('2026-11-30T08:00:00Z', {
            facts: [
                fact('F0001', 'Žofie Zbořilová & Eetu Talvanen', 'MARR', { partners }),
                fact('P0200', 'Kvido Zbořil', 'OCCU'),
            ],
        })]);
        const changes: DiaryChangeIn[] = [{ text: 'New source: Census 1890, house 7', at: '2026-11-30T08:30:00Z', kind: 'sources', personRefs: ['P0077'], line: null }];
        const bp = diaryByPerson([day], ALL, changes);
        // One detail each: the family by its first partner (Eetu), not by its name (Žofie…), before Kvido.
        expect(bp.persons.map(r => r.who?.id)).toEqual(['F0001', 'P0200', 'P0077']);
        expect(bp.persons.filter(r => r.family)).toHaveLength(1);
        expect(bp.persons[2].who).toEqual({ id: 'P0077', name: '' });
    });

    it('the big day: every detail, search in vain and waiting task is somewhere, the rows by their details', () => {
        const day = bigDay();
        const bp = diaryByPerson([day], ALL, []);
        expect(bp.persons.reduce((n, r) => n + r.facts.length, 0)).toBe(100);
        expect(bp.persons.filter(r => r.isNew)).toHaveLength(42);
        const vain = bp.persons.reduce((n, r) => n + r.vain.length, 0) + bp.none.vain.length;
        expect(vain).toBe(27);
        expect(bp.persons.reduce((n, r) => n + r.waiting.length, 0) + bp.none.waiting.length).toBeGreaterThanOrEqual(5);
        for (let i = 1; i < bp.persons.length; i++) expect(bp.persons[i - 1].facts.length).toBeGreaterThanOrEqual(bp.persons[i].facts.length);
    });
});

describe('diaryFilterCounts', () => {
    it('What happened: people rows, sources, stories, in vain, waiting; the directions\' new people; archives, books, places', () => {
        const fc = diaryFilterCounts([sampleDay()], ALL, CHANGES, 'found');
        expect(fc.kinds).toEqual({ persons: 7, houses: 0, sources: 2, stories: 2, vain: 2, waiting: 2 });
        expect(fc.lines).toEqual([{ key: 'G1', name: G1.name, n: 2 }, { key: 'G2', name: G2.name, n: 1 }, { key: 'none', name: '', n: 0 }]);
        expect(fc.places.map(p => [p.place.kind, p.place.name, p.n])).toEqual([
            ['book', 'Dolní Vranov 7', 2], ['book', 'Dolní Vranov 9', 1], ['place', 'Dolní Vranov', 3],
        ]);
    });

    it('Sessions counts sessions, Changes counts changes (in vain and waiting have none)', () => {
        const s = diaryFilterCounts([sampleDay()], ALL, CHANGES, 'sessions');
        expect(s.kinds).toEqual({ persons: 5, houses: 0, sources: 0, stories: 0, vain: 3, waiting: 2 });
        expect(s.lines.map(l => [l.key, l.n])).toEqual([['G1', 3], ['G2', 2], ['none', 2]]);
        const c = diaryFilterCounts([sampleDay()], ALL, CHANGES, 'changes');
        expect(c.kinds).toEqual({ persons: 1, houses: 0, sources: 2, stories: 2, vain: 0, waiting: 0 });
        expect(c.lines.map(l => [l.key, l.n])).toEqual([['G1', 2], ['G2', 3], ['none', 1]]);
    });
});

describe('the research\'s changes for the diary', () => {
    it('people by their research ids (once, a person made here left out), the direction only as G…', () => {
        const refs: Record<string, string | undefined> = { a: 'P0101', b: ' P0102 ', c: undefined, d: 'X12' };
        const c = diaryChangeOf({ text: 'New source', at: '2026-11-30T08:00:00Z', kind: 'sources', personIds: ['a', 'b', 'a', 'c', 'd'], research: 'G2' }, id => refs[id]);
        expect(c).toEqual({ text: 'New source', at: '2026-11-30T08:00:00Z', kind: 'sources', personRefs: ['P0101', 'P0102'], line: 'G2' });
        expect(diaryChangeOf({ text: 't', at: '2026-11-30T08:00:00Z', kind: 'other', personIds: [], research: 'X' }, () => null).line).toBeNull();
        const items = [{ text: 't', at: '2026-11-30T08:00:00Z', kind: 'persons' as const, personIds: ['p1'] }];
        const persons = { p1: { refn: 'P0090' } };
        expect(diaryChangesIn(items, persons)).toBe(diaryChangesIn(items, persons));
        expect(diaryChangesIn(items, persons)[0].personRefs).toEqual(['P0090']);
    });
});

// ==================== Strom Research 1.39: where, partners, awaits, sources and stories (Q1, Q2, Q4, D2) ====================

/** A day as Strom Research 1.39 says it (fictional): where with ids, a family's partners, what a task waits for, sources and stories. */
function newShapeDay(): DiaryDay {
    const tomas = { id: 'P0001', name: 'Tomas Melichárek' };
    const ottilie = { id: 'P0002', name: 'Ottilie Melichárková' };
    const kvido = { id: 'P0003', name: 'Kvido Zbořil', years: '1840–1901' };
    const vranov = { source: 'S0042', book: 'Matriky 1840–1870', bookId: 'B3', archive: 'Archiv Dolní Vranov', archiveId: 'R2', image: '24' };
    // The same archive under another name in another record: one chip by its id.
    const vranovToo = { source: 'S0043', book: 'Census 1890', bookId: 'B4', archive: 'State archive Dolní Vranov', archiveId: 'R2' };
    return dayOf([
        entry('2026-11-30T08:00:00Z', {
            line: G1, task: { id: 'T1', what: 'Find the marriage of Tomas', outcome: 'done' }, about: [tomas], persons: [kvido],
            facts: [
                fact('F0001', 'Tomas Melichárek & Ottilie Melichárková', 'MARR', { date: '1875', place: 'Dolní Vranov', where: vranov, partners: [tomas, ottilie] }),
                fact('P0003', kvido.name, 'BIRT', { date: '1840', place: 'Dolní Vranov', where: vranov }),
                fact('P0003', kvido.name, 'RESI', { date: '1890', where: vranovToo }),
            ],
            searches: [search('Death of Tomas', 'negative', { book: 'Matriky 1840–1870', bookId: 'B3', archive: 'Archiv Dolní Vranov', archiveId: 'R2' })],
            sources: [{ id: 'S0042', title: 'Marriage Melichárek – Melichárková, 1875' }, { id: 'S0043', title: 'Census 1890, house 7' }],
            stories: [{ id: 'F0001', title: 'The wedding of 1875', status: 'draft', about: [tomas, ottilie] }],
        }),
        entry('2026-11-30T09:00:00Z', {
            line: G2, task: { id: 'T2', what: 'Ask the archive for the images', outcome: 'waiting', awaits: { kind: 'images', book: 'Matriky 1840–1870', bookId: 'B3', pages: '40–45' } },
            about: [ottilie], sources: [{ id: 'S0042', title: 'Marriage Melichárek – Melichárková, 1875' }], stories: [],
        }),
        entry('2026-11-30T10:00:00Z', {
            line: G2, task: { id: 'T2', what: 'Ask the archive for the images', outcome: 'waiting', awaits: { kind: 'letter', to: 'Archiv Dolní Vranov' } },
            about: [ottilie], sources: [],
            stories: [{ id: 'P0003', title: 'Kvido the miller', status: 'final', about: [kvido] }, { id: 'F0001', title: 'The wedding of 1875', status: 'final', about: [tomas, ottilie] }],
        }),
    ], { sources: 2, stories: 2 });
}

/** The day's changes as the app keeps them: the same source again, which the sessions already say (never counted twice). */
const NEW_CHANGES: DiaryChangeIn[] = [
    { text: 'New source: Marriage Melichárek – Melichárková, 1875', at: '2026-11-30T08:40:00Z', kind: 'sources', personRefs: ['P0001'], line: 'G1' },
    { text: 'A story from the changes alone', at: '2026-11-30T08:50:00Z', kind: 'stories', personRefs: [], line: 'G1' },
];

describe('Strom Research 1.39 in the diary (Q1, Q2, Q4, D2)', () => {
    it('sources and stories as the sessions say them, each once, agreeing with the day\'s counts; the changes do not add to them', () => {
        const day = newShapeDay();
        const x = diaryFoundOf([day], ALL, NEW_CHANGES);
        expect(x.sources.map(c => [c.id, c.text, c.line, c.personRefs])).toEqual([
            ['S0042', 'Marriage Melichárek – Melichárková, 1875', 'G1', ['P0001', 'P0002', 'P0003']],
            ['S0043', 'Census 1890, house 7', 'G1', ['P0003']],
        ]);
        expect(x.stories.map(c => [c.id, c.personRefs])).toEqual([['F0001', ['P0001', 'P0002']], ['P0003', ['P0003']]]);
        expect([x.sources.length, x.stories.length]).toEqual([day.sources, day.stories]);
        // A direction: its sessions' sources and stories (one source added in both is in both).
        expect(diaryFoundOf([day], { line: 'G2', kinds: [] }, NEW_CHANGES).sources.map(c => c.id)).toEqual(['S0042']);
        expect(diaryFoundOf([day], { line: 'G2', kinds: [] }, NEW_CHANGES).stories.map(c => c.id)).toEqual(['P0003', 'F0001']);
        // An older research's day (no sources nor stories said): the changes stand in, as before.
        const old: DiaryDay = { ...day, entries: day.entries.map(({ sources: _s, stories: _t, ...e }) => e) };
        expect(diaryFoundOf([old], ALL, NEW_CHANGES).sources.map(c => c.text)).toEqual([NEW_CHANGES[0].text]);
        expect(diaryFoundOf([old], ALL, NEW_CHANGES).stories.map(c => c.text)).toEqual([NEW_CHANGES[1].text]);
    });

    it('a family\'s partners: the family once in Added, its partners kept for the links; the person filter by partner', () => {
        const day = newShapeDay();
        const x = diaryFoundOf([day], ALL, []);
        const family = x.known.find(o => o.owner === 'F0001');
        expect(family?.partners?.map(w => w.id)).toEqual(['P0001', 'P0002']);
        const p2 = diaryFoundOf([day], { line: 'all', kinds: [], person: 'P0002' }, []);
        expect(p2.known.map(o => o.owner)).toEqual(['F0001']);
        expect(p2.stories.map(c => c.id)).toEqual(['F0001']);
        expect(diaryFoundOf([day], { line: 'all', kinds: [], person: 'P0003' }, []).known).toEqual([]);
        const bp = diaryByPerson([day], ALL, []);
        expect(bp.persons.find(r => r.who?.id === 'F0001')?.partners?.map(w => w.name)).toEqual(['Tomas Melichárek', 'Ottilie Melichárková']);
        expect(bp.persons.find(r => r.who?.id === 'P0003')?.stories.map(c => c.id)).toEqual(['P0003']);
    });

    it('where: book · archive · image as said; the archive and the book as chips by their ids, names shown', () => {
        const day = newShapeDay();
        const x = diaryFoundOf([day], ALL, []);
        const kvido = x.persons.find(p => p.who.id === 'P0003');
        expect(kvido?.facts.map(f => f.where)).toEqual(['Matriky 1840–1870 · Archiv Dolní Vranov · image 24', 'Census 1890 · State archive Dolní Vranov']);
        expect(kvido?.where).toBe('');
        const fc = diaryFilterCounts([day], ALL, [], 'found');
        expect(fc.places.filter(p => p.place.kind !== 'place').map(p => [p.place.kind, p.place.id, p.place.name, p.n])).toEqual([
            ['archive', 'R2', 'Archiv Dolní Vranov', 4],
            ['book', 'B3', 'Matriky 1840–1870', 3],
            ['book', 'B4', 'Census 1890', 2],
        ]);
        const byId = diaryFoundOf([day], { line: 'all', kinds: [], place: { kind: 'archive', name: 'Archiv Dolní Vranov', id: 'R2' } }, []);
        expect(factsOf(byId).map(f => f.kind)).toEqual(['BIRT', 'RESI', 'MARR']);
        expect(byId.vain).toHaveLength(1);
        // Without an id (an older research) by name only.
        const byName = diaryFoundOf([day], { line: 'all', kinds: [], place: { kind: 'archive', name: 'State archive Dolní Vranov' } }, []);
        expect(factsOf(byName).map(f => f.kind)).toEqual(['RESI']);
    });

    it('waiting says what it waits for as its latest session says it', () => {
        const x = diaryFoundOf([newShapeDay()], ALL, []);
        expect(x.waiting.map(w => [w.taskId, w.awaits])).toEqual([['T2', { kind: 'letter', to: 'Archiv Dolní Vranov' }]]);
        const one = diaryFound(dayOf([newShapeDay().entries[1]]), 'all');
        expect(one.waiting[0].awaits).toEqual({ kind: 'images', book: 'Matriky 1840–1870', bookId: 'B3', pages: '40–45' });
    });

    {
        const kinds: DiaryKind[][] = [[], ['persons'], ['sources'], ['stories'], ['vain'], ['waiting']];
        const places: (DiaryPlace | undefined)[] = [
            undefined, { kind: 'archive', name: 'Archiv Dolní Vranov', id: 'R2' }, { kind: 'book', name: 'Census 1890', id: 'B4' }, { kind: 'place', name: 'vranov' },
        ];
        eachLineAndKind('every combination counts what it draws (K5.7), with the sources and stories of the sessions', ['all', 'G1', 'G2', 'none'], kinds, (line, k) => {
            const days = [newShapeDay()];
            for (const person of [undefined, 'P0001', 'P0002', 'P0003']) {
                for (const place of places) {
                    for (const q of ['', 'wedding', 'census', 'xyzzy']) {
                        checkCombination(days, { line, kinds: k, ...(place ? { place } : {}), ...(person ? { person } : {}) }, NEW_CHANGES, q);
                    }
                }
            }
        });
    }

    it('a period: a source added on two days is one', () => {
        const a = newShapeDay();
        const b: DiaryDay = { ...newShapeDay(), day: '2026-11-29' };
        const x = diaryFoundOf([a, b], ALL, []);
        expect(x.sources.map(c => c.id)).toEqual(['S0042', 'S0043']);
        expect(x.stories.map(c => c.id)).toEqual(['F0001', 'P0003']);
    });
});

describe('diaryFactDate: the research\'s dates as the language writes them', () => {
    afterEach(() => setLanguage('en'));

    it('a whole GEDCOM date in the UI language; a phrase or a date read in part as written', () => {
        setLanguage('cs');
        expect(diaryFactDate('14 MAR 1868')).toBe('14. 3. 1868');
        expect(diaryFactDate('1864')).toBe('1864');
        setLanguage('de');
        expect(diaryFactDate('14 MAR 1868')).toBe('14.3.1868');
        setLanguage('en');
        expect(diaryFactDate('14 MAR 1868')).not.toContain('MAR');
        expect(diaryFactDate('(about Easter 1900)')).toBe('(about Easter 1900)');
        expect(diaryFactDate(undefined)).toBe('');
    });

    it('found by the date as the research wrote it and as shown', () => {
        setLanguage('en');
        const day = dayOf([entry('2026-11-30T08:00:00Z', { line: G1, facts: [fact('P1', 'Ottilie Melichárková', 'BIRT', { date: '14 MAR 1868' })] })]);
        const shown = diaryFactDate('14 MAR 1868');
        expect(shown).not.toBe('14 MAR 1868');
        for (const q of ['MAR', shown]) expect(diaryFoundOf([day], ALL, [], diaryHit(q)).known.length, q).toBe(1);
    });
});

describe('houses in the diary (spec 145 T11)', () => {
    const LIPOVA = { id: 'A0007', name: 'Dolní Vranov Lipová 7' };
    const CP12 = { id: 'A0012', name: 'Dolní Vranov čp. 12' };
    const where = { source: 'S0042', book: 'Land register 1', bookId: 'B0003', archive: 'District archive', archiveId: 'R0001' };
    function houseDay(): DiaryDay {
        return dayOf([
            entry('2026-11-30T08:00:00Z', {
                task: { id: 'T5', what: 'House history of Lipová 7' },
                houses: [LIPOVA],
                houseFacts: [
                    { house: 'A0007', name: LIPOVA.name, kind: 'holder', text: 'Anselm Brambůrek 1856–1871', where },
                    { house: 'A0007', name: LIPOVA.name, kind: 'number', text: 'čp. 31 until 1880', where },
                ],
                searches: [search('Holders after 1871?', 'negative')],
            }),
            entry('2026-11-30T10:00:00Z', {
                persons: [{ id: 'P0401', name: 'Anselm Brambůrek' }],
                facts: [fact('P0401', 'Anselm Brambůrek', 'BIRT', { place: 'Dolní Vranov' })],
                houseFacts: [{ house: 'A0012', name: CP12.name, kind: 'resident', text: 'Brambůrek family 1900' }],
                stories: [{ id: 'Y0001', title: 'The mill at Lipová 7', about: [{ id: 'A0007', name: LIPOVA.name }] }],
            }),
        ]);
    }
    const ON: DiaryFilters = { line: 'all', kinds: [], houses: true };

    it('reads the houses of a session, its house items and the day\'s houses; an unknown kind is "unknown", a bad record left out', () => {
        const d = readDiary({
            from: '2026-11-30', to: '2026-11-30',
            days: [{
                day: '2026-11-30', sessions: 1, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, houses: 2, summary: [], about: [],
                entries: [{
                    id: 'N1', started: '2026-11-30T08:00:00Z', state: 'closed', line: null, about: [], searches: [], persons: [], facts: [],
                    houses: [LIPOVA, { id: 'A0007', name: 'again' }, { id: 'P0001', name: 'not a house' }],
                    houseFacts: [
                        { house: 'A0007', name: LIPOVA.name, kind: 'holder', text: 'Anselm Brambůrek', where: { book: 'Land register 1', bookId: 'B0003' } },
                        { house: 'A0007', kind: 'gable', text: 'a new kind' },
                        { house: 'A0007', kind: 'holder', text: '' },
                        { house: 'X1', kind: 'holder', text: 'no house' },
                    ],
                }],
            }],
        });
        const e = d?.days[0].entries[0];
        expect(d?.days[0].houses).toBe(2);
        expect(e?.houses).toEqual([LIPOVA]);
        expect(e?.houseFacts?.map(f => [f.kind, f.text, f.where?.book ?? ''])).toEqual([
            ['holder', 'Anselm Brambůrek', 'Land register 1'], ['unknown', 'a new kind', ''],
        ]);
    });

    it('the research\'s shape (T11 – shape of the diary): picture and field-name kinds, item, date, url, a town\'s frame, houses in the day\'s about left out of its people', () => {
        const d = readDiary({
            from: '2026-11-30', to: '2026-11-30',
            days: [{
                day: '2026-11-30', sessions: 1, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, houses: 2, houseFacts: 4, summary: [],
                about: [{ id: 'P0001', name: 'Anselm Brambůrek' }, { id: 'A0007', name: LIPOVA.name, years: '' }],
                entries: [{
                    id: 'N1', started: '2026-11-30T08:00:00Z', state: 'closed', line: null, about: [], searches: [], persons: [], facts: [],
                    houses: [{ id: 'A0090', name: 'Dolní Vranov', town: true }, LIPOVA],
                    houseFacts: [
                        { house: 'A0090', name: 'Dolní Vranov', kind: 'picture', item: 'p1', text: 'The square 1910', url: 'https://example.org/sq.jpg' },
                        { house: 'A0090', name: 'Dolní Vranov', kind: 'field-name', item: 'f1', text: 'Na Brambůrkách (field)' },
                        { house: 'A0007', name: LIPOVA.name, kind: 'event', item: 'e2', date: '1868-05', text: 'Fire', url: 'javascript:alert(1)' },
                        { house: 'A0007', name: LIPOVA.name, kind: 'passed', text: 'Land register online', url: 'https://example.org/lr' },
                    ],
                }],
            }],
        });
        const day = d!.days[0];
        expect(day.about.map(w => w.id)).toEqual(['P0001']);
        expect(day.entries[0].houses).toEqual([{ id: 'A0090', name: 'Dolní Vranov', town: true }, LIPOVA]);
        expect(day.entries[0].houseFacts?.map(f => [f.kind, f.item ?? '', f.date ?? '', f.url ?? ''])).toEqual([
            ['picture', 'p1', '', 'https://example.org/sq.jpg'], ['field-name', 'f1', '', ''], ['event', 'e2', '1868-05', ''],
            ['passed', '', '', 'https://example.org/lr'],
        ]);
        // What happened: what was found alone (a page searched is not), the town's frame a town.
        const x = diaryFoundOf([day], ON, []);
        expect(x.houses.map(h => [h.house.name, h.house.town ?? false, h.facts.map(f => f.fact.kind)])).toEqual([
            ['Dolní Vranov', true, ['picture', 'field-name']], ['Dolní Vranov Lipová 7', false, ['event']],
        ]);
        expect(diaryFilterCounts([day], ON, [], 'found').kinds.houses).toBe(2);
    });

    it('without the research saying houses (no `diary.houses`): no house anywhere, as before', () => {
        const day = houseDay();
        const x = diaryFoundOf([day], { line: 'all', kinds: [] }, []);
        expect(x.houses).toEqual([]);
        expect(diaryByPerson([day], { line: 'all', kinds: [] }, []).houses).toEqual([]);
        // The story about a house stays under No person, as it did.
        expect(diaryByPerson([day], { line: 'all', kinds: [] }, []).none.stories.map(c => c.id)).toEqual(['Y0001']);
        expect(diaryFilterCounts([day], { line: 'all', kinds: [] }, [], 'found').kinds.houses).toBe(0);
    });

    it('What happened: a row per house with its items, where said once when shared; the kind Houses alone keeps them', () => {
        const day = houseDay();
        const x = diaryFoundOf([day], ON, []);
        expect(x.houses.map(h => [h.house.id, h.house.name, h.facts.length, h.where])).toEqual([
            ['A0007', LIPOVA.name, 2, 'Land register 1 · District archive'],
            ['A0012', CP12.name, 1, ''],
        ]);
        const only = diaryFoundOf([day], { ...ON, kinds: ['houses'] }, []);
        expect([only.houses.length, only.persons.length, only.vain.length]).toEqual([2, 0, 0]);
        expect(diaryFoundOf([day], { ...ON, kinds: ['persons'] }, []).houses).toEqual([]);
        expect(diaryFilterCounts([day], ON, [], 'found').kinds.houses).toBe(2);
        expect(diaryFilterCounts([day], ON, [], 'sessions').kinds.houses).toBe(2);
    });

    it('a house chosen (A…) keeps its items, the story about it and its session; the archive filter keeps the items found there', () => {
        const day = houseDay();
        const f: DiaryFilters = { ...ON, person: 'A0007' };
        const x = diaryFoundOf([day], f, []);
        expect(x.houses.map(h => h.house.id)).toEqual(['A0007']);
        expect(x.persons).toEqual([]);
        expect(x.stories.map(c => c.id)).toEqual(['Y0001']);
        expect(diarySessionsOf([day], f).flatMap(g => g.entries.map(e => e.task?.id ?? ''))).toEqual(['T5']);
        const archive: DiaryPlace = { kind: 'archive', name: 'District archive', id: 'R0001' };
        expect(diaryFoundOf([day], { ...ON, place: archive }, []).houses.map(h => h.house.id)).toEqual(['A0007']);
        expect(diaryFilterCounts([day], ON, [], 'found').places.map(p => p.place.name)).toContain('Land register 1');
    });

    it('By person: houses a group of their own, with their searches in vain and stories; nothing of them twice under No person', () => {
        const day = houseDay();
        const bp = diaryByPerson([day], ON, []);
        expect(bp.houses.map(r => [r.house.id, r.facts.length, r.vain.length, r.stories.length])).toEqual([
            ['A0007', 2, 1, 1], ['A0012', 1, 0, 0],
        ]);
        expect(bp.none.vain).toEqual([]);
        expect(bp.none.stories).toEqual([]);
        expect(bp.persons.map(r => r.who?.id)).toEqual(['P0401']);
    });

    it('the search finds a house by its name and by an item\'s kind and text', () => {
        const day = houseDay();
        expect(diaryFoundOf([day], ON, [], diaryHit('Lipová')).houses.map(h => h.house.id)).toEqual(['A0007']);
        expect(diaryFoundOf([day], ON, [], diaryHit('resident')).houses.map(h => h.house.id)).toEqual(['A0012']);
        expect(diaryFoundOf([day], ON, [], diaryHit('1856')).houses.map(h => h.facts.length)).toEqual([1]);
    });

    it('Changes: Houses counts the changes about a house its click shows, beside their own kind (1209)', () => {
        const day = houseDay();
        const persons = { p1: { refn: 'P0401' } };
        const ins = diaryChangesIn([
            { text: 'Vyprávění: A0007', at: '2026-11-30T10:00:00Z', kind: 'stories', personIds: [] },
            { text: 'Vyprávění: Anselm Brambůrek (1856–1920)', at: '2026-11-30T10:01:00Z', kind: 'stories', personIds: ['p1'] },
            { text: 'Nový pramen: Pozemková kniha A12', at: '2026-11-30T10:02:00Z', kind: 'sources', personIds: [] },
            { text: 'Nová osoba: Anselm Brambůrek', at: '2026-11-30T10:03:00Z', kind: 'persons', personIds: ['p1'] },
        ], persons);
        expect(ins.map(c => c.houseRefs)).toEqual([['A0007'], undefined, undefined, undefined]);
        // A story of a house: Stories 2 and Houses 1; Houses shows that story; a person's or a source's change is no house's.
        const c = diaryFilterCounts([day], ON, ins, 'changes');
        expect([c.kinds.stories, c.kinds.houses, c.kinds.sources, c.kinds.persons]).toEqual([2, 1, 1, 1]);
        expect(diaryChangesOf(ins, { ...ON, kinds: ['houses'] }).map(ch => ch.text)).toEqual(['Vyprávění: A0007']);
        expect(diaryChangesOf(ins, { ...ON, kinds: ['houses', 'sources'] }).map(ch => ch.text)).toEqual(['Vyprávění: A0007', 'Nový pramen: Pozemková kniha A12']);
        // The house chosen keeps it too.
        expect(diaryChangesOf(ins, { ...ON, person: 'A0007' }).map(ch => ch.text)).toEqual(['Vyprávění: A0007']);
        // Houses not shown (no `diary.houses`): none, and the chip keeps nothing.
        const off: DiaryFilters = { line: 'all', kinds: [] };
        expect(diaryFilterCounts([day], off, ins, 'changes').kinds.houses).toBe(0);
        expect(diaryChangesOf(ins, { ...off, kinds: ['houses'] })).toEqual([]);
        // A day with no change about a house: 0.
        expect(diaryFilterCounts([day], ON, ins.slice(1), 'changes').kinds.houses).toBe(0);
    });
});
