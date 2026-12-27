/**
 * What a saved merge waits for and what closing the guide says (spec 204
 * K1, K3): the words and the numbers of the guide itself, a group with no
 * link to the tree included; and the tree a merge made of such a group.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { isOwnTreeOf } from '../merge/undo-view.js';
import { closeText, mergeLeft } from '../merge/wizard-text.js';
import { getCurrentLanguage, setLanguage, strings } from '../strings.js';
import type { StromData } from '../types.js';

const lang = getCurrentLanguage();
afterEach(() => setLanguage(lang));

describe('what a saved merge waits for', () => {
    it('says the pairs and the groups to decide, never conflicts', () => {
        setLanguage('cs');
        const left = mergeLeft({ reviewed: 1, total: 5, pending: 2, pendingGroups: 1 });
        const W = strings.mergeWizard;
        expect(left).toEqual({ texts: [W.pendingLeft(2), W.pendingGroupsLeft(1)], waits: true });
        expect(left.texts.join(' ')).not.toMatch(/rozpor/);
    });

    it('says that everything is decided, in every language', () => {
        for (const l of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(l);
            expect(mergeLeft({ reviewed: 5, total: 5, pending: 0, pendingGroups: 0 })).toEqual({ texts: [strings.mergeWizard.allDecided], waits: false });
        }
    });

    it('a merge saved without those counts says how many people were gone through', () => {
        expect(mergeLeft({ reviewed: 1, total: 5 })).toEqual({ texts: [strings.merge.reviewedCount(1, 5)], waits: false });
    });
});

describe('what closing the guide says', () => {
    it('names the group still to decide next to the pairs, or alone', () => {
        setLanguage('cs');
        const W = strings.mergeWizard;
        expect(closeText({ decided: 1, of: 2 }, 0)).toBe(W.closeMsg(1, 2));
        expect(closeText({ decided: 2, of: 2 }, 1)).toBe(`${W.closeMsg(2, 2)} Zbývá rozhodnout 1 skupinu bez vazby na strom.`);
        expect(closeText({ decided: 0, of: 0 }, 5)).toBe(`${W.closeMsgPlain} Zbývá rozhodnout 5 skupin bez vazby na strom.`);
    });
});

describe('the tree a merge made of a group', () => {
    const data = (id: string, newTree: boolean): StromData => ({ persons: {}, partnerships: {}, merges: [{ id, target: { newTree } }] }) as unknown as StromData;

    it('is known by its record, a tree merged by itself is not', () => {
        expect(isOwnTreeOf(data('m1-g2', true), 'm1')).toBe(true);
        expect(isOwnTreeOf(data('m1-g2', false), 'm1')).toBe(false);
        expect(isOwnTreeOf(data('m1', true), 'm1')).toBe(false);
        expect(isOwnTreeOf(data('m10-g2', true), 'm1')).toBe(false);
    });
});
