/**
 * What a merge fills in at a couple the tree already has (spec 204 §8): the
 * plan's `couple-fill` items, a description only (the write works from the
 * merge state, not from them), and the same read back from a merge's record.
 * No DOM.
 */

import type { MergeEdit, MergeRecord, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { PARTNERSHIP_CITATION_FIELDS } from '../model-values.js';
import { mergePartnershipData } from './executor.js';
import { strings } from '../strings.js';
import { addNoteLine } from './notes.js';
import type { PlanItem } from './plan.js';
import { valueKey } from './record.js';
import type { MergeState } from './types.js';

/** The details of a couple the write fills in when the tree's couple lacks them, or adds to (mergePartnershipData). */
export const COUPLE_FILL_KEYS = ['startDate', 'startPlace', 'endDate', 'endPlace', 'address', 'photo', 'ages', 'note', 'sourceIds', 'divorceSourceIds',
    'participants', 'events', 'story'] as const satisfies ReadonlyArray<keyof Partnership>;
export type CoupleFillKey = typeof COUPLE_FILL_KEYS[number];

/** Details that gain something beside what the tree has; the others are filled only when empty. */
const GROWS: ReadonlySet<string> = new Set<CoupleFillKey>(['ages', 'note', 'sourceIds', 'divorceSourceIds', 'participants', 'events']);

const pairKey = (a: PersonId, b: PersonId): string => a < b ? `${a}|${b}` : `${b}|${a}`;

/** A couple of the import with its citations as the tree will cite them (`ends`: the import's source id → the tree's). */
function citedAs(u: Partnership, ends: ReadonlyMap<string, string>): Partnership {
    const out = structuredClone(u);
    const map = (ids: string[]): string[] => ids.map(id => ends.get(id) ?? id);
    for (const f of PARTNERSHIP_CITATION_FIELDS) if (out[f]) out[f] = map(out[f]);
    for (const ev of out.events ?? []) if (ev.sourceIds) ev.sourceIds = map(ev.sourceIds);
    return out;
}

/** "Keep both" at a couple: the import's marriage as the line "The import says: …" of the couple's note, once (plan.ts keepAlongside). */
export function noteMarriage(into: Partnership, src: Partnership): void {
    const said = (['startDate', 'startPlace', 'endDate'] as const).map(f => src[f]).filter((v): v is string => !!v && v !== '');
    if (src.status && src.status !== into.status) said.unshift(src.status);
    if (said.length) into.note = addNoteLine(into.note, strings.mergeWizard.importSays(said.join(', ')));
}

/**
 * The details each couple of the tree gets from the import's couple of the
 * same two people: the write's own join of the two (mergePartnershipData) run
 * on a copy. A value the import replaces is a conflict of relations and told
 * there; a couple the import's partner replaces is gone after the write.
 */
export function coupleFills(
    state: Pick<MergeState, 'existingData' | 'incomingData'>,
    items: readonly PlanItem[],
    endOf: (id: PersonId) => PersonId | 'new' | undefined,
    sourceEnds: ReadonlyMap<string, string>,
): PlanItem[] {
    const tree = state.existingData;
    const source = state.incomingData;
    const known = new Map<string, Partnership>();
    for (const u of Object.values(tree.partnerships)) {
        const key = pairKey(u.person1Id, u.person2Id);
        if (!known.has(key)) known.set(key, u);
    }
    const dropped = new Set<string>(items.flatMap(i => i.kind === 'partnership-drop' ? [i.id] : []));
    let ids: Map<PersonId, PersonId> | null = null;
    const idMap = (): Map<PersonId, PersonId> => {
        if (ids) return ids;
        ids = new Map();
        for (const id of Object.keys(source.persons) as PersonId[]) {
            const to = endOf(id);
            if (to) ids.set(id, to === 'new' ? `+${id}` as PersonId : to);
        }
        return ids;
    };
    const now = new Map<PartnershipId, Partnership>();
    const out: PlanItem[] = [];
    const seen = new Set<string>();
    for (const incoming of Object.values(source.partnerships)) {
        const a = endOf(incoming.person1Id);
        const b = endOf(incoming.person2Id);
        if (!a || !b || a === 'new' || b === 'new') continue;
        const was = known.get(pairKey(a, b));
        if (!was || dropped.has(was.id)) continue;
        const couple = now.get(was.id) ?? structuredClone(was);
        now.set(was.id, couple);
        const before = COUPLE_FILL_KEYS.map(k => valueKey(couple[k]));
        mergePartnershipData(couple, citedAs(incoming, sourceEnds), idMap(), source.persons as Record<PersonId, Person>);
        COUPLE_FILL_KEYS.forEach((k, i) => {
            if (valueKey(couple[k]) === before[i] || seen.has(`${was.id}|${k}`)) return;
            seen.add(`${was.id}|${k}`);
            out.push({ kind: 'couple-fill', couple: was.id, field: k });
        });
    }
    // "Keep both" writes the import's marriage into the note after the join; a note that says it already stays.
    for (const i of items) {
        if (i.kind !== 'relation' || i.rel !== 'marriage' || i.choice !== 'both' || !i.union || dropped.has(i.union)) continue;
        const incoming = source.partnerships[i.key.slice('marriage|'.length) as PartnershipId];
        const was = tree.partnerships[i.union];
        if (!incoming || !was) continue;
        const couple = now.get(was.id) ?? structuredClone(was);
        now.set(was.id, couple);
        const before = valueKey(couple.note);
        noteMarriage(couple, incoming);
        if (valueKey(couple.note) === before || seen.has(`${was.id}|note`)) continue;
        seen.add(`${was.id}|note`);
        out.push({ kind: 'couple-fill', couple: was.id, field: 'note' });
    }
    return out;
}

/** The same from a written merge: the details of the tree's couples its record says were filled in. */
export function recordCoupleFills(record: Pick<MergeRecord, 'edits'>): Array<{ couple: PartnershipId; field: CoupleFillKey }> {
    const keys = new Set<string>(COUPLE_FILL_KEYS);
    const empty = (e: MergeEdit): boolean => e.before === undefined || e.before === '' || e.before === null;
    return (record.edits ?? []).filter(e => e.in === 'partnerships' && keys.has(e.key) && e.after !== undefined && (GROWS.has(e.key) || empty(e)))
        .map(e => ({ couple: e.id as PartnershipId, field: e.key as CoupleFillKey }));
}

/**
 * The people the tree had whose details the merges changed or filled in,
 * their own or their couple's, each once ("?" aside; people the merges added
 * are not among them).
 */
export function changedPeople(records: readonly MergeRecord[], data: StromData | null | undefined, personKeys: readonly string[]): number {
    const out = new Set<string>();
    const keys = new Set(personKeys);
    const coupleKeys = new Set<string>(['status', ...COUPLE_FILL_KEYS]);
    for (const r of records) {
        for (const f of r.fields) out.add(f.person);
        for (const e of r.edits ?? []) {
            if (e.in === 'persons' && keys.has(e.key)) out.add(e.id);
            else if (e.in === 'partnerships' && coupleKeys.has(e.key)) {
                const u = data?.partnerships[e.id as PartnershipId];
                if (u) for (const id of [u.person1Id, u.person2Id]) out.add(id);
            }
        }
    }
    for (const r of records) for (const id of r.added) out.delete(id);
    return [...out].filter(id => !data || (data.persons[id as PersonId] && !data.persons[id as PersonId].isPlaceholder)).length;
}
