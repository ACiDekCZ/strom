/**
 * The window's protection of the living (spec 151 §5, §6, B3): the family
 * pages' window starts from the tree's book and pages (else the Settings'
 * default), a change is the window's alone (the book's memory is never
 * written), the set's cache follows the mode; the person page's window and
 * its print follow the remembered choice of saving a person page.
 * Invented data, fixed clock.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PersonId, StromData } from '../types.js';
import { bookMemoryKey } from '../book-memory.js';
import { SettingsManager } from '../settings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import {
    setWindowPagesPrivacy, windowPagesPrivacy, windowPagesPrivacyPreset, windowSetCacheKey, windowSetLiving, windowPageSet,
} from '../ui/family-pages-ui.js';
import { personPageMethods } from '../ui/person-page-ui.js';
import {
    PERSON_PAGE_ALL_GROUPS, buildPersonPageBody, preparePersonPageData, personPageExportPrivacy, rememberedPersonPagePrivacy, type PersonPageOptions,
} from '../person-page.js';

/** A deceased grandfather and his living granddaughter (invented). */
function tree(): StromData {
    return {
        version: 7,
        persons: {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
                birthDate: '1890-03-02', deathDate: '1960-11-05', partnerships: [], parentIds: [], childIds: ['l1'],
            },
            l1: {
                id: 'l1', firstName: 'Ysolde', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
                birthDate: '1984-07-19', partnerships: [], parentIds: ['d1'], childIds: [],
            },
        },
        partnerships: {},
    } as unknown as StromData;
}

/** A storage that records every write. */
function fakeStorage(items: Record<string, string> = {}): Storage & { setItem: ReturnType<typeof vi.fn> } {
    return {
        getItem: (k: string) => items[k] ?? null,
        setItem: vi.fn((k: string, v: string) => { items[k] = v; }),
    } as unknown as Storage & { setItem: ReturnType<typeof vi.fn> };
}

describe('the family pages window keeps its own protection (spec 151 §5, B3)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        setWindowPagesPrivacy('initials');
    });

    it('prefilled from the tree\'s book and pages, else the Settings\' default; the storage is only read', () => {
        const kept = fakeStorage({ [bookMemoryKey('t1')]: JSON.stringify({ privacy: 'minimal' }) });
        expect(windowPagesPrivacyPreset(kept, 't1')).toEqual({ mode: 'minimal', origin: 'tree' });
        vi.spyOn(SettingsManager, 'getOutputPrivacy').mockReturnValue('anonymous');
        const empty = fakeStorage();
        expect(windowPagesPrivacyPreset(empty, 't1')).toEqual({ mode: 'anonymous', origin: 'settings' });
        expect(windowPagesPrivacyPreset(null, null)).toEqual({ mode: 'anonymous', origin: 'settings' });
        expect(kept.setItem).not.toHaveBeenCalled();
        expect(empty.setItem).not.toHaveBeenCalled();
    });

    it('the cache key carries the mode: another mode is another set', () => {
        const spec = { kind: 'tree' } as const;
        const keys = (['full', 'initials', 'minimal', 'anonymous'] as const).map(m => windowSetCacheKey(spec, m, null));
        expect(new Set(keys).size).toBe(4);
        expect(windowSetCacheKey(spec, 'initials', null)).toBe(windowSetCacheKey(spec, 'initials', null));
    });

    it('the window\'s pages are drawn under its mode; a change never writes the book\'s memory', () => {
        const storage = fakeStorage();
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: storage }));
        DataManager.loadStromData(tree());
        const spec = { kind: 'tree' } as const;

        setWindowPagesPrivacy('full');
        const full = windowPageSet(spec);
        expect(full.options.privacy).toBe('full');
        expect(windowSetLiving(full)).toBe(1);
        expect(full.protectedTree.tree.persons['l1' as PersonId]?.firstName).toBe('Ysolde');

        setWindowPagesPrivacy('initials');
        expect(windowPagesPrivacy()).toBe('initials');
        const prot = windowPageSet(spec);
        expect(prot).not.toBe(full);
        expect(prot.options.privacy).toBe('initials');
        expect(JSON.stringify(prot.protectedTree.tree)).not.toContain('Ysolde');
        // The deceased stay whole.
        expect(prot.protectedTree.tree.persons['d1' as PersonId]?.firstName).toBe('Orvald');
        // The living are still counted (the bar keeps its choice).
        expect(windowSetLiving(prot)).toBe(1);
        expect(storage.setItem.mock.calls.filter(([k]) => String(k).startsWith('strom.book.'))).toEqual([]);
    });
});

describe('the person page\'s window and print follow the remembered choice (spec 151 §6)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    const preset = (saved: 'full' | 'minimal' | undefined) => {
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('t1' as never);
        vi.spyOn(TreeManager, 'getPersonPageExport').mockReturnValue(saved ? { privacy: saved } as never : undefined);
        vi.spyOn(SettingsManager, 'getOutputPrivacy').mockReturnValue('initials');
        const self = { windowPagesPrivacyPreset: () => ({ mode: 'anonymous' as const, origin: 'tree' as const }) };
        return personPageMethods.windowPrivacyPreset.call(self as never);
    };

    it('the remembered choice of saving a person page, else the Settings\' default; the pages\' own from the book', () => {
        expect(preset('minimal')).toEqual({ person: 'minimal', personOrigin: 'tree', pages: 'anonymous', pagesOrigin: 'tree' });
        expect(preset(undefined)).toEqual({ person: 'initials', personOrigin: 'settings', pages: 'anonymous', pagesOrigin: 'tree' });
    });

    it('an Initials of 3.35 nobody chose does not stand over a stricter Settings; a chosen mode does (spec 151 N11)', () => {
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('t1' as never);
        vi.spyOn(TreeManager, 'getPersonPageExport').mockReturnValue({ privacy: 'initials' } as never);
        vi.spyOn(SettingsManager, 'getOutputPrivacy').mockReturnValue('anonymous');
        const self = { windowPagesPrivacyPreset: () => ({ mode: 'anonymous' as const, origin: 'settings' as const }) };
        expect(personPageMethods.windowPrivacyPreset.call(self as never)).toMatchObject({ person: 'anonymous', personOrigin: 'settings' });
        expect(rememberedPersonPagePrivacy({ privacy: 'initials' }, 'anonymous')).toBeUndefined();
        expect(rememberedPersonPagePrivacy({ privacy: 'initials' }, 'omit')).toBeUndefined();
        // Not stricter: the entry stands (Initials over Full data of Settings, as it always did).
        expect(rememberedPersonPagePrivacy({ privacy: 'initials' }, 'initials')).toBe('initials');
        expect(rememberedPersonPagePrivacy({ privacy: 'initials' }, 'full')).toBe('initials');
        // Chosen by hand, or a mode no page without the living ever wrote: the tree's choice.
        expect(rememberedPersonPagePrivacy({ privacy: 'initials', privacyChosen: true }, 'anonymous')).toBe('initials');
        expect(rememberedPersonPagePrivacy({ privacy: 'full' }, 'anonymous')).toBe('full');
        expect(rememberedPersonPagePrivacy({}, 'anonymous')).toBeUndefined();
        expect(rememberedPersonPagePrivacy(undefined, 'anonymous')).toBeUndefined();
    });

    it('the save dialog starts from the remembered choice, else the given default; full data without the living', () => {
        expect(personPageExportPrivacy(true, 'minimal', 'anonymous')).toBe('minimal');
        expect(personPageExportPrivacy(true, undefined, 'anonymous')).toBe('anonymous');
        expect(personPageExportPrivacy(false, 'minimal', 'anonymous')).toBe('full');
    });

    it('the window\'s page (and so its print) is protected under the preset; full data shows the living', () => {
        const op = (privacy: 'full' | 'initials'): PersonPageOptions => ({
            personId: 'd1' as PersonId, lang: 'en', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
            privacy, toggles: { history: true, childEvents: true }, research: true, now: new Date(),
        });
        const shown = (privacy: 'full' | 'initials'): string => {
            const o = op(privacy);
            const page = preparePersonPageData(tree(), o);
            expect(page.living.size).toBe(1);
            return buildPersonPageBody(page, o);
        };
        expect(shown('full')).toContain('Ysolde');
        const prot = shown(preset(undefined).person as 'initials');
        expect(prot).not.toContain('Ysolde');
        expect(prot).toContain('Orvald');
    });
});
