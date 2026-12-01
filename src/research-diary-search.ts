/**
 * The Diary's search in the whole research (spec 142 §21, D3): when the
 * period shown has nothing for the text typed, the research is asked through
 * its bridge — only reading, no AI, no terminal.
 *
 * - With the feature `diary.search`: `GET <token>/diary/search?q=&lang=` →
 *   `{q, matches: [{day, entry, at, kind, id, text, who?, partners?}], more?}`
 *   (at most 50, the newest first; `kind` also `house`, spec 145 T11); a match opens its day with the same search.
 *   400 `{code: "diary.q"}`: an empty text or one over 200 characters; an
 *   archive answers no matches.
 * - Without it, the research's names alone (`GET <token>/people?q=`, feature
 *   `people.search`, at most 8).
 *
 * One search at a time: asked at once by its button, then again only after a
 * pause of typing (`WHOLE_SEARCH_PAUSE_MS`), never at each key. The overview's
 * own window asks no bridge: its search is asked of the main window
 * (`setWholeSearchRemote`). Nothing of it is kept once the overview closes.
 */

import { BRIDGE_ANSWER_MS } from './bridge-ask.js';
import { withAppVersion } from './research-link.js';
import { diaryDay, diaryText, readWho, type DiaryWho } from './research-diary.js';
import { PEOPLE_SEARCH_MAX, peopleQueryOk, sanitizePeopleHits, type DevicePersonHit } from './device/device-research-data.js';

/** The most matches one search of the whole research gives (the bridge's own limit). */
export const DIARY_MATCHES_MAX = 50;
/** The longest text the bridge searches the whole research for. */
export const WHOLE_SEARCH_LONGEST = 200;
/** The pause of typing before a whole search asked already is asked again for the new text. */
export const WHOLE_SEARCH_PAUSE_MS = 600;

export const DIARY_MATCH_KINDS = ['person', 'fact', 'search', 'task', 'house'] as const;
export type DiaryMatchKind = typeof DIARY_MATCH_KINDS[number];

/** A match of the whole research (D3): the day of the diary that holds it and what matched, as a person reads it. */
export interface DiaryMatch {
    day: string;
    /** When its session added it (a task: last worked on it). */
    at: string;
    kind: DiaryMatchKind;
    text: string;
    who?: DiaryWho;
    partners?: DiaryWho[];
}

export interface DiaryMatches {
    q: string;
    matches: DiaryMatch[];
    /** More matched than are given (the oldest left out). */
    more?: true;
}

/** How the whole research is searched: its diary (D3), else the names of its people. */
export type WholeWay = 'diary' | 'people';

export type WholeResult =
    | { ok: true; way: 'diary'; found: DiaryMatches }
    | { ok: true; way: 'people'; people: DevicePersonHit[] }
    /** `q`: the bridge refused the text (400 diary.q); `busy`: 503. */
    | { ok: false; code: 'q' | 'busy' | 'failed' | 'aborted' };

const rec = (v: unknown): Record<string, unknown> | null =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** A text the bridge searches: a letter or a digit in it (names: two), at most 200 characters. */
export function wholeQueryOk(q: string, way: WholeWay): boolean {
    const t = q.trim();
    if (!t || [...t].length > WHOLE_SEARCH_LONGEST) return false;
    return way === 'people' ? peopleQueryOk(t) : /[\p{L}\p{N}]/u.test(t);
}

function readMatch(v: unknown): DiaryMatch | null {
    const r = rec(v);
    if (!r) return null;
    const day = diaryDay(r.day);
    const kind = DIARY_MATCH_KINDS.find(k => k === r.kind);
    const text = diaryText(r.text, 500);
    if (!day || !kind || !text) return null;
    const at = typeof r.at === 'string' && r.at.length <= 40 && Number.isFinite(Date.parse(r.at)) ? r.at : '';
    const who = readWho(r.who);
    const partners = Array.isArray(r.partners) ? r.partners.slice(0, 4).map(readWho).filter((w): w is DiaryWho => !!w) : [];
    return { day, at, kind, text, ...(who ? { who } : {}), ...(partners.length > 0 ? { partners } : {}) };
}

/** An answer of `/diary/search`, checked (at most 50 matches, newest first as given); null: not one. */
export function readDiaryMatches(v: unknown): DiaryMatches | null {
    const r = rec(v);
    if (!r || !Array.isArray(r.matches)) return null;
    const matches = r.matches.slice(0, DIARY_MATCHES_MAX).map(readMatch).filter((m): m is DiaryMatch => !!m);
    return { q: typeof r.q === 'string' ? r.q.slice(0, WHOLE_SEARCH_LONGEST) : '', matches, ...(r.more === true ? { more: true as const } : {}) };
}

/** A search as the main window answered it to the overview's own window, checked (anything else: `failed`). */
export function readWholeResult(v: unknown): WholeResult {
    const r = rec(v);
    if (!r) return { ok: false, code: 'failed' };
    if (r.ok !== true) {
        const code = r.code === 'q' || r.code === 'busy' || r.code === 'aborted' ? r.code : 'failed';
        return { ok: false, code };
    }
    if (r.way === 'people') return { ok: true, way: 'people', people: sanitizePeopleHits(r.people) };
    const found = r.way === 'diary' ? readDiaryMatches(r.found) : null;
    return found ? { ok: true, way: 'diary', found } : { ok: false, code: 'failed' };
}

/** The path asked of the bridge (`diary/search?q=&lang=` or `people?q=`). */
export function wholeSearchPath(way: WholeWay, q: string, lang: string): string {
    const p = new URLSearchParams({ q: q.trim().slice(0, WHOLE_SEARCH_LONGEST) });
    if (way === 'people') return `people?${p.toString()}`;
    if (/^[a-z]{2}$/.test(lang)) p.set('lang', lang);
    return `diary/search?${p.toString()}`;
}

/** The whole research searched through the bridge at `base`. Never throws. */
export async function fetchWholeSearch(base: string, way: WholeWay, q: string, lang: string, signal?: AbortSignal): Promise<WholeResult> {
    if (typeof fetch !== 'function' || !base) return { ok: false, code: 'failed' };
    if (!wholeQueryOk(q, way)) return { ok: false, code: 'q' };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ctl ? setTimeout(() => { timedOut = true; ctl.abort(); }, BRIDGE_ANSWER_MS) : null;
    const onAbort = (): void => ctl?.abort();
    if (signal?.aborted) return { ok: false, code: 'aborted' };
    signal?.addEventListener('abort', onAbort);
    try {
        const res = await fetch(withAppVersion(`${base}/${wholeSearchPath(way, q, lang)}`), {
            method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl?.signal,
        });
        if (res.status === 503) return { ok: false, code: 'busy' };
        if (res.status === 400) {
            const body = rec(await res.json().catch(() => null));
            return { ok: false, code: body?.code === 'diary.q' ? 'q' : 'failed' };
        }
        if (res.status < 200 || res.status >= 300) return { ok: false, code: 'failed' };
        const body: unknown = await res.json();
        if (way === 'people') return { ok: true, way, people: sanitizePeopleHits(body) };
        const found = readDiaryMatches(body);
        return found ? { ok: true, way, found } : { ok: false, code: 'failed' };
    } catch {
        return { ok: false, code: signal?.aborted && !timedOut ? 'aborted' : 'failed' };
    } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
    }
}

// ==================== THE SEARCH SHOWN (while the overview is open) ====================

/** The overview's own window: the search is asked of the main window, which asks its bridge. */
export interface WholeSearchRemote {
    search(way: WholeWay, q: string, lang: string): Promise<WholeResult>;
}
let remote: WholeSearchRemote | null = null;

export function setWholeSearchRemote(r: WholeSearchRemote | null): void {
    resetWholeSearch();
    remote = r;
}

/** The whole search asked: for which text, and what came (none yet: being read). */
export interface WholeSearchShown {
    way: WholeWay;
    q: string;
    /** Asked, the answer not here yet (a pause of typing, or the read under way). */
    loading: boolean;
    result: WholeResult | null;
}

let shown: WholeSearchShown | null = null;
let base = '';
let lang = '';
let timer: ReturnType<typeof setTimeout> | null = null;
let running: AbortController | null = null;
let listener: (() => void) | null = null;

/** Called when an answer came (or failed): the overview draws again. */
export function onWholeSearchChange(fn: (() => void) | null): void {
    listener = fn;
}

/** What the whole search shows now (null: none asked). */
export function wholeSearchShown(): WholeSearchShown | null {
    return shown;
}

/** No whole search any more (the text cleared, the overview closed, another bridge). */
export function resetWholeSearch(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    running?.abort();
    running = null;
    shown = null;
}

function read(): void {
    const s = shown;
    if (!s) return;
    running?.abort();
    const ctl = new AbortController();
    running = ctl;
    const ask = remote
        ? remote.search(s.way, s.q, lang).catch((): WholeResult => ({ ok: false, code: 'failed' }))
        : fetchWholeSearch(base, s.way, s.q, lang, ctl.signal);
    void ask.then((res) => {
        if (ctl.signal.aborted || shown !== s) return;
        running = null;
        shown = { ...s, loading: false, result: res };
        listener?.();
    });
}

/**
 * Search the whole research for `q` (`now`: the button; else the text changed while a whole search is shown:
 * asked after a pause of typing). The same text asked again reads nothing, unless `again` (Try again after a
 * failure).
 */
export function askWholeSearch(o: { base: string; lang: string; way: WholeWay; q: string; now: boolean; again?: boolean }): void {
    const q = o.q.trim();
    if (shown && shown.q === q && shown.way === o.way && (shown.loading || !o.again)) return;
    if (timer) clearTimeout(timer);
    timer = null;
    running?.abort();
    running = null;
    base = o.base;
    lang = o.lang;
    if (!wholeQueryOk(q, o.way)) {
        shown = { way: o.way, q, loading: false, result: { ok: false, code: 'q' } };
        return;
    }
    shown = { way: o.way, q, loading: true, result: null };
    if (o.now) {
        read();
        return;
    }
    timer = setTimeout(() => {
        timer = null;
        read();
    }, WHOLE_SEARCH_PAUSE_MS);
}

/** The most names the research gives for one search (the bridge's own limit). */
export const WHOLE_NAMES_MAX = PEOPLE_SEARCH_MAX;
