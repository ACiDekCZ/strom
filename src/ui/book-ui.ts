/**
 * The family book's options dialog (1031 §4) and its window (§6.1, §6.2).
 *
 * The dialog: presets in the header; on the left what goes in the book (the
 * whole tree, lineages, the ancestors or descendants of a person), the parts,
 * the detail, notes and researcher data, privacy, the book's language and the
 * title; on the right a live preview of the title page, the outline, the
 * estimate and "Open book". Every change recomputes the estimate without
 * building the book (estimateBook) and is remembered for the tree
 * (src/book-memory.ts: everything but the selection and the title). On a phone
 * the options are rows with a summary, each opening a sub-sheet.
 *
 * The book window: written by the app, its buttons with `data-book-act` wired
 * here — Change options (the dialog again, then the same window rewritten),
 * Save as HTML (a self-contained file without research controls), Share.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { strings, getCurrentLanguage, getStringsForLang } from '../strings.js';
import { PrivacyMode, countLivingPersons, privacyModeLabel } from '../privacy.js';
import { bindPrivacyBlock, privacyBlockHtml, privacyDescText, setPrivacyCount } from './privacy-block.js';
import { HouseId, PersonId, Source, StromData, TreeId } from '../types.js';
import { holdResearchImages, pinResearchImages, storedImagesOf } from '../research-images.js';
import { bookImageSources, bookTitlePage, buildFamilyBook, buildFamilyBookAsync, type BookBuildEnv } from '../book.js';
import { bookFileName, bookPreparingHtml } from '../book-window.js';
import {
    BOOK_FAN_MAX, BOOK_FAN_MIN, BOOK_HOUSE_PARTS, BOOK_PART_KEYS, BookDetail, BookEnv, BookEstimate, BookLang, BookOptions, BookPartKey, BookSelectionSpec,
    autoBookTitle, bookFanCenter, bookMainPerson, clampBookFanGenerations, bookChapterHousesFor, bookHouseDefaults, bookHouseMaps, bookHouseMapsState, housesWithLocation, bookHouseStoriesLiving, housesStoryWithLiving, bookHouseRecent, bookPartAvailability, bookSelectionHouses, bookRodCounts, estimateBook,
} from '../book-options.js';
import {
    BOOK_GENERATIONS_DEFAULT, BOOK_GENERATIONS_MAX, BOOK_GENERATIONS_MIN, BookEntry, BookOutput, PAGES_GROUP_KEYS, PagesChoices, PagesGroups, PagesHouses,
    bookEntrySelection, bookOptionsFromMemory, bookRodChoices, clampBookGenerations, loadBookMemory, pagesChoicesFromMemory, saveBookMemory,
} from '../book-memory.js';
import { BookPresetState, choosePreset, initialPresetState, presetValuesChanged } from '../book-preset.js';
import { ImageChoice } from '../image-registry.js';
import {
    PAGE_SET_MINIMAL_FROM_PAGES, PAGE_SET_SPLIT_BYTES, PageSet, PageSetOptions, PageSetSize, buildPageSet, estimatePageSetSize, pageSetFileName,
    pageSetImages, pageSetPrivacyWarning, pageSetSourceIds, sizeVerdict,
    pageSetLivingCount,
} from '../family-pages.js';
import {
    PagesCancelled, PagesFile, PagesJob, PagesZipFailed, buildPagesFile, canSharePagesFile, pagesImageChars, pagesLineIds, savePagesFile, sharePagesFile,
    snapshotData,
} from './family-pages-ui.js';
import { confirmMemoryForOutput, outputNearLimit, type OutputCheck } from './memory-limit-ui.js';
import { pageSetZipName } from '../family-pages-html.js';
import { LineageIndex, Rod, RodId, ancestorCount, buildLineages, familySet, personRodRow, rodLabels, rods as allRods, selection, stepRing, type FamilyAxes, type FamilyRing } from '../lineage.js';
import { familySpecOf, selectionPersonIds } from '../view-selection.js';
import { listDisplayName, personListsOf } from '../person-lists.js';
import { ringStepperHtml } from './ring-stepper.js';
import { MultiPersonPicker } from '../person-picker.js';
import { bookItalicFontCss } from '../book-font.js';
import { appFontFaceCss, POSTER_SERIF_FACES } from '../poster-fonts.js';
import { shownName } from '../person-name.js';
import { displayYear, yearSpanText } from '../dates.js';
import { openPersonPopover, openSearchPopover, type SearchPopoverRow } from './person-popover.js';
import { collectHouses, findHouse, hasNumberedHouse, houseLabel, houseTitle, treeHasPrivatePictures, type TreeHouse } from '../houses.js';
import { loadBookHouseResearch, type BookHouseResearch } from '../book-house-research.js';
import { protectedHouseIndex } from '../person-page.js';
import { housePicturesOf } from '../house-page.js';
import { houseStatus, type HouseResearch } from '../house-bridge.js';
import type { HouseMapShots } from '../house-map-shot.js';
import { houseShotRequests, prepareHouseShots } from './house-map-shots.js';
import { houseMatches, houseSearchText } from '../houses-view.js';
import { readRecent } from './tree-overview.js';
import { uiModule } from './module.js';
import { activatedElement, BUSY_MIN_MS, BUSY_SHOW_MS, busySpinHtml, nextPaint } from './busy.js';
import { imagesBeforeOutput } from './output-images.js';
import { excerptStandIns, textBlobWithImages, textWithImageUrls, treeWithPoolStandIns } from '../image-standin.js';
import { withOutputImages, type OutputExcerpts } from '../output-research-images.js';
import { embedWebPictures } from '../web-pictures.js';
import { spoolFor } from '../spool.js';
import { treeImageChars } from '../memory-limit.js';
import { showProgressToast, type ProgressToastHandle } from './toast.js';
import type { HistoryPayload, PersonHistoryEnv } from '../history.js';
import { imageLoads } from '../image-loads.js';
import { SettingsManager } from '../settings.js';
import { defaultOutputPrivacy, rememberOutputPrivacy } from '../output-privacy-default.js';
import { GIFT_DEFAULT_DEPTH, GIFT_DEPTHS, giftCutIds, type GiftDepth } from '../gift-tree.js';
import { citationMainShown } from '../citation-gates.js';
import { researchDeviceState } from '../research-link.js';
import { bridgeStoredPictureDeps, houseStoredPictureShas, loadHouseStoredPictures, storedPictureLookup } from '../house-stored-pictures.js';

type Kind = 'tree' | 'rods' | 'ancestors' | 'descendants' | 'gift' | 'persons' | 'house' | 'family' | 'list';
type PersonKind = 'ancestors' | 'descendants';
/** The phone's sub-sheets (§4.1, 4b; the pages' rows, 026 6b). */
type Sub = 'sel' | 'parts' | 'detail' | 'notes' | 'privacy' | 'lang' | 'title' | 'families' | 'images' | 'groups' | 'include' | 'houses';
/**
 * The pages' footer (026 §6.5, §6.6): the options with the estimate; the
 * file being built (its progress only after ~1 s); the file ready to save.
 */
type Phase = 'options' | 'building' | 'progress' | 'result' | 'zipFail';

/** The book's memory check: its images are read a few at a time and none kept in the page (image-standin.ts, 1127). */
const BOOK_MEMORY: OutputCheck = { streamed: true, what: 'book' };

/** The book windows' images (object URLs) to free when the window closes or is filled again. */
const bookWindowImages = new WeakMap<Window, () => void>();
/** The research's images each book window was built with (B094): its saved file gets the same ones. */
const bookWindowExcerpts = new WeakMap<Window, OutputExcerpts>();
/** How many of the research's images a book's window was built without. */
const bookWindowMissing = new WeakMap<Window, number>();
/** The images of the last set of pages stay in the app until the next one: it may be saved by its lines yet. */
let unpinPages = (): void => { /* none yet */ };

/**
 * Chosen people are a selection of the pages only (1102 §4.1), but for the people of Export's view; a person's family tree:
 * spec 093 §10 [69]; a house of the book only, for a tree with a numbered house (spec 030 §8); a person's family (spec 164)
 * after the person's descendants, a list of people (spec 084/136) for a tree with a list of people (spec 166 O7, C29).
 */
const KINDS: readonly Kind[] = ['tree', 'rods', 'ancestors', 'descendants', 'family', 'gift', 'house', 'list', 'persons'];
/** The rows of the house popover per group. */
const HOUSE_PICK_LIMIT = 50;
const DETAILS: readonly BookDetail[] = ['brief', 'normal', 'all'];
const LANGS: readonly BookLang[] = ['cs', 'en', 'de', 'pl'];
const IMAGE_CHOICES: readonly ImageChoice[] = ['full', 'small', 'none'];
const INCLUDES = ['map', 'timelines'] as const;
/** The option Houses of the pages (spec 145 T6). */
const HOUSES_CHOICES: readonly PagesHouses[] = ['pages', 'mention', 'none'];
/** The pages' depths of ancestors (1102 §4.1); "All" in the phone's sub-sheet only. */
const ANC_GENS: readonly (number | 'all')[] = [2, 3, 4, 5, 6, 8, 'all'];
const ANC_GENS_DEFAULT = 4;
/** Chips of chosen people shown before "+ N more". */
const SEL_CHIPS = 6;
/** The pages' estimate is recomputed this long after the last change (§6.3). */
const ESTIMATE_DEBOUNCE_MS = 150;
/** The build's progress shows only after this long (§6.5). */
const PROGRESS_AFTER_MS = 1000;
/** The time left is reckoned from the speed of the last this many pages (1102 §7.2). */
const RATE_PAGES = 50;
/** On a phone a large set is faster on a computer (1102 §7.1). */
const PHONE_SLOW_PAGES = 2000;
/** Over this much text a single file is impossible even without images (1102 §7.1). */
const TEXT_OVER_MB = PAGE_SET_SPLIT_BYTES / 1e6;

/** The device saving takes its time on (1102 §7.1): a coarse pointer up to 1024 px is a phone. */
function phoneDevice(): boolean {
    try { return window.matchMedia('(pointer: coarse) and (max-width: 1024px)').matches; } catch { return false; }
}

/** The pages' estimate (§6.3): the set as chosen, its size and the alternatives' sizes. */
interface PagesEstimate {
    set: PageSet;
    size: PageSetSize;
    /** With the images reduced, without the record excerpts: null when that changes nothing. */
    small: number | null;
    noClips: number | null;
    /** The warning about living people under full data, or ''. */
    warn: string;
    clips: number;
    photos: number;
    name: string;
    /** People with only a name and year without pages (1102 §7.3): the option is shown from 1000 pages, applied, and the pages it saves. */
    minimal: boolean;
    minimalShown: boolean;
    minimalSave: number;
    phone: boolean;
}

interface DialogState {
    data: StromData;
    index: LineageIndex;
    /** The lineages the dialog lists: the chapters, plus a small lineage the entry asked for (the pages' window of that lineage). */
    rodChoices: RodId[];
    treeId: string | null;
    treeName: string;
    appLang: BookLang;
    hasHistory: boolean;
    /** The research's history for the lines' timelines (1102 §5); null without it. */
    history: { payload: HistoryPayload; env?: PersonHistoryEnv } | null;
    kind: Kind;
    /** The chosen lineages, the person and the generations: kept while another kind is chosen. */
    rods: RodId[];
    person: PersonId | null;
    gens: Record<PersonKind, number>;
    /** The person in focus when the dialog opened: the ancestor fan's centre while none is chosen (spec 169 D1). */
    focusId: PersonId | null;
    /** The pages' chosen people (not remembered) and depth of ancestors (1102 §4.1). */
    selIds: PersonId[];
    ancGens: number | 'all';
    /** The depth of the ancestors' families of a person's family tree (spec 093 §10). */
    giftDepth: GiftDepth;
    /** The book may take chosen people: the dialog came with the people of Export's current view (spec 093 §10, K2.1). */
    personsBook: boolean;
    /** A person's family (spec 166 O7): the circle, or own axes taken from the window's selection (a step goes to a circle). */
    famRing: FamilyRing;
    famAxes?: FamilyAxes;
    /** The people of the person's family by its key (person, circle), the last one. */
    famCount?: { key: string; n: number };
    /** A list of people (spec 166 C29): the chosen one, and the tree's lists with people (once per opening). */
    listId: string | null;
    lists: Array<{ id: string; name: string; n: number }>;
    /** The house of a book of a house (spec 030 §8): its town and house as the tree writes them; kept while another kind is chosen. */
    house: { place: string; house: string } | null;
    /** The tree has a numbered house: the House tile is offered (book only). */
    hasHouse: boolean;
    /** The tree's houses, worked out once per opening when the House tile is used. */
    houses?: TreeHouse[];
    /** The tree's houses whose history the research has done (the Houses chapter, K7.3). */
    finishedHouses: ReadonlySet<HouseId>;
    /** The research's results of the tree's houses read so far (the locations the book may show, spec 145 T3). */
    houseResearch?: (house: TreeHouse) => HouseResearch | null;
    /** The scope sentence under the house, kept for its house. */
    houseScope?: { key: string; text: string };
    /** The sources whose images the book as chosen shows, by its options (B094). */
    imageSources?: { key: string; list: Source[] };
    /** The pages' build: what of the research's images is missing in the file ('' for none). */
    imagesNote?: string;
    /** The book took the whole tree for chosen people: said once under the selection, until the next change. */
    moved: boolean;
    /** The options apart from the selection (that one comes from kind / rods / person). */
    opts: BookOptions;
    /** Living people of the tree, counted once per opening: 0 → the block says there are none (spec 151 B2). */
    living: number;
    /** Where the protection's mode came from: this tree's last book or pages, the Settings' default, or a change here (none). */
    privacyOrigin: 'tree' | 'settings' | null;
    /** The preset chosen, Custom's own values and the hint line (§4.9). */
    presets: BookPresetState;
    titleEdited: boolean;
    /** The book window to rewrite ("Change options"), or null for a new one. */
    win: Window | null;
    sub: Sub | null;
    /** The book to print or the linked pages (026 §6.1). */
    output: BookOutput;
    pages: PagesChoices;
    phase: Phase;
    est: PagesEstimate | null;
    estTimer: number | null;
    /**
     * The book's estimates by their options (a large tree's is counted after a painted frame, §8): the
     * last few kept, so a choice and back shows the one counted before at once.
     */
    bookEsts?: Map<string, BookEstimate | null>;
    bookEstPending?: string | null;
    /** The title page's automatic title and period by the options that change them (bookTitlePage), the last few. */
    titlePages?: Map<string, { title: string; period: string }>;
    job: PagesJob | null;
    prog: { done: number; total: number; text: string };
    file: PagesFile | null;
    /** The set of files chosen over 15 MB (§6.3, §6.4); over 50 MB it is the only way. */
    zip: boolean;
    /** No pages for people with only a name and year: chosen in the dialog (not remembered), null = on from 1000 pages (1102 §7.3). */
    minimal: boolean | null;
    /** The build waits while the app is hidden (1102 §7.2). */
    paused: boolean;
    /** The pages done by time, for the time left (the last 50 pages). */
    rate: { t: number; done: number }[];
    /** What the build was started with: the lines of a set too large to write are saved from it (§7.5). */
    started: { sel: BookSelectionSpec; opts: PageSetOptions; data: StromData; images?: OutputExcerpts } | null;
}

/** Whether "Save file" makes the set of files: chosen over 15 MB, always over 50 MB (§6.3). */
/** How much longer than the estimate a save may take: another program's load, a slower disk (prod 3.33.0 N4). */
export const PAGE_SET_TIME_SPREAD = 2;

/** The footer's time (prod 3.33.0 N4): under a minute as it is, from a minute a span of minutes, not a promise. */
export function estimateTimeText(sec: number): string {
    const F = strings.familyPages;
    if (sec < 60) return F.dur(sec);
    const from = Math.max(1, Math.round(sec / 60));
    return F.durSpan(from, Math.max(from + 1, Math.ceil(sec * PAGE_SET_TIME_SPREAD / 60)));
}

function savesZip(s: DialogState): boolean {
    const v = s.est ? sizeVerdict(s.est.size.bytes) : 'ok';
    return v === 'set' || (v === 'big' && s.zip);
}

let st: DialogState | null = null;

/** The book's building stopped: Cancel in the progress toast, or its window closed meanwhile. */
class BookBuildStopped extends Error {}
/** The build going on with the dialog closed ("Continue in background", 1102 §7.2); its chip in the toolbar. */
let running: DialogState | null = null;
let closePicker: (() => void) | null = null;
/** The open dialog's sentence on the research's missing images, after each sync (B094). */
let syncImagesNote: (() => void) | null = null;
let selPicker: MultiPersonPicker | null = null;

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function appBookLang(): BookLang {
    const cur = getCurrentLanguage();
    return cur === 'cs' ? 'cs' : cur === 'de' ? 'de' : cur === 'pl' ? 'pl' : 'en';
}

function storage(): Storage | null {
    try { return window.localStorage; } catch { return null; }
}

/** The selection the state describes, or null (a person kind without a person). */
function selectionOf(s: DialogState): BookSelectionSpec | null {
    switch (s.kind) {
        case 'tree': return { kind: 'tree' };
        case 'rods': return { kind: 'rods', rods: [...s.rods] };
        case 'persons': return { kind: 'persons', ids: [...s.selIds] };
        case 'gift': return s.person ? { kind: 'gift', personId: s.person, depth: s.giftDepth } : null;
        case 'house': return s.house ? { kind: 'house', place: s.house.place, house: s.house.house } : null;
        case 'family': return s.person ? { kind: 'family', personId: s.person, ring: s.famRing, ...(s.famAxes ? { axes: s.famAxes } : {}) } : null;
        case 'list': return s.listId ? { kind: 'list', listId: s.listId } : null;
        default:
            if (!s.person) return null;
            // The pages' ancestors: the segment's depth (1102 §4.1); the book keeps its stepper.
            if (s.kind === 'ancestors' && s.output === 'pages') return { kind: 'ancestors', person: s.person, generations: s.ancGens };
            return { kind: s.kind, person: s.person, generations: s.gens[s.kind] };
    }
}

/** The tree's houses (once per opening). */
/** The research's results of the last book's houses, read before it was built (K7.3): its save uses them too. */
let bookHouseRead: (BookHouseResearch & { base: string }) | null = null;
/** The cuts of today's map of the last book's houses (spec 145 T3), made before it was built: its save uses them too. */
let bookHouseShots: ReadonlyMap<HouseId, HouseMapShots> | null = null;
/** The research's stored pictures of the last book's houses (spec 145 T14 §8), sha → data URL, read before it was built. */
let bookHouseStored: ReadonlyMap<string, string> | null = null;

function housesOf(s: DialogState): TreeHouse[] {
    if (!s.houses) s.houses = collectHouses(s.data);
    return s.houses;
}

/** What the parts' availability takes besides the data and the options. */
function partsEnvOf(s: DialogState): BookEnv {
    // The tree's houses only for a tree that has some (the Houses chapter and the index of houses, spec 030 §8).
    return {
        index: s.index, hasHistory: s.hasHistory, houses: s.hasHouse ? housesOf(s) : [], finishedHouses: s.finishedHouses,
        ...(s.houseResearch ? { houseResearch: s.houseResearch } : {}),
        ...(s.focusId ? { focusId: s.focusId } : {}),
    };
}

/** The house parts the tree cannot have with these options: not remembered, so their default still follows the tree. */
function unavailableHouseParts(s: DialogState, opts: BookOptions): BookPartKey[] {
    const avail = bookPartAvailability(s.data, opts, partsEnvOf(s));
    return BOOK_HOUSE_PARTS.filter(k => !avail[k].available);
}

/** The chosen house, or null. */
function chosenHouse(s: DialogState): TreeHouse | null {
    return s.house ? findHouse(s.data, s.house.place, s.house.house, housesOf(s)) : null;
}

/**
 * The house a book of a house starts with: one of the person in focus (a
 * house with history first), else the house with history with the most people,
 * else the first house.
 */
function defaultHouse(s: DialogState): { place: string; house: string } | null {
    const houses = housesOf(s);
    const focus = TreeRenderer.getFocusPersonId();
    const byPeople = (list: TreeHouse[]): TreeHouse | undefined =>
        [...list].sort((a, b) => Number(b.overThreshold) - Number(a.overThreshold) || b.persons - a.persons)[0];
    const h = (focus ? byPeople(houses.filter(x => x.personIds.includes(focus))) : undefined) ?? byPeople(houses);
    return h ? { place: h.ref.town, house: h.text } : null;
}

/** "The house's family across generations: 23 people from 1781–1934, …" for the chosen house. */
/**
 * A house's title as markup: the town and the number in their own spans, so a narrow place
 * shortens the town and never the number ("Horní Bělok… čp. 16"); its text is houseTitle's.
 */
function houseTitleHtml(house: TreeHouse): string {
    return `<span class="book-ht">${esc(house.ref.town)}</span> <span class="book-hn">${esc(houseLabel(house.text))}</span>`;
}

function houseScopeText(s: DialogState, house: TreeHouse): string {
    const key = house.id;
    if (s.houseScope?.key === key) return s.houseScope.text;
    const sel = selection(s.index, { kind: 'house', place: house.ref.town, house: house.text });
    const text = strings.book.dlg.houseScope(sel.personIds.length, house.period?.from ?? null, house.period?.to ?? null);
    s.houseScope = { key, text };
    return text;
}

/** The people of a person's family tree (spec 093 §10): the gift's cut of the chosen person. */
function giftCount(s: DialogState): number {
    return s.person ? giftCutIds(s.index, { recipients: [s.person], depth: s.giftDepth, branches: {} }).size : 0;
}

/** The people of the person's family (spec 166 O7): the circle's, counted once per person and circle. */
function famCount(s: DialogState): number {
    if (!s.person) return 0;
    const key = JSON.stringify([s.person, s.famRing, s.famAxes ?? null]);
    if (s.famCount?.key !== key) {
        const spec = familySpecOf({ kind: 'family', personId: s.person, ring: s.famRing, ...(s.famAxes ? { axes: s.famAxes } : {}) });
        s.famCount = { key, n: familySet(s.index, spec).size };
    }
    return s.famCount.n;
}

/** The tree's lists of people with someone in them (spec 166 C29), in the lists' order. */
function treeLists(data: StromData, index: LineageIndex): DialogState['lists'] {
    return personListsOf(data).map(l => ({ id: l.id, name: listDisplayName(l), n: selectionPersonIds(data, index, { kind: 'list', listId: l.id })?.size ?? 0 }))
        .filter(l => l.n > 0);
}

/** The book can be opened: something is chosen (a set of chosen people from two of them; one is a person page). */
function selectionReady(sel: BookSelectionSpec | null): sel is BookSelectionSpec {
    return !!sel && !(sel.kind === 'rods' && sel.rods.length === 0) && !(sel.kind === 'persons' && sel.ids.length < 2);
}

/** One chosen person: the primary button opens the person page's export (1102 §4.1). */
function onePerson(s: DialogState): PersonId | null {
    return s.output === 'pages' && s.kind === 'persons' && s.selIds.length === 1 ? s.selIds[0] : null;
}

function currentOptions(s: DialogState): BookOptions {
    const sel = selectionOf(s) ?? { kind: 'tree' as const };
    const { title: _title, ...rest } = s.opts;
    void _title;
    return { ...rest, selection: sel, ...(s.titleEdited && s.opts.title?.trim() ? { title: s.opts.title.trim() } : {}) };
}

/**
 * The automatic title and the period as the book's title page shows them: from the same protected tree as the
 * book (privacy, a house book's people of the last ~100 years by name only), never a name or year it leaves out.
 */
function titlePage(s: DialogState): { title: string; period: string } {
    const sel = selectionOf(s);
    if (!selectionReady(sel)) return { title: autoBookTitle(s.data, sel ?? { kind: 'tree' }, s.opts.lang, { index: s.index, treeName: s.treeName }), period: '' };
    const opts: BookOptions = { ...currentOptions(s), selection: sel };
    const key = JSON.stringify([sel, opts.privacy, bookHouseRecent(opts), opts.lang]);
    const kept = s.titlePages ??= new Map();
    let tp = kept.get(key);
    if (!tp) {
        tp = bookTitlePage(s.data, opts, { index: s.index, treeName: s.treeName });
        kept.set(key, tp);
        while (kept.size > BOOK_ESTIMATES_KEPT) kept.delete(kept.keys().next().value!);
    }
    return tp;
}

function autoTitle(s: DialogState): string {
    return titlePage(s).title;
}

function personLabel(data: StromData, id: PersonId | null): string {
    const p = id ? data.persons[id] : undefined;
    if (!p || p.isPlaceholder) return '';
    const b = displayYear(p.birthDate), d = displayYear(p.deathDate);
    const years = b || d ? ` (${b}–${d})` : '';
    return shownName(p) + years;
}

/** "Rod Fíšek · kap. 1–19" → ["Rod Fíšek", "kap. 1–19"]. */
function splitOutline(line: string): [string, string] {
    const at = line.lastIndexOf(' · ');
    return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 3)];
}

function canShareFiles(win: Window): boolean {
    try {
        const nav = win.navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
        return typeof nav.share === 'function' && !!nav.canShare?.({ files: [new File([''], 'x.html', { type: 'text/html' })] });
    } catch {
        return false;
    }
}

/** The options' markup (once per opening; sync() keeps it current). */
function optionsHtml(s: DialogState): string {
    const T = strings.book;
    const D = T.dlg;
    const F = strings.familyPages;
    const pages = s.output === 'pages';
    const counts = bookRodCounts(s.data, { index: s.index });
    const persons = Object.values(s.data.persons).filter(p => !p.isPlaceholder).length;
    const hint: Record<Kind, string> = {
        tree: D.treeHint(persons, counts.rods, counts.other),
        rods: D.kindHint.rods, ancestors: D.kindHint.ancestors, descendants: D.kindHint.descendants, gift: D.kindHint.gift, persons: D.kindHint.persons,
        house: D.kindHint.house, family: D.kindHint.family, list: D.kindHint.list,
    };
    // The pages of the whole tree: its lineages and the other families (spec 026 P3 §3.1).
    if (pages) hint.tree = F.treeHintPages(persons, counts.rods);
    const kinds = KINDS.filter(k => (pages || k !== 'persons' || s.personsBook) && (k !== 'house' || (!pages && s.hasHouse))
        && (k !== 'list' || s.lists.length > 0)).map(k => {
        return `<label class="book-kind sel-opt" data-sel-form="tile" data-kind="${k}">`
            + `<input type="radio" name="book-kind" value="${k}">`
            + `<span class="book-kind-text"><span class="book-kind-t">${esc(D.kind[k])}</span><span class="book-kind-h">${esc(hint[k])}</span></span>`
            + (k === 'tree' ? '' : `<button type="button" class="book-kind-sum" data-sub-open="sel" tabindex="-1"><span class="book-sum-v"></span><span class="book-chev" aria-hidden="true">›</span></button>`)
            + `</label>`;
    }).join('');
    const labels = rodLabels(s.index);
    const byId = new Map(allRods(s.index).map(r => [r.id, r]));
    const rods = s.rodChoices.map(id => byId.get(id)).filter((r): r is Rod => !!r).map(r => {
        const period = r.period ? yearSpanText(r.period) : '';
        return `<label class="book-rod-row"><input type="checkbox" value="${esc(r.id)}">`
            + `<span class="book-rod-name">${esc(labels.get(r.id) ?? r.surname)}</span>`
            + `<span class="book-rod-meta">${esc(D.rodMeta(r.realMemberCount, period))}</span></label>`;
    }).join('');
    const partRow = (k: BookPartKey): string => `<label class="book-part" data-part="${k}"><input type="checkbox" value="${k}">`
        + `<span class="book-part-text"><span class="book-part-t">${esc(T.parts[k])}</span><span class="book-part-r"></span></span></label>`;
    // The ancestor fan (spec 169 §1): its row and its options under it in one item of the grid (never in the other column).
    // Its name, steps and count have classes of their own: the book's person and generations stay the only ones of theirs.
    const fanOpts = `<div class="book-fan-opts" hidden>`
        + `<div class="book-person-line book-fan-line book-fan-center" hidden><span class="book-person-l">${esc(D.fanCenter)}</span>`
        + `<button type="button" class="book-person-btn" data-fan-center aria-haspopup="listbox" aria-expanded="false"><span class="book-fan-name"></span><span class="book-caret" aria-hidden="true">▾</span></button></div>`
        + `<div class="book-person-line book-fan-line"><span class="book-person-l">${esc(D.fanGens)}</span>`
        + `<span class="book-fan-gens"><button type="button" class="book-step" data-fan-gen="-1" aria-label="${esc(D.fanFewer)}">−</button>`
        + `<output class="book-fan-n" aria-live="polite"></output>`
        + `<button type="button" class="book-step" data-fan-gen="1" aria-label="${esc(D.fanMore)}">+</button></span></div>`
        + `<p class="book-hint book-fan-hint"></p></div>`;
    const parts = BOOK_PART_KEYS.map(k => k === 'fan'
        ? `<div class="book-part-wrap" data-part-wrap="fan">${partRow(k)}${fanOpts}</div>`
        : partRow(k)).join('');
    const seg = (name: string, items: ReadonlyArray<[string, string]>, label: string): string =>
        `<div class="book-seg sel-seg" role="radiogroup" aria-label="${esc(label)}">`
        + items.map(([v, l]) => `<button type="button" role="radio" class="sel-opt" data-sel-form="seg" data-${name}="${v}">${esc(l)}</button>`).join('') + `</div>`;
    const sw = (key: 'reliability' | 'notes' | 'research' | 'houseRecent' | 'houseMaps' | 'webPhotos' | 'houseStoriesLiving' | 'privatePictures', title: string, hintText: string): string =>
        `<div class="book-switch-row"><button type="button" class="book-switch" role="switch" data-switch="${key}" aria-labelledby="book-sw-${key}">`
        + `<span class="book-switch-track" aria-hidden="true"></span></button>`
        + `<div class="book-switch-text"><span class="book-switch-t" id="book-sw-${key}">${esc(title)}</span><span class="book-hint">${esc(hintText)}</span></div></div>`;
    const sum = (sub: Sub, label: string): string =>
        `<button type="button" class="book-sum-row" data-sub-open="${sub}"><span class="book-sum-l">${esc(label)}</span>`
        + `<span class="book-sum-v" data-sum="${sub}"></span><span class="book-chev" aria-hidden="true">›</span></button>`;
    const head = `<div class="book-sub-head"><button type="button" class="book-sub-back"><span aria-hidden="true">‹</span> ${esc(D.back)}</button>`
        + `<span class="book-sub-title"></span></div>`
        + `<section class="book-sec book-sec-what" data-sec="what"><h3 class="book-sec-h" id="book-what-h">${esc(pages ? F.what : D.what)}</h3>`
        + `<div class="book-kinds" role="radiogroup" aria-labelledby="book-what-h">${kinds}`
        + `</div><p class="book-sel-moved" role="status" hidden></p></section>`
        + `<section class="book-sec book-sec-sel" data-sec="sel"><h3 class="book-sec-h book-sub-only" data-sub-title></h3>`
        + `<div class="book-sel book-sel-tree"><p class="book-hint">${esc(D.treeSentence)}</p></div>`
        + `<div class="book-sel book-sel-rods">`
        + (rods ? `<div class="book-rods-list">${rods}</div>` : `<p class="book-hint">${esc(D.noRods)}</p>`)
        + (counts.other && !pages ? `<p class="book-rods-small">${esc(D.rodsSmall(counts.other))}</p>` : '') + `</div>`
        + `<div class="book-sel book-sel-person"><div class="book-person-line"><span class="book-person-l">${esc(D.person)}</span>`
        + `<button type="button" class="book-person-btn" aria-haspopup="listbox" aria-expanded="false"><span class="book-person-name"></span><span class="book-caret" aria-hidden="true">▾</span></button>`
        + `<span class="book-gens"><button type="button" class="book-step" data-gen="-1" aria-label="${esc(D.fewer)}">−</button>`
        + `<output class="book-gens-n" aria-live="polite"></output>`
        + `<button type="button" class="book-step" data-gen="1" aria-label="${esc(D.more)}">+</button></span></div>`
        + `<p class="book-hint book-gens-t"></p>`
        + (pages ? `<div class="book-anc-line"><span class="book-anc-l" id="book-anc-l">${esc(F.gensOf)}</span>`
            + `<div class="book-seg book-anc-seg sel-seg" role="radiogroup" aria-labelledby="book-anc-l">`
            + ANC_GENS.map(g => `<button type="button" role="radio" class="sel-opt" data-sel-form="seg" data-anc-gen="${g}">${esc(g === 'all' ? F.gensAll : String(g))}</button>`).join('')
            + `</div><span class="book-anc-n" aria-live="polite"></span></div>` : '')
        // A person's family tree (spec 093 §10 [69]): the depth of the ancestors' families.
        + `<div class="book-gift-line"><label class="book-anc-l" for="book-gift-depth">${esc(strings.giftTree.cut.depthH)}</label>`
        + `<select id="book-gift-depth" name="book-gift-depth">`
        + GIFT_DEPTHS.map((d, i) => `<option value="${d}">${esc(strings.giftTree.cut.depth[i])}</option>`).join('')
        + `</select><span class="book-gift-n" aria-live="polite"></span></div>`
        // A person's family (spec 166 O7): the circle's − / + as in the window's selection (spec 164 §1); sync() fills it.
        + `<div class="book-fam-line"></div>`
        + `</div>`
        // A list of people (spec 166 C29): the tree's lists with people, the count beside.
        + (s.lists.length ? `<div class="book-sel book-sel-list"><div class="book-gift-line book-list-line"><label class="book-anc-l" for="book-list">${esc(D.listLabel)}</label>`
            + `<select id="book-list" name="book-list">${s.lists.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</select>`
            + `<span class="book-list-n" aria-live="polite"></span></div></div>` : '')
        // A house (spec 030 §8): the house's button with its search, the scope in a muted sentence.
        + (!pages && s.hasHouse ? `<div class="book-sel book-sel-house"><div class="book-person-line book-house-line"><span class="book-person-l">${esc(D.houseLabel)}</span>`
            + `<button type="button" class="book-house-btn" aria-haspopup="listbox" aria-expanded="false"><span class="book-house-name"></span>`
            + `<span class="book-house-alias"></span><span class="book-caret" aria-hidden="true">▾</span></button></div>`
            + `<p class="book-hint book-house-scope"></p></div>` : '')
        + (pages ? `<div class="book-sel book-sel-persons"><div class="book-sel-picker"></div>`
            + `<p class="book-hint book-sel-state" aria-live="polite"></p>`
            + `<button type="button" class="primary book-sub-done">${esc(F.selDone)}</button></div>` : '')
        + `</section>`;
    // The protection of the living (spec 151 §5): the one block, remembered per tree (strom.book.{treeId}).
    const privacy = (extraHtml: string): string => privacyBlockHtml({
        name: 'book-privacy', mode: s.opts.privacy, origin: s.privacyOrigin, heading: 'section', living: s.living, extraHtml,
    });
    // Web photos in outputs (spec 145 T8): the app's setting (Settings → Data), offered where the houses are.
    const photos = `<div class="book-house-photos" hidden>${sw('webPhotos', strings.outputWebPhotos.bookSwitch, strings.outputWebPhotos.bookSwitchHint)}</div>`
        // The stories of houses with a living person in them (spec 145 T8): offered only when there is such a story.
        + `<div class="book-house-stories" hidden>${sw('houseStoriesLiving', D.houseStoriesLiving, D.houseStoriesLivingHint)}</div>`
        // The houses' portraits for private use (spec 145 T15): the pages (for others) only, with a tree that has one.
        + (pages ? `<div class="book-private-pictures" hidden>${sw('privatePictures', strings.houses.portrait.privateOut, strings.houses.portrait.privateOutHint)}</div>` : '');
    // The houses' locations and maps (spec 145 T3, T10): for a chapter or house pages with a house that has a location.
    const maps = `<div class="book-house-maps" hidden>${sw('houseMaps', strings.outputHouseLocation.housesSwitch, strings.outputHouseLocation.housesSwitchHint)}</div>`;
    if (pages) return head + pagesOptionsHtml(sum, privacy, maps + photos);
    return head
        + `<div class="book-sum">${sum('parts', D.parts)}${sum('detail', D.detail)}${sum('notes', D.notesRow)}`
        + `${sum('privacy', strings.privacy.label)}${sum('lang', D.lang)}${sum('title', D.title)}</div>`
        + `<section class="book-sec" data-sec="parts"><h3 class="book-sec-h">${esc(D.parts)}</h3><div class="book-parts">${parts}</div>`
        + `${maps}${photos}</section>`
        + `<section class="book-sec" data-sec="detail"><h3 class="book-sec-h">${esc(D.detail)}</h3><div class="book-detail-line">`
        + seg('detail', DETAILS.map(d => [d, T.detail[d]] as [string, string]), D.detail)
        + `<p class="book-hint book-detail-hint"></p></div></section>`
        + `<section class="book-sec" data-sec="notes"><h3 class="book-sec-h book-sub-only">${esc(D.notesRow)}</h3>`
        // The facts' marks first (spec 167 §3), then the notes and the researcher data.
        + sw('reliability', D.reliability, D.reliabilityHint) + sw('notes', D.notes, D.notesHint) + sw('research', D.research, D.researchHint) + `</section>`
        // Privacy, then the book's language across the column (all four names whole at every width; question 20).
        + `<section class="book-sec" data-sec="privacy">` + privacy(`<p class="book-hint">${esc(D.privacyHint)}</p>`)
        // A book of a house: people of the last ~100 years by name only (K1.4a), under the protection of the living.
        + `<div class="book-house-recent" hidden>${sw('houseRecent', D.houseRecent, D.houseRecentHint)}</div></section>`
        + `<section class="book-sec" data-sec="lang"><h3 class="book-sec-h">${esc(D.lang)}</h3>`
        + seg('lang', LANGS.map(l => [l, D.langName[l]] as [string, string]), D.lang)
        + `<p class="book-hint">${esc(D.langHint)}</p></section>`
        + `<section class="book-sec" data-sec="title"><h3 class="book-sec-h"><label for="book-title-input">${esc(D.title)}</label></h3>`
        + `<input type="text" id="book-title-input" class="book-title-input" autocomplete="off" spellcheck="false">`
        + `<p class="book-hint book-title-note"></p></section>`;
}

/**
 * The pages' rows (026 §6.2): the protection of the living with its warning,
 * the families, the images, what the pages include; on a phone rows with a
 * summary, each opening a sub-sheet (6b).
 */
function pagesOptionsHtml(sum: (sub: Sub, label: string) => string, privacy: (extraHtml: string) => string, photos: string): string {
    const D = strings.book.dlg;
    const F = strings.familyPages;
    const imgRow = (key: 'clips' | 'photos', label: string): string =>
        `<div class="fp-img-row"><span class="fp-img-l" id="fp-img-${key}">${esc(label)}</span>`
        + `<div class="book-seg sel-seg" role="radiogroup" aria-labelledby="fp-img-${key}">`
        + IMAGE_CHOICES.map(c => `<button type="button" role="radio" class="sel-opt" data-sel-form="seg" data-${key}="${c}">${esc(F.imgChoice[c])}</button>`).join('')
        + `</div><span class="fp-img-n" data-n="${key}"></span></div>`;
    return `<div class="book-sum">${sum('privacy', strings.privacy.label)}${sum('families', F.families)}${sum('groups', F.groupsRow)}${sum('images', F.images)}${sum('include', F.include)}${sum('houses', F.housesRow)}</div>`
        // The living of the selection under full data: a quiet line under the block, no longer a warning (spec 151 §5).
        + `<section class="book-sec" data-sec="privacy">`
        + privacy(`<p class="pv-line fp-living" role="status" hidden></p><p class="book-hint">${esc(F.privacyHint)}</p>`) + `</section>`
        + `<section class="book-sec" data-sec="families"><h3 class="book-sec-h" id="fp-families-h">${esc(F.families)}</h3>`
        + `<div class="book-radios" role="radiogroup" aria-labelledby="fp-families-h">`
        + (['pages', 'section'] as const).map(v => `<label class="book-radio"><input type="radio" name="fp-families" value="${v}"><span>${esc(F.famOpt[v])}</span></label>`).join('')
        + `</div></section>`
        + `<section class="book-sec" data-sec="groups"><h3 class="book-sec-h" id="fp-groups-h">${esc(F.groupsRow)}</h3>`
        + `<div class="fp-inc fp-groups" role="group" aria-labelledby="fp-groups-h">`
        + PAGES_GROUP_KEYS.map(k => `<label class="book-radio"><input type="checkbox" name="fp-grp" value="${k}"><span>${esc(F.groups[k])}</span></label>`).join('')
        + `</div></section>`
        + `<section class="book-sec" data-sec="images"><h3 class="book-sec-h">${esc(F.images)}</h3>`
        + imgRow('clips', F.clips) + imgRow('photos', F.photos) + `</section>`
        + `<section class="book-sec" data-sec="include"><h3 class="book-sec-h" id="fp-inc-h">${esc(F.include)}</h3>`
        + `<div class="fp-inc" role="group" aria-labelledby="fp-inc-h">`
        + INCLUDES.map(k => `<label class="book-radio" data-inc="${k}"><input type="checkbox" name="fp-inc" value="${k}"><span>${esc(F.inc[k])}</span></label>`).join('')
        + `</div><p class="book-hint">${esc(F.alwaysIdx)}</p></section>`
        // The houses (spec 145 T6): only for a selection whose people lived in a house with history.
        + `<section class="book-sec" data-sec="houses" hidden><h3 class="book-sec-h" id="fp-houses-h">${esc(F.housesRow)}</h3>`
        + `<div class="book-radios" role="radiogroup" aria-labelledby="fp-houses-h">`
        + HOUSES_CHOICES.map(v => `<label class="book-radio"><input type="radio" name="fp-houses" value="${v}"><span>${esc(F.housesOpt[v])}</span></label>`).join('')
        + `</div>${photos}</section>`;
}

function setText(root: ParentNode, sel: string, text: string): void {
    root.querySelectorAll<HTMLElement>(sel).forEach(el => { if (el.textContent !== text) el.textContent = text; });
}

/** Bring every control, the preview, the outline and the estimate up to date. */
function sync(s: DialogState): void {
    const modal = document.querySelector<HTMLElement>('#book-modal .book-dlg');
    if (!modal) return;
    const T = strings.book;
    const D = T.dlg;
    const F = strings.familyPages;
    const pages = s.output === 'pages';

    // The output (026 §6.1)
    modal.dataset.out = s.output;
    modal.querySelectorAll<HTMLElement>('.book-out [data-output]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.output === s.output)));
    setText(modal, '.book-out-hint', F.outHint[s.output]);

    // What goes in the book
    modal.querySelectorAll<HTMLInputElement>('input[name="book-kind"]').forEach(i => { i.checked = i.value === s.kind; });
    modal.querySelectorAll<HTMLElement>('.book-kind[data-kind]').forEach(k => k.classList.toggle('is-on', k.dataset.kind === s.kind));
    modal.dataset.kind = s.kind;
    modal.querySelector<HTMLElement>('.book-sel-tree')!.hidden = s.kind !== 'tree';
    modal.querySelector<HTMLElement>('.book-sel-rods')!.hidden = s.kind !== 'rods';
    modal.querySelector<HTMLElement>('.book-sel-person')!.hidden = s.kind !== 'ancestors' && s.kind !== 'descendants' && s.kind !== 'gift' && s.kind !== 'family';
    const selList = modal.querySelector<HTMLElement>('.book-sel-list');
    const list = s.kind === 'list' ? s.lists.find(l => l.id === s.listId) ?? null : null;
    if (selList) {
        selList.hidden = s.kind !== 'list';
        const pick = selList.querySelector<HTMLSelectElement>('#book-list');
        if (pick && s.listId && pick.value !== s.listId) pick.value = s.listId;
        setText(selList, '.book-list-n', list ? F.nPersons(list.n) : '');
    }
    const selPersons = modal.querySelector<HTMLElement>('.book-sel-persons');
    if (selPersons) selPersons.hidden = s.kind !== 'persons';
    const selHouse = modal.querySelector<HTMLElement>('.book-sel-house');
    const house = s.kind === 'house' ? chosenHouse(s) : null;
    if (selHouse) {
        selHouse.hidden = s.kind !== 'house';
        if (s.kind === 'house') {
            const name = modal.querySelector<HTMLElement>('.book-house-name');
            if (name) name.innerHTML = house ? houseTitleHtml(house) : esc(D.chooseHouse);
            const alias = modal.querySelector<HTMLElement>('.book-house-alias');
            if (alias) { alias.hidden = !house?.name; setText(modal, '.book-house-alias', house?.name ?? ''); }
            setText(modal, '.book-house-scope', house ? houseScopeText(s, house) : '');
        }
    }
    const moved = modal.querySelector<HTMLElement>('.book-sel-moved');
    if (moved) {
        moved.hidden = !s.moved || pages;
        setText(modal, '.book-sel-moved', s.moved && !pages ? F.selMoved : '');
    }
    const chosen = new Set(s.rods);
    modal.querySelectorAll<HTMLInputElement>('.book-rod-row input').forEach(i => { i.checked = chosen.has(i.value as RodId); });
    const label = personLabel(s.data, s.person);
    setText(modal, '.book-sel-person .book-person-name', label || D.choosePerson);
    // The pages' ancestors: the segment of depths and the count instead of the stepper (1102 §4.1).
    const ancSeg = pages && s.kind === 'ancestors';
    const gift = s.kind === 'gift';
    const fam = s.kind === 'family';
    const stepper = modal.querySelector<HTMLElement>('.book-sel-person .book-gens');
    if (stepper) stepper.hidden = ancSeg || gift || fam;
    const gensT = modal.querySelector<HTMLElement>('.book-gens-t');
    if (gensT) gensT.hidden = ancSeg || gift || fam;
    const famLine = modal.querySelector<HTMLElement>('.book-fam-line');
    const famN = fam ? famCount(s) : 0;
    if (famLine) {
        famLine.hidden = !fam;
        const html = fam ? ringStepperHtml({ value: s.famAxes ? 'custom' : s.famRing, ...(s.person ? { count: famN } : {}) }) : '';
        if (famLine.dataset.html !== html) { famLine.dataset.html = html; famLine.innerHTML = html; }
    }
    const giftLine = modal.querySelector<HTMLElement>('.book-gift-line');
    if (giftLine) giftLine.hidden = !gift;
    const giftN = gift && s.person ? giftCount(s) : 0;
    if (gift) {
        const sel = modal.querySelector<HTMLSelectElement>('#book-gift-depth');
        if (sel) sel.value = String(s.giftDepth);
        setText(modal, '.book-gift-n', s.person ? strings.giftTree.cut.count(giftN) : '');
    }
    const ancLine = modal.querySelector<HTMLElement>('.book-anc-line');
    if (ancLine) ancLine.hidden = !ancSeg;
    if (ancSeg) {
        modal.querySelectorAll<HTMLElement>('[data-anc-gen]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.ancGen === String(s.ancGens))));
        const c = s.person ? ancestorCount(s.data, s.person, s.ancGens === 'all' ? undefined : s.ancGens) : null;
        setText(modal, '.book-anc-n', c ? F.ancCount(c.known, c.total) : '');
    }
    if (s.kind === 'persons') {
        const n = s.selIds.length;
        const set = s.est && s.est.set.spec.kind === 'persons' ? s.est.set : null;
        const fams = set ? set.familySlug.size : 0;
        // The chosen without a page of their own (protected living people): the footer counts the people's pages.
        // Only the ones the last estimate knew (a newly ticked person is counted when the estimate follows).
        const known = set && set.spec.kind === 'persons' ? set.spec.ids : [];
        const noPage = set ? known.filter(id => s.selIds.includes(id) && !set.personSlug.has(id)).length : 0;
        setText(modal, '.book-sel-state', n === 0 ? F.selNone : n === 1 ? F.selOne
            : F.selMeta(n, fams) + (noPage ? ` · ${F.selNoPage(noPage)}` : ''));
    }
    if (s.kind === 'ancestors' || s.kind === 'descendants') {
        const n = s.gens[s.kind];
        setText(modal, '.book-sel-person .book-gens-n', String(n));
        setText(modal, '.book-gens-t', s.kind === 'ancestors' ? D.gensUp : D.gensDown);
        modal.querySelector<HTMLButtonElement>('[data-gen="-1"]')!.disabled = n <= BOOK_GENERATIONS_MIN;
        modal.querySelector<HTMLButtonElement>('[data-gen="1"]')!.disabled = n >= BOOK_GENERATIONS_MAX;
    }
    modal.querySelectorAll<HTMLInputElement>('input[name="book-privacy"]').forEach(i => { i.checked = i.value === s.opts.privacy; });
    setText(modal, '[data-sec="privacy"] .pv-desc', privacyDescText(s.opts.privacy));

    const sum = (key: string, text: string): void => setText(modal, `[data-sum="${key}"]`, text);
    sum('privacy', s.living ? privacyModeLabel(s.opts.privacy, true) : '');
    const labels = rodLabels(s.index);
    const selSum = s.kind === 'rods' ? (s.rods.map(id => labels.get(id) ?? '').filter(Boolean).join(', ') || D.choose)
        : s.kind === 'persons' ? (s.selIds.length ? F.nPersons(s.selIds.length) : D.choose)
        : s.kind === 'tree' ? ''
        : s.kind === 'gift' ? (s.person ? `${shownName(s.data.persons[s.person])} · ${giftN.toLocaleString(s.appLang)}` : D.choose)
        : s.kind === 'house' ? (house ? houseTitle(house) : D.choose)
        : s.kind === 'family' ? (s.person ? `${shownName(s.data.persons[s.person])} · ${famN.toLocaleString(s.appLang)}` : D.choose)
        : s.kind === 'list' ? (list ? `${list.name} · ${list.n.toLocaleString(s.appLang)}` : D.choose)
        : (s.person ? shownName(s.data.persons[s.person]) : D.choose);
    modal.querySelectorAll<HTMLElement>('.book-kind[data-kind]').forEach(k => {
        const v = k.querySelector<HTMLElement>('.book-sum-v');
        if (!v) return;
        if (k.dataset.kind === s.kind && s.kind === 'house' && house) v.innerHTML = houseTitleHtml(house);
        else v.textContent = k.dataset.kind === s.kind ? selSum : '';
    });

    if (pages) setText(modal, '.book-preset-hint', '');
    const title = pages ? '' : syncBook(s, modal);
    if (pages) syncPages(s, modal);
    syncFoot(s, modal);
    syncImagesNote?.();

    // The phone's sub-sheet
    if (s.sub) modal.dataset.sub = s.sub; else delete modal.dataset.sub;
    const subTitle: Record<Sub, string> = {
        sel: D.kind[s.kind], parts: D.parts, detail: D.detail, notes: D.notesRow, privacy: strings.privacy.label, lang: D.lang, title: D.title,
        families: F.families, images: F.images, groups: F.groupsRow, include: F.include, houses: F.housesRow,
    };
    setText(modal, '.book-sub-title', s.sub ? subTitle[s.sub] : '');
    setText(modal, '[data-sub-title]', D.kind[s.kind]);
    if (!pages) sum('title', title);
}

/** The book's own controls, the preview, the outline and the estimate; returns the title shown. */
function syncBook(s: DialogState, modal: HTMLElement): string {
    const T = strings.book;
    const D = T.dlg;
    const BL = getStringsForLang(s.opts.lang).book;
    const sel = selectionOf(s);
    const ready = selectionReady(sel);
    const opts = currentOptions(s);
    const env = partsEnvOf(s);

    // Presets, and the hint line while Custom is chosen (§4.9)
    const P = s.presets;
    modal.querySelectorAll<HTMLElement>('[data-preset]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.preset === P.preset)));
    const hint = P.preset === 'custom' && P.hint
        ? (P.hint === 'saved' ? D.presetHint.saved : D.presetHint[P.hint](T.preset[P.origin])) : '';
    setText(modal, '.book-preset-hint', hint);
    const customBtn = modal.querySelector<HTMLElement>('[data-preset="custom"]');
    if (hint) customBtn?.setAttribute('aria-describedby', 'book-preset-hint'); else customBtn?.removeAttribute('aria-describedby');

    // Parts: an unavailable one stays in sight, grey, unticked, with its reason (in the app's language)
    // A part made of images still on their way is there (spec 116 §5: the book waits for them).
    const avail = bookPartAvailability(imageLoads.view(s.data), { ...opts, lang: s.appLang }, env);
    let ticked = 0;
    for (const k of BOOK_PART_KEYS) {
        const row = modal.querySelector<HTMLElement>(`.book-part[data-part="${k}"]`);
        const input = row?.querySelector<HTMLInputElement>('input');
        if (!row || !input) continue;
        const on = k === 'families' || (s.opts.parts[k] && avail[k].available);
        if (on) ticked++;
        input.checked = on;
        input.disabled = k === 'families' || !avail[k].available;
        row.classList.toggle('is-off', !avail[k].available);
        // The fan's note (a centre without parents) stands under its options, not under its name (spec 169 §7).
        setText(row, '.book-part-r', avail[k].reason || (k === 'fan' ? '' : avail[k].note) || '');
    }
    syncFan(s, modal, opts, env, avail.fan);

    // Detail, notes, language
    modal.querySelectorAll<HTMLElement>('[data-detail]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.detail === s.opts.detail)));
    setText(modal, '.book-detail-hint', T.detailHint[s.opts.detail]);
    modal.querySelectorAll<HTMLElement>('[data-switch]').forEach(b => {
        const k = b.dataset.switch;
        b.setAttribute('aria-checked', String(k === 'reliability' ? s.opts.reliability : k === 'notes' ? s.opts.notes : k === 'research' ? s.opts.research
            : k === 'houseMaps' ? bookHouseMaps(s.opts) : k === 'webPhotos' ? SettingsManager.isOutputWebPhotos()
            : k === 'houseStoriesLiving' ? bookHouseStoriesLiving(s.opts) : s.opts.houseRecent !== false));
    });
    modal.querySelectorAll<HTMLElement>('.book-house-recent').forEach(el => { el.hidden = s.kind !== 'house'; });
    const mapsShown = avail.houses.available && !!s.opts.parts.houses && bookHouseMapsState(s.data, opts, env).shown;
    modal.querySelectorAll<HTMLElement>('.book-house-maps').forEach(el => { el.hidden = !mapsShown; });
    // Web photos (spec 145 T8): with the Houses chapter whose houses have pictures under a free licence.
    const chapterHouses = avail.houses.available && !!s.opts.parts.houses ? bookChapterHousesFor(s.data, opts, env) : [];
    const photosShown = chapterHouses.some(h => housePicturesOf(env.houseResearch?.(h) ?? null));
    modal.querySelectorAll<HTMLElement>('.book-house-photos').forEach(el => { el.hidden = !photosShown; });
    // The stories of houses with living people (spec 145 T8): with a chapter's house whose story names one.
    const storiesShown = housesStoryWithLiving(s.data, chapterHouses, env.houseResearch);
    modal.querySelectorAll<HTMLElement>('.book-house-stories').forEach(el => { el.hidden = !storiesShown; });
    modal.querySelectorAll<HTMLElement>('[data-lang]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.lang === s.opts.lang)));

    // Title: automatic by the selection and the book's language, until edited
    const auto = autoTitle(s);
    const title = s.titleEdited && s.opts.title?.trim() ? s.opts.title.trim() : auto;
    const input = modal.querySelector<HTMLInputElement>('#book-title-input')!;
    if (!s.titleEdited && input.value !== auto) input.value = auto;
    // The rows written again (back from the pages): the edited title into its field.
    if (s.titleEdited && !input.value && s.opts.title) input.value = s.opts.title;
    const period = titlePage(s).period;
    const note = modal.querySelector<HTMLElement>('.book-title-note')!;
    note.innerHTML = s.titleEdited
        ? `${esc(D.titleEdited)} · <button type="button" class="book-title-revert">${esc(D.titleRevert)}</button>`
        : esc(D.titleAuto(period));

    // The estimate, the outline and the title page
    const counted = ready ? bookEstimateOf(s, opts, env) : null;
    const pending = counted === 'pending';
    const est = pending ? null : counted;
    const estEl = modal.querySelector<HTMLElement>('.book-estimate')!;
    if (pending) estEl.innerHTML = `${busySpinHtml()}${esc(T.estimating)}`;
    else estEl.textContent = est ? T.estimate(est.pages, est.persons, est.chapters) : s.kind === 'rods' ? T.noRodSelected : D.noPerson;
    estEl.classList.toggle('is-empty', !est);
    if (pending) estEl.setAttribute('aria-busy', 'true'); else estEl.removeAttribute('aria-busy');
    // The living of the book as chosen, not of the whole tree (spec 151 P2.5); kept while it is being counted.
    if (!pending) setPrivacyCount(modal, 'book-privacy', est ? est.living : 0, s.opts.privacy);
    const open = modal.querySelector<HTMLButtonElement>('#book-open');
    if (open) open.disabled = !est;
    const outline = modal.querySelector<HTMLElement>('.book-outline')!;
    outline.innerHTML = `<div class="book-outline-h">${esc(BL.contents)}</div>`
        + (est ? `<ol>${est.outline.map(l => { const [a, b] = splitOutline(l); return `<li><span>${esc(a)}</span>${b ? `<span class="book-outline-r">${esc(b)}</span>` : ''}</li>`; }).join('')}</ol>` : '');
    const cover = modal.querySelector<HTMLElement>('.book-cover')!;
    const meta = est ? [BL.persons(est.persons), ...(est.generations ? [BL.generations(est.generations)] : [])].join(' · ') : '';
    cover.innerHTML = `<div class="book-cover-rule"></div><div class="book-cover-title">${esc(title)}</div>`
        + (period ? `<div class="book-cover-sub">${esc(period)}</div>` : '')
        + `<div class="book-cover-foot">${meta ? `<div>${esc(meta)}</div>` : ''}<div>${esc(BL.compiled(new Date().toLocaleDateString(s.opts.lang)))}</div>`
        + (s.opts.privacy !== 'full' ? `<div class="book-cover-prot">${esc(s.opts.privacy === 'omit' ? BL.dlg.coverOmitted : BL.dlg.coverProtected)}</div>` : '') + `</div>`;

    // The phone's summaries
    const sum = (key: string, text: string): void => setText(modal, `[data-sum="${key}"]`, text);
    sum('parts', D.partsCount(ticked, BOOK_PART_KEYS.length));
    sum('detail', T.detail[s.opts.detail]);
    // The switches that are on, in their order ("reliability · notes"), else "no".
    const on = (['reliability', 'notes', 'research'] as const).filter(k => s.opts[k]);
    sum('notes', on.length ? on.map(k => D.notesSummary[k]).join(' · ') : D.notesSummary.none);
    sum('lang', D.langName[s.opts.lang]);
    return title;
}

/**
 * The ancestor fan's options under its row (spec 169 §1, §7): shown while the part is ticked and available; the
 * centre's button only in a book without a main person (D1); the generations 4–6; the hint, at 6 generations its
 * own, and for a centre without parents the note with the steps disabled.
 */
function syncFan(s: DialogState, modal: HTMLElement, opts: BookOptions, env: BookEnv, state: { available: boolean; note?: string }): void {
    const wrap = modal.querySelector<HTMLElement>('[data-part-wrap="fan"]');
    const box = wrap?.querySelector<HTMLElement>('.book-fan-opts');
    if (!wrap || !box) return;
    const D = strings.book.dlg;
    const shown = !!s.opts.parts.fan && state.available;
    box.hidden = !shown;
    if (!shown) return;
    const centerLine = box.querySelector<HTMLElement>('.book-fan-center');
    const chooses = !bookMainPerson(opts.selection) && opts.selection.kind !== 'house' && !PERSON_KINDS.has(s.kind);
    if (centerLine) centerLine.hidden = !chooses;
    if (chooses) {
        const center = bookFanCenter(s.data, opts, env);
        setText(box, '.book-fan-name', personLabel(s.data, center) || D.choosePerson);
    }
    const n = clampBookFanGenerations(s.opts.fanGenerations);
    setText(box, '.book-fan-n', String(n));
    const blocked = !!state.note;
    box.querySelector<HTMLButtonElement>('[data-fan-gen="-1"]')!.disabled = blocked || n <= BOOK_FAN_MIN;
    box.querySelector<HTMLButtonElement>('[data-fan-gen="1"]')!.disabled = blocked || n >= BOOK_FAN_MAX;
    setText(box, '.book-fan-hint', state.note || (n >= BOOK_FAN_MAX ? D.fanHint6 : D.fanHint));
}

/** The kinds whose book is of one person: the ancestor fan's centre is that person, not a choice (spec 169 D1). */
const PERSON_KINDS: ReadonlySet<Kind> = new Set<Kind>(['ancestors', 'descendants', 'gift', 'family']);

/**
 * Another kind of book. From a book of one person to one without a main person with the fan on, the fan keeps the
 * centre it had: that person becomes the chosen centre (spec 169 §7).
 */
function setKind(s: DialogState, kind: Kind): void {
    if (s.opts.parts.fan && PERSON_KINDS.has(s.kind) && !PERSON_KINDS.has(kind) && kind !== 'house' && s.person) {
        s.opts = { ...s.opts, fanCenter: s.person };
    }
    s.kind = kind;
}

/** The pages' rows: families, images with their counts, what is included, the warning about the living. */
function syncPages(s: DialogState, modal: HTMLElement): void {
    const F = strings.familyPages;
    const p = s.pages;
    modal.querySelectorAll<HTMLInputElement>('input[name="fp-families"]').forEach(i => { i.checked = i.value === p.families; });
    modal.querySelectorAll<HTMLElement>('[data-clips]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.clips === p.clips)));
    modal.querySelectorAll<HTMLElement>('[data-photos]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.photos === p.photos)));
    modal.querySelectorAll<HTMLInputElement>('input[name="fp-inc"]').forEach(i => { i.checked = p.include[i.value as typeof INCLUDES[number]]; });
    modal.querySelectorAll<HTMLInputElement>('input[name="fp-grp"]').forEach(i => { i.checked = !!p.groups[i.value as keyof PagesGroups]; });
    modal.querySelectorAll<HTMLInputElement>('input[name="fp-houses"]').forEach(i => { i.checked = i.value === p.houses; });
    // The living of the pages as chosen (spec 151 P2.5): the set's people the protection treats as living.
    if (s.est) {
        setPrivacyCount(modal, 'book-privacy', pageSetLivingCount(s.est.set), s.opts.privacy);
    }
    // Houses (spec 145 T6): only when the selection's people lived in a house with history.
    const houses = !!s.est?.set.houseIds?.size;
    modal.querySelectorAll<HTMLElement>('[data-sec="houses"], [data-sub-open="houses"]').forEach(el => { el.hidden = !houses; });
    // Web photos (spec 145 T8): for house pages whose houses have pictures under a free licence.
    const photosOf = s.houseResearch;
    const setHouses = houses && p.houses === 'pages' && !!photosOf ? housesOf(s).filter(h => s.est!.set.houseIds!.has(h.id)) : [];
    const webPics = setHouses.some(h => housePicturesOf(photosOf!(h)));
    modal.querySelectorAll<HTMLElement>('.book-house-photos').forEach(el => { el.hidden = !webPics; });
    modal.querySelectorAll<HTMLElement>('[data-switch="webPhotos"]').forEach(b => b.setAttribute('aria-checked', String(SettingsManager.isOutputWebPhotos())));
    // The house pages' locations and maps (spec 145 T10): for a house page with a location not hidden by hand.
    const pagesHouses = houses && p.houses === 'pages' ? housesOf(s).filter(h => s.est!.set.houseIds!.has(h.id)) : [];
    const mapsShown = housesWithLocation(s.data, pagesHouses, { ...(photosOf ? { houseResearch: photosOf } : {}) }).size > 0;
    modal.querySelectorAll<HTMLElement>('.book-house-maps').forEach(el => { el.hidden = !mapsShown; });
    modal.querySelectorAll<HTMLElement>('[data-switch="houseMaps"]').forEach(b => b.setAttribute('aria-checked', String(bookHouseMaps(s.opts))));
    // The house pages' stories with living people (spec 145 T8): with a house page whose story names one.
    const storiesShown = housesStoryWithLiving(s.data, setHouses, photosOf);
    modal.querySelectorAll<HTMLElement>('.book-house-stories').forEach(el => { el.hidden = !storiesShown; });
    modal.querySelectorAll<HTMLElement>('[data-switch="houseStoriesLiving"]').forEach(b => b.setAttribute('aria-checked', String(p.houseStoriesLiving !== false)));
    // The houses' portraits for private use (spec 145 T15): with house pages and a tree that has one.
    const privShown = pagesHouses.length > 0 && treeHasPrivatePictures(s.data);
    modal.querySelectorAll<HTMLElement>('.book-private-pictures').forEach(el => { el.hidden = !privShown; });
    modal.querySelectorAll<HTMLElement>('[data-switch="privatePictures"]').forEach(b => b.setAttribute('aria-checked', String(p.privatePictures === true)));
    // The lines' timelines: hidden for a selection without lines (1102 §4.4).
    const noLines = s.kind === 'persons' || s.kind === 'gift' || s.kind === 'ancestors' || s.kind === 'descendants' || s.kind === 'family' || s.kind === 'list';
    const tl = modal.querySelector<HTMLElement>('[data-inc="timelines"]');
    if (tl) tl.hidden = noLines;
    setText(modal, '.fp-img-n[data-n="clips"]', s.est ? F.nClips(s.est.clips) : '');
    setText(modal, '.fp-img-n[data-n="photos"]', s.est ? F.nPhotos(s.est.photos) : '');
    const warn = modal.querySelector<HTMLElement>('.fp-living');
    if (warn) {
        const text = s.opts.privacy === 'full' ? s.est?.warn ?? '' : '';
        warn.hidden = !text;
        if (warn.textContent !== text) warn.textContent = text;
    }
    const sum = (key: string, text: string): void => setText(modal, `[data-sum="${key}"]`, text);
    sum('families', F.famShort[p.families]);
    const clips = p.clips !== 'none', photos = p.photos !== 'none';
    sum('images', F.imagesShort[clips && photos ? 'both' : clips ? 'clips' : photos ? 'photos' : 'none']);
    const grp = PAGES_GROUP_KEYS.filter(k => p.groups[k]).length;
    sum('groups', strings.book.dlg.partsCount(grp, PAGES_GROUP_KEYS.length));
    const inc = INCLUDES.filter(k => p.include[k] && !(k === 'timelines' && noLines)).map(k => F.incShort[k]).join(', ');
    sum('include', inc ? inc.charAt(0).toLocaleUpperCase() + inc.slice(1) : F.incNone);
    sum('houses', F.housesShort[p.houses]);
}

/** "12" / "4,3" MB in the app's language: one decimal under 10 MB (or always, for a file made). */
function mbText(bytes: number, exact = false): string {
    const mb = Math.max(bytes / 1e6, 0.1);
    const digits = exact || mb < 10 ? 1 : 0;
    return new Intl.NumberFormat(getCurrentLanguage(), { minimumFractionDigits: exact ? 1 : 0, maximumFractionDigits: digits }).format(mb);
}

/** The footer: the book's estimate and button, or the pages' estimate, warning, progress or result (§6.3, §6.5, §6.6). */
function syncFoot(s: DialogState, modal: HTMLElement): void {
    const F = strings.familyPages;
    const pages = s.output === 'pages';
    const foot = modal.querySelector<HTMLElement>('.fp-foot');
    const open = modal.querySelector<HTMLButtonElement>('#book-open');
    const win = modal.querySelector<HTMLButtonElement>('.fp-open');
    modal.dataset.phase = pages ? s.phase : 'options';
    if (win) win.hidden = !pages;
    if (foot) foot.hidden = !pages;
    const main = modal.querySelector<HTMLElement>('.book-dlg-main');
    const busy = pages && (s.phase === 'building' || s.phase === 'progress');
    if (main) main.inert = busy;
    const out = modal.querySelector<HTMLElement>('.book-out');
    if (out) out.inert = busy;
    if (!pages || !foot || !open || !win) {
        if (open && open.dataset.out !== 'book') {
            open.dataset.out = 'book';
            open.textContent = strings.book.generate;
        }
        return;
    }
    const one = onePerson(s);
    const want = one ? 'person' : 'pages';
    if (open.dataset.out !== want) {
        open.dataset.out = want;
        if (one) open.textContent = F.selPersonPage;
        else open.innerHTML = `<span class="fp-l-wide">${esc(F.saveFile)}</span><span class="fp-l-phone">${esc(F.saveShare)}</span>`;
    }
    setText(modal, '.fp-open', F.openWin);
    const view = s.phase === 'progress' ? 'progress' : s.phase === 'result' ? 'result' : s.phase === 'zipFail' ? 'zipFail' : 'options';
    if (foot.dataset.view !== view) {
        foot.dataset.view = view;
        foot.innerHTML = view === 'progress' ? progressHtml() : view === 'result' ? resultHtml() : view === 'zipFail' ? zipFailHtml() : estimateHtml();
    }
    if (view === 'progress') { syncProgress(s, foot); return; }
    if (view === 'zipFail') {
        const n = s.started ? pagesLineIds(s.started.data, s.started.sel, s.started.opts).length : 0;
        setText(foot, '.fp-fail-n', n ? F.byRodsNote(n) : '');
        const by = foot.querySelector<HTMLElement>('.fp-byrods');
        if (by) by.hidden = n === 0;
        return;
    }
    if (view === 'result') {
        const file = s.file;
        const set = file?.type === 'application/zip';
        setText(foot, '.fp-res-t', set ? F.setReady : F.resTitle);
        setText(foot, '.fp-res-f', file ? (set ? F.setFile(file.name, mbText(file.bytes, true), file.pages) : F.resFile(file.name, mbText(file.bytes, true))) : '');
        setText(foot, '.fp-res-n', set ? `${F.openIndex} ${F.uploadAsIs}` : F.resNote);
        const share = foot.querySelector<HTMLElement>('.fp-res-share');
        if (share) share.hidden = !canSharePagesFile();
        return;
    }
    const est = s.est;
    const sel = selectionOf(s);
    const ready = selectionReady(sel);
    const verdict = est ? sizeVerdict(est.size.bytes) : 'ok';
    const zip = savesZip(s);
    const estEl = foot.querySelector<HTMLElement>('.fp-est')!;
    estEl.classList.toggle('is-empty', !ready);
    estEl.classList.toggle('is-big', verdict !== 'ok');
    estEl.classList.toggle('is-stale', s.estTimer !== null);
    const notReady = s.kind === 'rods' ? strings.book.noRodSelected
        : s.kind === 'persons' ? (s.selIds.length === 1 ? F.selOne : F.selNone) : strings.book.dlg.noPerson;
    setText(foot, '.fp-est-t', !ready ? notReady : zip ? F.estZip : F.estFile);
    setText(foot, '.fp-est-d', ready && est ? F.estDetail(est.size.pages, est.size.persons, est.size.images) : '');
    // The set of files: the single file plus every file's head and bar, an upper bound (§6.3, §9.4, 1102 §7.5).
    setText(foot, '.fp-est-s', ready && est ? (zip ? F.estAtMost(mbText(est.size.zipBytes)) : F.estSize(mbText(est.size.bytes))) : '');
    setText(foot, '.fp-file', ready && est ? (zip ? pageSetZipName(est.set) : est.name) : '');
    // The time saving takes on this device, and on a phone over 2000 pages that a computer is faster (1102 §7.1).
    const slow = !!est && est.phone && est.size.pages > PHONE_SLOW_PAGES;
    setText(foot, '.fp-est-time', ready && est ? F.estTime(estimateTimeText(est.size.seconds), est.phone) + (slow ? ` ${F.fasterDesktop}` : '') : '');
    // Pages for people with only a name and year: from 1000 pages, with the pages it saves (§7.3).
    const min = foot.querySelector<HTMLElement>('.fp-min');
    if (min) {
        min.hidden = !ready || !est || !est.minimalShown;
        const box = min.querySelector<HTMLInputElement>('input');
        // The choice at once, not the last estimate's (it follows a moment later).
        if (box && est) box.checked = est.minimalShown && (s.minimal ?? true);
        setText(min, '.fp-min-n', est ? F.minimalSave(est.minimalSave) : '');
    }
    const big = foot.querySelector<HTMLElement>('.fp-big')!;
    big.hidden = !ready || !est || verdict === 'ok';
    if (ready && est && verdict !== 'ok') {
        const mb = mbText(est.size.bytes);
        // The text alone over 50 MB: no single file even without images, so no offers (§7.1).
        const textOver = verdict === 'set' && est.size.textMb > TEXT_OVER_MB;
        big.querySelector<HTMLElement>('.fp-offers')!.hidden = textOver;
        // The set's own size beside the single file's (prod 3.33.0 N4: the single file's read as the set's).
        setText(big, '.fp-big-t', verdict === 'set' ? F.splitT(mb, mbText(est.size.zipBytes)) : F.tooBig(F.estSize(mb)));
        setText(big, '.fp-big-d', textOver ? F.textOver : verdict === 'set' ? F.splitD : F.bigNote);
        const offer = (key: string, bytes: number | null, text: (size: string) => string): void => {
            const b = big.querySelector<HTMLButtonElement>(`[data-offer="${key}"]`)!;
            b.hidden = bytes === null;
            if (bytes !== null) setText(big, `[data-offer="${key}"]`, text(F.estSize(mbText(bytes))));
        };
        offer('small', est.small, F.offerSmall);
        offer('noclips', est.noClips, F.offerNoClips);
        setText(big, '[data-offer="zip"]', F.offerZip);
        big.querySelector<HTMLElement>('[data-offer="zip"]')!.setAttribute('aria-pressed', String(zip));
    }
    // Over 50 MB only the set of files is saved; the window still opens.
    open.disabled = one ? s.phase !== 'options' : !ready || !est || s.phase !== 'options';
    win.disabled = !ready || s.phase !== 'options';
}

function estimateHtml(): string {
    return `<div class="fp-est" aria-live="polite"><span class="fp-est-t"></span><span class="fp-est-d"></span><span class="fp-est-s"></span></div>`
        + `<div class="fp-big" hidden><p class="fp-big-t"></p><p class="fp-big-d"></p><div class="fp-offers">`
        + `<button type="button" class="fp-offer sel-opt" data-sel-form="tile" data-offer="small"></button>`
        + `<button type="button" class="fp-offer sel-opt" data-sel-form="tile" data-offer="noclips"></button>`
        + `<button type="button" class="fp-offer sel-opt" data-sel-form="tile" data-offer="zip" aria-pressed="false"></button></div></div>`
        + `<p class="fp-est-time"></p>`
        + `<label class="fp-min" hidden><input type="checkbox" name="fp-min"><span><span class="fp-min-t">${esc(strings.familyPages.minimalPages)}</span> <span class="fp-min-n"></span></span></label>`
        + `<p class="fp-file"></p>`;
}

function progressHtml(): string {
    const F = strings.familyPages;
    return `<div class="fp-prog" role="status"><div class="fp-prog-h"><span class="fp-prog-t">${esc(F.progTitle)}</span><span class="fp-prog-n"></span></div>`
        + `<div class="fp-bar" role="progressbar" aria-valuemin="0" aria-label="${esc(F.progTitle)}"><span class="fp-bar-fill"></span></div>`
        + `<div class="fp-prog-line"><span class="fp-prog-step"></span><span class="fp-prog-left"></span></div>`
        + `<p class="fp-prog-note" hidden></p>`
        + `<div class="fp-prog-b"><button type="button" class="secondary fp-prog-cancel">${esc(strings.buttons.cancel)}</button>`
        + `<button type="button" class="secondary fp-prog-bg"><span class="fp-l-wide">${esc(F.background)}</span><span class="fp-l-phone">${esc(F.backgroundShort)}</span></button></div></div>`;
}

/** The set of files could not be written (1102 §7.5, 7c): saved by its lines instead, or closed. */
function zipFailHtml(): string {
    const F = strings.familyPages;
    return `<div class="fp-res fp-fail" role="alert"><p class="fp-res-t fp-fail-t">${esc(F.zipFail)}</p><p class="fp-res-n fp-fail-n"></p>`
        + `<div class="fp-res-b"><button type="button" class="primary fp-byrods">${esc(F.byRods)}</button>`
        + `<button type="button" class="secondary fp-fail-close">${esc(strings.buttons.close)}</button></div></div>`;
}

function resultHtml(): string {
    const F = strings.familyPages;
    return `<div class="fp-res" role="status"><p class="fp-res-t"></p><p class="fp-res-f"></p><p class="fp-res-n"></p>`
        + `<div class="fp-res-b"><button type="button" class="primary fp-res-save">${esc(F.resSave)}</button>`
        + `<button type="button" class="secondary fp-res-share" hidden>${esc(F.resShare)}</button>`
        + `<button type="button" class="secondary fp-res-open">${esc(F.openWin)}</button></div></div>`;
}

/** The time left (1102 §7.2): by the speed of the last 50 pages, the estimate's until then. */
function remainingSeconds(s: DialogState): number | null {
    const { done, total } = s.prog;
    if (!total || done >= total) return null;
    const r = s.rate;
    if (r.length >= 2 && r[r.length - 1].done > r[0].done) {
        const a = r[0], b = r[r.length - 1];
        return (total - done) * (b.t - a.t) / (b.done - a.done) / 1000;
    }
    return s.est ? s.est.size.seconds * (1 - done / total) : null;
}

function syncProgress(s: DialogState, foot: HTMLElement): void {
    const F = strings.familyPages;
    const { done, total, text } = s.prog;
    setText(foot, '.fp-prog-n', total ? F.progCount(done, total) : '');
    setText(foot, '.fp-prog-t', s.paused ? F.paused : F.progTitle);
    setText(foot, '.fp-prog-step', s.paused ? '' : text);
    const left = remainingSeconds(s);
    setText(foot, '.fp-prog-left', !s.paused && left !== null ? F.remaining(F.dur(left)) : '');
    // Paused: what happens to it; on a phone, before it does (7b, 7f).
    const note = foot.querySelector<HTMLElement>('.fp-prog-note');
    if (note) {
        const t = s.paused ? F.pausedNote : phoneDevice() ? F.pausedHint : '';
        note.hidden = !t;
        if (note.textContent !== t) note.textContent = t;
    }
    const bar = foot.querySelector<HTMLElement>('.fp-bar');
    const fill = foot.querySelector<HTMLElement>('.fp-bar-fill');
    if (bar && fill) {
        const pct = total ? Math.round(done / total * 100) : 0;
        fill.style.width = `${pct}%`;
        bar.setAttribute('aria-valuemax', String(total || 1));
        bar.setAttribute('aria-valuenow', String(done));
    }
}

/** The pages' options for the file: the app's language (the book's language row is the book's alone). */
function pageSetOptionsOf(s: DialogState): PageSetOptions {
    const p = s.pages;
    return {
        lang: getCurrentLanguage(), privacy: s.opts.privacy, families: p.families, clips: p.clips, photos: p.photos,
        map: p.include.map, groups: { ...p.groups }, timelines: p.include.timelines, history: s.history,
        minimal: s.est?.minimal ?? false, houses: p.houses,
        // A fact's main citation ★ on the person pages, as the person page has it (spec 166 B-N5).
        ...(citationMainShown() ? { citationMain: true } : {}),
        // Web photos in outputs (spec 145 T8): the app's setting.
        ...(SettingsManager.isOutputWebPhotos() ? {} : { webPhotos: false }),
        ...(p.houseStoriesLiving === false ? { houseStoriesLiving: false } : {}),
        // The houses' portraits for private use (spec 145 T15): pages for others, only their link unless switched on.
        ...(p.privatePictures ? {} : { privatePictures: false }),
        // The houses' locations and maps (spec 145 T10): the book's switch, from Settings.
        ...(bookHouseMaps(s.opts) ? {} : { houseLocations: false }),
    };
}

/** The book's window says how many of the research's images are missing: on the screen only, neither printed nor saved. */
function showBookImagesNote(doc: Document, text: string): void {
    let p = doc.querySelector<HTMLElement>('.book-images-note');
    if (!p) {
        p = doc.createElement('p');
        p.className = 'book-images-note';
        p.setAttribute('role', 'status');
        doc.querySelector('.book-toolbar')?.after(p);
    }
    p.textContent = text;
}

/** The tree with the images the app keeps from its research in its sources; their marks of images held there stay. */
function withStoredImages(data: StromData): StromData {
    const treeId = DataManager.getCurrentTreeId();
    if (!treeId || data !== DataManager.getData() || !data.sources) return data;
    let sources: Record<string, Source> | null = null;
    for (const [id, src] of Object.entries(data.sources)) {
        const stored = storedImagesOf(treeId, src);
        if (stored.length) (sources ??= { ...data.sources })[id] = { ...src, excerpts: [...(src.excerpts ?? []), ...stored.map(r => r.excerpt)] };
    }
    return sources ? { ...data, sources } : data;
}

/** The set as chosen and its size, with the alternatives' sizes (§6.3); null without a selection. */
function computeEstimate(s: DialogState): PagesEstimate | null {
    const sel = selectionOf(s);
    if (!selectionReady(sel)) return null;
    const base = pageSetOptionsOf(s);
    // People with only a name and year: the option from 1000 pages (counted with their pages), on there unless unticked (§7.3).
    const want = s.minimal ?? true;
    // With the research's images the app keeps, as the file gets them (B094); those still to load are not weighed.
    const data = base.clips === 'none' ? s.data : withStoredImages(s.data);
    let set = buildPageSet(data, sel, { ...base, minimal: want }, { treeName: s.treeName });
    const all = set.pages.length + (want ? set.minimalIds.size : 0);
    const minimalShown = all >= PAGE_SET_MINIMAL_FROM_PAGES && set.minimalIds.size > 0;
    const minimal = minimalShown && want;
    if (minimal !== want) set = buildPageSet(data, sel, { ...base, minimal }, { treeName: s.treeName });
    const phone = phoneDevice();
    const device = phone ? 'phone' as const : 'desktop' as const;
    const size = estimatePageSetSize(set, { device });
    const imgs = pageSetImages(set);
    const clips = imgs.filter(i => i.kind === 'clip').length;
    const photos = imgs.length - clips;
    const p = s.pages;
    const smaller = (c: ImageChoice): ImageChoice => c === 'full' ? 'small' : c;
    const canShrink = (p.clips === 'full' && clips > 0) || (p.photos === 'full' && photos > 0);
    return {
        set, size, clips, photos,
        small: canShrink ? estimatePageSetSize(set, { clips: smaller(p.clips), photos: smaller(p.photos) }).bytes : null,
        noClips: p.clips !== 'none' && clips > 0 ? estimatePageSetSize(set, { clips: 'none' }).bytes : null,
        warn: pageSetPrivacyWarning(set),
        name: pageSetFileName(set),
        minimal, minimalShown, minimalSave: set.minimalIds.size, phone,
    };
}

/** From this many people the book's estimate is counted after the dialog is painted (it takes longer than 120 ms). */
export const BOOK_ESTIMATE_DEFERRED_AT = 5000;

/**
 * The book's estimate for `opts`, kept while they stay the same. A large tree's is counted after a painted frame
 * (§8): 'pending' meanwhile (the line says "Counting the pages…", Open waits), then the dialog is synced again.
 */
function bookEstimateOf(s: DialogState, opts: BookOptions, env: BookEnv): BookEstimate | null | 'pending' {
    const key = JSON.stringify(opts);
    const kept = s.bookEsts ??= new Map();
    if (kept.has(key)) {
        const est = kept.get(key)!;
        // The newest last: the oldest goes first.
        kept.delete(key);
        kept.set(key, est);
        return est;
    }
    const keep = (est: BookEstimate | null): BookEstimate | null => {
        kept.set(key, est);
        while (kept.size > BOOK_ESTIMATES_KEPT) kept.delete(kept.keys().next().value!);
        return est;
    };
    const count = (): BookEstimate | null => { try { return estimateBook(s.data, opts, env); } catch { return null; } };
    if (Object.keys(s.data.persons).length < BOOK_ESTIMATE_DEFERRED_AT) return keep(count());
    if (s.bookEstPending !== key) {
        s.bookEstPending = key;
        void nextPaint().then(() => {
            if (st !== s || s.bookEstPending !== key) return;
            s.bookEstPending = null;
            keep(count());
            sync(s);
        });
    }
    return 'pending';
}

/** How many of the book's estimates a dialog keeps (each a few kB: its outline). */
const BOOK_ESTIMATES_KEPT = 8;

/** Recompute the pages' estimate 150 ms after the last change (at once when asked). */
function scheduleEstimate(s: DialogState, now = false): void {
    if (s.estTimer !== null) clearTimeout(s.estTimer);
    s.estTimer = null;
    const run = (): void => {
        s.estTimer = null;
        if (st !== s || s.output !== 'pages') return;
        try { s.est = computeEstimate(s); } catch { s.est = null; }
        sync(s);
    };
    if (now) { run(); return; }
    s.estTimer = window.setTimeout(run, ESTIMATE_DEBOUNCE_MS);
}

/** Write the options' rows for the output (once per opening and on a switch of the output). */
function renderOptions(s: DialogState): void {
    selPicker?.destroy();
    selPicker = null;
    const body = document.querySelector<HTMLElement>('#book-modal .book-dlg-opts');
    if (!body) return;
    body.innerHTML = optionsHtml(s);
    body.scrollTop = 0;
    // The help mark and the sentence; the choice itself goes through the dialog's change handler (book-privacy).
    const pv = body.querySelector<HTMLElement>('[data-sec="privacy"] .pv');
    if (pv) bindPrivacyBlock(pv, () => {
        // The options follow through the modal's change listener; a change of the Settings' default is no longer it.
        if (s.privacyOrigin !== 'settings') return;
        s.privacyOrigin = null;
        pv.querySelector('.pv-origin')?.remove();
    });
    const host = body.querySelector<HTMLElement>('.book-sel-picker');
    if (host) mountSelPicker(s, host);
}

/** The chosen people's picker under "Selected people" (1102 §4.1): chips, the search, the list with checkboxes. */
function mountSelPicker(s: DialogState, host: HTMLElement): void {
    const F = strings.familyPages;
    selPicker = new MultiPersonPicker({
        container: host, multi: true, data: s.data,
        persons: Object.values(s.data.persons).filter(p => !p.isPlaceholder),
        placeholder: F.selPick, max: Infinity, initial: s.selIds, chipsShown: SEL_CHIPS, moreLabel: F.selMore,
        noneLabel: '', removeLabel: F.selRemove,
        onChange: (ids) => {
            if (st !== s) return;
            s.moved = false;
            s.selIds = ids;
            changed(s);
        },
    });
}

/** What the memory keeps besides the options: the output, the pages' choices, the preset and Custom's values. */
function memoryExtra(s: DialogState): Parameters<typeof saveBookMemory>[3] {
    return {
        output: s.output, pages: s.pages, preset: s.presets.preset, custom: s.presets.custom,
        omitParts: unavailableHouseParts(s, currentOptions(s)), reliabilityDefault: SettingsManager.isOutputReliability(),
    };
}

/**
 * Remember the options and, with living people in the tree, the mode of their
 * protection the same way as every output's dialog (output-privacy-default.ts):
 * a tree without the living offers no choice and remembers none.
 */
function rememberBook(s: DialogState, options: BookOptions = currentOptions(s)): void {
    saveBookMemory(storage(), s.treeId, options, memoryExtra(s));
    if (s.living > 0) rememberOutputPrivacy(s.output === 'pages' ? 'familyPages' : 'book', s.treeId, options.privacy, storage());
}

/** A change: remember the options (not the selection's person or the title) and refresh. */
function changed(s: DialogState): void {
    if (s.kind === 'house' && !s.house) s.house = defaultHouse(s);
    rememberBook(s);
    // A file made for other options is not the one to save.
    if (s.phase === 'result') { s.phase = 'options'; s.file = null; }
    if (s.output === 'pages') scheduleEstimate(s);
    sync(s);
}

/**
 * The toolbar's chip of a build in the background (1102 §7.2): "Pages 62 %"
 * with a small bar, then "Pages are ready"; hidden without one.
 */
function syncPagesChip(): void {
    const chip = document.getElementById('pages-bg-chip');
    if (!chip) return;
    const s = running;
    chip.hidden = !s;
    if (!s) return;
    const F = strings.familyPages;
    const done = s.phase === 'result' || s.phase === 'zipFail';
    const pct = s.prog.total ? Math.min(100, Math.round(s.prog.done / s.prog.total * 100)) : 0;
    chip.classList.toggle('is-done', done);
    chip.classList.toggle('is-paused', s.paused);
    const label = done ? F.bgDone : F.bgChip(pct);
    const t = chip.querySelector<HTMLElement>('.pages-bg-t');
    if (t && t.textContent !== label) t.textContent = label;
    const short = chip.querySelector<HTMLElement>('.pages-bg-s');
    const shortLabel = done ? F.bgDoneShort : F.bgPct(pct);
    if (short && short.textContent !== shortLabel) short.textContent = shortLabel;
    chip.setAttribute('aria-label', s.paused && !done ? `${label} · ${F.paused}` : label);
    const fill = chip.querySelector<HTMLElement>('.pages-bg-fill');
    if (fill) fill.style.width = `${done ? 100 : pct}%`;
}

export const bookUiMethods = uiModule({
    /**
     * The family book from the menu, Export or the bottom sheet (§4.8: the
     * last lineages, else the whole tree); the output given, else the one
     * remembered for the tree (026 §6.6).
     */
    showBookDialog(output?: BookOutput): void {
        this.openBookDialog({ kind: 'menu' }, undefined, output ? { output } : undefined);
    },

    /**
     * Export → Family pages (026 §7): the dialog with the pages output, for
     * the lineage of the person in focus (the lineage of their card's row),
     * else the remembered lineages.
     */
    showFamilyPagesDialog(): void {
        const data = DataManager.getData();
        const focus = TreeRenderer.getFocusPersonId();
        const row = focus && data.persons[focus] ? personRodRow(buildLineages(data), focus) : null;
        this.openBookDialog({ kind: 'menu' }, undefined, { output: 'pages', selection: row ? { kind: 'rods', rods: [row.rodId] } : undefined });
    },

    /**
     * Actions → For the family and the phone's bottom sheet (026 §7, §9.6;
     * P3 §2.4): the whole tree's window at the line of the person in focus
     * (a small line or none: "Other families"); nobody in focus → its introduction.
     */
    openFamilyPagesForFocus(): void {
        this.closeMobileMenu?.();
        const data = DataManager.getData();
        const focus = TreeRenderer.getFocusPersonId();
        const p = focus ? data.persons[focus] : undefined;
        if (!p || p.isPlaceholder) { this.openTreePages(); return; }
        this.openTreePagesForPerson(p.id);
    },

    /** The person card's "Pages for selected people…" (1102 §3.2): the dialog's pages with this person chosen. */
    openSelectedPersonsPages(personId: PersonId): void {
        this.openBookDialog({ kind: 'menu' }, undefined, { output: 'pages', selection: { kind: 'persons', ids: [personId] } });
    },

    /** The book of a person's descendants, 4 generations (§4.8). */
    openBookForPerson(personId: PersonId): void {
        this.openBookDialog({ kind: 'person', person: personId });
    },

    /**
     * Open the dialog for an entry. `reuse` reopens it from a book window
     * ("Change options"): that book's options, and "Open book" rewrites that
     * window. `over` sets the output and the selection (the pages' window:
     * the pages, its set). The output: given, else the book for an entry of
     * the book (a lineage, a person, Change options), else the remembered one.
     */
    openBookDialog(entry: BookEntry, reuse?: { options: BookOptions; win: Window }, over?: { output?: BookOutput; selection?: BookSelectionSpec; personsBook?: boolean }): void {
        this.closeMobileMenu?.();
        // Take over the dialog stack from the export menu (same pattern as poster).
        document.getElementById('export-modal')?.classList.remove('active');
        closePicker?.();

        const data = DataManager.getData();
        const index = buildLineages(data);
        const treeId = TreeManager.getActiveTreeId();
        const appLang = appBookLang();
        const memory = loadBookMemory(storage(), treeId);
        // A book of a house only while the tree has a numbered house (spec 030 §8); the houses whose history the
        // research has done put the Houses chapter and the index of houses on by default (K7.3).
        const hasHouse = hasNumberedHouse(data);
        const treeHouses = hasHouse ? collectHouses(data) : undefined;
        if (hasHouse) this.houseStatesSync();
        const finishedHouses = this.bookFinishedHouses(treeHouses ?? []);
        const opts = reuse
            ? { ...reuse.options, parts: { ...reuse.options.parts } }
            : bookOptionsFromMemory(appLang, memory, over?.selection ?? bookEntrySelection(entry, index, memory?.lastRods),
                bookHouseDefaults({ finishedHouses }), SettingsManager.isOutputReliability(), data);
        // The protection of the living (spec 151 K1.3, spec 166 K1.5): chosen for this tree, else the Settings' default;
        // a stricter Settings set after the choice wins (the rule of every output's dialog).
        const privacyStart = reuse ? null : defaultOutputPrivacy(over?.output === 'pages' ? 'familyPages' : 'book', treeId, storage());
        if (privacyStart) opts.privacy = privacyStart.mode;
        const privacyRemembered = !privacyStart || privacyStart.origin === 'tree';
        // The houses' locations and maps (spec 145 T10): remembered for this tree, else the Settings' default.
        if (!reuse && memory?.houseMaps === undefined) opts.houseMaps = SettingsManager.isOutputHouseLocation();
        const sel = opts.selection;
        // A small lineage is listed only when the entry asks for it (its pages' window's Save as file).
        const all = new Set(allRods(index).map(r => r.id));
        const rodChoices = bookRodChoices(index);
        if (sel.kind === 'rods') for (const id of sel.rods) if (all.has(id) && !rodChoices.includes(id)) rodChoices.push(id);
        const choosable = new Set(rodChoices);
        const real = (id: PersonId | null | undefined): PersonId | null => {
            const p = id ? data.persons[id] : undefined;
            return p && !p.isPlaceholder ? p.id : null;
        };
        const focus = real(TreeRenderer.getFocusPersonId());
        const gens = { ancestors: BOOK_GENERATIONS_DEFAULT, descendants: BOOK_GENERATIONS_DEFAULT };
        if (sel.kind === 'ancestors' || sel.kind === 'descendants') {
            gens[sel.kind] = clampBookGenerations(typeof sel.generations === 'number' ? sel.generations : BOOK_GENERATIONS_DEFAULT);
        }
        const firstId = Object.keys(data.persons)[0];
        const output: BookOutput = over?.output ?? (!reuse && entry.kind === 'menu' ? memory?.output ?? 'book' : 'book');
        // Chosen people are for the pages only: the book takes the whole tree and says so (1102 §3.1).
        const personsBook = !!over?.personsBook && sel.kind === 'persons';
        const movedToTree = sel.kind === 'persons' && output !== 'pages' && !personsBook;
        // A book of a house never as pages (spec 030 §8).
        const houseGone = sel.kind === 'house' && (!hasHouse || output === 'pages');
        // The tree's lists with people (spec 166 C29): a list gone or emptied falls back to the whole tree.
        const lists = treeLists(data, index);
        const listGone = sel.kind === 'list' && !lists.some(l => l.id === sel.listId);
        if (st?.job) st.job.cancelled = true;
        if (st?.estTimer != null) clearTimeout(st.estTimer);
        st = {
            data, index, treeId, appLang, rodChoices,
            treeName: TreeManager.getActiveTreeMetadata()?.name || '',
            hasHistory: !!(firstId && this.personPageHistory(firstId as PersonId)),
            history: (firstId && this.personPageHistory(firstId as PersonId)) || null,
            kind: movedToTree || houseGone || listGone ? 'tree' : sel.kind,
            rods: (sel.kind === 'rods' ? sel.rods : memory?.lastRods ?? []).filter(id => choosable.has(id)),
            person: (sel.kind === 'ancestors' || sel.kind === 'descendants' ? real(sel.person) : sel.kind === 'gift' || sel.kind === 'family' ? real(sel.personId) : null) ?? focus,
            gens,
            focusId: focus,
            selIds: sel.kind === 'persons' ? sel.ids.filter((id, i, all) => !!real(id) && all.indexOf(id) === i) : [],
            ancGens: sel.kind === 'ancestors' && sel.generations != null ? sel.generations : ANC_GENS_DEFAULT,
            giftDepth: sel.kind === 'gift' ? sel.depth : GIFT_DEFAULT_DEPTH,
            personsBook,
            famRing: sel.kind === 'family' ? sel.ring ?? 1 : 1,
            ...(sel.kind === 'family' && sel.axes ? { famAxes: sel.axes } : {}),
            listId: sel.kind === 'list' && lists.some(l => l.id === sel.listId) ? sel.listId : lists[0]?.id ?? null,
            lists,
            house: sel.kind === 'house' ? { place: sel.place, house: sel.house } : null,
            hasHouse,
            ...(treeHouses ? { houses: treeHouses } : {}),
            finishedHouses,
            ...(treeHouses?.length ? { houseResearch: (house: TreeHouse) => this.houseResearchRead(house) } : {}),
            moved: movedToTree,
            opts,
            living: countLivingPersons(data),
            privacyOrigin: privacyRemembered ? 'tree' : 'settings',
            presets: initialPresetState(opts, memory, SettingsManager.isOutputReliability()),
            titleEdited: !!opts.title?.trim(),
            win: reuse?.win ?? null,
            sub: null,
            output,
            pages: pagesChoicesFromMemory(memory, SettingsManager.isOutputReliability()),
            phase: 'options',
            est: null,
            estTimer: null,
            job: null,
            prog: { done: 0, total: 0, text: '' },
            file: null,
            zip: false,
            minimal: null,
            paused: false,
            rate: [],
            started: null,
        };
        this.presentBookDialog(st);
        this.readDialogHouses(st);
    },

    /**
     * The research's results of the tree's houses, read over the bridge when the dialog opens (spec 145 T8): the
     * switches that depend on them (web photos, stories of houses with living people) show at once, not only after a
     * first book. A failure leaves what was read so far; a dialog opened again meanwhile is not touched.
     */
    readDialogHouses(s: DialogState): void {
        const b = this.houseResearchBridge();
        if (!b || !s.houses?.length) return;
        void loadBookHouseResearch(b.base, s.houses).then(got => {
            if (st !== s || !got.research.size) return;
            s.houseResearch = (house: TreeHouse) => got.research.get(house.id) ?? this.houseResearchRead(house);
            sync(s);
        }).catch(() => { /* what was read so far */ });
    },

    /** Show the dialog for a state: a new one, or the build brought back from the background (1102 §7.2). */
    presentBookDialog(s: DialogState): void {
        st = s;
        syncImagesNote = () => this.syncBookImagesNote();

        const overlay = document.getElementById('book-modal');
        const modal = overlay?.querySelector<HTMLElement>('.book-dlg');
        if (!overlay || !modal) return;
        const presets = modal.querySelector<HTMLElement>('.book-presets');
        if (presets) {
            presets.setAttribute('aria-label', strings.book.dlg.presetsLabel);
            presets.innerHTML = (['family', 'research', 'custom'] as const)
                .map(p => `<button type="button" role="radio" class="sel-opt" data-sel-form="seg" data-preset="${p}">${esc(strings.book.preset[p])}</button>`).join('');
        }
        const out = modal.querySelector<HTMLElement>('.book-out');
        if (out) {
            const F = strings.familyPages;
            out.innerHTML = `<div class="book-seg book-out-seg sel-seg" role="radiogroup" aria-label="${esc(F.output)}">`
                + (['book', 'pages'] as const).map(o => `<button type="button" role="radio" class="sel-opt" data-sel-form="seg" data-output="${o}">${esc(o === 'book' ? F.outBook : F.outPages)}</button>`).join('')
                + `</div><p class="book-hint book-out-hint"></p>`;
        }
        const foot = modal.querySelector<HTMLElement>('.fp-foot');
        if (foot) { foot.innerHTML = ''; delete foot.dataset.view; }
        renderOptions(s);
        setText(modal, '.book-open-hint', strings.book.dlg.openHint);
        if (!modal.dataset.wired) {
            modal.dataset.wired = '1';
            this.wireBookDialog(modal);
        }
        if (s.output === 'pages' && s.phase === 'options') scheduleEstimate(s, true);
        else sync(s);

        // Own the dialog stack (as the poster does): the first Escape closes
        // the book, and no parent dialog can reopen on top of it.
        // Over the pages' window (its Save as file) the window stays on the
        // stack under the dialog: Escape closes the dialog, then the window.
        if (this.isPersonPageOpen()) this.dialogStack = this.dialogStack.filter(id => id !== 'book-modal');
        else this.clearDialogStack();
        this.pushDialog('book-modal');
        this.renderViewLinksNote(modal.querySelector('.modal-header'));
        overlay.classList.add('active');
    },

    /** The dialog's controls (wired once; they act on the current state). */
    wireBookDialog(modal: HTMLElement): void {
        const update = (fn: (s: DialogState) => void): void => {
            if (!st) return;
            st.moved = false;
            fn(st);
            changed(st);
        };
        // A change of what a preset sets (detail, parts, notes, researcher data) lands in Custom (§4.9).
        const updateValues = (fn: (s: DialogState) => void): void => update(s => {
            const before = s.opts;
            fn(s);
            s.presets = presetValuesChanged(s.presets, before, s.opts);
        });
        modal.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            const output = t.closest<HTMLElement>('button[data-output]');
            if (output && st) {
                const out = output.dataset.output as BookOutput;
                if (out === st.output) return;
                closePicker?.();
                st.output = out;
                st.sub = null;
                st.moved = out === 'book' && st.kind === 'persons' && !st.personsBook;
                if (st.moved || (out === 'pages' && st.kind === 'house')) st.kind = 'tree';
                st.phase = 'options';
                st.file = null;
                renderOptions(st);
                changed(st);
                if (out === 'pages') scheduleEstimate(st, true);
                return;
            }
            const img = t.closest<HTMLElement>('[data-clips], [data-photos]');
            if (img) {
                update(s => {
                    s.pages = img.dataset.clips
                        ? { ...s.pages, clips: img.dataset.clips as ImageChoice }
                        : { ...s.pages, photos: img.dataset.photos as ImageChoice };
                });
                return;
            }
            const offer = t.closest<HTMLButtonElement>('[data-offer]');
            if (offer) {
                if (offer.disabled) return;
                const smaller = (c: ImageChoice): ImageChoice => c === 'full' ? 'small' : c;
                // The set of files: a switch over 15 MB, the only way over 50 MB.
                if (offer.dataset.offer === 'zip') {
                    update(s => { if (s.est && sizeVerdict(s.est.size.bytes) === 'big') s.zip = !s.zip; });
                    return;
                }
                update(s => {
                    s.pages = offer.dataset.offer === 'small'
                        ? { ...s.pages, clips: smaller(s.pages.clips), photos: smaller(s.pages.photos) }
                        : { ...s.pages, clips: 'none' };
                });
                return;
            }
            if (t.closest('.fp-prog-cancel')) { this.cancelPagesBuild(); return; }
            if (t.closest('.fp-prog-bg')) { this.pagesToBackground(); return; }
            if (t.closest('.fp-byrods')) { void this.savePagesByLines(); return; }
            if (t.closest('.fp-fail-close')) { this.closeBookDialog(); return; }
            if (t.closest('.fp-res-save')) { this.savePagesResult(); return; }
            if (t.closest('.fp-res-share')) { this.sharePagesResult(); return; }
            if (t.closest('.fp-res-open')) { this.openFamilyPagesFromDialog(); return; }
            const preset = t.closest<HTMLElement>('[data-preset]');
            if (preset) {
                const p = preset.dataset.preset;
                if (!st || (p !== 'family' && p !== 'research' && p !== 'custom') || p === st.presets.preset) return;
                update(s => {
                    const next = choosePreset(s.presets, s.opts, p, SettingsManager.isOutputReliability());
                    s.presets = next.state;
                    s.opts = next.options;
                });
                return;
            }
            const sub = t.closest<HTMLElement>('[data-sub-open]');
            if (sub && st) {
                e.preventDefault();
                const kind = sub.closest<HTMLElement>('.book-kind')?.dataset.kind as Kind | undefined;
                if (kind && kind !== st.kind) update(s => { setKind(s, kind); });
                st.sub = sub.dataset.subOpen as Sub;
                sync(st);
                modal.querySelector<HTMLElement>('.book-dlg-opts')?.scrollTo(0, 0);
                modal.querySelector<HTMLElement>('.book-sub-back')?.focus();
                return;
            }
            if ((t.closest('.book-sub-back') || t.closest('.book-sub-done')) && st) {
                const was = st.sub;
                st.sub = null;
                sync(st);
                modal.querySelector<HTMLElement>(was === 'sel' ? `.book-kind[data-kind="${st.kind}"] input` : `[data-sub-open="${was}"]`)?.focus();
                return;
            }
            // The ancestor fan (spec 169 §1): its generations 4–6 and its centre in a book without a main person.
            const fanGen = t.closest<HTMLButtonElement>('[data-fan-gen]');
            if (fanGen) {
                if (fanGen.disabled) return;
                update(s => { s.opts = { ...s.opts, fanGenerations: clampBookFanGenerations(clampBookFanGenerations(s.opts.fanGenerations) + Number(fanGen.dataset.fanGen)) }; });
                return;
            }
            if (t.closest('[data-fan-center]')) { this.openBookPersonPicker('fan'); return; }
            if (t.closest('.book-person-btn')) { this.openBookPersonPicker(); return; }
            if (t.closest('.book-house-btn')) { this.openBookHousePicker(); return; }
            const anc = t.closest<HTMLElement>('[data-anc-gen]');
            if (anc) {
                const v = anc.dataset.ancGen === 'all' ? 'all' as const : Number(anc.dataset.ancGen);
                update(s => { s.ancGens = v; });
                return;
            }
            // The person's family: one circle − / + (spec 166 O7), own axes step to the nearest circle (spec 164 K2.3).
            const ringStep = t.closest<HTMLButtonElement>('.book-fam-line [data-ring-step]');
            if (ringStep) {
                if (ringStep.disabled) return;
                update(s => {
                    if (!s.person) return;
                    const next = stepRing(s.index, s.person, s.famAxes ?? s.famRing, ringStep.dataset.ringStep === '-1' ? -1 : 1);
                    if (next === null) return;
                    s.famRing = next;
                    s.famAxes = undefined;
                });
                return;
            }
            const step = t.closest<HTMLButtonElement>('[data-gen]');
            if (step) {
                update(s => {
                    if (s.kind !== 'ancestors' && s.kind !== 'descendants') return;
                    s.gens[s.kind] = clampBookGenerations(s.gens[s.kind] + Number(step.dataset.gen));
                });
                return;
            }
            const detail = t.closest<HTMLElement>('[data-detail]');
            if (detail) { updateValues(s => { s.opts = { ...s.opts, detail: detail.dataset.detail as BookDetail }; }); return; }
            const sw = t.closest<HTMLElement>('[data-switch]');
            if (sw) {
                // Not a preset's value: a book of a house's protection (K1.4a).
                if (sw.dataset.switch === 'houseRecent') {
                    update(s => { s.opts = { ...s.opts, houseRecent: s.opts.houseRecent === false }; });
                    return;
                }
                // The app's setting, not the book's (spec 145 T8): Web photos in outputs.
                if (sw.dataset.switch === 'webPhotos') {
                    SettingsManager.setOutputWebPhotos(!SettingsManager.isOutputWebPhotos());
                    update(() => { /* the switch and the preview follow the setting */ });
                    return;
                }
                // Not a preset's value: the stories of houses with living people (spec 145 T8), the book's or the pages'.
                if (sw.dataset.switch === 'houseStoriesLiving') {
                    update(s => {
                        if (s.output === 'pages') s.pages = { ...s.pages, houseStoriesLiving: s.pages.houseStoriesLiving === false };
                        else s.opts = { ...s.opts, houseStoriesLiving: !bookHouseStoriesLiving(s.opts) };
                    });
                    return;
                }
                // The pages' private pictures (spec 145 T15): this file's choice, not remembered.
                if (sw.dataset.switch === 'privatePictures') {
                    update(s => { s.pages = { ...s.pages, privatePictures: !s.pages.privatePictures }; });
                    return;
                }
                // Not a preset's value either: the Houses chapter's locations (spec 145 T3).
                if (sw.dataset.switch === 'houseMaps') {
                    update(s => { s.opts = { ...s.opts, houseMaps: !bookHouseMaps(s.opts) }; });
                    return;
                }
                updateValues(s => {
                    const k = sw.dataset.switch === 'notes' ? 'notes' : sw.dataset.switch === 'reliability' ? 'reliability' : 'research';
                    s.opts = { ...s.opts, [k]: !s.opts[k] };
                });
                return;
            }
            const lang = t.closest<HTMLElement>('[data-lang]');
            if (lang) { update(s => { s.opts = { ...s.opts, lang: lang.dataset.lang as BookLang }; }); return; }
            if (t.closest('.book-title-revert')) {
                update(s => { s.titleEdited = false; s.opts = { ...s.opts, title: undefined }; });
                modal.querySelector<HTMLElement>('#book-title-input')?.focus();
            }
        });
        modal.addEventListener('change', (e) => {
            const t = e.target as HTMLInputElement;
            if (t.name === 'book-kind') { update(s => { setKind(s, t.value as Kind); }); return; }
            if (t.name === 'book-list') { update(s => { s.listId = t.value || null; }); return; }
            if (t.name === 'book-gift-depth') {
                const depth = GIFT_DEPTHS.find(d => String(d) === t.value);
                if (depth !== undefined) update(s => { s.giftDepth = depth; });
                return;
            }
            if (t.name === 'fp-min') { update(s => { s.minimal = t.checked; }); return; }
            if (t.name === 'book-privacy') { update(s => { s.opts = { ...s.opts, privacy: t.value as PrivacyMode }; }); return; }
            if (t.name === 'fp-families') { update(s => { s.pages = { ...s.pages, families: t.value as PagesChoices['families'] }; }); return; }
            if (t.name === 'fp-houses') { update(s => { s.pages = { ...s.pages, houses: t.value as PagesHouses }; }); return; }
            if (t.name === 'fp-grp') {
                const k = t.value as keyof PagesGroups;
                update(s => { s.pages = { ...s.pages, groups: { ...s.pages.groups, [k]: t.checked } }; });
                return;
            }
            if (t.name === 'fp-inc') {
                const k = t.value as typeof INCLUDES[number];
                update(s => { s.pages = { ...s.pages, include: { ...s.pages.include, [k]: t.checked } }; });
                return;
            }
            if (t.closest('.book-rod-row')) {
                update(s => {
                    const id = t.value as RodId;
                    const order = s.rodChoices;
                    const set = new Set(s.rods.filter(r => r !== id));
                    if (t.checked) set.add(id);
                    s.rods = order.filter(r => set.has(r));
                });
                return;
            }
            const part = t.closest<HTMLElement>('.book-part');
            if (part) {
                const k = part.dataset.part as BookPartKey;
                if (k === 'families') return;
                updateValues(s => { s.opts = { ...s.opts, parts: { ...s.opts.parts, [k]: t.checked } }; });
            }
        });
        modal.addEventListener('input', (e) => {
            const t = e.target as HTMLInputElement;
            if (t.id !== 'book-title-input' || !st) return;
            const auto = autoTitle(st);
            const v = t.value;
            update(s => {
                if (!v.trim() || v.trim() === auto) { s.titleEdited = false; s.opts = { ...s.opts, title: undefined }; }
                else { s.titleEdited = true; s.opts = { ...s.opts, title: v }; }
            });
        });
        modal.addEventListener('keydown', (e) => {
            // A sub-sheet first: Escape steps back to the rows.
            if (e.key === 'Escape' && st?.sub) {
                e.preventDefault();
                e.stopPropagation();
                (modal.querySelector('.book-sub-back') as HTMLElement | null)?.click();
            }
        });
    },

    /**
     * The person of a book of ancestors / descendants: the overview's popover. `fan`: the ancestor fan's centre of a
     * book without a main person instead (spec 169 D1), remembered with the book's options.
     */
    openBookPersonPicker(target: 'selection' | 'fan' = 'selection'): void {
        const s = st;
        const overlay = document.getElementById('book-modal');
        const button = overlay?.querySelector<HTMLElement>(target === 'fan' ? '[data-fan-center]' : '.book-sel-person .book-person-btn');
        if (!s || !overlay || !button) return;
        if (closePicker) { closePicker(); return; }
        const t = strings.treeOverview;
        const current = target === 'fan' ? bookFanCenter(s.data, currentOptions(s), partsEnvOf(s)) : s.person;
        const suggested: Array<{ id: PersonId; meta: string }> = [];
        if (current) suggested.push({ id: current, meta: '' });
        const focus = TreeRenderer.getFocusPersonId();
        if (focus) suggested.push({ id: focus, meta: t.inFocus });
        if (s.treeId) for (const id of readRecent(s.treeId)) suggested.push({ id, meta: t.recent });
        closePicker = openPersonPopover({
            host: overlay, anchor: button, data: s.data, selectedId: current, suggested,
            labels: { search: t.searchPerson, list: strings.book.dlg.choosePerson, noMatch: t.noMatch },
            onClose: () => { closePicker = null; },
            onPick: (id) => {
                if (!st) return;
                if (target === 'fan') st.opts = { ...st.opts, fanCenter: id };
                else st.person = id;
                changed(st);
                button.focus();
            },
        });
    },

    /** The house of a book of a house (spec 030 §8): its search, houses with history first, then the others. */
    openBookHousePicker(): void {
        const s = st;
        const overlay = document.getElementById('book-modal');
        const button = overlay?.querySelector<HTMLElement>('.book-house-btn');
        if (!s || !overlay || !button) return;
        if (closePicker) { closePicker(); return; }
        const D = strings.book.dlg;
        const H = strings.houses;
        const houses = housesOf(s);
        const texts = new Map(houses.map(h => [h.id, houseSearchText(h, s.data)]));
        const row = (h: TreeHouse): SearchPopoverRow => ({
            id: h.id,
            name: houseTitle(h),
            meta: [h.name ?? '', h.period ? (h.period.from === h.period.to ? String(h.period.from) : `${h.period.from}–${h.period.to}`) : '',
                h.surnames.join(' → ')].filter(Boolean).join(' · '),
            count: H.persons(h.persons),
        });
        const current = chosenHouse(s);
        closePicker = openSearchPopover({
            host: overlay, anchor: button, selectedId: current?.id ?? null,
            labels: { search: H.searchPh, list: D.chooseHouse, noMatch: strings.treeOverview.noMatch },
            groups: (q) => {
                const found = houses.filter(h => houseMatches(h, q, texts.get(h.id)));
                return [
                    { head: D.housesHistory, rows: found.filter(h => h.overThreshold).slice(0, HOUSE_PICK_LIMIT).map(row) },
                    { head: D.housesOther, rows: found.filter(h => !h.overThreshold).slice(0, HOUSE_PICK_LIMIT).map(row) },
                ];
            },
            onClose: () => { closePicker = null; },
            onPick: (id) => {
                const h = houses.find(x => x.id === id);
                if (!st || !h) return;
                st.house = { place: h.ref.town, house: h.text };
                changed(st);
                button.focus();
            },
        });
    },

    closeBookDialog(): void {
        // A file being built is dropped: nothing is saved.
        if (st?.job) st.job.cancelled = true;
        this.hideBookDialog();
    },

    /** The dialog away: its state dropped, a build left to run only when it went to the background. */
    hideBookDialog(): void {
        closePicker?.();
        selPicker?.destroy();
        selPicker = null;
        if (st?.estTimer != null) clearTimeout(st.estTimer);
        document.getElementById('book-modal')?.classList.remove('active');
        if (this.isPersonPageOpen()) this.dialogStack = this.dialogStack.filter(id => id !== 'book-modal');
        else this.clearDialogStack();
        st = null;
    },

    /** "Save file…" / "Save and share…": the file a page at a time, its progress after ~1 s, then the result (026 §6.5). */
    async buildPagesFromDialog(): Promise<void> {
        const s = st;
        if (!s || s.output !== 'pages' || s.phase !== 'options') return;
        // One build at a time (1102 §7.2).
        if (running && running !== s) { this.showAlert(strings.familyPages.running, 'info'); return; }
        const el = activatedElement();
        if (!selectionReady(selectionOf(s))) return;
        // The tree's photos still on their way: the file waits for them (spec 116 §8), its button says so.
        if (await imagesBeforeOutput(strings.photos.out.familyPages, { el, treeId: s.treeId }) === 'cancelled') return;
        if (st !== s || s.phase !== 'options' || (running && running !== s)) return;
        // The file gets its images a few at a time and keeps none (1127): near the memory limit by the open tree, asked first (spec 135).
        const asked = selectionOf(s);
        if (!selectionReady(asked)) return;
        if (await confirmMemoryForOutput({
            streamed: true, data: s.data, treeId: s.treeId as TreeId | null, refine: () => pagesImageChars(s.data, asked, pageSetOptionsOf(s)),
        }) === 'cancel') return;
        if (st !== s || s.phase !== 'options' || (running && running !== s)) return;
        const sel = selectionOf(s);
        if (!selectionReady(sel)) return;
        if (s.estTimer !== null) scheduleEstimate(s, true);
        if (!s.est) return;
        const zip = savesZip(s);
        rememberBook(s);
        // The research's results of the set's houses (spec 145 T6), read before it is built as the book's.
        const houseResearch = await this.pagesHouseResearch(s.est.set);
        // The cuts of the map of its houses (spec 145 T3): pictures in the file, made once and kept.
        const houseMapShots = await this.pagesHouseShots(s.est.set, houseResearch);
        // The pictures the research took over and keeps of those houses (spec 145 T14 §8), with "Web photos in outputs".
        const houseStoredPictures = await this.pagesHouseStored(houseResearch, pageSetOptionsOf(s).webPhotos !== false);
        if (st !== s || s.phase !== 'options' || (running && running !== s)) return;
        // A copy of the tree as it is now: it may be browsed and edited meanwhile (7b).
        s.started = {
            sel, opts: {
                ...pageSetOptionsOf(s), ...(houseResearch ? { houseResearch } : {}), ...(houseMapShots ? { houseMapShots } : {}),
                ...(houseStoredPictures?.size ? { houseStoredPictures } : {}),
                // The facts' marks as the app works them out now (spec 167 §3): the bridge, the research's tree.
                ...(s.pages.groups.reliability ? { marks: this.outputMarkOptionsNow() } : {}),
            },
            data: snapshotData(s.data),
        };
        await this.runPagesBuild(s, s.started.sel, s.started.opts, zip);
    },

    /**
     * Build the file of a state, with its progress, its pause while the app is
     * hidden and its result, in the dialog or in the background (1102 §7.2).
     */
    async runPagesBuild(s: DialogState, sel: BookSelectionSpec, opts: PageSetOptions, zip: boolean): Promise<void> {
        const job: PagesJob = { cancelled: false, paused: false };
        s.job = job;
        s.phase = 'building';
        s.paused = false;
        s.rate = [];
        s.prog = { done: 0, total: 0, text: '' };
        sync(s);
        const alive = (): boolean => (st === s || running === s) && s.job === job;
        const timer = window.setTimeout(() => {
            if (alive() && s.phase === 'building') { s.phase = 'progress'; this.syncPagesBuild(s); }
        }, PROGRESS_AFTER_MS);
        const onVisibility = (): void => {
            if (!alive()) return;
            job.paused = s.paused = document.visibilityState === 'hidden';
            s.rate = [];
            this.syncPagesBuild(s);
        };
        document.addEventListener('visibilitychange', onVisibility);
        let releaseImages = (): void => { /* none yet */ };
        try {
            const images = await this.pagesResearchImages(s, sel, opts, job);
            releaseImages = images.release;
            const data = withOutputImages(s.started?.data ?? s.data, images.excerpts);
            // A set too large to write is saved by its lines from the same images.
            if (s.started) s.started.images = images.whole;
            unpinPages();
            unpinPages = pinResearchImages(Object.values(images.whole).flat());
            const file = await buildPagesFile(data, sel, opts, job, (done, total, text) => {
                s.prog = { done, total, text };
                if (total) {
                    s.rate.push({ t: performance.now(), done });
                    while (s.rate.length > 2 && s.rate[s.rate.length - 1].done - s.rate[0].done > RATE_PAGES) s.rate.shift();
                }
                if (alive() && s.phase === 'progress') this.syncPagesBuild(s, true);
            }, zip);
            if (!alive()) return;
            s.file = file;
            s.imagesNote = images.note(strings.researchImages.output);
            s.phase = 'result';
        } catch (e) {
            if (!alive()) return;
            s.phase = e instanceof PagesZipFailed ? 'zipFail' : 'options';
            if (!(e instanceof PagesCancelled) && !(e instanceof PagesZipFailed)) this.showAlert(strings.familyPages.buildFailed, 'warning');
        } finally {
            clearTimeout(timer);
            releaseImages();
            document.removeEventListener('visibilitychange', onVisibility);
            if (s.job === job) s.job = null;
            s.paused = false;
        }
        if (running === s) {
            // Done in the background: the chip says so and opens the result; a failure opens the dialog at once.
            if (s.phase === 'options') { running = null; syncPagesChip(); return; }
            if (s.phase === 'zipFail') { this.openPagesFromChip(); return; }
            syncPagesChip();
            return;
        }
        sync(s);
        if (s.phase === 'result') document.querySelector<HTMLElement>('#book-modal .fp-res-save')?.focus();
        if (s.phase === 'zipFail') document.querySelector<HTMLElement>('#book-modal .fp-byrods:not([hidden]), #book-modal .fp-fail-close')?.focus();
    },

    /**
     * The research's images of the set's sources (B094), loaded before the build while the research runs, with the
     * build's progress and Cancel; none for a set without record excerpts.
     */
    async pagesResearchImages(s: DialogState, sel: BookSelectionSpec, opts: PageSetOptions, job: PagesJob) {
        const data = s.started?.data ?? s.data;
        const wanted = opts.clips === 'none' || DataManager.getCurrentTreeId() !== s.treeId ? new Set<string>() : this.outputImageSourceIds(data);
        const ids = wanted.size ? pageSetSourceIds(buildPageSet(data, sel, opts, { treeName: s.treeName })) : new Set<string>();
        const sources = [...ids].filter(id => wanted.has(id)).map(id => data.sources![id]);
        const stop = new AbortController();
        const watch = setInterval(() => { if (job.cancelled) stop.abort(); }, 100);
        try {
            return await this.loadOutputImages(sources, stop.signal, (done, total) => {
                s.prog = { done: 0, total: 0, text: strings.researchImages.output.loading(done, total) };
                if ((st === s || running === s) && s.job === job && s.phase === 'progress') this.syncPagesBuild(s, true);
            });
        } catch (e) {
            throw job.cancelled ? new PagesCancelled() : e;
        } finally {
            clearInterval(watch);
        }
    },

    /** The dialog's sentence on the research's images missing from the output as chosen (the research started or stopped, too). */
    syncBookImagesNote(): void {
        const modal = document.getElementById('book-modal');
        const p = modal?.querySelector<HTMLElement>('.book-images-note');
        const s = st;
        if (!p || !s) return;
        let note = '';
        if (s.output === 'pages') {
            if (s.phase === 'result') note = s.imagesNote ?? '';
            else if (s.phase === 'options' && !onePerson(s) && s.est && s.pages.clips !== 'none' && s.treeId === DataManager.getCurrentTreeId()) {
                const ids = pageSetSourceIds(s.est.set);
                note = this.outputImagesMissing([...ids].map(id => s.data.sources?.[id]).filter((x): x is Source => !!x?.heldClips?.length)).note;
            }
        } else if (selectionReady(selectionOf(s)) && s.treeId === DataManager.getCurrentTreeId()) {
            const wanted = new Set(Object.values(s.data.sources ?? {}).filter(x => !!x.heldClips?.length).map(x => x.id));
            const opts = currentOptions(s);
            const key = JSON.stringify(opts);
            if (wanted.size && this.outputImagesMissing([...wanted].map(id => s.data.sources![id])).note) {
                if (s.imageSources?.key !== key) s.imageSources = { key, list: bookImageSources(s.data, opts, wanted, { index: s.index }) };
                note = this.outputImagesMissing(s.imageSources.list).note;
            }
        }
        p.hidden = !note;
        if (p.textContent !== note) p.textContent = note;
    },

    /** The build's progress where it is shown: the dialog's footer, or the toolbar's chip. */
    syncPagesBuild(s: DialogState, progressOnly = false): void {
        if (running === s) { syncPagesChip(); return; }
        if (st !== s) return;
        const foot = document.querySelector<HTMLElement>('#book-modal .fp-foot');
        if (progressOnly && foot?.dataset.view === 'progress') syncProgress(s, foot);
        else sync(s);
    },

    /** "Continue in background": the dialog closes, the build goes on with its chip in the toolbar (1102 §7.2). */
    pagesToBackground(): void {
        const s = st;
        if (!s?.job) return;
        running = s;
        this.hideBookDialog();
        syncPagesChip();
        document.getElementById('pages-bg-chip')?.focus();
    },

    /** The toolbar's chip: the dialog again with the progress, the result or the failure. */
    openPagesFromChip(): void {
        const s = running;
        if (!s) return;
        if (st && st !== s) this.closeBookDialog();
        running = null;
        syncPagesChip();
        this.closeMobileMenu?.();
        document.getElementById('export-modal')?.classList.remove('active');
        this.presentBookDialog(s);
        if (s.phase === 'result') document.querySelector<HTMLElement>('#book-modal .fp-res-save')?.focus();
    },

    /** Cancel during the build: back to the options, nothing saved. */
    cancelPagesBuild(): void {
        const s = st;
        if (!s?.job) return;
        s.job.cancelled = true;
        s.job = null;
        s.paused = false;
        s.phase = 'options';
        sync(s);
        document.querySelector<HTMLElement>('#book-modal #book-open')?.focus();
    },

    /**
     * "Save by lines" (1102 §7.5, 7c): a set of files for every line of the
     * selection, each with its own index.html, built and saved one after another.
     */
    async savePagesByLines(): Promise<void> {
        const s = st;
        const started = s?.started;
        if (!s || !started || s.job) return;
        const lines = pagesLineIds(started.data, started.sel, started.opts);
        if (!lines.length) return;
        const job: PagesJob = { cancelled: false, paused: false };
        s.job = job;
        s.phase = 'progress';
        s.rate = [];
        s.prog = { done: 0, total: lines.length, text: '' };
        sync(s);
        const onVisibility = (): void => { job.paused = s.paused = document.visibilityState === 'hidden'; this.syncPagesBuild(s); };
        document.addEventListener('visibilitychange', onVisibility);
        let failed = false;
        // Images gone from the app's store since the set was built are loaded again, else said to be missing.
        const letGo = holdResearchImages();
        let missing = '';
        let images: Awaited<ReturnType<typeof excerptStandIns>> | null = null;
        try {
            const again = await this.refillOutputImages(started.images ?? {});
            missing = again.note(strings.researchImages.output);
            images = await excerptStandIns(again.whole);
            const data = withOutputImages(started.data, images.excerpts);
            for (let i = 0; i < lines.length; i++) {
                const file = await buildPagesFile(data, { kind: 'rods', rods: [lines[i]] }, started.opts, job, (_d, _t, text) => {
                    s.prog = { done: i, total: lines.length, text };
                    if (st === s && s.job === job) this.syncPagesBuild(s, true);
                }, true);
                await savePagesFile(file);
            }
        } catch (e) {
            failed = !(e instanceof PagesCancelled);
        } finally {
            images?.release();
            letGo();
            document.removeEventListener('visibilitychange', onVisibility);
            if (s.job === job) s.job = null;
            s.paused = false;
        }
        if (missing && !failed && !job.cancelled) this.showToast(missing, 8000);
        if (st !== s || job.cancelled) return;
        s.phase = 'options';
        sync(s);
        if (failed) this.showAlert(strings.familyPages.buildFailed, 'warning');
    },

    /** The result's Save: a download (a large set of files to the file the save picker chooses, §7.5). */
    savePagesResult(): void {
        const file = st?.file;
        if (!file) return;
        // The button carries the writing after the system's "Save as" (§9).
        savePagesFile(file, activatedElement()).then((saved) => {
            if (saved) this.showToast(strings.familyPages.saved(file.name));
        }, () => {
            this.showAlert(strings.familyPages.saveFailed, 'warning');
        });
    },

    /** The result's Share…: Web Share with the file, where the device shares files. */
    sharePagesResult(): void {
        const file = st?.file;
        if (!file) return;
        void sharePagesFile(file).catch(() => { /* cancelled */ });
    },

    /** "Open in window": the set's page in the app's window (the window's own set, §0.8). */
    openFamilyPagesFromDialog(): void {
        const s = st;
        if (!s) return;
        const sel = selectionOf(s);
        if (!selectionReady(sel)) return;
        this.closeBookDialog();
        this.openFamilyPagesExact(sel);
    },

    /**
     * The research's results of a set's house pages (spec 145 T6), over the
     * bridge (`house`); null without the bridge, without house pages or when
     * the list cannot be read (the pages of the tree alone, no error).
     */
    async pagesHouseResearch(set: PageSet): Promise<ReadonlyMap<HouseId, HouseResearch> | null> {
        const b = this.houseResearchBridge();
        const ids = set.houseSlug;
        if (!b || !ids?.size) return null;
        try {
            const houses = protectedHouseIndex(set.protectedTree).houses.filter(h => ids.has(h.id));
            const got = await loadBookHouseResearch(b.base, houses);
            return got.research.size ? got.research : null;
        } catch { return null; }
    },

    /**
     * The research's stored pictures of a set's house pages (spec 145 T14 §8): their files from the bridge (at most
     * 800 px) with "Web photos in outputs"; null none (no bridge, the gateway, none taken over).
     */
    async pagesHouseStored(research: ReadonlyMap<HouseId, HouseResearch> | null, webPhotos: boolean): Promise<ReadonlyMap<string, string> | null> {
        const b = this.houseResearchBridge();
        if (!research || !b || !webPhotos || researchDeviceState()) return null;
        const shas = houseStoredPictureShas(research.values());
        if (!shas.length) return null;
        const got = await loadHouseStoredPictures(shas, bridgeStoredPictureDeps(b.base));
        return got.size ? got : null;
    },

    /**
     * The cuts of the map of a set's house pages (spec 145 T3): today's map and the research's historical layers of
     * each house whose location the pages show; null none (offline without them kept, no consent to the map: the
     * location in words, no error).
     */
    async pagesHouseShots(set: PageSet, research: ReadonlyMap<HouseId, HouseResearch> | null): Promise<ReadonlyMap<HouseId, HouseMapShots> | null> {
        const ids = set.houseSlug;
        if (!ids?.size) return null;
        const b = this.houseResearchBridge();
        const layers = b ? houseStatus(this.researchStatusOf(b.researchId))?.layers ?? [] : [];
        const houses = protectedHouseIndex(set.protectedTree).houses.filter(h => ids.has(h.id));
        const reqs = houseShotRequests(DataManager.getData(), houses, h => research?.get(h.id) ?? this.houseResearchRead(h), set.options.now, layers,
            set.houseLocations === false ? { location: false } : {});
        const got = await prepareHouseShots(reqs, set.options.lang);
        return got.size ? got : null;
    },

    /** The book's HTML for these options: for the window, or for a saved file. */
    familyBookHtml(options: BookOptions, forSave: boolean, data: StromData = DataManager.getData()): string {
        return buildFamilyBook(data, options, this.familyBookEnv(options, forSave));
    },

    /** The houses whose history the research has done, of these houses of the tree (by the research's list read so far). */
    bookFinishedHouses(houses: readonly TreeHouse[]): ReadonlySet<HouseId> {
        const out = new Set<HouseId>();
        if (!houses.length || !this.houseResearchBridge()) return out;
        for (const h of houses) if (this.houseResearchRow(h)?.state === 'done') out.add(h.id);
        return out;
    },

    /**
     * Before a book with the Houses chapter, the index of houses or a house as its selection: the research's
     * results of its houses, read over the bridge (`house`). A failure leaves the book to the tree, no error shown.
     */
    async loadBookHouses(options: BookOptions, data: StromData): Promise<void> {
        bookHouseRead = null;
        bookHouseShots = null;
        bookHouseStored = null;
        const b = this.houseResearchBridge();
        if (!(options.parts.houses || options.parts.houseIndex || options.selection.kind === 'house') || !hasNumberedHouse(data)) return;
        if (b) {
            try {
                const got = await loadBookHouseResearch(b.base, bookSelectionHouses(data, options));
                bookHouseRead = { base: b.base, ...got };
            } catch { /* built from the tree */ }
        }
        // The pictures the research took over and keeps of the chapter's houses (spec 145 T14 §8): their files from
        // the bridge (at most 800 px) with "Web photos in outputs", whether the book embeds the web pictures or not.
        if (options.parts.houses && b && bookHouseRead && SettingsManager.isOutputWebPhotos() && !researchDeviceState()) {
            const shas = houseStoredPictureShas(bookHouseRead.research.values());
            if (shas.length) bookHouseStored = await loadHouseStoredPictures(shas, bridgeStoredPictureDeps(b.base));
        }
        // The Houses chapter's locations (spec 145 T3): a cut of today's map of each house whose location outputs may
        // show, made once and kept; none (offline, no consent to the map, an error): its coordinates only.
        if (!options.parts.houses || !bookHouseMaps(options)) return;
        const read = bookHouseRead;
        const houses = bookChapterHousesFor(data, options, {
            finishedHouses: new Set([...this.bookFinishedHouses(collectHouses(data)), ...(read?.finished ?? [])]),
        });
        const reqs = houseShotRequests(data, houses, h => read?.research.get(h.id) ?? this.houseResearchRead(h), new Date());
        bookHouseShots = await prepareHouseShots(reqs, options.lang);
    },

    /** What the book is built with besides the data and the options (window or saved file). */
    familyBookEnv(options: BookOptions, forSave: boolean): BookBuildEnv {
        const data = DataManager.getData();
        const firstId = Object.keys(data.persons)[0];
        const lang = options.lang;
        const locale = lang === 'cs' ? 'cs-CZ' : lang === 'de' ? 'de-DE' : lang === 'pl' ? 'pl-PL' : 'en-GB';
        const read = bookHouseRead && bookHouseRead.base === this.houseResearchBridge()?.base ? bookHouseRead : null;
        return {
            treeName: TreeManager.getActiveTreeMetadata()?.name,
            dateLabel: getStringsForLang(lang).book.compiled(new Date().toLocaleDateString(locale)),
            fontCss: appFontFaceCss(POSTER_SERIF_FACES) + bookItalicFontCss(),
            hasHistory: !!(firstId && this.personPageHistory(firstId as PersonId)),
            personHistory: (id) => this.personPageHistory(id),
            // The research's results of the book's houses (read before it), else those read so far (the Houses window).
            houseResearch: (house) => read?.research.get(house.id) ?? this.houseResearchRead(house),
            houseMapShot: (house) => bookHouseShots?.get(house.id)?.today ?? null,
            webPhotos: SettingsManager.isOutputWebPhotos(),
            ...(read && bookHouseStored?.size ? { houseStoredPicture: storedPictureLookup(bookHouseStored)! } : {}),
            // The facts' marks as the app works them out now (spec 167 §3): the bridge, the research's tree.
            ...(options.reliability ? { marks: this.outputMarkOptionsNow() } : {}),
            // The ancestor fan's page (spec 169 D1, D3): the look Settings keep, the centre in focus when none is chosen.
            fanLook: { style: TreeRenderer.getFanLookDefault().style, kekule: SettingsManager.isFanKekuleEnabled() },
            ...(TreeRenderer.getFocusPersonId() ? { focusId: TreeRenderer.getFocusPersonId()! } : {}),
            finishedHouses: new Set([
                ...this.bookFinishedHouses(options.parts.houses && hasNumberedHouse(data) ? collectHouses(data) : []),
                ...(read?.finished ?? []),
            ]),
            ...(forSave ? { forSave: true } : {
                approveStoryUrl: (p) => this.storyApproveUrl(p.id),
                storyDraftUrls: (owner) => this.storyCompareUrls('person' in owner
                    ? { personId: owner.person.id } : { partnershipId: owner.couple.id }),
            }),
        };
    },

    /**
     * 8c / 3f: the book's window says "Preparing the book…" at once (in the click), the chapters are built in
     * parts with "chapter k of n" between them; past 120 ms the main window shows the progress toast with Cancel.
     * Cancel (or the window closed) stops the building; the window opened for it closes.
     */
    async fillBookWindow(win: Window, options: BookOptions, openedNow: boolean): Promise<void> {
        const started = Date.now();
        const doc = win.document;
        doc.open();
        doc.write(bookPreparingHtml(options.lang));
        doc.close();
        const W = getStringsForLang(options.lang).busy;
        let cancelled = false;
        let toast: ProgressToastHandle | null = null;
        let lastYield = started;
        let releaseImages = (): void => { /* none yet */ };
        const progress = (step: string, percent: number): void => {
            if (!toast && Date.now() - started >= BUSY_SHOW_MS) {
                toast = showProgressToast({
                    title: strings.busy.preparingBook,
                    startedAt: started,
                    cancel: () => { cancelled = true; },
                    show: () => { try { win.focus(); } catch { /* the browser decides */ } },
                });
            }
            toast?.update({ step, percent });
        };
        // The book's window paints (it is the one in front); the opener may be hidden behind it.
        const yieldToWindow = (): Promise<void> => new Promise(resolve => {
            let done = false;
            const go = (): void => { if (!done) { done = true; resolve(); } };
            try { win.requestAnimationFrame(() => win.setTimeout(go, 0)); } catch { /* closed */ }
            setTimeout(go, 100);
        });
        try {
            // The tree's photos still on their way: the book waits for them (spec 116 §8, 8c), its window says so.
            const closed = new AbortController();
            const watch = setInterval(() => { if (win.closed) closed.abort(); }, 250);
            const go = await imagesBeforeOutput(strings.photos.out.book, {
                el: null, signal: closed.signal,
                step: (line) => { const k$ = doc.querySelector('.bp-k'); if (k$) k$.textContent = line; },
            }).finally(() => clearInterval(watch));
            if (go === 'cancelled' || win.closed) throw new BookBuildStopped();
            const k0 = doc.querySelector('.bp-k');
            if (k0) k0.textContent = '';
            // Its pooled images as stand-ins, shown in the window as object URLs (image-standin.ts, 1127): a tree
            // with gigabytes of photos is never held whole; the window and its print show every image.
            const bookData = await treeWithPoolStandIns(DataManager.getData());
            if (cancelled || win.closed) throw new BookBuildStopped();
            await this.loadBookHouses(options, bookData);
            if (cancelled || win.closed) throw new BookBuildStopped();
            // The research's images of the sources the book shows (B094), loaded while it runs.
            const sources = bookImageSources(DataManager.getData(), options, this.outputImageSourceIds(DataManager.getData()));
            const O = getStringsForLang(options.lang).researchImages.output;
            const stop = new AbortController();
            let step: [string, number] | null = null;
            const watchStop = setInterval(() => {
                if (cancelled || win.closed) stop.abort();
                // A slow first image still brings the progress with its Cancel.
                else if (!toast && step) progress(...step);
            }, 100);
            const images = await this.loadOutputImages(sources, stop.signal, (done, total) => {
                const k$ = doc.querySelector('.bp-k');
                if (k$) k$.textContent = O.loading(done, total);
                const bar = doc.querySelector<HTMLElement>('.bp-bar > i');
                if (bar) bar.style.width = `${Math.round((done / total) * 100)}%`;
                step = [strings.researchImages.output.loading(done, total), Math.round((done / total) * 100)];
                progress(...step);
            }).catch((e: unknown) => { throw cancelled || win.closed ? new BookBuildStopped() : e; }).finally(() => clearInterval(watchStop));
            releaseImages = images.release;
            bookWindowExcerpts.set(win, images.whole);
            bookWindowMissing.set(win, images.missing);
            const html = await buildFamilyBookAsync(withOutputImages(bookData, images.excerpts), options, this.familyBookEnv(options, false), async ({ k, n }) => {
                if (cancelled || win.closed) throw new BookBuildStopped();
                const k$ = doc.querySelector('.bp-k');
                if (k$) k$.textContent = W.chapterK(k, n);
                const bar = doc.querySelector<HTMLElement>('.bp-bar > i');
                if (bar) bar.style.width = `${Math.round(((k - 1) / n) * 100)}%`;
                const now = Date.now();
                progress(strings.busy.chapterK(k, n), Math.round(((k - 1) / n) * 100));
                // The first chapter's step painted, then a pause for the window every 40 ms of work.
                if (k === 1 || now - lastYield >= 40) {
                    await yieldToWindow();
                    lastYield = Date.now();
                    if (cancelled || win.closed) throw new BookBuildStopped();
                }
            });
            if (win.closed) throw new BookBuildStopped();
            const shown = await textWithImageUrls(html);
            if (win.closed) { shown.revoke(); throw new BookBuildStopped(); }
            bookWindowImages.get(win)?.();
            const unpin = pinResearchImages(Object.values(images.whole).flat());
            const letGo = (): void => { shown.revoke(); unpin(); };
            bookWindowImages.set(win, letGo);
            doc.open();
            doc.write(shown.text);
            doc.close();
            // After document.open (it erases the window's listeners): the images freed with the window.
            try { win.addEventListener('pagehide', letGo, { once: true }); } catch { /* closed */ }
            // What of the research's images is missing: on the screen only, neither printed nor saved.
            const missing = images.note(O);
            if (missing) showBookImagesNote(doc, missing);
            this.wireBookWindow(win, options);
            if (toast) {
                const t: ProgressToastHandle = toast;
                setTimeout(() => t.close(), Math.max(0, started + BUSY_SHOW_MS + BUSY_MIN_MS - Date.now()));
            }
            try { win.focus(); } catch { /* the browser decides */ }
        } catch (e) {
            (toast as ProgressToastHandle | null)?.close();
            if (e instanceof BookBuildStopped) {
                if (openedNow && !win.closed) win.close();
                return;
            }
            if (!win.closed) win.close();
            this.showAlert(strings.export.failed, 'warning');
        } finally {
            releaseImages();
        }
    },

    /** The book's window straight away for a selection (from the pages' window): the remembered options. */
    openFamilyBookFor(spec: BookSelectionSpec): void {
        const data = DataManager.getData();
        if (Object.keys(data.persons).length === 0) { this.showAlert(strings.book.empty, 'warning'); return; }
        // The data too: a remembered fan centre no longer in the tree is dropped (spec 169 §1).
        const options = bookOptionsFromMemory(appBookLang(), loadBookMemory(storage(), TreeManager.getActiveTreeId()), spec, false, SettingsManager.isOutputReliability(), data);
        const open = (): void => {
            const win = window.open('', '_blank');
            if (!win) { this.showAlert(strings.export.failed, 'warning'); return; }
            void this.fillBookWindow(win, options, true);
        };
        // The book holds the tree's images whole: near the memory limit asked first (spec 135),
        // its window opened in the click of Continue; else at once (a popup opens in the click).
        if (outputNearLimit(BOOK_MEMORY) === null) { open(); return; }
        void confirmMemoryForOutput(BOOK_MEMORY).then(go => { if (go !== 'cancel') open(); });
    },

    /** "Open book": the window opens (or the one being changed is rewritten); for the pages, the file is built. */
    generateFamilyBook(): void {
        const s = st;
        if (!s) return;
        if (s.output === 'pages') {
            // One chosen person: that person's page and its export (025), not a set (1102 §4.1).
            const one = onePerson(s);
            if (one) {
                if (s.phase !== 'options') return;
                this.closeBookDialog();
                this.showPersonPage(one);
                void this.personPageExportAfterImages(false);
                return;
            }
            void this.buildPagesFromDialog();
            return;
        }
        const sel = selectionOf(s);
        if (!selectionReady(sel)) return;
        if (Object.keys(s.data.persons).length === 0) {
            this.showAlert(strings.book.empty, 'warning');
            return;
        }
        const options = currentOptions(s);
        rememberBook(s, options);
        const open = (): void => {
            // The window first (a popup must open in the click), then the book.
            const reused = s.win && !s.win.closed ? s.win : null;
            const win = reused ?? window.open('', '_blank');
            this.closeBookDialog();
            if (!win) { this.showAlert(strings.export.failed, 'warning'); return; }
            void this.fillBookWindow(win, options, !reused);
        };
        // The book holds the tree's images whole: near the memory limit asked first (spec 135), the window
        // opened in the click of Continue (the dialog stays on Cancel); else at once.
        if (outputNearLimit(BOOK_MEMORY) === null) { open(); return; }
        void confirmMemoryForOutput(BOOK_MEMORY).then(go => { if (go !== 'cancel' && st === s) open(); });
    },

    /** The book window's app actions: Change options, Save as HTML, Share; the story comparison. */
    wireBookWindow(win: Window, options: BookOptions): void {
        const doc = win.document;
        // "Compare" above a story with a new version: its dialog in the book's window.
        this.wireBookStoryCompare(doc);
        const share = doc.querySelector<HTMLElement>('[data-book-act="share"]');
        if (share) share.hidden = !canShareFiles(win);
        const title = (): string => options.title?.trim()
            // A person's family, a list and lineages (spec 166 O7, C29, D-b): named as their title page, never by a person
            // the book protects.
            || (options.selection.kind === 'family' || options.selection.kind === 'list' || options.selection.kind === 'rods'
                ? bookTitlePage(DataManager.getData(), options, { treeName: TreeManager.getActiveTreeMetadata()?.name }).title
                : autoBookTitle(DataManager.getData(), options.selection, options.lang, { treeName: TreeManager.getActiveTreeMetadata()?.name }));
        doc.addEventListener('click', (e) => {
            const el = (e.target as Element | null)?.closest?.('[data-book-act]');
            if (!el) return;
            e.preventDefault();
            const act = el.getAttribute('data-book-act');
            if (act === 'options') {
                try { window.focus(); } catch { /* the browser decides */ }
                this.openBookDialog({ kind: 'menu' }, { options, win });
                return;
            }
            if (act === 'pages') {
                try { window.focus(); } catch { /* the browser decides */ }
                this.openFamilyPages(options.selection);
                return;
            }
            // C46, §8: the saved book is built anew; its button says "Saving…" first (painted), locked meanwhile.
            const btn = el as HTMLElement;
            if (btn.getAttribute('aria-busy') === 'true') return;
            const label = btn.textContent ?? '';
            btn.setAttribute('aria-busy', 'true');
            btn.setAttribute('aria-disabled', 'true');
            btn.style.minWidth = `${btn.offsetWidth}px`;
            btn.textContent = getStringsForLang(options.lang).busy.saving;
            let releaseImages = (): void => { /* none yet */ };
            const rest = (): void => {
                releaseImages();
                btn.textContent = label;
                btn.style.minWidth = '';
                btn.removeAttribute('aria-busy');
                btn.removeAttribute('aria-disabled');
            };
            let painted = false;
            const run = (): void => {
                if (painted) return;
                painted = true;
                // The tree's photos still on their way: the file waits for them (spec 116 §8), the button stays "Saving…".
                // The file gets the pooled images put in a few at a time as it is written (image-standin.ts, 1127).
                void imagesBeforeOutput(strings.photos.out.book, { el: null })
                    .then(async (go) => {
                        if (go === 'cancelled' || win.closed) return null;
                        // Those gone from the app's store since the window opened are loaded again, else said to be missing.
                        const letGo = holdResearchImages();
                        releaseImages = letGo;
                        const again = await this.refillOutputImages(bookWindowExcerpts.get(win) ?? {}, bookWindowMissing.get(win));
                        const missing = again.note(getStringsForLang(options.lang).researchImages.output);
                        if (again.missing && !win.closed) showBookImagesNote(win.document, missing);
                        const images = await excerptStandIns(again.whole);
                        releaseImages = () => { images.release(); letGo(); };
                        const data = withOutputImages(await treeWithPoolStandIns(DataManager.getData()), images.excerpts);
                        // The research's results of its houses, read again for the file (K7.3).
                        await this.loadBookHouses(options, data);
                        return data;
                    })
                    .then(async (data) => {
                        try { if (data && !win.closed) await this.saveOrShareBook(win, options, act, title(), data); } finally { rest(); }
                    }, rest);
            };
            try { win.requestAnimationFrame(() => win.setTimeout(run, 0)); } catch { /* closed */ }
            setTimeout(run, 100);
        });
    },

    /** Save as HTML / Share from the book's window: the book built for a file. */
    async saveOrShareBook(win: Window, options: BookOptions, act: string | null, bookTitle: string, data: StromData = DataManager.getData()): Promise<void> {
        const doc = win.document;
        try {
            // A Blob of its pieces with each image put in (stand-ins of the pool's images, 1127); a large one a file of the page's own (spool.ts).
            const spool = await spoolFor('book', treeImageChars(data));
            // Embed in file (1129): the houses' web pictures downloaded and put in (one that does not come stays from the web).
            const built = this.familyBookHtml(options, true, data);
            const text = SettingsManager.isOutputWebPhotosEmbed() ? await embedWebPictures(built) : built;
            if (win.closed) return;
            const html = await textBlobWithImages(text, 'text/html;charset=utf-8', spool);
            if (win.closed) return;
            const name = bookFileName(bookTitle);
            if (act === 'save') {
                const W = win as Window & typeof globalThis;
                const url = W.URL.createObjectURL(new W.Blob([html], { type: 'text/html;charset=utf-8' }));
                const a = doc.createElement('a');
                a.href = url;
                a.download = name;
                doc.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => W.URL.revokeObjectURL(url), 2000);
            } else if (act === 'share') {
                const file = new File([html], name, { type: 'text/html' });
                void win.navigator.share({ files: [file], title: bookTitle }).catch(() => { /* cancelled */ });
            }
        } catch {
            win.alert(getStringsForLang(options.lang).book.win.saveFailed);
        }
    },
});
