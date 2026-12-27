/**
 * The family book's structure (1031 §5.3, §5.4): which families get chapters,
 * in which order and under which lineage, and the cross-references the blocks
 * print ("→ ch. 7", "son from the family in ch. 3"). Pure; the lineages come
 * from src/lineage.ts and are never computed here.
 */

import { PartnershipId, PersonId, StromData } from './types.js';
import { giftCutIds, type GiftDepth } from './gift-tree.js';
import { buildLineages, familySet, LineageIndex, otherFamilyRods, Rod, RodId, rodLabels, rods, selection, Selection, SelectionSpec, withShownNames, type FamilyAxes, type FamilyRing } from './lineage.js';
import { familySpecOf, selectionPersonIds } from './view-selection.js';

/** What goes into the book (§4.2). */
export type BookSelectionSpec =
    | { kind: 'tree' }
    | { kind: 'rods'; rods: RodId[] }
    | { kind: 'ancestors' | 'descendants'; person: PersonId; generations?: number | 'all' }
    /** Chosen people (linked pages only, 1102 §4.1): families only where both partners are chosen. */
    | { kind: 'persons'; ids: PersonId[] }
    /** A person's family tree (spec 093 §10): the gift's cut of the person — told as chosen people. */
    | { kind: 'gift'; personId: PersonId; depth: GiftDepth; branches?: Record<PersonId, boolean> }
    /** A house (spec 030 §8): the town and the house as the tree writes them — the house's family across generations. */
    | { kind: 'house'; place: string; house: string }
    /** A person's family (spec 164, spec 166 O7): the circle (or own axes) of the window's selection — told as chosen people. */
    | { kind: 'family'; personId: PersonId; ring?: FamilyRing; axes?: FamilyAxes }
    /** A list of people (spec 084/136, spec 166 C29): its people as the list holds them now — told as chosen people. */
    | { kind: 'list'; listId: string };

/** One chapter: a family (a union) of the line. */
export interface BookChapter {
    no: number;
    unionId: PartnershipId;
    /** The lineage the chapter belongs to (null in a book of ancestors or descendants). */
    rodId: RodId | null;
    /** The generation, 1 = the oldest of its line / of the book. */
    gen: number;
    /** A childless union of a member: a subchapter (own number, indented in the contents). */
    sub: boolean;
    /** The partner the chapter follows: the lineage's member (the husband when both are). */
    memberId: PersonId | null;
}

export interface BookRodGroup {
    rod: Rod;
    label: string;
    chapters: BookChapter[];
}

export interface BookModel {
    index: LineageIndex;
    labels: Map<RodId, string>;
    spec: BookSelectionSpec;
    selection: Selection;
    /** The lineages told as chapters (tree and rods). */
    groups: BookRodGroup[];
    /** Every chapter in reading order. */
    chapters: BookChapter[];
    chapterOf: Map<PartnershipId, BookChapter>;
    /** The first chapter where the person is one of the couple. */
    ownChapter: Map<PersonId, number>;
    /** Every chapter where the person is one of the couple. */
    ownChapters: Map<PersonId, number[]>;
    /** The chapter of the family the person is a child of. */
    birthChapter: Map<PersonId, number>;
    /** The other families not told as chapters (whole tree only, see otherFamilyRods). */
    smallRods: Rod[];
    /** The people the book names (its index). */
    personIds: Set<PersonId>;
    /**
     * The chosen people no chapter tells, neither as one of the couple nor as a child (a book of chosen people:
     * a list, a person's family or family tree, a house, spec 166 C29): their place is "Other people" after the
     * chapters, by birth. Empty for the other choices.
     */
    otherIds: PersonId[];
    /** The people the book is about, as its title page and estimate count them: the chosen ones, else everyone it names. */
    toldIds: PersonId[];
    /** A member's generation within its lineage (1 = the root). */
    rodGeneration: (personId: PersonId) => number;
}

/** Each chosen person's generation relative to the person (parents −1, children +1, partners and siblings the same), within the chosen. */
function giftLevels(data: StromData, from: PersonId, members: ReadonlySet<PersonId>): Map<PersonId, number> {
    const level = new Map<PersonId, number>([[from, 0]]);
    const queue: PersonId[] = [from];
    for (let i = 0; i < queue.length; i++) {
        const id = queue[i];
        const p = data.persons[id];
        if (!p) continue;
        const l = level.get(id)!;
        const partners = p.partnerships.map(uid => data.partnerships[uid]).map(u => u && (u.person1Id === id ? u.person2Id : u.person1Id));
        const next: Array<[PersonId | undefined, number]> = [
            ...p.parentIds.map(n => [n, l - 1] as [PersonId, number]),
            ...p.childIds.map(n => [n, l + 1] as [PersonId, number]),
            ...partners.map(n => [n, l] as [PersonId | undefined, number]),
        ];
        for (const [n, nl] of next) {
            if (!n || !members.has(n) || level.has(n)) continue;
            level.set(n, nl);
            queue.push(n);
        }
    }
    return level;
}

/** The generation of each person of a house (spec 030 §8): 0 without a parent of the house, else one below the parent's. */
function houseLevels(data: StromData, ordered: readonly PersonId[], members: ReadonlySet<PersonId>): Map<PersonId, number> {
    const level = new Map<PersonId, number>();
    const visit = (id: PersonId, guard: Set<PersonId>): number => {
        const known = level.get(id);
        if (known !== undefined) return known;
        if (guard.has(id)) return 0;
        guard.add(id);
        const parents = (data.persons[id]?.parentIds ?? []).filter(p => members.has(p));
        const l = parents.length ? Math.max(...parents.map(p => visit(p, guard))) + 1 : 0;
        level.set(id, l);
        return l;
    };
    for (const id of ordered) visit(id, new Set());
    return level;
}

/** The lineage module's selection for the book's choice (a person's family tree: the gift's cut, its one evaluation). */
export function lineageSpec(spec: BookSelectionSpec, index: LineageIndex): SelectionSpec {
    switch (spec.kind) {
        case 'tree': return { kind: 'tree' };
        case 'rods': return { kind: 'rods', rodIds: spec.rods };
        case 'persons': return { kind: 'persons', personIds: spec.ids };
        case 'gift': return { kind: 'persons', personIds: [...giftCutIds(index, { recipients: [spec.personId], depth: spec.depth, branches: spec.branches ?? {} })] };
        case 'house': return { kind: 'house', place: spec.place, house: spec.house };
        case 'family': return { kind: 'persons', personIds: [...familySet(index, familySpecOf({ kind: 'family', personId: spec.personId, ...(spec.ring !== undefined ? { ring: spec.ring } : {}), ...(spec.axes ? { axes: spec.axes } : {}) }))] };
        case 'list': return { kind: 'persons', personIds: [...(selectionPersonIds(index.data, index, { kind: 'list', listId: spec.listId }) ?? [])] };
        default: return { kind: spec.kind, personId: spec.person, ...(typeof spec.generations === 'number' ? { generations: spec.generations } : {}) };
    }
}

/** The lineages a book of the whole tree tells as chapters; the rest is "Other families". */
export function chapterRods(index: LineageIndex): Rod[] {
    const all = rods(index);
    const big = all.filter(r => !r.small && r.familyIds.length > 0);
    // A small tree without any big lineage still gets chapters.
    return big.length ? big : all.filter(r => r.familyIds.length > 0);
}

/**
 * A book's text under "Leave out the living" (spec 151 P2, story 4): the tree
 * without the living (omitLivingForText) and its lineages.
 */
export interface BookTextTree {
    data: StromData;
    index: LineageIndex;
}

/**
 * The book's model. `text` (under "Leave out the living"): the book of the
 * whole tree or of lineages is the book of `text.data`; any other choice is
 * made on the whole tree (a living person's ancestors are reached through
 * the person) and keeps only what `text.data` has (withoutLeftOut).
 */
export function buildBookModel(
    data: StromData, spec: BookSelectionSpec, prebuilt?: LineageIndex, text?: BookTextTree, hidden?: ReadonlySet<PersonId>,
): BookModel {
    if (text && (spec.kind === 'tree' || spec.kind === 'rods')) return buildBookModel(text.data, spec, text.index);
    const model = buildWholeBookModel(data, spec, prebuilt, hidden);
    return text ? withoutLeftOut(model, text) : model;
}

/** `hidden`: the living the book protects; the lineages' names take nothing of theirs (rodLabels, spec 166 D-b). */
function buildWholeBookModel(data: StromData, spec: BookSelectionSpec, prebuilt?: LineageIndex, hidden?: ReadonlySet<PersonId>): BookModel {
    const index = withShownNames(prebuilt && prebuilt.data === data ? prebuilt : buildLineages(data), hidden);
    const labels = rodLabels(index, hidden);
    const sel = selection(index, lineageSpec(spec, index));
    const chapters: BookChapter[] = [];
    const chapterOf = new Map<PartnershipId, BookChapter>();
    const groups: BookRodGroup[] = [];
    let smallRods: Rod[] = [];

    const depthCache = new Map<PersonId, number>();
    const rodGeneration = (pid: PersonId): number => {
        const known = depthCache.get(pid);
        if (known !== undefined) return known;
        const rod = index.rodByPerson.get(pid) ?? null;
        const chain: PersonId[] = [];
        let cur: PersonId | null = pid;
        let base = 0;
        const guard = new Set<PersonId>();
        while (cur && !guard.has(cur)) {
            guard.add(cur);
            const cached = depthCache.get(cur);
            if (cached !== undefined) { base = cached; break; }
            chain.push(cur);
            const up: PersonId | null = index.lineParent.get(cur) ?? null;
            if (!up || (index.rodByPerson.get(up) ?? null) !== rod) { base = 0; break; }
            cur = up;
        }
        for (let i = chain.length - 1; i >= 0; i--) depthCache.set(chain[i], ++base);
        return depthCache.get(pid) ?? 1;
    };

    const add = (unionId: PartnershipId, rodId: RodId | null, gen: number, memberId: PersonId | null): BookChapter | null => {
        if (chapterOf.has(unionId)) return null;
        const u = data.partnerships[unionId];
        if (!u) return null;
        const ch: BookChapter = { no: chapters.length + 1, unionId, rodId, gen, sub: u.childIds.length === 0, memberId };
        chapters.push(ch);
        chapterOf.set(unionId, ch);
        return ch;
    };

    const memberOf = (unionId: PartnershipId, members: (id: PersonId) => boolean): PersonId | null => {
        const u = data.partnerships[unionId];
        if (!u) return null;
        const both = [u.person1Id, u.person2Id].filter(id => !!id && members(id));
        if (both.length > 1) return both.find(id => data.persons[id]?.gender === 'male') ?? both[0];
        return both[0] ?? null;
    };

    if (spec.kind === 'tree' || spec.kind === 'rods') {
        const told = spec.kind === 'tree'
            ? chapterRods(index)
            : spec.rods.map(id => index.rods.get(id)).filter((r): r is Rod => !!r);
        for (const rod of told) {
            const members = new Set(rod.memberIds);
            const group: BookRodGroup = { rod, label: labels.get(rod.id) ?? rod.name, chapters: [] };
            for (const uid of rod.familyIds) {
                const m = memberOf(uid, id => members.has(id));
                const ch = add(uid, rod.id, m ? rodGeneration(m) : 1, m);
                if (ch) group.chapters.push(ch);
            }
            groups.push(group);
        }
        if (spec.kind === 'tree') {
            const toldIds = new Set(told.map(r => r.id));
            smallRods = otherFamilyRods(index).filter(r => !toldIds.has(r.id) && r.realMemberCount > 0);
        }
    } else if (isChosenBook(spec)) {
        // Chosen people (a person's family tree, a person's family, a list and a house too): the families of two chosen partners, oldest first.
        const members = new Set(sel.memberIds);
        // A person's family tree and family count their generations from the oldest ancestors (spec 093 §10), a house from its oldest people.
        const level = spec.kind === 'gift' || spec.kind === 'family' ? giftLevels(data, spec.personId, members)
            : spec.kind === 'house' ? houseLevels(data, sel.memberIds, members) : null;
        const top = level ? Math.min(0, ...level.values()) : 0;
        for (const uid of sel.familyIds) {
            const m = memberOf(uid, id => members.has(id));
            add(uid, null, level && m ? (level.get(m) ?? top) - top + 1 : 1, m);
        }
    } else {
        const members = new Set(sel.memberIds);
        const dist = new Map<PersonId, number>();
        dist.set(spec.person, 0);
        // The selection lists people generation by generation (ancestors) or line by line (descendants).
        for (const id of sel.memberIds) {
            const d = dist.get(id);
            if (d === undefined) continue;
            const p = data.persons[id];
            if (!p) continue;
            const next = spec.kind === 'ancestors' ? p.parentIds : p.childIds;
            for (const n of next) if (members.has(n) && !dist.has(n)) dist.set(n, d + 1);
        }
        const maxD = Math.max(0, ...dist.values());
        const families = spec.kind === 'ancestors' ? [...sel.familyIds].reverse() : sel.familyIds;
        for (const uid of families) {
            const m = memberOf(uid, id => members.has(id));
            const d = m ? dist.get(m) ?? 0 : 0;
            add(uid, null, spec.kind === 'ancestors' ? maxD - d + 1 : d + 1, m);
        }
    }

    const refs = chapterRefs(data, chapters);
    for (const g of groups) for (const id of g.rod.memberIds) if (data.persons[id]) refs.personIds.add(id);
    if (spec.kind !== 'tree' && spec.kind !== 'rods') for (const id of sel.memberIds) refs.personIds.add(id);

    return {
        index, labels, spec, selection: sel, groups, chapters, chapterOf, ...refs, ...chosenPlaces(data, spec, sel.memberIds, refs), smallRods, rodGeneration,
    };
}

/** A book of chosen people (persons, a list, a person's family or family tree, a house): its people are the chosen ones. */
export function isChosenBook(spec: BookSelectionSpec): spec is Extract<BookSelectionSpec, { kind: 'persons' | 'gift' | 'house' | 'family' | 'list' }> {
    return spec.kind === 'persons' || spec.kind === 'gift' || spec.kind === 'house' || spec.kind === 'family' || spec.kind === 'list';
}

/**
 * Where the chosen people stand (spec 166 C29): every chosen person has a place in the book, as one of a
 * chapter's couple, as a chapter's child, else among "Other people"; the book counts the chosen ones. Any other
 * choice counts everyone it names and has no other people.
 */
function chosenPlaces(
    data: StromData, spec: BookSelectionSpec, memberIds: readonly PersonId[],
    refs: Pick<BookModel, 'ownChapters' | 'birthChapter' | 'personIds'>,
): Pick<BookModel, 'otherIds' | 'toldIds'> {
    const real = (id: PersonId): boolean => !!data.persons[id] && !data.persons[id].isPlaceholder;
    if (!isChosenBook(spec)) return { otherIds: [], toldIds: [...refs.personIds].filter(real) };
    const toldIds = memberIds.filter(real);
    const otherIds = toldIds.filter(id => !refs.ownChapters.has(id) && !refs.birthChapter.has(id));
    return { otherIds, toldIds };
}

/** Who is in which chapter: as one of the couple, as a child; the people the chapters name. */
function chapterRefs(data: StromData, chapters: readonly BookChapter[]): Pick<BookModel, 'ownChapter' | 'ownChapters' | 'birthChapter' | 'personIds'> {
    const ownChapters = new Map<PersonId, number[]>();
    const birthChapter = new Map<PersonId, number>();
    const personIds = new Set<PersonId>();
    for (const ch of chapters) {
        const u = data.partnerships[ch.unionId];
        for (const id of [u.person1Id, u.person2Id]) {
            if (!id || !data.persons[id]) continue;
            personIds.add(id);
            const list = ownChapters.get(id) ?? [];
            list.push(ch.no);
            ownChapters.set(id, list);
        }
        for (const cid of u.childIds) {
            if (!data.persons[cid]) continue;
            personIds.add(cid);
            if (!birthChapter.has(cid)) birthChapter.set(cid, ch.no);
        }
    }
    const ownChapter = new Map<PersonId, number>([...ownChapters].map(([id, list]) => [id, list[0]]));
    return { ownChapter, ownChapters, birthChapter, personIds };
}

/**
 * The model of a choice made on the whole tree, kept to `text` (spec 151 P2,
 * story 4): only the chapters whose family `text` still has, in the same
 * order, numbered again, their generations counted from the first one left
 * (a book of a living person's ancestors starts with the deceased ones), a
 * chapter without a child left a subchapter, the people and the selection of
 * `text` only, its lineages.
 */
function withoutLeftOut(model: BookModel, text: BookTextTree): BookModel {
    const t = text.data;
    const real = (id: PersonId | null | undefined): id is PersonId => !!id && !!t.persons[id] && !t.persons[id].isPlaceholder;
    const kept = model.chapters.filter(ch => !!t.partnerships[ch.unionId]);
    const shift = kept.length ? Math.min(...kept.map(ch => ch.gen)) - 1 : 0;
    const chapters: BookChapter[] = kept.map((ch, i) => {
        const u = t.partnerships[ch.unionId];
        const memberId = real(ch.memberId) ? ch.memberId : [u.person1Id, u.person2Id].find(real) ?? null;
        return { ...ch, no: i + 1, gen: ch.gen - shift, sub: u.childIds.length === 0, memberId };
    });
    const chapterOf = new Map<PartnershipId, BookChapter>(chapters.map(ch => [ch.unionId, ch]));
    const refs = chapterRefs(t, chapters);
    const sel = model.selection;
    const inText = (id: PersonId): boolean => !!t.persons[id];
    const memberIds = sel.memberIds.filter(inText);
    for (const id of memberIds) refs.personIds.add(id);
    const selection: Selection = {
        memberIds, spouseIds: sel.spouseIds.filter(inText), personIds: sel.personIds.filter(inText),
        familyIds: sel.familyIds.filter(uid => !!t.partnerships[uid]),
    };
    return {
        ...model, index: text.index, labels: rodLabels(text.index), selection, groups: [], chapters, chapterOf, ...refs,
        ...chosenPlaces(t, model.spec, memberIds, refs), smallRods: [],
    };
}
