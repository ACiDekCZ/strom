/**
 * The mode an output's dialog starts with and its memory (spec 166 K1.5, C9):
 * one rule for the book and its pages, the person page, the poster and a view's
 * print, and the Gift; a stricter Settings set after the choice wins (spec 151 N11).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SettingsManager } from '../settings.js';
import { TreeManager } from '../tree-manager.js';
import { bookMemoryKey } from '../book-memory.js';
import {
    defaultOutputPrivacy, loadOutputPrivacyMemory, outputPrivacyKey, rememberOutputPrivacy,
} from '../output-privacy-default.js';
import type { PrivacyMode } from '../privacy.js';

function fakeStorage(items: Record<string, string> = {}): Storage & { items: Record<string, string> } {
    return {
        items,
        getItem: (k: string) => items[k] ?? null,
        setItem: (k: string, v: string) => { items[k] = v; },
    } as unknown as Storage & { items: Record<string, string> };
}

const settings = (mode: PrivacyMode): void => { vi.spyOn(SettingsManager, 'getOutputPrivacy').mockReturnValue(mode); };

describe('defaultOutputPrivacy: one start and one memory for every output dialog (spec 166 K1.5)', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('without a choice for the tree: the Settings\' mode', () => {
        settings('anonymous');
        const store = fakeStorage();
        for (const kind of ['book', 'familyPages', 'personPage', 'poster', 'print', 'gift'] as const) {
            expect(defaultOutputPrivacy(kind, 't1', store)).toEqual({ mode: 'anonymous', origin: 'settings' });
        }
        expect(defaultOutputPrivacy('book', null, store)).toEqual({ mode: 'anonymous', origin: 'settings' });
    });

    it('the outputs without a dialog memory always start from Settings', () => {
        settings('minimal');
        const store = fakeStorage();
        rememberOutputPrivacy('html', 't1', 'full', store);
        expect(store.items).toEqual({});
        for (const kind of ['html', 'share', 'sharePacket', 'gedcom', 'csv', 'table', 'housePage', 'statsCsv', 'treeHealth'] as const) {
            expect(defaultOutputPrivacy(kind, 't1', store)).toEqual({ mode: 'minimal', origin: 'settings' });
        }
    });

    it('a chosen mode is the tree\'s: the book and its pages share it, the poster and the print share theirs', () => {
        settings('initials');
        const store = fakeStorage();
        rememberOutputPrivacy('familyPages', 't1', 'anonymous', store);
        rememberOutputPrivacy('print', 't1', 'full', store);
        rememberOutputPrivacy('gift', 't1', 'omit', store);
        expect(defaultOutputPrivacy('book', 't1', store)).toEqual({ mode: 'anonymous', origin: 'tree' });
        expect(defaultOutputPrivacy('familyPages', 't1', store)).toEqual({ mode: 'anonymous', origin: 'tree' });
        expect(defaultOutputPrivacy('poster', 't1', store)).toEqual({ mode: 'full', origin: 'tree' });
        expect(defaultOutputPrivacy('gift', 't1', store)).toEqual({ mode: 'omit', origin: 'tree' });
        // Another tree has none.
        expect(defaultOutputPrivacy('book', 't2', store)).toEqual({ mode: 'initials', origin: 'settings' });
        // The person page has its own.
        vi.spyOn(TreeManager, 'getPersonPageExport').mockReturnValue(undefined);
        expect(defaultOutputPrivacy('personPage', 't1', store)).toEqual({ mode: 'initials', origin: 'settings' });
        // One key a tree.
        expect(Object.keys(store.items)).toEqual([outputPrivacyKey('t1')]);
    });

    it('the Settings\' own mode is not remembered as a choice: the output follows Settings later', () => {
        settings('initials');
        const store = fakeStorage();
        rememberOutputPrivacy('poster', 't1', 'initials', store);
        expect(loadOutputPrivacyMemory('poster', 't1', store)).toEqual({ settings: 'initials' });
        settings('minimal');
        expect(defaultOutputPrivacy('poster', 't1', store)).toEqual({ mode: 'minimal', origin: 'settings' });
    });

    it('a stricter Settings set after the choice wins; a milder one does not (spec 151 N11)', () => {
        settings('initials');
        const store = fakeStorage();
        rememberOutputPrivacy('book', 't1', 'full', store);
        // Settings stricter, changed after the choice: Settings.
        settings('anonymous');
        expect(defaultOutputPrivacy('book', 't1', store)).toEqual({ mode: 'anonymous', origin: 'settings' });
        // A stricter choice stands over a milder Settings.
        settings('initials');
        rememberOutputPrivacy('book', 't1', 'omit', store);
        settings('full');
        expect(defaultOutputPrivacy('book', 't1', store)).toEqual({ mode: 'omit', origin: 'tree' });
        // A milder choice made under the stricter Settings it was made beside stands.
        settings('anonymous');
        rememberOutputPrivacy('gift', 't1', 'initials', store);
        expect(defaultOutputPrivacy('gift', 't1', store)).toEqual({ mode: 'initials', origin: 'tree' });
    });

    it('an older memory (the book\'s, the person page\'s) is read until one is written; its unchosen Initials gives way to a stricter Settings', () => {
        settings('initials');
        const store = fakeStorage({ [bookMemoryKey('t1')]: JSON.stringify({ privacy: 'minimal' }) });
        expect(defaultOutputPrivacy('book', 't1', store)).toEqual({ mode: 'minimal', origin: 'tree' });
        const older = fakeStorage({ [bookMemoryKey('t1')]: JSON.stringify({ privacy: 'initials' }) });
        settings('anonymous');
        expect(defaultOutputPrivacy('familyPages', 't1', older)).toEqual({ mode: 'anonymous', origin: 'settings' });
        vi.spyOn(TreeManager, 'getPersonPageExport').mockReturnValue({ groups: {}, privacy: 'initials', privacyChosen: true } as never);
        expect(defaultOutputPrivacy('personPage', 't1', store)).toEqual({ mode: 'initials', origin: 'tree' });
        // A newer entry wins over the older memory.
        rememberOutputPrivacy('book', 't1', 'omit', store);
        expect(defaultOutputPrivacy('book', 't1', store)).toEqual({ mode: 'omit', origin: 'tree' });
    });

    it('a broken entry or no storage: Settings, never an error', () => {
        settings('minimal');
        const broken = fakeStorage({ [outputPrivacyKey('t1')]: '{not json' });
        expect(defaultOutputPrivacy('poster', 't1', broken)).toEqual({ mode: 'minimal', origin: 'settings' });
        const odd = fakeStorage({ [outputPrivacyKey('t1')]: JSON.stringify({ poster: { mode: 'nope' } }) });
        expect(defaultOutputPrivacy('poster', 't1', odd)).toEqual({ mode: 'minimal', origin: 'settings' });
        expect(() => rememberOutputPrivacy('poster', 't1', 'full', null)).not.toThrow();
        expect(defaultOutputPrivacy('poster', 't1', null)).toEqual({ mode: 'minimal', origin: 'settings' });
    });
});
