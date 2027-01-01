/**
 * spec 145 T31 §3.3–§3.5: a house's research actions besides its main one (their order and when each is offered), the
 * state "not known to the research yet" (only once its list is read), "Location not found" in the row, and an open
 * row's detail: the main action, the location not found with "Set the location by hand…", the quiet sentence and the
 * other research actions as links.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { houseStateHtml, houseStateMethods, houseStoryLookHtml } from '../ui/house-state-ui.js';
import { housePageMethods } from '../ui/house-page-ui.js';
import { houseMaterialMethods } from '../ui/house-material-ui.js';
import { sanitizeHouseRow, type HouseListRow } from '../house-bridge.js';
import { DataManager } from '../data.js';
import { setLanguage, strings } from '../strings.js';
import type { TreeHouse } from '../houses.js';

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const base = { key: 'lhota|14', place: { key: 'lhota', name: 'Lhota' }, house: '14', persons: 2 };
const row = (state: string, summary: Record<string, unknown> = {}): HouseListRow => sanitizeHouseRow({ ...base, state, summary })!;
const NOT_FOUND = { locate: 'notFound', locateTask: 'T0042', locateSteps: 'try the cadastre of 1842' };
const house = (init: Partial<TreeHouse> = {}): TreeHouse => ({
    id: 'lhota|14', ref: { town: 'Lhota', house: 'čp. 14' }, townKey: 'lhota', text: 'čp. 14',
    numbers: [], facts: [], surnames: [], generations: 3, persons: 2, personIds: [], marriedIn: [], overThreshold: true, ...init,
} as TreeHouse);

/** A UI of the given methods with the rest answered by `own` (anything else: a silent stub). */
function fakeUi(methods: object, own: Record<string, unknown>): Record<string, unknown> {
    return new Proxy(own, {
        get(t, k) {
            if (k in t) return t[k as string];
            if (k in methods) return (methods as Record<PropertyKey, unknown>)[k];
            return vi.fn(() => '');
        },
    });
}

beforeEach(() => {
    setLanguage('en');
    vi.spyOn(DataManager, 'getData').mockReturnValue({ persons: {}, partnerships: {} } as never);
    vi.spyOn(DataManager, 'housesReadOnly').mockReturnValue(false);
    vi.spyOn(DataManager, 'isBrowse').mockReturnValue(false);
});
afterEach(() => vi.restoreAllMocks());

describe('The state of a house the research does not know, and its location not found (§3.4, §3.5)', () => {
    it('"not known to the research yet" only when asked for (the list read), never for a listed house', () => {
        expect(houseStateHtml(null, { lang: 'en' })).toBe('');
        expect(houseStateHtml(null, { lang: 'en', unknown: true })).toBe('<span class="hs is-text" data-state="unknown">not known to the research yet</span>');
        expect(text(houseStateHtml({ state: 'none' }, { lang: 'en', unknown: true }))).toBe('not researched');
        setLanguage('cs');
        expect(text(houseStateHtml(undefined, { lang: 'cs', unknown: true }))).toBe('výzkum ho zatím nezná');
    });

    it('the row\'s tag "Location not found" in place of "Location"; a point of its own wins', () => {
        expect(houseStoryLookHtml(null, null, false, true)).toBe('<span class="hs-more"><span class="hs is-muted" data-location="notFound">Location not found</span></span>');
        expect(text(houseStoryLookHtml(null, null, true, true))).toBe('Location');
        expect(houseStoryLookHtml(null, null, false, false)).toBe('');
    });

    it('a location known only roughly (1224): its own tag, a button where it can be set by hand; not found and exact win', () => {
        expect(houseStoryLookHtml(null, null, false, false, 'tag')).toBe('<span class="hs-more"><span class="hs is-muted" data-location="rough">Location only by municipality</span></span>');
        const hand = houseStoryLookHtml(null, null, false, false, 'hand');
        expect(hand).toContain('<button type="button" class="hs is-muted house-locate-hand" data-location="rough" title="Set the location by hand…">');
        expect(text(hand)).toBe('Location only by municipality');
        // A guess the research wrote as not found: the rough point's tag, still a button.
        expect(houseStoryLookHtml(null, null, false, true, 'hand')).toBe(hand);
        expect(text(houseStoryLookHtml(null, null, false, true, 'tag'))).toBe('Location only by municipality');
        expect(text(houseStoryLookHtml(null, null, true, false, 'hand'))).toBe('Location');
    });
});

describe('A house\'s other research actions (§3.3)', () => {
    const items = (r: HouseListRow | null, opts: { page?: boolean } = {}, offers: Record<string, boolean> = {}): string[] => {
        const ui = fakeUi(houseMaterialMethods, {
            houseResearchBridge: () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features: ['house'] }),
            houseResearchRow: () => r,
            houseDone: houseStateMethods.houseDone,
            houseLocateOffered: () => offers.locate ?? true,
            housePageFindOffered: () => offers.find ?? true,
            housePageTakeOffered: () => true,
            houseStoryPossible: () => true,
            houseLocateHandOffered: () => offers.hand ?? false,
            houseChatPossible: () => true,
        });
        return (houseMaterialMethods.houseSubItems as (this: unknown, h: TreeHouse, o: null, p: object) => { key: string }[])
            .call(ui, house(), null, opts).map(it => it.key);
    };

    it('in the menus\' order; taking over the picture only on the house\'s page; the story once researched', () => {
        expect(items(row('done'))).toEqual(['locate', 'find-portrait', 'story', 'chat']);
        expect(items(row('done'), { page: true })).toEqual(['locate', 'find-portrait', 'take-picture', 'story', 'chat']);
        expect(items(row('none'))).toEqual(['locate', 'find-portrait', 'chat']);
        expect(items(null)).toEqual(['locate', 'find-portrait', 'chat']);
    });

    it('no portrait while the house\'s research is queued or under way (it looks it up itself)', () => {
        expect(items(row('queued'))).toEqual(['locate', 'chat']);
        expect(items(row('running'))).toEqual(['locate', 'chat']);
    });

    it('location not found: "Set the location by hand…" in place of looking it up', () => {
        expect(items(row('done', NOT_FOUND), {}, { locate: false, hand: true })).toEqual(['find-portrait', 'story', 'locate-hand', 'chat']);
    });
});

describe('An open row\'s research detail (§3.3–§3.5)', () => {
    const detail = (r: HouseListRow | null, own: Record<string, unknown> = {}, h = house()): string => {
        const ui = fakeUi(houseStateMethods, {
            houseResearchBridge: () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features: ['house', 'house.locate.notFound'] }),
            houseResearchRow: () => r,
            houseStatesRead: () => true,
            houseActionHtml: () => '<button type="button" class="house-req" data-house-act="research">Research the house…</button>',
            houseLocated: () => false,
            housePointState: () => 'none',
            houseLocateHandOffered: () => true,
            houseTreeUnsent: () => false,
            houseSubItems: () => [
                { key: 'locate', label: 'Look up house location' }, { key: 'find-portrait', label: 'Look up house portrait' },
                { key: 'locate-hand', label: 'Set the location by hand…' }, { key: 'chat', label: 'Discuss', html: '<b>Discuss</b>' },
            ],
            renderHouseMaterialsHtml: () => '',
            houseResearchOf: () => null,
            ...own,
        });
        return (houseStateMethods.renderHouseResearchDetail as (this: unknown, h: TreeHouse) => string).call(ui, h);
    };

    it('not researched: the state and the main action, what the research does, the other actions as links', () => {
        const html = detail(row('none'));
        expect(html).toContain('<div class="house-research-state"><span class="hs is-text" data-state="none">not researched</span><button type="button" class="house-req"');
        expect(html).toContain(`<p class="house-research-note">${strings.houses.req.whatShort}</p>`);
        expect(html).toContain('<div class="house-research-acts"><button type="button" class="house-research-act" data-house-sub="locate">Look up house location</button>'
            + '<button type="button" class="house-research-act" data-house-sub="find">Look up house portrait</button>'
            + '<button type="button" class="house-research-act" data-house-sub="chat"><b>Discuss</b></button></div>');
        // "Set the location by hand…" stands beside its state, not among the links.
        expect(html).not.toContain('data-house-sub="locate-hand"');
    });

    /** The bridge's `GET /houses/<key>` answering `status` (a house of the tree's facts alone: 200, state none). */
    const answer = (status: number) => {
        const known = { id: 'A0007', key: 'lhota|14', place: { key: 'lhota', name: 'Lhota' }, house: '14', state: 'none', persons: [],
            numbers: [], timeline: [], holders: [], residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], materials: [],
            summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 }, rev: 'r1' };
        const body = status === 200 ? known : { error: 'No such house.', code: 'house.unknown' };
        return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));
    };
    const bridgeAt = (base: string) => ({
        houseResearchBridge: () => ({ researchId: 'r1', base, features: ['house', 'house.locate.notFound'] }),
        researchStatusOf: () => ({ head: 'h1' }),
    });

    it('a house without a row of the list is not one the research does not know: "not researched", what it does, its action (drobnosti 20 Dec 2026)', async () => {
        const fetched = answer(200);
        const changed = vi.fn();
        const own = { ...bridgeAt('http://127.0.0.1:2'), houseStatesChanged: changed };
        const first = detail(null, own);
        expect(first).toContain('data-state="none"');
        expect(first).not.toContain('data-state="unknown"');
        expect(first).toContain(strings.houses.req.whatShort);
        // The research asked once: GET /houses/<key>, a house of the tree's facts alone it answers.
        await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
        expect(String(fetched.mock.calls[0][0])).toMatch(/^http:\/\/127\.0\.0\.1:2\/houses\/lhota%7C14(\?|$)/);
        await Promise.resolve();
        expect(detail(null, own)).not.toContain('data-state="unknown"');
        expect(changed).not.toHaveBeenCalled();
        // Known at the same head: not asked again.
        expect(fetched).toHaveBeenCalledTimes(1);
    });

    it('a house the research does not know (GET /houses/<key> 404): its state and why (changes not sent, or not found in its copy)', async () => {
        answer(404);
        const changed = vi.fn();
        const own = { ...bridgeAt('http://127.0.0.1:3'), houseStatesChanged: changed };
        expect(detail(null, own)).not.toContain('data-state="unknown"');
        // Heard: the detail drawn again.
        await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
        expect(detail(null, own)).toContain('data-state="unknown"');
        expect(detail(null, { ...own, houseTreeUnsent: () => true })).toContain(strings.houses.req.unknownUnsentShort);
        expect(detail(null, own)).toContain(strings.houses.req.unknownMissing);
        // Before the list is read: no word of it.
        expect(detail(null, { ...own, houseStatesRead: () => false })).not.toContain('data-state="unknown"');
    });

    it('below the threshold: the sentence about the threshold, queued too', () => {
        expect(detail(row('queued'), {}, house({ overThreshold: false }))).toContain(`<p class="house-research-note">${strings.houses.req.belowShort}</p>`);
        expect(detail(row('queued'))).not.toContain('house-research-note');
    });

    it('location not found: a second state with "Set the location by hand…", the agent\'s steps and the task waiting', () => {
        const html = detail(row('done', NOT_FOUND));
        expect(html).toContain('<div class="house-research-state"><span class="hs is-wait" data-state="locate-none">location not found</span>'
            + '<button type="button" class="hs-act house-locate-hand">Set the location by hand…</button></div>');
        expect(html).toContain('<p class="house-research-note">Agent: try the cadastre of 1842 The task waits in Awaiting action.</p>');
        // A tree that cannot change: the state without the button; a point of its own: nothing of it.
        expect(detail(row('done', NOT_FOUND), { houseLocateHandOffered: () => false })).not.toContain('house-locate-hand');
        expect(detail(row('done', NOT_FOUND), { houseLocated: () => true })).not.toContain('locate-none');
        // A point the research has too does not make a location not found a known one (1224).
        const guess = detail(row('done', { ...NOT_FOUND, located: true }), { housePointState: () => 'rough' });
        expect(guess).toContain('data-state="locate-rough">Location only by municipality</span><button type="button" class="hs-act house-locate-hand">');
        expect(guess).not.toContain('locate-none');
        expect(guess).toContain(strings.houses.req.locateTaskWaits);
        // Known only roughly (1224): its state with the same button, no task waits for it.
        const rough = detail(row('done'), { housePointState: () => 'rough' });
        expect(rough).toContain('data-state="locate-rough">Location only by municipality</span><button type="button" class="hs-act house-locate-hand">');
        expect(rough).not.toContain(strings.houses.req.locateTaskWaits);
        // Without the research's feature the summary says nothing.
        expect(detail(row('done', NOT_FOUND), { houseResearchBridge: () => ({ researchId: 'r1', base: 'x', features: ['house'] }) })).not.toContain('locate-none');
    });

    it('a click on a link runs the same action as the ⋯; "Set the location by hand…" opens the house\'s map', () => {
        const run = vi.fn();
        const hand = vi.fn();
        const ui = fakeUi(houseStateMethods, {
            houseSubItems: () => [{ key: 'find-portrait', label: 'f', run }],
            houseLocateByHand: hand,
        });
        const click = houseStateMethods.houseSubActClick as (this: unknown, t: unknown, h: TreeHouse) => boolean;
        const btn = { dataset: { houseSub: 'find' } };
        expect(click.call(ui, { closest: (s: string) => (s.startsWith('.house-research-act') ? btn : null) }, house())).toBe(true);
        expect(run).toHaveBeenCalledOnce();
        const overlay = { id: 'houses-modal' };
        // The same button in the detail and the list's tag of a location known only roughly (1224).
        const slot = houseStateMethods.houseStateSlotClick as typeof click;
        expect(slot.call(ui, { closest: (s: string) => (s === '.house-locate-hand' ? {} : s === '.modal-overlay' ? overlay : null) }, house())).toBe(true);
        expect(hand).toHaveBeenCalledWith(expect.objectContaining({ id: 'lhota|14' }), 'houses-modal');
        expect(click.call(ui, { closest: () => null }, house())).toBe(false);
    });
});

describe('"Look up house portrait" (spec 145 T15)', () => {
    it('is not offered of a house the research does not know: its state says why', () => {
        const offered = (unknown: boolean): boolean => (housePageMethods.housePageFindOffered as (this: unknown, h: TreeHouse) => boolean).call(fakeUi(housePageMethods, {
            houseResearchBridge: () => ({ researchId: 'r1', base: 'http://127.0.0.1:1', features: ['house', 'house.findPicture'] }),
            houseResearchRow: () => null,
            houseResearchUnknown: () => unknown,
            houseLookFind: () => null,
        }), house());
        expect([offered(false), offered(true)]).toEqual([true, false]);
    });
});
