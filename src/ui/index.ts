/**
 * UI - User interface logic and modals
 * Handles context menus, relation dialogs, and form interactions
 */

import { DataManager, auditPersonName } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer, GenerationBand } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    PartnershipUpdates,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker,
    PlaceGeo,
    EventParticipant,
    Source
} from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { strings } from '../strings.js';
import { parseGedcom, convertToStrom, GedcomConversionResult, GedcomDecoding } from '../ged-parser.js';
import {
    validateJsonImport,
    ValidationResult,
    MergerUI,
    getCurrentMergeInfo,
    listMergeSessionsInfo,
    deleteMergeSession,
    renameMergeSession
} from '../merge/index.js';
import { PersonPicker } from '../person-picker.js';
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog, ViewMode, PrimaryName } from '../types.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { TreeComponent } from '../components.js';
import { AuditLogManager } from '../audit-log.js';

// Extracted method modules (composed onto UIClass at the bottom of this file).
import { contextMenuMethods } from './context-menu.js';
import { bottomSheetMethods } from './bottom-sheet.js';

import { personModalMethods } from './person-modal.js';
import { portraitActionsMethods, PendingPortrait } from './portrait-actions-ui.js';
import { portraitPickerMethods } from './portrait-picker-ui.js';
import { housePortraitMethods } from './house-portrait-ui.js';
import { houseWalkMethods } from './house-walk-ui.js';
import { openPhotoModel, type PhotoModel } from './person-photo-model.js';
import { personContinueMethods, type ContinuedPerson, type StashedWindow } from './person-continue-ui.js';
import { unionPhotoMethods } from './union-photo-ui.js';
import { personEventsMethods } from './person-events.js';
import { sharedEventMethods } from './shared-event-ui.js';
import { sharedLineMethods } from './shared-line-ui.js';
import { derivedRowsMethods } from './derived-rows-ui.js';
import { nameLinkMethods } from './name-link-ui.js';
import { sameEventJoinMethods } from './same-event-join-ui.js';
import { sharedUnifyMethods, type SharedUnifyState } from './shared-unify-ui.js';
import type { SharedDraft } from '../shared-event-editor.js';
import { coupleEventsMethods } from './couple-events-ui.js';
import { sourcesMethods, CitationContext, ExcerptDraft } from './sources.js';
import { attachmentsMethods } from './attachments-ui.js';
import { duplicateSuggestMethods } from './duplicate-suggest.js';
import { relationModalMethods } from './relation-modal.js';
import { dialogsMethods } from './dialogs.js';
import { relationshipsPanelMethods } from './relationships-panel.js';
import { marriageOrderDialogMethods } from './marriage-order-ui.js';
import { siblingSourcesMethods } from './sibling-sources.js';
import { searchMethods } from './search.js';
import { fulltextRevealMethods } from './fulltext-reveal.js';
import { fulltextResultsMethods } from './fulltext-results-ui.js';
import { fulltextResearchMethods } from './fulltext-research-ui.js';
import { importExportMethods, type AfterImportOptions } from './import-export.js';
import { mergeUiMethods } from './merge-ui.js';
import { mergeHistoryMethods } from './merge-history-ui.js';
import { encryptionUiMethods } from './encryption-ui.js';
import { healthErrorsMethods } from './tree-health-errors-ui.js';
import { treeHealthMethods } from './tree-health-ui.js';
import { treeHealthDialogMethods } from './tree-health-dialog-ui.js';
import { treeHealthFindingsMethods } from './tree-health-findings-ui.js';
import { treeManagementMethods } from './tree-management.js';
import { treeActionsMethods } from './tree-actions.js';
import { miscMethods } from './misc.js';
import { appModeMethods } from './app-mode.js';
import { browseModeMethods } from './browse-mode-ui.js';
import { kinshipUiMethods } from './kinship-ui.js';
import { archivesUiMethods } from './archives-ui.js';
import { personSourcesMethods } from './person-sources-ui.js';
import { personReadMethods } from './person-read-ui.js';
import { personPageMethods } from './person-page-ui.js';
import { researchActionsMethods } from './research-actions-ui.js';
import { storyCompareMethods } from './story-compare-ui.js';
import { cardFieldsUiMethods } from './card-fields-ui.js';
import { personResearchMethods } from './person-research-ui.js';
import { conflictDecideMethods } from './conflict-decide-ui.js';
import { conflictClaimsMethods } from './conflict-claims-ui.js';
import { hypothesisDecideMethods } from './hypothesis-decide-ui.js';
import { hypothesisWaitMethods } from './hypothesis-wait-ui.js';
import { hypothesisWaitingMethods } from './hypothesis-waiting-ui.js';
import { hypothesisMoveMethods } from './hypothesis-move-ui.js';
import { decideBulkMethods } from './decide-bulk-ui.js';
import { reviewWaitingMethods } from './review-waiting-ui.js';
import { queuePickMethods } from './queue-pick-ui.js';
import { conflictPanelMethods } from './conflict-panel-ui.js';
import { researchAdoptMethods } from './research-adopt-ui.js';
import { researchInstallMethods } from './research-install-ui.js';
import { researchDetachedMethods } from './research-detached-ui.js';
import { materialMethods } from './material-ui.js';
import { materialsMethods } from './materials-ui.js';
import { materialsWindowMethods } from './materials-window.js';
import { materialViewerMethods } from './material-viewer-ui.js';
import { materialActionsMethods } from './material-actions-ui.js';
import { materialSortMethods } from './material-sort-ui.js';
import { agentTaskMethods } from './agent-task-ui.js';
import { agentTaskChangesMethods } from './agent-task-changes-ui.js';
import { materialDetailsMethods } from './material-details-ui.js';
import { materialUsesMethods } from './material-uses-ui.js';
import { materialRegionsMethods } from './material-regions-ui.js';
import { photoRegionsEditMethods } from './photo-regions-edit.js';
import { photoRegionPickerMethods } from './photo-region-picker.js';
import { photoRegionsFindMethods } from './photo-regions-find-ui.js';
import { photoWhoMethods } from './photo-who-ui.js';
import { materialAttachMethods } from './material-attach-ui.js';
import { materialDeleteMethods } from './material-delete-ui.js';
import { sourceRetractMethods } from './source-retract-ui.js';
import { materialBulkMethods } from './material-bulk-ui.js';
import { sourceDocsMethods } from './source-docs-ui.js';
import { researchUpdateMethods } from './research-update-ui.js';
import { researchChangesMethods } from './research-changes-ui.js';
import { batchMethods } from './batch-ui.js';
import { phoneMethods } from './phone-ui.js';
import { deviceStartMethods } from './device-start-ui.js';
import { deviceConnMethods } from './device-conn-ui.js';
import { devicePhotosMethods } from './device-photos-ui.js';
import { deviceModeMethods } from './device-mode-ui.js';
import { phoneResearchMethods } from './phone-research-ui.js';
import { deviceAgentMethods } from './device-agent-ui.js';
import { deviceOfflineMethods } from './device-offline-ui.js';
import { deviceAnswersMethods } from './device-answers-ui.js';
import { deviceProgressMethods } from './device-progress-ui.js';
import { deviceDecideMethods } from './device-decide-ui.js';
import { deviceStoryMethods } from './device-story-ui.js';
import { readDocumentMethods } from './read-document-ui.js';
import { readProposeMethods } from './read-propose-ui.js';
import { researchImagesMethods } from './research-images-ui.js';
import { sourceConfirmMethods } from './source-confirm-ui.js';
import { sourceReadersMethods } from './source-readers-ui.js';
import { readSourceMethods } from './read-source-ui.js';
import { readHistoryMethods } from './read-history-ui.js';
import { evidenceUiMethods } from './evidence-ui.js';
import { rodViewMethods } from './rod-view.js';
import { selectionPickerMethods } from './selection-picker-ui.js';
import { familyAxesDialogMethods } from './family-axes-dialog.js';
import { mapScopeMethods } from './map-scope-ui.js';
import { scopeSegMethods } from './scope-seg-ui.js';
import { timelineScopeMethods } from './timeline-scope-ui.js';
import { treeOverviewMethods } from './tree-overview.js';
import { statsWindowMethods } from './tree-stats-ui.js';
import { personListsMethods } from './person-lists-ui.js';
import { itemListsMethods, openListInMaterials } from './item-lists-ui.js';
import { personListNewMethods } from './person-list-new-ui.js';
import { personListRuleMethods } from './person-list-rule-ui.js';
import { personListAddMethods } from './person-list-add.js';
import { personListAlertMethods } from './person-list-alert-ui.js';
import { browseStartMethods } from './browse-start-ui.js';
import { personListAgentMethods } from './person-list-agent-ui.js';
import { personListAgentDetailMethods } from './person-list-agent-detail.js';
import { cardSignalsUiMethods } from './card-signals-ui.js';
import { researchOverviewMethods } from './research-overview-ui.js';
import { liveSectionEditMethods } from './live-section-edit-ui.js';
import { researchWaitingWriteMethods } from './research-waiting-write-ui.js';
import { herePairMethods } from './here-pair-ui.js';
import { waitingTaskMethods } from './waiting-task-ui.js';
import { queueAnsweredMethods } from './queue-answered-ui.js';
import { waitingAnswerNowMethods } from './waiting-answer-now-ui.js';
import { researchBrowserMethods } from './research-browser-ui.js';
import { researchRemovedMethods } from './research-removed-ui.js';
import { researchDirectionsMethods } from './research-directions-ui.js';
import { researchDiaryMethods } from './research-diary-ui.js';
import { overviewWindowMethods } from './overview-window-ui.js';
import { agentWindowMethods } from './agent-window-ui.js';
import { directionFormMethods } from './direction-form-ui.js';
import { suggestBulkMethods } from './suggest-bulk-ui.js';
import { researchOffLineMethods } from './research-offline-ui.js';
import { queueWorkMethods } from './queue-work-dialog.js';
import { liveFollowMethods } from './live-follow-ui.js';
import { fanFollowMethods } from './fan-follow-ui.js';
import { mapFollowMethods } from './map-follow-ui.js';
import { followLegendMethods } from './follow-legend-ui.js';
import { researchEdgeUiMethods } from './research-edge-ui.js';
import { viewLinksUiMethods } from './view-links-ui.js';
import { viewLinksListMethods } from './view-links-list-ui.js';
import { exportImageMethods } from './export-image-ui.js';
import { viewPrintMethods } from './view-print-ui.js';
import { bookUiMethods } from './book-ui.js';
import { familyPagesMethods } from './family-pages-ui.js';
import { bookRodsUiMethods } from './book-rods-ui.js';
import { lineageEditUiMethods } from './lineage-edit-ui.js';
import { snapshotsUiMethods } from './snapshots-ui.js';
import { minimapMethods, MinimapTransform, WorldBox } from './minimap.js';
import { treeLegendMethods } from './tree-legend.js';
import { genLabelsMethods } from './gen-labels.js';
import { anniversariesUiMethods } from './anniversaries-ui.js';
import { slideshowMethods, type SlideshowRun } from './slideshow.js';
import { slideshowDialogMethods } from './slideshow-dialog.js';
import { slideshowFilesMethods } from './slideshow-files.js';
import { slideshowHousesMethods } from './slideshow-houses.js';
import { mapMethods, MapScope } from './map-ui.js';
import type { ViewScope } from '../view-scope.js';
import { mapPathMethods } from './map-path-ui.js';
import { mapLinesLegendMethods } from './map-lines-legend-ui.js';
import type { LineMode } from '../map-lines.js';
import { tableMethods } from './table-view/table-ui.js';
import { tableResearchMethods } from './table-view/table-research-ui.js';
import { placesManagerMethods } from './places-manager-ui.js';
import { housesMethods } from './houses-ui.js';
import { houseStateMethods } from './house-state-ui.js';
import { housePortraitSyncMethods } from './house-portrait-sync-ui.js';
import { houseMaterialMethods } from './house-material-ui.js';
import { houseRequestMethods } from './house-request-ui.js';
import { houseRereadMethods } from './house-reread-ui.js';
import { houseRegionsMethods } from './house-regions-ui.js';
import { houseSourceFormMethods } from './house-source-form-ui.js';
import { houseSourcesMethods } from './house-sources-ui.js';
import { housePageMethods, setHouseFamilyAdd } from './house-page-ui.js';
import { houseAddMethods } from './house-add-ui.js';
import { houseSameMethods } from './house-same-ui.js';
import { housesGalleryMethods } from './houses-gallery-ui.js';
import { mapHousesMethods } from './map-houses-ui.js';
import { placesResearchMethods } from './places-research-ui.js';
import { placesIdentifyMethods } from './places-identify-ui.js';
import { placeMenuMethods } from './place-menu-ui.js';
import { placesFindMethods } from './places-find-ui.js';
import { waitingPlacesMethods } from './waiting-places-ui.js';
import { waitingAsideMethods } from './waiting-aside-ui.js';
import { waitingImportMethods } from './waiting-import-ui.js';
import { waitingDeletedMethods } from './waiting-deleted-ui.js';
import { waitingMissingMethods } from './waiting-missing-ui.js';
import { waitingDecideMethods } from './waiting-decide-ui.js';
import type { PlaceStateFilter } from '../place-identity.js';
import type { PlacesSort } from '../places.js';
import type { PrivacyMark } from '../privacy.js';
import { splitMethods } from './split-ui.js';
import { structureMethods } from './structure-ui.js';
import { giftTreeMethods } from './gift-tree-ui.js';
import { structureSelectMethods } from './structure-select-ui.js';
import { splitFamiliesMethods } from './split-families-ui.js';
import { surnamesMethods } from './surnames-ui.js';
import { surnameSuggestMethods } from './surname-suggest-ui.js';
import { shareUiMethods } from './share-ui.js';
import { researchPromoMethods } from './research-promo-ui.js';
import { importNextMethods } from './import-next-ui.js';
import { personReliabilityMethods } from './person-reliability-ui.js';
import { verifyUiMethods } from './verify-ui.js';
import { factOriginMethods } from './fact-origin-ui.js';
import { exportGedcomMethods } from './export-gedcom-ui.js';
import { familyWizardMethods } from './family-wizard.js';
import { revealMethods } from './reveal.js';
import { pwaUiMethods } from './pwa-ui.js';
import { fileAccessMethods } from './file-access-ui.js';
import { fileCopyMethods } from './file-copy-ui.js';
import { researchUiMethods } from './research-ui.js';
import { researchSyncMethods } from './research-sync-ui.js';
import { historyMethods } from './history-ui.js';
import { historyKindsMethods } from './history-kinds-ui.js';
import { historyAlignMethods } from './history-align-ui.js';
import { sourceSplitMethods } from './source-split-ui.js';
import { qualityMethods } from './quality-ui.js';
import { researchFixesMethods } from './research-fixes-ui.js';
import { verifyPersonMethods } from './verify-person-ui.js';
import { duplicateVerdictsMethods } from './duplicate-verdicts-ui.js';
import { historyManageMethods } from './history-manage-ui.js';
import { historyDetailMethods } from './history-detail-ui.js';
import { historyPickMethods } from './history-pick-ui.js';
import { historyMapMethods } from './history-map-ui.js';
import { historyPlaceMethods } from './history-place-ui.js';
import { historyCardMethods } from './history-card-ui.js';
import { timelineHistoryMethods } from './timeline-history-ui.js';
import { timelineDetailMethods } from './timeline-detail-ui.js';
import { timelineZoomMethods } from './timeline-zoom-ui.js';
import { researchOthersMethods } from './research-others-ui.js';
import { researchLiveMethods } from './research-live-ui.js';
import { researchFollowMethods } from './research-follow-ui.js';
import { originalsMethods } from './originals-ui.js';
import { researchTreeSettingsMethods } from './research-tree-settings-ui.js';
import { archivesSettingsMethods } from './archives-settings-ui.js';
import { archivesSignMethods } from './archives-sign-ui.js';
import { handoverAcceptMethods } from './handover-accept-ui.js';
import { handoverAskMethods } from './handover-ask-ui.js';
import { handoverReviewMethods } from './handover-review-ui.js';
import { handoverDecideMethods } from './handover-decide-setting-ui.js';
import { handoverAutoMethods } from './handover-auto-ui.js';
import { handoverGiveMethods } from './handover-give-ui.js';
import { handoverRecipientMethods } from './handover-recipient-ui.js';
import { handoverReturnMethods } from './handover-return-ui.js';
import { researchLoadMethods } from './research-load-ui.js';
import { tourMethods, TourStepDef } from './tour.js';
import { releaseNotesMethods } from './release-notes-ui.js';
import { helpMethods } from './help-ui.js';
import { helpAskMethods } from './help-ask-ui.js';
import { showcaseOpenMethods } from './showcase-open-ui.js';
// View mode on the screens (spec 153 §4–§6): redrawn on strom:browse-changed.
import { browseScreensMethods } from './browse-screens-ui.js';
import { setUIGetter } from '../ui-ref.js';
import { setHouseFactsSource } from '../item-list-rules.js';
import { setMediaFilesSource } from '../item-list-rules-media.js';
import { setHouseResearchSource } from '../validation.js';

export class UIClass {
    currentId: PersonId | null = null;
    relationContext: RelationContext | null = null;
    contextMenu: HTMLElement | null = null;
    contextMenuCloseHandler: ((e: Event) => void) | null = null;
    /** The open flyout of a person menu row ("Research ›", "More ›"). */
    contextSubmenu: HTMLElement | null = null;
    crossTreeChooser: HTMLElement | null = null;
    crossTreeChooserCloseHandler: ((e: Event) => void) | null = null;
    bottomSheet: HTMLElement | null = null;
    /** What had focus when the sheet opened: it gets it back on close. */
    bottomSheetTrigger: HTMLElement | null = null;
    /** Called when the open sheet closes (the fan's sector menu puts the focus back on its sector). */
    bottomSheetOnClose: (() => void) | null = null;
    linkMode = false;
    gedcomResult: GedcomConversionResult | null = null;
    /** This GEDCOM import brings images (null until the result dialog decides). */
    gedcomImportImages: boolean | null = null;
    /** Raw bytes of the GEDCOM file in the result dialog (another encoding re-reads them). */
    gedcomRawBuffer: ArrayBuffer | null = null;
    /** How the GEDCOM file in the result dialog was decoded. */
    gedcomDecoding: GedcomDecoding | null = null;
    /** The encoding being read again (C53), while its select is locked. */
    gedcomEncodingReading: string | null = null;
    /** The GEDCOM file of the result dialog as picked: its name, sha256 and the day it was loaded (spec 066). */
    gedcomFileInfo: { name: string; sha: string; at: string } | null = null;
    /** A new tree from a GEDCOM file waits for the import dialog's OK: the file's import record. */
    pendingGedcomImport: { importId?: string } | null = null;
    /** The name of the JSON file read last (readJsonImportText): a new tree of it names it (spec 139 §7.2). */
    jsonImportFileName: string | null = null;
    /** A new tree from a JSON file waits for the import dialog's OK: the file's name. */
    importTreeFileName: string | null = null;
    /** What the last import brought (the import summary reads it). */
    lastImport: ({ treeId: TreeId } & AfterImportOptions) | null = null;
    /** State of the optional checkbox of the last showChoice() dialog. */
    choiceCheckboxChecked = false;
    /** The source catalog's filter ("Transcription not verified" from Research for this tree). */
    sourcesFilter: 'all' | 'unverifiedTranscript' | 'imageHeld' = 'all';
    saveCurrentCallback: (() => void) | null = null;
    relationPicker: PersonPicker | null = null;
    toolbarSearchPicker: PersonPicker | null = null;

    // Tree management state
    renameTreeId: TreeId | null = null;
    importTreeData: StromData | null = null;
    /** The `research` tie named by the JSON file being imported (restored on the new tree). */
    pendingImportResearch: { id: string; head?: string } | null = null;
    /** The mark of the JSON file being imported when it is a protected one (spec 151 §13). */
    pendingImportPrivacy: PrivacyMark | null = null;
    exportTargetTreeId: TreeId | null = null;
    defaultPersonTreeId: TreeId | null = null;
    snapshotsTreeId: TreeId | null = null;
    defaultPersonPicker: PersonPicker | null = null;

    // Encryption state
    passwordPromptCallback: ((password: string) => void) | null = null;
    passwordPromptCallbackManagesDialog: boolean = false;  // If true, callback handles dialog close
    passwordPromptOnCancel: (() => void) | null = null;    // Called once when the prompt is cancelled
    onLocalDataUnlocked: (() => Promise<void>) | null = null;  // Set by main.ts: reload + first render after unlock
    lockedDataReopen: (() => void) | null = null;          // The prompt the Unlock action reopens (null = default)
    failedTreeBackups: { treeId: TreeId; any: boolean; remains: { persons: number; of: number } | null } | null = null;   // The open tree gone or damaged: its backups, what is left of it
    newerNoticeTreeId: TreeId | null = null;               // The newer app's tree the read-only bar was raised for
    exportPasswordCallback: ((password: string | null) => unknown) | null = null;
    // Per-category byte sizes of the tree in the open export dialog, measured
    // once when the dialog opens so toggling a content checkbox never
    // re-stringifies the whole tree (see readExportContentSizes).
    exportContentSizes: { base: number; photos: number; attachments: number; excerpts: number; notes: number; sources: number } | null = null;
    pendingEncryptedData: EncryptedData | null = null;
    pendingEncryptedImport: EncryptedData | null = null;

    // Dialog stack for ESC navigation (child -> parent)
    dialogStack: string[] = [];
    /**
     * Escape handler of the open promise-based alert/confirm/prompt: settles
     * its promise (cancel) and closes it. Null when none is open.
     */
    confirmEscape: (() => void) | null = null;

    // Undo toast (raised after each single user mutation).
    undoToastEl: HTMLElement | null = null;
    undoToastTimer: ReturnType<typeof setTimeout> | null = null;

    // Embedded mode state
    appMode: AppMode = 'pwa';
    lastExportTime: number = Date.now();
    lastChangeTime: number = 0;

    // Track if import is coming from tree manager
    importFromTreeManager: boolean = false;

    // Person modal: snapshot of original values for unsaved changes detection
    personModalSnapshot: {
        firstName: string; lastName: string; gender: string;
        birthDate: string; birthPlace: string; deathDate: string; deathPlace: string;
        notes: string;
        /** Raw comma-separated field value, as typed. */
        nameVariants: string;
        refn: string;
        question: string;
        /** The contact's e-mails as typed (comma-separated). */
        emails: string;
        /** Quick-entry event fields (occupation note / residence place / denomination note). */
        occupation: string;
        residence: string;
        religion: string;
        /** The narrative fields, as typed. */
        storyTitle: string;
        storyText: string;
        /** "Deceased" checkbox state when the form opened. */
        deceased: boolean;
        /** Photo data URL in the preview when the form opened ('' = none). */
        photo: string;
        /** House, cause and age of the birth and death, joined (personDetailsSnapshot). */
        details: string;
    } | null = null;
    /** Person modal: the married-surname suggestion hidden with × in the open form (saved as Person.dismissedMarriedSuggestion). */
    marriedSuggestionDismissed: string | null = null;
    /** Person modal: the married-surname field was opened in this form ("+ married surname", or it held a value). */
    marriedSurnameOpened: boolean = false;
    /**
     * Person modal: which surname the person goes by, as chosen in the open
     * form (Person.primaryName); undefined = no choice. Starts as the
     * person's own (primaryNameInitial) — only a change of it is saved.
     */
    primaryNameDraft: PrimaryName | undefined = undefined;
    primaryNameInitial: PrimaryName | undefined = undefined;
    /**
     * Person modal: the portrait from the editor in the preview, with the
     * whole photo or the attachment it was cut from and its crop — the
     * portrait's source on Save (spec 107 §1, §2, §4); dropped on the next open.
     */
    pendingPortrait: PendingPortrait | null = null;
    /**
     * Person modal: the portrait saved at once from the editor (spec 178 §13)
     * and the file it is cut from — "Portrait saved" under the photo while
     * the preview shows it; dropped on the next open.
     */
    portraitSavedNote: { photo: string; file: string | null } | null = null;
    /**
     * Person modal: its portrait as a value of its own (spec 116 I2) — never
     * read from the preview; Save writes it only when changed in the dialog.
     */
    photoModel: PhotoModel = openPhotoModel(null, undefined);
    /** Person modal: the person the open window was created with and went on editing ("… and continue", spec 200). */
    continuedNew: ContinuedPerson | null = null;
    /** The windows waiting under a new relative's edit window (spec 200 §5), the nearest one last. */
    personStash: StashedWindow[] = [];
    /** Relation modal: the photo of the new relative and its source. */
    relPhotoModel: PhotoModel = { value: undefined, touched: false, key: null };
    relPendingPortrait: PendingPortrait | null = null;
    /** Person modal: listening to images that come after the tree (once). */
    personModalImagesWired: boolean = false;
    /** Relationships panel: couple's photos changed in its session — no longer waited for once it is saved. */
    relPhotoDrops: Set<import('../image-loads.js').FieldKey> = new Set();
    /** Relationships panel: listening to images that come after the tree (once). */
    relImagesWired: boolean = false;

    // Debounce timer for the live search filter/highlight.
    searchFilterTimer: ReturnType<typeof setTimeout> | null = null;
    /** Tree the current search query/filters belong to (reset on tree switch). */
    searchTreeId: string | null = null;

    // Life-events editor state: the event being edited, or null when adding.
    editingEventId: string | null = null;
    /**
     * Set while the editor holds a couple's event (banns, a census…) instead
     * of a person's: the partnership it belongs to. editingEventId is then the
     * couple event's id.
     */
    coupleEventPartnershipId: PartnershipId | null = null;
    /** Partnerships whose events list is expanded on a phone (until the panel closes). */
    expandedCoupleEvents: Set<string> = new Set();
    /** Participants being edited; held here until the event is saved. */
    eventParticipants: EventParticipant[] = [];
    /**
     * Keeps the godparents/witnesses field on screen for the rest of an editing
     * session once an event has shown it. Without this, deleting the last row
     * from an event whose type does not normally carry witnesses would make the
     * whole field vanish under the user's hands.
     */
    eventParticipantsPinned = false;
    /**
     * Set while the wedding witnesses editor is open: the partnership whose
     * witnesses `eventParticipants` holds (the rows are the event editor's).
     */
    /** The confirm dialog's checkbox as it was when confirmed (ConfirmOptions.checkbox). */
    confirmChecked = false;
    /** The confirm dialog's `checkboxes` as they were when confirmed, by id (ConfirmOptions.checkboxes). */
    confirmChecks: Record<string, boolean> = {};
    /** Settles the open "Couldn't connect to the research" dialog as Close (Escape). */
    researchConnectFailedResolve: (() => void) | null = null;
    weddingWitnessesPartnershipId: PartnershipId | null = null;
    /** The witnesses editor's rows as opened (for the "unsaved changes" question). */
    weddingWitnessesSnapshot: string | null = null;
    /** Set while the person picker is open, so Cancel/Escape can settle it. */
    participantPickerResolve: (() => void) | null = null;

    // Sources/citations state.
    editingSourceId: string | null = null;
    /** What a citation applies to (person, or a specific event on that person). */
    citationContext: CitationContext | null = null;
    /** The picker offers "Supports: person / birth / death" (opened from the person's sources). */
    citationFactChoice = false;
    /** Excerpts staged in the source editor (saved with the form, one undo step). */
    excerptDrafts: ExcerptDraft[] = [];
    /** The crops of the edited source on their way when the editor opened (spec 116 §5): Save keeps those that came. */
    excerptsWaitingAtOpen: Set<string> = new Set();
    /** Reliability picked in the source editor (QUAY 1–3, 0 kept from import). */
    sourceQualityDraft: number | undefined = undefined;
    /** The source as it was when the editor opened (Transcription verified, the research's reading). */
    sourceEditorOriginal: Partial<Source> | null = null;
    /** The research read this source and the user changed its transcript or page: the note stays until close. */
    sourceUserReadingShown = false;
    /** "Use" on the editor's proposal: the folio, image and location before it, and the location it came from (for Undo). */
    sourceLocationTaken: { folio: string; image: string; reference: string } | null = null;
    /** The pending re-check of the editor's location line after typing in Other location. */
    sourceLocationTimer: ReturnType<typeof setTimeout> | null = null;
    /** The image field's help: pinned by a tap, shown on hover or on keyboard focus. */
    sourceImageHelp = { pinned: false, hover: false, focus: false };
    /** Where the open source editor was reached from (for page crops and citing). */
    sourceEditorContext: CitationContext | null = null;
    /** The source shown in the viewer, and the citation chip it was opened from. */
    sourceViewerId: string | null = null;
    sourceViewerContext: CitationContext | null = null;
    /** The viewer opened from the research's history: only to read (no Edit, no entry from the same book). */
    sourceViewerReadOnly = false;
    /** The viewer's citation was just removed from its citation bar (spec 095 R9: "Unlinked from …"). */
    sourceViewerUncited = false;
    /** "Edit" in the viewer: reopen the viewer once the editor closes. */
    reopenViewerAfterEditor: string | null = null;
    /** The catalog was opened from the picker: go back to it on close. */
    returnToPickerAfterManager = false;
    /** The person whose "Sources" dialog is open, and the person-level rows it last drew. */
    personSourcesId: PersonId | null = null;
    personSourcesShown: Set<string> | null = null;
    /** The sources the open person-sources dialog marks (a status tip's way to all of a fact's sources). */
    personSourcesFocus: Set<string> | null = null;
    /** Ends the open "Hand the tree to the research?" dialog as "Don't hand over". */
    researchAdoptResolve: (() => void) | null = null;
    /** Cancel of the open "Load the research version?" (research-load-ui.ts). */
    researchLoadResolve: (() => void) | null = null;
    /** One-time wiring of the source editor's paste / drop / quality handlers. */
    sourceEditorWired = false;
    // Slideshow / TV mode
    slideshowActive = false;
    slideshowPaused = false;
    /** What runs now; the index −1 is its opening slide, items.length its end. */
    slideshowRun: SlideshowRun | null = null;
    slideshowIndex = 0;
    slideshowTimer: number | null = null;
    /**
     * View mode to restore when the slideshow ends. Set only when the show was
     * started from a standalone view (fan/timeline/map), which has no person
     * cards to fly to; null means the show ran in the view it started in.
     */
    slideshowReturnView: ViewMode | null = null;
    /** Full screen was on before the show started: its end leaves it on. */
    slideshowKeepsFullscreen = false;

    // Map view. mapCenter null = not framed yet (the next draw fits the places).
    mapScope: MapScope = 'view';
    /** The Timeline's and the Table's scope (spec 098 §11.0, src/ui/scope-seg-ui.ts). */
    timelineScope: ViewScope = 'view';
    tableScope: ViewScope = 'tree';
    mapCenter: PlaceGeo | null = null;
    mapZoom = 5;
    /**
     * Live tile <img> elements keyed by their stable identity (`z/wx/y`). Kept
     * between draws so panning re-positions the same images instead of rebuilding
     * the layer — a wholesale rebuild flashes the paper background black for a
     * frame while cached images re-decode. Reset when the map canvas is recreated.
     */
    mapTileEls = new Map<string, HTMLImageElement>();
    /** Progress of a running lookup, null when idle. */
    mapGeocoding: { done: number; total: number; place: string } | null = null;
    mapGeocodeAbort: AbortController | null = null;
    /** A manual place search is in flight (blocks a double-started lookup). */
    placeSearchBusy = false;
    /** Places dialog: which places it lists, and what to return to on close. */
    placesManagerScope: MapScope = 'tree';
    placesManagerParent: string | null = null;
    /** Places dialog: its search and its state chip (kept over a redraw, cleared on a fresh open). */
    placesFilter: { query: string; state: PlaceStateFilter } = { query: '', state: 'all' };
    /** Places dialog: its sort (read from the settings on a fresh open, saved when chosen). */
    placesSort: PlacesSort = 'state';

    // Migration-over-time (P5): the time slider on the map. All in-memory —
    // nothing is persisted (no settings key, no per-tree state).
    mapTimeOn = false;
    /** Year the slider currently sits on (cumulative: everything up to here). */
    mapTimeYear = 0;
    mapTimePlaying = false;
    /** setInterval handle for playback, null when idle. Cleared on leave/toggle. */
    mapTimeTimer: number | null = null;
    /**
     * The ancestors' path to one person (spec 054): the person chosen, or
     * null. While set (and the time mode on) the scope does not apply, but
     * `mapScope` stays as it was and clearing the path brings it back.
     */
    mapPathTarget: PersonId | null = null;
    /** The colours of the path by grandparent (quarter) or great-grandparent (eighth) line. */
    mapLineMode: LineMode = 'quarter';
    /** Off: every path line and point in --primary, the trunk still wider. */
    mapLineColors = true;
    /** The legend of the lines folded into its chip (a phone always starts folded). */
    mapLegendCollapsed = false;
    /** The pinned line of the legend (quarter or eighth index in the mode), null = none. */
    mapLineFocus: number | null = null;
    /** The line a legend row highlights while the pointer is over it (wins over the pinned one). */
    mapLineHover: number | null = null;
    /**
     * The family lines hidden on the path (spec 145 T19 §6): a quarter `q0…q3`, an eighth `e0…e7`, a family
     * line's RodId or `none` (without a line). Only for this path and this choice of colours: another person,
     * Quarters · Eighths · All or no line colours show every line again. A new set on each change.
     */
    mapLineHidden: ReadonlySet<string> = new Set();
    /** "Other · N lines" of the legend's All is unfolded into its lines (until the path changes). */
    mapRodOtherOpen = false;

    // Surname-spellings dialog: what is picked, and what to return to.
    surnamePicks: string[] = [];
    surnamesParentDialog: string | null = null;
    /** Surname key whose married-surname holders are expanded, or null. */
    surnameMarriedOpen: string | null = null;

    // Split-by-families dialog.
    splitTreeId: TreeId | null = null;
    splitComponents: TreeComponent[] = [];
    splitParentDialog: string | null = null;
    // "Split into families" (N4): the proposed families for the open dialog and
    // the data/tree they were computed from (the active tree for the WYSIWYG
    // path, any tree for the tree-manager path — hence a stored source, not
    // always DataManager.getData()).
    splitFamiliesComponents: import('../split-families.js').FamilyComponent[] = [];
    /** What counts as one family — the dialog's toggle; kept for the session. */
    splitFamiliesMode: import('../split-families.js').SplitMode = 'surname';
    /** 'perspective' cut config for the OPEN dialog only (reset on close). */
    splitFamiliesPerspective: {
        baseIds: PersonId[]; cousinDepth: number; cutOverrides: Map<PersonId, boolean>;
    } | null = null;
    /** The open dialog's inputs, so the mode toggle can recompute in place. */
    splitFamiliesRun: {
        treeId: TreeId; data: StromData; focusPersonId: PersonId; parentDialogId?: string;
    } | null = null;
    splitFamiliesData: StromData | null = null;
    splitFamiliesTreeId: TreeId | null = null;
    splitFamiliesParentDialog: string | null = null;
    /**
     * Per-family precompute: the exact self-contained tree the proposal creates
     * and previews, its best render focus (of a family drawn whole only), and its real/unknown head-count — so
     * the count line, the thumbnail and the full preview all describe ONE set.
     */
    splitFamiliesShown: {
        data: StromData; renderFocus?: PersonId; ids: Set<PersonId>; real: number; unknown: number;
    }[] = [];
    /** Kept for state-reset symmetry (the old "your current view" badge). */
    /** Person picker for the tree-manager "starting person" step. */
    /** When the source editor was opened from the picker, cite the new source. */
    citeSourceAfterCreate = false;
    /**
     * "Another page" opened in the source editor (spec 178 §6): the book's image and link, so a change
     * of Image renumbers a link that ended with the book's image (until the link is changed by hand).
     */
    otherPageImage: { image: string; url: string; fallbackUrl: string; urlManual: boolean } | null = null;
    /** The persons by full name while the source picker is open (its "another person's record" rows). */
    sourcePickerNames: import('../source-picker-groups.js').NameIndex | null = null;

    // Relationships panel state
    relationshipsPanelPersonId: PersonId | null = null;
    returnToEditPersonId: PersonId | null = null;  // Track if we should return to edit dialog
    /** Form values of the event / source editor at open (unsaved-changes check). */
    eventEditorSnapshot: string | null = null;
    /** The event editor's "Shared with" draft (src/ui/shared-event-ui.ts); null for a couple's event. */
    sharedDraft: SharedDraft | null = null;
    /** A new own record of a part at another's event, prefilled until Save (src/ui/derived-rows-ui.ts, spec 085 §6c). */
    recordOwnDraft: import('../derived-participations.js').OwnRecordPrefill | null = null;
    /** A large household shows all its rows (not only the first five). */
    sharedShowAll = false;
    /** The shared event's person picker while open. */
    sharedPicker: { chosen: PersonId[]; query: string; creating: boolean } | null = null;
    /** The Unify dialog of a shared event's differing copies while open (src/ui/shared-unify-ui.ts). */
    sharedUnify: SharedUnifyState | null = null;
    /** A shared save joined records whose common fields differ: Unify is offered once the editor has closed (spec 085 K1.6 a). */
    sharedUnifyAfterSave: { shareId: string; viewerId: PersonId } | null = null;
    /** The button whose shared-event menu is open. */
    sharedMenuOwner: HTMLElement | null = null;
    /** Where the open shared-event menu's button stood (top, px) when it opened. */
    sharedMenuAnchorTop = 0;
    /**
     * Closes the shared-event menu on a scroll or resize (bound once, so it
     * can be removed); a scroll that leaves its button where it was (the
     * dialog settling as the menu opens) keeps it.
     */
    sharedMenuCloser = (): void => {
        const top = this.sharedMenuOwner?.getBoundingClientRect().top;
        if (top !== undefined && Math.abs(top - this.sharedMenuAnchorTop) < 2) return;
        this.closeSharedMenus();
    };
    /** Closes the shared-event menu on a press outside it and its button. */
    sharedMenuOutside = (e: Event): void => {
        const menu = document.getElementById('shared-event-menu');
        const t = e.target as Node | null;
        if (!menu || !t || menu.contains(t) || this.sharedMenuOwner?.contains(t)) return;
        this.closeSharedMenus();
    };
    sourceEditorSnapshot: string | null = null;
    /** The panel owns an open DataManager edit session (review S9). */
    relSessionOwned = false;
    /** One-time registration of the panel's data-changed listener. */
    relSessionListener = false;
    // Pending changes for relationships (not saved until user clicks Save)
    pendingPartnershipChanges: Map<PartnershipId, PartnershipUpdates> = new Map();
    /** The order of the partners' unions moved in the panel (spec 152 §1), null = as stored. */
    pendingMarriageOrder: PartnershipId[] | null = null;
    /** The panel's state of that order: true = set by hand, false = back to by dates, null = as stored. */
    pendingMarriageManual: boolean | null = null;
    /** The person's unions when the panel opened: one added since is told "Added at the end" (spec 152 §6). */
    relSessionUnions: Set<PartnershipId> | null = null;

    // Custom dialog promise resolver
    dialogResolve: ((value: boolean) => void) | null = null;

    // Person merge (duplicate resolution) state
    personMergeKeepId: PersonId | null = null;
    personMergePicker: PersonPicker | null = null;
    personMergeOtherId: PersonId | null = null;
    personMergeFieldResolutions: Map<string, 'keep' | 'other'> = new Map();
    personMergePartnershipResolutions: Map<PartnershipId, 'merge' | 'keep_both'> = new Map();
    /** Shares whose matching own event the person merge keeps apart (unticked). */
    personMergeShareDetach: Set<string> = new Set();

    // Import-as-new-tree flag
    importToCurrentTree: boolean = false;
    /** A Strom file chosen to add to this (open) tree through the merge guide (Change structure… › Add from a file, spec 139 §6.2). */
    importIntoTreeId: TreeId | null = null;

    // Relationship calculator picker
    kinshipPicker: PersonPicker | null = null;

    // Family wizard: the anchor person the new family is added around.
    wizardAnchorId: PersonId | null = null;

    // File System Access: handle pending attach after an "open from file" import,
    // and the linked file name for the active tree (for the Ctrl+S decision).
    pendingOpenFileHandle: import('../file-access.js').FileSystemFileHandleLike | null = null;
    activeFileHandleName: string | null = null;

    // Interactive tour state.
    tourActive = false;
    tourIndex = 0;
    tourSteps: TourStepDef[] = [];
    tourReposition: (() => void) | null = null;

    // Minimap state (world→minimap transform, current world box, drag + throttle)
    minimapTransform: MinimapTransform | null = null;
    minimapBox: WorldBox | null = null;
    minimapDragging = false;
    minimapViewportTimer: ReturnType<typeof setTimeout> | null = null;

    // Sticky generation labels: live row elements + the "stopped panning" timer.
    genLabelEls: { row: HTMLElement; text: HTMLElement; arrow: HTMLElement; band: GenerationBand }[] = [];
    genLabelsPanTimer: ReturnType<typeof setTimeout> | null = null;
}

// ---- Module composition ----
// Each extracted module contributes its method types to the UIClass interface
// (declaration merging, one `extends` per module) and its implementations to
// the prototype. The runtime object stays a single UIClass instance, so `this`
// binding is unchanged.
type ContextMenuMethods = typeof contextMenuMethods;
export interface UIClass extends ContextMenuMethods {}
Object.assign(UIClass.prototype, contextMenuMethods);

type BottomSheetMethods = typeof bottomSheetMethods;
export interface UIClass extends BottomSheetMethods {}
Object.assign(UIClass.prototype, bottomSheetMethods);

type PersonModalMethods = typeof personModalMethods;
export interface UIClass extends PersonModalMethods {}
Object.assign(UIClass.prototype, personModalMethods);

type PersonContinueMethods = typeof personContinueMethods;
export interface UIClass extends PersonContinueMethods {}
Object.assign(UIClass.prototype, personContinueMethods);

type PortraitActionsMethods = typeof portraitActionsMethods;
export interface UIClass extends PortraitActionsMethods {}
Object.assign(UIClass.prototype, portraitActionsMethods);

type PortraitPickerMethods = typeof portraitPickerMethods;
export interface UIClass extends PortraitPickerMethods {}
Object.assign(UIClass.prototype, portraitPickerMethods);

type HousePortraitMethods = typeof housePortraitMethods;
export interface UIClass extends HousePortraitMethods {}
Object.assign(UIClass.prototype, housePortraitMethods);
type HouseWalkMethods = typeof houseWalkMethods;
export interface UIClass extends HouseWalkMethods {}
Object.assign(UIClass.prototype, houseWalkMethods);

type UnionPhotoMethods = typeof unionPhotoMethods;
export interface UIClass extends UnionPhotoMethods {}
Object.assign(UIClass.prototype, unionPhotoMethods);

type PersonEventsMethods = typeof personEventsMethods;
type SharedEventMethods = typeof sharedEventMethods;
export interface UIClass extends PersonEventsMethods {}
export interface UIClass extends SharedEventMethods {}
Object.assign(UIClass.prototype, personEventsMethods);
Object.assign(UIClass.prototype, sharedEventMethods);
type SharedLineMethods = typeof sharedLineMethods;
export interface UIClass extends SharedLineMethods {}
Object.assign(UIClass.prototype, sharedLineMethods);
type DerivedRowsMethods = typeof derivedRowsMethods;
export interface UIClass extends DerivedRowsMethods {}
Object.assign(UIClass.prototype, derivedRowsMethods);
type NameLinkMethods = typeof nameLinkMethods;
export interface UIClass extends NameLinkMethods {}
Object.assign(UIClass.prototype, nameLinkMethods);
type SameEventJoinMethods = typeof sameEventJoinMethods;
export interface UIClass extends SameEventJoinMethods {}
Object.assign(UIClass.prototype, sameEventJoinMethods);
type SharedUnifyMethods = typeof sharedUnifyMethods;
export interface UIClass extends SharedUnifyMethods {}
Object.assign(UIClass.prototype, sharedUnifyMethods);

type CoupleEventsMethods = typeof coupleEventsMethods;
export interface UIClass extends CoupleEventsMethods {}
Object.assign(UIClass.prototype, coupleEventsMethods);

type SourcesMethods = typeof sourcesMethods;
export interface UIClass extends SourcesMethods {}
Object.assign(UIClass.prototype, sourcesMethods);

type AttachmentsMethods = typeof attachmentsMethods;
export interface UIClass extends AttachmentsMethods {}
Object.assign(UIClass.prototype, attachmentsMethods);

type DuplicateSuggestMethods = typeof duplicateSuggestMethods;
export interface UIClass extends DuplicateSuggestMethods {}
Object.assign(UIClass.prototype, duplicateSuggestMethods);

type RelationModalMethods = typeof relationModalMethods;
export interface UIClass extends RelationModalMethods {}
Object.assign(UIClass.prototype, relationModalMethods);

type DialogsMethods = typeof dialogsMethods;
export interface UIClass extends DialogsMethods {}
Object.assign(UIClass.prototype, dialogsMethods);

type RelationshipsPanelMethods = typeof relationshipsPanelMethods;
export interface UIClass extends RelationshipsPanelMethods {}
Object.assign(UIClass.prototype, relationshipsPanelMethods);

type MarriageOrderDialogMethods = typeof marriageOrderDialogMethods;
export interface UIClass extends MarriageOrderDialogMethods {}
Object.assign(UIClass.prototype, marriageOrderDialogMethods);

type SiblingSourcesMethods = typeof siblingSourcesMethods;
export interface UIClass extends SiblingSourcesMethods {}
Object.assign(UIClass.prototype, siblingSourcesMethods);

type SearchMethods = typeof searchMethods;
export interface UIClass extends SearchMethods {}
Object.assign(UIClass.prototype, searchMethods);

type FulltextRevealMethods = typeof fulltextRevealMethods;
export interface UIClass extends FulltextRevealMethods {}
Object.assign(UIClass.prototype, fulltextRevealMethods);

type FulltextResultsMethods = typeof fulltextResultsMethods;
export interface UIClass extends FulltextResultsMethods {}
Object.assign(UIClass.prototype, fulltextResultsMethods);

type FulltextResearchMethods = typeof fulltextResearchMethods;
export interface UIClass extends FulltextResearchMethods {}
Object.assign(UIClass.prototype, fulltextResearchMethods);

type ImportExportMethods = typeof importExportMethods;
export interface UIClass extends ImportExportMethods {}
Object.assign(UIClass.prototype, importExportMethods);

type MergeUiMethods = typeof mergeUiMethods;
export interface UIClass extends MergeUiMethods {}
Object.assign(UIClass.prototype, mergeUiMethods);

type MergeHistoryMethods = typeof mergeHistoryMethods;
export interface UIClass extends MergeHistoryMethods {}
Object.assign(UIClass.prototype, mergeHistoryMethods);

type EncryptionUiMethods = typeof encryptionUiMethods;
export interface UIClass extends EncryptionUiMethods {}
Object.assign(UIClass.prototype, encryptionUiMethods);

type HealthErrorsMethods = typeof healthErrorsMethods;
export interface UIClass extends HealthErrorsMethods {}
Object.assign(UIClass.prototype, healthErrorsMethods);

type TreeHealthMethods = typeof treeHealthMethods;
export interface UIClass extends TreeHealthMethods {}
Object.assign(UIClass.prototype, treeHealthMethods);

type TreeHealthDialogMethods = typeof treeHealthDialogMethods;
export interface UIClass extends TreeHealthDialogMethods {}
Object.assign(UIClass.prototype, treeHealthDialogMethods);

type TreeHealthFindingsMethods = typeof treeHealthFindingsMethods;
export interface UIClass extends TreeHealthFindingsMethods {}
Object.assign(UIClass.prototype, treeHealthFindingsMethods);

type TreeManagementMethods = typeof treeManagementMethods;
export interface UIClass extends TreeManagementMethods {}
Object.assign(UIClass.prototype, treeManagementMethods);

type TreeActionsMethods = typeof treeActionsMethods;
export interface UIClass extends TreeActionsMethods {}
Object.assign(UIClass.prototype, treeActionsMethods);

type MiscMethods = typeof miscMethods;
export interface UIClass extends MiscMethods {}
Object.assign(UIClass.prototype, miscMethods);

type AppModeMethods = typeof appModeMethods;
export interface UIClass extends AppModeMethods {}
Object.assign(UIClass.prototype, appModeMethods);

type BrowseModeMethods = typeof browseModeMethods;
export interface UIClass extends BrowseModeMethods {}
Object.assign(UIClass.prototype, browseModeMethods);

type KinshipUiMethods = typeof kinshipUiMethods;
export interface UIClass extends KinshipUiMethods {}
Object.assign(UIClass.prototype, kinshipUiMethods);

type ArchivesUiMethods = typeof archivesUiMethods;
export interface UIClass extends ArchivesUiMethods {}
Object.assign(UIClass.prototype, archivesUiMethods);

type PersonSourcesMethods = typeof personSourcesMethods;
export interface UIClass extends PersonSourcesMethods {}
Object.assign(UIClass.prototype, personSourcesMethods);

type PersonReadMethods = typeof personReadMethods;
export interface UIClass extends PersonReadMethods {}
Object.assign(UIClass.prototype, personReadMethods);

type PersonPageMethods = typeof personPageMethods;
export interface UIClass extends PersonPageMethods {}
Object.assign(UIClass.prototype, personPageMethods);

type ResearchActionsMethods = typeof researchActionsMethods;
export interface UIClass extends ResearchActionsMethods {}
Object.assign(UIClass.prototype, researchActionsMethods);

type StoryCompareMethods = typeof storyCompareMethods;
export interface UIClass extends StoryCompareMethods {}
Object.assign(UIClass.prototype, storyCompareMethods);

type CardFieldsUiMethods = typeof cardFieldsUiMethods;
export interface UIClass extends CardFieldsUiMethods {}
Object.assign(UIClass.prototype, cardFieldsUiMethods);

type PersonResearchMethods = typeof personResearchMethods;
export interface UIClass extends PersonResearchMethods {}
Object.assign(UIClass.prototype, personResearchMethods);

type ConflictDecideMethods = typeof conflictDecideMethods;
export interface UIClass extends ConflictDecideMethods {}
Object.assign(UIClass.prototype, conflictDecideMethods);

type ConflictClaimsMethods = typeof conflictClaimsMethods;
export interface UIClass extends ConflictClaimsMethods {}
Object.assign(UIClass.prototype, conflictClaimsMethods);

type HypothesisDecideMethods = typeof hypothesisDecideMethods;
export interface UIClass extends HypothesisDecideMethods {}
Object.assign(UIClass.prototype, hypothesisDecideMethods);

type HypothesisWaitMethods = typeof hypothesisWaitMethods;
export interface UIClass extends HypothesisWaitMethods {}
Object.assign(UIClass.prototype, hypothesisWaitMethods);
type HypothesisWaitingMethods = typeof hypothesisWaitingMethods;
export interface UIClass extends HypothesisWaitingMethods {}
Object.assign(UIClass.prototype, hypothesisWaitingMethods);
type HypothesisMoveMethods = typeof hypothesisMoveMethods;
export interface UIClass extends HypothesisMoveMethods {}
Object.assign(UIClass.prototype, hypothesisMoveMethods);
type DecideBulkMethods = typeof decideBulkMethods;
export interface UIClass extends DecideBulkMethods {}
Object.assign(UIClass.prototype, decideBulkMethods);
type ReviewWaitingMethods = typeof reviewWaitingMethods;
export interface UIClass extends ReviewWaitingMethods {}
Object.assign(UIClass.prototype, reviewWaitingMethods);
type QueuePickMethods = typeof queuePickMethods;
export interface UIClass extends QueuePickMethods {}
Object.assign(UIClass.prototype, queuePickMethods);

type ConflictPanelMethods = typeof conflictPanelMethods;
export interface UIClass extends ConflictPanelMethods {}
Object.assign(UIClass.prototype, conflictPanelMethods);

type ResearchAdoptMethods = typeof researchAdoptMethods;
export interface UIClass extends ResearchAdoptMethods {}
Object.assign(UIClass.prototype, researchAdoptMethods);

type ResearchInstallMethods = typeof researchInstallMethods;
export interface UIClass extends ResearchInstallMethods {}
Object.assign(UIClass.prototype, researchInstallMethods);

type ResearchDetachedMethods = typeof researchDetachedMethods;
export interface UIClass extends ResearchDetachedMethods {}
Object.assign(UIClass.prototype, researchDetachedMethods);

type MaterialMethods = typeof materialMethods;
export interface UIClass extends MaterialMethods {}
Object.assign(UIClass.prototype, materialMethods);

type MaterialsMethods = typeof materialsMethods;
export interface UIClass extends MaterialsMethods {}
Object.assign(UIClass.prototype, materialsMethods);

type MaterialsWindowMethods = typeof materialsWindowMethods;
export interface UIClass extends MaterialsWindowMethods {}
Object.assign(UIClass.prototype, materialsWindowMethods);

type MaterialViewerMethods = typeof materialViewerMethods;
export interface UIClass extends MaterialViewerMethods {}
Object.assign(UIClass.prototype, materialViewerMethods);

type MaterialActionsMethods = typeof materialActionsMethods;
export interface UIClass extends MaterialActionsMethods {}
Object.assign(UIClass.prototype, materialActionsMethods);

type MaterialSortMethods = typeof materialSortMethods;
export interface UIClass extends MaterialSortMethods {}
Object.assign(UIClass.prototype, materialSortMethods);

type AgentTaskMethods = typeof agentTaskMethods;
export interface UIClass extends AgentTaskMethods {}
Object.assign(UIClass.prototype, agentTaskMethods);

type AgentTaskChangesMethods = typeof agentTaskChangesMethods;
export interface UIClass extends AgentTaskChangesMethods {}
Object.assign(UIClass.prototype, agentTaskChangesMethods);

type MaterialDetailsMethods = typeof materialDetailsMethods;
export interface UIClass extends MaterialDetailsMethods {}
Object.assign(UIClass.prototype, materialDetailsMethods);

type MaterialUsesMethods = typeof materialUsesMethods;
export interface UIClass extends MaterialUsesMethods {}
Object.assign(UIClass.prototype, materialUsesMethods);

type MaterialRegionsMethods = typeof materialRegionsMethods;
export interface UIClass extends MaterialRegionsMethods {}
Object.assign(UIClass.prototype, materialRegionsMethods);

type PhotoRegionsEditMethods = typeof photoRegionsEditMethods;
export interface UIClass extends PhotoRegionsEditMethods {}
Object.assign(UIClass.prototype, photoRegionsEditMethods);

type PhotoRegionPickerMethods = typeof photoRegionPickerMethods;
export interface UIClass extends PhotoRegionPickerMethods {}
Object.assign(UIClass.prototype, photoRegionPickerMethods);

type PhotoWhoMethods = typeof photoWhoMethods;
export interface UIClass extends PhotoWhoMethods {}
Object.assign(UIClass.prototype, photoWhoMethods);

type PhotoRegionsFindMethods = typeof photoRegionsFindMethods;
export interface UIClass extends PhotoRegionsFindMethods {}
Object.assign(UIClass.prototype, photoRegionsFindMethods);

type MaterialAttachMethods = typeof materialAttachMethods;
export interface UIClass extends MaterialAttachMethods {}
Object.assign(UIClass.prototype, materialAttachMethods);

type MaterialDeleteMethods = typeof materialDeleteMethods;
export interface UIClass extends MaterialDeleteMethods {}
Object.assign(UIClass.prototype, materialDeleteMethods);

type SourceRetractMethods = typeof sourceRetractMethods;
export interface UIClass extends SourceRetractMethods {}
Object.assign(UIClass.prototype, sourceRetractMethods);

type MaterialBulkMethods = typeof materialBulkMethods;
export interface UIClass extends MaterialBulkMethods {}
Object.assign(UIClass.prototype, materialBulkMethods);

type SourceDocsMethods = typeof sourceDocsMethods;
export interface UIClass extends SourceDocsMethods {}
Object.assign(UIClass.prototype, sourceDocsMethods);

type ResearchUpdateMethods = typeof researchUpdateMethods;
export interface UIClass extends ResearchUpdateMethods {}
Object.assign(UIClass.prototype, researchUpdateMethods);

type ResearchChangesMethods = typeof researchChangesMethods;
export interface UIClass extends ResearchChangesMethods {}
Object.assign(UIClass.prototype, researchChangesMethods);

type BatchMethods = typeof batchMethods;
export interface UIClass extends BatchMethods {}
Object.assign(UIClass.prototype, batchMethods);

type PhoneMethods = typeof phoneMethods;
export interface UIClass extends PhoneMethods {}
Object.assign(UIClass.prototype, phoneMethods);

type DeviceStartMethods = typeof deviceStartMethods;
export interface UIClass extends DeviceStartMethods {}
Object.assign(UIClass.prototype, deviceStartMethods);

type DeviceConnMethods = typeof deviceConnMethods;
export interface UIClass extends DeviceConnMethods {}
Object.assign(UIClass.prototype, deviceConnMethods);
type DevicePhotosMethods = typeof devicePhotosMethods;
export interface UIClass extends DevicePhotosMethods {}
Object.assign(UIClass.prototype, devicePhotosMethods);
type DeviceModeMethods = typeof deviceModeMethods;
export interface UIClass extends DeviceModeMethods {}
Object.assign(UIClass.prototype, deviceModeMethods);
type PhoneResearchMethods = typeof phoneResearchMethods;
export interface UIClass extends PhoneResearchMethods {}
Object.assign(UIClass.prototype, phoneResearchMethods);
type DeviceAgentMethods = typeof deviceAgentMethods;
export interface UIClass extends DeviceAgentMethods {}
Object.assign(UIClass.prototype, deviceAgentMethods);
type DeviceOfflineMethods = typeof deviceOfflineMethods;
export interface UIClass extends DeviceOfflineMethods {}
Object.assign(UIClass.prototype, deviceOfflineMethods);
type DeviceAnswersMethods = typeof deviceAnswersMethods;
export interface UIClass extends DeviceAnswersMethods {}
Object.assign(UIClass.prototype, deviceAnswersMethods);
type DeviceProgressMethods = typeof deviceProgressMethods;
export interface UIClass extends DeviceProgressMethods {}
Object.assign(UIClass.prototype, deviceProgressMethods);
type DeviceDecideMethods = typeof deviceDecideMethods;
export interface UIClass extends DeviceDecideMethods {}
Object.assign(UIClass.prototype, deviceDecideMethods);
type DeviceStoryMethods = typeof deviceStoryMethods;
export interface UIClass extends DeviceStoryMethods {}
Object.assign(UIClass.prototype, deviceStoryMethods);

type ReadDocumentMethods = typeof readDocumentMethods;
export interface UIClass extends ReadDocumentMethods {}
Object.assign(UIClass.prototype, readDocumentMethods);

type ResearchImagesMethods = typeof researchImagesMethods;
export interface UIClass extends ResearchImagesMethods {}
Object.assign(UIClass.prototype, researchImagesMethods);

type SourceConfirmMethods = typeof sourceConfirmMethods;
type SourceReadersMethods = typeof sourceReadersMethods;
export interface UIClass extends SourceConfirmMethods {}
export interface UIClass extends SourceReadersMethods {}
Object.assign(UIClass.prototype, sourceConfirmMethods);
Object.assign(UIClass.prototype, sourceReadersMethods);

type ReadSourceMethods = typeof readSourceMethods;
export interface UIClass extends ReadSourceMethods {}
Object.assign(UIClass.prototype, readSourceMethods);

type ReadProposeMethods = typeof readProposeMethods;
export interface UIClass extends ReadProposeMethods {}
Object.assign(UIClass.prototype, readProposeMethods);

type HistoryMethods = typeof historyMethods;
export interface UIClass extends HistoryMethods {}
Object.assign(UIClass.prototype, historyMethods);
type HistoryKindsMethods = typeof historyKindsMethods;
export interface UIClass extends HistoryKindsMethods {}
Object.assign(UIClass.prototype, historyKindsMethods);
type HistoryAlignMethods = typeof historyAlignMethods;
export interface UIClass extends HistoryAlignMethods {}
Object.assign(UIClass.prototype, historyAlignMethods);
type SourceSplitMethods = typeof sourceSplitMethods;
export interface UIClass extends SourceSplitMethods {}
Object.assign(UIClass.prototype, sourceSplitMethods);
type QualityMethods = typeof qualityMethods;
export interface UIClass extends QualityMethods {}
Object.assign(UIClass.prototype, qualityMethods);
type ResearchFixesMethods = typeof researchFixesMethods;
export interface UIClass extends ResearchFixesMethods {}
Object.assign(UIClass.prototype, researchFixesMethods);
type VerifyPersonMethods = typeof verifyPersonMethods;
export interface UIClass extends VerifyPersonMethods {}
Object.assign(UIClass.prototype, verifyPersonMethods);
type DuplicateVerdictsMethods = typeof duplicateVerdictsMethods;
export interface UIClass extends DuplicateVerdictsMethods {}
Object.assign(UIClass.prototype, duplicateVerdictsMethods);

type HistoryManageMethods = typeof historyManageMethods;
export interface UIClass extends HistoryManageMethods {}
Object.assign(UIClass.prototype, historyManageMethods);

type HistoryDetailMethods = typeof historyDetailMethods;
export interface UIClass extends HistoryDetailMethods {}
Object.assign(UIClass.prototype, historyDetailMethods);

type HistoryPickMethods = typeof historyPickMethods;
export interface UIClass extends HistoryPickMethods {}
Object.assign(UIClass.prototype, historyPickMethods);

type HistoryMapMethods = typeof historyMapMethods;
export interface UIClass extends HistoryMapMethods {}
Object.assign(UIClass.prototype, historyMapMethods);

type HistoryPlaceMethods = typeof historyPlaceMethods;
export interface UIClass extends HistoryPlaceMethods {}
Object.assign(UIClass.prototype, historyPlaceMethods);

type HistoryCardMethods = typeof historyCardMethods;
export interface UIClass extends HistoryCardMethods {}
Object.assign(UIClass.prototype, historyCardMethods);

type TimelineHistoryMethods = typeof timelineHistoryMethods;
export interface UIClass extends TimelineHistoryMethods {}
Object.assign(UIClass.prototype, timelineHistoryMethods);
type TimelineDetailMethods = typeof timelineDetailMethods;
export interface UIClass extends TimelineDetailMethods {}
Object.assign(UIClass.prototype, timelineDetailMethods);

type TimelineZoomMethods = typeof timelineZoomMethods;
export interface UIClass extends TimelineZoomMethods {}
Object.assign(UIClass.prototype, timelineZoomMethods);

type ReadHistoryMethods = typeof readHistoryMethods;
export interface UIClass extends ReadHistoryMethods {}
Object.assign(UIClass.prototype, readHistoryMethods);

type EvidenceUiMethods = typeof evidenceUiMethods;
export interface UIClass extends EvidenceUiMethods {}
Object.assign(UIClass.prototype, evidenceUiMethods);
type RodViewMethods = typeof rodViewMethods;
export interface UIClass extends RodViewMethods {}
Object.assign(UIClass.prototype, rodViewMethods);
type SelectionPickerMethods = typeof selectionPickerMethods;
export interface UIClass extends SelectionPickerMethods {}
Object.assign(UIClass.prototype, selectionPickerMethods);
type FamilyAxesDialogMethods = typeof familyAxesDialogMethods;
export interface UIClass extends FamilyAxesDialogMethods {}
Object.assign(UIClass.prototype, familyAxesDialogMethods);
type MapScopeMethods = typeof mapScopeMethods;
export interface UIClass extends MapScopeMethods {}
Object.assign(UIClass.prototype, mapScopeMethods);
type ScopeSegMethods = typeof scopeSegMethods;
export interface UIClass extends ScopeSegMethods {}
Object.assign(UIClass.prototype, scopeSegMethods);
type TimelineScopeMethods = typeof timelineScopeMethods;
export interface UIClass extends TimelineScopeMethods {}
Object.assign(UIClass.prototype, timelineScopeMethods);
type TreeOverviewMethods = typeof treeOverviewMethods;
export interface UIClass extends TreeOverviewMethods {}
Object.assign(UIClass.prototype, treeOverviewMethods);
type StatsWindowMethods = typeof statsWindowMethods;
export interface UIClass extends StatsWindowMethods {}
Object.assign(UIClass.prototype, statsWindowMethods);
type PersonListsMethods = typeof personListsMethods;
export interface UIClass extends PersonListsMethods {}
Object.assign(UIClass.prototype, personListsMethods);

type ItemListsMethods = typeof itemListsMethods;
export interface UIClass extends ItemListsMethods {}
Object.assign(UIClass.prototype, itemListsMethods);
type PersonListNewMethods = typeof personListNewMethods;
export interface UIClass extends PersonListNewMethods {}
Object.assign(UIClass.prototype, personListNewMethods);
type PersonListRuleMethods = typeof personListRuleMethods;
export interface UIClass extends PersonListRuleMethods {}
Object.assign(UIClass.prototype, personListRuleMethods);
type PersonListAddMethods = typeof personListAddMethods;
export interface UIClass extends PersonListAddMethods {}
Object.assign(UIClass.prototype, personListAddMethods);
type PersonListAlertMethods = typeof personListAlertMethods;
export interface UIClass extends PersonListAlertMethods {}
Object.assign(UIClass.prototype, personListAlertMethods);
type BrowseStartMethods = typeof browseStartMethods;
export interface UIClass extends BrowseStartMethods {}
Object.assign(UIClass.prototype, browseStartMethods);
type PersonListAgentMethods = typeof personListAgentMethods;
export interface UIClass extends PersonListAgentMethods {}
Object.assign(UIClass.prototype, personListAgentMethods);
type PersonListAgentDetailMethods = typeof personListAgentDetailMethods;
export interface UIClass extends PersonListAgentDetailMethods {}
Object.assign(UIClass.prototype, personListAgentDetailMethods);

type CardSignalsUiMethods = typeof cardSignalsUiMethods;
export interface UIClass extends CardSignalsUiMethods {}
Object.assign(UIClass.prototype, cardSignalsUiMethods);

type ResearchOverviewMethods = typeof researchOverviewMethods;
export interface UIClass extends ResearchOverviewMethods {}
Object.assign(UIClass.prototype, researchOverviewMethods);

type LiveSectionEditMethods = typeof liveSectionEditMethods;
export interface UIClass extends LiveSectionEditMethods {}
Object.assign(UIClass.prototype, liveSectionEditMethods);

type ResearchWaitingWriteMethods = typeof researchWaitingWriteMethods;
export interface UIClass extends ResearchWaitingWriteMethods {}
Object.assign(UIClass.prototype, researchWaitingWriteMethods);

type HerePairMethods = typeof herePairMethods;
export interface UIClass extends HerePairMethods {}
Object.assign(UIClass.prototype, herePairMethods);

type WaitingTaskMethods = typeof waitingTaskMethods;
export interface UIClass extends WaitingTaskMethods {}
Object.assign(UIClass.prototype, waitingTaskMethods);

type QueueAnsweredMethods = typeof queueAnsweredMethods;
export interface UIClass extends QueueAnsweredMethods {}
Object.assign(UIClass.prototype, queueAnsweredMethods);

type WaitingAnswerNowMethods = typeof waitingAnswerNowMethods;
export interface UIClass extends WaitingAnswerNowMethods {}
Object.assign(UIClass.prototype, waitingAnswerNowMethods);

type ResearchBrowserMethods = typeof researchBrowserMethods;
export interface UIClass extends ResearchBrowserMethods {}
Object.assign(UIClass.prototype, researchBrowserMethods);

type ResearchRemovedMethods = typeof researchRemovedMethods;
export interface UIClass extends ResearchRemovedMethods {}
Object.assign(UIClass.prototype, researchRemovedMethods);

type ResearchDirectionsMethods = typeof researchDirectionsMethods;
export interface UIClass extends ResearchDirectionsMethods {}
Object.assign(UIClass.prototype, researchDirectionsMethods);

type ResearchDiaryMethods = typeof researchDiaryMethods;
export interface UIClass extends ResearchDiaryMethods {}
Object.assign(UIClass.prototype, researchDiaryMethods);

type OverviewWindowMethods = typeof overviewWindowMethods;
export interface UIClass extends OverviewWindowMethods {}
Object.assign(UIClass.prototype, overviewWindowMethods);

type AgentWindowMethods = typeof agentWindowMethods;
export interface UIClass extends AgentWindowMethods {}
Object.assign(UIClass.prototype, agentWindowMethods);

type DirectionFormMethods = typeof directionFormMethods;
export interface UIClass extends DirectionFormMethods {}
Object.assign(UIClass.prototype, directionFormMethods);

type SuggestBulkMethods = typeof suggestBulkMethods;
export interface UIClass extends SuggestBulkMethods {}
Object.assign(UIClass.prototype, suggestBulkMethods);

type ResearchOffLineMethods = typeof researchOffLineMethods;
export interface UIClass extends ResearchOffLineMethods {}
Object.assign(UIClass.prototype, researchOffLineMethods);

type QueueWorkMethods = typeof queueWorkMethods;
export interface UIClass extends QueueWorkMethods {}
Object.assign(UIClass.prototype, queueWorkMethods);

type LiveFollowMethods = typeof liveFollowMethods;
export interface UIClass extends LiveFollowMethods {}
Object.assign(UIClass.prototype, liveFollowMethods);

type FanFollowMethods = typeof fanFollowMethods;
export interface UIClass extends FanFollowMethods {}
Object.assign(UIClass.prototype, fanFollowMethods);

type MapFollowMethods = typeof mapFollowMethods;
export interface UIClass extends MapFollowMethods {}
Object.assign(UIClass.prototype, mapFollowMethods);

type FollowLegendMethods = typeof followLegendMethods;
export interface UIClass extends FollowLegendMethods {}
Object.assign(UIClass.prototype, followLegendMethods);

type ResearchEdgeUiMethods = typeof researchEdgeUiMethods;
export interface UIClass extends ResearchEdgeUiMethods {}
Object.assign(UIClass.prototype, researchEdgeUiMethods);

type ViewLinksUiMethods = typeof viewLinksUiMethods;
export interface UIClass extends ViewLinksUiMethods {}
Object.assign(UIClass.prototype, viewLinksUiMethods);

type ViewLinksListMethods = typeof viewLinksListMethods;
export interface UIClass extends ViewLinksListMethods {}
Object.assign(UIClass.prototype, viewLinksListMethods);

type ExportImageMethods = typeof exportImageMethods;
export interface UIClass extends ExportImageMethods {}
Object.assign(UIClass.prototype, exportImageMethods);

type ViewPrintMethods = typeof viewPrintMethods;
export interface UIClass extends ViewPrintMethods {}
Object.assign(UIClass.prototype, viewPrintMethods);

type BookUiMethods = typeof bookUiMethods;
export interface UIClass extends BookUiMethods {}
Object.assign(UIClass.prototype, bookUiMethods);

type FamilyPagesMethods = typeof familyPagesMethods;
export interface UIClass extends FamilyPagesMethods {}
Object.assign(UIClass.prototype, familyPagesMethods);

type BookRodsUiMethods = typeof bookRodsUiMethods;
export interface UIClass extends BookRodsUiMethods {}
Object.assign(UIClass.prototype, bookRodsUiMethods);

type LineageEditUiMethods = typeof lineageEditUiMethods;
export interface UIClass extends LineageEditUiMethods {}
Object.assign(UIClass.prototype, lineageEditUiMethods);

type SnapshotsUiMethods = typeof snapshotsUiMethods;
export interface UIClass extends SnapshotsUiMethods {}
Object.assign(UIClass.prototype, snapshotsUiMethods);

type MinimapMethods = typeof minimapMethods;
export interface UIClass extends MinimapMethods {}
Object.assign(UIClass.prototype, minimapMethods);

type TreeLegendMethods = typeof treeLegendMethods;
export interface UIClass extends TreeLegendMethods {}
Object.assign(UIClass.prototype, treeLegendMethods);

type GenLabelsMethods = typeof genLabelsMethods;
export interface UIClass extends GenLabelsMethods {}
Object.assign(UIClass.prototype, genLabelsMethods);

type AnniversariesUiMethods = typeof anniversariesUiMethods;
export interface UIClass extends AnniversariesUiMethods {}
Object.assign(UIClass.prototype, anniversariesUiMethods);

type SlideshowMethods = typeof slideshowMethods;
export interface UIClass extends SlideshowMethods {}
Object.assign(UIClass.prototype, slideshowMethods);

type SlideshowDialogMethods = typeof slideshowDialogMethods;
export interface UIClass extends SlideshowDialogMethods {}
Object.assign(UIClass.prototype, slideshowDialogMethods);

type SlideshowFilesMethods = typeof slideshowFilesMethods;
type SlideshowHousesMethods = typeof slideshowHousesMethods;
export interface UIClass extends SlideshowFilesMethods, SlideshowHousesMethods {}
Object.assign(UIClass.prototype, slideshowFilesMethods);
Object.assign(UIClass.prototype, slideshowHousesMethods);

type MapMethods = typeof mapMethods;
export interface UIClass extends MapMethods {}
Object.assign(UIClass.prototype, mapMethods);

type MapPathMethods = typeof mapPathMethods;
export interface UIClass extends MapPathMethods {}
Object.assign(UIClass.prototype, mapPathMethods);

type MapLinesLegendMethods = typeof mapLinesLegendMethods;
export interface UIClass extends MapLinesLegendMethods {}
Object.assign(UIClass.prototype, mapLinesLegendMethods);

type TableMethods = typeof tableMethods;
export interface UIClass extends TableMethods {}
Object.assign(UIClass.prototype, tableMethods);

type TableResearchMethods = typeof tableResearchMethods;
export interface UIClass extends TableResearchMethods {}
Object.assign(UIClass.prototype, tableResearchMethods);

type PlacesManagerMethods = typeof placesManagerMethods;
export interface UIClass extends PlacesManagerMethods {}
Object.assign(UIClass.prototype, placesManagerMethods);
type HousesMethods = typeof housesMethods;
export interface UIClass extends HousesMethods {}
Object.assign(UIClass.prototype, housesMethods);
type HouseStateMethods = typeof houseStateMethods;
export interface UIClass extends HouseStateMethods {}
Object.assign(UIClass.prototype, houseStateMethods);
type HousePortraitSyncMethods = typeof housePortraitSyncMethods;
export interface UIClass extends HousePortraitSyncMethods {}
Object.assign(UIClass.prototype, housePortraitSyncMethods);
type HouseMaterialMethods = typeof houseMaterialMethods;
export interface UIClass extends HouseMaterialMethods {}
Object.assign(UIClass.prototype, houseMaterialMethods);
type HouseRequestMethods = typeof houseRequestMethods;
type HouseRereadMethods = typeof houseRereadMethods;
type HouseRegionsMethods = typeof houseRegionsMethods;
type HouseSourcesMethods = typeof houseSourcesMethods;
type HouseSourceFormMethods = typeof houseSourceFormMethods;
export interface UIClass extends HouseRequestMethods {}
export interface UIClass extends HouseRereadMethods {}
export interface UIClass extends HouseRegionsMethods {}
export interface UIClass extends HouseSourcesMethods {}
export interface UIClass extends HouseSourceFormMethods {}
Object.assign(UIClass.prototype, houseRequestMethods);
Object.assign(UIClass.prototype, houseRereadMethods);
Object.assign(UIClass.prototype, houseRegionsMethods);
Object.assign(UIClass.prototype, houseSourcesMethods);
Object.assign(UIClass.prototype, houseSourceFormMethods);
type HousePageMethods = typeof housePageMethods;
export interface UIClass extends HousePageMethods {}
Object.assign(UIClass.prototype, housePageMethods);
type HouseAddMethods = typeof houseAddMethods;
export interface UIClass extends HouseAddMethods {}
Object.assign(UIClass.prototype, houseAddMethods);
type HouseSameMethods = typeof houseSameMethods;
export interface UIClass extends HouseSameMethods {}
Object.assign(UIClass.prototype, houseSameMethods);
type HousesGalleryMethods = typeof housesGalleryMethods;
export interface UIClass extends HousesGalleryMethods {}
Object.assign(UIClass.prototype, housesGalleryMethods);
type MapHousesMethods = typeof mapHousesMethods;
export interface UIClass extends MapHousesMethods {}
Object.assign(UIClass.prototype, mapHousesMethods);

type PlacesResearchMethods = typeof placesResearchMethods;
export interface UIClass extends PlacesResearchMethods {}
Object.assign(UIClass.prototype, placesResearchMethods);

type PlacesIdentifyMethods = typeof placesIdentifyMethods;
export interface UIClass extends PlacesIdentifyMethods {}
Object.assign(UIClass.prototype, placesIdentifyMethods);

type PlaceMenuMethods = typeof placeMenuMethods;
export interface UIClass extends PlaceMenuMethods {}
Object.assign(UIClass.prototype, placeMenuMethods);

type PlacesFindMethods = typeof placesFindMethods;
export interface UIClass extends PlacesFindMethods {}
Object.assign(UIClass.prototype, placesFindMethods);

type WaitingPlacesMethods = typeof waitingPlacesMethods;
export interface UIClass extends WaitingPlacesMethods {}
Object.assign(UIClass.prototype, waitingPlacesMethods);

type WaitingAsideMethods = typeof waitingAsideMethods;
export interface UIClass extends WaitingAsideMethods {}
Object.assign(UIClass.prototype, waitingAsideMethods);

type WaitingImportMethods = typeof waitingImportMethods;
export interface UIClass extends WaitingImportMethods {}
Object.assign(UIClass.prototype, waitingImportMethods);

type WaitingDeletedMethods = typeof waitingDeletedMethods;
export interface UIClass extends WaitingDeletedMethods {}
Object.assign(UIClass.prototype, waitingDeletedMethods);

type WaitingMissingMethods = typeof waitingMissingMethods;
export interface UIClass extends WaitingMissingMethods {}
Object.assign(UIClass.prototype, waitingMissingMethods);

type WaitingDecideMethods = typeof waitingDecideMethods;
export interface UIClass extends WaitingDecideMethods {}
Object.assign(UIClass.prototype, waitingDecideMethods);

type SplitMethods = typeof splitMethods;
export interface UIClass extends SplitMethods {}
Object.assign(UIClass.prototype, splitMethods);

type StructureMethods = typeof structureMethods;
export interface UIClass extends StructureMethods {}
Object.assign(UIClass.prototype, structureMethods);

type GiftTreeMethods = typeof giftTreeMethods;
export interface UIClass extends GiftTreeMethods {}
Object.assign(UIClass.prototype, giftTreeMethods);

type StructureSelectMethods = typeof structureSelectMethods;
export interface UIClass extends StructureSelectMethods {}
Object.assign(UIClass.prototype, structureSelectMethods);

type SplitFamiliesMethods = typeof splitFamiliesMethods;
export interface UIClass extends SplitFamiliesMethods {}
Object.assign(UIClass.prototype, splitFamiliesMethods);

type SurnamesMethods = typeof surnamesMethods;
export interface UIClass extends SurnamesMethods {}
Object.assign(UIClass.prototype, surnamesMethods);
type SurnameSuggestMethods = typeof surnameSuggestMethods;
export interface UIClass extends SurnameSuggestMethods {}
Object.assign(UIClass.prototype, surnameSuggestMethods);

type FamilyWizardMethods = typeof familyWizardMethods;
export interface UIClass extends FamilyWizardMethods {}
Object.assign(UIClass.prototype, familyWizardMethods);
type RevealMethods = typeof revealMethods;
export interface UIClass extends RevealMethods {}
Object.assign(UIClass.prototype, revealMethods);

type ShareUiMethods = typeof shareUiMethods;
export interface UIClass extends ShareUiMethods {}
Object.assign(UIClass.prototype, shareUiMethods);

type PwaUiMethods = typeof pwaUiMethods;
export interface UIClass extends PwaUiMethods {}
Object.assign(UIClass.prototype, pwaUiMethods);

type FileAccessMethods = typeof fileAccessMethods;
export interface UIClass extends FileAccessMethods {}
Object.assign(UIClass.prototype, fileAccessMethods);

type FileCopyMethods = typeof fileCopyMethods;
export interface UIClass extends FileCopyMethods {}
Object.assign(UIClass.prototype, fileCopyMethods);

type ResearchUiMethods = typeof researchUiMethods;
export interface UIClass extends ResearchUiMethods {}
Object.assign(UIClass.prototype, researchUiMethods);

type ResearchSyncMethods = typeof researchSyncMethods;
export interface UIClass extends ResearchSyncMethods {}
Object.assign(UIClass.prototype, researchSyncMethods);

type ResearchOthersMethods = typeof researchOthersMethods;
export interface UIClass extends ResearchOthersMethods {}
Object.assign(UIClass.prototype, researchOthersMethods);

type ResearchLiveMethods = typeof researchLiveMethods;
export interface UIClass extends ResearchLiveMethods {}
Object.assign(UIClass.prototype, researchLiveMethods);
type ResearchFollowMethods = typeof researchFollowMethods;
export interface UIClass extends ResearchFollowMethods {}
Object.assign(UIClass.prototype, researchFollowMethods);

type OriginalsMethods = typeof originalsMethods;
export interface UIClass extends OriginalsMethods {}
Object.assign(UIClass.prototype, originalsMethods);

type ResearchTreeSettingsMethods = typeof researchTreeSettingsMethods;
export interface UIClass extends ResearchTreeSettingsMethods {}
Object.assign(UIClass.prototype, researchTreeSettingsMethods);

type ArchivesSettingsMethods = typeof archivesSettingsMethods;
type ArchivesSignMethods = typeof archivesSignMethods;
export interface UIClass extends ArchivesSettingsMethods {}
export interface UIClass extends ArchivesSignMethods {}
Object.assign(UIClass.prototype, archivesSettingsMethods);
Object.assign(UIClass.prototype, archivesSignMethods);

type HandoverGiveMethods = typeof handoverGiveMethods;
export interface UIClass extends HandoverGiveMethods {}
Object.assign(UIClass.prototype, handoverGiveMethods);

type HandoverRecipientMethods = typeof handoverRecipientMethods;
export interface UIClass extends HandoverRecipientMethods {}
Object.assign(UIClass.prototype, handoverRecipientMethods);

type HandoverAcceptMethods = typeof handoverAcceptMethods;
export interface UIClass extends HandoverAcceptMethods {}
Object.assign(UIClass.prototype, handoverAcceptMethods);

type HandoverAskMethods = typeof handoverAskMethods;
export interface UIClass extends HandoverAskMethods {}
Object.assign(UIClass.prototype, handoverAskMethods);

type HandoverReviewMethods = typeof handoverReviewMethods;
export interface UIClass extends HandoverReviewMethods {}
Object.assign(UIClass.prototype, handoverReviewMethods);

type HandoverDecideMethods = typeof handoverDecideMethods;
export interface UIClass extends HandoverDecideMethods {}
Object.assign(UIClass.prototype, handoverDecideMethods);

type HandoverAutoMethods = typeof handoverAutoMethods;
export interface UIClass extends HandoverAutoMethods {}
Object.assign(UIClass.prototype, handoverAutoMethods);

type HandoverReturnMethods = typeof handoverReturnMethods;
export interface UIClass extends HandoverReturnMethods {}
Object.assign(UIClass.prototype, handoverReturnMethods);

type ResearchLoadMethods = typeof researchLoadMethods;
export interface UIClass extends ResearchLoadMethods {}
Object.assign(UIClass.prototype, researchLoadMethods);

type ResearchPromoMethods = typeof researchPromoMethods;
export interface UIClass extends ResearchPromoMethods {}
Object.assign(UIClass.prototype, researchPromoMethods);

type ImportNextMethods = typeof importNextMethods;
export interface UIClass extends ImportNextMethods {}
Object.assign(UIClass.prototype, importNextMethods);

type PersonReliabilityMethods = typeof personReliabilityMethods;
export interface UIClass extends PersonReliabilityMethods {}
Object.assign(UIClass.prototype, personReliabilityMethods);

type VerifyUiMethods = typeof verifyUiMethods;
export interface UIClass extends VerifyUiMethods {}
Object.assign(UIClass.prototype, verifyUiMethods);

type FactOriginMethods = typeof factOriginMethods;
export interface UIClass extends FactOriginMethods {}
Object.assign(UIClass.prototype, factOriginMethods);

type ExportGedcomMethods = typeof exportGedcomMethods;
export interface UIClass extends ExportGedcomMethods {}
Object.assign(UIClass.prototype, exportGedcomMethods);

type TourMethods = typeof tourMethods;
export interface UIClass extends TourMethods {}
Object.assign(UIClass.prototype, tourMethods);

type ReleaseNotesMethods = typeof releaseNotesMethods;
export interface UIClass extends ReleaseNotesMethods {}
Object.assign(UIClass.prototype, releaseNotesMethods);

type HelpMethods = typeof helpMethods;
export interface UIClass extends HelpMethods {}
Object.assign(UIClass.prototype, helpMethods);

type HelpAskMethods = typeof helpAskMethods;
export interface UIClass extends HelpAskMethods {}
Object.assign(UIClass.prototype, helpAskMethods);

type ShowcaseOpenMethods = typeof showcaseOpenMethods;
export interface UIClass extends ShowcaseOpenMethods {}
Object.assign(UIClass.prototype, showcaseOpenMethods);

type BrowseScreensMethods = typeof browseScreensMethods;
export interface UIClass extends BrowseScreensMethods {}
Object.assign(UIClass.prototype, browseScreensMethods);

export const UI = new UIClass();

// The modules that UI itself depends on reach it through getUI() (src/ui-ref.ts).
setUIGetter(() => UI);
// The checks of houses read the research's list of houses the UI keeps (spec 145 T9).
setHouseResearchSource(data => UI.houseValidationResearch(data), () => UI.houseRowsOf());
// The rules of lists of houses read what the research knows of them from the same list (spec 202).
setHouseFactsSource(data => UI.houseFactsNow(data), (data, points) => UI.houseFactsWanted(data, points));
// The rules of lists of materials read the files of the Materials window (spec 202).
setMediaFilesSource(data => UI.mediaFactsNow(data));
// "Add to the tree…" of a house's row off the tree opens its dialog (spec 145 T34 §3).
setHouseFamilyAdd((house, row, research) => UI.showHouseAddDialog(house, row, research));
// "Open in Materials" of a list of files in the window Lists (spec 191 §2). Set here, not in materials-ui.ts:
// the two modules import each other in a circle and the hook may not exist yet when that one loads.
openListInMaterials.run = (ui, listId) => {
    ui.closePersonLists();
    ui.openMaterials({ list: listId });
};
