/**
 * The archives of a research (spec 206; `archives.app` in `/status.features`):
 * where and how the agent gets images from archives' websites. `/status.archives`
 * is the small summary, `GET <token>/archives` the list with every archive's
 * way, reason and choices. This module holds the types, the checks of what the
 * bridge answered, the order and the search, and the last known state for a
 * research that does not run. Reading only (the writes: research-archives-write.ts).
 *
 * What the bridge says is untrusted: a value this version does not know is
 * never read as a permission (an unknown way is `other`, with no choices).
 * A quotation is kept word for word or not at all, never cut.
 */

import { BRIDGE_ANSWER_MS } from './bridge-ask.js';
import { withAppVersion } from './research-link.js';
import { RESEARCH_ARCHIVES_KEY } from './storage-keys.js';

/** `/status.features`: the archives in the app (`/status.archives`, `GET /archives`). */
export const ARCHIVES_FEATURE = 'archives.app';
/** The gateway carries them for a device of the home network (always beside `archives.app`; an older gateway has only that). */
export const ARCHIVES_DEVICE_FEATURE = 'archives.device';

/** The ways a person can choose, from the mildest to the strictest. */
export const ARCHIVE_ROUTES = ['direct', 'slow', 'browser', 'manual'] as const;
export type ArchiveRoute = typeof ARCHIVE_ROUTES[number];
/** What applies now: a way, a full ban, a signed one, the archive's question not answered yet; `other`: unknown to this version. */
export type ArchiveRouteNow = ArchiveRoute | 'none' | 'signed' | 'ask' | 'other';
export type ArchivesCommon = 'auto' | 'ask' | 'manual';
/** The common choice from the mildest to the strictest. */
export const ARCHIVES_COMMON_ORDER: readonly ArchivesCommon[] = ['auto', 'ask', 'manual'];

/** `/status.archives`. `common` null: a value this version does not know. */
export interface LiveArchives {
    total: number;
    used: number;
    common: ArchivesCommon | null;
    commonAffected: number;
    rev: string;
    /** The last question of a signature asked from an app (kept an hour after it ended); absent: none. */
    sign?: LiveArchiveSign;
}

/** The states a signature's question ends in; `waiting`: not answered yet. */
export const ARCHIVE_SIGN_STATES = ['waiting', 'signed', 'declined', 'cancelled', 'timeout', 'not-opened'] as const;
export type ArchiveSignState = typeof ARCHIVE_SIGN_STATES[number];

/** `/status.archives.sign`: a question of a signature in the research's window; `at` is its last change. */
export interface LiveArchiveSign {
    req: string;
    key: string;
    state: ArchiveSignState;
    at: string;
    /** The research's window has shown the question. */
    opened?: true;
    /** With `signed`: how many tasks of a person went back to the agent, over all the researches of the computer. */
    requeued?: number;
}

/** What a signature lets the agent's browser do, in the order it is said (spec 211 K2.2). */
export const SIGN_COVERS = ['search', 'pages', 'images'] as const;
export type SignCover = typeof SIGN_COVERS[number];

/** What a signature covers; one that does not say it was given for the images alone. */
export function signCovers(s: { covers?: SignCover[] } | null | undefined): readonly SignCover[] {
    return s?.covers ?? ['images'];
}

/** The signature covers all that one given now would. */
export function signCoversAll(s: { covers?: SignCover[] } | null | undefined): boolean {
    return signCovers(s).length === SIGN_COVERS.length;
}

export type ArchiveReasonKind = 'terms' | 'robots' | 'letter' | 'unknown';

/** What the archive refuses; `ai` empty: AI tools in general, else the programs it names. */
export interface ArchiveRefuses {
    all?: true;
    ai?: string[];
    slow?: true;
    humanCheck?: true;
    selectedOnly?: true;
}

/** A quotation of the archive, its source and the day it was checked. */
export interface ArchiveSaid {
    kind: ArchiveReasonKind;
    quote?: string;
    source?: string;
    checked?: string;
    url?: string;
}

export interface ArchiveReason extends ArchiveSaid {
    refuses?: ArchiveRefuses;
    /** Another thing the archive said (at most 2). */
    more?: ArchiveSaid[];
}

/** The archive refused access: when, what its website answered; `until`: it only asked for a pause. */
export interface ArchiveRefused {
    at: string;
    answer: string;
    until?: string;
}

/** A signature that applies: when, and what the archive said then. */
export interface ArchiveSigned {
    at: string;
    quoteAtSign?: string;
    /** Where it was said, by its name (`robots.txt`)… */
    sourceAtSign?: string;
    /** …or the address of the page of terms, which the bridge sends in the same field. */
    urlAtSign?: string;
    checkedAtSign?: string;
    /** Absent: the images alone (`signCovers`). */
    covers?: SignCover[];
}

/** A signature stopped by the archive's refusal: when it refused, its answer, when it was signed. */
export interface ArchivePaused {
    at: string;
    answer: string;
    signedAt?: string;
    covers?: SignCover[];
}

/** A signature that ended because the archive changed its terms: since when, and what they said when it was signed. */
export interface ArchiveLapsed {
    at: string;
    signedAt?: string;
    quoteAtSign?: string;
    /** Where it was said, by its name (`robots.txt`)… */
    sourceAtSign?: string;
    /** …or the address of the page of terms, which the bridge sends in the same field. */
    urlAtSign?: string;
    covers?: SignCover[];
}

/** What holds an archive stricter now: a research's record of it, a downloader, the archive's own website, else a setting. */
export interface ArchiveHold {
    by: 'tree' | 'connector' | 'host' | 'other';
    /** The record's or the downloader's name. */
    name?: string;
    /** The website of the record's book it is held through. */
    site?: string;
}

/**
 * Why an archive is treated more strictly than its terms say, or (`unknown`) than any archive whose terms are not
 * known (B096). Without `by` nothing is stored, only `holds` hold it.
 */
export interface ArchiveKept {
    unknown?: true;
    by?: 'strom' | 'agent' | 'person';
    at?: string;
    connector?: string;
    holds: ArchiveHold[];
    /** The website the person may return to the usual treatment, only in the research's window; absent: no way back is said. */
    back?: string;
}

export interface ArchiveItem {
    key: string;
    name: string;
    hosts: string[];
    route: ArchiveRouteNow;
    by: 'strom' | 'person';
    decided?: { at: string; where: 'app' | 'terminal' };
    /** What the archive and the agent allow together, the mildest first. */
    allowed: ArchiveRoute[];
    /** What the archive itself allows, whatever the agent can do. */
    archiveAllows: ArchiveRoute[];
    defaultRoute: ArchiveRouteNow;
    browser: 'ok' | 'not-connected' | 'agent-cannot';
    agent?: string;
    reason: ArchiveReason;
    used: boolean;
    waiting: { n: number; first?: { id: string; title: string } };
    /** Only from the bridge itself; never kept with the last known state. */
    signable?: true;
    /** At most one of the four: a signature that applies, one stopped, one ended, a refusal without a signature. */
    signed?: ArchiveSigned;
    paused?: ArchivePaused;
    lapsed?: ArchiveLapsed;
    refused?: ArchiveRefused;
    kept?: ArchiveKept;
    /** The name of its downloader that is not written yet: nothing can be downloaded from there, whatever `route` says. */
    unfinished?: { title: string };
}

/** `GET /archives`, checked. */
export interface ArchivesList {
    rev: string;
    common: ArchivesCommon | null;
    commonAffected: number;
    items: ArchiveItem[];
}

const MAX_ITEMS = 400;
const MAX_NAME = 120;
const MAX_HOSTS = 8;
const MAX_QUOTE = 8000;
const MAX_TITLE = 200;
const MAX_MORE = 2;
const MAX_AI = 40;

function rec(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** One line of text, trimmed, without control characters; longer than `max`: cut. */
function line(value: unknown, max: number): string {
    if (typeof value !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
    return text.length <= max ? text : [...text].slice(0, max).join('').trim();
}

function count(value: unknown): number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000 ? value : 0;
}

const isRoute = (v: unknown): v is ArchiveRoute => (ARCHIVE_ROUTES as readonly unknown[]).includes(v);

/** The known ways of a list, the mildest first, each once. */
function routes(value: unknown): ArchiveRoute[] {
    const given = Array.isArray(value) ? value : [];
    return ARCHIVE_ROUTES.filter(r => given.includes(r));
}

function routeNow(value: unknown): ArchiveRouteNow {
    return isRoute(value) || value === 'none' || value === 'signed' || value === 'ask' ? value : 'other';
}

function commonOf(value: unknown): ArchivesCommon | null {
    return value === 'auto' || value === 'ask' || value === 'manual' ? value : null;
}

/** A fingerprint is only compared: short and plain, else ''. */
function revOf(value: unknown): string {
    return typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value) ? value : '';
}

/** A day ("2026-12-20") or a moment ("2026-12-03T17:05:00Z") that exists, else ''. */
function moment(value: unknown): string {
    return typeof value === 'string' && value.length <= 40 && archiveTime(value) !== null ? value : '';
}

/** A moment as milliseconds; a day alone is that day in local time (never the day before). */
export function archiveTime(iso: string): number | null {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (day) {
        const [y, m, d] = [Number(day[1]), Number(day[2]), Number(day[3])];
        const at = new Date(y, m - 1, d);
        return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d ? at.getTime() : null;
    }
    if (!/^\d{4}-\d{2}-\d{2}T/.test(iso)) return null;
    const t = Date.parse(iso);
    return Number.isFinite(t) ? t : null;
}

/** A web address to open: http(s) without a name and a password, else ''. */
function webUrl(value: unknown): string {
    if (typeof value !== 'string' || value.length > 2000) return '';
    try {
        const u = new URL(value);
        return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.href : '';
    } catch { return ''; }
}

function hostsOf(value: unknown): string[] {
    const out: string[] = [];
    for (const v of Array.isArray(value) ? value : []) {
        if (out.length >= MAX_HOSTS) break;
        if (typeof v === 'string' && /^[^\s/\\@<>"'\u0000-\u001f]{1,253}$/.test(v) && !out.includes(v)) out.push(v);
    }
    return out;
}

/** What the archive said; null: a kind this version does not know. A quotation too long is left out, not cut. */
function saidOf(value: unknown): ArchiveSaid | null {
    const r = rec(value);
    const kind = r?.kind;
    if (!r || (kind !== 'terms' && kind !== 'robots' && kind !== 'letter' && kind !== 'unknown')) return null;
    const quote = typeof r.quote === 'string' && r.quote.trim() && r.quote.length <= MAX_QUOTE ? r.quote : '';
    const source = line(r.source, 200);
    const checked = moment(r.checked);
    const url = webUrl(r.url);
    return { kind, ...(quote ? { quote } : {}), ...(source ? { source } : {}), ...(checked ? { checked } : {}), ...(url ? { url } : {}) };
}

function refusesOf(value: unknown): ArchiveRefuses | null {
    const r = rec(value);
    if (!r) return null;
    const out: ArchiveRefuses = {};
    if (r.all === true) out.all = true;
    if (Array.isArray(r.ai)) out.ai = r.ai.slice(0, MAX_AI).map(a => line(a, 80)).filter(Boolean);
    if (r.slow === true) out.slow = true;
    if (r.humanCheck === true) out.humanCheck = true;
    if (r.selectedOnly === true) out.selectedOnly = true;
    return Object.keys(out).length > 0 ? out : null;
}

function reasonOf(value: unknown): ArchiveReason {
    const said = saidOf(value);
    if (!said) return { kind: 'unknown' };
    const r = rec(value)!;
    const refuses = refusesOf(r.refuses);
    const more = (Array.isArray(r.more) ? r.more : []).map(saidOf)
        .filter((m): m is ArchiveSaid => !!m?.quote && m.kind !== 'unknown').slice(0, MAX_MORE);
    return { ...said, ...(refuses ? { refuses } : {}), ...(more.length > 0 ? { more } : {}) };
}

function refusedOf(value: unknown): ArchiveRefused | null {
    const r = rec(value);
    const at = moment(r?.at);
    if (!r || !at) return null;
    const until = moment(r.until);
    return { at, answer: line(r.answer, 200), ...(until ? { until } : {}) };
}

/** The archive's words of the day of the signature: whole or not at all. */
function atSignOf(r: Record<string, unknown>): Pick<ArchiveSigned, 'quoteAtSign' | 'sourceAtSign' | 'urlAtSign'> {
    const quote = typeof r.quoteAtSign === 'string' && r.quoteAtSign.trim() && r.quoteAtSign.length <= MAX_QUOTE ? r.quoteAtSign : '';
    const url = webUrl(r.sourceAtSign);
    // An address that cannot be a link is not a name either: left out, never cut.
    const source = url || /^\s*[a-z][a-z0-9+.-]*:\/\//i.test(String(r.sourceAtSign ?? '')) ? '' : line(r.sourceAtSign, 200);
    return { ...(quote ? { quoteAtSign: quote } : {}), ...(source ? { sourceAtSign: source } : {}), ...(url ? { urlAtSign: url } : {}) };
}

/** What a signature covers, unknown words left out; the images always belong to it. Not said: nothing here. */
export function coversOf(r: Record<string, unknown>): { covers?: SignCover[] } {
    const said = Array.isArray(r.covers) ? r.covers : null;
    return said ? { covers: SIGN_COVERS.filter(c => c === 'images' || said.includes(c)) } : {};
}

function signedOf(value: unknown): ArchiveSigned | null {
    const r = rec(value);
    const at = moment(r?.at);
    if (!r || !at) return null;
    const checked = moment(r.checkedAtSign);
    return { at, ...atSignOf(r), ...(checked ? { checkedAtSign: checked } : {}), ...coversOf(r) };
}

function pausedOf(value: unknown): ArchivePaused | null {
    const r = rec(value);
    const at = moment(r?.at);
    if (!r || !at) return null;
    const signedAt = moment(r.signedAt);
    return { at, answer: line(r.answer, 200), ...(signedAt ? { signedAt } : {}), ...coversOf(r) };
}

function lapsedOf(value: unknown): ArchiveLapsed | null {
    const r = rec(value);
    const at = moment(r?.at);
    if (!r || !at) return null;
    const signedAt = moment(r.signedAt);
    return { at, ...(signedAt ? { signedAt } : {}), ...atSignOf(r), ...coversOf(r) };
}

/** The key of an archive as the research names it, else ''. */
function keyOf(value: unknown): string {
    return typeof value === 'string' && /^[A-Za-z0-9][\w.:-]{0,252}$/.test(value) ? value : '';
}

/** The id of a signature's question, as it goes into the link too; else ''. */
export function archiveSignReq(value: unknown): string {
    return typeof value === 'string' && /^[A-Za-z0-9-]{8,40}$/.test(value) ? value : '';
}

/** `/status.archives.sign`; null: not one, or a state this version does not know (never read as a signature). */
export function sanitizeArchiveSign(value: unknown): LiveArchiveSign | null {
    const r = rec(value);
    const req = archiveSignReq(r?.req);
    const key = keyOf(r?.key);
    const state = ARCHIVE_SIGN_STATES.find(s => s === r?.state);
    if (!r || !req || !key || !state) return null;
    const requeued = state === 'signed' ? count(r.requeued) : 0;
    return { req, key, state, at: moment(r.at), ...(r.opened === true ? { opened: true as const } : {}), ...(requeued ? { requeued } : {}) };
}

/** From the mildest; a level this version does not know is never taken for a milder one. */
const LEVELS: readonly unknown[] = ['allowed', 'restricted', 'manual', 'forbidden'];

function holdOf(value: unknown): ArchiveHold {
    const r = rec(value);
    const by = r?.by === 'tree' || r?.by === 'connector' || r?.by === 'host' ? r.by : 'other';
    const name = by === 'tree' || by === 'connector' ? line(r!.name, MAX_NAME) : '';
    const site = by === 'tree' ? hostsOf([r!.site])[0] : '';
    return { by, ...(name ? { name } : {}), ...(site ? { site } : {}) };
}

function keptOf(value: unknown): ArchiveKept | null {
    const r = rec(value);
    if (!r) return null;
    const by = r.by === 'strom' || r.by === 'agent' || r.by === 'person' ? r.by : null;
    const at = by ? moment(r.at) : '';
    const connector = by ? line(r.connector, MAX_NAME) : '';
    const holds = (Array.isArray(r.holds) ? r.holds : []).slice(0, MAX_HOSTS).map(holdOf);
    const host = hostsOf([r.host])[0];
    const normally = LEVELS.indexOf(r.normally);
    // Whether it may be offered is the research's word alone (a website held only by a book too); only down to a level known to be milder.
    const back = r.back === true && normally >= 0 && normally < LEVELS.indexOf(r.level) ? host : '';
    return {
        ...(r.unknown === true ? { unknown: true as const } : {}), ...(by ? { by } : {}), ...(at ? { at } : {}),
        ...(connector ? { connector } : {}), holds, ...(back ? { back } : {}),
    };
}

/** One archive of the list, or null when it has no key or no name. */
export function sanitizeArchiveItem(value: unknown): ArchiveItem | null {
    const r = rec(value);
    const key = keyOf(r?.key);
    if (!r || !key) return null;
    const hosts = hostsOf(r.hosts);
    const name = line(r.name, MAX_NAME) || hosts[0] || '';
    if (!name) return null;
    const route = routeNow(r.route);
    // A ban and a way this version does not know leave nothing to choose from, whatever else is said.
    const closed = route === 'none' || route === 'other';
    const archiveAllows = closed ? [] : routes(r.archiveAllows);
    const allowed = routes(r.allowed).filter(a => archiveAllows.includes(a));
    const decided = rec(r.decided);
    const decidedAt = moment(decided?.at);
    const by = r.by === 'person' ? 'person' : 'strom';
    const agent = line(r.agent, 80);
    const waiting = rec(r.waiting);
    const first = rec(waiting?.first);
    const firstId = typeof first?.id === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(first.id) ? first.id : '';
    const refused = refusedOf(r.refused);
    const paused = pausedOf(r.paused);
    const lapsed = lapsedOf(r.lapsed);
    const signed = route === 'signed' ? signedOf(r.signed) : null;
    const held = route === 'signed' || route === 'other' ? null : keptOf(r.kept);
    const unwritten = rec(r.unfinished);
    const unfinished = unwritten ? line(unwritten.title, MAX_NAME) || line(unwritten.connector, MAX_NAME) : '';
    return {
        key, name, hosts, route, by,
        ...(by === 'person' && decidedAt ? { decided: { at: decidedAt, where: decided!.where === 'app' ? 'app' as const : 'terminal' as const } } : {}),
        allowed, archiveAllows, defaultRoute: routeNow(r.defaultRoute),
        browser: r.browser === 'ok' || r.browser === 'not-connected' ? r.browser : 'agent-cannot',
        ...(agent ? { agent } : {}),
        reason: reasonOf(r.reason),
        used: r.used === true,
        waiting: { n: count(waiting?.n), ...(firstId ? { first: { id: firstId, title: line(first!.title, MAX_TITLE) } } : {}) },
        ...(r.signable === true && !closed && (route !== 'signed' || (!!signed && !signCoversAll(signed))) ? { signable: true as const } : {}),
        ...(route === 'signed' ? (signed ? { signed } : {}) : refused ? { refused } : paused ? { paused } : lapsed ? { lapsed } : {}),
        ...(held ? { kept: held } : {}), ...(unfinished ? { unfinished: { title: unfinished } } : {}),
    };
}

/** `GET /archives`, or null when it is not one; a broken item is left out, the rest stays. */
export function sanitizeArchivesList(value: unknown): ArchivesList | null {
    const r = rec(value);
    if (!r || !Array.isArray(r.items)) return null;
    const items: ArchiveItem[] = [];
    const seen = new Set<string>();
    for (const raw of r.items) {
        if (items.length >= MAX_ITEMS) break;
        const item = sanitizeArchiveItem(raw);
        if (item && !seen.has(item.key)) { seen.add(item.key); items.push(item); }
    }
    return { rev: revOf(r.rev), common: commonOf(r.common), commonAffected: count(r.commonAffected), items };
}

/** `/status.archives`, or null when it is not one. */
export function sanitizeArchivesStatus(value: unknown): LiveArchives | null {
    const r = rec(value);
    if (!r || typeof r.total !== 'number') return null;
    const total = count(r.total);
    const sign = sanitizeArchiveSign(r.sign);
    return {
        total, used: Math.min(count(r.used), total), common: commonOf(r.common), commonAffected: count(r.commonAffected), rev: revOf(r.rev),
        ...(sign ? { sign } : {}),
    };
}

/** The archives are shown: a research that announces them and said its part (else everything stays as before). */
export function archivesOn(s: { features?: readonly string[] | null; archives?: LiveArchives } | null | undefined): boolean {
    return !!s?.features?.includes(ARCHIVES_FEATURE) && !!s.archives;
}

/** On a device of the home network: it reads and changes them, it is told they are the computer's, or nothing (a research without them). */
export function archivesOnDevice(features: readonly string[] | null | undefined): 'here' | 'computer' | null {
    if (!features?.includes(ARCHIVES_FEATURE)) return null;
    return features.includes(ARCHIVES_DEVICE_FEATURE) ? 'here' : 'computer';
}

// ==================== ORDER AND SEARCH ====================

/** Those the research uses first, then the others, each by name in the app's language. */
export function archivesOrder(items: readonly ArchiveItem[], lang: string): ArchiveItem[] {
    const by = new Intl.Collator(lang, { numeric: true });
    return [...items].sort((a, b) => Number(b.used) - Number(a.used) || by.compare(a.name, b.name) || (a.key < b.key ? -1 : 1));
}

function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** The archive's name or any of its websites holds the text (case and accents aside; an empty text: every archive). */
export function archivesMatch(item: Pick<ArchiveItem, 'name' | 'hosts'>, query: string): boolean {
    const q = fold(query.trim());
    return !q || [item.name, ...item.hosts].some(t => fold(t).includes(q));
}

// ==================== WHAT MAY BE SHOWN ====================

/** The archive refused access (with or without a signature before). */
export function archiveRefusal(item: Pick<ArchiveItem, 'refused' | 'paused'>): ArchiveRefused | null {
    return item.refused ?? item.paused ?? null;
}

/** The states a list of archives (or of sources that name their website's way) is filtered by, in the order of the choices. */
export const ROUTE_STATES = ['agent', 'browser', 'signed', 'hand', 'ask', 'none'] as const;
export type RouteState = typeof ROUTE_STATES[number];

/**
 * The one state something is in by what applies now, not by its default way (spec 211 K4.1, K4.3). A signature counts
 * as signed also while paused or lapsed, never as by hand; without a finished downloader no agent gets anything, so it
 * is by hand. Null: a way this version does not know, in no state (never guessed).
 */
export function routeStateOf(item: { route: ArchiveRouteNow; signed?: unknown; paused?: unknown; lapsed?: unknown; unfinished?: unknown }): RouteState | null {
    if (item.route === 'signed' || item.paused || item.lapsed) return 'signed';
    if (item.route === 'other') return null;
    if (item.route === 'none') return 'none';
    if (item.route === 'manual' || item.unfinished) return 'hand';
    return item.route === 'browser' || item.route === 'ask' ? item.route : 'agent';
}

/** The ways from the mildest: a device may only move down this list (a way not in it is of no known strictness). */
const STRICTNESS: readonly ArchiveRouteNow[] = ['direct', 'slow', 'browser', 'ask', 'manual'];

/**
 * The choices of an archive's way, `default` first: none where the archive leaves nothing but by hand,
 * under a full ban, once signed, after it refused access, with a way this version does not know and with its
 * downloader not written yet (no way of downloading exists to choose).
 * On a device what applies now and the stricter ways only (a milder one is the computer's: 403 `archives.raise`).
 */
export function archiveRoutesShown(item: ArchiveItem, device = false): ('default' | ArchiveRoute)[] {
    if (item.route === 'none' || item.route === 'signed' || item.route === 'other' || item.unfinished || archiveRefusal(item)) return [];
    if (!item.archiveAllows.some(r => r !== 'manual')) return [];
    const all: ('default' | ArchiveRoute)[] = ['default', ...item.allowed];
    if (!device) return all;
    const now = STRICTNESS.indexOf(item.route);
    const chosen = archiveChosen(item);
    return all.filter(r => r === chosen || STRICTNESS.indexOf(r === 'default' ? item.defaultRoute : r) >= now);
}

/** The choices for the archives without a decision; on a device the one that applies and the stricter ones. */
export function archivesCommonShown(common: ArchivesCommon | null, device = false): ArchivesCommon[] {
    const all = [...ARCHIVES_COMMON_ORDER];
    if (!device) return all;
    // Not known what applies: nothing here can be told to be stricter.
    return common ? all.slice(all.indexOf(common)) : [];
}

/** What is chosen at an archive: the person's decision, else `default` (as Strom chooses). */
export function archiveChosen(item: Pick<ArchiveItem, 'by' | 'route'>): 'default' | ArchiveRouteNow {
    return item.by === 'person' ? item.route : 'default';
}

/** The way follows the common choice (ask first, by hand), not the archive's terms nor a decision. */
export function archiveByCommon(item: ArchiveItem, common: ArchivesCommon | null): boolean {
    if (item.by !== 'strom' || archiveRefusal(item)) return false;
    return item.route === 'ask' || (item.route === 'manual' && common === 'manual' && item.archiveAllows.includes('slow'));
}

/**
 * The row of the way at one's own risk, the last of an archive's detail: only where the running research has just
 * said the archive can be signed (`signable` of a fresh read, never of the last known state), on its own computer.
 * Offered nowhere else in the app. A signature that applies has it only where it covers less than one given now
 * (`scope`: the research has the wider one, `archives.sign.scope`).
 */
export function archiveSignRowShown(item: ArchiveItem, ctx: { signable: boolean; up: boolean; device: boolean; scope?: boolean }): boolean {
    return ctx.signable && ctx.up && !ctx.device && (item.route !== 'signed' || (!!ctx.scope && !!item.signed && !signCoversAll(item.signed)))
        && item.route !== 'none' && item.route !== 'other'
        && item.reason.kind !== 'unknown';
}

// ==================== READING ====================

/** `computer`: this is a device and the research lists the archives only on its own computer (not an error). */
export type ArchivesResult = { ok: true; list: ArchivesList } | { ok: false; code: 'busy' | 'archive' | 'computer' | 'failed' };

/** One read of the list (`GET <token>/archives`). Never throws. */
export async function fetchArchives(base: string): Promise<ArchivesResult> {
    if (typeof fetch !== 'function' || !base) return { ok: false, code: 'failed' };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), BRIDGE_ANSWER_MS) : null;
    try {
        const res = await fetch(withAppVersion(`${base}/archives`), {
            method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl?.signal,
        });
        if (res.status === 503) return { ok: false, code: 'busy' };
        if (res.status === 409) return { ok: false, code: 'archive' };
        if (res.status === 403) {
            const body = rec(await res.json().catch(() => null));
            return { ok: false, code: body?.code === 'device.computer-only' ? 'computer' : 'failed' };
        }
        if (res.status < 200 || res.status >= 300) return { ok: false, code: 'failed' };
        const list = sanitizeArchivesList(await res.json());
        return list ? { ok: true, list } : { ok: false, code: 'failed' };
    } catch {
        return { ok: false, code: 'failed' };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

// ==================== THE LAST KNOWN STATE ====================

/** The list as it was last read, and when. */
export interface KeptArchives {
    at: number;
    list: ArchivesList;
}

const kept = new Map<string, KeptArchives>();

/** The list to keep: never `signable` (whether an archive can be signed is only the running research's word). */
function forKeeping(list: ArchivesList): ArchivesList {
    return { ...list, items: list.items.map(({ signable: _signable, ...item }) => item) };
}

/** Remember a list just read; on the device without the tasks' titles (they name people). */
export function keepArchives(researchId: string, list: ArchivesList, at = Date.now()): void {
    const rid = researchId.toLowerCase();
    const copy = forKeeping(list);
    kept.set(rid, { at, list: copy });
    const stored = {
        at, list: { ...copy, items: copy.items.map(i => (i.waiting.first ? { ...i, waiting: { n: i.waiting.n, first: { id: i.waiting.first.id } } } : i)) },
    };
    try { localStorage.setItem(RESEARCH_ARCHIVES_KEY + rid, JSON.stringify(stored)); } catch { /* storage full or blocked: only in memory */ }
}

/** The last known list of a research, or null. */
export function keptArchives(researchId: string): KeptArchives | null {
    const rid = researchId.toLowerCase();
    const here = kept.get(rid);
    if (here) return here;
    try {
        const r = rec(JSON.parse(localStorage.getItem(RESEARCH_ARCHIVES_KEY + rid) ?? 'null'));
        const list = sanitizeArchivesList(r?.list);
        if (!list || typeof r!.at !== 'number' || !Number.isFinite(new Date(r!.at).getTime())) return null;
        const read = { at: r!.at, list: forKeeping(list) };
        kept.set(rid, read);
        return read;
    } catch { return null; }
}

/** Forget what is kept in memory (the tests). */
export function forgetKeptArchives(): void {
    kept.clear();
}
