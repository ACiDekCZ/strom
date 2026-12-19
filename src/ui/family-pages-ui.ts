/**
 * The family pages in the app (spec 026 §0.8, §3.3, §6.5, §6.6).
 *
 * The window: a page of a set (a lineage, the hub, a branch, a family, an
 * index) shown inside the person page's window (src/ui/person-page-ui.ts), so
 * a person's page, a lineage's and a family's share one back stack with
 * "‹ Back". The content is the file's (pageSetSectionHtml), its links
 * `data-sp-open` buttons: a person opens the app's person page, a lineage,
 * family or page of the set the set's page. The window's set is built on the
 * app's language with full data (as the person page window) and families as
 * pages; it is kept until the tree changes.
 *
 * The file: built a page at a time (an idle callback between pages, Cancel
 * stops it and nothing is saved), images reduced beforehand when the choice
 * says so (shrinkImage: 1600 px photos, 1200 px record excerpts, JPEG 0.82),
 * saved by a download or shared where the device shares files.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { HouseId, PartnershipId, PersonId, StromData } from '../types.js';
import { BookSelectionSpec } from '../book-options.js';
import { PAGE_SET_SPLIT_BYTES, PageSet, PageSetOptions, SetPage, buildPageSet, pageSetFileName, pageSetImages, pageSetLivingNames } from '../family-pages.js';
import { citationMainShown } from '../citation-gates.js';
import type { PrivacyMode } from '../privacy.js';
import type { OutputMarkOptions } from '../reliability.js';
import type { StorageLike } from '../book-memory.js';
import { defaultOutputPrivacy } from '../output-privacy-default.js';
import { SettingsManager } from '../settings.js';
import { webPictureEmbedder } from '../web-pictures.js';
import { ZipBlobSink, ZipWriter } from '../zip.js';
import { spoolFor, type SpoolFile } from '../spool.js';
import { imageFileBytes, standInImage, textBlobWithImages, treeWithPoolStandIns } from '../image-standin.js';
import {
    buildPageSetFilesAsync, buildPageSetHtmlAsync, forgetRenderedPage, pageSetAncestorsFan, pageSetAncestorsFanSvg, pageSetAncestorsFanTarget, pageSetZipName,
    pageSetAppTarget, pageSetRenderedPages, renderPage, renderPageBar, renderPageSearch,
} from '../family-pages-html.js';
import { FanZoom, fanZoomModifier } from '../fan-zoom.js';
import { fanNameZoomPpu, fanScreenSizes, fanYears } from '../fan-labels.js';
import { openFanContextMenu, coarsePointer, type FanContextMenu } from './fan-menu.js';
import { findRelationship } from '../kinship.js';
import { shownNameFull } from '../person-name.js';
import { isMobile } from '../breakpoints.js';
import { protectedHouseIndex } from '../person-page.js';
import { loadBookHouseResearch } from '../book-house-research.js';
import type { HouseResearch } from '../house-bridge.js';
import { ensureFamilyPagesAppCss } from '../family-pages-css.js';
import { SHRINK_CLIP_PX, SHRINK_PHOTO_PX, SHRINK_QUALITY } from '../image-registry.js';
import { RodId, buildLineages, rodOfPersonForCrumbs, rods as allRods } from '../lineage.js';
import { appFontFaceCss, POSTER_LINE_FACES, POSTER_SERIF_FACES } from '../poster-fonts.js';
import { shrinkImage } from './person-page-ui.js';
import { uiModule } from './module.js';
import { runBusy } from './busy.js';
import { holdLeave } from './busy-leave.js';
import { isPicking, whilePicking } from './file-pick.js';
import { wireRodPicker, wireTreePages } from './rod-picker-ui.js';
import { wireRodTimelines } from '../rod-timeline-wire.js';
import { fitMapLabels, wirePlacesMaps } from '../map-label-fit.js';
import type { HistoryPayload, PersonHistoryEnv } from '../history.js';
import { imageLoads, IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT } from '../image-loads.js';
import { pageImageWait } from './image-slot.js';
import { hasPoolRefs } from '../image-expand.js';
import { pageSetImageIds } from '../page-images.js';
import { poolImagesChars, treeImageChars } from '../memory-limit.js';
import { forEachImagePlace } from '../image-intern.js';
import { treeWithStandIns, withFamilyPageImages } from './family-pages-images.js';
import { reliabilityMarksOn } from './person-reliability-ui.js';
import { galleryOutputModel } from '../houses-gallery.js';
import { housePortraitCredit, housePortraitSourceUrl } from '../house-page.js';
import { pictureHost } from '../house-portrait-candidates.js';
import { closeImageViewer, openViewerList } from './image-viewer.js';

/**
 * A page of a set in the window: the set by its selection, the page by its
 * slug, its title for "‹ Back". A page of the whole tree opened before its set
 * is built (§3.3) carries `pending` instead (a `data-sp-open` target, '' the
 * introduction): the slug and the title are filled in once the set is ready.
 * `anchor`: a place in the page to scroll to when it is first drawn.
 */
export interface SetRef {
    spec: BookSelectionSpec;
    slug: string;
    title: string;
    pending?: string;
    anchor?: string;
    /** The protection of the living the slug was taken under (a page's slug carries names, spec 151 §5). */
    privacy?: PrivacyMode;
}

/** The window's selection (spec 026 P3 §2.4): the whole tree. */
export const TREE_SPEC: BookSelectionSpec = { kind: 'tree' };

/** From this many people the window shows the preparing state before it builds the whole tree's set (§3.3). */
export const PREPARE_FROM_PERSONS = 1500;

/** The window's sets: the whole tree's and the one a dialog opened ("Open in window"), kept until the tree changes. */
const cache = new Map<string, PageSet>();
const CACHE_SETS = 2;
let cacheWatched = false;

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function ensureAppCss(): void {
    ensureFamilyPagesAppCss();
}

function treeName(): string {
    return TreeManager.getActiveTreeMetadata()?.name || '';
}

/** The research's history for the lines' timelines (1102 §5): bound by the window's entry points to the app's. */
type SetHistory = { payload: HistoryPayload; env?: PersonHistoryEnv } | null;
let historyOf: () => SetHistory = () => null;
const payloadIds = new WeakMap<object, number>();
let payloadNo = 0;

function bindHistory(ui: {
    personPageHistory?: (id: PersonId) => { payload: HistoryPayload; env: PersonHistoryEnv } | undefined;
    outputMarkOptionsNow?: () => OutputMarkOptions;
}): void {
    historyOf = () => {
        const first = Object.keys(DataManager.getData().persons)[0] as PersonId | undefined;
        return (first && ui.personPageHistory?.(first)) || null;
    };
    // The window is the app's: its person pages mark the facts as the person page's window does (spec 167 §3).
    marksOf = () => reliabilityMarksOn() && ui.outputMarkOptionsNow ? ui.outputMarkOptionsNow() : null;
}

/** The window's facts' marks now (null: off, Settings › the person card's reliability, or no app bound). */
let marksOf: () => OutputMarkOptions | null = () => null;

/** The marks' part of the cache key: off, or what decides the steps. */
function marksKey(m: OutputMarkOptions | null): string {
    return m ? `m${+m.researchTree}${+m.originFeature}${+!!m.treeOriginWord}${+m.treeHasSources}` : '';
}

/** The history's part of the cache key: the payload's identity, the kinds shown, the queued hidings. */
function historyKey(h: SetHistory): string {
    if (!h) return '';
    let n = payloadIds.get(h.payload);
    if (!n) { n = ++payloadNo; payloadIds.set(h.payload, n); }
    return `${n}|${JSON.stringify(h.env?.kinds ?? null)}|${h.env?.queue?.length ?? 0}`;
}

/**
 * The window's protection of the living (spec 151 §5, B3): prefilled from the
 * mode chosen for the tree's book and pages (defaultOutputPrivacy, spec 166
 * K1.5), else the Settings' default;
 * a change in the window's bar is the window's alone (never written there).
 * The window and its print show the pages under it.
 */
let winPrivacy: PrivacyMode = 'initials';

/** The mode a new window starts with, and where it came from. */
export function windowPagesPrivacyPreset(storage: StorageLike | null, treeId: string | null): { mode: PrivacyMode; origin: 'tree' | 'settings' } {
    return defaultOutputPrivacy('familyPages', treeId, storage);
}

/** The window's mode (the person page window sets it before it draws a set's page). */
export function setWindowPagesPrivacy(mode: PrivacyMode): void {
    winPrivacy = mode;
}

export function windowPagesPrivacy(): PrivacyMode {
    return winPrivacy;
}

/** Living people of a window's set (judged before protection): 0 → the window's bar offers no choice. */
export function windowSetLiving(set: PageSet): number {
    return pageSetLivingNames(set).length;
}

/**
 * The window's set for a selection: the app's language, the window's protection of the living, families as pages,
 * the lines' timelines; kept until the tree changes.
 */
export function windowSetCacheKey(spec: BookSelectionSpec, privacy: PrivacyMode = winPrivacy, history: SetHistory = historyOf()): string {
    return `${DataManager.getCurrentTreeId() ?? ''}|${getCurrentLanguage()}|${privacy}|${JSON.stringify(spec)}|${historyKey(history)}|${marksKey(marksOf())}`;
}
const cacheKey = (spec: BookSelectionSpec, history?: SetHistory): string => windowSetCacheKey(spec, windowMode(), history);

/**
 * The mode the window's sets are built under: the open window's own; with no window open, the one a new window
 * starts with (its pages and their slugs are taken before it opens). Outside a browser: the mode set last.
 */
function windowMode(): PrivacyMode {
    if (typeof document === 'undefined' || document.getElementById('person-page-modal')) return winPrivacy;
    let storage: Storage | null = null;
    try { storage = window.localStorage; } catch { /* no storage: the Settings' default */ }
    winPrivacy = windowPagesPrivacyPreset(storage, DataManager.getCurrentTreeId()).mode;
    return winPrivacy;
}

/** The same page in a set built under another mode (its slug may differ: names): by its kind and id. */
function slugIn(from: PageSet | null, to: PageSet, slug: string): string {
    if (to.bySlug.has(slug) || !from) return slug;
    const page = from.bySlug.get(slug);
    if (!page) return slug;
    if (from.introSlug === slug) return to.introSlug;
    for (const p of to.bySlug.values()) if (p.kind === page.kind && p.id === page.id) return p.slug;
    return slug;
}

/** The window's page drawn last (a page whose images came after another was drawn is not drawn). */
let drawing = 0;

/**
 * The research's results of the window's house pages (spec 145 T6): read when
 * a house page is first drawn, kept for the tree and the bridge they came
 * from; the window's sets read them at each drawing.
 */
const winHouses = { key: '', research: new Map<HouseId, HouseResearch>(), asked: new Set<HouseId>() };

/** Sets built while images were on their way (dropped from the cache when some come). */
const waitingSets = new WeakSet<PageSet>();

/** The window's set when it is built already (null: building it is still ahead). */
export function cachedPageSet(spec: BookSelectionSpec): PageSet | null {
    return cache.get(cacheKey(spec)) ?? null;
}

export function windowPageSet(spec: BookSelectionSpec): PageSet {
    const history = historyOf();
    const key = cacheKey(spec, history);
    const have = cache.get(key);
    if (have) {
        cache.delete(key);
        cache.set(key, have);
        return have;
    }
    if (!cacheWatched) {
        cacheWatched = true;
        window.addEventListener('strom:user-change', () => { cache.clear(); });
        // A set drawn while images were on their way is built again once some came or did not (spec 116 §5).
        let failed = -1;
        const dropWaiting = (): void => {
            for (const [k, s] of cache) if (waitingSets.has(s)) cache.delete(k);
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, dropWaiting);
        window.addEventListener(IMAGES_STATE_EVENT, () => {
            const now = imageLoads.snapshot().failed;
            if (now !== failed) { failed = now; dropWaiting(); }
        });
    }
    // The images still on their way are the window's too: their places wait for them (never a file: buildPagesFromDialog).
    const data = DataManager.getData();
    const shown = imageLoads.view(data);
    // Pooled images as stand-ins: a page drawn gets the images it shows put in (family-pages-images.ts).
    const marks = marksOf();
    const set = buildPageSet(treeWithStandIns(shown), spec, {
        lang: getCurrentLanguage(), privacy: winPrivacy, families: 'pages', timelines: true, history, houseResearch: winHouses.research,
        // Each fact's mark and the key on the introduction, as the person page's window has them (spec 167 §3).
        ...(marks ? { groups: { reliability: true }, marks } : {}),
        ...(shown !== data ? { imageWait: pageImageWait } : {}),
        // A fact's main citation ★ as the person page has it (spec 166 B-N5).
        ...(citationMainShown() ? { citationMain: true } : {}),
    }, { treeName: treeName() });
    if (shown !== data) waitingSets.add(set);
    cache.set(key, set);
    while (cache.size > CACHE_SETS) cache.delete(cache.keys().next().value!);
    return set;
}

function refOf(spec: BookSelectionSpec, set: PageSet, slug: string, anchor?: string): SetRef {
    const page = set.bySlug.get(slug) ?? set.bySlug.get(set.introSlug);
    return { spec, slug: page?.slug ?? set.introSlug, title: page?.title ?? '', privacy: set.options.privacy, ...(anchor ? { anchor } : {}) };
}

/** Whether the window shows the preparing state before the whole tree's set is built (§3.3). */
function needsPreparing(spec: BookSelectionSpec): boolean {
    if (cachedPageSet(spec)) return false;
    const persons = DataManager.getData().persons;
    let n = 0;
    for (const id in persons) if (!persons[id as PersonId].isPlaceholder && ++n >= PREPARE_FROM_PERSONS) return true;
    return false;
}

/**
 * A page of the whole tree's set by a `data-sp-open` target (§2.4): a line's
 * page (a small line: its block on "Other families"), a family's, a page by
 * its slug; '' or one the set does not have: the introduction.
 */
function treeTargetRef(set: PageSet, target: string): SetRef {
    const at = target.indexOf(':');
    const kind = at > 0 ? target.slice(0, at) : '';
    const id = at > 0 ? target.slice(at + 1) : '';
    if (kind === 'rod') {
        const slug = set.rodSlug.get(id as RodId);
        if (slug) return refOf(TREE_SPEC, set, slug);
        const anchor = set.otherAnchor.get(id as RodId);
        if (anchor && set.otherSlug) return refOf(TREE_SPEC, set, set.otherSlug, anchor);
    }
    if (kind === 'other' && set.otherSlug) return refOf(TREE_SPEC, set, set.otherSlug, id ? `${set.otherSlug}--${id}` : undefined);
    if (kind === 'family') {
        const slug = set.familySlug.get(id as PartnershipId);
        if (slug) return refOf(TREE_SPEC, set, slug);
    }
    if (kind === 'page' && set.bySlug.has(id)) return refOf(TREE_SPEC, set, id);
    return refOf(TREE_SPEC, set, set.introSlug);
}

/** The whole tree's window at a target: at once when its set is built or the tree is small, else pending (§3.3). */
export function treeRef(target: string): SetRef {
    if (needsPreparing(TREE_SPEC)) return { spec: TREE_SPEC, slug: '', title: treeName() || strings.familyPages.winTitle, pending: target };
    return treeTargetRef(windowPageSet(TREE_SPEC), target);
}

/** The page of a lineage: in the whole tree's window (§2.4). */
export function rodPageRef(rodId: RodId): SetRef {
    return treeRef(`rod:${rodId}`);
}

/**
 * Where the whole tree's window opens for a person (§2.4): the line of the
 * person's breadcrumbs (a small line: its block on "Other families"), a
 * person outside the lines: "Without a surname" there; else the introduction.
 */
function personTreeTarget(personId: PersonId): string {
    const data = DataManager.getData();
    if (!data.persons[personId] || data.persons[personId].isPlaceholder) return '';
    const crumb = rodOfPersonForCrumbs(buildLineages(data), personId);
    return crumb.rodId ? `rod:${crumb.rodId}` : 'other:bez-prijmeni';
}

/** A selection of the book or the dialog in the whole tree's window: its line, its person's line, else the introduction (§2.4). */
function selectionTreeTarget(spec: BookSelectionSpec): string {
    if (spec.kind === 'rods') return spec.rods.length ? `rod:${spec.rods[0]}` : '';
    if (spec.kind === 'tree') return '';
    if (spec.kind === 'persons') return spec.ids.length ? personTreeTarget(spec.ids[0]) : '';
    if (spec.kind === 'gift' || spec.kind === 'family') return personTreeTarget(spec.personId);
    if (spec.kind === 'house' || spec.kind === 'list') return '';
    return personTreeTarget(spec.person);
}

/** The introduction of a set (the hub, the lineage, the branch). */
export function setIntroRef(spec: BookSelectionSpec): SetRef {
    const set = windowPageSet(spec);
    return refOf(spec, set, set.introSlug);
}

/**
 * Where a `data-sp-open` value leads from the page shown: a person to the
 * app's person page; a page, lineage or family of the same set to that page;
 * a lineage outside the set to its own set; a family outside it to the set of
 * a partner's lineage (else the first partner's person page).
 */
export function resolveSetTarget(current: SetRef | null, target: string): { person: PersonId } | { set: SetRef } | null {
    const at = target.indexOf(':');
    if (at < 0) return null;
    const kind = target.slice(0, at);
    const id = target.slice(at + 1);
    if (!id) return null;
    if (kind === 'person') return { person: id as PersonId };
    const set = current ? windowPageSet(current.spec) : null;
    if (kind === 'page') return set && current && set.bySlug.has(id) ? { set: refOf(current.spec, set, id) } : null;
    if (kind === 'rod') {
        const slug = set?.rodSlug.get(id as RodId);
        return set && current && slug ? { set: refOf(current.spec, set, slug) } : { set: rodPageRef(id as RodId) };
    }
    if (kind === 'family') {
        const slug = set?.familySlug.get(id as PartnershipId);
        if (set && current && slug) return { set: refOf(current.spec, set, slug) };
        const u = DataManager.getData().partnerships[id as PartnershipId];
        if (!u) return null;
        // A family outside a dialog's set: its page in the whole tree's window.
        const tree = windowPageSet(TREE_SPEC);
        if (tree.familySlug.has(u.id)) return { set: treeTargetRef(tree, `family:${u.id}`) };
        return { person: u.person1Id };
    }
    return null;
}

/** The kicker under the window's title: what kind of page it is. */
function kickerOf(page: SetPage): string {
    const F = strings.familyPages;
    switch (page.kind) {
        case 'rod': return F.kRod;
        case 'branch': return F.kBranch;
        case 'family': return F.kFam;
        case 'person': return F.kPer;
        case 'hub': return F.kHub;
        case 'tree': return F.kTree;
        case 'other': return treeName() || F.kTree;
        case 'persons': return F.selKicker;
        case 'ancestors': return F.ancKicker;
        case 'rodTimeline': return F.tlKicker;
        case 'house': return strings.houses.integration.colHouse;
        case 'housesGallery': return strings.houses.integration.index;
        default: return F.winTitle;
    }
}

// ─── The file (§6.5, §6.6) ─────────────────────────────────────────────────

/** Cancel during the build: nothing is saved. */
export class PagesCancelled extends Error {
    constructor() { super('cancelled'); this.name = 'PagesCancelled'; }
}

/** The set of files could not be written (§7.5): too large for the memory of the device, as a rule. */
export class PagesZipFailed extends Error {
    constructor(cause: unknown) { super(cause instanceof Error ? cause.message : String(cause)); this.name = 'PagesZipFailed'; }
}

/**
 * A build in progress: `cancelled` stops it (nothing is saved), `paused` holds
 * it between two pages until it is false again (§7.2: the app in the
 * background of a phone).
 */
export interface PagesJob { cancelled: boolean; paused?: boolean }

export interface PagesFile {
    /** One .html file, or the set of files (§6.4) as a .zip (a Blob of its parts, §7.5). */
    data: string | Blob;
    type: 'text/html' | 'application/zip';
    name: string;
    bytes: number;
    title: string;
    /** The pages of the set. */
    pages: number;
}

/** An idle moment of the app (the window stays usable between pages); a short timeout without requestIdleCallback. */
function idle(): Promise<void> {
    return new Promise(resolve => {
        const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
        if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(() => resolve(), { timeout: 50 });
        else setTimeout(resolve, 0);
    });
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The work between two idle moments (prod 3.33.0 finding N4): an idle moment
 * after every page made a page a frame (about 17 ms, a set of 7000 pages two
 * minutes for 15 s of work, five times the estimate); a slice of pages keeps
 * the window usable and the save as fast as its work.
 */
export const PAGES_SLICE_MS = 12;

/** A test hook: ms to wait after every page, so a test sees the progress (unset in use). */
function testDelay(): number {
    const v = (window as Window & { __stromPagesDelay?: number }).__stromPagesDelay;
    return typeof v === 'number' && v > 0 ? v : 0;
}

function stepOf(page: SetPage | undefined): string {
    const S = strings.familyPages.step;
    switch (page?.kind) {
        case 'rod': case 'branch': case 'ancestors': case 'rodTimeline': return S.rod;
        case 'family': return S.family;
        case 'person': return S.person;
        case 'index': return S.index;
        default: return S.other;
    }
}

/**
 * The images' volume (data URL characters, from the catalog) a file of the
 * set carries whole: the pooled images its pages can show (as buildPagesFile
 * reads them), plus the images not pooled yet in the tree (counted whole).
 */
export function pagesImageChars(data: StromData, spec: BookSelectionSpec, opts: PageSetOptions): number {
    const pooled = hasPoolRefs(data)
        ? (() => {
            const named = buildPageSet(data, spec, opts, { treeName: treeName() });
            return poolImagesChars(pageSetImageIds(data, named.personSlug.keys(), named.familySlug.keys()));
        })()
        : 0;
    let inline = 0;
    forEachImagePlace(data, (holder, key) => {
        const v = holder[key];
        if (typeof v === 'string' && v.startsWith('data:')) inline += v.length;
    });
    return pooled + inline;
}

/**
 * Build the file a page at a time: the set, the reduced images, the pages,
 * the file (with `zip` the set of files, §6.4, written into a Blob's parts an
 * entry at a time, §7.5). `onStep(done, total, text)` reports the pages done
 * (0 / 0 while preparing and reducing images). Throws PagesCancelled once
 * `job.cancelled`, PagesZipFailed when the set of files cannot be written.
 */
export async function buildPagesFile(
    data: StromData, spec: BookSelectionSpec, opts: PageSetOptions, job: PagesJob,
    onStep: (done: number, total: number, text: string) => void, zip = false,
): Promise<PagesFile> {
    const F = strings.familyPages;
    const check = (): void => { if (job.cancelled) throw new PagesCancelled(); };
    let slice = performance.now();
    const hold = async (): Promise<void> => {
        check();
        const delay = testDelay();
        // The window's turn once a slice of work is done (a page is a few ms), not after every page.
        if (delay || job.paused || performance.now() - slice >= PAGES_SLICE_MS) {
            await idle();
            check();
            if (delay) await sleep(delay);
            while (job.paused && !job.cancelled) await sleep(200);
            check();
            slice = performance.now();
        }
    };
    onStep(0, 0, F.step.prepare);
    // A large file is written to the page's own files, not held as Blobs in memory (1127, spool.ts).
    const spool = await spoolFor('pages', treeImageChars(data));
    await idle();
    check();
    // The pooled images as stand-ins (image-standin.ts, 1127): the file gets each image put in as it is
    // written, a few at a time, never the set's images whole (a tree with gigabytes of photos).
    if (hasPoolRefs(data)) {
        data = await treeWithPoolStandIns(data);
        check();
    }
    let set = buildPageSet(data, spec, opts, { treeName: treeName() });
    const want = pageSetImages(set).filter(i => (i.kind === 'clip' ? set.options.clips : set.options.photos) === 'small');
    if (want.length) {
        const small = new Map<string, string>();
        for (let i = 0; i < want.length; i++) {
            onStep(0, 0, F.step.images(i, want.length));
            const img = want[i];
            const whole = await standInImage(img.dataUrl);
            const out = whole ? await shrinkImage(whole, img.kind === 'clip' ? SHRINK_CLIP_PX : SHRINK_PHOTO_PX, SHRINK_QUALITY) : null;
            if (out) small.set(img.dataUrl, out);
            await hold();
        }
        onStep(0, 0, F.step.images(want.length, want.length));
        set = buildPageSet(data, spec, opts, { treeName: treeName(), replaceImage: (u) => small.get(u) ?? null });
    }
    const pages = pageSetRenderedPages(set);
    onStep(0, pages.length, stepOf(pages[0]));
    const build = {
        fontCss: appFontFaceCss([...POSTER_SERIF_FACES, ...POSTER_LINE_FACES]),
        pause: hold,
        progress: (done: number, total: number) => onStep(done, total, done < total ? stepOf(pages[done]) : F.step.write),
    };
    const title = set.bySlug.get(set.introSlug)?.title ?? '';
    // Embed in file (1129): the house pages' web pictures downloaded once for the whole set and put in.
    const embed = SettingsManager.isOutputWebPhotosEmbed(opts.webPhotos !== false) ? webPictureEmbedder() : null;
    if (zip) {
        // Gathered into Blobs (a large set: a file of the spool) as it is written; each image file read from the pool by itself (1127).
        const sink = new ZipBlobSink();
        let file: SpoolFile | null = null;
        let writer: ZipWriter;
        let blob: Blob;
        try {
            file = spool ? await spool.file() : null;
            writer = file ? new ZipWriter(file.write, set.options.now, { blobParts: true, seek: file }) : new ZipWriter(sink.write, set.options.now, { blobParts: true });
            await buildPageSetFilesAsync(set, {
                ...build,
                imageBytes: imageFileBytes,
                emit: async (e) => {
                    const data = embed && typeof e.data === 'string' ? await embed(e.data) : e.data;
                    check();
                    if (typeof data === 'string' && data.includes('STROMPOOL')) await writer.addAsync(e.path, await textBlobWithImages(data), 'store');
                    else writer.add(e.path, data);
                },
            });
            check();
            await writer.finishAsync();
            blob = file ? await file.close('application/zip') : sink.blob();
        } catch (e) {
            await file?.abort();
            if (e instanceof PagesCancelled) throw e;
            throw new PagesZipFailed(e);
        }
        return { data: blob, type: 'application/zip', name: pageSetZipName(set), bytes: blob.size, title, pages: pages.length };
    }
    const built = await buildPageSetHtmlAsync(set, build);
    check();
    const html = embed ? await embed(built) : built;
    check();
    // One file with its images: a Blob of its pieces, the images put in a few at a time (1127).
    const data2: string | Blob = html.includes('STROMPOOL') ? await textBlobWithImages(html, 'text/html;charset=utf-8', spool) : html;
    check();
    return { data: data2, type: 'text/html', name: pageSetFileName(set), bytes: data2 instanceof Blob ? data2.size : new Blob([html]).size, title, pages: pages.length };
}

/**
 * A copy of the tree for a build that may run while the tree is edited
 * (1102 §7.2): objects and arrays copied, strings (photos as data URLs among
 * them) shared, as they never change in place.
 */
export function snapshotData(data: StromData): StromData {
    const copy = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(copy);
        if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
            const out: Record<string, unknown> = {};
            for (const k in v as Record<string, unknown>) out[k] = copy((v as Record<string, unknown>)[k]);
            return out;
        }
        return v;
    };
    return copy(data) as StromData;
}

/** The lines of a selection's set (§7.5: a set too large to write is saved by its lines). */
export function pagesLineIds(data: StromData, spec: BookSelectionSpec, opts: PageSetOptions): RodId[] {
    return [...buildPageSet(data, spec, opts, { treeName: treeName() }).rodIds];
}

type SavePicker = (o: { suggestedName: string; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
    createWritable(): Promise<WritableStream<Uint8Array>>;
}>;

/**
 * Save by a download (as the person page and the book do). A large set of
 * files goes to the file the save picker chooses as a stream where the
 * browser has one (§7.5), so the archive is not copied once more in memory.
 */
export async function savePagesFile(file: PagesFile, el: HTMLElement | null = null): Promise<boolean> {
    const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
    if (file.data instanceof Blob && file.bytes > PAGE_SET_SPLIT_BYTES && typeof picker === 'function') {
        const blob = file.data;
        // The system's "Save as" first with nothing shown (§9), the writing after it as `el`'s working state.
        let handle: Awaited<ReturnType<SavePicker>> | undefined;
        try {
            handle = await whilePicking(el, () => picker({ suggestedName: file.name, types: [{ description: file.name, accept: file.type === 'application/zip' ? { 'application/zip': ['.zip'] } : { 'text/html': ['.html'] } }] }));
        } catch (e) {
            if ((e as Error)?.name === 'AbortError') return false;
        }
        if (handle) {
            const chosen = handle;
            let wrote = false;
            const write = async (): Promise<void> => {
                const release = holdLeave('export');
                try {
                    await blob.stream().pipeTo(await chosen.createWritable());
                    wrote = true;
                } catch (e) {
                    console.error('Saving the pages failed:', e);
                } finally {
                    release();
                }
            };
            if (el && el.isConnected) await runBusy(el, write, { label: strings.busy.saving, kind: 'local' });
            else await write();
            if (wrote) return true;
        } else if (handle === undefined && el && isPicking(el)) {
            return false;
        }
    }
    downloadPagesFile(file);
    return true;
}

/** Save by a download. */
export function downloadPagesFile(file: PagesFile): void {
    const blob = file.data instanceof Blob ? file.data : new Blob([file.data], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Web Share with a file, where the device shares files. */
export function canSharePagesFile(): boolean {
    try {
        const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
        return typeof nav.share === 'function' && !!nav.canShare?.({ files: [new File([''], 'x.html', { type: 'text/html' })] });
    } catch {
        return false;
    }
}

export async function sharePagesFile(file: PagesFile): Promise<void> {
    const f = new File([file.data], file.name, { type: file.type });
    await navigator.share({ files: [f], title: file.title || file.name });
}

/**
 * The window's bar (§3.1, §3.4): the search draws its results over the page
 * while the field holds a query (Escape or Cancel brings the page back where
 * it was, the window stays open), the magnifier and Menu of a narrow window,
 * the alphabet of the index of people. Its links are `data-sp-open` buttons
 * the window's delegation follows; a new page draws a new bar.
 */
function wireWindowBar(scroller: HTMLElement, set: PageSet): void {
    const root = scroller.querySelector<HTMLElement>('.sp-appset');
    const bar = root?.querySelector<HTMLElement>('.sp-fbar');
    const input = bar?.querySelector<HTMLInputElement>('.sp-q');
    const results = root?.querySelector<HTMLElement>('.sp-results');
    const menu = bar?.querySelector<HTMLElement>('.sp-menu');
    const menuBtn = bar?.querySelector<HTMLElement>('.sp-fbar-menu');
    if (!root || !bar || !input || !results || !menu || !menuBtn) return;
    // The folds of the indexes start folded, as in the file (open in its markup for a file without the script).
    root.querySelectorAll<HTMLDetailsElement>('details.sp-ix-more[open], details.sp-anc-more[open]').forEach(f => { f.open = false; });
    let on = false;
    let saved = 0;
    const setQuery = (value: string, keep = false): void => {
        const q = value.trim();
        bar.classList.toggle('sp-fbar--has', value !== '');
        if (q) {
            if (!on) { on = true; saved = scroller.scrollTop; root.classList.add('sp-searching'); results.hidden = false; scroller.scrollTop = 0; }
            results.innerHTML = renderPageSearch(set, q);
        } else if (on) {
            on = false;
            root.classList.remove('sp-searching');
            results.hidden = true;
            results.innerHTML = '';
            if (!keep) scroller.scrollTop = saved;
        }
    };
    const shutMenu = (): void => { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); };
    const cancel = (): void => { input.value = ''; setQuery(''); bar.classList.remove('sp-fbar--q'); };
    input.addEventListener('input', () => setQuery(input.value));
    input.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        // The search's Escape only: the window stays open.
        e.preventDefault();
        e.stopPropagation();
        cancel();
    });
    root.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); e.stopPropagation(); shutMenu(); menuBtn.focus(); }
    });
    root.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('.sp-fbar-cancel')) { cancel(); input.blur(); return; }
        if (target.closest('.sp-fbar-lupa')) { shutMenu(); bar.classList.add('sp-fbar--q'); input.focus(); return; }
        if (target.closest('.sp-fbar-menu')) {
            const open = menu.hidden;
            menu.hidden = !open;
            menuBtn.setAttribute('aria-expanded', String(open));
            return;
        }
        if (!target.closest('.sp-fbar')) shutMenu();
        const letter = target.closest<HTMLElement>('[data-sp-letter]');
        if (letter) {
            const v = letter.dataset.spLetter ?? '';
            const box = letter.closest('.sp-ix') ?? root;
            box.querySelectorAll<HTMLElement>('[data-sp-letter]').forEach(x => {
                if (x === letter) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current');
            });
            box.querySelectorAll<HTMLElement>('[data-sp-group]').forEach(g => { g.hidden = v !== '' && g.dataset.spGroup !== v; });
        }
    });
}

/** The window's preparing state (§3.3): the header of the introduction, a sliding bar, the skeleton of the cards. */
function preparingHtml(lang: string, token: string): string {
    const F = strings.familyPages;
    const data = DataManager.getData();
    const lines = allRods(buildLineages(data)).filter(r => !r.small).length;
    let persons = 0;
    for (const id in data.persons) if (!data.persons[id as PersonId].isPlaceholder) persons++;
    return `<div class="sp-appset" lang="${esc(lang)}"><div class="sp-app"><section class="sp-page sp-page--tree" aria-busy="true">`
        + `<header class="sp-head sp-head--tree"><div class="sp-kicker">${esc(F.kTree)}</div><h1 class="sp-h1">${esc(treeName() || F.kTree)}</h1>`
        + `<p class="sp-sub sp-counts"><span>${esc(F.nPersons(persons))}</span><span>${esc(F.nRods(lines))}</span></p></header>`
        + `<div class="sp-prep" role="status" data-sp-prep="${token}"><span class="sp-prep-t">${esc(F.preparing(lines))}</span><span class="sp-prep-bar" aria-hidden="true"></span>`
        + `<p class="sp-prep-note">${esc(F.preparingNote)}</p></div>`
        + `<div class="sp-skel" aria-hidden="true">${'<span></span>'.repeat(6)}</div></section></div></div>`;
}

let preparing = 0;

/** The zoom of the fan over "Ancestors of" (spec 169 §5), the shown page's; its sector's open menu. */
let ancFanZoom: FanZoom | null = null;
let ancFanMenu: FanContextMenu | null = null;
let ancFanIgnoreTapUntil = 0;

function closeAncFanMenu(): void {
    ancFanMenu?.close();
    ancFanMenu = null;
}

export const familyPagesMethods = uiModule({
    /**
     * The pages' window (§2.4): always over the whole tree, at the page a
     * selection points to (a line, its person's line, else the introduction).
     */
    openFamilyPages(spec: BookSelectionSpec = TREE_SPEC): void {
        bindHistory(this);
        this.openPersonPageSet(treeRef(selectionTreeTarget(spec)));
    },

    /** The whole tree's window at its introduction (the tree overview's "Tree pages", For the family, the bottom sheet). */
    openTreePages(): void {
        bindHistory(this);
        this.closeMobileMenu?.();
        this.openPersonPageSet(treeRef(''));
    },

    /** The dialog's "Open in window": its own selection, not the whole tree (§2.4). */
    openFamilyPagesExact(spec: BookSelectionSpec): void {
        bindHistory(this);
        const set = windowPageSet(spec);
        this.openPersonPageSet(refOf(spec, set, set.introSlug));
    },

    /** The page of a lineage (the tree overview, the person card's lineage row, the person page): in the whole tree's window. */
    openRodPage(rodId: RodId): void {
        bindHistory(this);
        this.openPersonPageSet(rodPageRef(rodId));
    },

    /** The whole tree's window at the line of a person (Actions → For the family, the bottom sheet). */
    openTreePagesForPerson(personId: PersonId): void {
        bindHistory(this);
        this.openPersonPageSet(treeRef(personTreeTarget(personId)));
    },

    /**
     * A tile of the window's houses' gallery (spec 145 T29 §8): the app's viewer over the gallery's pictures
     * (‹ ›, arrows, swipe), the house's name and source, and "House page ›" to its page in this window.
     */
    zoomFamilyPagesGallery(ref: SetRef, index: number): void {
        const set = windowPageSet(ref.spec);
        const items = galleryOutputModel(set).towns.flatMap(t => t.items);
        if (!items.length) return;
        const P = strings.personPage;
        const G = strings.houses.gallery;
        openViewerList({
            count: items.length,
            index,
            show: (i, slots) => {
                const it = items[i];
                if (!it) return;
                if (!slots.redraw) slots.image(it.src);
                slots.pos(P.gal.counter(i + 1, items.length));
                slots.note(null);
                const panel = slots.panel;
                panel.setAttribute('aria-labelledby', 'hg-v-title');
                const head = document.createElement('div');
                head.className = 'mv-head';
                const title = document.createElement('h2');
                title.className = 'mv-title';
                title.id = 'hg-v-title';
                title.textContent = it.title;
                head.appendChild(title);
                const body = document.createElement('div');
                body.className = 'mv-body';
                if (it.name) {
                    const n = document.createElement('p');
                    n.className = 'hg-by hg-by-name';
                    n.textContent = G.quoted(it.name);
                    body.appendChild(n);
                }
                const credit = housePortraitCredit(it.source, getCurrentLanguage());
                const url = housePortraitSourceUrl(it.source);
                if (credit || url) {
                    const by = document.createElement('p');
                    by.className = 'hg-by';
                    by.textContent = credit;
                    if (url) {
                        if (credit) by.append(' · ');
                        const a = document.createElement('a');
                        a.href = url;
                        a.target = '_blank';
                        a.rel = 'noopener noreferrer';
                        a.textContent = `${strings.houses.portrait.source(pictureHost(url))} ↗`;
                        by.appendChild(a);
                    }
                    body.appendChild(by);
                }
                const gap = document.createElement('div');
                gap.className = 'mv-gap';
                panel.append(head, body, gap);
                const slug = set.houseSlug?.get(it.id);
                const page = slug ? set.bySlug.get(slug) : undefined;
                if (page) {
                    const foot = document.createElement('div');
                    foot.className = 'mv-foot';
                    const actions = document.createElement('div');
                    actions.className = 'mv-actions';
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'mv-act';
                    btn.dataset.action = 'house-page';
                    btn.textContent = strings.houses.page.open;
                    btn.addEventListener('click', () => {
                        closeImageViewer();
                        this.openFamilyPagesTarget(ref, pageSetAppTarget(page));
                    });
                    actions.appendChild(btn);
                    foot.appendChild(actions);
                    panel.appendChild(foot);
                }
            },
        });
    },

    /** A `data-sp-open` link of the window. */
    openFamilyPagesTarget(current: SetRef | null, target: string): void {
        bindHistory(this);
        const to = resolveSetTarget(current, target);
        if (!to) return;
        if ('person' in to) {
            if (DataManager.getPerson(to.person)) this.navigatePersonPage(to.person);
            return;
        }
        this.openPersonPageSet(to.set);
    },

    /**
     * Draw a set's page in the window's body and header (the person page's
     * window calls this for a set entry); `scrollTop`: where its body stands
     * once drawn (the page's images may come a moment later).
     */
    renderFamilyPagesEntry(overlay: HTMLElement, ref: SetRef, scrollTop?: number, privacy?: PrivacyMode): void {
        ensureAppCss();
        bindHistory(this);
        // The window's protection of the living (spec 151 §5): its pages, their cache and the print follow it.
        if (privacy) setWindowPagesPrivacy(privacy);
        const scroller = overlay.querySelector('.pp-body') as HTMLElement;
        const head = (title: string, kicker: string): void => {
            const h2 = overlay.querySelector('#pp-title') as HTMLElement;
            h2.textContent = title;
            // Two lines at most in the header (index.html .pp-titles h2): the whole title on hover.
            h2.title = title;
            (overlay.querySelector('.pp-sub') as HTMLElement).textContent = kicker;
            (overlay.querySelector('.pp-mname') as HTMLElement).textContent = title;
            (overlay.querySelector('.pp-myears') as HTMLElement).textContent = '';
        };
        if (ref.pending !== undefined) {
            const ready = cachedPageSet(ref.spec);
            if (!ready) {
                // A large tree (§3.3): the window first, the set after the next frame, then the page asked for.
                head(ref.title, strings.familyPages.kTree);
                this.syncWindowPrivacy(0);
                const token = String(++preparing);
                scroller.innerHTML = preparingHtml(getCurrentLanguage(), token);
                requestAnimationFrame(() => setTimeout(() => {
                    windowPageSet(ref.spec);
                    // Still this window's page (not closed, not left by "‹ Back" meanwhile).
                    if (!scroller.isConnected || !scroller.querySelector(`.sp-prep[data-sp-prep="${token}"]`)) return;
                    this.renderFamilyPagesEntry(overlay, ref);
                    scroller.scrollTop = 0;
                }, 0));
                return;
            }
            const to = treeTargetRef(ready, ref.pending);
            ref.slug = to.slug;
            ref.privacy = ready.options.privacy;
            ref.title = to.title;
            if (to.anchor) ref.anchor = to.anchor;
            delete ref.pending;
        }
        const set = windowPageSet(ref.spec);
        this.syncWindowPrivacy(windowSetLiving(set));
        // Taken under another mode (the window's choice changed since, or "‹ Back" to such a page): the same page here.
        if (ref.privacy && ref.privacy !== set.options.privacy) {
            ref.slug = slugIn(cache.get(windowSetCacheKey(ref.spec, ref.privacy)) ?? null, set, ref.slug);
        }
        ref.privacy = set.options.privacy;
        let slug = ref.slug;
        let html = renderPage(set, slug);
        if (!html) { slug = set.introSlug; html = renderPage(set, slug); }
        const page = set.bySlug.get(slug);
        head(page?.title ?? strings.familyPages.winTitle, page ? kickerOf(page) : '');
        // The page's pooled images are read first (it takes them whole); meanwhile the window stays as it is.
        const token = ++drawing;
        const body = withFamilyPageImages(`<div class="sp-appset" lang="${esc(set.options.lang)}">${renderPageBar(set, slug)}`
            + `<div class="sp-app"><div class="sp-results" aria-live="polite" hidden></div>${html}</div></div>`, () => {
            if (token === drawing && scroller.isConnected) this.renderFamilyPagesEntry(overlay, ref, scrollTop);
        });
        if (body === null) return;
        scroller.innerHTML = body;
        if (scrollTop !== undefined) scroller.scrollTop = scrollTop;
        wireWindowBar(scroller, set);
        if (page?.kind === 'house' && page.id) this.windowHouseResearch(overlay, ref, set, page.slug, page.id as HouseId);
        const root = scroller.querySelector<HTMLElement>('.sp-appset');
        if (root) { wireRodPicker(root); wireTreePages(root); wireRodTimelines(root); wirePlacesMaps(root, fitMapLabels); }
        this.watchPagesAncestorsFan(scroller, ref, set, slug);
        const anchor = ref.anchor;
        if (anchor) {
            // Once: the block of a small line on "Other families" (the window's own scroll afterwards).
            delete ref.anchor;
            requestAnimationFrame(() => scroller.querySelector<HTMLElement>(`#${CSS.escape(anchor)}`)?.scrollIntoView({ block: 'start' }));
        }
    },

    /**
     * The fan over "Ancestors of" (spec 169 §5): the person page's fan zoom
     * (watchPersonPageFan) — the wheel with Ctrl/⌘, else the hint; one finger
     * scrolls the page until the fan is zoomed in; drawn again for each scale —
     * and a click, tap, long press or right click on an ancestor with a page
     * in the set opens their menu, its item their page.
     */
    watchPagesAncestorsFan(scroller: HTMLElement, ref: SetRef, set: PageSet, slug: string): void {
        ancFanZoom?.destroy();
        ancFanZoom = null;
        closeAncFanMenu();
        const surface = scroller.querySelector<HTMLElement>('.sp-anc-fan .pp-anc-fan[data-fan-zoom]');
        const fan = surface ? pageSetAncestorsFan(set, slug) : null;
        if (!surface || !fan) return;
        const hint = surface.querySelector<HTMLElement>('[data-fan-zoom-hint]');
        if (hint?.dataset.mac && fanZoomModifier() === '⌘') hint.textContent = hint.dataset.mac;
        const reserveEl = surface.querySelector<HTMLElement>('[data-fan-zoom-reserve]');
        const menu = (target: Element | null, point: { x: number; y: number }, style: 'sheet' | 'context', client?: { x: number; y: number }): void => {
            const sector = target?.closest?.<SVGElement>('[data-fan-person]');
            const pid = sector?.dataset.fanPerson as PersonId | undefined;
            if (!sector || !pid || sector.dataset.fanKind !== 'anc') return;
            const to = pageSetAncestorsFanTarget(set, slug, pid);
            const person = fan.model.data.persons[pid];
            if (!to || !person) return;
            closeAncFanMenu();
            const S = strings.fan;
            const hidden = !!fan.protect?.(person);
            const num = Number(sector.dataset.fanAhnentafel) || null;
            const rel = findRelationship(fan.model.data, fan.model.focus.id, pid)?.term[getCurrentLanguage()] ?? '';
            const title = hidden ? S.living : shownNameFull(person);
            const sub = [rel, hidden ? '' : fanYears(person), num ? S.number(num) : ''].filter(Boolean).join(' · ');
            const go = (): void => this.openFamilyPagesTarget(ref, to);
            if (style === 'sheet') {
                this.presentMenuSheet(title, [
                    { rows: [{ label: S.personPage, run: go, id: 'fan-menu-page' }] },
                    { divider: true, rows: [{ label: S.menuCancel, run: () => { /* closes */ }, id: 'fan-menu-cancel' }] },
                ], { subtitle: sub, overlayClass: 'fan-menu-sheet' });
                return;
            }
            const r = surface.getBoundingClientRect();
            ancFanMenu = openFanContextMenu({ title, sub, items: [{ id: 'page', label: S.personPage }] }, client ?? { x: r.left + point.x, y: r.top + point.y }, {
                esc,
                run: () => { closeAncFanMenu(); go(); },
                dismiss: (refocus, outside) => {
                    if (outside && surface.contains(outside)) ancFanIgnoreTapUntil = performance.now() + 700;
                    closeAncFanMenu();
                    if (refocus) (sector.closest<SVGElement>('[tabindex]') ?? surface).focus({ preventScroll: true });
                },
            });
        };
        const zoom = new FanZoom({
            surface, mode: 'page', bounds: fan.model.bounds, controls: surface,
            namePpu: fanNameZoomPpu(fan.model.sectors, fanScreenSizes(isMobile()).min),
            reserve: reserveEl ? { el: reserveEl, floor: Number(reserveEl.dataset.fanZoomReserve) || 0 } : null,
            onTap: (target, point) => {
                if (performance.now() < ancFanIgnoreTapUntil) return;
                menu(target, point, coarsePointer() || isMobile() ? 'sheet' : 'context');
            },
            onLongPress: (target, point) => menu(target, point, 'sheet'),
            onContextMenu: (target, point, e) => menu(target, point, 'context', { x: e.clientX, y: e.clientY }),
            onHint: (visible) => { if (hint) hint.hidden = !visible; },
            onViewChange: () => redraw(),
        });
        ancFanZoom = zoom;
        const redraw = (): void => {
            if (ancFanZoom !== zoom) return;
            if (!surface.isConnected) { zoom.destroy(); ancFanZoom = null; closeAncFanMenu(); return; }
            const svg = surface.querySelector('svg.fan-svg');
            const { W, H } = zoom.size();
            if (!svg || !W || !H) return;
            const vb = zoom.viewBox();
            const tpl = document.createElement('template');
            tpl.innerHTML = pageSetAncestorsFanSvg(set, slug, { ppu: vb.ppu, viewport: vb, phone: isMobile() });
            const next = tpl.content.firstElementChild;
            if (next) svg.replaceWith(next);
            zoom.applyNow();
        };
        redraw();
    },

    /**
     * A house page of the window (spec 145 T6): the research's result of the
     * house read once over the bridge (`house`); when it comes, the page is
     * drawn again if it is still shown. No bridge or a failed read: the page of
     * the tree alone, no error.
     */
    windowHouseResearch(overlay: HTMLElement, ref: SetRef, set: PageSet, slug: string, id: HouseId): void {
        const b = this.houseResearchBridge();
        const key = b ? `${DataManager.getCurrentTreeId() ?? ''}|${b.base}` : '';
        if (winHouses.key !== key) { winHouses.key = key; winHouses.research.clear(); winHouses.asked.clear(); }
        if (!b || winHouses.asked.has(id)) return;
        const house = protectedHouseIndex(set.protectedTree).houses.find(h => h.id === id);
        if (!house) return;
        winHouses.asked.add(id);
        void loadBookHouseResearch(b.base, [house]).then(got => {
            const res = got.research.get(id);
            if (!res || winHouses.key !== key) return;
            winHouses.research.set(id, res);
            forgetRenderedPage(set, slug);
            const scroller = overlay.querySelector<HTMLElement>('.pp-body');
            if (scroller?.isConnected && scroller.querySelector(`.hp[data-house="${CSS.escape(id)}"]`)) {
                this.renderFamilyPagesEntry(overlay, ref, scroller.scrollTop);
            }
        });
    },

    /** The open window's mode for its pages (spec 151 §5): the sets and the slugs its links take follow it. */
    setWindowPagesMode(mode: PrivacyMode): void {
        setWindowPagesPrivacy(mode);
    },

    /** The protection a new window's pages start with (spec 151 §5, B3): the tree's book and pages, else Settings. */
    windowPagesPrivacyPreset(): { mode: PrivacyMode; origin: 'tree' | 'settings' } {
        let storage: Storage | null = null;
        try { storage = window.localStorage; } catch { /* no storage: the Settings' default */ }
        return windowPagesPrivacyPreset(storage, DataManager.getCurrentTreeId());
    },

    /** "Save as file": the dialog with the pages output and this set's selection. */
    familyPagesWindowSave(ref: SetRef): void {
        this.openBookDialog({ kind: 'menu' }, undefined, { output: 'pages', selection: ref.spec });
    },

    /** "Family book": the book's window with the same selection. */
    familyPagesWindowBook(ref: SetRef): void {
        // Chosen people are for pages only (1102 §3.1): the book takes the whole tree.
        this.openFamilyBookFor(ref.spec.kind === 'persons' ? TREE_SPEC : ref.spec);
    },
});
