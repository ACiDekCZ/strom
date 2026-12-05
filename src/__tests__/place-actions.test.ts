import { describe, it, expect } from 'vitest';
import { mapBarState, mapBubbleResearch, placeMenu, placeMenuBadge } from '../place-actions.js';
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
    it('the badge: places without a location in a research state', () => {
        for (const s of ['none', 'queued', 'running', 'confirm', 'undet'] as const) expect(placeMenuBadge(id(s))).toBe(true);
        for (const s of ['placed', 'verified', 'check', 'town'] as const) expect(placeMenuBadge(id(s))).toBe(false);
    });

    it('to confirm: answer in Waiting first, never the note', () => {
        const m = placeMenu(id('confirm'), 'phone');
        expect(actions(m)).toEqual(['answer', 'find', 'places']);
        expect(m.items[0].primary).toBe(true);
        expect(m.note).toBe(false);
    });

    it('no location: Find on the map first; ◆ only with the research here', () => {
        expect(actions(placeMenu(id('none'), 'ok'))).toEqual(['find', 'look', 'places']);
        expect(placeMenu(id('none'), 'ok').items.find(i => i.action === 'look')?.research).toBe(true);
        const phone = placeMenu(id('none'), 'phone');
        expect(actions(phone)).toEqual(['find', 'places']);
        expect(phone.note).toBe(true);
    });

    it('without a research: no ◆ and no note', () => {
        for (const s of ['none', 'queued', 'undet'] as const) {
            const m = placeMenu(id(s), 'none');
            expect(m.items.some(i => i.research)).toBe(false);
            expect(m.note).toBe(false);
        }
    });

    it('an event at a house of the tree: its history last, never a step of the research (spec 030 §5)', () => {
        expect(actions(placeMenu(id('none'), 'ok', true))).toEqual(['find', 'look', 'places', 'house']);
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

    it('undetermined: the detail first, ◆ look up again', () => {
        const m = placeMenu(id('undet'), 'ok');
        expect(actions(m)).toEqual(['places', 'lookAgain', 'find']);
        expect(m.items[0].primary).toBe(true);
        expect(actions(placeMenu(id('undet'), 'old'))).toEqual(['places', 'find']);
    });
});
