/**
 * "Sources for houses" (spec 209 K5.1, K5.2): the row's and the window's texts from `/status.houses.regions`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initLanguage, setLanguage, strings, type Language } from '../strings.js';
import type { LiveHouseRegion, LiveHouseRegions } from '../research-link.js';
import { regionDay, regionFree, regionLongState, regionShortState, regionsCostText, regionsPreselected, regionsRowStatus, regionsWaiting } from '../ui/houses-regions-view.js';

const NOW = new Date(2026, 11, 29, 12, 0, 0);
const region = (over: Partial<LiveHouseRegion> = {}): LiveHouseRegion => ({ key: 'cz-bohemia', name: 'Čechy', houses: 12, towns: 4, state: 'found', base: 'list', at: '2026-01-03', ...over });
const none = (key: string, name: string, base: 'list' | 'guide' = 'list'): LiveHouseRegion => ({ key, name, houses: 1, towns: 1, state: 'none', base });
const regions = (items: LiveHouseRegion[]): LiveHouseRegions => ({ rev: 'r1', items, unknown: { houses: 0, towns: 0 }, estimate: { minutes: 20, measured: false } });
const NB = '\u00a0';

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('navigator', { language: 'cs' });
    initLanguage('cs');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the row', () => {
    it('names up to three regions with their states, sums up from four on without the empty parts', () => {
        const three = [region(), none('cz-moravia', 'Morava'), none('de-saxony', 'Sasko')];
        expect(regionsRowStatus(regions(three), NOW)).toBe('Čechy zjištěno 3. 1. · Morava zatím výchozí · Sasko zatím výchozí');
        const four = [...three, { ...none('pl-galicia', 'Halič'), state: 'running' as const }];
        expect(regionsRowStatus(regions(four), NOW)).toBe('4 území: 1 zjištěno, 1 na řadě, 2 zatím výchozí');
        expect(regionsRowStatus(regions(four.map(r => ({ ...r, state: 'found' as const }))), NOW)).toBe('4 území: 4 zjištěno');
        expect(regionsRowStatus(regions([]), NOW)).toBe(strings.houses.regions.allUnknown);
    });

    it('says each state, being updated and an unfinished attempt too', () => {
        expect(regionShortState(region({ refreshing: true }), NOW)).toBe('zjištěno 3. 1., doplňuje se');
        expect(regionShortState(region({ state: 'queued' }), NOW)).toBe('ve frontě');
        expect(regionShortState(region({ state: 'running' }), NOW)).toBe('zjišťuje se');
        expect(regionShortState({ ...none('x', 'X'), failed: true }, NOW)).toBe('zatím výchozí, pokus se nedokončil');
        const dayless = region({ refreshing: true });
        delete dayless.at;
        expect(regionShortState(dayless, NOW)).toBe('zjištěno, doplňuje se');
    });
});

describe('the window', () => {
    it('says what applies until the sources are found and why a region cannot be asked for', () => {
        expect(regionLongState(none('x', 'X', 'list'), NOW)).toBe('zatím výchozí: základní seznam');
        expect(regionLongState({ ...none('x', 'X', 'guide'), failed: true }, NOW)).toBe('zatím výchozí: obecný návod · poslední pokus se nedokončil');
        expect(regionLongState(region({ state: 'queued' }), NOW)).toBe('ve frontě · podruhé zadat nejde');
        expect(regionLongState(region({ state: 'running' }), NOW)).toBe('právě se zjišťuje · podruhé zadat nejde');
    });

    it('ticks only the regions without sources; one queued, worked on or kept up cannot be asked for', () => {
        const items = [region(), none('a', 'A'), region({ key: 'q', state: 'queued' }), region({ key: 'r', state: 'running' }), region({ key: 'f', refreshing: true })];
        expect(regionsPreselected(items)).toEqual(['a']);
        expect(items.map(regionFree)).toEqual([true, true, false, false, false]);
    });

    it('the sum: time by the regions, the price only when measured, one task without "one per region"', () => {
        expect(regionsCostText(0, { minutes: 20, measured: false })).toBe('Nic není vybráno.');
        expect(regionsCostText(1, { minutes: 20, measured: false })).toBe(`1 úkol · asi 20${NB}min práce agenta · čerpá předplatné AI`);
        expect(regionsCostText(3, { minutes: 20, usd: 0.5, measured: false })).toBe(`3 úkoly, jeden na území · asi 60${NB}min práce agenta · čerpá předplatné AI`);
        expect(regionsCostText(3, { minutes: 20, usd: 0.5, measured: true })).toContain(`(≈${NB}1,5${NB}USD)`);
    });

    it('with house history off it does not say that houses are researched meanwhile', () => {
        const W = strings.houses.regions.w;
        expect(W.queue(1, true, 0)).toBe('Úkol půjde na začátek fronty výzkumu a počká na jeho další běh; hned se nic nespustí. Domy se mezitím zkoumají dál s dosavadními prameny.');
        expect(W.queue(2, false, 2)).toBe('Úkoly půjdou na začátek fronty výzkumu a počkají na jeho další běh; hned se nic nespustí.');
        expect(W.gone('Halič')).toBe('Mezitím už ve stromu není: Halič. Zbytek výběru zůstal.');
    });
});

describe('four languages', () => {
    const at = (lang: Language): void => { setLanguage(lang); };

    it('the houses of a region without sources wait for its task, those of one with them do not; both said when mixed', () => {
        const items = [region(), region({ key: 'f', failed: true }), none('a', 'A', 'list'), { ...none('b', 'B', 'guide'), failed: true as const }];
        const say = (...keys: string[]): string => strings.houses.regions.w.queue(keys.length, true, regionsWaiting(items, new Set(keys)));
        const own: Record<string, [string, string, string, string]> = {
            cs: ['Domy se mezitím zkoumají dál s dosavadními prameny.', 'Domy tohoto území počkají, až úkol doběhne.', 'Domy těchto území počkají, až úkoly doběhnou.',
                'Domy území se zjištěnými prameny se mezitím zkoumají dál; domy ostatních vybraných území počkají, až jejich úkol doběhne.'],
            en: ['Houses are meanwhile researched further with the current sources.', 'Houses of this region wait until the task is finished.', 'Houses of these regions wait until the tasks are finished.',
                'Houses of the regions with sources found are meanwhile researched further; houses of the other regions chosen wait until their task is finished.'],
            de: ['Die Häuser werden derweil mit den bisherigen Quellen weiter erforscht.', 'Die Häuser dieses Gebiets warten, bis der Auftrag fertig ist.', 'Die Häuser dieser Gebiete warten, bis die Aufträge fertig sind.',
                'Häuser in Gebieten mit ermittelten Quellen werden derweil weiter erforscht; Häuser der übrigen gewählten Gebiete warten, bis deren Auftrag fertig ist.'],
            pl: ['Domy są w tym czasie badane dalej z dotychczasowymi źródłami.', 'Domy tej krainy poczekają na zakończenie zadania.', 'Domy tych krain poczekają na zakończenie zadań.',
                'Domy krain z ustalonymi źródłami są w tym czasie badane dalej; domy pozostałych wybranych krain poczekają na zakończenie ich zadania.'],
        };
        for (const [lang, [found, one, more, mixed]] of Object.entries(own)) {
            at(lang as Language);
            for (const keys of [['cz-bohemia'], ['cz-bohemia', 'f']]) expect(say(...keys).endsWith(`. ${found}`), lang).toBe(true);
            expect(say('a').endsWith(`. ${one}`), lang).toBe(true);
            expect(say('a', 'b').endsWith(`. ${more}`), lang).toBe(true);
            expect(say('cz-bohemia', 'a', 'b').endsWith(`. ${mixed}`), lang).toBe(true);
        }
    });

    it('the day: the year only when it is not this one', () => {
        const days: Record<string, [string, string]> = {
            cs: ['3. 1.', '28. 12. 2025'], de: ['3. 1.', '28. 12. 2025'], pl: ['3.1.', '28.12.2025'], en: ['3 Jan', '28 Dec 2025'],
        };
        for (const [lang, [short, long]] of Object.entries(days)) {
            at(lang as Language);
            expect(regionDay('2026-01-03', NOW), lang).toBe(short);
            expect(regionDay('2025-12-28', NOW), lang).toBe(long);
        }
        expect(regionDay(undefined, NOW)).toBe('');
    });

    it('the row with house history off does not promise the sources found by themselves (N5)', () => {
        const own: Record<string, [RegExp, RegExp]> = {
            cs: [/Zjišťuje je sám/, /sám nezjišťuje/], en: [/finds them itself/, /does not find the sources itself/],
            de: [/ermittelt sie selbst/, /nicht selbst/], pl: [/Ustala je samo/, /nie ustala źródeł samo/],
        };
        for (const [lang, [on, off]] of Object.entries(own)) {
            at(lang as Language);
            const R = strings.houses.regions;
            expect(R.desc, lang).toMatch(on);
            expect(R.descOff, lang).toMatch(off);
            expect(R.descOff, lang).not.toMatch(on);
        }
    });

    it('the count of the Houses window says "ve" where the number is read so (cs)', () => {
        at('cs');
        const said = (towns: number): string => strings.houses.count(8, towns);
        expect(said(1)).toBe('8 domů v 1 obci');
        for (const n of [2, 3, 4, 12, 13, 14, 20, 32, 33, 34]) expect(said(n)).toBe(`8 domů ve ${n} obcích`);
        for (const n of [5, 8, 10, 11, 15, 19, 50]) expect(said(n)).toBe(`8 domů v ${n} obcích`);
    });

    it('counts 1, 2, 5 and 22 in their forms', () => {
        const want: Record<string, { houses: string[]; tasks: string[] }> = {
            cs: { houses: ['1 dům', '2 domy ve 2 obcích', '5 domů v 5 obcích', '22 domů ve 22 obcích'], tasks: ['1 úkol', '2 úkoly', '5 úkolů', '22 úkolů'] },
            en: { houses: ['1 house', '2 houses in 2 towns', '5 houses in 5 towns', '22 houses in 22 towns'], tasks: ['1 task', '2 tasks', '5 tasks', '22 tasks'] },
            de: { houses: ['1 Haus', '2 Häuser in 2 Orten', '5 Häuser in 5 Orten', '22 Häuser in 22 Orten'], tasks: ['1 Auftrag', '2 Aufträge', '5 Aufträge', '22 Aufträge'] },
            pl: { houses: ['1 dom', '2 domy w 2 miejscowościach', '5 domów w 5 miejscowościach', '22 domy w 22 miejscowościach'], tasks: ['1 zadanie', '2 zadania', '5 zadań', '22 zadania'] },
        };
        for (const [lang, w] of Object.entries(want)) {
            at(lang as Language);
            const W = strings.houses.regions.w;
            [1, 2, 5, 22].forEach((n, i) => {
                expect(W.houses(n, n), lang).toBe(w.houses[i]);
                expect(W.cost(n, 'x', null).split(/[,·]/)[0]!.trim(), lang).toBe(w.tasks[i]);
                expect(W.unknown(n, n).startsWith(w.houses[i]!), lang).toBe(true);
            });
            expect(W.cost(1, 'x', null), lang).not.toContain(',');
        }
    });
});
