/**
 * Sources / citations UI: the per-tree Sources manager, the source viewer, the
 * single-source editor (with the entry's excerpts), and the citation chips +
 * source picker shown on persons, life events and partnerships.
 *
 * Citing and unciting go straight through DataManager (each its own undoable
 * action). The editor stages everything — fields, excerpts, a page kept as an
 * attachment — and saves it in one undo step.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { clearLongList, drawLongList } from './long-list.js';
import { handedFromAt, handedFromHtml } from './handed-from-ui.js';
import { imgSrcAttr, setImageSource } from '../image-src.js';
import { remoteThumbAddr } from '../image-ref.js';
import { researchActionLabel } from './research-open-mark.js';
import { researchLinkMark, researchSourceRef } from '../research-link.js';
import { rememberDeletedSource, sourceRetractEditMode, sourceRetractOffered } from '../source-retract.js';
import { DataManager, CitedFact, personCitationField, SourceCitationRef } from '../data.js';
import { bookUrl, makeOtherPage, nextImage, imageNumberInUrl, urlForImage, sameBookReference } from '../source-page.js';
import { buildNameIndex, familyCitations, namesAnotherPerson, pickerGroups, type CitedAt } from '../source-picker-groups.js';
import { sourcePlaceSearchText, recognizeLocation, imageWord, hasPlaceFields, sourcePlaceParts, sourcePlaceLine } from '../source-location.js';
import { MQ_MOBILE } from '../breakpoints.js';
import { sourceTranslation } from '../source-translation.js';
import { TreeRenderer } from '../renderer.js';
import { TreeManager } from '../tree-manager.js';
import { treeMedia } from '../media.js';
import { SettingsManager } from '../settings.js';
import { PersonId, PartnershipId, Source, SourceExcerpt, MediaOriginal, MediaPlace, StromData } from '../types.js';
import { MAX_EXCERPTS_UI } from '../model-values.js';
import { strings } from '../strings.js';
import { personEvidence } from '../evidence-level.js';
import { uiModule } from './module.js';
import { emptyStateHtml } from './empty-state.js';
import { autoGrowAll } from './autogrow.js';
import { iconSvg } from '../icons.js';
import { safeHttpUrl } from '../validation.js';
import { formatFlexDate, normalizeDateInput, formatDateForInput, yearOf } from '../dates.js';
import { focusFirstInvalidDate, refreshDateChecks } from './date-field-check.js';
import { dataUrlByteSize } from '../photo.js';
import { totalExcerptBytes } from '../attachments.js';
import { excerptFromDataUrl, excerptImageUrl } from '../excerpts.js';
import { shownExcerpts } from '../research-images.js';
import { imageLoads, type FieldKey, type ImageLoadState, type ImageFailReason } from '../image-loads.js';
import { isPendingImageUrl, type ImageRef } from '../research-image-refs.js';
import { imgGlyphHtml, imgStateAttr, waitingTileHtml } from './image-slot.js';
import { openCropEditor, compressWholeImage, CropRegion } from './crop-editor.js';
import { coupleEventLabel } from '../events.js';
import { eventTypeLabel } from './person-events.js';
import { verifiedOffer, isOlderSource, researchReadSource, unverifiedOlderSources } from '../research-sync.js';
import { shownName } from '../person-name.js';
import { CitationFact, citationFact, orderedCitations, shownCitationOrder } from '../citation-order.js';
import { CitationHolder, citationMainOf } from '../citation-quality.js';
import { citationMainShown, citationMainOffered, citationRemoveTaken } from '../citation-gates.js';
import { CiteBarGates, citationFactWords, citeBar, citeBarHtml, citeMainToast, unciteToast } from '../citation-bar.js';
import { BROWSE_CHANGED_EVENT } from './browse-mode-ui.js';

/** The open viewer and the Sources dialog follow view mode turned on or off (spec 153 §3); installed once. */
let browseRedrawHooked = false;

/** What a citation applies to: a person, one of their events, or a partnership. */
/** What a citation is made on: a person (as a whole, or their birth / death), one of their events, a union. */
export type CitationContext = { personId: PersonId; eventId?: string; fact?: CitedFact } | { partnershipId: PartnershipId; eventId?: string; fact?: 'divorce' };

/** An excerpt staged in the editor, with what only lives until the editor closes. */
export interface ExcerptDraft {
    excerpt: SourceExcerpt;
    /** The image it was cut from (a pasted screenshot, an uploaded file) — for "Crop". */
    original?: Blob;
    /** The whole page to save as an attachment of this person on Save. */
    pendingPage?: { personId: PersonId; dataUrl: string; name: string };
    /** `original`'s identity (a tree linked to Strom Research): it goes to the research on Save. */
    originalMeta?: MediaOriginal;
    /** Where the crop lies on `original` (as shown), unless the page was turned in the editor. */
    cropRegion?: CropRegion;
}

/** HTML-escape a user string for safe innerHTML insertion. */
function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Human-readable byte size (kB / MB). */
function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

/** Secondary line for a source: repository / reference joined with a middot. */
export function sourceMeta(source: Source): string {
    return [source.repository, source.reference].filter(Boolean).join(' · ');
}

/**
 * A citation chip's tooltip (spec 075 §4): the title, the book (archive ·
 * call number) and the entry (folio · image · the rest, or an older
 * source's whole location), one per line, the empty ones left out.
 */
export function sourceChipTitle(src: Source): string {
    const p = sourcePlaceParts(src);
    return [src.title?.trim() ?? '', p.book.join(' · '), p.whole ?? p.entry.join(' · ')].filter(Boolean).join('\n');
}

/** The viewer's place rows (spec 075 §2): Book, Entry, or an older source's Location; empty when nothing is known. */
export function sourceViewerPlaceHtml(src: Source): string {
    const s = strings.sources;
    const p = sourcePlaceParts(src);
    const rows: [string, string][] = [];
    if (p.book.length) rows.push([s.viewerBook, p.book.join(' · ')]);
    if (p.entry.length) rows.push([s.viewerEntry, p.entry.join(' · ')]);
    if (p.whole) rows.push([s.viewerLocation, p.whole]);
    if (!rows.length) return '';
    return `<dl class="viewer-place">${rows.map(([dt, dd]) => `<dt>${esc(dt)}</dt><dd>${esc(dd)}</dd>`).join('')}</dl>`;
}

/** Label of a QUAY value as the editor names it (0 reads as "uncertain"). */
export function qualityLabel(q: number | undefined): string {
    if (q === undefined) return '';
    return q >= 3 ? strings.sources.quality3 : q === 2 ? strings.sources.quality2 : strings.sources.quality1;
}

/** A crop of a source on its way after the tree, or one that did not come (imageLoads.waitingExcerpts). */
export interface WaitingExcerpt { key: FieldKey; state: ImageLoadState; reason?: ImageFailReason; ref: ImageRef; record: SourceExcerpt }

/** The ratio of an image of the research (`_WIDTH/_HEIGHT`) for its place while it comes (spec 116 §1.4). */
export function refRatioStyle(ref: Pick<ImageRef, 'width' | 'height'>): string {
    return ref.width && ref.height ? ` style="aspect-ratio: ${ref.width} / ${ref.height}"` : '';
}

/**
 * A crop as the source's viewer and editor show it while it comes or once it
 * did not (spec 116 §5, as §4.4): its place in the image's ratio under the
 * veil with "Loading the photo…"; the struck-through picture with "Not
 * loaded" and, under it, "The photo did not load." with Try again.
 */
export function waitingExcerptHtml(w: WaitingExcerpt, cls: string): string {
    const ph = strings.photos;
    // It stays in the research (spec 160 K5.2): its small picture, no veil.
    if (imageLoads.thumbOf(w.key)) {
        const said = w.state === 'remote' && w.reason === 'offline' ? `<div class="busy-msg excerpt-wait-msg" role="status"><span>${esc(ph.inResearch)}</span></div>` : '';
        return `<div class="${cls} excerpt-wait is-remote"${refRatioStyle(w.ref)}><img ${imgSrcAttr(remoteThumbAddr(w.ref.sha))} alt="${esc(w.record.caption ?? '')}"></div>${said}`;
    }
    const loading = w.state === 'pending';
    const box = `<div class="${cls} excerpt-wait"${imgStateAttr(loading ? 'loading' : 'failed')}${refRatioStyle(w.ref)} role="img"`
        + ` aria-label="${esc(loading ? ph.ariaLoading : ph.ariaFailed)}">`
        + `${loading ? imgGlyphHtml('image', ph.loading) : imgGlyphHtml('image-off', ph.tileFailed)}</div>`;
    if (loading) return box;
    return `${box}<div class="busy-msg excerpt-wait-msg" role="status"><span>${esc(ph.failed)}</span>`
        + `<button type="button" class="link" data-excerpt-retry="${esc(w.key)}">${esc(strings.busy.retry)}</button></div>`;
}

/** Thumbnail (or document icon) for a source, in one of the three sizes. */
export function sourceThumbHtml(src: Source, kind: 'chip' | 'row' | 'picker'): string {
    // Excerpts of the file first, then those loaded from the research.
    const first = shownExcerpts(DataManager.getCurrentTreeId(), src)[0];
    if (first && kind === 'chip') return `<img class="source-${kind}-thumb" ${imgSrcAttr(excerptImageUrl(first))} alt="">`;
    // Lists: the image comes when the row scrolls into view (hydrateThumbs).
    // Putting every excerpt into the markup parsed and escaped ~100 MB of
    // text for a catalog of a few hundred scans.
    if (first) return `<img class="source-${kind}-thumb" data-thumb-source="${esc(src.id)}" alt="">`;
    // Its crop is on its way after the tree, or did not come (spec 116 §5): small, so no glyph while it comes.
    const waiting = imageLoads.waitingExcerpts(src.id)[0];
    if (waiting && imageLoads.thumbOf(waiting.key)) return `<img class="source-${kind}-thumb" ${imgSrcAttr(remoteThumbAddr(waiting.ref.sha))} alt="">`;
    if (waiting) {
        return waitingTileHtml(waiting.state === 'pending' ? 'loading' : 'failed',
            { tag: 'span', cls: `source-${kind}-thumb is-waiting`, px: 0, glyph: kind === 'chip' ? 11 : 12, attrs: ' aria-hidden="true"' });
    }
    // The image is only in the research: a dashed outline in its place.
    if (src.imageHeld && src.imageHeld !== 'missing') {
        return `<span class="source-${kind}-thumb is-held" title="${esc(strings.researchImages.held[heldReasonKey(src.imageHeld)])}" aria-hidden="true"></span>`;
    }
    return `<span class="source-${kind}-icon" aria-hidden="true">${iconSvg('file', { size: kind === 'chip' ? 13 : 16 })}</span>`;
}

/** The sentence key of a held image's reason (unknown reasons read as "other"). */
export function heldReasonKey(held: Source['imageHeld']): 'scope' | 'limit' | 'later' | 'other' {
    return held === 'scope' || held === 'limit' || held === 'later' ? held : 'other';
}

/** "Try again" under a crop that did not come: asks for it again (spec 116 §2). */
function wireExcerptRetry(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-excerpt-retry]').forEach(btn => btn.addEventListener('click', () => {
        imageLoads.retry([btn.dataset.excerptRetry as FieldKey]);
    }));
}

/** One observer per list, replaced on every render. */
const thumbObservers = new WeakMap<HTMLElement, IntersectionObserver>();

/** Give the list's thumbnails their image once they are (nearly) visible. */
export function hydrateThumbs(container: HTMLElement): void {
    thumbObservers.get(container)?.disconnect();
    const imgs = container.querySelectorAll<HTMLImageElement>('img[data-thumb-source]');
    if (imgs.length === 0) return;
    const fill = (img: HTMLImageElement) => {
        const src = DataManager.getData().sources?.[img.dataset.thumbSource ?? ''];
        const first = src ? shownExcerpts(DataManager.getCurrentTreeId(), src)[0] : undefined;
        const url = first ? excerptImageUrl(first) : undefined;
        if (url) setImageSource(img, url);
        img.removeAttribute('data-thumb-source');
    };
    if (typeof IntersectionObserver === 'undefined') {
        imgs.forEach(fill);
        return;
    }
    const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            fill(entry.target as HTMLImageElement);
        }
    }, { rootMargin: '200px 0px' });
    imgs.forEach(img => observer.observe(img));
    thumbObservers.set(container, observer);
}

/**
 * The clickable part of a citation chip (thumbnail + title). Shared with the
 * relationships panel, which renders its own chips for partnerships.
 */
export function sourceChipOpenHtml(src: Source, main = false): string {
    const label = main ? strings.sources.chipOpenMain(src.title) : strings.sources.chipOpen(src.title);
    const star = main ? '<span class="source-chip-main" aria-hidden="true">\u2605\uFE0E</span>' : '';
    return `<button type="button" class="source-chip-open" data-source-open="${esc(src.id)}"
        aria-label="${esc(label)}" title="${esc(sourceChipTitle(src))}">
        ${sourceThumbHtml(src, 'chip')}${star}<span class="source-chip-label">${esc(src.title)}</span></button>`;
}

/** A list of citations not yet in the tree (a new record's prefilled sources): its holder, list and fact. */
export interface DraftCitations {
    holder: CitationHolder & Record<string, unknown>;
    field: string;
    fact: CitationFact;
}

/**
 * A fact's citations as the chips show them (spec 095 §1): each once, in the
 * order shown (K1.1, or the research's own), with the main citation marked
 * only where one may be marked (R6) — a citation first by the order alone
 * has no mark (R2). Ids the catalog does not know are left out.
 */
export function chipCitations(
    data: Pick<StromData, 'persons' | 'partnerships' | 'sources'>,
    sourceIds: readonly string[] | undefined, ctx?: CitationContext | null, draft?: DraftCitations,
): { ids: string[]; main?: string } {
    const sources = data.sources ?? {};
    const listed = [...new Set(sourceIds ?? [])].filter(id => sources[id]);
    const info = ctx ? citationFact(data, ctx) : null;
    const at = info ?? draft;
    if (!at || listed.length === 0) return { ids: listed };
    const ordered = orderedCitations(data, at.holder, at.field, at.fact, shownCitationOrder()).filter(id => listed.includes(id));
    const ids = [...ordered, ...listed.filter(id => !ordered.includes(id))];
    const main = info?.isFact && citationMainShown()
        ? citationMainOf(info.holder as CitationHolder & Partial<Record<string, string[]>>, info.field) : undefined;
    return main && ids.includes(main) ? { ids, main } : { ids };
}

/** Full name of a person for labels ("Jan Novák"). */
function personName(personId: PersonId): string {
    const p = DataManager.getPerson(personId);
    if (!p) return '?';
    return shownName(p);
}

/** Does the page run on a touch screen (no keyboard hint then)? */
function isCoarsePointer(): boolean {
    try { return window.matchMedia?.('(pointer: coarse)').matches ?? false; } catch { return false; }
}

const isMac = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The first image in a clipboard / drag payload, if any. */
function imageFromTransfer(dt: DataTransfer | null): File | null {
    if (!dt) return null;
    for (const item of Array.from(dt.items ?? [])) {
        if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile();
    }
    for (const file of Array.from(dt.files ?? [])) {
        if (file.type.startsWith('image/')) return file;
    }
    return null;
}

/** Once the source viewer opened from a button closes, the focus goes back to that button. */
export function returnFocusAfterViewer(btn: HTMLElement, redrawn?: () => HTMLElement | null): void {
    const modal = document.getElementById('source-viewer-modal');
    if (!modal?.classList.contains('active')) return;
    const watch = new MutationObserver(() => {
        if (modal.classList.contains('active')) return;
        watch.disconnect();
        // Its list redrawn meanwhile (a live change): the same link in the new rows.
        const to = btn.isConnected ? btn : redrawn?.() ?? null;
        to?.focus();
    });
    watch.observe(modal, { attributes: true, attributeFilter: ['class'] });
}

/** Sources by title (one collator: `localeCompare` makes one for each pair). */
const titleOrder = new Intl.Collator();
const byTitle = (a: Source, b: Source): number => titleOrder.compare(a.title, b.title);

export const sourcesMethods = uiModule({
    // ==================== SOURCES MANAGER ====================

    /** The sources manager; `focusSourceId` (the Table view's Sources rows): that source's row marked, scrolled to and focused. */
    showSourcesDialog(focusSourceId?: string): void {
        // A followed tree: only read, deleting through its research (spec 117 §1); without that, not at all.
        if (DataManager.isTreeLocked() && sourceRetractOffered() === null) return;
        const search = document.getElementById('sources-search') as HTMLInputElement | null;
        if (search) {
            search.value = '';
            search.oninput = () => this.renderSourcesList();
        }
        if (focusSourceId) this.sourcesFilter = 'all';
        this.researchImagesSourcesOpened();
        this.renderSourcesList(focusSourceId);
        document.getElementById('sources-modal')?.classList.add('active');
        if (!focusSourceId) return;
        const open = document.querySelector<HTMLElement>(`#sources-list .source-row-open[data-source-id="${CSS.escape(focusSourceId)}"]`);
        const row = open?.closest<HTMLElement>('.source-row');
        if (!open || !row) return;
        row.classList.add('is-target');
        row.scrollIntoView({ block: 'nearest' });
        open.focus({ preventScroll: true });
    },

    closeSourcesDialog(): void {
        document.getElementById('sources-modal')?.classList.remove('active');
        // The rows go with the window (a large tree has thousands); an open draws them anew.
        const list = document.getElementById('sources-list');
        if (list) clearLongList(list);
        this.sourcesFilter = 'all';
        if (this.returnToPickerAfterManager) {
            this.returnToPickerAfterManager = false;
            this.renderSourcePickerList();
            document.getElementById('source-picker-modal')?.classList.add('active');
        }
    },

    /** "Manage sources" in the picker: the catalog on top, back to the picker on close. */
    manageSourcesFromPicker(): void {
        this.returnToPickerAfterManager = true;
        document.getElementById('source-picker-modal')?.classList.remove('active');
        this.showSourcesDialog();
    },

    /** Render the per-tree source catalog as a table with view/edit/delete actions; `showId`: that source's row is on the page. */
    renderSourcesList(showId?: string): void {
        const container = document.getElementById('sources-list');
        if (!container) return;
        const all = Object.values(DataManager.getData().sources ?? {});
        // The empty state carries "Add source" itself; the footer copy hides
        // meanwhile so the dialog keeps a single primary action.
        // A followed tree's window only reads (spec 117 §1): no adding, editing or edit filters.
        const readOnly = this.sourcesReadOnly();
        const addBtn = document.querySelector<HTMLElement>('#sources-modal .sources-footer .primary');
        if (addBtn) addBtn.hidden = all.length === 0 || readOnly;
        const search = document.getElementById('sources-search') as HTMLInputElement | null;
        if (search) search.hidden = all.length <= 10;
        const totalEl = document.getElementById('sources-total');
        if (totalEl) {
            // The total holds the images loaded from the research too; the suffix says how much of it.
            const fromResearch = this.researchImagesBytes();
            const bytes = totalExcerptBytes(DataManager.getData()) + fromResearch;
            totalEl.hidden = bytes <= 1024 * 1024 && fromResearch === 0;
            totalEl.textContent = strings.sources.excerptsTotal(formatBytes(bytes)) + this.researchImagesSizeSuffix(fromResearch);
        }
        if (all.length === 0) {
            clearLongList(container);
            container.innerHTML = emptyStateHtml({
                title: strings.emptyStates.sourcesTitle,
                text: strings.emptyStates.sourcesText,
                ...(readOnly ? {} : { actionLabel: strings.sources.add, actionId: 'sources-empty-add' }),
                className: 'sources-empty',
            });
            document.getElementById('sources-empty-add')
                ?.addEventListener('click', () => this.showAddSourceModal());
            this.renderSourceSplitBar();
            return;
        }
        const query = search && !search.hidden ? search.value.trim().toLowerCase() : '';
        // "Transcription not verified": older sources of an Evidence tree (Research for this tree).
        const treeId = DataManager.getCurrentTreeId();
        const stored = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        const link = stored ? this.researchTranscriptsLink(stored) : undefined;
        const unverified = new Set(unverifiedOlderSources(DataManager.getData(), link).map(src => src.id));
        // "Image in research": sources whose image the research left out and the app can still load.
        const held = new Set(this.heldSources().map(h => h.src.id));
        if (readOnly) this.sourcesFilter = 'all';
        if (this.sourcesFilter === 'unverifiedTranscript' && unverified.size === 0) this.sourcesFilter = 'all';
        if (this.sourcesFilter === 'imageHeld' && held.size === 0 && !this.researchImagesBulkBusy()) this.sourcesFilter = 'all';
        this.renderSourcesFilter(!readOnly && unverified.size > 0, readOnly ? 0 : held.size);
        const filtered = this.sourcesFilter === 'unverifiedTranscript' ? all.filter(src => unverified.has(src.id))
            : this.sourcesFilter === 'imageHeld' ? all.filter(src => held.has(src.id)) : all;
        const sources = filtered.filter(s => this.sourceMatches(s, query)).sort(byTitle);
        const counts = DataManager.sourceCitationCounts();
        const phone = (() => { try { return window.matchMedia?.(MQ_MOBILE).matches ?? false; } catch { return false; } })();
        // Deleting a followed tree's source goes through its research: offered, at rest while its bridge is down, or not.
        const retract = readOnly ? sourceRetractOffered() : null;
        // On touch one ⋯ per row opens its sheet (a local tree keeps its two 44 px buttons).
        const rowMenu = readOnly && retract !== null && (phone || isCoarsePointer());
        const R = strings.sources.retract;
        const actions = (src: Source): string => {
            const id = esc(src.id);
            if (!readOnly) {
                return `<button type="button" class="source-edit-btn" title="${esc(strings.sources.edit)}" aria-label="${esc(strings.sources.edit)}"
                            data-source-id="${id}">${iconSvg('pencil')}</button>
                        <button type="button" class="source-delete-btn" title="${esc(strings.danger.deleteSource)}" aria-label="${esc(strings.danger.deleteSource)}"
                            data-source-id="${id}">${iconSvg('trash')}</button>`;
            }
            // Only a source the research knows (its REFN) can be deleted there.
            if (retract === null || !researchSourceRef(src.refn)) return '';
            if (rowMenu) {
                return `<button type="button" class="source-more-btn" aria-haspopup="menu" aria-label="${esc(R.rowMenu(src.title))}"
                            data-source-id="${id}">⋯</button>`;
            }
            // Not working now (its bridge is down): it stays, can be focused and says why; never `disabled`.
            const off = retract === 'off';
            return `<button type="button" class="source-delete-btn" title="${esc(off ? R.trashOff : strings.danger.deleteSource)}"
                            aria-label="${esc(strings.danger.deleteSource)}"${off ? ' aria-disabled="true"' : ''}
                            data-source-id="${id}">${iconSvg('trash')}</button>`;
        };
        const rowHtml = (src: Source): string => {
            const count = counts.get(src.id) ?? 0;
            // The place on one line (spec 075 §2): on a phone without the archive when the call number names the book.
            const meta = sourcePlaceLine(src, phone ? 'list-phone' : 'short');
            return `
                <div class="source-row">
                    ${sourceThumbHtml(src, 'row')}
                    <div class="source-main">
                        <button type="button" class="source-row-open" data-source-id="${esc(src.id)}">
                            <span class="source-title">${esc(src.title)}</span></button>
                        ${meta ? `<span class="source-meta"> — ${esc(meta)}</span>` : ''}
                        ${this.sourceHeldTagHtml(src)}
                        ${count > 0 ? `<span class="source-count">${esc(strings.sources.citations(count))}</span>` : ''}
                    </div>
                    <div class="source-actions">
                        ${actions(src)}
                    </div>
                </div>`;
        };
        // Source ids come from data files: handlers via data attributes, never
        // inline JS (&#39; is decoded back to a quote inside an attribute).
        container.onclick = (e) => {
            const btn = (e.target as Element | null)?.closest<HTMLElement>('[data-source-id]');
            if (!btn || !container.contains(btn)) return;
            const id = btn.dataset.sourceId ?? '';
            if (btn.classList.contains('source-row-open')) this.showSourceViewer(id, null, readOnly ? { readOnly: true } : {});
            else if (btn.classList.contains('source-more-btn')) this.openSourceRowSheet(id);
            else if (btn.classList.contains('source-edit-btn')) this.showEditSourceModal(id);
            else if (btn.classList.contains('source-delete-btn') && btn.getAttribute('aria-disabled') !== 'true') void this.deleteSource(id);
        };
        const list = drawLongList(container, sources, rowHtml, root => {
            hydrateThumbs(root);
            // A part of a long list coming on the page while images are loaded: its rows say so too.
            if (root !== container) this.refreshHeldRowsIn(root);
        });
        if (showId) list.show(sources.findIndex(src => src.id === showId));
        this.renderResearchImagesBulk();
        this.renderSourceSplitBar();
    },

    /** The catalog's two filters (only while an Evidence tree has older unverified sources). */
    renderSourcesFilter(offered: boolean, heldCount = 0): void {
        const bar = document.getElementById('sources-filter');
        if (!bar) return;
        const held = heldCount > 0 || this.sourcesFilter === 'imageHeld';
        bar.hidden = !offered && !held;
        if (!offered && !held) {
            bar.innerHTML = '';
            return;
        }
        const s = strings.sources;
        const chip = (value: 'all' | 'unverifiedTranscript' | 'imageHeld', label: string): string =>
            `<button type="button" class="segment-btn sel-opt${this.sourcesFilter === value ? ' active' : ''}" data-sel-form="seg" data-filter="${value}"`
            + ` aria-pressed="${this.sourcesFilter === value}">${esc(label)}</button>`;
        bar.innerHTML = `<div class="segment sel-seg">${chip('all', s.filterAll)
            + (offered ? chip('unverifiedTranscript', s.filterUnverified) : '')
            + (held ? chip('imageHeld', strings.researchImages.filter(heldCount)) : '')}</div>`;
        bar.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach(btn => {
            btn.onclick = () => {
                const f = btn.dataset.filter;
                this.sourcesFilter = f === 'unverifiedTranscript' || f === 'imageHeld' ? f : 'all';
                this.renderSourcesList();
            };
        });
    },

    /** Search over title, archive, call number, folio, image, location and transcript (case-insensitive). */
    sourceMatches(src: Source, query: string): boolean {
        if (!query) return true;
        return [src.title, sourceMeta(src), sourcePlaceSearchText(src), src.transcript ?? ''].some(t => t.toLowerCase().includes(query));
    },

    /**
     * The Sources window only reads: a followed tree (spec 117 §1; deleting goes
     * through its research), View mode and a read-only file (spec 153 §6: no
     * adding, editing, deleting or edit filters, the viewer to read).
     */
    sourcesReadOnly(): boolean {
        return DataManager.isTreeLocked() || DataManager.isReadOnly();
    },

    /** A followed tree's source row on touch (⋯): its sheet with Open and Delete (at rest, with why, while the bridge is down). */
    openSourceRowSheet(sourceId: string): void {
        const src = DataManager.getData().sources?.[sourceId];
        const ref = researchSourceRef(src?.refn);
        const offer = sourceRetractOffered();
        if (!src || !ref || offer === null) return;
        const R = strings.sources.retract;
        const count = DataManager.sourceCitationCounts().get(sourceId) ?? 0;
        this.presentMenuSheet(src.title, [
            { rows: [{ label: R.menuOpen, id: 'source-sheet-open', run: () => this.showSourceViewer(sourceId, null, { readOnly: true }) }] },
            { divider: true, rows: [{
                label: R.menuDelete, id: 'source-sheet-delete', danger: true,
                run: () => { void this.openSourceRetractDialog(sourceId); },
                ...(offer === 'off' ? { disabled: true, why: R.trashOff } : {}),
            }] },
        ], { subtitle: count > 0 ? `${ref} · ${strings.sources.citations(count)}` : ref });
    },

    async deleteSource(sourceId: string): Promise<void> {
        // A followed tree: deleted in its research (spec 117 §2), only while that works.
        if (this.sourcesReadOnly()) {
            if (sourceRetractOffered() === 'on') void this.openSourceRetractDialog(sourceId);
            return;
        }
        const refn = DataManager.getData().sources?.[sourceId]?.refn;
        // A source of the research in a tree tied to it but not followed (spec 117 §4): the research's list when it answers.
        const editMode = sourceRetractEditMode(refn);
        if (editMode === 'preview' && this.researchSyncLink()) {
            await this.openSourceRetractDialog(sourceId, { editMode: true });
            return;
        }
        const count = DataManager.countSourceCitations(sourceId);
        // Name what is being deleted — several rows would otherwise get the
        // same sentence and the wrong one is one click away.
        const title = DataManager.getData().sources?.[sourceId]?.title ?? '';
        const d = strings.danger;
        // Its evidence files that are used elsewhere too (spec 102 §9g) stay in the materials without the link.
        const at = (p: MediaPlace) => 'sourceId' in p && p.sourceId === sourceId;
        const archive = !!this.materialsContext()?.caps.list;
        const files = treeMedia(DataManager.getData()).filter(a => a.places.some(at) && (archive || !a.places.every(at))).length;
        // What the research does with it: retracts it with the next write (the gate), or keeps it (an older one).
        const R = strings.sources.retract;
        const fate = editMode === 'preview' || editMode === 'plain' ? R.editMode : editMode === 'old' ? R.editModeOld : '';
        const message = [count > 0 ? d.sourceCited(count) : '', files ? strings.sources.deleteFiles(files) : '', fate, d.undoHint].filter(Boolean).join(' ');
        const confirmed = await this.showConfirm(message, d.deleteSourceTitle(title),
            { confirmLabel: d.deleteSource, variant: 'danger' });
        if (!confirmed) return;
        DataManager.removeSource(sourceId);
        // Said deleted to the research with the next write (only to one with the gate: the send decides, §4).
        const treeId = DataManager.getCurrentTreeId();
        const ref = typeof refn === 'string' ? refn.trim() : '';
        if (treeId && ref && editMode && editMode !== 'old') rememberDeletedSource(treeId, ref);
        this.renderSourcesList();
        // Any open citation chips may now be stale.
        this.refreshCitationChips();
    },

    // ==================== SOURCE VIEWER ====================

    /**
     * Show one entry: its excerpts, a link to the page, the transcript and
     * what it supports. `ctx` is the citation chip it was opened from (a new
     * "entry from the same register" is then cited there too).
     */
    showSourceViewer(sourceId: string, ctx: CitationContext | null, opts: { readOnly?: boolean; overSheet?: boolean } = {}): void {
        const src = DataManager.getData().sources?.[sourceId];
        if (!src) return;
        this.sourceViewerId = sourceId;
        this.sourceViewerContext = ctx;
        this.sourceViewerReadOnly = !!opts.readOnly;
        this.sourceViewerUncited = false;
        this.researchImagesViewerOpened(sourceId);
        // Opened: its crops that stay in the research are asked for now (spec 160 K5.2), drawn as they come (researchImagesViewerOpened).
        imageLoads.want(imageLoads.waitingExcerpts(sourceId).map(w => w.key));
        this.renderSourceViewer();
        if (!browseRedrawHooked && typeof window !== 'undefined') {
            browseRedrawHooked = true;
            window.addEventListener(BROWSE_CHANGED_EVENT, () => {
                if (this.sourceViewerId && document.getElementById('source-viewer-modal')?.classList.contains('active')) this.renderSourceViewer();
            });
        }
        const modal = document.getElementById('source-viewer-modal');
        // Over the research overview's sheet (a phone, a tablet), which stays open under it.
        modal?.classList.toggle('is-over-sheet', !!opts.overSheet);
        modal?.classList.add('active');
    },

    closeSourceViewer(): void {
        document.getElementById('source-viewer-modal')?.classList.remove('active', 'is-over-sheet');
        this.sourceViewerReadOnly = false;
        this.researchImagesViewerClosed();
        this.sourceViewerId = null;
        this.sourceViewerContext = null;
        this.sourceViewerUncited = false;
    },

    /** Can the current user change sources (not a read-only view, not locked)? */
    canEditSources(): boolean {
        return !DataManager.isReadOnly() && !DataManager.isTreeLocked();
    },

    /** What the citation bar may offer at a fact (spec 095 R6, R10): the tree's gates and the person's lock. */
    citationBarGates(ctx: CitationContext, editable: boolean): CiteBarGates {
        const treeId = DataManager.getCurrentTreeId();
        const hasResearch = !!(treeId && TreeManager.getTreeMetadata(treeId)?.research);
        const locked = 'personId' in ctx && DataManager.isPersonLocked(ctx.personId);
        return {
            mainOffered: citationMainOffered(treeId),
            removeNotTaken: hasResearch && !citationRemoveTaken(treeId),
            editable: editable && !locked,
            order: shownCitationOrder(),
        };
    },

    /** "Mark as main" / "Unmark main" in the viewer's citation bar: one undo step, its own toast (R11). */
    setViewerCitationMain(on: boolean): void {
        const ctx = this.sourceViewerContext;
        const id = this.sourceViewerId;
        const data = DataManager.getData();
        const info = ctx ? citationFact(data, ctx) : null;
        const src = id ? data.sources?.[id] : undefined;
        if (!ctx || !info?.isFact || !src) return;
        const { of } = citationFactWords(data, info);
        if (!DataManager.setCitationMain(ctx, on ? src.id : null, citeMainToast(of, on ? src.title : null))) return;
        this.citationsChangedAt(ctx);
        // The focus on the button standing in its place now ("Unmark main" ⇄ "Mark as main").
        document.querySelector<HTMLElement>(`#source-viewer-body .viewer-cite [data-cite-act="${on ? 'clear' : 'set'}"]`)?.focus();
    },

    /** "Remove citation" in the viewer's citation bar: the viewer stays, the bar says the citation is gone (R9). */
    unciteFromSourceViewer(): void {
        const ctx = this.sourceViewerContext;
        const id = this.sourceViewerId;
        if (!ctx || !id || !this.unciteAt(ctx, id)) return;
        this.sourceViewerUncited = true;
        this.citationsChangedAt(ctx);
        document.querySelector<HTMLElement>('#source-viewer-body .viewer-cite-text')?.focus();
    },

    /**
     * Remove the citation of `sourceId` from what `ctx` names (one undo step,
     * no confirmation, the main one too: R8), with its toast (spec 095 §3).
     * A person's own citations keep the history's words as their toast.
     */
    unciteAt(ctx: CitationContext, sourceId: string): boolean {
        const data = DataManager.getData();
        const info = citationFact(data, ctx);
        const src = data.sources?.[sourceId];
        let toast: ReturnType<typeof unciteToast> | undefined;
        if (info?.isFact && src && info.sourceIds.includes(sourceId)) {
            const treeId = DataManager.getCurrentTreeId();
            const hasResearch = !!(treeId && TreeManager.getTreeMetadata(treeId)?.research);
            toast = unciteToast({
                fact: citationFactWords(data, info).of,
                title: src.title,
                wasMain: citationMainOffered(treeId) && DataManager.citationMainAt(ctx) === sourceId,
                persons: 'personId' in ctx && ctx.eventId ? DataManager.unciteEventReach(ctx.personId, ctx.eventId, sourceId) : 1,
                notTaken: hasResearch && !citationRemoveTaken(treeId),
                treeId,
            });
        }
        if ('partnershipId' in ctx) {
            return ctx.eventId
                ? DataManager.unciteCoupleEvent(ctx.partnershipId, ctx.eventId, sourceId, toast)
                : DataManager.uncitePartnership(ctx.partnershipId, sourceId, ctx.fact, toast);
        }
        return ctx.eventId
            ? DataManager.unciteEvent(ctx.personId, ctx.eventId, sourceId, toast)
            : DataManager.uncitePerson(ctx.personId, sourceId, ctx.fact, toast);
    },

    /** A fact's citations changed from the viewer: the viewer, the chips behind it, the relationships panel. */
    citationsChangedAt(ctx: CitationContext | null): void {
        this.renderSourceViewer();
        this.refreshCitationChips();
        if (ctx && 'partnershipId' in ctx) this.refreshRelationshipsPanel();
    },

    /**
     * After an undo or a redo (the tree is drawn by the caller): the chips of
     * an open editor and an open viewer's citation bar follow the tree.
     */
    citationsTreeChanged(): void {
        if (document.querySelector('.modal-overlay.active')) this.renderOpenCitationChips();
        if (!document.getElementById('source-viewer-modal')?.classList.contains('active')) return;
        if (!this.sourceViewerId || !DataManager.getData().sources?.[this.sourceViewerId]) return;
        this.renderSourceViewer();
        const ctx = this.sourceViewerContext;
        if (ctx && 'partnershipId' in ctx) this.refreshRelationshipsPanel();
    },

    renderSourceViewer(): void {
        const src = this.sourceViewerId ? DataManager.getData().sources?.[this.sourceViewerId] : undefined;
        const body = document.getElementById('source-viewer-body');
        if (!src || !body) return;
        const s = strings.sources;
        const editable = this.canEditSources() && !this.sourceViewerReadOnly;
        // View mode (spec 153 §3): the entry to read with its reliability (spec 166 K2.7), without the fact's citation bar.
        const browse = DataManager.isBrowse();

        const titleEl = document.getElementById('source-viewer-title');
        if (titleEl) titleEl.textContent = src.title;
        const metaEl = document.getElementById('source-viewer-meta');
        if (metaEl) {
            // The archive and the location moved to the place rows under the excerpts (spec 075 §2).
            const parts = [src.recordDate ? s.recordedOn(formatFlexDate(src.recordDate)) : ''].filter(Boolean).map(t => esc(t!));
            const q = qualityLabel(src.quality);
            if (q) parts.push(`<span class="source-quality-tag">${esc(q)}</span>`);
            metaEl.innerHTML = parts.join(' · ');
            // Neither date nor reliability: no empty line under the title.
            metaEl.hidden = parts.length === 0;
        }

        const chunks: string[] = [];
        // Opened from a fact's citation: where it stands in the fact's order, Mark as main, Remove (spec 095 §2).
        const ctx = this.sourceViewerContext;
        const bar = ctx && !browse ? citeBar(DataManager.getData(), ctx, src.id, this.citationBarGates(ctx, editable), this.sourceViewerUncited) : null;
        if (bar) chunks.push(citeBarHtml(bar));
        // The file's excerpts, then those loaded from the research (kept with the tree).
        const { excerpts, fromResearch } = this.viewerExcerpts(src);
        // The research on this computer keeps the original scan: offer it.
        const fullUrls = excerpts.map(exc => this.excerptResearchUrl(src.id, exc));
        excerpts.forEach((exc, i) => {
            const alt = exc.caption || s.excerptAlt(src.title);
            const full = fullUrls[i]
                ? `<button type="button" class="link-button viewer-full-quality" data-full-quality="${i}"
                    title="${esc(strings.research.fullQualityTitle)}">${researchActionLabel(strings.research.fullQuality, researchLinkMark('excerpt'))}</button>` : '';
            const loaded = fromResearch.has(exc.id);
            // Read this excerpt again from its original (spec 059): beside "Full quality".
            const again = this.readSourceExcerptHtml(src, excerpts, i);
            chunks.push(`
                <figure class="viewer-excerpt${loaded ? ' is-from-research' : ''}">
                    <img ${imgSrcAttr(excerptImageUrl(exc))} alt="${esc(alt)}" data-excerpt-index="${i}">
                    <button type="button" class="viewer-zoom" data-excerpt-index="${i}" aria-label="${esc(s.viewerZoom)}">⤢</button>
                    ${loaded ? this.researchExcerptExtrasHtml(exc, src) : exc.caption ? `<figcaption>${esc(exc.caption)}</figcaption>` : ''}
                </figure>${this.excerptFromHtml(exc)}${again ? `<div class="viewer-excerpt-links">${full}${again}</div>` : full}`);
        });
        // The crops on their way after the tree, or not come (spec 116 §5).
        const waiting = imageLoads.waitingExcerpts(src.id);
        for (const w of waiting) chunks.push(`<figure class="viewer-excerpt">${waitingExcerptHtml(w, 'viewer-excerpt-box')}</figure>`);
        // What is only in the research: loading slots, one line with a button, or why not here.
        chunks.push(this.researchImagesViewerHtml(src));
        if (excerpts.length === 0 && waiting.length === 0 && editable && !src.imageHeld) {
            chunks.push(`<button type="button" class="secondary viewer-add-excerpt">${esc(s.addExcerpt)}</button>`);
        }
        const pageUrl = safeHttpUrl(excerpts[0]?.pageUrl) ?? safeHttpUrl(src.url);
        const openPage = pageUrl
            ? `<a class="viewer-open-page" href="${esc(pageUrl)}" target="_blank" rel="noopener noreferrer">${esc(s.viewerOpenPage)} ↗</a>` : '';
        // Where the entry stands (Book, Entry or Location), the link to its page under it; without a link a sentence says how it is found.
        const from = handedFromHtml(src.handedFrom);
        const place = sourceViewerPlaceHtml(src);
        if (from) chunks.push(`<p class="viewer-handed">${from.trim()}</p>`);
        if (place) {
            chunks.push(`<div class="viewer-place-block">${place}${openPage || `<p class="viewer-no-url">${esc(s.viewerNoUrl)}</p>`}</div>`);
        } else if (openPage) {
            chunks.push(openPage);
        }
        // Written from a reading ("Read a document"): its whole result is a click away, beside the transcript
        // (not in an archive: it has no reading results to give).
        // With "Read again…" from the source's original in one row (spec 059).
        const reading = this.readSourceLinksHtml(src, src.reading && !this.activeResearchAgentless()
            ? `<button type="button" class="link-button viewer-reading-open" id="source-viewer-reading">${esc(strings.read.sourceLink)}</button>` : '');
        // The research's translation of the transcript (a section of the note): folded under it.
        const translationText = sourceTranslation(src.note);
        const translation = translationText
            ? `<details class="viewer-translation"><summary class="viewer-section-title">${esc(s.viewerTranslation)}</summary>
                <p class="viewer-translation-text">${esc(translationText)}</p></details>` : '';
        if (src.transcript) {
            // Who read the entry, as the research says (nothing when it does not), and its confirmation (spec 022).
            const readBy = this.sourceReadByHtml(src);
            // The agent's proposal accepted here (spec 059 §3): its text until the tree has it.
            const shown = this.readSourceTranscriptShown(src);
            chunks.push(`<section><h3 class="viewer-section-title">${esc(s.viewerTranscript)}</h3>
                <p class="viewer-transcript">${esc(shown?.text ?? src.transcript)}</p>${shown?.note
                    ? `<p class="viewer-transcript-changed" id="source-viewer-transcript-changed">${esc(shown.note)}</p>` : ''}${readBy}${translation}${reading}</section>`);
        } else if (translation || reading) {
            chunks.push(translation ? `<section>${translation}${reading}</section>` : reading);
        }
        // A fact whose main citation this source is: ★ after it (spec 095 R1), where a main citation may be marked (R6).
        const mainShown = citationMainShown();
        const isMainAt = (ref: SourceCitationRef): boolean => {
            if (!mainShown) return false;
            const { kind: _kind, ...at } = ref;
            return DataManager.citationMainAt(at as CitationContext) === src.id;
        };
        const citeText = (ref: SourceCitationRef): string => {
            if (ref.kind === 'partnership') {
                const u = DataManager.getData().partnerships[ref.partnershipId];
                if (!u) return '';
                if (ref.fact === 'divorce') {
                    const year = yearOf(u.endDate);
                    return strings.partnerEvents.cited(`${strings.fields.divorceRow}${year !== null ? ` (${year})` : ''}`,
                        strings.partnerEvents.couple(personName(u.person1Id), personName(u.person2Id)));
                }
                return s.citedPartnership(personName(u.person1Id), personName(u.person2Id));
            }
            if (ref.kind === 'coupleEvent') {
                const u = DataManager.getData().partnerships[ref.partnershipId];
                const ev = DataManager.getCoupleEvent(ref.partnershipId, ref.eventId);
                if (!u || !ev) return '';
                const year = yearOf(ev.date);
                return strings.partnerEvents.cited(`${coupleEventLabel(ev)}${year !== null ? ` (${year})` : ''}`,
                    strings.partnerEvents.couple(personName(u.person1Id), personName(u.person2Id)));
            }
            if (ref.kind === 'event') {
                const ev = DataManager.getPerson(ref.personId)?.events?.find(e => e.id === ref.eventId);
                if (!ev) return '';
                const year = yearOf(ev.date);
                return strings.sources.citedFact(personName(ref.personId), `${eventTypeLabel(ev)}${year !== null ? ` (${year})` : ''}`);
            }
            if (ref.fact) {
                const p = DataManager.getPerson(ref.personId);
                const year = yearOf(ref.fact === 'birth' ? p?.birthDate : p?.deathDate);
                return strings.sources.citedFact(personName(ref.personId), `${strings.events.types[ref.fact]}${year !== null ? ` (${year})` : ''}`);
            }
            return personName(ref.personId);
        };
        // What the source is taken from (spec 102 §7), before what it supports.
        chunks.push(this.sourceViewerDocsHtml(src, editable, excerpts));
        const cites = DataManager.listSourceCitations(src.id)
            .map(ref => ({ text: citeText(ref), main: isMainAt(ref) })).filter(c => c.text);
        if (cites.length > 0) {
            const star = `<span class="viewer-cites-main" role="img" aria-label="${esc(s.mainMark)}">\u2605\uFE0E</span>`;
            chunks.push(`<section><h3 class="viewer-section-title">${esc(s.viewerCites)}</h3>
                <ul class="viewer-cites">${cites.map(c => `<li>${esc(c.text)}${c.main ? `&nbsp;${star}` : ''}</li>`).join('')}</ul></section>`);
        }
        body.innerHTML = chunks.join('');
        // Who read its images (spec 193), asked of the research; nothing where it does not say.
        this.drawSourceReaders(src);

        body.querySelectorAll<HTMLElement>('[data-excerpt-index]').forEach(el => {
            el.addEventListener('click', () => {
                const exc = excerpts[Number(el.dataset.excerptIndex)];
                if (exc) this.showImageOverlay(excerptImageUrl(exc));
            });
        });
        body.querySelectorAll<HTMLElement>('[data-full-quality]').forEach(el => {
            el.addEventListener('click', () => {
                const url = fullUrls[Number(el.dataset.fullQuality)];
                if (url) this.launchResearchLink(url);
            });
        });
        body.querySelector('.viewer-add-excerpt')?.addEventListener('click', () => this.editFromSourceViewer(true));
        wireExcerptRetry(body);
        body.querySelectorAll<HTMLElement>('.viewer-cite [data-cite-act]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.citeAct;
                if (act === 'remove') this.unciteFromSourceViewer();
                else this.setViewerCitationMain(act === 'set');
            });
        });
        body.querySelector('#source-viewer-reading')?.addEventListener('click', () => this.showReadingOfSource(src.id));
        this.wireResearchImagesViewer(body, src);
        this.wireSourceConfirm(body, src);
        this.wireReadSourceAgain(body, src, excerpts);
        this.wireSourceViewerDocs(body, src);

        const editBtn = document.getElementById('source-viewer-edit');
        if (editBtn) editBtn.hidden = !editable;
        const sameBook = document.getElementById('source-viewer-same-book');
        if (sameBook) sameBook.hidden = !editable;
        const material = document.getElementById('source-viewer-material');
        if (material) material.hidden = !this.materialAvailable() || DataManager.isReadOnly();
    },

    /** "Send material for this source…" in the viewer's footer. */
    materialForViewedSource(): void {
        if (this.sourceViewerId) this.showMaterialDialog({ sourceId: this.sourceViewerId });
    },

    /** …and under the editor's excerpts (an existing source). */
    materialForEditedSource(): void {
        if (this.editingSourceId) this.showMaterialDialog({ sourceId: this.editingSourceId });
    },

    /** "Edit" in the viewer: the editor on top; the viewer comes back when it closes. */
    editFromSourceViewer(focusExcerpt = false): void {
        const id = this.sourceViewerId;
        if (!id) return;
        const ctx = this.sourceViewerContext;
        this.reopenViewerAfterEditor = id;
        document.getElementById('source-viewer-modal')?.classList.remove('active');
        this.sourceEditorContext = ctx;
        this.showEditSourceModal(id);
        if (focusExcerpt) {
            document.querySelector<HTMLElement>('#source-excerpts button')?.focus();
        }
    },

    // ==================== SOURCE EDITOR ====================

    showAddSourceModal(seed: Partial<Source> = {}, titlePlaceholder = ''): void {
        // Never over a tree that only reads (View mode, a followed tree): its Save would be refused.
        if (!this.canEditSources()) return;
        this.editingSourceId = null;
        this.fillSourceEditor(seed, titlePlaceholder);
        this.openSourceEditor(strings.sources.addTitle);
    },

    showEditSourceModal(sourceId: string): void {
        const src = DataManager.getData().sources?.[sourceId];
        if (!src || !this.canEditSources()) return;
        this.editingSourceId = sourceId;
        this.fillSourceEditor(src);
        this.openSourceEditor(strings.sources.editTitle);
    },

    /** Put a source's values into the editor form (and stage its excerpts). */
    fillSourceEditor(src: Partial<Source>, titlePlaceholder = ''): void {
        const set = (id: string, v: string | undefined) => {
            const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
            if (el) el.value = v ?? '';
        };
        set('input-source-title', src.title);
        set('input-source-repository', src.repository);
        set('input-source-callnumber', src.callNumber);
        set('input-source-folio', src.folio);
        set('input-source-image', src.image);
        set('input-source-reference', src.reference);
        set('input-source-url', src.url);
        set('input-source-note', src.note);
        set('input-source-transcript', src.transcript);
        set('input-source-recorddate', formatDateForInput(src.recordDate));
        refreshDateChecks(document.getElementById('source-editor-modal') ?? document);
        const titleInput = document.getElementById('input-source-title') as HTMLInputElement | null;
        if (titleInput) titleInput.placeholder = titlePlaceholder;
        this.excerptDrafts = (src.excerpts ?? []).map(e => ({ excerpt: structuredClone(e) }));
        // Its crops on their way: shown, and one that comes meanwhile is kept by Save (spec 116 §5).
        // Opened: those that stay in the research are asked for now (spec 160 K5.2).
        imageLoads.want(imageLoads.waitingExcerpts(src.id ?? '').map(w => w.key));
        this.excerptsWaitingAtOpen = new Set(imageLoads.waitingExcerpts(src.id ?? '').flatMap(w => w.record.id ? [w.record.id] : []));
        // The files it is taken from (spec 102 §5/§6): staged until Save.
        this.resetSourceDocs(src);
        this.sourceQualityDraft = src.quality;
        this.sourceEditorOriginal = { ...src, excerpts: undefined };
        this.sourceUserReadingShown = false;
        this.resetSourceLocationNote();
        this.resetOtherPageHints();
        const verified = document.getElementById('input-source-verified') as HTMLInputElement | null;
        if (verified) verified.checked = !!src.transcriptVerified;
        const more = document.getElementById('source-more') as HTMLDetailsElement | null;
        if (more) more.open = !!(src.transcript || src.recordDate || src.quality !== undefined);
    },

    openSourceEditor(title: string): void {
        const titleEl = document.getElementById('source-editor-title');
        if (titleEl) titleEl.textContent = title;
        const modal = document.getElementById('source-editor-modal');
        if (!modal) return;
        // Whoever opened the editor without a context (the catalog) cites nothing.
        if (this.sourceEditorContext === null && this.citationContext) this.sourceEditorContext = this.citationContext;
        this.wireSourceEditor();
        this.renderSourceDocs();
        this.renderExcerptBlock();
        this.renderQualityControl();
        this.renderSourceReading();
        this.renderSourceLocationNote();
        const sameBook = document.getElementById('source-editor-same-book');
        if (sameBook) sameBook.hidden = !this.editingSourceId;
        modal.classList.add('active');
        // What a citation says about a record is prose too.
        autoGrowAll(modal, '#input-source-note, #input-source-transcript');
        // Baseline for the "unsaved changes" question on close.
        this.sourceEditorSnapshot = this.sourceEditorState();
    },

    /** One-time handlers: paste an image anywhere in the editor, reliability buttons. */
    wireSourceEditor(): void {
        if (this.sourceEditorWired) return;
        this.sourceEditorWired = true;
        const modal = document.getElementById('source-editor-modal');
        // "Transcription verified" and the note about the research's reading follow the wording and the page.
        for (const id of ['input-source-transcript', 'input-source-reference', 'input-source-folio', 'input-source-image']) {
            document.getElementById(id)?.addEventListener('input', () => this.renderSourceReading());
        }
        this.wireSourceLocation();
        // Another page's prefilled Image (spec 178 §6): typed over, it is the user's; × clears it.
        const imageInput = document.getElementById('input-source-image') as HTMLInputElement | null;
        imageInput?.addEventListener('input', () => {
            imageInput.dataset.manual = '1';
            const note = document.getElementById('source-image-prev');
            if (note) note.hidden = true;
            this.followOtherPageImage();
        });
        document.getElementById('source-image-prev-x')?.addEventListener('click', () => {
            if (!imageInput) return;
            imageInput.value = '';
            imageInput.dataset.manual = '1';
            const note = document.getElementById('source-image-prev');
            if (note) note.hidden = true;
            this.followOtherPageImage();
            this.renderSourceLocationNote();
            imageInput.focus();
        });
        const urlInput = document.getElementById('input-source-url') as HTMLInputElement | null;
        urlInput?.addEventListener('input', () => {
            urlInput.dataset.manual = '1';
            if (this.otherPageImage) this.otherPageImage.urlManual = true;
            this.renderOtherPageUrlHint();
        });
        modal?.addEventListener('paste', (e) => {
            const file = imageFromTransfer((e as ClipboardEvent).clipboardData);
            // Only an image is taken over; text pastes into the field as usual.
            if (!file) return;
            e.preventDefault();
            void this.addExcerptFromPaste(file);
        });
        document.querySelectorAll<HTMLButtonElement>('#source-quality [data-quality]').forEach(btn => {
            btn.addEventListener('click', () => {
                const q = Number(btn.dataset.quality);
                // A second click on the chosen level clears it.
                this.sourceQualityDraft = this.sourceQualityDraft === q
                    || (q === 1 && this.sourceQualityDraft === 0) ? undefined : q;
                this.renderQualityControl();
            });
            btn.addEventListener('keydown', (e) => {
                const order = [3, 2, 1];
                const i = order.indexOf(Number(btn.dataset.quality));
                const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? order[(i + 1) % 3]
                    : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? order[(i + 2) % 3] : null;
                if (next === null) return;
                e.preventDefault();
                this.sourceQualityDraft = next;
                this.renderQualityControl();
                document.querySelector<HTMLElement>(`#source-quality [data-quality="${next}"]`)?.focus();
            });
        });
    },

    /**
     * "Transcription verified" (a research tree that knows how a transcript
     * weighs): a checkbox, the tree's Evidence line, or nothing; and the note
     * that a change to a transcript the research read is a second reading.
     */
    renderSourceReading(): void {
        const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value ?? '').trim();
        const original = this.sourceEditorOriginal ?? {};
        const treeId = DataManager.getCurrentTreeId();
        const stored = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        // An archive takes transcripts as leads whatever the tree's setting: the checkbox, never "by the tree".
        const link = stored ? this.researchTranscriptsLink(stored) : undefined;
        const capable = this.researchTranscriptsCapable(link?.id);
        const draft: Source = {
            id: this.editingSourceId ?? '',
            title: original.title ?? '',
            transcript: val('input-source-transcript'),
            reference: val('input-source-reference'),
            folio: val('input-source-folio') || undefined,
            image: val('input-source-image') || undefined,
            refn: original.refn,
            readBy: original.readBy,
            transcriptVerified: original.transcriptVerified,
        };
        const offer = verifiedOffer(draft, link, capable);
        const row = document.getElementById('source-verified-row');
        const box = document.getElementById('input-source-verified') as HTMLInputElement | null;
        const hint = document.getElementById('source-verified-hint');
        const byTree = document.getElementById('source-verified-bytree');
        if (row) row.hidden = offer !== 'checkbox';
        if (byTree) byTree.hidden = offer !== 'byTree';
        // No transcript, no verified transcript.
        if (box && !draft.transcript) box.checked = false;
        if (hint) {
            hint.textContent = isOlderSource(draft, link) ? strings.sources.verifiedHintOlder : strings.sources.verifiedHintGuide;
        }
        // A transcript the research read: say once, at the first change, what a correction becomes there.
        const note = document.getElementById('source-user-reading-note');
        if (note) {
            const researchRead = !!this.editingSourceId && !!link && capable && researchReadSource(original as Source, link);
            const changed = draft.transcript !== (original.transcript ?? '').trim()
                || (['reference', 'folio', 'image'] as const).some(k => (draft[k] ?? '') !== (original[k] ?? '').trim());
            if (researchRead && changed) this.sourceUserReadingShown = true;
            note.hidden = !this.sourceUserReadingShown;
        }
    },

    /** The saved "Transcription verified": ticked where offered; kept unchanged where the editor did not offer it. */
    sourceVerifiedValue(transcript: string): true | undefined {
        if (!transcript) return undefined;
        const row = document.getElementById('source-verified-row');
        const box = document.getElementById('input-source-verified') as HTMLInputElement | null;
        if (row && !row.hidden) return box?.checked ? true : undefined;
        const original = this.sourceEditorOriginal;
        return original?.transcriptVerified && (original.transcript ?? '').trim() === transcript ? true : undefined;
    },

    renderQualityControl(): void {
        // An imported 0 ("unreliable") shows as the lowest level and survives
        // until the user picks something else.
        const q = this.sourceQualityDraft;
        const shown = q === 0 ? 1 : q;
        document.querySelectorAll<HTMLButtonElement>('#source-quality [data-quality]').forEach(btn => {
            const on = Number(btn.dataset.quality) === shown;
            btn.setAttribute('aria-checked', String(on));
            btn.tabIndex = on || (shown === undefined && btn.dataset.quality === '3') ? 0 : -1;
        });
    },

    /** The editor's form values as one comparable string. */
    sourceEditorState(): string {
        const fields = ['title', 'repository', 'callnumber', 'folio', 'image', 'reference', 'url', 'note', 'transcript', 'recorddate'].map(f =>
            (document.getElementById(`input-source-${f}`) as HTMLInputElement | null)?.value ?? '');
        const excerpts = this.excerptDrafts.map(d => [d.excerpt.dataUrl.length, d.excerpt.dataUrl.slice(-64), d.excerpt.caption ?? '']);
        const verified = (document.getElementById('input-source-verified') as HTMLInputElement | null)?.checked ?? false;
        return JSON.stringify([fields, excerpts, this.sourceQualityDraft ?? null, verified, this.sourceDocsState()]);
    },

    hasSourceEditorChanges(): boolean {
        if (this.sourceEditorSnapshot === null) return false;
        if (!document.getElementById('source-editor-modal')?.classList.contains('active')) return false;
        return this.sourceEditorState() !== this.sourceEditorSnapshot;
    },

    /** Cancel / Escape: ask before throwing away edits, like the person modal. */
    closeSourceEditor(): void {
        if (this.hasSourceEditorChanges()) {
            this.showUnsavedEditorDialog(strings.sources.unsavedMessage,
                () => this.saveSourceFromModal(),
                () => this.forceCloseSourceEditor());
            return;
        }
        this.forceCloseSourceEditor();
    },

    forceCloseSourceEditor(): void {
        document.getElementById('source-editor-modal')?.classList.remove('active');
        this.editingSourceId = null;
        this.sourceEditorSnapshot = null;
        this.excerptDrafts = [];
        this.sourceQualityDraft = undefined;
        this.sourceEditorOriginal = null;
        this.sourceUserReadingShown = false;
        this.resetSourceLocationNote();
        this.sourceEditorContext = null;
        this.clearSourceDocs();
        document.querySelector('.excerpt-page-picker')?.remove();
        // If this editor was opened from the picker, tear the picker down too.
        if (this.citeSourceAfterCreate) {
            this.citeSourceAfterCreate = false;
            this.closeSourcePicker();
        }
        // "Edit" from the viewer: back to the (refreshed) viewer.
        const back = this.reopenViewerAfterEditor;
        if (back) {
            this.reopenViewerAfterEditor = null;
            if (DataManager.getData().sources?.[back]) {
                this.showSourceViewer(back, this.sourceViewerContext);
            } else {
                this.closeSourceViewer();
            }
        }
    },

    /** Validate and persist the source editor, then refresh whatever is open. */
    saveSourceFromModal(): void {
        const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value ?? '').trim();
        const title = val('input-source-title');
        const repository = val('input-source-repository');
        const callNumber = val('input-source-callnumber');
        const folio = val('input-source-folio');
        const image = val('input-source-image');
        const reference = val('input-source-reference');
        const url = val('input-source-url');
        const note = val('input-source-note');
        const transcript = val('input-source-transcript');
        const recordDate = normalizeDateInput(val('input-source-recorddate'));

        if (!title) {
            this.showAlert(strings.sources.titleRequired, 'warning');
            return;
        }
        if (recordDate === null) {
            // No window: the date field takes the focus, its sentence under it (spec 178 §11).
            if (!focusFirstInvalidDate(document.getElementById('source-editor-modal'))) this.showAlert(strings.personModal.invalidDate, 'warning');
            return;
        }

        const payload: Omit<Source, 'id'> = { title };
        if (repository) payload.repository = repository;
        if (callNumber) payload.callNumber = callNumber;
        if (folio) payload.folio = folio;
        if (image) payload.image = image;
        if (reference) payload.reference = reference;
        if (url) payload.url = url;
        if (note) payload.note = note;
        if (transcript) payload.transcript = transcript;
        const verified = this.sourceVerifiedValue(transcript);
        if (verified) payload.transcriptVerified = true;
        if (recordDate) payload.recordDate = recordDate;
        if (this.sourceQualityDraft !== undefined) payload.quality = this.sourceQualityDraft;

        const citedPartnership = this.citeSourceAfterCreate && !!this.citationContext
            && 'partnershipId' in this.citationContext;
        const drafts = this.excerptDrafts;
        const editingId = this.editingSourceId;
        const citeAfterCreate = this.citeSourceAfterCreate;
        // Originals to hand to the research once the source has its id.
        const originals: { meta: MediaOriginal; blob: Blob; personId?: PersonId; region?: CropRegion }[] = [];
        let savedSourceId: string | null = editingId;
        // "Create a source from this file…": the toast says what was made (filled in when it is known).
        const madeToast = !editingId && this.sourceFromFile() ? { text: '' } : undefined;

        // One user action, one undo step: pages kept as attachments, the source,
        // its evidence (spec 102 §5) and (from the picker or "Cite at") its citation.
        DataManager.runBatch(editingId ? strings.undo.editSource(title) : strings.undo.addSource(title), () => {
            const excerpts: SourceExcerpt[] = drafts.map(d => {
                const exc = { ...d.excerpt };
                if (d.originalMeta) exc.originalSha = d.originalMeta.sha256;
                if (d.pendingPage) {
                    const att = DataManager.addAttachment(d.pendingPage.personId, {
                        name: d.pendingPage.name, mimeType: 'image/jpeg',
                        dataUrl: d.pendingPage.dataUrl, sizeBytes: dataUrlByteSize(d.pendingPage.dataUrl),
                        ...(d.originalMeta ? { original: d.originalMeta } : {}),
                    });
                    if (att) exc.fromAttachmentId = att.id;
                    else delete exc.region;
                }
                if (d.originalMeta && d.original) {
                    originals.push({
                        meta: d.originalMeta, blob: d.original, personId: d.pendingPage?.personId,
                        region: exc.region ?? d.cropRegion,
                    });
                }
                return exc;
            });
            // A crop that came while the editor was open is the source's: Save keeps it (spec 116 §5).
            const came = editingId ? DataManager.getData().sources?.[editingId]?.excerpts ?? [] : [];
            for (const e of came) {
                if (this.excerptsWaitingAtOpen.has(e.id) && !excerpts.some(x => x.id === e.id)) excerpts.push(e);
            }
            if (excerpts.length > 0) payload.excerpts = excerpts;
            if (editingId) {
                // A confirmation of the research's transcript holds for its wording only (spec 022):
                // another wording here is a reading of its own, the research says the rest.
                const before = DataManager.getData().sources?.[editingId];
                const reworded = (before?.transcript ?? '').trim() !== transcript;
                // Emptied optional fields go as explicit undefined, or the old
                // value would survive the save (updateSource drops these keys).
                DataManager.updateSource(editingId, {
                    ...(reworded ? { readConfirmed: undefined, readMark: undefined } : {}),
                    ...payload,
                    repository: repository || undefined,
                    callNumber: callNumber || undefined,
                    folio: folio || undefined,
                    image: image || undefined,
                    reference: reference || undefined,
                    url: url || undefined,
                    note: note || undefined,
                    transcript: transcript || undefined,
                    transcriptVerified: verified,
                    recordDate: recordDate || undefined,
                    quality: this.sourceQualityDraft,
                    excerpts: excerpts.length > 0 ? excerpts : undefined,
                });
            } else {
                const created = DataManager.addSource(payload);
                savedSourceId = created?.id ?? null;
                // Created from the picker (or "same register" from a chip) →
                // immediately cite it to that context.
                if (created && citeAfterCreate) {
                    this.applyCitation(created.id);
                    this.noteRecentSource(created.id);
                }
            }
            const citedAt = savedSourceId ? this.saveSourceDocs(savedSourceId, !editingId) : null;
            if (madeToast) madeToast.text = strings.materials.sourceMadeToast(title, citedAt);
        }, madeToast);

        // forceCloseSourceEditor tears down the picker too when it was a create+cite.
        this.forceCloseSourceEditor();
        if (!citeAfterCreate) this.renderSourcesList();
        this.refreshCitationChips();
        if (drafts.some(d => d.pendingPage)) this.renderAttachmentsList();
        this.afterMediaChange();
        // A source cited on a partnership shows in the relationships panel.
        if (citedPartnership) this.refreshRelationshipsPanel();
        for (const o of originals) {
            const target = { personId: o.personId, sourceId: savedSourceId ?? undefined };
            void this.queueOriginal(o.meta, o.blob, { ...target, region: o.region })
                .then(outcome => this.noteOriginalOutcome(outcome, o.blob.size, target));
        }
    },

    /**
     * Where an excerpt's original stands (the source editor's row): waiting,
     * in the research with "Full quality", preview only. A crop the research
     * sent back (`clip`) names an original the research has.
     */
    excerptMediaHtml(exc: SourceExcerpt, index: number): string {
        if (!exc.originalSha) return '';
        const { line, link } = this.mediaStateHtml(
            { sha: exc.originalSha, sourceId: this.editingSourceId ?? undefined, fromResearch: !!exc.clip },
            'image/jpeg', `data-excerpt-full="${index}"`);
        return line + link;
    },

    // ==================== EXCERPTS (editor) ====================

    /** Draw the excerpt block: filled excerpts, then the ways to add one. */
    renderExcerptBlock(): void {
        const box = document.getElementById('source-excerpts');
        if (!box) return;
        const s = strings.sources;
        const items = this.excerptDrafts.map((d, i) => {
            const canCrop = !!d.original || this.attachmentForExcerpt(d.excerpt) !== null;
            return `
                <div class="excerpt-item" data-index="${i}">
                    <img class="excerpt-img" ${imgSrcAttr(excerptImageUrl(d.excerpt))} alt="${esc(d.excerpt.caption || s.excerptLabel)}" data-action="zoom">
                    <div class="excerpt-bar">
                        <input type="text" class="excerpt-caption" value="${esc(d.excerpt.caption ?? '')}"
                            placeholder="${esc(s.excerptCaption)}" aria-label="${esc(s.excerptCaption)}" data-action="caption">
                        <span class="excerpt-size">${esc(formatBytes(d.excerpt.sizeBytes))}</span>
                        ${this.excerptMediaHtml(d.excerpt, i)}
                        ${canCrop ? `<button type="button" class="secondary" data-action="crop">${esc(s.excerptCrop)}</button>` : ''}
                        <button type="button" class="secondary" data-action="replace">${esc(s.excerptReplace)}</button>
                        <button type="button" class="excerpt-remove" data-action="remove" title="${esc(s.excerptRemove)}"
                            aria-label="${esc(s.excerptRemove)}">${iconSvg('trash')}</button>
                    </div>
                    ${this.excerptFromHtml(d.excerpt)}
                </div>`;
        }).join('');
        // Its crops on their way after the tree, or not come: shown, not edited until they come (spec 116 §5).
        const waits = this.editingSourceId ? imageLoads.waitingExcerpts(this.editingSourceId) : [];
        const waitItems = waits.map(w => `
                <div class="excerpt-item is-waiting">
                    ${waitingExcerptHtml(w, 'excerpt-img')}
                    ${w.record.caption ? `<div class="excerpt-bar"><span class="excerpt-caption-text">${esc(w.record.caption)}</span></div>` : ''}
                </div>`).join('');
        const count = this.excerptDrafts.length + waits.length;
        const adder = count === 0
            ? this.excerptAdderHtml(-1, true)
            : count < MAX_EXCERPTS_UI
                ? `<button type="button" class="link-button excerpt-add-second" data-action="add-second">+ ${esc(s.excerptAddSecond)}</button>`
                : '';
        box.innerHTML = items + waitItems + adder;
        box.dataset.waits = waits.map(w => `${w.key}~${w.state}~${w.reason ?? ''}`).join(',');
        wireExcerptRetry(box);
        const material = document.getElementById('source-editor-material');
        if (material) material.hidden = !this.editingSourceId || !this.materialAvailable();
        box.querySelectorAll<HTMLElement>('.media-full-quality[data-excerpt-full]').forEach(el => el.addEventListener('click', () => {
            const sha = this.excerptDrafts[Number(el.dataset.excerptFull)]?.excerpt.originalSha;
            if (sha) this.openFullQuality(sha, 'image/jpeg', 0, null);
        }));

        box.querySelectorAll<HTMLElement>('[data-action]').forEach(el => {
            const index = Number(el.closest<HTMLElement>('[data-index]')?.dataset.index ?? -1);
            const action = el.dataset.action;
            if (action === 'caption') {
                el.addEventListener('input', () => {
                    const d = this.excerptDrafts[index];
                    if (!d) return;
                    const v = (el as HTMLInputElement).value.trim();
                    if (v) d.excerpt.caption = v; else delete d.excerpt.caption;
                });
                return;
            }
            el.addEventListener('click', (e) => {
                const draft = this.excerptDrafts[index]?.excerpt;
                if (action === 'zoom') this.showImageOverlay(draft ? excerptImageUrl(draft) : '');
                else if (action === 'crop') void this.recropExcerpt(index);
                else if (action === 'replace') this.showExcerptAdderMenu(el, index);
                else if (action === 'remove') { this.excerptDrafts.splice(index, 1); this.renderExcerptBlock(); }
                else if (action === 'add-second') this.showExcerptAdderMenu(el, -1);
                else if (action === 'paste') void this.pasteExcerptFromClipboard(Number((e.currentTarget as HTMLElement).dataset.target));
                else if (action === 'upload') this.pickExcerptFile(Number((e.currentTarget as HTMLElement).dataset.target));
                else if (action === 'from-attachment') this.showAttachmentPagePicker(el, Number((e.currentTarget as HTMLElement).dataset.target));
                else if (action === 'from-doc') this.cutFromSourceDoc(el, Number((e.currentTarget as HTMLElement).dataset.target));
            });
        });
        box.querySelectorAll<HTMLElement>('[data-excerpt-from]').forEach(el => el.addEventListener('click', () => this.openSourceDocFile(el.dataset.excerptFrom ?? '')));

        // Drop an image on the empty block.
        const empty = box.querySelector<HTMLElement>('.excerpt-empty');
        if (empty) {
            empty.addEventListener('dragover', (e) => { e.preventDefault(); empty.classList.add('dragover'); });
            empty.addEventListener('dragleave', () => empty.classList.remove('dragover'));
            empty.addEventListener('drop', (e) => {
                e.preventDefault();
                empty.classList.remove('dragover');
                const file = imageFromTransfer(e.dataTransfer);
                if (file) void this.addExcerptFromUpload(file, -1);
            });
        }
    },

    /**
     * The three ways to add an excerpt: paste, upload, crop from an attachment.
     * `target` is the draft to replace, or -1 to add a new one. With `empty`
     * it is the dashed empty state with its explanation.
     */
    excerptAdderHtml(target: number, empty: boolean): string {
        const s = strings.sources;
        const kbd = isCoarsePointer() ? '' : ` <kbd>${isMac() ? '⌘V' : 'Ctrl+V'}</kbd>`;
        const pages = this.excerptContextPages();
        const docPages = this.sourceDocPages();
        const buttons = `
            <div class="excerpt-actions">
                <button type="button" class="secondary" data-action="paste" data-target="${target}">${esc(s.excerptPaste)}${kbd}</button>
                <button type="button" class="secondary" data-action="upload" data-target="${target}">${esc(s.excerptUpload)}</button>
                ${docPages.length > 0 ? `<button type="button" class="secondary" data-action="from-doc" data-target="${target}">${esc(s.cutFromDoc)}</button>` : ''}
                ${pages.some(p => !docPages.some(d => d.id === p.id)) ? `<button type="button" class="secondary" data-action="from-attachment" data-target="${target}">${esc(s.excerptFromAttachment)}</button>` : ''}
            </div>`;
        return empty ? `<div class="excerpt-empty"><p>${esc(s.excerptEmpty)}</p>${buttons}</div>` : buttons;
    },

    /** Replace / add-second: the same three choices, just under the button. */
    showExcerptAdderMenu(anchor: HTMLElement, target: number): void {
        document.querySelector('.excerpt-adder-menu')?.remove();
        const menu = document.createElement('div');
        menu.className = 'excerpt-adder-menu';
        menu.innerHTML = this.excerptAdderHtml(target, false);
        anchor.closest('.excerpt-item, .source-excerpts')?.appendChild(menu);
        menu.querySelectorAll<HTMLElement>('[data-action]').forEach(el => {
            el.addEventListener('click', () => {
                const t = Number(el.dataset.target);
                menu.remove();
                if (el.dataset.action === 'paste') void this.pasteExcerptFromClipboard(t);
                else if (el.dataset.action === 'upload') this.pickExcerptFile(t);
                else if (el.dataset.action === 'from-doc') this.cutFromSourceDoc(anchor, t);
                else this.showAttachmentPagePicker(anchor, t);
            });
        });
        menu.querySelector<HTMLElement>('button')?.focus();
    },

    /** Button "Paste from clipboard": the async clipboard API, else explain Ctrl+V. */
    async pasteExcerptFromClipboard(target: number): Promise<void> {
        try {
            if (!navigator.clipboard?.read) throw new Error('no clipboard.read');
            const items = await navigator.clipboard.read();
            for (const item of items) {
                const type = item.types.find(t => t.startsWith('image/'));
                if (type) {
                    await this.addExcerptFromPaste(await item.getType(type), target);
                    return;
                }
            }
            this.showToast(strings.sources.excerptNotImage);
        } catch {
            // No API (file://, Firefox) or permission refused: the keyboard
            // shortcut always works — the editor listens for paste.
            this.showToast(strings.sources.excerptPasteHint);
        }
    },

    pickExcerptFile(target: number): void {
        const input = document.getElementById('source-excerpt-file') as HTMLInputElement | null;
        if (!input) return;
        input.dataset.target = String(target);
        input.click();
    },

    handleExcerptFile(input: HTMLInputElement): void {
        const file = input.files?.[0];
        const target = Number(input.dataset.target ?? -1);
        input.value = '';
        if (file) void this.addExcerptFromUpload(file, target);
    },

    /** A screenshot is already the crop: compress it and take it as it is. */
    async addExcerptFromPaste(blob: Blob, target = -1): Promise<void> {
        if (target < 0 && this.excerptDrafts.length >= MAX_EXCERPTS_UI) {
            this.showToast(strings.sources.excerptMax);
            return;
        }
        try {
            const metaP = this.prepareOriginal(blob, blob instanceof File && blob.name ? blob.name : 'pasted.png');
            const out = await compressWholeImage(blob);
            const exc = excerptFromDataUrl(out.dataUrl, { width: out.width, height: out.height });
            if (!exc) throw new Error('not an image');
            const meta = await metaP;
            this.putExcerptDraft({ excerpt: exc, original: blob, ...(meta ? { originalMeta: meta } : {}) }, target);
        } catch {
            this.showAlert(strings.sources.excerptReadError, 'warning');
        }
    },

    /** An uploaded scan is a whole page: crop it first. */
    async addExcerptFromUpload(file: File, target: number): Promise<void> {
        if (target < 0 && this.excerptDrafts.length >= MAX_EXCERPTS_UI) {
            this.showToast(strings.sources.excerptMax);
            return;
        }
        const pagePerson = this.keepPagePersonId();
        try {
            // Hashed while the user crops (a large scan takes a moment).
            const metaP = this.prepareOriginal(file, file.name);
            const result = await openCropEditor(file, { allowKeepPage: pagePerson !== null });
            if (!result) return;
            const exc = excerptFromDataUrl(result.dataUrl, { width: result.width, height: result.height });
            if (!exc) throw new Error('not an image');
            const draft: ExcerptDraft = { excerpt: exc, original: file };
            const meta = await metaP;
            if (meta) {
                draft.originalMeta = meta;
                if (!result.rotated) draft.cropRegion = result.region;
            }
            if (result.keepPage && result.pageDataUrl && pagePerson) {
                exc.region = result.region;
                draft.pendingPage = { personId: pagePerson, dataUrl: result.pageDataUrl, name: file.name || 'page.jpg' };
            }
            this.putExcerptDraft(draft, target);
        } catch {
            this.showAlert(strings.sources.excerptReadError, 'warning');
        }
    },

    /** "Crop" on a staged excerpt: from its original, or from the page it was cut from. */
    async recropExcerpt(index: number): Promise<void> {
        const d = this.excerptDrafts[index];
        if (!d) return;
        const att = this.attachmentForExcerpt(d.excerpt);
        const source: Blob | string | undefined = att?.dataUrl ?? d.pendingPage?.dataUrl ?? d.original;
        if (!source) return;
        const fromPage = !!att || !!d.pendingPage;
        try {
            const result = await openCropEditor(source, { region: fromPage ? d.excerpt.region : undefined });
            if (!result) return;
            const exc = excerptFromDataUrl(result.dataUrl, {
                width: result.width, height: result.height,
                caption: d.excerpt.caption, pageUrl: d.excerpt.pageUrl, clip: d.excerpt.clip,
                originalSha: d.excerpt.originalSha,
            });
            if (!exc) return;
            // A rotated page no longer matches the stored one: the link goes.
            if (fromPage && !result.rotated) {
                exc.region = result.region;
                if (att) exc.fromAttachmentId = att.id;
            }
            const cropRegion = !fromPage && !result.rotated ? result.region : fromPage ? d.cropRegion : undefined;
            this.excerptDrafts[index] = {
                ...d, excerpt: exc, pendingPage: result.rotated ? undefined : d.pendingPage, cropRegion,
            };
            this.renderExcerptBlock();
        } catch {
            this.showAlert(strings.sources.excerptReadError, 'warning');
        }
    },

    /** "Crop from attachment": a small grid of the context's page images. */
    /** "Cut from the evidence": one picture straight into the crop, several to choose from (spec 102 §5). */
    cutFromSourceDoc(anchor: HTMLElement, target: number): void {
        const pages = this.sourceDocPages();
        if (pages.length === 1) void this.addExcerptFromAttachment(pages[0], target);
        else this.showAttachmentPagePicker(anchor, target, pages);
    },

    showAttachmentPagePicker(anchor: HTMLElement, target: number, only?: { id: string; dataUrl: string; name: string; title?: string }[]): void {
        document.querySelector('.excerpt-page-picker')?.remove();
        // A page still on its way is not offered for cutting (spec 116 §5).
        const pages = (only ?? this.excerptContextPages()).filter(p => !isPendingImageUrl(p.dataUrl));
        if (pages.length === 0) return;
        const grid = document.createElement('div');
        grid.className = 'excerpt-page-picker';
        grid.setAttribute('role', 'group');
        grid.setAttribute('aria-label', strings.sources.excerptPickPage);
        grid.innerHTML = pages.map((p, i) =>
            `<button type="button" data-page="${i}" title="${esc(p.title?.trim() || p.name)}" aria-label="${esc(p.title?.trim() || p.name)}"><img ${imgSrcAttr(p.dataUrl)} alt=""></button>`).join('');
        (anchor.closest('.excerpt-empty, .excerpt-item') ?? document.getElementById('source-excerpts'))?.appendChild(grid);
        grid.querySelectorAll<HTMLElement>('[data-page]').forEach(btn => {
            btn.addEventListener('click', () => {
                grid.remove();
                void this.addExcerptFromAttachment(pages[Number(btn.dataset.page)], target);
            });
        });
        grid.querySelector<HTMLElement>('button')?.focus();
    },

    async addExcerptFromAttachment(page: { id: string; dataUrl: string }, target: number): Promise<void> {
        if (target < 0 && this.excerptDrafts.length >= MAX_EXCERPTS_UI) {
            this.showToast(strings.sources.excerptMax);
            return;
        }
        try {
            const result = await openCropEditor(page.dataUrl, {});
            if (!result) return;
            const extra: { width: number; height: number; fromAttachmentId?: string; region?: CropRegion; originalSha?: string } =
                { width: result.width, height: result.height };
            if (!result.rotated) { extra.fromAttachmentId = page.id; extra.region = result.region; }
            // The page's original in the research: the crop lies on it too.
            const pageSha = DataManager.getMedia(page.id)?.original?.sha256;
            if (pageSha && !result.rotated) extra.originalSha = pageSha;
            const exc = excerptFromDataUrl(result.dataUrl, extra);
            if (exc) this.putExcerptDraft({ excerpt: exc }, target);
        } catch {
            this.showAlert(strings.sources.excerptReadError, 'warning');
        }
    },

    putExcerptDraft(draft: ExcerptDraft, target: number): void {
        if (target >= 0 && this.excerptDrafts[target]) {
            // A replacement keeps the caption the user wrote.
            const caption = this.excerptDrafts[target].excerpt.caption;
            if (caption && !draft.excerpt.caption) draft.excerpt.caption = caption;
            this.excerptDrafts[target] = draft;
        } else if (this.excerptDrafts.length < MAX_EXCERPTS_UI) {
            this.excerptDrafts.push(draft);
        } else {
            this.showToast(strings.sources.excerptMax);
            return;
        }
        this.renderExcerptBlock();
    },

    /** The person attachment an excerpt was cut from, while it still exists. */
    attachmentForExcerpt(exc: SourceExcerpt): { id: string; dataUrl: string } | null {
        if (!exc.fromAttachmentId) return null;
        return DataManager.getMedia(exc.fromAttachmentId) ?? this.pendingDocPage(exc.fromAttachmentId);
    },

    /** Persons whose attachments the editor may crop from (person, or both partners). */
    excerptContextPersonIds(): PersonId[] {
        const ctx = this.sourceEditorContext;
        if (!ctx) return [];
        if ('partnershipId' in ctx) {
            const u = DataManager.getData().partnerships[ctx.partnershipId];
            return u ? [u.person1Id, u.person2Id] : [];
        }
        return [ctx.personId];
    },

    /** The one person a whole page can be saved to (none for a marriage). */
    keepPagePersonId(): PersonId | null {
        const ctx = this.sourceEditorContext;
        if (!ctx || 'partnershipId' in ctx) return null;
        return DataManager.isPersonLocked(ctx.personId) ? null : ctx.personId;
    },

    /** Image attachments of the context persons, to crop an excerpt from. */
    excerptContextPages(): { id: string; dataUrl: string; name: string; title?: string }[] {
        const out: { id: string; dataUrl: string; name: string; title?: string }[] = [];
        for (const pid of this.excerptContextPersonIds()) {
            for (const att of DataManager.personMedia(pid)) {
                if (att.mimeType.startsWith('image/') && !att.originalOnly) out.push(att);
            }
        }
        return out;
    },

    // ==================== WHERE THE ENTRY STANDS (editor, spec 075 §1) ====================

    /** One-time handlers of the location line and the image field's help. */
    wireSourceLocation(): void {
        const reference = document.getElementById('input-source-reference');
        // The proposal follows what is typed in Other location, a moment after.
        reference?.addEventListener('input', () => {
            if (this.sourceLocationTimer) clearTimeout(this.sourceLocationTimer);
            this.sourceLocationTimer = setTimeout(() => {
                this.sourceLocationTimer = null;
                this.renderSourceLocationNote();
            }, 200);
        });
        for (const id of ['input-source-folio', 'input-source-image', 'input-source-reference']) {
            document.getElementById(id)?.addEventListener('input', (e) => {
                // A field changed by hand is no longer the one taken over.
                (e.target as HTMLElement).classList.remove('is-taken');
                if (id !== 'input-source-reference') this.renderSourceLocationNote();
            });
        }
        document.getElementById('source-location-note')?.addEventListener('click', (e) => {
            const action = (e.target as HTMLElement).closest<HTMLElement>('[data-location-action]')?.dataset.locationAction;
            if (action === 'take') this.takeSourceLocationProposal();
            else if (action === 'undo') this.undoSourceLocationTake();
            else if (action === 'fix') this.fixSourceLocationConflict();
        });
        const btn = document.getElementById('source-image-help-btn');
        if (!btn) return;
        const help = this.sourceImageHelp;  // one object for the editor's life (reset in place)
        btn.addEventListener('click', (e) => {
            // A tap (or a click on it shown by hover) pins it; the next one takes it away. Enter or
            // Space (no pointer: detail 0) closes it shown by the keyboard's focus too.
            if (help.pinned || (e.detail === 0 && help.focus)) {
                help.pinned = false;
                help.hover = false;
                help.focus = false;
            } else {
                help.pinned = true;
            }
            this.renderSourceImageHelp();
        });
        btn.addEventListener('focus', () => {
            if (!btn.matches(':focus-visible')) return;
            help.focus = true;
            this.renderSourceImageHelp();
        });
        btn.addEventListener('blur', () => { help.focus = false; this.renderSourceImageHelp(); });
        if (window.matchMedia?.('(hover: hover)').matches) {
            btn.addEventListener('mouseenter', () => { help.hover = true; this.renderSourceImageHelp(); });
            btn.addEventListener('mouseleave', () => { help.hover = false; this.renderSourceImageHelp(); });
        }
        // A tap anywhere else closes it.
        document.addEventListener('pointerdown', (e) => {
            if (!help.pinned && !help.focus) return;
            const t = e.target as Node;
            if (btn.contains(t) || document.getElementById('source-image-help')?.contains(t)) return;
            help.pinned = false;
            help.focus = false;
            this.renderSourceImageHelp();
        }, true);
    },

    renderSourceImageHelp(): void {
        const h = this.sourceImageHelp;
        const open = h.pinned || h.hover || h.focus;
        const tip = document.getElementById('source-image-help');
        if (tip) tip.hidden = !open;
        document.getElementById('source-image-help-btn')?.setAttribute('aria-expanded', String(open));
    },

    /** Escape in the editor: the image field's help goes first. True when it was open. */
    closeSourceImageHelp(): boolean {
        const h = this.sourceImageHelp;
        if (!h.pinned && !h.hover && !h.focus) return false;
        h.pinned = false;
        h.hover = false;
        h.focus = false;
        this.renderSourceImageHelp();
        return true;
    },

    /** A newly opened (or closed) editor: no line taken over, no help open. */
    resetSourceLocationNote(): void {
        this.sourceLocationTaken = null;
        if (this.sourceLocationTimer) clearTimeout(this.sourceLocationTimer);
        this.sourceLocationTimer = null;
        document.querySelectorAll('#source-editor-modal input.is-taken').forEach(el => el.classList.remove('is-taken'));
        // In place: the help's handlers hold this object.
        Object.assign(this.sourceImageHelp, { pinned: false, hover: false, focus: false });
        this.renderSourceImageHelp();
    },

    /** The folio, image and other location as typed. */
    sourceLocationValues(): { folio: string; image: string; reference: string } {
        const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value ?? '').trim();
        return { folio: val('input-source-folio'), image: val('input-source-image'), reference: val('input-source-reference') };
    },

    /**
     * The line under the entry: what was taken over (with Undo), a conflict
     * (the location names another image or folio than its field), or a
     * proposal from an older location (folio and image both empty), or nothing.
     */
    renderSourceLocationNote(): void {
        const note = document.getElementById('source-location-note');
        if (!note) return;
        const s = strings.sources;
        const v = this.sourceLocationValues();
        const show = (kind: string, html: string): void => {
            note.className = `source-location-note is-${kind}`;
            note.innerHTML = html;
            note.hidden = false;
        };
        const taken = this.sourceLocationTaken;
        if (taken) {
            show('taken', `<span class="sln-text">${esc(s.proposalTaken(taken.reference))}</span>`
                + `<button type="button" class="link-button" data-location-action="undo">${esc(s.proposalUndo)}</button>`);
            return;
        }
        if (v.folio || v.image) {
            const overlap = recognizeLocation({ folio: v.folio, image: v.image, reference: v.reference })?.overlap;
            // An image the research found from its scans (imageDerived, unchanged in the field): GEDCOM keeps the
            // location whole and only adds the image (composePage), so another image named there is no conflict
            const stored = this.editingSourceId ? DataManager.getData().sources?.[this.editingSourceId] : undefined;
            const derivedImage = !!stored?.imageDerived && (stored.image ?? '').trim() === v.image;
            const text = overlap?.image && !overlap.image.same && !derivedImage ? s.conflictImage(overlap.image.named, v.image)
                : overlap?.folio && !overlap.folio.same ? s.conflictFolio(overlap.folio.named, v.folio) : '';
            if (overlap && text) {
                const fix = overlap.rest ? s.conflictFix(overlap.rest) : s.conflictFixEmpty;
                show('conflict', `<span class="sln-text"><span class="sln-dot" aria-hidden="true"></span><span>${esc(text)}</span></span>`
                    + `<button type="button" class="link-button" data-location-action="fix">${esc(fix)}</button>`);
                return;
            }
        } else {
            const found = recognizeLocation(v.reference);
            if (found && (found.folio || found.image)) {
                const parts = [found.folio, found.image ? `${imageWord()} ${found.image}` : '',
                    found.rest ? `${s.proposalRest} ${s.quoted(found.rest)}` : ''].filter(Boolean).join(' · ');
                show('proposal', `<span class="sln-text"><span class="sln-from">${esc(s.proposalFrom)} </span>`
                    + `<span class="sln-parts">${esc(parts)}</span></span>`
                    + `<button type="button" class="sln-take" data-location-action="take">${esc(s.proposalTake)}</button>`);
                return;
            }
        }
        note.hidden = true;
        note.innerHTML = '';
        note.className = 'source-location-note';
    },

    /** "Use": the folio, image and the rest of the location into their fields (saved only with Save). */
    takeSourceLocationProposal(): void {
        const v = this.sourceLocationValues();
        const found = recognizeLocation(v.reference);
        if (!found || (!found.folio && !found.image) || v.folio || v.image) return;
        this.sourceLocationTaken = v;
        const put = (id: string, value: string): void => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (!el) return;
            el.value = value;
            el.classList.add('is-taken');
        };
        put('input-source-folio', found.folio ?? '');
        put('input-source-image', found.image ?? '');
        put('input-source-reference', found.rest);
        this.renderSourceLocationNote();
        this.renderSourceReading();
        document.querySelector<HTMLElement>('#source-location-note [data-location-action="undo"]')?.focus();
    },

    /** "Undo" after "Use": the three fields as they were, the proposal again. */
    undoSourceLocationTake(): void {
        const before = this.sourceLocationTaken;
        if (!before) return;
        this.sourceLocationTaken = null;
        const put = (id: string, value: string): void => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (!el) return;
            el.value = value;
            el.classList.remove('is-taken');
        };
        put('input-source-folio', before.folio);
        put('input-source-image', before.image);
        put('input-source-reference', before.reference);
        this.renderSourceLocationNote();
        this.renderSourceReading();
        document.querySelector<HTMLElement>('#source-location-note [data-location-action="take"]')?.focus();
    },

    /** "Change location to …": Other location without the part its field says otherwise (the field stays). */
    fixSourceLocationConflict(): void {
        const v = this.sourceLocationValues();
        const overlap = recognizeLocation({ folio: v.folio, image: v.image, reference: v.reference })?.overlap;
        if (!overlap) return;
        const input = document.getElementById('input-source-reference') as HTMLInputElement | null;
        if (!input) return;
        input.value = overlap.rest;
        this.renderSourceLocationNote();
        this.renderSourceReading();
        input.focus();
    },

    // ==================== "ANOTHER ENTRY FROM THE SAME REGISTER" ====================

    /**
     * A new source with the same book as the current one (editor or viewer):
     * its archive, call number and link, the title as a placeholder; the
     * folio, image and other location left to fill in, the cursor in the
     * folio (spec 075 §1). An older source (its whole location in one field)
     * gives the book of that location. Opened from a citation chip, it is cited there.
     */
    startSameBookEntry(): void {
        const editorOpen = document.getElementById('source-editor-modal')?.classList.contains('active');
        const baseId = editorOpen ? this.editingSourceId : this.sourceViewerId;
        const base = baseId ? DataManager.getData().sources?.[baseId] : undefined;
        if (!base) return;
        const go = (): void => {
            const ctx = this.sourceViewerContext ?? this.sourceEditorContext;
            // The new entry replaces the viewer: do not bring it back on close.
            this.reopenViewerAfterEditor = null;
            if (editorOpen) this.forceCloseSourceEditor();
            this.closeSourceViewer();
            if (ctx) {
                this.citationContext = ctx;
                this.citeSourceAfterCreate = true;
            }
            this.sourceEditorContext = ctx;
            if (hasPlaceFields(base)) {
                this.showAddSourceModal({ repository: base.repository, callNumber: base.callNumber, url: base.url }, base.title);
                document.getElementById('input-source-folio')?.focus();
                return;
            }
            // The book, without the entry's own number and date; a shape not recognized stays whole, selected to check.
            const ref = base.reference?.trim() ? sameBookReference(base.reference) : null;
            this.showAddSourceModal({ repository: base.repository, reference: ref?.reference ?? base.reference, url: base.url }, base.title);
            if (ref?.whole && ref.reference) {
                const input = document.getElementById('input-source-reference') as HTMLInputElement | null;
                input?.focus();
                input?.select();
            } else {
                document.getElementById('input-source-title')?.focus();
            }
        };
        if (editorOpen && this.hasSourceEditorChanges()) {
            this.showUnsavedEditorDialog(strings.sources.unsavedMessage,
                () => { const id = this.editingSourceId; this.saveSourceFromModal(); if (id) go(); },
                () => go());
            return;
        }
        go();
    },

    // ==================== IMAGE OVERLAY ====================

    /** Fullscreen image (the attachment preview overlay, shared). */
    showImageOverlay(dataUrl: string): void {
        if (!dataUrl) return;
        this.showAttachmentImage(dataUrl);
    },

    // ==================== CITATION CHIPS ====================

    /** Chips for the sourceIds: open the viewer, remove (uncite) per chip. */
    renderSourceChips(containerId: string, sourceIds: string[] | undefined, removeHandler: string, ctx?: CitationContext,
        draft?: DraftCitations, emptyText: string = strings.sources.empty): void {
        const container = document.getElementById(containerId);
        if (!container) return;
        const data = DataManager.getData();
        const sources = data.sources ?? {};
        // Each once (trees imported before the parser deduped may repeat an id), in the order shown (spec 095 K1.1).
        const { ids, main } = chipCitations(data, sourceIds, ctx, draft);
        if (ids.length === 0) {
            container.innerHTML = `<span class="sources-empty">${esc(emptyText)}</span>`;
            return;
        }
        container.innerHTML = ids.map(id => `
            <span class="source-chip ${sources[id].excerpts?.length ? 'has-thumb' : 'has-icon'}${id === main ? ' is-main' : ''}">
                ${sourceChipOpenHtml(sources[id], id === main)}
                <button type="button" class="source-chip-remove" title="${esc(strings.sources.remove)}" aria-label="${esc(strings.sources.remove)}"
                    data-source-id="${esc(id)}">&times;</button>
            </span>`).join('') + handedFromHtml(handedFromAt(data, ctx));
        // Source ids come from data files: no inline JS (see renderSourcesList).
        const handler = (this as unknown as Record<string, unknown>)[removeHandler];
        container.querySelectorAll<HTMLElement>('.source-chip-remove[data-source-id]').forEach(btn => {
            btn.addEventListener('click', () => {
                if (typeof handler === 'function') handler.call(this, btn.dataset.sourceId ?? '');
            });
        });
        container.querySelectorAll<HTMLElement>('.source-chip-open[data-source-open]').forEach(btn => {
            btn.addEventListener('click', () => this.showSourceViewer(btn.dataset.sourceOpen ?? '', ctx ?? null));
        });
    },

    /** Refresh whichever citation chip lists are currently on screen (and the cards: their evidence stripes). */
    refreshCitationChips(): void {
        TreeRenderer.render();
        this.renderOpenCitationChips();
    },

    /** The citation chip lists on screen (the person editor's, an event's, the person's sources), without the tree. */
    renderOpenCitationChips(): void {
        if (this.currentId) {
            this.renderPersonSourcesChips();
            this.renderFactSourcesChips('birth');
            this.renderFactSourcesChips('death');
            this.updateFactSourceRows(DataManager.getPerson(this.currentId) ?? null);
        }
        if (this.editingEventId && (this.currentId || this.coupleEventPartnershipId)) this.renderEventSourcesChips();
        if (document.getElementById('person-sources-modal')) this.renderPersonSourcesDialog();
    },

    renderPersonSourcesChips(): void {
        if (!this.currentId) return;
        const person = DataManager.getPerson(this.currentId);
        // Empty while the birth, death or events cite: those are with their entries above (S3 6).
        const atFacts = (person?.birthSourceIds?.length ?? 0) + (person?.deathSourceIds?.length ?? 0)
            + (person?.events ?? []).reduce((n, e) => n + (e.sourceIds?.length ?? 0), 0);
        this.renderSourceChips('person-sources-chips', person?.sourceIds, 'uncitePersonSource', { personId: this.currentId }, undefined,
            atFacts > 0 ? strings.sources.emptyFactsAbove(atFacts) : strings.sources.empty);
    },

    renderEventSourcesChips(): void {
        const pid = this.coupleEventPartnershipId;
        if (pid && this.editingEventId) {
            const coupleEvent = DataManager.getCoupleEvent(pid, this.editingEventId);
            this.renderSourceChips('event-sources-chips', coupleEvent?.sourceIds, 'unciteEventSource',
                { partnershipId: pid, eventId: this.editingEventId });
            this.showEventSources(!!coupleEvent?.sourceIds?.length, DataManager.isTreeLocked());
            return;
        }
        if (!this.currentId || !this.editingEventId) return;
        const ev = DataManager.getPerson(this.currentId)?.events?.find(e => e.id === this.editingEventId);
        this.renderSourceChips('event-sources-chips', ev?.sourceIds, 'unciteEventSource',
            { personId: this.currentId, eventId: this.editingEventId });
        this.showEventSources(!!ev?.sourceIds?.length, DataManager.isPersonLocked(this.currentId));
    },

    /**
     * The sources of the saved event in the editor: whole with advanced fields on or when it cites something,
     * otherwise only the quiet "+ source" link, none when locked (B099).
     */
    showEventSources(cited: boolean, locked: boolean): void {
        const quiet = !cited && !SettingsManager.isAdvancedFields();
        const section = document.getElementById('event-sources-section');
        if (section) section.style.display = quiet && locked ? 'none' : '';
        this.quietEventSources(quiet);
    },

    quietEventSources(quiet: boolean): void {
        document.getElementById('event-sources-section')?.classList.toggle('is-quiet', quiet);
        const cite = document.getElementById('btn-cite-event');
        if (!cite) return;
        cite.classList.toggle('source-quick', quiet);
        cite.dataset.i18n = quiet ? 'sources.citeAdd' : 'sources.cite';
        cite.textContent = quiet ? strings.sources.citeAdd : strings.sources.cite;
    },

    /** The chips under the birth or death fields of the person being edited. */
    renderFactSourcesChips(fact: CitedFact): void {
        if (!this.currentId) return;
        const person = DataManager.getPerson(this.currentId);
        this.renderSourceChips(`${fact}-sources-chips`, person?.[personCitationField(fact)],
            fact === 'birth' ? 'unciteBirthSource' : 'unciteDeathSource', { personId: this.currentId, fact });
        // "Same book for the siblings…" under the birth's chips (spec 178 §7).
        if (fact === 'birth') this.renderSiblingSourcesOffer();
    },

    unciteBirthSource(sourceId: string): void {
        if (!this.currentId) return;
        this.unciteAt({ personId: this.currentId, fact: 'birth' }, sourceId);
        this.refreshCitationChips();
    },

    unciteDeathSource(sourceId: string): void {
        if (!this.currentId) return;
        this.unciteAt({ personId: this.currentId, fact: 'death' }, sourceId);
        this.refreshCitationChips();
    },

    uncitePersonSource(sourceId: string): void {
        if (!this.currentId) return;
        DataManager.uncitePerson(this.currentId, sourceId);
        this.refreshCitationChips();
    },

    unciteEventSource(sourceId: string): void {
        if (this.coupleEventPartnershipId && this.editingEventId) {
            this.unciteAt({ partnershipId: this.coupleEventPartnershipId, eventId: this.editingEventId }, sourceId);
            this.refreshCitationChips();
            // The event's row in the panel counts its sources.
            this.refreshRelationshipsPanel();
            return;
        }
        if (!this.currentId || !this.editingEventId) return;
        this.unciteAt({ personId: this.currentId, eventId: this.editingEventId }, sourceId);
        this.refreshCitationChips();
    },

    // ==================== SOURCE PICKER ====================

    showSourcePickerForPerson(): void {
        if (!this.currentId) return;
        this.showSourcePickerForPersonId(this.currentId);
    },

    /**
     * Cite on a person without the edit dialog (the person's "Sources" dialog,
     * tree health). `choose`: the picker asks what the source supports — the
     * person, the birth or the death — starting with the birth while it has none.
     */
    showSourcePickerForPersonId(personId: PersonId, choose = false): void {
        let fact: CitedFact | undefined;
        if (choose) {
            const p = DataManager.getPerson(personId);
            const ev = p ? personEvidence(p, DataManager.getData()) : null;
            if (ev?.hasBirth && !ev.birthCited) fact = 'birth';
        }
        this.citationContext = { personId, ...(fact ? { fact } : {}) };
        this.openSourcePicker(choose);
    },

    /** "+ source" under the birth or death fields of the person being edited. */
    showSourcePickerForFact(fact: CitedFact): void {
        if (!this.currentId) {
            // A new person is saved first, as "Save and continue" does; one that cannot be saved stays as it is (B099).
            this.savePerson({ continue: true });
            if (!this.currentId) return;
            document.querySelector<HTMLElement>(`#${fact}-sources-group .fact-cite-btn`)?.focus({ preventScroll: true });
        }
        this.citationContext = { personId: this.currentId, fact };
        this.openSourcePicker();
    },

    /** "+ source" in the window adding a relative: added first, as "Add and continue" does, then the picker (B099). */
    addRelativeThenCite(fact: CitedFact): void {
        this.saveRelation({ continue: true });
        if (document.getElementById('relation-modal')?.classList.contains('active')) return;
        if (!this.currentId || this.continuedNew?.id !== this.currentId) return;
        document.querySelector<HTMLElement>(`#${fact}-sources-group .fact-cite-btn`)?.focus({ preventScroll: true });
        this.showSourcePickerForFact(fact);
    },

    /** Cite the birth (or, with a choice, anything) of a person from outside their dialog. */
    showSourcePickerForPersonFact(personId: PersonId, fact: CitedFact): void {
        this.citationContext = { personId, fact };
        this.openSourcePicker();
    },

    /** The "Supports" segment: person / birth / death (death only with a death). */
    renderSourcePickerFact(): void {
        const box = document.getElementById('source-picker-fact');
        const seg = document.getElementById('source-picker-fact-segment');
        const ctx = this.citationContext;
        if (!box || !seg) return;
        if (!this.citationFactChoice || !ctx || 'partnershipId' in ctx || ctx.eventId) {
            box.hidden = true;
            return;
        }
        box.hidden = false;
        const p = DataManager.getPerson(ctx.personId);
        const ev = p ? personEvidence(p, DataManager.getData()) : null;
        const choices: { fact: CitedFact | undefined; label: string }[] = [
            { fact: undefined, label: strings.sources.pickerFactPerson },
            { fact: 'birth', label: strings.events.types.birth },
            ...(ev?.hasDeath ? [{ fact: 'death' as const, label: strings.events.types.death }] : []),
        ];
        seg.innerHTML = choices.map((c, i) => {
            const on = (ctx.fact ?? undefined) === c.fact;
            return `<button type="button" class="segment-btn sel-opt${on ? ' active' : ''}" data-sel-form="seg" role="radio" aria-checked="${on}" data-fact-index="${i}">${esc(c.label)}</button>`;
        }).join('');
        seg.querySelectorAll<HTMLElement>('[data-fact-index]').forEach(btn => {
            btn.addEventListener('click', () => {
                const c = choices[Number(btn.dataset.factIndex)];
                this.citationContext = { personId: ctx.personId, ...(c.fact ? { fact: c.fact } : {}) };
                this.renderSourcePickerFact();
                this.renderSourcePickerList();
            });
        });
    },

    showSourcePickerForEvent(): void {
        if (this.coupleEventPartnershipId && this.editingEventId) {
            this.citationContext = { partnershipId: this.coupleEventPartnershipId, eventId: this.editingEventId };
            this.openSourcePicker();
            return;
        }
        if (!this.currentId || !this.editingEventId) return;
        this.citationContext = { personId: this.currentId, eventId: this.editingEventId };
        this.openSourcePicker();
    },

    /** Cite a source on a partnership (marriage record etc.). */
    showSourcePickerForPartnership(partnershipId: PartnershipId): void {
        this.citationContext = { partnershipId };
        this.openSourcePicker();
    },

    openSourcePicker(choose = false): void {
        this.citationFactChoice = choose;
        // The persons by name once per opening (its "another person's record" rows), not on every key.
        this.sourcePickerNames = null;
        this.renderSourcePickerFact();
        const search = document.getElementById('source-picker-search') as HTMLInputElement | null;
        if (search) {
            search.value = '';
            search.oninput = () => this.renderSourcePickerList();
        }
        this.renderSourcePickerList();
        document.getElementById('source-picker-modal')?.classList.add('active');
        search?.focus();
    },

    closeSourcePicker(): void {
        document.getElementById('source-picker-modal')?.classList.remove('active');
        this.citationContext = null;
        this.sourcePickerNames = null;
    },

    /**
     * List selectable sources (filtered by the search box), excluding ones
     * already cited in the current context. Without a query (spec 178 §8):
     * "Recently used", "From the family" (with at whom) and "Others" — none
     * repeated; with one, a single list by title. An entry titled after
     * another person offers another page of its book as the row's action.
     */
    renderSourcePickerList(): void {
        const container = document.getElementById('source-picker-list');
        if (!container) return;
        const query = ((document.getElementById('source-picker-search') as HTMLInputElement | null)?.value ?? '').trim().toLowerCase();
        const already = new Set(this.currentCitationSourceIds());
        const data = DataManager.getData();
        const catalog = data.sources ?? {};
        const sources = Object.values(catalog)
            .filter(s => !already.has(s.id))
            .filter(s => this.sourceMatches(s, query))
            .sort((a, b) => a.title.localeCompare(b.title));

        if (sources.length === 0) {
            container.innerHTML = `<div class="sources-empty">${esc(strings.sources.emptyPicker)}</div>`;
            return;
        }
        const selfIds = this.citationSelfIds();
        const names = (this.sourcePickerNames ??= buildNameIndex(data.persons));
        const citedAtText = (at: CitedAt): string => at.kind === 'parents'
            ? strings.sources.citedAtParents
            : strings.sources.citedAt(strings.sources.citedRel[at.kind], personName(at.personId));
        const item = (s: Source, at?: CitedAt) => {
            const meta = sourcePlaceLine(s, 'short');
            const other = namesAnotherPerson(s.title, names, selfIds);
            const text = `
                    ${sourceThumbHtml(s, 'picker')}
                    <span class="source-picker-text">
                        <span class="source-title">${esc(s.title)}</span>${other ? ` <span class="source-picker-tag">${esc(strings.sources.otherPersonRecord)}</span>` : ''}
                        ${meta ? `<span class="source-meta"> — ${esc(meta)}</span>` : ''}
                        ${at ? `<span class="source-picker-cited">${esc(citedAtText(at))}</span>` : ''}
                    </span>`;
            // Another person's record: the row makes another page of its book; the whole record stays a small link.
            if (other) {
                return `
                <div class="source-picker-row is-other-record">
                <button type="button" class="source-picker-item" data-page-of="${esc(s.id)}" title="${esc(strings.sources.otherPageTitle)}">${text}</button>
                <span class="source-picker-actions">
                    <button type="button" class="link-button source-picker-page" data-page-of="${esc(s.id)}"
                        title="${esc(strings.sources.otherPageTitle)}">${esc(strings.sources.otherPage)}</button>
                    <button type="button" class="link-button source-picker-whole" data-source-id="${esc(s.id)}"
                        title="${esc(strings.sources.wholeRecordTitle)}">${esc(strings.sources.wholeRecord)}</button>
                </span>
                </div>`;
            }
            return `
                <div class="source-picker-row">
                <button type="button" class="source-picker-item" data-source-id="${esc(s.id)}">${text}</button>
                <button type="button" class="link-button source-picker-page" data-page-of="${esc(s.id)}"
                    title="${esc(strings.sources.otherPageTitle)}">${esc(strings.sources.otherPage)}</button>
                </div>`;
        };
        const section = (label: string) => `<div class="source-picker-section">${esc(label)}</div>`;
        const treeId = TreeManager.getActiveTreeId();
        if (query) {
            container.innerHTML = sources.map(s => item(s)).join('');
        } else {
            const groups = pickerGroups(catalog, already, treeId ? SettingsManager.getRecentSourceIds(treeId) : [],
                familyCitations(data, selfIds));
            const grouped = groups.recent.length > 0 || groups.family.length > 0;
            container.innerHTML = !grouped ? groups.others.map(s => item(s)).join('') : [
                groups.recent.length ? section(strings.sources.recent) + groups.recent.map(s => item(s)).join('') : '',
                groups.family.length ? section(strings.sources.fromFamily) + groups.family.map(f => item(f.source, f.at)).join('') : '',
                groups.others.length ? section(strings.sources.others) + groups.others.map(s => item(s)).join('') : '',
            ].join('');
        }
        container.querySelectorAll<HTMLElement>('[data-source-id]').forEach(btn => {
            btn.addEventListener('click', () => this.pickSource(btn.dataset.sourceId ?? ''));
        });
        container.querySelectorAll<HTMLElement>('[data-page-of]').forEach(btn => {
            btn.addEventListener('click', () => this.otherPageFromPicker(btn.dataset.pageOf ?? ''));
        });
        hydrateThumbs(container);
    },

    /** Whom the active citation is for: the person, or both partners of a couple. */
    citationSelfIds(): PersonId[] {
        const ctx = this.citationContext;
        if (!ctx) return [];
        if ('partnershipId' in ctx) {
            const u = DataManager.getData().partnerships[ctx.partnershipId];
            return u ? [u.person1Id, u.person2Id] : [];
        }
        return [ctx.personId];
    },

    /** Source ids already cited in the active citation context. */
    currentCitationSourceIds(): string[] {
        const ctx = this.citationContext;
        if (!ctx) return [];
        if ('partnershipId' in ctx) {
            if (ctx.eventId) return DataManager.getCoupleEvent(ctx.partnershipId, ctx.eventId)?.sourceIds ?? [];
            const u = DataManager.getData().partnerships[ctx.partnershipId];
            return (ctx.fact === 'divorce' ? u?.divorceSourceIds : u?.sourceIds) ?? [];
        }
        const person = DataManager.getPerson(ctx.personId);
        if (!person) return [];
        if (ctx.eventId) {
            return person.events?.find(e => e.id === ctx.eventId)?.sourceIds ?? [];
        }
        return person[personCitationField(ctx.fact)] ?? [];
    },

    /** Apply a citation of `sourceId` to the active context. */
    applyCitation(sourceId: string): void {
        const ctx = this.citationContext;
        if (!ctx) return;
        if ('partnershipId' in ctx) {
            if (ctx.eventId) DataManager.citeCoupleEvent(ctx.partnershipId, ctx.eventId, sourceId);
            else DataManager.citePartnership(ctx.partnershipId, sourceId, ctx.fact);
        } else if (ctx.eventId) {
            DataManager.citeEvent(ctx.personId, ctx.eventId, sourceId);
        } else {
            DataManager.citePerson(ctx.personId, sourceId, ctx.fact);
        }
    },

    /** Remember a citation for the picker's "Recently used" (per browser, per tree). */
    noteRecentSource(sourceId: string): void {
        const treeId = TreeManager.getActiveTreeId();
        if (treeId) SettingsManager.noteRecentSource(treeId, sourceId);
    },

    pickSource(sourceId: string): void {
        const wasPartnership = !!this.citationContext && 'partnershipId' in this.citationContext;
        this.applyCitation(sourceId);
        this.noteRecentSource(sourceId);
        this.closeSourcePicker();
        this.refreshCitationChips();
        if (wasPartnership) this.refreshRelationshipsPanel();
    },

    /**
     * "Another page of the same book" in the picker: a new source with the
     * book's title, archive, link, note and quality, its own page (and
     * transcript, crops) left for the user — cited where the picker was opened.
     * A source here is the entry, so a page of its own is a source of its own
     * (as the import splits one); the research gets it as a new source (`ids`).
     */
    otherPageFromPicker(sourceId: string): void {
        const book = DataManager.getData().sources?.[sourceId];
        if (!book) return;
        this.citeSourceAfterCreate = true;
        this.sourceEditorContext = this.citationContext;
        // An entry titled after its person ("Baptism of Ota Hora 1915") names someone else here: the title
        // made from what is cited instead (N6 of the final round), the book's own title otherwise.
        const names = this.sourcePickerNames ?? buildNameIndex(DataManager.getData().persons);
        const namesPerson = namesAnotherPerson(book.title, names, []);
        const suggested = namesPerson ? this.suggestedSourceTitle() : '';
        document.getElementById('source-picker-modal')?.classList.remove('active');
        // The next image of the book (spec 178 §6): the previous one + 1, to be overwritten.
        const image = nextImage(book.image) ?? undefined;
        const seed = makeOtherPage(book, { title: suggested || book.title, ...(image ? { image } : {}) });
        this.showAddSourceModal(seed);
        this.showOtherPageHints(book, seed);
        const input = document.getElementById(hasPlaceFields(book) ? 'input-source-folio' : 'input-source-reference') as HTMLInputElement | null;
        input?.focus();
        input?.setSelectionRange(input.value.length, input.value.length);
    },

    /**
     * Another page's hints (spec 178 §6): the previous folio under Folio (not filled in: pages do not go
     * one by one), "previous 48 + 1" with × under an Image filled in, and the image number a link took.
     */
    showOtherPageHints(book: Source, seed: Partial<Source>): void {
        const folio = (book.folio ?? '').trim();
        const folioHint = document.getElementById('source-folio-prev');
        if (folioHint && folio) {
            folioHint.textContent = strings.sources.prevFolio(folio);
            folioHint.hidden = false;
        }
        if (!seed.image) return;
        const prevText = document.getElementById('source-image-prev-text');
        const prev = document.getElementById('source-image-prev');
        if (prev && prevText) {
            prevText.textContent = strings.sources.prevImagePlus((book.image ?? '').trim());
            prevText.title = prevText.textContent;
            prev.hidden = false;
        }
        if (book.url && imageNumberInUrl(book.url, book.image) !== null) {
            this.otherPageImage = { image: (book.image ?? '').trim(), url: book.url, fallbackUrl: bookUrl(book.url, book.image) ?? '', urlManual: false };
            this.renderOtherPageUrlHint();
        }
    },

    /** Hide another page's hints and forget its book (the editor is filled anew). */
    resetOtherPageHints(): void {
        this.otherPageImage = null;
        for (const id of ['source-folio-prev', 'source-image-prev', 'source-url-image']) {
            const el = document.getElementById(id);
            if (el) el.hidden = true;
        }
        document.getElementById('input-source-image')?.removeAttribute('data-manual');
        document.getElementById('input-source-url')?.removeAttribute('data-manual');
    },

    /** "image number in the address: 48 → 49" while the link follows Image to another number. */
    renderOtherPageUrlHint(): void {
        const hint = document.getElementById('source-url-image');
        if (!hint) return;
        const state = this.otherPageImage;
        const url = (document.getElementById('input-source-url') as HTMLInputElement | null)?.value ?? '';
        const from = state ? imageNumberInUrl(state.url, state.image) : null;
        const to = state && !state.urlManual && url !== state.url ? /(\d+)\/?$/.exec(url)?.[1] ?? null : null;
        hint.hidden = !from || !to || from === to;
        if (from && to) hint.textContent = strings.sources.urlImage(from, to);
    },

    /** Image changed (typed or cleared by ×): the link that ended with the book's image follows it. */
    followOtherPageImage(): void {
        const state = this.otherPageImage;
        const urlInput = document.getElementById('input-source-url') as HTMLInputElement | null;
        if (!state || state.urlManual || !urlInput) return;
        const image = (document.getElementById('input-source-image') as HTMLInputElement | null)?.value ?? '';
        urlInput.value = urlForImage(state.url, state.image, image) ?? state.fallbackUrl;
        this.renderOtherPageUrlHint();
    },

    /** "New source…" in the picker: open the editor with a title from the context. */
    createSourceFromPicker(): void {
        this.citeSourceAfterCreate = true;
        this.sourceEditorContext = this.citationContext;
        // Hide the picker overlay so the editor is not covered (keep the context).
        document.getElementById('source-picker-modal')?.classList.remove('active');
        this.showAddSourceModal({ title: this.suggestedSourceTitle() });
        // The suggestion is a start, not a decision: select it for overtyping.
        const input = document.getElementById('input-source-title') as HTMLInputElement | null;
        input?.select();
    },

    /**
     * A title from what is being cited: "Jan Novák", "Baptism – Jan Novák, 1865",
     * "Marriage – Jan Novák and Anna Nová, 1890". A missing year is left out.
     */
    suggestedSourceTitle(): string {
        const ctx = this.citationContext;
        if (!ctx) return '';
        const withYear = (text: string, date?: string) => {
            const year = yearOf(date);
            return year !== null ? `${text}, ${year}` : text;
        };
        if ('partnershipId' in ctx) {
            const u = DataManager.getData().partnerships[ctx.partnershipId];
            if (!u) return '';
            const coupleEvent = ctx.eventId ? DataManager.getCoupleEvent(ctx.partnershipId, ctx.eventId) : null;
            if (coupleEvent) {
                return withYear(`${coupleEventLabel(coupleEvent)} – ${strings.partnerEvents.couple(
                    personName(u.person1Id), personName(u.person2Id))}`, coupleEvent.date);
            }
            if (ctx.fact === 'divorce') {
                return withYear(`${strings.fields.divorceRow} – ${strings.partnerEvents.couple(
                    personName(u.person1Id), personName(u.person2Id))}`, u.endDate);
            }
            return withYear(strings.sources.newTitleMarriage(personName(u.person1Id), personName(u.person2Id)), u.startDate);
        }
        const name = personName(ctx.personId);
        if (ctx.fact) {
            const p = DataManager.getPerson(ctx.personId);
            return withYear(`${strings.events.types[ctx.fact]} – ${name}`, ctx.fact === 'birth' ? p?.birthDate : p?.deathDate);
        }
        if (!ctx.eventId) return name;
        const ev = DataManager.getPerson(ctx.personId)?.events?.find(e => e.id === ctx.eventId);
        return ev ? withYear(`${eventTypeLabel(ev)} – ${name}`, ev.date) : name;
    },
});
