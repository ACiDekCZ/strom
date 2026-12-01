/**
 * The research diary's data (spec 142 §5–§8): the bridge's answer checked
 * and without ids, how a day is named in the four languages, stepping over
 * the days with work, and the days read while the overview is open.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    DIARY_DAYS_MAX, DIARY_RANGE_MAX, DIARY_REFRESH_MS, diaryDayLabel, fetchDiary, diaryHasPrev, diaryKnown, diaryNextStep, diaryOffered, diaryPrevStep, diaryQuery,
    diaryShown, diaryStep, diaryGo, diaryText, newDiaryNav, noteDiaryKnown, noteDiaryLive, diaryLiveSig, noteDiaryNav, onDiaryChange, readDiary,
    readDiaryQuery, readDiaryResult, resetDiary, retryDiary, setDiaryLine, shiftDay, type Diary,
    setDiaryPeriod, diaryShiftPeriod, diaryPeriod, diaryHandover, applyDiaryHandover, setDiaryRemote,
} from '../research-diary.js';

const BASE = 'http://127.0.0.1:4321/tok';

function day(d: string, entries: unknown[] = [], extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { day: d, sessions: entries.length, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries, ...extra };
}

function entry(started: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: 'N1', started, state: 'closed', line: null, about: [], searches: [], persons: [], facts: [], ...extra };
}

describe('readDiary: the bridge\'s answer checked', () => {
    it('keeps the known fields, the newest day first, and drops what is not a day or a session', () => {
        const d = readDiary({
            from: '2026-11-20', to: '2026-11-21',
            days: [
                day('2026-11-20', [entry('2026-11-20T08:00:00Z')]),
                day('2026-11-21', [entry('2026-11-21T09:00:00Z', {
                    line: { id: 'G2', name: 'Nováček line' },
                    task: { id: 'T12', what: 'Find the baptism of Jan [P0001]', outcome: 'done' },
                    searches: [{ question: 'Baptism 1850?', method: 'page-by-page', result: 'found', book: { title: 'Births 1840–1860' }, pages: '12-30' }],
                    persons: [{ id: 'P0002', name: 'Anna Nováčková', years: '1852–1910' }],
                    facts: [{ owner: 'P0002', name: 'Anna Nováčková', fact: { id: 'F1', kind: 'BIRT', status: 'proven', date: '3 MAR 1852', place: 'Lhota' } }],
                    result: 'found', summary: 'Found it in T12 [S0042].', costUsd: 0.42, bogus: 1,
                }), { started: 'not a date' }, 7]),
                { day: '2026-02-30' },
                'nope',
            ],
        });
        expect(d).not.toBeNull();
        const days = (d as Diary).days;
        expect(days.map(x => x.day)).toEqual(['2026-11-21', '2026-11-20']);
        expect(days[0].entries).toHaveLength(1);
        const e = days[0].entries[0];
        expect(e.line).toEqual({ id: 'G2', name: 'Nováček line' });
        expect(e.task).toEqual({ id: 'T12', what: 'Find the baptism of Jan', outcome: 'done' });
        expect(e.searches[0]).toEqual({ question: 'Baptism 1850?', method: 'page-by-page', result: 'found', book: 'Births 1840–1860', pages: '12-30' });
        expect(e.persons).toEqual([{ id: 'P0002', name: 'Anna Nováčková', years: '1852–1910' }]);
        expect(e.facts[0]).toMatchObject({ owner: 'P0002', kind: 'BIRT', status: 'proven', date: '3 MAR 1852', place: 'Lhota' });
        expect(e.summary).toBe('Found it in.');
        expect(e.costUsd).toBe(0.42);
        expect('bogus' in e).toBe(false);
    });

    it('not a diary: null; an empty one says its last day with work', () => {
        expect(readDiary(null)).toBeNull();
        expect(readDiary({ days: 'x', from: '2026-11-01', to: '2026-11-02' })).toBeNull();
        expect(readDiary({ days: [], from: '2026-11-03', to: '2026-11-02' })).toBeNull();
        expect(readDiary({ days: [], from: '2026-11-21', to: '2026-11-21', last: '2026-11-15' })).toEqual({ days: [], from: '2026-11-21', to: '2026-11-21', last: '2026-11-15' });
    });

    it('caps its lists (92 days: a period of diary.range)', () => {
        const many = Array.from({ length: 100 }, (_, i) => day(shiftDay('2026-11-30', -i)));
        expect(readDiary({ from: '2026-08-01', to: '2026-11-30', days: many })?.days).toHaveLength(DIARY_RANGE_MAX);
        expect(DIARY_DAYS_MAX).toBe(31);
    });
});

describe('readDiary: what Strom Research 1.39 adds (Q1, Q2, Q4, D1, D2), and an older answer without it', () => {
    const sample = (): unknown => ({
        from: '2026-11-21', to: '2026-11-21', brief: true,
        days: [day('2026-11-21', [entry('2026-11-21T09:00:00Z', {
            task: { id: 'T7', what: 'Ask the archive', outcome: 'waiting', awaits: { kind: 'letter', book: 'Matriky 1840–1870', bookId: 'B3', pages: '40–45', to: 'Archiv Dolní Vranov' } },
            searches: [{ question: 'Birth?', result: 'negative', book: { id: 'B3', title: 'Matriky 1840–1870' }, archive: { id: 'R2', name: 'Archiv Dolní Vranov' } }],
            facts: [
                { owner: 'P0002', name: 'Ottilie Melichárková', fact: { kind: 'BIRT', date: '1852', source: 'Křest 1852' },
                    where: { source: 'S0042', book: 'Matriky 1840–1870', bookId: 'B3', archive: 'Archiv Dolní Vranov', archiveId: 'R2', folio: 'fol. 12', image: '24', bogus: 1 } },
                { owner: 'F0001', name: 'Tomas Melichárek & Ottilie Melichárková', fact: { kind: 'MARR', date: '1875' },
                    partners: [{ id: 'P0001', name: 'Tomas Melichárek' }, { id: 'P0002', name: 'Ottilie Melichárková' }] },
                { owner: 'P0003', name: 'Kvido Zbořil', fact: { kind: 'DEAT' }, where: { source: 'not an id', bookId: 'B9' } },
            ],
            sources: [{ id: 'S0042', title: 'Křest 1852' }, { id: 'x', title: 'no id' }],
            stories: [{ id: 'F0001', title: 'The wedding of 1875', status: 'final', about: [{ id: 'P0001', name: 'Tomas Melichárek' }] }, { id: 'P0003', title: '' }],
        })], { sources: 1, stories: 1 })],
    });

    it('keeps where a detail was found with the ids of its record, book and archive, a family\'s partners, what a task waits for', () => {
        const d = readDiary(sample()) as Diary;
        expect(d.brief).toBe(true);
        const e = d.days[0].entries[0];
        expect(e.facts[0].where).toEqual({ source: 'S0042', book: 'Matriky 1840–1870', bookId: 'B3', archive: 'Archiv Dolní Vranov', archiveId: 'R2', folio: 'fol. 12', image: '24' });
        expect(e.facts[0].source).toBe('Křest 1852');
        expect(e.facts[1].partners).toEqual([{ id: 'P0001', name: 'Tomas Melichárek' }, { id: 'P0002', name: 'Ottilie Melichárková' }]);
        // A book's id without its name says nothing; a bad record id is left out.
        expect(e.facts[2].where).toBeUndefined();
        expect(e.task?.awaits).toEqual({ kind: 'letter', book: 'Matriky 1840–1870', bookId: 'B3', pages: '40–45', to: 'Archiv Dolní Vranov' });
        expect(e.searches[0]).toMatchObject({ book: 'Matriky 1840–1870', bookId: 'B3', archive: 'Archiv Dolní Vranov', archiveId: 'R2' });
        expect(e.sources).toEqual([{ id: 'S0042', title: 'Křest 1852' }]);
        expect(e.stories).toEqual([{ id: 'F0001', title: 'The wedding of 1875', status: 'final', about: [{ id: 'P0001', name: 'Tomas Melichárek' }] }]);
        expect(d.days[0]).toMatchObject({ sources: 1, stories: 1 });
    });

    it('awaits only while the task waits, and of a known kind', () => {
        const d = readDiary({ from: '2026-11-21', to: '2026-11-21', days: [day('2026-11-21', [
            entry('2026-11-21T09:00:00Z', { task: { id: 'T1', what: 'a', outcome: 'done', awaits: { kind: 'images' } } }),
            entry('2026-11-21T10:00:00Z', { task: { id: 'T2', what: 'b', outcome: 'waiting', awaits: { kind: 'answer' } } }),
            entry('2026-11-21T11:00:00Z', { task: { id: 'T3', what: 'c', outcome: 'waiting', awaits: { kind: 'browser' } } }),
        ])] }) as Diary;
        expect(d.days[0].entries.map(e => e.task?.awaits)).toEqual([undefined, undefined, { kind: 'browser' }]);
    });

    it('an older research: none of the new fields (sources and stories undefined, not empty)', () => {
        const d = readDiary({ from: '2026-11-21', to: '2026-11-21', days: [day('2026-11-21', [entry('2026-11-21T09:00:00Z', {
            task: { id: 'T7', what: 'Ask', outcome: 'waiting' },
            facts: [{ owner: 'F0001', name: 'A & B', fact: { kind: 'MARR' } }],
        })])] }) as Diary;
        const e = d.days[0].entries[0];
        expect('sources' in e || 'stories' in e || 'brief' in d || 'sources' in d.days[0]).toBe(false);
        expect(e.task).toEqual({ id: 'T7', what: 'Ask', outcome: 'waiting' });
        expect('partners' in e.facts[0] || 'where' in e.facts[0]).toBe(false);
    });
});

describe('a period in one read (D1, diary.range)', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('asks from–to (to: the day asked), brief; never days with from', () => {
        expect(diaryQuery({ from: '2026-09-01', day: '2026-11-30', brief: true, lang: 'cs' }).toString()).toBe('from=2026-09-01&to=2026-11-30&brief=1&lang=cs');
        expect(diaryQuery({ from: '2026-11-01', days: 7 }).toString()).toBe('from=2026-11-01');
        expect(diaryQuery({ day: '2026-11-30', days: 7 }).toString()).toBe('day=2026-11-30&days=7');
    });

    it('the own window\'s query: from and brief checked', () => {
        expect(readDiaryQuery({ from: '2026-09-01', day: '2026-11-30', brief: true })).toEqual({ from: '2026-09-01', day: '2026-11-30', brief: true });
        expect(readDiaryQuery({ from: '2026-02-30' })).toBeNull();
        expect(readDiaryQuery({ from: '2026-09-01', days: 7 })).toBeNull();
        expect(readDiaryQuery({ brief: 'yes' })).toBeNull();
        expect(readDiaryResult({ ok: false, code: 'range' })).toEqual({ ok: false, code: 'range' });
    });

    it('400 diary.range: said as range (read by days again); another 400: failed', async () => {
        let code = 'diary.range';
        vi.stubGlobal('fetch', vi.fn(async () => ({ status: 400, json: async () => ({ code }) }) as unknown as Response));
        expect(await fetchDiary(BASE, { from: '2026-08-01', day: '2026-11-30' })).toEqual({ ok: false, code: 'range' });
        code = 'other';
        expect(await fetchDiary(BASE, { from: '2026-08-01', day: '2026-11-30' })).toEqual({ ok: false, code: 'failed' });
    });
});

describe('diaryText: the research\'s text without its ids', () => {
    it('drops [X0001] and bare record numbers, keeps years and ordinary words', () => {
        expect(diaryText('Jan Novák [P0001] was baptised (T12) in 1850; see N3.')).toBe('Jan Novák was baptised in 1850; see.');
        expect(diaryText('Anna [I-12] and Marie in S0042 and G2 line')).toBe('Anna and Marie in and G2 line');
        expect(diaryText('Matriky 1840–1860, snímek 12')).toBe('Matriky 1840–1860, snímek 12');
        expect(diaryText(42)).toBe('');
    });
});

describe('diaryDayLabel: a day as the diary names it (fixed clock)', () => {
    const words = { today: 'Today', yesterday: 'Yesterday' };
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-21T10:30:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('Today and Yesterday by the research\'s today', () => {
        expect(diaryDayLabel('2026-11-21', '2026-11-21', 'en', words)).toBe('Today');
        expect(diaryDayLabel('2026-11-20', '2026-11-21', 'en', words)).toBe('Yesterday');
        // The research's today, not this device's.
        expect(diaryDayLabel('2026-11-21', '2026-11-22', 'en', words)).toBe('Yesterday');
    });

    it('the weekday and the date in each language; the year only when it is another year', () => {
        expect(diaryDayLabel('2026-11-15', '2026-11-21', 'en', words)).toBe('Sun 15 Nov');
        expect(diaryDayLabel('2026-11-15', '2026-11-21', 'cs', words)).toBe('ne 15. 11.');
        expect(diaryDayLabel('2026-11-15', '2026-11-21', 'de', words)).toBe('So., 15.11.');
        expect(diaryDayLabel('2026-11-15', '2026-11-21', 'pl', words)).toBe('niedz., 15.11');
        expect(diaryDayLabel('2025-12-30', '2026-01-02', 'en', words)).toBe('Tue, 30 Dec 2025');
        expect(diaryDayLabel('2025-12-30', '2026-01-02', 'cs', words)).toBe('út 30. 12. 2025');
    });
});

describe('queries', () => {
    it('diaryQuery writes only valid parts', () => {
        expect(diaryQuery({ day: '2026-11-21', days: 31, line: 'G2', lang: 'cs' }).toString()).toBe('day=2026-11-21&days=31&line=G2&lang=cs');
        expect(diaryQuery({ day: 'x', days: 1, line: 'P1', lang: 'czech' }).toString()).toBe('');
        expect(diaryQuery({ days: 99 }).get('days')).toBe('31');
    });

    it('readDiaryQuery and readDiaryResult check what the own window and the main window send', () => {
        expect(readDiaryQuery({ day: '2026-11-21', days: 31, line: 'G2', lang: 'de' })).toEqual({ day: '2026-11-21', days: 31, line: 'G2', lang: 'de' });
        expect(readDiaryQuery({})).toEqual({});
        expect(readDiaryQuery({ days: 32 })).toBeNull();
        expect(readDiaryQuery({ day: '2026-13-01' })).toBeNull();
        expect(readDiaryQuery('x')).toBeNull();
        expect(readDiaryResult({ ok: false, code: 'busy' })).toEqual({ ok: false, code: 'busy' });
        expect(readDiaryResult({ ok: false, code: 'weird' })).toEqual({ ok: false, code: 'failed' });
        expect(readDiaryResult({ ok: true, diary: { days: [], from: '2026-11-21', to: '2026-11-21' } })).toMatchObject({ ok: true });
        expect(readDiaryResult({ ok: true, diary: null })).toEqual({ ok: false, code: 'failed' });
    });
});

describe('diaryOffered (K2.3)', () => {
    const on = { features: ['diary'], ended: false, lostSince: null };
    it('only a running research with the feature and an agent', () => {
        expect(diaryOffered(on, false)).toBe(true);
        expect(diaryOffered(on, true)).toBe(false);
        expect(diaryOffered({ ...on, features: ['queue.search'] }, false)).toBe(false);
        expect(diaryOffered({ ...on, features: null }, false)).toBe(false);
        expect(diaryOffered({ ...on, ended: true }, false)).toBe(false);
        expect(diaryOffered({ ...on, lostSince: 5 }, false)).toBe(false);
        expect(diaryOffered(null, false)).toBe(false);
    });
});

describe('stepping over the days with work', () => {
    const diary = (from: string, to: string, days: string[], last?: string): Diary =>
        ({ from, to, days: days.map(d => readDiary({ from: d, to: d, days: [day(d)] })!.days[0]), ...(last ? { last } : {}) });

    it('‹ asks 31 days back once, then goes over the known days; none before the oldest', () => {
        const nav = newDiaryNav('2026-11-21');
        noteDiaryNav(nav, diary('2026-11-21', '2026-11-21', ['2026-11-21']));
        expect(diaryPrevStep(nav, '2026-11-21')).toEqual({ ask: { day: '2026-11-20', days: DIARY_DAYS_MAX } });
        noteDiaryNav(nav, diary('2026-10-21', '2026-11-20', ['2026-11-18', '2026-11-02']));
        expect(diaryPrevStep(nav, '2026-11-21')).toEqual({ go: '2026-11-18' });
        expect(diaryPrevStep(nav, '2026-11-18')).toEqual({ go: '2026-11-02' });
        expect(diaryPrevStep(nav, '2026-11-02')).toEqual({ ask: { day: '2026-10-20', days: DIARY_DAYS_MAX } });
        // Nothing older at all.
        noteDiaryNav(nav, diary('2026-09-20', '2026-10-20', []));
        expect(diaryPrevStep(nav, '2026-11-02')).toEqual({ none: true });
        expect(diaryHasPrev(nav, '2026-11-02')).toBe(false);
    });

    it('an empty range with `last` jumps straight to it', () => {
        const nav = newDiaryNav('2026-11-21');
        noteDiaryNav(nav, diary('2026-10-21', '2026-11-20', [], '2026-08-03'));
        expect(diaryPrevStep(nav, '2026-11-21')).toEqual({ go: '2026-08-03' });
    });

    it('› goes to the next known day, else asks ahead, else today; none on today', () => {
        const nav = newDiaryNav('2026-11-21');
        noteDiaryNav(nav, diary('2026-10-21', '2026-11-20', ['2026-11-18', '2026-11-02']));
        expect(diaryNextStep(nav, '2026-11-02')).toEqual({ go: '2026-11-18' });
        expect(diaryNextStep(nav, '2026-11-18')).toEqual({ go: '2026-11-21' });
        expect(diaryNextStep(nav, '2026-11-21')).toEqual({ none: true });
        expect(diaryNextStep(nav, '2026-09-01')).toEqual({ ask: { day: '2026-10-02', days: DIARY_DAYS_MAX } });
    });
});

describe('the days read while the overview is open', () => {
    let calls: string[];
    let answer: (url: URL) => { status: number; body: unknown };
    const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

    beforeEach(() => {
        resetDiary();
        calls = [];
        vi.stubGlobal('fetch', vi.fn(async (u: string) => {
            const url = new URL(u);
            calls.push(`${url.pathname.replace('/tok', '')}?${[...url.searchParams].filter(([k]) => k !== 'app').map(([k, v]) => `${k}=${v}`).join('&')}`);
            const a = answer(url);
            return { status: a.status, json: async () => a.body } as Response;
        }));
    });
    afterEach(() => {
        onDiaryChange(null);
        resetDiary();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('today first (the research\'s today from the answer), a day without work says the last one', async () => {
        answer = (url) => url.searchParams.get('day')
            ? { status: 200, body: { from: '2026-11-19', to: '2026-11-19', days: [], last: '2026-11-15' } }
            : { status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: [day('2026-11-21', [entry('2026-11-21T09:00:00Z')])] } };
        const seen = vi.fn();
        onDiaryChange(seen);
        let v = diaryShown(BASE, 'cs');
        expect(v.loading).toBe(true);
        await flush();
        expect(seen).toHaveBeenCalled();
        v = diaryShown(BASE, 'cs');
        expect(calls).toEqual(['/diary?lang=cs']);
        expect(v).toMatchObject({ today: '2026-11-21', isToday: true, loading: false, error: null, next: false, prev: true });
        expect(v.data?.entries).toHaveLength(1);
        diaryGo('2026-11-19');
        await flush();
        v = diaryShown(BASE, 'cs');
        expect(v).toMatchObject({ day: '2026-11-19', isToday: false, data: null, last: '2026-11-15', next: true });
    });

    it('‹ asks the 31 days before, keeps the whole days of all directions and goes to the newest', async () => {
        answer = (url) => {
            const d = url.searchParams.get('day');
            if (!d) return { status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: [day('2026-11-21', [entry('2026-11-21T09:00:00Z')])] } };
            return { status: 200, body: { from: shiftDay(d, -30), to: d, days: [day('2026-11-18', [entry('2026-11-18T09:00:00Z')])] } };
        };
        diaryShown(BASE, 'en');
        await flush();
        diaryStep('prev');
        await flush();
        const v = diaryShown(BASE, 'en');
        expect(calls).toEqual(['/diary?lang=en', '/diary?day=2026-11-20&days=31&lang=en']);
        expect(v).toMatchObject({ day: '2026-11-18', loading: false });
        expect(v.data?.day).toBe('2026-11-18');
    });

    it('a direction picked: ‹ asks with line=, then reads the whole day; a direction gone says so and shows all', async () => {
        answer = (url) => {
            const d = url.searchParams.get('day');
            if (url.searchParams.get('line') === 'G9') return { status: 404, body: { code: 'diary.line' } };
            if (!d) return { status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: [day('2026-11-21', [entry('2026-11-21T09:00:00Z')])] } };
            if (url.searchParams.get('days')) return { status: 200, body: { from: shiftDay(d, -30), to: d, line: { id: 'G2', name: 'A' }, days: [day('2026-11-10', [entry('2026-11-10T09:00:00Z')])] } };
            return { status: 200, body: { from: d, to: d, days: [day(d, [entry(`${d}T09:00:00Z`), entry(`${d}T11:00:00Z`)])] } };
        };
        diaryShown(BASE, 'en');
        await flush();
        setDiaryLine('G2');
        diaryStep('prev');
        await flush();
        await flush();
        let v = diaryShown(BASE, 'en');
        expect(calls).toEqual(['/diary?lang=en', '/diary?day=2026-11-20&days=31&line=G2&lang=en', '/diary?day=2026-11-10&lang=en']);
        await flush();
        v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ day: '2026-11-10', line: 'G2' });
        expect(v.data?.entries).toHaveLength(2);
        setDiaryLine('G9');
        diaryStep('prev');
        await flush();
        await flush();
        v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ lineGone: true, line: null });
    });

    it('a failed read says so; Try again reads the same day; a busy research is said as busy', async () => {
        let fail = true;
        answer = () => (fail ? { status: 500, body: null } : { status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: [] } });
        diaryShown(BASE, 'en');
        await flush();
        expect(diaryShown(BASE, 'en')).toMatchObject({ error: 'failed', loading: false });
        fail = false;
        retryDiary();
        await flush();
        expect(diaryShown(BASE, 'en')).toMatchObject({ error: null, data: null, last: null, prev: false });
        expect(calls).toHaveLength(2);
        resetDiary();
        answer = () => ({ status: 503, body: null });
        diaryShown(BASE, 'en');
        await flush();
        expect(diaryShown(BASE, 'en').error).toBe('busy');
    });

    it('while following, a change reads today again once after a moment, keeping what is shown', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-21T10:30:00Z'));
        let n = 1;
        answer = () => ({ status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: [day('2026-11-21', Array.from({ length: n }, (_, i) => entry(`2026-11-21T0${i}:00:00Z`)))] } });
        diaryShown(BASE, 'en');
        await flush();
        noteDiaryLive('a');
        n = 3;
        noteDiaryLive('b');
        noteDiaryLive('c');
        expect(diaryShown(BASE, 'en').data?.entries).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(DIARY_REFRESH_MS + 10);
        await flush();
        const v = diaryShown(BASE, 'en');
        expect(calls).toEqual(['/diary?lang=en', '/diary?lang=en']);
        expect(v.loading).toBe(false);
        expect(v.data?.entries).toHaveLength(3);
    });

    it('without following (the overview opened before the work): a change heard through the bridge reads today again (spec 145 T11)', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-21T10:30:00Z'));
        let n = 0;
        answer = () => ({ status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: n ? [day('2026-11-21', Array.from({ length: n }, (_, i) => entry(`2026-11-21T0${i}:00:00Z`)))] : [] } });
        diaryShown(BASE, 'en');
        await flush();
        expect(diaryShown(BASE, 'en').data).toBeNull();
        // The research's status as the overview without following has it, before and after the work.
        const before = { headAt: '2026-11-21T03:00:00Z', changes: [], working: [] };
        noteDiaryLive(diaryLiveSig(before, 'bridge'));
        n = 2;
        const after = { headAt: '2026-11-21T04:04:00Z', changes: [{ at: '2026-11-21T04:04:00Z' }], working: [{}] };
        noteDiaryLive(diaryLiveSig(after, 'bridge'));
        noteDiaryLive(diaryLiveSig({ ...after, working: [] }, 'bridge'));
        await vi.advanceTimersByTimeAsync(DIARY_REFRESH_MS + 10);
        await flush();
        expect(calls).toEqual(['/diary?lang=en', '/diary?lang=en']);
        expect(diaryShown(BASE, 'en').data?.entries).toHaveLength(2);
        // Only the tree (no bridge): nothing to hear, nothing read.
        expect(diaryLiveSig(after, 'tree')).toBe('');
        expect(diaryLiveSig(after, 'live')).toBe(diaryLiveSig(after, 'bridge'));
    });

    it('another language reads the days anew (the sentences are in it)', async () => {
        answer = () => ({ status: 200, body: { from: '2026-11-21', to: '2026-11-21', days: [] } });
        diaryShown(BASE, 'en');
        await flush();
        diaryShown(BASE, 'de');
        await flush();
        expect(calls).toEqual(['/diary?lang=en', '/diary?lang=de']);
    });

    /** A bridge answering back from `day` (or from–to): the days of `work` in that range, `last` when none. */
    const periodAnswer = (work: string[]) => (url: URL) => {
        const q = url.searchParams;
        const to = q.get('to') ?? q.get('day') ?? '2026-11-21';
        const from = q.get('from') ?? shiftDay(to, -(Number(q.get('days') ?? 1) - 1));
        const inside = work.filter(d => d >= from && d <= to).sort().reverse();
        const last = work.filter(d => d < from).sort().reverse()[0];
        return { status: 200, body: { from, to, days: inside.map(d => day(d, [entry(`${d}T09:00:00Z`), entry(`${d}T14:00:00Z`)])), ...(inside.length ? {} : last ? { last } : {}) } };
    };

    it('a week reads its 7 days at once, a month 30; days read are not read again; ‹ › move the period (spec 142 §19)', async () => {
        answer = periodAnswer(['2026-11-21', '2026-11-18', '2026-11-02', '2026-10-01']);
        diaryShown(BASE, 'en');
        await flush();
        setDiaryPeriod({ kind: 'week', end: '' });
        let v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ loading: true, from: '2026-11-15', to: '2026-11-21', n: 7, tooLong: 0 });
        await flush();
        v = diaryShown(BASE, 'en');
        expect(calls).toEqual(['/diary?lang=en', '/diary?day=2026-11-21&days=7&lang=en']);
        expect(v.days?.map(d => d.day)).toEqual(['2026-11-21', '2026-11-18']);
        expect(v).toMatchObject({ loading: false, isToday: true, next: false, prev: true, period: { kind: 'week', end: '' } });
        setDiaryPeriod({ kind: 'month', end: '' });
        await flush();
        v = diaryShown(BASE, 'en');
        expect(calls[2]).toBe('/diary?day=2026-11-21&days=30&lang=en');
        expect(v.days?.map(d => d.day)).toEqual(['2026-11-21', '2026-11-18', '2026-11-02']);
        // Back to the week: every day known, nothing read.
        setDiaryPeriod({ kind: 'week', end: '' });
        diaryShown(BASE, 'en');
        await flush();
        expect(calls).toHaveLength(3);
        diaryShiftPeriod('prev');
        v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ from: '2026-11-08', to: '2026-11-14', isToday: false, next: true });
        expect(v.days).toEqual([]);
        expect(calls).toHaveLength(3);
        diaryShiftPeriod('next');
        expect(diaryPeriod()).toEqual({ kind: 'week', end: '' });
        // A day goes back to days.
        setDiaryPeriod({ kind: 'day', end: '2026-11-18' });
        v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ day: '2026-11-18', n: 1, period: { kind: 'day', end: '2026-11-18' } });
        expect(v.days?.map(d => d.day)).toEqual(['2026-11-18']);
    });

    it('from–to of 40 days reads 31 and 9 one after another; with diary.range in one read; over 92 days nothing', async () => {
        answer = periodAnswer(['2026-11-21', '2026-10-20']);
        diaryShown(BASE, 'en');
        await flush();
        setDiaryPeriod({ kind: 'range', end: '2026-11-20', from: '2026-10-12' });
        diaryShown(BASE, 'en');
        await flush();
        await flush();
        let v = diaryShown(BASE, 'en');
        expect(calls.slice(1)).toEqual(['/diary?day=2026-11-20&days=31&lang=en', '/diary?day=2026-10-20&days=9&lang=en']);
        expect(v).toMatchObject({ n: 40, loading: false });
        expect(v.days?.map(d => d.day)).toEqual(['2026-10-20']);
        resetDiary();
        calls.length = 0;
        diaryShown(BASE, 'en', { range: true });
        await flush();
        setDiaryPeriod({ kind: 'range', end: '2026-11-20', from: '2026-10-12' });
        diaryShown(BASE, 'en', { range: true });
        await flush();
        expect(calls.slice(1)).toEqual(['/diary?from=2026-10-12&to=2026-11-20&lang=en']);
        calls.length = 0;
        setDiaryPeriod({ kind: 'range', end: '', from: '2026-08-01' });
        v = diaryShown(BASE, 'en', { range: true });
        await flush();
        expect(calls).toEqual([]);
        expect(v).toMatchObject({ tooLong: 113, loading: false, days: undefined });
    });

    it('a period without work says the last day with work before it; a failed read waits for Try again', async () => {
        answer = periodAnswer(['2026-11-21', '2026-10-01']);
        diaryShown(BASE, 'en');
        await flush();
        setDiaryPeriod({ kind: 'range', end: '2026-11-10', from: '2026-11-05' });
        diaryShown(BASE, 'en');
        await flush();
        let v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ days: [], last: '2026-10-01' });
        answer = () => ({ status: 500, body: { ok: false } });
        setDiaryPeriod({ kind: 'week', end: '2026-11-04' });
        diaryShown(BASE, 'en');
        await flush();
        v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ error: 'failed', loading: false, days: undefined });
        const n = calls.length;
        diaryShown(BASE, 'en');
        await flush();
        expect(calls).toHaveLength(n);
        answer = periodAnswer(['2026-11-21', '2026-10-01']);
        retryDiary();
        await flush();
        expect(diaryShown(BASE, 'en')).toMatchObject({ error: null, days: [] });
    });

    it('since followed: from its day to today, without the sessions before its time; ‹ › none', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-21T15:00:00Z'));
        answer = periodAnswer(['2026-11-21', '2026-11-20', '2026-11-19']);
        diaryShown(BASE, 'en');
        await flush();
        const since = new Date(2026, 10, 20, 12, 0).toISOString();
        setDiaryPeriod({ kind: 'since', end: '', since });
        diaryShown(BASE, 'en');
        await flush();
        const v = diaryShown(BASE, 'en');
        expect(v).toMatchObject({ from: '2026-11-20', to: '2026-11-21', n: 2, prev: false, next: false });
        expect(v.days?.map(d => [d.day, d.entries.length])).toEqual([['2026-11-21', 2], ['2026-11-20', 1]]);
    });

    it('the period goes to the own window with its days and the days without work: nothing read there', async () => {
        answer = periodAnswer(['2026-11-21', '2026-11-18']);
        diaryShown(BASE, 'en');
        await flush();
        setDiaryPeriod({ kind: 'week', end: '' });
        diaryShown(BASE, 'en');
        await flush();
        const h = JSON.parse(JSON.stringify(diaryHandover()));
        expect(h.period).toEqual({ kind: 'week', end: '' });
        expect(h.noWork).toHaveLength(5);
        resetDiary();
        const read = vi.fn(async () => ({ ok: false as const, code: 'failed' as const }));
        setDiaryRemote({ read });
        expect(applyDiaryHandover(h)).toBe(true);
        const v = diaryShown('', 'en');
        expect(read).not.toHaveBeenCalled();
        expect(v.days?.map(d => d.day)).toEqual(['2026-11-21', '2026-11-18']);
        setDiaryRemote(null);
    });
});

describe('what this device knows of a research\'s diary', () => {
    beforeEach(() => {
        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('kept by the last status, case aside', () => {
        expect(diaryKnown('R-ABC')).toBe(false);
        noteDiaryKnown('R-ABC', true);
        expect(diaryKnown('r-abc')).toBe(true);
        noteDiaryKnown('r-abc', false);
        expect(diaryKnown('R-ABC')).toBe(false);
    });
});
