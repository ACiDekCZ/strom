/**
 * The sources of a region with common sources (spec 210 §2, feature `house.sources`): the list where the research looks
 * for the history of the region's houses (`GET <token>/houses/sources?region=<key>`) and a person's changes of it
 * (`POST <token>/houses/sources`). A change applies at once; no task comes to be and no agent starts. The texts are
 * plain text (many in the agent's English), a link comes only from `url`. On the computer only.
 */

import {
    cleanText, houseRegionKey, isResearchHead, type LiveHouseRegion,
} from './research-link.js';
import {
    HOUSE_READ_TIMEOUT_MS, HOUSE_SOURCE_KINDS, TIMED_OUT, houseFeature, houseSourceLang, houseWriteReply, jsonOf, oneOf, opt, postWrite, readFailure,
    request, text, type HouseReadError, type HouseSourceKind, type HouseSourceWho, type HouseWriteError,
} from './house-bridge.js';
import { sanitizeSourceRoute, type SourceRouteInfo } from './source-route.js';
import type { ResearchWriteHeld } from './research-write-held.js';
import { safeHttpUrl } from './validation.js';

/** The longest text of a source, in characters (the research's limit). */
export const SOURCE_TEXT_MAX = 1000;
export const SOURCE_YEARS_MAX = 100;
export const SOURCE_URL_MAX = 2000;
export const SOURCE_WHY_MAX = 500;
const SOURCES_MAX = 1000;

/** What applies to it now (`route`, `sign`, `why`, `archive`) comes only from a research with `archives.sign.scope`. */
export interface RegionSourceRow extends SourceRouteInfo {
    id: string;
    /** Absent only with some of the supplied ones ("Other"). */
    kind?: HouseSourceKind;
    text: string;
    /** The language of `text` and `where`; absent: not known. */
    lang?: string;
    url?: string;
    /** In words, where the source is; only without `url`. */
    where?: string;
    years?: string;
    who: HouseSourceWho;
    origin: 'supplied' | 'found' | 'person';
    addedAt?: string;
    openedAt?: string;
    /** It does not apply: it stopped answering; `why` may be ''. */
    invalid?: { since: string; why: string };
    /** Excluded by a person. */
    dropped?: { at: string; why?: string };
    /** The supplied address, when a person corrected it. */
    suppliedUrl?: string;
    can: { text: boolean; url: boolean; years: boolean; who: boolean; kind: boolean; drop: boolean; delete: boolean };
}

export interface HouseSourcesList {
    rev: string;
    region: Pick<LiveHouseRegion, 'key' | 'name' | 'houses' | 'towns' | 'state' | 'base' | 'at'>;
    /** The region's task waits or runs, or a part of the list is being added to. */
    building?: true;
    /** The kinds the list says something of. */
    searched: HouseSourceKind[];
    /** Looked for and not found, with where it was looked for ('' not said). */
    missing: { kind: HouseSourceKind; where: string }[];
    sources: RegionSourceRow[];
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
const day = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const revOf = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(v) ? v : null);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : 0);
/** An opaque id of a source, unique inside its region. */
export const houseSourceId = (v: unknown): string | undefined => (typeof v === 'string' && /^[^\s\u0000-\u001f]{1,200}$/u.test(v) ? v : undefined);
/** An address as the research gave it, only a whole http(s) one. */
const address = (v: unknown): string | undefined =>
    (typeof v === 'string' && v.length <= SOURCE_URL_MAX && /^https?:\/\//i.test(v) && safeHttpUrl(v) ? v : undefined);

/** One source, checked; null: not one (no id, no text). */
export function sanitizeHouseSource(value: unknown): RegionSourceRow | null {
    const r = rec(value);
    const id = houseSourceId(r?.id);
    // The limit counts characters, a cut here UTF-16 units: a text within it is never cut.
    const words = text(r?.text, SOURCE_TEXT_MAX * 2);
    const origin = oneOf(r?.origin, ['supplied', 'found', 'person'] as const);
    if (!r || !id || !words || !origin) return null;
    const url = address(r.url);
    const invalid = rec(r.invalid);
    const dropped = rec(r.dropped);
    const can = rec(r.can) ?? {};
    const may = (k: string): boolean => can[k] === true;
    return {
        id, ...opt('kind', oneOf(r.kind, HOUSE_SOURCE_KINDS)), text: words, ...opt('lang', houseSourceLang(r.lang)),
        ...(url ? { url } : opt('where', text(r.where, SOURCE_TEXT_MAX * 2))), ...opt('years', text(r.years, SOURCE_YEARS_MAX)),
        who: r.who === 'person' ? 'person' : 'research', origin, ...sanitizeSourceRoute(r),
        ...opt('addedAt', day(r.addedAt)), ...opt('openedAt', day(r.openedAt)),
        ...(invalid ? { invalid: { since: day(invalid.since) ?? '', why: cleanText(invalid.why, SOURCE_TEXT_MAX) } } : {}),
        ...(dropped ? { dropped: { at: day(dropped.at) ?? '', ...opt('why', text(dropped.why, SOURCE_TEXT_MAX)) } } : {}),
        ...opt('suppliedUrl', address(r.suppliedUrl)),
        can: { text: may('text'), url: may('url'), years: may('years'), who: may('who'), kind: may('kind'), drop: may('drop'), delete: may('delete') },
    };
}

/** The list of a region, checked: a bad source is dropped, not the list; null: not a list. */
export function sanitizeHouseSources(value: unknown): HouseSourcesList | null {
    const r = rec(value);
    const region = rec(r?.region);
    const rev = revOf(r?.rev);
    const key = houseRegionKey(region?.key);
    const name = text(region?.name, 80);
    const state = oneOf(region?.state, ['found', 'none', 'queued', 'running'] as const);
    if (!r || !region || !rev || !key || !name || !state || !Array.isArray(r.sources)) return null;
    const seen = new Set<string>();
    const kinds = new Set<HouseSourceKind>();
    for (const k of Array.isArray(r.searched) ? r.searched : []) { const kind = oneOf(k, HOUSE_SOURCE_KINDS); if (kind) kinds.add(kind); }
    const missing = new Map<HouseSourceKind, string>();
    for (const m of (Array.isArray(r.missing) ? r.missing : []).slice(0, 50).map(rec)) {
        const kind = oneOf(m?.kind, HOUSE_SOURCE_KINDS);
        if (kind && !missing.has(kind)) missing.set(kind, cleanText(m!.where, SOURCE_TEXT_MAX));
    }
    return {
        rev,
        region: { key, name, houses: count(region.houses), towns: count(region.towns), state, base: region.base === 'list' ? 'list' : 'guide', ...opt('at', day(region.at)) },
        ...(r.building === true ? { building: true as const } : {}),
        searched: HOUSE_SOURCE_KINDS.filter(k => kinds.has(k)),
        missing: [...missing].map(([kind, where]) => ({ kind, where })),
        sources: r.sources.slice(0, SOURCES_MAX).map(sanitizeHouseSource).filter((s): s is RegionSourceRow => !!s && !seen.has(s.id) && !!seen.add(s.id)),
    };
}

export type HouseSourcesRead =
    | { ok: true; list: HouseSourcesList }
    | { ok: false; code: HouseReadError | 'region' | 'archive'; status: number };

/** The sources of a region; nothing asked without the feature. Never throws. */
export async function fetchHouseSources(base: string, key: string, features: readonly string[] | null | undefined): Promise<HouseSourcesRead> {
    if (!houseRegionKey(key) || !houseFeature(features, 'house.sources')) return { ok: false, code: 'invalid', status: 0 };
    const res = await request(`${base}/houses/sources?region=${encodeURIComponent(key)}`, { method: 'GET' }, HOUSE_READ_TIMEOUT_MS);
    const failed = readFailure(res);
    if (failed) {
        const code = res ? rec(jsonOf(res.text))?.code : undefined;
        if (code === 'region.unknown') return { ok: false, code: 'region', status: failed.status };
        return code === 'house.archive' ? { ok: false, code: 'archive', status: failed.status } : failed;
    }
    const list = sanitizeHouseSources(jsonOf(res!.text));
    return list && list.region.key === key ? { ok: true, list } : { ok: false, code: 'invalid', status: res!.status };
}

/** A person's change of the list; `rev` is the list's the change was made over. */
export type HouseSourceWrite = { region: string } & (
    | { op: 'add'; kind: HouseSourceKind; text: string; url?: string; years?: string; who?: HouseSourceWho }
    | { op: 'edit'; id: string; rev: string; kind?: HouseSourceKind; text?: string; url?: string; years?: string; who?: HouseSourceWho }
    | { op: 'fix'; id: string; rev: string; url?: string; years?: string }
    | { op: 'drop'; id: string; rev: string; why?: string }
    | { op: 'supplied-url' | 'restore' | 'delete'; id: string; rev: string });

/** What is wrong with a field, as the research refuses it. */
export const SOURCE_FIELD_ERRORS = ['kind.missing', 'text.empty', 'text.long', 'url.scheme', 'url.login', 'url.long', 'url.missing', 'years.long', 'source.readonly'] as const;
export type HouseSourceFieldError = typeof SOURCE_FIELD_ERRORS[number];

/** Why a change did not go: as any write of houses, or `changed`, `gone`, `duplicate`, `region` (no house of the tree is in it), `field`. */
export type HouseSourcesError = HouseWriteError | 'changed' | 'gone' | 'duplicate' | 'region' | 'field';

export interface HouseSourceRefusal {
    ok: false;
    code: HouseSourcesError;
    status: number;
    reason: string;
    held?: ResearchWriteHeld;
    /** `duplicate`: the source that is in the list already. */
    same?: { id: string; dropped: boolean };
    /** `field`: which one and why. */
    field?: HouseSourceFieldError;
}

export type HouseSourcesResult = { ok: true; row?: RegionSourceRow; list: HouseSourcesList; head: string; parent: string } | HouseSourceRefusal;

/** The reply to `POST /houses/sources`, typed. */
export function houseSourcesReply(status: number, body: unknown, features: readonly string[] | null | undefined): HouseSourcesResult {
    const r = rec(body) ?? {};
    const refused = (code: HouseSourcesError, extra: Partial<HouseSourceRefusal> = {}): HouseSourceRefusal => ({ ok: false, code, status, reason: '', ...extra });
    if (status >= 200 && status < 300) {
        const list = sanitizeHouseSources(r.list);
        const row = r.row !== undefined ? sanitizeHouseSource(r.row) : null;
        return list ? { ok: true, ...(row ? { row } : {}), list, head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '' } : refused('unknown');
    }
    if (status === 409 && r.code === 'source.changed') return refused('changed');
    if (status === 404 && r.code === 'source.gone') return refused('gone');
    if (status === 404 && r.code === 'region.unknown') return refused('region');
    if (status === 409 && r.code === 'source.duplicate') {
        const id = houseSourceId(r.id);
        return refused('duplicate', id ? { same: { id, dropped: r.dropped === true } } : {});
    }
    const field = status === 400 ? oneOf(r.reasonCode, SOURCE_FIELD_ERRORS) : undefined;
    if (field) return refused('field', { field });
    const w = houseWriteReply(status, body, features);
    return w.ok ? refused('unknown') : refused(w.code, { reason: w.reason, ...(w.held ? { held: w.held } : {}) });
}

/** One change of a region's list; nothing sent without the feature. Never throws. */
export async function writeHouseSource(base: string, change: HouseSourceWrite, features: readonly string[] | null | undefined): Promise<HouseSourcesResult> {
    const fail = (code: HouseSourcesError): HouseSourcesResult => ({ ok: false, code, status: 0, reason: '' });
    if (!houseRegionKey(change.region) || !houseFeature(features, 'house.sources')) return fail('invalid');
    const res = await postWrite(`${base}/houses/sources`, JSON.stringify(change));
    if (!res) return fail('network');
    if (res.text === TIMED_OUT) return fail('timeout');
    return houseSourcesReply(res.status, jsonOf(res.text), features);
}
