/**
 * Suggestions of new research directions (spec 183, Strom Research with
 * `directions.suggest`): what `/status.suggest` and `GET /directions/suggest?closed=1`
 * say, checked here, and the words the app makes of their numbers (why, the
 * estimate, the name when none came). The research works them out by rules
 * from the tree, no agent; the app only shows them. No DOM here
 * (src/ui/research-directions-ui.ts draws them).
 *
 * Two kinds: `ends` (S-A-P…) — open ends of the main person's ancestors no
 * active direction reaches, grouped by the person they lead from; `branch`
 * (S-B-P…) — a branch outside the directions that grew (the same proposal as
 * its item W-B-P… in Awaiting action).
 */

import { cleanText, researchBranchRef, researchDirectionRef, researchPersonRef } from './research-link.js';
import { strings } from './strings.js';

/** `/status.features`: suggestions of new directions (`/status.suggest`, `/directions/suggest…`, `suggestion` in `POST /directions`). */
export const DIRECTIONS_SUGGEST_FEATURE = 'directions.suggest';
/** Most suggestions the research sends at once (at most 3 of a kind; the research decides). */
export const SUGGEST_MAX = 5;
/** Days after which a closed suggestion may come back by itself, when the research does not say. */
export const SUGGEST_AGAIN_DAYS_DEFAULT = 30;
/** Most closed suggestions taken from one answer. */
const CLOSED_MAX = 50;
/** Most people named under "Without parents". */
const PEOPLE_MAX = 5;

export type SuggestType = 'ends' | 'branch';
export type SuggestKind = 'ancestors' | 'descendants';

/** Why a closed suggestion came back by itself: what grew since it was closed. */
export interface SuggestBack {
    at: string;
    /** `ends`: more ancestors without parents; `gen`: a new highest generation; a branch: `tasks` or `persons`. */
    by: 'ends' | 'gen' | 'tasks' | 'persons';
    was: number;
    now: number;
}

/** The numbers a suggestion's "why" is made of. */
export interface SuggestWhy {
    /** `ends`: ancestors without parents. */
    ends?: number;
    /** `ends`: the generations of those ends from the tree's main person (it = 1), lowest first. */
    gens?: [number, number];
    /** `branch`: its tasks and people. */
    tasks?: number;
    persons?: number;
    /** `branch`: the direction it hangs on (G…). */
    nearest?: string;
}

export interface LineSuggestion {
    /** "S-A-P0062" / "S-B-P0031": a lasting key (its kind and person). */
    id: string;
    type: SuggestType;
    /** The person the direction would start from (REFN). */
    person: string;
    direction: SuggestKind;
    /** The research's name for it, in its own language ('' none: the app names it). */
    name?: string;
    why: SuggestWhy;
    /** `ends`: at most 5 of the ancestors without parents (REFN). */
    people?: string[];
    /** `ends`: the tasks a first run would propose (absent: not shown). */
    estimate?: { tasks: number };
    back?: SuggestBack;
    /** `branch`: the branch ("B-P0031"), sent with a direction made from it. */
    branch?: string;
    /** `branch`: its item in Awaiting action ("W-B-P0031"). */
    waiting?: string;
}

/** `/status.suggest`: the suggestions now. */
export interface LiveSuggest {
    /** When the research worked them out. */
    at: string;
    /** The research's version they were worked out from ('' not said). */
    head: string;
    /** A print of `items`: the same print, the same suggestions. */
    rev: string;
    items: LineSuggestion[];
    /** How many the person closed that would be valid now. */
    closed: number;
    /** Days after which a closed one may come back by itself. */
    againDays: number;
}

/** A closed suggestion (`GET /directions/suggest?closed=1`): the numbers it had when closed. */
export interface ClosedSuggestion {
    id: string;
    type: SuggestType;
    person: string;
    direction: SuggestKind;
    name?: string;
    at: string;
    why: SuggestWhy;
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

/** A whole count (0 and up), or null. */
const countOf = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, 10_000_000) : null;

/** A time the research said, or ''. */
const timeOf = (v: unknown): string => {
    const t = cleanText(v, 40);
    return t && Number.isFinite(Date.parse(t)) ? t : '';
};

/** A suggestion's key ("S-A-P0062", "S-B-P0031") and the kind it names, or null. */
export function suggestionRef(id: unknown): { id: string; type: SuggestType } | null {
    if (typeof id !== 'string') return null;
    const m = /^S-([AB])-P\d{1,7}$/.exec(id.trim());
    return m ? { id: id.trim(), type: m[1] === 'A' ? 'ends' : 'branch' } : null;
}

const KINDS: readonly string[] = ['ancestors', 'descendants'];
const BACK_BY: readonly string[] = ['ends', 'gen', 'tasks', 'persons'];

/** The numbers of a "why" its kind needs (`ends`: the ends; `branch`: the tasks), or null. */
function whyOf(value: unknown, type: SuggestType): SuggestWhy | null {
    const r = asRecord(value);
    if (!r) return null;
    if (type === 'ends') {
        const ends = countOf(r.ends);
        if (ends === null) return null;
        const g = Array.isArray(r.gens) ? r.gens : null;
        const from = countOf(g?.[0]);
        const to = countOf(g?.[1]);
        const gens: [number, number] | null = from && to ? [Math.min(from, to), Math.max(from, to)] : from ? [from, from] : null;
        return { ends, ...(gens ? { gens } : {}) };
    }
    const tasks = countOf(r.tasks);
    if (tasks === null) return null;
    const nearest = researchDirectionRef(r.nearest);
    return { tasks, persons: countOf(r.persons) ?? 0, ...(nearest ? { nearest } : {}) };
}

/** One suggestion of `items`, or null when its key, kind, person, direction or why are not the research's. */
export function sanitizeSuggestion(value: unknown): LineSuggestion | null {
    const r = asRecord(value);
    const ref = suggestionRef(r?.id);
    if (!r || !ref || r.type !== ref.type) return null;
    const person = researchPersonRef(r.person);
    const direction = typeof r.direction === 'string' && KINDS.includes(r.direction) ? r.direction as SuggestKind : null;
    const why = whyOf(r.why, ref.type);
    if (!person || !direction || !why) return null;
    const name = cleanText(r.name, 200);
    const people = ref.type === 'ends' && Array.isArray(r.people)
        ? [...new Set(r.people.slice(0, PEOPLE_MAX * 2).map(researchPersonRef).filter((p): p is string => !!p))].slice(0, PEOPLE_MAX) : [];
    const estimate = countOf(asRecord(r.estimate)?.tasks);
    const b = asRecord(r.back);
    const back: SuggestBack | null = b && typeof b.by === 'string' && BACK_BY.includes(b.by) && countOf(b.was) !== null && countOf(b.now) !== null
        ? { at: timeOf(b.at), by: b.by as SuggestBack['by'], was: countOf(b.was)!, now: countOf(b.now)! } : null;
    const branch = ref.type === 'branch' ? researchBranchRef(r.branch) : null;
    const waiting = ref.type === 'branch' && typeof r.waiting === 'string' && /^W-B-P\d{1,7}(-\d{1,7})?$/.test(r.waiting) ? r.waiting : null;
    return {
        id: ref.id, type: ref.type, person, direction,
        ...(name ? { name } : {}),
        why,
        ...(people.length ? { people } : {}),
        ...(estimate !== null && ref.type === 'ends' ? { estimate: { tasks: estimate } } : {}),
        ...(back ? { back } : {}),
        ...(branch ? { branch } : {}),
        ...(waiting ? { waiting } : {}),
    };
}

/**
 * `/status.suggest` (and the `suggest` of a close or reopen answer): at most 5 suggestions, each once, the
 * research's order kept; one of a kind or a direction the app does not know left out. Null: not said
 * (no `items`), an archive or an older research.
 */
export function sanitizeSuggest(value: unknown): LiveSuggest | null {
    const r = asRecord(value);
    if (!r || !Array.isArray(r.items)) return null;
    const items: LineSuggestion[] = [];
    const seen = new Set<string>();
    for (const raw of r.items.slice(0, SUGGEST_MAX * 4)) {
        if (items.length >= SUGGEST_MAX) break;
        const s = sanitizeSuggestion(raw);
        if (s && !seen.has(s.id)) { seen.add(s.id); items.push(s); }
    }
    const again = countOf(r.againDays);
    const head = cleanText(r.head, 64);
    return {
        at: timeOf(r.at),
        head: /^[0-9a-f]{7,64}$/i.test(head) ? head.toLowerCase() : '',
        rev: cleanText(r.rev, 64),
        items,
        closed: countOf(r.closed) ?? 0,
        againDays: again && again >= 1 && again <= 365 ? again : SUGGEST_AGAIN_DAYS_DEFAULT,
    };
}

/** The closed suggestions of `GET /directions/suggest?closed=1` (its `closed`), newest first as sent; wrong ones left out. */
export function sanitizeClosedSuggestions(value: unknown): ClosedSuggestion[] {
    if (!Array.isArray(value)) return [];
    const out: ClosedSuggestion[] = [];
    const seen = new Set<string>();
    for (const raw of value.slice(0, CLOSED_MAX * 2)) {
        if (out.length >= CLOSED_MAX) break;
        const r = asRecord(raw);
        const ref = suggestionRef(r?.id);
        if (!r || !ref || r.type !== ref.type || seen.has(ref.id)) continue;
        const person = researchPersonRef(r.person);
        const direction = typeof r.direction === 'string' && KINDS.includes(r.direction) ? r.direction as SuggestKind : null;
        const why = whyOf(r.why, ref.type);
        if (!person || !direction || !why) continue;
        seen.add(ref.id);
        const name = cleanText(r.name, 200);
        out.push({ id: ref.id, type: ref.type, person, direction, ...(name ? { name } : {}), at: timeOf(r.at), why });
    }
    return out;
}

/**
 * The suggestions to keep after a status: the ones held when the research says the same print (`rev`)
 * — so they are not drawn anew, and one taken here meanwhile (created, closed) stays gone — else the new ones.
 */
export function suggestAfterStatus(held: LiveSuggest | undefined, said: LiveSuggest | undefined): LiveSuggest | undefined {
    if (!said) return undefined;
    return held && held.rev && held.rev === said.rev ? held : said;
}

/** The suggestions without `id` (taken here: created or closed); the same object when it is not among them. */
export function withoutSuggestion(sg: LiveSuggest, id: string): LiveSuggest {
    return sg.items.some(x => x.id === id) ? { ...sg, items: sg.items.filter(x => x.id !== id) } : sg;
}

/** The suggestion's name: the research's, else as the direction form names one ("Ancestors: Kateřina Hrubá"). */
export function suggestionName(s: Pick<LineSuggestion, 'name' | 'direction'>, personName: string): string {
    if (s.name) return s.name;
    const L = strings.live;
    if (!personName) return '';
    return s.direction === 'ancestors' ? L.dirAutoAncestors(personName) : L.dirAutoDescendants(personName);
}

/**
 * Why it is suggested, made from the research's numbers (so in the app's language): open ends ("4 ancestors
 * without parents, generations 5–6"), a grown branch ("branch outside the directions: 14 tasks, +6 people"),
 * or, come back after it was closed, what grew since then.
 */
export function suggestionWhy(s: Pick<LineSuggestion, 'type' | 'why' | 'back'>): string {
    const L = strings.live;
    const b = s.back;
    if (b) {
        if (b.by === 'ends') return L.sugBackParents(Math.max(0, b.now - b.was));
        if (b.by === 'gen') return L.sugBackGen(b.now);
        if (b.by === 'tasks') return L.sugBackTasks(b.now);
        return L.sugBackPersons(Math.max(0, b.now - b.was));
    }
    if (s.type === 'ends') return L.sugWhyOpen(s.why.ends ?? 0, s.why.gens?.[0], s.why.gens?.[1]);
    return L.sugWhyBranch(s.why.tasks ?? 0, s.why.persons ?? 0);
}

/** "about 6 tasks" ('' without the research's estimate; a branch says its direction instead). */
export function suggestionEstimate(s: Pick<LineSuggestion, 'type' | 'estimate'>): string {
    return s.type === 'ends' && s.estimate ? strings.live.sugEstimate(s.estimate.tasks) : '';
}

/** What a screen reader hears for a suggestion: its kind, its name and why. */
export function suggestionAria(s: Pick<LineSuggestion, 'type' | 'why' | 'back' | 'direction'>, name: string): string {
    const kind = strings.live.sugKindAria(s.direction);
    return [kind.charAt(0).toLocaleUpperCase() + kind.slice(1), name, suggestionWhy(s)].filter(Boolean).join(', ');
}

/** The title of a suggestion's why: the ancestors without parents named ("Without parents: Jan Hrubý, … and 2 more"); '' none. */
export function suggestionPeopleTitle(s: Pick<LineSuggestion, 'people' | 'why'>, nameOf: (refn: string) => string): string {
    const names = (s.people ?? []).map(nameOf).filter(Boolean);
    if (names.length === 0) return '';
    const more = Math.max(0, (s.why.ends ?? 0) - names.length);
    return strings.live.sugPeopleTitle(names.join(', '), more);
}

/**
 * An answer in Awaiting action to a grown branch (its item W-B-P…: Add to the direction, Create a direction,
 * Leave as it is, Do not research): the suggestion of the same branch leaves the suggestions at once, as the
 * research takes it (spec 183 §5, D1: one proposal in both places). True when one left.
 */
export function dropSuggestionOfWaiting(s: { suggest?: LiveSuggest }, waitingId: string): boolean {
    const sg = s.suggest?.items.find(x => x.waiting === waitingId);
    if (!s.suggest || !sg) return false;
    s.suggest = withoutSuggestion(s.suggest, sg.id);
    return true;
}

/** A direction made from a branch (B-P…) some other way: the suggestion of that branch leaves too. True when one left. */
export function dropSuggestionOfBranch(s: { suggest?: LiveSuggest }, branchId: string): boolean {
    const sg = s.suggest?.items.find(x => x.type === 'branch' && x.branch === branchId);
    if (!s.suggest || !sg) return false;
    s.suggest = withoutSuggestion(s.suggest, sg.id);
    return true;
}

/**
 * A grown branch's suggestion taken (created, closed): its item in Awaiting action (W-B-P…) leaves at once
 * too (spec 183 §5, D1). True when one left; the id that left is the suggestion's `waiting`.
 */
export function dropWaitingOfSuggestion<W extends { id: string }>(s: { waiting: W[] }, sg: Pick<LineSuggestion, 'waiting'>): boolean {
    const id = sg.waiting;
    if (!id || !s.waiting.some(w => w.id === id)) return false;
    s.waiting = s.waiting.filter(w => w.id !== id);
    return true;
}

/** A suggestion in "Create all…" (spec 183 §6): skipped when an active direction of its person and kind is there. */
export interface BulkSuggestion {
    sg: LineSuggestion;
    /** The active direction of the same person and kind: not sent, said struck through. */
    skip?: { id: string; name: string };
}

/** The suggestions "Create all…" shows (the ones shown, in their order), each with the direction that makes it a duplicate. */
export function bulkSuggestions(items: readonly LineSuggestion[],
    directions: readonly { id: string; name: string; state: string; focus?: string; direction?: string }[]): BulkSuggestion[] {
    return items.map(sg => {
        const there = directions.find(d => d.state === 'active' && d.focus === sg.person && d.direction === sg.direction);
        return there ? { sg, skip: { id: there.id, name: there.name } } : { sg };
    });
}

/**
 * A refusal in "Create all…" that is the research's as a whole (an archive, busy after its second try, no
 * answer, a seal, a full disk, a newer tree, a server failure): the rest are not sent; any other (the person
 * unknown, a body it does not take) is that suggestion's own and the next one goes on.
 */
export function bulkRefusalStops(code: string): boolean {
    return ['archive', 'busy', 'network', 'held', 'locked', 'full', 'app-only', 'failed'].includes(code);
}
