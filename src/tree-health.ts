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
    /**
     * Spec 184 §3: ISO time the report was opened after its AI run had finished (its findings read; the dot goes,
     * on another device with the same data too).
     */
    readAt?: string;
    /** The last known state of its AI run (`/status.health`, `GET /health/<C…>`): kept so the list, the menu and the keeping know it offline. */
    aiState?: HealthAiState;
    /** Findings of its AI run not decided yet. */
    aiOpen?: number;
    /** Findings of its finished AI run not read yet (0 once the report was opened after the run finished). */
    aiNew?: number;
    /** All findings of its AI run, decided or not (the list's "done · 14 findings, 5 new"). */
    aiFound?: number;
    /** §10: ISO time its built-in checks were recalculated in place (the report's own time `at` stays). */
    rebuiltAt?: string;
    /** §6: the whole tree's steps a person's or a line's report leaves out (only counted). */
    treeSteps?: number;
}

/** The states of a report's AI run the app keeps (the research's `built` is not one: no AI run). */
export const HEALTH_AI_STATES = ['queued', 'running', 'done', 'stopped', 'failed'] as const;
export type HealthAiState = typeof HEALTH_AI_STATES[number];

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
    if (research) report.research = { at: research.at, rows: researchHealthRows(research, scope) };
    setHealthSteps(report, research?.steps ?? []);
    return report;
}

/**
 * Spec 184 §10: a kept report with its built-in checks counted anew from `facts`: its rows, counts and steps
 * (the research's steps it had kept stay); its id, time, scope, AI run and research part stay, `rebuiltAt` says when.
 */
export function rebuildHealthReport(report: HealthReport, facts: BuiltinFacts, now: Date): HealthReport {
    const fresh = buildBuiltinReport(facts, report.scope, now, report.id);
    const research = report.steps.filter(st => (RESEARCH_STEP_KINDS as readonly string[]).includes(st.kind) && typeof st.action === 'string')
        .map(st => ({ kind: st.kind as ResearchStepKind, action: st.action!, count: st.count, ...(st.subject ? { subject: st.subject } : {}) }));
    return setHealthSteps({
        ...report, persons: fresh.persons, errors: fresh.errors, sources: fresh.sources, rebuiltAt: now.toISOString(),
    }, research);
}

/** A report's steps (and the whole tree's steps it only counts, §6) from its rows and the research's steps. */
export function setHealthSteps(report: HealthReport, research: readonly ResearchHealthBuiltin['steps'][number][] = []): HealthReport {
    const { steps, treeSteps } = healthSteps(report, research, report.scope);
    report.steps = steps;
    if (treeSteps > 0) report.treeSteps = treeSteps; else delete report.treeSteps;
    return report;
}

/**
 * Spec 184 §6: whether a step is a person's or a line's own. A person keeps its data issues, its sources, its
 * ancestors, the places of its facts and the research's checks of it; a line its people's issues, sources and
 * ancestors and its own standing, verification and sent questions (another line's are the tree's). The rest
 * (unconnected parts, backups, the empty queue, Strom fixes, decisions, materials, new lines) is the whole tree's.
 * The whole tree and an import keep every step.
 */
export function healthStepOwn(scope: HealthScope, step: Pick<HealthStep, 'kind' | 'action'>): boolean {
    if (scope.kind === 'tree' || scope.kind === 'import') return true;
    if (scope.kind === 'person') return PERSON_STEPS.has(step.kind);
    if (!LINE_STEPS.has(step.kind)) return false;
    // A line's research step names its line (`research=G…`, `verify-line:G…`); one of another line is the tree's.
    const m = step.action ? /(?:research=|verify-line:)(G\d+)/.exec(step.action) : null;
    return !m || m[1] === scope.id;
}

const PERSON_STEPS: ReadonlySet<string> = new Set<HealthStep['kind']>(['errors', 'noSource', 'ancestors', 'places', 'check']);
const LINE_STEPS: ReadonlySet<string> = new Set<HealthStep['kind']>(['errors', 'noSource', 'ancestors', 'line-stuck', 'verify-line', 'sent-old', 'check']);

/**
 * The recommended steps of a report's rows, in the order of K6.10 (all of them; the UI shows the first ten).
 * A person's or a line's report keeps only its own steps (§6); `treeSteps` counts the whole tree's it left out.
 */
export function healthSteps(report: Pick<HealthReport, 'sources' | 'errors'>, research: readonly ResearchHealthBuiltin['steps'][number][] = [],
    scope: HealthScope = { kind: 'tree' }): { steps: HealthStep[]; treeSteps: number } {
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
    steps.sort((a, b) => STEP_ORDER.indexOf(a.kind) - STEP_ORDER.indexOf(b.kind));
    const own = steps.filter(st => healthStepOwn(scope, st));
    return { steps: own, treeSteps: steps.length - own.length };
}

/** Which summary sentence a report gets. */
export type HealthSummaryKind = 'clean' | 'steps' | 'checkOnly';

export function healthSummary(report: Pick<HealthReport, 'steps' | 'errors'>): { kind: HealthSummaryKind; steps: number } {
    if (report.steps.length > 0) return { kind: 'steps', steps: report.steps.length };
    // Leads alone are no "items to review" (spec 184 K0.2): only warnings make the check-only sentence.
    if (report.errors.warnings > 0) return { kind: 'checkOnly', steps: 0 };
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
 * evidence follow the line's or the person's people (a person's places too, spec 184 §6);
 * the structure, the data safety, a line's places and the houses stay the whole tree's (the row says "whole tree").
 */
export function healthSourcesFor(scope: HealthScope): { id: HealthSourceId; narrows: boolean }[] {
    const narrowing = new Set<HealthSourceId>(['errors', 'evidence', 'ancestors']);
    // A person's report counts the places of its own facts (spec 184 §6).
    if (scope.kind === 'person') narrowing.add('places');
    return HEALTH_SOURCES.map(id => ({ id, narrows: scope.kind !== 'tree' && narrowing.has(id) }));
}

/** Spec 184 §3 (D1): the most reports a tree keeps, and of one scope (the current one and the one before it). */
export const HEALTH_REPORTS_MAX = 20;
export const HEALTH_REPORTS_PER_SCOPE = 2;

/** The kept reports of a tree (spec 091 D2, spec 184 §3): anything malformed is dropped, the keeping rules applied. */
export function sanitizeHealthReports(raw: unknown): HealthReport[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
    const out: HealthReport[] = [];
    for (const r of raw) {
        if (!r || typeof r !== 'object') continue;
        const x = r as Record<string, unknown>;
        const scope = x.scope as HealthScope | undefined;
        const errors = x.errors as Record<string, unknown> | undefined;
        if (typeof x.id !== 'string' || !isTime(x.at)) continue;
        if (out.some(o => o.id === x.id)) continue;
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
        // The fields of spec 184 (all optional): kept only with the right type, so an older app's data stays as it was.
        const aiState = (HEALTH_AI_STATES as readonly unknown[]).includes(x.aiState) ? x.aiState as HealthAiState : undefined;
        out.push({
            id: x.id, at: x.at, scope, persons: x.persons,
            ai: Array.isArray(x.ai) ? (x.ai as unknown[]).filter((a): a is string => typeof a === 'string') : [],
            errors: { errors: errors.errors, warnings: errors.warnings, traces: errors.traces }, sources, steps,
            ...(rows ? { research: { at: rx!.at as string, rows } } : {}),
            ...(typeof x.aiRun === 'string' && /^C\d{4,9}$/.test(x.aiRun) ? { aiRun: x.aiRun } : {}),
            ...(isTime(x.readAt) ? { readAt: x.readAt } : {}),
            ...(aiState ? { aiState } : {}),
            ...(isCount(x.aiOpen) ? { aiOpen: Math.floor(x.aiOpen) } : {}),
            ...(isCount(x.aiNew) ? { aiNew: Math.floor(x.aiNew) } : {}),
            ...(isCount(x.aiFound) ? { aiFound: Math.floor(x.aiFound) } : {}),
            ...(isTime(x.rebuiltAt) ? { rebuiltAt: x.rebuiltAt } : {}),
            ...(isCount(x.treeSteps) ? { treeSteps: Math.floor(x.treeSteps) } : {}),
        });
    }
    const kept = trimHealthReports(out);
    return kept.length ? kept : undefined;
}

/** An AI run of the report waits or runs (spec 184 D2). */
export function activeAi(report: Pick<HealthReport, 'aiState'>): boolean {
    return report.aiState === 'queued' || report.aiState === 'running';
}

/** A finished AI run of the report has findings not read yet (opened before it finished, or not at all). */
export function hasUnreadAi(report: Pick<HealthReport, 'aiState' | 'aiNew'>): boolean {
    return report.aiState === 'done' && (report.aiNew ?? 0) > 0;
}

/** A report whose AI run is not to be dropped by the keeping: waiting, running, findings unread or not decided. */
export function protectedHealthReport(report: Pick<HealthReport, 'aiState' | 'aiNew' | 'aiOpen'>): boolean {
    return activeAi(report) || hasUnreadAi(report) || (report.aiState !== undefined && (report.aiOpen ?? 0) > 0);
}

/**
 * The keeping (spec 184 §3, D1), the list newest first: of each scope at most two (the current one and the
 * one before it, for "Compared with the previous check"), at most twenty in all. What does not fit goes from
 * the oldest, a report with a protected AI run never: with nothing else to drop the list grows over twenty
 * only by those.
 */
export function trimHealthReports(list: readonly HealthReport[]): HealthReport[] {
    const out: HealthReport[] = [];
    const perScope = new Map<number, number>();
    const scopes: HealthScope[] = [];
    const scopeOf = (r: HealthReport): number => {
        let i = scopes.findIndex(s => sameScope(s, r.scope));
        if (i < 0) { i = scopes.length; scopes.push(r.scope); }
        return i;
    };
    for (const r of list) {
        const k = scopeOf(r);
        const n = perScope.get(k) ?? 0;
        if (n >= HEALTH_REPORTS_PER_SCOPE && !protectedHealthReport(r)) continue;
        perScope.set(k, n + 1);
        out.push(r);
    }
    for (let i = out.length - 1; out.length > HEALTH_REPORTS_MAX && i >= 0; i--) {
        if (!protectedHealthReport(out[i])) out.splice(i, 1);
    }
    return out;
}

/** The kept list after a report was stored: a new one first, one already kept (the same id) in its place. */
export function keepHealthReports(list: readonly HealthReport[] | undefined, report: HealthReport): HealthReport[] {
    const before = list ?? [];
    const at = before.findIndex(r => r.id === report.id);
    const next = at >= 0
        ? before.map((r, i) => (i === at ? report : r))
        : [report, ...before];
    return trimHealthReports(next);
}

/**
 * Spec 184 D2: the report the menu "Tree check" (and the Tree overview) opens: the newest one whose finished AI
 * run has unread findings, else the newest of the whole tree, else the newest of any scope. Null: none kept.
 */
export function pickMenuReport(list: readonly HealthReport[] | undefined): HealthReport | null {
    const sorted = [...(list ?? [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return sorted.find(hasUnreadAi) ?? sorted.find(r => r.scope.kind === 'tree') ?? sorted[0] ?? null;
}

/** The newest kept report of a scope (a person's, a line's: spec 184 §4, §5), or null. */
export function newestScopeReport(list: readonly HealthReport[] | undefined, scope: HealthScope): HealthReport | null {
    let best: HealthReport | null = null;
    for (const r of list ?? []) {
        if (sameScope(r.scope, scope) && (!best || Date.parse(r.at) > Date.parse(best.at))) best = r;
    }
    return best;
}

/**
 * What the entries into the check say (spec 184 §2): how many reports have a finished AI run with unread
 * findings (the dot and the count), and whether an AI run of one waits or runs ("running", no dot).
 */
export function healthMenuSignal(list: readonly HealthReport[] | undefined): { unread: number; running: boolean } {
    const all = list ?? [];
    return { unread: all.filter(hasUnreadAi).length, running: all.some(activeAi) };
}

/** A kept report older than the newest one of the same scope (spec 184 §3): a person's report does not age by a check of the tree. */
export function olderHealthReport(list: readonly HealthReport[], report: HealthReport): boolean {
    const t = Date.parse(report.at);
    return list.some(r => r.id !== report.id && sameScope(r.scope, report.scope) && Date.parse(r.at) > t);
}

/**
 * What an AI run's state changes in its report (spec 184 §3): its state, the open findings and, once it
 * finished, the findings not read yet. A run that finishes makes its findings unread (the report's `readAt`
 * from before goes); later moves of the same finished run keep what was read. Null: nothing changes (the
 * caller then stores nothing).
 */
export function healthAiPatch(report: HealthReport, run: { state: string; counts: { new: number }; findings?: number }): Partial<HealthReport> | null {
    if (!(HEALTH_AI_STATES as readonly string[]).includes(run.state)) return null;
    const state = run.state as HealthAiState;
    const open = Math.max(0, Math.floor(run.counts.new));
    const finishing = state === 'done' && report.aiState !== 'done';
    const unread = state !== 'done' ? 0 : finishing ? open : Math.min(report.aiNew ?? 0, open);
    const patch: Partial<HealthReport> = {};
    if (report.aiState !== state) patch.aiState = state;
    if (report.aiOpen !== open) patch.aiOpen = open;
    if ((report.aiNew ?? 0) !== unread) patch.aiNew = unread;
    const found = typeof run.findings === 'number' && run.findings >= 0 ? Math.floor(run.findings) : undefined;
    if (found !== undefined && report.aiFound !== found) patch.aiFound = found;
    if (finishing && report.readAt) patch.readAt = undefined;
    return Object.keys(patch).length ? patch : null;
}

/** A patch applied to a report: `undefined` values remove their field. */
export function patchHealthReport(report: HealthReport, patch: Partial<HealthReport>): HealthReport {
    const next: HealthReport = { ...report, ...patch, id: report.id };
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete (next as unknown as Record<string, unknown>)[k];
    return next;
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

/** "18. 12. 22:37" / "18 Dec 22:37": a report's day and time, the same in its header and in the list of reports. */
export function healthWhen(iso: string, language: Language, now = new Date()): string {
    return `${healthDay(iso, language, now)} ${healthTime(iso, language)}`;
}

/** "10:42": the time of a report, 24-hour in every language of the app. */
export function healthTime(iso: string, language: Language): string {
    return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : language, { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** When a report's built-in checks were recalculated (§10): the time, with the day when it is not the report's own. */
export function healthRebuiltWhen(report: Pick<HealthReport, 'at' | 'rebuiltAt'>, language: Language, now = new Date()): string {
    if (!report.rebuiltAt) return '';
    const sameDay = new Date(report.at).toDateString() === new Date(report.rebuiltAt).toDateString();
    const time = healthTime(report.rebuiltAt, language);
    return sameDay ? time : `${healthDay(report.rebuiltAt, language, now)} ${time}`;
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
