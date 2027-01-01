/**
 * The Houses window with a research that looks up portraits (spec 145 T15, 1214): a town's ⋯ needs the town's
 * houses without a portrait, and drawing the list asked `collectHouses` of the whole tree for each town (95 towns
 * × ~60 ms = 6 s in a big tree). Now the list's drawing collects nothing itself: its houses come from the window's
 * own (collected once when it opens), and a town's ⋯ is still offered exactly where a house of it has no portrait.
 *
 * A synthetic tree of 1 600 people in 90 fictional villages (Ves 1 … Ves 90), every person born in a numbered
 * house; the first village's houses all have a portrait (its ⋯ has nothing to look up).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';
import type { HouseId, HouseUserData, Person, PersonId, StromData } from '../types.js';

const calls = vi.hoisted(() => ({ collect: 0 }));
vi.mock('../houses.js', async importOriginal => {
    const real = await importOriginal<typeof import('../houses.js')>();
    return { ...real, collectHouses: (...a: Parameters<typeof real.collectHouses>) => { calls.collect++; return real.collectHouses(...a); } };
});

const { DataManager } = await import('../data.js');
const { housesMethods } = await import('../ui/houses-ui.js');
const { collectHouses } = await import('../houses.js');

const TOWNS = 90;
const PERSONS = 1600;

function bigVillages(): StromData {
    const persons: Record<string, Person> = {};
    for (let i = 0; i < PERSONS; i++) {
        const id = `p${i}`;
        persons[id] = {
            id: id as PersonId, firstName: `Osoba${i}`, lastName: `Rod${i % 37}`, gender: i % 2 ? 'female' : 'male',
            isPlaceholder: false, parentIds: [], childIds: [], partnerships: [],
            birthPlace: `Ves ${(i % TOWNS) + 1}`, birthAddress: `čp. ${(Math.floor(i / TOWNS) % 9) + 1}`, birthDate: String(1800 + (i % 120)),
        };
    }
    return { persons, partnerships: {}, version: 1 } as unknown as StromData;
}

function escapeHtml(t: string): string {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * An element that takes whatever the window does to it (the window's frame, its bar, its badges): the test reads
 * only the list's markup, so `#houses-list` keeps its `innerHTML` as text.
 */
function fakeElement(): Record<string, unknown> {
    const el: Record<string, unknown> = {
        dataset: {}, style: {}, hidden: false, innerHTML: '', textContent: '', value: '',
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute() {}, removeAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
        appendChild: (n: unknown) => n, insertBefore: (n: unknown) => n, after() {}, before() {}, remove() {}, append() {}, focus() {},
        querySelector: () => fakeElement(), querySelectorAll: () => [], closest: () => null, scrollIntoView() {},
    };
    return el;
}

let list: { innerHTML: string } & Record<string, unknown>;

function fakeDocument(): Record<string, unknown> {
    const body = fakeElement();
    return {
        body,
        createElement: () => fakeElement(),
        getElementById: (id: string) => id === 'houses-list' ? list : null,
        querySelector: () => null,
        querySelectorAll: () => [],
        activeElement: null,
    };
}

/** The towns of the list's markup, each with whether it has its ⋯. */
function townsOf(html: string): { town: string; menu: boolean }[] {
    return html.split('<section class="house-town').slice(1).map(part => ({
        town: /data-town="([^"]*)"/.exec(part)?.[1] ?? '',
        // A ⋯ only for a phone (`--narrow`: its "Gallery", spec 145 T29 §3) is no work with the town's houses.
        menu: part.includes('house-town-more') && !part.includes('house-town-more--narrow'),
    }));
}

/** The UI as the window sees it: the real Houses methods, a research that looks up portraits, the rest silent. */
function fakeUi(): Record<string, unknown> {
    const own: Record<string, unknown> = {
        escapeHtml,
        dialogStack: [] as string[],
        houseResearchBridge: () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features: ['house', 'house.findPicture', 'house.manualTask'] }),
        housesShownOf: () => (h: { id: string }) => (DataManager.getData().houses as Record<string, unknown> | undefined)?.[h.id],
        houseResearchRow: () => undefined,
        houseDoneOf: () => null,
        placeIdentitiesNowSafe: () => new Map(),
        townsWithHousePointNow: () => new Set(),
        researchLiveBadgeSlot: () => fakeElement(),
        researchLiveBadgeState: () => null,
    };
    const stubs = new Map<PropertyKey, unknown>();
    return new Proxy(own, {
        get(t, k) {
            if (k in t) return t[k as string];
            if (k in housesMethods) return (housesMethods as Record<PropertyKey, unknown>)[k];
            if (!stubs.has(k)) stubs.set(k, vi.fn(() => ''));
            return stubs.get(k);
        },
        set(t, k, v) { t[k as string] = v; return true; },
    });
}

describe('Houses window: a town\'s ⋯ without collecting the tree for each town (1214)', () => {
    let data: StromData;

    beforeEach(() => {
        list = { ...fakeElement(), innerHTML: '' } as typeof list;
        vi.stubGlobal('document', fakeDocument());
        vi.stubGlobal('CSS', { escape: (t: string) => t });
        // The view "All houses" remembered for the tree (spec 145 T31 §1.4): every town of the tree is drawn (the
        // default "Ancestors' houses" of a tree without a person in its centre would show none).
        const stored = new Map([['strom.housesView.t1', 'all']]);
        vi.stubGlobal('window', { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) } });
        data = bigVillages();
        // The first village's houses all have a portrait: nothing of it to look up.
        const portraits: Record<string, HouseUserData> = {};
        const all = collectHouses(data);
        for (const h of all) if (h.townKey === all[0]!.townKey) portraits[h.id] = { portrait: 'data:image/png;base64,AAAA' };
        data.houses = portraits as Record<HouseId, HouseUserData>;
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('t1' as never);
    });

    afterEach(() => {
        (housesMethods.closeHousesWindow as (this: unknown, back?: boolean) => void).call(fakeUi(), false);
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    const open = (ui: Record<string, unknown>): void => (housesMethods.showHousesWindow as (this: unknown) => void).call(ui);
    const redraw = (ui: Record<string, unknown>): void => (housesMethods.renderHousesList as (this: unknown) => void).call(ui);

    it('opening collects the houses once, a drawing of the list not at all; ⋯ only at towns with a house without a portrait (on a phone also for its Gallery)', () => {
        const ui = fakeUi();
        calls.collect = 0;
        open(ui);
        expect(calls.collect).toBe(1);
        calls.collect = 0;
        redraw(ui);
        expect(calls.collect).toBe(0);
        const towns = townsOf(list.innerHTML);
        expect(towns.length).toBe(TOWNS);
        const first = collectHouses(data)[0]!.townKey;
        expect(towns.filter(t => !t.menu).map(t => t.town)).toEqual([first]);
        // The town whose houses all have a portrait: a ⋯ for a phone only, with the town's "Gallery".
        expect(list.innerHTML.split('<section class="house-town').slice(1).filter(p => p.includes('house-town-more--narrow')).length).toBe(1);
    });

    it('the town\'s ⋯ menu lists the same houses as collecting them anew would', () => {
        const ui = fakeUi();
        open(ui);
        const town = collectHouses(data)[5]!.townKey;
        const fresh = collectHouses(data).filter(h => h.townKey === town && !data.houses?.[h.id]?.portrait).map(h => h.id);
        const items = (housesMethods.houseTownWithoutPortrait as (this: unknown, k: string) => { id: HouseId }[]).call(ui, town);
        expect(items.map(h => h.id)).toEqual(fresh);
    });

    it('the window with 90 towns opens within its budget (perf-budget)', () => {
        const ui = fakeUi();
        const BUDGET_MS = 300;
        const m = measureAgainstBudget(() => open(ui), {
            budgetMs: BUDGET_MS, calibrationRounds: 8, referenceMs: 44, minPairs: 3, maxPairs: 8, maxWallMs: 20_000,
        });
        console.log(budgetReport(`Houses window, ${PERSONS} people, ${TOWNS} towns, with the research`, m, BUDGET_MS));
        if (m.judged) expect(m.ms).toBeLessThan(BUDGET_MS);
    }, 60_000);
});
