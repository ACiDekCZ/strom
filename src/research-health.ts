/**
 * The research's part of the tree check (spec 091, ZADANI_VYZKUM 091 V7):
 * `GET <bridge>/health/builtin[?scope=…]` under the `health` feature of
 * `/status.features`. The research's built-in rows (sources to confirm,
 * waiting items, lines and the queue, fixes, originals, decisions, branch
 * ends, material, consistency, growth) and its suggested steps; nothing of
 * it is drawn while the bridge does not send the feature. The AI checks
 * (`health.ai`) are a later part (U4).
 */

import type { HealthScope } from './tree-health.js';
import { withAppVersion } from './research-link.js';

/** `/status.features`: `GET /health`, `/health/builtin`, `/status.health`. */
export const HEALTH_FEATURE = 'health';
/** `/status.features`: `POST /health` (the AI checks, U4). */
export const HEALTH_AI_FEATURE = 'health.ai';

export function researchSendsHealth(features: readonly string[] | null | undefined): boolean {
    return !!features?.includes(HEALTH_FEATURE);
}

export function researchRunsHealthAi(features: readonly string[] | null | undefined): boolean {
    return researchSendsHealth(features) && !!features?.includes(HEALTH_AI_FEATURE);
}

/** The research's step kinds (V7 `steps[].kind`). */
export const RESEARCH_STEP_KINDS = ['line-stuck', 'sent-old', 'decide', 'queue-empty', 'fix', 'verify-line', 'edge', 'material', 'check'] as const;
export type ResearchStepKind = typeof RESEARCH_STEP_KINDS[number];

export interface ResearchHealthStep {
    kind: ResearchStepKind;
    subject?: string;
    count?: number;
    /** A research link (`waiting?research=G…`, `fixes?id=…`, `work?research=G…`, `open`) or a place of the app (`verify-line:G…`, `materials`). */
    action: string;
}

export interface ResearchHealthLine {
    id: string;
    name: string;
    state: string;
    tasks: number;
    waiting: number;
    stuck: boolean;
}

/** V7 `HealthBuiltin`, as the app reads it (anything else dropped). */
export interface ResearchHealthBuiltin {
    at: string;
    head: string;
    check: { ok: boolean; errors: number; warnings: number; unproven: number } | null;
    growth: { persons: number; facts: number; sources: number; agentLast?: string } | null;
    lines: ResearchHealthLine[];
    queue: { open: number; parked: number; empty: boolean } | null;
    sentOld: number;
    decide: number;
    fixes: number;
    fixesPaid: boolean;
    verify: { waiting: number } | null;
    edges: { unsearched: number; people: string[] } | null;
    batches: { open: number; unsorted: number } | null;
    material: { unlinked: number } | null;
    tasksAudit: number;
    citations: { noPage: number; noImage: number } | null;
    steps: ResearchHealthStep[];
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const count = (v: unknown): number => (isCount(v) ? Math.floor(v) : 0);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const shortText = (v: unknown, max = 200): string | undefined => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined);

/** A research's reply to `GET /health/builtin` (`{builtin}` or the object itself), or null when it is not one. */
export function parseResearchHealthBuiltin(raw: unknown): ResearchHealthBuiltin | null {
    const top = obj(raw);
    const b = obj(top?.builtin) ?? top;
    if (!b || typeof b.at !== 'string' || !Number.isFinite(Date.parse(b.at))) return null;
    const check = obj(b.check);
    const growth = obj(b.growth);
    const queue = obj(b.queue);
    const verify = obj(b.verify);
    const edges = obj(b.edges);
    const batches = obj(b.batches);
    const material = obj(b.material);
    const citations = obj(b.citations);
    const decide = obj(b.decide);
    const lines: ResearchHealthLine[] = Array.isArray(b.lines) ? (b.lines as unknown[]).flatMap(l => {
        const x = obj(l);
        const id = shortText(x?.id, 40);
        if (!x || !id) return [];
        return [{ id, name: shortText(x.name) ?? id, state: shortText(x.state, 40) ?? '', tasks: count(x.tasks), waiting: count(x.waiting), stuck: x.stuck === true }];
    }).slice(0, 200) : [];
    const fixes = Array.isArray(b.fixes) ? (b.fixes as unknown[]).map(obj).filter((f): f is Record<string, unknown> => !!f && count(f.count) > 0) : [];
    const steps: ResearchHealthStep[] = Array.isArray(b.steps) ? (b.steps as unknown[]).flatMap(s => {
        const x = obj(s);
        const kind = x?.kind as ResearchStepKind;
        const action = shortText(x?.action, 300);
        if (!x || !(RESEARCH_STEP_KINDS as readonly string[]).includes(kind) || !action) return [];
        const subject = shortText(x.subject, 120);
        return [{ kind, action, ...(subject ? { subject } : {}), ...(isCount(x.count) ? { count: Math.floor(x.count) } : {}) }];
    }).slice(0, 10) : [];
    return {
        at: b.at,
        head: shortText(b.head, 80) ?? '',
        check: check ? { ok: check.ok === true, errors: count(check.errors), warnings: count(check.warnings), unproven: count(check.unproven) } : null,
        growth: growth ? {
            persons: count(growth.persons), facts: count(growth.facts), sources: count(growth.sources),
            ...(typeof growth.agentLast === 'string' && Number.isFinite(Date.parse(growth.agentLast)) ? { agentLast: growth.agentLast } : {}),
        } : null,
        lines,
        queue: queue ? { open: count(queue.open), parked: count(queue.parked), empty: queue.empty === true } : null,
        sentOld: Array.isArray(b.sentOld) ? b.sentOld.length : 0,
        decide: decide ? Object.values(decide).reduce<number>((n, v) => n + count(v), 0) : 0,
        fixes: fixes.reduce((n, f) => n + count(f.count), 0),
        fixesPaid: fixes.some(f => f.paid === true),
        verify: verify ? { waiting: count(verify.waiting) } : null,
        edges: edges ? { unsearched: count(edges.unsearched), people: Array.isArray(edges.people) ? (edges.people as unknown[]).filter((p): p is string => typeof p === 'string').slice(0, 50) : [] } : null,
        batches: batches ? { open: count(batches.open), unsorted: count(batches.unsorted) } : null,
        material: material ? { unlinked: count(material.unlinked) } : null,
        tasksAudit: count(b.tasksAudit),
        citations: citations ? { noPage: count(citations.noPage), noImage: count(citations.noImage) } : null,
        steps,
    };
}

/** The research's rows of the built-in checks (order of ZADANI_DEV 091 §2); a row the research does not send is left out. */
export const RESEARCH_HEALTH_ROWS = ['confirm', 'waiting', 'lines', 'fixes', 'originals', 'decide', 'edges', 'material', 'consistency', 'growth'] as const;
export type ResearchHealthRowId = typeof RESEARCH_HEALTH_ROWS[number];

export interface ResearchHealthRow {
    id: ResearchHealthRowId;
    state: 'ok' | 'found';
    /** The numbers the row says, by name (the UI words them). */
    n: Record<string, number>;
    /** D3: a row that stays the whole tree's in a narrower report. */
    wholeTree: boolean;
}

/**
 * The rows a narrower report shows as the whole tree's besides those that always are (spec 184 §6): a person's
 * report the lines and the queue, the decisions and the line ends; a line's the decisions and the line ends
 * (other lines).
 */
const WHOLE_TREE_ROWS: Partial<Record<HealthScope['kind'], ReadonlySet<ResearchHealthRowId>>> = {
    person: new Set<ResearchHealthRowId>(['lines', 'decide', 'edges']),
    line: new Set<ResearchHealthRowId>(['decide', 'edges']),
};

export function researchHealthRows(b: ResearchHealthBuiltin, scope: HealthScope = { kind: 'tree' }): ResearchHealthRow[] {
    const rows: ResearchHealthRow[] = [];
    const whole = WHOLE_TREE_ROWS[scope.kind];
    const row = (id: ResearchHealthRowId, found: boolean, n: Record<string, number>, wholeTree = false): void => {
        rows.push({ id, state: found ? 'found' : 'ok', n, wholeTree: wholeTree || !!whole?.has(id) });
    };
    if (b.verify) row('confirm', b.verify.waiting > 0, { waiting: b.verify.waiting });
    row('waiting', b.sentOld + b.tasksAudit > 0, { sentOld: b.sentOld, tasksAudit: b.tasksAudit });
    if (b.queue) {
        const stuck = b.lines.filter(l => l.stuck).length;
        row('lines', stuck > 0 || b.queue.empty, { lines: b.lines.length, stuck, open: b.queue.open, parked: b.queue.parked });
    }
    row('fixes', b.fixes > 0, { fixes: b.fixes }, true);
    if (b.citations) row('originals', b.citations.noPage + b.citations.noImage > 0, { noPage: b.citations.noPage, noImage: b.citations.noImage });
    row('decide', b.decide > 0, { decide: b.decide });
    if (b.edges) row('edges', b.edges.unsearched > 0, { unsearched: b.edges.unsearched });
    if (b.batches || b.material) {
        const unsorted = b.batches?.unsorted ?? 0;
        const unlinked = b.material?.unlinked ?? 0;
        row('material', unsorted + unlinked > 0, { unsorted, unlinked, open: b.batches?.open ?? 0 }, true);
    }
    if (b.check) row('consistency', !b.check.ok || b.check.errors > 0, { errors: b.check.errors, warnings: b.check.warnings }, true);
    if (b.growth) row('growth', false, { persons: b.growth.persons, facts: b.growth.facts, sources: b.growth.sources }, true);
    return rows;
}

/** `?scope=` of `GET /health/builtin` (V7: `tree`, `line:G…`, `person:P…`); null: a scope the research does not narrow (an import). */
export function healthBuiltinScopeParam(scope: HealthScope, personRef?: string | null): string | null {
    if (scope.kind === 'tree') return 'tree';
    if (scope.kind === 'line') return /^G\d+$/.test(scope.id) ? `line:${scope.id}` : null;
    if (scope.kind === 'person') return personRef && /^P\d+$/.test(personRef) ? `person:${personRef}` : null;
    return null;
}

/** How long the report waits for the research's part before it opens without it. */
export const HEALTH_BUILTIN_TIMEOUT_MS = 4000;
/** The research's part read again beside an AI check asked (a research at work can take longer to count it). */
export const HEALTH_BUILTIN_LATE_MS = 30000;

/** `GET <base>/health/builtin`: the research's part, or null (not reached, refused, not one). */
export async function fetchResearchHealthBuiltin(base: string, scope: string, timeoutMs = HEALTH_BUILTIN_TIMEOUT_MS): Promise<ResearchHealthBuiltin | null> {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(`${base}/health/builtin?scope=${encodeURIComponent(scope)}`), {
            method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl?.signal,
        });
        if (!res.ok) return null;
        return parseResearchHealthBuiltin(JSON.parse(await res.text()));
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}
