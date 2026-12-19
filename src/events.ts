/**
 * Life-event helpers. birth/death are represented by the first-class
 * birthDate/deathDate fields and are NOT selectable here; they are only shown
 * read-only in the UI, synthesized from those fields.
 */

import { CoupleEvent, CoupleEventType, LifeEvent, LifeEventType, StromData } from './types.js';
import { dateSortKey, parseFlexDate, yearFraction, yearOf } from './dates.js';
import { strings } from './strings.js';

/**
 * Event types a user can add (birth/death excluded — they are first-class),
 * in the order a life runs rather than alphabetically.
 */
export const SELECTABLE_EVENT_TYPES: LifeEventType[] = [
    'baptism', 'confirmation', 'firstCommunion', 'barMitzvah', 'batMitzvah',
    'education', 'occupation', 'ordination', 'residence', 'census', 'military',
    'emigration', 'immigration', 'naturalization',
    'religion', 'nationality', 'title', 'adoption',
    // A part at another's event recorded as the person's own (spec 085 §6).
    'godparent', 'weddingWitness',
    'will', 'probate', 'burial', 'cremation', 'exhumation', 'custom',
];

/**
 * Event types whose VALUE rides on the GEDCOM tag's own line rather than in a
 * subordinate structure: `1 OCCU blacksmith`, `1 RELI Lutheran`. For these the
 * event's note is not a remark about the fact — it IS the fact, which is why
 * the form labels the field with the fact's own name and why the event row and
 * the life timeline show it instead of leaving the line saying only "Occupation".
 */
const VALUE_ON_TAG_EVENT_TYPES = new Set<LifeEventType>([
    'occupation', 'religion', 'title', 'nationality',
]);

/**
 * Event types that can happen to several persons at once and so can be one
 * event shared by them (spec 085 §1, LifeEvent.shareId): a census, a
 * residence, a move, military service, a naturalization, a custom event.
 * A birth, a baptism, a death and the other rites are each person's own.
 */
const SHAREABLE_EVENT_TYPES = new Set<string>([
    'census', 'residence', 'emigration', 'immigration', 'military', 'naturalization', 'custom',
]);

/** Whether an event of this type can be shared by several persons (see SHAREABLE_EVENT_TYPES). */
export function eventIsShareable(type: unknown): boolean {
    return typeof type === 'string' && SHAREABLE_EVENT_TYPES.has(type);
}

/** Whether this event's note carries the fact itself (see the set above). */
export function eventValueIsOnTag(type: LifeEventType): boolean {
    return VALUE_ON_TAG_EVENT_TYPES.has(type);
}

/**
 * What to offer for an event's own value (a denomination): the values the
 * tree's events of the type carry, most used first (the first spelling seen
 * of each), then the `common` ones not among them.
 */
export function eventValueOffer(data: StromData, type: LifeEventType, common: readonly string[]): string[] {
    const counts = new Map<string, { value: string; n: number }>();
    for (const person of Object.values(data.persons)) {
        for (const ev of person.events ?? []) {
            const value = ev.type === type ? ev.note?.trim() : '';
            if (!value || value.includes('\n')) continue;
            const key = value.toLocaleLowerCase();
            const hit = counts.get(key);
            if (hit) hit.n++;
            else counts.set(key, { value, n: 1 });
        }
    }
    const used = [...counts.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)).map(v => v.value);
    return [...used, ...common.filter(v => !counts.has(v.toLocaleLowerCase()))];
}

/**
 * Event types where a register names people besides the subject.
 *
 * Parish books record witnesses for the sacramental and legal acts —
 * godparents at a baptism, witnesses at a wedding, the people who attended a
 * burial or reported a death. Nobody ever witnessed a change of address or a
 * change of trade, so offering the field on residence, occupation, schooling
 * or emigration only adds a control that is never filled in.
 *
 * 'custom' stays in: it carries whatever the user (or the GEDCOM importer,
 * which files stray godparents under a "Birth record" event) puts there.
 */
const PARTICIPANT_EVENT_TYPES = new Set<LifeEventType>([
    'birth', 'death', 'baptism', 'burial', 'custom',
    // The rest of the sacraments and rites name a sponsor the same way a
    // baptism names godparents…
    'confirmation', 'firstCommunion', 'barMitzvah', 'batMitzvah', 'ordination',
    // …and a legal act names the people who witnessed it.
    'adoption', 'naturalization', 'will', 'probate', 'cremation',
]);

/**
 * Whether to offer the godparents/witnesses field for an event.
 *
 * An event that already names someone always shows them — hiding recorded
 * data because the type does not usually carry it would lose it silently on
 * the next save.
 */
export function eventTakesParticipants(type: LifeEventType, hasParticipants = false): boolean {
    return hasParticipants || PARTICIPANT_EVENT_TYPES.has(type);
}

/**
 * The most recent of the given events: the newest DATED one; an undated event
 * only when none has a date (sortLifeEvents puts undated events last, which
 * would make any undated entry "the latest").
 */
export function newestLifeEvent(events: LifeEvent[]): LifeEvent | null {
    if (events.length === 0) return null;
    const sorted = sortLifeEvents(events);
    const dated = sorted.filter(e => yearOf(e.date) !== null);
    return dated.length > 0 ? dated[dated.length - 1] : sorted[sorted.length - 1];
}

/** Year plus the fraction of it the date gives (flex-date aware), or null. */
function dateKey(date: string | undefined): number | null {
    const y = yearOf(date);
    return y === null ? null : y + yearFraction(date);
}

/**
 * Chronological order by date (flex-date aware; a date of one year by its
 * month and day). Undated events sort last; ties break by id for a stable order.
 */
export function sortLifeEvents(events: LifeEvent[]): LifeEvent[] {
    return [...events].sort((a, b) => {
        const ka = dateKey(a.date);
        const kb = dateKey(b.date);
        if (ka === null && kb === null) return a.id.localeCompare(b.id);
        if (ka === null) return 1;
        if (kb === null) return -1;
        if (ka !== kb) return ka - kb;
        return a.id.localeCompare(b.id);
    });
}

/** Events recorded after a death: what happened to the body and the estate. */
export function isPosthumousEvent(type: LifeEventType | undefined): boolean {
    return type === 'burial' || type === 'cremation' || type === 'exhumation' || type === 'probate';
}

/**
 * Own events whose place says nothing of where the person lived (K043): the
 * place of a rite (a baptism or another sacrament is held in the parish
 * church, often not in the village of birth; an ordination in a cathedral),
 * of the body and the estate after a death (the cemetery, the crematorium,
 * the court), of a will, and of the person's part at someone else's rite (a
 * godparent, a wedding witness — like the derived participations, which are
 * no places lived either). Every place-of-living view takes it: the band of
 * places lived on the person's chart, the history of the places lived in, the
 * count of places on the person page and the moves of a line's timeline.
 *
 * Kept as places lived: a residence and a census (the home itself), an
 * occupation, military service and education (where the person spent that
 * time), an emigration (the place left) and an immigration (the place
 * reached), a naturalization (done where the person settled), an adoption,
 * a title, a nationality and a religion (rarely placed, and then mostly at
 * home), and a custom event. A couple's events (banns, a licence, a contract…)
 * are kept too: they are read or signed where the couple lives.
 */
export const NOT_RESIDENCE_EVENT_TYPES: ReadonlySet<LifeEventType> = new Set<LifeEventType>([
    'baptism', 'confirmation', 'firstCommunion', 'barMitzvah', 'batMitzvah', 'ordination',
    'burial', 'cremation', 'exhumation', 'probate', 'will',
    'godparent', 'weddingWitness',
]);

/** Whether an own event's place counts as a place the person lived in (see NOT_RESIDENCE_EVENT_TYPES). */
export function isResidenceEventType(type: LifeEventType | undefined): boolean {
    return !type || !NOT_RESIDENCE_EVENT_TYPES.has(type);
}

/** One row of a person's life list: the birth, an own event, or the death. */
export type LifeListEntry =
    | { kind: 'birth' }
    | { kind: 'death' }
    | { kind: 'event'; event: LifeEvent };

/**
 * A person's birth, own events and death in the order of a life, by the rule
 * of the life timeline (computePersonLifeline): by date, a birth known only by
 * the year opening it and a death known only by the year closing it; a baptism never ahead
 * of the birth, a burial, cremation or probate never ahead of the death, with
 * an equal or missing day as much as with a slip in the record. A birth
 * without a date stays first; undated events come after the dated ones, an
 * undated death after them and its burial or probate after it.
 *
 * `birth` / `death` are null when the person has none to show.
 */
export function orderLifeList(
    birth: { date?: string } | null,
    death: { date?: string } | null,
    events: LifeEvent[],
): LifeListEntry[] {
    interface Row { entry: LifeListEntry; key: number; rank: number; id: string }
    const rows: Row[] = [];
    let birthKey: number | undefined;
    let deathKey: number | undefined;
    if (birth) {
        const y = yearOf(birth.date);
        birthKey = y === null ? -Infinity
            : parseFlexDate(birth.date)?.month !== undefined ? y + yearFraction(birth.date) : y + 0.001;
        rows.push({ entry: { kind: 'birth' }, key: birthKey, rank: 0, id: '' });
    }
    if (death) {
        const y = yearOf(death.date);
        deathKey = y === null ? Infinity
            : parseFlexDate(death.date)?.month !== undefined ? y + yearFraction(death.date) : y + 0.999;
        rows.push({ entry: { kind: 'death' }, key: deathKey, rank: 8, id: '' });
    }
    for (const event of events) {
        let key = dateKey(event.date) ?? Infinity;
        let rank = 5;
        if (event.type === 'baptism') {
            rank = 1;
            if (birthKey !== undefined) key = Math.max(key, birthKey);
        } else if (isPosthumousEvent(event.type)) {
            rank = event.type === 'probate' ? 10 : 9;
            if (deathKey !== undefined) key = Math.max(key, deathKey);
        }
        rows.push({ entry: { kind: 'event', event }, key, rank, id: event.id });
    }
    rows.sort((a, b) => (a.key === b.key ? 0 : a.key < b.key ? -1 : 1)
        || a.rank - b.rank || a.id.localeCompare(b.id));
    return rows.map(r => r.entry);
}

// ==================== COUPLE EVENTS ====================

/** The groups of the couple event editor's type list, in the order a marriage runs. */
export type CoupleEventGroup = 'before' | 'during' | 'end' | 'other';
export const COUPLE_EVENT_GROUPS: readonly { group: CoupleEventGroup; types: readonly CoupleEventType[] }[] = [
    { group: 'before', types: ['engagement', 'banns', 'marriageLicence', 'marriageContract', 'marriageSettlement'] },
    { group: 'during', types: ['residence', 'census'] },
    { group: 'end', types: ['divorceFiled', 'annulment'] },
    { group: 'other', types: ['custom'] },
];

/** Every couple event type, in the editor's order (also the tie-break of sorting). */
export const COUPLE_EVENT_TYPES: readonly CoupleEventType[] = COUPLE_EVENT_GROUPS.flatMap(g => g.types);

/** What a couple's event is called: its own label when custom, else the type's name. */
export function coupleEventLabel(event: Pick<CoupleEvent, 'type' | 'customLabel'>): string {
    if (event.type === 'custom' && event.customLabel?.trim()) return event.customLabel.trim();
    return strings.partnerEvents.types[event.type];
}

/**
 * LifeEvent type -> GEDCOM tag. Types with no GEDCOM equivalent ('military',
 * 'exhumation', 'custom') ride on the generic EVEN tag with a TYPE label; birth and death
 * are the person's own BIRT / DEAT (not events of the list).
 */
export const LIFE_EVENT_TAG: Readonly<Partial<Record<LifeEventType, string>>> = {
    baptism: 'BAPM', burial: 'BURI', occupation: 'OCCU', residence: 'RESI',
    emigration: 'EMIG', immigration: 'IMMI', education: 'EDUC', religion: 'RELI',
    confirmation: 'CONF', firstCommunion: 'FCOM', barMitzvah: 'BARM',
    batMitzvah: 'BASM', ordination: 'ORDN', adoption: 'ADOP',
    naturalization: 'NATU', will: 'WILL', probate: 'PROB', cremation: 'CREM',
    title: 'TITL', nationality: 'NATI', census: 'CENS',
};

/** The GEDCOM tag under FAM each type is written as ('custom' rides on EVEN + TYPE). */
export const COUPLE_EVENT_TAG: Readonly<Record<CoupleEventType, string>> = {
    engagement: 'ENGA', banns: 'MARB', marriageLicence: 'MARL', marriageContract: 'MARC',
    marriageSettlement: 'MARS', residence: 'RESI', census: 'CENS',
    divorceFiled: 'DIVF', annulment: 'ANUL', custom: 'EVEN',
};

/** The couple event type a FAM tag reads as, or null. */
export function coupleEventTypeOfTag(tag: string): CoupleEventType | null {
    for (const type of COUPLE_EVENT_TYPES) if (COUPLE_EVENT_TAG[type] === tag) return type;
    return null;
}

export function isCoupleEventType(value: unknown): value is CoupleEventType {
    return typeof value === 'string' && (COUPLE_EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * Which details a couple event offers behind the quiet link (a filled one
 * shows whatever the type): a cause only where something ended, each
 * partner's age where a record states it (banns, a census), a house always.
 */
export function coupleEventDetails(type: CoupleEventType): ('cause' | 'ages' | 'address')[] {
    switch (type) {
        case 'custom': return ['cause', 'ages', 'address'];
        case 'divorceFiled':
        case 'annulment': return ['cause', 'address'];
        case 'banns':
        case 'census': return ['ages', 'address'];
        default: return ['address'];
    }
}

/**
 * Chronological order: by the start of the date, equal dates in the order of
 * the type list, undated events last in the order they were written down.
 */
export function sortCoupleEvents(events: readonly CoupleEvent[]): CoupleEvent[] {
    const order = (e: CoupleEvent) => COUPLE_EVENT_TYPES.indexOf(e.type);
    return events
        .map((event, index) => ({ event, index }))
        .sort((a, b) => {
            const ka = dateSortKey(a.event.date);
            const kb = dateSortKey(b.event.date);
            if (!ka || !kb) return !ka && !kb ? a.index - b.index : (ka ? -1 : 1);
            if (ka !== kb) return ka < kb ? -1 : 1;
            return order(a.event) - order(b.event) || a.index - b.index;
        })
        .map(x => x.event);
}

// ==================== CENSUS ====================

/**
 * The names a person's `1 CENS` got up to Strom 3.27, when the census had no
 * type of a person's own and the import made it a custom event named in the
 * language of the app (strings.gedcomNotes.census of en, cs, de, pl then;
 * the same words as the census type's name now). A `2 TYPE` under it gave
 * the custom event its text instead, which a custom event of another file's
 * `1 EVEN` / `2 TYPE` gets too, so those are left as they are.
 */
const LEGACY_CENSUS_LABELS: ReadonlySet<string> = new Set(['census', 'sčítání lidu', 'volkszählung', 'spis ludności']);

/** Whether a custom event is a census an older import read (see LEGACY_CENSUS_LABELS). */
export function isLegacyCensus(ev: Pick<LifeEvent, 'type' | 'customLabel'>): boolean {
    return ev.type === 'custom' && typeof ev.customLabel === 'string'
        && LEGACY_CENSUS_LABELS.has(ev.customLabel.normalize('NFC').trim().toLowerCase());
}

/**
 * Data version 20: a person's custom event named only "Census" (in one of
 * the app's languages: an older import's `1 CENS`, or one written by hand
 * when the census was no type of a person's own) becomes a census. Its date,
 * place, age, house, note, citations and participants stay as they are; only
 * the type and the label (the census type's name) change, so the same file
 * loaded again pairs with it. Returns how many events changed.
 */
export function convertLegacyCensusEvents(data: StromData): number {
    let changed = 0;
    for (const person of Object.values(data.persons ?? {})) {
        if (!person || !Array.isArray(person.events)) continue;
        for (const ev of person.events) {
            if (!ev || typeof ev !== 'object' || !isLegacyCensus(ev) || ev.roleAt) continue;
            ev.type = 'census';
            delete ev.customLabel;
            changed++;
        }
    }
    return changed;
}

/**
 * A census's `2 TYPE` while its note still begins with it
 * (LifeEvent.gedcomType, CoupleEvent.gedcomType): the text, and the rest of
 * the note; null when the event has none or its note no longer starts with it.
 */
export function censusTypeText(ev: { type: string; note?: string; gedcomType?: string }): { text: string; note?: string } | null {
    const text = ev.gedcomType;
    if (ev.type !== 'census' || typeof text !== 'string' || !text.trim() || typeof ev.note !== 'string') return null;
    if (ev.note !== text && !ev.note.startsWith(`${text}\n`)) return null;
    const rest = ev.note.slice(text.length).replace(/^\n/, '');
    return { text, ...(rest.trim() ? { note: rest } : {}) };
}
