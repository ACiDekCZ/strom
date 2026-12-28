import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { acceptBody, acceptSum, chooseChanges, chooseSame, chooseSkip, keepChoices, noChoices, type AcceptChoices } from '../task-handover-accept.js';
import { handoverRefused, sanitizeHandedMore, sanitizeHandoverPlan, sanitizeHandoverReview, type HandoverPlan, type HandoverReview } from '../task-handover.js';
import {
    agentChoiceText, fillReview, itemReview, planProposals, reviewAgainKeys, reviewConflictText, reviewCount, reviewEmpty, reviewInvalidText, reviewLead, reviewLeft, reviewMoved, reviewReasonText, reviewTally,
    reviewUnseen, reviewUsed,
    scanFindings,
} from '../task-handover-review.js';
import { handoverRefusedText } from '../task-handover-view.js';
import { conflictProposalText } from '../conflict-words.js';
import { waitingConflictFields } from '../research-link.js';

const samples = JSON.parse(readFileSync(new URL('./fixtures/task-handover.json', import.meta.url), 'utf8')) as Record<string, unknown>;
type Rec = Record<string, unknown>;
const planOf = (more: Rec = {}): HandoverPlan => sanitizeHandoverPlan({ ...(samples.plan as Rec), ...more })!;
const reviewOf = (proposals?: Rec[], more: Rec = {}): HandoverReview => sanitizeHandoverReview({ ...(samples.review as Rec), ...(proposals ? { proposals } : {}), ...more })!;
const CHANGE = 'c3e18a5f7d02';
const SAME = '5d94b0e6a1c7';
const NEW = '92d7e5b013ac';
const CONFLICT = 'e7712fd09b48';
const nobody = new Set<string>();
const filled = (r: HandoverReview, hand = nobody, c: AcceptChoices = noChoices()): AcceptChoices => fillReview(planOf(), r, c, hand);

describe('the agent\'s look at a result', () => {
    it('looks at changes, people, conflicts and the new details with a scan, not at sources', () => {
        expect(reviewCount(planOf())).toBe(4);
    });

    it('fills the choices in, and doing it again changes nothing', () => {
        const r = reviewOf();
        const c = filled(r);
        expect([...c.take]).toEqual([CHANGE]);
        expect(c.same.get(SAME)).toBe('later');
        expect([...c.skip]).toEqual([NEW]);
        expect(filled(r, nobody, c)).toEqual(c);
        expect(noChoices().take.size).toBe(0);
    });

    it('never writes over what a person decided', () => {
        const c = chooseSame(noChoices(), SAME, 'other');
        const out = filled(reviewOf([{ key: SAME, choice: 'same', reason: 'Rok sedí.', valid: true }]), new Set([SAME]), c);
        expect(out.same.get(SAME)).toBe('other');
        expect(itemReview(planOf(), reviewOf([{ key: SAME, choice: 'same', reason: 'Rok sedí.', valid: true }]), out, new Set([SAME]), SAME).state).toBe('changed');
    });

    it('a proposal that no longer holds takes its choice back, a person\'s stays', () => {
        const before = filled(reviewOf());
        const gone = reviewOf([CHANGE, SAME, NEW].map((key, i) => ({ key, choice: ['take', 'same', 'skip'][i], reason: 'x', valid: false, why: 'research' })));
        const c = filled(gone, nobody, before);
        expect([c.take.size, c.same.size, c.skip.size]).toEqual([0, 0, 0]);
        expect(filled(gone, new Set([CHANGE]), before).take.has(CHANGE)).toBe(true);
        expect(itemReview(planOf(), gone, c, nobody, CHANGE).state).toBe('invalid');
        expect(reviewAgainKeys(planOf(), gone, new Set([CHANGE])).sort()).toEqual([SAME, NEW].sort());
        expect(reviewUsed(planOf(), gone)).toBe(false);
    });

    it('a choice the kind of item cannot have, or an item not in the plan, is no proposal', () => {
        const r = reviewOf([{ key: SAME, choice: 'take', reason: 'x', valid: true }, { key: CHANGE, choice: 'same', reason: 'x', valid: true }, { key: 'ffffffffffff', choice: 'take', reason: 'x', valid: true }]);
        expect(planProposals(planOf(), r).size).toBe(0);
        const c = filled(r);
        expect([c.take.size, c.same.size]).toEqual([0, 0]);
    });

    it('a conflict is only proposed at, nothing is chosen by it', () => {
        const r = reviewOf([{ key: CONFLICT, choice: 'proposed', reason: 'Zápis je z téhož roku.', valid: true }]);
        const c = filled(r);
        expect(c).toEqual(noChoices());
        const p = planProposals(planOf(), r).get(CONFLICT)!;
        expect(reviewConflictText(planOf().conflicts[0]!, p, 'en')).toContain('Not overwritten');
        expect(reviewTally(planOf(), r, c, nobody)).toEqual({ agent: 0, human: 0 });
    });

    it('what is left to a person: the unsure, the fallen and the unsaid', () => {
        const r = reviewOf();
        expect(reviewLeft(planOf(), r, filled(r), nobody).same.map(s => s.key)).toEqual([SAME]);
        expect(reviewLeft(planOf(), r, filled(r), new Set([SAME])).same).toEqual([]);
        const unsure = reviewOf([{ key: CHANGE, choice: 'later', reason: 'Nečitelné.', valid: true }]);
        const left = reviewLeft(planOf(), unsure, filled(unsure), nobody);
        expect(left.changes.map(x => x.key)).toEqual([CHANGE]);
        expect(reviewLead(planOf(), unsure, filled(unsure), nobody, 'en')).toBe('The agent reviewed 1 item and filled in the choices. 2 items left to decide: maybe the same person, 1 change.');
        expect(reviewLead(planOf(), r, filled(r), new Set([SAME]), 'cs')).toBe('Agent posoudil 3 položky a volby předvyplnil. Vše rozhodnuto.');
    });

    it('goes to the research as the choices of a person, with the word that a review stood behind them', () => {
        const r = reviewOf();
        const body = acceptBody('f'.repeat(64), planOf(), filled(r), reviewUsed(planOf(), r));
        expect(body).toMatchObject({ take: [CHANGE], same: { [SAME]: 'later' }, skip: [NEW], review: true });
        const without = acceptBody('f'.repeat(64), planOf(), noChoices());
        expect('skip' in without || 'review' in without).toBe(false);
        expect(acceptSum(planOf(), noChoices()).added - acceptSum(planOf(), filled(r)).added).toBe(1);
    });

    it('counts what followed the agent and what a person made otherwise', () => {
        const r = reviewOf();
        const c = chooseChanges(filled(r), [CHANGE], false);
        expect(reviewTally(planOf(), r, c, new Set([CHANGE]))).toEqual({ agent: 1, human: 1 });
    });

    it('waits only at the items asked for again', () => {
        const r = reviewOf([], { state: 'running', done: 0, total: 1 });
        expect(itemReview(planOf(), r, noChoices(), nobody, CHANGE, new Set([CHANGE])).state).toBe('waiting');
        expect(itemReview(planOf(), r, noChoices(), nobody, SAME, new Set([CHANGE])).state).toBe('none');
        expect(itemReview(planOf(), r, noChoices(), nobody, SAME).state).toBe('waiting');
    });

    it('a detail that does not match its scan is known before its page is read', () => {
        const all = planOf();
        const page = { ...all, new: all.new.filter(n => n.key !== NEW), newMore: 1 };
        const c = fillReview(page, reviewOf(), noChoices(), nobody);
        expect([...c.skip]).toEqual([NEW]);
        expect(acceptBody('f'.repeat(64), page, c)).toHaveProperty('skip', [NEW]);
    });

    it('sorts the details by what is on their scans', () => {
        const r = reviewOf();
        expect(scanFindings(planOf().new, planProposals(planOf(), r)).bad.map(n => n.key)).toEqual([NEW]);
        const good = reviewOf([{ key: NEW, choice: 'take', reason: 'Sedí.', match: true, valid: true }]);
        const f = scanFindings(planOf().new, planProposals(planOf(), good));
        expect([f.bad.length, f.good.length]).toEqual([0, 1]);
    });

    it('a detail left out stays out only while the result says the same of it', () => {
        const a = planOf();
        const c = chooseSkip(noChoices(), NEW, true);
        expect([...keepChoices(a, { ...a, base: 'b2' }, c).choices.skip]).toEqual([NEW]);
        const other = { ...a, base: 'b2', newMore: 0, new: a.new.map(n => (n.key === NEW ? { ...n, value: { text: '1. 1. 1850' } } : n)) };
        expect(keepChoices(a, other, c).choices.skip.size).toBe(0);
    });

    it('says the reasons in every language, the agent\'s words only as they came', () => {
        const bad = '<img src=x onerror=alert(1)>';
        const r = reviewOf([{ key: CHANGE, choice: 'take', reason: bad, valid: true }]);
        const p = planProposals(planOf(), r).get(CHANGE)!;
        for (const l of ['cs', 'en', 'de', 'pl'] as const) {
            expect(reviewReasonText(p, l)).toContain(bad);
            expect(agentChoiceText(p, l)).toContain(bad);
            expect(reviewInvalidText(planOf(), { ...p, valid: false, why: 'research' }, l)).toContain('asi 1843');
            expect(reviewInvalidText(planOf(), { ...p, valid: false, why: 'file' }, l)).not.toContain('asi 1843');
        }
    });
});

/** The shapes the research really sends (Strom Research 1.47: U18b, U19), over the fixture's plan. */
describe('what the research says of a look that did not come to proposals', () => {
    const KEYS = [CHANGE, SAME, NEW, CONFLICT];
    const silent = (why: string, more: Rec = {}): HandoverReview => reviewOf([], { state: 'done', done: 0, total: 4, skipped: KEYS, why: Object.fromEntries(KEYS.map(k => [k, why])), ...more });

    it('done without an answer is no review done: every item says so and all are asked again', () => {
        const r = silent('noAnswer');
        expect(r.why[CHANGE]).toBe('noAnswer');
        expect(reviewEmpty(r)).toBe(true);
        expect(reviewEmpty(reviewOf(undefined, { state: 'done', done: 4, total: 4 }))).toBe(false);
        expect(reviewUnseen(planOf(), r)).toHaveLength(4);
        expect(itemReview(planOf(), r, noChoices(), nobody, CHANGE)).toEqual({ state: 'unreviewed' });
        expect(itemReview(planOf(), r, noChoices(), new Set([CHANGE]), CHANGE)).toEqual({ state: 'none' });
        expect(new Set(reviewAgainKeys(planOf(), r, nobody))).toEqual(new Set(KEYS));
        expect(reviewAgainKeys(planOf(), silent('limit'), nobody)).toEqual([]);
    });

    it('a reason it does not know, or none, is still an item not reviewed; while it runs nothing is', () => {
        const r = silent('later-reason', { why: { [CHANGE]: 'constructor' } });
        expect(r.why).toEqual(Object.fromEntries(KEYS.map(k => [k, 'other'])));
        expect(reviewUnseen(planOf(), { ...r, state: 'running' })).toEqual([]);
    });

    it('the research changed under it, before it began or before it wrote', () => {
        expect(reviewMoved(silent('failed', { state: 'failed', code: 'review.failed', params: { reason: 'result.moved' } }))).toBe(true);
        expect(reviewMoved(silent('failed', { state: 'failed', auto: true, code: 'result.moved' }))).toBe(true);
        expect(reviewMoved(silent('failed', { state: 'failed', code: 'review.failed', params: { reason: 'crash' } }))).toBe(false);
    });

    it('a refusal names the result being reviewed; a person decides is a code of its own', () => {
        const file = 'c'.repeat(64);
        expect(handoverRefused(409, { code: 'review.running', params: { file } })).toMatchObject({ code: 'review.running', params: { file } });
        expect(handoverRefused(409, { code: 'review.running', params: { file: '../x' } }).params.file).toBeUndefined();
        const human = handoverRefused(409, { code: 'handover.decide-human' });
        expect(human.code).toBe('handover.decide-human');
        for (const l of ['cs', 'en', 'de', 'pl'] as const) expect(handoverRefusedText(human, l)).not.toBe(handoverRefusedText(handoverRefused(409, { code: 'x.y' }), l));
    });

    it('the look at a result put aside, on the task handed over', () => {
        const review = { file: 'ab'.repeat(32), result: 'fda62b36-f7af-477d-a0fe-da1729d8cb89', state: 'running', auto: false, done: 1, total: 4 };
        const handed = { to: 'Karel Ukázkový', kind: 'person', since: '2026-12-27', results: 0, remind: false };
        expect(sanitizeHandedMore({ ...handed, review })!.review).toEqual({ file: review.file, state: 'running', auto: false, done: 1, total: 4 });
        for (const bad of [{ ...review, state: 'written' }, { ...review, state: 'idle' }, { ...review, file: 'x' }, null]) expect('review' in sanitizeHandedMore({ ...handed, review: bad })!).toBe(false);
    });

    it('its proposal at the conflict in the queue: the value of its side with the reason; an unsure one names no side', () => {
        const row = (proposal: unknown): Rec => ({ take: true, fact: 'value', values: { user: 'podkovář, 1845', research: 'mlynář, 1845' }, proposal });
        const say = (proposal: unknown): string => conflictProposalText(waitingConflictFields(row(proposal)) as never);
        const reason = '<b>V křestním zápisu</b> je mlynář.';
        expect(say({ choice: 'proposed', reason, by: 'X' })).toBe(`The agent proposes: mlynář, 1845. Reason: ${reason}`);
        expect(say({ choice: 'now', reason })).toContain('podkovář, 1845');
        expect(say({ choice: 'later', reason })).toBe(`The agent was not sure. Reason: ${reason}`);
        for (const none of [undefined, { choice: 'take', reason }, { choice: 'now', reason: '' }]) expect(say(none)).toBe('');
    });
});
