/**
 * The house page's window (spec 030 §3, K7.1): the person page's frame
 * (`.modal--page`) with "‹ Houses", Save HTML and ⋯, the page drawn by
 * src/house-page.ts. The research's result of the house is read once per
 * list rev (`GET /houses/<key>`) and the page redraws when it comes, when the
 * list changes and when the tree changes (the name after the farm, a reveal).
 *
 * `openHousePage(id, parent)` is where every "House page ›" ends
 * (`openHouse`); `parent` is a dialog under it (Houses, Places) that hides
 * while the page is open and comes back when it closes.
 */

import { treeHouses } from '../tree-held.js';
import { SettingsManager } from '../settings.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import type { HouseId, HouseUserData } from '../types.js';
import { houseTitle, type TreeHouse } from '../houses.js';
import {
    confirmHouse, fetchHouse, houseCache, houseFeature, housePicture, houseStatus, houseWindow, requestHouseExtend, requestHouseFamilyCheck,
    requestHouseFamilyFind, requestHouseStory, type HouseExtendDir, type HouseFamilyFindResult, type HouseHolder, type HouseListRow, type HouseResearch, type HouseResident, type HouseStoryWriteResult, type HouseWriteResult,
} from '../house-bridge.js';
import {
    houseImportLink, researchBridgeMark, researchHypothesisRef, researchLinkMark, type ResearchStoryDo,
} from '../research-link.js';
import type { PersonId } from '../types.js';
import { houseStoryTarget } from './story-compare-ui.js';
import { announcedResearchScheme } from '../research-device.js';
import {
    buildHousePage, buildHousePageDocument, housePageFileName, housePageNames, housePageSectionId, housePageSections, housePortraitCredit, housePortraitSourceUrl,
    houseShownPoint, houseWantsPortrait, type HousePageApp, type HousePageSectionKey,
} from '../house-page.js';
import { screenshotOs } from './misc.js';
import { housePortraitShown, pictureHost } from '../house-portrait-candidates.js';
import { fetchThumb, fileUrl } from '../materials.js';
import { openImageViewer } from './image-viewer.js';
import { regionFocus } from '../photo-regions.js';
import { poolKeyOf, remoteThumbSha } from '../image-ref.js';
import { imageUrlNow, startImageHydrator } from '../image-src.js';
import { HOUSE_PAGE_CSS } from '../house-page-css.js';
import { HOUSES_GALLERY_CSS } from '../houses-gallery-css.js';
import { HOUSES_GALLERY_ID } from './houses-gallery-ui.js';
import { PERSON_PAGE_CSS } from '../person-page-css.js';
import { appFontFaceCss, POSTER_SERIF_FACES } from '../poster-fonts.js';
import { houseStateHtml, withRevealed } from './house-state-ui.js';
import { houseScopeLeft, houseScopeMeta } from './house-scope-view.js';
import { houseMaterialError } from './house-material-ui.js';
import { writeRefusedText } from './house-write-said.js';
import { HOUSE_ADD_ID } from './house-add-ui.js';
import { HOUSE_SAME_ID } from './house-same-ui.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { runBusy } from './busy.js';
import { researchSendMode } from './research-sync-ui.js';
import { joinSaid } from '../research-write-held.js';
import { WEB_PICTURE_PARALLEL, WEB_PICTURE_TIMEOUT_MS, embedWebPictures, webPictureSources } from '../web-pictures.js';
import { keepRedrawFocus } from './redraw-focus.js';
import { mountHouseMap, resetHouseMapState } from './house-map-ui.js';
import { bridgeStoredPictureDeps, houseStoredPictureShas, loadHouseStoredPictures, storedPictureLookup } from '../house-stored-pictures.js';
import { poolRefIds } from '../image-expand.js';
import { withImagesWhole } from '../page-images.js';
import { houseShotRequests, prepareHouseShots } from './house-map-shots.js';
import { HOUSE_SHOT_TIMEOUT_MS, type HouseMapShots } from '../house-map-shot.js';
import { uiModule } from './module.js';
import { pairRefusedStep } from './conflict-decide-ui.js';
import { conflictPairView, type ConflictPairStep } from '../research-conflict-card.js';
import { normalizeModal } from './modal-skeleton.js';
import { bindPrivacyBlock, privacyBlockHtml, privacyBlockMode } from './privacy-block.js';
import { bindOutputSwitches, outputSwitchHtml, outputSwitchOn } from './output-switch.js';
import { houseOutputFilter, houseOutputPeople, housePrivacyContext } from '../house-privacy.js';
import type { PrivacyMode } from '../privacy.js';
import { PASTE_FIELDS, pastedImage } from './portrait-editor.js';
import {
    houseFamilyDay, houseFamilyFindRows, houseFamilyNothingHolds, loadHouseFamilyNothing, saveHouseFamilyNothing,
} from '../house-family-find.js';
import { formatPlaceDate } from '../place-identity.js';
import { giftFileHasHousePictures, giftFileHousePicture, giftFileHouseResearch } from '../gift-file-research.js';
import { houseViewerPictureCame } from './house-viewer-list.js';
import { canListItems } from './item-list-add.js';
import { houseListsInSheet, openHouseListFlyout, openHouseListSheet } from './house-list-ui.js';
import { houseAlertSymsHtml, openHouseAlertPanel } from './house-alert-ui.js';
import { closeHeadMenu } from './table-view/table-headmenu.js';

export const HOUSE_PAGE_ID = 'house-page-modal';
/** The small dialog of Save HTML (spec 151 §7). */
export const HOUSE_SAVE_ID = 'house-save-modal';

/** What the dialog of Save HTML chose (spec 151 §7, spec 145 T8, T10). */
export interface HouseSaveChoice {
    privacy: PrivacyMode;
    webPhotos: boolean;
    location: boolean;
}
const CSS_ID = 'house-page-css';
const PERSON_CSS_ID = 'person-page-css';

function esc(text: string): string {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

interface PageState {
    id: HouseId;
    parent: string | null;
    userChange: () => void;
    /** The name after the farm being written (the redraw keeps the field). */
    editingName: boolean;
    /** A section to show once it is drawn (What waits opens the page at the story, spec 145 T4). */
    section?: HousePageSectionKey;
    /** The street snapshot's folded steps ("How it works") opened by the person (spec 145 T28 §6): kept over a redraw. */
    streetHowOpen?: boolean;
    /** ⌘V / Ctrl+V of a picture on the page (spec 145 T28 §3). */
    onPaste: (e: ClipboardEvent) => void;
    /** The row off the tree whose detail is open (spec 145 T34 §2): one at a time, kept over a redraw. */
    openRow?: string;
    /** All the sources not gone through yet are shown (spec 210 §5), not the first three only. */
    unpassedOpen?: boolean;
}

let page: PageState | null = null;

/** How long a rejected "maybe family" waits for its Undo before it goes to the research (spec 145 T34 §2). */
const FAMILY_REJECT_UNDO_MS = 6000;
/** Hypotheses of houses rejected here: waiting for their Undo, or sent (until the research's detail says so). */
const familyRejected = new Set<string>();
/**
 * The pairing a rejection waits for (1221): the research decides in the app and this page is not paired with it (or
 * its pairing no longer holds) — paired first, as a hypothesis' card does it, then rejected. One at a time.
 */
let familyPair: { houseId: string; rowId: string; hyp: string; step: ConflictPairStep } | null = null;

/**
 * "Add to the tree…" of a row off the tree (spec 145 T34 §3): the house, the row and the house's research. Wired by
 * the add-to-tree dialog (`setHouseFamilyAdd`); none: the button does nothing.
 */
export type HouseFamilyAdd = (house: TreeHouse, row: HouseHolder | HouseResident, research: HouseResearch) => void;
let familyAdd: HouseFamilyAdd | null = null;

/** The add-to-tree dialog takes "Add to the tree…" of the house page's rows (spec 145 T34 §3). */
export function setHouseFamilyAdd(run: HouseFamilyAdd | null): void {
    familyAdd = run;
}

/** The research's items of the open page ⋯ by their key (houseMenuResearchItems), run on a click. */
const pageMenuRuns = new Map<string, () => void>();
/** The house's lists stand beside the open ⋯ menu (spec 191 §3). */
let menuListsOpen = false;

/**
 * The research's stored pictures of houses for The building (spec 145 T14 §6): their previews from the bridge as blob
 * URLs, by the bridge and the SHA-256; null while one comes or when it did not come.
 */
const storedPictures = { base: '', urls: new Map<string, string | null>() };
/** What opened the dialog of Save HTML (the focus goes back to it). */
let houseSaveOpener: HTMLElement | null = null;
/** The research's results of houses read for the page: by key, with the list's rev they were read for. */
const read = new Map<string, { rev: string; house: HouseResearch }>();
const loading = new Set<string>();

/** This device's storage for a house's "nothing new" of its family search (none where there is no window). */
function familyNothingStorage(): Storage | null {
    try { return window.localStorage; } catch { return null; }
}

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function overlayEl(): HTMLElement | null {
    return document.getElementById(HOUSE_PAGE_ID);
}

/** The page's content CSS (the person page's and the house's), once into the app document (also the town walk's street row). */
export function ensureHousePageCss(): void {
    if (!document.getElementById(CSS_ID)) {
        const style = document.createElement('style');
        style.id = CSS_ID;
        // The person page's rules come with it when that page was never opened (its own id keeps them once).
        // The house gallery's page (spec 145 T29) is drawn with the same rules and its own.
        style.textContent = (document.getElementById(PERSON_CSS_ID) ? '' : PERSON_PAGE_CSS) + HOUSE_PAGE_CSS + HOUSES_GALLERY_CSS;
        document.head.appendChild(style);
    }
}

export const housePageMethods = uiModule({
    /** Is the house page open? */
    isHousePageOpen(): boolean {
        return !!overlayEl();
    },

    /** Open the page of a house of the tree (its id or a number joined into it): false when the tree has no such house. */
    openHousePage(id: string, parent?: string, opts: { section?: HousePageSectionKey } = {}): boolean {
        const house = this.treeHouseOf(id);
        if (!house) return false;
        const keepParent = page?.parent ?? null;
        this.closeHousePage({ restore: false });
        ensureHousePageCss();
        const P = strings.houses.page;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active modal-overlay--page';
        overlay.id = HOUSE_PAGE_ID;
        overlay.innerHTML = `
            <div class="modal modal--page house-page" role="dialog" aria-modal="true" aria-labelledby="hp-title" data-skeleton="skip">
                <header class="pp-head">
                    <button type="button" class="pp-back hp-back"><span class="pp-back-arrow" aria-hidden="true">‹</span><span class="pp-back-name">${esc(strings.houses.title)}</span></button>
                    <div class="pp-titles"><h2 id="hp-title"></h2><span class="pp-sub"></span></div>
                    <span class="pp-mtitle" aria-hidden="true"><span class="pp-mname"></span></span>
                    <button type="button" class="pp-hbtn pp-save">${esc(P.save)}</button>
                    <button type="button" class="pp-hbtn pp-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(P.more)}">⋯</button>
                    <button type="button" class="pp-close" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </header>
                <div class="pp-menu" role="menu" aria-label="${esc(P.more)}" hidden></div>
                <div class="pp-body" tabindex="-1"></div>
            </div>`;
        document.body.appendChild(overlay);

        // The dialog it was opened over hides and comes back on close (the Houses window, Places).
        const under = parent ?? keepParent;
        const parentId = under && (under === keepParent || document.getElementById(under)?.classList.contains('active')) ? under : null;
        if (parentId) {
            if (!this.dialogStack.includes(parentId)) this.pushDialog(parentId);
            this.closeDialogById(parentId);
        }
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSE_PAGE_ID);
        this.pushDialog(HOUSE_PAGE_ID);
        // Opened from the house gallery (spec 145 T29 §6): "‹ House gallery" goes back to it.
        if (parentId === HOUSES_GALLERY_ID) {
            const back = overlay.querySelector<HTMLElement>('.pp-back-name');
            if (back) back.textContent = strings.houses.gallery.title;
        }

        let queued = false;
        const userChange = (): void => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => {
                queued = false;
                if (overlayEl()) this.renderHousePage();
            });
        };
        const onPaste = (e: ClipboardEvent): void => this.onHousePagePaste(e);
        page = { id: house.id, parent: parentId, userChange, onPaste, editingName: false, ...(opts.section ? { section: opts.section } : {}) };
        window.addEventListener('strom:user-change', userChange);
        document.addEventListener('paste', onPaste);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) { this.closeHousePage(); return; }
            this.onHousePageClick(e);
        });
        overlay.addEventListener('keydown', (e) => this.onHousePageKey(e));
        // The code of a rejection's pairing (1221) kept as typed across the page's redraws.
        overlay.addEventListener('input', (e) => {
            if (e.target instanceof HTMLInputElement && e.target.matches('.hp-dt-pair input[data-pair-code]')) this.houseFamilyPairTyped(e.target);
        });
        // "How it works" opened or folded (spec 145 T28 §6): `toggle` does not bubble, so caught on its way down.
        overlay.addEventListener('toggle', (e) => {
            const d = e.target;
            if (page && d instanceof HTMLDetailsElement && d.classList.contains('hps-how')) page.streetHowOpen = d.open;
        }, true);
        this.houseStatesSync();
        this.renderHousePage();
        // The body takes the focus, unless the map's point being moved took it (the Map tab's Move the point).
        const body = overlay.querySelector<HTMLElement>('.pp-body');
        if (!body?.contains(document.activeElement)) body?.focus({ preventScroll: true });
        return true;
    },

    /** Close the page; the dialog it was opened over comes back (unless `restore` is false). */
    closeHousePage(opts: { restore?: boolean } = {}): void {
        const overlay = overlayEl();
        const was = page;
        if (was) {
            window.removeEventListener('strom:user-change', was.userChange);
            document.removeEventListener('paste', was.onPaste);
        }
        page = null;
        resetHouseMapState();
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSE_PAGE_ID);
        overlay?.remove();
        if (!was?.parent) return;
        if (opts.restore === false) return;
        this.openDialogById(was.parent);
        if (was.parent === 'houses-modal') this.refreshHousesWindow();
        // Back in the house gallery (spec 145 T29 §6): at the same place, the house's tile selected.
        if (was.parent === HOUSES_GALLERY_ID) this.housesGalleryReturn(was.id);
    },

    /**
     * ⌘V / Ctrl+V of a picture on the house's page (spec 145 T28 §3): "Use as portrait?" with it. Only with the page on
     * top (no editor, no ⋯ menu), not in a field (a name, a note keep their text), only where the portrait can change;
     * a paste without a picture does nothing (no toast).
     */
    onHousePagePaste(e: ClipboardEvent): void {
        const house = page && this.treeHouseOf(page.id);
        if (!house || this.dialogStack[this.dialogStack.length - 1] !== HOUSE_PAGE_ID) return;
        if (document.querySelector('.crop-overlay')) return;
        const menu = overlayEl()?.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden) return;
        if (e.target instanceof Element && e.target.closest(PASTE_FIELDS)) return;
        if (!this.housePortraitCanEdit(house.id)) return;
        const picture = pastedImage(e);
        if (!picture) return;
        e.preventDefault();
        void this.pasteHouseStreet(house.id, picture);
    },

    /** Escape: the ⋯ menu first, the name being written next, then the window. False: not the page's. */
    housePageEscape(topId: string | undefined): boolean {
        if (topId === HOUSE_SAVE_ID) { this.closeHouseSaveDialog(); return true; }
        if (topId === HOUSE_ADD_ID) { this.closeHouseAddDialog(); return true; }
        if (topId === HOUSE_SAME_ID) { this.closeHouseSameDialog(); return true; }
        if (topId !== HOUSE_PAGE_ID) return false;
        const menu = overlayEl()?.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden) { this.closeHousePageMenu(true); return true; }
        if (page?.editingName) {
            page.editingName = false;
            this.renderHousePage();
            overlayEl()?.querySelector<HTMLElement>('.hp-name-edit')?.focus();
            return true;
        }
        // An open row's detail (spec 145 T34 §2): closed, the focus back on the row's name.
        if (page?.openRow) {
            // A rejection's pairing in it ends with it (1221).
            if (familyPair?.rowId === page.openRow) familyPair = null;
            this.toggleHouseRow(page.openRow);
            return true;
        }
        this.closeHousePage();
        return true;
    },

    /** The list of the research changed, or the tree did: the open page is drawn again. */
    refreshHousePage(): void {
        if (overlayEl() && page && !page.editingName) this.renderHousePage();
    },

    /**
     * An automatic portrait came (spec 145 T14 §3): on the open page of that house only its header is drawn again
     * (13. 12.: the whole page closed an open ⋯ and lost what was being done); its row in the Houses list as before.
     */
    housePortraitAutoCame(id: HouseId): void {
        if (overlayEl() && page?.id === id && !page.editingName) this.renderHousePage(true);
        this.housesListPortraitChanged(id);
    },

    /**
     * The research's whole result of a house (read once per list rev; the page redraws when it comes), null none.
     * `fetch` false: only what is read already, nothing asked of the bridge (many houses at once: a read a house
     * queued their request behind 100+ reads, 1220-app-145-t31-hromadne).
     */
    housePageResearch(house: TreeHouse, fetch = true, then?: () => void): HouseResearch | null {
        const b = this.houseResearchBridge();
        // A gift's app file (1220): the result it carries, as the package showed it.
        if (!b) return giftFileHouseResearch(house.id);
        const row = this.houseResearchRow(house);
        if (!row) return null;
        const rev = this.houseStatesRev();
        const got = read.get(row.key);
        if (got && got.rev === rev) return got.house;
        if (fetch && !loading.has(row.key)) {
            loading.add(row.key);
            void fetchHouse(b.base, row.key).then(r => {
                loading.delete(row.key);
                if (!r.ok) return;
                read.set(row.key, { rev, house: r.house });
                if (page?.id === house.id) this.refreshHousePage();
                then?.();
            });
        }
        // A result the bridge read for another view (the Map tab's houses) serves until this one comes.
        return got?.house ?? houseCache(b.base).get(row.key) ?? this.houseResearchRead(house);
    },

    /**
     * The research's results of several houses read ahead (a slideshow of houses, spec 056), one after another so
     * that what a person asks for meanwhile never queues behind them. Those read already are not asked for; the
     * reading ends with a bridge that does not answer, or when `wanted` says no. How many came.
     */
    async readHousesAhead(ids: readonly string[], wanted: () => boolean): Promise<number> {
        const base = this.houseResearchBridge()?.base;
        if (!base) return 0;
        // The research's list not read yet (no view of houses opened).
        if (!this.houseStatesRev()) await this.loadHouseStates();
        const houses = new Map(treeHouses().map(h => [h.id as string, h]));
        let came = 0;
        for (const id of ids) {
            if (!wanted() || this.houseResearchBridge()?.base !== base) break;
            const house = houses.get(id);
            const row = house && this.houseResearchRow(house);
            if (!row || loading.has(row.key)) continue;
            const rev = this.houseStatesRev();
            if (read.get(row.key)?.rev === rev) continue;
            loading.add(row.key);
            const r = await fetchHouse(base, row.key).finally(() => loading.delete(row.key));
            if (r.ok) { read.set(row.key, { rev, house: r.house }); came++; }
            else if (r.code === 'network' || r.code === 'timeout') break;
        }
        return came;
    },

    /**
     * Whether a house of the tree has a story (spec 145 T4, `house.story`), a draft too: approval protects a text
     * from being rewritten, it never decides whether it shows. From the detail the bridge read, else read once per
     * list rev, the list first when none is read (`then` when a story came); false without the bridge or the feature.
     */
    houseHasStory(id: string, then?: () => void): boolean {
        const b = this.houseResearchBridge();
        if (!b) return giftFileHouseResearch(id)?.story?.status != null;
        if (!houseFeature(b.features, 'house.story')) return false;
        const house = this.treeHouseOf(id);
        if (!house) return false;
        const row = this.houseResearchRow(house);
        if (!row) {
            // The research's list not read yet (no view of houses opened): read it, then the house's detail.
            if (then && !this.houseStatesRev()) void this.loadHouseStates().then(() => { if (this.houseResearchRow(house)) then(); });
            return false;
        }
        const rev = this.houseStatesRev();
        const got = read.get(row.key);
        if (got && got.rev === rev) return got.house.story?.status != null;
        if (!loading.has(row.key)) {
            loading.add(row.key);
            void fetchHouse(b.base, row.key).then(r => {
                loading.delete(row.key);
                if (!r.ok) return;
                read.set(row.key, { rev, house: r.house });
                if (page?.id === house.id) this.refreshHousePage();
                if (r.house.story?.status != null) then?.();
            });
        }
        const known = got?.house ?? houseCache(b.base).get(row.key) ?? this.houseResearchRead(house);
        return known?.story?.status != null;
    },

    /**
     * Draw the page of the open house, its scroll kept. `portraitOnly` (an automatic portrait come, spec 145 T14):
     * only its header with the portrait drawn again — an open ⋯, a focus or a section being read stay as they are.
     */
    renderHousePage(portraitOnly = false): void {
        const overlay = overlayEl();
        if (!overlay || !page) return;
        const house = this.treeHouseOf(page.id);
        if (!house) { this.closeHousePage(); return; }
        page.id = house.id;
        const lang = getCurrentLanguage();
        const P = strings.houses.page;
        const H = strings.houses;
        const data = DataManager.getData();
        const b = this.houseResearchBridge();
        const row = b ? this.houseResearchRow(house) : null;
        const research = this.housePageResearch(house);
        const canEdit = !DataManager.housesReadOnly();
        const materialActions = b ? [
            houseFeature(b.features, 'house.material')
                ? `<button type="button" class="hp-mini house-attach">${esc(H.attach)}</button>` : '',
            houseFeature(b.features, 'house.import')
                ? `<button type="button" class="hp-mini house-import">${researchActionLabel(H.import, researchLinkMark('house', { houseDo: 'import' }))}</button>` : '',
        ].join('') : '';
        if (b) this.houseRecheckKnown(house);
        const stateHtml = b ? houseStateHtml(this.houseStateRow(house), { lang, answer: true, unknown: this.houseResearchUnknown(house) })
            + this.houseFamilyNothingHtml(house, research) + this.houseActionHtml(house) : '';
        const layers = b ? houseStatus(this.researchStatusOf(b.researchId))?.layers ?? [] : [];
        // Attach material… under a look not known (spec 145 T1): the same action, only for a tree that can be changed.
        const lookAttach = b && canEdit && houseFeature(b.features, 'house.material')
            ? `<button type="button" class="hp-mini house-attach">${esc(H.attach)}</button>` : '';
        // The story's decisions (spec 145 T4): a draft approved in the research, a new version compared here.
        const story = research?.story;
        const storyHere = story?.status === 'draft' && research?.id ? this.deviceStoryOf({ house: research.id }) : null;
        const storyApprove = storyHere
            ? `<button type="button" class="hp-mini hp-mini--primary" data-hp-act="story-approve-here">${esc(strings.deviceStory.approveOpen)}</button>`
            : story?.status === 'draft' && this.houseStoryUrl(research, 'final')
            ? `<button type="button" class="hp-mini hp-mini--primary" data-hp-act="story-approve">${researchActionLabel(strings.research.approveStory, researchLinkMark('story'))}</button>` : '';
        const storyCompare = story?.status === 'final' && story.draft
            ? `<button type="button" class="hp-mini" data-hp-act="story-compare">${esc(strings.story.compare)}</button>` : '';
        // "Show in Materials ›" (spec 145 T9 §8): the Materials window on this house, with a research that says its files.
        const materialsLink = this.materialsHousesOn()
            ? `<button type="button" class="pp-act" data-hp-act="materials">${esc(P.showInMaterials)}</button>` : '';
        // The house's portrait (spec 145 T14 §1): "Add house portrait…" in the header where there is something to cut it from.
        const portraitEdit = this.housePortraitCanEdit(house.id);
        // Without one: the research's picture until it has it (spec 145 T38), only shown.
        const user = this.housesShownOf()(house);
        const pickModel = portraitEdit && !user?.portrait ? this.housePortraitPickerModel(house.id) : null;
        const portraitPick = !!pickModel && (housePortraitShown(pickModel).length > 0 || pickModel.researchOnly > 0);
        if (user?.portrait && poolKeyOf(user.portrait)) startImageHydrator(document);
        // "House gallery ›" under the portrait (spec 145 T29 §6): not on a page opened from the gallery.
        const galleryLink = user?.portrait && page.parent !== HOUSES_GALLERY_ID
            ? `<button type="button" class="pp-act pp-portrait-link hp-gal-link" data-hp-act="gallery">${esc(strings.houses.gallery.houseLink)}</button>` : '';
        // A row off the tree that may be family (spec 145 T34 §2) and the house's window in time (T35 §6).
        const agentOk = (action: 'house-family-check' | 'house-extend' | 'house-reread'): boolean => researchBridgeMark(action) !== 'none';
        const family: HousePageApp['family'] = b && (houseFeature(b.features, 'house.family') || houseFeature(b.features, 'house.residentSame')) ? {
            canAct: canEdit,
            agent: houseFeature(b.features, 'house.familyCheck') && agentOk('house-family-check'),
            link: houseFeature(b.features, 'house.residentLink'),
            same: houseFeature(b.features, 'house.residentSame'),
            inResearchCard: (pid: PersonId, h: string) => (DataManager.getPerson(pid)?.research?.hypotheses ?? [])
                .some(x => researchHypothesisRef(x.id) === h),
            rejected: familyRejected,
            reject: ['here', 'device', 'pair'].includes(this.researchDecideMode('hypothesis')),
            pairHtml: (hyp: string) => (familyPair?.houseId === house.id && familyPair.hyp === hyp ? this.houseFamilyPairHtml(familyPair) : ''),
        } : undefined;
        const houseWin: HousePageApp['window'] = b && houseFeature(b.features, 'house.window')
            ? { canExtend: canEdit && houseFeature(b.features, 'house.extend') && agentOk('house-extend') } : undefined;
        const contradiction: HousePageApp['contradiction'] = b && canEdit && houseFeature(b.features, 'house.reread')
            ? { reread: agentOk('house-reread'), settle: true } : undefined;
        // The sources not gone through for the house yet (spec 210 §5): of a researched house, as the research says them.
        const scope = b && houseFeature(b.features, 'house.request.scope') && research?.scope?.default !== 'all' ? research?.scope : undefined;
        const unpassed: HousePageApp['unpassed'] = scope ? {
            region: scope.region?.name ?? '', open: !!page.unpassedOpen, running: !!scope.running,
            rows: houseScopeLeft(scope).map(s => ({ text: s.text, ...(s.lang ? { lang: s.lang } : {}), meta: houseScopeMeta(s, new Date()) })),
            // Also of a followed tree, as in the header: asking the research changes nothing in the tree.
            actionHtml: !scope.running ? this.houseActionHtml(house) : '',
        } : undefined;
        const shownData = user === data.houses?.[house.id] ? data : { ...data, houses: { ...data.houses, [house.id]: user! } };
        const body = buildHousePage(shownData, house, research, 'app', {
            lang, now: new Date(), research: !!b, state: row?.state ?? null, locationTask: this.houseShownRow(house)?.look === 'location', layers, look: !!b && houseFeature(b.features, 'house.look'),
            ...(galleryLink ? { galleryLinkHtml: galleryLink } : {}),
            app: {
                alertSymsHtml: houseAlertSymsHtml(house.id),
                stateHtml, materialActionsHtml: materialActions, lookAttachHtml: lookAttach, materialsLinkHtml: materialsLink, canEdit,
                canConfirm: canEdit && !!b && houseFeature(b.features, 'house.confirm'),
                storyApproveHtml: storyApprove, storyCompareHtml: storyCompare,
                portraitPick,
                ...(b ? { lookTake: this.houseLookTake(b.features, row, canEdit) } : {}),
                ...(b ? { portraitFind: this.houseLookFind(b.features, row) } : {}),
                ...((street) => street ? { street } : {})(this.houseStreetOffer(house)),
                ...(b ? { materialThumb: (sha: string) => this.houseStoredPicture(b.base, sha, 128) } : {}),
                materialFocus: (m) => { const f = this.houseMaterialFrame(house.id, m); return f ? regionFocus(f) : null; },
                ...(family ? { family, ...(page.openRow ? { openRow: page.openRow } : {}) } : {}),
                ...(houseWin ? { window: houseWin } : {}),
                ...(contradiction ? { contradiction } : {}),
                ...(unpassed ? { unpassed } : {}),
            },
            ...(b ? { storedPicture: (sha: string) => this.houseStoredPicture(b.base, sha) }
                : !b && giftFileHasHousePictures() ? { storedPicture: giftFileHousePicture } : {}),
        });
        if (portraitOnly) {
            const scroller = overlay.querySelector<HTMLElement>('.pp-body');
            const tpl = document.createElement('template');
            tpl.innerHTML = body;
            const fresh = tpl.content.querySelector('#hp-sec-facts');
            const old = scroller?.querySelector('#hp-sec-facts');
            if (fresh && old && !page.editingName) {
                old.replaceWith(fresh);
                return;
            }
        }
        const sections = housePageSections(body, lang);
        const toc = sections.length >= 3
            ? `<nav class="pp-toc" aria-label="${esc(strings.personPage.toc)}"><div class="pp-toc-h">${esc(strings.personPage.toc)}</div><ol>`
                + sections.map(s => `<li><a class="pp-toc-link sel-tab" data-sel-dir="side" href="#${esc(s.id)}" data-pp-toc="${esc(s.id)}"><span class="sel-l" data-label="${esc(s.label)}">${esc(s.label)}</span></a></li>`).join('')
                + '</ol></nav>'
            : '';
        // The number kept to its marker in the header too (houseTitle; designer's round 2, question 18).
        const title = houseTitle(house);
        const name = data.houses?.[house.id]?.name ?? house.name ?? research?.name ?? '';
        (overlay.querySelector('#hp-title') as HTMLElement).textContent = title;
        (overlay.querySelector('#hp-title') as HTMLElement).title = title;
        // The name, and the mark "Research off" after it (spec 172 §4): kept across redraws (its state and focus).
        const sub = overlay.querySelector('.pp-sub') as HTMLElement;
        const badge = sub.querySelector<HTMLElement>(':scope > .research-live--badge')
            ?? this.researchLiveBadgeSlot(DataManager.getCurrentTreeId() ?? '', strings.houses.page.researchOffWhy);
        sub.textContent = name;
        badge.classList.toggle('is-inline', !!name);
        sub.appendChild(badge);
        (overlay.querySelector('.pp-mname') as HTMLElement).textContent = title;
        // An open ⋯ stays open over a redraw (a picture or a state come meanwhile), its items drawn again and the
        // focus on the same item (13. 12.: it closed when the automatic portrait came).
        const menu = overlay.querySelector<HTMLElement>('.pp-menu');
        const menuOpen = !!menu && !menu.hidden;
        const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const menuFocus = menuOpen && menu.contains(prevFocus) ? prevFocus?.dataset.hpMenu ?? null : null;
        this.closeHousePageMenu(false, true);
        const scroller = overlay.querySelector('.pp-body') as HTMLElement;
        const top = scroller.scrollTop;
        const restoreFocus = keepRedrawFocus(scroller);
        scroller.innerHTML = `<div class="pp-layout">${toc}${body}</div>`;
        scroller.scrollTop = top;
        if (menuOpen) {
            this.toggleHousePageMenu(house);
            const again = menuFocus ? menu.querySelector<HTMLElement>(`[data-hp-menu="${CSS.escape(menuFocus)}"]`) : null;
            if (again) again.focus();
            else if (!menuFocus && prevFocus?.isConnected) prevFocus.focus({ preventScroll: true });
        }
        mountHouseMap(scroller, {
            houseId: house.id,
            onSave: (p) => { void this.saveHousePoint(house, p, 'manual'); },
            onConfirm: () => { void this.saveHousePoint(house, null, 'confirmed'); },
            redraw: () => this.renderHousePage(),
        });
        restoreFocus();
        if (page.editingName) this.startHouseNameEdit();
        // The section asked for, once the research's result drew it.
        const want = page.section ? scroller.querySelector<HTMLElement>(`#${housePageSectionId(page.section)}`) : null;
        if (want) {
            delete page.section;
            want.scrollIntoView({ block: 'start' });
        }
    },

    /**
     * Taking the house's picture over in The building (spec 145 T14 §9): only with `house.takePicture` (on a device
     * only where it may); the live task of the take-over from the house's row, else the button (a tree that can be
     * changed, no picture stored yet). Undefined: the research cannot take pictures over.
     */
    /**
     * Looking up the house's portrait in The building (spec 145 T15): only with `house.findPicture`; the live search
     * from the house's row, else "Portrait not found" after a search that found nothing (the street view and Paste
     * snapshot… are under the header's facts, spec 145 T28 §2).
     */
    houseLookFind(features: readonly string[], row: HouseListRow | null): HousePageApp['portraitFind'] {
        if (!houseFeature(features, 'house.findPicture')) return undefined;
        const look = row?.lookState;
        if (look?.find && look.task) return { state: look.task === 'running' ? 'running' : 'queued' };
        return {};
    },

    /**
     * The street view offered on the house's page (spec 145 T28 §2, §6, with or without a research, O2): a tree that
     * can be changed and a house with a point. The steps open on a house without a portrait or with the view from
     * above alone, else folded ("How it works": a street snapshot or another photo, which a paste then replaces).
     * A tree that cannot be changed: the links alone (T38). Undefined: no row (a house without a point).
     */
    houseStreetOffer(house: TreeHouse): HousePageApp['street'] {
        const data = DataManager.getData();
        if (!houseShownPoint(data, house, this.housePageResearch(house) ?? this.houseResearchRead(house))) return undefined;
        if (!this.housePortraitCanEdit(house.id)) {
            // One followed live that would stay read-only after following ends (locked, newer) offers no way out.
            const followed = DataManager.isLiveFollowing() && !DataManager.isReadOnly() && !DataManager.isTreeLocked({ exceptFollow: true });
            return { how: 'closed', os: screenshotOs(), linksOnly: followed ? 'followed' : 'readOnly' };
        }
        const user = data.houses?.[house.id];
        const how = !user?.portrait || user.portraitSource?.view === 'map' ? 'open' : 'closed';
        return { how, os: screenshotOs(), ...(how === 'closed' && page?.id === house.id && page.streetHowOpen ? { howOpen: true } : {}) };
    },

    houseLookTake(features: readonly string[], row: HouseListRow | null, canEdit: boolean): HousePageApp['lookTake'] {
        if (!houseFeature(features, 'house.takePicture')) return undefined;
        const look = row?.lookState;
        if (look?.picture && look.task) return { state: look.task === 'running' ? 'running' : 'queued' };
        if (!canEdit || housePicture(features, row)) return {};
        return { button: `<button type="button" class="hp-mini" data-hp-act="take-picture">${researchBridgeActionLabel(strings.houses.portrait.take, 'house-picture')}</button>` };
    },

    /**
     * The research's stored picture of a house for its page (§6): its preview of 512 px from the bridge, read once
     * (the page redraws when it comes); null while it comes or when it did not.
     */
    houseStoredPicture(base: string, sha: string, size: 128 | 512 = 512): string | null {
        if (storedPictures.base !== base) {
            for (const url of storedPictures.urls.values()) if (url) URL.revokeObjectURL(url);
            storedPictures.base = base;
            storedPictures.urls.clear();
        }
        // A material's small preview (spec 145 T15, House materials) apart from the stored picture's.
        const key = size === 512 ? sha.toLowerCase() : `${sha.toLowerCase()}@${size}`;
        if (storedPictures.urls.has(key)) return storedPictures.urls.get(key) ?? null;
        storedPictures.urls.set(key, null);
        void fetchThumb(base, sha.toLowerCase(), size).then(r => {
            if (!r.ok || storedPictures.base !== base) return;
            storedPictures.urls.set(key, URL.createObjectURL(r.value));
            this.refreshHousePage();
            // The house gallery's viewer showing the house's pictures (spec 145 T32).
            houseViewerPictureCame();
        });
        return null;
    },

    /**
     * The house's portrait large (spec 145 T14 §6): the viewer with Portrait | Whole picture (the whole one from the
     * own photo the tree keeps, else the research's file over the bridge) and the picture's source in its corner.
     */
    zoomHousePortrait(house: TreeHouse, el: HTMLElement): void {
        const user = this.housesShownOf()(house);
        // The research's picture in place of a portrait: from its address in this window (none yet: nothing to enlarge).
        const portrait0 = user?.portrait && remoteThumbSha(user.portrait) ? imageUrlNow(user.portrait) : user?.portrait;
        if (!user || !portrait0) return;
        const src = user.portraitSource;
        const b = this.houseResearchBridge();
        const whole = user.photo
            ?? (src?.from.kind === 'research' && b ? fileUrl(b.base, src.from.sha) : null);
        const [portrait, wholeLabel] = strings.houses.portrait.zoomSwitch.split(' · ');
        const url = housePortraitSourceUrl(src);
        const text = housePortraitCredit(src, getCurrentLanguage());
        openImageViewer(portrait0, () => { if (el.isConnected) el.focus({ preventScroll: true }); }, undefined, whole, {
            labels: { portrait: portrait ?? strings.personPage.portrait, whole: wholeLabel ?? strings.personPage.wholePhoto },
            credit: text || url ? { text, ...(url ? { url, linkText: strings.houses.portrait.source(pictureHost(url)) } : {}) } : null,
        });
    },

    /** The view from above kept beside a street snapshot, large (spec 145 T28 §1, N2): the viewer with its source. */
    zoomHouseTopView(house: TreeHouse, el: HTMLElement): void {
        const user = DataManager.getData().houses?.[house.id];
        if (!user?.topView) return;
        const src = user.topViewSource;
        const url = housePortraitSourceUrl(src);
        const text = housePortraitCredit(src, getCurrentLanguage());
        openImageViewer(user.topView, () => { if (el.isConnected) el.focus({ preventScroll: true }); }, undefined, null, {
            credit: text || url ? { text, ...(url ? { url, linkText: strings.houses.portrait.source(pictureHost(url)) } : {}) } : null,
        });
    },

    onHousePageKey(e: KeyboardEvent): void {
        // Enter in a rejection's code field checks it, as the button beside it (1221).
        const code = e.target instanceof HTMLInputElement && e.target.matches('.hp-dt-pair input[data-pair-code]') ? e.target : null;
        if (code && e.key === 'Enter') {
            e.preventDefault();
            const house = page ? this.treeHouseOf(page.id) : null;
            if (house) void this.houseFamilyPairCode(house, code.value);
            return;
        }
        const menu = overlayEl()?.querySelector<HTMLElement>('.pp-menu');
        if (!menu || menu.hidden) return;
        const items = [...menu.querySelectorAll<HTMLElement>('.pp-menu-item')].filter(el => el.getClientRects().length > 0);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            e.stopPropagation();
            const at = items.indexOf(document.activeElement as HTMLElement);
            const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
                : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[to]?.focus();
        }
        const at = document.activeElement;
        if (e.key === 'ArrowRight' && page && at instanceof HTMLElement && at.matches('.pp-menu .menu-submenu-row')) {
            e.preventDefault();
            e.stopPropagation();
            const house = this.treeHouseOf(page.id);
            if (house) this.openHousePageLists(house, at);
        }
    },

    /** A source of the list shown from a row's number: scrolled to, flashed 1.6 s, "Back to the row" in it (one at a time). */
    showHousePageSource(overlay: HTMLElement, cite: HTMLAnchorElement): void {
        const id = (cite.getAttribute('href') ?? '').slice(1);
        const src = id ? overlay.querySelector<HTMLElement>(`#${CSS.escape(id)}`) : null;
        if (!src) return;
        overlay.querySelectorAll('.hp-sr-back').forEach(b => b.remove());
        const row = cite.closest<HTMLElement>('tr[id^="hp-row-"]');
        if (row) {
            const back = document.createElement('button');
            back.type = 'button';
            back.className = 'hp-sr-back';
            back.dataset.back = row.id;
            back.dataset.src = id;
            back.textContent = strings.houses.page.citeBack;
            src.appendChild(back);
        }
        src.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
        src.classList.remove('is-flash');
        void src.offsetWidth;
        src.classList.add('is-flash');
        const done = (): void => src.classList.remove('is-flash');
        src.addEventListener('animationend', done, { once: true });
        // Without motion there is no animation to end.
        if (reducedMotion()) window.setTimeout(done, 1600);
    },

    onHousePageClick(e: MouseEvent): void {
        const target = e.target as HTMLElement;
        const overlay = overlayEl();
        if (!overlay || !page) return;
        const house = this.treeHouseOf(page.id);
        if (!house) return;
        const menu = overlay.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden && !target.closest('.pp-menu') && !target.closest('.pp-more')) this.closeHousePageMenu(false);

        const syms = target.closest<HTMLElement>('[data-house-alert]');
        if (syms) { openHouseAlertPanel(this, syms); return; }
        // The header.
        if (target.closest('.pp-close')) { this.closeHousePage(); return; }
        if (target.closest('.hp-back')) { this.housePageBack(house); return; }
        if (target.closest('.pp-save')) { this.showHouseSaveDialog(house, target.closest<HTMLElement>('.pp-save')); return; }
        if (target.closest('.pp-more')) { this.toggleHousePageMenu(house); return; }
        const menuItem = target.closest<HTMLElement>('[data-hp-menu]');
        if (menuItem) { this.runHousePageMenu(house, menuItem.dataset.hpMenu ?? '', menuItem); return; }

        // The contents: scroll the body, never the location hash.
        const tocLink = target.closest<HTMLAnchorElement>('[data-pp-toc]');
        if (tocLink) {
            e.preventDefault();
            overlay.querySelector<HTMLElement>(`#${CSS.escape(tocLink.dataset.ppToc ?? '')}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }
        // A row's source number (spec 145 T33): to its source in the list, flashed, with the way back to the row.
        const cite = target.closest<HTMLAnchorElement>('a.hp-cite');
        if (cite) {
            e.preventDefault();
            this.showHousePageSource(overlay, cite);
            return;
        }
        const back = target.closest<HTMLElement>('.hp-sr-back');
        if (back) {
            e.preventDefault();
            const row = overlay.querySelector<HTMLElement>(`#${CSS.escape(back.dataset.back ?? '')}`);
            back.remove();
            if (row) {
                row.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
                row.querySelector<HTMLElement>(`a.hp-cite[href="#${CSS.escape(back.dataset.src ?? '')}"]`)?.focus({ preventScroll: true });
            }
            return;
        }
        // A link inside the page to a section ("see What is not known").
        const inner = target.closest<HTMLAnchorElement>('a[href^="#hp-sec-"]');
        if (inner) {
            e.preventDefault();
            overlay.querySelector<HTMLElement>(inner.getAttribute('href')!)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }

        // The page's content.
        const person = target.closest<HTMLElement>('.hp-person[data-person-id]');
        if (person) {
            const id = person.dataset.personId ?? '';
            this.closeHousePage({ restore: false });
            this.closeHouseParents();
            this.focusFromMap(id);
            return;
        }
        const answer = target.closest<HTMLElement>('[data-hp-act="answer"], .house-answer');
        if (answer) {
            const q = answer.dataset.question;
            if (!q) return;
            this.answerHouseQuestion(q, () => {
                this.closeHousePage({ restore: false });
                this.closeHouseParents();
            });
            return;
        }
        const zoom = target.closest<HTMLElement>('[data-pp-zoom]');
        if (zoom) { this.zoomHousePortrait(house, zoom); return; }
        // A panorama opened at the house (spec 145 T15): the source of a snapshot pasted afterwards; the link goes on.
        const pano = target.closest<HTMLAnchorElement>('a[data-pano]');
        if (pano) { this.housePanoramaOpened(house.id, pano.dataset.pano ?? '', pano.href, pano.textContent?.replace(/\s*\u2197$/, '') ?? ''); return; }
        // A row off the tree (spec 145 T34 §2), or a linked one (T36): its name, or its label, opens or closes its detail.
        const ext = target.closest<HTMLElement>('.hp-ext-btn, .hp-ext-rl')?.closest('.hp-ext, .hp-lk')?.querySelector<HTMLElement>('.hp-ext-btn[data-hp-row]');
        if (ext) { this.toggleHouseRow(ext.dataset.hpRow ?? ''); return; }
        const act = target.closest<HTMLElement>('[data-hp-act]');
        if (act) { void this.housePageAct(house, act); return; }
        if (this.houseActionClick(target)) return;
        this.houseMaterialClick(target, house);
    },

    /** Leave the dialogs the page was opened over (to the tree, to the overview). */
    closeHouseParents(): void {
        if (document.getElementById('houses-modal')) this.closeHousesWindow(false);
        for (const id of [...this.dialogStack].reverse()) {
            if (id === 'places-modal') document.getElementById(id)?.remove();
            else this.closeFloatingDialog(id);
        }
        this.clearDialogStack();
    },

    /** "‹ Houses": back to the Houses window it came from, else the window on this house. */
    housePageBack(house: TreeHouse): void {
        const parent = page?.parent ?? null;
        if ((parent === 'houses-modal' || parent === HOUSES_GALLERY_ID) && document.getElementById(parent)) {
            this.closeHousePage();
            return;
        }
        this.closeHousePage({ restore: false });
        this.showHousesWindow({ town: house.ref.town, house: house.id, ...(parent ? { parent } : {}) });
    },

    /**
     * Open or close the detail of a row off the tree (spec 145 T34 §2): one open at a time, the page drawn again with
     * its scroll kept and the focus on the row's name.
     */
    toggleHouseRow(rowId: string): void {
        if (!page || !rowId) return;
        if (page.openRow === rowId) delete page.openRow;
        else page.openRow = rowId;
        this.renderHousePage();
        this.focusHouseRow(rowId);
    },

    /** The focus on a row's name off the tree, after its detail was drawn again (an action, Esc). */
    focusHouseRow(rowId: string | undefined): void {
        if (rowId) overlayEl()?.querySelector<HTMLElement>(`.hp-ext-btn[data-hp-row="${CSS.escape(rowId)}"]`)?.focus({ preventScroll: true });
    },

    /**
     * A row of a house was taken into the tree, or the research heard of it (spec 145 T34 §3): its detail closed, the
     * open page drawn again (the row is the person now); `house` the research's reply, kept for the page.
     */
    houseRowLinked(rowId: string, house?: HouseResearch | null): void {
        if (house) read.set(house.key, { rev: this.houseStatesRev(), house });
        if (page?.openRow === rowId) delete page.openRow;
        this.refreshHousePage();
    },

    /** A write's reply has the house: kept for its page, which is drawn again, and the list's states read. */
    housePageGot(house: HouseResearch | null): void {
        if (house) read.set(house.key, { rev: this.houseStatesRev(), house });
        void this.loadHouseStates();
        if (overlayEl()) this.renderHousePage();
    },

    /** The house's result kept is known to be old (`ref` its key or A…): read again. */
    housePageStale(ref: string): void {
        for (const [key, got] of read) if (key === ref || got.house.id === ref || got.house.key === ref) read.delete(key);
        void this.loadHouseStates();
        if (overlayEl()) this.renderHousePage();
    },

    /** A refusal of a house's family or window write in the app's words (spec 145 T34, T35). */
    houseFamilyError(r: Extract<HouseWriteResult, { ok: false }>): string {
        const H = strings.houses;
        switch (r.code) {
            case 'family-done': return H.errFamilyDone;
            case 'family-recent': return H.errFamilyRecent;
            case 'unresearched': return H.errUnresearched;
            case 'window-none': return H.errWindowNone;
            case 'reread-none': return H.page.errRereadNone;
            case 'reread-settled': return H.page.errRereadSettled;
            case 'row-linked': return H.errRowLinked;
            case 'row-unknown': return H.errRowUnknown;
            case 'person-unknown': return H.errPersonUnknown;
            default: return houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : ''));
        }
    },

    /** The row (h…/r…) of the house's research, a holder or a resident. */
    houseResearchItem(research: HouseResearch | null, rowId: string): HouseHolder | HouseResident | null {
        return research?.holders.find(h => h.id === rowId) ?? research?.residents.find(x => x.id === rowId) ?? null;
    },

    /**
     * The actions of a row off the tree (spec 145 T34 §2): Follow up (the hypothesis' check in the research's queue),
     * Add to the tree… (the add-to-tree dialog), Reject (at once here, to the research once its Undo is gone), Show in
     * What the research knows (the person's card at the hypothesis).
     */
    async houseFamilyAct(house: TreeHouse, el: HTMLElement, act: string): Promise<void> {
        const research = this.housePageResearch(house);
        const hyp = researchHypothesisRef(el.dataset.hypothesis);
        if (act === 'family-card') {
            const pid = el.dataset.hpPerson as PersonId | undefined;
            if (!pid || !hyp || !DataManager.getPerson(pid)) return;
            this.closeHousePage({ restore: false });
            this.closeHouseParents();
            this.showPersonResearchDialog(pid, { hypo: { id: hyp } });
            return;
        }
        if (DataManager.housesReadOnly()) return;
        if (act === 'family-add') {
            const row = this.houseResearchItem(research, el.dataset.hpRow ?? '');
            if (row && research) familyAdd?.(house, row, research);
            return;
        }
        // A row that is a person of the tree (spec 145 T36): its person chosen, or its link undone.
        if (act === 'family-same' || act === 'family-unlink') {
            const row = this.houseResearchItem(research, el.dataset.hpRow ?? '');
            if (!row || !research) return;
            if (act === 'family-same') this.showHouseSameDialog(house, row, research);
            else await this.unlinkHouseRow(house, row, research, el);
            return;
        }
        const b = this.houseResearchBridge();
        if (!b || !hyp || !houseFeature(b.features, 'house.family')) return;
        if (act === 'family-reject') {
            // Decided here as the app paired with the research, or through a device's gateway; not paired yet: paired first.
            const mode = this.researchDecideMode('hypothesis');
            if (mode === 'pair') void this.houseFamilyPairStart(house, hyp, el.dataset.hpRow ?? '');
            else if (mode === 'here' || mode === 'device') this.rejectHouseFamily(house, hyp, el.dataset.hpRow);
            return;
        }
        if (act === 'family-pair') {
            const send = el.dataset.send;
            if (send === 'code') void this.houseFamilyPairCode(house, el.closest('.hp-dt-pair')?.querySelector<HTMLInputElement>('input[data-pair-code]')?.value ?? '');
            else if (send === 'pair' || send === 'retry') void this.houseFamilyPairStart(house, hyp, el.dataset.hpRow ?? '');
            return;
        }
        if (act === 'family-pair-cancel') { this.houseFamilyPairEnd(el.dataset.hpRow); return; }
        if (act !== 'family-check' || researchBridgeMark('house-family-check') === 'none') return;
        const ref = research?.id ?? this.houseResearchRow(house)?.key;
        if (!ref) return;
        const r: HouseStoryWriteResult | undefined = await runBusy(el, () => requestHouseFamilyCheck(b.base, ref, hyp, b.features),
            { label: strings.busy.sending, kind: 'write' });
        if (!r) return;
        if (!r.ok) { this.showToast(this.houseFamilyError(r), 6000); return; }
        this.showToast(strings.houses.familyCheckToast, 5000);
        if (r.house) read.set(r.house.key, { rev: this.houseStatesRev(), house: r.house });
        void this.loadHouseStates();
        if (!overlayEl()) return;
        this.renderHousePage();
        this.focusHouseRow(el.dataset.hpRow);
    },

    /**
     * Reject a row's "maybe family" (spec 145 T34 §2): hidden at once (the row says "outside the tree"), "Undo" in the
     * toast; once it is gone the research abandons the hypothesis (`POST /hypotheses {decide: abandon}`, as the card's
     * "No version holds"). A refusal shows it again with the reason.
     */
    rejectHouseFamily(house: TreeHouse, hyp: string, rowId?: string): void {
        if (familyRejected.has(hyp)) return;
        familyRejected.add(hyp);
        let undone = false;
        const timer = setTimeout(() => { if (!undone) void this.sendHouseFamilyReject(house, hyp, rowId); }, FAMILY_REJECT_UNDO_MS);
        this.showToast(strings.houses.familyRejected, FAMILY_REJECT_UNDO_MS, {
            action: {
                label: strings.undo.undo,
                run: () => {
                    undone = true;
                    clearTimeout(timer);
                    familyRejected.delete(hyp);
                    if (overlayEl() && page?.id === house.id) this.renderHousePage();
                },
            },
        });
        this.renderHousePage();
        this.focusHouseRow(rowId);
    },

    /**
     * The rejection sent once its Undo is gone: the research's detail read again; refused, the row as it was. Not paired
     * any more (the research forgot this page's pairing, or the page was never paired): nothing was sent — the row's
     * detail offers the pairing with the rejection waiting, as a hypothesis' card does (pairLost).
     */
    async sendHouseFamilyReject(house: TreeHouse, hyp: string, rowId?: string): Promise<void> {
        const result = await this.postDecide('hypothesis', hyp, { abandon: true, was: 'open' });
        const W = strings.live.waitingWrite;
        if (!result.ok && result.code === 'unpaired') {
            familyRejected.delete(hyp);
            this.houseFamilyPairLost(house, hyp, rowId ?? '');
            return;
        }
        if (!result.ok && result.code !== 'hypothesis.decided') {
            familyRejected.delete(hyp);
            this.showToast(result.code === 'network' ? W.failed : writeRefusedText(result, () => ''), 6000);
        }
        if (result.ok) this.researchDecideLoadEnd(result.head);
        // The house's detail read again (its hypothesis abandoned now).
        const key = this.houseResearchRow(house)?.key;
        if (key) read.delete(key);
        void this.loadHouseStates();
        if (overlayEl() && page?.id === house.id) this.renderHousePage();
    },

    /**
     * The pairing of a rejection (1221) in the row's detail, in place of Reject: the line saying how it stands, the
     * code from the research's window when asked, Cancel and "Pair and send" — the texts and steps of a hypothesis'
     * card (conflictPairView); paired, the rejection goes as any (Undo first).
     */
    houseFamilyPairHtml(pair: { rowId: string; hyp: string; step: ConflictPairStep }): string {
        const k = strings.conflict;
        const view = conflictPairView(pair.step, true);
        const step = pair.step;
        const field = `hp-pair-${pair.rowId}`;
        const lineId = `${field}-line`;
        const text = !view.line ? '' : ({
            pairNote: k.pairNote, pairAsking: k.pairAsking, pairCode: '', pairWrong: k.pairWrong(step.step === 'code' ? step.left ?? 0 : 0),
            pairExpired: k.pairExpired, pairNoWindow: k.pairNoWindow, pairBusy: k.pairBusy, pairFailed: k.pairFailed, pairLost: k.pairLost,
        } as Record<string, string>)[view.line.text] ?? '';
        const line = text ? `<p class="prc-line prc-line--${view.line!.tone}" id="${esc(lineId)}" role="status">${esc(text)}</p>` : '';
        const codeStep = step.step === 'code' ? step : null;
        const code = codeStep ? `<div class="prc-pair">
                <label class="prc-pair-label" for="${esc(field)}-code">${esc(k.pairCode)}</label>
                <input type="text" class="prc-code" id="${esc(field)}-code" data-pair-code inputmode="numeric" autocomplete="one-time-code"
                    maxlength="7" pattern="[0-9 ]*" spellcheck="false" aria-label="${esc(k.pairCodeLabel)}" value="${esc(codeStep.typed ?? '')}"${codeStep.checking ? ' disabled' : ''}${line ? ` aria-describedby="${esc(lineId)}"` : ''}${codeStep.left !== undefined ? ' aria-invalid="true"' : ''}>
            </div>` : '';
        const ids = `data-hp-row="${esc(pair.rowId)}" data-hypothesis="${esc(pair.hyp)}"`;
        const send = view.send;
        const label = send?.label === 'retry' ? k.retry : k.pairSend;
        const shown = researchBridgeActionLabel(label, 'here-pair');
        const kind = codeStep ? 'code' : send?.label ?? 'pair';
        const button = send ? `<button type="button" class="prc-send${send.label === 'retry' ? ' prc-send--retry' : ''}" data-hp-act="family-pair" data-send="${kind}" ${ids}`
            + `${send.busy ? ' aria-busy="true" aria-disabled="true"' : send.disabled ? ' disabled' : ''}>`
            + `${send.busy ? `<i class="busy-spin s12" aria-hidden="true"></i>${shown}` : shown}</button>` : '';
        const busy = step.step === 'asking' || !!codeStep?.checking;
        const cancel = `<button type="button" class="secondary prc-pair-cancel" data-hp-act="family-pair-cancel" ${ids}${busy ? ' disabled' : ''}>${esc(k.pairCancel)}</button>`;
        return `<div class="prc-foot hp-dt-pair" data-hp-pair="${esc(pair.hyp)}">${codeStep ? code + line : line}<div class="prc-send-row">${cancel}${button}</div></div>`;
    },

    /** "Pair and send" of a rejection (1221): the research shows a code in its window, typed into the row's detail. */
    async houseFamilyPairStart(house: TreeHouse, hyp: string, rowId: string): Promise<void> {
        if (!rowId || familyPair?.step.step === 'asking' || (familyPair?.step.step === 'code' && familyPair.step.checking)) return;
        const pair = { houseId: house.id, rowId, hyp, step: { step: 'asking' } as ConflictPairStep };
        familyPair = pair;
        this.houseFamilyPairDraw(pair.rowId);
        const r = await this.researchHerePairStart();
        if (familyPair !== pair) return;
        pair.step = r.ok ? { step: 'code' } : pairRefusedStep(r.code);
        this.houseFamilyPairDraw(pair.rowId, r.ok);
    },

    /** The code typed in the row's detail, checked by the research; paired, the rejection goes (Undo first). */
    async houseFamilyPairCode(house: TreeHouse, code: string): Promise<void> {
        const pair = familyPair;
        if (!pair || pair.houseId !== house.id || pair.step.step !== 'code' || pair.step.checking) return;
        const digits = code.replace(/\D/g, '');
        pair.step = { ...pair.step, typed: digits, checking: true };
        this.houseFamilyPairDraw(pair.rowId);
        const r = await this.researchHerePairFinish(digits);
        if (familyPair !== pair) return;
        if (!r.ok) {
            pair.step = r.code === 'pair.code' ? { step: 'code', left: r.left ?? 0 } : pairRefusedStep(r.code);
            this.houseFamilyPairDraw(pair.rowId, r.code === 'pair.code');
            return;
        }
        familyPair = null;
        if (overlayEl() && page?.id === house.id) this.rejectHouseFamily(house, pair.hyp, pair.rowId);
        else void this.sendHouseFamilyReject(house, pair.hyp, pair.rowId);
    },

    /** Cancel of the pairing: Reject again in the row's detail, the focus on the row's name. */
    houseFamilyPairEnd(rowId?: string): void {
        familyPair = null;
        if (!overlayEl()) return;
        this.renderHousePage();
        this.focusHouseRow(rowId);
    },

    /** The code typed so far kept across the page's redraws. */
    houseFamilyPairTyped(input: HTMLInputElement): void {
        if (familyPair?.step.step === 'code' && input.closest('.hp-dt-pair')) familyPair.step = { ...familyPair.step, typed: input.value };
    },

    /** The page drawn again with the pairing's step; `code`: the keyboard into its code field, else on Pair or Cancel. */
    houseFamilyPairDraw(rowId: string, code = false): void {
        const overlay = overlayEl();
        if (!overlay || !page) return;
        this.renderHousePage();
        const box = overlay.querySelector<HTMLElement>(`#hp-dt-${CSS.escape(rowId)} .hp-dt-pair`);
        const to = code ? box?.querySelector<HTMLElement>('input[data-pair-code]') : box?.querySelector<HTMLElement>('button.prc-send:not([disabled])');
        if (to) to.focus({ preventScroll: true });
    },

    /**
     * A rejection the research did not take for want of pairing (1221): the row "maybe family" again, its detail open
     * with "The pairing with the research no longer holds; the decision was not sent." and Pair and send. The page not
     * open on the house: the same line as a toast with Show, which opens it there.
     */
    houseFamilyPairLost(house: TreeHouse, hyp: string, rowId: string): void {
        familyPair = rowId ? { houseId: house.id, rowId, hyp, step: { step: 'lost' } } : null;
        const open = (): void => {
            if (!page || page.id !== house.id) return;
            if (rowId) page.openRow = rowId;
            this.houseFamilyPairDraw(rowId);
        };
        if (overlayEl() && page?.id === house.id) { open(); return; }
        const k = strings.conflict;
        this.showToast(k.pairLost, 6000, rowId ? { action: { label: k.show, run: () => { if (this.openHousePage(house.id)) open(); } } } : undefined);
    },

    /**
     * Further back / forward (spec 145 T35 §6): one holder further that way, the research's task in its queue. `el`: the
     * page's link (its `data-dir`) or a ⋯'s opener (the way given, `dir`); busy while the bridge answers.
     */
    async extendHouse(house: TreeHouse, el: HTMLElement | null | undefined, given?: HouseExtendDir): Promise<void> {
        const dir = given ?? el?.dataset.dir as HouseExtendDir | undefined;
        const b = this.houseResearchBridge();
        if (!b || (dir !== 'past' && dir !== 'future') || DataManager.housesReadOnly() || DataManager.isBrowse()) return;
        if (!houseFeature(b.features, 'house.extend') || researchBridgeMark('house-extend') === 'none') return;
        const ref = this.housePageResearch(house)?.id ?? this.houseResearchRow(house)?.key;
        if (!ref) return;
        const send = () => requestHouseExtend(b.base, ref, dir, b.features);
        const r = el?.isConnected ? await runBusy(el, send, { label: strings.busy.sending, kind: 'write' }) : await send();
        if (!r) return;
        if (!r.ok) { this.showToast(this.houseFamilyError(r), 6000); return; }
        this.showToast(strings.houses.extendToast(houseTitle(house), r.dir ?? dir), 5000);
        if (r.house) read.set(r.house.key, { rev: this.houseStatesRev(), house: r.house });
        void this.loadHouseStates();
        if (overlayEl()) this.renderHousePage();
    },

    /**
     * "Further back" / "Further forward" in a house's ⋯ (spec 145 T35 §6): the research extends (`house.extend`, the
     * gateway lets the agent work), the house's window says that way `more` and nothing is being extended, in a tree
     * that can change and not in view mode.
     */
    houseExtendOffered(house: TreeHouse, dir: 'past' | 'future'): boolean {
        const b = this.houseResearchBridge();
        if (!b || DataManager.housesReadOnly() || DataManager.isBrowse()) return false;
        if (!houseFeature(b.features, 'house.extend') || researchBridgeMark('house-extend') === 'none') return false;
        const win = houseWindow(b.features, this.housePageResearch(house, false));
        return !!win && !win.extending && win[dir] === 'more';
    },

    /** The house's window in time as its ⋯ needs it (the year of a "Further" item's second line), or null. */
    houseExtendYear(house: TreeHouse, dir: 'past' | 'future'): number | null {
        const b = this.houseResearchBridge();
        const win = b ? houseWindow(b.features, this.housePageResearch(house, false)) : undefined;
        return win ? (dir === 'past' ? win.from : win.to) : null;
    },

    /**
     * The rows of a house its family search could take now (houseFamilyFindRows), null while its result is not read
     * (the Houses window's row: nothing asked of the bridge for a menu).
     */
    houseFamilyFindRowsNow(house: TreeHouse): string[] | null {
        const research = this.housePageResearch(house, false);
        return research ? houseFamilyFindRows(DataManager.getData(), house.id, research, new Date()) : null;
    },

    /**
     * "Find family outside the tree" in a house's ⋯ (spec 145 T34 §4): the research finds family (`house.familyFind`,
     * the gateway lets the agent work: the search comes with its follow-up), in a tree that can change and not in view
     * mode; the house researched (its research done, so not under way), with a row off the tree without a hypothesis
     * and older than ~100 years (a row not known yet: the research answers), and not answered "nothing new" since the
     * last such row came.
     */
    houseFamilyFindOffered(house: TreeHouse): boolean {
        const b = this.houseResearchBridge();
        if (!b || DataManager.housesReadOnly() || DataManager.isBrowse()) return false;
        if (!houseFeature(b.features, 'house.familyFind') || researchBridgeMark('house-family-find') === 'none') return false;
        if (!this.houseDone(house)) return false;
        const rows = this.houseFamilyFindRowsNow(house);
        if (rows && !rows.length) return false;
        const nothing = loadHouseFamilyNothing(familyNothingStorage(), DataManager.getCurrentTreeId(), house.id);
        return !houseFamilyNothingHolds(nothing, rows ? rows.length : null);
    },

    /** "family outside the tree: nothing new (date)" after the house's state, while that answer holds ('' none). */
    houseFamilyNothingHtml(house: TreeHouse, research: HouseResearch | null): string {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.familyFind')) return '';
        const nothing = loadHouseFamilyNothing(familyNothingStorage(), DataManager.getCurrentTreeId(), house.id);
        const rows = research ? houseFamilyFindRows(DataManager.getData(), house.id, research, new Date()).length : null;
        if (!nothing || !houseFamilyNothingHolds(nothing, rows)) return '';
        return `<span class="hs-note hs-family-nothing">${esc(strings.houses.familyNothing(formatPlaceDate(nothing.at, getCurrentLanguage())))}</span>`;
    },

    /**
     * Find family outside the tree of one house (spec 145 T34 §4): the research's search at once, with the follow-up of
     * what it found in its queue (AI). Found: the house's page drawn from its new detail and a toast; nothing (or no
     * row to search): "nothing new" remembered for the house, said after its state (a toast when its page is not open).
     */
    async askHouseFamilyFind(house: TreeHouse, opener?: HTMLElement | null): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b || !this.houseFamilyFindOffered(house)) return;
        const ref = this.housePageResearch(house, false)?.id ?? this.houseResearchRow(house)?.key;
        if (!ref) return;
        const send = (): Promise<HouseFamilyFindResult> => requestHouseFamilyFind(b.base, ref, b.features);
        const r = opener?.isConnected ? await runBusy(opener, send, { label: strings.busy.sending, kind: 'write' }) : await send();
        if (!r) return;
        if (!r.ok) { this.showToast(this.houseFamilyError(r), 6000); return; }
        const H = strings.houses;
        const treeId = DataManager.getCurrentTreeId();
        const shown = !!overlayEl() && page?.id === house.id;
        const skipped = r.skipped.find(s => s.reasonCode && s.reasonCode !== 'house.family.none');
        if (!r.hypotheses.length && !r.links && skipped) {
            this.showToast(H.familyFindNone(strings.houses.many.reason(skipped.reasonCode)), 6000);
            return;
        }
        const key = this.houseResearchRow(house)?.key;
        if (!r.hypotheses.length && !r.links) {
            const rows = this.houseFamilyFindRowsNow(house)?.length ?? 0;
            saveHouseFamilyNothing(familyNothingStorage(), treeId, house.id, { at: houseFamilyDay(new Date()), rows });
            if (shown) this.renderHousePage();
            else this.showToast(H.familyNothingToast, 5000);
            return;
        }
        saveHouseFamilyNothing(familyNothingStorage(), treeId, house.id, null);
        const checks = r.tasks.length > 0;
        // Rows the research linked by itself (spec 145 T36) are news too, also without a hypothesis.
        this.showToast([r.links ? H.familyLinked(r.links) : '', r.hypotheses.length ? H.familyFound(r.hypotheses.length) : '',
            checks ? H.familyCheckToast : ''].filter(Boolean).join(' '), 5000);
        // The house's detail read again (its rows have their hypotheses now).
        if (key) read.delete(key);
        void this.loadHouseStates();
        if (shown) this.renderHousePage();
    },

    /** An action inside the page: the name after the farm, a reveal, Confirm / Not the same house. */
    async housePageAct(house: TreeHouse, el: HTMLElement): Promise<void> {
        const act = el.dataset.hpAct;
        if (act?.startsWith('family-')) { await this.houseFamilyAct(house, el, act); return; }
        if (act === 'extend') { await this.extendHouse(house, el); return; }
        if (act === 'reread') { this.openHouseReread(house, el.dataset.unknown ?? '', el); return; }
        if (act === 'settle' || act === 'unsettle') { await this.settleHouseContradiction(house, el, act === 'settle'); return; }
        if (act === 'gallery') {
            // The house gallery of the house's town, at its tile (spec 145 T29 §6); back to this page from it.
            this.openHousesGallery({ town: house.townKey, house: house.id, parent: HOUSE_PAGE_ID });
            return;
        }
        if (act === 'unpassed-more') {
            // The button goes: the focus to the first source it uncovered.
            const shown = el.parentElement?.querySelectorAll('.hp-ql-i').length ?? 0;
            if (page) page.unpassedOpen = true;
            this.refreshHousePage();
            overlayEl()?.querySelectorAll<HTMLElement>('.hp-unpassed .hp-ql-i')[shown]?.focus();
            return;
        }
        if (act === 'materials') {
            // The Materials window over the page, on this house (a window of its own: in the main window).
            this.openMaterials({ house: house.id });
            return;
        }
        // The house's portrait (spec 145 T14 §1, §2) and taking its picture over (§9).
        if (act === 'portrait-pick') { this.pickHousePortrait(house.id, { anchor: el }); return; }
        if (act === 'take-picture') { await this.askHousePicture(house.id, el); return; }
        // The street view (spec 145 T28 §1, §3): Paste snapshot…, the view from above large.
        if (act === 'stop-following') {
            this.stopLiveFollow();
            this.refreshHousePage();
            overlayEl()?.querySelector<HTMLElement>('[data-hp-act="street-paste"]')?.focus();
            return;
        }
        if (act === 'street-paste') { await this.pasteHouseStreet(house.id); return; }
        if (act === 'top-zoom') { this.zoomHouseTopView(house, el); return; }
        // On a paired device: approved here from its whole text, never through a terminal.
        if (act === 'story-approve-here') {
            const research = this.housePageResearch(house);
            const here = research?.id ? this.deviceStoryOf({ house: research.id }) : null;
            if (here) void this.openDeviceStory(here, 'final', { from: el });
            return;
        }
        if (act === 'story-approve') {
            const url = this.houseStoryUrl(this.housePageResearch(house), 'final');
            if (url) this.launchResearchLink(url);
            return;
        }
        if (act === 'story-compare') {
            const research = this.housePageResearch(house);
            const target = research ? houseStoryTarget(research, houseTitle(house)) : null;
            if (target) this.showStoryCompare(target);
            return;
        }
        if (act === 'name') {
            if (DataManager.housesReadOnly() || !page) return;
            page.editingName = true;
            this.startHouseNameEdit();
            return;
        }
        if (act === 'reveal') {
            const eventId = el.dataset.event;
            if (!eventId || DataManager.housesReadOnly()) return;
            const user = DataManager.getData().houses?.[house.id];
            const reveal = withRevealed(user?.revealInOutputs, eventId, el.dataset.reveal === 'show');
            const next: HouseUserData = { ...(user ?? {}), revealInOutputs: reveal };
            if (!reveal.length) delete next.revealInOutputs;
            if (DataManager.setHousesUserData({ [house.id]: Object.keys(next).length ? next : undefined }, houseTitle(house))) {
                this.renderHousePage();
                overlayEl()?.querySelector<HTMLElement>(`.hp-reveal[data-event="${CSS.escape(eventId)}"]`)?.focus({ preventScroll: true });
            }
            return;
        }
        if (act === 'hide-location') {
            // Hide / Show location in outputs (spec 145 T3): one undo step, as every word on a house.
            if (DataManager.housesReadOnly()) return;
            const user = DataManager.getData().houses?.[house.id];
            const next: HouseUserData = { ...(user ?? {}) };
            if (el.dataset.hide === 'hide') next.hideLocation = true;
            else delete next.hideLocation;
            if (DataManager.setHousesUserData({ [house.id]: Object.keys(next).length ? next : undefined }, houseTitle(house))) {
                this.renderHousePage();
                overlayEl()?.querySelector<HTMLElement>('.hmap-out-act')?.focus({ preventScroll: true });
            }
            return;
        }
        if (act === 'renumber' || act === 'not-same') {
            const b = this.houseResearchBridge();
            const id = el.dataset.number;
            if (!b || !id || !houseFeature(b.features, 'house.confirm')) return;
            const key = (this.houseResearchRow(house)?.key ?? house.id) as HouseId;
            const body = act === 'renumber' ? { house: key, what: 'renumber' as const, id } : { house: key, what: 'notSame' as const, id };
            const r: HouseWriteResult | undefined = await runBusy(el, () => confirmHouse(b.base, body, b.features),
                { label: strings.busy.sending, kind: 'write' });
            if (!r) return;
            if (!r.ok) {
                this.showToast(houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : '')), 6000);
                return;
            }
            if (r.house) read.set(r.house.key, { rev: this.houseStatesRev(), house: r.house });
            void this.loadHouseStates();
            this.renderHousePage();
        }
    },

    /** The open tree has a point of this house its research was not told: it goes with the next send. */
    housePointDue(id: HouseId): boolean {
        const treeId = DataManager.getCurrentTreeId();
        const link = treeId ? TreeManager.getTreeMetadata(treeId)?.research : undefined;
        return !!treeId && !!link && researchSendMode(link) !== 'off' && this.researchToldRows(treeId).some(d => d.key === `~h|${id}|location`);
    },

    /**
     * The point of the house (§4): a moved point (`manual`) or the research's
     * point confirmed (`confirmed`) into the tree (one undo step), and to the
     * research (`/houses/confirm {what: 'location'}`) when it knows the house.
     */
    async saveHousePoint(house: TreeHouse, point: { lat: number; lng: number } | null, how: 'manual' | 'confirmed'): Promise<void> {
        if (DataManager.housesReadOnly()) return;
        const research = this.housePageResearch(house);
        const at = point ?? (research?.location ? { lat: research.location.lat, lng: research.location.lon } : null);
        if (!at) return;
        const user = DataManager.getData().houses?.[house.id];
        const next: HouseUserData = { ...(user ?? {}), location: { lat: at.lat, lng: at.lng, how } };
        DataManager.setHousesUserData({ [house.id]: next }, houseTitle(house));
        this.renderHousePage();
        const b = this.houseResearchBridge();
        const row = b ? this.houseResearchRow(house) : null;
        if (!b || !row || !houseFeature(b.features, 'house.confirm')) return;
        const body = how === 'manual'
            ? { house: row.key as HouseId, what: 'location' as const, lat: at.lat, lon: at.lng }
            : { house: row.key as HouseId, what: 'location' as const };
        const r: HouseWriteResult = await confirmHouse(b.base, body, b.features);
        if (!r.ok) {
            const why = houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : ''));
            // The point is in the tree all the same: said, with where it goes next (a write held says so itself).
            const waits = r.held && r.held.kind !== 'disk';
            this.showToast(waits ? why : joinSaid(why, this.housePointDue(house.id) ? strings.houses.pointStaysDue : strings.houses.pointStays), waits ? 6000 : 8000);
            return;
        }
        if (r.house) read.set(r.house.key, { rev: this.houseStatesRev(), house: r.house });
        // The point closes the research's task of the location (spec 145 T31 §3.5): the states read again.
        void this.loadHouseStates();
        if (overlayEl()) this.renderHousePage();
    },

    /** The name after the farm written in place: Enter or leaving the field saves, Escape leaves it as it was. */
    startHouseNameEdit(): void {
        const overlay = overlayEl();
        if (!overlay || !page) return;
        const house = this.treeHouseOf(page.id);
        const line = overlay.querySelector<HTMLElement>('.hp-hero .hp-aka');
        if (!house || !line) return;
        const P = strings.houses.page;
        const was = DataManager.getData().houses?.[house.id]?.name ?? house.name ?? '';
        line.innerHTML = `<input type="text" class="hp-name-input" maxlength="80" autocomplete="off" spellcheck="false" aria-label="${esc(P.nameLabel)}" placeholder="${esc(P.nameLabel)}">`;
        const input = line.querySelector('input') as HTMLInputElement;
        input.value = was;
        let done = false;
        const finish = (save: boolean): void => {
            if (done || !page) return;
            done = true;
            page.editingName = false;
            const name = input.value.trim();
            if (save && name !== was) {
                const user = DataManager.getData().houses?.[house.id];
                const next: HouseUserData = { ...(user ?? {}) };
                if (name) next.name = name; else delete next.name;
                DataManager.setHousesUserData({ [house.id]: Object.keys(next).length ? next : undefined }, houseTitle(house));
            }
            this.renderHousePage();
            overlayEl()?.querySelector<HTMLElement>('.hp-name-edit')?.focus({ preventScroll: true });
        };
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); finish(true); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        });
        input.addEventListener('blur', () => finish(true));
        input.focus();
        input.select();
    },

    /**
     * Save HTML (spec 151 §7): a small dialog first — the house, the protection of the living (from Settings; it
     * names the living and the people of the last ~100 years), the web photos and "House location and map" (spec
     * 145 T10, from Settings; a location hidden by hand: one quiet line instead). Save makes the file.
     */
    showHouseSaveDialog(house: TreeHouse, opener: HTMLElement | null = null): void {
        document.getElementById(HOUSE_SAVE_ID)?.remove();
        const P = strings.houses.page;
        const L = strings.outputHouseLocation;
        const data = DataManager.getData();
        const research = this.housePageResearch(house);
        const now = new Date();
        const out = houseOutputFilter(house, research, data, now, housePrivacyContext(data, now));
        // The people whose names the mode gives (the living and those of the last ~100 years); counted only the
        // living, whom "Leave out the living" leaves out (1201 N1). A house with none living but people of those
        // years keeps the choice, without a count line.
        const { named, living } = houseOutputPeople(out);
        const user = data.houses?.[house.id];
        const hasLocation = !!(user?.location || research?.location);
        const byHand = hasLocation && !!user?.hideLocation;
        const titleLine = [houseTitle(house), (user?.name ?? house.name ?? '').trim()].filter(Boolean).join(' · ');
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active house-save-overlay';
        overlay.id = HOUSE_SAVE_ID;
        const location = !hasLocation ? ''
            : byHand ? `<p class="osw-note" id="house-save-hand">${esc(L.handHidden)}</p>`
                : outputSwitchHtml('house-location', L.switch, L.switchHint, SettingsManager.isOutputHouseLocation());
        overlay.innerHTML = `
            <div class="modal modal--sm house-save-modal" role="dialog" aria-modal="true" aria-labelledby="${HOUSE_SAVE_ID}-title">
                <div class="modal-header">
                    <h2 id="${HOUSE_SAVE_ID}-title">${esc(P.saveTitle)}</h2>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content">
                    <p class="house-save-sub">${esc(titleLine)}</p>
                    <div class="house-save-pv">${privacyBlockHtml({
                        name: 'house-save-privacy', mode: SettingsManager.getOutputPrivacy(), origin: 'settings', heading: 'field',
                        living: living.size || named.size, ...(living.size ? {} : { noCount: true }),
                        extraHtml: named.size ? `<p class="pv-line">${esc(strings.privacy.houseLine)}</p>` : '',
                    })}</div>
                    <div class="house-save-opts">
                        ${outputSwitchHtml('house-photos', strings.outputWebPhotos.bookSwitch,
                            SettingsManager.getOutputWebPhotos() === 'load' ? strings.outputWebPhotos.fileHint : strings.outputWebPhotos.fileHintEmbed,
                            SettingsManager.isOutputWebPhotos())}
                        ${location}
                    </div>
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary house-save-go">${esc(strings.buttons.save)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        const pv = overlay.querySelector<HTMLElement>('.house-save-pv');
        if (pv) bindPrivacyBlock(pv, () => {});
        bindOutputSwitches(overlay);
        const close = (): void => this.closeHouseSaveDialog();
        (overlay.querySelector('.close-btn') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('[data-dismiss]') as HTMLButtonElement).onclick = close;
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        const go = overlay.querySelector<HTMLButtonElement>('.house-save-go')!;
        houseSaveOpener = opener;
        go.onclick = async () => {
            const choice: HouseSaveChoice = {
                privacy: (pv && privacyBlockMode(pv)) ?? SettingsManager.getOutputPrivacy(),
                webPhotos: outputSwitchOn(overlay, 'house-photos') ?? SettingsManager.isOutputWebPhotos(),
                location: outputSwitchOn(overlay, 'house-location') ?? SettingsManager.isOutputHouseLocation(),
            };
            const ok = await this.saveHousePage(house, go, choice);
            if (ok) this.closeHouseSaveDialog();
        };
        (overlay.querySelector<HTMLInputElement>('.pv input[type="radio"]:checked') ?? go).focus();
    },

    /** Close the dialog of Save HTML; the focus back to what opened it. */
    closeHouseSaveDialog(): void {
        const el = document.getElementById(HOUSE_SAVE_ID);
        if (!el) return;
        el.remove();
        const back = houseSaveOpener;
        houseSaveOpener = null;
        if (back?.isConnected) back.focus({ preventScroll: true });
        else overlayEl()?.querySelector<HTMLElement>('.pp-body')?.focus({ preventScroll: true });
    },

    /**
     * Save HTML (K7.1): the page for outputs, one self-contained file, as the dialog chose (`choice`; none: the
     * Settings' defaults). A house whose location the file shows gets the cuts of the map as pictures in it (spec
     * 145 T3, T10: today's map and the research's historical layers, made once or taken from what is kept; without
     * them the location in words). True when the file was made.
     */
    async saveHousePage(house: TreeHouse, btn: HTMLElement | null = null, choice: Partial<HouseSaveChoice> = {}): Promise<boolean> {
        const P = strings.houses.page;
        try {
            const b = this.houseResearchBridge();
            // The house's portrait whole (spec 145 T14 §8: a saved page always has it), not a reference to the pool.
            const tree = DataManager.getData();
            const data = await withImagesWhole(tree, poolRefIds(tree.houses?.[house.id]));
            const research = this.housePageResearch(house);
            const layers = b ? houseStatus(this.researchStatusOf(b.researchId))?.layers ?? [] : [];
            const now = new Date();
            const lang = getCurrentLanguage();
            const showLocation = choice.location ?? SettingsManager.isOutputHouseLocation();
            const reqs = houseShotRequests(data, [house], () => research, now, layers, { location: showLocation });
            const limit = HOUSE_SHOT_TIMEOUT_MS * (1 + layers.length) + 2000;
            const make = (): Promise<Map<HouseId, HouseMapShots>> => prepareHouseShots(reqs, lang, limit);
            const shots = !reqs.length ? new Map<HouseId, HouseMapShots>()
                : btn ? await runBusy(btn, make, { label: strings.busy.saving, timeoutMs: limit + 3000 }) ?? new Map<HouseId, HouseMapShots>()
                    : await make();
            const webPhotos = choice.webPhotos ?? SettingsManager.isOutputWebPhotos();
            // The research's stored picture of the house (§8, D6): put in from the bridge (at most 800 px) with the
            // web pictures, whether they are embedded or not; the research off: its caption with the link alone.
            const shas = webPhotos && b ? houseStoredPictureShas([research]) : [];
            const readStored = (): Promise<Map<string, string>> => loadHouseStoredPictures(shas, bridgeStoredPictureDeps(b!.base));
            const stored = !shas.length ? new Map<string, string>()
                : btn ? await runBusy(btn, readStored, { label: strings.busy.saving, kind: 'network', timeoutMs: WEB_PICTURE_TIMEOUT_MS * 2 + 3000 }) ?? new Map<string, string>()
                    : await readStored();
            const storedPicture = storedPictureLookup(stored);
            // The protection of the living (spec 151 §7), as the dialog chose: the file and its name from one protected tree.
            const privacyMode = choice.privacy ?? SettingsManager.getOutputPrivacy();
            const names = housePageNames(data, { privacyMode, now, lang });
            let html = buildHousePageDocument(data, house, research, {
                lang, now, names, research: !!b, state: b ? this.houseResearchRow(house)?.state ?? null : null,
                look: !!b && houseFeature(b.features, 'house.look'),
                layers,
                fontCss: appFontFaceCss([...POSTER_SERIF_FACES]),
                mapShots: shots.get(house.id) ?? null,
                // Web photos in outputs (spec 145 T8, the dialog from Settings → Data): the pictures from the web or the links only.
                webPhotos,
                ...(storedPicture ? { storedPicture } : {}),
                // The location (spec 145 T10), as the dialog chose.
                privacyMode,
                location: showLocation,
            });
            // Embed in file (1129): the web pictures downloaded and put in; one that does not come stays from the web.
            const pictures = SettingsManager.isOutputWebPhotosEmbed(webPhotos) ? webPictureSources(html).length : 0;
            if (pictures) {
                const built = html;
                const embed = (): Promise<string> => embedWebPictures(built);
                const limit = WEB_PICTURE_TIMEOUT_MS * Math.ceil(pictures / WEB_PICTURE_PARALLEL) + 3000;
                html = (btn ? await runBusy(btn, embed, { label: strings.busy.saving, kind: 'network', timeoutMs: limit }) : await embed()) ?? built;
            }
            const name = housePageFileName(house, names);
            const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = name;
            a.rel = 'noopener';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            this.showToast(P.saved(name), 4000, { kind: 'person-page' });
            return true;
        } catch {
            this.showToast(P.saveError, 8000, { kind: 'person-page' });
            return false;
        }
    },

    // ── The house's story (spec 145 T4) ──

    /** "Write the story of the house": only with `house.story` (a research with its agent; never an archive or the demo). */
    houseStoryPossible(): boolean {
        const b = this.houseResearchBridge();
        return !!b && houseFeature(b.features, 'house.story');
    },

    /** Its label with its mark (the AI badge alone): a new version once the house has a story. */
    houseStoryLabel(research: HouseResearch | null): string {
        const again = !!research?.story && research.story.status !== null;
        return researchBridgeActionLabel(again ? strings.houses.writeStoryAgain : strings.houses.writeStory, 'house-story');
    },

    /** The link that approves the house's story or keeps the approved one (`story?house=A…`), or null. */
    houseStoryUrl(research: HouseResearch | null, how: ResearchStoryDo): string | null {
        return research?.id && research.story ? this.activeResearchLink('story', { house: research.id, storyDo: how }) : null;
    },

    /**
     * Ask the research's agent for the house's story (`POST /houses/story`): its task on top of the queue; the page
     * shows its state then. `el`: the button that waits.
     */
    async askHouseStory(house: TreeHouse, el?: HTMLElement | null): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.story')) return;
        const research = this.housePageResearch(house) ?? this.houseResearchRead(house);
        const ref = research?.id ?? this.houseResearchRow(house)?.key;
        if (!ref) { this.showToast(strings.houses.errStoryNone, 6000); return; }
        const send = (): Promise<HouseStoryWriteResult> => requestHouseStory(b.base, ref, b.features);
        const r: HouseStoryWriteResult | undefined = el ? await runBusy(el, send, { label: strings.busy.sending, kind: 'write' }) : await send();
        if (!r) return;
        if (!r.ok) {
            this.showToast(r.code === 'none' ? strings.houses.errStoryNone
                : houseMaterialError(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : '')), 6000);
            return;
        }
        this.showToast(r.made ? strings.houses.storyAsked : strings.houses.storyMoved, 5000);
        if (r.house) read.set(r.house.key, { rev: this.houseStatesRev(), house: r.house });
        void this.loadHouseStates();
        if (overlayEl()) this.renderHousePage();
    },

    // ── The ⋯ menu ──

    toggleHousePageMenu(house: TreeHouse): void {
        const overlay = overlayEl();
        const menu = overlay?.querySelector<HTMLElement>('.pp-menu');
        if (!overlay || !menu) return;
        if (!menu.hidden) { this.closeHousePageMenu(true); return; }
        const P = strings.houses.page;
        const H = strings.houses;
        const canEdit = !DataManager.housesReadOnly();
        const b = this.houseResearchBridge();
        const more = overlay.querySelector<HTMLElement>('.pp-more');
        pageMenuRuns.clear();
        const item = (key: string, label: string, narrow = false, html = false): string =>
            `<button type="button" class="pp-menu-item${narrow ? ' pp-menu-item--narrow' : ''}" role="menuitem" data-hp-menu="${key}">${html ? label : esc(label)}</button>`;
        const sep = '<div class="pp-menu-sep" role="separator"></div>';
        const groups = [
            [
                item('save', P.save, true), item('book', P.openInBook),
                // The Map tab with the Family houses layer and the house in the middle (spec 030 §9).
                this.houseOnMapPossible(house, this.housePageResearch(house)) ? item('map', P.onMap) : '',
                // Its lists beside the menu, on a phone in a sheet (spec 191 §3).
                canListItems() ? this.housePageListsItem() : '',
                canEdit ? item('name', P.nameMenu) : '',
                // The house's portrait (spec 145 T14 §1): only in a tree that can be changed.
                ...this.housePortraitMenuItems(house.id).map(([key, label]) => item(key, label)),
            ].join(''),
            // The research's groups (spec 145 T31 §3.3), as the row's ⋯: the house's main action with its quiet second
            // line, its other research actions (take over the picture here too), material and one's own research.
            ...(b ? ((r) => [r.main, r.sub, r.own])(this.houseMenuResearchItems(house, more, { page: true, ...(page?.parent ? { parent: page.parent } : {}) })) : [])
                .map(items => items.map(it => {
                    pageMenuRuns.set(it.key, it.run);
                    const label = it.html ?? esc(it.label);
                    return item(it.key, it.note ? `<span class="menu-item-label">${label}<span class="menu-item-note">${esc(it.note)}</span></span>` : label, false, true);
                }).join('')),
            canEdit ? [
                item('merge', H.merge),
                this.houseSplitCandidates(house).length ? item('split', H.split) : '',
            ].join('') : '',
        ].filter(Boolean);
        menu.innerHTML = groups.join(sep);
        menu.hidden = false;
        overlay.querySelector('.pp-more')?.setAttribute('aria-expanded', 'true');
        [...menu.querySelectorAll<HTMLElement>('.pp-menu-item')].find(el => el.getClientRects().length > 0)?.focus();
    },

    /** The ⋯ row "Add to list…" (spec 191 §3), marked while its lists stand beside the menu. */
    housePageListsItem(): string {
        const label = esc(strings.lists.items.toList);
        if (houseListsInSheet()) return `<button type="button" class="pp-menu-item" role="menuitem" data-hp-menu="toList">${label}</button>`;
        return `<button type="button" class="pp-menu-item menu-submenu-row${menuListsOpen ? ' submenu-open' : ''}" role="menuitem" data-hp-menu="toList" aria-haspopup="menu" aria-expanded="${menuListsOpen}">`
            + `<span class="menu-item-label">${label}</span><span class="menu-item-chev" aria-hidden="true">›</span></button>`;
    },

    /** The house's lists beside the ⋯ menu, which stays open under them; one chosen closes both. */
    openHousePageLists(house: TreeHouse, row: HTMLElement): void {
        const menu = row.closest<HTMLElement>('.pp-menu');
        if (!menu) return;
        const now = (): HTMLElement | null => overlayEl()?.querySelector<HTMLElement>('.pp-menu [data-hp-menu="toList"]') ?? null;
        const mark = (open: boolean): void => {
            menuListsOpen = open;
            now()?.classList.toggle('submenu-open', open);
            now()?.setAttribute('aria-expanded', String(open));
        };
        openHouseListFlyout(this, house, row, menu, (how) => {
            mark(false);
            if (how === 'chosen') this.closeHousePageMenu(true);
        }, now);
        mark(true);
    },

    /** The ⋯ items of the house's portrait (§1): Add…, or Change… / Edit crop / Remove; none in a tree that cannot change. */
    housePortraitMenuItems(id: HouseId): [string, string][] {
        if (!this.housePortraitCanEdit(id)) return [];
        const PT = strings.houses.portrait;
        const house = this.treeHouseOf(id);
        // One chosen on another device and only shown so far changes as the tree's own (spec 145 T38).
        if (!DataManager.getData().houses?.[id]?.portrait && !(house && this.housePortraitOnlyShown(house))) return [['portrait-add', PT.add]];
        return [['portrait-change', PT.change], ['portrait-crop', PT.crop], ['portrait-remove', PT.remove]];
    },

    /** "Take over the house picture" is offered (§9): the research can, the tree can change, nothing stored, an address to take, no task yet. */
    housePageTakeOffered(house: TreeHouse): boolean {
        const b = this.houseResearchBridge();
        if (!b) return false;
        const row = this.houseResearchRow(house);
        if (!this.houseLookTake(b.features, row, !DataManager.housesReadOnly())?.button) return false;
        const images = this.housePageResearch(house)?.look?.images ?? [];
        return images.some(im => im.house !== false && !im.file && !!im.url) && !images.some(im => im.file && im.sha && im.house === true);
    },

    /**
     * "Look up house portrait" is offered (spec 145 T15): the research can, the tree can change, no search yet, the
     * research knows the house (else its state says so and it would refuse: house.unknown), and no portrait or the view from above alone (`houseWantsPortrait`, as "Go through the town's houses").
     */
    housePageFindOffered(house: TreeHouse): boolean {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.findPicture') || DataManager.housesReadOnly()) return false;
        if (!houseWantsPortrait(DataManager.getData(), house) || this.houseResearchUnknown(house)) return false;
        return !this.houseLookFind(b.features, this.houseResearchRow(house))?.state;
    },

    /** `redraw`: the page is drawn again, the menu comes back at once and the lists beside it stay. */
    closeHousePageMenu(focusButton: boolean, redraw = false): void {
        if (menuListsOpen && !redraw) closeHeadMenu();
        const overlay = overlayEl();
        const menu = overlay?.querySelector<HTMLElement>('.pp-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        menu.innerHTML = '';
        const btn = overlay?.querySelector<HTMLElement>('.pp-more');
        btn?.setAttribute('aria-expanded', 'false');
        if (focusButton) btn?.focus();
    },

    runHousePageMenu(house: TreeHouse, key: string, el: HTMLElement): void {
        if (key === 'toList' && !houseListsInSheet()) { this.openHousePageLists(house, el); return; }
        const run = pageMenuRuns.get(key);
        this.closeHousePageMenu(false);
        if (key === 'save') { this.showHouseSaveDialog(house, overlayEl()?.querySelector<HTMLElement>('.pp-more') ?? null); return; }
        if (key === 'book') {
            // The book's dialog opens over the page, on this house (spec 030 §8).
            this.openBookDialog({ kind: 'menu' }, undefined, { output: 'book', selection: { kind: 'house', place: house.ref.town, house: house.text } });
            return;
        }
        if (key === 'map') { this.showHouseOnMap(house, this.housePageResearch(house)); return; }
        if (key === 'toList') { openHouseListSheet(this, house); return; }
        if (key === 'name') {
            if (!page || DataManager.housesReadOnly()) return;
            page.editingName = true;
            this.startHouseNameEdit();
            return;
        }
        // The research's items (houseMenuResearchItems): run as the row's ⋯ runs them.
        if (run) { run(); return; }
        const more = overlayEl()?.querySelector<HTMLElement>('.pp-more') ?? null;
        if (key === 'portrait-add' || key === 'portrait-change') { this.pickHousePortrait(house.id, { change: key === 'portrait-change', anchor: more }); return; }
        if (key === 'portrait-crop' || key === 'portrait-remove') {
            const act = (): void => {
                if (key === 'portrait-crop') void this.editHousePortraitCrop(house.id);
                else this.removeHousePortrait(house.id);
            };
            if (!this.housePortraitOnlyShown(house)) { act(); return; }
            void this.bringHousePortrait(house.id).then(ok => { if (ok) act(); else this.showToast(strings.portrait.pickFailed); });
            return;
        }
        if (key === 'merge' || key === 'split') {
            // The Houses window's dialogs: the window on this house under them.
            const parent = page?.parent ?? null;
            this.closeHousePage({ restore: false });
            if (!document.getElementById('houses-modal')) {
                this.showHousesWindow({ town: house.ref.town, house: house.id, ...(parent && parent !== 'houses-modal' ? { parent } : {}) });
            } else {
                this.openDialogById('houses-modal');
                this.refreshHousesWindow();
            }
            if (key === 'merge') this.showHouseMergeDialog(house.id);
            else this.showHouseSplitDialog(house.id);
        }
    },
});
