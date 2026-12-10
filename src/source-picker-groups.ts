/**
 * The source picker's groups without a query (spec 178 §8): "Recently used"
 * (at most five), "From the family" (sources cited at the parents, partners,
 * siblings and children of whom the citation is for, with at whom), "Others"
 * (the rest, by title; none of the groups above repeated). And whether an
 * entry is titled after another person ("Birth – Erik Berg, 1851" offered
 * when citing Hanna Berg): its main action is then another page of the book.
 */

import type { Person, PersonId, Source, StromData } from './types.js';
import { personSourceIds, partnershipSourceIds } from './model-values.js';

/** Who a family source was cited at, as the picker says it: a relative by kind, or the parents' marriage. */
export type FamilyRelation = 'father' | 'mother' | 'parent' | 'brother' | 'sister' | 'sibling'
    | 'husband' | 'wife' | 'spouse' | 'son' | 'daughter' | 'child';

export type CitedAt = { kind: 'parents' } | { kind: FamilyRelation; personId: PersonId };

export interface PickerGroups {
    recent: Source[];
    family: { source: Source; at: CitedAt }[];
    others: Source[];
}

/** Every source a person cites: the person, the birth, the death and each of the person's events. */
function citedBy(p: Person): string[] {
    return [...personSourceIds(p), ...(p.events ?? []).flatMap(e => e.sourceIds ?? [])];
}

const byGender = (p: Person, male: FamilyRelation, female: FamilyRelation, other: FamilyRelation): FamilyRelation =>
    p.gender === 'male' ? male : p.gender === 'female' ? female : other;

/**
 * The sources cited at the family of `selfIds` (parents, the parents' marriage, siblings, partners,
 * children; never at `selfIds` themselves), each with the first place it was found at in that
 * order. A source cited at both parents (or at their marriage) is "at the parents". Reads only
 * the family's own records — never every person of the tree.
 */
export function familyCitations(data: StromData, selfIds: readonly PersonId[]): Map<string, CitedAt> {
    const out = new Map<string, CitedAt>();
    const self = new Set<PersonId>(selfIds);
    const persons = data.persons;
    const add = (ids: readonly string[], at: CitedAt) => {
        for (const id of ids) if (!out.has(id)) out.set(id, at);
    };
    const parentIds = new Set<PersonId>();
    const siblingIds = new Set<PersonId>();
    const partnerIds = new Set<PersonId>();
    const childIds = new Set<PersonId>();
    for (const id of selfIds) {
        const p = persons[id];
        if (!p) continue;
        for (const pid of p.parentIds) if (!self.has(pid)) parentIds.add(pid);
        for (const uid of p.partnerships) {
            const u = data.partnerships[uid];
            if (!u) continue;
            const other = u.person1Id === id ? u.person2Id : u.person1Id;
            if (!self.has(other)) partnerIds.add(other);
        }
        for (const cid of p.childIds) if (!self.has(cid)) childIds.add(cid);
    }
    for (const pid of parentIds) {
        for (const cid of persons[pid]?.childIds ?? []) if (!self.has(cid) && !childIds.has(cid)) siblingIds.add(cid);
    }
    // The parents: a source of both, or of their marriage, is the parents'.
    const parents = [...parentIds].map(id => persons[id]).filter((p): p is Person => !!p);
    if (parents.length >= 2) {
        const [a, b] = parents;
        const union = a.partnerships.map(uid => data.partnerships[uid]).find(u => !!u && (u.person1Id === b.id || u.person2Id === b.id));
        const ofB = new Set(citedBy(b));
        add([...(union ? partnershipSourceIds(union) : []), ...citedBy(a).filter(s => ofB.has(s))], { kind: 'parents' });
    }
    for (const p of parents) add(citedBy(p), { kind: byGender(p, 'father', 'mother', 'parent'), personId: p.id });
    for (const id of siblingIds) {
        const p = persons[id];
        if (p) add(citedBy(p), { kind: byGender(p, 'brother', 'sister', 'sibling'), personId: id });
    }
    for (const id of partnerIds) {
        const p = persons[id];
        if (p) add(citedBy(p), { kind: byGender(p, 'husband', 'wife', 'spouse'), personId: id });
    }
    for (const id of childIds) {
        const p = persons[id];
        if (p) add(citedBy(p), { kind: byGender(p, 'son', 'daughter', 'child'), personId: id });
    }
    return out;
}

/**
 * The picker's groups: the recent ones (in their order, at most `recentMax`), the family's
 * (by title) and the others (by title); a source already cited where the picker is (`already`)
 * nowhere, and none in two groups.
 */
export function pickerGroups(
    catalog: Record<string, Source>, already: ReadonlySet<string>, recentIds: readonly string[],
    family: ReadonlyMap<string, CitedAt>, recentMax = 5,
): PickerGroups {
    const byTitle = (a: Source, b: Source) => a.title.localeCompare(b.title);
    const shown = new Set<string>();
    const recent: Source[] = [];
    for (const id of recentIds) {
        const s = catalog[id];
        if (!s || already.has(id) || shown.has(id) || recent.length >= recentMax) continue;
        recent.push(s);
        shown.add(id);
    }
    const fam: { source: Source; at: CitedAt }[] = [];
    for (const [id, at] of family) {
        const s = catalog[id];
        if (!s || already.has(id) || shown.has(id)) continue;
        fam.push({ source: s, at });
        shown.add(id);
    }
    fam.sort((a, b) => byTitle(a.source, b.source));
    const others = Object.values(catalog).filter(s => !already.has(s.id) && !shown.has(s.id)).sort(byTitle);
    return { recent, family: fam, others };
}

/** A name as compared in a title: lower case, single spaces. */
function nameKey(text: string): string {
    return text.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

/** A title's words without the punctuation around them ("Erik Berg, 1851" → erik, berg, 1851). */
function titleWords(title: string): string[] {
    return title.toLocaleLowerCase().split(/\s+/)
        .map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
        .filter(w => w);
}

/** The persons by full name ("first last"), for a title's names; built once when the picker opens. */
export interface NameIndex {
    byName: Map<string, PersonId[]>;
    /** The most words a full name has. */
    maxWords: number;
}

export function buildNameIndex(persons: Record<string, Person>): NameIndex {
    const byName = new Map<string, PersonId[]>();
    let maxWords = 0;
    for (const p of Object.values(persons)) {
        if (p.isPlaceholder || !p.firstName || !p.lastName) continue;
        const key = nameKey(`${p.firstName} ${p.lastName}`);
        const ids = byName.get(key);
        if (ids) ids.push(p.id);
        else byName.set(key, [p.id]);
        maxWords = Math.max(maxWords, key.split(' ').length);
    }
    return { byName, maxWords };
}

/** The persons a title names by their full name ("Baptism of Ota Hora 1915" → Ota Hora). */
export function titleNamedPersons(title: string, index: NameIndex): PersonId[] {
    const words = titleWords(title);
    const found = new Set<PersonId>();
    for (let i = 0; i < words.length; i++) {
        for (let n = 2; n <= index.maxWords && i + n <= words.length; n++) {
            for (const id of index.byName.get(words.slice(i, i + n).join(' ')) ?? []) found.add(id);
        }
    }
    return [...found];
}

/**
 * Whether an entry is another person's record where the citation is for `selfIds`: its title
 * names someone by full name, and none of `selfIds` (their own marriage record names the other
 * partner too, and stays theirs).
 */
export function namesAnotherPerson(title: string, index: NameIndex, selfIds: readonly PersonId[]): boolean {
    const named = titleNamedPersons(title, index);
    return named.length > 0 && !named.some(id => selfIds.includes(id));
}
