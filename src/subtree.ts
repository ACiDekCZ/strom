/**
 * Extract a self-contained tree from a subset of persons — the data behind the
 * "make a new tree from the current view" action.
 *
 * WYSIWYG with minimal glue: the caller passes the persons that are currently
 * visible (renderer.positions). We keep exactly those, plus we pull in the
 * OTHER partner of any kept couple that has a kept child, so children never end
 * up half-orphaned in the new tree. Relationships and partnerships pointing
 * outside the kept set are dropped (those persons simply become roots/leaves),
 * so the result is internally consistent and passes validation.
 */

import { StromData, Person, PersonId, Partnership, PartnershipId, EventParticipant, Attachment, Source, PlaceGeo } from './types.js';
import { personSourceIds, partnershipSourceIds } from './model-values.js';
import { placeKey } from './places.js';
import { allMedia, mediaSourceIds, placePartnershipId, placePersonId, pruneMedia } from './media.js';
import { dismissalsWithin } from './quality-dismiss.js';
import { cleanLineageOverrides, lineNamesWithout } from './lineage.js';
import { placeRecordsFor } from './place-records.js';
import { placeAliasesFor } from './place-groups.js';
import { pruneImportOrigin } from './import-origin.js';
import { subsetForSubtree } from './person-lists-data.js';
import { housesFor } from './houses.js';
import { workingCopySha } from './ged-lists.js';
import { itemListWithin } from './item-lists.js';
import { ruleListRefs } from './person-list-rules.js';
import { isItemList } from './list-kinds.js';

/**
 * A tree read once for many subtrees of it (the split into families cuts
 * thousands): its lists, and where each person's unions stand in them, so a
 * subtree costs what it keeps, not the whole tree. For one state of the tree.
 */
export interface SubtreeSource {
    unions: [PartnershipId, Partnership][];
    /** A person's unions as indexes of `unions`, ascending. */
    unionsOf: Map<PersonId, number[]>;
    /** The unions of all of `ids`, each once, ascending. */
    unionsOfAll(ids: Iterable<PersonId>): number[];
    media: Attachment[];
    sources: [string, Source][];
    places: [string, PlaceGeo][];
    /** The files of these people and couples, in the tree's order (still to be asked whether they are kept). */
    mediaOf(personIds: Iterable<string>, unionIds: Iterable<string>): Attachment[];
    /** `files` and the documents of `sourceIds`, in the tree's order. */
    mediaWithSources(files: Iterable<Attachment>, sourceIds: Iterable<string>): Attachment[];
    /** The sources (the places) of these keys, in the tree's order. */
    sourcesOf(ids: Iterable<string>): [string, Source][];
    placesOf(keys: Iterable<string>): [string, PlaceGeo][];
}

/** The entries of a list at the indexes found for `keys`, each once, in the list's order. */
function entriesAt<T>(list: readonly T[], index: ReadonlyMap<string, readonly number[]>, keys: Iterable<string>, also: Iterable<number> = []): T[] {
    const at = new Set(also);
    for (const key of keys) for (const i of index.get(key) ?? []) at.add(i);
    return [...at].sort((a, b) => a - b).map(i => list[i]);
}

/** Where each key stands in a list. */
function indexBy<T>(list: readonly T[], keysOf: (entry: T) => Iterable<string>): Map<string, number[]> {
    const index = new Map<string, number[]>();
    list.forEach((entry, i) => {
        for (const key of keysOf(entry)) {
            const known = index.get(key);
            if (known) known.push(i); else index.set(key, [i]);
        }
    });
    return index;
}

export function subtreeSource(data: StromData): SubtreeSource {
    const unions = Object.entries(data.partnerships) as [PartnershipId, Partnership][];
    const unionsOf = new Map<PersonId, number[]>();
    unions.forEach(([, u], i) => {
        for (const id of new Set([u.person1Id, u.person2Id])) {
            const list = unionsOf.get(id);
            if (list) list.push(i); else unionsOf.set(id, [i]);
        }
    });
    const media = allMedia(data);
    const sources = Object.entries(data.sources ?? {});
    const places = Object.entries(data.places ?? {});
    const byPerson = indexBy(media, a => a.places.flatMap(pl => placePersonId(pl) ?? []));
    const byUnion = indexBy(media, a => a.places.flatMap(pl => placePartnershipId(pl) ?? []));
    const bySource = indexBy(media, mediaSourceIds);
    const mediaAt = new Map(media.map((a, i) => [a, i]));
    const sourceAt = indexBy(sources, ([id]) => [id]);
    const placeAt = indexBy(places, ([key]) => [key]);
    return {
        unions,
        unionsOf,
        unionsOfAll: ids => {
            const out = new Set<number>();
            for (const id of ids) for (const i of unionsOf.get(id) ?? []) out.add(i);
            return [...out].sort((a, b) => a - b);
        },
        media,
        sources,
        places,
        mediaOf: (personIds, unionIds) => {
            const ofUnions = entriesAt(media, byUnion, unionIds).map(a => mediaAt.get(a)!);
            return entriesAt(media, byPerson, personIds, ofUnions);
        },
        mediaWithSources: (files, sourceIds) => entriesAt(media, bySource, sourceIds, [...files].map(a => mediaAt.get(a)!)),
        sourcesOf: ids => entriesAt(sources, sourceAt, ids),
        placesOf: keys => entriesAt(places, placeAt, keys),
    };
}

/**
 * The people a subtree of `seedIds` keeps: the seeds plus the glue — for any
 * partnership with a kept child and one kept partner, the missing partner,
 * so the child keeps both parents. What extractSubtree copies, and what the
 * step "who to take" of Join counts before the guide opens (spec 139 §6.1).
 */
export function subtreePersonIds(data: StromData, seedIds: ReadonlySet<PersonId>, source?: SubtreeSource): Set<PersonId> {
    const kept = new Set<PersonId>(seedIds);
    if (source) {
        // The same walk over the unions of the kept people only, in the data's order; a partner glued on brings theirs.
        const todo = source.unionsOfAll(kept);
        for (let i = 0; i < todo.length; i++) {
            const union = source.unions[todo[i]][1];
            const p1In = kept.has(union.person1Id);
            if (p1In === kept.has(union.person2Id) || !union.childIds.some(c => seedIds.has(c))) continue;
            const glued = p1In ? union.person2Id : union.person1Id;
            kept.add(glued);
            for (const at of source.unionsOf.get(glued) ?? []) {
                if (at <= todo[i]) continue;
                let k = i + 1;
                while (k < todo.length && todo[k] < at) k++;
                if (todo[k] !== at) todo.splice(k, 0, at);
            }
        }
        return kept;
    }
    for (const union of Object.values(data.partnerships)) {
        const p1In = kept.has(union.person1Id);
        const p2In = kept.has(union.person2Id);
        if (p1In === p2In) continue;               // both in or both out — nothing to glue
        const hasKeptChild = union.childIds.some(c => seedIds.has(c));
        if (hasKeptChild) kept.add(p1In ? union.person2Id : union.person1Id);
    }
    return kept;
}

/** How many people (no "?" stand-ins) the glue adds to `seedIds` — the partners that come along. */
export function subtreeGlueCount(data: StromData, seedIds: ReadonlySet<PersonId>): number {
    let n = 0;
    for (const id of subtreePersonIds(data, seedIds)) {
        if (!seedIds.has(id) && data.persons[id] && !data.persons[id].isPlaceholder) n++;
    }
    return n;
}

/**
 * Build a deep-copied StromData containing only `seedIds` (plus glue partners),
 * with every relationship/partnership restricted to the kept set. Sources are
 * carried along only where still cited; the source catalog is pruned to what
 * remains referenced.
 */
export function extractSubtree(data: StromData, seedIds: ReadonlySet<PersonId>, opts: { glue?: boolean; source?: SubtreeSource } = {}): StromData {
    // 1. The seeds with the glue partners (`glue: false`: the seeds alone — a tree without the living, spec 151 P2).
    const kept = opts.glue === false ? new Set<PersonId>(seedIds) : subtreePersonIds(data, seedIds, opts.source);
    const source = opts.source;
    const media = source?.media ?? allMedia(data);

    // 2. Copy the kept persons, restricting relationship links to the kept set.
    const persons: Record<string, Person> = {};
    for (const id of kept) {
        const src = data.persons[id];
        if (!src) continue;
        const copy: Person = structuredClone(src);
        copy.parentIds = copy.parentIds.filter(pid => kept.has(pid));
        copy.childIds = copy.childIds.filter(cid => kept.has(cid));
        if (copy.parentRelTypes) {
            for (const key of Object.keys(copy.parentRelTypes)) {
                if (!kept.has(key as PersonId)) delete copy.parentRelTypes[key as PersonId];
            }
        }
        // A linked godparent/witness who stays in the other half keeps their
        // written name instead of a dangling id — the record loses the link,
        // not the fact.
        for (const ev of copy.events ?? []) {
            snapshotDepartedParticipants(ev.participants, kept, data);
        }
        copy.partnerships = [];   // rebuilt below from the kept partnerships
        persons[id] = copy;
    }

    // 3. Keep partnerships whose BOTH partners survived; restrict their children.
    const partnerships: Record<string, Partnership> = {};
    const unions = source ? source.unionsOfAll(kept).map(i => source.unions[i])
        : Object.entries(data.partnerships) as [PartnershipId, Partnership][];
    for (const [uid, union] of unions) {
        if (!kept.has(union.person1Id) || !kept.has(union.person2Id)) continue;
        const copy: Partnership = structuredClone(union);
        copy.childIds = copy.childIds.filter(c => kept.has(c));
        // Wedding witnesses follow the same rule as event participants.
        snapshotDepartedParticipants(copy.participants, kept, data);
        for (const ev of copy.events ?? []) snapshotDepartedParticipants(ev.participants, kept, data);
        partnerships[uid] = copy;
        persons[union.person1Id]?.partnerships.push(uid);
        persons[union.person2Id]?.partnerships.push(uid);
    }
    // Each person's unions in the person's own order (an order of the
    // marriages set by hand is that order, spec 152); with one marriage
    // left there is no order to keep.
    for (const [id, copy] of Object.entries(persons) as [PersonId, Person][]) {
        const own = data.persons[id]?.partnerships ?? [];
        const rank = new Map(own.map((uid, i) => [uid, i]));
        copy.partnerships.sort((a, b) => ((rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity)) || 0);
        if (copy.partnerships.length < 2) delete copy.marriageOrderManual;
    }

    // 4. Prune the source catalog to citations that still exist.
    const usedSources = new Set<string>();
    for (const p of Object.values(persons)) {
        personSourceIds(p).forEach(s => usedSources.add(s));
        p.events?.forEach(ev => ev.sourceIds?.forEach(s => usedSources.add(s)));
    }
    // The files of the kept people and couples, with the sources they are documents of.
    const mine = source ? source.mediaOf(Object.keys(persons), Object.keys(partnerships)) : media;
    const keptMedia = new Set(mine.filter(a => a.places.some(pl => {
        const pid = placePersonId(pl);
        const uid = placePartnershipId(pl);
        return (!!pid && !!persons[pid]) || (!!uid && !!partnerships[uid]);
    })));
    for (const a of keptMedia) mediaSourceIds(a).forEach(s => usedSources.add(s));
    for (const u of Object.values(partnerships)) {
        partnershipSourceIds(u).forEach(s => usedSources.add(s));
    }
    const result: StromData = {
        persons: persons as StromData['persons'],
        partnerships: partnerships as StromData['partnerships'],
    };
    if (data.sources) {
        const sources: StromData['sources'] = {};
        const keptAttachments = new Set([...keptMedia].map(a => a.id));
        for (const [sid, src] of source?.sourcesOf(usedSources) ?? Object.entries(data.sources)) {
            if (!usedSources.has(sid)) continue;
            const copy = structuredClone(src);
            // The page an excerpt was cut from may belong to someone left
            // behind: the excerpt stays, only its re-crop link goes.
            for (const exc of copy.excerpts ?? []) {
                if (exc.fromAttachmentId && !keptAttachments.has(exc.fromAttachmentId)) {
                    delete exc.fromAttachmentId;
                    delete exc.region;
                }
            }
            sources[sid] = copy;
        }
        if (Object.keys(sources).length > 0) result.sources = sources;
    }
    // The files go along with the places they keep (a source's document with its kept source too).
    for (const a of source ? source.mediaWithSources(keptMedia, Object.keys(result.sources ?? {})) : media) {
        if (keptMedia.has(a) || mediaSourceIds(a).some(sid => !!result.sources?.[sid])) (result.media ??= {})[a.id] = structuredClone(a);
    }
    pruneMedia(result);

    // 5. Tree-level registries travel with the new tree. Coordinates are pruned
    //    to places the kept persons still use; surname groups are cheap facts
    //    about names and come along whole — an unused group is not wrong.
    if (data.places) {
        const usedPlaces = collectSubtreePlaceKeys(result);
        const places: NonNullable<StromData['places']> = {};
        for (const [key, geo] of source?.placesOf(usedPlaces) ?? Object.entries(data.places)) {
            if (usedPlaces.has(key)) places[key] = structuredClone(geo);
        }
        if (Object.keys(places).length > 0) result.places = places;
    }
    // The research's place records of the places the kept persons use.
    if (data.placeRefs) {
        const picked = placeRecordsFor(data, collectSubtreePlaceKeys(result));
        if (picked.placeRecords) result.placeRecords = structuredClone(picked.placeRecords);
        if (picked.placeRefs) result.placeRefs = picked.placeRefs;
    }
    // Other names of the places the kept persons use.
    if (data.placeAliases) {
        const aliases = placeAliasesFor(data, collectSubtreePlaceKeys(result));
        if (aliases) result.placeAliases = structuredClone(aliases);
    }
    if (data.surnameVariants && data.surnameVariants.length > 0) {
        result.surnameVariants = structuredClone(data.surnameVariants);
    }
    // Rejected spelling suggestions are about names, like the groups: whole.
    // A "not an error" mark goes along when all its people do.
    if (data.surnameRejections && data.surnameRejections.length > 0) {
        result.surnameRejections = structuredClone(data.surnameRejections);
    }
    const marks = dismissalsWithin(data.qualityDismissed, id => !!persons[id as PersonId]);
    if (marks) result.qualityDismissed = marks;
    // Lineage corrections of the people who came along (cleanLineageOverrides
    // keeps the ids inside the new tree only).
    // …and a lineage's name given by hand stays with the part that came along.
    const names = lineNamesWithout(data, id => !persons[id]);
    const lineage = cleanLineageOverrides(result, { ...data.lineageOverrides, names });
    if (lineage) result.lineageOverrides = lineage;
    if (data.researchAsOf) result.researchAsOf = data.researchAsOf;
    if (data.researchDirections) result.researchDirections = data.researchDirections;
    // The saved views of the Table view are about columns, not people: whole.
    if (data.tableViews?.length) result.tableViews = structuredClone(data.tableViews);
    if (data.personListsDropped?.length) result.personListsDropped = [...data.personListsDropped];
    // The GEDCOM files the tree was loaded from come along; marks of parent
    // links to people left behind go (pruneImportOrigin).
    if (data.imports?.length) result.imports = structuredClone(data.imports);
    pruneImportOrigin(result);
    // What was said about houses (spec 030): only the houses the part still has.
    const houses = housesFor(result, data.houses);
    if (houses) result.houses = houses;
    // Lists of people (spec 084 §7): a fixed list keeps the people who came
    // along (none = no list); an automatic one works on what the part has. A
    // list of houses or files keeps those of the part (spec 191), an empty one
    // a rule leads to stays too: no rule loses its list (spec 202).
    const led = new Set((data.personLists ?? []).flatMap(l => (l.custom?.root ? ruleListRefs(l.custom.root) : [])));
    const lists = subsetForSubtree(data.personLists, new Set(Object.keys(persons)),
        l => (isItemList(l) ? itemListWithin(data, result, l, workingCopySha, led.has(l.id)) : null));
    if (lists) result.personLists = lists;
    return result;
}

/**
 * A participant linked to someone outside the kept set keeps their written
 * name instead of a dangling id — the record loses the link, not the fact.
 */
function snapshotDepartedParticipants(
    participants: EventParticipant[] | undefined,
    kept: Set<PersonId>,
    data: StromData,
): void {
    for (const part of participants ?? []) {
        if (part.personId && !kept.has(part.personId)) {
            const gone = data.persons[part.personId];
            const written = `${gone?.firstName ?? ''} ${gone?.lastName ?? ''}`.trim();
            if (!part.name && written && written !== '?') part.name = written;
            delete part.personId;
        }
    }
}

/** Every placeKey the extracted persons/partnerships still refer to. */
function collectSubtreePlaceKeys(data: StromData): Set<string> {
    const keys = new Set<string>();
    const add = (place?: string): void => {
        if (place?.trim()) keys.add(placeKey(place));
    };
    for (const p of Object.values(data.persons)) {
        add(p.birthPlace);
        add(p.deathPlace);
        p.events?.forEach(ev => add(ev.place));
    }
    for (const u of Object.values(data.partnerships)) {
        add(u.startPlace);
        add(u.endPlace);
        u.events?.forEach(ev => add(ev.place));
    }
    return keys;
}

/** The tree narrowed to an export scope's people (the view, a person's family tree; spec 093 §10), opening on its person. */
export function scopedExportData(data: StromData, scoped: { ids: ReadonlySet<PersonId>; defaultPersonId?: PersonId }): StromData {
    const out: StromData = { ...extractSubtree(data, scoped.ids), version: data.version };
    if (scoped.defaultPersonId && out.persons[scoped.defaultPersonId]) out.defaultPersonId = scoped.defaultPersonId;
    return out;
}
