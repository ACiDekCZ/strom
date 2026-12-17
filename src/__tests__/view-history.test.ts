/**
 * The view's back/forward history (src/view-history.ts): a new focus,
 * children shown or hidden and a jump to a card elsewhere are steps; back
 * restores the view before a step and forward retraces it.
 */

import { describe, it, expect } from 'vitest';
import {
    ViewHistoryEntry, ShownChildrenSnapshot, emptyViewHistory, pushViewStep, stepViewHistory, liveEntry, sameShown, shownKey,
    sameTransform, historyView, VIEW_HISTORY_LIMIT, samePartnerUnions,
} from '../view-history.js';
import type { PersonId, PartnershipId } from '../types.js';

const id = (s: string) => s as PersonId;
const shown = (...ids: string[]): ShownChildrenSnapshot[] =>
    ids.map(s => ({ id: id(s), visibleBefore: new Set([id(`${s}_kid`)]), broughtIn: new Set([id(`${s}_new`)]) }));
const entry = (focus: string, ...ids: string[]): ViewHistoryEntry => ({ focus: id(focus), shown: shown(...ids) });
const T0 = { scale: 1, tx: 0, ty: 0 };
const all = () => true;
const last = (stack: ViewHistoryEntry[]): ViewHistoryEntry => stack[stack.length - 1];

describe('view history', () => {
    it('a step pushes the view before it and clears forward', () => {
        const h = emptyViewHistory();
        h.forward.push(entry('x'));
        pushViewStep(h, entry('a'));
        expect(h.back.map(e => e.focus)).toEqual(['a']);
        expect(h.forward).toEqual([]);
    });

    it('a step of Hide others (spec 189 K1.13 §1.3): back restores it and the view mode, forward retraces both', () => {
        const h = emptyViewHistory();
        // "8 not shown ›" from the Descendants: off and Descendants before, on and Family after
        pushViewStep(h, { ...entry('f'), hideOthers: false, viewMode: 'descendants', view: T0 });
        const now = { ...entry('f'), hideOthers: true, viewMode: 'family' as const };
        const back = stepViewHistory(h, 'back', now, { scale: 1, tx: 5, ty: 0 }, all)!;
        expect(back.hideOthers).toBe(false);
        expect(back.viewMode).toBe('descendants');
        expect(last(h.forward)).toMatchObject({ hideOthers: true, viewMode: 'family', view: { scale: 1, tx: 5, ty: 0 } });
        const fwd = stepViewHistory(h, 'forward', { ...entry('f'), hideOthers: false, viewMode: 'descendants' }, T0, all)!;
        expect(fwd.hideOthers).toBe(true);
        expect(fwd.viewMode).toBe('family');
        expect(last(h.back)).toMatchObject({ hideOthers: false, viewMode: 'descendants' });
    });

    it('keeps at most the limit of steps (the oldest drop out)', () => {
        const h = emptyViewHistory();
        for (let i = 0; i < VIEW_HISTORY_LIMIT + 5; i++) pushViewStep(h, entry(`p${i}`));
        expect(h.back).toHaveLength(VIEW_HISTORY_LIMIT);
        expect(h.back[0].focus).toBe('p5');
    });

    it('nested children shown, back twice, forward twice: each step retraced with the card it concerned', () => {
        const h = emptyViewHistory();
        // focus f; show the children of a, then of a's child c
        pushViewStep(h, { ...entry('f'), anchorId: id('a') });
        pushViewStep(h, { ...entry('f', 'a'), anchorId: id('c') });
        let current = entry('f', 'a', 'c');

        const b1 = stepViewHistory(h, 'back', current, T0, all)!;
        expect(b1.shown.map(s => s.id)).toEqual(['a']);
        expect(b1.anchorId).toBe('c');
        expect(last(h.forward).shown.map(s => s.id)).toEqual(['a', 'c']);
        expect(last(h.forward).anchorId).toBe('c');
        current = b1;

        const b2 = stepViewHistory(h, 'back', current, T0, all)!;
        expect(b2.shown).toEqual([]);
        expect(b2.anchorId).toBe('a');
        expect(h.back).toEqual([]);
        current = b2;

        const f1 = stepViewHistory(h, 'forward', current, T0, all)!;
        expect(f1.shown.map(s => s.id)).toEqual(['a']);
        expect(f1.anchorId).toBe('a');
        current = f1;
        const f2 = stepViewHistory(h, 'forward', current, T0, all)!;
        expect(f2.shown.map(s => s.id)).toEqual(['a', 'c']);
        // what closing needs comes back with the entry
        expect([...f2.shown[1].broughtIn]).toEqual(['c_new']);
        expect([...f2.shown[0].visibleBefore]).toEqual(['a_kid']);
        expect(h.forward).toEqual([]);
        expect(h.back).toHaveLength(2);
    });

    it('"Hide shown children": back brings every expansion at once, forward hides them again as hide all', () => {
        const h = emptyViewHistory();
        pushViewStep(h, { ...entry('f', 'a', 'b'), anchorId: id('a'), restoreView: true });
        const back = stepViewHistory(h, 'back', entry('f'), T0, all)!;
        expect(back.shown.map(s => s.id)).toEqual(['a', 'b']);
        const fwd = stepViewHistory(h, 'forward', back, T0, all, undefined, p => p === 'a' ? { x: 40, y: 50 } : null)!;
        expect(fwd.shown).toEqual([]);
        expect(fwd.restoreView).toBe(true);
        expect(fwd.anchorId).toBe('a');
        // the way back again: the first card goes where it stands now
        expect(last(h.back).anchorAt).toEqual({ x: 40, y: 50 });
        expect(last(h.back).shown.map(s => s.id)).toEqual(['a', 'b']);
    });

    it('a new focus: back returns the focus with the children it showed, forward the new focus with its own', () => {
        const h = emptyViewHistory();
        pushViewStep(h, entry('f', 'a'));
        const back = stepViewHistory(h, 'back', entry('g', 'x'), T0, all)!;
        expect(back.focus).toBe('f');
        expect(back.shown.map(s => s.id)).toEqual(['a']);
        expect(back.anchorId).toBeUndefined();
        const fwd = stepViewHistory(h, 'forward', back, T0, all)!;
        expect(fwd.focus).toBe('g');
        expect(fwd.shown.map(s => s.id)).toEqual(['x']);
    });

    it('a jump: back returns the pan and zoom before it, forward the ones it left', () => {
        const h = emptyViewHistory();
        const before = { scale: 0.8, tx: 10, ty: 20 };
        const after = { scale: 0.8, tx: -400, ty: 90 };
        pushViewStep(h, { ...entry('f', 'a'), view: before });
        const back = stepViewHistory(h, 'back', entry('f', 'a'), after, all)!;
        expect(back.view).toEqual(before);
        expect(last(h.forward).view).toEqual(after);
        const fwd = stepViewHistory(h, 'forward', back, { scale: 1, tx: 0, ty: 0 }, all)!;
        expect(fwd.view).toEqual(after);
        // a step without a jump carries no pan and zoom
        pushViewStep(h, entry('f'));
        stepViewHistory(h, 'back', entry('g'), after, all);
        expect(last(h.forward).view).toBeUndefined();
    });

    it('a jump, a new focus, back twice: forward retraces the jump, though back over the focus centred the view', () => {
        // The renderer's flow: a new focus is a step with the view it left; back over it
        // centres on the focus, and the view it left stands in for the centred one
        const h = emptyViewHistory();
        const before = { scale: 2.5, tx: 10, ty: 20 };
        const jumped = { scale: 1.2, tx: -400, ty: 90 };
        const centred = { scale: 1.2, tx: -960, ty: 40 };
        const other = { scale: 1.2, tx: 300, ty: -80 };
        pushViewStep(h, { ...entry('f', 'a'), view: before });
        pushViewStep(h, { ...entry('f', 'a'), leftView: jumped });
        for (let round = 0; round < 2; round++) {
            const toFocus = stepViewHistory(h, 'back', entry('g'), other, all)!;
            expect(toFocus.focus).toBe('f');
            expect(toFocus.leftView).toEqual(jumped);
            // the forward entry keeps the view the new focus had, for going back over it later
            expect(last(h.forward).leftView).toEqual(other);
            const standIn = { view: toFocus.leftView!, landed: centred };
            const toJump = stepViewHistory(h, 'back', entry('f', 'a'), historyView(centred, standIn), all)!;
            expect(toJump.view).toEqual(before);
            const fwdJump = stepViewHistory(h, 'forward', entry('f', 'a'), before, all)!;
            expect(fwdJump.view).toEqual(jumped);
            const fwdFocus = stepViewHistory(h, 'forward', entry('f', 'a'), jumped, all)!;
            expect(fwdFocus.focus).toBe('g');
            expect(last(h.back).leftView).toEqual(jumped);
            expect(h.forward).toEqual([]);
        }
        // A view moved by hand since: the stand-in no longer holds
        expect(historyView(other, { view: jumped, landed: centred })).toEqual(other);
        expect(historyView(centred, null)).toEqual(centred);
    });

    it('skips an entry whose focus was deleted and drops shown children of deleted persons', () => {
        const h = emptyViewHistory();
        pushViewStep(h, entry('f', 'a', 'gone'));
        pushViewStep(h, entry('deleted'));
        const exists = (p: PersonId) => p !== 'deleted' && p !== 'gone';
        const back = stepViewHistory(h, 'back', entry('g'), T0, exists)!;
        expect(back.focus).toBe('f');
        expect(back.shown.map(s => s.id)).toEqual(['a']);
        expect(h.back).toEqual([]);
        expect(h.forward).toHaveLength(1);
        expect(liveEntry(entry('deleted'), exists)).toBeNull();
    });

    it('`usable` skips entries (outside the family view: a step of the children alone)', () => {
        const h = emptyViewHistory();
        pushViewStep(h, entry('e'));
        pushViewStep(h, { ...entry('f'), anchorId: id('a') });
        const current = entry('f');
        const back = stepViewHistory(h, 'back', current, T0, all, e => e.focus !== current.focus)!;
        expect(back.focus).toBe('e');
        expect(h.forward).toHaveLength(1);
    });

    it('nothing to step to: null, the stacks stay', () => {
        const h = emptyViewHistory();
        expect(stepViewHistory(h, 'back', entry('f'), T0, all)).toBeNull();
        expect(h.forward).toEqual([]);
    });

    it('sameShown compares order; sameTransform tolerates sub-pixel pans', () => {
        expect(sameShown(shown('a', 'b'), shown('a', 'b'))).toBe(true);
        expect(sameShown(shown('a', 'b'), shown('b', 'a'))).toBe(false);
        expect(sameShown(shown('a'), shown('a', 'b'))).toBe(false);
        // The parents shown by a siblings tab (one step) differ from the same parents shown one by one
        const bySiblings = shown('a', 'b').map(s => ({ ...s, siblingsOf: id('p') }));
        expect(sameShown(bySiblings, shown('a', 'b'))).toBe(false);
        expect(sameShown(bySiblings, shown('a', 'b').map(s => ({ ...s, siblingsOf: id('p') })))).toBe(true);
        // A person's parents shown beyond the depth (§4) and the same person's children are two steps
        const parentsOfA = shown('a').map(s => ({ ...s, parents: true as const }));
        expect(sameShown(parentsOfA, shown('a'))).toBe(false);
        expect(sameShown(parentsOfA, shown('a').map(s => ({ ...s, parents: true as const })))).toBe(true);
        expect(shownKey(parentsOfA[0])).not.toBe(shownKey(shown('a')[0]));
        // The other partners shown in place (§5) are a third step of the same person
        const partnersOfA = shown('a').map(s => ({ ...s, partners: true as const }));
        expect(sameShown(partnersOfA, shown('a'))).toBe(false);
        expect(sameShown(partnersOfA, parentsOfA)).toBe(false);
        expect(sameShown(partnersOfA, shown('a').map(s => ({ ...s, partners: true as const })))).toBe(true);
        expect(new Set([shownKey(partnersOfA[0]), shownKey(parentsOfA[0]), shownKey(shown('a')[0])]).size).toBe(3);
        // Round 6 §42: one partner picked and then the next are two steps of the same key
        const u = (...xs: string[]) => xs as unknown as PartnershipId[];
        const pickedOne = partnersOfA.map(s => ({ ...s, partnerUnions: u('u1'), partnerOffered: u('u1', 'u2') }));
        const pickedTwo = partnersOfA.map(s => ({ ...s, partnerUnions: u('u1', 'u2'), partnerOffered: u('u1', 'u2') }));
        expect(shownKey(pickedOne[0])).toBe(shownKey(pickedTwo[0]));
        expect(sameShown(pickedOne, pickedTwo)).toBe(false);
        expect(sameShown(pickedOne, pickedOne.map(s => ({ ...s, partnerUnions: u('u1') })))).toBe(true);
        expect(samePartnerUnions(pickedOne[0], partnersOfA[0])).toBe(false);
        expect(samePartnerUnions(partnersOfA[0], shown('a')[0])).toBe(true);
        expect(sameTransform({ scale: 1, tx: 0, ty: 0 }, { scale: 1, tx: 0.2, ty: -0.3 })).toBe(true);
        expect(sameTransform({ scale: 1, tx: 0, ty: 0 }, { scale: 1, tx: 3, ty: 0 })).toBe(false);
        expect(sameTransform({ scale: 1, tx: 0, ty: 0 }, { scale: 0.9, tx: 0, ty: 0 })).toBe(false);
    });
});
