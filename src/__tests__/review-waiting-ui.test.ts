import { describe, it, expect } from 'vitest';
import { reviewDiffHtml } from '../review-diff.js';
import {
    REVIEW_ROWS_STEP, applyReviewRunWindowState, readReviewWindowAnswer, resetReviewRows, reviewGroupOf, reviewRowsShown,
    reviewRunWindowState, reviewSearch, reviewTodoCount, reviewMarkedBy, reviewItemsOf, reviewOutOfQueue, reviewDecidedOf, reviewDecidedSearch, reviewRefusedText,
} from '../ui/review-waiting-ui.js';
import { noteReviewEvent, onReviewRunDone, readReviewWindowWrite, reviewRunStartsInTerminal, syncReview, type ReviewHolder } from '../research-review-write.js';
import { reviewGroupIndex } from '../research-waiting.js';
import { waitingChips, effectiveWaitingSections, type WaitingGroupRows } from '../research-waiting.js';
import { tokenize } from '../section-search-match.js';
import type { LiveReview, LiveWaiting, ReviewItem } from '../research-link.js';
import type { LiveSession } from '../ui/research-ui.js';
import { reviewRefusal } from '../research-review-write.js';
import { strings } from '../strings.js';

/** Tasks to reconsider in What waits (spec 194 U4 §1, §2, §7): the diff of a new wording, the group's counts and place. Invented data. */

const item = (task: string, text: string, extra: Partial<ReviewItem> = {}): ReviewItem => ({
    task, text, state: 'open', created: '2026-11-30T09:00:00Z',
    review: { at: '2026-12-17T14:05:00Z', changes: [{ kind: 'hypothesis', ref: 'H0012', at: '2026-12-17T14:05:00Z', outcome: 'B' }] },
    ...extra,
});

const session = (o: Partial<LiveSession>): LiveSession => o as LiveSession;

describe('reviewRefusedText (1224)', () => {
    it('a busy research: that it is busy and can be tried again; no answer: that, never a word of directions', () => {
        const k = strings.research.reconsider;
        const busy = reviewRefusal(503, { code: 'research.busy', error: 'Busy.' }, '5');
        expect(reviewRefusedText(busy)).toBe(k.errBusy);
        expect(reviewRefusedText(reviewRefusal(0, null))).toBe(k.errDown);
        for (const text of [k.errBusy, k.errDown]) expect(text).not.toMatch(/direction/i);
    });

    it('another refusal says what the research said', () => {
        expect(reviewRefusedText(reviewRefusal(403, { code: 'review.read-only', error: 'Read only.' }))).toContain('Read only.');
    });
});

describe('reviewDiffHtml', () => {
    it('marks the words that went and came, the rest as it was', () => {
        expect(reviewDiffHtml('Najít sourozence Vojtěcha v Kozlovicích', 'Najít sourozence Vojtěcha – děti Jana Pálenského, Kozlovice 1795–1825'))
            .toBe('Najít sourozence Vojtěcha <del>v Kozlovicích</del> <ins>– děti Jana Pálenského, Kozlovice 1795–1825</ins>');
    });

    it('a word changed in the middle: the old one first, then the new one', () => {
        expect(reviewDiffHtml('Ověřit křest v Lomnici 1820', 'Ověřit sňatek v Lomnici 1820')).toBe('Ověřit <del>křest</del> <ins>sňatek</ins> v Lomnici 1820');
    });

    it('the same wording: no marks; empty sides', () => {
        expect(reviewDiffHtml('Dohledat úmrtí', 'Dohledat  úmrtí')).toBe('Dohledat úmrtí');
        expect(reviewDiffHtml('', 'Nový úkol')).toBe('<ins>Nový úkol</ins>');
        expect(reviewDiffHtml('Starý úkol', '')).toBe('<del>Starý úkol</del>');
    });

    it('escapes what the research wrote', () => {
        expect(reviewDiffHtml('a <b>', 'a <i> & "x"')).toBe('a <del>&lt;b&gt;</del> <ins>&lt;i&gt; &amp; &quot;x&quot;</ins>');
    });

    it('a very long text: the old one out, the new one in', () => {
        const old = Array.from({ length: 600 }, (_, i) => `w${i}`).join(' ');
        const neu = Array.from({ length: 600 }, (_, i) => `v${i}`).join(' ');
        const html = reviewDiffHtml(old, neu);
        expect(html.startsWith('<del>w0 ')).toBe(true);
        expect(html.endsWith(' v599</ins>')).toBe(true);
    });
});

describe('the group of tasks to reconsider', () => {
    const review = { rev: '00000000000000a1', count: 3, human: 1, proposed: 2 };

    it('only with task.review and a count above 0; counted as tasks', () => {
        const items = [item('T0412', 'a'), item('T0413', 'b')];
        expect(reviewGroupOf(session({ features: ['task.review'], review, reviewItems: items }))).toMatchObject({ items, beyond: 0 });
        expect(reviewTodoCount(session({ features: ['task.review'], review, reviewItems: items }))).toBe(3);
        expect(reviewGroupOf(session({ features: [], review, reviewItems: items }))).toBeNull();
        expect(reviewGroupOf(session({ features: ['task.review'], review: { ...review, count: 0 }, reviewItems: [] }))).toBeNull();
        expect(reviewTodoCount(null)).toBe(0);
        // More than the research gave: how many past them.
        expect(reviewGroupOf(session({ features: ['task.review'], review, reviewItems: items, reviewMore: true }))?.beyond).toBe(1);
        // Not read yet: the band alone.
        expect(reviewGroupOf(session({ features: ['task.review'], review, reviewItems: null }))?.items).toEqual([]);
    });

    it('where the agent decides, only what waits for a person counts; what it decided is listed and counts nowhere (K6.6)', () => {
        const at = '2026-12-23T15:20:00Z';
        const decided = { task: 'T0420', text: 'Dohledat úmrtí', did: 'dropped' as const, why: 'Úmrtí je doložené.', at };
        const s = session({ features: ['task.review', 'task.review.agent'], waiting: [], reviewItems: [item('T0412', 'a')], reviewDecided: [decided],
            review: { ...review, decides: 'agent', person: 1, decided: { rev: 'd', count: 1, undoable: 0 } } });
        expect(reviewTodoCount(s)).toBe(1);
        expect(reviewDecidedOf(s)).toEqual([decided]);
        expect(reviewTodoCount({ ...s, review: { ...review, count: 0, person: 0, decided: { rev: 'd', count: 1, undoable: 0 } } })).toBe(0);
        // An older research: as before.
        expect(reviewTodoCount({ ...s, review })).toBe(3);
        expect(reviewDecidedOf({ ...s, review })).toEqual([]);
        expect(reviewDecidedSearch([decided], tokenize('doložené'))).toHaveLength(1);
        expect(reviewDecidedSearch([decided], tokenize('křest'))).toHaveLength(0);
        expect(reviewRowsShown(new Map([['group:reviewDecided:40', true]]))).toBe(20);
        expect(reviewRowsShown(new Map([['group:reviewDecided:40', true]]), 'group:reviewDecided')).toBe(40);
    });

    it('the decide chip counts them, a chip stays while only they are left', () => {
        const images = { id: 'T0480', kind: 'task', section: 'images' } as unknown as LiveWaiting;
        expect(waitingChips([images], 3)).toEqual([{ section: 'decide', count: 3 }, { section: 'images', count: 1 }]);
        expect(waitingChips([images])).toEqual([]);
        expect(effectiveWaitingSections([images], ['decide'], 3)).toEqual(['decide']);
        expect(effectiveWaitingSections([images], ['decide'])).toEqual([]);
    });

    it('stands after the last group with a decision, else first', () => {
        const g = (key: string, section: string): WaitingGroupRows => ({ key, group: null, items: [{ id: key, section } as unknown as LiveWaiting] });
        expect(reviewGroupIndex([g('hypotheses', 'decide'), g('conflicts', 'decide'), g('repo:R1', 'images')])).toBe(2);
        expect(reviewGroupIndex([g('repo:R1', 'images')])).toBe(0);
        expect(reviewGroupIndex([])).toBe(0);
    });

    it('rows shown: 20, then as many as "Next 20 ›" asked', () => {
        expect(reviewRowsShown(new Map())).toBe(REVIEW_ROWS_STEP);
        expect(reviewRowsShown(new Map([['group:review', true], ['group:review:40', true]]))).toBe(40);
    });

    it('the search finds a task by its wording, number, a change and the proposal', () => {
        const items = [
            item('T0412', 'Dohledat křest Václava', { review: { at: 'x', changes: [{ kind: 'conflict', ref: 'X0021', at: 'x' }], proposal: { do: 'drop', why: 'Matrika shořela.', at: 'x' } } }),
            item('T0413', 'Napsat faře v Lomnici'),
        ];
        expect(reviewSearch(items, tokenize('')).shown).toHaveLength(2);
        expect(reviewSearch(items, tokenize('lomnici')).shown.map(i => i.task)).toEqual(['T0413']);
        expect(reviewSearch(items, tokenize('X0021')).shown.map(i => i.task)).toEqual(['T0412']);
        expect(reviewSearch(items, tokenize('shorela')).shown.map(i => i.task)).toEqual(['T0412']);
        const byNo = reviewSearch(items, tokenize('T0413'));
        expect(byNo.shown.map(i => i.task)).toEqual(['T0413']);
        expect(byNo.hits.get('T0413')?.t).toBe(1);
        expect(reviewSearch(items, tokenize('H0012')).shown).toHaveLength(1);
    });
});

describe('the run of the agent (spec 194 U4 §1)', () => {
    const review = (run?: Record<string, unknown>, rev = 'r1') => ({ rev, count: 0, human: 0, proposed: 0, ...(run ? { run } : {}) }) as LiveReview;
    const run = (id: string, state: string) => ({ id, state, done: 2, total: 2, at: '2026-12-18T10:00:00Z', task: 'T0499' });

    it('says a run done once, only after it was seen waiting or at work', () => {
        const said: string[] = [];
        onReviewRunDone((_h, r) => said.push(r.id));
        try {
            const h: ReviewHolder = {};
            syncReview(h, '', review(run('rr-a', 'done')), () => {});
            expect(said).toEqual([]);
            syncReview(h, '', review(run('rr-b', 'queued')), () => {});
            syncReview(h, '', review(run('rr-b', 'running')), () => {});
            syncReview(h, '', review(run('rr-b', 'done')), () => {});
            syncReview(h, '', review(run('rr-b', 'done'), 'r2'), () => {});
            expect(said).toEqual(['rr-b']);
            // Stopped is no end with proposals; another run's done is not this one's.
            syncReview(h, '', review(run('rr-c', 'running')), () => {});
            syncReview(h, '', review(run('rr-c', 'stopped')), () => {});
            syncReview(h, '', review(run('rr-d', 'done')), () => {});
            expect(said).toEqual(['rr-b']);
            // The stream's event says it as the status does (once for both).
            const h2: ReviewHolder = {};
            syncReview(h2, '', review(run('rr-e', 'running')), () => {});
            noteReviewEvent(h2, '', { rev: 'r3', count: 0, run: run('rr-e', 'done') }, () => {});
            syncReview(h2, '', review(run('rr-e', 'done'), 'r4'), () => {});
            expect(said).toEqual(['rr-b', 'rr-e']);
        } finally {
            onReviewRunDone(null);
        }
    });

    it("reads a review write asked by the overview's window", () => {
        expect(readReviewWindowWrite({ do: 'run' })).toEqual({ do: 'run' });
        expect(readReviewWindowWrite({ do: 'dry' })).toEqual({ do: 'dry' });
        expect(readReviewWindowWrite({ do: 'stop', x: 1 })).toEqual({ do: 'stop' });
        expect(readReviewWindowWrite({ do: 'undo', undo: 'rv-12ab' })).toEqual({ do: 'undo', undo: 'rv-12ab' });
        expect(readReviewWindowWrite({ do: 'keep', tasks: ['T0412'], expect: 'r1' })).toEqual({ do: 'keep', tasks: ['T0412'], expect: 'r1' });
        expect(readReviewWindowWrite({ do: 'proposal' })).toEqual({ do: 'proposal' });
        expect(readReviewWindowWrite({ do: 'keep' })).toBeNull();
        expect(readReviewWindowWrite({ do: 'drop', tasks: [1] })).toBeNull();
        expect(readReviewWindowWrite({ do: 'undo' })).toBeNull();
        expect(readReviewWindowWrite({ do: 'apply' })).toBeNull();
        expect(readReviewWindowWrite(null)).toBeNull();
    });

    it("reads the main window's answer: anything not one is no answer", () => {
        expect(readReviewWindowAnswer({ ok: true, run: 'rr-a', task: 'T0499' })).toEqual({ ok: true, run: 'rr-a', task: 'T0499' });
        expect(readReviewWindowAnswer({ ok: true, done: 'x', skipped: [] })).toMatchObject({ ok: false, code: 'network' });
        expect(readReviewWindowAnswer({ ok: false, code: 'invalid', errorCode: 'review.agentless', status: 403 })).toMatchObject({ errorCode: 'review.agentless' });
        expect(readReviewWindowAnswer(null)).toMatchObject({ ok: false, code: 'network' });
    });

    it("takes the main window's state of the runs in the overview's window", () => {
        resetReviewRows();
        applyReviewRunWindowState({ own: ['rr-a', 3], stopping: ['rr-a'], agentless: ['R1'] });
        expect(reviewRunWindowState()).toEqual({ own: ['rr-a'], stopping: ['rr-a'], agentless: ['R1'] });
        applyReviewRunWindowState({ own: [], stopping: [], agentless: [] });
        expect(reviewRunWindowState().stopping).toEqual([]);
        resetReviewRows();
    });
});

describe('the tasks to reconsider elsewhere (spec 194 U4 §4)', () => {
    const live = (o: Partial<LiveReview> = {}): LiveReview => ({ rev: 'a1', count: 5, human: 2, proposed: 1, ...o });

    it('out of the queue: the research\'s count, else those no person\'s; none without task.review', () => {
        const on = ['task.review'];
        expect(reviewOutOfQueue(session({ features: on, review: live(), queueCounts: { review: 4 } as LiveSession['queueCounts'] }))).toBe(4);
        expect(reviewOutOfQueue(session({ features: on, review: live() }))).toBe(3);
        expect(reviewOutOfQueue(session({ features: on, review: live({ count: 2, human: 2 }) }))).toBe(0);
        expect(reviewOutOfQueue(session({ features: [], review: live() }))).toBe(0);
        expect(reviewOutOfQueue(session({ features: on }))).toBe(0);
    });

    it('the tasks a hypothesis marked, from the list read with task.review', () => {
        const items = [
            item('T0412', 'a'), item('T0451', 'b', { review: { at: 'x', changes: [{ kind: 'conflict', ref: 'X0003', at: 'x' }] } }),
            item('T0460', 'c', { review: { at: 'x', changes: [{ kind: 'conflict', ref: 'X0003', at: 'x' }, { kind: 'hypothesis', ref: 'H0012', at: 'x', outcome: 'B' }] } }),
        ];
        expect(reviewMarkedBy(items, 'hypothesis', 'H0012').map(x => x.task)).toEqual(['T0412', 'T0460']);
        expect(reviewMarkedBy(items, 'hypothesis', 'H0099')).toEqual([]);
        expect(reviewMarkedBy(null, 'hypothesis', 'H0012')).toEqual([]);
        expect(reviewItemsOf(session({ features: ['task.review'], reviewItems: items }))).toBe(items);
        expect(reviewItemsOf(session({ features: [], reviewItems: items }))).toEqual([]);
        expect(reviewItemsOf(null)).toEqual([]);
    });
});

describe('reviewRunStartsInTerminal (spec 194 D1)', () => {
    it('at once in the terminal only when drawn so, no run works and one may take it now', () => {
        expect(reviewRunStartsInTerminal(true, { working: 0, now: { can: true } })).toBe(true);
        // Drawn through the bridge (an agent at work when it was drawn): never the terminal, whatever the answer.
        expect(reviewRunStartsInTerminal(false, { working: 0, now: { can: true } })).toBe(false);
        // A run at work takes it up, or the research says it waits (the most runs at once): the waiting line's Start now.
        expect(reviewRunStartsInTerminal(true, { working: 1, now: { can: true } })).toBe(false);
        expect(reviewRunStartsInTerminal(true, { working: 0, now: { can: false, why: 'limit' } })).toBe(false);
        // Not said (an older answer): not in the terminal.
        expect(reviewRunStartsInTerminal(true, {})).toBe(false);
        expect(reviewRunStartsInTerminal(true, { working: 0 })).toBe(false);
    });
});
