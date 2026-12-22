/**
 * The viewer over houses' pictures (spec 145 T29 §2, T32): the app's house gallery, one house's picture alone (the
 * map's bubble) and the family pages' window gallery. Each house's picture with its name, its source and what its
 * enlargement adds (T32): the street view's links, the pictures it only links to (↗) and "More pictures (N)", which
 * puts the house's pictures from its page after its own in the list (‹ › through them, then on to the next house).
 */

import { strings, getCurrentLanguage } from '../strings.js';
import type { GalleryItem } from '../houses-gallery.js';
import type { GalleryExtras } from '../houses-gallery-extras.js';
import { galleryExtraCaptionHtml, galleryExtrasLinesHtml } from '../houses-gallery-html.js';
import { pictureHost } from '../house-portrait-candidates.js';
import { openViewerList, redrawViewerList, resetViewerList, viewerListIndex, viewerListOpen, closeImageViewer, type ViewerSlots } from './image-viewer.js';

export interface HouseViewerHouse {
    item: GalleryItem;
    /** The house's own picture on the stage. */
    image: (slots: ViewerSlots, index: number) => void;
    /** Its source's line ("Street view · Google Street View · 2023") and its address. */
    credit: string;
    creditUrl: string | null;
    /** What the enlargement adds, as known now (the app reads the research meanwhile); null none. */
    extras: () => GalleryExtras | null;
    /** "House page ›"; none: no such button. */
    openPage?: () => void;
    /** "Paste snapshot…" by the street view's links (the app, 1222); none, or `offered` false: no button. */
    street?: {
        offered: () => boolean;
        paste: () => void;
        /** A street view's link opened: the source of the snapshot pasted afterwards. */
        opened: (id: string, url: string, label: string) => void;
    };
}

interface Entry { h: number; k: number }

interface HouseViewerState {
    houses: HouseViewerHouse[];
    /** The houses whose pictures are in the list: their count when added. */
    expanded: Map<string, number>;
    entries: Entry[];
    /** One house alone (the map's bubble): no "1 / 1". */
    alone: boolean;
}

let hv: HouseViewerState | null = null;

function entriesOf(houses: readonly HouseViewerHouse[], expanded: ReadonlyMap<string, number>): Entry[] {
    const out: Entry[] = [];
    houses.forEach((h, i) => {
        out.push({ h: i, k: -1 });
        const n = expanded.get(h.item.id) ?? 0;
        for (let k = 0; k < n; k++) out.push({ h: i, k });
    });
    return out;
}

/** The house shown (its index in the houses given), -1 without the viewer. */
export function houseViewerHouseIndex(): number {
    if (!hv || !viewerListOpen()) return -1;
    return hv.entries[viewerListIndex()]?.h ?? -1;
}

/** The viewer shows the houses' list (not another viewer). */
export function houseViewerOpen(): boolean {
    return !!hv && viewerListOpen();
}

/** Draw the shown item again (`stage`: its picture too: one came). */
export function houseViewerRedraw(stage = false): void {
    if (houseViewerOpen()) redrawViewerList({ stage });
}

/** One of the houses' pictures came (the app reads them from the research): the picture shown drawn again, else the panel. */
export function houseViewerPictureCame(): void {
    if (!hv || !viewerListOpen()) return;
    const e = hv.entries[viewerListIndex()];
    redrawViewerList({ stage: !!e && e.k >= 0 });
}

/**
 * The houses changed under the open viewer (the gallery drawn again): the new list, at `houseIndex` (its own
 * picture); the houses whose pictures were added keep them.
 */
export function houseViewerReset(houses: HouseViewerHouse[], houseIndex: number): void {
    if (!hv || !viewerListOpen()) return;
    hv.houses = houses;
    const ids = new Set(houses.map(h => h.item.id));
    for (const id of [...hv.expanded.keys()]) if (!ids.has(id)) hv.expanded.delete(id);
    hv.entries = entriesOf(houses, hv.expanded);
    const at = hv.entries.findIndex(e => e.h === houseIndex && e.k < 0);
    resetViewerList(hv.entries.length, at >= 0 ? at : 0);
}

/**
 * Open the viewer at house `index`; `onClose` gets the house shown last (-1 none); `alone`: one house outside a
 * gallery (the map's bubble), without "1 / 1".
 */
export function openHouseViewer(houses: HouseViewerHouse[], index: number, onClose?: (houseIndex: number) => void, alone = false): void {
    if (!houses.length) return;
    const state: HouseViewerState = { houses, expanded: new Map(), entries: [], alone };
    state.entries = entriesOf(houses, state.expanded);
    hv = state;
    openViewerList({
        count: state.entries.length,
        index: Math.max(0, Math.min(houses.length - 1, index)),
        show: (i, slots) => { if (hv === state) drawEntry(state, i, slots); },
    }, () => {
        const shown = state.entries[viewerListIndex()]?.h ?? -1;
        if (hv === state) hv = null;
        onClose?.(shown);
    });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
}

function headOf(title: string): HTMLElement {
    const head = el('div', 'mv-head');
    const h = el('h2', 'mv-title', title);
    h.id = 'hg-v-title';
    head.appendChild(h);
    return head;
}

function pageButton(state: HouseViewerState, house: HouseViewerHouse): HTMLButtonElement | null {
    if (!house.openPage) return null;
    const page = el('button', 'mv-act', strings.houses.page.open);
    page.type = 'button';
    page.dataset.action = 'house-page';
    page.addEventListener('click', () => {
        const open = house.openPage!;
        if (hv === state) hv = null;
        closeImageViewer();
        open();
    });
    return page;
}

/** "Paste snapshot…" under the street view's links, and which of them was opened. */
function addStreetPaste(body: HTMLElement, id: string, street: NonNullable<HouseViewerHouse['street']>): void {
    const row = body.querySelector<HTMLElement>('.hg-x-street');
    if (!row || !street.offered()) return;
    row.addEventListener('click', (e) => {
        const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-pano]');
        if (a) street.opened(a.dataset.pano ?? '', a.href, a.textContent?.replace(/\s*\u2197$/, '') ?? '');
    });
    const btn = el('button', 'mv-act', strings.houses.portrait.streetPaste);
    btn.type = 'button';
    btn.dataset.streetPaste = id;
    btn.addEventListener('click', () => street.paste());
    const p = el('p', 'hg-x-paste');
    p.appendChild(btn);
    row.after(p);
}

function drawEntry(state: HouseViewerState, i: number, slots: ViewerSlots): void {
    const e = state.entries[i];
    const house = e ? state.houses[e.h] : undefined;
    if (!e || !house) return;
    const P = strings.personPage;
    const G = strings.houses.gallery;
    const lang = getCurrentLanguage();
    const n = state.houses.length;
    const counter = state.alone ? '' : P.gal.counter(e.h + 1, n);
    const x = house.extras();
    const panel = slots.panel;
    panel.setAttribute('aria-labelledby', 'hg-v-title');
    slots.note(null);
    const body = el('div', 'mv-body');
    const actions = el('div', 'mv-actions');
    if (e.k >= 0) {
        // One of the house's pictures from its page (T32).
        const pic = x?.pictures[e.k];
        const count = state.expanded.get(house.item.id) ?? 0;
        if (!slots.redraw) {
            if (pic?.src) slots.image(pic.src);
            else slots.wait('loading');
        }
        slots.pos([counter, G.picturePos(e.k + 1, count)].filter(Boolean).join(' · '));
        if (pic) {
            const by = el('p', 'hg-by hg-x-cap');
            by.innerHTML = galleryExtraCaptionHtml(pic, lang);
            if (by.innerHTML) body.appendChild(by);
        }
    } else {
        if (!slots.redraw) house.image(slots, i);
        slots.pos(counter);
        const it = house.item;
        if (it.name) body.appendChild(el('p', 'hg-by hg-by-name', G.quoted(it.name)));
        if (house.credit || house.creditUrl) {
            const by = el('p', 'hg-by', house.credit);
            if (house.creditUrl) {
                if (house.credit) by.append(' · ');
                const a = document.createElement('a');
                a.href = house.creditUrl;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.textContent = `${strings.houses.portrait.source(pictureHost(house.creditUrl))}`;
                by.appendChild(a);
            }
            body.appendChild(by);
        }
        if (x) {
            const lines = galleryExtrasLinesHtml({ ...x, pictures: [] }, lang, null);
            if (lines) body.insertAdjacentHTML('beforeend', lines);
            if (house.street && x.street.length) addStreetPaste(body, house.item.id, house.street);
            const count = x.pictures.length;
            if (count) {
                const more = el('button', 'mv-act hg-v-more', G.morePictures(count));
                more.type = 'button';
                more.dataset.action = 'house-more';
                more.addEventListener('click', () => {
                    if (hv !== state) return;
                    state.expanded.set(house.item.id, count);
                    state.entries = entriesOf(state.houses, state.expanded);
                    const at = state.entries.findIndex(en => en.h === e.h && en.k === 0);
                    resetViewerList(state.entries.length, at);
                });
                actions.appendChild(more);
            }
        }
    }
    panel.append(headOf(house.item.title), body, el('div', 'mv-gap'));
    const page = pageButton(state, house);
    if (page) actions.appendChild(page);
    if (actions.childElementCount) {
        const foot = el('div', 'mv-foot');
        foot.appendChild(actions);
        panel.appendChild(foot);
    }
}
