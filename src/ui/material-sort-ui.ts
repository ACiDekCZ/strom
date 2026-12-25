/**
 * Sort with the agent (spec 102 §13): the dialog that sends files to the
 * research's agent, the sorting's progress, and the agent's proposal.
 *
 * The agent uses the subscription or credit and what it opens goes to the
 * model provider: a sorting is sent ONLY by an explicit click on "Sort with
 * the agent" in the dialog (or Ctrl/⌘+Enter there), after its sentences say
 * so. Nothing starts one by itself — not a finished batch, not a reload, not
 * coming back to the window. A remembered sorting is only asked about (GET).
 *
 * The proposal writes nothing until accepted (O2): the tree's files with the
 * tree in one undo step, material outside the tree through the bridge. What
 * a person set (title, date, kind) stays unless the proposal is used on purpose.
 */

import { setImageSource } from '../image-src.js';
import { DataManager } from '../data.js';
import { allMedia } from '../media.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { Attachment, MaterialKind, MediaPlace, PersonId } from '../types.js';
import {
    MaterialFile, MaterialItem, MaterialError, SortJob, SortLink, SORT_MAX_FILES, SORT_MAX_TEXT, type EditRequest,
    startMaterialSort, fetchMaterialSort, cancelMaterialSort, fetchMaterialSortRun, cancelMaterialSortRun, fetchMaterial, cachedMaterialList,
    decideMaterialSort, matRegionsAuto, forgetSortDecided, materialDate, materialDateForInput, materialDateFromInput, type SortDecision, type SortWhat,
    type SortRunState,
    type SaveItem, type SaveResult, saveItemSays,
    fileExt, mergeIntoCache, materialErrorText, materialKindLabel, isPortraitCandidate, materialType, researchPersonsOf,
} from '../materials.js';
import { overviewItems, nameWithoutYears } from '../materials-overview.js';
import { materialThumbs } from '../material-thumbs.js';
import { setTileState, standInState } from './image-slot.js';
import {
    sortNeedy, sortable, sortRows, sortRowProposes, sortWrite, sortTreeIndex, sortChip, parseSortRevert, sortUnrelatedHideable,
    sortNext, sortFramesNeedy, sortLeftMap, sortCopyOf, sortStripState, sortRunBatches, sortProposalCounts, sortLeftIds, sortLeftDecided, sortBackRow,
    sortJobsMerged, sortRunView, sortRunAdvance, sortRunEnded, sortRunCancelled, sortRunRest, sortFinishedSorts, sortRunContinued, type SortRunView,
    sortAcceptSum, sortMaybeNames, sortDropRegion, sortDroppedAny, sortRegionsRows, sortRowFramesOnly,
    sortJobPlain, sortLinkKey, sortRegionSummary, sortRevertItem, sortRevertOf, sortRowRefused, sortWriteWhole, type SortDropped,
    sortJobWithout, sortRememberedWithout, noSortMarked, noSortWrites, noSortCarry,
    type SortNext, type SortNextOpts, type SortRow, type SortChoice, type SortChip, type SortRevert, type SortWrite, type SortCounts, type SortStripState,
} from '../material-sort.js';
import { rememberWhoMaybe } from '../photo-who.js';
import { sortDialogOptions, sortDialogView, sortHasPhoto, sortScopeFiles, sortScopePlan, SORT_MANY_BATCHES, type SortScope } from '../material-sort-dialog.js';
import { houseLabel, houseTitle } from '../houses.js';
import { factTagLabel } from '../story-sources.js';
import { researchFactWords } from './device-progress-ui.js';
import { researchPersonRef, sortAsksCost } from '../research-link.js';
import { PersonPicker } from '../person-picker.js';
import { researchAutoState, patchResearchAutoState, type ResearchSortRemembered, type ResearchAutoState, type ResearchSortLeft } from '../research-device.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { materialDialog, button, type MaterialDialog } from './material-actions-ui.js';
import { treeRecords, materialsWindowOpen } from './materials-window.js';
import type { MaterialsContext } from './materials-ui.js';
import { sortWords, type SortWords } from './sort-words.js';
import { sortHeadThumb, sortPhotoThumb, sortRowBig, sortZoom, regionOff, type SortZoom } from './material-sort-photo-ui.js';
import { materialPhotoSrc } from './material-viewer-ui.js';
import { regionsFindLive } from './photo-regions-find-ui.js';
import { uiModule } from './module.js';
import { runBusy } from './busy.js';
import { canEditPortrait } from './portrait-actions-ui.js';

/** Asking about a sorting at work: every 2 s, 10 s while the page is hidden, 15 s while the bridge is down (spec 102 §13). */
const POLL_MS = 2_000;
const POLL_HIDDEN_MS = 10_000;
const POLL_DOWN_MS = 15_000;
const PREVIEWS = 6;
/** With the choice of what the agent does (199). */
const PREVIEWS_WHAT = 7;
const TOAST_MS = 8000;

/** Whether sorting is offered: on, offered but off (not running), only said (an older research), or not at all. */
export type SortGate = 'on' | 'offRun' | 'older' | null;

/** What a strip or a selection would send. */
export interface SortTarget {
    items: MaterialItem[];
    /** The batch's name (the dialog's "from the batch …"). */
    batch: string | null;
    /** Every file without a title or a person (the window's whole view), closed with its ×. */
    whole?: boolean;
    /** The files selected by hand: sent as selected, finished ones too. */
    selection?: boolean;
    /**
     * What is left of a run (Try again, Continue; spec 102 §3): the files of
     * its batches that did not run, sent as the run sent them; the new
     * batches join the proposal still open.
     */
    rest?: boolean;
    /** What was said about the files before (the dialog starts with it). */
    text?: string;
    /** What the agent does (199): Try again and Continue exactly as the run was asked, Process more as the last one. */
    what?: readonly SortWhat[];
}

/**
 * The one strip of sorting over the Materials window (spec 102 §1): its
 * state, its markup, and the files its actions take.
 */
export interface SortStripView {
    /** A–F, a sorting ended without a proposal, a batch of a run that did not run, a run stopped elsewhere (spec 102 §3). */
    state: SortStripState | 'ended' | 'error' | 'stopped' | null;
    html: string;
    /** The strip's modifier: '' (at work, waiting), is-done (E, F), is-off (not running, read-only, older), is-error (failed). */
    mod: '' | 'is-done' | 'is-off' | 'is-error';
    /** What Sort with the agent… / Sort the next… sends (the dialog decides). */
    next: MaterialItem[];
    /** What Go through by hand opens: A the files to sort, E the ones the agent left unassigned. */
    review: MaterialItem[];
}

/** Proposal closed and nothing left (F): said this long, then the strip goes (spec 102 §1). */
const ALL_SORTED_MS = 4000;
let allSortedTimer: ReturnType<typeof setTimeout> | null = null;

/** The sorting as this research can take it accepted: without `material.save.regions` as before the frames (199). */
function jobFor(caps: MaterialsContext['caps'] | undefined, job: SortJob): SortJob {
    return caps?.saveRegions ? job : sortJobPlain(job);
}

/** A chip for counting only (the counts never show a chip). */
const countChip = (link: SortLink): SortChip => ({ link, place: null, person: null, kind: 'person', label: '' });

/** The open proposal's redraw with the files as remembered now (a file hidden or restored meanwhile). */
let proposalRedraw: (() => void) | null = null;

/**
 * The sorting asked about now (one per page: the active tree's), by its key
 * (sortKey). A run of batches (spec 102 §3): `run` as the research said it
 * last, `jobs` the finished batches' sortings (read once each), `job` their
 * proposals merged into one.
 */
let watch: {
    treeId: string; id: string; timer: ReturnType<typeof setTimeout> | null; job: SortJob | null; busy: boolean;
    run?: SortRunState | null; jobs?: Map<string, SortJob>;
    /** Waiting for the bridge to come up (asked at once when it does). */
    down?: boolean;
    /** The proposal's earlier sortings (Try again, Continue: spec 102 §3), read once each; null: the research no longer has it. */
    earlier?: Map<string, SortJob | null>;
    /** Why a run's batch did not run (its sorting's reason), read once each. */
    reasons?: Map<string, string>;
} | null = null;

/**
 * The finished sortings a proposal had before Try again or Continue (spec
 * 102 §3), read once each; `missing`: one could not be read now (asked again
 * with the next answer).
 */
async function earlierJobs(w: NonNullable<typeof watch>, base: string, ids: readonly string[] | undefined): Promise<{ jobs: SortJob[]; missing: boolean }> {
    if (!ids?.length) return { jobs: [], missing: false };
    const got = (w.earlier ??= new Map());
    let missing = false;
    for (const id of ids) {
        if (got.has(id)) continue;
        const one = await fetchMaterialSort(base, id);
        if (watch !== w) return { jobs: [], missing: true };
        if (one.ok) got.set(id, one.value);
        else if (one.error.status === 404) got.set(id, null);
        else missing = true;
    }
    return { jobs: ids.map(id => got.get(id)).filter((j): j is SortJob => !!j), missing };
}

/** The open proposal takes in what a run's batch just finished brought (spec 102 §3), and redraws its run line. */
let proposalRun: ((job: SortJob) => void) | null = null;

/** The key a sorting is watched by: its run (spec 102 §3), else its sorting. */
function sortKey(r: Pick<ResearchSortRemembered, 'id' | 'run'>): string {
    return r.run?.id ?? r.id;
}

/** What is known now of the remembered sorting (a run's batches merged), null before the first answer. */
function watchedJob(r: ResearchSortRemembered | null): SortJob | null {
    const job = r && watch?.id === sortKey(r) ? watch.job : null;
    // Files deleted for good meanwhile (spec 102 §12): their proposals are not shown.
    return job && r?.gone?.length ? sortJobWithout(job, r.gone) : job;
}

/** Where the remembered run is (spec 102 §3): as the research said it last, else as remembered. */
function runViewOf(r: ResearchSortRemembered | null): SortRunView | null {
    if (!r?.run?.id) return null;
    return sortRunView(r.run, watch?.id === r.run.id ? watch.run ?? null : null);
}

/**
 * A run's progress bar (spec 102 §3): one for the whole run, its ticks where
 * one batch ends and the next starts. Without the research's word on the
 * files judged in the batch at work: a progress without a number.
 */
function runBarHtml(v: SortRunView, label: string): string {
    if (v.running && !v.starting && v.batchDone === undefined) {
        return `<span class="mw-sort-bar is-run is-indeterminate" role="progressbar" aria-label="${esc(label)}"><span></span></span>`;
    }
    const pct = v.files ? Math.round((v.filesDone / v.files) * 1000) / 10 : 0;
    const ticks = v.marks.map(m => `<i style="left: ${m}%"></i>`).join('');
    return `<span class="mw-sort-bar is-run" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${v.files}" aria-valuenow="${v.filesDone}"><span style="width: ${pct}%"></span>${ticks}</span>`;
}

/** The strip's line of a run at work (spec 102 §3): which batch, how far in it, or that it waits. */
function runLabel(v: SortRunView, s: SortWords): string {
    if (v.waiting) return s.runWaiting(v.batch, v.batches);
    if (v.starting) return s.runStarting(v.batch, v.batches);
    return v.batchDone !== undefined ? s.runBatch(v.batch, v.batches, v.batchDone, v.batchFiles) : s.runBatchFiles(v.batch, v.batches, v.batchFiles);
}

/**
 * Why a run's next batch waits (spec 102 §3, the research's `waiting`): the
 * app's readings, the readers' limit or another word of theirs, and when it
 * starts by itself.
 */
function runWaitText(w: { why: string; retry?: number }, s: SortWords): string {
    const why = w.why === 'read.app' ? s.waitApp : w.why === 'limit' ? s.errLimit : w.why === 'archive' ? s.errNone : s.errNotReady(w.why);
    if (!w.retry) return why;
    const min = Math.max(1, Math.ceil(w.retry / 60));
    return `${why} ${min >= 90 ? s.waitRetry(Math.round(min / 60), true) : s.waitRetry(min, false)}`;
}

/** Why a batch of a run did not run, in words (spec 102 §3): the readers' limit, else the agent did not finish it. */
function runErrorText(code: string, s: SortWords): string {
    return code === 'limit' ? s.errLimit : s.batchErr;
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

/** The previews' size: the Materials window's tiles' (one cache and one queue for both). */
const PREVIEW_PX = 256;

/**
 * A preview as the Materials window's tile draws it: a tree's image from the
 * app's own storage; a research's image or PDF from the shared preview queue
 * (the research's cache, else asked of the research or made here, also for a
 * file whose tile was never drawn); else the file's extension in letters.
 */
export function previewEl(mc: Pick<MaterialsContext, 'treeId' | 'base' | 'caps'>, item: MaterialItem | null, cls: string): HTMLElement {
    const box = h('span', cls);
    box.setAttribute('aria-hidden', 'true');
    const name = item?.name ?? '';
    box.textContent = (fileExt(name) || '?').slice(0, 4).toUpperCase();
    const show = (src: string): void => {
        const img = h('img');
        img.alt = '';
        setImageSource(img, src);
        box.replaceChildren(img);
    };
    const att = item?.attachment;
    // The previews are small (56 px and less): the struck-through picture alone when one did not come (spec 116 §5).
    const tilePx = cls === 'msp-thumb' ? 64 : 56;
    const waits = standInState(att?.dataUrl);
    if (waits === 'loading' || waits === 'failed') {
        setTileState(box, waits, waits === 'failed' ? 0 : tilePx);
        return box;
    }
    if (att && !att.originalOnly && att.mimeType.startsWith('image/') && att.dataUrl) {
        show(att.dataUrl);
        return box;
    }
    const sha = item ? item.file?.sha ?? att?.original?.sha256 ?? null : null;
    if (!item || !sha || item.origin === 'tree' || !['image', 'pdf'].includes(materialType(item.mime, item.name))) return box;
    const queue = materialThumbs();
    const ready = queue.urlOf(sha, PREVIEW_PX);
    if (ready) {
        show(ready);
        return box;
    }
    if (queue.isBroken(sha, PREVIEW_PX)) {
        setTileState(box, 'failed', 0);
        return box;
    }
    queue.setEnv({ treeId: mc.treeId, base: mc.base, thumb: mc.caps.thumb, thumbKinds: !!mc.caps.thumbKinds, bridgeUp: mc.caps.bridgeUp });
    queue.want({ sha, px: PREVIEW_PX, mime: item.mime, name: item.file?.name ?? item.name, bytes: item.bytes },
        url => {
            if (url) {
                show(url);
                box.removeAttribute('data-img-state');
            } else setTileState(box, queue.isBroken(sha, PREVIEW_PX) ? 'failed' : 'none', 0);
        },
        () => box.isConnected,
        () => setTileState(box, 'loading', tilePx));
    return box;
}

function personName(id: PersonId): string {
    const p = DataManager.getPerson(id);
    return p ? `${p.firstName} ${p.lastName}`.trim() : '';
}

function sortErrorText(err: MaterialError, agent: boolean, s: SortWords): string {
    switch (err.code) {
        case 'sort.none': return s.errNone;
        case 'sort.limit': return s.errLimit;
        case 'sort.queue': return s.errQueue;
        case 'sort.not-ready': {
            const why = typeof err.params?.why === 'string' ? err.params.why : '';
            return s.errNotReady(why.slice(0, 200));
        }
    }
    return materialErrorText(err, agent);
}

/** The sorting is still at work (queued or working). */
function running(job: SortJob | null): boolean {
    return !job || job.state === 'queued' || job.state === 'working';
}

/** The sorting left a proposal (done, or cancelled after some proposals and kept). */
function hasProposal(job: SortJob | null): boolean {
    return !!job && (job.state === 'done' || (job.state === 'cancelled' && job.proposals.length > 0));
}

/** A sorting's cancel asked and not answered yet (one request however often clicked). */
let cancelAsking = false;

/** Trees whose Don't sort of this browser is being carried into the research (1216; one carrying at a time). */
const noSortCarrying = new Set<string>();

export const materialSortMethods = uiModule({
    // ==================== GATES ====================

    /**
     * Sort with the agent here (spec 102 §13, Q3): a research with its agent
     * (never the Strom archive nor a research waiting for its agent), on a
     * computer, listing materials. Without `material.sort`: only said (older);
     * the bridge down: offered, off.
     */
    materialSortGate(): SortGate {
        const mc = this.materialsContext();
        if (!mc || !mc.agent || !mc.caps.list) return null;
        if (!mc.caps.sort) return 'older';
        return mc.caps.bridgeUp ? 'on' : 'offRun';
    },

    /**
     * The research is told what to do with the files (199): details, frames of people and houses, or both. Both
     * features are needed: frames proposed without `material.save.regions` could not be accepted with the details.
     */
    materialSortWhatOn(mc?: Pick<MaterialsContext, 'caps'> | null): boolean {
        const caps = (mc === undefined ? this.materialsContext() : mc)?.caps;
        return !!caps?.sortWhat && !!caps.saveRegions;
    },

    /** A house of the research (A…) in words: as the tree writes it, else as the research's list has it; null: not known here. */
    materialSortHouse(ref: string): string | null {
        const row = this.houseResearchRowById(ref);
        const ofFile = () => cachedMaterialList(this.materialsContext()?.treeId ?? '')?.files.flatMap(f => f.houses ?? []).find(x => x.id === ref)?.key;
        const key = row?.key ?? ofFile();
        const house = key ? this.treeHouseOf(key) : null;
        return house ? houseTitle(house) : row ? `${row.place.name} ${houseLabel(row.house)}`.trim() : null;
    },

    /** An event a proposal names by the research's record (E…) or a tag without words of the sorting's own, in words. */
    materialSortEvent(event: string, owner: string): string {
        const words = researchFactWords(DataManager.getData(), owner.startsWith('F') ? { family: owner } : { person: owner }, event);
        return words?.label ?? factTagLabel(event, strings) ?? strings.gedcomNotes.genericEvent;
    },

    /** Someone or something of the research (P…, F…, S…) the tree does not have, in words: a person by the name the research said. */
    materialSortUnknown(ref: string): string {
        const s = this.materialSortWords();
        if (ref.startsWith('F')) return s.unknownFamily;
        if (ref.startsWith('S')) return s.unknownSource;
        const name = nameWithoutYears(cachedMaterialList(this.materialsContext()?.treeId ?? '')?.people[ref] ?? '');
        return name && name !== ref ? s.unknownRef(name) : s.unknownPerson;
    },

    /** The words of the sorting for the active tree's research (199). */
    materialSortWords(): SortWords {
        return sortWords(this.materialSortWhatOn());
    },

    /**
     * Files deleted for good (spec 102 §9, §12): they leave the remembered
     * sorting — its batches waiting, its proposal and what was decided here.
     */
    materialSortDropFiles(gone: readonly string[]): void {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r || !gone.length) return;
        const next = sortRememberedWithout(r, gone);
        if (next) patchResearchAutoState(mc.treeId, { materialSort: next });
    },

    /** The sorting remembered for the active tree (null: none). */
    materialSortRemembered(): ResearchSortRemembered | null {
        const mc = this.materialsContext();
        return mc ? researchAutoState(mc.treeId).materialSort ?? null : null;
    },

    /** A sorting is at work now (a new one waits until it ends). */
    materialSortBusy(): boolean {
        const r = this.materialSortRemembered();
        if (!r || r.ended) return false;
        // A run that ended (a batch did not run, stopped, cancelled here): nothing at work.
        if (r.run?.error || r.run?.stopped || r.run?.cancelled) return false;
        return watch?.id === sortKey(r) ? running(watch.job) : true;
    },

    /**
     * The sorting on the research menu's Materials row (spec 102 §1): 'run'
     * while the agent works and nothing waits (B, a green dot), 'ready' while
     * proposals wait (C, D: the waiting dot); none once the proposal is
     * closed. Asking about a remembered sorting starts here too (GET only).
     */
    materialSortMenuMark(): 'run' | 'ready' | null {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r || r.ended || !this.materialSortGate()) return null;
        this.materialSortWatch();
        const job = watchedJob(r);
        const pending = job ? this.materialSortCounts(mc.treeId, r, job).open : 0;
        if (pending > 0) return 'ready';
        return running(job) ? 'run' : null;
    },

    /** A proposal's rows counted as the proposal window shows them (spec 102 §1, §5). */
    materialSortCounts(treeId: string, r: ResearchSortRemembered, job: SortJob): SortCounts {
        const byId = this.materialSortItemMap(treeId);
        return sortProposalCounts(sortRows(job, id => byId.get(id) ?? null, countChip), r.decided);
    },

    /**
     * Close the proposal (spec 102 §6): what is waiting is not written, the
     * files the agent left unassigned are remembered as such (not sent
     * again), the strip says what was done. Accepted rows stay; the app's
     * Undo still undoes them, the proposal window does not come back.
     */
    materialSortForget(): void {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r) return;
        const job = watchedJob(r);
        const patch: Partial<ResearchAutoState> = { materialSort: undefined };
        if (job && hasProposal(job)) {
            const byId = this.materialSortItemMap(mc.treeId);
            const rows = sortRows(job, id => byId.get(id) ?? null, countChip);
            const c = sortProposalCounts(rows, r.decided);
            const at = new Date().toISOString();
            const left: Record<string, ResearchSortLeft> = { ...(researchAutoState(mc.treeId).sortLeft ?? {}) };
            // Asked for frames only (199): nothing is said about where the files belong.
            if (!r.what || r.what.includes('data')) for (const x of sortLeftIds(rows, job.unproposed, r.decided)) left[x.id] = { at, ...(x.why ? { why: x.why } : {}) };
            if (Object.keys(left).length) patch.sortLeft = left;
            patch.sortClosed = { at, handled: c.accepted + c.rejected, unassigned: c.unassigned, files: c.files, batches: r.run?.batches.length ?? 1 };
        }
        patchResearchAutoState(mc.treeId, patch);
        this.materialSortStop();
        this.refreshMaterialsWindow();
    },

    /**
     * "Close the proposal…" before all of it is handled (spec 102 §6): asked
     * first; Keep (or Esc) leaves it as it is (`keep`: what comes back then).
     */
    materialSortCloseAsk(keep?: () => void): void {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r) return;
        const s = this.materialSortWords();
        const job = watchedJob(r);
        const n = job ? this.materialSortCounts(mc.treeId, r, job).open : 0;
        let closing = false;
        const dialog = materialDialog({ title: s.closeAsk, modifier: 'sortclose', onClose: () => { if (!closing) keep?.(); } });
        dialog.body.appendChild(h('p', 'mdlg-text', s.closeText(n)));
        const stay = button(s.closeKeep, 'msp-close-keep', () => dialog.close());
        dialog.foot.append(stay, button(s.closeGo, 'is-primary msp-close-go', () => {
            closing = true;
            dialog.close();
            this.materialSortForget();
        }));
        stay.focus();
    },

    /**
     * What the agent left unassigned and which files are copies of an older
     * one (spec 102 §4.2, §4.4), over every file known here: as the research
     * says it behind its gates (`material.left`, `material.sameAs`), else as
     * this app remembers it (closed proposals) and by the files' hashes.
     */
    materialSortMarks(all: readonly MaterialItem[]): { left: Map<string, { why?: string; said?: string }>; copyOf: Map<string, string> } {
        const mc = this.materialsContext();
        const app = mc ? researchAutoState(mc.treeId).sortLeft ?? {} : {};
        return {
            left: sortLeftMap(all, { research: !!mc?.caps.left, app }),
            copyOf: sortCopyOf(all, !!mc?.caps.sameAs),
        };
    },

    /**
     * What the next sorting sends (spec 102 §4): `items` the files it may take
     * (the whole archive, a batch's, the selected ones), `all` every file known
     * (copies and what the agent left are found over them), `alsoLeft` files a
     * proposal still open leaves unassigned.
     */
    materialSortNext(items: readonly MaterialItem[], opts: { scope?: SortNextOpts['scope']; withText?: boolean; all?: readonly MaterialItem[]; alsoLeft?: readonly string[]; frames?: SortNextOpts['frames'] } = {}): SortNext {
        const mc = this.materialsContext();
        const marks = this.materialSortMarks(opts.all ?? items);
        for (const id of opts.alsoLeft ?? []) if (!marks.left.has(id)) marks.left.set(id, {});
        return sortNext(items, {
            scope: opts.scope ?? 'all', left: marks.left, copyOf: marks.copyOf, sourceOf: !!mc?.caps.sourceOf,
            ...(opts.withText ? { withText: true } : {}),
            ...(opts.frames ? { frames: opts.frames } : {}),
        });
    },

    /** The items the window shows (the research's list with the tree's files), by the research's I…. */
    materialSortItemMap(treeId: string): Map<string, MaterialItem> {
        const items = overviewItems(cachedMaterialList(treeId), treeRecords(true), { unsentOff: this.materialsUnsentOff() });
        const marked = this.materialNoSortOf(treeId);
        const out = new Map<string, MaterialItem>();
        for (const i of items) {
            if (!i.file?.id || out.has(i.file.id)) continue;
            if (marked(i.file)) i.noSort = true;
            out.set(i.file.id, i);
        }
        return out;
    },

    /**
     * Whether a file of the research is marked Don't sort (1216): by the research with `material.noSort` (and the
     * marks of this browser it has not taken over yet), else by this browser's memory.
     */
    materialNoSortOf(treeId: string): (file: Pick<MaterialFile, 'id' | 'noSort'>) => boolean {
        const local = researchAutoState(treeId).noSort ?? {};
        const research = !!this.materialsContext()?.caps.noSort;
        return file => noSortMarked(file, local, research);
    },

    /**
     * Don't sort / Sort again (1216): the files are settled for sorting (not sent to the agent unless selected,
     * not counted as unsorted), or no longer. A research with `material.noSort` keeps it (its edit, on every
     * device; a refusal is said as an edit's, nothing changes here); else only this browser, with the tree's research
     * state: it stays through a send and a load of the tree. The action stays in the app or goes through the
     * bridge (no mark). True: done.
     */
    async materialSetNoSort(items: readonly MaterialItem[], on: boolean): Promise<boolean> {
        const mc = this.materialsContext();
        const files = items.filter(i => sortable(i));
        if (!mc || !files.length) return false;
        const ids = files.map(i => i.file!.id);
        const kept = { ...(researchAutoState(mc.treeId).noSort ?? {}) };
        if (mc.caps.noSort) {
            if (!mc.base) return false;
            for (const part of noSortWrites(ids)) {
                const res = await this.writeMaterialEdit(mc, { ids: part, noSort: on });
                if (!res.ok) {
                    // Parts written before stay written (their files show it); the rest again with Try again.
                    this.materialErrorToast(mc, res.error, () => void this.materialSetNoSort(items, on));
                    this.refreshMaterialsWindow();
                    return false;
                }
                for (const i of files) if (part.includes(i.file!.id)) {
                    if (on) i.file!.noSort = true; else delete i.file!.noSort;
                }
            }
            // The research has it now: this browser's own marks of these files go.
            for (const id of ids) delete kept[id];
        } else {
            const at = new Date().toISOString();
            for (const id of ids) {
                // The newest at the end (the oldest go first over the limit).
                delete kept[id];
                if (on) kept[id] = at;
            }
        }
        patchResearchAutoState(mc.treeId, { noSort: Object.keys(kept).length ? kept : undefined });
        for (const i of files) if (on) i.noSort = true; else delete i.noSort;
        const s = this.materialSortWords();
        this.showToast(on ? s.noSortDone(files.length) : s.sortAgainDone(files.length), TOAST_MS, { closable: true, kind: 'materials' });
        this.refreshMaterialsWindow();
        return true;
    },

    /**
     * This browser's Don't sort carried into the research once (1216): with `material.noSort`, over the research's
     * whole list just read (`files`), the marked files it has without the mark are written in one edit; the memory
     * goes when that is done, and stays for the next list after a failure (said nowhere: the marks still count here).
     */
    async materialNoSortCarry(treeId: string, files: readonly MaterialFile[]): Promise<void> {
        const mc = this.materialsContext();
        if (!mc || mc.treeId !== treeId || !mc.caps.noSort || !mc.caps.bridgeUp || !mc.base || noSortCarrying.has(treeId)) return;
        const plan = noSortCarry(researchAutoState(treeId).noSort, files);
        if (!plan.keys.length) return;
        noSortCarrying.add(treeId);
        try {
            for (const part of plan.send) {
                const res = await this.writeMaterialEdit(mc, { ids: part, noSort: true });
                if (!res.ok) return;
            }
            const kept = { ...(researchAutoState(treeId).noSort ?? {}) };
            for (const id of plan.keys) delete kept[id];
            patchResearchAutoState(treeId, { noSort: Object.keys(kept).length ? kept : undefined });
        } finally {
            noSortCarrying.delete(treeId);
        }
        this.refreshMaterialsWindow();
    },

    // ==================== THE DIALOG (13d) ====================

    /**
     * What is sent and what it means, before anything is sent. Only the
     * dialog's own button (or Ctrl/⌘+Enter in it) sends the sorting.
     */
    openSortDialog(target: SortTarget): void {
        const mc = this.materialsContext();
        if (!mc || this.materialSortGate() !== 'on' || this.materialSortBusy()) return;
        const s = this.materialSortWords();
        // The research keeps a run of batches (material.sortRun); an older one takes one batch, the rest is for the next.
        const runs = !!mc.caps.sortRun;
        // The research's sort.confirm `no` (spec 102 U8, set by a person in its terminal): the cost is not said each
        // time; the sorting still goes only with the button, its AI badge and the count of files.
        const asks = sortAsksCost(this.researchStatusOf(mc.researchId));
        const all = [...this.materialSortItemMap(mc.treeId).values()];
        // The scopes (spec 102 §2): the one it came from first; every file without a title or a person always.
        // What is left of a run (Try again, Continue): only that, it goes on with the proposal still open.
        const base: SortScope = target.rest ? 'rest' : target.selection ? 'selection' : target.batch ? 'batch' : 'all';
        // What the agent does (199): details, frames, or both. The research's setting, unless it goes on with a sorting.
        const whatOn = this.materialSortWhatOn(mc);
        const setting = this.researchStatusOf(mc.researchId)?.regions?.auto === true;
        const came = new Set<SortWhat>(target.what?.length ? target.what : setting ? ['data', 'regions'] : ['data']);
        let chosen = new Set(came);
        const optionsOf = (scope: SortScope) => sortDialogOptions(chosen, sortHasPhoto(sortScopeFiles(scope, target.items, all)));
        const plans = new Map<string, SortNext>();
        const planOf = (scope: SortScope, withText: boolean): SortNext => {
            const what = whatOn ? optionsOf(scope).what : ['data' as const];
            const key = `${scope}:${withText}:${what.join('+')}`;
            const known = plans.get(key);
            if (known) return known;
            const asked = whatOn ? sortScopePlan(scope, what, target.items, all) : null;
            const from = scope === 'rest' ? sortNeedy(target.items) : scope === 'selection' || scope === 'batch' ? target.items : all;
            // A batch's files come with the target: over them as over everything. What is left of a run goes as it went.
            let plan = asked ? this.materialSortNext(asked.items, { scope: asked.scope, all, withText, ...(asked.frames ? { frames: asked.frames } : {}) })
                : this.materialSortNext(from, { scope: scope === 'selection' || scope === 'rest' ? 'selection' : 'all', all, withText });
            if (!runs || scope === 'first') {
                const first = plan.batches.slice(0, 1);
                plan = { ...plan, batches: first, over: plan.send.length - (first[0]?.length ?? 0) };
            }
            plans.set(key, plan);
            return plan;
        };
        const filesOf = (p: SortNext) => p.batches.flat();
        // The research cuts a run 50 to a batch, in the order sent.
        const batchesOf = (p: SortNext) => sortRunBatches(filesOf(p).map(i => i.file!.id)).length;
        // The scope's count: what is sent and what is not (marked Don't sort too, 1216).
        const candidates = (p: SortNext) => p.send.length + p.skipped.copies.length + p.skipped.text.length + p.skipped.sources.length + p.skipped.left.length
            + p.skipped.noSort.length;
        // With the choice the dialog opens also over files that have everything (it says so); an older research: nothing to send.
        if (!whatOn && !filesOf(planOf(base, false)).length && !filesOf(planOf(base, true)).length) return;
        const scopes: SortScope[] = base === 'all' || base === 'rest' ? [base] : [base, 'all'];
        // Many batches: First 50 only, to try (§12).
        if (runs && scopes.includes('all') && batchesOf(planOf('all', false)) > SORT_MANY_BATCHES) scopes.splice(scopes.indexOf('all') + 1, 0, 'first');
        if (whatOn && base !== 'rest' && sortFramesNeedy(all).length) scopes.push('frames');
        const marks = this.materialSortMarks(all);
        const flagged = (i: MaterialItem) => marks.copyOf.has(i.file!.id) || (!!mc.caps.sourceOf && !!i.file!.uses?.of?.length);

        let scope: SortScope = base;
        let withText = false;
        let open = false;
        const dialog = materialDialog({ title: s.title(0), sub: ' ', modifier: 'sort' });
        dialog.box.classList.add('mdlg--sort');
        const title = dialog.box.querySelector<HTMLElement>('.mdlg-title')!;
        const sub = dialog.box.querySelector<HTMLElement>('.mdlg-sub')!;

        const set = h('fieldset', 'mdlg-radios mdlg-scopes');
        set.appendChild(h('legend', '', s.scopeLegend));
        const counts: (() => void)[] = [];
        for (const sc of scopes) {
            const off = planOf(sc, false);
            const nb = batchesOf(off);
            const label = h('label', 'mdlg-scope sel-opt');
            label.dataset.selForm = 'tile';
            label.dataset.scope = sc;
            const input = h('input');
            input.type = 'radio';
            input.name = 'mdlg-sort-scope';
            input.value = sc;
            input.checked = sc === scope;
            input.addEventListener('change', () => {
                if (!input.checked) return;
                // Photos without frames: frames only; back from it as the dialog came (199).
                if (sc === 'frames') chosen = new Set(['regions']);
                else if (scope === 'frames') chosen = new Set(came);
                scope = sc;
                draw();
            });
            const name = h('span', 'mdlg-scope-name', sc === 'all' ? s.scopeAll : sc === 'selection' ? s.scopeSel : sc === 'batch' ? s.scopeBatch(target.batch ?? '')
                : sc === 'rest' ? s.scopeRest : sc === 'frames' ? s.scopeFrames : s.scopeFirst);
            const subText = sc === 'first' ? s.scopeFirstSub : runs && nb > SORT_MANY_BATCHES ? s.scopeRun(nb) : '';
            if (subText) name.appendChild(h('span', 'mdlg-scope-sub', subText));
            const count = h('span', 'mdlg-scope-n');
            // Counted again when what the agent does changes (199).
            const drawCount = () => {
                const now = planOf(sc, false);
                const n = sc === 'frames' ? sortFramesNeedy(all).length : sc === 'first' ? filesOf(now).length : candidates(now);
                count.textContent = n.toLocaleString(getCurrentLanguage());
            };
            counts.push(drawCount);
            drawCount();
            label.append(input, name, count);
            set.appendChild(label);
        }
        dialog.body.appendChild(set);

        const strip = h('div', 'mdlg-sort-previews');
        const plan = h('p', 'mdlg-note mdlg-sort-note mdlg-sort-plan');
        const over = h('p', 'mdlg-note mdlg-sort-over');
        const big = h('p', 'mdlg-note mdlg-sort-note is-warn mdlg-sort-big');
        const warn = h('div', 'mdlg-warn mdlg-sort-warn');
        const left = h('div', 'mdlg-left');
        dialog.body.append(strip, plan, over, big, warn, left);

        // What the agent does (199): two options, the last one on stays on.
        const nothing = h('p', 'mdlg-text mdlg-sort-nothing', s.nothingToDo);
        const option = (id: SortWhat, name: string) => {
            const label = h('label', 'mdlg-check mdlg-sort-option');
            const input = h('input');
            input.type = 'checkbox';
            input.id = `mdlg-sort-${id}`;
            const hintEl = h('span', 'mdlg-check-hint');
            hintEl.id = `mdlg-sort-${id}-hint`;
            input.setAttribute('aria-describedby', hintEl.id);
            const words = h('span', 'mdlg-check-text');
            words.append(h('span', '', name), hintEl);
            label.append(input, words);
            // The locked one: a click changes nothing.
            input.addEventListener('click', e => { if (input.getAttribute('aria-disabled') === 'true') e.preventDefault(); });
            input.addEventListener('change', () => {
                chosen = new Set(optionsOf(scope).what);
                if (input.checked) chosen.add(id); else chosen.delete(id);
                draw();
            });
            const drawOption = (o: { on: boolean; locked: boolean; off?: boolean }, desc: string) => {
                input.checked = o.on;
                input.disabled = !!o.off;
                if (o.locked) input.setAttribute('aria-disabled', 'true'); else input.removeAttribute('aria-disabled');
                hintEl.replaceChildren(o.off ? s.noPhoto : desc);
                if (o.locked) hintEl.append(' ', h('b', '', s.whatLocked));
            };
            return { label, draw: drawOption };
        };
        const optData = option('data', s.whatData);
        const optRegions = option('regions', s.whatRegions);
        const onlyFrames = h('p', 'mdlg-note mdlg-sort-onlyframes');
        const same = h('label', 'mdlg-checkline mdlg-sort-same');
        const sameInput = h('input');
        sameInput.type = 'checkbox';
        same.append(sameInput, h('span', '', s.nextSame));
        if (whatOn) {
            strip.before(nothing);
            const whatSet = h('fieldset', 'mdlg-radios mdlg-sort-what');
            whatSet.append(h('legend', '', s.whatLegend), optData.label, optRegions.label, same, onlyFrames);
            dialog.body.appendChild(whatSet);
        }

        const field = h('label', 'mdlg-sort-know');
        const knowLabel = h('span', 'mdlg-sort-know-label', s.know);
        if (whatOn) knowLabel.append(' ', h('span', 'mdlg-sort-know-opt', s.knowOpt));
        field.appendChild(knowLabel);
        const area = h('textarea', 'mdlg-sort-text');
        area.maxLength = SORT_MAX_TEXT;
        area.rows = whatOn ? 1 : 3;
        area.placeholder = s.knowPh;
        area.id = 'mdlg-sort-text';
        area.value = (target.text ?? '').slice(0, SORT_MAX_TEXT);
        field.append(area);
        dialog.body.appendChild(field);
        if (!whatOn) {
            const hint = h('span', 'mdlg-check-hint', s.knowHint);
            hint.id = 'mdlg-sort-hint';
            area.setAttribute('aria-describedby', hint.id);
            field.append(hint);
            dialog.body.appendChild(h('p', 'mdlg-text', s.will));
            dialog.body.appendChild(h('p', 'mdlg-text', s.keep));
        }
        const note = h('p', `mdlg-note${whatOn ? '' : ' mdlg-sort-note'}`);
        const cost = h('span', 'mdlg-sort-cost');
        note.append(h('span', 'mdlg-sort-privacy', whatOn ? s.keep2 : s.privacy), document.createTextNode(' '), cost);
        dialog.body.appendChild(note);

        const go = button(s.go, 'is-primary mdlg-sort-go', () => void run());
        dialog.foot.append(button(strings.buttons.cancel, '', () => dialog.close()), go);
        dialog.box.addEventListener('keydown', e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (!go.disabled) go.click();
            }
        });

        // What is not sent (§2, §4): one sentence; Details says each reason with its action.
        const drawLeft = (p: SortNext, text: number) => {
            left.replaceChildren();
            const k = p.skipped;
            const total = k.copies.length + k.text.length + k.sources.length + k.left.length + k.noSort.length;
            left.hidden = !total && !text;
            if (total) {
                const head = h('div', 'mdlg-left-head');
                const sum = h('span', 'mdlg-left-sum');
                sum.appendChild(h('b', '', open ? s.leftHead(total) : `${s.leftHead(total)}:`));
                if (!open) sum.append(' ', s.leftShort(k.copies.length, k.text.length, k.sources.length, k.left.length, k.noSort.length));
                const toggle = h('button', 'link-button mdlg-left-toggle', open ? s.detailsHide : s.details);
                toggle.type = 'button';
                toggle.setAttribute('aria-expanded', String(open));
                toggle.setAttribute('aria-controls', 'mdlg-left-list');
                toggle.addEventListener('click', () => {
                    open = !open;
                    draw();
                    left.querySelector<HTMLElement>('.mdlg-left-toggle')?.focus();
                });
                head.append(sum, toggle);
                const list = h('div', 'mdlg-left-list');
                list.id = 'mdlg-left-list';
                list.hidden = !open;
                const files = (items: MaterialItem[]) => {
                    const names = items.slice(0, 5).map(i => i.name);
                    if (items.length > 5) names.push(s.more(items.length - 5));
                    list.appendChild(h('span', 'mdlg-left-files', names.join(' · ')));
                };
                const row = (text: string, act?: HTMLElement) => list.append(h('span', '', text), act ?? h('span'));
                const link = (label: string, cls: string, act: () => void) => {
                    const b = h('button', `link-button ${cls}`, label);
                    b.type = 'button';
                    b.addEventListener('click', act);
                    return b;
                };
                const readOnly = DataManager.isReadOnly();
                if (k.copies.length) {
                    // The copies hidden as duplicates; the dialog comes back after.
                    row(s.leftCopies(k.copies.length), readOnly ? undefined : link(s.hideCopies(k.copies.length), 'mdlg-left-hide',
                        () => { dialog.close(); this.materialAction('hide', k.copies, { where: 'window', hideReason: 'duplicate', back: () => this.openSortDialog(target) }); }));
                    files(k.copies);
                }
                if (k.text.length) { row(s.leftText(k.text.length)); files(k.text); }
                if (k.sources.length) row(s.leftSources(k.sources.length));
                if (k.left.length) {
                    row(s.leftLeft(k.left.length), materialsWindowOpen()
                        ? link(s.showLeft, 'mdlg-left-show', () => { dialog.close(); this.mwShowLeft(); }) : undefined);
                }
                // Marked Don't sort (1216): this browser's own choice, back with Sort again.
                if (k.noSort.length) { row(s.leftNoSort(k.noSort.length)); files(k.noSort); }
                left.append(head, list);
            }
            if (text) {
                const check = h('label', 'mdlg-check mdlg-sort-withtext');
                const input = h('input');
                input.type = 'checkbox';
                input.checked = withText;
                input.addEventListener('change', () => {
                    withText = input.checked;
                    draw();
                    left.querySelector<HTMLInputElement>('.mdlg-sort-withtext input')?.focus();
                });
                const words = h('span', 'mdlg-check-text');
                words.append(h('span', '', s.withText(text)), h('span', 'mdlg-check-hint', s.withTextHint));
                check.append(input, words);
                left.appendChild(check);
            }
        };

        const draw = () => {
            const p = planOf(scope, withText);
            const off = planOf(scope, false);
            const files = filesOf(p);
            const n = files.length;
            const nb = batchesOf(p);
            title.textContent = s.title(n);
            sub.textContent = scope === 'frames' ? s.scopeFrames : scope === 'selection' ? s.what(n, null) : scope === 'rest' ? s.what(n, target.batch)
                // A file marked Don't sort is no file without title or person (1216): the subtitle leaves it out.
                : scope === 'batch' ? s.what(candidates(off) - off.skipped.noSort.length, target.batch)
                : s.stripWhole(candidates(planOf('all', false)) - planOf('all', false).skipped.noSort.length);
            const options = optionsOf(scope);
            const view = whatOn ? sortDialogView({
                scope, options, files, batches: nb, left: marks.left, asks, came: came.has('regions'), setting,
                leftOut: Object.values(off.skipped).reduce((t, x) => t + x.length, 0),
                canSave: matRegionsAuto(mc.env),
            }) : null;
            if (view) {
                counts.forEach(c => c());
                optData.draw(options.data, s.whatDataHint);
                optRegions.draw(options.regions, s.whatRegionsHint);
                same.hidden = !view.nextSame;
                if (!view.nextSame) sameInput.checked = false;
                onlyFrames.textContent = view.onlyFrames ? s.onlyFrames(view.onlyFrames) : '';
                onlyFrames.hidden = !view.onlyFrames;
                nothing.hidden = !view.nothing;
            }
            const previews = whatOn ? PREVIEWS_WHAT : PREVIEWS;
            strip.hidden = !n;
            strip.replaceChildren();
            for (const item of files.slice(0, previews)) {
                const tile = previewEl(mc, item, 'mdlg-sort-preview');
                tile.title = item.title;
                strip.appendChild(tile);
            }
            if (n > previews) strip.appendChild(h('span', 'mdlg-sort-more', s.more(n - previews)));
            plan.textContent = nb > 1 ? s.plan(n, nb) : s.planOne(n);
            plan.hidden = view ? !view.plan : !n;
            // Over 30 batches the rest is for the next sorting; an older research takes 50 at once.
            over.textContent = scope === 'first' || !p.over ? '' : runs ? s.overRun(n) : s.olderRun;
            over.hidden = !over.textContent;
            big.textContent = asks && nb > SORT_MANY_BATCHES ? s.costBig(nb) : '';
            big.hidden = !big.textContent;
            // A selection sends everything selected; copies and sources' files are said.
            const odd = scope === 'selection' ? files.filter(flagged).length : 0;
            warn.replaceChildren(...(odd ? [h('p', 'mdlg-warn-text', s.selWarn(odd))] : []));
            warn.hidden = !odd;
            drawLeft(p, off.skipped.text.length);
            cost.textContent = !asks || nb > SORT_MANY_BATCHES || (view && !view.cost) ? '' : nb > 1 ? s.costRun(nb) : s.cost;
            const label = nb > 1 ? s.goRun(nb) : s.go;
            go.innerHTML = researchBridgeActionLabel(label, 'material-sort');
            go.disabled = !n;
        };
        draw();
        area.focus();

        let sent = false;
        const run = async () => {
            if (sent) return;
            const now = this.materialsContext();
            if (!now?.base || !now.caps.sort || !now.caps.bridgeUp) {
                dialog.error(s.offRun);
                return;
            }
            const ids = filesOf(planOf(scope, withText)).map(i => i.file!.id);
            const batches = sortRunBatches(ids);
            const many = batches.length > 1;
            if (!ids.length) return;
            if (many && !now.caps.sortRun) {
                dialog.error(s.older);
                return;
            }
            sent = true;
            dialog.busy(true, strings.busy.sending);
            dialog.error(null);
            const text = area.value.trim().slice(0, SORT_MAX_TEXT);
            const what = whatOn && now.caps.sortWhat ? optionsOf(scope).what : undefined;
            const keepSame = !!what && !same.hidden && sameInput.checked;
            const res = await startMaterialSort(now.base, { ids: batches.flat(), text, ...(many ? { run: true } : {}), ...(what ? { what } : {}) });
            dialog.busy(false);
            if (!res.ok) {
                sent = false;
                dialog.error(sortErrorText(res.error, now.agent, s));
                return;
            }
            let remembered: ResearchSortRemembered = {
                id: res.value.id, files: batches[0], text, at: new Date().toISOString(), decided: {},
                ...(scope === 'batch' && target.batch ? { batch: target.batch } : {}),
                ...(what ? { what } : {}),
                // A run (spec 102 §3): the research keeps it; the app reads how far it is.
                ...(many && res.value.run && res.value.parts ? {
                    run: { id: res.value.run, batches, sorts: res.value.parts.slice(0, batches.length), next: 0, scope: scope === 'first' ? 'all' : scope === 'rest' || scope === 'frames' ? 'selection' : scope },
                } : {}),
            };
            // What is left of a run (Try again, Continue): the proposal still open goes on, its finished proposals stay.
            const old = this.materialSortRemembered();
            if (scope === 'rest' && old && !old.ended) remembered = sortRunContinued(old, remembered, sortFinishedSorts(old, runViewOf(old)));
            // A new sorting: the last proposal's "Done: …" line goes.
            patchResearchAutoState(now.treeId, { materialSort: remembered, sortClosed: undefined });
            dialog.close();
            this.materialSortStop();
            this.materialSortWatch();
            this.refreshMaterialsWindow();
            // Same next time (199): the research's setting, only when ticked and only once the sorting is on its way.
            if (keepSame) {
                const saved = await this.setRegionsAuto(now.researchId, what!.includes('regions'));
                if (saved && !saved.ok) this.showToast(saved.note, TOAST_MS, { closable: true, kind: 'materials' });
            }
        };
    },

    /** The files of a batch just sent (the Add materials dialog's end, 13a): asked for from the research, then the dialog. */
    async openSortForBatch(batchId: string, batchName: string): Promise<void> {
        const mc = this.materialsContext();
        if (!mc?.base || this.materialSortGate() !== 'on') return;
        const res = await fetchMaterial(mc.base, { batch: batchId });
        if (!res.ok) { this.materialErrorToast(mc, res.error, () => void this.openSortForBatch(batchId, batchName)); return; }
        await mergeIntoCache(mc.treeId, res.value.files, res.value.people ?? {});
        const byId = this.materialSortItemMap(mc.treeId);
        const items = res.value.files.map(f => byId.get(f.id)).filter((i): i is MaterialItem => !!i);
        this.openSortDialog({ items, batch: batchName });
    },

    /**
     * Files just sent one by one (Send material…, spec 130 K1.3) that wait in Materials: Materials open and
     * the dialog of Sort with the agent over those files. `personRef`: the person they went to (only their
     * files asked from the research), else the whole list.
     */
    async openSortForFiles(ids: readonly string[], personRef?: string): Promise<void> {
        const mc = this.materialsContext();
        if (!mc?.base || this.materialSortGate() !== 'on' || !ids.length) return;
        this.openMaterials();
        const res = await fetchMaterial(mc.base, personRef ? { person: personRef } : {});
        if (!res.ok) { this.materialErrorToast(mc, res.error, () => void this.openSortForFiles(ids, personRef)); return; }
        await mergeIntoCache(mc.treeId, res.value.files, res.value.people ?? {});
        const byId = this.materialSortItemMap(mc.treeId);
        const items = ids.map(id => byId.get(id)).filter((i): i is MaterialItem => !!i);
        if (items.length) this.openSortDialog({ items, batch: null, selection: true });
    },

    // ==================== PROGRESS (13e) ====================

    /** Ask about the remembered sorting (GET only), until it ends. */
    materialSortWatch(): void {
        const mc = this.materialsContext();
        const r = mc ? researchAutoState(mc.treeId).materialSort : undefined;
        if (!mc || !r || r.ended) { if (watch && (!r || watch.id !== sortKey(r))) this.materialSortStop(); return; }
        const key = sortKey(r);
        if (watch && (watch.id !== key || watch.treeId !== mc.treeId)) this.materialSortStop();
        // A run (spec 102 §3): read again after a reload or the app's start too; it goes on in the research.
        if (!watch) watch = { treeId: mc.treeId, id: key, timer: null, job: null, busy: false, ...(r.run?.id ? { run: null, jobs: new Map() } : {}) };
        // The bridge came up (after a reload, the app's start): asked now, not after the long wait.
        if (watch.timer && watch.down && mc.base && mc.caps.bridgeUp) { clearTimeout(watch.timer); watch.timer = null; }
        if (watch.timer || watch.busy || (watch.job && !running(watch.job) && !watch.run)) return;
        if (watch.run && !runViewOf(r)?.running && watch.job && !running(watch.job)) return;
        void this.materialSortTick();
    },

    materialSortStop(): void {
        if (watch?.timer) clearTimeout(watch.timer);
        watch = null;
    },

    async materialSortTick(): Promise<void> {
        const w = watch;
        if (!w) return;
        w.timer = null;
        w.down = false;
        const mc = this.materialsContext();
        const again = (ms: number) => { if (watch === w) w.timer = setTimeout(() => void this.materialSortTick(), ms); };
        if (!mc || mc.treeId !== w.treeId) { this.materialSortStop(); return; }
        if (!mc.base || !mc.caps.bridgeUp) { again(POLL_DOWN_MS); w.down = true; return; }
        if (w.jobs) { await this.materialSortRunTick(w, mc.base, again); return; }
        w.busy = true;
        const res = await fetchMaterialSort(mc.base, w.id);
        w.busy = false;
        if (watch !== w) return;
        if (!res.ok) {
            if (res.error.status === 404) {
                // The research no longer knows it: forgotten here too.
                patchResearchAutoState(w.treeId, { materialSort: undefined });
                this.materialSortStop();
                this.refreshMaterialsWindow();
                return;
            }
            again(POLL_DOWN_MS);
            return;
        }
        const was = w.job;
        // Try again / Continue of a proposal (spec 102 §3): its earlier sortings' proposals stay in it.
        const rNow = researchAutoState(w.treeId).materialSort;
        w.busy = true;
        const earlier = rNow && sortKey(rNow) === w.id ? await earlierJobs(w, mc.base, rNow.earlier) : { jobs: [], missing: false };
        w.busy = false;
        if (watch !== w) return;
        let job = jobFor(mc.caps, res.value);
        if (earlier.jobs.length) {
            // This sorting brought nothing (failed, cancelled): the earlier proposals stay as they were.
            const state = !running(res.value) && !hasProposal(res.value) ? 'done' : res.value.state;
            job = jobFor(mc.caps, sortJobsMerged(w.id, state, [...earlier.jobs, res.value]));
            if (res.value.filesDone !== undefined) job.filesDone = res.value.filesDone;
        }
        w.job = job;
        // The sorting finished (spec 147 K5), or is first seen finished (done by the first ask, after a reload):
        // the Materials list read anew, so what the research says of its files now shows.
        if ((!was || running(was)) && !running(job)) void this.mwLoad();
        if (running(job) || earlier.missing) {
            again(document.hidden ? POLL_HIDDEN_MS : POLL_MS);
        } else if (hasProposal(job)) {
            // Not over the proposal window already open: it shows the end itself (spec 102 §3, §5).
            if (was && running(was) && !proposalRun) {
                this.showToast(this.materialSortWords().ready, TOAST_MS, {
                    closable: true, kind: 'materials',
                    action: { label: this.materialSortWords().open, run: () => void this.openSortProposal() },
                });
            }
        } else {
            const r = researchAutoState(w.treeId).materialSort;
            if (r?.id === w.id) patchResearchAutoState(w.treeId, { materialSort: { ...r, ended: res.value.state === 'cancelled' ? 'cancelled' : 'failed' } });
        }
        this.refreshMaterialsWindow();
    },

    /**
     * A run of batches (spec 102 §3): the research keeps it and the app only
     * reads it (GET). Each finished batch's sorting is read once; its
     * proposals join the one proposal at its end, the remembered run moves on
     * with the research (it outlives a reload).
     */
    async materialSortRunTick(w: NonNullable<typeof watch>, base: string, again: (ms: number) => void): Promise<void> {
        const jobs = w.jobs!;
        w.busy = true;
        const res = await fetchMaterialSortRun(base, w.id);
        if (watch !== w) { w.busy = false; return; }
        if (!res.ok) {
            w.busy = false;
            if (res.error.status === 404) {
                // The research no longer knows it: forgotten here too.
                patchResearchAutoState(w.treeId, { materialSort: undefined });
                this.materialSortStop();
                this.refreshMaterialsWindow();
                return;
            }
            again(POLL_DOWN_MS);
            return;
        }
        w.run = res.value;
        const r0 = researchAutoState(w.treeId).materialSort;
        if (!r0?.run || sortKey(r0) !== w.id) { w.busy = false; return; }
        const view = sortRunView(r0.run, res.value);
        // The batches finished since: their proposals (a batch not read now is read with the next answer).
        let missing = false;
        for (const i of view.done) {
            const id = view.sorts[i];
            if (!id || jobs.has(id)) continue;
            const one = await fetchMaterialSort(base, id);
            if (watch !== w) { w.busy = false; return; }
            if (one.ok) jobs.set(id, one.value);
            else missing = true;
        }
        // Once the run ended: why a batch did not run (its sorting's reason), read once.
        const reasons = (w.reasons ??= new Map());
        const why = new Map<number, string>();
        for (const i of view.running ? [] : view.failed) {
            const id = view.sorts[i];
            if (!id) continue;
            if (!reasons.has(id)) {
                const one = await fetchMaterialSort(base, id);
                if (watch !== w) { w.busy = false; return; }
                reasons.set(id, one.ok ? one.value.reason ?? '' : '');
            }
            if (reasons.get(id)) why.set(i, reasons.get(id)!);
        }
        // Try again / Continue (spec 102 §3): the proposal's earlier sortings stay in it.
        const earlier = await earlierJobs(w, base, r0.earlier);
        if (watch !== w) { w.busy = false; return; }
        missing ||= earlier.missing;
        w.busy = false;
        const was = w.job;
        const merged = [...earlier.jobs, ...view.done.map(i => jobs.get(view.sorts[i]))];
        // A run whose every batch failed keeps the proposals it went on with.
        const state = view.running ? (res.value.state === 'queued' ? 'queued' : 'working')
            : res.value.state === 'failed' && earlier.jobs.length ? 'done' : res.value.state;
        const job = jobFor(this.materialsContext()?.caps, sortJobsMerged(w.id, state, merged));
        const current = res.value.parts.find(p => p.part === view.batch);
        if (view.running && current?.filesDone !== undefined) job.filesDone = current.filesDone;
        w.job = job;
        // The run finished (spec 147 K5): the Materials list read anew, so what the research says of its files now shows.
        if ((!was || running(was)) && !running(job)) void this.mwLoad();
        // The remembered run moves on (what was decided meanwhile stays: read anew); once it ended,
        // a batch that did not run or a stop from elsewhere is remembered (spec 102 §3).
        const r = researchAutoState(w.treeId).materialSort;
        const moved = r && sortKey(r) === w.id ? sortRunAdvance(r, view) : null;
        const ended = r && sortKey(r) === w.id && !missing ? sortRunEnded(moved ?? r, view, res.value, why) : null;
        const now = ended ?? moved;
        if (now) patchResearchAutoState(w.treeId, { materialSort: now });
        const outcome = !!(now ?? r)?.run && !!((now ?? r)!.run!.error || (now ?? r)!.run!.stopped);
        if (view.running || missing) {
            again(document.hidden ? POLL_HIDDEN_MS : POLL_MS);
        } else if (hasProposal(job)) {
            // Not over the proposal window already open: it shows the end itself (spec 102 §3, §5).
            if (was && running(was) && !proposalRun) {
                this.showToast(this.materialSortWords().ready, TOAST_MS, {
                    closable: true, kind: 'materials',
                    action: { label: this.materialSortWords().open, run: () => void this.openSortProposal() },
                });
            }
        } else if (r && sortKey(r) === w.id && !outcome) {
            // Nothing came of it and nothing is left to try again (the strip says the sorting ended).
            patchResearchAutoState(w.treeId, { materialSort: { ...(now ?? r), ended: res.value.state === 'cancelled' ? 'cancelled' : 'failed' } });
        }
        proposalRun?.(job);
        this.refreshMaterialsWindow();
    },

    /** Cancel the sorting; with proposals already made, whether to keep them (default) is asked. */
    async materialSortCancel(): Promise<void> {
        const mc = this.materialsContext();
        const w = watch;
        // Asked already and not answered (the strip drawn anew meanwhile has a new button): nothing more.
        if (!mc?.base || !w || cancelAsking) return;
        cancelAsking = true;
        // How far the run got before it stops (what the question says, what stays remembered).
        const before = researchAutoState(mc.treeId).materialSort;
        const view = before && sortKey(before) === w.id ? runViewOf(before) : null;
        let res: Awaited<ReturnType<typeof cancelMaterialSort>>;
        try {
            // A run (spec 102 §3): the batch at work stops, the waiting ones do not start.
            res = w.jobs ? await cancelMaterialSortRun(mc.base, w.id) : await cancelMaterialSort(mc.base, w.id);
        } finally {
            cancelAsking = false;
        }
        if (!res.ok) { this.materialErrorToast(mc, res.error, () => void this.materialSortCancel()); return; }
        // A run cancelled here (spec 102 §3): not said as stopped, the batches not finished stay unsorted.
        const r = researchAutoState(mc.treeId).materialSort;
        if (r?.run && sortKey(r) === w.id) patchResearchAutoState(mc.treeId, { materialSort: sortRunCancelled(r, view) });
        const made = w.job?.proposals.length ?? 0;
        if (made > 0) {
            const s = this.materialSortWords();
            const dialog = materialDialog({ title: s.discardAsk });
            if (r?.run && view) {
                // Which batches will not run and how many files stay unsorted; the proposals still to go through.
                const rest = sortRunRest(r.run, view, r.gone);
                const open = r && w.job ? this.materialSortCounts(mc.treeId, r, w.job).open : made;
                const from = Math.min(view.batches, Math.max(1, view.batches - rest.batches + 1));
                if (rest.batches > 0) dialog.body.append(h('p', 'mdlg-text', s.discardRun(from, view.batches, rest.files.length, open)));
            }
            // The Cancel that asked is drawn anew: the focus goes to the strip's action, not to the page.
            const refocus = () => requestAnimationFrame(() => {
                if (document.activeElement && document.activeElement !== document.body) return;
                document.querySelector<HTMLElement>('#materials-modal .mw-sort [data-sort]')?.focus();
            });
            const keep = button(s.discardKeep, 'is-primary', () => { dialog.close(); void this.materialSortTick().then(refocus); });
            dialog.foot.append(button(s.discard, '', () => {
                dialog.close();
                patchResearchAutoState(mc.treeId, { materialSort: undefined });
                this.materialSortStop();
                this.refreshMaterialsWindow();
                refocus();
            }), keep);
            keep.focus();
            return;
        }
        patchResearchAutoState(mc.treeId, { materialSort: undefined });
        this.materialSortStop();
        this.refreshMaterialsWindow();
    },

    /**
     * The one strip of sorting over the Materials window (spec 102 §1): the
     * state of the whole archive (A–F), whatever the filter shows. `items`:
     * every file the window knows; `phone`: the state only, no action (the
     * proposal is in the app on the computer, §11); `added`: the files of a
     * batch just added (A says them).
     */
    materialSortStripView(items: readonly MaterialItem[], opts: { phone?: boolean; added?: number } = {}): SortStripView {
        const none: SortStripView = { state: null, html: '', mod: '', next: [], review: [] };
        const mc = this.materialsContext();
        const gate = this.materialSortGate();
        if (!mc || !gate) return none;
        const s = this.materialSortWords();
        const auto = researchAutoState(mc.treeId);
        const r = auto.materialSort ?? null;
        const marks = this.materialSortMarks(items);
        const next = this.materialSortNext(items).send;
        if (r?.ended) {
            return {
                ...none, state: 'ended', mod: r.ended === 'failed' ? 'is-error' : 'is-done',
                html: `<span class="mw-sort-text">${esc(r.ended === 'cancelled' ? s.cancelled : s.failed)}</span>${opts.phone ? ''
                    : `<button type="button" class="link-button" data-sort="dismiss">${esc(s.dismiss)}</button>`}`,
            };
        }
        if (r) this.materialSortWatch();
        const job = watchedJob(r);
        const counts = r && job ? this.materialSortCounts(mc.treeId, r, job) : null;
        const byId = new Map(items.filter(i => i.file).map(i => [i.file!.id, i]));
        // E: the files the agent left unassigned (this proposal's, or remembered from the closed ones) still without a title or a person.
        const leftItems = (): MaterialItem[] => {
            // Only what the agent left: a proposal a person accepted or rejected is handled (spec 147 K6).
            const ids = new Set([...marks.left].filter(([, x]) => !sortLeftDecided(x.why)).map(([id]) => id));
            if (r && job && (!r.what || r.what.includes('data'))) {
                const rows = sortRows(job, id => byId.get(id) ?? null, countChip);
                for (const row of rows) if (!r.decided[row.id] && !sortRowProposes(row)) ids.add(row.id);
            }
            return sortNeedy([...ids].map(id => byId.get(id)).filter((i): i is MaterialItem => !!i));
        };
        const left = leftItems();
        // Frames proposed on photos outside this proposal (199 §4): confirmed in a window of their own.
        const framed = mc.caps.saveRegions && !opts.phone ? this.materialSortFramed(items) : [];
        const state = sortStripState({ remembered: !!r, running: !!r && running(job), pending: counts?.open ?? 0, closed: !!auto.sortClosed, next: next.length, left: left.length, frames: framed.length });
        if (!state) return none;
        if (state === 'F') {
            if (!allSortedTimer) {
                const treeId = mc.treeId;
                allSortedTimer = setTimeout(() => {
                    allSortedTimer = null;
                    patchResearchAutoState(treeId, { sortClosed: undefined });
                    this.refreshMaterialsWindow();
                }, ALL_SORTED_MS);
            }
        } else if (allSortedTimer) { clearTimeout(allSortedTimer); allSortedTimer = null; }

        const readOnly = DataManager.isReadOnly();
        const quiet = !!opts.phone || readOnly;
        const note = (text: string) => `<span class="mw-sort-note">${esc(text)}</span>`;
        // The state alone: on a phone the proposal is on the computer (its short form on a phone held sideways).
        const phoneNote = opts.phone ? `<span class="mw-sort-note mw-sort-phone">${esc(s.phone)}</span><span class="mw-sort-note mw-sort-phone-short">${esc(s.phoneShort)}</span>` : '';
        const roNote = readOnly && !opts.phone ? note(s.readOnlyNote) : '';
        const closeX = quiet ? '' : `<button type="button" class="mw-sort-close" data-sort="close" aria-label="${esc(s.closeWhole)}" title="${esc(s.closeWhole)}">×</button>`;
        const sortBtn = (label: string, act: 'sort' | 'next') => {
            if (quiet || gate === 'older') return '';
            const off = gate === 'offRun' ? ` aria-disabled="true" title="${esc(s.offRun)}"` : '';
            return `<button type="button" class="mw-sort-btn primary" data-sort="${act}"${off}>${researchBridgeActionLabel(label, 'material-sort')}</button>`;
        };
        const gateNote = gate === 'older' ? note(s.older) : gate === 'offRun' ? note(s.offRun) : '';
        const offMod = (fallback: SortStripView['mod']): SortStripView['mod'] => readOnly || gate === 'older' || gate === 'offRun' ? 'is-off' : fallback;
        const review = (list: MaterialItem[]) => quiet || !list.length ? '' : `<button type="button" class="link-button" data-sort="review">${esc(s.reviewHand)}</button>`;

        // A run that ended before all its batches ran (spec 102 §3): a batch did not run, or it stopped elsewhere.
        const run = r?.run;
        if (run && !run.closed && (run.error || run.stopped)) {
            const nb = run.batches.length;
            const done = run.done ?? [];
            const rest = sortRunRest(run, { done }, r?.gone);
            const p = counts?.open ?? 0;
            const handle = quiet || p <= 0 ? '' : `<button type="button" class="mw-sort-btn secondary" data-sort="open">${esc(s.handle(p))}</button>`;
            const go = (label: string, act: 'retry' | 'resume') => {
                if (quiet || !rest.files.length || gate === 'older') return '';
                const off = gate === 'offRun' ? ` aria-disabled="true" title="${esc(s.offRun)}"` : '';
                return `<button type="button" class="mw-sort-btn primary" data-sort="${act}"${off}>${researchBridgeActionLabel(label, 'material-sort')}</button>`;
            };
            const close = quiet ? '' : `<button type="button" class="link-button" data-sort="close-run">${esc(s.dismiss)}</button>`;
            if (run.error) {
                return {
                    state: 'error', mod: 'is-error', next, review: [],
                    html: `<span class="mw-sort-text"><span class="mw-sort-err">${esc(s.batchFailed(run.error.batch + 1, nb))}</span><span>${esc(runErrorText(run.error.code, s))}</span>${note(s.leftAfterError(rest.files.length, p))}${quiet ? '' : gateNote}${roNote}${phoneNote}</span>${handle}${go(s.retry, 'retry')}${close}`,
                };
            }
            // The last batch that finished (none: nothing ran before the stop).
            const last = done.length ? done[done.length - 1] + 1 : 0;
            const what = last ? s.stopped(last, nb) : s.cancelled;
            return {
                state: 'stopped', mod: offMod('is-done'), next, review: [],
                html: `<span class="mw-sort-text"><span><b>${esc(what)}</b></span>${note(s.stoppedNote(rest.files.length))}${quiet ? '' : gateNote}${roNote}${phoneNote}</span>${handle}${go(s.resume(rest.batches), 'resume')}${close}`,
            };
        }

        const framesGo = readOnly || !mc.caps.bridgeUp ? '' : `<button type="button" class="mw-sort-btn ${state === 'G' ? 'primary' : 'secondary'}" data-sort="regions">${esc(s.regionsGo)}</button>`;
        if (state === 'G') {
            const line = s.regionsStrip(framed.length);
            return {
                state, mod: offMod(''), next, review: [],
                html: `<span class="mw-sort-text" title="${esc(line)}"><span class="mw-sort-what"><b>${esc(line)}</b></span>${roNote}</span>${framesGo}${closeX}`,
            };
        }
        if (state === 'A') {
            const what = opts.added ? s.stripAdded(opts.added, next.length) : s.stripWhole(next.length);
            return {
                state, mod: offMod(''), next, review: next,
                html: `<span class="mw-sort-text" title="${esc(what)}"><span class="mw-sort-what">${esc(what)}</span>${quiet ? '' : gateNote}${roNote}${phoneNote}</span>
                    ${sortBtn(s.sort, 'sort')}${review(next)}${closeX}`,
            };
        }
        if (state === 'E' || state === 'F') {
            const closed = auto.sortClosed;
            const handled = counts ? counts.accepted + counts.rejected : closed?.handled ?? 0;
            const unassigned = counts ? counts.unassigned : closed?.unassigned ?? 0;
            if (state === 'F') {
                return { state, mod: 'is-done', next, review: [], html: `<span class="mw-sort-text"><span class="mw-sort-what">${esc(s.allSorted)}</span></span>` };
            }
            const line = s.doneLine(handled, unassigned, next.length);
            // An older research takes 50 files at once: "Sort the next 50…" says so (spec 102 §12).
            const fifty = !mc.caps.sortRun && next.length > SORT_MAX_FILES;
            return {
                state, mod: offMod('is-done'), next, review: left,
                html: `<span class="mw-sort-text" title="${esc(line)}"><span class="mw-sort-what">${esc(line)}</span>${quiet ? '' : gate === 'on' && fifty && next.length ? note(s.olderRun) : gateNote}${framed.length ? note(s.regionsStrip(framed.length)) : ''}${roNote}${phoneNote}</span>
                    ${framed.length ? framesGo : ''}${next.length ? sortBtn(fifty ? s.olderNext : s.sortNextN(next.length), 'next') : ''}${review(left)}${closeX}`,
            };
        }
        if (state === 'D') {
            const n = counts?.open ?? 0;
            const nb = r?.run?.batches.length ?? 1;
            const files = r?.run ? r.run.batches.reduce((t, b) => t + b.length, 0) : (job?.files.length || r?.files.length || 0);
            return {
                state, mod: readOnly ? 'is-off' : '', next, review: [],
                html: `<span class="mw-sort-text"><span class="mw-sort-run">${esc(s.pending(n))}</span>${note(s.runSize(nb, files))}${roNote}${phoneNote}</span>${quiet ? ''
                    : `<button type="button" class="mw-sort-btn primary" data-sort="open">${esc(s.handle(n))}</button>
                    <button type="button" class="link-button" data-sort="close-proposal">${esc(s.closeProposal)}</button>`}`,
            };
        }
        // B, C: the agent works.
        // A sorting that goes on with a proposal (Try again, Continue) counts its own files, not the earlier ones'.
        const total = (r!.earlier ? r!.files.length : 0) || job?.files.length || r!.files.length;
        const working = !!job && job.state !== 'queued';
        // A number only when the research says how many files its readers have judged; else a progress without one.
        const counted = working && typeof job.filesDone === 'number' && total > 0;
        const k = counted ? Math.min(total, job.filesDone ?? 0) : 0;
        // A run (spec 102 §3): which batch and how far in it, one bar for the whole run with a tick between batches.
        const rv = runViewOf(r);
        const label = rv ? runLabel(rv, s) : !working ? s.queued : counted ? s.run(k, total) : s.runFiles(total);
        const bar = rv ? runBarHtml(rv, label) : counted
            ? `<span class="mw-sort-bar" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${k}"><span style="width: ${Math.round((k / total) * 100)}%"></span></span>`
            : `<span class="mw-sort-bar is-indeterminate" role="progressbar" aria-label="${esc(label)}"><span></span></span>`;
        const n = counts?.open ?? 0;
        // The next batch waits (spec 102 §3): why and when it starts by itself, in place of the run's note.
        const wait = rv?.waiting ? note(runWaitText(rv.waiting, s)) : '';
        const after = state === 'C' ? `${wait}<span class="mw-sort-wait">${esc(s.waiting(n))}</span>` : wait || (opts.phone ? '' : note(s.runNote));
        return {
            state, mod: readOnly ? 'is-off' : '', next, review: [],
            html: `<span class="mw-sort-text"><span class="mw-sort-run">${esc(label)}</span>
                ${bar}
                ${after}${roNote}${phoneNote}</span>${quiet ? '' : `${state === 'C' ? `<button type="button" class="mw-sort-btn primary" data-sort="open">${esc(s.handle(n))}</button>` : ''}
                <button type="button" class="link-button" data-sort="cancel">${esc(strings.buttons.cancel)}</button>`}`,
        };
    },

    /**
     * Try again… / Continue (N batches)… (spec 102 §3): the sorting dialog
     * over what is left of the run (the files of the batches that did not
     * run, still without a title or a person), with what was said before.
     */
    materialSortRestDialog(): void {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r?.run) return;
        const rest = sortRunRest(r.run, { done: r.run.done ?? [] }, r.gone);
        const byId = this.materialSortItemMap(mc.treeId);
        const items = rest.files.map(id => byId.get(id)).filter((i): i is MaterialItem => !!i);
        this.openSortDialog({ items, batch: r.batch ?? null, rest: true, text: r.text, what: r.what ?? ['data'] });
    },

    /**
     * Close the error or the stop of a run (spec 102 §3): with proposals
     * still waiting the strip says them (D), else the proposal closes as
     * Close the proposal does.
     */
    materialSortCloseRun(): void {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r?.run) return;
        const job = watchedJob(r);
        const open = job ? this.materialSortCounts(mc.treeId, r, job).open : 0;
        if (open > 0) {
            patchResearchAutoState(mc.treeId, { materialSort: { ...r, run: { ...r.run, closed: true } } });
            this.refreshMaterialsWindow();
            requestAnimationFrame(() => document.querySelector<HTMLElement>('#materials-modal .mw-sort [data-sort]')?.focus());
            return;
        }
        this.materialSortForget();
        this.refreshMaterialsWindow();
    },

    /** A click in the strip (Go through by hand and × are the window's). */
    materialSortStripClick(e: MouseEvent, view: SortStripView): void {
        const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-sort]');
        if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
        const mc = this.materialsContext();
        switch (btn.dataset.sort) {
            case 'sort': this.openSortDialog({ items: view.next, batch: null, whole: true }); return;
            // Sort the next: a proposal handled to the end closes first (spec 102 §6).
            case 'next': {
                // Process more goes on as the last sorting was asked, with the details the files left lack (199).
                const last = this.materialSortRemembered()?.what;
                if (this.materialSortRemembered()) this.materialSortForget();
                this.openSortDialog({ items: view.next, batch: null, whole: true, ...(last ? { what: [...new Set<SortWhat>(['data', ...last])] } : {}) });
                return;
            }
            case 'open': void this.openSortProposal(); return;
            case 'regions': this.openSortRegions(); return;
            case 'close-proposal': this.materialSortCloseAsk(); return;
            // What is left of a run (spec 102 §3): the dialog over the batches that did not run, nothing sent before its Send.
            case 'retry':
            case 'resume': this.materialSortRestDialog(); return;
            case 'close-run': this.materialSortCloseRun(); return;
            // Said from the click until the research answers (a strip drawn anew meanwhile: a toast says it).
            case 'cancel': void runBusy(btn, () => this.materialSortCancel(), { label: strings.busy.cancelling, kind: 'bridge', toastWhenGone: true }); return;
            case 'dismiss':
                if (mc) patchResearchAutoState(mc.treeId, { materialSort: undefined });
                this.materialSortStop();
                this.refreshMaterialsWindow();
                return;
        }
    },

    // ==================== THE PROPOSAL (13f–13i) ====================

    /** The photos whose proposed frames wait outside a sorting's proposal (199 §4), those looked for right now left out. */
    materialSortFramed(items: readonly MaterialItem[]): MaterialItem[] {
        return sortRegionsRows(items, i => regionsFindLive(i.file)).map(x => x.item!);
    },

    /** Frames to confirm: the proposal's window over those photos, with nothing of a sorting. */
    openSortRegions(): void {
        const mc = this.materialsContext();
        if (!mc?.caps.saveRegions) return;
        const files = this.materialSortFramed([...this.materialSortItemMap(mc.treeId).values()]).map(i => i.file!.id);
        if (!files.length) return;
        const at = new Date().toISOString();
        this.materialSortProposalWindow(mc, { id: '', files, text: '', at, decided: {} }, { id: '', state: 'done', files, at, what: ['regions'], proposals: [] }, { regionsOnly: true });
    },

    /** The agent's proposal: Proposals · Unassigned · Done; nothing is written until accepted. */
    async openSortProposal(): Promise<void> {
        const mc = this.materialsContext();
        const r = this.materialSortRemembered();
        if (!mc || !r) return;
        let job = watchedJob(r);
        // A run (spec 102 §3): the proposals of the batches finished so far, while the next ones work.
        if (r.run?.id) {
            if (job?.files.length) this.materialSortProposalWindow(mc, r, job);
            return;
        }
        if (!hasProposal(job)) {
            if (!mc.base || !mc.caps.bridgeUp) return;
            const res = await fetchMaterialSort(mc.base, r.id);
            if (!res.ok) return;
            const got = jobFor(mc.caps, res.value);
            if (!hasProposal(got)) return;
            job = got;
            if (watch?.id === sortKey(r)) watch.job = job;
        }
        if (job) this.materialSortProposalWindow(mc, r, job);
    },

    /** The open proposal shows its files as remembered now (called with every redraw of the Materials window). */
    materialSortProposalRefresh(): void {
        proposalRedraw?.();
    },

    /** `opts.tab`: the tab it opens on (back from Hide… of Unassigned). */
    materialSortProposalWindow(mc: MaterialsContext, r: ResearchSortRemembered, opened: SortJob, opts: { tab?: 'unassigned'; regionsOnly?: true } = {}): void {
        let job = opened;
        /** Frames waiting on photos outside a sorting (199 §4): the same window, nothing of a sorting is remembered or told. */
        const regionsOnly = !!opts.regionsOnly;
        const s = this.materialSortWords();
        const byId = this.materialSortItemMap(mc.treeId);
        const tree = sortTreeIndex(DataManager.getData(), personName);
        const names = {
            event: (tag: string, ref: string) => s.eventName[tag] ?? this.materialSortEvent(tag, ref),
            unknown: (ref: string) => this.materialSortUnknown(ref),
            eventLabel: s.event,
            sourceLabel: s.source,
            newSource: s.newSource,
            houseLabel: (ref: string) => s.houseChip(this.materialSortHouse(ref) ?? s.unknownHouse),
        };
        // Details and frames in one write (199): the research takes the sorting's frames and houses with an acceptance.
        const framesOn = () => !!this.materialsContext()?.caps.saveRegions;
        const chipOf = (link: SortLink, title?: string) => sortChip(link, tree, names, title);
        /** A chip's words; a house's as known now (the research's houses may be read only after the proposal opened). */
        const chipLabel = (c: SortChip) => c.house ? names.houseLabel(c.house) : c.label;
        // A photo the agent says is a portrait of a person who has none yet: offered as a chip (spec 102 §10).
        const withPortraits = (list: SortRow[]): SortRow[] => {
            for (const row of list) {
                const it = row.item;
                const ref = row.proposal?.portrait;
                if (!ref || row.unrelated || !it || it.hidden) continue;
                const image = it.attachment && !it.removedId ? isPortraitCandidate(it.attachment) : !it.attachment && materialType(it.file?.mime, it.name) === 'image';
                const known = tree.person(ref);
                const person = image && known ? DataManager.getPerson(known.id) : null;
                if (!person || person.photo || !canEditPortrait(person.id)) continue;
                row.portrait = { person: person.id, name: known!.name };
            }
            return list;
        };
        // A run's batches finished later join at the end (spec 102 §3): the rows drawn stay where they are.
        const rowsFrom = (itemOf: (id: string) => MaterialItem | null): SortRow[] => regionsOnly
            ? sortRegionsRows(job.files.map(itemOf).filter((i): i is MaterialItem => !!i), i => regionsFindLive(i.file))
            : withPortraits(sortRows(job, itemOf, chipOf));
        let rows = rowsFrom(id => byId.get(id) ?? null);
        /** The sorting as known now (a run's batches merged), else as opened. */
        const jobNow = (): SortJob => (regionsOnly ? null : watchedJob(this.materialSortRemembered())) ?? job;
        // What was taken off a proposal (×): a link, its frames, its back side, its portrait.
        const dropped = new Map<string, SortDropped>();
        const drop = (id: string, what: SortDropped) => { dropped.set(id, { ...dropped.get(id), ...what }); draw(); };
        const dropLink = (id: string, key: string) => drop(id, { links: new Set([...(dropped.get(id)?.links ?? []), key]) });
        const backOn = (row: SortRow) => !!row.back && !dropped.get(row.id)?.back;
        const portraitOn = (row: SortRow) => !!row.portrait && !dropped.get(row.id)?.portrait;
        // Why a file has no proposal, as the research says it (an older research says nothing: no reason shown).
        let unproposed = new Map((job.unproposed ?? []).map(u => [u.id, u]));
        const decided: Record<string, 'accepted' | 'rejected'> = { ...r.decided };
        // What undoes each accepted row (Undo under Done): kept with the sorting, so it outlives a reload.
        const reverts: Record<string, unknown> = { ...(r.reverts ?? {}) };
        const choices = new Map<string, SortChoice>();
        const selected = new Set<string>();
        let tab: 'proposals' | 'unassigned' | 'done' = opts.tab ?? 'proposals';
        let editing: string | null = null;
        let focusId: string | null = null;

        let assigned: SortRow[] = [];
        let unassigned: SortRow[] = [];
        const split = () => {
            // A row decided already stays with the proposals (Done), also when the file now has what was proposed (after a reload).
            const proposes = (x: SortRow) => !!decided[x.id] || sortRowProposes(x);
            assigned = rows.filter(proposes);
            // The files the agent says are not about the family first: Hide as Not about the family stands over them.
            const unassignedAll = rows.filter(x => !proposes(x));
            unassigned = [...unassignedAll.filter(x => x.unrelated), ...unassignedAll.filter(x => !x.unrelated)];
        };
        split();
        /** A row as it is now, in its place (refused frames, an acceptance taken back). */
        const putRow = (row: SortRow) => {
            const put = (all: SortRow[]) => all.map(x => (x.id === row.id ? row : x));
            rows = put(rows);
            assigned = put(assigned);
        };
        const open = () => assigned.filter(x => !decided[x.id]);
        const done = () => assigned.filter(x => decided[x.id]);
        /**
         * A row's decision kept beside the research for good (spec 147 K2, `material.decided`): the next sorting
         * does not offer it again, on any device. Without it this browser's memory (sortLeft) is the only one.
         * Not waited for; a row of an earlier sorting of the proposal (Try again) is told to that one.
         */
        const tell = (ids: readonly string[], how: SortDecision) => {
            const now = this.materialsContext();
            if (regionsOnly || !ids.length || !now?.base || !now.caps.bridgeUp || !now.caps.decided) return;
            const base = now.base;
            const sorts = [sortKey(r), ...(r.earlier ?? [])];
            const one = async (part: readonly string[]): Promise<boolean> => {
                for (const id of sorts) {
                    const res = await decideMaterialSort(base, id, part, how);
                    if (res.ok) return true;
                    if (res.error.status !== 400) { console.warn('Sorting: the decision was not kept in the research', res.error); return false; }
                }
                return false;
            };
            void (async () => {
                if (await one(ids) || ids.length < 2 || sorts.length < 2) return;
                for (const id of ids) await one([id]);
            })();
        };
        const remember = () => {
            if (regionsOnly) return;
            const now = researchAutoState(mc.treeId).materialSort;
            if (!now || sortKey(now) !== sortKey(r)) return;
            const kept = Object.fromEntries(Object.entries(reverts).filter(([k]) => decided[k] === 'accepted'));
            const { reverts: _old, ...rest } = now;
            patchResearchAutoState(mc.treeId, { materialSort: { ...rest, decided: { ...decided }, ...(Object.keys(kept).length ? { reverts: kept } : {}) } });
        };

        const dialog: MaterialDialog = materialDialog({
            title: regionsOnly ? s.regionsTitle : s.propTitle,
            sub: regionsOnly ? s.regionsSub(rows.length) : [r.batch ?? '', s.propSub(rows.length, assigned.length, unassigned.length)].filter(Boolean).join(' · '),
            modifier: 'sortprop',
            escape: () => {
                if (zoomed) { if (!zoom.escape()) zoomOut(); return true; }
                if (!editing) return false;
                editing = null;
                draw();
                return true;
            },
            onClose: () => {
                if (proposalRedraw === redraw) proposalRedraw = null;
                // Closed with nothing waiting and nothing at work: the proposal closes itself (spec 102 §6).
                // Not when the window only steps aside (Hide…, Close the proposal…: it comes back or asks).
                const now = this.materialSortRemembered();
                if (proposalRun === absorb) proposalRun = null;
                zoom.end();
                if (!regionsOnly && !handover && now && sortKey(now) === sortKey(r) && !open().length && !running(jobNow())) { this.materialSortForget(); return; }
                this.refreshMaterialsWindow();
            },
        });
        dialog.box.id = 'material-sort-proposal';
        // Hide… has a dialog of its own: this one comes back on Unassigned when it ends (hidden or not).
        const reopen = () => {
            const now = this.materialsContext();
            const rNow = this.materialSortRemembered();
            if (now && rNow && sortKey(rNow) === sortKey(r)) this.materialSortProposalWindow(now, rNow, jobNow(), { tab: 'unassigned' });
        };
        // The window steps aside for a dialog that brings it back (it does not close the proposal then).
        let handover = false;
        const hide = (items: MaterialItem[], hideReason?: 'duplicate') => {
            if (!items.length) return;
            handover = true;
            this.materialAction('hide', items, { where: 'window', back: reopen, ...(hideReason ? { hideReason } : {}) });
        };
        /** Hide… and Restore here: the research's write on material, while it runs. */
        const hideCan = (): 'yes' | 'off' | null => {
            const now = this.materialsContext();
            if (!now?.caps.assign) return null;
            return now.caps.bridgeUp && now.base ? 'yes' : 'off';
        };
        if (r.text) dialog.box.querySelector('.mdlg-head')?.appendChild(h('p', 'mdlg-sub msp-know', s.propKnow(r.text)));

        const tabs = h('div', 'msp-tabs');
        tabs.setAttribute('role', 'tablist');
        const list = h('div', 'msp-list');
        list.setAttribute('role', 'list');
        // A run at work (spec 102 §3): which batch runs, the run's bar, Cancel; new proposals join at the end and are said below.
        const runLine = h('div', 'msp-run');
        runLine.setAttribute('role', 'status');
        runLine.hidden = true;
        const runBody = h('span', 'msp-run-body');
        const runCancel = h('button', 'link-button msp-run-cancel', strings.buttons.cancel);
        runCancel.type = 'button';
        runCancel.addEventListener('click', () => void runBusy(runCancel, () => this.materialSortCancel(), { label: strings.busy.cancelling, kind: 'bridge', toastWhenGone: true }));
        runLine.append(runBody, runCancel);
        const more = h('div', 'msp-more');
        more.setAttribute('role', 'status');
        more.setAttribute('aria-live', 'polite');
        more.hidden = true;
        const moreText = h('span', 'msp-more-text');
        const moreShow = h('button', 'link-button msp-more-show', s.show);
        moreShow.type = 'button';
        more.append(moreText, moreShow);
        /** The first of the proposals that joined last (Show goes to it). */
        let moreFirst: string | null = null;
        const moreHide = () => { more.hidden = true; moreFirst = null; };
        moreShow.addEventListener('click', () => {
            const first = moreFirst;
            moreHide();
            const el = first ? list.querySelector<HTMLElement>(`.msp-row[data-id="${CSS.escape(first)}"]`) : null;
            if (!el) return;
            focusId = first;
            list.querySelectorAll<HTMLElement>('.msp-row').forEach(x => { x.tabIndex = x === el ? 0 : -1; });
            el.scrollIntoView({ block: 'nearest' });
            el.focus();
        });
        // A row's photo enlarged in place of the list (199 §4): the tabs step aside, the footer stays.
        let zoomed: string | null = null;
        /** Where the list was before the photo was enlarged. */
        let listAt = 0;
        const zoom: SortZoom = sortZoom({
            s,
            rows: () => open(),
            title: row => titleOf(row),
            src: row => row.item ? materialPhotoSrc(row.item, this.materialsContext()) : null,
            preview: row => previewEl(mc, row.item, 'msp-thumb'),
            dropped: id => dropped.get(id),
            toggle: (row, region) => drop(row.id, { regions: sortDropRegion(row, dropped.get(row.id), region) }),
            who: (row, x) => {
                const ref = x.kind === 'house' ? x.suggestHouseId : x.suggestPersonId;
                if (!ref) return null;
                const sure = sortRegionSummary({ ...row, regions: [x] }, undefinedRegions(dropped.get(row.id)), choices.get(row.id)).named > 0;
                return { name: x.kind === 'house' ? this.materialSortHouse(ref) ?? s.unknownHouse : tree.person(ref)?.name ?? this.materialSortUnknown(ref), sure };
            },
            under: row => {
                const said = h('div', 'msp-zoom-said');
                const chips = chipsEl(row, true);
                const frames = framesLine(row, true);
                if (chips) said.appendChild(chips);
                if (frames) said.appendChild(frames);
                const why = refusedWhy.get(row.id);
                if (why) said.appendChild(h('div', 'msp-why msp-refused', why));
                return [said, actsEl(row)];
            },
            go: id => { zoomed = focusId = id; draw(); },
            back: () => zoomOut(),
        });
        const undefinedRegions = (d: SortDropped | undefined): SortDropped | undefined => d && { ...d, regions: undefined };
        zoom.el.hidden = true;
        const zoomIn = (id: string) => {
            if (!zoomed) listAt = dialog.body.scrollTop;
            zoomed = focusId = id;
            draw();
            zoom.focus();
        };
        const zoomOut = () => {
            const id = zoomed;
            zoomed = null;
            draw();
            dialog.body.scrollTop = listAt;
            const el = id ? list.querySelector<HTMLElement>(`.msp-row[data-id="${CSS.escape(id)}"]`) : null;
            (el?.querySelector<HTMLElement>('.msp-pthumb') ?? el ?? list.querySelector<HTMLElement>('.msp-row'))?.focus();
        };
        dialog.body.append(tabs, runLine, list, zoom.el, more);
        const foot = dialog.foot;
        const write = h('p', 'mdlg-note msp-write', s.write);
        const accSel = button('', 'msp-accept-sel', () => void accept([...selected]));
        const accAll = button('', 'is-primary msp-accept-all', () => void accept(open().map(x => x.id)));
        // Close the proposal… before the end (spec 102 §6): asked first; Keep brings the window back.
        const closeLink = h('button', 'link-button msp-close-proposal', s.closeProposal);
        closeLink.type = 'button';
        closeLink.addEventListener('click', () => {
            handover = true;
            this.materialSortCloseAsk(() => {
                const now = this.materialsContext();
                const rNow = this.materialSortRemembered();
                if (now && rNow && sortKey(rNow) === sortKey(r)) this.materialSortProposalWindow(now, rNow, jobNow());
            });
        });
        const closeBtn = button(strings.buttons.close, 'msp-close', () => dialog.close());
        foot.append(write, closeLink, closeBtn, accSel, accAll);

        const fieldLine = (row: SortRow, name: 'title' | 'date' | 'kind', show: (v: string) => string): HTMLElement | null => {
            const f = row[name] as { proposed: string; human?: string } | undefined;
            if (!f || f.human === undefined || choices.get(row.id)?.use?.[name]) return null;
            const line = h('div', 'msp-kept');
            line.append(h('span', 'msp-kept-human', `${s.humanKept[name]}: ${show(f.human)}`), h('span', 'msp-kept-other', ` · ${s.agentOther} `), h('q', 'msp-kept-proposal', show(f.proposed)), document.createTextNode(' '));
            line.appendChild(button(s.useProposal, 'is-link msp-use', () => {
                const c = choices.get(row.id) ?? {};
                choices.set(row.id, { ...c, use: { ...c.use, [name]: true } });
                draw();
            }));
            return line;
        };
        const kindText = (k: string) => k ? materialKindLabel({ kind: k as MaterialKind }) : s.fNoKind;

        // Each row's preview is made once and kept across redraws: drawn anew it showed the extension's letters until its image came again.
        const thumbs = new Map<string, HTMLElement>();
        const thumb = (row: SortRow): HTMLElement => {
            const key = `${row.id}|${row.item?.file?.sha ?? row.item?.name ?? ''}`;
            let el = thumbs.get(key);
            if (!el) {
                el = previewEl(mc, row.item, 'msp-thumb');
                thumbs.set(key, el);
            }
            return el;
        };

        /** What the row's frames come to, and taking all of them off (199); null: none proposed. */
        const framesLine = (row: SortRow, canDrop: boolean): HTMLElement | null => {
            if (!row.regions?.length && !row.regionsPartial) return null;
            const line = h('div', 'msp-meta msp-reg');
            const off = dropped.get(row.id)?.regions === 'all';
            const text = h('span', 'msp-reg-text');
            if (row.regions?.length && off) text.append(s.regRemoved);
            else if (row.regions?.length) {
                // The number of heads stands out, the unsure ones in the warning's colour.
                const sum = sortRegionSummary(row, dropped.get(row.id), choices.get(row.id));
                const parts = s.regSummary(sum).split(' · ');
                parts.forEach((part, i) => {
                    if (i) text.append(' · ');
                    text.append(i === 0 ? h('b', '', part) : sum.unsure && i === parts.length - 1 ? h('span', 'msp-warn', part) : part);
                });
            }
            if (row.regionsPartial) text.append(text.childNodes.length ? ' · ' : '', h('span', 'msp-warn', s.regPartial));
            line.appendChild(text);
            if (canDrop && row.regions?.length) {
                const b = button(off ? s.regBack : s.regRemove, 'link-button msp-reg-toggle', () => drop(row.id, { regions: off ? undefined : 'all' }));
                b.dataset.part = 'frames';
                line.appendChild(b);
            }
            return line;
        };

        /** The rows as they are drawn with frames (199): with a research that writes them; Unassigned stays as it was. */
        const rich = () => framesOn() && tab !== 'unassigned';
        const titleOf = (row: SortRow): string => row.title && (row.title.human === undefined || choices.get(row.id)?.use?.title)
            ? row.title.proposed : (row.title?.human ?? row.item?.title ?? row.id);
        /** A proposed date or kind that an acceptance would write (a person's own stays: fieldLine says it). */
        const proposedField = (row: SortRow, name: 'title' | 'date' | 'kind'): string | null => {
            const f = row[name] as { proposed: string; human?: string } | undefined;
            return f && (f.human === undefined || choices.get(row.id)?.use?.[name]) ? f.proposed : null;
        };
        /**
         * × at a part of the proposal; once taken off it stays there struck through with Put back (199 §4). `part` names
         * it across redraws, so the focus stays on it.
         */
        const partBtn = (part: string, off: boolean, removeLabel: string, name: string, run: (off: boolean) => void, cls = 'msp-chip-x'): HTMLElement => {
            const b = off ? button(s.putBack, 'link-button msp-back', () => run(false)) : button('×', cls, () => run(true));
            b.setAttribute('aria-label', off ? s.putBackOf(name) : removeLabel);
            b.dataset.part = part;
            return b;
        };

        /** The parts of a row as chips; `all`: also the people of a big group a phone says in one line. */
        const chipsEl = (row: SortRow, all = false): HTMLElement | null => {
            const state = decided[row.id];
            const full = rich();
            const gone = dropped.get(row.id);
            const canDrop = tab === 'proposals' && !state;
            const chips = h('div', 'msp-chips');
            const put = (cls: string, label: string, part: string, o: { off: boolean; can: boolean; run: (off: boolean) => void; lead?: HTMLElement | null; name?: string; remove?: string; pre?: string }) => {
                // Taken off and decided: it was not written, nothing to say.
                if (o.off && !o.can) return;
                const chip = h('span', `msp-chip ${cls}${o.off ? ' is-gone' : ''}`);
                if (o.lead) chip.appendChild(o.lead);
                if (o.pre) chip.append(h('span', 'msp-chip-label', o.pre), document.createTextNode(' '));
                chip.appendChild(h('span', 'msp-chip-text', label));
                if (o.can) chip.appendChild(partBtn(part, o.off, o.remove ?? s.removeLink(o.name ?? label), o.name ?? label, o.run));
                chips.appendChild(chip);
                return chip;
            };
            if (full) {
                const date = proposedField(row, 'date');
                const kind = proposedField(row, 'kind');
                if (date) put('is-date', materialDate(date), 'date', { off: !!gone?.date, can: canDrop, run: off => drop(row.id, { date: off || undefined }) });
                if (kind) put('is-kind', kindText(kind), 'kind', { off: !!gone?.kind, can: canDrop, run: off => drop(row.id, { kind: off || undefined }) });
            }
            const links = full ? [...row.chips.filter(c => c.kind === 'event'), ...row.chips.filter(c => c.kind !== 'event')] : row.chips;
            for (const c of links) {
                const key = sortLinkKey(c.link);
                const off = !!gone?.links?.has(key);
                if (off && !full) continue;
                const face = full && !off && c.kind === 'person' && c.person
                    ? row.regions?.find(x => x.suggestPersonId === c.person && x.confidence !== 'low' && x.suggestSure === 'high' && !regionOff(gone, x.id)) : undefined;
                const chip = put(`is-${c.kind}${c.place || c.person || c.house ? '' : ' is-unknown'}`, chipLabel(c), `link:${key}`, {
                    off, can: canDrop && framesOn(), lead: face ? sortHeadThumb(thumb(row), face) : null,
                    run: x => {
                        const now = new Set(dropped.get(row.id)?.links ?? []);
                        if (x) now.add(key); else now.delete(key);
                        drop(row.id, { links: now });
                    },
                });
                // Not in the tree: said in words, the research's number at the pointer.
                if (chip && !c.place && !c.newSource) chip.title = c.link.ref;
            }
            // The proposal's own chips (§10): × takes one off while the proposal is open.
            const own = (cls: string, label: string, text: string, which: 'back' | 'portrait', lead?: HTMLElement) => {
                const off = !!gone?.[which];
                if (off && !full) return;
                const chip = put(cls, text, which, { off, can: canDrop, lead, pre: label, name: label.replace(/:$/, ''), run: x => drop(row.id, { [which]: x || undefined }) });
                if (chip) chip.dataset.chip = which;
            };
            if (row.back) own('is-back', s.rubChip, row.back.item.name, 'back', previewEl(mc, row.back.item, 'msp-chip-thumb'));
            if (row.portrait) own('is-person', s.portraitChip, row.portrait.name, 'portrait');
            // Whom an unsure name says: only said, nothing is written of it.
            if (full && !state) for (const ref of sortRegionSummary(row, gone, choices.get(row.id)).maybe) {
                const chip = h('span', 'msp-chip is-person is-maybe');
                chip.append(h('span', 'msp-chip-label', s.maybe), document.createTextNode(' '), h('span', 'msp-chip-text', tree.person(ref)?.name ?? this.materialSortUnknown(ref)));
                chips.appendChild(chip);
            }
            if (!chips.childElementCount) return null;
            if (full && !all && sortRowBig(row)) {
                const people = [...chips.querySelectorAll('.is-person:not(.is-gone):not(.is-maybe) > .msp-chip-text')].map(x => x.textContent ?? '');
                if (people.length > 1) {
                    chips.classList.add('is-big');
                    chips.appendChild(h('span', 'msp-names', people.join(', ')));
                }
            }
            return chips;
        };

        /** Accept, Edit, Reject of a row that waits. */
        const actsEl = (row: SortRow): HTMLElement => {
            const acts = h('div', 'msp-acts');
            acts.append(
                button(s.accept, 'is-primary msp-accept', () => void acceptRow(row.id)),
                button(s.edit, 'msp-edit', () => { zoomed = null; editing = row.id; focusId = row.id; draw(); }),
                button(s.reject, 'msp-reject', () => reject(row.id)),
            );
            if (regionsOnly) acts.querySelector('.msp-edit')?.remove();
            return acts;
        };
        /** The row after this one (else the one before it): where the focus goes once this one is decided. */
        const beside = (id: string): string | null => {
            const all = open();
            const i = all.findIndex(x => x.id === id);
            return all[i + 1]?.id ?? all[i - 1]?.id ?? null;
        };
        const focusRow = () => {
            if (zoomed) { zoom.focus(); return; }
            list.querySelector<HTMLElement>(`.msp-row[data-id="${CSS.escape(focusId ?? '')}"]`)?.focus();
        };
        /** One row accepted: the next one follows, in the list as with the photo enlarged. */
        const acceptRow = async (id: string): Promise<void> => {
            const next = beside(id);
            const was = zoomed;
            await accept([id]);
            if (!decided[id] || (dialog.box.contains(document.activeElement) && !(document.activeElement as HTMLElement).closest('.msp-row, .msp-zoom'))) return;
            focusId = next;
            if (was) { zoomed = next; draw(); }
            focusRow();
        };
        const reject = (id: string) => {
            const next = beside(id);
            const inZoom = !!zoomed;
            const went = () => {
                focusId = next;
                if (inZoom) zoomed = next;
                draw();
                focusRow();
            };
            // Frames proposed on the photo itself are turned down there: they would wait in the archive again.
            if (regionsOnly) {
                void (async () => {
                    await accept([id], 'rejected');
                    if (decided[id]) went();
                })();
                return;
            }
            decided[id] = 'rejected';
            refusedWhy.delete(id);
            selected.delete(id);
            remember();
            tell([id], 'refused');
            went();
        };

        const rowEl = (row: SortRow): HTMLElement => {
            const item = row.item;
            const p = row.proposal;
            const full = rich();
            const el = h('div', `msp-row${tab === 'proposals' ? '' : ' is-nocheck'}${full ? ' is-reg' : ''}`);
            el.setAttribute('role', 'listitem');
            el.dataset.id = row.id;
            el.tabIndex = focusId === row.id ? 0 : -1;
            const use = choices.get(row.id)?.use ?? {};
            const titleShown = titleOf(row);
            el.setAttribute('aria-label', s.rowLabel(titleShown));
            const state = decided[row.id];
            if (tab === 'proposals') {
                const cb = h('input', 'msp-check');
                cb.type = 'checkbox';
                cb.checked = selected.has(row.id);
                cb.tabIndex = -1;
                cb.setAttribute('aria-label', s.rowLabel(titleShown));
                cb.addEventListener('change', () => { if (cb.checked) selected.add(row.id); else selected.delete(row.id); drawFoot(); });
                el.appendChild(cb);
            }
            const photo = !!item && materialType(item.mime, item.name) === 'image';
            el.appendChild(full ? sortPhotoThumb(row, thumb(row), s, titleShown, dropped.get(row.id), photo && tab === 'proposals' && !state ? () => zoomIn(row.id) : null) : thumb(row));
            const main = h('div', 'msp-main');
            if (editing === row.id && tab === 'proposals') {
                main.appendChild(editForm(row));
            } else {
                const back = backOn(row) ? row.back! : null;
                const conf = p ? h('span', `msp-conf is-${p.sure}`, s.conf[p.sure === 'medium' ? 'medium' : p.sure]) : null;
                const flag = row.unrelated ? h('span', 'msp-flag is-unrelated', strings.materials.reason.unrelated) : null;
                if (full) {
                    // The title with its ×, the file's name and how sure the agent is on one line (199 §4).
                    const head = h('div', 'msp-head');
                    const off = !!dropped.get(row.id)?.title;
                    const proposed = proposedField(row, 'title') !== null;
                    head.appendChild(h('div', `msp-title${off && !state ? ' is-gone' : ''}`, titleShown));
                    if (proposed && tab === 'proposals' && !state) head.appendChild(partBtn('title', off, s.removeTitle, titleShown, x => drop(row.id, { title: x || undefined }), 'msp-x'));
                    const only = !regionsOnly && sortRowFramesOnly(row);
                    const file = h('span', 'msp-file');
                    const bits: Array<string | HTMLElement> = [];
                    if (item && back) bits.push(s.rubFiles(item.name, back.item.name), s.twoSides);
                    else if (item && item.name !== titleShown) bits.push(item.name);
                    if (only) bits.push(s.sortedBefore);
                    if (flag) bits.push(flag);
                    if (conf && !only) bits.push(conf);
                    bits.forEach((x, i) => file.append(i ? ' · ' : '', x));
                    if (bits.length) head.appendChild(file);
                    main.appendChild(head);
                    if (sortRowFramesOnly(row) && item?.titled) main.appendChild(h('div', 'msp-kept', s.humanKept.title));
                } else {
                    main.appendChild(h('div', 'msp-title', titleShown));
                    if (item && back) main.appendChild(h('div', 'msp-file', s.rubFiles(item.name, back.item.name)));
                    else if (item && item.name !== titleShown) main.appendChild(h('div', 'msp-file', item.name));
                    const meta = h('div', 'msp-meta');
                    const date = row.date && (row.date.human === undefined || use.date) ? row.date.proposed : row.date?.human;
                    const kind = row.kind && (row.kind.human === undefined || use.kind) ? row.kind.proposed : row.kind?.human;
                    const bits = [date ? materialDate(date) : '', kind ? kindText(kind) : '', back ? s.twoSides : ''].filter(Boolean);
                    if (bits.length) meta.appendChild(document.createTextNode(`${bits.join(' · ')} · `));
                    if (flag) meta.append(flag, ' · ');
                    if (conf) meta.appendChild(conf);
                    main.appendChild(meta);
                }
                for (const line of [fieldLine(row, 'title', v => v), fieldLine(row, 'date', v => v ? materialDate(v) : v), fieldLine(row, 'kind', kindText)]) if (line) main.appendChild(line);
                const chips = chipsEl(row);
                if (chips) main.appendChild(chips);
                const frames = framesLine(row, !state);
                if (frames) main.appendChild(frames);
                if (p?.why) main.appendChild(h('div', 'msp-why', tab === 'unassigned' ? `${s.unassignedWhy}: ${p.why}` : p.why));
                if (full && !regionsOnly && !photo && item && job.what?.includes('regions')) main.appendChild(h('div', 'msp-why msp-notphoto', s.notPhoto));
                const un = tab === 'unassigned' && !p ? unproposed.get(row.id) : undefined;
                if (un) {
                    main.appendChild(h('div', 'msp-why msp-unproposed', s.unproposed[un.why]));
                    if (un.said) {
                        const said = h('div', 'msp-why msp-said', un.said);
                        said.title = un.said;
                        main.appendChild(said);
                    }
                }
            }
            // Not written in the research, and why; a back side's under its front (it has no row of its own).
            for (const [id, name] of [[row.id, ''], [row.back?.id ?? '', row.back?.item.name ?? '']]) {
                const why = id && editing !== row.id ? refusedWhy.get(id) : undefined;
                if (why) main.appendChild(h('div', 'msp-why msp-refused', name ? `${name}: ${why}` : why));
            }
            el.appendChild(main);
            const acts = tab === 'proposals' && editing !== row.id ? actsEl(row) : h('div', 'msp-acts');
            if (tab === 'unassigned' && row.unrelated && item) {
                const can = hideCan();
                if (item.hidden) {
                    acts.appendChild(h('span', 'msp-state is-hidden', strings.materials.hiddenLabel[item.hidden.reason ?? 'none'] ?? strings.materials.hiddenLabel.none));
                    if (can) {
                        const back = button(strings.materials.restore, 'msp-restore', () => { this.materialAction('restore', [item], { where: 'window' }); });
                        back.disabled = can === 'off';
                        acts.appendChild(back);
                    }
                } else if (can && sortUnrelatedHideable([row]).length) {
                    const one = button(strings.materials.hide, 'msp-hide', () => hide([item]));
                    one.disabled = can === 'off';
                    acts.appendChild(one);
                }
            } else if (tab === 'done' && state) {
                acts.appendChild(h('span', `msp-state is-${state}`, state === 'accepted' ? s.accepted : s.rejected));
                // A rejected row comes back to the proposals; an accepted one is written back as it was, then comes back too.
                if (parseSortRevert(reverts[row.id])) acts.appendChild(button(s.undoRow, 'msp-undo', () => void revert([row.id])));
                else if (state === 'rejected') acts.appendChild(button(s.undoRow, 'msp-undo', () => { delete decided[row.id]; remember(); tell([row.id], 'open'); draw(); }));
            }
            el.appendChild(acts);
            return el;
        };

        const editForm = (row: SortRow): HTMLElement => {
            const form = h('div', 'msp-edit-form');
            const use = choices.get(row.id)?.use ?? {};
            const gone = dropped.get(row.id);
            const cur = (name: 'title' | 'date' | 'kind', fallback: string | undefined) => {
                const f = row[name] as { proposed: string; human?: string } | undefined;
                // What was taken off is not offered again: the file's own value stands there.
                if (f && gone?.[name]) return f.human ?? fallback ?? '';
                return f ? (f.human !== undefined && !use[name] ? f.human : f.proposed) : fallback ?? '';
            };
            const input = (label: string, value: string, cls: string): HTMLInputElement => {
                const wrap = h('label', 'msp-field');
                wrap.appendChild(h('span', 'msp-field-label', label));
                const el = h('input', cls);
                el.type = 'text';
                el.value = value;
                wrap.appendChild(el);
                form.appendChild(wrap);
                return el;
            };
            const title = input(s.fTitle, cur('title', row.item?.titled ? row.item.title : ''), 'msp-edit-title');
            const dateWas = cur('date', row.item?.date);
            const date = input(s.fDate, materialDateForInput(dateWas), 'msp-edit-date');
            const kindWrap = h('label', 'msp-field');
            kindWrap.appendChild(h('span', 'msp-field-label', s.fKind));
            const kind = h('select', 'msp-edit-kind');
            const kinds: Array<MaterialKind | ''> = ['', 'photo', 'document', 'record', 'other'];
            const kindNow = cur('kind', row.item?.kind);
            for (const k of kinds) {
                const o = h('option', '', kindText(k));
                o.value = k;
                o.selected = k === kindNow;
                kind.appendChild(o);
            }
            kindWrap.appendChild(kind);
            form.appendChild(kindWrap);
            let chips: SortChip[] = row.chips.filter(c => !dropped.get(row.id)?.links?.has(sortLinkKey(c.link)));
            const chipBox = h('div', 'msp-chips');
            const drawChips = () => {
                chipBox.replaceChildren(...chips.map((c, i) => {
                    const chip = h('span', `msp-chip is-${c.kind}`, chipLabel(c));
                    const x = button('×', 'msp-chip-x', () => { chips = chips.filter((_, j) => j !== i); drawChips(); });
                    x.setAttribute('aria-label', s.removeLink(chipLabel(c)));
                    chip.appendChild(x);
                    return chip;
                }));
            };
            drawChips();
            form.appendChild(chipBox);
            // + Person… (13g): a person of the tree, as Link to… picks one.
            const addPerson = button(s.addPerson, 'is-link msp-add-person', () => {
                if (form.querySelector('#msp-person-picker')) return;
                const host = h('div', 'msp-person-pick');
                host.id = 'msp-person-picker';
                addPerson.after(host);
                const picker = new PersonPicker({
                    containerId: host.id,
                    placeholder: strings.materials.attachPersonPh,
                    showBirthYear: true,
                    persons: DataManager.getAllPersons().filter(p => !p.isPlaceholder),
                    onSelect: (id) => {
                        host.remove();
                        if (!chips.some(c => c.kind === 'person' && c.place && 'personId' in c.place && c.place.personId === id)) {
                            const ref = researchPersonRef(DataManager.getPerson(id)?.refn) ?? null;
                            chips = [...chips, { link: { type: 'person', ref: ref ?? '' }, kind: 'person', person: ref, place: { personId: id }, label: personName(id) }];
                            drawChips();
                        }
                        addPerson.focus();
                    },
                });
                picker.focusInput();
            });
            form.appendChild(addPerson);
            const shown = { title: title.value, date: date.value, kind: kind.value };
            const save = () => {
                // Taken off and left as it was: still not written. Filled in by hand: written.
                if (gone) dropped.set(row.id, { ...gone, title: gone.title && title.value === shown.title || undefined, date: gone.date && date.value === shown.date || undefined, kind: gone.kind && kind.value === shown.kind || undefined });
                choices.set(row.id, { ...choices.get(row.id), edit: { title: title.value.trim(), date: date.value === shown.date ? dateWas : materialDateFromInput(date.value) ?? date.value.trim(), kind: kind.value as MaterialKind | '', chips } });
                editing = null;
                void acceptRow(row.id);
            };
            const go = button(s.acceptEdited, 'is-primary msp-accept-edited', save);
            form.appendChild(go);
            form.addEventListener('keydown', e => {
                if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement) && !(e.target as HTMLElement).closest('.msp-person-pick')) { e.preventDefault(); e.stopPropagation(); save(); }
            });
            setTimeout(() => title.focus(), 0);
            return form;
        };

        /** What accepting all that waits writes (199 §5); without frames in play the sentence of before. */
        const sumText = (): string => {
            const all = open();
            const framed = framesOn() && (regionsOnly || !!job.what?.includes('regions') || all.some(x => x.regions?.length));
            const sum = framesOn() ? sortAcceptSum(all, id => choices.get(id), id => dropped.get(id)) : null;
            return [framed && sum?.files ? s.acceptSum(sum.files, sum.frames, sum.names, sum.photos) : s.write,
                framed && sum?.unsure ? s.acceptLow(sum.unsure) : '', sum?.gone ? s.acceptGone : ''].filter(Boolean).join(' ');
        };

        const drawFoot = () => {
            const n = open().length;
            // The end (spec 102 §5): closing the window closes the proposal, Close is the one action.
            const end = n === 0 && !running(jobNow());
            write.textContent = end ? s.endFoot : sumText();
            // One line on a phone held sideways: the whole sentence on hover and to a reader.
            write.title = write.textContent;
            closeLink.hidden = end || regionsOnly;
            closeBtn.classList.toggle('is-primary', end);
            accAll.textContent = s.acceptAll(n);
            accAll.disabled = tab !== 'proposals' || n === 0;
            accSel.textContent = s.acceptSel(selected.size);
            accSel.disabled = tab !== 'proposals' || selected.size === 0;
            accSel.hidden = accAll.hidden = tab !== 'proposals' || end;
        };

        /**
         * The end of the proposal (spec 102 §5): what was done, what is left
         * in the archive (Sort the next…), what the agent left unassigned.
         * In place of the empty list; the tab stays where it is.
         */
        /** Frames confirmed here, by row; after a reload what was taken off is not known, so then they are not counted. */
        const framesOf = new Map<string, number>();
        const framesDone = (): number => {
            const all = done().filter(x => decided[x.id] === 'accepted' && x.regions?.length);
            return all.every(x => framesOf.has(x.id)) ? all.reduce((n, x) => n + framesOf.get(x.id)!, 0) : 0;
        };
        const endEl = (): HTMLElement => {
            const a = done().filter(x => decided[x.id] === 'accepted').length;
            const rj = done().length - a;
            const box = h('div', 'msp-end');
            const head = h('div', 'msp-end-head');
            // A run still at work (spec 102 §3, §5): what is done so far, and that more proposals will come.
            const v = running(jobNow()) ? runNow() : null;
            if (v) {
                head.append(h('h3', 'msp-end-title', s.endSoFar(a, rj)), h('p', 'msp-end-sub', s.endRunSoFar(v.done.length, v.batches, rows.length)));
                const sec = h('div', 'msp-end-sec');
                const line = h('div', 'msp-run msp-end-run');
                line.innerHTML = runInner(v, s.moreComing(v.batch, v.batches));
                sec.append(line, h('p', 'mdlg-note', s.runNote));
                box.append(head, sec);
                return box;
            }
            head.append(h('h3', 'msp-end-title', framesDone() ? s.endTitleR(a, rj, framesDone()) : s.endTitle(a, rj, unassigned.length)));
            if (!regionsOnly) head.appendChild(h('p', 'msp-end-sub', endRunText()));
            box.appendChild(head);
            if (regionsOnly) return box;
            const now = this.materialsContext();
            const gate = this.materialSortGate();
            const readOnly = DataManager.isReadOnly();
            // What "Sort the next" takes: as the strip counts it, without the files this proposal leaves unassigned.
            const next = this.materialSortNext([...this.materialSortItemMap(mc.treeId).values()], { alsoLeft: unassigned.map(x => x.id) }).send;
            const items = unassigned.map(x => x.item).filter((i): i is MaterialItem => !!i && !i.hidden);
            const sec = (line: string, note?: string): { el: HTMLElement; acts: HTMLElement } => {
                const el = h('div', 'msp-end-sec');
                el.appendChild(h('p', 'msp-end-line', line));
                if (note) el.appendChild(h('p', 'mdlg-note', note));
                const acts = h('div', 'msp-end-acts');
                el.appendChild(acts);
                box.appendChild(el);
                return { el, acts };
            };
            if (next.length && gate && gate !== 'older' && !readOnly) {
                const { acts } = sec(s.restLine(next.length), s.restNote);
                const fifty = !now?.caps.sortRun && next.length > SORT_MAX_FILES;
                const label = fifty ? s.olderNext : s.sortNextN(next.length);
                const go = button(label, 'is-primary msp-sort-next', () => {
                    // Closing the window closes the proposal (nothing waits), then the dialog opens.
                    dialog.close();
                    const rNow = this.materialSortRemembered();
                    if (rNow && sortKey(rNow) === sortKey(r)) this.materialSortForget();
                    this.openSortDialog({ items: next, batch: null, whole: true });
                });
                go.innerHTML = researchBridgeActionLabel(label, 'material-sort');
                if (gate === 'offRun') { go.disabled = true; go.title = s.offRun; }
                acts.appendChild(go);
                if (fifty) acts.appendChild(h('p', 'mdlg-note', s.olderRun));
            }
            const known = [...this.materialSortItemMap(mc.treeId).values()];
            // Optional: the heads this proposal left without a name (199 §7).
            const went = new Set(r.run ? r.run.batches.flat() : r.files);
            const whose = known.filter(i => !!i.file && went.has(i.file.id));
            const nameless = this.photoWhoCount(whose);
            if (nameless) {
                sec(strings.materials.who.offer(nameless), strings.materials.who.offerNote)
                    .acts.appendChild(button(strings.materials.who.title, 'msp-who', () => { dialog.close(); this.openPhotoWho(whose); }));
            }
            // The copies of the files sent that were not sent themselves (§2, §5): hidden as duplicates from here.
            const copyOf = this.materialSortMarks(known).copyOf;
            const copies = known.filter(i => !i.hidden && !!i.file && went.has(copyOf.get(i.file.id) ?? '') && !i.attachment?.places?.length);
            if (copies.length) {
                const { acts } = sec(s.copiesLine(copies.length));
                const can = readOnly ? null : hideCan();
                if (can) {
                    const b = button(s.hideCopies(copies.length), 'msp-hide-copies', () => hide(copies, 'duplicate'));
                    b.disabled = can === 'off';
                    acts.appendChild(b);
                } else acts.remove();
            }
            if (unassigned.length) {
                // Those the research did not judge (left out, not read) go to the agent again (sortLeftIds): said so (spec 147 K6).
                const again = unassigned.filter(x => { const w = unproposed.get(x.id)?.why; return w === 'left-out' || w === 'reader-failed'; }).length;
                const note = !again ? s.leftNote : again === unassigned.length ? s.leftNoteAgain : s.leftNoteSome(again);
                const { el, acts } = sec(s.leftLine(unassigned.length), note);
                if (!next.length) el.insertBefore(h('p', 'mdlg-note msp-end-nothing', s.nothingLeft), el.firstChild);
                if (items.length && materialsWindowOpen()) {
                    acts.appendChild(button(s.reviewByHand(items.length), `msp-review${next.length ? '' : ' is-primary'}`, () => { dialog.close(); this.mwReview(items); }));
                }
                const unrelated = sortUnrelatedHideable(unassigned);
                const can = hideCan();
                if (unrelated.length && can) {
                    const all = button(s.hideUnrelated(unrelated.length), 'msp-hide-unrelated', () => hide(unrelated));
                    all.disabled = can === 'off';
                    acts.appendChild(all);
                }
                if (!acts.childElementCount) acts.remove();
            } else if (!next.length) {
                sec(s.allSorted).acts.remove();
            }
            return box;
        };

        const drawTabs = () => {
            const counts = { proposals: open().length, unassigned: unassigned.length, done: done().length };
            const had = (tabs.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.tab : null) ?? null;
            tabs.replaceChildren(...(['proposals', 'unassigned', 'done'] as const).map(t => {
                const b = button(s.tabs[t](counts[t]), `msp-tab sel-tab${t === tab ? ' is-active' : ''}`, () => { tab = t; editing = null; focusId = null; moreHide(); draw(); });
                b.setAttribute('role', 'tab');
                b.dataset.tab = t;
                b.setAttribute('aria-selected', String(t === tab));
                return b;
            }));
            if (had) tabs.querySelector<HTMLElement>(`[data-tab="${had}"]`)?.focus();
        };
        const draw = () => {
            if (zoomed && (tab !== 'proposals' || editing || !open().some(x => x.id === zoomed))) zoomed = null;
            // The part of a row the focus is on (×, Put back, the photo) keeps it across the redraw.
            const at = document.activeElement instanceof HTMLElement && dialog.box.contains(document.activeElement) ? document.activeElement.closest<HTMLElement>('[data-part]') : null;
            const part = at?.dataset.part;
            const partIn = (box: HTMLElement | null | undefined) => part ? box?.querySelector<HTMLElement>(`[data-part="${CSS.escape(part)}"]`) ?? null : null;
            tabs.hidden = !!zoomed;
            list.hidden = !!zoomed;
            zoom.el.hidden = !zoomed;
            dialog.box.classList.toggle('is-zoom', !!zoomed);
            if (zoomed) {
                const hadUnder = !!at && zoom.el.contains(at);
                zoom.show(open().find(x => x.id === zoomed)!);
                if (hadUnder) partIn(zoom.el)?.focus();
                drawFoot();
                drawRun();
                return;
            }
            drawTabs();
            const shown = tab === 'proposals' ? open() : tab === 'unassigned' ? unassigned : done();
            // "N proposals from batch b arrived" goes once the proposals it points to are handled (spec 102 §3).
            if (moreFirst && !open().some(x => x.id === moreFirst)) moreHide();
            if (!focusId || !shown.some(x => x.id === focusId)) focusId = shown[0]?.id ?? null;
            const children: HTMLElement[] = [];
            if (tab === 'unassigned' && unassigned.length) {
                const head = h('div', 'msp-unassigned-head');
                head.appendChild(h('p', 'mdlg-note', s.unassignedNote));
                const items = unassigned.map(x => x.item).filter((i): i is MaterialItem => !!i && !i.hidden);
                const acts = h('div', 'msp-unassigned-acts');
                const unrelated = sortUnrelatedHideable(unassigned);
                const can = hideCan();
                if (unrelated.length && can) {
                    const all = button(s.hideUnrelated(unrelated.length), 'msp-hide-unrelated', () => hide(unrelated));
                    all.disabled = can === 'off';
                    acts.appendChild(all);
                }
                if (items.length && materialsWindowOpen()) {
                    acts.appendChild(button(s.reviewByHand(items.length), 'msp-review', () => { dialog.close(); this.mwReview(items); }));
                }
                if (acts.childElementCount) head.appendChild(acts);
                children.push(head);
            }
            // Frames were asked for and no photo has any (199 §8).
            if (tab === 'proposals' && shown.length && framesOn() && !regionsOnly && job.what?.includes('regions') && !running(jobNow())
                && !rows.some(x => x.regions?.length || x.regionsPartial || x.framesRefused)) children.push(h('p', 'msp-empty msp-noregions', s.noRegions));
            children.push(...shown.map(rowEl));
            // The end (spec 102 §5); a run still at work: what is done so far and that more will come (§3).
            if (!shown.length) children.push(tab === 'proposals' && (!running(jobNow()) || r.run?.id) ? endEl() : h('p', 'msp-empty', s.empty));
            list.replaceChildren(...children);
            drawnKey = shownKey();
            drawFoot();
            drawRun();
            if (editing) return;
            const f = list.querySelector<HTMLElement>(`.msp-row[data-id="${CSS.escape(focusId ?? '')}"]`);
            if (f && (at ? !dialog.box.contains(document.activeElement) || document.activeElement === dialog.box : list.contains(document.activeElement))) (partIn(f) ?? f).focus();
        };

        /** An acceptance is being written (minutes, with a research at work): another one waits for its end. */
        let accepting = false;
        const accept = async (ids: string[], how: 'accepted' | 'rejected' = 'accepted') => {
            if (accepting) return;
            accepting = true;
            try { await acceptNow(ids, how); } finally { accepting = false; }
        };
        /** Why the research did not write a file's part of an acceptance (`material.save`, 1224): said at its row until it is tried again. */
        const refusedWhy = new Map<string, string>();
        const whyNot = (row: SortRow, res: Exclude<SaveResult, { ok: true }> | { error: MaterialError }): string => {
            const agent = this.materialsContext()?.agent ?? mc.agent;
            if ('error' in res) return res.error.kind === 'down' ? s.whyLost : materialErrorText(res.error, agent);
            if (res.code === 'material.person') {
                const id = typeof res.params?.id === 'string' ? res.params.id : '';
                const chip = row.chips.find(c => c.kind === 'person' && c.person === id);
                return s.whyPerson((chip?.place ? chip.label : nameWithoutYears(cachedMaterialList(mc.treeId)?.people[id] ?? '')) || id);
            }
            if (res.code === 'material.house') {
                const id = typeof res.params?.id === 'string' ? res.params.id : '';
                return s.whyHouse(this.materialSortHouse(id) ?? id);
            }
            if (res.code === 'material.regions-changed') return s.whyFrames;
            if (res.code === 'material.not-image') return s.whyNotImage;
            if (res.code === 'material.sort') return s.whySort;
            if (res.code === 'material.date') return s.whyDate;
            if (res.code === 'material.file') return materialErrorText({ kind: 'file', status: 404 }, agent);
            return res.said ?? strings.materials.errGeneric;
        };
        const personOfRef = (ref: string) => tree.person(ref)?.id;
        const acceptNow = async (ids: string[], how: 'accepted' | 'rejected') => {
            const picked = ids.map(id => assigned.find(x => x.id === id)).filter((x): x is SortRow => !!x && !decided[x.id]);
            if (!picked.length) return;
            // A back side is written with its front, as a row of its own (§10); it is never decided by itself.
            const backIds = new Set<string>();
            const frames = framesOn();
            /** An older research gets what it always got: no name of the sorting. */
            const written = (w: SortWrite | null): SortWrite | null => { if (w && !frames) delete w.sort; return w; };
            const writes = picked.flatMap(x => {
                const front = { row: x, w: written(sortWrite(x, choices.get(x.id), how === 'rejected' ? { regions: 'all' } : dropped.get(x.id))) };
                const b = backOn(x) && !decided[x.back!.id] ? sortBackRow(x, s.rubSuffix, choices.get(x.id), dropped.get(x.id)) : null;
                // A portrait needs the file in the tree, at its person.
                const pid = portraitOn(x) ? x.portrait!.person : null;
                if (pid && front.w && !front.w.places.some(pl => 'personId' in pl && pl.personId === pid && !pl.fact && !pl.eventId)) {
                    front.w.places.push({ personId: pid, by: 'agent' });
                }
                if (!b) return [front];
                backIds.add(b.row.id);
                return [front, { row: b.row, w: written(sortWrite(b.row, b.choice)) }];
            });
            for (const x of writes) refusedWhy.delete(x.row.id);
            const ok = new Set<string>(writes.filter(x => !x.w && !backIds.has(x.row.id)).map(x => x.row.id));
            const readOnly = DataManager.isReadOnly();
            const byOf = (row: SortRow): 'user' | 'agent' => choices.get(row.id)?.edit?.chips ? 'user' : 'agent';
            let refused = 0;
            const now = this.materialsContext();
            // Material outside the tree: its details and people through the bridge; what the research's
            // assign does not carry (an event, a couple, a source) makes it a file of the tree (§4).
            const staged: Array<{ row: SortRow; w: SortWrite; rv: SortRevert; id: string | null; record: Omit<Attachment, 'id' | 'places'> | null }> = [];
            /** The files as the research's answers to these writes have them: what their file of the tree takes (1128). */
            const answered = new Map<string, MaterialFile>();
            // The research's part of all the rows in one write (`material.save`): each file whole or not at all.
            // One the tree has to take too and cannot now (followed live) is not begun when it could not be finished (199).
            const treeShut = (w: SortWrite) => frames && readOnly && !w.mediaId && !!(w.places.length || w.newSources.length);
            const partOf = (row: SortRow, w: SortWrite | null): SaveItem | null => {
                const id = w?.mediaId ? w.researchId : w?.fileId;
                if (!w || !id || treeShut(w)) return null;
                const has = row.item ? researchPersonsOf(row.item) : [];
                const add = w.persons.filter(p => !has.includes(p));
                const item: SaveItem = { id, ...(w.title ? { title: w.title.value } : {}), ...(w.kind ? { kind: w.kind.value } : {}),
                    ...(w.date ? { date: w.date.value } : {}), ...(add.length ? { add } : {}),
                    ...(w.houses?.length ? { addHouses: w.houses } : {}),
                    ...(w.regions ? { regions: w.regions, regionsBase: w.regionsBase ?? '' } : {}), ...(w.sort ? { sort: w.sort } : {}) };
                return saveItemSays(item) ? item : null;
            };
            let saved: Awaited<ReturnType<typeof this.writeMaterialSave>>['results'] | null = null;
            if (now?.base && now.caps.bridgeUp && now.caps.save) {
                const items = writes.flatMap(x => partOf(x.row, x.w) ?? []);
                saved = new Map();
                if (items.length) {
                    dialog.busy(true, strings.busy.saving);
                    const res = await this.writeMaterialSave(now, items);
                    saved = res.results;
                    for (const f of res.files) answered.set(f.id, f);
                }
            }
            // Frames the research did not take (199): the row goes on without them, the file list is read anew.
            const refusedFrames = (row: SortRow, code: string) => {
                const next = sortRowRefused(row, code);
                if (next && backIds.has(row.id)) {
                    const front = rows.find(x => x.back?.id === row.id);
                    if (front) { const { backSort: _b, ...rest } = front; putRow(rest); }
                } else if (next) putRow(next);
                if (code === 'material.regions-changed') void this.mwLoad();
            };
            /** The research's part of a row: its details (`/material/edit`) and people (`/material/assign`); `rv` gets what undoes it. */
            const bridgeWrite = async (row: SortRow, w: SortWrite, fileId: string, rv: SortRevert): Promise<boolean> => {
                if (!now?.base || !now.caps.bridgeUp) return false;
                if (saved) {
                    const res = saved.get(fileId);
                    if (!res) return true;
                    if (!res.ok) {
                        refusedWhy.set(row.id, whyNot(row, res));
                        if ('code' in res) refusedFrames(row, res.code);
                        return false;
                    }
                    Object.assign(rv, sortRevertOf(res));
                    return true;
                }
                const edit: EditRequest = { ids: [fileId] };
                if (w.title) edit.title = w.title.value;
                if (w.kind) edit.kind = w.kind.value;
                if (w.date) edit.date = w.date.value;
                if (Object.keys(edit).length > 1) {
                    if (!now.caps.edit) return false;
                    const res = await this.writeMaterialEdit(now, edit);
                    if (!res.ok) return false;
                    for (const f of res.value.files) answered.set(f.id, f);
                    const was = res.value.was[fileId] ?? {};
                    rv.was = {};
                    for (const k of ['title', 'kind', 'date'] as const) if (edit[k] !== undefined) rv.was[k] = (was[k] as string | undefined) ?? '';
                }
                if (w.persons.length) {
                    // The research's own people: those only at the tree's file are not the research's yet (spec 147 K3).
                    const has = row.item ? researchPersonsOf(row.item) : [];
                    const added = w.persons.filter(p => !has.includes(p));
                    if (!now.caps.assign) return false;
                    if (added.length) {
                        const res = await this.writeAssign(now, { files: [fileId], add: added });
                        if (!res.ok) return false;
                        for (const f of res.value.files) answered.set(f.id, f);
                        rv.persons = added;
                    }
                }
                return true;
            };
            // Files are written one after another: how far it is, a back side with its front (Saving 5 of 18…).
            const toWrite = new Set(writes.filter(x => x.w && !backIds.has(x.row.id)
                && (x.w.mediaId ? x.w.researchId && now?.base && now.caps.bridgeUp : x.w.fileId)).map(x => x.row.id));
            let at = 0;
            const saving = (id?: string) => {
                if (saved) return;
                if (id && toWrite.has(id)) at++;
                dialog.busy(true, toWrite.size > 1 ? strings.live.bulkSaving(Math.max(at, 1), toWrite.size) : strings.busy.saving);
            };
            saving();
            for (const { row, w } of writes) {
                if (!w || w.mediaId || !w.fileId) continue;
                saving(row.id);
                if (!now?.base || !now.caps.bridgeUp || treeShut(w)) {
                    if (sortWriteWhole(w) && !treeShut(w)) refusedWhy.set(row.id, strings.materials.actionsWhenRunning);
                    refused++;
                    continue;
                }
                const rv: SortRevert = {};
                let good = await bridgeWrite(row, w, w.fileId, rv);
                if (good && (w.places.length || w.newSources.length)) {
                    const id = row.item?.removedId ?? null;
                    // Its title, kind and date as just written, not as the row had them before (1128).
                    const record = readOnly || id || !row.item ? null
                        : await this.materialWorkingCopy(row.item, now, undefined, answered.has(w.fileId) ? answered : undefined);
                    if (readOnly || (!id && !record)) {
                        good = false;
                        // Half of it would be left in the research, its frames never to be accepted again: taken back (199).
                        const undo = frames ? sortRevertItem(w.fileId, rv) : null;
                        if (undo) await this.writeMaterialSave(now, [undo]);
                    }
                    else staged.push({ row, w, rv, id, record });
                }
                if (good) {
                    ok.add(row.id);
                    if (!staged.some(x => x.row === row) && Object.keys(rv).length) reverts[row.id] = rv;
                } else refused++;
            }
            // A tree's file the research keeps too (spec 147 K3): written through the bridge as well, so the
            // Materials list has it at once and the next sorting does not offer it again. Followed live the
            // tree is locked (K4): the research's part is the whole of it, never "not written".
            const bridged = new Map<string, SortRevert>();
            /** Rows with frames or houses, which only the research keeps: not written there, not in the tree either (199). */
            const held = new Set<string>();
            for (const { row, w } of writes) {
                if (!w?.mediaId || !w.researchId) continue;
                if (!now?.base || !now.caps.bridgeUp) {
                    if (sortWriteWhole(w)) { held.add(row.id); refusedWhy.set(row.id, strings.materials.actionsWhenRunning); }
                    continue;
                }
                saving(row.id);
                const rv: SortRevert = {};
                if (await bridgeWrite(row, w, w.researchId, rv)) bridged.set(row.id, rv);
                else if (sortWriteWhole(w)) held.add(row.id);
                // Written in the tree all the same: the research gets it with the tree.
                else if (!readOnly && DataManager.canEditMedia(w.mediaId)) refusedWhy.delete(row.id);
            }
            dialog.busy(false);
            const tree = writes.filter(x => x.w?.mediaId);
            const treeOk = tree.filter(x => !readOnly && !held.has(x.row.id) && DataManager.canEditMedia(x.w!.mediaId!));
            for (const { row } of treeOk) ok.add(row.id);
            for (const { row } of tree) {
                if (ok.has(row.id)) continue;
                const rv = bridged.get(row.id);
                if (rv) {
                    ok.add(row.id);
                    if (Object.keys(rv).length) reverts[row.id] = rv;
                } else refused++;
            }
            for (const id of ok) if (!backIds.has(id)) { decided[id] = how; selected.delete(id); }
            // Heads confirmed without a name: the one the agent proposed stays to be offered in Who is in the photos (§7).
            if (how === 'accepted') {
                for (const { row, w } of writes) {
                    if (!w || !ok.has(row.id)) continue;
                    rememberWhoMaybe(mc.treeId, row.id, sortMaybeNames(row, w, dropped.get(row.id)).flatMap(x => {
                        const person = personOfRef(x.ref);
                        return person ? [{ region: x.region, person, ...(row.proposal?.why ? { why: row.proposal.why } : {}) }] : [];
                    }));
                }
            }
            const sum = sortAcceptSum(picked.filter(x => ok.has(x.id)), id => choices.get(id), id => dropped.get(id));
            if (how === 'accepted') for (const x of picked) if (ok.has(x.id)) framesOf.set(x.id, sortAcceptSum([x], id => choices.get(id), id => dropped.get(id)).frames);
            // Kept for good (K2): an edited acceptance is no match the research finds by itself (K1).
            tell([...ok].filter(id => !backIds.has(id) && picked.some(x => x.id === id)), 'accepted');
            const a = Object.values(decided).filter(d => d === 'accepted').length;
            const rj = Object.values(decided).filter(d => d === 'rejected').length;
            const text = frames && how === 'accepted' && sum.frames ? `${s.undoSum(sum.files, sum.frames)}.` : s.done(a, rj, unassigned.length);
            const stepText = frames && sum.frames ? s.undoSum(sum.files, sum.frames) : s.undoStep;
            const toast = refused ? `${text} ${s.notWritten(refused)}` : text;
            // What this acceptance wrote, taken back from its toast in one click: the research's part too (199).
            const undoAll = () => {
                const back = picked.map(x => x.id).filter(id => decided[id] && parseSortRevert(reverts[id]));
                return back.length ? { action: { label: strings.undo.undo, run: () => void revert(back) } } : {};
            };
            const treePart = (): void => {
                    // A source of the research the tree does not know yet: made with the research's number (REFN S…),
                    // as one loaded from it, so a send pairs it with the research's own and a load never doubles it.
                    // Once per number: several files of one source, or a source already made, take the same one.
                    // One an accepted proposal made is each such row's to take out (the last of them does, see revert).
                    const sortMade = (sid: string): boolean => Object.values(reverts).some(x => parseSortRevert(x)?.sources?.includes(sid));
                    const sourcesFor = (w: SortWrite, by: 'user' | 'agent'): { ids: string[]; places: MediaPlace[] } => {
                        const ids: string[] = [];
                        const made: string[] = [];
                        for (const ns of w.newSources) {
                            const known = Object.values(DataManager.getData().sources ?? {}).find(x => x.refn?.trim() === ns.ref);
                            if (known) {
                                if (!ids.includes(known.id)) ids.push(known.id);
                                if (sortMade(known.id) && !made.includes(known.id)) made.push(known.id);
                                continue;
                            }
                            const src = DataManager.addSource({ title: ns.title, refn: ns.ref });
                            if (src) { ids.push(src.id); made.push(src.id); }
                        }
                        return { ids: made, places: ids.map(sourceId => ({ sourceId, by })) };
                    };
                    for (const { row, w } of treeOk) {
                        const id = w!.mediaId!;
                        const att = DataManager.getMedia(id);
                        if (!att) continue;
                        const rv: SortRevert = { media: id, fields: {} };
                        if (w!.title) { rv.fields!.title = { value: att.title ?? '', ...(att.titleBy === 'agent' ? { agent: true } : {}) }; DataManager.setMediaTitle(id, w!.title.value, w!.title.by); }
                        if (w!.kind) { rv.fields!.kind = { value: att.kind ?? '', ...(att.kindBy === 'agent' ? { agent: true } : {}) }; DataManager.setMediaKind(id, w!.kind.value || undefined, w!.kind.by); }
                        if (w!.date) { rv.fields!.date = { value: att.date ?? '', ...(att.dateBy === 'agent' ? { agent: true } : {}) }; DataManager.setMediaDate(id, w!.date.value, w!.date.by); }
                        const made = sourcesFor(w!, byOf(row));
                        const added: MediaPlace[] = [];
                        for (const place of [...w!.places, ...made.places]) if (DataManager.addMediaPlace(id, place)) added.push(place);
                        if (added.length) rv.places = added;
                        if (made.ids.length) rv.sources = made.ids;
                        reverts[row.id] = { ...bridged.get(row.id), ...rv };
                    }
                    for (const st of staged) {
                        const made = sourcesFor(st.w, byOf(st.row));
                        const places = [...st.w.places, ...made.places];
                        const [mid] = DataManager.linkMedia([st.id ? { id: st.id } : { record: st.record! }], places);
                        if (mid) {
                            st.rv.media = mid;
                            if (!st.id) st.rv.created = true;
                            else st.rv.places = places;
                        }
                        if (made.ids.length) st.rv.sources = made.ids;
                        if (Object.keys(st.rv).length) reverts[st.row.id] = st.rv;
                    }
            };
            // The tree's part in one undo step; its Undo toast says what was accepted.
            const inTree = treeOk.length > 0 || staged.length > 0;
            if (inTree && !frames) DataManager.runBatch(s.undoStep, treePart, { text: toast });
            else {
                if (inTree) {
                    DataManager.beginBatch();
                    try { treePart(); } finally { DataManager.commitBatch(stepText, true); }
                }
                this.showToast(toast, TOAST_MS, { closable: true, kind: 'materials', ...(frames ? undoAll() : {}) });
            }
            if (inTree) this.afterMediaChange();
            remember();
            draw();
            // A portrait accepted with its photo: the portrait editor, one person after another (the crop as always).
            for (const row of picked) {
                if (decided[row.id] !== 'accepted' || !portraitOn(row)) continue;
                const mid = parseSortRevert(reverts[row.id])?.media ?? (row.item?.attachment && !row.item.removedId ? row.item.attachment.id : null);
                if (mid) await this.useAttachmentAsPortrait(row.portrait!.person, mid);
            }
        };

        /** The research's part of an acceptance taken back in requests of a research without `material.save`, or one file by itself. */
        const revertOne = async (now: MaterialsContext, id: string, rv: SortRevert): Promise<boolean> => {
            if (now.caps.save) {
                const item = sortRevertItem(id, rv);
                return !item || (await this.writeMaterialSave(now, [item])).results.get(id)?.ok === true;
            }
            if (rv.was) {
                const edit: EditRequest = { ids: [id] };
                if (rv.was.title !== undefined) edit.title = rv.was.title;
                if (rv.was.kind !== undefined) edit.kind = rv.was.kind as MaterialKind | '';
                if (rv.was.date !== undefined) edit.date = rv.was.date;
                if (!(await this.writeMaterialEdit(now, edit)).ok) return false;
            }
            return !rv.persons || (await this.writeAssign(now, { files: [id], remove: rv.persons })).ok;
        };
        /** The tree's part of an acceptance taken back (within a batch). */
        const revertInTree = (rv: SortRevert) => {
            const mid = rv.media;
            if (mid && rv.created) {
                DataManager.removeMedia(mid);
            } else if (mid) {
                const f = rv.fields ?? {};
                if (f.title) DataManager.setMediaTitle(mid, f.title.value, f.title.agent ? 'agent' : 'user');
                if (f.kind) DataManager.setMediaKind(mid, (f.kind.value || undefined) as MaterialKind | undefined, f.kind.agent ? 'agent' : 'user');
                if (f.date) DataManager.setMediaDate(mid, f.date.value, f.date.agent ? 'agent' : 'user');
                for (const place of rv.places ?? []) DataManager.removeMediaPlace(mid, place, { keep: true });
            }
            // A source it made that another accepted file still has (one source of several files) stays.
            const inUse = (sid: string): boolean => allMedia(DataManager.getData()).some(a => a.places.some(pl => 'sourceId' in pl && pl.sourceId === sid));
            for (const sid of rv.sources ?? []) if (!inUse(sid)) DataManager.removeSource(sid);
        };
        /** A row taken back stands as its file is now: after a person's change meanwhile not what the acceptance found (199). */
        const rowNow = (id: string): void => {
            const items = this.materialSortItemMap(mc.treeId);
            const row = rowsFrom(x => items.get(x) ?? byId.get(x) ?? null).find(x => x.id === id);
            if (!row) return;
            // Frames it has now are not those the proposal was made on: no frames of the proposal any more.
            const now = row.regions && (row.item?.file?.regionsVersion ?? '') !== row.regionsBase ? sortRowRefused(row, 'material.regions-changed') ?? row : row;
            if (sortRowProposes(now)) putRow(now);
        };
        /**
         * Undo of accepted rows: the research's part through the bridge (with frames all of them in one write), the
         * tree's in one undo step; then they are proposals again. A back side goes back with its front.
         */
        const revert = async (ids: readonly string[]): Promise<void> => {
            if (accepting) return;
            const now = this.materialsContext();
            const frames = !!now?.caps.saveRegions;
            const all = new Map<string, SortRevert>();
            for (const id of ids) {
                const backId = rows.find(x => x.id === id)?.back?.id;
                for (const x of [id, ...(backId ? [backId] : [])]) {
                    const rv = parseSortRevert(reverts[x]);
                    if (rv) all.set(x, rv);
                }
            }
            if (!all.size) return;
            const inResearch = [...all].filter(([id, rv]) => sortRevertItem(id, rv));
            const failed = new Set<string>();
            if (inResearch.length) {
                if (!now?.base || !now.caps.bridgeUp) {
                    this.showToast(strings.materials.actionsWhenRunning, TOAST_MS, { closable: true, kind: 'materials' });
                    return;
                }
                accepting = true;
                dialog.busy(true, strings.busy.reverting);
                try {
                    if (frames) {
                        const res = await this.writeMaterialSave(now, inResearch.map(([id, rv]) => sortRevertItem(id, rv)!));
                        for (const [id] of inResearch) {
                            const one = res.results.get(id);
                            if (one?.ok) continue;
                            failed.add(id);
                            if (one && 'code' in one && one.code === 'material.regions-changed') { refusedWhy.set(id, s.undoFrames); void this.mwLoad(); }
                        }
                    } else {
                        for (const [id, rv] of inResearch) if (!await revertOne(now, id, rv)) { failed.add(id); break; }
                        // One after another: nothing after the one refused was asked.
                        if (failed.size) {
                            let past = false;
                            for (const [id] of all) { past ||= failed.has(id); if (past) failed.add(id); }
                        }
                    }
                } finally {
                    accepting = false;
                    dialog.busy(false);
                }
            }
            const good = [...all].filter(([id]) => !failed.has(id));
            const said = !failed.size ? s.reverted : good.length ? `${s.reverted} ${s.notWritten(failed.size)}` : s.revertFailed;
            const inTree = DataManager.isReadOnly() ? [] : good.filter(([, rv]) => rv.media || rv.sources);
            if (inTree.length) {
                DataManager.runBatch(s.revertStep, () => { for (const [, rv] of inTree) revertInTree(rv); }, { text: said });
                this.afterMediaChange();
            } else {
                this.showToast(said, TOAST_MS, { closable: true, kind: 'materials' });
            }
            const fronts = good.map(([id]) => id).filter(id => assigned.some(x => x.id === id));
            for (const [id] of good) { delete decided[id]; delete reverts[id]; refusedWhy.delete(id); }
            if (frames) for (const id of fronts) rowNow(id);
            remember();
            tell(fronts, 'open');
            // "Proposal accepted" goes from the tiles at once, not with the research's next list.
            const back = good.map(([id]) => id);
            const left = { ...(researchAutoState(mc.treeId).sortLeft ?? {}) };
            for (const id of back) if (sortLeftDecided(left[id]?.why)) delete left[id];
            patchResearchAutoState(mc.treeId, { sortLeft: left });
            await forgetSortDecided(mc.treeId, back);
            draw();
            this.refreshMaterialsWindow();
        };

        list.addEventListener('keydown', e => {
            if (editing) return;
            const rowEl = (e.target as HTMLElement).closest<HTMLElement>('.msp-row');
            if (!rowEl || e.target !== rowEl) {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && tab === 'proposals' && selected.size) { e.preventDefault(); void accept([...selected]); }
                return;
            }
            const id = rowEl.dataset.id ?? '';
            const all = [...list.querySelectorAll<HTMLElement>('.msp-row')];
            const i = all.indexOf(rowEl);
            const move = (j: number) => {
                const next = all[Math.max(0, Math.min(all.length - 1, j))];
                if (!next) return;
                all.forEach(x => { x.tabIndex = -1; });
                next.tabIndex = 0;
                focusId = next.dataset.id ?? null;
                next.focus();
            };
            const key = e.key.toLowerCase();
            if (e.key === 'ArrowDown') { e.preventDefault(); move(i + 1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); move(i - 1); }
            else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (tab === 'proposals' && selected.size) void accept([...selected]); }
            else if (tab !== 'proposals' || e.ctrlKey || e.metaKey || e.altKey) return;
            else if (e.key === ' ') {
                e.preventDefault();
                if (selected.has(id)) selected.delete(id); else selected.add(id);
                const cb = rowEl.querySelector<HTMLInputElement>('.msp-check');
                if (cb) cb.checked = selected.has(id);
                drawFoot();
            } else if (key === 'a') { e.preventDefault(); void acceptRow(id); }
            else if (key === 'e' && !regionsOnly) { e.preventDefault(); editing = id; draw(); }
            else if (key === 'r') {
                e.preventDefault();
                reject(id);
            }
        });
        list.addEventListener('focusin', e => {
            const rowEl = (e.target as HTMLElement).closest<HTMLElement>('.msp-row');
            if (rowEl?.dataset.id) focusId = rowEl.dataset.id;
        });
        dialog.box.addEventListener('keydown', e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !editing && tab === 'proposals' && selected.size && !list.contains(e.target as Node)) {
                e.preventDefault();
                void accept([...selected]);
            }
        });

        // A file hidden or restored meanwhile (Restore here, the toast's Undo): the rows say it as it is now.
        // Only then: the Materials window is redrawn with every poll of the research, the proposal stays as it is.
        const houseRefs = () => [...new Set(rows.flatMap(x => [...x.chips.flatMap(c => c.house ? [c.house] : []), ...(x.regions ?? []).flatMap(f => f.suggestHouseId ? [f.suggestHouseId] : [])]))];
        // Houses the tree does not write: the research's list says their names; it draws the proposal again when it comes.
        if (houseRefs().some(ref => !this.materialSortHouse(ref))) this.houseStatesSync();
        const shownKey = () => JSON.stringify([hideCan(), materialsWindowOpen(),
            unassigned.map(x => [x.id, x.item?.hidden ? x.item.hidden.reason ?? 'none' : '']),
            houseRefs().map(ref => this.materialSortHouse(ref))]);
        let drawnKey = '';
        const redraw = () => {
            if (editing || zoomed) return;
            const fresh = this.materialSortItemMap(mc.treeId);
            for (const row of unassigned) row.item = fresh.get(row.id) ?? row.item;
            if (shownKey() === drawnKey) return;
            draw();
        };
        proposalRedraw = redraw;

        /** Where this proposal's run is now (spec 102 §3); null without a run. */
        function runNow(): SortRunView | null {
            const now = researchAutoState(mc.treeId).materialSort ?? null;
            return now && sortKey(now) === sortKey(r) ? runViewOf(now) : null;
        }
        /** A run's line: what it says, the run's bar, how far the batch at work is or why it waits. */
        function runInner(v: SortRunView, label: string): string {
            const k = v.batchDone !== undefined ? `<span class="mw-sort-note">${esc(strings.materials.countOf(v.batchDone, v.batchFiles))}</span>` : '';
            const wait = v.waiting ? `<span class="mw-sort-note msp-run-wait">${esc(runWaitText(v.waiting, s))}</span>` : '';
            const said = v.waiting ? s.runWaiting(v.batch, v.batches) : label;
            return `<span class="mw-sort-run">${esc(said)}</span>${runBarHtml(v, said)}${k}${wait}`;
        }
        /**
         * What the proposal came from (the end's line): the whole run, or only
         * its batches that finished when it was cancelled, stopped or a batch
         * did not run (spec 102 §3); with Try again or Continue the earlier
         * sortings' batches too.
         */
        function endRunText(): string {
            const now = researchAutoState(mc.treeId).materialSort ?? null;
            const cur = now && sortKey(now) === sortKey(r) ? now : r;
            const run = cur.run;
            const cut = !!run && !!(run.cancelled || run.stopped || run.error);
            const own = run ? (cut ? run.done ?? [] : run.batches.map((_, i) => i)) : [0];
            const files = run ? own.reduce((n, i) => n + (run.batches[i]?.length ?? 0), 0) : cur.files.length;
            const earlier = cur.earlier?.length ?? 0;
            if (earlier) return s.endRun(earlier + own.length, rows.length);
            return s.endRun(Math.max(1, own.length), run ? files : rows.length);
        }
        /** The run's line over the list while it works; the end below says it when nothing waits (spec 102 §3, §5). */
        function drawRun(): void {
            const v = running(jobNow()) ? runNow() : null;
            const endShown = tab === 'proposals' && !open().length;
            runLine.hidden = !v || endShown;
            if (v && !endShown) {
                const html = runInner(v, s.runInWindow(v.batch, v.batches));
                if (runBody.innerHTML !== html) runBody.innerHTML = html;
            }
            const endRun = list.querySelector<HTMLElement>('.msp-end-run');
            if (v && endRun) {
                const html = runInner(v, s.moreComing(v.batch, v.batches));
                if (endRun.innerHTML !== html) endRun.innerHTML = html;
            }
        }
        /**
         * A run's batch finished (spec 102 §3): its rows join at the end, the
         * list does not jump and the focus stays; "N proposals from batch b
         * arrived" with Show says it while proposals are being gone through.
         */
        const absorb = (fresh: SortJob) => {
            const wasRunning = running(job);
            job = fresh;
            const known = new Set(rows.map(x => x.id));
            const items = this.materialSortItemMap(mc.treeId);
            const added = withPortraits(sortRows(fresh, id => items.get(id) ?? byId.get(id) ?? null, chipOf).filter(x => !known.has(x.id)));
            const openBefore = open().length;
            if (added.length) {
                rows = [...rows, ...added];
                for (const u of fresh.unproposed ?? []) if (!unproposed.has(u.id)) unproposed.set(u.id, u);
                split();
                const sub = dialog.box.querySelector<HTMLElement>('.mdlg-head .mdlg-sub:not(.msp-know)');
                if (sub) sub.textContent = [r.batch ?? '', s.propSub(rows.length, assigned.length, unassigned.length)].filter(Boolean).join(' · ');
                const proposed = added.filter(sortRowProposes);
                const runR = researchAutoState(mc.treeId).materialSort?.run ?? r.run;
                const batch = proposed.length && runR ? runR.batches.findIndex(b => b.includes(proposed[0].id)) + 1 : 0;
                if (proposed.length && openBefore > 0 && tab === 'proposals' && batch > 0) {
                    moreText.textContent = s.moreArrived(proposed.length, batch);
                    moreFirst = proposed[0].id;
                    more.hidden = false;
                }
            }
            if (editing || zoomed) { drawRun(); drawFoot(); return; }
            if (added.length && tab === 'proposals' && openBefore > 0) {
                // The rows drawn stay as they are: the new ones join at the end.
                for (const row of added.filter(x => sortRowProposes(x) && !decided[x.id])) list.appendChild(rowEl(row));
                drawnKey = shownKey();
                drawTabs();
                drawFoot();
                drawRun();
                return;
            }
            if (added.length || wasRunning !== running(fresh)) {
                const had = list.contains(document.activeElement);
                draw();
                if (had) list.querySelector<HTMLElement>(`.msp-row[data-id="${CSS.escape(focusId ?? '')}"]`)?.focus();
                return;
            }
            drawRun();
        };
        if (!regionsOnly) proposalRun = absorb;

        draw();
        list.querySelector<HTMLElement>('.msp-row')?.focus();
    },
});
