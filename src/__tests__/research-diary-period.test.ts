/**
 * The diary's periods (spec 142 §19): the days a period covers, how it is
 * read (1–3 reads of at most 31 days, nothing over 92), how it is named in
 * cs/en/de/pl, how ‹ › move it (never past today), "since last followed"
 * (sessions and changes before it left out) and the note of when a tree
 * was last followed on this device (200 trees, a damaged record). Fixed
 * clock away from midnight UTC; fictional data.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    DIARY_RANGE_MAX, changesInDays, changesSince, daysBetween, diaryDaySince, diaryDaysSince, diaryPeriodLabel, diaryRangeLabel,
    diaryTimeLabel, joinDiaries, periodDays, periodLast, periodReads, readDiaryPeriod, shiftDay, shiftPeriod, type Diary, type DiaryDay,
    type DiaryEntry, type DiaryPeriod, type DiaryQuery, type DiaryResult,
} from '../research-diary.js';
import { LAST_FOLLOWED_KEY, LAST_FOLLOWED_MAX, lastFollowed, noteLastFollowed } from '../live-last-followed.js';

const TODAY = '2026-11-30';

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T14:00:00Z'));
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('periodDays: the days a period covers', () => {
    it('a day, a week (7 days), a month (the last 30 days), from–to, since', () => {
        expect(periodDays({ kind: 'day', end: '' }, TODAY)).toEqual({ from: TODAY, to: TODAY, n: 1, days: [TODAY] });
        expect(periodDays({ kind: 'day', end: '2026-11-26' }, TODAY)).toMatchObject({ from: '2026-11-26', to: '2026-11-26', n: 1 });
        const week = periodDays({ kind: 'week', end: '' }, TODAY);
        expect(week).toMatchObject({ from: '2026-11-24', to: TODAY, n: 7 });
        expect(week.days).toEqual(['2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27', '2026-11-26', '2026-11-25', '2026-11-24']);
        // The last 30 days (day=end&days=30): 1. 11.–30. 11.
        expect(periodDays({ kind: 'month', end: '' }, TODAY)).toMatchObject({ from: '2026-11-01', to: TODAY, n: 30 });
        expect(periodDays({ kind: 'range', end: '2026-11-20', from: '2026-11-03' }, TODAY)).toMatchObject({ from: '2026-11-03', to: '2026-11-20', n: 18 });
        // Given back to front: turned round; never after today.
        expect(periodDays({ kind: 'range', end: '2026-11-03', from: '2026-11-20' }, TODAY)).toMatchObject({ from: '2026-11-03', to: '2026-11-20' });
        expect(periodDays({ kind: 'week', end: '2026-12-09' }, TODAY)).toMatchObject({ to: TODAY, n: 7 });
        const since = new Date(2026, 10, 27, 15, 40).toISOString();
        expect(periodDays({ kind: 'since', end: '', since }, TODAY)).toMatchObject({ from: '2026-11-27', to: TODAY, n: 4 });
    });

    it('daysBetween counts both ends', () => {
        expect(daysBetween('2026-11-30', '2026-11-30')).toBe(1);
        expect(daysBetween('2026-02-27', '2026-03-02')).toBe(4);
        expect(daysBetween('2026-12-01', '2026-11-30')).toBe(0);
    });
});

describe('periodReads: how a period is read', () => {
    const range = (n: number): DiaryPeriod => ({ kind: 'range', end: TODAY, from: shiftDay(TODAY, -(n - 1)) });

    it('a day: the day (today: no day asked)', () => {
        expect(periodReads({ kind: 'day', end: '' }, TODAY)).toEqual({ reads: [{}] });
        expect(periodReads({ kind: 'day', end: '2026-11-26' }, TODAY)).toEqual({ reads: [{ day: '2026-11-26' }] });
    });

    it('1, 7, 30 and 31 days: one read; 32 and 92: reads of 31 days back from the end; 93: too long', () => {
        expect(periodReads(range(1), TODAY)).toEqual({ reads: [{ day: TODAY, days: 1 }] });
        expect(periodReads({ kind: 'week', end: '' }, TODAY)).toEqual({ reads: [{ day: TODAY, days: 7 }] });
        expect(periodReads({ kind: 'month', end: '' }, TODAY)).toEqual({ reads: [{ day: TODAY, days: 30 }] });
        expect(periodReads(range(31), TODAY)).toEqual({ reads: [{ day: TODAY, days: 31 }] });
        expect(periodReads(range(32), TODAY)).toEqual({ reads: [{ day: TODAY, days: 31 }, { day: '2026-10-30', days: 1 }] });
        expect(periodReads(range(92), TODAY)).toEqual({
            reads: [{ day: TODAY, days: 31 }, { day: '2026-10-30', days: 31 }, { day: '2026-09-29', days: 30 }],
        });
        expect(periodReads(range(DIARY_RANGE_MAX + 1), TODAY)).toEqual({ tooLong: 93 });
    });

    it('a read whose days are all read already is left out', () => {
        const known = (d: string): boolean => d >= '2026-10-30';
        expect(periodReads(range(62), TODAY, known)).toEqual({ reads: [{ day: '2026-10-30', days: 31 }] });
        expect(periodReads({ kind: 'week', end: '' }, TODAY, () => true)).toEqual({ reads: [] });
    });

    it('since followed long ago is too long as from–to is; periodLast shows the last 92 days', () => {
        const since = new Date(2026, 5, 1, 10, 0).toISOString();
        const p: DiaryPeriod = { kind: 'since', end: '', since };
        expect(periodReads(p, TODAY)).toEqual({ tooLong: daysBetween('2026-06-01', TODAY) });
        const last = periodLast(p, TODAY);
        expect(periodDays(last, TODAY)).toMatchObject({ from: '2026-08-31', to: TODAY, n: 92 });
        expect('reads' in periodReads(last, TODAY)).toBe(true);
    });
});

describe('a period with diary.range (D1): one read, brief when asked, by days when refused', () => {
    const range = (n: number): DiaryPeriod => ({ kind: 'range', end: TODAY, from: shiftDay(TODAY, -(n - 1)) });
    const dayOf = (d: string): DiaryDay => ({ day: d, sessions: 1, tasksDone: 0, tasksParked: 0, persons: 0, facts: 0, summary: [], about: [], entries: [] });
    /** A bridge answering each read with each of its days having work. */
    const bridge = (refuse: boolean) => {
        const asked: DiaryQuery[] = [];
        const read = async (q: DiaryQuery): Promise<DiaryResult> => {
            asked.push(q);
            if (q.from && refuse) return { ok: false, code: 'range' };
            const to = q.day ?? TODAY;
            const from = q.from ?? shiftDay(to, -((q.days ?? 1) - 1));
            const days: DiaryDay[] = [];
            for (let d = to; d >= from; d = shiftDay(d, -1)) days.push(dayOf(d));
            return { ok: true, diary: { days, from, to, ...(q.brief ? { brief: true as const } : {}) } };
        };
        return { asked, read };
    };

    it('periodReads: one read from–to for 2 to 92 days, brief only when asked and for more than a day; a day as without it', () => {
        expect(periodReads(range(92), TODAY, undefined, { range: true })).toEqual({ reads: [{ from: '2026-08-31', day: TODAY }] });
        expect(periodReads(range(40), TODAY, undefined, { range: true, brief: true })).toEqual({ reads: [{ from: '2026-10-22', day: TODAY, brief: true }] });
        expect(periodReads(range(1), TODAY, undefined, { range: true, brief: true })).toEqual({ reads: [{ from: TODAY, day: TODAY }] });
        expect(periodReads({ kind: 'day', end: '2026-11-26' }, TODAY, undefined, { range: true })).toEqual({ reads: [{ day: '2026-11-26' }] });
        expect(periodReads(range(93), TODAY, undefined, { range: true })).toEqual({ tooLong: 93 });
        expect(periodReads(range(40), TODAY, () => true, { range: true })).toEqual({ reads: [] });
    });

    it('readDiaryPeriod: 92 days in one read with the feature, three reads of 31 days without it, the same days', async () => {
        const on = bridge(false);
        const a = await readDiaryPeriod(on.read, range(92), TODAY, { line: 'G2', lang: 'cs' }, { range: true });
        expect(on.asked).toEqual([{ from: '2026-08-31', day: TODAY, line: 'G2', lang: 'cs' }]);
        const off = bridge(false);
        const b = await readDiaryPeriod(off.read, range(92), TODAY, { lang: 'cs' });
        expect(off.asked.map(q => q.days)).toEqual([31, 31, 30]);
        if (!('ok' in a && a.ok) || !('ok' in b && b.ok)) throw new Error('not read');
        expect(a.diary.days.map(d => d.day)).toEqual(b.diary.days.map(d => d.day));
        expect(a.diary.days).toHaveLength(92);
        expect([a.diary.from, a.diary.to, a.byDays]).toEqual(['2026-08-31', TODAY, false]);
        expect([b.diary.from, b.diary.to]).toEqual(['2026-08-31', TODAY]);
    });

    it('refused (400 diary.range): read again by days, as without the feature', async () => {
        const br = bridge(true);
        const got = await readDiaryPeriod(br.read, range(40), TODAY, {}, { range: true, brief: true });
        expect(br.asked).toEqual([{ from: '2026-10-22', day: TODAY, brief: true }, { day: TODAY, days: 31 }, { day: '2026-10-30', days: 9 }]);
        expect('ok' in got && got.ok && got.byDays && got.diary.days.length).toBe(40);
    });

    it('a failed read fails the period; too long reads nothing', async () => {
        const read = async (): Promise<DiaryResult> => ({ ok: false, code: 'busy' });
        expect(await readDiaryPeriod(read, range(40), TODAY, {}, { range: true })).toEqual({ ok: false, code: 'busy' });
        expect(await readDiaryPeriod(read, range(100), TODAY)).toEqual({ tooLong: 100 });
    });

    it('joinDiaries: each day once, newest first, the whole span, the last day with work of the oldest read', () => {
        const x: Diary = { days: [dayOf('2026-11-30')], from: '2026-11-01', to: TODAY };
        const y: Diary = { days: [dayOf('2026-10-20'), dayOf('2026-11-01')], from: '2026-10-01', to: '2026-10-31' };
        expect(joinDiaries([x, y])).toMatchObject({ from: '2026-10-01', to: TODAY });
        expect(joinDiaries([x, y])?.days.map(d => d.day)).toEqual(['2026-11-30', '2026-11-01', '2026-10-20']);
        expect(joinDiaries([{ days: [], from: '2026-11-01', to: TODAY }, { days: [], from: '2026-10-01', to: '2026-10-31', last: '2026-09-02' }]))
            .toEqual({ days: [], from: '2026-10-01', to: TODAY, last: '2026-09-02' });
        expect(joinDiaries([])).toBeNull();
    });
});

describe('the names of a period', () => {
    it('one month, two months, another year, in cs, en, de and pl', () => {
        expect(diaryRangeLabel('2026-11-24', '2026-11-30', 'cs', TODAY)).toBe('24.–30. 11.');
        expect(diaryRangeLabel('2026-10-31', '2026-11-30', 'cs', TODAY)).toBe('31. 10.–30. 11.');
        expect(diaryRangeLabel('2025-12-28', '2026-01-03', 'cs', TODAY)).toBe('28. 12. 2025–3. 1. 2026');
        expect(diaryRangeLabel('2025-11-24', '2025-11-30', 'cs', TODAY)).toBe('24.–30. 11. 2025');
        expect(diaryRangeLabel('2026-11-24', '2026-11-30', 'en', TODAY)).toBe('24–30 Nov');
        expect(diaryRangeLabel('2026-10-31', '2026-11-30', 'en', TODAY)).toBe('31 Oct – 30 Nov');
        expect(diaryRangeLabel('2025-12-28', '2026-01-03', 'en', TODAY)).toBe('28 Dec 2025 – 3 Jan 2026');
        expect(diaryRangeLabel('2026-11-24', '2026-11-30', 'de', TODAY)).toBe('24.–30.11.');
        expect(diaryRangeLabel('2026-10-31', '2026-11-30', 'de', TODAY)).toBe('31.10.–30.11.');
        expect(diaryRangeLabel('2025-12-28', '2026-01-03', 'de', TODAY)).toBe('28.12.2025–3.1.2026');
        expect(diaryRangeLabel('2026-11-24', '2026-11-30', 'pl', TODAY)).toBe('24–30.11');
        expect(diaryRangeLabel('2026-10-31', '2026-11-30', 'pl', TODAY)).toBe('31.10–30.11');
        expect(diaryRangeLabel('2025-12-28', '2026-01-03', 'pl', TODAY)).toBe('28.12.2025–3.01.2026');
    });

    it('a period named as its row and heading say it', () => {
        const words = { today: 'Dnes', yesterday: 'Včera', since: (d: string) => `od ${d}` };
        expect(diaryPeriodLabel({ kind: 'day', end: '' }, TODAY, 'cs', words)).toBe('Dnes');
        expect(diaryPeriodLabel({ kind: 'day', end: '2026-11-29' }, TODAY, 'cs', words)).toBe('Včera');
        expect(diaryPeriodLabel({ kind: 'week', end: '' }, TODAY, 'cs', words)).toBe('24.–30. 11.');
        expect(diaryPeriodLabel({ kind: 'month', end: '' }, TODAY, 'cs', words)).toBe('1.–30. 11.');
        expect(diaryPeriodLabel({ kind: 'month', end: '2026-11-29' }, TODAY, 'cs', words)).toBe('31. 10.–29. 11.');
        const since = new Date(2026, 10, 27, 15, 40).toISOString();
        expect(diaryPeriodLabel({ kind: 'since', end: '', since }, TODAY, 'cs', words)).toBe('od 27. 11. 15:40');
        expect(diaryTimeLabel(since, 'en', TODAY)).toBe('27 Nov 15:40');
        expect(diaryTimeLabel(since, 'de', TODAY)).toBe('27.11. 15:40');
        expect(diaryTimeLabel(since, 'pl', TODAY)).toBe('27.11 15:40');
        expect(diaryTimeLabel(new Date(2025, 10, 27, 9, 5).toISOString(), 'cs', TODAY)).toBe('27. 11. 2025 09:05');
    });
});

describe('shiftPeriod: ‹ and ›', () => {
    it('a week by 7 days, a month by 30, from–to by its length; › never past today', () => {
        expect(shiftPeriod({ kind: 'week', end: '' }, -1, TODAY)).toEqual({ kind: 'week', end: '2026-11-23' });
        expect(shiftPeriod({ kind: 'week', end: '' }, 1, TODAY)).toBeNull();
        expect(shiftPeriod({ kind: 'week', end: '2026-11-23' }, 1, TODAY)).toEqual({ kind: 'week', end: '' });
        // Less than a week back: › ends today.
        expect(shiftPeriod({ kind: 'week', end: '2026-11-27' }, 1, TODAY)).toEqual({ kind: 'week', end: '' });
        expect(shiftPeriod({ kind: 'month', end: '' }, -1, TODAY)).toEqual({ kind: 'month', end: '2026-10-31' });
        expect(shiftPeriod({ kind: 'range', end: '2026-11-20', from: '2026-11-11' }, -1, TODAY))
            .toEqual({ kind: 'range', end: '2026-11-10', from: '2026-11-01' });
        expect(shiftPeriod({ kind: 'range', end: '2026-11-20', from: '2026-11-11' }, 1, TODAY))
            .toEqual({ kind: 'range', end: '', from: '2026-11-21' });
    });

    it('a day steps over the days with work elsewhere; since followed does not move', () => {
        expect(shiftPeriod({ kind: 'day', end: '' }, -1, TODAY)).toBeNull();
        expect(shiftPeriod({ kind: 'since', end: '', since: '2026-11-27T10:00:00Z' }, -1, TODAY)).toBeNull();
    });
});

describe('since last followed: sessions and changes before it left out', () => {
    function entry(started: string, extra: Partial<DiaryEntry> = {}): DiaryEntry {
        return { id: `N${started}`, started, line: null, about: [], searches: [], searchCount: 0, persons: [], facts: [], interrupted: false, ...extra };
    }
    const day: DiaryDay = {
        day: '2026-11-27', sessions: 3, tasksDone: 2, tasksParked: 0, persons: 2, facts: 2, costUsd: 3, summary: ['Two found.'], about: [],
        entries: [
            entry('2026-11-27T09:00:00Z', { task: { id: 'T1', what: 'a', outcome: 'done' }, costUsd: 1, persons: [{ id: 'P0101', name: 'Žofie Zbořilová' }] }),
            entry('2026-11-27T16:00:00Z', {
                task: { id: 'T2', what: 'b', outcome: 'done' }, costUsd: 2, persons: [{ id: 'P0102', name: 'Kaarlo Talvanen' }],
                facts: [{ owner: 'P0102', name: 'Kaarlo Talvanen', kind: 'CHR' }, { owner: 'P0090', name: 'Ottilie Melichárková', kind: 'BIRT' }],
            }),
            entry('2026-11-27T17:00:00Z', { interrupted: true }),
        ],
    };

    it('a day without the sessions before: counted from the sessions kept, the same object for the same time', () => {
        const since = '2026-11-27T15:40:00Z';
        const d = diaryDaySince(day, since);
        expect(d.entries).toHaveLength(2);
        expect(d).toMatchObject({ sessions: 2, tasksDone: 1, persons: 1, facts: 2, costUsd: 2, costPartial: true, summary: [] });
        expect(diaryDaySince(day, since)).toBe(d);
        expect(diaryDaySince(day, '2026-11-27T08:00:00Z')).toBe(day);
        expect(diaryDaysSince([day], '2026-11-28T08:00:00Z')).toEqual([]);
    });

    it('changes before are left out; changes of the period by this device\'s date', () => {
        const changes = [{ at: '2026-11-27T15:00:00Z' }, { at: '2026-11-27T16:00:00Z' }, { at: '2026-11-29T12:00:00Z' }];
        expect(changesSince(changes, '2026-11-27T15:40:00Z')).toEqual(changes.slice(1));
        const local = [{ at: new Date(2026, 10, 23, 12).toISOString() }, { at: new Date(2026, 10, 24, 12).toISOString() }];
        expect(changesInDays(local, '2026-11-24', '2026-11-30')).toEqual(local.slice(1));
    });
});

describe('when the tree was last followed here', () => {
    function memoryStorage(): Storage {
        const m = new Map<string, string>();
        return {
            get length() { return m.size; },
            clear: () => m.clear(),
            getItem: k => m.get(k) ?? null,
            key: i => [...m.keys()][i] ?? null,
            removeItem: k => { m.delete(k); },
            setItem: (k, v) => { m.set(k, String(v)); },
        };
    }
    beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));

    it('noted and read per tree; never followed: null', () => {
        expect(lastFollowed('tree-1')).toBeNull();
        noteLastFollowed('tree-1');
        expect(lastFollowed('tree-1')).toBe('2026-11-30T14:00:00.000Z');
        noteLastFollowed('tree-2', '2026-11-29T10:00:00.000Z');
        expect(JSON.parse(localStorage.getItem(LAST_FOLLOWED_KEY) ?? '{}')).toEqual({
            'tree-1': '2026-11-30T14:00:00.000Z', 'tree-2': '2026-11-29T10:00:00.000Z',
        });
    });

    it('at most 200 trees: the oldest goes', () => {
        for (let i = 0; i < LAST_FOLLOWED_MAX; i++) noteLastFollowed(`tree-${i}`, new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString());
        noteLastFollowed('tree-new');
        const kept = JSON.parse(localStorage.getItem(LAST_FOLLOWED_KEY) ?? '{}') as Record<string, string>;
        expect(Object.keys(kept)).toHaveLength(LAST_FOLLOWED_MAX);
        expect(kept['tree-0']).toBeUndefined();
        expect(kept['tree-1']).toBeDefined();
        expect(lastFollowed('tree-new')).toBe('2026-11-30T14:00:00.000Z');
    });

    it('a damaged record reads as nothing and is written anew; a broken storage throws nothing', () => {
        localStorage.setItem(LAST_FOLLOWED_KEY, '{not json');
        expect(lastFollowed('tree-1')).toBeNull();
        noteLastFollowed('tree-1');
        expect(lastFollowed('tree-1')).toBe('2026-11-30T14:00:00.000Z');
        localStorage.setItem(LAST_FOLLOWED_KEY, JSON.stringify({ 'tree-1': 'yesterday', 'tree-2': 7, 'tree-3': '2026-11-28T08:00:00Z' }));
        expect(lastFollowed('tree-1')).toBeNull();
        expect(lastFollowed('tree-3')).toBe('2026-11-28T08:00:00Z');
        localStorage.setItem(LAST_FOLLOWED_KEY, '[1,2]');
        expect(lastFollowed('tree-3')).toBeNull();
        vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
        expect(lastFollowed('tree-1')).toBeNull();
        expect(() => noteLastFollowed('tree-1')).not.toThrow();
    });
});
