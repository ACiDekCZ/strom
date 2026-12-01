/**
 * The research diary's default view (spec 142 §22): kept in the live section choices (record v3 `d`, for all
 * trees) and the tree's filters in Settings; a direction or person no longer there is left out quietly;
 * Reset to defaults of the sections forgets it, Undo brings it back; the period of a default opens ending today.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SettingsManager } from '../settings.js';
import { SETTINGS_KEY } from '../model-values.js';
import {
    SECTION_PREFS_KEY, cleanDiaryDefault, diaryDefaultRecord, hasSectionPrefs, resetSectionPrefs, restoreSectionPrefs, sectionPrefsSnapshot,
    setSectionPref,
} from '../ui/live-section-prefs.js';
import {
    APP_DIARY_DEFAULT, diaryDefault, diaryDefaultPeriodOf, diaryPeriodOfDefault, isAppDiaryDefault, resetDiaryDefault, restoreDiaryDefault,
    sameDiaryDefault, setDiaryDefault,
} from '../ui/diary-default.js';

let store: Map<string, string>;
let events: number;

beforeEach(() => {
    store = new Map<string, string>();
    events = 0;
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
    vi.stubGlobal('window', {
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
        addEventListener: () => {},
        removeEventListener: () => {},
    });
    vi.stubGlobal('document', { documentElement: { setAttribute: () => {}, lang: '' }, dispatchEvent: () => { events++; return true; } });
    vi.stubGlobal('CustomEvent', class { constructor(public type: string) {} });
    SettingsManager.init();
});
afterEach(() => {
    SettingsManager.setReadOnly(false);
    vi.unstubAllGlobals();
});

const record = (): Record<string, unknown> => JSON.parse(store.get(SECTION_PREFS_KEY) ?? 'null');
const treeFilters = (): unknown => JSON.parse(store.get(SETTINGS_KEY) ?? '{}').diaryDefaultByTree;

describe('the diary default view (spec 142 §22)', () => {
    it('without a choice: What happened, the day, no filters', () => {
        expect(diaryDefault('t1')).toEqual({ view: 'found', period: 'day', kinds: [] });
        expect(isAppDiaryDefault(diaryDefault('t1'))).toBe(true);
    });

    it('saving keeps the view, period and kinds in the record v3 for all trees, the filters per tree', () => {
        setSectionPref('queue', 'collapsed');
        setDiaryDefault('t1', { view: 'sessions', period: 'week', kinds: ['vain', 'persons'], line: 'G2', person: 'P14', place: { kind: 'archive', name: 'SOA Dolní Vranov' } });
        expect(record()).toEqual({ v: 3, s: { queue: 'collapsed' }, d: { view: 'sessions', period: 'week', kinds: ['persons', 'vain'] } });
        expect(treeFilters()).toEqual({ t1: { line: 'G2', person: 'P14', place: { kind: 'archive', name: 'SOA Dolní Vranov' } } });
        expect(diaryDefault('t1')).toEqual({
            view: 'sessions', period: 'week', kinds: ['persons', 'vain'], line: 'G2', person: 'P14', place: { kind: 'archive', name: 'SOA Dolní Vranov' },
        });
        // Another tree: the same view, period and kinds, none of t1's filters.
        expect(diaryDefault('t2')).toEqual({ view: 'sessions', period: 'week', kinds: ['persons', 'vain'] });
        expect(events).toBeGreaterThan(0);
    });

    it('From–to is kept as the last N days and opens ending today', () => {
        expect(diaryDefaultPeriodOf({ kind: 'range', end: '2026-11-20', from: '2026-11-07' }, '2026-11-30')).toEqual({ days: 14 });
        expect(diaryDefaultPeriodOf({ kind: 'month', end: '' }, '2026-11-30')).toBe('month');
        setDiaryDefault('t1', { view: 'found', period: { days: 14 }, kinds: [] });
        expect(record().d).toEqual({ view: 'found', period: { days: 14 } });
        expect(diaryPeriodOfDefault({ days: 14 }, '2026-11-30', null)).toEqual({ kind: 'range', end: '', from: '2026-11-17' });
        expect(diaryPeriodOfDefault('since', '2026-11-30', '2026-11-28T09:00:00Z')).toEqual({ kind: 'since', end: '', since: '2026-11-28T09:00:00Z' });
        // Never followed on this device: the day.
        expect(diaryPeriodOfDefault('since', '2026-11-30', null)).toEqual({ kind: 'day', end: '' });
    });

    it('a direction gone from the research or a person not in the tree is left out quietly', () => {
        setDiaryDefault('t1', { view: 'found', period: 'day', kinds: [], line: 'G7', person: 'P3' });
        const d = diaryDefault('t1', { line: id => id === 'G1', person: () => false });
        expect(d).toEqual({ view: 'found', period: 'day', kinds: [] });
        expect(diaryDefault('t1', { line: id => id === 'G7', person: () => true })).toMatchObject({ line: 'G7', person: 'P3' });
        // No direction is always there.
        setDiaryDefault('t1', { view: 'found', period: 'day', kinds: [], line: 'none' });
        expect(diaryDefault('t1', { line: () => false }).line).toBe('none');
    });

    it('Reset to default forgets it; Undo brings the one before back', () => {
        setDiaryDefault('t1', { view: 'changes', period: 'month', kinds: [], line: 'G2' });
        const before = resetDiaryDefault('t1');
        expect(record().d).toBeUndefined();
        expect(treeFilters()).toBeUndefined();
        expect(isAppDiaryDefault(diaryDefault('t1'))).toBe(true);
        restoreDiaryDefault('t1', before);
        expect(diaryDefault('t1')).toEqual({ view: 'changes', period: 'month', kinds: [], line: 'G2' });
        // Undo of a save: back to no default.
        resetDiaryDefault('t1');
        const saved = setDiaryDefault('t1', { view: 'persons', period: 'day', kinds: [] });
        expect(saved).toEqual({ tree: null });
        restoreDiaryDefault('t1', saved);
        expect(diaryDefaultRecord()).toBeUndefined();
    });

    it("the sections' Reset to defaults forgets the diary's default too, Undo keeps it again", () => {
        setDiaryDefault('t1', { view: 'sessions', period: 'week', kinds: [] });
        expect(hasSectionPrefs()).toBe(true);
        const snap = resetSectionPrefs();
        expect(record()).toEqual({ v: 3, s: {} });
        expect(diaryDefault('t1').view).toBe('found');
        restoreSectionPrefs(snap);
        expect(sectionPrefsSnapshot().d).toEqual({ view: 'sessions', period: 'week' });
    });

    it('a broken or unknown record is no default; a v2 record is taken over without one', () => {
        store.set(SECTION_PREFS_KEY, JSON.stringify({ v: 3, s: {}, d: { view: 'diary', period: 'week' } }));
        expect(diaryDefaultRecord()).toBeUndefined();
        store.set(SECTION_PREFS_KEY, JSON.stringify({ v: 3, s: {}, d: { view: 'found', period: { days: 400 } } }));
        expect(diaryDefaultRecord()).toBeUndefined();
        expect(cleanDiaryDefault({ view: 'found', period: 'since', kinds: ['x', 'waiting'] })).toEqual({ view: 'found', period: 'since', kinds: ['waiting'] });
        store.set(SECTION_PREFS_KEY, JSON.stringify({ v: 2, s: { diary: 'collapsed' } }));
        expect(diaryDefaultRecord()).toBeUndefined();
        expect(record().v).toBe(3);
    });

    it('the same view: the kinds as a set, the place by kind and name', () => {
        expect(sameDiaryDefault(
            { view: 'found', period: { days: 5 }, kinds: ['vain', 'persons'], place: { kind: 'book', name: 'Matrika N 1', id: 'B1' } },
            { view: 'found', period: { days: 5 }, kinds: ['persons', 'vain'], place: { kind: 'book', name: 'Matrika N 1' } },
        )).toBe(true);
        expect(sameDiaryDefault({ ...APP_DIARY_DEFAULT, kinds: [] }, { view: 'found', period: { days: 1 }, kinds: [] })).toBe(false);
        expect(sameDiaryDefault({ ...APP_DIARY_DEFAULT, kinds: [] }, { view: 'found', period: 'day', kinds: [], line: 'G1' })).toBe(false);
    });

    it('a read-only window keeps the tree filters in itself and stores none', () => {
        SettingsManager.setReadOnly(true);
        setDiaryDefault('t1', { view: 'found', period: 'day', kinds: [], person: 'P9' });
        expect(treeFilters()).toBeUndefined();
        expect(diaryDefault('t1').person).toBe('P9');
    });
});
