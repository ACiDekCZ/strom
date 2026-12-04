/**
 * The print of a view with protected living people (spec 166 C7): which key
 * is the print, which views the poster prints, when the protection applies,
 * and the sentence in each language. Invented data.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isPosterView, isPrintShortcut, viewPrintNote, viewPrintProtected } from '../ui/view-print-ui.js';
import { getStringsForLang } from '../strings.js';
import type { StromData } from '../types.js';

const key = (k: Partial<KeyboardEvent>) => ({ key: 'p', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...k });

function tree(living: boolean): StromData {
    const p = { isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
    return {
        persons: {
            d1: { ...p, id: 'd1', firstName: 'Orvald', lastName: 'Quenby', gender: 'male', birthDate: '1850', deathDate: '1920' },
            ...(living ? { l1: { ...p, id: 'l1', firstName: 'Ysolde', lastName: 'Quenby', gender: 'female', birthDate: '1984' } } : {}),
        },
        partnerships: {},
    } as unknown as StromData;
}

describe('the print of a view (spec 166 C7)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-15T12:00:00Z')); });
    afterAll(() => { vi.useRealTimers(); });

    it('Cmd+P or Ctrl+P, nothing else held', () => {
        expect(isPrintShortcut(key({ metaKey: true }))).toBe(true);
        expect(isPrintShortcut(key({ ctrlKey: true, key: 'P' }))).toBe(true);
        expect(isPrintShortcut(key({}))).toBe(false);
        expect(isPrintShortcut(key({ metaKey: true, shiftKey: true }))).toBe(false);
        expect(isPrintShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
        expect(isPrintShortcut(key({ metaKey: true, key: 's' }))).toBe(false);
    });

    it('the poster prints the tree, the descendants, the fan and the timeline; not the map and the table', () => {
        for (const v of ['family', 'descendants', 'fan', 'timeline'] as const) expect(isPosterView(v)).toBe(true);
        for (const v of ['map', 'table'] as const) expect(isPosterView(v)).toBe(false);
    });

    it('protected only with living people and a mode other than Full details', () => {
        expect(viewPrintProtected(tree(true), 'initials', 2026)).toBe(true);
        expect(viewPrintProtected(tree(true), 'omit', 2026)).toBe(true);
        expect(viewPrintProtected(tree(true), 'full', 2026)).toBe(false);
        expect(viewPrintProtected(tree(false), 'initials', 2026)).toBe(false);
    });

    it('one sentence for the poster\'s views, another for the map and the table; impersonal in every language', () => {
        expect(viewPrintNote('fan')).toBe(getStringsForLang('en').poster.printLiving);
        expect(viewPrintNote('table')).toBe(getStringsForLang('en').poster.printLivingOther);
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            const P = getStringsForLang(lang).poster;
            expect(P.printLiving.length).toBeGreaterThan(20);
            expect(P.printLivingOther.length).toBeGreaterThan(20);
            expect(`${P.printLiving} ${P.printLivingOther}`).not.toMatch(/\b(you|your|Sie|Ihr|du|vy|váš|vaše)\b/i);
        }
    });
});
