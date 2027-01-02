/**
 * The person page window (spec 025, part B): one person's life on a read-only
 * page over the tree — opened from the person menu's header or the phone's
 * bottom sheet. The body is buildPersonPageBody (src/person-page.ts) in mode
 * 'app'; this module is the window around it: the header, the table of
 * contents, navigation to relatives and back, the ⋯ menu, print, and the
 * "Save as HTML" dialog with sharing on phones and tablets.
 */

import { busyProg, type BusyProg } from './busy-prog.js';
import { lineagesOf, personPagesHeld, readPersonPages, treeForPersonPages, type PagesAsked } from '../tree-held.js';
import { ensureCard } from '../card-drawing.js';
import { withRemoteThumbs } from '../image-src.js';
import { handedNamesOf } from '../handed-from.js';
import { personMedia } from '../media.js';
import { DataManager } from '../data.js';
import { selectionPersonIds } from '../view-selection.js';
import { selectionIndex } from './view-selection-ui.js';
import { TreeManager } from '../tree-manager.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { healthDay, healthBridgeOf } from './tree-health-ui.js';
import { newestScopeReport, activeAi, hasUnreadAi } from '../tree-health.js';
import { PersonId, PartnershipId, Source, StromData, Attachment } from '../types.js';
import { type RodId } from '../lineage.js';
import { windowFamilyPages } from '../family-pages.js';
import { ensureFamilyPagesAppCss } from '../family-pages-css.js';
import { PrivacyMode, privacyModeLabel } from '../privacy.js';
import { bindPrivacyBlock, closePrivacyPopover, openPrivacyPopover, privacyBlockHtml, privacyCompactButton, setPrivacyCompactMode, windowPrintFooterCss, type PrivacyOrigin } from './privacy-block.js';
import { placeKey, isMapKind } from '../places.js';
import { SettingsManager } from '../settings.js';
import { defaultOutputPrivacy, rememberOutputPrivacy } from '../output-privacy-default.js';
import { inShowcase, researchConflictRef, researchPersonRef } from '../research-link.js';
import { markShowcaseOff } from './sample-why.js';
import { scopedWaiting, waitingNames } from '../research-waiting.js';
import { personSourceRows } from '../person-sources.js';
import { citationMainShown } from '../citation-gates.js';
import { citationFact, type CitationRef } from '../citation-order.js';
import { citationFactWords, citeMainToast } from '../citation-bar.js';
import { shownName, shownNameFull } from '../person-name.js';
import { isDesktop, isTablet, isMobile, MQ_PHONE_BAR } from '../breakpoints.js';
import { appFontFaceCss, POSTER_SERIF_FACES, POSTER_LINE_FACES } from '../poster-fonts.js';
import {
    PERSON_PAGE_ALL_GROUPS, PersonPageGroups, PersonPageOptions, PersonPageContext, PersonPageData,
    preparePersonPageData, protectPersonPageTree, buildPersonPageBody, buildPersonPageDocument, personPageTocItems, pdfPageCount,
    personPageFileName, estimatePersonPageSize, personPageSizeMb, personPageLivingNames, personPageTocCurrent,
    personPageExportPrivacy, personPageChartInput, personPageFileToggles,
    personPageFanModel, personPageFanSvg, type PersonHealthRow,
} from '../person-page.js';
import { selectMapPlace, placeOrderKey, PlacePoint, KEY_SEP } from '../person-page-map.js';
import { fitMapLabels, wirePlacesMaps } from '../map-label-fit.js';
import { lifeChartHtml } from '../person-page-chart.js';
import { FanZoom, fanZoomModifier } from '../fan-zoom.js';
import { openFanContextMenu, coarsePointer, type FanContextMenu } from './fan-menu.js';
import { findRelationship } from '../kinship.js';
import { fanYears } from '../fan-labels.js';
import { fanNameZoomPpu, fanScreenSizes } from '../fan-labels.js';
import { PERSON_PAGE_CSS, PERSON_PAGE_WAIT_CSS } from '../person-page-css.js';
import { imageLoads, IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT, type FieldKey } from '../image-loads.js';
import { pageImageWait } from './image-slot.js';
import { uiModule } from './module.js';
import { sharpenPortrait } from './sharp-portrait.js';
import { canEditPortrait, portraitWholePhoto } from './portrait-actions-ui.js';
import { canGiftTree } from './gift-tree-ui.js';
import { BROWSE_CHANGED_EVENT, isBrowseOwn } from './browse-mode-ui.js';
import type { SetRef } from './family-pages-ui.js';
import { openImageViewer } from './image-viewer.js';
import { personSubtitle } from './person-sources-ui.js';
import { HISTORY_CHANGED_EVENT } from './history-ui.js';
import { activatedElement } from './busy.js';
import { imagesToAwait } from '../image-loads.js';
import { imagesBeforeOutput, imagesReadyForPrint } from './output-images.js';
import { excerptsWhole } from '../image-standin.js';
import { holdResearchImages } from '../research-images.js';
import { personPageImageIds, withImagesWhole } from '../page-images.js';
import { withOutputImages, type OutputExcerpts } from '../output-research-images.js';
import { ensureImageMeta } from '../media-pool.js';
import { imageMetaOf } from '../image-meta.js';
import { imageBlob, startImageHydrator } from '../image-src.js';
import { POOL_REF, POOL_REF_ATTR } from '../image-ref.js';
import { forgetFamilyPageImages } from './family-pages-images.js';
import { reliabilityMarksOn } from './person-reliability-ui.js';
import { liveQueueItem, researchSession } from './research-ui.js';
import { ownAnswerText, queueAnswerEditable, queueAnswerTaken } from './queue-answered-ui.js';

/** The page's pooled images whose catalog entries (type, size) were asked for: once each while the page is open. */
const metaAsked = new Set<string>();
/** The pages of the pooled PDF files shown, by reference (null: not readable); the ones being read. */
const pdfPageCounts = new Map<string, number | null>();
const pdfReading = new Set<string>();

/** The fact a source card's "Mark as main" names (person-page.ts citeCtxAttrs). */
function citeRefOf(el: HTMLElement): CitationRef | null {
    const d = el.dataset;
    const eventId = d.ppCiteEvent || undefined;
    if (d.ppCitePerson) {
        const fact = d.ppCiteFact === 'birth' || d.ppCiteFact === 'death' ? d.ppCiteFact : undefined;
        return { personId: d.ppCitePerson as PersonId, ...(eventId ? { eventId } : {}), ...(fact ? { fact } : {}) };
    }
    if (d.ppCiteUnion) {
        return { partnershipId: d.ppCiteUnion as PartnershipId, ...(eventId ? { eventId } : {}), ...(d.ppCiteFact === 'divorce' ? { fact: 'divorce' as const } : {}) };
    }
    return null;
}

/** The pages of a pooled PDF (person-page.ts PersonPageOptions.pdfPages): read once, `redraw` when known. */
function pooledPdfPages(ref: string, redraw: () => void): number | null {
    if (pdfPageCounts.has(ref)) return pdfPageCounts.get(ref) ?? null;
    if (!pdfReading.has(ref)) {
        pdfReading.add(ref);
        void imageBlob(ref)
            .then(async (blob) => (blob ? pdfPageCount(new Uint8Array(await blob.arrayBuffer())) : null))
            .catch(() => null)
            .then((n) => {
                if (!pdfReading.delete(ref)) return;
                pdfPageCounts.set(ref, n);
                if (n !== null) redraw();
            });
    }
    return null;
}

export const PERSON_PAGE_ID = 'person-page-modal';
export const PERSON_PAGE_EXPORT_ID = 'person-page-export-modal';
const CSS_ID = 'person-page-css';
/** Over 15 MB a file may not pass by e-mail (§5.1). */
const LARGE_BYTES = 15_000_000;
/** An image still in the research, as the size line weighs it before it is loaded (150 kB on average, in base64). */
const HELD_IMAGE_CHARS = 200_000;
/** A swipe this far down closes the export dialog shown as a bottom sheet. */
const SHEET_SWIPE_CLOSE_PX = 80;
/** The export dialog's groups, in its order. */
const GROUP_ORDER: ('history' | 'childEvents' | 'sources' | 'research')[] = ['history', 'childEvents', 'sources', 'research'];
/** Attachment images longer than this are reduced for the saved file (§3.5). */
const SHRINK_EDGE_PX = 1600;
const SHRINK_QUALITY = 0.82;

/**
 * One image reduced to `edgePx` on its longer side (JPEG at `quality`), or
 * null when it is small enough or cannot be read. Shared with the family
 * pages' file (1600 px photos, 1200 px record excerpts).
 */
export function shrinkImage(dataUrl: string, edgePx = SHRINK_EDGE_PX, quality = SHRINK_QUALITY): Promise<string | null> {
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => {
            const w = img.naturalWidth;
            const h = img.naturalHeight;
            const edge = Math.max(w, h);
            if (!w || !h || edge <= edgePx) { resolve(null); return; }
            const k = edgePx / edge;
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(w * k);
            canvas.height = Math.round(h * k);
            const g = canvas.getContext('2d');
            if (!g) { resolve(null); return; }
            // A transparent PNG becomes JPEG on white, not on black.
            g.fillStyle = '#ffffff';
            g.fillRect(0, 0, canvas.width, canvas.height);
            g.drawImage(img, 0, 0, canvas.width, canvas.height);
            try {
                const out = canvas.toDataURL('image/jpeg', quality);
                resolve(out.length < dataUrl.length ? out : null);
            } catch {
                resolve(null);
            }
        };
        img.onerror = () => resolve(null);
        img.src = dataUrl;
    });
}

/** The person's attachment images over SHRINK_EDGE_PX, reduced: attachment id → the smaller data URL. */
async function shrinkAttachments(list: readonly Attachment[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const a of list) {
        if (!a.mimeType.startsWith('image/') || !a.dataUrl?.startsWith('data:image/')) continue;
        const small = await shrinkImage(a.dataUrl);
        if (small) out.set(a.id, small);
    }
    return out;
}

/** The tree with one person's attachments swapped for their reduced copies (the tree itself untouched). */
function withShrunkAttachments(data: StromData, personId: PersonId, shrunk: ReadonlyMap<string, string>): StromData {
    const own = personMedia(data, personId);
    if (!own.length || !shrunk.size) return data;
    const media = { ...(data.media ?? {}) };
    for (const a of own) {
        const small = shrunk.get(a.id);
        if (small) media[a.id] = { ...a, dataUrl: small, mimeType: 'image/jpeg', sizeBytes: Math.round(small.length * 0.75) };
    }
    return { ...data, media };
}

/** One page of the window: the person, where it was scrolled, what was open, the switches and the selected place. */
interface PageEntry {
    personId: PersonId;
    scrollTop: number;
    open: Set<string>;
    toggles: { history: boolean; childEvents: boolean; kidPlaces: boolean };
    /** The place selected in the places map (placeKey). */
    place: string | null;
    /** A page of the family pages instead of a person (spec 026 §0.8): personId is then ''. */
    set?: SetRef;
}

interface PageState {
    /** The person the window was opened for (focus returns to that card). */
    origin: PersonId;
    current: PageEntry;
    /** The pages before the current one ("‹ Name" goes back). */
    back: PageEntry[];
    /** The window's protection of the living (spec 151 §5, §6): set when it opens, kept while it is parked. */
    privacy?: WindowPrivacy;
}

/**
 * The protection of the living the window shows and prints (spec 151 §5, §6, B3): the person pages' from the
 * remembered choice of saving a person page, the family pages' from the tree's book and pages, else the Settings'
 * default; a change in the window's bar is the window's alone. The origin is gone once it was changed here.
 */
interface WindowPrivacy {
    person: PrivacyMode;
    personOrigin: PrivacyOrigin;
    pages: PrivacyMode;
    pagesOrigin: PrivacyOrigin;
}

/** Living people of the page shown (judged before protection): 0 → no choice in the bar, print asks nothing. */
let windowLiving = 0;

let state: PageState | null = null;
/** Stops the contents following the scroll (the window's current page). */
let tocCleanup: (() => void) | null = null;
/** A section picked in the contents stays marked while the page scrolls to it. */
let tocPick: ((id: string) => void) | null = null;
let editObserver: MutationObserver | null = null;
let rerenderQueued = false;
/** The fold (data-pp-toggle) whose head gets the focus once the page is drawn again. */
let focusToggle: string | null = null;
let userChangeHandler: (() => void) | null = null;
/** Images of the tree that came, or whose state changed, while the window is open (spec 116 §5). */
let imagesHandler: (() => void) | null = null;
/** The count of images that did not come, as last drawn: a change redraws the waiting places. */
let imagesFailedShown = -1;
let imagesArrivedSince = false;
/** Some came: the state event that follows each batch redraws (imagesHandler). */
function imagesArrived(): void {
    imagesArrivedSince = true;
    imagesHandler?.();
}
/** Keeps the header's Share/Save button right when the window changes size (a resized browser, a turned device). */
let resizeHandler: (() => void) | null = null;
/** Redraws the life chart for the column's width (the current page's). */
let chartObserver: ResizeObserver | null = null;
/** The last measured width of the life chart (the next page starts with it). */
let chartWidth = 0;
/** The Ancestors fan's zoom (spec 029 §8.5), the current page's. */
let fanZoom: FanZoom | null = null;
/** The open menu of a sector of the page's fan (spec 158), and until when a press that closed it is no tap. */
let fanMenu: FanContextMenu | null = null;
let fanMenuIgnoreTapUntil = 0;

function closePersonPageFanMenu(): void {
    fanMenu?.close();
    fanMenu = null;
}
/** The current page's places map points (the place clicked in the text, Open in map). */
let pagePlaces: readonly PlacePoint[] = [];
/** How long a timeline row stays highlighted after a jump from the chart or the places list (ms). */
const OSA_FLASH_MS = 1300;

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function freshEntry(personId: PersonId): PageEntry {
    return { personId, scrollTop: 0, open: new Set(), toggles: { history: true, childEvents: true, kidPlaces: true }, place: null };
}

function cloneEntry(e: PageEntry): PageEntry {
    return { personId: e.personId, scrollTop: e.scrollTop, open: new Set(e.open), toggles: { ...e.toggles }, place: e.place, ...(e.set ? { set: e.set } : {}) };
}

function setEntry(ref: SetRef): PageEntry {
    return { ...freshEntry('' as PersonId), set: ref };
}

/** "‹ Name": the person's name or the set page's title. */
function entryLabel(e: PageEntry): string {
    return e.set ? e.set.title : nameOf(e.personId);
}

function reducedMotion(): boolean {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function nameOf(personId: PersonId): string {
    const p = DataManager.getPerson(personId);
    return p ? shownName(p) : '?';
}

/** The page's content CSS, once into the app document (index.html carries only the window chrome); the person detail's header too. */
export function ensurePageCss(): void {
    if (document.getElementById(CSS_ID)) return;
    const style = document.createElement('style');
    style.id = CSS_ID;
    style.textContent = PERSON_PAGE_CSS + PERSON_PAGE_WAIT_CSS;
    document.head.appendChild(style);
}

/** Web Share with a file (phones, tablets): Share…; without it only Save (§6.1). */
function canShareFiles(): boolean {
    try {
        const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
        return typeof nav.share === 'function' && !!nav.canShare?.({ files: [new File([''], 'x.html', { type: 'text/html' })] });
    } catch {
        return false;
    }
}

function phoneBar(): boolean {
    return typeof window.matchMedia === 'function' && window.matchMedia(MQ_PHONE_BAR).matches;
}

/** Desktop: only "Save as HTML"; a phone always has the header button (Share or Save), a tablet with Web Share only. */
function syncShareButton(): void {
    const share = overlayEl()?.querySelector<HTMLButtonElement>('.pp-share');
    if (!share) return;
    const shareOk = canShareFiles();
    share.hidden = isDesktop() || (!phoneBar() && !(isTablet() && shareOk));
    share.textContent = shareOk ? strings.personPage.share : strings.personPage.saveShort;
}

/** What runs when the window closes (the Timeline's detail brings its axis back, spec 128 §3); one window's only. */
let onPageClosed: (() => void) | null = null;

/** What the window shows: whose page and under what protection. */
let drawn: { entry: PageEntry; mode: PrivacyMode } | null = null;

/** The large tree read for the page `entry` (readPersonPage): `again`: drawn again was asked meanwhile, `last`: now at once. */
interface PageReading { entry: PageEntry; again: boolean; last: boolean; timer: ReturnType<typeof setTimeout>; prog?: BusyProg; ended: Promise<void>; end: () => void }
let pageReading: PageReading | null = null;
function endPageReading(): void {
    if (!pageReading) return;
    clearTimeout(pageReading.timer);
    pageReading.prog?.el.remove();
    pageReading.end();
    pageReading = null;
    overlayEl()?.querySelector('.pp-body')?.removeAttribute('aria-busy');
}

function overlayEl(): HTMLElement | null {
    return document.getElementById(PERSON_PAGE_ID);
}

function bodyEl(): HTMLElement | null {
    return overlayEl()?.querySelector<HTMLElement>('.pp-body') ?? null;
}

export const personPageMethods = uiModule({
    /** Open the person page of `personId` (the menu header, the bottom sheet's button). */
    showPersonPage(personId: PersonId, opts: { onClose?: () => void } = {}): void {
        if (!DataManager.getPerson(personId)) return;
        this.openPersonPageState({ origin: personId, current: freshEntry(personId), back: [] });
        // Set after the window opened: closing the one before it does not run it.
        onPageClosed = opts.onClose ?? null;
    },

    /** Is the person page window open? */
    isPersonPageOpen(): boolean {
        return !!overlayEl();
    },

    /** Open (or reopen, after a place on the map) the window in a given state. */
    openPersonPageState(s: PageState): void {
        this.closePersonPage({ focus: false });
        ensurePageCss();
        state = { origin: s.origin, current: cloneEntry(s.current), back: s.back.map(cloneEntry), privacy: s.privacy ? { ...s.privacy } : this.windowPrivacyPreset() };
        windowLiving = 0;
        this.setWindowPagesMode(state.privacy!.pages);
        const P = strings.personPage;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active modal-overlay--page';
        overlay.id = PERSON_PAGE_ID;
        overlay.innerHTML = `
            <div class="modal modal--page person-page" role="dialog" aria-modal="true" aria-labelledby="pp-title" data-skeleton="skip">
                <header class="pp-head">
                    <button type="button" class="pp-back" hidden><span class="pp-back-arrow" aria-hidden="true">‹</span><span class="pp-back-name"></span></button>
                    <div class="pp-titles"><h2 id="pp-title">${esc(P.title)}</h2><span class="pp-sub"></span></div>
                    <span class="pp-mtitle" aria-hidden="true"><span class="pp-mname"></span><span class="pp-myears"></span></span>
                    <button type="button" class="pp-hbtn pp-print">${esc(P.print)}</button>
                    <button type="button" class="pp-hbtn pp-save">${esc(P.save)}</button>
                    <button type="button" class="pp-hbtn pp-share" hidden></button>
                    <button type="button" class="pp-hbtn pp-book" hidden>${esc(strings.familyPages.winBook)}</button>
                    <button type="button" class="pp-hbtn pp-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(P.moreActions)}">⋯</button>
                    <button type="button" class="pp-close" aria-label="${esc(P.close)}">&times;</button>
                </header>
                <div class="pp-menu" role="menu" aria-label="${esc(P.moreActions)}" hidden></div>
                <div class="pp-body" tabindex="-1"></div>
            </div>`;
        document.body.appendChild(overlay);
        this.dialogStack = this.dialogStack.filter(d => d !== PERSON_PAGE_ID);
        this.pushDialog(PERSON_PAGE_ID);

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) { this.closePersonPage(); return; }
            this.onPersonPageClick(e);
        });
        overlay.addEventListener('keydown', (e) => this.onPersonPageKey(e));
        // An edit saved from "Edit person" (or anything else changing the tree or its history) redraws the page in place.
        userChangeHandler = () => {
            if (rerenderQueued) return;
            rerenderQueued = true;
            requestAnimationFrame(() => {
                rerenderQueued = false;
                if (!overlayEl()) return;
                this.snapshotPersonPage();
                this.renderPersonPage();
            });
        };
        window.addEventListener('strom:user-change', userChangeHandler);
        // An image the page waits for came, or did not: the page is drawn again (spec 116 §5).
        // The portrait that did not come carries no data-img-state (its square is calm), only its own class.
        const redraw = userChangeHandler;
        imagesHandler = () => {
            if (!bodyEl()?.querySelector(`[data-img-state], .pp-img-wait, .sp-img-wait, .pp-portrait--wait, [${POOL_REF_ATTR}^="s:"]`)) return;
            const failed = imageLoads.snapshot().failed;
            if (failed === imagesFailedShown && !imagesArrivedSince) return;
            imagesArrivedSince = false;
            redraw();
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, imagesArrived);
        window.addEventListener(IMAGES_STATE_EVENT, imagesHandler);
        // The history layer read (or changed) after the window opened: its rows come in place.
        window.addEventListener(HISTORY_CHANGED_EVENT, userChangeHandler);
        // View mode turned on or off (spec 153 §3): the page drawn again, with or without its edits.
        window.addEventListener(BROWSE_CHANGED_EVENT, userChangeHandler);
        resizeHandler = () => syncShareButton();
        window.addEventListener('resize', resizeHandler);
        // The person editor closed over the page: back to reading.
        const pm = document.getElementById('person-modal');
        if (pm && typeof MutationObserver !== 'undefined') {
            editObserver = new MutationObserver(() => {
                if (!pm.classList.contains('active') && overlayEl() && !document.querySelector('.modal-overlay.active:not(.modal-overlay--page)')) {
                    bodyEl()?.focus({ preventScroll: true });
                }
            });
            editObserver.observe(pm, { attributes: true, attributeFilter: ['class'] });
        }
        this.renderPersonPage();
        bodyEl()?.focus({ preventScroll: true });
    },

    /** Close the whole window (Esc, ×, outside); focus back to the card it was opened from. */
    closePersonPage(opts: { focus?: boolean } = {}): void {
        const overlay = overlayEl();
        closePrivacyPopover();
        this.closePersonPageExport();
        this.closePortraitPicker(false, 'page');
        tocCleanup?.();
        tocCleanup = null;
        editObserver?.disconnect();
        editObserver = null;
        chartObserver?.disconnect();
        chartObserver = null;
        fanZoom?.destroy();
        fanZoom = null;
        closePersonPageFanMenu();
        pagePlaces = [];
        if (userChangeHandler) {
            window.removeEventListener('strom:user-change', userChangeHandler);
            window.removeEventListener(HISTORY_CHANGED_EVENT, userChangeHandler);
            window.removeEventListener(BROWSE_CHANGED_EVENT, userChangeHandler);
        }
        userChangeHandler = null;
        window.removeEventListener(IMAGES_ARRIVED_EVENT, imagesArrived);
        if (imagesHandler) window.removeEventListener(IMAGES_STATE_EVENT, imagesHandler);
        imagesHandler = null;
        imagesFailedShown = -1;
        metaAsked.clear();
        pdfPageCounts.clear();
        pdfReading.clear();
        forgetFamilyPageImages();
        if (resizeHandler) window.removeEventListener('resize', resizeHandler);
        resizeHandler = null;
        this.dialogStack = this.dialogStack.filter(d => d !== PERSON_PAGE_ID);
        const closed = onPageClosed;
        onPageClosed = null;
        endPageReading();
        drawn = null;
        if (!overlay) { state = null; return; }
        overlay.remove();
        const origin = state?.origin;
        state = null;
        closed?.();
        if (opts.focus !== false && origin) {
            ensureCard(origin);
            document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${CSS.escape(origin)}"]`)?.focus({ preventScroll: true });
        }
    },

    /**
     * A large tree is protected for its pages in parts first, the window open and answering meanwhile (what it shows
     * stays; a page of someone else is empty): "Loading…" after a second. Closing it ends the work.
     */
    readPersonPage(overlay: HTMLElement, entry: PageEntry, asked: PagesAsked): void {
        endPageReading();
        const scroller = overlay.querySelector('.pp-body') as HTMLElement;
        // Of another person, or protected otherwise: nothing of it stays to be read or printed.
        if (drawn?.entry !== entry || drawn.mode !== asked.mode) { scroller.innerHTML = ''; drawn = null; }
        scroller.setAttribute('aria-busy', 'true');
        let end = (): void => { /* set below */ };
        const ended = new Promise<void>(resolve => { end = resolve; });
        const mine: PageReading = pageReading = {
            entry, last: false, again: false, ended, end,
            timer: setTimeout(() => { mine.prog = busyProg(scroller, scroller.firstElementChild); mine.prog.set(strings.busy.generic); }, 1000),
        };
        const wanted = (): boolean => pageReading === mine && overlayEl() === overlay && state?.current === entry;
        const draw = (): void => {
            this.snapshotPersonPage();
            this.renderPersonPage();
        };
        void (async () => {
            for (let tries = 0; wanted(); tries++) {
                // A tree changing again and again (its images coming) is not waited out: then it is read at once.
                if (tries === 2) { mine.last = true; draw(); return; }
                mine.again = false;
                const now = tries === 0 ? asked : { ...asked, view: imageLoads.view(DataManager.getData()), viewMark: imageLoads.viewMark(), mode: state?.privacy?.person ?? 'full', lang: getCurrentLanguage(), now: new Date() };
                if (await readPersonPages(now, wanted)) { if (wanted()) draw(); if (!mine.again) return; }
            }
        })();
    },

    /** Draw the current page (a new page, back, a redraw after an edit) with its scroll, folds and switches. */
    renderPersonPage(): void {
        const overlay = overlayEl();
        if (!overlay || !state) return;
        const entry = state.current;
        const P = strings.personPage;
        const prevEntry = state.back[state.back.length - 1];
        const backBtn = overlay.querySelector('.pp-back') as HTMLButtonElement;
        backBtn.hidden = !prevEntry;
        if (prevEntry) {
            const prevName = entryLabel(prevEntry);
            (backBtn.querySelector('.pp-back-name') as HTMLElement).textContent = prevName;
            backBtn.setAttribute('aria-label', P.back(prevName));
            backBtn.title = P.back(prevName);
        }
        (overlay.querySelector('.pp-book') as HTMLElement).hidden = !entry.set;
        // A set's page keeps its actions in the header; ⋯ only on a phone (index.html: .pp-is-set).
        overlay.classList.toggle('pp-is-set', !!entry.set);
        (overlay.querySelector('.pp-save') as HTMLElement).textContent = entry.set ? strings.familyPages.winSave : P.save;
        if (entry.set) {
            // A page of the family pages: the person page's own watchers stop, the set draws the body.
            tocCleanup?.();
            tocCleanup = null;
            chartObserver?.disconnect();
            chartObserver = null;
            fanZoom?.destroy();
            fanZoom = null;
            pagePlaces = [];
            syncShareButton();
            this.closePersonPageMenu(false);
            this.renderFamilyPagesEntry(overlay, entry.set, entry.scrollTop, state.privacy?.pages ?? 'full');
            return;
        }
        if (!DataManager.getPerson(entry.personId)) { this.closePersonPage(); return; }
        // The page shows the person's pooled images by reference (the hydrator puts them in when on screen);
        // their catalog entries (type, size) are made first where missing; meanwhile the page stays as it is.
        const redraw = (): void => {
            if (!overlayEl() || state?.current !== entry) return;
            this.snapshotPersonPage();
            this.renderPersonPage();
        };
        const noMeta = [...personPageImageIds(DataManager.getData(), entry.personId)].filter(id => !imageMetaOf(id) && !metaAsked.has(id));
        if (noMeta.length) {
            for (const id of noMeta) metaAsked.add(id);
            void ensureImageMeta(noMeta).catch(() => undefined).then(redraw);
            return;
        }
        // The images still on their way are the page's too: their places wait for them (spec 116 §5).
        const asked = {
            mode: state.privacy?.person ?? 'full' as const, lang: getCurrentLanguage(), now: new Date(),
            view: imageLoads.view(DataManager.getData()), viewMark: imageLoads.viewMark(),
        };
        if (!personPagesHeld(asked) && !(pageReading?.entry === entry && pageReading.last)) {
            if (pageReading?.entry === entry) pageReading.again = true;
            else this.readPersonPage(overlay, entry, asked);
            return;
        }
        endPageReading();
        const h2 = overlay.querySelector('#pp-title') as HTMLElement;
        h2.textContent = P.title;
        h2.removeAttribute('title');
        const lang = getCurrentLanguage();
        // The families with a page of their own get a card leading to it (spec 026 §2.4).
        const data = DataManager.getData();
        const familyPages = windowFamilyPages(data, lineagesOf(data), entry.personId);
        if (familyPages.size) ensureFamilyPagesAppCss();
        const opts = this.personPageOptions(entry.personId, {
            mode: 'app', links: 'app', toggles: entry.toggles, open: entry.open, selectedPlace: entry.place,
            // The window's protection of the living (spec 151 §6): what is seen is what is printed.
            privacy: state.privacy?.person ?? 'full',
            ...(chartWidth ? { chartWidth } : {}),
            ...(familyPages.size ? { familyPages } : {}),
            imageWait: pageImageWait,
            pdfPages: (ref: string) => pooledPdfPages(ref, redraw),
            // Photos at a person without a portrait: the initials and "Portrait from a photo…" open the picker (spec 107 §2).
            portraitPick: this.personPagePortraitPick(entry.personId),
            // The houses with a story (spec 145 T4): the page draws again when one is read.
            houseStory: (id) => this.houseHasStory(id, redraw),
            // Each fact's mark (spec 167 §2): the person card's setting rules the dialog and the window alike; the key for print.
            ...(reliabilityMarksOn() ? { marks: { options: this.outputMarkOptionsNow(), mode: 'app' as const, legend: true } } : {}),
        });
        imagesFailedShown = imageLoads.snapshot().failed;
        const view = asked.view, ctx = this.personPageContext(entry.personId);
        const page = preparePersonPageData(view, opts, { ...ctx, protected: treeForPersonPages(asked) });
        this.syncWindowPrivacy(page.living.size);
        const body = withRemoteThumbs(buildPersonPageBody(page, opts));
        pagePlaces = page.places;
        // The contents start with the header's details (the top of the page), counted apart from the four sections.
        const tocItems = personPageTocItems(body, lang);
        const toc = tocItems.length
            ? `<nav class="pp-toc" aria-label="${esc(P.toc)}"><div class="pp-toc-h">${esc(P.toc)}</div><ol>`
                + tocItems.map(s => `<li><a class="pp-toc-link sel-tab" data-sel-dir="side" href="#${esc(s.id)}" data-pp-toc="${esc(s.id)}"><span class="sel-l" data-label="${esc(s.label)}">${esc(s.label)}</span></a></li>`).join('')
                + '</ol></nav>'
            : '';

        // Header: the person, the way back, the actions this device offers.
        const name = nameOf(entry.personId);
        const sub = personSubtitle(entry.personId);
        (overlay.querySelector('.pp-sub') as HTMLElement).textContent = sub;
        (overlay.querySelector('.pp-mname') as HTMLElement).textContent = name;
        const years = sub.slice(name.length);
        (overlay.querySelector('.pp-myears') as HTMLElement).textContent = years;
        syncShareButton();
        this.closePersonPageMenu(false);

        const scroller = overlay.querySelector('.pp-body') as HTMLElement;
        // The head of a fold keeps the focus over the drawing, and the one asked for gets it.
        const focused = document.activeElement;
        const toggle = focusToggle ?? (focused && scroller.contains(focused) ? (focused as HTMLElement).dataset.ppToggle : undefined);
        focusToggle = null;
        scroller.innerHTML = `<div class="pp-layout">${toc}${body}</div>`;
        const taken = document.activeElement;
        if (toggle && (!taken || taken === document.body || taken === overlay)) {
            scroller.querySelector<HTMLElement>(`[data-pp-toggle="${CSS.escape(toggle)}"]`)?.focus({ preventScroll: true });
        }
        drawn = { entry, mode: asked.mode };
        // The showcase (spec 143 K4.1, spec 185 §8): "Answer" seen greyed, a click says why.
        if (inShowcase()) for (const b of scroller.querySelectorAll<HTMLElement>('[data-pp-action="research:answer"]')) markShowcaseOff(b, 'none');
        // The pooled images of the page (data-pool-ref) are put in while on screen.
        if (body.includes(POOL_REF_ATTR)) startImageHydrator(document);
        sharpenPortrait(scroller);
        scroller.scrollTop = entry.scrollTop;
        // The places map's labels fitted to its box (mapa-obci-shluky §2), its panel for the selection kept.
        wirePlacesMaps(scroller, fitMapLabels);
        if (state?.current.place && scroller.querySelector('.pp-map-pick')) selectMapPlace(scroller, state.current.place);
        this.watchPersonPageToc();
        this.watchPersonPageChart(personPageChartInput(page, opts.now), lang);
        this.watchPersonPageFan(page, opts);
    },

    /**
     * The Ancestors fan (spec 029 §8.4–§8.5): the zoom in page mode (the wheel
     * only with Ctrl/⌘, else the hint; one finger scrolls the page until the
     * fan is zoomed in), labels fitted again for each scale, and a click or a
     * tap on an ancestor opens their menu (spec 158), whose item opens their
     * page in this window (Back returns).
     */
    watchPersonPageFan(page: PersonPageData, opts: PersonPageOptions): void {
        fanZoom?.destroy();
        fanZoom = null;
        closePersonPageFanMenu();
        const surface = bodyEl()?.querySelector<HTMLElement>('.pp-anc-fan[data-fan-zoom]');
        const model = surface ? personPageFanModel(page, opts) : null;
        if (!surface || !model) return;
        const hint = surface.querySelector<HTMLElement>('[data-fan-zoom-hint]');
        if (hint?.dataset.mac && fanZoomModifier() === '⌘') hint.textContent = hint.dataset.mac;
        const reserveEl = surface.querySelector<HTMLElement>('[data-fan-zoom-reserve]');
        const zoom = new FanZoom({
            surface, mode: 'page', bounds: model.bounds, controls: surface,
            namePpu: fanNameZoomPpu(model.sectors, fanScreenSizes(isMobile()).min),
            reserve: reserveEl ? { el: reserveEl, floor: Number(reserveEl.dataset.fanZoomReserve) || 0 } : null,
            // A click, a tap, a long press or a right click (spec 158): the sector's menu, its first item their page.
            onTap: (target, point) => {
                if (performance.now() < fanMenuIgnoreTapUntil) return;
                this.personPageFanMenu(page, surface, target, point, coarsePointer() || isMobile() ? 'sheet' : 'context');
            },
            onLongPress: (target, point) => this.personPageFanMenu(page, surface, target, point, 'sheet'),
            onContextMenu: (target, point, e) => this.personPageFanMenu(page, surface, target, point, 'context', { x: e.clientX, y: e.clientY }),
            onHint: (visible) => { if (hint) hint.hidden = !visible; },
            onViewChange: () => redraw(),
        });
        fanZoom = zoom;
        const redraw = (): void => {
            if (fanZoom !== zoom) return;
            const svg = surface.querySelector('svg.fan-svg');
            const { W, H } = zoom.size();
            if (!svg || !W || !H) return;
            const vb = zoom.viewBox();
            const tpl = document.createElement('template');
            tpl.innerHTML = personPageFanSvg(page, opts, { ppu: vb.ppu, viewport: vb, phone: isMobile() });
            const next = tpl.content.firstElementChild;
            if (next) svg.replaceWith(next);
            zoom.applyNow();
        };
        redraw();
    },

    /**
     * The menu of a sector of the page's fan (spec 158): who it is (the
     * relation to the page's person, the years, the number) and their page.
     * The centre is the page itself: nothing. A living person the page
     * protects keeps the fan's own label, without years.
     */
    personPageFanMenu(page: PersonPageData, surface: HTMLElement, target: Element | null, point: { x: number; y: number }, style: 'sheet' | 'context', client?: { x: number; y: number }): void {
        const sector = target?.closest?.<SVGElement>('[data-fan-person]');
        const pid = sector?.dataset.fanPerson as PersonId | undefined;
        if (!sector || !pid || pid === page.personId || !['anc', 'desc', 'partner'].includes(sector.dataset.fanKind ?? '')) return;
        const tree = page.ancestors?.tree;
        const person = tree?.persons[pid];
        if (!tree || !person) return;
        closePersonPageFanMenu();
        const S = strings.fan;
        const hidden = page.privacy !== 'full' && page.living.has(pid);
        const num = Number(sector.dataset.fanAhnentafel) || null;
        const rel = findRelationship(tree, page.personId, pid)?.term[getCurrentLanguage()] ?? '';
        const title = hidden ? S.living : shownNameFull(person);
        const sub = [rel, hidden ? '' : fanYears(person), num ? S.number(num) : ''].filter(Boolean).join(' · ');
        const go = () => this.navigatePersonPage(pid);
        if (style === 'sheet') {
            this.presentMenuSheet(title, [
                { rows: [{ label: S.personPage, run: go, id: 'fan-menu-page' }] },
                { divider: true, rows: [{ label: S.menuCancel, run: () => { /* closes */ }, id: 'fan-menu-cancel' }] },
            ], { subtitle: sub, overlayClass: 'fan-menu-sheet' });
            return;
        }
        const r = surface.getBoundingClientRect();
        const at = client ?? { x: r.left + point.x, y: r.top + point.y };
        fanMenu = openFanContextMenu({ title, sub, items: [{ id: 'page', label: S.personPage }] }, at, {
            esc,
            run: () => { closePersonPageFanMenu(); go(); },
            dismiss: (refocus, outside) => {
                if (outside && surface.contains(outside)) fanMenuIgnoreTapUntil = performance.now() + 700;
                closePersonPageFanMenu();
                if (refocus) (sector.closest<SVGElement>('[tabindex]') ?? surface).focus({ preventScroll: true });
            },
        });
    },

    /** The life chart follows the column's width (§2.2): one set of labels for the width it has. */
    watchPersonPageChart(input: ReturnType<typeof personPageChartInput>, lang: ReturnType<typeof getCurrentLanguage>): void {
        chartObserver?.disconnect();
        chartObserver = null;
        const host = bodyEl()?.querySelector<HTMLElement>('.pp-chart-host');
        if (!host || !input || typeof ResizeObserver === 'undefined') return;
        let drawn = chartWidth;
        chartObserver = new ResizeObserver(() => {
            const w = Math.round(host.clientWidth);
            if (w <= 0 || Math.abs(w - drawn) < 2) return;
            drawn = w;
            chartWidth = w;
            host.innerHTML = lifeChartHtml(input, { lang, mode: 'app', width: w });
        });
        chartObserver.observe(host);
    },

    /**
     * A chip of the places map's kinds (spec 031 P2): the main map's setting
     * switched, the page drawn again where it was (the map's frame changes);
     * the last kind on stays (its title says why).
     */
    togglePersonPageMapKind(kind: string | undefined): void {
        if (!isMapKind(kind)) return;
        const on = new Set(SettingsManager.getMapKinds());
        if (on.has(kind)) {
            if (on.size === 1) return;
            on.delete(kind);
        } else on.add(kind);
        SettingsManager.setMapKinds([...on]);
        // The main map behind the window follows its setting.
        this.refreshMapContent();
        this.snapshotPersonPage();
        this.renderPersonPage();
        overlayEl()?.querySelector<HTMLElement>(`[data-pp-kind="${kind}"]`)?.focus({ preventScroll: true });
    },

    /**
     * The fan's switch (1. 12. 2026): the shape or colours chosen are kept for
     * person pages on this device, the page drawn again where it was.
     */
    switchPersonPageFan(seg: HTMLElement): void {
        const shape = seg.dataset.ppFanShape;
        const color = seg.dataset.ppFanColor;
        if (shape === 'half' || shape === 'two') SettingsManager.setPersonPageFan({ shape });
        else if (color === 'rod' || color === 'gender' || color === 'line') SettingsManager.setPersonPageFan({ color });
        else return;
        const sel = shape ? `[data-pp-fan-shape="${shape}"]` : `[data-pp-fan-color="${color}"]`;
        this.snapshotPersonPage();
        this.renderPersonPage();
        overlayEl()?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
    },

    /** The options of the window's page (mode 'app') or the file's (mode 'file'). */
    personPageOptions(personId: PersonId, over: Partial<PersonPageOptions>): PersonPageOptions {
        const opts: PersonPageOptions = {
            personId,
            lang: getCurrentLanguage(),
            mode: 'app',
            links: 'app',
            groups: { ...PERSON_PAGE_ALL_GROUPS },
            privacy: 'full',
            toggles: { history: true, childEvents: true },
            research: this.activeResearchId() !== null,
            now: new Date(),
            // The main map's kinds of places (a device setting): the window's chips and the file's start.
            mapKinds: SettingsManager.getMapKinds(),
            // The fan's shape and colours (a device setting): the window's, the file's and print's.
            fan: SettingsManager.getPersonPageFan(),
            // A fact's main citation ★ (spec 166 B-N5) where the tree keeps one (spec 095 R6): the window, the file, print.
            citationMain: citationMainShown(),
            // A conflict of the sources the app decides here (spec 177 §1): "Decide" opens its card.
            claimsDecidable: (conflictId: string) => {
                const person = DataManager.getPerson(personId);
                const c = person?.research?.conflicts?.find(k => k.id === conflictId);
                const mode = this.researchClaimsDecideMode();
                return !!c && c.status === 'open' && (mode === 'here' || mode === 'pair' || mode === 'device') && this.researchClaimsDecidable(c, person);
            },
            // Whom a source came from (spec 201 U9): the page's own data never has it.
            handedNames: (row) => {
                const data = DataManager.getData();
                const source = data.sources?.[row.source.id];
                return source ? handedNamesOf(data, source, row.cites) : [];
            },
            // Settled in the research since (decided, or what was deleted came back): no longer open here either.
            conflictSettled: (conflictId: string) => {
                const treeId = DataManager.getCurrentTreeId();
                return !!treeId && !!this.researchSettledConflicts(treeId)?.has(conflictId);
            },
            // A decided conflict whose decision differs from the person's fact (spec 196 K1.2 §6): "Correct the fact".
            fixOffer: (conflictId: string) => {
                const c = DataManager.getPerson(personId)?.research?.conflicts?.find(k => k.id === conflictId);
                const offer = c ? this.researchConflictFixOffer(personId, c) : null;
                // The dialog says how it is corrected (the bridge, the terminal, elsewhere, greyed in the showcase).
                return offer ? { to: offer.to, now: offer.now } : null;
            },
            ...over,
        };
        if (opts.mode !== 'app') {
            delete opts.claimsDecidable;
            delete opts.handedNames;
            delete opts.conflictSettled;
            delete opts.fixOffer;
        }
        // The window's link to the ancestors' path on the map (a saved page has none).
        if (opts.mode === 'app' && opts.mapPath === undefined) {
            const path = this.personPageMapPath(personId);
            if (path) opts.mapPath = path;
        }
        return opts;
    },

    /** The ancestors' path of a person on the map: 'on', 'off' (ancestors, none on the map yet), null (no ancestor). */
    personPageMapPath(personId: PersonId): 'on' | 'off' | null {
        const person = DataManager.getPerson(personId);
        if (!person || person.isPlaceholder) return null;
        const model = this.mapPathModelOf(personId);
        if (model.onMapCount > 0) return 'on';
        return model.ancestors.length > 0 ? 'off' : null;
    },

    /** What the page reads from the app around the data: history layer, waiting tasks, last change, read-only. */
    personPageContext(personId: PersonId): PersonPageContext {
        const ctx: PersonPageContext = { readOnly: DataManager.isReadOnly() };
        // View mode (spec 153 §3): reading only, without the research's and the checks' calls to act.
        if (DataManager.isBrowse()) ctx.browse = true;
        // The same condition as "Edit" in ⋯ (personPageMenuHtml).
        if (!DataManager.isReadOnly() && !DataManager.isPersonLocked(personId)) ctx.canEdit = true;
        const history = this.personPageHistory(personId);
        if (history) ctx.history = history;
        const ref = researchPersonRef(DataManager.getPerson(personId)?.refn);
        if (ref) {
            // Each with "Answer" where the app answers it through the bridge (spec 185 §1).
            const waiting = (this.researchWaiting()?.items ?? [])
                .filter(w => waitingNames(w, ref) && w.kind !== 'story' && w.kind !== 'permission' && !!w.what)
                .map(w => ({ id: w.id, what: w.what, answer: !!this.waitingAnswerInApp(w.id) }));
            if (waiting.length) ctx.waiting = waiting;
            // Answered, waiting in the queue for the agent (spec 185 §4): "Edit answer" · "Take back" where they can go.
            const rs = researchSession();
            const editable = queueAnswerEditable(rs);
            const answered = (rs?.queue ?? [])
                .filter(q => q.answered && q.person === ref && !queueAnswerTaken(rs!, q.id))
                .map(q => ({
                    id: q.id, what: q.text, text: ownAnswerText(rs!.treeId, q.id, q.answered!) ?? q.answered!.text,
                    edit: editable, undo: editable && q.answered!.undo === true,
                }));
            if (answered.length) ctx.answered = answered;
            // "Awaiting action · N ›" (spec 150 K2.3): while the research is followed here, or while its bridge answers
            // without following (1211): its overview opens for the research viewed then (openWaitingScope, 1209).
            const live = this.researchWaiting();
            const researchId = this.activeResearchId();
            const opens = !!live?.live || (!!researchId && this.researchBridgeFresh(researchId));
            const n = live && opens ? scopedWaiting(live.items, { kind: 'person', ref, name: '' }).length : 0;
            if (n > 0) ctx.waitingOpen = n;
        }
        const treeId = DataManager.getCurrentTreeId();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId) : null;
        // The person's check (spec 184 §4): a new one with a research outside view mode; its newest report
        // anywhere it is kept (view mode of the app reads it too, an exported page does not).
        if (treeId && !(DataManager.isViewMode() && !DataManager.isBrowse())) {
            const canCheck = !!meta?.research && !DataManager.isViewMode() && !DataManager.isBrowse();
            const last = newestScopeReport(DataManager.getData().healthReports, { kind: 'person', id: personId });
            if (last || canCheck) {
                const row: PersonHealthRow = { reportId: last?.id ?? null, canCheck };
                if (last) {
                    row.day = healthDay(last.at, getCurrentLanguage());
                    row.steps = last.steps.length;
                    if (activeAi(last)) {
                        row.ai = last.aiState === 'queued' ? 'queued' : 'running';
                        // The research's state of that very run, when its bridge answers.
                        const live = healthBridgeOf(treeId)?.health;
                        const run = live?.last && live.last.id === last.aiRun ? live.last : undefined;
                        if (run?.state === 'queued' || run?.state === 'running') row.ai = run.state;
                        if (row.ai === 'queued') row.ahead = run ? live?.before ?? null : null;
                        else if (run) { row.done = run.done ?? 0; row.total = run.total ?? run.ai.length; }
                    } else if (hasUnreadAi(last)) {
                        row.ai = 'new';
                        row.aiNew = last.aiNew ?? 0;
                    }
                }
                ctx.health = row;
            }
        }
        const changedAt = meta?.changedAt ?? meta?.lastModifiedAt;
        if (changedAt) ctx.changedAt = changedAt;
        return ctx;
    },

    /** The table of contents marks the section being read; at the end of the page the last one (personPageTocCurrent). */
    watchPersonPageToc(): void {
        tocCleanup?.();
        tocCleanup = null;
        tocPick = null;
        const scroller = bodyEl();
        const links = [...(scroller?.querySelectorAll<HTMLAnchorElement>('.pp-toc-link') ?? [])];
        if (!scroller || links.length === 0) return;
        const mark = (id: string): void => {
            for (const a of links) {
                if (a.dataset.ppToc === id) a.setAttribute('aria-current', 'true');
                else a.removeAttribute('aria-current');
            }
        };
        const update = (): void => {
            const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
            const sections = links.flatMap(a => {
                const sec = scroller.querySelector<HTMLElement>(`#${CSS.escape(a.dataset.ppToc ?? '')}`);
                return sec ? [{ id: sec.id, top: sec.getBoundingClientRect().top - base }] : [];
            });
            const id = personPageTocCurrent(sections, scroller);
            if (id) mark(id);
        };
        // A pick holds until the scroll it started has settled.
        let picked = false;
        let settle = 0;
        const holdPick = (): void => {
            window.clearTimeout(settle);
            settle = window.setTimeout(() => { picked = false; }, 180);
        };
        let frame = 0;
        const onScroll = (): void => {
            if (picked) { holdPick(); return; }
            if (!frame) frame = requestAnimationFrame(() => { frame = 0; update(); });
        };
        tocPick = (id: string): void => { picked = true; mark(id); holdPick(); };
        scroller.addEventListener('scroll', onScroll, { passive: true });
        tocCleanup = () => {
            scroller.removeEventListener('scroll', onScroll);
            cancelAnimationFrame(frame);
            window.clearTimeout(settle);
            tocPick = null;
        };
        update();
    },

    /** Where the page is now, kept in its entry (scroll; folds and switches are kept as they change). */
    /** The protection a new window starts with (spec 151 §5, §6). */
    windowPrivacyPreset(): WindowPrivacy {
        const treeId = DataManager.getCurrentTreeId();
        const person = defaultOutputPrivacy('personPage', treeId);
        const pages = this.windowPagesPrivacyPreset();
        return {
            person: person.mode, personOrigin: person.origin,
            pages: pages.mode, pagesOrigin: pages.origin,
        };
    },

    /**
     * The bar's choice of the protection of the living (`pv-compact`, before Print) for the page shown: hidden
     * without living people on it; on a phone it is the first item of ⋯ instead (index.html).
     */
    syncWindowPrivacy(living: number): void {
        windowLiving = living;
        const head = overlayEl()?.querySelector<HTMLElement>('.pp-head');
        if (!head || !state) return;
        let btn = head.querySelector<HTMLButtonElement>('.pv-compact');
        const mode = state.current.set ? state.privacy?.pages : state.privacy?.person;
        if (!btn) {
            btn = privacyCompactButton(mode ?? 'full');
            head.insertBefore(btn, head.querySelector('.pp-print'));
        } else if (mode && btn.dataset.mode !== mode) setPrivacyCompactMode(btn, mode);
        btn.hidden = living === 0 || !mode;
        if (btn.hidden) closePrivacyPopover();
    },

    /** The whole block under the bar's button (a sheet from below from the phone's ⋯); a change draws the page anew. */
    openWindowPrivacy(anchor: HTMLElement, sheet: boolean): void {
        if (!state?.privacy || windowLiving === 0) return;
        const pages = !!state.current.set;
        const wp = state.privacy;
        openPrivacyPopover(anchor, {
            mode: pages ? wp.pages : wp.person,
            origin: pages ? wp.pagesOrigin : wp.personOrigin,
            living: windowLiving,
            sheet: sheet || undefined,
            lineHtml: esc(strings.privacy.windowLine(pages ? 'pages' : 'page')),
            onChange: (m) => {
                if (!state?.privacy) return;
                if (state.current.set) state.privacy = { ...state.privacy, pages: m, pagesOrigin: null };
                else state.privacy = { ...state.privacy, person: m, personOrigin: null };
                this.snapshotPersonPage();
                this.renderPersonPage();
            },
        });
    },

    snapshotPersonPage(): void {
        const scroller = bodyEl();
        if (state && scroller) state.current.scrollTop = scroller.scrollTop;
    },

    /** A relative's page in the same window; the current one goes on the back stack. */
    navigatePersonPage(personId: PersonId): void {
        if (!state || !DataManager.getPerson(personId) || personId === state.current.personId) return;
        this.snapshotPersonPage();
        state.back.push(state.current);
        state.current = freshEntry(personId);
        this.renderPersonPage();
        bodyEl()?.focus({ preventScroll: true });
    },

    /**
     * A page of the family pages (spec 026 §0.8): on top of the open window's
     * stack (persons, lineages and families mix in one stack), else a new window.
     */
    openPersonPageSet(ref: SetRef): void {
        if (!state || !overlayEl()) {
            this.openPersonPageState({ origin: '' as PersonId, current: setEntry(ref), back: [] });
            return;
        }
        const cur = state.current.set;
        if (cur && cur.slug === ref.slug && JSON.stringify(cur.spec) === JSON.stringify(ref.spec)) return;
        this.snapshotPersonPage();
        state.back.push(state.current);
        state.current = setEntry(ref);
        this.renderPersonPage();
        bodyEl()?.focus({ preventScroll: true });
    },

    /** "‹ Name" / Alt+←: the previous page with its scroll, folds and switches. */
    personPageBack(): void {
        if (!state || state.back.length === 0) return;
        state.current = state.back.pop()!;
        this.renderPersonPage();
        bodyEl()?.focus({ preventScroll: true });
    },

    onPersonPageKey(e: KeyboardEvent): void {
        const menu = overlayEl()?.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden) {
            const items = [...menu.querySelectorAll<HTMLElement>('.pp-menu-item')].filter(el => el.getClientRects().length > 0);
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.closePersonPageMenu(true);
                return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
                e.preventDefault();
                e.stopPropagation();
                const at = items.indexOf(document.activeElement as HTMLElement);
                const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
                    : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                items[to]?.focus();
                return;
            }
        }
        if (e.altKey && e.key === 'ArrowLeft' && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            this.personPageBack();
            return;
        }
        // A row of the places list: Enter / Space as a click.
        const row = (e.key === 'Enter' || e.key === ' ') ? (e.target as HTMLElement).closest?.<HTMLElement>('li[data-pp-map-place]') : null;
        // A name of a shared event's line in the row is a link of its own (spec 085 §2g).
        if (row && !(e.target as HTMLElement).closest('.pp-map-with a, .pp-map-with button')) {
            e.preventDefault();
            this.pickPersonPageMapPlace(row);
        }
    },

    onPersonPageClick(e: MouseEvent): void {
        const target = e.target as HTMLElement;
        const overlay = overlayEl();
        if (!overlay || !state) return;
        const menu = overlay.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden && !target.closest('.pp-menu') && !target.closest('.pp-more')) this.closePersonPageMenu(false);

        // An image that did not come: asked for again, no terminal (spec 116 §5).
        const retry = target.closest<HTMLElement>('[data-pp-img-retry]');
        if (retry) { imageLoads.retry([retry.dataset.ppImgRetry as FieldKey]); return; }
        // The header.
        if (target.closest('.pp-close')) { this.closePersonPage(); return; }
        if (target.closest('.pp-back')) { this.personPageBack(); return; }
        if (target.closest('.pp-print')) { this.printPersonPage(); return; }
        const pvBtn = target.closest<HTMLElement>('.pp-head .pv-compact');
        if (pvBtn) {
            if (pvBtn.getAttribute('aria-expanded') === 'true') closePrivacyPopover();
            else this.openWindowPrivacy(pvBtn, false);
            return;
        }
        const setRef = state.current.set;
        if (setRef && (target.closest('.pp-save') || target.closest('.pp-share'))) { this.familyPagesWindowSave(setRef); return; }
        if (setRef && target.closest('.pp-book')) { this.familyPagesWindowBook(setRef); return; }
        if (target.closest('.pp-save')) { void this.personPageExportAfterImages(false); return; }
        if (target.closest('.pp-share')) { void this.personPageExportAfterImages(canShareFiles()); return; }
        if (target.closest('.pp-more')) { this.togglePersonPageMenu(); return; }
        const menuItem = target.closest<HTMLElement>('[data-pp-menu]');
        if (menuItem) { this.runPersonPageMenu(menuItem.dataset.ppMenu ?? ''); return; }

        // The table of contents: scroll the body, never the location hash.
        const tocLink = target.closest<HTMLAnchorElement>('[data-pp-toc]');
        if (tocLink) {
            e.preventDefault();
            const sec = bodyEl()?.querySelector<HTMLElement>(`#${CSS.escape(tocLink.dataset.ppToc ?? '')}`);
            if (sec) tocPick?.(sec.id);
            sec?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }

        // The page's content (delegation on .pp-body).
        // The panel under the places map (mapa-obci-shluky §3): clear the choice, or show its row in the list.
        const pickAct = target.closest<HTMLElement>('.pp-places .pp-map-pick-x, .pp-places .pp-map-pick-show');
        if (pickAct) { this.pickPersonPageMapAction(pickAct); return; }
        // The places map (§1.4): a point or a row selects; the selected row again leads to the timeline.
        const mapPlace = target.closest<HTMLElement>('.pp-places [data-pp-map-place]');
        // A person in a row of the family pages' map of places opens the person (spec 026 §3.7).
        // A name of a shared event's line under a row goes to that person (spec 085 §2g).
        if (mapPlace && !target.closest('[data-sp-open], .pp-map-with [data-pp-person]')) { this.pickPersonPageMapPlace(mapPlace); return; }
        // The life chart (§2.1): a period, mark or line leads to its timeline row.
        const osa = target.closest<HTMLElement>('.pp-chart [data-pp-osa]');
        if (osa) { e.preventDefault(); this.scrollPersonPageOsa(osa.dataset.ppOsa ?? ''); return; }
        // A tile of the family pages' houses' gallery (spec 145 T29 §8): the app's viewer, not the file's enlargement.
        const galThumb = setRef ? target.closest<HTMLAnchorElement>('.sp-page--housesGallery a.pp-gal-thumb') : null;
        if (galThumb && setRef) {
            e.preventDefault();
            const all = [...(galThumb.closest('.sp-page')?.querySelectorAll('a.pp-gal-thumb') ?? [])];
            this.zoomFamilyPagesGallery(setRef, Math.max(0, all.indexOf(galThumb)));
            return;
        }
        // A link of a family pages' page (or of a person page to the set): the target's page in this window.
        const spOpen = target.closest<HTMLElement>('[data-sp-open]');
        if (spOpen) {
            e.preventDefault();
            this.openFamilyPagesTarget(setRef ?? null, spOpen.dataset.spOpen ?? '');
            // A place of a lineage's header: the map of places with the place selected (spec 026 §3.7).
            const place = spOpen.dataset.spPlace;
            const body = bodyEl();
            if (place && body?.querySelector('.sp-page--map')) selectMapPlace(body, place);
            return;
        }
        const storyJump = target.closest<HTMLElement>('[data-pp-story]');
        if (storyJump) { e.preventDefault(); this.openPersonPageStory(storyJump.dataset.ppStory ?? ''); return; }
        const personBtn = target.closest<HTMLElement>('[data-pp-person]');
        if (personBtn) { this.navigatePersonPage(personBtn.dataset.ppPerson as PersonId); return; }
        // A house of the tree (spec 030 §12): its page, over this window.
        const houseBtn = target.closest<HTMLElement>('[data-pp-house]');
        if (houseBtn) {
            // Under the person's story: the house's story (spec 145 T4).
            const section = houseBtn.dataset.ppHouseSec === 'story' ? 'story' as const : undefined;
            this.openHouse(houseBtn.dataset.ppHouse ?? '', PERSON_PAGE_ID, section ? { section } : {});
            return;
        }
        const placeBtn = target.closest<HTMLElement>('[data-pp-place]');
        if (placeBtn) { this.showPersonPagePlace(placeBtn.dataset.ppPlace ?? ''); return; }
        // A family line (spec 026 §3.3): the lineage's page in this window (Back returns to the person).
        const rodBtn = target.closest<HTMLElement>('[data-pp-rod]');
        if (rodBtn) {
            this.openRodPage(rodBtn.dataset.ppRod as RodId);
            return;
        }
        const fold = target.closest<HTMLElement>('[data-pp-toggle]');
        if (fold) { this.togglePersonPageFold(fold, fold.getAttribute('aria-expanded') !== 'true'); return; }
        const kindChip = target.closest<HTMLElement>('[data-pp-kind]');
        if (kindChip) { this.togglePersonPageMapKind(kindChip.dataset.ppKind); return; }
        const fanSeg = target.closest<HTMLElement>('[data-pp-fan-shape], [data-pp-fan-color]');
        if (fanSeg) { this.switchPersonPageFan(fanSeg); return; }
        const sw = target.closest<HTMLElement>('[data-pp-switch]');
        if (sw?.dataset.ppSwitch === 'kidPlaces') {
            // Children's places change the map's frame: the page is drawn again where it was.
            state.current.toggles.kidPlaces = sw.getAttribute('aria-checked') !== 'true';
            this.snapshotPersonPage();
            this.renderPersonPage();
            overlay.querySelector<HTMLElement>('[data-pp-switch="kidPlaces"]')?.focus({ preventScroll: true });
            return;
        }
        if (sw) {
            const key = sw.dataset.ppSwitch === 'history' ? 'history' : 'childEvents';
            const on = sw.getAttribute('aria-checked') !== 'true';
            sw.setAttribute('aria-checked', String(on));
            state.current.toggles[key] = on;
            overlay.querySelector('article.pp')?.classList.toggle(key === 'history' ? 'pp-no-history' : 'pp-no-kids', !on);
            return;
        }
        const zoom = target.closest<HTMLElement>('[data-pp-zoom]');
        if (zoom) {
            const img = zoom.querySelector('img') ?? zoom.closest('.pp-fig')?.querySelector('img');
            // A pooled image by its address (its reference, turned or not), not the placeholder it may show.
            const key = img?.getAttribute(POOL_REF_ATTR);
            const src = key ? POOL_REF + key : img?.getAttribute('src');
            // A portrait cut from a photo of the tree: Portrait | Whole photo (spec 107 §2).
            const person = zoom.classList.contains('pp-portrait') && state ? DataManager.getPerson(state.current.personId) : null;
            const whole = person?.photo && src === person.photo ? portraitWholePhoto(person) : null;
            // A gallery's photo with frames (spec 188 §8): the person's frame shown at once.
            const att = zoom.dataset.ppAtt;
            const regions = att && state ? this.pagePhotoRegions(att, { personId: state.current.personId }) : null;
            if (src) openImageViewer(src, () => zoom.focus({ preventScroll: true }), undefined, whole, regions ? { regions } : undefined);
            return;
        }
        const differs = target.closest<HTMLElement>('[data-pp-differs]');
        if (differs) {
            const disc = overlay.querySelector<HTMLElement>('[data-pp-toggle][aria-controls="pp-research-body"]');
            if (disc) {
                this.togglePersonPageFold(disc, true);
                overlay.querySelector('#pp-research')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                disc.focus({ preventScroll: true });
            }
            return;
        }
        const act = target.closest<HTMLElement>('[data-pp-action]');
        if (act) this.runPersonPageAction(act.dataset.ppAction ?? '', act);
    },

    /**
     * A link to a couple's chapter (continued reading, the family tree at the
     * wedding; spec 027 §5.1): unfold the chapter, scroll to it, focus it.
     */
    openPersonPageStory(chapterId: string): void {
        const body = bodyEl();
        const chapter = chapterId ? body?.querySelector<HTMLElement>(`#${CSS.escape(chapterId)}`) : null;
        if (!chapter) return;
        const more = chapter.querySelector<HTMLElement>(`[data-pp-toggle][aria-controls="${CSS.escape(`${chapterId}-rest`)}"]`);
        if (more) this.togglePersonPageFold(more, true);
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        chapter.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
        chapter.focus({ preventScroll: true });
    },

    /** Open or close a fold (Sources, a source card, For researchers, siblings, the story's basis). */
    togglePersonPageFold(btn: HTMLElement, open: boolean): void {
        const region = document.getElementById(btn.getAttribute('aria-controls') ?? '');
        btn.setAttribute('aria-expanded', String(open));
        if (region) region.hidden = !open;
        const key = btn.dataset.ppToggle;
        if (key && state) {
            // A fold open by default (Ancestors) keeps its key while it is closed.
            const keep = btn.dataset.ppFoldDefault === 'open' ? !open : open;
            if (keep) state.current.open.add(key);
            else state.current.open.delete(key);
        }
    },

    /** A person without a portrait who has a photo to offer now (spec 107 §2.1). */
    personPagePortraitPick(personId: PersonId): boolean {
        const person = DataManager.getPerson(personId);
        return !!person && !person.photo && canEditPortrait(personId) && this.portraitPickerModel(personId).shown.length > 0;
    },

    /**
     * The research's list came or the bridge went: an open person page whose
     * "Portrait from a photo…" offer changed is drawn again (spec 107 §2.1).
     */
    personPagePortraitOfferChanged(): void {
        const overlay = overlayEl();
        if (!overlay || !state || state.current.set) return;
        const shown = !!overlay.querySelector('[data-pp-action="portrait-pick"]');
        if (shown !== this.personPagePortraitPick(state.current.personId)) this.renderPersonPage();
    },

    /** The page's actions into the app: a source, Materials, the research. */
    runPersonPageAction(action: string, el: HTMLElement): void {
        if (!state) return;
        if (action === 'map:open') { this.openPersonPageMap(); return; }
        if (action === 'portrait-pick') {
            // "Portrait from a photo…" (spec 107 §2): the picker at what was clicked; the portrait is written at once.
            this.openPortraitPicker(state.current.personId, el, { where: 'page' });
            return;
        }
        if (action === 'map:path') {
            if (el.getAttribute('aria-disabled') !== 'true') this.openPersonPageMapPath();
            return;
        }
        const personId = state.current.personId;
        const person = DataManager.getPerson(personId);
        if (action === 'source') {
            const id = el.dataset.ppSource ?? '';
            if (!DataManager.getData().sources?.[id]) return;
            const row = personSourceRows(DataManager.getData(), personId, strings).find(r => r.source.id === id);
            // Over the window, which stays open under the viewer.
            this.showSourceViewer(id, row?.cites[0]?.ctx ?? null);
            return;
        }
        if (action === 'cite-main') {
            // "Mark as main" at a fact of a source card (spec 166 B-N5): one undo step with its toast, as the viewer's bar.
            const id = el.dataset.ppSource ?? '';
            const ref = citeRefOf(el);
            const data = DataManager.getData();
            const info = ref ? citationFact(data, ref) : null;
            const src = data.sources?.[id];
            if (!ref || !info?.isFact || !src || DataManager.isBrowse() || !citationMainShown()) return;
            // The page is drawn again (strom:user-change), however long its reading takes; the focus then on the card's head, where its ★ is now.
            focusToggle = `s:${id}`;
            if (!DataManager.setCitationMain(ref, id, citeMainToast(citationFactWords(data, info).of, src.title))) focusToggle = null;
            return;
        }
        if (action === 'shared-event') {
            // A shared event's "with …" line (spec 085 §2b): its editor from this person's side.
            const eventId = el.dataset.ppEvent ?? '';
            if (!person?.events?.some(e => e.id === eventId)) return;
            this.closePersonPage({ focus: false });
            this.openEventEditorFor(personId, eventId);
            return;
        }
        if (action === 'derived-event') {
            // A part at another's event (spec 085 §5): that event where it is kept.
            const eventId = el.dataset.ppEvent ?? '';
            const owner = el.dataset.ppOwner as PersonId | undefined;
            const union = el.dataset.ppUnion as PartnershipId | undefined;
            if (!eventId || (!owner && !union)) return;
            this.closePersonPage({ focus: false });
            this.openDerivedEvent(owner ? { ownerPersonId: owner, eventId } : { partnershipId: union, eventId });
            return;
        }
        if (action === 'materials') {
            if (person?.refn && this.materialsListOn()) {
                this.openMaterials({ person: person.refn });
            } else if (!this.materialsListOn() && this.materialsWindowOn()) {
                // Every tree's window (spec 102 §1), filtered to the person as from their attachments.
                this.openMaterials({ person: personId, group: 'added' });
            } else {
                this.closePersonPage({ focus: false });
                this.showPersonMaterials(personId);
            }
            return;
        }
        if (action === 'marriage-order') {
            // The small dialog over the page (spec 152 §2), which stays open; Save draws the page anew.
            this.openMarriageOrderDialog(personId, {
                onSaved: () => {
                    if (!overlayEl() || state?.current.personId !== personId) return;
                    this.snapshotPersonPage();
                    this.renderPersonPage();
                },
            });
            return;
        }
        if (action === 'health:check') {
            this.closePersonPage({ focus: false });
            this.openTreeHealthDialog({ scope: { kind: 'person', id: personId } });
            return;
        }
        if (action === 'health:open') {
            // The person's newest report as kept, no new check (spec 184 §4).
            const last = newestScopeReport(DataManager.getData().healthReports, { kind: 'person', id: personId });
            if (!last) return;
            this.closePersonPage({ focus: false });
            void this.openTreeHealthReport({ scope: { kind: 'person', id: personId }, reportId: last.id });
            return;
        }
        if (action === 'research:waiting') {
            const ref = researchPersonRef(person?.refn);
            if (!ref || !person) return;
            this.closePersonPage({ focus: false });
            this.openWaitingScope({ kind: 'person', ref, name: shownName(person) });
            return;
        }
        if (action === 'research:answer') {
            // The answer form in the app (spec 185 §1): the panel's dialog, a phone's sheet; the page steps aside.
            const id = el.dataset.ppArg ?? '';
            if (!this.waitingAnswerInApp(id)) return;
            this.closePersonPage({ focus: false });
            this.openWaitingAnswer(id);
            return;
        }
        if (action === 'research:answer-edit' || action === 'research:answer-undo') {
            // An answer waiting for the agent (spec 185 §5): its dialog; the page steps aside.
            const s = researchSession();
            const q = liveQueueItem(s, el.dataset.ppArg ?? '');
            if (!s || !q?.answered || !queueAnswerEditable(s)) return;
            this.closePersonPage({ focus: false });
            this.openQueueAnswerDialog(s, q, action === 'research:answer-edit' ? 'edit' : 'undo');
            return;
        }
        if (action === 'research:claims') {
            // A conflict of the sources decided in the app (spec 177 §1): the dialog at its card, open and lit up.
            const id = researchConflictRef(el.dataset.ppArg);
            if (!id) return;
            this.closePersonPage({ focus: false });
            this.showPersonResearchDialog(personId, { conflict: id });
            return;
        }
        if (action === 'research:fix') {
            // A decided conflict whose decision differs from the person's fact (spec 196 K1.2 §6): the dialog at its
            // offer, lit up; nothing is corrected or confirmed on the page.
            const id = researchConflictRef(el.dataset.ppArg);
            if (!id) return;
            this.closePersonPage({ focus: false });
            this.showPersonResearchDialog(personId, { conflict: id });
            return;
        }
        if (action === 'research:open' || action === 'research:find') {
            const ref = this.personResearchRef(personId);
            const arg = el.dataset.ppArg;
            let url: string | null = null;
            if (action === 'research:find') url = this.personFindSourceUrl(personId);
            else if (arg && person?.research?.conflicts?.some(k => k.id === arg)) url = this.activeResearchLink('conflict', { conflict: arg, conflictDo: 'decide' });
            else if (ref) url = this.activeResearchLink('review', { person: ref, scope: 'person' });
            if (url) this.launchResearchLink(url, 'terminal');
        }
    },

    /** Select a place of the places map (a point or a row); the selected row clicked again goes to the place's first event. */
    pickPersonPageMapPlace(el: HTMLElement): void {
        const body = bodyEl();
        const key = el.dataset.ppMapPlace ?? '';
        if (!body || !state || !key) return;
        const again = el.classList.contains('pp-map-row') && el.classList.contains('is-sel');
        // The chosen mark clicked again clears the choice (mapa-obci-shluky §3).
        if (el.classList.contains('pp-map-pt') && el.classList.contains('is-sel') && state.current.place === key) {
            selectMapPlace(body, null);
            state.current.place = null;
            return;
        }
        selectMapPlace(body, key);
        state.current.place = key;
        if (again && el.dataset.ppOsa) this.scrollPersonPageOsa(el.dataset.ppOsa);
    },

    /** The panel under the places map: "Clear selection", or "Show in the list" (its row to the middle). */
    pickPersonPageMapAction(el: HTMLElement): void {
        const body = bodyEl();
        if (!body || !state) return;
        if (el.classList.contains('pp-map-pick-x')) {
            selectMapPlace(body, null);
            state.current.place = null;
            return;
        }
        const key = el.dataset.ppPickRow ?? '';
        const row = [...(el.closest('.pp-places')?.querySelectorAll<HTMLElement>('.pp-map-row[data-pp-map-place]') ?? [])].find(r => r.dataset.ppMapPlace === key);
        row?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    },

    /** Scroll the text timeline to a row (#osa-…) and highlight it briefly (§2.1). */
    scrollPersonPageOsa(id: string): void {
        const target = id ? bodyEl()?.querySelector<HTMLElement>(`#${CSS.escape(id)}`) : null;
        const row = target?.closest<HTMLElement>('.pp-row') ?? target;
        // A row the switches hide (history, children's events) has no box: nothing to show.
        if (!row || row.getClientRects().length === 0) return;
        row.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
        row.classList.remove('pp-osa-flash');
        void row.offsetWidth;
        row.classList.add('pp-osa-flash');
        window.setTimeout(() => row.classList.remove('pp-osa-flash'), OSA_FLASH_MS);
    },

    /**
     * A place in the header or the timeline (§1.6, Milan): when the page's
     * Places section names it, scroll there and select it (the page stays);
     * otherwise the app's map as before.
     */
    showPersonPagePlace(place: string): void {
        const body = bodyEl();
        const key = placeKey(place);
        const section = body?.querySelector<HTMLElement>('#pp-sec-places');
        const listed = !!section && !!key && (!!section.querySelector(`[data-pp-map-place="${CSS.escape(key)}"]`)
            || pagePlaces.some(p => !p.rel && p.placeKey === key));
        if (!body || !section || !state || !listed) { this.openPersonPagePlace(place); return; }
        if (section.querySelector(`[data-pp-map-place="${CSS.escape(key)}"]`)) {
            selectMapPlace(body, key);
            state.current.place = key;
        }
        section.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    },

    /** "Open in map ›": the app's map at the selected place, else the first place of the life (the round 1 flow). */
    openPersonPageMap(): void {
        if (!state) return;
        const geo = DataManager.getData().places ?? {};
        const ordered = [...pagePlaces].filter(p => !p.rel).sort((a, b) => placeOrderKey(a) - placeOrderKey(b));
        // A selected cluster (its places' keys, tab-separated): its first place.
        const selected = state.current.place?.split(KEY_SEP)[0];
        const pick = (selected ? pagePlaces.find(p => p.placeKey === selected) : undefined)
            ?? ordered.find(p => !!geo[p.placeKey]) ?? ordered[0];
        if (pick) this.openPersonPagePlace(pick.place);
    },

    /**
     * "◎ Ancestors' path on the map ›" (spec 054 §1, entry 3): the window
     * closes, the map opens in Migration over time with the person's path at
     * its first year, framed once on the path; the toast brings the page back
     * (on a phone at the top, under the map's chips).
     */
    openPersonPageMapPath(): void {
        if (!state) return;
        const personId = state.current.personId;
        const person = DataManager.getPerson(personId);
        if (!person || this.mapPathModelOf(personId).onMapCount === 0) return;
        this.snapshotPersonPage();
        const parked: PageState = { origin: state.origin, current: cloneEntry(state.current), back: state.back.map(cloneEntry), ...(state.privacy ? { privacy: { ...state.privacy } } : {}) };
        this.closePersonPage({ focus: false });
        void this.openMapPathFor(personId).then(() => {
            this.showToast(shownName(person), 10000, {
                kind: 'map-path-back',
                closable: true,
                action: {
                    label: `‹ ${strings.map.pathBackToPage}`,
                    run: () => {
                        if (DataManager.getPerson(parked.current.personId)) this.openPersonPageState(parked);
                    },
                },
            });
        });
    },

    /** A place: the window closes, the map (or the places manager) opens; the toast brings the page back. */
    openPersonPagePlace(place: string): void {
        if (!state || !place) return;
        this.snapshotPersonPage();
        const parked: PageState = { origin: state.origin, current: cloneEntry(state.current), back: state.back.map(cloneEntry), ...(state.privacy ? { privacy: { ...state.privacy } } : {}) };
        const key = placeKey(place);
        const hasGeo = !!DataManager.getData().places?.[key];
        this.closePersonPage({ focus: false });
        if (hasGeo) this.showPlaceOnMap(key);
        else this.showPlacesManager(key, undefined, 'tree');
        const P = strings.personPage;
        this.showToast(P.placeToast(place), 10000, {
            kind: 'person-page',
            action: {
                label: P.placeBack,
                run: () => {
                    // The places manager gives way to the page it came from (the map is the tree's view: the page opens over it).
                    if (document.getElementById('places-modal')) this.closePlacesManager();
                    if (DataManager.getPerson(parked.current.personId)) this.openPersonPageState(parked);
                },
            },
        });
    },

    // ── The ⋯ menu ──

    togglePersonPageMenu(): void {
        const menu = overlayEl()?.querySelector<HTMLElement>('.pp-menu');
        if (!menu) return;
        if (!menu.hidden) { this.closePersonPageMenu(true); return; }
        if (!state) return;
        const P = strings.personPage;
        const personId = state.current.personId;
        if (state.current.set) {
            // A page of the family pages: Save as file, Print and the Family book (on a phone all of them here).
            const F = strings.familyPages;
            const it = (key: string, label: string): string =>
                `<button type="button" class="pp-menu-item pp-menu-item--narrow" role="menuitem" data-pp-menu="${key}">${esc(label)}</button>`;
            menu.innerHTML = this.windowPrivacyMenuItem() + it('set-save', F.winSave) + it('print', P.print) + it('set-book', F.winBook);
            menu.hidden = false;
            overlayEl()?.querySelector('.pp-more')?.setAttribute('aria-expanded', 'true');
            [...menu.querySelectorAll<HTMLElement>('.pp-menu-item')].find(el => el.getClientRects().length > 0)?.focus();
            return;
        }
        const canEdit = !DataManager.isReadOnly() && !DataManager.isPersonLocked(personId);
        const item = (key: string, label: string, narrow = false): string =>
            `<button type="button" class="pp-menu-item${narrow ? ' pp-menu-item--narrow' : ''}" role="menuitem" data-pp-menu="${key}">${esc(label)}</button>`;
        // Phones (and a phone held sideways) have Save and Print here; wider windows have them in the header.
        menu.innerHTML = this.windowPrivacyMenuItem() + this.personPageFamilyItem(personId) + item('save', P.save, true) + item('print', P.print, true)
            + (canEdit ? item('edit', P.edit) : '')
            // Change portrait… (spec 107 §1.3): a person with a portrait and photos to cut another from.
            + (canEdit && this.personPageCanChangePortrait(personId) ? item('portrait', P.changePortrait) : '')
            // Edit portrait crop (spec 107 §2): only an editable person with a portrait.
            + (canEdit && DataManager.getPerson(personId)?.photo ? item('crop', P.editCrop) : '')
            + item('focus', P.focus)
            // Give a family tree… (spec 093 §1 [3]): a person with family; never on an exported page.
            // In view mode of the own app too (spec 153 §3): a gift is a new file, the tree does not change.
            + ((!DataManager.isReadOnly() || isBrowseOwn()) && canGiftTree(personId) ? item('gift', strings.giftTree.menu) : '');
        menu.hidden = false;
        overlayEl()?.querySelector('.pp-more')?.setAttribute('aria-expanded', 'true');
        [...menu.querySelectorAll<HTMLElement>('.pp-menu-item')].find(el => el.getClientRects().length > 0)?.focus();
    },

    /**
     * "Family" on top of ⋯ (spec 164 §8): selects the person's family (circle
     * 1) in the view the page came from, with a note saying so and the count;
     * only when there is someone besides the person.
     */
    personPageFamilyItem(personId: PersonId): string {
        const { index } = selectionIndex();
        const ids = selectionPersonIds(index.data, index, { kind: 'family', personId });
        if (!ids || ids.size - (ids.has(personId) ? 1 : 0) <= 0) return '';
        const P = strings.personPage;
        return `<button type="button" class="pp-menu-item pp-menu-fam" role="menuitem" data-pp-menu="family">`
            + `<span class="pp-menu-fam-t"><span>${esc(P.familySel)}</span><small class="pp-menu-note">${esc(P.familySelNote)}</small></span>`
            + `<span class="pp-menu-n">${ids.size}</span></button>`;
    },

    /** The phone's first item of ⋯ (spec 151 §5): "Protecting living people · Initials ›", only with living people on the page. */
    windowPrivacyMenuItem(): string {
        if (!state?.privacy || windowLiving === 0) return '';
        const mode = state.current.set ? state.privacy.pages : state.privacy.person;
        return `<button type="button" class="pp-menu-item pp-menu-item--narrow pp-menu-pv" role="menuitem" data-pp-menu="privacy">`
            + `${esc(strings.privacy.label)}<span class="pp-menu-pv-v"> · ${esc(privacyModeLabel(mode, true))} <span aria-hidden="true">›</span></span></button>`;
    },

    /** "Change portrait…": a person with a portrait and photos to offer (or the research's, counted while it does not run). */
    personPageCanChangePortrait(personId: PersonId): boolean {
        if (!DataManager.getPerson(personId)?.photo || !canEditPortrait(personId)) return false;
        const model = this.portraitPickerModel(personId);
        return model.shown.length + model.researchOnly > 0;
    },

    closePersonPageMenu(focusButton: boolean): void {
        const overlay = overlayEl();
        const menu = overlay?.querySelector<HTMLElement>('.pp-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        menu.innerHTML = '';
        const btn = overlay?.querySelector<HTMLElement>('.pp-more');
        btn?.setAttribute('aria-expanded', 'false');
        if (focusButton) btn?.focus();
    },

    runPersonPageMenu(key: string): void {
        this.closePersonPageMenu(false);
        if (!state) return;
        const personId = state.current.personId;
        const setRef = state.current.set;
        if (key === 'privacy') {
            const more = overlayEl()?.querySelector<HTMLElement>('.pp-more');
            if (more) this.openWindowPrivacy(more, true);
            return;
        }
        if (setRef) {
            if (key === 'set-save') this.familyPagesWindowSave(setRef);
            else if (key === 'set-book') this.familyPagesWindowBook(setRef);
            else if (key === 'print') this.printPersonPage();
            return;
        }
        if (key === 'save') void this.personPageExportAfterImages(false);
        else if (key === 'print') this.printPersonPage();
        else if (key === 'edit') {
            if (DataManager.isReadOnly() || DataManager.isPersonLocked(personId)) return;
            // The editor opens over the page; saving redraws the page (strom:user-change).
            this.snapshotPersonPage();
            this.pushDialog('person-modal');
            this.showEditPersonModal(personId);
        } else if (key === 'portrait') {
            // The picker under the ⋯ (a click on the portrait still shows it large).
            const more = overlayEl()?.querySelector<HTMLElement>('.pp-more');
            if (more) this.openPortraitPicker(personId, more, { where: 'page' });
        } else if (key === 'crop') {
            // The editor opens over the page; Done writes at once and the page redraws (strom:user-change).
            this.editPersonPortrait(personId);
        } else if (key === 'focus') {
            this.closePersonPage({ focus: false });
            this.runPersonMenuAction(personId, 'focus');
        } else if (key === 'family') {
            // The page closes (the Timeline back as it stood), the family selected in the view under it (spec 164 §8).
            this.closePersonPage({ focus: false });
            this.selectPersonFamily(personId, { ring: 1 }, 'person');
        } else if (key === 'gift') {
            // The guide opens over the page; the page stays under it.
            this.showGiftTree({ personId });
        }
    },

    /**
     * Print the page only (the tree and the window's controls stay out, §6.2). The tree's photos still on
     * their way: the print waits for them (spec 116 §8) and the page is drawn anew with them; its images
     * loaded lazily are loaded and decoded first, else the print shows empty frames.
     */
    async printPersonPage(): Promise<void> {
        const el = activatedElement();
        const waits = imagesToAwait();
        const title = state?.current.set ? strings.photos.out.familyPages : strings.photos.out.personPage;
        if (await imagesBeforeOutput(title, { el }) === 'cancelled' || !overlayEl()) return;
        if (waits) {
            this.snapshotPersonPage();
            this.renderPersonPage();
        }
        // Never a page half read: the print waits for it.
        while (pageReading) await pageReading.ended;
        if (!overlayEl()) return;
        await imagesReadyForPrint(overlayEl() ?? document);
        // The whole fan on paper (§8.6), not the part zoomed into.
        fanZoom?.reset();
        document.body.classList.add('printing-person-page');
        // Under protection the paper says so in its footer (spec 151 §5, §6): the page's title and kind, the mode.
        const foot = this.windowPrintFooter();
        const done = (): void => {
            document.body.classList.remove('printing-person-page');
            foot?.remove();
            window.removeEventListener('afterprint', done);
        };
        window.addEventListener('afterprint', done);
        window.print();
    },

    /**
     * The print's footer under the window's protection (`@page` for the time of the print, removed after it):
     * the title and the line under it as the window's header shows them, "protected: <mode>", the page number.
     * None at Full details or without living people on the page.
     */
    windowPrintFooter(): HTMLStyleElement | null {
        const overlay = overlayEl();
        if (!overlay || !state) return null;
        const mode = (state.current.set ? state.privacy?.pages : state.privacy?.person) ?? 'full';
        const parts = ['#pp-title', '.pp-sub'].map(sel => overlay.querySelector(sel)?.textContent ?? '');
        const css = windowPrintFooterCss(parts, mode, windowLiving);
        if (!css) return null;
        document.getElementById('pp-print-footer')?.remove();
        const style = document.createElement('style');
        style.id = 'pp-print-footer';
        style.media = 'print';
        style.textContent = css;
        document.head.appendChild(style);
        return style;
    },

    /** "Save as HTML" / "Share…" once the tree's photos came (spec 116 §8): the file is built with them. */
    async personPageExportAfterImages(share: boolean): Promise<void> {
        if (await imagesBeforeOutput(strings.photos.out.personPage) === 'cancelled' || !state) return;
        // The file carries the pooled images whole: only the ones its page can show (page-images.ts).
        const tree = DataManager.getData();
        const data = await withImagesWhole(tree, personPageImageIds(tree, state.current.personId));
        // The images the app keeps from the research (B094); those only there are loaded when the file is saved.
        const kept = this.outputImageSourceIds(tree);
        const letGo = holdResearchImages();
        const stored = await (async () => (kept.size ? excerptsWhole(await this.researchImagesForOutput([...kept].map(id => tree.sources![id]), false)) : {}))().finally(letGo);
        if (!state) return;
        this.showPersonPageExport(share, data, stored);
    },

    // ── "Save as HTML" (§5.1, §5.5, §6.1) ──

    showPersonPageExport(share: boolean, tree: StromData = DataManager.getData(), stored: OutputExcerpts = {}): void {
        if (!state) return;
        this.closePersonPageExport();
        const personId = state.current.personId;
        const P = strings.personPage;
        const X = P.export;
        let data = withOutputImages(tree, stored);
        // The page's images only in the research: counted by the sources it cites after its protection (B094).
        const heldSources = (page: PersonPageData): Source[] => Object.keys(page.tree.sources ?? {}).map(id => tree.sources?.[id]).filter((s): s is Source => !!s);
        const heldImages = (page: PersonPageData) => this.outputImagesMissing(heldSources(page));
        // Attachment images over 1600 px go into the file reduced (§3.5); the tree keeps the originals.
        let shrunk = new Map<string, string>();
        const fileData = (): StromData => withShrunkAttachments(data, personId, shrunk);
        const now = new Date();
        const ctx = this.personPageContext(personId);
        const fontCss = appFontFaceCss([...POSTER_SERIF_FACES, ...POSTER_LINE_FACES]);
        const treeId = DataManager.getCurrentTreeId();
        const saved = treeId ? TreeManager.getPersonPageExport(treeId) : undefined;
        // The contents "On this page" (round 3 §0.7): on unless switched off before.
        let toc = saved?.toc !== false;
        // "Fact reliability" (spec 167 §2): as chosen for this tree, else the Settings' default for outputs.
        let reliability = saved?.reliability ?? SettingsManager.isOutputReliability();
        const markOptions = this.outputMarkOptionsNow();
        const fileOpts = (groups: PersonPageGroups, privacy: PrivacyMode, marks = reliability): PersonPageOptions => this.personPageOptions(personId, {
            mode: 'file', links: 'plain', groups, privacy, now, fontCss, open: new Set(), toc,
            ...(marks ? { marks: { options: markOptions, mode: 'out' as const, legend: true } } : {}),
            // Every switch as the window shows it when saving: what is visible is what gets saved.
            toggles: personPageFileToggles(state?.current.toggles ?? { history: true, childEvents: true, kidPlaces: true }),
        });
        // The groups, their counts and the living people come from the full page.
        let fullProt = protectPersonPageTree(data, 'full', now);
        const full = preparePersonPageData(data, fileOpts({ ...PERSON_PAGE_ALL_GROUPS }, 'full', true), { ...ctx, protected: fullProt });
        // The row only where the page has a mark to show (as a group with nothing is not offered).
        const hasMarks = !!full.marks && (full.marks.person.size > 0 || full.marks.unions.size > 0);
        const shown = GROUP_ORDER.filter(g => full.counts[g] > 0);
        // The images "Attach images" adds, counted as the size line counts them (the portrait aside).
        const heldAtStart = heldImages(full);
        const imageCount = (full.counts.excerpts + full.counts.materials
            ? estimatePersonPageSize(full, fileOpts({ ...PERSON_PAGE_ALL_GROUPS }, 'full')).images : 0) + (heldAtStart.canLoad ? heldAtStart.count : 0);
        const living = full.living.size > 0;
        const groups: PersonPageGroups = { ...PERSON_PAGE_ALL_GROUPS, ...(saved?.groups ?? {}) };
        // Chosen for this tree, else the Settings' default (spec 151 §6, K1.3; spec 166 K1.5: as every output's dialog).
        const start = defaultOutputPrivacy('personPage', treeId);
        let privacy: PrivacyMode = personPageExportPrivacy(living, start.origin === 'tree' ? start.mode : undefined, SettingsManager.getOutputPrivacy());
        const shareOk = share && canShareFiles() && !isDesktop();
        const deviceShare = canShareFiles() && !isDesktop();

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = PERSON_PAGE_EXPORT_ID;
        const checks = shown.map(g => `
            <label class="ppx-check" data-ppx-row="${g}">
                <input type="checkbox" data-ppx-group="${g}"${groups[g] ? ' checked' : ''}>
                <span class="ppx-check-label">${esc(X.group[g])}</span>
                <span class="ppx-count">${full.counts[g]}</span>
            </label>`).join('') + (hasMarks ? `
            <label class="ppx-check" data-ppx-row="reliability">
                <input type="checkbox" data-ppx-group="reliability"${reliability ? ' checked' : ''}>
                <span class="ppx-check-label">${esc(strings.outputReliability.label)}</span>
                <span class="ppx-count"></span>
            </label>` : '');
        // The protection of the living leads (after the file name, spec 151 §6): the block and the names it covers
        // stay in view at the dialog's first height; a page without living people says so in one sentence.
        const privacyHtml = `<div class="ppx-sec ppx-pv">${privacyBlockHtml({
            name: 'ppx-privacy', mode: privacy, origin: saved?.privacy ? 'tree' : 'settings', heading: 'field', living: full.living.size,
            extraHtml: living ? `<p class="ppx-note ppx-who">${esc(X.privacyWho(personPageLivingNames(full, DataManager.getData()).join(', ')))}</p>` : '',
        })}</div>`;
        // Images and documents (§3.5): the source excerpts and image attachments together, the PDFs apart.
        const M = P.media;
        const mediaRow = (key: 'images' | 'pdf', label: string, on: boolean) => `
            <label class="ppx-check" data-ppx-row="${key}">
                <input type="checkbox" data-ppx-media="${key}"${on ? ' checked' : ''}>
                <span class="ppx-check-label">${esc(label)}</span>
            </label>`;
        const mediaHtml = imageCount || full.counts.pdf ? `
            <div class="ppx-sec" role="group" aria-labelledby="ppx-media-h">
                <div class="ppx-label" id="ppx-media-h">${esc(M.title)}</div>
                <div class="ppx-checks">
                    ${imageCount ? mediaRow('images', M.images(imageCount), groups.excerpts && groups.materials) : ''}
                    ${full.counts.pdf ? mediaRow('pdf', M.pdf(full.counts.pdf), groups.pdf) : ''}
                </div>
                ${imageCount ? `<p class="ppx-note ppx-shrink">${esc(M.shrink)}</p>` : ''}
            </div>` : '';
        const footer = deviceShare
            ? `<button type="button" class="secondary" data-dismiss>${esc(X.cancel)}</button>`
                + `<button type="button" class="${shareOk ? 'secondary' : 'primary'}" data-ppx="save">${esc(X.saveDevice)}</button>`
                + (shareOk ? `<button type="button" class="primary" data-ppx="share">${esc(X.shareBtn)}</button>` : '')
            : `<button type="button" class="secondary" data-dismiss>${esc(X.cancel)}</button>`
                + `<button type="button" class="primary" data-ppx="save">${esc(X.save)}</button>`;
        overlay.innerHTML = `
            <div class="modal modal--sm pp-export" role="dialog" aria-modal="true" aria-labelledby="ppx-title">
                <span class="ppx-grab" aria-hidden="true"></span>
                <div class="modal-header">
                    <div class="ppx-titles"><h2 id="ppx-title">${esc(shareOk ? X.titleShare : X.title)}</h2><span class="ppx-sub ppx-sub--who">${esc(personSubtitle(personId))}</span><span class="ppx-sub ppx-sub--file" id="ppx-file-sub"></span></div>
                    <button type="button" class="close-btn" data-ppx="close" aria-label="${esc(P.close)}">&times;</button>
                </div>
                <div class="ppx-sec ppx-sec--file">
                    <div class="ppx-label">${esc(X.file)}</div>
                    <div class="ppx-file" id="ppx-file"></div>
                </div>
                ${privacyHtml}
                <div class="ppx-sec" role="group" aria-labelledby="ppx-content-h">
                    <div class="ppx-label" id="ppx-content-h">${esc(X.content)}</div>
                    <div class="ppx-checks">
                        <label class="ppx-check" data-ppx-row="toc">
                            <input type="checkbox" data-ppx-toc${toc ? ' checked' : ''}>
                            <span class="ppx-check-label">${esc(X.toc)}</span>
                        </label>${checks}
                    </div>
                    <p class="ppx-note ppx-always">${esc(X.always)}</p>
                </div>
                ${mediaHtml}
                <div class="ppx-size">
                    <strong id="ppx-size-mb"></strong>
                    <span class="ppx-size-hint">${esc(X.sizeHint)}</span>
                    <span class="ppx-size-large" id="ppx-size-large" hidden>${esc(M.big)}</span>
                </div>
                <p class="ppx-note ppx-research" id="ppx-research" role="status" hidden></p>
                <p class="ppx-note ppx-omit" id="ppx-omit" hidden>${esc(P.omitLeft)}</p>
                <div class="buttons">
                    <span class="ppx-remember">${esc(X.remember)}</span>
                    ${footer}
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.pushDialog(PERSON_PAGE_EXPORT_ID);

        let current: { page: PersonPageData; opts: PersonPageOptions } | null = null;
        const refresh = (): void => {
            // The groups stay on: only the living lose them (the block's sentence says the deceased stay whole).
            const opts = fileOpts({ ...groups }, privacy);
            const page = privacy === 'full'
                ? preparePersonPageData(fileData(), opts, { ...ctx, protected: fullProt })
                : preparePersonPageData(fileData(), opts, ctx);
            current = { page, opts };
            const fileName = personPageFileName(page);
            (overlay.querySelector('#ppx-file') as HTMLElement).textContent = fileName;
            (overlay.querySelector('#ppx-file-sub') as HTMLElement).textContent = fileName;
            const size = estimatePersonPageSize(page, opts);
            const held = page.omitted || !groups.excerpts ? null : heldImages(page);
            if (held?.canLoad) { size.images += held.count; size.bytes += held.count * HELD_IMAGE_CHARS; }
            const note = overlay.querySelector('#ppx-research') as HTMLElement;
            note.hidden = !held?.note;
            note.textContent = held?.note ?? '';
            (overlay.querySelector('#ppx-size-mb') as HTMLElement).textContent = X.size(personPageSizeMb(size.bytes, getCurrentLanguage()), size.images);
            (overlay.querySelector('#ppx-size-large') as HTMLElement).hidden = size.bytes <= LARGE_BYTES;
            // A living person under "Leave out the living" (spec 151 P2, story 4): no page to save, a sentence says why.
            const off = !!page.omitted;
            (overlay.querySelector('#ppx-omit') as HTMLElement).hidden = !off;
            overlay.querySelectorAll<HTMLButtonElement>('[data-ppx="save"], [data-ppx="share"]').forEach(b => { b.disabled = off; });
        };
        const remember = (): void => {
            // A page without living people offers no choice: keep the one remembered before, never write one
            // (a default written here would later stand over a stricter mode of Settings, spec 151 N11).
            if (treeId) TreeManager.setPersonPageExport(treeId, {
                groups: { ...groups }, toc, ...(hasMarks ? { reliability } : saved?.reliability !== undefined ? { reliability: saved.reliability } : {}),
                ...(living ? { privacy, privacyChosen: true }
                    : saved?.privacy ? { privacy: saved.privacy, ...(saved.privacyChosen ? { privacyChosen: true } : {}) } : {}),
            });
            if (treeId && living) rememberOutputPrivacy('personPage', treeId, privacy);
        };
        const build = (): { html: string; name: string; title: string } | null => {
            if (!current || current.page.omitted) return null;
            const html = buildPersonPageDocument(current.page, current.opts);
            const p = current.page.tree.persons[current.page.personId];
            return { html, name: personPageFileName(current.page), title: p ? shownName(p) : P.title };
        };
        // Saving loads the images only in the research while it runs (the dialog shows how far, closing it stops);
        // a sentence on those still missing ('' for none), null when the dialog was closed meanwhile.
        const loadHeld = async (): Promise<string | null> => {
            const page = current?.page;
            const held = page && !page.omitted && groups.excerpts ? heldImages(page) : null;
            if (!page || !held?.count) return '';
            const controls = [...overlay.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, [data-ppx="save"], [data-ppx="share"]')].filter(x => !x.disabled);
            controls.forEach(x => { x.disabled = true; });
            const stop = new AbortController();
            const watch = setInterval(() => { if (!overlay.isConnected) stop.abort(); }, 100);
            const note = overlay.querySelector('#ppx-research') as HTMLElement;
            try {
                const images = await this.loadOutputImages(heldSources(page), stop.signal, (done, total) => {
                    note.hidden = false;
                    note.textContent = strings.researchImages.output.loading(done, total);
                });
                const whole = await excerptsWhole(images.whole);
                images.release();
                if (!overlay.isConnected) return null;
                data = withOutputImages(tree, { ...stored, ...whole });
                fullProt = protectPersonPageTree(fileData(), 'full', now);
                refresh();
                return images.note(strings.researchImages.output);
            } catch (e) {
                if (stop.signal.aborted) return null;
                throw e;
            } finally {
                clearInterval(watch);
                controls.forEach(x => { x.disabled = false; });
            }
        };
        const saveFile = async (): Promise<void> => {
            remember();
            const missing = await loadHeld();
            await shrinking;
            if (missing === null) return;
            const out = build();
            this.closePersonPageExport();
            if (!out) return;
            try {
                const blob = new Blob([out.html], { type: 'text/html;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = out.name;
                a.rel = 'noopener';
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                this.showToast(missing ? `${X.saved(out.name)} ${missing}` : X.saved(out.name), missing ? 8000 : 4000, { kind: 'person-page' });
            } catch {
                this.showToast(X.error, 8000, { kind: 'person-page', action: { label: X.retry, run: () => this.showPersonPageExport(false, tree, stored) } });
            }
        };
        const shareFile = async (): Promise<void> => {
            remember();
            await shrinking;
            const out = build();
            this.closePersonPageExport();
            if (!out) return;
            try {
                const file = new File([out.html], out.name, { type: 'text/html' });
                await navigator.share({ files: [file], title: out.title });
            } catch (err) {
                if ((err as { name?: string } | null)?.name === 'AbortError') return;
                this.showToast(X.error, 8000, { kind: 'person-page', action: { label: X.retry, run: () => this.showPersonPageExport(true, tree, stored) } });
            }
        };

        overlay.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            if (t === overlay || t.closest('[data-dismiss]') || t.closest('[data-ppx="close"]')) { this.closePersonPageExport(); return; }
            if (t.closest('[data-ppx="save"]')) { void saveFile(); return; }
            if (t.closest('[data-ppx="share"]')) { void shareFile(); return; }
        });
        const pvBlock = overlay.querySelector<HTMLElement>('.ppx-pv .pv');
        if (pvBlock) bindPrivacyBlock(pvBlock, (m) => {
            privacy = m;
            pvBlock.querySelector('.pv-origin')?.remove();
            refresh();
        });
        overlay.addEventListener('change', (e) => {
            const tocBox = (e.target as HTMLElement).closest<HTMLInputElement>('[data-ppx-toc]');
            if (tocBox) { toc = tocBox.checked; refresh(); return; }
            const media = (e.target as HTMLElement).closest<HTMLInputElement>('[data-ppx-media]');
            if (media) {
                if (media.dataset.ppxMedia === 'pdf') groups.pdf = media.checked;
                else groups.excerpts = groups.materials = media.checked;
                refresh();
                return;
            }
            const input = (e.target as HTMLElement).closest<HTMLInputElement>('[data-ppx-group]');
            if (!input) return;
            if (input.dataset.ppxGroup === 'reliability') { reliability = input.checked; refresh(); return; }
            groups[input.dataset.ppxGroup as keyof PersonPageGroups] = input.checked;
            refresh();
        });
        refresh();
        // Reduce the large attachment images meanwhile; the size and the file follow.
        const shrinking = shrinkAttachments(personMedia(data, personId)).then(map => {
            if (!map.size) return;
            shrunk = map;
            fullProt = protectPersonPageTree(fileData(), 'full', now);
            if (overlay.isConnected) refresh();
        }).catch(() => undefined);
        const box = overlay.querySelector('.modal') as HTMLElement;
        // As a phone's bottom sheet: a swipe down from the handle or the title closes it.
        let dragY: number | null = null;
        box.addEventListener('touchstart', (e) => {
            const t = e.target as HTMLElement;
            dragY = t.closest('.ppx-grab, .modal-header') && getComputedStyle(box.querySelector('.ppx-grab') as HTMLElement).display !== 'none'
                ? e.touches[0].clientY : null;
        }, { passive: true });
        box.addEventListener('touchmove', (e) => {
            if (dragY === null) return;
            const dy = e.touches[0].clientY - dragY;
            box.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
        }, { passive: true });
        box.addEventListener('touchend', (e) => {
            if (dragY === null) return;
            const dy = e.changedTouches[0].clientY - dragY;
            dragY = null;
            box.style.transform = '';
            if (dy > SHEET_SWIPE_CLOSE_PX) this.closePersonPageExport();
        });
        box.setAttribute('tabindex', '-1');
        box.focus({ preventScroll: true });
    },

    closePersonPageExport(): void {
        const el = document.getElementById(PERSON_PAGE_EXPORT_ID);
        this.dialogStack = this.dialogStack.filter(d => d !== PERSON_PAGE_EXPORT_ID);
        if (!el) return;
        el.remove();
        overlayEl()?.querySelector<HTMLElement>('.pp-save, .pp-body')?.focus({ preventScroll: true });
    },
});
