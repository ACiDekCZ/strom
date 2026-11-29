/**
 * View mode (spec 153) reads only: a couple's event (banns, a contract) and a
 * person's event a derived row points at open no editor there, whichever way
 * they are asked for (showEditCoupleEventModal directly, openDerivedEvent from
 * a derived row). Outside view mode both still open. All data is invented.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { Partnership, PartnershipId, PersonId, CoupleEvent } from '../types.js';
import { coupleEventsMethods } from '../ui/couple-events-ui.js';
import { derivedRowsMethods } from '../ui/derived-rows-ui.js';

const UNION = 'u1' as PartnershipId;
const union = { id: UNION, person1Id: 'p1', person2Id: 'p2', childIds: [], status: 'married' } as unknown as Partnership;
const banns = { id: 'e1', type: 'banns', date: '1888' } as unknown as CoupleEvent;

describe('view mode: no editor of a couple\'s or a derived event', () => {
    let readOnly = true;
    const calls: string[] = [];
    // Every helper the editor uses is recorded; the two methods under test are the real ones.
    const host: Record<string, unknown> = new Proxy({}, {
        get(t: Record<string, unknown>, prop: string) {
            if (prop in t) return t[prop];
            if (prop === 'showEditCoupleEventModal') return coupleEventsMethods.showEditCoupleEventModal;
            if (prop === 'openDerivedEvent') return derivedRowsMethods.openDerivedEvent;
            if (prop === 'currentId') return 'p1';
            return () => { calls.push(String(prop)); };
        },
        set(t: Record<string, unknown>, prop: string, v: unknown) { t[prop] = v; return true; },
    });
    const openCouple = (): void => (coupleEventsMethods.showEditCoupleEventModal as (this: unknown, u: PartnershipId, e: string) => void)
        .call(host, UNION, 'e1');
    const openDerived = (t: { partnershipId?: PartnershipId; ownerPersonId?: PersonId; eventId: string }): void =>
        (derivedRowsMethods.openDerivedEvent as (this: unknown, t: unknown) => void).call(host, t);

    beforeEach(() => {
        calls.length = 0;
        vi.stubGlobal('document', { getElementById: () => null });
        vi.spyOn(DataManager, 'getPartnership').mockImplementation(() => union);
        vi.spyOn(DataManager, 'getCoupleEvent').mockImplementation(() => banns);
        vi.spyOn(DataManager, 'isReadOnly').mockImplementation(() => readOnly);
        vi.spyOn(DataManager, 'isTreeLocked').mockImplementation(() => false);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('in view mode the couple\'s editor does not open', () => {
        readOnly = true;
        openCouple();
        expect(calls).not.toContain('openEventEditor');
        expect(calls).toEqual([]);
    });

    it('in view mode a derived row opens neither the couple\'s nor a person\'s event', () => {
        readOnly = true;
        openDerived({ partnershipId: UNION, eventId: 'e1' });
        openDerived({ ownerPersonId: 'p3' as PersonId, eventId: 'e7' });
        expect(calls).toEqual([]);
    });

    it('outside view mode both open', () => {
        readOnly = false;
        openCouple();
        expect(calls).toContain('openEventEditor');
        calls.length = 0;
        openDerived({ partnershipId: UNION, eventId: 'e1' });
        expect(calls).toContain('openEventEditor');
        calls.length = 0;
        openDerived({ ownerPersonId: 'p3' as PersonId, eventId: 'e7' });
        expect(calls).toEqual(['openEventEditorFor']);
    });
});
