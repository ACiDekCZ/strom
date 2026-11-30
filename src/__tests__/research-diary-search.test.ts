/**
 * The Diary's search in the whole research (spec 142 §21, D3): the answers checked, the paths asked, the search
 * asked at once by its button and after a pause of typing, the own window's action, and the marks of several words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    WHOLE_SEARCH_PAUSE_MS, askWholeSearch, fetchWholeSearch, onWholeSearchChange, readDiaryMatches, readWholeResult, resetWholeSearch,
    setWholeSearchRemote, wholeQueryOk, wholeSearchPath, wholeSearchShown,
} from '../research-diary-search';
import { readOverviewAction } from '../windows/overview-window';
import { highlightHtml } from '../ui/table-view/table-filter';
import { foldSearch2 } from '../section-search-match';

const BASE = 'http://127.0.0.1:4711/tok';

function answer(status: number, body: unknown): Response {
    return { status, ok: status >= 200 && status < 300, json: async () => body } as unknown as Response;
}

describe('the answer of /diary/search', () => {
    it('keeps the matches it can read, newest first as given, and says more', () => {
        const r = readDiaryMatches({
            q: 'Vranov', more: true,
            matches: [
                { day: '2026-11-28', entry: 'N12', at: '2026-11-28T10:00:00Z', kind: 'fact', id: 'E4', text: 'Ottilie Melichárková born 1871 in Dolní Vranov',
                    who: { id: 'P12', name: 'Ottilie Melichárková' } },
                { day: '2026-11-20', entry: 'N9', at: '2026-11-20T09:00:00Z', kind: 'person', id: 'P13', text: 'Tomas Melichárek' },
                { day: 'yesterday', kind: 'fact', text: 'no day' },
                { day: '2026-11-19', kind: 'other', text: 'unknown kind' },
                { day: '2026-11-18', kind: 'task', text: '' },
            ],
        });
        expect(r?.more).toBe(true);
        expect(r?.matches.map(m => m.kind)).toEqual(['fact', 'person']);
        expect(r?.matches[0].who?.name).toBe('Ottilie Melichárková');
        expect(r?.matches[0].day).toBe('2026-11-28');
    });

    it('takes at most 50 and no ids into the text', () => {
        const many = Array.from({ length: 70 }, (_, i) => ({ day: '2026-11-28', kind: 'task', text: `Search the parish T${100 + i} book` }));
        const r = readDiaryMatches({ q: 'x', matches: many });
        expect(r?.matches).toHaveLength(50);
        expect(r?.matches[0].text).toBe('Search the parish book');
    });

    it('is no answer without matches', () => {
        expect(readDiaryMatches({ q: 'x' })).toBeNull();
        expect(readDiaryMatches(null)).toBeNull();
    });
});

describe('the text searched and the path', () => {
    it('asks a text of 1–200 characters with a letter or digit; names two of them', () => {
        expect(wholeQueryOk('V', 'diary')).toBe(true);
        expect(wholeQueryOk('V', 'people')).toBe(false);
        expect(wholeQueryOk('Vr', 'people')).toBe(true);
        expect(wholeQueryOk('  ', 'diary')).toBe(false);
        expect(wholeQueryOk('–', 'diary')).toBe(false);
        expect(wholeQueryOk('a'.repeat(201), 'diary')).toBe(false);
    });

    it('asks /diary/search with the language, /people only the text', () => {
        expect(wholeSearchPath('diary', ' Dolní Vranov ', 'cs')).toBe('diary/search?q=Doln%C3%AD+Vranov&lang=cs');
        expect(wholeSearchPath('people', 'Talvanen', 'cs')).toBe('people?q=Talvanen');
    });
});

describe('fetchWholeSearch', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('reads the matches of the diary', async () => {
        const fetchMock = vi.fn(async () => answer(200, { q: 'Vranov', matches: [{ day: '2026-11-28', kind: 'search', text: 'Dolní Vranov parish' }] }));
        vi.stubGlobal('fetch', fetchMock);
        const r = await fetchWholeSearch(BASE, 'diary', 'Vranov', 'en');
        expect(r.ok && r.way === 'diary' && r.found.matches[0].text).toBe('Dolní Vranov parish');
        expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('/tok/diary/search?q=Vranov&lang=en');
    });

    it('says a text the bridge refuses (400 diary.q), a busy research and an archive without matches', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => answer(400, { code: 'diary.q' })));
        expect(await fetchWholeSearch(BASE, 'diary', 'Vranov', 'en')).toEqual({ ok: false, code: 'q' });
        vi.stubGlobal('fetch', vi.fn(async () => answer(503, {})));
        expect(await fetchWholeSearch(BASE, 'diary', 'Vranov', 'en')).toEqual({ ok: false, code: 'busy' });
        vi.stubGlobal('fetch', vi.fn(async () => answer(200, { q: 'Vranov', matches: [] })));
        const r = await fetchWholeSearch(BASE, 'diary', 'Vranov', 'en');
        expect(r.ok && r.way === 'diary' && r.found.matches).toEqual([]);
    });

    it('reads at most 8 names', async () => {
        const people = Array.from({ length: 12 }, (_, i) => ({ id: `P${i + 1}`, name: `Kaarlo Talvanen ${i}`, span: '1868–1931' }));
        vi.stubGlobal('fetch', vi.fn(async () => answer(200, { people })));
        const r = await fetchWholeSearch(BASE, 'people', 'Talvanen', 'en');
        expect(r.ok && r.way === 'people' && r.people).toHaveLength(8);
    });

    it('asks nothing for a text it would refuse', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        expect(await fetchWholeSearch(BASE, 'people', 'K', 'en')).toEqual({ ok: false, code: 'q' });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('the search shown', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-30T14:00:00Z'));
        fetchMock = vi.fn(async (url: string) => answer(200, { q: new URL(url).searchParams.get('q'), matches: [] }));
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => {
        resetWholeSearch();
        onWholeSearchChange(null);
        setWholeSearchRemote(null);
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('asks at once by the button, a new text only after a pause of typing, the same text never again', async () => {
        const heard = vi.fn();
        onWholeSearchChange(heard);
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vra', now: true });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.runAllTimersAsync();
        expect(heard).toHaveBeenCalledTimes(1);
        expect(wholeSearchShown()).toMatchObject({ q: 'Vra', loading: false, result: { ok: true } });
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vran', now: false });
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vrano', now: false });
        expect(wholeSearchShown()).toMatchObject({ q: 'Vrano', loading: true });
        await vi.advanceTimersByTimeAsync(WHOLE_SEARCH_PAUSE_MS - 50);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(100);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(String(fetchMock.mock.calls[1][0])).toContain('q=Vrano');
        await vi.runAllTimersAsync();
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vrano ', now: false });
        await vi.runAllTimersAsync();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('asks a failed search again only by Try again', async () => {
        fetchMock.mockImplementation(async () => answer(500, {}));
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vranov', now: true });
        await vi.runAllTimersAsync();
        expect(wholeSearchShown()?.result).toEqual({ ok: false, code: 'failed' });
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vranov', now: false });
        await vi.runAllTimersAsync();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        askWholeSearch({ base: BASE, lang: 'en', way: 'diary', q: 'Vranov', now: true, again: true });
        await vi.runAllTimersAsync();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('in the own window asks the main window, never a bridge', async () => {
        const search = vi.fn(async () => ({ ok: true as const, way: 'people' as const, people: [{ id: 'P3', name: 'Eetu Talvanen' }] }));
        setWholeSearchRemote({ search });
        askWholeSearch({ base: '', lang: 'cs', way: 'people', q: 'Talvanen', now: true });
        await vi.runAllTimersAsync();
        expect(search).toHaveBeenCalledWith('people', 'Talvanen', 'cs');
        expect(fetchMock).not.toHaveBeenCalled();
        expect(wholeSearchShown()?.result).toMatchObject({ ok: true, way: 'people' });
    });
});

describe('the own window', () => {
    it('takes a whole search as an action, checked', () => {
        expect(readOverviewAction('diary-search', { way: 'diary', q: 'Vranov', lang: 'cs' }))
            .toEqual({ action: 'diary-search', args: { way: 'diary', q: 'Vranov', lang: 'cs' } });
        expect(readOverviewAction('diary-search', { way: 'all', q: 'Vranov', lang: 'cs' })).toBeNull();
        expect(readOverviewAction('diary-search', { way: 'people', q: '', lang: 'cs' })).toBeNull();
        expect(readOverviewAction('diary-search', { way: 'people', q: 'x'.repeat(201), lang: 'cs' })).toBeNull();
    });

    it('reads the main window\'s answer', () => {
        expect(readWholeResult({ ok: true, way: 'diary', found: { q: 'a', matches: [{ day: '2026-11-28', kind: 'task', text: 'Parish book' }] } }))
            .toMatchObject({ ok: true, way: 'diary', found: { matches: [{ text: 'Parish book' }] } });
        expect(readWholeResult({ ok: false, code: 'q' })).toEqual({ ok: false, code: 'q' });
        expect(readWholeResult({ ok: false, code: 'weird' })).toEqual({ ok: false, code: 'failed' });
        expect(readWholeResult('x')).toEqual({ ok: false, code: 'failed' });
    });
});

describe('the marks of several words', () => {
    const fold = (ch: string): string => (/\s/.test(ch) ? ' ' : foldSearch2(ch));

    it('marks each word, overlapping ones as one, the letters kept', () => {
        expect(highlightHtml('Dolní Vranov, Melichárková', ['vranov', 'melich'], fold))
            .toBe('Dolní <mark class="tv-hit">Vranov</mark>, <mark class="tv-hit">Melich</mark>árková');
        expect(highlightHtml('Großhof', ['grossh', 'grosshof'], fold)).toBe('<mark class="tv-hit">Großhof</mark>');
        expect(highlightHtml('a < b', ['b'], fold)).toBe('a &lt; <mark class="tv-hit">b</mark>');
    });

    it('marks one word as before', () => {
        expect(highlightHtml('Ottilie Ottilie', 'ottilie')).toBe('<mark class="tv-hit">Ottilie</mark> <mark class="tv-hit">Ottilie</mark>');
    });
});
