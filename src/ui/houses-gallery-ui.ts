/**
 * The house gallery's page (spec 145 T29): the houses' portraits by town in the Houses list's order, a page window
 * like the house page's ("‹ Houses", Print, Save HTML, ⋯), each picture large in the viewer with its source and
 * "House page ›". Opened from the Houses window (its heading or a town's), from a house page (its town, at its
 * tile) and back from a house page opened in it, at the same place.
 *
 * `parent`: the dialog under it (the Houses window, a house page) hides while the gallery is open and comes back
 * when it closes.
 */

import { treeHouses, treeHousesOf } from '../tree-held.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import type { HouseId } from '../types.js';
import { canListItems } from './item-list-add.js';
import { houseListItems } from './house-list-ui.js';
import { houseAlertSymsHtml, openHouseAlertPanel } from './house-alert-ui.js';
import { houseTitle, treeHasPrivatePictures, type TreeHouse } from '../houses.js';
import { dataUrlImageSize } from '../photo.js';
import { galleryFileCount, galleryFileModel, galleryItemOf, galleryModel, galleryZoomSource, type GalleryItem, type GalleryModel } from '../houses-gallery.js';
import { buildHousesGalleryDocument, galleryArticleHtml, galleryTocItems, housesGalleryFileName } from '../houses-gallery-html.js';
import { houseFilePortrait, housePortraitCredit, housePortraitSourceUrl } from '../house-page.js';
import { fetchThumb } from '../materials.js';
import { giftFileHasHousePictures, giftFileHousePicture } from '../gift-file-research.js';
import { loadBookHouseResearch } from '../book-house-research.js';
import { bridgeStoredPictureDeps, houseStoredPictureShas, loadHouseStoredPictures } from '../house-stored-pictures.js';
import { embedWebPictures, webPictureSources } from '../web-pictures.js';
import { SettingsManager } from '../settings.js';
import type { HouseResearch } from '../house-bridge.js';
import { closeImageViewer, type ViewerSlots } from './image-viewer.js';
import { houseViewerHouseIndex, houseViewerOpen, houseViewerRedraw, houseViewerReset, openHouseViewer, type HouseViewerHouse } from './house-viewer-list.js';
import { houseGalleryExtras, type GalleryExtras } from '../houses-gallery-extras.js';
import { remoteThumbSha } from '../image-ref.js';
import { imageUrl, imageUrlNow, startImageHydrator } from '../image-src.js';
import { poolRefIds } from '../image-expand.js';
import { withImagesWhole } from '../page-images.js';
import { appFontFaceCss, POSTER_SERIF_FACES } from '../poster-fonts.js';
import { imagesReadyForPrint } from './output-images.js';
import { bindOutputSwitches, outputSwitchHtml, outputSwitchOn } from './output-switch.js';
import { normalizeModal } from './modal-skeleton.js';
import { runBusy } from './busy.js';
import { ensureHousePageCss, HOUSE_PAGE_ID } from './house-page-ui.js';
import { uiModule } from './module.js';

export const HOUSES_GALLERY_ID = 'houses-gallery-modal';
/** The small dialog of Save HTML (§5, O3). */
export const HOUSES_GALLERY_SAVE_ID = 'houses-gallery-save-modal';
const HOUSES_MODAL_ID = 'houses-modal';

function esc(text: string): string {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

interface GalleryState {
    /** One town's gallery (its key), or the whole tree's. */
    town: string | null;
    /** The dialog under the page (the Houses window, a house page): hidden, back on close. */
    parent: string | null;
    /** The house whose page opened the gallery ("‹ Lomnava čp. 12"). */
    from: HouseId | null;
    /** The tile the focus came back to (Linka), until the next click in the page. */
    selected: HouseId | null;
    /** The tiles in the grid's order (the viewer's list). */
    items: GalleryItem[];
    /** The viewer is open over the gallery. */
    zoom: boolean;
    /** The body's scroll when a house page opened over it: back at the same place (1221). */
    pageScroll?: number;
    /** That page was opened from the tile's name: the focus comes back to it. */
    pageFromName?: boolean;
    userChange: () => void;
}

let gal: GalleryState | null = null;
/** What opened the dialog of Save HTML (the focus goes back to it). */
let saveOpener: HTMLElement | null = null;
/** The research's pictures of the portraits (O2): their 512 px previews by SHA-256, null while one comes or none came. */
const zoomPictures = { base: '', urls: new Map<string, string | null>() };

function overlayEl(): HTMLElement | null {
    return document.getElementById(HOUSES_GALLERY_ID);
}

/** The tree's name for the hero and the file (a file read in browsing: its own name). */
function treeName(): string {
    const id = DataManager.getCurrentTreeId();
    return (id ? TreeManager.getTreeMetadata(id)?.name : DataManager.getEmbeddedEnvelope()?.treeName) ?? '';
}

function itemsKey(items: readonly GalleryItem[]): string {
    return items.map(i => `${i.id}\u0000${i.src.length}\u0000${i.src.slice(-32)}`).join('\u0001');
}

export const housesGalleryMethods = uiModule({
    /** Is the house gallery open (shown or under a house page)? */
    isHousesGalleryOpen(): boolean {
        return !!overlayEl();
    },

    /**
     * Open the house gallery (§3, §6): of one town (`town`, its key), else of the whole tree; `house`: its tile
     * selected and in view; `parent`: the dialog it opens over (hidden, back on close).
     */
    openHousesGallery(opts: { town?: string; house?: HouseId; parent?: string } = {}): void {
        const keepParent = gal?.parent ?? null;
        const keepFrom = gal?.from ?? null;
        this.closeHousesGallery({ restore: false });
        ensureHousePageCss();
        const G = strings.houses.gallery;
        const P = strings.houses.page;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active modal-overlay--page';
        overlay.id = HOUSES_GALLERY_ID;
        overlay.innerHTML = `
            <div class="modal modal--page houses-gallery" role="dialog" aria-modal="true" aria-labelledby="hg-title" data-skeleton="skip">
                <header class="pp-head">
                    <button type="button" class="pp-back hg-back"><span class="pp-back-arrow" aria-hidden="true">‹</span><span class="pp-back-name"></span></button>
                    <div class="pp-titles"><h2 id="hg-title">${esc(G.title)}</h2><span class="pp-sub"></span></div>
                    <span class="pp-mtitle" aria-hidden="true"><span class="pp-mname">${esc(G.title)}</span></span>
                    <button type="button" class="pp-hbtn hg-all" hidden>${esc(strings.houses.townAll)}</button>
                    <button type="button" class="pp-hbtn pp-print">${esc(strings.personPage.print)}</button>
                    <button type="button" class="pp-hbtn pp-save">${esc(P.save)}</button>
                    <button type="button" class="pp-hbtn pp-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(P.more)}">⋯</button>
                    <button type="button" class="pp-close" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </header>
                <div class="pp-menu" role="menu" aria-label="${esc(P.more)}" hidden></div>
                <div class="pp-body" tabindex="-1"></div>
            </div>`;
        document.body.appendChild(overlay);

        // The dialog it was opened over hides and comes back on close (the Houses window, a house page).
        const under = opts.parent ?? keepParent;
        const parentId = under && (under === keepParent || document.getElementById(under)?.classList.contains('active')) ? under : null;
        if (parentId) {
            if (!this.dialogStack.includes(parentId)) this.pushDialog(parentId);
            this.closeDialogById(parentId);
        }
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSES_GALLERY_ID);
        this.pushDialog(HOUSES_GALLERY_ID);

        let queued = false;
        const userChange = (): void => {
            if (queued) return;
            queued = true;
            requestAnimationFrame(() => {
                queued = false;
                if (overlayEl()) this.housesGalleryRefresh();
            });
        };
        const from = parentId === HOUSE_PAGE_ID ? opts.house ?? keepFrom : parentId === keepParent ? keepFrom : null;
        gal = { town: opts.town ?? null, parent: parentId, from: from ?? null, selected: opts.house ?? null, items: [], zoom: false, userChange };
        window.addEventListener('strom:user-change', userChange);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) { this.closeHousesGallery(); return; }
            this.onHousesGalleryClick(e);
        });
        overlay.addEventListener('keydown', (e) => this.onHousesGalleryKey(e));
        this.renderHousesGallery(false);
        const body = overlay.querySelector<HTMLElement>('.pp-body');
        const tile = opts.house ? this.housesGalleryTile(opts.house) : null;
        if (tile) {
            tile.focus({ preventScroll: true });
            tile.scrollIntoView({ block: 'center' });
        } else body?.focus({ preventScroll: true });
    },

    /** Close the gallery; the dialog it was opened over comes back (unless `restore` is false). */
    closeHousesGallery(opts: { restore?: boolean } = {}): void {
        const overlay = overlayEl();
        const was = gal;
        if (was) window.removeEventListener('strom:user-change', was.userChange);
        if (was?.zoom && houseViewerOpen()) closeImageViewer();
        gal = null;
        this.closeHousesGallerySaveDialog();
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSES_GALLERY_ID);
        overlay?.remove();
        if (!was?.parent || opts.restore === false) return;
        if (!document.getElementById(was.parent)) return;
        this.openDialogById(was.parent);
        if (was.parent === HOUSES_MODAL_ID) this.refreshHousesWindow();
        if (was.parent === HOUSE_PAGE_ID) this.refreshHousePage();
    },

    /** "‹ Houses" / "‹ <house>": back to what opened it; opened from elsewhere: the Houses window on its town. */
    housesGalleryBack(): void {
        const was = gal;
        if (!was) return;
        if (was.parent && document.getElementById(was.parent)) {
            this.closeHousesGallery();
            return;
        }
        this.closeHousesGallery({ restore: false });
        this.showHousesWindow({ ...(was.town ? { town: was.town } : {}) });
    },

    /** Escape (§5): the dialog of Save HTML, the ⋯ menu, then the page (the viewer closes itself first). False: not the gallery's. */
    housesGalleryEscape(topId: string | undefined): boolean {
        if (topId === HOUSES_GALLERY_SAVE_ID) { this.closeHousesGallerySaveDialog(); return true; }
        if (topId !== HOUSES_GALLERY_ID) return false;
        const menu = overlayEl()?.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden) { this.closeHousesGalleryMenu(true); return true; }
        this.closeHousesGallery();
        return true;
    },

    /** The gallery's model now: its town or the whole tree, the Houses window's sort; the walk only where it can be done. */
    housesGalleryModel(walk = true): GalleryModel {
        const data = DataManager.getData();
        const editable = !DataManager.housesReadOnly() && !DataManager.isBrowse();
        const doneOf = this.houseDoneOf() ?? undefined;
        return galleryModel(data, treeHousesOf(data), {
            ...(gal?.town ? { town: gal.town } : {}),
            sort: this.housesWindowSort(), ...(doneOf ? { doneOf } : {}), lang: getCurrentLanguage(),
            shownOf: this.housesShownOf(),
            ...(walk && editable ? { researchOf: this.houseWalkResearchOf() } : {}),
        });
    },

    /** Draw the page, its scroll kept (`keepScroll`); the focus stays on the same tile. */
    renderHousesGallery(keepScroll = true): void {
        const overlay = overlayEl();
        if (!overlay || !gal) return;
        const G = strings.houses.gallery;
        const lang = getCurrentLanguage();
        const model = this.housesGalleryModel();
        gal.items = model.towns.flatMap(t => t.items);
        const editable = !DataManager.housesReadOnly() && !DataManager.isBrowse();
        const townName = gal.town ? this.houseTownName(gal.town) : '';
        const tree = treeName();
        const name = townName || tree;
        const emptyHtml = `<div class="hg-empty"><p>${esc(G.empty)}</p>${editable
            ? `<button type="button" class="pp-act hg-open-list">${esc(G.openList)} ›</button>` : ''}</div>`;
        // "maybe family N" on a tile (spec 145 T34): the research's count, only in the app.
        const familyOf = this.houseFamilyOf();
        const byId = familyOf ? new Map(treeHouses().map(h => [h.id, h])) : null;
        const family = familyOf && byId ? (id: HouseId): number => { const h = byId.get(id); return h ? familyOf(h) : 0; } : undefined;
        const article = galleryArticleHtml(model, {
            lang, mode: 'app', name, ...(gal.town ? { town: true } : {}),
            more: canListItems(), syms: houseAlertSymsHtml, missing: { walk: editable }, selected: gal.selected, emptyHtml, ...(family ? { family } : {}),
        });
        const tocItems = !gal.town && model.towns.length >= 3 ? galleryTocItems(model) : [];
        const toc = tocItems.length
            ? `<nav class="pp-toc" aria-label="${esc(strings.personPage.toc)}"><div class="pp-toc-h">${esc(strings.personPage.toc)}</div><ol>`
                + tocItems.map(s => `<li><a class="pp-toc-link sel-tab" data-sel-dir="side" href="#${esc(s.id)}" data-pp-toc="${esc(s.id)}"><span class="sel-l" data-label="${esc(s.label)}">${esc(s.label)}</span></a></li>`).join('')
                + '</ol></nav>'
            : '';
        // The header: back, the title with the tree or the town, "All towns" for one town's gallery.
        const fromHouse = gal.from ? this.treeHouseOf(gal.from) : null;
        const back = gal.parent === HOUSE_PAGE_ID && fromHouse ? houseTitle(fromHouse) : strings.houses.title;
        (overlay.querySelector('.pp-back-name') as HTMLElement).textContent = back;
        (overlay.querySelector('.pp-sub') as HTMLElement).textContent = name;
        (overlay.querySelector('.hg-all') as HTMLElement).hidden = !gal.town;
        this.closeHousesGalleryMenu(false);
        const scroller = overlay.querySelector('.pp-body') as HTMLElement;
        const top = scroller.scrollTop;
        const focused = document.activeElement instanceof HTMLElement && scroller.contains(document.activeElement)
            ? document.activeElement.closest<HTMLElement>('.pp-gal-item')?.dataset.house ?? null : null;
        const onMore = document.activeElement?.matches('.hg-more') === true;
        scroller.innerHTML = `<div class="pp-layout">${toc}${article}</div>`;
        if (gal.items.some(i => i.src.startsWith('\u0000'))) startImageHydrator(document);
        if (keepScroll) scroller.scrollTop = top;
        if (focused) {
            const tile = this.housesGalleryTile(focused as HouseId);
            ((onMore && tile?.parentElement?.querySelector<HTMLElement>('.hg-more')) || tile)?.focus({ preventScroll: true });
        }
    },

    /** A tile's button (its house), or null. */
    housesGalleryTile(id: HouseId): HTMLElement | null {
        return overlayEl()?.querySelector<HTMLElement>(`.pp-gal-item[data-house="${CSS.escape(id)}"] .pp-gal-thumb`) ?? null;
    },

    /** The tile of a house selected (Linka) and focused, in view (§1): after the viewer and after its house page. */
    housesGallerySelect(id: HouseId, keepPlace = false): void {
        const overlay = overlayEl();
        if (!overlay || !gal) return;
        gal.selected = id;
        for (const el of overlay.querySelectorAll('.pp-gal-item.is-selected')) el.classList.remove('is-selected');
        const tile = this.housesGalleryTile(id);
        if (!tile) return;
        tile.closest('.pp-gal-item')?.classList.add('is-selected');
        tile.focus({ preventScroll: true });
        // Back at the same place (1221): moved only when the tile is out of view (the viewer went on to another house).
        if (keepPlace) {
            const body = overlay.querySelector<HTMLElement>('.pp-body')?.getBoundingClientRect();
            const r = tile.getBoundingClientRect();
            if (body && r.bottom > body.top && r.top < body.bottom) return;
        }
        tile.scrollIntoView({ block: 'nearest' });
    },

    /** A house's page over the gallery (its name under the tile, the viewer's "House page ›"); its scroll kept for the way back. */
    housesGalleryOpenPage(id: HouseId, fromName = false): boolean {
        const body = overlayEl()?.querySelector<HTMLElement>('.pp-body');
        if (gal && body) {
            gal.pageScroll = body.scrollTop;
            gal.pageFromName = fromName;
        }
        return this.openHousePage(id, HOUSES_GALLERY_ID);
    },

    /** Back from a house page opened in the gallery (§6): the gallery as it was, at the same place, the house's tile selected. */
    housesGalleryReturn(id: HouseId): void {
        const overlay = overlayEl();
        if (!overlay || !gal) return;
        const top = gal.pageScroll;
        const fromName = gal.pageFromName === true;
        delete gal.pageScroll;
        delete gal.pageFromName;
        this.housesGalleryRefresh();
        const body = overlay.querySelector<HTMLElement>('.pp-body');
        if (body && top !== undefined) body.scrollTop = top;
        this.housesGallerySelect(id, top !== undefined);
        if (fromName) overlay.querySelector<HTMLElement>(`.pp-gal-item[data-house="${CSS.escape(id)}"] .hg-page`)?.focus({ preventScroll: true });
    },

    /** A house's portrait changed (saved, removed, made by itself): the open gallery adds or drops its tile (§9). */
    housesGalleryPortraitChanged(_id?: HouseId): void {
        if (overlayEl()) this.housesGalleryRefresh();
    },

    /**
     * The tree changed under the open gallery (§9): drawn again, its scroll and focus kept; an open viewer goes on with
     * the new list (a house whose picture is gone: the next one, at the end the one before).
     */
    housesGalleryRefresh(): void {
        if (!gal) return;
        const before = gal.items;
        const was = gal.zoom && houseViewerOpen() ? houseViewerHouseIndex() : -1;
        const shown = was >= 0 ? before[was]?.id ?? null : null;
        this.renderHousesGallery(true);
        if (!gal.zoom || !houseViewerOpen()) return;
        if (itemsKey(before) === itemsKey(gal.items)) { houseViewerRedraw(); return; }
        if (!gal.items.length) { closeImageViewer(); return; }
        const at = shown ? gal.items.findIndex(i => i.id === shown) : -1;
        houseViewerReset(this.housesGalleryViewerHouses(gal.items, id => this.housesGalleryOpenPage(id)),
            at >= 0 ? at : Math.min(Math.max(was, 0), gal.items.length - 1));
    },

    onHousesGalleryClick(e: MouseEvent): void {
        const target = e.target as HTMLElement;
        const overlay = overlayEl();
        if (!overlay || !gal) return;
        const menu = overlay.querySelector<HTMLElement>('.pp-menu');
        if (menu && !menu.hidden && !target.closest('.pp-menu') && !target.closest('.pp-more')) this.closeHousesGalleryMenu(false);
        // The tile selected on return goes at the next click in the page (§1).
        if (target.closest('.pp-body') && gal.selected) {
            gal.selected = null;
            for (const el of overlay.querySelectorAll('.pp-gal-item.is-selected')) el.classList.remove('is-selected');
        }

        // The header.
        if (target.closest('.pp-close')) { this.closeHousesGallery(); return; }
        if (target.closest('.hg-back')) { this.housesGalleryBack(); return; }
        if (target.closest('.hg-all')) { this.housesGalleryAllTowns(); return; }
        if (target.closest('.pp-print')) { void this.printHousesGallery(); return; }
        if (target.closest('.pp-save')) { this.showHousesGallerySaveDialog(target.closest<HTMLElement>('.pp-save')); return; }
        if (target.closest('.pp-more')) { this.toggleHousesGalleryMenu(); return; }
        const menuItem = target.closest<HTMLElement>('[data-hg-menu]');
        if (menuItem) { this.runHousesGalleryMenu(menuItem.dataset.hgMenu ?? ''); return; }

        // The contents: scroll the body, never the location hash.
        const tocLink = target.closest<HTMLAnchorElement>('[data-pp-toc]');
        if (tocLink) {
            e.preventDefault();
            overlay.querySelector<HTMLElement>(`#${CSS.escape(tocLink.dataset.ppToc ?? '')}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            return;
        }
        const thumb = target.closest<HTMLElement>('.pp-gal-thumb[data-hg-i]');
        if (thumb) { this.zoomHousesGallery(Number(thumb.dataset.hgI)); return; }
        // A tile's name (1221): the house's page over the gallery; back comes to the same place.
        const pageLink = target.closest<HTMLElement>('.hg-page[data-house]');
        if (pageLink) {
            e.preventDefault();
            this.housesGalleryOpenPage(pageLink.dataset.house as HouseId, true);
            return;
        }
        const more = target.closest<HTMLElement>('.hg-more[data-house]');
        if (more) { this.openHousesGalleryTileMenu(more); return; }
        const syms = target.closest<HTMLElement>('[data-house-alert]');
        if (syms) { openHouseAlertPanel(this, syms); return; }
        const walk = target.closest<HTMLButtonElement>('.hg-walk');
        if (walk) { void this.housesGalleryWalk(walk.dataset.town ?? '', walk); return; }
        if (target.closest('.hg-open-list')) { this.housesGalleryOpenList(); return; }
    },

    /** A tile's ⋯ (spec 191 §3): the house's page, the map, its lists. */
    openHousesGalleryTileMenu(btn: HTMLElement): void {
        const house = this.treeHouseOf(btn.dataset.house as HouseId);
        if (!house) return;
        const s = strings.houses;
        this.openHousesMenu(btn, s.rowMenu(houseTitle(house)), [[
            { key: 'page', label: s.pageItem, run: () => this.housesGalleryOpenPage(house.id, true) },
            ...(this.houseOnMapPossible(house, this.housePageResearch(house))
                ? [{ key: 'map', label: s.page.onMap, run: () => this.showHouseOnMap(house, this.housePageResearch(house)) }] : []),
            ...houseListItems(this, house),
        ]]);
    },

    onHousesGalleryKey(e: KeyboardEvent): void {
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
    },

    /** "All towns" (§1): the whole tree's gallery in place of the town's, at its top; back goes where it went. */
    housesGalleryAllTowns(): void {
        if (!gal) return;
        gal.town = null;
        gal.selected = null;
        this.renderHousesGallery(false);
        const body = overlayEl()?.querySelector<HTMLElement>('.pp-body');
        if (body) { body.scrollTop = 0; body.focus({ preventScroll: true }); }
    },

    /** "Open the Houses list" (⋯, an empty gallery): the Houses window on the gallery's town; the gallery closes. */
    housesGalleryOpenList(): void {
        const was = gal;
        if (!was) return;
        if (was.parent === HOUSES_MODAL_ID && document.getElementById(HOUSES_MODAL_ID)) {
            this.closeHousesGallery();
            return;
        }
        this.closeHousesGallery({ restore: false });
        this.showHousesWindow({ ...(was.town ? { town: was.town } : {}) });
    },

    /** "Go through the town's houses" (§4): the walk, then the gallery with the new portraits (its scroll kept). */
    async housesGalleryWalk(townKey: string, btn: HTMLElement): Promise<void> {
        if (!townKey || DataManager.housesReadOnly() || DataManager.isBrowse()) return;
        await this.runHouseWalk(townKey, btn);
        if (overlayEl()) this.renderHousesGallery(true);
    },

    // ── The viewer (§2) ──

    /**
     * A house's picture large: the viewer over the gallery's tiles (‹ ›, arrows, swipe), its source, what its
     * enlargement adds (spec 145 T32) and "House page ›".
     */
    zoomHousesGallery(index: number): void {
        if (!gal || !gal.items.length) return;
        gal.zoom = true;
        const state = gal;
        openHouseViewer(this.housesGalleryViewerHouses(gal.items, id => this.housesGalleryOpenPage(id)), index, (at) => {
            if (gal !== state) return;
            const shown = gal.items[at];
            gal.zoom = false;
            // The house page opened from the viewer keeps the gallery hidden: the tile is selected on return.
            if (shown && overlayEl()?.classList.contains('active')) this.housesGallerySelect(shown.id);
            else if (shown) gal.selected = shown.id;
        });
    },

    /**
     * One house's picture large outside the gallery (the map's house bubble, 1219): the gallery's viewer with that
     * house alone (its source, what its enlargement adds and "House page ›"). False: the house has no portrait.
     * The portrait changed meanwhile (a snapshot pasted, Undo): the picture drawn again, closed without one.
     */
    zoomHousePortraitAlone(house: TreeHouse): boolean {
        const it = galleryItemOf(this.housesShownOf()(house), house);
        if (!it) return false;
        if (it.src.startsWith('\u0000')) startImageHydrator(document);
        const houses = (item: GalleryItem): HouseViewerHouse[] => this.housesGalleryViewerHouses([item], id => this.openHouse(id));
        let shown = it;
        const changed = (): void => {
            const now = this.treeHouseOf(house.id);
            const next = now ? galleryItemOf(this.housesShownOf()(now), now) : null;
            if (!next) { closeImageViewer(); return; }
            if (itemsKey([next]) === itemsKey([shown])) return;
            shown = next;
            houseViewerReset(houses(next), 0);
        };
        openHouseViewer(houses(it), 0, () => window.removeEventListener('strom:user-change', changed), true);
        window.addEventListener('strom:user-change', changed);
        return true;
    },

    /** The viewer's houses of the app (the gallery's, or one house's alone): each picture as the app shows it large. */
    housesGalleryViewerHouses(items: readonly GalleryItem[], openPage: (id: HouseId) => void): HouseViewerHouse[] {
        const lang = getCurrentLanguage();
        return items.map((it, hi) => {
            const shown = () => { const h = this.treeHouseOf(it.id); return h ? this.housesShownOf()(h) : DataManager.getData().houses?.[it.id]; };
            const zoom = () => {
                const user = shown();
                return { user, z: galleryZoomSource(user, 'app', user?.portrait ? dataUrlImageSize(user.portrait)?.w ?? null : null) };
            };
            return {
                item: it,
                image: (slots: ViewerSlots) => {
                    const { z } = zoom();
                    const research = z?.research ? this.housesGalleryResearchPicture(z.research.sha, hi) : null;
                    if (remoteThumbSha(it.src)) {
                        // The research's picture in place of a portrait (spec 145 T38): from its address in this window.
                        const at = imageUrlNow(it.src);
                        if (research || at) { slots.image(research ?? at, at || null); return; }
                        slots.wait('loading');
                        void imageUrl(it.src).then(url => {
                            if (url && houseViewerOpen() && houseViewerHouseIndex() === hi) houseViewerRedraw(true);
                        });
                        return;
                    }
                    if (research) slots.image(research, it.src);
                    else if (z && z.src !== it.src) slots.image(z.src, it.src);
                    else slots.image(it.src);
                },
                // Of the research's picture known only once the house is read (the panel drawn again then).
                get credit() { return housePortraitCredit(shown()?.portraitSource, lang); },
                get creditUrl() { return housePortraitSourceUrl(shown()?.portraitSource); },
                extras: () => {
                    const { z } = zoom();
                    return this.housesGalleryExtras(it.id, z?.research?.sha ?? null);
                },
                openPage: () => openPage(it.id),
                street: {
                    offered: () => { const h = this.treeHouseOf(it.id); return !!h && this.houseStreetPasteOffered(h); },
                    paste: () => { void this.pasteHouseStreet(it.id); },
                    opened: (id, url, label) => this.housePanoramaOpened(it.id, id, url, label),
                },
            };
        });
    },

    /**
     * What a house's enlargement adds in the app (spec 145 T32): the street view at its point, its pictures from its
     * page (the research's stored picture and its materials' photos read from the bridge, the viewer drawn again
     * when one comes) and its pictures' links; `skipSha`: the research's picture the viewer shows already.
     */
    housesGalleryExtras(id: HouseId, skipSha: string | null): GalleryExtras | null {
        const house = this.treeHouseOf(id);
        if (!house) return null;
        const data = DataManager.getData();
        const research = this.housePageResearch(house, true, () => houseViewerRedraw());
        const b = this.houseResearchBridge();
        const live = !!b;
        return houseGalleryExtras(data, house, research, {
            lang: getCurrentLanguage(), mode: 'app', skipSha,
            ...(live ? { stored: (sha: string) => this.houseStoredPicture(b!.base, sha), material: (sha: string) => this.houseStoredPicture(b!.base, sha), pending: true }
                : !b && giftFileHasHousePictures() ? { stored: giftFileHousePicture } : {}),
        });
    },

    /**
     * The research's picture a portrait was cut from (O2): its 512 px preview from the bridge once read, else null
     * (the portrait meanwhile; the viewer draws the item again when it comes). None without a running research.
     */
    housesGalleryResearchPicture(sha: string, index: number): string | null {
        const b = this.houseResearchBridge();
        if (!b) return null;
        if (zoomPictures.base !== b.base) {
            for (const url of zoomPictures.urls.values()) if (url) URL.revokeObjectURL(url);
            zoomPictures.base = b.base;
            zoomPictures.urls.clear();
        }
        if (zoomPictures.urls.has(sha)) return zoomPictures.urls.get(sha) ?? null;
        zoomPictures.urls.set(sha, null);
        void fetchThumb(b.base, sha, 512).then(r => {
            if (!r.ok || zoomPictures.base !== b.base) return;
            zoomPictures.urls.set(sha, URL.createObjectURL(r.value));
            if (houseViewerOpen() && houseViewerHouseIndex() === index) houseViewerRedraw(true);
        });
        return null;
    },

    // ── The ⋯ menu (§5) ──

    toggleHousesGalleryMenu(): void {
        const overlay = overlayEl();
        const menu = overlay?.querySelector<HTMLElement>('.pp-menu');
        if (!overlay || !menu || !gal) return;
        if (!menu.hidden) { this.closeHousesGalleryMenu(true); return; }
        const G = strings.houses.gallery;
        const item = (key: string, label: string, narrow = false): string =>
            `<button type="button" class="pp-menu-item${narrow ? ' pp-menu-item--narrow' : ''}" role="menuitem" data-hg-menu="${key}">${esc(label)}</button>`;
        menu.innerHTML = [
            gal.town ? item('all', strings.houses.townAll, true) : '',
            item('print', strings.personPage.print, true),
            item('save', strings.houses.page.save, true),
            item('list', G.openList),
        ].join('');
        menu.hidden = false;
        overlay.querySelector('.pp-more')?.setAttribute('aria-expanded', 'true');
        [...menu.querySelectorAll<HTMLElement>('.pp-menu-item')].find(el => el.getClientRects().length > 0)?.focus();
    },

    closeHousesGalleryMenu(focusButton: boolean): void {
        const overlay = overlayEl();
        const menu = overlay?.querySelector<HTMLElement>('.pp-menu');
        if (!menu || menu.hidden) return;
        menu.hidden = true;
        menu.innerHTML = '';
        const btn = overlay?.querySelector<HTMLElement>('.pp-more');
        btn?.setAttribute('aria-expanded', 'false');
        if (focusButton) btn?.focus();
    },

    runHousesGalleryMenu(key: string): void {
        this.closeHousesGalleryMenu(false);
        const more = overlayEl()?.querySelector<HTMLElement>('.pp-more') ?? null;
        if (key === 'all') this.housesGalleryAllTowns();
        else if (key === 'print') void this.printHousesGallery();
        else if (key === 'save') this.showHousesGallerySaveDialog(more);
        else if (key === 'list') this.housesGalleryOpenList();
    },

    // ── Print and Save HTML (§5) ──

    /** Print the gallery alone (4 tiles a row), its lazily loaded pictures loaded first. */
    async printHousesGallery(): Promise<void> {
        const overlay = overlayEl();
        if (!overlay) return;
        await imagesReadyForPrint(overlay);
        if (!overlayEl()) return;
        document.body.classList.add('printing-person-page');
        const done = (): void => {
            document.body.classList.remove('printing-person-page');
            window.removeEventListener('afterprint', done);
        };
        window.addEventListener('afterprint', done);
        window.print();
    },

    /**
     * Save HTML (O3): a small dialog — the gallery, what the file holds, and "Also private pictures" where the tree
     * has such a picture (off by default, as in the Gift). Save makes the file.
     */
    showHousesGallerySaveDialog(opener: HTMLElement | null = null): void {
        if (!gal) return;
        document.getElementById(HOUSES_GALLERY_SAVE_ID)?.remove();
        const G = strings.houses.gallery;
        const PT = strings.houses.portrait;
        const data = DataManager.getData();
        const model = this.housesGalleryModel(false);
        const name = gal.town ? this.houseTownName(gal.town) : treeName();
        // The houses the file holds (after what outputs leave out, a private picture only with its switch), not the window's.
        const countOf = (privatePictures: boolean): number => galleryFileCount(data, model, { privatePictures, now: new Date() });
        const line = (n: number): string => [G.title, name, G.townCount(n)].filter(Boolean).join(' · ');
        const count0 = countOf(false);
        const priv = treeHasPrivatePictures(data);
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active house-save-overlay';
        overlay.id = HOUSES_GALLERY_SAVE_ID;
        overlay.innerHTML = `
            <div class="modal modal--sm house-save-modal" role="dialog" aria-modal="true" aria-labelledby="${HOUSES_GALLERY_SAVE_ID}-title">
                <div class="modal-header">
                    <h2 id="${HOUSES_GALLERY_SAVE_ID}-title">${esc(G.saveTitle)}</h2>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content">
                    <p class="house-save-sub hg-save-count">${esc(line(count0))}</p>
                    <p class="house-save-sub">${esc(G.saveFile)}</p>
                    <p class="house-save-sub house-save-why" id="hg-save-why" role="status">${count0 ? '' : esc(G.saveNone)}</p>
                    ${priv ? `<div class="house-save-opts">${outputSwitchHtml('gallery-private', PT.privateOut, PT.privateOutHint, false)}</div>` : ''}
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary hg-save-go" aria-describedby="hg-save-why"${count0 ? '' : ' disabled'}>${esc(strings.buttons.save)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        const go = overlay.querySelector<HTMLButtonElement>('.hg-save-go')!;
        bindOutputSwitches(overlay, (key, on) => {
            const count = overlay.querySelector<HTMLElement>('.hg-save-count');
            if (key !== 'gallery-private' || !count) return;
            const n = countOf(on);
            count.textContent = line(n);
            // A file without a house is not saved: the reason in the button's place.
            go.disabled = !n;
            (overlay.querySelector('#hg-save-why') as HTMLElement).textContent = n ? '' : G.saveNone;
        });
        const close = (): void => this.closeHousesGallerySaveDialog();
        (overlay.querySelector('.close-btn') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('[data-dismiss]') as HTMLButtonElement).onclick = close;
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        saveOpener = opener;
        go.onclick = async () => {
            const privatePictures = outputSwitchOn(overlay, 'gallery-private') ?? false;
            const ok = await runBusy(go, () => this.saveHousesGallery({ privatePictures }), { label: strings.busy.saving });
            if (ok) this.closeHousesGallerySaveDialog();
        };
        (go.disabled ? overlay.querySelector<HTMLButtonElement>('[data-dismiss]')! : go).focus();
    },

    /** Close the dialog of Save HTML; the focus back to what opened it. */
    closeHousesGallerySaveDialog(): void {
        const el = document.getElementById(HOUSES_GALLERY_SAVE_ID);
        if (!el) return;
        el.remove();
        const back = saveOpener;
        saveOpener = null;
        if (back?.isConnected) back.focus({ preventScroll: true });
        else overlayEl()?.querySelector<HTMLElement>('.pp-body')?.focus({ preventScroll: true });
    },

    /**
     * The saved gallery (O3): one file with the tiles and their enlargements, no links to house pages; each house with
     * the picture a saved file shows (the portrait whole; one for private use only with `privatePictures`, else its
     * view from above, else the house is left out). True when the file was made.
     */
    async saveHousesGallery(choice: { privatePictures: boolean }): Promise<boolean> {
        if (!gal) return false;
        const P = strings.houses.page;
        try {
            const lang = getCurrentLanguage();
            const tree = DataManager.getData();
            const model = this.housesGalleryModel(false);
            const users = model.towns.flatMap(t => t.items.map(i => tree.houses?.[i.id]));
            const data = await withImagesWhole(tree, poolRefIds(users));
            // What the enlargements add (spec 145 T32): the houses' research read from the bridge (or a gift's file),
            // its stored pictures put in, the outputs' choices of web photos and of the location.
            const houses = model.towns.flatMap(t => t.items).map(i => this.treeHouseOf(i.id)).filter((h): h is TreeHouse => !!h);
            const b = this.houseResearchBridge();
            const research = b ? (await loadBookHouseResearch(b.base, houses)).research
                : new Map(houses.map(h => [h.id, this.houseResearchRead(h)] as const).filter((e): e is [HouseId, HouseResearch] => !!e[1]));
            const webPhotos = SettingsManager.isOutputWebPhotos();
            const shas = webPhotos && b ? houseStoredPictureShas(research.values()) : [];
            const stored = shas.length ? await loadHouseStoredPictures(shas, bridgeStoredPictureDeps(b!.base)) : new Map<string, string>();
            const giftStored = !b && webPhotos && giftFileHasHousePictures();
            // The houses and names the outputs show (N1 of the 1219 check), each with the picture a file shows.
            const file = galleryFileModel(data, model, {
                privatePictures: choice.privatePictures, now: new Date(), lang,
                researchOf: (h) => research.get(h.id) ?? null,
                location: SettingsManager.isOutputHouseLocation(),
                webPhotos,
                ...(stored.size ? { stored: (sha: string) => stored.get(sha.toLowerCase()) ?? null }
                    : giftStored ? { stored: (sha: string) => { const g = giftFileHousePicture(sha); return g?.startsWith('data:') ? g : null; } } : {}),
            });
            const name = gal.town ? this.houseTownName(gal.town) : treeName();
            let html = buildHousesGalleryDocument(file, {
                lang, name, now: new Date(), fontCss: appFontFaceCss([...POSTER_SERIF_FACES]),
            });
            // Embed in file (1129): the web pictures downloaded and put in; one that does not come stays from the web.
            if (SettingsManager.isOutputWebPhotosEmbed(webPhotos) && webPictureSources(html).length) html = await embedWebPictures(html);
            const fileName = housesGalleryFileName(lang, name);
            const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            a.rel = 'noopener';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            this.showToast(P.saved(fileName), 4000, { kind: 'person-page' });
            return true;
        } catch {
            this.showToast(P.saveError, 8000, { kind: 'person-page' });
            return false;
        }
    },
});
