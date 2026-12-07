/**
 * A hypothesis decided here without the terminal (spec 174 U4 §5): the offer
 * (hypothesisPickable `direct`), the card's plan of a direct card against
 * today's link and choose ways, and the lines of what the research wrote.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { hypothesisCardPlan, type HypothesisCardState } from '../research-hypothesis-card.js';
import { hypothesisPickable, HYPOTHESIS_BIG_JOIN, type HypothesisPickEnv } from '../research-hypothesis-pick.js';
import { hypothesisResultLines } from '../research-hypotheses.js';
import type { DecideDone } from '../research-decide.js';
import { HYPOTHESIS_DECIDE_LINK_FEATURE } from '../research-link.js';
import { hypothesisDecideBody } from '../ui/hypothesis-decide-ui.js';
import { setLanguage } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId, ResearchHypothesis, StromData } from '../types.js';

afterEach(() => setLanguage('en'));

function openHypo(extra: Partial<ResearchHypothesis> = {}): ResearchHypothesis {
    return {
        id: 'H0031', title: 'Who is the father of Emil?', status: 'open', pickable: true,
        variants: [
            { id: 'A', title: 'Adolf Quellner', links: [{ kind: 'child', a: 'P1', b: 'P2' }] as never },
            { id: 'B', title: 'Hugo Quellner', links: [{ kind: 'child', a: 'P1', b: 'P3' }] as never },
        ],
        proposal: { variant: 'B', text: 'The register names Hugo.' },
        ...extra,
    };
}

describe('hypothesisPickable: decided here', () => {
    const base: HypothesisPickEnv = { readOnly: false, features: [HYPOTHESIS_DECIDE_LINK_FEATURE], linkAvailable: true };

    it('direct where the research decides as the app paired here (or to be paired) or through a device\'s gateway, even with no link said', () => {
        expect(hypothesisPickable(openHypo(), { ...base, decide: 'here' })).toBe('direct');
        expect(hypothesisPickable(openHypo(), { ...base, decide: 'device' })).toBe('direct');
        expect(hypothesisPickable(openHypo(), { ...base, features: [], linkAvailable: true, decide: 'device' })).toBe('direct');
        expect(hypothesisPickable(openHypo(), { ...base, decide: 'pair' })).toBe('direct');
        expect(hypothesisPickable(openHypo(), { ...base, features: ['decide.here'], linkAvailable: false, decide: 'here' })).toBe('direct');
    });

    it('today\'s way for an older research, a device away from its gateway or a tree only read', () => {
        expect(hypothesisPickable(openHypo(), { ...base, decide: 'link' })).toBe('pick');
        expect(hypothesisPickable(openHypo(), base)).toBe('pick');
        expect(hypothesisPickable(openHypo(), { ...base, decide: 'none' })).toBe('pick');
        expect(hypothesisPickable(openHypo(), { ...base, readOnly: true, decide: 'here' })).toBe('readonly');
        expect(hypothesisPickable(openHypo({ pickable: undefined }), { ...base, decide: 'here' })).toBe('old');
    });
});

describe('hypothesisCardPlan: direct, pick and link', () => {
    const plan = (h: ResearchHypothesis, state: HypothesisCardState | null = null, extra: { changing?: boolean; mode?: 'here' | 'pair' } = {}) =>
        hypothesisCardPlan(h, 'direct', { changing: extra.changing, direct: { mode: extra.mode ?? 'here', state } });

    it('an open one: the proposal first, the versions, No version holds and Leave open as choices; Send off until a choice', () => {
        const p = plan(openHypo());
        expect(p.direct).toMatchObject({ choosing: true, accept: 'B', none: true, leave: true, picked: null, reason: { disabled: false } });
        expect(p.direct!.send).toEqual({ disabled: true, busy: false, label: 'send' });
        expect(p.variants.map(v => v.choose)).toEqual(['on', 'on']);
        expect(p.variants.map(v => v.pick)).toEqual([null, null]);
        expect(p.foot).toBeNull();
        expect(p.link).toBeNull();
    });

    it('a choice made: Send on; Leave open has no reason, its sentence instead', () => {
        expect(plan(openHypo(), { kind: 'draft', choice: 'A', note: '' }).direct!.send).toEqual({ disabled: false, busy: false, label: 'send' });
        const leave = plan(openHypo(), { kind: 'draft', choice: 'keep-open', note: 'x' }).direct!;
        expect(leave.reason).toBeNull();
        expect(leave.leaveLine).toBe(true);
    });

    it('no proposal, or left open already: no accept row, no Leave open', () => {
        expect(plan(openHypo({ proposal: undefined })).direct!.accept).toBeNull();
        const left = plan(openHypo({ leftOpen: '2026-11-02' })).direct!;
        expect(left.accept).toBeNull();
        expect(left.leave).toBe(false);
        expect(plan(openHypo({ proposal: { variant: null } })).direct!.accept).toBe('');
    });

    it('a large link chosen says so above Send', () => {
        const big = openHypo({ variants: [{ id: 'A', title: 'X', links: [], people: HYPOTHESIS_BIG_JOIN + 12 }] });
        expect(plan(big, { kind: 'draft', choice: 'A', note: '' }).direct!.big).toBe(HYPOTHESIS_BIG_JOIN + 12);
        expect(plan(big, { kind: 'draft', choice: 'keep-open', note: '' }).direct!.big).toBe(0);
    });

    it('asked: every choice and the reason off, Send busy', () => {
        const p = plan(openHypo(), { kind: 'busy', choice: 'B', note: 'r' });
        expect(p.direct).toMatchObject({ off: true, reason: { disabled: true }, send: { disabled: true, busy: true, label: 'send' } });
        expect(p.variants.map(v => v.choose)).toEqual(['off', 'off']);
    });

    it('not through: Try again with its line; refused with the research\'s words; the old link staying: Decide anyway', () => {
        expect(plan(openHypo(), { kind: 'error', choice: 'B', note: '', error: 'busy' }).direct).toMatchObject({
            send: { label: 'retry', disabled: false }, line: { tone: 'error', text: 'decideBusy' } });
        expect(plan(openHypo(), { kind: 'error', choice: 'B', note: '', error: 'network' }).direct!.line!.text).toBe('errNet');
        expect(plan(openHypo(), { kind: 'error', choice: 'B', note: '', error: 'refused', reason: 'no' }).direct!.line!.text).toBe('refused');
        const stays = plan(openHypo(), { kind: 'error', choice: 'B', note: '', error: 'stays' }).direct!;
        expect(stays.staysWarn).toBe(true);
        expect(stays.send!.label).toBe('anyway');
    });

    it('not paired yet: Send pairs first (the conflict\'s steps)', () => {
        const p = plan(openHypo(), { kind: 'draft', choice: 'A', note: '' }, { mode: 'pair' }).direct!;
        expect(p.send!.label).toBe('pair');
        expect(p.line).toEqual({ tone: 'info', text: 'pairNote' });
    });

    it('decided: Change and Reopen; changing — the version holding now off, a staying one warns before Send', () => {
        const decided = openHypo({ status: 'decided', chosen: 'A', proposal: undefined, reopen: { ok: false, type: 'work', stays: ['B'] } });
        const p = plan(decided);
        expect(p.direct!.choosing).toBe(false);
        expect(p.decided).toMatchObject({ change: true });
        const ch = plan(decided, { kind: 'draft', choice: 'B', note: '' }, { changing: true });
        expect(ch.variants.map(v => v.choose)).toEqual(['off', 'on']);
        expect(ch.variants[0]!.tag).toBe('holds');
        expect(ch.direct).toMatchObject({ choosing: true, none: true, leave: false, staysWarn: true, send: { label: 'anyway' } });
        expect(ch.foot!.cancelChange).toBe(true);
    });

    it('decided here or elsewhere: the result, no choices', () => {
        const reply: DecideDone = { ok: true, decided: 'H0031', variant: 'B', head: 'h2', parent: 'h1', written: '' };
        const done = plan(openHypo(), { kind: 'done', choice: 'B', reply }).direct!;
        expect(done).toMatchObject({ choosing: false, result: true });
        expect(plan(openHypo(), { kind: 'elsewhere', note: 'r' }).direct!.elsewhere).toBe(true);
    });

    it('today\'s pick (choose and Enter) and link cards have no direct plan', () => {
        expect(hypothesisCardPlan(openHypo(), 'pick').direct).toBeNull();
        expect(hypothesisCardPlan(openHypo(), 'pick').variants.map(v => v.pick)).toEqual(['on', 'on']);
        expect(hypothesisCardPlan(openHypo(), 'old', { linkable: true }).link).toBe('main');
    });
});

describe('the body of a choice', () => {
    it('the proposal, a version (confirmed staying), none, leave open; the reason as decision, cut, never on leave open', () => {
        expect(hypothesisDecideBody('proposed', '  Register 1891 ')).toEqual({ proposed: true, decision: 'Register 1891' });
        expect(hypothesisDecideBody('B', '')).toEqual({ variant: 'B' });
        expect(hypothesisDecideBody('B', 'x', true)).toEqual({ variant: 'B', decision: 'x', confirm: 'stays' });
        expect(hypothesisDecideBody('abandon', 'none fits')).toEqual({ abandon: true, decision: 'none fits' });
        expect(hypothesisDecideBody('keep-open', 'ignored')).toEqual({ keepOpen: true });
        expect((hypothesisDecideBody('A', 'é'.repeat(300)) as { decision: string }).decision.length).toBeLessThanOrEqual(200);
    });
});

describe('hypothesisResultLines', () => {
    const person = (id: string, refn: string, first: string, last: string, gender: 'male' | 'female'): Person =>
        ({ id, refn, firstName: first, lastName: last, gender, partnerships: [], parentIds: [], childIds: [] } as unknown as Person);
    const data = {
        persons: {
            p1: person('p1', 'P0001', 'Emil', 'Quellner', 'male'),
            p2: person('p2', 'P0002', 'Hugo', 'Quellner', 'male'),
            p3: person('p3', 'P0003', 'Olga', 'Pfundová', 'female'),
        } as unknown as Record<PersonId, Person>,
        partnerships: {
            f1: { id: 'f1', person1Id: 'p3', person2Id: 'p2', childIds: [], researchId: 'F0007' } as unknown as Partnership,
        } as Record<PartnershipId, Partnership>,
    } as Pick<StromData, 'persons' | 'partnerships'>;
    const reply = (extra: Partial<DecideDone>): DecideDone => ({ ok: true, decided: 'H0031', variant: 'B', head: 'h2', parent: 'h1', written: 'Wrote it.', ...extra });

    it('wrote: the decision and each link in the tree now (father first)', () => {
        const lines = hypothesisResultLines(reply({
            wrote: [{ kind: 'child', person: 'P0001', family: 'F0007' }, { kind: 'partners', person: 'P0002', family: 'F0007' }],
            notWritten: [],
        }), openHypo(), data);
        expect(lines).toEqual([
            { tone: 'plain', text: 'Decided: B – Hugo Quellner.' },
            { tone: 'plain', text: 'In the tree now: Emil Quellner as a child of the family Hugo Quellner + Olga Pfundová.' },
            { tone: 'plain', text: 'In the tree now: Hugo Quellner + Olga Pfundová as spouses.' },
        ]);
    });

    it('notWritten: why by every code, the agent writing it later', () => {
        const nw = (code: string, family?: string) => hypothesisResultLines(reply({
            wrote: [], notWritten: [{ kind: 'child', person: 'P0001', parents: ['P0002', 'P0003'], code, ...(family ? { family } : {}) }],
        }), openHypo(), data)[1];
        expect(nw('parents', 'F0007')).toEqual({ tone: 'warn',
            text: 'Not written to the tree: Emil Quellner as a child of the family Hugo Quellner + Olga Pfundová (already has birth parents in the family Hugo Quellner + Olga Pfundová). The agent writes it in its next work.' });
        expect(nw('merge')!.text).toContain('(the people are to be merged first)');
        expect(nw('siblings')!.text).toContain('(siblings without common parents in the tree)');
        expect(nw('ancestor')!.text).toContain('(it would make a loop among the ancestors)');
        expect(nw('other')!.text).toBe('Not written to the tree: Emil Quellner as a child of the family Hugo Quellner + Olga Pfundová. The agent writes it in its next work.');
    });

    it('an unknown code or a person not here: the research\'s own words, once', () => {
        const lines = hypothesisResultLines(reply({
            wrote: [{ kind: 'child', person: 'P9999', family: 'F0007' }],
            notWritten: [{ kind: 'child', person: 'P0001', code: 'cycle-new' }],
        }), openHypo(), data);
        expect(lines).toEqual([
            { tone: 'plain', text: 'Decided: B – Hugo Quellner.' },
            { tone: 'warn', text: 'Wrote it.' },
        ]);
    });

    it('no version holds, left open; an older research without links: its words; Czech', () => {
        expect(hypothesisResultLines(reply({ variant: undefined, state: 'abandoned', written: '' }), openHypo(), data))
            .toEqual([{ tone: 'plain', text: 'Decided: no version holds.' }]);
        expect(hypothesisResultLines(reply({ variant: undefined, state: 'open', written: 'Left.' }), openHypo(), data))
            .toEqual([{ tone: 'plain', text: 'Left open.' }, { tone: 'plain', text: 'Left.' }]);
        setLanguage('cs');
        expect(hypothesisResultLines(reply({ wrote: [{ kind: 'child', person: 'P0001', family: 'F0007' }] }), openHypo(), data).map(l => l.text)).toEqual([
            'Rozhodnuto: B – Hugo Quellner.', 'Ve stromu hned: Emil Quellner jako dítě rodiny Hugo Quellner + Olga Pfundová.',
        ]);
    });
});
