/**
 * The research searched from the search of the tree (spec 165 §7): `GET <token>/find?q=&type=&limit=` of the
 * research's bridge (feature `find`), its reply in the shape of `strom find --json` typed and sorted into what the
 * app shows — a house's story and history into the tree's groups Stories and Houses ("· including the research"),
 * the research's own records (tasks, searches, inputs and transcripts, lessons, sessions, others) into the group
 * "In the research", the line of its files. What the tree has itself (a person P…, a family F…, a source S…, a
 * material M…, a hypothesis H…, a conflict X…, a place L…) is never shown from here: the tree's groups have it.
 *
 * `FtResearchQuery` runs one query of a list or a panel: 300 ms after the last character, the one before aborted
 * (quietly), the first query after the bridge came up waits longer (the research builds its index, ~6 s), a
 * timeout or a refusal says so (the group stays out). The query goes only to the bridge; nothing keeps it.
 * Simple requests (no body, no cookies); replies typed; never throws.
 */

import { cleanText, researchGrepQuery, withAppVersion } from './research-link.js';

/** The types of the research's records asked (the tree has the others itself). */
export const FIND_TYPES = ['house', 'input', 'search', 'task', 'lesson', 'session', 'research', 'recordset', 'repository'] as const;
/** How long a query may take once the bridge answered one (spec 165 §7). */
export const FIND_TIMEOUT_MS = 4000;
/** How long the first query after the bridge came up may take: the research builds its index first (~6 s). */
export const FIND_FIRST_TIMEOUT_MS = 15_000;
/** The wait after the last character before the bridge is asked. */
export const FIND_DEBOUNCE_MS = 300;
/** The rows asked per type: the toolbar's list (3 of each shown), the panel of all results (the bridge's most). */
export const FIND_LIMIT_LIST = 20;
export const FIND_LIMIT_PANEL = 50;
/** How long an answer is given again for the same query without asking (the list opened again, the scope changed). */
export const FIND_REUSE_MS = 60_000;
/** The most a reply may weigh. */
const FIND_MAX_BYTES = 2 * 1024 * 1024;
/** The most hits kept from a reply. */
const FIND_MAX_HITS = 1000;

/** One record the research found (`hits[]` of `strom find --json`). */
export interface ResearchFindHit {
    id: string;
    type: string;
    label: string;
    /** Plain text, the research's cut (~100 characters, "…" at a cut end); the app marks the query itself. */
    snippet: string;
    /** Where it was found: `name`, `note`, `story`, `transcript`, `what`, `timeline`… */
    field?: string;
    /** A house: its key as `GET /houses` has it (`<town>|<number>`). */
    house?: string;
    /** A task waiting for a person (→ the overview's "Awaiting action"). */
    waiting?: boolean;
}

/** The reply of `GET /find`. */
export interface ResearchFindReply {
    total: number;
    hits: ResearchFindHit[];
    groups: Array<{ type: string; total: number }>;
    /** Lines of the research's files (`inputs/`, `notes/`) with the query; null without any. */
    files: { count: number; lines: number } | null;
}

/**
 * Why a query did not come back: `aborted` a newer query (or the list closed) — quiet; `timeout` no answer in
 * time; `network` the bridge not reached; `busy` 503; `refused` another status (400 find.query, 404 an old bridge);
 * `invalid` not a reply the app reads.
 */
export type ResearchFindError = 'aborted' | 'timeout' | 'network' | 'busy' | 'refused' | 'invalid';

export type ResearchFindResult =
    | { ok: true; reply: ResearchFindReply }
    | { ok: false; code: ResearchFindError; status: number };

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

const count = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;

const word = (v: unknown): string | undefined => typeof v === 'string' && /^[a-z][a-z0-9._-]{0,31}$/.test(v) ? v : undefined;

function sanitizeHit(raw: unknown): ResearchFindHit | null {
    const r = asRecord(raw);
    if (!r) return null;
    const id = typeof r.id === 'string' && /^[A-Za-z]\d{1,9}$/.test(r.id) ? r.id.toUpperCase() : null;
    const type = word(r.type);
    if (!id || !type) return null;
    const label = cleanText(r.label, 200);
    const snippet = cleanText(r.snippet, 400);
    const field = word(r.field);
    const house = typeof r.house === 'string' && r.house.length <= 120 && /^[^\u0000-\u001f]+$/.test(r.house) ? r.house : undefined;
    return {
        id, type, label, snippet,
        ...(field ? { field } : {}),
        ...(house ? { house } : {}),
        ...(r.waiting === true ? { waiting: true } : {}),
    };
}

/** The reply typed: null when it is not the shape of `strom find --json`. */
export function sanitizeFindReply(raw: unknown): ResearchFindReply | null {
    const r = asRecord(raw);
    if (!r || !Array.isArray(r.hits)) return null;
    const hits = r.hits.slice(0, FIND_MAX_HITS).map(sanitizeHit).filter((h): h is ResearchFindHit => !!h);
    const groups = Array.isArray(r.groups)
        ? r.groups.map(g => {
            const x = asRecord(g);
            const type = word(x?.type);
            const n = count(x?.total);
            return type && n !== null ? { type, total: n } : null;
        }).filter((g): g is { type: string; total: number } => !!g)
        : [];
    const f = asRecord(r.files);
    const files = f && count(f.count) && count(f.lines) ? { count: count(f.count)!, lines: count(f.lines)! } : null;
    return { total: count(r.total) ?? hits.length, hits, groups, files };
}

const TIMED_OUT = '\u0000timeout';
const ABORTED = '\u0000aborted';
const TOO_BIG = '\u0000too-big';

async function request(url: string, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; text: string } | null> {
    if (typeof fetch !== 'function') return null;
    if (signal?.aborted) return { status: 0, text: ABORTED };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let late = false;
    const timer = ctl ? setTimeout(() => { late = true; ctl.abort(); }, timeoutMs) : null;
    const onAbort = () => ctl?.abort();
    signal?.addEventListener('abort', onAbort);
    try {
        const res = await fetch(withAppVersion(url), { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl?.signal });
        const len = Number(res.headers?.get?.('Content-Length') ?? '');
        if (Number.isFinite(len) && len > FIND_MAX_BYTES) {
            try { await res.body?.cancel(); } catch { /* nothing to cancel */ }
            return { status: res.status, text: TOO_BIG };
        }
        const body = await res.text();
        return { status: res.status, text: body.length > FIND_MAX_BYTES ? TOO_BIG : body };
    } catch {
        if (signal?.aborted) return { status: 0, text: ABORTED };
        return late ? { status: 0, text: TIMED_OUT } : null;
    } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

function jsonOf(t: string): unknown {
    try { return JSON.parse(t); } catch { return null; }
}

function readFailure(res: { status: number; text: string } | null): { ok: false; code: ResearchFindError; status: number } | null {
    if (!res) return { ok: false, code: 'network', status: 0 };
    if (res.text === ABORTED) return { ok: false, code: 'aborted', status: 0 };
    if (res.text === TIMED_OUT) return { ok: false, code: 'timeout', status: 0 };
    if (res.text === TOO_BIG) return { ok: false, code: 'invalid', status: res.status };
    if (res.status === 503) return { ok: false, code: 'busy', status: 503 };
    if (res.status < 200 || res.status >= 300) return { ok: false, code: 'refused', status: res.status };
    return null;
}

/**
 * Ask the research (`GET <token>/find`): `query` the search field's text (at most 200 characters, else nothing is
 * asked: `refused`), `types` the records asked (default FIND_TYPES).
 */
export async function fetchResearchFind(base: string, query: string, types: readonly string[] = FIND_TYPES,
    opts: { timeoutMs?: number; signal?: AbortSignal; limit?: number } = {}): Promise<ResearchFindResult> {
    const q = researchGrepQuery(query);
    if (!q) return { ok: false, code: 'refused', status: 0 };
    const limit = Math.min(50, Math.max(1, Math.floor(opts.limit ?? FIND_LIMIT_LIST)));
    const params = `q=${encodeURIComponent(q)}${types.length ? `&type=${types.map(encodeURIComponent).join(',')}` : ''}&limit=${limit}`;
    const res = await request(`${base}/find?${params}`, opts.timeoutMs ?? FIND_TIMEOUT_MS, opts.signal);
    const failed = readFailure(res);
    if (failed) return failed;
    const reply = sanitizeFindReply(jsonOf(res!.text));
    return reply ? { ok: true, reply } : { ok: false, code: 'invalid', status: res!.status };
}

// ==================== THE FIRST QUERY ====================

/** The bridges (by their address) that answered a query in this page: the research's index is built there. */
const warm = new Set<string>();

/** The time a query may take at this bridge: longer until it answered one (spec 165 §7). */
export function findTimeoutFor(base: string): number {
    return warm.has(base) ? FIND_TIMEOUT_MS : FIND_FIRST_TIMEOUT_MS;
}

/** The bridge answered a query. */
export function noteFindAnswered(base: string): void {
    warm.add(base);
}

/** Forget the bridges that answered (tests; a bridge that went down builds its index again when it comes back). */
export function forgetFindAnswered(base?: string): void {
    if (base === undefined) warm.clear();
    else warm.delete(base);
}

// ==================== SORTED FOR THE LIST ====================

/** The subgroups of "In the research" in their order; `other` has no heading of its own. */
export const FIND_SUBS = ['task', 'search', 'input', 'lesson', 'session', 'other'] as const;
export type FindSub = typeof FIND_SUBS[number];

/** The tree's own records by their id's letter: never from the research (the tree's groups show them). */
const TREE_LETTERS = /^[PFSMHXL]\d/;
const TREE_TYPES = new Set(['person', 'family', 'source', 'media', 'hypothesis', 'conflict', 'place']);

/** A hit of the research in the app's list: where it goes and what it opens. */
export interface FindRow {
    hit: ResearchFindHit;
    /** The tree's house it is about (a story or a history of a house the tree knows). */
    treeHouse?: { id: string; title: string };
}

export interface FindSorted {
    /** A house's story the research wrote (the group Stories). */
    story: FindRow[];
    /** A house's history (events, holders, residents; the group Houses). */
    house: FindRow[];
    /** The research's own records, by subgroup. */
    subs: Map<FindSub, FindRow[]>;
    /** The rows of "In the research" (every subgroup). */
    inres: number;
    files: { count: number; lines: number } | null;
}

function subOf(type: string): FindSub {
    return (FIND_SUBS as readonly string[]).includes(type) && type !== 'other' ? type as FindSub : 'other';
}

/**
 * Sort a reply for the list: `treeHouse(key)` the tree's house of a research's house key (null: the tree does not
 * know it). A house the tree knows found by its name or town is left out (the tree's Houses have it); its story and
 * history go to Stories and Houses; a house the tree does not know is a record of the research like any other.
 */
export function sortFindReply(reply: ResearchFindReply, treeHouse: (key: string) => { id: string; title: string } | null): FindSorted {
    const story: FindRow[] = [];
    const house: FindRow[] = [];
    const subs = new Map<FindSub, FindRow[]>();
    const seen = new Set<string>();
    let inres = 0;
    for (const hit of reply.hits) {
        if (TREE_TYPES.has(hit.type) || TREE_LETTERS.test(hit.id)) continue;
        // A house may come twice, by its story and by its history; any other record once.
        const key = `${hit.type}|${hit.id}${hit.type === 'house' ? `|${hit.field ?? ''}` : ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (hit.type === 'house') {
            const own = hit.house ? treeHouse(hit.house) : null;
            if (own) {
                if (hit.field === 'story') story.push({ hit, treeHouse: own });
                else if (hit.field === 'timeline') house.push({ hit, treeHouse: own });
                continue;
            }
        }
        const sub = subOf(hit.type);
        const list = subs.get(sub) ?? [];
        list.push({ hit });
        subs.set(sub, list);
        inres++;
    }
    // The subgroups in their order.
    const ordered = new Map<FindSub, FindRow[]>();
    for (const s of FIND_SUBS) {
        const rows = subs.get(s);
        if (rows?.length) ordered.set(s, rows);
    }
    return { story, house, subs: ordered, inres, files: reply.files };
}

/**
 * The counts of "In the research" as the research has them (`groups[].total`, the panel of all results): per
 * subgroup the research's total of its types (never fewer than the rows it sent), the group the sum. A house is
 * counted by its rows (its story and history of a house the tree knows go to the tree's groups).
 */
export function findTotals(reply: ResearchFindReply, sorted: FindSorted): { inres: number; subs: Map<FindSub, number> } {
    const said = new Map<FindSub, number>();
    for (const g of reply.groups) {
        if (g.type === 'house' || TREE_TYPES.has(g.type)) continue;
        const sub = subOf(g.type);
        said.set(sub, (said.get(sub) ?? 0) + g.total);
    }
    const subs = new Map<FindSub, number>();
    let inres = 0;
    for (const [sub, rows] of sorted.subs) {
        const houses = rows.filter(r => r.hit.type === 'house').length;
        const n = Math.max(rows.length, (said.get(sub) ?? 0) + houses);
        subs.set(sub, n);
        inres += n;
    }
    return { inres, subs };
}

// ==================== ONE QUERY OF A LIST ====================

/** Where a query of the research stands: not asked, waiting for the last character, asked, failed, answered. */
export type FindPhase = 'off' | 'wait' | 'pending' | 'failed' | 'done';

export interface FtResearchQueryOptions {
    /** Ask the bridge (default: fetchResearchFind). */
    ask?: (base: string, query: string, opts: { timeoutMs: number; signal: AbortSignal; limit: number }) => Promise<ResearchFindResult>;
    limit?: number;
    debounceMs?: number;
    /** The state changed (draw again). */
    onChange: () => void;
}

/**
 * One query of the research for a list: `set(query, base)` as the field changes (the same query again keeps what
 * it has), `retry()` the same query at once, `stop()` when the list closes. A newer query aborts the one before
 * quietly; the answer of an older one is never drawn.
 */
export class FtResearchQuery {
    phase: FindPhase = 'off';
    query = '';
    base: string | null = null;
    reply: ResearchFindReply | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private ctl: AbortController | null = null;
    private seq = 0;
    private last: { query: string; base: string; reply: ResearchFindReply; at: number } | null = null;
    private readonly opts: FtResearchQueryOptions;
    private now(): number {
        return Date.now();
    }

    constructor(opts: FtResearchQueryOptions) {
        this.opts = opts;
    }

    /** The query of the field now (`base` null: no research to ask — the group is out, quietly). */
    set(query: string, base: string | null): void {
        if (!base || !query) {
            this.reset();
            return;
        }
        if (query === this.query && base === this.base && this.phase !== 'off' && this.phase !== 'failed') return;
        this.reset();
        this.query = query;
        this.base = base;
        // The same query answered a moment ago (the list opened again, the scope changed): its answer at once.
        const last = this.last;
        if (last && last.query === query && last.base === base && this.now() - last.at < FIND_REUSE_MS) {
            this.reply = last.reply;
            this.phase = 'done';
            return;
        }
        this.phase = 'wait';
        const seq = this.seq;
        this.timer = setTimeout(() => {
            this.timer = null;
            if (seq === this.seq) void this.run();
        }, this.opts.debounceMs ?? FIND_DEBOUNCE_MS);
    }

    /** "Try again": the same query at once. */
    retry(): void {
        if (!this.base || !this.query) return;
        const { query, base } = this;
        this.reset();
        this.query = query;
        this.base = base;
        void this.run();
    }

    /** The list closed: nothing more is asked or drawn. */
    stop(): void {
        this.reset();
    }

    private reset(): void {
        this.seq++;
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.ctl?.abort();
        this.ctl = null;
        this.phase = 'off';
        this.query = '';
        this.base = null;
        this.reply = null;
    }

    private async run(): Promise<void> {
        const base = this.base!;
        const seq = this.seq;
        const ctl = new AbortController();
        this.ctl = ctl;
        this.phase = 'pending';
        this.opts.onChange();
        const ask = this.opts.ask ?? ((b, q, o) => fetchResearchFind(b, q, FIND_TYPES, o));
        const res = await ask(base, this.query, { timeoutMs: findTimeoutFor(base), signal: ctl.signal, limit: this.opts.limit ?? FIND_LIMIT_LIST });
        if (seq !== this.seq) return;
        this.ctl = null;
        if (res.ok) {
            noteFindAnswered(base);
            this.reply = res.reply;
            this.last = { query: this.query, base, reply: res.reply, at: this.now() };
            this.phase = 'done';
        } else if (res.code === 'aborted') {
            this.phase = 'off';
        } else {
            this.phase = 'failed';
        }
        this.opts.onChange();
    }
}
