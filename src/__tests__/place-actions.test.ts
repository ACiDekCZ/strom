import { describe, it, expect } from 'vitest';
import { mapBarState, mapBubbleResearch, mapPlacesToFind, placeMenu, placeMenuBadge } from '../place-actions.js';
import type { PlaceIdentity, PlaceState } from '../place-identity.js';
import { placeGeoHash } from '../place-records.js';
import { strings } from '../strings.js';

const id = (state: PlaceState, extra: Partial<PlaceIdentity> = {}): PlaceIdentity =>
    ({ state, located: ['placed', 'verified', 'check', 'town'].includes(state), ...extra });
const actions = (m: ReturnType<typeof placeMenu>): string[] => m.items.map(i => i.action);

describe('mapBarState', () => {
    it('before the lookup: look up on the map, in the research (spec 058) and Places', () => {
        expect(mapBarState({ shown: 10, missing: 4, missingTried: 0, access: 'ok', confirm: 2, look: 3 }))
            .toEqual({ after: false, actions: ['geocode', 'research', 'places'] });
        // A new place the lookup did not try yet keeps the map's own lookup.
        expect(mapBarState({ shown: 10, missing: 4, missingTried: 3, access: 'ok', confirm: 0, look: 4 }).after).toBe(false);
    });

    it('before the lookup: the research\'s step stands with any research, not without one or with nothing to look up', () => {
        for (const access of ['phone', 'elsewhere', 'old'] as const) {
            expect(mapBarState({ shown: 10, missing: 4, missingTried: 0, access, confirm: 0, look: 2 }).actions)
                .toEqual(['geocode', 'research', 'places']);
        }
        expect(mapBarState({ shown: 10, missing: 4, missingTried: 0, access: 'none', confirm: 0, look: 4 }).actions)
            .toEqual(['geocode', 'places']);
        // Every place without a location is queued, worked on or waiting for an answer: nothing to queue twice.
        expect(mapBarState({ shown: 10, missing: 4, missingTried: 0, access: 'ok', confirm: 1, look: 0 }).actions)
            .toEqual(['geocode', 'places']);
    });

    it('everything placed: Places only', () => {
        expect(mapBarState({ shown: 10, missing: 0, missingTried: 0, access: 'ok', confirm: 0, look: 0 }))
            .toEqual({ after: false, actions: ['places'] });
    });

    it('after the lookup with the research here: in the research, to confirm, Places (three at most)', () => {
        expect(mapBarState({ shown: 14, missing: 4, missingTried: 4, access: 'ok', confirm: 2, look: 2 }))
            .toEqual({ after: true, actions: ['research', 'confirm', 'places'] });
        expect(mapBarState({ shown: 14, missing: 4, missingTried: 4, access: 'ok', confirm: 0, look: 4 }).actions)
            .toEqual(['research', 'places']);
        expect(mapBarState({ shown: 14, missing: 4, missingTried: 4, access: 'ok', confirm: 4, look: 0 }).actions)
            .toEqual(['confirm', 'places']);
    });

    it('after the lookup with the research elsewhere: the step stays (it says where it goes), to confirm stays', () => {
        for (const access of ['phone', 'elsewhere', 'old'] as const) {
            expect(mapBarState({ shown: 14, missing: 4, missingTried: 4, access, confirm: 3, look: 1 }).actions).toEqual(['research', 'confirm', 'places']);
        }
    });

    it('after the lookup without a research: Places only', () => {
        expect(mapBarState({ shown: 14, missing: 4, missingTried: 4, access: 'none', confirm: 3, look: 4 }))
            .toEqual({ after: true, actions: ['places'] });
    });
});

describe('mapPlacesToFind', () => {
    it('the bulk "Find N places on the map" leaves out the places the map did not find (D2), N counts without them', () => {
        const missing = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
        expect(mapPlacesToFind(missing, undefined).map(p => p.key)).toEqual(['a', 'b', 'c']);
        expect(mapPlacesToFind(missing, { b: { at: '2026-12-05' } }).map(p => p.key)).toEqual(['a', 'c']);
        expect(mapPlacesToFind(missing, { a: {}, b: {}, c: {} })).toEqual([]);
    });
});

describe('mapBubbleResearch', () => {
    const geo = { lat: 49.6, lon: 15.4, label: 'Lhota' };

    it('a check mark: the block, Check in the research with the research here; Why here › for every source', () => {
        expect(mapBubbleResearch(id('check', { origin: 'research' }), 'ok', 'en'))
            .toEqual({ check: true, checkResearch: true, whyHere: true, note: false, sure: null });
        expect(mapBubbleResearch(id('check', { origin: 'map' }), 'phone', 'en'))
            .toEqual({ check: true, checkResearch: false, whyHere: true, note: true, sure: strings.places.sure.map });
    });

    it('a check mark on a place placed by hand: Keep and Change only', () => {
        expect(mapBubbleResearch(id('check', { origin: 'hand' }), 'ok', 'en'))
            .toMatchObject({ check: true, checkResearch: false, whyHere: true, note: false });
    });

    it('the map placed it: Check in the research', () => {
        expect(mapBubbleResearch(id('placed', { origin: 'map' }), 'ok', 'en').checkResearch).toBe(true);
        expect(mapBubbleResearch(id('placed', { origin: 'map' }), 'none', 'en'))
            .toEqual({ check: false, checkResearch: false, whyHere: true, note: false, sure: strings.places.sure.map });
    });

    it('the research placed it: Why here with its own why (no sentence of the source), no Check', () => {
        expect(mapBubbleResearch(id('verified', { origin: 'research' }), 'ok', 'en'))
            .toEqual({ check: false, checkResearch: false, whyHere: true, note: false, sure: null });
        expect(mapBubbleResearch(id('placed', { origin: 'hand', at: '2026-11-12' }), 'ok', 'en'))
            .toEqual({ check: false, checkResearch: false, whyHere: true, note: false, sure: strings.places.sure.hand('12 Nov 2026') });
    });

    it('how sure, for every source (§6): picked, decided, unknown; Keep of a check confirms the map\'s own', () => {
        expect(mapBubbleResearch(id('placed', { origin: 'pick', at: '2026-11-20' }), 'ok', 'en').sure).toBe(strings.places.sure.pick('20 Nov 2026'));
        expect(mapBubbleResearch(id('placed', { origin: 'decided' }), 'ok', 'en').sure).toBe(strings.places.sure.decided);
        expect(mapBubbleResearch(id('placed', { origin: 'unknown' }), 'ok', 'en').sure).toBe(strings.places.sure.unknown);
        expect(mapBubbleResearch(id('placed', { origin: 'map', keptAt: placeGeoHash(geo) }), 'ok', 'en', geo).sure).toBe(strings.places.sure.kept);
        expect(mapBubbleResearch(id('none'), 'ok', 'en')).toMatchObject({ whyHere: false, sure: null });
    });
});

describe('placeMenu', () => {
    it('the badge: places without a location in any state, and a location to check (its "!")', () => {
        for (const s of ['none', 'missed', 'queued', 'running', 'confirm', 'undet', 'check'] as const) expect(placeMenuBadge(id(s))).toBe(true);
        for (const s of ['placed', 'verified', 'town'] as const) expect(placeMenuBadge(id(s))).toBe(false);
    });

    it('to confirm: answer in Waiting first, never the note', () => {
        const m = placeMenu(id('confirm'), 'phone');
        expect(actions(m)).toEqual(['answer', 'find', 'places']);
        expect(m.items[0].primary).toBe(true);
        expect(m.note).toBe(false);
    });

    it('no location (§7): Find on the map first, in the research, by hand, Open in Places; the research only here', () => {
        expect(actions(placeMenu(id('none'), 'ok'))).toEqual(['find', 'look', 'hand', 'places']);
        expect(placeMenu(id('none'), 'ok').items[0].primary).toBe(true);
        expect(placeMenu(id('none'), 'ok').items.find(i => i.action === 'look')?.research).toBe(true);
        expect(actions(placeMenu(id('missed'), 'ok'))).toEqual(['find', 'look', 'hand', 'places']);
        for (const access of ['phone', 'elsewhere', 'old'] as const) {
            const m = placeMenu(id('none'), access);
            expect(actions(m)).toEqual(['find', 'hand', 'places']);
            expect(m.note).toBe(true);
        }
    });

    it('a location to check (§7): show, keep, change, check in the research, Open in Places', () => {
        const m = placeMenu(id('check', { origin: 'map' }), 'ok');
        expect(actions(m)).toEqual(['show', 'keep', 'change', 'check', 'places']);
        expect(m.items.find(i => i.action === 'check')?.research).toBe(true);
        expect(m.items.find(i => i.primary)?.action).toBe('keep');
        // Not here: no research step, the sentence of where it goes.
        const phone = placeMenu(id('check', { origin: 'map' }), 'phone');
        expect(actions(phone)).toEqual(['show', 'keep', 'change', 'places']);
        expect(phone.note).toBe(true);
        // A location a person decided is never the research's to check: no step and no sentence.
        for (const origin of ['hand', 'pick', 'decided'] as const) {
            const own = placeMenu(id('check', { origin }), 'ok');
            expect(actions(own)).toEqual(['show', 'keep', 'change', 'places']);
            expect(placeMenu(id('check', { origin }), 'phone').note).toBe(false);
        }
    });

    it('without a research: no research step and no note', () => {
        for (const s of ['none', 'missed', 'queued', 'undet', 'check'] as const) {
            const m = placeMenu(id(s, { origin: 'map' }), 'none');
            expect(m.items.some(i => i.research)).toBe(false);
            expect(m.note).toBe(false);
        }
    });

    it('an event at a house of the tree: its history last, never a step of the research (spec 030 §5)', () => {
        expect(actions(placeMenu(id('none'), 'ok', true))).toEqual(['find', 'look', 'hand', 'places', 'house']);
        expect(actions(placeMenu(id('running'), 'none', true))).toEqual(['places', 'house']);
        expect(placeMenu(id('none'), 'ok', true).items.find(i => i.action === 'house')).toEqual({ action: 'house', primary: false, research: false });
        expect(actions(placeMenu(id('none'), 'ok'))).not.toContain('house');
    });

    it('queued: remove from the queue with the research here', () => {
        expect(actions(placeMenu(id('queued'), 'ok'))).toEqual(['unqueue', 'places']);
        expect(actions(placeMenu(id('queued'), 'elsewhere'))).toEqual(['places']);
        expect(placeMenu(id('queued'), 'elsewhere').note).toBe(true);
        expect(actions(placeMenu(id('running'), 'ok'))).toEqual(['places']);
    });

    it('undetermined: the detail first, look up again in the research, find, by hand', () => {
        const m = placeMenu(id('undet'), 'ok');
        expect(actions(m)).toEqual(['places', 'lookAgain', 'find', 'hand']);
        expect(m.items[0].primary).toBe(true);
        expect(actions(placeMenu(id('undet'), 'old'))).toEqual(['places', 'find', 'hand']);
    });
});
