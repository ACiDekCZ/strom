/**
 * A relative's reply to a share of the tree, merged back (1210):
 * - C5: the reply's people of the tree's ids are the tree's people, also the
 *   living the share protected (they come back as initials): joined, never
 *   "maybe the same" or new.
 * - C9: joined, the protected living write nothing of the reply's shape of
 *   them over the tree's person: no initials as other spellings of the name,
 *   no birth year over the date (replyProtectedIds → PlanSource.protectedIds).
 * - C8: the sender's changes of a protected living person never vanish
 *   silently: the change packet names which details stayed home
 *   (ChangePacket.heldBack), its preview and step 5 of the merge list them
 *   as not taken over.
 * Invented persons only.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createMergeState, findMatches } from '../merge/matching.js';
import { AUTO_CONFIRM_SCORE } from '../merge/executor.js';
import { applyPlan, buildPlan, type WizardChoices } from '../merge/plan.js';
import { planList } from '../merge/steps/step5-plan.js';
import {
    applyPacketOntoData, buildChangePacket, buildProtectedChangePacket, heldBackHousesOfReply, heldHouseFields, keptPlacesAndHouses, incomingHousesWithoutHeld,
    isEmptyPacket, summarizeChangePacket,
} from '../share-diff.js';
import { applyOutputPrivacy } from '../privacy.js';
import { looksProtected, replyProtectedIds } from '../share.js';
import { StorageManager } from '../storage.js';
import type { HouseId, Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';

const YEAR = 2026;

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...o,
    };
}

function parentOf(data: StromData, parent: string, child: string): void {
    data.persons[parent as PersonId].childIds.push(child as PersonId);
    data.persons[child as PersonId].parentIds.push(parent as PersonId);
}

/** The owner's tree: Bohuslav (died 1968), his son Otakar (died 2004), Otakar's living son Radim and grandchildren Petra and Ondřej. */
function ownerTree(): StromData {
    const data: StromData = { persons: {}, partnerships: {} };
    for (const p of [
        person('bohuslav', 'Bohuslav', 'Klenovec', { birthDate: '1901-03-02', deathDate: '1968-10-09' }),
        person('otakar', 'Otakar', 'Klenovec', { birthDate: '1931-05-14', deathDate: '2004-02-01' }),
        person('radim', 'Radim', 'Klenovec', { birthDate: '1958-06-12', birthPlace: 'Tábor' }),
        person('petra', 'Petra', 'Klenovcová', { gender: 'female', birthDate: '1985-01-20' }),
        person('ondrej', 'Ondřej', 'Klenovec', { birthDate: '1988-07-07' }),
    ]) data.persons[p.id] = p;
    parentOf(data, 'bohuslav', 'otakar');
    parentOf(data, 'otakar', 'radim');
    parentOf(data, 'radim', 'petra');
    parentOf(data, 'radim', 'ondrej');
    return data;
}

/** The share (Initials) as the relative has it, with Otakar's sister Jaroslava added there. */
function replyOf(tree: StromData): StromData {
    const reply = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
    reply.persons['jaroslava' as PersonId] = person('jaroslava', 'Jaroslava', 'Klenovcová', { gender: 'female', birthDate: '1936-02-11', deathDate: '2015-06-01' });
    parentOf(reply, 'bohuslav', 'jaroslava');
    return reply;
}

describe('C5: a reply pairs the tree\'s people by their ids', () => {
    it('the protected living come back as initials', () => {
        const reply = replyOf(ownerTree());
        expect(reply.persons['radim' as PersonId]).toMatchObject({ firstName: 'R.', lastName: 'K.', birthDate: '1958' });
    });

    it('with sameIds every person of the tree is joined, the relative\'s addition is new', () => {
        const tree = ownerTree();
        const matches = findMatches(tree, replyOf(tree), { sameIds: true });
        const byId = new Map(matches.map(m => [m.incomingId as string, m]));
        for (const id of ['otakar', 'radim', 'petra', 'ondrej']) {
            const m = byId.get(id);
            expect(m?.existingId).toBe(id);
            expect(m!.score).toBeGreaterThanOrEqual(AUTO_CONFIRM_SCORE);
            expect(m!.reasons).toEqual(['shared_tree']);
        }
        expect(byId.has('jaroslava')).toBe(false);
    });

    it('without it (another import) the protected living are not joined by their initials', () => {
        const tree = ownerTree();
        const matches = findMatches(tree, replyOf(tree));
        const joined = matches.filter(m => m.score >= AUTO_CONFIRM_SCORE).map(m => m.incomingId as string);
        expect(joined).not.toContain('petra');
        expect(joined).not.toContain('ondrej');
    });

    it('a person of the same id but another sex is not paired by the id', () => {
        const tree = ownerTree();
        const reply = replyOf(tree);
        reply.persons['ondrej' as PersonId].gender = 'female';
        const m = findMatches(tree, reply, { sameIds: true }).find(x => x.incomingId === 'ondrej');
        expect(m?.reasons ?? []).not.toContain('shared_tree');
    });
});

function choices(source: PlanSource, scope: WizardChoices['scope']): WizardChoices {
    return {
        mode: 'add', targetTreeId: 'tree-klenovec' as TreeId, scope, swapped: false,
        source, targetName: 'Klenovcovi', targetFingerprint: 'fp-target',
        planId: 'mp-reply', createdAt: '2026-06-15T12:00:00.000Z',
    };
}

/** The reply merged as the guide writes it: pairs by id, everyone else added. */
async function mergeReply(tree: StromData, reply: StromData, source: PlanSource, scope: WizardChoices['scope']): Promise<StromData> {
    const state = createMergeState(tree, reply, { match: false });
    state.matches = findMatches(tree, reply, { sameIds: true });
    state.unmatchedIncoming = (Object.keys(reply.persons) as PersonId[]).filter(id => !state.matches.some(m => m.incomingId === id));
    for (const m of state.matches) state.decisions.set(m.incomingId, { type: 'confirm' });
    delete state.updateOnly;
    const result = await applyPlan(buildPlan(state, choices(source, scope)), tree, reply);
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
    return result.data;
}

describe('C9: the protected living take nothing of the reply\'s shape of them', () => {
    beforeAll(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterAll(() => { vi.useRealTimers(); });
    beforeEach(() => {
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    });

    it('the reply\'s living of the tree are protected when the share protected them', () => {
        const tree = ownerTree();
        const reply = replyOf(tree);
        expect(new Set(replyProtectedIds(tree, reply, 'initials', YEAR))).toEqual(new Set(['radim', 'petra', 'ondrej']));
        expect(replyProtectedIds(tree, reply, 'full', YEAR)).toEqual([]);
        // Not known (spec 179 K5.3): those the reply shows as a protection shows them.
        expect(new Set(replyProtectedIds(tree, reply, null, YEAR))).toEqual(new Set(['radim', 'petra', 'ondrej']));
    });

    for (const scope of ['b', 'c'] as const) {
        it(`scope ${scope}: no initials as other spellings, the dates and places stay the tree's`, async () => {
            const tree = ownerTree();
            const reply = replyOf(tree);
            const source: PlanSource = { kind: 'share', label: 'Bratranec', persons: 5, protectedIds: replyProtectedIds(tree, reply, 'initials', YEAR) };
            const after = await mergeReply(tree, reply, source, scope);
            for (const id of ['radim', 'petra', 'ondrej']) {
                const p = after.persons[id as PersonId];
                expect(p.nameVariants ?? [], id).toEqual([]);
                expect(p.firstName).toBe(tree.persons[id as PersonId].firstName);
                expect(p.birthDate).toBe(tree.persons[id as PersonId].birthDate);
            }
            expect(after.persons['radim' as PersonId].birthPlace).toBe('Tábor');
            // The relative's addition comes, as Bohuslav's daughter.
            const added = Object.values(after.persons).filter(p => p.firstName === 'Jaroslava');
            expect(added).toHaveLength(1);
            expect(added[0].parentIds).toEqual(['bohuslav']);
        });
    }

    it('without the protection the initials would come as other spellings (the guard is what keeps them out)', async () => {
        const tree = ownerTree();
        const reply = replyOf(tree);
        const after = await mergeReply(tree, reply, { kind: 'share', label: 'Bratranec', persons: 5 }, 'c');
        expect(after.persons['radim' as PersonId].nameVariants ?? []).not.toEqual([]);
    });
});

describe('C8: the sender\'s changes of a protected living person are named, not lost', () => {
    /** The relative's side: the share as received, Radim given a birth place and a note there. */
    function relative() {
        const tree = ownerTree();
        const received = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
        const now = structuredClone(received);
        Object.assign(now.persons['radim' as PersonId], { birthPlace: 'Jihlava', notes: 'Doplnil bratranec.' });
        return { tree, received, now };
    }
    const META = { baseExportId: 'exp_A', senderName: 'Bratranec' };

    it('the packet names the details that stayed home, never their values', () => {
        const { received, now } = relative();
        const packet = buildProtectedChangePacket(received, now, 'initials', META, YEAR);
        expect(packet.persons.changed).toEqual([]);
        expect(packet.heldBack).toEqual([{ id: 'radim', fields: ['birthPlace', 'notes'] }]);
        expect(JSON.stringify(packet)).not.toContain('Jihlava');
        // A packet of nothing else is still made: the change is not dropped silently.
        expect(isEmptyPacket(packet)).toBe(false);
    });

    it('shared in full nothing is held back', () => {
        const { received, now } = relative();
        expect(buildProtectedChangePacket(received, now, 'full', META, YEAR).heldBack).toBeUndefined();
    });

    it('a change the protected form carries is not listed as held back', () => {
        const { received, now } = relative();
        now.persons['otakar' as PersonId].deathPlace = 'Písek';
        const packet = buildProtectedChangePacket(received, now, 'initials', META, YEAR);
        expect(packet.persons.changed.map(p => p.id)).toEqual(['otakar']);
        expect(packet.heldBack?.map(h => h.id)).toEqual(['radim']);
    });

    it('the owner\'s preview lists the person by the tree\'s name with the details', () => {
        const { tree, received, now } = relative();
        const packet = buildProtectedChangePacket(received, now, 'initials', META, YEAR);
        const summary = summarizeChangePacket(tree, packet, received);
        expect(summary.heldBack).toEqual([{ id: 'radim', name: 'Radim Klenovec (*1958)', changedFieldKeys: ['birthPlace', 'notes'] }]);
        expect(summary.hasEffect).toBe(false);
    });

    it('step 5 of the merge lists them under Not taken over', () => {
        const tree = ownerTree();
        const reply = replyOf(tree);
        const state = createMergeState(tree, reply, { match: false });
        state.matches = findMatches(tree, reply, { sameIds: true });
        state.unmatchedIncoming = ['jaroslava' as PersonId];
        for (const m of state.matches) state.decisions.set(m.incomingId, { type: 'confirm' });
        delete state.updateOnly;
        const source: PlanSource = {
            kind: 'share', label: 'Bratranec', persons: 6, protectedIds: replyProtectedIds(tree, reply, 'initials', YEAR),
            heldBack: [{ id: 'radim' as PersonId, fields: ['birthPlace', 'notes'] }],
        };
        const group = planList(buildPlan(state, choices(source, 'c')), state).find(g => g.key === 'notTaken');
        expect(group?.count).toBe(1);
        expect(group?.lines).toEqual([expect.objectContaining({
            key: 'h:radim', name: 'Radim Klenovec', on: false, can: false, living: true,
            text: 'protected living person, changed in the reply: Birth place, Notes',
        })]);
    });
});

/** The owner's tree with Otakar and Radim born at Tábor čp. 7, the house named "Na Vršku", its location hidden by hand. */
function ownerTreeWithHouse(): StromData {
    const data = ownerTree();
    Object.assign(data.persons['otakar' as PersonId], { birthPlace: 'Tábor', birthAddress: 'čp. 7' });
    Object.assign(data.persons['radim' as PersonId], { birthAddress: 'čp. 7' });
    data.houses = { [HOUSE]: { name: 'Na Vršku', location: { lat: 49.41, lng: 14.67, how: 'manual' }, hideLocation: true } };
    return data;
}
const HOUSE = 'tabor|7';

describe('spec 179 K5.2: a protected house the relative changed is named, not taken over', () => {
    const META = { baseExportId: 'exp_A', senderName: 'Bratranec' };
    /** The relative's side: the share as received (Initials), the house given a name and a location there, Radim a note. */
    function relative() {
        const tree = ownerTreeWithHouse();
        const received = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
        const now = structuredClone(received);
        now.houses = { ...now.houses, [HOUSE]: { ...now.houses?.[HOUSE], name: 'U Vršků', location: { lat: 49.5, lng: 14.7, how: 'manual' } } };
        now.persons['radim' as PersonId].notes = 'Doplnil bratranec.';
        return { tree, received, now };
    }

    it('the share carried neither the house\'s name nor its location', () => {
        const { received } = relative();
        expect(received.houses?.[HOUSE]).toEqual({ hideLocation: true });
    });

    it('the packet names the house\'s details that stayed home, by keys only, its town and number', () => {
        const { received, now } = relative();
        const packet = buildProtectedChangePacket(received, now, 'initials', META, YEAR);
        expect(packet.heldBack).toEqual([
            { id: 'radim', fields: ['notes'] },
            { id: HOUSE, kind: 'house', name: 'Tábor čp. 7', fields: ['houseName', 'location'] },
        ]);
        const json = JSON.stringify(packet);
        expect(json).not.toContain('U Vršků');
        expect(json).not.toContain('49.5');
        expect(isEmptyPacket(packet)).toBe(false);
    });

    it('shared in full: the location hidden by hand is held back, the name goes', () => {
        const { tree } = relative();
        const received = applyOutputPrivacy(tree, 'full', YEAR, { shared: true });
        const now = structuredClone(received);
        now.houses = { ...now.houses, [HOUSE]: { ...now.houses?.[HOUSE], name: 'U Vršků', location: { lat: 49.5, lng: 14.7, how: 'manual' } } };
        const packet = buildProtectedChangePacket(received, now, 'full', META, YEAR);
        expect(packet.heldBack).toEqual([{ id: HOUSE, kind: 'house', name: 'Tábor čp. 7', fields: ['location'] }]);
        expect(packet.houses?.changed[0]?.name).toBe('U Vršků');
    });

    it('the owner\'s preview lists the house by the tree\'s name, the person as before', () => {
        const { tree, received, now } = relative();
        const packet = buildProtectedChangePacket(received, now, 'initials', META, YEAR);
        const summary = summarizeChangePacket(tree, packet, received);
        expect(summary.heldBack).toEqual([
            { id: 'radim', name: 'Radim Klenovec (*1958)', changedFieldKeys: ['notes'] },
            { id: HOUSE, kind: 'house', name: 'Tábor čp. 7 · Na Vršku', changedFieldKeys: ['houseName', 'location'] },
        ]);
        expect(summary.hasEffect).toBe(false);
    });

    it('a packet that carries a protected house\'s name or location (the sender\'s app did not hold them back) does not write them', () => {
        const { tree, received } = relative();
        // The relative's tree did not see the house as protected: the packet carries the name and a location.
        const theirs = { ...received.houses![HOUSE], name: 'U Vršků', location: { lat: 49.5, lng: 14.7, how: 'manual' as const } };
        const packet = buildChangePacket(received, { ...received, houses: { [HOUSE]: theirs } }, META);
        expect(packet.houses?.changed.map(h => h.id)).toEqual([HOUSE]);
        for (const base of [received, null]) {
            const after = applyPacketOntoData(tree, packet, base);
            expect(after.houses?.[HOUSE]).toEqual(tree.houses![HOUSE]);
            const summary = summarizeChangePacket(tree, packet, base);
            expect(summary.heldBack).toEqual([{ id: HOUSE, kind: 'house', name: 'Tábor čp. 7 · Na Vršku', changedFieldKeys: ['houseName', 'location'] }]);
            expect(summary.houseCount).toBe(0);
        }
    });

    it('the held name of a house the tree knows nothing of yet is told at the first look, beside what comes (0101)', () => {
        const { tree, received } = relative();
        tree.houses = {}; received.houses = {};
        const packet = { ...buildChangePacket(received, { ...received, houses: { [HOUSE]: { location: { lat: 49.5, lng: 14.7, how: 'manual' as const } } } }, META),
            heldBack: [{ id: HOUSE, kind: 'house' as const, name: 'Tábor čp. 7', fields: ['houseName'] }] };
        const summary = summarizeChangePacket(tree, packet, received);
        expect(summary.heldBack).toEqual([expect.objectContaining({ id: HOUSE, kind: 'house', changedFieldKeys: ['houseName'] })]);
        expect(summary.houseCount).toBe(1);
    });

    it('a place and a house of the tree the whole file changed: told as staying, not written, and only what the sender changed (0101)', () => {
        const at = (lat: number) => ({ lat, lng: 14.7, how: 'manual' as const });
        const tree = ownerTree();
        tree.places = { tabor: { lat: 49.4, lng: 14.6 }, pisek: { lat: 49.3, lng: 14.1 } } as unknown as StromData['places'];
        tree.houses = { [HOUSE]: { name: 'Na Vršku', location: at(49.4) } };
        const base = structuredClone(tree), reply = structuredClone(tree);
        reply.places!['tabor'] = { lat: 49.9, lng: 14.6 } as never;
        reply.houses![HOUSE as HouseId] = { name: 'Na Vršku', location: at(49.9) };
        // The owner moved this one since: the share's old word coming back is no change of the sender's.
        tree.places!['pisek'] = { lat: 49.8, lng: 14.1 } as never;
        const kept = keptPlacesAndHouses(tree, base, reply);
        expect(kept).toEqual([{ kind: 'place', id: 'tabor', fields: ['location'], own: true }, { kind: 'house', id: HOUSE, fields: ['location'], own: true }]);
        const state = createMergeState(tree, reply);
        const source: PlanSource = { kind: 'share', label: 'x', persons: 0, heldBack: kept };
        const group = planList(buildPlan(state, choices(source, 'c')), state).find(g => g.key === 'notTaken');
        expect(group?.summary).toBe('places and houses the tree keeps 2');
        expect(group?.lines.map(l => l.text)).toEqual(['Location: changed in the reply, stays as the tree has it', 'Location: changed in the reply, stays as the tree has it']);
        expect(keptPlacesAndHouses(base, base, reply)).toHaveLength(2);
        expect(keptPlacesAndHouses(reply, base, reply)).toEqual([]);
    });

    it('a house the tree does not protect takes the relative\'s name', () => {
        const tree = ownerTree();
        tree.persons['bohuslav' as PersonId].birthPlace = 'Tábor';
        Object.assign(tree.persons['bohuslav' as PersonId], { birthAddress: 'čp. 9' });
        const received = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
        const packet = buildChangePacket(received, { ...received, houses: { 'tabor|9': { name: 'U Mlýna' } } }, META);
        expect(applyPacketOntoData(tree, packet, received).houses?.['tabor|9']).toEqual({ name: 'U Mlýna' });
        expect(summarizeChangePacket(tree, packet, received).heldBack).toEqual([]);
    });
});

describe('spec 179 K5.1: a whole returned file holds back what a packet would', () => {
    it('heldHouseFields: the reply\'s name and location of the tree\'s protected house against the share', () => {
        const tree = ownerTreeWithHouse();
        const base = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
        const reply = structuredClone(base);
        reply.houses = { [HOUSE]: { name: 'U Vršků', location: { lat: 49.5, lng: 14.7, how: 'manual' } } };
        const held = heldHouseFields(tree, base, reply.houses, YEAR);
        expect([...held]).toEqual([[HOUSE, new Set(['houseName', 'location'])]]);
        // The reply that left the house as the share had it: nothing.
        expect(heldHouseFields(tree, base, base.houses, YEAR).size).toBe(0);
        // Shared in full the share carried the name: a changed name is the relative's, not held.
        const full = applyOutputPrivacy(tree, 'full', YEAR, { shared: true });
        expect([...heldHouseFields(tree, full, reply.houses, YEAR)]).toEqual([[HOUSE, new Set(['location'])]]);
    });

    it('the merge does not write a held house\'s details (incomingHousesWithoutHeld)', () => {
        const incoming = { [HOUSE]: { name: 'U Vršků', location: { lat: 49.5, lng: 14.7, how: 'manual' as const }, merged: ['tabor|7a'] } };
        expect(incomingHousesWithoutHeld(incoming, [{ id: HOUSE, kind: 'house', fields: ['houseName', 'location'] }]))
            .toEqual({ [HOUSE]: { merged: ['tabor|7a'] } });
        expect(incomingHousesWithoutHeld(incoming, [{ id: 'radim', fields: ['notes'] }])).toBe(incoming);
    });

    it('step 5 lists the protected house under Not taken over, a line without a box', () => {
        const tree = ownerTreeWithHouse();
        const reply = replyOf(tree);
        const state = createMergeState(tree, reply, { match: false });
        state.matches = findMatches(tree, reply, { sameIds: true });
        state.unmatchedIncoming = ['jaroslava' as PersonId];
        for (const m of state.matches) state.decisions.set(m.incomingId, { type: 'confirm' });
        delete state.updateOnly;
        const source: PlanSource = {
            kind: 'share', label: 'Bratranec', persons: 6, protectedIds: replyProtectedIds(tree, reply, 'initials', YEAR),
            heldBack: [{ id: 'radim' as PersonId, fields: ['notes'] }, { kind: 'house', id: HOUSE, fields: ['houseName', 'location'] }],
        };
        const group = planList(buildPlan(state, choices(source, 'c')), state).find(g => g.key === 'notTaken');
        expect(group?.count).toBe(2);
        expect(group?.summary).toBe('protected living people 1 · protected houses 1');
        expect(group?.lines.map(l => l.key)).toEqual(['h:radim', `hh:${HOUSE}`]);
        expect(group?.lines[1]).toEqual(expect.objectContaining({
            name: 'Tábor čp. 7 · Na Vršku', on: false, can: false,
            text: 'protected house, changed in the reply: Name, Location',
        }));
    });
});

describe('spec 179 K5.3: a reply to a share of unknown protection merges with care', () => {
    it('the tree\'s living the reply shows protected are protected; one in full is not', () => {
        const tree = ownerTree();
        const reply = replyOf(tree);
        // Petra came back in full (the share was in full, or the relative wrote her out).
        reply.persons['petra' as PersonId] = structuredClone(tree.persons['petra' as PersonId]);
        expect(new Set(replyProtectedIds(tree, reply, null, YEAR))).toEqual(new Set(['radim', 'ondrej']));
        // The relative's addition is never among them.
        expect(replyProtectedIds(tree, reply, null, YEAR)).not.toContain('jaroslava');
    });

    it('looksProtected: initials, "Living person", no first name; a year at most; no places', () => {
        const base = { id: 'x' as PersonId, lastName: 'K.', gender: 'male' as const, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
        expect(looksProtected({ ...base, firstName: 'R.', birthDate: '1958' })).toBe(true);
        expect(looksProtected({ ...base, firstName: 'J. P.' })).toBe(true);
        expect(looksProtected({ ...base, firstName: 'Žijící osoba', lastName: '' })).toBe(true);
        expect(looksProtected({ ...base, firstName: 'Living person', lastName: '' })).toBe(true);
        expect(looksProtected({ ...base, firstName: '', lastName: 'Klenovec' })).toBe(true);
        expect(looksProtected({ ...base, firstName: 'Radim', birthDate: '1958' })).toBe(false);
        expect(looksProtected({ ...base, firstName: 'R.', birthDate: '1958-06-12' })).toBe(false);
        expect(looksProtected({ ...base, firstName: 'R.', birthDate: '1958', birthPlace: 'Tábor' })).toBe(false);
    });

    it('merged, the protected-looking people keep the tree\'s names and dates', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
        try {
            const tree = ownerTree();
            const reply = replyOf(tree);
            const source: PlanSource = { kind: 'share', label: 'Bratranec', persons: 5, protectedIds: replyProtectedIds(tree, reply, null, YEAR) };
            const after = await mergeReply(tree, reply, source, 'c');
            for (const id of ['radim', 'petra', 'ondrej']) {
                const p = after.persons[id as PersonId];
                expect(p.firstName).toBe(tree.persons[id as PersonId].firstName);
                expect(p.birthDate).toBe(tree.persons[id as PersonId].birthDate);
                expect(p.nameVariants ?? []).toEqual([]);
            }
        } finally {
            vi.useRealTimers();
        }
    });
});

/** The owner's tree with Bohuslav's father Václav (1862–1911) born at Tábor čp. 9, the house named "U Jasanů" with its location, not hidden. */
function ownerTreeWithOpenHouse(): StromData {
    const data = ownerTree();
    data.persons['vaclav' as PersonId] = person('vaclav', 'Václav', 'Klenovec', { birthDate: '1862-04-01', deathDate: '1911-01-05', birthPlace: 'Tábor', birthAddress: 'čp. 9' });
    parentOf(data, 'vaclav', 'bohuslav');
    data.houses = { 'tabor|9': { name: 'U Jasanů', location: { lat: 49.41, lng: 14.67, how: 'manual' } } };
    return data;
}

describe('a location the relative hid by hand never removes the owner\'s (1210 N1)', () => {
    const META = { baseExportId: 'exp_A', senderName: 'Bratranec' };
    /** The relative hides the house's location (it stays there) and changes Otakar's note. */
    function relative() {
        const tree = ownerTreeWithOpenHouse();
        const received = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
        expect(received.houses?.['tabor|9']).toMatchObject({ name: 'U Jasanů', location: { lat: 49.41 } });
        const now = structuredClone(received);
        now.houses = { ...now.houses, 'tabor|9': { ...now.houses!['tabor|9'], hideLocation: true } };
        now.persons['otakar' as PersonId].notes = 'Pracoval na dráze.';
        return { tree, received, now };
    }

    for (const withBase of [true, false]) {
        it(`the packet${withBase ? '' : ' without the share\'s baseline'}: the location stays, hidden by hand is taken`, () => {
            const { tree, received, now } = relative();
            const packet = buildProtectedChangePacket(received, now, 'initials', META, YEAR);
            // The packet carries the house without its location (hidden by hand), its baseline with it.
            expect(packet.houses?.changed).toEqual([{ id: 'tabor|9', name: 'U Jasanů', hideLocation: true }]);
            const base = withBase ? received : null;
            const after = applyPacketOntoData(tree, packet, base);
            expect(after.houses?.['tabor|9']).toEqual({ name: 'U Jasanů', location: { lat: 49.41, lng: 14.67, how: 'manual' }, hideLocation: true });
            expect(after.persons['otakar' as PersonId].notes).toBe('Pracoval na dráze.');
            expect(summarizeChangePacket(tree, packet, base).houseCount).toBe(1);
        });
    }

    it('the whole file: the merge keeps the location, takes hidden by hand', async () => {
        const { tree, now } = relative();
        const reply = applyOutputPrivacy(now, 'initials', YEAR, { shared: true });
        expect(reply.houses?.['tabor|9']).toEqual({ name: 'U Jasanů', hideLocation: true });
        const source: PlanSource = { kind: 'share', label: 'Bratranec', persons: 6, protectedIds: replyProtectedIds(tree, reply, 'initials', YEAR) };
        const merged = await mergeReply(tree, reply, source, 'c');
        expect(merged.houses?.['tabor|9']).toEqual({ name: 'U Jasanů', location: { lat: 49.41, lng: 14.67, how: 'manual' }, hideLocation: true });
    });
});

describe('spec 179 K5.2: a whole file sent back under Initials names the protected houses it changed', () => {
    it('heldBackHousesOfReply: the house the relative named, which details only; nothing changed, nothing', () => {
        const tree = ownerTreeWithHouse();
        const received = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
        const now = structuredClone(received);
        now.houses = { ...now.houses, [HOUSE]: { ...now.houses?.[HOUSE], name: 'U Vršků', location: { lat: 49.5, lng: 14.7, how: 'manual' } } };
        const held = heldBackHousesOfReply(received, now, 'initials', YEAR);
        expect(held).toEqual([{ id: HOUSE, kind: 'house', name: 'Tábor čp.\u00a07', fields: ['houseName', 'location'] }]);
        expect(JSON.stringify(held)).not.toContain('U Vršků');
        expect(heldBackHousesOfReply(received, received, 'initials', YEAR)).toEqual([]);
    });
});
