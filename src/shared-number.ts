/**
 * A change not written since two facts have one number in the research
 * (`event.shared-number`, K079): the research names both facts, never the
 * person nor the fact the change is of. The send's own list tells which of
 * the two it changed; where it does not, both are named. Pure.
 */

import { partnershipSourceIds, personSourceIds } from './model-values.js';
import type { ChangeKind, NotWrittenItem, PersonChange } from './research-changes.js';
import type { SyncAsk } from './research-link.js';
import type { Partnership, Person, StromData } from './types.js';

export const SHARED_NUMBER_CODE = 'event.shared-number';

/** One of the facts the research names: its owner (P…/F…), its tag, and the owner's name there when it said one. */
export interface SharedFact { ref: string; fact: string; name?: string }

/** "P0001 BIRT 1850, F0001 MARR 1835 (retracted)" → its facts, each once; a part of another shape is no fact. */
export function sharedFactsOf(facts: string | undefined, names: Record<string, string> = {}): SharedFact[] {
    const out: SharedFact[] = [];
    for (const part of (facts ?? '').split(', ')) {
        const m = /^([PF]\d{1,9}) ([A-Z_]{2,8})(?: |$)/.exec(part.trim());
        if (!m || out.some(f => f.ref === m[1] && f.fact === m[2])) continue;
        const name = names[m[1]]?.trim();
        out.push({ ref: m[1], fact: m[2], ...(name ? { name } : {}) });
    }
    return out.slice(0, 6);
}

/** The kind a person's row tells a change of the fact by. */
export function kindOfFact(tag: string): ChangeKind {
    return tag === 'BIRT' ? 'birth' : tag === 'DEAT' ? 'death' : tag === 'MARR' || tag === 'DIV' ? 'marriage' : 'event';
}

/** What a change at a fact can also be told by (its source, the people at it, its note). */
const AT_FACT: readonly ChangeKind[] = ['citation', 'source', 'godparent', 'witness'];

const personOf = (data: StromData, ref: string): Person | undefined => Object.values(data.persons ?? {}).find(p => p?.refn?.trim() === ref);
const coupleOf = (data: StromData, ref: string): Partnership | undefined => Object.values(data.partnerships ?? {}).find(u => u?.researchId === ref);

/** The people whose row tells a change of the fact: its person, or both partners. */
function ownersOf(f: SharedFact, data: StromData): string[] {
    if (f.ref.startsWith('P')) { const p = personOf(data, f.ref); return p ? [p.id] : []; }
    const u = coupleOf(data, f.ref);
    return u ? [u.person1Id, u.person2Id] : [];
}

/**
 * `item` with what it is about: the person or the couple and the fact, when
 * the send's rows (`sent`) have a change of only one of the facts named;
 * both facts (`either`) when they do not tell. An item told by an earlier
 * answer (`before`: the same facts, still not written) keeps what it was told
 * as — the later send has no row of it.
 */
export function tellSharedNumber(item: NotWrittenItem, sent: readonly PersonChange[], data: StromData, before: readonly NotWrittenItem[] = []): NotWrittenItem {
    if (item.code !== SHARED_NUMBER_CODE || item.person || item.family) return item;
    const facts = item.either ?? sharedFactsOf(item.params?.facts);
    if (!facts.length) return item;
    const { either: _either, ...bare } = item;
    const told = before.find(b => b.code === SHARED_NUMBER_CODE && b.params?.facts === item.params?.facts && !b.either && (b.person || b.family));
    if (told) return { ...bare, person: told.person, fact: told.fact, ...(told.family ? { family: told.family } : {}), ...(told.name ? { name: told.name } : {}) };
    const rowsOf = (f: SharedFact): PersonChange[] => { const ids = ownersOf(f, data); return sent.filter(ch => ids.includes(ch.personId)); };
    const pick = (test: (f: SharedFact, ch: PersonChange) => boolean): SharedFact | null => {
        const hit = facts.filter(f => rowsOf(f).some(ch => test(f, ch)));
        return hit.length === 1 ? hit[0] : null;
    };
    const one = facts.length === 1 ? facts[0]
        : pick((f, ch) => ch.kinds.includes(kindOfFact(f.fact))) ?? pick((_f, ch) => ch.kinds.some(k => AT_FACT.includes(k)));
    if (!one) return { ...item, either: facts };
    return { ...bare, fact: one.fact, ...(one.ref.startsWith('P') ? { person: one.ref } : { family: one.ref }), ...(one.name ? { name: one.name } : {}) };
}

/**
 * The written rows without what a shared number left unwritten: the fact's
 * kind goes from its person's row (both partners' for a couple), the row when
 * nothing else is left in it. Where it is not known which of the facts it
 * was, neither is said written.
 */
export function withoutSharedNumber(list: readonly PersonChange[], items: readonly NotWrittenItem[], data: StromData): PersonChange[] {
    const drop = new Map<string, Set<ChangeKind>>();
    for (const n of items) {
        if (!ofOneFact(n)) continue;
        const facts: SharedFact[] = n.either ?? (n.fact && (n.person || n.family) ? [{ ref: n.person || n.family!, fact: n.fact }] : []);
        for (const f of facts) for (const id of ownersOf(f, data)) {
            const ch = list.find(c => c.personId === id);
            if (!ch) continue;
            const main = kindOfFact(f.fact);
            const kinds = n.code === NO_WEDDING_CODE ? ch.kinds.filter(k => k === 'witness')
                : n.code !== SHARED_NUMBER_CODE ? kindsOfAsk({ id: '', fact: f.fact }).filter(k => ch.kinds.includes(k)) : ch.kinds.includes(main) ? [main] : AT_FACT.filter(k => ch.kinds.includes(k));
            drop.set(id, new Set([...(drop.get(id) ?? []), ...kinds]));
        }
    }
    return withoutKinds(list, drop);
}

/** Witnesses of a couple the research has no wedding of: only they were not written, the couple's own change was. */
const NO_WEDDING_CODE = 'witness.noMarriage';

/** A change not written of one fact only: the rest of the person's row was written. */
export const ofOneFact = (n: NotWrittenItem): boolean => n.code === SHARED_NUMBER_CODE || n.code === NO_WEDDING_CODE || (n.code === 'gone' && !!n.fact);

/** The kinds a person's row tells something deleted by (`gone`, the fact's tag). */
function kindsOfAsk(a: SyncAsk): readonly ChangeKind[] {
    const tag = a.fact ?? '';
    if (a.gone === 'note' || tag === 'NOTE') return ['note'];
    if (a.gone === 'part') return ['godparent', 'witness'];
    if (a.gone === 'child' || a.gone === 'relation' || tag === 'FAMC') return ['parents'];
    if (a.gone === 'partner' || a.gone === 'couple') return ['marriage'];
    if (a.gone === 'cite' || a.gone === 'main') return ['citation'];
    if (a.gone === 'source') return ['source'];
    if (a.gone === 'mediaDate') return ['attachmentTitle', 'attachmentEdited'];
    if (a.gone === 'contact') return ['other'];
    if (a.gone === 'place' || a.gone === 'house') return [];
    if (a.gone === 'name' || tag === 'NAME' || tag === 'NPFX' || tag === 'NSFX') return ['name'];
    return /^[A-Z]{2,8}$/.test(tag) ? [kindOfFact(tag)] : [];
}

/**
 * The written rows without what the research only asks about: nothing deleted
 * that waits for a decision is said written, the row goes when nothing else is
 * left in it.
 */
export function withoutAsked(list: readonly PersonChange[], asks: readonly SyncAsk[], data: StromData): PersonChange[] {
    const drop = new Map<string, Set<ChangeKind>>();
    for (const a of asks) {
        const ref = a.person || a.family;
        if (!ref) continue;
        for (const id of ownersOf({ ref, fact: a.fact ?? '' }, data)) {
            const ch = list.find(c => c.personId === id);
            if (!ch) continue;
            let kinds = kindsOfAsk(a).filter(k => ch.kinds.includes(k));
            // A person at an event is told as the event's own change where the row has no word for them.
            if (!kinds.length && a.gone === 'part') kinds = ch.kinds.filter(k => k === 'event');
            drop.set(id, new Set([...(drop.get(id) ?? []), ...kinds]));
        }
    }
    return withoutKinds(list, drop);
}

/**
 * The written source rows without a transcript or a place in the source the
 * research asks about: the question names who cites the source, not the
 * source, so it is any source of theirs.
 */
export function withoutAskedSources<T extends { type: string; id: string; kinds: readonly string[] }>(rows: readonly T[], asks: readonly SyncAsk[], data: StromData): T[] {
    const cited = new Set<string>();
    for (const a of asks) {
        if (a.gone !== 'source') continue;
        const p = a.person ? personOf(data, a.person) : undefined, u = a.family ? coupleOf(data, a.family) : undefined;
        for (const id of [...(p ? personSourceIds(p) : []), ...(u ? partnershipSourceIds(u) : [])]) cited.add(id);
    }
    if (!cited.size) return [...rows];
    return rows.flatMap(r => {
        if (r.type !== 'source' || !cited.has(r.id)) return [r];
        const kinds = r.kinds.filter(k => k !== 'transcript' && k !== 'page');
        return kinds.length ? [kinds.length === r.kinds.length ? r : { ...r, kinds }] : [];
    });
}

function withoutKinds(list: readonly PersonChange[], drop: ReadonlyMap<string, ReadonlySet<ChangeKind>>): PersonChange[] {
    if (!drop.size) return [...list];
    return list.flatMap(ch => {
        const gone = drop.get(ch.personId);
        if (!gone) return [ch];
        const kinds = ch.kinds.filter(k => !gone.has(k));
        return kinds.length ? [{ ...ch, kinds }] : [];
    });
}
