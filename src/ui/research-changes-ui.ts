/**
 * Changes per person (A2): what the user changed since the research's
 * version, person by person — "What will be sent" before a send, "What was
 * written" after one. The base is the copy of the research's version kept in
 * this browser (research-copy.ts), refreshed whenever the tree takes a version
 * from the research or the research writes a send. A copy that no longer
 * matches the tree's tie (another path moved the base) is not used.
 */

import { askErrorCode, contentFingerprint, fingerprintLike, researchLinkMark } from '../research-link.js';
import { askErrorPassed, commonAskCode } from './help-ask-ui.js';
import { researchActionLabel } from './research-open-mark.js';
import { canvasBusy } from './canvas-busy.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { collectHouses, houseOfId, houseTitle, type TreeHouse } from '../houses.js';
import { HouseId, Person, PersonId, StromData, TreeId } from '../types.js';
import { formatLiveClock } from '../live-time.js';
import {
    ChangeKind, PersonChange, diffByPerson, baseCopy, type BaseCopy, diffOther, otherRowCount, previewInexact, previewNothing, stillNotWritten, OtherChanges, SourceChange, CoupleChange,
    SourceChangeKind, CoupleChangeKind, PlaceChange, VariantChange, SentOtherRow, sentOtherRows, sanitizeSentOtherRow, withRetractedRows,
    sourceAppOnly, coupleAppOnly, placesAppOnly, variantsAppOnly, lineageAppOnly, pairNotWritten, RESEARCH_UNREAD_KINDS,
    NotWrittenItem, PairedNotWritten, withWrittenMedia, MEDIA_APP_READ_KINDS, gateMediaChanges, docSentRows, type MediaWrites,
    splitPersonAppOnly, personAppOnly, sendCounts, type SendCounts,
} from '../research-changes.js';
import { lifeEventLabel } from '../person-sources.js';
import { researchKeepsAppMedia, researchMarkNone, MATERIAL_LINKS_FEATURE, applySyncIds, type SyncAsk, type SyncRemovedItem, type SyncMediaWritten, type ExportXrefs, type AdoptIds } from '../research-link.js';
import { showcaseOffAttrs } from './sample-why.js';
import { deletedSourcesToSend, sourceRestoreOffered } from '../source-retract.js';
import { gedcomTagEventType } from '../ged-parser.js';
import { foreignSendCheck, researchRefsOf } from '../research-foreign-send.js';
import { yearOf } from '../dates.js';
import { saveResearchCopy, loadResearchCopy, saveResearchPrevCopy, loadResearchPrevCopy } from '../research-copy.js';
import { RESEARCH_COPY_FP_KEY, RESEARCH_PREV_COPY_FP_KEY } from '../storage-keys.js';
import { researchAutoState, patchResearchAutoState, noteResearchSendPreviewSkipped, isBridgelessWindow } from '../research-device.js';
import { researchSendMode, personsByResearchRefs, lastBridgeStatus, researchStatusNow } from './research-sync-ui.js';
import { isThisDevice } from '../device-client.js';
import { researchFactLabel } from './person-research-ui.js';
import { uiModule } from './module.js';
import { surnamesReadByResearch, lineageReadByResearch, lineNamesReadByResearch } from './surname-suggest-ui.js';
import { returnFocusAfterViewer } from './sources.js';
import { shownNameOrEmpty } from '../person-name.js';
import { isPeopleList } from '../list-kinds.js';
import { listDisplayName } from '../person-lists.js';
import { mergedInFile, type MergedPerson } from '../merged-persons.js';
import { addDeletedSent, deletedByRow, deletedThings, type DeletedThing } from '../deleted-things.js';
import { filesNotTaken, toldDifferences, type ToldDifference, type ToldKind } from '../files-told.js';
import { withoutSharedNumber, withoutAsked, withoutAskedSources, ofOneFact } from '../shared-number.js';
import { deletedLine, deletionsTakenByResearch, toldRowText } from './deleted-things-ui.js';
import { imgStateOf, smallPortraitHtml, type ImgState, shownPhoto } from './image-slot.js';
import { personPhotoKey } from './person-photo-model.js';
import { personInitials } from '../initials.js';
import { IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT, copyWithImages, pendingFromNotes, type ImageFill } from '../image-loads.js';
import { withoutFiles } from '../research-files.js';

const PANEL_ID = 'research-changes-panel';
/** The fingerprint the kept copy stands for (the tie's base, or the written send's). */
const FP_KEY = RESEARCH_COPY_FP_KEY;
/** The fingerprint of the copy before the last written send (the base again once that send is taken back). */
const FP_PREV_KEY = RESEARCH_PREV_COPY_FP_KEY;
/** What the last written send carried, person by person (for "What was written"). */
const WRITTEN_KEY = 'strom-research-written:';
/** At most this many kinds on a row, then "+ N more". */
const KINDS_SHOWN = 3;
/** At most this many people kept for "What was written". */
const WRITTEN_MAX = 200;
/** A section of "What will be sent" up to this many rows shows them all; a longer one its first GROUP_HEAD, then "+ N more". */
const GROUP_ALL = 5;
const GROUP_HEAD = 3;
/** "+ N more" adds this many rows (a section's, an expanded list's). */
const GROUP_STEP = 50;
/** An expanded list of places or surname variants shows this many first. */
const DETAIL_HEAD = 20;

/** A version of the research kept here, and the fingerprint it stands for (base null: none kept). */
interface HeldCopy { treeId: string; base: StromData | null; fp: string }
/** The copy of the open tree's research version, as loaded. */
let copy: HeldCopy | null = null;
/** The copy before the last written send replaced it (loaded with `copy`). */
let prevCopy: HeldCopy | null = null;
/** The very copies above as this browser's storage has them (confirmed); null: not stored yet. */
let stored: { copy: HeldCopy | null; prev: HeldCopy | null } | null = null;
/**
 * The copy of a large tree was let go while the tree is as its research has it (spec 160 E3: a second tree of 28,000
 * people in memory for nothing): read again from storage once something is to be compared. `fp`: what it stands for.
 */
let released: { treeId: string; fp: string } | null = null;
/** From this many people the copy is let go. */
const LET_GO_FROM = 3000;
/** Read for a comparison, the copy stays this long after the tree is in step again (edits come one after another). */
const LET_GO_AFTER_MS = 60_000;
let letGoTimer: ReturnType<typeof setTimeout> | null = null;
/** Trees whose copies are asked about while in step too (researchKeptSendForeign): theirs stay. */
const copiesAsked = new Set<string>();
let loading: string | null = null;
let loadingDone: Promise<void> | null = null;
let memo: { treeId: string; key: string; list: PersonChange[]; gone: DeletedThing[] } | null = null;
/** The research's numbers researchBaseRefs last found, for a tree (read again at its next call). */
let baseRefsRead: { treeId: string; refs: Set<string> } | null = null;
/** Counts the panel's closes: an open waiting for the copy goes on only while nothing closed or opened it meanwhile. */
let panelSeq = 0;
/** The research's version `of` without the files missing here that nobody took off (`keys`). */
let lostMemo: { of: StromData; keys: string; base: StromData } | null = null;
/** Trees whose images came here after their data: they may be the research's version again under another fingerprint (researchSettleImages). */
const imagesCame = new Set<string>();
/** The kept copies took images since they were stored. */
let copyUnsaved = false;
/** The changes beyond the people, against the base they were told from. */
let otherMemo: { base: StromData; key: string; other: OtherChanges } | null = null;
/** The changes beyond the people when the open tree is in step with the research: none. */
const NO_OTHER: OtherChanges = { sources: [], couples: [] };
/**
 * A send still pending in the research: its data and list, kept until it is
 * written; `stands`: the fingerprints the kept copy could stand for when it
 * went (the tie's base, the last written send's).
 */
const pendingSent = new Map<string, { fingerprint: string; data: StromData; list: PersonChange[] | null; other: SentOtherRow[]; stands: string[];
    /** It went to a research that keeps the tree's own files (`media.app`): what it wrote of them is its answer's word. */
    keepsMedia?: true;
    /** Something of the tree's files was not told as it is (the research does not write it, spec 102 §10). */
    older?: true;
    /** What it takes off, thing by thing (deletedThings). */
    gone?: DeletedThing[] }>();

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function storedFp(treeId: string): string {
    try { return localStorage.getItem(FP_KEY + treeId) ?? ''; } catch { return ''; }
}

function sanitizeChange(v: unknown): PersonChange | null {
    const r = v as Record<string, unknown> | null;
    if (!r || typeof r.personId !== 'string' || typeof r.name !== 'string' || !Array.isArray(r.kinds)) return null;
    return {
        personId: r.personId as PersonId, name: r.name.slice(0, 200),
        kinds: r.kinds.filter((k): k is ChangeKind => typeof k === 'string').slice(0, 20),
        ...(r.deleted === true ? { deleted: true } : {}),
        ...(r.deleted === true && typeof r.refn === 'string' && /^P\d{1,9}$/.test(r.refn) ? { refn: r.refn } : {}),
        ...(sanitizeMediaAt(r.mediaAt) ? { mediaAt: sanitizeMediaAt(r.mediaAt)! } : {}),
        ...(typeof r.mediaFrom === 'string' && r.mediaFrom ? { mediaFrom: r.mediaFrom.slice(0, 200) } : {}),
    };
}

function sanitizeMediaAt(v: unknown): PersonChange['mediaAt'] | null {
    const r = v as Record<string, unknown> | null;
    if (!r || typeof r !== 'object') return null;
    if (r.fact === 'birth' || r.fact === 'death') return { fact: r.fact };
    return typeof r.eventId === 'string' && r.eventId.length <= 80 ? { eventId: r.eventId } : null;
}

/**
 * "What was written": the last written send's people and its rows beyond them (null: none kept); `more`:
 * changes of the tree's own files it wrote beyond those rows (more than its answer listed, or none named here).
 */
export function researchWrittenList(treeId: string): { at: string; list: PersonChange[]; other: SentOtherRow[]; more: number; older?: true } | null {
    try {
        const raw = localStorage.getItem(WRITTEN_KEY + treeId);
        if (!raw) return null;
        const p = JSON.parse(raw) as { at?: unknown; list?: unknown; other?: unknown; more?: unknown; older?: unknown };
        if (typeof p.at !== 'string' || !Array.isArray(p.list)) return null;
        return {
            at: p.at, list: p.list.map(sanitizeChange).filter((c): c is PersonChange => !!c),
            other: Array.isArray(p.other) ? p.other.slice(0, WRITTEN_MAX).map(sanitizeSentOtherRow).filter((r): r is SentOtherRow => !!r) : [],
            more: typeof p.more === 'number' && p.more > 0 ? Math.min(Math.floor(p.more), 1_000_000) : 0,
            ...(p.older === true ? { older: true as const } : {}),
        };
    } catch {
        return null;
    }
}

function storeWritten(treeId: string, at: string, list: PersonChange[], other: SentOtherRow[] = [], more = 0, older = false): void {
    try {
        localStorage.setItem(WRITTEN_KEY + treeId, JSON.stringify({ at, list: list.slice(0, WRITTEN_MAX), ...(older ? { older: true } : {}),
            ...(other.length ? { other: other.slice(0, WRITTEN_MAX) } : {}),
            // Rows not kept count with the rest.
            ...(more + Math.max(0, list.length - WRITTEN_MAX) + Math.max(0, other.length - WRITTEN_MAX) > 0
                ? { more: more + Math.max(0, list.length - WRITTEN_MAX) + Math.max(0, other.length - WRITTEN_MAX) } : {}) }));
    } catch { /* not kept */ }
}

/** Forget what this browser keeps of a tree's changes (the tree deleted). */
export function forgetResearchChanges(treeId: string): void {
    try {
        localStorage.removeItem(FP_KEY + treeId);
        localStorage.removeItem(FP_PREV_KEY + treeId);
        localStorage.removeItem(WRITTEN_KEY + treeId);
    } catch { /* nothing kept */ }
    if (copy?.treeId === treeId) copy = null;
    if (prevCopy?.treeId === treeId) prevCopy = null;
    if (released?.treeId === treeId) released = null;
    if (baseRefsRead?.treeId === treeId) baseRefsRead = null;
    pendingSent.delete(treeId);
}

/** The labels of a row's kinds: at most three, then "+ N more". `ch`: the person's row (where a file went, which source it left). */
export function changeKindsText(kinds: readonly ChangeKind[], ch?: Pick<PersonChange, 'personId' | 'mediaAt' | 'mediaFrom'>): string {
    const c = strings.changes;
    const label: Record<ChangeKind, string> = {
        added: c.kindAdded, deleted: c.kindDeleted, name: c.kindName, gender: c.kindGender, birth: c.kindBirth, death: c.kindDeath,
        marriage: c.kindMarriage, event: c.kindEvent, godparent: c.kindGodparent, witness: c.kindWitness,
        citation: c.kindCitation, source: c.kindSource, photo: c.kindPhoto, photoRemoved: c.kindPhotoRemoved, attachment: c.kindAttachment,
        attachmentRemoved: c.kindAttachmentRemoved, attachmentEdited: c.kindSourceAttachment, note: c.kindNote, parents: c.kindParents, other: c.kindOther,
        attachmentTitle: c.kindAttachmentTitle,
        attachmentAt: c.kindAttachmentAt(mediaAtLabel(ch)),
        attachmentFrom: ch?.mediaFrom ? c.kindAttachmentFrom(ch.mediaFrom) : c.kindAttachmentRemoved,
    };
    return kindsLine(kinds.map(k => label[k]));
}

/** The fact or event a person's file was put at, as its label (the row's `mediaAt`; unknown: the events' word). */
function mediaAtLabel(ch: Pick<PersonChange, 'personId' | 'mediaAt'> | undefined): string {
    const at = ch?.mediaAt;
    if (at?.fact) return strings.events.types[at.fact];
    const ev = at?.eventId ? DataManager.getPerson(ch!.personId)?.events?.find(e => e.id === at.eventId) : undefined;
    return ev ? lifeEventLabel(ev) : strings.changes.kindEvent;
}

/** At most three labels, then "+ N more". */
function kindsLine(labels: readonly string[]): string {
    const c = strings.changes;
    const shown = labels.slice(0, KINDS_SHOWN);
    return [...shown, ...(labels.length > KINDS_SHOWN ? [c.more(labels.length - KINDS_SHOWN)] : [])].join(' · ');
}

/** The labels of a source row's kinds. */
export function sourceKindsText(kinds: readonly SourceChangeKind[]): string {
    const c = strings.changes;
    const label: Record<SourceChangeKind, string> = {
        added: c.kindSourceAdded, deleted: c.kindSourceDeleted, title: c.kindTitle, transcript: c.kindTranscript, page: c.kindPage, note: c.kindNote,
        excerptAdded: c.kindExcerptAdded, excerptRemoved: c.kindExcerptRemoved, attachment: c.kindSourceAttachment, doc: c.kindSourceDoc, other: c.kindOther,
    };
    return kindsLine(kinds.map(k => label[k]));
}

/** The labels of a couple row's kinds. */
export function coupleKindsText(kinds: readonly CoupleChangeKind[]): string {
    const c = strings.changes;
    const label: Record<CoupleChangeKind, string> = {
        childOrder: c.kindChildOrder, mainMarriage: c.kindMainMarriage, marriageEvidence: c.kindMarriageEvidence, singleParent: c.kindSingleParent,
        photo: c.kindCouplePhoto, photoRemoved: c.kindPhotoRemoved, attachment: c.kindAttachment, attachmentRemoved: c.kindAttachmentRemoved,
        attachmentEdited: c.kindSourceAttachment,
    };
    return kindsLine(kinds.map(k => label[k]));
}

/** A person's name for a row beyond the people ("?" stand-in: "unknown parent"); `data` first, then `base`. */
function rowPersonName(id: PersonId, data: StromData, base?: StromData | null): string {
    const p: Person | undefined = data.persons[id] ?? base?.persons[id];
    if (!p) return '?';
    if (p.isPlaceholder) return strings.changes.unknownParent;
    return shownNameOrEmpty(p) || `${p.firstName} ${p.lastName}`.trim() || '?';
}

/** The context line of a source row: who cites it. */
function sourceContext(ch: SourceChange, data: StromData): string {
    const c = strings.changes;
    if (ch.deleted || ch.attachmentOnly) return '';
    if (ch.citedBy.persons > 0) return c.citedPersons(ch.citedBy.persons);
    if (ch.citedBy.couple) return c.citedCouple(rowPersonName(ch.citedBy.couple[0], data), rowPersonName(ch.citedBy.couple[1], data));
    return c.citedNone;
}

/** Coordinates as a row shows them ("50.071, 15.208"; none: "–"). */
function coordText(p: PlaceChange): string {
    return p.lat === undefined || p.lon === undefined ? '–' : `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}`;
}

/** The one row of places / surname variants: a summary and a toggle expanding its list. */
/**
 * The kinds of change the research does not read: the spelling groups are
 * read by a research that says `surnames.read` (spec 021 §4.4).
 */
function researchUnread(readsSurnames: boolean, readsLineage = false, keepsMedia = false, readsLineNames = false): ReadonlySet<string> {
    if (!readsSurnames && !readsLineage && !keepsMedia && !readsLineNames) return RESEARCH_UNREAD_KINDS;
    const out = new Set(RESEARCH_UNREAD_KINDS);
    if (readsSurnames) out.delete('variants');
    if (readsLineage) out.delete('lineage');
    if (readsLineNames) out.delete('lineNames');
    // A research that keeps the tree's own files (`media.app`, spec 108 K2.6): a source's attachments and a couple's photo are written there.
    if (keepsMedia) for (const k of MEDIA_APP_READ_KINDS) out.delete(k);
    return out;
}

function summaryRow(key: 'places' | 'variants', labelHtml: string, context: string, toggle: string, appOnly = false): string {
    return `<li class="research-changes-row is-summary" data-kind="${key}"><span class="research-changes-icon is-ring" aria-hidden="true"></span>`
        + `<span class="research-changes-text">${rowLine(`<span class="research-changes-name">${labelHtml}</span>`, '', appOnly)}`
        + (context ? `<span class="research-changes-ctx">${esc(context)}</span>` : '')
        + `<button type="button" class="link-button research-changes-toggle" data-toggle="${key}" aria-expanded="false"`
        + ` aria-controls="research-changes-detail-${key}">${esc(toggle)}</button>`
        + `<ul class="research-changes-detail" id="research-changes-detail-${key}" hidden></ul></span></li>`;
}

/** The person a couple row centres the tree on: its first partner (the other when the first is gone or a stand-in). */
function coupleFocus(ch: CoupleChange, data: StromData): PersonId | null {
    const ok = (id: PersonId): boolean => !!data.persons[id] && !data.persons[id].isPlaceholder;
    return ok(ch.p1) ? ch.p1 : ok(ch.p2) ? ch.p2 : null;
}

/** The reasons an older research says in `why`, by the code that says the same (`person.removed`: removed). */
const NW_TODAY_WHY: Record<string, string> = { kept: 'kept', report: 'report', pick: 'pick', 'person.removed': 'removed', takenBack: 'takenBack' };

/**
 * The research's kinds of a removal: something gone, a person removed, a person taken off an event (`fact.part`; never
 * `fact.part.note`), a citation taken off, a source retracted, a file's place taken off (`media.*.removed`, `media.unlink`).
 */
const REMOVAL_KINDS = /(\.gone|\.uncite|\.removed|^fact\.part|^source\.retract|^media\.unlink)$/;

/**
 * A change the research only noted (`why: report`), by its kind: "removed here
 * only" for a removal alone (a person, a name, a fact, a child or partner gone,
 * a person taken off an event, a citation taken off); a child's relationship and any other kind their own
 * words. Without a kind (an item kept before kinds were kept): the removal's
 * words, as before.
 */
export function reportReason(kind: string | undefined): string {
    const s = strings.sync;
    if (!kind || REMOVAL_KINDS.test(kind)) return deletionsTakenByResearch() ? s.notWrittenGone : s.notWrittenReport;
    if (kind === 'child.relation') return s.notWrittenReportRelation;
    return s.notWrittenReportNoted;
}

/** Is it about a person an earlier send removed there (`why: removed`)? The research names it at every send that still has them. */
export function isRemovedNw(item: NotWrittenItem): boolean {
    return (item.code ? NW_TODAY_WHY[item.code] : item.why) === 'removed';
}

/**
 * Whether this window knew of the removal, as the research says it (`params.window`): `other` = it did not, the
 * person was removed elsewhere meanwhile; `unknown` = the window did not say what it has loaded, so never that it
 * was elsewhere. An older research says neither: by whose earlier send, this browser's or another's, as it keeps
 * that send; not known: by an earlier send (1222).
 */
function removedReason(item: NotWrittenItem): string {
    const s = strings.sync;
    if (item.params?.window === 'other') return s.notWrittenRemovedMeanwhile;
    if (item.params?.window === 'unknown') return s.notWrittenRemovedThere;
    const id = TreeManager.getActiveTreeMetadata()?.research?.id;
    const sends = id && item.removedBy ? (researchStatusNow(id) ?? lastBridgeStatus(id))?.sends : null;
    const client = sends?.find(r => r.input === item.removedBy)?.client;
    if (!client?.id) return s.notWrittenRemoved;
    return isThisDevice(client.id) ? s.notWrittenRemovedHere : s.notWrittenRemovedElsewhere;
}

/**
 * Why the research did not write a change, in the app's words: by its code
 * (`sync.notWritten.codes`; a code with today's reason — kept, pick, report,
 * a person removed — says today's), a code without a text of its own "not
 * taken" (a change it wanted to write and could not: its write failed), never
 * "nothing new"; without a code by the research's `why` as before.
 * `removedHere`: the person was removed here (kept: the removal undone there).
 */
export function nwReason(item: NotWrittenItem, removedHere = false): string {
    const s = strings.sync;
    const code = item.code ?? '';
    const why = code ? NW_TODAY_WHY[code] ?? '' : item.why;
    if (why === 'kept') return removedHere ? s.notWrittenKeptUndone : s.notWrittenKept;
    if (why === 'report') return reportReason(item.kind);
    if (why === 'pick') return s.notWrittenPick;
    if (why === 'removed') return removedReason(item);
    if (code === 'gone' && deletionsTakenByResearch()) return s.notWrittenGone;
    if (!code) return strings.changes.noReason;
    // A file that could not be read (spec 108): its name or note (written as it came), or its data (not written).
    // A source deleted here and not retracted (spec 117 §4): by the research's `why`.
    const key = code === 'media.unreadable' ? `${code}.${item.params?.part === 'text' ? 'text' : 'data'}`
        : code === 'source.retract-skipped' ? `${code}:${item.params?.why ?? item.params?.retractWhy ?? ''}` : code;
    const own = Object.prototype.hasOwnProperty.call(s.nw, key) ? s.nw[key] : '';
    if (own) return own;
    // What the research wanted to write and could not (`record.none` …): its write failed.
    return item.skipped ? s.nw['write.failed'] : s.nwUnknown;
}

/**
 * What a not-written change is about by its kind (spec 195 §3), for the
 * research's `gone` and `pick`: a story (`story.changed`, `story.gone`), a
 * source's author, archive or note, an attachment's details (`media.edit`: those
 * of title, kind, date, note it named in `params.fields`, else none named).
 * '' for any other kind or code: the row as before.
 */
export function nwWhatText(item: NotWrittenItem): string {
    const code = item.code ?? '';
    if (code !== 'gone' && code !== 'pick') return '';
    const w = strings.sync.nwWhat;
    switch (item.kind) {
        case 'story.changed': case 'story.gone': return w.story;
        case 'source.author': return w.sourceAuthor;
        case 'source.archive': return w.sourceArchive;
        case 'source.note': return w.sourceNote;
        case 'media.edit': {
            const named = (item.params?.fields ?? '').split(',').map(f => f.trim())
                .filter((f, i, all) => Object.prototype.hasOwnProperty.call(w.field, f) && all.indexOf(f) === i);
            return w.media(named.map(f => w.field[f]));
        }
        default: return '';
    }
}

/**
 * A fact as a not-written row names it: its label, with the year where the
 * tree has the fact ("Birth 1851"; a person's event when the person has one
 * of that kind, the couple's marriage and divorce).
 */
export function nwFactText(fact: string, data: StromData, personId: PersonId | null, coupleId: string | null): string {
    const tag = fact.toUpperCase();
    // The event's name as a label ("Marriage", cs "Sňatek", pl "Ślub"), not the in-a-sentence form of typesOf (cs "sňatku").
    const label = tag === 'MARR' ? strings.table.evKind.marriage : tag === 'DIV' ? strings.table.evKind.divorce : researchFactLabel(tag);
    const p = personId ? data.persons[personId] : undefined;
    const ps = coupleId ? data.partnerships?.[coupleId as keyof typeof data.partnerships] : undefined;
    let date: string | undefined;
    if (p) {
        if (tag === 'BIRT') date = p.birthDate;
        else if (tag === 'DEAT') date = p.deathDate;
        else {
            const type = gedcomTagEventType(tag);
            const of = type ? (p.events ?? []).filter(e => e.type === type && e.date) : [];
            if (of.length === 1) date = of[0].date;
        }
    } else if (ps) {
        if (tag === 'MARR') date = ps.startDate;
        else if (tag === 'DIV') date = ps.endDate;
    }
    const year = yearOf(date);
    return year !== null ? `${label} ${year}` : label;
}

/**
 * The parts of a not-written row with a code: the person (or the couple
 * "{man} and {woman}"), the fact (or what it is about by its kind: a story, a
 * source's author …, `nwWhatText`), the source — each when known, the missing
 * ones left out; with neither a person nor a source "Change" leads.
 * `person`/`source`: what the name opens here (a person removed here: none).
 */
export function nwRowParts(row: Extract<PairedNotWritten, { type: 'coded' }>, data: StromData): {
    who: { name: string; personId: PersonId | null; deleted?: true } | null; fact: string; source: { id: string; title: string } | null;
    /** More sources the change cited (a new citation of several), after `source`; absent = none. */
    more?: { id: string; title: string }[];
} {
    const n = row.item;
    let who: { name: string; personId: PersonId | null; deleted?: true } | null = null;
    const p = row.personId ? data.persons[row.personId] : undefined;
    if (row.deleted) who = { name: row.deleted.name, personId: null, deleted: true };
    else if (p) who = { name: shownNameOrEmpty(p) || n.name || '', personId: row.personId };
    else if (n.name) who = { name: n.name, personId: null };
    else if (row.couple) {
        const ps = data.partnerships?.[row.couple as keyof typeof data.partnerships];
        const a = ps ? data.persons[ps.person1Id] : undefined;
        const b = ps ? data.persons[ps.person2Id] : undefined;
        // The man first ("{man} and {woman}"), else as the couple has them.
        const [first, second] = a && b && a.gender !== 'male' && b.gender === 'male' ? [b, a] : [a, b];
        const names = [first, second].filter((x): x is Person => !!x && !x.isPlaceholder).map(x => shownNameOrEmpty(x)).filter(Boolean);
        if (names.length) {
            const focus = [first, second].find(x => !!x && !x.isPlaceholder);
            who = { name: names.length === 2 ? strings.changes.coupleName(names[0], names[1]) : names[0], personId: focus ? focus.id : null };
        }
    }
    // What it is about by its kind (a story, a source's author …), else its fact.
    const fact = nwWhatText(n) || (n.fact ? nwFactText(n.fact, data, p ? row.personId : null, p ? null : row.couple) : '');
    const source = row.sourceId ? { id: row.sourceId, title: row.title } : null;
    return { who, fact, source, ...(row.alsoCited?.length ? { more: row.alsoCited.map(c => ({ ...c })) } : {}) };
}

/**
 * The sent state with the research's numbers the open tree took from the
 * send's answer (`numbers`, by the sent file's xrefs): only those the tree
 * has now, so the copy and the tree never differ by a number alone.
 */
function numbersTaken(sent: StromData, treeId: TreeId, numbers?: { xrefs: ExportXrefs; ids: AdoptIds }): StromData {
    if (!numbers || DataManager.getCurrentTreeId() !== treeId) return sent;
    const now = DataManager.getData();
    const persons = new Map([...numbers.xrefs.persons].filter(([id, xref]) => {
        const refn = numbers.ids.persons[xref];
        return !!refn && now.persons[id as PersonId]?.refn?.trim() === refn;
    }));
    const sources = new Map([...numbers.xrefs.sources].filter(([id, xref]) => {
        const refn = numbers.ids.sources[xref];
        return !!refn && now.sources?.[id]?.refn?.trim() === refn;
    }));
    if (!persons.size && !sources.size) return sent;
    return applySyncIds(sent, { persons, sources }, numbers.ids).data;
}

/** The research's words about a source deleted here or retracted there (spec 117 §4). */
const SOURCE_NW_CODES: ReadonlySet<string> = new Set(['source.retract-skipped', 'source.retracted']);
/** A research source id by its number (S42 = S0042); '' when it is none. */
const refNum = (id: string | undefined): string => (id && /^S\d{1,9}$/.test(id) ? String(Number(id.slice(1))) : '');
/** The research's source a not-written item is about (its `source`, else `params.source`), '' when none. */
function nwSourceRef(n: NotWrittenItem): string {
    const id = refNum(n.source) ? n.source! : n.params?.source ?? '';
    return refNum(id) ? id : '';
}

/**
 * Restoring a retracted source after its row (spec 117 §4): `now` — the
 * action, through the bridge (no mark); `later` — said after the reason
 * (the bridge not running, or a research without the gate).
 */
type RestoreOffer = 'now' | 'later' | '';

/**
 * "What will be sent" right after a merge (spec 134 11a): its lead and note, the two buttons' words.
 * The lead says the numbers of the list below it (null: the exact list cannot be told).
 */
export interface MergeSendWords {
    lead: (counts: SendCounts | null) => string;
    note: string;
    keep: string;
    go: string;
}

function restoreTail(ref: string, title: string, restore: RestoreOffer): string {
    return restore === 'now' && ref
        ? `<button type="button" class="link-button research-changes-restore" data-restore-source="${esc(ref)}" data-title="${esc(title)}">${esc(strings.changes.restoreSource)}</button>`
        : '';
}

/**
 * A not-written row about a source alone (spec 117 §4: a source deleted here
 * not retracted, or one retracted there): "Source · title" and the reason.
 * The title from the tree, else as the send carried it, else its id.
 */
function nwSourceRow(row: Extract<PairedNotWritten, { type: 'coded' }>, data: StromData, sentOther: readonly SentOtherRow[], restore: RestoreOffer): string {
    const c = strings.changes;
    const n = row.item;
    const ref = nwSourceRef(n);
    const inTree = ref ? Object.entries(data.sources ?? {}).find(([, src]) => refNum(src.refn?.trim()) === refNum(ref)) : undefined;
    const sent = ref ? sentOther.find(r => r.type === 'source' && refNum(r.refn) === refNum(ref)) : undefined;
    const title = inTree?.[1].title?.trim() || sent?.title || row.title || ref || c.unnamedOne;
    const name = inTree
        ? `<button type="button" class="research-changes-name" data-source="${esc(inTree[0])}">${esc(title)}</button>`
        : `<span class="research-changes-name${sent?.deleted ? ' is-deleted' : ''}">${esc(title)}</span>`;
    const why = nwReason(n) + (restore === 'later' ? ` · ${c.restoreLater}` : '');
    return `<li class="research-changes-row is-not-written" data-kind="source" data-code="${esc(n.code ?? '')}"${ref ? ` data-ref="${esc(ref)}"` : ''}>`
        + `<span class="research-changes-icon is-warn" aria-hidden="true">!</span>`
        + `<span class="research-changes-text">${rowLine(name, c.typeSource, false)}`
        + `<span class="research-changes-why">${esc(why)}</span>${restoreTail(ref, title, restore)}</span></li>`;
}

/** An app's own record the research did not keep (`kind: app.record`, spec 168): `app.unreadable`, `app.tooLarge`. */
export function isAppRecordNw(n: NotWrittenItem): boolean {
    return (n.code ?? '').startsWith('app.');
}

/**
 * The record an `app.record` item is about (`params.kind` list | view,
 * `params.id`): its type and the name the tree shows ('' when the tree no
 * longer has it, or it has no name).
 */
export function nwAppRecordParts(n: NotWrittenItem, data: StromData): { type: string; name: string } {
    const c = strings.changes;
    const id = n.params?.id ?? '';
    if (n.params?.kind === 'view') {
        const view = id ? (data.tableViews ?? []).find(v => v.id === id) : undefined;
        return { type: c.typeView, name: view?.name?.trim() ?? '' };
    }
    const list = id ? (data.personLists ?? []).find(l => l.id === id) : undefined;
    return { type: list && !isPeopleList(list) ? strings.deletedThings.list : c.typeList, name: list ? listDisplayName(list).trim() : '' };
}

/** A not-written row of the app's own record: "list of people · its name" and the reason (it stays only here). */
function nwAppRecordRow(row: Extract<PairedNotWritten, { type: 'coded' }>, data: StromData): string {
    const { type, name } = nwAppRecordParts(row.item, data);
    const label = `<span class="research-changes-name">${esc(name || strings.changes.unnamedOne)}</span>`;
    return `<li class="research-changes-row is-not-written" data-kind="app-record" data-code="${esc(row.item.code ?? '')}">`
        + `<span class="research-changes-icon is-warn" aria-hidden="true">!</span>`
        + `<span class="research-changes-text">${rowLine(label, type, false)}`
        + `<span class="research-changes-why">${esc(nwReason(row.item))}</span></span></li>`;
}

/** One of the facts a shared number stands for: whose and which ("Jan Novák, Birth 1850"). */
function eitherText(f: NonNullable<NotWrittenItem['either']>[number], data: StromData): string {
    return whoFact(f.ref.startsWith('P') ? { person: f.ref } : { family: f.ref }, f.fact, f.name ?? '', data).filter(Boolean).join(', ');
}

/** A person or a couple of the research by its number and one of its facts, in the tree's words: [who, fact]. */
function whoFact(of: { person?: string; family?: string }, fact: string, name: string, data: StromData): [string, string] {
    const item: NotWrittenItem = { person: of.person ?? '', name, fact, why: '', code: 'gone', ...(of.family ? { family: of.family } : {}) };
    const row = pairNotWritten([item], data, []).rows[0];
    if (row?.type !== 'coded') return [name, fact ? researchFactLabel(fact) : ''];
    const parts = nwRowParts(row, data);
    return [parts.who?.name || name || of.person || of.family || '', fact ? nwFactText(fact, data, row.personId, row.couple) : ''];
}

/** A question the last write left about something deleted here: whose, what, and where it is decided. */
function askRow(a: SyncAsk, data: StromData): string {
    const c = strings.changes;
    const [who, fact] = whoFact(a, a.fact ?? '', '', data);
    const what = [a.gone && a.gone !== 'fact' ? c.goneWhat[a.gone] ?? c.goneWhat.other : '', fact === a.fact ? '' : fact].filter(Boolean).join(' · ');
    const hit = a.person ? Object.values(data.persons).find(p => p.refn?.trim() === a.person) : undefined;
    const name = hit ? `<button type="button" class="research-changes-name" data-person="${esc(hit.id)}">${esc(who)}</button>`
        : `<span class="research-changes-name">${esc(who || '?')}</span>`;
    return `<li class="research-changes-row is-ask" data-kind="ask" data-ask="${esc(a.id)}"><span class="research-changes-icon is-warn" aria-hidden="true">?</span>`
        + `<span class="research-changes-text">${name}${what ? `<span class="research-changes-kinds">${esc(what)}</span>` : ''}</span></li>`;
}

/** A not-written row with a code: "person · fact · source" and its reason below (`restore`: a retracted source's, §4). */
function nwCodedRow(row: Extract<PairedNotWritten, { type: 'coded' }>, data: StromData, restore: RestoreOffer = ''): string {
    const { who, fact, source, more } = nwRowParts(row, data);
    const parts: string[] = [];
    if (who) {
        parts.push(who.personId
            ? `<button type="button" class="research-changes-name" data-person="${esc(who.personId)}">${esc(who.name)}</button>`
            : `<span class="research-changes-name${who.deleted ? ' is-deleted' : ''}">${esc(who.name)}</span>`);
    } else if (row.item.either?.length) {
        // Which of the two facts of one number it was is not known: both named.
        parts.push(`<span class="research-changes-name">${esc(strings.changes.unnamedOne)}</span>`,
            `<span class="research-changes-fact">${row.item.either.map(f => esc(eitherText(f, data))).join(' / ')}</span>`);
    } else if (!source) {
        parts.push(`<span class="research-changes-name">${esc(strings.changes.unnamedOne)}</span>`);
    }
    if (fact) parts.push(`<span class="research-changes-fact">${esc(fact)}</span>`);
    // A file's word (`media.*`): the file by its name or title, as the research names it.
    const file = (row.item.code ?? '').startsWith('media.') ? row.item.params?.name?.trim() ?? '' : '';
    if (file) parts.push(`<span class="research-changes-fact">${esc(file)}</span>`);
    for (const src of source ? [source, ...(more ?? [])] : []) {
        parts.push(`<button type="button" class="research-changes-name" data-source="${esc(src.id)}">${esc(src.title)}</button>`);
    }
    return `<li class="research-changes-row is-not-written" data-kind="coded" data-code="${esc(row.item.code ?? '')}">`
        + `<span class="research-changes-icon is-warn" aria-hidden="true">!</span>`
        + `<span class="research-changes-text"><span class="research-changes-line is-parts">${parts.join('<span class="research-changes-sep">·</span>')}</span>`
        + `<span class="research-changes-why">${esc(nwReason(row.item, !!row.deleted) + (restore === 'later' ? ` · ${strings.changes.restoreLater}` : ''))}</span>`
        + `${restoreTail(nwSourceRef(row.item), source?.title ?? '', restore)}</span></li>`;
}

/** A not-written row without a code: the person, source or place, what of it, and the reason. */
function nwPlainRow(row: Exclude<PairedNotWritten, { type: 'coded' }>, data: StromData, sentOther: readonly SentOtherRow[]): string {
    const c = strings.changes;
    const n = row.item;
    const why = nwReason(n, row.type === 'person' && !!row.deleted);
    let name: string;
    let what = '';
    let type = '';
    if (row.type === 'person') {
        const id = row.personId;
        const p = id ? data.persons[id] : undefined;
        const who = p ? shownNameOrEmpty(p) : row.deleted?.name || n.name || n.person;
        what = n.fact ? researchFactLabel(n.fact) : '';
        name = id && p
            ? `<button type="button" class="research-changes-name" data-person="${esc(id)}">${esc(who)}</button>`
            : `<span class="research-changes-name">${esc(who || '?')}</span>`;
    } else if (row.type === 'source') {
        type = c.typeSource;
        const sent = sentOther.find(r => r.type === 'source' && r.id === row.sourceId);
        what = sent ? sourceKindsText(sent.kinds as SourceChangeKind[]) : '';
        name = `<button type="button" class="research-changes-name" data-source="${esc(row.sourceId)}">${esc(row.title)}</button>`;
    } else {
        type = c.typePlaces;
        name = `<span class="research-changes-name">${esc(row.place)}</span>`;
    }
    return `<li class="research-changes-row is-not-written" data-kind="${row.type}"><span class="research-changes-icon is-warn" aria-hidden="true">!</span>`
        + `<span class="research-changes-text">${rowLine(name, type, false)}${what ? `<span class="research-changes-kinds">${esc(what)}</span>` : ''}`
        + `<span class="research-changes-why">${esc(why)}</span></span></li>`;
}

/** The changes not written that the research did not name, in one row. */
function nwUnnamedRow(n: number): string {
    const c = strings.changes;
    return `<li class="research-changes-row is-not-written"><span class="research-changes-icon is-warn" aria-hidden="true">!</span>`
        + `<span class="research-changes-text"><span class="research-changes-name">${esc(c.unnamed(n))}</span>`
        + `<span class="research-changes-why">${esc(c.noReason)}</span></span></li>`;
}

/** A row's name line: a grey type before it (rows of mixed kinds), the "app only" tag after it. */
function rowLine(nameHtml: string, type: string, appOnly: boolean): string {
    if (!type && !appOnly) return nameHtml;
    const c = strings.changes;
    return `<span class="research-changes-line">${type ? `<span class="research-changes-type">${esc(type)}</span>` : ''}${nameHtml}`
        + (appOnly ? `<span class="research-changes-tag" title="${esc(c.appOnlyTitle)}">${esc(c.appOnly)}</span>` : '') + '</span>';
}

/** A person's row: a ring before a send, a tick once written. `appOnly`: the research does not write any of it (its tag). */
function personRowOf(ch: PersonChange, mode: 'send' | 'written', appOnly = false, gone: readonly DeletedThing[] = [], merged = ''): string {
    const name = ch.deleted || !DataManager.getPerson(ch.personId)
        ? `<span class="research-changes-name is-deleted">${esc(ch.name)}</span>`
        : `<button type="button" class="research-changes-name" data-person="${esc(ch.personId)}">${esc(ch.name)}</button>`;
    return `<li class="research-changes-row" data-kind="person">`
        + `<span class="research-changes-icon ${mode === 'written' ? 'is-check' : 'is-ring'}" aria-hidden="true">${mode === 'written' ? '✓' : ''}</span>`
        + `<span class="research-changes-text">${rowLine(name, '', appOnly)}<span class="research-changes-kinds">${esc(merged ? strings.changes.mergedInto(merged) : changeKindsText(ch.kinds, ch))}</span>${goneHtml(gone)}</span>`
        + photoPic(ch) + '</li>';
}

/** The name of the person `ch`'s was merged into here ('' when it was not): the research takes it as that person, not as deleted. */
function mergedNameIn(merges: readonly MergedPerson[], ch: PersonChange, data: StromData): string {
    const num = (ref: string | undefined): number => Number(/^P(\d{1,9})$/.exec(ref?.trim() ?? '')?.[1] ?? NaN);
    const m = ch.deleted ? merges.find(x => num(x.from) === num(ch.refn)) : undefined;
    const into = m && Object.values(data.persons).find(p => num(p.refn) === num(m.into));
    return into ? rowPersonName(into.id, data) : '';
}

/** A place's point or a word about a house the research took away, by its name ('' for anything else). */
function removedSpotText(r: SyncRemovedItem, data: StromData): string {
    const what = strings.changes.goneWhat[r.what] ?? strings.changes.goneWhat.other;
    if (r.house) {
        const h = houseOfId(collectHouses(data), r.house as HouseId);
        return `${what} ${data.houses?.[r.house]?.name?.trim() || (h ? houseTitle(h) : '') || r.house.split('|').filter(Boolean).join(' ')}`;
    }
    return r.place ? `${what} ${r.place}` : '';
}

/** What a row's change takes off, thing by thing (it goes to the research and is taken away there, or asked about). */
const goneHtml = (things: readonly DeletedThing[]): string => things.length ? `<span class="research-changes-gone">${esc(deletedLine(things, true))}</span>` : '';

/**
 * A changed portrait's 30 px preview at the row's end (spec 102 §10; a
 * removed one has none). One still on its way: the initials under the veil;
 * one that did not come: the initials (spec 116 §5).
 */
function photoPic(ch: PersonChange): string {
    if (!ch.kinds.includes('photo') || ch.deleted) return '';
    const person = DataManager.getPerson(ch.personId);
    return changePicHtml(person, person ? imgStateOf(personPhotoKey(person.id), !!person.photo) : 'none');
}

/** photoPic's preview of `person` with its portrait's state (none: the photo, or nothing). */
export function changePicHtml(person: Pick<Person, 'firstName' | 'lastName' | 'photo'> & { id?: string } | null | undefined, state: ImgState): string {
    if (!person) return '';
    return smallPortraitHtml('research-changes-pic', person.id ? shownPhoto(personPhotoKey(person.id as PersonId), person.photo) : person.photo, personInitials(person.firstName, person.lastName), state, undefined,
        person.id ? ` data-pic-person="${esc(person.id)}"` : '');
}

/** The previews of the open list again as their portraits now are (an image came, or did not). */
function refreshChangePics(): void {
    document.querySelectorAll<HTMLElement>('.research-changes-pic[data-pic-person]').forEach(el => {
        const person = DataManager.getPerson(el.dataset.picPerson as PersonId);
        const html = person ? changePicHtml(person, imgStateOf(personPhotoKey(person.id), !!person.photo)) : '';
        if (el.outerHTML !== html) el.outerHTML = html;
    });
}
if (typeof window !== 'undefined') {
    window.addEventListener(IMAGES_ARRIVED_EVENT, refreshChangePics);
    window.addEventListener(IMAGES_STATE_EVENT, refreshChangePics);
}

/**
 * A row beyond the people as a written send carried it: its type, its name (a source or a couple still in the
 * tree as a link), its kinds. `appOnly`: in the quiet section of what the research does not read (no tick).
 */
function otherRowOf(r: SentOtherRow, as: 'written' | 'appOnly', data: StromData): string {
    const c = strings.changes;
    let name: string;
    let type: string;
    let kinds = '';
    if (r.type === 'person') {
        // A person's files a research without `media.app` does not write: the person (a link while in the tree), the files' kinds.
        type = '';
        kinds = changeKindsText(r.kinds as ChangeKind[]);
        name = data.persons[r.id as PersonId]
            ? `<button type="button" class="research-changes-name" data-person="${esc(r.id)}">${esc(rowPersonName(r.id as PersonId, data))}</button>`
            : `<span class="research-changes-name is-deleted">${esc(r.title)}</span>`;
    } else if (r.type === 'source' && r.deleted && r.retracted) {
        // Deleted here in edit mode and retracted by the write (spec 117 §4).
        type = c.sourceDeleted;
        kinds = c.retracted;
        name = `<span class="research-changes-name is-deleted">${esc(r.title)}</span>`;
    } else if (r.type === 'source') {
        type = c.typeSource;
        kinds = sourceKindsText(r.kinds as SourceChangeKind[]);
        name = !r.deleted && data.sources?.[r.id]
            ? `<button type="button" class="research-changes-name" data-source="${esc(r.id)}">${esc(data.sources[r.id].title?.trim() || r.title)}</button>`
            : `<span class="research-changes-name${r.deleted ? ' is-deleted' : ''}">${esc(r.title)}</span>`;
    } else if (r.type === 'couple') {
        type = c.typeCouple;
        kinds = coupleKindsText(r.kinds as CoupleChangeKind[]);
        const label = r.p1 && r.p2 ? c.coupleName(rowPersonName(r.p1, data), rowPersonName(r.p2, data)) : '?';
        const focus = r.p1 && r.p2 && !r.deleted ? coupleFocus({ partnershipId: r.id, p1: r.p1, p2: r.p2, kinds: [] }, data) : null;
        name = focus
            ? `<button type="button" class="research-changes-name" data-couple="${esc(focus)}">${esc(label)}</button>`
            : `<span class="research-changes-name">${esc(label)}</span>`;
    } else if (r.type === 'places') {
        type = c.typePlaces;
        name = `<span class="research-changes-name">${esc(c.placesRow(r.count ?? 0))}</span>`;
    } else if (r.type === 'lineage') {
        type = c.typeLineage;
        name = `<span class="research-changes-name">${esc(c.lineageRow(r.count ?? 0))}</span>`;
    } else {
        type = c.typeVariants;
        name = `<span class="research-changes-name">${esc(c.variantsRow(r.count ?? 0))}</span>`;
        kinds = r.surname ? c.variantsOf(r.surname) : '';
    }
    const icon = as === 'written'
        ? '<span class="research-changes-icon is-check" aria-hidden="true">✓</span>'
        : '<span class="research-changes-icon is-ring" aria-hidden="true"></span>';
    return `<li class="research-changes-row" data-kind="${r.type}">${icon}`
        + `<span class="research-changes-text">${rowLine(name, type, false)}${kinds ? `<span class="research-changes-kinds">${esc(kinds)}</span>` : ''}</span></li>`;
}


export const researchChangesMethods = uiModule({
    /**
     * Keep `data` as the research's version of a tree (a load, a hand-over,
     * a written send). `fp` is the fingerprint the tie counts as the base
     * (default: the tie's own, set just before). `copied`: the copy of `data`
     * already made (baseCopy, a phone makes it in parts).
     */
    researchKeepCopy(treeId: TreeId, data: StromData, fp?: string, copied?: StromData): void {
        const base = fp ?? TreeManager.getTreeMetadata(treeId)?.research?.fingerprint ?? '';
        const kept = copied ?? baseCopy(data);
        copy = { treeId, base: kept, fp: base };
        // A new base (a load, a hand-over): no send of the old one can be taken back into it.
        if (prevCopy?.treeId === treeId) prevCopy = null;
        memo = null;
        try {
            localStorage.setItem(FP_KEY + treeId, base);
            localStorage.removeItem(FP_PREV_KEY + treeId);
        } catch { /* the copy is not trusted next time */ }
        this.researchCopiesStored(treeId, [saveResearchCopy(treeId, kept, base, true, copied !== undefined)]);
    },

    /**
     * What changed in the open tree since the research's version, person by
     * person; null when it is not known (no copy kept, still loading, or the
     * copy no longer stands for the tie's base). Cached until the next edit.
     */
    researchChangesNow(): PersonChange[] | null {
        const b = this.researchChangesBase();
        if (!b) return null;
        if (b === 'same') return [];
        const { treeId, base, key } = b;
        if (memo && memo.treeId === treeId && memo.key === key) return memo.list;
        const data = DataManager.getData();
        const list = diffByPerson(base, data);
        const gone = deletedThings(base, data);
        // A thing deleted at a person nothing else tells of has a row all the same.
        const rows = new Set<string>(list.map(ch => ch.personId));
        // The one comparison beyond the people, kept for the panel that asks for it next (1224: it was made twice).
        const couples = new Set((this.researchOtherNow()?.couples ?? []).map(ch => ch.partnershipId as string));
        for (const id of deletedByRow(gone.filter(t => !t.coupleId || !couples.has(t.coupleId)), rows, data, base).keys()) {
            const p = rows.has(id) ? undefined : data.persons[id as PersonId];
            if (p) list.push({ personId: p.id, name: shownNameOrEmpty(p) || rowPersonName(p.id, data), kinds: ['other'] });
        }
        if (list.length > rows.size) list.sort((x, y) => x.name.localeCompare(y.name));
        memo = { treeId, key, list, gone };
        if (!list.length && !gone.length && imagesCame.has(treeId)) this.researchStandsAgain(treeId);
        return list;
    },

    /**
     * Images of the research came into the open tree (`fills`, just written
     * there): the versions of it kept here take them too — the copy, the one
     * before it, the send on its way —, so they never count as changes made
     * here. `moved`: the fingerprint of the tie the tree still stood on,
     * before → after; a copy standing for it stands for the new one.
     */
    researchCopyTakeImages(treeId: TreeId, fills: readonly ImageFill[], moved: { from: string; to: string } | null): void {
        const tree = DataManager.getData();
        imagesCame.add(treeId);
        this.researchForgetFingerprint();
        const sending = pendingSent.get(treeId);
        if (sending) sending.data = copyWithImages(sending.data, fills, tree);
        const take = (): void => {
            const taken = <T extends NonNullable<typeof copy>>(c: T): T => {
                if (c.treeId !== treeId || !c.base) return c;
                const base = copyWithImages(c.base, fills, tree);
                const fp = moved && c.fp === moved.from ? moved.to : c.fp;
                if (base === c.base && fp === c.fp) return c;
                copyUnsaved = true;
                return { ...c, base, fp };
            };
            if (copy) copy = taken(copy);
            if (prevCopy) prevCopy = taken(prevCopy);
            memo = null;
        };
        // The copy not read yet (the page opened again while they came): once it is.
        this.researchReadCopy(treeId);
        if (loading === treeId && loadingDone) void loadingDone.then(take);
        else take();
    },

    /** The kept copies stored with the images they took (when the tree is stored with them). */
    researchStoreCopyImages(treeId: TreeId): void {
        if (!copyUnsaved || copy?.treeId !== treeId) return;
        copyUnsaved = false;
        try {
            if (copy.base) localStorage.setItem(FP_KEY + treeId, copy.fp);
            if (prevCopy?.treeId === treeId) localStorage.setItem(FP_PREV_KEY + treeId, prevCopy.fp);
        } catch { /* not trusted next time */ }
        this.researchCopiesStored(treeId, [
            ...(copy.base ? [saveResearchCopy(treeId, copy.base, copy.fp, true)] : []),
            ...(prevCopy?.treeId === treeId && prevCopy.base ? [saveResearchPrevCopy(treeId, prevCopy.base, prevCopy.fp)] : []),
        ]);
    },

    /**
     * After images of the research came into tree `treeId` (else nothing is
     * looked at): the tree as the research has it once more, though an edit
     * was sent or taken back meanwhile, is noted so (researchStandsAgain) —
     * asked before anything goes there by itself.
     */
    researchSettleImages(treeId: TreeId): void {
        if (imagesCame.has(treeId) && DataManager.getCurrentTreeId() === treeId) this.researchChangesNow();
    },

    /**
     * The open tree differs in nothing from the kept copy, but the tie's
     * fingerprint is that of the tree before its images came: the tie (or the
     * written send the copy stands for) follows, so nothing is sent again.
     */
    researchStandsAgain(treeId: TreeId): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || copy?.treeId !== treeId || !copy.base || !copy.fp || (copy.base as BaseCopy).olderCopy) return;
        const data = DataManager.getData();
        const ofSent = link.sent?.state === 'written' && link.sent.fingerprint === copy.fp;
        if (!ofSent && (copy.fp !== link.fingerprint || link.sent?.state === 'pending')) return;
        const from = copy.fp;
        const to = contentFingerprint(data);
        if (to === from || contentFingerprint(baseCopy(data)) !== contentFingerprint(copy.base)) return;
        copy = { ...copy, fp: to };
        copyUnsaved = true;
        this.researchForgetFingerprint();
        this.researchFollowFingerprint(treeId, from, to);
        this.researchStoreCopyImages(treeId);
    },

    /** The tie and a written send standing for fingerprint `from` stand for `to`: the same state with its images in it. */
    researchFollowFingerprint(treeId: TreeId, from: string, to: string): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link) return;
        const ofSent = link.sent?.state === 'written' && link.sent.fingerprint === from;
        TreeManager.patchResearchLink(treeId, { ...(link.fingerprint === from ? { fingerprint: to } : {}),
            ...(ofSent ? { sent: { ...link.sent!, fingerprint: to } } : {}) });
        const st = researchAutoState(treeId);
        patchResearchAutoState(treeId, { edits: undefined, unsentSince: undefined,
            ...(st.lastWritten?.fingerprint === from ? { lastWritten: { ...st.lastWritten, fingerprint: to } } : {}),
            ...(st.notWritten?.fingerprint === from ? { notWritten: { ...st.notWritten, fingerprint: to } } : {}),
            ...(st.deletedSaid?.fingerprint === from ? { deletedSaid: { ...st.deletedSaid, fingerprint: to } } : {}) });
    },

    /**
     * What changed in the open tree beyond the people (sources, couples,
     * places, surname variants) since the same base as researchChangesNow;
     * null when that is not known. Cached until the next edit.
     */
    researchOtherNow(): OtherChanges | null {
        const b = this.researchChangesBase();
        if (!b) return null;
        if (b === 'same') return NO_OTHER;
        if (otherMemo && otherMemo.base === b.base && otherMemo.key === b.key) return otherMemo.other;
        const other = diffOther(b.base, DataManager.getData()) ?? NO_OTHER;
        otherMemo = { base: b.base, key: b.key, other };
        return other;
    },

    /**
     * Rows "What will be sent" lists (people, and the rest: places and surname variants one each); null: not known.
     * `held`: how many of them are there only for what the last send left unwritten.
     */
    researchChangesCount(): { persons: number; other: number; held: number } | null {
        const list = this.researchChangesNow();
        if (!list) return null;
        const other = this.researchOtherNow();
        const treeId = DataManager.getCurrentTreeId();
        const w = treeId ? this.researchMediaWritesOf(treeId) : null;
        // Counted as the list shows them (spec 102 §10): what the research does not write is not promised.
        const g = w ? gateMediaChanges(list, other, w, { doc: true }) : { list, other };
        const held = treeId ? this.researchStillNotWritten(treeId, g.list, g.other) : null;
        return { persons: g.list.length + (held?.persons ?? 0),
            other: otherRowCount(g.other) + (treeId ? this.researchToldRows(treeId).length : 0) + (held?.rest ?? 0),
            held: (held?.persons ?? 0) + (held?.rest ?? 0) };
    },

    /**
     * What the last written send of the open tree did not write and the next one carries again (stillNotWritten);
     * null: nothing. None of it when the tree is where the research's version was loaded, or loaded since.
     */
    researchStillNotWritten(treeId: TreeId, list: readonly PersonChange[], other: OtherChanges | null): ReturnType<typeof stillNotWritten> | null {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const { notWritten: nw, lastWritten: lw } = researchAutoState(treeId);
        if (!link || !nw) return null;
        const ofSent = link.sent?.state === 'written' && link.sent.fingerprint === nw.fingerprint;
        const ofLast = link.sent?.state !== 'undone' && lw?.fingerprint === nw.fingerprint && !(Date.parse(lw.at) <= Date.parse(link.syncedAt));
        const fps = this.researchSyncFingerprints(treeId, link);
        if ((!ofSent && !ofLast) || fps.matchesBase) return null;
        // The research took nothing of it: the copy is still its version before, so the list has all of it already.
        if (fps.current === nw.fingerprint && list.length + otherRowCount(other) > 0) return null;
        const held = stillNotWritten(nw.items, nw.unexplained, DataManager.getData(), list, other, this.researchToldRows(treeId).map(d => d.key));
        return held.rows.length + held.unnamed > 0 ? held : null;
    },

    /** The houses' data, lists and views added, changed or taken off that a send of the open tree would tell the research of. */
    researchToldRows(treeId: TreeId): ToldDifference[] {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link) return [];
        const kinds = this.researchToldKinds(treeId, link);
        const own = (k: ToldKind) => k === 'house' || k === 'list';
        return toldDifferences(researchAutoState(treeId).filesTold, DataManager.getData(), { put: kinds.put.filter(own), off: kinds.off.filter(own) })
            // The ready-made list deleted, told as the list taken off already.
            .filter((d, _i, all) => d.key !== '~d|added30' || !all.some(o => o.key === '~l|added30'));
    },

    /** The people "What will be sent" lists: the changes per person as the research writes them (spec 102 §10); null: not known. */
    researchChangesShown(): PersonChange[] | null {
        const list = this.researchChangesNow();
        if (!list) return null;
        const treeId = DataManager.getCurrentTreeId();
        const w = treeId ? this.researchMediaWritesOf(treeId) : null;
        return w ? gateMediaChanges(list, null, w).list : list;
    },

    /**
     * The tree as the research last had it — the copy kept since the last
     * load or written send, the base of the changes per person (and of a
     * conflict's "sending comes first"): 'same' while the open tree is in step
     * with it; null when not known (no copy kept, still loading — the sync UI
     * is refreshed once it is —, or the copy no longer stands for the tie's base).
     */
    researchChangesBase(): 'same' | { treeId: TreeId; base: StromData; key: string } | null {
        // Another window of the app keeps no copy of the research's tree (it reads no storage): not known there.
        if (isBridgelessWindow()) return null;
        const ctx = this.researchSyncLink();
        if (!ctx) return null;
        const { treeId, link } = ctx;
        const gone = !copy || copy.treeId !== treeId;
        if (gone && (loading === treeId || released?.treeId !== treeId || released.fp !== link.fingerprint || storedFp(treeId) !== released.fp)) {
            this.researchReadCopy(treeId);
            return null;
        }
        const fps = this.researchSyncFingerprints(treeId, link);
        // A file, a house's data or a list added, changed or taken off: the fingerprint does not count it, a send is due.
        const told = this.researchUntold(treeId, link, DataManager.getData(), true)
            ? toldDifferences(researchAutoState(treeId).filesTold, DataManager.getData(), this.researchToldKinds(treeId, link)).map(d => `${d.how} ${d.key} ${researchAutoState(treeId).filesTold?.[d.key] ?? ''}`).join('\n') : '';
        // In step with the research: nothing to tell; a tree without a copy gets one now.
        if (fps.matchesBase && !told && !copy) return 'same';
        if (!copy || gone) {
            this.researchReadCopy(treeId);
            return null;
        }
        if (fps.matchesBase && !told) {
            this.researchLetCopyGoLater(treeId);
            if (!copy.base || copy.fp !== link.fingerprint) this.researchKeepCopy(treeId, DataManager.getData(), link.fingerprint);
            return 'same';
        }
        const written = link.sent?.state === 'written' ? link.sent.fingerprint : '';
        // The send that made the copy was taken back: the research stands where it was before it (R6 of the N1 round).
        const undone = link.sent?.state === 'undone' && copy.fp === link.sent.fingerprint && prevCopy?.treeId === treeId && prevCopy.base;
        const base = undone ? prevCopy!.base : copy.base;
        if (!undone && (!copy.base || !copy.fp || (copy.fp !== link.fingerprint && copy.fp !== written))) return null;
        if (!base) return null;
        // Files missing here that nobody took off stay in the research: never told as taken away (1223).
        const lost = this.researchLostOf(treeId, base);
        if (lost.length && (lostMemo?.of !== base || lostMemo.keys !== lost.join('\n'))) lostMemo = { of: base, keys: lost.join('\n'), base: withoutFiles(base, lost) };
        return { treeId, base: lost.length ? lostMemo!.base : base,
            key: `${undone ? 'u' : 'c'}:${fps.current}${told ? `:${told}` : ''}${lost.length ? `:lost ${lostMemo!.keys}` : ''}` };
    },

    /** Read the kept copies of the open tree unless they are here (the sync UI is refreshed once they are). */
    researchReadCopy(treeId: TreeId): void {
        if (copy?.treeId === treeId || loading === treeId || isBridgelessWindow() || this.researchSyncLink()?.treeId !== treeId) return;
        loading = treeId;
        const fp = storedFp(treeId);
        let prevFp = '';
        try { prevFp = localStorage.getItem(FP_PREV_KEY + treeId) ?? ''; } catch { /* not trusted */ }
        loadingDone = Promise.all([loadResearchCopy(treeId, fp), loadResearchPrevCopy(treeId, prevFp)]).then(([base, prev]) => {
            if (loading !== treeId) return;
            loading = null;
            loadingDone = null;
            copy = { treeId, base, fp };
            prevCopy = prev && prevFp ? { treeId, base: prev, fp: prevFp } : null;
            stored = { copy, prev: prevCopy };
            const again = released?.treeId === treeId;
            released = null;
            memo = null;
            this.researchSettleSame(treeId);
            this.refreshResearchSyncUi();
            // Read as the page opened, nothing to compare: not kept. Who waited for it goes first.
            if (!again && Object.keys(base?.persons ?? {}).length >= LET_GO_FROM) setTimeout(() => this.researchLetCopyGo(treeId), 0);
        });
    },

    /** The copies here are on their way to storage (`saves`): once all of them are there, a large tree in step lets them go. */
    researchCopiesStored(treeId: TreeId, saves: readonly Promise<boolean>[]): void {
        const of = { copy, prev: prevCopy };
        stored = null;
        released = null;
        void Promise.all(saves).then(all => {
            if (!all.every(Boolean) || copy !== of.copy || prevCopy !== of.prev) return;
            stored = of;
            this.researchLetCopyGo(treeId);
        });
    },

    /**
     * A large tree as its research has it: nothing is compared, so its copies leave the memory — only when storage has
     * the very same ones, and nothing (images on their way, a send) is about to change them (spec 160 E3).
     */
    researchLetCopyGo(treeId: TreeId): void {
        if (!copy?.base || !copy.fp || copy.treeId !== treeId || stored?.copy !== copy || stored.prev !== prevCopy) return;
        if (Object.keys(DataManager.getData().persons).length < LET_GO_FROM) return;
        if (copyUnsaved || loading || pendingSent.has(treeId) || copiesAsked.has(treeId) || document.getElementById('research-changes-panel')) return;
        const ctx = this.researchSyncLink();
        if (ctx?.treeId !== treeId || copy.fp !== ctx.link.fingerprint || storedFp(treeId) !== copy.fp) return;
        if (Object.keys(TreeManager.getTreeMetadata(treeId)?.pendingImages ?? {}).length) return;
        try {
            if (prevCopy && localStorage.getItem(FP_PREV_KEY + treeId) !== prevCopy.fp) return;
        } catch { return; }
        if (!this.researchSyncFingerprints(treeId, ctx.link).matchesBase || this.researchUntold(treeId, ctx.link, DataManager.getData(), true)) return;
        // Asked as the page is being left, with no time to read storage (researchBaseRefs).
        baseRefsRead = { treeId, refs: new Set([...researchRefsOf(copy.base), ...researchRefsOf(prevCopy?.base ?? null)]) };
        released = { treeId, fp: copy.fp };
        copy = null;
        prevCopy = null;
        stored = null;
        memo = null;
        lostMemo = null;
        otherMemo = null;
    },

    /** The same a while after the last look at a tree in step. */
    researchLetCopyGoLater(treeId: TreeId): void {
        if (!copy?.base || stored?.copy !== copy || Object.keys(DataManager.getData().persons).length < LET_GO_FROM) return;
        if (letGoTimer) clearTimeout(letGoTimer);
        letGoTimer = setTimeout(() => { letGoTimer = null; this.researchLetCopyGo(treeId); }, LET_GO_AFTER_MS);
    },

    /** The copy let go is here again (a send is about to say what it carries). */
    async researchCopyBack(treeId: TreeId): Promise<void> {
        if (released?.treeId === treeId) this.researchReadCopy(treeId);
        if (released?.treeId === treeId && loading === treeId && loadingDone) await loadingDone;
    },

    /**
     * The research's version the open tree builds on, while a source's note edited here may be unsent; null: nothing
     * unsent, or not known. A tree sent as it is and written there has none, whatever the research took of it (an
     * older one takes no note, 0 changes): the note is not kept over its version, so it is never sent again and again.
     */
    researchNotesBaseNow(): StromData | null {
        const sent = this.researchSyncLink()?.link.sent;
        const base = this.researchChangesBase();
        if (!base || base === 'same') return null;
        return sent?.state === 'written' && sent.fingerprint === contentFingerprint(DataManager.getData()) ? null : base.base;
    },

    /** The same of any tree (`data`: as it is now), waiting for the kept copy to be read. */
    async researchNotesBase(treeId: TreeId, data: StromData): Promise<StromData | null> {
        if (isBridgelessWindow()) return null;
        if (DataManager.getCurrentTreeId() === treeId && this.researchSyncLink()?.treeId === treeId) {
            await this.researchChangesReady();
            if (DataManager.getCurrentTreeId() === treeId) return this.researchNotesBaseNow();
        }
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || fingerprintLike(data, link.fingerprint) === link.fingerprint) return null;
        const written = link.sent?.state === 'written' ? link.sent.fingerprint : '';
        if (written && written === contentFingerprint(data)) return null;
        const fp = storedFp(treeId);
        if (link.sent?.state === 'undone' && fp === link.sent.fingerprint) {
            let prevFp = '';
            try { prevFp = localStorage.getItem(FP_PREV_KEY + treeId) ?? ''; } catch { /* not trusted */ }
            return prevFp ? loadResearchPrevCopy(treeId, prevFp) : null;
        }
        return fp && (fp === link.fingerprint || fp === written) ? loadResearchCopy(treeId, fp) : null;
    },

    /** The files of the research's version `base` that the open tree lacks though nobody took them off. */
    researchLostOf(treeId: TreeId, base: StromData): string[] {
        const data = DataManager.getData();
        const lost = TreeManager.researchFilesLost(treeId, data, pendingFromNotes(data, TreeManager.getTreeMetadata(treeId)?.pendingImages));
        if (lost !== 'unknown') return lost;
        // A tree of an older app: nothing says which, so all but those a step is known to have taken off.
        const told = researchAutoState(treeId).filesTold;
        return Object.keys(base.media ?? {}).filter(id => !data.media?.[id] && told?.[`${id}|`] !== true).map(id => `media:${id}`);
    },

    /** As researchChangesNow, waiting for the copy to load when it is not yet. */
    async researchChangesReady(): Promise<PersonChange[] | null> {
        const now = this.researchChangesNow();
        if (now !== null || !loadingDone) return now;
        await loadingDone;
        return this.researchChangesNow();
    },

    /**
     * The research's version is not what the kept copy says: the titles never
     * went there (B18-1). The copy standing for one of `from` becomes
     * `change(copy)` standing for `to`, so the changes per person show what
     * the research lacks. A copy not read yet is read first.
     */
    async researchRetagCopy(treeId: TreeId, from: readonly string[], to: string, change: (data: StromData) => StromData): Promise<void> {
        this.researchReadCopy(treeId);
        if (loading === treeId && loadingDone) await loadingDone;
        if (copy?.treeId !== treeId || !copy.base || !copy.fp || !from.includes(copy.fp)) return;
        copy = { treeId, base: change(copy.base), fp: to };
        memo = null;
        try { localStorage.setItem(FP_KEY + treeId, to); } catch { /* not trusted next time */ }
        this.researchCopiesStored(treeId, [saveResearchCopy(treeId, copy.base!, to)]);
    },

    /** The tree's research keeps the tree's own files (`media.app`, spec 108): its portraits, couples' photos and attachments. */
    researchKeepsMediaOf(treeId: TreeId): boolean {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        return !!link && researchKeepsAppMedia(this.researchStatusOf(link.id));
    },

    /** What the tree's research writes of its files (spec 102 §10); null: not known yet (its status not read), nothing held back. */
    researchMediaWritesOf(treeId: TreeId): MediaWrites | null {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const features = link ? this.researchStatusOf(link.id)?.features : null;
        if (!features) return null;
        return { photos: researchKeepsAppMedia({ features }), links: features.includes(MATERIAL_LINKS_FEATURE) };
    },

    /** A send is about to go: what it carries (for "What was written" once written). */
    researchNoteSending(treeId: TreeId, data: StromData, fingerprint: string): void {
        const now = DataManager.getCurrentTreeId() === treeId ? this.researchChangesNow() : null;
        const keepsMedia = this.researchKeepsMediaOf(treeId);
        // What the research does not write of the tree's files is not promised as written (spec 102 §10, R10 b).
        const w = this.researchMediaWritesOf(treeId);
        const gated = now && w ? gateMediaChanges(now, this.researchOtherNow(), w) : null;
        // The files at a person a research without `media.app` does not write: "app only", never "written".
        const split = gated ? splitPersonAppOnly(gated.list, w) : null;
        const list = split ? split.list : now;
        const other = list ? [...(split?.appOnly ?? []),
            ...sentOtherRows(gated ? gated.other : this.researchOtherNow(), researchUnread(surnamesReadByResearch(treeId), lineageReadByResearch(treeId), keepsMedia, lineNamesReadByResearch(treeId)))] : [];
        const gone = now && memo?.treeId === treeId && memo.list === now ? memo.gone : [];
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const stands = [link?.fingerprint ?? '', link?.sent?.state === 'written' ? link.sent.fingerprint : ''].filter(Boolean);
        pendingSent.set(treeId, { fingerprint, data: baseCopy(data), list, other, stands, ...(keepsMedia ? { keepsMedia: true as const } : {}),
            ...(gated?.older ? { older: true as const } : {}), ...(gone.length ? { gone } : {}) });
    },

    /** The people's rows of the send with this fingerprint: the one on its way, else the last one written; none known: []. */
    researchSentRows(treeId: TreeId, fingerprint: string): PersonChange[] {
        const p = pendingSent.get(treeId);
        return (p?.fingerprint === fingerprint ? p.list : null) ?? [];
    },

    /**
     * The research wrote the send with this fingerprint and took nothing new
     * from it (N40): its version is still the kept copy, which now stands for
     * this send as well (`fp`: the send's fingerprint now, when it changed
     * since), so the changes per person stay listed against it. Taken back,
     * the research stands where it stood: the same copy again.
     */
    researchNoteTookNothing(treeId: TreeId, fingerprint: string, fp = fingerprint): void {
        const p = pendingSent.get(treeId);
        if (!p || p.fingerprint !== fingerprint) return;
        pendingSent.delete(treeId);
        const retag = (): void => {
            // Only a copy that stood for the research's version when the send went.
            if (copy?.treeId !== treeId || !copy.base || !copy.fp || copy.fp === fp || !p.stands.includes(copy.fp)) return;
            prevCopy = { treeId, base: copy.base, fp: copy.fp };
            copy = { treeId, base: copy.base, fp };
            memo = null;
            try {
                localStorage.setItem(FP_PREV_KEY + treeId, prevCopy.fp);
                localStorage.setItem(FP_KEY + treeId, fp);
            } catch { /* not trusted next time */ }
            this.researchCopiesStored(treeId, [saveResearchPrevCopy(treeId, prevCopy.base!, prevCopy.fp), saveResearchCopy(treeId, copy.base!, fp)]);
        };
        // The copy not read yet: read now, retagged once it is.
        this.researchReadCopy(treeId);
        if (loading === treeId && loadingDone) {
            void loadingDone.then(() => { retag(); this.researchSettleSame(treeId); this.refreshResearchSyncUi(); });
        } else {
            retag();
        }
    },

    /**
     * The research took nothing of the last send because the version it holds (the kept copy) has all of it already:
     * the fingerprint had changed with no edit (1223, the marks of a deleted event gone once the page was opened
     * again). Noted as the same state sent again (ResearchSend.repeat), so it is no "not taken"; one the research
     * really left out differs from the copy and stays told (N38). True when it is so.
     */
    researchSettleSame(treeId: TreeId): boolean {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const sent = link?.sent;
        if (!link || !sent || sent.state !== 'written' || sent.changes !== 0 || (sent.conflicts ?? 0) > 0) return false;
        if (DataManager.getCurrentTreeId() !== treeId || copy?.treeId !== treeId || !copy.base || copy.fp !== sent.fingerprint) return false;
        // A file taken off here that the research still holds: the copy does not count files.
        if (filesNotTaken(researchAutoState(treeId).filesLeft)) return false;
        if (sent.repeat) return true;
        const data = DataManager.getData();
        if (this.researchSyncFingerprints(treeId, link).current !== sent.fingerprint) return false;
        // A copy of an older app that does not say what this tree has: not known.
        const base = copy.base as BaseCopy;
        const lineage = data.lineageOverrides;
        if (base.olderCopy || (!base.lineageOverrides && (lineage?.founders?.length || lineage?.notCarriers?.length || lineage?.names))) return false;
        if (contentFingerprint(baseCopy(data)) !== contentFingerprint(base)) return false;
        // Something of it is known not to be written, or is to be decided there: the copy is not what the research holds.
        if (researchAutoState(treeId).notWritten || this.researchSendsOpenConflicts(treeId, link) > 0 || (this.researchHeld(treeId)?.takeovers.length ?? 0) > 0) return false;
        TreeManager.patchResearchLink(treeId, { sent: { ...sent, repeat: true } });
        return true;
    },

    /**
     * The research wrote the send with this fingerprint: its data is the
     * research's version, its list what was written. `retagged`: the sent
     * state took the research's numbers since, so the copy is that state
     * under its fingerprint (the send's fingerprint now). `media`: what its
     * answer (or its record in `/status.sends`) says it wrote of the tree's
     * own files — for a send to a research that keeps them (`media.app`),
     * those rows are told by it alone (withWrittenMedia). `numbers`: the
     * research's numbers for what the send added (its answer's `ids`, by the
     * sent file's xrefs) — the copy carries those the open tree took, also
     * when the tree changed since the send (no `retagged`): a person added,
     * sent and then removed here is removed by its number there.
     */
    researchNoteWritten(treeId: TreeId, fingerprint: string, at: string, retagged?: { fingerprint: string; data: StromData },
        media?: { items: readonly SyncMediaWritten[]; count: number }, retracted: readonly string[] = [],
        numbers?: { xrefs: ExportXrefs; ids: AdoptIds }): void {
        const sent = pendingSent.get(treeId);
        if (!sent || sent.fingerprint !== fingerprint) return;
        pendingSent.delete(treeId);
        // What this write took off: loading the research's version later names what of it comes back (returningThings).
        if (sent.gone) patchResearchAutoState(treeId, { deletedSent: addDeletedSent(researchAutoState(treeId).deletedSent, sent.gone) });
        // The deleted sources the write retracted in the research (spec 117 §4): their rows say so.
        const p = retracted.length ? { ...sent, other: withRetractedRows(sent.other, retracted) } : sent;
        const saves: Promise<boolean>[] = [];
        // The copy it replaces: the research's version again if this send is taken back.
        if (copy?.treeId === treeId && copy.base && copy.fp) {
            prevCopy = { treeId, base: copy.base, fp: copy.fp };
            try { localStorage.setItem(FP_PREV_KEY + treeId, copy.fp); } catch { /* not trusted next time */ }
            saves.push(saveResearchPrevCopy(treeId, copy.base, copy.fp));
        }
        const base = retagged ? baseCopy(retagged.data) : numbersTaken(p.data, treeId, numbers);
        const fp = retagged?.fingerprint ?? fingerprint;
        copy = { treeId, base, fp };
        memo = null;
        try { localStorage.setItem(FP_KEY + treeId, fp); } catch { /* not trusted next time */ }
        this.researchCopiesStored(treeId, [...saves, saveResearchCopy(treeId, base, fp)]);
        if (p.keepsMedia && (p.list || media?.items.length || media?.count)) {
            // The research's numbers of the people, couples and sources it names: the tree now (the ids of this
            // send taken), else the state sent.
            const named = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : retagged?.data ?? p.data;
            const w = withWrittenMedia(p.list ?? [], p.other, media?.items ?? [], media?.count ?? 0, named,
                researchUnread(surnamesReadByResearch(treeId), lineageReadByResearch(treeId), true, lineNamesReadByResearch(treeId)));
            storeWritten(treeId, at, w.list, w.other, w.more, !!p.older);
        } else if (p.list) {
            storeWritten(treeId, at, p.list, p.other, 0, !!p.older);
        }
    },

    /**
     * The research's numbers of the people in its version the tree builds on:
     * those of the kept copy and of the one before the last written send (a
     * send that replaced the copy may itself not have been this tree's own).
     * null when no copy is kept. `now`: only what is read already (the page
     * is being left — no time to read storage).
     */
    async researchBaseRefs(treeId: TreeId, now = false): Promise<Set<string> | null> {
        let kept: (StromData | null)[];
        if (copy?.treeId === treeId) {
            kept = [copy.base, prevCopy?.treeId === treeId ? prevCopy.base : null];
        } else if (now) {
            // What an earlier read found; the open tree's copy read for the next time.
            if (DataManager.getCurrentTreeId() === treeId) this.researchChangesBase();
            return baseRefsRead?.treeId === treeId ? baseRefsRead.refs : null;
        } else {
            let prevFp = '';
            try { prevFp = localStorage.getItem(FP_PREV_KEY + treeId) ?? ''; } catch { /* not trusted */ }
            kept = await Promise.all([loadResearchCopy(treeId), prevFp ? loadResearchPrevCopy(treeId, prevFp) : Promise.resolve(null)]);
        }
        if (!kept.some(Boolean)) return null;
        const refs = new Set<string>();
        for (const data of kept) for (const ref of researchRefsOf(data)) refs.add(ref);
        baseRefsRead = { treeId, refs };
        return refs;
    },

    /**
     * Whether the send with one of these fingerprints, kept here as the
     * research's version once it was written, was not the tree's own: checked
     * against the other kept copy (foreignSendCheck). null when not known —
     * neither copy is that send, there is no other, or they are not read yet
     * (read now; the sync UI is refreshed once they are).
     */
    researchKeptSendForeign(treeId: TreeId, fingerprints: readonly string[]): boolean | null {
        const fps = fingerprints.filter(Boolean);
        if (!fps.length) return null;
        if (copy?.treeId !== treeId) {
            copiesAsked.add(treeId);
            this.researchReadCopy(treeId);
            return null;
        }
        const prev = prevCopy?.treeId === treeId ? prevCopy : null;
        const pair: [typeof prev, typeof prev][] = [[copy, prev], [prev, copy]];
        for (const [sent, other] of pair) {
            if (!sent?.base || !other?.base || !fps.includes(sent.fp)) continue;
            return foreignSendCheck(researchRefsOf(other.base), sent.base).foreign;
        }
        return null;
    },

    /** "Ask the agent about Strom", once under what was not written (spec 099): with the reason's code when all rows have one. */
    researchChangesAskHtml(items: readonly NotWrittenItem[], unexplained: number): string {
        if (this.helpAskState() !== 'link') return '';
        const h = strings.helpAsk;
        const code = commonAskCode(items, unexplained);
        return '<div class="research-changes-ask">'
            + `<button type="button" class="link-button" data-act="ask"${code ? ` data-code="${esc(code)}"` : ''} aria-describedby="research-changes-ask-note">`
            + `${researchActionLabel(h.label, researchLinkMark('ask'), { size: 12 })}</button>`
            + `<p class="research-changes-ask-note" id="research-changes-ask-note">${esc(`${h.short} ${askErrorPassed(code)}`)}</p></div>`;
    },

    // ==================== THE PANEL ====================

    /** Open "What will be sent" / "What was written" under the toolbar's button (or the ⋯ button). */
    showResearchChanges(mode: 'send' | 'written', opts: { confirm?: boolean; inexact?: boolean; merge?: MergeSendWords } = {}, waited = false): void {
        this.closeActionsMenu();
        this.closeResearchChanges();
        const ctx = this.researchSyncLink();
        if (!ctx) return;
        // The copy of the research's version not read yet (the first ask after a page load): opened once it is,
        // so the list is the one shown before the reload, not "cannot be told exactly". A close or another
        // open meanwhile wins.
        if (mode === 'send' && !waited && !opts.inexact && this.researchChangesNow() === null && loading === ctx.treeId && loadingDone) {
            const seq = panelSeq;
            void loadingDone.then(() => { if (panelSeq === seq) this.showResearchChanges(mode, opts, true); });
            return;
        }
        const c = strings.changes;
        const s = strings.sync;
        const clock = (iso: string | undefined): string => {
            const t = iso ? Date.parse(iso) : NaN;
            return Number.isFinite(t) ? formatLiveClock(t, Date.now(), getCurrentLanguage()) : '';
        };
        const auto = researchSendMode(ctx.link) === 'auto';
        const data = DataManager.getData();
        const merges = mergedInFile(ctx.link.mergedPersons ?? [], data);
        const mergedName = (ch: PersonChange): string => mergedNameIn(merges, ch, data);
        let list: PersonChange[];
        let title: string;
        let sub: string;
        let foot = '';
        let footPair = false;
        let notWrittenHtml = '';
        let filesWaitHtml = '';
        let writtenHead = '';
        let moreWritten = 0;
        let moreWrittenPeople = true;
        let writtenRows: string[] = [];
        let appOnlyRows: string[] = [];
        let other: OtherChanges | null = null;
        let inexact = false;
        let olderMedia = false;
        let deletedNote = '';
        let told: ToldDifference[] = [];
        if (mode === 'written') {
            this.researchNoteWrittenSeen(ctx.treeId);
            const w = researchWrittenList(ctx.treeId);
            const st = researchAutoState(ctx.treeId);
            const lw = st.lastWritten;
            list = w?.list ?? [];
            const sentOther = w?.other ?? [];
            // Changes of the tree's own files beyond the rows (more than the answer listed, or none named here).
            const mediaMore = w?.more ?? 0;
            olderMedia = !!w?.older;
            title = c.writtenTitle(clock(w?.at ?? lw?.at));
            const k = lw?.changes ?? list.length;
            const conflicts = lw?.conflicts ?? 0;
            sub = conflicts ? `${s.changesN(k)} · ${s.conflictsN(conflicts)}` : s.changesN(k);
            // What the research does not read stays in the app: a quiet section of its own, never "written".
            const appOnly = sentOther.filter(r => r.appOnly);
            let written = docSentRows(sentOther.filter(r => !r.appOnly), !!this.researchMediaWritesOf(ctx.treeId)?.links);
            // What the research did not write (its `applied`, not what went, V-J): first, amber, with its reason;
            // the people, sources and couples it named are not listed as written.
            const nw = st.notWritten && (st.notWritten.fingerprint === ctx.link.sent?.fingerprint || st.notWritten.fingerprint === lw?.fingerprint) ? st.notWritten : null;
            let quiet = false;
            // The archive still holds what this send did not write: its version can be loaded at once.
            let keptHere = false;
            const deletedSaid = st.deletedSaid && [ctx.link.sent?.fingerprint, lw?.fingerprint].includes(st.deletedSaid.fingerprint) ? st.deletedSaid : null;
            if (nw) {
                if (!nw.seen) patchResearchAutoState(ctx.treeId, { notWritten: { ...nw, seen: true } });
                // A person this send removed here is paired by its number there: the window had it.
                const paired = pairNotWritten(nw.items, data, list);
                const named = new Set<string>();
                // A retracted source can be restored there (§4): the action once per source, while the bridge runs.
                const restoreNow = sourceRestoreOffered();
                const restoreSaid = new Set<string>();
                const restoreOf = (n: NotWrittenItem): RestoreOffer => {
                    const ref = nwSourceRef(n);
                    if (n.code !== 'source.retracted' || !ref || restoreSaid.has(refNum(ref))) return '';
                    restoreSaid.add(refNum(ref));
                    return restoreNow ? 'now' : 'later';
                };
                const items = paired.rows.map(row => {
                    const n = row.item;
                    // Kept there, or removed there by another window: the research's version (without them) at once.
                    if (n.why === 'kept' || n.why === 'removed') keptHere = true;
                    if (row.type === 'coded') {
                        // Named by its code (`sync.notWritten.codes`): "person · fact · source", the reason by the code.
                        // A file's word (`media.*`: kept at the person, its name unreadable) leaves the rest written.
                        const ofFile = (n.code ?? '').startsWith('media.');
                        // One fact not written since its number is another's too: the rest of the person's row is (withoutSharedNumber).
                        if (row.personId && !ofFile && !ofOneFact(n)) named.add(row.personId);
                        if (row.sourceId && !ofFile) named.add(`source:${row.sourceId}`);
                        if (SOURCE_NW_CODES.has(n.code ?? '') && nwSourceRef(n)) named.add(`ref:${refNum(nwSourceRef(n))}`);
                        if (SOURCE_NW_CODES.has(n.code ?? '') && !n.person && !n.fact && !n.family) return nwSourceRow(row, data, sentOther, restoreOf(n));
                        if (isAppRecordNw(n)) return nwAppRecordRow(row, data);
                        return nwCodedRow(row, data, restoreOf(n));
                    }
                    if (row.type === 'person' && row.personId) named.add(row.personId);
                    if (row.type === 'source') named.add(`source:${row.sourceId}`);
                    return nwPlainRow(row, data, sentOther);
                });
                const unnamed = nw.unexplained + paired.unnamed;
                if (unnamed > 0) items.push(nwUnnamedRow(unnamed));
                const m = nw.items.length + nw.unexplained;
                notWrittenHtml = `<div class="research-changes-section is-warn">${esc(c.notWrittenSection(m))}</div><ul class="research-changes-list">${items.join('')}</ul>`
                    + this.researchChangesAskHtml(nw.items, nw.unexplained);
                // A removal without a number left unpaired while the research kept a person the file lacks: never "written".
                const unsure = new Set<string>(paired.unsure);
                list = withoutSharedNumber(list, nw.items, data).filter(ch => !named.has(ch.personId) && !unsure.has(ch.personId));
                written = written.filter(r => !(r.type === 'source' && (named.has(`source:${r.id}`) || (r.deleted && named.has(`ref:${refNum(r.refn)}`)))));
                // Places named as not written leave the written summary (its count less those).
                const placesNot = paired.rows.filter(row => row.type === 'places').length;
                if (placesNot) {
                    written = written.flatMap(r => r.type !== 'places' ? [r]
                        : (r.count ?? 0) > placesNot ? [{ ...r, count: (r.count ?? 0) - placesNot }] : []);
                }
                writtenHead = c.writtenSection(nw.written);
                sub = s.writtenCount(nw.written, m);
                quiet = true;
                this.refreshResearchSyncUi();
            }
            if (deletedSaid) {
                // Taken away there, asked about first, or left as decided before: what became of the things deleted here.
                const asks = this.researchDeletedAsks(ctx.treeId);
                if (asks.length) {
                    list = withoutAsked(list, asks, data);
                    written = withoutAskedSources(written, asks, data);
                    notWrittenHtml += `<div class="research-changes-section is-warn" data-section="asks">${esc(c.asksSection(asks.length))}</div>`
                        + `<ul class="research-changes-list" data-group="asks">${asks.map(a => askRow(a, data)).join('')}</ul>`;
                    foot += `<button type="button" class="research-sync-link" data-act="waiting">${esc(s.showInWaiting)}</button>`;
                    writtenHead ||= c.writtenSection(k);
                    sub += ` · ${s.asksToDecide(asks.length)}`;
                }
                // (A place's point and a word about a house have no row of a person: named here.)
                const spots = deletedSaid.removed.map(r => removedSpotText(r, data)).filter(Boolean);
                deletedNote = [deletedSaid.removedCount ? [s.goneRemovedN(deletedSaid.removedCount), spots.join(' · ')].filter(Boolean).join(' · ') : '', deletedSaid.kept.length ? s.goneKeptN(deletedSaid.kept.length) : '']
                    .filter(Boolean).map(t => `<p class="research-changes-note">${esc(t)}</p>`).join('');
            }
            writtenRows = [...list.map(ch => personRowOf(ch, 'written', false, [], mergedName(ch))), ...written.map(r => otherRowOf(r, 'written', data))];
            // Quiet rows after what was not written: the first three, then "and N more".
            if (quiet) {
                moreWritten = Math.max(0, writtenRows.length - 3);
                moreWrittenPeople = written.length === 0;
                writtenRows = writtenRows.slice(0, 3);
            }
            // Files written beyond the rows: "+ N more" under them.
            if (mediaMore > 0) {
                moreWritten += mediaMore;
                moreWrittenPeople = false;
            }
            appOnlyRows = appOnly.map(r => otherRowOf(r, 'appOnly', data));
            // Conflicts the same in an archive as in a research: a fact changed in both copies is one (F40).
            if (conflicts && this.researchDecideUrl(ctx.treeId)) {
                foot += `<button type="button" class="research-sync-link" data-act="decide">${this.researchSyncActionLabel('decideInResearch', s.decideInResearch)}</button>`;
            }
            if (keptHere) foot += `<button type="button" class="research-sync-link" data-act="loadNewer">${esc(s.loadVersion)}</button>`;
        } else {
            const now = this.researchChangesNow();
            other = now === null ? null : this.researchOtherNow();
            list = now ?? [];
            // What the research does not write of the tree's files is not promised (spec 102 §10): one sentence says so.
            const w = this.researchMediaWritesOf(ctx.treeId);
            if (w) {
                const g = gateMediaChanges(list, other, w, { doc: true });
                list = g.list;
                other = g.other;
                olderMedia = g.older;
            }
            title = c.willSendTitle;
            // Changed since the research last had the tree: its version loaded, or the last send it wrote
            // (also when a later send is still on its way or was taken back).
            const lastSent = ctx.link.sent?.state === 'written' ? ctx.link.sent.closedAt ?? ctx.link.sent.at : '';
            const since = [lastSent, researchAutoState(ctx.treeId).lastWritten?.at ?? '', ctx.link.syncedAt]
                .filter(t => Number.isFinite(Date.parse(t))).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
            const toldN = this.researchToldRows(ctx.treeId).length;
            // What the last send left unwritten goes again with this one: rows of its own, never "in step".
            const held = this.researchStillNotWritten(ctx.treeId, list, other);
            const n = list.length + (held?.persons ?? 0);
            const o = otherRowCount(other) + toldN + (held?.rest ?? 0);
            if (held) {
                const rows = held.rows.map(row => row.type !== 'coded' ? nwPlainRow(row, data, [])
                    : SOURCE_NW_CODES.has(row.item.code ?? '') && !row.item.person && !row.item.fact && !row.item.family ? nwSourceRow(row, data, [], '')
                    : isAppRecordNw(row.item) ? nwAppRecordRow(row, data) : nwCodedRow(row, data));
                if (held.unnamed) rows.push(nwUnnamedRow(held.unnamed));
                notWrittenHtml = `<div class="research-changes-section is-warn" data-section="again">${esc(c.againSection(held.rows.length + held.unnamed))}</div>`
                    + `<ul class="research-changes-list" data-group="again">${rows.join('')}</ul>`
                    + `<p class="research-changes-inexact" data-note="again">${esc(c.againNote)}</p>`;
                const nw = researchAutoState(ctx.treeId).notWritten;
                if (nw && !nw.previewed) patchResearchAutoState(ctx.treeId, { notWritten: { ...nw, previewed: true } });
            }
            // In step with the research: its version just loaded, or the last send written (or waiting in its
            // inbox) and nothing edited since.
            const sent = ctx.link.sent;
            const fps = this.researchSyncFingerprints(ctx.treeId, ctx.link);
            const inStep = (fps.matchesBase || (!!sent && (sent.state === 'written' || sent.state === 'pending') && fps.current === sent.fingerprint))
                && !this.researchUntold(ctx.treeId, ctx.link, data, true) && !filesNotTaken(researchAutoState(ctx.treeId).filesLeft);
            told = this.researchToldRows(ctx.treeId);
            // Nothing edited since: what was not written goes again by hand only, never by itself.
            const autoSoon = auto && !(held && inStep);
            // No count when the exact list cannot be told: no base to compare with (a restore before loading, a send
            // taken back with no copy before it, the copy not read yet) — or nothing it could name although the
            // tree is not where the research's version is ("0 people" with Send would say nothing changed).
            inexact = !toldN && previewInexact(now, other, { inexact: opts.inexact, inStep: inStep || !!held });
            // Nothing to send (a tree just taken from the research, unchanged): said so, and no Send.
            const nothing = !held && previewNothing(now, other, inStep, opts);
            // Files taken off here that a send leaves in the research for now: said, never "in step" (1223).
            const filesWait = this.researchRemovalsWaiting(ctx.treeId, ctx.link, data);
            if (filesWait && !nothing) filesWaitHtml = `<p class="research-changes-inexact" data-note="files">${esc(strings.sync.removalsWait(filesWait))}</p>`;
            sub = nothing ? (filesWait ? strings.sync.removalsWait(filesWait) : c.nothingToSend) : inexact ? c.changedSince(clock(since)) : autoSoon ? c.willSendAutoSub(n, o) : c.willSendSub(n, o, inStep ? '' : clock(since));
            footPair = !nothing && !(auto && !opts.confirm);
            foot = nothing
                ? `<button type="button" class="secondary btn-sm" data-act="close">${esc(strings.buttons.close)}</button>`
                : auto && !opts.confirm
                ? `<button type="button" class="research-sync-link" data-act="send"${showcaseOffAttrs('send', s.sendNow, '', researchMarkNone())}>${esc(s.sendNow)}</button>`
                : opts.merge
                // After a merge (spec 134 11a): keep it in the app for now, or send it.
                ? `<button type="button" class="secondary btn-sm" data-act="close">${esc(opts.merge.keep)}</button>`
                    + `<button type="button" class="primary btn-sm" data-act="send"${showcaseOffAttrs('send', opts.merge.go, '', researchMarkNone())}>${esc(opts.merge.go)}</button>`
                : (opts.confirm && !ctx.link.previewDue
                    ? `<label class="research-changes-skip"><input type="checkbox" id="research-changes-skip"> ${esc(c.skipPreview)}</label>` : '')
                    + `<button type="button" class="secondary btn-sm" data-act="close">${esc(strings.buttons.close)}</button>`
                    + `<button type="button" class="primary btn-sm" data-act="send"${showcaseOffAttrs('send', s.barSend, '', researchMarkNone())}>${esc(s.barSend)}</button>`;
            if (opts.merge && !nothing) {
                footPair = true;
                // The same numbers as the sections' heads (134 V-N5).
                sub = opts.merge.lead(inexact ? null : sendCounts(list, other));
            }
        }
        // About to send to a research without `media.app`: a person with only files is tagged "app only" (as a source is).
        const writes = mode === 'send' ? this.researchMediaWritesOf(ctx.treeId) : null;
        // Every deletion a send takes with it, under the row it is of (a couple's things under its own row when it has one).
        const goneAll = mode === 'send' && list.length + otherRowCount(other) > 0 && memo?.treeId === ctx.treeId
            ? memo.gone.filter(t => !writes || writes.photos || !(t.field === 'photo' || t.field.startsWith('attachment'))) : [];
        const coupleRowIds = new Set((other?.couples ?? []).map(ch => ch.partnershipId as string));
        const goneAt = goneAll.length ? deletedByRow(goneAll.filter(t => !t.coupleId || !coupleRowIds.has(t.coupleId)), new Set(list.map(ch => ch.personId)), data,
            (this.researchChangesBase() as { base?: StromData } | null)?.base ?? data) : new Map<string, DeletedThing[]>();
        const personRow = (ch: PersonChange): string => personRowOf(ch, mode, personAppOnly(ch.kinds, writes),
            // (A person deleted is said by the row's kind.)
            (goneAt.get(ch.personId) ?? []).filter(t => t.field !== 'person'), mergedName(ch));
        // The sections of "What will be sent": the rows of each kind, a long one grouped ("+ N more" adds GROUP_STEP).
        const groups = new Map<string, { rows: (() => string)[]; shown: number }>();
        const section = (key: string, head: string, rows: (() => string)[]): string => {
            if (!rows.length) return '';
            const shown = rows.length <= GROUP_ALL ? rows.length : GROUP_HEAD;
            groups.set(key, { rows, shown });
            const rest = rows.length - shown;
            return (head ? `<div class="research-changes-section" data-section="${key}">${esc(head)}</div>` : '')
                + `<ul class="research-changes-list" data-group="${key}">${rows.slice(0, shown).map(r => r()).join('')}</ul>`
                + (rest > 0 ? `<button type="button" class="link-button research-changes-more-btn" data-more="${key}">${esc(c.more(rest))}</button>` : '');
        };
        let bodyHtml: string;
        if (mode === 'send') {
            const base = this.researchChangesBase();
            const baseData = base && base !== 'same' ? base.base : null;
            // What the research reads: a source's attachments and a couple's photo too, once it keeps the tree's own files.
            const unreadNow = researchUnread(surnamesReadByResearch(), lineageReadByResearch(), this.researchKeepsMediaOf(ctx.treeId), lineNamesReadByResearch());
            // Sources deleted here that the research retracts with this write (spec 117 §4); under review: waiting there.
            const retracting = new Set(deletedSourcesToSend(ctx.link).map(refNum));
            const reviewing = ctx.link.sent?.state === 'pending';
            const sourceRows = (other?.sources ?? []).map(ch => (): string => {
                if (ch.deleted && ch.refn && retracting.has(refNum(ch.refn))) {
                    return `<li class="research-changes-row" data-kind="source" data-retract="${esc(ch.refn)}"><span class="research-changes-icon is-ring" aria-hidden="true"></span>`
                        + `<span class="research-changes-text">${rowLine(`<span class="research-changes-name is-deleted">${esc(ch.title)}</span>`, c.sourceDeleted, false)}`
                        + (reviewing ? `<span class="research-changes-kinds">${esc(c.reviewWait)}</span>` : '') + '</span></li>';
                }
                const linked = !ch.deleted && !ch.attachmentOnly && !!data.sources?.[ch.sourceId];
                const name = linked
                    ? `<button type="button" class="research-changes-name" data-source="${esc(ch.sourceId)}">${esc(ch.title)}</button>`
                    : `<span class="research-changes-name${ch.deleted ? ' is-deleted' : ''}">${esc(ch.title)}</span>`;
                const context = sourceContext(ch, data);
                return `<li class="research-changes-row" data-kind="source"><span class="research-changes-icon is-ring" aria-hidden="true"></span>`
                    + `<span class="research-changes-text">${rowLine(name, '', sourceAppOnly(ch.kinds, unreadNow))}<span class="research-changes-kinds">${esc(sourceKindsText(ch.kinds))}</span>${goneHtml(ch.deleted ? [] : goneAll.filter(t => t.sourceId === ch.sourceId))}`
                    + (context ? `<span class="research-changes-ctx">${esc(context)}</span>` : '') + '</span></li>';
            });
            const coupleRows = (other?.couples ?? []).map(ch => (): string => {
                const label = c.coupleName(rowPersonName(ch.p1, data, baseData), rowPersonName(ch.p2, data, baseData));
                const focus = coupleFocus(ch, data);
                const name = focus
                    ? `<button type="button" class="research-changes-name" data-couple="${esc(focus)}">${esc(label)}</button>`
                    : `<span class="research-changes-name${ch.deleted ? ' is-deleted' : ''}">${esc(label)}</span>`;
                return `<li class="research-changes-row" data-kind="couple"><span class="research-changes-icon is-ring" aria-hidden="true"></span>`
                    + `<span class="research-changes-text">${rowLine(name, '', coupleAppOnly(ch.kinds, unreadNow))}<span class="research-changes-kinds">${esc(coupleKindsText(ch.kinds))}</span>${goneHtml(goneAll.filter(t => t.coupleId === ch.partnershipId))}</span></li>`;
            });
            const places = other?.places?.count ? other.places : null;
            const variants = other?.surnameVariants?.count ? other.surnameVariants : null;
            const placesRow = places ? [(): string => summaryRow('places', esc(c.placesRow(places.count)), '', c.showPlaces, placesAppOnly(places.items))] : [];
            const variantsRow = variants ? [(): string => {
                const added = variants.items.filter(v => !v.removed).length;
                const removed = variants.items.length - added;
                const label = [added ? c.variantsRow(added) : '', removed ? c.variantsRemovedRow(removed) : ''].filter(Boolean).join(' · ');
                const surnames = new Set(variants.items.map(v => v.surname));
                const of = surnames.size === 1 ? c.variantsOf([...surnames][0]) : c.variantsOfN(surnames.size);
                return summaryRow('variants', esc(label), of, c.show, variantsAppOnly(researchUnread(surnamesReadByResearch())));
            }] : [];
            // Lineage corrections: one row per person (a founder set or taken back).
            const lineageRows = (other?.lineage?.items ?? []).map(ch => (): string => {
                const name = data.persons[ch.personId]
                    ? `<button type="button" class="research-changes-name" data-person="${esc(ch.personId)}">${esc(ch.name)}</button>`
                    : `<span class="research-changes-name is-deleted">${esc(ch.name)}</span>`;
                const kind = ch.lineName ? c.lineageNamed(ch.lineName) : ch.lineName === null ? c.lineageNameCleared
                    : ch.now === 'founder' ? c.lineageFounder : ch.now === 'notCarrier' ? c.lineageNotCarrier : c.lineageCleared;
                return `<li class="research-changes-row" data-kind="lineage"><span class="research-changes-icon is-ring" aria-hidden="true"></span>`
                    + `<span class="research-changes-text">${rowLine(name, '', lineageAppOnly(researchUnread(surnamesReadByResearch(), lineageReadByResearch(), false, lineNamesReadByResearch()), ch.lineName !== undefined))}`
                    + `<span class="research-changes-kinds">${esc(kind)}</span></span></li>`;
            });
            // What was said of a house, a list or a view, added, changed or taken off: the fingerprint does not count them.
            let houses: TreeHouse[] | null = null;
            const houseOf = (id: string): string => {
                const h = houseOfId(houses ??= collectHouses(data), id as HouseId);
                return h ? houseTitle(h) : '';
            };
            const toldRows = (house: boolean): (() => string)[] => told.filter(d => d.key.startsWith('~h|') === house).map(d => (): string => {
                const t = toldRowText(d, data, baseData, houseOf)!;
                return `<li class="research-changes-row" data-kind="${house ? 'house' : 'list'}"><span class="research-changes-icon is-ring" aria-hidden="true"></span>`
                    + `<span class="research-changes-text">${rowLine(`<span class="research-changes-name">${esc(t.name || c.unnamedOne)}</span>`, t.type, false)}`
                    + `<span class="research-changes-kinds">${esc(t.what)}</span></span></li>`;
            });
            const houseRows = toldRows(true), listRows = toldRows(false);
            const others = sourceRows.length + coupleRows.length + placesRow.length + variantsRow.length + lineageRows.length + houseRows.length + listRows.length;
            const counts = sendCounts(list, other);
            bodyHtml = (inexact ? `<p class="research-changes-inexact">${esc(c.inexact)}</p>` : '')
                + filesWaitHtml
                + notWrittenHtml
                + section('persons', others || notWrittenHtml ? c.sectionPersons(counts.persons) : '', list.map(ch => () => personRow(ch)))
                + section('sources', c.sectionSources(counts.sources), sourceRows)
                + section('couples', c.sectionCouples(counts.couples), coupleRows)
                + section('places', places ? c.sectionPlaces(places.count) : '', placesRow)
                + section('variants', variants ? c.sectionVariants(variants.count) : '', variantsRow)
                + section('lineage', lineageRows.length ? c.sectionLineage(lineageRows.length) : '', lineageRows)
                + section('houses', strings.deletedThings.sectionHouses(houseRows.length), houseRows)
                + section('lists', strings.deletedThings.sectionLists(listRows.length), listRows)
                + (olderMedia ? `<p class="research-changes-note">${esc(c.olderMedia)}</p>` : '');
        } else {
            const rows = writtenRows.join('');
            bodyHtml = notWrittenHtml
                + (writtenHead && (rows || moreWritten) ? `<div class="research-changes-section">${esc(writtenHead)}</div>` : '')
                + (rows ? `<ul class="research-changes-list${writtenHead ? ' is-quiet' : ''}">${rows}</ul>` : '')
                + (moreWritten ? `<div class="research-changes-more">${esc(moreWrittenPeople ? c.andMore(moreWritten) : c.more(moreWritten))}</div>` : '')
                // What the research does not read: quiet, under what was written.
                + (appOnlyRows.length ? `<div class="research-changes-section" data-section="appOnly">${esc(c.appOnlySection(appOnlyRows.length))}</div>`
                    + `<ul class="research-changes-list is-quiet" data-group="appOnly">${appOnlyRows.join('')}</ul>` : '')
                + deletedNote
                + (olderMedia ? `<p class="research-changes-note">${esc(c.olderMedia)}</p>` : '');
        }
        const panel = document.createElement('div');
        panel.id = PANEL_ID;
        panel.className = 'research-changes-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', title);
        panel.dataset.mode = mode;
        panel.innerHTML = `
            <div class="research-changes-head">
                <div class="research-changes-title">${esc(title)}</div>
                <div class="research-changes-sub">${esc(sub)}</div>
                ${mode === 'send' && opts.merge ? `<div class="research-changes-sub research-changes-merge-note">${esc(opts.merge.note)}</div>` : ''}
            </div>
            <div class="research-changes-body">${bodyHtml}</div>
            ${foot ? `<div class="research-changes-foot${footPair ? ' is-pair' : ''}">${foot}</div>` : ''}`;
        document.body.appendChild(panel);
        this.positionResearchChanges();
        // The expanded list of places / surname variants: its first DETAIL_HEAD, then "+ N more" adds GROUP_STEP.
        const detailShown = new Map<string, number>();
        const detailItems = (key: string): { a: string; b: string; removed?: boolean }[] => key === 'places'
            ? (other?.places?.items ?? []).map(p => ({ a: p.name, b: coordText(p) }))
            : (other?.surnameVariants?.items ?? []).map((v: VariantChange) => ({ a: v.surname, b: v.variant, removed: v.removed }));
        const renderDetail = (key: string, ul: HTMLElement): void => {
            const items = detailItems(key);
            const shown = Math.min(items.length, detailShown.get(key) ?? DETAIL_HEAD);
            detailShown.set(key, shown);
            const rest = items.length - shown;
            ul.innerHTML = items.slice(0, shown).map(it => `<li class="research-changes-detail-row"><span>${esc(it.a)}</span>`
                + `<span class="research-changes-detail-value${it.removed ? ' is-removed' : ''}">${esc(it.b)}</span></li>`).join('')
                + (rest > 0 ? `<li><button type="button" class="link-button research-changes-more-btn" data-detail-more="${key}">${esc(c.more(rest))}</button></li>` : '');
        };
        panel.addEventListener('click', (e) => {
            const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('button');
            if (!btn || !panel.contains(btn)) return;
            const d = btn.dataset;
            if (d.act === 'ask') {
                // What the reasons mean, from the agent in the research's terminal; the panel stays (spec 099).
                this.helpAskLaunch('error', { error: askErrorCode(d.code) }, btn);
            } else if (d.person || d.couple) {
                // A person or a couple: the tree centred on it (a couple on its first partner), the panel closed.
                const id = (d.person ?? d.couple) as PersonId;
                // A63, 8a: the panel closes, the tree is laid out anew under the canvas overlay (painted first).
                this.closeResearchChanges();
                void canvasBusy(() => TreeRenderer.setFocus(id));
            } else if (d.source) {
                // A source: its viewer over the panel, which stays; focus back on the row once the viewer closes.
                this.showSourceViewer(d.source, null);
                returnFocusAfterViewer(btn);
            } else if (d.more) {
                const g = groups.get(d.more);
                const ul = panel.querySelector<HTMLElement>(`ul[data-group="${d.more}"]`);
                if (!g || !ul) return;
                const next = Math.min(g.rows.length, g.shown + GROUP_STEP);
                ul.insertAdjacentHTML('beforeend', g.rows.slice(g.shown, next).map(r => r()).join(''));
                g.shown = next;
                const rest = g.rows.length - next;
                if (rest > 0) btn.textContent = c.more(rest);
                else {
                    // The next row takes the focus the button had.
                    (ul.lastElementChild?.querySelector<HTMLElement>('button') ?? ul.lastElementChild as HTMLElement | null)?.focus?.();
                    btn.remove();
                }
            } else if (d.toggle) {
                const ul = panel.querySelector<HTMLElement>(`#research-changes-detail-${d.toggle}`);
                if (!ul) return;
                const open = btn.getAttribute('aria-expanded') !== 'true';
                if (open && !ul.childElementCount) renderDetail(d.toggle, ul);
                ul.hidden = !open;
                btn.setAttribute('aria-expanded', String(open));
                btn.textContent = d.toggle === 'places' ? (open ? c.hidePlaces : c.showPlaces) : (open ? c.hide : c.show);
            } else if (d.detailMore) {
                const ul = panel.querySelector<HTMLElement>(`#research-changes-detail-${d.detailMore}`);
                if (!ul) return;
                const before = detailShown.get(d.detailMore) ?? DETAIL_HEAD;
                detailShown.set(d.detailMore, before + GROUP_STEP);
                renderDetail(d.detailMore, ul);
                (ul.children[before]?.querySelector<HTMLElement>('button') ?? ul.querySelector<HTMLElement>('[data-detail-more]'))?.focus?.();
            }
        });
        panel.querySelectorAll<HTMLButtonElement>('[data-restore-source]').forEach(btn => btn.addEventListener('click', () => {
            void this.sourceRestoreFromChanges(btn);
        }));
        panel.querySelector('[data-act="waiting"]')?.addEventListener('click', () => { this.closeResearchChanges(); this.showResearchWaiting(); });
        panel.querySelector('[data-act="close"]')?.addEventListener('click', () => this.closeResearchChanges());
        panel.querySelector<HTMLButtonElement>('[data-act="send"]')?.addEventListener('click', (e) => {
            const btn = e.currentTarget as HTMLButtonElement;
            if (panel.querySelector<HTMLInputElement>('#research-changes-skip')?.checked) noteResearchSendPreviewSkipped(ctx.treeId, true);
            // Seen what goes: Send here sends; the panel goes and the bar's Send (or a toast) carries the
            // working state until the research answers (waiting buttons §1.5, A60).
            this.closeResearchChanges();
            void this.researchSendNow({ previewed: true }, btn);
        });
        panel.querySelector('[data-act="loadNewer"]')?.addEventListener('click', () => {
            this.closeResearchChanges();
            void this.researchLoadNewer();
        });
        panel.querySelector('[data-act="decide"]')?.addEventListener('click', () => {
            this.closeResearchChanges();
            this.researchSyncAction('decideInResearch');
        });
        document.getElementById('research-sync-send-more')?.setAttribute('aria-expanded', 'true');
        // Esc closes it from the start: a key pressed before a timer ran (input goes first on a busy
        // page) was lost and the panel stayed. A click outside closes it once the opening click is over.
        document.addEventListener('keydown', closeOnEsc, true);
        setTimeout(() => {
            if (document.getElementById(PANEL_ID) === panel) document.addEventListener('pointerdown', closeOnOutside, true);
        }, 0);
        (panel.querySelector<HTMLElement>('button') ?? panel).focus?.();
    },

    /**
     * Under the "N ⌄" part of the Send button when shown, else under the Send button, the amber pill's
     * button, the research's mark or the pill (where the research is in the toolbar, R6 of the N1 round
     * and of beta.56), else under ⋯; within the window. Only a control with a box counts (a hidden ⋯
     * below 1025px has none): with no such control the panel opens at the right, under the toolbar.
     * It never covers the toolbar, whatever its anchor.
     */
    positionResearchChanges(): void {
        const panel = document.getElementById(PANEL_ID);
        if (!panel) return;
        const boxed = (el: HTMLElement | null): HTMLElement | null => {
            if (!el || !el.offsetParent) return null;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 ? el : null;
        };
        const shown = (id: string): HTMLElement | null => boxed(document.getElementById(id));
        const anchor = shown('research-sync-send-more') ?? shown('research-sync-send')
            ?? boxed(document.querySelector<HTMLElement>('#research-sync-pill .research-sync-pill-send'))
            ?? shown('research-sync-mark') ?? shown('research-sync-pill')
            ?? boxed(document.querySelector<HTMLElement>('.actions-menu-btn'));
        const rect = anchor?.getBoundingClientRect();
        const width = Math.min(panel.offsetWidth || 360, window.innerWidth - 16);
        const right = window.innerWidth - width - 8;
        const left = rect ? Math.max(8, Math.min(rect.right - width, right)) : Math.max(8, right);
        const toolbar = document.querySelector<HTMLElement>('.toolbar')?.getBoundingClientRect();
        const toolbarBottom = toolbar && toolbar.height > 0 ? toolbar.bottom : 56;
        const top = Math.round(Math.max(rect?.bottom ?? 0, toolbarBottom) + 6);
        panel.style.top = `${top}px`;
        panel.style.left = `${Math.round(left)}px`;
        // At most the window less 72px, and never past its bottom edge: the list between head and foot scrolls.
        // An Undo pill under the panel is a floor too, so Close / Send stay clickable above it.
        let floor = window.innerHeight - 8;
        // The current pill: one still fading out (a second change right after the first) is about to go,
        // and being narrower it could miss the panel while the new one covers Send.
        const pill = this.undoToastEl ?? null;
        const pillRect = pill?.isConnected ? pill.getBoundingClientRect() : undefined;
        if (pillRect && pillRect.width && pillRect.left < left + width && pillRect.right > left) {
            // The pill rises 12px as it shows and sinks as it goes: its resting top is the box less the lift
            // still to come, read from the running transform (the show class is set before the rise ends).
            const t = getComputedStyle(pill!).transform;
            const lift = t && t !== 'none' ? new DOMMatrix(t).m42 : 0;
            const restTop = pillRect.top - lift;
            floor = Math.min(floor, Math.floor(restTop) - 8);
        }
        panel.style.maxHeight = `${Math.max(160, Math.min(window.innerHeight - 72, floor - top))}px`;
    },

    closeResearchChanges(): void {
        panelSeq++;
        document.getElementById(PANEL_ID)?.remove();
        document.getElementById('research-sync-send-more')?.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', closeOnOutside, true);
        document.removeEventListener('keydown', closeOnEsc, true);
    },

    /**
     * The send button's second part "N ⌄". Its place is always kept (an
     * invisible one when the people are not known or `reserve`), so the
     * toolbar does not move when it comes.
     */
    researchSendMoreHtml(reserve = false): string {
        const n = reserve ? null : this.researchChangesCount();
        const total = n ? n.persons + n.other : 0;
        if (!n || total === 0) {
            return '<span class="research-sync-send-more research-sync-send-more--placeholder" aria-hidden="true">0 <span>⌄</span></span>';
        }
        const open = !!document.getElementById(PANEL_ID);
        return `<button type="button" class="research-sync-send-more" id="research-sync-send-more" aria-haspopup="dialog" aria-expanded="${open}"`
            + ` aria-label="${esc(strings.changes.showWhat(n.persons, n.other))}" onclick="event.stopPropagation(); window.Strom.UI.toggleResearchChanges()">`
            + `${total > 99 ? '99+' : total} <span aria-hidden="true">⌄</span></button>`;
    },

    toggleResearchChanges(): void {
        if (document.getElementById(PANEL_ID)) this.closeResearchChanges();
        else this.showResearchChanges('send');
    },

    /** The names for the "load over your changes" dialog: at most five, then "and N more" ('' when not known). */
    async researchOverwriteNames(): Promise<string> {
        const list = await this.researchChangesReady();
        if (!list || list.length === 0) return '';
        const c = strings.changes;
        const lines = list.slice(0, 5).map(ch => `• ${ch.name} (${changeKindsText(ch.kinds)})`);
        if (list.length > 5) lines.push(c.andMore(list.length - 5));
        return `${c.overwriteIntro}\n${lines.join('\n')}`;
    },
});

function closeOnOutside(e: Event): void {
    const panel = document.getElementById(PANEL_ID);
    const target = e.target as Node | null;
    if (!panel || (target && (panel.contains(target) || document.getElementById('research-sync-send-more')?.contains(target)))) return;
    // A dialog over the panel (a source's viewer opened from a row): its clicks are its own, the panel stays.
    if (target instanceof Element && target.closest('.modal-overlay.active')) return;
    window.Strom?.UI?.closeResearchChanges();
}

function closeOnEsc(e: KeyboardEvent): void {
    if (e.key !== 'Escape' || !document.getElementById(PANEL_ID)) return;
    // A dialog over the panel (a source's viewer opened from a row) closes first, the panel stays.
    if (document.querySelector('.modal-overlay.active')) return;
    e.stopPropagation();
    e.preventDefault();
    window.Strom?.UI?.closeResearchChanges();
}
