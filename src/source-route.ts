/**
 * What applies to a source now, by its website's setting (spec 211 §3–§5, feature `archives.sign.scope`): the way the
 * research goes through it, a signature that does not apply now, and why a person goes through it. The research says it
 * in the same words at the sources of a region, at the sources of a house and at a task that waits for a person; an
 * older one says nothing of it and the screens stay as they were. A word this version does not know is left out.
 */

import { coversOf, routeStateOf, type RouteState, type SignCover } from './research-archives.js';

/** `/status.features`: the wider scope of a signature, and the real state of the sources. */
export const SIGN_SCOPE_FEATURE = 'archives.sign.scope';

export function signScopeOn(features: readonly string[] | null | undefined): boolean {
    return !!features?.includes(SIGN_SCOPE_FEATURE);
}

export const SOURCE_ROUTES = ['direct', 'slow', 'browser', 'signed', 'manual', 'ask', 'none'] as const;
export type SourceRoute = typeof SOURCE_ROUTES[number];

/** Why a person does it; `source`: chosen at the source itself (never at a task). */
export const HAND_WHYS = ['terms', 'setting', 'source', 'place', 'login', 'paid', 'human-check', 'panorama', 'refused', 'browser'] as const;
export type HandWhy = typeof HAND_WHYS[number];

export interface SourceRouteInfo {
    route?: SourceRoute;
    /** The signature of its website does not apply now; only with `manual`. */
    sign?: 'paused' | 'lapsed';
    /** Only with `manual` and `none`. */
    why?: HandWhy;
    /** Only with `signed`: what the signature covers; not said, `who` of the source decides. */
    covers?: SignCover[];
    /** The key of its archive in the list of archives. */
    archive?: string;
}

/** The key of an archive, else ''. */
const archiveKey = (v: unknown): string => (typeof v === 'string' && /^[A-Za-z0-9][\w.:-]{0,252}$/.test(v) ? v : '');
export const handWhyOf = (v: unknown): HandWhy | undefined => HAND_WHYS.find(w => w === v);

/** The fields of a source, checked; without a way this version knows nothing of it is said. */
export function sanitizeSourceRoute(r: Record<string, unknown>): SourceRouteInfo {
    const route = SOURCE_ROUTES.find(x => x === r.route);
    if (!route) return {};
    const sign = route === 'manual' && (r.sign === 'paused' || r.sign === 'lapsed') ? r.sign : undefined;
    const why = route === 'manual' || route === 'none' ? handWhyOf(r.why) : undefined;
    const archive = archiveKey(r.archive);
    return { route, ...(sign ? { sign } : {}), ...(why ? { why } : {}), ...(route === 'signed' ? coversOf(r) : {}), ...(archive ? { archive } : {}) };
}

/** Why a waiting task stays with a person (`waiting[].byHand`); undefined: not said, or not in a word this version knows. */
export interface WaitingByHand {
    why: HandWhy;
    archive?: string;
}

export function sanitizeByHand(value: unknown): WaitingByHand | undefined {
    const r = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    const why = handWhyOf(r?.why);
    if (!r || !why || why === 'source') return undefined;
    const archive = archiveKey(r.archive);
    return { why, ...(archive ? { archive } : {}) };
}

/** Signed, but for images alone: searching and opening pages stay with a person, so the source does too. */
export function signedImagesOnly(s: SourceRouteInfo & { who?: 'research' | 'person' }): boolean {
    return s.route === 'signed' && (s.who === 'person' || (!!s.covers && !s.covers.includes('search') && !s.covers.includes('pages')));
}

/** The state a source is filtered by (the same states and rules as the archives); null: the research does not say. */
export function sourceRouteState(s: SourceRouteInfo): RouteState | null {
    return s.route ? routeStateOf({ route: s.route, ...(s.sign ? { [s.sign]: true } : {}) }) : null;
}
