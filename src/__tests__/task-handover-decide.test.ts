/**
 * The agent decides a result (spec 201 §2.11): what is worth starting it, what it wrote and what is left in words, whom
 * an item left waits for, that nothing left is written unticked — and that the app never sends an accept by proposals.
 */
import { askedNew } from '../task-handover-accept';
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/task-handover.json';
import { sanitizeHandoverPlan, type HandoverDecision, type HandoverPlan } from '../task-handover.js';
import { agentDecisions, autoDoneText, autoLeft, autoWorth, decidedWord, handoverSource, leftTag, leftUnticked } from '../task-handover-decide.js';

type Rec = Record<string, unknown>;
const plan = (over: Rec = {}): HandoverPlan => sanitizeHandoverPlan({ ...structuredClone((fixture as unknown as { plan: Rec }).plan), ...over })!;
const by = (choice: HandoverDecision['choice'], who: 'agent' | 'human' = 'agent'): HandoverDecision => ({ title: 'Birth', choice, by: who } as HandoverDecision);
const LANGS = ['en', 'cs', 'de', 'pl'] as const;

describe('the agent decides a result', () => {
    it('one\'s own computer and another person are two sources', () => {
        expect(handoverSource(plan())).toBe('other');
        const p = plan();
        p.result.from.kind = 'computer';
        expect(handoverSource(p)).toBe('own');
    });

    it('is worth starting only with something to decide: conflicts and searches are a person\'s', () => {
        expect(autoWorth(plan())).toBe(true);
        expect(autoWorth(plan({ new: [], changes: [], same: [], counts: { conflicts: 1, leads: 1 } }))).toBe(false);
    });

    it('counts what is left by why, conflicts apart', () => {
        const p = plan();
        const left = [{ key: p.same[0]!.key, why: 'person' as const }, { key: p.new[0]!.key, why: 'mismatch' as const }, { key: p.conflicts[0]!.key, why: 'person' as const }];
        const rest = plan({ changes: [], new: [(fixture as unknown as { plan: { new: Rec[] } }).plan.new[0]!], counts: { new: 1, same: 1 } });
        expect(autoLeft(rest, left, new Set([p.conflicts[0]!.key]))).toEqual({ n: 2, same: 1, changes: 0, mismatch: 1, fresh: 0 });
        // The plan not read again: the count said by the research, without the conflict.
        expect(autoLeft(plan({ new: [], changes: [], same: [], counts: {} }), left, new Set([p.conflicts[0]!.key])).n).toBe(2);
    });

    it('a new person who may be one of the tree is left once: as the question', () => {
        const p = plan();
        const who = p.same[0]!.result;
        const twin = { key: 'aaaa0000bbbb', kind: 'person', title: `${who.name} (*${who.born ?? '1846'})` };
        const fact = { ...(fixture as unknown as { plan: { new: Rec[] } }).plan.new.find(n => n.kind === 'fact')! };
        const rest = plan({ changes: [], conflicts: [], new: [twin, fact], counts: { new: 2, same: 1 } });
        expect([...askedNew(rest)]).toEqual([twin.key]);
        expect(autoLeft(rest, [{ key: p.same[0]!.key, why: 'person' }, { key: String(fact.key), why: 'unreviewed' }])).toEqual({ n: 2, same: 1, changes: 0, mismatch: 0, fresh: 1 });
        expect(leftUnticked(rest, new Set())).toEqual([fact.key]);
    });

    it('says what was written, what was not taken over and what is left, in every language', () => {
        const list = [by('take'), by('skip'), by('later'), by('take', 'human')];
        expect(agentDecisions(list)).toHaveLength(2);
        const left = { n: 2, same: 1, changes: 0, mismatch: 1, fresh: 0 };
        expect(autoDoneText({ new: 6, changes: 1 }, agentDecisions(list), left, 'en')).toMatch(/^The agent wrote 6 new and 1 change and did not take over 1 change\. 2 left to decide/);
        for (const l of LANGS) {
            const said = autoDoneText({ new: 6, changes: 1 }, agentDecisions(list), left, l);
            expect(said, l).toContain('6');
            expect(said, l).not.toMatch(/undefined|\{|\bNaN\b/);
            expect(autoDoneText({ new: 6 }, [], { n: 0, same: 0, changes: 0, mismatch: 0, fresh: 0 }, l), l).not.toMatch(/undefined|: *$/);
        }
    });

    it('names what was done with an item and why one is left', () => {
        for (const l of LANGS) {
            expect(decidedWord(by('skip'), l).on, l).toBe(false);
            expect(new Set((['take', 'same', 'other', 'skip'] as const).map(c => decidedWord(by(c), l).text)).size, l).toBe(4);
            expect(new Set((['person', 'later', 'unreviewed'] as const).map(w => leftTag(w, l))).size, l).toBe(3);
            // A scan that does not match and a proposal that fell say it themselves.
            expect(leftTag('mismatch', l) + leftTag('moved', l) + leftTag(undefined, l), l).toBe('');
        }
    });

    it('leaves what is left of the new unticked until a person ticks it', () => {
        const p = plan();
        const facts = p.new.filter(n => n.kind === 'fact').map(n => n.key);
        expect(facts.length).toBeGreaterThan(0);
        // A record (here a source) is never named as left out: the research refuses it.
        expect(p.new.some(n => n.kind !== 'fact')).toBe(true);
        expect(leftUnticked(p, new Set())).toEqual(facts);
        expect(leftUnticked(p, new Set([facts[0]!]))).not.toContain(facts[0]!);
    });
});
