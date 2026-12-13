/**
 * Suggestions of new research directions (spec 183): what the bridge's
 * `/status.suggest` and `?closed=1` say is checked, the words made of their
 * numbers in the four languages, the name when the research gives none, and
 * `suggestion` sent with a new direction only to a research that knows it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DIRECTIONS_SUGGEST_FEATURE, SUGGEST_AGAIN_DAYS_DEFAULT, sanitizeClosedSuggestions, sanitizeSuggest, suggestAfterStatus, suggestionAria,
    suggestionEstimate, suggestionName, suggestionPeopleTitle, suggestionWhy, withoutSuggestion, type LineSuggestion,
} from '../research-suggest.js';
import { sanitizeLiveStatus } from '../research-link.js';
import { createDirection, directionCreateSent, fetchClosedSuggestions, setSuggestion } from '../research-directions-write.js';
import { setLanguage } from '../strings.js';

const ENDS = {
    id: 'S-A-P0062', type: 'ends', person: 'P0062', direction: 'ancestors', name: 'Předci: Kateřina Hrubá',
    why: { ends: 4, gens: [5, 6] }, people: ['P0101', 'P0102', 'P0103', 'P0104'], estimate: { tasks: 6 },
};
const BRANCH = {
    id: 'S-B-P0031', type: 'branch', person: 'P0031', direction: 'descendants', name: 'Potomci: Alois Fíšek', branch: 'B-P0031',
    waiting: 'W-B-P0031', why: { tasks: 14, persons: 6, nearest: 'G0001' },
};
const SUGGEST = { at: '2026-12-13T10:00:00Z', head: 'abcdef1', rev: '0123456789ab', items: [ENDS, BRANCH], closed: 1, againDays: 30 };

const sg = (extra: Partial<LineSuggestion> = {}): LineSuggestion =>
    ({ id: 'S-A-P0062', type: 'ends', person: 'P0062', direction: 'ancestors', why: { ends: 4, gens: [5, 6] }, ...extra });

describe('sanitizeSuggest', () => {
    it('takes the research shape of both kinds', () => {
        const s = sanitizeSuggest(SUGGEST)!;
        expect(s).toMatchObject({ at: '2026-12-13T10:00:00Z', head: 'abcdef1', rev: '0123456789ab', closed: 1, againDays: 30 });
        expect(s.items).toEqual([
            { ...ENDS, why: { ends: 4, gens: [5, 6] } },
            { ...BRANCH },
        ]);
    });

    it('keeps at most 5, each once, in the research order', () => {
        const many = Array.from({ length: 8 }, (_, i) => ({ ...ENDS, id: `S-A-P00${10 + i}`, person: `P00${10 + i}` }));
        const s = sanitizeSuggest({ ...SUGGEST, items: [many[0], many[0], ...many.slice(1)] })!;
        expect(s.items.map(x => x.id)).toEqual(['S-A-P0010', 'S-A-P0011', 'S-A-P0012', 'S-A-P0013', 'S-A-P0014']);
    });

    it('leaves out an unknown kind, a direction it does not know, a key of another kind and a bad person', () => {
        const s = sanitizeSuggest({
            ...SUGGEST,
            items: [
                { ...ENDS, type: 'other' },
                { ...ENDS, direction: 'question' },
                { ...ENDS, type: 'branch' },
                { ...ENDS, person: 'X12' },
                { ...ENDS, id: 'S-C-P0062' },
                { ...ENDS, why: { gens: [5, 6] } },
                BRANCH,
            ],
        })!;
        expect(s.items.map(x => x.id)).toEqual(['S-B-P0031']);
    });

    it('a missing estimate stays missing; a bad back is left out; a good one kept', () => {
        const { estimate: _e, ...noEstimate } = ENDS;
        const s = sanitizeSuggest({
            ...SUGGEST,
            items: [
                { ...noEstimate, back: { at: '2026-11-01T10:00:00Z', by: 'ends', was: 2, now: 8 } },
                { ...BRANCH, back: { at: '2026-11-01T10:00:00Z', by: 'weird', was: 2, now: 8 } },
            ],
        })!;
        expect(s.items[0].estimate).toBeUndefined();
        expect(s.items[0].back).toEqual({ at: '2026-11-01T10:00:00Z', by: 'ends', was: 2, now: 8 });
        expect(s.items[1].back).toBeUndefined();
    });

    it('one generation, againDays out of range and no items', () => {
        const s = sanitizeSuggest({ ...SUGGEST, againDays: 900, items: [{ ...ENDS, why: { ends: 2, gens: [4] } }] })!;
        expect(s.items[0].why.gens).toEqual([4, 4]);
        expect(s.againDays).toBe(SUGGEST_AGAIN_DAYS_DEFAULT);
        expect(sanitizeSuggest({ at: 'x' })).toBeNull();
        expect(sanitizeSuggest(null)).toBeNull();
    });

    it('the status carries it only with directions.suggest', () => {
        const base = { tree: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', name: 'Fíškovi' }, head: 'abc1234', suggest: SUGGEST };
        expect(sanitizeLiveStatus(base)!.suggest).toBeUndefined();
        expect(sanitizeLiveStatus({ ...base, features: [DIRECTIONS_SUGGEST_FEATURE] })!.suggest?.items).toHaveLength(2);
    });

    it('closed ones: their numbers when closed, wrong ones left out', () => {
        const closed = sanitizeClosedSuggestions([
            { id: 'S-A-P0070', type: 'ends', person: 'P0070', direction: 'ancestors', name: 'Předci: Bohumil Svoboda', at: '2026-11-02T08:00:00Z', why: { ends: 2, gens: [4, 4] } },
            { id: 'S-B-P0031', type: 'branch', person: 'P0031', direction: 'descendants', at: '2026-11-03T08:00:00Z', why: { tasks: 5, persons: 2 } },
            { id: 'S-B-P0032', type: 'ends', person: 'P0032', direction: 'ancestors', at: '2026-11-03T08:00:00Z', why: { ends: 2 } },
        ]);
        expect(closed.map(c => c.id)).toEqual(['S-A-P0070', 'S-B-P0031']);
        expect(closed[1].name).toBeUndefined();
        expect(sanitizeClosedSuggestions('x')).toEqual([]);
    });

    it('the same print keeps what is held (a suggestion taken here stays gone); another takes the new', () => {
        const held = withoutSuggestion(sanitizeSuggest(SUGGEST)!, 'S-A-P0062');
        expect(held.items.map(x => x.id)).toEqual(['S-B-P0031']);
        expect(suggestAfterStatus(held, sanitizeSuggest(SUGGEST)!)).toBe(held);
        const other = sanitizeSuggest({ ...SUGGEST, rev: 'ffffffffffff' })!;
        expect(suggestAfterStatus(held, other)).toBe(other);
        expect(suggestAfterStatus(held, undefined)).toBeUndefined();
    });
});

describe('suggestion words', () => {
    afterEach(() => setLanguage('en'));

    it('a name without the research one: as the direction form names it', () => {
        setLanguage('cs');
        expect(suggestionName(sg(), 'Kateřina Hrubá')).toBe('Předci: Kateřina Hrubá');
        expect(suggestionName(sg({ direction: 'descendants' }), 'Alois Fíšek')).toBe('Potomci: Alois Fíšek');
        expect(suggestionName(sg({ name: 'Hrubí ze Smrkova' }), 'Kateřina Hrubá')).toBe('Hrubí ze Smrkova');
        setLanguage('en');
        expect(suggestionName(sg(), 'Kateřina Hrubá')).toBe('Ancestors: Kateřina Hrubá');
    });

    it('why of open ends in four languages, with the counts declined', () => {
        setLanguage('cs');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 předek bez rodičů, generace 4');
        expect(suggestionWhy(sg({ why: { ends: 4, gens: [5, 6] } }))).toBe('4 předci bez rodičů, generace 5–6');
        expect(suggestionWhy(sg({ why: { ends: 7, gens: [5, 7] } }))).toBe('7 předků bez rodičů, generace 5–7');
        expect(suggestionWhy(sg({ why: { ends: 3 } }))).toBe('3 předci bez rodičů');
        setLanguage('en');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 ancestor without parents, generation 4');
        expect(suggestionWhy(sg({ why: { ends: 4, gens: [5, 6] } }))).toBe('4 ancestors without parents, generations 5–6');
        setLanguage('de');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 Vorfahr ohne Eltern, Generation 4');
        expect(suggestionWhy(sg({ why: { ends: 4, gens: [5, 6] } }))).toBe('4 Vorfahren ohne Eltern, Generationen 5–6');
        setLanguage('pl');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 przodek bez rodziców, pokolenie 4');
        expect(suggestionWhy(sg({ why: { ends: 5, gens: [5, 6] } }))).toBe('5 przodków bez rodziców, pokolenia 5–6');
    });

    it('why of a grown branch and of one come back', () => {
        setLanguage('cs');
        const branch = sg({ id: 'S-B-P0031', type: 'branch', why: { tasks: 14, persons: 6 } });
        expect(suggestionWhy(branch)).toBe('větev mimo linie: 14 úkolů, +6 osob');
        expect(suggestionWhy({ ...branch, why: { tasks: 3, persons: 1 } })).toBe('větev mimo linie: 3 úkoly, +1 osoba');
        expect(suggestionWhy(sg({ back: { at: '', by: 'ends', was: 2, now: 8 } }))).toBe('od zavření +6 předků bez rodičů');
        expect(suggestionWhy(sg({ back: { at: '', by: 'gen', was: 6, now: 7 } }))).toBe('od zavření nová generace (7.)');
        expect(suggestionWhy({ ...branch, back: { at: '', by: 'tasks', was: 5, now: 12 } })).toBe('od zavření 2× víc úkolů (12)');
        expect(suggestionWhy({ ...branch, back: { at: '', by: 'persons', was: 2, now: 5 } })).toBe('od zavření +3 osoby');
        setLanguage('en');
        expect(suggestionWhy(branch)).toBe('branch outside the directions: 14 tasks, +6 people');
        expect(suggestionWhy(sg({ back: { at: '', by: 'ends', was: 2, now: 3 } }))).toBe('since closed: +1 ancestor without parents');
        setLanguage('de');
        expect(suggestionWhy(branch)).toBe('Zweig außerhalb der Richtungen: 14 Aufgaben, +6 Personen');
        setLanguage('pl');
        expect(suggestionWhy(branch)).toBe('gałąź poza liniami: 14 zadań, +6 osób');
    });

    it('the estimate only with the research one, never for a branch', () => {
        setLanguage('cs');
        expect(suggestionEstimate(sg({ estimate: { tasks: 1 } }))).toBe('asi 1 úkol');
        expect(suggestionEstimate(sg({ estimate: { tasks: 3 } }))).toBe('asi 3 úkoly');
        expect(suggestionEstimate(sg({ estimate: { tasks: 6 } }))).toBe('asi 6 úkolů');
        expect(suggestionEstimate(sg())).toBe('');
        expect(suggestionEstimate(sg({ type: 'branch', estimate: { tasks: 6 } }))).toBe('');
        setLanguage('en');
        expect(suggestionEstimate(sg({ estimate: { tasks: 6 } }))).toBe('about 6 tasks');
        setLanguage('de');
        expect(suggestionEstimate(sg({ estimate: { tasks: 1 } }))).toBe('etwa 1 Aufgabe');
        setLanguage('pl');
        expect(suggestionEstimate(sg({ estimate: { tasks: 6 } }))).toBe('około 6 zadań');
    });

    it('the reader hears kind, name and why; the title names the ancestors without parents', () => {
        setLanguage('cs');
        expect(suggestionAria(sg(), 'Předci: Kateřina Hrubá')).toBe('Návrh linie předků, Předci: Kateřina Hrubá, 4 předci bez rodičů, generace 5–6');
        const names: Record<string, string> = { P0101: 'Jan Hrubý', P0102: 'Anna Hrubá' };
        expect(suggestionPeopleTitle(sg({ people: ['P0101', 'P0102', 'P0999'] }), r => names[r] ?? '')).toBe('Bez rodičů: Jan Hrubý, Anna Hrubá a další 2');
        expect(suggestionPeopleTitle(sg(), r => names[r] ?? '')).toBe('');
    });
});

describe('suggestion writes', () => {
    const BASE = 'http://127.0.0.1:5996/tok';
    let calls: { url: string; init: RequestInit }[] = [];
    const reply = (status: number, body: unknown) => {
        globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
            calls.push({ url: String(url), init: init ?? {} });
            return new Response(JSON.stringify(body), { status });
        }) as typeof fetch;
    };
    const realFetch = globalThis.fetch;
    beforeEach(() => { calls = []; });
    afterEach(() => { globalThis.fetch = realFetch; });

    it('suggestion goes with a new direction only to a research with directions.suggest', async () => {
        const body = { person: 'P0062', direction: 'ancestors' as const, suggestion: 'S-A-P0062' };
        expect(directionCreateSent(body)).toEqual({ person: 'P0062', direction: 'ancestors' });
        expect(directionCreateSent(body, ['offLine.branches'])).toEqual({ person: 'P0062', direction: 'ancestors' });
        expect(directionCreateSent(body, [DIRECTIONS_SUGGEST_FEATURE])).toEqual({ person: 'P0062', direction: 'ancestors', suggestion: 'S-A-P0062' });
        expect(directionCreateSent({ ...body, suggestion: 'nonsense' }, [DIRECTIONS_SUGGEST_FEATURE])).toEqual({ person: 'P0062', direction: 'ancestors' });
        reply(200, { direction: { id: 'G0011', name: 'Předci: Kateřina Hrubá', state: 'active' }, head: 'abcdef1' });
        await createDirection(BASE, body, [DIRECTIONS_SUGGEST_FEATURE]);
        await createDirection(BASE, { ...body, name: 'x' });
        expect(JSON.parse(String(calls[0].init.body)).suggestion).toBe('S-A-P0062');
        expect(JSON.parse(String(calls[1].init.body)).suggestion).toBeUndefined();
    });

    it('close and reopen: POST with do, the suggestions after it; 404 suggest.none is none', async () => {
        reply(200, { suggest: { ...SUGGEST, items: [BRANCH] }, head: 'abcdef2', parent: 'abcdef1' });
        const r = await setSuggestion(BASE, 'S-A-P0062', 'close');
        expect(calls[0].url).toContain('/tok/directions/suggest/S-A-P0062');
        expect(JSON.parse(String(calls[0].init.body))).toEqual({ do: 'close' });
        expect(r.ok && r.suggest?.items.map(x => x.id)).toEqual(['S-B-P0031']);
        reply(404, { error: 'no suggestion', code: 'suggest.none' });
        expect(await setSuggestion(BASE, 'S-A-P0062', 'reopen')).toMatchObject({ ok: false, code: 'none', errorCode: 'suggest.none' });
        calls = [];
        expect((await setSuggestion(BASE, 'G0001', 'close')).ok).toBe(false);
        expect(calls).toHaveLength(0);
    });

    it('closed ones are read with ?closed=1', async () => {
        reply(200, { closed: [{ id: 'S-A-P0070', type: 'ends', person: 'P0070', direction: 'ancestors', at: '2026-11-02T08:00:00Z', why: { ends: 2, gens: [4, 4] } }], head: 'abcdef1' });
        const r = await fetchClosedSuggestions(BASE);
        expect(calls[0].url).toContain('/tok/directions/suggest?closed=1');
        expect(calls[0].init.method).toBe('GET');
        expect(r.ok && r.closed.map(c => c.id)).toEqual(['S-A-P0070']);
    });
});
