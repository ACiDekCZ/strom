/**
 * Now says since when the session at work works, not since its run began (1211, phone "working since 09:51" for a
 * run of ten hours): the research's `sessionSince` (`/status.working[]`, feature `working.sessionSince`; the
 * phone's glance as well) is the row's time, and the run's own start goes beside it with its sessions ("run since
 * 09:51 · 62 sessions"). An older research without the field: the run's start as before. On a fixed clock, in
 * four languages. Invented data.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { setLanguage, strings, type Language } from '../strings.js';
import { sanitizeWorking } from '../research-link.js';
import { sanitizeGlance, type DeviceGlanceNow } from '../device/device-research-data.js';
import { phoneNowMeta } from '../ui/phone-research-ui.js';
import { formatLiveClock } from '../live-time.js';

const NOW = Date.parse('2026-12-11T19:10:00Z');
const RUN_START = '2026-12-11T08:51:00Z';
const SESSION_START = '2026-12-11T18:58:00Z';

beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
});
afterAll(() => {
    vi.useRealTimers();
    setLanguage('en');
});

describe('the session\'s start as the research says it', () => {
    it('/status.working[].sessionSince: a time is read, anything else left out', () => {
        const row = { who: 'agent', task: 'Matrika Lhotka 1801–1830', since: RUN_START, run: 'run-14977', session: 'N1584' };
        const [a, b, c] = sanitizeWorking([{ ...row, sessionSince: SESSION_START }, row, { ...row, sessionSince: 'soon' }]);
        expect(a.since).toBe(RUN_START);
        expect(a.sessionSince).toBe(SESSION_START);
        expect(b).not.toHaveProperty('sessionSince');
        expect(c).not.toHaveProperty('sessionSince');
    });

    it('the glance: now[].sessionSince and runs[].sessions when said', () => {
        const tree = { id: '7c3e1f20-5a4b-4d6e-9f80-1a2b3c4d5e6f', name: 'Pokusníkovi', lang: 'cs' };
        const g = sanitizeGlance({
            tree, head: 'h1',
            now: [{ since: RUN_START, sessionSince: SESSION_START, line: 'G0002', way: 'up', run: 'run-14977' }, { since: RUN_START, sessionSince: 12 }],
            runs: [{ id: 'run-14977', line: 'G0002', way: 'up', since: RUN_START, state: 'working', sessions: 62 }, { id: 'run-2', since: RUN_START, sessions: -1 }],
        })!;
        expect(g.now[0].sessionSince).toBe(SESSION_START);
        expect(g.now[1]).not.toHaveProperty('sessionSince');
        expect(g.runs[0].sessions).toBe(62);
        expect(g.runs[1]).not.toHaveProperty('sessions');
    });
});

describe('a phone\'s row of Now', () => {
    const at = (o: Partial<DeviceGlanceNow> = {}): DeviceGlanceNow => ({ since: RUN_START, way: 'up', line: 'G0002', run: 'run-14977', ...o });

    it.each(['en', 'cs', 'de', 'pl'] as Language[])('%s: since the session, the run\'s start and sessions beside it; an older research as before', (lang) => {
        setLanguage(lang);
        const clock = (iso: string) => formatLiveClock(Date.parse(iso), NOW, lang);
        const r = strings.deviceResearch;
        expect(phoneNowMeta(at({ sessionSince: SESSION_START }), { stopping: false, lang, runSessions: 62 }))
            .toBe(`${r.nowSince(clock(SESSION_START))} · ${strings.live.runSince(clock(RUN_START), 62)}`);
        // The run's count not said: its start alone.
        expect(phoneNowMeta(at({ sessionSince: SESSION_START }), { stopping: false, lang }))
            .toBe(`${r.nowSince(clock(SESSION_START))} · ${strings.live.runSince(clock(RUN_START))}`);
        // An older research (no sessionSince), and a conversation (no run): one time.
        expect(phoneNowMeta(at(), { stopping: false, lang, runSessions: 62 })).toBe(r.nowSince(clock(RUN_START)));
        expect(phoneNowMeta(at({ run: undefined, since: SESSION_START, sessionSince: SESSION_START }), { stopping: false, lang })).toBe(r.nowSince(clock(SESSION_START)));
        // Paused between two sessions: as before.
        expect(phoneNowMeta(at({ sessionSince: SESSION_START, paused: { until: '2026-12-11T20:00:00Z' } }), { stopping: false, lang }))
            .toBe(r.nowPaused(clock('2026-12-11T20:00:00Z')));
    });

    it('the words of the run', () => {
        setLanguage('en');
        expect(strings.live.runSince('09:51', 62)).toBe('run since 09:51 · 62 sessions');
        expect(strings.live.runSince('09:51', 1)).toBe('run since 09:51 · 1 session');
        expect(strings.live.runSince('09:51')).toBe('run since 09:51');
        setLanguage('cs');
        expect(strings.live.runSince('09:51', 62)).toBe('běh od 09:51 · 62 sezení');
        setLanguage('de');
        expect(strings.live.runSince('09:51', 62)).toBe('Lauf seit 09:51 · 62 Sitzungen');
        setLanguage('pl');
        expect(strings.live.runSince('09:51', 62)).toBe('przebieg od 09:51 · 62 sesje');
        expect(strings.live.runSince('09:51', 5)).toBe('przebieg od 09:51 · 5 sesji');
    });
});
