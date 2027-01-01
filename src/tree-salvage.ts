/**
 * What is left of a tree stored in parts whose head, body or some part is
 * gone or damaged (TreeManager.readRemains), put together as a tree of its
 * own. Everyone who could be read stays as stored. A person lost with their
 * part whom the others still name as a parent or a partner becomes a "?"
 * stand-in under the same id, so siblings stay siblings and a marriage keeps
 * its date; one named by nobody but a parent is left out. Every link of the
 * result leads somewhere, both ways. Pure: reads nothing, stores nothing.
 */
import type { StromData, Person, PersonId, Partnership, PartnershipId } from './types.js';
import { assembleTree, type ParsedPart } from './tree-parts.js';
import { forEachCitationHolder } from './citation-quality.js';
import { rewriteStorySources } from './story-sources.js';
import { LAST_FOCUSED, oppositeGender } from './model-values.js';

/** A tree from its body (null: gone, only people and couples are left) and the parts that could be read (null: one that could not). */
export function salvageTree(body: { head: string; order: string } | null, parts: readonly (ParsedPart | null)[]): StromData {
    const data = assembleTree(body?.head ?? '{}', body?.order ?? '', parts.map(p => p ?? { persons: {}, partnerships: {} }));
    data.persons ??= {};
    data.partnerships ??= {};
    for (const [id, p] of Object.entries(data.persons)) if (!p || typeof p !== 'object') delete data.persons[id as PersonId];
    for (const [id, u] of Object.entries(data.partnerships)) if (!u || typeof u !== 'object') delete data.partnerships[id as PartnershipId];
    for (const p of Object.values(data.persons)) { p.parentIds ??= []; p.childIds ??= []; p.partnerships ??= []; }
    for (const u of Object.values(data.partnerships)) u.childIds ??= [];
    mendFamilies(data);
    dropLostNames(data);
    if (!body) dropCitations(data);
    return data;
}

const once = <T>(ids: readonly T[]): T[] => [...new Set(ids)];

function mendFamilies(data: StromData): void {
    const { persons, partnerships } = data;
    const lost = new Set<PersonId>();
    const need = (id: PersonId): void => { if (id && !persons[id]) lost.add(id); };
    for (const p of Object.values(persons)) p.parentIds.forEach(need);
    for (const u of Object.values(partnerships)) { need(u.person1Id); need(u.person2Id); }
    for (const id of lost) {
        const partner = Object.values(partnerships).map(u => (u.person1Id === id ? u.person2Id : u.person2Id === id ? u.person1Id : null))
            .map(x => (x ? persons[x] : undefined)).find(Boolean);
        persons[id] = {
            id, firstName: '?', lastName: '', gender: partner ? oppositeGender(partner.gender) : 'unknown',
            isPlaceholder: true, partnerships: [], parentIds: [], childIds: [],
        };
    }
    // A stand-in's own links come from what the others say of it.
    for (const [id, p] of Object.entries(persons) as [PersonId, Person][]) {
        for (const pid of p.parentIds) if (persons[pid] && !persons[pid].childIds.includes(id)) persons[pid].childIds.push(id);
        for (const cid of p.childIds) if (lost.has(cid) && !lost.has(id)) persons[cid].parentIds.push(id);
    }
    for (const p of Object.values(persons)) {
        p.parentIds = once(p.parentIds).filter(id => persons[id]);
        p.childIds = once(p.childIds).filter(id => persons[id]?.parentIds.includes(p.id));
        if (p.parentRelTypes) {
            for (const id of Object.keys(p.parentRelTypes)) if (!p.parentIds.includes(id as PersonId)) delete p.parentRelTypes[id as PersonId];
            if (Object.keys(p.parentRelTypes).length === 0) delete p.parentRelTypes;
        }
    }

    // A couple went with the part of its first partner: one both partners name is the couple they were.
    const named = new Map<PartnershipId, PersonId[]>();
    for (const p of Object.values(persons)) {
        for (const uid of p.partnerships) if (!partnerships[uid]) named.set(uid, [...named.get(uid) ?? [], p.id]);
    }
    for (const [uid, pair] of named) if (pair.length === 2) partnerships[uid] = couple(uid, pair[0], pair[1]);
    for (const u of Object.values(partnerships)) {
        u.childIds = once(u.childIds).filter(id => persons[id]);
        for (const id of [u.person1Id, u.person2Id]) if (persons[id] && !persons[id].partnerships.includes(u.id)) persons[id].partnerships.push(u.id);
    }
    // A child of two people stands below a couple of them: the lost one (by the id a parent still names), else a new one.
    const pairOf = new Map<string, Partnership>();
    const pairKey = (a: string, b: string): string => (a < b ? `${a}\n${b}` : `${b}\n${a}`);
    for (const u of Object.values(partnerships)) pairOf.set(pairKey(u.person1Id, u.person2Id), u);
    const placed = new Set(Object.values(partnerships).flatMap(u => u.childIds));
    for (const child of Object.values(persons)) {
        if (child.parentIds.length !== 2 || placed.has(child.id)) continue;
        const [a, b] = child.parentIds;
        let u = pairOf.get(pairKey(a, b));
        if (!u) {
            const free = [...persons[a].partnerships, ...persons[b].partnerships].filter(x => !partnerships[x]);
            const id = (free.length === 1 ? free[0] : `u_left_${a}_${b}`) as PartnershipId;
            u = partnerships[id] = couple(id, a, b);
            pairOf.set(pairKey(a, b), u);
            for (const pid of [a, b]) if (!persons[pid].partnerships.includes(id)) persons[pid].partnerships.push(id);
        }
        u.childIds.push(child.id);
    }
    for (const p of Object.values(persons)) {
        p.partnerships = once(p.partnerships).filter(uid => { const u = partnerships[uid]; return !!u && (u.person1Id === p.id || u.person2Id === p.id); });
    }
}

function couple(id: PartnershipId, person1Id: PersonId, person2Id: PersonId): Partnership {
    return { id, person1Id, person2Id, childIds: [], status: 'married' };
}

/** Links to people who are gone in what else the tree keeps: the record stays, the link goes. */
function dropLostNames(data: StromData): void {
    const has = (id: unknown): boolean => typeof id === 'string' && !!data.persons[id as PersonId];
    const people = (list: { personId?: PersonId; name?: string }[] | undefined): void => {
        for (const x of list ?? []) {
            if (!x.personId || has(x.personId)) continue;
            delete x.personId;
            x.name ||= '?';
        }
    };
    for (const holder of [...Object.values(data.persons), ...Object.values(data.partnerships)]) {
        people((holder as Partnership).participants);
        for (const ev of holder.events ?? []) people(ev.participants);
    }
    for (const list of data.personLists ?? []) if (Array.isArray(list.personIds)) list.personIds = list.personIds.filter(has);
    const start = data.defaultPersonId;
    if (start && start !== LAST_FOCUSED && !has(start)) delete data.defaultPersonId;
    if (data.lastFocusPersonId && !has(data.lastFocusPersonId)) delete data.lastFocusPersonId;
}

/** The sources went with the body: nothing cites what is not there. */
function dropCitations(data: StromData): void {
    forEachCitationHolder(data, (holder, fields) => {
        for (const f of fields) delete (holder as Record<string, unknown>)[f];
    });
    for (const holder of [...Object.values(data.persons), ...Object.values(data.partnerships)]) rewriteStorySources(holder.story, () => []);
}
