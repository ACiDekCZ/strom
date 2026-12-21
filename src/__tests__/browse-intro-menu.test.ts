/**
 * The recipient's start again from the menu (1221 §3): ⋯'s row "Introduction"
 * and its divider only in view mode, "Introduction and message" when the file
 * carries a signature or a message. The DOM is a few fake elements.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { introHasMessage } from '../browse-start.js';
import { treeManagementMethods } from '../ui/tree-management.js';
import { setLanguage } from '../strings.js';
import type { EmbeddedDataEnvelope, StromData } from '../types.js';

interface FakeEl {
    id: string; hidden: boolean; label: { textContent: string };
    after: (o: FakeEl) => void; before: (o: FakeEl) => void; querySelector: () => { textContent: string };
}

/** Moves of the rows, as "a > b" (b put after a) and "b < a" (b put before a). */
let moves: string[] = [];

function fakeEl(id: string): FakeEl {
    const label = { textContent: '' };
    const el: FakeEl = {
        id, hidden: true, label, querySelector: () => label,
        after: (o) => { moves.push(`${el.id} > ${o.id}`); },
        before: (o) => { moves.push(`${o.id} < ${el.id}`); },
    };
    return el;
}

const IDS = ['actions-browse-follow', 'actions-browse-row', 'actions-browse-divider', 'actions-intro-row', 'actions-intro-divider',
    'actions-ann-row', 'actions-sources-row', 'actions-materials-row', 'actions-lists-row', 'actions-view-houses-row'];
let els: Record<string, FakeEl>;

function sync(browse: boolean, envelope: Partial<EmbeddedDataEnvelope> | null, fromFile = !!envelope): void {
    moves = [];
    vi.spyOn(DataManager, 'isBrowse').mockReturnValue(browse);
    vi.spyOn(DataManager, 'isBrowseFromFile').mockReturnValue(browse && fromFile);
    vi.spyOn(DataManager, 'isLiveFollowing').mockReturnValue(false);
    vi.spyOn(DataManager, 'getEmbeddedEnvelope').mockReturnValue(envelope as EmbeddedDataEnvelope | null);
    vi.spyOn(DataManager, 'getData').mockReturnValue({ version: 1, persons: {}, partnerships: {} } as unknown as StromData);
    treeManagementMethods.syncBrowseActionsMenu.call({} as never);
}

beforeEach(() => {
    setLanguage('en');
    els = Object.fromEntries(IDS.map(id => [id, fakeEl(id)]));
    vi.stubGlobal('document', { getElementById: (id: string) => els[id] ?? null });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('⋯ Introduction (1221 §3)', () => {
    it('in editing neither the row nor its divider', () => {
        sync(false, null);
        expect(els['actions-intro-row'].hidden).toBe(true);
        expect(els['actions-intro-divider'].hidden).toBe(true);
    });

    it('the own app in view mode: "Introduction" (no file, no message)', () => {
        sync(true, null);
        expect(els['actions-intro-row'].hidden).toBe(false);
        expect(els['actions-intro-divider'].hidden).toBe(false);
        expect(els['actions-intro-row'].label.textContent).toBe('Introduction');
    });

    it('a file with a message or a signature: "Introduction and message"; without either "Introduction"', () => {
        sync(true, { senderMessage: 'Dear Odvin, the whole family.' });
        expect(els['actions-intro-row'].label.textContent).toBe('Introduction and message');
        sync(true, { senderName: 'Ysolde' });
        expect(els['actions-intro-row'].label.textContent).toBe('Introduction and message');
        sync(true, { senderName: '  ', senderMessage: '' });
        expect(els['actions-intro-row'].label.textContent).toBe('Introduction');
    });

    it('a file: the first row, before View mode\'s switch; the own app: right under the switch\'s divider', () => {
        sync(true, { senderName: 'Ysolde' });
        expect(moves.slice(0, 2)).toEqual(['actions-intro-row < actions-browse-row', 'actions-intro-row > actions-intro-divider']);
        sync(true, null);
        expect(moves.slice(0, 2)).toEqual(['actions-browse-divider > actions-intro-row', 'actions-intro-row > actions-intro-divider']);
    });

    it('in the menu\'s language', () => {
        setLanguage('de');
        sync(true, { senderMessage: 'Lieber Odvin' });
        expect(els['actions-intro-row'].label.textContent).toBe('Einstieg und Nachricht');
        setLanguage('cs');
        sync(true, null);
        expect(els['actions-intro-row'].label.textContent).toBe('Úvod');
    });

    it('introHasMessage: a signature or a message, blanks do not count', () => {
        expect(introHasMessage(null)).toBe(false);
        expect(introHasMessage({ senderName: ' ', senderMessage: '\n' })).toBe(false);
        expect(introHasMessage({ senderMessage: 'x' })).toBe(true);
        expect(introHasMessage({ senderName: 'Ysolde' })).toBe(true);
    });
});
