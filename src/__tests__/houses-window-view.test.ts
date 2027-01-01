/**
 * The Houses window's view "Show" in the window (spec 145 T31 §1.2–§1.6): "Ancestors' houses" of the person in the
 * tree's centre by default, "· of N" beside the count, the choice remembered per tree, an opening on a house outside
 * the view (every house for this opening, a word and "Back to …"), the empty states, and the view's people worked
 * out once when it is chosen, never for a drawing of the list (a big tree, 1214).
 *
 * The tree: helpers/houses-view-fixture.ts (Radhost Kvitelka in the centre).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseId, PersonId, StromData } from '../types.js';
import { villages, withLines } from './helpers/houses-view-fixture.js';

const calls = vi.hoisted(() => ({ ancestors: 0 }));
vi.mock('../lineage.js', async importOriginal => {
    const real = await importOriginal<typeof import('../lineage.js')>();
    return {
        ...real,
        ancestorGenerations: (...a: Parameters<typeof real.ancestorGenerations>) => { calls.ancestors++; return real.ancestorGenerations(...a); },
    };
});

const { DataManager } = await import('../data.js');
const { TreeRenderer } = await import('../renderer.js');
const { housesMethods } = await import('../ui/houses-ui.js');
const { setLanguage } = await import('../strings.js');

function escapeHtml(t: string): string {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

type Fake = Record<string, unknown> & { innerHTML: string; hidden: boolean; value: string; title: string; onchange?: () => void };

/** The window's elements by id (the list, the count, "Show", the note, the search); any other one a throwaway. */
let byId: Map<string, Fake>;
/** The listeners an element of the window was given (the search field's "input"). */
let listeners: Map<Fake, Map<string, () => void>>;

function fakeElement(): Fake {
    const el: Fake = {
        dataset: {}, style: {}, hidden: false, innerHTML: '', textContent: '', value: '', title: '',
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute() {}, removeAttribute() {}, getAttribute: () => null, removeEventListener() {},
        addEventListener: (type: string, fn: () => void) => {
            const own = listeners.get(el) ?? new Map<string, () => void>();
            own.set(type, fn);
            listeners.set(el, own);
        },
        appendChild: (n: unknown) => n, insertBefore: (n: unknown) => n, after() {}, before() {}, remove() {}, append() {}, focus() {},
        querySelector: (sel: string) => (sel.startsWith('#') ? byId.get(sel.slice(1)) : undefined) ?? fakeElement(),
        querySelectorAll: () => [], closest: () => null, scrollIntoView() {},
    };
    return el;
}

const WINDOW_IDS = ['houses-list', 'houses-count', 'houses-view', 'houses-scope-note', 'houses-bar-more', 'houses-filter'];

function fakeDocument(): Record<string, unknown> {
    return {
        body: fakeElement(),
        createElement: () => fakeElement(),
        getElementById: (id: string) => byId.get(id) ?? null,
        querySelector: () => null,
        querySelectorAll: () => [],
        activeElement: null,
    };
}

/** The UI as the window sees it: the real Houses methods; `bridge`: a research with houses; the rest silent. */
function fakeUi(bridge = false): Record<string, unknown> {
    const own: Record<string, unknown> = {
        escapeHtml,
        dialogStack: [] as string[],
        houseResearchBridge: () => (bridge ? { researchId: 'r1', base: 'http://127.0.0.1:1', features: ['house'] } : null),
        housesShownOf: () => (h: { id: string }) => (DataManager.getData().houses as Record<string, unknown> | undefined)?.[h.id],
        houseResearchRow: () => undefined,
        houseShownRow: () => (own.houseResearchRow as () => unknown)(),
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

/** The houses of the list's markup. */
const housesOf = (): string[] => [...byId.get('houses-list')!.innerHTML.matchAll(/class="house-row[^"]*" data-house="([^"]*)"/g)].map(m => m[1]!).sort();

/** A click on an element of the window that answers `closest` for one selector. */
const clickOn = (ui: Record<string, unknown>, selector: string): void =>
    (housesMethods.housesListClick as (this: unknown, t: unknown) => void).call(ui, { closest: (s: string) => (s === selector ? {} : null) });

describe('Houses window: the view "Show" (spec 145 T31 §1)', () => {
    let data: StromData;
    let stored: Map<string, string>;
    let focus: PersonId | null;
    let ui: Record<string, unknown>;

    const open = (opts: Record<string, unknown> = {}): void => (housesMethods.showHousesWindow as (this: unknown, o: unknown) => void).call(ui, opts);
    const redraw = (): void => (housesMethods.renderHousesList as (this: unknown) => void).call(ui);

    beforeAll(() => setLanguage('en'));

    beforeEach(() => {
        listeners = new Map();
        byId = new Map(WINDOW_IDS.map(id => [id, fakeElement()]));
        vi.stubGlobal('document', fakeDocument());
        vi.stubGlobal('CSS', { escape: (t: string) => t });
        stored = new Map();
        vi.stubGlobal('window', { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) } });
        data = villages();
        focus = 'radhost' as PersonId;
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('t1' as never);
        vi.spyOn(TreeRenderer, 'getFocusPersonId').mockImplementation(() => focus);
        ui = fakeUi();
    });

    afterEach(() => {
        (housesMethods.closeHousesWindow as (this: unknown, back?: boolean) => void).call(ui, false);
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('opens on the ancestors\' houses of the person in the centre, "· of N" beside the count, the bar\'s ⋯ hidden', () => {
        open();
        // Bělokamen čp. 16 with its history; Radhost's Hvozdnice čp. 5 folded under its town's "More houses (1)".
        expect(housesOf()).toEqual(['belokamen|16']);
        expect(byId.get('houses-list')!.innerHTML).toContain('More houses (1)');
        expect(byId.get('houses-view')!.value).toBe('ancestors');
        expect(byId.get('houses-view')!.innerHTML).toContain('Ancestors’ houses: Radhost Kvitelka');
        expect(byId.get('houses-view')!.title).toBe('Ancestors’ houses: Radhost Kvitelka');
        // Without the research no research lines are offered.
        expect(byId.get('houses-view')!.innerHTML).not.toContain('optgroup');
        expect(byId.get('houses-count')!.innerHTML).toBe('2 houses in 2 towns <span class="houses-count-all">· of 5</span>');
    });

    it('the person given by the opener is the home person (a person\'s page)', () => {
        open({ home: 'kresomysl' });
        expect(housesOf()).toEqual(['belokamen|7']);
        expect(byId.get('houses-view')!.innerHTML).toContain('Ancestors’ houses: Křesomysl Trnovec');
    });

    it('a choice in "Show" is remembered for the tree; the next opening starts on it', () => {
        open();
        const sel = byId.get('houses-view')!;
        sel.value = 'all';
        sel.onchange!();
        expect(stored.get('strom.housesView.t1')).toBe('all');
        expect(housesOf()).toEqual(['belokamen|16', 'belokamen|7', 'hvozdnice|8']);
        expect(byId.get('houses-count')!.innerHTML).toBe('5 houses in 2 towns');
        (housesMethods.closeHousesWindow as (this: unknown, back?: boolean) => void).call(ui, false);
        open();
        expect(byId.get('houses-view')!.value).toBe('all');
    });

    it('a house opened from elsewhere outside the view: every house for this opening, a word and "Back to …" (nothing remembered)', () => {
        open({ town: 'Hvozdnice', house: 'hvozdnice|8' as HouseId });
        expect(byId.get('houses-view')!.value).toBe('all');
        expect(housesOf()).toContain('hvozdnice|8');
        const note = byId.get('houses-scope-note')!;
        expect(note.hidden).toBe(false);
        expect(note.innerHTML).toContain('House Hvozdnice čp.\u00a08 is not among the houses of the ancestors of Radhost Kvitelka; all houses are shown.');
        expect(note.innerHTML).toContain('class="houses-load-more houses-scope-back">Back to ancestors’ houses</button>');
        expect(stored.has('strom.housesView.t1')).toBe(false);
        clickOn(ui, '.houses-scope-back');
        expect(byId.get('houses-view')!.value).toBe('ancestors');
        expect(note.hidden).toBe(true);
        // The town it was opened on is let go: the ancestors' houses of every town.
        expect(housesOf()).toEqual(['belokamen|16']);
    });

    it('a house of the view opens in it, with no word', () => {
        open({ town: 'Bělokamen', house: 'belokamen|16' as HouseId });
        expect(byId.get('houses-view')!.value).toBe('ancestors');
        expect(byId.get('houses-scope-note')!.hidden).toBe(true);
    });

    it('a town none of whose houses is in the view: every house for this opening, and a word naming the town', () => {
        data.persons['radhost' as PersonId]!.events = [];
        open({ town: 'Hvozdnice' });
        expect(byId.get('houses-view')!.value).toBe('all');
        expect(byId.get('houses-scope-note')!.innerHTML).toContain('No house of Hvozdnice is among the houses of the ancestors of Radhost Kvitelka');
    });

    it('without a person in the centre: the empty state says so and offers every house (switched and remembered)', () => {
        focus = null;
        open();
        const list = byId.get('houses-list')!.innerHTML;
        expect(list).toContain('The tree has no person in its centre, so ancestors’ houses cannot be worked out.');
        expect(list).toContain('houses-empty-all">Show all houses</button>');
        expect(list).not.toContain('houses-empty-clear');
        clickOn(ui, '.houses-empty-all');
        expect(stored.get('strom.housesView.t1')).toBe('all');
        expect(housesOf().length).toBe(3);
    });

    it('a home person whose ancestors have no house: that sentence', () => {
        data.persons['hroznata' as PersonId]!.birthAddress = undefined;
        data.persons['hroznata' as PersonId]!.birthPlace = undefined;
        focus = 'hroznata' as PersonId;
        open();
        expect(byId.get('houses-list')!.innerHTML).toContain('No house is recorded for the ancestors of Hroznata Trnovec.');
    });

    it('a search without a hit names the view; clearing keeps the view, "Search all houses" switches it and keeps the search', () => {
        open();
        const field = byId.get('houses-filter')!;
        field.value = 'Trnovec';
        listeners.get(field)!.get('input')!();
        const list = (): string => byId.get('houses-list')!.innerHTML;
        expect(list()).toContain('None of the houses of the ancestors of Radhost Kvitelka matches “Trnovec”.');
        expect(list()).toContain('houses-empty-clear">Clear the search</button>');
        expect(list()).toContain('houses-empty-all">Search all houses</button>');
        clickOn(ui, '.houses-empty-clear');
        expect(byId.get('houses-view')!.value).toBe('ancestors');
        expect(housesOf()).toEqual(['belokamen|16']);
        field.value = 'Trnovec';
        listeners.get(field)!.get('input')!();
        clickOn(ui, '.houses-empty-all');
        expect(byId.get('houses-view')!.value).toBe('all');
        expect(stored.get('strom.housesView.t1')).toBe('all');
        expect(housesOf()).toEqual(['belokamen|7']);
    });

    it('with the research: its lines in "Show" (glyph and name); a remembered line opens on its people\'s houses, a partner\'s not', () => {
        withLines(data);
        ui = fakeUi(true);
        stored.set('strom.housesView.t1', 'line:G1');
        open();
        const sel = byId.get('houses-view')!;
        expect(sel.innerHTML).toContain('<optgroup label="Research lines"><option value="line:G1">Houses of line ↑ Trnovci</option><option value="line:G2">Houses of line ↓ Kvitelkové</option></optgroup>');
        expect(sel.value).toBe('line:G1');
        expect(sel.title).toBe('Houses of line ↑ Trnovci');
        // Lubomír and Křesomysl (a side branch added to the line); Vendelína's čp. 8 not (only a partner in it).
        expect(housesOf()).toEqual(['belokamen|7']);
    });

    it('a remembered line no longer offered, or a tree without the research: back on the ancestors\' houses', () => {
        withLines(data);
        stored.set('strom.housesView.t1', 'line:G1');
        open();
        expect(byId.get('houses-view')!.value).toBe('ancestors');
        expect(byId.get('houses-view')!.innerHTML).not.toContain('optgroup');
        (housesMethods.closeHousesWindow as (this: unknown, back?: boolean) => void).call(ui, false);
        ui = fakeUi(true);
        data.researchDirections!.lines[0]!.state = 'done';
        open();
        expect(byId.get('houses-view')!.value).toBe('line:G1');
        stored.set('strom.housesView.t1', 'line:G7');
        (housesMethods.closeHousesWindow as (this: unknown, back?: boolean) => void).call(ui, false);
        open();
        expect(byId.get('houses-view')!.value).toBe('ancestors');
        expect(byId.get('houses-view')!.innerHTML).not.toContain('Trnovci');
    });

    it('a drawing of the list works out no ancestors; a change of the view does, once', () => {
        open();
        calls.ancestors = 0;
        redraw();
        redraw();
        expect(calls.ancestors).toBe(0);
        const sel = byId.get('houses-view')!;
        sel.value = 'all';
        sel.onchange!();
        sel.value = 'ancestors';
        sel.onchange!();
        expect(calls.ancestors).toBe(1);
    });

    it('a plain row below the threshold shows the house\'s state only when the research has it at work or done (T31 §3.7)', async () => {
        const { collectHouses } = await import('../houses.js');
        open();
        const plain = collectHouses(data).find(h => !h.overThreshold)!;
        ui.renderHouseStateSlot = () => '<span class="hs" data-state="queued">queued</span>';
        const row = (state: string | null): string => {
            ui.houseResearchRow = () => (state ? { state, summary: {} } : null);
            return (housesMethods.renderHouseRowHtml as (this: unknown, h: unknown, simple: boolean) => string).call(ui, plain, true);
        };
        for (const state of ['queued', 'running', 'done', 'waiting', 'held']) {
            const html = row(state);
            expect(html, state).toContain('house-row house-simple has-side');
            expect(html, state).toContain('<span class="house-side"><span class="hs" data-state="queued">queued</span></span>');
        }
        // "Not researched" and "not known to the research" stay in the detail: the folded list stays quiet.
        for (const state of ['none', null]) {
            const html = row(state);
            expect(html, String(state)).not.toContain('has-side');
            expect(html, String(state)).not.toContain('house-side');
        }
    });

    it('a row\'s ⋯ in groups: page and map, the main action, the other research actions, material and own research, the tree\'s changes (T31 §3.3)', async () => {
        const { collectHouses } = await import('../houses.js');
        open();
        const h = collectHouses(data)[0]!;
        const menu = vi.fn();
        ui.openHousesMenu = menu;
        ui.houseOnMapPossible = () => true;
        ui.houseSplitCandidates = () => [];
        ui.houseMenuResearchItems = () => ({
            main: [{ key: 'act-research', label: 'Research the house…' }],
            sub: [{ key: 'locate', label: 'l' }, { key: 'find-portrait', label: 'f' }, { key: 'locate-hand', label: 'h' }, { key: 'chat', label: 'c' }],
            own: [{ key: 'attach', label: 'a' }, { key: 'import', label: 'i' }],
        });
        (housesMethods.openHouseRowMenu as (this: unknown, b: unknown, h: unknown) => void).call(ui, fakeElement(), h);
        const groups = menu.mock.calls[0]![2] as { key: string }[][];
        expect(groups.map(g => g.map(it => it.key))).toEqual([
            ['page', 'map', 'toList'], ['act-research'], ['locate', 'find-portrait', 'locate-hand', 'chat'], ['attach', 'import'], ['merge'],
        ]);
        // No change of the lists here (a locked tree): no row for them (spec 191 §9).
        const locked = vi.spyOn(DataManager, 'listsReadOnly').mockReturnValue(true);
        (housesMethods.openHouseRowMenu as (this: unknown, b: unknown, h: unknown) => void).call(ui, fakeElement(), h);
        expect((menu.mock.calls[1]![2] as { key: string }[][])[0]!.map(it => it.key)).toEqual(['page', 'map']);
        locked.mockRestore();
    });
});
