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
import { buildProtectedChangePacket, isEmptyPacket, summarizeChangePacket } from '../share-diff.js';
import { applyOutputPrivacy } from '../privacy.js';
import { replyProtectedIds } from '../share.js';
import { StorageManager } from '../storage.js';
import type { Person, PersonId, PlanSource, StromData, TreeId } from '../types.js';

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
        expect(replyProtectedIds(tree, reply, null, YEAR)).toEqual([]);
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
