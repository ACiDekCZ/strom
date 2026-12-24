/**
 * The actions over the houses of the Houses window's view (spec 145 T31 §2): a town's ⋯ and the bar's ⋯ take the
 * view's houses that pass the chips, never the search; their labels carry the counts (the town's "Research" a second
 * line naming the view, the bar's one the view and its towns or "regardless of the search"); the bar's ⋯ only with a
 * research that can, never in a tree that cannot change. The dialog asks the research's preview of the houses over
 * the threshold and, at the same time, of those below it too: "Houses below the threshold too" (unticked) switches
 * the message to the second preview's numbers and a yes sends those houses; "A big job" from 20 sessions with "On top
 * of the queue" unticked.
 *
 * The tree: helpers/houses-view-fixture.ts (Radhost Kvitelka in the centre; his ancestors' houses Bělokamen čp. 16
 * with its history and Hvozdnice čp. 5 below the threshold).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseManyResult } from '../house-bridge.js';
import type { PersonId, StromData } from '../types.js';
import { villages, withLines } from './helpers/houses-view-fixture.js';
import { setResearchDeviceState } from '../research-link.js';

const sent = vi.hoisted(() => ({ calls: [] as { kind: string; houses: string[]; opts: Record<string, unknown> }[], replies: [] as unknown[] }));
vi.mock('../house-bridge.js', async importOriginal => {
    const real = await importOriginal<typeof import('../house-bridge.js')>();
    return {
        ...real,
        requestHousesMany: async (_base: string, kind: string, houses: string[], _f: unknown, opts: Record<string, unknown> = {}) => {
            sent.calls.push({ kind, houses: [...houses], opts: { ...opts } });
            return sent.replies.shift();
        },
    };
});

const { DataManager } = await import('../data.js');
const { TreeRenderer } = await import('../renderer.js');
const { housesMethods } = await import('../ui/houses-ui.js');
const { housePortraitMethods } = await import('../ui/house-portrait-ui.js');
const { housePageMethods } = await import('../ui/house-page-ui.js');
const { houseStateMethods } = await import('../ui/house-state-ui.js');
const { strings, setLanguage } = await import('../strings.js');

const ALL = ['house', 'house.findPicture', 'house.manualTask', 'house.locate', 'house.requestMany', 'house.storyMany'];

type Fake = Record<string, unknown> & { innerHTML: string; hidden: boolean; value: string; title: string; onclick?: () => void };

let byId: Map<string, Fake>;
let listeners: Map<Fake, Map<string, () => void>>;

function fakeElement(): Fake {
    const el: Fake = {
        dataset: {}, style: {}, hidden: false, innerHTML: '', textContent: '', value: '', title: '', isConnected: false,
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

type Ui = Record<string, unknown> & { toasts: string[]; confirms: unknown[][]; features: string[] | null; answer: boolean;
    onConfirm?: (opts: Record<string, unknown>, ui: Ui) => void };

/** The UI as the window sees it: the real Houses methods (and the portraits' refs, the state's "located"); the rest silent. */
function fakeUi(): Ui {
    const own: Ui = {
        toasts: [], confirms: [], features: ALL, answer: true,
        escapeHtml: (t: string) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        dialogStack: [] as string[],
        houseResearchBridge: () => (own.features ? { researchId: 'r1', base: 'http://127.0.0.1:1', features: own.features } : null),
        // Every house researched, none with a story or a point.
        houseResearchRow: () => ({ state: 'done', summary: {} }),
        housePageResearch: () => null,
        houseResearchRead: () => null,
        houseRequestKey: (h: { id: string }) => h.id,
        houseDoneOf: () => null,
        placeIdentitiesNowSafe: () => new Map(),
        townsWithHousePointNow: () => new Set(),
        researchLiveBadgeSlot: () => fakeElement(),
        researchLiveBadgeState: () => null,
        showToast(text: string) { own.toasts.push(text); },
        async showConfirm(...a: unknown[]) {
            own.confirms.push(a);
            const opts = (a[2] ?? {}) as { checkboxes?: { id: string; checked: boolean }[] };
            own.confirmChecks = Object.fromEntries((opts.checkboxes ?? []).map(c => [c.id, c.checked]));
            own.onConfirm?.(opts as Record<string, unknown>, own);
            return own.answer;
        },
        confirmChecks: {},
        loadHouseStates: vi.fn(async () => {}),
        houseTasksRefused: vi.fn(),
    };
    const stubs = new Map<PropertyKey, unknown>();
    return new Proxy(own, {
        get(t, k) {
            if (k in t) return t[k as string];
            if (k in housesMethods) return (housesMethods as Record<PropertyKey, unknown>)[k];
            if (k === 'houseLocated' || k === 'housePointState') return (houseStateMethods as Record<PropertyKey, unknown>)[k];
            if (k in housePortraitMethods) return (housePortraitMethods as Record<PropertyKey, unknown>)[k];
            if (!stubs.has(k)) stubs.set(k, vi.fn(() => ''));
            return stubs.get(k);
        },
        set(t, k, v) { t[k as string] = v; return true; },
    }) as Ui;
}

const ok = (o: Partial<Extract<HouseManyResult, { ok: true }>>): HouseManyResult => ({
    ok: true, preview: true, houses: [], alive: [], skipped: [], tasks: 0, made: 0, estimate: { minutes: 0, measured: false }, head: '', parent: '', ...o,
});

type Item = { key: string; label: string; html?: string; note?: string; title?: string; off?: boolean; run: () => void };

/** An item's label as read: its markup without tags and the screen reader's ", AI". */
const text = (i: Item | undefined): string => (i?.html ?? i?.label ?? '').replace(/<span class="research-open-sr">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, '').replace(/AI$/, '');

describe('Houses window: the actions over the view\'s houses (spec 145 T31 §2)', () => {
    let data: StromData;
    let ui: Ui;

    const open = (): void => (housesMethods.showHousesWindow as (this: unknown, o: unknown) => void).call(ui, {});
    const barItems = (): Item[] => (housesMethods.housesBarItems as (this: unknown) => Item[]).call(ui);
    const townItems = (town: string): Item[] => (housesMethods.houseTownWorkItems as (this: unknown, t: string) => Item[]).call(ui, town);
    const ask = (scope: unknown, kind: string): Promise<void> =>
        (housesMethods.askHousesMany as (this: unknown, s: unknown, k: string) => Promise<void>).call(ui, scope, kind);
    const choose = (view: string): void => {
        const sel = byId.get('houses-view')!;
        sel.value = view;
        (sel.onchange as () => void)();
    };

    beforeAll(() => setLanguage('en'));

    beforeEach(() => {
        sent.calls = [];
        sent.replies = [];
        listeners = new Map();
        byId = new Map(WINDOW_IDS.map(id => [id, fakeElement()]));
        vi.stubGlobal('document', {
            body: fakeElement(), createElement: () => fakeElement(), getElementById: (id: string) => byId.get(id) ?? null,
            querySelector: () => null, querySelectorAll: () => [], activeElement: null,
        });
        vi.stubGlobal('CSS', { escape: (t: string) => t });
        const stored = new Map<string, string>();
        vi.stubGlobal('window', { localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) } });
        data = villages();
        // The chosen person is the tree's home person: one option of ancestors' houses (1221).
        data.defaultPersonId = 'radhost' as PersonId;
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('t1' as never);
        vi.spyOn(TreeRenderer, 'getFocusPersonId').mockImplementation(() => 'radhost' as PersonId);
        ui = fakeUi();
    });

    afterEach(() => {
        (housesMethods.closeHousesWindow as (this: unknown, back?: boolean) => void).call(ui, false);
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('the bar\'s ⋯ shown with a research that can; hidden without one, in a tree that cannot change, in view mode', () => {
        open();
        expect(byId.get('houses-bar-more')!.hidden).toBe(false);
        expect(byId.get('houses-bar-more')!.onclick).toBeTypeOf('function');
        ui.features = ['house'];
        open();
        expect(byId.get('houses-bar-more')!.hidden).toBe(true);
        ui.features = ALL;
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(true);
        open();
        expect(byId.get('houses-bar-more')!.hidden).toBe(true);
        expect(barItems()).toEqual([]);
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(true);
        open();
        expect(byId.get('houses-bar-more')!.hidden).toBe(true);
    });

    it('the bar\'s items: research with its count and a second line (the view and its towns; with a search "regardless of the search"), the AI badge', () => {
        open();
        const items = barItems();
        expect(items.map(i => i.key)).toEqual(['many-request', 'many-locate', 'find', 'many-story']);
        const M = strings.houses.many;
        // The view's houses over the threshold: Bělokamen čp. 16 (Hvozdnice čp. 5 is below it).
        expect(text(items[0])).toBe(M.shown.request(1));
        expect(items[0]!.note).toBe('Ancestors’ houses: Radhost Kvitelka · 2 towns');
        // The agent's work through the bridge, no terminal (CLAUDE.md "Marks of research actions"): the AI badge alone.
        for (const i of items) {
            expect(i.html).toContain('research-ai-badge');
            expect(i.html).not.toContain('research-open-mark');
        }
        expect(items.slice(1).every(i => i.note === undefined)).toBe(true);
        const field = byId.get('houses-filter')!;
        field.value = 'Kvitelka';
        listeners.get(field)!.get('input')!();
        expect(barItems()[0]!.note).toBe('Ancestors’ houses: Radhost Kvitelka · regardless of the search');
        // A search does not narrow them: the same count.
        expect(text(barItems()[0])).toBe(M.shown.request(1));
    });

    it('a town\'s ⋯ counts the view\'s houses of the town, "only … in the town" under its research; "All houses" every house, no line', () => {
        open();
        const M = strings.houses.many;
        const inView = townItems('belokamen');
        const req = inView.find(i => i.key === 'many-request')!;
        expect(text(req)).toBe(M.requestN(1));
        expect(req.note).toBe(M.townNote(strings.houses.view.note.ancestors));
        expect(req.note).toBe('only ancestors’ houses in the town');
        choose('all');
        const all = townItems('belokamen').find(i => i.key === 'many-request')!;
        expect(text(all)).toBe(M.requestN(2));
        expect(all.note).toBeUndefined();
    });

    it('the dialog: both previews at once; "Houses below the threshold too" unticked switches the message, a yes with it sends them', async () => {
        open();
        sent.replies.push(ok({ houses: ['belokamen|16'], tasks: 1, estimate: { minutes: 30, measured: false } }));
        sent.replies.push(ok({ houses: ['belokamen|16', 'hvozdnice|5'], tasks: 2, estimate: { minutes: 60, measured: false },
            skipped: [{ house: 'x|1', reasonCode: 'house.unknown' }] }));
        sent.replies.push(ok({ preview: false, houses: ['belokamen|16', 'hvozdnice|5'], made: 2, tasks: 2 }));
        let switched: { message?: string; list?: { after?: string } | null } | undefined;
        ui.onConfirm = (opts, own) => {
            switched = (opts.onCheck as (id: string, c: boolean) => typeof switched)('below', true);
            own.confirmChecks = { top: true, below: true };
        };
        await ask({ shown: true }, 'request');
        expect(sent.calls.slice(0, 2).map(c => [c.houses, c.opts])).toEqual([
            [['belokamen|16'], { preview: true }],
            [['belokamen|16', 'hvozdnice|5'], { preview: true }],
        ]);
        const M = strings.houses.many;
        const [message, title, opts] = ui.confirms[0] as [string, string, { checkboxes: { id: string; checked: boolean; hint?: string }[]; confirmHtml: string }];
        expect(title).toBe(M.title(M.verb('request'), 'Ancestors’ houses: Radhost Kvitelka'));
        expect(message).toContain(M.body('request', 1, 1));
        expect(message).not.toContain('A big job');
        expect(opts.checkboxes.map(c => [c.id, c.checked])).toEqual([['top', true], ['below', false]]);
        expect(opts.checkboxes[1]!.hint).toContain('2');
        expect(opts.confirmHtml).toContain('research-ai-badge');
        expect(switched?.message).toContain(M.body('request', 2, 2));
        expect(switched?.list?.after).toBe(M.unknownAfter);
        expect(sent.calls[2]).toEqual({ kind: 'request', houses: ['belokamen|16', 'hvozdnice|5'], opts: { preview: false, top: true } });
        expect(ui.toasts).toEqual([M.toast('request', 2)]);
    });

    it('a big job (20 sessions and more): its sentence first, "On top of the queue" unticked with its hint; a yes without the houses below', async () => {
        open();
        sent.replies.push(ok({ houses: ['belokamen|16'], tasks: 24, estimate: { minutes: 600, measured: false } }));
        sent.replies.push(ok({ houses: ['belokamen|16', 'hvozdnice|5'], tasks: 25, estimate: { minutes: 620, measured: false } }));
        sent.replies.push(ok({ preview: false, houses: ['belokamen|16'], made: 1, tasks: 1 }));
        await ask({ shown: true }, 'request');
        const M = strings.houses.many;
        const [message, , opts] = ui.confirms[0] as [string, string, { checkboxes: { id: string; checked: boolean; hint?: string }[] }];
        expect(message).toMatch(/^A big job: 1 house in 1 town, 24 new research sessions/);
        expect(opts.checkboxes[0]).toMatchObject({ id: 'top', checked: false, hint: M.topBigHint });
        expect(sent.calls[2]).toEqual({ kind: 'request', houses: ['belokamen|16'], opts: { preview: false, top: false } });
    });

    it('nothing to do over the threshold, something below it: the dialog starts on the houses below it, ticked', async () => {
        open();
        sent.replies.push(ok({ skipped: [{ house: 'belokamen|16', reasonCode: 'house.located' }] }));
        sent.replies.push(ok({ houses: ['hvozdnice|5'], tasks: 1, skipped: [{ house: 'belokamen|16', reasonCode: 'house.located' }] }));
        sent.replies.push(ok({ preview: false, houses: ['hvozdnice|5'], made: 1, tasks: 1 }));
        await ask({ shown: true }, 'locate');
        const [message, , opts] = ui.confirms[0] as [string, string, { checkboxes: { id: string; checked: boolean }[] }];
        expect(message).toContain(strings.houses.many.body('locate', 1, 1));
        expect(opts.checkboxes.map(c => [c.id, c.checked])).toEqual([['below', true]]);
        expect(sent.calls[2]!.houses).toEqual(['belokamen|16', 'hvozdnice|5']);
    });

    it('nothing to do at all: the sentence about the houses shown, no dialog', async () => {
        open();
        sent.replies.push(ok({ skipped: [{ house: 'belokamen|16', reasonCode: 'house.located' }] }));
        sent.replies.push(ok({ skipped: [{ house: 'belokamen|16', reasonCode: 'house.located' }] }));
        await ask({ shown: true }, 'locate');
        expect(ui.confirms).toHaveLength(0);
        expect(ui.toasts[0]!.startsWith(strings.houses.many.none('locate', true))).toBe(true);
    });
    // 1220-app-145-t31-hromadne: on a real research (112 houses) the click read each house's detail first (a GET a
    // house); the browser's six connections to the bridge held the previews behind them until their 15 s ran out.
    it('1220: no house\'s detail read from the bridge before the previews (only the list\'s rows): the previews go out alone', async () => {
        open();
        const fetchSpy = vi.fn(async () => { throw new Error('no fetch in this test'); });
        vi.stubGlobal('fetch', fetchSpy);
        // The real reading of a house's detail, each house with its row's key and id.
        ui.housePageResearch = (housePageMethods.housePageResearch as (...a: unknown[]) => unknown).bind(ui);
        ui.houseResearchRow = (h: { id: string }) => ({ key: h.id, id: `A-${h.id}`, state: 'done', summary: {} });
        sent.replies.push(ok({ houses: ['A-belokamen|16'], tasks: 1 }));
        sent.replies.push(ok({ houses: ['A-belokamen|16', 'A-hvozdnice|5'], tasks: 2 }));
        ui.answer = false;
        await ask({ shown: true }, 'request');
        expect(fetchSpy).not.toHaveBeenCalled();
        // The research's ids from the list's rows.
        expect(sent.calls.map(c => c.houses)).toEqual([['A-belokamen|16'], ['A-belokamen|16', 'A-hvozdnice|5']]);
        expect(ui.confirms).toHaveLength(1);
    });

    it('1220: a preview without an answer says so in its own words (it writes nothing: never "writing failed")', async () => {
        const M = strings.houses.many;
        const fail = (code: string): HouseManyResult => ({ ok: false, code, status: 0, reason: 'An English sentence of the bridge', bridgeCode: '' } as HouseManyResult);
        for (const [code, said] of [['timeout', M.previewFailed], ['network', M.previewFailed], ['busy', M.previewBusy], ['invalid', M.previewRefused], ['unknown', M.previewRefused]] as const) {
            open();
            ui.toasts = [];
            sent.replies.push(fail(code), fail(code));
            await ask({ shown: true }, 'request');
            expect(ui.toasts).toEqual([said]);
            expect(ui.confirms).toHaveLength(0);
        }
        expect(ui.houseTasksRefused).not.toHaveBeenCalled();
        // A house's or town's own refusal stays the write's (an archive, a house the research does not know).
        open();
        sent.replies.push(fail('archive'), fail('archive'));
        await ask({ shown: true }, 'locate');
        expect(ui.houseTasksRefused).toHaveBeenCalledTimes(1);
        // Every language: the preview's words, never a write's.
        for (const lang of ['cs', 'de', 'pl', 'en'] as const) {
            setLanguage(lang);
            const W = strings.live.waitingWrite;
            for (const t of [strings.houses.many.previewFailed, strings.houses.many.previewBusy, strings.houses.many.previewRefused]) {
                expect(t).toBeTruthy();
                expect([W.failed, W.busy, W.badBody, W.writeFailed]).not.toContain(t);
            }
        }
    });

    // ==================== §4: the edge states and the devices ====================

    /** The options of "Show" as drawn: their values. */
    const viewOptions = (): string[] => [...byId.get('houses-view')!.innerHTML.matchAll(/<option value="([^"]+)"/g)].map(m => m[1]!);

    it('§4 without a research: "Show" only the ancestors\' houses and every house (the file\'s lines not offered), no bar ⋯, a town\'s ⋯ only its walk', () => {
        data = withLines(villages());
        data.defaultPersonId = 'radhost' as PersonId;
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        ui.features = null;
        open();
        expect(viewOptions()).toEqual(['ancestors', 'all']);
        expect(byId.get('houses-bar-more')!.hidden).toBe(true);
        expect(barItems()).toEqual([]);
        expect(townItems('belokamen').every(i => i.key === 'walk')).toBe(true);
    });

    it('§4 the research off (spec 172): the bar\'s ⋯ and a town\'s ⋯ stay, their research actions greyed with the reason; "Show" keeps the file\'s lines', async () => {
        data = withLines(villages());
        data.defaultPersonId = 'radhost' as PersonId;
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        ui.features = null;
        ui.researchLiveBadgeState = () => ({ kind: 'off', researchId: 'r1', pendWords: '' });
        open();
        expect(viewOptions()).toEqual(['ancestors', 'line:G1', 'line:G2', 'all']);
        expect(byId.get('houses-bar-more')!.hidden).toBe(false);
        const M = strings.houses.many;
        const bar = barItems();
        expect(bar.map(i => i.key)).toEqual(['many-request', 'many-locate', 'find', 'many-story']);
        expect(text(bar[0])).toBe(M.shown.request(1));
        expect(bar[0]!.note).toBe('Ancestors’ houses: Radhost Kvitelka · 2 towns');
        for (const i of [...bar, ...townItems('belokamen').filter(t => t.key !== 'walk')]) {
            expect(i.off).toBe(true);
            expect(i.title).toBe(strings.houses.researchOffWhy);
            // The same mark as when the research runs (the agent's work through the bridge).
            expect(i.html).toContain('research-ai-badge');
        }
        const town = townItems('belokamen');
        expect(town.filter(i => i.off).map(i => i.key)).toEqual(['many-locate', 'many-request', 'find']);
        expect(text(town.find(i => i.key === 'many-request'))).toBe(M.requestN(1));
        // A greyed item does nothing, and the dialog is never asked without the bridge.
        bar[0]!.run();
        await ask({ shown: true }, 'request');
        expect(sent.calls).toHaveLength(0);
        expect(ui.confirms).toHaveLength(0);
    });

    it('§4 a tree that cannot change and view mode: no bar ⋯ and no town actions, the research off too; no dialog', async () => {
        ui.researchLiveBadgeState = () => ({ kind: 'off', researchId: 'r1', pendWords: '' });
        for (const mode of ['readOnly', 'browse'] as const) {
            vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(mode === 'readOnly');
            vi.spyOn(DataManager, 'isBrowse').mockReturnValue(mode === 'browse');
            for (const features of [ALL, null]) {
                ui.features = features;
                open();
                expect(byId.get('houses-bar-more')!.hidden).toBe(true);
                expect(barItems()).toEqual([]);
                expect(townItems('belokamen')).toEqual([]);
            }
            ui.features = ALL;
            await ask({ shown: true }, 'request');
            await ask({ townKey: 'belokamen' }, 'locate');
            expect(sent.calls).toHaveLength(0);
            expect(ui.confirms).toHaveLength(0);
        }
    });

    it('§4 a phone of the home network (the gateway carrying the houses): the actions through the bridge with the AI badge when the gateway lets the agent through, plain otherwise', () => {
        try {
            setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: [], features: ['device.houses'] });
            open();
            const plain = barItems();
            expect(plain.map(i => i.key)).toEqual(['many-request', 'many-locate', 'find', 'many-story']);
            for (const i of [...plain, ...townItems('belokamen').filter(t => t.key !== 'walk')]) expect(i.html).not.toContain('research-ai-badge');
            setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: ['agent.bridge'], features: ['device.houses'] });
            for (const i of barItems()) {
                expect(i.html).toContain('research-ai-badge');
                expect(i.html).not.toContain('research-open-mark');
            }
        } finally {
            setResearchDeviceState(null);
        }
    });
});
