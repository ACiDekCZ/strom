/**
 * The agent's proposals on a photo (spec 188 §4) and its "Find people and
 * houses" (§5): counting them (the unsure ones, the people), Confirm all as
 * frames without people (a "Perhaps" never assigned), Discard all keeping the
 * confirmed frames, a proposal moved taken as the person's own; the search's
 * state for the panel from the research's `regionsFind` and what this page
 * knows (asked, refused, seen live, settled), its sentence above 30 people.
 * Invented data (Prouzal, Kvitelka).
 */

import { describe, it, expect } from 'vitest';
import type { PersonId, PhotoRegion } from '../types.js';
import { acceptedProposal, confirmAllProposals, dropAllProposals, proposalCounts, proposalMaybe } from '../photo-region-pick.js';
import { BIG_GROUP_PROPOSALS, regionsFindDoneText, regionsFindLive, regionsFindShown } from '../ui/photo-regions-find-ui.js';
import { strings } from '../strings.js';

const P = (n: number) => `p${n}` as PersonId;
const frame = (id: string, over: Partial<PhotoRegion> = {}): PhotoRegion =>
    ({ id, x: 0.1, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', ...over });
const prop = (id: string, over: Partial<PhotoRegion> = {}): PhotoRegion =>
    frame(id, { by: 'agent', state: 'proposal', confidence: 'high', ...over });

describe('the agent\'s proposals (§4)', () => {
    const list = [
        frame('r1', { personId: P(1) }),
        prop('r2', { suggestPersonId: P(2) }),
        prop('r3', { confidence: 'low' }),
        prop('r4', { kind: 'house', suggestHouseId: 'h1' }),
    ];

    it('counts the proposals, the unsure ones and those of people', () => {
        expect(proposalCounts(list)).toEqual({ n: 3, low: 1, people: 2 });
        expect(proposalCounts([frame('r1')])).toEqual({ n: 0, low: 0, people: 0 });
    });

    it('Confirm all: frames of the person without anybody in them, the "Perhaps" never assigned', () => {
        const out = confirmAllProposals(list);
        expect(out.map(r => r.state)).toEqual(['confirmed', 'confirmed', 'confirmed', 'confirmed']);
        expect(out[0]).toBe(list[0]);
        for (const r of out.slice(1)) {
            expect(r.by).toBe('user');
            expect(r.personId).toBeUndefined();
            expect(r.houseId).toBeUndefined();
            expect(r.suggestPersonId).toBeUndefined();
            expect(r.suggestHouseId).toBeUndefined();
            expect(r.confidence).toBeUndefined();
        }
        expect(out[3].kind).toBe('house');
        expect(out.map(r => [r.x, r.y, r.w, r.h])).toEqual(list.map(r => [r.x, r.y, r.w, r.h]));
    });

    it('Discard all: the proposals gone, the confirmed frames stay', () => {
        expect(dropAllProposals(list).map(r => r.id)).toEqual(['r1']);
    });

    it('a proposal moved or resized while marking is the person\'s own frame, nobody in it', () => {
        const moved = acceptedProposal({ ...list[1], x: 0.3 });
        expect(moved).toMatchObject({ id: 'r2', x: 0.3, state: 'confirmed', by: 'user', kind: 'person' });
        expect(moved.personId).toBeUndefined();
        expect(acceptedProposal(list[0])).toBe(list[0]);
    });

    it('the "Perhaps" of a proposal: its person or house; none for a confirmed frame', () => {
        expect(proposalMaybe(list[1])).toEqual({ personId: P(2) });
        expect(proposalMaybe(list[3])).toEqual({ houseId: 'h1' });
        expect(proposalMaybe(list[2])).toBeNull();
        expect(proposalMaybe(list[0])).toBeNull();
    });
});

describe('the search\'s state for the panel (§5)', () => {
    const none: PhotoRegion[] = [];
    const at = '2026-12-16T10:00:00Z';

    it('nothing asked: nothing said', () => {
        expect(regionsFindShown({}, undefined, none)).toBeNull();
        expect(regionsFindLive({})).toBe(false);
    });

    it('queued with the tasks before it, then running (both live)', () => {
        const queued = { regionsFind: { task: 'T12', state: 'queued' as const, ahead: 2, at } };
        expect(regionsFindShown(queued, undefined, none)).toEqual({ state: 'queued', ahead: 2 });
        expect(regionsFindLive(queued)).toBe(true);
        const running = { regionsFind: { task: 'T12', state: 'running' as const, at } };
        expect(regionsFindShown(running, undefined, none)).toEqual({ state: 'running' });
        expect(regionsFindLive(running)).toBe(true);
    });

    it('a request on its way shows as sending (finding 5); a refusal says why', () => {
        // On its way (a busy bridge tried again): sending, never "the agent looks" before the research took it.
        expect(regionsFindShown({}, { asking: true }, none)).toEqual({ state: 'sending' });
        expect(regionsFindShown({ regionsFind: { task: 'T12', state: 'queued' as const, ahead: 2, at } }, { asking: true }, none)).toEqual({ state: 'sending' });
        expect(regionsFindShown({}, { refused: 'Agent nemá přístup.' }, none)).toEqual({ state: 'refused', reason: 'Agent nemá přístup.' });
    });

    it('done: its proposals; done with none: "found nothing" when seen live here or the photo has no frame', () => {
        const done = { regionsFind: { task: 'T12', state: 'done' as const, at } };
        expect(regionsFindShown(done, undefined, [prop('r2')])).toEqual({ state: 'done' });
        expect(regionsFindShown(done, undefined, none)).toEqual({ state: 'none' });
        expect(regionsFindShown({ ...done, regions: [frame('r1')] }, undefined, [frame('r1')])).toBeNull();
        expect(regionsFindShown({ ...done, regions: [frame('r1')] }, { seen: true }, [frame('r1')])).toEqual({ state: 'none' });
        // Its proposals confirmed or discarded here: nothing more of the search.
        expect(regionsFindShown(done, { settled: true }, none)).toBeNull();
        expect(regionsFindLive(done)).toBe(false);
    });

    it('a dropped search: nothing said, the action offered again', () => {
        expect(regionsFindShown({ regionsFind: { task: 'T12', state: 'dropped', at } }, undefined, none)).toBeNull();
    });

    it('the large group\'s sentence is for more than 30 proposals of people', () => {
        expect(BIG_GROUP_PROPOSALS).toBe(30);
        const many = Array.from({ length: 31 }, (_, i) => prop(`r${i}`));
        expect(proposalCounts(many).people > BIG_GROUP_PROPOSALS).toBe(true);
        expect(proposalCounts(many.slice(1)).people > BIG_GROUP_PROPOSALS).toBe(false);
    });

    it('says what the agent proposed', () => {
        expect(regionsFindDoneText([prop('a'), prop('b'), prop('c', { kind: 'house' }), frame('d')]))
            .toBe(strings.materials.regions.findDone(2, 1));
    });
});
