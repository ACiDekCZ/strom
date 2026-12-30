/**
 * The research bridge's routes of the history layer (spec 020): read the
 * events of the time (`GET <token>/history`), hide one or show it again
 * (`POST <token>/history/hide`), switch the search off for the tree
 * (`POST <token>/experiments {"history": false}`; with `experiments.split` the
 * history of regions or of places alone: `{"regions": false}` / `{"places": false}`), and the history manager's
 * writes (R1–R7): a region first, not searching a region or a place, deleting
 * an event, a place's regions by hand, a place's own history (always the
 * research terminal's link), history in stories. Never `{"history": true}`:
 * switching the search on costs the user's agent time, so only the research's
 * own terminal does it (the `experiment` link). Simple requests (text/plain
 * JSON, no cookies) like the other writes; replies typed; never throws.
 */

import {
    cleanText, isResearchHead, researchPersonRef, researchSchemeUrl, withAppVersion, type ResearchExperiment, type ResearchHypothesesDecide,
    sanitizeBooksSettings, sanitizeWholeArchive, researchTaskRef, researchBookRef, type LiveWholeArchive, sanitizeCensus, sanitizeIntakeSetting, sanitizeReadTogether, type LiveReadTogether, sanitizeRegionsSetting, sanitizeSortSetting, type LiveRegionsSetting, type LiveBooksSettings, type LiveCensus, type LiveIntakeSetting,
    type LiveSortSetting, type SortConfirm, sanitizeQueue, type HistoryMode, type LiveQueueItem,
} from './research-link.js';
import { BRIDGE_WRITE_MAX_MS, bridgeWrite } from './bridge-write.js';
import { writeHeldOfRefusal, type ResearchWriteHeld } from './research-write-held.js';
import { READ_TASK_NAMES, READ_TASK_SETTING_PATH, readTaskSettingBody, sanitizeTaskSetting, type ReadTaskSetting } from './research-read-task.js';
import {
    HISTORY_ALIGN_PLAN_RE, HISTORY_ALIGN_UNDO_RE, HISTORY_KINDS, HISTORY_LIMITS, HISTORY_PLACE_ID_RE, HISTORY_REGION_RE,
    parseHistoryAlignPreview, parseHistoryDeleted, parseHistoryKindList, parseHistoryPayload, parseHistoryText, parsePlaceRegions,
    type HistoryAlignPace, type HistoryAlignPreview, type HistoryDeleted, type HistoryHidden, type HistoryHideOp, type HistoryKind,
    type HistoryPayload, type HistoryPlaceRegion,
} from './history.js';

/** How long a read of the events may take (§10.3 of the waiting buttons: 15 s, a large tree's 8 MB included). */
export const HISTORY_READ_TIMEOUT_MS = 15_000;
/** How long a write may take: the research commits it, after what it works on (src/bridge-write.ts). */
export const HISTORY_WRITE_TIMEOUT_MS = BRIDGE_WRITE_MAX_MS;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

/** The bridge's own sentence (`text`, else `error`), cleaned ('' = none). */
export function bridgeSentence(body: unknown): string {
    const r = asRecord(body) ?? {};
    return cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
}

function bridgeCode(body: unknown): string {
    const r = asRecord(body);
    return typeof r?.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
}

/** What `request` gives when its time ran out (no answer within the limit: the result is not known). */
const TIMED_OUT = '\u0000timeout';

/** `timed`: the limit's end is told apart (TIMED_OUT), else it is no answer (null) as a network failure. */
async function request(url: string, init: RequestInit, timeoutMs: number, timed = false): Promise<{ status: number; text: string } | null> {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let late = false;
    const timer = ctl ? setTimeout(() => { late = true; ctl.abort(); }, timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(url), {
            mode: 'cors', credentials: 'omit', cache: 'no-store', ...init, signal: ctl?.signal,
        });
        const len = Number(res.headers?.get?.('Content-Length') ?? '');
        if (Number.isFinite(len) && len > HISTORY_LIMITS.bytes) {
            try { await res.body?.cancel(); } catch { /* nothing to cancel */ }
            return { status: res.status, text: '\u0000too-big' };
        }
        return { status: res.status, text: await res.text() };
    } catch {
        return late && timed ? { status: 0, text: TIMED_OUT } : null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function jsonOf(text: string): unknown {
    try { return JSON.parse(text); } catch { return null; }
}

// ==================== READ ====================

export type HistoryReadResult =
    | { ok: true; payload: HistoryPayload }
    /**
     * network: the bridge not reached; timeout: no answer within the limit; too-big: over 8 MB (the cache stays);
     * invalid: not a reply the app reads; refused: any other status.
     */
    | { ok: false; code: 'network' | 'timeout' | 'too-big' | 'invalid' | 'refused'; status: number };

/** The reply to `GET /history`, typed. `rev`: `/status.history.rev` the read was made for. */
export function historyReadReply(status: number, text: string, cachedAt: string, rev?: string): HistoryReadResult {
    if (text === TIMED_OUT) return { ok: false, code: 'timeout', status };
    if (text === '\u0000too-big') return { ok: false, code: 'too-big', status };
    if (status < 200 || status >= 300) return { ok: false, code: 'refused', status };
    if (text.length > HISTORY_LIMITS.bytes || new TextEncoder().encode(text).length > HISTORY_LIMITS.bytes) {
        return { ok: false, code: 'too-big', status };
    }
    const payload = parseHistoryText(text, cachedAt, rev);
    return payload ? { ok: true, payload } : { ok: false, code: 'invalid', status };
}

/** Read the events of the time (`base`: the bridge's address with its token). */
export async function fetchBridgeHistory(base: string, opts: { rev?: string; timeoutMs?: number; now?: () => Date } = {}): Promise<HistoryReadResult> {
    const res = await request(`${base}/history`, { method: 'GET' }, opts.timeoutMs ?? HISTORY_READ_TIMEOUT_MS, true);
    if (!res) return { ok: false, code: 'network', status: 0 };
    return historyReadReply(res.status, res.text, (opts.now?.() ?? new Date()).toISOString(), opts.rev);
}

// ==================== HIDE ====================

/**
 * The body of `POST /history/hide`: an event for a place, for a person by
 * REFN or in the whole tree (`tree`, R2), or everything of a region in this
 * tree (`region`, R2); `do: "show"` takes it back.
 */
export interface HistoryHideBody {
    event?: string;
    place?: string;
    person?: string;
    tree?: true;
    region?: string;
    do?: 'show';
}

/** Most events of one bulk write (`history.delete.bulk`, `history.hide.bulk`; more: 400 history.body). */
export const HISTORY_BULK_MAX = 500;

const EVENT_RE = /^[A-Za-z0-9-]{1,32}$/;

/** Valid event ids, each once, at most HISTORY_BULK_MAX (null: none valid, or too many). */
function bulkEvents(events: readonly string[]): string[] | null {
    const ids = [...new Set(events.filter(e => typeof e === 'string' && EVENT_RE.test(e)))];
    return ids.length && ids.length <= HISTORY_BULK_MAX ? ids : null;
}

/**
 * The body of a bulk `POST /history/hide` (spec 171 §2, `history.hide.bulk`): events in the whole tree, or at one
 * place (the payload's place key); `do: "show"` shows them again.
 */
export type HistoryHideBulkBody = ({ events: string[]; tree: true } | { events: string[]; place: string }) & { do?: 'show' };

/** An event a bulk write did not do (`refused[]`): gone, or deleted by the research's agent (not restorable). */
export interface HistoryRefusedEvent {
    event: string;
    code: 'history.event' | 'history.retracted';
}

/** `done` and `refused` of a bulk answer (each only when the bridge said it). */
function bulkParts(r: Record<string, unknown>): { done?: string[]; refused?: HistoryRefusedEvent[] } {
    const out: { done?: string[]; refused?: HistoryRefusedEvent[] } = {};
    if (Array.isArray(r.done)) out.done = [...new Set(r.done.filter((e): e is string => typeof e === 'string' && EVENT_RE.test(e)))].slice(0, 20000);
    if (Array.isArray(r.refused)) {
        const refused: HistoryRefusedEvent[] = [];
        for (const x of r.refused.slice(0, 20000)) {
            const o = asRecord(x);
            if (o && typeof o.event === 'string' && EVENT_RE.test(o.event) && (o.code === 'history.event' || o.code === 'history.retracted')
                && !refused.some(y => y.event === o.event)) refused.push({ event: o.event, code: o.code });
        }
        out.refused = refused;
    }
    return out;
}

/** The body for a queued hiding, or null when it cannot go yet (a person without a research REFN). */
export function hideRequestBody(op: HistoryHideOp): HistoryHideBody | null {
    if (!op.event) {
        if (!op.region || !HISTORY_REGION_RE.test(op.region)) return null;
        return op.do === 'show' ? { region: op.region, do: 'show' } : { region: op.region };
    }
    if (!/^[A-Za-z0-9-]{1,32}$/.test(op.event)) return null;
    const body: HistoryHideBody = { event: op.event };
    if (op.place) body.place = op.place;
    else if (op.tree) body.tree = true;
    else {
        const person = researchPersonRef(op.personRefn);
        if (!person) return null;
        body.person = person;
    }
    if (op.do === 'show') body.do = 'show';
    return body;
}

export type HistoryHideResult =
    | {
        ok: true; hidden: HistoryHidden[]; head: string; parent: string;
        /** A bulk write (`history.hide.bulk`): the events hidden (shown) now or before, and those it did not. */
        done?: string[]; refused?: HistoryRefusedEvent[];
    }
    | {
        ok: false;
        /**
         * - `invalid` (400 history.body; 404 history.event / history.person / history.region): never goes, drop it;
         * - `held`: sealed elsewhere / files not downloaded / disk full: keep, try later;
         * - `busy` (503 research.busy): keep, try later;
         * - `network`: no answer; `unknown`: any other answer (an older bridge).
         */
        code: 'invalid' | 'held' | 'busy' | 'network' | 'unknown';
        status: number;
        reason: string;
        held?: ResearchWriteHeld;
    };

/** The reply to `POST /history/hide`, typed. */
export function hideReply(status: number, body: unknown, features: readonly string[] | null | undefined): HistoryHideResult {
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ok: false, code: 'unknown', status, reason };
        const parsed = parseHistoryPayload({ hidden: r.hidden }, '');
        return { ok: true, hidden: parsed?.hidden ?? [], head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '', ...bulkParts(r) };
    }
    const r = asRecord(body) ?? {};
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return { ok: false, code: 'held', status, reason, held };
    if (status === 400 && code === 'history.body') return { ok: false, code: 'invalid', status, reason };
    if (status === 404 && (code === 'history.event' || code === 'history.person' || code === 'history.region')) return { ok: false, code: 'invalid', status, reason };
    if (status === 503 || code === 'research.busy') return { ok: false, code: 'busy', status, reason };
    return { ok: false, code: 'unknown', status, reason };
}

/** Hide an event (or show it again) in the research; with `history.hide.bulk` several at once (`events`). */
export async function postBridgeHide(base: string, body: HistoryHideBody | HistoryHideBulkBody, features: readonly string[] | null | undefined,
    opts: { timeoutMs?: number } = {}): Promise<HistoryHideResult> {
    if ('events' in body) {
        const events = bulkEvents(body.events);
        const place = 'place' in body ? body.place : '';
        if (!events || ('place' in body && (!place.trim() || place.length > 500))) return { ok: false, code: 'invalid', status: 0, reason: '' };
        body = { ...('place' in body ? { events, place } : { events, tree: true as const }), ...(body.do === 'show' ? { do: 'show' as const } : {}) };
    }
    const url = `${base}/history/hide`;
    const text = JSON.stringify(body);
    // Sent from the device's queue, on no button's working state.
    const res = await bridgeWrite(url, text, () => request(url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text,
    }, opts.timeoutMs ?? HISTORY_WRITE_TIMEOUT_MS), { quiet: true });
    if (!res) return { ok: false, code: 'network', status: 0, reason: '' };
    return hideReply(res.status, jsonOf(res.text), features);
}

// ==================== EXPERIMENTS (off only) ====================

export type ExperimentsOffResult =
    | { ok: true; head: string; parent: string }
    | {
        ok: false;
        /** `link`: the research wants its terminal (403 experiments.link; defensive, the app never asks to switch on). */
        code: 'link' | 'held' | 'busy' | 'network' | 'unknown';
        status: number;
        reason: string;
        /** With `link`: the link to offer (the research's own only when it is one the app would build). */
        link?: string;
        held?: ResearchWriteHeld;
    };

/** What `POST /experiments` switches off: both searches, or (`experiments.split`) the history of regions or of places alone. */
export type ExperimentSwitch = 'history' | 'regions' | 'places';

/** The `experiment` link's name of a switch (`places` → `placeHistory`). */
export function experimentOfSwitch(which: ExperimentSwitch): ResearchExperiment {
    return which === 'places' ? 'placeHistory' : which;
}

/** The reply to `POST /experiments {"<which>": false}`, typed. */
export function experimentsOffReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    tree: string, scheme?: string, which: ExperimentSwitch = 'history'): ExperimentsOffResult {
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        return { ok: true, head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' };
    }
    if (status === 403 && code === 'experiments.link') {
        const params = asRecord(r.params);
        const said = typeof r.link === 'string' ? r.link : typeof params?.link === 'string' ? params.link : '';
        const own = (['off', 'on'] as const)
            .map(d => researchSchemeUrl('experiment', { tree, experiment: experimentOfSwitch(which), experimentDo: d }, scheme))
            .filter((u): u is string => !!u);
        const link = own.includes(said) ? said : own[0];
        return { ok: false, code: 'link', status, reason, ...(link ? { link } : {}) };
    }
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return { ok: false, code: 'held', status, reason, held };
    if (status === 503 || code === 'research.busy') return { ok: false, code: 'busy', status, reason };
    return { ok: false, code: 'unknown', status, reason };
}

/**
 * Switch the research's search for events off for this tree (never on: that is
 * the research terminal's): both (`history`), or with `experiments.split` the
 * history of regions or of places alone.
 */
export async function postBridgeExperimentsOff(base: string, features: readonly string[] | null | undefined, tree: string,
    scheme?: string, opts: { timeoutMs?: number; which?: ExperimentSwitch } = {}): Promise<ExperimentsOffResult> {
    const which = opts.which ?? 'history';
    const url = `${base}/experiments`;
    const text = JSON.stringify({ [which]: false });
    const res = await bridgeWrite(url, text, () => request(url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text,
    }, opts.timeoutMs ?? HISTORY_WRITE_TIMEOUT_MS));
    if (!res) return { ok: false, code: 'network', status: 0, reason: '' };
    return experimentsOffReply(res.status, jsonOf(res.text), features, tree, scheme, which);
}

// ==================== MANAGER WRITES (R1–R7) ====================

/**
 * Why a write of the history manager did not go:
 * - `invalid`: 400 history.body / stories.body (the app's fault; never again as is);
 * - `gone`: 404 history.event / history.region / history.place / history.person (read again);
 * - `off`: 409 history.off — the research does not search; `link` switches it on in its terminal;
 * - `archive`: 409 history.archive — an archive or a research waiting for its agent (`reason` = its sentence);
 * - `done`: 409 history.done — the region is done already (read again);
 * - `retracted`: 409 history.retracted — deleted by the research's agent, not restorable;
 * - `skipped`: 409 history.skipped — the region is not searched for this tree (R4: "first" waits for "Search again");
 * - `link`: 403 history.link — the research's terminal decides (`link`);
 * - `held`: sealed elsewhere / not downloaded / disk full; `busy`: 503 research.busy (or 409 busy);
 * - `network`: no answer; `unknown`: anything else (an older bridge).
 * - spec 171: `nobody` — 409 history.nobody (nobody of the tree lived in the region in its years); `shared` — 409
 *   history.shared (the research has no shared folder for the catalogues); `unlocated` — a place's plan refused for a
 *   place without a region (404 history.region, or a defensive 409 history.unlocated); `doing` — 409 queue.doing
 *   (the task is at work meanwhile).
 */
export type HistoryWriteError = 'invalid' | 'gone' | 'off' | 'archive' | 'done' | 'retracted' | 'skipped' | 'link' | 'held' | 'busy' | 'network' | 'timeout' | 'unknown'
    | 'nobody' | 'shared' | 'unlocated' | 'doing';

export interface HistoryWriteRefusal {
    ok: false;
    code: HistoryWriteError;
    status: number;
    /** The bridge's own sentence ('' none). */
    reason: string;
    /** The bridge's code ("history.region"; '' none). */
    bridgeCode: string;
    /** `off` / `link`: the link to offer — the research's own only when it is the one the app would build. */
    link?: string;
    held?: ResearchWriteHeld;
}

export type HistoryWriteResult<T = object> = ({ ok: true; head: string; parent: string } & T) | HistoryWriteRefusal;

/** What a write's link may be (anything else is replaced by the app's own link, or dropped). */
interface LinkCheck {
    tree: string;
    scheme?: string;
    /** For 403 history.link (R6): the place record. */
    place?: string;
    /**
     * For 409 history.off: the switch the app would offer when the research says no link of its own
     * (`experiments.split`: `placeHistory` for a place's history, `regions` for a region first); default `history`.
     */
    experiment?: ResearchExperiment;
}

function ownLinks(code: string, check: LinkCheck | undefined): string[] {
    if (!check) return [];
    if (code === 'history.off') {
        // The research names the switch that is off (split: regions or places); the app's own choice first.
        const first = check.experiment ?? 'history';
        const names: ResearchExperiment[] = [first, ...(['history', 'regions', 'placeHistory'] as const).filter(n => n !== first)];
        return names
            .map(experiment => researchSchemeUrl('experiment', { tree: check.tree, experiment, experimentDo: 'on' }, check.scheme))
            .filter((u): u is string => !!u);
    }
    if (code === 'history.link' && check.place) {
        const u = researchSchemeUrl('history', { tree: check.tree, place: check.place, historyDo: 'search' }, check.scheme);
        return u ? [u] : [];
    }
    return [];
}

/** The common shape of a refused manager write. */
export function historyWriteRefusal(status: number, body: unknown, features: readonly string[] | null | undefined,
    check?: LinkCheck, of: 'place' | 'region' | 'other' = 'other'): HistoryWriteRefusal {
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const r = asRecord(body) ?? {};
    const out = (c: HistoryWriteError, extra: Partial<HistoryWriteRefusal> = {}): HistoryWriteRefusal =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    if ((status === 409 && code === 'history.off') || (status === 403 && code === 'history.link')) {
        const params = asRecord(r.params);
        const said = typeof r.link === 'string' ? r.link : typeof params?.link === 'string' ? params.link : '';
        const own = ownLinks(code, check);
        const link = own.includes(said) ? said : own[0];
        return out(code === 'history.off' ? 'off' : 'link', link ? { link } : {});
    }
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400 && (code === 'history.body' || code === 'stories.body')) return out('invalid');
    // A place's plan: the place has no region to plan it by (spec 171 V2: 404 history.region).
    if (of === 'place' && ((status === 404 && code === 'history.region') || (status === 409 && code === 'history.unlocated'))) return out('unlocated');
    if (status === 404 && /^history\.(event|region|place|person)$/.test(code)) return out('gone');
    if (status === 409 && code === 'history.nobody') return out('nobody');
    if (status === 409 && code === 'history.shared') return out('shared');
    if (status === 409 && code === 'queue.doing') return out('doing');
    if (status === 409 && code === 'history.archive') return out('archive');
    if (status === 409 && code === 'history.done') return out('done');
    if (status === 409 && code === 'history.retracted') return out('retracted');
    if (status === 409 && code === 'history.skipped') return out('skipped');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    return out('unknown');
}

function headsOf(body: unknown): { head: string; parent: string } {
    const r = asRecord(body) ?? {};
    return { head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' };
}

export async function postWrite(base: string, path: string, body: unknown, timeoutMs?: number): Promise<{ status: number; body: unknown } | null> {
    const res = await postWriteTimed(base, path, body, timeoutMs);
    return res === 'timeout' ? null : res;
}

/** A write that tells the limit apart (`timeout`: no answer within it, the write may have gone through). */
async function postWriteTimed(base: string, path: string, body: unknown, timeoutMs?: number): Promise<{ status: number; body: unknown } | null | 'timeout'> {
    const url = `${base}${path}`;
    const text = JSON.stringify(body);
    const res = await bridgeWrite(url, text, () => request(url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: text,
    }, timeoutMs ?? HISTORY_WRITE_TIMEOUT_MS, true));
    if (res?.text === TIMED_OUT) return 'timeout';
    return res ? { status: res.status, body: jsonOf(res.text) } : null;
}

const NETWORK: HistoryWriteRefusal = { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };

const regionIds = (v: unknown): string[] =>
    Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && HISTORY_REGION_RE.test(x)))] : [];

// ---- /history/first ----

/** `POST /history/first {region}`: the region goes first in the research's queue. */
export interface HistoryFirstOk {
    region: string;
    /** The regions asked first, in order. */
    first: { region: string; at?: string }[];
}

export function firstReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    check?: LinkCheck): HistoryWriteResult<HistoryFirstOk> {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...NETWORK, code: 'unknown', status };
        const first = (Array.isArray(r.first) ? r.first : [])
            .map(asRecord)
            .filter((x): x is Record<string, unknown> => !!x && typeof x.region === 'string' && HISTORY_REGION_RE.test(x.region))
            .map(x => ({ region: x.region as string, ...(typeof x.at === 'string' && !Number.isNaN(Date.parse(x.at)) ? { at: x.at } : {}) }));
        const region = typeof r.region === 'string' && HISTORY_REGION_RE.test(r.region) ? r.region : '';
        return { ok: true, ...headsOf(r), region, first };
    }
    return historyWriteRefusal(status, body, features, check);
}

export async function postBridgeFirst(base: string, region: string, features: readonly string[] | null | undefined,
    check?: LinkCheck): Promise<HistoryWriteResult<HistoryFirstOk>> {
    if (!HISTORY_REGION_RE.test(region)) return { ...NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/history/first', { region });
    return res ? firstReply(res.status, res.body, features, check) : NETWORK;
}

// ---- /history/skip ----

export type HistorySkipBody = ({ region: string } | { place: string }) & { do?: 'undo' };

export interface HistorySkipOk {
    skip: { regions: string[]; places: string[] };
}

export function skipReply(status: number, body: unknown, features: readonly string[] | null | undefined): HistoryWriteResult<HistorySkipOk> {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...NETWORK, code: 'unknown', status };
        const skip = asRecord(r.skip) ?? {};
        const places = Array.isArray(skip.places)
            ? [...new Set(skip.places.filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 500))] : [];
        return { ok: true, ...headsOf(r), skip: { regions: regionIds(skip.regions), places } };
    }
    return historyWriteRefusal(status, body, features);
}

/** Do not search a region or a place for this tree (`do: "undo"`: search it again). */
export async function postBridgeSkip(base: string, body: HistorySkipBody, features: readonly string[] | null | undefined): Promise<HistoryWriteResult<HistorySkipOk>> {
    if ('region' in body && !HISTORY_REGION_RE.test(body.region)) return { ...NETWORK, code: 'invalid' };
    if ('place' in body && (!body.place.trim() || body.place.length > 500)) return { ...NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/history/skip', body);
    return res ? skipReply(res.status, res.body, features) : NETWORK;
}

// ---- /history/delete ----

/**
 * The body of `POST /history/delete`: one event (or its restore); with `history.delete.bulk` (spec 171 §2) several
 * (`events`, at most HISTORY_BULK_MAX, or their restore), everything of a region or of a place (its own catalogue
 * and the tree's local events there, never the region's), or every deleted event restored (`all`).
 */
export type HistoryDeleteBody =
    | { event: string; do?: 'restore' }
    | { events: string[]; do?: 'restore' }
    | { region: string }
    | { place: string }
    | { all: true; do: 'restore' };

/**
 * R4's answer `{event, scope, deleted, head, parent}`. A regional event lives
 * in the shared catalogue, not in the tree: `head` equals `parent` (no commit,
 * only `/status.history.rev` moves) — still a done write. `deleted`: the whole
 * list as `GET /history` has it now (absent: an older bridge).
 */
export interface HistoryDeleteOk {
    event?: string;
    scope?: 'region' | 'local' | 'place';
    deleted?: HistoryDeleted[];
    /** A bulk write (spec 171 §2): the events deleted (restored) now or before — Undo restores exactly these. */
    done?: string[];
    /** A bulk write: the events it did not (gone, or deleted by the research's agent). */
    refused?: HistoryRefusedEvent[];
}

export function deleteReply(status: number, body: unknown, features: readonly string[] | null | undefined): HistoryWriteResult<HistoryDeleteOk> {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...NETWORK, code: 'unknown', status };
        const out: { ok: true; head: string; parent: string } & HistoryDeleteOk = { ok: true, ...headsOf(body) };
        if (typeof r.event === 'string' && /^[A-Za-z0-9-]{1,32}$/.test(r.event)) out.event = r.event;
        if (r.scope === 'region' || r.scope === 'local' || r.scope === 'place') out.scope = r.scope;
        if (Array.isArray(r.deleted)) {
            const deleted: HistoryDeleted[] = [];
            for (const d of r.deleted) {
                if (deleted.length >= HISTORY_LIMITS.deleted) break;
                const x = parseHistoryDeleted(d);
                if (x && !deleted.some(y => y.event === x.event)) deleted.push(x);
            }
            out.deleted = deleted;
        }
        return Object.assign(out, bulkParts(r));
    }
    return historyWriteRefusal(status, body, features);
}

/** The body as it goes (valid ids only, each once), or null when it cannot go. */
export function deleteRequestBody(body: HistoryDeleteBody): HistoryDeleteBody | null {
    if ('event' in body) return EVENT_RE.test(body.event) ? (body.do === 'restore' ? { event: body.event, do: 'restore' } : { event: body.event }) : null;
    if ('events' in body) {
        const events = bulkEvents(body.events);
        return events ? (body.do === 'restore' ? { events, do: 'restore' } : { events }) : null;
    }
    if ('region' in body) return HISTORY_REGION_RE.test(body.region) ? { region: body.region } : null;
    if ('place' in body) return HISTORY_PLACE_ID_RE.test(body.place) ? { place: body.place } : null;
    return body.all === true && body.do === 'restore' ? { all: true, do: 'restore' } : null;
}

/**
 * Delete an event (from all trees on this computer; a local one from this tree), or restore it; with
 * `history.delete.bulk` several at once, a whole region or place, or all restored (one write, `done` / `refused`).
 */
export async function postBridgeDelete(base: string, body: HistoryDeleteBody, features: readonly string[] | null | undefined): Promise<HistoryWriteResult<HistoryDeleteOk>> {
    const send = deleteRequestBody(body);
    if (!send) return { ...NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/history/delete', send);
    return res ? deleteReply(res.status, res.body, features) : NETWORK;
}

// ---- /history/map ----

/** Longest note for the research (code points after NFC, P2). */
export const HISTORY_MAP_NOTE_MAX = 200;

/** A note for the research: NFC, no U+FFFD, at most 200 code points (a surrogate pair never split). */
export function historyMapNote(note: string): string {
    return Array.from(note.normalize('NFC').replace(/�/g, '').trim()).slice(0, HISTORY_MAP_NOTE_MAX).join('').trim();
}

export type HistoryMapBody =
    | { place: string; regions: HistoryPlaceRegion[] }
    | { place: string; redo: true; note?: string }
    | { place: string; do: 'auto' };

/** R5's answer: the place as its facts write it, and its regions now (null: it waits to be placed). */
export interface HistoryMapOk {
    place: string;
    map: { regions: HistoryPlaceRegion[]; manual: boolean; at?: string } | null;
}

export function mapReply(status: number, body: unknown, features: readonly string[] | null | undefined): HistoryWriteResult<HistoryMapOk> {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...NETWORK, code: 'unknown', status };
        const place = typeof r.place === 'string' && r.place.length <= 500 ? r.place : '';
        const m = asRecord(r.map);
        const map = m ? {
            regions: parsePlaceRegions(m.regions),
            manual: m.manual === true,
            ...(typeof m.at === 'string' && !Number.isNaN(Date.parse(m.at)) ? { at: m.at } : {}),
        } : null;
        return { ok: true, ...headsOf(r), place, map };
    }
    return historyWriteRefusal(status, body, features);
}

/** A place's regions by hand, or let the research decide again (with a note), or back to the research's choice. */
export async function postBridgeMap(base: string, body: HistoryMapBody, features: readonly string[] | null | undefined): Promise<HistoryWriteResult<HistoryMapOk>> {
    if (!body.place.trim() || body.place.length > 500) return { ...NETWORK, code: 'invalid' };
    let send: HistoryMapBody = body;
    if ('regions' in body) {
        const regions = body.regions.filter(r => HISTORY_REGION_RE.test(r.id)).map(r => ({
            id: r.id,
            ...(r.from !== undefined ? { from: r.from } : {}),
            ...(r.to !== undefined ? { to: r.to } : {}),
        }));
        if (!regions.length) return { ...NETWORK, code: 'invalid' };
        send = { place: body.place, regions };
    } else if ('redo' in body) {
        const note = body.note !== undefined ? historyMapNote(body.note) : '';
        send = { place: body.place, redo: true, ...(note ? { note } : {}) };
    }
    const res = await postWriteTimed(base, '/history/map', send);
    if (res === 'timeout') return { ...NETWORK, code: 'timeout' };
    return res ? mapReply(res.status, res.body, features) : NETWORK;
}

// ---- /history/place ----

/**
 * `POST /history/place {place: "L0001"}`: the research always answers
 * `403 history.link` (its terminal says the estimate and asks), so the
 * refusal with `link` is the expected answer; ok only from a research that
 * says `history.place.direct`.
 */
export function placeReply(status: number, body: unknown, features: readonly string[] | null | undefined, check: LinkCheck): HistoryWriteResult {
    if (status >= 200 && status < 300) return deleteReply(status, body, features);
    return historyWriteRefusal(status, body, features, check);
}

export async function postBridgePlace(base: string, place: string, features: readonly string[] | null | undefined,
    check: Omit<LinkCheck, 'place'>): Promise<HistoryWriteResult> {
    if (!HISTORY_PLACE_ID_RE.test(place)) return { ...NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/history/place', { place });
    return res ? placeReply(res.status, res.body, features, { ...check, place }) : NETWORK;
}

// ---- /history/plan (spec 171 §4, V2) ----

/**
 * `POST /history/plan` (`history.plan`): a region's search (`what: "gaps"`: its years without events), or a place's
 * own history (`place`: its record "L0001"); `first` — ahead of the other tasks; `redo` — a done one searched again
 * (what was found stays).
 */
export type HistoryPlanBody = ({ region: string; what?: 'gaps' } | { place: string }) & { first?: true; redo?: true };

/** V2's answer: the task as the queue has it (with `history`), and whether it was raised now (false: it lived already). */
export interface HistoryPlanOk {
    region?: string;
    place?: string;
    /** The task (null: not said in a shape the app knows). */
    task: LiveQueueItem | null;
    planned: boolean;
}

export function planReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    check?: LinkCheck, of: 'place' | 'region' = 'region'): HistoryWriteResult<HistoryPlanOk> {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...NETWORK, code: 'unknown', status };
        const region = typeof r.region === 'string' && HISTORY_REGION_RE.test(r.region) ? r.region : undefined;
        const place = typeof r.place === 'string' && HISTORY_PLACE_ID_RE.test(r.place) ? r.place : undefined;
        const task = sanitizeQueue([r.task], true, true, 1, true)[0] ?? null;
        return { ok: true, ...headsOf(r), ...(region ? { region } : {}), ...(place ? { place } : {}), task, planned: r.planned !== false };
    }
    return historyWriteRefusal(status, body, features, check, of);
}

/** The body as it goes, or null (no valid region or place). */
export function planRequestBody(body: HistoryPlanBody): HistoryPlanBody | null {
    const extra = { ...(body.first ? { first: true as const } : {}), ...(body.redo ? { redo: true as const } : {}) };
    if ('region' in body) return HISTORY_REGION_RE.test(body.region) ? { region: body.region, ...(body.what === 'gaps' ? { what: 'gaps' as const } : {}), ...extra } : null;
    return HISTORY_PLACE_ID_RE.test(body.place) ? { place: body.place, ...extra } : null;
}

/**
 * Plan a region's or a place's search in the research's queue (the agent's work there, no terminal). `check`: the
 * links of a refusal (`history.off` names its switch: `regions` for a region, `placeHistory` for a place).
 */
export async function postBridgePlan(base: string, body: HistoryPlanBody, features: readonly string[] | null | undefined,
    check?: Omit<LinkCheck, 'place' | 'experiment'>): Promise<HistoryWriteResult<HistoryPlanOk>> {
    const send = planRequestBody(body);
    if (!send) return { ...NETWORK, code: 'invalid' };
    const of = 'place' in send ? 'place' : 'region';
    const res = await postWriteTimed(base, '/history/plan', send);
    if (res === 'timeout') return { ...NETWORK, code: 'timeout' };
    return res ? planReply(res.status, res.body, features,
        check ? { ...check, experiment: of === 'place' ? 'placeHistory' : 'regions' } : undefined, of) : NETWORK;
}

// ---- /experiments {historyMode} | {historyPlaces: true} (spec 171 §5, V4) ----

/** What `POST /experiments` sets besides switching off: the way of searching, or the places' history by itself on. */
export type HistoryExperimentsBody = { historyMode: HistoryMode } | { historyPlaces: boolean };

export interface HistoryExperimentsOk {
    /** The value now, as the research said it (absent: not said). */
    historyMode?: HistoryMode;
    historyPlaces?: boolean;
}

export function experimentsSetReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    check?: LinkCheck): HistoryWriteResult<HistoryExperimentsOk> {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...NETWORK, code: 'unknown', status };
        const ex = asRecord(r.experiments) ?? {};
        return {
            ok: true, ...headsOf(r),
            ...(ex.historyMode === 'auto' || ex.historyMode === 'planned' ? { historyMode: ex.historyMode } : {}),
            ...(typeof ex.historyPlaces === 'boolean' ? { historyPlaces: ex.historyPlaces } : {}),
        };
    }
    return historyWriteRefusal(status, body, features, check);
}

/**
 * Set how the research searches history (`experiments.historyMode`: both ways), or turn the places' own history on by
 * itself (`experiments.historyPlaces.on`; 409 history.off with the places' switch `link` when their history is off),
 * or off again (`{historyPlaces: false}`, the bridge's switch-off since before the feature).
 */
export async function postBridgeExperiments(base: string, body: HistoryExperimentsBody, features: readonly string[] | null | undefined,
    check?: Omit<LinkCheck, 'place' | 'experiment'>): Promise<HistoryWriteResult<HistoryExperimentsOk>> {
    let send: HistoryExperimentsBody;
    if ('historyMode' in body) {
        if (body.historyMode !== 'auto' && body.historyMode !== 'planned') return { ...NETWORK, code: 'invalid' };
        send = { historyMode: body.historyMode };
    } else if (typeof body.historyPlaces === 'boolean') send = { historyPlaces: body.historyPlaces };
    else return { ...NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/experiments', send);
    return res ? experimentsSetReply(res.status, res.body, features, check ? { ...check, experiment: 'placeHistory' } : undefined) : NETWORK;
}

// ---- /stories ----

export function storiesReply(status: number, body: unknown, features: readonly string[] | null | undefined, check?: LinkCheck): HistoryWriteResult {
    if (status >= 200 && status < 300) return deleteReply(status, body, features);
    return historyWriteRefusal(status, body, features, check);
}

/** History in stories on or off (`409 history.off` for on when the research does not search: `link` switches it on). */
export async function postBridgeStories(base: string, history: boolean, features: readonly string[] | null | undefined,
    check?: LinkCheck): Promise<HistoryWriteResult> {
    const res = await postWrite(base, '/stories', { history });
    return res ? storiesReply(res.status, res.body, features, check) : NETWORK;
}

// ==================== WHO DECIDES HYPOTHESES (spec 060) ====================

/**
 * Why `POST /hypotheses {decide}` did not go:
 * - `link`: 403 `hypotheses.link` — the research confirms the choice in its terminal (`link`, the agent);
 * - `archive`: 409 `hypotheses.archive`; `invalid`: 400; `busy`: 503 research.busy;
 * - `held`: sealed elsewhere / not downloaded / disk full; `network`: no answer; `unknown`: anything else.
 */
export type HypothesesDecideError = 'link' | 'archive' | 'invalid' | 'busy' | 'held' | 'network' | 'unknown';

export type HypothesesDecideResult =
    | { ok: true; decide?: ResearchHypothesesDecide }
    | { ok: false; code: HypothesesDecideError; status: number; reason: string; bridgeCode: string; link?: string; held?: ResearchWriteHeld };

/**
 * The research's `hypotheses` link when it is the one the app would build for this tree (the same scheme
 * and tree, `decide` one of the fixed values, nothing else); rebuilt from those parameters, else null.
 */
function saidHypothesesLink(said: string, tree: string, scheme?: string): string | null {
    const m = /^([a-z0-9-]+):\/\/hypotheses\?([^#]*)$/.exec(said);
    if (!m) return null;
    const q = new URLSearchParams(m[2]);
    if ([...q.keys()].sort().join() !== 'decide,tree' || q.get('tree') !== tree) return null;
    const decide = q.get('decide');
    if (decide !== 'person' && decide !== 'agent') return null;
    const built = researchSchemeUrl('hypotheses', { tree, decide }, scheme);
    return built && built.startsWith(`${m[1]}://`) ? built : null;
}

/** The reply to `POST /hypotheses {decide}`, typed (`check`: the tree and scheme its link is checked for). */
export function hypothesesDecideReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    sent: ResearchHypothesesDecide, check: { tree: string; scheme?: string }): HypothesesDecideResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        return { ok: true, ...(r.decide === 'agent' || r.decide === 'person' ? { decide: r.decide } : {}) };
    }
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const out = (c: HypothesesDecideError, extra: { link?: string; held?: ResearchWriteHeld } = {}): HypothesesDecideResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    if (status === 403 && code === 'hypotheses.link') {
        const params = asRecord(r.params);
        const said = typeof r.link === 'string' ? r.link : typeof params?.link === 'string' ? params.link : '';
        const url = (said && saidHypothesesLink(said, check.tree, check.scheme))
            || researchSchemeUrl('hypotheses', { tree: check.tree, decide: sent }, check.scheme) || '';
        return out('link', url ? { link: url } : {});
    }
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 409 && code === 'hypotheses.archive') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    return out('unknown');
}

/**
 * Who decides the research's hypotheses: `person` is written at once; `agent` with `confirmed` (`decide.app`: the app
 * said what it means and a person agreed), else the research confirms it in its terminal (403 `hypotheses.link` with
 * its link, possible with `confirmed` too) — nothing written then.
 */
export async function postBridgeHypotheses(base: string, decide: ResearchHypothesesDecide, features: readonly string[] | null | undefined,
    check: { tree: string; scheme?: string }, confirmed = false): Promise<HypothesesDecideResult> {
    const res = await postWrite(base, '/hypotheses', { decide, ...(confirmed && decide === 'agent' ? { confirmed: true } : {}) });
    return res ? hypothesesDecideReply(res.status, res.body, features, decide, check) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== TASK FROM A NEW READING (spec 059 §4) ====================

/**
 * Why `POST /sourceTask {sourceTask}` did not go: `archive` 409 `sourceTask.archive`; `invalid` 400;
 * `busy` 503 research.busy; `held` sealed elsewhere / not downloaded / disk full; `network` no answer; `unknown` anything else.
 */
export type ReadTaskSettingError = 'archive' | 'invalid' | 'busy' | 'held' | 'network' | 'unknown';

export type ReadTaskSettingResult =
    | { ok: true; value?: ReadTaskSetting }
    | { ok: false; code: ReadTaskSettingError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** The reply to `POST /sourceTask`, typed: the value the research says it keeps now. */
export function readTaskSettingReply(status: number, body: unknown, features: readonly string[] | null | undefined): ReadTaskSettingResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        const value = sanitizeTaskSetting(r[READ_TASK_NAMES.settingValue]);
        return { ok: true, ...(value ? { value } : {}) };
    }
    const reason = bridgeSentence(body);
    // The research's codes of this route are camelCase (`sourceTask.archive`).
    const code = typeof r.code === 'string' && /^[A-Za-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const out = (c: ReadTaskSettingError, extra: { held?: ResearchWriteHeld } = {}): ReadTaskSettingResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 409 && code === 'sourceTask.archive') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    return out('unknown');
}

/** The research's setting "Task from a new reading": written at once (`tree`: the research's tree, kept for the log). */
export async function postBridgeReadTask(base: string, value: ReadTaskSetting, features: readonly string[] | null | undefined,
    _check: { tree: string }): Promise<ReadTaskSettingResult> {
    const res = await postWrite(base, READ_TASK_SETTING_PATH, readTaskSettingBody(value));
    return res ? readTaskSettingReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== BOOKS (spec 105 §4) ====================

/** One setting of the books written at once: a number of tasks, the downloaded book first, or back to the default. */
export type BooksSettingBody = { minTasks: number | 'default' } | { sameBook: 'yes' | 'no' | 'default' };

/**
 * Why `POST /books` did not go: `archive` 409 directions.archive (the tree became an archive); `invalid` 400
 * books.body; `busy` 503 research.busy; `locked` 423; `held` sealed elsewhere / not downloaded / disk full;
 * `full` 507 without the feature of a held write; `network` no answer; `unknown` anything else (500 books.failed).
 */
export type BooksSettingError = 'archive' | 'invalid' | 'busy' | 'locked' | 'held' | 'full' | 'network' | 'unknown';

export type BooksSettingResult =
    | { ok: true; settings?: LiveBooksSettings }
    | { ok: false; code: BooksSettingError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** The reply to `POST /books`, typed: the settings the research keeps now. */
export function booksSettingReply(status: number, body: unknown, features: readonly string[] | null | undefined): BooksSettingResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        const settings = sanitizeBooksSettings(asRecord(r.books)?.settings);
        return { ok: true, ...(settings ? { settings } : {}) };
    }
    const reason = bridgeSentence(body);
    const code = typeof r.code === 'string' && /^[A-Za-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const out = (c: BooksSettingError, extra: { held?: ResearchWriteHeld } = {}): BooksSettingResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 409 && (code === 'directions.archive' || code === 'books.archive')) return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

/** A setting of the books (`POST <token>/books`), written at once; the reply carries the settings kept now. */
export async function postBridgeBooks(base: string, body: BooksSettingBody, features: readonly string[] | null | undefined): Promise<BooksSettingResult> {
    const res = await postWrite(base, '/books', body);
    return res ? booksSettingReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== THE WHOLE BOOK OF AN ARCHIVE (spec 105 K6.2, K6.4) ====================

/** The person's word on an archive's whole book: it is there for them, it is not, or as the archive's terms say. */
export type WholeHave = boolean | 'default';

/**
 * Why `POST /books/whole` or `/books/fix` did not go: `gone` 404 books.whole.archive (no such archive any more) or
 * 409 books.whole.none (strom's list says no whole book of it); `archive` 409 directions.archive (the tree became an
 * archive); `changed` 409 books.fix.changed (the tasks changed since the preview: preview again, `stamp` the new
 * one); `none` 409 books.fix.none (nothing to set right); `invalid` 400; `busy` 503 research.busy; `locked` 423;
 * `held` sealed elsewhere / not downloaded / disk full; `full` 507; `network` no answer; `unknown` anything else.
 */
export type WholeWriteError = 'gone' | 'archive' | 'changed' | 'none' | 'invalid' | 'busy' | 'locked' | 'held' | 'full' | 'network' | 'unknown';

export type WholeWriteRefusal = { ok: false; code: WholeWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld; stamp?: string };

export type WholeSetResult =
    | { ok: true; archive: LiveWholeArchive | null; changed: boolean; fix: number; head: string; parent: string }
    | WholeWriteRefusal;

/** One task the fix sets right (the research's words now and after, in the research's language). */
export interface WholeFixChange {
    task: string;
    book: string;
    to: 'whole' | 'images';
    by: 'words' | 'undo';
    images?: string;
    was: string;
    text: string;
}

/** A task the fix leaves as it is (its words want the whole book, it waits for no images: strom does not know which). */
export interface WholeFixLeft { task: string; book: string; why: string }

export interface WholeFixPreview {
    archive: string;
    have: boolean;
    stamp: string;
    changes: WholeFixChange[];
    left: WholeFixLeft[];
    undoable: string[];
}

export type WholeFixPreviewResult = { ok: true; preview: WholeFixPreview } | WholeWriteRefusal;
export type WholeFixApplyResult = { ok: true; done: string[]; changes: WholeFixChange[]; head: string; parent: string } | WholeWriteRefusal;
export type WholeFixUndoResult = { ok: true; undone: string[]; changed: string[]; head: string; parent: string } | WholeWriteRefusal;

/** Most tasks of a preview kept (the rest is not shown; the research sets them right all the same). */
const MAX_FIX_TASKS = 500;

function wholeRefusal(status: number, body: unknown, features: readonly string[] | null | undefined): WholeWriteRefusal {
    const r = asRecord(body) ?? {};
    const reason = bridgeSentence(body);
    const code = typeof r.code === 'string' && /^[A-Za-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const out = (c: WholeWriteError, extra: { held?: ResearchWriteHeld; stamp?: string } = {}): WholeWriteRefusal =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (code === 'books.whole.archive' || code === 'books.whole.none' || status === 404) return out('gone');
    if (code === 'directions.archive') return out('archive');
    if (code === 'books.fix.changed') {
        const stamp = cleanText(r.stamp, 200);
        return out('changed', stamp ? { stamp } : {});
    }
    if (code === 'books.fix.none') return out('none');
    if (status === 400) return out('invalid');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

const NO_ANSWER: WholeWriteRefusal = { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };

const headOf = (v: unknown): string => isResearchHead(v) ? v as string : '';

/** The reply to `POST /books/whole`, typed. */
export function wholeSetReply(status: number, body: unknown, features: readonly string[] | null | undefined): WholeSetResult {
    if (status < 200 || status >= 300) return wholeRefusal(status, body, features);
    const r = asRecord(body) ?? {};
    return {
        ok: true, archive: sanitizeWholeArchive(r.archive), changed: r.changed === true,
        fix: typeof r.fix === 'number' && Number.isFinite(r.fix) && r.fix > 0 ? Math.floor(r.fix) : 0, head: headOf(r.head), parent: headOf(r.parent),
    };
}

/**
 * The person's word on an archive's whole book (`POST <token>/books/whole {archive, have}`, exactly these keys):
 * for every book of the archive on this computer. Only from the app's own control, the person's click.
 */
export async function postBridgeBooksWhole(base: string, archive: string, have: WholeHave, features: readonly string[] | null | undefined): Promise<WholeSetResult> {
    const res = await postWrite(base, '/books/whole', { archive, have });
    return res ? wholeSetReply(res.status, res.body, features) : NO_ANSWER;
}

function fixChange(value: unknown): WholeFixChange | null {
    const r = asRecord(value);
    const task = researchTaskRef(r?.task);
    const book = researchBookRef(r?.book);
    if (!r || !task || !book || (r.to !== 'whole' && r.to !== 'images')) return null;
    const images = cleanText(r.images, 200);
    return {
        task, book, to: r.to, by: r.by === 'undo' ? 'undo' : 'words', ...(images ? { images } : {}),
        was: cleanText(r.was, 2000), text: cleanText(r.text, 2000),
    };
}

function fixLeft(value: unknown): WholeFixLeft | null {
    const r = asRecord(value);
    const task = researchTaskRef(r?.task);
    const book = researchBookRef(r?.book);
    if (!r || !task || !book) return null;
    return { task, book, why: cleanText(r.why, 40) || 'images-unknown' };
}

function listOf<T>(value: unknown, one: (v: unknown) => T | null): T[] {
    const out: T[] = [];
    for (const raw of Array.isArray(value) ? value : []) {
        if (out.length >= MAX_FIX_TASKS) break;
        const x = one(raw);
        if (x) out.push(x);
    }
    return out;
}

const tasksOf = (value: unknown): string[] => [...new Set(listOf(value, researchTaskRef))];

/** The reply to `POST /books/fix {do: preview}`, typed (nothing written). */
export function wholeFixPreviewReply(status: number, body: unknown, features: readonly string[] | null | undefined): WholeFixPreviewResult {
    if (status < 200 || status >= 300) return wholeRefusal(status, body, features);
    const r = asRecord(body) ?? {};
    const stamp = cleanText(r.stamp, 200);
    if (!stamp) return { ...NO_ANSWER, code: 'unknown', status };
    return {
        ok: true,
        preview: {
            archive: cleanText(r.archive, 253), have: r.have === true, stamp,
            changes: listOf(r.changes, fixChange), left: listOf(r.left, fixLeft), undoable: tasksOf(r.undoable),
        },
    };
}

/** The reply to `POST /books/fix {do: apply}`, typed. */
export function wholeFixApplyReply(status: number, body: unknown, features: readonly string[] | null | undefined): WholeFixApplyResult {
    if (status < 200 || status >= 300) return wholeRefusal(status, body, features);
    const r = asRecord(body) ?? {};
    // `done` are the tasks set right (their ids; a change object counts by its task), `changes` what changed.
    const done = tasksOf(Array.isArray(r.done) ? r.done.map(d => typeof d === 'string' ? d : asRecord(d)?.task) : []);
    return { ok: true, done, changes: listOf(r.changes, fixChange), head: headOf(r.head), parent: headOf(r.parent) };
}

/** The reply to `POST /books/fix {do: undo}`, typed. */
export function wholeFixUndoReply(status: number, body: unknown, features: readonly string[] | null | undefined): WholeFixUndoResult {
    if (status < 200 || status >= 300) return wholeRefusal(status, body, features);
    const r = asRecord(body) ?? {};
    return { ok: true, undone: tasksOf(r.undone), changed: tasksOf(r.changed), head: headOf(r.head), parent: headOf(r.parent) };
}

/** What setting the archive's tasks right would change (`POST /books/fix {archive, do: preview}`); nothing is written. */
export async function postBridgeBooksFixPreview(base: string, archive: string, features: readonly string[] | null | undefined): Promise<WholeFixPreviewResult> {
    const res = await postWrite(base, '/books/fix', { archive, do: 'preview' });
    return res ? wholeFixPreviewReply(res.status, res.body, features) : NO_ANSWER;
}

/** The archive's tasks set right as the preview showed them (`{do: apply, stamp}`); only the person's confirmation sends it. */
export async function postBridgeBooksFixApply(base: string, archive: string, stamp: string, features: readonly string[] | null | undefined): Promise<WholeFixApplyResult> {
    const res = await postWrite(base, '/books/fix', { archive, do: 'apply', stamp });
    return res ? wholeFixApplyReply(res.status, res.body, features) : NO_ANSWER;
}

/** The archive's tasks set right before put back as they were (`{do: undo}`); those changed since stay. */
export async function postBridgeBooksFixUndo(base: string, archive: string, features: readonly string[] | null | undefined): Promise<WholeFixUndoResult> {
    const res = await postWrite(base, '/books/fix', { archive, do: 'undo' });
    return res ? wholeFixUndoReply(res.status, res.body, features) : NO_ANSWER;
}

// ==================== CENSUS RECORDS (spec 106) ====================

/**
 * Why `POST /census {on}` did not go: `invalid` 400 census.body; `archive` 409 census.archive (an archive, or a
 * research waiting for its agent); `held` sealed elsewhere / not downloaded / disk full (each with its feature);
 * `full` 507 without the feature of a held write; `locked` 423 (written by a newer tree); `busy` 503 research.busy;
 * `network` no answer; `unknown` anything else (500 census.failed: the bridge's sentence, if any, in `reason`).
 */
export type CensusWriteError = 'archive' | 'invalid' | 'busy' | 'locked' | 'held' | 'full' | 'network' | 'unknown';

export type CensusWriteResult =
    | { ok: true; census: LiveCensus | null; head: string; parent: string }
    | { ok: false; code: CensusWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** The reply to `POST /census`, typed: the state the research keeps now (null: not said validly) and its commit. */
export function censusReply(status: number, body: unknown, features: readonly string[] | null | undefined): CensusWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) return { ok: true, census: sanitizeCensus(r.census), ...headsOf(body) };
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const out = (c: CensusWriteError, extra: { held?: ResearchWriteHeld } = {}): CensusWriteResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 409 && code === 'census.archive') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

/** Census records on or off for this research (`POST <token>/census {"on": bool}`), written at once, no terminal. */
export async function postBridgeCensus(base: string, on: boolean, features: readonly string[] | null | undefined): Promise<CensusWriteResult> {
    const res = await postWrite(base, '/census', { on });
    return res ? censusReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== SORTING OF BATCHES (spec 130) ====================

/**
 * Why `POST /intake {auto}` did not go: `invalid` 400 intake.body; `archive` 409 intake.archive (an archive, or a
 * research waiting for its agent); `held` sealed elsewhere / not downloaded / disk full (each with its feature);
 * `full` 507 without the feature of a held write; `locked` 423; `busy` 503 research.busy; `network` no answer;
 * `unknown` anything else (500 intake.failed: the bridge's sentence, if any, in `reason`).
 */
export type IntakeWriteError = CensusWriteError;

export type IntakeWriteResult =
    | { ok: true; intake: LiveIntakeSetting | null; head: string; parent: string }
    | { ok: false; code: IntakeWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/** The reply to `POST /intake`, typed: the setting the research keeps now (null: not said validly) and its commit. */
export function intakeReply(status: number, body: unknown, features: readonly string[] | null | undefined): IntakeWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) return { ok: true, intake: sanitizeIntakeSetting(r.intake), ...headsOf(body) };
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const out = (c: IntakeWriteError, extra: { held?: ResearchWriteHeld } = {}): IntakeWriteResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 409 && code === 'intake.archive') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

/** Batches sorted by the agent by themselves, or not (`POST <token>/intake {"auto": bool}`), written at once, no terminal. */
export async function postBridgeIntake(base: string, auto: boolean, features: readonly string[] | null | undefined): Promise<IntakeWriteResult> {
    const res = await postWrite(base, '/intake', { auto });
    return res ? intakeReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== FRAMES PROPOSED WHEN SORTING PHOTOS (spec 188 §9) ====================

export type RegionsAutoWriteResult =
    | { ok: true; regions: LiveRegionsSetting | null; head: string; parent: string }
    | { ok: false; code: IntakeWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld };

/**
 * The reply to `POST /settings/regions`, typed as `POST /intake`'s: the setting the research keeps now (null: not
 * said validly) and its commit; `archive` for a research without its agent (409 `*.archive`, 403 `task.agent`).
 */
export function regionsAutoReply(status: number, body: unknown, features: readonly string[] | null | undefined): RegionsAutoWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) return { ok: true, regions: sanitizeRegionsSetting(r.regions), ...headsOf(body) };
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const out = (c: IntakeWriteError, extra: { held?: ResearchWriteHeld } = {}): RegionsAutoWriteResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if ((status === 409 && code.endsWith('.archive')) || code === 'task.agent') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

/** Frames proposed by the agent when photos are sorted, or not (`POST <token>/settings/regions {"auto": bool}`), at once, no terminal. */
export async function postBridgeRegionsAuto(base: string, auto: boolean, features: readonly string[] | null | undefined): Promise<RegionsAutoWriteResult> {
    const res = await postWrite(base, '/settings/regions', { auto });
    return res ? regionsAutoReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== MORE QUESTIONS IN ONE READING (spec 212) ====================

export type ReadTogetherWriteResult =
    | { ok: true; readTogether: LiveReadTogether | null; head: string; parent: string }
    | Extract<RegionsAutoWriteResult, { ok: false }>;

/** The reply to `POST /settings/read-together`: the setting kept now (null: not said validly); its refusals as `/settings/regions`'s. */
export function readTogetherReply(status: number, body: unknown, features: readonly string[] | null | undefined): ReadTogetherWriteResult {
    const r = regionsAutoReply(status, body, features);
    return r.ok ? { ok: true, readTogether: sanitizeReadTogether(asRecord(body)?.readTogether), head: r.head, parent: r.parent } : r;
}

/** Questions of other waiting tasks asked in one reading, or not (`POST <token>/settings/read-together {"on": bool}`), at once, no terminal. */
export async function postBridgeReadTogether(base: string, on: boolean, features: readonly string[] | null | undefined): Promise<ReadTogetherWriteResult> {
    const res = await postWrite(base, '/settings/read-together', { on });
    return res ? readTogetherReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== SORTING WITHOUT ASKING (spec 102 U8) ====================

/**
 * Why `POST /settings/sort {confirm}` did not go: `raise` 403 sort.raise (`no` is the person's in the research's
 * terminal: `command`, when it looks like one); `invalid` 400 sort.body; `archive` 409 sort.archive (an archive, or
 * a research waiting for its agent); the rest as `POST /intake` (500 sort.failed: `unknown` with the bridge's sentence).
 */
export type SortConfirmWriteError = IntakeWriteError | 'raise';

/**
 * Who a refused raise to `no` came from (spec 123 P2): `device` a device of the research's gateway (switching on goes
 * only on the research's computer), `browser` not the app's page in a browser (the terminal's command then).
 */
export type ConfirmRaiseReason = 'device' | 'browser';

export type SortConfirmWriteResult =
    | { ok: true; sort: LiveSortSetting | null; head: string; parent: string }
    | {
        ok: false; code: SortConfirmWriteError; status: number; reason: string; bridgeCode: string; held?: ResearchWriteHeld; command?: string;
        raiseReason?: ConfirmRaiseReason;
    };

/** A 403 `*.raise`'s extras: the terminal's command (only when it looks like one of the research's) and who it came from. */
function raiseExtras(r: Record<string, unknown>): { command?: string; raiseReason?: ConfirmRaiseReason } {
    const command = cleanText(r.command, 120);
    return {
        ...(/^strom [A-Za-z0-9 ._=-]{1,100}$/.test(command) ? { command } : {}),
        ...(r.reason === 'device' || r.reason === 'browser' ? { raiseReason: r.reason } : {}),
    };
}

/** The reply to `POST /settings/sort`, typed: the setting the research keeps now (null: not said validly) and its commit. */
export function sortConfirmReply(status: number, body: unknown, features: readonly string[] | null | undefined): SortConfirmWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) return { ok: true, sort: sanitizeSortSetting(r.sort), ...headsOf(body) };
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const out = (c: SortConfirmWriteError, extra: { held?: ResearchWriteHeld; command?: string; raiseReason?: ConfirmRaiseReason } = {}): SortConfirmWriteResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    if (status === 403 && code === 'sort.raise') return out('raise', raiseExtras(r));
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 409 && code === 'sort.archive') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 507 || code === 'disk.full') return out('full');
    return out('unknown');
}

/**
 * Sort with the agent without asking for the cost, or asking again (`POST <token>/settings/sort {"confirm": …}`),
 * no terminal. `ask` is written from anywhere; `no` only with `sort.confirm.app` from the app's page on the research's
 * computer (spec 123 P2), else 403 `sort.raise` with the terminal's command and `reason`.
 */
export async function postBridgeSortConfirm(base: string, confirm: SortConfirm, features: readonly string[] | null | undefined): Promise<SortConfirmWriteResult> {
    const res = await postWrite(base, '/settings/sort', { confirm });
    return res ? sortConfirmReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== STARTING THE AGENT WITHOUT CONFIRMING (spec 123 P2) ====================

/**
 * Why `POST /settings/run {confirm}` did not go: `raise` 403 run.raise (with `command` and `reason`); `invalid` 400
 * run.body; `archive` 409 run.archive (an archive, or a research waiting for its agent); `busy` 503 research.busy;
 * `network` no answer; `unknown` anything else (403 app.only, 500 run.failed: the bridge's sentence in `reason`).
 */
export type RunConfirmWriteError = 'raise' | 'invalid' | 'archive' | 'busy' | 'network' | 'unknown';

/** The computer's setting written: no commit (the user's config, not the tree), so no `head`. */
export type RunConfirmWriteResult =
    | { ok: true; confirm: SortConfirm | null }
    | { ok: false; code: RunConfirmWriteError; status: number; reason: string; bridgeCode: string; command?: string; raiseReason?: ConfirmRaiseReason };

/** The reply to `POST /settings/run`, typed: the value the computer keeps now (null: not said validly). */
export function runConfirmReply(status: number, body: unknown, _features?: readonly string[] | null): RunConfirmWriteResult {
    const r = asRecord(body) ?? {};
    if (status >= 200 && status < 300) {
        const run = asRecord(r.run);
        return { ok: true, confirm: run?.confirm === 'ask' || run?.confirm === 'no' ? run.confirm : null };
    }
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const out = (c: RunConfirmWriteError, extra: { command?: string; raiseReason?: ConfirmRaiseReason } = {}): RunConfirmWriteResult =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    if (status === 403 && code === 'run.raise') return out('raise', raiseExtras(r));
    if (status === 400) return out('invalid');
    if (status === 409 && code === 'run.archive') return out('archive');
    if (status === 503 || code === 'research.busy' || code === 'busy') return out('busy');
    return out('unknown');
}

/**
 * The app's actions that start the agent ask in the research's terminal first (`ask`) or start at once (`no`), for
 * all researches of the computer (`POST <token>/settings/run {"confirm": …}`), no terminal.
 */
export async function postBridgeRunConfirm(base: string, confirm: SortConfirm, features: readonly string[] | null | undefined): Promise<RunConfirmWriteResult> {
    const res = await postWrite(base, '/settings/run', { confirm });
    return res ? runConfirmReply(res.status, res.body, features) : { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };
}

// ==================== KINDS OF EVENTS (spec 035) ====================

/** Whose value `POST /history/kinds` writes: this research's own (`tree`) or the default of the computer's researches. */
export type HistoryKindsScope = 'tree' | 'default';

/** The body of `POST /history/kinds`: the kinds to search, or drop the research's own value (`inherit`). */
export type HistoryKindsBody =
    | { kinds: HistoryKind[]; scope: HistoryKindsScope }
    | { scope: 'tree'; inherit: true };

/** The kinds searched as the research says them after a write. */
export interface HistoryKindsState {
    kinds: HistoryKind[];
    kindsOwn: boolean;
    kindsDefault: HistoryKind[];
}

/**
 * Why a write of the kinds or of an alignment did not go:
 * - `link`: 403 `*.link` — the research's terminal decides (`link`; adding kinds, searching the added ones);
 * - `changed`: 409 history.align.changed — the preview changed (`preview`: as it is now);
 * - `invalid`: 400 (the app's fault); `gone` / `undone`: 404 history.align.undo / 409 history.align.undone;
 * - `archive`: 409 history.archive; `busy`: 503 research.busy; `held`: sealed elsewhere / not downloaded / disk full;
 * - `failed`: 500 history.kinds.failed / history.align.failed; `network`: no answer; `unknown`: anything else.
 */
export type HistoryKindsError = 'link' | 'changed' | 'invalid' | 'gone' | 'undone' | 'archive' | 'busy' | 'held' | 'failed' | 'network' | 'timeout' | 'unknown';

export interface HistoryKindsRefusal {
    ok: false;
    code: HistoryKindsError;
    status: number;
    /** The bridge's own sentence ('' none). */
    reason: string;
    bridgeCode: string;
    /** `link`: the link to offer — the research's own only when it is one the app would build. */
    link?: string;
    /** `link` of `POST /history/kinds`: the kinds the change would add. */
    added?: HistoryKind[];
    /** `changed`: the preview as it is now. */
    preview?: HistoryAlignPreview;
    held?: ResearchWriteHeld;
}

const KINDS_NETWORK: HistoryKindsRefusal = { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '' };

/** The value of `history.kinds` for a list of kinds (`all`, `none` or the kinds). */
export function historyKindsValue(kinds: readonly HistoryKind[]): string {
    const set = new Set(kinds);
    const list = HISTORY_KINDS.filter(k => set.has(k));
    if (!list.length) return 'none';
    return list.length === HISTORY_KINDS.length ? 'all' : list.join(',');
}

/** The `history-kinds` link the app would build for a body. */
export function historyKindsLink(body: HistoryKindsBody, tree: string, scheme?: string): string | null {
    return 'inherit' in body
        ? researchSchemeUrl('history-kinds', { tree, kindsScope: 'tree', inherit: true }, scheme)
        : researchSchemeUrl('history-kinds', { tree, kindsScope: body.scope, kinds: historyKindsValue(body.kinds) }, scheme);
}

/**
 * The research's `history-kinds` link when it says what the app would say for this tree: the same scheme
 * and tree, a fixed scope and kinds from the fixed list (any value shape, `all,-law`; any order of the
 * kinds) or inherit — its parameters compared, not the text, as the research writes them in its own order
 * (`tree, kinds|inherit, scope`) and reads them in any. Returned as the app builds it from those
 * parameters (nothing else of the text goes on); else null.
 */
function saidKindsLink(said: string, tree: string, scheme?: string): string | null {
    const m = /^([a-z0-9-]+):\/\/history-kinds\?([^#]*)$/.exec(said);
    if (!m) return null;
    const q = new URLSearchParams(m[2]);
    const keys = [...q.keys()];
    const inherit = q.has('inherit');
    const want = inherit ? ['inherit', 'scope', 'tree'] : ['kinds', 'scope', 'tree'];
    // Each parameter once, nothing else.
    if (keys.length !== want.length || [...keys].sort().join() !== want.join()) return null;
    const scope = q.get('scope');
    if (q.get('tree') !== tree || (scope !== 'tree' && scope !== 'default')) return null;
    if (inherit && q.get('inherit') !== '1') return null;
    const built = inherit
        ? researchSchemeUrl('history-kinds', { tree, kindsScope: scope, inherit: true }, scheme)
        : researchSchemeUrl('history-kinds', { tree, kindsScope: scope, kinds: q.get('kinds') ?? '' }, scheme);
    return built && built.startsWith(`${m[1]}://`) ? built : null;
}

function kindsRefusal(status: number, body: unknown, features: readonly string[] | null | undefined,
    link?: { said: (s: string) => string | null; own: string | null }): HistoryKindsRefusal {
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    const r = asRecord(body) ?? {};
    const out = (c: HistoryKindsError, extra: Partial<HistoryKindsRefusal> = {}): HistoryKindsRefusal =>
        ({ ok: false, code: c, status, reason, bridgeCode: code, ...extra });
    if (status === 403 && (code === 'history.kinds.link' || code === 'history.align.link')) {
        const said = typeof r.link === 'string' ? r.link : '';
        const url = (said && link?.said(said)) || link?.own || '';
        const added = parseHistoryKindList(r.added);
        return out('link', { ...(url ? { link: url } : {}), ...(added?.length ? { added } : {}) });
    }
    if (status === 409 && code === 'history.align.changed') {
        const preview = parseHistoryAlignPreview(r.preview);
        return out('changed', preview ? { preview } : {});
    }
    const held = writeHeldOfRefusal(code, r.error, features, r.params);
    if (held) return out('held', { held });
    if (status === 400) return out('invalid');
    if (status === 404 && code === 'history.align.undo') return out('gone');
    if (status === 409 && code === 'history.align.undone') return out('undone');
    if (status === 409 && code === 'history.archive') return out('archive');
    if (status === 503 || code === 'research.busy') return out('busy');
    if (status === 500 && (code === 'history.kinds.failed' || code === 'history.align.failed')) return out('failed');
    if (status >= 500) return out('failed');
    return out('unknown');
}

export type HistoryKindsResult =
    | { ok: true; head: string; parent: string; state?: HistoryKindsState; alignSuggested: boolean }
    | HistoryKindsRefusal;

/** The reply to `POST /history/kinds`, typed (`check`: the tree and scheme the links are checked for). */
export function historyKindsReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    sent: HistoryKindsBody, check: { tree: string; scheme?: string }): HistoryKindsResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...KINDS_NETWORK, code: 'unknown', status };
        const ex = asRecord(r.experiments);
        const kinds = ex ? parseHistoryKindList(ex.kinds) : null;
        const def = ex ? parseHistoryKindList(ex.kindsDefault) : null;
        const state = kinds && def && typeof ex?.kindsOwn === 'boolean' ? { kinds, kindsOwn: ex.kindsOwn, kindsDefault: def } : undefined;
        return { ok: true, ...headsOf(r), ...(state ? { state } : {}), alignSuggested: r.alignSuggested === true };
    }
    return kindsRefusal(status, body, features, {
        said: s => saidKindsLink(s, check.tree, check.scheme),
        own: historyKindsLink(sent, check.tree, check.scheme),
    });
}

/**
 * Change the kinds of events searched. Taking kinds away is written at once;
 * a change that adds one (also `inherit` that would add) is refused with the
 * research terminal's `history-kinds` link (`code: 'link'`) — nothing written.
 */
export async function postHistoryKinds(base: string, body: HistoryKindsBody, features: readonly string[] | null | undefined,
    check: { tree: string; scheme?: string }): Promise<HistoryKindsResult> {
    const send = 'inherit' in body
        ? { scope: 'tree', inherit: true }
        : { kinds: HISTORY_KINDS.filter(k => body.kinds.includes(k)), scope: body.scope };
    const res = await postWriteTimed(base, '/history/kinds', send);
    if (res === 'timeout') return { ...KINDS_NETWORK, code: 'timeout' };
    return res ? historyKindsReply(res.status, res.body, features, body, check) : KINDS_NETWORK;
}

export type HistoryAlignPreviewResult =
    | { ok: true; preview: HistoryAlignPreview }
    | { ok: false; code: 'invalid' | 'archive' | 'busy' | 'network' | 'unknown'; status: number; reason: string };

/** The reply to `GET /history/align`, typed. */
export function historyAlignPreviewReply(status: number, body: unknown): HistoryAlignPreviewResult {
    const reason = bridgeSentence(body);
    const code = bridgeCode(body);
    if (status >= 200 && status < 300) {
        const preview = parseHistoryAlignPreview(body);
        return preview ? { ok: true, preview } : { ok: false, code: 'unknown', status, reason };
    }
    if (status === 400) return { ok: false, code: 'invalid', status, reason };
    if (status === 409 && code === 'history.archive') return { ok: false, code: 'archive', status, reason };
    if (status === 503 || code === 'research.busy') return { ok: false, code: 'busy', status, reason };
    return { ok: false, code: 'unknown', status, reason };
}

/** What aligning the events with the kinds searched would do (`kinds`: as if these were searched; nothing is set). */
export async function getHistoryAlign(base: string, kinds?: readonly HistoryKind[], opts: { timeoutMs?: number } = {}): Promise<HistoryAlignPreviewResult> {
    const q = kinds ? `?kinds=${historyKindsValue(kinds)}` : '';
    const res = await request(`${base}/history/align${q}`, { method: 'GET' }, opts.timeoutMs ?? HISTORY_READ_TIMEOUT_MS);
    if (!res) return { ok: false, code: 'network', status: 0, reason: '' };
    return historyAlignPreviewReply(res.status, jsonOf(res.text));
}

/** The research's offer to search the added kinds in its terminal (in a 200 of `POST /history/align`). */
export interface HistoryAlignBackfillLink {
    link: string;
    /** Regions and places to search. */
    n?: number;
    sessions?: number;
    pace?: HistoryAlignPace;
}

export type HistoryAlignResult =
    | { ok: true; head: string; parent: string; done: { hidden: number; shown: number }; undo?: string; backfill?: HistoryAlignBackfillLink }
    | HistoryKindsRefusal;

const countOf = (v: unknown): number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : 0;

/** The reply to `POST /history/align`, typed. */
export function historyAlignReply(status: number, body: unknown, features: readonly string[] | null | undefined,
    check: { tree: string; scheme?: string }): HistoryAlignResult {
    const own = researchSchemeUrl('history-align', { tree: check.tree }, check.scheme);
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...KINDS_NETWORK, code: 'unknown', status };
        const done = asRecord(r.done) ?? {};
        const out: Extract<HistoryAlignResult, { ok: true }> = {
            ok: true, ...headsOf(r), done: { hidden: countOf(done.hidden), shown: countOf(done.shown) },
        };
        if (typeof r.undo === 'string' && HISTORY_ALIGN_UNDO_RE.test(r.undo)) out.undo = r.undo;
        const b = asRecord(r.backfill);
        if (b && own) {
            // Only the app's own link (the research's may add `prune`, which stays the terminal's own option).
            out.backfill = { link: own };
            if (countOf(b.n)) out.backfill.n = countOf(b.n);
            if (countOf(b.sessions)) out.backfill.sessions = countOf(b.sessions);
            if (b.pace === 'sometimes' || b.pace === 'rare' || b.pace === 'idle') out.backfill.pace = b.pace;
        }
        return out;
    }
    return kindsRefusal(status, body, features, { said: s => (s === own ? s : null), own });
}

/**
 * Align the events with the kinds searched: hide the events of kinds not searched and
 * show again those of kinds searched again (`hide`), and with `backfill` get the
 * research terminal's link to search the added kinds (the bridge starts no task).
 */
export async function postHistoryAlign(base: string, plan: string, opts: { hide?: boolean; backfill?: boolean },
    features: readonly string[] | null | undefined, check: { tree: string; scheme?: string }): Promise<HistoryAlignResult> {
    if (!HISTORY_ALIGN_PLAN_RE.test(plan) || (!opts.hide && !opts.backfill)) return { ...KINDS_NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/history/align', {
        plan, ...(opts.hide ? { hide: true } : {}), ...(opts.backfill ? { backfill: true } : {}),
    });
    return res ? historyAlignReply(res.status, res.body, features, check) : KINDS_NETWORK;
}

export type HistoryAlignUndoResult =
    | { ok: true; head: string; parent: string; undone: { shown: number; hidden: number } }
    | HistoryKindsRefusal;

/** The reply to `POST /history/align/undo`, typed. */
export function historyAlignUndoReply(status: number, body: unknown, features: readonly string[] | null | undefined): HistoryAlignUndoResult {
    if (status >= 200 && status < 300) {
        const r = asRecord(body);
        if (!r) return { ...KINDS_NETWORK, code: 'unknown', status };
        const undone = asRecord(r.undone) ?? {};
        return { ok: true, ...headsOf(r), undone: { shown: countOf(undone.shown), hidden: countOf(undone.hidden) } };
    }
    return kindsRefusal(status, body, features);
}

/** Take an alignment back as a whole (its hidings and showings; tasks stay). */
export async function postHistoryAlignUndo(base: string, undo: string, features: readonly string[] | null | undefined): Promise<HistoryAlignUndoResult> {
    if (!HISTORY_ALIGN_UNDO_RE.test(undo)) return { ...KINDS_NETWORK, code: 'invalid' };
    const res = await postWrite(base, '/history/align/undo', { undo });
    return res ? historyAlignUndoReply(res.status, res.body, features) : KINDS_NETWORK;
}
