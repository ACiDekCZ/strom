/**
 * A town's houses at once in the Houses window's town ⋯ (spec 145 T18): "Look up house locations", "Find the
 * houses' history…", "Write stories about the houses" before the portraits, each only with its feature and with the
 * AI badge alone; each asks the research's preview first, says what it found in a dialog (count, sessions, time,
 * the price only when measured, the houses left out by reason) and on a yes sends the same houses without it.
 * Nothing to do is a sentence, not an error. Invented village Ves Lipnice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseManyResult } from '../house-bridge.js';
import type { Person, PersonId, StromData } from '../types.js';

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
const { housesMethods, houseManySkippedLines, houseManyNoneText, HOUSE_MANY_ORDER } = await import('../ui/houses-ui.js');
const { collectHouses } = await import('../houses.js');
const { housePortraitMethods } = await import('../ui/house-portrait-ui.js');
const { houseStateMethods } = await import('../ui/house-state-ui.js');
const { strings, setLanguage, getCurrentLanguage } = await import('../strings.js');

function village(): StromData {
    const persons: Record<string, Person> = {};
    for (let i = 0; i < 4; i++) {
        const id = `p${i}`;
        persons[id] = {
            id: id as PersonId, firstName: `Osoba${i}`, lastName: 'Lipenský', gender: 'male', isPlaceholder: false,
            parentIds: [], childIds: [], partnerships: [], birthPlace: 'Ves Lipnice', birthAddress: `čp. ${i + 1}`, birthDate: String(1850 + i),
        };
    }
    return { persons, partnerships: {}, version: 1 } as unknown as StromData;
}

const ALL = ['house', 'house.findPicture', 'house.manualTask', 'house.locate', 'house.requestMany', 'house.storyMany'];

function fakeUi(features: string[], confirm = true): Record<string, unknown> & { toasts: string[]; confirms: unknown[][] } {
    const own: Record<string, unknown> & { toasts: string[]; confirms: unknown[][] } = {
        toasts: [], confirms: [],
        escapeHtml: (t: string) => t,
        houseResearchBridge: () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features }),
        // No research off (spec 172): without the bridge there is no research at all.
        researchLiveBadgeState: () => null,
        // Every house with only its portrait looked up, none with a history, a story or a point: each action of the town
        // has something to take.
        houseStatesRead: () => true,
        houseResearchUnknown: () => false,
        houseResearchRow: () => ({ state: 'done', work: 'house', persons: 1, place: { id: 'L0001' }, summary: {} }),
        housePageResearch: () => null,
        houseResearchRead: () => null,
        houseDoneOf: () => null,
        houseRequestKey: (h: { id: string }) => h.id,
        showToast(text: string) { own.toasts.push(text); },
        async showConfirm(...a: unknown[]) {
            own.confirms.push(a);
            own.confirmChecks = Object.fromEntries(((a[2] as { checkboxes?: { id: string; checked: boolean }[] })?.checkboxes ?? []).map(c => [c.id, c.checked]));
            return confirm;
        },
        confirmChecks: {},
        loadHouseStates: vi.fn(async () => {}),
        houseTasksRefused: vi.fn(),
    };
    return new Proxy(own, {
        get(t, k) {
            if (k in t) return t[k as string];
            if (k in housesMethods) return (housesMethods as Record<PropertyKey, unknown>)[k];
            if (['houseLocated', 'housePointState', 'houseDone', 'houseShownRow'].includes(String(k))) return (houseStateMethods as Record<PropertyKey, unknown>)[k];
            return (housePortraitMethods as Record<PropertyKey, unknown>)[k];
        },
        set(t, k, v) { t[k as string] = v; return true; },
    }) as typeof own;
}

const ok = (o: Partial<Extract<HouseManyResult, { ok: true }>>): HouseManyResult => ({
    ok: true, preview: true, houses: [], alive: [], skipped: [], tasks: 0, made: 0, estimate: { minutes: 0, measured: false }, head: '', parent: '', ...o,
});

describe('a town\'s houses at once (spec 145 T18)', () => {
    let data: StromData;
    let town: string;

    beforeEach(() => {
        sent.calls = [];
        sent.replies = [];
        data = village();
        town = collectHouses(data)[0]!.townKey;
        vi.spyOn(DataManager, 'getData').mockReturnValue(data);
        vi.spyOn(DataManager, 'derived').mockImplementation((_slot, _key, compute) => compute(data));
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
        vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
    });

    afterEach(() => { vi.restoreAllMocks(); });

    const items = (ui: Record<string, unknown>) =>
        (housesMethods.houseTownMenuItems as (this: unknown, t: string) => { key: string; html?: string }[]).call(ui, town);
    const ask = (ui: Record<string, unknown>, kind: string) =>
        (housesMethods.askHousesMany as (this: unknown, s: { townKey: string }, k: string) => Promise<void>).call(ui, { townKey: town }, kind);

    it('the ⋯ in the order locate, history, story, then the portraits; each only with its feature, with the AI badge', () => {
        expect(HOUSE_MANY_ORDER).toEqual(['locate', 'request', 'story', 'family', 'extend']);
        const all = items(fakeUi(ALL));
        // Manual tasks are gone (spec 145 T28 §5): the street view and its snapshot are on the house's page.
        expect(all.map(i => i.key)).toEqual(['many-locate', 'many-request', 'many-story', 'find']);
        for (const i of all.slice(0, 3)) expect(i.html).toContain('research-ai-badge');
        // Each with the count of the town's houses it takes (spec 145 T31 §2.2).
        expect(all[1]!.html).toContain('Research the unresearched');
        expect(all[1]!.html).toContain('(4)…');
        expect(items(fakeUi(['house', 'house.storyMany'])).map(i => i.key)).toEqual(['many-story']);
        expect(items(fakeUi(['house', 'house.request', 'house.story']))).toEqual([]);
    });

    it('a house whose location is known only by the municipality stays among those to locate (1224)', () => {
        const ui = fakeUi([...ALL, 'house.locationOk']);
        const rough = new Set(collectHouses(data).slice(0, 1).map(h => h.id));
        ui.houseResearchRow = (h: { id: string }) => ({ state: 'done', summary: { located: true, locationOk: !rough.has(h.id as never) } });
        const count = () => (housesMethods.housesManyCounts as (this: unknown, m: unknown) => { locate: number }).call(ui, collectHouses(data)).locate;
        expect(count()).toBe(1);
        // An older research: a point is a point, as before.
        ui.houseResearchBridge = () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features: ALL });
        expect(count()).toBe(0);
    });

    it('"Go through the town\'s houses (N)" first, also without a research, only for houses with a point (spec 145 T28 §4)', () => {
        const located = collectHouses(data).slice(0, 2);
        data.houses = Object.fromEntries(located.map(h => [h.id, { location: { lat: 49.5, lng: 15.2, how: 'manual' } }])) as StromData['houses'];
        const all = items(fakeUi(ALL));
        expect(all.map(i => i.key)).toEqual(['walk', 'many-locate', 'many-request', 'many-story', 'find']);
        expect((all[0] as { label?: string }).label).toBe(strings.houses.portrait.walkMenu(2));
        expect(all[0]!.html).toBeUndefined();
        const without = fakeUi(ALL);
        without.houseResearchBridge = () => null;
        expect(items(without).map(i => i.key)).toEqual(['walk']);
        vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(true);
        expect(items(fakeUi(ALL))).toEqual([]);
    });

    it('the dialog from the preview: count with the houses in the queue, sessions, time, no price unmeasured, the left out by reason; a yes sends without preview', async () => {
        sent.replies.push(ok({ houses: ['ves-lipnice|1', 'ves-lipnice|2'], alive: ['ves-lipnice|3'], tasks: 1, estimate: { minutes: 10, measured: false },
            skipped: [{ house: 'ves-lipnice|4', reasonCode: 'house.locate.history' }] }));
        sent.replies.push(ok({ preview: false, houses: ['ves-lipnice|1', 'ves-lipnice|2'], alive: ['ves-lipnice|3'], made: 1, tasks: 1 }));
        const ui = fakeUi(ALL);
        await ask(ui, 'locate');
        expect(sent.calls.map(c => c.opts)).toEqual([{ preview: true }, { preview: false }]);
        expect(sent.calls[0]!.houses).toHaveLength(4);
        const [message, title, opts] = ui.confirms[0] as [string, string, { confirmLabel: string; confirmHtml: string; list: { lead: string; items: string[] }; checkboxes?: unknown }];
        const M = strings.houses.many;
        expect(message).toContain(M.body('locate', 3));
        expect(message).toContain(M.alive(1));
        expect(message).not.toContain('USD');
        expect(message).toContain(M.queueTop);
        expect(title).toContain('Ves Lipnice');
        expect(opts.confirmLabel).toBe(M.go('locate'));
        expect(opts.confirmHtml).toContain('research-ai-badge');
        expect(opts.list).toEqual({ lead: M.skippedLead, items: [M.reasonLine(M.reason('house.locate.history'), 1)] });
        expect(opts.checkboxes).toBeUndefined();
        expect(ui.toasts).toEqual([M.toast('locate', 3)]);
    });

    it('the histories: the price once measured, "On top of the queue" ticked and sent as top', async () => {
        sent.replies.push(ok({ houses: ['ves-lipnice|1'], tasks: 1, estimate: { minutes: 50, usd: 1.25, measured: true } }));
        sent.replies.push(ok({ preview: false, houses: ['ves-lipnice|1'], made: 1, tasks: 1 }));
        const ui = fakeUi(ALL);
        await ask(ui, 'request');
        const [message, , opts] = ui.confirms[0] as [string, string, { checkboxes: { id: string; label: string; checked: boolean }[] }];
        expect(message).toContain('USD');
        expect(opts.checkboxes).toEqual([expect.objectContaining({ id: 'top', label: strings.houses.many.top, checked: true })]);
        expect(sent.calls[1]!.opts).toEqual({ preview: false, top: true });
    });

    it('nothing to do is a sentence with the reasons, no dialog and no write; Cancel writes nothing', async () => {
        sent.replies.push(ok({ skipped: [{ house: 'ves-lipnice|1', reasonCode: 'house.story.early' }, { house: 'ves-lipnice|2', reasonCode: 'house.story.early' }] }));
        const ui = fakeUi(ALL);
        await ask(ui, 'story');
        expect(ui.confirms).toHaveLength(0);
        expect(sent.calls).toHaveLength(1);
        const M = strings.houses.many;
        expect(ui.toasts[0]).toBe(`${M.none('story')} History not researched yet: 2.`);

        sent.replies.push(ok({ houses: ['ves-lipnice|1'], tasks: 1 }));
        const no = fakeUi(ALL, false);
        await ask(no, 'story');
        expect(sent.calls).toHaveLength(2);
        expect(no.toasts).toEqual([]);
    });

    it('the reasons summed one line each, an unknown code as another reason', () => {
        const M = strings.houses.many;
        expect(houseManySkippedLines([
            { house: 'A1', reasonCode: 'house.located' }, { house: 'A2', reasonCode: 'house.located' }, { house: 'A3', reasonCode: 'house.weird' },
        ])).toEqual([M.reasonLine(M.reason('house.located'), 2), M.reasonLine(M.reason('house.weird'), 1)]);
        expect(M.reason('house.weird')).toBe(M.reason(''));
    });

    it('nothing to do: each reason a sentence of its own with a capital letter (1216), in every language', () => {
        const skipped = [
            { house: 'A1', reasonCode: 'house.located' }, { house: 'A2', reasonCode: 'house.locate.history' }, { house: 'A3', reasonCode: 'house.located' },
        ];
        const before = getCurrentLanguage();
        const want = {
            en: 'None of the town’s houses needs its location looked up. Location known already: 2. The house’s research waiting in the queue finds its location too: 1.',
            cs: /^Žádný z domů obce nepotřebuje dohledat polohu\. Poloha už je známá: 2\. \p{Lu}[^.]*: 1\.$/u,
            de: /^Kein Haus des Ortes braucht eine Lagesuche\. Lage schon bekannt: 2\. \p{Lu}[^.]*: 1\.$/u,
            pl: /^Żaden dom miejscowości nie potrzebuje wyszukania położenia\. Położenie już znane: 2\. \p{Lu}[^.]*: 1\.$/u,
        } as const;
        try {
            for (const [lang, text] of Object.entries(want)) {
                setLanguage(lang as 'en');
                const got = houseManyNoneText('locate', skipped);
                if (typeof text === 'string') expect(got).toBe(text);
                else expect(got).toMatch(text);
                // No reason after a full stop in small letters.
                expect(got).not.toMatch(/\. \p{Ll}/u);
            }
        } finally {
            setLanguage(before);
        }
    });
});
