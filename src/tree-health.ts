import {
    RESEARCH_HEALTH_ROWS, RESEARCH_STEP_KINDS, researchHealthRows,
    type ResearchHealthBuiltin, type ResearchHealthRow, type ResearchStepKind,
} from './research-health.js';
import type { Language } from './strings.js';
import type { StromData } from './types.js';

/**
 * The tree check (spec 091): its report as data, without the DOM.
 *
 * The built-in part is assembled from what the app already knows (the data
 * issues, sources, structure, backups, ancestors, places); the research adds
 * its own rows and AI findings through the bridge once it sends them (the
 * `health` features of /status). `buildBuiltinReport` takes the facts already
 * counted by the caller, so it stays pure and quick to test.
 */

/** What a report covers. `import`: what an import or a merge added (its people, null = all of the tree). */
export type HealthScope =
    | { kind: 'tree' }
    | { kind: 'line'; id: string; name?: string; personIds?: string[] }
    | { kind: 'person'; id: string }
    | { kind: 'import'; importId?: string; merge?: boolean; personIds?: string[] };

/**
 * The people of a narrower scope (null: the whole tree). An import's report
 * without its people (a file loaded, spec 091 D1) covers the people the file
 * brought: those that carry its import record (Person.importId); a file with
 * no record (JSON) or whose people are all gone, the whole tree.
 */
export function healthScopePeople(scope: HealthScope, data: Pick<StromData, 'persons'>): ReadonlySet<string> | null {
    if (scope.kind === 'person') return new Set([scope.id]);
    if (scope.kind === 'line') return scope.personIds ? new Set(scope.personIds) : null;
    if (scope.kind !== 'import') return null;
    if (scope.personIds) return new Set(scope.personIds);
    if (!scope.importId) return null;
    const ids = Object.values(data.persons).filter(p => !p.isPlaceholder && p.importId === scope.importId).map(p => p.id as string);
    return ids.length ? new Set(ids) : null;
}

/**
 * The person whose ancestors a scope counts (Ancestor coverage): the person
 * checked, a line's start person (the first of its people); null: the tree's
 * own (the one in focus or the start person).
 */
export function healthScopeRoot(scope: HealthScope, data: Pick<StromData, 'persons'>): string | null {
    const id = scope.kind === 'person' ? scope.id : scope.kind === 'line' ? scope.personIds?.[0] : undefined;
    const p = id ? data.persons[id as keyof StromData['persons']] : undefined;
    return p && !p.isPlaceholder ? p.id : null;
}

/** The built-in checks a report lists (order of the list in ZADANI_DEV 091 §2, without a research). */
export const HEALTH_SOURCES = ['errors', 'evidence', 'structure', 'safety', 'ancestors', 'places', 'houses'] as const;
export type HealthSourceId = typeof HEALTH_SOURCES[number];

/** A built-in check's row: found something (`count`), all right, or not known here. */
export interface HealthSource {
    id: HealthSourceId;
    state: 'ok' | 'found' | 'unknown';
    count?: number;
    /** A second number the row says (people without a source "of all", ancestors "of 2ⁿ"). */
    of?: number;
    /** The ancestors' generation, the days since the last backup. */
    n?: number;
    /** Data safety: ISO time of the last full copy in a file (absent: none on this device). */
    at?: string;
    /** Houses: the leads (houses with history without a location) besides `count` (to check). */
    traces?: number;
}

/** The kinds of a recommended step the app finds itself (N1, data issues, evidence, N3, N7, parts). */
export type HealthStepKind = 'backup' | 'errors' | 'noSource' | 'ancestors' | 'places' | 'parts';

export interface HealthStep {
    kind: HealthStepKind | ResearchStepKind;
    count: number;
    of?: number;
    n?: number;
    /** A research step's subject (a line, a fix) and its action (a research link or a place of the app). */
    subject?: string;
    action?: string;
}

/** The counts of the Data issues section (the findings marked "not an error" left out). */
export interface HealthErrorCounts {
    errors: number;
    warnings: number;
    traces: number;
}

export interface HealthReport {
    id: string;
    /** ISO time of the check. */
    at: string;
    scope: HealthScope;
    /** The AI checks run with it (letters of the catalogue); empty = built-in only. */
    ai: string[];
    persons: number;
    errors: HealthErrorCounts;
    sources: HealthSource[];
    steps: HealthStep[];
    /** The research's rows (feature `health`, V7), when its bridge sent them for this report. */
    research?: { at: string; rows: ResearchHealthRow[] };
    /** The research's report of the AI checks asked with it (`C…`, `POST /health`); its findings stay in the research. */
    aiRun?: string;
}

/** The facts a built-in report is made of, counted by the caller. */
export interface BuiltinFacts {
    persons: number;
    errors: HealthErrorCounts;
    /** People without any source, of `persons`. */
    noSource: number;
    /** Unconnected families (2 or more people each); 1 = all connected. */
    parts: number;
    /**
     * The last full copy in a file (`lastAt`, null: none) and the whole days
     * since it (or since the tree was made); null: not known here (a tree
     * viewed read-only).
     */
    backup: { lastAt: string | null; days: number; unsaved: boolean } | null;
    /** The first generation of the chosen person's ancestors with someone missing (null: no person chosen). */
    ancestors: { n: number; known: number; expected: number } | null;
    /** Places used in the tree without a location. */
    placesUnplaced: number;
    /**
     * The findings of the checks of houses shown (spec 145 T9): numbers overlapping in time, a number without
     * a town (to check), a house with history without a location (a lead). null: a tree without houses (no row).
     */
    houses?: { overlap: number; noTown: number; noLocation: number } | null;
}

/** From this many days without a saved file the report says so (N1, dirigent 28 Nov 2026). */
export const HEALTH_BACKUP_DAYS = 30;
/** From this many people the check's choice warns that an AI check of the whole tree takes long. */
export const HEALTH_BIG_TREE = 2000;
/** Steps shown at once; the rest behind "and n more steps ›". */
export const HEALTH_STEPS_SHOWN = 10;
/** A gap in the ancestors worth a step: up to the great-grandparents. */
const ANCESTOR_STEP_MAX_GEN = 3;

/** The order of K6.10 for the app's own kinds: data safety first, then reliability, then extension. */
const STEP_ORDER: readonly (HealthStepKind | ResearchStepKind)[] = [
    'backup',
    // Blocking (K6.1, K6.2, K6.5 + N4, K6.6).
    'line-stuck', 'sent-old', 'decide', 'queue-empty',
    // Reliability (K6.3, K6.4).
    'errors', 'fix', 'verify-line', 'check', 'noSource',
    // Extension (K6.7, K6.8, N3, N7).
    'edge', 'material', 'ancestors', 'places', 'parts',
];

/** A report id: the time and a short random part (two checks of one second stay apart). */
export function healthReportId(now: Date, rnd: () => number = Math.random): string {
    return `hr-${now.getTime().toString(36)}-${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** The built-in report: its check rows and the steps that follow from them. */
export function buildBuiltinReport(facts: BuiltinFacts, scope: HealthScope, now: Date, id = healthReportId(now),
    research: ResearchHealthBuiltin | null = null): HealthReport {
    const e = facts.errors;
    const sources: HealthSource[] = [
        { id: 'errors', state: e.errors + e.warnings + e.traces > 0 ? 'found' : 'ok', count: e.errors + e.warnings + e.traces },
        { id: 'evidence', state: facts.noSource > 0 ? 'found' : 'ok', count: facts.noSource, of: facts.persons },
        { id: 'structure', state: facts.parts > 1 ? 'found' : 'ok', count: facts.parts },
        facts.backup === null
            ? { id: 'safety', state: 'unknown' }
            : {
                id: 'safety', state: facts.backup.days >= HEALTH_BACKUP_DAYS && facts.backup.unsaved ? 'found' : 'ok',
                n: facts.backup.days, ...(facts.backup.lastAt ? { at: facts.backup.lastAt } : {}),
            },
        facts.ancestors === null
            ? { id: 'ancestors', state: 'unknown' }
            : { id: 'ancestors', state: facts.ancestors.known < facts.ancestors.expected ? 'found' : 'ok',
                count: facts.ancestors.known, of: facts.ancestors.expected, n: facts.ancestors.n },
        { id: 'places', state: facts.placesUnplaced > 0 ? 'found' : 'ok', count: facts.placesUnplaced },
    ];
    if (facts.houses) {
        const check = facts.houses.overlap + facts.houses.noTown;
        sources.push({ id: 'houses', state: check + facts.houses.noLocation > 0 ? 'found' : 'ok', count: check, traces: facts.houses.noLocation });
    }
    const report: HealthReport = {
        id, at: now.toISOString(), scope, ai: [], persons: facts.persons, errors: { ...e }, sources, steps: [],
    };
    if (research) report.research = { at: research.at, rows: researchHealthRows(research) };
    report.steps = healthSteps(report, research?.steps ?? []);
    return report;
}

/** The recommended steps of a report's rows, in the order of K6.10 (all of them; the UI shows the first ten). */
export function healthSteps(report: Pick<HealthReport, 'sources' | 'errors'>, research: readonly ResearchHealthBuiltin['steps'][number][] = []): HealthStep[] {
    const steps: HealthStep[] = research.map(r => ({
        kind: r.kind, count: r.count ?? 1, action: r.action, ...(r.subject ? { subject: r.subject } : {}),
    }));
    for (const src of report.sources) {
        if (src.state !== 'found') continue;
        switch (src.id) {
            case 'safety':
                steps.push({ kind: 'backup', count: 1, n: src.n });
                break;
            case 'errors':
                // The errors are a step; what is only to check or a lead waits in its section.
                if (report.errors.errors > 0) steps.push({ kind: 'errors', count: report.errors.errors });
                break;
            case 'evidence':
                steps.push({ kind: 'noSource', count: src.count ?? 0, of: src.of });
                break;
            case 'ancestors':
                if ((src.n ?? Infinity) <= ANCESTOR_STEP_MAX_GEN) {
                    steps.push({ kind: 'ancestors', count: (src.of ?? 0) - (src.count ?? 0), of: src.of, n: src.n });
                }
                break;
            case 'places':
                steps.push({ kind: 'places', count: src.count ?? 0 });
                break;
            case 'structure':
                steps.push({ kind: 'parts', count: src.count ?? 0 });
                break;
        }
    }
    return steps.sort((a, b) => STEP_ORDER.indexOf(a.kind) - STEP_ORDER.indexOf(b.kind));
}

/** Which summary sentence a report gets. */
export type HealthSummaryKind = 'clean' | 'steps' | 'checkOnly';

export function healthSummary(report: Pick<HealthReport, 'steps' | 'errors'>): { kind: HealthSummaryKind; steps: number } {
    if (report.steps.length > 0) return { kind: 'steps', steps: report.steps.length };
    if (report.errors.warnings + report.errors.traces > 0) return { kind: 'checkOnly', steps: 0 };
    return { kind: 'clean', steps: 0 };
}

/** A step's identity across reports (kind and subject; the count may change). */
const stepKey = (s: HealthStep): string => `${s.kind}|${s.subject ?? ''}`;

/** "Compared with the previous check" (P2): what changed between `before` and `now`. */
export interface HealthComparison {
    errors: number;
    warnings: number;
    traces: number;
    newSteps: HealthStep[];
    goneSteps: HealthStep[];
}

export function sameScope(a: HealthScope, b: HealthScope): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'line' || a.kind === 'person') return a.id === (b as typeof a).id;
    return true;
}

export function compareReports(before: HealthReport, now: HealthReport): HealthComparison {
    const had = new Set(before.steps.map(stepKey));
    const has = new Set(now.steps.map(stepKey));
    return {
        errors: now.errors.errors - before.errors.errors,
        warnings: now.errors.warnings - before.errors.warnings,
        traces: now.errors.traces - before.errors.traces,
        newSteps: now.steps.filter(s => !had.has(stepKey(s))),
        goneSteps: before.steps.filter(s => !has.has(stepKey(s))),
    };
}

/**
 * D3: which sources a narrower scope narrows. The data issues and the
 * evidence follow the line's or the person's people; the structure, the data
 * safety, the places and the houses stay the whole tree's (the row says "whole tree").
 */
export function healthSourcesFor(scope: HealthScope): { id: HealthSourceId; narrows: boolean }[] {
    const narrowing = new Set<HealthSourceId>(['errors', 'evidence', 'ancestors']);
    return HEALTH_SOURCES.map(id => ({ id, narrows: scope.kind !== 'tree' && narrowing.has(id) }));
}

/** The last report and the one before it, kept in the tree's data (D2): anything malformed is dropped. */
export function sanitizeHealthReports(raw: unknown): HealthReport[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    const out: HealthReport[] = [];
    for (const r of raw) {
        if (!r || typeof r !== 'object') continue;
        const x = r as Record<string, unknown>;
        const scope = x.scope as HealthScope | undefined;
        const errors = x.errors as Record<string, unknown> | undefined;
        if (typeof x.id !== 'string' || typeof x.at !== 'string' || !Number.isFinite(Date.parse(x.at))) continue;
        if (!scope || typeof scope !== 'object' || !['tree', 'line', 'person', 'import'].includes(scope.kind)) continue;
        if (!errors || !isCount(errors.errors) || !isCount(errors.warnings) || !isCount(errors.traces)) continue;
        if (!isCount(x.persons) || !Array.isArray(x.sources) || !Array.isArray(x.steps)) continue;
        const sources = (x.sources as HealthSource[]).filter(s => s && (HEALTH_SOURCES as readonly string[]).includes(s.id)
            && ['ok', 'found', 'unknown'].includes(s.state));
        const steps = (x.steps as HealthStep[]).filter(s => s && STEP_ORDER.includes(s.kind) && isCount(s.count)
            && (s.subject === undefined || typeof s.subject === 'string') && (s.action === undefined || typeof s.action === 'string')
            && ((RESEARCH_STEP_KINDS as readonly string[]).includes(s.kind) ? typeof s.action === 'string' : true));
        const rx = x.research as { at?: unknown; rows?: unknown } | undefined;
        const rows = rx && typeof rx.at === 'string' && Array.isArray(rx.rows)
            ? (rx.rows as ResearchHealthRow[]).filter(r => r && (RESEARCH_HEALTH_ROWS as readonly string[]).includes(r.id)
                && (r.state === 'ok' || r.state === 'found') && r.n && typeof r.n === 'object'
                && Object.values(r.n).every(isCount)).map(r => ({ id: r.id, state: r.state, n: { ...r.n }, wholeTree: r.wholeTree === true }))
            : null;
        out.push({
            id: x.id, at: x.at, scope, persons: x.persons,
            ai: Array.isArray(x.ai) ? (x.ai as unknown[]).filter((a): a is string => typeof a === 'string') : [],
            errors: { errors: errors.errors, warnings: errors.warnings, traces: errors.traces }, sources, steps,
            ...(rows ? { research: { at: rx!.at as string, rows } } : {}),
            ...(typeof x.aiRun === 'string' && /^C\d{4,9}$/.test(x.aiRun) ? { aiRun: x.aiRun } : {}),
        });
        if (out.length === 2) break;
    }
    return out.length ? out : undefined;
}

/** The kept list after a new report: it first, then the last one (the previous of the same scope). */
export function keepHealthReports(list: readonly HealthReport[] | undefined, report: HealthReport): HealthReport[] {
    const before = (list ?? []).find(r => r.id !== report.id);
    return before ? [report, before] : [report];
}

/** "21. 11." / "21 Nov" / "21.11." — the year too when it is not this one. */
export function healthDay(iso: string, language: Language, now = new Date()): string {
    const d = new Date(iso);
    const year = d.getFullYear() !== now.getFullYear();
    if (language === 'en') {
        return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(d);
    }
    const dm = language === 'cs' ? `${d.getDate()}. ${d.getMonth() + 1}.` : `${d.getDate()}.${d.getMonth() + 1}.`;
    return year ? `${dm}${language === 'cs' ? ' ' : ''}${d.getFullYear()}` : dm;
}

/** "10:42": the time of a report, 24-hour in every language of the app. */
export function healthTime(iso: string, language: Language): string {
    return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : language, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/**
 * The days of the kept reports as "Older reports ▾" lists them (spec 091 §7):
 * a report made on the same day as another one also says its time, so two
 * checks of one day can be told apart ("28. 11. 10:42", "28. 11. 14:05").
 */
export function healthReportDays(reports: ReadonlyArray<Pick<HealthReport, 'at'>>, language: Language, now = new Date()): string[] {
    const dayKey = (iso: string): string => {
        const d = new Date(iso);
        return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    };
    const perDay = new Map<string, number>();
    for (const r of reports) perDay.set(dayKey(r.at), (perDay.get(dayKey(r.at)) ?? 0) + 1);
    return reports.map(r => {
        const day = healthDay(r.at, language, now);
        return (perDay.get(dayKey(r.at)) ?? 0) > 1 ? `${day} ${healthTime(r.at, language)}` : day;
    });
}
