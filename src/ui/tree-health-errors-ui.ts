/**
 * The tree check's Data issues section (spec 091 §4): the findings of the
 * built-in checks by severity, their fixes, "not an error" and the
 * research's verdicts, drawn into the report window (tree-health-ui.ts).
 * See src/ui/module.ts for the composition pattern.
 */

import { paintPause } from './in-parts.js';
import { DataManager, auditPersonName } from '../data.js';
import { upcomingAnniversaries } from '../anniversaries.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker
} from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { strings } from '../strings.js';
import { totalPhotoBytes } from '../photo.js';
import { totalAttachmentBytes, ATTACHMENT_WARN_BYTES } from '../attachments.js';
import { parseGedcom, convertToStrom, GedcomConversionResult } from '../ged-parser.js';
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
import { ThemeMode, LanguageSetting, AppMode, AuditLog } from '../types.js';
import { personSourceIds } from '../model-values.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import {
    ValidationResult as TreeValidationResult, ValidationIssue, translateValidationType,
    groupValidationIssues, validationCounts, fixAllNoteText, issueCategory, type IssueCategory, type ValidationGroup,
} from '../validation.js';
import { checkTree, checkTreeInParts } from '../tree-check.js';
import { visibleValidation, dismissalFor, dismissalKey, dismissBody } from '../quality-dismiss.js';
import { QUALITY_CHANGED_EVENT } from './quality-ui.js';
import { nameLinkKey } from './name-link-ui.js';
import type { QualityDismissal } from '../types.js';
import type { HousePageSectionKey } from '../house-page.js';
import { houseTitle } from '../houses.js';
import { treeHousesOf } from '../tree-held.js';
import type { HouseId } from '../types.js';
import { houseGroupIds } from '../houses-view.js';
import { isLivingPerson, inferBirthUpperBounds, type PrivacyMode } from '../privacy.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { healthBackHere, restoreHealthBack, showHealthBack, type HealthBack } from './tree-health-back.js';
import { runBusy, activatedElement, nextPaint } from './busy.js';
import { shownCount } from './file-pick.js';
import { yearOf, parseFlexDate, formatFlexDate } from '../dates.js';
import { computeFamilyStats, computeCompleteness } from '../stats.js';
import { findComponents, componentName } from '../components.js';
import { orphanedPlaceKeys } from '../places.js';
import { shownNameOrEmpty } from '../person-name.js';
import { shareDivergence } from '../shared-events.js';
import { divergenceSentence, divergenceTitle, divergentPersons } from '../shared-divergence.js';
import { healthCountsHtml, healthCountsText, healthErrorsFileHtml, healthLifeYears, validationGroupTitle, validationSummaryText } from '../tree-health-file.js';

/**
 * What a finding of the tree check shows besides the app's own word: the
 * research's verdict on a possible duplicate (ZADANI_DEV §3), filled in by
 * duplicate-verdicts-ui.ts through `validationRowExtra`.
 */
export interface ValidationRowExtra {
    /** A label (and its reason) above the row's people, as trusted HTML. */
    badgeHtml?: string;
    /** The monospace detail is not shown under a verdict. */
    hideDetail?: boolean;
    /** The row's own sentence names the people (a shared event's differing copies): no list of links. */
    hidePeople?: boolean;
    /** Actions before "Not an error" / "Two different people" (e.g. Merge…), as trusted HTML. */
    actionsHtml?: string;
    /** Order inside the group: lower first; rows without a rank after those with one, in the app's order. */
    rank?: number;
    /** Told apart elsewhere: not counted, not in the group's rows, kept for `validationAsideHtml`. */
    setAside?: boolean;
}

/** What the tree check shows: the findings counted, and those set aside per group type (validationRowExtra). */
export interface ValidationShown {
    issues: ValidationIssue[];
    aside: Map<string, ValidationIssue[]>;
}

/** The dialog's own state while it is open (not kept between openings). */
interface ValidationView {
    treeId: string;
    /** Sections opened or closed by hand (else the default). */
    sections: Partial<Record<ErrorSection, boolean>>;
    /** Vše · Chyby · K ověření · Stopy: kept until the report closes. */
    filter: HealthErrorsFilter;
    /** The report of an import or a merge: only the findings about these people (null: the whole tree). */
    personIds: ReadonlySet<string> | null;
    /** Groups opened or closed by hand (else open when the group holds an error). */
    groups: Map<string, boolean>;
    /** Rows shown of a long group. */
    shown: Map<string, number>;
    dismissedOpen: boolean;
    /** Groups whose findings set aside ("Told apart by the research") are open. */
    asideOpen: Set<string>;
    /** Watches the toast with Undo (the body's room under the last row ends with it). */
    toastTimer: number | null;
    /** The list of godparents and witnesses by name is shown in place of the check (spec 085 6g). */
    nameLinks: boolean;
    /** Leads put off with Later: hidden until the dialog closes. */
    nameLinkLater: Set<string>;
    /** The list of events recorded separately at several persons is shown in place of the check (spec 085 K1.6 b). */
    sameJoins: boolean;
    /** Those events put off with Later: hidden until the dialog closes. */
    sameJoinLater: Set<string>;
}

/** The three severities the section lists (Errors · To check · Leads). */
export type ErrorSection = 'error' | 'warning' | 'trace';
export type HealthErrorsFilter = 'all' | ErrorSection;

export interface HealthErrorsOptions {
    filter?: HealthErrorsFilter;
    focus?: { type: string; category: IssueCategory; dismissed: boolean };
    personIds?: readonly string[];
}

const ERROR_SECTIONS: readonly ErrorSection[] = ['error', 'warning', 'trace'];

/** The element of the report the section is drawn into. */
export const HEALTH_ERRORS_ID = 'health-errors';

/** A long group (≥ 50 rows) shows its rows by this many. */
const LONG_GROUP = 50;
const GROUP_STEP = 20;
/** The toast with Undo after "Not an error" stays this long (ms). */
const DISMISS_TOAST_MS = 6000;
const DISMISS_TOAST_KIND = 'quality-dismiss';

let view: ValidationView | null = null;
let listening = false;
/** From this many people the check is a task of its own, after what changed the tree. */
const CHECK_LATER_FROM = 3000;
/** Which redraw of the Data issues section is the last one asked for. */
let healthRound = 0;

const isPhone = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 640px)').matches;

export { healthCountsHtml, healthCountsText, validationGroupTitle, validationSummaryText };
const lifeYears = healthLifeYears;

/** The name of a mark's or a finding's person in this tree (the id when it is gone). */
function personLabel(data: StromData, id: string): string {
    const p = data.persons[id as PersonId];
    return p ? (shownNameOrEmpty(p) || id) : id;
}

/** From this many people the tree check says its state at once (it computes for longer than 120 ms). */
export const CHECK_SHOWN_AT_ONCE = 5000;

export const healthErrorsMethods = uiModule({
    /**
     * Draw the Data issues section of the tree check report into `host`
     * (ZADANI_DEV 091 §4, the former tree validation dialog). `opts.filter`:
     * only one severity ("Leads n ›" of the Tree overview opens on the leads).
     * `opts.focus`: opened from a finding of the Table view (spec 073 §7.4) —
     * its group open and scrolled to (a finding marked "Not an error": the
     * marked findings). `opts.personIds`: a report of a person, a line, an import or a merge —
     * only the findings about those people.
     */
    renderHealthErrors(host: HTMLElement, treeId: string, treeData: StromData, result: TreeValidationResult, opts: HealthErrorsOptions = {}): void {
        this.listenForQualityMarks();
        this.endDismissToastRoom();
        view = {
            treeId, sections: {}, groups: new Map(), shown: new Map(), dismissedOpen: false, asideOpen: new Set(), toastTimer: null,
            nameLinks: false, nameLinkLater: new Set(), sameJoins: false, sameJoinLater: new Set(),
            filter: opts.filter ?? 'all', personIds: opts.personIds ? new Set(opts.personIds) : null,
        };
        const focus = opts.focus;
        if (focus?.dismissed) view.dismissedOpen = true;
        else if (focus) {
            const severity = result.issues.find(i => i.type === focus.type)?.severity;
            view.sections[focus.category === 'trace' ? 'trace' : severity === 'error' ? 'error' : 'warning'] = true;
            view.groups.set(focus.type, true);
        }
        host.innerHTML = this.healthErrorsHtml(result, treeData, treeId);
        this.bindHealthErrorsActions(host, result, treeId);
        // The research's verdicts on the possible duplicates (§3): asked now, the report does not wait.
        void this.startDuplicateVerdicts(treeId, treeData, result.issues);
    },

    /** Where the open report's Data issues section starts (a focus target), or null. */
    healthErrorsTarget(opts: HealthErrorsOptions): HTMLElement | null {
        const host = document.getElementById(HEALTH_ERRORS_ID);
        if (!host) return null;
        const focus = opts.focus;
        if (focus?.dismissed) return host.querySelector<HTMLElement>('[data-vq="dismissed"]');
        if (focus) return [...host.querySelectorAll<HTMLElement>('.vq-group[data-type]')].find(g => g.dataset.type === focus.type) ?? null;
        return null;
    },

    /** The section was taken down with its report: nothing redraws it any more. */
    endHealthErrors(): void {
        this.endDismissToastRoom();
        view = null;
    },

    /** The tree whose report shows its Data issues now, or null. */
    healthErrorsOpenFor(): string | null {
        return view && document.getElementById(HEALTH_ERRORS_ID)?.closest('.modal-overlay')?.classList.contains('active') ? view.treeId : null;
    },

    /** The data of the checked tree: the open tree as it is in memory, another one as stored. */
    async healthTreeData(treeId: string): Promise<StromData | null> {
        if (!DataManager.isViewMode() && TreeManager.getActiveTreeId() === treeId) return DataManager.getData();
        return TreeManager.getTreeData(treeId as TreeId);
    },

    /** Nothing in the checked tree can be changed: a read-only view, or the tree is locked. */
    healthReadOnly(treeId: string): boolean {
        return DataManager.isReadOnly() || TreeManager.isTreeUnreadable(treeId as TreeId);
    },

    /** Redraw the open section when the marks change (the research's bridge, an undo, another edit). */
    listenForQualityMarks(): void {
        if (listening) return;
        listening = true;
        const redraw = (): void => {
            if (!view || this.healthErrorsOpenFor() !== view.treeId) return;
            void this.refreshHealthErrors(view.treeId);
        };
        window.addEventListener(QUALITY_CHANGED_EVENT, redraw);
        window.addEventListener('strom:user-change', redraw);
    },

    /**
     * Redraw the Data issues section with fresh data (after a fix, a mark, a
     * verdict), keeping the scroll position and the keyboard focus; the
     * report's counts follow.
     */
    async refreshHealthErrors(treeId: string): Promise<void> {
        if (!document.getElementById(HEALTH_ERRORS_ID)) return;
        const treeData = await this.healthTreeData(treeId);
        if (!treeData) return;

        const content = document.getElementById(HEALTH_ERRORS_ID);
        if (!content) return;

        const scroller = content.closest<HTMLElement>('.kst-main') ?? content;
        const top = scroller.scrollTop;
        const focusKey = document.activeElement instanceof HTMLElement && content.contains(document.activeElement)
            ? document.activeElement.dataset.focusKey ?? null : null;

        // A tree of tens of thousands of people is checked in parts; one asked for meanwhile takes over.
        const round = ++healthRound;
        if (Object.keys(treeData.persons).length >= CHECK_LATER_FROM) await paintPause();
        const result = await checkTreeInParts(treeData);
        if (round !== healthRound || !content.isConnected) return;
        content.innerHTML = this.healthErrorsHtml(result, treeData, treeId);
        this.bindHealthErrorsActions(content, result, treeId);
        this.healthReportErrorsChanged(treeId, treeData, result);

        scroller.scrollTop = top;
        const again = focusKey ? content.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`) : null;
        if (again) again.focus({ preventScroll: true });
        // A lead of the list linked or put off: the keyboard goes on with the next one.
        else if (focusKey && view?.nameLinks) {
            (content.querySelector<HTMLElement>('.vq-namelink-link') ?? content.querySelector<HTMLElement>('.vq-namelink-back'))
                ?.focus({ preventScroll: true });
        } else if (focusKey && view?.sameJoins) {
            (content.querySelector<HTMLElement>('.vq-samejoin-join') ?? content.querySelector<HTMLElement>('.vq-samejoin-back'))
                ?.focus({ preventScroll: true });
        }
    },

    /**
     * Person links and Fix buttons of the validation dialog. The repairs edit
     * the loaded tree, so a Fix on another tree switches to it first —
     * otherwise it would "repair" the active tree (person ids of a duplicated
     * tree even match) and leave the checked one as it was. "Not an error"
     * and Restore do the same.
     */
    bindHealthErrorsActions(content: HTMLElement, result: TreeValidationResult, treeId: string): void {
        const inTree = async (change: () => void): Promise<void> => {
            if (TreeManager.getActiveTreeId() !== treeId) await this.switchToTree(treeId as TreeId);
            if (TreeManager.getActiveTreeId() !== treeId) return;
            change();
            void this.refreshHealthErrors(treeId);
        };
        const redraw = (): void => { void this.refreshHealthErrors(treeId); };
        content.onclick = (e) => {
            const target = e.target as HTMLElement;
            const issueAt = (el: HTMLElement): ValidationIssue | undefined => {
                const idx = el.getAttribute('data-issue-idx');
                return idx !== null ? result.issues[parseInt(idx, 10)] : undefined;
            };
            if (target.classList.contains('validation-person-link')) {
                e.preventDefault();
                const treeIdAttr = target.getAttribute('data-tree-id');
                const personIdAttr = target.getAttribute('data-person-id');
                if (treeIdAttr && personIdAttr) {
                    void this.focusPersonFromHealth(treeIdAttr, personIdAttr);
                }
                return;
            }
            if (target.classList.contains('validation-fix-btn')) {
                e.preventDefault();
                const issue = issueAt(target);
                if (issue) void inTree(() => { DataManager.repairValidationIssue(issue); });
                return;
            }
            if (target.classList.contains('validation-fix-all-btn')) {
                e.preventDefault();
                void inTree(() => {
                    // In the tree now: the fixable findings it shows (its marks left out).
                    const data = DataManager.getData();
                    const fixable = this.healthErrorsShown(checkTree(data), data, treeId, view?.personIds).issues
                        .filter(i => DataManager.isFixableIssue(i));
                    const count = DataManager.repairAllFixableIssues(fixable);
                    if (count > 0) this.showAlert(strings.treeManager.valFixed(count), 'info');
                });
                return;
            }
            const el = target.closest<HTMLElement>('[data-vq]');
            if (!el || !view || !content.contains(el)) return;
            e.preventDefault();
            switch (el.dataset.vq) {
                case 'section': {
                    const cat = el.dataset.section as ErrorSection;
                    view.sections[cat] = el.getAttribute('aria-expanded') !== 'true';
                    // The research's verdicts that came while the group was open take their place now.
                    if (cat === 'trace') this.settleDuplicateVerdicts(treeId);
                    redraw();
                    return;
                }
                case 'filter': {
                    view.filter = (el.dataset.filter as HealthErrorsFilter | undefined) ?? 'all';
                    redraw();
                    return;
                }
                case 'group': {
                    const type = el.dataset.type ?? '';
                    view.groups.set(type, el.getAttribute('aria-expanded') !== 'true');
                    if (type === 'possibleDuplicate') this.settleDuplicateVerdicts(treeId);
                    redraw();
                    return;
                }
                case 'verdictsRetry':
                    this.retryDuplicateVerdicts(treeId);
                    return;
                case 'aside': {
                    const type = el.dataset.type ?? '';
                    if (view.asideOpen.has(type)) view.asideOpen.delete(type); else view.asideOpen.add(type);
                    redraw();
                    return;
                }
                case 'merge': {
                    const a = el.dataset.a ?? '';
                    const b = el.dataset.b ?? '';
                    if (!a || !b || this.healthReadOnly(treeId)) return;
                    void this.mergeDuplicateFromValidation(treeId, a, b);
                    return;
                }
                case 'loadNew':
                    void this.loadNewVersionFromValidation(treeId);
                    return;
                case 'unifyShared': {
                    const share = el.dataset.share ?? '';
                    if (!share || this.healthReadOnly(treeId)) return;
                    void (async () => {
                        if (TreeManager.getActiveTreeId() !== treeId) await this.switchToTree(treeId as TreeId);
                        if (TreeManager.getActiveTreeId() !== treeId) return;
                        const opener = this.divergentCopyOf(share)?.personId ?? null;
                        this.showSharedUnify(share, opener, redraw);
                    })();
                    return;
                }
                case 'separateShared': {
                    const share = el.dataset.share ?? '';
                    if (!share || this.healthReadOnly(treeId)) return;
                    void inTree(() => { this.separateDivergentShared(share); });
                    return;
                }
                case 'openRelationships': {
                    const pid = el.dataset.personId ?? '';
                    if (pid) void this.openRelationshipsFromHealth(treeId, pid);
                    return;
                }
                case 'openShared': {
                    const share = el.dataset.share ?? '';
                    if (share) void this.openSharedFromHealth(treeId, share);
                    return;
                }
                case 'openHouse': {
                    const house = el.dataset.house ?? '';
                    const section = el.dataset.section === 'numbers' ? 'numbers' : 'map';
                    if (house) void this.openHouseFromHealth(treeId, house, section, content.closest<HTMLElement>('.modal-overlay')?.id || null);
                    return;
                }
                case 'splitHouse': {
                    const house = el.dataset.house ?? '';
                    if (house && !this.healthReadOnly(treeId)) this.splitHouseFromHealth(treeId, house, content.closest<HTMLElement>('.modal-overlay')?.id || null);
                    return;
                }
                case 'editHouseFact': {
                    const pid = el.dataset.personId ?? '';
                    const fact = el.dataset.fact ?? '';
                    if (pid && fact && !this.healthReadOnly(treeId)) void this.editHouseFactFromHealth(treeId, pid, fact);
                    return;
                }
                case 'more': {
                    const type = el.dataset.type ?? '';
                    view.shown.set(type, (view.shown.get(type) ?? GROUP_STEP) + GROUP_STEP);
                    redraw();
                    return;
                }
                case 'dismissed':
                    view.dismissedOpen = !view.dismissedOpen;
                    redraw();
                    return;
                case 'nameLinkReview':
                case 'nameLinkBack': {
                    view.nameLinks = el.dataset.vq === 'nameLinkReview';
                    void this.refreshHealthErrors(treeId).then(() => {
                        const scroller = content.closest<HTMLElement>('.modal-content') ?? content;
                        scroller.scrollTop = 0;
                        const key = view?.nameLinks ? 'nameLinkBack' : 'nameLinkReview';
                        content.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus({ preventScroll: true });
                    });
                    return;
                }
                case 'sameJoinReview':
                case 'sameJoinBack': {
                    view.sameJoins = el.dataset.vq === 'sameJoinReview';
                    void this.refreshHealthErrors(treeId).then(() => {
                        const scroller = content.closest<HTMLElement>('.modal-content') ?? content;
                        scroller.scrollTop = 0;
                        const key = view?.sameJoins ? 'sameJoinBack' : 'sameJoinReview';
                        content.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus({ preventScroll: true });
                    });
                    return;
                }
                case 'sameJoin': {
                    const group = this.sameJoinGroupAt(el.dataset.i);
                    if (!group || this.healthReadOnly(treeId)) return;
                    void inTree(() => this.joinSameEventFromQuality(group.key, redraw));
                    return;
                }
                case 'sameJoinLater': {
                    const group = this.sameJoinGroupAt(el.dataset.i);
                    if (!group) return;
                    view.sameJoinLater.add(group.key);
                    redraw();
                    return;
                }
                case 'nameLinkLink': {
                    const lead = this.nameLinkLeadAt(el.dataset.i);
                    const pid = el.dataset.pid as PersonId | undefined;
                    if (!lead || !pid || this.healthReadOnly(treeId)) return;
                    void inTree(() => this.linkNameFromList(lead, pid));
                    return;
                }
                case 'nameLinkReject': {
                    const lead = this.nameLinkLeadAt(el.dataset.i);
                    if (!lead || this.healthReadOnly(treeId)) return;
                    void inTree(() => this.rejectNameFromList(lead));
                    return;
                }
                case 'nameLinkLater': {
                    const lead = this.nameLinkLeadAt(el.dataset.i);
                    if (!lead) return;
                    view.nameLinkLater.add(nameLinkKey(lead.ref));
                    redraw();
                    return;
                }
                case 'dismiss': {
                    const issue = issueAt(el);
                    if (!issue || this.healthReadOnly(treeId)) return;
                    void inTree(() => this.dismissValidationIssue(issue, treeId));
                    return;
                }
                case 'restore': {
                    const key = el.dataset.key ?? '';
                    if (!key || this.healthReadOnly(treeId)) return;
                    void inTree(() => {
                        const mark = (DataManager.getData().qualityDismissed ?? []).find(d => dismissalKey(d) === key);
                        if (!mark) return;
                        if (DataManager.restoreQualityDismissal(key, this.qualityMarkLabel(mark, DataManager.getData()))) {
                            this.qualityMarksChanged();
                        }
                    });
                    return;
                }
            }
        };
    },

    /** "Not an error" / "Two different people" on a finding of the open tree: marked, a toast with Undo. */
    dismissValidationIssue(issue: ValidationIssue, treeId: string): void {
        const mark = dismissalFor(issue);
        const data = DataManager.getData();
        const label = this.qualityMarkLabel(mark, data);
        if (!DataManager.dismissQualityFinding(mark, label)) return;
        this.qualityMarksChanged();
        const s = strings.treeManager;
        const key = dismissalKey(mark);
        this.startDismissToastRoom();
        this.showToast(issue.type === 'possibleDuplicate' ? s.dismissedPairToast : s.dismissedToast, DISMISS_TOAST_MS, {
            kind: DISMISS_TOAST_KIND,
            clearOf: '#tree-health-modal .stv-foot',
            action: {
                label: s.valUndo,
                run: () => {
                    this.endDismissToastRoom();
                    if (TreeManager.getActiveTreeId() !== treeId || DataManager.isReadOnly()) return;
                    if (DataManager.restoreQualityDismissal(key, label)) this.qualityMarksChanged();
                    void this.refreshHealthErrors(treeId);
                },
            },
        });
    },

    /** While the toast stands, the dialog's body ends 84 px lower: its last row can be scrolled above the toast. */
    startDismissToastRoom(): void {
        const content = document.getElementById(HEALTH_ERRORS_ID);
        if (!content) return;
        content.classList.add('vq-toast-room');
        if (view?.toastTimer) window.clearInterval(view.toastTimer);
        let seen = false;
        const started = Date.now();
        const timer = window.setInterval(() => {
            const toast = document.querySelector(`.toast[data-kind="${DISMISS_TOAST_KIND}"]`);
            if (toast) seen = true;
            if ((seen && !toast) || (!seen && Date.now() - started > DISMISS_TOAST_MS * 3)) this.endDismissToastRoom();
        }, 300);
        if (view) view.toastTimer = timer;
    },

    endDismissToastRoom(): void {
        document.getElementById(HEALTH_ERRORS_ID)?.classList.remove('vq-toast-room');
        if (view?.toastTimer) {
            window.clearInterval(view.toastTimer);
            view.toastTimer = null;
        }
    },

    /** A mark named for the undo step and the change log: "type: people". */
    qualityMarkLabel(mark: Pick<QualityDismissal, 'kind' | 'persons' | 'subject'>, data: StromData): string {
        return `${validationGroupTitle(mark.kind)}: ${this.qualityMarkWhat(mark, data, false)}`;
    },

    /** What a mark is about, as text: the subject and the people ("Václav Zvonek – Jan Lhoták, Marie Lhotáková"). */
    qualityMarkWhat(mark: Pick<QualityDismissal, 'kind' | 'persons' | 'subject'>, data: StromData, years = true): string {
        const dup = mark.kind === 'possibleDuplicate';
        const people = mark.persons.map(id => {
            const y = years ? lifeYears(data.persons[id as PersonId]) : '';
            return personLabel(data, id) + (y ? ` (${y})` : '');
        }).join(dup ? ' × ' : ', ');
        // The order of the marriages (spec 152) is the mark's key, not words to show.
        if (!mark.subject || mark.kind === 'marriageOrderClash') return people;
        // A house's mark keeps its id (spec 145 T9): shown as the house is written now.
        if (mark.kind === 'houseNumbersOverlap' || mark.kind === 'houseNoLocation') {
            const [id = '', ...numbers] = mark.subject.split(' · ');
            const house = treeHousesOf(data).find(h => h.id === id || houseGroupIds(h).includes(id as HouseId));
            return [house ? houseTitle(house) : id, ...numbers].join(' · ');
        }
        const dated = mark.kind === 'eventAfterDeath' || mark.kind === 'weddingAfterDeath'
            || mark.kind === 'altBirthDiffers' || mark.kind === 'altDeathDiffers';
        if (dated) return people ? `${people} · ${mark.subject}` : mark.subject;
        return people ? `${mark.subject} – ${people}` : mark.subject;
    },

    /**
     * The research's verdict on a finding (§3): a label, actions, the order,
     * or "told apart" (set aside).
     */
    validationRowExtra(issue: ValidationIssue, treeId: string, data: StromData): ValidationRowExtra | null {
        if (issue.type === 'sharedCopiesDiffer') return this.sharedDiffRowExtra(issue, treeId, data);
        if (issue.type === 'marriageOrderClash' || issue.type === 'leftoverCouple') return this.marriageOrderRowExtra(issue);
        if (issue.type === 'houseNumbersOverlap' || issue.type === 'houseNoLocation' || issue.type === 'houseNumberNoTown') {
            return this.houseCheckRowExtra(issue, treeId);
        }
        return this.duplicateVerdictRowExtra(issue, treeId, data);
    },

    /**
     * The checks of houses (spec 145 T9): "House ›" opens the house page on its numbers in time (an overlap) or
     * its map (no location); "Split the house…" the Houses window's dialog (the tree open and editable);
     * a number without a town "Edit…" the fact at the person.
     */
    houseCheckRowExtra(issue: ValidationIssue, treeId: string): ValidationRowExtra | null {
        const esc = (t: string): string => this.escapeHtml(t);
        const ro = this.healthReadOnly(treeId);
        if (issue.type === 'houseNumberNoTown') {
            const pid = issue.personIds?.[0];
            if (!pid || !issue.factRef || ro) return null;
            return {
                actionsHtml: `<button type="button" class="vq-shared-open" data-vq="editHouseFact" data-person-id="${esc(pid)}"`
                    + ` data-fact="${esc(issue.factRef)}" data-focus-key="fact:${esc(issue.factRef)}">${esc(strings.treeManager.editHouseFact)}</button>`,
            };
        }
        const id = issue.houseId;
        if (!id) return null;
        const I = strings.houses.integration;
        const section: HousePageSectionKey = issue.type === 'houseNumbersOverlap' ? 'numbers' : 'map';
        const open = `<button type="button" class="vq-shared-open" data-vq="openHouse" data-house="${esc(id)}" data-section="${section}"`
            + ` data-focus-key="house:${esc(id)}" aria-label="${esc(I.searchHouseAria(issue.subject ?? ''))}">${esc(I.searchHouse)}</button>`;
        const canSplit = issue.type === 'houseNumbersOverlap' && !ro && !DataManager.isViewMode()
            && TreeManager.getActiveTreeId() === treeId && !DataManager.housesReadOnly();
        const split = canSplit
            ? `<button type="button" class="vq-verdict-action" data-vq="splitHouse" data-house="${esc(id)}"`
                + ` data-focus-key="split:${esc(id)}:${esc((issue.houseNumbers ?? []).join('|'))}">${esc(I.splitHouse)}</button>`
            : '';
        return { actionsHtml: open + split };
    },

    /** "House ›" of a finding: the house page over the report (back to it on close); another tree is switched to first. */
    async openHouseFromHealth(treeId: string, houseId: string, section: HousePageSectionKey, overlayId: string | null): Promise<void> {
        if (TreeManager.getActiveTreeId() !== treeId || DataManager.isViewMode()) {
            this.closeTreeHealthReport(false);
            if (this.isTreeOverviewOpen()) this.closeTreeOverview();
            this.closeTreeManagerDialog();
            await this.switchToTree(treeId as TreeId);
            if (TreeManager.getActiveTreeId() !== treeId) return;
            this.openHouse(houseId, undefined, { section });
            return;
        }
        this.openHouse(houseId, overlayId ?? undefined, { section });
    },

    /** "Split the house…": the Houses window on the house over the report, its dialog of telling a number apart. */
    splitHouseFromHealth(treeId: string, houseId: string, overlayId: string | null): void {
        if (TreeManager.getActiveTreeId() !== treeId || DataManager.isViewMode() || DataManager.housesReadOnly()) return;
        const h = this.treeHouseOf(houseId);
        if (!h) return;
        this.showHousesWindow({ town: h.ref.town, house: h.id, ...(overlayId ? { parent: overlayId } : {}) });
        this.showHouseSplitDialog(h.id);
    },

    /** "Edit…" of a house number without a town: the fact's editor at the person (birth, death, an event, the union). */
    async editHouseFactFromHealth(treeId: string, personId: string, factRef: string): Promise<void> {
        await this.focusPersonFromHealth(treeId, personId);
        const pid = personId as PersonId;
        if (TreeManager.getActiveTreeId() !== treeId || !DataManager.getPerson(pid)) return;
        const at = factRef.indexOf(':');
        const kind = factRef.slice(0, at);
        const id = factRef.slice(at + 1);
        if (kind === 'event') {
            this.openEventEditorFor(pid, id);
        } else if (kind === 'coupleEvent') {
            const union = Object.values(DataManager.getData().partnerships).find(u => u.events?.some(e => e.id === id));
            if (union) this.openDerivedEvent({ partnershipId: union.id, eventId: id });
            else this.showRelationshipsPanel(pid);
        } else if (kind === 'wedding') {
            this.showRelationshipsPanel(pid);
        } else {
            this.showEditPersonModal(pid);
        }
    },

    /**
     * An order of marriages set by hand that goes against the dates (spec 152
     * §4): "Relationships…" opens the person's Relationships, where the order
     * is moved or put back by dates; nothing to fix here. A couple left without
     * children (leftoverCouple) likewise: it is removed there, if it is no couple.
     */
    marriageOrderRowExtra(issue: ValidationIssue): ValidationRowExtra | null {
        const id = issue.personIds?.[0];
        if (!id) return null;
        const pid = this.escapeHtml(id);
        return {
            actionsHtml: `<button type="button" class="vq-shared-open" data-vq="openRelationships" data-person-id="${pid}"`
                + ` data-focus-key="rel:${pid}">${this.escapeHtml(strings.treeManager.openRelationships)}</button>`,
        };
    },

    /**
     * A shared event whose copies differ (spec 085 4c): its sentence in the
     * UI's language ("Census 1921 · Zbyhněv Hurdálek: date differs …") and
     * Make all match… · Separate the differing copy/copies · Open.
     */
    sharedDiffRowExtra(issue: ValidationIssue, treeId: string, data: StromData): ValidationRowExtra | null {
        const d = issue.shareId ? shareDivergence(data, issue.shareId) : null;
        if (!d) return null;
        const esc = (t: string): string => this.escapeHtml(t);
        const v = strings.validation;
        const title = divergenceTitle(data, d);
        const sentence = divergenceSentence(data, d);
        const head = sentence.startsWith(`${title} · `) ? title : '';
        const text = head ? sentence.slice(head.length) : sentence;
        const share = esc(d.shareId);
        const off = divergentPersons(d).length;
        const actionsHtml = this.healthReadOnly(treeId) ? '' : [
            `<button type="button" class="vq-shared-unify" data-vq="unifyShared" data-share="${share}" data-focus-key="unify:${share}">${esc(v.unify)}</button>`,
            `<button type="button" class="vq-verdict-action" data-vq="separateShared" data-share="${share}" data-focus-key="sep:${share}">${esc(off === 1 ? v.separateCopy : v.separateCopies(off))}</button>`,
        ].join('');
        return {
            badgeHtml: `<div class="vq-shared-text">${head ? `<strong>${esc(head)}</strong>` : ''}${esc(text)}</div>`,
            hideDetail: true,
            hidePeople: true,
            actionsHtml: actionsHtml
                + `<button type="button" class="vq-shared-open" data-vq="openShared" data-share="${share}" data-focus-key="open:${share}">${esc(v.openEvent)}</button>`,
        };
    },

    /** A sentence under a group's head, as trusted HTML (the research's verdicts not come in time, with Try again). */
    validationGroupMsgHtml(type: string, treeId: string): string {
        return this.duplicateVerdictMsgHtml(type, treeId);
    },

    /** A line under a group's title (§3: "Assessed by the research"). */
    validationGroupNote(type: string, treeId: string): string {
        return this.duplicateVerdictNote(type, treeId);
    },

    /** The end of a group — the findings set aside ("Told apart by the research: n"), as trusted HTML. */
    validationAsideHtml(type: string, aside: readonly ValidationIssue[], treeId: string, data: StromData, open: boolean): string {
        return this.duplicateVerdictAsideHtml(type, aside, treeId, data, open);
    },

    /**
     * The findings shown and counted (the dialog and the Tree overview count
     * the same): those marked "not an error" left out, and those the hook
     * sets aside.
     */
    healthErrorsShown(result: TreeValidationResult, data: StromData, treeId: string, personIds?: ReadonlySet<string> | null): ValidationShown {
        const issues: ValidationIssue[] = [];
        const aside = new Map<string, ValidationIssue[]>();
        for (const issue of visibleValidation(result, data).issues) {
            // An import's or a merge's report: the findings about its people (those about no one stay).
            if (personIds && issue.personIds?.length && !issue.personIds.some(id => personIds.has(id))) continue;
            if (this.validationRowExtra(issue, treeId, data)?.setAside) {
                (aside.get(issue.type) ?? aside.set(issue.type, []).get(issue.type)!).push(issue);
            } else {
                issues.push(issue);
            }
        }
        return { issues, aside };
    },

    /**
     * Generate HTML for tree validation results (ZADANI_DEV §1, §2): the
     * summary sentence, the Problems and the Leads, each by type in groups,
     * and the findings marked "not an error" at the end.
     */
    healthErrorsHtml(result: TreeValidationResult, treeData: StromData, treeId: string): string {
        const s = strings.treeManager;
        const esc = (t: string): string => this.escapeHtml(t);
        const v: ValidationView = view && view.treeId === treeId ? view
            : { treeId, sections: {}, groups: new Map(), shown: new Map(), dismissedOpen: false, asideOpen: new Set(), toastTimer: null,
                nameLinks: false, nameLinkLater: new Set(), sameJoins: false, sameJoinLater: new Set(), filter: 'all', personIds: null };
        const ro = this.healthReadOnly(treeId);
        // Review one by one: the godparents and witnesses by name in place of the check (spec 085 6g).
        if (v.nameLinks) {
            return (ro ? `<p class="vq-readonly">${esc(s.valReadOnly)}</p>` : '') + this.nameLinkListHtml(treeData, v.nameLinkLater, ro);
        }
        // Review one by one: the events recorded separately at several persons (spec 085 K1.6 b).
        if (v.sameJoins) {
            return (ro ? `<p class="vq-readonly">${esc(s.valReadOnly)}</p>` : '') + this.sameJoinListHtml(treeData, v.sameJoinLater, ro);
        }
        const shown = this.healthErrorsShown(result, treeData, treeId, v.personIds);
        const counts = validationCounts(shown.issues);
        const sections = groupValidationIssues(shown.issues, validationGroupTitle);
        // A group of findings all set aside still shows its sub-list.
        for (const [type, aside] of shown.aside) {
            if (aside.length === 0 || sections.some(sec => sec.groups.some(g => g.type === type))) continue;
            const severity = aside[0].severity;
            const category = issueCategory({ severity });
            let sec = sections.find(x => x.category === category);
            if (!sec) {
                sec = { category, count: 0, groups: [] };
                if (category === 'problem') sections.unshift(sec); else sections.push(sec);
            }
            sec.groups.push({ type, severity, category, issues: [], expanded: false });
        }
        const indexOf = new Map(result.issues.map((issue, i) => [issue, i]));
        const dismissed = treeData.qualityDismissed ?? [];

        let html = ro ? `<p class="vq-readonly">${esc(s.valReadOnly)}</p>` : '';

        if (shown.issues.length === 0 && shown.aside.size === 0) {
            html += `
                <div class="validation-passed">
                    <div class="validation-passed-icon">
                        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>
                    </div>
                    <div class="validation-passed-text">${esc(s.validationPassed)}</div>
                </div>
            `;
        } else {
            const fixable = ro ? [] : shown.issues.filter(i => DataManager.isFixableIssue(i));
            // What Fix all fixes, said under the sentence and described to the button (T54 G15).
            const note = fixAllNoteText(fixable);
            html += `<div class="validation-summary vq-summary">
                <span class="vq-summary-text">${esc(validationSummaryText(counts))}</span>
                ${fixable.length > 0 ? `<button type="button" class="validation-fix-all-btn" aria-describedby="vq-fixall-note">${esc(s.valFixAll)} (${fixable.length})</button>` : ''}
                ${fixable.length > 0 && note ? `<span class="vq-fixall-note" id="vq-fixall-note">${esc(note)}</span>` : ''}
            </div>`;
        }

        // Vše · Chyby · K ověření · Stopy, the last three with their counts (§4 D1), when there is anything to filter.
        const total = counts.errors + counts.warnings + counts.traces;
        if (total > 0) {
            const f = strings.health;
            // "All" without a number (spec 184 §1: the leads are never added to the data issues' number).
            const chip = (id: HealthErrorsFilter, label: string, n: number | null): string =>
                `<button type="button" class="sel-opt" data-sel-form="chip" data-vq="filter" data-filter="${id}" data-focus-key="filter:${id}"
                    aria-pressed="${v.filter === id}">${esc(label)}${n === null ? '' : ` <span class="kst-filter-n">${n}</span>`}</button>`;
            html += `<div class="kst-filter" role="group" aria-label="${esc(f.errorsFilterLabel)}">`
                + chip('all', f.filterAll, null) + chip('error', f.filterErrors, counts.errors)
                + chip('warning', f.filterWarnings, counts.warnings) + chip('trace', f.filterLeads, counts.traces) + '</div>';
        }

        // The Problems split by severity (Errors · To check), the Leads as they are.
        const parts: { id: ErrorSection; groups: ValidationGroup[]; count: number }[] = [];
        for (const sec of sections) {
            if (sec.category === 'trace') {
                parts.push({ id: 'trace', groups: sec.groups, count: sec.count });
                continue;
            }
            for (const id of ['error', 'warning'] as const) {
                const groups = sec.groups.filter(g => (g.severity === 'error') === (id === 'error'));
                if (groups.length) parts.push({ id, groups, count: groups.reduce((n, g) => n + g.issues.length, 0) });
            }
        }
        parts.sort((x, y) => ERROR_SECTIONS.indexOf(x.id) - ERROR_SECTIONS.indexOf(y.id));
        const hasProblems = parts.some(p => p.id !== 'trace' && p.count > 0);
        const labels: Record<ErrorSection, string> = { error: strings.health.filterErrors, warning: s.valProblems, trace: s.valLeads };
        for (const sec of parts) {
            if (v.filter !== 'all' && v.filter !== sec.id) continue;
            const open = v.filter === sec.id || (v.sections[sec.id] ?? (sec.id !== 'trace' || !(isPhone() && hasProblems)));
            html += `<section class="vq-section" data-section="${sec.id}">
                <button type="button" class="vq-section-head kst-ecat" data-vq="section" data-section="${sec.id}"
                    data-focus-key="sec:${sec.id}" aria-expanded="${open}">
                    <span class="vq-chev tov-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                    <span class="vq-section-title kst-ecat-t">${esc(labels[sec.id])}</span>
                    <span class="vq-section-count kst-ecat-n">${sec.count}</span>
                </button>`;
            if (open) {
                if (sec.id === 'trace') {
                    html += `<div class="vq-leads-intro"><span class="vq-leads-text">${esc(s.leadsIntro)}</span>`
                        + `<span class="vq-leads-skipped">${esc(s.leadsSkipped)}</span></div>`;
                }
                html += '<div class="vq-groups">';
                for (const group of sec.groups) {
                    // The godparents and witnesses by name: one sentence and Review one by one (spec 085 4c).
                    if (group.type === 'nameLink' && group.issues.length > 0) {
                        html += this.nameLinkTraceHtml(group.issues.length);
                        continue;
                    }
                    // The same event recorded separately at several persons: named with Join, or Review one by one (K1.6 b).
                    if (group.type === 'separateSameEvent' && group.issues.length > 0) {
                        html += this.sameJoinTraceHtml(treeData, ro);
                        continue;
                    }
                    html += this.validationGroupHtml(group, v, treeData, treeId, ro, indexOf, shown.aside.get(group.type) ?? []);
                }
                html += '</div>';
            }
            html += '</section>';
        }
        if (v.filter !== 'all' && !parts.some(p => p.id === v.filter && p.count > 0)) {
            html += `<p class="tov-muted vq-filter-empty">${esc(strings.health.nothingToCheck)}</p>`;
        }

        if (dismissed.length > 0) html += this.qualityDismissedHtml(dismissed, treeData, treeId, ro, v.dismissedOpen);
        return html;
    },

    /**
     * The Data issues section for the saved report (091): the findings the
     * window counts (an import's report: about its people), all of them, by
     * severity and group, as plain text (tree-health-file.ts).
     */
    healthErrorsFileHtml(result: TreeValidationResult, treeData: StromData, treeId: string, privacy?: PrivacyMode): string {
        const personIds = view && view.treeId === treeId ? view.personIds : null;
        const shown = this.healthErrorsShown(result, treeData, treeId, personIds);
        const plain = (html: string): string => {
            // The research's label and reason, a shared event's head and sentence: their texts with " · " between.
            const box = document.createElement('div');
            box.innerHTML = html;
            box.querySelectorAll('button').forEach(b => b.remove());
            const parts: string[] = [];
            const walk = (n: Node): void => {
                if (n.nodeType === Node.TEXT_NODE) {
                    const t = (n.textContent ?? '').trim().replace(/^·\s*/, '');
                    if (t) parts.push(t);
                } else n.childNodes.forEach(walk);
            };
            walk(box);
            return parts.join(' · ');
        };
        return healthErrorsFileHtml({
            issues: shown.issues,
            data: treeData,
            dismissed: (treeData.qualityDismissed ?? []).length,
            ...(privacy ? { privacy } : {}),
            extra: issue => {
                const x = this.validationRowExtra(issue, treeId, treeData);
                if (!x) return null;
                return {
                    ...(x.badgeHtml ? { text: plain(x.badgeHtml) } : {}),
                    ...(x.hidePeople ? { hidePeople: true } : {}),
                    ...(x.hideDetail ? { hideDetail: true } : {}),
                    ...(x.rank !== undefined ? { rank: x.rank } : {}),
                };
            },
        });
    },

    /** One group: its head (arrow, dot, title, count) and, open, its rows by 20 when long. */
    validationGroupHtml(group: ValidationGroup, v: ValidationView, treeData: StromData, treeId: string, ro: boolean,
        indexOf: ReadonlyMap<ValidationIssue, number>, aside: readonly ValidationIssue[]): string {
        const s = strings.treeManager;
        const esc = (t: string): string => this.escapeHtml(t);
        const open = v.groups.get(group.type) ?? group.expanded;
        const note = this.validationGroupNote(group.type, treeId);
        const extras = new Map(group.issues.map(i => [i, this.validationRowExtra(i, treeId, treeData)]));
        // The hook's order first (a verdict), the app's order kept otherwise.
        const rows = group.issues.some(i => extras.get(i)?.rank !== undefined)
            ? group.issues.map((issue, at) => ({ issue, at }))
                .sort((a, b) => (extras.get(a.issue)?.rank ?? Infinity) - (extras.get(b.issue)?.rank ?? Infinity) || a.at - b.at)
                .map(x => x.issue)
            : group.issues;
        let html = `<div class="vq-group vq-group--${group.severity}" data-type="${esc(group.type)}">
            <button type="button" class="vq-group-head" data-vq="group" data-type="${esc(group.type)}"
                data-focus-key="grp:${esc(group.type)}" aria-expanded="${open}">
                <span class="vq-chev" aria-hidden="true">${open ? '▼' : '▶\uFE0E'}</span>
                <span class="vq-dot" aria-hidden="true"></span>
                <span class="vq-group-titles">
                    <span class="vq-group-name">${esc(validationGroupTitle(group.type))}</span>
                    ${note ? `<span class="vq-group-note">${esc(note)}</span>` : ''}
                </span>
                <span class="vq-group-count">${group.issues.length}</span>
            </button>${this.validationGroupMsgHtml(group.type, treeId)}`;
        if (open) {
            const limit = rows.length >= LONG_GROUP ? Math.min(rows.length, v.shown.get(group.type) ?? GROUP_STEP) : rows.length;
            html += '<div class="vq-rows">';
            for (const issue of rows.slice(0, limit)) {
                html += this.validationRowHtml(issue, indexOf.get(issue) ?? -1, extras.get(issue) ?? null, treeData, treeId, ro);
            }
            const rest = rows.length - limit;
            if (rest > 0) {
                html += `<button type="button" class="vq-more" data-vq="more" data-type="${esc(group.type)}"
                    data-focus-key="more:${esc(group.type)}">${esc(s.valShowMore(Math.min(GROUP_STEP, rest), rest))}</button>`;
            }
            if (aside.length > 0) html += this.validationAsideHtml(group.type, aside, treeId, treeData, v.asideOpen.has(group.type));
            html += '</div>';
        }
        return html + '</div>';
    },

    /** One finding: a dot, the subject, the people with their years, the detail, the actions. */
    validationRowHtml(issue: ValidationIssue, issueIdx: number, extra: ValidationRowExtra | null,
        treeData: StromData, treeId: string, ro: boolean): string {
        const s = strings.treeManager;
        const esc = (t: string): string => this.escapeHtml(t);
        const dup = issue.type === 'possibleDuplicate';
        const people = extra?.hidePeople ? '' : this.validationPeopleHtml(issue, treeData, treeId);
        // The godparent's detail begins with the name the row already shows in bold.
        let detail = issue.detail ?? '';
        if (issue.subject && detail.startsWith(`${issue.subject} — `)) detail = detail.slice(issue.subject.length + 3);
        if (extra?.hideDetail) detail = '';
        const actions: string[] = [];
        if (!ro) {
            if (DataManager.isFixableIssue(issue)) {
                actions.push(`<button type="button" class="validation-fix-btn" data-issue-idx="${issueIdx}">${esc(s.valFix)}</button>`);
            }
            if (extra?.actionsHtml) actions.push(extra.actionsHtml);
            actions.push(`<button type="button" class="vq-dismiss" data-vq="dismiss" data-issue-idx="${issueIdx}">${esc(dup ? s.twoPeople : s.notAnError)}</button>`);
        }
        return `<div class="validation-issue vq-row ${issue.severity}" data-type="${esc(issue.type)}">
            <span class="validation-issue-dot" aria-hidden="true"></span>
            <div class="validation-issue-content">
                ${extra?.badgeHtml ?? ''}
                ${issue.subject ? `<div class="vq-subject">${esc(issue.subject)}</div>` : ''}
                ${people ? `<div class="validation-issue-persons">${people}</div>` : ''}
                ${detail ? `<div class="validation-issue-detail">${esc(detail)}</div>` : ''}
            </div>
            ${actions.length ? `<div class="vq-actions">${actions.join('')}</div>` : ''}
        </div>`;
    },

    /** The people of a finding: links with their years, "×" between a pair. */
    validationPeopleHtml(issue: ValidationIssue, treeData: StromData, treeId: string): string {
        const esc = (t: string): string => this.escapeHtml(t);
        const dup = issue.type === 'possibleDuplicate';
        const ids = issue.personIds ?? [];
        return ids.map((id, k) => {
            const person = treeData.persons[id];
            const name = person ? (shownNameOrEmpty(person) || id) : id;
            const years = lifeYears(person);
            const sep = k < ids.length - 1 ? (dup ? ' ×' : ',') : '';
            return `<span class="vq-person"><a href="#" class="validation-person-link" data-tree-id="${esc(treeId)}" data-person-id="${esc(id)}">${esc(name)}</a>`
                + `${years ? `<span class="vq-years">(${esc(years)})</span>` : ''}${sep ? `<span class="vq-sep">${sep}</span>` : ''}</span>`;
        }).join(' ');
    },

    /**
     * The findings marked "not an error" (ZADANI_DEV §2.3): a closed row with
     * their count; open, the newest first, each with its date (or "Marked in
     * the research"), its send state (a research tree whose bridge takes the
     * marks) and Restore (not while read-only).
     */
    qualityDismissedHtml(list: readonly QualityDismissal[], treeData: StromData, treeId: string, ro: boolean, open: boolean): string {
        const s = strings.treeManager;
        const esc = (t: string): string => this.escapeHtml(t);
        let html = `<div class="vq-dismissed">
            <button type="button" class="vq-dismissed-head" data-vq="dismissed" data-focus-key="dismissed" aria-expanded="${open}">
                <span class="vq-dismissed-label">${esc(s.dismissedRow(list.length))}</span>
                <span class="vq-chev" aria-hidden="true">${open ? '▼' : '▶\uFE0E'}</span>
            </button>`;
        if (open) {
            const sends = this.qualitySendsToResearch(treeId);
            const houseRid = sends ? TreeManager.getTreeMetadata(treeId as TreeId)?.research?.id : undefined;
            const house = !!houseRid && this.qualityTakesHouseMarks(houseRid);
            const newest = [...list].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
            html += '<div class="vq-dismissed-list">';
            for (const d of newest) {
                const type = d.kind === 'possibleDuplicate' ? `${s.valGroupPossibleDuplicate} · ${s.twoPeople}` : validationGroupTitle(d.kind);
                const meta = d.by === 'research' ? s.markedInResearch : s.dismissedOn(formatFlexDate((d.at ?? '').slice(0, 10)));
                let state = '';
                if (sends && d.by !== 'research') {
                    const sync = d.sync ?? (dismissBody(d, treeData.persons, false, house) ? 'queued' : 'app');
                    const text = sync === 'sent' ? s.sentToResearch : sync === 'queued' ? s.waitingForResearch : s.appOnly;
                    state = `<span class="vq-sync vq-sync--${sync}">${esc(text)}</span>`;
                }
                const key = dismissalKey(d);
                html += `<div class="vq-dismissed-row${d.by === 'research' ? ' vq-dismissed-row--research' : ''}" data-key="${esc(key)}">
                    <div class="vq-dismissed-text">
                        <span class="vq-dismissed-type">${esc(type)}</span>
                        <span class="vq-dismissed-what">${esc(this.qualityMarkWhat(d, treeData))}</span>
                        <span class="vq-dismissed-meta">${esc(meta)}</span>
                    </div>
                    ${state}
                    ${ro ? '' : `<button type="button" class="vq-restore" data-vq="restore" data-key="${esc(key)}">${esc(s.restoreDismissed)}</button>`}
                </div>`;
            }
            html += '</div>';
        }
        return html + '</div>';
    },

    /**
     * Focus on a person from validation dialog
     * Switches to the tree if needed and focuses on the person
     */
    /** Open in a shared event's finding: the dialogs closed, the editor of the first differing copy from its person's side. */
    async openSharedFromHealth(treeId: string, shareId: string): Promise<void> {
        const back = healthBackHere();
        this.closeTreeHealthReport(false);
        if (this.isTreeOverviewOpen()) this.closeTreeOverview();
        this.closeTreeManagerDialog();
        if (TreeManager.getActiveTreeId() !== treeId) await this.switchToTree(treeId as TreeId);
        if (TreeManager.getActiveTreeId() !== treeId) return;
        const copy = this.divergentCopyOf(shareId);
        if (copy) this.openEventEditorFor(copy.personId, copy.eventId);
        this.showHealthBackFor(back);
    },

    /** "← Back to Tree check" in the tree after a link of the report took the way to a person (1215). */
    showHealthBackFor(back: HealthBack | null): void {
        if (!back || TreeManager.getActiveTreeId() !== back.treeId) return;
        showHealthBack(back, (b) => void this.openTreeHealthReport({ treeId: b.treeId, reportId: b.reportId, phoneView: 'report' })
            .then(() => restoreHealthBack(b)));
    },

    /** "Relationships…" of a finding: the dialogs closed as on the way to the person, the person's Relationships open. */
    async openRelationshipsFromHealth(treeId: string, personId: string): Promise<void> {
        await this.focusPersonFromHealth(treeId, personId);
        if (TreeManager.getActiveTreeId() !== treeId || !DataManager.getPerson(personId as PersonId)) return;
        this.showRelationshipsPanel(personId as PersonId);
    },

    async focusPersonFromHealth(treeId: string, personId: string): Promise<void> {
        // The way back to the report, taken before it closes (1215).
        const back = healthBackHere();
        // Close all dialogs (the tree overview too, when validation was opened from it)
        this.closeTreeHealthReport(false);
        if (this.isTreeOverviewOpen()) this.closeTreeOverview();
        this.closeTreeManagerDialog();

        // Switch to tree if needed — AWAIT it: switchToTree finishes by
        // restoring the new tree's own focus (restoreFromSession), so calling
        // setFocus before the switch resolves would set the target on the OLD
        // tree and then get overwritten by the restore. Await, then focus.
        const activeTreeId = TreeManager.getActiveTreeId();
        if (activeTreeId !== treeId) {
            await this.switchToTree(treeId as TreeId);
        }

        // Focus on the person
        TreeRenderer.setFocus(personId as PersonId);
        this.showHealthBackFor(back);
    },

    /**
     * Return to parent dialog from stack, or clear stack if no parent
     */
    returnToParentDialog(): void {
        // Remove current dialog from stack
        this.dialogStack.pop();

        // If there's a parent dialog, open it
        if (this.dialogStack.length > 0) {
            const parentDialog = this.dialogStack[this.dialogStack.length - 1];
            this.openDialogById(parentDialog);
        }

        // Clear the stack (we've returned to parent)
        this.dialogStack = [];
    },
});
