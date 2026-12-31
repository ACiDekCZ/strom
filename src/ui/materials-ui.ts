/**
 * Materials (spec 017): the family's files kept by the research (or the
 * Strom archive) beside the tree's attachments.
 *
 * Here: the person's section in the editor, the item's ⋯ menu, the entry
 * points' shared state (counts, gates), loading and remembering the list,
 * and the materials window's entry `openMaterials` (its content is the
 * overview, built on top of this).
 *
 * Gates only by `/status.features` (remembered per research, so the cached
 * list stays readable while the research is not running); a touch device,
 * a tree without a research or a research without `material.list` keeps
 * today's attachments unchanged.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { isPendingImageUrl } from '../research-image-refs.js';
import { canListMaterials, openMaterialListMenu } from './material-list-add.js';
import { saveImageValue } from './image-file.js';
import { researchActionLabel, researchMarkFlags } from './research-open-mark.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { Attachment, Person, PersonId, TreeId } from '../types.js';
import { resetItemRows } from './item-lists-ui.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { setMaterialsCountProvider } from '../card-signals.js';
import { personMediaIndex, treeMedia, placeKey, personMediaCount, personMedia } from '../media.js';
import { researchPersonRef, parseLiveBridge, researchLinkMark, TASK_INSTRUCTION_FEATURE, TASK_UNDO_FEATURE } from '../research-link.js';
import { storedResearchBridge, announcedResearchScheme, researchLinksEnabled } from '../research-device.js';
import {
    MATERIAL_LIST_FEATURE, MATERIAL_ASSIGN_FEATURE, MATERIAL_THUMB_FEATURE, MATERIAL_THUMB_KINDS_FEATURE, MATERIAL_USES_FEATURE, MATERIAL_EDIT_FEATURE,
    MATERIAL_SORT_FEATURE, MATERIALS_EVENT,
    MaterialCaps, MaterialEnv, MaterialItem, MaterialList, MaterialAction, MaterialActionId, MaterialFile, MaterialBatch,
    MaterialPerson, materialPerson,
    materialCaps, materialActions, personMaterials, materialCounter, materialKindLabel, batchFolderLabel,
    materialType, fileExt, primeMaterials, cachedMaterials, cachedMaterialList, saveMaterialList,
    fetchMaterial, getCachedThumb, fileUrl, materialSystemLink,
    clearMaterialsCache, mergeIntoCache, markBatchOpened, materialDate, unsentFileRemovals, keepFreshRecords,
} from '../materials.js';
import { materialThumbs } from '../material-thumbs.js';
import { imageLoads, IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT } from '../image-loads.js';
import { setTileState, smallImgHtml, standInState, waitingTileHtml, type ImgState } from './image-slot.js';
import { formatBytesShort } from './originals-ui.js';
import { researchReachable } from './research-ui.js';
import { openImageViewer } from './image-viewer.js';
import { materialDetailsEdit } from './material-details-ui.js';
import { uiModule } from './module.js';
import { openBridgeFile } from '../device/device-bridge.js';
import { canEditPortrait, treePortraitCopy } from './portrait-actions-ui.js';
import { windowAddOffered } from '../materials-overview.js';
import { bridgeHereOrMain, RESEARCH_DIALOG_ACTION, satMainForward } from '../windows/window-sat-research.js';
import { slideshowIcon } from './slideshow-icon.js';
import { onResearchCameUp } from './research-came-up.js';

const MODAL_ID = 'materials-modal';
const SECTION_ID = 'materials-section';
const MENU_ID = 'materials-item-menu';
/** Rows of the person's section before "All materials of this person (N) ›". */
export const PERSON_SECTION_ROWS = 6;
/** The person's section's previews (the window's are 256). */
const THUMB_PX = 128;
/** The research's material capabilities, remembered per research (`/status` is gone while it is not running). */
const FEATURES_KEY = 'strom-material-features:';
const MATERIAL_FEATURE_NAMES = [MATERIAL_LIST_FEATURE, MATERIAL_ASSIGN_FEATURE, MATERIAL_THUMB_FEATURE, MATERIAL_THUMB_KINDS_FEATURE,
    MATERIAL_USES_FEATURE, MATERIAL_EDIT_FEATURE, MATERIAL_SORT_FEATURE,
    // A task for the agent (spec 173 U4 §8): offered greyed while the research is off.
    TASK_INSTRUCTION_FEATURE, TASK_UNDO_FEATURE];
/** Images the browser shows itself (others open in the system or as a file). */
const VIEWABLE_IMAGES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const BATCH_ID = /^[A-Za-z0-9_.-]{1,120}$/;

// Spec 172 §9: switched on from a mark, the open Materials window asks for its fresh list and the person's
// section draws the research's rows, neither opened again (the window keeps its filters, search and scroll).
onResearchCameUp(function () {
    this.refreshMaterialsWindow();
    if (document.getElementById('person-modal')?.classList.contains('active')) this.renderMaterialsSection();
});

export interface MaterialsOpenOptions {
    /** A person: their REFN with an archive, their PersonId (or REFN of a tree person) without one. */
    person?: string;
    batch?: string;
    group?: 'batch' | 'date' | 'added' | 'person';
    /** Only these files of the research (I…): a batch with nothing new (1128). */
    files?: string[];
    /** A house of the tree (its id): the files of the house (spec 145 T9 §8, the house page's "Show in Materials ›"). */
    house?: string;
    /** A list of files of the tree (its id): its files in its order (spec 191 §2, the window Lists' "Open in Materials"). */
    list?: string;
}

/** Where a research write on items was asked from (the dialogs' context). */
export interface MaterialActionCtx {
    /** The person whose section it came from (REFN). */
    person?: string | null;
    where?: 'section' | 'window' | 'viewer';
    /** A batch's ⋯ (the items are its files). */
    batch?: MaterialBatch;
    /** A folder's ⋯ inside a batch (`path`: the folder as shown, e.g. "Fotky / 1930"). */
    folder?: { batch: string; path: string };
    /** The items are the window's selection (a successful action ends selecting). */
    selection?: boolean;
    /** The element the action came from (the viewer's chip: the "only through the batch" bubble sits by it). */
    anchor?: HTMLElement;
    /** Called once a write started without a dialog has its answer (the element that asked for it stops waiting). */
    settled?: () => void;
    /**
     * Hide… asked from another dialog (the agent's proposal): called once its own dialog ended — written (after the
     * write), cancelled or closed — so the dialog it came from comes back.
     */
    back?: () => void;
    /**
     * A refused write said at the element that asked for it (§5: the sentence under the viewer's chip) instead of a
     * toast: the text, "Try again" when it may help, one more way (Reload, the research's own way).
     */
    refused?: (end: MaterialRefusal) => void;
    /** Hide…: the reason chosen first (the sorting's copies: Duplicate, spec 102 §2). */
    hideReason?: 'unrelated' | 'duplicate';
}

/** A refused write's end at its element (`retry`: "Try again"; `alt`: one more action with its research mark). */
export interface MaterialRefusal {
    text: string;
    retry?: () => void;
    alt?: { label: string; run: () => void; research?: boolean; ai?: boolean };
}

/** Where an item was opened from, for the viewer (its ‹ › go through `items`). */
export interface MaterialOpenCtx {
    /** `review`: Go through (spec 102 §8c) – the panel's fields from the first file, saved on the way. */
    where: 'section' | 'window' | 'review';
    /** What the items are ("Jan Novák", a batch's name) for the viewer's header; in review the filter's name. */
    label?: string;
    /** Review under "Without source": Create a source is the main action. */
    noSource?: boolean;
    /** Review ended (the viewer closed): how many files were saved. */
    done?: (saved: number) => void;
    /** The person the items were opened for (their section, the window filtered to them): Use as portrait… is for them. */
    personId?: PersonId | null;
    /** Opened from a person's or a house's page (spec 188 §8): its frame on the photo shown at once. */
    regionHighlight?: { personId?: PersonId; houseId?: string };
}

/** What the materials need to know about the active tree (null: not linked to a research). */
export interface MaterialsContext {
    treeId: string;
    researchId: string;
    /** The bridge's base URL as last stored (null: never known here). */
    base: string | null;
    env: MaterialEnv;
    caps: MaterialCaps;
    /** A research with an agent (texts say "research"); else an archive (texts say "Strom archive"). */
    agent: boolean;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ==================== REMEMBERED CAPABILITIES ====================

/** The material capabilities a research said last time (null: never said here). */
export function rememberedMaterialFeatures(researchId: string): string[] | null {
    try {
        const raw = localStorage.getItem(FEATURES_KEY + researchId);
        const parsed = raw ? JSON.parse(raw) as unknown : null;
        return Array.isArray(parsed) ? parsed.filter((f): f is string => typeof f === 'string' && MATERIAL_FEATURE_NAMES.includes(f)) : null;
    } catch {
        return null;
    }
}

/** Keep what a research says it can do with materials (only the material capabilities). True: it changed. */
export function rememberMaterialFeatures(researchId: string, features: readonly string[]): boolean {
    const mine = MATERIAL_FEATURE_NAMES.filter(f => features.includes(f));
    const prev = rememberedMaterialFeatures(researchId);
    if (prev && prev.length === mine.length && prev.every(f => mine.includes(f))) return false;
    try {
        localStorage.setItem(FEATURES_KEY + researchId, JSON.stringify(mine));
    } catch { /* storage full or blocked: only this page knows */ }
    return true;
}

export function forgetMaterialFeatures(researchId: string): void {
    try { localStorage.removeItem(FEATURES_KEY + researchId); } catch { /* blocked */ }
}

// ==================== DISCONNECTING ====================

/** Files of the list that are shown (not hidden). */
export function shownFileCount(list: Pick<MaterialList, 'files'> | null | undefined): number {
    return list ? list.files.filter(f => !f.hidden).length : 0;
}

/**
 * The paragraph a disconnect dialog adds after its text (7b): only when the
 * tree's remembered list has files. `agent`: a research with an agent.
 */
export async function materialsDisconnectNote(treeId: string, agent: boolean): Promise<string | null> {
    await primeMaterials(treeId);
    const n = shownFileCount(cachedMaterialList(treeId));
    if (n === 0) return null;
    return agent ? strings.materials.disconnectNoteResearch(n) : strings.materials.disconnectNote(n);
}

/** After disconnecting: the tree's remembered list and previews go (the research keeps its files). */
export async function forgetTreeMaterials(treeId: string, researchId?: string): Promise<void> {
    await clearMaterialsCache(treeId);
    if (researchId) forgetMaterialFeatures(researchId);
}

// ==================== SMALL FORMATTERS ====================

/** "1. 10." this year, else "1. 10. 2025" (in the app's language). */
export function materialShortDate(iso: string | undefined, now: Date = new Date()): string {
    const t = iso ? Date.parse(iso) : NaN;
    if (Number.isNaN(t)) return '';
    const d = new Date(t);
    const opts: Intl.DateTimeFormatOptions = d.getFullYear() === now.getFullYear()
        ? { day: 'numeric', month: 'numeric' } : { day: 'numeric', month: 'numeric', year: 'numeric' };
    return d.toLocaleDateString(getCurrentLanguage(), opts);
}

export function materialStaleTime(ms: number): string {
    return new Date(ms).toLocaleString(getCurrentLanguage(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** The type tile's letters (PDF, TIFF, JPG). */
export function materialTileLetters(item: MaterialItem): string {
    const ext = fileExt(item.file?.name ?? item.attachment?.name ?? item.title);
    if (ext) return ext.replace(/^jpeg$/, 'jpg').slice(0, 4).toUpperCase();
    const type = materialType(item.mime);
    return type === 'pdf' ? 'PDF' : (strings.materials.type[type] ?? '?').slice(0, 4).toUpperCase();
}

/**
 * A file name cut after each "_", "-" and "." (each part keeps its separator),
 * the places where a long name may wrap rather than inside a word.
 */
export function fileNameBreakParts(text: string): string[] {
    // No lookbehind: older Safari cannot parse it.
    return text.match(/[^_.-]*[_.-]|[^_.-]+$/g) ?? [text];
}

/**
 * A file name as text with a break chance (<wbr>) between its parts. <wbr>
 * adds nothing to the text (copied, it is the name as it is).
 */
export function appendBreakable(el: HTMLElement, text: string): void {
    fileNameBreakParts(text).forEach((part, i) => {
        if (i) el.appendChild(document.createElement('wbr'));
        el.appendChild(document.createTextNode(part));
    });
}

/** The SHA-256 of the item's file (for its preview from the bridge). */
export function materialItemSha(item: MaterialItem): string | null {
    return item.file?.sha ?? item.attachment?.original?.sha256 ?? null;
}

/** The second line: kind · date · size (with an agent: its state; `waiting`: the words of a file not gone through yet). */
function metaLine(item: MaterialItem, agent: boolean, waiting: string): string {
    const m = strings.materials;
    const parts = [materialKindLabel(item)];
    if (item.date) parts.push(materialDate(item.date));
    if (item.bytes) parts.push(formatBytesShort(item.bytes));
    if (agent && item.origin !== 'tree') {
        if (item.state === 'processed') parts.push(m.agentDone);
        else if (item.state === 'new') parts.push(waiting);
    }
    return parts.join(' · ');
}

const ACTION_LABEL: Record<MaterialActionId, () => string> = {
    open: () => strings.materials.open,
    assign: () => strings.materials.assign,
    removeFromPerson: () => strings.materials.removeFromThis,
    hide: () => strings.materials.hide,
    restore: () => strings.materials.restore,
    openSystem: () => strings.materials.openSystem,
    showInBatch: () => strings.materials.showInBatch,
    download: () => strings.materials.download,
    useAsPortrait: () => strings.materials.useAsPortrait,
    removeFromTree: () => strings.materials.removeFromTree,
    edit: () => strings.materials.titleAndData,
    attach: () => strings.materials.attach,
    toList: () => strings.lists.items.toList,
    makeSource: () => strings.materials.makeSource,
};

/** What an item's ⋯ menu offers in view mode (spec 153 §6): nothing that writes or goes to the research. */
const BROWSE_ITEM_ACTIONS: readonly MaterialActionId[] = ['open', 'showInBatch', 'download'];

/** Where the item's ⋯ menu draws a line above (the research's writes, then the rest). */
const DIVIDER_BEFORE: MaterialActionId[] = ['openSystem', 'removeFromTree'];

// ==================== MODULE STATE ====================

/** The person's items as drawn in the section (by key), for the ⋯ menu and opening. */
let sectionItems = new Map<string, MaterialItem>();
/**
 * The state of an item's own file of the tree while the tree's images come
 * (spec 116 §5): 'loading' / 'failed' for a file still on its way (shown
 * from imageLoads.view), 'none' for any other. Such an item is shown and
 * opened, never acted on (its record is not in the tree yet).
 */
export function materialImageWait(item: Pick<MaterialItem, 'attachment'>): ImgState {
    const url = item.attachment?.dataUrl;
    // One that stays in the research is not here either (spec 160 K5.2): opened it comes, until then nothing is done with it.
    return isPendingImageUrl(url) && standInState(url) === 'none' ? 'loading' : standInState(url);
}
/** The same for its tile only: a file that stays in the research is drawn by its small picture, as one that is here. */
export function materialTileWait(item: Pick<MaterialItem, 'attachment'>): ImgState {
    return standInState(item.attachment?.dataUrl);
}
/** An attachment with what the rows show of it (its title, kind, date and note; spec 102 §2; a file on its way: its state). */
const attachmentKey = (a: Attachment): string => [a.id, a.title ?? '', a.kind ?? '', a.date ?? '', a.note ?? '', standInState(a.dataUrl)].join('\u0001');

/** The tree's data as the materials show them: with the files still on its way (spec 116 §5; never stored). */
const shownData = () => imageLoads.view(DataManager.getData());

/** Which files the tree holds and where: a change redraws what shows them (window, section, viewer). */
export function treeAttachmentsKey(): string {
    const parts: string[] = [];
    const data = shownData();
    const index = personMediaIndex(data);
    for (const p of DataManager.getAllPersons()) {
        const atts = index.get(p.id);
        if (!atts?.length) continue;
        parts.push(`${p.id}|${p.refn ?? ''}|${atts.map(attachmentKey).join(',')}`);
    }
    // Every file with its places (a file only at a source or a union counts too; spec 102 §1).
    for (const att of treeMedia(data)) parts.push(`${att.id}@${att.places.map(placeKey).join(',')}~${standInState(att.dataUrl)}`);
    return parts.join(';');
}

/** The attachments the open person's section and list were drawn with (ids). */
let sectionAttachments = '';
const personAttachmentIds = (p: Person): string => personMedia(shownData(), p.id).map(attachmentKey).join(',');
/** People whose `?person=` is being asked now (REFN). */
const personLoading = new Set<string>();
/** Trees whose whole list was asked in this page (once per page; later answers come per person). */
const fullAsked = new Set<string>();
/** The tree's files taken off people here and not sent (1220), for the base and the tree they were told from. */
let unsentMemo: { treeId: string; key: string; base: object; off: Map<string, Set<string>> } | null = null;
/** People of files taken off here before a send; the views read the research's list again once it is written. */
let unsentBeforeSend: { treeId: string; any: boolean } | null = null;
/** Those people while the research's list is read again after the written send (they do not flash back meanwhile). */
let unsentSent: { treeId: string; off: Map<string, Set<string>> } | null = null;
const NO_UNSENT: ReadonlyMap<string, ReadonlySet<string>> = new Map();
/** The people taken off here and not sent, with those of a written send whose list is being read again. */
function withSent(off: Map<string, Set<string>>, sent: Map<string, Set<string>> | null): ReadonlyMap<string, ReadonlySet<string>> {
    if (!sent?.size) return off;
    const out = new Map([...off].map(([k, v]) => [k, new Set(v)]));
    for (const [sha, refns] of sent) for (const r of refns) (out.get(sha) ?? out.set(sha, new Set()).get(sha)!).add(r);
    return out;
}
/** What the cards and the gates showed last (a change redraws the cards). */
let drawnSignature = '';
let providerState: { on: boolean; count: ((p: MaterialPerson) => number) | null } = { on: false, count: null };
/** The last state of the gates and the bridge the section was drawn with. */
let lastBridgeKey = '';

/** The section's lazy previews (as rows come into view). */
let thumbObserver: IntersectionObserver | null = null;

let menuAnchor: HTMLElement | null = null;
let menuKeyHandler: ((e: KeyboardEvent) => void) | null = null;
let menuOutsideHandler: ((e: MouseEvent) => void) | null = null;

export const materialsMethods = uiModule({
    // ==================== GATES ====================

    /** The active tree's research and what it lets the materials do (null: not linked). */
    materialsContext(): MaterialsContext | null {
        const ctx = this.researchSyncLink();
        if (!ctx) return null;
        const researchId = ctx.link.id;
        const live = this.researchStatusOf(researchId)?.features;
        const features = live ?? rememberedMaterialFeatures(researchId);
        const bridgeUp = this.researchBridgeUp(researchId);
        const env: MaterialEnv = { features, linked: true, onComputer: researchReachable(), bridgeUp };
        const links = researchLinksEnabled();
        return {
            treeId: ctx.treeId,
            researchId,
            base: parseLiveBridge(storedResearchBridge(researchId)?.base)?.base ?? null,
            env,
            caps: materialCaps({ ...env, ...(links ? {} : { openLinks: false }) }),
            agent: !this.researchAgentlessFor(researchId, ctx.link),
        };
    },

    /**
     * A file of the research not gone through yet: "waiting to be processed", or "not sorted" when the research
     * sorts only on request (spec 130 K1.3, its setting off).
     */
    materialWaitingLabel(researchId: string): string {
        return this.researchIntakeSorting(researchId) === 'manual' ? strings.materials.agentUnsorted : strings.materials.agentWaiting;
    },

    /** Materials from the research are shown in this tree (on a computer, a research that lists them). */
    materialsListOn(): boolean {
        return !!this.materialsContext()?.caps.list;
    },

    /**
     * "Add materials…" in the window's header (spec 102 §8): the research
     * menu's own batch wizard, beside a research archive, the tree writable.
     */
    materialsAddOffered(): boolean {
        return windowAddOffered({ model: this.materialsListOn() ? 'archive' : 'app', batches: this.batchAvailable(), readOnly: DataManager.isReadOnly() });
    },

    /**
     * The Materials window is offered (spec 102 §1): every tree but the
     * read-only page of an exported HTML file. Without a research that lists
     * materials it shows the tree's own files (the `app` model).
     */
    materialsWindowOn(): boolean {
        return !DataManager.isViewMode() && !!DataManager.getCurrentTreeId();
    },

    /**
     * What the window works with: the research's context where it lists
     * materials, else the tree alone (no research, no bridge: every research
     * gate closed).
     */
    materialsWindowContext(): MaterialsContext | null {
        const ctx = this.materialsContext();
        if (ctx?.caps.list) return ctx;
        // A file in view mode has no tree of its own here: '' names none (nothing is stored under it).
        const treeId = DataManager.isBrowseFromFile() ? '' : this.materialsWindowOn() ? DataManager.getCurrentTreeId() : null;
        if (treeId === null) return null;
        const env: MaterialEnv = { features: null, linked: false, onComputer: researchReachable(), bridgeUp: false };
        return { treeId, researchId: '', base: null, env, caps: materialCaps(env), agent: !!ctx?.agent };
    },

    /**
     * The research says which houses a file is material of (spec 145 T9 §8: `material.houses`, or files of its
     * list that carry `houses`): the House filter and the house page's "Show in Materials ›". An older research: no.
     */
    materialsHousesOn(): boolean {
        const ctx = this.materialsContext();
        if (!ctx?.caps.list || !this.materialsWindowOn()) return false;
        return !!ctx.caps.houses || !!cachedMaterialList(ctx.treeId)?.files.some(f => !!f.houses?.length);
    },

    /** The Actions menu's "Materials N" (a tree without a listing research): the tree's files. */
    materialsAppCount(): number {
        return treeMedia(DataManager.getData()).length;
    },

    /** A tree linked to a research, on a touch device: attachments under "Materials" with a sentence (8.3). */
    materialsTouchLinked(): boolean {
        const ctx = this.materialsContext();
        return !!ctx && !ctx.env.onComputer;
    },

    /** The person's materials as the section shows them (hidden ones left out). */
    personMaterialItems(personId: PersonId): MaterialItem[] {
        const person = DataManager.getPerson(personId);
        if (!person) return [];
        const ctx = this.materialsContext();
        return personMaterials(materialPerson(shownData(), person), ctx?.caps.list ? cachedMaterialList(ctx.treeId) : null,
            { unsentOff: this.materialsUnsentOff() });
    },

    /**
     * The people (REFN) the tree's files were taken off here since the research's version, by the original's
     * hash (1220): until the next send writes it, the research names them at those files through the tree, so
     * the materials leave them out ("Waiting to be sent"). Empty when in step or the research's version is not known.
     */
    materialsUnsentOff(): ReadonlyMap<string, ReadonlySet<string>> {
        const b = this.researchChangesBase();
        const sent = unsentSent && unsentSent.treeId === DataManager.getCurrentTreeId() ? unsentSent.off : null;
        if (!b || b === 'same') return sent ?? NO_UNSENT;
        const key = `${b.key}|${DataManager.getRevision()}`;
        if (unsentMemo && unsentMemo.treeId === b.treeId && unsentMemo.key === key && unsentMemo.base === b.base) return withSent(unsentMemo.off, sent);
        const now = DataManager.getData();
        const off = new Map<string, Set<string>>();
        for (const [sha, ids] of unsentFileRemovals(b.base, now)) {
            const refns = new Set<string>();
            for (const id of ids) {
                const refn = researchPersonRef(b.base.persons?.[id]?.refn ?? now.persons?.[id]?.refn);
                if (refn) refns.add(refn);
            }
            if (refns.size) off.set(sha, refns);
        }
        unsentMemo = { treeId: b.treeId, key, base: b.base, off };
        if (off.size) unsentBeforeSend = { treeId: b.treeId, any: true };
        return withSent(off, sent);
    },

    /**
     * A send was written (1220): files were taken off people before it, so the research's list is read again (it
     * took the removals in only now); the open materials window and person's section are drawn from it.
     */
    materialsAfterWrittenSend(treeId: TreeId): void {
        if (unsentBeforeSend?.treeId !== treeId || !unsentBeforeSend.any) return;
        const off = unsentMemo?.treeId === treeId ? unsentMemo.off : null;
        unsentBeforeSend = null;
        unsentMemo = null;
        const mark = off?.size ? { treeId, off } : null;
        unsentSent = mark;
        const ctx = this.materialsContext();
        // The whole list (a reading already under way may have been asked before the research took the send in).
        const read = ctx?.treeId === treeId && ctx.caps.list && ctx.caps.bridgeUp && ctx.base
            ? fetchMaterial(ctx.base, { trees: ctx.caps.trees }).then(answer => {
                if (!answer.ok) return null;
                keepFreshRecords(treeId, answer.value.files.filter(f => off?.has(f.sha)));
                return saveMaterialList(treeId, answer.value, { kind: 'all' });
            })
            : Promise.resolve(null);
        void read.catch(() => null).then(() => {
            if (unsentSent !== mark) return;
            unsentSent = null;
            this.mwRebuild({ items: true });
            if (this.currentId) this.renderMaterialsSection();
        });
    },

    /** The person menu's "Materials N" (0: no row; only where materials are shown). */
    personMaterialsCount(personId: PersonId): number {
        if (!this.materialsListOn()) return 0;
        return this.personMaterialItems(personId).length;
    },

    /** The Research menu's "Materials N": the remembered files without hidden ones (null: nothing remembered). */
    materialsTotalCount(): number | null {
        const ctx = this.materialsContext();
        if (!ctx?.caps.list) return null;
        const list = cachedMaterialList(ctx.treeId);
        return list ? shownFileCount(list) : null;
    },

    // ==================== THE WINDOW ====================

    /**
     * The materials window. Its filter (a person, a batch) and grouping
     * come from `opts`, are shown as active and are not kept after closing.
     */
    openMaterials(opts: MaterialsOpenOptions = {}): void {
        // A file in view mode offers no Materials of its own; a recommended list of files opens there (spec 203 K3.2).
        if (!this.materialsWindowOn() && !(opts.list && DataManager.isBrowseFromFile())) return;
        const archive = this.materialsListOn();
        // A window of its own beside a research archive: the Materials window opens in the main window, whose
        // bridge lists and fetches the files (this window has no address of it), and that window comes forward.
        const main = archive ? satMainForward() : null;
        if (main) {
            this.closeActionsMenu();
            this.hideContextMenu?.();
            main.run(RESEARCH_DIALOG_ACTION, {
                dialog: 'materials', ...(opts.person ? { person: opts.person } : {}), ...(opts.batch ? { batch: opts.batch } : {}),
                ...(opts.group ? { group: opts.group } : {}), ...(opts.files?.length ? { files: opts.files } : {}),
                ...(opts.house ? { house: opts.house } : {}),
                ...(opts.list ? { list: opts.list } : {}),
            }, true);
            return;
        }
        this.closeMaterialsItemMenu();
        this.closeActionsMenu();
        this.hideContextMenu?.();
        if (this.isResearchMenuOpen()) this.closeResearchMenu();
        document.getElementById(MODAL_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.id = MODAL_ID;
        overlay.className = 'modal-overlay active';
        // The person filter's key: a REFN with an archive, a PersonId without one.
        const appPerson = (key: string): string | null => {
            if (DataManager.getPerson(key as PersonId)) return key;
            const refn = researchPersonRef(key);
            return refn ? DataManager.getAllPersons().find(p => researchPersonRef(p.refn) === refn)?.id ?? null : null;
        };
        const person = opts.person ? (archive ? researchPersonRef(opts.person) : appPerson(opts.person)) : null;
        const batch = archive && typeof opts.batch === 'string' && BATCH_ID.test(opts.batch) ? opts.batch : null;
        if (person) overlay.dataset.person = person;
        if (batch) overlay.dataset.batch = batch;
        const files = archive ? (opts.files ?? []).filter(f => /^I\d{1,9}$/.test(f)) : [];
        // A house's files only beside a research that says them (an older one: the window as always).
        const house = archive && opts.house && this.materialsHousesOn() ? opts.house : null;
        const group = archive
            ? (opts.group === 'date' || opts.group === 'batch' ? opts.group : undefined)
            : (opts.group === 'added' || opts.group === 'person' ? opts.group : undefined);
        overlay.dataset.group = group ?? (archive ? 'batch' : 'added');
        overlay.dataset.model = archive ? 'archive' : 'app';
        const m = strings.materials;
        // Add materials… (spec 102 §8): no symbol, the bridge's own wizard; on a phone in the header's ⋯.
        const add = this.materialsAddOffered();
        overlay.innerHTML = `
            <div class="modal modal--lg materials-window" role="dialog" aria-modal="true" aria-labelledby="materials-title">
                <div class="modal-header mw-head">
                    <div class="mw-titles">
                        <h2 id="materials-title">${esc(m.title)}</h2>
                        <span class="mw-summary" role="status" aria-live="polite"></span>
                        ${DataManager.isBrowseFromFile() ? '' : `<button type="button" class="mw-where" data-mw="where" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(m.whereTitle)}" title="${esc(m.whereTitle)}">ⓘ</button>`}
                    </div>
                    <div class="mw-selhead">
                        <span class="mw-selhead-count" role="status"></span>
                        <button type="button" class="link-button mw-selhead-done">${esc(m.done)}</button>
                    </div>
                    <button type="button" class="secondary mw-add" data-mw="add"${add ? '' : ' hidden'}>${esc(m.addMaterials)}</button>
                    <button type="button" class="mw-more mw-head-show" data-mw="show" data-key="mw-show" aria-label="${esc(strings.slideshow.play)}">${slideshowIcon(18)}</button>
                    ${DataManager.isBrowseFromFile() ? '' : `<button type="button" class="mw-more mw-head-more" data-mw="head-menu" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(m.moreActions)}" title="${esc(m.moreActions)}">⋯</button>`}
                    <div class="mw-toolbar">
                        <input type="search" id="materials-search" class="mw-search" placeholder="${esc(m.search)}" aria-label="${esc(m.search)}" autocomplete="off" spellcheck="false">
                        <div class="mw-tools"></div>
                    </div>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content materials-window-body" id="materials-window-body"></div>
            </div>`;
        // The research's list and its edits wait while it is off: the mark after the counts, always (spec 172 §9, M1).
        if (archive) overlay.querySelector('.mw-summary')?.after(this.researchLiveBadgeSlot(DataManager.getCurrentTreeId() ?? '', m.researchOffWhy, { inline: true }));
        document.body.appendChild(overlay);
        // A work window: it closes with its × or Esc only, never with a click beside it (filters, a selection
        // and a search would go with a stray click).
        overlay.querySelector('.close-btn')?.addEventListener('click', () => this.closeMaterials());
        this.pushDialog(MODAL_ID);
        if (batch && archive) {
            const ctx = this.materialsContext();
            if (ctx) void markBatchOpened(ctx.treeId, batch);
        }
        this.initMaterialsWindow({ ...(group ? { group } : {}), person, batch, ...(files.length ? { files } : {}), ...(house ? { house } : {}), ...(opts.list ? { list: opts.list } : {}) });
        (overlay.querySelector('.close-btn') as HTMLElement | null)?.focus();
    },

    closeMaterials(): void {
        this.teardownMaterialsWindow();
        document.getElementById(MODAL_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== MODAL_ID);
    },

    // ==================== THE PERSON'S SECTION ====================

    /**
     * Switch the editor's "Sources and attachments" between today's
     * attachments and the materials (a research that lists them, or a
     * linked tree on touch). True: the section is shown whatever the
     * advanced-fields setting says.
     */
    applyMaterialsSection(person: Person | null): boolean {
        const listOn = !!person && this.materialsListOn();
        const touch = !!person && !listOn && this.materialsTouchLinked();
        const heading = document.querySelector<HTMLElement>('#pm-section-research .pm-section-title');
        const headKey = listOn || touch ? 'personModal.sectionSourcesMaterials' : 'personModal.sectionSources';
        if (heading && heading.dataset.i18n !== headKey) {
            heading.dataset.i18n = headKey;
            heading.textContent = listOn || touch ? strings.personModal.sectionSourcesMaterials : strings.personModal.sectionSources;
        }
        const attachments = document.getElementById('attachments-section');
        const label = attachments?.querySelector<HTMLElement>(':scope > label');
        const labelKey = touch ? 'materials.title' : 'attachments.title';
        if (label && label.dataset.i18n !== labelKey) {
            label.dataset.i18n = labelKey;
            label.textContent = touch ? strings.materials.title : strings.attachments.title;
        }
        const addBtn = document.getElementById('btn-add-attachment');
        const addKey = touch ? 'material.add' : 'attachments.add';
        if (addBtn && addBtn.dataset.i18n !== addKey) {
            addBtn.dataset.i18n = addKey;
            addBtn.textContent = touch ? strings.material.add : strings.attachments.add;
        }
        let touchNote = document.getElementById('attachments-materials-note');
        if (touch && !touchNote && attachments) {
            touchNote = document.createElement('p');
            touchNote.id = 'attachments-materials-note';
            touchNote.className = 'materials-note';
            touchNote.setAttribute('role', 'note');
            attachments.querySelector('#attachments-list')?.before(touchNote);
        }
        if (touchNote) {
            touchNote.hidden = !touch;
            const ctx = touch ? this.materialsContext() : null;
            touchNote.textContent = touch ? (ctx?.agent ? strings.materials.desktopOnlyResearch : strings.materials.desktopOnly) : '';
        }
        const section = document.getElementById(SECTION_ID);
        if (section) section.hidden = !listOn;
        if (listOn && attachments) attachments.style.display = 'none';
        else if (touch && attachments) attachments.style.display = '';
        if (listOn) this.renderMaterialsSection();
        else {
            thumbObserver?.disconnect();
            sectionItems = new Map();
        }
        return listOn || touch;
    },

    /** Draw the person's materials (the editor's current person). */
    renderMaterialsSection(): void {
        const section = document.getElementById(SECTION_ID);
        if (!section || section.hidden || !this.currentId) return;
        // The materials came or changed: "Portrait from a photo…" offers what is there now.
        this.updatePortraitOffer();
        const person = DataManager.getPerson(this.currentId);
        const ctx = this.materialsContext();
        if (!person || !ctx?.caps.list) return;
        const m = strings.materials;
        const locked = DataManager.isPersonLocked(this.currentId);
        const refn = researchPersonRef(person.refn);
        const rec = cachedMaterials(ctx.treeId);
        sectionAttachments = personAttachmentIds(person);
        const items = this.personMaterialItems(this.currentId);
        const shown = items.slice(0, PERSON_SECTION_ROWS);
        sectionItems = new Map(shown.map(i => [i.key, i]));
        lastBridgeKey = `${ctx.caps.list}|${ctx.caps.assign}|${ctx.caps.bridgeUp}`;

        // The state above the rows: no REFN, not running (with the time), nothing remembered. What waits only:
        // the research's state and switching it on are the head's mark (spec 172 §9).
        let state = 'live';
        let note = '';
        if (!refn) {
            state = 'norefn';
            note = `<p class="materials-note" role="note">${esc(ctx.agent ? m.noRefnResearch : m.noRefn)}</p>`;
        } else if (!rec && !ctx.caps.bridgeUp) {
            state = 'nocache';
            note = `<div class="materials-bar" role="status"><span>${esc(m.loadWhenRunning)}</span></div>`;
        } else if (!ctx.caps.bridgeUp) {
            state = 'stale';
            note = `<div class="materials-bar" role="status"><span>${esc(m.staleAsOf(materialStaleTime(rec?.list.fetchedAt || Date.now())))}</span></div>`;
        }
        // The mark drawn last time stays the same element (its focus, its state on its way); one switched on goes.
        const keptBadge = section.querySelector<HTMLElement>('.materials-head > .research-live--badge:not(.is-reserved)');
        // Rows from the research still on their way (nothing remembered yet): two placeholder rows.
        const loading = !!refn && !rec && personLoading.has(refn);
        if (loading) state = 'loading';
        section.dataset.state = state;

        const addLabel = strings.material.add;
        const add = locked ? '' : `<button type="button" class="secondary btn-sm materials-add" data-act="add">${esc(addLabel)}</button>`;
        const rows = shown.map(item => this.materialRowHtml(item, ctx, refn, locked)).join('');
        const skeleton = loading
            ? `<div class="material-row is-skeleton" aria-hidden="true"><span class="material-thumb"></span><span class="material-skel-lines"><span></span><span></span></span></div>`.repeat(2)
            : '';
        const empty = items.length === 0 && !loading
            ? `<div class="materials-empty"><p>${esc(this.researchArchiveHoldsMedia(ctx.treeId as TreeId) ? (ctx.agent ? m.emptyTextHeldResearch : m.emptyTextHeld) : ctx.agent ? m.emptyTextResearch : m.emptyText)}</p>${locked ? '' : `<button type="button" class="primary btn-sm materials-add" data-act="add">${esc(addLabel)}</button>`}</div>`
            : '';
        const more = items.length > PERSON_SECTION_ROWS
            ? `<button type="button" class="link-button materials-all" data-act="all-person">${esc(m.allForPerson(items.length))}</button>`
            : items.length > 0 ? `<button type="button" class="link-button materials-all" data-act="all">${esc(m.all)}</button>` : '';
        section.innerHTML = `
            <div class="materials-head">
                <span class="materials-title">${esc(m.title)}</span>
                <span class="materials-count">${items.length || ''}</span>
                <span class="materials-head-gap"></span>
                ${items.length || loading ? add : ''}
            </div>
            ${note}
            ${rows || skeleton ? `<div class="materials-list" role="list">${rows}${skeleton}</div>` : ''}
            ${empty}
            ${more}`;
        if (refn) {
            section.querySelector('.materials-count')?.after(keptBadge
                ?? this.researchLiveBadgeSlot(ctx.treeId, m.researchOffWhy, { inline: true }));
        }
        this.wireMaterialsSection(section, ctx);
    },

    /** One row of the person's section (2a). */
    materialRowHtml(item: MaterialItem, ctx: MaterialsContext, refn: string | null, locked: boolean): string {
        const m = strings.materials;
        const att = item.attachment;
        const imgPreview = att && !att.originalOnly && att.mimeType.startsWith('image/') && att.dataUrl;
        const sha = materialItemSha(item);
        const lazy = !imgPreview && !!sha && item.origin !== 'tree' && ['image', 'pdf'].includes(materialType(item.mime, item.title));
        const letters = `<span class="material-row-tile">${esc(materialTileLetters(item))}</span>`;
        // A file on its way after the tree, or a preview that did not come: one look with the tree's photos (spec 116 §5).
        const waits = materialImageWait(item);
        const queue = materialThumbs();
        const tile = materialTileWait(item);
        const thumb = tile !== 'none'
            ? waitingTileHtml(tile, { tag: 'span', cls: 'material-thumb', px: 48, content: letters })
            : lazy && queue.isBroken(sha!, THUMB_PX)
                ? waitingTileHtml('failed', { tag: 'span', cls: 'material-thumb', px: 48 })
                : imgPreview
                    ? `<span class="material-thumb">${smallImgHtml(att.dataUrl)}</span>`
                    : `<span class="material-thumb"${lazy ? ` data-sha="${esc(sha)}"` : ''}${lazy && queue.isWaiting(sha!, THUMB_PX) ? ' data-img-state="loading"' : ''}>${letters}</span>`;
        // The attachment the person's portrait is cut from (spec 107 §4).
        const owner = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const isSource = !!att && !!owner && this.portraitSourceAttachmentShown(owner) === att.id;
        const portraitTag = isSource ? `<span class="material-via material-portrait-tag" title="${esc(strings.attachments.portraitTagTitle)}">${esc(strings.attachments.portraitTag)}</span>` : '';
        const where = `<span class="material-line3"><span class="material-where">${esc(batchFolderLabel(item))}</span>${refn && item.viaBatch.includes(refn) ? `<span class="material-via">${esc(m.viaBatch)}</span>` : ''}${portraitTag}</span>`;
        // A tree attachment keeps its own note field (editable as before); the research's note is shown.
        let note = '';
        if (item.origin === 'tree' && att && !locked && waits === 'none') {
            note = `<input type="text" class="attachment-note-input material-note-input" value="${esc(att.note ?? '')}" placeholder="${esc(strings.attachments.notePlaceholder)}" data-attachment-id="${esc(att.id)}" aria-label="${esc(strings.attachments.notePlaceholder)}">`;
        } else if (item.noteUser) {
            note = `<span class="material-note">${esc(strings.materials.quoted(item.noteUser))}</span>`;
        }
        const at = materialShortDate(item.at);
        return `
            <div class="material-row" role="listitem" tabindex="0" data-key="${esc(item.key)}" aria-label="${esc(item.title)}">
                ${thumb}
                <span class="material-main">
                    <span class="material-title" title="${esc(item.title)}">${esc(item.title)}</span>
                    <span class="material-meta">${esc(metaLine(item, ctx.agent, this.materialWaitingLabel(ctx.researchId)))}</span>
                    ${where}
                    ${note}
                </span>
                <span class="material-side">
                    <span class="material-at">${esc(at)}</span>
                    ${waits !== 'none' ? '' : `<button type="button" class="material-more" data-act="menu" aria-haspopup="menu" aria-label="${esc(strings.materials.menu)}: ${esc(item.title)}">⋯</button>`}
                </span>
            </div>`;
    },

    wireMaterialsSection(section: HTMLElement, ctx: MaterialsContext): void {
        section.querySelectorAll<HTMLElement>('[data-act]').forEach(el => {
            if (el.closest('.material-row')) return;
            el.addEventListener('click', () => {
                const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
                const refn = researchPersonRef(person?.refn);
                switch (el.dataset.act) {
                    case 'add': this.addMaterialForCurrentPerson(); break;
                    case 'all-person': this.openMaterials(refn ? { person: refn, group: 'date' } : {}); break;
                    case 'all': this.openMaterials(); break;
                }
            });
        });
        section.querySelectorAll<HTMLElement>('.material-row[data-key]').forEach(row => {
            const key = row.dataset.key ?? '';
            row.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                if (target.closest('input, textarea')) return;
                if (target.closest('.material-more')) {
                    e.stopPropagation();
                    this.showMaterialsItemMenu(key, target.closest('.material-more') as HTMLElement);
                    return;
                }
                this.openSectionMaterial(key);
            });
            row.addEventListener('keydown', (e) => {
                if (e.target !== row) return;
                if (e.key === 'Enter') { e.preventDefault(); this.openSectionMaterial(key); }
            });
        });
        section.querySelectorAll<HTMLInputElement>('.material-note-input[data-attachment-id]').forEach(el => {
            el.addEventListener('change', () => this.updateAttachmentNoteFromInput(el.dataset.attachmentId ?? '', el.value));
        });
        this.observeMaterialThumbs(section, ctx);
    },

    /** "Add material…": the dialog for a research that takes files, else today's attachment picker. */
    addMaterialForCurrentPerson(): void {
        if (!this.currentId) return;
        if (this.materialAvailable()) this.showMaterialDialog({ personId: this.currentId });
        else (document.getElementById('input-attachment') as HTMLInputElement | null)?.click();
    },

    /** Ask the research for the person's files again (quietly; the section redraws from the answer). */
    async refreshPersonMaterials(personId: PersonId): Promise<void> {
        const ctx = this.materialsContext();
        const person = DataManager.getPerson(personId);
        const refn = researchPersonRef(person?.refn);
        if (!ctx?.caps.list || !ctx.caps.bridgeUp || !ctx.base || !refn || personLoading.has(refn)) return;
        personLoading.add(refn);
        if (!cachedMaterials(ctx.treeId) && this.currentId === personId) this.renderMaterialsSection();
        try {
            const answer = await fetchMaterial(ctx.base, { person: refn });
            if (answer.ok) await saveMaterialList(ctx.treeId, answer.value, { kind: 'person', person: refn });
        } finally {
            personLoading.delete(refn);
            if (this.currentId === personId) this.renderMaterialsSection();
            // An open "Portrait from a photo" picker: the research's pictures as they came.
            this.renderPortraitPicker();
        }
    },

    /** Ask for the whole list once in this page (cards' and menus' counts), while the bridge runs. */
    async refreshAllMaterials(): Promise<void> {
        const ctx = this.materialsContext();
        if (!ctx?.caps.list || !ctx.caps.bridgeUp || !ctx.base || fullAsked.has(ctx.treeId)) return;
        fullAsked.add(ctx.treeId);
        const answer = await fetchMaterial(ctx.base, { trees: ctx.caps.trees });
        if (answer.ok) await saveMaterialList(ctx.treeId, answer.value, { kind: 'all' });
        else fullAsked.delete(ctx.treeId);
        if (answer.ok) {
            // This browser's Don't sort into the research once (1216).
            void this.materialNoSortCarry(ctx.treeId, answer.value.files);
            this.renderPortraitPicker();
            this.personPagePortraitOfferChanged();
        }
    },

    /** Scroll the open editor to the materials (or the attachments on touch). */
    scrollToMaterialsSection(): void {
        const section = document.getElementById(SECTION_ID);
        const target = section && !section.hidden ? section : document.getElementById('attachments-section');
        target?.scrollIntoView({ block: 'start' });
    },

    /** The person's editor, scrolled to their materials (menu "Materials N", the toast's "Show"). */
    /**
     * A person's materials from a menu: the Materials window filtered to them
     * (by their REFN beside an archive, else in every tree's window, spec 102
     * §1); a tree in view mode keeps their card's section.
     */
    openPersonMaterialsFromMenu(personId: PersonId): void {
        const refn = DataManager.getPerson(personId)?.refn;
        if (refn && this.materialsListOn()) this.openMaterials({ person: refn });
        else if (!this.materialsListOn() && this.materialsWindowOn()) this.openMaterials({ person: personId, group: 'added' });
        else this.showPersonMaterials(personId);
    },

    showPersonMaterials(personId: PersonId): void {
        if (this.currentId !== personId || !document.getElementById('person-modal')?.classList.contains('active')) {
            this.clearDialogStack();
            this.pushDialog('person-modal');
            this.showEditPersonModal(personId);
        }
        requestAnimationFrame(() => this.scrollToMaterialsSection());
    },

    // ==================== OPENING ====================

    /** An item of the person's section, opened with all the person's items around it. */
    openSectionMaterial(key: string): void {
        const item = sectionItems.get(key);
        if (!item || !this.currentId) return;
        // A research file in a window of its own: viewed in the main window's Materials (its bridge gives the file).
        if (item.file && !item.attachment && this.materialsViaMain()) {
            this.openMaterialsOfCurrentPerson();
            return;
        }
        const all = this.personMaterialItems(this.currentId);
        const index = all.findIndex(i => i.key === key);
        const person = DataManager.getPerson(this.currentId);
        const label = person ? strings.materials.ctxPerson(`${person.firstName} ${person.lastName}`.trim()) : '';
        if (index >= 0) {
            this.openMaterialItems(all, index, {
                where: 'section', label, personId: this.currentId, ...(this.currentId ? { regionHighlight: { personId: this.currentId } } : {}),
            });
        }
        else this.openMaterial(item);
    },

    /**
     * A window of its own whose main window holds the running bridge (this one has no address of it): the
     * research's files are opened and changed in the main window's Materials, never "opens once it runs" here.
     */
    materialsViaMain(): boolean {
        const ctx = this.materialsContext();
        return !!ctx?.caps.list && bridgeHereOrMain(ctx.caps.bridgeUp, ctx.base) === 'main';
    },

    /** The Materials window filtered to the open person (their REFN), the whole window without one. */
    openMaterialsOfCurrentPerson(): void {
        const refn = this.currentId ? DataManager.getPerson(this.currentId)?.refn : undefined;
        this.openMaterials(refn ? { person: refn } : {});
    },

    /** One item without a viewer: an attachment's preview, an image, a PDF, else the system's program. */
    openMaterial(item: MaterialItem): void {
        const att = item.attachment;
        if (att) {
            if (att.originalOnly) this.openAttachmentFullQuality(att.id);
            else this.previewAttachment(att.id);
            return;
        }
        const file = item.file;
        const ctx = this.materialsContext();
        if (!file || !ctx) return;
        const m = strings.materials;
        const startAction = this.researchStartUrl() ? { action: { label: strings.sync.startResearch, run: () => this.researchSyncAction('startResearch'), ...researchMarkFlags(this.researchSyncActionMark('startResearch')) } } : {};
        const mime = (file.mime ?? '').toLowerCase();
        // A window of its own: the file opens from the Materials window of the main window, which holds the bridge
        // (never "opens once the research runs" while it runs there).
        if (this.materialsViaMain()) {
            const person = file.persons[0];
            this.openMaterials(person ? { person } : {});
            return;
        }
        if (!ctx.caps.bridgeUp || !ctx.base) {
            // Not running: a remembered preview of an image, else it opens once the research runs.
            if (materialType(file.mime, file.name) === 'image') {
                void getCachedThumb(ctx.treeId, file.sha, THUMB_PX).then(blob => {
                    if (blob) {
                        const url = URL.createObjectURL(blob);
                        openImageViewer(url, () => URL.revokeObjectURL(url));
                        this.showToast(m.previewOnly, 6000, { closable: true });
                    } else {
                        this.showToast(m.opensWhenRunning, 6000, { closable: true, ...startAction });
                    }
                });
                return;
            }
            this.showToast(m.opensWhenRunning, 6000, { closable: true, ...startAction });
            return;
        }
        if (!item.here) {
            this.showToast(ctx.agent ? m.notHereResearch : m.notHere, 6000, { closable: true });
            return;
        }
        if (VIEWABLE_IMAGES.includes(mime)) {
            openImageViewer(fileUrl(ctx.base, file.sha));
            return;
        }
        if (mime === 'application/pdf') {
            openBridgeFile(fileUrl(ctx.base, file.sha));
            return;
        }
        // Anything the browser does not show: the system's program, through the research.
        const link = ctx.caps.openLinks !== false ? materialSystemLink(ctx.researchId, file.sha, announcedResearchScheme()) : null;
        if (link) this.launchResearchLink(link);
        else openBridgeFile(fileUrl(ctx.base, file.sha));
    },

    // ==================== THE ⋯ MENU ====================

    showMaterialsItemMenu(key: string, anchor: HTMLElement): void {
        const item = sectionItems.get(key);
        const ctx = this.materialsContext();
        if (!item || !ctx) return;
        // A research file in a window of its own: what can be done with it is in the main window's Materials.
        if (item.file && !item.attachment && this.materialsViaMain()) {
            this.openMaterialsOfCurrentPerson();
            return;
        }
        this.showMaterialItemMenu(item, anchor, ctx.caps);
    },

    /**
     * An item's ⋯ menu (the section's rows, the person card's attachment rows,
     * spec 102 §2). `caps`: the research's (none without one); `open`: how the
     * row opens its item (else the section's way).
     */
    showMaterialItemMenu(item: MaterialItem, anchor: HTMLElement, caps: MaterialCaps, opts: { open?: () => void } = {}): void {
        const ctx = this.materialsContext();
        this.closeMaterialsItemMenu();
        // A file still on its way has no actions until it comes (spec 116 §5).
        if (materialImageWait(item) !== 'none') return;
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const refn = researchPersonRef(person?.refn);
        const locked = !!this.currentId && DataManager.isPersonLocked(this.currentId);
        // Link to… is offered in a tree that follows a research too: its dialog says why it waits (1123).
        const attachLocked = !!this.currentId && DataManager.isPersonLocked(this.currentId, { exceptFollow: true });
        const actions = materialActions(item, caps, { person: refn, where: 'menu', treeCopy: (i) => !!treePortraitCopy(i) })
            // Nothing to download from an attachment that is only its original; a locked person keeps its files.
            .filter(a => !(a.id === 'download' && (!item.attachment?.dataUrl || item.attachment.originalOnly)))
            .filter(a => !((a.id === 'removeFromTree' || a.id === 'makeSource') && (locked || DataManager.isReadOnly())))
            .filter(a => !(a.id === 'attach' && (attachLocked || DataManager.isReadOnly())))
            // Add to list…: where the tree's lists can change (spec 191 §1).
            .filter(a => !(a.id === 'toList' && !canListMaterials([item])))
            // Title and details: where they can change here (spec 102 §2).
            .filter(a => !(a.id === 'edit' && !['on', 'off'].includes(materialDetailsEdit(item, ctx) ?? '')))
            // Use as portrait: a person who can change, and not the portrait's source already (spec 107 §4).
            .filter(a => !(a.id === 'useAsPortrait' && (!this.currentId || !canEditPortrait(this.currentId)
                || this.materialPortraitShown(item, this.currentId))))
            // View mode (spec 153 §6): only to read — open, show in its batch, download.
            .filter(a => !DataManager.isBrowse() || BROWSE_ITEM_ACTIONS.includes(a.id));
        const menu = document.createElement('div');
        menu.id = MENU_ID;
        menu.className = 'materials-item-menu';
        menu.setAttribute('role', 'menu');
        menu.innerHTML = actions.map((a, i) => {
            const divider = i > 0 && DIVIDER_BEFORE.includes(a.id) ? '<div class="materials-item-menu-divider" role="separator"></div>' : '';
            const off = a.disabled ? ` aria-disabled="true" title="${esc(strings.materials.actionsWhenRunning)}"` : '';
            const danger = a.id === 'removeFromTree' ? ' is-danger' : '';
            return `${divider}<button type="button" role="menuitem" class="materials-item-menu-row${danger}" data-action="${a.id}"${off}>${researchActionLabel(ACTION_LABEL[a.id](), a.id === 'openSystem' ? researchLinkMark('media') : 'none')}</button>`;
        }).join('');
        document.body.appendChild(menu);
        menuAnchor = anchor;
        anchor.setAttribute('aria-expanded', 'true');
        const r = anchor.getBoundingClientRect();
        const w = menu.offsetWidth;
        const h = menu.offsetHeight;
        const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
        const top = r.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4;
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        menu.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(btn => btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (btn.getAttribute('aria-disabled') === 'true') return;
            const action = actions.find(a => a.id === btn.dataset.action);
            this.closeMaterialsItemMenu();
            anchor.focus();
            if (action?.id === 'open' && opts.open) opts.open();
            else if (action?.id === 'toList') openMaterialListMenu(this, anchor, [item]);
            else if (action) this.runMaterialItemAction(item, action, refn);
        }));
        menuKeyHandler = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.closeMaterialsItemMenu();
                anchor.focus();
                return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const rows = Array.from(menu.querySelectorAll<HTMLElement>('[data-action]'));
                const i = rows.indexOf(document.activeElement as HTMLElement);
                const next = rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
                e.preventDefault();
                next?.focus();
            }
        };
        menuOutsideHandler = (e: MouseEvent) => {
            if (!menu.contains(e.target as Node)) this.closeMaterialsItemMenu();
        };
        document.addEventListener('keydown', menuKeyHandler, true);
        setTimeout(() => { if (menuOutsideHandler) document.addEventListener('mousedown', menuOutsideHandler, true); }, 0);
        menu.querySelector<HTMLElement>('[data-action]')?.focus();
    },

    closeMaterialsItemMenu(): void {
        document.getElementById(MENU_ID)?.remove();
        menuAnchor?.removeAttribute('aria-expanded');
        menuAnchor = null;
        if (menuKeyHandler) document.removeEventListener('keydown', menuKeyHandler, true);
        if (menuOutsideHandler) document.removeEventListener('mousedown', menuOutsideHandler, true);
        menuKeyHandler = null;
        menuOutsideHandler = null;
    },

    runMaterialItemAction(item: MaterialItem, action: MaterialAction, refn: string | null): void {
        const ctx = this.materialsContext();
        switch (action.id) {
            case 'open': this.openSectionMaterial(item.key); break;
            case 'openSystem': {
                const sha = materialItemSha(item);
                const link = ctx && sha ? materialSystemLink(ctx.researchId, sha, announcedResearchScheme()) : null;
                if (link) this.launchResearchLink(link);
                break;
            }
            case 'showInBatch': if (item.batch) this.openMaterials({ batch: item.batch.id }); break;
            case 'download': {
                const att = item.attachment;
                if (!att?.dataUrl || att.originalOnly) break;
                void saveImageValue(att.dataUrl, att.name);
                break;
            }
            case 'useAsPortrait': if (this.currentId) void this.useMaterialAsPortrait(this.currentId, item); break;
            case 'removeFromTree': void this.openRemoveFromTreeDialog(item); break;
            case 'attach': this.openAttachDialog([item], { personId: this.currentId }); break;
            case 'makeSource': void this.makeSourceFromMaterial(item, { personId: this.currentId }); break;
            case 'restore': if (item.removedId) { this.restoreRemovedMaterials([item]); break; } this.materialAction(action.id, [item], { person: refn, where: 'section' }); break;
            case 'edit': this.openMaterialDetailsDialog(item); break;
            default: this.materialAction(action.id, [item], { person: refn, where: 'section' });
        }
    },

    // ==================== PREVIEWS ====================

    /** Previews of the research's files (the shared queue), as the section's rows come into view. */
    observeMaterialThumbs(root: HTMLElement, ctx: MaterialsContext): void {
        thumbObserver?.disconnect();
        thumbObserver = null;
        const tiles = Array.from(root.querySelectorAll<HTMLElement>('.material-thumb[data-sha]'));
        if (tiles.length === 0) return;
        const queue = materialThumbs();
        queue.setEnv({ treeId: ctx.treeId, base: ctx.base, thumb: ctx.caps.thumb, thumbKinds: !!ctx.caps.thumbKinds, bridgeUp: ctx.caps.bridgeUp });
        const want = (el: HTMLElement) => {
            const sha = el.dataset.sha;
            const item = sectionItems.get(el.closest<HTMLElement>('.material-row')?.dataset.key ?? '');
            if (!sha) return;
            queue.want(
                { sha, px: THUMB_PX, mime: item?.mime, name: item?.file?.name ?? item?.title, bytes: item?.bytes, where: strings.materials.title },
                url => {
                    if (!el.isConnected) return;
                    if (!url) {
                        // Did not come: the struck-through picture; no preview to be had: the letters (spec 116 §5).
                        setTileState(el, queue.isBroken(sha, THUMB_PX) ? 'failed' : 'none', 48);
                        return;
                    }
                    el.innerHTML = `<img src="${esc(url)}" alt="">`;
                    el.removeAttribute('data-img-state');
                    el.classList.add('has-thumb');
                },
                () => el.isConnected && el.dataset.vis !== '0',
                () => { if (el.isConnected) setTileState(el, 'loading', 48); },
            );
        };
        if (typeof IntersectionObserver !== 'function') {
            tiles.forEach(want);
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                const el = entry.target as HTMLElement;
                el.dataset.vis = entry.isIntersecting ? '1' : '0';
                if (entry.isIntersecting) want(el);
            }
        }, { rootMargin: '200px' });
        thumbObserver = observer;
        tiles.forEach(el => observer.observe(el));
    },

    // ==================== KEEPING UP ====================

    /**
     * Called whenever the research's state was redrawn (polls): remember its
     * material capabilities, redraw what depends on the gates and the
     * bridge, and ask again once the bridge runs.
     */
    materialsBridgeChanged(): void {
        const link = this.researchSyncLink();
        if (!link) return;
        const live = this.researchStatusOf(link.link.id)?.features;
        if (live) rememberMaterialFeatures(link.link.id, live);
        const ctx = this.materialsContext();
        const key = ctx ? `${ctx.caps.list}|${ctx.caps.assign}|${ctx.caps.bridgeUp}` : '';
        const changed = key !== lastBridgeKey;
        if (ctx?.caps.list && ctx.caps.bridgeUp) {
            void this.refreshAllMaterials();
            if (changed && this.currentId && document.getElementById('person-modal')?.classList.contains('active')) {
                void this.refreshPersonMaterials(this.currentId);
            }
        }
        // What the research can do may be known only now.
        if (changed) this.mediaListFactsChanged();
        this.refreshMaterialsWindow();
        if (changed) {
            lastBridgeKey = key;
            const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
            // The whole section's visibility (attachments back when materials go away).
            if (person && document.getElementById('person-modal')?.classList.contains('active')) this.applyAdvancedFieldVisibility(person);
        }
        this.refreshMaterialsCounts();
        // The research's pictures in or out of an open portrait picker, its sentence;
        // "Portrait from a photo…" of the open person dialog.
        this.renderPortraitPicker();
        if (this.currentId && document.getElementById('person-modal')?.classList.contains('active')) this.updatePortraitOffer();
        this.personPagePortraitOfferChanged();
    },

    /** The cards' "Materials N": recomputed; the tree redrawn only when what it shows changed. */
    refreshMaterialsCounts(): void {
        const ctx = this.materialsContext();
        const on = !!ctx?.caps.list;
        const list = on && ctx ? cachedMaterialList(ctx.treeId) : null;
        providerState = { on, count: on ? materialCounter(list) : null };
        const signature = on && ctx ? `${ctx.treeId}|${list?.fetchedAt ?? 0}|${list?.files.length ?? 0}` : '';
        if (signature !== drawnSignature) {
            const had = drawnSignature !== '' || on;
            drawnSignature = signature;
            if (had && DataManager.getCurrentTreeId()) TreeRenderer.render();
        }
    },

    /**
     * A commit or an undo: when the tree's attachments changed (deleted with a
     * hidden file, brought back by Undo, added or removed anywhere), the open
     * Materials window, the person's section and the viewer follow at once.
     */
    materialsTreeChanged(): void {
        this.refreshMaterialsWindow();
        // An undone portrait saved from the open dialog leaves its preview too (spec 178 §13).
        this.personModalPhotoFollows();
        this.personModalTreeChanged();
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        if (person && document.getElementById('person-modal')?.classList.contains('active')
            && personAttachmentIds(person) !== sectionAttachments) {
            this.renderAttachmentsList();
            this.renderMaterialsSection();
        }
        this.materialViewerTreeChanged();
    },

    /** The remembered list changed (an answer, a save): redraw the section and the counts. */
    materialsListChanged(treeId: string): void {
        const ctx = this.materialsContext();
        if (!ctx || ctx.treeId !== treeId) return;
        // First: the open Materials window may be on an automatic list.
        this.mediaListFactsChanged();
        if (document.getElementById('person-modal')?.classList.contains('active')) this.renderMaterialsSection();
        this.refreshMaterialsWindow();
        this.refreshMaterialsCounts();
        this.materialViewerListChanged();
    },

    /** Put what was just saved into the remembered list (before the research's own answer comes). */
    async materialsSaved(personId: PersonId, files: { id: string; name: string; sha: string; mime: string; bytes: number; note: string }[]): Promise<void> {
        const ctx = this.materialsContext();
        const person = DataManager.getPerson(personId);
        const refn = researchPersonRef(person?.refn);
        if (!ctx?.caps.list || !refn) return;
        if (files.length === 0) {
            void this.refreshPersonMaterials(personId);
            return;
        }
        const at = new Date().toISOString();
        const records: MaterialFile[] = files.map(f => ({
            id: f.id, name: f.name, sha: f.sha, mime: f.mime, bytes: f.bytes, at, from: 'app',
            persons: [refn], ...(f.note ? { notes: [{ at, by: 'user', text: f.note }] } : {}),
        }));
        await mergeIntoCache(ctx.treeId, records);
        void this.refreshPersonMaterials(personId);
    },

    initMaterials(): void {
        setMaterialsCountProvider((p: Person) => (providerState.on && providerState.count ? providerState.count(materialPerson(DataManager.getData(), p)) : null));
        window.addEventListener(MATERIALS_EVENT, (e) => {
            const treeId = (e as CustomEvent<{ treeId?: string }>).detail?.treeId;
            if (treeId) this.materialsListChanged(treeId);
        });
        const prime = () => {
            const ctx = this.materialsContext();
            if (ctx) void primeMaterials(ctx.treeId).then(() => { this.mediaListFactsChanged(); this.refreshMaterialsCounts(); });
            else this.refreshMaterialsCounts();
        };
        window.addEventListener('strom:tree-switched', prime);
        prime();
        // The tree's files coming after the tree (spec 116 §5): what shows them follows once a frame.
        let queued = false;
        const follow = () => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => {
                queued = false;
                resetItemRows();
                this.materialsTreeChanged();
            });
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, follow);
        window.addEventListener(IMAGES_STATE_EVENT, follow);
        // The sources' crops the same way (their chips, lists, viewer and editor).
        this.sourceImagesListen();
    },
});
