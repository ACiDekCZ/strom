/**
 * DataManager - CRUD operations for family tree data
 * Handles persons, partnerships, and relationships with type safety
 */

import { pauseWhenLong } from './ui/in-parts.js';
import { runToEnd } from './steps.js';
import { anniversaryCircle, type AnniversaryCircle } from './anniversaries.js';
import { rewriteStorySources, storySourceIds } from './story-sources.js';
import { applyImageFills, IMAGES_CARRIED_EVENT, imageLoads, pendingFromNotes, type FieldKey, type ImageFill } from './image-loads.js';
import { CitationRef, citationFact, cleanTreeSourceEvents } from './citation-order.js';
import {
    CitationHolder, citationMainOf, cleanCitationMain, cleanCitationQuay, cleanTreeCitationQuay, joinQualityOnlySources, putCitationMain, setCitationQuality, unionCitations,
} from './citation-quality.js';
import { normalizeSingleParents, looseSingleParents, isPurePlaceholder, fillPlaceholder, tidyPlaceholders, isParentsOnlyCouple, keepSaidCouple } from './single-parent.js';
import {
    Person,
    PersonId,
    Partnership,
    PartnershipId,
    PartnershipStatus,
    StromData,
    NewPersonData,
    TreeId,
    TreeMetadata,
    
    LifeEvent,
    CoupleEvent,
    
    ParticipantRole,
    EventParticipant,
    Source,
    Attachment,
    MediaPlace,
    MediaBy,
    PhotoRegion,
    MaterialKind,
    ParentChildRelType,
    
    LastFocusedMarker,
    TableView,
    HouseId,
    HouseUserData,
    PersonList,
    ItemListSort,
    PersonListAlert,
    PersonListRule,
    PersonListSort,
    PersonListOrigin,
    CustomRule,
    PersonCitationField, PrimaryName, 
    EmbeddedDataEnvelope,
    FamilyWizardSpec,
    FamilyWizardMember,
    PlaceGeo,
    PlaceMissed,
    PartnershipUpdates,
    ResearchBase,
    QualityDismissal,
    SurnameRejection,
    TreeNameDisplay,
} from './types.js';
import { readableYear } from './dates.js';
import { generatePersonId, generateLifeEventId, generateSourceId, generateParticipantId, generateAttachmentId, generatePartnershipId } from './ids.js';
import { partnershipParticipants, LAST_FOCUSED, PERSON_CITATION_FIELDS, PARTNERSHIP_CITATION_FIELDS, isGender, oppositeGender, isPrimaryName, mergedPrimaryName, isEmbeddedEnvelope } from './model-values.js';
import { STROM_DATA_VERSION } from './version.js';
import { viewStateOf } from './tree-parts.js';
import { marriageOrder, tidyMarriageOrderMark } from './marriage-order.js';
import { sanitizeMergeRecords } from './merge/record.js';
import { isHouseId, sanitizeHouseUserData, sanitizeHouses, type HouseKeyRow } from './houses.js';
import { notePortraitEdits, readPortraitBook, withPortraitFields, writePortraitBook, type PortraitFields } from './house-portrait-sync.js';
import { moveContactsIntoPeople, cleanEmails } from './person-contact.js';
import { fillMergeGaps } from './person-merge-fill.js';
import { convertLegacyCensusEvents, isCoupleEventType } from './events.js';
import { sanitizeGedcomDates } from './gedcom-date-form.js';
import { strings, getCurrentLanguage, getStringsForLang, SUPPORTED_LANGUAGES } from './strings.js';
import { TreeManager, type ResearchArrival } from './tree-manager.js';
import { storedTreeWithImages } from './stored-images.js';
import type { FilesTold } from './files-told.js';
import type { ResearchFiles } from './research-files.js';
import { ensureAllCards } from './card-drawing.js';
import { withMerged, withoutMerged, type MergedPerson } from './merged-persons.js';
import { SettingsManager } from './settings.js';
import { embeddedCardView, embeddedCardPhoto, embeddedTreeSpacing } from './card-fields.js';
import { isEncrypted, EncryptedData, decrypt, classifyCryptoError, CryptoFailure } from './crypto.js';
import { cryptoErrorText } from './crypto-errors.js';
import * as CrossTree from './cross-tree.js';
import { AuditLogManager } from './audit-log.js';
import { extractSubtree } from './subtree.js';
import { collectPlaces, renamePlace, placeKey, orphanedPlaceKeys, splitPlaceHouses, SplitPlaceHousesResult } from './places.js';
import { StorageManager } from './storage.js';
import { surnameForms, addSurnameGroup, removeSurnameGroup, surnameKey } from './surnames.js';
import { tidyNameFormKinds, addNameForms } from './name-forms.js';
import { buildLineages, buildLineagesSteps, cleanLineageOverrides, lineNamesWithout, LineagePatch, type LineageIndex } from './lineage.js';
import { sanitizeHealthReports, keepHealthReports, patchHealthReport, hasUnreadAi, type HealthReport } from './tree-health.js';
import { sanitizeQualityDismissed, sanitizeSurnameRejections, dismissalKey, surnameRejectionKey } from './quality-dismiss.js';
import { ChangePacket, applyPacketOntoData } from './share-diff.js';
import { freeCopyName } from './tree-copy-name.js';
import { createSnapshot, getSnapshotPayload, SnapshotReason, hasAutoSnapshotOnDay, type SnapshotMeta, type SnapshotOptions } from './snapshots.js';
import { ValidationIssue, stripUnsafeMediaDataUrls, cleanPortraitSources, cleanHeldPortraitCrops, dropStrayPoolRefs, isSafePhotoDataUrl, translateValidationType } from './validation.js';
import { isPortraitSourceShape } from './photo.js';
import { sanitizePhotoRegions } from './photo-regions.js';
import { cloneTreeData, cloneTreeDataAsJson } from './clone.js';
import { sanitizeMediaRecords, moveLegacyAttachments, givePortraitsRecords, pruneMedia, findMedia, treeMedia, personMedia, mediaOf, mediaAt, placeKey as mediaPlaceKey, putMedia, dropMediaPlaces, deleteMedia, placePersonId } from './media.js';
import { UndoManager, type UndoMark } from './undo.js';
import { resolveContentOptions, ContentOptions, PrivacyMode, livingPersonIds, protectsLiving } from './privacy.js';
import { outputInParts } from './protect-in-parts.js';
import { safeFileName } from './filenames.js';
import { cleanTreeNameDisplay, setTreeNameDisplaySource, shownName } from './person-name.js';
import { fingerprintLike, personsInOrderOf } from './research-link.js';
import { carryMergedImports, cleanImportOrigin, dropImportedParent, mergeOriginalIds, pruneImportOrigin, factsOf, localIsoDay, FactHolder } from './import-origin.js';
import { mergeNoteText } from './merge/notes.js';
import { restoreViewLinks } from './view-links.js';
import { cleanFactVerify, factConfirmation, factValueSignature, researchConfirmation, researchConfirmationWithdrawn } from './verify.js';
import { maxGenerations, maxGenerationsWithSiblings } from './focus-depth.js';
import { cleanPlaceGeoMeta, sanitizePlaceRecords, sanitizePlaceRefs, sanitizePlacesMissed } from './place-records.js';
import { addPlaceAlias, sanitizePlaceAliases } from './place-groups.js';
import { sanitizeTableViews } from './table-views-data.js';
import { sanitizeDeletedMarks, withDeletedMark, workingCopySha } from './ged-lists.js';
import { AUTO_ITEM_SORT, isItemList, listsWithLastNames, type ItemList, type ItemListKind } from './list-kinds.js';
import { itemRuleKnown, liveItemList, withItemFrozen, withItemKeptByRule, withItemRuleFilled, withItemSnapshot, withRuleSet } from './item-list-rules.js';
import {
    ITEM_SORTS, itemListAlert, itemListOver, listItems, listsWithHousesMoved, listsWithPortraitsGone, listsWithFilesMoved, refreshedFiles, refreshedHouses, withItemNote, withItemsAdded, withItemsOrdered,
    withItemsRemoved, withListItems, type ItemFile, type ListItem,
} from './item-lists.js';
import {
    alertListsWithPerson, allListsOf, earlierAddedAt, isListNameTaken, itemsByRule, listIsAuto, newPersonListId, onPersonDeleted, onPersonsMerged, personListsOf, sanitizeAddedAt, withNotesFitted,
    ALERT_PERSON_NOTE_MAX, cleanNote, sanitizePersonListAlert,
    sanitizeCustomRule, sanitizeListOrigin, sanitizePersonListRule, sanitizePersonLists, sanitizePersonListsDropped, stampChangedAt,
    suggestListName,
} from './person-lists-data.js';
import { customLabel, customPersonIds, customToRule, ruleIssues } from './person-list-rules.js';
import {
    listDisplayName, listPersonIds, personToastName, rulePersonIds, ruleLabel, sortListIds, withChecklist, withDoneToggled,
    withCustomSnapshot, withFrozen, withKeptByRule, withManualOrder, withPersonMoved, withPersonsAdded, withPersonsRemoved, withRuleFilled, withSort,
    copyAgentWork, withListRequest, withPersonRestored, withProposedConfirmed,
    type ListEnv,
} from './person-lists.js';
import {
    SharedEventCommon, SharedEventCommonField, SharedEventEdit, SharedEventSaveResult, SharedEventIndex, PersonSharedEvent,
    SHARED_EVENT_COMMON_FIELDS, applyEventFields, buildSharedEventIndex, cleanEventShares, commonFieldsOf, newShareIdFor,
    personSharedEvents, shareCopiesOf, tidyShares, MARRIAGE_EVENT_ID,
    applyPersonMergeShares, personMergeShares, PersonMergeShareChoices, ownSameEvent, fillSameEventAddress, SameEventFields,
    findSeparateSameEvents,
} from './shared-events.js';
import { eventIsShareable } from './events.js';
import { buildPersonNameIndex, type ParticipantRef, type PersonNameIndex } from './participant-match.js';
import { foldName } from './godparents.js';
import { normalizeSha256 } from './sha256.js';
import { startupPerson } from './default-person.js';
import { expandedData } from './image-expand.js';
import { sameStoredCopy } from './stored-copy.js';
import { jsonFileWithImages } from './image-stream.js';
import { internImages, onImagesInterned, treeImages } from './image-intern.js';
import { restoreWindowImages } from './embedded-images.js';
import { registerMemoryImages } from './pool-memory.js';
import { sameImageByCatalog } from './image-equal.js';
import { copyTreeState } from './tree-state.js';
import { TreeNotWholeError, registerOpenNotWhole, rethrowNotWhole } from './whole-tree.js';

/** Extended updates for Partnership */

/**
 * Normalize text for search - removes diacritics and converts to lowercase
 */
function normalizeText(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');  // Remove diacritics
}

/** Delete keys whose value is undefined (an emptied optional field). */
function dropUndefinedKeys(obj: object): void {
    const rec = obj as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
        if (rec[key] === undefined) delete rec[key];
    }
}

/**
 * What a 'strom:data-changed' event may tell: a live load from the source, with
 * the data shown before it; or the tree as another window of the app sent it
 * (spec 079: an edit made in a satellite window, or the main window's state
 * arriving in a satellite).
 */
export type DataChangedDetail =
    | { source: 'live'; previous: StromData }
    | { source: 'window' };

/**
 * Where a satellite window's edits go instead of storage and the undo history
 * (spec 079 §0): the main window saves them. DataManager calls it; the
 * satellite client (src/windows/satellite.ts) implements it.
 */
export interface WindowEditSink {
    /**
     * An undoable mutation was committed here (already applied to this copy);
     * `label` names the step, `context` is what the editor said about it
     * (runWithEditContext: what to bring back if the main window refuses it).
     * `listsOnly`: the step changed only the lists of people (N2: taken while
     * the main window follows a research).
     */
    edit(label: string, context?: unknown, listsOnly?: boolean): void;
    /** Undo / redo run in the main window, from its history. */
    undo(): void;
    redo(): void;
    canUndo(): boolean;
    canRedo(): boolean;
    /** The copy may not be edited (the main window follows a research, the tree is locked there, or it is closed). */
    readOnly(): boolean;
    /** The lists of people may not be changed here (as readOnly, but open while the main window follows a research, N2). */
    listsReadOnly?(): boolean;
    /** The main window's View mode (spec 153 §11); undefined until its first status (the tree's own choice counts then). */
    browse?(): boolean | undefined;
    /** A staged dialog ended (committed or rolled back): data held back meanwhile may come in. */
    sessionEnded(): void;
}

/**
 * Options of the lock checks (isTreeLocked, isPersonLocked, canEditMedia).
 * `exceptFollow`: following a live research is not counted — for Link to…,
 * offered in a followed tree as in any other (its dialog says why it waits).
 */
export interface LockCheck {
    exceptFollow?: boolean;
}

/** Import action types for view mode */
export type ViewModeImportAction = 'new' | 'update' | 'copy';

/** A person's or a couple's fact (DataManager.confirmFact). */
export type FactTarget = { personId: PersonId } | { partnershipId: PartnershipId };

/**
 * Format person name for the audit log and undo toasts: "FirstName LastName
 * (*1930)", an uncertain year in words ("(* před 1930)", "(*1925–1928)",
 * "(* kolem 1957)"), never the stored signs ("<1930", "1925..1928"); "?" with
 * the gender for placeholders.
 */
export function auditPersonName(person: Person | null | undefined): string {
    if (!person) return '?';
    // The unknown person as the tree shows it: "?", its gender beside it ("? (male)").
    if (person.isPlaceholder) {
        return `? (${strings.gender[person.gender].toLowerCase()})`;
    }
    const name = shownName(person);
    const year = readableYear(person.birthDate) || person.birthDate?.split('-')[0].trim() || '';
    if (!year) return name;
    return /^\d/.test(year) ? `${name} (*${year})` : `${name} (* ${year})`;
}


/** A brand-new, empty tree. */
export function createEmptyData(): StromData {
    return {
        persons: {} as Record<PersonId, Person>,
        partnerships: {} as Record<PartnershipId, Partnership>
    };
}

/** A person's field cited on its own (null/absent: the person as a whole). */
export type CitedFact = 'birth' | 'death';

/** The list a person citation goes to. */
export function personCitationField(fact?: CitedFact | null): PersonCitationField {
    return fact === 'birth' ? 'birthSourceIds' : fact === 'death' ? 'deathSourceIds' : 'sourceIds';
}

/** A change of a list of houses or files (spec 191): the list as stored, or why it was not (over a limit, no free name…). */
export type ItemListResult = { ok: true; list: ItemList } | {
    ok: false; why: 'locked' | 'missing' | 'name' | 'count' | 'size' | 'rule' | 'offline';
    /** With 'count' or 'size': it is the rule that gives more than a fixed list may hold. */
    byRule?: true;
};

/** A refusal for the size of what a rule gave, marked so (nothing was added by hand). */
function overByRule(result: ItemListResult): ItemListResult {
    return !result.ok && (result.why === 'count' || result.why === 'size') ? { ...result, byRule: true } : result;
}

/**
 * The undo toast of one mutation when it says more than the history's entry
 * (spec 095: "Main citation for the birth: …", "Citation removed from …"):
 * `note` is a second sentence under it (the toast then wraps and stands 10 s).
 */
export interface MutationToast {
    text: string;
    note?: string;
}

/** One place that cites a source (see DataManager.listSourceCitations). */
export type SourceCitationRef =
    | { kind: 'person'; personId: PersonId; fact?: CitedFact }
    | { kind: 'event'; personId: PersonId; eventId: string }
    | { kind: 'partnership'; partnershipId: PartnershipId; fact?: 'divorce' }
    | { kind: 'coupleEvent'; partnershipId: PartnershipId; eventId: string };

/**
 * Drop the re-crop link (fromAttachmentId + region) of every excerpt cut from
 * `attachmentId`. The excerpt image itself stays. Mutates `data`.
 */
export function unlinkExcerptsFromAttachment(data: StromData, attachmentId: string): void {
    for (const src of Object.values(data.sources ?? {})) {
        for (const exc of src.excerpts ?? []) {
            if (exc.fromAttachmentId === attachmentId) {
                delete exc.fromAttachmentId;
                delete exc.region;
            }
        }
    }
}

/**
 * A deleted attachment was the original of a portrait (spec 107 §4d): the
 * portrait stays, only its link to the original (photoSource) goes — its
 * crop can then change only within the finished square.
 */
export function unlinkPortraitFromAttachment(data: StromData, attachmentId: string): void {
    for (const person of Object.values(data.persons ?? {})) {
        if (person?.photoSource?.attachmentId === attachmentId) delete person.photoSource;
    }
}

/**
 * A union's photo is gone (removed, or the union deleted, spec 107 §6e,
 * 10d): the partners' portraits cut from it stay, their photoSource goes.
 */
export function unlinkPortraitsFromUnion(data: StromData, partnershipId: PartnershipId): void {
    for (const person of Object.values(data.persons ?? {})) {
        if (person?.photoSource?.partnershipId === partnershipId) delete person.photoSource;
    }
}

/**
 * A union is folded into another one of the same couple (a merge of two
 * people): its photo fills the kept union's when that has none, and the
 * portraits cut from it point at the kept union; otherwise they lose the link.
 */
export function foldUnionPhoto(data: StromData, from: Partnership, into: Partnership): void {
    if (from.photo && !into.photo) {
        into.photo = from.photo;
        if (from.photoOriginalName) into.photoOriginalName = from.photoOriginalName;
        else delete into.photoOriginalName;
        if (from.photoDate) into.photoDate = from.photoDate;
        else delete into.photoDate;
        if (from.photoOriginal) into.photoOriginal = from.photoOriginal;
        else delete into.photoOriginal;
        for (const person of Object.values(data.persons ?? {})) {
            if (person?.photoSource?.partnershipId === from.id) person.photoSource.partnershipId = into.id;
            if (person?.photoCropHeld?.partnershipId === from.id) person.photoCropHeld.partnershipId = into.id;
        }
        return;
    }
    unlinkPortraitsFromUnion(data, from.id);
}

/**
 * v13: the date forms a record wrote (gedcomDates) go back into a GEDCOM file
 * as they are, so only one-line keyword forms stay; a crafted or broken file
 * may carry anything there.
 */
function keepValidGedcomDates(record: { gedcomDates?: Record<string, string> }): void {
    if (!('gedcomDates' in record)) return;
    const kept = sanitizeGedcomDates(record.gedcomDates);
    if (kept) record.gedcomDates = kept;
    else delete record.gedcomDates;
}

/**
 * Bring loaded data to the current shape. EVERY load goes through here — tree
 * switch, app restart, import, snapshot restore, opening a shared file.
 *
 * The result is built field by field, so ANY StromData field not named below is
 * silently dropped on load. That has bitten twice (Person.refn/question via a
 * different whitelist, and StromData.places, which lost every coordinate a user
 * had looked up). Adding a field to StromData means adding it here — the
 * round-trip test in src/__tests__/whitelist-guard.test.ts will not compile
 * until you do.
 *
 * Exported (not a private method) so that test can call it directly.
 */
export function migrateData(data: unknown): StromData {
    return runToEnd(migrateDataSteps(data));
}

/** migrateData in steps (src/steps.ts): one between its passes and per few hundred people, the same result. */
export function* migrateDataSteps(data: unknown): Generator<void, StromData, void> {
    // Type guard and migration for older data formats
    if (!data || typeof data !== 'object') {
        return createEmptyData();
    }

    const d = data as Record<string, unknown>;
    const partnerships = (d.partnerships || {}) as Record<PartnershipId, Partnership>;

    // Migrate partnerships without status field
    let done = 0;
    for (const partnership of Object.values(partnerships)) {
        if (++done % 200 === 0) yield;
        if (!partnership.status) {
            partnership.status = 'married';
        }
        keepValidGedcomDates(partnership);
    }

    // v1 -> v2: Person.events was added. v2 -> v3: the per-tree source
    // catalog (sources) plus citation ids were added. All optional, so older
    // data needs no transformation; the version is re-stamped on next save.

    const result: StromData = {
        persons: (d.persons || {}) as Record<PersonId, Person>,
        partnerships
    };

    // v11 -> v12: Gender 'unknown'. Older data keeps its male/female; a
    // person with no (or no valid) gender has a sex nobody gave — unknown,
    // never a guess (an older app drew such a person as a man).
    for (const person of Object.values(result.persons)) {
        if (++done % 200 === 0) yield;
        if (person && typeof person === 'object' && !isGender(person.gender)) person.gender = 'unknown';
        if (person && typeof person === 'object') keepValidGedcomDates(person);
        // The surname after marriage is text or nothing (a crafted or broken
        // file may carry anything there); an empty one means none.
        if (person && typeof person === 'object' && 'marriedSurname' in person
            && (typeof person.marriedSurname !== 'string' || !person.marriedSurname.trim())) {
            delete person.marriedSurname;
        }
        // The married name's own given names: text, only with a married
        // surname, and only when they are not the person's own.
        if (person && typeof person === 'object' && 'marriedFirstName' in person
            && (typeof person.marriedFirstName !== 'string' || !person.marriedFirstName.trim() || !person.marriedSurname
                || person.marriedFirstName.trim() === (person.firstName ?? '').trim())) {
            delete person.marriedFirstName;
        }
        // Which surname the person goes by: 'birth', 'married' or 'both'
        // (spec 192), and only with a married surname (anything else means no choice).
        if (person && typeof person === 'object' && 'primaryName' in person
            && (!isPrimaryName(person.primaryName) || !person.marriedSurname)) {
            delete person.primaryName;
        }
        if (person && typeof person === 'object' && 'dismissedMarriedSuggestion' in person
            && (typeof person.dismissedMarriedSuggestion !== 'string' || !person.dismissedMarriedSuggestion.trim())) {
            delete person.dismissedMarriedSuggestion;
        }
        // v28 (spec 152): the order of the marriages set by hand is `true` or absent.
        if (person && typeof person === 'object' && 'marriageOrderManual' in person && person.marriageOrderManual !== true) {
            delete person.marriageOrderManual;
        }
        // v22 (spec 084): when the person came into the tree, an ISO time or nothing.
        if (person && typeof person === 'object' && 'addedAt' in person) {
            const at = sanitizeAddedAt(person.addedAt);
            if (at) person.addedAt = at; else delete person.addedAt;
        }
        // spec 136 D4: the time of the person's last change, an ISO time or nothing.
        if (person && typeof person === 'object' && 'changedAt' in person) {
            const at = sanitizeAddedAt(person.changedAt);
            if (at) person.changedAt = at; else delete person.changedAt;
        }
    }
    // Preserve the source catalog if present.
    if (d.sources && typeof d.sources === 'object') {
        result.sources = d.sources as StromData['sources'];
        // v21 (spec 095): the events a record records, only as tags.
        cleanTreeSourceEvents(result.sources);
    }

    // v19 (spec 077): the sources an import of 3.26 made only for a citation
    // of the same page with another QUAY join their entry, the QUAY going to
    // the citation; then only valid own QUAY of citations still cited stay.
    if ((typeof d.version === 'number' ? d.version : 1) < 19) joinQualityOnlySources(result);
    yield;
    cleanTreeCitationQuay(result);
    yield;
    // v20 (spec 085): a person's custom event named only "Census" (an older
    // import's `1 CENS`) is a census; then only valid shares of events shared
    // by two copies or more, valid roles at another's event; nothing is joined.
    if ((typeof d.version === 'number' ? d.version : 1) < 20) convertLegacyCensusEvents(result);
    yield;
    cleanEventShares(result);
    yield;

    // v24 (spec 102): the tree's files are records with their places; the
    // attachments of a tree of v23 and older move into them (one record per
    // file), then only places that name what is in the tree stay.
    const media = sanitizeMediaRecords(d.media);
    if (media) result.media = media;
    yield;
    moveLegacyAttachments(result);
    yield;

    // Photos/attachments/excerpts must be image (or PDF) data URLs — anything
    // else (data:text/html…) from a crafted file is dropped before it can be
    // stored or rendered. After the sources are in: excerpts live there.
    stripUnsafeMediaDataUrls(result);
    yield;
    // v25: every portrait is in a record of the tree's files (a tree of v24
    // and older kept one made from a file only on its person). Once, by the
    // stored version: a record deleted afterwards stays deleted.
    if (typeof d.version === 'number' && d.version < 25) givePortraitsRecords(result, typeof d.researchAsOf === 'string');
    // v23 (spec 107): only portrait sources whose original is still there.
    cleanPortraitSources(result);
    // Spec 168 U3: a crop held without its original only beside its portrait, well-formed.
    cleanHeldPortraitCrops(result);
    yield;
    // v26 (spec 134 K0.10): the e-mails kept as residences or lines of a note
    // are the people's contact. Every load: a research version may bring
    // such a residence back, and the move changes nothing the second time.
    moveContactsIntoPeople(result);
    yield;

    // Preserve place coordinates. This object is rebuilt field by field, so
    // anything not named here is dropped on EVERY load — tree switch, app
    // restart, opening a shared file. Add new StromData fields here too.
    if (d.places && typeof d.places === 'object') {
        result.places = d.places as StromData['places'];
        // The app's own fields of a location (spec 034): only valid values.
        for (const [key, geo] of Object.entries(result.places!)) {
            if (!geo || typeof geo !== 'object' || !('origin' in geo || 'at' in geo || 'keptAt' in geo)) continue;
            const { origin: _o, at: _a, keptAt: _k, ...rest } = geo;
            result.places![key] = { ...rest, ...cleanPlaceGeoMeta(geo as unknown as Record<string, unknown>) };
        }
    }

    // The research's place records and which record each place is (spec 034).
    const placeRecords = sanitizePlaceRecords(d.placeRecords);
    if (placeRecords) {
        result.placeRecords = placeRecords;
        const placeRefs = sanitizePlaceRefs(d.placeRefs, placeRecords);
        if (placeRefs) result.placeRefs = placeRefs;
    }
    // Other names of places written down by "Unify" (spec 034 §4).
    const placeAliases = sanitizePlaceAliases(d.placeAliases);
    if (placeAliases) result.placeAliases = placeAliases;
    // What the map's search did not find (the tree's own, never sent to the research).
    const placesMissed = sanitizePlacesMissed(d.placesMissed);
    if (placesMissed) result.placesMissed = placesMissed;

    if (Array.isArray(d.surnameVariants) && d.surnameVariants.length > 0) {
        result.surnameVariants = d.surnameVariants as StromData['surnameVariants'];
    }

    // v13: the rejected spelling suggestions and the findings marked "not an
    // error" (src/quality-dismiss.ts); anything malformed in them is dropped.
    const surnameRejections = sanitizeSurnameRejections(d.surnameRejections);
    if (surnameRejections?.length) result.surnameRejections = surnameRejections;
    const qualityDismissed = sanitizeQualityDismissed(d.qualityDismissed);
    if (qualityDismissed?.length) result.qualityDismissed = qualityDismissed;
    // spec 091 D2: the tree check's last two reports; anything malformed is dropped.
    const healthReports = sanitizeHealthReports(d.healthReports);
    if (healthReports) result.healthReports = healthReports;

    if (typeof d.researchAsOf === 'string') {
        result.researchAsOf = d.researchAsOf;
    }
    // The research's lines and side branches (spec 073 §16.9): kept as read from its file.
    const dirs = d.researchDirections as StromData['researchDirections'] | undefined;
    if (dirs && typeof dirs === 'object' && Array.isArray(dirs.lines) && Array.isArray(dirs.branches)) {
        result.researchDirections = { complete: dirs.complete === true, lines: dirs.lines, branches: dirs.branches };
    }

    // v14: manual lineage corrections; ids of people no longer in the tree go.
    if (d.lineageOverrides && typeof d.lineageOverrides === 'object') {
        const o = d.lineageOverrides as Record<string, unknown>;
        const list = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
        const clean = cleanLineageOverrides(result, { founders: list(o.founders), notCarriers: list(o.notCarriers),
            ...(o.names && typeof o.names === 'object' && !Array.isArray(o.names) ? { names: o.names as Record<string, string> } : {}) });
        if (clean) result.lineageOverrides = clean;
    }
    if (d.lineNamesKnown === true) result.lineNamesKnown = true;

    // v17: the saved views of the Table view (src/table-views-data.ts).
    const tableViews = sanitizeTableViews(d.tableViews);
    if (tableViews) result.tableViews = tableViews;
    // v22: the lists of people and the ready-made lists deleted (src/person-lists-data.ts).
    const personLists = sanitizePersonLists(d.personLists);
    if (personLists) result.personLists = personLists;
    const personListsDropped = sanitizePersonListsDropped(d.personListsDropped);
    if (personListsDropped) result.personListsDropped = personListsDropped;
    // v29 (spec 168 U3): the lists and views deleted here, remembered until the research gives the deletion back.
    const personListsDeleted = sanitizeDeletedMarks(d.personListsDeleted);
    if (personListsDeleted) result.personListsDeleted = personListsDeleted;
    const tableViewsDeleted = sanitizeDeletedMarks(d.tableViewsDeleted);
    if (tableViewsDeleted) result.tableViewsDeleted = tableViewsDeleted;

    // v15: the GEDCOM files loaded into the tree and the origin of facts and
    // links from them (src/import-origin.ts). Only valid records; marks that
    // name no record, no fact or no parent are dropped. Nothing is added.
    cleanImportOrigin(result, d.imports);
    yield;
    // v16: the facts confirmed by hand and the research's re-verification of
    // facts (src/verify.ts); only valid entries of existing facts.
    cleanFactVerify(result);
    yield;
    // v26 (spec 134 §0.3): the merges into the tree, only well-formed records.
    const merges = sanitizeMergeRecords(d.merges);
    if (merges) result.merges = merges;
    // v27 (spec 030 K1.1): what was said about houses, only valid houses with
    // something said (absent = nothing said; the houses come from the facts).
    const houses = sanitizeHouses(d.houses);
    if (houses) result.houses = houses;

    // Preserve default person settings if present
    if (d.defaultPersonId !== undefined) {
        result.defaultPersonId = d.defaultPersonId as PersonId | LastFocusedMarker;
    }
    if (d.defaultView === 'last') {
        result.defaultView = 'last';
    }
    if (d.lastFocusPersonId) {
        result.lastFocusPersonId = d.lastFocusPersonId as PersonId;
    }
    if (d.lastFocusDepthUp !== undefined) {
        result.lastFocusDepthUp = d.lastFocusDepthUp as number;
    }
    if (d.lastFocusDepthDown !== undefined) {
        result.lastFocusDepthDown = d.lastFocusDepthDown as number;
    }

    // A child with one known parent is kept one way: a family with a "?" stand-in (src/single-parent.ts).
    normalizeSingleParents(result);
    yield;
    // The places of the files name only what is in the tree (after the people and couples are settled).
    pruneMedia(result);
    yield;
    // A pooled image's reference only where an image may be (validation.ts dropStrayPoolRefs).
    dropStrayPoolRefs(result);
    yield;
    // The people of the automatic custom lists as the tree is read (spec 136 K1.8).
    snapshotCustomLists(result);

    return result;
}

/**
 * The people of every automatic custom list worked out as the tree is read,
 * so an export right after carries them for an older app (spec 136 K1.8)
 * without waiting for a save. Whatever came in their place (none, an empty
 * array from an agent or another app, an old snapshot) is only a snapshot of
 * the rule, so nothing is lost. A fixed or frozen list and a rule kept as it
 * came (customUnknown) keep their people. Nothing is stored here; a save
 * refreshes them anyway. Mutates `data`.
 */
function snapshotCustomLists(data: StromData): void {
    const lists = data.personLists;
    if (!lists?.some(l => l.custom?.auto)) return;
    try {
        const index = buildLineages(data);
        data.personLists = lists.map(l => withCustomSnapshot(index, l) ?? withItemSnapshot(index, l) ?? l);
    } catch (e) {
        console.warn('Custom list snapshot failed', e);
    }
}

/**
 * A stored tree as an export carries it: in the current shape (migrateData)
 * and stamped with the current data version. The stored record of a tree
 * keeps the shape of the version that last saved it (a person without a
 * valid sex, say) until the tree is saved again, and a file stamped with the
 * current version must be one this app reads back (N32).
 */
export async function storedTreeForExport(treeId: TreeId): Promise<StromData | null> {
    const stored = await storedTreeWithImages(treeId);
    // Every output of a stored tree carries its pooled images whole (image-expand.ts).
    return stored ? expandedData({ version: STROM_DATA_VERSION, ...migrateData(stored) }) : null;
}

/**
 * storedTreeForExport with its pooled images as references: for an output
 * that reads each image as it writes it (a GEDCOM, ged-export-images.ts).
 */
export async function storedTreeWithRefs(treeId: TreeId): Promise<StromData | null> {
    const stored = await storedTreeWithImages(treeId);
    return stored ? { version: STROM_DATA_VERSION, ...migrateData(stored) } : null;
}

/**
 * Thrown by a mutation attempted while the local data is locked (see
 * DataManager.isLocked). The UI never offers one; this only guarantees that
 * an overlooked path cannot change the unsaved stand-in tree.
 */
/** Fired on `window` when the open tree starts or stops following a live research (read-only meanwhile). */
export const LIVE_FOLLOW_EVENT = 'strom:live-follow';

export class DataLockedError extends Error {
    constructor() {
        super('Local data is locked; unlock it before editing');
        this.name = 'DataLockedError';
    }
}

class DataManagerClass {
    /** The open tree, whole. Null: it is not whole (src/whole-tree.ts). Read and set through `data` only. */
    private held: StromData | null = {
        persons: {} as Record<PersonId, Person>,
        partnerships: {} as Record<PartnershipId, Partnership>
    };

    /** The open tree's data: all of them, or TreeNotWholeError — never a part, never an empty stand-in. */
    private get data(): StromData {
        if (this.held === null) {
            // Logged here: a caller that swallows the error is found all the same.
            console.error('The open tree is not whole: its data were asked for');
            throw new TreeNotWholeError();
        }
        return this.held;
    }

    /** The open tree while it is not whole (TreeManager then stores nothing under it); null: it is whole. */
    notWholeTree(): TreeId | null {
        return this.held === null ? this.currentTreeId : null;
    }

    /** From now on the open tree is `whole`, all of it. */
    private set data(whole: StromData) {
        this.held = whole;
    }

    private currentTreeId: TreeId | null = null;
    /** switchTree: the tree being read (null when no switch is under way), and the latest switch's number. */
    private switchingTo: TreeId | null = null;
    /** A stored tree is being read in place of the open file (isLeavingFile). */
    private leavingFile = false;
    private switchSeq = 0;

    // Undo/redo: deep copy of the data taken at the start of the current mutation.
    private pendingBefore: StromData | null = null;
    /** A satellite's people and unions before its edit (only for Person.changedAt; it keeps no undo step). */
    private windowBefore: StromData | null = null;
    /** The research base of `pendingBefore` (it goes on the undo step with it). */
    private pendingBase: ResearchBase | null = null;
    /** The mutation puts a version of the research in place, or the state before one: what is not told there then ('kept' = as it is). */
    private pendingTold: FilesTold | null | 'kept' | undefined;
    /** The mutation restores a backup: the files the tree was to have then (null = the backup does not say). */
    private pendingFiles: ResearchFiles | null | undefined;
    /** The mutation being committed changes only lists of people (an undo step allowed while following a research). */
    private pendingListsOnly = false;
    /**
     * The step puts back a state whole (a backup, a merge's undo or redo): the
     * people keep the time of their last change the state has (spec 136 D4),
     * as the Undo button keeps it.
     */
    private pendingKeepChangedAt = false;
    /** True while a batch (multiple mutations → one undo step) is in progress. */
    private batchActive = false;
    /** Nesting depth of beginBatch/commitBatch (a batch may run inside a batch). */
    private batchDepth = 0;
    /** Whether any inner mutation committed during the current batch. */
    private batchDirty = false;
    /** Description of the first inner mutation of the current batch. */
    private batchFirstDescription: string | null = null;

    /**
     * Notified after every single user mutation is committed (with the audit-log
     * description). The UI uses it to raise the "Undo" toast. NOT fired for bulk
     * flows (import / merge / batch), which pass `silent` — those have their own
     * UI. Set by the UI layer at startup; a no-op until then.
     */
    onMutationCommitted: ((description: string, toast?: MutationToast) => void) | null = null;

    /**
     * Notified after EVERY commit (single or silent bulk flow) and every
     * undo/redo — anything that changes canUndo()/canRedo(). The UI uses it to
     * keep the desktop Undo/Redo toolbar honest. Unlike onMutationCommitted this
     * fires for silent flows too: a silent import/merge/batch/restore still
     * clears the redo stack, so the toolbar must refresh even though no toast is
     * shown. Decoupled from render() because render() can early-return (empty
     * tree, no focus person) before its updateViewModeUI beat runs.
     */
    onUndoRedoChanged: (() => void) | null = null;

    // Pending encrypted embedded data (requires password to unlock)
    private pendingEncryptedEmbedded: EncryptedData | null = null;
    // "Export all" trees of an encrypted file (same password as the envelope)
    private pendingEncryptedAllTrees: EncryptedData | null = null;

    // View mode state
    private viewMode = false;
    /**
     * The embedded file is shown in view mode (spec 153 §7): every file until it is saved in this
     * browser (K082; not a newer app's, which has its own bar). Read with `viewMode`.
     */
    private browseFromFile = false;
    /**
     * The tree that follows a running Strom Research (live bridge). While
     * followed it is read-only — the research is its source of truth — and
     * updates arrive through replaceWithSourceData().
     */
    private liveTreeId: TreeId | null = null;
    /**
     * Set in a satellite window (spec 079): the tree comes from the main
     * window, and every save goes back to it as an edit — never to storage,
     * the tree index or the undo history of this window.
     */
    private windowSink: WindowEditSink | null = null;
    private heldReadOnly: (() => boolean) | null = null;
    /** Called after every save of the open tree (and every undo/redo); see onTreeSaved(). */
    private saveListeners = new Set<() => void>();
    private embeddedEnvelope: EmbeddedDataEnvelope | null = null;
    /** How the open file's author showed names (spec 166 C23); a field goes when the reader chooses it in Settings. */
    private fileNames: TreeNameDisplay | null = null;
    /** Trees this window already kept a backup of when another window saved over them. */
    private otherWindowSnapshots = new Set<TreeId>();
    private embeddedAllTrees: Record<string, { name: string; data: StromData; isHidden?: boolean }> | null = null;
    private activeEmbeddedTreeId: string | null = null;

    // Newer version detection
    private pendingNewerVersionData: StromData | null = null;
    private pendingNewerVersionInfo: { dataVersion: number; appVersion: string } | null = null;
    private newerVersionSource: 'storage' | 'embedded' | null = null;
    private importBlockedDueToVersion = false;

    // ==================== INITIALIZATION ====================

    /**
     * Initialize the DataManager
     */
    async init(): Promise<void> {
        // Initialize TreeManager first
        await TreeManager.init();

        // Check for embedded data (from exported HTML); a large file's images put back first (1127)
        restoreWindowImages();
        const embedded = (window as Window & { STROM_EMBEDDED_DATA?: EmbeddedDataEnvelope }).STROM_EMBEDDED_DATA;
        const allTrees = (window as Window & { STROM_ALL_TREES?: Record<string, { name: string; data: StromData; isHidden?: boolean }> }).STROM_ALL_TREES;

        if (embedded) {
            // Validate envelope format
            if (!isEmbeddedEnvelope(embedded)) {
                console.error('Invalid embedded data format - missing envelope');
                await this.loadStartupTree();
                return;
            }

            this.embeddedEnvelope = embedded;
            this.fileNames = cleanTreeNameDisplay(embedded.names);

            // Store all trees if present (from "Export All" functionality)
            if (allTrees && typeof allTrees === 'object' && !isEncrypted(allTrees)) {
                this.setEmbeddedAllTrees(allTrees, embedded.data as StromData);
            } else if (isEncrypted(allTrees)) {
                // Password-protected "Export all": decrypted together with the
                // envelope (it used to be dropped, restoring only one tree).
                this.pendingEncryptedAllTrees = allTrees;
            }

            // Check if embedded data is encrypted
            const embeddedData = this.embeddedEnvelope.data;
            if (isEncrypted(embeddedData)) {
                // Store encrypted data - will need password prompt
                this.pendingEncryptedEmbedded = embeddedData;
                // Return early - UI will show password prompt, then call handleEmbeddedData
                return;
            }

            // Handle the embedded data (view mode or dialogs)
            this.handleEmbeddedData(embeddedData as StromData);
            return;
        }

        // Load startup tree based on defaultTreeId setting
        await this.loadStartupTree();
    }

    /**
     * Handle embedded data - enter view mode or show dialog
     * Called after init or after decryption
     */
    private handleEmbeddedData(data: StromData): void {
        if (!this.embeddedEnvelope) return;
        this.applyEmbeddedCardView(this.embeddedEnvelope);

        // Check data version compatibility
        const dataVersion = data.version ?? 1;
        if (dataVersion > STROM_DATA_VERSION) {
            // Data is from newer version - allow view mode but block import
            this.pendingNewerVersionData = data;
            this.pendingNewerVersionInfo = {
                dataVersion,
                appVersion: this.embeddedEnvelope.appVersion
            };
            this.newerVersionSource = 'embedded';
            // UI will show warning dialog via initViewMode
            return;
        }

        // Any file is read in view mode (spec 153 §7, K082); one that asks for editing is saved here right after (opensForEdit).
        this.browseFromFile = true;

        // Check if same export already exists in localStorage
        const existingTree = TreeManager.findTreeByExportId(this.embeddedEnvelope.exportId);

        if (existingTree) {
            // Tree from this export already exists - UI will show choice dialog
            // For now, enter view mode - UI will handle showing the dialog
            this.viewMode = true;
            this.data = migrateData(data);
            // Set current tree to null in view mode (not editing any localStorage tree)
            this.currentTreeId = null;
        } else {
            // New export - enter view mode
            this.viewMode = true;
            this.data = migrateData(data);
            this.currentTreeId = null;
        }
    }

    /**
     * The card type the file asks for (a gift package's app, spec 093 K5.7),
     * set before the first drawing — only when the reader never chose one
     * (their own choice is never replaced) and this window keeps settings.
     */
    private applyEmbeddedCardView(envelope: EmbeddedDataEnvelope): void {
        if (SettingsManager.isReadOnly()) return;
        // The photo on the card as the author's app drew it (a saved HTML tree, spec 176 K2.3).
        const photo = embeddedCardPhoto(envelope.cardPhoto, SettingsManager.hasCardPhoto());
        if (photo) SettingsManager.setCardPhoto(photo);
        // The diagram's spacing of a gift package's own card settings (1221), only when the reader never chose one.
        const spacing = embeddedTreeSpacing(envelope.view, SettingsManager.hasTreeSpacing());
        if (spacing) SettingsManager.setTreeSpacing(spacing);
        const view = embeddedCardView(envelope.view, SettingsManager.hasCardDensity());
        if (!view) return;
        if (view.fields) SettingsManager.setCardFields(view.fields);
        SettingsManager.setCardDensity(view.density);
    }

    /**
     * How names show in the tree shown now by its own default (spec 166 C23):
     * the open file's author's while it is read from the file, a saved tree's
     * from someone else's file; null — Settings alone (the person's own trees).
     */
    treeNameDisplay(): TreeNameDisplay | null {
        if (this.viewMode && this.currentTreeId === null && this.embeddedEnvelope) return this.fileNames;
        if (!this.currentTreeId) return null;
        return TreeManager.getTreeMetadata(this.currentTreeId)?.authorNames ?? null;
    }

    /**
     * Each fact's reliability the open file carries (spec 167 §4, envelope `reliability`): while its tree is read
     * from the file, the marks show by it (`researchTree`: the author's tree was a research's), whatever the
     * reader's Settings say. Null: a file without it (older, or the choice off) or no file: Settings alone.
     */
    fileReliability(): { on: boolean; researchTree: boolean } | null {
        if (!this.viewMode || this.currentTreeId !== null) return null;
        const r = this.embeddedEnvelope?.reliability;
        return r ? { on: true, researchTree: r.researchTree === true } : null;
    }

    /**
     * The living the open file protects though its data name them (spec 167 §4): their facts carry no mark
     * on the cards, in the bubbles nor in the pages. The people its reliability lists (a gift's app), else
     * every living person of a file that protects its living (`privacy`). Null: none (no file, or nobody protected).
     */
    fileShielded(): ReadonlySet<string> | null {
        if (!this.viewMode || this.currentTreeId !== null || !this.embeddedEnvelope) return null;
        const listed = this.embeddedEnvelope.reliability?.shielded;
        if (Array.isArray(listed) && listed.length) {
            return this.derived('file-shielded', listed.join(','), () => new Set<string>(listed.filter(id => typeof id === 'string')));
        }
        if (!protectsLiving(this.embeddedEnvelope.privacy)) return null;
        return this.derived('living-ids', String(new Date().getFullYear()), d => livingPersonIds(d));
    }

    /**
     * The yearly anniversaries of deaths, as they show now: as chosen in Settings; never chosen, a file read
     * in view mode shows them as its author had them (the envelope's `anniversaries`), everything else not.
     */
    showsDeathAnniversaries(): boolean {
        if (!SettingsManager.hasDeathAnniversaries() && this.isBrowseFromFile() && this.currentTreeId === null) {
            return this.embeddedEnvelope?.anniversaries?.deaths === true;
        }
        return SettingsManager.isDeathAnniversariesEnabled();
    }

    /**
     * Whose anniversaries show in the open tree (spec 078): null = everyone's (the option off, no default person to go
     * by, or a file: a gift and a saved page show all, the option is the reader's own). Worked out once per state of
     * the tree and its default person, not at every redraw.
     */
    anniversaryCircle(): AnniversaryCircle | null {
        if (this.currentTreeId === null || !SettingsManager.isAnniversariesRelativesOnly()) return null;
        return this.derived('anniversary-circle', String(this.data.defaultPersonId ?? ''), anniversaryCircle);
    }

    /**
     * What the device remembers of the anniversaries belongs to (the card shown today, the list looked at): the open
     * tree; in a file read in view mode the file (its export id) and its tree shown. Null: neither, nothing is shown.
     */
    anniversariesKey(): string | null {
        if (!this.viewMode) return this.currentTreeId;
        const id = this.isBrowseFromFile() ? this.embeddedEnvelope?.exportId : null;
        return id ? `file-${id}${this.activeEmbeddedTreeId ? `-${this.activeEmbeddedTreeId}` : ''}` : null;
    }

    /**
     * The person chose how names show in Settings (spec 166 C23): that field
     * follows Settings from now on in every tree, the open file's included.
     */
    dropAuthorNames(field: keyof TreeNameDisplay): void {
        if (this.fileNames) {
            const rest: TreeNameDisplay = { ...this.fileNames };
            delete rest[field];
            this.fileNames = cleanTreeNameDisplay(rest);
        }
        TreeManager.dropAuthorNames(field);
    }

    /**
     * Check if there is pending encrypted embedded data
     */
    hasPendingEncryptedData(): boolean {
        return this.pendingEncryptedEmbedded !== null;
    }

    /**
     * Get pending encrypted embedded data for password validation
     */
    getPendingEncryptedData(): EncryptedData | null {
        return this.pendingEncryptedEmbedded;
    }

    /**
     * Remember the "Export all" trees and mark the one the envelope shows as
     * active (the switcher used to highlight simply the first tree).
     */
    private setEmbeddedAllTrees(
        allTrees: Record<string, { name: string; data: StromData; isHidden?: boolean }>,
        shown: StromData | null
    ): void {
        this.embeddedAllTrees = allTrees;
        const ids = Object.keys(allTrees);
        const name = this.embeddedEnvelope?.treeName;
        const shownJson = shown ? JSON.stringify(shown) : null;
        const exact = shownJson !== null
            ? ids.find(id => allTrees[id].name === name && JSON.stringify(allTrees[id].data) === shownJson)
            : undefined;
        const byName = ids.find(id => allTrees[id].name === name);
        this.activeEmbeddedTreeId = exact ?? byName ?? ids[0] ?? null;
    }

    /**
     * Decrypt the pending embedded file with ITS password. Uses a key derived
     * just for this file — it must never replace the local session key, or
     * the user's own encrypted trees become unreadable and get overwritten
     * (review K8). Returns false on a wrong password.
     */
    async decryptEmbeddedData(password: string): Promise<'ok' | CryptoFailure> {
        const pending = this.pendingEncryptedEmbedded;
        if (!pending) return 'error';
        let data: StromData;
        try {
            data = JSON.parse(await decrypt(pending, password)) as StromData;
        } catch (err) {
            // Only an AES-GCM refusal is a wrong password (GitHub #13).
            return classifyCryptoError(err);
        }
        if (this.pendingEncryptedAllTrees) {
            try {
                const all = JSON.parse(await decrypt(this.pendingEncryptedAllTrees, password));
                if (all && typeof all === 'object') this.setEmbeddedAllTrees(all, data);
            } catch {
                // Different password for the trees bundle: keep the single tree.
            }
            this.pendingEncryptedAllTrees = null;
        }
        this.loadDecryptedEmbeddedData(data);
        return 'ok';
    }

    /**
     * Load decrypted embedded data after password verification
     * @param decryptedData The decrypted StromData
     */
    loadDecryptedEmbeddedData(decryptedData: StromData): void {
        // Clear pending encrypted data
        this.pendingEncryptedEmbedded = null;

        // Handle embedded data with view mode logic
        this.handleEmbeddedData(decryptedData);

        // Notify UI of data change
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    }

    // ==================== VIEW MODE ====================

    /**
     * Check if a person is locked (either individually or via tree lock).
     * `exceptFollow`: as if the tree did not follow a live research (1123).
     */
    isPersonLocked(personId: PersonId, opts: LockCheck = {}): boolean {
        if (this.isLocked()) return true;
        const person = this.data.persons[personId];
        if (person?.isLocked) return true;
        return this.isTreeLocked(opts);
    }

    /**
     * Check if the active tree is locked. `exceptFollow`: following a live
     * research is left out (1123: Link to… is offered in a followed tree, its
     * dialog says the tree is read-only and offers End following); every other
     * reason still counts.
     */
    isTreeLocked(opts: LockCheck = {}): boolean {
        if (this.windowSink?.readOnly()) return true;
        if (this.heldReadOnly?.()) return true;
        if (!opts.exceptFollow && this.isLiveFollowing()) return true;
        if (this.isNewerData()) return true;
        const meta = TreeManager.getActiveTreeMetadata();
        return meta?.isLocked === true;
    }

    /**
     * A further reason the open tree is read-only now: a device of the home
     * network away from the computer with the research shows the tree as last
     * known, nothing edited until it is back (spec 094 §7). Null: none.
     */
    setHeldReadOnly(check: (() => boolean) | null): void {
        this.heldReadOnly = check;
    }

    /** Mark the tree that follows a live research (null = none). */
    setLiveTree(treeId: TreeId | null): void {
        const changed = this.liveTreeId !== treeId;
        this.liveTreeId = treeId;
        // Open dialogs that write the tree say at once that it became read-only, or writable again.
        if (changed && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(LIVE_FOLLOW_EVENT));
    }

    /** The tree that follows a live research, if any. */
    getLiveTreeId(): TreeId | null {
        return this.liveTreeId;
    }

    /** The open tree is following a live research (read-only meanwhile). */
    isLiveFollowing(): boolean {
        return this.liveTreeId !== null && this.liveTreeId === this.currentTreeId;
    }

    /**
     * Check if currently in view mode (read-only)
     */
    isViewMode(): boolean {
        return this.viewMode;
    }

    /**
     * The local data is locked: encryption is on and the session was not
     * unlocked (startup prompt cancelled), the open tree could not be
     * decrypted with the session key, or an encrypted embedded file still
     * waits for its password. The in-memory tree is then an empty stand-in
     * that is never saved, so nothing may be edited until unlocking.
     */
    isLocked(): boolean {
        if (this.viewMode) return false;
        if (this.pendingEncryptedEmbedded) return true;
        return this.currentTreeId !== null && TreeManager.isTreeUnreadable(this.currentTreeId);
    }

    /**
     * The open tree was saved by a newer version of the app: it is shown as
     * stored but read-only — no edit, no import into it, nothing from the
     * research — and never saved (this version would drop what it does not
     * know). Updating the app makes it editable again.
     */
    isNewerData(): boolean {
        return !this.viewMode && this.currentTreeId !== null && TreeManager.isTreeNewer(this.currentTreeId);
    }

    /** No edits allowed: read-only view of an embedded file, locked data, a newer app's tree, or view mode (spec 153). */
    isReadOnly(): boolean {
        return this.isFrozen() || this.isBrowse();
    }

    /**
     * Nothing may be stored: an embedded file, locked data or a newer app's
     * tree. View mode is no such state: the tree it shows is still stored as
     * it changes from its source (a followed research) and remembers its focus.
     */
    private isFrozen(): boolean {
        return this.viewMode || this.isLocked() || this.isNewerData();
    }

    /**
     * View mode (spec 153): the tree for reading only, a person's choice —
     * the open file's (`browseFromFile`) or the open tree's (its metadata).
     * The UI hides every edit, check and research action; the data layer
     * refuses edits (beginMutation).
     */
    isBrowse(): boolean {
        if (this.viewMode) return this.browseFromFile;
        // A satellite window (spec 079): the main window's state, live from its status.
        const followed = this.windowSink?.browse?.();
        if (followed !== undefined) return followed;
        return this.currentTreeId !== null && TreeManager.isViewModeTree(this.currentTreeId);
    }

    /** View mode of an embedded file, not of a stored tree. */
    isBrowseFromFile(): boolean {
        return this.viewMode && this.browseFromFile;
    }

    /** The open file was written to open ready for editing (Export → HTML's "Open in view mode" off, K082). */
    opensForEdit(): boolean {
        return this.isBrowseFromFile() && this.embeddedEnvelope?.viewMode === false;
    }

    /**
     * A gift's app read from its file (1220), not yet saved here: the envelope's `gift`, or the card
     * type only a gift's app carries (`view`, gifts made before the mark).
     */
    isGiftFile(): boolean {
        const e = this.embeddedEnvelope;
        return this.viewMode && this.currentTreeId === null && !!e && (e.gift === true || !!e.view);
    }

    /**
     * Get the embedded envelope (for UI dialogs)
     */
    getEmbeddedEnvelope(): EmbeddedDataEnvelope | null {
        return this.embeddedEnvelope;
    }

    /**
     * The stored tree of this file holds something the file does not
     * (stored-copy.ts): "Start again from the file" would lose it. `changedAt`:
     * when it was edited, null when that is not known. Null when nothing
     * would be lost. A copy that cannot be read now (locked) counts as
     * changed when it was ever edited.
     */
    async storedCopyChanged(): Promise<{ changedAt: string | null } | null> {
        const envelope = this.embeddedEnvelope;
        const tree = envelope && TreeManager.findTreeByExportId(envelope.exportId);
        if (!tree) return null;
        const edited = Date.parse(tree.changedAt ?? '');
        // A tree saved from this file was edited after it, whatever the clocks of the two devices say. The tree the
        // file was made of may have its last edit before the file: then the file is only a part of it.
        const known = Number.isFinite(edited) && (tree.sourceExportId === envelope.exportId || edited > Date.parse(envelope.exportedAt ?? ''));
        const changed = { changedAt: known ? tree.changedAt! : null };
        const stored = await TreeManager.getTreeData(tree.id);
        if (!stored) return known ? changed : null;
        const file = this.viewMode ? this.data : migrateData(structuredClone(envelope.data));
        return await sameStoredCopy(migrateData(stored), file) ? null : changed;
    }

    /**
     * Check if there is an existing tree from the same export
     */
    getExistingTreeFromExport(): { id: TreeId; name: string } | null {
        if (!this.embeddedEnvelope) return null;
        const tree = TreeManager.findTreeByExportId(this.embeddedEnvelope.exportId);
        if (tree) {
            return { id: tree.id, name: tree.name };
        }
        return null;
    }

    /**
     * Get list of embedded trees for view mode tree switcher
     */
    getEmbeddedTrees(): Array<{ id: string; name: string; isActive: boolean }> {
        if (!this.viewMode) return [];

        // If we have all trees (from "Export All"), use those
        if (this.embeddedAllTrees) {
            return Object.entries(this.embeddedAllTrees).map(([id, tree]) => ({
                id,
                name: tree.name,
                isActive: id === this.activeEmbeddedTreeId
            }));
        }

        // Single tree from envelope
        if (this.embeddedEnvelope) {
            return [{
                id: 'main',
                name: this.embeddedEnvelope.treeName,
                isActive: true
            }];
        }

        return [];
    }

    /**
     * Switch to a different embedded tree (view mode only)
     */
    switchEmbeddedTree(treeId: string): boolean {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        if (!this.viewMode || !this.embeddedAllTrees) return false;

        const tree = this.embeddedAllTrees[treeId];
        if (!tree) return false;

        this.activeEmbeddedTreeId = treeId;
        this.data = migrateData(tree.data);

        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
        return true;
    }

    /**
     * Get current embedded tree name
     */
    getCurrentEmbeddedTreeName(): string | null {
        if (!this.viewMode) return null;

        if (this.embeddedAllTrees && this.activeEmbeddedTreeId) {
            return this.embeddedAllTrees[this.activeEmbeddedTreeId]?.name || null;
        }

        return this.embeddedEnvelope?.treeName || null;
    }

    /**
     * Generate unique tree name - add date suffix if name already exists
     */
    private getUniqueTreeName(baseName: string, existingNames: Set<string>): string {
        if (!existingNames.has(baseName.toLowerCase())) {
            return baseName;
        }

        // Add date/time suffix (in the UI language and its locale)
        const now = new Date();
        const lang = getCurrentLanguage();
        const locale = lang === 'cs' ? 'cs-CZ' : lang === 'de' ? 'de-DE' : lang === 'pl' ? 'pl-PL' : 'en-US';
        const dateStr = now.toLocaleDateString(locale);
        const timeStr = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
        const suffix = strings.storageSafety.importedSuffix(dateStr, timeStr);
        let name = `${baseName} (${suffix})`;

        // If still exists (unlikely), add counter
        if (existingNames.has(name.toLowerCase())) {
            let counter = 2;
            while (existingNames.has(`${baseName} (${suffix} ${counter})`.toLowerCase())) {
                counter++;
            }
            name = `${baseName} (${suffix} ${counter})`;
        }

        return name;
    }

    /**
     * Import all embedded trees to storage
     * @returns Number of trees imported
     */
    async importAllEmbeddedTrees(opts: { keepBrowse?: boolean } = {}): Promise<{ imported: number; skipped: number }> {
        if (!this.viewMode || this.leavingFile) return { imported: 0, skipped: 0 };
        // "Save in this browser" from view mode keeps it on the saved tree (spec 153 §7); Edit saves without.
        const keepBrowse = opts.keepBrowse === true && this.browseFromFile;

        let imported = 0;
        const skipped = 0;
        const existingNames = new Set(TreeManager.getTrees().map(t => t.name.toLowerCase()));
        const exportId = this.embeddedEnvelope?.exportId;
        let lastImportedId: TreeId | null = null;
        // The tree the file shows stays open after it is saved here, whichever comes last in the file.
        let shownId: TreeId | null = null;

        // If we have all trees (from "Export All")
        if (this.embeddedAllTrees) {
            for (const [embeddedId, tree] of Object.entries(this.embeddedAllTrees)) {
                const name = this.getUniqueTreeName(tree.name, existingNames);
                const newTreeId = TreeManager.createTreeFromImport(migrateData(tree.data), name);
                // Apply isHidden flag if it was set in the export
                if (tree.isHidden) {
                    TreeManager.setTreeVisibility(newTreeId, true);
                }
                // The envelope's tree carries the export id, so reopening the
                // same file offers this tree instead of another copy (V7).
                if (embeddedId === this.activeEmbeddedTreeId) {
                    shownId = newTreeId;
                    if (exportId) TreeManager.setSourceExportId(newTreeId, exportId);
                }
                // Its names show as the author's app showed them (spec 166 C23).
                if (this.fileNames) TreeManager.setAuthorNames(newTreeId, this.fileNames);
                if (keepBrowse) TreeManager.setViewModeTree(newTreeId, true);
                existingNames.add(name.toLowerCase());
                lastImportedId = newTreeId;
                imported++;
            }
        } else if (this.embeddedEnvelope) {
            // Single tree
            const name = this.getUniqueTreeName(this.embeddedEnvelope.treeName, existingNames);
            const newTreeId = TreeManager.createTreeFromImport(this.data, name);
            if (exportId) TreeManager.setSourceExportId(newTreeId, exportId);
            if (this.fileNames) TreeManager.setAuthorNames(newTreeId, this.fileNames);
            if (keepBrowse) TreeManager.setViewModeTree(newTreeId, true);
            if (this.embeddedEnvelope.auditLog) {
                await AuditLogManager.importForTree(newTreeId, this.embeddedEnvelope.auditLog);
            }
            lastImportedId = newTreeId;
            imported = 1;
        }

        // Remove empty default tree after import
        if (imported > 0) {
            await this.removeEmptyDefaultTree();
        }

        // Switch to the tree shown, else the last imported one
        const trees = TreeManager.getTrees();
        const opened = shownId ?? lastImportedId;
        const target = opened && TreeManager.getTreeMetadata(opened)
            ? opened
            : trees.length > 0 ? trees[trees.length - 1].id : null;
        // The file stays shown (read-only) until the saved tree is read, and when it could not be.
        if (target && await this.switchTree(target, { fromFile: true })) {
            window.dispatchEvent(new CustomEvent('strom:view-mode-exit'));
        }

        return { imported, skipped };
    }

    /**
     * Restore an "Export all" backup: every entry becomes a NEW tree (names
     * made unique), with its audit log when the backup carries one. Switches
     * to the last imported tree. Returns the new tree ids. Each is a copy of
     * the tree it was backed up from (`treeId`, its key in the backup)
     * without research: one research, one tree (spec 139 K5.2).
     */
    async importTreesAsNew(
        entries: Array<{ name: string; data: StromData; isHidden?: boolean; auditLog?: import('./types.js').AuditLog; viewLinks?: unknown; treeId?: string }>
    ): Promise<TreeId[]> {
        if (this.viewMode) return [];
        const existingNames = new Set(TreeManager.getTrees().map(t => t.name.toLowerCase()));
        const ids: TreeId[] = [];
        for (const entry of entries) {
            const name = this.getUniqueTreeName(entry.name || strings.treeManager.importTreeName, existingNames);
            const id = TreeManager.createTreeFromImport(migrateData(entry.data), name);
            if (entry.treeId) TreeManager.detachAsCopy(id, { treeId: entry.treeId as TreeId, name: entry.name || name });
            if (entry.isHidden) TreeManager.setTreeVisibility(id, true);
            if (entry.auditLog) await AuditLogManager.importForTree(id, entry.auditLog);
            // The view links a backup carried (a device setting of the tree).
            if (entry.viewLinks) restoreViewLinks(id, entry.viewLinks);
            existingNames.add(name.toLowerCase());
            ids.push(id);
        }
        if (ids.length === 0) return ids;
        await this.removeEmptyDefaultTree();
        CrossTree.invalidateCache();
        // Land on a visible imported tree (never activate a hidden one).
        const target = [...ids].reverse().find(id => !TreeManager.getTreeMetadata(id)?.isHidden) ?? null;
        // The switch says data-changed and tree-switched itself; all of them hidden: said here.
        const opened = target ? await this.switchTree(target) : false;
        if (!opened && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('strom:data-changed'));
            window.dispatchEvent(new CustomEvent('strom:tree-switched'));
        }
        return ids;
    }

    /**
     * Import from view mode with specified action
     * @param action 'new' = create new tree, 'update' = update existing, 'copy' = create copy
     */
    async importFromViewMode(action: ViewModeImportAction): Promise<void> {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        if (!this.embeddedEnvelope || !this.viewMode || this.leavingFile) return;

        const data = this.data;
        const existingTree = TreeManager.findTreeByExportId(this.embeddedEnvelope.exportId);

        switch (action) {
            case 'new': {
                // Create new tree linked to this export
                const treeId = TreeManager.createTreeFromImport(data, this.embeddedEnvelope.treeName);
                TreeManager.setSourceExportId(treeId, this.embeddedEnvelope.exportId);
                if (this.fileNames) TreeManager.setAuthorNames(treeId, this.fileNames);
                this.currentTreeId = treeId;
                // Remove empty default tree(s) after import
                await this.removeEmptyDefaultTree();
                break;
            }

            case 'update': {
                // Update existing tree — a backup of what it held first (as any import over a tree),
                // whatever the automatic backups setting (spec 134 K0.4).
                if (existingTree) {
                    const before = await TreeManager.getTreeData(existingTree.id);
                    if (before) await createSnapshot(existingTree.id, before, 'pre-import', Date.now(),
                        TreeManager.backupResearchBase(existingTree.id, TreeManager.researchBaseOf(existingTree.id)));
                    // A copy that is gone or damaged: the file takes its place (confirmed by the person).
                    if (TreeManager.treeFailure(existingTree.id)) {
                        if (!await TreeManager.replaceFailedTree(existingTree.id, data)) throw new Error('The copy could not be replaced');
                    } else {
                        TreeManager.updateTreeFromImport(existingTree.id, data);
                    }
                    this.currentTreeId = existingTree.id;
                    TreeManager.setActiveTree(existingTree.id);
                }
                break;
            }

            case 'copy': {
                // Create copy with new name (no sourceExportId - it's a new lineage)
                const copyName = freeCopyName(this.embeddedEnvelope.treeName, TreeManager.getTrees().map(t => t.name));
                const treeId = TreeManager.createTreeFromImport(data, copyName);
                if (this.fileNames) TreeManager.setAuthorNames(treeId, this.fileNames);
                this.currentTreeId = treeId;
                // Remove empty default tree(s) after import
                await this.removeEmptyDefaultTree();
                break;
            }
        }

        // Import audit log if present
        if (this.embeddedEnvelope.auditLog && this.currentTreeId) {
            await AuditLogManager.importForTree(this.currentTreeId, this.embeddedEnvelope.auditLog);
        }

        // Exit view mode
        this.viewMode = false;
        this.browseFromFile = false;
        this.embeddedEnvelope = null;

        // Notify UI
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
        window.dispatchEvent(new CustomEvent('strom:tree-switched'));
        window.dispatchEvent(new CustomEvent('strom:view-mode-exit'));
    }

    /**
     * Switch to stored version of the tree (exit view mode, load from storage).
     * False: it could not be read, the file stays shown in view mode.
     */
    async switchToStoredVersion(): Promise<boolean> {
        if (!this.embeddedEnvelope) return false;

        const existingTree = TreeManager.findTreeByExportId(this.embeddedEnvelope.exportId);
        return !!existingTree && await this.switchTree(existingTree.id, { fromFile: true });
    }

    /** A stored tree is being read in place of the open file, which stays shown read-only until then. */
    isLeavingFile(): boolean {
        return this.leavingFile;
    }

    // ==================== VERSION COMPATIBILITY ====================

    /**
     * Check if there is pending newer version data
     */
    hasNewerVersionData(): boolean {
        return this.pendingNewerVersionData !== null;
    }

    /**
     * Get info about the newer version data
     */
    getNewerVersionInfo(): { dataVersion: number; appVersion: string; currentVersion: number } | null {
        if (!this.pendingNewerVersionInfo) return null;
        return {
            ...this.pendingNewerVersionInfo,
            currentVersion: STROM_DATA_VERSION
        };
    }

    /**
     * Export the newer version data as JSON (for user to import in newer app)
     */
    async exportNewerVersionData(): Promise<void> {
        if (!this.pendingNewerVersionData) return;

        const dataStr = JSON.stringify(await expandedData(this.pendingNewerVersionData), null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'family-tree-export.json';
        a.click();
        URL.revokeObjectURL(a.href);
    }

    /**
     * Enter view mode with newer version data (read-only, import blocked)
     */
    viewNewerVersionData(): void {
        if (!this.pendingNewerVersionData) return;

        // Load data in view mode - import will be blocked
        this.viewMode = true;
        this.importBlockedDueToVersion = true;
        this.data = migrateData(this.pendingNewerVersionData);
        this.currentTreeId = null;

        // Clear pending state
        this.pendingNewerVersionData = null;
        this.pendingNewerVersionInfo = null;
        this.newerVersionSource = null;

        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    }

    /**
     * Check if import is blocked due to version mismatch
     */
    isImportBlocked(): boolean {
        return this.importBlockedDueToVersion;
    }

    /**
     * Get the source of newer version data (for UI to show correct dialog)
     */
    getNewerVersionSource(): 'storage' | 'embedded' | null {
        return this.newerVersionSource;
    }

    /**
     * Check if JSON data version is compatible before import
     * @returns true if compatible, false if newer version
     */
    checkJsonVersion(data: StromData): { compatible: boolean; dataVersion: number; currentVersion: number } {
        const dataVersion = data.version ?? 1;
        return {
            compatible: dataVersion <= STROM_DATA_VERSION,
            dataVersion,
            currentVersion: STROM_DATA_VERSION
        };
    }

    /**
     * Load the startup tree based on defaultTreeId setting
     */
    private async loadStartupTree(): Promise<void> {
        // Get the tree that should be loaded at startup
        const startupTreeId = TreeManager.getStartupTreeId();

        if (startupTreeId) {
            // Set as active tree
            TreeManager.setActiveTree(startupTreeId);

            // Load audit log cache for startup tree
            await AuditLogManager.loadForTree(startupTreeId);

            // Locked / undecryptable data loads as an empty stand-in, but
            // TreeManager refuses to save over it (review K8). The tree's id
            // becomes the open one together with its data, never before
            // (see switchTree).
            const treeData = await TreeManager.getTreeData(startupTreeId, { opening: true });
            if (treeData) {
                await TreeManager.adoptStoredData(startupTreeId);
                this.currentTreeId = startupTreeId;
                this.data = migrateData(treeData);
                TreeManager.markDemoTree(startupTreeId, this.data);
                TreeManager.noteTreeContents(startupTreeId, this.data);
                return;
            }
            this.currentTreeId = startupTreeId;
            this.data = this.createEmptyData();
            return;
        }

        // No startup tree or tree data not found - create empty data
        this.currentTreeId = TreeManager.getActiveTreeId();
        this.data = this.createEmptyData();
    }

    /** Collaboration: leave embedded view mode and open a local tree (reply-merge flow). */
    async leaveViewModeToTree(treeId: TreeId): Promise<boolean> {
        return this.switchTree(treeId, { fromFile: true });
    }

    /**
     * Switch to a different tree
     * @param treeId The tree to switch to
     * @param opts.fromFile the open file is left with it; a tree that cannot be read leaves the file shown
     * @returns true if successful
     */
    async switchTree(treeId: TreeId, opts: { fromFile?: boolean } = {}): Promise<boolean> {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        // The open tree's id and its data change TOGETHER, in one step after
        // the new tree is read: until then both stay the previous tree's.
        // Setting the id first left a window (reading, decrypting, migrating
        // the new tree) where the id was the new tree's and the data still the
        // previous one's — a send to the research in it carried the previous
        // tree under the new one's link, and a save wrote it over the new
        // tree's storage. An edit made meanwhile stays the previous tree's
        // and is saved there.
        const seq = ++this.switchSeq;
        this.switchingTo = treeId;
        // View mode of the open file ends in that same step too: ended before
        // the read, the window held the file's people with no tree id, and an
        // edit made meanwhile was saved nowhere (1230). A later switch that
        // takes over leaves the file as well.
        if (opts.fromFile) this.leavingFile = true;
        let treeData: StromData | null;
        let another = false;
        try {
            // Flush pending writes (including the per-tree save queues) before
            // switching (ensure current tree data is persisted)
            await TreeManager.flush();
            if (!TreeManager.getTreeMetadata(treeId)) return false;
            treeData = await TreeManager.getTreeData(treeId, { opening: true });
            if (treeData) await TreeManager.adoptStoredData(treeId);
            // A later switch took over while this one read: it opens its tree.
            if (seq !== this.switchSeq) return false;
            if (this.leavingFile && !treeData) {
                // Locked / wrong key: the UI offers unlocking; no empty stand-in takes the file's place.
                if (TreeManager.isTreeUnreadable(treeId) && typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('strom:tree-unreadable', { detail: { treeId } }));
                }
                return false;
            }
            const data = treeData ? migrateData(treeData) : this.createEmptyData();
            if (!TreeManager.setActiveTree(treeId)) return false;
            if (this.leavingFile) {
                this.viewMode = false;
                this.browseFromFile = false;
                this.embeddedEnvelope = null;
                this.embeddedAllTrees = null;
                this.activeEmbeddedTreeId = null;
            }
            this.rollbackEditSession();   // a dialog staged on the previous tree meanwhile
            another = this.currentTreeId !== treeId;
            this.currentTreeId = treeId;
            this.data = data;
            // An older sample tree is known by its content (never sent to a research).
            if (treeData) TreeManager.markDemoTree(treeId, this.data);
            // The Manage trees row's import source and merges of an older tree (spec 139 §7.2).
            if (treeData) TreeManager.noteTreeContents(treeId, this.data);
        } finally {
            if (seq === this.switchSeq) {
                this.switchingTo = null;
                this.leavingFile = false;
            }
        }
        if (treeData) {
            this.announceNewerData(treeId, treeData);
        } else if (TreeManager.isTreeUnreadable(treeId) && typeof window !== 'undefined') {
            // Locked / wrong key: an empty stand-in that is never saved (K8);
            // let the UI offer unlocking.
            window.dispatchEvent(new CustomEvent('strom:tree-unreadable', { detail: { treeId } }));
        }

        // Load audit log cache for the new tree
        await AuditLogManager.loadForTree(treeId);

        // Save last tree if setting is LAST_FOCUSED
        TreeManager.saveLastTree(treeId);

        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('strom:data-changed'));
            // Another tree than before (not the open one read again): said here, once, for every
            // way of switching, so what belongs to the tree left goes with it. Callers never add
            // it. A later switch that already took over says its own.
            if (another && this.currentTreeId === treeId) window.dispatchEvent(new CustomEvent('strom:tree-switched'));
        }
        return true;
    }

    /**
     * A tree stored by a newer app (data version above this one's), opened
     * after the start (the startup check covers only the first tree): the UI
     * says so — what this version does not know is dropped at its next save.
     */
    private announceNewerData(treeId: TreeId, stored: StromData): void {
        const dataVersion = stored.version ?? 1;
        if (dataVersion > STROM_DATA_VERSION && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('strom:newer-data', { detail: { treeId, dataVersion } }));
        }
    }

    /** Tree `treeId` is being read to be opened (switchTree), the one before still open. */
    isOpening(treeId: TreeId): boolean {
        return this.switchingTo === treeId;
    }

    /**
     * Reload current tree data (async, for encrypted data)
     * Used after unlocking crypto session to load decrypted data
     */
    async reloadCurrentTree(): Promise<void> {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        if (!this.currentTreeId) return;

        const treeId = this.currentTreeId;
        const treeData = await TreeManager.getTreeData(treeId, { opening: true });
        if (treeData) {
            await TreeManager.adoptStoredData(treeId);
            this.announceNewerData(treeId, treeData);
            this.data = migrateData(treeData);
            TreeManager.noteTreeContents(treeId, this.data);
        } else {
            this.data = this.createEmptyData();
            // Unlocked, but this tree carries another key (e.g. the startup
            // prompt opened a different tree's password): let the UI ask for
            // this tree's own password (K8).
            if (TreeManager.isTreeUnreadable(treeId) && typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('strom:tree-unreadable', { detail: { treeId } }));
            }
        }

        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    }

    /**
     * Get current tree ID
     */
    getCurrentTreeId(): TreeId | null {
        return this.currentTreeId;
    }

    /**
     * The open tree's data when they are tree `treeId`'s, else null. What
     * goes somewhere as "tree X" (the research, a file) takes its data here,
     * never getData() beside an id read apart.
     */
    getDataFor(treeId: TreeId): StromData | null {
        return this.currentTreeId === treeId ? this.data : null;
    }

    /** A switch to another tree is reading it (the open tree is still the previous one). */
    isSwitchingTree(): boolean {
        return this.switchingTo !== null;
    }

    /**
     * A switch is reading tree `treeId` to open it. Only that tree waits for
     * the switch: the open tree's data are its own until the switch ends
     * (getDataFor), and any other tree is read from storage.
     */
    isSwitchingTo(treeId: TreeId): boolean {
        return this.switchingTo === treeId;
    }

    private createEmptyData(): StromData {
        return createEmptyData();
    }

    /** An edit of the user's reached storage: the tree now differs from its last file copy. */
    private noteUserChange(): void {
        if (this.isReadOnly() || this.editSession || !this.currentTreeId) return;
        if (this.windowSink) {
            // A satellite keeps no tree index: only the signal (the table's "saved" mark).
            if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:user-change', { detail: { treeId: this.currentTreeId } }));
            return;
        }
        TreeManager.noteUserChange(this.currentTreeId);
    }

    /** Store the open tree again as it is (its research base changed: they are stored together). */
    resaveCurrent(): void {
        this.save('state');
    }

    /**
     * Keep a tree check's report with the open tree (spec 091 D2): it and the
     * one before it, no undo step and no edit of the user's. False when the
     * tree is not the open one or cannot be changed (the report then lives
     * only while its window is open).
     */
    storeHealthReport(treeId: TreeId, report: HealthReport): boolean {
        if (this.currentTreeId !== treeId || this.isReadOnly() || this.windowSink) return false;
        this.data.healthReports = keepHealthReports(this.data.healthReports, report);
        this.save('state');
        return true;
    }

    /**
     * Change a kept report in place (spec 184 §3, §10: its AI run's state, its built-in checks recalculated),
     * under the same conditions as storeHealthReport. `undefined` in the patch removes a field. Returns the
     * report as kept, or null when nothing was stored (not the open tree, read-only, no such report).
     */
    updateHealthReport(treeId: TreeId, id: string, patch: Partial<HealthReport>): HealthReport | null {
        if (this.currentTreeId !== treeId || this.isReadOnly() || this.windowSink) return null;
        const list = this.data.healthReports ?? [];
        const at = list.findIndex(r => r.id === id);
        if (at < 0) return null;
        const next = patchHealthReport(list[at], patch);
        this.data.healthReports = keepHealthReports(list, next);
        this.save('state');
        return next;
    }

    /**
     * A kept report opened after its AI run finished (spec 184 §3): its findings read, the dot goes. False when
     * nothing was to mark or nothing was stored.
     */
    markHealthReportRead(treeId: TreeId, id: string, now = new Date()): boolean {
        const r = this.currentTreeId === treeId ? this.data.healthReports?.find(x => x.id === id) : undefined;
        if (!r || !hasUnreadAi(r)) return false;
        return !!this.updateHealthReport(treeId, id, { readAt: now.toISOString(), aiNew: 0 });
    }

    /**
     * Images that came after the tree (spec 116, image-loads.ts) put into
     * the open tree `treeId` by `apply`: no undo step and no edit of the
     * user's; not stored here (storeArrivedImages, a part of them at a time).
     * Null when `treeId` is not the open tree (or it cannot be changed).
     */
    applyImageArrivals<T>(treeId: TreeId, apply: (data: StromData) => T): T | null {
        if (this.currentTreeId !== treeId || this.isReadOnly() || this.windowSink) return null;
        const out = apply(this.data);
        this.revision++;
        this.contentRevision++;
        this.ownWrites++;
        return out;
    }

    /**
     * Images that came put into the open tree `treeId` (applyImageFills, as
     * applyImageArrivals) and into the other states of it the user can come
     * back to: the undo and redo steps recorded since the load began, the
     * state an open dialog or batch would go back to — going back never
     * brings the older image or none again (spec 116, I2/I3). The keys
     * written; null when `treeId` is not the open tree.
     */
    writeArrivedImages(treeId: TreeId, fills: readonly ImageFill[]): FieldKey[] | null {
        const written = this.applyImageArrivals(treeId, d => applyImageFills(d, fills));
        if (!written?.length) return written;
        const keys = new Set(written);
        const done = fills.filter(f => keys.has(f.entry.key));
        const patch = (d: StromData): void => { if (d !== this.data) applyImageFills(d, done); };
        const h = this.imageHistory;
        if (h && h.treeId === treeId) {
            UndoManager.setActiveTree(treeId);
            UndoManager.patchHistory(h.since, patch);
        }
        if (this.pendingBefore) patch(this.pendingBefore);
        if (this.editSession && this.editSession.treeId === treeId) patch(this.editSession.before);
        return written;
    }

    /**
     * Images of tree `treeId` were stored (spec 135, D6; image-intern.ts):
     * every state of the open tree this window holds takes their references
     * — the data, the undo and redo steps, the state an open dialog or batch
     * goes back to. The same picture as before, so no undo step, no save,
     * no new revision; a reference of another kind (the encryption was
     * switched) is news to the satellite windows, which get the tree again.
     */
    internImages(treeId: TreeId, map: ReadonlyMap<string, string>): void {
        if (this.currentTreeId !== treeId || this.windowSink) return;
        const n = internImages(this.data, map);
        UndoManager.patchTree(treeId, d => { internImages(d, map); });
        internImages(this.pendingBefore, map);
        if (this.editSession && this.editSession.treeId === treeId) internImages(this.editSession.before, map);
        if (n > 0 && [...map.keys()].some(k => k.charCodeAt(0) === 0)) {
            this.revision++;
            this.contentRevision++;
            this.ownWrites++;
            this.notifySaved();
        }
    }

    /**
     * The pooled images every state of the open tree in this window names
     * (the data, the undo and redo steps, the state a dialog or batch goes
     * back to): their ids, and the tree's. Null: no tree open, or a satellite
     * (its states are the main window's) unless `anyWindow`.
     */
    imageIdsInMemory(anyWindow = false): { treeId: TreeId; ids: Set<string> } | null {
        const treeId = this.currentTreeId;
        if (!treeId || (this.windowSink && !anyWindow)) return null;
        const ids = new Set<string>();
        const add = (d: StromData | null | undefined): void => { if (d) for (const id of treeImages(d).refIds) ids.add(id); };
        add(this.data);
        UndoManager.patchTree(treeId, add);
        add(this.pendingBefore);
        if (this.editSession?.treeId === treeId) add(this.editSession.before);
        return { treeId, ids };
    }

    /**
     * A load of images into the open tree `treeId` begins (spec 116, I3):
     * the images go into the history recorded from now on (`from: 'all'`:
     * into all of it — images noted with the stored tree, asked again).
     * An undo back over this point (to the state before the research's
     * version came) ends the load.
     */
    noteImageLoadStart(treeId: TreeId, from: 'now' | 'all' = 'now'): void {
        if (this.currentTreeId !== treeId) return;
        UndoManager.setActiveTree(treeId);
        this.imageHistory = { treeId, since: from === 'all' ? -Infinity : UndoManager.historyStamp() };
    }

    /** Where the history takes the images of the current load (noteImageLoadStart). */
    private imageHistory: { treeId: TreeId; since: number } | null = null;

    /** Images came while a staged dialog held the saves: stored when it ends (also when it is thrown away). */
    private imagesUnstored = false;

    /**
     * Store the open tree `treeId` with the images that came so far (a part
     * of them at a time, and after the last: image-loads.ts). Resolves once
     * that write landed — the images are then references in memory.
     */
    storeArrivedImages(treeId: TreeId): Promise<void> {
        if (this.currentTreeId !== treeId) return Promise.resolve();
        if (this.editSession) {
            this.imagesUnstored = true;
            return Promise.resolve();
        }
        this.saveOwnWrite();
        return TreeManager.flush(treeId);
    }

    /**
     * The data of tree `treeId` were replaced as a whole (a load, a backup
     * restored, an undo back over a research's version): the images still on
     * their way go nowhere, and what was noted for them goes (spec 116).
     * `next`: the data taking their place are the tree's own (a merge, a
     * backup, an undo). Of a very large tree, whose photos stay in the
     * research, those `next` lacks stay there still (spec 160 K5.2): noted
     * on, shown and asked for again (IMAGES_CARRIED_EVENT). Of any other
     * tree likewise those a backup `next` was to have (`backup`): it says at
     * once that they are missing, and the load goes on.
     */
    private imagesReplaced(treeId: TreeId | null, next?: StromData, backup?: { files: ResearchFiles | null; sameVersion: boolean }): void {
        const load = imageLoads.current();
        const onDemand = !!load?.isOnDemand();
        const notes = next && load && load.treeId === treeId && (onDemand || backup) ? load.notes(true) : null;
        imageLoads.onDataReplaced(treeId);
        if (!treeId) return;
        if (this.imageHistory?.treeId === treeId) this.imageHistory = null;
        const still = new Set(notes ? pendingFromNotes(next!, notes).map(p => p.key)
            .filter(key => onDemand || backup!.sameVersion || backup!.files?.[key] !== undefined) : []);
        const kept = still.size && !onDemand && SettingsManager.isEncryptionEnabled() ? load!.notes(false) : notes;
        TreeManager.setPendingImages(treeId, still.size ? Object.fromEntries(Object.entries(kept!).filter(([key]) => still.has(key))) : null);
        // Once the data are in place.
        if (still.size && typeof window !== 'undefined') {
            queueMicrotask(() => window.dispatchEvent(new CustomEvent(IMAGES_CARRIED_EVENT, { detail: { treeId } })));
        }
    }

    /**
     * Data revision: bumped on every change of the open tree's data (each
     * mutation ends in save()), so derived caches (the table view's rows and
     * cells) know when to rebuild. A swapped data object is caught by identity.
     */
    private revision = 0;

    /**
     * Content revision: bumped like `revision`, except by saves that change
     * no content of the tree — where the work stands (the last focus), the
     * default person, the default view, a store of the same data. The main
     * window's registry reads it (spec 079): such a save is no change a
     * satellite window's edit could conflict with.
     */
    private contentRevision = 0;

    /**
     * How many steps of the content revision were the app's own writes of
     * images that came for the tree (put in, stored, taken as references):
     * nothing a person changed.
     */
    private ownWrites = 0;

    /** Store the images that came by themselves: a save, never an edit. */
    private saveOwnWrite(): void {
        const before = this.contentRevision;
        this.save('content');
        this.ownWrites += this.contentRevision - before;
    }

    /**
     * The browser took the storage away under the open tree and it is open
     * again, perhaps empty: a tree whose save failed meanwhile is stored now,
     * whole. One with no edit since is not written back by itself (the
     * storage may have been cleared on purpose); its next save stores it all.
     */
    async storageReopened(): Promise<void> {
        const id = this.currentTreeId;
        if (!id) return;
        await TreeManager.flush(id);
        if (this.currentTreeId === id && TreeManager.hasFailedWrite(id)) this.save('state');
    }

    /** The content revision without the images that came by themselves: moves when the tree was edited (or replaced). */
    getEditRevision(): number {
        return this.contentRevision - this.ownWrites;
    }

    /**
     * How many steps of the content revision were other writes the app made by itself: a house's automatic portrait,
     * the marks of quality as the research has them, what the map did not find. Real content (nothing may be loaded
     * over them unseen), but nothing a person did: no reason to ask a person again.
     */
    private quietWrites = 0;

    /** Store what the app wrote by itself (`quietWrites`). */
    private saveQuietWrite(): void {
        const before = this.contentRevision;
        this.save();
        this.quietWrites += this.contentRevision - before;
    }

    /** The edit revision without the app's own quiet writes: moves only when a person changed the tree (or it was replaced). */
    getHandRevision(): number {
        return this.getEditRevision() - this.quietWrites;
    }

    /** Current data revision (see `revision`). */
    getRevision(): number {
        return this.revision;
    }

    /** Current content revision (see `contentRevision`). */
    getContentRevision(): number {
        return this.contentRevision;
    }

    private derivedValues = new Map<string, { data: StromData; revision: number; key: string; value: unknown }>();

    /** Is this the open tree itself, whose values are held (`derived`)? */
    holds(data: StromData): boolean {
        return data === this.data;
    }

    /**
     * A value worked out from the whole open tree (the anniversaries, each
     * person's files, the lineages' labels…), computed once per state of the
     * tree's content (spec 160 U2): `compute` runs again only when the
     * content changed (contentRevision: a remembered focus or the default
     * person changes none of it), the tree was swapped, or `key` (the other
     * inputs: the day, a setting) differs. One value per `slot`. The value is
     * shared: callers never change it.
     */
    derived<T>(slot: string, key: string, compute: (data: StromData) => T): T {
        const c = this.derivedValues.get(slot);
        if (c && c.data === this.data && c.revision === this.contentRevision && c.key === key) return c.value as T;
        const data = this.data;
        const revision = this.contentRevision;
        const value = compute(data);
        this.holdDerived(slot, { data, revision, key, value });
        return value;
    }

    /** What is held of a tree no longer open goes: it would keep that whole tree in memory. */
    private holdDerived(slot: string, held: { data: StromData; revision: number; key: string; value: unknown }): void {
        for (const [k, v] of this.derivedValues) if (v.data !== this.data) this.derivedValues.delete(k);
        if (this.lineageIndexCache && this.lineageIndexCache.data !== this.data) this.lineageIndexCache = null;
        this.derivedValues.set(slot, held);
    }

    /** Is the value of `slot` held for the tree as it is now (`derived` would answer at once)? */
    derivedHeld(slot: string, key: string): boolean {
        const c = this.derivedValues.get(slot);
        return !!c && c.data === this.data && c.revision === this.contentRevision && c.key === key;
    }

    /**
     * The value of `slot` worked out in parts (spec 160: a large tree does not hold the page) and held as `derived`
     * holds it. False when the tree changed meanwhile or `wanted` says no more: nothing is held, the caller asks again.
     */
    async deriveInParts<T>(
        slot: string, key: string, steps: (data: StromData) => Generator<unknown, T, void>, wanted: () => boolean = () => true,
    ): Promise<boolean> {
        if (this.derivedHeld(slot, key)) return true;
        const data = this.data;
        const revision = this.contentRevision;
        const same = (): boolean => this.data === data && this.contentRevision === revision && wanted();
        const pause = pauseWhenLong(40);
        const run = steps(data);
        for (;;) {
            const r = run.next();
            if (r.done) {
                this.holdDerived(slot, { data, revision, key, value: r.value });
                return true;
            }
            await pause();
            if (!same()) return false;
        }
    }

    /**
     * `state`: a save that changes no content of the tree (see `contentRevision`).
     * `viewOnly`: only where the tree was last looked at changed (the
     * remembered focus): a tree stored in parts keeps it in a small record of
     * its own instead of being written (spec 160 U3a).
     */
    private save(kind: 'content' | 'state' = 'content', opts: { viewOnly?: boolean } = {}): void {
        this.revision++;
        if (kind === 'content') this.contentRevision++;
        // A satellite window never stores: its undoable edits go to the main
        // window (commitMutation); a save that is no user's edit (the focus
        // remembered, a rollback to the main window's state) stays here.
        if (this.windowSink) return;
        // Never save in view mode (read-only), over locked data (the
        // in-memory tree is a stand-in) or over a newer app's tree
        // (TreeManager would refuse both anyway). View mode (spec 153) saves:
        // no edit reaches here, only its source's state and the focus.
        if (this.isFrozen()) return;
        // A staged dialog persists on commit only; a rollback re-saves.
        if (this.editSession) return;

        if (this.currentTreeId) {
            this.refreshCustomSnapshots();
            if (!opts.viewOnly || !TreeManager.saveViewState(this.currentTreeId, viewStateOf(this.data))) {
                TreeManager.saveTreeData(this.currentTreeId, this.data);
            }
            this.notifySaved();
        }
    }

    /** The lists just read are stored as they came (loadStromData `tiedAfter`). */
    private listsAsRead = false;

    /**
     * The stored people of every list kept up to date by a custom rule
     * brought up to its people now (spec 136 D3), so an older app shows a
     * fresh fixed list. Only the lists whose people changed are replaced; no
     * undo step (nothing a person did). Never stops a save.
     */
    private refreshCustomSnapshots(): void {
        const lists = this.data.personLists;
        if (this.listsAsRead || !lists?.some(l => l.custom?.auto)) return;
        try {
            const index = this.getLineageIndex();
            let changed = false;
            const next = lists.map(l => {
                const n = withCustomSnapshot(index, l) ?? withItemSnapshot(index, l);
                if (!n) return l;
                changed = true;
                return n;
            });
            if (changed) this.data.personLists = next;
        } catch (e) {
            console.warn('Custom list snapshot failed', e);
        }
    }

    /**
     * Listen to every save of the open tree and every undo/redo (the main
     * window's registry of satellite windows: their copies follow). Returns
     * the unsubscribe.
     */
    onTreeSaved(cb: () => void): () => void {
        this.saveListeners.add(cb);
        return () => { this.saveListeners.delete(cb); };
    }

    private notifySaved(): void {
        for (const cb of [...this.saveListeners]) {
            try { cb(); } catch (err) { console.error('save listener failed', err); }
        }
    }

    // ==================== WINDOWS (spec 079) ====================

    /** Turn this DataManager into a satellite window's copy (null: back to a normal window). */
    setWindowSink(sink: WindowEditSink | null): void {
        this.windowSink = sink;
    }

    private windowEditContext: unknown = null;

    /**
     * Satellite: the edits `fn` commits carry `context` to the window sink —
     * what an editor needs to bring the user's text back when the main window
     * refuses the edit (spec 079 §3.4: a cell's draft, the person dialog's fields).
     */
    runWithEditContext<T>(context: unknown, fn: () => T): T {
        const prev = this.windowEditContext;
        this.windowEditContext = context;
        try {
            return fn();
        } finally {
            this.windowEditContext = prev;
        }
    }

    /** This window is a satellite: its tree is a copy of the main window's. */
    isWindowCopy(): boolean {
        return this.windowSink !== null;
    }

    /**
     * Satellite: take the tree as the main window sent it (the whole data as
     * the channel cloned it; an older main window's: a JSON string). No
     * storage is read or written; the undo history stays the main window's.
     * A staged dialog is not overwritten — the caller holds the data back
     * until it ends (isEditSessionActive()).
     */
    loadFromWindow(treeId: TreeId, data: unknown): void {
        const raw = typeof data === 'string' ? JSON.parse(data) as StromData : data as StromData;
        if (!raw || typeof raw !== 'object') throw new Error('no tree data');
        this.currentTreeId = treeId;
        this.data = migrateData(raw);
        this.pendingBefore = null;
        this.revision++;
        this.contentRevision++;
        CrossTree.invalidateCacheForTree(treeId);
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent<DataChangedDetail>('strom:data-changed', { detail: { source: 'window' } }));
        }
    }

    /** The open tree's data as one JSON string (what a satellite sends with an edit). */
    windowDataJson(): string {
        return JSON.stringify(this.data);
    }

    /**
     * Main window: the open tree as stored (what the satellites get), as a
     * JSON-shaped copy sharing its strings with the data (images included):
     * the channel clones it without one string of the whole tree. A staged
     * dialog's changes are not stored yet: its starting state is sent instead.
     */
    storedWindowData(): StromData {
        return cloneTreeDataAsJson(this.editSession ? this.editSession.before : this.data);
    }

    /** The same as one JSON string. */
    storedDataJson(): string {
        return JSON.stringify(this.editSession ? this.editSession.before : this.data);
    }

    /**
     * Main window: an edit made in a satellite window (spec 079 §2): the
     * tree's whole data as the satellite has it after the edit. Saved as an
     * edit of this window — one undo step named `label`, stored, logged — so
     * Undo here (or from any satellite) takes it back. Refused (false) when
     * nothing may be edited now or a staged dialog is open here. Where the
     * work stands here (the last focus, the default person and view) stays
     * this window's: the satellite's copy may hold an older one.
     */
    applyWindowEdit(json: string, label: string, listsOnly = false): boolean {
        if (this.windowSink || this.isReadOnly() || !this.currentTreeId) return false;
        if (this.editSession || this.batchActive) return false;
        if (listsOnly ? this.listsReadOnly() : this.isTreeLocked()) return false;
        let next: StromData;
        try {
            next = migrateData(JSON.parse(json) as StromData);
        } catch {
            return false;
        }
        if (listsOnly) {
            // A change of the lists of people alone (N2): only the lists are taken
            // from the satellite's copy, also while this window follows a research.
            this.beginMutation();
            this.pendingListsOnly = true;
            if (next.personLists?.length) this.data.personLists = next.personLists; else delete this.data.personLists;
            if (next.personListsDropped?.length) this.data.personListsDropped = next.personListsDropped; else delete this.data.personListsDropped;
            if (next.personListsDeleted?.length) this.data.personListsDeleted = next.personListsDeleted; else delete this.data.personListsDeleted;
            this.commitMutation(label, true);
            AuditLogManager.log(this.currentTreeId, 'window.edit', label);
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent<DataChangedDetail>('strom:data-changed', { detail: { source: 'window' } }));
            }
            return true;
        }
        // Where the work stands here stays (src/tree-state.ts): a satellite's edit or a merge never overwrites it.
        copyTreeState(next, this.data);
        this.notePortraits(this.data.houses, next.houses);
        this.beginMutation();
        this.data = next;
        this.commitMutation(label, true);
        AuditLogManager.log(this.currentTreeId, 'window.edit', label);
        CrossTree.invalidateCacheForTree(this.currentTreeId);
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent<DataChangedDetail>('strom:data-changed', { detail: { source: 'window' } }));
        }
        return true;
    }

    // ==================== UNDO / REDO ====================

    /**
     * Snapshot the data as it is now (before the current mutation changes it).
     * Called at the start of every undoable mutation. No-op in view mode.
     */
    private beginMutation(): void {
        // Locked data is an empty stand-in, a newer app's tree is never
        // changed here: refuse before anything changes (defense in depth —
        // the UI hides every edit entry point).
        if (this.isLocked() || this.isNewerData()) throw new DataLockedError();
        // View mode (spec 153) changes nothing: an edit that got here is a
        // path the UI forgot to close — named for the e2e test, then refused.
        if (this.isBrowse()) {
            console.warn('[browse-mode] edit refused', new Error().stack);
            throw new DataLockedError();
        }
        if (this.viewMode) return;
        // A satellite keeps no undo history (the main window does); its people and unions as they were, for the
        // time of a change (spec 136 D4).
        if (this.windowSink) {
            if (!this.batchActive) this.windowBefore = { persons: structuredClone(this.data.persons), partnerships: structuredClone(this.data.partnerships) } as StromData;
            return;
        }
        // Inside a batch the pre-state was captured once by beginBatch; the inner
        // mutations must not re-snapshot (that would split the batch into steps).
        if (this.batchActive) return;
        this.pendingBefore = cloneTreeData(this.data);
        this.pendingBase = this.currentTreeId ? TreeManager.researchBaseOf(this.currentTreeId) : null;
    }

    /**
     * Finish an undoable mutation: push the pre-mutation snapshot onto the undo
     * stack with a description, then persist. Replaces this.save() at the end of
     * mutation methods. During a batch this defers to commitBatch (no push/save).
     */
    private commitMutation(description: string, silent = false, mark?: UndoMark, toast?: MutationToast): void {
        const listsOnly = this.pendingListsOnly;
        this.pendingListsOnly = false;
        const keepChangedAt = this.pendingKeepChangedAt;
        this.pendingKeepChangedAt = false;
        // The files' places name only what is still in the tree (a person, couple, event or source deleted).
        pruneMedia(this.data);
        if (this.batchActive) {
            this.batchDirty = true;
            if (this.batchFirstDescription === null) this.batchFirstDescription = description;
            return;
        }
        // A corrected place or number: the houses of the lists go with it, in the same step (spec 191). A version of the
        // research put in place is no change of the user's: its lists keep their time.
        const before = this.windowSink ? this.windowBefore : this.pendingBefore;
        if (!listsOnly && before && this.data.personLists?.length) {
            this.data.personLists = listsWithHousesMoved(this.data.personLists, before, this.data,
                this.pendingTold === undefined ? new Date().toISOString() : undefined);
            // The same for the files whose attachment is another one now, or has another original.
            if (this.pendingTold === undefined) {
                this.data.personLists = listsWithPortraitsGone(this.data.personLists, before.houses, this.data.houses, new Date().toISOString());
                this.data.personLists = listsWithFilesMoved(this.data.personLists, before.media, this.data.media, workingCopySha, { updated: new Date().toISOString() });
            }
        }
        if (this.windowSink) {
            // A satellite: the main window saves the edit and keeps its undo step. The changed people get the
            // time here too, so this window's copy counts them (spec 136 D4); the main window writes its own.
            if (this.windowBefore && !keepChangedAt) stampChangedAt(this.windowBefore, this.data, new Date().toISOString());
            this.windowBefore = null;
            this.pendingBefore = null;
            this.save();
            this.noteUserChange();
            this.windowSink.edit(description, this.windowEditContext ?? undefined, listsOnly);
            this.onUndoRedoChanged?.();
            if (!silent) this.onMutationCommitted?.(description, toast);
            return;
        }
        UndoManager.setActiveTree(this.currentTreeId);
        const toldAfter = this.pendingTold;
        this.pendingTold = undefined;
        const backupFiles = this.pendingFiles;
        this.pendingFiles = undefined;
        if (this.pendingBefore) {
            // The people this step changed get the time of their last change (spec 136 D4).
            if (!keepChangedAt) stampChangedAt(this.pendingBefore, this.data, new Date().toISOString());
            // Auto-backup the FIRST mutation of the day (state before it).
            this.maybeAutoSnapshot(this.pendingBefore, this.pendingBase);
            UndoManager.push({ data: this.pendingBefore, description, base: this.pendingBase, ...(mark ? { mark } : {}), ...(listsOnly ? { listsOnly } : {}),
                ...(toldAfter !== undefined && this.currentTreeId ? { told: TreeManager.filesToldOf(this.currentTreeId), files: TreeManager.researchFilesHeld(this.currentTreeId) } : {}) });
            if (this.currentTreeId) {
                // A version of the research put in place is no change of the user's: nothing of it is noted.
                if (toldAfter === undefined) TreeManager.noteFilesStep(this.currentTreeId, this.pendingBefore, this.data, backupFiles);
                else if (toldAfter !== 'kept') {
                    TreeManager.restoreFilesTold(this.currentTreeId, toldAfter);
                    TreeManager.restoreResearchFiles(this.currentTreeId, this.data, backupFiles ?? null);
                }
            }
            this.pendingBefore = null;
        }
        this.save();
        this.noteUserChange();
        // The Undo/Redo availability just changed (a push clears the redo stack)
        // — refresh the toolbar for EVERY commit, silent flows included. Doing it
        // here rather than piggy-backing on the next render keeps the toolbar
        // honest even when render() early-returns (empty tree / no focus).
        this.onUndoRedoChanged?.();
        // Single user actions raise the Undo toast; bulk flows (import / merge /
        // batch) pass silent — they surface their own result UI instead.
        if (!silent && !this.viewMode) this.onMutationCommitted?.(description, toast);
    }

    /** Description a single undo would reverse (for the ⋯ menu label), or null. */
    lastUndoDescription(): string | null {
        UndoManager.setActiveTree(this.currentTreeId);
        return UndoManager.peekUndoDescription();
    }

    /**
     * The number of the step a single undo would reverse, or null: tells
     * whether the step just made is still the last one. A satellite window
     * keeps no history of its own, so it is always null there.
     */
    lastUndoSeq(): number | null {
        if (this.windowSink) return null;
        UndoManager.setActiveTree(this.currentTreeId);
        return UndoManager.peekUndoSeq();
    }

    /** The mark of the step a single undo would reverse (a sources' split), or null. */
    lastUndoMark(): UndoMark | null {
        if (this.isLocked() || this.isNewerData()) return null;
        UndoManager.setActiveTree(this.currentTreeId);
        return UndoManager.peekUndoMark();
    }

    /**
     * Batch mode: record a whole series of mutations as ONE undo step. Wrap a
     * group of createPerson/addParentChild/createPartnership calls in
     * beginBatch() … commitBatch(desc); the inner methods' own begin/commit
     * become no-ops, so a single Ctrl+Z reverts the whole group (used by the
     * family wizard). Non-invasive: no mutation method needs to change.
     */
    beginBatch(): void {
        if (this.isReadOnly()) return;
        // Nested batches (e.g. the family wizard inside a UI-level runBatch)
        // join the outermost one: only the outermost commit records the step.
        if (this.batchActive) {
            this.batchDepth++;
            return;
        }
        this.beginMutation();      // one pre-state snapshot for the whole batch
        this.batchActive = true;
        this.batchDepth = 1;
        this.batchDirty = false;
        this.batchFirstDescription = null;
    }

    /**
     * Commit the batch as a single undo entry, then persist. Only the
     * outermost commit of nested batches records the step; a batch in which
     * nothing was committed records no step at all. `silent` (the default,
     * for flows with their own result UI such as the family wizard) skips the
     * Undo toast. `description === null` uses the first inner mutation's;
     * a function is asked at the commit (a name as the step left it).
     */
    commitBatch(description: string | null | (() => string), silent = true, toast?: MutationToast): void {
        if (!this.batchActive) return;
        if (--this.batchDepth > 0) return;
        this.batchActive = false;
        const dirty = this.batchDirty;
        const desc = (typeof description === 'function' ? description() : description) ?? this.batchFirstDescription ?? '';
        this.batchDirty = false;
        this.batchFirstDescription = null;
        if (!dirty) {
            this.pendingBefore = null;   // nothing changed — no undo step
            return;
        }
        this.commitMutation(desc, silent, undefined, toast);
    }

    /**
     * Run one user action made of several mutations as ONE undo step with ONE
     * Undo toast (review V12). The batch is closed on every path, including a
     * throw. `description === null` names the step after the first inner
     * mutation (e.g. "adding Jan Novák" for a create-then-edit save).
     * `toast`: the Undo toast's own sentence when it says more than the
     * history's entry ("Portrait updated."). A function `description` names
     * the step after it ran ("editing Jana Zástěrová Lhotová" for the name saved).
     */
    runBatch<T>(description: string | null | (() => string), fn: () => T, toast?: MutationToast): T {
        this.beginBatch();
        try {
            return fn();
        } finally {
            this.commitBatch(description, false, toast);
        }
    }

    // ==================== EDIT SESSIONS (staged dialogs) ====================

    /**
     * An edit session makes a dialog "staged" from the user's point of view
     * while its operations still apply live (review S9): everything between
     * beginEditSession() and commitEditSession() lands as ONE undo step, and
     * rollbackEditSession() restores the state captured at the start without
     * recording anything. It is a batch underneath, so nested runBatch calls
     * of the individual operations join it instead of recording their own
     * steps; nothing is persisted and no audit entry is written until commit.
     */
    private editSession: { treeId: TreeId | null; before: StromData } | null = null;

    /** Start a session. Returns false (and does nothing) when one cannot start. */
    beginEditSession(): boolean {
        if (this.isReadOnly() || this.editSession || this.batchActive) return false;
        this.editSession = { treeId: this.currentTreeId, before: cloneTreeData(this.data) };
        this.beginBatch();
        AuditLogManager.beginHold();
        return true;
    }

    isEditSessionActive(): boolean {
        return this.editSession !== null;
    }

    /** Whether the data now differs from the state at the start of the session. */
    editSessionHasChanges(): boolean {
        const s = this.editSession;
        if (!s) return false;
        return JSON.stringify(this.data) !== JSON.stringify(s.before);
    }

    /** Leave batch mode without recording anything (session end paths). */
    private resetBatchState(): void {
        this.batchActive = false;
        this.batchDepth = 0;
        this.batchDirty = false;
        this.batchFirstDescription = null;
        this.pendingBefore = null;
    }

    /**
     * Keep the session's changes: one undo step (with the Undo toast), one
     * save, and the held audit entries written. `description === null` names
     * the step after the first operation of the session.
     */
    commitEditSession(description: string | null): void {
        const s = this.editSession;
        if (!s) return;
        this.editSession = null;
        if (this.currentTreeId !== s.treeId || !this.batchActive) {
            // The tree changed under the session: its data is gone anyway.
            this.resetBatchState();
            AuditLogManager.dropHold();
            return;
        }
        AuditLogManager.flushHold();
        this.batchDepth = 1;   // an operation left unbalanced must not keep it open
        const unstored = this.imagesUnstored;
        this.imagesUnstored = false;
        const rev = this.revision;
        this.commitBatch(description, false);
        // Nothing changed in the dialog (no save of its own): the images that came are stored.
        if (unstored && this.revision === rev) {
            this.saveOwnWrite();
        }
        this.windowSink?.sessionEnded();
    }

    /**
     * Throw the session's changes away: restore the data captured at the
     * start. No undo step, no audit entry. Returns true when data changed
     * (the caller re-renders).
     */
    rollbackEditSession(): boolean {
        const s = this.editSession;
        if (!s) return false;
        this.editSession = null;
        this.resetBatchState();
        AuditLogManager.dropHold();
        const unstored = this.imagesUnstored;
        this.imagesUnstored = false;
        if (this.currentTreeId !== s.treeId || JSON.stringify(this.data) === JSON.stringify(s.before)) {
            // Images that came meanwhile are in both: stored now (the session held the save).
            if (unstored && this.currentTreeId === s.treeId) {
                this.saveOwnWrite();
            }
            this.windowSink?.sessionEnded();
            return false;
        }
        this.data = s.before;
        this.save();
        if (this.currentTreeId) CrossTree.invalidateCacheForTree(this.currentTreeId);
        this.windowSink?.sessionEnded();
        return true;
    }

    // ==================== VERSIONED BACKUPS (snapshots) ====================

    /** In-session guard so only the first mutation of a day auto-snapshots. */
    private lastAutoSnapshotDay = new Map<TreeId, string>();

    private maybeAutoSnapshot(before: StromData, base: ResearchBase | null): void {
        if (this.viewMode || !this.currentTreeId) return;
        // An empty pre-state has nothing worth restoring — don't create a
        // useless "0 people" backup, and don't consume the daily slot either
        // (the first MEANINGFUL mutation of the day should still snapshot).
        if (!Object.values(before.persons).some(p => !p.isPlaceholder)) return;
        const treeId = this.currentTreeId;
        if (!TreeManager.isAutoBackupEnabled(treeId)) return;
        const now = Date.now();
        const today = new Date(now).toISOString().slice(0, 10);
        if (this.lastAutoSnapshotDay.get(treeId) === today) return;
        this.lastAutoSnapshotDay.set(treeId, today);
        // Fire-and-forget; backups are best-effort (storage may be unavailable).
        // The in-memory guard resets on reload — check the store too, so the
        // first edit after every reload does not replace the day's backup
        // with a later state.
        const research = TreeManager.backupResearchBase(treeId, base);
        // Images of the tree still on their way: the backup waits for them, and has those that came (spec 116, I5).
        const load = imageLoads.current();
        const waiting = load && load.treeId === treeId && !load.isAborted() && load.snapshot().phase === 'running' ? load : null;
        // Into a copy: `before` is the state Undo goes back to, its own images come by patchHistory.
        const ready = waiting
            ? waiting.whenIdle().then(() => { const filled = cloneTreeData(before); applyImageFills(filled, waiting.fillsWritten()); return filled; })
            : Promise.resolve(before);
        void ready
            .then(async data => { if (!await hasAutoSnapshotOnDay(treeId, now)) await createSnapshot(treeId, data, 'auto', now, research); })
            .catch(() => {});
    }

    /**
     * Take a snapshot of the current tree now (manual / pre-import / pre-merge).
     * The automatic ones are skipped when the tree has automatic backups off.
     */
    /** This window's state of a tree another window just saved over: a backup, once per window and tree. */
    async snapshotOtherWindow(treeId: TreeId): Promise<void> {
        if (this.viewMode || this.currentTreeId !== treeId || this.otherWindowSnapshots.has(treeId)) return;
        if (!TreeManager.isAutoBackupEnabled(treeId) || this.isTreeLocked()) return;
        this.otherWindowSnapshots.add(treeId);
        await createSnapshot(treeId, this.data, 'other-window', Date.now(), TreeManager.backupResearchBase(treeId, TreeManager.researchBaseOf(treeId)));
    }

    async snapshotNow(reason: SnapshotReason, opts: Pick<SnapshotOptions, 'clean'> = {}): Promise<string | null> {
        if (this.viewMode || !this.currentTreeId) return null;
        // Around the research a backup is taken whatever the setting: the app never trusts the research blindly.
        // Before a merge or an import too (spec 134 K0.4): "Before merge" and "Before import" are promised whatever the setting.
        const always = reason === 'manual' || reason === 'pre-research-load' || reason === 'pre-first-send' || reason === 'pre-merge' || reason === 'pre-merge-undo' || reason === 'pre-import';
        if (!always && !TreeManager.isAutoBackupEnabled(this.currentTreeId)) return null;
        if (reason === 'pre-research-load' || reason === 'pre-first-send' || reason === 'pre-merge' || reason === 'pre-merge-undo' || reason === 'pre-import') {
            try {
                // Before a load: the newest backup serves when it has the same data.
                return (await createSnapshot(this.currentTreeId, this.data, reason, Date.now(), this.backupBase(),
                    reason === 'pre-research-load' ? { ...opts, reuse: true } : {})).id;
            } catch (err) {
                rethrowNotWhole(err);
                console.warn('The backup could not be written', reason, err);
                return null;
            }
        }
        return (await createSnapshot(this.currentTreeId, this.data, reason, Date.now(), this.backupBase())).id;
    }

    /**
     * The backup "Before merge" of a merge's target at the write (spec 134
     * K0.4, K6.6): the open tree's data, or another tree's as stored, whatever
     * the automatic backups setting, `keepFor` kept out of the rotation.
     * Throws when the tree cannot be read or the backup written (§8 8d).
     * The undo of a merge takes the same backup under its own name
     * (`reason` 'pre-merge-undo', "Before undoing a merge").
     */
    async backupBeforeMerge(treeId: TreeId, opts: SnapshotOptions = {}, reason: 'pre-merge' | 'pre-merge-undo' = 'pre-merge'): Promise<SnapshotMeta> {
        const open = !this.viewMode && treeId === this.currentTreeId;
        const data = open ? this.data : await TreeManager.getTreeData(treeId);
        if (!data) throw new Error('The tree could not be read');
        const base = open ? this.backupBase() : TreeManager.backupResearchBase(treeId, TreeManager.researchBaseOf(treeId));
        return createSnapshot(treeId, data, reason, Date.now(), base, opts);
    }

    /**
     * A merge written into the open tree (spec 134 §8): its data replace the
     * tree's as one undo step `label` (K8.5), where the work stands here (the
     * last focus, the default person and view) staying as it is. The caller
     * has stored the data already; this save writes the same again. False when
     * tree `treeId` is not the open one or may not be changed now.
     * `keepChangedAt`: the data carry the people's time of their last change
     * already (an undo of a merge, its redo), none is written here.
     */
    adoptMergeResult(treeId: TreeId, data: StromData, label: string, keepChangedAt = false): boolean {
        if (this.currentTreeId !== treeId || this.windowSink || this.isReadOnly() || this.isTreeLocked()) return false;
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        const next = data;
        // Where the work stands here stays (src/tree-state.ts): a satellite's edit or a merge never overwrites it.
        copyTreeState(next, this.data);
        this.imagesReplaced(treeId, next);
        this.beginMutation();
        this.data = next;
        this.pendingKeepChangedAt = keepChangedAt;
        this.commitMutation(label, true);
        CrossTree.invalidateCacheForTree(treeId);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
        return true;
    }

    /** The research base a backup of the current data keeps (N61-3). */
    private backupBase() {
        return this.currentTreeId ? TreeManager.backupResearchBase(this.currentTreeId, TreeManager.researchBaseOf(this.currentTreeId)) : null;
    }

    /**
     * Restore a snapshot into the current tree. Goes through migrateData (a
     * snapshot may be from an older data version) and the undo path, so Ctrl+Z
     * reverts the restore. Returns null on failure, else how many of the
     * backup's images were no longer stored. `told`: what the research was not
     * told yet when the backup was taken (the backup before a load).
     */
    async restoreSnapshot(snapshotId: string, base: ResearchBase | null = null, told?: FilesTold | null): Promise<{ missingImages: number } | null> {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        if (this.isReadOnly() || !this.currentTreeId) return null;
        const payload = await getSnapshotPayload(snapshotId, { images: 'refs' });
        if (!payload) return null;

        this.beginMutation();
        const { data: migrated, base: restoredBase } = this.backupState(this.currentTreeId, payload, base);
        const files = TreeManager.backupFilesOf(this.currentTreeId, payload.research);
        const headNow = TreeManager.researchBaseOf(this.currentTreeId)?.head;
        TreeManager.restoreResearchBase(this.currentTreeId, restoredBase);
        // The backup before a load (`base`, `told`) goes back over the research's version: its images go nowhere.
        this.imagesReplaced(this.currentTreeId, migrated, base || told !== undefined ? undefined
            : { files, sameVersion: !!headNow && headNow === restoredBase?.head });
        this.data = migrated;
        this.pendingKeepChangedAt = true;
        this.pendingTold = told;
        this.pendingFiles = files;
        this.commitMutation(strings.undo.restoreBackup, true);
        AuditLogManager.log(this.currentTreeId, 'data.load', strings.auditLog.restoredBackup);
        if (this.currentTreeId) CrossTree.invalidateCacheForTree(this.currentTreeId);
        return { missingImages: payload.missingImages };
    }

    /** A backup as the tree's data of today, and the research base they build on. */
    private backupState(treeId: TreeId, payload: NonNullable<Awaited<ReturnType<typeof getSnapshotPayload>>>, base: ResearchBase | null): { data: StromData; base: ResearchBase | null } {
        const data = migrateData(JSON.parse(payload.json));
        // A backup from before data version 12 of a research tree: the sexes the
        // tie named as the research's unknown turn Unknown, as the tree's did (N31).
        const unknownSex = TreeManager.unknownSexOfOlderBackup(treeId, data, payload.createdAt);
        // The research base the data build on: the caller's (the backup taken
        // before loading the research's version, V-B), else the one the backup
        // kept (N61-3). A backup without one: no head, no fingerprint.
        let restoredBase = base ?? TreeManager.restoredBackupBase(treeId, payload.research);
        if (!unknownSex) return { data, base: restoredBase };
        // Data in step with that base stay in step (the fingerprint follows, as at the migration).
        if (restoredBase?.fingerprint && restoredBase.fingerprint === fingerprintLike(data, restoredBase.fingerprint)) {
            restoredBase = { ...restoredBase, fingerprint: fingerprintLike(unknownSex, restoredBase.fingerprint) };
        }
        return { data: unknownSex, base: restoredBase };
    }

    /**
     * Restore a backup of a tree that is gone or damaged (TreeManager.treeFailure)
     * and open it. No undo step: there is no state to return to. Null on
     * failure; the stored record is then as it was.
     */
    async restoreFailedTree(treeId: TreeId, snapshotId: string): Promise<{ missingImages: number } | null> {
        if (this.windowSink || !TreeManager.treeFailure(treeId)) return null;
        const payload = await getSnapshotPayload(snapshotId, { images: 'refs' });
        if (!payload) return null;
        const { data, base } = this.backupState(treeId, payload, null);
        // The base first: it is stored with the data.
        const before = TreeManager.researchBaseOf(treeId);
        TreeManager.restoreResearchBase(treeId, base);
        if (!await TreeManager.replaceFailedTree(treeId, data)) {
            TreeManager.restoreResearchBase(treeId, before);
            return null;
        }
        TreeManager.restoreResearchFiles(treeId, data, TreeManager.backupFilesOf(treeId, payload.research));
        CrossTree.invalidateCacheForTree(treeId);
        if (!await this.switchTree(treeId, { fromFile: this.viewMode })) return null;
        AuditLogManager.log(treeId, 'data.load', strings.auditLog.restoredBackup);
        return { missingImages: payload.missingImages };
    }

    /**
     * Save what is left of a tree that is gone or damaged (TreeManager.readRemains)
     * as a new tree `name` and open it; what is stored of the damaged one stays
     * as it is. Null: nothing to save, or it could not be stored (then no tree is added).
     */
    async saveTreeRemains(treeId: TreeId, name: string): Promise<{ treeId: TreeId; persons: number; of: number } | null> {
        if (this.windowSink) return null;
        const left = await TreeManager.readRemains(treeId);
        if (!left || left === 'locked') return null;
        const active = TreeManager.getActiveTreeId();
        const data = migrateData(left.data);
        const newId = TreeManager.createTreeFromPart(treeId, data, name);
        if (!await TreeManager.saveTreeDataConfirmed(newId, data, { quiet: true })) {
            await TreeManager.deleteTree(newId);
            if (active) TreeManager.setActiveTree(active);
            return null;
        }
        // The next start opens what was saved, not the damaged tree again.
        if (TreeManager.getStartupTreeId() === treeId && TreeManager.getDefaultTree() !== LAST_FOCUSED) TreeManager.setDefaultTree(newId);
        AuditLogManager.log(newId, 'data.load', strings.auditLog.savedRemains(TreeManager.getTreeMetadata(treeId)?.name ?? ''));
        if (!await this.switchTree(newId, { fromFile: this.viewMode })) return null;
        return { treeId: newId, persons: left.persons, of: left.of };
    }

    canUndo(): boolean {
        if (this.windowSink) return this.windowSink.canUndo();
        if (this.isLocked() || this.isNewerData()) return false;
        UndoManager.setActiveTree(this.currentTreeId);
        return UndoManager.canUndo();
    }

    canRedo(): boolean {
        if (this.windowSink) return this.windowSink.canRedo();
        if (this.isLocked() || this.isNewerData()) return false;
        UndoManager.setActiveTree(this.currentTreeId);
        return UndoManager.canRedo();
    }

    /**
     * A write of the tree's own moved the research's head `from` to `to`
     * without changing the tree's data (researchTakeOwnWriteHead): the undo
     * history's states on `from` build on `to` too (UndoManager.rebaseHead).
     */
    rebaseUndoHead(treeId: TreeId, from: string, to: string): void {
        UndoManager.rebaseHead(treeId, from, to);
    }

    /**
     * Restore the previous data snapshot. Returns the undone action's
     * description (for the toast), or null when there is nothing to undo.
     */
    undo(): { description: string } | null {
        // A satellite: the main window undoes from its history; the result comes back as its data.
        if (this.windowSink) {
            if (!this.editSession) this.windowSink.undo();
            return null;
        }
        if (this.isReadOnly() || !this.currentTreeId) return null;
        // A staged dialog is open: its own Save/Discard settle the data.
        if (this.editSession) return null;
        // A locked tree is read-only — undo would rewrite it (review S21).
        if (this.undoLocked('undo')) return null;
        UndoManager.setActiveTree(this.currentTreeId);
        const restored = UndoManager.undo(cloneTreeData(this.data), TreeManager.researchBaseOf(this.currentTreeId), TreeManager.filesToldOf(this.currentTreeId),
            TreeManager.researchFilesHeld(this.currentTreeId));
        if (!restored) return null;
        // Back to before the research's version whose images still come: they go nowhere now.
        const h = this.imageHistory;
        if (h && h.treeId === this.currentTreeId && (restored.seq ?? 0) <= h.since) this.imagesReplaced(this.currentTreeId, restored.data);
        this.applyRestoredData(restored.data, restored.base, restored.told, restored.files);
        AuditLogManager.log(this.currentTreeId, 'undo', strings.auditLog.undoAction(restored.description));
        return { description: restored.description };
    }

    /** Replay the last undone snapshot. Symmetric to undo(). */
    redo(): { description: string } | null {
        if (this.windowSink) {
            if (!this.editSession) this.windowSink.redo();
            return null;
        }
        if (this.isReadOnly() || !this.currentTreeId) return null;
        // A staged dialog is open: its own Save/Discard settle the data.
        if (this.editSession) return null;
        if (this.undoLocked('redo')) return null;
        UndoManager.setActiveTree(this.currentTreeId);
        const restored = UndoManager.redo(cloneTreeData(this.data), TreeManager.researchBaseOf(this.currentTreeId), TreeManager.filesToldOf(this.currentTreeId),
            TreeManager.researchFilesHeld(this.currentTreeId));
        if (!restored) return null;
        this.applyRestoredData(restored.data, restored.base, restored.told, restored.files);
        AuditLogManager.log(this.currentTreeId, 'redo', strings.auditLog.redoAction(restored.description));
        return { description: restored.description };
    }

    /**
     * A locked tree takes no undo or redo (it would rewrite the tree), except
     * a step of its lists of people while the lock is only that it follows a
     * research: the research never has the lists, and a version it sends
     * clears the history, so the step's state is the research's version now.
     */
    undoLocked(which: 'undo' | 'redo'): boolean {
        if (!this.isTreeLocked()) return false;
        // A satellite window: the main window's history, as its status says.
        if (this.windowSink) return !(which === 'undo' ? this.windowSink.canUndo() : this.windowSink.canRedo());
        UndoManager.setActiveTree(this.currentTreeId);
        return !UndoManager.peekListsOnly(which) || this.listsReadOnly();
    }

    /** Swap in restored data and persist it, without recording a new undo step. */
    private applyRestoredData(data: StromData, base?: ResearchBase | null, told?: FilesTold | null, files?: ResearchFiles | null): void {
        // The research base first: the data saved next go with the base they build on.
        if (base !== undefined && this.currentTreeId) TreeManager.restoreResearchBase(this.currentTreeId, base);
        const before = this.data;
        this.data = cloneTreeData(data);
        this.notePortraits(before.houses, this.data.houses);
        this.pendingBefore = null;
        if (!this.viewMode && this.currentTreeId) {
            // Back or forth over a load of the research's version: what was not told there comes with the state.
            if (told !== undefined) {
                TreeManager.restoreFilesTold(this.currentTreeId, told);
                TreeManager.restoreResearchFiles(this.currentTreeId, this.data, files ?? null);
            } else TreeManager.noteFilesStep(this.currentTreeId, before, this.data);
            TreeManager.saveTreeData(this.currentTreeId, this.data);
            CrossTree.invalidateCacheForTree(this.currentTreeId);
            this.noteUserChange();
            this.notifySaved();
        }
    }

    // ==================== SURNAMES ====================

    /**
     * Record that these spellings mean the same family. Tree-level on purpose:
     * a spelling belongs to the NAME, so it is said once and holds for everyone,
     * including people added later.
     */
    addSurnameGroup(names: string[]): void {
        const next = addSurnameGroup(this.data, names);
        if (next === this.data.surnameVariants || next.length === 0) return;
        this.beginMutation();
        this.data.surnameVariants = next;
        this.commitMutation(strings.undo.addSurnameGroup(names.join(', ')));
    }

    removeSurnameGroup(surname: string): void {
        const next = removeSurnameGroup(this.data, surname);
        if (next.length === (this.data.surnameVariants ?? []).length) return;
        this.beginMutation();
        this.data.surnameVariants = next.length > 0 ? next : undefined;
        this.commitMutation(strings.undo.removeSurnameGroup(surname));
    }

    /**
     * Remember that a suggested spelling group was rejected (spec 021 §4.4):
     * it is not offered again. One undo step and a change-log entry. Returns
     * false when the same spellings are rejected already.
     */
    addSurnameRejection(rejection: SurnameRejection): boolean {
        const key = surnameRejectionKey(rejection.forms);
        const list = this.data.surnameRejections ?? [];
        if (list.some(r => surnameRejectionKey(r.forms) === key)) return false;
        this.beginMutation();
        this.data.surnameRejections = [...list, { ...rejection, forms: [...rejection.forms] }];
        this.commitMutation(strings.undo.rejectSurnameGroup(rejection.forms.join(', ')), true);
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'surname.reject', strings.auditLog.surnameRejected(rejection.forms.join(', ')));
        }
        return true;
    }

    /** Take a rejection back (the suggestion may be offered again). */
    removeSurnameRejection(forms: readonly string[]): boolean {
        const key = surnameRejectionKey(forms);
        const list = this.data.surnameRejections ?? [];
        const next = list.filter(r => surnameRejectionKey(r.forms) !== key);
        if (next.length === list.length) return false;
        this.beginMutation();
        this.data.surnameRejections = next.length > 0 ? next : undefined;
        this.commitMutation(strings.undo.unrejectSurnameGroup(forms.join(', ')), true);
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'surname.unreject', strings.auditLog.surnameUnrejected(forms.join(', ')));
        }
        return true;
    }

    /**
     * Accept spelling groups the research suggested (spec 021 §4.4): each
     * goes into the tree's groups (merged into the one it extends), all in
     * one undo step, a change-log entry each. Returns the forms each one
     * added to the tree (what its "Undo" takes out again), or null when none
     * changed anything.
     */
    acceptSurnameGroups(groups: readonly (readonly string[])[]): string[][] | null {
        let variants = this.data.surnameVariants ?? [];
        const added: string[][] = [];
        // Forms compared as written (diacritics count): what the Undo takes out is exactly what came in.
        const exact = (s: string): string => s.normalize('NFC').trim().toLowerCase();
        for (const forms of groups) {
            const keys = new Set(forms.map(surnameKey));
            const touched = variants.filter(g => g.some(n => keys.has(surnameKey(n))));
            const had = new Set(touched.flat().map(exact));
            const fresh = forms.filter(f => f.trim() && !had.has(exact(f)));
            // Two spellings that differ only in diacritics share a key: both are new to a new group.
            if (fresh.length === 0 && touched.length > 0) { added.push([]); continue; }
            variants = addSurnameGroup({ ...this.data, surnameVariants: variants }, [...forms]);
            added.push(touched.length > 0 ? fresh : forms.map(f => f.trim()).filter(Boolean));
        }
        if (added.every(a => a.length === 0)) return null;
        this.beginMutation();
        this.data.surnameVariants = variants;
        const names = groups.map(g => g.join(', '));
        this.commitMutation(strings.undo.acceptSurnameGroups(names.join('; ')), true);
        if (this.currentTreeId) {
            for (const n of names) AuditLogManager.log(this.currentTreeId, 'surname.accept', strings.auditLog.surnameAccepted(n));
        }
        return added;
    }

    /**
     * Take accepted spellings out of the tree's groups again (the "Undo" of an
     * accept): each form out of its group, a group left with one form gone.
     * One undo step. Returns false when none of them is in a group.
     */
    removeSurnameForms(forms: readonly string[]): boolean {
        const drop = new Set(forms.map(f => f.normalize('NFC').trim().toLowerCase()));
        const groups = this.data.surnameVariants ?? [];
        let changed = false;
        const next = groups.map(g => {
            const kept = g.filter(n => !drop.has(n.normalize('NFC').trim().toLowerCase()));
            if (kept.length !== g.length) changed = true;
            return kept;
        }).filter(g => g.length >= 2);
        if (!changed) return false;
        this.beginMutation();
        this.data.surnameVariants = next.length > 0 ? next : undefined;
        this.commitMutation(strings.undo.unacceptSurnameGroups(forms.join(', ')), true);
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'surname.unaccept', strings.auditLog.surnameUnaccepted(forms.join(', ')));
        }
        return true;
    }

    // ==================== LINEAGES ====================

    /** The names of lineages given by hand, before the person `id` is deleted (lineNamesWithout). */
    private moveLineNameFrom(id: PersonId): void {
        const o = this.data.lineageOverrides;
        if (!o?.names?.[id]) return;
        const names = lineNamesWithout(this.data, p => p === id);
        this.data.lineNamesKnown = true;
        const { names: _was, ...rest } = o;
        if (names || Object.keys(rest).length) this.data.lineageOverrides = { ...rest, ...(names ? { names } : {}) };
        else delete this.data.lineageOverrides;
    }

    /**
     * The research took `treeId` in with its lineages' names (_STROM_LINE_NAMES): the tree has the word on them from
     * now on, also in the states an undo goes back to (a name undone after it went is taken back there too).
     */
    noteLineNamesSent(treeId: TreeId, sent: StromData): void {
        if (treeId !== this.currentTreeId || !Object.keys(sent.lineageOverrides?.names ?? {}).length) return;
        this.data.lineNamesKnown = true;
        UndoManager.patchSinceLoad(treeId, d => { d.lineNamesKnown = true; });
    }

    /**
     * Store a lineage correction (package 1031 §2): the fields a
     * `LineagePatch` sets (lineage.ts applyLineageChange), one undo step and,
     * with `action`, a change-log entry. A removed spelling is remembered as
     * rejected too, so the research does not suggest the pair again. Ids of
     * people no longer in the tree are dropped. Returns false when nothing
     * changed.
     */
    applyLineagePatch(
        patch: LineagePatch,
        undoLabel: string,
        audit?: { action: 'lineage.founder' | 'lineage.split' | 'lineage.name' | 'surnames.removeForm'; text: string }
    ): boolean {
        if (!patch.fields.length) return false;
        this.beginMutation();
        const names = JSON.stringify(this.data.lineageOverrides?.names ?? {});
        for (const f of patch.fields) {
            if (f === 'lineageOverrides') {
                // `?? {}`: no corrections left must not fall back to the tree's current ones (the parameter's default).
                const clean = cleanLineageOverrides(this.data, patch.lineageOverrides ?? {});
                if (clean) this.data.lineageOverrides = clean;
                else delete this.data.lineageOverrides;
                // Given or taken back by a person: the tree has the word on the names now, "none" included.
                if (JSON.stringify(this.data.lineageOverrides?.names ?? {}) !== names) this.data.lineNamesKnown = true;
            } else {
                const groups = (patch.surnameVariants ?? []).filter(g => g.length >= 2);
                if (groups.length) this.data.surnameVariants = groups.map(g => [...g]);
                else delete this.data.surnameVariants;
            }
        }
        if (patch.rejection && patch.rejection.length >= 2) {
            const key = surnameRejectionKey(patch.rejection);
            const list = this.data.surnameRejections ?? [];
            if (!list.some(r => surnameRejectionKey(r.forms) === key)) {
                this.data.surnameRejections = [...list, { forms: [...patch.rejection], at: new Date().toISOString() }];
            }
        }
        // Not silent: the usual Undo toast follows the change.
        this.commitMutation(undoLabel);
        if (audit && this.currentTreeId) AuditLogManager.log(this.currentTreeId, audit.action, audit.text);
        return true;
    }

    // ==================== TABLE VIEWS ====================

    /**
     * Save a view of the Table view (spec 073 §9.3): a new one is added, one
     * with the same id is replaced. One undo step and a change-log entry;
     * silent (the table shows its own state). False while read-only.
     */
    saveTableView(view: TableView, rename = false): boolean {
        if (this.isReadOnly()) return false;
        const list = this.data.tableViews ?? [];
        const at = list.findIndex(v => v.id === view.id);
        const copy = structuredClone(view);
        this.beginMutation();
        this.data.tableViews = at >= 0 ? list.map((v, i) => (i === at ? copy : v)) : [...list, copy];
        this.commitMutation(rename ? strings.undo.renameTableView(view.name) : strings.undo.saveTableView(view.name), true);
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, rename ? 'tableView.rename' : 'tableView.save',
                rename ? strings.auditLog.tableViewRenamed(view.name) : strings.auditLog.tableViewSaved(view.name));
        }
        return true;
    }

    /** Delete a saved view: one undo step (the usual Undo toast) and a change-log entry. */
    deleteTableView(id: string): boolean {
        if (this.isReadOnly()) return false;
        const list = this.data.tableViews ?? [];
        const view = list.find(v => v.id === id);
        if (!view) return false;
        this.beginMutation();
        const next = list.filter(v => v.id !== id);
        if (next.length) this.data.tableViews = next;
        else delete this.data.tableViews;
        // Remembered as deleted until the research gives the deletion back (spec 168 U3).
        this.data.tableViewsDeleted = withDeletedMark(this.data.tableViewsDeleted, id, new Date().toISOString());
        this.commitMutation(strings.undo.deleteTableView(view.name));
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'tableView.delete', strings.auditLog.tableViewDeleted(view.name));
        return true;
    }

    // ==================== HOUSES (spec 030) ====================

    /**
     * The houses' own data (names, merges, points, what outputs reveal) may not change now: read-only data, or a
     * tree locked or followed live (1127: the Houses window, the house page and the map show read-only then).
     */
    housesReadOnly(): boolean {
        return this.isReadOnly() || this.isTreeLocked();
    }

    /**
     * Store what was said about one house (its name, houses joined or told
     * apart, its point, events revealed): `undefined` or an empty record
     * forgets it. `label` is the house as shown ("Bělokamen čp. 16"). One undo
     * step and a change-log entry. False while read-only or when nothing changes.
     */
    setHouseUserData(id: HouseId, value: HouseUserData | undefined, label: string): boolean {
        if (this.housesReadOnly() || !isHouseId(id)) return false;
        const clean = value ? sanitizeHouseUserData(id, value) : null;
        const before = this.data.houses?.[id];
        if (JSON.stringify(before ?? null) === JSON.stringify(clean)) return false;
        const next = { ...(this.data.houses ?? {}) };
        if (clean) next[id] = clean;
        else delete next[id];
        this.notePortraits(this.data.houses, next);
        this.beginMutation();
        if (Object.keys(next).length) this.data.houses = next;
        else delete this.data.houses;
        this.commitMutation(strings.undo.houseChange(label));
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'house.edit', strings.auditLog.houseChanged(label));
        return true;
    }

    /**
     * Store what the app itself put into a house's entry (spec 145 T14: a
     * portrait taken over from the research on its own): no undo step and no
     * toast, but a change-log entry `logLabel`, and saved like any other edit
     * of the tree. `next` undefined forgets the house's entry. Only in the main
     * window (a satellite keeps no tree of its own). False while read-only,
     * in another window or when nothing changes. `byHand`: a person asked for it (an edit, only without its undo step).
     */
    setHouseUserDataQuiet(id: HouseId, next: HouseUserData | undefined, logLabel: string, byHand = false): boolean {
        if (this.housesReadOnly() || this.windowSink || this.viewMode || !isHouseId(id)) return false;
        const clean = next ? sanitizeHouseUserData(id, next) : null;
        if (JSON.stringify(this.data.houses?.[id] ?? null) === JSON.stringify(clean)) return false;
        const houses = { ...(this.data.houses ?? {}) };
        if (clean) houses[id] = clean;
        else delete houses[id];
        if (byHand) this.notePortraits(this.data.houses, houses);
        if (Object.keys(houses).length) this.data.houses = houses;
        else delete this.data.houses;
        if (byHand) this.save();
        else this.saveQuietWrite();
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'house.edit', logLabel);
        return true;
    }

    /**
     * Store several houses' entries the app itself moved (research 1219: what was said under a key an older
     * research gave, moved to the house's key, houseKeyMoves): no undo step and no toast, a change-log entry
     * `logLabel`, saved like any other edit. `undefined` forgets that house's entry. Only in the main window; false
     * while read-only, in another window or when nothing changes.
     */
    setHousesUserDataQuiet(changes: Readonly<Record<HouseId, HouseUserData | undefined>>, logLabel: string): boolean {
        if (this.housesReadOnly() || this.windowSink || this.viewMode) return false;
        const next = { ...(this.data.houses ?? {}) };
        let changed = false;
        for (const [id, value] of Object.entries(changes)) {
            if (!isHouseId(id)) continue;
            const clean = value ? sanitizeHouseUserData(id, value) : null;
            if (JSON.stringify(next[id] ?? null) === JSON.stringify(clean)) continue;
            if (clean) next[id] = clean;
            else delete next[id];
            changed = true;
        }
        if (!changed) return false;
        const lists = listsWithPortraitsGone(this.data.personLists, this.data.houses, next, new Date().toISOString());
        if (lists) this.data.personLists = lists;
        this.notePortraits(this.data.houses, next, true);
        if (Object.keys(next).length) this.data.houses = next;
        else delete this.data.houses;
        this.saveQuietWrite();
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'house.edit', logLabel);
        return true;
    }

    /**
     * Store what was said about several houses at once (houses joined or told
     * apart touch both sides): `undefined` or an empty record forgets that
     * house. One undo step and one change-log entry. False while read-only or
     * when nothing changes.
     */
    setHousesUserData(changes: Readonly<Record<HouseId, HouseUserData | undefined>>, label: string): boolean {
        if (this.housesReadOnly()) return false;
        const next = { ...(this.data.houses ?? {}) };
        let changed = false;
        for (const [id, value] of Object.entries(changes)) {
            if (!isHouseId(id)) continue;
            const clean = value ? sanitizeHouseUserData(id, value) : null;
            if (JSON.stringify(next[id] ?? null) === JSON.stringify(clean)) continue;
            if (clean) next[id] = clean;
            else delete next[id];
            changed = true;
        }
        if (!changed) return false;
        this.notePortraits(this.data.houses, next);
        this.beginMutation();
        if (Object.keys(next).length) this.data.houses = next;
        else delete this.data.houses;
        this.commitMutation(strings.undo.houseChange(label));
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'house.edit', strings.auditLog.houseChanged(label));
        return true;
    }

    /** A portrait chosen or removed by hand was noted (the main window's sync sends it, spec 145 T38). */
    onHousePortraitNoted: (() => void) | null = null;

    /**
     * What a person did to the houses' portraits, noted beside the tree with the time it was done (spec 145 T38), before
     * the tree is stored; only in a tree with a research. `moved`: the app itself moved the entries to other keys.
     */
    private notePortraits(before: StromData['houses'], after: StromData['houses'], moved = false): void {
        const treeId = this.currentTreeId;
        if (!treeId || this.viewMode || this.windowSink || before === after) return;
        const research = TreeManager.getTreeMetadata(treeId)?.research?.id;
        if (!research) return;
        const book = readPortraitBook(treeId, research);
        if (!notePortraitEdits(book, before, after, new Date().toISOString(), { moved })) return;
        writePortraitBook(treeId, book);
        // After the edit itself is stored.
        if (!moved) queueMicrotask(() => this.onHousePortraitNoted?.());
    }

    /** Whether a portrait another device chose may be written now: also in a tree that follows a research live. */
    housePortraitsWritable(): boolean {
        return !this.viewMode && !this.windowSink && !!this.currentTreeId && !this.isReadOnly() && !this.editSession && !this.batchActive
            && !this.isTreeLocked({ exceptFollow: true });
    }

    /**
     * Portraits of houses chosen on another device of the research (spec 145 T38), put into the tree: no edit of a
     * person here — no undo step, nothing to send — but stored and in the change log. The states to go back to take
     * them too, so undoing another edit never brings an older portrait back. False: nothing was written.
     */
    setHousePortraitsReceived(changes: ReadonlyMap<HouseId, PortraitFields>, logLabel: string): boolean {
        if (!this.housePortraitsWritable()) return false;
        const put = (d: StromData): boolean => {
            const next = { ...(d.houses ?? {}) };
            let changed = false;
            for (const [id, fields] of changes) {
                const user = withPortraitFields(next[id], fields);
                const clean = user ? sanitizeHouseUserData(id, user) : null;
                if (JSON.stringify(next[id] ?? null) === JSON.stringify(clean)) continue;
                if (clean) next[id] = clean;
                else delete next[id];
                changed = true;
            }
            if (!changed) return false;
            if (Object.keys(next).length) d.houses = next;
            else delete d.houses;
            return true;
        };
        // The lists asking for a picture stay as they are: the device that took the portrait away said so in them and sends
        // them; written here too, they would be a change of this tree to send.
        if (!put(this.data)) return false;
        UndoManager.patchTree(this.currentTreeId!, d => { put(d); });
        this.saveQuietWrite();
        AuditLogManager.log(this.currentTreeId!, 'house.edit', logLabel);
        return true;
    }

    // ==================== LISTS OF PEOPLE (spec 084) ====================

    private lineageIndexCache: { data: StromData; revision: number; index: LineageIndex } | null = null;

    /** Is the lineage index of the open tree worked out already? */
    lineageIndexHeld(): boolean {
        const c = this.lineageIndexCache;
        return !!c && c.data === this.data && c.revision === this.contentRevision;
    }

    /** The lineage index of the open tree, built once per state of the data (lists, rods, selections). */
    getLineageIndex(): LineageIndex {
        const c = this.lineageIndexCache;
        if (c && c.data === this.data && c.revision === this.contentRevision) return c.index;
        const index = buildLineages(this.data);
        this.lineageIndexCache = { data: this.data, revision: this.contentRevision, index };
        return index;
    }

    /** lineageIndexAhead under way: asked for again over the same state, one work serves all who want it. */
    private lineageIndexRun: { data: StromData; revision: number; wanted: (() => boolean)[]; done: Promise<boolean> } | null = null;

    /**
     * getLineageIndex worked out ahead in parts (a tree of tens of thousands of people); an edit meanwhile: nothing is
     * kept (false). Given up when none of those who asked for it wants it any more, never while one still does.
     */
    async lineageIndexAhead(wanted: () => boolean = () => true): Promise<boolean> {
        const { data, contentRevision: revision } = this;
        const c = this.lineageIndexCache;
        if (c && c.data === data && c.revision === revision) return true;
        const running = this.lineageIndexRun;
        if (running && running.data === data && running.revision === revision) {
            running.wanted.push(wanted);
            return running.done;
        }
        const all = [wanted];
        const run = { data, revision, wanted: all, done: this.workLineageIndex(data, revision, () => all.some(w => w())) };
        this.lineageIndexRun = run;
        try {
            return await run.done;
        } finally {
            if (this.lineageIndexRun === run) this.lineageIndexRun = null;
        }
    }

    private async workLineageIndex(data: StromData, revision: number, wanted: () => boolean): Promise<boolean> {
        const steps = buildLineagesSteps(data);
        for (;;) {
            // Its first part too is a task of its own: what put the tree in place has just ended.
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            const until = Date.now() + 50;
            for (;;) {
                // Never on over a tree changed under it.
                if (this.data !== data || this.contentRevision !== revision || !wanted()) {
                    // Who asks from now on starts anew, not with this one given up.
                    if (this.lineageIndexRun?.data === data && this.lineageIndexRun.revision === revision) this.lineageIndexRun = null;
                    return false;
                }
                // Someone could not wait and had it made at once (getLineageIndex).
                const made = this.lineageIndexCache;
                if (made && made.data === data && made.revision === revision) return true;
                const r = steps.next();
                if (r.done) {
                    this.lineageIndexCache = { data, revision, index: r.value };
                    return true;
                }
                if (Date.now() >= until) break;
            }
        }
    }

    /**
     * Lists cannot be changed (Q1): a read-only or locked tree, a newer app's
     * data; in a satellite window as the main window says (its lists open
     * while it follows a research, N2). A tree that follows a research
     * keeps its lists open (N2): they are the tree's own, the research never
     * has them nor sends them back (keepPersonListData).
     */
    listsReadOnly(): boolean {
        if (this.isReadOnly()) return true;
        // A satellite window (spec 079): as the main window says.
        if (this.windowSink) return this.windowSink.listsReadOnly?.() ?? this.windowSink.readOnly();
        if (!this.isTreeLocked()) return false;
        return !this.isLiveFollowing() || TreeManager.getActiveTreeMetadata()?.isLocked === true;
    }

    /** The tree's lists, the ready-made "Added in the last 30 days" first while it is not stored. */
    getPersonLists(): PersonList[] {
        return personListsOf(this.data);
    }

    /** The lists of every kind: what a rule may lead to, and through (a loop, spec 202). */
    getAllLists(): PersonList[] {
        return allListsOf(this.data);
    }

    getPersonList(id: string): PersonList | undefined {
        return personListsOf(this.data).find(l => l.id === id);
    }

    /** The people of a list in its order (none for an unknown id). */
    getPersonListIds(id: string, env: ListEnv = {}): PersonId[] {
        const list = this.getPersonList(id);
        return list ? listPersonIds(this.getLineageIndex(), list, env) : [];
    }

    /** Whether another list has this name (without diacritics and case). */
    isPersonListNameTaken(name: string, exceptId?: string): boolean {
        return isListNameTaken(allListsOf(this.data), name, exceptId, listDisplayName);
    }

    /** The name itself when free, else "{name} (2)" with the next free number. */
    suggestPersonListName(name: string, exceptId?: string): string {
        return suggestListName(allListsOf(this.data), name, exceptId, listDisplayName);
    }

    /** Stores a changed list (the ready-made one is stored the first time it changes) in one undo step. */
    private storePersonList(list: PersonList, description: string, silent: boolean, toast?: MutationToast, audit = false): void {
        this.beginMutation();
        this.pendingListsOnly = true;
        const stored = this.data.personLists ?? [];
        const at = stored.findIndex(l => l.id === list.id);
        // A person's note belongs to a fixed list's person only (spec 189 §3): fitted after every change.
        const copy = structuredClone(withNotesFitted(list));
        this.data.personLists = at >= 0 ? stored.map((l, i) => (i === at ? copy : l))
            : list.builtin ? [copy, ...stored] : [...stored, copy];
        this.commitMutation(description, silent, undefined, toast);
        if (audit && this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'personList.save', strings.lists.audit.saved(listDisplayName(list)));
    }

    /** One change of a list: `change` gets the list and returns it changed (the same object = nothing to do). */
    private changePersonList(id: string, change: (list: PersonList, now: string) => PersonList,
        opts: { silent?: boolean; toast?: (next: PersonList) => MutationToast | undefined; audit?: boolean } = {}): PersonList | null {
        if (this.listsReadOnly()) return null;
        const list = this.getPersonList(id);
        if (!list) return null;
        const next = change(list, new Date().toISOString());
        if (next === list) return list;
        this.storePersonList(next, strings.lists.undo.edit(listDisplayName(next)), opts.silent ?? true, opts.toast?.(next), opts.audit);
        return next;
    }

    /**
     * A new list (spec 084 §6). A fixed list made from a rule takes the
     * rule's people now (`personIds` given: those, e.g. the Table's rows in
     * its order); a name already used gets the next free "(2)". The default
     * order: by generation for ancestors / descendants, by date added for the
     * "added" rule, manual for a fixed list of given people, else oldest first.
     */
    createPersonList(input: { name: string; dynamic: boolean; rule?: PersonListRule; personIds?: PersonId[]; sort?: PersonListSort; checklist?: boolean; origin?: PersonListOrigin }, env: ListEnv = {}): PersonList | null {
        if (this.listsReadOnly()) return null;
        const rule = input.rule ? sanitizePersonListRule(input.rule) : null;
        if (input.dynamic && !rule) return null;
        const name = this.suggestPersonListName(input.name.trim() || (rule ? ruleLabel(rule, this.getLineageIndex()) : ''));
        if (!name) return null;
        const index = this.getLineageIndex();
        if (rule && (rule.kind === 'ancestors' || rule.kind === 'descendants') && !rule.personName) {
            const p = this.data.persons[rule.personId];
            if (p) rule.personName = shownName(p);
        }
        const sort: PersonListSort = input.sort
            ?? (rule?.kind === 'ancestors' || rule?.kind === 'descendants' ? 'gen'
                : rule?.kind === 'added' ? 'added'
                : !input.dynamic && input.personIds ? 'manual' : 'old');
        const list: PersonList = {
            id: newPersonListId(allListsOf(this.data)), name, dynamic: input.dynamic,
            sort: input.dynamic && sort === 'manual' ? 'old' : sort,
            updated: new Date().toISOString(),
        };
        if (rule) list.rule = rule;
        const origin = input.origin ? sanitizeListOrigin(input.origin) : null;
        if (origin) list.origin = origin;
        if (!input.dynamic) {
            const ids = input.personIds ?? (rule ? sortListIds(index, list, rulePersonIds(index, rule, env), sort === 'manual' ? 'old' : sort, env) : []);
            list.personIds = [...new Set(ids)].filter(id => !!this.data.persons[id] && !this.data.persons[id].isPlaceholder);
            if (input.checklist) list.checklist = true;
        }
        this.storePersonList(list, strings.lists.undo.create(name), false, { text: strings.lists.toast.saved(name) }, true);
        return list;
    }

    /**
     * A new list from a custom rule (spec 136 D3). A rule the tiles know (one
     * plain condition, customToRule) is stored as a one-condition rule, as
     * before; any other is stored as `custom` with `dynamic: false` and its
     * people now in `personIds` (what an older app shows), automatic or
     * fixed by `custom.auto`. Null when the lists cannot change or the rule
     * has an issue (ruleIssues: incomplete, too deep, a loop…).
     */
    createCustomPersonList(input: { name: string; custom: CustomRule & { auto: boolean }; origin?: PersonListOrigin; sort?: PersonListSort; checklist?: boolean }, env: ListEnv = {}): PersonList | null {
        if (this.listsReadOnly()) return null;
        const custom = sanitizeCustomRule(input.custom);
        if (!custom || ruleIssues(custom.root, { lists: allListsOf(this.data) }).length) return null;
        const simple = customToRule(custom);
        if (simple) {
            return this.createPersonList({ name: input.name, dynamic: custom.auto, rule: simple, sort: input.sort, checklist: input.checklist, origin: input.origin }, env);
        }
        const index = this.getLineageIndex();
        const name = this.suggestPersonListName(input.name.trim() || customLabel(custom, index));
        if (!name) return null;
        const sort: PersonListSort = input.sort && !(custom.auto && input.sort === 'manual') ? input.sort : 'old';
        const list: PersonList = {
            id: newPersonListId(allListsOf(this.data)), name, dynamic: false, sort, custom,
            updated: new Date().toISOString(),
        };
        const origin = input.origin ? sanitizeListOrigin(input.origin) : null;
        if (origin) list.origin = origin;
        list.personIds = sortListIds(index, list, customPersonIds(index, custom, env, list.id), sort === 'manual' ? 'old' : sort, env);
        if (input.checklist && !custom.auto) list.checklist = true;
        this.storePersonList(list, strings.lists.undo.create(name), false, { text: strings.lists.toast.saved(name) }, true);
        return list;
    }

    /**
     * A list's rule changed in the rule dialog (spec 136 §5): a custom rule,
     * automatic or fixed by `custom.auto`; one the tiles know is stored as a
     * one-condition rule. An automatic list takes its people now; a fixed
     * one keeps its people (a list that was automatic keeps the people it
     * had: "Add from the rule" brings the rest). The origin stays. False
     * when nothing could change (read-only, unknown list, a rule with an issue).
     */
    setPersonListCustomRule(id: string, input: CustomRule & { auto: boolean }, env: ListEnv = {}): boolean {
        if (this.listsReadOnly()) return false;
        const custom = sanitizeCustomRule(input);
        if (!custom || ruleIssues(custom.root, { lists: allListsOf(this.data), listId: id }).length) return false;
        const index = this.getLineageIndex();
        return !!this.changePersonList(id, (l, now) => {
            const was = l.custom ? l.custom.auto : !!l.dynamic;
            const had = was ? listPersonIds(index, l, env) : (l.personIds ?? []);
            const next: PersonList = { ...l, updated: now, name: listDisplayName(l) };
            // The rule set here replaces one of a newer app kept as it came (K1.8).
            delete next.customUnknown;
            const simple = customToRule(custom);
            if (simple) {
                delete next.custom;
                next.rule = simple;
                next.dynamic = custom.auto;
                if (custom.auto) { delete next.personIds; delete next.removed; delete next.checklist; delete next.done; }
                else next.personIds = had.slice();
            } else {
                delete next.rule;
                next.custom = custom;
                next.dynamic = false;
                if (custom.auto) {
                    delete next.removed; delete next.checklist; delete next.done;
                    next.personIds = [];
                    next.personIds = listPersonIds(index, next, env).slice();
                } else next.personIds = had.slice();
            }
            if (custom.auto && next.sort === 'manual') next.sort = 'old';
            return next;
        }, { silent: false, audit: true });
    }

    /** A new name; false when another list has it (or it is empty). */
    renamePersonList(id: string, name: string): boolean {
        const clean = name.trim();
        if (!clean || this.isPersonListNameTaken(clean, id)) return false;
        return !!this.changePersonList(id, (l, now) => (l.name === clean ? l : { ...l, name: clean, updated: now }), { audit: true });
    }

    /**
     * A copy under the next free name ("… (2)"), with its people and what is done; never a ready-made one.
     * Of the agent's work (spec 190 §11) the brief without a task, given now; no proposals; the people taken out stay out.
     */
    duplicatePersonList(id: string): PersonList | null {
        if (this.listsReadOnly()) return null;
        const list = this.getPersonList(id);
        if (!list) return null;
        const copy: PersonList = structuredClone(list);
        delete copy.builtin;
        copy.id = newPersonListId(allListsOf(this.data));
        copy.name = this.suggestPersonListName(listDisplayName(list));
        copy.updated = new Date().toISOString();
        copyAgentWork(copy, copy.updated);
        this.storePersonList(copy, strings.lists.undo.create(copy.name), true, undefined, true);
        return copy;
    }

    /** Deletes a list with an Undo toast; the ready-made one is never made again (Q3). */
    deletePersonList(id: string): boolean {
        if (this.listsReadOnly()) return false;
        const list = this.getPersonList(id);
        if (!list) return false;
        const name = listDisplayName(list);
        this.dropStoredList(list, name, { text: strings.lists.toast.deleted(name) });
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'personList.delete', strings.lists.audit.deleted(name));
        return true;
    }

    /** One undo step: a list of any kind goes from the tree, remembered as deleted; the rules leading to it keep its last name. */
    private dropStoredList(list: PersonList, name: string, toast: MutationToast): void {
        const { id } = list;
        this.beginMutation();
        const next = (this.data.personLists ?? []).filter(l => l.id !== id);
        if (next.length) this.data.personLists = listsWithLastNames(next, new Map([[id, name]])); else delete this.data.personLists;
        if (list.builtin && !this.data.personListsDropped?.includes(list.builtin)) {
            this.data.personListsDropped = [...(this.data.personListsDropped ?? []), list.builtin];
        }
        // Remembered as deleted until the research gives the deletion back (spec 168 U3).
        this.data.personListsDeleted = withDeletedMark(this.data.personListsDeleted, id, new Date().toISOString());
        this.pendingListsOnly = true;
        this.commitMutation(strings.lists.undo.delete(name), false, undefined, toast);
    }

    // ==================== LISTS OF HOUSES AND OF FILES (spec 191) ====================
    // Kept among the lists of people (data.personLists), apart from them for every screen: what works with people
    // (getPersonLists) does not see them. Each change is one undo step; one over the limits changes nothing.

    /** The lists of houses and of files, or of one kind. */
    getItemLists(kind?: ItemListKind): ItemList[] {
        return (this.data.personLists ?? []).filter(isItemList).filter(l => !kind || l.kind === kind);
    }

    getItemList(id: string): ItemList | undefined {
        return this.getItemLists().find(l => l.id === id);
    }

    /** Stores a list of houses or files in one undo step (`toast`: said with Undo), or says why not. */
    private storeItemList(list: ItemList, description: string, toast?: string): ItemListResult {
        const over = itemListOver(list);
        if (over) return { ok: false, why: over };
        this.beginMutation();
        this.pendingListsOnly = true;
        const stored = this.data.personLists ?? [];
        const copy = structuredClone(list);
        this.data.personLists = stored.some(l => l.id === list.id) ? stored.map(l => (l.id === list.id ? copy : l)) : [...stored, copy];
        this.commitMutation(description, !toast, undefined, toast ? { text: toast } : undefined);
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'personList.save', description);
        return { ok: true, list: copy };
    }

    /** One change of a list of houses or files: `change` returns it changed (the same object = nothing to do). */
    private changeItemList(id: string, change: (list: ItemList) => ItemList, toast?: (list: ItemList) => string): ItemListResult {
        if (this.listsReadOnly()) return { ok: false, why: 'locked' };
        const list = this.getItemList(id);
        if (!list) return { ok: false, why: 'missing' };
        const next = change(list);
        if (next === list) return { ok: true, list };
        // Whatever changed, nobody stays in it (withListItems): an older research may have written people there.
        return this.storeItemList(withListItems(next, listItems(next), new Date().toISOString()), strings.lists.undo.edit(next.name), toast?.(next));
    }

    /** A rule as a list of this kind may have it, or null (it cannot be read, has an issue or leads in a loop back to the list, spec 202). */
    private itemListRule(kind: ItemListKind, raw: CustomRule & { auto: boolean }, listId?: string): (CustomRule & { auto: boolean }) | null {
        const custom = sanitizeCustomRule(raw, kind);
        return custom && !ruleIssues(custom.root, { lists: allListsOf(this.data), listId }).length ? custom : null;
    }

    /**
     * A new list of houses or files; a name another list has (of any kind) gets the next free "(2)". With `custom` its
     * content comes from the rule: kept by it, or (`auto: false`) taken now and changed by hand from then on.
     */
    createItemList(input: { kind: ItemListKind; name: string; items?: readonly ListItem[]; custom?: CustomRule & { auto: boolean } }, toast?: (list: string) => string): ItemListResult {
        if (this.listsReadOnly()) return { ok: false, why: 'locked' };
        const custom = input.custom ? this.itemListRule(input.kind, input.custom) : null;
        if (input.custom && !custom) return { ok: false, why: 'rule' };
        const name = this.suggestPersonListName(input.name);
        if (!name) return { ok: false, why: 'name' };
        const empty = withListItems({
            id: newPersonListId(allListsOf(this.data)), kind: input.kind, name, dynamic: false,
            sort: (input.kind === 'media' ? 'date' : 'manual') as PersonListSort, updated: new Date().toISOString(),
        }, []);
        if (custom) {
            const index = this.getLineageIndex();
            const list = withRuleSet(index, { ...empty, sort: AUTO_ITEM_SORT[input.kind] as string as PersonListSort }, custom);
            const filled = custom.auto ? { list } : withItemRuleFilled(index, list);
            if (!filled) return { ok: false, why: 'offline' };
            return overByRule(this.storeItemList(filled.list, strings.lists.undo.create(name), toast?.(name)));
        }
        return this.storeItemList(withItemsAdded(this.data, empty, input.items ?? []).list, strings.lists.undo.create(name), toast?.(name));
    }

    /** The rule of a list of houses or files changed: kept by it from now on, or fixed with what it has (`custom.auto`). */
    setItemListCustomRule(id: string, input: CustomRule & { auto: boolean }): ItemListResult {
        const list = this.getItemList(id);
        const custom = list && this.itemListRule(list.kind, input, id);
        if (list && !custom) return { ok: false, why: 'rule' };
        if (list && !custom!.auto && !this.itemContentKnown(list)) return { ok: false, why: 'offline' };
        // A fixed list of materials begins to follow a rule only when its files are known (keepItemListByRule).
        if (list?.kind === 'media' && custom!.auto && !list.custom?.auto && !itemRuleKnown(this.getLineageIndex(), custom!)) return { ok: false, why: 'offline' };
        return overByRule(this.changeItemList(id, l => withRuleSet(this.getLineageIndex(), l, custom!)));
    }

    /** Whether what the list holds now is known: the stored content of an automatic one may be older or cut to the limit. */
    private itemContentKnown(list: ItemList): boolean {
        return !list.custom?.auto || itemRuleKnown(this.getLineageIndex(), list.custom);
    }

    /** "Freeze": fixed with what it has now (toast with Undo); refused when that is not known or does not fit whole. */
    freezeItemList(id: string): ItemListResult {
        const list = this.getItemList(id);
        if (list && !this.itemContentKnown(list)) return { ok: false, why: 'offline' };
        return overByRule(this.changeItemList(id, l => withItemFrozen(this.getLineageIndex(), l), () => strings.lists.toast.frozen));
    }

    /** "Keep by the rule": a fixed list with a rule automatic again (toast with Undo); refused for one of materials while its files are not known. */
    keepItemListByRule(id: string): ItemListResult {
        const list = this.getItemList(id);
        if (list?.kind === 'media' && list.custom && !itemRuleKnown(this.getLineageIndex(), list.custom)) return { ok: false, why: 'offline' };
        return this.changeItemList(id, l => withItemKeptByRule(this.getLineageIndex(), l), () => strings.lists.toast.keptByRule);
    }

    /** "Add from the rule": how many came (toast with Undo); `why: 'offline'`: the research is needed for the rule. */
    fillItemList(id: string): ItemListResult & { added: number } {
        const list = this.getItemList(id);
        const filled = list && withItemRuleFilled(this.getLineageIndex(), list);
        if (filled === null) return { ok: false, why: 'offline', added: 0 };
        const added = filled?.added ?? 0;
        const result = overByRule(this.changeItemList(id, l => (added ? filled!.list : l), l => strings.lists.items.filled[l.kind](added)));
        return { ...result, added: result.ok ? added : 0 };
    }

    /** A list of houses or files with what is in it now (an automatic one by its rule). */
    liveItemList(list: ItemList): ItemList {
        return liveItemList(this.getLineageIndex(), list);
    }

    /** Houses or files added at the end; `added` / `already`: how many came and how many it had. `toast`: said with Undo. */
    addToItemList(id: string, items: readonly ListItem[], toast?: (list: ItemList, added: number, already: number) => string): ItemListResult & { added: number; already: number } {
        let added = 0, already = 0;
        const result = this.changeItemList(id, l => {
            // An automatic list takes nothing by hand (its rule fills it).
            if (itemsByRule(l)) return l;
            const r = withItemsAdded(this.data, l, items);
            ({ added, already } = r);
            return r.list;
        }, toast && (l => toast(l, added, already)));
        return { ...result, added: result.ok ? added : 0, already };
    }

    /** `keys`: listItemKey of the items (a row of joined houses has several). */
    removeFromItemList(id: string, keys: readonly string[], toast?: (list: ItemList) => string): ItemListResult {
        return this.changeItemList(id, l => (itemsByRule(l) ? l : withItemsRemoved(l, keys)), toast);
    }

    /** The items as dragged: the list is in the manual order from now on. */
    orderItemList(id: string, keys: readonly string[]): ItemListResult {
        return this.changeItemList(id, l => (itemsByRule(l) ? l : withItemsOrdered(l, keys)));
    }

    setItemListNote(id: string, keys: readonly string[], text: string): ItemListResult {
        return this.changeItemList(id, l => (itemsByRule(l) ? l : withItemNote(l, keys, text)));
    }

    renameItemList(id: string, name: string): ItemListResult {
        const clean = name.trim();
        if (!clean || this.isPersonListNameTaken(clean, id)) return { ok: false, why: 'name' };
        return this.changeItemList(id, l => (l.name === clean ? l : { ...l, name: clean }));
    }

    sortItemList(id: string, sort: ItemListSort): ItemListResult {
        return this.changeItemList(id, l => ((l.sort as string) === sort || !ITEM_SORTS[l.kind].includes(sort) || (sort === 'manual' && itemsByRule(l)) ? l : { ...l, sort: sort as PersonListSort }));
    }

    /** The highlight of a list of houses or files (none: null). */
    setItemListAlert(id: string, alert: PersonListAlert | null): ItemListResult {
        const clean = alert ? sanitizePersonListAlert(alert) : null;
        return this.changeItemList(id, l => {
            if (JSON.stringify(l.alert ?? null) === JSON.stringify(clean)) return l;
            const { alert: _was, ...rest } = l;
            return (clean ? { ...rest, alert: clean } : rest) as ItemList;
        });
    }

    /**
     * The highlight of a list of houses or files changed in part, as setPersonListAlert: one undo step with a toast; `name`
     * renames the list with it. One never set starts from the defaults (on, no symbol).
     */
    changeItemListAlert(id: string, patch: Partial<PersonListAlert>, opts: { name?: string; toast?: string } = {}): ItemListResult {
        const name = opts.name?.trim();
        if (name && this.isPersonListNameTaken(name, id)) return { ok: false, why: 'name' };
        return this.changeItemList(id, l => {
            const base: PersonListAlert = itemListAlert(l) ?? { on: true, symbol: null, where: { card: true, table: false }, gift: false };
            const alert = sanitizePersonListAlert({ ...base, ...patch });
            if (!alert) return l;
            if (patch.preset === undefined && 'preset' in patch) delete alert.preset;
            if (patch.note === undefined && 'note' in patch) delete alert.note;
            const same = JSON.stringify(alert) === JSON.stringify(l.alert) && (!name || name === l.name);
            return same ? l : { ...l, alert, ...(name ? { name } : {}) };
        }, opts.toast ? () => opts.toast! : undefined);
    }

    duplicateItemList(id: string): ItemListResult {
        if (this.listsReadOnly()) return { ok: false, why: 'locked' };
        const list = this.getItemList(id);
        if (!list) return { ok: false, why: 'missing' };
        const name = this.suggestPersonListName(list.name);
        const copy = { ...withListItems(list, listItems(list), new Date().toISOString()), id: newPersonListId(allListsOf(this.data)), name };
        return this.storeItemList(copy, strings.lists.undo.create(name));
    }

    /** Deletes a list of houses or files (never the houses or files) with an Undo toast. */
    deleteItemList(id: string): boolean {
        if (this.listsReadOnly()) return false;
        const list = this.getItemList(id);
        if (!list) return false;
        this.dropStoredList(list, list.name, { text: `${strings.lists.toast.deleted(list.name)} ${strings.lists.items.deleteKeeps[list.kind]}` });
        if (this.currentTreeId) AuditLogManager.log(this.currentTreeId, 'personList.delete', strings.lists.undo.delete(list.name));
        return true;
    }

    /**
     * What the research says now of the listed houses (its keys and records) or files (the original's hash), written to
     * the lists: nothing a person did, so no undo step, no new time of the list (it is sent nowhere for this).
     * Only in the main window; false when nothing changes. Not an automatic list: its rule gives its content, kept with
     * the tree's next save (spec 202).
     */
    refreshItemLists(known: { houses?: readonly HouseKeyRow[]; files?: readonly ItemFile[] }): boolean {
        if (this.windowSink || this.viewMode || this.batchActive || this.listsReadOnly() || !this.getItemLists().length) return false;
        let changed = false;
        const next = this.data.personLists!.map(l => {
            if (!isItemList(l) || listIsAuto(l)) return l;
            const items = l.kind === 'houses'
                ? refreshedHouses(this.data, l.houses ?? [], known.houses ?? [])
                : refreshedFiles(l.media ?? [], known.files ?? []);
            if (items === (l.kind === 'houses' ? l.houses : l.media) || !items.length) return l;
            changed = true;
            return { ...l, [l.kind]: items };
        });
        if (!changed) return false;
        this.data.personLists = next;
        this.saveQuietWrite();
        return true;
    }

    /**
     * People added to a fixed list by hand (§4): those already in it are not
     * added twice; nothing new = no change (false). The toast names one
     * person, else says how many came.
     */
    addPersonsToList(id: string, ids: PersonId[]): boolean {
        const list = this.getPersonList(id);
        // An automatic list takes nobody by hand (its rule fills it).
        if (!list || listIsAuto(list)) return false;
        const have = new Set(list.personIds ?? []);
        const real = [...new Set(ids)].filter(pid => !!this.data.persons[pid] && !this.data.persons[pid].isPlaceholder && !have.has(pid));
        if (!real.length) return false;
        return !!this.changePersonList(id, (l, now) => withPersonsAdded(l, real, now), {
            silent: false,
            toast: next => {
                if (real.length !== 1) return { text: strings.lists.toast.addedN(real.length, listDisplayName(next)) };
                const p = personToastName(this.data, real[0]);
                return { text: strings.lists.toast.added(p.name, listDisplayName(next), p.gender) };
            },
        });
    }

    /**
     * People taken out of a fixed list (Undo toast; one person: named). A list with a brief or the agent's
     * proposals says the agent will not add the person again (spec 190 §7).
     */
    removePersonsFromList(id: string, ids: PersonId[]): boolean {
        const before = this.getPersonList(id);
        const agent = !!before && (!!before.request || !!before.proposed?.length);
        return !!this.changePersonList(id, (l, now) => withPersonsRemoved(l, ids, now), {
            silent: false,
            toast: () => {
                if (ids.length !== 1) return undefined;
                const p = personToastName(this.data, ids[0]);
                const text = strings.lists.toast.removed(p.name, p.gender);
                return { text: agent ? `${text} ${strings.lists.agent.toastRemovedAgent}` : text };
            },
        });
    }

    /**
     * People the agent proposed, confirmed (spec 190 §6): one undo step; `toast` (Confirm all) says how many with
     * Undo. False when none of them was proposed.
     */
    confirmProposedInList(id: string, ids: PersonId[], toast = false): boolean {
        const before = this.getPersonList(id);
        const n = before?.proposed?.filter(p => ids.includes(p.person)).length ?? 0;
        if (!n) return false;
        return !!this.changePersonList(id, (l, now) => withProposedConfirmed(l, ids, now), {
            silent: !toast, toast: () => toast ? { text: strings.lists.agent.toastConfirmed(n) } : undefined,
        });
    }

    /** "Put back in the list" (spec 190 §7): a person taken out by hand back at the end (toast with Undo). */
    restorePersonToList(id: string, personId: PersonId): boolean {
        const person = this.data.persons[personId];
        if (!person || person.isPlaceholder) return false;
        const before = this.getPersonList(id);
        if (!before?.removed?.includes(personId)) return false;
        return !!this.changePersonList(id, (l, now) => withPersonRestored(l, personId, now), {
            silent: false,
            toast: next => ({ text: strings.lists.agent.toastPutBack(personToastName(this.data, personId).name, listDisplayName(next)) }),
        });
    }

    /** A list's brief written or changed without a task ("Save only", spec 190 §2): one undo step, no toast. */
    setPersonListRequest(id: string, text: string): boolean {
        return !!this.changePersonList(id, (l, now) => withListRequest(l, text, now));
    }

    /** A person moved in a fixed list's manual order (Alt+↑/↓, Move up / down). */
    movePersonInList(id: string, personId: PersonId, delta: number): boolean {
        return !!this.changePersonList(id, (l, now) => withPersonMoved(l, personId, delta, now));
    }

    /** A new manual order of a fixed list (drag and drop). */
    setPersonListOrder(id: string, ids: PersonId[]): boolean {
        return !!this.changePersonList(id, (l, now) => withManualOrder(l, ids, now));
    }

    setPersonListSort(id: string, sort: PersonListSort): boolean {
        return !!this.changePersonList(id, (l, now) => withSort(l, sort, now));
    }

    /** A new rule (Edit rule…); `dynamic` switches between automatic and fixed (a fixed one takes the rule's people now). */
    setPersonListRule(id: string, rule: PersonListRule, dynamic: boolean, env: ListEnv = {}): boolean {
        const clean = sanitizePersonListRule(rule);
        if (!clean) return false;
        const index = this.getLineageIndex();
        if ((clean.kind === 'ancestors' || clean.kind === 'descendants') && !clean.personName) {
            const p = this.data.persons[clean.personId];
            if (p) clean.personName = shownName(p);
        }
        return !!this.changePersonList(id, (l, now) => {
            const next: PersonList = { ...l, rule: clean, dynamic, updated: now };
            // A one-condition rule replaces a custom one (spec 136 D3), a newer app's kept one too.
            delete next.custom;
            delete next.customUnknown;
            if (dynamic) {
                delete next.personIds; delete next.removed; delete next.checklist;
                if (next.sort === 'manual') next.sort = 'old';
            } else if (listIsAuto(l)) {
                next.personIds = sortListIds(index, next, rulePersonIds(index, clean, env), l.sort, env);
            }
            return next;
        }, { audit: true });
    }

    /** "Freeze" (§7): fixed with the people it has now (toast with Undo). */
    freezePersonList(id: string, env: ListEnv = {}): boolean {
        return !!this.changePersonList(id, (l, now) => withFrozen(this.getLineageIndex(), l, now, env), {
            silent: false, toast: () => ({ text: strings.lists.toast.frozen }), audit: true,
        });
    }

    /** "Keep by the rule" (spec 136 §10): a fixed list with a rule automatic again (toast with Undo). */
    keepPersonListByRule(id: string, env: ListEnv = {}): boolean {
        return !!this.changePersonList(id, (l, now) => withKeptByRule(this.getLineageIndex(), l, now, env), {
            silent: false, toast: () => ({ text: strings.lists.toast.keptByRule }), audit: true,
        });
    }

    /**
     * "Add from the rule" (§7): how many people came (toast with Undo); 0 =
     * the list is complete (nothing changes: the caller shows `lists.toast.full`).
     */
    fillPersonList(id: string, env: ListEnv = {}): number {
        let added = 0;
        this.changePersonList(id, (l, now) => {
            const r = withRuleFilled(this.getLineageIndex(), l, now, env);
            added = r.added;
            return r.list;
        }, { silent: false, toast: () => ({ text: strings.lists.toast.filled(added) }) });
        return added;
    }

    /** "Tick off done" on or off (a fixed list only; off keeps what is done). */
    setPersonListChecklist(id: string, on: boolean): boolean {
        return !!this.changePersonList(id, (l, now) => withChecklist(l, on, now));
    }

    /** A person of a checklist ticked off or back: one undo step, no toast (§13). */
    togglePersonListDone(id: string, personId: PersonId, done?: boolean): boolean {
        return !!this.changePersonList(id, (l, now) => withDoneToggled(l, personId, now, done));
    }

    // ==================== HIGHLIGHTS OF LISTS (spec 189) ====================

    /**
     * The highlight of a list changed (switched on or off, its symbol, note,
     * where it shows, for recipients): one undo step with a toast. `name`
     * renames the list too (a ready-made symbol fills an empty name, V5).
     * A highlight never set starts from the defaults (on, card, no symbol).
     */
    setPersonListAlert(id: string, patch: Partial<PersonListAlert>, opts: { name?: string; toast?: string } = {}): boolean {
        const name = opts.name?.trim();
        if (name && this.isPersonListNameTaken(name, id)) return false;
        return !!this.changePersonList(id, (l, now) => {
            const base: PersonListAlert = l.alert ?? { on: true, symbol: null, where: { card: true, table: false }, gift: false };
            const merged = sanitizePersonListAlert({ ...base, ...patch, where: { ...base.where, ...(patch.where ?? {}) } });
            if (!merged) return l;
            if (patch.preset === undefined && 'preset' in patch) delete merged.preset;
            if (patch.note === undefined && 'note' in patch) delete merged.note;
            const same = JSON.stringify(merged) === JSON.stringify(l.alert) && (!name || name === l.name);
            if (same) return l;
            const next: PersonList = { ...l, alert: merged, updated: now };
            if (name) next.name = name;
            return next;
        }, { silent: false, toast: () => opts.toast ? { text: opts.toast } : undefined, audit: true });
    }

    /** A note on a person of a fixed list (empty: none); one undo step, no toast. */
    setPersonListNote(id: string, personId: PersonId, note: string): boolean {
        return !!this.changePersonList(id, (l, now) => {
            if (listIsAuto(l) || !l.personIds?.includes(personId)) return l;
            const clean = cleanNote(note, ALERT_PERSON_NOTE_MAX);
            const had = l.personNotes?.find(n => n.person === personId)?.note;
            if (had === clean) return l;
            const rest = (l.personNotes ?? []).filter(n => n.person !== personId);
            const at = (l.personNotes ?? []).findIndex(n => n.person === personId);
            if (clean) rest.splice(at < 0 ? rest.length : at, 0, { person: personId, note: clean });
            const next: PersonList = { ...l, updated: now };
            if (rest.length) next.personNotes = rest; else delete next.personNotes;
            // A note of a person the agent proposed, edited: the person is confirmed (spec 190 §6, App povinně 1).
            return withProposedConfirmed(next, [personId], now);
        });
    }

    /**
     * "Highlight…" from a person's menu (spec 189 §5, V1): the person into a
     * fixed highlighting list (`listId`), or into a new one (`create`: a fixed
     * list with its highlight on), with the person's note. One undo step,
     * the toast names the person and the list. The list's id, or null.
     */
    highlightPerson(personId: PersonId, target: { listId: string } | { create: { name: string; alert: PersonListAlert } }, note: string): string | null {
        if (this.listsReadOnly()) return null;
        const person = this.data.persons[personId];
        if (!person || person.isPlaceholder) return null;
        const now = new Date().toISOString();
        let list: PersonList;
        if ('listId' in target) {
            const l = this.getPersonList(target.listId);
            if (!l || listIsAuto(l)) return null;
            list = { ...l, updated: now };
            if (!l.personIds?.includes(personId)) list.personIds = [...(l.personIds ?? []), personId];
        } else {
            const name = this.suggestPersonListName(target.create.name.trim());
            const alert = sanitizePersonListAlert(target.create.alert);
            if (!name || !alert) return null;
            list = { id: newPersonListId(allListsOf(this.data)), name, dynamic: false, sort: 'manual', personIds: [personId], alert: { ...alert, on: true }, updated: now };
        }
        const clean = cleanNote(note, ALERT_PERSON_NOTE_MAX);
        const rest = (list.personNotes ?? []).filter(n => n.person !== personId);
        if (clean) rest.push({ person: personId, note: clean });
        if (rest.length) list.personNotes = rest; else delete list.personNotes;
        const p = personToastName(this.data, personId);
        const shown = listDisplayName(list);
        this.storePersonList(list, strings.lists.undo.edit(shown), false, { text: strings.lists.alert.toast(p.name, shown) }, true);
        return list.id;
    }

    // ==================== DATA QUALITY ====================

    /**
     * Mark a finding of the tree check "not an error" (spec 021 K1.5): it is
     * not reported again while its key stays. `label` names the finding in the
     * undo step and the change log. Silent: the dialog shows its own toast
     * with "Undo". Returns false when it is marked already.
     */
    dismissQualityFinding(dismissal: QualityDismissal, label: string): boolean {
        const key = dismissalKey(dismissal);
        const list = this.data.qualityDismissed ?? [];
        if (list.some(d => dismissalKey(d) === key)) return false;
        this.beginMutation();
        this.data.qualityDismissed = [...list, { ...dismissal, persons: [...dismissal.persons] }];
        this.commitMutation(strings.undo.dismissQualityFinding(label), true);
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'quality.dismiss', strings.auditLog.qualityDismissed(label));
        }
        return true;
    }

    /** Take a mark back: the finding is reported again. Returns false when there was none. */
    restoreQualityDismissal(key: string, label: string): boolean {
        const list = this.data.qualityDismissed ?? [];
        const next = list.filter(d => dismissalKey(d) !== key);
        if (next.length === list.length) return false;
        this.beginMutation();
        this.data.qualityDismissed = next.length > 0 ? next : undefined;
        this.commitMutation(strings.undo.restoreQualityFinding(label), true);
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'quality.restore', strings.auditLog.qualityRestored(label));
        }
        return true;
    }

    /**
     * The marks as the research's bridge left them (their send state, marks
     * made in the research or on another device, marks taken back there).
     * Not a user's edit: no undo step, no change-log entry, no toast; kept
     * like any other save of the tree. Ignored while the tree is read-only.
     */
    replaceQualityDismissed(next: readonly QualityDismissal[]): void {
        if (this.isReadOnly()) return;
        this.data.qualityDismissed = next.length > 0 ? next.map(d => ({ ...d, persons: [...d.persons] })) : undefined;
        this.saveQuietWrite();
    }

    // ==================== PLACES ====================

    /**
     * Store coordinates for places (keyed by placeKey). Written into the tree's
     * own data so they travel with the file and the map keeps working offline.
     * Goes through the normal mutation path, so undo covers it.
     */
    setPlaceGeos(geos: ReadonlyMap<string, PlaceGeo>, description?: string): void {
        if (geos.size === 0) return;
        this.beginMutation();
        this.data.places = { ...this.data.places };
        for (const [key, geo] of geos) this.data.places[key] = geo;
        this.dropPlacesMissed(geos.keys());
        this.commitMutation(description ?? strings.undo.geocodePlaces(geos.size));
    }

    /**
     * Places the map's search did not find (spec mista-dohledani D2): kept
     * in the tree so "Not found by the map" survives a reload. The tree's own
     * bookkeeping, not a user's edit: no undo step, no change-log entry, and
     * the research never gets it (not in the content fingerprint). Places
     * with a location are skipped. Ignored while the tree is read-only.
     */
    markPlacesMissed(keys: Iterable<string>, at: string, tried?: ReadonlyMap<string, readonly string[]>): void {
        if (this.isReadOnly()) return;
        let missed: Record<string, PlaceMissed> | null = null;
        for (const key of keys) {
            if (!key || this.data.places?.[key]) continue;
            const q = tried?.get(key)?.filter(x => x.trim()).slice(0, 5);
            missed ??= { ...this.data.placesMissed };
            missed[key] = q?.length ? { at, q: [...q] } : { at };
        }
        if (!missed) return;
        this.data.placesMissed = missed;
        this.saveQuietWrite();
    }

    /** Forget "not found by the map" for these places (inside a mutation, or followed by a save). */
    private dropPlacesMissed(keys: Iterable<string>): boolean {
        const before = this.data.placesMissed;
        if (!before) return false;
        let missed: Record<string, PlaceMissed> | null = null;
        for (const key of keys) {
            if (!(key in (missed ?? before))) continue;
            missed ??= { ...before };
            delete missed[key];
        }
        if (!missed) return false;
        if (Object.keys(missed).length) this.data.placesMissed = missed;
        else delete this.data.placesMissed;
        return true;
    }

    /**
     * Rename a place everywhere it is used (a typo, or a name only the family
     * would recognise). Renaming changes the place's KEY, so any coordinates
     * already found must move with it — otherwise a rename would silently drop
     * the pin off the map.
     *
     * @returns how many fields changed
     */
    renamePlaceTo(key: string, newName: string): number {
        const target = newName.trim();
        if (!target) return 0;
        const { data: renamed, changed } = renamePlace(this.data, key, target);
        if (changed === 0) return 0;

        this.beginMutation();
        this.data = renamed;

        const geo = this.data.places?.[key];
        const newKey = placeKey(target);
        if (geo && newKey !== key) {
            const places = { ...this.data.places };
            delete places[key];
            // If the name it merges into is already on the map, that pin wins —
            // it was placed for this spelling, so it is the more specific answer.
            if (!places[newKey]) places[newKey] = geo;
            this.data.places = places;
        }
        // A new name is a new search: what the map did not find under the old one no longer holds.
        this.dropPlacesMissed([key, newKey]);
        this.commitMutation(strings.undo.renamePlace(target));
        return changed;
    }

    /**
     * "Unify as <head>" (spec 034 §4): every fact written as the place `key`
     * gets the place `head`, and the old spellings are written down as other
     * names of the place (placeAliases), so the search still finds them and a
     * fact written so again joins the place. One undo step. Returns the facts
     * changed.
     */
    unifyPlaceTo(key: string, head: string): number {
        const target = head.trim();
        const newKey = placeKey(target);
        if (!target || newKey === key) return 0;
        const spellings = [...(collectPlaces(this.data).get(key)?.variants.keys() ?? [])];
        const { data: renamed, changed } = renamePlace(this.data, key, target);
        if (changed === 0) return 0;
        this.beginMutation();
        this.data = renamed;
        const geo = this.data.places?.[key];
        if (geo) {
            const places = { ...this.data.places };
            delete places[key];
            if (!places[newKey]) places[newKey] = geo;
            this.data.places = places;
        }
        let aliases = this.data.placeAliases;
        for (const sp of spellings) aliases = addPlaceAlias(aliases, newKey, sp);
        if (aliases) this.data.placeAliases = aliases;
        this.dropPlacesMissed([key]);
        this.commitMutation(strings.undo.unifyPlace(target));
        return changed;
    }

    /**
     * Split the places `keys` of `town` into the town and the house
     * (splitPlaceHouses): one undo step and one audit entry. The town keeps a
     * location: when it has none of its own, the location a member found by
     * the town goes to it (no longer "by the town" — it IS the town). A member
     * left without any use drops its by-town location; an exact one stays
     * (the orphan cleaning offers it).
     */
    splitPlacesIntoHouses(town: string, keys: readonly string[], bareTowns?: ReadonlySet<string>): SplitPlaceHousesResult {
        const res = splitPlaceHouses(this.data, keys, { bareTowns });
        if (res.changed === 0) return res;
        this.beginMutation();
        this.data = res.data;
        const townKey = placeKey(town);
        const places = { ...this.data.places };
        if (!places[townKey]) {
            const byTown = keys.map(k => places[k]).find(g => g?.byTown);
            if (byTown) {
                const geo: PlaceGeo = { ...byTown };
                delete geo.byTown;
                places[townKey] = geo;
            }
        }
        const used = collectPlaces(this.data);
        for (const key of keys) {
            if (!used.has(key) && places[key]?.byTown) delete places[key];
        }
        this.data.places = places;
        this.commitMutation(strings.undo.splitPlaces(town));
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'place.split', strings.auditLog.splitPlaces(town, res.changed));
        }
        return res;
    }

    /**
     * Forget a place's coordinates (a wrong match). The place itself and every
     * person's record of it stay untouched — only the pin is removed.
     */
    clearPlaceGeo(key: string): void {
        if (!this.data.places?.[key]) return;
        this.beginMutation();
        const places = { ...this.data.places };
        delete places[key];
        this.data.places = places;
        this.commitMutation(strings.undo.clearPlaceGeo);
    }

    /**
     * Drop coordinate entries for places nothing in the tree refers to any more
     * (see orphanedPlaceKeys). Housekeeping after edits/deletes leave stale
     * geocache behind. Normal mutation path: one undo step, one audit entry,
     * the Undo toast. Returns how many were removed.
     */
    clearOrphanPlaces(): number {
        const orphans = orphanedPlaceKeys(this.data);
        if (orphans.length === 0) return 0;
        this.beginMutation();
        const places = { ...this.data.places };
        for (const key of orphans) delete places[key];
        this.data.places = places;
        this.commitMutation(strings.undo.cleanOrphanPlaces(orphans.length));
        if (this.currentTreeId) {
            AuditLogManager.log(this.currentTreeId, 'place.clean',
                strings.auditLog.cleanedOrphanPlaces(orphans.length));
        }
        return orphans.length;
    }

    // ==================== GETTERS ====================

    getData(): StromData {
        return this.data;
    }

    getPerson(id: PersonId): Person | null {
        return this.data.persons[id] ?? null;
    }

    getPartnership(id: PartnershipId): Partnership | null {
        return this.data.partnerships[id] ?? null;
    }

    getAllPersons(): Person[] {
        return Object.values(this.data.persons);
    }

    getAllPartnerships(): Partnership[] {
        return Object.values(this.data.partnerships);
    }

    /**
     * Search persons by query (case/accent insensitive)
     * Query is split into words, all must match somewhere in person data
     */
    searchPersons(query: string): Person[] {
        const normalizedQuery = normalizeText(query);
        const queryParts = normalizedQuery.split(/\s+/).filter(p => p.length > 0);

        if (queryParts.length === 0) return [];

        return this.getAllPersons().filter(person => {
            // Build searchable text from person data
            const searchText = normalizeText([
                person.firstName,
                person.lastName,
                // The surname after marriage is her name too (K1.4).
                person.marriedSurname ?? '',
                // Every spelling of this surname counts as this person's name:
                // someone searching "Fíšek" must find the great-grandfather they
                // entered as "Fyšek", or they decide he is missing and add him
                // twice. Written down once per tree, not per person.
                ...surnameForms(person.lastName, this.data).slice(1),
                ...(person.marriedSurname ? surnameForms(person.marriedSurname, this.data).slice(1) : []),
                // Plus anything that belongs to this person alone (alias, the
                // farm the family was known by).
                ...(person.nameVariants ?? []),
                person.birthDate?.split('-')[0] || '',  // birth year
                person.deathDate?.split('-')[0] || ''   // death year
            ].join(' '));

            // All query parts must match somewhere in searchText
            return queryParts.every(part => searchText.includes(part));
        });
    }

    // ==================== PERSON CRUD ====================

    createPerson(personData: NewPersonData, isPlaceholder = false): Person {
        this.beginMutation();
        const person: Person = {
            id: generatePersonId(),
            firstName: isPlaceholder ? '?' : personData.firstName,
            lastName: personData.lastName,
            gender: personData.gender,
            isPlaceholder,
            partnerships: [],
            parentIds: [],
            childIds: [],
            birthDate: personData.birthDate,
            birthPlace: personData.birthPlace,
            deathDate: personData.deathDate,
            deathPlace: personData.deathPlace
        };
        // Known to have died without a date (the "Deceased" box while adding).
        if (personData.isDeceased && !personData.deathDate) person.isDeceased = true;
        // The titles of the name and the surname after marriage; an empty one
        // means none, a placeholder has none.
        for (const key of ['titleBefore', 'titleAfter', 'marriedSurname'] as const) {
            const v = isPlaceholder ? undefined : personData[key]?.trim();
            if (v) person[key] = v;
        }
        // Which surname the person goes by: only with a married surname.
        if (person.marriedSurname && isPrimaryName(personData.primaryName)) person.primaryName = personData.primaryName;
        // When the person came into the tree (spec 084 §8); a placeholder gets it once it becomes a person.
        if (!isPlaceholder) person.addedAt = new Date().toISOString();

        this.data.persons[person.id] = person;
        this.commitMutation(strings.undo.addPerson(auditPersonName(person)));
        // Audit log
        if (isPlaceholder) {
            AuditLogManager.log(this.currentTreeId, 'person.create', strings.auditLog.createdPlaceholder(strings.gender[person.gender]));
        } else {
            AuditLogManager.log(this.currentTreeId, 'person.create', strings.auditLog.createdPerson(auditPersonName(person)));
        }
        // Invalidate cross-tree cache when person is created
        if (this.currentTreeId) {
            CrossTree.invalidateCacheForTree(this.currentTreeId);
        }
        return person;
    }

    /**
     * Add a whole family around an anchor person in ONE undo step (family
     * wizard). Empty members are skipped; a member with `existingId` links to
     * that person instead of creating a duplicate. Returns the number of NEW
     * persons created. All the inner mutations run inside a batch, so a single
     * Ctrl+Z reverts the entire family.
     */
    addFamily(spec: FamilyWizardSpec): number {
        const anchor = this.data.persons[spec.anchorId];
        if (this.isReadOnly() || !anchor) return 0;

        let created = 0;
        // Resolve a member to a person id: link existing, create new, or skip.
        const resolve = (m?: FamilyWizardMember): PersonId | null => {
            if (!m) return null;
            if (m.existingId && this.data.persons[m.existingId]) return m.existingId;
            if (!m.firstName.trim() && !m.lastName.trim()) return null;
            const p = this.createPerson({
                firstName: m.firstName.trim(),
                lastName: m.lastName.trim(),
                gender: m.gender,
                ...(m.birthDate ? { birthDate: m.birthDate } : {}),
                ...(m.birthPlace?.trim() ? { birthPlace: m.birthPlace.trim() } : {}),
            });
            created++;
            return p.id;
        };

        this.beginBatch();
        AuditLogManager.beginBatch();

        // A throw with batchActive left set would silently disable every later
        // begin/commitMutation (no undo entries, no saves) until reload — the
        // batch MUST close on every path.
        try {
            // The anchor keeps the parents it already has: a wizard parent is
            // either one of them (linked by existingId) or fills a FREE slot.
            // With both slots taken, a new parent is not even created — it
            // could only become a third parent (review V11).
            // (A "?" stand-in's slot is free: the parent entered takes its place.)
            let freeSlots = 2 - anchor.parentIds.filter(pid => !isPurePlaceholder(this.data, pid)).length;
            const resolveParent = (m?: FamilyWizardMember): PersonId | null => {
                if (!m) return null;
                if (m.existingId && anchor.parentIds.includes(m.existingId)) return m.existingId;
                if (freeSlots <= 0) return null;
                const id = resolve(m);
                if (!id) return null;
                if (!this.canAddParentChild(id, spec.anchorId)) return null;
                freeSlots--;
                return id;
            };
            const fatherId = resolveParent(spec.father);
            const motherId = resolveParent(spec.mother);
            for (const pid of [fatherId, motherId]) {
                if (pid) this.addParentChild(pid, spec.anchorId);
            }
            // Parents' partnership (so anchor + siblings share the same couple)
            // — only between the anchor's actual two parents, never between a
            // new parent and someone who is not the anchor's other parent.
            let parentUnion: PartnershipId | undefined;
            // One parent known: the anchor and the siblings entered with it share the unknown other one —
            // one family with a "?" (siblings in the wizard are children of the same parents).
            if (anchor.parentIds.length === 1 && !this.data.persons[anchor.parentIds[0]]?.isPlaceholder
                && !Object.values(this.data.partnerships).some(u => u.childIds.includes(spec.anchorId))) {
                const known = this.data.persons[anchor.parentIds[0]];
                const stand = this.createPerson({ firstName: '?', lastName: '', gender: oppositeGender(known.gender) }, true);
                const u = this.createPartnership(known.id, stand.id);
                if (u) {
                    this.addParentChild(stand.id, spec.anchorId, u.id);
                    this.addParentChild(known.id, spec.anchorId, u.id);
                }
            }
            const parents = [...anchor.parentIds];
            if (parents.length === 2) {
                const u = this.createPartnership(parents[0], parents[1]);
                parentUnion = u?.id;
                if (parentUnion) this.addParentChild(parents[0], spec.anchorId, parentUnion);
            }

            // Siblings share the anchor's parents.
            for (const s of spec.siblings) {
                const sid = resolve(s);
                if (!sid) continue;
                for (const pid of parents) {
                    this.addParentChild(pid, sid, parentUnion);
                }
            }

            // Partner + shared children.
            const partnerId = resolve(spec.partner);
            let coupleUnion: PartnershipId | undefined;
            if (partnerId) {
                const u = this.createPartnership(spec.anchorId, partnerId);
                coupleUnion = u?.id;
                if (u && spec.partner?.weddingDate) u.startDate = spec.partner.weddingDate;
            }
            for (const c of spec.children) {
                const cid = resolve(c);
                if (!cid) continue;
                this.addParentChild(spec.anchorId, cid, coupleUnion);
                if (partnerId) this.addParentChild(partnerId, cid, coupleUnion);
            }
        } finally {
            // A parent known alone, a child without its other parent: a family with a "?".
            this.ensureSingleParentFamilies();
            this.commitBatch(strings.undo.addFamily(auditPersonName(anchor)));
            AuditLogManager.endBatch(this.currentTreeId, 'person.create',
                strings.auditLog.addedFamily(auditPersonName(anchor), created));
        }
        if (this.currentTreeId) CrossTree.invalidateCacheForTree(this.currentTreeId);
        return created;
    }

    updatePerson(id: PersonId, updates: Partial<Person>): Person | null {
        const person = this.data.persons[id];
        if (!person) return null;

        this.beginMutation();
        // To tell a real edit from "Save without changes" (no undo step then).
        const personBefore = JSON.stringify(person);

        // Allow toggling isLocked even when person is locked
        if (updates.isLocked !== undefined) {
            person.isLocked = updates.isLocked || undefined;
            // If only isLocked changed, save and return early
            const otherKeys = Object.keys(updates).filter(k => k !== 'isLocked');
            if (otherKeys.length === 0) {
                this.commitMutation(strings.undo.editPerson(auditPersonName(person)));
                return person;
            }
        }

        // Block updates on locked persons (except isLocked which is handled
        // above). If isLocked WAS just changed alongside other fields, that
        // change must still be committed — the old early return left it in
        // memory only (never saved, no undo entry).
        if (this.isPersonLocked(id)) {
            if (updates.isLocked !== undefined) {
                this.commitMutation(strings.undo.editPerson(auditPersonName(person)));
            } else if (!this.batchActive) {
                this.pendingBefore = null;   // inside a batch the snapshot is the batch's
            }
            return person;
        }

        // Track changed fields with old→new values for audit log
        const changedFields: string[] = [];
        const diff = (label: string, oldVal: string | undefined, newVal: string | undefined) => {
            const o = oldVal || '–';
            const n = newVal || '–';
            changedFields.push(`${label}: ${o} → ${n}`);
        };
        if (updates.firstName !== undefined && updates.firstName !== person.firstName) diff(strings.labels.firstName, person.firstName, updates.firstName);
        if (updates.lastName !== undefined && updates.lastName !== person.lastName) diff(strings.labels.lastName, person.lastName, updates.lastName);
        if (updates.titleBefore !== undefined && (updates.titleBefore.trim() || undefined) !== person.titleBefore) diff(strings.labels.titleBefore, person.titleBefore, updates.titleBefore);
        if (updates.titleAfter !== undefined && (updates.titleAfter.trim() || undefined) !== person.titleAfter) diff(strings.labels.titleAfter, person.titleAfter, updates.titleAfter);
        if (updates.marriedSurname !== undefined && (updates.marriedSurname.trim() || undefined) !== person.marriedSurname) diff(strings.labels.marriedSurname, person.marriedSurname, updates.marriedSurname);
        // Which surname the person goes by: `primaryName` in the updates sets
        // it ('birth' / 'married'; present but undefined clears it), absent
        // keeps it; it goes whenever the married surname does.
        const marriedAfter = updates.marriedSurname !== undefined ? updates.marriedSurname.trim() || undefined : person.marriedSurname;
        const primaryAsked = 'primaryName' in updates ? (isPrimaryName(updates.primaryName) ? updates.primaryName : undefined) : person.primaryName;
        const primaryAfter = marriedAfter ? primaryAsked : undefined;
        if (primaryAfter !== person.primaryName) {
            const h = strings.auditLog;
            const word = (v: PrimaryName | undefined): string => v === 'birth' ? h.primaryBirth : v === 'married' ? h.primaryMarried : v === 'both' ? h.primaryBoth : h.primaryNone;
            changedFields.push(h.primaryName(word(person.primaryName), word(primaryAfter)));
        }
        if (updates.gender !== undefined && updates.gender !== person.gender) diff(strings.labels.gender, strings.gender[person.gender], strings.gender[updates.gender]);
        if (updates.birthDate !== undefined && (updates.birthDate || undefined) !== person.birthDate) diff(strings.labels.birthDate, person.birthDate, updates.birthDate);
        if (updates.birthPlace !== undefined && (updates.birthPlace || undefined) !== person.birthPlace) diff(strings.labels.birthPlace, person.birthPlace, updates.birthPlace);
        if (updates.deathDate !== undefined && (updates.deathDate || undefined) !== person.deathDate) diff(strings.labels.deathDate, person.deathDate, updates.deathDate);
        if (updates.deathPlace !== undefined && (updates.deathPlace || undefined) !== person.deathPlace) diff(strings.labels.deathPlace, person.deathPlace, updates.deathPlace);
        if (updates.birthAddress !== undefined && (updates.birthAddress.trim() || undefined) !== person.birthAddress) diff(strings.fields.address, person.birthAddress, updates.birthAddress);
        if (updates.deathCause !== undefined && (updates.deathCause.trim() || undefined) !== person.deathCause) diff(strings.fields.cause, person.deathCause, updates.deathCause);
        if (updates.deathAge !== undefined && (updates.deathAge.trim() || undefined) !== person.deathAge) diff(strings.fields.age, person.deathAge, updates.deathAge);
        if (updates.deathAddress !== undefined && (updates.deathAddress.trim() || undefined) !== person.deathAddress) diff(strings.fields.address, person.deathAddress, updates.deathAddress);
        if (updates.notes !== undefined && (updates.notes || undefined) !== person.notes) diff(strings.labels.notes, person.notes, updates.notes);
        if (updates.refn !== undefined && (updates.refn || undefined) !== person.refn) diff(strings.labels.refn, person.refn, updates.refn);
        if (updates.question !== undefined && (updates.question || undefined) !== person.question) diff(strings.labels.question, person.question, updates.question);

        const lastNameBefore = person.lastName ?? '';
        const firstNameBefore = person.firstName;
        const marriedBefore = person.marriedSurname?.trim() ?? '';
        const marriedFirstBefore = person.marriedFirstName?.trim() ?? '';
        if (updates.firstName !== undefined) person.firstName = updates.firstName;
        if (updates.lastName !== undefined) person.lastName = updates.lastName;
        // A placeholder that got a real name — first OR last — is a person now
        // (a surname alone is enough, like in the relation modal). A surname
        // the placeholder was created with (the "?" father of a new sibling)
        // does not count until it is actually edited.
        if (person.isPlaceholder && (updates.firstName !== undefined || updates.lastName !== undefined)) {
            const first = (person.firstName ?? '').trim();
            const last = (person.lastName ?? '').trim();
            if ((first && first !== '?') || (last && person.lastName !== lastNameBefore)) {
                person.isPlaceholder = false;
                if (first === '?') person.firstName = '';
                if (!person.addedAt) person.addedAt = new Date().toISOString();
            }
        }
        if (updates.gender !== undefined) person.gender = updates.gender;
        // The titles of the name ("Ing.", "ml.") and the surname after
        // marriage; an empty one means none.
        for (const key of ['titleBefore', 'titleAfter', 'marriedSurname'] as const) {
            const v = updates[key];
            if (v !== undefined) person[key] = v.trim() || undefined;
        }
        if (primaryAfter) person.primaryName = primaryAfter;
        else delete person.primaryName;
        // The married name's own given names go with its surname, and give way
        // to a given name edited here (the editor shows only that one).
        if (!person.marriedSurname || (updates.firstName !== undefined && updates.firstName !== firstNameBefore)) delete person.marriedFirstName;
        // The married-surname suggestion hidden in the editor (app-local, no
        // audit line: it is not a fact about the person).
        if (updates.dismissedMarriedSuggestion !== undefined) {
            person.dismissedMarriedSuggestion = updates.dismissedMarriedSuggestion.trim() || undefined;
        }

        // Extended info
        if (updates.birthDate !== undefined) person.birthDate = updates.birthDate || undefined;
        if (updates.birthPlace !== undefined) person.birthPlace = updates.birthPlace || undefined;
        if (updates.deathDate !== undefined) person.deathDate = updates.deathDate || undefined;
        if (updates.deathPlace !== undefined) person.deathPlace = updates.deathPlace || undefined;
        // What the register adds to the birth and the death (GEDCOM ADDR, CAUS, AGE).
        for (const key of ['birthAddress', 'deathCause', 'deathAge', 'deathAddress'] as const) {
            const v = updates[key];
            if (v !== undefined) person[key] = v.trim() || undefined;
        }
        if (updates.notes !== undefined) person.notes = updates.notes || undefined;
        if (updates.refn !== undefined) {
            // The number's issuer (GEDCOM REFN > TYPE) describes the number it
            // came with; a number typed over it is no longer theirs.
            if ((updates.refn || undefined) !== person.refn) delete person.refnType;
            person.refn = updates.refn || undefined;
        }
        if (updates.question !== undefined) person.question = updates.question || undefined;
        // The contact (spec 134 K0.10): the addresses as typed, each once; none = no contact.
        if (updates.emails !== undefined) {
            const emails = cleanEmails(updates.emails);
            const was = person.emails ?? [];
            if ((emails ?? []).join('\n') !== was.join('\n')) diff(strings.labels.emails, was.join(', '), (emails ?? []).join(', '));
            person.emails = emails;
        }
        // Empty list means none — do not keep an empty array around.
        if (updates.nameVariants !== undefined) {
            const kept = updates.nameVariants.map(v => v.trim()).filter(Boolean);
            person.nameVariants = kept.length > 0 ? kept : undefined;
        }
        // The kinds of the forms (spec 178 K11): given with the forms, or kept for the forms still there.
        if (updates.nameFormKinds !== undefined || updates.nameVariants !== undefined) {
            const kinds = tidyNameFormKinds(person.nameVariants, 'nameFormKinds' in updates ? updates.nameFormKinds : person.nameFormKinds);
            if (kinds) person.nameFormKinds = kinds;
            else delete person.nameFormKinds;
        }
        // A married surname changed for another one (an earlier marriage's
        // name made the current one, spec 010 K4.2) keeps the one it replaces
        // as another spelling of the name: nothing the research has is lost.
        // The one chosen leaves the spellings: the field holds it now.
        const marriedNow = person.marriedSurname?.trim() ?? '';
        if (marriedNow && surnameKey(marriedBefore) !== surnameKey(marriedNow)) {
            // Given names of the married name went with the one replaced.
            if (marriedBefore) delete person.marriedFirstName;
            const key = (v: string): string => v.replace(/\s+/g, ' ').trim().normalize('NFC').toLocaleLowerCase();
            const chosen = key(`${person.marriedFirstName?.trim() || person.firstName || ''} ${marriedNow}`);
            let variants = (person.nameVariants ?? []).filter(v => key(v) !== chosen);
            const spelled = `${marriedFirstBefore || firstNameBefore || ''} ${marriedBefore}`.replace(/\s+/g, ' ').trim();
            if (marriedBefore && !variants.some(v => key(v) === key(spelled))) variants = [...variants, spelled];
            person.nameVariants = variants.length > 0 ? variants : undefined;
            const kinds = tidyNameFormKinds(person.nameVariants, person.nameFormKinds);
            if (kinds) person.nameFormKinds = kinds;
            else delete person.nameFormKinds;
        }
        // The research's status of the married name belongs to the value its file
        // gave (066 K6.3): that name written otherwise here (its surname, or the
        // given names it is written with), or taken away, ends it, as a change of
        // a value ends its confirmation.
        if (person.marriedNameStatus) {
            const marriedName = (first: string | undefined, surname: string): string => `${first ?? ''}\u001f${surname}`;
            const was = marriedName(marriedFirstBefore || firstNameBefore, marriedBefore);
            const now = marriedName(person.marriedFirstName?.trim() || person.firstName, marriedNow);
            if (!marriedNow || now !== was) delete person.marriedNameStatus;
        }
        // The narrative: an empty text means there is none.
        if ('story' in updates) {
            person.story = updates.story?.text.trim() ? updates.story : undefined;
        }
        // isDeceased is tri-state (true / false / undefined); apply verbatim when provided.
        if ('isDeceased' in updates) person.isDeceased = updates.isDeceased;
        if ('photo' in updates) {
            const photo = updates.photo || undefined;
            // The date from the file belongs to the picture it came with, and
            // so does the original it was cut from (spec 107): a new or
            // removed portrait drops it unless it comes with its own.
            if (photo !== person.photo) {
                delete person.photoDate;
                delete person.photoCropHeld;
                if (!('photoSource' in updates)) delete person.photoSource;
            }
            person.photo = photo;
            if (!photo) delete person.photoSource;
        }
        if ('photoSource' in updates) {
            // A crop made (or taken off) here replaces the one held without its original (spec 168 U3).
            delete person.photoCropHeld;
            // The original of the portrait from the crop editor: only a
            // well-formed one beside a portrait (a load drops one whose
            // attachment or union photo is gone, see cleanPortraitSources).
            if (person.photo && isPortraitSourceShape(updates.photoSource)) person.photoSource = structuredClone(updates.photoSource);
            else delete person.photoSource;
        }

        if (JSON.stringify(person) === personBefore) {
            if (!this.batchActive) this.pendingBefore = null;   // nothing changed — no undo step, no toast (inside a batch the snapshot is the batch's)
            return person;
        }
        this.commitMutation(strings.undo.editPerson(auditPersonName(person)));
        // Audit log
        if (changedFields.length > 0) {
            AuditLogManager.log(this.currentTreeId, 'person.update', strings.auditLog.updatedPerson(auditPersonName(person), changedFields.join(', ')));
        }
        // Invalidate cross-tree cache when person is updated
        if (this.currentTreeId) {
            CrossTree.invalidateCacheForTree(this.currentTreeId);
        }
        return person;
    }

    // ==================== LIFE EVENTS ====================

    /**
     * Add a life event to a person. birth/death are represented by first-class
     * fields and are rejected here. Returns the created event, or null.
     */
    addLifeEvent(personId: PersonId, event: Omit<LifeEvent, 'id'>): LifeEvent | null {
        const person = this.data.persons[personId];
        if (!person) return null;
        if (this.isPersonLocked(personId)) return null;
        if (event.type === 'birth' || event.type === 'death') return null;
        if (event.type === 'custom' && !event.customLabel?.trim()) return null;

        this.beginMutation();
        const newEvent: LifeEvent = { ...event, id: generateLifeEventId() };
        if (!person.events) person.events = [];
        person.events.push(newEvent);
        this.commitMutation(strings.undo.addEvent(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'event.add', strings.auditLog.addedEvent(auditPersonName(person)));
        return newEvent;
    }

    /**
     * Change a person's event. A shared event (spec 085 §4, "edit from
     * anywhere") takes the common fields given (type, date, place, house,
     * note, sources, citations) into every copy and the rest (age, role,
     * participants…) into this copy alone, as one undo step; refused when a
     * copy's person is locked or the type cannot be shared.
     */
    updateLifeEvent(personId: PersonId, eventId: string, updates: Partial<Omit<LifeEvent, 'id'>>): boolean {
        const person = this.data.persons[personId];
        if (!person?.events) return false;
        if (this.isPersonLocked(personId)) return false;
        const ev = person.events.find(e => e.id === eventId);
        if (!ev) return false;
        const nextType = updates.type ?? ev.type;
        if (nextType === 'birth' || nextType === 'death') return false;
        const nextLabel = updates.customLabel ?? ev.customLabel;
        if (nextType === 'custom' && !nextLabel?.trim()) return false;
        const others = ev.shareId ? shareCopiesOf(this.data, ev.shareId).filter(c => c.event !== ev) : [];
        if (others.length > 0) {
            if (!eventIsShareable(nextType)) return false;
            if (others.some(c => this.isPersonLocked(c.personId))) return false;
        }

        this.beginMutation();
        if (others.length > 0) {
            const common: SharedEventCommon = {};
            for (const f of SHARED_EVENT_COMMON_FIELDS) {
                if (f in updates) (common as Record<string, unknown>)[f] = updates[f];
            }
            for (const c of others) {
                applyEventFields(c.event, common);
                cleanCitationMain(c.event, ['sourceIds']);
            }
        }
        Object.assign(ev, updates);
        // An explicit undefined means "field emptied" — drop the key, or the
        // old value would survive the save (Object.assign never removes keys).
        dropUndefinedKeys(ev);
        // A main citation of a source no longer cited goes.
        cleanCitationMain(ev, ['sourceIds']);
        // An empty participants array means "all participants removed" — drop the
        // property so exported JSON stays clean (Object.assign would keep []).
        if (Array.isArray(updates.participants) && updates.participants.length === 0) {
            delete ev.participants;
        }
        this.commitMutation(strings.undo.editEvent(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(auditPersonName(person)));
        return true;
    }

    removeLifeEvent(personId: PersonId, eventId: string): boolean {
        const person = this.data.persons[personId];
        if (!person?.events) return false;
        if (this.isPersonLocked(personId)) return false;
        const gone = person.events.find(e => e.id === eventId);
        if (!gone) return false;

        this.beginMutation();
        person.events = person.events.filter(e => e.id !== eventId);
        if (person.events.length === 0) delete person.events;
        // The last other copy of a shared event is an ordinary event again (spec 085 §3).
        if (gone.shareId) tidyShares(this.data, [gone.shareId]);
        this.commitMutation(strings.undo.removeEvent(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'event.remove', strings.auditLog.removedEvent(auditPersonName(person)));
        return true;
    }

    // ==================== SHARED EVENTS (spec 085) ====================

    private sharedIndexCache: { data: StromData; revision: number; index: SharedEventIndex } | null = null;

    /**
     * The index of shared events and linked participants of the open tree
     * (src/shared-events.ts), built once per state of the data: when the
     * tree is read or changed, never per drawing.
     */
    getSharedEventIndex(): SharedEventIndex {
        const c = this.sharedIndexCache;
        if (c && c.data === this.data && c.revision === this.revision) return c.index;
        const index = buildSharedEventIndex(this.data);
        this.sharedIndexCache = { data: this.data, revision: this.revision, index };
        return index;
    }

    private nameIndexCache: { data: StromData; revision: number; index: PersonNameIndex } | null = null;

    /** The tree's persons by their folded names (src/participant-match.ts), built once per state of the data. */
    getPersonNameIndex(): PersonNameIndex {
        const c = this.nameIndexCache;
        if (c && c.data === this.data && c.revision === this.revision) return c.index;
        const index = buildPersonNameIndex(this.data);
        this.nameIndexCache = { data: this.data, revision: this.revision, index };
        return index;
    }

    /** A new share id no event of the open tree carries (`[A-Za-z0-9]{8}`, opaque). */
    newShareId(): string {
        return newShareIdFor(this.data);
    }

    /**
     * Add a new event to a person's life shared at once with others (spec 085
     * §1): the event and every copy saveSharedEvent makes of it in ONE undo
     * step, or nothing at all when that edit is refused (no ordinary event is
     * left behind).
     */
    addSharedEvent(personId: PersonId, event: Omit<LifeEvent, 'id'>, edit: SharedEventEdit): { event: LifeEvent; result: SharedEventSaveResult } | null {
        const person = this.data.persons[personId];
        if (!person || this.isReadOnly() || this.isPersonLocked(personId)) return null;
        this.beginBatch();
        const newEvent: LifeEvent = { ...event, id: generateLifeEventId() };
        let result: SharedEventSaveResult | null = null;
        try {
            // Into the life without a step of its own: saveSharedEvent records
            // the one step (from the batch's state before the event) or nothing.
            (person.events ??= []).push(newEvent);
            result = this.saveSharedEvent(personId, newEvent.id, edit);
        } finally {
            if (!result) {
                person.events = (person.events ?? []).filter(e => e !== newEvent);
                if (person.events.length === 0) delete person.events;
            }
            this.commitBatch(null, false);
        }
        if (!result) return null;
        AuditLogManager.log(this.currentTreeId, 'event.add', strings.auditLog.addedEvent(auditPersonName(person)));
        return { event: newEvent, result };
    }

    /** A person's events shared with others (type, year, the other persons): the delete confirmation lists them. */
    personSharedEvents(personId: PersonId): PersonSharedEvent[] {
        return personSharedEvents(this.data, this.getSharedEventIndex(), personId);
    }

    /** The copies an event stands for: every copy of its share, else itself. */
    private eventCopies(personId: PersonId, eventId: string): { personId: PersonId; event: LifeEvent }[] | null {
        const ev = this.data.persons[personId]?.events?.find(e => e.id === eventId);
        if (!ev) return null;
        return ev.shareId ? shareCopiesOf(this.data, ev.shareId) : [{ personId, event: ev }];
    }

    /** Take copies out of the persons' events (by identity). */
    private dropEventCopies(copies: readonly { personId: PersonId; event: LifeEvent }[]): void {
        for (const c of copies) {
            const person = this.data.persons[c.personId];
            if (!person?.events) continue;
            person.events = person.events.filter(e => e !== c.event);
            if (person.events.length === 0) delete person.events;
        }
    }

    /**
     * Save an event edited with the persons it is shared with (spec 085 §1,
     * §3), as ONE undo step. `common` goes to every copy kept (only the
     * fields given: a field another copy has otherwise is not overwritten
     * unless given); `own` to each person's copy (age, role…). Each person of
     * `add` gets a new copy (a new event id, no research status, no origin:
     * entered by hand) with the common fields as the edited copy has them;
     * the copy of each person of `remove` is deleted; the copy of each person
     * of `separate` loses the share and keeps its values from before this
     * edit. A person of `add` who has the same event of their own already
     * (ownSameEvent, spec 085 K1.6 a) gets no new copy: that record joins
     * the share with its own common fields (a difference stays until Unify,
     * only a house written at some records alone reaches the others) and the
     * values `own` gives written to it (an empty one keeps the record's). An event not shared yet gets a new share id when a person is
     * added; a share left with one copy is gone (an ordinary event).
     *
     * Refused (null): no such event, a birth or death, a custom event without
     * a label, a type that cannot be shared for two copies or more, a locked
     * person among those it would change.
     */
    saveSharedEvent(viewerPersonId: PersonId, eventId: string, edit: SharedEventEdit): SharedEventSaveResult | null {
        const viewer = this.data.persons[viewerPersonId];
        const group = this.eventCopies(viewerPersonId, eventId);
        if (!viewer || !group) return null;
        const viewerCopy = group.find(c => c.personId === viewerPersonId && c.event.id === eventId)!;
        const removeSet = new Set(edit.remove ?? []);
        const separateSet = new Set((edit.separate ?? []).filter(pid => !removeSet.has(pid)));
        const removed = group.filter(c => removeSet.has(c.personId));
        const separated = group.filter(c => separateSet.has(c.personId));
        const kept = group.filter(c => !removeSet.has(c.personId) && !separateSet.has(c.personId));
        const inGroup = new Set(group.map(c => c.personId));
        const added: PersonId[] = [];
        for (const pid of edit.add ?? []) {
            if (!this.data.persons[pid] || inGroup.has(pid) || removeSet.has(pid) || added.includes(pid)) continue;
            added.push(pid);
        }

        const nextType = edit.common.type ?? viewerCopy.event.type;
        if (nextType === 'birth' || nextType === 'death') return null;
        const nextLabel = 'customLabel' in edit.common ? edit.common.customLabel : viewerCopy.event.customLabel;
        if (nextType === 'custom' && !nextLabel?.trim()) return null;
        if (kept.length + added.length >= 2 && !eventIsShareable(nextType)) return null;
        const touched = new Set<PersonId>([...group.map(c => c.personId), ...added]);
        for (const pid of touched) if (this.isPersonLocked(pid)) return null;

        this.beginMutation();
        this.dropEventCopies(removed);
        for (const c of separated) {
            delete c.event.shareId;
            delete c.event.shareRole;
        }
        for (const c of kept) {
            applyEventFields(c.event, edit.common);
            const own = edit.own?.get(c.personId);
            if (own) applyEventFields(c.event, own);
        }
        const base = kept.find(c => c === viewerCopy) ?? kept[0];
        const common = base ? commonFieldsOf(base.event) : { ...commonFieldsOf(viewerCopy.event), ...edit.common };
        const final: { personId: PersonId; event: LifeEvent }[] = [...kept];
        const attached: PersonId[] = [];
        const sameAs: SameEventFields = { ...common, type: nextType };
        for (const pid of added) {
            const person = this.data.persons[pid];
            const own = edit.own?.get(pid);
            // K1.6 a: the same event already in their life joins (its common
            // fields stay as they are: a difference is for Unify), no new copy;
            // its own fields (age, role…) stay unless the edit gives a value.
            const same = ownSameEvent(person, sameAs);
            if (same) {
                if (own) applyEventFields(same, Object.fromEntries(Object.entries(own).filter(([, v]) => v !== undefined)));
                final.push({ personId: pid, event: same });
                attached.push(pid);
                continue;
            }
            const event: LifeEvent = { id: generateLifeEventId(), type: nextType };
            applyEventFields(event, common);
            if (own) applyEventFields(event, own);
            (person.events ??= []).push(event);
            final.push({ personId: pid, event });
        }
        // A house written at some of the joined records only reaches the others (as a person merge does).
        if (attached.length > 0) fillSameEventAddress(final.map(c => c.event));
        let shareId: string | null = null;
        if (final.length >= 2) {
            shareId = viewerCopy.event.shareId ?? final.find(c => c.event.shareId)?.event.shareId ?? newShareIdFor(this.data);
            for (const c of final) c.event.shareId = shareId;
        } else {
            for (const c of final) {
                delete c.event.shareId;
                delete c.event.shareRole;
            }
        }
        this.commitMutation(strings.undo.editEvent(auditPersonName(viewer)));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(auditPersonName(viewer)));
        const personIds: PersonId[] = [];
        for (const c of final) if (!personIds.includes(c.personId)) personIds.push(c.personId);
        return { shareId, personIds, attached };
    }

    /**
     * Join an event recorded separately at several persons (Data quality,
     * spec 085 K1.6 b): the group of findSeparateSameEvents with this key, as
     * the tree has it now, becomes one shared event — its records get one
     * share id (the share there already, else a new one), each keeping its
     * age and own fields; common fields that differ stay for Unify, only a
     * house written at some records alone reaches the others. One undo step
     * (saveSharedEvent). Null: no such group now, or the save was refused (a
     * locked person).
     */
    joinSeparateSameEvent(key: string): SharedEventSaveResult | null {
        const group = findSeparateSameEvents(this.data).find(g => g.key === key);
        if (!group) return null;
        return this.saveSharedEvent(group.target.personId, group.target.event.id, {
            common: {}, add: group.records.map(r => r.personId),
        });
    }

    /**
     * Take a person's copy out of its shared event (spec 085 §3 "Separate"):
     * it stays the person's ordinary event, with `ownEdits` (the editor's
     * unsaved changes) written to it alone. A share left with one copy is
     * gone. One undo step; false when there is no such event or the person
     * is locked.
     */
    separateFromShared(personId: PersonId, eventId: string, ownEdits?: Partial<Omit<LifeEvent, 'id' | 'shareId'>>): boolean {
        const person = this.data.persons[personId];
        const ev = person?.events?.find(e => e.id === eventId);
        if (!person || !ev || this.isPersonLocked(personId)) return false;
        const nextType = ownEdits?.type ?? ev.type;
        if (nextType === 'birth' || nextType === 'death') return false;
        const nextLabel = ownEdits && 'customLabel' in ownEdits ? ownEdits.customLabel : ev.customLabel;
        if (nextType === 'custom' && !nextLabel?.trim()) return false;
        const shareId = ev.shareId;
        this.beginMutation();
        delete ev.shareId;
        delete ev.shareRole;
        if (ownEdits) applyEventFields(ev, ownEdits);
        if (shareId) tidyShares(this.data, [shareId]);
        this.commitMutation(strings.undo.editEvent(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(auditPersonName(person)));
        return true;
    }

    /**
     * Delete a person's copy of a shared event (spec 085 §3 "Remove"); the
     * other copies stay as they are, a share left with one copy is gone.
     * One undo step.
     */
    removeFromShared(personId: PersonId, eventId: string): boolean {
        const person = this.data.persons[personId];
        const ev = person?.events?.find(e => e.id === eventId);
        if (!person || !ev || this.isPersonLocked(personId)) return false;
        const shareId = ev.shareId;
        this.beginMutation();
        this.dropEventCopies([{ personId, event: ev }]);
        if (shareId) tidyShares(this.data, [shareId]);
        this.commitMutation(strings.undo.removeEvent(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'event.remove', strings.auditLog.removedEvent(auditPersonName(person)));
        return true;
    }

    /** Delete every copy of a shared event (spec 085 §3 "Delete for all"); one undo step, the number of copies deleted. */
    deleteSharedForAll(shareId: string): number {
        const copies = shareCopiesOf(this.data, shareId);
        if (copies.length === 0 || copies.some(c => this.isPersonLocked(c.personId))) return 0;
        const first = this.data.persons[copies[0].personId];
        this.beginMutation();
        this.dropEventCopies(copies);
        this.commitMutation(strings.undo.removeEvent(auditPersonName(first)));
        AuditLogManager.log(this.currentTreeId, 'event.remove', strings.auditLog.removedEvent(auditPersonName(first)));
        return copies.length;
    }

    /**
     * Make the copies of a shared event the same again (spec 085 §4
     * "Unify"): `values` (the common fields chosen) are written to every
     * copy. One undo step; the number of copies, 0 when refused.
     */
    unifySharedCopies(shareId: string, values: SharedEventCommon): number {
        const copies = shareCopiesOf(this.data, shareId);
        if (copies.length === 0 || copies.some(c => this.isPersonLocked(c.personId))) return 0;
        if (values.type !== undefined && (values.type === 'birth' || values.type === 'death' || !eventIsShareable(values.type))) return 0;
        const first = this.data.persons[copies[0].personId];
        this.beginMutation();
        for (const c of copies) {
            applyEventFields(c.event, values);
            cleanCitationMain(c.event, ['sourceIds']);
        }
        this.commitMutation(strings.undo.editEvent(auditPersonName(first)));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(auditPersonName(first)));
        return copies.length;
    }

    /**
     * Take the copies of these persons out of a shared event (spec 085 §4
     * "Separate copies"): each stays its person's ordinary event as it is;
     * a share left with one copy is gone. One undo step; the number of
     * copies separated.
     */
    separateCopies(shareId: string, personIds: readonly PersonId[]): number {
        const ids = new Set(personIds);
        const copies = shareCopiesOf(this.data, shareId).filter(c => ids.has(c.personId));
        if (copies.length === 0 || copies.some(c => this.isPersonLocked(c.personId))) return 0;
        const first = this.data.persons[copies[0].personId];
        this.beginMutation();
        for (const c of copies) {
            delete c.event.shareId;
            delete c.event.shareRole;
        }
        tidyShares(this.data, [shareId]);
        this.commitMutation(strings.undo.editEvent(auditPersonName(first)));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(auditPersonName(first)));
        return copies.length;
    }

    /**
     * Write one common field of a person's event (a Table cell, a quick
     * edit): to every copy when it is shared, else to that event alone. One
     * undo step; the number of copies written, 0 when refused (a type that
     * cannot be shared for a shared event, a custom event without a label…).
     */
    updateSharedCommonField<F extends SharedEventCommonField>(personId: PersonId, eventId: string, field: F, value: LifeEvent[F] | undefined): number {
        const person = this.data.persons[personId];
        const copies = this.eventCopies(personId, eventId);
        if (!person || !copies) return 0;
        if (copies.some(c => this.isPersonLocked(c.personId))) return 0;
        const ev = copies.find(c => c.personId === personId && c.event.id === eventId)!.event;
        const nextType = field === 'type' ? value as LifeEvent['type'] | undefined : ev.type;
        if (!nextType || nextType === 'birth' || nextType === 'death') return 0;
        if (copies.length >= 2 && !eventIsShareable(nextType)) return 0;
        const nextLabel = field === 'customLabel' ? value as string | undefined : ev.customLabel;
        if (nextType === 'custom' && !nextLabel?.trim()) return 0;
        this.beginMutation();
        for (const c of copies) {
            applyEventFields(c.event, { [field]: value } as SharedEventCommon);
            cleanCitationMain(c.event, ['sourceIds']);
        }
        this.commitMutation(strings.undo.editEvent(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(auditPersonName(person)));
        return copies.length;
    }

    // ==================== FACT CONFIRMATION (spec 065) ====================

    /** The person or couple a fact belongs to, with its name for the undo label and the audit log. */
    private confirmTarget(target: FactTarget): { holder: FactHolder; name: string; locked: boolean } | null {
        if ('personId' in target) {
            const person = this.data.persons[target.personId];
            if (!person) return null;
            return { holder: person, name: auditPersonName(person), locked: this.isPersonLocked(target.personId) };
        }
        const ps = this.data.partnerships[target.partnershipId];
        if (!ps) return null;
        const name = `${auditPersonName(this.data.persons[ps.person1Id])} & ${auditPersonName(this.data.persons[ps.person2Id])}`;
        return { holder: ps, name, locked: this.isTreeLocked() };
    }

    /**
     * "Verified from the scan": a person confirms a fact by hand. It holds
     * while the fact keeps its current value (a later change ends it). Only a
     * fact with a value; false when nothing changed (already confirmed so).
     */
    confirmFact(target: FactTarget, fact: string, at: string = localIsoDay()): boolean {
        const t = this.confirmTarget(target);
        if (!t || t.locked || !/^\d{4}-\d{2}-\d{2}$/.test(at)) return false;
        if (!factsOf(t.holder).includes(fact)) return false;
        const value = factValueSignature(t.holder, fact);
        if (!value) return false;
        const now = factConfirmation(t.holder, fact);
        if (now && now.at === at && now.value === value) return false;

        this.beginMutation();
        (t.holder.confirmed ??= {})[fact] = { at, value };
        this.commitMutation(strings.undo.confirmFact(t.name));
        AuditLogManager.log(this.currentTreeId, 'fact.confirm', strings.auditLog.confirmedFact(t.name));
        return true;
    }

    /**
     * "Take back" the confirmation of a fact: a hand confirmation of the app
     * (also one no longer valid) goes; else the research's confirmation, while
     * valid (its value unchanged here), is taken back here
     * (FactConfirmation.withdrawn), so the fact goes to the research without
     * it. False when there is nothing to take back.
     */
    unconfirmFact(target: FactTarget, fact: string): boolean {
        const t = this.confirmTarget(target);
        if (!t || t.locked) return false;
        const own = t.holder.confirmed?.[fact];
        const ownLive = !!own && !own.withdrawn;
        const research = researchConfirmation(t.holder, fact);
        const takeBackResearch = !ownLive && !!research && !researchConfirmationWithdrawn(t.holder, fact);
        if (!ownLive && !takeBackResearch) return false;

        this.beginMutation();
        if (takeBackResearch) (t.holder.confirmed ??= {})[fact] = { at: research!, withdrawn: true };
        else delete t.holder.confirmed![fact];
        if (t.holder.confirmed && Object.keys(t.holder.confirmed).length === 0) delete t.holder.confirmed;
        this.commitMutation(strings.undo.unconfirmFact(t.name));
        AuditLogManager.log(this.currentTreeId, 'fact.unconfirm', strings.auditLog.unconfirmedFact(t.name));
        return true;
    }

    // ==================== SOURCES / CITATIONS ====================

    /** Add a source to the per-tree catalog. Title is required. Returns it or null. */
    addSource(source: Omit<Source, 'id'>): Source | null {
        if (this.isTreeLocked()) return null;
        if (!source.title?.trim()) return null;

        this.beginMutation();
        const newSource: Source = { ...source, id: generateSourceId() };
        if (!this.data.sources) this.data.sources = {};
        this.data.sources[newSource.id] = newSource;
        this.commitMutation(strings.undo.addSource(newSource.title));
        AuditLogManager.log(this.currentTreeId, 'source.add', strings.auditLog.addedSource(newSource.title));
        return newSource;
    }

    updateSource(sourceId: string, updates: Partial<Omit<Source, 'id'>>): boolean {
        const src = this.data.sources?.[sourceId];
        if (!src) return false;
        if (this.isTreeLocked()) return false;
        if (updates.title !== undefined && !updates.title.trim()) return false;

        this.beginMutation();
        // An image changed by hand is no longer the one the research found from its scans.
        if ('image' in updates && (updates.image ?? '').trim() !== (src.image ?? '').trim()) updates = { ...updates, imageDerived: undefined };
        Object.assign(src, updates);
        // Explicit undefined = field emptied (see updateLifeEvent).
        dropUndefinedKeys(src);
        this.commitMutation(strings.undo.editSource(src.title));
        AuditLogManager.log(this.currentTreeId, 'source.update', strings.auditLog.updatedSource(src.title));
        return true;
    }

    /**
     * Split the older locations of several sources into their fields (spec 075 §5):
     * each source replaced by its new form (same id), ONE undo step marked as the
     * split (its dialog offers to undo it while it is the last step), no Undo toast
     * of its own (the split's toast has one). Returns the undo step's mark, or null
     * when nothing changed.
     */
    splitSourcePlaces(next: readonly Source[]): UndoMark | null {
        if (this.isTreeLocked() || this.isReadOnly()) return null;
        const sources = this.data.sources;
        const changed = next.filter(s => sources?.[s.id]);
        if (!sources || changed.length === 0) return null;
        this.beginMutation();
        for (const s of changed) sources[s.id] = { ...s };
        const mark: UndoMark = { kind: 'sourcesSplit', at: Date.now(), count: changed.length };
        this.commitMutation(strings.undo.splitSources(changed.length), true, mark);
        AuditLogManager.log(this.currentTreeId, 'source.update', strings.auditLog.splitSources(changed.length));
        return mark;
    }

    /** Remove a source and cascade-delete every citation of it (persons + events). */
    removeSource(sourceId: string): boolean {
        const src = this.data.sources?.[sourceId];
        if (!src) return false;
        if (this.isTreeLocked()) return false;

        this.beginMutation();
        delete this.data.sources![sourceId];
        if (Object.keys(this.data.sources!).length === 0) delete this.data.sources;
        // A file that was the source's document stays where else it is (a person's attachment).
        dropMediaPlaces(this.data, place => 'sourceId' in place && place.sourceId === sourceId);
        for (const person of Object.values(this.data.persons)) {
            for (const field of PERSON_CITATION_FIELDS) {
                const ids = person[field];
                if (!ids) continue;
                const kept = ids.filter(id => id !== sourceId);
                if (kept.length > 0) person[field] = kept;
                else delete person[field];
            }
            cleanCitationQuay(person, PERSON_CITATION_FIELDS);
            for (const ev of person.events ?? []) {
                if (ev.sourceIds) {
                    ev.sourceIds = ev.sourceIds.filter(id => id !== sourceId);
                    if (ev.sourceIds.length === 0) delete ev.sourceIds;
                }
                cleanCitationQuay(ev, ['sourceIds']);
            }
            rewriteStorySources(person.story, ids => ids.filter(id => id !== sourceId));
        }
        for (const partnership of Object.values(this.data.partnerships)) {
            for (const field of PARTNERSHIP_CITATION_FIELDS) {
                const kept = partnership[field]?.filter(id => id !== sourceId);
                if (kept?.length) partnership[field] = kept;
                else delete partnership[field];
            }
            cleanCitationQuay(partnership, PARTNERSHIP_CITATION_FIELDS);
            for (const holder of partnership.events ?? []) {
                if (!holder.sourceIds) continue;
                holder.sourceIds = holder.sourceIds.filter(id => id !== sourceId);
                if (holder.sourceIds.length === 0) delete holder.sourceIds;
                cleanCitationQuay(holder, ['sourceIds']);
            }
            rewriteStorySources(partnership.story, ids => ids.filter(id => id !== sourceId));
        }
        this.commitMutation(strings.undo.removeSource(src.title));
        AuditLogManager.log(this.currentTreeId, 'source.remove', strings.auditLog.removedSource(src.title));
        return true;
    }

    /** How many persons + events currently cite a source. */
    /**
     * Every place citing `sourceId`, in tree order: person citations, then
     * their events, then partnerships. Feeds the source viewer's "Supports" list.
     */
    listSourceCitations(sourceId: string): SourceCitationRef[] {
        const out: SourceCitationRef[] = [];
        for (const person of Object.values(this.data.persons)) {
            if (person.sourceIds?.includes(sourceId)) out.push({ kind: 'person', personId: person.id });
            if (person.birthSourceIds?.includes(sourceId)) out.push({ kind: 'person', personId: person.id, fact: 'birth' });
            if (person.deathSourceIds?.includes(sourceId)) out.push({ kind: 'person', personId: person.id, fact: 'death' });
            for (const ev of person.events ?? []) {
                if (ev.sourceIds?.includes(sourceId)) out.push({ kind: 'event', personId: person.id, eventId: ev.id });
            }
        }
        for (const partnership of Object.values(this.data.partnerships)) {
            if (partnership.sourceIds?.includes(sourceId)) {
                out.push({ kind: 'partnership', partnershipId: partnership.id });
            }
            if (partnership.divorceSourceIds?.includes(sourceId)) {
                out.push({ kind: 'partnership', partnershipId: partnership.id, fact: 'divorce' });
            }
            for (const ev of partnership.events ?? []) {
                if (ev.sourceIds?.includes(sourceId)) {
                    out.push({ kind: 'coupleEvent', partnershipId: partnership.id, eventId: ev.id });
                }
            }
        }
        return out;
    }

    /** Citations per source id, counted in one pass (lists of many sources). */
    sourceCitationCounts(): Map<string, number> {
        const counts = new Map<string, number>();
        const add = (ids: string[] | undefined) => {
            for (const id of new Set(ids ?? [])) counts.set(id, (counts.get(id) ?? 0) + 1);
        };
        for (const person of Object.values(this.data.persons)) {
            for (const field of PERSON_CITATION_FIELDS) add(person[field]);
            for (const ev of person.events ?? []) add(ev.sourceIds);
            add(storySourceIds(person.story));
        }
        for (const partnership of Object.values(this.data.partnerships)) {
            for (const field of PARTNERSHIP_CITATION_FIELDS) add(partnership[field]);
            for (const ev of partnership.events ?? []) add(ev.sourceIds);
            add(storySourceIds(partnership.story));
        }
        return counts;
    }

    countSourceCitations(sourceId: string): number {
        let count = 0;
        for (const person of Object.values(this.data.persons)) {
            for (const field of PERSON_CITATION_FIELDS) if (person[field]?.includes(sourceId)) count++;
            for (const ev of person.events ?? []) {
                if (ev.sourceIds?.includes(sourceId)) count++;
            }
            if (storySourceIds(person.story).includes(sourceId)) count++;
        }
        for (const partnership of Object.values(this.data.partnerships)) {
            for (const field of PARTNERSHIP_CITATION_FIELDS) if (partnership[field]?.includes(sourceId)) count++;
            for (const ev of partnership.events ?? []) {
                if (ev.sourceIds?.includes(sourceId)) count++;
            }
            if (storySourceIds(partnership.story).includes(sourceId)) count++;
        }
        return count;
    }

    /** Add a citation of `sourceId` on a person (or on their birth / death). */
    citePerson(personId: PersonId, sourceId: string, fact?: CitedFact): boolean {
        const person = this.data.persons[personId];
        if (!person || !this.data.sources?.[sourceId]) return false;
        if (this.isPersonLocked(personId)) return false;
        const field = personCitationField(fact);
        if (person[field]?.includes(sourceId)) return false;

        this.beginMutation();
        person[field] = [...(person[field] ?? []), sourceId];
        this.commitMutation(strings.undo.cite(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'source.cite', strings.auditLog.citedSource(auditPersonName(person)));
        return true;
    }

    /** Remove a citation of `sourceId` from a person (or from their birth / death). */
    uncitePerson(personId: PersonId, sourceId: string, fact?: CitedFact, toast?: MutationToast): boolean {
        const person = this.data.persons[personId];
        const field = personCitationField(fact);
        if (!person?.[field]?.includes(sourceId)) return false;
        if (this.isPersonLocked(personId)) return false;

        this.beginMutation();
        const kept = person[field]!.filter(id => id !== sourceId);
        if (kept.length > 0) person[field] = kept;
        else delete person[field];
        // The citation's own QUAY and its being the main one go with it.
        cleanCitationQuay(person, PERSON_CITATION_FIELDS);
        this.commitMutation(strings.undo.uncite(auditPersonName(person)), false, undefined, toast);
        AuditLogManager.log(this.currentTreeId, 'source.uncite', strings.auditLog.uncitedSource(auditPersonName(person)));
        return true;
    }

    /** Add a citation of `sourceId` on a partnership (marriage record etc.), or on its divorce. */
    citePartnership(partnershipId: PartnershipId, sourceId: string, fact?: 'divorce'): boolean {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership || !this.data.sources?.[sourceId]) return false;
        if (this.isTreeLocked()) return false;
        const field = fact === 'divorce' ? 'divorceSourceIds' : 'sourceIds';
        if (partnership[field]?.includes(sourceId)) return false;

        this.beginMutation();
        partnership[field] = [...(partnership[field] ?? []), sourceId];
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.cite(names));
        AuditLogManager.log(this.currentTreeId, 'source.cite', strings.auditLog.citedSource(names));
        return true;
    }

    /** Remove a citation of `sourceId` from a partnership (or from its divorce). */
    uncitePartnership(partnershipId: PartnershipId, sourceId: string, fact?: 'divorce', toast?: MutationToast): boolean {
        const partnership = this.data.partnerships[partnershipId];
        const field = fact === 'divorce' ? 'divorceSourceIds' : 'sourceIds';
        if (!partnership?.[field]?.includes(sourceId)) return false;
        if (this.isTreeLocked()) return false;

        this.beginMutation();
        const kept = partnership[field]!.filter(id => id !== sourceId);
        if (kept.length > 0) partnership[field] = kept;
        else delete partnership[field];
        cleanCitationQuay(partnership, PARTNERSHIP_CITATION_FIELDS);
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.uncite(names), false, undefined, toast);
        AuditLogManager.log(this.currentTreeId, 'source.uncite', strings.auditLog.uncitedSource(names));
        return true;
    }

    /**
     * The main citation of a fact (spec 095, data v21): the source id the
     * fact's list marks as its main citation, if it is still cited there.
     * Undefined for a person's own citations (no fact) or none marked.
     */
    citationMainAt(ref: CitationRef): string | undefined {
        const info = citationFact(this.data, ref);
        return info?.isFact ? citationMainOf(info.holder as CitationHolder & Partial<Record<string, string[]>>, info.field) : undefined;
    }

    /**
     * Mark a fact's citation of `sourceId` as its main citation, or (null)
     * take the mark away: one undo step. A fact has at most one main citation
     * (a new one replaces the old); the stored order of the citations is not
     * changed. A shared event's main citation is common to its copies (a
     * locked person's copy is left as it is, as citeEvent). False when
     * nothing changed or it is refused (a locked person or tree, a source not
     * cited there, a person's own citations).
     */
    setCitationMain(ref: CitationRef, sourceId: string | null, toast?: MutationToast): boolean {
        const info = citationFact(this.data, ref);
        if (!info?.isFact) return false;
        if (sourceId !== null && !info.sourceIds.includes(sourceId)) return false;
        const now = citationMainOf(info.holder as CitationHolder & Partial<Record<string, string[]>>, info.field);
        if ((now ?? null) === sourceId) return false;
        if ('personId' in ref ? this.isPersonLocked(ref.personId) : this.isTreeLocked()) return false;

        this.beginMutation();
        const holders: CitationHolder[] = [info.holder];
        if ('personId' in ref && ref.eventId) {
            for (const c of this.eventCopies(ref.personId, ref.eventId) ?? []) {
                if (c.event === info.event || this.isPersonLocked(c.personId)) continue;
                if (sourceId !== null && !c.event.sourceIds?.includes(sourceId)) continue;
                holders.push(c.event);
            }
        }
        for (const h of holders) putCitationMain(h, info.field, sourceId);
        const name = info.person ? auditPersonName(info.person) : this.partnershipNames(info.partnership!);
        const fact = info.label ?? (info.word ? strings.events.typesOf[info.word] : '');
        this.commitMutation(sourceId !== null ? strings.undo.citeMain(fact, name) : strings.undo.citeMainClear(fact, name), false, undefined, toast);
        return true;
    }

    /**
     * Add a witness to a wedding. Registers name two of them at every marriage
     * and they are the same kind of lead as a godparent — usually neighbours or
     * relatives who are not (yet) in the tree, hence the free-text name.
     */
    addPartnershipParticipant(partnershipId: PartnershipId, participant: {
        name?: string; personId?: PersonId; role?: ParticipantRole; note?: string;
    }): boolean {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership) return false;
        if (this.isTreeLocked()) return false;
        const name = participant.name?.trim();
        if (!name && !participant.personId) return false;

        this.beginMutation();
        (partnership.participants ??= []).push({
            id: generateParticipantId(),
            role: participant.role ?? 'witness',
            ...(participant.personId ? { personId: participant.personId } : {}),
            ...(name ? { name } : {}),
            ...(participant.note ? { note: participant.note } : {}),
        });
        const p1 = auditPersonName(this.data.persons[partnership.person1Id]);
        const p2 = auditPersonName(this.data.persons[partnership.person2Id]);
        this.commitMutation(strings.undo.editPartnership(p1, p2));
        AuditLogManager.log(this.currentTreeId, 'partnership.update',
            strings.auditLog.updatedPartnership(p1, p2));
        return true;
    }

    /**
     * Replace a wedding's witnesses with `participants` (the witnesses editor
     * saves its rows at once, like an event's godparents). A row with neither
     * a name nor a link is dropped; nothing changes when the list is the same.
     */
    setPartnershipParticipants(partnershipId: PartnershipId, participants: EventParticipant[]): boolean {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership) return false;
        if (this.isTreeLocked()) return false;
        const next = participants
            .filter(p => p.personId || p.name?.trim())
            .map(p => ({
                id: p.id || generateParticipantId(),
                role: p.role,
                ...(p.personId ? { personId: p.personId } : {}),
                ...(p.name?.trim() ? { name: p.name.trim() } : {}),
                ...(p.note?.trim() ? { note: p.note.trim() } : {}),
                ...(!p.personId && p.linkRejected?.length ? { linkRejected: [...p.linkRejected] } : {}),
            }));
        if (JSON.stringify(next) === JSON.stringify(partnership.participants ?? [])) return false;

        this.beginMutation();
        if (next.length > 0) partnership.participants = next;
        else delete partnership.participants;
        const p1 = auditPersonName(this.data.persons[partnership.person1Id]);
        const p2 = auditPersonName(this.data.persons[partnership.person2Id]);
        this.commitMutation(strings.undo.editPartnership(p1, p2));
        AuditLogManager.log(this.currentTreeId, 'partnership.update',
            strings.auditLog.updatedPartnership(p1, p2));
        return true;
    }

    /**
     * The copies of one participant recorded by name (spec 085 §6): at a
     * person's event (every copy of a shared event, matched by the
     * participant's id, else by its role and name), at a couple's event or
     * among a wedding's witnesses. Null when the event or its holder cannot
     * be changed (a locked person, a locked tree).
     */
    private namedParticipantCopies(ref: ParticipantRef): { parts: EventParticipant[]; undo: string } | null {
        if (ref.ownerPersonId) {
            const person = this.data.persons[ref.ownerPersonId];
            const ev = person?.events?.find(e => e.id === ref.eventId);
            const part = ev?.participants?.find(p => p.id === ref.participantId);
            if (!person || !ev || !part || this.isPersonLocked(person.id)) return null;
            const parts = [part];
            if (ev.shareId) {
                const same = (p: EventParticipant): boolean => p.id === part.id
                    || (!p.personId && p.role === part.role && foldName(p.name ?? '') === foldName(part.name ?? ''));
                for (const c of shareCopiesOf(this.data, ev.shareId)) {
                    if (c.event === ev) continue;
                    if (this.isPersonLocked(c.personId)) return null;
                    const other = c.event.participants?.find(same);
                    if (other) parts.push(other);
                }
            }
            return { parts, undo: strings.undo.editEvent(auditPersonName(person)) };
        }
        const union = ref.partnershipId ? this.data.partnerships[ref.partnershipId] : undefined;
        if (!union || this.isTreeLocked()) return null;
        const list = ref.eventId === MARRIAGE_EVENT_ID ? union.participants : union.events?.find(e => e.id === ref.eventId)?.participants;
        const part = list?.find(p => p.id === ref.participantId);
        if (!part) return null;
        return { parts: [part], undo: ref.eventId === MARRIAGE_EVENT_ID
            ? strings.undo.editPartnership(auditPersonName(this.data.persons[union.person1Id]), auditPersonName(this.data.persons[union.person2Id]))
            : strings.undo.editEvent(this.partnershipNames(union)) };
    }

    /**
     * Link a participant recorded by name to a person of the tree (spec 085
     * §6, K1.4): the name as written stays beside the link. One undo step.
     */
    linkNamedParticipant(ref: ParticipantRef, personId: PersonId): boolean {
        if (!this.data.persons[personId]) return false;
        const found = this.namedParticipantCopies(ref);
        if (!found || found.parts.every(p => p.personId)) return false;
        this.beginMutation();
        for (const part of found.parts) {
            if (part.personId) continue;
            part.personId = personId;
            delete part.linkRejected;
        }
        this.commitMutation(found.undo);
        return true;
    }

    /**
     * "Not this person" / "None of them" (spec 085 §6): the participant
     * recorded by name is not these persons, and they are not offered again.
     */
    rejectNamedParticipant(ref: ParticipantRef, personIds: readonly PersonId[]): boolean {
        const found = this.namedParticipantCopies(ref);
        if (!found || personIds.length === 0) return false;
        const add = (part: EventParticipant): boolean => {
            const next = [...new Set([...(part.linkRejected ?? []), ...personIds])];
            return next.length !== (part.linkRejected?.length ?? 0);
        };
        if (!found.parts.some(p => !p.personId && add(p))) return false;
        this.beginMutation();
        for (const part of found.parts) {
            if (part.personId) continue;
            part.linkRejected = [...new Set([...(part.linkRejected ?? []), ...personIds])];
        }
        this.commitMutation(found.undo);
        return true;
    }

    /** Remove a wedding witness. */
    removePartnershipParticipant(partnershipId: PartnershipId, participantId: string): boolean {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership?.participants?.some(p => p.id === participantId)) return false;
        if (this.isTreeLocked()) return false;

        this.beginMutation();
        partnership.participants = partnership.participants.filter(p => p.id !== participantId);
        if (partnership.participants.length === 0) delete partnership.participants;
        this.commitMutation(strings.undo.editPartnership(
            auditPersonName(this.data.persons[partnership.person1Id]),
            auditPersonName(this.data.persons[partnership.person2Id])));
        return true;
    }

    /** "Jan Novák & Marie Nováková" — for undo/audit labels. */
    private partnershipNames(partnership: Partnership): string {
        return [partnership.person1Id, partnership.person2Id]
            .map(id => this.data.persons[id])
            .filter((p): p is Person => !!p)
            .map(p => auditPersonName(p))
            .join(' & ');
    }

    /**
     * Add a citation of `sourceId` on a person's life event. Sources are
     * common to a shared event (spec 085): every copy of its share gets the
     * citation (a locked person's copy is left as it is).
     */
    citeEvent(personId: PersonId, eventId: string, sourceId: string): boolean {
        const person = this.data.persons[personId];
        const ev = person?.events?.find(e => e.id === eventId);
        if (!person || !ev || !this.data.sources?.[sourceId]) return false;
        if (this.isPersonLocked(personId)) return false;
        if (ev.sourceIds?.includes(sourceId)) return false;

        this.beginMutation();
        for (const c of this.eventCopies(personId, eventId) ?? [{ personId, event: ev }]) {
            if (c.event !== ev && this.isPersonLocked(c.personId)) continue;
            if (c.event.sourceIds?.includes(sourceId)) continue;
            (c.event.sourceIds ??= []).push(sourceId);
        }
        this.commitMutation(strings.undo.cite(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'source.cite', strings.auditLog.citedSource(auditPersonName(person)));
        return true;
    }

    /** Remove a citation of `sourceId` from a person's life event (from every copy of a shared one, as citeEvent). */
    unciteEvent(personId: PersonId, eventId: string, sourceId: string, toast?: MutationToast): boolean {
        const person = this.data.persons[personId];
        const ev = person?.events?.find(e => e.id === eventId);
        if (!person || !ev?.sourceIds?.includes(sourceId)) return false;
        if (this.isPersonLocked(personId)) return false;

        this.beginMutation();
        for (const c of this.eventCopies(personId, eventId) ?? [{ personId, event: ev }]) {
            if (c.event !== ev && this.isPersonLocked(c.personId)) continue;
            if (!c.event.sourceIds?.includes(sourceId)) continue;
            c.event.sourceIds = c.event.sourceIds.filter(id => id !== sourceId);
            if (c.event.sourceIds.length === 0) delete c.event.sourceIds;
            cleanCitationQuay(c.event, ['sourceIds']);
        }
        this.commitMutation(strings.undo.uncite(auditPersonName(person)), false, undefined, toast);
        AuditLogManager.log(this.currentTreeId, 'source.uncite', strings.auditLog.uncitedSource(auditPersonName(person)));
        return true;
    }

    /**
     * The persons whose copy of a person's event loses the citation of
     * `sourceId` when unciteEvent removes it (a shared event: every copy
     * citing it that is not locked; 0 when nothing would be removed).
     */
    unciteEventReach(personId: PersonId, eventId: string, sourceId: string): number {
        const ev = this.data.persons[personId]?.events?.find(e => e.id === eventId);
        if (!ev?.sourceIds?.includes(sourceId)) return 0;
        const persons = new Set<PersonId>();
        for (const c of this.eventCopies(personId, eventId) ?? [{ personId, event: ev }]) {
            if (c.event !== ev && this.isPersonLocked(c.personId)) continue;
            if (c.event.sourceIds?.includes(sourceId)) persons.add(c.personId);
        }
        return persons.size;
    }

    /**
     * Set the quality (QUAY 0–3, undefined: none given) of the citation of
     * `sourceId` on a person's life event. Citations are common to a shared
     * event (spec 085): every copy citing the source gets the same quality,
     * in one undo step (a locked person's copy is left as it is, as citeEvent).
     */
    setEventCitationQuality(personId: PersonId, eventId: string, sourceId: string, quay: number | undefined): boolean {
        const person = this.data.persons[personId];
        const ev = person?.events?.find(e => e.id === eventId);
        if (!person || !ev?.sourceIds?.includes(sourceId)) return false;
        if (this.isPersonLocked(personId)) return false;
        if (quay !== undefined && !(Number.isInteger(quay) && quay >= 0 && quay <= 3)) return false;

        this.beginMutation();
        for (const c of this.eventCopies(personId, eventId) ?? [{ personId, event: ev }]) {
            if (c.event !== ev && this.isPersonLocked(c.personId)) continue;
            if (!c.event.sourceIds?.includes(sourceId)) continue;
            setCitationQuality(c.event, 'sourceIds', sourceId, quay, this.data.sources);
        }
        this.commitMutation(strings.undo.cite(auditPersonName(person)));
        return true;
    }

    // ==================== COUPLE EVENTS ====================

    /** A couple's event by id. */
    getCoupleEvent(partnershipId: PartnershipId, eventId: string): CoupleEvent | null {
        return this.data.partnerships[partnershipId]?.events?.find(e => e.id === eventId) ?? null;
    }

    /** Add an event to a couple (banns, a census…). A custom one needs its label. */
    addCoupleEvent(partnershipId: PartnershipId, event: Omit<CoupleEvent, 'id'>): CoupleEvent | null {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership || this.isTreeLocked()) return null;
        if (!isCoupleEventType(event.type)) return null;
        if (event.type === 'custom' && !event.customLabel?.trim()) return null;

        this.beginMutation();
        const created: CoupleEvent = { ...event, id: generateLifeEventId() };
        dropUndefinedKeys(created);
        (partnership.events ??= []).push(created);
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.addEvent(names));
        AuditLogManager.log(this.currentTreeId, 'event.add', strings.auditLog.addedEvent(names));
        return created;
    }

    /** Change a couple's event. An explicit undefined empties a field; an empty list of people or ages drops it. */
    updateCoupleEvent(partnershipId: PartnershipId, eventId: string, updates: Partial<Omit<CoupleEvent, 'id'>>): boolean {
        const partnership = this.data.partnerships[partnershipId];
        const ev = partnership?.events?.find(e => e.id === eventId);
        if (!partnership || !ev || this.isTreeLocked()) return false;
        const nextType = updates.type ?? ev.type;
        if (!isCoupleEventType(nextType)) return false;
        if (nextType === 'custom' && !(updates.customLabel ?? ev.customLabel)?.trim()) return false;

        this.beginMutation();
        Object.assign(ev, updates);
        dropUndefinedKeys(ev);
        cleanCitationMain(ev, ['sourceIds']);
        if (ev.participants?.length === 0) delete ev.participants;
        if (ev.ages && Object.keys(ev.ages).length === 0) delete ev.ages;
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.editEvent(names));
        AuditLogManager.log(this.currentTreeId, 'event.update', strings.auditLog.updatedEvent(names));
        return true;
    }

    removeCoupleEvent(partnershipId: PartnershipId, eventId: string): boolean {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership?.events?.some(e => e.id === eventId) || this.isTreeLocked()) return false;

        this.beginMutation();
        partnership.events = partnership.events.filter(e => e.id !== eventId);
        if (partnership.events.length === 0) delete partnership.events;
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.removeEvent(names));
        AuditLogManager.log(this.currentTreeId, 'event.remove', strings.auditLog.removedEvent(names));
        return true;
    }

    /** Cite a source on a couple's event (the banns entry, a census sheet). */
    citeCoupleEvent(partnershipId: PartnershipId, eventId: string, sourceId: string): boolean {
        const partnership = this.data.partnerships[partnershipId];
        const ev = partnership?.events?.find(e => e.id === eventId);
        if (!partnership || !ev || !this.data.sources?.[sourceId] || this.isTreeLocked()) return false;
        if (ev.sourceIds?.includes(sourceId)) return false;

        this.beginMutation();
        (ev.sourceIds ??= []).push(sourceId);
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.cite(names));
        AuditLogManager.log(this.currentTreeId, 'source.cite', strings.auditLog.citedSource(names));
        return true;
    }

    unciteCoupleEvent(partnershipId: PartnershipId, eventId: string, sourceId: string, toast?: MutationToast): boolean {
        const partnership = this.data.partnerships[partnershipId];
        const ev = partnership?.events?.find(e => e.id === eventId);
        if (!partnership || !ev?.sourceIds?.includes(sourceId) || this.isTreeLocked()) return false;

        this.beginMutation();
        ev.sourceIds = ev.sourceIds.filter(id => id !== sourceId);
        if (ev.sourceIds.length === 0) delete ev.sourceIds;
        cleanCitationQuay(ev, ['sourceIds']);
        const names = this.partnershipNames(partnership);
        this.commitMutation(strings.undo.uncite(names), false, undefined, toast);
        AuditLogManager.log(this.currentTreeId, 'source.uncite', strings.auditLog.uncitedSource(names));
        return true;
    }

    // ==================== ATTACHMENTS ====================

    /**
     * Attach a document to a person: a new file record with the person's
     * place (and the source's, `sourceId`: the person's scan of that source).
     * Returns the created record, or null.
     */
    addAttachment(personId: PersonId, attachment: Omit<Attachment, 'id' | 'places'> & { places?: MediaPlace[] }, sourceId?: string): Attachment | null {
        const person = this.data.persons[personId];
        if (!person) return null;
        if (this.isPersonLocked(personId)) return null;

        this.beginMutation();
        const places: MediaPlace[] = [{ personId }];
        if (sourceId && this.data.sources?.[sourceId]) places.push({ sourceId });
        const newAttachment: Attachment = { ...attachment, id: generateAttachmentId(), places, addedAt: attachment.addedAt ?? new Date().toISOString() };
        putMedia(this.data, newAttachment);
        this.commitMutation(strings.undo.addAttachment(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'attachment.add', strings.auditLog.addedAttachment(auditPersonName(person)));
        return newAttachment;
    }

    /**
     * Take a document off a person: their places go, with the source's place
     * it came with when the person was its only one; a file left nowhere goes
     * from the tree (as an attachment did before data v24).
     */
    removeAttachment(personId: PersonId, attachmentId: string): boolean {
        const person = this.data.persons[personId];
        const att = findMedia(this.data, attachmentId);
        if (!person || !att?.places.some(p => placePersonId(p) === personId)) return false;
        if (this.isPersonLocked(personId)) return false;

        this.beginMutation();
        const othersHold = att.places.some(p => (placePersonId(p) !== undefined && placePersonId(p) !== personId) || 'partnershipId' in p);
        const gone = dropMediaPlaces(this.data, (place, a) => a.id === attachmentId
            && (placePersonId(place) === personId || (!othersHold && 'sourceId' in place)));
        if (gone.includes(attachmentId)) {
            // Excerpts cut from this page keep their image; they just can no
            // longer be re-cropped.
            unlinkExcerptsFromAttachment(this.data, attachmentId);
        }
        // The portrait cut from it stays, without its original (spec 107 §4d).
        if (person.photoSource?.attachmentId === attachmentId) delete person.photoSource;
        if (gone.includes(attachmentId)) unlinkPortraitFromAttachment(this.data, attachmentId);
        this.commitMutation(strings.undo.removeAttachment(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'attachment.remove', strings.auditLog.removedAttachment(auditPersonName(person)));
        return true;
    }

    updateAttachmentNote(personId: PersonId, attachmentId: string, note: string): boolean {
        const person = this.data.persons[personId];
        const att = findMedia(this.data, attachmentId);
        if (!person || !att?.places.some(p => placePersonId(p) === personId)) return false;
        if (this.isPersonLocked(personId)) return false;

        this.beginMutation();
        if (note.trim()) att.note = note.trim();
        else delete att.note;
        this.commitMutation(strings.undo.editAttachment(auditPersonName(person)));
        AuditLogManager.log(this.currentTreeId, 'attachment.update', strings.auditLog.updatedAttachment(auditPersonName(person)));
        return true;
    }

    // ==================== FILES OF THE TREE (data v24, spec 102 §0) ====================

    /** A file of the tree by its id (also one taken out of it). */
    getMedia(id: string): Attachment | undefined {
        return findMedia(this.data, id);
    }

    /** The files at exactly this place, in their order. */
    mediaOf(place: MediaPlace): Attachment[] {
        return mediaOf(this.data, place);
    }

    /** The person's files: those with any place of theirs (themselves, a fact, an event), in their order. */
    personMedia(personId: PersonId): Attachment[] {
        return personMedia(this.data, personId);
    }

    /** Every person a file is with may be changed (a file of no person: the tree). */
    private mediaEditable(att: Attachment, opts: LockCheck = {}): boolean {
        if (this.isTreeLocked(opts)) return false;
        return att.places.every(p => { const pid = placePersonId(p); return !pid || !this.isPersonLocked(pid, opts); });
    }

    /** Change a file's detail as one undo step. */
    private editMedia(id: string, label: (name: string) => string, change: (att: Attachment) => boolean): boolean {
        const att = findMedia(this.data, id);
        if (!att || !this.mediaEditable(att)) return false;
        const before = JSON.stringify(att);
        const probe = cloneTreeData(att);
        if (!change(probe) || JSON.stringify(probe) === before) return false;
        this.beginMutation();
        change(att);
        const name = att.title || att.name;
        this.commitMutation(label(name));
        AuditLogManager.log(this.currentTreeId, 'attachment.update', label(name));
        return true;
    }

    /** A file's title ('' = none, its name stands for it); `by` the agent's (spec 102 §13). */
    setMediaTitle(id: string, title: string, by: MediaBy = 'user'): boolean {
        const text = title.trim();
        return this.editMedia(id, strings.undo.mediaTitle, att => {
            if (text) att.title = text; else delete att.title;
            if (text && by === 'agent') att.titleBy = 'agent'; else delete att.titleBy;
            return true;
        });
    }

    /**
     * The frames of people and houses on a file of the tree (spec 188 §0.3), the
     * whole list at once, as one undo step: only valid frames are kept (each id
     * once, inside the picture, no research ids), an empty list removes the key.
     * Refused (false) when the tree is read-only or viewed, or a person of the
     * file is locked (canEditMedia); false also when nothing changes.
     */
    setMediaRegions(attachmentId: string, regions: readonly PhotoRegion[], opts: { toast?: MutationToast } = {}): boolean {
        if (this.isReadOnly() || this.isBrowse() || !this.canEditMedia(attachmentId)) return false;
        const clean = sanitizePhotoRegions(regions) as PhotoRegion[];
        return this.runBatch(null, () => this.editMedia(attachmentId, strings.undo.regions, att => {
            if (clean.length) att.regions = clean; else delete att.regions;
            return true;
        }), opts.toast);
    }

    /** A file's kind (undefined = none). */
    setMediaKind(id: string, kind: MaterialKind | undefined, by: MediaBy = 'user'): boolean {
        return this.editMedia(id, strings.undo.mediaKind, att => {
            if (kind) att.kind = kind; else delete att.kind;
            if (kind && by === 'agent') att.kindBy = 'agent'; else delete att.kindBy;
            return true;
        });
    }

    /**
     * The file's title, kind, date and note may be changed here (not read-only,
     * every person of it unlocked). `exceptFollow`: as if the tree did not
     * follow a live research — Link to… is offered then (1123).
     */
    canEditMedia(id: string, opts: LockCheck = {}): boolean {
        const att = findMedia(this.data, id);
        return !!att && !this.isReadOnly() && this.mediaEditable(att, opts);
    }

    /**
     * A file's title, kind, date and note at once (spec 102 §2: the viewer's
     * and the Attachment dialog's Save) as one undo step. A field left out
     * stays; '' / null clears it.
     */
    setMediaDetails(id: string, details: { title?: string; kind?: MaterialKind | null; date?: string; note?: string }): boolean {
        if (this.isReadOnly()) return false;
        return this.editMedia(id, strings.undo.mediaDetails, att => {
            if (details.title !== undefined) {
                const text = details.title.trim();
                if (text !== (att.title ?? '')) delete att.titleBy;
                if (text) att.title = text; else delete att.title;
            }
            if (details.kind !== undefined) {
                if ((details.kind ?? undefined) !== att.kind) delete att.kindBy;
                if (details.kind) att.kind = details.kind; else delete att.kind;
            }
            if (details.date !== undefined) {
                const text = details.date.trim();
                if (text !== (att.date ?? '')) delete att.dateBy;
                if (text) att.date = text; else delete att.date;
            }
            if (details.note !== undefined) {
                const text = details.note.trim();
                if (text) att.note = text; else delete att.note;
            }
            return true;
        });
    }

    /**
     * Title, kind or date of many files at once (spec 102 §8: Title… / Kind… /
     * Date… for a selection) as one undo step. Files that cannot change here
     * (locked person, missing) are left out; returns the ids changed.
     */
    setMediaDetailsMany(changes: readonly { id: string; details: { title?: string; kind?: MaterialKind | null; date?: string } }[]): string[] {
        if (this.isReadOnly()) return [];
        const apply = (att: Attachment, d: { title?: string; kind?: MaterialKind | null; date?: string }): void => {
            if (d.title !== undefined) {
                const text = d.title.trim();
                if (text !== (att.title ?? '')) delete att.titleBy;
                if (text) att.title = text; else delete att.title;
            }
            if (d.kind !== undefined) {
                if ((d.kind ?? undefined) !== att.kind) delete att.kindBy;
                if (d.kind) att.kind = d.kind; else delete att.kind;
            }
            if (d.date !== undefined) {
                const text = d.date.trim();
                if (text !== (att.date ?? '')) delete att.dateBy;
                if (text) att.date = text; else delete att.date;
            }
        };
        const todo: { att: Attachment; details: { title?: string; kind?: MaterialKind | null; date?: string } }[] = [];
        for (const c of changes) {
            const att = findMedia(this.data, c.id);
            if (!att || !this.mediaEditable(att)) continue;
            const probe = cloneTreeData(att);
            apply(probe, c.details);
            if (JSON.stringify(probe) !== JSON.stringify(att)) todo.push({ att, details: c.details });
        }
        if (!todo.length) return [];
        this.beginMutation();
        for (const t of todo) apply(t.att, t.details);
        const label = todo.length === 1 ? strings.undo.mediaDetails(todo[0].att.title || todo[0].att.name) : strings.undo.mediaDetailsN(todo.length);
        this.commitMutation(label);
        AuditLogManager.log(this.currentTreeId, 'attachment.update', label);
        return todo.map(t => t.att.id);
    }

    /** A file's date as written (GEDCOM-like text; '' = none). */
    setMediaDate(id: string, date: string, by: MediaBy = 'user'): boolean {
        const text = date.trim();
        return this.editMedia(id, strings.undo.mediaDate, att => {
            if (text) att.date = text; else delete att.date;
            if (text && by === 'agent') att.dateBy = 'agent'; else delete att.dateBy;
            return true;
        });
    }

    /**
     * A file of the tree that is the same file (spec 102 §12h): the same
     * original (SHA-256), else the same copy; only one with a place in the tree.
     */
    sameFileMedia(file: { original?: { sha256: string } | null; dataUrl?: string; originalOnly?: boolean }): Attachment | undefined {
        const sha = file.original?.sha256?.toLowerCase();
        const url = !file.originalOnly && file.dataUrl ? file.dataUrl : '';
        if (!sha && !url) return undefined;
        // The tree's copy may be a pooled image's reference by now (spec 135): the same picture by the image catalog.
        return treeMedia(this.data).find(a => (sha ? a.original?.sha256?.toLowerCase() === sha : !a.originalOnly && sameImageByCatalog(a.dataUrl, url)));
    }

    /** Put a file at one more place (a person, a fact, an event, a couple, a source that is in the tree). */
    addMediaPlace(id: string, place: MediaPlace): boolean {
        const att = findMedia(this.data, id);
        if (!att || mediaAt(att, place) || !this.placeExists(place)) return false;
        const pid = placePersonId(place);
        if (!this.mediaEditable(att) || (pid && this.isPersonLocked(pid))) return false;
        this.beginMutation();
        att.places.push(place);
        const name = att.title || att.name;
        this.commitMutation(strings.undo.mediaPlaceAdd(name));
        AuditLogManager.log(this.currentTreeId, 'attachment.update', strings.undo.mediaPlaceAdd(name));
        return true;
    }

    /**
     * Link files to places as one undo step (spec 102 §4 "Link to…"): a file
     * of the tree (`id`) gets the places it does not have yet; material
     * outside the tree (`record`) becomes a file of the tree with them, the
     * archive's original named in `record.original`. A file taken out of the
     * tree comes back with the new places only. Returns the ids of the files
     * that changed (none: nothing was written). `toast`: the Undo toast's sentence.
     */
    linkMedia(files: Array<{ id: string } | { record: Omit<Attachment, 'id' | 'places'> }>, places: MediaPlace[], opts: { toast?: string } = {}): string[] {
        if (this.isReadOnly()) return [];
        const targets = places.filter(p => this.placeExists(p) && !(placePersonId(p) && this.isPersonLocked(placePersonId(p)!)));
        if (!targets.length) return [];
        const plan: Array<{ att?: Attachment; record?: Omit<Attachment, 'id' | 'places'>; add: MediaPlace[] }> = [];
        for (const f of files) {
            if ('id' in f) {
                const att = findMedia(this.data, f.id);
                if (!att || !this.mediaEditable(att)) continue;
                const add = targets.filter(p => !mediaAt(att, p));
                if (add.length) plan.push({ att, add });
            } else {
                plan.push({ record: f.record, add: [...targets] });
            }
        }
        if (!plan.length) return [];
        this.beginMutation();
        const changed: string[] = [];
        for (const step of plan) {
            if (step.att) {
                if (step.att.removed) delete step.att.removed;
                step.att.places.push(...step.add.map(p => ({ ...p })));
                changed.push(step.att.id);
            } else if (step.record) {
                const att: Attachment = { ...step.record, id: generateAttachmentId(), places: step.add.map(p => ({ ...p })), addedAt: step.record.addedAt ?? new Date().toISOString() };
                putMedia(this.data, att);
                changed.push(att.id);
            }
        }
        const first = findMedia(this.data, changed[0]);
        const name = changed.length === 1 && first ? (first.title || first.name) : String(changed.length);
        this.commitMutation(strings.undo.mediaPlaceAdd(name), false, undefined, opts.toast ? { text: opts.toast } : undefined);
        AuditLogManager.log(this.currentTreeId, 'attachment.update', strings.undo.mediaPlaceAdd(name));
        return changed;
    }

    /**
     * Take a file off one place. Its last place: the file goes from the tree
     * (a tree without an archive, spec 102 §9) unless `keep`, which takes it
     * out as removeMedia does. `toast`: the Undo toast's sentence (§3's ×).
     */
    removeMediaPlace(id: string, place: MediaPlace, opts: { keep?: boolean; toast?: string } = {}): boolean {
        const att = findMedia(this.data, id);
        if (!att || !mediaAt(att, place) || !this.mediaEditable(att)) return false;
        this.beginMutation();
        const key = mediaPlaceKey(place);
        const last = att.places.length === 1;
        if (last && opts.keep) att.removed = { at: new Date().toISOString(), places: [...att.places] };
        const gone = dropMediaPlaces(this.data, (p, a) => a.id === id && mediaPlaceKey(p) === key);
        const pid = placePersonId(place);
        const person = pid ? this.data.persons[pid] : undefined;
        if (person?.photoSource?.attachmentId === id && !att.places.some(p => placePersonId(p) === pid)) delete person.photoSource;
        if (gone.includes(id)) this.forgetMediaLinks(id);
        const name = att.title || att.name;
        this.commitMutation(strings.undo.mediaPlaceRemove(name), false, undefined, opts.toast ? { text: opts.toast } : undefined);
        AuditLogManager.log(this.currentTreeId, 'attachment.remove', strings.undo.mediaPlaceRemove(name));
        return true;
    }

    /**
     * Take a file out of the tree (spec 102 §9): with `keep` (a tree with an
     * archive) the record stays with the places it had for "Restore"
     * (`removed`); without it the record goes (O1). One undo step.
     */
    removeMedia(id: string, opts: { keep?: boolean; reason?: 'unrelated' | 'duplicate'; toast?: string } = {}): boolean {
        const att = findMedia(this.data, id);
        if (!att || (!att.places.length && opts.keep) || !this.mediaEditable(att)) return false;
        this.beginMutation();
        if (opts.keep) {
            att.removed = { at: new Date().toISOString(), ...(opts.reason ? { reason: opts.reason } : {}), places: [...att.places] };
            att.places = [];
            for (const person of Object.values(this.data.persons)) {
                if (person.photoSource?.attachmentId === id) delete person.photoSource;
            }
        } else {
            deleteMedia(this.data, [id]);
            this.forgetMediaLinks(id);
        }
        const name = att.title || att.name;
        this.commitMutation(strings.undo.mediaRemove(name), false, undefined, opts.toast ? { text: opts.toast } : undefined);
        AuditLogManager.log(this.currentTreeId, 'attachment.remove', strings.undo.mediaRemove(name));
        return true;
    }

    /**
     * Take several files out of the tree in one undo step (spec 102 §8, the
     * selection's Remove from the tree…): as removeMedia for each — `keep`
     * says which stay taken out (kept by an archive), the rest go. Files that
     * cannot change here are skipped. Returns the ids taken out.
     */
    removeMediaMany(ids: readonly string[], opts: { keep?: boolean | ((id: string) => boolean); reason?: 'unrelated' | 'duplicate'; toast?: string } = {}): string[] {
        const keeps = (id: string) => typeof opts.keep === 'function' ? opts.keep(id) : !!opts.keep;
        const atts = [...new Set(ids)].map(id => findMedia(this.data, id))
            .filter((a): a is Attachment => !!a && a.places.length > 0 && this.mediaEditable(a));
        if (!atts.length) return [];
        this.beginMutation();
        const at = new Date().toISOString();
        const kept = new Set<string>();
        const gone: string[] = [];
        for (const att of atts) {
            if (keeps(att.id)) {
                att.removed = { at, ...(opts.reason ? { reason: opts.reason } : {}), places: [...att.places] };
                att.places = [];
                kept.add(att.id);
            } else {
                gone.push(att.id);
            }
        }
        for (const person of Object.values(this.data.persons)) {
            if (person.photoSource?.attachmentId && kept.has(person.photoSource.attachmentId)) delete person.photoSource;
        }
        if (gone.length) {
            deleteMedia(this.data, gone);
            for (const id of gone) this.forgetMediaLinks(id);
        }
        const label = atts.length === 1 ? strings.undo.mediaRemove(atts[0].title || atts[0].name) : strings.undo.mediaRemoveMany(atts.length);
        this.commitMutation(label, false, undefined, opts.toast ? { text: opts.toast } : undefined);
        AuditLogManager.log(this.currentTreeId, 'attachment.remove', label);
        return atts.map(a => a.id);
    }

    /**
     * Take a person off several files in one undo step (spec 102 §8, the
     * selection's Remove a person…): every place of the files at that person.
     * A file left without a place goes from the tree as §3's × does (kept by
     * an archive it stays there; otherwise it is deleted, O1). `silent`: no
     * Undo toast of its own (the caller's toast undoes it with its other
     * part). Returns the ids changed.
     */
    removeMediaPerson(ids: readonly string[], personId: PersonId, opts: { toast?: string; silent?: boolean } = {}): string[] {
        const atts = [...new Set(ids)].map(id => findMedia(this.data, id))
            .filter((a): a is Attachment => !!a && this.mediaEditable(a) && a.places.some(p => placePersonId(p) === personId));
        if (!atts.length) return [];
        const set = new Set(atts.map(a => a.id));
        this.beginMutation();
        const gone = dropMediaPlaces(this.data, (p, a) => set.has(a.id) && placePersonId(p) === personId);
        const person = this.data.persons[personId];
        if (person?.photoSource?.attachmentId && set.has(person.photoSource.attachmentId)) delete person.photoSource;
        for (const id of gone) this.forgetMediaLinks(id);
        const name = person ? (`${person.firstName} ${person.lastName}`.trim() || personId) : personId;
        const label = strings.undo.mediaPersonRemove(name, atts.length);
        this.commitMutation(label, !!opts.silent, undefined, opts.toast ? { text: opts.toast } : undefined);
        AuditLogManager.log(this.currentTreeId, 'attachment.remove', label);
        return atts.map(a => a.id);
    }

    /** Bring a file taken out back to the places it had that are still in the tree (spec 102 §9). */
    restoreMedia(id: string, opts: { toast?: string } = {}): boolean {
        const att = findMedia(this.data, id);
        if (!att?.removed || this.isTreeLocked()) return false;
        const places = att.removed.places.filter(p => this.placeExists(p));
        if (!places.length) return false;
        this.beginMutation();
        att.places = places;
        delete att.removed;
        const name = att.title || att.name;
        this.commitMutation(strings.undo.mediaRestore(name), false, undefined, opts.toast ? { text: opts.toast } : undefined);
        AuditLogManager.log(this.currentTreeId, 'attachment.add', strings.undo.mediaRestore(name));
        return true;
    }

    /** The place names what is in the tree. */
    private placeExists(place: MediaPlace): boolean {
        if ('personId' in place) {
            const person = this.data.persons[place.personId];
            return !!person && (!place.eventId || !!person.events?.some(e => e.id === place.eventId));
        }
        if ('partnershipId' in place) {
            const union = this.data.partnerships[place.partnershipId];
            return !!union && (!place.eventId || !!union.events?.some(e => e.id === place.eventId));
        }
        return !!this.data.sources?.[place.sourceId];
    }

    /** A file gone from the tree: excerpts cut from it and portraits cut from it keep their image, not the link. */
    private forgetMediaLinks(id: string): void {
        unlinkExcerptsFromAttachment(this.data, id);
        unlinkPortraitFromAttachment(this.data, id);
    }

    // ==================== PARENT-CHILD RELATIONSHIP TYPE ====================

    /**
     * Set the relationship type of a parent→child edge. 'biological' clears the
     * record (it is the default). The parent must already be a parent of child.
     */
    setParentRelType(childId: PersonId, parentId: PersonId, type: ParentChildRelType): boolean {
        const child = this.data.persons[childId];
        if (!child || !child.parentIds.includes(parentId)) return false;
        if (this.isPersonLocked(childId) || this.isPersonLocked(parentId)) return false;

        this.beginMutation();
        if (type === 'biological') {
            if (child.parentRelTypes) {
                delete child.parentRelTypes[parentId];
                if (Object.keys(child.parentRelTypes).length === 0) delete child.parentRelTypes;
            }
        } else {
            if (!child.parentRelTypes) child.parentRelTypes = {};
            child.parentRelTypes[parentId] = type;
        }
        const parent = this.data.persons[parentId];
        this.commitMutation(strings.undo.setParentRelType(auditPersonName(child)));
        AuditLogManager.log(this.currentTreeId, 'parentRel.update',
            strings.auditLog.setParentRelType(parent ? auditPersonName(parent) : '?', auditPersonName(child)));
        return true;
    }

    /** The merges the tree's research is told of (ResearchLink.mergedPersons), changed; nothing without a research. */
    private noteResearchMerges(change: (list: readonly MergedPerson[] | undefined) => MergedPerson[]): void {
        const link = this.currentTreeId ? TreeManager.getTreeMetadata(this.currentTreeId)?.research : undefined;
        if (!this.currentTreeId || !link) return;
        const next = change(link.mergedPersons);
        if (JSON.stringify(next) !== JSON.stringify(link.mergedPersons ?? [])) TreeManager.patchResearchLink(this.currentTreeId, { mergedPersons: next.length ? next : undefined });
    }

    deletePerson(id: PersonId): boolean {
        const person = this.data.persons[id];
        if (!person) return false;

        // Block deletion of locked persons
        if (this.isPersonLocked(id)) return false;

        this.beginMutation();

        // Capture name before deletion for audit log
        const deletedName = auditPersonName(person);
        // A lineage named by hand under this person stays named, under who is left of it (spec 207).
        this.moveLineNameFrom(id);

        // The other parents of its families and of its children: a "?" stand-in among them is tidied after.
        const others = [
            ...person.partnerships.map(uid => this.data.partnerships[uid]).filter(Boolean).map(u => u.person1Id === id ? u.person2Id : u.person1Id),
            ...person.childIds.flatMap(cid => this.data.persons[cid]?.parentIds ?? []).filter(pid => pid !== id),
        ];

        // Remove from all partnerships
        for (const partnershipId of [...person.partnerships]) {
            this.removeFromPartnership(id, partnershipId);
        }

        // Remove from parents' childIds
        for (const parentId of person.parentIds) {
            const parent = this.data.persons[parentId];
            if (parent) {
                parent.childIds = parent.childIds.filter(cid => cid !== id);
            }
        }

        // …and from the couple it was a child of (by the couples, not by the
        // parents: a parent's link may be gone already).
        for (const union of Object.values(this.data.partnerships)) {
            if (union.childIds.includes(id)) union.childIds = union.childIds.filter(cid => cid !== id);
        }

        // Remove from children's parentIds (and the per-parent relationship
        // type keyed by the deleted id — it would dangle forever otherwise)
        for (const childId of person.childIds) {
            const child = this.data.persons[childId];
            if (child) {
                child.parentIds = child.parentIds.filter(pid => pid !== id);
                if (child.parentRelTypes && id in child.parentRelTypes) {
                    delete child.parentRelTypes[id];
                    if (Object.keys(child.parentRelTypes).length === 0) delete child.parentRelTypes;
                }
                dropImportedParent(child, id);
            }
        }

        // A linked godparent/witness in anyone's event keeps their written name
        // instead of a dangling id — the record loses the link, not the fact.
        // (Same contract as merge and split.)
        const writtenName = `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();
        const unlinkParticipant = (part: { personId?: PersonId; name?: string }) => {
            if (part.personId !== id) return;
            if (!part.name && writtenName && writtenName !== '?' && !person.isPlaceholder) {
                part.name = writtenName;
            }
            delete part.personId;
        };
        for (const other of Object.values(this.data.persons)) {
            for (const event of other.events ?? []) {
                for (const part of event.participants ?? []) unlinkParticipant(part);
            }
        }
        // Wedding witnesses of other couples and the people at their events,
        // likewise (review S6).
        for (const union of Object.values(this.data.partnerships)) {
            for (const part of partnershipParticipants(union)) unlinkParticipant(part);
        }

        // Its copies of shared events go with it; a share left with one copy
        // is an ordinary event again (spec 085 §3).
        const shareIds = (person.events ?? []).flatMap(e => e.shareId ? [e.shareId] : []);
        delete this.data.persons[id];
        // Merged once and back by Undo, now deleted for itself: no merge to tell.
        this.noteResearchMerges(list => withoutMerged(list, person.refn));
        // A stand-in left with nothing to stand for goes; a child left with one real parent gets its "?" family.
        tidyPlaceholders(this.data, others);
        // …and the own records of a part at another's event lose the link to it.
        tidyShares(this.data, shareIds);
        // …and it leaves the lists of people; the toast then says from how many (spec 084 §7).
        const inAlerts = alertListsWithPerson(this.data, id);
        const inLists = onPersonDeleted(this.data, id);
        this.commitMutation(strings.undo.deletePerson(deletedName), false, undefined,
            inLists > 0 ? { text: strings.lists.toast.personDeleted(deletedName, inLists) + (inAlerts > 0 ? ` ${strings.lists.alert.deletedIn(inAlerts)}` : '') } : undefined);
        // Audit log
        AuditLogManager.log(this.currentTreeId, 'person.delete', strings.auditLog.deletedPerson(deletedName));
        // Invalidate cross-tree cache when person is deleted
        if (this.currentTreeId) {
            CrossTree.invalidateCacheForTree(this.currentTreeId);
        }
        return true;
    }

    // ==================== PARTNERSHIP OPERATIONS ====================

    /**
     * The couple of two people (the one they have, never a second).
     * `forChild`: made only because a child has them both as parents
     * (Partnership.forChild); without it a person says the couple, also one the
     * app made before.
     */
    createPartnership(person1Id: PersonId, person2Id: PersonId, status: PartnershipStatus = 'married', forChild = false): Partnership | null {
        const p1 = this.data.persons[person1Id];
        const p2 = this.data.persons[person2Id];
        if (!p1 || !p2) return null;

        // Block if either person is locked
        if (this.isPersonLocked(person1Id) || this.isPersonLocked(person2Id)) return null;

        // Check if partnership already exists
        const existing = this.findPartnership(person1Id, person2Id);
        if (existing) {
            if (!forChild && isParentsOnlyCouple(existing)) {
                this.beginMutation();
                existing.forChild = false;
                this.commitMutation(strings.undo.addPartnership(auditPersonName(p1), auditPersonName(p2)));
            }
            return existing;
        }

        this.beginMutation();

        const partnership: Partnership = {
            id: generatePartnershipId(),
            person1Id,
            person2Id,
            childIds: [],
            status,
            ...(forChild ? { forChild: true } : {}),
        };

        this.data.partnerships[partnership.id] = partnership;
        p1.partnerships.push(partnership.id);
        p2.partnerships.push(partnership.id);

        this.commitMutation(strings.undo.addPartnership(auditPersonName(p1), auditPersonName(p2)));
        // Audit log
        AuditLogManager.log(
            this.currentTreeId, 'partnership.create',
            strings.auditLog.createdPartnership(auditPersonName(p1), auditPersonName(p2), strings.partnershipStatus[status])
        );
        return partnership;
    }

    updatePartnershipStatus(partnershipId: PartnershipId, status: PartnershipStatus): boolean {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership) return false;

        if (partnership.status === status) return true;
        this.beginMutation();
        partnership.status = status;
        // A status set here is said, not the file's default: it is written (spec 066).
        delete partnership.marriageUnrecorded;
        if (isParentsOnlyCouple({ ...partnership, status: 'married' })) partnership.forChild = false;
        const sp1 = this.data.persons[partnership.person1Id];
        const sp2 = this.data.persons[partnership.person2Id];
        this.commitMutation(strings.undo.editPartnership(auditPersonName(sp1), auditPersonName(sp2)));
        return true;
    }

    updatePartnership(partnershipId: PartnershipId, updates: PartnershipUpdates): Partnership | null {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership) return null;

        this.beginMutation();

        // Track actual changes
        let changed = false;
        if (updates.status !== undefined && updates.status !== partnership.status) {
            partnership.status = updates.status;
            delete partnership.marriageUnrecorded;
            // The couple's status said by a person: the couple is theirs from now on.
            if (isParentsOnlyCouple({ ...partnership, status: 'married' })) partnership.forChild = false;
            changed = true;
        }
        if (updates.startDate !== undefined && (updates.startDate || undefined) !== partnership.startDate) { partnership.startDate = updates.startDate || undefined; changed = true; }
        if (updates.startPlace !== undefined && (updates.startPlace || undefined) !== partnership.startPlace) { partnership.startPlace = updates.startPlace || undefined; changed = true; }
        if (updates.endDate !== undefined && (updates.endDate || undefined) !== partnership.endDate) { partnership.endDate = updates.endDate || undefined; changed = true; }
        if (updates.endPlace !== undefined && (updates.endPlace.trim() || undefined) !== partnership.endPlace) { partnership.endPlace = updates.endPlace.trim() || undefined; changed = true; }
        if (updates.address !== undefined && (updates.address.trim() || undefined) !== partnership.address) { partnership.address = updates.address.trim() || undefined; changed = true; }
        if (updates.ages !== undefined) {
            // Each partner's age: an empty one is none; no ages at all, no map.
            const ages: Record<string, string> = { ...(partnership.ages ?? {}) };
            for (const [pid, age] of Object.entries(updates.ages)) {
                if (age.trim()) ages[pid] = age.trim(); else delete ages[pid];
            }
            const next = Object.keys(ages).length > 0 ? ages : undefined;
            if (JSON.stringify(next) !== JSON.stringify(partnership.ages)) { partnership.ages = next; changed = true; }
        }
        if (updates.note !== undefined && (updates.note || undefined) !== partnership.note) { partnership.note = updates.note || undefined; changed = true; }
        if (updates.isPrimary !== undefined && (updates.isPrimary || undefined) !== partnership.isPrimary) { partnership.isPrimary = updates.isPrimary || undefined; changed = true; }
        if (updates.photo !== undefined && (updates.photo || undefined) !== partnership.photo
            && (!updates.photo || isSafePhotoDataUrl(updates.photo))) {
            // The couple's photo (spec 107): a new or removed one takes its name
            // and date along, and the portraits cut from it lose their original.
            const photo = updates.photo || undefined;
            if (photo) partnership.photo = photo; else delete partnership.photo;
            delete partnership.photoOriginalName;
            delete partnership.photoDate;
            delete partnership.photoOriginal;
            unlinkPortraitsFromUnion(this.data, partnership.id);
            changed = true;
        }
        if (partnership.photo) {
            if (updates.photoOriginalName !== undefined && (updates.photoOriginalName || undefined) !== partnership.photoOriginalName) {
                if (updates.photoOriginalName) partnership.photoOriginalName = updates.photoOriginalName; else delete partnership.photoOriginalName;
                changed = true;
            }
            if (updates.photoDate !== undefined && (updates.photoDate || undefined) !== partnership.photoDate) {
                if (updates.photoDate) partnership.photoDate = updates.photoDate; else delete partnership.photoDate;
                changed = true;
            }
            // The original behind the photo (spec 108 K2.4), set with the photo it belongs to.
            const sha = normalizeSha256(updates.photoOriginal?.sha256);
            if (updates.photoOriginal !== undefined && sha && sha !== partnership.photoOriginal?.sha256) {
                partnership.photoOriginal = { ...updates.photoOriginal, sha256: sha };
                changed = true;
            }
        }

        if (!changed) {
            // Nothing changed — no undo step. Inside a batch (the relationships editor's Save) the snapshot
            // is the batch's: dropping it would lose the step of what else the batch changes.
            if (!this.batchActive) this.pendingBefore = null;
            return partnership;
        }

        // Audit log
        const up1 = this.data.persons[partnership.person1Id];
        const up2 = this.data.persons[partnership.person2Id];
        this.commitMutation(strings.undo.editPartnership(auditPersonName(up1), auditPersonName(up2)));
        AuditLogManager.log(
            this.currentTreeId, 'partnership.update',
            strings.auditLog.updatedPartnership(auditPersonName(up1), auditPersonName(up2))
        );
        return partnership;
    }

    getPartnershipBetween(person1Id: PersonId, person2Id: PersonId): Partnership | null {
        return this.findPartnership(person1Id, person2Id);
    }

    private findPartnership(person1Id: PersonId, person2Id: PersonId): Partnership | null {
        return Object.values(this.data.partnerships).find(p =>
            (p.person1Id === person1Id && p.person2Id === person2Id) ||
            (p.person1Id === person2Id && p.person2Id === person1Id)
        ) ?? null;
    }

    private removeFromPartnership(personId: PersonId, partnershipId: PartnershipId): void {
        const partnership = this.data.partnerships[partnershipId];
        if (!partnership) return;

        const partnerId = partnership.person1Id === personId
            ? partnership.person2Id
            : partnership.person1Id;

        const partner = this.data.persons[partnerId];
        if (partner) {
            partner.partnerships = partner.partnerships.filter(pid => pid !== partnershipId);
        }

        unlinkPortraitsFromUnion(this.data, partnershipId);
        delete this.data.partnerships[partnershipId];
        this.tidyMarriageOrderMarks([partnerId]);
    }

    getPartnerships(personId: PersonId): Partnership[] {
        const person = this.data.persons[personId];
        if (!person) return [];

        return person.partnerships
            .map(pid => this.data.partnerships[pid])
            .filter((p): p is Partnership => p !== undefined);
    }

    getPartners(personId: PersonId): Person[] {
        const partnerships = this.getPartnerships(personId);
        return partnerships
            .map(p => {
                const partnerId = p.person1Id === personId ? p.person2Id : p.person1Id;
                return this.data.persons[partnerId];
            })
            .filter((p): p is Person => p !== undefined);
    }

    getCurrentPartner(personId: PersonId): Person | null {
        const partners = this.getPartners(personId);
        return partners.length > 0 ? partners[partners.length - 1] : null;
    }

    getAllPartners(personId: PersonId): Person[] {
        return this.getPartners(personId);
    }

    // ==================== ORDER OF MARRIAGES (spec 152) ====================

    /**
     * Set the order of a person's marriages by hand: `order` must hold each
     * of the person's unions that is not a "?" stand-in family exactly once;
     * the stand-in families follow in their present order. The person is
     * marked as ordered by hand (Person.marriageOrderManual). One undo step
     * named "Order of marriages: {name}" (joins a running batch). False while
     * read-only, for a locked person, for an order that is not such a
     * permutation, or when nothing changes.
     */
    setMarriageOrder(personId: PersonId, order: readonly PartnershipId[]): boolean {
        const person = this.data.persons[personId];
        if (!person || this.isReadOnly() || this.isPersonLocked(personId)) return false;
        const marriages = new Set(marriageOrder(this.data, personId));
        if (order.length !== marriages.size || new Set(order).size !== order.length || order.some(id => !marriages.has(id))) return false;
        const next = [...order, ...person.partnerships.filter(id => !marriages.has(id))];
        if (person.marriageOrderManual === true && next.length === person.partnerships.length
            && next.every((id, i) => person.partnerships[i] === id)) return false;
        this.beginMutation();
        person.partnerships = next;
        person.marriageOrderManual = true;
        this.commitMutation(strings.undo.marriageOrder(auditPersonName(person)));
        this.logMarriageOrder(person);
        return true;
    }

    /**
     * Back to the order by dates: the mark of an order set by hand goes, the
     * list of unions stays as it is (it only breaks ties of the dates then).
     * One undo step; false when the person has no order set by hand, while
     * read-only or for a locked person.
     */
    clearMarriageOrder(personId: PersonId): boolean {
        const person = this.data.persons[personId];
        if (!person || person.marriageOrderManual !== true || this.isReadOnly() || this.isPersonLocked(personId)) return false;
        this.beginMutation();
        delete person.marriageOrderManual;
        this.commitMutation(strings.undo.marriageOrder(auditPersonName(person)));
        this.logMarriageOrder(person);
        return true;
    }

    /** The change log's line of an order of marriages set or cleared: "Updated {name}: Order of marriages". */
    private logMarriageOrder(person: Person): void {
        AuditLogManager.log(this.currentTreeId, 'person.update',
            strings.auditLog.updatedPerson(auditPersonName(person), strings.marriageOrder.title));
    }

    /** After unions went: a person with at most one marriage left has no order set by hand (spec 152 §6). */
    private tidyMarriageOrderMarks(personIds: Iterable<PersonId | undefined>): void {
        for (const id of personIds) if (id) tidyMarriageOrderMark(this.data, id);
    }

    // ==================== PARENT-CHILD OPERATIONS ====================

    /**
     * Link a parent and a child. A child with two parents, one of them the
     * "?" stand-in: the parent takes its place — for this child, and for the
     * siblings of that "?" family in `alsoChildren` (the user said so), never
     * for the others.
     */
    addParentChild(parentId: PersonId, childId: PersonId, partnershipId?: PartnershipId, alsoChildren: readonly PersonId[] = []): boolean {
        const parent = this.data.persons[parentId];
        const child = this.data.persons[childId];
        if (!parent || !child) return false;

        // Block if either person is locked
        if (this.isPersonLocked(parentId) || this.isPersonLocked(childId)) return false;
        // No third parent, no cycle — refused without touching anything.
        if (!this.canAddParentChild(parentId, childId)) return false;

        this.beginMutation();

        // Two parents already, one of them the "?" stand-in: the real parent takes its place (one family, never a second).
        const stand = !child.parentIds.includes(parentId) && child.parentIds.length >= 2
            ? child.parentIds.find(pid => isPurePlaceholder(this.data, pid)) : undefined;
        if (stand) fillPlaceholder(this.data, stand, parentId, [childId, ...alsoChildren]);

        // Add to parent's childIds if not already there
        if (!parent.childIds.includes(childId)) {
            parent.childIds.push(childId);
        }

        // Add to child's parentIds if not already there (max 2 parents,
        // guaranteed by canAddParentChild above)
        if (!child.parentIds.includes(parentId)) {
            child.parentIds.push(parentId);
        }

        // If partnership specified, add child to partnership
        if (partnershipId) {
            const partnership = this.data.partnerships[partnershipId];
            if (partnership && !partnership.childIds.includes(childId)) {
                partnership.childIds.push(childId);
            }
        }

        this.commitMutation(strings.undo.addRelation(auditPersonName(parent), auditPersonName(child)));
        // Audit log
        AuditLogManager.log(
            this.currentTreeId, 'parentChild.add',
            strings.auditLog.addedParentChild(auditPersonName(parent), auditPersonName(child))
        );
        return true;
    }

    /** A parent can still be added: fewer than two, or one of them only the "?" stand-in (the new one takes its place). */
    parentSlotFree(personId: PersonId): boolean {
        const p = this.data.persons[personId];
        if (!p) return false;
        return p.parentIds.length < 2 || p.parentIds.some(pid => isPurePlaceholder(this.data, pid));
    }

    /**
     * A child left with one real parent and no family ("Add parent" with one
     * parent, the family wizard): its "?" family, in the same undo step.
     */
    ensureSingleParentFamilies(): boolean {
        if (this.viewMode || looseSingleParents(this.data).size === 0) return false;
        this.beginMutation();
        normalizeSingleParents(this.data);
        this.commitMutation(strings.undo.addRelation('?', ''), true);
        return true;
    }

    /**
     * Whether `parentId` may become a parent of `childId`: an existing link is
     * fine (idempotent); otherwise the child must have a free parent slot (at
     * most two parents) and the parent must be neither the child itself nor
     * one of its descendants (that would be a cycle in the ancestry). Pickers
     * use it to offer only people the link would accept.
     */
    canAddParentChild(parentId: PersonId, childId: PersonId): boolean {
        const parent = this.data.persons[parentId];
        const child = this.data.persons[childId];
        if (!parent || !child) return false;
        if (child.parentIds.includes(parentId)) return true;
        // A "?" stand-in's slot is free: the real parent takes its place.
        if (child.parentIds.length >= 2 && !child.parentIds.some(pid => pid !== parentId && isPurePlaceholder(this.data, pid))) return false;
        if (parent.isPlaceholder && child.parentIds.some(pid => isPurePlaceholder(this.data, pid))) return false;
        return !this.isSelfOrDescendantOf(parentId, childId);
    }

    /** True when `candidateId` is `rootId` itself or one of its descendants. */
    private isSelfOrDescendantOf(candidateId: PersonId, rootId: PersonId): boolean {
        const seen = new Set<PersonId>([rootId]);
        const stack: PersonId[] = [rootId];
        while (stack.length > 0) {
            const id = stack.pop()!;
            if (id === candidateId) return true;
            for (const ch of this.data.persons[id]?.childIds ?? []) {
                if (!seen.has(ch)) { seen.add(ch); stack.push(ch); }
            }
        }
        return false;
    }

    /**
     * Move a parent→child link to a different parent in one step ("I linked
     * the person to the wrong one"). Keeps the relationship type (step,
     * adoptive…), hangs the child under the new parent's partnership with the
     * child's remaining parent when there is one, refuses cycles, and rolls
     * back to the original state when the new link cannot be made.
     */
    reassignParentChild(childId: PersonId, oldParentId: PersonId, newParentId: PersonId): boolean {
        const child = this.data.persons[childId];
        if (!child || !this.data.persons[oldParentId] || !this.data.persons[newParentId]) return false;
        if (oldParentId === newParentId || child.parentIds.includes(newParentId)) return false;
        if (!child.parentIds.includes(oldParentId)) return false;
        // A parent from the child's own descendants would be a cycle.
        if (this.isSelfOrDescendantOf(newParentId, childId)) return false;
        // Locked people cannot be relinked — refuse before touching anything.
        if (this.isPersonLocked(childId) || this.isPersonLocked(oldParentId) || this.isPersonLocked(newParentId)) return false;

        // One user action = one undo step: a single Ctrl+Z must not leave the
        // child with the old link removed and the new one still present. The
        // step says the whole move (from whom to whom), also when it joins a
        // staged dialog's step, which is named after its first operation.
        const step = strings.undo.reassignParent(auditPersonName(child),
            auditPersonName(this.data.persons[oldParentId]), auditPersonName(this.data.persons[newParentId]));
        const names = this.batchActive && this.batchFirstDescription === null;
        if (names) this.batchFirstDescription = step;
        const done = this.runBatch(step, () => this.reassignParentChildInner(child, childId, oldParentId, newParentId));
        // Not moved (put back as it was): the dialog's step is named by what it does next.
        if (!done && names && this.batchActive && this.batchFirstDescription === step) this.batchFirstDescription = null;
        return done;
    }

    private reassignParentChildInner(child: Person, childId: PersonId, oldParentId: PersonId, newParentId: PersonId): boolean {
        const keptType = child.parentRelTypes?.[oldParentId];
        const oldUnion = Object.values(this.data.partnerships).find(u =>
            (u.person1Id === oldParentId || u.person2Id === oldParentId) && u.childIds.includes(childId));

        if (!this.removeParentChild(oldParentId, childId)) return false;

        // The child follows the new parent into their union with the child's
        // remaining parent — otherwise it would hang beside the couple, not
        // under it.
        const otherParentId = child.parentIds[0];
        const newUnion = otherParentId ? Object.values(this.data.partnerships).find(u =>
            (u.person1Id === newParentId && u.person2Id === otherParentId) ||
            (u.person2Id === newParentId && u.person1Id === otherParentId)) : undefined;

        if (!this.addParentChild(newParentId, childId, newUnion?.id)) {
            // Restore what removeParentChild took apart, union attachment included (a couple that went with the child too).
            if (oldUnion && !this.data.partnerships[oldUnion.id]) {
                this.data.partnerships[oldUnion.id] = oldUnion;
                for (const id of [oldUnion.person1Id, oldUnion.person2Id]) {
                    const p = this.data.persons[id];
                    if (p && !p.partnerships.includes(oldUnion.id)) p.partnerships.push(oldUnion.id);
                }
            }
            this.addParentChild(oldParentId, childId, oldUnion?.id);
            if (keptType && keptType !== 'biological') this.setParentRelType(childId, oldParentId, keptType);
            return false;
        }
        if (keptType && keptType !== 'biological') this.setParentRelType(childId, newParentId, keptType);
        return true;
    }

    /**
     * Move a child to another couple in one step (spec 178 §15, "Move to
     * another couple…"): unlinked from its parents who are not in the couple,
     * linked to both people of the couple and in the couple's children. A
     * parent in both keeps the link and its kind; a new parent takes the kind
     * the replaced parents shared (adoptive, step…), else biological. Refused
     * (nothing touched) for a cycle, a locked person, a "?" stand-in couple or
     * the couple the child already has.
     */
    moveChildToCouple(childId: PersonId, unionId: PartnershipId): boolean {
        const child = this.data.persons[childId];
        const union = this.data.partnerships[unionId];
        if (!child || !union) return false;
        const pair = [union.person1Id, union.person2Id];
        if (pair.some(id => !this.data.persons[id] || isPurePlaceholder(this.data, id)) || pair[0] === pair[1]) return false;
        if (pair.every(id => child.parentIds.includes(id))) return false;
        if (pair.some(id => this.isSelfOrDescendantOf(id, childId))) return false;
        const leaving = child.parentIds.filter(pid => !pair.includes(pid));
        if ([childId, ...pair, ...leaving.filter(pid => !isPurePlaceholder(this.data, pid))].some(id => this.isPersonLocked(id))) return false;

        const coupleName = (ids: readonly PersonId[]): string =>
            ids.map(id => this.data.persons[id]).filter((p): p is Person => !!p && !isPurePlaceholder(this.data, p.id))
                .map(p => auditPersonName(p)).join(' + ') || '?';
        const fromIds = child.parentIds.filter(pid => !isPurePlaceholder(this.data, pid));
        const step = strings.undo.moveToCouple(auditPersonName(child), coupleName(fromIds), coupleName(pair));
        // The kind of the link the replaced parents shared goes to the new ones.
        const kinds = new Set(leaving.filter(pid => !isPurePlaceholder(this.data, pid)).map(pid => child.parentRelTypes?.[pid] ?? 'biological'));
        const carried = kinds.size === 1 ? [...kinds][0] : 'biological';

        this.beginMutation();
        for (const pid of leaving) {
            const parent = this.data.persons[pid];
            if (parent) parent.childIds = parent.childIds.filter(id => id !== childId);
            child.parentIds = child.parentIds.filter(id => id !== pid);
            if (child.parentRelTypes) delete child.parentRelTypes[pid];
            dropImportedParent(child, pid);
        }
        // Under the couple only: out of every other union's children.
        const left: Partnership[] = [];
        for (const u of Object.values(this.data.partnerships)) {
            if (u.id !== unionId && u.childIds.includes(childId)) {
                u.childIds = u.childIds.filter(id => id !== childId);
                left.push(u);
            }
        }
        for (const pid of pair) {
            const parent = this.data.persons[pid];
            if (!parent.childIds.includes(childId)) parent.childIds.push(childId);
            if (!child.parentIds.includes(pid)) {
                child.parentIds.push(pid);
                if (carried !== 'biological') child.parentRelTypes = { ...(child.parentRelTypes ?? {}), [pid]: carried };
            }
        }
        if (child.parentRelTypes && Object.keys(child.parentRelTypes).length === 0) delete child.parentRelTypes;
        if (!union.childIds.includes(childId)) union.childIds.push(childId);
        // A "?" family left without the child goes; the stand-ins keep only what they stand for.
        tidyPlaceholders(this.data, leaving);
        this.dropEmptyParentCouples(left);
        this.commitMutation(step);
        for (const pid of leaving.filter(id => this.data.persons[id])) {
            AuditLogManager.log(this.currentTreeId, 'parentChild.remove',
                strings.auditLog.removedParentChild(auditPersonName(this.data.persons[pid]), auditPersonName(child)));
        }
        for (const pid of pair.filter(id => !fromIds.includes(id))) {
            AuditLogManager.log(this.currentTreeId, 'parentChild.add',
                strings.auditLog.addedParentChild(auditPersonName(this.data.persons[pid]), auditPersonName(child)));
        }
        return true;
    }

    removeParentChild(parentId: PersonId, childId: PersonId): boolean {
        const parent = this.data.persons[parentId];
        const child = this.data.persons[childId];
        if (!parent || !child) return false;

        // Block if either person is locked
        if (this.isPersonLocked(parentId) || this.isPersonLocked(childId)) return false;

        this.beginMutation();

        // Capture names before modification for audit log
        const parentName = auditPersonName(parent);
        const childName = auditPersonName(child);

        // Remove from parent's childIds
        parent.childIds = parent.childIds.filter(id => id !== childId);

        // Remove from child's parentIds
        child.parentIds = child.parentIds.filter(id => id !== parentId);

        // Clean up any parent-relationship-type record for this pair.
        if (child.parentRelTypes && child.parentRelTypes[parentId]) {
            delete child.parentRelTypes[parentId];
            if (Object.keys(child.parentRelTypes).length === 0) delete child.parentRelTypes;
        }
        dropImportedParent(child, parentId);

        // Also remove from any partnership's childIds
        const left: Partnership[] = [];
        for (const partnership of Object.values(this.data.partnerships)) {
            if ((partnership.person1Id === parentId || partnership.person2Id === parentId) &&
                partnership.childIds.includes(childId)) {
                partnership.childIds = partnership.childIds.filter(id => id !== childId);
                left.push(partnership);
            }
        }
        // A "?" stand-in of that family keeps only what it stands for; the child with one real parent left gets its "?" family.
        tidyPlaceholders(this.data, [parentId, ...child.parentIds]);
        this.dropEmptyParentCouples(left);

        this.commitMutation(strings.undo.removeRelation(parentName, childName));
        // Audit log
        AuditLogManager.log(
            this.currentTreeId, 'parentChild.remove',
            strings.auditLog.removedParentChild(parentName, childName)
        );
        return true;
    }

    /**
     * Of the couples a child just left: one the app made only for that child
     * (isParentsOnlyCouple), now without children, goes in the same step. One a
     * person entered or a file brought stays, and so does a locked person's.
     * Called inside a mutation.
     */
    private dropEmptyParentCouples(couples: readonly Partnership[]): void {
        for (const u of couples) {
            if (this.data.partnerships[u.id] !== u || u.childIds.length > 0 || !isParentsOnlyCouple(u)) continue;
            const ids = [u.person1Id, u.person2Id];
            if (ids.some(id => this.isPersonLocked(id))) continue;
            for (const id of ids) {
                const p = this.data.persons[id];
                if (p) p.partnerships = p.partnerships.filter(x => x !== u.id);
            }
            delete this.data.partnerships[u.id];
            this.tidyMarriageOrderMarks(ids);
        }
    }

    removePartnership(person1Id: PersonId, person2Id: PersonId): boolean {
        const partnership = this.findPartnership(person1Id, person2Id);
        if (!partnership) return false;

        // Block if either person is locked
        if (this.isPersonLocked(person1Id) || this.isPersonLocked(person2Id)) return false;

        this.beginMutation();

        const p1 = this.data.persons[person1Id];
        const p2 = this.data.persons[person2Id];

        // Capture names before modification for audit log
        const p1Name = auditPersonName(p1);
        const p2Name = auditPersonName(p2);

        if (p1) {
            p1.partnerships = p1.partnerships.filter(pid => pid !== partnership.id);
        }
        if (p2) {
            p2.partnerships = p2.partnerships.filter(pid => pid !== partnership.id);
        }

        // The couple's photo goes with the union; portraits cut from it stay (spec 107, 10d).
        unlinkPortraitsFromUnion(this.data, partnership.id);
        delete this.data.partnerships[partnership.id];
        this.tidyMarriageOrderMarks([person1Id, person2Id]);
        // A child only one of the two is a parent of gets its "?" family now, as the next load would give it.
        normalizeSingleParents(this.data);
        this.commitMutation(strings.undo.removePartnership(p1Name, p2Name));
        // Audit log
        AuditLogManager.log(
            this.currentTreeId, 'partnership.delete',
            strings.auditLog.removedPartnership(p1Name, p2Name)
        );
        return true;
    }

    getSiblings(personId: PersonId): Person[] {
        const person = this.data.persons[personId];
        if (!person) return [];

        const siblingIds = new Set<PersonId>();

        // Get siblings through parents
        for (const parentId of person.parentIds) {
            const parent = this.data.persons[parentId];
            if (parent) {
                for (const childId of parent.childIds) {
                    if (childId !== personId) {
                        siblingIds.add(childId);
                    }
                }
            }
        }

        return Array.from(siblingIds)
            .map(id => this.data.persons[id])
            .filter((p): p is Person => p !== undefined);
    }

    /**
     * Check if a person has "dual context" - meaning they have both:
     * 1. Birth family (parents) - they are someone's child
     * 2. Own family (children or partner) - they are a parent or have a partner
     *
     * Persons with dual context can navigate "up" to their parents' view
     * or "down" to their own family view (via branch tabs).
     */
    hasDualContext(personId: PersonId): boolean {
        const person = this.data.persons[personId];
        if (!person) return false;

        // Must have parents (birth family)
        const hasBirthFamily = person.parentIds.length > 0;

        // Must have children OR partners (own family)
        const hasOwnFamily = person.childIds.length > 0 || person.partnerships.length > 0;

        // Show branch tabs for anyone with both birth family and own family
        // Even without siblings, user may want to navigate to parents' view
        return hasBirthFamily && hasOwnFamily;
    }

    // ==================== GENERATION CALCULATION ====================

    /**
     * Calculate generation for a person.
     * Partners are always in the same generation.
     * Generation = max(parent generations) + 1, aligned with partner's generation.
     */
    getGeneration(personId: PersonId, cache: Map<PersonId, number> = new Map(), visited: Set<PersonId> = new Set()): number {
        // Prevent infinite loops
        if (visited.has(personId)) {
            return cache.get(personId) ?? 0;
        }
        visited.add(personId);

        // Return cached value
        if (cache.has(personId)) {
            return cache.get(personId)!;
        }

        const person = this.data.persons[personId];
        if (!person) {
            cache.set(personId, 0);
            return 0;
        }

        // If no parents, check partners for their generation
        if (person.parentIds.length === 0) {
            const partners = this.getPartners(personId);
            for (const partner of partners) {
                if (partner.parentIds.length > 0) {
                    const partnerGen = this.getGeneration(partner.id, cache, visited);
                    cache.set(personId, partnerGen);
                    return partnerGen;
                }
            }
            cache.set(personId, 0);
            return 0;
        }

        // Calculate from parents
        let maxParentGen = -1;
        for (const parentId of person.parentIds) {
            const parentGen = this.getGeneration(parentId, cache, visited);
            maxParentGen = Math.max(maxParentGen, parentGen);
        }

        const gen = maxParentGen + 1;
        cache.set(personId, gen);

        // NOTE: Partner alignment was removed from here!
        // It caused a bug where a partner's generation would be set BEFORE
        // the partner calculated their own generation from their parents.
        // Partner alignment now happens ONLY in calculateAllGenerations() post-processing.

        return gen;
    }

    /**
     * Calculate generations for all persons, ensuring partners are aligned.
     */
    calculateAllGenerations(): Map<PersonId, number> {
        const cache = new Map<PersonId, number>();
        const persons = this.getAllPersons();

        // First pass: calculate all generations
        for (const person of persons) {
            this.getGeneration(person.id, cache);
        }

        // Multiple passes to align partners
        let changed = true;
        let iterations = 0;
        const maxIterations = 10;

        while (changed && iterations < maxIterations) {
            changed = false;
            iterations++;

            for (const partnership of Object.values(this.data.partnerships)) {
                const gen1 = cache.get(partnership.person1Id) ?? 0;
                const gen2 = cache.get(partnership.person2Id) ?? 0;

                if (gen1 !== gen2) {
                    const maxGen = Math.max(gen1, gen2);
                    cache.set(partnership.person1Id, maxGen);
                    cache.set(partnership.person2Id, maxGen);
                    changed = true;
                }
            }
        }

        return cache;
    }

    /**
     * Calculate max generations up (ancestors) and down (descendants) from a person.
     * Returns { up: number, down: number } where each is at least 1.
     */
    getMaxGenerations(personId: PersonId): { up: number; down: number } {
        return maxGenerations(this.data, personId);
    }

    /**
     * Calculate max generations including siblings' descendants.
     * Siblings are at the same generation level, so their descendants
     * count toward the "down" depth (nieces, nephews, and their children).
     */
    getMaxGenerationsWithSiblings(personId: PersonId): { up: number; down: number } {
        return maxGenerationsWithSiblings(this.data, personId);
    }

    // ==================== DATA MANAGEMENT ====================

    /**
     * Check if there is any data in the tree
     */
    hasData(): boolean {
        return Object.keys(this.data.persons).length > 0;
    }

    /**
     * Clear all data and start fresh (in current tree)
     */
    clearData(): void {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        // Capture counts before clearing for audit log
        const personCount = Object.keys(this.data.persons).length;
        const partnershipCount = Object.keys(this.data.partnerships).length;
        // Through the undo choke point: bypassing it used to leave a STALE
        // undo stack (Ctrl+Z after "clear all" resurrected an old snapshot).
        // As a bonus, clearing is now itself undoable.
        this.beginMutation();
        this.data = this.createEmptyData();
        this.commitMutation(strings.undo.clearedData);
        // Audit log
        AuditLogManager.log(
            this.currentTreeId, 'data.clear',
            strings.auditLog.clearedData(personCount, partnershipCount)
        );
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    }

    /**
     * Set the default focus person for the current tree (exports with tree)
     * @param value undefined = first person, LAST_FOCUSED = where user left off, PersonId = specific
     */
    setDefaultPerson(value: PersonId | LastFocusedMarker | undefined): void {
        if (!this.currentTreeId || this.isLocked() || this.isNewerData()) return;

        if (value === undefined) {
            delete this.data.defaultPersonId;
        } else {
            this.data.defaultPersonId = value;
        }

        this.save('state');
    }

    /**
     * Get the default focus person setting for the current tree
     */
    getDefaultPerson(): PersonId | LastFocusedMarker | undefined {
        return this.data.defaultPersonId;
    }

    /**
     * Set the view the current tree opens in (exports with tree, 1101):
     * undefined = the family view, 'last' = the view last used on this device.
     */
    setDefaultView(value: 'last' | undefined): void {
        if (!this.currentTreeId || this.isLocked() || this.isNewerData()) return;
        if (value === undefined) delete this.data.defaultView;
        else this.data.defaultView = value;
        this.save('state');
    }

    /** The view the current tree opens in (undefined = the family view). */
    getDefaultView(): 'last' | undefined {
        return this.data.defaultView;
    }

    /**
     * Save the current focus state if the setting is LAST_FOCUSED
     */
    saveLastFocus(personId: PersonId, depthUp: number, depthDown: number): void {
        if (!this.currentTreeId) return;

        // Only save if the setting is LAST_FOCUSED
        if (this.data.defaultPersonId === LAST_FOCUSED) {
            this.data.lastFocusPersonId = personId;
            this.data.lastFocusDepthUp = depthUp;
            this.data.lastFocusDepthDown = depthDown;
            this.save('state', { viewOnly: true });
        }
    }

    /**
     * Get the startup focus state for the current tree
     * Returns { personId, depthUp, depthDown } or null for "use first person with default depths"
     */
    getStartupFocus(): { personId: PersonId; depthUp?: number; depthDown?: number } | null {
        // One rule with the target of "Focus default person" (src/default-person.ts).
        const start = startupPerson(this.data);
        if (!start || start.reason === 'first' || start.reason === 'fallbackFirst') return null;
        if (start.reason === 'last') {
            return { personId: start.id, depthUp: this.data.lastFocusDepthUp, depthDown: this.data.lastFocusDepthDown };
        }
        return { personId: start.id };
    }

    /**
     * Load new data, replacing existing data in current tree
     * @param opts.tiedAfter The tie to its research comes only after: until then its files are not known, the lists stay as read
     */
    loadStromData(newData: StromData, opts: { researchVersion?: boolean; tiedAfter?: boolean; migrated?: boolean } = {}): void {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        // Undo choke point (see clearData) — an accidental import-over is
        // now one Ctrl+Z away instead of silently corrupting the stack.
        // Images still on their way into the data replaced go nowhere (spec 116).
        this.imagesReplaced(this.currentTreeId);
        this.beginMutation();
        this.data = opts.migrated ? newData : migrateData(newData);
        if (opts.researchVersion) this.pendingTold = 'kept';
        this.listsAsRead = !!opts.tiedAfter;
        try { this.commitMutation(strings.undo.loadedData, true); } finally { this.listsAsRead = false; }
        // Audit log
        const personCount = Object.keys(this.data.persons).length;
        const partnershipCount = Object.keys(this.data.partnerships).length;
        AuditLogManager.log(
            this.currentTreeId, 'data.load',
            strings.auditLog.loadedData(personCount, partnershipCount)
        );
        // Invalidate cross-tree cache when data is loaded
        CrossTree.invalidateCache();
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    }

    /**
     * Replace the open tree with a newer state from its source (the live
     * research bridge). Not an edit of the user's: no undo step — the history
     * before it described a state that no longer exists, so it is dropped.
     * `migrated`: the data are of the current version already (migrateData).
     */
    replaceWithSourceData(treeId: TreeId, newData: StromData, migrated = false): boolean {
        // Data of tree `treeId` only ever replace that tree: another one open
        // by now (a switch while they were fetched) is left as it is.
        if (this.currentTreeId !== treeId) return false;
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        // View mode (spec 153) keeps following its research: not an edit.
        if (this.isFrozen() || !this.currentTreeId) return false;
        // The tree shown until now: the drawing goes from it to the new one (spec 055).
        const previous = this.data;
        // Cards of a large tree still to come show that one too: what changed is told by comparing the cards.
        ensureAllCards();
        this.imagesReplaced(treeId);
        this.data = migrated ? newData : migrateData(newData);
        this.save();
        UndoManager.setActiveTree(this.currentTreeId);
        UndoManager.clear();
        this.onUndoRedoChanged?.();
        CrossTree.invalidateCacheForTree(this.currentTreeId);
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent<DataChangedDetail>('strom:data-changed', { detail: { source: 'live', previous } }));
        }
        return true;
    }

    /**
     * The order of people of the tree's research, and with it its first person
     * (`source`: the same tree as the research has it). Nothing else changes:
     * no undo step and no backup. True when the order changed.
     */
    takePersonOrder(treeId: TreeId, source: StromData): boolean {
        if (this.currentTreeId !== treeId || this.isFrozen()) return false;
        const persons = personsInOrderOf(this.data, source);
        if (!persons) return false;
        const previous = this.data;
        this.data = { ...this.data, persons };
        this.saveQuietWrite();
        CrossTree.invalidateCacheForTree(treeId);
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent<DataChangedDetail>('strom:data-changed', { detail: { source: 'live', previous } }));
        }
        return true;
    }

    /**
     * Apply a collaboration change packet straight onto the current tree as a
     * single undoable step (the "Accept" path). Goes through the same
     * begin/commitMutation choke point as every other edit, so one Ctrl+Z
     * reverts the whole acceptance. The caller surfaces its own result toast.
     * `sent`: the share as it was sent (its stored baseline), to know whose a shortened place is.
     */
    applyChangePacketDirect(packet: ChangePacket, sent: StromData | null = null): void {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        const sender = packet.senderName || strings.share.unknownSender;
        this.beginMutation();
        this.data = applyPacketOntoData(this.data, packet, null, undefined, sent);
        this.commitMutation(strings.undo.applyChanges(sender), true);
        AuditLogManager.log(this.currentTreeId, 'data.import', strings.auditLog.appliedChanges(sender));
        if (this.currentTreeId) CrossTree.invalidateCacheForTree(this.currentTreeId);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
    }

    /**
     * Import data as a new tree
     * @param data The data to import
     * @param treeName Name for the new tree
     * @param opts.fromTree Made of a selection of another tree (not a file; spec 139 §4.2)
     * @param opts.arrival The first load of a research: the tree is made with its tie at once (0102)
     * @param opts.migrated `data` went through migrateData already
     * @returns The new tree's ID
     */
    async importAsNewTree(data: StromData, treeName: string, opts: { fromTree?: TreeMetadata['fromTree']; arrival?: ResearchArrival; migrated?: boolean } = {}): Promise<TreeId> {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        const migratedData = opts.migrated ? data : migrateData(data);
        const treeId = TreeManager.createTreeFromImport(migratedData, treeName, !opts.fromTree, opts.fromTree, opts.arrival);
        // A copy of the sample tree (its JSON) is the sample tree too.
        TreeManager.markDemoTree(treeId, migratedData);
        this.currentTreeId = treeId;
        this.data = migratedData;
        // Remove empty default tree(s) after import
        await this.removeEmptyDefaultTree();
        // Invalidate cross-tree cache when new tree is imported
        CrossTree.invalidateCache();
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
        window.dispatchEvent(new CustomEvent('strom:tree-switched'));
        return treeId;
    }

    /**
     * Create a new empty tree
     * @param name Tree name
     * @returns The new tree's ID
     */
    createNewTree(name: string): TreeId {
        this.rollbackEditSession();   // whole-data replacement ends a staged dialog
        const treeId = TreeManager.createTree(name);
        this.currentTreeId = treeId;
        TreeManager.setActiveTree(treeId);
        this.data = this.createEmptyData();
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
        window.dispatchEvent(new CustomEvent('strom:tree-switched'));
        return treeId;
    }

    /**
     * Remove the auto-created default tree if it's still empty and untouched.
     * Only deletes the first tree if it has 0 persons and still has the default name.
     */
    private async removeEmptyDefaultTree(): Promise<void> {
        const trees = TreeManager.getTrees();
        if (trees.length < 2) return; // Need at least the default + imported tree

        const first = trees[0];
        if (first.personCount !== 0) return;

        // Only remove if it still has the default name (not renamed by user)
        // — in ANY UI language (the tree may predate a language switch).
        const defaultNames = SUPPORTED_LANGUAGES.map(l => getStringsForLang(l.code).treeManager.defaultTreeName);
        if (!defaultNames.includes(first.name)) return;

        await TreeManager.deleteTree(first.id);
    }

    // ==================== EXPORT/IMPORT ====================

    async exportJSON(privacyMode: PrivacyMode = 'full', content: boolean | ContentOptions = false): Promise<void> {
        // The pooled images are read as the file is written (image-stream.ts), never the tree expanded.
        const out = await outputInParts(() => this.contentRevision, this.data, privacyMode, 'html', {}, content);
        const { blob } = await jsonFileWithImages(out, { indent: 2 });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'family-tree.json';
        a.click();
        URL.revokeObjectURL(a.href);
    }

    /**
     * Export a specific tree's data as JSON file
     * @param treeId The tree to export
     * @param password Optional password for encryption
     */
    /**
     * Build the JSON text for a tree's ATTACHED working file (File System
     * Access). This is the full tree (no privacy stripping — it is your own
     * working copy), encrypted with the current session when encryption is on
     * (mirrors saveTreeData / snapshots). Throws 'locked' when encryption is
     * enabled but the session is locked. The unencrypted content is byte-for-byte
     * the same as a full JSON download.
     */
    async buildAttachedFileJson(treeId: TreeId): Promise<string> {
        const body = (await this.buildAttachedFile(treeId)).body;
        return typeof body === 'string' ? body : body.text();
    }

    /**
     * buildAttachedFileJson as the file's body with the data the file carries
     * (its pictures count as copied; their pooled references kept). Without
     * encryption a Blob whose images are read as it is written
     * (image-stream.ts); encrypted, the text sealed whole (images expanded).
     */
    async buildAttachedFile(treeId: TreeId): Promise<{ body: string | Blob; data: StromData }> {
        const data = await storedTreeWithRefs(treeId);
        if (!data) throw new Error('no tree data');

        const { SettingsManager } = await import('./settings.js');
        if (SettingsManager.isEncryptionEnabled()) {
            const { CryptoSession } = await import('./crypto.js');
            if (!CryptoSession.isUnlocked()) throw new Error('locked');
            const encrypted = await CryptoSession.encrypt(JSON.stringify(await expandedData(data), null, 2));
            return { body: JSON.stringify(encrypted, null, 2), data };
        }
        return { body: (await jsonFileWithImages(data, { indent: 2 })).blob, data };
    }

    /** Download a tree as JSON; returns the file name (null when there is no tree). */
    async exportTreeJSON(treeId: TreeId, password?: string | null, privacyMode: PrivacyMode = 'full', content: boolean | ContentOptions = false): Promise<string | null> {
        // The pooled images stay references until the file is written (image-stream.ts).
        const rawTreeData = await storedTreeWithRefs(treeId);
        if (!rawTreeData) return null;

        const treeData = await outputInParts(() => this.contentRevision, rawTreeData, privacyMode, 'html', {}, content);
        // Ensure version is set
        treeData.version = STROM_DATA_VERSION;

        const treeMeta = TreeManager.getTreeMetadata(treeId);
        // A faithful export of a research tree names the research and its
        // version (Strom Research reads it; our import restores the tie).
        const { isFaithfulExport } = await import('./research-link.js');
        if (treeMeta?.research && isFaithfulExport(privacyMode, resolveContentOptions(content))) {
            (treeData as StromData & { research?: { id: string; head?: string; transcripts?: string } }).research = {
                id: treeMeta.research.id,
                ...(treeMeta.research.head ? { head: treeMeta.research.head } : {}),
                ...(treeMeta.research.transcripts === 'evidence' ? { transcripts: 'evidence' } : {}),
            };
        }
        const treeName = treeMeta?.name || 'family-tree';
        const safeName = safeFileName(treeName, 'family-tree');

        let blob: Blob;
        if (password) {
            // Sealed whole: the text encrypted at once, its images expanded.
            const { encrypt } = await import('./crypto.js');
            const encrypted = await encrypt(JSON.stringify(await expandedData(treeData)), password);
            blob = new Blob([JSON.stringify(encrypted, null, 2)], { type: 'application/json' });
        } else {
            blob = (await jsonFileWithImages(treeData, { indent: 2 })).blob;
        }

        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${safeName || 'family-tree'}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        if (privacyMode === 'full') TreeManager.noteFileCopy([treeId], { [treeId]: treeData });
        return a.download;
    }

    async exportFocusedJSON(visiblePersonIds: Set<PersonId>, password?: string | null, privacyMode: PrivacyMode = 'full', content: boolean | ContentOptions = false, fileName = 'family-tree-focus.json', defaultPersonId?: PersonId): Promise<void> {
        // Self-consistent slice (glue + cleaned relations + pruned sources),
        // shared with "make a tree from this view".
        // The pooled images stay references until the file is written (image-stream.ts).
        const sliced = extractSubtree(this.data, visiblePersonIds);
        // A person's family tree (spec 093 §10) opens on the person.
        if (defaultPersonId && sliced.persons[defaultPersonId]) sliced.defaultPersonId = defaultPersonId;
        // The research texts of the cut name no living person of the tree outside it either (spec 163 K1.4).
        const focusedData = await outputInParts(() => this.contentRevision, {
            version: STROM_DATA_VERSION,
            ...sliced,
        }, privacyMode, 'html', { whole: this.data }, content);

        let blob: Blob;
        if (password) {
            // Sealed whole: the text encrypted at once, its images expanded.
            const { encrypt } = await import('./crypto.js');
            const encrypted = await encrypt(JSON.stringify(await expandedData(focusedData)), password);
            blob = new Blob([JSON.stringify(encrypted, null, 2)], { type: 'application/json' });
        } else {
            blob = (await jsonFileWithImages(focusedData, { indent: 2 })).blob;
        }

        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(a.href);
    }

    /**
     * Merge two persons into one, keeping the first person
     * @param keepId The person to keep
     * @param removeId The person to merge into keepId (will be deleted)
     * @param resolvedFields Field values to apply (already resolved conflicts)
     * @param partnershipResolutions How to handle conflicting partnerships
     * @param extra.nameVariants Forms of the name not taken, kept as other forms of the kept person's name
     * @returns true if successful
     */
    mergePersons(
        keepId: PersonId,
        removeId: PersonId,
        resolvedFields: { [key: string]: string | undefined },
        partnershipResolutions: Map<PartnershipId, 'merge' | 'keep_both'>,
        sharedChoices: PersonMergeShareChoices = {},
        extra: { nameVariants?: readonly string[] } = {},
    ): boolean {
        const keepPerson = this.data.persons[keepId];
        const removePerson = this.data.persons[removeId];

        if (!keepPerson || !removePerson || keepId === removeId) {
            return false;
        }
        // Shared events both are in, or one is in while the other has the same
        // event of its own (spec 085 §7) — read before anything moves.
        const shareRows = personMergeShares(this.data, keepId, removeId);

        this.beginMutation();

        // Capture names and changes before merge for audit log
        const removedName = auditPersonName(removePerson);
        const keptName = auditPersonName(keepPerson);
        const mergeDetails: string[] = [];
        if (resolvedFields.firstName !== undefined && resolvedFields.firstName !== keepPerson.firstName) mergeDetails.push(`${strings.labels.firstName}: ${resolvedFields.firstName}`);
        if (resolvedFields.lastName !== undefined && resolvedFields.lastName !== keepPerson.lastName) mergeDetails.push(`${strings.labels.lastName}: ${resolvedFields.lastName}`);
        if (resolvedFields.birthDate !== undefined && resolvedFields.birthDate !== (keepPerson.birthDate || '')) mergeDetails.push(`${strings.labels.birthDate}: ${resolvedFields.birthDate || '–'}`);
        if (resolvedFields.birthPlace !== undefined && resolvedFields.birthPlace !== (keepPerson.birthPlace || '')) mergeDetails.push(`${strings.labels.birthPlace}: ${resolvedFields.birthPlace || '–'}`);
        if (resolvedFields.deathDate !== undefined && resolvedFields.deathDate !== (keepPerson.deathDate || '')) mergeDetails.push(`${strings.labels.deathDate}: ${resolvedFields.deathDate || '–'}`);
        if (resolvedFields.deathPlace !== undefined && resolvedFields.deathPlace !== (keepPerson.deathPlace || '')) mergeDetails.push(`${strings.labels.deathPlace}: ${resolvedFields.deathPlace || '–'}`);

        // The kept person as it was: a fact taken over from the removed one
        // keeps that one's import mark (carryMergedImports below).
        const keepBefore = structuredClone(keepPerson);

        // 1. Apply resolved field values
        if (resolvedFields.firstName !== undefined) keepPerson.firstName = resolvedFields.firstName;
        if (resolvedFields.lastName !== undefined) keepPerson.lastName = resolvedFields.lastName;
        if (resolvedFields.birthDate !== undefined) keepPerson.birthDate = resolvedFields.birthDate || undefined;
        if (resolvedFields.birthPlace !== undefined) keepPerson.birthPlace = resolvedFields.birthPlace || undefined;
        if (resolvedFields.deathDate !== undefined) keepPerson.deathDate = resolvedFields.deathDate || undefined;
        if (resolvedFields.deathPlace !== undefined) keepPerson.deathPlace = resolvedFields.deathPlace || undefined;
        // The forms of the name not taken (spec 178 §9): other forms of the kept person's name, each once.
        for (const form of extra.nameVariants ?? []) {
            const v = form.trim();
            if (!v || (keepPerson.nameVariants ?? []).some(x => x.toLowerCase() === v.toLowerCase())) continue;
            keepPerson.nameVariants = [...(keepPerson.nameVariants ?? []), v];
        }
        // The note: the value chosen in the dialog, else both texts, each part once.
        const notes = resolvedFields.notes !== undefined
            ? resolvedFields.notes || undefined
            : mergeNoteText(keepPerson.notes, removePerson.notes);
        if (notes) keepPerson.notes = notes;
        else delete keepPerson.notes;
        // What the register adds to the birth and death: the kept person's own
        // wins, the removed one's fills a gap.
        // The titles of the name and the surname after marriage likewise.
        const keptMarried = keepPerson.marriedSurname;
        for (const key of ['birthAddress', 'birthAge', 'deathCause', 'deathAge', 'deathAddress', 'titleBefore', 'titleAfter', 'marriedSurname'] as const) {
            if (!keepPerson[key] && removePerson[key]) keepPerson[key] = removePerson[key];
        }
        // Which surname the person goes by travels with the married surname:
        // the removed one's choice comes along when its married surname did,
        // or is the kept one's too and the kept one made no choice.
        keepPerson.primaryName = mergedPrimaryName(keepPerson, removePerson, keptMarried);
        if (!keepPerson.primaryName) delete keepPerson.primaryName;
        // The married name's own given names come with the married surname they belong to.
        if (!keptMarried && keepPerson.marriedSurname && removePerson.marriedFirstName) keepPerson.marriedFirstName = removePerson.marriedFirstName;

        // Every detail only the removed person has fills the kept person's gap
        // (the dialog asks only where both have a value, 1210 N1).
        fillMergeGaps(keepPerson, removePerson, keepBefore);

        // Clear placeholder status if we have a real name now
        if (keepPerson.firstName && keepPerson.firstName !== '?') {
            keepPerson.isPlaceholder = false;
        }

        // 2. Transfer parentIds (max 2 parents)
        for (const parentId of removePerson.parentIds) {
            if (!keepPerson.parentIds.includes(parentId) && keepPerson.parentIds.length < 2) {
                keepPerson.parentIds.push(parentId);
                // Update parent's childIds
                const parent = this.data.persons[parentId];
                if (parent && !parent.childIds.includes(keepId)) {
                    parent.childIds.push(keepId);
                }
            }
        }

        // 3. Transfer childIds and update children's parentIds
        for (const childId of removePerson.childIds) {
            if (!keepPerson.childIds.includes(childId)) {
                keepPerson.childIds.push(childId);
            }
            // Update child's parentIds to point to keepPerson
            const child = this.data.persons[childId];
            if (child) {
                const removeIdx = child.parentIds.indexOf(removeId);
                if (removeIdx >= 0) {
                    if (!child.parentIds.includes(keepId)) {
                        child.parentIds[removeIdx] = keepId;
                    } else {
                        // keepId already in parentIds, just remove removeId
                        child.parentIds.splice(removeIdx, 1);
                    }
                }
                // parentRelTypes is keyed by parent id — re-key removeId → keepId
                // (an existing keepId entry wins)
                const relType = child.parentRelTypes?.[removeId];
                if (relType !== undefined) {
                    delete child.parentRelTypes![removeId];
                    if (!(keepId in child.parentRelTypes!)) {
                        child.parentRelTypes![keepId] = relType;
                    }
                    if (Object.keys(child.parentRelTypes!).length === 0) {
                        delete child.parentRelTypes;
                    }
                }
            }
        }

        // 4. Handle partnerships - find conflicts first
        const keepPartnerIds = new Map<PersonId, PartnershipId>();
        for (const pid of keepPerson.partnerships) {
            const p = this.data.partnerships[pid];
            if (p) {
                const partnerId = p.person1Id === keepId ? p.person2Id : p.person1Id;
                keepPartnerIds.set(partnerId, pid);
            }
        }

        // The removed person's partners, for their order of marriages after the merge (spec 152 §6).
        const mergedPartnerIds = removePerson.partnerships.map(uid => this.data.partnerships[uid])
            .filter((u): u is Partnership => !!u).map(u => (u.person1Id === removeId ? u.person2Id : u.person1Id));
        for (const removePartnershipId of [...removePerson.partnerships]) {
            const removePartnership = this.data.partnerships[removePartnershipId];
            if (!removePartnership) continue;

            const partnerId = removePartnership.person1Id === removeId
                ? removePartnership.person2Id
                : removePartnership.person1Id;

            // Check if keepPerson already has a partnership with this partner
            const existingPartnershipId = keepPartnerIds.get(partnerId);

            if (existingPartnershipId) {
                // Conflict - partnership with same partner exists
                // Keyed by either side's union: the person-merge dialog keys its
                // answer by the kept union, other callers by the removed one.
                const resolution = partnershipResolutions.get(removePartnershipId)
                    ?? partnershipResolutions.get(existingPartnershipId);

                if (resolution === 'merge') {
                    // Merge partnerships - transfer children and data
                    const existingPartnership = this.data.partnerships[existingPartnershipId];
                    if (existingPartnership) {
                        keepSaidCouple(existingPartnership, removePartnership);
                        // Transfer children from remove partnership
                        for (const childId of removePartnership.childIds) {
                            if (!existingPartnership.childIds.includes(childId)) {
                                existingPartnership.childIds.push(childId);
                            }
                        }
                        // Optionally merge partnership info if existing doesn't have it
                        if (!existingPartnership.startDate && removePartnership.startDate) {
                            existingPartnership.startDate = removePartnership.startDate;
                        }
                        if (!existingPartnership.startPlace && removePartnership.startPlace) {
                            existingPartnership.startPlace = removePartnership.startPlace;
                        }
                        if (!existingPartnership.endDate && removePartnership.endDate) {
                            existingPartnership.endDate = removePartnership.endDate;
                        }
                        if (!existingPartnership.endPlace && removePartnership.endPlace) {
                            existingPartnership.endPlace = removePartnership.endPlace;
                        }
                        if (!existingPartnership.address && removePartnership.address) {
                            existingPartnership.address = removePartnership.address;
                        }
                        // The removed person's age at the wedding is the kept one's now.
                        for (const [pid, age] of Object.entries(removePartnership.ages ?? {})) {
                            const key = pid === removeId ? keepId : pid;
                            if (!existingPartnership.ages?.[key]) existingPartnership.ages = { ...(existingPartnership.ages ?? {}), [key]: age };
                        }
                        // The couple's note: both texts, each part once.
                        const note = mergeNoteText(existingPartnership.note, removePartnership.note);
                        if (note !== existingPartnership.note) existingPartnership.note = note;
                        // The couple's events (banns, a census…) come along.
                        if (removePartnership.events?.length) {
                            existingPartnership.events = [...(existingPartnership.events ?? []), ...removePartnership.events];
                        }
                        // The family's ids in the loaded files: those of both records.
                        mergeOriginalIds(existingPartnership, removePartnership);
                    }
                    // Delete the duplicate partnership
                    const partner = this.data.persons[partnerId];
                    if (partner) {
                        partner.partnerships = partner.partnerships.filter(pid => pid !== removePartnershipId);
                    }
                    // The couple's photo: the kept union's, else the removed one's (spec 107).
                    if (existingPartnership) foldUnionPhoto(this.data, removePartnership, existingPartnership);
                    else unlinkPortraitsFromUnion(this.data, removePartnershipId);
                    delete this.data.partnerships[removePartnershipId];
                } else {
                    // keep_both - transfer the partnership to keepPerson (rare case)
                    if (removePartnership.person1Id === removeId) {
                        removePartnership.person1Id = keepId;
                    } else {
                        removePartnership.person2Id = keepId;
                    }
                    if (!keepPerson.partnerships.includes(removePartnershipId)) {
                        keepPerson.partnerships.push(removePartnershipId);
                    }
                }
            } else {
                // No conflict - just transfer the partnership
                if (removePartnership.person1Id === removeId) {
                    removePartnership.person1Id = keepId;
                } else {
                    removePartnership.person2Id = keepId;
                }
                if (!keepPerson.partnerships.includes(removePartnershipId)) {
                    keepPerson.partnerships.push(removePartnershipId);
                }
            }
        }

        // 4b. Ages recorded by person (the wedding, a couple's events) of the
        // removed person are the kept one's now.
        const rekeyAges = (ages: Record<string, string> | undefined): void => {
            if (!ages || ages[removeId] === undefined) return;
            if (ages[keepId] === undefined) ages[keepId] = ages[removeId];
            delete ages[removeId];
        };
        for (const partnership of Object.values(this.data.partnerships)) {
            rekeyAges(partnership.ages);
            for (const ev of partnership.events ?? []) rekeyAges(ev.ages);
        }

        // 5. Update all partnership childIds that reference removeId
        for (const partnership of Object.values(this.data.partnerships)) {
            const idx = partnership.childIds.indexOf(removeId);
            if (idx >= 0) {
                if (!partnership.childIds.includes(keepId)) {
                    partnership.childIds[idx] = keepId;
                } else {
                    partnership.childIds.splice(idx, 1);
                }
            }
        }

        // 6. Remove removeId from all parents' childIds
        for (const parentId of removePerson.parentIds) {
            const parent = this.data.persons[parentId];
            if (parent) {
                parent.childIds = parent.childIds.filter(cid => cid !== removeId);
            }
        }

        // 6b. Carry over the removed person's life events and source citations
        // (union) so neither is lost in the merge.
        if (removePerson.events && removePerson.events.length > 0) {
            if (!keepPerson.events) keepPerson.events = [];
            const seen = new Set(keepPerson.events.map(e => e.id));
            for (const ev of removePerson.events) {
                if (!seen.has(ev.id)) keepPerson.events.push(ev);
            }
        }
        // The merged person is in a shared event once; an own record of the
        // same event joins it unless the merge was told to keep it apart.
        const touchedShares = applyPersonMergeShares(this.data, keepPerson, shareRows, sharedChoices);
        // A citation only the removed person had keeps its own QUAY.
        for (const field of PERSON_CITATION_FIELDS) unionCitations(keepPerson, removePerson, field);
        // The removed person's files become the kept one's (a file both had is there once).
        for (const att of personMedia(this.data, removePerson.id)) {
            const moved: MediaPlace[] = [];
            for (const place of att.places) {
                const now: MediaPlace = placePersonId(place) === removePerson.id ? { ...place, personId: keepPerson.id } as MediaPlace : place;
                if (!moved.some(q => mediaPlaceKey(q) === mediaPlaceKey(now))) moved.push(now);
            }
            att.places = moved;
        }
        // Carry the removed person's own parent relationship types for parents
        // the kept person actually ended up with (keep's own entry wins).
        if (removePerson.parentRelTypes) {
            for (const [pid, type] of Object.entries(removePerson.parentRelTypes)) {
                if (!keepPerson.parentIds.includes(pid as PersonId)) continue;
                if (keepPerson.parentRelTypes?.[pid as PersonId] !== undefined) continue;
                if (!keepPerson.parentRelTypes) keepPerson.parentRelTypes = {};
                keepPerson.parentRelTypes[pid as PersonId] = type;
            }
        }

        // 6c. Remap event participants (godparents / witnesses) that pointed at
        // the removed person to the kept one. If the kept person already stands
        // in the same event with the same role, drop the now-duplicate row
        // instead of listing them twice.
        // Wedding witnesses and the people at a couple's events likewise.
        const participantLists = [
            ...Object.values(this.data.persons).flatMap(p => (p.events ?? []).map(e => e.participants)),
            ...Object.values(this.data.partnerships).flatMap(u => [u.participants, ...(u.events ?? []).map(e => e.participants)]),
        ];
        for (const parts of participantLists) {
            if (!parts) continue;
            for (const part of parts) {
                if (part.linkRejected?.includes(removeId)) {
                    part.linkRejected = [...new Set(part.linkRejected.map(pid => pid === removeId ? keepId : pid))];
                }
            }
            for (let i = parts.length - 1; i >= 0; i--) {
                if (parts[i].personId !== removeId) continue;
                const dupe = parts.some((q, j) =>
                    j !== i && q.personId === keepId && q.role === parts[i].role);
                if (dupe) parts.splice(i, 1);
                else parts[i].personId = keepId;
            }
        }

        // An own record of a part at the removed person's event (spec 085 §6)
        // now points at the kept one; a link to a couple merged away goes.
        for (const p of Object.values(this.data.persons)) {
            for (const ev of p.events ?? []) if (ev.roleAt?.personId === removeId) ev.roleAt.personId = keepId;
        }

        // 6d. Origin from a GEDCOM import (spec 066): facts and parent links
        // taken over from the removed person keep its marks; the children's
        // marks of the removed parent now name the kept one.
        carryMergedImports(keepPerson, keepBefore, removePerson, new Map());
        if (!keepPerson.importId && removePerson.importId) keepPerson.importId = removePerson.importId;
        for (const [pid, from] of Object.entries(removePerson.importedParents ?? {})) {
            if (keepPerson.parentIds.includes(pid as PersonId) && !keepBefore.parentIds.includes(pid as PersonId)) {
                (keepPerson.importedParents ??= {})[pid] = from;
            }
        }
        for (const child of Object.values(this.data.persons)) {
            const from = child?.importedParents?.[removeId];
            if (!from) continue;
            delete child.importedParents![removeId];
            if (child.parentIds.includes(keepId) && !child.importedParents![keepId]) child.importedParents![keepId] = from;
        }
        pruneImportOrigin(this.data);

        // 6e. Lists of people (spec 084 §7): the removed person's place in a
        // list passes to the kept one; the earlier date of coming into the tree stays.
        const addedAt = earlierAddedAt(keepPerson.addedAt, removePerson.addedAt);
        if (addedAt) keepPerson.addedAt = addedAt;
        onPersonsMerged(this.data, keepId, removeId);

        // 6f. A lineage's name given by hand under the removed person passes to the kept one (spec 207).
        const lineNames = this.data.lineageOverrides?.names;
        if (lineNames?.[removeId]) {
            const { [removeId]: name, ...rest } = lineNames;
            this.data.lineageOverrides = { ...this.data.lineageOverrides, names: { ...rest, [keepId]: rest[keepId] ?? name } };
        }

        // 7. Delete the removed person
        delete this.data.persons[removeId];
        // The research is told the number it knew is the kept person's now, not one deleted.
        this.noteResearchMerges(list => withMerged(list, removePerson.refn, keepPerson.refn));
        // The order of marriages (spec 152 §6): the kept person keeps its own,
        // the removed one's unions after it (never its order set by hand); a
        // partner left with one marriage has no order set by hand.
        this.tidyMarriageOrderMarks([keepId, ...mergedPartnerIds]);
        // A link of an own record of a part at a couple's event merged away goes (spec 085).
        // A share the merge left with one copy (the two persons were its only
        // ones) is an ordinary event.
        tidyShares(this.data, touchedShares);

        // Person merge has its own completion toast — no Undo toast.
        this.commitMutation(strings.undo.mergePersons(keptName), true);
        // Audit log
        AuditLogManager.log(
            this.currentTreeId, 'persons.merge',
            strings.auditLog.mergedPersons(removedName, keptName, mergeDetails.join(', '))
        );
        return true;
    }

    importJSON(event: Event): void {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const imported = JSON.parse(e.target?.result as string);

                // Check if data is encrypted
                const { isEncrypted, decrypt } = await import('./crypto.js');
                if (isEncrypted(imported)) {
                    // Close any open dialogs first
                    window.Strom?.UI?.closeImportDialog();
                    window.Strom?.UI?.closeTreeManagerDialog();

                    // Show password prompt for decryption
                    window.Strom?.UI?.showPasswordPrompt(async (password: string) => {
                        let data: StromData;
                        try {
                            data = JSON.parse(await decrypt(imported, password)) as StromData;
                        } catch (err) {
                            // Wrong password only when AES-GCM refused it (GitHub #13).
                            window.Strom?.UI?.showAlert(cryptoErrorText(err), 'error');
                            return;
                        }

                        // Check version compatibility
                        if (!window.Strom?.UI?.checkJsonVersionBeforeImport(data)) {
                            return;
                        }

                        this.beginMutation();
                        this.data = migrateData(data);
                        this.commitMutation(strings.undo.loadedData, true);
                        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
                    });
                    return;
                }

                // Check version compatibility before import
                if (!window.Strom?.UI?.checkJsonVersionBeforeImport(imported as StromData)) {
                    return;
                }

                this.beginMutation();
                this.data = migrateData(imported);
                this.commitMutation(strings.undo.loadedData, true);
                // Dispatch event for UI to re-render
                if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('strom:data-changed'));
            } catch (error) {
                // Use window.Strom.UI to avoid circular dependency
                window.Strom?.UI?.showAlert(strings.errors.invalidJson, 'error');
            }
        };
        reader.readAsText(file);

        // Reset input so same file can be re-imported
        input.value = '';
    }

    // ==================== VALIDATION REPAIR ====================

    /** Set of issue types that can be auto-fixed */
    private static readonly FIXABLE_TYPES = new Set([
        'orphanedParentRef',
        'orphanedChildRef',
        'orphanedPartnershipRef',
        'orphanedPartnerRef',
        'orphanedPartnershipChildRef',
        'orphanedParticipantRef',
        'missingChildRef',
        'missingParentRef',
        'missingPartnershipRef',
        'selfPartnership',
        'duplicatePartnership',
        'placeSpelling',
    ]);

    /**
     * Check if a validation issue type is auto-fixable
     */
    isFixableIssue(issue: ValidationIssue): boolean {
        return DataManagerClass.FIXABLE_TYPES.has(issue.type);
    }

    /**
     * Repair a single validation issue
     * @returns true if the issue was successfully repaired
     */
    repairValidationIssue(issue: ValidationIssue): boolean {
        let repaired = false;
        // Undo choke point: repairs are real data mutations.
        this.beginMutation();

        switch (issue.type) {
            case 'orphanedParentRef': {
                // Remove non-existent parent ID from person.parentIds
                const personId = issue.personIds?.[0];
                if (!personId) break;
                const person = this.data.persons[personId];
                if (!person) break;
                const before = person.parentIds.length;
                person.parentIds = person.parentIds.filter(id => this.data.persons[id] !== undefined);
                repaired = person.parentIds.length < before;
                break;
            }

            case 'orphanedChildRef': {
                // Remove non-existent child ID from person.childIds
                const personId = issue.personIds?.[0];
                if (!personId) break;
                const person = this.data.persons[personId];
                if (!person) break;
                const before = person.childIds.length;
                person.childIds = person.childIds.filter(id => this.data.persons[id] !== undefined);
                repaired = person.childIds.length < before;
                break;
            }

            case 'orphanedPartnershipRef': {
                // Remove non-existent partnership ID from person.partnerships
                const personId = issue.personIds?.[0];
                if (!personId) break;
                const person = this.data.persons[personId];
                if (!person) break;
                const before = person.partnerships.length;
                person.partnerships = person.partnerships.filter(id => this.data.partnerships[id] !== undefined);
                repaired = person.partnerships.length < before;
                break;
            }

            case 'orphanedPartnerRef': {
                // Delete partnership with non-existent partner
                const partnershipId = issue.partnershipIds?.[0];
                if (!partnershipId) break;
                const partnership = this.data.partnerships[partnershipId];
                if (!partnership) break;
                // Remove partnership ref from existing partners
                const p1 = this.data.persons[partnership.person1Id];
                const p2 = this.data.persons[partnership.person2Id];
                if (p1) p1.partnerships = p1.partnerships.filter(id => id !== partnershipId);
                if (p2) p2.partnerships = p2.partnerships.filter(id => id !== partnershipId);
                unlinkPortraitsFromUnion(this.data, partnershipId);
                delete this.data.partnerships[partnershipId];
                this.tidyMarriageOrderMarks([p1?.id, p2?.id]);
                repaired = true;
                break;
            }

            case 'orphanedPartnershipChildRef': {
                // Remove non-existent child ID from partnership.childIds
                const partnershipId = issue.partnershipIds?.[0];
                if (!partnershipId) break;
                const partnership = this.data.partnerships[partnershipId];
                if (!partnership) break;
                const before = partnership.childIds.length;
                partnership.childIds = partnership.childIds.filter(id => this.data.persons[id] !== undefined);
                repaired = partnership.childIds.length < before;
                break;
            }

            case 'orphanedParticipantRef': {
                // Drop the dangling personId from event participants of this
                // person; keep whatever written name the row still carries.
                // (The linked person is already gone, so its name cannot be
                // recovered here — the snapshot has to happen at delete time.)
                // A wedding witness (the issue names the partnership instead).
                const unionId = issue.partnershipIds?.[0];
                if (unionId) {
                    const union = this.data.partnerships[unionId];
                    for (const part of union ? partnershipParticipants(union) : []) {
                        if (part.personId && !this.data.persons[part.personId]) {
                            delete part.personId;
                            repaired = true;
                        }
                    }
                    break;
                }
                const personId = issue.personIds?.[0];
                if (!personId) break;
                const person = this.data.persons[personId];
                if (!person?.events) break;
                for (const event of person.events) {
                    for (const part of event.participants ?? []) {
                        if (part.personId && !this.data.persons[part.personId]) {
                            delete part.personId;
                            repaired = true;
                        }
                    }
                }
                break;
            }

            case 'missingChildRef': {
                // Parent is missing child in childIds - add it
                // personIds: [childId, parentId]
                const childId = issue.personIds?.[0];
                const parentId = issue.personIds?.[1];
                if (!childId || !parentId) break;
                const parent = this.data.persons[parentId];
                if (!parent) break;
                if (!parent.childIds.includes(childId)) {
                    parent.childIds.push(childId);
                    repaired = true;
                }
                break;
            }

            case 'missingParentRef': {
                // Child is missing parent in parentIds - add it
                // personIds: [parentId, childId]
                const parentId = issue.personIds?.[0];
                const childId = issue.personIds?.[1];
                if (!parentId || !childId) break;
                const child = this.data.persons[childId];
                if (!child) break;
                if (!child.parentIds.includes(parentId) && child.parentIds.length < 2) {
                    child.parentIds.push(parentId);
                    repaired = true;
                }
                break;
            }

            case 'missingPartnershipRef': {
                // Person is missing partnership ref - add it
                // personIds: [personId], partnershipIds: [partnershipId]
                const personId = issue.personIds?.[0];
                const partnershipId = issue.partnershipIds?.[0];
                if (!personId || !partnershipId) break;
                const person = this.data.persons[personId];
                if (!person) break;
                if (!person.partnerships.includes(partnershipId)) {
                    person.partnerships.push(partnershipId);
                    repaired = true;
                }
                break;
            }

            case 'placeSpelling': {
                // detail lists the spellings ("Děčín (2×)  ·  decin (1×)"); every
                // variant shares one key, so the first one gives it. Unify to
                // the most-used spelling (see src/places.ts).
                const firstSpelling = issue.detail?.split('  ·  ')[0]?.replace(/\s*\(\d+×\)$/, '');
                const key = firstSpelling ? placeKey(firstSpelling) : '';
                if (!key) break;
                const place = collectPlaces(this.data).get(key);
                if (!place) break;
                const { data: fixed, changed } = renamePlace(this.data, key, place.display);
                if (changed > 0) {
                    this.data = fixed;
                    repaired = true;
                }
                break;
            }

            case 'selfPartnership': {
                // Delete partnership where person1Id === person2Id
                const partnershipId = issue.partnershipIds?.[0];
                if (!partnershipId) break;
                const partnership = this.data.partnerships[partnershipId];
                if (!partnership) break;
                const person = this.data.persons[partnership.person1Id];
                if (person) {
                    person.partnerships = person.partnerships.filter(id => id !== partnershipId);
                }
                unlinkPortraitsFromUnion(this.data, partnershipId);
                delete this.data.partnerships[partnershipId];
                repaired = true;
                break;
            }

            case 'duplicatePartnership': {
                // Delete duplicate partnership (keep first, remove second)
                // partnershipIds: [keptId, duplicateId]
                const keptId = issue.partnershipIds?.[0];
                const duplicateId = issue.partnershipIds?.[1];
                if (!keptId || !duplicateId) break;
                const duplicate = this.data.partnerships[duplicateId];
                const kept = this.data.partnerships[keptId];
                if (!duplicate || !kept) break;
                keepSaidCouple(kept, duplicate);
                // Move children from duplicate to kept
                for (const childId of duplicate.childIds) {
                    if (!kept.childIds.includes(childId)) {
                        kept.childIds.push(childId);
                    }
                }
                // Remove duplicate ref from partners
                const dp1 = this.data.persons[duplicate.person1Id];
                const dp2 = this.data.persons[duplicate.person2Id];
                if (dp1) dp1.partnerships = dp1.partnerships.filter(id => id !== duplicateId);
                if (dp2) dp2.partnerships = dp2.partnerships.filter(id => id !== duplicateId);
                foldUnionPhoto(this.data, duplicate, kept);
                delete this.data.partnerships[duplicateId];
                this.tidyMarriageOrderMarks([dp1?.id, dp2?.id]);
                repaired = true;
                break;
            }
        }

        if (repaired) {
            this.commitMutation(strings.undo.repairedIssue);
            // Log the localized issue type (issue.message is English-only
            // diagnostic text) plus the people it concerned.
            const who = (issue.personIds ?? [])
                .map(id => this.data.persons[id])
                .filter(Boolean)
                .map(p => auditPersonName(p));
            const desc = translateValidationType(issue.type) + (who.length ? ` (${who.join(', ')})` : '');
            AuditLogManager.log(
                this.currentTreeId, 'data.repair',
                strings.auditLog.repairedIssue(desc)
            );
        } else {
            if (!this.batchActive) this.pendingBefore = null;   // nothing changed — drop the snapshot (inside a batch it is the batch's)
        }

        return repaired;
    }

    /**
     * Repair all fixable validation issues in batch
     * @returns number of issues repaired
     */
    repairAllFixableIssues(issues: ValidationIssue[]): number {
        const fixable = issues.filter(i => this.isFixableIssue(i));
        let count = 0;
        for (const issue of fixable) {
            if (this.repairValidationIssue(issue)) {
                count++;
            }
        }
        return count;
    }
}

// Export singleton instance
export const DataManager = new DataManagerClass();
// Names show by the shown tree's own default before Settings (spec 166 C23).
setTreeNameDisplaySource(() => DataManager.treeNameDisplay());

// The open tree's states take the references of its images once they are stored (spec 135, D6).
onImagesInterned((treeId, map) => DataManager.internImages(treeId as TreeId, map));
// The pool's cleanup keeps what those states name (spec 135, D7; a satellite's are asked by the main window).
registerMemoryImages(() => DataManager.imageIdsInMemory(true)?.ids ?? []);
registerOpenNotWhole(() => DataManager.notWholeTree());
