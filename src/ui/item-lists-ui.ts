/**
 * The lists of houses and of files in the dialog Lists (spec 191 §5): what
 * their rows are, the detail of the chosen one and its rows. The dialog
 * (./person-lists-ui.ts) keeps the state and runs the actions; the lists of
 * people have their own detail there.
 */

import { DataManager } from '../data.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { itemListAlert, itemListSort, listItems, shownFiles, shownHouses, type ItemFile, type ListItem } from '../item-lists.js';
import { itemRuleKnown } from '../item-list-rules.js';
import { mediaFactsNow, type MediaFacts } from '../item-list-rules-media.js';
import { houseGroupIds } from '../houses-view.js';
import type { ItemList } from '../list-kinds.js';
import type { HouseId, StromData } from '../types.js';
import { itemsByRule, listIsAuto } from '../person-lists-data.js';
import { customMissing } from '../person-list-rules.js';
import { collectHouses, houseIdOf, houseLabel, type TreeHouse } from '../houses.js';
import { cachedMaterialList, cachedMaterials, materialDate, materialType, MATERIAL_LIST_FEATURE, type MaterialItem, type MaterialList } from '../materials.js';
import { overviewItems } from '../materials-overview.js';
import { mediaFactsOf, mediaFactsText, materialSortDate } from '../item-list-media-files.js';
import { materialThumbs } from '../material-thumbs.js';
import { ITEM_LIST_ICON, LIST_KIND_COLOR, listKindIcon } from './list-kind-icon.js';
import { itemAlertSectionHtml, itemNoteHtml } from './person-list-alert-detail.js';
import { materialImageWait, materialItemSha, materialTileLetters } from './materials-ui.js';
import { treeRecords } from './materials-window.js';
import { setTileState, smallImgHtml, waitingTileHtml } from './image-slot.js';
import { uiModule } from './module.js';
import type { UIClass } from './index.js';
import { slideshowIcon } from './slideshow-icon.js';
import { hasPicture } from './slideshow-files.js';

/** The size of the previews asked for (shared with the Materials window's cache). */
const THUMB_PX = 128;
/** The shorter side of a row's preview (index.html, .pl-thumb). */
const TILE_PX = 33;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DOTS = '<span aria-hidden="true">⋯</span>';

/** One row of a list of houses or of files. */
export interface ItemRow {
    /** The row's key in the dialog: its first item's. */
    id: string;
    /** The items it stands for (houses joined by hand are one row). */
    keys: string[];
    name: string;
    /** The name said on its own (a toast, a menu): a house with its town. */
    title: string;
    /** What stands beside the name: the town of a house, the note of a file. */
    meta: string;
    years: string;
    note: string;
    house?: TreeHouse;
    item?: MaterialItem;
    /** A house the tree has no more. */
    gone: boolean;
}

interface ListedFile extends ItemFile { item: MaterialItem }

/** What the rows are found in, read once for a drawing. */
let houses: { key: string; list: TreeHouse[] } | null = null;
let material: { key: string; list: MaterialList | null; off: ReadonlyMap<string, ReadonlySet<string>> | null; items: MaterialItem[] } | null = null;
let files: { items: MaterialItem[]; list: ListedFile[] } | null = null;

/** What the rules of lists of materials know of the files (spec 202); its `key` is a new one only when they are told otherwise. */
let facts: { items: MaterialItem[]; batches: MaterialList['batches'] | null; houses: string; text: string; value: MediaFacts } | null = null;
let factsRound = 0;
/** The facts the lists were last drawn with. */
let factsDrawn = '';
/** Something was drawn without them since: once they are known the lists are drawn again, though they say the same. */
let factsMissed = false;

let drawn: { key: string; rows: Map<ItemList, { items: readonly ListItem[]; rows: ItemRow[] }> } | null = null;

/** The files changed without the tree (the research's materials came): they are read again when a list needs them. */
export function resetItemRows(): void {
    houses = null;
    material = null;
    files = null;
    drawn = null;
}

const dataKey = (): string => `${DataManager.getCurrentTreeId() ?? ''}|${DataManager.getRevision()}`;

function treeHouses(): TreeHouse[] {
    const key = dataKey();
    if (houses?.key !== key) houses = { key, list: collectHouses(DataManager.getData()) };
    return houses.list;
}

/** Every file of the tree and of its research (the items of the Materials window), read once until either changes. */
function materialItems(ui: UIClass): MaterialItem[] {
    const ctx = ui.materialsContext();
    const archive = !!ctx?.caps.list;
    const list = archive ? cachedMaterialList(ctx!.treeId) : null;
    const off = archive ? ui.materialsUnsentOff() : null;
    const key = `${dataKey()}|${archive}`;
    // What a source says of its file is taken as the list has it: whether the research runs now changes nothing.
    if (material?.key !== key || material.list !== list || material.off !== off) {
        material = { key, list, off, items: overviewItems(list, treeRecords(archive), { sourceOf: archive, ...(off?.size ? { unsentOff: off } : {}) }) };
    }
    return material.items;
}

/** The same files as the lists find them. */
function listedFiles(ui: UIClass): ListedFile[] {
    const items = materialItems(ui);
    if (files?.items !== items) {
        files = {
            items,
            list: items.map(item => ({
                sha: materialItemSha(item)?.toLowerCase(), att: item.attachment?.id, file: item.file?.id, name: item.title,
                date: materialSortDate(item.date), hidden: !!item.hidden, item,
            })),
        };
    }
    return files.list;
}

/**
 * The research's keys of the houses its files are material of, where the tree has another (houseRowKeysNow); null when a
 * file has a key the tree does not know and the research's list of houses is not read: the houses of files are not known.
 */
function houseKeysOf(ui: UIClass, items: readonly MaterialItem[]): ReadonlyMap<HouseId, string> | null {
    if (!items.some(i => i.file?.houses?.length)) return new Map();
    const keys = ui.houseRowKeysNow();
    if (keys) return keys;
    const own = new Set<string>(treeHouses().flatMap(houseGroupIds));
    return items.every(i => (i.file?.houses ?? []).every(h => own.has(h.key))) ? new Map() : null;
}

/** The same, read now: the research's files may have come since they were read for a drawing. */
export function allListedFiles(ui: UIClass): readonly ListedFile[] {
    resetItemRows();
    return listedFiles(ui);
}

/** A house the tree has no more: its number and "No longer in the tree · town", the name kept with it split where its key says. */
export function goneHouse(name: string, key: string): { name: string; meta: string } {
    const gone = strings.lists.items.gone;
    for (const m of name.matchAll(/\s+/gu)) {
        const town = name.slice(0, m.index);
        const house = name.slice(m.index + m[0].length);
        if (town && house && houseIdOf(town, house) === key) return { name: houseLabel(house), meta: `${gone} · ${town}` };
    }
    return { name, meta: gone };
}

/**
 * The rows of a list of houses or files, in its order: what is in it now (an automatic one by its rule). Worked out once
 * until the tree, the files, the language or what the rule gives changes.
 */
export function itemRows(ui: UIClass, list: ItemList): ItemRow[] {
    const key = `${dataKey()}|${getCurrentLanguage()}`;
    if (drawn?.key !== key) drawn = { key, rows: new Map() };
    const live = DataManager.liveItemList(list);
    const items = listItems(live);
    let hit = drawn.rows.get(list);
    if (hit?.items !== items) drawn.rows.set(list, hit = { items, rows: rowsOf(ui, live) });
    return hit!.rows;
}

function rowsOf(ui: UIClass, list: ItemList): ItemRow[] {
    if (list.kind === 'media') {
        return shownFiles(list, listedFiles(ui)).map(f => ({
            id: f.key, keys: [f.key], name: f.name, title: f.name, meta: f.note ?? '', years: f.file.item.date ? materialDate(f.file.item.date) : '',
            note: f.note ?? '', item: f.file.item, gone: false,
        }));
    }
    return shownHouses(DataManager.getData(), list, [], treeHouses()).map(h => {
        const number = h.house ? houseLabel(h.house.text) : '';
        return {
            id: h.keys[0]!, keys: h.keys, title: h.name, years: '', note: h.note ?? '', gone: !h.house,
            ...(h.house ? { house: h.house, name: h.house.name ? `${number} · ${h.house.name}` : number, meta: h.house.ref.town } : goneHouse(h.name, h.keys[0]!)),
        };
    });
}

/** Whether what an automatic list holds is not known now (the research has not said it): the last content is shown. */
export const contentUnknown = (list: ItemList): boolean => !!list.custom?.auto && !itemRuleKnown(DataManager.getLineageIndex(), list.custom);

/**
 * How many houses or files an automatic list has: while the files are not known, those of its last content (the rows are
 * only of the ones found here); "–" where neither what the rule gives nor any last content is known: never "0".
 */
export function countShown(list: ItemList, rows: readonly ItemRow[]): number | '–' {
    if (!contentUnknown(list)) return rows.length;
    return (list.kind === 'media' && !mediaFactsNow(DataManager.getData()) ? listItems(list).length : rows.length) || '–';
}

/** The same of a list offered in a choice, where its rows are not drawn. */
export function countOffered(list: ItemList): number | '–' {
    const n = listItems(DataManager.liveItemList(list)).length;
    return !n && contentUnknown(list) ? '–' : n;
}

/** "Houses · 3 · 1 missing", "Houses · 7 · automatic": the line under a list's name in the overview. */
export function itemListMeta(list: ItemList, rows: readonly ItemRow[]): string {
    const t = strings.lists.items;
    if (itemsByRule(list)) {
        const lost = listIsAuto(list) ? customMissing(DataManager.getLineageIndex(), list.custom!)[0] : undefined;
        return t.rowMetaAuto[list.kind](countShown(list, rows)) + (lost ? ` · ${strings.lists.rules.missingRef[lost.kind]}` : '');
    }
    const gone = rows.filter(r => r.gone).length;
    return t.rowMeta[list.kind](rows.length) + (gone ? ` · ${t.missing(gone)}` : '');
}

/** What the detail is drawn from: the parts of the dialog's state it needs. */
export interface ItemDetailState {
    ro: boolean;
    narrow: boolean;
    /** The name with the actions on its row ('' on a phone). */
    nameRow: (acts: string) => string;
    /** The rule's row and, over the numbers, the note about what it refers to ('' = none). */
    ruleRow: string;
    ruleNote: string;
    /** "Edit rule…" of an empty automatic list ('' = not offered). */
    editRule: string;
    menuOpen: boolean;
    sortOpen: boolean;
    symOpen: boolean;
    uaOpen: boolean;
    noteDraft: string | null;
    /** The row whose ⋯ is open. */
    menuRow: string | null;
    /** The row whose note is being typed. */
    noteEdit: { id: string; text: string } | null;
    focusRow: string | null;
}

/** Why the list's Slideshow has nothing to show; null = it has. */
export const listNoPicture = (rows: readonly ItemRow[]): string | null =>
    (hasPicture(rows.flatMap(r => (r.item ? [r.item] : []))) ? null : strings.slideshow.listNoImage);

/** The same for a list of either kind. */
export const listNothingToShow = (kind: ItemList['kind'], rows: readonly ItemRow[]): string | null =>
    (kind === 'media' ? listNoPicture(rows) : rows.some(r => !r.gone) ? null : strings.slideshow.listNoHouse);

/** The chosen list of houses or files. */
export function itemListDetailHtml(list: ItemList, rows: ItemRow[], st: ItemDetailState): string {
    const t = strings.lists;
    const it = t.items;
    const { ro, narrow } = st;
    const kind = list.kind;
    const byRule = itemsByRule(list);
    const unknown = contentUnknown(list);
    const count = countShown(list, rows);
    // Without any row there is no last content to speak of.
    const newerRule = rows.length ? it.newerRule : it.newerRuleNone;
    const offline = rows.length ? it.offline : it.offlineNone;
    const more = ro ? '' : `<button type="button" class="secondary pl-more${st.menuOpen ? ' is-open' : ''}" data-act="menu-detail" data-key="menu-detail" aria-label="${esc(t.actions)}" title="${esc(t.actions)}" aria-haspopup="menu" aria-expanded="${st.menuOpen}">${DOTS}</button>`;
    const inMaterials = kind === 'media' && openListInMaterials.run
        ? `<button type="button" class="secondary" data-act="in-materials" data-key="in-materials"${rows.length ? '' : ' aria-disabled="true"'}>${esc(it.openInMaterials)}</button>` : '';
    // The slideshow of the list's photos (spec 191 §2): the first action.
    // The houses' one is an ordinary button, as people have it (spec 056 §2).
    const why = listNothingToShow(kind, rows);
    const show = kind === 'media' || !narrow
        ? `<button type="button" class="${kind === 'media' ? 'primary' : 'secondary'} pl-show" data-act="play" data-key="play"${why ? ` aria-disabled="true" title="${esc(why)}" aria-describedby="pl-play-why"` : ''}>${slideshowIcon()}<span>${esc(strings.slideshow.play)}</span></button>`
            + (why ? `<span class="pl-play-why" id="pl-play-why">${esc(why)}</span>` : '')
        : '';
    const acts = more || inMaterials || show ? `<div class="pl-acts">${show}${inMaterials}${more}</div>` : '';
    const icon = ITEM_LIST_ICON[kind];
    const sub = narrow ? '' : `<span class="pl-badge" style="color:${LIST_KIND_COLOR[icon]}">${listKindIcon(icon, 13)}<span>${esc((byRule ? it.badgeAuto : it.badge)[kind])}</span></span>`;
    // An automatic list says that its rule fills it, or why it shows the last content (no warning in force).
    const said = !byRule || st.ruleNote ? '' : !listIsAuto(list) ? newerRule : unknown ? offline : t.autoInfo;
    const subParts = sub + (said ? `<span class="pl-sub-note">${esc(said)}</span>` : '');
    const subHtml = subParts ? `<div class="pl-sub">${subParts}</div>` : '';
    const gone = rows.filter(r => r.gone).length;
    const sum = `<div class="pl-sum">${[count === '–' ? t.rules.unknownNow : it.sum[kind](count), ...(gone ? [it.missing(gone)] : [])].map(numberHtml).join('')}</div>`;
    const ua = itemAlertSectionHtml(list, { ro, noteDraft: st.noteDraft, symOpen: st.symOpen, open: st.uaOpen });
    const sort = `<button type="button" class="pl-sort" data-act="sort" data-key="sort" aria-haspopup="menu" aria-expanded="${st.sortOpen}">${esc(t.sortBy(it.sort[itemListSort(list)]))}<span class="pl-caret" aria-hidden="true">▾</span></button>`;
    const title = it.itemsIn[kind](count);
    const head = `<div class="pl-people-head"><span class="pl-people-title">${esc(title)}</span><span class="pl-head-gap"></span>${sort}</div>`;
    const body = rows.length
        ? `<div class="pl-people" role="list" aria-label="${esc(title)}">${itemListRowsHtml(list, rows, st)}</div>`
        : `<div class="pl-people pl-people--empty"><p class="pl-empty-text">${esc(!byRule ? it.empty[kind] : !listIsAuto(list) ? newerRule : unknown ? offline : it.emptyAuto[kind])}</p>${byRule ? st.editRule : ''}</div>`;
    return `${st.nameRow(acts)}${subHtml}${st.ruleRow}${st.ruleNote}${narrow ? acts : ''}${sum}${ua}${head}${body}`;
}

/** "3 houses" with its number bold (the words as the plural gives them). */
function numberHtml(text: string): string {
    const m = /^[\d\s.,\u00a0\u202f]*\d/u.exec(text);
    const lead = m?.[0] ?? '';
    return `<span class="pl-sum-i">${lead ? `<span class="pl-sum-v">${esc(lead)}</span>` : ''}${esc(text.slice(lead.length))}</span>`;
}

/** The rows: the handle, the position, a file's preview, the name, a file's date, the town or the note, ⋯, ×; a house's note under it. */
export function itemListRowsHtml(list: ItemList, rows: readonly ItemRow[], st: ItemDetailState): string {
    const t = strings.lists;
    const it = t.items;
    const { narrow } = st;
    // A rule's rows only open: no handle, ⋯, × nor notes.
    const ro = st.ro || itemsByRule(list);
    const tab = rows.some(r => r.id === st.focusRow) ? st.focusRow : rows[0]?.id;
    return rows.map((r, i) => {
        const id = esc(r.id);
        const handle = !ro && !narrow
            ? `<span class="pl-handle" role="img" aria-label="${esc(t.handle)}" title="${esc(t.handle)}"><span aria-hidden="true">⠿</span></span>` : '';
        const open = st.menuRow === r.id;
        const dots = ro ? '' : `<button type="button" class="pl-dots pl-person-dots${narrow ? '' : ' pl-person-dots--quiet'}${open ? ' is-open' : ''}" data-act="person-menu" data-key="pdots-${id}" aria-label="${esc(`${t.actions}: ${r.name}`)}" aria-haspopup="menu" aria-expanded="${open}"${narrow ? '' : ' tabindex="-1"'}>${DOTS}</button>`;
        const x = ro || narrow || r.gone ? ''
            : `<button type="button" class="pl-x" data-act="remove" data-key="x-${id}" aria-label="${esc(`${t.remove}: ${r.name}`)}" title="${esc(t.remove)}"><span aria-hidden="true">×</span></button>`;
        const goneX = r.gone && !ro
            ? `<button type="button" class="pl-link pl-gone-x" data-act="remove" data-key="x-${id}" aria-label="${esc(`${it.removeShort}: ${r.name}`)}">${esc(it.removeShort)}</button>` : '';
        const thumb = list.kind === 'media' && r.item ? itemThumbHtml(r.item) : '';
        const note = itemNoteHtml(r.id, r.note, {
            ro, edit: st.noteEdit?.id === r.id ? st.noteEdit.text : null, label: it.note[list.kind], inline: list.kind === 'media',
        });
        const described = note.describedBy ? ` aria-describedby="${esc(note.describedBy)}"` : '';
        const meta = `<span class="pl-meta${r.gone ? ' is-gone' : ''}${list.kind === 'houses' ? ' is-town' : ''}" title="${esc(r.meta)}">${esc(r.meta)}</span>`;
        return `<div class="pl-person pl-item${r.gone ? ' is-gone' : ''}${note.cls}" role="listitem" data-pid="${id}" data-key="p-${id}" tabindex="${r.id === tab ? 0 : -1}"${described}>${handle}<span class="pl-num">${i + 1}</span>${thumb}`
            + `<span class="pl-pname" title="${esc(r.name)}">${esc(r.name)}</span>${list.kind === 'media' ? `<span class="pl-years">${esc(r.years)}</span>` : ''}${meta}${goneX}${dots}${x}${note.html}</div>`;
    }).join('');
}

/** A file's small preview: the tree's picture, the research's one (asked for when it comes into view), else its type's letters. */
function itemThumbHtml(item: MaterialItem): string {
    const cls = 'pl-thumb';
    const letters = `<span class="pl-thumb-t">${esc(materialTileLetters(item))}</span>`;
    const attrs = ' aria-hidden="true"';
    const waits = waitingTileHtml(materialImageWait(item), { tag: 'span', cls, px: TILE_PX, content: letters, attrs });
    if (waits) return waits;
    const att = item.attachment;
    if (att && !att.originalOnly && att.mimeType.startsWith('image/') && att.dataUrl) return `<span class="${cls}"${attrs}>${smallImgHtml(att.dataUrl, true)}</span>`;
    const sha = materialItemSha(item);
    if (!sha || item.origin === 'tree' || !['image', 'pdf'].includes(materialType(item.mime, item.name))) return `<span class="${cls}"${attrs}>${letters}</span>`;
    const thumbs = materialThumbs();
    if (thumbs.isBroken(sha, THUMB_PX)) return waitingTileHtml('failed', { tag: 'span', cls, px: TILE_PX, attrs });
    const url = thumbs.urlOf(sha, THUMB_PX);
    if (url) return `<span class="${cls}"${attrs}><img src="${esc(url)}" alt=""></span>`;
    return `<span class="${cls}"${attrs} data-sha="${esc(sha)}"${thumbs.isWaiting(sha, THUMB_PX) ? ' data-img-state="loading"' : ''}>${letters}</span>`;
}

/**
 * "Open in Materials" of a list of files: the Materials window with the filter
 * of that list. The filter comes with the window's own part; until it sets
 * this, the button is not drawn.
 */
export const openListInMaterials: { run: ((ui: UIClass, listId: string) => void) | null } = { run: null };

let seen: IntersectionObserver | null = null;

export const itemListsMethods = uiModule({
    /**
     * The files the rules of lists of materials work with (spec 202, setMediaFilesSource): those of the Materials window,
     * their metadata only, nothing is asked of the research for it. Null when they are not known: a research that lists
     * materials whose whole list was not read here (or one not heard yet, or on a phone), view mode, data that is not the
     * open tree's.
     */
    mediaFactsNow(data: StromData): MediaFacts | null {
        if (DataManager.isViewMode() || data !== DataManager.getData()) return null;
        const ctx = this.materialsContext();
        const archive = !!ctx?.caps.list;
        // A research known not to list materials: the tree's own files are all there are.
        const known = !ctx || (archive ? !!cachedMaterials(ctx.treeId)?.full : !!ctx.env.features && !ctx.env.features.includes(MATERIAL_LIST_FEATURE));
        if (!known) {
            factsMissed = true;
            return null;
        }
        const items = materialItems(this);
        const batches = archive ? cachedMaterialList(ctx!.treeId)?.batches ?? null : null;
        const houseKeys = archive ? houseKeysOf(this, items) : new Map<HouseId, string>();
        const keys = JSON.stringify(houseKeys && [...houseKeys]);
        if (facts?.items === items && facts.batches === batches && facts.houses === keys) return facts.value;
        const made = mediaFactsOf(items, { archive, batches: batches ?? [], houseKeys });
        const text = `${DataManager.getCurrentTreeId() ?? ''}|${mediaFactsText(made, archive)}`;
        const key = facts?.text === text ? facts.value.key : String(++factsRound);
        facts = { items, batches, houses: keys, text, value: { ...made, key } };
        return facts.value;
    },

    /** The automatic lists of materials are worked out and drawn again when the files are told otherwise than last time; nothing is stored. */
    mediaListFactsChanged(): void {
        this.ruleBuilderFactsChanged();
        this.newPersonListFactsChanged();
        if (!DataManager.getItemLists('media').some(listIsAuto)) return;
        const key = mediaFactsNow(DataManager.getData())?.key ?? '';
        if (key === factsDrawn && !(key && factsMissed)) return;
        factsDrawn = key;
        factsMissed = false;
        resetItemRows();
        if (this.isPersonListsOpen()) this.queuePersonListsRender();
        // The Materials window's filter by such a list (it draws only when what the lists hold changed).
        this.refreshMaterialsWindow();
    },

    /** The previews the research has, asked for as their rows come into view. */
    wantItemListThumbs(box: HTMLElement, rows: readonly ItemRow[]): void {
        seen?.disconnect();
        seen = null;
        const waiting = [...box.querySelectorAll<HTMLElement>('.pl-thumb[data-sha]')];
        // The queue's own rules of when the research may be asked (never on a device of the home network).
        if (!waiting.length || !this.houseMaterialThumbsOn()) return;
        const byId = new Map(rows.map(r => [r.id, r.item]));
        const thumbs = materialThumbs();
        const want = (el: HTMLElement): void => {
            const sha = el.dataset.sha!;
            const item = byId.get(el.closest<HTMLElement>('.pl-person')?.dataset.pid ?? '');
            thumbs.want({ sha, px: THUMB_PX, mime: item?.mime, name: item?.file?.name ?? item?.title, bytes: item?.bytes }, url => {
                if (!el.isConnected) return;
                if (!url) {
                    setTileState(el, thumbs.isBroken(sha, THUMB_PX) ? 'failed' : 'none', TILE_PX, el.querySelector('.pl-thumb-t'));
                    return;
                }
                const img = document.createElement('img');
                img.src = url;
                img.alt = '';
                el.replaceChildren(img);
                el.removeAttribute('data-img-state');
            }, () => el.isConnected);
        };
        if (typeof IntersectionObserver !== 'function') { waiting.forEach(want); return; }
        seen = new IntersectionObserver(entries => {
            for (const e of entries) {
                if (!e.isIntersecting) continue;
                seen?.unobserve(e.target);
                want(e.target as HTMLElement);
            }
        });
        waiting.forEach(el => seen!.observe(el));
    },

    /** Open what a row stands for: the house's page, or the file in the viewer with the list's files around it. */
    openItemRow(list: ItemList, id: string, parent: string): void {
        const rows = itemRows(this, list);
        const row = rows.find(r => r.id === id);
        if (row?.house) this.openHouse(row.house.id, parent);
        if (!row?.item) return;
        const items = rows.map(r => r.item).filter((i): i is MaterialItem => !!i);
        this.openMaterialItems(items, items.indexOf(row.item), { where: 'section', label: list.name });
    },
});

/** A list of houses or files that highlights. */
export function itemAlertOn(list: ItemList): boolean {
    return !!itemListAlert(list)?.on;
}
