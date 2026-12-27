/**
 * Whom a value came from (spec 201 U9): the research marks a fact, a source or
 * a search written by accepting the result of a task somebody else worked on
 * (`_STROM_FROM <name>` with `_RESULT n` and `_TASK T…` under it). The app
 * shows it ("· from: …") and does nothing else with it:
 * - it is read from the research's own file only, new with each of its
 *   versions, so it is gone once the accepting is undone;
 * - it never goes back to the research and is no change of the tree
 *   (the fingerprint and the GEDCOM of the research do not know it);
 * - the name is of a living helper: no output carries it, whatever the
 *   privacy chosen (withoutHandedFrom in protectForOutput, applyContentOptions
 *   and the files of the tree written without them).
 */

import { factValueSignature } from './import-origin.js';
import type { HandedFrom, Partnership, Person, Source, StromData } from './types.js';

/** The research's mark. */
export const HANDED_FROM_TAG = '_STROM_FROM';

/** The longest name kept (a file from elsewhere may say anything). */
const NAME_MAX = 200;

/** The lines of one mark as they are read. */
export interface RawHandedFrom {
    from: string;
    result?: string;
    task?: string;
}

/** One line under the mark. */
export function readHandedLine(raw: RawHandedFrom, tag: string, value: string): void {
    if (tag === '_RESULT') raw.result = value;
    else if (tag === '_TASK') raw.task = value;
    else if (tag === 'CONC') raw.from += value;
}

/** The mark from its lines, null when it names nobody. */
export function handedFromOf(raw: RawHandedFrom | undefined): HandedFrom | null {
    return raw ? cleanHandedFrom({ from: raw.from, result: Number(raw.result?.trim() || NaN), task: raw.task?.trim() }) : null;
}

/** A stored mark as it may be kept, null for anything else. */
export function cleanHandedFrom(value: unknown): HandedFrom | null {
    if (!value || typeof value !== 'object') return null;
    const v = value as Record<string, unknown>;
    const from = typeof v.from === 'string' ? [...v.from.replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('') : '';
    if (!from) return null;
    return {
        from,
        ...(Number.isInteger(v.result) && (v.result as number) > 0 ? { result: v.result as number } : {}),
        ...(typeof v.task === 'string' && /^T\d{1,8}$/.test(v.task) ? { task: v.task } : {}),
        ...(typeof v.value === 'string' && v.value ? { value: v.value } : {}),
    };
}

/** Whom a fact came from, while it says what it said then: a value changed here since is not theirs. */
export function factHandedFrom(holder: Person | Partnership, fact: string): HandedFrom | null {
    const h = holder.researchOrigins?.[fact]?.handedFrom;
    if (!h || (h.value !== undefined && h.value !== factValueSignature(holder, fact))) return null;
    return h;
}

/** The fact a citation stands at, as `researchOrigins` keys it; null for the person as a whole. */
export function handedFactKey(at: { personId?: string; partnershipId?: string; eventId?: string; fact?: string }): string | null {
    if (at.eventId) return `event:${at.eventId}`;
    return at.fact ?? (at.partnershipId ? 'marriage' : null);
}

/**
 * The names a source's row says: the source's own, then those of the facts it
 * is cited at that name somebody else (each once).
 */
export function handedNamesOf(
    data: Pick<StromData, 'persons' | 'partnerships'>, source: Source,
    cites: readonly { ctx: { personId?: string; partnershipId?: string; eventId?: string; fact?: string } }[],
): string[] {
    const names = new Set<string>();
    const own = cleanHandedFrom(source.handedFrom);
    if (own) names.add(own.from);
    for (const { ctx } of cites) {
        const fact = handedFactKey(ctx);
        const holder = ctx.personId ? data.persons[ctx.personId as Person['id']]
            : ctx.partnershipId ? data.partnerships[ctx.partnershipId as Partnership['id']] : undefined;
        const h = fact && holder ? factHandedFrom(holder, fact) : null;
        if (h) names.add(h.from);
    }
    return [...names];
}

function holderWithout<T extends Person | Partnership>(h: T): T {
    const origins = h.researchOrigins;
    const inFacts = !!origins && Object.values(origins).some(o => o?.handedFrom);
    const searched = 'research' in h ? (h as Person).research?.searched : undefined;
    const inSearches = !!searched?.some(s => s?.handedFrom);
    if (!inFacts && !inSearches) return h;
    const out = { ...h };
    if (inFacts) {
        const kept: NonNullable<Person['researchOrigins']> = {};
        for (const [fact, o] of Object.entries(origins!)) {
            const { handedFrom: _from, ...rest } = o;
            // Nothing else said of the fact: as if the research said nothing (sanitizeResearchOrigin).
            if (!o.handedFrom || rest.kind || rest.was) kept[fact] = rest;
        }
        if (Object.keys(kept).length) out.researchOrigins = kept;
        else delete out.researchOrigins;
    }
    if (inSearches) {
        (out as Person).research = {
            ...(h as Person).research!,
            searched: searched!.map(({ handedFrom: _from, ...rest }) => rest),
        };
    }
    return out;
}

function eachWithout<T extends object>(all: Record<string, T> | undefined, without: (x: T) => T): Record<string, T> | undefined {
    let out: Record<string, T> | undefined;
    for (const [id, x] of Object.entries(all ?? {})) {
        if (!x || typeof x !== 'object') continue;
        const clean = without(x);
        if (clean !== x) (out ??= { ...all })[id] = clean;
    }
    return out ?? all;
}

/** The tree without whom anything came from: `data` itself when nothing says it, else a copy sharing the rest. */
export function withoutHandedFrom<T extends StromData>(data: T): T {
    const persons = eachWithout(data.persons as Record<string, Person>, holderWithout);
    const partnerships = eachWithout(data.partnerships as Record<string, Partnership>, holderWithout);
    const sources = eachWithout(data.sources, (s: Source) => {
        if (!s.handedFrom) return s;
        const { handedFrom: _from, ...rest } = s;
        return rest;
    });
    if (persons === data.persons && partnerships === data.partnerships && sources === data.sources) return data;
    return { ...data, persons, partnerships, ...(sources ? { sources } : {}) } as T;
}

/** Every mark of a tree, as one text each (the order of the tree says nothing). */
function marksOf(data: Pick<StromData, 'persons' | 'partnerships' | 'sources'>): string[] {
    const out: string[] = [];
    const add = (where: string, h: unknown): void => {
        const m = cleanHandedFrom(h);
        if (m) out.push(JSON.stringify([where, m.from, m.result ?? 0, m.task ?? '']));
    };
    for (const all of [data.persons, data.partnerships] as Record<string, Person | Partnership>[]) {
        for (const [id, h] of Object.entries(all)) {
            for (const [fact, o] of Object.entries(h?.researchOrigins ?? {})) if (o?.handedFrom) add(`${id} ${fact}`, o.handedFrom);
            for (const s of (h as Person)?.research?.searched ?? []) if (s?.handedFrom) add(`${id} ? ${s.title} ${s.from ?? ''} ${s.to ?? ''}`, s.handedFrom);
        }
    }
    for (const [id, s] of Object.entries(data.sources ?? {})) if (s?.handedFrom) add(id, s.handedFrom);
    return out.sort();
}

/** The two say otherwise whom something came from: a version to load though the tree is the same (the ids made one first). */
export function handedFromDiffers(a: StromData, b: StromData): boolean {
    const x = marksOf(a), y = marksOf(b);
    return x.length !== y.length || x.some((m, i) => m !== y[i]);
}
