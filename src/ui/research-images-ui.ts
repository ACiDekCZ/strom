/**
 * Source images the research left out of its file (spec 014 U7): loading
 * them in the source viewer, the "Image in research" filter with the bulk
 * load in the Sources window, the Research menu's row while it runs, the section in
 * the research tree settings and the choice in the export dialog.
 *
 * Loaded images are kept with the tree in this browser (src/research-images.ts),
 * never as an edit of the tree. See src/ui/module.ts for the composition pattern.
 */

import { setImageSource } from '../image-src.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { Source, SourceExcerpt, StromData, TreeId } from '../types.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { uiModule } from './module.js';
import { runBusy } from './busy.js';
import { researchReachable } from './research-ui.js';
import { heldReasonKey } from './sources.js';
import { setTileState } from './image-slot.js';
import { imageLoads, IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT, type ImagesArrivedDetail } from '../image-loads.js';
import { storedResearchBridge } from '../research-device.js';
import { parseLiveBridge } from '../research-link.js';
import { helpMark } from './help-mark.js';
import { SourceImagesChoice } from '../privacy.js';
import { poolIdOf } from '../image-ref.js';
import { excerptRefs, excerptStandIns } from '../image-standin.js';
import { isOutsideImage } from '../media-pool.js';
import { missingImageKeys, type OutputExcerpts } from '../output-research-images.js';
import { barHtml } from './prog-bar.js';
import {
    askExcerptReason, EXCERPT_TIMEOUT_MS, ExcerptLoadAnswer, ExcerptLoadArgs, RESEARCH_IMAGE_EVENT, HeldImageMode, LoadError, LoadErrorKind, MissingList, QueueSnapshot, ResearchImageQueue, UnreadableError,
    fetchMissingList, formatImageBytes, hasResearchImages, heldImageMode, keepExcerptReason, knownImageError, loadErrorKind,
    holdResearchImages, loadResearchImage, loadResearchImageElsewhere, pendingClips, primeResearchImages, pruneDeliveredImages, recheckStoredImages, removeResearchImages,
    researchImagesPrimed, researchImagesTotal, setReloadableTree, shownExcerpts, sourceRefOf, storedImagesOf,
    touchResearchImages, type StoredResearchImage,
} from '../research-images.js';
import { storageEstimate } from '../storage-space.js';
import { EXCERPT_LOAD_ACTION, bridgeHereOrMain, satMainClosed, satMainForward } from '../windows/window-sat-research.js';
import { onResearchCameUp } from './research-came-up.js';

// Spec 172 §9: switched on from the Sources window's mark, "Load all from the research…" comes alive in place.
onResearchCameUp(function () {
    this.researchImagesBridgeChanged();
});

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A satellite waits this much longer than the main window for the research's image. */
const MAIN_WAIT_EXTRA_MS = 15_000;

const size = (bytes: number): string => formatImageBytes(bytes, getCurrentLanguage());

/** What the app can do with held images of the open tree right now. */
interface ImagesEnv {
    treeId: string | null;
    researchId: string | null;
    base: string;
    head: string | undefined;
    mode: HeldImageMode;
    auto: boolean;
    /** A window of its own while the main window holds the running bridge: no bulk load nor output's load here. */
    viaMain: boolean;
    /** The source viewer: as `mode`, and through the main window in a window of its own (`viaMain`). */
    viewer: HeldImageMode;
}

/** The source viewer's load (one source, its excerpts one by one). */
interface ViewerRun { sourceId: string; abort: AbortController; clips: string[]; index: number; viaMain: boolean }

let viewerRun: ViewerRun | null = null;
let viewerOpenedFor: string | null = null;
/** Failures of this opening (clip → reason); '*' for the whole source. */
const viewerErrors = new Map<string, LoadError>();
/** "Remove from the app" in this opening: no load by itself until it is opened again. */
let viewerSuppressed = false;
let viewerAutoTried = false;
/** The research was asked why the open source's scan is missing (once per opening). */
let viewerReasonAsked = false;
/** What the viewer's block was drawn for (viewerKey). */
let viewerDrawn = '';
const viewerKey = (mode: HeldImageMode): string => `${mode}|${satMainClosed()}`;
let listening = false;
let lastModeKey = '';

/** The sentence on an output's `missing` images from the research, and why they are ('' for none). */
function missingNote(missing: number, mode: HeldImageMode): (o: typeof strings.researchImages.output) => string {
    return o => !missing ? '' : mode === 'fetch' ? o.failed(missing) : mode === 'bridgeOff' ? o.off(missing) : o.only(missing);
}

/** The bulk load (one per tab). */
let queue: ResearchImageQueue | null = null;
/** sourceImagesListen ran. */
let sourceImagesListening = false;
let queueTreeId: string | null = null;
let bulkView: 'line' | 'warn' | 'progress' | 'summary' = 'line';
let bulkPlan: { list: MissingList | null; free: number | null; images: number; sources: number; bytes: number; ready: number } | null = null;
let lastSummary: QueueSnapshot | null = null;
/** The Research menu's images row shows the finished load until the Sources window opens. */
let rowFinished = false;
/** A load before an export: the dialog's footer shows it. */
let exportLoad: { stop: () => void } | null = null;
let exportMissing: { treeId: string; list: MissingList | null; loading: boolean } | null = null;
/** The tree whose export offers the source images choice (null: not offered). */
let exportImagesTreeId: string | null = null;
/** Free space for the export's images, as the browser estimates it (null: not known). */
let exportFree: number | null = null;
/** Images loaded for the export that the browser had no room to keep, by source id: they go into the file all the same. */
let exportUnstored = new Map<string, SourceExcerpt[]>();
/** While the file is being made: the research's images it takes, as references its writer reads a few at a time. */
let exportRefs: OutputExcerpts | null = null;
/** Images the export asked for that did not come. */
let exportFailed = 0;

function sentenceJoin(parts: string[]): string {
    return parts.filter(Boolean).join(' ');
}

/** A held row's thumbnail during a bulk load (spec 116 §5): the source downloaded now, one that did not come, else as it is. */
export function heldRowState(q: Pick<ResearchImageQueue, 'current' | 'hasFailed'>, sourceRef: string): 'loading' | 'failed' | null {
    if (q.hasFailed(sourceRef)) return 'failed';
    return q.current === sourceRef ? 'loading' : null;
}

export const researchImagesMethods = uiModule({
    /** The state of the open tree's research for its held images. */
    researchImagesEnv(): ImagesEnv {
        const treeId = DataManager.getCurrentTreeId();
        const ctx = this.researchSyncLink();
        const link = ctx?.link;
        const base = link ? parseLiveBridge(storedResearchBridge(link.id)?.base)?.base ?? '' : '';
        const where = bridgeHereOrMain(!!link && this.researchBridgeUp(link.id), base);
        const modeFor = (bridgeUp: boolean): HeldImageMode => heldImageMode({
            onComputer: researchReachable(),
            linked: !!link,
            bridgeUp,
            features: link ? this.researchStatusOf(link.id)?.features : null,
        });
        const mode = modeFor(where === 'here');
        return { treeId, researchId: link?.id ?? null, base, head: link?.head, mode, auto: link?.autoLoadImages !== false, viaMain: where === 'main', viewer: modeFor(where !== 'down') };
    },

    /** A satellite's excerpt loaded through this window's bridge into the store both windows read. */
    async loadExcerptHere(a: ExcerptLoadArgs): Promise<ExcerptLoadAnswer> {
        const env = this.researchImagesEnv();
        if (env.treeId !== a.treeId) return 'failed';
        if (env.mode !== 'fetch') return 'off';
        try {
            // Only why there is none (a scan marked missing): nothing is stored.
            if (a.reason) return await askExcerptReason(a.treeId, env.base, env.head, a.sourceRef, a.clip) ?? 'failed';
            const result = await loadResearchImage(a.treeId, env.base, env.head, a.sourceRef, a.clip);
            return typeof result === 'object' && 'key' in result ? 'stored' : result;
        } catch {
            // No room to keep it.
            return 'failed';
        }
    },

    /** Listen once for stored images changing (a load, a removal, the first read of a tree). */
    researchImagesListen(): void {
        if (listening || typeof window === 'undefined') return;
        listening = true;
        window.addEventListener(RESEARCH_IMAGE_EVENT, (e) => {
            const detail = (e as CustomEvent<{ treeId: string; sourceRef?: string }>).detail;
            this.onResearchImagesChanged(detail?.treeId, detail?.sourceRef);
        });
        // Only a tree whose research runs here now can have its images again: only those give way.
        setReloadableTree(id => this.researchImagesReloadable(id));
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) void primeResearchImages(treeId);
    },

    /** The tree with its research's version when the research can hand its images out again on this device; else null. */
    async researchImagesReloadable(treeId: string): Promise<{ data: StromData; head?: string } | null> {
        if (DataManager.isViewMode()) return null;
        const id = treeId as TreeId;
        const link = TreeManager.getTreeMetadata(id)?.research;
        if (!link || !TreeManager.canSendToResearch(id)) return null;
        const mode = heldImageMode({
            onComputer: researchReachable(), linked: true,
            bridgeUp: this.researchBridgeUp(link.id), features: this.researchStatusOf(link.id)?.features,
        });
        if (mode !== 'fetch') return null;
        const data = id === DataManager.getCurrentTreeId() ? DataManager.getData() : await TreeManager.getTreeData(id);
        return data ? { data, head: link.head } : null;
    },

    /** Listen once for the tree's crops coming after the tree, or not (spec 116 §5): what shows sources follows once a frame. */
    sourceImagesListen(): void {
        if (sourceImagesListening || typeof window === 'undefined') return;
        sourceImagesListening = true;
        let raf = 0;
        let failedToken = '';
        const follow = () => {
            if (raf) return;
            raf = requestAnimationFrame(() => {
                raf = 0;
                this.onResearchImagesChanged(DataManager.getCurrentTreeId() ?? undefined);
                this.refreshSourceEditorWaits();
            });
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, (e) => {
            if ((e as CustomEvent<ImagesArrivedDetail>).detail?.sourceIds?.length) follow();
        });
        window.addEventListener(IMAGES_STATE_EVENT, () => {
            // Also those opened that stay in the research, while that is away (spec 160 K5.4).
            const token = imageLoads.failedKeys().filter(k => k.startsWith('excerpt:')).join(',')
                + (viewerOpenedFor ? imageLoads.waitingExcerpts(viewerOpenedFor).filter(w => w.reason).map(w => `|${w.key}`).join('') : '');
            if (token === failedToken) return;
            failedToken = token;
            follow();
        });
    },

    /** The source editor's crops on their way: drawn again once one came or did not (spec 116 §5). */
    refreshSourceEditorWaits(): void {
        if (!document.getElementById('source-editor-modal')?.classList.contains('active') || !this.editingSourceId) return;
        const box = document.getElementById('source-excerpts');
        const now = imageLoads.waitingExcerpts(this.editingSourceId).map(w => `${w.key}~${w.state}~${w.reason ?? ''}`).join(',');
        if (box && (box.dataset.waits ?? '') !== now) this.renderExcerptBlock();
    },

    /** Read the open tree's stored images (a no-op once read); views redraw when they come. */
    ensureResearchImages(): void {
        this.researchImagesListen();
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || researchImagesPrimed(treeId)) return;
        void primeResearchImages(treeId).then(() => {
            // A new research version may bring some of them in its file.
            if (DataManager.getCurrentTreeId() === treeId) void pruneDeliveredImages(treeId, DataManager.getData());
            if (researchImagesTotal(treeId).images > 0) this.onResearchImagesChanged(treeId);
            // A source opened before the read ended (a window of its own reads them only then): it loads by itself now.
            const open = viewerOpenedFor && DataManager.getCurrentTreeId() === treeId ? DataManager.getData().sources?.[viewerOpenedFor] : null;
            if (open) this.maybeAutoLoadViewerImages(open);
        });
    },

    onResearchImagesChanged(treeId: string | undefined, sourceRef?: string): void {
        if (!treeId || treeId !== DataManager.getCurrentTreeId()) return;
        if (this.sourceViewerId && document.getElementById('source-viewer-modal')?.classList.contains('active')) {
            const src = DataManager.getData().sources?.[this.sourceViewerId];
            if (src && (!sourceRef || sourceRefOf(src) === sourceRef)) this.renderSourceViewer();
        }
        if (document.getElementById('sources-modal')?.classList.contains('active')) {
            // While the bulk load runs, rows stay where they are: only their thumbnails and the count change.
            if (queue?.active && this.sourcesFilter === 'imageHeld') this.refreshHeldRows();
            else {
                this.renderSourcesList();
                // The rows whose images did not come in the last run keep saying so (spec 116 §5).
                if (queue && this.sourcesFilter === 'imageHeld') this.refreshHeldRows();
            }
        }
        this.refreshCitationChips();
        // The person's sources panel: its thumbnails too.
        if (document.getElementById('person-sources-modal')) this.renderPersonSourcesDialog();
        // The Research menu's images row counts the sources still held.
        this.refreshResearchMenu();
    },

    /** The research's bridge went up or down (each poll): views that depend on it follow. */
    researchImagesBridgeChanged(): void {
        this.ensureResearchImages();
        const env = this.researchImagesEnv();
        const key = `${env.treeId}|${env.mode}|${env.head ?? ''}`;
        if (key === lastModeKey) return;
        const sameTree = lastModeKey.split('|')[0] === String(env.treeId);
        const headChanged = sameTree && lastModeKey.split('|')[2] !== (env.head ?? '');
        lastModeKey = key;
        // The Research menu's images row needs a research that hands images out.
        this.refreshResearchMenu();
        // A new research version may bring loaded images in its file: the stored copies go.
        if (headChanged && env.treeId && researchImagesPrimed(env.treeId)) {
            void pruneDeliveredImages(env.treeId, DataManager.getData());
        }
        if (this.sourceViewerId && document.getElementById('source-viewer-modal')?.classList.contains('active')) {
            this.renderSourceViewer();
        }
        if (document.getElementById('sources-modal')?.classList.contains('active') && !queue?.active) this.renderResearchImagesBulk();
        if (exportImagesTreeId && document.getElementById('export-password-modal')?.classList.contains('active')) {
            this.renderExportSourceImages();
        }
        this.syncBookImagesNote();
    },

    /**
     * A window of its own: the main window, or the research there, came or went. Only an open source with images
     * only in the research follows it; otherwise the store of images is not even opened here.
     */
    researchImagesMainChanged(): void {
        if (!this.sourceViewerId || !document.getElementById('source-viewer-modal')?.classList.contains('active')) return;
        if (!DataManager.getData().sources?.[this.sourceViewerId]?.imageHeld) return;
        const { viewer } = this.researchImagesEnv();
        if (viewerKey(viewer) === viewerDrawn) return;
        if (viewer !== 'fetch') {
            // Once it runs again, the open source loads by itself; the answer to a load on its way is not waited for.
            viewerAutoTried = false;
            viewerReasonAsked = false;
            if (viewerRun?.viaMain) {
                viewerRun.abort.abort();
                viewerRun = null;
            }
        }
        this.renderSourceViewer();
    },

    // ==================== SOURCE VIEWER ====================

    /** The viewer opens a source: what failed in the previous opening is asked again. */
    researchImagesViewerOpened(sourceId: string): void {
        this.ensureResearchImages();
        if (viewerOpenedFor === sourceId) return;
        const treeId = DataManager.getCurrentTreeId();
        const src = DataManager.getData().sources?.[sourceId];
        const ref = src ? sourceRefOf(src) : null;
        if (treeId && ref) void touchResearchImages(treeId, ref);
        viewerRun?.abort.abort();
        viewerRun = null;
        viewerOpenedFor = sourceId;
        viewerErrors.clear();
        viewerSuppressed = false;
        viewerAutoTried = false;
        viewerReasonAsked = false;
    },

    researchImagesViewerClosed(): void {
        viewerRun?.abort.abort();
        viewerRun = null;
        viewerOpenedFor = null;
    },

    /** Every excerpt the viewer shows (the file's, then the loaded ones) and which came from the research. */
    viewerExcerpts(src: Source): { excerpts: SourceExcerpt[]; fromResearch: Set<string> } {
        const treeId = DataManager.getCurrentTreeId();
        return {
            excerpts: shownExcerpts(treeId, src),
            fromResearch: new Set(storedImagesOf(treeId, src).map(r => r.excerpt.id)),
        };
    },

    /** Caption + ⋯ menu of an excerpt loaded from the research. */
    researchExcerptExtrasHtml(exc: SourceExcerpt, src: Source): string {
        const r = strings.researchImages;
        const stored = storedImagesOf(DataManager.getCurrentTreeId(), src);
        const bytes = stored.reduce((n, s) => n + (s.excerpt.sizeBytes || 0), 0);
        const label = exc.caption ? `${exc.caption} · ${r.fromResearch}` : r.fromResearch;
        return `<div class="viewer-excerpt-foot"><span class="viewer-excerpt-origin">${esc(label)}</span>
            <div class="viewer-excerpt-more">
                <button type="button" class="icon viewer-excerpt-more-btn" aria-haspopup="menu" aria-expanded="false"
                    aria-label="${esc(r.moreOptions)}" title="${esc(r.moreOptions)}">⋯</button>
                <div class="viewer-excerpt-menu" role="menu" hidden>
                    <button type="button" role="menuitem" class="viewer-excerpt-remove">${esc(r.removeFromApp)}</button>
                    <p class="viewer-excerpt-menu-note">${esc(r.removeFromAppNote(stored.length, size(bytes)))}</p>
                </div>
            </div></div>`;
    },

    /**
     * The block under the excerpts for what is only in the research: slots
     * while loading, one line with a button, a sentence when it cannot load
     * here, what failed.
     */
    researchImagesViewerHtml(src: Source): string {
        if (!src.imageHeld) return '';
        const r = strings.researchImages;
        const env = this.researchImagesEnv();
        viewerDrawn = viewerKey(env.viewer);
        const ref = sourceRefOf(src);
        const treeId = env.treeId;
        const shown = shownExcerpts(treeId, src).length;
        const row = (text: string, extra = '', cls = ''): string => `
            <div class="viewer-image-held${cls}"><span class="viewer-image-held-mark" aria-hidden="true"></span>
                <span class="viewer-image-held-text" role="note">${text}</span>${extra}</div>`;
        if (src.imageHeld === 'missing' || !ref || !src.heldClips?.length) {
            if (src.imageHeld === 'missing') {
                // The file says "missing" of an unreadable scan too: what the bridge said of its excerpts, each once.
                const said = new Set((ref && treeId ? src.heldClips ?? [] : []).map(c => knownImageError(treeId!, env.head, ref!, c))
                    .filter((e): e is UnreadableError => typeof e === 'string' && e in r.errUnreadable).map(e => r.errUnreadable[e]));
                return said.size ? [...said].map(t => row(esc(t))).join('') : row(esc(r.errMissingScan));
            }
            return row(esc(r.held[heldReasonKey(src.imageHeld)]));
        }
        const chunks: string[] = [];
        // A source gone from the research (now, or remembered until its next version).
        const gone = viewerErrors.get('*') ?? (treeId && knownImageError(treeId, env.head, ref, '*') === 'revoked' ? 'revoked' as const : null);
        if (gone) {
            if (typeof gone === 'object') {
                const target = Object.values(DataManager.getData().sources ?? {}).find(s => s?.refn === gone.merged);
                chunks.push(row(target
                    ? `${esc(r.errMerged('\u0000')).replace('\u0000', `<button type="button" class="link-button viewer-merged-open" data-source-id="${esc(target.id)}">${esc(target.title)}</button>`)}`
                    : esc(r.errMergedUnknown)));
            } else chunks.push(row(esc(r.errRevoked)));
            return chunks.join('');
        }
        const pending = pendingClips(treeId, src, env.head);
        const inFile = new Set((src.excerpts ?? []).map(e => e.clip));
        const stored = new Set(storedImagesOf(treeId, src).map(s => s.clip));
        // Scans missing in the research, or not readable there, keep their place, dashed, with the reason.
        for (const clip of src.heldClips) {
            if (inFile.has(clip) || stored.has(clip)) continue;
            const err = viewerErrors.get(clip) ?? (treeId ? knownImageError(treeId, env.head, ref, clip) : null);
            const why = err === 'missingScan' ? r.errMissingScan : typeof err === 'string' && err in r.errUnreadable ? r.errUnreadable[err as UnreadableError] : '';
            if (why) {
                chunks.push(`<div class="viewer-excerpt-slot is-missing"><span class="viewer-excerpt-slot-text">${esc(why)}</span></div>`);
            }
        }
        const failed = pending.filter(c => viewerErrors.has(c));
        const open = pending.filter(c => !viewerErrors.has(c));
        if (viewerRun && viewerRun.sourceId === src.id) {
            const run = viewerRun;
            run.clips.forEach((clip, i) => {
                if (i < run.index || stored.has(clip) || viewerErrors.has(clip)) return;
                chunks.push(i === run.index
                    ? `<div class="viewer-excerpt-slot is-active" role="status"><span class="viewer-excerpt-slot-text">${esc(r.loading(i + 1, run.clips.length))}</span>${barHtml(null)}</div>`
                    : '<div class="viewer-excerpt-slot" aria-hidden="true"></div>');
            });
        } else if (open.length > 0) {
            const n = open.length;
            // Why the research left it out (when it said so), after "The image is in the research."
            const reason = heldReasonKey(src.imageHeld);
            const text = (shown > 0 ? r.heldMore(n) : r.heldN(n)) + (reason !== 'other' ? ` ${r.heldWhy[reason]}` : '');
            if (env.viewer === 'fetch') {
                const bytes = this.heldBytesOf(ref);
                chunks.push(row(esc(text), ` <button type="button" class="secondary viewer-load-images">${esc(n > 1 ? r.loadMany : r.load)}</button>${bytes ? `<span class="muted viewer-load-size"> · ${esc(size(bytes))}</span>` : ''}`));
            } else if (env.viewer === 'bridgeOff') {
                // A window of its own with the main window closed: whether the research runs is not known here.
                const why = satMainClosed() ? strings.places.dialog.mainClosed : r.heldBridgeOff(n);
                chunks.push(row(esc(`${shown > 0 ? r.heldMore(n) : r.heldN(n)} ${why}`)));
            } else if (env.viewer === 'device') chunks.push(row(esc(r.heldDevice)));
            else chunks.push(row(esc(r.held[heldReasonKey(src.imageHeld)])));
        }
        if (failed.length > 0) {
            const timeout = failed.every(c => viewerErrors.get(c) === 'timeout');
            chunks.push(row(esc(timeout ? r.errTimeout : r.errFailed),
                env.viewer === 'fetch' ? ` <button type="button" class="secondary viewer-load-retry">${esc(r.retry)}</button>` : ''));
        }
        return chunks.join('');
    },

    /** Known size of a source's held images (from the bridge's list, when it was read). */
    heldBytesOf(sourceRef: string): number {
        const list = bulkPlan?.list ?? exportMissing?.list;
        return list?.sources.find(s => s.source === sourceRef)?.bytes ?? 0;
    },

    /** Buttons of the block; then a load by itself when the tree wants it. */
    wireResearchImagesViewer(body: HTMLElement, src: Source): void {
        body.querySelector('.viewer-load-images')?.addEventListener('click', () => void this.loadViewerImages(src.id));
        body.querySelector('.viewer-load-retry')?.addEventListener('click', () => {
            for (const [clip, err] of [...viewerErrors]) if (err === 'failed' || err === 'timeout') viewerErrors.delete(clip);
            void this.loadViewerImages(src.id);
        });
        body.querySelectorAll<HTMLElement>('.viewer-merged-open[data-source-id]').forEach(btn => {
            btn.addEventListener('click', () => this.showSourceViewer(btn.dataset.sourceId ?? '', null));
        });
        body.querySelectorAll<HTMLElement>('.viewer-excerpt-more').forEach(wrap => {
            const btn = wrap.querySelector<HTMLButtonElement>('.viewer-excerpt-more-btn');
            const menu = wrap.querySelector<HTMLElement>('.viewer-excerpt-menu');
            if (!btn || !menu) return;
            const close = (): void => {
                menu.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
                document.removeEventListener('pointerdown', outside, true);
            };
            const outside = (e: Event): void => { if (!wrap.contains(e.target as Node)) close(); };
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!menu.hidden) { close(); return; }
                menu.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
                document.addEventListener('pointerdown', outside, true);
                menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
            });
            menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); } });
            menu.querySelector('.viewer-excerpt-remove')?.addEventListener('click', () => {
                close();
                void this.removeViewerImages(src.id);
            });
        });
        this.maybeAutoLoadViewerImages(src);
        void this.askViewerMissingReason(src);
    },

    /** A source marked "missing" just opened: the running research is asked once why (it may be there, only unreadable). */
    async askViewerMissingReason(src: Source): Promise<void> {
        if (src.imageHeld !== 'missing' || viewerReasonAsked || viewerOpenedFor !== src.id) return;
        const env = this.researchImagesEnv();
        const ref = sourceRefOf(src);
        const { treeId } = env;
        if (!ref || !treeId || env.viewer !== 'fetch') return;
        const clips = (src.heldClips ?? []).filter(c => !knownImageError(treeId, env.head, ref, c));
        if (!clips.length) return;
        viewerReasonAsked = true;
        const main = env.viaMain ? satMainForward() : null;
        let unreadable = false;
        for (const clip of clips) {
            const why = await (main
                ? main.ask(EXCERPT_LOAD_ACTION, { treeId, sourceRef: ref, clip, reason: true }, EXCERPT_TIMEOUT_MS + MAIN_WAIT_EXTRA_MS)
                    .then(a => keepExcerptReason(treeId, env.head, ref, clip, a))
                : askExcerptReason(treeId, env.base, env.head, ref, clip)).catch(() => null);
            if (why && why !== 'missingScan') unreadable = true;
            if (this.sourceViewerId !== src.id) break;
        }
        if (!unreadable) return;
        if (this.sourceViewerId === src.id) this.renderSourceViewer();
        this.refreshHeldReasons();
    },

    /** The Sources window's reasons beside the rows, after the bridge told one. */
    refreshHeldReasons(): void {
        document.querySelectorAll<HTMLElement>('#sources-list .source-row').forEach(row => {
            const tag = row.querySelector('.source-held-reason');
            const id = row.querySelector<HTMLElement>('.source-row-open')?.dataset.sourceId;
            const src = id ? DataManager.getData().sources?.[id] : undefined;
            if (tag && src) tag.outerHTML = this.sourceHeldTagHtml(src);
        });
    },

    maybeAutoLoadViewerImages(src: Source): void {
        if (viewerRun || viewerSuppressed || viewerAutoTried || viewerOpenedFor !== src.id) return;
        const env = this.researchImagesEnv();
        if (env.viewer !== 'fetch' || !env.auto || !researchImagesPrimed(env.treeId ?? '')) return;
        if (pendingClips(env.treeId, src, env.head).filter(c => !viewerErrors.has(c)).length === 0) return;
        viewerAutoTried = true;
        void this.loadViewerImages(src.id);
    },

    /** Load the open source's held excerpts one by one (stops when the viewer closes). */
    async loadViewerImages(sourceId: string): Promise<void> {
        if (viewerRun) return;
        const src = DataManager.getData().sources?.[sourceId];
        const env = this.researchImagesEnv();
        const ref = src ? sourceRefOf(src) : null;
        if (!src || !ref || !env.treeId || env.viewer !== 'fetch') return;
        const { treeId } = env;
        // No bridge of this window's own: the main window loads each.
        const main = env.viaMain ? satMainForward() : null;
        const clips = pendingClips(env.treeId, src, env.head).filter(c => !viewerErrors.has(c));
        if (clips.length === 0) return;
        const run: ViewerRun = { sourceId, abort: new AbortController(), clips, index: 0, viaMain: !!main };
        viewerRun = run;
        viewerAutoTried = true;
        this.renderSourceViewer();
        try {
            for (let i = 0; i < clips.length; i++) {
                run.index = i;
                if (i > 0) this.renderSourceViewer();
                let result: Awaited<ReturnType<typeof loadResearchImageElsewhere>>;
                try {
                    result = main
                        ? await loadResearchImageElsewhere({ treeId, sourceRef: ref, clip: clips[i] }, env.head,
                            a => main.ask(EXCERPT_LOAD_ACTION, a, EXCERPT_TIMEOUT_MS + MAIN_WAIT_EXTRA_MS))
                        : await loadResearchImage(treeId, env.base, env.head, ref, clips[i], run.abort.signal);
                } catch {
                    return;
                }
                if (run.abort.signal.aborted) return;
                if (typeof result === 'object' && 'key' in result) continue;
                // The main window knows before this one that the research stopped: no failure, the line follows.
                if (result === 'off') break;
                const kind = loadErrorKind(result);
                // The research stopped running: the rest waits for it (the line says so).
                if ((kind === 'failed' || kind === 'timeout') && this.researchImagesEnv().viewer !== 'fetch') break;
                if (kind === 'revoked' || kind === 'merged') {
                    viewerErrors.set('*', result);
                    break;
                }
                viewerErrors.set(clips[i], result);
            }
        } finally {
            if (viewerRun === run) viewerRun = null;
            if (this.sourceViewerId === sourceId) this.renderSourceViewer();
        }
    },

    /** ⋯ → Remove from the app: the source's loaded images go (they stay in the research). */
    async removeViewerImages(sourceId: string): Promise<void> {
        const src = DataManager.getData().sources?.[sourceId];
        const treeId = DataManager.getCurrentTreeId();
        const ref = src ? sourceRefOf(src) : null;
        if (!src || !ref || !treeId) return;
        viewerSuppressed = true;
        await removeResearchImages(treeId, ref);
        if (this.sourceViewerId === sourceId) this.renderSourceViewer();
    },

    // ==================== SOURCES WINDOW ====================

    /** Sources with something to load from the research (not a missing scan, not gone). */
    heldSources(data: StromData = DataManager.getData()): { src: Source; clips: string[] }[] {
        const env = this.researchImagesEnv();
        return Object.values(data.sources ?? {}).flatMap(src => {
            if (!src?.imageHeld) return [];
            const clips = pendingClips(env.treeId, src, env.head);
            return clips.length ? [{ src, clips }] : [];
        });
    },

    /** Is a bulk load of the open tree running, or its summary still shown? */
    researchImagesBulkBusy(): boolean {
        return queueTreeId === DataManager.getCurrentTreeId() && (!!queue?.active || !!lastSummary);
    },

    /** The tag beside a row of a source whose image is only in the research. */
    sourceHeldTagHtml(src: Source): string {
        const treeId = DataManager.getCurrentTreeId();
        if (!src.imageHeld || shownExcerpts(treeId, src).length > 0) return '';
        const env = this.researchImagesEnv();
        if (src.imageHeld === 'missing' || pendingClips(treeId, src, env.head).length === 0) {
            const ref = sourceRefOf(src);
            const known = ref && treeId ? (src.heldClips ?? []).map(c => knownImageError(treeId, env.head, ref, c)) : [];
            const unreadable = known.some(k => k && k !== 'revoked' && k !== 'missingScan');
            // The file says "missing" of an unreadable scan too: the bridge's word of it goes first.
            const why = src.imageHeld === 'missing' && unreadable ? strings.researchImages.metaUnreadable
                : src.imageHeld === 'missing' || known.includes('missingScan') ? strings.researchImages.metaMissingScan
                : unreadable ? strings.researchImages.metaUnreadable : '';
            return why ? `<span class="source-meta source-held-reason"> — ${esc(why)}</span>` : '';
        }
        return `<span class="source-held-tag" title="${esc(strings.researchImages.held[heldReasonKey(src.imageHeld)])}">${esc(strings.researchImages.heldTag)}</span>`;
    },

    /** Size of the images loaded from the research (counted into the Sources window's excerpts total). */
    researchImagesBytes(): number {
        return researchImagesTotal(DataManager.getCurrentTreeId()).bytes;
    },

    /** Count line beside the excerpts' size: "of which from the research 3.1 MB". */
    researchImagesSizeSuffix(bytes: number): string {
        return bytes > 0 ? ` · ${strings.researchImages.sizeFromResearch(size(bytes))}` : '';
    },

    /** Rows of the filtered list: thumbnails filled in place (the one downloaded under the veil), the filter count updated (no reordering). */
    refreshHeldRows(): void {
        const container = document.getElementById('sources-list');
        if (!container) return;
        this.refreshHeldRowsIn(container);
        const chip = document.querySelector<HTMLElement>('#sources-filter [data-filter="imageHeld"]');
        if (chip) chip.textContent = strings.researchImages.filter(this.heldSources().length);
    },

    /** The rows under `container`, of refreshHeldRows. */
    refreshHeldRowsIn(container: HTMLElement): void {
        const treeId = DataManager.getCurrentTreeId();
        container.querySelectorAll<HTMLElement>('.source-row').forEach(row => {
            const id = row.querySelector<HTMLElement>('.source-row-open')?.dataset.sourceId;
            const src = id ? DataManager.getData().sources?.[id] : undefined;
            const first = src ? shownExcerpts(treeId, src)[0] : undefined;
            const icon = row.querySelector<HTMLElement>('.source-row-icon, .source-row-thumb.is-held, span.source-row-thumb[data-img-state]');
            if (src && first && icon) {
                const img = document.createElement('img');
                img.className = 'source-row-thumb';
                img.alt = '';
                setImageSource(img, first.dataUrl);
                icon.replaceWith(img);
                row.querySelector('.source-held-tag')?.remove();
            } else if (src && icon?.classList.contains('source-row-thumb')) {
                // Spec 116 §5: the one being downloaded under the veil (not the dashed frame too); one that did not come struck through.
                const ref = sourceRefOf(src);
                const state = queue && queueTreeId === treeId && ref ? heldRowState(queue, ref) : null;
                if (state && icon.dataset.imgState !== state) {
                    icon.classList.remove('is-held');
                    if (state === 'failed') setTileState(icon, 'failed', 0, null, 12);
                    else setTileState(icon, 'loading', 0);
                }
            }
        });
    },

    /** The line / warning / progress / summary under the filters (filter "Image in research"). */
    renderResearchImagesBulk(): void {
        const box = document.getElementById('sources-bulk');
        if (!box) return;
        // A followed tree's Sources window only reads (spec 117 §1).
        if (this.sourcesReadOnly()) {
            box.hidden = true;
            box.innerHTML = '';
            return;
        }
        const r = strings.researchImages;
        const env = this.researchImagesEnv();
        const mine = queue && queueTreeId === env.treeId ? queue : null;
        const held = this.heldSources();
        const images = held.reduce((n, h) => n + h.clips.length, 0);
        this.researchImagesBadge(env, held.length > 0 || (!!lastSummary && queueTreeId === env.treeId && lastSummary.phase === 'bridgeOff'));
        if (mine?.active) bulkView = 'progress';
        else if (lastSummary && queueTreeId === env.treeId && bulkView !== 'warn') bulkView = 'summary';
        if (this.sourcesFilter !== 'imageHeld' && bulkView !== 'progress' && bulkView !== 'summary') {
            box.hidden = true;
            box.innerHTML = '';
            return;
        }
        if (bulkView === 'progress' && mine) {
            const s = mine.snapshot;
            const paused = s.phase === 'paused';
            box.hidden = false;
            // 2h: what runs with "k of n" at the right, the bar, the size so far with Pause / Stop at the right.
            box.innerHTML = `<div class="sources-bulk-panel${paused ? ' is-paused' : ''}">
                <div class="prog sources-bulk-prog">
                    <div class="prog-line" role="status"><span class="prog-t sources-bulk-progress">${esc(paused ? r.bulkHeadPaused : r.bulkHead)}</span>
                        <span class="prog-k">${esc(strings.busy.kOfN(s.done, s.total))}</span></div>
                    ${barHtml(s.total ? s.done / s.total : 0, { paused })}
                    <div class="prog-line"><span>${esc(size(s.bytes))}</span>
                        <span class="prog-acts sources-bulk-buttons">
                            <button type="button" class="secondary" id="sources-bulk-pause">${esc(paused ? r.resume : r.pause)}</button>
                            <button type="button" class="secondary" id="sources-bulk-stop">${esc(r.stop)}</button>
                        </span></div>
                </div>
                <p class="sources-bulk-note">${esc(r.bulkCanClose)}</p></div>`;
            box.querySelector('#sources-bulk-pause')?.addEventListener('click', () => (paused ? mine.resume() : mine.pause()));
            box.querySelector('#sources-bulk-stop')?.addEventListener('click', () => mine.stop());
            return;
        }
        if (bulkView === 'summary' && lastSummary) {
            const s = lastSummary;
            const lines: string[] = [];
            if (s.phase === 'done') {
                const failedTotal = Object.values(s.failed).reduce((n, v) => n + (v ?? 0), 0);
                const reasons = (Object.entries(s.failed) as [LoadErrorKind, number][])
                    .filter(([, n]) => n > 0).map(([k, n]) => `${r.reasons[k]} (${n})`).join(', ');
                lines.push(sentenceJoin([r.bulkDone(s.loaded, size(s.bytes)), failedTotal ? r.bulkFailed(failedTotal, reasons) : '']));
                if (failedTotal) lines.push(r.bulkLeft);
            } else if (s.phase === 'bridgeOff') {
                // What waits; the research's state and switching it on are the header's mark (spec 172 §9).
                lines.push(sentenceJoin([r.bulkStopped(s.done, s.total, size(s.bytes)), r.bulkBridgeOffRest]));
            } else {
                lines.push(sentenceJoin([r.bulkStopped(s.done, s.total, size(s.bytes)), r.bulkStoppedRest]));
            }
            // Stopped with the research: "Load all from the research…" again, greyed until it runs (then the rest loads this way).
            const again = s.phase === 'bridgeOff' && held.length > 0;
            const off = env.mode !== 'fetch';
            box.hidden = false;
            box.innerHTML = `<div class="sources-bulk-panel" role="status">
                ${lines.map(l => `<p class="sources-bulk-text">${esc(l)}</p>`).join('')}
                <div class="sources-bulk-buttons"><button type="button" class="${again ? 'secondary' : 'primary'}" id="sources-bulk-done">${esc(r.done)}</button>${again
                    ? `<button type="button" class="primary" id="sources-bulk-again"${off ? ` disabled aria-disabled="true" title="${esc(r.researchOffWhy)}"` : ''}>${esc(r.bulkLoad)}</button>` : ''}</div></div>`;
            box.querySelector('#sources-bulk-done')?.addEventListener('click', () => {
                lastSummary = null;
                bulkView = 'line';
                this.renderSourcesList();
            });
            const againBtn = box.querySelector<HTMLElement>('#sources-bulk-again');
            againBtn?.addEventListener('click', () => {
                if (this.researchImagesEnv().mode !== 'fetch') return;
                lastSummary = null;
                bulkView = 'line';
                void runBusy(againBtn, ctl => this.openBulkImageWarning(ctl.signal), { kind: 'bridge' });
            });
            return;
        }
        if (env.mode === 'bridgeOff' && held.length > 0) {
            // The research off (spec 172 §9): the line stays with "Load all from the research…" greyed; the header's
            // mark switches it on, and the line's link comes alive with the next answer.
            bulkView = 'line';
            box.hidden = false;
            box.innerHTML = `<div class="sources-bulk-line"><span>${esc(r.bulkLine(images, held.length))}</span>
                <button type="button" class="link-button" id="sources-bulk-open" disabled aria-disabled="true" title="${esc(r.researchOffWhy)}">${esc(r.bulkLoad)}</button></div>`;
            box.querySelector('.sources-bulk-line')?.append(helpMark('imagesHeld'));
            return;
        }
        if (env.mode !== 'fetch' || held.length === 0) {
            bulkView = 'line';
            box.hidden = true;
            box.innerHTML = '';
            return;
        }
        if (bulkView === 'warn' && bulkPlan) {
            const p = bulkPlan;
            const lines = [r.bulkSummary(p.sources, p.images, size(p.bytes))];
            const notReady = p.images - p.ready;
            if (p.list && notReady > 0) lines.push(r.bulkReady(p.ready, notReady));
            const noSpace = p.free !== null && p.free < p.bytes * 1.1;
            if (p.free !== null) lines.push(noSpace ? r.bulkNoSpace(size(p.free), size(Math.max(0, p.bytes * 1.1 - p.free))) : r.bulkSpace(size(p.free)));
            box.hidden = false;
            box.innerHTML = `<div class="sources-bulk-panel" role="region" aria-labelledby="sources-bulk-title">
                <h3 class="sources-bulk-title" id="sources-bulk-title">${esc(r.bulkTitle)}</h3>
                ${lines.map(l => `<p class="sources-bulk-text">${esc(l)}</p>`).join('')}
                <div class="sources-bulk-buttons">
                    <button type="button" class="secondary" id="sources-bulk-cancel">${esc(noSpace ? r.close : r.cancel)}</button>
                    ${noSpace ? '' : `<button type="button" class="primary" id="sources-bulk-go">${esc(r.loadButton)}</button>`}
                </div></div>`;
            box.querySelector('#sources-bulk-cancel')?.addEventListener('click', () => {
                bulkView = 'line';
                this.renderResearchImagesBulk();
            });
            box.querySelector('#sources-bulk-go')?.addEventListener('click', () => this.startBulkImageLoad());
            box.querySelector<HTMLElement>('#sources-bulk-go')?.focus();
            return;
        }
        box.hidden = false;
        box.innerHTML = `<div class="sources-bulk-line"><span>${esc(r.bulkLine(images, held.length))}</span>
            <button type="button" class="link-button" id="sources-bulk-open">${esc(r.bulkLoad)}</button></div>`;
        // A202: the list of what is missing comes from the research (15 s at most): the link waits meanwhile.
        const open = box.querySelector<HTMLElement>('#sources-bulk-open');
        open?.addEventListener('click', () => void runBusy(open, ctl => this.openBulkImageWarning(ctl.signal), { kind: 'bridge' }));
        box.querySelector('.sources-bulk-line')?.append(helpMark('imagesHeld'));
    },

    /** "Load all from the research…": the warning with counts, size and free space. */
    async openBulkImageWarning(signal?: AbortSignal): Promise<void> {
        const env = this.researchImagesEnv();
        if (env.mode !== 'fetch') return;
        const held = this.heldSources();
        const images = held.reduce((n, h) => n + h.clips.length, 0);
        let list: MissingList | null = null;
        try { list = await fetchMissingList(env.base, signal); } catch { list = null; }
        // The time ran out: the link says so, no warning comes later.
        if (signal?.aborted) return;
        const known = new Map((list?.sources ?? []).map(s => [s.source, s]));
        // Sizes the research knows; the rest at their average.
        const withSize = held.filter(h => (known.get(sourceRefOf(h.src) ?? '')?.bytes ?? 0) > 0);
        const knownBytes = withSize.reduce((n, h) => n + (known.get(sourceRefOf(h.src) ?? '')?.bytes ?? 0), 0);
        const avg = withSize.length ? knownBytes / withSize.length : 150 * 1024;
        const bytes = Math.round(knownBytes + (held.length - withSize.length) * avg);
        const ready = held.reduce((n, h) => n + (known.get(sourceRefOf(h.src) ?? '')?.ready ? h.clips.length : 0), 0);
        let free: number | null = null;
        try {
            const est = await navigator.storage?.estimate?.();
            if (est && typeof est.quota === 'number' && typeof est.usage === 'number') free = Math.max(0, est.quota - est.usage);
        } catch { free = null; }
        if (signal?.aborted) return;
        bulkPlan = { list, free, images, sources: held.length, bytes, ready };
        bulkView = 'warn';
        this.renderResearchImagesBulk();
    },

    /**
     * The mark "Research off" after the Sources window's title (spec 172 §9), once there are images waiting for the
     * research (`waits`); it stays (reserved once switched on) until the window is opened again.
     */
    researchImagesBadge(env: ImagesEnv, waits: boolean): void {
        const head = document.querySelector<HTMLElement>('#sources-modal .modal-header');
        if (!head) return;
        const had = head.querySelector<HTMLElement>(':scope > .research-live--badge');
        if (had && had.dataset.researchLive === String(env.treeId ?? '')) return;
        had?.remove();
        if (!waits || !env.treeId || !env.researchId) return;
        head.querySelector(':scope > h2')?.after(this.researchLiveBadgeSlot(env.treeId, strings.researchImages.researchOffWhy));
    },

    /**
     * Start the bulk load of the filter's sources (ready ones first). An output's (`output`) loads only its own
     * sources and takes also the images the browser has no room to keep.
     */
    startBulkImageLoad(output?: { sources: ReadonlySet<string>; unstored: Map<string, SourceExcerpt[]> }): ResearchImageQueue | null {
        const env = this.researchImagesEnv();
        const treeId = env.treeId;
        if (!treeId || env.mode !== 'fetch') return null;
        if (queue?.active) return queue;
        const known = new Map((bulkPlan?.list?.sources ?? []).map(s => [s.source, s]));
        const held = this.heldSources().filter(h => !output || output.sources.has(h.src.id));
        const idOf = new Map(held.map(h => [sourceRefOf(h.src)!, h.src.id]));
        const tasks = held.map(h => {
            const ref = sourceRefOf(h.src)!;
            return { sourceRef: ref, clips: h.clips, ready: !!known.get(ref)?.ready };
        });
        if (tasks.length === 0) return null;
        const q = new ResearchImageQueue(tasks,
            async (ref, clip, signal) => {
                const now = this.researchImagesEnv();
                const got = await loadResearchImage(treeId, now.base || env.base, now.head, ref, clip, signal, { unstored: !!output });
                const id = idOf.get(ref);
                if (output && id && typeof got === 'object' && 'key' in got
                    && !storedImagesOf(treeId, { refn: ref } as Source).some(r => r.key === got.key)) {
                    output.unstored.set(id, [...(output.unstored.get(id) ?? []), got.excerpt]);
                }
                return got;
            },
            () => {
                const now = this.researchImagesEnv();
                return now.treeId === treeId && now.mode === 'fetch';
            });
        queue = q;
        queueTreeId = treeId;
        lastSummary = null;
        rowFinished = false;
        bulkView = 'progress';
        q.subscribe(() => {
            this.refreshResearchMenu();
            if (document.getElementById('sources-modal')?.classList.contains('active')) {
                this.renderResearchImagesBulk();
                // The row being downloaded under the veil, one that did not come struck through (spec 116 §5).
                if (this.sourcesFilter === 'imageHeld') this.refreshHeldRows();
            }
        });
        // Nothing gives way to space while the load runs.
        const release = holdResearchImages();
        void q.start().then(end => {
            release();
            lastSummary = end;
            rowFinished = true;
            bulkView = 'summary';
            this.refreshResearchMenu();
            if (document.getElementById('sources-modal')?.classList.contains('active')) this.renderSourcesList();
        });
        this.renderResearchImagesBulk();
        return q;
    },

    /**
     * The Research menu's row "Images in the research · N": N sources whose image is only in the
     * research, offered while the research hands images out; during the bulk load its progress
     * (sources done / all), with ✓ at its end until the Sources window opens. Null: no row.
     * It never lights the Research button's dot (only a state that needs action does, D7).
     */
    researchImagesMenuItem(): { label: string } | null {
        const r = strings.researchImages;
        const treeId = DataManager.getCurrentTreeId();
        if (queue && queueTreeId === treeId && (queue.active || rowFinished)) {
            const s = queue.snapshot;
            return { label: `${r.menuRowProgress(s.done, s.total)}${queue.active ? '' : ' ✓'}` };
        }
        if (this.researchImagesEnv().mode !== 'fetch') return null;
        const n = this.heldSources().length;
        return n > 0 ? { label: r.menuRow(n) } : null;
    },

    /** The images row: the Sources window with the "Image in research" filter. */
    researchActionHeldImages(): void {
        this.closeActionsMenu();
        this.sourcesFilter = 'imageHeld';
        this.showSourcesDialog();
    },

    /** The Sources window opened: a finished load leaves the menu row, the filter shows the bulk line. */
    researchImagesSourcesOpened(): void {
        this.ensureResearchImages();
        // Opened again: a mark switched on meanwhile (its place kept) goes; the list draws it anew when it waits.
        document.querySelector('#sources-modal .modal-header > .research-live--badge')?.remove();
        if (rowFinished && !queue?.active) {
            rowFinished = false;
            this.refreshResearchMenu();
        }
    },

    /** Settings → "Load all…": the Sources window with the filter and the warning open. */
    async showHeldImagesBulk(treeId: TreeId): Promise<void> {
        if (DataManager.getCurrentTreeId() !== treeId) await this.switchToTree(treeId, { follow: false });
        if (DataManager.getCurrentTreeId() !== treeId) return;
        this.closeTreeManagerDialog();
        this.sourcesFilter = 'imageHeld';
        this.showSourcesDialog();
        // A153: the list of what is missing comes from the research (15 s at most): the window's own link waits
        // meanwhile, as when clicked there (A202); a progress toast without it.
        const open = document.querySelector<HTMLElement>('#sources-bulk-open') ?? document.createElement('button');
        await runBusy(open, ctl => this.openBulkImageWarning(ctl.signal), { kind: 'bridge', toastWhenGone: true });
    },

    // ==================== RESEARCH TREE SETTINGS ====================

    /** The section "Source images" in the research tree settings (filled once the tree's images are read). */
    async renderResearchImagesSettings(treeId: TreeId, host: HTMLElement): Promise<void> {
        const data = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : await TreeManager.getTreeData(treeId).catch(() => null);
        if (!data) return;
        await primeResearchImages(treeId);
        const t = strings.researchImages.settings;
        const total = researchImagesTotal(treeId);
        const isCurrent = DataManager.getCurrentTreeId() === treeId;
        const env = isCurrent ? this.researchImagesEnv() : null;
        const held = isCurrent ? this.heldSources(data) : [];
        if (!hasResearchImages(treeId, data)) {
            host.innerHTML = '';
            return;
        }
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        const fetch = env?.mode === 'fetch';
        const known = new Map((bulkPlan?.list?.sources ?? []).map(s => [s.source, s.bytes]));
        const heldBytes = held.reduce((n, h) => n + (known.get(sourceRefOf(h.src) ?? '') ?? 0), 0);
        host.innerHTML = `<section class="research-images">
            <h3 class="research-images-title">${esc(t.section)}</h3>
            ${fetch ? `<label class="settings-checkbox">
                <input type="checkbox" id="research-images-auto"${link?.autoLoadImages !== false ? ' checked' : ''}>
                <span class="settings-text"><span class="settings-name">${esc(t.auto)}</span>
                <span class="settings-desc">${esc(t.autoDesc)}</span></span></label>` : ''}
            <div class="research-images-grid settings-desc">
                ${total.images > 0 ? `<span id="research-images-loaded">${esc(t.loaded(total.sources, size(total.bytes)))}</span>
                    <button type="button" class="link-button" id="research-images-remove">${esc(t.remove)}</button>` : ''}
                ${fetch && held.length > 0 ? `<span id="research-images-held">${esc(heldBytes > 0 ? t.held(held.length, size(heldBytes)) : t.heldCount(held.length))}</span>
                    <button type="button" class="link-button" id="research-images-load-all">${esc(t.loadAll)}</button>` : ''}
            </div></section>`;
        host.querySelector<HTMLInputElement>('#research-images-auto')?.addEventListener('change', (e) => {
            const on = (e.target as HTMLInputElement).checked;
            TreeManager.patchResearchLink(treeId, { autoLoadImages: on ? undefined : false });
        });
        host.querySelector('#research-images-remove')?.addEventListener('click', async () => {
            const now = researchImagesTotal(treeId);
            const ok = await this.showConfirm(
                `${t.removeBody(now.sources, now.images, size(now.bytes))} ${t.removeKeep}`,
                t.removeTitle, { confirmLabel: t.removeConfirm });
            if (!ok) return;
            await removeResearchImages(treeId);
            void this.renderResearchImagesSettings(treeId, host);
        });
        host.querySelector('#research-images-load-all')?.addEventListener('click', () => {
            this.closeResearchTreeSettings();
            void this.showHeldImagesBulk(treeId);
        });
    },

    // ==================== EXPORT ====================

    /** The export dialog opens: offer source images for a tree that has anything to do with them. */
    setupExportSourceImages(treeId: string | null): void {
        exportImagesTreeId = null;
        exportLoad?.stop();
        exportLoad = null;
        exportFree = null;
        exportUnstored = new Map();
        exportFailed = 0;
        const fieldset = document.getElementById('export-source-images');
        const attachLabel = document.querySelector<HTMLElement>('#export-content-attachments + span');
        const progress = document.getElementById('export-images-progress');
        if (progress) { progress.hidden = true; progress.innerHTML = ''; }
        if (attachLabel) attachLabel.textContent = strings.privacy.contentAttachments;
        this.setExportImagesFoldNote('');
        if (!fieldset) return;
        fieldset.hidden = true;
        fieldset.innerHTML = '';
        if (!treeId || treeId !== DataManager.getCurrentTreeId()) return;
        this.ensureResearchImages();
        if (!hasResearchImages(treeId, DataManager.getData())) return;
        exportImagesTreeId = treeId;
        if (attachLabel) attachLabel.textContent = strings.researchImages.export.attachmentsOnly;
        fieldset.hidden = false;
        // The complete export takes all of them while the research runs (B094).
        fieldset.dataset.want = 'all';
        this.renderExportSourceImages();
        const again = (): void => {
            if (exportImagesTreeId !== treeId || exportLoad) return;
            this.renderExportSourceImages();
            this.updateExportSizeEstimate();
        };
        if (!researchImagesPrimed(treeId)) void primeResearchImages(treeId).then(again);
        void storageEstimate().then(est => {
            if (!est?.quota || est.usage === undefined || exportImagesTreeId !== treeId) return;
            exportFree = Math.max(0, est.quota - est.usage);
            again();
        });
        const env = this.researchImagesEnv();
        if (env.mode === 'fetch' && this.heldSources().length > 0 && exportMissing?.treeId !== treeId) {
            exportMissing = { treeId, list: null, loading: true };
            void fetchMissingList(env.base).catch(() => null).then(list => {
                if (exportMissing?.treeId !== treeId) return;
                exportMissing = { treeId, list, loading: false };
                again();
            });
        }
    },

    /** The choice wanted (the default, a preset, a click); drawn as "in the app" while the research cannot give the rest. */
    setExportSourceImages(want: SourceImagesChoice): void {
        const fieldset = document.getElementById('export-source-images');
        if (!fieldset || !exportImagesTreeId) return;
        fieldset.dataset.want = want;
        this.renderExportSourceImages();
    },

    /** The export's sources (after its scope and its protection of the living) with images only in the research. */
    exportHeldSources(): { src: Source; clips: string[] }[] {
        const left = this.exportSourceIds();
        return this.heldSources().filter(h => !left || left.has(h.src.id));
    },

    /** The three choices of source images, with what each brings. */
    renderExportSourceImages(): void {
        const fieldset = document.getElementById('export-source-images');
        if (!fieldset || !exportImagesTreeId) return;
        // The sources the protection leaves are being read: drawn at its end (syncExportPrivacyEffects).
        if (this.exportSourcesReading()) return;
        const x = strings.researchImages.export;
        const inApp = this.exportAppImages();
        const env = this.researchImagesEnv();
        const held = this.exportHeldSources();
        const heldBytes = this.exportHeldBytes();
        const space = exportFree ?? bulkPlan?.free ?? null;
        const noSpace = space !== null && heldBytes > 0 && space < heldBytes * 1.1;
        const allOff = env.mode !== 'fetch' ? (env.mode === 'device' ? x.allDevice : x.allOff)
            : held.length === 0 ? x.allNone
            : noSpace ? strings.researchImages.bulkNoSpace(size(space!), size(heldBytes * 1.1 - space!)) : '';
        let choice = (fieldset.dataset.want as SourceImagesChoice) || 'app';
        if (choice === 'all' && allOff) choice = 'app';
        fieldset.dataset.choice = choice;
        // What stays out: said while the file would have the images otherwise.
        const missing = held.reduce((n, h) => n + h.clips.length, 0);
        const withSources = (document.getElementById('export-content-sources') as HTMLInputElement | null)?.checked !== false;
        const o = strings.researchImages.output;
        const note = choice !== 'app' || !missing || !withSources ? '' : env.mode === 'bridgeOff' ? o.off(missing) : o.only(missing);
        const radio = (value: SourceImagesChoice, title: string, sub: string, disabled = false): string => `
            <label class="content-radio sel-opt${choice === value ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}" data-sel-form="row">
                <input type="radio" name="export-source-images" value="${value}"${choice === value ? ' checked' : ''}${disabled ? ' disabled' : ''}>
                <span class="content-radio-text"><span class="content-radio-title">${esc(title)}</span>${sub ? `<span class="content-radio-sub">${esc(sub)}</span>` : ''}</span>
            </label>`;
        this.setExportImagesFoldNote(note);
        fieldset.innerHTML = `<legend>${esc(x.legend)}</legend>`
            + radio('none', x.none, '')
            + radio('app', x.app, x.appSub(inApp.images, size(inApp.bytes)))
            + radio('all', x.all, allOff || (heldBytes > 0 ? x.allSub(held.length, size(heldBytes)) : x.allSubCount(held.length)), !!allOff)
            + (note ? `<p class="export-images-note">${esc(note)}</p>` : '');
        fieldset.querySelectorAll<HTMLInputElement>('input[name="export-source-images"]').forEach(input => {
            input.addEventListener('change', () => {
                if (!input.checked) return;
                fieldset.dataset.want = input.value;
                this.renderExportSourceImages();
                this.onExportContentChange();
            });
        });
    },

    /** The same sentence of what stays out under the folded content (a phone). */
    setExportImagesFoldNote(note: string): void {
        const el = document.getElementById('export-images-fold-note');
        if (!el) return;
        el.textContent = note;
        el.hidden = !note;
    },

    /** The images of the export's sources the app has, and their size. */
    exportAppImages(): { images: number; bytes: number } {
        const left = this.exportSourceIds();
        const out = { images: 0, bytes: 0 };
        for (const src of Object.values(DataManager.getData().sources ?? {})) {
            if (!src || (left && !left.has(src.id))) continue;
            for (const e of shownExcerpts(exportImagesTreeId, src)) {
                out.images++;
                out.bytes += e.sizeBytes || 0;
            }
        }
        return out;
    },

    /** Approximate size of what is only in the research (the bridge's list; the rest at its average). */
    exportHeldBytes(): number {
        const list = exportMissing?.list ?? bulkPlan?.list ?? null;
        const held = this.exportHeldSources();
        if (!list || held.length === 0) return 0;
        const known = new Map(list.sources.map(s => [s.source, s.bytes]));
        const sizes = held.map(h => known.get(sourceRefOf(h.src) ?? '') ?? 0);
        const withSize = sizes.filter(b => b > 0);
        const avg = withSize.length ? withSize.reduce((a, b) => a + b, 0) / withSize.length : 0;
        return Math.round(sizes.reduce((n, b) => n + (b > 0 ? b : avg), 0));
    },

    /** The choice for the export's content options (undefined: not offered, excerpts go with attachments). */
    exportSourceImagesOption(quick: boolean): { sourceImages: SourceImagesChoice; researchExcerpts?: OutputExcerpts } | undefined {
        const treeId = quick ? DataManager.getCurrentTreeId() : exportImagesTreeId;
        if (!treeId || treeId !== DataManager.getCurrentTreeId()) return undefined;
        if (quick) {
            // Saving to a file takes the images in the app.
            if (researchImagesTotal(treeId).images === 0) return undefined;
        }
        const fieldset = document.getElementById('export-source-images');
        const choice: SourceImagesChoice = quick ? 'app' : ((fieldset?.dataset.choice as SourceImagesChoice) || 'app');
        if (choice === 'none') return { sourceImages: 'none' };
        if (exportRefs) return { sourceImages: choice, researchExcerpts: exportRefs };
        const researchExcerpts: Record<string, SourceExcerpt[]> = {};
        for (const src of Object.values(DataManager.getData().sources ?? {})) {
            const stored = src ? storedImagesOf(treeId, src) : [];
            const all = [...stored.map(s => s.excerpt), ...(src ? exportUnstored.get(src.id) ?? [] : [])];
            if (all.length) researchExcerpts[src.id] = all;
        }
        return { sourceImages: choice, researchExcerpts };
    },

    /** The export's images from the research given as references until the returned release: a file with thousands of them is never one text. */
    async holdExportImages(quick: boolean): Promise<() => void> {
        const taken = this.exportSourceImagesOption(quick)?.researchExcerpts;
        if (!taken) return () => { /* none */ };
        const refs = await excerptRefs(taken);
        exportRefs = refs.excerpts;
        return () => {
            if (exportRefs === refs.excerpts) exportRefs = null;
            refs.release();
        };
    },

    /** Size the choice adds to the export estimate, and whether it is a guess. */
    exportSourceImagesBytes(): { bytes: number; approx: boolean } | null {
        if (!exportImagesTreeId) return null;
        const fieldset = document.getElementById('export-source-images');
        const choice = (fieldset?.dataset.choice as SourceImagesChoice) || 'app';
        if (choice === 'none') return { bytes: 0, approx: false };
        const app = this.exportAppImages().bytes;
        return choice === 'all' ? { bytes: app + this.exportHeldBytes(), approx: true } : { bytes: app, approx: false };
    },

    /**
     * Export with "All from the research": load the rest first (the dialog's
     * footer shows it, Stop ends it), then go on. Returns false when the
     * export should not go on (stopped, the research stopped running).
     * Those the app kept and its store has no more are loaded again with every
     * choice that takes them, else counted as missing.
     */
    async loadImagesBeforeExport(quick: boolean): Promise<boolean> {
        if (!quick) await this.exportSourcesKnown();
        const fieldset = document.getElementById('export-source-images');
        exportFailed = 0;
        // Without the sources there is nothing to load; under a protection only what it leaves in.
        if ((document.getElementById('export-content-sources') as HTMLInputElement | null)?.checked === false) return true;
        const taken = this.exportSourceImagesOption(quick)?.researchExcerpts;
        if (!taken) return true;
        if (quick || fieldset?.dataset.choice !== 'all' || this.researchImagesEnv().mode !== 'fetch') {
            const left = quick ? null : this.exportSourceIds();
            const again = await this.refillOutputImages(Object.fromEntries(Object.entries(taken).filter(([id]) => !left || left.has(id))));
            again.unstored.forEach((list, id) => exportUnstored.set(id, [...(exportUnstored.get(id) ?? []), ...list]));
            exportFailed = again.missing;
            return true;
        }
        await recheckStoredImages(exportImagesTreeId!);
        const held = this.exportHeldSources();
        if (held.length === 0) return true;
        const progress = document.getElementById('export-images-progress');
        const buttons = document.querySelector<HTMLElement>('#export-password-modal .export-buttons');
        const x = strings.researchImages.export;
        // A bulk load already running: the export waits for it.
        const q = queue?.active ? queue
            : this.startBulkImageLoad({ sources: new Set(held.map(h => h.src.id)), unstored: exportUnstored });
        if (!q) return true;
        const draw = (s: QueueSnapshot): void => {
            if (!progress) return;
            progress.hidden = false;
            progress.innerHTML = `<p class="export-images-progress-text">${esc(x.loadingBefore(s.done, s.total))}</p>
                ${barHtml(s.total ? s.done / s.total : 0)}
                <button type="button" class="secondary" id="export-images-stop">${esc(strings.researchImages.stop)}</button>`;
            progress.querySelector('#export-images-stop')?.addEventListener('click', () => q.stop());
        };
        if (buttons) buttons.style.display = 'none';
        draw(q.snapshot);
        const off = q.subscribe(draw);
        exportLoad = { stop: () => q.stop() };
        const end = await q.finished;
        off();
        exportLoad = null;
        if (buttons) buttons.style.display = '';
        if (end.phase !== 'done') {
            if (progress) {
                progress.hidden = false;
                progress.innerHTML = `<p class="export-images-progress-text">${esc(x.stopped(end.loaded))}</p>`;
            }
            this.renderExportSourceImages();
            return false;
        }
        const failed = Object.values(end.failed).reduce((n, v) => n + (v ?? 0), 0);
        exportFailed = failed;
        if (progress) {
            progress.hidden = false;
            progress.innerHTML = `<p class="export-images-progress-text">${esc(failed ? `${x.writing} ${x.skipped(failed)}` : x.writing)}</p>`;
        }
        return true;
    },

    /** The sentence on the images the export asked for that did not come ('' when all came). */
    exportFailedImagesLine(): string {
        return exportFailed > 0 ? strings.researchImages.export.skipped(exportFailed) : '';
    },

    /** Was the export loading images (the footer shows it)? Esc / Cancel stops it. */
    stopExportImageLoad(): void {
        exportLoad?.stop();
    },

    // ==================== GIFT (1220) ====================

    /**
     * The research's list of what it left out, for an output's estimate (the gift's guide): the one read, else read
     * once while the research runs (`onCame` when it came); null while not known.
     */
    heldImagesListFor(treeId: string | null, onCame: () => void): MissingList | null {
        if (!treeId) return null;
        if (exportMissing?.treeId === treeId) return exportMissing.list;
        const env = this.researchImagesEnv();
        if (env.mode !== 'fetch' || env.treeId !== treeId) return bulkPlan?.list ?? null;
        exportMissing = { treeId, list: null, loading: true };
        void fetchMissingList(env.base).catch(() => null).then(list => {
            if (exportMissing?.treeId !== treeId) return;
            exportMissing = { treeId, list, loading: false };
            if (list) onCame();
        });
        return null;
    },

    /**
     * The research's images of an output's sources (a gift, a book, saved pages), by source id: those the app keeps,
     * and with `load` while the research runs the rest loaded first, one by one over its bridge, kept in the app as
     * "Load all from the research…" keeps them (one there is no room for goes into the output only). A failed image
     * stays out; an abort or the research no longer running ends the load.
     */
    async researchImagesForOutput(sources: readonly Source[], load: boolean, signal?: AbortSignal,
        tick?: (done: number, total: number) => void): Promise<Record<string, SourceExcerpt[]>> {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId) return {};
        const release = holdResearchImages();
        try {
            await recheckStoredImages(treeId);
            const env = this.researchImagesEnv();
            const loaded = new Map<string, StoredResearchImage[]>();
            if (load && env.mode === 'fetch' && env.treeId === treeId) {
                const jobs = sources.flatMap(src => {
                    const ref = sourceRefOf(src);
                    return ref ? pendingClips(treeId, src, env.head).map(clip => ({ id: src.id, ref, clip })) : [];
                });
                let done = 0;
                if (jobs.length) tick?.(0, jobs.length);
                for (const job of jobs) {
                    if (signal?.aborted) break;
                    const now = this.researchImagesEnv();
                    if (now.mode !== 'fetch' || now.treeId !== treeId) break;
                    const got = await loadResearchImage(treeId, now.base || env.base, now.head, job.ref, job.clip, signal, { unstored: true });
                    if (typeof got === 'object' && 'key' in got) loaded.set(job.id, [...(loaded.get(job.id) ?? []), got]);
                    tick?.(++done, jobs.length);
                }
            }
            const out: Record<string, SourceExcerpt[]> = {};
            for (const src of sources) {
                const stored = storedImagesOf(treeId, src);
                const kept = new Set(stored.map(r => r.key));
                const all = [...stored, ...(loaded.get(src.id) ?? []).filter(r => !kept.has(r.key))];
                if (all.length) out[src.id] = all.map(r => r.excerpt);
            }
            return out;
        } finally {
            release();
        }
    },

    /** The sources with an image only in the research or kept in the app from it: those an output asks about. */
    outputImageSourceIds(data: StromData): Set<string> {
        const treeId = DataManager.getCurrentTreeId();
        return new Set(Object.values(data.sources ?? {})
            .filter(s => !!s.heldClips?.length || (treeId && storedImagesOf(treeId, s).length > 0)).map(s => s.id));
    },

    /**
     * An output's images from the research, as stand-ins its writer fills (image-standin.ts): those kept in the app and,
     * while the research runs, the rest loaded. `note` says how many are missing and why ('' for none), `whole` are
     * the images themselves, those kept in the app by reference (a window kept open saves its file from them).
     * They stay in the app's store until `release`. Aborted: an AbortError.
     */
    async loadOutputImages(sources: readonly Source[], signal?: AbortSignal, tick?: (done: number, total: number) => void,
    ): Promise<{ whole: OutputExcerpts; excerpts: OutputExcerpts; missing: number; note: (o: typeof strings.researchImages.output) => string; release: () => void }> {
        const letGo = holdResearchImages();
        try {
            const whole = sources.length ? await this.researchImagesForOutput(sources, true, signal, tick) : {};
            if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
            const missing = missingImageKeys(sources, whole).size;
            const note = missingNote(missing, this.researchImagesEnv().mode);
            const held = await excerptStandIns(whole);
            return { whole, excerpts: held.excerpts, missing, note, release: () => { held.release(); letGo(); } };
        } catch (e) {
            letGo();
            throw e;
        }
    },

    /**
     * Images taken for an output before (`whole`), looked after right before it is written: one gone from the app's
     * store meanwhile is loaded again while the research runs, else left out and counted (`missing`; `note` says them with those missing `before`).
     * `unstored`: those that came again and the browser had no room to keep, by source id. The caller holds the images
     * (holdResearchImages) until the output is written.
     */
    async refillOutputImages(whole: OutputExcerpts, before = 0): Promise<{
        whole: OutputExcerpts; missing: number; note: (o: typeof strings.researchImages.output) => string; unstored: Map<string, SourceExcerpt[]>;
    }> {
        const treeId = DataManager.getCurrentTreeId();
        const unstored = new Map<string, SourceExcerpt[]>();
        const out: Record<string, SourceExcerpt[]> = {};
        let missing = 0;
        if (treeId) await recheckStoredImages(treeId);
        for (const [id, list] of Object.entries(whole)) {
            out[id] = [];
            for (const e of list) {
                const image = poolIdOf(e.dataUrl);
                if (!image || isOutsideImage(image)) { out[id].push(e); continue; }
                const env = this.researchImagesEnv();
                const src = DataManager.getData().sources?.[id];
                const ref = src ? sourceRefOf(src) : null;
                const got = treeId && ref && e.clip && env.mode === 'fetch' && env.treeId === treeId
                    ? await loadResearchImage(treeId, env.base, env.head, ref, e.clip, undefined, { unstored: true }) : null;
                if (got && typeof got === 'object' && 'key' in got) {
                    out[id].push(got.excerpt);
                    if (!poolIdOf(got.excerpt.dataUrl)) unstored.set(id, [...(unstored.get(id) ?? []), got.excerpt]);
                } else missing++;
            }
        }
        return { whole: out, missing, note: missingNote(before + missing, this.researchImagesEnv().mode), unstored };
    },

    /**
     * The images of an output's sources only in the research now, as its dialog says them: the count and the
     * sentence when the research cannot give them ('' while it can, or none is missing).
     */
    outputImagesMissing(sources: readonly Source[]): { count: number; canLoad: boolean; note: string } {
        const env = this.researchImagesEnv();
        const count = sources.reduce((n, src) => n + pendingClips(env.treeId, src, env.head).length, 0);
        const canLoad = env.mode === 'fetch';
        const o = strings.researchImages.output;
        return { count, canLoad, note: !count || canLoad ? '' : env.mode === 'bridgeOff' ? o.off(count) : o.only(count) };
    },
});
