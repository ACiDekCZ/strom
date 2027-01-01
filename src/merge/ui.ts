/**
 * Merge Import - UI Module
 * Handles the merge review modal and user interactions
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { storedTreeWithImages } from '../stored-images.js';
import { imagesBeforeOutput, outputImagesToAwait, withOriginals } from '../ui/output-images.js';
import type { ImageLoadEntry } from '../image-loads.js';
import { TreeRenderer } from '../renderer.js';
import { getUI } from '../ui-ref.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import { PersonId, PartnershipId, Person, StromData, TreeId, PartnershipStatus, type HeldBackEntry, type PersonList } from '../types.js';
import { contentFingerprint } from '../research-link.js';
import { strings } from '../strings.js';
import { runHeavy, activatedElement } from '../ui/busy.js';
import { isResearchCopy, treeOrigin } from '../ui/tree-origin.js';
import {
    MergeState,
    PersonMatch,
    PartnershipConflict,
    PartnershipConflictField
} from './types.js';
import {
    createMergeState,
    updateMatchDecision,
    updateConflictResolution,
    reanalyzeMatches,
    rebaseMergeState,
    findMatchesAsync,
    matchOptionsOf,
    recalcUndecided
} from './matching.js';
import {
    AUTO_CONFIRM_SCORE,
    detectPartnershipConflicts,
    updatePartnershipConflictResolution,
    existingTargetOf,
} from './executor.js';
import { withSexChoice } from './plan-rules.js';
import { matchOfIncoming } from './match-index.js';
import { ValidationResult } from '../validation.js';
import { checkTreeCounts } from '../tree-check.js';
import { PersonPicker } from '../person-picker.js';
import {
    saveCurrentMerge,
    getCurrentMerge,
    getCurrentMergeInfo,
    clearCurrentMerge,
    saveMergeSession,
    loadMergeSession,
    deleteMergeSession,
    updateMergeSession,
    listMergeSessionsInfo,
    hasPendingMerges
} from './persistence.js';
import { shownNameOrEmpty } from '../person-name.js';
import { iconSvg } from '../icons.js';
import { initialMergeTarget } from '../tree-drop.js';
import { closeStepList, MergeWizard, targetBlock, targetBlockText, wizardRoute, type CompareRun, type WizardSource } from './wizard-ui.js';
import type { WizardStep } from './wizard-steps.js';
import { protectedPersonIds, type PrivacyMark } from '../privacy.js';
import { parkDirection, restoreDirection, withoutDirection } from './direction.js';
import { closeText, sourceName } from './wizard-text.js';
import { FILL_KEYS, importedBefore, isRepeatOf, planCounts, repeatCounts, planTakesAll, scopeExample, wizardPlan, type MergePlan, type MergeRecord, type PlanMode, type PlanSource, type ScopeExample } from './plan.js';
import { newTreeName, writePlan, type TargetChange, type WritePhase } from './write.js';
import { changedPeople } from './couple-fills.js';
import { heldLinks, unsentMerges } from './research-hold.js';
import { peopleKeys, sharesPeople, SAME_PEOPLE_MIN } from './same-people.js';
import { exportNotTaken, exportPlan } from './plan-export.js';
import type { Step1Env, Step2Env, Step6Env, TargetRow, UnionConflictLine, WriteStatus } from './steps/context.js';
import { closeNotTaken, parkGedcomSummary, treeLine as targetLine } from './steps/step1-what.js';
import { closeStep3Overlay } from './steps/step3-whom.js';
import { closeStep5Overlay } from './steps/step5-plan.js';
import { closeStep6Detail, writtenWhen } from './steps/step6-done.js';
import { allListsOf, newPersonListId, suggestListName } from '../person-lists-data.js';
import { listDisplayName } from '../person-lists.js';
import { closeStep2Overlay, noteRecalc } from './steps/step2-who.js';
import { listSnapshots } from '../snapshots.js';
import { formatRelativeDateTime } from '../format.js';
import { getCurrentLanguage } from '../strings.js';
import { shareDateText, shareReplySummary, type ShareReplySummary } from '../share-diff.js';
import { SettingsManager } from '../settings.js';
import { CryptoSession } from '../crypto.js';
import { importProgramName } from '../import-next.js';
import type { GedcomDroppedTag } from '../ged-parser.js';
import { poolTreeImages, treeImages } from '../image-intern.js';
import { ensureImageMeta } from '../media-pool.js';
import { registerMemoryImages, collectPoolRefIds } from '../pool-memory.js';

// Auto-save debounce delay (ms)
const AUTO_SAVE_DELAY = 2000;

/** The warning mark of the merge (no emoji): a stroked triangle in the warning colour, the text beside it says what. */
const MERGE_WARNING_MARK = iconSvg('alert-triangle', { size: 14, className: 'merge-warning-mark' });

/**
 * MergerUI class - handles merge modal UI
 */

/** From this many people in both trees the matching says its state at once (it runs longer than 120 ms). */
export const MERGE_ANALYSIS_LONG_AT = 1000;

/** The matching of `a` and `b` runs long (§8: its words at once). */
export function mergeAnalysisLong(a: StromData, b: StromData): boolean {
    return Object.keys(a.persons).length + Object.keys(b.persons).length >= MERGE_ANALYSIS_LONG_AT;
}

/** A merge shown with its record (step 6, the Merge history's record): its tree, the tree's name, how it was written. */
export interface ShownMerge {
    treeId: TreeId;
    name: string;
    record: MergeRecord;
    mode: PlanMode;
}

/** A merge just written (spec 134 §9): what step 6, its actions and the toast after it need. */
interface WrittenMerge {
    treeId: TreeId;
    /** The tree written into, or the new tree's name. */
    name: string;
    record: MergeRecord;
    mode: PlanMode;
    /** Written into a new tree (New tree, or Into a new tree of K6.3). */
    newTree: boolean;
    /** A GEDCOM file; `importId` its import record in the written tree. */
    gedcom: boolean;
    importId?: string;
    /** The guide started in Manage trees: Done goes back there. */
    fromTreeManager: boolean;
    /** The toast after Done was shown (not again when What happened opens the step once more). */
    toasted?: boolean;
}

class MergerUIClass {
    private mergeState: MergeState | null = null;
    /** The import's new images going into the pool (poolIncoming); what reads the import whole waits for it. */
    private incomingPooling: Promise<void> = Promise.resolve();
    private manualMatchPicker: PersonPicker | null = null;

    // Escape handling and auto-save
    private hasUnsavedChanges: boolean = false;
    private escapeHandler: ((e: KeyboardEvent) => void) | null = null;
    private autoSaveTimeout: ReturnType<typeof setTimeout> | null = null;
    private incomingFileName?: string;
    /** A merge of a GEDCOM file: its import record in the incoming data (spec 066). */
    private gedcomImport?: { gedcom: true; importId?: string };

    // Track if opened from tree manager (for returning to it)
    private openedFromTreeManager: boolean = false;
    private targetTreeName?: string;
    private sourceTreeName?: string;
    /**
     * A resumed saved merge: its session, kept until the merge is written or
     * thrown away; its state is saved back into it (spec 134 K0.6).
     */
    private resumedSessionId?: string;
    /** A tree the import cannot go to beside the source tree (a view's own tree, §2). */
    private excludeTarget?: TreeId;
    /** The target chosen at the start that is not the open tree: read after the guide opens (§2). */
    private initialTarget: TreeId | null = null;
    /** What the import is, for the guide's fresh choices (spec 134 §1). */
    private sourceInfo: Pick<PlanSource, 'kind' | 'fingerprint' | 'treeId'> = { kind: 'json' };
    /** The merge just written: the guide stands on step 6 until Done (§9). */
    private written: WrittenMerge | null = null;
    /** The last merge written and closed, with its state: the toast's What happened opens its step 6 again. */
    private lastWritten: { w: WrittenMerge; state: MergeState; plan: MergePlan } | null = null;
    /** The toast of the last Done ("{n} added…" · Undo · What happened): it goes when its merge is undone. */
    private writtenToast: { recordId: string; close: () => void } | null = null;

    /** The import guide's frame: steps, counts, footer (spec 134 §1). */
    private readonly wizard = new MergeWizard({
        state: () => this.mergeState,
        changed: () => this.markUnsavedChanges(),
        moved: () => { if (this.hasUnsavedChanges) this.scheduleAutoSave(); },
        saveForLater: () => this.saveForLater(),
        finishCompare: () => this.closeMergeModalInternal(),
        write: (plan, opts) => this.write(plan, opts),
        openBackups: () => this.openTargetDialog('backups'),
        saveTargetFile: () => this.openTargetDialog('export'),
        step2: () => this.step2Env(),
        compare: run => this.compare(run),
        downloadJson: () => this.downloadJson(),
        step1: () => this.step1Env(),
        savePlan: plan => this.savePlan(plan),
        step6: () => this.step6Env(),
        finishDone: () => void this.finishDone(),
    });

    /** Step 1: the target whose data is the merge state's `existingData` (null: none loaded). */
    private targetLoaded: TreeId | null = null;
    /** Step 1: the latest backup of each tree, as said ("today 9:12"), once read. */
    private readonly backups = new Map<TreeId, string | null>();
    /** Step 1: the import is a GEDCOM file being read now; its summary (`#gedcom-summary`) is step 1's left column. */
    private gedcomLive = false;
    /** A protected file (spec 151 §13): its mark, for step 1's sentences; null otherwise (or resumed). */
    private protectedImport: PrivacyMark | null = null;
    /** A reply's protected people of the tree (startMerge's replyProtected). */
    private replyProtected: PersonId[] | null = null;
    /** The reply's changes of those people and of the tree's protected houses, not taken over (startMerge's replyHeldBack, replyHeldHouses). */
    private replyHeldBack: HeldBackEntry[] | null = null;
    /** A reply to a share whose protection is not known (spec 179 K5.3): step 1 says how it merges. */
    private replyUnknownPrivacy = false;
    /** A reply to a share: when the share was written (ms), for step 1's counts. */
    private replyShareDate: number | null = null;
    /** Step 1: a reply's counts against the share, for the tree they were counted over. */
    private shareCache: { tree: StromData; value: ShareReplySummary } | null = null;
    /** Step 1: the scope's example, for the target and comparison it was found over. */
    private exampleCache: { key: string; value: ScopeExample | null } | null = null;
    /** K9.5: the import's people keys and, per tree linked to a research, whether it has them (null: being read). */
    private givenTarget: TreeId | null = null;
    private samePeopleCache: { key: string; keys: Set<string>; trees: Map<TreeId, boolean | null> } | null = null;

    // ==================== INITIALIZATION ====================

    /**
     * Start merge process with incoming data
     * @param incomingData The data to merge into current tree
     * @param sourceTreeIdOrFileName Either a TreeId (for tree-to-tree merge) or a filename (for file import)
     * @param fromTreeManager Whether this merge was opened from the tree manager
     * @param source What the import is (a shared packet, a view…) and its fingerprint, for the guide
     */
    startMerge(
        incomingData: StromData, sourceTreeIdOrFileName?: string | TreeId, fromTreeManager: boolean = false,
        gedcomImport?: { gedcom: true; importId?: string },
        source?: Partial<Pick<PlanSource, 'kind' | 'fingerprint'>>,
        opts: { mode?: PlanMode; gedcomLive?: boolean; exclude?: TreeId;
            /** The target asked for (a drop on its row in Manage trees, K10.3): chosen when it can take the import. */
            target?: TreeId;
            /** The way was chosen before the guide (Change structure… › From another tree): compared right away. */
            compare?: boolean;
            /**
             * A protected file (spec 151 §13, B6): New tree first unless a target
             * was asked for, its living never write their details over the tree's.
             */
            protectedImport?: PrivacyMark | null;
            /**
             * A reply to a share of the tree (1210 C9): the tree's people the
             * share protected, whose names and dates in the reply are the share's.
             */
            replyProtected?: PersonId[];
            /** Of those, the ones the sender changed and which details (PlanSource.heldBack). */
            replyHeldBack?: { id: PersonId; fields: string[] }[];
            /** The tree's protected houses the reply changed (spec 179 K5.2, PlanSource.heldBack). */
            replyHeldHouses?: { kind: 'house'; id: string; fields: string[] }[];
            /** The tree's places whose location the reply changed under words several places were shared with (B078). */
            replyHeldPlaces?: { kind: 'place'; id: string; fields: string[] }[];
            /** The tree's places and houses the reply changed that keep the tree's own word (keptPlacesAndHouses). */
            replyKept?: HeldBackEntry[];
            /** A reply to a share whose protection is not known (K5.3). */
            replyUnknownPrivacy?: boolean;
            /** A reply to a share: the tree as it was shared (its baseline), for scope s) (spec 179 §5). */
            replyBase?: StromData | null;
            /** When that share was written (ms), for step 1's counts. */
            replyShareDate?: number | null } = {},
    ): void {
        const existingData = DataManager.getData();
        this.gedcomImport = gedcomImport;
        this.resumedSessionId = undefined;
        this.excludeTarget = opts.exclude;

        // Create merge state: nobody compared yet, step 1's Compare matches
        // the import with the chosen target (spec 134 §3).
        // Another merge: the toast's What happened no longer opens the last one.
        this.lastWritten = null;
        this.written = null;
        this.mergeState = createMergeState(existingData, incomingData, { match: false });
        this.mergeState.phase = 'reviewing';
        if (opts.replyBase) this.mergeState.base = opts.replyBase;
        this.replyShareDate = opts.replyShareDate ?? null;
        this.shareCache = null;
        this.resumedState = false;
        this.gedcomLive = !!opts.gedcomLive;
        this.protectedImport = opts.protectedImport ?? null;
        this.replyProtected = opts.replyProtected?.length ? [...opts.replyProtected] : null;
        const held: HeldBackEntry[] = [
            ...(opts.replyHeldBack ?? []).map(h => ({ id: h.id, fields: [...h.fields] })),
            ...(opts.replyHeldHouses ?? []).map(h => ({ kind: 'house' as const, id: h.id, fields: [...h.fields] })),
            ...(opts.replyHeldPlaces ?? []).map(h => ({ kind: 'place' as const, id: h.id, fields: [...h.fields] })),
            ...(opts.replyKept ?? []).map(h => ({ ...h, fields: [...h.fields] })),
        ];
        this.replyHeldBack = held.length ? held : null;
        this.replyUnknownPrivacy = !!opts.replyUnknownPrivacy;
        this.initialMode = opts.mode ?? (this.protectedImport && !opts.target ? 'new' : undefined);
        this.exampleCache = null;
        this.backups.clear();
        // The target and its data as matched, for a resumed merge to compare (spec 134 K0.6).
        // The open tree is the target when it can be one; otherwise the import starts as a new tree.
        // Two trees or a view (§2): the open tree, else the first tree that can take it, read only
        // for the comparison; nothing is switched to before the write.
        const openId = DataManager.isViewMode() ? null : DataManager.getCurrentTreeId();
        const sourceTreeId = sourceTreeIdOrFileName && TreeManager.getTreeMetadata(sourceTreeIdOrFileName as TreeId)
            ? sourceTreeIdOrFileName as TreeId : null;
        const usable = (id: TreeId | null): id is TreeId => !!id && id !== sourceTreeId && id !== opts.exclude && !targetBlock(id);
        const twoTrees = source?.kind === 'tree' || source?.kind === 'view';
        const { targetId, keepAdd } = initialMergeTarget({
            requested: opts.target ?? null, openId, trees: TreeManager.getTrees().map(t => t.id), usable, twoTrees,
        });
        const targetOpen = !!targetId && targetId === openId;
        if (targetOpen) this.mergeState.target = { treeId: targetId, fingerprint: contentFingerprint(existingData) };
        this.targetLoaded = targetOpen ? targetId : null;
        this.initialTarget = targetId && !targetOpen ? targetId : null;
        this.givenTarget = opts.target && opts.target === targetId ? targetId : null;
        // Into an empty tree there is nothing to compare with: New tree first (the tree stays a choice).
        const emptyOpen = targetOpen && Object.values(existingData.persons).every(p => p.isPlaceholder);
        // A tree asked for: Add to it (a blocked one says why on its tile, no other is chosen for it).
        if (keepAdd) this.initialMode = this.initialMode ?? 'add';
        else if (!targetId) this.initialMode = 'new';
        else if (emptyOpen && !this.initialMode) this.initialMode = 'new';
        this.hasUnsavedChanges = false;
        this.openedFromTreeManager = fromTreeManager;

        // The target's name: the tree merged into, not the open one (that may be the source, 134 V-N4).
        this.targetTreeName = targetId ? TreeManager.getTreeMetadata(targetId)?.name : undefined;

        // Determine if this is a tree-to-tree merge or file import
        const fromTree = !!sourceTreeIdOrFileName && !!TreeManager.getTreeMetadata(sourceTreeIdOrFileName as TreeId);
        if (fromTree) {
            const sourceTreeId = sourceTreeIdOrFileName as TreeId;
            this.sourceTreeName = TreeManager.getTreeMetadata(sourceTreeId)?.name;
            this.incomingFileName = this.sourceTreeName;
        } else {
            this.sourceTreeName = undefined;
            this.incomingFileName = sourceTreeIdOrFileName as string | undefined;
        }
        this.sourceInfo = {
            kind: source?.kind ?? (gedcomImport ? 'ged' : fromTree ? 'tree' : 'json'),
            ...(source?.fingerprint ? { fingerprint: source.fingerprint } : {}),
            ...(fromTree ? { treeId: sourceTreeIdOrFileName as TreeId } : {}),
        };

        // Setup escape handler
        this.setupEscapeHandler();

        this.poolIncoming();

        // Show modal
        this.showMergeModal();
        // A target that is not the open tree: read for the comparison, the step drawn again with it.
        const later = this.initialTarget;
        const compare = (): void => { if (opts.compare) this.wizard.compareAtOnce(); };
        if (later) void this.loadTarget(later).then(ok => { if (ok) { this.wizard.refresh({ body: true }); compare(); } });
        else compare();
    }

    /**
     * Resume merge from saved state
     */
    resumeMerge(state: MergeState, fileName?: string, targetTreeName?: string, sourceTreeName?: string): void {
        // Another merge: the toast's What happened no longer opens the last one.
        this.lastWritten = null;
        this.written = null;
        this.mergeState = state;
        this.resumedState = true;
        this.gedcomImport = undefined;
        this.gedcomLive = false;
        this.protectedImport = null;
        this.replyProtected = null;
        this.replyHeldBack = null;
        this.replyUnknownPrivacy = false;
        this.replyShareDate = null;
        this.shareCache = null;
        this.initialMode = undefined;
        this.exampleCache = null;
        this.targetLoaded = state.target?.treeId ?? null;
        this.resumedSessionId = undefined;
        this.excludeTarget = undefined;
        this.initialTarget = null;
        this.hasUnsavedChanges = false;
        this.incomingFileName = fileName;
        this.targetTreeName = targetTreeName;
        this.sourceTreeName = sourceTreeName;
        this.sourceInfo = { kind: sourceTreeName ? 'tree' : 'json' };
        // A session saved before images were pooled holds their data URLs.
        this.poolIncoming();

        // Setup escape handler
        this.setupEscapeHandler();

        // Show modal
        this.showMergeModal();
    }

    /**
     * Resume current pending merge (auto-saved)
     */
    async resumeCurrentMerge(): Promise<boolean> {
        const saved = await getCurrentMerge();
        if (!saved) return false;
        const state = await this.overCurrentTarget(saved);

        const info = await getCurrentMergeInfo();
        this.resumeMerge(state, info?.incomingFileName);
        if (state !== saved) this.markUnsavedChanges();
        return true;
    }

    /**
     * Resume saved merge session by ID
     * @param sessionId The session ID to resume
     * @param fromTreeManager Whether this was opened from tree manager (for returning to it)
     */
    async resumeSavedMerge(sessionId: string, fromTreeManager: boolean = false): Promise<boolean> {
        const sessions = await listMergeSessionsInfo();
        const session = sessions.find(s => s.id === sessionId);
        if (!session) return false;

        const saved = await loadMergeSession(sessionId);
        if (!saved) return false;
        const state = await this.overCurrentTarget(saved);

        // The session stays until the merge is written or thrown away: the
        // state goes back into it (spec 134 K0.6). Deleting it here lost the
        // merge when the wizard closed before the next save.
        this.openedFromTreeManager = fromTreeManager;
        this.resumeMerge(state, session.incomingFileName, session.targetTreeName, session.sourceTreeName);
        this.resumedSessionId = sessionId;
        if (state !== saved) this.markUnsavedChanges();
        return true;
    }

    /**
     * A resumed merge over its target as the tree is now (spec 134 K0.6):
     * when the tree changed since the matching, the person is told and the
     * matches can be found again over the current data, the answers kept
     * where their people still exist. Otherwise (or when the tree cannot be
     * read) the merge goes on over the copy from the matching, said so.
     */
    private async overCurrentTarget(state: MergeState): Promise<MergeState> {
        const target = state.target;
        if (!target) return state;   // a session saved before the target was kept
        const current = !DataManager.isViewMode() && DataManager.getCurrentTreeId() === target.treeId
            ? DataManager.getData()
            : TreeManager.getTreeMetadata(target.treeId) ? await storedTreeWithImages(target.treeId) : null;
        if (!current) {
            await getUI().showAlert(strings.merge.resumeTargetMissing, 'warning');
            return state;
        }
        const fingerprint = contentFingerprint(current);
        if (fingerprint === target.fingerprint) return state;
        const again = await getUI().showConfirm(strings.merge.resumeTargetChanged, strings.merge.resumeTargetChangedTitle,
            { ok: strings.merge.resumeRecompute, cancel: strings.merge.resumeKeepCopy });
        if (!again) return state;
        return rebaseMergeState(state, current, { treeId: target.treeId, fingerprint });
    }

    // ==================== ESCAPE HANDLING ====================

    /**
     * Setup escape key handler
     */
    private setupEscapeHandler(): void {
        this.removeEscapeHandler();

        this.escapeHandler = (e: KeyboardEvent) => {
            // A dialog opened from the guide (Backups…, Export) stands in its place: Esc is its.
            if (e.key === 'Escape' && document.getElementById('merge-modal')?.classList.contains('active')) {
                e.preventDefault();
                e.stopPropagation();
                this.handleEscapePress();
            }
        };
        document.addEventListener('keydown', this.escapeHandler, true);
    }

    /**
     * Remove escape key handler
     */
    private removeEscapeHandler(): void {
        if (this.escapeHandler) {
            document.removeEventListener('keydown', this.escapeHandler, true);
            this.escapeHandler = null;
        }
    }

    /**
     * Handle escape key press
     */
    private handleEscapePress(): void {
        // A tree preview / comparison opened from the wizard sits above it:
        // close that first. This capture handler stops the key, so the central
        // cascade (misc.ts) that closes them elsewhere never sees it.
        if (TreePreview.isOpen()) {
            TreePreview.close();
            return;
        }
        if (TreeCompare.isOpen()) {
            TreeCompare.close();
            return;
        }
        // The open list of steps over the guide's way.
        if (closeStepList()) return;
        // Step 1's list of what is not taken over sits above the guide.
        if (closeNotTaken()) return;
        // Step 2's question about the sex, the answers asked for again, its overview.
        if (closeStep2Overlay()) return;
        // Step 3's dialogs (5a, 5c) and its branch preview sheet.
        if (closeStep3Overlay()) return;
        // Step 5's preview sheet, its detailed list.
        if (closeStep5Overlay()) return;
        // The detailed list of the done step.
        if (closeStep6Detail()) return;

        // Check if the manual match dialog is open
        const manualDialog = document.getElementById('merge-manual-dialog');

        if (manualDialog?.classList.contains('active')) {
            this.closeManualMatchDialog();
            return;
        }

        // Check if close confirmation        // Check if close confirmation is open
        const closeConfirm = document.getElementById('merge-close-confirm');
        if (closeConfirm?.classList.contains('active')) {
            this.hideCloseConfirmation();
            return;
        }

        // Main merge modal - check for unsaved changes
        if (this.hasUnsavedChanges) {
            this.showCloseConfirmation();
        } else {
            this.closeMergeModal();
        }
    }

    /**
     * Show close confirmation dialog
     */
    private showCloseConfirmation(): void {
        const dialog = document.getElementById('merge-close-confirm');
        if (dialog) {
            const message = dialog.querySelector('.merge-close-message');
            const state = this.mergeState;
            if (message && state) {
                // The pairs that are asked about; one recognised by itself was nobody's decision.
                const asked = state.matches.filter(m => state.decisions.has(m.incomingId) || m.score < AUTO_CONFIRM_SCORE);
                const pairs = asked.length;
                const open = asked.filter(m => !state.decisions.has(m.incomingId)).length;
                const groups = (wizardPlan(state)?.groups ?? []).filter(g => g.decision === null).length;
                message.textContent = closeText({ decided: pairs - open, of: pairs }, groups);
            }
            dialog.classList.add('active');
        }
    }

    /**
     * Hide close confirmation dialog
     */
    private hideCloseConfirmation(): void {
        const dialog = document.getElementById('merge-close-confirm');
        if (dialog) {
            dialog.classList.remove('active');
        }
    }

    /**
     * Handle close confirmation: discard changes
     */
    handleCloseDiscard(): void {
        this.hideCloseConfirmation();
        if (this.resumedSessionId) void deleteMergeSession(this.resumedSessionId);
        void clearCurrentMerge();
        this.closeMergeModalInternal();
    }

    /**
     * Handle close confirmation: save for later
     */
    handleCloseSave(): void {
        const stored = this.storeForLater();
        this.hideCloseConfirmation();
        this.closeMergeModalInternal();
        this.announceSessionChange(stored);
    }

    /**
     * Handle close confirmation: continue merging
     */
    handleCloseCancel(): void {
        this.hideCloseConfirmation();
    }

    /**
     * Store the open merge as a saved session (a resumed one in its own place)
     * and say where it waits (13j): in Manage trees by the tree it goes into,
     * a new tree's among the Unfinished merges. Resolves once the
     * session is stored (or its write failed).
     */
    private storeForLater(): Promise<void> {
        const state = this.mergeState;
        if (!state) return Promise.resolve();
        // Saved once the import's images are pooled: the session names them by reference.
        const pooled = this.incomingPooling;
        const sessionId = this.resumedSessionId;
        let stored: Promise<unknown>;
        if (sessionId) {
            stored = pooled.then(() => updateMergeSession(sessionId, state, this.sessionNames()));
        } else {
            // Generate display name from tree names
            const displayName = this.targetTreeName && this.sourceTreeName
                ? `${this.targetTreeName} + ${this.sourceTreeName}`
                : this.incomingFileName || 'Merge';
            const { targetTreeName, sourceTreeName } = this;
            stored = pooled.then(() => saveMergeSession(state, displayName, targetTreeName, sourceTreeName));
        }
        const ws = state.wizard;
        getUI().showToast(ws ? ws.choices.targetTreeId && ws.choices.mode !== 'new' ? strings.mergeWizard.savedLater(ws.choices.targetName) : strings.mergeWizard.savedLaterNew : strings.merge.closeSave, 6000);
        return stored.then(() => undefined, () => undefined);
    }

    /**
     * Tell an open Manage trees that the saved merges changed, once the
     * session is stored: the save waits for the import's images to be pooled,
     * so a list read at once would not have it yet.
     */
    private announceSessionChange(stored: Promise<void>): void {
        void stored.then(() => window.dispatchEvent(new CustomEvent('strom:merge-session-changed')));
    }

    /**
     * Save current merge for later (direct action from button)
     */
    saveForLater(): void {
        // Written (step 6): the footer's link saves the list of what happened (Save the list…).
        if (this.written) {
            const plan = this.wizard.currentPlan;
            if (plan) this.savePlan(plan);
            return;
        }
        const stored = this.storeForLater();
        this.closeMergeModalInternal();
        this.announceSessionChange(stored);
    }

    // ==================== AUTO-SAVE ====================

    /**
     * Mark that changes have been made
     */
    private markUnsavedChanges(): void {
        this.hasUnsavedChanges = true;
        this.scheduleAutoSave();
    }

    /**
     * Schedule auto-save (debounced)
     */
    private scheduleAutoSave(): void {
        if (this.autoSaveTimeout) {
            clearTimeout(this.autoSaveTimeout);
        }

        this.autoSaveTimeout = setTimeout(() => {
            this.performAutoSave();
        }, AUTO_SAVE_DELAY);
    }

    /** The names a saved merge's row says: the tree merged into and the tree merged (none for a file). */
    private sessionNames(): { targetTreeName?: string; sourceTreeName?: string } {
        return { targetTreeName: this.targetTreeName, sourceTreeName: this.sourceTreeName };
    }

    /**
     * Perform auto-save
     */
    private performAutoSave(): void {
        const state = this.mergeState;
        if (!state) return;
        // After the import's images are in the pool: the session holds their references.
        void this.incomingPooling.then(() => {
            if (this.mergeState !== state) return;
            if (this.resumedSessionId) void updateMergeSession(this.resumedSessionId, state, this.sessionNames());
            else void saveCurrentMerge(state, this.incomingFileName);
        });
    }

    /**
     * The import's images into the pool (spec 135 D10a), as an import of a
     * file stores them: the merge holds the import with references, not with
     * hundreds of MB of data URLs, and its saved sessions name them. The
     * import's data as given stay as they are (another part of the app may
     * hold them); the merge takes the pooled copy while it still has that
     * import. Encrypted and locked: the import stays as it is.
     */
    private poolIncoming(): void {
        const state = this.mergeState;
        if (!state) return;
        const encrypted = SettingsManager.isEncryptionEnabled();
        if (encrypted && !CryptoSession.isUnlocked()) return;
        const original = state.incomingData;
        this.incomingPooling = poolTreeImages(original, 'merge:incoming', encrypted, pooled => {
            if (this.mergeState !== state || state.incomingData !== original) return false;
            state.incomingData = pooled;
            this.exampleCache = null;
            return true;
        })
            // A saved session's images: their catalog entries, so they compare with the tree's (image-equal.ts).
            .then(() => ensureImageMeta(treeImages(state.incomingData).refIds))
            .then(() => undefined, err => { console.warn('The import\'s images could not be pooled', err); });
    }

    /** The content ids of the pooled images the open merge holds (its trees, the import), for the pool's cleanup. */
    heldImageIds(): Set<string> {
        const state = this.mergeState;
        return state ? collectPoolRefIds([state.existingData, state.incomingData], new Set()) : new Set();
    }

    /**
     * Clear auto-save timeout
     */
    private clearAutoSave(): void {
        if (this.autoSaveTimeout) {
            clearTimeout(this.autoSaveTimeout);
            this.autoSaveTimeout = null;
        }
    }

    // ==================== PENDING MERGES ====================

    /**
     * Check if there are pending merges
     */
    async hasPendingMerges(): Promise<boolean> {
        return hasPendingMerges();
    }

    /**
     * Get pending merge info for display
     */
    async getPendingMergeInfo(): Promise<{ current: Awaited<ReturnType<typeof getCurrentMergeInfo>>; saved: Awaited<ReturnType<typeof listMergeSessionsInfo>> }> {
        return {
            current: await getCurrentMergeInfo(),
            saved: await listMergeSessionsInfo()
        };
    }

    /**
     * Discard current pending merge
     */
    discardCurrentMerge(): void {
        clearCurrentMerge();
    }

    /**
     * Discard saved merge session
     */
    discardSavedMerge(sessionId: string): void {
        deleteMergeSession(sessionId);
    }

    // ==================== MODAL DISPLAY ====================

    /**
     * Show the merge review modal
     */
    private showMergeModal(): void {
        if (!this.mergeState) return;

        const modal = document.getElementById('merge-modal');
        if (!modal) return;

        // A merge saved before the guide existed had its comparison run.
        this.renderValidationBanner();
        // An import's "nothing to review · Report ›" belongs to the tree before; the guide's own messages follow.
        getUI().closeCleanImportToast();
        modal.classList.add('active');
        this.wizard.open(this.wizardSource(), { compared: this.resumedState });
    }

    /** Whether the open merge was resumed (its comparison ran), for the guide's start. */
    private resumedState = false;
    /** The mode the guide starts in (none: Add to a tree). */
    private initialMode?: PlanMode;

    /** The import and its target, for the guide's fresh choices. */
    private wizardSource(): WizardSource {
        const state = this.mergeState!;
        const targetTreeId = state.target?.treeId ?? this.initialTarget ?? null;
        const label = this.sourceTreeName || this.incomingFileName || strings.mergeWizard.titleImport;
        const program = this.sourceProgram();
        return {
            source: {
                kind: this.sourceInfo.kind,
                label,
                ...(program ? { program } : {}),
                persons: Object.values(state.incomingData.persons).filter(p => !p.isPlaceholder).length,
                ...(this.sourceInfo.fingerprint ? { fingerprint: this.sourceInfo.fingerprint } : {}),
                ...(this.sourceInfo.treeId ? { treeId: this.sourceInfo.treeId } : {}),
                ...(this.sourceInfo.kind === 'tree' && TreeManager.canSendToResearch(this.sourceInfo.treeId) ? { research: true as const } : {}),
                ...(this.gedcomImport?.importId ? { importId: this.gedcomImport.importId } : {}),
                ...(this.protectedImport ? { protectedIds: protectedPersonIds(state.incomingData) }
                    : this.replyProtected ? { protectedIds: [...this.replyProtected] } : {}),
                ...(this.replyHeldBack ? { heldBack: this.replyHeldBack.map(h => ({ ...h, fields: [...h.fields] })) } : {}),
            },
            ...(state.base ? { base: state.base } : {}),
            ...(this.initialMode ? { mode: this.initialMode } : {}),
            targetTreeId,
            targetName: (targetTreeId ? TreeManager.getTreeMetadata(targetTreeId)?.name || this.targetTreeName : undefined)
                || strings.treeManager.newTree,
            // Only a tree that owns its research has one: a copy is a tree without research (spec 139 K5.3).
            ...(TreeManager.canSendToResearch(targetTreeId) ? { research: true } : {}),
            saved: program ? SettingsManager.getMergeRule(program) : null,
        };
    }

    /** The program a GEDCOM file names in its header (`HEAD.SOUR`), '' when it names none or the import is no such file (K10.4). */
    private sourceProgram(): string {
        if (this.sourceInfo.kind !== 'ged') return '';
        const importId = this.gedcomImport?.importId;
        const rec = importId ? this.mergeState?.incomingData.imports?.find(r => r.id === importId) : undefined;
        return rec?.program.trim() ? importProgramName(rec) : '';
    }

    // ==================== STEP 1 (spec 134 §3) ====================

    /** What step 1 reads and does beyond the choices. */
    private step1Env(): Step1Env {
        return {
            gedcomSummary: () => (this.gedcomLive ? document.getElementById('gedcom-summary') : null),
            protectedImport: () => this.protectedImport,
            replyUnknownPrivacy: () => this.replyUnknownPrivacy,
            replyHasBaseline: () => !!this.mergeState?.base,
            shareInfo: () => this.shareInfo(),
            sourceMeta: () => this.sourceMeta(),
            sourceTiles: () => this.sourceTiles(),
            notTaken: () => this.notTaken(),
            sourceTree: () => {
                const id = this.sourceInfo.kind === 'tree' ? this.sourceInfo.treeId : undefined;
                const meta = id ? TreeManager.getTreeMetadata(id) : undefined;
                return id && meta ? this.targetRow(id) : null;
            },
            targets: () => this.targetRows(),
            setMode: mode => this.setStep1Mode(mode),
            selectTarget: id => { void this.selectTarget(id); },
            swapBlocked: () => {
                const id = this.sourceInfo.treeId;
                const block = id ? targetBlock(id) : 'readOnly';
                return block && id ? targetBlockText(block, id) : block ? strings.mergeWizard.blockReadOnly : '';
            },
            swap: () => { void this.swap(); },
            targetGiven: () => {
                const id = this.mergeState?.wizard?.choices.targetTreeId;
                return !!id && (id === this.givenTarget || !DataManager.isViewMode() && id === DataManager.getCurrentTreeId());
            },
            endFollow: () => this.endFollow(),
            endFollowAsk: id => { void this.blockDialog(id).then(ok => { if (ok) this.endFollow(); }); },
            encLocked: () => this.encLocked(),
            unlock: () => { void this.unlockTarget(); },
            example: () => this.example(),
            repeat: () => this.repeatLine(),
            samePeople: () => this.samePeopleTree(),
            saveNotTaken: () => this.saveNotTaken(),
        };
    }

    /** A reply to a share with its baseline: what it brings against the share, and the share's date (spec 179 §5); null otherwise. */
    private shareInfo(): { date: string; summary: ShareReplySummary } | null {
        const state = this.mergeState;
        if (!state?.base || this.sourceInfo.kind !== 'share') return null;
        if (this.shareCache?.tree !== state.existingData) {
            this.shareCache = { tree: state.existingData, value: shareReplySummary(state.existingData, state.incomingData, state.base,
                { protectedIds: this.replyProtected ?? [], heldBack: this.replyHeldBack ?? [] }) };
        }
        return { date: shareDateText(this.replyShareDate), summary: this.shareCache.value };
    }

    /** The GEDCOM file's program, date and encoding ("MyHeritage · 14 NOV 2026 · UTF-8"). */
    private sourceMeta(): string {
        const state = this.mergeState;
        const importId = this.gedcomImport?.importId;
        const rec = importId ? state?.incomingData.imports?.find(r => r.id === importId) : undefined;
        if (!rec) return '';
        const names = strings.gedcom.encodingNames as Record<string, string>;
        const enc = rec.encoding ? names[rec.encoding] ?? rec.encoding : '';
        return [importProgramName(rec), rec.fileDate ?? '', enc].filter(Boolean).join(' · ');
    }

    /** What the import holds, as tiles (an import that is not a GEDCOM file being read). */
    private sourceTiles(): Array<[string, number]> {
        const data = this.mergeState?.incomingData;
        if (!data) return [];
        const G = strings.gedcom;
        const persons = Object.values(data.persons);
        return [
            [G.persons, persons.filter(p => !p.isPlaceholder).length],
            [G.partnerships, Object.keys(data.partnerships).length],
            [G.photos, persons.filter(p => !!p.photo).length],
            [G.sources, Object.keys(data.sources ?? {}).length],
            [G.events, persons.reduce((n, p) => n + (p.events?.length ?? 0), 0)],
        ];
    }

    private notTaken(): readonly GedcomDroppedTag[] {
        if (!this.gedcomLive) return [];
        try {
            return getUI().gedcomResult?.stats.droppedTags ?? [];
        } catch {
            return [];
        }
    }

    /** A tree as a row of step 1's list: its line and why it cannot be the target. */
    private targetRow(id: TreeId): TargetRow {
        const meta = TreeManager.getTreeMetadata(id);
        const block = targetBlock(id);
        // A research tree and a copy said as Manage trees' third line says them (spec 139 K5.2, K5.3); a tree
        // never tied to a research says no word of it here (134 §11).
        const said = meta ? treeOrigin(meta) : null;
        const copy = !!meta && said?.kind === 'copy' && isResearchCopy(meta);
        const origin = said && (said.kind === 'research' || copy) ? said : null;
        return {
            treeId: id,
            name: meta?.name ?? '',
            persons: meta?.personCount ?? 0,
            open: !DataManager.isViewMode() && DataManager.getCurrentTreeId() === id,
            research: TreeManager.canSendToResearch(id),
            origin: origin?.text ?? '',
            copy,
            backup: this.backups.get(id) ?? null,
            block,
            why: block ? targetBlockText(block, id) : '',
        };
    }

    /**
     * A tree that cannot take the import, when it is the only one (§2: 2f,
     * 2g, 2j): a dialog says why with its way out. Locked: Open Manage trees;
     * followed live: End following (true, the tree takes it then). False:
     * another tree to choose, or nothing to do now.
     */
    async blockDialog(treeId: TreeId): Promise<boolean> {
        const block = targetBlock(treeId);
        if (!block) return true;
        const W = strings.mergeWizard;
        const name = TreeManager.getTreeMetadata(treeId)?.name ?? '';
        const ui = getUI();
        if (block === 'live') {
            const end = await ui.showConfirm(W.blockLive, W.blockLiveTitle(name),
                { ok: W.blockLiveAction, cancel: W.pickOther });
            if (!end) return false;
            ui.setLiveFollow(false);
            return !targetBlock(treeId);
        }
        if (block === 'locked') {
            const manage = await ui.showConfirm(targetBlockText(block, treeId), W.blockLiveTitle(name),
                { ok: strings.treeManager.manageTreesTitle, cancel: W.pickOther });
            if (manage) ui.showTreeManagerDialog();
            return false;
        }
        await ui.showAlert(targetBlockText(block, treeId), 'warning', W.blockLiveTitle(name));
        return false;
    }

    /** "End following" of step 1's line (2f): the open tree is written to again, step 1 goes on with it as the target. */
    private endFollow(): void {
        const ws = this.mergeState?.wizard;
        if (!ws) return;
        getUI().setLiveFollow(false);
        const id = DataManager.isViewMode() ? null : DataManager.getCurrentTreeId();
        if (!id || targetBlock(id)) {
            this.wizard.refresh({ body: true });
            return;
        }
        if (ws.choices.mode === 'new') ws.choices = { ...ws.choices, mode: 'add', json: false };
        void this.selectTarget(id);
    }

    /** The trees the import can go to (the source tree aside), the open one first. */
    private targetRows(): TargetRow[] {
        const source = this.sourceInfo.kind === 'tree' ? this.sourceInfo.treeId : undefined;
        const rows = TreeManager.getTrees().filter(t => t.id !== source && t.id !== this.excludeTarget).map(t => this.targetRow(t.id));
        rows.sort((a, b) => Number(b.open) - Number(a.open));
        this.loadBackups(rows.map(r => r.treeId));
        return rows;
    }

    /** The latest backup of each tree, read once; the rows' lines follow in place. */
    private loadBackups(ids: TreeId[]): void {
        for (const id of ids) {
            if (this.backups.has(id)) continue;
            this.backups.set(id, null);
            void listSnapshots(id).then(list => {
                const at = list[0]?.createdAt;
                if (!at) return;
                this.backups.set(id, formatRelativeDateTime(at, getCurrentLanguage()));
                const row = this.targetRow(id);
                if (row.block) return;
                const line = document.querySelector(`#merge-step-body .merge-s1-target[data-tree="${CSS.escape(id)}"] .merge-s1-tline`);
                if (line) line.textContent = targetLine(row);
            }).catch(() => undefined);
        }
    }

    /** Step 1's mode: New tree, Add to a tree, Only compare, or Save as JSON (a mode 'new' that writes nothing). */
    private setStep1Mode(mode: PlanMode | 'json'): void {
        const ws = this.mergeState?.wizard;
        if (!ws) return;
        if (mode === 'json' || mode === 'new') {
            this.wizard.update({ mode: 'new', json: mode === 'json' });
            return;
        }
        if (!ws.choices.targetTreeId) {
            const rows = this.targetRows();
            const first = rows.find(r => !r.block);
            if (first) {
                ws.choices = { ...ws.choices, mode, json: false };
                void this.selectTarget(first.treeId);
                return;
            }
            // Every tree blocked: the first one's reason in a dialog with its way out (2f, 2g); the step shows the list.
            this.wizard.update({ mode, json: false });
            const blocked = rows[0];
            if (blocked) {
                void this.blockDialog(blocked.treeId).then(free => {
                    if (free && this.mergeState?.wizard === ws) void this.selectTarget(blocked.treeId);
                    else this.wizard.refresh({ body: true });
                });
            }
            return;
        }
        this.wizard.update({ mode, json: false });
    }

    /** The chosen target is encrypted and locked: compared once unlocked (13f). */
    private encLocked(): boolean {
        const id = this.mergeState?.wizard?.choices.targetTreeId;
        if (!id || this.targetLoaded === id) return false;
        return SettingsManager.isEncryptionEnabled() && !CryptoSession.isUnlocked();
    }

    /** Load a tree's data as the merge's target; false when it cannot be read (yet). */
    private async loadTarget(id: TreeId): Promise<boolean> {
        const state = this.mergeState;
        if (!state) return false;
        if (this.targetLoaded === id) return true;
        const open = !DataManager.isViewMode() && DataManager.getCurrentTreeId() === id;
        if (!open && SettingsManager.isEncryptionEnabled() && !CryptoSession.isUnlocked()) return false;
        const data = open ? DataManager.getData() : await storedTreeWithImages(id);
        if (!data || this.mergeState !== state || state.wizard?.choices.targetTreeId !== id) return false;
        const fingerprint = contentFingerprint(data);
        state.existingData = data;
        state.matches = [];
        state.unmatchedExisting = [];
        state.target = { treeId: id, fingerprint };
        this.targetLoaded = id;
        if (state.wizard) state.wizard.choices = { ...state.wizard.choices, targetFingerprint: fingerprint };
        return true;
    }

    /** Another target chosen in step 1: its data loaded, the comparison to run again. */
    private async selectTarget(id: TreeId): Promise<void> {
        const state = this.mergeState;
        const ws = state?.wizard;
        const meta = TreeManager.getTreeMetadata(id);
        if (!state || !ws || !meta || targetBlock(id)) return;
        const { targetResearch: _r, targetFingerprint: _f, ...rest } = ws.choices;
        const { research: _sr, protectedIds: _pi, ...oldSource } = ws.choices.source;
        ws.choices = { ...rest, targetTreeId: id, targetName: meta.name, ...(TreeManager.canSendToResearch(id) ? { targetResearch: true } : {}) };
        ws.compared = false;
        ws.reached = 1;
        this.exampleCache = null;
        this.targetTreeName = meta.name;
        if (this.targetLoaded !== id) this.targetLoaded = null;
        await this.loadTarget(id);
        if (this.mergeState !== state) return;
        this.wizard.update();
    }

    /** "Unlock" of an encrypted locked target (13f): the password asked, the tree read. */
    private async unlockTarget(): Promise<void> {
        const id = this.mergeState?.wizard?.choices.targetTreeId;
        if (!id) return;
        if (!await getUI().ensureLocalUnlocked()) return;
        await this.loadTarget(id);
        this.wizard.refresh({ body: true });
    }

    /** Swap of two trees (3b): the target becomes the source and the other way round; compared again. */
    private async swap(): Promise<void> {
        const state = this.mergeState;
        const ws = state?.wizard;
        const sourceId = this.sourceInfo.treeId;
        const targetId = ws?.choices.targetTreeId;
        if (!state || !ws || !sourceId || !targetId || targetBlock(sourceId)) return;
        // The target is what is merged from now on: its photos come first, as the first source's did (spec 160 K5.5).
        if (await imagesBeforeOutput(strings.photos.out.merge, { treeId: targetId }) === 'cancelled' || this.mergeState !== state) return;
        const openId = DataManager.isViewMode() ? null : DataManager.getCurrentTreeId();
        const read = async (id: TreeId): Promise<StromData | null> =>
            id === openId ? structuredClone(DataManager.getData()) : storedTreeWithImages(id);
        const [incoming, target] = await Promise.all([read(targetId), read(sourceId)]);
        if (!incoming || !target || this.mergeState !== state) return;
        const sourceName = TreeManager.getTreeMetadata(targetId)?.name ?? '';
        const targetName = TreeManager.getTreeMetadata(sourceId)?.name ?? '';
        const fingerprint = contentFingerprint(target);
        const next = createMergeState(target, incoming, { match: false });
        next.phase = 'reviewing';
        next.target = { treeId: sourceId, fingerprint };
        const { targetResearch: _r, targetFingerprint: _f, ...rest } = withoutDirection(ws.choices);
        const { research: _sr, protectedIds: _pi, ...oldSource } = ws.choices.source;
        // What was decided stays with its direction (spec 204 §4): put aside, what this one had comes back.
        next.wizard = {
            step: 1, reached: 1, compared: false, parked: parkDirection(state, sourceId, targetId),
            choices: {
                ...rest,
                swapped: !ws.choices.swapped,
                source: {
                    ...oldSource, label: sourceName, treeId: targetId,
                    persons: Object.values(incoming.persons).filter(p => !p.isPlaceholder).length,
                    ...(TreeManager.canSendToResearch(targetId) ? { research: true as const } : {}),
                },
                targetTreeId: sourceId,
                targetName,
                targetFingerprint: fingerprint,
                ...(TreeManager.canSendToResearch(sourceId) ? { targetResearch: true } : {}),
            },
        };
        restoreDirection(next, targetId, sourceId);
        this.mergeState = next;
        this.givenTarget = sourceId;
        this.sourceInfo = { ...this.sourceInfo, treeId: targetId };
        this.sourceTreeName = sourceName;
        this.incomingFileName = sourceName;
        this.targetTreeName = targetName;
        this.targetLoaded = sourceId;
        this.exampleCache = null;
        this.renderValidationBanner();
        this.markUnsavedChanges();
        this.wizard.refresh({ body: true });
    }

    /**
     * The portraits and couples' photos of the target that are only in its
     * research yet (spec 160 K5.2) come before the comparison, when the import
     * has any: else a photo of the import would take the place of one the
     * target only seems to lack. False: not to go on.
     */
    private async targetPortraits(id: TreeId, incoming: StromData, signal?: AbortSignal): Promise<boolean> {
        if (![...Object.values(incoming.persons), ...Object.values(incoming.partnerships)].some(r => r.photo)) return true;
        const of = { treeId: id, only: (e: ImageLoadEntry) => e.key.startsWith('person:') || e.key.startsWith('union:') };
        if (!outputImagesToAwait(of, of.only)) return true;
        if (await imagesBeforeOutput(strings.photos.out.merge, { ...of, el: null, ...(signal ? { signal } : {}) }) === 'cancelled') return false;
        // Read again, with them.
        this.targetLoaded = null;
        return true;
    }

    /**
     * Step 1's Compare: the import matched with the chosen target (the state
     * replaced), in parts with the window free between them (K3.5); stopped
     * by `run.signal`: false, the state and step 1's choices as they were.
     */
    private async compare(run: CompareRun = {}): Promise<boolean> {
        await this.incomingPooling;
        const state = this.mergeState;
        const id = state?.wizard?.choices.targetTreeId;
        if (!state || !id) return false;
        if (!await this.targetPortraits(id, state.incomingData, run.signal)) return false;
        if (!await this.loadTarget(id) || this.mergeState !== state || run.signal?.aborted) return false;
        const target = state.existingData;
        let found: PersonMatch[];
        try {
            found = await findMatchesAsync(target, state.incomingData, {
                match: matchOptionsOf(state),
                ...(run.onProgress ? { onProgress: run.onProgress } : {}),
                ...(run.signal ? { signal: run.signal } : {}),
            });
        } catch (e) {
            if ((e as Error)?.name === 'AbortError') return false;
            throw e;
        }
        if (this.mergeState !== state || run.signal?.aborted) return false;
        // The pairs just found serve the rebase and the merge's later recalculations.
        const done = rebaseMergeState(state, target, { treeId: id, fingerprint: contentFingerprint(target) }, found);
        if (this.mergeState !== state) return false;
        done.phase = 'reviewing';
        this.mergeState = done;
        this.exampleCache = null;
        return true;
    }

    /** The scope's options said on one person of the target (§3), once per target and comparison. */
    private example(): ScopeExample | null {
        const state = this.mergeState;
        const ws = state?.wizard;
        if (!state || !ws || !this.targetLoaded) return null;
        const key = `${this.targetLoaded}|${ws.compared}`;
        if (this.exampleCache?.key !== key) {
            this.exampleCache = { key, value: scopeExample(state.incomingData, state.existingData,
                { target: strings.mergeWizard.colTree(ws.choices.targetName), source: sourceName(ws.choices.source) }, ws.compared ? state : undefined,
                this.protectedImport ? protectedPersonIds(state.incomingData) : this.replyProtected ?? undefined) };
        }
        return this.exampleCache.value;
    }

    /**
     * Another tree linked to a research that holds the import's people
     * (K9.5, same-people.ts): its name, the source and the target aside.
     * The other trees are read once in the background; one that has them
     * draws step 1 again.
     */
    private samePeopleTree(): string | null {
        const state = this.mergeState;
        const ws = state?.wizard;
        if (!state || !ws) return null;
        const c = ws.choices;
        const source = this.sourceInfo.kind === 'tree' ? this.sourceInfo.treeId : undefined;
        const target = c.mode !== 'new' && !c.json ? c.targetTreeId : null;
        let linked: Array<{ id: TreeId; name: string }>;
        try {
            linked = TreeManager.getTrees().filter(t => TreeManager.canSendToResearch(t.id) && t.id !== source && t.id !== target);
        } catch {
            return null;
        }
        if (!linked.length) return null;
        const key = `${source ?? this.incomingFileName ?? ''}|${Object.keys(state.incomingData.persons).length}`;
        if (this.samePeopleCache?.key !== key) {
            this.samePeopleCache = { key, keys: peopleKeys(state.incomingData), trees: new Map() };
        }
        const cache = this.samePeopleCache;
        if (cache.keys.size < SAME_PEOPLE_MIN) return null;
        for (const t of linked) {
            const known = cache.trees.get(t.id);
            if (known) return t.name;
            if (known !== undefined) continue;
            cache.trees.set(t.id, null);
            const openId = DataManager.isViewMode() ? null : DataManager.getCurrentTreeId();
            const read = t.id === openId ? Promise.resolve(DataManager.getData()) : TreeManager.getTreeData(t.id);
            void read.then(data => {
                const has = !!data && sharesPeople(cache.keys, data);
                cache.trees.set(t.id, has);
                if (has && this.samePeopleCache === cache && this.mergeState?.wizard?.step === 1) this.wizard.refresh({ body: true });
            }).catch(() => { cache.trees.set(t.id, false); });
        }
        return null;
    }

    /** The same import merged into the target before (13c); '' when not. */
    private repeatLine(): string {
        const state = this.mergeState;
        const ws = state?.wizard;
        if (!state || !ws || !this.targetLoaded) return '';
        const target = state.existingData as StromData & { merges?: readonly MergeRecord[] };
        // The merge's record, else the tree's import of the same file (made of it, or merged before records were kept, K0.7).
        const before = isRepeatOf(ws.choices.source, target.merges);
        const loaded = before ? null : importedBefore(ws.choices.source, target);
        if (!before && !loaded) return '';
        const lang = getCurrentLanguage();
        // An import record keeps the day alone (no time to say).
        const [y, m, d] = (loaded?.at ?? '').split('-').map(Number);
        const day = before ? formatRelativeDateTime(Date.parse(before.at), lang)
            : y && m && d ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(y, m - 1, d))
                : loaded?.at ?? '';
        const source = ws.choices.source;
        // A tree merged again (134 N1): its people keep their ids, the record's pairs count them; its own words.
        const tree = !!before && source.kind === 'tree' && !source.fingerprint;
        const { joined, fresh } = repeatCounts(state.incomingData, target, before, tree);
        return tree ? strings.mergeWizard.repeatTree(source.label, day, fresh, joined) : strings.mergeWizard.repeat(day, fresh, joined);
    }

    /** Step 5's "Save the list…" (K6.4): the plan as a .txt to read and a .json, living people protected. */
    savePlan(plan: MergePlan): void {
        const state = this.mergeState;
        if (!state) return;
        const { txt, json } = exportPlan(plan, { source: state.incomingData, target: state.existingData });
        const base = `${(state.wizard?.choices.source.label ?? '').replace(/\.(ged|gedcom|json)$/i, '') || 'import'}-plan`;
        const save = (text: string, ext: string, type: string): void => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([text], { type }));
            a.download = `${base}.${ext}`;
            a.click();
            URL.revokeObjectURL(a.href);
        };
        save(txt, 'txt', 'text/plain;charset=utf-8');
        save(json, 'json', 'application/json');
    }

    /** "Save list…": every kind of line not taken over, as a .txt file, living people protected. */
    saveNotTaken(): void {
        const state = this.mergeState;
        const dropped = this.notTaken();
        if (!state || dropped.length === 0) return;
        const label = state.wizard?.choices.source.label ?? '';
        const text = exportNotTaken(label, dropped, { source: state.incomingData, target: state.existingData });
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${label.replace(/\.(ged|gedcom)$/i, '') || 'import'}-not-taken.txt`;
        a.click();
        URL.revokeObjectURL(a.href);
    }

    /** The "Show all" list's ×, Close and backdrop. */
    closeNotTaken(): void {
        closeNotTaken();
    }

    /** Download JSON (step 1, a GEDCOM file): the converted data saved, nothing written, the guide closed. */
    private downloadJson(): void {
        if (!this.gedcomLive) return;
        getUI().downloadGedcomAsJson();
        this.hasUnsavedChanges = false;
        this.closeMergeModalInternal();
    }

    /**
     * The GEDCOM file's data changed in step 1 (another encoding, images left
     * out, media attached): the import is that data now, compared again.
     */
    replaceIncoming(data: StromData): void {
        const state = this.mergeState;
        const ws = state?.wizard;
        if (!state || !ws || !this.gedcomLive) return;
        state.incomingData = data;
        this.poolIncoming();
        state.matches = [];
        state.unmatchedExisting = [];
        ws.choices = { ...ws.choices, source: { ...ws.choices.source, persons: Object.values(data.persons).filter(p => !p.isPlaceholder).length } };
        ws.compared = false;
        ws.reached = 1;
        this.exampleCache = null;
        this.wizard.refresh();
    }

    /** The guide shows a GEDCOM file being read now (its summary is step 1's). */
    hasGedcomGuide(): boolean {
        return this.gedcomLive && !!this.mergeState;
    }

    /** The GEDCOM file read for the guide is let go: its summary home, the read data dropped. */
    private endGedcom(): void {
        parkGedcomSummary();
        if (!this.gedcomLive) return;
        this.gedcomLive = false;
        try {
            getUI().endGedcomGuide();
        } catch { /* no UI (unit tests) */ }
    }

    /** The guide's primary button (footer). */
    wizardNext(): Promise<void> {
        return this.wizard.next();
    }

    /** The guide's Back button (footer). */
    wizardBack(): void {
        this.wizard.back();
    }

    /** Go to a step of the guide that can be entered. */
    wizardGo(step: WizardStep): void {
        this.wizard.go(step);
    }

    /**
     * Non-blocking pre-merge warning: if either tree already has error-severity
     * issues, they will be carried into the merged tree. We say so and hint at
     * fixing them first, but never block the merge.
     */
    private renderValidationBanner(): void {
        const banner = document.getElementById('merge-validation-banner');
        if (!banner || !this.mergeState) return;
        const existingErrors = checkTreeCounts(this.mergeState.existingData).errors;
        const incomingErrors = checkTreeCounts(this.mergeState.incomingData).errors;
        if (existingErrors === 0 && incomingErrors === 0) {
            banner.classList.remove('has-issues');
            banner.innerHTML = '';
            return;
        }
        banner.classList.add('has-issues');
        banner.innerHTML =
            `<span class="merge-validation-banner-msg">${MERGE_WARNING_MARK}${this.escapeHtml(strings.merge.preValidationWarning(existingErrors, incomingErrors))}</span>`
            + ` <span class="merge-validation-banner-hint">${this.escapeHtml(strings.merge.preValidationHint)}</span>`;
    }

    /**
     * Close the merge modal (public - checks for unsaved changes)
     */
    closeMergeModal(): void {
        // Written (step 6): × and Esc are Done (§9), nothing to save for later.
        if (this.written) {
            void this.finishDone();
            return;
        }
        if (this.hasUnsavedChanges) {
            this.showCloseConfirmation();
        } else {
            this.closeMergeModalInternal();
        }
    }

    /**
     * Close the merge modal (internal - no check)
     */
    private closeMergeModalInternal(): void {
        const modal = document.getElementById('merge-modal');
        modal?.classList.remove('active');
        this.wizard.close();
        this.endGedcom();

        // Cleanup
        this.removeEscapeHandler();
        this.clearAutoSave();
        clearCurrentMerge();

        // Check if we should return to tree manager
        const shouldReturnToTreeManager = this.openedFromTreeManager;

        this.mergeState = null;
        this.written = null;
        this.hasUnsavedChanges = false;
        this.incomingFileName = undefined;
        this.targetTreeName = undefined;
        this.sourceTreeName = undefined;
        this.openedFromTreeManager = false;
        this.resumedSessionId = undefined;
        this.excludeTarget = undefined;
        this.initialTarget = null;

        // Return to tree manager if it was opened from there
        if (shouldReturnToTreeManager) {
            getUI().showTreeManagerDialog();
        }
    }

    /**
     * Draw the guide again after a decision: its plan, steps, counts and
     * footer, and step 2's list in place.
     */
    private renderModalContent(): void {
        if (!this.mergeState) return;
        // Step 2 draws its list and pair again, step 4 its conflicts ("Same person", K10.7); the other steps keep their body.
        this.wizard.refresh({ body: this.wizard.step === 2 || this.wizard.step === 4 });
    }

    /** Step 2: the decisions on the pairs and what opens from them (spec 134 §4). */
    private step2Env(): Step2Env {
        return {
            decide: (id, decision, sex) => {
                const state = this.mergeState;
                if (!state) return;
                this.dropSexChoice(state, [id]);
                if (decision === null) state.decisions.delete(id);
                else updateMatchDecision(state, id, decision);
                const joined = sex ? existingTargetOf(state, id) : undefined;
                if (sex && joined && state.wizard) {
                    state.wizard.choices = { ...state.wizard.choices, rules: withSexChoice(state.wizard.choices.rules, joined, sex) };
                }
                // The undecided pairs again (K3.3); the step says whose offer changed.
                noteRecalc(state, recalcUndecided(state, id).changed);
                this.markUnsavedChanges();
                this.renderModalContent();
            },
            decideMany: (ids, decision) => {
                const state = this.mergeState;
                if (!state || ids.length === 0) return;
                this.dropSexChoice(state, ids);
                for (const id of ids) {
                    if (decision === null) state.decisions.delete(id);
                    else updateMatchDecision(state, id, decision);
                }
                noteRecalc(state, recalcUndecided(state, ids[0]).changed);
                this.markUnsavedChanges();
                this.renderModalContent();
            },
            other: id => this.showManualMatchDialog(id),
            unionConflicts: id => this.unionConflictLines(id),
            compare: (id, treeId) => this.showCompareView(id, treeId),
            preview: id => this.showPreviewView(id),
            reanalyze: () => { void this.reanalyze(); },
        };
    }

    /** The sex chosen for a pair belongs to its Yes (spec 204 §5): with another decision it is asked again, never kept unseen. */
    private dropSexChoice(state: MergeState, ids: readonly PersonId[]): void {
        const ws = state.wizard;
        let rules = ws?.choices.rules;
        if (!ws || !rules?.value) return;
        for (const id of ids) {
            for (const at of [existingTargetOf(state, id), matchOfIncoming(state.matches, id)?.existingId]) {
                if (at && rules?.value?.[`${at}|gender`]) rules = withSexChoice(rules, at, null);
            }
        }
        if (rules !== ws.choices.rules) ws.choices = { ...ws.choices, rules };
    }

    /** The couples of an import's person both trees know that differ, as lines of "What speaks against". */
    private unionConflictLines(incomingId: PersonId): UnionConflictLine[] {
        const state = this.mergeState;
        if (!state) return [];
        return this.groupPartnershipConflicts().filter(group => {
            const u = state.incomingData.partnerships[group[0].incomingPartnershipId];
            return !!u && (u.person1Id === incomingId || u.person2Id === incomingId);
        }).map(group => {
            const first = group[0];
            const fields = group.map(c => `${this.partnershipFieldLabel(c.field)}: ${this.partnershipValueText(c.field, c.existingValue)} → ${this.partnershipValueText(c.field, c.incomingValue)}`);
            return {
                id: first.incomingPartnershipId,
                text: `${strings.merge.partnershipConflict} ${this.partnershipCoupleName(first.existingPartnershipId)}: ${fields.join(', ')}`,
            };
        });
    }

    private formatPersonInfo(person: Person): string {
        const name = shownNameOrEmpty(person);
        const year = person.birthDate?.split('-')[0] || '';
        return year ? `${name} (*${year})` : name;
    }

    /** The pair side by side in both trees (the tree's person: the one chosen in the step). */
    private showCompareView(incomingId: PersonId, treeId?: PersonId): void {
        const state = this.mergeState;
        if (!state) return;
        const match = matchOfIncoming(state.matches, incomingId);
        const existingId = treeId ?? match?.existingId;
        const existing = existingId ? state.existingData.persons[existingId] : undefined;
        const incoming = state.incomingData.persons[incomingId];
        if (!existingId || !existing || !incoming) return;
        TreeCompare.showComparison({
            left: {
                data: state.existingData,
                focusPersonId: existingId,
                depthUp: 2,
                depthDown: 2,
                title: this.targetTreeName || strings.merge.existingTree,
                subtitle: this.formatPersonInfo(existing),
            },
            right: {
                data: state.incomingData,
                focusPersonId: incomingId,
                depthUp: 2,
                depthDown: 2,
                title: this.sourceTreeName || this.incomingFileName || strings.merge.incomingTree,
                subtitle: this.formatPersonInfo(incoming),
            },
        });
    }

    /** The import's person in its own tree (a new person has no pair). */
    private showPreviewView(incomingId: PersonId): void {
        const state = this.mergeState;
        const person = state?.incomingData.persons[incomingId];
        if (!state || !person) return;
        TreePreview.show({
            data: state.incomingData,
            focusPersonId: incomingId,
            depthUp: 2,
            depthDown: 2,
            title: this.sourceTreeName || this.incomingFileName || strings.merge.incomingTree,
            subtitle: this.formatPersonInfo(person),
        });
    }

    // ==================== MANUAL MATCH DIALOG ====================

    /**
     * Show manual match selection dialog
     */
    private showManualMatchDialog(incomingId: PersonId): void {
        if (!this.mergeState) return;

        const incoming = this.mergeState.incomingData.persons[incomingId];
        if (!incoming) return;

        const dialog = document.getElementById('merge-manual-dialog');
        const incomingName = document.getElementById('merge-manual-incoming');

        if (!dialog || !incomingName) return;

        // Set incoming person name
        incomingName.textContent = this.formatPersonInfo(incoming);

        // Destroy existing picker
        if (this.manualMatchPicker) {
            this.manualMatchPicker.destroy();
            this.manualMatchPicker = null;
        }

        // Get existing persons for picker
        const existingPersons = Object.values(this.mergeState.existingData.persons)
            .filter(p => !p.isPlaceholder);

        // Initialize PersonPicker
        this.manualMatchPicker = new PersonPicker({
            containerId: 'merge-manual-picker',
            onSelect: () => {
                // Selection handled via getValue() in confirmManualMatch
            },
            placeholder: strings.merge.selectExisting,
            persons: existingPersons
        });

        // Store incoming ID for later
        dialog.setAttribute('data-incoming-id', incomingId);

        dialog.classList.add('active');
    }

    /**
     * Confirm manual match
     */
    confirmManualMatch(): void {
        if (!this.mergeState) return;

        const dialog = document.getElementById('merge-manual-dialog');

        if (!dialog) return;

        const incomingId = dialog.getAttribute('data-incoming-id') as PersonId;
        const targetId = this.manualMatchPicker?.getValue();

        if (!targetId) {
            getUI().showAlert(strings.merge.selectExistingError, 'warning');
            return;
        }

        this.dropSexChoice(this.mergeState, [incomingId]);
        updateMatchDecision(this.mergeState, incomingId, { type: 'manual_match', targetId });
        this.markUnsavedChanges();

        // The hand-picked pair, and the undecided pairs again (K3.3).
        noteRecalc(this.mergeState, recalcUndecided(this.mergeState, incomingId).changed);

        // Auto-confirm if no conflicts
        const match = matchOfIncoming(this.mergeState.matches, incomingId);
        if (match && match.conflicts.length === 0) {
            // No conflicts - auto-confirm the match
            updateMatchDecision(this.mergeState, incomingId, 'confirm');
        }

        this.closeManualMatchDialog();
        this.renderModalContent();
    }

    /**
     * Close manual match dialog
     */
    closeManualMatchDialog(): void {
        const dialog = document.getElementById('merge-manual-dialog');
        dialog?.classList.remove('active');
        // Clean up picker
        if (this.manualMatchPicker) {
            this.manualMatchPicker.destroy();
            this.manualMatchPicker = null;
        }
    }

    /**
     * Preview from manual match dialog - shows single or comparison based on selection
     */
    previewManualMatch(): void {
        if (!this.mergeState) return;

        const dialog = document.getElementById('merge-manual-dialog');
        const incomingId = dialog?.getAttribute('data-incoming-id') as PersonId;
        if (!incomingId) return;

        const incomingPerson = this.mergeState.incomingData.persons[incomingId];
        if (!incomingPerson) return;

        const existingId = this.manualMatchPicker?.getValue();

        if (existingId) {
            // Both selected - show comparison
            const existingPerson = this.mergeState.existingData.persons[existingId];
            if (!existingPerson) return;

            TreeCompare.showComparison({
                left: {
                    data: this.mergeState.existingData,
                    focusPersonId: existingId,
                    depthUp: 2,
                    depthDown: 2,
                    title: this.targetTreeName || strings.merge.existingTree,
                    subtitle: this.formatPersonInfo(existingPerson)
                },
                right: {
                    data: this.mergeState.incomingData,
                    focusPersonId: incomingId,
                    depthUp: 2,
                    depthDown: 2,
                    title: this.sourceTreeName || strings.merge.incomingTree,
                    subtitle: this.formatPersonInfo(incomingPerson)
                }
            });
        } else {
            // Only incoming - show single preview
            TreePreview.show({
                data: this.mergeState.incomingData,
                focusPersonId: incomingId,
                depthUp: 2,
                depthDown: 2,
                title: this.sourceTreeName || strings.merge.incomingTree,
                subtitle: this.formatPersonInfo(incomingPerson)
            });
        }
    }

    // ==================== PARTNERSHIP CONFLICTS ====================
    // ==================== PARTNERSHIP CONFLICTS ====================

    /** Current partnership conflicts grouped per incoming union. */
    private groupPartnershipConflicts(): PartnershipConflict[][] {
        if (!this.mergeState) return [];
        const groups = new Map<PartnershipId, PartnershipConflict[]>();
        for (const c of detectPartnershipConflicts(this.mergeState)) {
            const list = groups.get(c.incomingPartnershipId) ?? [];
            list.push(c);
            groups.set(c.incomingPartnershipId, list);
        }
        return [...groups.values()];
    }

    /** "A & B" for the existing union a conflict group refers to. */
    private partnershipCoupleName(existingPartnershipId: PartnershipId): string {
        const data = this.mergeState?.existingData;
        const p = data?.partnerships[existingPartnershipId];
        if (!data || !p) return '';
        const name = (id: PersonId): string => {
            const person = data.persons[id];
            return person ? shownNameOrEmpty(person) : '';
        };
        return strings.merge.partnershipCouple(name(p.person1Id), name(p.person2Id));
    }

    private partnershipFieldLabel(field: PartnershipConflictField): string {
        return strings.merge.partnershipFields[field];
    }

    /** A partnership conflict value as text; status is localized. */
    private partnershipValueText(field: PartnershipConflictField, v: string): string {
        if (field === 'status' && v in strings.partnershipStatus) return strings.partnershipStatus[v as PartnershipStatus];
        return v || '—';
    }

    // ==================== MERGE ACTIONS ====================

    /**
     * Re-analyze matches after user changes
     */
    reanalyze(): Promise<void> {
        const state = this.mergeState;
        if (!state) return Promise.resolve();
        // §8: the matching runs again over both trees, under the working state of the button,
        // in parts (the window stays usable, K3.5).
        return runHeavy(activatedElement(), async () => {
            await this.incomingPooling;
            const found = await findMatchesAsync(state.existingData, state.incomingData, { match: matchOptionsOf(state) });
            if (this.mergeState !== state) return;
            reanalyzeMatches(state, found);
            this.wizard.refresh({ body: true });
        }, { label: strings.merge.analyzing, atOnce: mergeAnalysisLong(state.existingData, state.incomingData) }).then(() => undefined);
    }

    /** A failed write's state above step 5's list (spec 134 §8 8b, 8d, 8e); 8c is `replan`'s. */
    private writeFailureStatus(result: Exclude<Awaited<ReturnType<typeof writePlan>>, { ok: true } | { need: 'replan' }>): WriteStatus {
        if ('need' in result) return { kind: 'retention', date: new Date(result.date).toLocaleDateString(getCurrentLanguage()) };
        if (result.reason === 'backup') return { kind: 'backupFailed', why: result.why, detail: result.detail };
        if (result.reason === 'save') return { kind: 'failed', message: result.message };
        // The plan's own findings lead with "The totals do not match": said once, in bold.
        const message = result.message.startsWith(strings.mergeWizard.badTotals)
            ? result.message.slice(strings.mergeWizard.badTotals.length).trim() : result.message;
        const detail = result.issues.map(i => JSON.stringify(i)).join('\n');
        return { kind: 'bad', message, detail };
    }

    /** How the target changed meanwhile, in words: "2 new people, 1 edited person" (8c). */
    private changeText(changed: TargetChange): string {
        const W = strings.mergeWizard;
        const parts = [
            ...(changed.added ? [W.changedAdded(changed.added)] : []),
            ...(changed.edited ? [W.changedEdited(changed.edited)] : []),
        ];
        const at = changed.when ? new Date(changed.when).toLocaleString(getCurrentLanguage(), { dateStyle: 'short', timeStyle: 'short' }) : '?';
        return W.targetChanged(this.mergeState?.wizard?.choices.targetName ?? '', at, parts.length ? parts.join(', ') : W.changedOther);
    }

    /**
     * The target changed since the comparison (8c, K6.5): its data as they are
     * now become the merge's, the people matched again (the decisions kept),
     * the plan and the button recalculated. Nothing is written.
     */
    private async replan(changed: TargetChange): Promise<void> {
        const state = this.mergeState;
        const id = state?.target?.treeId ?? state?.wizard?.choices.targetTreeId;
        if (!state || !id) return;
        const now = DataManager.getDataFor(id) ?? await storedTreeWithImages(id).catch(() => null);
        if (!now || this.mergeState !== state) return;
        const fingerprint = contentFingerprint(now);
        state.existingData = now;
        state.target = { treeId: id, fingerprint };
        if (state.wizard) state.wizard.choices = { ...state.wizard.choices, targetFingerprint: fingerprint };
        const found = await findMatchesAsync(now, state.incomingData, { match: matchOptionsOf(state) });
        if (this.mergeState !== state) return;
        reanalyzeMatches(state, found);
        this.exampleCache = null;
        this.markUnsavedChanges();
        this.wizard.refresh({ body: true });
        this.wizard.setWriteStatus({ kind: 'changed', text: this.changeText(changed) });
    }

    /** 8d: Backups… or Export of the target over the guide; Esc comes back to it. */
    private openTargetDialog(which: 'backups' | 'export'): void {
        const id = this.mergeState?.target?.treeId ?? this.mergeState?.wizard?.choices.targetTreeId;
        if (!id) return;
        if (which === 'backups') void getUI().showSnapshotsDialog(id, 'merge-modal');
        else getUI().showExportDialog(id, 'merge-modal');
    }

    /** Where the write stands (8a check, 8f backup and people), above step 5's list. */
    private writeProgress(plan: MergePlan, name: string, phase: WritePhase, a: number, n: number): void {
        if (phase === 'done') return;
        if (phase === 'check') {
            const c = planCounts(plan);
            const sources = Object.keys(this.mergeState?.incomingData.sources ?? {}).length;
            this.wizard.setWriteStatus({ kind: 'checking', p: c.total, l: c.partnerships + c.links, s: sources });
        } else if (phase === 'backup') {
            this.wizard.setWriteStatus({ kind: 'backup', t: plan.target.name });
        } else {
            this.wizard.setWriteStatus({ kind: 'writing', t: name, a, n });
        }
    }

    /** A whole GEDCOM file written as a new tree named after the file, the guide closed (spec 134 §3). */
    private async writeGedcomNewTree(plan: MergePlan, state: MergeState): Promise<void> {
        const importId = this.gedcomImport?.importId;
        await getUI().importGuideNewTree(state.incomingData, newTreeName(plan), importId, () => {
            if (state.wizard) state.wizard.choices = { ...state.wizard.choices, writtenAt: new Date().toISOString() };
            if (this.resumedSessionId) void deleteMergeSession(this.resumedSessionId);
            this.gedcomImport = undefined;
            this.hasUnsavedChanges = false;
            // Back to Manage trees only when the import started there.
            this.closeMergeModalInternal();
        });
    }

    /**
     * Write the guide's plan (step 5): a new tree "{target} + {source}"
     * through applyPlan and its check before saving (spec 134 §8, the interim
     * way). On a failure nothing is saved and the guide stays open; after the
     * write, today's ending: Manage trees and the offer to switch.
     */
    private async write(plan: MergePlan, opts: { retention?: 'keep-both' | 'drop-oldest' } = {}): Promise<void> {
        await this.incomingPooling;
        const state = this.mergeState;
        if (!state) return;

        // A GEDCOM file as a new tree, whole: today's import of a new tree
        // (it opens, the empty starting tree goes, the "What next" card).
        if (plan.mode === 'new' && this.gedcomImport && planTakesAll(plan)) {
            await this.writeGedcomNewTree(plan, state);
            return;
        }

        const into = plan.mode === 'add' && (state.wizard?.choices.into ?? 'tree') === 'tree' ? 'tree' : 'new';
        // A new tree of the target + the import is a copy of the target without its research: every photo first (spec 160 K5.5).
        const copied = into === 'new' && plan.mode !== 'new' && plan.target.treeId
            ? await withOriginals(strings.photos.out.merge, plan.target.treeId, state.existingData) : state.existingData;
        if (!copied || this.mergeState !== state) return;

        state.phase = 'executing';

        // Nothing created, nothing saved on a failure: the wizard stays open
        // with its answers, the message says what would have gone wrong
        // (spec 134 K0.2, K0.5). The backup "Before merge" of the target as it
        // is at the write, whatever the way into the merge (file, tree, view,
        // share, a resumed merge) and the automatic backups setting (K0.4, §2),
        // is taken by the write. Into the tree itself or a new tree (Where to write, K6.3).
        const name = into === 'tree' ? plan.target.name : newTreeName(plan);
        const result = await writePlan(plan, {
            target: copied, source: state.incomingData, into, ...(into === 'new' ? { name } : {}),
            ...(opts.retention ? { retention: opts.retention } : {}),
            onProgress: (phase, a, n) => this.writeProgress(plan, name, phase, a, n),
        });
        if (!result.ok) {
            state.phase = 'reviewing';
            if (this.mergeState !== state) return;
            if ('need' in result && result.need === 'replan') {
                this.wizard.setWriteStatus(null);
                await this.replan(result.changed);
                return;
            }
            this.wizard.setWriteStatus(this.writeFailureStatus(result));
            return;
        }
        if (state.wizard) state.wizard.choices = { ...state.wizard.choices, writtenAt: result.record.at || new Date().toISOString() };

        // A resumed saved merge is done: its session goes.
        if (this.resumedSessionId) await deleteMergeSession(this.resumedSessionId);
        this.resumedSessionId = undefined;
        // Written: nothing is left to save for later or to ask about on closing.
        this.hasUnsavedChanges = false;
        this.clearAutoSave();
        void clearCurrentMerge();
        window.dispatchEvent(new CustomEvent('strom:merge-session-changed'));

        // What the import brought, for the card after Done (a new tree from another program).
        const gedcomImport = this.gedcomImport;
        const importId = gedcomImport?.importId ? result.importMap?.get(gedcomImport.importId) : undefined;
        this.written = {
            treeId: result.treeId, name: result.name, record: result.record, mode: plan.mode,
            newTree: result.into !== 'tree', gedcom: !!gedcomImport, ...(importId ? { importId } : {}),
            fromTreeManager: this.openedFromTreeManager,
        };

        // The open tree written into shows the result at once under the guide (one step of Undo).
        if (result.into === 'tree' && !DataManager.isViewMode() && DataManager.getCurrentTreeId() === result.treeId) {
            await TreeRenderer.renderAsync();
            getUI().refreshSearch();
            getUI().updateTreeSwitcher();
        }
        if (this.mergeState !== state) return;
        // Step 6 (§9): what happened, until Done.
        this.wizard.showDone();
    }

    /** Step 6 (§9): the written merge and its actions. */
    private step6Env(): Step6Env | null {
        const w = this.written;
        if (!w) return null;
        return {
            record: w.record, treeId: w.treeId, treeName: w.name, intoExisting: !w.newTree,
            noNextCard: !w.newTree && w.gedcom,
            showInTree: () => void this.finishDone({ show: true }),
            saveAsList: () => void this.saveWrittenAsList(w),
            checkTree: () => void getUI().openTreeHealthReport({
                treeId: w.treeId, parentDialogId: 'merge-modal',
                scope: { kind: 'import', merge: true, personIds: [...w.record.added, ...w.record.joined.map(([id]) => id)] },
            }),
            undoMerge: () => getUI().showUndoMerge(w.treeId, w.record.id, 'merge-modal'),
            history: () => void getUI().showMergeHistory(w.treeId, 'merge-modal'),
            research: this.step6Research(w),
            // A copy of a research tree (also the new tree a merge made of one): no research, nothing sent (spec 139 K5.3).
            noResearch: this.isResearchCopyTree(w.treeId),
        };
    }

    private isResearchCopyTree(id: TreeId): boolean {
        const meta = TreeManager.getTreeMetadata(id);
        return !!meta && isResearchCopy(meta);
    }

    /**
     * Step 6's research block (§11): a tree with a research whose merge waits
     * for a send (K9.2). An agent at work, an older research said (11d, 11e).
     */
    private step6Research(w: WrittenMerge): Step6Env['research'] {
        if (w.newTree) return undefined;
        const link = TreeManager.getTreeMetadata(w.treeId)?.research;
        // Only the research's owner sends: a copy is a tree without research (spec 139 K5.3).
        const hold = link && TreeManager.canSendToResearch(w.treeId) ? link.mergeHold : undefined;
        if (!link || !hold) return undefined;
        const data = DataManager.getDataFor(w.treeId);
        const pending = data ? unsentMerges(data, link) : [w.record];
        if (!pending.some(r => r.id === w.record.id)) return undefined;
        const status = getUI().researchStatusOf(link.id);
        const worker = status?.working?.find(x => !x.paused);
        const line = worker ? worker.research || worker.person || worker.branch || '' : '';
        return {
            persons: hold.persons, links: heldLinks(pending), changed: changedPeople(pending, data, FILL_KEYS),
            agent: line || null,
            old: status && !status.accepts ? status.version || '?' : null,
            send: () => void this.sendWrittenToResearch(w),
        };
    }

    /**
     * Send to the research… of step 6 (§11, 11a): the guide closes on the
     * tree, then today's "What will be sent" with the merge's words (Keep in
     * the app for now · Send to the research); a send that lands takes the
     * hold away (research-hold.ts). An older research: the whole tree as
     * today (11e).
     */
    private async sendWrittenToResearch(w: WrittenMerge): Promise<void> {
        await this.finishDone({ show: true });
        await getUI().sendMergeToResearch(w.treeId);
    }

    /**
     * Done (Esc, ×) of step 6, or Show in the tree: the guide closes. A
     * tree that was there: the toast "{n} added to the tree {t} · Undo ·
     * What happened" (10g, K8.5). A new tree: Manage trees shows it (Show
     * in the tree opens it), the "What next" card of a file from another
     * program follows without its data check (the step had it).
     */
    private async finishDone(opts: { show?: boolean } = {}): Promise<void> {
        const w = this.written;
        const state = this.mergeState;
        const plan = this.wizard.currentPlan;
        if (!w || !state || !plan) return;
        // Manage trees comes back only for a new tree (it shows there) or when the guide started there.
        const backToManager = !opts.show && (w.newTree || w.fromTreeManager);
        this.openedFromTreeManager = false;
        this.gedcomImport = undefined;
        this.written = null;
        this.closeMergeModalInternal();
        // What happened (the toast) opens this step again.
        this.lastWritten = { w, state, plan };

        if (opts.show) await this.showWrittenInTree(w);
        else if (backToManager) getUI().showTreeManagerDialog();

        if (w.newTree) {
            if (w.gedcom && w.importId) {
                void getUI().afterImport(w.treeId, {
                    gedcom: true, path: 'merge', importId: w.importId, noCheck: true,
                    added: w.record.counts.added, updated: w.record.counts.joined,
                });
            }
            return;
        }
        if (!w.toasted) {
            w.toasted = true;
            this.toastWritten(w);
        }
    }

    /**
     * Switch to the tree written into (when another is open) and highlight
     * the people the merge added (step 6, the Merge history's record).
     */
    async showWrittenInTree(w: ShownMerge): Promise<void> {
        if (DataManager.isViewMode() || DataManager.getCurrentTreeId() !== w.treeId) {
            if (!await DataManager.switchTree(w.treeId)) return;
            getUI().updateTreeSwitcher();
            TreeRenderer.restoreFromSession();
            await TreeRenderer.renderAsync();
            getUI().refreshSearch();
            ZoomPan.centerOnFocusWithContext();
            getUI().closeTreeManagerDialog();
        }
        // An import alone as a new tree: everyone in it is new, nothing to pick out.
        if (w.mode === 'new') return;
        const data = DataManager.getData();
        const ids = w.record.added.filter(id => data.persons[id] && !data.persons[id].isPlaceholder);
        if (!ids.length) return;
        getUI().highlightGroup({
            kind: 'merged', title: n => strings.mergeWizard.toastAdded(n, w.name),
            personIds: ids, recount: null, cite: false,
        });
        // The first person added centred at once (as Next ›): the people added often stand outside the view.
        getUI().evidenceNext();
    }

    /** "{n} added to the tree {t}" (nobody added: whose details changed) · Undo (while the write is Undo's last step) · What happened. */
    private toastWritten(w: WrittenMerge): void {
        const W = strings.mergeWizard;
        const added = w.record.counts.added;
        const text = added ? W.toastAdded(added, w.name)
            : W.toastChanged(changedPeople([w.record], DataManager.getDataFor(w.treeId), FILL_KEYS), w.name);
        const toast = getUI().showToast(text, 10000, {
            closable: true,
            ...(this.undoableWrite(w) ? { action: { label: strings.undo.undo, run: () => this.undoWritten(w) } } : {}),
            more: { label: W.whatHappened, run: () => this.reopenWritten(w) },
        });
        this.writtenToast = { recordId: w.record.id, close: () => toast.close() };
    }

    /** The write is the open tree's last step of Undo: one Undo takes it back whole (K8.5). */
    private undoableWrite(w: WrittenMerge): boolean {
        if (DataManager.isViewMode() || DataManager.getCurrentTreeId() !== w.treeId) return false;
        if (DataManager.lastUndoDescription() !== strings.undo.mergeTrees) return false;
        const merges = DataManager.getData().merges ?? [];
        return merges[merges.length - 1]?.id === w.record.id;
    }

    /** The toast's Undo: the one step of Undo while it is still the write's, else the merge's undo. */
    private undoWritten(w: WrittenMerge): void {
        if (this.undoableWrite(w)) getUI().performUndo();
        else getUI().showUndoMerge(w.treeId, w.record.id);
    }

    /** The toast's What happened: step 6 of the merge again (nothing is written). */
    private reopenWritten(w: WrittenMerge): void {
        const last = this.lastWritten;
        if (!last || last.w !== w || this.mergeState) return;
        this.mergeState = last.state;
        this.written = w;
        this.hasUnsavedChanges = false;
        this.openedFromTreeManager = false;
        this.lastWritten = null;
        document.getElementById('merge-modal')?.classList.add('active');
        this.setupEscapeHandler();
        this.wizard.showDone(last.plan);
    }

    /**
     * Save as a list of people (spec 084): the people the merge added, named
     * "From {source} {day}". `host` holds the done button (step 6's by default).
     */
    async saveWrittenAsList(w: ShownMerge, host?: ParentNode): Promise<void> {
        const W = strings.mergeWizard;
        const name = W.listName(w.record.source.label || '?', writtenWhen(w.record.at));
        if (!DataManager.isViewMode() && DataManager.getCurrentTreeId() === w.treeId) {
            const list = DataManager.createPersonList({ name, dynamic: false, personIds: [...w.record.added] });
            if (list) this.listSaved(host);
            return;
        }
        // Another tree than the open one: the list goes into its data as stored.
        const data = await TreeManager.getTreeData(w.treeId);
        if (!data) return;
        const lists = allListsOf(data);
        const listName = suggestListName(lists, name, undefined, listDisplayName);
        const list: PersonList = {
            id: newPersonListId(lists), name: listName, dynamic: false, sort: 'manual', updated: new Date().toISOString(),
            personIds: [...new Set(w.record.added)].filter(id => !!data.persons[id] && !data.persons[id].isPlaceholder),
        };
        data.personLists = [...(data.personLists ?? []), list];
        if (!await TreeManager.saveTreeDataConfirmed(w.treeId, data)) return;
        getUI().showToast(strings.lists.toast.saved(listName), 4000);
        this.listSaved(host);
    }

    /**
     * Merge `recordId` was undone (§10): the guide on its step 6 closes
     * without its toast, and the toast of an earlier Done goes (its Undo and
     * What happened would speak of a merge no longer there).
     */
    closeUndone(recordId: string): void {
        if (this.lastWritten?.w.record.id === recordId) this.lastWritten = null;
        if (this.writtenToast?.recordId === recordId) {
            this.writtenToast.close();
            this.writtenToast = null;
        }
        if (this.written?.record.id !== recordId) return;
        this.openedFromTreeManager = false;
        this.gedcomImport = undefined;
        this.closeMergeModalInternal();
    }

    /** Saved once: the button is done (a second list would only be a copy). */
    private listSaved(host: ParentNode | null = document.getElementById('merge-step-body')): void {
        const b = host?.querySelector<HTMLButtonElement>('.merge-s6-act[data-act="list"]');
        if (b) b.disabled = true;
    }

    // ==================== HELPERS ====================

    private escapeHtml(text: string): string {
        // Must also escape quotes: callers interpolate into HTML attributes.
        return (text || '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
}

export const MergerUI = new MergerUIClass();

// The open merge's images stay in the pool while it is open (spec 135 D7).
registerMemoryImages(() => MergerUI.heldImageIds());
