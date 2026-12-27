/**
 * Unknown parents replaced by real ones (spec 204 §7): the tree has a joined
 * child under a "?" (or "? + ?") that says nothing but "not known", the
 * import knows who it is. The real parents take the stand-ins' place for the
 * whole family, brothers and sisters included, without a question. Only
 * where nothing else can be meant: a "?" with anything of its own, brothers
 * and sisters the import gives other parents, a sex that does not decide who
 * is who, or a link that would make a loop leave the conflict a question
 * (relationConflicts). Pure: works on the data.
 */

import { mergeOriginalIds } from '../import-origin.js';
import { fillPlaceholder } from '../single-parent.js';
import type { MergeState } from './types.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

/** Where a person of the import ends in the target (plan-rules.ts EndOf). */
type Ends = (sourceId: PersonId) => PersonId | 'new' | undefined;

export interface StandInFill {
    /** The tree's "?". */
    standIn: PersonId;
    /** The import's person who takes its place (the import's own "?" of the same family for one that stays unknown). */
    by: PersonId;
}

export interface FamilyFill {
    /** Every child of the "?" family (the tree's ids). */
    children: PersonId[];
    fills: StandInFill[];
}

/** What a "?" may carry and still say nothing: its links, and a file's ids and tags (they go to the real parent). */
const BLANK_PERSON_KEYS: ReadonlySet<string> = new Set(['id', 'firstName', 'lastName', 'gender', 'isPlaceholder', 'partnerships', 'parentIds', 'childIds',
    'originalIds', 'gedcomExtra', 'importId', 'addedAt', 'changedAt'] satisfies (keyof Person)[]);
/** The same for its family record. */
const BLANK_FAMILY_KEYS: ReadonlySet<string> = new Set(['id', 'person1Id', 'person2Id', 'childIds', 'status', 'isPrimary', 'forChild', 'noCouple', 'marriageUnrecorded',
    'originalIds', 'gedcomExtra', 'importId', 'researchId'] satisfies (keyof Partnership)[]);

function saysNothing(holder: object, blank: ReadonlySet<string>): boolean {
    return Object.entries(holder).every(([k, v]) => blank.has(k) || v === undefined || v === null || v === '' || v === false
        || (typeof v === 'object' && Object.keys(v as object).length === 0));
}

function isBlankPerson(p: Person | undefined): p is Person {
    return !!p && p.isPlaceholder && (!p.firstName || p.firstName === '?') && !p.lastName && p.parentIds.length === 0
        && p.partnerships.length <= 1 && saysNothing(p, BLANK_PERSON_KEYS);
}

/** Longer texts are never an id (and may be whole images). */
const ID_MAX = 200;

/**
 * The ids of "?" persons and their families named anywhere but in the family
 * links themselves: in an event, at a file, in a list, a mark… Such a "?"
 * means something to someone and is not replaced by itself.
 */
function namedElsewhere(data: StromData): Set<string> {
    const wanted = new Set<string>();
    for (const p of Object.values(data.persons)) {
        if (!p.isPlaceholder) continue;
        wanted.add(p.id);
        for (const uid of p.partnerships) wanted.add(uid);
    }
    const found = new Set<string>();
    const walk = (v: unknown): void => {
        if (typeof v === 'string') {
            if (v.length <= ID_MAX && wanted.has(v)) found.add(v);
        } else if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === 'object') {
            for (const [k, x] of Object.entries(v)) {
                if (wanted.has(k)) found.add(k);
                walk(x);
            }
        }
    };
    const rest = (holder: object, links: ReadonlySet<string>): void => {
        for (const [k, v] of Object.entries(holder)) if (!links.has(k)) walk(v);
    };
    const personLinks = new Set(['id', 'partnerships', 'parentIds', 'childIds', 'parentRelTypes', 'importedParents']);
    const familyLinks = new Set(['id', 'person1Id', 'person2Id', 'childIds']);
    for (const p of Object.values(data.persons)) rest(p, personLinks);
    for (const u of Object.values(data.partnerships)) rest(u, familyLinks);
    // Earlier merges name who they brought; their undo leaves out who is gone.
    rest(data, new Set(['persons', 'partnerships', 'merges']));
    return found;
}
const namedOf = new WeakMap<MergeState, { data: StromData; ids: Set<string> }>();

const known = (g: string | undefined): boolean => g === 'male' || g === 'female';
const differ = (a: string | undefined, b: string | undefined): boolean => known(a) && known(b) && a !== b;

/** The families of the tree whose "?" the import's parents replace, looked up by a child of the tree. */
export function standInFills(state: MergeState, ends: Ends): (child: PersonId) => FamilyFill | null {
    const tree = state.existingData;
    const source = state.incomingData;
    const memo = new Map<PersonId, FamilyFill | null>();
    let at: Map<PersonId, PersonId[]> | null = null;
    /** The import's persons that end at a person of the tree. */
    const sourcesAt = (id: PersonId): PersonId[] => {
        if (!at) {
            at = new Map();
            for (const s of Object.keys(source.persons) as PersonId[]) {
                const e = ends(s);
                if (e && e !== 'new') at.set(e, [...(at.get(e) ?? []), s]);
            }
        }
        return at.get(id) ?? [];
    };
    const named = (id: string): boolean => {
        let n = namedOf.get(state);
        if (!n || n.data !== tree) namedOf.set(state, n = { data: tree, ids: namedElsewhere(tree) });
        return n.ids.has(id);
    };
    /** Whether a child of the family is above `start` (a person of the import) in either tree. */
    const descendsFrom = (start: PersonId, kids: ReadonlySet<PersonId>): boolean => {
        const seen = new Set<string>();
        const queue: Array<{ s?: PersonId; t?: PersonId }> = [{ s: start }];
        for (let q = queue.pop(); q; q = queue.pop()) {
            const key = q.s ? `s:${q.s}` : `t:${q.t}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (q.s) {
                for (const p of source.persons[q.s]?.parentIds ?? []) if (ends(p)) queue.push({ s: p });
                const e = ends(q.s);
                if (e && e !== 'new') queue.push({ t: e });
            } else if (q.t) {
                if (kids.has(q.t)) return true;
                for (const p of tree.persons[q.t]?.parentIds ?? []) queue.push({ t: p });
                for (const s of sourcesAt(q.t)) queue.push({ s });
            }
        }
        return false;
    };

    const work = (child: PersonId): FamilyFill | null => {
        const mine = (tree.persons[child]?.parentIds ?? []).filter(id => !!tree.persons[id]);
        const blanks = mine.map(id => tree.persons[id]).filter(isBlankPerson);
        if (!blanks.length || mine.length > 2) return null;
        // The family: the "?" with the other parent, the same two parents for every child of either "?".
        const union = blanks[0].partnerships[0] ? tree.partnerships[blanks[0].partnerships[0]] : undefined;
        let children: PersonId[];
        if (union) {
            const two = new Set([union.person1Id, union.person2Id]);
            if (mine.length !== 2 || !mine.every(id => two.has(id)) || union.status !== 'married' || !saysNothing(union, BLANK_FAMILY_KEYS)) return null;
            if (blanks.some(q => q.partnerships[0] !== union.id)) return null;
            children = union.childIds.filter(id => !!tree.persons[id]);
        } else {
            if (mine.length !== 1) return null;
            children = [child];
        }
        const kids = new Set(children);
        if (!kids.has(child) || blanks.some(q => q.childIds.some(id => !kids.has(id)))) return null;
        for (const id of children) {
            const k = tree.persons[id];
            if (k.parentIds.length !== mine.length || !mine.every(p => k.parentIds.includes(p))) return null;
            if (blanks.some(q => (k.parentRelTypes?.[q.id] ?? 'biological') !== 'biological')) return null;
        }

        // Every parent the import gives any of these children, written or not.
        const blankIds = new Set(blanks.map(q => q.id));
        const real = mine.find(id => !blankIds.has(id));
        const keyOf = (id: PersonId): string => { const e = ends(id); return e && e !== 'new' ? `t:${e}` : `s:${id}`; };
        const incoming: Array<{ named: Set<string>; unknown: PersonId[] }> = [];
        const people = new Map<string, PersonId>();
        for (const id of children) for (const s of sourcesAt(id)) {
            const row = { named: new Set<string>(), unknown: [] as PersonId[] };
            for (const par of source.persons[s].parentIds) {
                const p = source.persons[par];
                if (!p) continue;
                const e = ends(par);
                // One "?" is already the tree's: the import does not know this family better.
                if (e && e !== 'new' && blankIds.has(e)) return null;
                if (p.isPlaceholder) { row.unknown.push(par); continue; }
                row.named.add(keyOf(par));
                if (!people.has(keyOf(par))) people.set(keyOf(par), par);
            }
            incoming.push(row);
        }
        const others = [...people].filter(([k]) => k !== `t:${real}`);
        if (!others.length || others.length > blanks.length) return null;
        const sexOf = (id: PersonId): string | undefined => source.persons[id]?.gender;
        // Surely not the parent the tree knows: beside them in the import, or of the other sex.
        if (real) for (const [k, id] of others) {
            if (incoming.some(r => r.named.has(k) && !r.named.has(`t:${real}`)) && !differ(sexOf(id), tree.persons[real].gender)) return null;
        }
        // Surely two people: parents of one child, or of the other sex.
        if (others.length === 2 && !incoming.some(r => others.every(([k]) => r.named.has(k))) && !differ(sexOf(others[0][1]), sexOf(others[1][1]))) return null;
        // A child the import gives two parents has all of those the family gets.
        if (incoming.some(r => r.named.size + r.unknown.length >= 2 && !others.every(([k]) => r.named.has(k)))) return null;

        const pairs: Array<[Person, PersonId]> = [];
        if (others.length === 2) {
            const [a, b] = others.map(o => o[1]);
            const swapped = differ(blanks[0].gender, sexOf(a)) || differ(blanks[1].gender, sexOf(b));
            pairs.push([blanks[0], swapped ? b : a], [blanks[1], swapped ? a : b]);
        } else {
            const by = others[0][1];
            const same = blanks.find(q => known(q.gender) && q.gender === sexOf(by)) ?? blanks.find(q => !differ(q.gender, sexOf(by))) ?? blanks[0];
            // A lone "?" of the other sex is the other parent.
            if (mine.length === 1 && differ(same.gender, sexOf(by))) return null;
            pairs.push([same, by]);
            // The other one stays unknown: one "?" of the two trees, not two.
            const rest = blanks.find(q => q !== same);
            const theirs = [...new Set(incoming.flatMap(r => r.unknown))];
            if (rest && theirs.length > 1) return null;
            if (rest && theirs.length === 1 && ends(by)) {
                const e = ends(theirs[0]);
                if (e && (e === 'new' || tree.persons[e]?.isPlaceholder)) pairs.push([rest, theirs[0]]);
            }
        }
        const fills = pairs.filter(([, by]) => !!ends(by)).map(([q, by]) => ({ standIn: q.id, by }));
        if (!fills.length || fills.some(f => descendsFrom(f.by, kids))) return null;
        // Someone of the import was joined with the "?" itself.
        if (blanks.some(q => sourcesAt(q.id).length > 0)) return null;
        if (blanks.some(q => named(q.id)) || (union && named(union.id))) return null;
        return { children, fills };
    };

    return child => {
        let f = memo.get(child);
        if (f === undefined) {
            f = work(child);
            for (const id of f?.children ?? [child]) memo.set(id, f);
        }
        return f;
    };
}

/**
 * Put the real parents in the place of the "?" in the merged tree. `by` is
 * the id in that tree. The couple the import brought takes the "?" family's
 * place (its order among the marriages, its file ids); without one the
 * family itself goes on with the real parent.
 */
export function writeStandInFills(data: StromData, fills: ReadonlyArray<{ standIn: PersonId; by: PersonId; children: readonly PersonId[] }>): void {
    for (const f of fills) {
        const stand = data.persons[f.standIn];
        const by = data.persons[f.by];
        if (!stand || !by || stand === by) continue;
        const unions = stand.partnerships.map(id => data.partnerships[id]).filter((u): u is Partnership => !!u).map(u => ({
            union: u, partner: u.person1Id === stand.id ? u.person2Id : u.person1Id,
            places: [u.person1Id, u.person2Id].map(id => ({ id, list: [...(data.persons[id]?.partnerships ?? [])] })),
        }));
        mergeOriginalIds(by, stand);
        fillPlaceholder(data, f.standIn, f.by, f.children);
        for (const { union, partner, places } of unions) {
            if (data.partnerships[union.id]) continue;
            const now = Object.values(data.partnerships).find(u => (u.person1Id === f.by && u.person2Id === partner) || (u.person2Id === f.by && u.person1Id === partner));
            if (!now) continue;
            mergeOriginalIds(now, union);
            if (union.isPrimary) now.isPrimary = true;
            const list = places.find(p => p.id === partner)?.list;
            const p = data.persons[partner];
            if (list && p) p.partnerships = inPlace(list, union.id, now.id, p.partnerships);
        }
    }
}

/** `now` with `next` where `old` was in the order before. */
function inPlace(before: readonly PartnershipId[], old: PartnershipId, next: PartnershipId, now: readonly PartnershipId[]): PartnershipId[] {
    const at = before.filter(id => id === old || (id !== next && now.includes(id))).indexOf(old);
    if (at < 0) return [...now];
    const rest = now.filter(id => id !== next);
    return [...rest.slice(0, at), next, ...rest.slice(at)];
}
