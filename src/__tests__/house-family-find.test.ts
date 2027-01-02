/**
 * "Find family outside the tree" and "Further back / forward" in a house's ⋯ (spec 145 T34 §4, T35 §6), and both for
 * many houses in the town's ⋯ and the view's ⋯: when each is offered (the research's feature, the house researched,
 * a row off the tree to search, a tree that can change, not view mode, a gateway letting the agent work, a side of the
 * window with more), "nothing new" remembered on this device after an answer without a hypothesis, and the dialog of
 * many houses sending the family's follow-up (`check`) and the extension's way (`dir`). Invented village Ves Lipnice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseFamilyFindResult, HouseManyResult, HouseResearch } from '../house-bridge.js';
import type { Person, PersonId, StromData } from '../types.js';

const sent = vi.hoisted(() => ({
    many: [] as { kind: string; houses: string[]; opts: Record<string, unknown> }[], manyReplies: [] as unknown[],
    find: [] as { house: string; opts: unknown }[], findReplies: [] as unknown[],
}));
vi.mock('../house-bridge.js', async importOriginal => {
    const real = await importOriginal<typeof import('../house-bridge.js')>();
    return {
        ...real,
        requestHousesMany: async (_base: string, kind: string, houses: string[], _f: unknown, opts: Record<string, unknown> = {}) => {
            sent.many.push({ kind, houses: [...houses], opts: { ...opts } });
            return sent.manyReplies.shift();
        },
        requestHouseFamilyFind: async (_base: string, house: string, _f: unknown, opts: unknown) => {
            sent.find.push({ house, opts });
            return sent.findReplies.shift();
        },
    };
});

const { DataManager } = await import('../data.js');
const { housesMethods } = await import('../ui/houses-ui.js');
const { housePageMethods } = await import('../ui/house-page-ui.js');
const { houseStateMethods } = await import('../ui/house-state-ui.js');
const { houseMaterialMethods } = await import('../ui/house-material-ui.js');
const { housePortraitMethods } = await import('../ui/house-portrait-ui.js');
const { collectHouses } = await import('../houses.js');
const { setResearchDeviceState } = await import('../research-link.js');
const { strings, setLanguage } = await import('../strings.js');
const {
    houseFamilyFindRows, houseFamilyNothingHolds, houseFamilyNothingKey, loadHouseFamilyNothing, saveHouseFamilyNothing,
} = await import('../house-family-find.js');

const NOW = new Date('2026-06-15T10:00:00Z');

function village(): StromData {
    const persons: Record<string, Person> = {};
    for (let i = 0; i < 3; i++) {
        const id = `p${i}`;
        persons[id] = {
            id: id as PersonId, firstName: `Osoba${i}`, lastName: 'Lipenský', gender: 'male', isPlaceholder: false,
            parentIds: [], childIds: [], partnerships: [], birthPlace: 'Ves Lipnice', birthAddress: `čp. ${i + 1}`, birthDate: String(1850 + i),
        };
    }
    return { persons, partnerships: {}, version: 1 } as unknown as StromData;
}

type Row = HouseResearch['holders'][number];
const row = (id: string, o: Partial<Row> = {}): Row => ({ id, name: `Jméno ${id}`, from: '1820', to: '1850', sources: [], ...o } as Row);

/** A house's result: Bořivoj (h1) of the tree, Radmila (h2) and Kvido (r1) off it, Ludmila (r2) of the last 100 years. */
function research(o: Partial<HouseResearch> = {}): HouseResearch {
    return {
        id: 'H0001', holders: [row('h1', { person: 'P0001' }), row('h2')],
        residents: [row('r1'), row('r2', { from: '1950', to: '1990' })],
        window: { from: 1820, to: 1955, past: 'more', future: 'more' }, ...o,
    } as unknown as HouseResearch;
}

function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
        getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); },
        removeItem: (k: string) => { m.delete(k); }, clear: () => m.clear(), key: () => null, get length() { return m.size; },
    } as Storage;
}

const FEATURES = ['house', 'house.window', 'house.family', 'house.familyFind', 'house.extend'];

type Ui = Record<string, unknown> & { toasts: string[]; confirms: unknown[][]; features: string[]; research: HouseResearch | null;
    state: string; onConfirm?: (opts: Record<string, unknown>, ui: Ui) => Promise<void> | void; answer: boolean };

function fakeUi(): Ui {
    const own = {
        toasts: [] as string[], confirms: [] as unknown[][], features: FEATURES, research: research() as HouseResearch | null, state: 'done',
        answer: true,
        escapeHtml: (t: string) => t,
        houseResearchBridge: () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features: own.features }),
        researchLiveBadgeState: () => null,
        researchStatusOf: () => null,
        houseResearchRow: (h: { id: string }) => ({ state: own.state, key: h.id, summary: {} }),
        houseDone: houseStateMethods.houseDone,
        housePageResearch: () => own.research,
        houseResearchRead: () => null,
        houseDoneOf: () => null,
        houseRequestKey: (h: { id: string }) => h.id,
        showToast(text: string) { own.toasts.push(text); },
        async showConfirm(...a: unknown[]) {
            own.confirms.push(a);
            const opts = (a[2] ?? {}) as Record<string, unknown> & { checkboxes?: { id: string; checked: boolean }[] };
            (own as Record<string, unknown>).confirmChecks = Object.fromEntries((opts.checkboxes ?? []).map(c => [c.id, c.checked]));
            await own.onConfirm?.(opts, ui);
            return own.answer;
        },
        confirmChecks: {},
        loadHouseStates: vi.fn(async () => {}),
        renderHousePage: vi.fn(),
        houseTasksRefused: vi.fn(),
    } as unknown as Ui;
    const stubs = new Map<PropertyKey, unknown>();
    const ui = new Proxy(own, {
        get(t, k) {
            if (k in t) return t[k as string];
            for (const m of [housePageMethods, housesMethods, houseMaterialMethods, housePortraitMethods]) {
                if (k in m) return (m as Record<PropertyKey, unknown>)[k];
            }
            if (!stubs.has(k)) stubs.set(k, vi.fn(() => ''));
            return stubs.get(k);
        },
        set(t, k, v) { (t as Record<PropertyKey, unknown>)[k] = v; return true; },
    }) as Ui;
    return ui;
}

const ok = (o: Partial<Extract<HouseManyResult, { ok: true }>>): HouseManyResult => ({
    ok: true, preview: true, houses: [], alive: [], skipped: [], tasks: 0, made: 0, estimate: { minutes: 0, measured: false }, head: '', parent: '', ...o,
});
const found = (o: Partial<Extract<HouseFamilyFindResult, { ok: true }>> = {}): HouseFamilyFindResult => ({
    ok: true, hypotheses: [], links: 0, tasks: [], skipped: [], estimate: { minutes: 0, measured: false }, head: '', parent: '', ...o,
});

let data: StromData;
let storage: Storage;

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    setLanguage('en');
    sent.many = []; sent.manyReplies = []; sent.find = []; sent.findReplies = [];
    data = village();
    storage = memoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('document', { getElementById: () => null });
    vi.spyOn(DataManager, 'getData').mockReturnValue(data);
    vi.spyOn(DataManager, 'derived').mockImplementation((_slot, _key, compute) => compute(data));
    vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('t1' as never);
    vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
    vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setResearchDeviceState(null);
});

describe('the rows a family search takes and "nothing new" on this device (spec 145 T34 §4)', () => {
    it('off the tree, no hypothesis, no link of the tree, older than ~100 years', () => {
        const r = research();
        expect(houseFamilyFindRows(data, 'x|1', r, NOW)).toEqual(['h2', 'r1']);
        r.holders[1]!.family = { hypothesis: 'H0012', status: 'rejected' } as unknown as Row['family'];
        expect(houseFamilyFindRows(data, 'x|1', r, NOW)).toEqual(['r1']);
        data.houses = { 'x|1': { links: { r1: { person: 'p0', relation: 'none' } } } } as unknown as StromData['houses'];
        expect(houseFamilyFindRows(data, 'x|1', r, NOW)).toEqual([]);
    });

    it('kept per tree, forgotten on null; holds until more rows than then', () => {
        saveHouseFamilyNothing(storage, 't1', 'x|1', { at: '2026-06-15', rows: 2 });
        expect(JSON.parse(storage.getItem(houseFamilyNothingKey('t1'))!)).toEqual({ 'x|1': { at: '2026-06-15', rows: 2 } });
        expect(loadHouseFamilyNothing(storage, 't2', 'x|1')).toBeNull();
        const rec = loadHouseFamilyNothing(storage, 't1', 'x|1');
        expect([houseFamilyNothingHolds(rec, 2), houseFamilyNothingHolds(rec, null), houseFamilyNothingHolds(rec, 3)]).toEqual([true, true, false]);
        saveHouseFamilyNothing(storage, 't1', 'x|1', null);
        expect(loadHouseFamilyNothing(storage, 't1', 'x|1')).toBeNull();
        storage.setItem(houseFamilyNothingKey('t1'), '{"x|1": {"at": "yesterday", "rows": 1}}');
        expect(loadHouseFamilyNothing(storage, 't1', 'x|1')).toBeNull();
    });
});

describe('a house\'s ⋯: Find family outside the tree, Further back / forward (spec 145 T34 §4, T35 §6)', () => {
    const house = () => collectHouses(data)[0]!;
    const items = (ui: Ui) => (houseMaterialMethods.houseSubItems as (this: unknown, h: unknown, o: null, p: object) => { key: string; html?: string; note?: string }[])
        .call(ui, house(), null, {});
    const keys = (ui: Ui) => items(ui).map(i => i.key).filter(k => k === 'family-find' || k.startsWith('extend-'));

    it('offered with the AI badge and a second line; the Further years from the window', () => {
        const got = items(fakeUi());
        const fam = got.find(i => i.key === 'family-find')!;
        expect(fam.html).toContain('research-ai-badge');
        expect(fam.note).toBe(strings.houses.familyFindNote);
        expect(got.find(i => i.key === 'extend-past')!.note).toBe(strings.houses.extendNotePast(1820));
        expect(got.find(i => i.key === 'extend-future')!.note).toBe(strings.houses.extendNoteFuture(1955));
        expect(got.find(i => i.key === 'extend-past')!.html).toContain('research-ai-badge');
    });

    it('none without the feature, the house not researched, in view mode or a tree that cannot change', () => {
        const ui = fakeUi();
        ui.features = ['house', 'house.window'];
        expect(keys(ui)).toEqual([]);
        ui.features = FEATURES;
        ui.state = 'running';
        expect(keys(ui)).toEqual(['extend-past', 'extend-future']);
        ui.state = 'none';
        expect(keys(ui)).toEqual(['extend-past', 'extend-future']);
        ui.state = 'done';
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(true);
        expect(keys(ui)).toEqual([]);
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(true);
        expect(keys(ui)).toEqual([]);
    });

    it('the family search not without a row off the tree to search; offered for a house whose result is not read', () => {
        const ui = fakeUi();
        ui.research = research({ holders: [row('h1', { person: 'P0001' })], residents: [row('r2', { from: '1950', to: '1990' })] });
        expect(keys(ui)).toEqual(['extend-past', 'extend-future']);
        ui.research = null;
        expect(keys(ui)).toEqual(['family-find']);
    });

    it('a gateway that does not let the agent work: none of them', () => {
        setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: [], features: ['device.houses'] });
        expect(keys(fakeUi())).toEqual([]);
        setResearchDeviceState({ origin: 'https://device.test', trees: [], computer: 'Desk', actions: ['agent.bridge'], features: ['device.houses'] });
        expect(keys(fakeUi())).toEqual(['family-find', 'extend-past', 'extend-future']);
    });

    it('an edge `none` hides its Further, an extension under way both', () => {
        const ui = fakeUi();
        ui.research = research({ window: { from: 1820, to: 1955, past: 'none', future: 'more' } });
        expect(keys(ui)).toEqual(['family-find', 'extend-future']);
        ui.research = research({ window: { from: 1820, to: 1955, past: 'more', future: 'more', extending: { dir: 'past', status: 'running', task: 'T0001' } } });
        expect(keys(ui)).toEqual(['family-find']);
    });

    it('"nothing new" only after an answer without a hypothesis: noted after the state, the item gone until a new row', async () => {
        const ui = fakeUi();
        const note = () => (housePageMethods.houseFamilyNothingHtml as (this: unknown, h: unknown, r: unknown) => string).call(ui, house(), ui.research);
        const ask = () => (housePageMethods.askHouseFamilyFind as (this: unknown, h: unknown) => Promise<void>).call(ui, house());
        expect(note()).toBe('');
        sent.findReplies.push(found({ hypotheses: [{ house: 'x', hypothesis: 'H0012', item: 'h2' }], tasks: [{ id: 'T1', made: true }] as never }));
        await ask();
        expect(sent.find).toHaveLength(1);
        expect(sent.find[0]!.house).toBe('H0001');
        expect(note()).toBe('');
        expect(ui.toasts[ui.toasts.length - 1]).toBe(`${strings.houses.familyFound(1)} ${strings.houses.familyCheckToast}`);
        sent.findReplies.push(found());
        await ask();
        expect(note()).toContain('class="hs-note hs-family-nothing"');
        expect(note()).toContain('nothing new');
        expect(ui.toasts[ui.toasts.length - 1]).toBe(strings.houses.familyNothingToast);
        expect(keys(ui)).toEqual(['extend-past', 'extend-future']);
        // No hypothesis, but rows linked to people of the tree (spec 145 T36): not "nothing new", the note gone.
        sent.findReplies.push(found({ links: 2 }));
        saveHouseFamilyNothing(storage, 't1', house().id, null);
        await ask();
        expect(ui.toasts[ui.toasts.length - 1]).toBe('Linked to people of the tree: 2 rows.');
        expect(note()).toBe('');
        sent.findReplies.push(found({ links: 1, hypotheses: [{ house: 'x', hypothesis: 'H0012', item: 'h2' }] }));
        await ask();
        expect(ui.toasts[ui.toasts.length - 1]).toBe(`Linked to people of the tree: 1 row. ${strings.houses.familyFound(1)}`);
        // A new row off the tree: offered again, the note gone.
        ui.research = research({ residents: [row('r1'), row('r3'), row('r2', { from: '1950', to: '1990' })] });
        expect(note()).toBe('');
        expect(keys(ui)).toContain('family-find');
    });
});

describe('many houses: the family outside the tree and the history further (spec 145 T34 §4, T35 §6)', () => {
    let town: string;
    beforeEach(() => { town = collectHouses(data)[0]!.townKey; });
    const townItems = (ui: Ui) => (housesMethods.houseTownWorkItems as (this: unknown, t: string) => { key: string; html?: string }[]).call(ui, town);
    const ask = (ui: Ui, kind: string) =>
        (housesMethods.askHousesMany as (this: unknown, s: { townKey: string }, k: string) => Promise<void>).call(ui, { townKey: town }, kind);

    it('in the town\'s ⋯ with their counts and the AI badge, only with their features', () => {
        const ui = fakeUi();
        const got = townItems(ui).filter(i => i.key === 'many-family' || i.key === 'many-extend');
        expect(got.map(i => i.key)).toEqual(['many-family', 'many-extend']);
        for (const i of got) expect(i.html).toContain('research-ai-badge');
        expect(got[0]!.html).toContain('(3)');
        ui.features = ['house', 'house.window'];
        expect(townItems(ui).map(i => i.key)).not.toContain('many-family');
        expect(townItems(ui).map(i => i.key)).not.toContain('many-extend');
    });

    it('the family: its follow-up ticked sends no `check`; unticked the hypotheses alone with no AI on the button', async () => {
        const four = { houses: ['a', 'b', 'c'], tasks: 3, estimate: { minutes: 0, measured: false } };
        sent.manyReplies.push(ok(four), ok({ ...four, preview: false, made: 2, found: [{ house: 'a', hypothesis: 'H1', item: 'h2' }] } as never));
        const ui = fakeUi();
        await ask(ui, 'family');
        expect(sent.many.map(c => [c.kind, c.opts])).toEqual([['family', { preview: true }], ['family', { preview: false }]]);
        const opts = ui.confirms[0]![2] as { confirmHtml: string; checkboxes: { id: string; checked: boolean }[] };
        expect(opts.confirmHtml).toContain('research-ai-badge');
        expect(opts.checkboxes.map(c => [c.id, c.checked])).toEqual([['check', true]]);
        expect(ui.toasts[ui.toasts.length - 1]).toContain(strings.houses.familyCheckToast);

        sent.many = [];
        sent.manyReplies.push(ok(four), ok({ ...four, preview: false, found: [] } as never));
        let update: { confirmHtml?: string; message?: string } | undefined;
        ui.onConfirm = (o, u) => {
            (u.confirmChecks as Record<string, boolean>).check = false;
            update = (o.onCheck as (id: string, c: boolean) => typeof update)('check', false);
        };
        await ask(ui, 'family');
        expect(update!.confirmHtml).not.toContain('research-ai-badge');
        expect(update!.message).toContain(strings.houses.many.familyPlain);
        expect(sent.many.map(c => c.opts)).toEqual([{ preview: true }, { preview: false, check: false }]);
        expect(ui.toasts[ui.toasts.length - 1]).toBe(strings.houses.many.familyNothing);
    });

    it('the family of many: only links (spec 145 T36) are said in the preview and are not "nothing new"', async () => {
        const one = { houses: ['a'], tasks: 0, hypotheses: 0, links: 3 };
        sent.manyReplies.push(ok(one), ok({ ...one, preview: false, found: [] }));
        const ui = fakeUi();
        await ask(ui, 'family');
        expect(JSON.stringify(ui.confirms[0])).toContain(strings.houses.many.familyLinks(3));
        expect(ui.toasts[ui.toasts.length - 1]).toBe(strings.houses.familyLinked(3));
    });

    it('the extension: into the past by default, `dir` from its two checkboxes, none ticked the button not usable', async () => {
        const two = { houses: ['a', 'b'], tasks: 2, estimate: { minutes: 30, measured: false } };
        sent.manyReplies.push(ok(two), ok({ ...two, preview: false, made: 2 }));
        const ui = fakeUi();
        await ask(ui, 'extend');
        expect(sent.many.map(c => c.opts)).toEqual([{ preview: true, dir: 'past' }, { preview: false, dir: 'past' }]);
        const opts = ui.confirms[0]![2] as { checkboxes: { id: string; checked: boolean }[] };
        expect(opts.checkboxes.map(c => [c.id, c.checked])).toEqual([['past', true], ['future', false]]);

        sent.many = [];
        sent.manyReplies.push(ok(two), ok(two), ok({ ...two, preview: false, made: 2 }));
        const updates: unknown[] = [];
        ui.onConfirm = async (o, u) => {
            const checks = u.confirmChecks as Record<string, boolean>;
            const on = o.onCheck as (id: string, c: boolean) => unknown;
            checks.past = false;
            updates.push(await on('past', false));
            checks.future = true;
            updates.push(await on('future', true));
            checks.past = true;
        };
        await ask(ui, 'extend');
        expect(updates[0]).toEqual({ disabled: true });
        expect(updates[1]).toMatchObject({ disabled: false });
        expect(sent.many.map(c => c.opts)).toEqual([{ preview: true, dir: 'past' }, { preview: true, dir: 'future' }, { preview: false, dir: 'both' }]);
    });
});
