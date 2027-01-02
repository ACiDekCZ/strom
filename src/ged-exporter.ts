/**
 * GEDCOM Exporter - Export family tree to GEDCOM 5.5.1 format
 * Standard genealogy interchange format for Ancestry, FamilySearch, Gramps, etc.
 *
 * Media: photos and attachments export as OBJE structures with the data URL in
 * FILE (CONC-wrapped). This round-trips within Strom; other tools will see an
 * unresolvable FILE value and skip the media. The export dialog's Content
 * options (photos / attachments / notes / sources, see GedcomExportOptions)
 * leave them out to produce a lean file for other programs. Repositories
 * export as standard 0 @Rx@ REPO records with pointers; the source reference
 * is emitted as a citation PAGE.
 * Parent→child relationship types map to FAMC PEDI (adoptive→adopted,
 * foster→foster); 'step' has no PEDI value. Whenever a child's tie to either
 * parent is 'step', or the two ties differ (stepfather, own mother), the FAM
 * carries CHIL > _FREL/_MREL, the Legacy/RootsMagic/FTM convention.
 *
 * Beyond the standard: 1 _STAT names a status MARR/DIV cannot (partners,
 * separated), 1 _QUESTION carries the open question about a person, and
 * 1 DEAT Y marks a person known to be dead without a date. Military service
 * goes out as 1 EVEN / 2 TYPE Military service. Every value that can run long
 * (names, places, witnesses, pages, web addresses, labels) is CONC-wrapped to
 * the 255-byte line limit, and the importer joins it back.
 */

import { runToEnd } from './steps.js';
import { allMedia, mediaCounter, mediaSourceIds, personMediaIndex, placeKey as mediaPlaceKey, placePartnershipId, treeMedia } from './media.js';
import { researchHeaderLines, ResearchHeaderInfo, sentFieldGroups, TitlesInGedcom } from './research-link.js';
import { mergedInFile } from './merged-persons.js';
import { isPurePlaceholder } from './single-parent.js';
import { StromData, Person, Partnership, PortraitSource, CoupleEvent, EventParticipant, Source, PersonId, OriginalIds, PartnershipId, LifeEventType, LifeEvent, ParticipantRole, PlaceGeo, Story, ParentChildRelType, MediaOriginal, Attachment, MaterialKind, MediaPlace, AlsoChildOf, FactStatus, ResearchFactOrigin, ResearchFactWas } from './types.js';
import { bothSurnames, coupleSides } from './model-values.js';
import { APP_VERSION } from './version.js';
import { normalizeSha256 } from './sha256.js';
import { sourceReadState } from './source-confirm.js';
import { regionHeader, regionToStored } from './originals.js';
import { strings } from './strings.js';
import { COUPLE_EVENT_TAG, LIFE_EVENT_TAG, censusTypeText, eventIsShareable, eventValueIsOnTag, isCoupleEventType, sortCoupleEvents } from './events.js';
import { allShareCopies, isValidShareId } from './shared-events.js';
import { LINK_REJECTED_TAG, WITNESSES_TAG } from './ged-shares.js';
import { placeKey } from './places.js';
import { GedcomNameParts, noName, PRIMARY_NAME_TAG, NAME_KIND_TAG, nameKindToGedcom, readGedcomName } from './gedcom-names.js';
import { nameFormsOf } from './name-forms.js';
import { gedcomAge } from './recorded-age.js';
import { isGedcomDateFormOf } from './gedcom-date-form.js';
import { canonicalDate, parseFlexDate } from './dates.js';
import { applyContentOptionsSteps, ContentOptions, hasBurialRecord, privacyFileMode, type PrivacyMark } from './privacy.js';
import { gedcomHouseLat, gedcomHouseLong, gedcomHouseRecords, gedcomHouseSpan } from './ged-houses.js';
import { CROPS_MARK, gedcomCropLines, gedcomHeldCropLines, gedcomListItems, gedcomNoErrItems, gedcomViewItems, type GedcomRefsOut, LIST_RECORD, LISTS_MARK, NOTERR_RECORD, NOTERRS_MARK, VIEW_RECORD, VIEWS_MARK, workingCopySha } from './ged-lists.js';
import { lineageOverridesOf } from './lineage.js';
import { citeFileNames, citeGaveNoQuay, citeLines, citeNoteText, ExtraHolder, FactHolder, factImportTags, gedcomHtmlText, importedValueOf, IMPORT_TAG, joinedEventKey, joinedNoteBack, type JoinedRecord, joinedRecords, mediaDateValue, notedBack, noteWithoutCite, withoutCiteNotes, NotedStructure, notedStructures, withoutCiteLines, withoutJoinedNotes, withoutNotedLines, XID_TAG } from './import-origin.js';
import { CONFIRMED_TAG, EID_TAG, factResearchEid, factVerifyInfo } from './verify.js';
import { importProgramName } from './import-next.js';
import { composePage, hasEntryFields } from './source-location.js';
import { citationMainOf, citationQuality, type CitationHolder } from './citation-quality.js';
import { citationFact, CitationRef, orderedCitations, recordPagesOf, sourceNumbers } from './citation-order.js';
import { cleanEmails, emailOfLine } from './person-contact.js';
import { isPoolRef, poolIdOf } from './image-ref.js';
import { imageMetaOf } from './image-meta.js';
import { sameImageSync } from './image-equal.js';
import { marriageOrder } from './marriage-order.js';

/** The research's trace for one person (gift-research-trace.ts). */
export interface GedcomTraceEdge {
    missing: string;
    scope?: string;
    hypos: { id: string; joins: { person: string; variants?: string[] }[] }[];
}

export interface GedcomTracePerson {
    /** NOTE texts, each its own NOTE. */
    notes: string[];
    edge?: GedcomTraceEdge;
    island?: { size: number; hypos: { id: string; join: string; variants?: string[] }[] };
}

export interface GedcomResearchTrace {
    persons: Map<PersonId, GedcomTracePerson>;
}

/** The trace's research marks: values the research reads back (one word, ids, letters). */
const TRACE_WORD = /^[A-Za-z0-9_-]{1,40}$/;
const TRACE_ID = /^[HP]\d{1,7}$/;
const TRACE_VAR = /^[A-Z]{1,3}$/;

/** Write one person's trace (see GedcomExportOptions.researchTrace). */
function pushResearchTrace(lines: string[], t: GedcomTracePerson): void {
    for (const note of t.notes) if (note.trim()) pushNote(lines, 1, note);
    if (t.edge && TRACE_WORD.test(t.edge.missing)) {
        lines.push(`1 _STROM_EDGE ${t.edge.missing}`);
        if (t.edge.scope && TRACE_WORD.test(t.edge.scope)) lines.push(`2 _SCOPE ${t.edge.scope}`);
        for (const h of t.edge.hypos) {
            if (!TRACE_ID.test(h.id)) continue;
            lines.push(`2 _HYPO ${h.id}`);
            for (const j of h.joins) {
                if (!TRACE_ID.test(j.person)) continue;
                lines.push(`3 _JOIN ${j.person}`);
                for (const v of j.variants ?? []) if (TRACE_VAR.test(v)) lines.push(`4 _VAR ${v}`);
            }
        }
    }
    if (t.island && t.island.size >= 1) {
        lines.push(`1 _STROM_ISLAND ${Math.floor(t.island.size)}`);
        for (const h of t.island.hypos) {
            if (!TRACE_ID.test(h.id) || !TRACE_ID.test(h.join)) continue;
            lines.push(`2 _HYPO ${h.id}`);
            lines.push(`3 _JOIN ${h.join}`);
            for (const v of h.variants ?? []) if (TRACE_VAR.test(v)) lines.push(`3 _VAR ${v}`);
        }
    }
}

/** What to leave out of a GEDCOM export (the export dialog's Content section). */
export interface GedcomExportOptions {
    /** Omitted = everything; photos/attachments off drop the embedded base64 media. */
    content?: ContentOptions;
    /**
     * The research this tree came from (a faithful export of a linked tree):
     * written back as `1 _STROM_TREE` + `1 _STROM_HEAD`, so Strom Research
     * can tell which of its versions the edits start from.
     */
    research?: ResearchHeaderInfo;
    /**
     * A protected file (spec 151 §13, B6): the data already shortened by this
     * mode, `living` people protected. Written as `1 _STROM_PRIVACY <mode>` +
     * `2 _LIVING <n>` in HEAD, and never with the research's tie
     * (`_STROM_TREE`, `_STROM_HEAD`, `_STROM_LINKS`, `_STROM_ASOF`).
     */
    privacy?: PrivacyMark;
    /**
     * How the titles (Person.titleBefore / titleAfter) are written:
     * - 'line' (default): in the NAME line and as NPFX / NSFX below it;
     * - 'tags': as NPFX / NSFX only, the NAME line without them — a research
     *   whose titles support is not known reads them either way (one that
     *   knows titles from the tags, an older one only the line);
     * - 'none': not at all, the NAME line as the app wrote it before titles
     *   (3.9) — for a research that does not know titles, which would read
     *   them from the line into the name (B-1); they stay in the app.
     */
    titles?: TitlesInGedcom;
    /**
     * A person whose official name is both surnames (Person.primaryName
     * 'both', spec 192 K1.7): true writes that name first, as every program
     * takes the first NAME for the person's name ("Jana /Nováková
     * Dvořáková/" with `2 _STROM_PRIMARY BOTH`), then the birth name with
     * `2 TYPE birth` and the married one with `2 TYPE married`; false writes
     * the names as for any married person (birth first, then married) with
     * `2 _STROM_PRIMARY BOTH` under the married one. Default: true for a
     * file, false with `research` — a research reads the first NAME as the
     * birth name (one before 192 would take "Nováková Dvořáková" for it).
     */
    bothNamesFirst?: boolean;
    /**
     * A source written from a reading of the research ("Read a document")
     * carries its marks: `1 _STROM_READING D…` + `2 _STROM_ENTRY e…`, and
     * `1 _STROM_SHA` when no excerpt names the page. Default true; false for
     * a research that does not take them (`read.sync`, see researchSendsReadings).
     */
    readings?: boolean;
    /**
     * Write the research's origin of facts (`_STROM_ORIGIN`, `_STROM_SEX_ORIGIN`,
     * `_STROM_WAS` with its `_STROM_IMPORT`, `_PART`, `_REF`), so a file export
     * read back keeps it (spec 066). Only a file the user exports: never in what
     * goes to the research (it keeps its own).
     */
    origins?: boolean;
    /**
     * Write the day a fact was confirmed by a person (`2 _STROM_CONFIRMED
     * YYYY-MM-DD` under the fact, spec 065): the app's own confirmation while
     * the value is unchanged, else the research's while the value is the one
     * its file gave and it is not taken back here (handedConfirmations).
     * Every confirmed fact carries it: the research
     * reads what goes to it (sync, adoption) against `_STROM_HEAD` — one added
     * is a confirmation, one left out a take-back — and a Strom file read
     * back keeps it. Default: written; false: none. "Back to {prog}"
     * (`backTo`) never writes it (the other program does not read it).
     * The fact's id in the research (`2 _STROM_EID`) goes with it to the
     * research only (`research`): the id is that research's, another one
     * would read it as its own fact's.
     */
    confirmations?: boolean;
    /**
     * "Back to {prog}" with "Mark the research's facts with a note" (spec 066
     * §4): under each fact the research added or corrected, a `2 NOTE` with
     * this text of the record(s) it cites — for the other program, which
     * reads no `_STROM_*` tag. The text is in the app's language.
     */
    researchNote?: (src: string) => string;
    /**
     * The research's trace of a file of the extended cut (spec 163 K1.6):
     * under the people it names, a NOTE with the hypothesis for other
     * programs and the research's own `1 _STROM_EDGE` / `1 _STROM_ISLAND`
     * with the hypotheses and joins only (no tasks, no waiting).
     */
    researchTrace?: GedcomResearchTrace;
    /**
     * "Back to {prog}" (spec 066 K3.2): the import (StromData.imports id) the
     * file goes back to. People and families from that program's files get
     * their original xref where it is safe, and their id lines (`_UID`, `RIN`,
     * `EXID`…) as level-1 lines; an xref that cannot be used goes as
     * `REFN` + `TYPE {prog} xref`.
     */
    backTo?: string;
    /**
     * Write a source's place field by field (spec 075): `1 _STROM_FOLIO`,
     * `_STROM_IMAGE` and `_STROM_LOCATOR` beside the PAGE composed of them.
     * Default: written (the app's own file). False for a research that does not
     * read them (no `sources.fields` in its features): it gets the composed
     * PAGE alone, as from an older app. "Back to {prog}" never writes them.
     */
    sourceFields?: boolean;
    /**
     * Write a fact's main citation (`3 _STROM_MAIN Y` under its `2 SOUR`,
     * spec 095), at a fact of two citations or more. Default: written. False
     * for a research that does not keep one (no `citations.main` in its
     * features). "Back to {prog}" never writes it (the other program does
     * not read it); the main citation stands first there all the same.
     */
    citationMain?: boolean;
    /**
     * The tree's citations keep their list's order (a research that orders
     * them itself, `citations.order`): only the main citation first. Default:
     * the order of spec 095 K1.1 (src/citation-order.ts).
     */
    citationFileOrder?: boolean;
    /**
     * A write for a research that keeps the app's files (`media.app`, spec
     * 108): the couple's photo says it is the family's picture (`2 _PRIM Y`),
     * so the research tells it from the family's other files (`2 _PRIM N`,
     * once the app has any: spec 102). Default: none, the photo the family's
     * first picture as any program reads it (spec 107).
     */
    appMedia?: boolean;
    /**
     * Each portrait's, couple photo's and attachment's date (`2 _DATE`) for a
     * research that keeps it (`material.links`, spec 108 §3). Without it only
     * "Back to {prog}" writes the date (spec 066 G8).
     */
    mediaDates?: boolean;
    /**
     * Pictures the research has already (`sync.mediaRef`, spec 133): they go
     * by reference instead of with their data. Default: every picture with
     * its data, as ever.
     */
    mediaRef?: GedcomMediaRef;
    /**
     * Write the people's contact (Person.emails) as `1 RESI` / `2 EMAIL`
     * (spec 134 K0.10). Default: written, except in a file for the research
     * (`research`): only to one that keeps it (`person.contact`); an older one
     * would read it as a residence with no place, the app keeps it itself.
     */
    contacts?: boolean;
    /**
     * The app's own records (spec 168 U3, src/ged-lists.ts): the lists of
     * people (`_STROM_LIST`), the saved views (`_STROM_VIEW`), each
     * portrait's crop (`_STROM_CROP`) and their header marks. For the app's
     * full file and a research whose bridge says `app.records`. Never with
     * `privacy` or `backTo` (O4), whatever this says.
     */
    appRecords?: boolean;
    /**
     * The "not an error" marks as `_STROM_NOTERR` with their header mark (the
     * app's full file only: the research keeps them by `/quality`). Never
     * with `privacy` or `backTo`.
     */
    noErrMarks?: boolean;
    /**
     * Say the death of everyone the tree records as dead (K087): a person with
     * a burial or a cremation and nothing about the death gets `1 DEAT Y`, a
     * death date that is only words `1 DEAT Y` with the words as a date phrase
     * (`2 DATE (po wojnie)`). Strom's mark under it (STROM_DEATH_TAG) reads
     * both back as they were. Every other fact's or event's date of only words
     * goes as such a phrase too, under STROM_DATE_TAG. Default: true, false
     * with `research`: a research takes every DEAT and DATE for a fact, so a
     * new one would be an edit nobody made.
     */
    sayDeaths?: boolean;
}

/**
 * `2 _STROM_DEATH` under a DEAT the file says and the tree has otherwise
 * (GedcomExportOptions.sayDeaths): `BURIAL`, only a burial or a cremation says
 * the person died; `TEXT`, the DATE's phrase is the death date itself.
 */
export const STROM_DEATH_TAG = '_STROM_DEATH';

/** `2 _STROM_DATE TEXT` before a DATE whose phrase is the date itself, as the tree has it (not a death's: STROM_DEATH_TAG). */
export const STROM_DATE_TAG = '_STROM_DATE';

/**
 * Which pictures go by reference (GedcomExportOptions.mediaRef):
 * - `excerpt`: a source's excerpt goes without its FILE (the research cuts
 *   it again from its original or its clip, it never reads the data);
 * - `dataSha`: a file's data URL the research holds, by the SHA-256 of its
 *   bytes — written as `_STROM_DATA <sha>` where `FILE data:…` would be.
 */
export interface GedcomMediaRef {
    excerpt(e: { clip?: string; originalSha?: string }): boolean;
    dataSha(dataUrl: string): string | undefined;
}

/** How many pictures an export wrote by reference and with their data (diagnostics). */
export interface GedcomMediaCounts {
    excerptsRef: number;
    excerptsData: number;
    filesRef: number;
    filesData: number;
}

/** What an OBJE of the file says (see pushObje in exportToGedcom). */
interface ObjeWrite {
    file: string;
    /** TITL: the title, else the file's name. */
    title: string;
    /** `_STROM_NAME`: the file's name beside a title (spec 102). */
    name?: string;
    /** `_STROM_KIND`: a person's portrait. */
    kind: 'photo' | '';
    /** `TYPE` under FORM: what the file is (spec 102). */
    type?: MaterialKind;
    note?: string;
    /** `_SOUR`: the sources the file belongs to, as xrefs. */
    srcRefs: string[];
    original?: MediaOriginal;
    fileMime?: string;
    date?: string;
    prim?: 'Y' | 'N';
}

/** A line that holds the place of a file until all are written (exportToGedcom's media slots). */
const MEDIA_SLOT = '\u0000media:';

/**
 * A line that holds the place of a pooled image's FILE (spec 135): `<slot><level> <reference>`.
 * The export itself never reads an image; ged-export-images.ts writes each one's FILE in its place,
 * an image at a time, exactly as `pushWrapped` writes a data URL here.
 */
export const FILE_SLOT = '\u0000file:';

/**
 * The media type part of an image value as the export reads it: a data URL's
 * text between `data:` and the first `;`, a pooled image's from its stored
 * head (the catalog, image-meta.ts); '' for a pooled one the catalog does not know.
 */
function valueMime(value: string): string {
    if (!isPoolRef(value)) return value.slice(5, value.indexOf(';'));
    const head = imageMetaOf(value)?.head ?? '';
    return head.slice(5, head.indexOf(';'));
}

/** The lines `level FILE value` (CONC-wrapped), or a pooled image's place for them (FILE_SLOT). */
function pushFile(lines: string[], level: number, value: string): void {
    if (poolIdOf(value)) lines.push(`${FILE_SLOT}${level} ${value}`);
    else pushWrapped(lines, level, 'FILE', value);
}

/** The text of the lines `level FILE dataUrl` as the export writes them (one line after another, no line break at the end). */
export function gedcomFileLines(level: number, dataUrl: string): string {
    const out: string[] = [];
    pushWrapped(out, level, 'FILE', dataUrl);
    return out.join('\n');
}

/**
 * An xref another program gave that this file can use as it is: GEDCOM
 * 5.5.1's form (letters, digits, `_`; 22 characters with the @ signs).
 */
export function isSafeXref(xref: string): boolean {
    return /^[A-Za-z0-9_]{1,20}$/.test(xref);
}

/** A record's ids in one import: `n _XREF @x@` and its id lines, under `n-1 _STROM_IMPORT Ix` or at level 1. */
function pushOriginalIdLines(lines: string[], level: number, entry: OriginalIds, withXref: boolean): void {
    if (withXref && entry.xref) lines.push(`${level} _XREF @${entry.xref}@`);
    for (const id of entry.ids ?? []) {
        lines.push(`${level} ${id.tag} ${id.value}`);
        if (id.tag === 'EXID' && id.type) lines.push(`${level + 1} TYPE ${id.type}`);
    }
}

/**
 * A fact the research added or corrected: its origin is the research, or it
 * keeps the family tree's earlier value (`_STROM_WAS`).
 */
export function isResearchFact(origin: ResearchFactOrigin | undefined): boolean {
    return !!origin && (origin.kind === 'research' || !!origin.was);
}

/** The citations of one fact of a person or a couple. */
function factCitations(holder: FactHolder, fact: string): readonly string[] {
    if (fact.startsWith('event:')) {
        const id = fact.slice(6);
        return (holder.events ?? []).find(e => e?.id === id)?.sourceIds ?? [];
    }
    if ('person1Id' in holder) return fact === 'marriage' ? holder.sourceIds ?? [] : fact === 'divorce' ? holder.divorceSourceIds ?? [] : [];
    return fact === 'birth' ? holder.birthSourceIds ?? [] : fact === 'death' ? holder.deathSourceIds ?? [] : [];
}

/**
 * The record(s) a research fact rests on, for its note: the sources its
 * origin names, else the fact's own citations; each as "title, reference",
 * several joined by "; ". Null: no record in the tree (no note).
 */
export function researchNoteSource(data: Pick<StromData, 'sources'>, holder: FactHolder, fact: string): string | null {
    const origin = holder.researchOrigins?.[fact];
    if (!isResearchFact(origin)) return null;
    const ids = origin!.sourceIds?.length ? origin!.sourceIds : factCitations(holder, fact);
    const labels: string[] = [];
    for (const id of ids) {
        const s = data.sources?.[id];
        if (!s) continue;
        const label = [s.title, s.reference].filter(x => !!x?.trim()).map(x => x!.trim()).join(', ');
        if (label && !labels.includes(label)) labels.push(label);
    }
    return labels.length ? labels.join('; ') : null;
}

/** Facts a research note can stand under: SEX takes no NOTE in GEDCOM. */
const NOTE_FACT = (fact: string): boolean => fact !== 'sex';

/**
 * The first research fact of the tree that would get a note, its record(s)
 * (the example in "Mark the research's facts with a note"); null: none.
 */
export function firstResearchNoteSource(data: StromData): string | null {
    const holders: FactHolder[] = [...Object.values(data.persons), ...Object.values(data.partnerships)];
    for (const h of holders) {
        for (const fact of Object.keys(h.researchOrigins ?? {})) {
            if (!NOTE_FACT(fact)) continue;
            const src = researchNoteSource(data, h, fact);
            if (src) return src;
        }
    }
    return null;
}

/** Partnership statuses MARR/DIV cannot express, written as 1 _STAT. */
const GEDCOM_STAT: Partial<Record<Partnership['status'], string>> = {
    partners: 'Partners',
    separated: 'Separated',
};

/**
 * Header NOTE marker under which surname-variant groups are written. GEDCOM has
 * no standard structure for "these spellings mean one family" (surnameVariants),
 * so — rather than invent a custom tag — the groups ride in a plain header NOTE,
 * which every reader keeps. The marker lets our own importer round-trip them;
 * other tools simply show a human-readable note. Kept in sync with the parser,
 * which imports this constant.
 */
export const SURNAME_GROUPS_MARKER = 'Strom surname-variant groups';
/** Under INDI: the person's lineage correction (FOUNDER or NOCARRY, data v14). */
export const STROM_LINE_TAG = '_STROM_LINE';
/** In the header: the file says which lineage corrections there are (any person without the tag has none). */
export const STROM_LINES_TAG = '_STROM_LINES';
/** Under INDI: the name given by hand to the lineage the person founded (lineageOverrides.names, spec 207). */
export const STROM_LINE_NAME_TAG = '_STROM_LINE_NAME';
/** In the header: the file says which lineages are named by hand (no person with the tag = none). */
export const STROM_LINE_NAMES_TAG = '_STROM_LINE_NAMES';
/**
 * Under INDI: the order of the person's FAMS lines is the order of the
 * marriages set by hand (`1 _STROM_FAMS_ORDER MANUAL`, spec 152); read back
 * from Strom's own files only. Without it the FAMS lines are in the order by
 * dates and the person is ordered by dates.
 */
export const STROM_FAMS_ORDER_TAG = '_STROM_FAMS_ORDER';
/** Separates spellings within one group inside the header NOTE. */
export const SURNAME_GROUP_SEP = ' | ';
/**
 * Spelling suggestions the user rejected (StromData.surnameRejections), in a
 * header NOTE of the same format: one `2 CONT` per rejected group.
 */
export const SURNAME_REJECTIONS_MARKER = 'Strom surname-variant rejections';

/** LifeEvent type -> GEDCOM tag (see LIFE_EVENT_TAG). */
const EVENT_TYPE_TO_TAG = LIFE_EVENT_TAG;

/**
 * The GEDCOM tag of the event a person's own godparent / witness event
 * belongs to (`4 TYPE` under `3 _STROM_AT`): a person's event by its tag
 * (BAPM…, birth and death as BIRT / DEAT), a couple's wedding as MARR, its
 * divorce as DIV and its other events by their FAM tag. Unknown: EVEN.
 */
export function roleAtEventTag(at: NonNullable<LifeEvent['roleAt']>): string {
    const type = at.eventType;
    if (at.partnershipId && !at.personId) {
        if (type === 'marriage') return 'MARR';
        if (type === 'divorce') return 'DIV';
        return isCoupleEventType(type) ? COUPLE_EVENT_TAG[type] : 'EVEN';
    }
    if (type === 'birth') return 'BIRT';
    if (type === 'death') return 'DEAT';
    return EVENT_TYPE_TO_TAG[type as LifeEventType] ?? 'EVEN';
}

/** RELA values for participant roles. Godparent/Witness are the conventional ones. */
const GEDCOM_RELA: Record<ParticipantRole, string> = {
    godparent: 'Godparent',
    witness: 'Witness',
    officiant: 'Officiant',
    other: 'Present',
};

/**
 * A godparent / witness at level 2 under its event. Someone in the tree goes
 * out as ASSO pointing at their record; someone who is not (the usual case
 * for a godparent) has no record to point at, so they go as _WITN with the
 * name as written. Both carry the role in RELA. A participant linked to
 * someone who is not in this export (cut out by a subtree export, removed by
 * the privacy filter) and with no name of its own is left out: the linked
 * person's name is deliberately NOT written instead, as that would put back
 * what the filter took out. One recorded by
 * name keeps the persons of the export the user said they are not
 * (`3 _STROM_NOT_LINK @Ix@`, EventParticipant.linkRejected, read back by
 * the parser) so the offer to link them is not made again.
 */
function pushParticipant(lines: string[], part: EventParticipant, personIdMap: ReadonlyMap<PersonId, string>): void {
    const xref = part.personId ? personIdMap.get(part.personId) : undefined;
    if (xref) {
        lines.push(`2 ASSO ${xref}`);
    } else if (part.name) {
        pushWrapped(lines, 2, '_WITN', part.name);
    } else {
        return;
    }
    lines.push(`3 RELA ${GEDCOM_RELA[part.role]}`);
    if (part.note) pushNote(lines, 3, part.note);
    if (xref) return;
    for (const pid of new Set(part.linkRejected ?? [])) {
        const rejected = personIdMap.get(pid);
        if (rejected) lines.push(`3 ${LINK_REJECTED_TAG} ${rejected}`);
    }
}

/** _FREL/_MREL values for the child's relationship to one parent. */
const GEDCOM_CHILD_REL: Record<ParentChildRelType, string> = {
    biological: 'Natural',
    adoptive: 'Adopted',
    step: 'Step',
    foster: 'Foster',
};

/**
 * CHIL > _FREL / _MREL for a child's ties to the husband and the wife of a
 * family (undefined: no such parent written): both when they differ, and also
 * when both are 'step' (PEDI has no such value, so this is the only place a
 * stepchild of both can be said); a parent alone only when 'step'.
 */
function childRelLines(toHusb: ParentChildRelType | undefined, toWife: ParentChildRelType | undefined): string[] {
    if (toHusb && toWife) {
        return toHusb !== toWife || toHusb === 'step'
            ? [`2 _FREL ${GEDCOM_CHILD_REL[toHusb]}`, `2 _MREL ${GEDCOM_CHILD_REL[toWife]}`] : [];
    }
    if (toHusb === 'step') return [`2 _FREL ${GEDCOM_CHILD_REL[toHusb]}`];
    if (toWife === 'step') return [`2 _MREL ${GEDCOM_CHILD_REL[toWife]}`];
    return [];
}

export interface GedcomExportResult {
    content: string;
    stats: {
        individuals: number;
        families: number;
    };
    /** The xrefs this export gave persons and sources (by id): a hand-over's `ids` answer by them. */
    xrefs: { persons: ReadonlyMap<string, string>; sources: ReadonlyMap<string, string> };
    /** The pictures written by reference and with their data (GedcomExportOptions.mediaRef). */
    media: GedcomMediaCounts;
}

/** GEDCOM month names (uppercase) */
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * Format a canonical flex date (see src/dates.ts) to GEDCOM format.
 * Preserves precision and qualifiers: "~1900" -> "ABT 1900",
 * "1900-06" -> "JUN 1900", "<1900-06-03" -> "BEF 3 JUN 1900",
 * a period "1871/1882" -> "FROM 1871 TO 1882". `asWritten` (Person /
 * Partnership gedcomDates) gives the form the imported file wrote the value in
 * (used only when it is a valid one-line keyword form of this very date).
 */
export function formatGedcomDate(isoDate: string | undefined, asWritten?: Record<string, string>): string | null {
    if (!isoDate) return null;
    // Only a one-line keyword form that reads as this date: a value from
    // loaded data may hold anything, also a valid form of another date.
    const kept = asWritten?.[isoDate];
    if (isGedcomDateFormOf(isoDate, kept)) return kept;
    // A date written as text in the data ('Cca 5/1850') goes out as the
    // date it reads as ('ABT MAY 1850').
    isoDate = canonicalDate(isoDate);

    // Period 'a/b' -> FROM a TO b, 'a/' -> FROM a, '/b' -> TO b
    const slash = isoDate.indexOf('/');
    if (slash >= 0) {
        const a = formatGedcomDate(isoDate.slice(0, slash));
        const b = formatGedcomDate(isoDate.slice(slash + 1));
        if (a && b) return `FROM ${a} TO ${b}`;
        return a ? `FROM ${a}` : b ? `TO ${b}` : null;
    }

    // Range 'a..b' -> BET a AND b
    const dots = isoDate.indexOf('..');
    if (dots > 0) {
        const a = formatGedcomDate(isoDate.slice(0, dots));
        const b = formatGedcomDate(isoDate.slice(dots + 2));
        if (a && b) return `BET ${a} AND ${b}`;
        return a || b;
    }

    // Flex-date qualifier prefix -> GEDCOM keyword
    let prefix = '';
    let value = isoDate;
    const q = value[0];
    if (q === '~' || q === '<' || q === '>') {
        prefix = q === '~' ? 'ABT ' : q === '<' ? 'BEF ' : 'AFT ';
        value = value.slice(1);
    }

    const parts = value.split('-');
    if (parts.length === 0) return null;

    const year = parts[0];
    if (!year || year.length < 3 || year.length > 4) return null;

    const month = parts[1] ? parseInt(parts[1], 10) : null;
    const day = parts[2] ? parseInt(parts[2], 10) : null;

    if (month && day) {
        // Full date: D MON YYYY
        return `${prefix}${day} ${MONTHS[month - 1]} ${year}`;
    } else if (month) {
        // Year and month: MON YYYY
        return `${prefix}${MONTHS[month - 1]} ${year}`;
    } else {
        // Year only: YYYY
        return `${prefix}${year}`;
    }
}

/**
 * A coordinate as GEDCOM 5.5.1 wants it: a hemisphere letter then the magnitude.
 * Latitude uses N/S, longitude E/W. Trailing zeros are trimmed so 50.088 stays
 * "50.088" rather than "50.088000", and a whole degree comes out as "14".
 */
function trimCoord(magnitude: number): string {
    return magnitude.toFixed(6).replace(/\.?0+$/, '') || '0';
}
function formatGedcomLat(lat: number): string {
    return (lat >= 0 ? 'N' : 'S') + trimCoord(Math.abs(lat));
}
function formatGedcomLon(lon: number): string {
    return (lon >= 0 ? 'E' : 'W') + trimCoord(Math.abs(lon));
}

/**
 * Emit `level PLAC <place>` and, when the tree has coordinates for that place
 * (data.places, keyed by placeKey), the standard MAP > LATI/LONG substructure
 * one level deeper. This is what lets the map's geocache survive a round-trip
 * and travel to other genealogy tools.
 */
function pushPlace(lines: string[], level: number, place: string, places?: Record<string, PlaceGeo>): void {
    pushWrapped(lines, level, 'PLAC', place);
    const geo = places?.[placeKey(place)];
    if (geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) {
        lines.push(`${level + 1} MAP`);
        lines.push(`${level + 2} LATI ${formatGedcomLat(geo.lat)}`);
        lines.push(`${level + 2} LONG ${formatGedcomLon(geo.lon)}`);
    }
}

/**
 * Whether a NAME the import kept as written because its given name is a
 * description ("Son //", see describedNameLines in the parser) still says
 * the person's name: read again, it gives the person's given name ("?"),
 * surname and titles, and the description the note had of it.
 */
function describedNameHolds(st: NotedStructure, person: Person): boolean {
    const line = st.lines[0].replace(/^1 NAME ?/, '');
    const parts: GedcomNameParts = {};
    for (const l of st.lines.slice(1)) {
        const m = /^2 (NPFX|GIVN|SPFX|SURN|NSFX) (.*)$/.exec(l);
        if (m) parts[m[1].toLowerCase() as keyof GedcomNameParts] = m[2];
    }
    const read = readGedcomName(line, parts);
    return st.texts.length === 1 && read.description === st.texts[0]
        && read.firstName === (person.firstName || '?') && read.lastName === (person.lastName ?? '')
        && (read.titleBefore ?? '') === (person.titleBefore ?? '') && (read.titleAfter ?? '') === (person.titleAfter ?? '');
}

/**
 * The person's main NAME. A name with a title (Person.titleBefore /
 * titleAfter) carries it in the line, so a program that reads no sub-tags
 * still shows it ("Ing. Jan /Novák/ ml."), and spells its parts out below:
 * NPFX, GIVN, SURN, NSFX — the shape the research writes and reads. A name
 * without a title stays one plain line, as ever. A part holding a comma gets
 * no GIVN / SURN (GEDCOM reads commas there as a list); the line has it.
 * One more name gets its GIVN and SURN: a person of no name ("?") with the
 * surname Unknown, so no reader takes it for no surname. `titles` (see
 * GedcomExportOptions.titles): 'tags' keeps the titles out of the line,
 * 'none' writes the name as if it had none. `parts` writes GIVN / SURN
 * under every name ("Back to {prog}", whose file had them, spec 066 K3.1).
 */
function pushName(lines: string[], person: Person, titles: TitlesInGedcom = 'line', parts = false): void {
    const before = titles === 'none' ? '' : person.titleBefore?.trim() ?? '';
    const after = titles === 'none' ? '' : person.titleAfter?.trim() ?? '';
    const name = formatGedcomName(person.firstName, person.lastName);
    const first = (person.firstName ?? '').trim();
    const last = (person.lastName ?? '').trim();
    if (!before && !after) {
        pushWrapped(lines, 1, 'NAME', name);
        // "? /Unknown/" alone reads as no surname in a reader that takes it
        // for the app's old "no name, no surname" (an app before
        // 3.10.0-beta.7, the research); the SURN says Unknown was typed.
        if (noName(first) && last === 'Unknown') {
            if (!first.includes(',')) pushWrapped(lines, 2, 'GIVN', first);
            pushWrapped(lines, 2, 'SURN', last);
        } else if (parts) {
            // The parts of the name as it is now (as the file had them while unchanged).
            if (first && !noName(first) && !first.includes(',')) pushWrapped(lines, 2, 'GIVN', first);
            if (last && !last.includes(',')) pushWrapped(lines, 2, 'SURN', last);
        }
        return;
    }
    pushWrapped(lines, 1, 'NAME', titles === 'tags' ? name : [before, name.trim(), after].filter(Boolean).join(' '));
    if (before) pushWrapped(lines, 2, 'NPFX', before);
    if (first && !first.includes(',')) pushWrapped(lines, 2, 'GIVN', first);
    if (last && !last.includes(',')) pushWrapped(lines, 2, 'SURN', last);
    if (after) pushWrapped(lines, 2, 'NSFX', after);
}

/**
 * Format name to GEDCOM format: FirstName /LastName/. No surname is an empty
 * pair of slashes ("? //"), never a word a reader would take for one (the
 * app wrote "? /Unknown/" before 3.10; the parser reads that back as no
 * surname from a file of Strom's own).
 */
function formatGedcomName(firstName: string, lastName: string): string {
    return `${firstName || ''} /${lastName || ''}/`;
}

/**
 * Another form of the name as a GEDCOM name: its surname between slashes,
 * as a reader takes the name apart (spec 178 K11). The surname is the
 * person's own (birth or married) at the form's end, or what follows the
 * person's given names at its start ("Halvar Quenby" of Halvar Quennby, a
 * surname not taken in a merge). A form that says neither, or one written
 * with slashes already, goes as it is.
 */
function gedcomFormName(form: string, person: Person): string {
    const value = form.replace(/\s+/g, ' ').trim();
    if (value.includes('/')) return value;
    const key = (v: string | undefined) => (v ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    const lower = key(value);
    for (const surname of [person.lastName, person.marriedSurname].map(key)) {
        if (surname && lower.length > surname.length && lower.endsWith(' ' + surname)) {
            const cut = value.length - surname.length;
            return formatGedcomName(value.slice(0, cut).trim(), value.slice(cut));
        }
    }
    for (const given of [person.firstName, person.marriedFirstName].map(key)) {
        if (given && lower.length > given.length && lower.startsWith(given + ' ')) {
            return formatGedcomName(value.slice(0, given.length), value.slice(given.length).trim());
        }
    }
    return value;
}

/**
 * Escape special characters in GEDCOM text
 */
function escapeGedcomText(text: string): string {
    // GEDCOM doesn't have many escape sequences, but we should handle @ signs.
    //
    // A line break is the dangerous one. The structure of the file IS the line
    // structure: every physical line must start with a level. A newline written
    // into a value emits a line with nothing in front of it, so the file stops
    // being GEDCOM and every reader loses the rest of that record. Callers that
    // may legitimately span lines go through pushLongValue, which turns each
    // break into a CONT; for everything else a break is an accident of typing
    // and becomes a space.
    return text.replace(/[\r\n]+/g, ' ').replace(/@/g, '@@');
}

/**
 * GEDCOM 5.5.1 caps a physical line at 255 BYTES — not characters. Czech,
 * German and Polish text is two bytes per accented letter in UTF-8, so a
 * 200-CHARACTER limit let a Czech note out at up to 400 bytes and quietly
 * broke the spec. Long values continue on CONC lines; the margin below 255
 * leaves room for the level, the tag and the space.
 */
const MAX_VALUE_BYTES = 200;

function byteLen(text: string): number {
    let n = 0;
    for (const ch of text) {
        const cp = ch.codePointAt(0)!;
        n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    }
    return n;
}

/** Marks, joiners and modifiers that belong to the character before them. */
const CLUSTER_EXTEND = /^[\p{M}\u200D\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/u;
const isRegionalIndicator = (cp: number): boolean => cp >= 0x1f1e6 && cp <= 0x1f1ff;

/**
 * May a line end at `i` without tearing a character apart? Not inside a
 * surrogate pair (an emoji outside the BMP: each half alone is written as
 * U+FFFD), not before a combining mark, variation selector, skin tone or tag,
 * not around a zero-width joiner (👨‍👩‍👧) and not inside a flag's pair of
 * regional indicators. Some readers decode each physical line on its own.
 */
export function isClusterBoundary(text: string, i: number): boolean {
    const unit = text.charCodeAt(i);
    if (unit >= 0xdc00 && unit <= 0xdfff) return false;
    if (unit < 0x80 && text.charCodeAt(i - 1) < 0x80) return true;
    if (CLUSTER_EXTEND.test(text.slice(i, i + 2))) return false;
    const before = text.codePointAt(i - 1 - (text.charCodeAt(i - 1) >= 0xdc00 && text.charCodeAt(i - 1) <= 0xdfff ? 1 : 0))!;
    if (before === 0x200d) return false;
    if (isRegionalIndicator(text.codePointAt(i)!) && isRegionalIndicator(before)) {
        // Flags pair up from the left: a cut after an odd run splits one.
        let run = 0;
        for (let j = i; j >= 2 && isRegionalIndicator(text.codePointAt(j - 2)!); j -= 2) run++;
        return run % 2 === 0;
    }
    return true;
}

/**
 * Split a value into byte-bounded chunks. A cut sits next to a space only when
 * nothing else fits: a chunk that ends (or starts) with one loses it in any
 * parser that trims line values, and two words run together. When every cut
 * is beside a space ("a a a …", "🔴 🔴 …"), the space starts the next CONC
 * line: readers that take the value after the one delimiter (ours, the
 * research's) keep it, a trailing space would be lost by both.
 * Nor does a cut tear a character apart (isClusterBoundary).
 */
function chunkValue(text: string): string[] {
    if (byteLen(text) <= MAX_VALUE_BYTES) return [text];
    // One pass from left to right (images are hundreds of kB of base64: the
    // old re-measure-the-rest loop was quadratic — 45 s for a 40 MB export).
    const chunks: string[] = [];
    let start = 0;
    while (start < text.length) {
        // The longest run from `start` that fits, in bytes and whole code points.
        let end = start;
        let used = 0;
        while (end < text.length) {
            const cp = text.codePointAt(end)!;
            const b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
            if (used + b > MAX_VALUE_BYTES) break;
            used += b;
            end += cp > 0xffff ? 2 : 1;
        }
        if (end >= text.length) {
            chunks.push(text.slice(start));
            break;
        }
        // Back off to a cut beside no space and inside no character; failing
        // that, right before a space that follows no space (it leads the next
        // line); failing that (a run of spaces), inside no character; failing
        // that (one character longer than a line), between whole code points.
        // An escaped '@@' stays on one line: readers unescape line by line.
        const besideSpace = (i: number): boolean => text[i] === ' ' || text[i - 1] === ' ';
        const spaceLeads = (i: number): boolean => text[i] === ' ' && text[i - 1] !== ' ';
        const whole = (i: number): boolean => isClusterBoundary(text, i) && !(text[i] === '@' && text[i - 1] === '@');
        const backOff = (ok: (i: number) => boolean): number | undefined => {
            for (let i = end; i > start; i--) if (ok(i)) return i;
            return undefined;
        };
        const cut = backOff(i => !besideSpace(i) && whole(i))
            ?? backOff(i => spaceLeads(i) && whole(i))
            ?? backOff(whole)
            ?? end;
        chunks.push(text.slice(start, cut));
        start = cut;
    }
    return chunks;
}

/**
 * A value written as it is (spec 168 U3 `_DATA`): no GEDCOM escaping (the
 * reader takes the raw lines and joins them before reading the JSON), long
 * ones cut on whole characters into `CONC` lines one level deeper.
 */
export function pushRawValue(lines: string[], level: number, tag: string, text: string): void {
    const chunks = chunkValue(text);
    lines.push(`${level} ${tag} ${chunks[0]}`);
    for (let i = 1; i < chunks.length; i++) lines.push(`${level + 1} CONC ${chunks[i]}`);
}

/** Emit `level TAG value` with CONC continuations for over-long values. */
function pushWrapped(lines: string[], level: number, tag: string, text: string): void {
    const chunks = chunkValue(escapeGedcomText(text));
    lines.push(`${level} ${tag} ${chunks[0]}`);
    for (let i = 1; i < chunks.length; i++) {
        lines.push(`${level + 1} CONC ${chunks[i]}`);
    }
}

/**
 * Emit `level TAG value` for text of any length: a real line break in the text
 * becomes a CONT line, an over-long line continues on CONC lines. Reading them
 * back is pure concatenation (CONC appends, CONT appends a newline first), so
 * the text comes out of a round-trip exactly as it went in — never reflowed.
 */
function pushLongValue(lines: string[], level: number, tag: string, text: string): void {
    const parts = text.split('\n');
    const emit = (lvl: number, t: string, value: string): void => {
        lines.push(value ? `${lvl} ${t} ${value}` : `${lvl} ${t}`);
    };
    parts.forEach((part, i) => {
        const chunks = chunkValue(escapeGedcomText(part));
        emit(i === 0 ? level : level + 1, i === 0 ? tag : 'CONT', chunks[0]);
        for (let j = 1; j < chunks.length; j++) emit(level + 1, 'CONC', chunks[j]);
    });
}

/** The value of `_STROM_ORIGIN`: `import I1 [DATE PLAC…]`, `user`, `research` or `tree`. */
function researchOriginValue(o: ResearchFactOrigin): string {
    return o.kind === 'import' ? ['import', o.importId ?? '', ...(o.importId ? o.parts ?? [] : [])].filter(Boolean).join(' ') : o.kind ?? '';
}

/** The family tree's earlier value of a fact: one `_STROM_WAS` per changed part when each has its own value. */
function pushResearchWas(lines: string[], level: number, was: ResearchFactWas | undefined): void {
    if (!was) return;
    const parts = was.parts ?? [];
    const each: { value: string; parts: string[] }[] = was.partValues && parts.length > 1
        ? parts.map(p => ({ value: was.partValues![p] ?? '', parts: [p] }))
        : [{ value: was.value, parts }];
    for (const w of each) {
        pushLongValue(lines, level, '_STROM_WAS', w.value);
        if (was.importId) lines.push(`${level + 1} _STROM_IMPORT ${was.importId}`);
        for (const p of w.parts) lines.push(`${level + 1} _PART ${p}`);
        if (was.ref) lines.push(`${level + 1} _REF ${was.ref}`);
    }
}

/** Emit a NOTE structure (see pushLongValue). */
function pushNote(lines: string[], level: number, text: string): void {
    pushLongValue(lines, level, 'NOTE', text);
}

/**
 * What a record adds to a fact beyond its date and place, as level-2 lines
 * under it: CAUS, AGE, ADDR. An age the app can read goes out the standard way
 * ("54 let" → 54y, "kojenec" → INFANT), anything else as written.
 */
function pushDetails(lines: string[], d: { cause?: string; age?: string; address?: string }): void {
    if (d.cause?.trim()) pushLongValue(lines, 2, 'CAUS', d.cause.trim());
    if (d.age?.trim()) pushWrapped(lines, 2, 'AGE', gedcomAge(d.age));
    if (d.address?.trim()) pushLongValue(lines, 2, 'ADDR', d.address.trim());
}

/**
 * The research's status of a fact (`2 _STROM_STATUS`), written back as it
 * came so a tree round-trips through the app unchanged.
 */
/**
 * An event without the note lines the import made of its `2 EMAIL` lines
 * ("E-mail: …", in the language of the import), and the addresses whose line
 * is still there; one taken out or edited by hand stays a note.
 */
function emailsBack(event: LifeEvent): { event: LifeEvent; emails: string[] } {
    if (!event.gedcomEmails?.length || !event.note || eventValueIsOnTag(event.type)) return { event, emails: [] };
    const noteLines = event.note.split('\n');
    const emails: string[] = [];
    for (const email of event.gedcomEmails) {
        const i = noteLines.findIndex(l => {
            const at = l.indexOf(': ');
            return at > 0 && !l.slice(0, at).includes('@') && l.slice(at + 2).trim() === email;
        });
        if (i < 0) continue;
        noteLines.splice(i, 1);
        emails.push(email);
    }
    const note = noteLines.join('\n').trim();
    return { event: { ...event, ...(note ? { note } : { note: undefined }) }, emails };
}

/**
 * An event without the first line(s) of its note the import made of the
 * value its file wrote on the event's line (`1 EDUC Gymnázium`), and that
 * value while the note still begins with it; a note edited there stays a note.
 */
function lineValueBack(event: LifeEvent): { event: LifeEvent; value?: string } {
    const value = event.gedcomValue;
    if (!value || !event.note || eventValueIsOnTag(event.type)) return { event };
    if (event.note !== value && !event.note.startsWith(`${value}\n`)) return { event };
    const note = event.note.slice(value.length).replace(/^\n/, '').trim();
    return { event: { ...event, ...(note ? { note } : { note: undefined }) }, value };
}

/**
 * The event's ADDR as its file wrote it (`2 ADDR` / `3 ADR1 Ulice 5`) while
 * the address is still the one read from it; null when it is not, or when
 * the lines are not one such structure.
 */
function addressBack(event: LifeEvent): string[] | null {
    const kept = event.gedcomAddress;
    if (!kept || !event.address || event.address !== kept.value || !Array.isArray(kept.lines)) return null;
    const [head, ...rest] = kept.lines;
    if (typeof head !== 'string' || !/^2 ADDR( |$)/.test(head) || rest.length === 0 || rest.length > 20) return null;
    const all = [head, ...rest];
    if (!all.every(l => typeof l === 'string' && l.length <= 255 && !/[\r\n\0]/.test(l) && !/\s@[^@#\s][^@\s]*@/.test(l))) return null;
    return rest.every(l => /^[3-9] [A-Z0-9_]+( |$)/.test(l)) ? all : null;
}

/**
 * A source without the note line(s) the import made of its AUTH ("Author: …",
 * in the language of the import), and the author while that line is still
 * there; a line taken out or edited by hand stays a note (as emailsBack).
 */
function authorBack(source: Source): { source: Source; author?: string } {
    if (!source.gedcomAuthor || !source.note) return { source };
    const noteLines = source.note.split('\n');
    const [first, ...rest] = source.gedcomAuthor.split('\n');
    const i = noteLines.findIndex((l, at) => {
        const colon = l.indexOf(': ');
        return colon > 0 && !l.slice(0, colon).includes('@') && l.slice(colon + 2) === first
            && rest.every((r, k) => noteLines[at + 1 + k] === r);
    });
    if (i < 0) return { source };
    noteLines.splice(i, 1 + rest.length);
    const note = noteLines.join('\n').trim();
    return { source: { ...source, ...(note ? { note } : { note: undefined }) }, author: source.gedcomAuthor };
}

function pushStatus(lines: string[], status: FactStatus | undefined): void {
    if (status) lines.push(`2 _STROM_STATUS ${status}`);
}

/**
 * Emit a _STORY structure — the narrative written about a person or a couple.
 *
 * A non-standard tag, deliberately: a story is prose built on top of the
 * evidence and must not be mistaken for a NOTE on the record. Programs that do
 * not know the tag skip the whole block, which is exactly the right outcome.
 */
function pushStory(lines: string[], level: number, story: Story, sourceRef: (id: string) => string | undefined): void {
    lines.push(`${level} _STORY`);
    lines.push(`${level + 1} TYPE ${escapeGedcomText(story.kind || 'vypraveni')}`);
    if (story.title) pushLongValue(lines, level + 1, 'TITL', story.title);
    if (story.status) lines.push(`${level + 1} STAT ${story.status === 'final' ? 'hotovo' : 'navrh'}`);
    pushLongValue(lines, level + 1, 'TEXT', story.text);
    for (const fact of story.facts ?? []) pushLongValue(lines, level + 1, 'DATA', fact);
    // The sources the story rests on, as Strom Research writes them: a pointer each.
    for (const id of new Set(story.sources ?? [])) {
        const ref = sourceRef(id);
        if (ref) lines.push(`${level + 1} SOUR ${ref}`);
    }
    if (story.note) pushLongValue(lines, level + 1, 'NOTE', story.note);
}

/**
 * The other families a person was also recorded in as a child (spec 066 K3.1),
 * written back as FAMC / CHIL instead of the "Also recorded as…" note line —
 * while that line is still in the notes (deleting it drops the link) and the
 * family still exists without the person among its own children.
 */
function alsoChildLinks(data: StromData): Map<PersonId, AlsoChildOf[]> {
    const out = new Map<PersonId, AlsoChildOf[]>();
    for (const [id, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        if (!person.alsoChildOf?.length) continue;
        const noteLines = (person.notes ?? '').split('\n').map(l => l.trimEnd());
        const links = person.alsoChildOf.filter((l, i, all) =>
            noteLines.includes(l.note)
            && data.partnerships[l.partnershipId] && !data.partnerships[l.partnershipId].childIds.includes(id)
            && all.findIndex(o => o.partnershipId === l.partnershipId) === i);
        if (links.length) out.set(id, links);
    }
    return out;
}

/** The notes without the lines its written links stand for (alsoChildLinks). */
function notesWithoutLinks(notes: string, links: AlsoChildOf[]): string {
    const lines = notes.split('\n');
    for (const link of links) {
        const at = lines.findIndex(l => l.trimEnd() === link.note);
        if (at >= 0) lines.splice(at, 1);
    }
    return lines.join('\n').trim();
}

/**
 * Whether a person is a record of a loaded file of the tree: it has its entry
 * there (xref, ids). Not the import mark alone — a whole imported tree carries
 * it, the "?" stand-ins the import made up for a missing parent too.
 */
function isFileRecord(data: StromData, p: Person): boolean {
    const known = new Set((data.imports ?? []).map(r => r.id));
    return (p.originalIds ?? []).some(e => known.has(e.from));
}

/**
 * A "?" stand-in with nothing of its own, whose children are all in its
 * families: left out of GEDCOM (other programs would show a nameless
 * spouse). Its families read back as one-parent families with a stand-in;
 * a childless one is the known spouse's family alone with its status
 * ("married, the spouse unknown"): only the user keeps one (tidyPlaceholders
 * drops one left empty).
 */
function standsInOnly(data: StromData, id: PersonId, filesOf: (id: PersonId) => number): boolean {
    if (!isPurePlaceholder(data, id, filesOf)) return false;
    const p = data.persons[id];
    // A record of a loaded file (a MyHeritage person known only as a spouse,
    // `1 NAME //`, `1 SEX U`): the file had it, with its ids, so it goes out
    // as its own record and its families keep both partners (spec 066 K3.2).
    if (isFileRecord(data, p)) return false;
    const unions = p.partnerships.map(uid => data.partnerships[uid]).filter(Boolean);
    return unions.length > 0 && p.childIds.every(cid => unions.some(u => u.childIds.includes(cid)));
}

/**
 * Families as GEDCOM has them: every partnership, plus one for each set of
 * parents linked to children without a couple between them (a single parent;
 * exported as a family with _STROM_NO_COUPLE). What the counts in the app say.
 */
export function countFamilies(data: StromData): number {
    const covered = new Set<string>();
    for (const u of Object.values(data.partnerships) as Partnership[]) {
        for (const cid of u.childIds) covered.add(`${cid}|${u.person1Id}`).add(`${cid}|${u.person2Id}`);
    }
    const loose = new Set<string>();
    for (const [childId, child] of Object.entries(data.persons) as [PersonId, Person][]) {
        const parents = child.parentIds.filter(pid => data.persons[pid] && !covered.has(`${childId}|${pid}`));
        if (parents.length) loose.add([...parents].sort().join('|'));
    }
    return Object.keys(data.partnerships).length + loose.size;
}

/**
 * Export StromData to GEDCOM 5.5.1 format
 */
/**
 * In the header of EVERY file the app writes (an export, a send to the research,
 * the hand-over of a tree that has no research yet): SEX U stands exactly where
 * the sex is unknown here (Gender 'unknown', never a guess), and an M or F the
 * research has as U is the user's. Strom Research 1.12.1 and 1.13.0-beta.2 read
 * the app's SEX U as unknown only with this mark; without it they take the file
 * for an app that guesses (a husband male, anyone else female).
 * It may go once the production research tells it by the header's `2 VERS`
 * (3.10.0-beta.11 or newer, as its development version does) or by the data
 * version 12, and no research before that is in use.
 */
export const STROM_SEX_U_LINE = '1 _STROM_SEX_U Y';

/** The header tag of a protected file (spec 151 §13), its count under it. */
export const STROM_PRIVACY_TAG = '_STROM_PRIVACY';
export const STROM_LIVING_TAG = '_LIVING';

/** The header lines of a protected file: its mode as the research names it and the living it protects. */
export function privacyHeaderLines(mark: PrivacyMark): string[] {
    return [`1 ${STROM_PRIVACY_TAG} ${privacyFileMode(mark.mode)}`, `2 ${STROM_LIVING_TAG} ${Math.max(0, Math.floor(mark.living))}`];
}

/** Another record of a couple "Back to {prog}" writes beside the couple's own (JOINED_TAG), with what the couple has of it. */
interface JoinedBack {
    xref: string;
    /** Its xref in the program's file ('' unknown), without the @ signs. */
    own: string;
    from: string;
    record: JoinedRecord;
    children: PersonId[];
    sources: string[];
    /** The sources of its divorce's citations. */
    divorceSources: string[];
    events: CoupleEvent[];
    /** The witnesses of its wedding (the couple's participants it named). */
    witnesses: EventParticipant[];
}

/** What "Back to {prog}" writes of the records' ids (see backToXrefs). */
interface BackXrefs {
    /** The program the file goes back to ('' without one). */
    program: string;
    /** The original xrefs the file uses (without @), by record. */
    persons: Map<PersonId, string>;
    families: Map<PartnershipId, string>;
    /** The record's ids in that program's file the export writes back. */
    personEntries: Map<PersonId, OriginalIds>;
    familyEntries: Map<PartnershipId, OriginalIds>;
    /** Every original xref of that program (upper case), used or given up: no other record gets one. */
    reserved: Set<string>;
    /** The imports from that program (its own tags kept from them go back, spec 066 G8). */
    imports: Set<string>;
    /**
     * The sources one record of that program's file became (one per page
     * cited): each member's id -> the group's first member. They go back as
     * that one record, the pages on their citations (spec 066 K3.1).
     */
    sourceGroups: Map<string, string>;
    /** The original xref a group uses (without @), by its first member. */
    sources: Map<string, string>;
    /** A source's entry of that program's ids (`1 RIN MH:S1` goes back), by source. */
    sourceEntries: Map<string, OriginalIds>;
}

/** Every source a citation names (what pushCitation writes): of a person, a fact, an event, a couple. */
function citedSourceIds(data: StromData): Set<string> {
    const out = new Set<string>();
    const add = (ids: readonly string[] | undefined): void => { for (const id of ids ?? []) out.add(id); };
    for (const p of Object.values(data.persons) as Person[]) {
        if (!p) continue;
        add(p.sourceIds); add(p.birthSourceIds); add(p.deathSourceIds);
        for (const ev of p.events ?? []) add(ev.sourceIds);
    }
    for (const ps of Object.values(data.partnerships) as Partnership[]) {
        if (!ps) continue;
        add(ps.sourceIds); add(ps.divorceSourceIds);
        for (const ev of ps.events ?? []) add(ev.sourceIds);
    }
    return out;
}

/** The lines its citation had in one of the `imports` (see CITE_TAG), levels from 1 under the citation. */
const citedLinesOf = (s: Source | undefined, imports: ReadonlySet<string>): string[] =>
    (imports.size ? s?.gedcomExtra ?? [] : []).filter(e => imports.has(e.from)).map(e => citeLines(e.lines)).find(l => l.length) ?? [];

/** The entry's note without the one its citation gave it (spec 214); null: none came from it, or it was changed since. */
const noteOfRecord = (s: Source, imports: ReadonlySet<string>): string | null =>
    noteWithoutCite(s.note, citeNoteText(citedLinesOf(s, imports)));

/** What a source record says itself, apart from the page and the entry's date (the citation's). */
const sameSourceRecord = (a: Source, b: Source, note: (s: Source) => string): boolean =>
    a.title === b.title && (a.repository ?? '') === (b.repository ?? '') && (a.url ?? '') === (b.url ?? '')
    && note(a) === note(b) && (!a.transcript || !b.transcript || a.transcript === b.transcript);

/**
 * The records' ids of "Back to {prog}" (spec 066 K3.2). A record's entry is
 * that of the import the file goes back to, else of the latest other import
 * from the same program. Its xref is used when it has GEDCOM's form and no
 * other record claims it as strongly: an entry of the import itself before
 * one of an older file; two equal claims both give it up (they go as REFN).
 * Xrefs are compared without regard to case (some programs read them so).
 * No generated xref takes one of them, used or not: the program would take
 * that record for the one it once named so.
 */
function backToXrefs(data: StromData, backTo: string | undefined): BackXrefs {
    const out: BackXrefs = {
        program: '', persons: new Map(), families: new Map(), personEntries: new Map(), familyEntries: new Map(), reserved: new Set(),
        imports: new Set(), sourceGroups: new Map(), sources: new Map(), sourceEntries: new Map(),
    };
    const rec = backTo ? data.imports?.find(r => r.id === backTo) : undefined;
    if (!rec) return out;
    out.program = importProgramName(rec);
    const same = (data.imports ?? []).filter(r => importProgramName(r) === out.program).map(r => r.id);
    out.imports = new Set(same);
    // 0 for the import itself, then the later files before the earlier ones.
    const rank = (from: string): number => (from === rec.id ? 0 : same.length - same.indexOf(from));
    const pick = (holder: { originalIds?: OriginalIds[] }): OriginalIds | undefined => {
        let best: OriginalIds | undefined;
        for (const e of holder.originalIds ?? []) {
            if (!same.includes(e.from)) continue;
            if (!best || rank(e.from) < rank(best.from)) best = e;
        }
        return best;
    };
    const claims = new Map<string, { rank: number; n: number; assign: () => void }>();
    const claim = (xref: string | undefined, r: number, assign: () => void): void => {
        if (!xref || !isSafeXref(xref) || xref.toUpperCase() === 'SUBM1') return;
        const key = xref.toUpperCase();
        const have = claims.get(key);
        if (!have || r < have.rank) claims.set(key, { rank: r, n: 1, assign });
        else if (r === have.rank) have.n++;
    };
    const filesOf = mediaCounter(data);
    for (const [id, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        if (!person || standsInOnly(data, id, filesOf)) continue;
        const entry = pick(person);
        if (!entry) continue;
        out.personEntries.set(id, entry);
        claim(entry.xref, rank(entry.from), () => out.persons.set(id, entry.xref!));
    }
    for (const [id, ps] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        if (!ps) continue;
        const entry = pick(ps);
        if (!entry) continue;
        out.familyEntries.set(id, entry);
        claim(entry.xref, rank(entry.from), () => out.families.set(id, entry.xref!));
    }
    // The sources one record became, cited somewhere: one group per record
    // while they say the same of it (a title edited here makes a record of its own).
    const cited = citedSourceIds(data);
    // (Each without its citation's note: that one goes back under the citation.)
    const recordNote = (s: Source): string => noteOfRecord(s, out.imports) ?? s.note ?? '';
    const groups = new Map<string, Source[][]>();
    for (const src of Object.values(data.sources ?? {}) as Source[]) {
        if (!src) continue;
        const entry = pick(src);
        if (entry) out.sourceEntries.set(src.id, entry);
        if (!entry?.xref) continue;
        out.reserved.add(entry.xref.toUpperCase());
        if (!cited.has(src.id)) continue;
        const key = entry.xref.toUpperCase();
        const list = groups.get(key) ?? [];
        groups.set(key, list);
        const group = list.find(g => g.every(m => sameSourceRecord(m, src, recordNote)));
        if (group) group.push(src);
        else list.push([src]);
    }
    for (const list of groups.values()) {
        for (const [i, group] of list.entries()) {
            const head = group[0].id;
            for (const m of group) out.sourceGroups.set(m.id, head);
            // The record's xref: the first group's (the others are records of their own now).
            if (i === 0) {
                const entry = pick(group[0])!;
                claim(entry.xref, rank(entry.from), () => out.sources.set(head, entry.xref!));
            }
        }
    }
    // A record cited nowhere keeps its xref too, while no cited record has it.
    for (const src of Object.values(data.sources ?? {}) as Source[]) {
        if (!src || cited.has(src.id)) continue;
        const entry = out.sourceEntries.get(src.id);
        if (!entry?.xref || groups.has(entry.xref.toUpperCase())) continue;
        claim(entry.xref, rank(entry.from), () => out.sources.set(src.id, entry.xref!));
    }
    for (const [key, c] of claims) {
        out.reserved.add(key);
        if (c.n === 1) c.assign();
    }
    return out;
}

/**
 * How many source records "Back to {prog}" writes (`backTo`: the import the
 * file goes back to). The sources one record of that program's file became
 * (one per page cited, see the import) go back as that one record, so a
 * register cited at 81 pages is one source there, not 81 (spec 066 K3.1).
 */
export function backSourceRecordCount(data: StromData, backTo: string | undefined): number {
    const groups = backToXrefs(data, backTo).sourceGroups;
    return Object.keys(data.sources ?? {}).filter(id => {
        const head = groups.get(id);
        return !head || head === id;
    }).length;
}

/**
 * The research header with only the deleted sources the file really lacks
 * (spec 117 §4): one still in the tree under its research id (S42 = S0042),
 * e.g. brought back by Undo or by a merge, is not said deleted. Likewise the
 * people merged into another one (mergedInFile).
 */
function researchHeaderIn(research: ResearchHeaderInfo | undefined, data: StromData): ResearchHeaderInfo | undefined {
    const merged = research?.merged?.length ? mergedInFile(research.merged, data) : undefined;
    if (research && merged) research = { ...research, merged };
    if (!research?.deletedSources?.length) return research;
    const num = (ref: unknown) => typeof ref === 'string' && /^S\d{1,9}$/i.test(ref.trim()) ? String(Number(ref.trim().slice(1))) : '';
    const present = new Set(Object.values(data.sources ?? {}).map(s => num(s.refn)).filter(Boolean));
    return { ...research, deletedSources: research.deletedSources.filter(id => num(id) && !present.has(num(id))) };
}

export function exportToGedcom(data: StromData, treeName?: string, options: GedcomExportOptions = {}): GedcomExportResult {
    return runToEnd(exportToGedcomSteps(data, treeName, options));
}

/** exportToGedcom in steps (src/steps.ts), the same text: a tree of tens of thousands of people is written without holding the page. The data must not change meanwhile. */
export function* exportToGedcomSteps(data: StromData, treeName?: string, options: GedcomExportOptions = {}): Generator<void, GedcomExportResult, void> {
    // Before the content options: a family link stays even without the notes.
    const alsoChild = alsoChildLinks(data);
    if (options.content) data = yield* applyContentOptionsSteps(data, options.content);
    const writeReadings = options.readings !== false;
    const lines: string[] = [];

    // Create ID mappings (PersonId -> @I1@, PartnershipId -> @F1@)
    const personIdMap = new Map<PersonId, string>();
    const partnershipIdMap = new Map<PartnershipId, string>();

    // "Back to {prog}" (spec 066 K3.2): the records from that program's files
    // keep their xref where it is safe; every other xref is made around them.
    const back = backToXrefs(data, options.backTo);
    const writeContacts = options.contacts ?? !options.research;
    const sayDeaths = options.sayDeaths ?? !options.research;
    // The app's own records (spec 168 U3): never in a protected output or "Back to {prog}" (O4).
    const appRecords = !!options.appRecords && !options.privacy && !options.backTo;
    const noErrMarks = !!options.noErrMarks && !options.privacy && !options.backTo;
    /** The tree's ids as the file's xrefs inside the app's records' JSON (src/ged-lists.ts). */
    const refsOut: GedcomRefsOut = {
        person: id => personIdMap.get(id as PersonId),
        family: id => partnershipIdMap.get(id as PartnershipId),
        isTreeId: id => Object.prototype.hasOwnProperty.call(data.persons, id) || Object.prototype.hasOwnProperty.call(data.partnerships, id),
    };
    /** The hash of a file's working copy as this file writes it; undefined for an original alone. */
    const workingShaOf = (att: Attachment): string | undefined => (att.originalOnly ? undefined
        : (options.mediaRef ? normalizeSha256(options.mediaRef.dataSha(att.dataUrl)) : null) ?? workingCopySha(att.dataUrl));
    /** A crop's source in the file: the original's hash, else the working copy's, or the couple's xref; null when none. */
    const cropSourceOf = (src: PortraitSource): { sha?: string; dataSha?: string; family?: string } | null => {
        if (src.partnershipId) {
            const family = partnershipIdMap.get(src.partnershipId);
            return family ? { family } : null;
        }
        const att = src.attachmentId ? data.media?.[src.attachmentId] : undefined;
        if (!att) return null;
        const sha = normalizeSha256(att.original?.sha256);
        if (sha) return { sha };
        if (att.originalOnly) return null;
        const dataSha = workingShaOf(att);
        return dataSha ? { dataSha } : null;
    };
    /** A person or a family of that program's files ("Back to {prog}"). */
    const isBackRecord = (holder: FactHolder): boolean =>
        (!!holder.importId && back.imports.has(holder.importId)) || (holder.originalIds ?? []).some(e => back.imports.has(e.from));
    /** Xrefs in use, without the @ signs (people, families, sources, repositories and the submitter share them). */
    const taken = new Set<string>(['SUBM1', ...back.reserved]);
    const counters: Record<string, number> = { I: 1, F: 1, S: 1, R: 1, M: 1, H: 1, L: 1, V: 1, N: 1 };
    /** The next free `@{prefix}n@`. */
    const freshXref = (prefix: 'I' | 'F' | 'S' | 'R' | 'M' | 'H' | 'L' | 'V' | 'N'): string => {
        let n = counters[prefix];
        while (taken.has(`${prefix}${n}`)) n++;
        counters[prefix] = n + 1;
        taken.add(`${prefix}${n}`);
        return `@${prefix}${n}@`;
    };

    // "Back to {prog}": the couple's other records of that program's file
    // (JOINED_TAG), written beside the couple's own; each keeps its xref
    // while no other record has it (once, when two imports kept the same).
    const joined = new Map<PartnershipId, JoinedBack[]>();
    if (back.imports.size > 0) {
        const seen = new Set<string>();
        for (const [id, ps] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
            for (const entry of ps?.gedcomExtra ?? []) {
                if (!back.imports.has(entry.from)) continue;
                for (const record of joinedRecords(entry.lines)) {
                    const key = `${id}\n${record.xref}\n${record.lines.join('\n')}\n${record.text}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const free = isSafeXref(record.xref) && !taken.has(record.xref.toUpperCase());
                    if (free) taken.add(record.xref.toUpperCase());
                    const list = joined.get(id) ?? [];
                    joined.set(id, list);
                    list.push({ xref: free ? `@${record.xref}@` : '', own: record.xref, from: entry.from, record, children: [], sources: [], divorceSources: [], events: [], witnesses: [] });
                }
            }
        }
    }
    // What the couple has of each such record goes back with it, not with the
    // first one: its children (by their xref in the file), the sources of its
    // citations (by the record's xref and the page; also in the first record
    // when that cited the page too) and its events (by what they say).
    /** `${partnershipId}\n${childId}` of a child only another record of the couple has. */
    const childElsewhere = new Set<string>();
    /** Sources and events of a couple that go only with its other records. */
    const sourcesElsewhere = new Map<PartnershipId, Set<string>>();
    const divorceSourcesElsewhere = new Map<PartnershipId, Set<string>>();
    const eventsElsewhere = new Set<CoupleEvent>();
    /** Wedding witnesses of a couple that go only with its other records. */
    const witnessesElsewhere = new Set<EventParticipant>();
    for (const [id, list] of joined) {
        const ps = data.partnerships[id];
        const xrefIs = (holder: { originalIds?: OriginalIds[] } | undefined, xref: string): boolean =>
            (holder?.originalIds ?? []).some(e => back.imports.has(e.from) && (e.xref ?? '').toUpperCase() === xref.toUpperCase());
        const takenEvents = new Set<CoupleEvent>();
        for (const j of list) {
            for (const { xref, also } of j.record.children) {
                const child = ps.childIds.find(c => !j.children.includes(c) && xrefIs(data.persons[c], xref));
                if (!child) continue;
                j.children.push(child);
                // A child the first record names too stays there as well.
                if (!also) childElsewhere.add(`${id}\n${child}`);
            }
            for (const cite of j.record.sources) {
                const [cited, taken, elsewhere] = cite.divorce
                    ? [ps.divorceSourceIds, j.divorceSources, divorceSourcesElsewhere] : [ps.sourceIds, j.sources, sourcesElsewhere];
                const sid = (cited ?? []).find(s => !taken.includes(s) && xrefIs(data.sources?.[s], cite.xref)
                    && (data.sources?.[s]?.reference ?? '').trim() === cite.page);
                if (!sid) continue;
                taken.push(sid);
                if (!cite.also) (elsewhere.get(id) ?? elsewhere.set(id, new Set()).get(id)!).add(sid);
            }
            for (const key of j.record.events) {
                const ev = (ps.events ?? []).find(e => !takenEvents.has(e) && joinedEventKey(e) === key);
                if (!ev) continue;
                takenEvents.add(ev);
                eventsElsewhere.add(ev);
                j.events.push(ev);
            }
            // Its wedding's witnesses, while it wrote that wedding: by their record's xref, or by the name.
            const married = j.record.lines.some(l => l === '1 MARR' || l.startsWith('1 MARR '));
            for (const w of married ? j.record.witnesses : []) {
                const part = (ps.participants ?? []).find(p => !j.witnesses.includes(p) && (w.xref
                    ? !!p.personId && xrefIs(data.persons[p.personId], w.xref)
                    : !p.personId && (p.name ?? '').replace(/[\r\n]+/g, ' ').trim() === w.name));
                if (!part) continue;
                j.witnesses.push(part);
                if (!w.also) witnessesElsewhere.add(part);
            }
        }
    }

    // Map all persons to GEDCOM IDs — but a "?" stand-in that only marks the
    // unknown other parent of a family with children: no record of its own
    // (other programs would show a nameless spouse). The family keeps the known
    // parent and the children; a one-parent family reads back as the stand-in.
    const filesOf = mediaCounter(data);
    for (const personId of Object.keys(data.persons) as PersonId[]) {
        if (standsInOnly(data, personId, filesOf)) continue;
        const own = back.persons.get(personId);
        personIdMap.set(personId, own ? `@${own}@` : freshXref('I'));
    }

    /** Copies of each shared event in this file (a share needs two to be written). */
    const shareCounts = new Map<string, number>();
    for (const [shareId, copies] of allShareCopies(data)) {
        shareCounts.set(shareId, copies.filter(c => personIdMap.has(c.personId)).length);
    }

    // Map all partnerships to GEDCOM IDs
    for (const partnershipId of Object.keys(data.partnerships) as PartnershipId[]) {
        const own = back.families.get(partnershipId);
        partnershipIdMap.set(partnershipId, own ? `@${own}@` : freshXref('F'));
    }
    for (const list of joined.values()) for (const record of list) if (!record.xref) record.xref = freshXref('F');

    // The other families a person is also a child of (alsoChildLinks): both
    // ends written, the child's FAMC and the family's CHIL.
    const alsoChildOf = new Map<PersonId, AlsoChildOf[]>();
    const alsoChildren = new Map<PartnershipId, PersonId[]>();
    for (const [personId, links] of alsoChild) {
        if (!personIdMap.has(personId)) continue;
        const written = links.filter(l => partnershipIdMap.has(l.partnershipId)
            && !data.partnerships[l.partnershipId]?.childIds.includes(personId));
        if (!written.length) continue;
        alsoChildOf.set(personId, written);
        for (const l of written) {
            const list = alsoChildren.get(l.partnershipId);
            if (list) list.push(personId); else alsoChildren.set(l.partnershipId, [personId]);
        }
    }

    // Parent links outside any partnership (a parent added alone, the other
    // parent deleted, a couple taken apart): GEDCOM knows parents only through
    // a family, so they get a family of their own — one per set of such
    // parents, marked _STROM_NO_COUPLE so Strom reads them back without
    // making a couple (or a "?" partner) of them. Left out, the link was lost.
    const looseFamilies: { gedcomId: string; parentIds: PersonId[]; childIds: PersonId[] }[] = [];
    const looseFamiliesOf = new Map<PersonId, string[]>();
    {
        const byParents = new Map<string, { gedcomId: string; parentIds: PersonId[]; childIds: PersonId[] }>();
        const covered = new Set<string>();
        for (const u of Object.values(data.partnerships) as Partnership[]) {
            for (const cid of u.childIds) covered.add(`${cid}|${u.person1Id}`).add(`${cid}|${u.person2Id}`);
        }
        for (const [childId, child] of Object.entries(data.persons) as [PersonId, Person][]) {
            const loose = child.parentIds.filter(pid => personIdMap.has(pid) && !covered.has(`${childId}|${pid}`));
            if (loose.length === 0) continue;
            // One parent alone: a family per child (two such children need not share the other parent).
            const key = [...loose].sort().join('|') + (loose.length === 1 ? `|${childId}` : '');
            let family = byParents.get(key);
            if (!family) {
                family = { gedcomId: freshXref('F'), parentIds: loose, childIds: [] };
                byParents.set(key, family);
                looseFamilies.push(family);
                for (const pid of loose) {
                    const list = looseFamiliesOf.get(pid) ?? [];
                    list.push(family.gedcomId);
                    looseFamiliesOf.set(pid, list);
                }
            }
            family.childIds.push(childId);
            const list = looseFamiliesOf.get(childId) ?? [];
            list.push(family.gedcomId);
            looseFamiliesOf.set(childId, list);
        }
    }

    // Map all sources to GEDCOM IDs (@S1@ ...). "Back to {prog}": the sources
    // one record became share its xref (its own where it is safe).
    const sourceIdMap = new Map<string, string>();
    // A page of a research's record (a source the import made for another
    // place cited in it, spec 095): to the research, a citation of that record
    // with the page's own PAGE, never a record of its own — a second record
    // with the record's REFN reads there as a foreign source, and one without
    // as a new source the fact did not cite.
    const recordPages = options.research ? recordPagesOf(data.sources) : new Map<string, string>();
    for (const [page, record] of recordPages) {
        if (back.sourceGroups.has(page) || back.sourceGroups.has(record)) recordPages.delete(page);
    }
    for (const sourceId of Object.keys(data.sources ?? {})) {
        if (recordPages.has(sourceId)) continue;
        const head = back.sourceGroups.get(sourceId);
        if (head && head !== sourceId) continue;
        const own = back.sources.get(sourceId);
        sourceIdMap.set(sourceId, own ? `@${own}@` : freshXref('S'));
    }
    for (const [sourceId, head] of back.sourceGroups) {
        if (head !== sourceId && sourceIdMap.has(head)) sourceIdMap.set(sourceId, sourceIdMap.get(head)!);
    }
    for (const [page, record] of recordPages) {
        const xref = sourceIdMap.get(record);
        if (xref) sourceIdMap.set(page, xref);
    }
    /** The members of each group, by its first member. */
    const groupMembers = new Map<string, Source[]>();
    for (const [sourceId, head] of back.sourceGroups) {
        const src = data.sources?.[sourceId];
        if (!src) continue;
        const list = groupMembers.get(head) ?? [];
        list.push(src);
        groupMembers.set(head, list);
    }
    // Unique repository names -> @Rx@ records (standard 5.5.1 structure).
    const repoIdMap = new Map<string, string>();
    for (const source of Object.values(data.sources ?? {})) {
        if (source.repository && !repoIdMap.has(source.repository)) {
            repoIdMap.set(source.repository, freshXref('R'));
        }
    }
    /**
     * "Back to {prog}": what the citation said that Strom does not read
     * (DATA > TEXT, EVEN > ROLE, see CITE_TAG) and its note and pictures, as
     * written, at levels from 1 under the citation; split into its DATA's
     * lines and the rest. A note changed in the app goes with the record.
     */
    const keptCiteLines = (src: Source | undefined): { data: string[]; rest: string[] } => {
        const out = { data: [] as string[], rest: [] as string[] };
        const cite = citedLinesOf(src, back.imports);
        let inData = false;
        for (const line of src && noteOfRecord(src, back.imports) === null ? withoutCiteNotes(cite) : cite) {
            const level = Number(line.split(' ', 1)[0]);
            if (level === 1) { inData = line === '1 DATA'; if (inData) continue; }
            (inData ? out.data : out.rest).push(line);
        }
        return out;
    };
    /**
     * Citation emitter: the source reference belongs on the citation as PAGE.
     * `cited`: the list it is in, whose own QUAY of a citation wins over the
     * source's (spec 077); without one the source's, as before.
     */
    const pushCitation = (level: number, srcId: string, cited?: { holder: CitationHolder; field: string }, main = false): void => {
        const ref = sourceIdMap.get(srcId);
        if (!ref) return;
        lines.push(`${level} SOUR ${ref}`);
        const src = data.sources?.[srcId];
        const kept = keptCiteLines(src);
        const at = (line: string): string => line.replace(/^\d+/, n => String(Number(n) + level));
        const page = src ? composePage(src) : undefined;
        if (page) pushLongValue(lines, level + 1, 'PAGE', page);
        // The entry recording date lives on the citation in 5.5.1 (DATA > DATE).
        const recorded = formatGedcomDate(src?.recordDate);
        if (recorded || kept.data.length) {
            lines.push(`${level + 1} DATA`);
            if (recorded) lines.push(`${level + 2} DATE ${recorded}`);
            lines.push(...kept.data.map(at));
        }
        const quay = cited ? citationQuality(cited.holder, cited.field, srcId, data.sources) : src?.quality;
        // (The 0 the import gave a citation without one stays Strom's.)
        const importsZero = quay === 0 && (src?.gedcomExtra ?? []).some(e => back.imports.has(e.from) && citeGaveNoQuay(e.lines));
        if (quay !== undefined && !importsZero) lines.push(`${level + 1} QUAY ${quay}`);
        if (main) lines.push(`${level + 1} _STROM_MAIN Y`);
        lines.push(...kept.rest.map(at));
    };
    const citeNumbers = sourceNumbers(data.sources);
    const citeFileOrder = options.citationFileOrder === true;
    const writeMain = options.citationMain !== false && !options.backTo;
    /**
     * The citations of one list (spec 095): in the order of K1.1, or the
     * list's own with the main citation first (citationFileOrder); `only`:
     * just those of them (the part one record of the couple has). The fact's
     * main citation carries `_STROM_MAIN Y` under a fact (level 2) with two
     * citations or more written; `markMain` false: a list written under
     * another fact's tag (a divorce's citations with the wedding's), whose
     * mark would read back as that fact's.
     */
    const pushCitations = (level: number, ref: CitationRef, only?: readonly string[], markMain = true): void => {
        const info = citationFact(data, ref);
        if (!info) return;
        const keep = only ? new Set(only) : null;
        const ids = orderedCitations(data, info.holder, info.field, info.fact, { fileOrder: citeFileOrder, numbers: citeNumbers })
            .filter(id => (!keep || keep.has(id)) && sourceIdMap.has(id));
        const main = markMain && writeMain && level >= 2 && info.isFact && ids.length >= 2
            ? citationMainOf(info.holder as CitationHolder & Partial<Record<string, string[]>>, info.field) : undefined;
        for (const id of ids) pushCitation(level, id, { holder: info.holder, field: info.field }, id === main);
    };

    // Get current date for header
    const now = new Date();
    const headerDate = `${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`;

    // ==================== HEADER ====================
    yield;
    lines.push('0 HEAD');
    lines.push('1 SOUR STROM');
    // The app's version (older apps wrote a fixed "1.0"): a reader knows what the
    // file means by it ("? /Unknown/" is no surname only from an app before 3.10.0-beta.7).
    lines.push(`2 VERS ${APP_VERSION}`);
    lines.push('2 NAME Strom Family Tree');
    lines.push('1 DEST ANSTFILE');
    lines.push(`1 DATE ${headerDate}`);
    lines.push('1 SUBM @SUBM1@');
    lines.push('1 GEDC');
    lines.push('2 VERS 5.5.1');
    lines.push('2 FORM LINEAGE-LINKED');
    lines.push('1 CHAR UTF-8');
    if (options.privacy) lines.push(...privacyHeaderLines(options.privacy));
    else {
        const research = researchHeaderIn(options.research, data);
        lines.push(...researchHeaderLines(research));
        // What the file speaks of, for the research to tell "taken off" from "never sent" (never of a shortened file).
        if (research && !options.content && !options.backTo) {
            const said = sentFieldGroups({ contact: writeContacts, titles: options.titles !== 'none', 'source.fields': options.sourceFields !== false,
                'citation.main': options.citationMain !== false, 'media.date': !!options.mediaDates, houses: true, 'place.map': true });
            if (said) lines.push(said);
        }
    }
    lines.push(STROM_SEX_U_LINE);
    // The app's own records the file carries whole (spec 168 U3): a reader merges them item by item.
    if (appRecords) {
        lines.push(`1 ${LISTS_MARK} Y`);
        for (const d of data.personListsDropped ?? []) lines.push(`2 _DROP ${d}`);
        lines.push(`1 ${VIEWS_MARK} Y`, `1 ${CROPS_MARK} Y`);
    }
    if (noErrMarks) lines.push(`1 ${NOTERRS_MARK} Y`);

    // The files the tree's facts came from (spec 066): one record per loaded
    // file, named by its id under every record and fact still as it gave it.
    const knownImports = new Set<string>();
    for (const rec of data.imports ?? []) {
        knownImports.add(rec.id);
        lines.push(`1 ${IMPORT_TAG} ${rec.id}`);
        if (rec.program) pushWrapped(lines, 2, 'SOUR', rec.program);
        if (rec.version) pushWrapped(lines, 2, 'VERS', rec.version);
        if (rec.fileDate) pushWrapped(lines, 2, 'DATE', rec.fileDate);
        lines.push(`2 _AT ${rec.at}`);
        if (rec.file) pushWrapped(lines, 2, 'FILE', rec.file);
        if (rec.sha) lines.push(`2 _SHA ${rec.sha}`);
    }
    /** `n _STROM_IMPORT Ix` of a record from a known import. */
    const pushRecordImport = (importId: string | undefined): void => {
        if (importId && knownImports.has(importId)) lines.push(`1 ${IMPORT_TAG} ${importId}`);
    };
    /**
     * A person's or a family's imports (spec 066 K3.2): `1 _STROM_IMPORT Ix`
     * of the import it came from, with its ids there (`2 _XREF`, `2 _UID`…);
     * the ids of each import it did not come from under `1 _STROM_XID Iy`
     * (no origin: a person entered by hand stays the person's). "Back to
     * {prog}" adds that program's ids as level-1 lines, and the original xref
     * the file could not use as a REFN.
     */
    const pushHolderOrigin = (holder: FactHolder, xref: string, backEntry: OriginalIds | undefined): void => {
        const entries = (holder.originalIds ?? []).filter(e => knownImports.has(e.from));
        const first = holder.importId && knownImports.has(holder.importId) ? holder.importId : undefined;
        if (first) {
            lines.push(`1 ${IMPORT_TAG} ${first}`);
            const entry = entries.find(e => e.from === first);
            if (entry) pushOriginalIdLines(lines, 2, entry, true);
        }
        for (const entry of entries) {
            if (entry.from === first) continue;
            lines.push(`1 ${XID_TAG} ${entry.from}`);
            pushOriginalIdLines(lines, 2, entry, true);
        }
        if (!backEntry) return;
        pushOriginalIdLines(lines, 1, backEntry, false);
        if (backEntry.xref && `@${backEntry.xref}@` !== xref) {
            pushWrapped(lines, 1, 'REFN', backEntry.xref);
            pushWrapped(lines, 2, 'TYPE', `${back.program} xref`);
        }
    };
    /**
     * "Back to {prog}" (spec 066 G8): the program's own level-1 tags the
     * record had in its files, at the end of the record exactly as they were
     * written (the same block from two of its files once). Never in another
     * export: not in Strom's own file, not to the research.
     */
    const pushGedcomExtra = (holder: ExtraHolder): void => {
        if (back.imports.size === 0 || !holder.gedcomExtra) return;
        const written = new Set<string>();
        for (const entry of holder.gedcomExtra) {
            if (!back.imports.has(entry.from)) continue;
            // (A citation's own lines go under the citation, see pushCitation;
            // a structure that became lines of the note goes in their place, see notedOf.)
            const entryLines = withoutNotedLines(withoutCiteLines(entry.lines));
            let block: string[] = [];
            const flush = (): void => {
                const key = block.join('\n');
                if (block.length > 0 && !written.has(key)) { written.add(key); lines.push(...block); }
                block = [];
            };
            for (const line of entryLines) {
                if (line.startsWith('1 ')) flush();
                block.push(line);
            }
            flush();
        }
    };
    /**
     * "Back to {prog}": the structures of its file the import wrote into the
     * record's note (NOTED_TAG), each while the note still has its lines, and
     * the note without them. Every other export writes the note as it is.
     */
    const notedOf = (holder: ExtraHolder, note: string | undefined, keep: (st: NotedStructure) => boolean = () => true): { note: string | undefined; structures: NotedStructure[] } => {
        if (back.imports.size === 0 || !holder.gedcomExtra) return { note, structures: [] };
        const seen = new Set<string>();
        // (The page sources of one record each keep the record's structures: once.)
        const structures = holder.gedcomExtra.filter(e => back.imports.has(e.from)).flatMap(e => notedStructures(e.lines))
            .filter(st => !seen.has(st.lines.join('\n')) && !!seen.add(st.lines.join('\n')) && keep(st));
        return notedBack(note, structures);
    };
    /** Those structures of one fact (`1 BIRT` …), and the rest. */
    const notedFact = (structures: NotedStructure[], tag: string): NotedStructure[] =>
        structures.filter(st => st.lines[0] === `1 ${tag}` || st.lines[0].startsWith(`1 ${tag} `));
    /** A structure's lines under the fact Strom writes, or the whole structure where it writes none. */
    const pushNoted = (structures: NotedStructure[], under: boolean): void => {
        for (const st of structures) lines.push(...(under ? st.lines.slice(1) : st.lines));
    };
    /**
     * A fact's DATE the date field could not hold whole ("1815/1816", "10 JAN",
     * another calendar), as the file wrote it with the lines under it, and the
     * fact's other noted lines. It goes in place of the field's DATE while the
     * field is empty or still has the date the import read from it; a date
     * changed in the app wins.
     */
    const notedDate = (structures: NotedStructure[], holder: FactHolder, key: string, value: string | undefined): { date: string[]; rest: NotedStructure[] } => {
        let date: string[] = [];
        const rest: NotedStructure[] = [];
        for (const st of structures) {
            const at = st.lines.findIndex(l => l === '2 DATE' || l.startsWith('2 DATE '));
            if (at < 0 || date.length) { rest.push(st); continue; }
            let end = at + 1;
            while (end < st.lines.length && !/^[0-2] /.test(st.lines[end])) end++;
            date = st.lines.slice(at, end);
            const left = [...st.lines.slice(0, at), ...st.lines.slice(end)];
            if (left.length > 1) rest.push({ texts: st.texts, lines: left });
        }
        const kept = !value || importedValueOf(holder, key)?.value === value;
        return { date: kept ? date : [], rest };
    };
    /** A stored date that is only words ("po wojnie"), where the file says them (GedcomExportOptions.sayDeaths); else ''. */
    const dateWords = (value: string | undefined): string =>
        sayDeaths && value && !parseFlexDate(value) ? value.trim() : '';
    /** The DATE of a fact or an event: a GEDCOM date, or the words as a date phrase under their mark. */
    const pushDate = (value: string | undefined, asWritten?: Record<string, string>, mark = STROM_DATE_TAG): void => {
        const words = dateWords(value);
        if (words) {
            lines.push(`2 ${mark} TEXT`);
            pushWrapped(lines, 2, 'DATE', `(${words})`);
            return;
        }
        const date = formatGedcomDate(value, asWritten);
        if (date) lines.push(`2 DATE ${date}`);
    };
    /**
     * "Back to {prog}": a divorce with no date or place under it is said
     * with Y (`1 DIV Y`), as GEDCOM asks of such an event. A bare
     * wedding stays `1 MARR`: a couple entered as married writes it so.
     */
    const sayOccurred = (at: number): void => {
        if (back.imports.size === 0 || lines[at] !== '1 DIV') return;
        if (lines.slice(at + 1).some(l => /^2 (DATE|PLAC)\b/.test(l))) return;
        lines[at] += ' Y';
    };
    /**
     * The `2 _STROM_IMPORT` lines of a fact: only for parts whose value is
     * still the file's. A fact a person confirmed (spec 065, here or in the
     * research) is that person's: none (spec 066, 1127).
     */
    const pushFactImport = (holder: FactHolder, fact: string): void => {
        if (factVerifyInfo(holder, fact).confirmed) return;
        for (const tag of factImportTags(holder, fact)) {
            if (knownImports.has(tag.split(' ')[0])) lines.push(`2 ${IMPORT_TAG} ${tag}`);
        }
    };
    /** `2 _STROM_CONFIRMED` under the facts (see GedcomExportOptions.confirmations). */
    const writeConfirmations = options.confirmations !== false && !options.backTo;
    /**
     * The research's origin of a fact under it (`2 _STROM_ORIGIN`, `2 _STROM_WAS`),
     * file exports only; and its confirmation (`2 _STROM_CONFIRMED`).
     */
    const pushFactOrigin = (holder: FactHolder, fact: string): void => {
        if (options.researchNote && NOTE_FACT(fact)) {
            const src = researchNoteSource(data, holder, fact);
            if (src) pushNote(lines, 2, options.researchNote(src));
        }
        const confirmed = writeConfirmations ? factVerifyInfo(holder, fact).confirmed : undefined;
        if (confirmed) lines.push(`2 ${CONFIRMED_TAG} ${confirmed}`);
        // The fact's id in the research goes back with it (spec 065): the
        // research takes a confirmation back only from a fact that carries it,
        // one whose state the app saw (a copy from an older app has none).
        // Only to the research: the id is that research's own.
        const eid = writeConfirmations && options.research ? factResearchEid(holder, fact) : null;
        if (eid) lines.push(`2 ${EID_TAG} ${eid}`);
        const o = options.origins ? holder.researchOrigins?.[fact] : undefined;
        if (!o) return;
        if (o.kind && fact !== 'sex') lines.push(`2 _STROM_ORIGIN ${researchOriginValue(o)}`);
        pushResearchWas(lines, 2, o.was);
    };
    /** The import of a child's link to the given parents (all of them from it), or none. */
    const childLinkImport = (childId: PersonId, parentIds: readonly PersonId[]): string | undefined => {
        const marks = data.persons[childId]?.importedParents;
        if (!marks || parentIds.length === 0) return undefined;
        const ids = parentIds.map(pid => marks[pid]);
        return ids.every(id => !!id && knownImports.has(id)) ? ids[0] : undefined;
    };

    // Surname-variant groups: no GEDCOM structure fits "these spellings mean one
    // family", so they ride in a header NOTE (standard, kept by every reader).
    // The marker line lets our own importer read them back; the group lines are
    // human-readable on their own.
    // The file for the research carries both markers always, an empty one
    // meaning "none" (the research takes a missing marker as "nothing said");
    // a plain export only a list that has something in it.
    const surnameGroups = (data.surnameVariants ?? []).filter(g => g.length >= 2);
    const rejectedGroups = (data.surnameRejections ?? []).map(r => r.forms).filter(g => g.length >= 2);
    for (const [marker, groups] of [[SURNAME_GROUPS_MARKER, surnameGroups], [SURNAME_REJECTIONS_MARKER, rejectedGroups]] as const) {
        if (groups.length === 0 && !options.research) continue;
        lines.push(`1 NOTE ${marker}`);
        for (const group of groups) {
            pushWrapped(lines, 2, 'CONT', group.join(SURNAME_GROUP_SEP));
        }
    }

    // Lineage corrections (data v14): `1 _STROM_LINE FOUNDER|NOCARRY` under the
    // person. The header mark says the file speaks about them: always in the
    // file for the research (no tag = no correction), in a plain export only
    // when someone carries the tag.
    const { founders: lineFounders, notCarriers: lineNotCarriers, names: lineNames } = lineageOverridesOf(data);
    const lineTagOf = (id: PersonId): string | null =>
        lineFounders.has(id) ? 'FOUNDER' : lineNotCarriers.has(id) ? 'NOCARRY' : null;
    const anyLineTag = (Object.keys(data.persons) as PersonId[]).some(id => personIdMap.has(id) && lineTagOf(id));
    if (options.research || anyLineTag) lines.push(`1 ${STROM_LINES_TAG} Y`);
    // Names of lineages given by hand (spec 207), by a mark of their own: a
    // research that knows only the corrections does not give this one back,
    // and the tree then keeps its names. Without a name only from a tree that
    // has the word on them (lineNamesKnown): one loaded by an app that did not
    // read them would take back those given on another device.
    if ((options.research && data.lineNamesKnown) || [...lineNames.keys()].some(id => personIdMap.has(id))) lines.push(`1 ${STROM_LINE_NAMES_TAG} Y`);

    // ==================== SUBMITTER ====================
    lines.push('0 @SUBM1@ SUBM');
    pushWrapped(lines, 1, 'NAME', treeName || 'Strom User');

    // A multimedia link (1 OBJE): a person's portrait (marked) and
    // attachments, a couple's photo (spec 107). Data URLs are CONC-wrapped
    // to keep physical lines within the spec limit.
    // `prim`: the family's picture among the family's files (`2 _PRIM Y` / `N`, a research that keeps the app's files).
    const pushMedia = (file: string, title: string, kind: 'photo' | '', note?: string, srcId?: string, original?: MediaOriginal, fileMime?: string, date?: string, prim?: 'Y' | 'N'): void => {
        const srcRef = srcId ? sourceIdMap.get(srcId) : undefined;
        pushObje(lines, 1, { file, title, kind, note, srcRefs: srcRef ? [srcRef] : [], original, fileMime, date, prim });
    };
    /**
     * One OBJE written in place at `level`: FORM (with the file's kind as
     * `TYPE` under it, spec 102), TITL (the title, `_STROM_NAME` the file's
     * name beside it; without a title TITL is the name), the marks, NOTE, the
     * sources (`_SOUR`), the original's hash, FILE and the date.
     */
    const pushObje = (out: string[], level: number, m: ObjeWrite): void => {
        const l = level + 1;
        out.push(`${level} OBJE`);
        out.push(`${l} FORM ${objeForm(m)}`);
        if (m.type) out.push(`${l + 1} TYPE ${m.type}`);
        if (m.title) pushWrapped(out, l, 'TITL', m.title);
        if (m.name) pushWrapped(out, l, '_STROM_NAME', m.name);
        if (m.kind) out.push(`${l} _STROM_KIND ${m.kind}`);
        if (m.prim) out.push(`${l} _PRIM ${m.prim}`);
        pushObjeRest(out, l, m, true);
    };
    /** The pictures written by reference and with their data. */
    const mediaCounts: GedcomMediaCounts = { excerptsRef: 0, excerptsData: 0, filesRef: 0, filesData: 0 };
    /** The hash a file's data go by (GedcomExportOptions.mediaRef), else undefined: its data go. Counted either way. */
    const fileDataRef = (file: string): string | undefined => {
        if (!file.startsWith('data:') && !isPoolRef(file)) return undefined;
        const sha = options.mediaRef ? normalizeSha256(options.mediaRef.dataSha(file)) : null;
        if (sha) mediaCounts.filesRef++;
        else mediaCounts.filesData++;
        return sha ?? undefined;
    };
    /** FORM of a file: its data URL's type, else the type it names. */
    const objeForm = (m: ObjeWrite): string => {
        const mime = m.file.startsWith('data:') || isPoolRef(m.file) ? valueMime(m.file) : m.fileMime ?? '';
        return mime.includes('/') ? mime.split('/')[1] : 'jpeg';
    };
    /** NOTE, `_SOUR`, the original's hash, FILE (in place) and the date of an OBJE, at level `l`. */
    const pushObjeRest = (out: string[], l: number, m: ObjeWrite, withFile = false): void => {
        if (m.note) pushLongValue(out, l, 'NOTE', m.note);
        // The source this scan belongs to. 5.5.1 has no SOUR under a
        // multimedia link, hence the underscore tag.
        for (const ref of m.srcRefs) out.push(`${l} _SOUR ${ref}`);
        // The original behind the preview, by its hash: Strom Research holds it.
        const sha = normalizeSha256(m.original?.sha256);
        if (sha) {
            out.push(`${l} _STROM_SHA ${sha}`);
            const o = m.original?.orientation;
            if (o && o >= 2 && o <= 8) out.push(`${l} _STROM_ORIENT ${o}`);
        }
        if (withFile) {
            const dataRef = fileDataRef(m.file);
            if (dataRef) out.push(`${l} _STROM_DATA ${dataRef}`);
            else pushFile(out, l, m.file);
        }
        // The picture's date: back under its OBJE for the program it came from (spec 066 G8), and to a
        // research that keeps it (spec 108 §3).
        const day = (back.imports.size > 0 || options.mediaDates) && m.date ? mediaDateValue(m.date) : undefined;
        if (day) out.push(`${l} _DATE ${day}`);
    };

    // The tree's files (data v24, spec 102 §0) are written where they are:
    // at the person, under the birth, death or event, at the couple or its
    // event, at a source. Each place first takes a slot in the lines; once
    // all are written, a file of one place is an OBJE in place there (as
    // ever), a file of several places a media record (`0 @Mn@ OBJE`, after
    // the other records) and a link to it at each place.
    const mediaSlots: { att: Attachment; level: number; prim?: 'N'; at: 'person' | 'union' | 'source' }[] = [];
    const slotsOfMedia = new Map<string, number[]>();
    const pushMediaSlot = (att: Attachment, level: number, at: 'person' | 'union' | 'source', prim?: 'N'): void => {
        const i = mediaSlots.length;
        mediaSlots.push({ att, level, at, ...(prim ? { prim } : {}) });
        lines.push(`${MEDIA_SLOT}${i}`);
        const list = slotsOfMedia.get(att.id);
        if (list) list.push(i);
        else slotsOfMedia.set(att.id, [i]);
    };
    /** The places of the files written under a fact or an event (placeKey): not written there, a file goes to its owner. */
    const writtenMediaPlaces = new Set<string>();
    const mediaByPerson = personMediaIndex(data);
    const mediaByUnion = new Map<PartnershipId, Attachment[]>();
    for (const att of treeMedia(data)) {
        for (const uid of new Set(att.places.map(placePartnershipId).filter((id): id is PartnershipId => !!id))) {
            const list = mediaByUnion.get(uid);
            if (list) list.push(att);
            else mediaByUnion.set(uid, [att]);
        }
    }
    /** Slots for the files at a fact or an event (`place`) written right here. */
    const pushPlaceMedia = (holder: Attachment[] | undefined, place: MediaPlace, level: number, at: 'person' | 'union'): void => {
        const key = mediaPlaceKey(place);
        writtenMediaPlaces.add(key);
        for (const att of holder ?? []) if (att.places.some(p => mediaPlaceKey(p) === key)) pushMediaSlot(att, level, at);
    };
    /** At the owner itself: the files of its own place, and of its facts and events not written. */
    const atOwner = (place: MediaPlace, own: (p: MediaPlace) => boolean): boolean =>
        own(place) && (('personId' in place && !place.fact && !place.eventId) || ('partnershipId' in place && !place.eventId)
            || !writtenMediaPlaces.has(mediaPlaceKey(place)));

    // ==================== INDIVIDUALS ====================
    yield;
    // The couples a person is a child of, in the tree's order: looked up once, not for every person.
    const childIn = new Map<PersonId, [PartnershipId, Partnership][]>();
    for (const entry of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        for (const childId of new Set(entry[1].childIds)) {
            const list = childIn.get(childId);
            if (list) list.push(entry); else childIn.set(childId, [entry]);
        }
    }
    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        yield;
        const gedcomId = personIdMap.get(personId);
        if (!gedcomId) continue;

        lines.push(`0 ${gedcomId} INDI`);
        pushHolderOrigin(person, gedcomId, back.personEntries.get(personId));
        const links = alsoChildOf.get(personId);
        // A NAME the file wrote with a description for a given name ("Son //")
        // goes back as written while the name still reads so (describedNameHolds).
        const noted = notedOf(person, person.notes && links ? notesWithoutLinks(person.notes, links) : person.notes,
            st => !st.lines[0].startsWith('1 NAME') || describedNameHolds(st, person));
        const notedBirth = notedFact(noted.structures, 'BIRT');
        const notedDeath = notedFact(noted.structures, 'DEAT');
        const notedName = notedFact(noted.structures, 'NAME');
        const married = person.marriedSurname?.trim();
        // Both surnames as one official name (spec 192), written first for a
        // file (GedcomExportOptions.bothNamesFirst): only when it differs
        // from the birth name and the NAME is the app's own.
        const both = !!married && person.primaryName === 'both' && !person.isPlaceholder;
        const bothFirst = both && (options.bothNamesFirst ?? !options.research) && !notedName.length
            && bothSurnames(person) !== (person.lastName ?? '').trim();

        // Name. Placeholders are exported with an empty name so they re-import
        // as placeholders (lossless), instead of being dropped.
        const nameParts = back.imports.size > 0 && isBackRecord(person);
        if (notedName.length) {
            pushNoted(notedName.slice(0, 1), false);
            // The import it came from, so the file read again reads it as that program's line.
            const from = person.gedcomExtra?.find(e => back.imports.has(e.from)
                && notedStructures(e.lines).some(st => st.lines.join('\n') === notedName[0].lines.join('\n')))?.from;
            if (from && knownImports.has(from)) lines.push(`2 ${IMPORT_TAG} ${from}`);
        } else if (person.isPlaceholder && (person.firstName === '?' || !person.firstName) && !person.lastName) {
            lines.push('1 NAME //');
        } else if (bothFirst) {
            // The official name of two surnames first, for every program (spec 192 K1.7).
            pushName(lines, { ...person, firstName: person.marriedFirstName?.trim() || person.firstName, lastName: bothSurnames(person) }, options.titles, nameParts);
        } else {
            pushName(lines, person, options.titles, nameParts);
        }
        // Which surname the person goes by (Person.primaryName), Strom's mark
        // under the chosen NAME: the birth name (the first one) or the married
        // one; none without a choice or a married surname. Both surnames
        // (spec 192): `BOTH` under the first NAME when it is the name of two,
        // else under the married one.
        if (married && person.primaryName === 'birth') lines.push(`2 ${PRIMARY_NAME_TAG} Y`);
        if (bothFirst) lines.push(`2 ${PRIMARY_NAME_TAG} BOTH`);
        // The research's status of the name, back as it came (066 K6.3).
        pushStatus(lines, person.nameStatus);
        pushFactImport(person, 'name');
        pushFactOrigin(person, 'name');
        // The nicknames (spec 178 K11): GEDCOM's own NICK under the primary
        // name, one line listing them all as GEDCOM 5.5.1 has it ("Kája,
        // Karlík"). Each also goes as a NAME of its own below: a reader that
        // skips NICK (the research among them) keeps it that way.
        const forms = nameFormsOf(person);
        const nicks = forms.filter(f => f.kind === 'nickname').map(f => f.value);
        if (nicks.length > 0) pushWrapped(lines, 2, 'NICK', nicks.join(', '));
        // The birth name after the name of two, said to be the birth one.
        if (bothFirst) {
            pushName(lines, person, options.titles, nameParts);
            lines.push('2 TYPE birth');
        }
        // The surname after marriage as the name she had after it, right
        // after the primary one (the birth name), as the research writes it;
        // with its own given names when they are not the person's.
        if (married) {
            const marriedFirst = person.marriedFirstName?.trim() || person.firstName;
            pushWrapped(lines, 1, 'NAME', formatGedcomName(marriedFirst, married));
            lines.push('2 TYPE married');
            // Its parts too in "Back to", as of the birth name (pushName).
            if (nameParts) {
                const first = (marriedFirst ?? '').trim();
                if (first && !noName(first) && !first.includes(',')) pushWrapped(lines, 2, 'GIVN', first);
                if (!married.includes(',')) pushWrapped(lines, 2, 'SURN', married);
            }
            if (person.primaryName === 'married') lines.push(`2 ${PRIMARY_NAME_TAG} Y`);
            if (both && !bothFirst) lines.push(`2 ${PRIMARY_NAME_TAG} BOTH`);
            pushStatus(lines, person.marriedNameStatus);
        }
        // Other forms of the name as further NAME lines — the first one above
        // stays the primary, which is what every reader expects. Each is "also
        // known as" (NAME_TYPE aka, spec 166 C21): without a TYPE another
        // program may read it as a second person's name or the birth one. A
        // nickname, a name after the farm or a Latin form says its kind in
        // Strom's mark (spec 178 K11). A nickname is here as well as in NICK
        // above (ověření 178 P3 N1): the research keeps no NICK, and a tree
        // taken back from it lost its nicknames. The import reads them back
        // with their kinds, each once.
        for (const form of forms) {
            const asWritten = form.kind === 'houseName' || form.kind === 'nickname';
            pushWrapped(lines, 1, 'NAME', asWritten ? form.value : gedcomFormName(form.value, person));
            lines.push('2 TYPE aka');
            if (form.kind !== 'other') lines.push(`2 ${NAME_KIND_TAG} ${nameKindToGedcom(form.kind)}`);
        }

        // Sex: M, F, or U for a sex the records do not give.
        lines.push(`1 SEX ${person.gender === 'male' ? 'M' : person.gender === 'female' ? 'F' : 'U'}`);
        pushFactImport(person, 'sex');
        pushFactOrigin(person, 'sex');
        const sexOrigin = options.origins ? person.researchOrigins?.sex : undefined;
        if (sexOrigin?.kind) lines.push(`1 _STROM_SEX_ORIGIN ${researchOriginValue(sexOrigin)}`);
        const lineTag = lineTagOf(personId);
        if (lineTag) lines.push(`1 ${STROM_LINE_TAG} ${lineTag}`);
        const lineName = lineNames.get(personId);
        if (lineName) pushWrapped(lines, 1, STROM_LINE_NAME_TAG, lineName);
        // The FAMS lines below in the order of the marriages (spec 152): set
        // by hand, said so when two or more of the person's families are in the file.
        const famsOrder = marriageOrder(data, personId, { standIns: 'last' });
        if (person.marriageOrderManual === true
            && marriageOrder(data, personId).filter(id => partnershipIdMap.has(id)).length >= 2) {
            lines.push(`1 ${STROM_FAMS_ORDER_TAG} MANUAL`);
        }

        // Birth (with the citations of the birth entry: 2 SOUR)
        const birthNoted = notedDate(notedBirth, person, 'birthDate', person.birthDate);
        if (person.birthDate || person.birthPlace || person.birthAddress || person.birthAge || person.birthSourceIds?.length) {
            lines.push('1 BIRT');
            if (birthNoted.date.length) {
                lines.push(...birthNoted.date);
            } else {
                pushDate(person.birthDate, person.gedcomDates);
            }
            if (person.birthPlace) {
                pushPlace(lines, 2, person.birthPlace, data.places);
            }
            pushDetails(lines, { age: person.birthAge, address: person.birthAddress });
            pushStatus(lines, person.birthStatus);
            pushCitations(2, { personId, fact: 'birth' });
            pushPlaceMedia(mediaByPerson.get(personId), { personId, fact: 'birth' }, 2, 'person');
            pushNoted(birthNoted.rest, true);
            pushFactImport(person, 'birth');
            pushFactOrigin(person, 'birth');
        } else {
            pushNoted(notedBirth, false);
        }

        // Death (a cited death without a date or place is a known death: DEAT Y)
        const deathDetail = person.deathCause || person.deathAge || person.deathAddress;
        const deathNoted = notedDate(notedDeath, person, 'deathDate', person.deathDate);
        if (person.deathDate || person.deathPlace || deathDetail || person.deathSourceIds?.length) {
            // A date that is only words ("po wojnie") goes as a date phrase.
            const deathWords = deathNoted.date.length ? '' : dateWords(person.deathDate);
            lines.push(!deathWords && (person.deathDate || person.deathPlace || deathDetail || deathNoted.date.length) ? '1 DEAT' : '1 DEAT Y');
            if (deathNoted.date.length) {
                lines.push(...deathNoted.date);
            } else {
                pushDate(person.deathDate, person.gedcomDates, STROM_DEATH_TAG);
            }
            if (person.deathPlace) {
                pushPlace(lines, 2, person.deathPlace, data.places);
            }
            pushDetails(lines, { cause: person.deathCause, age: person.deathAge, address: person.deathAddress });
            pushStatus(lines, person.deathStatus);
            pushCitations(2, { personId, fact: 'death' });
            pushPlaceMedia(mediaByPerson.get(personId), { personId, fact: 'death' }, 2, 'person');
            pushNoted(deathNoted.rest, true);
            pushFactImport(person, 'death');
            pushFactOrigin(person, 'death');
        } else if (person.isDeceased === true) {
            // Known to be dead, date unknown: the standard way to say so.
            // Without it the person came back as possibly living. (A date
            // the file wrote that the field could not hold goes in its place.)
            lines.push(deathNoted.date.length ? '1 DEAT' : '1 DEAT Y');
            lines.push(...deathNoted.date);
            // Where that came from goes along (the research's DEAT Y has one).
            pushStatus(lines, person.deathStatus);
            pushPlaceMedia(mediaByPerson.get(personId), { personId, fact: 'death' }, 2, 'person');
            pushNoted(deathNoted.rest, true);
            pushFactImport(person, 'death');
            pushFactOrigin(person, 'death');
        } else if (sayDeaths && person.isDeceased !== false && hasBurialRecord(person)) {
            // Buried or cremated, nothing about the death itself: other
            // programs take a person without a DEAT for living.
            lines.push('1 DEAT Y', `2 ${STROM_DEATH_TAG} BURIAL`, ...deathNoted.date);
            pushNoted(deathNoted.rest, true);
        } else {
            pushNoted(notedDeath, false);
        }

        // User reference number (id in a paper archive / another program)
        if (person.refn) {
            pushWrapped(lines, 1, 'REFN', person.refn);
            if (person.refnType) pushWrapped(lines, 2, 'TYPE', person.refnType);
        }

        // The open question about this person ("does anyone know when she
        // was born?") — Strom's own tag, so it travels with the file.
        if (person.question) pushLongValue(lines, 1, '_QUESTION', person.question);

        // Note
        if (person.story) {
            pushStory(lines, 1, person.story, id => sourceIdMap.get(id));
        }

        if (noted.note) pushNote(lines, 1, noted.note);
        pushNoted(noted.structures.filter(st => !notedBirth.includes(st) && !notedDeath.includes(st) && !notedName.includes(st)), false);
        const trace = options.researchTrace?.persons.get(personId);
        if (trace) pushResearchTrace(lines, trace);

        // Life events. OCCU carries its detail as the tag value; the rest use
        // level-2 DATE/PLAC/NOTE. 'custom'/'military'/'exhumation' have no dedicated tag and
        // ride on the generic EVEN with a TYPE label, so nothing is dropped.
        // The contact's addresses written under an event (see below).
        const contact = writeContacts ? cleanEmails(person.emails) ?? [] : [];
        const contactWritten = new Set<string>();
        for (const fileEvent of person.events ?? []) {
            // "Back to {prog}": the file's e-mail addresses go back as EMAIL,
            // out of the note while it still has their line (spec 066 K3.1).
            const backEvent = back.imports.size > 0 && isBackRecord(person);
            // A census's kind another file wrote as its TYPE goes back as TYPE, out of the note
            // while the note still begins with it (every export: GEDCOM has the place for it).
            const typed = censusTypeText(fileEvent);
            const ownEvent: LifeEvent = typed ? { ...fileEvent, note: typed.note } : fileEvent;
            // …and what it wrote on the event's line goes back there, its ADDR as written.
            const { event: valued, value: lineValue } = backEvent ? lineValueBack(ownEvent) : { event: ownEvent, value: undefined };
            const { event, emails } = backEvent ? emailsBack(valued) : { event: valued, emails: [] };
            const addressLines = backEvent ? addressBack(event) : null;
            const tag = EVENT_TYPE_TO_TAG[event.type];
            let typeLabel: string | null = typed?.text ?? null;
            if (!tag) {
                typeLabel = event.type === 'custom'
                    ? (event.customLabel || strings.gedcomNotes.genericEvent)
                    : strings.events.types[event.type];
            }
            if (tag && eventValueIsOnTag(event.type) && event.note) {
                // The note IS the fact for these — GEDCOM puts it on the tag
                // line, not in a subordinate NOTE.
                //
                // Import glues the tag's value and any subordinate NOTE into
                // this one field, so split it back the way it came: the first
                // line is the fact, the rest is the remark about it. Writing
                // the whole field on the tag line emitted the newline verbatim,
                // which is a physical line with no level in front of it — the
                // file stopped being GEDCOM and the remark was gone after one
                // more pass. pushLongValue also chunks a long value into CONC
                // instead of blowing the 255-byte limit.
                const [fact, ...rest] = event.note.split('\n');
                pushLongValue(lines, 1, tag, fact);
                const remark = rest.join('\n').trim();
                if (remark) pushNote(lines, 2, remark);
            } else if (lineValue) {
                pushLongValue(lines, 1, tag ?? 'EVEN', lineValue);
                if (typeLabel) pushLongValue(lines, 2, 'TYPE', typeLabel);
            } else {
                lines.push(`1 ${tag ?? 'EVEN'}`);
                if (typeLabel) pushLongValue(lines, 2, 'TYPE', typeLabel);
            }
            pushDate(event.date, person.gedcomDates);
            if (event.place) {
                pushPlace(lines, 2, event.place, data.places);
            }
            pushDetails(lines, addressLines ? { ...event, address: undefined } : event);
            if (addressLines) lines.push(...addressLines);
            // …and an address of the contact the file wrote under this event, there again (spec 134 K0.10).
            const contactHere = backEvent ? (fileEvent.gedcomEmails ?? []).filter(e =>
                contact.includes(e) && !emails.includes(e) && !contactWritten.has(e)) : [];
            for (const email of [...emails, ...contactHere]) {
                pushWrapped(lines, 2, 'EMAIL', email);
                contactWritten.add(email);
            }
            pushStatus(lines, event.status);
            if (event.note && !eventValueIsOnTag(event.type)) {
                pushNote(lines, 2, event.note);
            }
            // Godparents / witnesses (see pushParticipant).
            for (const part of event.participants ?? []) pushParticipant(lines, part, personIdMap);

            // One event of several persons (spec 085): each copy carries the
            // share id, and the person's own role in it (`3 _ROLE`, the
            // research's form; none = a member of the household). Only a
            // share two copies of this file carry: the others may be cut
            // out (a subtree, the living under privacy), and a copy alone
            // is an ordinary event. Every file: another program keeps or
            // drops the tag, and a file read back joins the copies again.
            if (event.shareId && isValidShareId(event.shareId) && eventIsShareable(event.type)
                && (shareCounts.get(event.shareId) ?? 0) >= 2) {
                lines.push(`2 _STROM_SHARE ${event.shareId}`);
                if (event.shareRole?.trim()) pushWrapped(lines, 3, '_ROLE', event.shareRole.trim());
            }
            // The person's own part at another's event (godparent, witness):
            // the role, and whose event it was while that one is in the file.
            if (event.roleAt) {
                lines.push(`2 _STROM_ROLE ${event.roleAt.role}`);
                const at = event.roleAt.personId ? personIdMap.get(event.roleAt.personId)
                    : event.roleAt.partnershipId ? partnershipIdMap.get(event.roleAt.partnershipId) : undefined;
                if (at) {
                    lines.push(`3 _STROM_AT ${at}`);
                    lines.push(`4 TYPE ${roleAtEventTag(event.roleAt)}`);
                }
            }

            // Source citations on the event (2 SOUR @Sx@ + 3 PAGE).
            pushCitations(2, { personId, eventId: event.id });
            pushPlaceMedia(mediaByPerson.get(personId), { personId, eventId: event.id }, 2, 'person');
            pushFactImport(person, `event:${event.id}`);
            pushFactOrigin(person, `event:${event.id}`);
        }

        // The person's contact (spec 134 K0.10): each e-mail as GEDCOM keeps
        // it, in an address structure (`1 RESI` / `2 EMAIL`). "Back to {prog}"
        // writes a `1 EMAIL` its file had under the person as the file did.
        if (writeContacts) {
            const asWritten = back.imports.size > 0 && person.gedcomExtra
                ? person.gedcomExtra.filter(e => back.imports.has(e.from)).flatMap(e => notedStructures(e.lines))
                    .filter(st => !!emailOfLine(st.lines[0])) : [];
            for (const email of contact) {
                if (contactWritten.has(email)) continue;
                const own = asWritten.find(st => emailOfLine(st.lines[0]) === email);
                if (own) {
                    lines.push(...own.lines);
                    continue;
                }
                lines.push('1 RESI');
                pushWrapped(lines, 2, 'EMAIL', email);
            }
        }

        // Source citations on the person (1 SOUR @Sx@ + 2 PAGE).
        pushCitations(1, { personId });

        // Media: portrait first (marked), then attachments (pushMedia above).
        if (person.photo) {
            pushMedia(person.photo, person.photoOriginalName ?? '', 'photo', undefined, undefined, undefined, undefined, person.photoDate);
            // Where the portrait was cut from (spec 168 U3 §5): under its OBJE, the source by its hash or its couple.
            if (appRecords && person.photoSource) lines.push(...gedcomCropLines(2, person.photoSource, cropSourceOf(person.photoSource)));
            // A crop held without its original (spec 168 U3): back as the file gave it, so the research keeps it.
            else if (appRecords && person.photoCropHeld) lines.push(...gedcomHeldCropLines(2, person.photoCropHeld, id => partnershipIdMap.get(id as PartnershipId)));
        }
        for (const att of mediaByPerson.get(personId) ?? []) {
            // The portrait's own record (data v25): written once, as the portrait above.
            if (person.photo && (att.dataUrl === person.photo || (isPoolRef(att.dataUrl) !== isPoolRef(person.photo) && sameImageSync(att.dataUrl, person.photo)))) continue;
            if (att.places.some(p => atOwner(p, q => 'personId' in q && q.personId === personId))) pushMediaSlot(att, 1, 'person');
        }

        // Family as spouse (FAMS) - partnerships where this person is a partner,
        // in the valid order of the marriages (marriageOrder, spec 152), the
        // "?" stand-in families after them.
        for (const partnershipId of famsOrder) {
            const famId = partnershipIdMap.get(partnershipId);
            if (famId) {
                lines.push(`1 FAMS ${famId}`);
                for (const record of joined.get(partnershipId) ?? []) lines.push(`1 FAMS ${record.xref}`);
            }
        }

        // Families of parent links outside a partnership (see looseFamilies):
        // as a parent FAMS, as a child FAMC with PEDI as below.
        const looseFamilyOf = (famId: string) => looseFamilies.find(f => f.gedcomId === famId)!;
        for (const famId of looseFamiliesOf.get(personId) ?? []) {
            if (looseFamilyOf(famId).parentIds.includes(personId)) lines.push(`1 FAMS ${famId}`);
        }
        for (const famId of looseFamiliesOf.get(personId) ?? []) {
            const family = looseFamilyOf(famId);
            if (!family.childIds.includes(personId)) continue;
            lines.push(`1 FAMC ${famId}`);
            const rels = person.parentRelTypes ?? {};
            const famRels = family.parentIds.map(pid => rels[pid]);
            const pedi = famRels.includes('adoptive') ? 'adopted'
                : famRels.includes('foster') ? 'foster' : null;
            if (pedi) lines.push(`2 PEDI ${pedi}`);
        }

        // Family as child (FAMC) - find partnerships where this person is a child
        for (const [partnershipId, partnership] of childIn.get(personId) ?? []) {
            const famId = partnershipIdMap.get(partnershipId);
            if (famId) {
                // The couple's record, or the other record of the couple the child is of (see joined).
                const famIds = [
                    ...(childElsewhere.has(`${partnershipId}\n${personId}`) ? [] : [famId]),
                    ...(joined.get(partnershipId) ?? []).filter(j => j.children.includes(personId)).map(j => j.xref),
                ];
                // PEDI reflects the child's relationship to this family. GEDCOM
                // has adopted/foster but no 'step' — step links export without
                // PEDI (known-unsupported, see header).
                const rels = person.parentRelTypes ?? {};
                const famRels = [partnership.person1Id, partnership.person2Id].map(pid => rels[pid]);
                const pedi = famRels.includes('adoptive') ? 'adopted'
                    : famRels.includes('foster') ? 'foster' : null;
                for (const xref of famIds) {
                    lines.push(`1 FAMC ${xref}`);
                    if (pedi) lines.push(`2 PEDI ${pedi}`);
                }
            }
        }
        // …and the families it was also recorded in, after the one it hangs from.
        for (const link of alsoChildOf.get(personId) ?? []) {
            lines.push(`1 FAMC ${partnershipIdMap.get(link.partnershipId)}`);
            if (link.pedi) lines.push(`2 PEDI ${link.pedi}`);
        }

        pushGedcomExtra(person);
    }

    // ==================== FAMILIES ====================
    yield;
    for (const [partnershipId, partnership] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        yield;
        const gedcomId = partnershipIdMap.get(partnershipId);
        if (!gedcomId) continue;

        const person1 = data.persons[partnership.person1Id];
        const person2 = data.persons[partnership.person2Id];

        lines.push(`0 ${gedcomId} FAM`);
        pushHolderOrigin(partnership, gedcomId, back.familyEntries.get(partnershipId));

        // Determine HUSB/WIFE by gender (male = HUSB, female = WIFE, a person
        // of unknown sex the role the other one leaves free). For a mixed
        // couple this is independent of person1/person2 order, so HUSB is
        // always emitted before WIFE and the GEDCOM is round-trip stable.
        // Two of one sex (or two unknown) keep person1 = HUSB, person2 = WIFE.
        const [husbId, wifeId] = person1 && person2
            ? coupleSides(person1, person2).map(p => p.id)
            : [partnership.person1Id, partnership.person2Id];
        if (personIdMap.has(husbId)) {
            lines.push(`1 HUSB ${personIdMap.get(husbId)}`);
        }
        if (personIdMap.has(wifeId)) {
            lines.push(`1 WIFE ${personIdMap.get(wifeId)}`);
        }

        // Children (those only another record of the couple has go with it, see joined)
        // Witnesses at the wedding, written like the ones on an event: in
        // the tree → ASSO at their record, otherwise _WITN with the name.
        const pushWitness = (part: EventParticipant): void => pushParticipant(lines, part, personIdMap);
        const pushChild = (childId: PersonId): void => {
            const childGedcomId = personIdMap.get(childId);
            if (childGedcomId) {
                lines.push(`1 CHIL ${childGedcomId}`);
                // Different ties to the two parents: say which is which.
                const rels = data.persons[childId]?.parentRelTypes ?? {};
                // A "?" stand-in left out has no tie to say (as a parent alone, see looseFamilies).
                const toHusb = personIdMap.has(husbId) ? rels[husbId] ?? 'biological' : undefined;
                const toWife = personIdMap.has(wifeId) ? rels[wifeId] ?? 'biological' : undefined;
                lines.push(...childRelLines(toHusb, toWife));
                const linkImport = childLinkImport(childId, [husbId, wifeId].filter(pid => personIdMap.has(pid)));
                if (linkImport) lines.push(`2 ${IMPORT_TAG} ${linkImport}`);
            }
        };
        for (const childId of partnership.childIds) {
            if (!childElsewhere.has(`${partnershipId}\n${childId}`)) pushChild(childId);
        }
        // Children that hang from another family but were also recorded in this one (alsoChildLinks).
        // Its ties to the couple as the file gave them (AlsoChildOf.frel/mrel): a stepfather stays one (1217).
        for (const childId of alsoChildren.get(partnershipId) ?? []) {
            lines.push(`1 CHIL ${personIdMap.get(childId)}`);
            const link = alsoChildOf.get(childId)?.find(l => l.partnershipId === partnershipId);
            lines.push(...childRelLines(
                personIdMap.has(husbId) ? link?.frel ?? 'biological' : undefined,
                personIdMap.has(wifeId) ? link?.mrel ?? 'biological' : undefined));
        }

        // Marriage event (for married or divorced status) — not the bare status of a family whose other
        // parent is only a "?" stand-in (it would read as a wedding to someone unknown).
        // A "?" family of one child keeps "married" to itself (the default, a child's one known parent). A
        // childless one ("married, the spouse unknown") and one of siblings say it: with siblings it is what
        // keeps them one family there and back (R1 of the N1 round: split into a family per child).
        const withStandIn = (!personIdMap.has(partnership.person1Id) || !personIdMap.has(partnership.person2Id)) && partnership.childIds.length === 1;
        // A couple whose file wrote no MARR gets none either (spec 066 K3.1),
        // unless the wedding has something to say now (its witnesses, its status).
        // What the first record took from the couple's other records stays in them while unchanged (see joined).
        const joinedHere = joined.get(partnershipId) ?? [];
        const tookAll = joinedHere.flatMap(j => j.record.took);
        const own = <T extends string | undefined>(key: string, value: T): T | undefined => {
            const now = (value ?? '').replace(/[\r\n]+/g, ' ').trim();
            return now && tookAll.some(t => t.key === key && t.value === now) ? undefined : value;
        };
        const startDate = own('startDate', partnership.startDate);
        const startPlace = own('startPlace', partnership.startPlace);
        const endDate = own('endDate', partnership.endDate);
        const endPlace = own('endPlace', partnership.endPlace);
        const address = own('address', partnership.address);
        const ages: Record<string, string> = {};
        for (const [n, pid] of [[1, partnership.person1Id], [2, partnership.person2Id]] as const) {
            const age = own(`age${n}`, partnership.ages?.[pid]);
            if (age) ages[pid] = age;
        }
        const marriageTook = tookAll.some(t => t.key === 'MARR');
        // The wedding's witnesses but those only the couple's other records name (see joined).
        const ownWitnesses = (partnership.participants ?? []).filter(p => !witnessesElsewhere.has(p));
        const noMarriageSaid = (partnership.marriageUnrecorded === true || marriageTook)
            && !ownWitnesses.length && !partnership.startStatus;
        const hasMarriage = ((partnership.status === 'married' || partnership.status === 'divorced') && !withStandIn && !noMarriageSaid) ||
            !!startDate || !!startPlace || !!address
            || Object.values(ages).some(a => a.trim());
        // What the couple's other records gave its note goes back with them (see joined), and their citations.
        const ownSources = (partnership.sourceIds ?? []).filter(id => !sourcesElsewhere.get(partnershipId)?.has(id));
        const ownDivorceSources = (partnership.divorceSourceIds ?? []).filter(id => !divorceSourcesElsewhere.get(partnershipId)?.has(id));
        const hasDivorce = partnership.status === 'divorced' || !!endDate || !!endPlace;
        // Divorce citations with no divorce written (the couple married again,
        // say): with the couple's own, rather than lost or a divorce made up.
        /** The couple's citations under its wedding (or on the record): the wedding's, then the divorce's when no divorce is written. */
        const pushFamilyCitations = (level: number): void => {
            pushCitations(level, { partnershipId }, ownSources);
            if (!hasDivorce) pushCitations(level, { partnershipId, fact: 'divorce' }, ownDivorceSources.filter(id => !ownSources.includes(id)), false);
        };
        const joinedNote = joinedNoteBack(partnership.note, joinedHere.map(j => j.record));
        const famNoted = notedOf(partnership, joinedNote.note);
        const notedMarriage = notedFact(famNoted.structures, 'MARR');
        const notedDivorce = notedFact(famNoted.structures, 'DIV');
        const marriageNoted = notedDate(notedMarriage, partnership, 'startDate', startDate);
        const divorceNoted = notedDate(notedDivorce, partnership, 'endDate', endDate);
        if (hasMarriage) {
            const at = lines.length;
            lines.push('1 MARR');
            if (marriageNoted.date.length) {
                lines.push(...marriageNoted.date);
            } else {
                pushDate(startDate, partnership.gedcomDates);
            }
            if (startPlace) {
                pushPlace(lines, 2, startPlace, data.places);
            }
            pushDetails(lines, { address });
            pushStatus(lines, partnership.startStatus);
            // Each partner's age at the wedding, under HUSB / WIFE.
            for (const [role, pid] of [['HUSB', husbId], ['WIFE', wifeId]] as const) {
                const age = ages[pid]?.trim();
                if (!age) continue;
                lines.push(`2 ${role}`);
                pushWrapped(lines, 3, 'AGE', gedcomAge(age));
            }
            for (const part of ownWitnesses) pushWitness(part);
            // The couple's citations are the marriage record's: under MARR, where
            // other programs and Strom Research read a marriage's evidence —
            // but not under a bare one (no date, place or witness: the "married"
            // of one parent's family, say). Strom Research reads a bare MARR as
            // no fact and its citations with it, and reported the family's own
            // citations as not carried; on the record they are the family's,
            // read back into the same list. A main citation keeps them under
            // the MARR (only a fact's citations say one).
            const bareWedding = !lines.slice(at + 1).some(l => /^2 (DATE|PLAC)\b/.test(l)) && !ownWitnesses.length;
            const mainHere = writeMain && ownSources.length >= 2 && !!citationMainOf(partnership, 'sourceIds');
            const citesOnRecord = bareWedding && !mainHere;
            if (!citesOnRecord) pushFamilyCitations(2);
            pushNoted(marriageNoted.rest, true);
            pushFactImport(partnership, 'marriage');
            pushFactOrigin(partnership, 'marriage');
            sayOccurred(at);
            if (citesOnRecord) pushFamilyCitations(1);
        } else {
            // No wedding to be a witness at (partners without its data): on a line of their own, since a bare
            // `1 MARR` would make the partners married wherever it is read. "Back to {prog}" leaves it out.
            if (ownWitnesses.length && !options.backTo) {
                const at = lines.length;
                for (const part of ownWitnesses) pushWitness(part);
                if (lines.length > at) lines.splice(at, 0, `1 ${WITNESSES_TAG} Y`);
            }
            pushNoted(notedMarriage, false);
        }

        // Divorce event
        if (hasDivorce) {
            const at = lines.length;
            lines.push('1 DIV');
            if (divorceNoted.date.length) {
                lines.push(...divorceNoted.date);
            } else {
                pushDate(endDate, partnership.gedcomDates);
            }
            if (endPlace) pushPlace(lines, 2, endPlace, data.places);
            pushStatus(lines, partnership.endStatus);
            // The divorce record's own citations, as the file had them under DIV.
            pushCitations(2, { partnershipId, fact: 'divorce' }, ownDivorceSources);
            pushNoted(divorceNoted.rest, true);
            pushFactImport(partnership, 'divorce');
            pushFactOrigin(partnership, 'divorce');
            sayOccurred(at);
        } else {
            pushNoted(notedDivorce, false);
        }

        // The couple's own events, each under its own tag (1 MARB, 1 CENS,
        // 1 EVEN + 2 TYPE …) — never as lines of the note, so another program
        // and the research read them as facts.
        const pushEvent = (fileEvent: CoupleEvent): void => {
            // A census's kind another file wrote as its TYPE goes back as TYPE, out of
            // the note while the note still begins with it (as for a person's census).
            const typed = censusTypeText(fileEvent);
            const event: CoupleEvent = typed ? { ...fileEvent, note: typed.note } : fileEvent;
            lines.push(`1 ${COUPLE_EVENT_TAG[event.type]}`);
            if (event.type === 'custom') {
                pushLongValue(lines, 2, 'TYPE', event.customLabel || strings.gedcomNotes.genericEvent);
            } else if (typed) {
                pushLongValue(lines, 2, 'TYPE', typed.text);
            }
            pushDate(event.date, partnership.gedcomDates);
            if (event.place) pushPlace(lines, 2, event.place, data.places);
            pushDetails(lines, { cause: event.cause, address: event.address });
            pushStatus(lines, event.status);
            for (const [role, pid] of [['HUSB', husbId], ['WIFE', wifeId]] as const) {
                const age = event.ages?.[pid]?.trim();
                if (!age) continue;
                lines.push(`2 ${role}`);
                pushWrapped(lines, 3, 'AGE', gedcomAge(age));
            }
            if (event.note) pushNote(lines, 2, event.note);
            for (const part of event.participants ?? []) pushParticipant(lines, part, personIdMap);
            pushCitations(2, { partnershipId, eventId: event.id });
            pushPlaceMedia(mediaByUnion.get(partnershipId), { partnershipId, eventId: event.id }, 2, 'union');
            pushFactImport(partnership, `event:${event.id}`);
            pushFactOrigin(partnership, `event:${event.id}`);
        };
        for (const event of sortCoupleEvents(partnership.events ?? [])) {
            if (!eventsElsewhere.has(event)) pushEvent(event);
        }

        // A status MARR/DIV cannot say (partners, separated).
        const stat = GEDCOM_STAT[partnership.status];
        if (stat) lines.push(`1 _STAT ${stat}`);

        if (partnership.story) {
            pushStory(lines, 1, partnership.story, id => sourceIdMap.get(id));
        }

        // Note
        if (famNoted.note) pushNote(lines, 1, famNoted.note);
        pushNoted(famNoted.structures.filter(st => !notedMarriage.includes(st) && !notedDivorce.includes(st)), false);

        // Family citations of a couple without a marriage (partners).
        if (!hasMarriage) pushFamilyCitations(1);

        // One parent alone the file wrote as not a couple (Partnership.noCouple):
        // the mark back while the other parent is still the "?" left out and
        // nothing here says they were a couple, so the family reads back whole.
        const standInLeftOut = !personIdMap.has(partnership.person1Id) || !personIdMap.has(partnership.person2Id);
        if (partnership.noCouple && standInLeftOut && !hasMarriage && !hasDivorce && !stat && !(partnership.events?.length)) {
            lines.push('1 _STROM_NO_COUPLE Y');
        }

        // The couple's photo (spec 107): a plain OBJE of the family, no
        // Strom tag — any program shows it as the family's picture. A research
        // that keeps the app's files reads it by `_PRIM Y` (spec 108); the
        // family's other files, once the app has any (spec 102), go after it with `_PRIM N`.
        // The family's files say `_PRIM N`, the photo then `_PRIM Y`: a file read back never becomes the photo.
        const unionFiles = (mediaByUnion.get(partnershipId) ?? [])
            .filter(att => att.places.some(p => atOwner(p, q => 'partnershipId' in q && q.partnershipId === partnershipId)));
        if (partnership.photo) {
            // Its original (spec 108 K2.4) by its hash, as an attachment's: the research holds it.
            pushMedia(partnership.photo, partnership.photoOriginalName ?? '', '', undefined, undefined, partnership.photoOriginal, undefined, partnership.photoDate,
                options.appMedia || unionFiles.length ? 'Y' : undefined);
        }
        for (const att of unionFiles) pushMediaSlot(att, 1, 'union', 'N');

        pushGedcomExtra(partnership);

        // The couple's other records of the program's file, as it wrote them (see joined).
        for (const { xref, own, from, record, children, sources, divorceSources, events, witnesses } of joinedHere) {
            lines.push(`0 ${xref} FAM`);
            if (knownImports.has(from)) {
                lines.push(`1 ${IMPORT_TAG} ${from}`);
                if (own) lines.push(`2 _XREF @${own}@`);
            }
            if (personIdMap.has(husbId)) lines.push(`1 HUSB ${personIdMap.get(husbId)}`);
            if (personIdMap.has(wifeId)) lines.push(`1 WIFE ${personIdMap.get(wifeId)}`);
            for (const childId of children) pushChild(childId);
            // Its notes while the couple's note still has what they gave it (else they stay there).
            const kept = record.text && !joinedNote.found.has(record) ? withoutJoinedNotes(record.lines) : record.lines;
            // Its citations under its wedding, as the couple's are (else on the record).
            // …and its divorce's under its divorce (with the record's own when it wrote none).
            const endOf = (tag: string): number => {
                const at = kept.findIndex(l => l === `1 ${tag}` || l.startsWith(`1 ${tag} `));
                if (at < 0) return -1;
                const end = kept.findIndex((l, i) => i > at && l.startsWith('1 '));
                return end < 0 ? kept.length : end;
            };
            const marriageEnd = endOf('MARR');
            const divorceEnd = endOf('DIV');
            /** Its wedding's citations (with its divorce's when it wrote no divorce). */
            const pushRecordCitations = (level: number): void => {
                pushCitations(level, { partnershipId }, sources);
                if (divorceEnd < 0) pushCitations(level, { partnershipId, fact: 'divorce' }, divorceSources.filter(id => !sources.includes(id)), false);
            };
            for (let i = 0; i <= kept.length; i++) {
                if (i === marriageEnd) {
                    for (const part of witnesses) pushWitness(part);
                    pushRecordCitations(2);
                }
                if (i === divorceEnd) pushCitations(2, { partnershipId, fact: 'divorce' }, divorceSources);
                if (i < kept.length) lines.push(kept[i]);
            }
            for (const event of sortCoupleEvents(events)) pushEvent(event);
            if (marriageEnd < 0) pushRecordCitations(1);
        }
    }

    // Parents who are not a couple, with their children (see looseFamilies).
    for (const family of looseFamilies) {
        lines.push(`0 ${family.gedcomId} FAM`);
        // HUSB/WIFE by gender as for a couple; two of one gender keep their order.
        const [a, b] = family.parentIds;
        let husbId: PersonId | undefined = a;
        let wifeId: PersonId | undefined = b;
        if (!b) {
            husbId = data.persons[a]?.gender === 'male' ? a : undefined;
            wifeId = husbId ? undefined : a;
        } else {
            [husbId, wifeId] = coupleSides({ id: a, gender: data.persons[a]?.gender }, { id: b, gender: data.persons[b]?.gender }).map(p => p.id);
        }
        if (husbId) lines.push(`1 HUSB ${personIdMap.get(husbId)}`);
        if (wifeId) lines.push(`1 WIFE ${personIdMap.get(wifeId)}`);
        for (const childId of family.childIds) {
            lines.push(`1 CHIL ${personIdMap.get(childId)}`);
            const rels = data.persons[childId]?.parentRelTypes ?? {};
            const toHusb = husbId ? rels[husbId] ?? 'biological' : undefined;
            const toWife = wifeId ? rels[wifeId] ?? 'biological' : undefined;
            if (toHusb && (toHusb !== (toWife ?? toHusb) || toHusb === 'step')) lines.push(`2 _FREL ${GEDCOM_CHILD_REL[toHusb]}`);
            if (toWife && (toWife !== (toHusb ?? toWife) || toWife === 'step')) lines.push(`2 _MREL ${GEDCOM_CHILD_REL[toWife]}`);
            const linkImport = childLinkImport(childId, family.parentIds);
            if (linkImport) lines.push(`2 ${IMPORT_TAG} ${linkImport}`);
        }
        // Two parents who are not a couple: said so (else they would read back as one). One parent alone
        // reads back as the "?" family the app keeps — the same as such a family goes out.
        if (b) lines.push('1 _STROM_NO_COUPLE Y');
    }

    // ==================== SOURCES ====================
    yield;
    // Page attachments by id: an excerpt cut from one says where on its original it lies.
    const attachmentById = new Map<string, Attachment>(allMedia(data).map(a => [a.id, a] as const));
    const citedIds = back.imports.size ? citedSourceIds(data) : null;
    /** "Back to {prog}": is the file a picture of the entry's citation, whose path goes back as written (spec 214)? */
    const citedPicture = (att: Attachment, sourceId: string): boolean =>
        !!citedIds?.has(sourceId) && citeFileNames(citedLinesOf(data.sources?.[sourceId], back.imports)).includes(att.name);
    /** The files of each source record, by its xref (the sources written as one record share it). */
    const mediaBySource = new Map<string, Attachment[]>();
    for (const att of treeMedia(data)) {
        for (const ref of new Set(mediaSourceIds(att).filter(id => !citedPicture(att, id)).map(id => sourceIdMap.get(id)).filter((r): r is string => !!r))) {
            const list = mediaBySource.get(ref);
            if (list) list.push(att);
            else mediaBySource.set(ref, [att]);
        }
    }
    // Standard 5.5.1: repositories are separate @Rx@ records referenced by
    // pointer; the reference/page lives on citations (see pushCitation). PAGE
    // is still emitted on the record too, purely for our own round-trip of
    // sources that are catalogued but not cited anywhere.
    for (const [sourceId, recordSource] of Object.entries(data.sources ?? {})) {
        yield;
        const gedcomId = sourceIdMap.get(sourceId);
        if (!gedcomId) continue;
        // "Back to {prog}": one record for the sources it became, written once (by its first member).
        const members = groupMembers.get(sourceId);
        if (!members && back.sourceGroups.has(sourceId)) continue;
        // A page of a research's record: only its citations (see recordPages).
        if (recordPages.has(sourceId)) continue;
        let source: Source = recordSource;
        let author: string | undefined;
        if (members) {
            ({ source, author } = authorBack(recordSource));
            const transcript = members.find(m => m.transcript)?.transcript;
            if (transcript && !source.transcript) source = { ...source, transcript };
        }
        // "Back to {prog}": its citation's note goes under the citation (see pushCitation).
        const ownNote = citedIds?.has(sourceId) ? noteOfRecord(source, back.imports) : null;
        if (ownNote !== null) source = { ...source, note: ownNote || undefined };
        lines.push(`0 ${gedcomId} SOUR`);
        pushRecordImport(source.importId);
        // Its xref in the file it came from, so the file read again knows the record
        // (a file export; the research keeps the app's own, see keepImports).
        const fromEntry = !options.research && source.importId && knownImports.has(source.importId)
            ? source.originalIds?.find(e => e.from === source.importId && e.xref) : undefined;
        if (fromEntry) pushOriginalIdLines(lines, 2, fromEntry, true);
        // "Back to {prog}": the record's ids in that program (`1 RIN MH:S1`).
        const backIds = back.sourceEntries.get(sourceId);
        if (backIds) pushOriginalIdLines(lines, 1, backIds, false);
        if (source.title) pushWrapped(lines, 1, 'TITL', source.title);
        // The events the record records (GEDCOM 5.5.1 EVENTS_RECORDED, spec 095): what the order of a fact's citations goes by.
        const recorded = (members ?? [source]).find(m => m.events?.length)?.events;
        if (recorded?.length) {
            lines.push('1 DATA');
            pushWrapped(lines, 2, 'EVEN', recorded.join(', '));
        }
        if (author) pushLongValue(lines, 1, 'AUTH', author);
        // The archive, and the call number it files the book under (`2 CALN`; without an archive under a `1 REPO` of none).
        const repoRef = source.repository ? repoIdMap.get(source.repository) : undefined;
        const callNumber = source.callNumber?.trim();
        if (repoRef) lines.push(`1 REPO ${repoRef}`);
        else if (callNumber) lines.push('1 REPO');
        if (callNumber) pushWrapped(lines, 2, 'CALN', callNumber);
        // A record of another program's file has its pages on the citations (5.5.1 knows no PAGE on a record).
        // The PAGE is composed of the folio, the rest and the image (an older source's: its reference exactly).
        const recordPage = composePage(source);
        if (recordPage && !members) pushLongValue(lines, 1, 'PAGE', recordPage);
        // The place field by field, for a Strom app and a research that read them (an empty one is not written).
        if (options.sourceFields !== false && !options.backTo && hasEntryFields(source)) {
            if (source.folio?.trim()) pushWrapped(lines, 1, '_STROM_FOLIO', source.folio.trim());
            if (source.image?.trim()) {
                pushWrapped(lines, 1, '_STROM_IMAGE', source.image.trim());
                // The research's own image (found from its scans) stays its own on the way back.
                if (source.imageDerived) lines.push('2 _STROM_DERIVED Y');
            }
            if (source.reference?.trim()) pushLongValue(lines, 1, '_STROM_LOCATOR', source.reference);
        }
        if (source.refn) pushWrapped(lines, 1, 'REFN', source.refn);
        // "Back to {prog}": its TEXT with the HTML it had, while the transcript is still its text.
        const textAsWritten = members ? members.find(m => m.transcript)?.gedcomText : undefined;
        if (source.transcript && textAsWritten && gedcomHtmlText(textAsWritten).trim() === source.transcript) {
            pushLongValue(lines, 1, 'TEXT', textAsWritten);
        } else if (source.transcript) pushLongValue(lines, 1, 'TEXT', source.transcript);
        // The user read the transcript from the record (Strom Research: the first reading).
        if (source.transcriptVerified && source.transcript) lines.push('1 _STROM_VERIFIED Y');
        // Who read the entry, as the research said it (and the confirmation of its wording): back as it came.
        const read = sourceReadState(source);
        if (read.read) {
            lines.push(`1 _STROM_READ ${read.read}`);
            if (read.conf) lines.push(`2 _CONF ${read.conf}`);
            if (read.txt) lines.push(`2 _TXT ${read.txt}`);
        }
        // The research can read the source again from its original here: back as it came.
        if (source.originalInResearch) lines.push('1 _STROM_ORIG Y');
        // An entry of a research's reading: which reading and entry, and the page when no excerpt says it.
        if (writeReadings && source.reading && /^D\d{14}-[0-9a-f]{4}$/.test(source.reading)) {
            lines.push(`1 _STROM_READING ${source.reading}`);
            if (source.readingEntry && /^[A-Za-z][A-Za-z0-9_-]{0,20}$/.test(source.readingEntry)) lines.push(`2 _STROM_ENTRY ${source.readingEntry}`);
            const pageSha = normalizeSha256(source.readingSha);
            if (pageSha && !(source.excerpts ?? []).some(e => normalizeSha256(e.originalSha) === pageSha)) lines.push(`1 _STROM_SHA ${pageSha}`);
        }
        if (source.url) pushWrapped(lines, 1, 'WWW', source.url);
        const srcNoted = notedOf(members ? { gedcomExtra: members.flatMap(m => m.gedcomExtra ?? []) } : source, source.note);
        if (srcNoted.note) pushNote(lines, 1, srcNoted.note);
        pushNoted(srcNoted.structures, false);
        // Crops of the entry, embedded like person media (other programs
        // cannot read data URLs — the content options can leave them out).
        for (const exc of members ? members.flatMap(m => m.excerpts ?? []) : source.excerpts ?? []) {
            const mime = valueMime(exc.dataUrl);
            lines.push('1 OBJE');
            lines.push(`2 FORM ${mime.includes('/') ? mime.split('/')[1] : 'jpeg'}`);
            if (exc.caption) pushWrapped(lines, 2, 'TITL', exc.caption);
            lines.push('2 _STROM_KIND excerpt');
            if (exc.pageUrl) pushWrapped(lines, 2, '_URL', exc.pageUrl);
            if (exc.clip) lines.push(`2 _STROM_CLIP ${exc.clip}`);
            // The original it was cut from and where on it (its stored pixels), for the research's Clip.
            const sha = normalizeSha256(exc.originalSha);
            if (sha) {
                lines.push(`2 _STROM_SHA ${sha}`);
                // A research crop lying as its original is stored: back as it came.
                if (exc.orient && exc.orient >= 2 && exc.orient <= 8) lines.push(`2 _STROM_ORIENT ${exc.orient}`);
                const page = exc.fromAttachmentId ? attachmentById.get(exc.fromAttachmentId) : undefined;
                if (exc.region && page?.original && normalizeSha256(page.original.sha256) === sha) {
                    lines.push(`2 _STROM_REGION ${regionHeader(regionToStored(exc.region, page.original.orientation))}`);
                }
            }
            // The research has it (its clip, or the original it was cut from): no data.
            if (options.mediaRef?.excerpt({ clip: exc.clip, originalSha: exc.originalSha })) mediaCounts.excerptsRef++;
            else {
                mediaCounts.excerptsData++;
                pushFile(lines, 2, exc.dataUrl);
            }
        }
        // The files of the source (spec 102): one at a person too goes there with this source as its `_SOUR`.
        for (const att of mediaBySource.get(gedcomId) ?? []) {
            if (!(slotsOfMedia.get(att.id) ?? []).some(i => mediaSlots[i].at === 'person')) pushMediaSlot(att, 1, 'source');
        }
        // The record's own tags of another program, once (every page's source keeps them).
        pushGedcomExtra(members ? { gedcomExtra: members.flatMap(m => m.gedcomExtra ?? []) } : source);
    }

    // ==================== REPOSITORIES ====================
    for (const [name, repoId] of repoIdMap) {
        lines.push(`0 ${repoId} REPO`);
        pushWrapped(lines, 1, 'NAME', name);
    }

    // ==================== MEDIA ====================
    yield;
    // Each file in its slots (see pushMediaSlot): in place where it has one,
    // else a link to its record, the records after all the others.
    if (mediaSlots.length) {
        const recordOf = new Map<string, string>();
        for (const slot of mediaSlots) {
            if (!recordOf.has(slot.att.id) && (slotsOfMedia.get(slot.att.id)?.length ?? 0) > 1) recordOf.set(slot.att.id, freshXref('M'));
        }
        /** What the file's OBJE says; its sources as `_SOUR` when it is at a person (else each source has it as its own). */
        const objeOf = (att: Attachment): ObjeWrite => {
            const atPerson = (slotsOfMedia.get(att.id) ?? []).some(i => mediaSlots[i].at === 'person');
            const srcRefs = atPerson ? [...new Set(mediaSourceIds(att).map(id => sourceIdMap.get(id)).filter((r): r is string => !!r))] : [];
            const title = att.title?.trim() ? att.title : undefined;
            return {
                // Only the original (the research holds it): the file's name and hash, no data.
                file: att.originalOnly ? att.name || 'file' : att.dataUrl,
                ...(att.originalOnly ? { fileMime: att.original?.mimeType ?? att.mimeType } : {}),
                title: title ?? att.name,
                ...(title ? { name: att.name } : {}),
                kind: '',
                ...(att.kind ? { type: att.kind } : {}),
                note: att.note, srcRefs, original: att.original, date: att.date,
            };
        };
        const written: string[] = [];
        for (const line of lines) {
            if (!line.startsWith(MEDIA_SLOT)) {
                written.push(line);
                continue;
            }
            const slot = mediaSlots[Number(line.slice(MEDIA_SLOT.length))];
            const ref = recordOf.get(slot.att.id);
            if (!ref) {
                pushObje(written, slot.level, { ...objeOf(slot.att), ...(slot.prim ? { prim: slot.prim } : {}) });
                continue;
            }
            written.push(`${slot.level} OBJE ${ref}`);
            if (slot.prim) written.push(`${slot.level + 1} _PRIM ${slot.prim}`);
        }
        // A media record (GEDCOM 5.5.1): FILE with FORM, TYPE and TITL under it, then the rest of the OBJE.
        for (const [id, ref] of recordOf) {
            const m = objeOf(mediaSlots[slotsOfMedia.get(id)![0]].att);
            written.push(`0 ${ref} OBJE`);
            const dataRef = fileDataRef(m.file);
            if (dataRef) {
                // By reference (spec 133): no FILE, its FORM, TYPE and TITL right under the record.
                written.push(`1 _STROM_DATA ${dataRef}`);
                written.push(`1 FORM ${objeForm(m)}`);
                if (m.type) written.push(`2 TYPE ${m.type}`);
                if (m.title) pushWrapped(written, 1, 'TITL', m.title);
            } else {
                pushFile(written, 1, m.file);
                written.push(`2 FORM ${objeForm(m)}`);
                if (m.type) written.push(`3 TYPE ${m.type}`);
                if (m.title) pushWrapped(written, 2, 'TITL', m.title);
            }
            if (m.name) pushWrapped(written, 1, '_STROM_NAME', m.name);
            pushObjeRest(written, 1, m);
        }
        lines.length = 0;
        for (const l of written) lines.push(l);
    }

    // ==================== HOUSES ====================
    // What a person said about houses (spec 030 U4b, src/ged-houses.ts): the
    // app's own file and the research's. "Back to {prog}" leaves it out (the
    // other program does not read it).
    if (!options.backTo) {
        const records = gedcomHouseRecords(data);
        const xrefOf = new Map(records.map(r => [r.key, freshXref('H')]));
        for (const r of records) {
            lines.push(`0 ${xrefOf.get(r.key)} _HOUSE`);
            if (r.town) pushWrapped(lines, 1, 'PLAC', r.town);
            for (const n of r.numbers) {
                pushWrapped(lines, 1, '_NUM', n.house);
                const span = gedcomHouseSpan(n);
                if (span) lines.push(`2 DATE ${span}`);
            }
            if (r.name) pushWrapped(lines, 1, 'NAME', r.name);
            for (const s of r.same) lines.push(`1 _SAME ${xrefOf.get(s)}`);
            // Spec 170 U3: what else a person said, in the shape Strom Research confirmed.
            for (const k of r.notSame) pushWrapped(lines, 1, '_NOTSAME', k);
            if (r.location) {
                lines.push('1 _LOC', `2 LATI ${gedcomHouseLat(r.location.lat)}`, `2 LONG ${gedcomHouseLong(r.location.lng)}`, `2 _HOW ${r.location.how}`);
            }
            if (r.hideLocation) lines.push('1 _HIDE_LOC Y');
            for (const id of r.reveal) lines.push(`1 _REVEAL ${id}`);
            pushWrapped(lines, 1, '_STROM_KEY', r.key);
        }
    }

    // ==================== THE APP'S OWN RECORDS ====================
    // Lists of people, saved views (spec 168 U3, src/ged-lists.ts): each
    // with its id and time, its JSON as written (`_DATA`, cut on whole
    // characters, no @@), a deletion as `_DEL Y`.
    if (appRecords) {
        for (const [prefix, tag, items] of [['L', LIST_RECORD, gedcomListItems(data, refsOut, workingShaOf)], ['V', VIEW_RECORD, gedcomViewItems(data, refsOut)]] as const) {
            for (const item of items) {
                lines.push(`0 ${freshXref(prefix)} ${tag}`);
                pushWrapped(lines, 1, '_STROM_ID', item.id);
                lines.push(`1 _UPD ${item.upd}`);
                if (item.data === undefined) lines.push('1 _DEL Y');
                else pushRawValue(lines, 1, '_DATA', item.data);
            }
        }
    }
    // The "not an error" marks (the app's own file: the research keeps them by /quality).
    if (noErrMarks) {
        for (const m of gedcomNoErrItems(data, refsOut)) {
            lines.push(`0 ${freshXref('N')} ${NOTERR_RECORD}`);
            pushWrapped(lines, 1, 'TYPE', m.kind);
            for (const x of m.persons) lines.push(`1 _PERS ${x}`);
            if (m.subject) pushWrapped(lines, 1, '_SUBJ', m.subject);
            lines.push(`1 _AT ${m.at}`);
            if (m.by) lines.push(`1 _BY ${m.by}`);
        }
    }

    // ==================== TRAILER ====================
    lines.push('0 TRLR');
    yield;

    return {
        content: lines.join('\n'),
        stats: {
            individuals: personIdMap.size,
            families: partnershipIdMap.size + looseFamilies.length
        },
        // (A page of a research's record is answered by its record: not named apart.)
        xrefs: { persons: personIdMap, sources: recordPages.size ? new Map([...sourceIdMap].filter(([id]) => !recordPages.has(id))) : sourceIdMap },
        media: mediaCounts,
    };
}
