/**
 * What was deleted between two versions of a tree, thing by thing: a field
 * emptied, an event or a person at it taken off, a parent, a partner, a file.
 * "What will be sent" names each (a deletion goes to the research and takes
 * the thing away there, or is asked about), and loading the research's
 * version names those that come back because the research kept them. Pure.
 */

import { citedOnlyIn, pairEvents, sameStable, sourceTitles } from './research-changes.js';
import { isPrimaryName } from './model-values.js';
import { placeKey, placePartnershipId, placePersonId, placeSourceId } from './media.js';
import type { CoupleEvent, EventParticipant, LifeEvent, Partnership, PartnershipId, Person, PersonId, Source, StromData } from './types.js';

/** The fields whose emptied value is a deletion of its own; the UI names each (strings.deletedThings). */
export const DELETED_FIELDS = [
    'person', 'name', 'titleBefore', 'titleAfter', 'marriedSurname', 'marriedFirstName', 'nameVariant', 'primaryName',
    'birthDate', 'birthPlace', 'birthAddress', 'birthAge', 'deathDate', 'deathPlace', 'deathAddress', 'deathAge', 'deathCause', 'deceased',
    'notes', 'question', 'email', 'story', 'photo', 'relation', 'parent', 'partner',
    'event', 'eventDate', 'eventPlace', 'eventAddress', 'eventAge', 'eventCause', 'eventNote', 'participant', 'participantNote', 'citation', 'mainCitation',
    'marriageDate', 'marriagePlace', 'marriageAddress', 'marriageAge', 'divorceDate', 'divorcePlace', 'coupleNote',
    'attachment', 'attachmentTitle', 'attachmentNote', 'attachmentDate', 'attachmentPlace',
    'sourceArchive', 'sourceCallNumber', 'sourceFolio', 'sourceImage', 'sourceReference', 'sourceUrl', 'sourceNote', 'sourceTranscript',
    'sourceDate', 'sourceExcerpt', 'source',
] as const;
export type DeletedField = typeof DELETED_FIELDS[number];

/** One thing deleted. Its owner: a person, a couple or a source. */
export interface DeletedThing {
    personId?: PersonId;
    coupleId?: PartnershipId;
    sourceId?: string;
    field: DeletedField;
    /** What it was at: an event's type (or its own label), a participant's role, the fact a citation was at. */
    of?: string;
    /** Its value as it was ('' = none to tell). */
    value: string;
    /** The value is a date as stored. */
    date?: true;
}

const str = (v: unknown): string => typeof v === 'string' ? v.trim() : '';
const nameOf = (p: Person | undefined): string => p && !p.isPlaceholder ? `${p.firstName} ${p.lastName}`.trim() : '';

type Owner = Pick<DeletedThing, 'personId' | 'coupleId' | 'sourceId'>;
type AnyEvent = LifeEvent | CoupleEvent;

/** An event's name for `of`: its own label for a custom one, else its type. */
const eventOf = (e: AnyEvent): string => e.type === 'custom' ? str(e.customLabel) || 'custom' : e.type;

/**
 * Things of `before` that `after` has no more. A value replaced by another is
 * a change, not a deletion. Something of an owner deleted whole is not told
 * by itself: the person (field 'person'), the couple (the partner) or the
 * source is.
 */
export function deletedThings(before: StromData, after: StromData): DeletedThing[] {
    const out: DeletedThing[] = [];
    const bp = before.persons as Record<string, Person>;
    const ap = after.persons as Record<string, Person>;
    const bs = (before.sources ?? {}) as Record<string, Source>;
    const as = (after.sources ?? {}) as Record<string, Source>;
    const add = (owner: Owner, field: DeletedField, value: string, extra: Partial<DeletedThing> = {}): void => {
        out.push({ ...owner, field, value, ...extra });
    };
    const emptied = (owner: Owner, field: DeletedField, was: unknown, now: unknown, extra: Partial<DeletedThing> = {}): void => {
        if (str(was) && !str(now)) add(owner, field, str(was), extra);
    };
    const who = (x: EventParticipant): string => nameOf(x.personId ? bp[x.personId] : undefined) || str(x.name);
    const people = (owner: Owner, a: readonly EventParticipant[] = [], b: readonly EventParticipant[] = [], of: string): void => {
        const left = [...b];
        const take = (same: (y: EventParticipant) => boolean): EventParticipant | undefined => {
            const i = left.findIndex(same);
            return i < 0 ? undefined : left.splice(i, 1)[0];
        };
        // By id first; a version read from a file has new ones, so then by who it is (in the role, else in any).
        const pairs = new Map<EventParticipant, EventParticipant>();
        const rules: ((x: EventParticipant, y: EventParticipant) => boolean)[] = [
            (x, y) => x.id === y.id,
            (x, y) => x.role === y.role && ((!!x.personId && x.personId === y.personId) || (!!str(x.name) && str(x.name) === str(y.name))),
            (x, y) => (!!x.personId && x.personId === y.personId) || (!!str(x.name) && str(x.name) === str(y.name)),
        ];
        for (const rule of rules) for (const x of a) {
            if (pairs.has(x)) continue;
            const y = take(z => rule(x, z));
            if (y) pairs.set(x, y);
        }
        for (const x of a) {
            const y = pairs.get(x);
            if (!y) add(owner, 'participant', who(x), { of: x.role });
            else emptied(owner, 'participantNote', x.note, y.note, { of: who(x) || of });
        }
    };
    const cites = (owner: Owner, a: readonly string[] | undefined, b: readonly string[] | undefined, of: string): void => {
        // A source deleted whole is told as that one; one replaced by another is a change.
        const gone = citedOnlyIn(a ?? [], bs, b ?? [], as).filter(id => as[id]);
        if (gone.length && (a?.length ?? 0) > (b?.length ?? 0)) add(owner, 'citation', sourceTitles(gone, bs), { of });
    };
    /** The citation set as the main one of a fact (CitationMain): the order is automatic again. The citation itself gone is told as that. */
    const mains = (owner: Owner, a: Partial<Record<string, string>> | undefined, b: Partial<Record<string, string>> | undefined, of: (field: string) => string, now: object): void => {
        for (const [field, id] of Object.entries(a ?? {})) {
            const list = (now as Record<string, unknown>)[field];
            if (id && !b?.[field] && Array.isArray(list) && citedOnlyIn([id], bs, list as string[], as).length === 0) {
                add(owner, 'mainCitation', sourceTitles([id], bs), { of: of(field) });
            }
        }
    };
    const events = (owner: Owner, a: readonly AnyEvent[] = [], b: readonly AnyEvent[] = []): void => {
        const paired = pairEvents(a as readonly LifeEvent[], b as readonly LifeEvent[]) as Map<AnyEvent, AnyEvent>;
        for (const e of a) {
            const o = paired.get(e);
            const of = eventOf(e);
            if (!o) {
                const value = str(e.date) || str(e.place) || str(e.note);
                add(owner, 'event', value, { of, ...(str(e.date) ? { date: true as const } : {}) });
                continue;
            }
            emptied(owner, 'eventDate', e.date, o.date, { of, date: true });
            emptied(owner, 'eventPlace', e.place, o.place, { of });
            emptied(owner, 'eventAddress', e.address, o.address, { of });
            emptied(owner, 'eventCause', e.cause, o.cause, { of });
            emptied(owner, 'eventNote', e.note, o.note, { of });
            emptied(owner, 'eventAge', (e as LifeEvent).age, (o as LifeEvent).age, { of });
            ages(owner, 'eventAge', (e as CoupleEvent).ages, (o as CoupleEvent).ages, of);
            people(owner, e.participants, o.participants, of);
            cites(owner, e.sourceIds, o.sourceIds, of);
            mains(owner, e.citationMain, o.citationMain, () => of, o);
        }
    };
    const ages = (owner: Owner, field: DeletedField, a: Record<string, string> = {}, b: Record<string, string> = {}, of = ''): void => {
        for (const [id, age] of Object.entries(a)) emptied(owner, field, age, b[id], of ? { of } : {});
    };

    for (const a of Object.values(bp)) {
        if (a.isPlaceholder) continue;
        const own: Owner = { personId: a.id };
        const b = ap[a.id];
        if (!b) { add(own, 'person', nameOf(a)); continue; }
        // Most people did not change (the kept copy is read anew, so never the same object): nothing of them is gone.
        if (!sameStable(a, b)) {
            const first = str(a.firstName) && !str(b.firstName) ? str(a.firstName) : '';
            const last = str(a.lastName) && !str(b.lastName) ? str(a.lastName) : '';
            if (first || last) add(own, 'name', [first, last].filter(Boolean).join(' '));
            for (const f of ['titleBefore', 'titleAfter', 'marriedSurname', 'marriedFirstName'] as const) emptied(own, f, a[f], b[f]);
            if (isPrimaryName(a.primaryName) && !isPrimaryName(b.primaryName) && str(b.marriedSurname)) add(own, 'primaryName', '');
            for (const v of a.nameVariants ?? []) if (str(v) && !(b.nameVariants ?? []).includes(v)
                && (a.nameVariants?.length ?? 0) > (b.nameVariants?.length ?? 0)) add(own, 'nameVariant', str(v));
            emptied(own, 'birthDate', a.birthDate, b.birthDate, { date: true });
            emptied(own, 'deathDate', a.deathDate, b.deathDate, { date: true });
            for (const f of ['birthPlace', 'birthAddress', 'birthAge', 'deathPlace', 'deathAddress', 'deathAge', 'deathCause', 'notes', 'question'] as const) emptied(own, f, a[f], b[f]);
            if (a.isDeceased && !b.isDeceased && !str(b.deathDate) && !str(b.deathPlace)) add(own, 'deceased', '');
            for (const e of a.emails ?? []) if (str(e) && !(b.emails ?? []).includes(e) && (a.emails?.length ?? 0) > (b.emails?.length ?? 0)) add(own, 'email', str(e));
            emptied(own, 'story', a.story?.text, b.story?.text);
            if (a.photo && !b.photo) add(own, 'photo', '');
            events(own, a.events, b.events);
            cites(own, a.sourceIds, b.sourceIds, '');
            cites(own, a.birthSourceIds, b.birthSourceIds, 'birth');
            cites(own, a.deathSourceIds, b.deathSourceIds, 'death');
            mains(own, a.citationMain, b.citationMain, f => f === 'deathSourceIds' ? 'death' : 'birth', b);
            for (const id of a.parentIds) {
                if (b.parentIds.includes(id)) {
                    const was = a.parentRelTypes?.[id];
                    const now = b.parentRelTypes?.[id];
                    if (was && was !== 'biological' && (!now || now === 'biological')) add(own, 'relation', nameOf(bp[id]), { of: was });
                } else if (ap[id] && nameOf(bp[id])) add(own, 'parent', nameOf(bp[id]));
            }
        }
    }

    const bu = before.partnerships as Record<string, Partnership>;
    const au = after.partnerships as Record<string, Partnership>;
    for (const a of Object.values(bu)) {
        const own: Owner = { coupleId: a.id, personId: a.person1Id };
        const b = au[a.id];
        if (!b) {
            // The couple itself: both people are here still, and no longer partners.
            const p1 = nameOf(bp[a.person1Id]), p2 = nameOf(bp[a.person2Id]);
            const again = Object.values(au).some(u => [u.person1Id, u.person2Id].includes(a.person1Id) && [u.person1Id, u.person2Id].includes(a.person2Id));
            if (p1 && p2 && ap[a.person1Id] && ap[a.person2Id] && !again) add(own, 'partner', p2);
            continue;
        }
        if (sameStable(a, b)) continue;
        emptied(own, 'marriageDate', a.startDate, b.startDate, { date: true });
        emptied(own, 'marriagePlace', a.startPlace, b.startPlace);
        emptied(own, 'marriageAddress', a.address, b.address);
        emptied(own, 'divorceDate', a.endDate, b.endDate, { date: true });
        emptied(own, 'divorcePlace', a.endPlace, b.endPlace);
        emptied(own, 'coupleNote', a.note, b.note);
        emptied(own, 'story', a.story?.text, b.story?.text);
        if (a.photo && !b.photo) add(own, 'photo', '');
        ages(own, 'marriageAge', a.ages, b.ages);
        people(own, a.participants, b.participants, 'marriage');
        events(own, a.events, b.events);
        cites(own, a.sourceIds, b.sourceIds, 'marriage');
        cites(own, a.divorceSourceIds, b.divorceSourceIds, 'divorce');
        mains(own, a.citationMain, b.citationMain, f => f === 'divorceSourceIds' ? 'divorce' : 'marriage', b);
    }

    for (const a of Object.values(bs)) {
        const own: Owner = { sourceId: a.id };
        const b = as[a.id];
        if (!b) { add(own, 'source', str(a.title)); continue; }
        if (sameStable(a, b)) continue;
        const fields: [DeletedField, keyof Source][] = [['sourceArchive', 'repository'], ['sourceCallNumber', 'callNumber'], ['sourceFolio', 'folio'],
            ['sourceImage', 'image'], ['sourceReference', 'reference'], ['sourceUrl', 'url'], ['sourceNote', 'note'], ['sourceTranscript', 'transcript']];
        for (const [f, k] of fields) emptied(own, f, a[k], b[k]);
        emptied(own, 'sourceDate', a.recordDate, b.recordDate, { date: true });
        const left = new Set((b.excerpts ?? []).map(e => e.id));
        for (const e of a.excerpts ?? []) if (!left.has(e.id) && (a.excerpts?.length ?? 0) > left.size) add(own, 'sourceExcerpt', '');
    }

    // The tree's files: gone from where they were; one still there, with its title, note or date emptied.
    if (before.media) {
        for (const a of Object.values(before.media)) {
            const b = after.media?.[a.id];
            const label = str(a.title) || str(a.name);
            const now = new Set((b?.places ?? []).map(placeKey));
            const seen = new Set<string>();
            const ownerOf = (pl: (typeof a.places)[number]): Owner | null => {
                const pid = placePersonId(pl), uid = placePartnershipId(pl), sid = placeSourceId(pl);
                if (pid) return ap[pid] ? { personId: pid } : null;
                if (uid) return au[uid] ? { coupleId: uid, personId: au[uid].person1Id } : null;
                return sid && as[sid] ? { sourceId: sid } : null;
            };
            const keyOf = (o: Owner): string => o.coupleId ?? o.personId ?? o.sourceId ?? '';
            const still = new Set((b?.places ?? []).map(pl => ownerOf(pl)).filter((o): o is Owner => !!o).map(keyOf));
            for (const pl of a.places) {
                if (now.has(placeKey(pl))) continue;
                const own = ownerOf(pl);
                if (!own || seen.has(keyOf(own))) continue;
                seen.add(keyOf(own));
                add(own, still.has(keyOf(own)) ? 'attachmentPlace' : 'attachment', label);
            }
            const own = b ? b.places.map(ownerOf).find(o => !!o) : undefined;
            if (!b || !own) continue;
            emptied(own, 'attachmentTitle', a.title, b.title);
            emptied(own, 'attachmentNote', a.note, b.note);
            emptied(own, 'attachmentDate', a.date, b.date, { date: true });
        }
    }
    return out;
}

/** A person's things and those of the couples told at that person's row: the couple's at its first partner that has one. */
export function deletedByRow(things: readonly DeletedThing[], rows: ReadonlySet<string>, data: Pick<StromData, 'partnerships'>, before: Pick<StromData, 'partnerships'>): Map<string, DeletedThing[]> {
    const out = new Map<string, DeletedThing[]>();
    for (const t of things) {
        if (t.sourceId) continue;
        const u = t.coupleId ? data.partnerships[t.coupleId] ?? before.partnerships[t.coupleId] : undefined;
        const at = u ? [u.person1Id, u.person2Id].find(id => rows.has(id)) ?? t.personId : t.personId;
        if (at) out.set(at, [...(out.get(at) ?? []), t]);
    }
    return out;
}

/** One thing by what it is, for comparing two lists. */
export function deletedThingKey(t: DeletedThing): string {
    return [t.coupleId ?? t.personId ?? t.sourceId ?? '', t.field, t.of ?? '', t.value].join('\u0000');
}

/** At most so many are kept of what was sent (ResearchAutoState.deletedSent). */
export const DELETED_SENT_MAX = 200;

/** Deletions kept (untrusted storage), or undefined. */
export function deletedThingsFrom(value: unknown): DeletedThing[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const id = (v: unknown): string | undefined => typeof v === 'string' && v && v.length <= 80 ? v : undefined;
    const out = value.slice(-DELETED_SENT_MAX).flatMap((x): DeletedThing[] => {
        const r = x && typeof x === 'object' ? x as Record<string, unknown> : null;
        if (!r || !(DELETED_FIELDS as readonly unknown[]).includes(r.field) || typeof r.value !== 'string') return [];
        const personId = id(r.personId), coupleId = id(r.coupleId), sourceId = id(r.sourceId);
        if (!personId && !coupleId && !sourceId) return [];
        return [{ ...(personId ? { personId: personId as PersonId } : {}), ...(coupleId ? { coupleId: coupleId as PartnershipId } : {}), ...(sourceId ? { sourceId } : {}),
            field: r.field as DeletedField, ...(typeof r.of === 'string' && r.of ? { of: r.of.slice(0, 120) } : {}), value: r.value.slice(0, DELETED_VALUE_MAX),
            ...(r.date === true ? { date: true as const } : {}) }];
    });
    return out.length ? out : undefined;
}

/** A long value (a story, a note, a transcript) is kept cut; two are compared by their beginnings. */
export const DELETED_VALUE_MAX = 200;

/** `kept` with the deletions of a send added, each once, values cut. */
export function addDeletedSent(kept: readonly DeletedThing[] | undefined, sent: readonly DeletedThing[]): DeletedThing[] | undefined {
    const all = new Map<string, DeletedThing>();
    for (const t of [...(kept ?? []), ...sent]) {
        const cut = { ...t, value: t.value.slice(0, DELETED_VALUE_MAX) };
        all.set(deletedThingKey(cut), cut);
    }
    return all.size ? [...all.values()].slice(-DELETED_SENT_MAX) : undefined;
}

/**
 * What loading `there` (the research's version, with this tree's ids) brings
 * back of what was deleted here: missing here, there in it, and deleted here
 * — against the kept copy of the research's version (`base`), or by a send
 * since the last load (`sent`). What the research added is no such thing.
 */
export function returningThings(here: StromData, there: StromData, base: StromData | null, sent: readonly DeletedThing[] | undefined): DeletedThing[] {
    const key = (t: DeletedThing): string => deletedThingKey({ ...t, value: t.value.slice(0, DELETED_VALUE_MAX) });
    const deleted = new Set([...(base ? deletedThings(base, here) : []), ...(sent ?? [])].map(key));
    if (!deleted.size) return [];
    return deletedThings(there, here).filter(t => deleted.has(key(t)));
}
