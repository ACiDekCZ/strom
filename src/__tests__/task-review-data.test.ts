/**
 * Tasks to look at again after a change of the tree and a child moved after a hypothesis decided (spec 194 U4 D1):
 * what the app reads from the bridge (`/status.review`, `GET /review`, the stream event, `queueCounts.review`, the
 * queue's `review`, `waiting[]` kind `move`, a decision's `notWritten[].move`, the glance), the writes (`POST review`,
 * `review/undo`, `review/run`, `review/stop`, `device/hypothesis/<H>/move`) and the device's gate of each.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    HYPOTHESIS_MOVE_FEATURE, QUEUE_PAGE_FEATURE, TASK_REVIEW_FEATURE, WAITING_GROUPS_FEATURE, deviceActionOfBridgeWrite, holdsSaid,
    sanitizeLiveReview, sanitizeLiveStatus, sanitizeQueue, sanitizeQueueCounts, sanitizeReviewEvent, sanitizeReviewItem,
    sanitizeReviewItems, sanitizeReviewList, sanitizeReviewProposal, sanitizeReviewRun, sanitizeWaiting, reviewPersonCount, reviewWaitsForPerson, type LiveReview,
} from '../research-link.js';
import {
    fetchReview, noteReviewEvent, postReview, runReview, stopReview, syncReview, undoReview, type ReviewHolder,
} from '../research-review-write.js';
import { decideReply, hypothesisMoveReply, postHypothesisMove } from '../research-decide.js';
import { hypothesisResultLines } from '../research-hypotheses.js';
import type { DecideDone } from '../research-decide.js';
import { GLANCE_REVIEW_ITEMS_MAX, sanitizeGlance } from '../device/device-research-data.js';
import { setLanguage } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId, ResearchHypothesis, StromData } from '../types.js';

const BASE = 'http://127.0.0.1:7777/abc123';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PARENT = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const REV1 = '3f9c2a71b0d4e8a5';
const REV2 = '0011223344556677';
const AT = '2026-12-18T10:00:00Z';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setLanguage('en');
});

/** A marked task as the research says it (Pálenští, invented). */
function item(task: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        task, text: `Find the baptism of Bořek Pálenský (${task})`, state: 'open', taskKind: 'records', persons: ['P0012', 'P0012', 'P0013'],
        created: '2026-11-02T08:00:00Z',
        review: {
            at: AT,
            changes: [{ kind: 'hypothesis', ref: 'H0007', at: AT, outcome: 'B', title: 'Who is the father of Bořek?' }],
            proposal: { do: 'drop', why: 'The father is known now.', at: AT, run: 'rv-run-1' },
        },
        ...extra,
    };
}

/** fetch stubbed with one answer per call, each call kept. */
function stubFetch(...answers: Array<{ status: number; body: unknown; headers?: Record<string, string> }>) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let i = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        const a = answers[Math.min(i++, answers.length - 1)]!;
        return {
            status: a.status, ok: a.status >= 200 && a.status < 300,
            json: async () => a.body,
            headers: { get: (k: string) => a.headers?.[k] ?? null },
        } as unknown as Response;
    }));
    return calls;
}

describe('/status.review and the stream event (task.review)', () => {
    const status = (features: string[], review?: unknown, queueCounts?: unknown) => sanitizeLiveStatus({
        tree: { id: 'R1' }, features, ...(review !== undefined ? { review } : {}), ...(queueCounts !== undefined ? { queueCounts } : {}),
    })!;
    const REVIEW = { rev: REV1, count: 3, human: 1, proposed: 2, run: { id: 'run-7', state: 'running', done: 1, total: 3, at: AT, current: 'T0042', task: 'T0099' } };

    it('is read with the feature, counts and the run checked', () => {
        expect(status([TASK_REVIEW_FEATURE], REVIEW).review).toEqual(REVIEW);
        // count 0 is still said (the research always says it, outside an archive)
        expect(status([TASK_REVIEW_FEATURE], { rev: REV1, count: 0, human: 0, proposed: 0 }).review).toEqual({ rev: REV1, count: 0, human: 0, proposed: 0 });
        // human and proposed never above count; a broken run left out
        expect(sanitizeLiveReview({ rev: REV1, count: 2, human: 9, proposed: 5, run: { id: 'x', state: 'gone' } }))
            .toEqual({ rev: REV1, count: 2, human: 2, proposed: 2 });
    });

    it('without the feature, or broken, it is not said', () => {
        expect('review' in status([], REVIEW)).toBe(false);
        expect('review' in status([TASK_REVIEW_FEATURE], { ...REVIEW, rev: 'nothex' })).toBe(false);
        expect('review' in status([TASK_REVIEW_FEATURE], { ...REVIEW, count: -1 })).toBe(false);
        expect('review' in status([TASK_REVIEW_FEATURE])).toBe(false);
    });

    it('the run: current only while running, done never above total, its own task required', () => {
        expect(sanitizeReviewRun({ id: 'run-7', state: 'done', done: 5, total: 3, at: AT, current: 'T0042', task: 'T0099' }))
            .toEqual({ id: 'run-7', state: 'done', done: 3, total: 3, at: AT, task: 'T0099' });
        expect(sanitizeReviewRun({ id: 'run-7', state: 'failed', done: 0, total: 3, at: AT, reason: 'No agent.', task: 'T0099' }))
            .toMatchObject({ state: 'failed', reason: 'No agent.' });
        expect(sanitizeReviewRun({ id: 'run-7', state: 'running', done: 0, total: 3, at: AT })).toBeNull();
        expect(sanitizeReviewRun({ id: '', state: 'running', task: 'T1' })).toBeNull();
    });

    it('the stream event {rev, count, run?}', () => {
        expect(sanitizeReviewEvent({ rev: REV2, count: 4 })).toEqual({ rev: REV2, count: 4 });
        expect(sanitizeReviewEvent({ rev: REV2, count: 4, run: REVIEW.run })).toEqual({ rev: REV2, count: 4, run: REVIEW.run });
        expect(sanitizeReviewEvent({ rev: REV2 })).toBeNull();
        expect(sanitizeReviewEvent('review')).toBeNull();
    });

    it('queueCounts.review only with task.review', () => {
        const qc = { rev: REV1, next: 10, parked: 2, research: {}, branch: {}, review: 3 };
        expect(sanitizeQueueCounts(qc)!.review).toBeUndefined();
        expect(sanitizeQueueCounts(qc, true)!.review).toBe(3);
        expect(status([QUEUE_PAGE_FEATURE], undefined, qc).queueCounts!.review).toBeUndefined();
        expect(status([QUEUE_PAGE_FEATURE, TASK_REVIEW_FEATURE], undefined, qc).queueCounts!.review).toBe(3);
    });

    it('a queue item\'s review {count} only with task.review and at least one change', () => {
        const q = [
            { id: 'T0042', text: 'Find the baptism', state: 'next', review: { count: 2 } },
            { id: 'T0043', text: 'Write to the parish', state: 'next', review: { count: 0 } },
        ];
        expect(sanitizeQueue(q).map(i => i.review)).toEqual([undefined, undefined]);
        expect(sanitizeQueue(q, false, false, undefined, false, holdsSaid([TASK_REVIEW_FEATURE])).map(i => i.review)).toEqual([{ count: 2 }, undefined]);
    });
});

describe('decided by the agent (task.review.agent)', () => {
    const agentSaid = { rev: REV1, count: 5, human: 1, proposed: 1, decides: 'agent', person: 2, decided: { rev: REV2, count: 3, undoable: 9 } };

    it('/status.review: its fields only with the feature, counts within bounds', () => {
        expect(sanitizeLiveReview(agentSaid)).toEqual({ rev: REV1, count: 5, human: 1, proposed: 1 });
        const r = sanitizeLiveReview(agentSaid, true)!;
        expect(r).toEqual({ rev: REV1, count: 5, human: 1, proposed: 1, decides: 'agent', person: 2, decided: { rev: REV2, count: 3, undoable: 3 } });
        expect(reviewPersonCount(r)).toBe(2);
        expect(reviewPersonCount(sanitizeLiveReview(agentSaid))).toBe(5);
        expect(sanitizeLiveReview({ ...agentSaid, person: 99, decides: 'x', decided: { rev: 'bad', count: 1 } }, true)).toEqual({ rev: REV1, count: 5, human: 1, proposed: 1, person: 5 });
    });

    it('the list: what became of each, the reason, the undo; broken ones left out; nothing without the feature', () => {
        const at = '2026-12-23T15:20:00Z';
        const raw = { rev: REV1, items: [], decided: { rev: REV2, count: 4, undoable: 1, items: [
            { task: 'T1', text: 'new', state: 'open', did: 'reworded', was: 'old', why: 'because', at, undo: 'rv-mq3k-0001', persons: ['P0003', 'x'] },
            { task: 'T2', text: 'b', state: 'dropped', did: 'merged', into: 'T9', why: '', at, undo: 'x y' },
            { task: 'T3', text: 'c', did: 'eaten', at },
            { task: 'nope', text: 'd', did: 'kept', at },
        ] } };
        expect(sanitizeReviewList(raw)!.decided).toBeUndefined();
        expect(sanitizeReviewList(raw, true)!.decided).toEqual({ rev: REV2, items: [
            { task: 'T1', text: 'new', did: 'reworded', was: 'old', why: 'because', at, undo: 'rv-mq3k-0001', persons: ['P0003'] },
            { task: 'T2', text: 'b', did: 'merged', into: 'T9', why: '', at },
        ] });
    });

    it('a marked task: not sure and taken back are read with the feature; both wait for a person', () => {
        const at = '2026-12-23T15:20:00Z';
        const raw = item('T1') as { review: Record<string, unknown> };
        const unsure = { ...raw, review: { ...raw.review, proposal: { do: 'drop', why: 'w', at, unsure: true }, person: true } };
        expect(sanitizeReviewItem(unsure)!.review).not.toHaveProperty('person');
        expect(sanitizeReviewItem(unsure)!.review.proposal).not.toHaveProperty('unsure');
        const got = sanitizeReviewItem(unsure, true)!;
        expect(got.review).toMatchObject({ person: true, proposal: { unsure: true } });
        expect(reviewWaitsForPerson(got)).toBe(true);
        expect(reviewWaitsForPerson(sanitizeReviewItem({ ...raw, review: { ...raw.review, proposal: undefined } })!)).toBe(false);
    });
});

describe('the marked tasks (GET /review items)', () => {
    it('an item checked: persons once, the proposal kept', () => {
        expect(sanitizeReviewItem(item('T0042'))).toEqual({
            task: 'T0042', text: 'Find the baptism of Bořek Pálenský (T0042)', state: 'open', taskKind: 'records', persons: ['P0012', 'P0013'],
            created: '2026-11-02T08:00:00Z',
            review: {
                at: AT,
                changes: [{ kind: 'hypothesis', ref: 'H0007', at: AT, outcome: 'B', title: 'Who is the father of Bořek?' }],
                proposal: { do: 'drop', why: 'The father is known now.', at: AT, run: 'rv-run-1' },
            },
        });
        expect(sanitizeReviewItem(item('T0043', { human: true }))).toMatchObject({ human: true });
    });

    it('no task, no valid change, a dropped task without a proposal to restore it: not one', () => {
        expect(sanitizeReviewItem(item('X1'))).toBeNull();
        expect(sanitizeReviewItem(item('T0042', { review: { at: AT, changes: [{ kind: 'weather', ref: 'H0007', at: AT }] } }))).toBeNull();
        expect(sanitizeReviewItem(item('T0042', { state: 'dropped' }))).toBeNull();
        expect(sanitizeReviewItem(item('T0042', {
            state: 'dropped', review: { at: AT, changes: [{ kind: 'conflict', ref: 'X0003', at: AT }], proposal: { do: 'restore', why: 'Reason gone.', at: AT } },
        }))).toMatchObject({ state: 'dropped', review: { proposal: { do: 'restore' } } });
    });

    it('a proposal: reword needs its words, merge its task; others plain', () => {
        expect(sanitizeReviewProposal({ do: 'reword', why: 'Narrower now.', text: 'Find the baptism\nin Lhotka', at: AT }))
            .toEqual({ do: 'reword', why: 'Narrower now.', text: 'Find the baptism\nin Lhotka', at: AT });
        expect(sanitizeReviewProposal({ do: 'reword', why: 'x', at: AT })).toBeNull();
        expect(sanitizeReviewProposal({ do: 'merge', why: 'Same.', into: 'T0050', at: AT })).toMatchObject({ into: 'T0050' });
        expect(sanitizeReviewProposal({ do: 'merge', why: 'Same.', at: AT })).toBeNull();
        expect(sanitizeReviewProposal({ do: 'keep', why: 'Still needed.', text: 'ignored', into: 'T1', at: AT })).toEqual({ do: 'keep', why: 'Still needed.', at: AT });
        expect(sanitizeReviewProposal({ do: 'burn', why: 'x', at: AT })).toBeNull();
        expect(sanitizeReviewProposal({ do: 'keep', why: 'x', at: 'yesterday' })).toBeNull();
    });

    it('items: each task once, at most max; the list truncated above 500', () => {
        expect(sanitizeReviewItems([item('T1'), item('T1'), item('T2'), null, item('T3')], 2).map(i => i.task)).toEqual(['T1', 'T2']);
        expect(sanitizeReviewList({ rev: REV1, items: [item('T1')] })).toMatchObject({ rev: REV1, items: [{ task: 'T1' }] });
        expect(sanitizeReviewList({ rev: REV1, items: [], truncated: true })).toEqual({ rev: REV1, items: [], truncated: true });
        expect(sanitizeReviewList({ rev: REV1 })).toBeNull();
        expect(sanitizeReviewList({ rev: 'x', items: [] })).toBeNull();
    });
});

describe('waiting[] kind move (hypothesis.move)', () => {
    const MOVE = {
        id: 'W-M-H0007-P0012', what: 'Move Bořek Pálenský?', on: '', at: AT, kind: 'move', person: 'P0012',
        hypothesis: 'H0007', variant: 'B', from: 'F0003', to: 'F0009', fromParents: ['P0001', 'P0002'], toParents: ['P0005', 'P0002'],
    };

    it('with the feature: a decision of its own with the families', () => {
        const [w] = sanitizeWaiting([MOVE], true, false, false, false, false, false, false, true);
        expect(w).toMatchObject({
            id: 'W-M-H0007-P0012', kind: 'move', person: 'P0012',
            move: { hypothesis: 'H0007', variant: 'B', from: 'F0003', to: 'F0009', fromParents: ['P0001', 'P0002'], toParents: ['P0005', 'P0002'] },
        });
        expect(w!.personIds).toBeUndefined();
    });

    it('without the feature (or with a broken offer) it stays what it was before: no move', () => {
        const [w] = sanitizeWaiting([MOVE], true);
        expect(w!.kind).not.toBe('move');
        expect(w!.move).toBeUndefined();
        const [x] = sanitizeWaiting([{ ...MOVE, to: 'F0003' }], true, false, false, false, false, false, false, true);
        expect(x!.kind).not.toBe('move');
        const [y] = sanitizeWaiting([{ ...MOVE, id: 'W-M-7' }], true, false, false, false, false, false, false, true);
        expect(y!.kind).not.toBe('move');
    });

    it('through /status: by the feature', () => {
        const st = (features: string[]) => sanitizeLiveStatus({ tree: { id: 'R1' }, features, waiting: [MOVE] })!;
        expect(st([WAITING_GROUPS_FEATURE, HYPOTHESIS_MOVE_FEATURE]).waiting[0]).toMatchObject({ kind: 'move' });
        expect(st([WAITING_GROUPS_FEATURE]).waiting[0]!.kind).not.toBe('move');
    });
});

describe('a decided hypothesis offers to move a child (notWritten[].move)', () => {
    const NW = { kind: 'child', person: 'P0001', parents: ['P0002', 'P0003'], family: 'F0007', code: 'parents' };
    const MV = { from: 'F0007', to: 'F0008', fromParents: ['P0003', 'P0002'], toParents: ['P0004', 'P0003'] };
    const decided = (notWritten: unknown[]) => decideReply('hypothesis', 'H0031', 200, {
        ok: true, decided: 'H0031', variant: 'B', head: HEAD, parent: PARENT, wrote: [], notWritten,
    }) as DecideDone;

    it('DecideLinkItem.move: only with code parents and a valid offer', () => {
        expect(decided([{ ...NW, move: MV }]).notWritten![0]!.move).toEqual(MV);
        expect(decided([{ ...NW, code: 'merge', move: MV }]).notWritten![0]!.move).toBeUndefined();
        expect(decided([{ ...NW, move: { ...MV, to: 'F0007' } }]).notWritten![0]!.move).toBeUndefined();
        expect(decided([NW]).notWritten![0]!.move).toBeUndefined();
    });

    const person = (id: string, refn: string, first: string, last: string, gender: 'male' | 'female'): Person =>
        ({ id, refn, firstName: first, lastName: last, gender, partnerships: [], parentIds: [], childIds: [] } as unknown as Person);
    const data = {
        persons: {
            p1: person('p1', 'P0001', 'Bořek', 'Pálenský', 'male'),
            p2: person('p2', 'P0002', 'Hynek', 'Pálenský', 'male'),
            p3: person('p3', 'P0003', 'Dobromila', 'Pálenská', 'female'),
            p4: person('p4', 'P0004', 'Ctibor', 'Pálenský', 'male'),
        } as unknown as Record<PersonId, Person>,
        partnerships: {
            f1: { id: 'f1', person1Id: 'p3', person2Id: 'p2', childIds: [], researchId: 'F0007' } as unknown as Partnership,
        } as Record<PartnershipId, Partnership>,
    } as Pick<StromData, 'persons' | 'partnerships'>;
    const hypo = { id: 'H0031', title: 'Who is the father of Bořek?', status: 'decided', variants: [{ id: 'B', title: 'Ctibor', links: [] }] } as unknown as ResearchHypothesis;

    it('hypothesisResultLines: the offer in place of the warning', () => {
        const lines = hypothesisResultLines(decided([{ ...NW, move: MV }]), hypo, data);
        expect(lines[1]).toEqual({
            tone: 'plain', kind: 'move',
            text: 'Bořek Pálenský has birth parents in the family Hynek Pálenský + Dobromila Pálenská. Decision B places them in the family Ctibor Pálenský + Dobromila Pálenská.',
            move: { person: 'P0001', ...MV },
        });
    });

    it('hypothesisResultLines without move: the warning as before', () => {
        const lines = hypothesisResultLines(decided([NW]), hypo, data);
        expect(lines[1]).toMatchObject({ tone: 'warn' });
        expect(lines[1]!.kind).toBeUndefined();
        expect(lines[1]!.text).toContain('Not written to the tree');
    });
});

describe('a child moved (POST device/hypothesis/<H>/move)', () => {
    const BODY = { person: 'P0001', from: 'F0007', to: 'F0008', do: 'move' as const };

    it('answers typed: moved with what was written, kept', () => {
        expect(hypothesisMoveReply('H0031', 'move', 200, { ok: true, head: HEAD, parent: PARENT, written: [{ kind: 'child', person: 'P0001', family: 'F0008' }] }))
            .toEqual({ ok: true, done: 'moved', head: HEAD, parent: PARENT, written: [{ kind: 'child', person: 'P0001', family: 'F0008' }] });
        expect(hypothesisMoveReply('H0031', 'keep', 200, { ok: true, head: HEAD })).toEqual({ ok: true, done: 'kept', head: HEAD, parent: '' });
        expect(hypothesisMoveReply('H0031', 'move', 200, { head: HEAD })).toMatchObject({ ok: false, code: 'unknown' });
    });

    it('refusals by the research\'s codes', () => {
        expect(hypothesisMoveReply('H0031', 'move', 400, { code: 'move.body' })).toMatchObject({ ok: false, code: 'move.body' });
        expect(hypothesisMoveReply('H0031', 'move', 404, { code: 'move.none' })).toMatchObject({ code: 'move.none' });
        expect(hypothesisMoveReply('H0031', 'move', 404, { code: 'record.none' })).toMatchObject({ code: 'record.none' });
        expect(hypothesisMoveReply('H0031', 'move', 409, { code: 'move.changed' })).toMatchObject({ code: 'move.changed' });
        expect(hypothesisMoveReply('H0031', 'move', 422, { code: 'move.refused', reasonCode: 'family.own-ancestor' }))
            .toMatchObject({ code: 'move.refused', reasonCode: 'family.own-ancestor' });
        expect(hypothesisMoveReply('H0031', 'move', 422, { code: 'move.refused', params: { reasonCode: 'parents.person-gone' } }))
            .toMatchObject({ reasonCode: 'parents.person-gone' });
        expect(hypothesisMoveReply('H0031', 'move', 409, { code: 'hypothesis.decided' })).toMatchObject({ ok: false, code: 'hypothesis.decided' });
        expect(hypothesisMoveReply('H0031', 'move', 503, { code: 'research.busy' })).toMatchObject({ ok: false, code: 'busy' });
    });

    it('sends the body through a device\'s gateway; wrong ids or bodies are not sent', async () => {
        const calls = stubFetch({ status: 200, body: { ok: true, head: HEAD, parent: PARENT } });
        const target = { mode: 'device' as const, base: BASE };
        expect(await postHypothesisMove(target, 'H0031', BODY)).toMatchObject({ ok: true, done: 'moved' });
        expect(calls[0]!.url).toContain(`${BASE}/device/hypothesis/H0031/move`);
        expect(JSON.parse(calls[0]!.init.body as string)).toEqual(BODY);
        for (const [id, body] of [['X1', BODY], ['H0031', { ...BODY, to: 'F0007' }], ['H0031', { ...BODY, person: 'F1' }], ['H0031', { ...BODY, do: 'drop' }]] as const) {
            expect(await postHypothesisMove(target, id, body as never)).toMatchObject({ ok: false, code: 'invalid' });
        }
        expect(await postHypothesisMove(null, 'H0031', BODY)).toMatchObject({ code: 'invalid' });
        expect(calls).toHaveLength(1);
    });
});

describe('the device\'s gate of the review writes', () => {
    it('decisions and undo are the queue\'s; the run and stop no action of their own; a move as the decision', () => {
        expect(deviceActionOfBridgeWrite('POST', 'review', false, '{"do":"keep","tasks":["T1"]}')).toBe('review-decide');
        expect(deviceActionOfBridgeWrite('POST', 'review/undo', false, '{"undo":"rv-abcd"}')).toBe('review-decide');
        expect(deviceActionOfBridgeWrite('POST', 'review/run', false, '{}')).toBeNull();
        expect(deviceActionOfBridgeWrite('POST', 'review/stop', false, '{}')).toBeNull();
        expect(deviceActionOfBridgeWrite('POST', 'device/hypothesis/H0031/move', false, '{"do":"move"}')).toBe('hypothesis');
    });
});

describe('review writes (POST review, review/undo, review/run, review/stop)', () => {
    it('POST review: the body sent, the answer typed', async () => {
        const calls = stubFetch({ status: 200, body: {
            rev: REV2, head: HEAD, parent: PARENT, undo: 'rv-20261218-01',
            done: [{ task: 'T1', did: 'dropped' }, { task: 'T2', did: 'merged', into: 'T9' }, { task: 'T3', did: 'exploded' }],
            skipped: [{ task: 'T4', code: 'review.human' }, { task: 'T5', code: 'review.no-proposal' }],
        } });
        const r = await postReview(BASE, { do: 'drop', tasks: ['T1', 'T2', 'T1'], expect: REV1 });
        expect(r).toEqual({
            ok: true, head: HEAD, parent: PARENT, rev: REV2, undo: 'rv-20261218-01',
            done: [{ task: 'T1', did: 'dropped' }, { task: 'T2', did: 'merged', into: 'T9' }],
            skipped: [{ task: 'T4', code: 'review.human' }, { task: 'T5', code: 'review.no-proposal' }],
        });
        expect(calls[0]!.url).toContain(`${BASE}/review`);
        expect(calls[0]!.init.method).toBe('POST');
        expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ do: 'drop', tasks: ['T1', 'T2'], expect: REV1 });
    });

    it('POST review: nothing sent for a wrong body; all as proposed without tasks is fine', async () => {
        const calls = stubFetch({ status: 200, body: { rev: REV2, head: HEAD, done: [], skipped: [] } });
        expect(await postReview(BASE, { do: 'keep' })).toMatchObject({ ok: false, code: 'invalid' });
        expect(await postReview(BASE, { do: 'drop', tasks: [] })).toMatchObject({ code: 'invalid' });
        expect(await postReview(BASE, { do: 'keep', tasks: ['X1'] })).toMatchObject({ code: 'invalid' });
        expect(await postReview(BASE, { do: 'keep', tasks: ['T1'], expect: 'nothex' })).toMatchObject({ code: 'invalid' });
        expect(await postReview(BASE, { do: 'burn' as never, tasks: ['T1'] })).toMatchObject({ code: 'invalid' });
        expect(calls).toHaveLength(0);
        expect(await postReview(BASE, { do: 'proposal' })).toMatchObject({ ok: true, rev: REV2 });
        expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ do: 'proposal' });
    });

    it('refusals keep the research\'s code and the print, run and task said with it', async () => {
        stubFetch(
            { status: 409, body: { code: 'review.changed', rev: REV2, text: 'The list changed.' } },
            { status: 409, body: { code: 'queue.doing' } },
            { status: 404, body: { code: 'review.none' } },
            { status: 503, body: { code: 'research.busy' }, headers: { 'Retry-After': '4' } },
        );
        expect(await postReview(BASE, { do: 'keep', tasks: ['T1'], expect: REV1 })).toMatchObject({ ok: false, errorCode: 'review.changed', rev: REV2, status: 409 });
        expect(await postReview(BASE, { do: 'keep', tasks: ['T2'] })).toMatchObject({ ok: false, errorCode: 'queue.doing' });
        expect(await postReview(BASE, { do: 'keep', tasks: ['T3'] })).toMatchObject({ ok: false, errorCode: 'review.none', status: 404 });
        expect(await postReview(BASE, { do: 'keep', tasks: ['T4'] })).toMatchObject({ ok: false, code: 'busy', retryAfter: 4 });
    });

    it('no answer: network; nothing thrown', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
        expect(await postReview(BASE, { do: 'keep', tasks: ['T1'] })).toMatchObject({ ok: false, code: 'network' });
    });

    it('undo: its id checked; the print now; late or unknown refused', async () => {
        const calls = stubFetch(
            { status: 200, body: { rev: REV1, head: HEAD, parent: PARENT } },
            { status: 409, body: { code: 'review.undo-late' } },
        );
        expect(await undoReview(BASE, 'nope')).toMatchObject({ code: 'invalid' });
        expect(await undoReview(BASE, 'rv-20261218-01')).toEqual({ ok: true, head: HEAD, parent: PARENT, rev: REV1 });
        expect(calls[0]!.url).toContain(`${BASE}/review/undo`);
        expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ undo: 'rv-20261218-01' });
        expect(await undoReview(BASE, 'rv-20261218-02')).toMatchObject({ ok: false, errorCode: 'review.undo-late' });
    });

    it('run dry: the estimate; run: as the tree check\'s AI ({run, task, now, working})', async () => {
        const calls = stubFetch(
            { status: 200, body: { estimate: { minutes: [3, 8], tasks: 5 } } },
            { status: 200, body: { run: 'run-12', task: 'T0099', head: HEAD, parent: PARENT, now: { can: false, why: 'runs.limit' }, working: 2 } },
            { status: 409, body: { code: 'review.running', task: 'T0099', run: 'run-12' } },
            { status: 403, body: { code: 'review.agentless' } },
        );
        expect(await runReview(BASE, { dry: true })).toEqual({ ok: true, head: '', estimate: { minutes: [3, 8], tasks: 5 } });
        expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ dry: true });
        expect(await runReview(BASE)).toEqual({ ok: true, head: HEAD, parent: PARENT, run: 'run-12', task: 'T0099', now: { can: false, why: 'runs.limit' }, working: 2 });
        expect(JSON.parse(calls[1]!.init.body as string)).toEqual({});
        expect(calls[1]!.url).toContain(`${BASE}/review/run`);
        expect(await runReview(BASE)).toMatchObject({ ok: false, errorCode: 'review.running', task: 'T0099', run: 'run-12' });
        expect(await runReview(BASE)).toMatchObject({ ok: false, errorCode: 'review.agentless', status: 403 });
    });

    it('a run answer without its run or task is no answer of it', async () => {
        stubFetch({ status: 200, body: { run: 'run-12', head: HEAD } });
        expect(await runReview(BASE)).toMatchObject({ ok: false, code: 'unknown' });
    });

    it('stop: {ok: true}; 404 review.none', async () => {
        const calls = stubFetch({ status: 200, body: { ok: true } }, { status: 404, body: { code: 'review.none' } });
        expect(await stopReview(BASE)).toMatchObject({ ok: true, stopped: true });
        expect(calls[0]!.url).toContain(`${BASE}/review/stop`);
        expect(await stopReview(BASE)).toMatchObject({ ok: false, errorCode: 'review.none' });
    });

    it('GET /review: the list; 503 research.busy is busy', async () => {
        const calls = stubFetch(
            { status: 200, body: { rev: REV1, items: [item('T1'), item('T2')] } },
            { status: 503, body: { code: 'research.busy' } },
        );
        const r = await fetchReview(BASE);
        expect(r).toMatchObject({ ok: true, rev: REV1 });
        expect(r.ok && r.items.map(i => i.task)).toEqual(['T1', 'T2']);
        expect(calls[0]!.init.method).toBe('GET');
        expect(await fetchReview(BASE)).toMatchObject({ ok: false, code: 'busy' });
    });
});

describe('syncReview: the list read by its print', () => {
    const review = (rev: string, count: number): LiveReview => ({ rev, count, human: 0, proposed: 0 });
    type Answer = Awaited<ReturnType<typeof fetchReview>>;
    const listOf = (rev: string, ...tasks: string[]): Answer => ({ ok: true, head: '', rev, items: sanitizeReviewItems(tasks.map(t => item(t))) });
    /** A fetcher whose answers the test lets go one by one. */
    function deferred() {
        const pending: Array<(a: Answer) => void> = [];
        const fetcher = vi.fn(() => new Promise<Answer>(res => pending.push(res)));
        return { fetcher: fetcher as unknown as typeof fetchReview, pending, calls: fetcher };
    }
    const flush = () => new Promise(r => setTimeout(r, 0));

    it('reads when the print differs, once per print; not again for the same print', async () => {
        const h: ReviewHolder = {};
        const changed = vi.fn();
        const d = deferred();
        syncReview(h, BASE, review(REV1, 2), changed, d.fetcher);
        syncReview(h, BASE, review(REV1, 2), changed, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
        d.pending[0]!(listOf(REV1, 'T1', 'T2'));
        await flush();
        expect(h.reviewItems!.map(i => i.task)).toEqual(['T1', 'T2']);
        expect(h.reviewRev).toBe(REV1);
        expect(changed).toHaveBeenCalledTimes(1);
        syncReview(h, BASE, review(REV1, 2), changed, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
    });

    it('an older answer after a newer ask is dropped', async () => {
        const h: ReviewHolder = {};
        const d = deferred();
        syncReview(h, BASE, review(REV1, 2), () => {}, d.fetcher);
        syncReview(h, BASE, review(REV2, 1), () => {}, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(2);
        d.pending[1]!(listOf(REV2, 'T5'));
        await flush();
        d.pending[0]!(listOf(REV1, 'T1', 'T2'));
        await flush();
        expect(h.reviewRev).toBe(REV2);
        expect(h.reviewItems!.map(i => i.task)).toEqual(['T5']);
    });

    it('busy: the list kept, read again at the next status', async () => {
        const h: ReviewHolder = { reviewItems: sanitizeReviewItems([item('T1')]), reviewRev: REV1 };
        const d = deferred();
        syncReview(h, BASE, review(REV2, 1), () => {}, d.fetcher);
        d.pending[0]!({ ok: false, code: 'busy', status: 503, errorCode: 'research.busy', retryAfter: null, reason: '' });
        await flush();
        expect(h.reviewItems!.map(i => i.task)).toEqual(['T1']);
        expect(h.reviewRev).toBe(REV1);
        syncReview(h, BASE, review(REV2, 1), () => {}, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(2);
    });

    it('count 0: an empty list without asking; none said: all forgotten', () => {
        const h: ReviewHolder = { reviewItems: sanitizeReviewItems([item('T1')]), reviewRev: REV1 };
        const changed = vi.fn();
        const d = deferred();
        syncReview(h, BASE, review(REV2, 0), changed, d.fetcher);
        expect(d.calls).not.toHaveBeenCalled();
        expect(h.reviewItems).toEqual([]);
        // Not taken for a list read by that print: the same print with tasks is read (the undo of the last decision).
        expect(h.reviewRev).toBeUndefined();
        expect(changed).toHaveBeenCalledTimes(1);
        syncReview(h, BASE, undefined, changed, d.fetcher);
        expect(h.review).toBeUndefined();
        expect(h.reviewItems).toBeNull();
        expect(h.reviewRev).toBeUndefined();
    });

    it('nothing left, then an undo: the list read at once, the counts by it; the next status asks nothing more', async () => {
        const h: ReviewHolder = { review: review(REV1, 0), reviewItems: [], reviewRev: REV1 };
        const changed = vi.fn();
        const d = deferred();
        syncReview(h, BASE, review(REV2, 0), changed, d.fetcher, true);
        expect(d.calls).toHaveBeenCalledTimes(1);
        // The status after it, before the list came: the same print, not asked twice.
        syncReview(h, BASE, review(REV2, 1), changed, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
        d.pending[0]!(listOf(REV2, 'T1'));
        await flush();
        expect(h.reviewItems!.map(i => i.task)).toEqual(['T1']);
        expect(h.review!.count).toBe(1);
        syncReview(h, BASE, review(REV2, 1), changed, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
    });

    it('a status with the undo\'s print and no tasks, then the same print with them: the list is read', async () => {
        const h: ReviewHolder = {};
        const d = deferred();
        syncReview(h, BASE, review(REV2, 0), () => {}, d.fetcher);
        syncReview(h, BASE, review(REV2, 2), () => {}, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
        d.pending[0]!(listOf(REV2, 'T1', 'T2'));
        await flush();
        expect(h.reviewItems).toHaveLength(2);
    });

    it('decided by the agent: read with nothing marked, again when only its print changes, gone with its count', async () => {
        const h: ReviewHolder = { features: ['task.review', 'task.review.agent'] };
        const d = deferred();
        const said = (rev: string, count = 1): LiveReview => ({ ...review(REV1, 0), decides: 'agent', person: 0, decided: { rev, count, undoable: count } });
        const answer = (rev: string, undo?: string): Answer => ({ ok: true, head: '', rev: REV1, items: [],
            decided: { rev, items: [{ task: 'T7', text: 'x', did: 'kept', why: '', at: '2026-12-23T15:20:00Z', ...(undo ? { undo } : {}) }] } });
        syncReview(h, BASE, said(REV1), () => {}, d.fetcher);
        expect(d.calls).toHaveBeenCalledWith(BASE, true);
        d.pending[0]!(answer(REV1, 'rv-abcd'));
        await flush();
        expect(h.reviewDecided!.map(i => i.undo)).toEqual(['rv-abcd']);
        syncReview(h, BASE, said(REV1), () => {}, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
        noteReviewEvent(h, BASE, { rev: REV1, count: 0, person: 0, decided: { rev: REV2, count: 1, undoable: 0 } }, () => {}, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(2);
        expect(h.review!.decides).toBe('agent');
        d.pending[1]!(answer(REV2));
        await flush();
        expect(h.reviewDecided![0]!.undo).toBeUndefined();
        syncReview(h, BASE, said(REV2, 0), () => {}, d.fetcher);
        expect(h.reviewDecided).toBeUndefined();
        expect(d.calls).toHaveBeenCalledTimes(2);
    });

    it('the stream event: counts kept from the status, the list read by its new print', async () => {
        const h: ReviewHolder = { review: { rev: REV1, count: 2, human: 1, proposed: 1 } };
        const changed = vi.fn();
        const d = deferred();
        noteReviewEvent(h, BASE, { rev: REV2, count: 3 }, changed, d.fetcher);
        expect(h.review).toEqual({ rev: REV2, count: 3, human: 1, proposed: 1 });
        expect(d.calls).toHaveBeenCalledTimes(1);
        noteReviewEvent(h, BASE, { rev: 'broken' }, changed, d.fetcher);
        expect(d.calls).toHaveBeenCalledTimes(1);
    });
});

describe('the glance\'s review (spec 194 U4)', () => {
    const G = { tree: { id: 'R1', name: 'Pálenští', lang: 'cs' } };

    it('review and reviewItems (at most 20)', () => {
        const items = Array.from({ length: 25 }, (_, i) => item(`T${i + 1}`));
        const g = sanitizeGlance({ ...G, review: { rev: REV1, count: 25, human: 0, proposed: 25 }, reviewItems: items })!;
        expect(g.review).toEqual({ rev: REV1, count: 25, human: 0, proposed: 25 });
        expect(g.reviewItems).toHaveLength(GLANCE_REVIEW_ITEMS_MAX);
    });

    it('absent or broken: not said', () => {
        const g = sanitizeGlance({ ...G, review: { rev: 'x', count: 1 }, reviewItems: [{ task: 'T1' }] })!;
        expect('review' in g).toBe(false);
        expect('reviewItems' in g).toBe(false);
    });
});
