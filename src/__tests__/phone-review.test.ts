/**
 * Tasks to reconsider and a child's move on a phone's Research screen (spec 194 U4 §5, §6): the leading item's meta,
 * a task's change and buttons (the proposal first), what "All as proposed" sends and skips, a move's families by the
 * glance's names; a move's row in Waiting (offered, asked, done by an agent, not allowed here, its families unread).
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLanguage } from '../strings';
import { phoneMoveFamily, phoneMoveNames, phoneReviewActs, phoneReviewAll, phoneReviewChangeNote, phoneReviewChangeText, phoneReviewLeadMeta } from '../ui/phone-review';
import { phoneWaitingKind, phoneWaitingRowData, type PhoneMoveRow } from '../ui/phone-research-ui';
import type { LiveReview, ReviewChange, ReviewItem, ReviewProposal } from '../research-link';
import type { DeviceGlance, DeviceGlanceWaiting } from '../device/device-research-data';
import type { ChildMove } from '../child-move';

const PEOPLE = {
    P0001: { name: 'Josef Pálenský' }, P0002: { name: 'Anna Pálenská' }, P0003: { name: 'Václav Pálenský' },
    P0004: { name: 'Jan Pálenský' }, P0005: { name: 'Marie Pálenská' },
};
const H12: ReviewChange = { kind: 'hypothesis', ref: 'H0012', at: '2026-12-17T14:05:00Z', outcome: 'B' };

function task(id: string, o: Partial<ReviewItem> = {}, proposal?: ReviewProposal['do'], extra: Partial<ReviewProposal> = {}): ReviewItem {
    return {
        task: id, text: `Search the register for ${id}`, state: 'open', created: '2026-11-30T09:00:00Z', ...o,
        review: { at: '2026-12-17T14:05:00Z', changes: [H12], ...o.review, ...(proposal ? { proposal: { do: proposal, why: 'The hypothesis settled it.', at: '2026-12-17T15:20:00Z', ...extra } } : {}) },
    };
}

beforeAll(() => setLanguage('en'));

describe('the leading item "Tasks to reconsider"', () => {
    const review = (proposed: number): LiveReview => ({ rev: 'a1', count: 3, human: 0, proposed });

    it('says how many carry the proposal, then the changes read, each once, the first two and "and n more"', () => {
        const items = [
            task('T1', { review: { at: 'x', changes: [H12, { kind: 'conflict', ref: 'X0004', at: 'x' }] } }),
            task('T2'),
            task('T3', { review: { at: 'x', changes: [{ kind: 'detach', ref: 'P0003', at: 'x' }, { kind: 'duplicate', ref: 'P0009', at: 'x' }] } }),
        ];
        expect(phoneReviewLeadMeta(review(2), items, PEOPLE)).toBe(
            "2 with the agent's proposal · Hypothesis H0012 decided: B · " + `${phoneReviewChangeText({ kind: 'conflict', ref: 'X0004', at: 'x' }, PEOPLE)} · and 2 more`);
        expect(phoneReviewLeadMeta(review(0), [task('T2')], PEOPLE)).toBe('no proposals · Hypothesis H0012 decided: B');
    });

    it('a person by the glance\'s name, else the record\'s title or its ID', () => {
        expect(phoneReviewChangeText({ kind: 'detach', ref: 'P0003', at: 'x' }, PEOPLE)).toContain('Václav Pálenský');
        expect(phoneReviewChangeText({ kind: 'detach', ref: 'P0099', at: 'x', title: 'Jiří Pálenský' }, PEOPLE)).toContain('Jiří Pálenský');
        expect(phoneReviewChangeText({ kind: 'detach', ref: 'P0099', at: 'x' }, PEOPLE)).toContain('P0099');
        expect(phoneReviewChangeText({ kind: 'hypothesis', ref: 'H0012', at: 'x', outcome: 'reopened' }, PEOPLE)).toBe('Hypothesis H0012 reopened');
    });
});

describe('a task to reconsider', () => {
    it('its change since made (or dropped), lower case after the label, "and n more"', () => {
        expect(phoneReviewChangeNote(task('T1'), PEOPLE, 'en')).toBe('Since created: hypothesis H0012 decided: B');
        const two = task('T1', { state: 'dropped', review: { at: 'x', changes: [H12, { kind: 'conflict', ref: 'X0004', at: 'x' }] } });
        expect(phoneReviewChangeNote(two, PEOPLE, 'en')).toBe('Since dropped: hypothesis H0012 decided: B and 1 more');
        expect(phoneReviewChangeNote(task('T1', { review: { at: 'x', changes: [] } }), PEOPLE, 'en')).toBe('');
    });

    it('German keeps the change\'s capital (its nouns)', () => {
        setLanguage('de');
        try {
            expect(phoneReviewChangeNote(task('T1'), PEOPLE, 'de')).toMatch(/ Hypothese H0012/);
        } finally {
            setLanguage('en');
        }
    });

    it('its buttons by the proposal, the proposal first and outlined, the rest as links', () => {
        const acts = (t: ReviewItem) => phoneReviewActs(t).map(a => `${a.what}:${a.key}:${a.label}:${a.cls}`);
        expect(acts(task('T1', {}, 'drop'))).toEqual(['proposal:drop:Drop:is-outline', 'keep:keep:Keep:is-link']);
        expect(acts(task('T1', {}, 'keep'))).toEqual(['proposal:keep:Keep:is-outline', 'drop:drop:Drop:is-link']);
        expect(acts(task('T1', {}, 'reword', { text: 'New words' }))).toEqual(['proposal:reword:Reword:is-outline', 'keep:keep:Keep:is-link', 'drop:drop:Drop:is-link']);
        expect(acts(task('T1', {}, 'merge', { into: 'T0400' }))[0]).toBe('proposal:merge:Merge with T0400:is-outline');
        expect(acts(task('T1'))).toEqual(['keep:keep:Keep:is-outline', 'drop:drop:Drop:is-link']);
        // A dropped task: restore as proposed, or leave it dropped.
        expect(acts(task('T1', { state: 'dropped' }, 'restore'))).toEqual(['proposal:restore:Restore:is-outline', 'keep:keep:Leave dropped:is-link']);
        expect(acts(task('T1', { state: 'dropped' }))).toEqual(['keep:keep:Leave dropped:is-outline']);
    });
});

describe('All as proposed', () => {
    it('sends the tasks with a proposal; a person\'s task to drop or merge is skipped (one by one only), as one without', () => {
        const items = [
            task('T1', {}, 'drop'), task('T2', {}, 'drop'), task('T3', {}, 'keep'), task('T4'),
            task('T5', { human: true }, 'drop'), task('T6', { human: true }, 'keep'), task('T7', {}, 'merge', { into: 'T0400' }),
        ];
        expect(phoneReviewAll(items)).toEqual({ tasks: ['T1', 'T2', 'T3', 'T6', 'T7'], parts: '2× drop · 2× keep · 1× merge with T0400', skip: 2 });
        expect(phoneReviewAll([task('T4')])).toEqual({ tasks: [], parts: '', skip: 1 });
    });
});

describe('a child\'s move on a phone', () => {
    const MOVE: ChildMove = { kind: 'move', hypothesis: 'H0012', variant: 'B', person: 'P0003', from: 'F0001', to: 'F0002', fromParents: ['P0001', 'P0002'], toParents: ['P0004', 'P0005'] };

    it('its families by the parents\' names the glance carries, else the family\'s ID', () => {
        expect(phoneMoveNames(MOVE, PEOPLE)).toEqual({ child: 'Václav Pálenský', from: 'Josef Pálenský + Anna Pálenská', to: 'Jan Pálenský + Marie Pálenská' });
        expect(phoneMoveFamily(['P0001', 'P0099'], 'F0001', PEOPLE)).toBe('F0001');
        expect(phoneMoveFamily([], 'F0001', PEOPLE)).toBe('F0001');
        expect(phoneMoveNames({ ...MOVE, person: 'P0099' }, PEOPLE).child).toBe('P0099');
    });

    const item = (id: string, kind: string): DeviceGlanceWaiting => ({
        id, kind, section: 'decide', phase: 'todo', what: 'Přesunout dítě do rodiny F0002', at: '2026-12-17T14:05:00Z',
        group: { key: 'hypotheses', name: 'Hypotézy', kind: 'other' }, person: 'P0003', do: [],
    });

    it('is a move by its kind or its ID (W-M-, W-MV-)', () => {
        expect(phoneWaitingKind(item('W-M-H0012-P0003', 'move'))).toBe('move');
        expect(phoneWaitingKind(item('W-MV-H0012-P0003', 'moved'))).toBe('move');
        expect(phoneWaitingKind(item('W-M-H0012-P0003', 'other'))).toBe('move');
        expect(phoneWaitingKind(item('H0012', 'hypothesis'))).toBe('hypothesis');
    });

    const NOW = Date.parse('2026-12-17T16:05:00Z');
    const row = (it: DeviceGlanceWaiting, move?: PhoneMoveRow, locked = false) => phoneWaitingRowData(it, undefined, {
        g: { people: PEOPLE } as unknown as DeviceGlance, lang: 'en', now: NOW, seen: null, pc: 'PC', allows: () => true, locked, ...(move ? { move } : {}),
    });

    it('offered: what changes, the family now and by the version; Move to the family … and Leave, without a mark', () => {
        const d = row(item('W-M-H0012-P0003', 'move'), { m: MOVE, asking: false, allowed: true });
        expect(d.tag).toBe('Hypothesis');
        expect(d.text).toBe('Move Václav Pálenský as hypothesis H0012 – B says');
        expect(d.meta).toMatch(/^Now: a child of the family Josef Pálenský \+ Anna Pálenská · /);
        expect(d.note).toBe('By B: a child of the family Jan Pálenský + Marie Pálenská');
        expect(d.acts.map(a => [a.do, a.label, a.cls])).toEqual([
            ['move-ask', 'Move to the family Jan Pálenský + Marie Pálenská', 'is-outline'], ['move-keep', 'Leave', 'is-link']]);
        expect(d.acts.some(a => a.html)).toBe(false);
        expect(d.move).toBe(true);
    });

    it('Move asked: the sentence of what changes under the row, Move and Cancel', () => {
        const d = row(item('W-M-H0012-P0003', 'move'), { m: MOVE, asking: true, allowed: true });
        expect(d.note).toBe('Václav Pálenský stops being a child of the family Josef Pálenský + Anna Pálenská and becomes a child of the family '
            + 'Jan Pálenský + Marie Pálenská. Undone by reopening hypothesis H0012.');
        expect(d.acts.map(a => [a.do, a.label])).toEqual([['move-go', 'Move'], ['move-cancel', 'Cancel']]);
    });

    it('done by an agent\'s decision: what it did, the family before and now; Undo and Keep', () => {
        const d = row(item('W-MV-H0012-P0003', 'moved'), { m: { ...MOVE, kind: 'moved' }, asking: false, allowed: true });
        expect(d.text).toBe('Moved as hypothesis H0012 – B says: Václav Pálenský');
        expect(d.meta).toMatch(/^Before: a child of the family Josef Pálenský \+ Anna Pálenská · /);
        expect(d.note).toBe('Now: a child of the family Jan Pálenský + Marie Pálenská');
        expect(d.acts.map(a => [a.do, a.label])).toEqual([['move-undo', 'Undo'], ['move-stay', 'Keep']]);
    });

    it('not allowed here (the gateway, an archive, refused once): the sentences, no buttons; its families unread: the research\'s sentence alone', () => {
        const off = row(item('W-M-H0012-P0003', 'move'), { m: MOVE, asking: false, allowed: false });
        expect(off.text).toBe('Move Václav Pálenský as hypothesis H0012 – B says');
        expect(off.acts).toEqual([]);
        const unread = row(item('W-M-H0012-P0003', 'move'), { m: null, asking: false, allowed: true });
        expect(unread.text).toBe('Přesunout dítě do rodiny F0002');
        expect(unread.note).toBeUndefined();
        expect(unread.acts).toEqual([]);
        expect(row(item('W-M-H0012-P0003', 'move')).acts).toEqual([]);
    });
});
