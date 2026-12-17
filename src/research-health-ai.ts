/**
 * The AI part of the tree check (spec 091 §2–§7, ZADANI_VYZKUM 091, research 1.38.0):
 * the checks A–L asked through the bridge (`POST /health`, feature `health.ai`),
 * their progress (`/status.health`, `GET /health`, `GET /health/<C…>`), the
 * findings the agent reported and the person's decision on them (`POST /audit`,
 * feature `audit.decide`). Nothing is written to the tree without a decision
 * (K2.3): an accepted finding is a task in the research's queue.
 */

import {
    WORK_TASKS_FEATURE, researchBridgeMark, researchLinkMark, withAppVersion, type LiveRunLimits, type LiveWork, type LiveWorker, type ResearchActionMark, type ResearchBridgeMark,
} from './research-link.js';
import { strings } from './strings.js';
import { researchRunsHealthAi } from './research-health.js';
import type { HealthScope } from './tree-health.js';

/** `/status.features`: `POST /audit` and `/audit/<id>` (accept, dismiss, undo). */
export const AUDIT_DECIDE_FEATURE = 'audit.decide';

export function researchDecidesAudit(features: readonly string[] | null | undefined): boolean {
    return researchRunsHealthAi(features) && !!features?.includes(AUDIT_DECIDE_FEATURE);
}

/** `/status.features`: an accept may ask its tasks next in the queue (`queue: "next"`); an older research refuses the key. */
export const AUDIT_ACCEPT_NEXT_FEATURE = 'audit.acceptNext';

export function researchAcceptsNext(features: readonly string[] | null | undefined): boolean {
    return researchDecidesAudit(features) && !!features?.includes(AUDIT_ACCEPT_NEXT_FEATURE);
}

/** Where an accepted finding's task goes: next in the research's queue, or in the queue as any other task. */
export type AuditAcceptQueue = 'next' | 'queue';

const ACCEPT_QUEUE_KEY = 'strom.health.acceptQueue';

/** The last choice (this browser, not the tree's data); "next" when none was made. */
export function readAcceptQueue(): AuditAcceptQueue {
    let raw: string | null = null;
    try { raw = localStorage.getItem(ACCEPT_QUEUE_KEY); } catch { raw = null; }
    return raw === 'queue' ? 'queue' : 'next';
}

export function writeAcceptQueue(q: AuditAcceptQueue): void {
    try { localStorage.setItem(ACCEPT_QUEUE_KEY, q); } catch { /* not kept */ }
}

/** The AI checks in the order of the choice (§2): the recommended ones first, the heavy ones last. */
export const AUDIT_TYPES = ['G', 'A', 'B', 'C', 'D', 'H', 'I', 'L', 'E', 'F', 'J', 'K'] as const;
export type AuditType = typeof AUDIT_TYPES[number];

export interface AuditCatalogEntry {
    code: AuditType;
    /** Checked when nothing was remembered. */
    recommended: boolean;
    /** Long and costly (the chip "heavy"); never checked by itself. */
    heavy: boolean;
    /** Only offered where the tree has numbered houses. */
    housesOnly?: boolean;
}

export const HEALTH_AI_CATALOG: readonly AuditCatalogEntry[] = AUDIT_TYPES.map(code => ({
    code,
    recommended: !['E', 'F', 'J', 'K'].includes(code),
    heavy: ['E', 'F', 'J', 'K'].includes(code),
    ...(code === 'L' ? { housesOnly: true } : {}),
}));

export const isAuditType = (t: unknown): t is AuditType => typeof t === 'string' && (AUDIT_TYPES as readonly string[]).includes(t);

/** The checks offered for a tree (L only with houses). */
export function healthAiOffered(hasHouses: boolean): AuditCatalogEntry[] {
    return HEALTH_AI_CATALOG.filter(e => !e.housesOnly || hasHouses);
}

/** The recommended checks of a tree (§2 "Recommended"). */
export function healthAiRecommended(hasHouses: boolean): AuditType[] {
    return healthAiOffered(hasHouses).filter(e => e.recommended).map(e => e.code);
}

/**
 * The pick remembered for a tree (its last check with AI), kept to the checks offered; absent or unreadable:
 * none. Only "As last time ({n})" ticks it (spec 184 K0.7): the choice opens with no AI check ticked.
 */
export function healthAiPickOf(raw: string | null, hasHouses: boolean): AuditType[] {
    const offered = healthAiOffered(hasHouses).map(e => e.code);
    try {
        const v = raw ? JSON.parse(raw) as unknown : null;
        if (Array.isArray(v)) return offered.filter(c => v.includes(c));
    } catch { /* none */ }
    return [];
}

/** One text the research said, in its own language (`{lang: text}`, one key as a rule). */
export type Said = Record<string, string>;

/** The text in the app's language when the research gave it, else the research's only one (Q8: never translated). */
export function saidText(said: Said | undefined, lang: string): string {
    if (!said) return '';
    if (typeof said[lang] === 'string') return said[lang];
    const first = Object.values(said).find(v => typeof v === 'string');
    return first ?? '';
}

export type HealthRunState = 'built' | 'queued' | 'running' | 'done' | 'stopped' | 'failed';
const RUN_STATES: readonly HealthRunState[] = ['built', 'queued', 'running', 'done', 'stopped', 'failed'];

export type HealthRunScope = { kind: 'tree' } | { kind: 'line'; id: string } | { kind: 'person'; id: string };

export interface HealthOrderStep {
    kind: string;
    subject?: string;
    why: Said;
}

/** A report of the research (`GET /health`'s rows, `/status.health.last`). */
export interface HealthRunInfo {
    id: string;
    at: string;
    scope: HealthRunScope;
    ai: AuditType[];
    changed?: boolean;
    task?: string;
    state: HealthRunState;
    done?: number;
    total?: number;
    findings?: number;
    counts: { new: number; accepted: number; dismissed: number };
    reason?: string;
    order?: HealthOrderStep[];
    summary?: Said;
    lang: string;
}

export type FindingSeverity = 'error' | 'warning' | 'info';
export type FindingState = 'new' | 'accepted' | 'dismissed';

export interface HealthFinding {
    id: string;
    type: AuditType;
    code: string;
    severity: FindingSeverity;
    /** The research's records it is about (P…, F…, S…, E…). */
    records: string[];
    what: Said;
    fix: Said;
    proof: { id: string; quote?: string }[];
    suggestOnly?: boolean;
    estimate?: { minutes: [number, number] };
    lang: string;
    state: FindingState;
    task?: string;
    /** Its task has started: no undo from the app. */
    taskStarted?: boolean;
    run: string;
}

/** `/status.features` (research 1.44.0, spec 184 K3a): the check can start now beside the research at work (`now`, `working`). */
export const HEALTH_NOW_FEATURE = 'health.now';

/** May a run take a check up now (`now` of `POST /health` and `/status.health`, `health.now`): why not, when not. */
export interface HealthNow {
    can: boolean;
    why?: string;
}

/** `/status.health` (feature `health`). */
export interface HealthStatus {
    rev: string;
    last?: HealthRunInfo;
    /** Queued: tasks before its own. */
    before?: number;
    /** Queued or running: about how many minutes are left. */
    left?: number;
    /** `health.now`: may a run take a check up now. */
    now?: HealthNow;
    /** `health.now`: how many runs work now (0: the research is idle). */
    working?: number;
}

export interface HealthEstimate {
    minutes: [number, number];
    sessions: number;
    usd?: number;
    people: number;
    large: boolean;
    /** Minutes by type, when the research sends them. */
    byType: Partial<Record<AuditType, [number, number]>>;
}

/** The most findings an agent reports in one check (the research's AUDIT_MAX). */
export const AUDIT_MAX = 30;

const REPORT_ID = /^C\d{4,9}$/;
const FINDING_ID = /^[A-L]-[0-9a-f]{8}$/;
const RECORD = /^[A-Z]\d{1,9}$/;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined);

export const isHealthRunId = (id: unknown): id is string => typeof id === 'string' && REPORT_ID.test(id);
export const isFindingId = (id: unknown): id is string => typeof id === 'string' && FINDING_ID.test(id);

function parseSaid(v: unknown, max = 2000): Said | undefined {
    const o = obj(v);
    if (!o) return undefined;
    const out: Said = {};
    for (const [k, t] of Object.entries(o).slice(0, 4)) {
        if (/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(k) && typeof t === 'string' && t.trim()) out[k] = t.slice(0, max);
    }
    return Object.keys(out).length ? out : undefined;
}

function parseMinutes(v: unknown): [number, number] | undefined {
    if (!Array.isArray(v) || v.length !== 2 || !isCount(v[0]) || !isCount(v[1])) return undefined;
    const a = Math.round(v[0]);
    const b = Math.round(v[1]);
    return [Math.min(a, b), Math.max(a, b)];
}

function parseScope(v: unknown): HealthRunScope | null {
    const o = obj(v);
    if (!o) return null;
    if (o.kind === 'tree') return { kind: 'tree' };
    if ((o.kind === 'line' || o.kind === 'person') && typeof o.id === 'string' && RECORD.test(o.id)) return { kind: o.kind, id: o.id };
    return null;
}

export function parseHealthRunInfo(raw: unknown): HealthRunInfo | null {
    const r = obj(raw);
    if (!r || !isHealthRunId(r.id) || typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return null;
    const scope = parseScope(r.scope);
    const state = r.state as HealthRunState;
    if (!scope || !RUN_STATES.includes(state)) return null;
    const ai = Array.isArray(r.ai) ? AUDIT_TYPES.filter(t => (r.ai as unknown[]).includes(t)) : [];
    const c = obj(r.counts);
    const order = Array.isArray(r.order) ? (r.order as unknown[]).flatMap(s => {
        const x = obj(s);
        const kind = text(x?.kind, 40);
        const why = parseSaid(x?.why, 400);
        if (!x || !kind || !why) return [];
        const subject = text(x.subject, 120);
        return [{ kind, why, ...(subject ? { subject } : {}) }];
    }).slice(0, 20) : undefined;
    const summary = parseSaid(r.summary, 1200);
    const task = typeof r.task === 'string' && /^T\d{1,9}$/.test(r.task) ? r.task : undefined;
    const reason = text(r.reason, 300);
    return {
        id: r.id,
        at: r.at,
        scope,
        ai,
        ...(r.changed === true ? { changed: true } : {}),
        ...(task ? { task } : {}),
        state,
        ...(isCount(r.done) ? { done: Math.floor(r.done) } : {}),
        ...(isCount(r.total) ? { total: Math.floor(r.total) } : {}),
        ...(isCount(r.findings) ? { findings: Math.floor(r.findings) } : {}),
        counts: { new: isCount(c?.new) ? Math.floor(c.new) : 0, accepted: isCount(c?.accepted) ? Math.floor(c.accepted) : 0, dismissed: isCount(c?.dismissed) ? Math.floor(c.dismissed) : 0 },
        ...(reason ? { reason } : {}),
        ...(order?.length ? { order } : {}),
        ...(summary ? { summary } : {}),
        lang: text(r.lang, 12) ?? '',
    };
}

export function parseHealthFinding(raw: unknown): HealthFinding | null {
    const f = obj(raw);
    if (!f || !isFindingId(f.id) || !isAuditType(f.type) || f.id[0] !== f.type) return null;
    const what = parseSaid(f.what);
    if (!what) return null;
    const severity: FindingSeverity = f.severity === 'error' || f.severity === 'warning' ? f.severity : 'info';
    const state: FindingState = f.state === 'accepted' || f.state === 'dismissed' ? f.state : 'new';
    const records = Array.isArray(f.records) ? (f.records as unknown[]).filter((x): x is string => typeof x === 'string' && RECORD.test(x)).slice(0, 20) : [];
    const proof = Array.isArray(f.proof) ? (f.proof as unknown[]).flatMap(p => {
        const x = obj(p);
        const id = text(x?.id, 40);
        if (!x || !id) return [];
        const quote = text(x.quote, 600);
        return [{ id, ...(quote ? { quote } : {}) }];
    }).slice(0, 10) : [];
    const minutes = parseMinutes(obj(f.estimate)?.minutes);
    const task = typeof f.task === 'string' && /^T\d{1,9}$/.test(f.task) ? f.task : undefined;
    return {
        id: f.id,
        type: f.type,
        code: text(f.code, 40) ?? '',
        severity,
        records,
        what,
        fix: parseSaid(f.fix) ?? {},
        proof,
        ...(f.suggestOnly === true ? { suggestOnly: true } : {}),
        ...(minutes ? { estimate: { minutes } } : {}),
        lang: text(f.lang, 12) ?? '',
        state,
        ...(task ? { task } : {}),
        ...(task && f.taskStarted === true ? { taskStarted: true } : {}),
        run: isHealthRunId(f.run) ? f.run : '',
    };
}

/** `/status.health` (null: not sent or not one). */
export function parseHealthStatus(raw: unknown): HealthStatus | null {
    const h = obj(raw);
    const rev = text(h?.rev, 40);
    if (!h || !rev) return null;
    const last = parseHealthRunInfo(h.last);
    return {
        rev,
        ...(last ? { last } : {}),
        ...(isCount(h.before) ? { before: Math.floor(h.before) } : {}),
        ...(isCount(h.left) ? { left: Math.round(h.left) } : {}),
        ...(parseHealthNow(h.now) ? { now: parseHealthNow(h.now)! } : {}),
        ...(isCount(h.working) ? { working: Math.floor(h.working) } : {}),
    };
}

/** `now {can, why?}` (null: not one). */
export function parseHealthNow(raw: unknown): HealthNow | null {
    const o = obj(raw);
    if (!o || typeof o.can !== 'boolean') return null;
    const why = text(o.why, 40);
    return { can: o.can, ...(why ? { why } : {}) };
}

export function parseHealthEstimate(raw: unknown): HealthEstimate | null {
    const e = obj(raw);
    const total = obj(e?.total);
    const minutes = parseMinutes(total?.minutes);
    if (!e || !total || !minutes) return null;
    return {
        minutes,
        sessions: isCount(total.sessions) ? Math.floor(total.sessions) : 0,
        ...(isCount(total.usd) ? { usd: total.usd } : {}),
        people: isCount(e.people) ? Math.floor(e.people) : 0,
        large: e.large === true,
        byType: Object.fromEntries(Object.entries(obj(e.byType) ?? {})
            .map(([k, v]) => [k, parseMinutes(obj(v)?.minutes)] as const)
            .filter((x): x is readonly [AuditType, [number, number]] => isAuditType(x[0]) && !!x[1])),
    };
}

/** The research's scope of an app's scope (`POST /health`'s `scope`); null: one it does not check (an import). */
export function healthRunScopeOf(scope: HealthScope, personRef?: string | null): HealthRunScope | null {
    if (scope.kind === 'tree') return { kind: 'tree' };
    if (scope.kind === 'line') return /^G\d+$/.test(scope.id) ? { kind: 'line', id: scope.id } : null;
    if (scope.kind === 'person') return personRef && /^P\d+$/.test(personRef) ? { kind: 'person', id: personRef } : null;
    return null;
}

export function sameRunScope(a: HealthRunScope, b: HealthRunScope): boolean {
    return a.kind === b.kind && (a.kind === 'tree' || (b.kind !== 'tree' && a.id === b.id));
}

/** The last done check of the AI of a scope (the "only what changed since {d}" of §2), newest first in the list. */
export function lastDoneRun(runs: readonly HealthRunInfo[], scope: HealthRunScope): HealthRunInfo | null {
    return runs.find(r => r.state === 'done' && r.ai.length > 0 && sameRunScope(r.scope, scope)) ?? null;
}

/** The newest check of the AI of a scope (any state). */
export function newestAiRun(runs: readonly HealthRunInfo[], scope: HealthRunScope): HealthRunInfo | null {
    return runs.find(r => r.ai.length > 0 && sameRunScope(r.scope, scope)) ?? null;
}

/** Still to come (queued or at work). */
export const runInProgress = (r: HealthRunInfo | null | undefined): boolean => r?.state === 'queued' || r?.state === 'running';

/**
 * The AI check of a scope still to come (spec 184 K0.9): waiting or at work, the newest; null when none. The
 * choice does not start another one for that scope, it opens that one's report.
 */
export function activeRun(runs: readonly HealthRunInfo[], scope: HealthRunScope): HealthRunInfo | null {
    return runs.find(r => r.ai.length > 0 && runInProgress(r) && sameRunScope(r.scope, scope)) ?? null;
}

/**
 * The AI check asked a moment ago whose answer did not come in time (the 8 s drobnost, spec 184 §3): the newest
 * check of the scope the research made since `since` (ms, a minute of clock drift allowed), whatever its state.
 */
export function startedRunOf(runs: readonly HealthRunInfo[], scope: HealthRunScope, since: number): HealthRunInfo | null {
    return runs.find(r => r.ai.length > 0 && sameRunScope(r.scope, scope) && Date.parse(r.at) >= since - 60_000) ?? null;
}

/**
 * About how many minutes until the current task's session ends (spec 184 §8, "starts after the current task, in
 * about {m} min"): a session's length (`/status.work.minutes`) less the time the first run at work has spent in its
 * session; null when not said (no session start, no length).
 */
export function healthWaitMinutes(working: readonly LiveWorker[] | undefined, work: LiveWork | undefined, now: number): number | null {
    if (!work?.minutes) return null;
    const starts = (working ?? []).map(w => Date.parse(w.sessionSince ?? '')).filter(t => Number.isFinite(t));
    if (!starts.length) return null;
    const spent = (now - Math.min(...starts)) / 60_000;
    return Math.max(1, Math.round(work.minutes - spent));
}

/** When the AI check starts (§9): now beside the research at work (`work?do=tasks&task=`), or after the current task. */
export type HealthWhen = 'now' | 'after';

/**
 * What the choice offers for the start (spec 184 §9, K3a): `choose` the two segments (`limit`: Now off, the most
 * runs work), `idle` none (nothing works: it starts now), `after` none (today's: first in the queue). Now needs
 * `work.tasks`; a device never starts it. With `health.now` (variant B) by `/status.health.now` and `working`,
 * without it (variant A) by `/status.limits` (none said: after).
 */
export interface HealthWhenOffer {
    mode: 'choose' | 'idle' | 'after';
    limit?: { running: number; max: number };
    /** Variant B (`health.now`): the run finishes a large check itself. */
    finishes: boolean;
}

export function healthWhenOffer(features: readonly string[] | null | undefined, opts: {
    device?: boolean; limits?: LiveRunLimits | null; health?: HealthStatus | null;
}): HealthWhenOffer {
    const finishes = !!features?.includes(HEALTH_NOW_FEATURE);
    if (opts.device || !features?.includes(WORK_TASKS_FEATURE)) return { mode: 'after', finishes };
    if (finishes) {
        const h = opts.health;
        if (!h?.now) return { mode: 'after', finishes };
        if (h.working === 0) return { mode: 'idle', finishes };
        if (!h.now.can) {
            if (h.now.why !== 'limit') return { mode: 'after', finishes };
            const running = opts.limits?.running ?? h.working ?? 0;
            return { mode: 'choose', limit: { running, max: opts.limits?.maxRuns ?? running }, finishes };
        }
        return { mode: 'choose', finishes };
    }
    const l = opts.limits;
    if (!l) return { mode: 'after', finishes };
    if (l.running === 0) return { mode: 'idle', finishes };
    if (l.running >= l.maxRuns) return { mode: 'choose', limit: { running: l.running, max: l.maxRuns }, finishes };
    return { mode: 'choose', finishes };
}

/** The start's default by the offer: Now unless it is off (the most runs work) or not offered. */
export function healthWhenDefault(offer: HealthWhenOffer): HealthWhen {
    return offer.mode === 'idle' || (offer.mode === 'choose' && !offer.limit) ? 'now' : 'after';
}

/**
 * The mark of "Start check" with AI (§9, CLAUDE.md "Marks of research actions"): Now opens the research's
 * terminal where the agent works (`work`: AI + the terminal), After goes through the bridge (`health-run`: AI alone).
 */
export function healthStartMark(when: HealthWhen): { via: 'link'; mark: ResearchActionMark } | { via: 'bridge'; mark: ResearchBridgeMark } {
    return when === 'now' ? { via: 'link', mark: researchLinkMark('work') } : { via: 'bridge', mark: researchBridgeMark('health-run') };
}

/** The findings grouped by type in the order of the catalogue. */
export function findingsByType(findings: readonly HealthFinding[]): { type: AuditType; findings: HealthFinding[] }[] {
    return AUDIT_TYPES.map(type => ({ type, findings: findings.filter(f => f.type === type) })).filter(g => g.findings.length > 0);
}

export type FindingFilter = 'new' | 'accepted' | 'dismissed' | 'all';
export const FINDING_FILTERS: readonly FindingFilter[] = ['new', 'accepted', 'dismissed', 'all'];

export function filterFindings(findings: readonly HealthFinding[], filter: FindingFilter): HealthFinding[] {
    return filter === 'all' ? [...findings] : findings.filter(f => f.state === filter);
}

/**
 * The steps in the order the AI gave (§4, K6.10): a step it named (kind, and its subject when it gave one)
 * comes first in its order with its why; the rest keep theirs after them.
 */
export function orderedSteps<T extends { kind: string; subject?: string }>(steps: readonly T[], order: readonly HealthOrderStep[] | undefined): { step: T; why?: Said }[] {
    if (!order?.length) return steps.map(step => ({ step }));
    const left = [...steps];
    const out: { step: T; why?: Said }[] = [];
    for (const o of order) {
        const i = left.findIndex(s => s.kind === o.kind && (!o.subject || s.subject === o.subject));
        if (i < 0) continue;
        out.push({ step: left[i], why: o.why });
        left.splice(i, 1);
    }
    return [...out, ...left.map(step => ({ step }))];
}

/** Whether the AI's order placed at least one of the steps (§4, K6.10): only then "Order adjusted by the AI check". */
export function aiOrderPlacesSteps<T extends { kind: string; subject?: string }>(steps: readonly T[], order: readonly HealthOrderStep[] | undefined): boolean {
    return !!order?.some(o => steps.some(s => s.kind === o.kind && (!o.subject || s.subject === o.subject)));
}

/* ---- the bridge ---- */

export interface BridgeAnswer<T> {
    ok: boolean;
    status: number;
    body: T | null;
    /** The refusal's code (`health.running`, `audit.started`, …). */
    code?: string;
    raw: Record<string, unknown> | null;
    /** Seconds the research asked to wait before asking again (its Retry-After, else the body's `retry`). */
    retryAfter?: number;
    /** No answer within the time allowed (the research may have done it anyway). */
    timedOut?: boolean;
}

export const HEALTH_BRIDGE_TIMEOUT_MS = 8000;
/**
 * A write of the check (`POST /health`, `/health/stop`, `/audit`): the research builds the built-in part of a
 * large tree first or finishes a session meanwhile, its answer can take longer than 8 s (the 8 s drobnost).
 */
export const HEALTH_WRITE_TIMEOUT_MS = 30000;

async function bridgeCall(url: string, init: RequestInit, timeoutMs = HEALTH_BRIDGE_TIMEOUT_MS): Promise<{ status: number; raw: Record<string, unknown> | null; retryAfter?: number; timedOut?: boolean }> {
    if (typeof fetch !== 'function') return { status: 0, raw: null };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let late = false;
    const timer = ctl ? setTimeout(() => { late = true; ctl.abort(); }, timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(url), { mode: 'cors', credentials: 'omit', cache: 'no-store', ...init, signal: ctl?.signal });
        let raw: Record<string, unknown> | null = null;
        try { raw = obj(JSON.parse(await res.text())); } catch { raw = null; }
        const said = res.headers?.get?.('Retry-After');
        const header = said ? Number(said) : NaN;
        const retryAfter = Number.isFinite(header) && header >= 0 ? header : typeof raw?.retry === 'number' && raw.retry >= 0 ? raw.retry : undefined;
        return { status: res.status, raw, ...(retryAfter !== undefined ? { retryAfter } : {}) };
    } catch {
        return { status: 0, raw: null, ...(late ? { timedOut: true } : {}) };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function post(body: unknown): RequestInit {
    return { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: JSON.stringify(body) };
}

function answer<T>(status: number, raw: Record<string, unknown> | null, read: (raw: Record<string, unknown>) => T | null, retryAfter?: number, timedOut?: boolean): BridgeAnswer<T> {
    const ok = status >= 200 && status < 300 && !!raw;
    const body = ok && raw ? read(raw) : null;
    const code = !ok && typeof raw?.code === 'string' ? raw.code : undefined;
    return {
        ok: ok && body !== null, status, body, ...(code ? { code } : {}), raw,
        ...(!ok && retryAfter !== undefined ? { retryAfter } : {}), ...(timedOut ? { timedOut: true } : {}),
    };
}

export interface HealthRunAsked {
    id: string;
    task?: string;
    estimate: HealthEstimate | null;
    /** `health.now`: may a run take it up now. */
    now?: HealthNow;
    /** `health.now`: how many runs work now. */
    working?: number;
}

/** `POST /health {ai, scope, changed?}`: the check asked (a task first in the queue). 409 health.running: `raw.id` is the one at work. */
export async function postHealthRun(base: string, ai: readonly AuditType[], scope: HealthRunScope, changed: boolean): Promise<BridgeAnswer<HealthRunAsked>> {
    const { status, raw, retryAfter, timedOut } = await bridgeCall(`${base}/health`, post({ ai, scope, ...(changed ? { changed: true } : {}) }), HEALTH_WRITE_TIMEOUT_MS);
    return answer(status, raw, r => {
        if (!isHealthRunId(r.id)) return null;
        const now = parseHealthNow(r.now);
        return {
            id: r.id, ...(typeof r.task === 'string' ? { task: r.task } : {}), estimate: parseHealthEstimate(r.estimate),
            ...(now ? { now } : {}), ...(isCount(r.working) ? { working: Math.floor(r.working) } : {}),
        };
    }, retryAfter, timedOut);
}

/** How many times a `POST /health` the research turned down as busy is asked again (Milan 16. 12.). */
export const HEALTH_BUSY_RETRIES = 3;

/** The longest wait before a busy `POST /health` is asked again (seconds). */
const HEALTH_BUSY_WAIT_MAX_S = 10;

/**
 * A research busy with other work (503 `research.busy`, or a bare 503): it turned the ask down at once and set
 * nothing up, so it is neither an answer late nor a refusal of the check.
 */
export function healthAskBusy(a: BridgeAnswer<unknown>): boolean {
    return a.code === 'research.busy' || (a.status === 503 && !a.code);
}

/**
 * `POST /health`, asked again after the research's Retry-After (else 5 s; 1 to 10 s) while it answers busy, at
 * most HEALTH_BUSY_RETRIES times; `go` false (the report closed meanwhile) ends the asking. The last answer:
 * still busy when the research stayed busy.
 */
export async function askHealthRun(
    base: string, ai: readonly AuditType[], scope: HealthRunScope, changed: boolean,
    go: () => boolean = () => true,
    wait: (ms: number) => Promise<void> = ms => new Promise(res => setTimeout(res, ms)),
): Promise<BridgeAnswer<HealthRunAsked>> {
    let a = await postHealthRun(base, ai, scope, changed);
    for (let i = 0; i < HEALTH_BUSY_RETRIES && healthAskBusy(a) && go(); i++) {
        await wait(Math.min(HEALTH_BUSY_WAIT_MAX_S, Math.max(1, a.retryAfter ?? 5)) * 1000);
        if (!go()) break;
        a = await postHealthRun(base, ai, scope, changed);
    }
    return a;
}

/** `POST /health {…, dry: true}`: what it would take, nothing written. */
export async function postHealthDry(base: string, ai: readonly AuditType[], scope: HealthRunScope, changed: boolean): Promise<HealthEstimate | null> {
    if (!ai.length) return null;
    const { status, raw } = await bridgeCall(`${base}/health`, post({ ai, scope, ...(changed ? { changed: true } : {}), dry: true }), 5000);
    return status === 200 && raw ? parseHealthEstimate(raw.estimate) : null;
}

/** `POST /health/stop {id}`. */
export async function postHealthStop(base: string, id: string): Promise<BridgeAnswer<{ state: string }>> {
    const { status, raw, timedOut } = await bridgeCall(`${base}/health/stop`, post({ id }), HEALTH_WRITE_TIMEOUT_MS);
    return answer(status, raw, r => (r.ok === true ? { state: typeof r.state === 'string' ? r.state : '' } : null), undefined, timedOut);
}

export type AuditDo = 'accept' | 'dismiss' | 'undo';

/** `POST /audit/<id>` (one) or `POST /audit {ids}` (many): the findings as they are now and the new `health.rev`. */
export async function postAuditDecide(
    base: string, ids: readonly string[], what: AuditDo, expect?: string, next = false,
): Promise<BridgeAnswer<{ findings: HealthFinding[]; rev: string }>> {
    const one = ids.length === 1;
    const url = one ? `${base}/audit/${encodeURIComponent(ids[0])}` : `${base}/audit`;
    // `queue: "next"` only with an accept (the research refuses it with dismiss or undo), only when asked.
    const queue = next && what === 'accept' ? { queue: 'next' } : {};
    const { status, raw, retryAfter, timedOut } = await bridgeCall(url, post({ ...(one ? {} : { ids }), do: what, ...(expect ? { expect } : {}), ...queue }), HEALTH_WRITE_TIMEOUT_MS);
    return answer(status, raw, r => {
        const list = one ? [r.finding] : Array.isArray(r.findings) ? r.findings as unknown[] : [];
        const findings = list.map(parseHealthFinding).filter((f): f is HealthFinding => !!f);
        return { findings, rev: typeof r.rev === 'string' ? r.rev : '' };
    }, retryAfter, timedOut);
}

/**
 * The revs of this app's own decisions (per bridge): every rev a decision was asked over or answered with, oldest
 * first, and the newest answer. While `/status` shows any of them, the poll has not caught up with the newest.
 */
const decidedRevs = new Map<string, { revs: string[]; last: string }>();

/** How many own revs are remembered per bridge. */
const DECIDED_REVS_MAX = 32;

/**
 * The rev a decision expects (§6): the newest one this app's decisions answered while `/status` still shows any
 * rev of that series (the poll has not caught up, even when it caught up with a rev in between); once `/status`
 * shows a rev of its own (someone else wrote), that one.
 */
export function auditExpectRev(base: string, statusRev: string | undefined): string | undefined {
    const known = decidedRevs.get(base);
    return known && (statusRev === undefined || known.revs.includes(statusRev)) ? known.last : statusRev;
}

/** A decision taken: its revs join the series `/status` was in, or start a new one when `/status` moved on its own. */
function rememberRevs(base: string, statusRev: string | undefined, asked: readonly (string | undefined)[], answered: string): void {
    const known = decidedRevs.get(base);
    const revs = known && (statusRev === undefined || known.revs.includes(statusRev)) ? [...known.revs] : [];
    for (const r of [statusRev, ...asked, answered]) if (r && !revs.includes(r)) revs.push(r);
    decidedRevs.set(base, { revs: revs.slice(-DECIDED_REVS_MAX), last: answered });
}

/** The longest wait before a decision is asked again (seconds). */
const DECIDE_RETRY_MAX_S = 10;

/** The decisions waiting their turn (per bridge): the tail of the queue. */
const decideQueue = new Map<string, Promise<unknown>>();

/**
 * A decision on findings as the research takes it (§6), queued behind this app's earlier ones on the same bridge:
 * the next one is asked only after the research answered the previous one, over the rev that answer brought
 * (`auditExpectRev`), so quick clicks neither find the research busy with each other nor a moved rev. At its
 * turn: a moved rev (409 health.rev) asked once more over the research's new one, a busy research (503
 * research.busy, someone else writing) once more after its Retry-After. `statusRev` is read at its turn.
 */
export function decideAudit(
    base: string, ids: readonly string[], what: AuditDo, statusRev: string | undefined | (() => string | undefined),
    wait: (ms: number) => Promise<void> = ms => new Promise(res => setTimeout(res, ms)), next = false,
): Promise<BridgeAnswer<{ findings: HealthFinding[]; rev: string }>> {
    const before = decideQueue.get(base) ?? Promise.resolve();
    const turn = before.then(() => decideNow(base, ids, what, typeof statusRev === 'function' ? statusRev() : statusRev, wait, next));
    const tail = turn.catch(() => undefined);
    decideQueue.set(base, tail);
    void tail.then(() => { if (decideQueue.get(base) === tail) decideQueue.delete(base); });
    return turn;
}

async function decideNow(
    base: string, ids: readonly string[], what: AuditDo, statusRev: string | undefined, wait: (ms: number) => Promise<void>, next: boolean,
): Promise<BridgeAnswer<{ findings: HealthFinding[]; rev: string }>> {
    let expect = auditExpectRev(base, statusRev);
    const asked = [expect];
    let a = await postAuditDecide(base, ids, what, expect, next);
    let revAgain = false;
    let busyAgain = false;
    while (!a.ok) {
        if (a.code === 'health.rev' && !revAgain) {
            revAgain = true;
            expect = typeof a.raw?.rev === 'string' ? a.raw.rev : undefined;
            asked.push(expect);
        } else if ((a.code === 'research.busy' || (a.status === 503 && !a.code)) && !busyAgain) {
            busyAgain = true;
            await wait(Math.min(DECIDE_RETRY_MAX_S, Math.max(1, a.retryAfter ?? 5)) * 1000);
        } else break;
        a = await postAuditDecide(base, ids, what, expect, next);
    }
    if (a.ok && a.body?.rev) rememberRevs(base, statusRev, asked, a.body.rev);
    return a;
}

/**
 * The sentence of a refusal of the research (a check, a stop, a decision) in the app's language, by its code:
 * never the research's own English sentence. No answer in time: it did not answer in time (never "needs the
 * research running", it runs); out of reach (status 0): the AI checks need it running.
 */
export function healthRefusalText(raw: Record<string, unknown> | null, status: number, timedOut = false): string {
    const s = strings.health.refused;
    if (timedOut) return s.timeout;
    if (status === 0) return strings.health.aiOff;
    const code = typeof raw?.code === 'string' ? raw.code : '';
    switch (code) {
        case 'research.busy': return s.busy;
        case 'audit.started': return s.started;
        case 'audit.unknown': return s.unknown;
        case 'health.rev': return s.rev;
        case 'audit.body': case 'health.body': case 'health.scope': return s.body;
        case 'health.archive': return s.archive;
        case 'health.none': return s.none;
        case 'health.unknown': return s.report;
        case 'locked': return s.locked;
        case 'app.only': return s.appOnly;
        case 'disk.full': return s.diskFull;
        case 'seal.foreign': return s.sealForeign;
        case 'tree.not-downloaded': return s.notDownloaded;
        case 'audit.failed': case 'health.failed': return s.failed;
        default: return status === 503 ? s.busy : s.other;
    }
}

/** The decisions' revs forgotten (tests; a new bridge). */
export function forgetAuditRevs(): void {
    decidedRevs.clear();
    decideQueue.clear();
}

/** `GET /health`: the research's reports, newest first (null: not reached). */
export async function fetchHealthRuns(base: string): Promise<HealthRunInfo[] | null> {
    const { status, raw } = await bridgeCall(`${base}/health`, { method: 'GET' }, 5000);
    if (status !== 200 || !raw || !Array.isArray(raw.reports)) return null;
    return (raw.reports as unknown[]).map(parseHealthRunInfo).filter((r): r is HealthRunInfo => !!r);
}

/** `GET /health/<C…>`: one report and its findings (null: not reached or not there). */
export async function fetchHealthRun(base: string, id: string): Promise<{ run: HealthRunInfo; findings: HealthFinding[] } | null> {
    if (!isHealthRunId(id)) return null;
    const { status, raw } = await bridgeCall(`${base}/health/${id}`, { method: 'GET' }, 5000);
    const run = status === 200 && raw ? parseHealthRunInfo(raw.report) : null;
    if (!run || !raw) return null;
    const findings = Array.isArray(raw.findings) ? (raw.findings as unknown[]).map(parseHealthFinding).filter((f): f is HealthFinding => !!f) : [];
    return { run, findings };
}
