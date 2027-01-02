/**
 * Living-person privacy filter for exports.
 *
 * When a tree leaves the family (shared/embedded/GEDCOM export), details of
 * people who are probably still alive can be hidden. The filter always returns
 * a DEEP COPY and never mutates the original; the tree STRUCTURE (ids,
 * relationships, partnerships, gender) is always preserved so the exported tree
 * still renders.
 */

import { runToEnd } from './steps.js';
import { lineNamesShown } from './lineage.js';
import { rewriteStorySources, storySourceIds } from './story-sources.js';
import { StromData, Person, PersonId, Partnership, SourceExcerpt, type EventParticipant } from './types.js';
import { strings } from './strings.js';
import { safeHttpUrl } from './validation.js';
import { latestYearOf, yearOf } from './dates.js';
import { collectHouses, dropHouseLinks } from './houses.js';
import { houseKey } from './places.js';
import { forgetHiddenImports } from './import-origin.js';
import { withoutHandedFrom } from './handed-from.js';
import { tidyShares } from './shared-events.js';
import { stripPhotosInPlace, dropDanglingPortraitSources } from './photo.js';
import { allMedia, dropMediaPlaces, mediaSourceIds, placePartnershipId, placePersonId, pruneMedia } from './media.js';
import { LAST_FOCUSED, oppositeGender, PERSON_CITATION_FIELDS } from './model-values.js';
import { stripAttachmentsInPlace, stripExcerptsInPlace } from './attachments.js';
import { extractSubtree } from './subtree.js';
import { applyOutputImages } from './output-research-images.js';
import { protectResearchRefs, type CutOutside } from './gift-research-trace.js';

/**
 * How an output shows the living. 'omit' (spec 151 P2, story 4): the living
 * are not in the output at all — a file leaves them out with their links, a
 * drawing keeps an empty card in their place (`omitAsBlank`), a text is
 * written from the tree without them (`omitLivingForText`).
 */
export type PrivacyMode = 'full' | 'initials' | 'anonymous' | 'minimal' | 'omit';

/**
 * The modes in the one order every output shows them (spec 151 §1), mildest
 * first. Every choice of a mode takes this list.
 */
export const PRIVACY_ORDER: readonly PrivacyMode[] = ['full', 'initials', 'minimal', 'anonymous', 'omit'];

/** Whether `value` is one of the modes (a remembered or a file's choice read back). */
export function isPrivacyMode(value: unknown): value is PrivacyMode {
    return typeof value === 'string' && (PRIVACY_ORDER as readonly string[]).includes(value);
}

/**
 * The mode a text in an output names the living by (spec 151 P2): under
 * 'omit' the strictest of the text modes ('anonymous', "Living person"),
 * which leaves nothing of them; otherwise the mode itself. Under 'omit' a
 * text leaves the living out first (`omitLivingForText`): the mode is only
 * the safeguard for what would still name one.
 */
export function textPrivacyMode(mode: PrivacyMode): Exclude<PrivacyMode, 'omit'> {
    return mode === 'omit' ? 'anonymous' : mode;
}

const MODE_LABEL_KEY = { full: 'modeFull', initials: 'modeInitials', minimal: 'modeMinimal', anonymous: 'modeAnonymous', omit: 'modeOmit' } as const;

/** The name of a mode in the block (spec 151 §1); `short` the short form of a window's bar or a phone's summary. */
export function privacyModeLabel(mode: PrivacyMode, short = false): string {
    return short ? strings.privacy.short[mode] : strings.privacy[MODE_LABEL_KEY[mode]];
}

/** The sentence under the block: what the mode does to the living (spec 151 §1). */
export function privacyModeDesc(mode: PrivacyMode): string {
    return strings.privacy.desc[mode];
}

// ==================== GRANULAR EXPORT CONTENT ====================

/**
 * Which content categories an export carries. Independent of the living-privacy
 * filter above: privacy obscures WHO, content options decide WHAT extras (heavy
 * media, free-text notes, the source apparatus) travel with the file. All true
 * is the full archive.
 */
export interface ContentOptions {
    photos: boolean;
    attachments: boolean;
    notes: boolean;
    sources: boolean;
    /**
     * Source images, when the export offers them apart from attachments (a
     * tree with images from its research): none, those in the app (the
     * file's excerpts and the ones loaded from the research), or all — the
     * rest loaded before the export. Missing: excerpts go with attachments.
     */
    sourceImages?: SourceImagesChoice;
    /** Excerpts loaded from the research, by source id: written as the sources' own (with `sourceImages` app / all). */
    researchExcerpts?: Readonly<Record<string, readonly SourceExcerpt[]>>;
    /** The file has no research: no source says its image is held there (B094). Missing: the marks stay. */
    dropHeldImages?: boolean;
    /**
     * An output that leaves the tree (spec 145 T10, the HTML): the houses' locations shown (true; a house hidden by
     * hand still without) or left out (false), applyHouseLocations. Missing: the data's as they are (JSON, a backup).
     */
    houseLocations?: boolean;
    /**
     * An output for others (spec 145 T15): the houses' portraits for private use (a picture without a free licence)
     * go with it (true) or only their link (false, applyPrivatePictures). Missing: the data as they are.
     */
    privatePictures?: boolean;
    /**
     * An output that leaves the tree (spec 167 §4, the HTML; the gift calls applyReliability itself): each fact's
     * reliability goes with the file (true) or is left out (false, applyReliability). Missing: the data as they are.
     */
    reliability?: boolean;
}

export type SourceImagesChoice = 'none' | 'app' | 'all';

/** Everything included — the default (Complete archive) and the "all on" preset. */
export const ALL_CONTENT: ContentOptions = { photos: true, attachments: true, notes: true, sources: true };

/** Named export-content presets offered in the dialog. */
export type ContentPreset = 'complete' | 'small' | 'skeleton';

/**
 * Checkbox patterns behind the three presets:
 * - complete: the full archive (everything),
 * - small: no heavy media (photos + attachments), text kept — a file to email,
 * - skeleton: structure and names only (all four off).
 */
export const CONTENT_PRESETS: Record<ContentPreset | 'back', ContentOptions> = {
    complete: { photos: true, attachments: true, notes: true, sources: true, sourceImages: 'all' },
    small: { photos: false, attachments: false, notes: true, sources: true, sourceImages: 'none' },
    skeleton: { photos: false, attachments: false, notes: false, sources: false, sourceImages: 'none' },
    /**
     * GEDCOM "Back to {prog}" (spec 066 §4): the text of the tree with every
     * source and citation, no media — other programs do not read embedded
     * data URLs. Not a choice of the Content section (no button of its own).
     */
    back: { photos: false, attachments: false, notes: true, sources: true, sourceImages: 'none' },
};

/** The presets offered as buttons in the Content section, in their order. */
const DIALOG_PRESETS: readonly ContentPreset[] = ['complete', 'small', 'skeleton'];

/** The preset whose pattern equals `opts`, or null when the state is custom. */
export function matchContentPreset(opts: ContentOptions): ContentPreset | null {
    for (const name of DIALOG_PRESETS) {
        const p = CONTENT_PRESETS[name];
        // Source images: "complete" takes those in the app or all of them.
        const images = opts.sourceImages === undefined || opts.sourceImages === p.sourceImages
            || (name === 'complete' && opts.sourceImages === 'app');
        if (p.photos === opts.photos && p.attachments === opts.attachments
            && p.notes === opts.notes && p.sources === opts.sources && images) return name;
    }
    return null;
}

/**
 * Deep copy with every free-text note removed: person notes, partnership notes, the lists' notes,
 * life-event notes, event-participant notes, the narratives (which are the
 * longest free text in the tree) and the open question about a person. Identity, structure and all other fields are
 * preserved. Does not mutate the input.
 */
export function stripNotes(data: StromData): StromData {
    return stripNotesInPlace(structuredClone(data));
}

/** stripNotes on a copy of one's own: changes `copy`. */
export function stripNotesInPlace(copy: StromData): StromData {
    for (const person of Object.values(copy.persons)) {
        delete person.notes;
        delete person.story;
        // The open question is free text about the person too (GEDCOM _QUESTION).
        delete person.question;
        // What the research knows is free text too (hypotheses, searches).
        delete person.research;
        for (const ev of person.events ?? []) {
            delete ev.note;
            for (const part of ev.participants ?? []) delete part.note;
        }
    }
    for (const partnership of Object.values(copy.partnerships)) {
        delete partnership.note;
        delete partnership.story;
        for (const ev of partnership.events ?? []) {
            delete ev.note;
            for (const part of ev.participants ?? []) delete part.note;
        }
    }
    // The lists' notes (spec 189 U3): a highlight's note and the notes on the lists' people.
    if (copy.personLists) {
        copy.personLists = copy.personLists.map(list => {
            // The notes of a list of houses or files (spec 191).
            for (const item of [...(list.houses ?? []), ...(list.media ?? [])]) delete item.note;
            if (!list.personNotes && list.alert?.note === undefined) return list;
            const { personNotes: _gone, ...rest } = list;
            if (!rest.alert) return rest;
            const { note: _note, ...alert } = rest.alert;
            return { ...rest, alert };
        });
    }
    return copy;
}

/**
 * The notes of the lists of people on the people `gone` says (mutates `data`):
 * a list's note on a person is free text about them, so it goes where their own
 * notes go (spec 189 U3).
 */
export function dropListNotes(data: StromData, gone: (id: PersonId) => boolean): void {
    if (!data.personLists?.length) return;
    data.personLists = data.personLists.map(list => {
        if (!list.personNotes?.some(n => gone(n.person))) return list;
        const kept = list.personNotes.filter(n => !gone(n.person));
        const { personNotes: _gone, ...rest } = list;
        return kept.length ? { ...rest, personNotes: kept } : rest;
    });
}

/**
 * Deep copy with the whole source/citation apparatus removed: the sources
 * catalog and every reference into it — person/event/partnership sourceIds and
 * attachment.sourceId links — so nothing is left pointing at a source that is no
 * longer present. Does not mutate the input.
 */
export function stripSources(data: StromData): StromData {
    return stripSourcesInPlace(structuredClone(data));
}

/** stripSources on a copy of one's own: changes `copy`. */
export function stripSourcesInPlace(copy: StromData): StromData {
    delete copy.sources;
    // A file that was a source's document stays where else it is (a person's attachment).
    dropMediaPlaces(copy, place => 'sourceId' in place);
    for (const person of Object.values(copy.persons)) {
        delete person.sourceIds;
        delete person.birthSourceIds;
        delete person.deathSourceIds;
        // The research's conflicts and searches are part of the source apparatus.
        delete person.research;
        for (const ev of person.events ?? []) delete ev.sourceIds;
        rewriteStorySources(person.story, () => []);
    }
    for (const partnership of Object.values(copy.partnerships)) {
        delete partnership.sourceIds;
        delete partnership.divorceSourceIds;
        for (const ev of partnership.events ?? []) delete ev.sourceIds;
        rewriteStorySources(partnership.story, () => []);
    }
    return copy;
}

/** Scopes that are a fact about the person, not the research's plan. */
const FACT_SCOPES: readonly string[] = ['living', 'off-tree'];

/**
 * Every copy that leaves the app keeps what the records say about the edge
 * of the tree (what is missing and why, the window searched, the books, the
 * estimate, the hypotheses and the family outside the tree) and drops how
 * the research works on it: what comes next, the queue, tasks, searches,
 * sessions and their cost, the direction, a story's waiting new version,
 * the lines and side branches and who stands where in them, the waits.
 * That is the research's own state, stale in any copy and meaningless to
 * anyone else; the research tree gets it back with its next load. Mutates and returns `data` (a fresh copy).
 */
export function stripResearchWork(data: StromData): StromData {
    // A new version of a story waiting for the user is the research's
    // workshop too: the copy carries the approved story only.
    for (const partnership of Object.values(data.partnerships)) delete partnership.story?.draft;
    for (const person of Object.values(data.persons)) {
        delete person.story?.draft;
        const r = person.research;
        if (!r) continue;
        if (r.edge) {
            const e = r.edge;
            r.edge = {
                missing: e.missing,
                ...(e.scope && FACT_SCOPES.includes(e.scope) ? { scope: e.scope } : {}),
                ...(e.end ? { end: e.end } : {}),
                ...(e.records !== undefined ? { records: e.records } : {}),
                ...(e.est ? { est: e.est } : {}),
                ...(e.window ? { window: e.window } : {}),
                books: e.books,
                covered: e.covered,
                noRecords: e.noRecords,
                tasks: [],
                tried: [],
                conflicts: e.conflicts,
                hypos: e.hypos.map(h => ({ id: h.id, ...(h.join ? { join: h.join } : {}), ...(h.island !== undefined ? { island: h.island } : {}), tests: [], ...(h.variants ? { variants: h.variants } : {}),
                    ...(h.joins ? { joins: h.joins.map(j => ({ person: j.person, ...(j.variants ? { variants: j.variants } : {}), ...(j.island !== undefined ? { island: j.island } : {}) })) } : {}) })),
            };
        }
        if (r.island) r.island = { size: r.island.size, hypos: r.island.hypos };
        // Where the person stands in the lines, what is waited for and when the research added them: its workshop.
        delete r.places;
        delete r.waits;
        delete r.added;
    }
    delete data.researchDirections;
    return data;
}

/**
 * Normalise the legacy boolean "drop media" flag into full ContentOptions:
 * `false` keeps everything, `true` drops photos + attachments (the old
 * stripMedia behaviour) while keeping notes and sources.
 */
export function resolveContentOptions(content: boolean | ContentOptions): ContentOptions {
    if (typeof content === 'boolean') {
        return content ? { photos: false, attachments: false, notes: true, sources: true } : ALL_CONTENT;
    }
    return content;
}

/**
 * Deep copy of `data` keeping only the selected content categories. A thin
 * composition of the pure strip functions; the leading clone guarantees a fresh
 * object even when nothing is stripped. Does not mutate the input.
 */
export function applyContentOptions(data: StromData, content: boolean | ContentOptions): StromData {
    return runToEnd(applyContentOptionsSteps(data, content));
}

/** applyContentOptions in steps (src/steps.ts); `data` must not change before the last one. */
export function* applyContentOptionsSteps(data: StromData, content: boolean | ContentOptions): Generator<void, StromData, void> {
    const opts = resolveContentOptions(content);
    yield;
    // Whom a value came from stays in the app (spec 201 U9).
    let out = stripResearchWork(yield* cloneTreeSteps(withoutHandedFrom(data)));
    yield;
    if (!opts.photos) out = stripPhotosInPlace(out);
    yield;
    if (opts.sourceImages !== undefined) {
        // Attachments and source images are chosen apart.
        if (!opts.attachments) delete out.media;
        if (opts.sourceImages === 'none') out = stripExcerptsInPlace(out);
        else if (opts.researchExcerpts) {
            for (const [id, extra] of Object.entries(opts.researchExcerpts)) {
                const src = out.sources?.[id];
                if (!src || extra.length === 0) continue;
                const have = new Set((src.excerpts ?? []).map(e => e.clip).filter(Boolean));
                const add = extra.filter(e => !e.clip || !have.has(e.clip));
                if (add.length) src.excerpts = [...(src.excerpts ?? []), ...structuredClone(add)];
            }
        }
    } else if (!opts.attachments) out = stripAttachmentsInPlace(out);
    yield;
    if (opts.dropHeldImages) applyOutputImages(out);
    if (!opts.notes) out = stripNotesInPlace(out);
    yield;
    if (!opts.sources) out = stripSourcesInPlace(out);
    yield;
    // The merge history keeps the values a merge changed (notes, sources among them): not without them.
    if (!opts.notes || !opts.sources) delete out.merges;
    if (opts.houseLocations !== undefined) applyHouseLocations(out, opts.houseLocations);
    if (opts.privatePictures !== undefined) applyPrivatePictures(out, opts.privatePictures);
    if (opts.reliability !== undefined) applyReliability(out, opts.reliability);
    // A fact left out takes its stored import value with it.
    for (const person of Object.values(out.persons)) forgetHiddenImports(person, false);
    for (const ps of Object.values(out.partnerships)) forgetHiddenImports(ps, false);
    // A portrait whose original was left out keeps no link to it (spec 107).
    dropDanglingPortraitSources(out);
    return out;
}

/** JSON.stringify(value) in UTF-8 bytes, its large tables (`tables`, a thousand records at a time) in steps. */
function* jsonBytesSteps(value: Record<string, unknown>, tables: readonly string[]): Generator<void, number, void> {
    const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v) ?? '').length;
    const rest: Record<string, unknown> = { ...value };
    let sum = 0;
    for (const key of tables) {
        const records = Object.entries((value[key] as object | undefined) ?? {});
        if (records.length <= 1000) continue;
        rest[key] = {};
        for (let i = 0; i < records.length; i += 1000) {
            // Without its own braces, with the comma between two parts.
            sum += bytes(Object.fromEntries(records.slice(i, i + 1000))) - 2 + (i > 0 ? 1 : 0);
            yield;
        }
    }
    return sum + bytes(rest);
}

/** What the tree's file weighs by its content: without anything chosen (`base`), its notes, its sources (UTF-8 bytes of their JSON). */
export function* contentBytesSteps(data: StromData): Generator<void, { base: number; notes: number; sources: number }, void> {
    const notes: unknown[] = [];
    const sources: unknown[] = [];
    for (const person of Object.values(data.persons)) {
        if (person.notes) notes.push(person.notes);
        for (const field of PERSON_CITATION_FIELDS) if (person[field]) sources.push(person[field]);
        for (const ev of person.events ?? []) {
            if (ev.note) notes.push(ev.note);
            if (ev.sourceIds) sources.push(ev.sourceIds);
            for (const part of ev.participants ?? []) if (part.note) notes.push(part.note);
        }
    }
    for (const att of allMedia(data)) for (const sid of mediaSourceIds(att)) sources.push(sid);
    for (const partnership of Object.values(data.partnerships)) {
        if (partnership.note) notes.push(partnership.note);
        if (partnership.sourceIds) sources.push(partnership.sourceIds);
        if (partnership.divorceSourceIds) sources.push(partnership.divorceSourceIds);
        for (const ev of partnership.events ?? []) {
            if (ev.note) notes.push(ev.note);
            if (ev.sourceIds) sources.push(ev.sourceIds);
            for (const part of ev.participants ?? []) if (part.note) notes.push(part.note);
        }
    }
    yield;
    const bare = yield* applyContentOptionsSteps(data, { photos: false, attachments: false, notes: false, sources: false });
    const base = yield* jsonBytesSteps(bare as unknown as Record<string, unknown>, ['persons', 'partnerships']);
    const notesBytes = yield* jsonBytesSteps({ notes }, []);
    yield;
    // The catalog first, then the citations: one list.
    const catalog = yield* jsonBytesSteps({ sources: data.sources ?? null }, ['sources']);
    const cited = yield* jsonBytesSteps({ s: sources }, []);
    // Without what stands around each: {"notes":…}, {"sources":…}, {"s":…}.
    return { base, notes: notesBytes - 10, sources: (catalog - 12) + (sources.length ? cited - 6 - 2 + 1 : 0) + 2 };
}

/** Ages beyond this (with no death date) are assumed deceased. */
const ASSUMED_MAX_AGE = 110;
/** A parent is at least this much older than any of their children. */
const MIN_PARENT_AGE = 12;
/** Nobody marries younger than this (historically conservative). */
const MIN_MARRIAGE_AGE = 14;
/** Couple events that end a union: not counted towards the partners' birth bounds. */
const UNION_END_EVENTS: ReadonlySet<string> = new Set(['divorceFiled', 'annulment']);

/** Life events that mean the person has died, even without a date of death (spec 151 A1). */
const DEATH_EVENTS: ReadonlySet<string> = new Set(['burial', 'cremation']);

/**
 * Whether the person's record says they died: a date or any other detail of
 * the death (a place, a cause, an age – GEDCOM `DEAT` without a date), a
 * burial or a cremation (spec 151 A1, the same as the research's rule: any
 * DEAT, BURI or CREM).
 */
function hasDeathRecord(person: Person): boolean {
    if (person.deathDate || person.deathPlace || person.deathAddress || person.deathCause || person.deathAge) return true;
    return hasBurialRecord(person);
}

/** Whether the person has a burial or a cremation of record. */
export function hasBurialRecord(person: { events?: readonly { type: string }[] }): boolean {
    return (person.events ?? []).some(ev => DEATH_EVENTS.has(ev.type));
}

/**
 * Whether a person should be treated as living (spec 151 K1.1, the same rule
 * in every output and in the research). isDeceased: true means deceased,
 * isDeceased: false forces living; a death, a burial or a cremation of
 * record means deceased. Otherwise: living if the latest possible birth year
 * is within ASSUMED_MAX_AGE. `bounds` (see inferBirthUpperBounds) lets people
 * WITHOUT any dates of their own be recognised as certainly deceased from
 * indirect evidence; without it, only the person's own birth year is used and
 * unknowns stay living (safe default).
 */
export function isLivingPerson(
    person: Person,
    currentYear: number = new Date().getFullYear(),
    bounds?: Map<string, number>
): boolean {
    if (person.isDeceased === true) return false;
    if (person.isDeceased === false) return true;
    if (hasDeathRecord(person)) return false;
    const birthYear = bounds?.get(person.id) ?? latestYearOf(person.birthDate);
    if (birthYear === null || birthYear === undefined) return true;
    return currentYear - birthYear < ASSUMED_MAX_AGE;
}

/**
 * The living of the tree (spec 151 K1.1): the one set the outputs, the cards'
 * † and the Timeline share (spec 166 K2.8) — isLivingPerson with the tree's
 * birth bounds (inferBirthUpperBounds), so a person without dates of their own
 * but with a child born in 1880 is not living anywhere. No placeholders.
 */
export function livingPersonIds(data: StromData, currentYear: number = new Date().getFullYear()): Set<PersonId> {
    const bounds = inferBirthUpperBounds(data);
    const out = new Set<PersonId>();
    for (const p of Object.values(data.persons)) if (!p.isPlaceholder && isLivingPerson(p, currentYear, bounds)) out.add(p.id);
    return out;
}

/**
 * Infer, for every person, the LATEST year they can have been born — from
 * their own dates and events, their weddings, and (propagated up through the
 * generations) their descendants' bounds: a parent is at least MIN_PARENT_AGE
 * older than any child. Only certain inferences, so the privacy filter can
 * stop treating clearly-historical people (no recorded dates of their own,
 * but a child born in 1880) as "maybe living".
 */
export function inferBirthUpperBounds(data: StromData): Map<string, number> {
    const bounds = new Map<string, number>();
    const tighten = (id: string, year: number | null): boolean => {
        if (year === null) return false;
        const cur = bounds.get(id);
        if (cur === undefined || year < cur) { bounds.set(id, year); return true; }
        return false;
    };

    // Each date by the latest year it can mean (spec 151 A2): a range by
    // its end, 'after X' no bound at all.
    for (const p of Object.values(data.persons)) {
        tighten(p.id, latestYearOf(p.birthDate));
        tighten(p.id, latestYearOf(p.deathDate));         // born no later than died
        for (const ev of p.events ?? []) tighten(p.id, latestYearOf(ev.date));
    }
    for (const u of Object.values(data.partnerships)) {
        // The banns, a census of the household: dated like the wedding. The
        // end of the union (a divorce filed, an annulment) is not counted,
        // the same as the research's rule.
        const events = (u.events ?? []).filter(e => !UNION_END_EVENTS.has(e.type));
        for (const date of [u.startDate, ...events.map(e => e.date)]) {
            const wy = latestYearOf(date);
            if (wy === null) continue;
            tighten(u.person1Id, wy - MIN_MARRIAGE_AGE);
            tighten(u.person2Id, wy - MIN_MARRIAGE_AGE);
        }
    }

    // Fixpoint child → parent. The iteration cap guards against parent cycles
    // in broken data (a DAG needs at most its depth in passes).
    const persons = Object.values(data.persons);
    let changed = true;
    for (let i = 0; i < persons.length && changed; i++) {
        changed = false;
        for (const p of persons) {
            const b = bounds.get(p.id);
            if (b === undefined) continue;
            for (const parentId of p.parentIds) {
                if (tighten(parentId, b - MIN_PARENT_AGE)) changed = true;
            }
        }
    }
    return bounds;
}

// ==================== HOUSES IN OUTPUTS (spec 030 §10, K1.4a) ====================

/**
 * People of the last ~100 years (spec 030 K1.4a): a house is today the
 * address of another family, so outputs give such people their name and
 * role only, and a house where they lived keeps its location and its name
 * after the farm to itself.
 */
export const RECENT_YEARS = 100;

/** The first year of "the last ~100 years" by today's year. */
export function recentFrom(currentYear: number): number {
    return currentYear - RECENT_YEARS;
}

/** The latest year a person's own records name: birth, death, their events, their couples' dates (null: none). */
export function personLatestYear(data: Pick<StromData, 'partnerships'>, person: Person): number | null {
    let latest: number | null = null;
    const see = (date: string | undefined): void => {
        const y = yearOf(date);
        if (y !== null && (latest === null || y > latest)) latest = y;
    };
    see(person.birthDate);
    see(person.deathDate);
    for (const ev of person.events ?? []) see(ev.date);
    for (const uid of person.partnerships) {
        const u = data.partnerships[uid];
        if (!u) continue;
        see(u.startDate);
        see(u.endDate);
        for (const ev of u.events ?? []) see(ev.date);
    }
    return latest;
}

/**
 * A person of the last ~100 years: living (as the outputs judge it), or a
 * record of their own in those years. `bounds` from inferBirthUpperBounds.
 */
export function isRecentPerson(data: Pick<StromData, 'partnerships'>, person: Person, currentYear: number, bounds?: Map<string, number>): boolean {
    if (person.isPlaceholder) return false;
    if (isLivingPerson(person, currentYear, bounds)) return true;
    const latest = personLatestYear(data, person);
    return latest !== null && latest >= recentFrom(currentYear);
}

/**
 * What was said about houses as an output under a privacy mode carries it:
 * a house where people of the last ~100 years have a record (or a record of
 * the house falls in those years) loses its name after the farm; what joins
 * houses and tells them apart stays. Its location is not personal data
 * (spec 145 T10): the output's own choice decides it (applyHouseLocations).
 * Works on `copy`, judged on `data` (the tree before protection).
 */
function protectHouses(copy: StromData, data: StromData, currentYear: number, bounds: Map<string, number>): void {
    if (!copy.houses) return;
    const protectedIds = protectedHouseIds(data, currentYear, bounds);
    for (const [id, entry] of Object.entries(copy.houses)) {
        if (!protectedIds.has(id)) continue;
        delete entry.name;
        if (!Object.keys(entry).length) delete copy.houses[id];
    }
    if (!Object.keys(copy.houses).length) delete copy.houses;
}

/**
 * The houses of `data` an output under a privacy mode protects
 * (protectHouses): a record of people of the last ~100 years at them, or of
 * the house in those years, and the houses joined to such a one.
 */
export function protectedHouseIds(data: StromData, currentYear: number, bounds: Map<string, number> = inferBirthUpperBounds(data)): Set<string> {
    const from = recentFrom(currentYear);
    const recent = new Map<PersonId, boolean>();
    const isRecent = (id: PersonId): boolean => {
        let r = recent.get(id);
        if (r === undefined) {
            const p = data.persons[id];
            r = !!p && isRecentPerson(data, p, currentYear, bounds);
            recent.set(id, r);
        }
        return r;
    };
    const protectedIds = new Set<string>();
    for (const h of collectHouses(data)) {
        if (h.facts.some(f => (f.year !== undefined && f.year >= from) || isRecent(f.personId))) {
            protectedIds.add(h.id);
            // A house joined into it is the same house: its own entry goes the same way.
            for (const n of h.numbers) protectedIds.add(`${h.townKey}|${houseKey(n.house)}`);
        }
    }
    // A house joined to a protected one (`merged`, either side, never across a
    // `split`) is the same house even without a fact of its own in the tree:
    // the whole joined group goes the same way.
    const user = data.houses ?? {};
    const apart = (a: string, b: string): boolean => !!user[a]?.split?.includes(b) || !!user[b]?.split?.includes(a);
    const links = new Map<string, Set<string>>();
    const link = (a: string, b: string): void => {
        if (a === b || apart(a, b)) return;
        (links.get(a) ?? links.set(a, new Set()).get(a)!).add(b);
        (links.get(b) ?? links.set(b, new Set()).get(b)!).add(a);
    };
    for (const [id, entry] of Object.entries(user)) for (const other of entry.merged ?? []) link(id, other);
    const queue = [...protectedIds];
    while (queue.length) {
        for (const next of links.get(queue.pop()!) ?? []) {
            if (protectedIds.has(next)) continue;
            protectedIds.add(next);
            queue.push(next);
        }
    }
    return protectedIds;
}

/**
 * The houses' locations of an output that leaves the tree (spec 145 T10,
 * "House location and map"): `show` keeps them, except a house hidden by
 * hand (HouseUserData.hideLocation, which always wins); false leaves out
 * every one. The mark of the hand stays. Mutates `data`.
 */
export function applyHouseLocations(data: StromData, show: boolean): StromData {
    if (!data.houses) return data;
    for (const [id, entry] of Object.entries(data.houses)) {
        if (!entry.location || (show && !entry.hideLocation)) continue;
        delete entry.location;
        if (!Object.keys(entry).length) delete data.houses[id];
    }
    if (!Object.keys(data.houses).length) delete data.houses;
    return data;
}

/**
 * The houses' portraits for private use (spec 145 T15, `portraitSource.private`: a picture without a free licence the
 * research took over for the tree's own use) in an output for others: `keep` keeps them; false leaves out the picture
 * and the photo it was cut from, its source (the link and the mark) stays, so the page says where it is. A street
 * snapshot over a view from above (spec 145 T28 §7): the view from above takes the portrait's place and the source of
 * the snapshot left out stays in `privateLeft` for its link. A view from above for private use goes nowhere either
 * (0101). Mutates `data`.
 */
export function applyPrivatePictures(data: StromData, keep: boolean): StromData {
    if (keep || !data.houses) return data;
    for (const entry of Object.values(data.houses)) {
        if (entry.topViewSource?.private) {
            delete entry.topView;
            delete entry.topViewSource;
        }
        if (!entry.portraitSource?.private) continue;
        delete entry.photo;
        if (entry.topView && entry.topViewSource) {
            const src = entry.portraitSource;
            const url = safeHttpUrl(src.source ?? (src.from.kind === 'web' ? src.from.url : '')) ?? null;
            entry.portrait = entry.topView;
            entry.portraitSource = entry.topViewSource;
            entry.privateLeft = url ? { source: url } : {};
        } else {
            delete entry.portrait;
        }
        delete entry.topView;
        delete entry.topViewSource;
    }
    return data;
}

/** The research's statuses of a holder's facts (`_STROM_STATUS`), see reliability.ts factStatusOf. */
const STATUS_FIELDS = ['nameStatus', 'marriedNameStatus', 'birthStatus', 'deathStatus', 'startStatus', 'endStatus'] as const;

/**
 * Each fact's reliability in an output that leaves the tree (spec 167 §4, the HTML and the gift): `on` keeps it;
 * false leaves out all a fact's mark is read from — the research's origin and status of each fact (events'
 * too), the confirmations and the research's re-verifications (verify.ts: `confirmed`, `researchVerify` with
 * its readers), the imports' records and the values and links that came from them. The tree's data (values,
 * citations, sources) stay. The file then opens with no mark, whatever the reader's Settings say. Mutates `data`.
 */
export function applyReliability(data: StromData, on: boolean): StromData {
    if (on) return data;
    const holders: (Person | Partnership)[] = [...Object.values(data.persons), ...Object.values(data.partnerships)];
    for (const h of holders) forgetReliability(h);
    delete data.imports;
    return data;
}

/** One person's or couple's facts without all their marks are read from (applyReliability). Mutates the holder and its events. */
export function forgetReliability(h: Person | Partnership): void {
    const rec = h as unknown as Record<string, unknown>;
    for (const f of STATUS_FIELDS) delete rec[f];
    for (const e of h.events ?? []) if (e) delete e.status;
    delete h.researchOrigins;
    delete h.confirmed;
    delete h.researchVerify;
    delete h.importId;
    delete h.importedValues;
    if ('importedParents' in h) delete h.importedParents;
}

/**
 * A copy of `data` whose people and couples carry no reliability (forgetReliability): all of them, or those
 * `only` picks (a gift's protected living, spec 167 §4); the others and everything else shared with `data`,
 * which stays as it is. All of them: the imports' records go too, as applyReliability leaves them out.
 */
export function withoutReliability(data: StromData, only?: (h: Person | Partnership) => boolean): StromData {
    const copyOf = <T extends Person | Partnership>(h: T): T => {
        const c = { ...h, ...(h.events ? { events: h.events.map(e => (e ? { ...e } : e)) } : {}) } as T;
        forgetReliability(c);
        return c;
    };
    const persons = { ...data.persons };
    for (const [id, p] of Object.entries(data.persons)) if (p && (!only || only(p))) persons[id as keyof typeof persons] = copyOf(p);
    const partnerships = { ...data.partnerships };
    for (const [id, u] of Object.entries(data.partnerships)) if (u && (!only || only(u))) partnerships[id as keyof typeof partnerships] = copyOf(u);
    const out: StromData = { ...data, persons, partnerships };
    if (!only) delete out.imports;
    return out;
}

/** First letter + '.', e.g. "Jan" -> "J.". Empty stays empty. */
function initial(name: string): string {
    const trimmed = name.trim();
    return trimmed ? `${trimmed[0].toUpperCase()}.` : '';
}

/** Drop every detail field, keeping only identity/structure fields. */
function stripDetails(person: Person): void {
    delete person.birthDate;
    delete person.birthPlace;
    delete person.deathDate;
    delete person.deathPlace;
    delete person.gedcomDates;
    delete person.birthAddress;
    delete person.birthAge;
    delete person.deathCause;
    delete person.deathAge;
    delete person.deathAddress;
    delete person.notes;
    // A narrative is the most personal text in the file — never about a living
    // person under a privacy mode.
    delete person.story;
    delete person.photo;
    delete person.photoOriginalName;
    delete person.photoDate;
    // The original the portrait was cut from (spec 107; the attachment goes below).
    delete person.photoSource;
    delete person.photoCropHeld;
    // Life events carry places and dates — drop them for living people.
    delete person.events;
    // Source citations may point at sensitive references — drop them too.
    delete person.sourceIds;
    delete person.birthSourceIds;
    delete person.deathSourceIds;
    // …with their details: a citation's own QUAY and the main citation of a fact.
    delete person.citationQuay;
    delete person.citationMain;
    // Attachments (scans, letters) are private documents — always dropped (by the caller, StromData.media).
    // Name variants carry the full real name (e.g. a GEDCOM second NAME line
    // under "Living person"); the open question is free text about the person;
    // a REFN is an identifier that finds them in other databases.
    delete person.nameVariants;
    delete person.nameFormKinds;
    // Titles ("Ing.", "ml.") narrow down who someone is as much as a name variant.
    delete person.titleBefore;
    delete person.titleAfter;
    // The surname after marriage is the name a living woman goes by today.
    delete person.marriedSurname;
    delete person.marriedFirstName;
    // …which of the two she goes by (it hints at a divorce; initials keep
    // the married surname's initial, not the choice)…
    delete person.primaryName;
    // …and the one the editor suggested from the husband's surname.
    delete person.dismissedMarriedSuggestion;
    delete person.question;
    // The contact of a living person is theirs to give (spec 134 K0.10).
    delete person.emails;
    delete person.refn;
    delete person.refnType;
    // What the research knows about them (conflicts, hypotheses, searches).
    delete person.research;
    // When they came into the tree (spec 084 §8) is a date about them like the rest.
    delete person.addedAt;
    // …and so is the time of their last change here (spec 136 D4).
    delete person.changedAt;
}

/** Drop every detail field but the names the person goes by (a person kept to their name, K1.4a). */
function stripKeepingNames(person: Person): void {
    const { firstName, lastName, marriedSurname, marriedFirstName, primaryName } = person;
    stripDetails(person);
    if (marriedSurname !== undefined) person.marriedSurname = marriedSurname;
    if (marriedFirstName !== undefined) person.marriedFirstName = marriedFirstName;
    if (primaryName !== undefined) person.primaryName = primaryName;
    person.firstName = firstName;
    person.lastName = lastName;
}

/**
 * Drop a couple's details when either partner is living: when and where they
 * married (or split), the note and the witnesses. The union itself (partners,
 * status, children) is structure and stays. 'initials' keeps the start YEAR,
 * mirroring the birth year it keeps on the person, while a partner is not
 * protected: a union of two protected living people loses its year too
 * (spec 166 B3, Milan 4 Dec 2026), it would date them both.
 */
function stripPartnershipDetails(partnership: Partnership, mode: PrivacyMode, keepYear = true): void {
    const startYear = mode === 'initials' && keepYear ? yearOf(partnership.startDate) : null;
    delete partnership.startDate;
    delete partnership.startPlace;
    delete partnership.endDate;
    delete partnership.endPlace;
    delete partnership.gedcomDates;
    delete partnership.address;
    delete partnership.ages;
    delete partnership.note;
    delete partnership.participants;
    delete partnership.story;
    delete partnership.sourceIds;
    delete partnership.divorceSourceIds;
    delete partnership.citationQuay;
    delete partnership.citationMain;
    // The banns, the household at a census: dates, places, witnesses.
    delete partnership.events;
    // The couple's photo shows a living person (spec 107).
    delete partnership.photo;
    delete partnership.photoOriginalName;
    delete partnership.photoDate;
    delete partnership.photoOriginal;
    if (startYear !== null) partnership.startDate = String(startYear);
}

export interface LivingPrivacyOptions {
    /**
     * Deceased people keep their sources and attachments (the person page,
     * spec 025 K2.7): only the living lose them, and the source catalog keeps
     * just the sources someone still cites. Without it every source and
     * attachment goes (book, tree export).
     */
    keepDeceasedSources?: boolean;
    /**
     * People of the last ~100 years (isRecentPerson, the living among them) by name only, whatever the mode:
     * their details, their couples' and their attachments go, their names stay as the mode leaves them, no
     * year (a book of a house, spec 030 K1.4a).
     */
    recentByName?: boolean;
    /**
     * Living people shown in full whatever the mode (a gift's household and
     * its exceptions, spec 093 §4); `sensitive` masks their details by kind.
     */
    fullIds?: Iterable<string>;
    /**
     * What the living shown in full keep, by kind (true = kept). Missing =
     * everything. Under 'full' it applies to every living person, unless
     * `othersSensitive` is given.
     */
    sensitive?: LivingSensitive;
    /**
     * Under 'full': what the living outside `fullIds` keep (a gift's "other
     * living", spec 093 K6.5). Missing = `sensitive` for them too. A couple of
     * two living people takes the stricter of their two masks.
     */
    othersSensitive?: LivingSensitive;
    /** What the deceased keep (true = kept). Missing = everything. */
    dead?: DeceasedDetails;
    /**
     * An output for someone else (a share with a relative, its change packet): a house's location hidden by hand
     * (HouseUserData.hideLocation, spec 145 T10) is not written even under 'full'. Under any protection it never is;
     * a backup or a copy for oneself ('full' without it) keeps it.
     */
    shared?: boolean;
    /**
     * Under 'omit': the living stay in the result as blank stand-ins named as
     * 'anonymous' names them (a drawing draws an empty card in their place,
     * its texts say "Living person"; the caller knows them by
     * `protectedPersonIds` of the data it gave). Without it (every file) they
     * are left out with their links (`omitLivingPersons`).
     */
    omitAsBlank?: boolean;
    /**
     * The output leaves the living out (a text under 'omit' protected as
     * 'anonymous' first): the frames on pictures that name a protected person
     * go whole, not only their link (Z1 of 3.39.0).
     */
    dropRegions?: boolean;
    /** The name of a living person under "Hide names" and "Surname only": "Living person" in the output's language (default: the app's). */
    livingLabel?: string;
    /**
     * Who is living, judged before (a cut by the whole tree it is from, N4 of 3.39/1.44): only the
     * people of `data` among them count. Missing: judged on `data`.
     */
    living?: ReadonlySet<string>;
}

/**
 * The kinds of detail of a living person shown in full (spec 093 §4):
 * - birthDates: the date of birth (the year stays) and of the baptism;
 * - addresses: addresses and residences (the birth and event addresses, the
 *   residence and census events, a couple's address);
 * - contacts: e-mail addresses (also those in notes) and another program's
 *   own lines (phone numbers among them);
 * - photos: the portrait and the attachments;
 * - notes: notes, narratives, the open question;
 * - religion: the religion event and the religious rites;
 * - sources: the citations, their details and the attachments.
 */
export interface LivingSensitive {
    birthDates: boolean;
    addresses: boolean;
    contacts: boolean;
    photos: boolean;
    notes: boolean;
    religion: boolean;
    sources: boolean;
}

/** What the deceased keep: the causes of death, notes and narratives, citations. */
export interface DeceasedDetails {
    causes: boolean;
    notes: boolean;
    sources: boolean;
}

/** Events that tell a person's faith (the religion itself and its rites). */
const RELIGION_EVENTS: ReadonlySet<string> = new Set(['religion', 'baptism', 'confirmation', 'firstCommunion', 'barMitzvah', 'batMitzvah', 'ordination']);
/** Events that tell where a person lives. */
const RESIDENCE_EVENTS: ReadonlySet<string> = new Set(['residence', 'census']);
/** Events whose date tells the date of birth. */
const BIRTH_DATE_EVENTS: ReadonlySet<string> = new Set(['birth', 'baptism']);
/** A line of free text with an e-mail address in it. */
const EMAIL_LINE = /^.*[^\s@]+@[^\s@]+\.[^\s@]+.*$/gm;

/** Free text without the lines that carry an e-mail address. */
function withoutEmailLines(text: string | undefined): string | undefined {
    if (!text) return text;
    const out = text.replace(EMAIL_LINE, '').replace(/\n{2,}/g, '\n').trim();
    return out || undefined;
}

type EventLike = { type?: string; date?: string; address?: string; gedcomAddress?: unknown; note?: string; cause?: string; sourceIds?: string[];
    citationQuay?: unknown; citationMain?: unknown; gedcomEmails?: string[]; participants?: { note?: string }[] };

/** Set or delete an optional text field (undefined deletes it). */
function setText<T extends object, K extends keyof T>(holder: T, key: K, value: T[K] | undefined): void {
    if (value === undefined) delete holder[key];
    else holder[key] = value as T[K];
}

/** Mask one event's details by kind (the event itself stays unless the caller drops it). */
function maskEvent(ev: EventLike, s: LivingSensitive): void {
    if (!s.birthDates && ev.type && BIRTH_DATE_EVENTS.has(ev.type) && ev.date) {
        const y = yearOf(ev.date);
        if (y === null) delete ev.date; else ev.date = String(y);
    }
    if (!s.addresses) { delete ev.address; delete ev.gedcomAddress; }
    if (!s.contacts) {
        delete ev.gedcomEmails;
        setText(ev, 'note', withoutEmailLines(ev.note));
        for (const part of ev.participants ?? []) setText(part, 'note', withoutEmailLines(part.note));
    }
    if (!s.notes) {
        delete ev.note;
        for (const part of ev.participants ?? []) delete part.note;
    }
    if (!s.sources) { delete ev.sourceIds; delete ev.citationQuay; delete ev.citationMain; }
}

/** Which events a person shown in full keeps. */
function keepsEvent(ev: { type?: string }, s: LivingSensitive): boolean {
    if (!s.addresses && ev.type && RESIDENCE_EVENTS.has(ev.type)) return false;
    if (!s.religion && ev.type && RELIGION_EVENTS.has(ev.type)) return false;
    return true;
}

/** Whether a mask hides anything at all. */
function masksAny(s: object): boolean {
    return Object.values(s).some(v => v === false);
}

/** A living person shown in full: their details masked by kind. */
function maskSensitive(person: Person, s: LivingSensitive): void {
    if (!s.birthDates) {
        const y = yearOf(person.birthDate);
        if (y === null) delete person.birthDate; else person.birthDate = String(y);
        delete person.birthAge;
        delete person.gedcomDates;
    }
    if (!s.addresses) { delete person.birthAddress; delete person.deathAddress; }
    if (!s.contacts) {
        delete person.emails;
        setText(person, 'notes', withoutEmailLines(person.notes));
    }
    if (!s.photos) {
        delete person.photo;
        delete person.photoOriginalName;
        delete person.photoDate;
        delete person.photoSource;
        delete person.photoCropHeld;
    }
    if (!s.notes) {
        delete person.notes;
        delete person.story;
        delete person.question;
        delete person.research;
    }
    if (!s.sources) {
        delete person.sourceIds;
        delete person.birthSourceIds;
        delete person.deathSourceIds;
        delete person.citationQuay;
        delete person.citationMain;
        delete person.research;
        rewriteStorySources(person.story, () => []);
    }
    if (person.events) {
        person.events = person.events.filter(ev => keepsEvent(ev, s));
        for (const ev of person.events) maskEvent(ev, s);
        if (person.events.length === 0) delete person.events;
    }
    if (masksAny(s)) forgetHiddenImports(person, true);
}

/** A couple whose living partners are shown in full: its details masked by kind. */
function maskSensitiveCouple(partnership: Partnership, s: LivingSensitive): void {
    if (!s.addresses) delete partnership.address;
    if (!s.photos) {
        delete partnership.photo;
        delete partnership.photoOriginalName;
        delete partnership.photoDate;
        delete partnership.photoOriginal;
    }
    if (!s.contacts) setText(partnership, 'note', withoutEmailLines(partnership.note));
    if (!s.notes) {
        delete partnership.note;
        delete partnership.story;
        for (const part of partnership.participants ?? []) delete part.note;
    }
    if (!s.sources) {
        delete partnership.sourceIds;
        delete partnership.divorceSourceIds;
        delete partnership.citationQuay;
        delete partnership.citationMain;
        rewriteStorySources(partnership.story, () => []);
    }
    if (partnership.events) {
        partnership.events = partnership.events.filter(ev => keepsEvent(ev, s));
        for (const ev of partnership.events) maskEvent(ev, s);
        if (partnership.events.length === 0) delete partnership.events;
    }
    if (masksAny(s)) forgetHiddenImports(partnership, true);
}

/** A deceased person (or a couple of the deceased): causes, notes and citations by `d`. */
function maskDeceased(holder: Person | Partnership, d: DeceasedDetails): void {
    const h = holder as Partial<Person> & Partial<Partnership>;
    if (!d.causes) delete h.deathCause;
    if (!d.notes) {
        delete h.notes;
        delete h.note;
        delete h.story;
        delete h.question;
        delete h.research;
        for (const part of h.participants ?? []) delete part.note;
    }
    if (!d.sources) {
        delete h.sourceIds;
        delete h.birthSourceIds;
        delete h.deathSourceIds;
        delete h.divorceSourceIds;
        delete h.citationQuay;
        delete h.citationMain;
        delete h.research;
        rewriteStorySources(h.story, () => []);
    }
    for (const ev of (h.events ?? []) as EventLike[]) {
        if (!d.causes) delete ev.cause;
        if (!d.notes) {
            delete ev.note;
            for (const part of ev.participants ?? []) delete part.note;
        }
        if (!d.sources) { delete ev.sourceIds; delete ev.citationQuay; delete ev.citationMain; }
    }
    if (masksAny(d)) forgetHiddenImports(holder, false);
}

/** A living person as `mode` shows them: the name shortened, the details gone ('full': unchanged). Mutates. */
function obscureLiving(person: Person, mode: PrivacyMode, label: string = strings.privacy.livingPerson): void {
    switch (mode) {
        case 'initials': {
            const birthYear = yearOf(person.birthDate);
            const married = initial(person.marriedSurname ?? '');
            person.firstName = initial(person.firstName);
            person.lastName = initial(person.lastName);
            stripDetails(person);
            if (birthYear !== null) person.birthDate = String(birthYear);
            // Shortened like the surname, never kept whole.
            if (married) person.marriedSurname = married;
            break;
        }
        case 'anonymous':
        case 'omit': {
            stripDetails(person);
            person.firstName = label;
            person.lastName = '';
            break;
        }
        case 'minimal': {
            const keptLastName = person.lastName;
            stripDetails(person);
            person.firstName = label;
            person.lastName = keptLastName;
            break;
        }
    }
}

/**
 * A copy of `person` named as `mode` names the living (spec 151 §7: the saved
 * house page names its people of the last ~100 years so too), without the
 * details the mode leaves out and without a birth year (K1.4a: name and role
 * only); a mode without names calls them `label` (one who died: never "Living
 * person"). 'full': the copy unchanged.
 */
export function namedAsLiving(person: Person, mode: PrivacyMode, label?: string): Person {
    const copy = structuredClone(person);
    if (mode === 'full') return copy;
    obscureLiving(copy, mode, label);
    delete copy.birthDate;
    forgetHiddenImports(copy, true);
    forgetReliability(copy);
    return copy;
}

/**
 * Return a deep copy of `data` with living persons obscured according to `mode`.
 * Deceased persons and placeholders are left untouched. 'full' is a no-op copy.
 */
export function applyLivingPrivacy(
    data: StromData,
    mode: PrivacyMode,
    currentYear: number = new Date().getFullYear(),
    options: LivingPrivacyOptions = {}
): StromData {
    return runToEnd(applyLivingPrivacySteps(data, mode, currentYear, options));
}

/** structuredClone of a tree in steps: the records of its large tables a thousand at a time. */
function* cloneTreeSteps(data: StromData): Generator<void, StromData, void> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
        const records = key === 'persons' || key === 'partnerships' || key === 'sources' || key === 'media' ? Object.entries((value as object | undefined) ?? {}) : [];
        if (records.length <= 1000) { out[key] = structuredClone(value); continue; }
        const copy: Record<string, unknown> = {};
        for (let i = 0; i < records.length; i += 1000) {
            yield;
            Object.assign(copy, structuredClone(Object.fromEntries(records.slice(i, i + 1000))));
        }
        out[key] = copy;
        yield;
    }
    return out as unknown as StromData;
}

/** applyLivingPrivacy in steps (src/steps.ts). */
export function* applyLivingPrivacySteps(
    data: StromData,
    mode: PrivacyMode,
    currentYear: number = new Date().getFullYear(),
    options: LivingPrivacyOptions = {}
): Generator<void, StromData, void> {
    yield;
    const copy = yield* cloneTreeSteps(data);
    yield;
    // A gift's choices (spec 093 §4): people in full, masks by kind, the deceased's details.
    const gift = !!(options.fullIds || options.sensitive || options.othersSensitive || options.dead);
    // A house's location hidden by hand (spec 145 T10) leaves neither with a protection nor with a share.
    if (mode !== 'full' || gift || options.shared) applyHouseLocations(copy, true);
    if (mode === 'full' && !gift && !options.recentByName) return copy;
    // The merge history keeps the details a merge changed, of the living too: never under a privacy mode.
    delete copy.merges;
    // A house of people of the last ~100 years keeps its location and name to itself (spec 030 §10).
    if (mode !== 'full' || gift) {
        const all = inferBirthUpperBounds(data);
        yield;
        protectHouses(copy, data, currentYear, all);
        yield;
    }

    // The source catalog may hold sensitive references (e.g. registers of the
    // living), so it is never exported under a privacy mode. Drop every citation
    // too, so no person/event points at a source that is no longer present.
    if (!options.keepDeceasedSources) {
        delete copy.sources;
        delete copy.media;
        for (const person of Object.values(copy.persons)) {
            delete person.sourceIds;
            delete person.birthSourceIds;
            delete person.deathSourceIds;
            delete person.citationQuay;
            delete person.citationMain;
            for (const ev of person.events ?? []) { delete ev.sourceIds; delete ev.citationQuay; delete ev.citationMain; }
            rewriteStorySources(person.story, () => []);
        }
        for (const partnership of Object.values(copy.partnerships)) {
            delete partnership.sourceIds;
            delete partnership.divorceSourceIds;
            delete partnership.citationQuay;
            delete partnership.citationMain;
            for (const ev of partnership.events ?? []) { delete ev.sourceIds; delete ev.citationQuay; delete ev.citationMain; }
            rewriteStorySources(partnership.story, () => []);
        }
    }

    // Decide liveness BEFORE any transformation (the loop below strips the
    // very dates the inference reads), with indirect evidence: a person whose
    // child was born in 1880 is certainly not living, even with no dates of
    // their own.
    yield;
    const bounds = inferBirthUpperBounds(copy);
    yield;
    const judged = options.living;
    const living = new Set(
        Object.values(copy.persons)
            .filter(p => !p.isPlaceholder && (judged ? judged.has(p.id) : isLivingPerson(p, currentYear, bounds)))
            .map(p => p.id)
    );
    // The living shown in full (all of them under 'full'); the rest are obscured by the mode.
    const fullIds = new Set<string>(options.fullIds ?? []);
    // People of the last ~100 years by name only (K1.4a), judged before anything is stripped.
    const recent = options.recentByName
        ? new Set(Object.values(copy.persons).filter(p => isRecentPerson(copy, p, currentYear, bounds)).map(p => p.id))
        : null;
    const shown = new Set([...living].filter(id => (mode === 'full' || fullIds.has(id)) && !recent?.has(id)));
    const obscured = new Set([...living].filter(id => !shown.has(id)));
    for (const id of recent ?? []) obscured.add(id);
    // A lineage's name given by hand never tells a surname only the protected carry (spec 207 K1.4).
    if (copy.lineageOverrides?.names && obscured.size) {
        setLineNames(copy, lineNamesShown(data, obscured as ReadonlySet<PersonId>));
    }
    // A row of a house taken into the tree says who lived there: no link to someone the output protects.
    if (copy.houses) {
        dropHouseLinks(copy.houses, id => obscured.has(id));
        if (!Object.keys(copy.houses).length) delete copy.houses;
    }
    const sensitive = options.sensitive;
    const othersSensitive = mode === 'full' ? options.othersSensitive : undefined;
    const dead = options.dead;
    // The mask of a living person shown in full: the "other living" one under 'full' outside fullIds.
    const maskOf = (id: string): LivingSensitive | undefined =>
        (othersSensitive && !fullIds.has(id) ? othersSensitive : sensitive);
    // A couple's mask: the stricter of its shown living partners' (a deceased partner adds none).
    const coupleMask = (partnership: Partnership): LivingSensitive | undefined => {
        const masks = [partnership.person1Id, partnership.person2Id]
            .filter(id => shown.has(id))
            .map(maskOf)
            .filter((m): m is LivingSensitive => !!m);
        if (masks.length === 0) return undefined;
        if (masks.length === 1) return masks[0];
        const out = { ...masks[0] };
        for (const key of Object.keys(out) as (keyof LivingSensitive)[]) out[key] = masks.every(m => m[key]);
        return out;
    };

    yield;
    // A couple's details (dates, place, note, witnesses, narrative) describe
    // both of them, so they go as soon as either one is living — there is no
    // half of them to keep. A couple of the living shown in full keeps them,
    // masked like the people.
    for (const partnership of Object.values(copy.partnerships)) {
        if (obscured.has(partnership.person1Id) || obscured.has(partnership.person2Id)) {
            const byName = recent && (recent.has(partnership.person1Id) || recent.has(partnership.person2Id));
            // Both partners protected living: no year of their union (spec 166 B3).
            const bothProtected = obscured.has(partnership.person1Id)
                && !!partnership.person2Id && obscured.has(partnership.person2Id);
            stripPartnershipDetails(partnership, byName ? 'anonymous' : mode, !bothProtected);
            forgetHiddenImports(partnership, true);
            // What is left of the union (the year) carries no mark (spec 167 §4).
            forgetReliability(partnership);
        } else if (shown.has(partnership.person1Id) || shown.has(partnership.person2Id)) {
            const mask = coupleMask(partnership);
            if (mask) maskSensitiveCouple(partnership, mask);
            if (dead) maskDeceased(partnership, dead);
        } else if (dead) {
            const p1 = copy.persons[partnership.person1Id];
            const p2 = copy.persons[partnership.person2Id];
            if ((p1 && !p1.isPlaceholder) || (p2 && !p2.isPlaceholder)) maskDeceased(partnership, dead);
        }
    }

    yield;
    for (const person of Object.values(copy.persons)) {
        if (shown.has(person.id)) {
            const mask = maskOf(person.id);
            if (mask) maskSensitive(person, mask);
            continue;
        }
        if (recent?.has(person.id) && (mode === 'full' || !living.has(person.id))) {
            stripKeepingNames(person);
            forgetHiddenImports(person, true);
            forgetReliability(person);
            continue;
        }
        if (!living.has(person.id)) {
            if (dead && !person.isPlaceholder) maskDeceased(person, dead);
            continue;
        }

        obscureLiving(person, mode, options.livingLabel);
        // Initials keep the birth year: not of a person kept to their name (K1.4a).
        if (recent?.has(person.id)) delete person.birthDate;
        // A protected person's facts say nothing, not how well they are backed either (spec 167 §4).
        forgetReliability(person);
        // The file's values of what was just hidden must not stay behind.
        forgetHiddenImports(person, true);
    }
    yield;
    // A list's note on a person goes as the person's own notes go (spec 189 U3): a protected living
    // person's, one shown in full whose mask leaves out notes, a deceased one's when the deceased keep none.
    dropListNotes(copy, id => obscured.has(id)
        || (shown.has(id) ? maskOf(id)?.notes === false : !!dead && !dead.notes && !living.has(id)));
    // Attachments (scans, letters) of the living and of their couples are private documents — always dropped.
    // Those of the living shown in full go with their photos or their sources (each by their own mask;
    // a couple's go when either partner's would, which is the stricter mask).
    const shownMediaGo = (id: PersonId): boolean => {
        const mask = maskOf(id);
        return !!mask && (!mask.photos || !mask.sources);
    };
    const mediaGo = (id: PersonId): boolean => obscured.has(id) || (shown.has(id) && shownMediaGo(id));
    dropMediaPlaces(copy, place => {
        const pid = placePersonId(place);
        if (pid) return mediaGo(pid);
        const uid = placePartnershipId(place);
        const union = uid ? copy.partnerships[uid] : undefined;
        return !!union && (mediaGo(union.person1Id) || mediaGo(union.person2Id));
    });
    // A frame on a picture that names a protected person, confirmed or proposed, names them no more (Z1 of 3.39.0):
    // a file leaving them out drops it whole (where the face was says someone was there), the others keep an unnamed frame.
    protectPhotoRegions(copy, mediaGo, mode === 'omit' || !!options.dropRegions);
    // A deceased person's own godparent or witness event keeps its role but
    // not whose event it was when that is a living person or a couple whose
    // details went (GEDCOM's `_STROM_AT` would name them), and a shared event
    // whose other copies went with the living is that person's own again.
    for (const person of Object.values(copy.persons)) {
        for (const ev of person.events ?? []) {
            const at = ev.roleAt;
            if (!at) continue;
            const partnership = at.partnershipId ? copy.partnerships[at.partnershipId] : undefined;
            if ((at.personId && obscured.has(at.personId))
                || (partnership && (obscured.has(partnership.person1Id) || obscured.has(partnership.person2Id)))) {
                delete at.personId;
                delete at.partnershipId;
                delete at.eventId;
            }
        }
    }
    yield;
    // A godparent or witness linked to a protected living person (spec 151, O1) keeps the role and the
    // link, which now leads to the protected record: never the name the register gives them nor what
    // the record says about them, which the person's own record no longer shows.
    forEachParticipant(copy, part => {
        if (!part.personId || !obscured.has(part.personId)) return;
        delete part.name;
        delete part.note;
    });
    tidyShares(copy);
    // A "?" of a loaded file (a spouse the file names without a name) goes out
    // as its record, with nothing of its own to hide but its ids there, which
    // name the person in the other program: gone when it may be living. Which
    // files it was a record of stays (no id in it), so it is not taken for a
    // stand-in the app made up and its family keeps both partners.
    for (const person of Object.values(copy.persons)) {
        if (!person.isPlaceholder || !person.originalIds || !isLivingPerson(person, currentYear, bounds)) continue;
        const files = person.originalIds.map(e => ({ from: e.from, ids: [] }));
        forgetHiddenImports(person, true);
        person.originalIds = files;
    }

    yield;
    // The living lost their citations above; a source only they cited goes too.
    if (options.keepDeceasedSources && copy.sources) {
        const cited = new Set<string>();
        const cite = (ids: readonly string[] | undefined) => { for (const id of ids ?? []) cited.add(id); };
        for (const p of Object.values(copy.persons)) {
            cite(p.sourceIds);
            cite(p.birthSourceIds);
            cite(p.deathSourceIds);
            for (const ev of p.events ?? []) cite(ev.sourceIds);
            cite(storySourceIds(p.story));
        }
        for (const u of Object.values(copy.partnerships)) {
            cite(u.sourceIds);
            cite(u.divorceSourceIds);
            for (const ev of u.events ?? []) cite(ev.sourceIds);
            cite(storySourceIds(u.story));
        }
        for (const a of allMedia(copy)) cite(mediaSourceIds(a));
        for (const id of Object.keys(copy.sources)) if (!cited.has(id)) delete copy.sources[id];
    }

    yield;
    // A deceased partner's portrait cut from the photo of a couple with a
    // living person, or from an attachment that went: the link goes too.
    pruneMedia(copy);
    dropDanglingPortraitSources(copy);
    // 'omit' (spec 151 P2): the living out of a file altogether; a drawing keeps them blank.
    if (mode === 'omit' && !options.omitAsBlank) return omitLivingPersons(copy, obscured);
    return copy;
}

/**
 * The data without `omitted` people (spec 151 P2, story 4: "Leave out the
 * living"): no record of them and no link to them. A couple of two deceased
 * stays whole; a couple with an omitted partner goes, unless it has children
 * left — then a "?" stands in for the omitted partner (the app's own form of
 * one known parent, single-parent.ts), so the siblings keep one family and a
 * GEDCOM of it imports without a family or a "?" more. A "?" left with no one
 * to stand beside goes too. Takes the protected copy (`applyLivingPrivacy`,
 * whose details of the omitted are gone already); returns a new tree.
 */
export function omitLivingPersons(data: StromData, omitted: ReadonlySet<string>): StromData {
    return runToEnd(omitLivingPersonsSteps(data, omitted));
}

/** omitLivingPersons in steps (src/steps.ts). */
function* omitLivingPersonsSteps(data: StromData, omitted: ReadonlySet<string>): Generator<void, StromData, void> {
    if (omitted.size === 0) return data;
    const src = yield* cloneTreeSteps(data);
    yield;
    const gone = (id: string): boolean => omitted.has(id);
    protectPhotoRegions(src, gone, true);
    // A godparent or witness left out goes from the event, never kept there by name (spec 151, O1).
    dropParticipantsOf(src, gone);
    for (const union of Object.values(src.partnerships)) {
        const out1 = gone(union.person1Id), out2 = gone(union.person2Id);
        if (out1 === out2) continue;
        const keptChildren = union.childIds.filter(c => !gone(c));
        if (keptChildren.length === 0) continue;
        const omittedId = out1 ? union.person1Id : union.person2Id;
        const keptId = out1 ? union.person2Id : union.person1Id;
        let standId = `p_omit_${union.id}` as PersonId;
        while (src.persons[standId]) standId = `${standId}_` as PersonId;
        const kept = src.persons[keptId];
        src.persons[standId] = {
            id: standId, firstName: '?', lastName: '', gender: kept ? oppositeGender(kept.gender) : 'unknown',
            isPlaceholder: true, partnerships: [union.id], parentIds: [], childIds: [...keptChildren],
        };
        if (out1) union.person1Id = standId; else union.person2Id = standId;
        for (const cid of keptChildren) {
            const child = src.persons[cid as PersonId];
            if (child) child.parentIds = child.parentIds.map(pid => (pid === omittedId ? standId : pid));
        }
    }
    yield;
    // The seeds: everyone not omitted; a "?" only beside someone kept.
    const seeds = new Set<PersonId>();
    for (const p of Object.values(src.persons)) if (!gone(p.id)) seeds.add(p.id);
    for (const p of Object.values(src.persons)) {
        if (!p.isPlaceholder || !seeds.has(p.id)) continue;
        const beside = p.partnerships.some(uid => {
            const u = src.partnerships[uid];
            if (!u) return false;
            const other = u.person1Id === p.id ? u.person2Id : u.person1Id;
            return seeds.has(other) && !src.persons[other]?.isPlaceholder;
        }) || p.parentIds.some(id => seeds.has(id)) || p.childIds.some(id => seeds.has(id));
        if (!beside) seeds.delete(p.id);
    }
    yield;
    const out: StromData = { ...extractSubtree(src, seeds, { glue: false }) };
    yield;
    if (src.version !== undefined) out.version = src.version;
    if (src.defaultView) out.defaultView = src.defaultView;
    const focus = src.defaultPersonId;
    if (focus && (focus === LAST_FOCUSED || out.persons[focus as PersonId])) out.defaultPersonId = focus;
    if (src.lastFocusPersonId && out.persons[src.lastFocusPersonId]) {
        out.lastFocusPersonId = src.lastFocusPersonId;
        if (src.lastFocusDepthUp !== undefined) out.lastFocusDepthUp = src.lastFocusDepthUp;
        if (src.lastFocusDepthDown !== undefined) out.lastFocusDepthDown = src.lastFocusDepthDown;
    }
    return out;
}

/**
 * A text output under 'omit' (spec 151 P2, story 4: the living are not in it
 * at all): `tree` — the data, or its copy protected as 'anonymous' — without
 * the people of `living` and without any link to them, as a file leaves them
 * out (omitLivingPersons: a deceased parent of children left keeps them with
 * a "?" in the place of the partner left out, the app's own form of one known
 * parent, which a text never names), and the godparents and witnesses who
 * are left out gone from the events, not written there by name. `living` is
 * judged on the whole tree before anything is left out (`protectedPersonIds`
 * of the data): judged again on a tree without them, a parent dated only by
 * a living child's birth would count as living. Returns a new tree.
 */
export function omitLivingForText(tree: StromData, living: ReadonlySet<string>): StromData {
    return runToEnd(omitLivingForTextSteps(tree, living));
}

/** omitLivingForText in steps (src/steps.ts). */
export function* omitLivingForTextSteps(tree: StromData, living: ReadonlySet<string>): Generator<void, StromData, void> {
    if (living.size === 0) return structuredClone(tree);
    const out = yield* omitLivingPersonsSteps(tree, living);
    // Judged while the living are in the tree: without them nothing says whose surname the name is (spec 207 K1.4).
    if (out.lineageOverrides?.names) {
        const kept = new Set(Object.values(lineNamesShown(tree, living as ReadonlySet<PersonId>) ?? {}));
        const names = Object.entries(out.lineageOverrides.names).filter(([, name]) => kept.has(name));
        setLineNames(out, names.length ? Object.fromEntries(names) : undefined);
    }
    return out;
}

/** The names of lineages given by hand set to `names`, the other corrections kept (mutates `data`). */
export function setLineNames(data: StromData, names: Record<string, string> | undefined): void {
    const { names: _was, ...rest } = data.lineageOverrides ?? {};
    if (names || Object.keys(rest).length) data.lineageOverrides = { ...rest, ...(names ? { names } : {}) };
    else delete data.lineageOverrides;
}

/**
 * The frames on pictures (Attachment.regions) of the people `hidden` and of
 * people not in `data`: a confirmed frame or a proposal naming one of them
 * gone (`drop`) or kept without the person (the frame of someone not named).
 * Mutates.
 */
export function protectPhotoRegions(data: StromData, hidden: (id: PersonId) => boolean, drop: boolean): void {
    // One not in the tree (a cut, a filter) is no one the output may name either.
    const gone = (id: PersonId): boolean => !data.persons[id] || hidden(id);
    for (const att of allMedia(data)) {
        if (!att.regions?.length) continue;
        const kept: typeof att.regions = [];
        for (const r of att.regions) {
            const named = r.personId && gone(r.personId) ? 'personId' as const
                : r.suggestPersonId && gone(r.suggestPersonId) ? 'suggestPersonId' as const : null;
            if (!named) { kept.push(r); continue; }
            if (drop) continue;
            const copy = { ...r };
            delete copy[named];
            kept.push(copy);
        }
        if (kept.length) att.regions = kept; else delete att.regions;
    }
}

/** The participants of every event and wedding who are `gone`, left out (not kept by name). Mutates. */
function dropParticipantsOf(data: StromData, gone: (id: string) => boolean): void {
    forEachParticipantHolder(data, holder => {
        if (!holder.participants) return;
        const left = holder.participants.filter(part => !part.personId || !gone(part.personId));
        if (left.length === holder.participants.length) return;
        if (left.length) holder.participants = left; else delete holder.participants;
    });
}

/** Every holder of participants: the people's events, the couples (their wedding) and the couples' events. */
function forEachParticipantHolder(data: StromData, fn: (holder: { participants?: EventParticipant[] }) => void): void {
    for (const p of Object.values(data.persons)) for (const ev of p.events ?? []) fn(ev);
    for (const u of Object.values(data.partnerships)) {
        fn(u);
        for (const ev of u.events ?? []) fn(ev);
    }
}

/** Every participant of the people's events, the couples' weddings and the couples' events. */
function forEachParticipant(data: StromData, fn: (part: EventParticipant) => void): void {
    forEachParticipantHolder(data, holder => { for (const part of holder.participants ?? []) fn(part); });
}

/**
 * The citations of a tree: every reference from a person, a couple, their
 * events and narratives to a source of the catalog (an attachment's link to
 * its source is an image, not a citation).
 */
export function countCitations(data: StromData): number {
    let n = 0;
    const count = (ids: readonly string[] | undefined) => { n += ids?.length ?? 0; };
    for (const p of Object.values(data.persons)) {
        count(p.sourceIds);
        count(p.birthSourceIds);
        count(p.deathSourceIds);
        for (const ev of p.events ?? []) count(ev.sourceIds);
        count(storySourceIds(p.story));
    }
    for (const u of Object.values(data.partnerships)) {
        count(u.sourceIds);
        count(u.divorceSourceIds);
        for (const ev of u.events ?? []) count(ev.sourceIds);
        count(storySourceIds(u.story));
    }
    return n;
}

/** The tree's own people (no placeholders) the privacy filter treats as living. */
export function countLivingPersons(data: StromData, currentYear: number = new Date().getFullYear()): number {
    const bounds = inferBirthUpperBounds(data);
    return Object.values(data.persons).filter(p => !p.isPlaceholder && isLivingPerson(p, currentYear, bounds)).length;
}

/** How many of `ids` (an output's people) the privacy filter treats as living; judged on the whole tree (spec 151 P2.5). */
export function countLivingAmong(data: StromData, ids: Iterable<PersonId>, currentYear: number = new Date().getFullYear()): number {
    const bounds = inferBirthUpperBounds(data);
    let n = 0;
    for (const id of new Set(ids)) {
        const p = data.persons[id];
        if (p && !p.isPlaceholder && isLivingPerson(p, currentYear, bounds)) n++;
    }
    return n;
}

// ==================== THE MARK OF A PROTECTED FILE (spec 151 §13, B6) ====================

/**
 * What a protected file says of itself: the mode it was written with and how
 * many living people it protects. GEDCOM: `1 _STROM_PRIVACY <mode>` +
 * `2 _LIVING <n>` in HEAD; JSON (and the data of an HTML app): the field
 * `privacy: { mode, living }`. Such a file is never a source of changes for a
 * tree (no update of a linked tree, no sync with the research).
 */
export interface PrivacyMark {
    mode: Exclude<PrivacyMode, 'full'>;
    living: number;
}

/** The field of a protected JSON file (and of an HTML app's data). */
export const PRIVACY_MARK_FIELD = 'privacy';

/** A mode as the file says it (the research's names: `surname` for minimal, `hidden` for anonymous; `omit` as it is). */
export function privacyFileMode(mode: PrivacyMode): string {
    return mode === 'minimal' ? 'surname' : mode === 'anonymous' ? 'hidden' : mode;
}

/** A mode the file says: the research's names and the app's own both taken (null: none, or full). */
export function parsePrivacyFileMode(value: unknown): PrivacyMark['mode'] | null {
    if (typeof value !== 'string') return null;
    const v = value.trim().toLowerCase();
    if (v === 'initials') return 'initials';
    if (v === 'surname' || v === 'minimal') return 'minimal';
    if (v === 'hidden' || v === 'anonymous') return 'anonymous';
    if (v === 'omit') return 'omit';
    return null;
}

/** A count the file says (a whole number, 0 when it says none or nonsense). */
function markCount(value: unknown): number {
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
    return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 1_000_000) : 0;
}

/** The mark from what a file says (mode and count as read); null: not a protected file. */
export function privacyMarkOf(mode: unknown, living: unknown): PrivacyMark | null {
    const m = parsePrivacyFileMode(mode);
    return m ? { mode: m, living: markCount(living) } : null;
}

/** Whether a file's own word on its protection (a mark's or an envelope's mode) protects its living. */
export function protectsLiving(mode: unknown): boolean {
    return parsePrivacyFileMode(mode) !== null;
}

/** The mark of a JSON file (its `privacy` field); null: not a protected file. */
export function readPrivacyMark(parsed: unknown): PrivacyMark | null {
    if (!parsed || typeof parsed !== 'object') return null;
    const field = (parsed as Record<string, unknown>)[PRIVACY_MARK_FIELD];
    if (!field || typeof field !== 'object') return null;
    const f = field as Record<string, unknown>;
    return privacyMarkOf(f.mode, f.living);
}

/** The mark an output written with `mode` carries: null at full data or without living people (nothing protected). */
export function privacyMarkFor(
    data: StromData, mode: PrivacyMode, currentYear: number = new Date().getFullYear(), judged?: ReadonlySet<string>,
): PrivacyMark | null {
    if (mode === 'full') return null;
    // `judged`: the living judged before (a cut by its whole tree, N4 of 3.39/1.44).
    const living = judged ? judged.size : countLivingPersons(data, currentYear);
    return living > 0 ? { mode, living } : null;
}

/** The mark as the JSON field holds it (the file's names of the modes, as GEDCOM). */
export function privacyMarkJson(mark: PrivacyMark): { mode: string; living: number } {
    return { mode: privacyFileMode(mark.mode), living: mark.living };
}

/**
 * The filter of a file that leaves the tree (spec 151 §12, K1.4): the 'html'
 * or 'share' row of the one protection of the outputs (output-privacy.ts).
 */
export { applyOutputPrivacy } from './output-privacy.js';

/**
 * The people of `whole` outside the cut `cut` (spec 163 K1.4): the living as
 * the whole tree's protection takes them (K1.1, by the whole tree's bounds),
 * the deceased. A cut's research texts name them no more than the whole
 * tree's output with the same protection does.
 */
export function cutOutside(whole: StromData, cut: StromData, currentYear: number = new Date().getFullYear()): CutOutside {
    const bounds = inferBirthUpperBounds(whole);
    const living: Person[] = [];
    const deceased: Person[] = [];
    for (const p of Object.values(whole.persons)) {
        if (p.isPlaceholder || cut.persons[p.id]) continue;
        (isLivingPerson(p, currentYear, bounds) ? living : deceased).push(p);
    }
    return { living, deceased, tree: whole };
}

/**
 * The people of a protected file that are living by the rule (K1.1): its
 * shortened people (spec 151 §13). A merge never writes their names or
 * dates over the tree's (they would be the file's initials or placeholders).
 */
export function protectedPersonIds(data: StromData, currentYear: number = new Date().getFullYear()): PersonId[] {
    const bounds = inferBirthUpperBounds(data);
    return Object.values(data.persons).filter(p => !p.isPlaceholder && isLivingPerson(p, currentYear, bounds)).map(p => p.id);
}

/**
 * What a GEDCOM export leaves out of the tree's sources (spec 066 §5): the
 * sources of the catalog and the citations the tree has and the file will
 * not. Without "Sources & citations" everything; otherwise, under a privacy
 * mode, the citations of the living (and of couples with a living partner)
 * and the sources only they cite — the deceased keep theirs
 * (`keepDeceasedSources`). Pure: does not touch `data`.
 */
export function droppedSources(
    data: StromData,
    privacy: PrivacyMode,
    content: Pick<ContentOptions, 'sources'>,
    currentYear: number = new Date().getFullYear()
): { sources: number; citations: number } {
    const sources = Object.keys(data.sources ?? {}).length;
    const citations = countCitations(data);
    if (!content.sources) return { sources, citations };
    if (privacy === 'full' || (sources === 0 && citations === 0)) return { sources: 0, citations: 0 };
    const kept = applyLivingPrivacy(data, privacy, currentYear, { keepDeceasedSources: true });
    return {
        sources: sources - Object.keys(kept.sources ?? {}).length,
        citations: citations - countCitations(kept),
    };
}

/**
 * The people drawn with † (the renderer's cards; the poster has its own
 * protected copy): everyone the rule of the living (livingPersonIds, 110 years
 * with the tree's birth bounds) does not keep living — the same line the
 * Table, the Timeline and every output draw (spec 166 K2.8). A descendant's
 * death alone never marks an ancestor (T35): it bounds the ancestor's birth
 * only by the child's own dates. No placeholders.
 */
export function presumedDeceasedSet(data: StromData, currentYear: number = new Date().getFullYear()): Set<string> {
    const living = livingPersonIds(data, currentYear);
    const out = new Set<string>();
    for (const p of Object.values(data.persons)) if (!p.isPlaceholder && !living.has(p.id)) out.add(p.id);
    return out;
}
