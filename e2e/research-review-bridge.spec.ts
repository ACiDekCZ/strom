import { test, expect, Page } from '@playwright/test';
import {
    answerMove, answerReview, BRIDGE, fakeBridge, fakeMoves, fakeReview, glanceReview, hypothesisDecidedWithMove, moveRefusal,
    MOVE_FEATURES, MOVE_OFFER, openResearch, poll, REVIEW_FEATURES, reviewEvent, reviewItemOf, reviewProposalOf, reviewRefusal,
    setReviewRun, waitingMoveOf, type FakeReview,
} from './research-bridge.js';
import { fetchReview, postReview, runReview, stopReview, undoReview } from '../src/research-review-write';
import { sanitizeLiveReview, sanitizeReviewEvent, sanitizeReviewItems, sanitizeWaiting } from '../src/research-link';
import { decideReply, hypothesisMoveReply } from '../src/research-decide';

/**
 * The fake bridge's tasks to look at again and a child's move (spec 194 U4 D1c): it answers by the shapes the app reads
 * (the app's own writes and sanitizers over its answers), the overview reads `GET /review` only with `task.review`,
 * and without the features nothing new is said. Invented data (the Pálenští, T04xx, H0012).
 */

const items = () => [
    reviewItemOf('T0412', 'Dohledat křest Václava Pálenského', { persons: ['P0003'], proposal: reviewProposalOf('keep', 'Křest stále chybí.') }),
    reviewItemOf('T0413', 'Napsat faře v Lomnici o Pálenských', { human: true, taskKind: 'letter', proposal: reviewProposalOf('drop', 'Odpověď už je ve stromu.') }),
    reviewItemOf('T0414', 'Projít sčítání 1880 Lomnice', { taskKind: 'census' }),
];

/** The app's writes answered by the fake as the browser would get them (the same routes, no browser). */
function throughFake(r: FakeReview, features: readonly string[]): void {
    let n = 0;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        const path = url.pathname.split('/').slice(2).join('/');
        const a = answerReview(r, features, init?.method ?? 'GET', path, init?.body ? JSON.parse(String(init.body)) : null,
            () => ({ head: `ab12cd${(++n).toString(16).padStart(6, '0')}`, parent: '3f2a9c1e5b7d' }));
        return new Response(JSON.stringify(a?.body ?? {}), { status: a?.status ?? 404, headers: { 'content-type': 'application/json', ...(a?.status === 503 ? { 'retry-after': '5' } : {}) } });
    }) as typeof fetch;
}

test.describe('fake bridge: tasks to look at again', () => {
    const realFetch = globalThis.fetch;
    test.afterEach(() => { globalThis.fetch = realFetch; });

    test('the writes answer by the shapes the app reads', async () => {
        const r = fakeReview(items());
        throughFake(r, REVIEW_FEATURES);
        expect(sanitizeLiveReview({ rev: r.rev, count: 3, human: 1, proposed: 2 })).not.toBeNull();
        const list = await fetchReview(BRIDGE);
        expect(list.ok && list.items.map(i => i.task)).toEqual(['T0412', 'T0413', 'T0414']);
        expect(sanitizeReviewItems(r.items)).toHaveLength(3);

        // A list changed meanwhile: nothing written, the print now said.
        const stale = await postReview(BRIDGE, { do: 'keep', tasks: ['T0412'], expect: '00000000000000ff' });
        expect(stale).toMatchObject({ ok: false, errorCode: 'review.changed', rev: r.rev });

        // All by the proposal: the person's task skipped (review.human), one without a proposal skipped; an undo id.
        const all = await postReview(BRIDGE, { do: 'proposal', expect: r.rev });
        expect(all.ok).toBe(true);
        if (!all.ok) return;
        expect(all.done).toEqual([{ task: 'T0412', did: 'kept' }]);
        expect(all.skipped).toEqual([{ task: 'T0413', code: 'review.human' }, { task: 'T0414', code: 'review.no-proposal' }]);
        expect(all.undo).toMatch(/^rv-/);
        expect(all.head).toMatch(/^[0-9a-f]{12}$/);
        expect(r.items.map(i => i.task)).toEqual(['T0413', 'T0414']);

        // Asked alone, the person's task is dropped by the proposal.
        const one = await postReview(BRIDGE, { do: 'proposal', tasks: ['T0413'] });
        expect(one.ok && one.done).toEqual([{ task: 'T0413', did: 'dropped' }]);

        // Undo: the list back; too late once (409 review.undo-late); an id it does not know (404).
        r.undoLate = true;
        expect(await undoReview(BRIDGE, all.undo!)).toMatchObject({ ok: false, errorCode: 'review.undo-late' });
        const back = await undoReview(BRIDGE, all.undo!);
        expect(back.ok && back.rev).toBe(r.rev);
        expect(r.items.map(i => i.task)).toEqual(['T0412', 'T0413', 'T0414']);
        expect(await undoReview(BRIDGE, all.undo!)).toMatchObject({ ok: false, errorCode: 'review.undo-none' });

        // A task at work is skipped; a refusal queued answers instead.
        r.doing = ['T0412'];
        const doing = await postReview(BRIDGE, { do: 'keep', tasks: ['T0412'] });
        expect(doing.ok && doing.skipped).toEqual([{ task: 'T0412', code: 'queue.doing' }]);
        r.replies.push(reviewRefusal(409, 'queue.doing'));
        expect(await postReview(BRIDGE, { do: 'drop', tasks: ['T0414'] })).toMatchObject({ ok: false, errorCode: 'queue.doing' });

        // The run: its estimate, asked (as /health {ai}), refused while it runs, its state set by the test, stopped.
        const dry = await runReview(BRIDGE, { dry: true });
        expect(dry.ok && dry.estimate).toEqual({ minutes: [3, 6], tasks: 1 });
        const run = await runReview(BRIDGE);
        expect(run).toMatchObject({ ok: true, now: { can: true }, working: 0 });
        expect(run.ok && run.task).toMatch(/^T\d{4}$/);
        expect(await runReview(BRIDGE)).toMatchObject({ ok: false, errorCode: 'review.running', task: run.ok ? run.task : '' });
        setReviewRun(r, 'running', { done: 1, current: 'T0414' });
        expect(sanitizeLiveReview({ rev: r.rev, count: r.items.length, human: 1, proposed: 2, run: r.run })?.run).toMatchObject({ state: 'running', current: 'T0414', done: 1 });
        expect(sanitizeReviewEvent(reviewEvent(r))?.run?.state).toBe('running');
        expect(await stopReview(BRIDGE)).toMatchObject({ ok: true, stopped: true });
        setReviewRun(r, 'done');
        expect(r.run).toMatchObject({ state: 'done', done: 1, total: 1 });

        // Busy: GET /review 503 research.busy.
        r.listBusy = true;
        expect(await fetchReview(BRIDGE)).toMatchObject({ ok: false, code: 'busy' });

        // The glance's part (a phone).
        const g = glanceReview(r);
        expect(sanitizeLiveReview(g.review)?.count).toBe(3);
        expect(sanitizeReviewItems(g.reviewItems)).toHaveLength(3);
    });

    test('without task.review.run a run is no route; without task.review nothing is', async () => {
        const r = fakeReview(items());
        throughFake(r, ['task.review']);
        expect(await runReview(BRIDGE)).toMatchObject({ ok: false, status: 404 });
        throughFake(r, []);
        expect(await fetchReview(BRIDGE)).toMatchObject({ ok: false, status: 404 });
        expect(r.reads).toBe(0);
    });

    test('a child\'s move: the waiting item, the decision\'s offer and the move\'s answers', async () => {
        const [w] = sanitizeWaiting([waitingMoveOf()], true, false, false, false, false, false, false, true);
        expect(w).toMatchObject({ id: 'W-M-H0012-P0003', kind: 'move', person: 'P0003', move: { hypothesis: 'H0012', variant: 'B', from: 'F0001', to: 'F0002' } });
        const decided = decideReply('hypothesis', 'H0012', 200, hypothesisDecidedWithMove());
        expect(decided.ok && decided.notWritten?.[0]?.move).toEqual({ from: 'F0001', to: 'F0002', fromParents: ['P0001', 'P0002'], toParents: ['P0004', 'P0005'] });

        const m = fakeMoves();
        const holder = { waiting: [waitingMoveOf()] as unknown[] };
        const commit = () => ({ head: 'ab12cd000001', parent: '3f2a9c1e5b7d' });
        const body = { person: MOVE_OFFER.person, from: MOVE_OFFER.from, to: MOVE_OFFER.to, do: 'move' };
        expect(answerMove(m, [], 'POST', 'device/hypothesis/H0012/move', body, commit)?.status).toBe(404);
        const a = answerMove(m, MOVE_FEATURES, 'POST', 'device/hypothesis/H0012/move', body, commit, holder)!;
        expect(hypothesisMoveReply('H0012', 'move', a.status, a.body)).toMatchObject({ ok: true, done: 'moved', head: 'ab12cd000001' });
        expect(holder.waiting).toEqual([]);
        m.replies.push(moveRefusal('move.changed'), moveRefusal('move.refused', 'family.own-ancestor'));
        const changed = answerMove(m, MOVE_FEATURES, 'POST', 'device/hypothesis/H0012/move', { ...body, do: 'keep' }, commit)!;
        expect(hypothesisMoveReply('H0012', 'keep', changed.status, changed.body)).toMatchObject({ ok: false, code: 'move.changed' });
        const refused = answerMove(m, MOVE_FEATURES, 'POST', 'device/hypothesis/H0012/move', body, commit)!;
        expect(hypothesisMoveReply('H0012', 'move', refused.status, refused.body)).toMatchObject({ ok: false, code: 'move.refused', reasonCode: 'family.own-ancestor' });
        expect(m.asks).toHaveLength(3);
    });
});

/** The research tree opened, its fake bridge with these features and tasks to look at again; the overview open. */
async function overview(page: Page, features: string[]): Promise<FakeReview> {
    await openResearch(page);
    const review = fakeReview(items());
    await fakeBridge(page, { features, review, waiting: [] });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview')).toBeVisible();
    return review;
}

test('the overview reads GET /review once by its print with task.review; the status says it', async ({ page }) => {
    const review = await overview(page, [...REVIEW_FEATURES]);
    await expect.poll(() => review.reads).toBe(1);
    const status = await page.evaluate(async (base) => (await fetch(`${base}/status`)).json(), BRIDGE);
    expect(sanitizeLiveReview(status.review)).toMatchObject({ count: 3, human: 1, proposed: 2 });
});

test('without task.review the overview reads no list and the status says none', async ({ page }) => {
    const review = await overview(page, []);
    const status = await page.evaluate(async (base) => (await fetch(`${base}/status`)).json(), BRIDGE);
    expect(status.review).toBeUndefined();
    await poll(page);
    expect(review.reads).toBe(0);
});
