/**
 * "Give a family tree" (spec 093 §5, §8): the gift package — one ZIP for a
 * person (or a couple) with one folder inside: the cover page ("Start here"),
 * the app with the tree, the family pages, the family book, the ancestor fan
 * (SVG and PNG) and a GEDCOM, each part optional but the cover.
 *
 * The living are protected ONCE (D4, giftProtectedData) and every output gets
 * those very data with no protection of its own: the app as it is, the pages
 * and the book under 'full', the fan and the GEDCOM without any. The package
 * is made a step at a time (§8: the cut and the protection, the app, the
 * pages, the book, the fan, the GEDCOM, the ZIP), each part written into the
 * archive as soon as it is done (deflated where it pays), with a pause
 * between steps and inside the pages and the book so the window stays
 * responsive; an AbortSignal stops it anywhere (an AbortError, nothing made).
 *
 * The app, the PNG and the cover page come from the caller (`GiftPackageEnv`):
 * the app exists only in the built page, a PNG needs a canvas, the cover page
 * is its own module. Without a DOM the rest runs as it is (tests).
 *
 * Many recipients (D3, §8 "Hromadně"): buildGiftBatch makes the packages one
 * after another — each one's data and Blobs let go before the next — and
 * writes each finished ZIP into one outer ZIP (stored: already compressed),
 * or hands it to `onPersonZip` (a folder chosen by the person). One person's
 * failure (out of memory among them) is noted and the next one follows.
 */

import { dropItemLists, peopleListsOf } from './list-kinds.js';
import type { EmbeddedReliability, GiftAlertsEnvelope, HouseId, Partnership, PartnershipId, Person, PersonId, Source, SourceExcerpt, StromData } from './types.js';
import { applyGiftResearchImages, giftHeldSources } from './gift-research.js';
import { missingImageKeys } from './output-research-images.js';
import { giftAppResearch, giftProtectedHouseResearch, type GiftResearchEnvelope } from './gift-house-research.js';
import type { HouseMapShots } from './house-map-shot.js';
import { houseResultDone, type HouseResearch } from './house-bridge.js';
import type { LineageIndex } from './lineage.js';
import {
    defaultGiftFan, giftCutData, giftCutIds, giftIslandsIn, giftLivingShown, giftProtectedData, giftProtectedLivingIds, giftShieldedLivingIds, giftShortensLiving, giftSourcesTakenIds, giftTreeCut, giftUnionsSourcesTakenIds,
    type GiftCardLook, type GiftCards, type GiftFan, type GiftLang, type GiftLetter, type GiftParts, type GiftSettings,
} from './gift-tree.js';
import { getStringsForLang, joinAnd, getCurrentLanguage, setLanguage } from './strings.js';
import { giftAlertRelations } from './gift-alerts.js';
import { cutOutside, withoutReliability } from './privacy.js';
import { FACT_MARK_KEYS, markShielded, reliabilityCounts, reliabilityOptionsOf, type MarkStep, type OutputMarkOptions } from './reliability.js';
import { treeHasAnySource } from './evidence-level.js';
import { buildGiftCover, giftMessage } from './gift-cover.js';
import { giftResearchTrace, type ShownJoin } from './gift-research-trace.js';
import { shownName } from './person-name.js';
import { unicodeFileName } from './filenames.js';
import { ZipBlobSink, ZipWriter, type ZipAdded } from './zip.js';
import type { Spool } from './spool.js';
import type { PersonPageContext } from './person-page.js';
import { buildPageSet, pageSetPath, type PageSetOptions } from './family-pages.js';
import { buildPageSetFilesAsync, pageSetRenderedPages } from './family-pages-html.js';
import { galleryOutputModel } from './houses-gallery.js';
import { buildFamilyBookAsync, defaultBookOptions, type BookOptions } from './book.js';
import { bookHouseDefaults, defaultBookParts, type BookParts } from './book-options.js';
import { defaultPagesChoices, type PagesChoices } from './book-memory.js';
import {
    buildFanModel, buildFanPosterSvg, fanDefaultColorMode, fanPosterGeometry, FAN_SVG_TEXT_FLOOR_PX, FAN_MAX_DESC_GENERATIONS, fanKnownGenerations, FAN_MIN_DESC_GENERATIONS, FAN_MIN_GENERATIONS,
    type FanModel, type FanShape,
} from './fan-chart.js';
import type { FanPortrait } from './fan-chart.js';
import { FAN_LOOK_DEFAULT, type FanLook } from './fan-look.js';
import { fanStyleFont, type FanColorMode, type FanStyle } from './fan-colors.js';
import { fanMeasureFor } from './fan-labels.js';
import { escapeXml, type PosterFooterMeta } from './export-image.js';
import { exportToGedcom } from './ged-exporter.js';
import { exportGedcomBlobWithImages } from './ged-export-images.js';
import { hasPoolRefs } from './image-expand.js';
import { imageFileBytes, textBlobWithImages, treeWithPoolStandIns } from './image-standin.js';
import { jsonBytesWithoutImages, treeImageChars } from './memory-limit.js';
import { forEachImagePlace } from './image-intern.js';

// ==================== Steps, progress, errors ====================

/** The steps of making a package (§8), in their order. */
export const GIFT_STEPS = ['cut', 'app', 'pages', 'book', 'fan', 'gedcom', 'zip'] as const;
export type GiftStep = typeof GIFT_STEPS[number];

/** The parts the package can leave out (the cover page is always in). */
export type GiftPartKey = keyof GiftParts;

/** The steps a package with these parts goes through: the parts left out are not among them. */
export function giftStepsFor(parts: GiftParts): GiftStep[] {
    return GIFT_STEPS.filter(s => s === 'cut' || s === 'zip' || parts[s]);
}

/**
 * Where the making is: the step (1-based of the steps it has), inside the
 * pages and the book `done` of `total`, and once a step is done the bytes it
 * added to the archive (`size`).
 */
export interface GiftProgress {
    step: GiftStep;
    stepIndex: number;
    stepCount: number;
    done?: number;
    total?: number;
    size?: number;
}

/** The browser ran out of memory while making `part` (a RangeError or a failed allocation). */
export class GiftOutOfMemory extends Error {
    readonly part: GiftStep;
    constructor(part: GiftStep, cause?: unknown) {
        super(`Out of memory: ${part}`);
        this.name = 'GiftOutOfMemory';
        this.part = part;
        if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
    }
}

/** Whether an error says the memory ran out (a RangeError: an array or a string too large, an allocation that failed). */
export function isOutOfMemory(e: unknown): boolean {
    if (e instanceof GiftOutOfMemory || e instanceof RangeError) return true;
    const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
    return /out of memory|allocation failed|invalid (string|array|typed array) length/i.test(msg);
}

/** The error a cancelled making ends with. */
export function giftAbortError(): Error {
    return typeof DOMException === 'function'
        ? new DOMException('The making of the package was cancelled.', 'AbortError')
        : Object.assign(new Error('The making of the package was cancelled.'), { name: 'AbortError' });
}

export function isAbortError(e: unknown): boolean {
    return !!e && typeof e === 'object' && (e as { name?: unknown }).name === 'AbortError';
}

function checkAbort(signal: AbortSignal | undefined): void {
    if (signal?.aborted) throw giftAbortError();
}

// ==================== Names ====================

/** The recipients' names as the package writes them (people not in the data left out). */
export function giftRecipientNames(data: StromData, recipients: readonly PersonId[]): string[] {
    return recipients.map(id => data.persons[id]).filter((p): p is Person => !!p).map(p => shownName(p) || '?');
}

/** "Daniel Berg", a couple "Eva Berg a Jonas Holm" (the letter's language). */
export function giftNamesLabel(lang: GiftLang, names: readonly string[]): string {
    return joinAnd(lang, [...names]);
}

/**
 * The name of a gift's tree (1220), in the letter's language: "Rodokmen – Daniel Berg", a couple or more
 * as the cover page names them ("… a …"); the gift's app opens with it and the recipient's app keeps the
 * tree under it once loaded. Empty without a name.
 */
export function giftTreeName(lang: GiftLang, names: readonly string[]): string {
    const label = giftNamesLabel(lang, names);
    return label ? getStringsForLang(lang).giftTree.treeName(label) : '';
}

/** The files of one package (§5), in the letter's language; paths below the folder. */
export interface GiftFileNames {
    /** The archive: "Rodokmen – Daniel Berg – 2026.zip", or the name typed in the guide. */
    zip: string;
    /** The one folder inside it: "Rodokmen – Daniel Berg". */
    folder: string;
    start: string;
    app: string;
    /** The family pages' folder (its index.html opens them). */
    pages: string;
    book: string;
    /**
     * The fans' stems (".svg" / ".png" follow): one per recipient and variant
     * (K5.6), a couple's with each one's name, several styles each with its
     * style's name; `style` null for the fan as in the app.
     */
    fans: { personId: PersonId; style: FanStyle | null; stem: string }[];
    gedcom: string;
}

/** The fan's variants (K5.6): each chosen style, or one as in the app (null). */
export function giftFanVariants(fan: GiftFan): (FanStyle | null)[] {
    if (fan.asTree) return [null];
    return fan.styles.length ? [...fan.styles] : [...defaultGiftFan().styles];
}

/** A fan style's name in a language ("Antique"): the fan view's own. */
export function giftFanStyleName(lang: GiftLang, style: FanStyle): string {
    const S = getStringsForLang(lang).fan;
    return style === 'color' ? S.styleColor : style === 'pastel' ? S.stylePastel : style === 'antique' ? S.styleAntique : S.styleMono;
}

/** The names of a package's files (§5); `fileName` the guide's own name for the archive (".zip" kept); `fan` its variants (K5.6). */
export function giftFileNames(
    lang: GiftLang, people: readonly { id: PersonId; name: string }[], year: number, fileName?: string, fan: GiftFan = defaultGiftFan(),
): GiftFileNames {
    const F = getStringsForLang(lang).giftTree.files;
    const label = giftNamesLabel(lang, people.map(p => p.name));
    const stem = (fileName ?? '').trim().replace(/\.zip$/i, '');
    const zip = `${unicodeFileName(stem || F.zip(label, year).replace(/\.zip$/, ''), 'family-tree')}.zip`;
    const variants = giftFanVariants(fan);
    const fans = people.flatMap(p => {
        const base = people.length > 1 ? F.fanOf(p.name) : F.fan;
        return variants.map(style => ({
            personId: p.id, style,
            stem: unicodeFileName(style && variants.length > 1 ? `${base} – ${giftFanStyleName(lang, style)}` : base, people.length > 1 ? F.fan : 'fan'),
        }));
    });
    return {
        zip,
        folder: unicodeFileName(F.folder(label), 'family-tree'),
        start: unicodeFileName(F.start, 'index.html'),
        app: unicodeFileName(F.app, 'app.html'),
        pages: unicodeFileName(F.pages, 'pages'),
        book: unicodeFileName(F.book, 'book.html'),
        fans,
        gedcom: `${unicodeFileName(F.gedcomFolder, 'gedcom')}/${unicodeFileName(F.gedcom, 'tree.ged')}`,
    };
}

/** The archive of many packages (D3): "Rodokmeny 2026.zip". */
export function giftBatchFileName(lang: GiftLang, year: number): string {
    return unicodeFileName(getStringsForLang(lang).giftTree.files.batch(year), 'family-trees.zip');
}

/** The message with the salutation in place of every language's placeholder (§6). */
export { giftMessage };

// ==================== The cover page ====================

/** One file the cover page leads to: its part, its path below the folder and its size unpacked. */
export interface GiftCoverFile {
    part: GiftPartKey;
    path: string;
    bytes: number;
    /** A fan's file: two-way, with the recipient's descendants in it too (the cover says so). */
    descendants?: boolean;
}

/** What the cover page knows besides the protected data. */
export interface GiftCoverInfo {
    lang: GiftLang;
    recipients: PersonId[];
    names: string[];
    /** The parts in the package (the ones left out false). */
    parts: GiftParts;
    /** The files of the parts, in the order of the steps. */
    files: GiftCoverFile[];
    letter: GiftLetter;
    treeName: string;
    /** People in the package. */
    persons: number;
    photos: boolean;
    folder: string;
    now: Date;
    /** Whether the protection shortens some details of the living (the footer says so). */
    shortened?: boolean;
    /** People outside the tree the app and the GEDCOM carry for the research (spec 163 K2.2: the footer says where they are). */
    outsideTree?: number;
    /** The embedded @font-face rules (the pages'). */
    fontCss?: string;
    /**
     * The marks the package's facts have (spec 167 §4, "Fact reliability" on), worked out over its protected data:
     * the cover page's "What the marks mean" explains them; none or empty: no such section.
     */
    marks?: MarkStep[];
    /** The highlighted people's relation to the recipient (spec 189 V3): the section "Worth a look". */
    alertRelations?: { person: PersonId; text: string }[];
    /** The highlighted people's pages in the package (path from the folder): their names link there. */
    alertPages?: ReadonlyMap<PersonId, string>;
    /** The houses' gallery in the family pages (1220): its page (path from the folder) and the houses it shows. */
    gallery?: { path: string; count: number };
}

/** The cover page ("Start here.html") from the very data every part got. */
export type GiftCoverBuilder = (data: StromData, info: GiftCoverInfo) => string | Promise<string>;


// ==================== One package ====================

/** The fan's own choices: the look, the colours, the shape, the depth, the portraits (browser). */
export interface GiftFanOptions {
    look?: FanLook;
    colorMode?: FanColorMode;
    /** The shape; default giftFanShape (two-way with descendants in the cut, else a half circle). */
    shape?: FanShape;
    /** Ancestor rings; default: as deep as the recipient's ancestors go (at least 3). */
    generations?: number;
    /** Descendant rings of the two-way shape; default: as deep as the descendants in the cut go (1–5). */
    descGenerations?: number;
    portrait?: (person: Person) => FanPortrait | null;
}

/** What the making needs from the window (all optional where tests can do without). */
export interface GiftPackageEnv {
    /** The app with these data embedded, as a Blob (AppExporter.buildFocusAppBlob); required for the app part. `cards` the detail its cards open with (K5.7). */
    app?: (data: StromData, opts: { treeName: string; senderName?: string; senderMessage?: string; cards: GiftCards; cardLook?: GiftCardLook; spool?: Spool | null; reliability?: EmbeddedReliability; giftAlerts?: GiftAlertsEnvelope; giftResearch?: GiftResearchEnvelope; giftStart?: string }) => Promise<Blob>;
    /** An SVG (as a Blob, its images whole) drawn to a PNG (svgBlobToPngBlob); none or null: the fan only as SVG. */
    png?: (svg: Blob, widthPx: number, heightPx: number) => Promise<Blob | null>;
    /** The cover page; default: buildGiftCover. */
    cover?: GiftCoverBuilder;
    /** The embedded @font-face rules of the pages, the book and the fan. */
    fonts?: { pages?: string; book?: string; fan?: string };
    /**
     * The book's remembered choices (loadBookMemory → bookOptionsFromMemory); selection, privacy and language are the package's.
     * A part left out of `parts` takes the package's default: the Houses chapter and the index of houses on when the
     * research has done the history of a house of the package (bookHouseDefaults, as the book's dialog, spec 030 K7.3).
     */
    book?: Partial<Omit<BookOptions, 'parts'>> & { parts?: Partial<BookParts> };
    /** The look of the book's ancestor fan page (spec 169 D3: the style and Kekulé numbers Settings keep); default colour, no numbers. */
    bookFanLook?: { style: FanStyle; kekule: boolean };
    /** The pages' remembered choices (pagesChoicesFromMemory). */
    pages?: PagesChoices;
    fan?: GiftFanOptions;
    /**
     * The data with every image whole (tests: the package as the expanded tree makes it). Default: the
     * pooled images are never expanded together (1127) — the app gets the references (its file reads them
     * as it is written), the GEDCOM too, the pages, the book, the fan and the cover page are built with
     * stand-ins (image-standin.ts) and each file gets its images put in a few at a time.
     */
    expand?: (data: StromData) => Promise<StromData>;
    /** The pause between steps and pieces of work; default a macrotask (setTimeout 0). */
    pause?: () => Promise<void>;
    /** A fact's main citation ★ on the pages' person pages, where the tree keeps one (citationMainShown, spec 166 B-N5); default none. */
    citationMain?: boolean;
    /** Today (who is living, dates on the outputs); default the clock. */
    now?: Date;
    /**
     * The cuts of the map of the package's houses (spec 145 T10), made from the protected data for the pages' house
     * pages (with the layer switch) and the book's Houses chapter (today's map); none: their locations in words.
     */
    houseShots?: (data: StromData, research: ReadonlyMap<HouseId, HouseResearch> | null) => Promise<ReadonlyMap<HouseId, HouseMapShots>>;
    /**
     * The research's results of the package's houses (spec 145 T6: the look of the house, the pictures), read for
     * the protected data's houses, as a saved house page has them (prod 3.33.0 N6); none: the tree's alone.
     */
    houseResearch?: (data: StromData) => Promise<ReadonlyMap<HouseId, HouseResearch> | null>;
    /** Web photos in outputs (spec 145 T8, Settings › Data): false leaves the research's web pictures out. */
    webPhotos?: boolean;
    /**
     * The pictures the research took over and keeps of the package's houses (spec 145 T14 §8), read from the bridge
     * (at most 800 px) for the research's results read: sha → data URL. Only with the photos and `webPhotos`.
     */
    houseStoredPictures?: (research: ReadonlyMap<HouseId, HouseResearch>) => Promise<ReadonlyMap<string, string>>;
    /** Embed in file (Settings › Data): each page's and the book's web pictures put in (webPictureEmbedder). */
    embedWeb?: (html: string) => Promise<string>;
    /**
     * The research's history layer (personPageHistory, spec 166 O3): the history during a life on the pages'
     * person pages and in the book, the lines' timelines' history; none: without history.
     */
    history?: PersonPageContext['history'] | null;
    /**
     * The author's tree is a research's (spec 167 §4, reliabilityEnvelope): the facts' marks of every part read
     * the research's origin, as the app's file then does; default false.
     */
    researchTree?: boolean;
    /**
     * The research's images of the package's sources (1220): the ones the app keeps from it and, while it runs,
     * the rest loaded now (`tick` per image); by source id. None: the sources without them. The package's
     * protection chose `sources` already (giftHeldSources); an abort goes back to the making.
     */
    researchImages?: (sources: readonly Source[], signal: AbortSignal | undefined, tick: (done: number, total: number) => void) => Promise<Record<string, SourceExcerpt[]>>;
}

export interface GiftPackageInput {
    /** The whole tree (or its lineages): the cut is taken from it. */
    data: StromData | LineageIndex;
    settings: GiftSettings;
    /** Only a fallback (no recipient's name): the gift's tree is named after the recipient (giftTreeName, 1220). */
    treeName: string;
    signal?: AbortSignal;
    onProgress?: (p: GiftProgress) => void;
    env?: GiftPackageEnv;
    /**
     * The large files (the archive, the app, the book, the GEDCOM) written to
     * this spool's files rather than as Blobs in memory (a large tree, 1127,
     * spool.ts); the result's Blob is good while the spool is.
     */
    spool?: Spool | null;
    /** The versions the view of the tree shows as joined (spec 135, group C of 163): named in the GEDCOM's trace. */
    shownJoins?: readonly ShownJoin[];
}

/** One file of the finished package (paths below the folder). */
export interface GiftPackageFile {
    path: string;
    /** Unpacked. */
    bytes: number;
    /** In the archive. */
    zipBytes: number;
}

export interface GiftPackageResult {
    blob: Blob;
    fileName: string;
    folder: string;
    files: GiftPackageFile[];
    /** People in the package. */
    persons: number;
    /** The archive's size. */
    bytes: number;
    /** The research's images chosen for it that could not be loaded ("source|mark", missingImageKeys). */
    missingImages: string[];
}

const defaultPause = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

/**
 * The people whose facts the package never marks (spec 167 §4, 151): everyone whose sources its protection takes
 * (giftSourcesTakenIds: the living it protects, the living shown in full whose set keeps no sources, the deceased
 * when it keeps none of theirs); a couple with one neither. Null: nobody. The cut's and, with families outside the
 * tree (spec 163), the tree's cut's.
 */
function giftReliabilityHidden(
    source: StromData | LineageIndex, settings: GiftSettings, outside: boolean, year: number,
): ReadonlySet<string> | null {
    const cuts = outside ? [settings.cut, giftTreeCut(settings.cut)] : [settings.cut];
    const persons = new Set<PersonId>();
    for (const cut of cuts) for (const id of giftSourcesTakenIds(source, cut, settings.privacy, year)) persons.add(id);
    // A couple whose sources went though neither partner's did (the deceased's sources off): the couple itself.
    const hidden = new Set<string>(persons);
    for (const cut of cuts) for (const id of giftUnionsSourcesTakenIds(source, cut, settings.privacy, persons)) hidden.add(id);
    return hidden.size ? hidden : null;
}

/** The people and couples withoutReliability strips: a person or couple `hidden` names, or a couple with such a person. */
function strippedBy(hidden: ReadonlySet<string>): (h: Person | Partnership) => boolean {
    return (h) => markShielded(h, hidden);
}

/**
 * How the package's facts are marked (spec 167 §1): over its protected data, as its app's file reads them (no bridge).
 * The living it protects carry no mark (`shielded`): their data name them though the protection took their reliability.
 */
function giftMarkOptions(data: StromData, researchTree: boolean, hidden: ReadonlySet<string> | null): OutputMarkOptions {
    return { ...reliabilityOptionsOf(data, false, researchTree), treeHasSources: treeHasAnySource(data), ...(hidden ? { shielded: hidden } : {}) };
}

/** The envelope's list of the protected living the app's data name (EmbeddedReliability.shielded). */
function giftShieldedIn(data: StromData, hidden: ReadonlySet<string> | null): { shielded?: (PersonId | PartnershipId)[] } {
    const ids = hidden ? [...hidden].filter((id): id is PersonId | PartnershipId => !!data.persons[id as PersonId] || !!data.partnerships[id as PartnershipId]).sort() : [];
    return ids.length ? { shielded: ids } : {};
}

/** The shapes of mark the package's facts have (reliabilityCounts over its people), in the order of the marks' table. */
export function giftPackageMarks(data: StromData, opts: OutputMarkOptions): MarkStep[] {
    const ids = Object.values(data.persons).filter(p => !p.isPlaceholder).map(p => p.id);
    const have = new Set(reliabilityCounts(data, ids, 'all', opts).rows.map(r => r.key));
    return FACT_MARK_KEYS.filter(k => have.has(k)).map((k): MarkStep =>
        k === 'proven2' ? { step: 'proven', dots: 2 } : k === 'proven1' ? { step: 'proven', dots: 1 } : { step: k });
}

/** How many pages (or book chapters) are made between two pauses. */
const BATCH_PAGES = 8;

function dataOf(source: StromData | LineageIndex): StromData {
    return 'rodByPerson' in source ? source.data : source;
}

/** The fan's depth by default: as deep as the recipient's ancestors go, at least 3 rings. */
function fanGenerations(data: StromData, id: PersonId): number {
    return Math.max(FAN_MIN_GENERATIONS, fanKnownGenerations(data, id));
}

/** How deep the descendants of `id` reach in `data` (placeholders not counted); 0 without any. */
function descendantDepth(data: StromData, id: PersonId): number {
    let depth = 0;
    let level: PersonId[] = [id];
    const seen = new Set<PersonId>([id]);
    while (level.length) {
        const next: PersonId[] = [];
        for (const pid of level) {
            for (const ch of data.persons[pid]?.childIds ?? []) {
                const c = data.persons[ch];
                if (!c || c.isPlaceholder || seen.has(ch)) continue;
                seen.add(ch);
                next.push(ch);
            }
        }
        if (!next.length) break;
        depth++;
        level = next;
    }
    return depth;
}

/**
 * The fan's shape by default (K5.6): two-way when the recipient has
 * descendants in the package's data, as deep as they reach (1–5 rings), else
 * a half circle of ancestors. `descGenerations` is given either way (for a
 * two-way shape taken from the app).
 */
export function giftFanShape(data: StromData, id: PersonId): { shape: 'two' | 'half'; descGenerations: number } {
    const depth = descendantDepth(data, id);
    const descGenerations = Math.min(FAN_MAX_DESC_GENERATIONS, Math.max(FAN_MIN_DESC_GENERATIONS, depth));
    return { shape: depth > 0 ? 'two' : 'half', descGenerations };
}

/** The fan poster of one recipient: the SVG and its size; null without a fan (not in the data). */
export function giftFanPoster(...args: Parameters<typeof fanPosterNow>): ReturnType<typeof fanPosterNow> {
    // The fan and its legend speak the interface's language; the package lends them its own (as the book does).
    const [lang, ui] = [args[2], getCurrentLanguage()];
    if (ui === lang) return fanPosterNow(...args);
    setLanguage(lang);
    try { return fanPosterNow(...args); } finally { setLanguage(ui); }
}

function fanPosterNow(
    data: StromData, personId: PersonId, lang: GiftLang, opts: GiftFanOptions & { treeName?: string; dateLabel?: string; fontCss?: string } = {},
): { svg: string; widthPx: number; heightPx: number; model: FanModel } | null {
    const p = data.persons[personId];
    if (!p) return null;
    const generations = opts.generations ?? fanGenerations(data, personId);
    const auto = giftFanShape(data, personId);
    const model = buildFanModel(data, personId, {
        generations, shape: opts.shape ?? auto.shape, descGenerations: opts.descGenerations ?? auto.descGenerations,
    });
    if (!model) return null;
    const look = opts.look ?? FAN_LOOK_DEFAULT;
    // Nothing chosen: by family lines when the fan shows two or more, else by sex (as the person page).
    const colorMode = opts.colorMode ?? fanDefaultColorMode(model);
    const measure = fanMeasureFor(fanStyleFont(look.style));
    const meta: PosterFooterMeta = {
        ...(opts.treeName ? { treeName: opts.treeName } : {}),
        viewLabel: getStringsForLang(lang).poster.viewFan(shownName(p) || '?', model.generations),
        ...(opts.dateLabel ? { dateLabel: opts.dateLabel } : {}),
    };
    const svg = buildFanPosterSvg(model, {
        esc: escapeXml,
        editable: false,
        addParentLabel: '',
        colorMode,
        style: look.style,
        content: look.content,
        measure,
        mmPerPx: 0.26,
        // A file read by zooming in: every sector named, below the print minimum where needed (1129).
        textFloor: FAN_SVG_TEXT_FLOOR_PX,
        ...(look.portraits && opts.portrait ? { portrait: opts.portrait } : {}),
        ...(opts.fontCss ? { fontFaceCss: opts.fontCss } : {}),
    }, meta);
    const geom = fanPosterGeometry(model, meta, { colorMode, style: look.style, measure });
    return { svg, widthPx: geom.width, heightPx: geom.height, model };
}

/** The letter's date as the outputs print it ("24. 12. 2026"). */
function dateLabelOf(lang: GiftLang, d: Date): string {
    try { return d.toLocaleDateString(lang); } catch { return d.toISOString().slice(0, 10); }
}

/**
 * Make one package (§5, §8). Resolves with the ZIP as a Blob; rejects with
 * an AbortError once `signal` aborts (nothing kept), with GiftOutOfMemory
 * when the memory runs out (its part named), else with the error as it is.
 */
export async function buildGiftPackage(input: GiftPackageInput): Promise<GiftPackageResult> {
    const { settings, signal, env = {} } = input;
    const lang = settings.letter.lang;
    const parts = settings.parts;
    const now = env.now ?? new Date();
    const pause = env.pause ?? defaultPause;
    const steps = giftStepsFor(parts);
    const emit = input.onProgress ?? (() => { /* nobody listens */ });
    let current: GiftStep = 'cut';
    let index = 0;
    let stepStart = 0;

    const spool = input.spool ?? null;
    // With a spool the archive is a file of it (written as it goes, its headers rewritten), else Blobs in memory.
    const file = spool ? await spool.file() : null;
    const sink = file ? null : new ZipBlobSink();
    const writer = file ? new ZipWriter(file.write, now, { blobParts: true, seek: file }) : new ZipWriter(sink!.write, now, { blobParts: true });
    const files: GiftPackageFile[] = [];
    const cover: GiftCoverFile[] = [];

    const hold = async (): Promise<void> => {
        checkAbort(signal);
        await pause();
        checkAbort(signal);
    };
    const begin = (step: GiftStep): void => {
        current = step;
        index = steps.indexOf(step) + 1;
        stepStart = writer.bytes;
        emit({ step, stepIndex: index, stepCount: steps.length });
    };
    const tick = (done: number, total: number): void => emit({ step: current, stepIndex: index, stepCount: steps.length, done, total });
    const end = (): void => emit({ step: current, stepIndex: index, stepCount: steps.length, size: writer.bytes - stepStart });

    let folder = '';
    const put = async (path: string, data: Uint8Array | string | Blob, part?: GiftPartKey): Promise<ZipAdded> => {
        checkAbort(signal);
        // A text with stand-ins: a Blob with its images in place, read a few at a time (the book a file of the spool;
        // a page, the cover: small, in memory).
        const body = typeof data === 'string' && data.includes('STROMPOOL')
            ? await textBlobWithImages(data, '', part === 'book' ? spool : null)
            : data;
        checkAbort(signal);
        const added = await writer.addAsync(`${folder}/${path}`, body);
        // In the archive now: the spool's file of it is let go of.
        if (spool && body instanceof Blob) await spool.drop(body);
        files.push({ path, bytes: added.size, zipBytes: added.csize });
        if (part) cover.push({ part, path, bytes: added.size });
        return added;
    };

    try {
        // 1. The cut and the protection of the living, once for every part (D4).
        begin('cut');
        await hold();
        const whole = dataOf(input.data);
        // `withRefs`: the data with the pooled images' references (the app, the GEDCOM: their files read
        // them as they are written); `data`: with a stand-in for each (the other parts' builders).
        // The extended cut (spec 163 K2.1, K2.2): the app and the GEDCOM get the families outside the tree,
        // the pages, the book, the fan and the cover page the cut by blood (an unconfirmed join never looks certain there).
        const protect = (cut: GiftSettings['cut']): StromData => giftProtectedData(input.data, cut, settings.privacy, {
            photos: settings.photos, currentYear: now.getFullYear(), lang, ...(settings.houseLocations === false ? { houseLocations: false } : {}),
            ...(settings.privatePictures ? { privatePictures: true } : {}),
            ...(settings.alertLists ? { alertLists: settings.alertLists } : {}),
        });
        const outside = giftIslandsIn(input.data, settings.cut);
        let withRefs = protect(settings.cut);
        let treeRefs = outside > 0 ? protect(giftTreeCut(settings.cut)) : withRefs;
        // The source images only in the research (1220): put in with the photos and the choice, as the protection
        // left the sources; the package's sources never say an image is held in the research.
        const researchImages = settings.photos && settings.researchImages !== false && env.researchImages ? env.researchImages : null;
        const held = researchImages ? giftHeldSources(treeRefs === withRefs ? [withRefs] : [withRefs, treeRefs], null) : [];
        let excerpts: Record<string, SourceExcerpt[]> | null = null;
        if (researchImages && held.length) {
            try { excerpts = await researchImages(held, signal, tick); } catch (e) { if (isAbortError(e)) throw e; excerpts = null; }
            checkAbort(signal);
        }
        const missingImages = [...missingImageKeys(held, excerpts)];
        applyGiftResearchImages(withRefs, excerpts);
        if (treeRefs !== withRefs) applyGiftResearchImages(treeRefs, excerpts);
        if (env.expand) {
            const same = treeRefs === withRefs;
            withRefs = await env.expand(withRefs);
            treeRefs = same ? withRefs : await env.expand(treeRefs);
        }
        // Each fact's reliability (spec 167 §4): one choice for the whole package. On: the marks over the protected
        // data, a living person the package protects carrying none (they say nothing of them, spec 151); off: the
        // app's file without all a mark is read from (as Export › HTML), the pages and the book without marks.
        // The GEDCOM and the fan as they were.
        const reliability = settings.reliability !== false;
        const hidden = reliability ? giftReliabilityHidden(input.data, settings, outside > 0, now.getFullYear()) : null;
        const stripped = hidden ? strippedBy(hidden) : null;
        const plain = hasPoolRefs(treeRefs) ? await treeWithPoolStandIns(treeRefs) : treeRefs;
        const data = stripped ? withoutReliability(plain, stripped) : plain;
        // The app's data: the very data of the other parts where they are the same (D4).
        const appRefs = !parts.app ? withRefs
            : !reliability ? withoutReliability(withRefs)
                : withRefs === plain ? data
                    : stripped ? withoutReliability(withRefs, stripped) : withRefs;
        const researchTree = env.researchTree === true;
        const marks = reliability ? giftMarkOptions(data, researchTree, hidden) : null;
        checkAbort(signal);
        const recipients = settings.cut.recipients.filter(id => !!data.persons[id]);
        const people = recipients.map(id => ({ id, name: shownName(data.persons[id]) || shownName(whole.persons[id]) || '?' }));
        const fan = settings.fan ?? defaultGiftFan();
        const names = giftFileNames(lang, people, now.getFullYear(), settings.fileName, fan);
        folder = names.folder;
        // The gift's own tree name (1220): the recipient's, never the sender's tree's; the app's file carries it.
        const treeName = giftTreeName(lang, people.map(p => p.name)) || input.treeName;
        const persons = Object.values(data.persons).filter(p => !p.isPlaceholder).length;
        // The research's trace in the GEDCOM (K1.6): the hypotheses joining the families outside the tree.
        // A join to a person protected as living stays as a NOTE with their name as the file names them (K1.4 first).
        // Nor a living person of the tree outside the cut (unless the others are shown in full).
        const cutData = outside > 0 ? giftCutData(input.data, settings.cut) : null;
        const beyond = cutData && settings.privacy.others !== 'full' ? cutOutside(whole, cutData, now.getFullYear()) : undefined;
        const trace = cutData ? giftResearchTrace(withRefs, lang, input.shownJoins, cutData, beyond) : null;
        const dateLabel = dateLabelOf(lang, now);
        // The history during a life (spec 166 O3): never for a living person the package protects.
        const history = env.history ?? undefined;
        const shielded = history ? giftProtectedLivingIds(input.data, giftTreeCut(settings.cut), settings.privacy, now.getFullYear()) : null;
        const personHistory = (id: PersonId): PersonPageContext['history'] => (shielded?.has(id) ? undefined : history);
        // The relation of each highlighted person to the recipient (spec 189 V3): the app's panel and tour, the cover page.
        const relations = giftAlertRelations(appRefs, recipients, lang);
        // The person pages of the highlighted people (the cover page links them when the package has the pages).
        const alertPages = new Map<PersonId, string>();
        // The houses' gallery in the pages (1220): the cover page's card, when it shows a house picture.
        let gallery: GiftCoverInfo['gallery'];
        end();

        // The research's results of the houses (the look, the pictures; prod 3.33.0 N6), read before the app (1220: its
        // file carries them, gift-house-research.ts): the map's cuts of the pages and the book place by them too. The
        // app's data may have houses of the families outside the tree besides.
        const outputs = parts.app || parts.pages || parts.book;
        let houseResearch: ReadonlyMap<HouseId, HouseResearch> | null = null;
        if (outputs && env.houseResearch) {
            try { houseResearch = await env.houseResearch(parts.app ? appRefs : data); } catch (e) { if (isAbortError(e)) throw e; houseResearch = null; }
            checkAbort(signal);
        }
        // Without photos (spec 145 T8, "Without photos – smaller") no picture of a house or a town either: neither the
        // research's web pictures nor the cuts of the map (the locations in words, as the switch of the locations says).
        const webPhotos = settings.photos && env.webPhotos !== false;
        const embedWeb = webPhotos ? env.embedWeb : undefined;
        // The pictures the research took over and keeps (spec 145 T14 §8, D6): put in from the bridge with the photos
        // and the web pictures, whether these are embedded or not; none read: their captions with the links.
        let houseStored: ReadonlyMap<string, string> | null = null;
        if (outputs && webPhotos && houseResearch?.size && env.houseStoredPictures) {
            try { houseStored = await env.houseStoredPictures(houseResearch); } catch (e) { if (isAbortError(e)) throw e; houseStored = null; }
            checkAbort(signal);
        }

        // 2. The app with the tree, opening on the recipient with the sender's message.
        if (parts.app) {
            begin('app');
            await hold();
            if (!env.app) throw new Error('The gift package needs the app builder.');
            const message = giftMessage(settings.letter).trim();
            const signature = (settings.letter.signature ?? '').trim();
            let blob: Blob | null = await env.app(appRefs, {
                treeName,
                cards: settings.cards ?? 'detailed',
                // "Custom…" (1221 E551): only how the cards draw; the data are the protected ones above whatever they show.
                ...(settings.cards === 'custom' && settings.cardLook ? { cardLook: settings.cardLook } : {}),
                // The living it protects named in the file carry no mark there either (cards, bubbles, pages).
                ...(reliability ? { reliability: { researchTree, ...giftShieldedIn(appRefs, hidden) } } : {}),
                ...(spool ? { spool } : {}),
                ...(signature ? { senderName: signature } : {}),
                ...(message ? { senderMessage: message } : {}),
                ...(relations.length ? { giftAlerts: { relations } } : {}),
                // The start page is written beside the app (its name in the package's language).
                giftStart: names.start,
                ...((r) => Object.keys(r).length ? { giftResearch: r } : {})(giftAppResearch(appRefs, houseResearch, houseStored, {
                    now, settings, webPhotos, history: history?.payload ?? null, whole,
                    shielded: giftShieldedLivingIds(input.data, settings.cut, settings.privacy, now.getFullYear()),
                })),
            });
            await put(names.app, blob, 'app');
            blob = null;
            end();
        }

        // The pages and the book print the rows and the story from their own protected data, which know neither the ids
        // nor the links of the people they protect: the living of the sender's whole tree go here (1222).
        const pageResearch = houseResearch?.size && (parts.pages || parts.book) ? giftProtectedHouseResearch(houseResearch, {
            whole, shielded: giftShieldedLivingIds(input.data, giftTreeCut(settings.cut), settings.privacy, now.getFullYear()),
            now, ...(settings.houseStoriesLiving ? { houseStoriesLiving: true } : {}),
        }) : null;

        // The cuts of the map of the houses (spec 145 T10): pictures in the pages and the book, unless the package
        // leaves the locations out; none (offline, no consent to the map, an error): the locations in words.
        let houseShots: ReadonlyMap<HouseId, HouseMapShots> | null = null;
        if ((parts.pages || parts.book) && settings.houseLocations !== false && settings.photos && env.houseShots) {
            try { houseShots = await env.houseShots(data, houseResearch); } catch { houseShots = null; }
            checkAbort(signal);
        }

        // 3. The family pages: the whole cut as a set of files under its folder.
        if (parts.pages) {
            begin('pages');
            await hold();
            const choices = env.pages ?? defaultPagesChoices();
            const opts: PageSetOptions = {
                lang, privacy: 'full', families: choices.families,
                clips: settings.photos ? 'full' : 'none', photos: settings.photos ? 'full' : 'none',
                map: choices.include.map, timelines: choices.include.timelines, houses: choices.houses, now,
                // The facts' marks by the package's choice (spec 167 §4), not the pages' remembered one.
                groups: { ...choices.groups, reliability },
                ...(marks ? { marks } : {}),
                ...(settings.houseLocations === false ? { houseLocations: false } : {}),
                ...(houseShots?.size ? { houseMapShots: houseShots } : {}),
                ...(pageResearch?.size ? { houseResearch: pageResearch } : {}),
                ...(webPhotos ? {} : { webPhotos: false }),
                ...(houseStored?.size ? { houseStoredPictures: houseStored } : {}),
                // A house's story naming a living person only when the package says so (spec 145 T8; off by default).
                houseStoriesLiving: settings.houseStoriesLiving === true,
                // The research's pictures for private use (spec 145 T15): only their link unless the package says otherwise.
                ...(settings.privatePictures ? {} : { privatePictures: false }),
                ...(history ? { history } : {}),
                ...(env.citationMain ? { citationMain: true } : {}),
                // The footer says how the package shows the living, not "full details" of all (spec 166 D4).
                livingShown: giftLivingShown(input.data, giftTreeCut(settings.cut), settings.privacy, now.getFullYear()),
            };
            const set = buildPageSet(data, { kind: 'tree' }, opts, { treeName });
            for (const l of peopleListsOf(data.personLists) ?? []) {
                for (const id of l.personIds ?? []) {
                    const slug = set.personSlug.get(id);
                    if (slug) alertPages.set(id, `${names.pages}/${pageSetPath(set, slug)}`);
                }
            }
            const rendered = pageSetRenderedPages(set);
            const total = rendered.length;
            if (set.gallerySlug && rendered.some(p => p.slug === set.gallerySlug)) {
                // As many houses as the gallery page shows (its privacy: the same model).
                const count = galleryOutputModel(set).count;
                if (count > 0) gallery = { path: `${names.pages}/${pageSetPath(set, set.gallerySlug)}`, count };
            }
            tick(0, total);
            let since = 0;
            await buildPageSetFilesAsync(set, {
                ...(env.fonts?.pages ? { fontCss: env.fonts.pages } : {}),
                ...(history ? { personContext: (id: PersonId) => ({ history: personHistory(id) }) } : {}),
                pause: async () => {
                    if (++since >= BATCH_PAGES) { since = 0; await hold(); } else checkAbort(signal);
                },
                progress: (done, n) => tick(done, n),
                emit: async (e) => {
                    const path = `${names.pages}/${e.path}`;
                    const page = embedWeb && typeof e.data === 'string' ? await embedWeb(e.data) : e.data;
                    await put(path, page, e.path === 'index.html' ? 'pages' : undefined);
                },
                imageBytes: imageFileBytes,
            });
            end();
        }

        // 4. The family book: chapter by chapter.
        if (parts.book) {
            begin('book');
            await hold();
            // The Houses chapter and the index of houses by default when the research has done a house's history (K7.3).
            const finishedHouses = new Set([...(houseResearch ?? new Map<HouseId, HouseResearch>())]
                .filter(([, r]) => houseResultDone(r)).map(([id]) => id));
            const base = { ...defaultBookOptions(lang), parts: defaultBookParts(bookHouseDefaults({ finishedHouses })) };
            const remembered = env.book ?? {};
            const options: BookOptions = {
                ...base, ...remembered,
                parts: { ...base.parts, ...(remembered.parts ?? {}), families: true },
                selection: { kind: 'tree' }, privacy: 'full', lang,
                // The houses' locations by the package's switch (spec 145 T10), not the book's remembered one.
                houseMaps: settings.houseLocations !== false,
                houseStoriesLiving: settings.houseStoriesLiving === true,
                // The facts' marks by the package's choice (spec 167 §4), not the book's remembered one.
                reliability,
            };
            delete options.title;
            // The ancestor fan's page (spec 169 D1, §7): off until the giver turns it on in the book; its centre is the
            // recipient (the book's main person), never a centre remembered from another book.
            delete options.fanCenter;
            if (recipients[0]) options.fanCenter = recipients[0];
            let since = 0;
            const html = await buildFamilyBookAsync(data, options, {
                treeName, dateLabel, forSave: true, now,
                // The book runs under Full details over the package's protected data: the living the package protects
                // still say nothing in a period (spec 166 B1, B2, as a book under the same mode).
                periodHidden: shielded ?? giftProtectedLivingIds(input.data, giftTreeCut(settings.cut), settings.privacy, now.getFullYear()),
                ...(env.fonts?.book ? { fontCss: env.fonts.book } : {}),
                ...(marks ? { marks } : {}),
                ...(history ? { hasHistory: true, personHistory } : {}),
                ...(houseShots?.size ? { houseMapShot: (house: { id: HouseId }) => houseShots?.get(house.id)?.today ?? null } : {}),
                ...(pageResearch?.size ? { houseResearch: (house: { id: HouseId }) => pageResearch?.get(house.id) ?? null } : {}),
                ...(webPhotos ? {} : { webPhotos: false }),
                ...(houseStored?.size ? { houseStoredPicture: (sha: string) => houseStored?.get(sha.toLowerCase()) ?? null } : {}),
                ...(env.bookFanLook ? { fanLook: env.bookFanLook } : {}),
            }, async (s) => {
                tick(s.k, s.n);
                if (++since >= BATCH_PAGES) { since = 0; await hold(); } else checkAbort(signal);
            });
            await put(names.book, embedWeb ? await embedWeb(html) : html, 'book');
            end();
        }

        // 5. The fan of each recipient in each variant (K5.6): SVG, and PNG where the window draws one.
        if (parts.fan) {
            begin('fan');
            for (const f of names.fans) {
                await hold();
                // A chosen style: its own look (the default colours - family lines, by sex with one line or none -, portraits by
                // the fan's and the package's photos), the shape by default; as in the app: the app's look, colours and shape.
                const own: GiftFanOptions = f.style
                    ? {
                        look: { style: f.style, rodScope: 'all', content: FAN_LOOK_DEFAULT.content, portraits: fan.photos && settings.photos },
                    }
                    : {
                        ...(env.fan?.look ? { look: env.fan.look } : {}),
                        ...(env.fan?.colorMode ? { colorMode: env.fan.colorMode } : {}),
                        ...(env.fan?.shape ? { shape: env.fan.shape } : {}),
                    };
                const poster = giftFanPoster(data, f.personId, lang, {
                    ...(env.fan?.generations ? { generations: env.fan.generations } : {}),
                    ...(env.fan?.portrait ? { portrait: env.fan.portrait } : {}),
                    ...own, treeName, dateLabel,
                    ...(env.fonts?.fan ? { fontCss: env.fonts.fan } : {}),
                });
                if (!poster) continue;
                // The SVG's file with its portraits whole: a Blob, drawn from it to the PNG as well.
                const svg = await textBlobWithImages(poster.svg, 'image/svg+xml');
                await put(`${f.stem}.svg`, svg, 'fan');
                if (poster.model.desc.some(s => s.person)) cover[cover.length - 1].descendants = true;
                if (env.png) {
                    await hold();
                    const png = await env.png(svg, poster.widthPx, poster.heightPx);
                    if (png) await put(`${f.stem}.png`, png);
                }
            }
            end();
        }

        // 6. GEDCOM for other programs.
        if (parts.gedcom) {
            begin('gedcom');
            await hold();
            // The lists of houses and files are for the app and the cover page only (spec 203).
            const gedTree = { ...withRefs };
            dropItemLists(gedTree);
            // From the references: the file reads its images a few at a time (ged-export-images.ts).
            const gedOpts = trace ? { researchTrace: trace } : {};
            const ged = hasPoolRefs(withRefs) ? await exportGedcomBlobWithImages(gedTree, treeName, gedOpts, spool) : exportToGedcom(gedTree, treeName, gedOpts).content;
            await put(names.gedcom, ged, 'gedcom');
            end();
        }

        // 7. The cover page (it names the files and their sizes), then the archive's directory.
        begin('zip');
        await hold();
        const info: GiftCoverInfo = {
            lang, recipients, names: people.map(p => p.name), parts: { ...parts }, files: cover.slice(),
            letter: settings.letter, treeName, persons, photos: settings.photos, folder, now,
            shortened: giftShortensLiving(input.data, settings.cut, settings.privacy, now.getFullYear()),
            ...(outside > 0 && (parts.app || parts.gedcom) ? { outsideTree: outside } : {}),
            ...(env.fonts?.pages ? { fontCss: env.fonts.pages } : {}),
            ...(relations.length ? { alertRelations: relations } : {}),
            ...(alertPages.size ? { alertPages } : {}),
            ...(gallery ? { gallery } : {}),
            // The key of the marks the package has (spec 167 §4): the app's file has them all, else the pages' and the book's.
            ...(reliability && (parts.app || parts.pages || parts.book)
                ? { marks: giftPackageMarks(parts.app ? appRefs : data, parts.app ? giftMarkOptions(appRefs, researchTree, hidden) : marks!) }
                : {}),
        };
        const coverHtml = await (env.cover ?? buildGiftCover)(data, info);
        checkAbort(signal);
        await put(names.start, coverHtml);
        await writer.finishAsync();
        const blob = file ? await file.close('application/zip') : sink!.blob();
        end();
        return { blob, fileName: names.zip, folder, files, persons: persons + (parts.app || parts.gedcom ? outside : 0), bytes: blob.size, missingImages };
    } catch (e) {
        sink?.clear();
        await file?.abort();
        if (isAbortError(e) || e instanceof GiftOutOfMemory) throw e;
        if (isOutOfMemory(e)) throw new GiftOutOfMemory(current, e);
        throw e;
    }
}

// ==================== Many packages (D3) ====================

export interface GiftBatchItem {
    settings: GiftSettings;
}

/** A person's row of the batch: done (with its size) or not, and why. */
export interface GiftBatchRow {
    recipients: PersonId[];
    name: string;
    fileName: string;
    ok: boolean;
    bytes?: number;
    persons?: number;
    /** GiftPackageResult.missingImages of its package. */
    missingImages?: string[];
    /** Why not: the memory ran out, or another error. */
    error?: 'memory' | 'failed';
    /** The step it stopped at. */
    part?: GiftStep;
    message?: string;
}

export interface GiftBatchProgress extends GiftProgress {
    /** 1-based. */
    person: number;
    persons: number;
    name: string;
}

export interface GiftBatchInput {
    data: StromData | LineageIndex;
    items: GiftBatchItem[];
    treeName: string;
    /** The outer archive's language (its name) and year. */
    lang: GiftLang;
    signal?: AbortSignal;
    onProgress?: (p: GiftBatchProgress) => void;
    /** Each finished package to a folder the person chose (no outer archive then). */
    onPersonZip?: (name: string, blob: Blob) => Promise<void> | void;
    /** A person finished (made or not): its row, 0-based index. */
    onPersonDone?: (row: GiftBatchRow, index: number) => void;
    env?: GiftPackageEnv;
    /** As GiftPackageInput's: each package and the outer archive written to its files. */
    spool?: Spool | null;
    /** As GiftPackageInput.shownJoins. */
    shownJoins?: readonly ShownJoin[];
}

export interface GiftBatchResult {
    /** The outer archive (null when the packages went to `onPersonZip`, or none was made). */
    blob: Blob | null;
    fileName: string;
    rows: GiftBatchRow[];
}

/** A name not yet in the archive: "… (2).zip" for a second one. */
function uniqueName(name: string, used: Set<string>): string {
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = name.replace(/(\.zip)?$/i, ` (${n})$1`);
    used.add(out.toLowerCase());
    return out;
}

/**
 * Make a package for each item, one after another (§8 "Hromadně", D3). The
 * finished ZIPs go stored into one outer ZIP ("Rodokmeny 2026.zip"), or each
 * to `onPersonZip`. A person that fails is noted (`ok: false`, out of memory
 * as 'memory') and the next one follows; an abort ends it all (AbortError,
 * nothing kept).
 */
export async function buildGiftBatch(input: GiftBatchInput): Promise<GiftBatchResult> {
    const { signal, env = {} } = input;
    const now = env.now ?? new Date();
    const whole = dataOf(input.data);
    const fileName = giftBatchFileName(input.lang, now.getFullYear());
    const spool = input.spool ?? null;
    const file = !input.onPersonZip && spool ? await spool.file() : null;
    const sink = input.onPersonZip || file ? null : new ZipBlobSink();
    const outer = file ? new ZipWriter(file.write, now, { blobParts: true, seek: file })
        : sink ? new ZipWriter(sink.write, now, { blobParts: true }) : null;
    const rows: GiftBatchRow[] = [];
    const used = new Set<string>();
    const total = input.items.length;
    try {
        for (let i = 0; i < total; i++) {
            checkAbort(signal);
            const settings = input.items[i].settings;
            const recipients = settings.cut.recipients.filter(id => !!whole.persons[id]);
            const name = giftNamesLabel(settings.letter.lang, giftRecipientNames(whole, recipients));
            const row: GiftBatchRow = { recipients, name, fileName: '', ok: false };
            rows.push(row);
            let stopped: GiftStep = 'cut';
            try {
                let result: GiftPackageResult | null = await buildGiftPackage({
                    data: input.data, settings, treeName: input.treeName, signal, env, spool, shownJoins: input.shownJoins,
                    onProgress: (p) => {
                        stopped = p.step;
                        input.onProgress?.({ ...p, person: i + 1, persons: total, name });
                    },
                });
                row.fileName = uniqueName(result.fileName, used);
                if (outer) await outer.addAsync(row.fileName, result.blob, 'store');
                else await input.onPersonZip!(row.fileName, result.blob);
                await spool?.drop(result.blob);
                row.ok = true;
                row.bytes = result.bytes;
                row.persons = result.persons;
                row.missingImages = result.missingImages;
                // Let go of this person's package before the next one.
                result = null;
            } catch (e) {
                if (isAbortError(e)) throw e;
                const memory = e instanceof GiftOutOfMemory || isOutOfMemory(e);
                row.error = memory ? 'memory' : 'failed';
                row.part = e instanceof GiftOutOfMemory ? e.part : stopped;
                row.message = e instanceof Error ? e.message : String(e);
            }
            checkAbort(signal);
            input.onPersonDone?.(row, i);
            await (env.pause ?? defaultPause)();
        }
        checkAbort(signal);
        if (!outer) return { blob: null, fileName, rows };
        if (!rows.some(r => r.ok)) {
            sink?.clear();
            await file?.abort();
            return { blob: null, fileName, rows };
        }
        await outer.finishAsync();
        return { blob: file ? await file.close('application/zip') : sink!.blob(), fileName, rows };
    } catch (e) {
        sink?.clear();
        await file?.abort();
        throw e;
    }
}

// ==================== The size estimate (§5) ====================

/**
 * The app's program in the built page (strom.html of 3.45: about 22.2 MB,
 * most of it the embedded fonts and help, 8.3 MB in the archive: the fonts
 * are packed already, so it deflates less than plain text). The bundle cannot know its own
 * size when it is built (it would change it); the guide may pass the real one.
 */
export const GIFT_APP_PROGRAM_BYTES = 22_200_000;
/** What the program deflates to (measured on strom.html of 3.45). */
export const GIFT_APP_RATIO = 0.376;

/** Text deflates to about this share (HTML, scripts, JSON, GEDCOM); images stay as they are. */
export const GIFT_TEXT_RATIO = 0.3;

// Rough sizes of the outputs' text, unpacked (measured on the family pages' and the book's constants).
const PAGES_SHELL_BYTES = 110_000;
const PAGES_PERSON_BYTES = 24_000 + 5_600 + 280;   // the page, its head and bar, its rows in the index and search
const PAGES_FAMILY_BYTES = 9_000 + 5_600;
const BOOK_SHELL_BYTES = 80_000;
const BOOK_PERSON_BYTES = 6_000;
const FAN_SVG_BYTES = 40_000;
const FAN_SECTOR_BYTES = 1_500;
/** Bytes of PNG per poster pixel at twice the size (a flat drawing deflates well). */
const FAN_PNG_BYTES_PER_PX = 0.12;
const GEDCOM_HEAD_BYTES = 2_000;
const GEDCOM_PERSON_BYTES = 700;
const GEDCOM_FAMILY_BYTES = 250;
const COVER_BYTES = 60_000;
/**
 * The fonts each part carries embedded (base64 of packed files), as they are in the archive: the start page, the
 * pages' style sheet and every fan's SVG have the serif and the line faces, the book the serif with its italic.
 */
const LINE_FONTS_ZIPPED_BYTES = 122_000;
const BOOK_FONTS_ZIPPED_BYTES = 103_000;

/** The research's images of a package's sources: their count and size, or how to work them out from those sources (giftImagesEstimate). */
export type GiftImagesSize = { count: number; bytes: number } | ((sources: readonly Source[]) => { count: number; bytes: number });

export interface GiftSizeEstimate {
    /** Each part's bytes in the archive (0 for a part left out). */
    parts: { cover: number; app: number; pages: number; book: number; fan: number; gedcom: number };
    total: number;
    /** The same package without any images. */
    withoutPhotos: number;
    /** The same package without the app. */
    withoutApp: number;
    /**
     * One fan file's bytes by recipient (the same for each of its variants):
     * the SVG and the PNG; parts.fan is their sum over every variant.
     */
    fanFiles: Partial<Record<PersonId, { svg: number; png: number }>>;
    /** The images the package would carry with photos (§5: "148 fotek · +22 MB"). */
    photos: { count: number; bytes: number };
    persons: number;
}

/**
 * The package's size after compression without making it (§5): the app the
 * program and the cut's JSON, the pages and the book by people and families,
 * the fan by its size, the GEDCOM by records — text × GIFT_TEXT_RATIO, the
 * embedded fonts of each part as they pack, the images as they are (in the app, the pages, the book and the GEDCOM each).
 * Without photos never more than with them; without the app smaller.
 */
export function estimateGiftSize(
    source: StromData | LineageIndex, settings: GiftSettings,
    opts: {
        appProgramBytes?: number; protectedData?: StromData; now?: Date; treeFanShape?: FanShape;
        /** The research's images the package's sources would take (1220): with the photos and the choice; worked out from the sources held there. */
        researchImages?: GiftImagesSize;
    } = {},
): GiftSizeEstimate {
    const now = opts.now ?? new Date();
    const data = opts.protectedData
        ?? giftProtectedData(source, settings.cut, settings.privacy, { photos: true, currentYear: now.getFullYear(), lang: settings.letter.lang });
    const persons = Object.values(data.persons).filter(p => !p.isPlaceholder).length;
    const families = Object.keys(data.partnerships).length;
    const given = settings.researchImages !== false ? opts.researchImages : undefined;
    const research = typeof given === 'function' ? given(giftHeldSources([data], null)) : given;
    const imageBytes = Math.round(treeImageChars(data) * 0.75) + (research?.bytes ?? 0);
    let imageCount = research?.count ?? 0;
    forEachImagePlace(data, (holder, key) => { if (holder[key]) imageCount++; });
    const json = jsonBytesWithoutImages(data);
    const text = (n: number): number => Math.round(n * GIFT_TEXT_RATIO);
    const p = settings.parts;

    let fanBytes = 0;
    const fanFiles: Partial<Record<PersonId, { svg: number; png: number }>> = {};
    if (p.fan) {
        // Each recipient's poster in the shape the package draws, once per variant (K5.6).
        const fan = settings.fan ?? defaultGiftFan();
        const variants = giftFanVariants(fan).length;
        for (const id of settings.cut.recipients) {
            if (!data.persons[id]) continue;
            const auto = giftFanShape(data, id);
            const shape = fan.asTree && opts.treeFanShape ? opts.treeFanShape : auto.shape;
            const model = buildFanModel(data, id, { generations: fanGenerations(data, id), shape, descGenerations: auto.descGenerations });
            if (!model) continue;
            const sectors = model.sectors.filter(s => s.person).length + model.desc.filter(s => s.person).length;
            const geom = fanPosterGeometry(model, {});
            const file = {
                svg: LINE_FONTS_ZIPPED_BYTES + text(FAN_SVG_BYTES + sectors * FAN_SECTOR_BYTES),
                png: Math.round(geom.width * geom.height * 4 * FAN_PNG_BYTES_PER_PX),
            };
            fanFiles[id] = file;
            fanBytes += variants * (file.svg + file.png);
        }
    }

    const textParts = {
        cover: LINE_FONTS_ZIPPED_BYTES + text(COVER_BYTES),
        app: p.app ? Math.round((opts.appProgramBytes ?? GIFT_APP_PROGRAM_BYTES) * GIFT_APP_RATIO) + text(json) : 0,
        pages: p.pages ? LINE_FONTS_ZIPPED_BYTES + text(PAGES_SHELL_BYTES + persons * PAGES_PERSON_BYTES + families * PAGES_FAMILY_BYTES) : 0,
        book: p.book ? BOOK_FONTS_ZIPPED_BYTES + text(BOOK_SHELL_BYTES + persons * BOOK_PERSON_BYTES) : 0,
        fan: p.fan ? fanBytes : 0,
        gedcom: p.gedcom ? text(GEDCOM_HEAD_BYTES + persons * GEDCOM_PERSON_BYTES + families * GEDCOM_FAMILY_BYTES) : 0,
    };
    const withImages = (k: 'app' | 'pages' | 'book' | 'gedcom'): number => (p[k] ? imageBytes : 0);
    const sum = (o: Record<string, number>): number => Object.values(o).reduce((a, b) => a + b, 0);
    const imagesIn = withImages('app') + withImages('pages') + withImages('book') + withImages('gedcom');
    const withoutPhotos = sum(textParts);
    const photosOn = settings.photos;
    const parts = {
        ...textParts,
        app: textParts.app + (photosOn ? withImages('app') : 0),
        pages: textParts.pages + (photosOn ? withImages('pages') : 0),
        book: textParts.book + (photosOn ? withImages('book') : 0),
        gedcom: textParts.gedcom + (photosOn ? withImages('gedcom') : 0),
    };
    const total = sum(parts);
    return {
        parts, total, withoutPhotos, withoutApp: total - parts.app, fanFiles,
        photos: { count: imageCount, bytes: imagesIn }, persons,
    };
}

/** The people of a package without making it (the guide's summary). */
export function giftPersonCount(source: StromData | LineageIndex, settings: GiftSettings): number {
    return giftCutIds(source, settings.cut).size;
}
