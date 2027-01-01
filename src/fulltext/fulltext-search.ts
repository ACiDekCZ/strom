/**
 * The search of the tree over its index (spec 165 §2, §4): every word and
 * phrase of the query in one object (a person by the names and the details
 * together), a word anywhere in a field's folded text, a phrase as one piece
 * of one field. A number of the research (P12, H22, X5) matches its object
 * by the number, else as plain text.
 *
 * In a group: a match by the number first, then a match in the object's own
 * name (more of the query in it first), then by the name in the language's
 * order. Groups in the fixed order of `FT_TYPES`, an empty one left out.
 * Types other than people need a word of three characters, a phrase or a
 * number (`ftQueryReady`).
 */

import type { PersonId } from '../types.js';
import type { FtDoc, FtDocKind, FtFieldKey, FtIndex, FtType } from './fulltext-index.js';
import { FT_TYPES } from './fulltext-index.js';
import { ftQueryReady, type FtToken } from './fulltext-query.js';
import { getCurrentLanguage } from '../strings.js';

/** People shown in a collapsed group of the list (spec 165 §2). */
export const FT_LIMIT_PERSONS = 5;
/** Other results shown in a collapsed group of the list. */
export const FT_LIMIT_OTHER = 3;

/** The rows a collapsed group shows. */
export function ftGroupLimit(type: FtType): number {
    return type === 'person' ? FT_LIMIT_PERSONS : FT_LIMIT_OTHER;
}

/** One result. */
export interface FtHit {
    type: FtType;
    /** The document's id (unique within the type). */
    id: string;
    kind?: FtDocKind;
    /** The object's own id where it is not `id` (a couple's story, a hypothesis, a conflict, an event's note…). */
    ref?: string;
    owner?: PersonId;
    owners?: readonly PersonId[];
    /** The name of the row (the object's own, else its owner's). */
    title: string;
    titleOwn: boolean;
    /** The field the snippet comes from, and where in the object it is (an event's id…). */
    fieldKey: FtFieldKey;
    field?: string;
    /** The text the snippet is made of (`snippet(snippetSource, toks)`), as written. */
    snippetSource: string;
    /** Found in the object's own name. */
    byTitle: boolean;
    /** Found by its number of the research (P12, H22, X5). */
    byNumber: boolean;
}

export interface FtGroup {
    type: FtType;
    /** Every result of the type, in order (the list shows the first `ftGroupLimit`). */
    hits: FtHit[];
}

/** The groups that have results, in the order of `FT_TYPES`. */
export type FtGroups = FtGroup[];

export interface FtSearchOptions {
    /** Only these types (the chips of §3); null / undefined: every type. */
    types?: ReadonlySet<FtType> | null;
    /** Is a type there to open in this copy (a read-only copy without sources, houses…)? A type that is not has no group. */
    available?: (type: FtType) => boolean;
    /** The scope of spec 137 (null: the whole tree): an object counts when one of its people is in it; an object of nobody does not. */
    scope?: ReadonlySet<string> | null;
    /** The language of the order (default: the app's). */
    lang?: string;
}

const collators = new Map<string, Intl.Collator>();
function collator(lang: string): Intl.Collator {
    let c = collators.get(lang);
    if (!c) collators.set(lang, c = new Intl.Collator(lang));
    return c;
}

/** A result with how much of the query its name holds (the order). */
export interface FtScored {
    hit: FtHit;
    titleScore: number;
}

/** The document against the query: its result, or null when a word or phrase is not in it. */
export function matchFtDoc(d: FtDoc, toks: readonly FtToken[]): FtScored | null {
    let byNumber = false;
    let titleScore = 0;
    let snipField = -1;
    let titleField = -1;
    for (const tok of toks) {
        if (tok.num && d.num && d.num.kind === tok.num.kind && d.num.n === tok.num.n) {
            byNumber = true;
            continue;
        }
        let found = false;
        let inTitle = false;
        for (let i = 0; i < d.fields.length; i++) {
            const f = d.fields[i];
            if (!f.fold.includes(tok.t)) continue;
            found = true;
            if (f.title) {
                inTitle = true;
                if (titleField < 0) titleField = i;
            } else if (snipField < 0) snipField = i;
            // Known: in the title (the order) and a field to show.
            if (inTitle && snipField >= 0) break;
        }
        if (!found) return null;
        if (inTitle) titleScore++;
    }
    const at = snipField >= 0 ? snipField : titleField >= 0 ? titleField : 0;
    const f = d.fields[at];
    const hit: FtHit = {
        type: d.type, id: d.id, title: d.title, titleOwn: d.titleOwn,
        fieldKey: f?.key ?? 'title', snippetSource: f?.text ?? d.title,
        byTitle: titleScore > 0, byNumber,
    };
    if (d.kind) hit.kind = d.kind;
    if (d.ref !== undefined) hit.ref = d.ref;
    if (d.owner) hit.owner = d.owner;
    if (d.owners) hit.owners = d.owners;
    if (f?.ref !== undefined) hit.field = f.ref;
    return { hit, titleScore };
}

function inScope(d: FtDoc, scope: ReadonlySet<string> | null | undefined): boolean {
    if (!scope) return true;
    return !!d.owners?.some(id => scope.has(id));
}

/** The types searched for this query and these options, in the groups' order. */
export function ftTypesFor(index: FtIndex, toks: readonly FtToken[], opts: FtSearchOptions = {}): FtType[] {
    if (!toks.length) return [];
    const ready = ftQueryReady(toks);
    return FT_TYPES.filter(t => index.byType.has(t)
        && (t === 'person' || ready)
        && (!opts.types || opts.types.has(t))
        && (!opts.available || opts.available(t)));
}

/** The results of one type, sorted. */
export function searchFtType(index: FtIndex, type: FtType, toks: readonly FtToken[], opts: FtSearchOptions = {}): FtHit[] {
    return sortScored(scanDocs(index.byType.get(type) ?? [], 0, Infinity, toks, opts), opts);
}

function scanDocs(docs: readonly FtDoc[], from: number, to: number, toks: readonly FtToken[], opts: FtSearchOptions, out: FtScored[] = []): FtScored[] {
    const end = Math.min(docs.length, to);
    for (let i = from; i < end; i++) {
        const d = docs[i];
        if (!inScope(d, opts.scope)) continue;
        const m = matchFtDoc(d, toks);
        if (m) out.push(m);
    }
    return out;
}

function sortScored(list: FtScored[], opts: FtSearchOptions): FtHit[] {
    const c = collator(opts.lang ?? getCurrentLanguage());
    return list.sort((a, b) =>
        (+b.hit.byNumber - +a.hit.byNumber)
        || (b.titleScore - a.titleScore)
        || c.compare(a.hit.title, b.hit.title)
        || (a.hit.id < b.hit.id ? -1 : a.hit.id > b.hit.id ? 1 : 0),
    ).map(s => s.hit);
}

/** Every group at once (tests, a small tree, the panel of all results). */
export function searchFt(index: FtIndex, toks: readonly FtToken[], opts: FtSearchOptions = {}): FtGroups {
    const out: FtGroups = [];
    for (const type of ftTypesFor(index, toks, opts)) {
        const hits = searchFtType(index, type, toks, opts);
        if (hits.length) out.push({ type, hits });
    }
    return out;
}

export interface FtSearchAsyncOptions extends FtSearchOptions {
    /** Documents between two waits (default 2 000, spec 165). */
    batch?: number;
    /** Stops the search (the promise rejects with an AbortError): a new character typed. */
    signal?: AbortSignal;
    /** A group is complete (called in the groups' order, also for an empty one with no hits). */
    onGroup?: (group: FtGroup) => void;
    /** Waits between batches (default: a macrotask). */
    yieldFn?: () => Promise<void>;
}

/** Work of a search between two waits (ms). */
const FT_SEARCH_SLICE_MS = 8;

/**
 * The groups in batches of documents, a wait between them: the list shows
 * the people at once and each other group when it is complete (`onGroup`),
 * always below the groups shown before it.
 */
export async function searchFtAsync(index: FtIndex, toks: readonly FtToken[], opts: FtSearchAsyncOptions = {}): Promise<FtGroups> {
    const batch = Math.max(1, opts.batch ?? 2000);
    const wait = opts.yieldFn ?? ((): Promise<void> => new Promise(r => setTimeout(r, 0)));
    const out: FtGroups = [];
    // Also by the clock: a slow computer's batch of 2 000 would hold a character typed meanwhile.
    const piece = Math.min(batch, 200);
    let budget = batch;
    let since = performance.now();
    for (const type of ftTypesFor(index, toks, opts)) {
        const docs = index.byType.get(type) ?? [];
        const found: FtScored[] = [];
        for (let from = 0; from < docs.length;) {
            if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
            const to = from + Math.min(budget, piece);
            scanDocs(docs, from, to, toks, opts, found);
            budget -= Math.min(docs.length, to) - from;
            from = Math.min(docs.length, to);
            if (budget <= 0 || performance.now() - since > FT_SEARCH_SLICE_MS) {
                await wait();
                budget = batch;
                since = performance.now();
            }
        }
        const group: FtGroup = { type, hits: sortScored(found, opts) };
        if (group.hits.length) out.push(group);
        opts.onGroup?.(group);
    }
    if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return out;
}

/** How many results each type has (the chips of §3: also the types a choice leaves out). */
export function ftCounts(groups: FtGroups): Map<FtType, number> {
    return new Map(groups.map(g => [g.type, g.hits.length]));
}
