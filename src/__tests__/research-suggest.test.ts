/**
 * Suggestions of new research directions (spec 183): what the bridge's
 * `/status.suggest` and `?closed=1` say is checked, the words made of their
 * numbers in the four languages, the name when the research gives none, and
 * `suggestion` sent with a new direction only to a research that knows it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import {
    DIRECTIONS_SUGGEST_FEATURE, SUGGEST_AGAIN_DAYS_DEFAULT, bulkRefusalStops, bulkSuggestions, dropSuggestionOfBranch, dropSuggestionOfWaiting,
    dropWaitingOfSuggestion, sanitizeClosedSuggestions, sanitizeSuggest, suggestAfterStatus, suggestionAria, suggestionEstimate, suggestionName,
    suggestionPeopleTitle, suggestionWhy, withoutSuggestion, type LineSuggestion, type LiveSuggest,
} from '../research-suggest.js';
import { sanitizeLiveStatus } from '../research-link.js';
import { createDirection, directionCreateSent, fetchClosedSuggestions, setSuggestion } from '../research-directions-write.js';
import { getStringsForLang, setLanguage, strings } from '../strings.js';
import { noteResearchWaiting, storedResearchWaiting } from '../research-device.js';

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
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 předek bez rodičů, generace\u00a04');
        expect(suggestionWhy(sg({ why: { ends: 4, gens: [5, 6] } }))).toBe('4 předci bez rodičů, generace\u00a05\u2060–\u20606');
        expect(suggestionWhy(sg({ why: { ends: 7, gens: [5, 7] } }))).toBe('7 předků bez rodičů, generace\u00a05\u2060–\u20607');
        expect(suggestionWhy(sg({ why: { ends: 3 } }))).toBe('3 předci bez rodičů');
        setLanguage('en');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 ancestor without parents, generation\u00a04');
        expect(suggestionWhy(sg({ why: { ends: 4, gens: [5, 6] } }))).toBe('4 ancestors without parents, generations\u00a05\u2060–\u20606');
        setLanguage('de');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 Vorfahr ohne Eltern, Generation\u00a04');
        expect(suggestionWhy(sg({ why: { ends: 4, gens: [5, 6] } }))).toBe('4 Vorfahren ohne Eltern, Generationen\u00a05\u2060–\u20606');
        setLanguage('pl');
        expect(suggestionWhy(sg({ why: { ends: 1, gens: [4, 4] } }))).toBe('1 przodek bez rodziców, pokolenie\u00a04');
        expect(suggestionWhy(sg({ why: { ends: 5, gens: [5, 6] } }))).toBe('5 przodków bez rodziców, pokolenia\u00a05\u2060–\u20606');
    });

    it('the range of generations never breaks, nor its word from it (N1 of 1213-app-185-183)', () => {
        for (const l of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(l);
            const why = suggestionWhy(sg({ why: { ends: 12, gens: [5, 9] } }));
            expect(why).toMatch(/\u00a05\u2060–\u20609$/);
            expect(why).not.toMatch(/ 5|5–9/);
        }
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
        expect(suggestionAria(sg(), 'Předci: Kateřina Hrubá')).toBe('Návrh linie předků, Předci: Kateřina Hrubá, 4 předci bez rodičů, generace\u00a05\u2060–\u20606');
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

describe('one proposal in two places (a grown branch)', () => {
    const held = (): LiveSuggest => sanitizeSuggest(SUGGEST)!;

    it('an answer in Awaiting action takes the branch suggestion away, nothing else', () => {
        const s: { suggest?: LiveSuggest } = { suggest: held() };
        expect(dropSuggestionOfWaiting(s, 'W-B-P0099')).toBe(false);
        expect(s.suggest!.items.map(x => x.id)).toEqual(['S-A-P0062', 'S-B-P0031']);
        expect(dropSuggestionOfWaiting(s, 'W-B-P0031')).toBe(true);
        expect(s.suggest!.items.map(x => x.id)).toEqual(['S-A-P0062']);
        // The print stays: the next status with the same rev keeps it gone.
        expect(s.suggest!.rev).toBe('0123456789ab');
        expect(dropSuggestionOfWaiting({}, 'W-B-P0031')).toBe(false);
    });

    it('a direction made from the branch otherwise takes its suggestion away too', () => {
        const s: { suggest?: LiveSuggest } = { suggest: held() };
        expect(dropSuggestionOfBranch(s, 'B-P0062')).toBe(false);
        expect(dropSuggestionOfBranch(s, 'B-P0031')).toBe(true);
        expect(s.suggest!.items.map(x => x.id)).toEqual(['S-A-P0062']);
    });

    it('a branch suggestion taken takes its item in Awaiting action away; open ends have none', () => {
        const s = { waiting: [{ id: 'W-B-P0031', kind: 'branch' }, { id: 'T0007', kind: 'question' }] };
        const [ends, branch] = held().items;
        expect(dropWaitingOfSuggestion(s, ends)).toBe(false);
        expect(s.waiting).toHaveLength(2);
        expect(dropWaitingOfSuggestion(s, branch)).toBe(true);
        expect(s.waiting.map(w => w.id)).toEqual(['T0007']);
        expect(dropWaitingOfSuggestion(s, branch)).toBe(false);
    });
});

describe('create all', () => {
    afterEach(() => setLanguage('en'));

    it('skips the one an active direction of the same person and kind already covers', () => {
        const items = sanitizeSuggest(SUGGEST)!.items;
        const dirs = [
            { id: 'G0001', name: 'Potomci: Alois Fíšek', state: 'active', focus: 'P0031', direction: 'descendants' },
            { id: 'G0002', name: 'Předci: Kateřina Hrubá', state: 'paused', focus: 'P0062', direction: 'ancestors' },
        ];
        const rows = bulkSuggestions(items, dirs);
        expect(rows.map(r => [r.sg.id, r.skip?.name ?? null])).toEqual([['S-A-P0062', null], ['S-B-P0031', 'Potomci: Alois Fíšek']]);
        // Another kind of the same person: not a duplicate.
        expect(bulkSuggestions(items, [{ ...dirs[0], direction: 'ancestors' }]).every(r => !r.skip)).toBe(true);
    });

    it('a refusal of the research as a whole stops the rest; a suggestion of its own goes on', () => {
        for (const c of ['archive', 'busy', 'network', 'held', 'locked', 'full', 'app-only', 'failed']) expect(bulkRefusalStops(c)).toBe(true);
        for (const c of ['person', 'bad-body', 'none', 'conflict', 'unknown', 'exists']) expect(bulkRefusalStops(c)).toBe(false);
    });

    it('the words of the dialog, the toast and the closed ones, declined', () => {
        setLanguage('cs');
        const L = () => strings.live;
        expect(L().sugAllWill(1)).toBe('Založí se 1 linie na konci pořadí:');
        expect(L().sugAllWill(3)).toBe('Založí se 3 linie na konci pořadí:');
        expect(L().sugAllWill(5)).toBe('Založí se 5 linií na konci pořadí:');
        expect(L().sugAllGo(1)).toBe('Založit 1 linii');
        expect(L().sugAllGo(3)).toBe('Založit 3 linie');
        expect(L().sugAllDone(3, 1)).toBe('Nové linie: 3 · na konci pořadí · přeskočeno: 1');
        expect(L().sugAllDone(2, 0)).toBe('Nové linie: 2 · na konci pořadí');
        expect(L().sugAllPartial(1)).toBe('Založena 1 linie. Tyto se nezaložily:');
        expect(L().sugAllPartial(2)).toBe('Založeny 2 linie. Tyto se nezaložily:');
        expect(L().sugAllPartial(5)).toBe('Založeno 5 linií. Tyto se nezaložily:');
        expect(L().sugClosedNote(30)).toContain('nejdřív za 30 dní a jen při velké změně větve');
        expect(L().sugClosedNote(1)).toContain('nejdřív za 1 den');
        setLanguage('en');
        expect(L().sugAllGo(1)).toBe('Create 1 direction');
        expect(L().sugAllDone(3, 1)).toBe('3 directions created · at the end of the order · 1 skipped');
        expect(L().sugClosedNote(30)).toContain('after 30 days at the earliest');
        setLanguage('de');
        expect(L().sugAllWill(1)).toBe('1 Richtung wird am Ende der Reihenfolge angelegt:');
        expect(L().sugAllWill(3)).toBe('3 Richtungen werden am Ende der Reihenfolge angelegt:');
        expect(L().sugClosedNote(1)).toContain('frühestens nach einem Tag');
        setLanguage('pl');
        expect(L().sugAllWill(1)).toBe('Na końcu kolejności zostanie założona 1 linia:');
        expect(L().sugAllWill(3)).toBe('Na końcu kolejności zostaną założone 3 linie:');
        expect(L().sugAllWill(5)).toBe('Na końcu kolejności zostanie założonych 5 linii:');
        expect(L().sugAllGo(1)).toBe('Załóż 1 linię');
        expect(L().sugAllPartial(2)).toBe('Założono 2 linie. Tych nie założono:');
    });

    it('come back by itself: what grew since closed, in German and Polish too', () => {
        setLanguage('de');
        expect(suggestionWhy(sg({ back: { at: '', by: 'ends', was: 2, now: 8 } }))).toBe('seit dem Schließen: +6 Vorfahren ohne Eltern');
        expect(suggestionWhy(sg({ back: { at: '', by: 'gen', was: 6, now: 7 } }))).toBe('seit dem Schließen: eine neue Generation (7.)');
        setLanguage('pl');
        expect(suggestionWhy(sg({ back: { at: '', by: 'tasks', was: 5, now: 12 } }))).toBe('od zamknięcia: dwa razy więcej zadań (12)');
        expect(suggestionWhy(sg({ back: { at: '', by: 'persons', was: 1, now: 6 } }))).toBe('od zamknięcia: +5 osób');
    });
});

describe('the changelog of 3.39.0 says what the closed note says', () => {
    // A closed suggestion comes back after 30 days at the earliest AND only on a big change (sugClosedNote), never "or".
    const cases: [string, string, string][] = [
        ['CHANGELOG.md', 'after 30 days at the earliest, and only when its branch changes a lot', 'or when its branch grows'],
        ['CHANGELOG.cs.md', 'nejdřív po 30 dnech a jen při velké změně větve', 'nebo když větev naroste'],
        ['CHANGELOG.de.md', 'frühestens nach 30 Tagen und nur bei einer großen Änderung im Zweig', 'oder wenn der Zweig wächst'],
        ['CHANGELOG.pl.md', 'najwcześniej po 30 dniach i tylko przy dużej zmianie w gałęzi', 'lub gdy gałąź urośnie'],
    ];
    for (const [file, said, never] of cases) {
        it(file, () => {
            const text = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
            expect(text).toContain(said);
            expect(text).not.toContain(never);
        });
    }
});

describe('a direction not created because it is there already: its Show button in every language (1214)', () => {
    it('the row\'s button comes from dirShowIt, translated, and the directions\' code has no Czech of its own', () => {
        const want = { cs: 'Ukázat ji', en: 'Show it', de: 'Anzeigen', pl: 'Pokaż ją' } as const;
        for (const [lang, text] of Object.entries(want)) {
            expect(getStringsForLang(lang as keyof typeof want).live.dirShowIt, lang).toBe(text);
        }
        for (const file of ['../ui/research-directions-ui.ts', '../ui/suggest-bulk-ui.ts', '../ui/direction-form-ui.ts']) {
            const code = readFileSync(new URL(file, import.meta.url), 'utf8');
            expect(code, file).toContain(file.includes('research-directions') ? 'strings.live.dirShowIt' : '');
            expect(code.match(/['"`]Ukázat/gu) ?? [], file).toEqual([]);
        }
    });
});

describe('the last known suggestions (spec 183 §7)', () => {
    const TREE = 'r-fiskovi';
    beforeEach(() => {
        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    it('kept with the waiting list and given back as said (a wrong suggestion left out)', () => {
        const said = sanitizeSuggest(SUGGEST)!;
        noteResearchWaiting(TREE, [], { features: [DIRECTIONS_SUGGEST_FEATURE], suggest: said });
        const stored = storedResearchWaiting(TREE)!;
        expect(stored.suggest).toEqual(said);
        expect(stored.suggest!.items.map(x => x.id)).toEqual(['S-A-P0062', 'S-B-P0031']);
        expect(stored.suggest!.closed).toBe(1);
    });

    it('an older research (no directions.suggest): nothing kept, nothing given back', () => {
        noteResearchWaiting(TREE, [], { features: [], suggest: sanitizeSuggest(SUGGEST)! });
        expect(storedResearchWaiting(TREE)!.suggest).toBeUndefined();
        noteResearchWaiting(TREE, [], { features: [DIRECTIONS_SUGGEST_FEATURE] });
        expect(storedResearchWaiting(TREE)!.suggest).toBeUndefined();
    });

    it('older than a week: nothing (as the waiting list)', () => {
        noteResearchWaiting(TREE, [], { features: [DIRECTIONS_SUGGEST_FEATURE], suggest: sanitizeSuggest(SUGGEST)! });
        expect(storedResearchWaiting(TREE, Date.now() + 8 * 24 * 3600_000)).toBeNull();
    });
});

describe('the overview\'s own window asks the main window (spec 183 §8)', () => {
    it('a suggestion\'s action by its id, the toggles by open, nothing else', async () => {
        const { readOverviewAction, OVERVIEW_ACTIONS_TO_MAIN } = await import('../windows/overview-window.js');
        expect(readOverviewAction('suggest-create', { suggestion: 'S-A-P0062' })).toEqual({ action: 'suggest-create', args: { suggestion: 'S-A-P0062' } });
        expect(readOverviewAction('suggest-close', { suggestion: '' })).toBeNull();
        expect(readOverviewAction('suggest-reopen', {})).toBeNull();
        expect(readOverviewAction('suggest-toggle', { open: true })).toEqual({ action: 'suggest-toggle', args: { open: true } });
        expect(readOverviewAction('suggest-closed-toggle', { open: 'yes' })).toBeNull();
        expect(readOverviewAction('suggest-all', {})).toEqual({ action: 'suggest-all' });
        // The form and the dialog open in the main window: it comes forward.
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('suggest-edit') && OVERVIEW_ACTIONS_TO_MAIN.has('suggest-all')).toBe(true);
        expect(OVERVIEW_ACTIONS_TO_MAIN.has('suggest-create')).toBe(false);
    });
});
