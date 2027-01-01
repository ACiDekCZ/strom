/**
 * The index of the search of the tree (spec 165): one document per object
 * with text — a person, a story, a note, a couple, a source, a material, a
 * hypothesis or a conflict or another item of a person's research, a place,
 * a line or a list — with the fields the search reads, each folded once
 * (`foldText`). Built after the data change (`DataManager.getRevision()`),
 * never while typing: the first focus of the search after a change builds
 * it, in batches of 1 000 objects (500 on a phone) between idle moments.
 *
 * Which object takes which field (the inventory of the UIX brief, spec 165,
 * and spec 166 C22): a person by the names (with the given names after
 * marriage, the other spellings and forms of the surname), the birth, the
 * death, the cause, the houses, the open question, the reference number, the
 * occupation, the events (a custom one by its name, baptism and burial by
 * their places like every event), the marriages (date and place), a part at
 * another's event (godparent, witness) and the people around the person's
 * own events. Every note goes to Notes (the occupation is no note: Persons),
 * a couple by its places, house and events without the notes.
 *
 * What the index reads is what the open tree holds: the app builds it from
 * the tree's data as they are (`ftIndexFor(data, rev)`, no `privacy`). A copy
 * (an HTML export, a gift) carries the protection of the living in its data
 * already, so a protected person is found by nothing the copy hides. The
 * `privacy` option (the outputs' own `applyOutputPrivacy` first) is called by
 * nothing in the app; tests use it to show that a copy's index and the
 * protected tree's index find the same.
 *
 * The index keeps the folded text (a story's text or a note folded without
 * markdown's marks, `ftProseText`, as the snippet shows it) and the original string (the
 * same string as the data, no copy) — never a map of indexes: the snippet
 * makes one for a shown row only (`foldWithMap`), which spares a phone's memory.
 */

import type {
    StromData, Person, PersonId, Partnership, Story, Source, Attachment, CoupleEvent,
    EventParticipant, PlaceRecord,
} from '../types.js';
import { foldText } from './fulltext-fold.js';
import { ftProseText } from './fulltext-snippet.js';
import { peopleListsOf } from '../list-kinds.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { surnameForms, surnameRulesInParts, withSurnameRules } from '../surnames.js';
import { coupleEventLabel } from '../events.js';
import { sourceCodeNamer } from '../story-sources.js';
import { researchPersonRef } from '../verify.js';
import { placeKey } from '../places.js';
import { applyOutputPrivacy, type PrivacyMode } from '../privacy.js';
import { isPhoneBar } from '../breakpoints.js';

/** The kinds of results, in the order of their groups (spec 165 §2). */
export type FtType =
    | 'person' | 'house' | 'story' | 'note' | 'couple' | 'source' | 'media' | 'research' | 'place' | 'list' | 'inres';

/** The groups' fixed order: People, Houses, Stories, Notes, Couples, Sources, Materials, Hypotheses and conflicts, Places, Lines and lists, In the research. */
export const FT_TYPES: readonly FtType[] =
    ['person', 'house', 'story', 'note', 'couple', 'source', 'media', 'research', 'place', 'list', 'inres'];

/**
 * The types this index holds. Houses (the computed houses of the tree,
 * `findHousesByQuery`) and the research's own records (§7, over the bridge)
 * come from elsewhere and take their places in the groups by `FT_TYPES`.
 */
export const FT_INDEXED: readonly FtType[] = ['person', 'story', 'note', 'couple', 'source', 'media', 'research', 'place', 'list'];

/** What a field is (its label in the results: `strings.search.ft.field.*` and the labels of the person's fields). */
export type FtFieldKey =
    // person
    | 'name' | 'forms' | 'birth' | 'death' | 'cause' | 'address' | 'question' | 'refn' | 'occupation'
    | 'event' | 'marriage' | 'role' | 'participant'
    // story, source, material, research, place, list
    | 'title' | 'text' | 'note' | 'place'
    | 'repository' | 'callNumber' | 'folio' | 'reference' | 'transcript' | 'reading' | 'gedcomText' | 'gedcomAuthor'
    | 'caption' | 'clip' | 'mediaName' | 'mediaNote'
    | 'decision' | 'variant' | 'value' | 'on' | 'group'
    | 'alias' | 'why' | 'needs' | 'unlocated' | 'source';

/** One field of a document. */
export interface FtField {
    key: FtFieldKey;
    /** As written (the data's own string, or a few of them joined by a space). */
    text: string;
    /** `text` as the search reads it (`ftProseText`: a story or a note without markdown's marks), folded (`foldText`). */
    fold: string;
    /** Where in the object: the event's / couple's / excerpt's / variant's id, 'birth', 'death', 'notes'… */
    ref?: string;
    /** The object's own name (its title): a match here ranks first. */
    title?: true;
}

/** What a document of a type is in detail (to open it at the right place). */
export type FtDocKind =
    // story / note owners
    | 'person' | 'couple'
    // note
    | 'personNote' | 'event' | 'coupleNote' | 'coupleEvent' | 'personStory' | 'coupleStory'
    // research
    | 'hypo' | 'conflict' | 'searched' | 'waiting'
    // list
    | 'line' | 'list';

/** One searchable object. */
export interface FtDoc {
    type: FtType;
    /** Unique within its type: a person's / source's / material's / place's / line's / list's own id, else made of its owner and `ref`. */
    id: string;
    kind?: FtDocKind;
    /** The object's id where it is not `id`: a couple's (a couple's story or note), a hypothesis's or a conflict's, an event's… */
    ref?: string;
    /** The person it belongs to (the first owner): a person's own story, note, research item; a couple's first partner. */
    owner?: PersonId;
    /** Every person it belongs to (a couple: both; a source: who cites it; a material: whom it is placed with). Scope of spec 137. */
    owners?: PersonId[];
    /** The name shown and sorted by: its own (`titleOwn`), else its owner's (people's) plain name. */
    title: string;
    titleOwn: boolean;
    /** A number of the research it is found by (P12 a person, H22 a hypothesis, X5 a conflict). */
    num?: { kind: 'p' | 'h' | 'x'; n: number };
    fields: FtField[];
}

/** The index of one tree at one revision. */
export interface FtIndex {
    rev: number;
    lang: string;
    privacy: PrivacyMode;
    /** Documents by type (only the indexed types; empty types are absent). */
    byType: Map<FtType, FtDoc[]>;
    /** Documents in all. */
    count: number;
}

export interface FtIndexOptions {
    /** Protect the living first as the outputs do (default 'full': as the tree is). */
    privacy?: PrivacyMode;
    /** The year protection counts from (tests). */
    currentYear?: number;
}

// ---------------------------------------------------------------------------
// Building the documents
// ---------------------------------------------------------------------------

function field(out: FtField[], key: FtFieldKey, text: string | undefined | null, ref?: string, title?: boolean): void {
    if (!text) return;
    // A story or a note folded without markdown's marks, as the snippet shows it: "narodila **14. ledna**" is
    // found by "narodila 14. ledna"; a file's name, a REFN, a call number, a name as written (`_scan_.jpg`).
    const fold = foldText(ftProseText(key, text));
    if (!fold) return;
    const f: FtField = { key, text, fold };
    if (ref !== undefined) f.ref = ref;
    if (title) f.title = true;
    out.push(f);
}

/** Several strings as one field (a date and a place), the empty ones left out. */
function joined(...parts: (string | undefined | null)[]): string {
    return parts.map(p => p?.trim()).filter(Boolean).join(' ');
}

function plainName(p: Pick<Person, 'firstName' | 'lastName'> | undefined): string {
    return p ? `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() : '';
}

function researchNumber(id: string | undefined, letter: 'H' | 'X'): number | undefined {
    const m = id ? new RegExp(`^${letter}0*(\\d+)$`, 'i').exec(id.trim()) : null;
    return m ? Number(m[1]) : undefined;
}

/** What the building of one tree shares between its documents. */
interface BuildCtx {
    data: StromData;
    S: typeof strings;
    named: (text: string) => string;
    /** Who cites a source (filled while the people and couples are read, used by the sources after them). */
    citedBy: Map<string, Set<PersonId>>;
    /** A place's written form by its key (the first fact that names it), for the titles of the places. */
    placeNames: Map<string, string>;
}

function cite(ctx: BuildCtx, ids: readonly string[] | undefined, who: readonly PersonId[]): void {
    for (const id of ids ?? []) {
        let set = ctx.citedBy.get(id);
        if (!set) ctx.citedBy.set(id, set = new Set());
        for (const p of who) set.add(p);
    }
}

function notePlace(ctx: BuildCtx, place: string | undefined): void {
    if (!place) return;
    const key = placeKey(place);
    if (key && !ctx.placeNames.has(key)) ctx.placeNames.set(key, place.trim());
}

function participantsText(ctx: BuildCtx, list: readonly EventParticipant[] | undefined): string {
    const R = ctx.S.events.roles;
    return (list ?? []).map(pt => {
        const linked = pt.personId ? ctx.data.persons[pt.personId] : undefined;
        return joined(R[pt.role] ?? '', linked ? plainName(linked) : pt.name, pt.note);
    }).filter(Boolean).join(' · ');
}

function personDoc(ctx: BuildCtx, p: Person): FtDoc {
    const { data, S } = ctx;
    const fields: FtField[] = [];
    const name = joined(p.firstName, p.lastName, p.marriedSurname, p.marriedFirstName, ...(p.nameVariants ?? []));
    field(fields, 'name', name, undefined, true);
    // Other forms of the surnames (Fíšková ↔ Fišek, the spellings the tree groups): found, never shown.
    const own = new Set([foldText(p.lastName ?? ''), foldText(p.marriedSurname ?? '')]);
    const forms = [...surnameForms(p.lastName ?? '', data), ...(p.marriedSurname ? surnameForms(p.marriedSurname, data) : [])]
        .filter(f => !own.has(foldText(f)));
    field(fields, 'forms', forms.join(' '), undefined, true);
    field(fields, 'birth', joined(p.birthDate, p.birthPlace), 'birth');
    field(fields, 'death', joined(p.deathDate, p.deathPlace), 'death');
    field(fields, 'cause', p.deathCause, 'death');
    field(fields, 'address', p.birthAddress, 'birth');
    field(fields, 'address', p.deathAddress, 'death');
    field(fields, 'question', p.question);
    field(fields, 'refn', p.refn);
    notePlace(ctx, p.birthPlace);
    notePlace(ctx, p.deathPlace);
    for (const ev of p.events ?? []) {
        notePlace(ctx, ev.place);
        if (ev.type === 'occupation') {
            field(fields, 'occupation', ev.note, ev.id);
            field(fields, 'event', joined(ev.date, ev.place), ev.id);
        } else if (ev.type === 'godparent' || ev.type === 'weddingWitness') {
            // A part at another's event (spec 166 C22): the role and whose event it was.
            const role = ev.roleAt?.role ?? (ev.type === 'godparent' ? 'godparent' : 'witness');
            const whose = ev.roleAt?.personId ? plainName(data.persons[ev.roleAt.personId])
                : ev.roleAt?.partnershipId ? coupleNames(data, data.partnerships[ev.roleAt.partnershipId]) : '';
            field(fields, 'role', joined(S.events.types[ev.type], S.events.roles[role], whose, ev.date, ev.place, ev.gedcomValue), ev.id);
        } else {
            field(fields, 'event', joined(ev.type === 'custom' ? ev.customLabel : '', ev.date, ev.place, ev.gedcomValue), ev.id);
        }
        field(fields, 'address', ev.address, ev.id);
        field(fields, 'cause', ev.cause, ev.id);
        field(fields, 'participant', participantsText(ctx, ev.participants), ev.id);
    }
    // The marriages: date and place (spec 166 C22).
    for (const uid of p.partnerships) {
        const u = data.partnerships[uid];
        if (u) field(fields, 'marriage', joined(u.startDate, u.startPlace), uid);
    }
    const doc: FtDoc = { type: 'person', id: p.id, owner: p.id, owners: [p.id], title: plainName(p), titleOwn: true, fields };
    const ref = researchPersonRef(p.refn);
    if (ref) doc.num = { kind: 'p', n: Number(ref.slice(1)) };
    return doc;
}

function coupleNames(data: StromData, u: Partnership | undefined): string {
    if (!u) return '';
    return [data.persons[u.person1Id], data.persons[u.person2Id]]
        .filter(p => p && !p.isPlaceholder).map(p => plainName(p)).join(' & ');
}

function coupleOwners(data: StromData, u: Partnership): PersonId[] {
    return [u.person1Id, u.person2Id].filter(id => data.persons[id] && !data.persons[id].isPlaceholder);
}

function storyDoc(ctx: BuildCtx, story: Story | undefined, kind: 'person' | 'couple', id: string, owners: PersonId[], ownerTitle: string): FtDoc | null {
    const text = story?.text?.trim() ? story.text : '';
    if (!text) return null;
    const fields: FtField[] = [];
    const own = story!.title?.trim() ?? '';
    field(fields, 'title', own, undefined, true);
    // The text as the story's dialog reads it: the research's bare source codes as the sources' titles.
    field(fields, 'text', ctx.named(text));
    return {
        type: 'story', id: `${kind}:${id}`, kind, ref: id, owner: owners[0], owners,
        title: own || ownerTitle, titleOwn: !!own, fields,
    };
}

function noteDoc(kind: FtDocKind, id: string, ref: string, owners: PersonId[], title: string, text: string | undefined): FtDoc | null {
    const fields: FtField[] = [];
    field(fields, 'note', text, ref);
    if (!fields.length) return null;
    return { type: 'note', id: `${id}:${ref}`, kind, ref, owner: owners[0], owners, title, titleOwn: false, fields };
}

function* personDocs(ctx: BuildCtx, p: Person): Generator<FtDoc> {
    yield personDoc(ctx, p);
    const own = [p.id];
    const name = plainName(p);
    cite(ctx, p.sourceIds, own);
    cite(ctx, p.birthSourceIds, own);
    cite(ctx, p.deathSourceIds, own);
    const story = storyDoc(ctx, p.story, 'person', p.id, own, name);
    if (story) yield story;
    let d = noteDoc('personNote', p.id, 'notes', own, name, p.notes);
    if (d) yield d;
    for (const ev of p.events ?? []) {
        cite(ctx, ev.sourceIds, own);
        if (ev.type === 'occupation') continue;
        d = noteDoc('event', p.id, ev.id, own, name, ev.note);
        if (d) yield d;
    }
    d = noteDoc('personStory', p.id, 'story', own, name, p.story?.note);
    if (d) yield d;
    yield* researchDocs(p);
}

function* researchDocs(p: Person): Generator<FtDoc> {
    const r = p.research;
    if (!r) return;
    const own = [p.id];
    const base = { type: 'research' as const, owner: p.id, owners: own, titleOwn: true };
    for (const [i, h] of (r.hypotheses ?? []).entries()) {
        const fields: FtField[] = [];
        const ref = h.id ?? String(i);
        field(fields, 'title', h.title, undefined, true);
        field(fields, 'note', h.note);
        field(fields, 'decision', h.decision);
        for (const v of h.variants ?? []) field(fields, 'variant', v.title, v.id);
        if (!fields.length) continue;
        const n = researchNumber(h.id, 'H');
        yield { ...base, id: `${p.id}:h:${ref}`, kind: 'hypo', ref, title: h.title, fields, ...(n !== undefined ? { num: { kind: 'h' as const, n } } : {}) };
    }
    for (const c of r.conflicts ?? []) {
        const fields: FtField[] = [];
        field(fields, 'title', c.title, undefined, true);
        for (const v of c.values ?? []) field(fields, 'value', v.value);
        if (c.decision) field(fields, 'decision', c.decision.value);
        if (!fields.length) continue;
        const n = researchNumber(c.id, 'X');
        yield { ...base, id: `${p.id}:x:${c.id}`, kind: 'conflict', ref: c.id, title: c.title ?? '', fields, ...(n !== undefined ? { num: { kind: 'x' as const, n } } : {}) };
    }
    for (const [i, s] of (r.searched ?? []).entries()) {
        const fields: FtField[] = [];
        field(fields, 'title', s.title, undefined, true);
        if (fields.length) yield { ...base, id: `${p.id}:q:${i}`, kind: 'searched', ref: String(i), title: s.title, fields };
    }
    for (const w of r.waits ?? []) {
        const fields: FtField[] = [];
        field(fields, 'title', w.title, undefined, true);
        field(fields, 'on', w.on);
        field(fields, 'group', w.group?.name);
        if (fields.length) yield { ...base, id: `${p.id}:w:${w.id}`, kind: 'waiting', ref: w.id, title: w.title ?? '', fields };
    }
}

function* coupleDocs(ctx: BuildCtx, u: Partnership): Generator<FtDoc> {
    const { data } = ctx;
    const owners = coupleOwners(data, u);
    if (!owners.length) return;
    const title = coupleNames(data, u);
    cite(ctx, u.sourceIds, owners);
    cite(ctx, u.divorceSourceIds, owners);
    notePlace(ctx, u.startPlace);
    notePlace(ctx, u.endPlace);
    const fields: FtField[] = [];
    field(fields, 'place', u.startPlace, 'start');
    field(fields, 'place', u.endPlace, 'end');
    field(fields, 'address', u.address);
    field(fields, 'participant', participantsText(ctx, u.participants));
    for (const ev of u.events ?? []) {
        cite(ctx, ev.sourceIds, owners);
        notePlace(ctx, ev.place);
        field(fields, 'event', joined(ev.type === 'custom' ? coupleEventLabel(ev as CoupleEvent) : '', ev.date, ev.place), ev.id);
        field(fields, 'address', ev.address, ev.id);
        field(fields, 'cause', ev.cause, ev.id);
        field(fields, 'participant', participantsText(ctx, ev.participants), ev.id);
    }
    if (fields.length) yield { type: 'couple', id: u.id, ref: u.id, kind: 'couple', owner: owners[0], owners, title, titleOwn: false, fields };
    const story = storyDoc(ctx, u.story, 'couple', u.id, owners, title);
    if (story) yield story;
    let d = noteDoc('coupleNote', u.id, 'note', owners, title, u.note);
    if (d) yield d;
    for (const ev of u.events ?? []) {
        d = noteDoc('coupleEvent', u.id, ev.id, owners, title, ev.note);
        if (d) yield d;
    }
    d = noteDoc('coupleStory', u.id, 'story', owners, title, u.story?.note);
    if (d) yield d;
}

function sourceDoc(ctx: BuildCtx, s: Source): FtDoc | null {
    const fields: FtField[] = [];
    field(fields, 'title', s.title, undefined, true);
    field(fields, 'repository', s.repository);
    field(fields, 'callNumber', s.callNumber);
    field(fields, 'folio', s.folio);
    field(fields, 'reference', s.reference);
    field(fields, 'note', s.note);
    field(fields, 'transcript', s.transcript);
    field(fields, 'reading', s.reading);
    field(fields, 'gedcomText', s.gedcomText);
    field(fields, 'gedcomAuthor', s.gedcomAuthor);
    for (const ex of s.excerpts ?? []) {
        field(fields, 'caption', ex.caption, ex.id);
        field(fields, 'clip', ex.clip, ex.id);
    }
    if (!fields.length) return null;
    const owners = [...(ctx.citedBy.get(s.id) ?? [])];
    return { type: 'source', id: s.id, title: s.title ?? '', titleOwn: true, fields, ...(owners.length ? { owner: owners[0], owners } : {}) };
}

function mediaDoc(ctx: BuildCtx, m: Attachment): FtDoc | null {
    const fields: FtField[] = [];
    field(fields, 'title', m.title, undefined, true);
    field(fields, 'mediaName', m.name);
    field(fields, 'mediaNote', m.note);
    if (!fields.length) return null;
    const owners = new Set<PersonId>();
    for (const pl of m.places ?? []) {
        if ('personId' in pl) owners.add(pl.personId);
        else if ('partnershipId' in pl) {
            const u = ctx.data.partnerships[pl.partnershipId];
            if (u) coupleOwners(ctx.data, u).forEach(id => owners.add(id));
        } else if ('sourceId' in pl) ctx.citedBy.get(pl.sourceId)?.forEach(id => owners.add(id));
    }
    const list = [...owners];
    return {
        type: 'media', id: m.id, title: m.title?.trim() || m.name, titleOwn: !!m.title?.trim(), fields,
        ...(list.length ? { owner: list[0], owners: list } : {}),
    };
}

function* placeDocs(ctx: BuildCtx): Generator<FtDoc> {
    const { data } = ctx;
    // The place a record is, by the key of the facts' place (placeRefs), to open the Places dialog on its row.
    const keyOf = new Map<string, string>();
    for (const [key, id] of Object.entries(data.placeRefs ?? {})) if (!keyOf.has(id)) keyOf.set(id, key);
    const aliases = data.placeAliases ?? {};
    const done = new Set<string>();
    for (const rec of Object.values(data.placeRecords ?? {}) as PlaceRecord[]) {
        const key = keyOf.get(rec.id);
        const fields: FtField[] = [];
        for (const n of rec.names ?? []) field(fields, 'name', n.name, undefined, true);
        if (key) {
            for (const a of aliases[key] ?? []) field(fields, 'alias', a);
            done.add(key);
        }
        field(fields, 'why', rec.why);
        field(fields, 'needs', rec.needs);
        field(fields, 'unlocated', rec.unlocated);
        field(fields, 'source', rec.source?.title);
        if (!fields.length) continue;
        const title = (key && ctx.placeNames.get(key)) || rec.names?.[0]?.name || rec.id;
        yield { type: 'place', id: key ?? rec.id, ref: rec.id, title, titleOwn: true, fields };
    }
    for (const [key, list] of Object.entries(aliases)) {
        if (done.has(key) || !list?.length) continue;
        const fields: FtField[] = [];
        const title = ctx.placeNames.get(key) ?? key;
        field(fields, 'name', title, undefined, true);
        for (const a of list) field(fields, 'alias', a);
        yield { type: 'place', id: key, title, titleOwn: true, fields };
    }
}

function* listDocs(data: StromData): Generator<FtDoc> {
    for (const line of data.researchDirections?.lines ?? []) {
        const fields: FtField[] = [];
        field(fields, 'name', line.name, undefined, true);
        if (fields.length) yield { type: 'list', id: `line:${line.id}`, kind: 'line', ref: line.id, title: line.name, titleOwn: true, fields };
    }
    for (const list of peopleListsOf(data.personLists) ?? []) {
        const fields: FtField[] = [];
        field(fields, 'name', list.name, undefined, true);
        if (fields.length) yield { type: 'list', id: `list:${list.id}`, kind: 'list', ref: list.id, title: list.name, titleOwn: true, fields };
    }
}

/** Every document of a tree, people and couples first (they tell the sources who cites them), one at a time. */
function* ftDocs(data: StromData): Generator<FtDoc> {
    const ctx: BuildCtx = {
        data, S: strings, named: sourceCodeNamer(data.sources), citedBy: new Map(), placeNames: new Map(),
    };
    for (const p of Object.values(data.persons)) {
        if (p.isPlaceholder) continue;
        yield* personDocs(ctx, p);
    }
    for (const u of Object.values(data.partnerships)) yield* coupleDocs(ctx, u);
    for (const s of Object.values(data.sources ?? {})) {
        const d = sourceDoc(ctx, s);
        if (d) yield d;
    }
    for (const m of Object.values(data.media ?? {})) {
        if (m.removed) continue;
        const d = mediaDoc(ctx, m);
        if (d) yield d;
    }
    yield* placeDocs(ctx);
    yield* listDocs(data);
}

function emptyIndex(rev: number, privacy: PrivacyMode): FtIndex {
    return { rev, lang: getCurrentLanguage(), privacy, byType: new Map(), count: 0 };
}

function add(index: FtIndex, d: FtDoc): void {
    let list = index.byType.get(d.type);
    if (!list) index.byType.set(d.type, list = []);
    list.push(d);
    index.count++;
}

function source(data: StromData, opts: FtIndexOptions): StromData {
    const mode = opts.privacy ?? 'full';
    return mode === 'full' ? data : applyOutputPrivacy(data, mode, opts.currentYear);
}

/** The whole index at once (a small tree, tests). */
export function buildFtIndex(data: StromData, rev: number, opts: FtIndexOptions = {}): FtIndex {
    const tree = source(data, opts);
    const index = emptyIndex(rev, opts.privacy ?? 'full');
    withSurnameRules(tree, () => {
        for (const d of ftDocs(tree)) add(index, d);
    });
    return index;
}

/** Objects per batch: 1 000, on a phone 500 (spec 165, spec 159). */
export function ftBatchSize(): number {
    try {
        return isPhoneBar() ? 500 : 1000;
    } catch {
        return 1000;
    }
}

/** The next idle moment of the browser (a timeout where there is none). */
export function ftIdle(): Promise<void> {
    return new Promise(resolve => {
        const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
        if (typeof ric === 'function') ric(() => resolve(), { timeout: 200 });
        else setTimeout(resolve, 0);
    });
}

export interface FtBuildOptions extends FtIndexOptions {
    /** Objects per batch (default `ftBatchSize()`). */
    batch?: number;
    /** Stops the building (the promise rejects with an AbortError). */
    signal?: AbortSignal;
}

function aborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
}

/** Work on the index between two idle moments (ms): a character typed meanwhile is not held up. */
const FT_SLICE_MS = 6;

/** The index in batches between idle moments: typing never waits for it. A batch ends early after FT_SLICE_MS. */
export async function buildFtIndexAsync(data: StromData, rev: number, opts: FtBuildOptions = {}): Promise<FtIndex> {
    const batch = Math.max(1, opts.batch ?? ftBatchSize());
    const tree = source(data, opts);
    const index = emptyIndex(rev, opts.privacy ?? 'full');
    const docs = ftDocs(tree);
    const pass = surnameRulesInParts(tree);
    for (;;) {
        aborted(opts.signal);
        let done = false;
        pass(() => {
            const until = performance.now() + FT_SLICE_MS;
            for (let i = 0; i < batch; i++) {
                const next = docs.next();
                if (next.done) { done = true; return; }
                add(index, next.value);
                if (i % 16 === 15 && performance.now() >= until) return;
            }
        });
        if (done) return index;
        await ftIdle();
    }
}

// ---------------------------------------------------------------------------
// The one index of the open tree, by revision
// ---------------------------------------------------------------------------

interface CacheEntry {
    data: StromData;
    key: string;
    index: FtIndex | null;
    pending: Promise<FtIndex> | null;
}

let cache: CacheEntry | null = null;

function cacheKey(rev: number, opts: FtIndexOptions): string {
    return `${rev}\u0001${getCurrentLanguage()}\u0001${opts.privacy ?? 'full'}`;
}

/** The index of this tree at this revision when it is built already (null: not yet, or the data changed). */
export function peekFtIndex(data: StromData, rev: number, opts: FtIndexOptions = {}): FtIndex | null {
    return cache && cache.data === data && cache.key === cacheKey(rev, opts) ? cache.index : null;
}

/**
 * The index of this tree at this revision: the one built already, the one
 * being built, or a new one in batches (the previous one is dropped). The
 * language is part of it (the names of roles), so another language builds anew.
 */
export function ftIndexFor(data: StromData, rev: number, opts: FtBuildOptions = {}): Promise<FtIndex> {
    const key = cacheKey(rev, opts);
    if (cache && cache.data === data && cache.key === key) {
        if (cache.index) return Promise.resolve(cache.index);
        if (cache.pending) return cache.pending;
    }
    const entry: CacheEntry = { data, key, index: null, pending: null };
    cache = entry;
    entry.pending = buildFtIndexAsync(data, rev, opts).then(index => {
        if (cache === entry) { entry.index = index; entry.pending = null; }
        return index;
    }, err => {
        if (cache === entry) cache = null;
        throw err;
    });
    return entry.pending;
}

/** Forgets the index (tests, a tree closed). */
export function resetFtIndexCache(): void {
    cache = null;
}
