import { describe, it, expect } from 'vitest';
import { REVIEW_ROWS_STEP, reviewDiffHtml, reviewGroupOf, reviewRowsShown, reviewSearch, reviewTodoCount } from '../ui/review-waiting-ui.js';
import { reviewGroupIndex } from '../research-waiting.js';
import { waitingChips, effectiveWaitingSections, type WaitingGroupRows } from '../research-waiting.js';
import { tokenize } from '../section-search-match.js';
import type { LiveWaiting, ReviewItem } from '../research-link.js';
import type { LiveSession } from '../ui/research-ui.js';

/** Tasks to reconsider in What waits (spec 194 U4 §1, §2, §7): the diff of a new wording, the group's counts and place. Invented data. */

const item = (task: string, text: string, extra: Partial<ReviewItem> = {}): ReviewItem => ({
    task, text, state: 'open', created: '2026-11-30T09:00:00Z',
    review: { at: '2026-12-17T14:05:00Z', changes: [{ kind: 'hypothesis', ref: 'H0012', at: '2026-12-17T14:05:00Z', outcome: 'B' }] },
    ...extra,
});

const session = (o: Partial<LiveSession>): LiveSession => o as LiveSession;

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
