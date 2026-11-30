/**
 * The research diary's default view (spec 142 §22): the view, the period and the filters a Diary opened anew
 * starts with, chosen by the user. The view, the kind of period and the kinds are kept for all trees in the
 * live section choices (`d` of the record v3, `live-section-prefs.ts`); the direction, the person and the
 * archive or place per tree in Settings (`SettingsManager.setDiaryDefaultForTree`). Kept on this device:
 * nothing is synchronised, nothing goes into the tree or an export. Without a choice: What happened, the
 * day, no filters (`APP_DIARY_DEFAULT`).
 */

import { SettingsManager, type DiaryDefaultFilters } from '../settings.js';
import { DIARY_KINDS, type DiaryKind, type DiaryPlace, type DiaryView } from '../research-diary-found.js';
import { type DiaryPeriod, periodDays, shiftDay } from '../research-diary.js';
import {
    type DiaryDefaultPeriod, type DiaryDefaultRecord, cleanDiaryDefault, diaryDefaultRecord, setDiaryDefaultRecord,
} from './live-section-prefs.js';

/** The whole default view of a tree: the view, the period, the kinds and the tree's filters. */
export interface DiaryDefaultView {
    view: DiaryView;
    period: DiaryDefaultPeriod;
    /** The kinds picked (none: all), in the order of DIARY_KINDS. */
    kinds: DiaryKind[];
    /** A direction (G…) or 'none'. */
    line?: string;
    /** A person (P…). */
    person?: string;
    place?: DiaryPlace;
}

/** The app's default: What happened, the day, no filters. */
export const APP_DIARY_DEFAULT: Readonly<DiaryDefaultView> = { view: 'found', period: 'day', kinds: [] };

/** What a tree's filters are checked against (a direction gone from the research, a person not in the tree). */
export interface DiaryDefaultCheck {
    line?: (id: string) => boolean;
    person?: (refn: string) => boolean;
}

/**
 * The default view of a tree: the record's view, period and kinds with the tree's filters; a direction or a
 * person the check refuses is left out quietly. Without a record: the app's default (the tree's filters
 * alone are no default).
 */
export function diaryDefault(treeId: string | null, check: DiaryDefaultCheck = {}): DiaryDefaultView {
    const d = diaryDefaultRecord();
    if (!d) return { ...APP_DIARY_DEFAULT, kinds: [] };
    const out: DiaryDefaultView = { view: d.view, period: d.period, kinds: [...(d.kinds ?? [])] };
    const f = SettingsManager.getDiaryDefaultForTree(treeId);
    if (f?.line && (f.line === 'none' || !check.line || check.line(f.line))) out.line = f.line;
    if (f?.person && (!check.person || check.person(f.person))) out.person = f.person;
    if (f?.place) out.place = { ...f.place };
    return out;
}

/** What a tree's default is kept as now, for Undo (`restoreDiaryDefault`). */
export interface DiaryDefaultSaved { d?: DiaryDefaultRecord; tree: DiaryDefaultFilters | null }

function savedNow(treeId: string): DiaryDefaultSaved {
    const d = diaryDefaultRecord();
    return { ...(d ? { d } : {}), tree: SettingsManager.getDiaryDefaultForTree(treeId) };
}

function treeFilters(v: Pick<DiaryDefaultView, 'line' | 'person' | 'place'>): DiaryDefaultFilters | null {
    const f: DiaryDefaultFilters = {};
    if (v.line && v.line !== 'all') f.line = v.line;
    if (v.person) f.person = v.person;
    if (v.place) f.place = { kind: v.place.kind, name: v.place.name, ...(v.place.id ? { id: v.place.id } : {}) };
    return Object.keys(f).length > 0 ? f : null;
}

/** Keep a view as the default (the tree's filters for this tree); returns what was kept before, for Undo. */
export function setDiaryDefault(treeId: string, v: DiaryDefaultView): DiaryDefaultSaved {
    const before = savedNow(treeId);
    SettingsManager.setDiaryDefaultForTree(treeId, treeFilters(v));
    const kinds = DIARY_KINDS.filter(k => v.kinds.includes(k));
    setDiaryDefaultRecord({ view: v.view, period: v.period, ...(kinds.length > 0 ? { kinds } : {}) });
    return before;
}

/** Back to the app's default (the record's `d` and this tree's filters forgotten); returns what was kept before. */
export function resetDiaryDefault(treeId: string): DiaryDefaultSaved {
    const before = savedNow(treeId);
    SettingsManager.setDiaryDefaultForTree(treeId, null);
    setDiaryDefaultRecord(undefined);
    return before;
}

/** Put a default back as it was (Undo). */
export function restoreDiaryDefault(treeId: string, saved: DiaryDefaultSaved): void {
    SettingsManager.setDiaryDefaultForTree(treeId, saved.tree);
    setDiaryDefaultRecord(cleanDiaryDefault(saved.d));
}

function samePeriod(a: DiaryDefaultPeriod, b: DiaryDefaultPeriod): boolean {
    return typeof a === 'string' || typeof b === 'string' ? a === b : a.days === b.days;
}

/** Whether two default views are the same (the kinds as a set; the place by its kind and name). */
export function sameDiaryDefault(a: DiaryDefaultView, b: DiaryDefaultView): boolean {
    const kinds = (k: readonly DiaryKind[]): string => DIARY_KINDS.filter(x => k.includes(x)).join();
    const place = (p: DiaryPlace | undefined): string => (p ? `${p.kind}:${p.name}` : '');
    return a.view === b.view && samePeriod(a.period, b.period) && kinds(a.kinds) === kinds(b.kinds)
        && (a.line ?? '') === (b.line ?? '') && (a.person ?? '') === (b.person ?? '') && place(a.place) === place(b.place);
}

/** Whether a view is the app's default. */
export function isAppDiaryDefault(v: DiaryDefaultView): boolean {
    return sameDiaryDefault(v, APP_DIARY_DEFAULT as DiaryDefaultView);
}

/** The kind of a period shown, as a default keeps it (From–to as its number of days). */
export function diaryDefaultPeriodOf(p: DiaryPeriod, today: string): DiaryDefaultPeriod {
    if (p.kind === 'range') return { days: periodDays(p, today).n };
    return p.kind;
}

/**
 * The period a default opens (ending today): Since last followed needs when the tree was last followed on
 * this device (none: the day); the last N days a From–to ending today.
 */
export function diaryPeriodOfDefault(p: DiaryDefaultPeriod, today: string, since: string | null): DiaryPeriod {
    if (typeof p === 'object') return { kind: 'range', end: '', from: shiftDay(today, -(p.days - 1)) };
    if (p === 'since') return since ? { kind: 'since', end: '', since } : { kind: 'day', end: '' };
    return { kind: p, end: '' };
}
