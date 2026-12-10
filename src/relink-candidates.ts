/**
 * Who to relink a child to (spec 178 §15, K9): the groups of "Reassign…"
 * (a different parent) and the couples of "Move to another couple…".
 * Pure: works on the data, worked out once when a dialog opens (a tree of
 * thousands of people is walked once, never on a keystroke).
 */

import { StromData, Person, PersonId, PartnershipId, Partnership } from './types.js';
import { isPurePlaceholder } from './single-parent.js';
import { birthYearOf } from './tree-overview.js';
import { yearOf } from './dates.js';
import { normalizeSearchText } from './name-search.js';

/** The groups of the Reassign list, in their order: the other parent's partners, a fitting age, the others, born after the child. */
export const REASSIGN_GROUPS = ['partnersOfOther', 'fitAge', 'other', 'bornAfter'] as const;
export type ReassignGroup = typeof REASSIGN_GROUPS[number];

/** A parent is 15 to 50 years older than the child. */
export const FIT_AGE_MIN = 15;
export const FIT_AGE_MAX = 50;

export interface ReassignGrouping {
    /** The group of a candidate (a person not in the map: 'other'). */
    groupOf(id: PersonId): ReassignGroup;
    /** A partner of the parent who stays: that parent and the year of their marriage ("∞ Erik Berg 1886"). */
    marriedTo: ReadonlyMap<PersonId, { partnerId: PersonId; year: number | null }>;
}

/**
 * The groups of "Reassign…" for the link `oldParentId` → `childId`: the
 * partners of the parent who stays first, then people of a fitting age (born
 * 15–50 years before the child), then the others; people born after the child
 * last (they cannot be a parent). Without a known birth year of the child only
 * the partners of the parent who stays stand out.
 */
export function reassignGrouping(data: StromData, childId: PersonId, oldParentId: PersonId,
    candidates: readonly Person[]): ReassignGrouping {
    const child = data.persons[childId];
    const groups = new Map<PersonId, ReassignGroup>();
    const marriedTo = new Map<PersonId, { partnerId: PersonId; year: number | null }>();
    if (!child) return { groupOf: () => 'other', marriedTo };
    const childYear = birthYearOf(child)?.year ?? null;
    const stays = child.parentIds.find(pid => pid !== oldParentId && !isPurePlaceholder(data, pid));
    const partners = new Map<PersonId, number | null>();
    if (stays) {
        for (const uid of data.persons[stays]?.partnerships ?? []) {
            const u = data.partnerships[uid];
            if (!u) continue;
            const other = u.person1Id === stays ? u.person2Id : u.person1Id;
            if (other === oldParentId || isPurePlaceholder(data, other)) continue;
            if (!partners.has(other)) partners.set(other, yearOf(u.startDate));
        }
    }
    for (const p of candidates) {
        const year = birthYearOf(p)?.year ?? null;
        if (childYear !== null && year !== null && year > childYear) { groups.set(p.id, 'bornAfter'); continue; }
        if (stays && partners.has(p.id)) {
            groups.set(p.id, 'partnersOfOther');
            marriedTo.set(p.id, { partnerId: stays, year: partners.get(p.id) ?? null });
            continue;
        }
        if (childYear !== null && year !== null && year >= childYear - FIT_AGE_MAX && year <= childYear - FIT_AGE_MIN) {
            groups.set(p.id, 'fitAge');
        }
    }
    return { groupOf: id => groups.get(id) ?? 'other', marriedTo };
}

/** A couple to move a child to: both people, the wedding's year, how many children it has. */
export interface CoupleOption {
    id: PartnershipId;
    /** The man first (as the tree draws a couple), else the union's order. */
    aId: PersonId;
    bId: PersonId;
    label: string;
    year: number | null;
    children: number;
    /** The label and the year, normalized for the search. */
    search: string;
}

export interface MoveCouples {
    /** The child's parents now (stand-ins left out). */
    parents: PersonId[];
    /** The couple the child is under now, if any. */
    current: Partnership | null;
    /** Nearby: the parents' other unions, the unions of the parents' siblings, the grandparents' unions. */
    near: CoupleOption[];
    /** Every other couple of the tree, by the wedding's year (none last), then by name. */
    other: CoupleOption[];
}

/**
 * The couples "Move to another couple…" offers for `childId`: neither of the
 * two the child itself or one of its descendants (a cycle), no "?" stand-in,
 * no locked person, not the couple the child is under now. `nameOf` gives a
 * person's shown name.
 */
export function moveCoupleOptions(data: StromData, childId: PersonId, nameOf: (p: Person) => string,
    isLocked: (id: PersonId) => boolean = () => false): MoveCouples {
    const child = data.persons[childId];
    const empty: MoveCouples = { parents: [], current: null, near: [], other: [] };
    if (!child) return empty;
    const parents = child.parentIds.filter(pid => data.persons[pid] && !isPurePlaceholder(data, pid));
    const current = currentCouple(data, child);

    // The child and its descendants never become its parents.
    const barred = new Set<PersonId>([childId]);
    const stack: PersonId[] = [childId];
    while (stack.length) {
        for (const ch of data.persons[stack.pop()!]?.childIds ?? []) {
            if (!barred.has(ch)) { barred.add(ch); stack.push(ch); }
        }
    }
    const allParents = new Set(child.parentIds);
    const fits = (u: Partnership): boolean => {
        if (current && u.id === current.id) return false;
        const a = data.persons[u.person1Id];
        const b = data.persons[u.person2Id];
        if (!a || !b || a.id === b.id) return false;
        if (barred.has(a.id) || barred.has(b.id)) return false;
        if (isPurePlaceholder(data, a.id) || isPurePlaceholder(data, b.id)) return false;
        if (isLocked(a.id) || isLocked(b.id)) return false;
        // The same two people the child already has.
        if (allParents.has(a.id) && allParents.has(b.id)) return false;
        return true;
    };
    const option = (u: Partnership): CoupleOption => {
        const p1 = data.persons[u.person1Id];
        const p2 = data.persons[u.person2Id];
        const [a, b] = p1.gender !== 'male' && p2.gender === 'male' ? [p2, p1] : [p1, p2];
        const label = `${nameOf(a) || '?'} + ${nameOf(b) || '?'}`;
        const year = yearOf(u.startDate);
        return {
            id: u.id, aId: a.id, bId: b.id, label, year,
            children: u.childIds.filter(id => data.persons[id]).length,
            search: normalizeSearchText(`${label} ${year ?? ''}`),
        };
    };

    const seen = new Set<PartnershipId>();
    const near: CoupleOption[] = [];
    const take = (ids: readonly PersonId[]): void => {
        for (const pid of ids) {
            for (const uid of data.persons[pid]?.partnerships ?? []) {
                const u = data.partnerships[uid];
                if (!u || seen.has(u.id)) continue;
                seen.add(u.id);
                if (fits(u)) near.push(option(u));
            }
        }
    };
    if (current) seen.add(current.id);
    // The parents' other unions.
    take(parents);
    // The parents' siblings' unions (children of the grandparents, the parents themselves aside).
    const grand = [...new Set(parents.flatMap(pid => data.persons[pid]?.parentIds ?? []))]
        .filter(gid => data.persons[gid] && !isPurePlaceholder(data, gid));
    const uncles = [...new Set(grand.flatMap(gid => data.persons[gid]?.childIds ?? []))]
        .filter(id => !parents.includes(id) && !barred.has(id) && data.persons[id]);
    take(uncles);
    // The grandparents' unions.
    take(grand);

    const other: CoupleOption[] = [];
    for (const u of Object.values(data.partnerships)) {
        if (seen.has(u.id) || !fits(u)) continue;
        other.push(option(u));
    }
    other.sort((x, y) => {
        if (x.year !== y.year) {
            if (x.year === null) return 1;
            if (y.year === null) return -1;
            return x.year - y.year;
        }
        return x.label.localeCompare(y.label);
    });
    return { parents, current, near, other };
}

/** The union the child is under now: one holding it among its children with one of its parents, else its parents' union. */
export function currentCouple(data: StromData, child: Person): Partnership | null {
    const unions = Object.values(data.partnerships);
    const holding = unions.find(u => u.childIds.includes(child.id)
        && (child.parentIds.includes(u.person1Id) || child.parentIds.includes(u.person2Id)));
    if (holding) return holding;
    const [a, b] = child.parentIds;
    if (!a || !b) return null;
    return unions.find(u => (u.person1Id === a && u.person2Id === b) || (u.person1Id === b && u.person2Id === a)) ?? null;
}

/** The couples matching a query: every word of it in the couple's names or year (case and accents aside). */
export function filterCouples(list: readonly CoupleOption[], query: string): CoupleOption[] {
    const words = normalizeSearchText(query.trim()).split(/\s+/).filter(Boolean);
    if (!words.length) return [...list];
    return list.filter(c => words.every(w => c.search.includes(w)));
}
