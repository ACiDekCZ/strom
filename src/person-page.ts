/**
 * The person page (spec 025): one person's life on one read-only page — the
 * header, family, story, notes, life timeline, images, sources and the
 * details for researchers. Pure and DOM-free, like buildFamilyBook: the window
 * (mode 'app') and the saved file (mode 'file') are the same body, apart in
 * how links are written and what may lead back into the app.
 *
 * preparePersonPageData applies the privacy of living people FIRST and keeps
 * only the page's people (the person, parents, partners, children, siblings,
 * people named at the events), their sources, excerpts and history; the body
 * is built from that subset alone, so nothing else of the tree can get into
 * the output.
 */

import { mediaSourceId, personMedia, personMediaById, personMediaIndex, placePersonId } from './media.js';
import { unionPhotoCaption } from './union-photo.js';
import { StromData, Person, PersonId, Partnership, PartnershipId, Source, SourceExcerpt, LifeEvent, EventParticipant, Story, Attachment, PlaceGeo } from './types.js';
import {
    FactMark, MarkStep, OutputMarkOptions, PersonOriginSummary, partnershipFactMarks, personFactMarks, personOriginSummary, reliabilityCounts,
} from './reliability.js';
import { factMarkHtml, originRowPillHtml, outputLegendHtml, personMarksLayout } from './ui/fact-status.js';
import { isLivingPerson, inferBirthUpperBounds, PRIVACY_ORDER, PrivacyMode, omitLivingForTextSteps, textPrivacyMode } from './privacy.js';
import { runToEnd } from './steps.js';
import { livingIdsOf, protectForOutputSteps, rememberedOutputPrivacy } from './output-privacy.js';
import { computePersonLifeline, LifelinePoint } from './timeline.js';
import { kinPointHtml, kinCoupleEventHtml, kinNamesHtml, twinNames, type KinRowCtx } from './chronology-kin.js';
import {
    computePersonHistory, HistoryPayload, PersonHistoryEnv, LifelineHistoryItem, historySourceLabel, interleaveHistory, residencePoints, HISTORY_KINDS,
} from './history.js';
import { placeKey, type MapKind } from './places.js';
import { shownCitationsOn } from './citation-order.js';
import { researchOpenSvg, historyKindSvg, HISTORY_KIND_OPTICAL_DY } from './history-symbols.js';
import { researchLinkMark, researchTaskRef, type ResearchActionMark } from './research-link.js';
import { lifelineGlyphOrDot } from './lifeline-glyphs.js';
import { getStringsForLang, getCurrentLanguage, setLanguage, joinAnd, Language, PersonPageCaptionEvent, PersonPageRegister } from './strings.js';
import { parseFlexDate, formatFlexDate, yearOf, ageBetween, toCanonical, shownYear, yearSpanText, lifeYears } from './dates.js';
import { nameHtml, shownInitials, shownName, shownNameOrEmpty } from './person-name.js';
import { asciiSlug, safeFileName } from './filenames.js';
import { isSafeExcerptDataUrl, safeHttpUrl, isOriginalOnlyAttachment } from './validation.js';
import { dataUrlImageSize } from './photo.js';
import { othersOnPhoto, personFrameOn, regionFocus } from './photo-regions.js';
import { POOL_REF, imageAddrAttr, poolIdOf, poolKeyOf, poolKeyParts } from './image-ref.js';
import { isPendingImageUrl } from './research-image-refs.js';
import { imageMetaOf } from './image-meta.js';
import { imgGlyphHtml, imgStateAttr, type ImgState } from './ui/image-slot.js';
import { nameSourceCodes, storyBasisBodyHtml, storyBasisEmpty, storyBasisHead, storyBasisShown, storyBasisWords, storyFactText } from './story-sources.js';
import { holdMarriageOrder, inBirthOrder, marriageOrderClash } from './marriage-order.js';
import { storyProseHtml, coupleStories, coupleStoryYears, splitProseLead, partnershipsInOrder, partnershipSortKey } from './story-text.js';
import { excerptImageUrl } from './excerpts.js';
import { couplesByPerson, personSourceRows, lifeEventLabel, coupleEventLabelIn, rowQuality, PersonSourceRow, PersonSourceCite } from './person-sources.js';
import { recordedAgeGap, readRecordedAge, ageBirthDate } from './recorded-age.js';
import { clipText } from './text-clip.js';
import { PERSON_PAGE_SCRIPT, PERSON_PAGE_STORY_SCRIPT, personPageFileCss } from './person-page-css.js';
import { findRelationship } from './kinship.js';
import { buildLineages, buildLineagesSteps, rodLabels, withShownNames, LineageIndex, RodId } from './lineage.js';
import { personRodRowValue, rodRowShown, RodRowValue } from './lineage-row.js';
import { collectPersonPlacePoints, placesMapHtml, mapPathRowHtml, PlacePoint, PLACES_MAP_SCRIPT } from './person-page-map.js';
import { lifeChartInput, lifeChartHtml, chartAnchorId, chartHistAnchorId, LifeChartInput } from './person-page-chart.js';
import { buildFanModel, buildFanSvg, fanDefaultColorMode, fanLegendParts, FanBounds, FanModel, PosterLegendPart } from './fan-chart.js';
import { assignFanRodColors, FanRodAssignment } from './fan-rod-assign.js';
import type { FanColorMode } from './fan-colors.js';
import { fanScreenSizes, fanNameZoomPpu } from './fan-labels.js';
import { fanZoomInlineScript } from './fan-zoom.js';
import { websiteUrl } from './about-links.js';
import type { ImageRegistry } from './image-registry.js';
import { sourceTranslation } from './source-translation.js';
import { sourcePlaceLine } from './source-location.js';
import { SharedWithLine, sharedIndexOf, sharedWithLine, sharedWithLineHtml } from './shared-with-line.js';
import { type DerivedParticipation, derivedParticipations, derivedRoleLabel, derivedRoleWord, derivedEventWord } from './derived-participations.js';
import { cleanEmails } from './person-contact.js';
import { houseLabel } from './houses.js';
import { houseOfAddress, personHouses, treeHouseIndex, type PersonHouse, type TreeHouseIndex } from './person-houses.js';
import type { HouseId } from './types.js';
import { houseOutputs, type HouseOutputs } from './house-events.js';
import { sortLifeEvents } from './events.js';

// ─── Interface (ZADANI §2.6) ────────────────────────────────────────────────

export type PersonPageMode = 'app' | 'file' | 'print';
/**
 * 'app' → buttons into the app, 'plain' → text, 'set' → anchors between the
 * pages of a set (§8, members in `setMembers`), or the family pages' set
 * (spec 026 §0.8) with the slugs of its pages.
 */
export type PersonPageLinks = 'app' | 'plain' | 'set' | PersonPageSetLinks;

/**
 * The links of a page inside a set of family pages (spec 026 §0.8): a person,
 * family or lineage with a page in the set is an anchor `#{slug}` in the file
 * (mode 'file') and a button `data-sp-open="person:{id}"` (`family:`, `rod:`)
 * in the app's window (mode 'app'); everyone else, and a protected living
 * person, is text.
 */
export interface PersonPageSetLinks {
    mode: 'set';
    personSlug: ReadonlyMap<PersonId, string>;
    familySlug?: ReadonlyMap<PartnershipId, string>;
    rodSlug?: ReadonlyMap<RodId, string>;
    /** The whole tree's small lines: their block on "Other families" (`{slug}--{name}`), with the row's label. */
    rodAnchor?: ReadonlyMap<RodId, string>;
    rodAnchorLabel?: (label: string) => string;
    /** The houses with a page in the set (spec 030 §13): their addresses and the Houses row lead there. */
    houseSlug?: ReadonlyMap<HouseId, string>;
    /**
     * The set's key "What the marks mean" on its introduction (spec 167 §3), when the set has marks: the footer
     * links to it once — `href` the anchor in the file, `open` the window's `data-sp-open` target.
     */
    marksKey?: { href: string; open: string };
}

export interface PersonPageGroups {
    history: boolean;
    childEvents: boolean;
    excerpts: boolean;
    /** Image attachments (with the source excerpts they make the page's images). */
    materials: boolean;
    /** PDF attachments (§3.5: the file embeds them, the window lists them). */
    pdf: boolean;
    sources: boolean;
    research: boolean;
}

/** Every group on (the window; the export dialog's default). */
export const PERSON_PAGE_ALL_GROUPS: Readonly<PersonPageGroups> = Object.freeze({
    history: true, childEvents: true, excerpts: true, materials: true, pdf: true, sources: true, research: true,
});

/** The export's privacy of living people when no choice is remembered (K2.4). */
export const PERSON_PAGE_DEFAULT_PRIVACY: PrivacyMode = 'initials';

/** A remembered choice of the person page's export (TreeMetadata.personPageExport). */
export interface PersonPagePrivacyMemory {
    privacy?: PrivacyMode;
    /** Chosen in the dialog with living people on the page (since 3.36): the remembered mode is the person's. */
    privacyChosen?: boolean;
    /** The mode of Settings when it was chosen (spec 166 K1.5): a stricter one set later wins over the choice. */
    privacySettings?: PrivacyMode;
}

/**
 * The remembered protection of a tree's person pages that still applies
 * (spec 151 K1.3; N11 of the review of 4 Dec 2026), by the rule of every
 * output (rememberedOutputPrivacy): up to 3.35 saving a page without living
 * people wrote the default "Initials" no one had chosen; such an entry (no
 * `privacyChosen`) is not taken over a stricter mode of Settings. A mode
 * chosen with living people on the page is the tree's, as the book's, until
 * a stricter mode of Settings is set after it.
 */
export function rememberedPersonPagePrivacy(memory: PersonPagePrivacyMemory | undefined, settings: PrivacyMode): PrivacyMode | undefined {
    return rememberedOutputPrivacy(memory ? {
        ...(memory.privacy ? { mode: memory.privacy } : {}),
        ...(memory.privacyChosen ? { chosen: true } : {}),
        ...(memory.privacySettings ? { settings: memory.privacySettings } : {}),
    } : undefined, settings);
}

/**
 * The privacy the export dialog starts with: full data when nobody on the
 * page is living (there is nothing to protect), else the remembered choice,
 * else `fallback` (the Settings' default; initials + birth year).
 */
export function personPageExportPrivacy(living: boolean, saved: PrivacyMode | undefined, fallback: PrivacyMode = PERSON_PAGE_DEFAULT_PRIVACY): PrivacyMode {
    if (!living) return 'full';
    return saved && PRIVACY_ORDER.includes(saved) ? saved : fallback;
}

export interface PersonPageOptions {
    personId: PersonId;
    lang: Language;
    mode: PersonPageMode;
    links: PersonPageLinks;
    /** Members of a set (links 'set' only): they are anchors, everyone else text. */
    setMembers?: ReadonlySet<PersonId>;
    /**
     * A page among others in one document (spec 026 §0.3): every id of the
     * body and every reference to one becomes `{idPrefix}--{id}`. None: the
     * body is exactly the standalone page's.
     */
    idPrefix?: string;
    /** The set's one registry of images (file only, §0.4); none: the page embeds its own images in its own <style>. */
    images?: ImageRegistry;
    /** Window: all true (minus what the tree does not have). */
    groups: PersonPageGroups;
    /** The window is always 'full'. */
    privacy: PrivacyMode;
    /**
     * A set of family pages without houses (spec 145 T6, the option Houses
     * "Without houses"): no row Houses, an address as a plain place.
     */
    noHouses?: boolean;
    /**
     * The houses with a story, a draft too (spec 145 T4): under the person's story a link to each house the person
     * lived in that has one (the window: the bridge's detail of the house; a set: the house's page there shows it).
     */
    houseStory?: (id: HouseId) => boolean;
    /**
     * A conflict of the sources the app decides here now (spec 177 §1, the window only): its row's link is "Decide"
     * (no mark), opening the dialog What the research knows at its card. None, or false: "Open in research" (terminal).
     */
    claimsDecidable?: (conflictId: string) => boolean;
    /** The window only: whom a source and the facts it supports came from (spec 201 U9). No file and no print has it. */
    handedNames?: (row: PersonSourceRow) => string[];
    /** The window: an open conflict settled in the research since this version was loaded (not shown as open). */
    conflictSettled?: (conflictId: string) => boolean;
    /**
     * A decided conflict whose decision differs from the person's fact and the app offers to correct it (spec 196
     * K1.2 §6, the window only): the decision's value and the fact now ('' missing), as people read them; null none.
     * Its row "Correct the fact" opens the dialog What the research knows at the offer. A saved page has none.
     */
    fixOffer?: (conflictId: string) => { to: string; now: string } | null;
    /**
     * Initial state of the switches (the page's default: all on): the timeline's
     * History / Children's events (they apply to the life chart too) and the
     * places map's Children's places (missing = on).
     */
    toggles: { history: boolean; childEvents: boolean; kidPlaces?: boolean };
    /**
     * The kinds of places switched on (spec 031 P2, the main map's device
     * setting): the places map's chips. The window and the saved person page
     * pass it; without it (a family set's pages), no chips.
     */
    mapKinds?: readonly MapKind[];
    /** Window: the place selected in the places map (placeKey). */
    selectedPlace?: string | null;
    /** Window: the person's ancestors' path in Migration over time ('on', 'off' greyed out, none: no link; spec 054 §1). */
    mapPath?: 'on' | 'off';
    /** The fan's shape and colours as chosen on this device (1. 12. 2026); missing: the page's default. */
    fan?: PersonPageFanChoice;
    /** Window: the life chart's width in px (the column, measured by the window); default 680. */
    chartWidth?: number;
    /**
     * The app's window (links 'app', spec 026 §2.4): the families whose page
     * of a set exists; each gets a card "Family page →" (`data-sp-open`).
     */
    familyPages?: ReadonlySet<PartnershipId>;
    /** Open folds: 'sources', 'research', 'sibs', 'basis', 's:<source id>'. */
    open?: ReadonlySet<string>;
    /** The tree is linked to Strom Research (history, materials, the researchers' section). */
    research: boolean;
    now: Date;
    /** The embedded @font-face rules of the file (the app supplies personPageFontCss()); none = fallback fonts. */
    fontCss?: string;
    /**
     * File: the contents "On this page" (round 3 §0.7; the dialog's choice, on
     * there by default), with four sections or more as in the window.
     */
    toc?: boolean;
    /**
     * The app's window while the tree's images come (spec 116 §5): the state
     * of an image by its source (a stand-in: on its way, or did not come) or
     * its field's key (an older portrait while a new one comes). A file and
     * print never have one (they wait for the images, §8).
     */
    imageWait?: (src: string, key?: string) => PageImageWait;
    /**
     * The app's window only (spec 135): the pages of a PDF file held in the
     * pool, by its reference (null: not known yet, or not readable). A file
     * reads them from its data URL.
     */
    pdfPages?: (ref: string) => number | null;
    /**
     * The app's window only (spec 107 §2): a person without a portrait who has
     * a photo to cut one from — the initials and "Portrait from a photo…" under
     * them open the picker (`data-pp-action="portrait-pick"`). A file and print
     * never have it.
     */
    portraitPick?: boolean;
    /**
     * A main citation may be marked in the tree (spec 095 R6, citationMainShown;
     * spec 166 B-N5): the Sources section marks a fact's main citation with ★,
     * and the app's window offers "Mark as main" where a fact has two or more.
     * Missing: no ★ (a page made without the app's gate).
     */
    citationMain?: boolean;
    /**
     * Spec 167 §2: each fact's mark (outputFactMark); absent = no marks, no origin row, no legend.
     * `app`: a button with its status tip (the app's window, view mode too); `out`: an inert span with
     * the whole sentence as its title (a file, the book, the pages). `legend`: the key "What the marks
     * mean" at the end (a page saved alone; the window's for print only) — a set or a book has its own.
     */
    marks?: PersonPageMarksOptions;
}

/** How a page marks its facts (PersonPageOptions.marks). */
export interface PersonPageMarksOptions {
    options: OutputMarkOptions;
    mode: 'app' | 'out';
    legend: boolean;
}

/** The marks of a page's person and couples, read on the protected tree (spec 167 §2). */
export interface PersonPageMarks {
    mode: 'app' | 'out';
    legend: boolean;
    /** The tree is the research's with origin (the pills' words leave out "no source yet"). */
    research: boolean;
    /** The person's facts by fact (personFactMarks). */
    person: ReadonlyMap<string, FactMark>;
    /** The person's couples' facts (partnershipFactMarks), only couples whose partner the page does not protect. */
    unions: ReadonlyMap<PartnershipId, ReadonlyMap<string, FactMark>>;
    /** What the person-origin row says (personOriginSummary). */
    summary: PersonOriginSummary;
}

/** An image of the page while the tree's images come: its state, the size it will have (a tile's ratio, §1.4). */
export interface PageImageWait {
    state: ImgState;
    w?: number;
    h?: number;
}

/** What the app knows besides the tree (all optional). */
/** The person's row of the tree check in the app (spec 184 §4). */
export interface PersonHealthRow {
    /** The person's newest kept report; null: none yet. */
    reportId: string | null;
    /** Its day and recommended steps. */
    day?: string;
    steps?: number;
    /** Its AI run: waiting, running, or done with findings not read yet. */
    ai?: 'queued' | 'running' | 'new';
    aiNew?: number;
    /** Waiting: tasks ahead of it (null: not known); running: checks done of all. */
    ahead?: number | null;
    done?: number;
    total?: number;
    /** A new check can start here (a research, not view mode, not a locked tree). */
    canCheck: boolean;
}

/**
 * A research task about the person waiting outside the queue (spec 185 §1): `answer` — the bridge takes its
 * answer here, so the window's row has "Answer" (no mark), opening the answer form in the app.
 */
export interface PersonPageWaiting {
    id: string;
    what: string;
    answer: boolean;
}

/**
 * A research task about the person holding the person's answer until the agent takes it up (spec 185 §4): its
 * text, the answer (its excerpt, or its whole text when sent here), and whether it can be edited or taken back here.
 */
export interface PersonPageAnswered {
    id: string;
    what: string;
    text: string;
    edit: boolean;
    undo: boolean;
}

/** Each person's files and couples, gone through once for pages of many people of one tree that does not change meanwhile. */
export interface PersonPageRecords { media: ReadonlyMap<PersonId, Attachment[]>; couples: ReadonlyMap<PersonId, Partnership[]> }

export function personPageRecords(tree: StromData): PersonPageRecords {
    return { media: personMediaIndex(tree), couples: couplesByPerson(tree) };
}

export interface PersonPageContext {
    /** Everyone's files and couples in `protected` at once (personPageRecords), for a whole set of pages. */
    records?: PersonPageRecords;
    /** The tree's history layer (as the person's card computes it). */
    history?: { payload: HistoryPayload; env?: PersonHistoryEnv };
    /** Research tasks about the person waiting outside the queue (their id, text, and whether the app answers them). */
    waiting?: readonly PersonPageWaiting[];
    /** Its tasks answered, waiting in the queue for the agent (spec 185 §4). */
    answered?: readonly PersonPageAnswered[];
    /** How many items of "Awaiting action" name the person, while the research is followed (spec 150 K2.3). */
    waitingOpen?: number;
    /** Last change of the tree (ISO), for the window's footer. */
    changedAt?: string;
    /** The person's check in the app (spec 184 §4): its newest report and its AI run; null fields: none. */
    health?: PersonHealthRow;
    /** Read-only mode or a locked person: no links into the research. */
    readOnly?: boolean;
    /** View mode (spec 153 §3): no "differs from the research" badge, no "Awaiting action" link, no "Person check". */
    browse?: boolean;
    /** The person may be edited here (not read-only, the person and the tree not locked): the window's edit links (spec 152 §2). */
    canEdit?: boolean;
    /** A tree already protected once for many pages (protectPersonPageTree; a set of pages, §8). */
    protected?: ProtectedPersonPageTree;
}

/** The whole tree after the privacy of living people (one result for any number of pages). */
export interface ProtectedPersonPageTree {
    tree: StromData;
    privacy: PrivacyMode;
    /** Living people, judged on the data before protection. */
    living: ReadonlySet<PersonId>;
    /** People whose approved story has a new version waiting (dropped from the tree). */
    drafts: ReadonlySet<PersonId>;
    /**
     * The lineages, computed on the data before protection (names stay whole; §3.4 decides per row); under
     * "Leave out the living" on the data without them (`omit`).
     */
    lineages: LineageIndex;
    /**
     * "Leave out the living" (spec 151 P2, story 4): `tree` and `lineages` are without the living, who were
     * judged on the whole tree; `whole` its lineages (a choice reached through a living person starts there).
     */
    omit?: { whole: LineageIndex };
    rodLabels: ReadonlyMap<RodId, string>;
    /** The protected tree's houses (spec 030 §12), worked out at the first page that asks (treeHouseIndex). */
    houseIndex?: TreeHouseIndex;
    /** Its houses with history as outputs show them and their events (spec 030 §13), at the first page that asks. */
    houseOutputs?: HouseOutputs;
}

/** One person's page, ready to render. */
export interface PersonPageData {
    personId: PersonId;
    lang: Language;
    privacy: PrivacyMode;
    /** The groups that are in (asked for and possible in this tree). */
    groups: PersonPageGroups;
    research: boolean;
    /** The page's people, their couples and the sources they cite — nothing else. */
    tree: StromData;
    /** Living people on the page (judged before protection). */
    living: ReadonlySet<PersonId>;
    /**
     * The person is living and "Leave out the living" leaves them out (spec 151 P2, story 4): the page has
     * nothing to show (a sentence says so) and no file of it is saved.
     */
    omitted?: true;
    /** Visible history items of the person (empty without the history group). */
    history: readonly LifelineHistoryItem[];
    /** The research is still looking for a place's history. */
    historyPending: boolean;
    /**
     * Neither the person nor the parents have a place with a year: the timeline says so in one sentence, as the
     * card and the Timeline's detail (spec 166 D7). Never for a protected living person (the places are gone on purpose).
     */
    historyNoPlace?: true;
    waiting: readonly PersonPageWaiting[];
    answered: readonly PersonPageAnswered[];
    /** "Awaiting action · N ›" in the app (spec 150 K2.3); 0: not drawn. */
    waitingOpen: number;
    /** "Person check · …" (spec 184 §4), in the app only; null: not drawn. */
    health: PersonHealthRow | null;
    storyDraft: boolean;
    changedAt?: string;
    readOnly: boolean;
    /** View mode (PersonPageContext.browse). */
    browse?: boolean;
    /** The window's edit links are drawn (mode 'app' and the person editable, spec 152 §2); never in a file or print. */
    canEdit: boolean;
    /** The person's marriages are in an order set by hand that goes against their dates (the window's quiet note, spec 152 §4). */
    marriageClash: boolean;
    /** What each content group holds (for the export dialog: a group with 0 is not offered). */
    counts: PersonPageGroupCounts;
    /**
     * The person's parts at others' events (spec 085 §5: godparent, witness,
     * officiant…), from the protected tree: an event of a living person under
     * privacy is left out. Their persons are in `tree`.
     */
    participations: readonly DerivedParticipation[];
    /**
     * The places map's points (§1), collected from the whole protected tree (the
     * page's subset keeps too little of the children: emigrations, deaths);
     * nothing of a living person in a protected file.
     */
    places: readonly PlacePoint[];
    /** Coordinates of those places only (placeKey → geo), from the tree's places. */
    geo: Readonly<Record<string, PlaceGeo>>;
    /** The header's "Family line" row (spec 1031 §3); null: not drawn (no lineage, or a living person under privacy). */
    rod: RodRowValue | null;
    /**
     * The Ancestors fan (spec 029 §8): the person and the known ancestors of
     * its rings, taken from the whole protected tree (names, dates, sex and
     * the parent links only); null: no known parent, no section.
     */
    ancestors: PersonPageAncestors | null;
    /**
     * The "with …" line of each shared event of the person (spec 085 §2), by
     * the event's id: the others the reader may see (a living person under
     * privacy is left out), whole names in print. None: no shared event.
     */
    shared?: ReadonlyMap<string, SharedWithLine>;
    /**
     * The person's houses (spec 030 §12) with the person's years there, and
     * the house of each address of the tree (place + address → house), read on
     * the protected tree. None: no house of the tree.
     */
    houses?: { list: readonly PersonHouse[]; index: TreeHouseIndex };
    /** The facts' marks (PersonPageOptions.marks); none for a person the page protects or leaves out. */
    marks?: PersonPageMarks;
    /**
     * "Backed by sources: N of M facts" of the researchers' section: the person's facts and how many cite a
     * source, by reliabilityCounts (the same numbers as the statistics); none without the section.
     */
    sourced?: { facts: number; sourced: number };
}

/** The people of the Ancestors fan and how many of them the rings show. */
export interface PersonPageAncestors {
    tree: StromData;
    /** Distinct known ancestors in the rings (the heading's "30 people"). */
    count: number;
    /**
     * The person's descendants of the two-way fan (1. 12. 2026): distinct
     * people below the centre (children, grandchildren, great-grandchildren and
     * their partners); 0 without a child (then only the ancestors).
     */
    descCount: number;
    /** Generations of descendants the two-way fan draws (0: none). */
    descGens: number;
    /** The people below the centre (in the fan's tree only for the two-way fan). */
    below: ReadonlySet<PersonId>;
    /** The tree's family lines (the protected tree's, before protection): the fan's line colours and their names. */
    lineages?: LineageIndex;
    rodLabels?: ReadonlyMap<RodId, string>;
}

/** Rings of the Ancestors fan (§8.2): four generations, a half circle. */
export const PERSON_PAGE_FAN_GENERATIONS = 4;
/** Generations of descendants in the two-way fan (1. 12. 2026): children, grandchildren and great-grandchildren. */
export const PERSON_PAGE_FAN_DESC_GENERATIONS = 3;

/** The fan's shape and colours as chosen (a device setting); missing: the page's default. */
export interface PersonPageFanChoice {
    shape?: PersonPageFanShape;
    color?: FanColorMode;
}
export type PersonPageFanShape = 'half' | 'two';

/** The fan's shape on a page: two-way for a person with descendants, unless the ancestors alone were chosen. */
export function personPageFanShape(page: PersonPageData, opts: Pick<PersonPageOptions, 'fan'>): PersonPageFanShape {
    return page.ancestors?.descGens && opts.fan?.shape !== 'half' ? 'two' : 'half';
}

export interface PersonPageGroupCounts {
    history: number;
    childEvents: number;
    excerpts: number;
    materials: number;
    pdf: number;
    sources: number;
    research: number;
}

/** A section that is on the page (for the window's table of contents). */
export interface PersonPageSection {
    key: 'family' | 'ancestors' | 'story' | 'question' | 'places' | 'timeline' | 'materials' | 'people' | 'notes' | 'sources' | 'research';
    id: string;
    label: string;
}

// ─── Small helpers ──────────────────────────────────────────────────────────

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

type S = ReturnType<typeof getStringsForLang>;
type PP = S['personPage'];

/** Research ids in texts: "[S0042]", "[M-12]", "[G0001]", "[D-…]". */
const ID_IN_TEXT = /\s*\[(S\d{4,}|M-\d+|G\d{4,}|D[\w-]+)\]/g;

/** A waiting task's number, quiet after its text, in the app only (Milan 16 Dec 2026: tasks known by their number). */
function ppTaskCode(id: unknown, app: boolean, title: string): string {
    const ref = app ? researchTaskRef(id) : null;
    return ref ? ` <span class="pp-task-code" title="${esc(title)}">${esc(ref)}</span>` : '';
}

/** A text without its research ids, and the ids it carried. */
export function stripResearchIds(text: string): { text: string; ids: string[] } {
    const ids: string[] = [];
    const out = text.replace(ID_IN_TEXT, (_m, id: string) => { ids.push(id); return ''; });
    return { text: out, ids };
}

/**
 * A researcher's working note made fit for print (family book §5.8): no
 * research ids, no emoji, no task boxes ("- [ ] …", "[x]"), no stage or
 * certainty marks ("✓", "(jistota: …)"); what is left is the text.
 */
export function cleanWorkNote(text: string): string {
    return stripResearchIds(text.replace(/\r\n?/g, '\n')).text
        .replace(/^[ \t]*(?:[-*+][ \t]+)?\[[ xX✓✔]\][ \t]*/gm, '')
        .replace(/\p{Extended_Pictographic}️?/gu, '')
        .replace(/[✓✔✗✘☐☑☒⚑⚐★☆●◐○◯]/g, '')
        .replace(/\((?:jistota|certainty|Sicherheit|etapa|stage|Phase)\s*:[^)]*\)/gi, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * A raster image data URL safe to embed (the app's check plus a clean base64
 * body); in the app's window a pooled image's address (its reference, or one
 * turned upright, image-ref.ts) of a raster image too — shown by the hydrator
 * (image-src.ts), never written into a file.
 */
export function safeImage(url: string | undefined): string | null {
    const key = url ? poolKeyOf(url) : null;
    if (key) return isSafeExcerptDataUrl(POOL_REF + poolKeyParts(key).id) ? url! : null;
    if (!url || !isSafeExcerptDataUrl(url)) return null;
    const comma = url.indexOf(',');
    return /^[A-Za-z0-9+/=\s]*$/.test(url.slice(comma + 1)) ? url : null;
}

function isPdfAttachment(a: Attachment): boolean {
    return a.mimeType === 'application/pdf';
}

/** A PDF attachment's data URL safe to embed as a download link, else null. */
function safePdf(a: Attachment): string | null {
    if (!isPdfAttachment(a) || isOriginalOnlyAttachment(a)) return null;
    // A pooled one (the app's window): its reference, when the catalog does not name another type.
    if (poolIdOf(a.dataUrl)) {
        const head = imageMetaOf(a.dataUrl)?.head;
        return !head || /^data:application\/pdf[;,]/i.test(head) ? a.dataUrl : null;
    }
    const m = /^data:application\/pdf(;[\w=.-]+)*;base64,([A-Za-z0-9+/=\s]+)$/.exec(a.dataUrl ?? '');
    return m ? `data:application/pdf;base64,${m[2].replace(/\s+/g, '')}` : null;
}

/** An excerpt as shown (turned upright), still a safe data URL. */
export function shownExcerpt(e: SourceExcerpt): string {
    return safeImage(excerptImageUrl(e)) ?? safeImage(e.dataUrl) ?? '';
}

/** The register a source is, from its title (no field holds it). */
export function registerKindOf(title: string | undefined): PersonPageRegister | null {
    const t = (title ?? '').toLowerCase();
    if (/narozen|křt|baptis|birth|christen|geburt|tauf/.test(t)) return 'birth';
    if (/oddan|sňat|marriage|marriages|trau|heirat/.test(t)) return 'marriage';
    if (/zemřel|úmrt|death|burial|sterbe|begräb|tote/.test(t)) return 'death';
    return null;
}

function genderKey(p: Person | undefined): 'm' | 'f' | 'u' {
    return p?.gender === 'male' ? 'm' : p?.gender === 'female' ? 'f' : 'u';
}

/**
 * A date as the person's card says it (formatFlexDate in the page's language,
 * spec 166 C18): "12. 3. 1860", "12 Mar 1860", "kolem 1835", "před 1798";
 * the family pages of the same set say it alike.
 */
export function personPageDate(value: string | undefined, lang: Language): string {
    if (!parseFlexDate(value)) return value?.trim() ?? '';
    return formatFlexDate(value, lang);
}

/**
 * A date to the year, its precision kept the way personPageDate words it: "1965",
 * "before 1965", "after 1965", "about 1965", "to 1965" (a period's end), "1950–1960"
 * (a period or a range across years). An occupation in the header (round 3, finding 3).
 */
export function personPageYear(value: string | undefined, lang: Language): string {
    const d = parseFlexDate(value);
    if (!d) return value?.trim() ?? '';
    if (d.end && d.end.year !== d.year) return `${d.year}–${d.end.year}`;
    if (d.end || (!d.qualifier && !d.period)) return String(d.year);
    return personPageDate(toCanonical({ qualifier: d.qualifier, year: d.year, ...(d.period ? { period: true } : {}) }), lang);
}

/** Whole years between two dates when both are exact days or both mere years; else null. */
function ageAt(birth: string | undefined, end: string | undefined): number | null {
    const b = parseFlexDate(birth);
    const e = parseFlexDate(end);
    if (!b || !e || b.qualifier || e.qualifier || b.end || e.end || b.period || e.period) return null;
    const exact = (x: typeof b) => x.day !== undefined && x.month !== undefined;
    const yearOnly = (x: typeof b) => x.month === undefined;
    if (exact(b) && exact(e)) return ageBetween(birth, end)?.years ?? null;
    if (yearOnly(b) && yearOnly(e)) return e.year >= b.year ? e.year - b.year : null;
    return null;
}

function isoDay(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * A person's life years as a card, a chip or the title of the page says them: the short form of
 * every output (lifeYears, spec 166 C19): "1798–1850", "~1798–1850", "1802–1804 – <1850" (spaced dash
 * once a side is a range), "* 1952", "† <1850".
 */
function yearsOf(p: Person): string {
    return lifeYears(p.birthDate, p.deathDate);
}

function utf8Length(s: string): number {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80) n += 1;
        else if (c < 0x800) n += 2;
        else if (c >= 0xD800 && c <= 0xDBFF) { n += 4; i++; }
        else n += 3;
    }
    return n;
}

/** By birth as everywhere (inBirthOrder: the year, month and day where known, "about 1840" before 1845). */
function sortByBirth(ids: readonly PersonId[], tree: StromData): PersonId[] {
    return inBirthOrder(tree, ids);
}

// ─── Preparing the data ─────────────────────────────────────────────────────

/** Protect the whole tree once: privacy of living people, then no research workshop; `known`: the lineages of `data`, when held. */
export function protectPersonPageTree(data: StromData, mode: PrivacyMode, now: Date, lang?: Language, known?: LineageIndex): ProtectedPersonPageTree {
    return runToEnd(protectPersonPageTreeSteps(data, mode, now, lang, known));
}

/** protectPersonPageTree in steps (src/steps.ts); `data` must not change before the last one. */
export function* protectPersonPageTreeSteps(
    data: StromData, mode: PrivacyMode, now: Date, lang?: Language, known?: LineageIndex,
): Generator<void, ProtectedPersonPageTree, void> {
    // Pages are text: "Leave out the living" leaves them out (spec 151 P2, story 4), named as "Hide names"
    // names the living, should anything still name one.
    const privacy = textPrivacyMode(mode);
    const year = now.getFullYear();
    const living = livingIdsOf(data, year);
    const omit = mode === 'omit';
    // One protection for the outputs (spec 166 K1.5): the page's row of OUTPUT_STEPS — only the living lose
    // sources, excerpts and attachments (K2.7), the research's texts name them no more than the page does
    // (spec 163 K1.4); a story's new version kept aside for the screen before the workshop goes.
    const drafts = new Set<PersonId>();
    yield;
    const tree = yield* protectForOutputSteps(data, mode, 'personPage', {
        year, living, ...(lang ? { lang } : {}),
        beforeWorkshop: (t) => { for (const p of Object.values(t.persons)) if (p.story?.draft) drafts.add(p.id); },
    });
    yield;
    const whole = known ?? (yield* buildLineagesSteps(data));
    yield;
    const lineages = omit ? yield* buildLineagesSteps(yield* omitLivingForTextSteps(data, living)) : withShownNames(whole, privacy === 'full' ? undefined : living);
    yield;
    // The lineages' names take nothing of a protected living person (spec 166 D-b).
    return { tree, privacy, living, drafts, lineages, rodLabels: rodLabels(lineages, privacy === 'full' ? undefined : living), ...(omit ? { omit: { whole } } : {}) };
}

/** The page's family: parents, partners, children, siblings (ids in the tree). */
function familyOf(tree: StromData, person: Person) {
    const parents = person.parentIds.filter(id => tree.persons[id] && !tree.persons[id].isPlaceholder);
    // §4.5: a union without a wedding date by its first child (or first event), after a dated one of that year.
    const unions = partnershipsInOrder(tree, person.partnerships.map(id => tree.partnerships[id]).filter((u): u is Partnership => !!u), person.id);
    const children = sortByBirth(person.childIds.filter(id => tree.persons[id] && !tree.persons[id].isPlaceholder), tree);
    const sibs = new Set<PersonId>();
    for (const pid of parents) for (const c of tree.persons[pid]?.childIds ?? []) {
        if (c !== person.id && tree.persons[c] && !tree.persons[c].isPlaceholder) sibs.add(c);
    }
    return { parents, unions, children, siblings: sortByBirth([...sibs], tree) };
}

/** Keep of a relative only what a page shows about them. */
function relativeView(p: Person, withEvents: boolean): Person {
    const keep: Person = {
        id: p.id, firstName: p.firstName, lastName: p.lastName, gender: p.gender, isPlaceholder: p.isPlaceholder,
        partnerships: [...p.partnerships], parentIds: [...p.parentIds], childIds: [...p.childIds],
    };
    for (const k of ['titleBefore', 'titleAfter', 'marriedSurname', 'marriedFirstName', 'primaryName', 'birthDate', 'birthPlace',
        'deathDate', 'deathPlace', 'isDeceased', 'marriageOrderManual'] as const) {
        if (p[k] !== undefined) (keep as unknown as Record<string, unknown>)[k] = p[k];
    }
    // A child's burial and marriages are rows of the parent's timeline.
    if (withEvents && p.events) {
        keep.events = p.events.filter(e => e.type === 'burial')
            .map(e => ({ id: e.id, type: e.type, ...(e.date ? { date: e.date } : {}), ...(e.place ? { place: e.place } : {}) }));
    }
    return keep;
}

function participantIds(list: readonly EventParticipant[] | undefined): PersonId[] {
    return (list ?? []).map(p => p.personId).filter((id): id is PersonId => !!id);
}

/**
 * The person's page data: the tree protected (or `ctx.protected` reused), the
 * page's people only, their sources and history; groups the tree cannot have
 * (no research) or the caller left out are dropped with their data.
 */
export function preparePersonPageData(data: StromData, opts: PersonPageOptions, ctx: PersonPageContext = {}): PersonPageData {
    const prot = ctx.protected && (ctx.protected.omit ? 'omit' : ctx.protected.privacy) === opts.privacy
        ? ctx.protected : protectPersonPageTree(data, opts.privacy, opts.now, opts.lang);
    const records = prot === ctx.protected ? ctx.records : undefined;
    const full = prot.tree;
    const id = opts.personId;
    const S = getStringsForLang(opts.lang);
    const groups: PersonPageGroups = {
        ...opts.groups,
        history: opts.groups.history && opts.research && !!ctx.history,
        // Attachments are the user's own documents: on without research too (§3.3).
        research: opts.groups.research && opts.research,
    };
    const src = full.persons[id];
    const tree: StromData = { persons: {}, partnerships: {}, sources: {} };
    if (!src) {
        return {
            personId: id, lang: opts.lang, privacy: opts.privacy, groups, research: opts.research, tree,
            living: new Set(), history: [], historyPending: false, waiting: [], answered: [], waitingOpen: 0, health: null, storyDraft: false,
            readOnly: !!ctx.readOnly, browse: !!ctx.browse, canEdit: false, marriageClash: false,
            counts: { history: 0, childEvents: 0, excerpts: 0, materials: 0, pdf: 0, sources: 0, research: 0 },
            participations: [], places: [], geo: {}, rod: null, ancestors: null,
            ...(prot.omit && prot.living.has(id) ? { omitted: true as const } : {}),
        };
    }
    const person: Person = structuredClone(src);
    // The order of the marriages as the tree before protection has it (spec 166 C16): privacy may have taken the dates.
    holdMarriageOrder(person, prot.lineages.data);
    // The person's own files only, at the person alone (data v24: StromData.media).
    for (const a of records ? records.media.get(id) ?? [] : personMedia(full, id)) {
        if (!(isPdfAttachment(a) ? groups.pdf : groups.materials)) continue;
        const own = structuredClone(a);
        own.places = own.places.filter(pl => placePersonId(pl) === id || 'sourceId' in pl);
        delete own.removed;
        (tree.media ??= {})[own.id] = own;
    }
    if (!groups.research) delete person.research;
    tree.persons[id] = person;

    const fam = familyOf(full, person);
    const named = new Set<PersonId>();
    for (const ev of person.events ?? []) participantIds(ev.participants).forEach(p => named.add(p));
    for (const u of fam.unions) {
        tree.partnerships[u.id] = structuredClone(u);
        participantIds(u.participants).forEach(p => named.add(p));
        for (const ev of u.events ?? []) participantIds(ev.participants).forEach(p => named.add(p));
        const other = u.person1Id === id ? u.person2Id : u.person1Id;
        if (other) named.add(other);
    }
    for (const pid of [...fam.parents, ...fam.siblings, ...named]) {
        if (pid !== id && full.persons[pid]) tree.persons[pid] = relativeView(full.persons[pid], false);
    }
    // A shared event's other persons (spec 085 §2): the "with …" line names them. The
    // index is the protected tree's, made once for all its pages; a living person under
    // privacy has no events there, so is never named (§2i).
    const shared = new Map<string, SharedWithLine>();
    if (person.events?.some(e => e.shareId)) {
        const hidden = (pid: PersonId): boolean => opts.privacy !== 'full' && prot.living.has(pid);
        const index = sharedIndexOf(full);
        for (const ev of person.events) {
            const line = ev.shareId ? sharedWithLine(ev, id, { data: full, index, hidden, fullNames: opts.mode === 'print' }) : null;
            if (!line) continue;
            shared.set(ev.id, line);
            for (const n of line.names) if (!tree.persons[n.personId]) tree.persons[n.personId] = relativeView(full.persons[n.personId], false);
        }
    }
    // The parents' marriage (its year is the label between them in the family tree).
    if (fam.parents.length === 2) {
        const pu = (full.persons[fam.parents[0]]?.partnerships ?? []).map(uid => full.partnerships[uid])
            .find(u => !!u && (u.person1Id === fam.parents[1] || u.person2Id === fam.parents[1]));
        if (pu && !tree.partnerships[pu.id]) {
            tree.partnerships[pu.id] = {
                id: pu.id, person1Id: pu.person1Id, person2Id: pu.person2Id, childIds: [], status: pu.status,
                ...(pu.startDate ? { startDate: pu.startDate } : {}),
            } as Partnership;
        }
    }
    for (const cid of fam.children) {
        tree.persons[cid] = relativeView(full.persons[cid], true);
        // Grandchildren: names and years for the family tree's folded row (§4.1).
        for (const gid of full.persons[cid].childIds) {
            const g = full.persons[gid];
            if (g && !g.isPlaceholder && !tree.persons[gid]) tree.persons[gid] = relativeView(g, false);
        }
        // The child's marriages and divorces (dates and places only).
        for (const uid of full.persons[cid].partnerships) {
            const u = full.partnerships[uid];
            if (!u || tree.partnerships[uid]) continue;
            tree.partnerships[uid] = {
                id: u.id, person1Id: u.person1Id, person2Id: u.person2Id, childIds: [], status: u.status,
                ...(u.startDate ? { startDate: u.startDate } : {}), ...(u.startPlace ? { startPlace: u.startPlace } : {}),
                ...(u.endDate ? { endDate: u.endDate } : {}), ...(u.endPlace ? { endPlace: u.endPlace } : {}),
            } as Partnership;
        }
    }

    // The sources the person, the person's events and marriages cite, and those the
    // person's and the couples' stories rest on (a chronicle no event cites).
    const rows = personSourceRows(full, id, S, { stories: true, person, ...(records ? { couples: records.couples.get(id) ?? [] } : {}) });
    if (groups.sources || groups.excerpts || groups.research) {
        for (const row of rows) {
            const s: Source = structuredClone(row.source);
            if (!groups.excerpts) delete s.excerpts;
            else if (s.excerpts) s.excerpts = s.excerpts.filter(e => !!safeImage(e.dataUrl));
            tree.sources![s.id] = s;
        }
    }

    // History over the protected data: a living person's places are gone with the rest.
    let history: LifelineHistoryItem[] = [];
    let historyPending = false;
    let historyNoPlace = false;
    if (ctx.history && opts.research) {
        // No place of the own: the parents' places from the whole protected tree (the page keeps a parent's
        // birth and death only); a living person under privacy gets none (the places are gone on purpose).
        const h = computePersonHistory(tree, id, ctx.history.payload, opts.lang, {
            ...(ctx.history.env ?? {}), parentsData: full, parents: opts.privacy === 'full' || !prot.living.has(id),
        });
        historyPending = h.state.kind === 'searching' || (h.state.kind === 'events' && h.state.somePending) || h.placesPending;
        if (groups.history) history = h.items;
        historyNoPlace = groups.history && h.state.kind === 'noPlace' && (opts.privacy === 'full' || !prot.living.has(id));
    }

    // The parts at others' events (spec 085 §5): the timeline's derived rows and "Godparent and
    // witness for". A living person's events are gone with the privacy; a wedding with a living
    // partner is left out here.
    const participations = derivedParticipations(full, sharedIndexOf(full), id, {
        hidden: pid => opts.privacy !== 'full' && prot.living.has(pid),
    });
    for (const part of participations) {
        for (const pid of part.subjects) if (!tree.persons[pid] && full.persons[pid]) tree.persons[pid] = relativeView(full.persons[pid], false);
    }

    // The Ancestors fan: from the whole protected tree, not the page's subset (§8.2).
    const ancestors = ancestorFanData(full, id, prot);
    const living = new Set<PersonId>([...Object.keys(tree.persons)].filter(p => prot.living.has(p as PersonId)) as PersonId[]);
    // A living grandparent in the fan is a living person of the page (the export's privacy question names them).
    // The fan's descendants only when it draws them.
    const fanBelow = ancestors && personPageFanShape({ ancestors } as PersonPageData, opts) === 'half' ? ancestors.below : null;
    for (const pid of Object.keys(ancestors?.tree.persons ?? {}) as PersonId[]) {
        if (prot.living.has(pid) && !(fanBelow?.has(pid) && !tree.persons[pid])) living.add(pid);
    }
    // The places map (§1): points from the whole protected tree, the coordinates of those places alone.
    const places = collectPersonPlacePoints(full, id, {
        living: prot.living, protect: opts.privacy !== 'full', now: opts.now.getFullYear(),
        yearText: date => personPageYear(date, opts.lang),
    });
    const geo: Record<string, PlaceGeo> = {};
    for (const pt of places) {
        const g = full.places?.[pt.placeKey];
        if (g) geo[pt.placeKey] = { lat: g.lat, lon: g.lon };
    }
    // The person's houses (spec 030 §12): from the whole protected tree, once per protected tree.
    const houseIndex = prot.houseIndex ?? (prot.houseIndex = treeHouseIndex(full));
    const houseList = houseIndex.houses.length && !opts.noHouses ? personHouses(houseIndex, id) : [];
    const page: PersonPageData = {
        personId: id, lang: opts.lang, privacy: opts.privacy, groups, research: opts.research, tree, living,
        history, historyPending: groups.research && historyPending, ...(historyNoPlace ? { historyNoPlace: true as const } : {}),
        waiting: groups.research ? [...(ctx.waiting ?? [])] : [],
        answered: groups.research ? [...(ctx.answered ?? [])] : [],
        waitingOpen: groups.research && !ctx.browse ? ctx.waitingOpen ?? 0 : 0,
        // The app's row of the check (spec 184 §4): the context decides (a research to check with, a report to read).
        health: opts.mode === 'app' && ctx.health ? ctx.health : null,
        storyDraft: groups.research && prot.drafts.has(id) && !!person.story?.text?.trim(),
        ...(ctx.changedAt ? { changedAt: ctx.changedAt } : {}),
        readOnly: !!ctx.readOnly,
        browse: !!ctx.browse,
        canEdit: opts.mode === 'app' && !!ctx.canEdit,
        // On the data as it is (the page's tree may hide a living child's birth under privacy).
        marriageClash: opts.mode === 'app' && marriageOrderClash(data, id).clash,
        counts: { history: 0, childEvents: 0, excerpts: 0, materials: 0, pdf: 0, sources: 0, research: 0 },
        participations, places, geo,
        // A lineage's name is a surname: with initials or hidden names a living person's row is left out (§3.4).
        rod: rodRowShown(opts.privacy, prot.living.has(id)) ? personRodRowValue(prot.lineages, prot.rodLabels, id, opts.lang) : null,
        ancestors,
        ...(shared.size ? { shared } : {}),
        ...(houseIndex.byAddress.size && !opts.noHouses ? { houses: { list: houseList, index: houseIndex } } : {}),
    };
    // The facts' marks and the researchers' count (spec 167 §2), on the protected tree: nothing of a person
    // the page protects or leaves out, nor of a couple with such a partner.
    const hidden = (pid: PersonId): boolean => opts.privacy !== 'full' && prot.living.has(pid);
    if (!hidden(id)) {
        const unions = fam.unions.filter(u => !hidden(u.person1Id === id ? u.person2Id : u.person1Id));
        if (opts.marks) page.marks = pageMarks(full, src, unions, opts.marks);
        if (groups.research) {
            const own: StromData = { ...full, persons: { ...full.persons, [id]: { ...src, partnerships: unions.map(u => u.id) } } };
            const counts = reliabilityCounts(own, [id], 'all', opts.marks?.options ?? { researchTree: false, originFeature: false, treeHasSources: false });
            page.sourced = { facts: counts.facts, sourced: counts.sourced };
        }
    }
    page.counts = countGroups(page);
    return page;
}

/**
 * The marks a person's page in a set draws (spec 167 §3: the set's key on its introduction lists only these):
 * the person-origin row's one pill or the facts' own (not the sex, no page shows its mark), and the facts of
 * the couples whose partner the set does not protect; none for a person the set protects or leaves out.
 * The same marks, worked out the same way, as preparePersonPageData gives the page.
 */
export function personPageSetMarks(prot: ProtectedPersonPageTree, privacy: PrivacyMode, id: PersonId, options: OutputMarkOptions): MarkStep[] {
    const full = prot.tree;
    const src = full.persons[id];
    const hidden = (pid: PersonId): boolean => privacy !== 'full' && prot.living.has(pid);
    if (!src || src.isPlaceholder || hidden(id)) return [];
    const unions = familyOf(full, src).unions.filter(u => !hidden(u.person1Id === id ? u.person2Id : u.person1Id));
    const m = pageMarks(full, src, unions, { options, mode: 'out', legend: false });
    const out: MarkStep[] = [];
    const layout = personMarksLayout(m.summary);
    if (layout.row?.step) out.push(layout.row.step);
    if (layout.atFacts) for (const [fact, mark] of m.person) if (fact !== 'sex') out.push(mark);
    for (const marks of m.unions.values()) out.push(...marks.values());
    return out;
}

/** The marks of a page's person and of the couples it shows (spec 167 §2). */
function pageMarks(tree: StromData, person: Person, unions: readonly Partnership[], m: PersonPageMarksOptions): PersonPageMarks {
    const byFact = (list: readonly { fact: string; mark: FactMark }[]): Map<string, FactMark> => new Map(list.map(x => [x.fact, x.mark]));
    const u = new Map<PartnershipId, Map<string, FactMark>>();
    for (const ps of unions) {
        const marks = byFact(partnershipFactMarks(tree, ps, m.options));
        if (marks.size) u.set(ps.id, marks);
    }
    return {
        mode: m.mode, legend: m.legend, research: m.options.originFeature,
        person: byFact(personFactMarks(tree, person, m.options)), unions: u,
        summary: personOriginSummary(tree, person, m.options),
    };
}

/** The protected tree's houses with history as outputs show them and their events (spec 030 §13), once per tree. */
export function protectedHouseOutputs(prot: ProtectedPersonPageTree, now: Date): HouseOutputs {
    if (prot.houseOutputs) return prot.houseOutputs;
    return (prot.houseOutputs = houseOutputs(prot.tree, protectedHouseIndex(prot).houses, now));
}

/** The protected tree's houses and the house of each address (spec 030 §12), once per tree. */
export function protectedHouseIndex(prot: ProtectedPersonPageTree): TreeHouseIndex {
    return prot.houseIndex ?? (prot.houseIndex = treeHouseIndex(prot.tree));
}

/** Of an ancestor only what the fan draws: names, dates, sex and the links to the known parents. */
function ancestorView(p: Person, known: (id: PersonId) => boolean): Person {
    const parentIds = p.parentIds.filter(known);
    const keep: Person = {
        id: p.id, firstName: p.firstName, lastName: p.lastName, gender: p.gender, isPlaceholder: p.isPlaceholder,
        partnerships: [], parentIds, childIds: [],
    };
    for (const k of ['titleBefore', 'titleAfter', 'marriedSurname', 'marriedFirstName', 'primaryName', 'birthDate', 'deathDate', 'isDeceased', 'marriageOrderManual'] as const) {
        if (p[k] !== undefined) (keep as unknown as Record<string, unknown>)[k] = p[k];
    }
    const rel = parentIds.filter(pid => p.parentRelTypes?.[pid] && p.parentRelTypes[pid] !== 'biological');
    if (rel.length) keep.parentRelTypes = Object.fromEntries(rel.map(pid => [pid, p.parentRelTypes![pid]]));
    return keep;
}

/**
 * The Ancestors fan's people (§8.2, §8.6): the person and the known
 * ancestors up to the fan's rings; a stand-in ("?") parent counts as unknown.
 * Null when not one parent is known.
 */
function ancestorFanData(full: StromData, id: PersonId, lines?: { lineages: LineageIndex; rodLabels: ReadonlyMap<RodId, string> }): PersonPageAncestors | null {
    const known = (pid: PersonId) => !!full.persons[pid] && !full.persons[pid].isPlaceholder;
    const persons: Record<string, Person> = {};
    let ring: PersonId[] = [id];
    persons[id] = ancestorView(full.persons[id], known);
    for (let g = 1; g <= PERSON_PAGE_FAN_GENERATIONS && ring.length; g++) {
        const next: PersonId[] = [];
        for (const pid of ring) {
            for (const parent of persons[pid].parentIds) {
                if (persons[parent]) continue;
                persons[parent] = ancestorView(full.persons[parent], known);
                next.push(parent);
            }
        }
        ring = next;
    }
    const partnerships: Record<string, Partnership> = {};
    descendantFanData(full, id, persons, partnerships);
    const tree: StromData = { persons: persons as StromData['persons'], partnerships: partnerships as StromData['partnerships'] };
    const model = buildFanModel(tree, id, { generations: PERSON_PAGE_FAN_GENERATIONS, shape: 'two', descGenerations: PERSON_PAGE_FAN_DESC_GENERATIONS });
    const shown = new Set<PersonId>();
    for (const s of model?.sectors ?? []) if (s.person) shown.add(s.person.id);
    // The two-way fan only with a child (partners alone are no descendants).
    let descGens = 0;
    for (const s of model?.desc ?? []) if (s.person && s.kind === 'desc') descGens = Math.max(descGens, s.depth);
    const below = new Set<PersonId>();
    if (descGens) for (const s of model?.desc ?? []) if (s.person && s.person.id !== id) below.add(s.person.id);
    if (!shown.size) return null;
    return {
        tree, count: shown.size, descCount: below.size, descGens, below,
        ...(lines ? { lineages: lines.lineages, rodLabels: lines.rodLabels } : {}),
    };
}

/**
 * The two-way fan's people below the centre (1. 12. 2026): three generations
 * of descendants with their partners and the unions between them (names,
 * dates, sex, the unions' dates for their order), added to the fan's tree.
 */
function descendantFanData(full: StromData, id: PersonId, persons: Record<string, Person>, partnerships: Record<string, Partnership>): void {
    const known = (pid: PersonId) => !!full.persons[pid] && !full.persons[pid].isPlaceholder;
    const viewOf = (pid: PersonId): Person => (persons[pid] ??= ancestorView(full.persons[pid], () => false));
    let ring: PersonId[] = [id];
    for (let d = 0; d < PERSON_PAGE_FAN_DESC_GENERATIONS && ring.length; d++) {
        const next: PersonId[] = [];
        for (const pid of ring) {
            const src = full.persons[pid];
            const view = viewOf(pid);
            for (const uid of src.partnerships ?? []) {
                const u = full.partnerships[uid];
                if (!u || partnerships[uid]) continue;
                const partnerId = u.person1Id === pid ? u.person2Id : u.person1Id;
                partnerships[uid] = {
                    id: u.id, person1Id: u.person1Id, person2Id: u.person2Id, status: u.status,
                    childIds: u.childIds.filter(c => !!full.persons[c]),
                    ...(u.startDate ? { startDate: u.startDate } : {}), ...(u.endDate ? { endDate: u.endDate } : {}),
                };
                view.partnerships.push(uid);
                if (full.persons[partnerId] && partnerId !== pid) viewOf(partnerId).partnerships.push(uid);
            }
            for (const cid of src.childIds ?? []) {
                if (!full.persons[cid] || view.childIds.includes(cid)) continue;
                view.childIds.push(cid);
                if (persons[cid]) continue;
                persons[cid] = ancestorView(full.persons[cid], known);
                next.push(cid);
            }
        }
        ring = next;
    }
}

function countGroups(page: PersonPageData): PersonPageGroupCounts {
    const person = page.tree.persons[page.personId];
    const points = computePersonLifeline(page.tree, page.personId, { childEvents: true });
    const sources = Object.values(page.tree.sources ?? {});
    return {
        history: page.history.length,
        childEvents: page.groups.childEvents
            ? personPageTimeline(points, [], { childEvents: true, history: false, living: false })
                .reduce((n, s) => n + s.rows.filter(r => r.kind === 'kid').length, 0)
            : 0,
        excerpts: sources.reduce((n, s) => n + (s.excerpts?.length ?? 0), 0),
        materials: personMedia(page.tree, page.personId).filter(a => !isPdfAttachment(a) && !!safeImage(a.dataUrl) && !isOriginalOnlyAttachment(a)).length
            // The couples' photos (spec 107 §8).
            + (page.groups.materials ? (person?.partnerships ?? []).filter(id => !!safeImage(page.tree.partnerships[id]?.photo)).length : 0),
        pdf: personMedia(page.tree, page.personId).filter(a => !!safePdf(a)).length,
        sources: page.groups.sources ? sources.length : 0,
        research: researchItems(page, page.lang).count + researchIdCount(page),
    };
}

/** Research ids the researchers' section would list (source refn, ids in the story and notes). */
function researchIdCount(page: PersonPageData): number {
    if (!page.groups.research) return 0;
    const person = page.tree.persons[page.personId];
    const ids = new Set<string>();
    if (page.groups.sources) for (const s of Object.values(page.tree.sources ?? {})) if (s.refn) ids.add(s.refn);
    const stories = [person?.story, ...(person ? coupleStories(page.tree, person) : []).map(u => u.story)];
    for (const st of stories) {
        if (!st?.text?.trim()) continue;
        for (const t of [st.text, ...(st.facts ?? [])]) stripResearchIds(t).ids.forEach(id => ids.add(id));
    }
    if (person?.notes) stripResearchIds(person.notes).ids.forEach(id => ids.add(id));
    return ids.size;
}

// ─── Timeline (§3.1) ────────────────────────────────────────────────────────

export type PersonPageTimelineRow =
    | { kind: 'own'; point: LifelinePoint; merged?: LifelinePoint }
    | { kind: 'kid'; point: LifelinePoint; merged?: LifelinePoint }
    | { kind: 'hist'; item: LifelineHistoryItem };

export interface PersonPageTimelineSegment {
    key: 'before' | 'married' | 'after';
    /** A titled segment (there is a marriage, or it is the time after death). */
    titled: boolean;
    /** The first union never was a marriage (spec 166 X2): "before the relationship", not "before marriage". */
    unmarried?: boolean;
    from: number;
    to: number;
    rows: PersonPageTimelineRow[];
}

export interface PersonPageTimelineOptions {
    /** Rows of the children's events. */
    childEvents: boolean;
    /** Rows of the history layer. */
    history: boolean;
    /** A living person has no "after death". */
    living: boolean;
}

function rowYear(r: PersonPageTimelineRow): number {
    return r.kind === 'hist' ? r.item.year : r.point.year;
}

/**
 * The page's timeline: birth + baptism (within a year) and death + burial
 * become one row each (a child's death and burial too); history items are
 * single rows after the person's rows of their year; the rows split into
 * "before marriage" (< the first marriage's year), "married" (to the death
 * year inclusive) and "after death" (> the death year). Without a marriage
 * the one segment before has no title; empty segments are left out.
 */
/** A segment's title: "before marriage", or "before the relationship" when the first union never was a marriage (spec 166 X2). */
function segTitle(P: Pick<S['personPage'], 'seg' | 'segRel'>, s: PersonPageTimelineSegment): string {
    return s.unmarried && s.key !== 'after' ? P.segRel[s.key] : P.seg[s.key];
}

export function personPageTimeline(
    points: readonly LifelinePoint[], layer: readonly LifelineHistoryItem[], opts: PersonPageTimelineOptions,
): PersonPageTimelineSegment[] {
    const own: PersonPageTimelineRow[] = [];
    const used = new Set<LifelinePoint>();
    const birth = points.find(p => p.kind === 'birth');
    const death = points.find(p => p.kind === 'death');
    const baptism = birth && points.find(p => p.kind === 'event' && p.eventType === 'baptism'
        && Math.abs(p.year - birth.year) <= 1);
    const burial = death && points.find(p => p.kind === 'event' && p.eventType === 'burial'
        && p.year >= death.year && p.year - death.year <= 1);
    if (baptism) used.add(baptism);
    if (burial) used.add(burial);
    const kidBurials = new Map<string, LifelinePoint>();
    for (const p of points) {
        if (p.kind === 'childEvent' && p.childEvent === 'burial' && p.relatedId) kidBurials.set(p.relatedId, p);
    }
    for (const p of points) {
        if (used.has(p)) continue;
        if (p.kind === 'childEvent') {
            if (!opts.childEvents) continue;
            if (p.childEvent === 'death' && p.relatedId) {
                const b = kidBurials.get(p.relatedId);
                if (b && b.year >= p.year && b.year - p.year <= 1) {
                    used.add(b);
                    own.push({ kind: 'kid', point: p, merged: b });
                    continue;
                }
            }
            own.push({ kind: 'kid', point: p });
            continue;
        }
        if (p === birth && baptism) own.push({ kind: 'own', point: p, merged: baptism });
        else if (p === death && burial) own.push({ kind: 'own', point: p, merged: burial });
        else own.push({ kind: 'own', point: p });
    }
    // A merged child's burial may have been pushed before its death was seen.
    const ownRows = own.filter(r => !(r.kind === 'kid' && used.has(r.point)));

    const hist = opts.history ? layer : [];
    const rows: PersonPageTimelineRow[] = interleaveHistory(ownRows.map(rowYear), hist.map(i => i.year))
        .map(slot => ('point' in slot ? ownRows[slot.point] : { kind: 'hist', item: hist[slot.group] } as PersonPageTimelineRow));

    const marriageYear = points.filter(p => p.kind === 'marriage').map(p => p.year).sort((a, b) => a - b)[0];
    const firstUnions = points.filter(p => p.kind === 'marriage' && p.year === marriageYear);
    const unmarried = firstUnions.length > 0 && firstUnions.every(p => p.unmarried);
    const deathYear = !opts.living && death ? death.year : undefined;
    const segOf = (y: number): PersonPageTimelineSegment['key'] => {
        if (deathYear !== undefined && y > deathYear) return 'after';
        if (marriageYear !== undefined && y >= marriageYear) return 'married';
        return 'before';
    };
    const out: PersonPageTimelineSegment[] = [];
    for (const r of rows) {
        const key = segOf(rowYear(r));
        let seg = out[out.length - 1];
        if (!seg || seg.key !== key) {
            seg = { key, titled: key !== 'before' || marriageYear !== undefined, ...(unmarried && key !== 'after' ? { unmarried: true } : {}),
                from: rowYear(r), to: rowYear(r), rows: [] };
            out.push(seg);
        }
        seg.rows.push(r);
        seg.to = Math.max(seg.to, rowYear(r));
    }
    return out;
}

// ─── Rendering ──────────────────────────────────────────────────────────────

interface Ctx {
    page: PersonPageData;
    opts: PersonPageOptions;
    S: S;
    P: PP;
    app: boolean;
    tree: StromData;
    person: Person;
    /** Main excerpts already placed: source id → the anchor of their row. */
    mainEx: Map<string, { anchor: string; label: string }>;
    /** Research ids met in texts. */
    ids: Set<string>;
    /** The file's images, each embedded once (null in the window and in print). */
    imgs: Map<string, ImgEntry> | null;
    /** The gallery's images in order (the file's light boxes follow it). */
    gal: GalleryItem[];
    /** An image's place in the gallery (1-based): the timeline's link into the light box. */
    galIndex: Map<string, number>;
    /** The places the page's Places section names (placeKey): a place in the text leads there. */
    placeKeys: Set<string>;
    /** Ids of the timeline's rows given out so far (one row per chart anchor). */
    anchors: Set<string>;
    /** The life chart's input (§2), null when the chart is not drawn. */
    chart: LifeChartInput | null;
    /** Set by the family book's print blocks only: rows without folds, the people around only when asked. */
    book?: { people: boolean };
    /** The page's record excerpts, for the set's image registry (built on first use). */
    clips?: Set<string>;
    /** How the timeline's rows say the relation to the person (spec 164 §12), set with the rows. */
    kin?: KinRowCtx;
    /** The facts already marked (spec 167 §2: one mark per fact, where the page first names it): `p:<fact>`, `u:<union>:<fact>`. */
    marked: Set<string>;
    /** The marks drawn so far, for the legend. */
    marksShown: MarkStep[];
}

interface ImgEntry {
    n: number;
    src: string;
    /** "1200 / 900" from the image's header, for the box it paints. */
    ratio: string | null;
}

function isOpen(c: Ctx, key: string): boolean {
    return !!c.opts.open?.has(key);
}

/** The family pages' set links of the page (spec 026 §0.8), or null. */
function setLinksOf(opts: PersonPageOptions): PersonPageSetLinks | null {
    return typeof opts.links === 'object' && opts.links.mode === 'set' ? opts.links : null;
}

/** Are the page's links between the pages of a set (either form)? */
function inSet(c: Ctx): boolean {
    return c.opts.links === 'set' || !!setLinksOf(c.opts);
}

/** The slug of a person's page in a set: the set's own (spec 026 §0.6), else the file name without .html. */
function slugOf(c: Ctx, pid: PersonId): string {
    return setLinksOf(c.opts)?.personSlug.get(pid) ?? personPageFileName({ ...c.page, personId: pid }).replace(/\.html$/, '');
}

/** May a person's name lead to their page? */
function linkable(c: Ctx, pid: PersonId | undefined): pid is PersonId {
    if (!pid || pid === c.page.personId || !c.tree.persons[pid]) return false;
    if (c.opts.links === 'app') return c.opts.mode === 'app';
    const set = setLinksOf(c.opts);
    if (c.opts.links === 'set' || set) {
        if (!(set ? set.personSlug.has(pid) : c.opts.setMembers?.has(pid))) return false;
        // A living relative under privacy is never a link.
        return !(c.page.privacy !== 'full' && c.page.living.has(pid));
    }
    return false;
}

/**
 * A link to another page of the set (spec 026 §0.8): an anchor in the file,
 * a button the window opens the page by (`data-sp-open="person:{id}"`).
 */
function setLinkHtml(c: Ctx, cls: string, target: { person: PersonId } | { family: PartnershipId } | { rod: RodId }, inner: string, attrs = ''): string {
    const [kind, id] = 'person' in target ? ['person', target.person] : 'family' in target ? ['family', target.family] : ['rod', target.rod];
    if (c.app && setLinksOf(c.opts)) return `<button type="button" class="${cls}" data-sp-open="${kind}:${esc(id)}"${attrs}>${inner}</button>`;
    const set = setLinksOf(c.opts);
    const slug = 'person' in target ? slugOf(c, target.person)
        : 'family' in target ? set?.familySlug?.get(target.family) ?? '' : set?.rodSlug?.get(target.rod) ?? '';
    return `<a class="${cls}" href="#${esc(slug)}"${attrs}>${inner}</a>`;
}

function personLink(c: Ctx, nameHtmlStr: string, pid: PersonId | undefined): string {
    if (!linkable(c, pid)) return nameHtmlStr;
    if (inSet(c)) return setLinkHtml(c, 'pp-link', { person: pid }, nameHtmlStr);
    return `<button type="button" class="pp-link" data-pp-person="${esc(pid)}">${nameHtmlStr}</button>`;
}

/**
 * A place in the text. Window: a button (the window scrolls to the Places
 * section and selects the place there, or opens the app's map, §1.6). File:
 * an anchor to the Places section when it names the place, else text.
 */
function placeLink(c: Ctx, place: string | undefined): string {
    const p = place?.trim();
    if (!p) return '';
    if (c.app && c.opts.links === 'app') return `<button type="button" class="pp-link" data-pp-place="${esc(p)}">${esc(p)}</button>`;
    const key = placeKey(p);
    if (!c.app && key && c.placeKeys.has(key)) {
        return `<a class="pp-link pp-place-link" href="#pp-sec-places" data-pp-to-place="${esc(key)}">${esc(p)}</a>`;
    }
    return esc(p);
}

/**
 * A link to a house of the tree (spec 030 §12): a button the window opens the
 * house page by (`data-pp-house`), an anchor to the house's page in a set
 * that has it (a button `data-sp-open` in the set's window), else null.
 */
function houseLinkHtml(c: Ctx, id: HouseId, inner: string, title: string, section?: 'story'): string | null {
    const attrs = ` title="${esc(title)}"`;
    if (c.app && c.opts.links === 'app') {
        const sec = section ? ` data-pp-house-sec="${section}"` : '';
        return `<button type="button" class="pp-link pp-house-link" data-pp-house="${esc(id)}"${sec}${attrs}>${inner}</button>`;
    }
    const slug = setLinksOf(c.opts)?.houseSlug?.get(id);
    if (!slug) return null;
    if (c.app) return `<button type="button" class="pp-link pp-house-link" data-sp-open="page:${esc(slug)}"${attrs}>${inner}</button>`;
    return `<a class="pp-link pp-house-link" href="#${esc(slug)}"${attrs}>${inner}</a>`;
}

/** An event's address: the link to its house when it is a house of the tree (spec 030 §12), else text. */
function houseAddressHtml(c: Ctx, place: string | undefined, address: string): string {
    const index = c.page.houses?.index;
    const id = index ? houseOfAddress(index, place, address) : null;
    const house = id ? index!.houses.find(h => h.id === id) : undefined;
    if (!house) return esc(address);
    return houseLinkHtml(c, house.id, esc(houseLabel(address)), c.S.houses.integration.houseTip(house.text)) ?? esc(address);
}

/** The Places section's row "Houses" (spec 030 §12): the person's houses with the years there; '' without one. */
function housesRowHtml(c: Ctx): string {
    const list = c.page.houses?.list ?? [];
    if (!list.length) return '';
    const I = c.S.houses.integration;
    const items = list.map(h => {
        const years = h.from === undefined ? '' : h.from === h.to ? String(h.from) : `${h.from}–${h.to}`;
        const link = houseLinkHtml(c, h.id, esc(I.houseLink(houseLabel(h.text))), `${h.town} ${h.text}`);
        const what = link ? `${esc(h.town)} ${link}` : esc(`${h.town} ${houseLabel(h.text)}`);
        return `<li class="pp-house">${what}${years ? ` <span class="pp-house-y">${esc(years)}</span>` : ''}</li>`;
    }).join('');
    return `<div class="pp-houses"><span class="pp-houses-k">${esc(I.ppHouses)}</span><ul class="pp-houses-list">${items}</ul></div>`;
}

/** ` id="…"` for the first timeline row of a chart anchor ('' when given out already). */
function anchorAttr(c: Ctx, id: string): string {
    if (!id || c.anchors.has(id)) return '';
    c.anchors.add(id);
    return ` id="${esc(id)}"`;
}

function nameOf(c: Ctx, pid: PersonId | undefined): string {
    const p = pid ? c.tree.persons[pid] : undefined;
    return p ? shownNameOrEmpty(p) : '';
}

function extLink(url: string | undefined, label: string): string {
    const href = safeHttpUrl(url);
    if (!href) return '';
    return `<a href="${esc(href)}" rel="noopener noreferrer" target="_blank">${esc(label)} ↗</a>`;
}

/** A fold: a button + region in the window, <details> in the file. */
function fold(c: Ctx, o: {
    key: string; id: string; cls: string; head: string; heading?: boolean; after?: string; body: string; detailsOpen?: boolean;
    /** Open until folded (the window's open set then holds the key while it is closed). */
    defaultOpen?: boolean;
}): string {
    const open = o.defaultOpen ? !isOpen(c, o.key) : isOpen(c, o.key) || !!o.detailsOpen;
    const h = (inner: string) => (o.heading ? `<h2 class="pp-fold-h">${inner}</h2>` : inner);
    if (c.app) {
        const btn = `<button type="button" class="pp-disc" aria-expanded="${open}" aria-controls="${o.id}-body" data-pp-toggle="${esc(o.key)}"`
            + `${o.defaultOpen ? ' data-pp-fold-default="open"' : ''}>${o.head}</button>`;
        return `<div class="pp-coll ${o.cls}" id="${o.id}">${h(btn)}${o.after ?? ''}`
            + `<div class="pp-fold-body" id="${o.id}-body"${open ? '' : ' hidden'}>${o.body}</div></div>`;
    }
    return `<details class="pp-coll ${o.cls}" id="${o.id}"${open ? ' open' : ''}>`
        + `<summary class="pp-disc">${h(`<span class="pp-sum-main">${o.head}</span>`)}${o.after ?? ''}</summary>`
        + `<div class="pp-fold-body">${o.body}</div></details>`;
}

function foldState(closed: string, open: string): string {
    return `<span class="pp-fold-state"><span class="pp-st-closed">${esc(closed)}</span><span class="pp-st-open">${esc(open)}</span></span>`;
}

// ── Research items (also counted for the export dialog) ──

interface ResearchItems {
    conflicts: string[];
    tips: string[];
    pending: string[];
    hypotheses: string[];
    /** "Backed by sources: 3 of 5 facts" ('' = the person has no facts); each fact's mark stands at the fact (spec 167 §2). */
    sourced: string;
    count: number;
    /** Open conflicts about the birth / the death. */
    differsBirth: boolean;
    differsDeath: boolean;
}

const BIRTH_FACTS = new Set(['BIRT', 'CHR', 'BAPM']);
const DEATH_FACTS = new Set(['DEAT', 'BURI', 'CREM']);

function factLabel(S: S, fact: string): string {
    const t = S.events.types;
    switch (fact) {
        case 'BIRT': return t.birth;
        case 'CHR': case 'BAPM': return t.baptism;
        case 'DEAT': return t.death;
        case 'BURI': return t.burial;
        case 'MARR': return S.personSources.citeUnion(null);
        default: return fact;
    }
}

function sourceByRef(tree: StromData, ref: string): Source | undefined {
    const all = tree.sources ?? {};
    return all[ref] ?? Object.values(all).find(s => s.refn === ref);
}

function researchItems(page: PersonPageData, lang: Language, c?: Ctx): ResearchItems {
    const S = getStringsForLang(lang);
    const P = S.personPage;
    const out: ResearchItems = { conflicts: [], tips: [], pending: [], hypotheses: [], sourced: '', count: 0, differsBirth: false, differsDeath: false };
    if (!page.groups.research) return out;
    const person = page.tree.persons[page.personId];
    if (!person) return out;
    // A link into the research: the mark of the link it launches (RESEARCH_LINK_MARKS) at the end
    // (12 px, its meaning on the title and the spoken name). A conflict is decided there, anything else reviewed.
    const act = (kind: 'research:open' | 'research:find' | 'research:claims' | 'research:fix', arg: string | undefined, label: string, mark: ResearchActionMark) =>
        c && c.app && !page.readOnly
            ? ` <button type="button" class="pp-act" data-pp-action="${kind}"${arg ? ` data-pp-arg="${esc(arg)}"` : ''}`
                + (mark === 'none' ? `>${esc(label)}`
                    : ` aria-label="${esc(`${label}, ${S.research.opensInResearchSr}`)}">${esc(label)}`
                        + `<span class="pp-open-mark" title="${esc(S.research.opensInResearchTitle)}" aria-hidden="true">${researchOpenSvg(12)}</span>`)
                + '</button>'
            : '';
    for (const k of person.research?.conflicts ?? []) {
        if (k.status !== 'open' || c?.opts.conflictSettled?.(k.id)) continue;
        if (BIRTH_FACTS.has(k.fact)) out.differsBirth = true;
        if (DEATH_FACTS.has(k.fact)) out.differsDeath = true;
        const values = k.values.map(v => {
            const value = esc(stripResearchIds(v.value).text);
            const titles = (v.sourceIds ?? []).map(sid => sourceByRef(page.tree, sid)?.title).filter((t): t is string => !!t);
            return titles.length ? esc(P.accordingTo('\u0000', titles.join(', '))).replace('\u0000', value) : value;
        });
        const title = stripResearchIds(k.title || factLabel(S, k.fact)).text;
        const here = !!k.id && !!c?.opts.claimsDecidable?.(k.id);
        out.conflicts.push(`<strong>${esc(title)}:</strong> ${values.join(', ')}${here
            ? act('research:claims', k.id, P.decideClaims, 'none')
            : act('research:open', k.id, P.openResearch, researchLinkMark('conflict', { conflictDo: 'decide' }))}`);
    }
    // A decided conflict whose decision differs from the person's fact (spec 196 K1.2 §6): the window offers to
    // correct it in the dialog (no mark, it stays in the app). Not a "differs" mark of the facts (open ones only).
    for (const k of person.research?.conflicts ?? []) {
        if (k.status !== 'decided' || !k.id) continue;
        // A working offer, not a fact of the person: the app's window only (a saved page never).
        const fix = c?.app ? c.opts.fixOffer?.(k.id) : null;
        if (!fix) continue;
        const title = stripResearchIds(k.title || factLabel(S, k.fact)).text;
        out.conflicts.push(`<strong>${esc(title)}:</strong> ${esc(P.decidedDiffers(fix.to, fix.now || S.conflict.fixMissing))}${act('research:fix', k.id, P.fixFact, 'none')}`);
    }
    for (const item of page.history) {
        if (!item.tip) continue;
        const kind = S.history.kinds[item.ev.kind] ?? item.ev.kind;
        out.tips.push(`<strong>${esc(item.yearLabel ?? String(item.year))} · ${esc(kind)}:</strong> <span${item.tipLang && item.tipLang !== lang ? ` lang="${esc(item.tipLang)}"` : ''}>${esc(stripResearchIds(item.tip).text)}</span>`);
    }
    if (page.historyPending) out.pending.push(esc(P.historyPending));
    // Into the overview's "Awaiting action", narrowed to the person (spec 150 K2.3): it stays in the app, no mark.
    if (c && c.app && page.waitingOpen > 0) {
        out.pending.push(`<button type="button" class="pp-act pp-waiting-open" data-pp-action="research:waiting">${esc(P.waitingOpen(page.waitingOpen))}</button>`);
    }
    for (const w of page.waiting) {
        // "Answer" through the bridge (spec 185 §1): the form in the app, no mark; only in the app's window.
        const answer = w.answer && c && c.app && !page.readOnly && !page.browse
            ? ` <button type="button" class="pp-act" data-pp-action="research:answer" data-pp-arg="${esc(w.id)}">${esc(S.live.waitingTask.answer)}</button>`
            : '';
        out.pending.push(`${esc(P.waiting)} ${esc(stripResearchIds(w.what).text)}${ppTaskCode(w.id, !!c?.app, S.live.waitingTask.taskNo)}${answer}`);
    }
    // Answered, waiting for the agent (spec 185 §4): in the app "Edit answer" · "Take back" and the answer under it;
    // a saved page only the row.
    for (const a of page.answered) {
        const T = S.live.waitingTask;
        const acts = a.edit && c && c.app && !page.readOnly && !page.browse
            ? ` <button type="button" class="pp-act" data-pp-action="research:answer-edit" data-pp-arg="${esc(a.id)}">${esc(T.answerEdit)}</button>`
                + (a.undo ? ` <button type="button" class="pp-act" data-pp-action="research:answer-undo" data-pp-arg="${esc(a.id)}">${esc(T.answerUndo)}</button>` : '')
            : '';
        const text = c && c.app ? `<span class="pp-answer">${esc(a.text)}</span>` : '';
        out.pending.push(`${esc(T.answeredTitle)}: ${esc(stripResearchIds(a.what).text)}${ppTaskCode(a.id, !!c?.app, S.live.waitingTask.taskNo)}${acts}${text}`);
    }
    if (page.storyDraft) out.pending.push(esc(P.storyDraft));
    const edge = person.research?.edge;
    if (edge && edge.scope !== 'done' && edge.missing in P.edgeMissing) {
        out.pending.push(`${esc(P.edgeMissing[edge.missing as keyof PP['edgeMissing']])}${act('research:find', undefined, P.findSource, researchLinkMark('review'))}`);
    }
    for (const h of person.research?.hypotheses ?? []) {
        if (h.status && h.status !== 'open') continue;
        const note = h.note ? ` — ${esc(stripResearchIds(h.note).text)}` : '';
        out.hypotheses.push(`<strong>${esc(stripResearchIds(h.title).text)}</strong>${note}${h.id ? act('research:open', h.id, P.openResearch, researchLinkMark('review')) : ''}`);
    }
    // The person's facts and how many cite a source, as the statistics count them (reliabilityCounts, spec 167 §6);
    // only once the person cites a source or a fact has a mark: else "0 of 1" on every page.
    const anySource = Object.keys(page.tree.sources ?? {}).length > 0;
    if (page.sourced?.facts && (anySource || (page.marks?.person.size ?? 0) > 0)) {
        out.sourced = esc(P.research.sourced(page.sourced.sourced, page.sourced.facts));
    }
    out.count = out.conflicts.length + out.tips.length + out.pending.length + out.hypotheses.length + (out.sourced ? 1 : 0);
    return out;
}

// ── The facts' marks (spec 167 §2) ──

/**
 * A fact's mark where the page names it first ('' when it has none, the page draws no marks, or the
 * fact was marked already): the person's (`uid` absent; none while the origin row's one pill stands
 * for all of them) or a couple's. In the window a button with its status tip (`inert`: a span, inside
 * another button), in an output an inert span with the whole sentence as its title.
 */
function factMarkAt(c: Ctx, fact: string, uid?: PartnershipId, inert = false): string {
    const m = c.page.marks;
    if (!m) return '';
    if (!uid && personMarksLayout(m.summary).atFacts === false) return '';
    const mark = uid ? m.unions.get(uid)?.get(fact) : m.person.get(fact);
    const key = uid ? `u:${uid}:${fact}` : `p:${fact}`;
    if (!mark || c.marked.has(key)) return '';
    c.marked.add(key);
    c.marksShown.push(mark);
    const where = m.mode !== 'app' ? { out: true }
        : inert ? { inert: true }
        : uid ? { partnershipId: uid } : { personId: c.person.id };
    return factMarkHtml(mark, { lang: c.page.lang, research: m.research, fact, ...where });
}

/** Elements without an end tag (a value's HTML may hold one). */
const VOID_TAGS = new Set(['br', 'img', 'wbr', 'input', 'hr']);

/** Where the last word of a value's HTML starts: its last element (a link of a place), else its last word of text. */
function lastWordStart(html: string): number {
    if (html.endsWith('>')) {
        const tags = [...html.matchAll(/<\/?([a-zA-Z][\w-]*)\b[^>]*>/g)];
        let depth = 0;
        for (let i = tags.length - 1; i >= 0; i--) {
            const t = tags[i];
            if (VOID_TAGS.has(t[1].toLowerCase()) || t[0].endsWith('/>')) {
                if (depth === 0) return t.index ?? 0;
                continue;
            }
            depth += t[0].startsWith('</') ? 1 : -1;
            if (depth === 0) return t.index ?? 0;
        }
        return 0;
    }
    const after = html.lastIndexOf('>') + 1;
    const tail = html.slice(after);
    // A double surname may break after its hyphen: only its last part stays with the mark.
    const at = Math.max(tail.lastIndexOf(' ') + 1, tail.lastIndexOf('\u00a0') + 1, tail.lastIndexOf('&nbsp;') >= 0 ? tail.lastIndexOf('&nbsp;') + 6 : 0,
        tail.lastIndexOf('-') + 1, tail.lastIndexOf('\u2010') + 1);
    return after + at;
}

/**
 * A name's long words with their last four letters held together (`.pp-we`): a surname wider than its place
 * breaks as "…berge|rová", never "…bergerov|á". `html`: an escaped name, its tags (the note's spans) untouched.
 */
export function wordEndsHtml(html: string): string {
    return html.replace(/<[^>]*>|&[^;\s]+;|[\p{L}\p{M}]{12,}/gu, (m) => {
        if (m[0] === '<' || m[0] === '&') return m;
        const end = /(?:\p{L}\p{M}*){4}$/u.exec(m);
        return end ? `${m.slice(0, end.index)}<span class="pp-we">${end[0]}</span>` : m;
    });
}

/**
 * A value and its mark as one unbreakable whole (spec 167 §2, `.pp-nw`): the value's last word (or its
 * last link) and the pill never part; the whole moves to the next line when it does not fit. `cls`: the
 * whole's class (the book's `.book-nw`); `between`: what stands between the value and the mark (the book's
 * source references), glued with them.
 */
export function glueMark(valueHtml: string, markHtml: string, opts: { cls?: string; between?: string } = {}): string {
    const between = opts.between ?? '';
    if (!markHtml) return valueHtml + between;
    const at = lastWordStart(valueHtml);
    const last = valueHtml.slice(at);
    // A wrapping span (a place's "· …", a name's note): the mark goes to the last word inside it.
    const wrap = /^(<span\b[^>]*>)([\s\S]*)<\/span>$/.exec(last);
    if (wrap && wrap[2] && !/^\s*$/.test(wrap[2])) return `${valueHtml.slice(0, at)}${wrap[1]}${glueMark(wrap[2], markHtml, opts)}</span>`;
    return `${valueHtml.slice(0, at)}<span class="${opts.cls ?? 'pp-nw'}">${last}${between}${markHtml}</span>`;
}

/** The person-origin row under the header's facts: the words of the person card's row, its one pill when all facts share it. */
function originRowHtml(c: Ctx): string {
    const m = c.page.marks;
    if (!m) return '';
    const row = personMarksLayout(m.summary, c.page.lang).row;
    if (!row) return '';
    let pill = '';
    if (row.step) {
        pill = originRowPillHtml(m.summary, row.step, {
            lang: c.page.lang, research: m.research, ...(m.mode === 'app' ? { personId: c.person.id } : { out: true }),
        });
        if (pill) c.marksShown.push(row.step);
    }
    return `<p class="pp-origin">${pill}${esc(row.text)}</p>`;
}

/** The fact a timeline row is of, when it is the person's own or one of the person's couples' (none: no mark). */
function pointFact(c: Ctx, pt: LifelinePoint): { fact: string; uid?: PartnershipId } | null {
    switch (pt.kind) {
        case 'birth': return { fact: 'birth' };
        case 'death': return { fact: 'death' };
        case 'event': return pt.eventId && eventOf(c, pt) ? { fact: `event:${pt.eventId}` } : null;
        case 'marriage': return pt.partnershipId ? { fact: 'marriage', uid: pt.partnershipId } : null;
        case 'divorce': return pt.partnershipId ? { fact: 'divorce', uid: pt.partnershipId } : null;
        case 'coupleEvent': return pt.partnershipId && pt.eventId ? { fact: `event:${pt.eventId}`, uid: pt.partnershipId } : null;
        default: return null;
    }
}

/** A timeline row's mark ('' for none or one already drawn). */
function pointMark(c: Ctx, pt: LifelinePoint | undefined): string {
    if (!pt || !c.page.marks) return '';
    const f = pointFact(c, pt);
    return f ? factMarkAt(c, f.fact, f.uid) : '';
}

/**
 * The key "What the marks mean" at the end of a page saved alone (spec 167 §2): only the marks the page
 * has, the conflict's line when it has one. In the window it is there for print only.
 */
function marksLegendHtml(c: Ctx, conflict: boolean): string {
    const m = c.page.marks;
    if (!m?.legend) return '';
    const list = outputLegendHtml(c.marksShown, c.page.lang, { conflict, cls: 'pp-marks pp-marks-items' });
    if (!list) return '';
    const R = c.S.reliability;
    return `<section class="pp-sec pp-sec--marks${c.app ? ' pp-print-only' : ''}" id="pp-sec-marks"><h2>${esc(R.help)}</h2>`
        + `<p class="pp-marks">${esc(R.legendIntro)}</p>${list}</section>`;
}

// ── Header ──

function headerHtml(c: Ctx, differs: { birth: boolean; death: boolean } | null): string {
    const { P, person, page } = c;
    const g = genderKey(person);
    const shield = shielded(c, person.id);
    const photo = shield ? null : safeImage(person.photo);
    const badge = (on: boolean) => {
        if (!on) return '';
        return c.app
            ? ` <button type="button" class="pp-differs" data-pp-differs aria-controls="pp-research-body">${esc(P.differs)} ↓</button>`
            : ` <a class="pp-differs js-only" href="#pp-research">${esc(P.differs)} ↓</a>`;
    };
    const facts: [string, string, string?][] = [];
    const withPlace = (date: string, place: string | undefined) =>
        [esc(date), placeLink(c, place)].filter(Boolean).join(', ');
    // Each fact's mark after its value, glued to its last word (spec 167 §2); the name's in the heading.
    const nameMark = factMarkAt(c, 'name');
    if (person.birthDate || person.birthPlace) {
        facts.push([P.born[g], glueMark(withPlace(personPageDate(person.birthDate, page.lang), person.birthPlace), factMarkAt(c, 'birth'))
            + badge(!!differs?.birth)]);
    }
    const bapt = (person.events ?? []).find(e => e.type === 'baptism' && e.date);
    if (!shield && bapt && bapt.date !== person.birthDate) {
        facts.push([P.baptised[g], glueMark(withPlace(personPageDate(bapt.date, page.lang), bapt.place), factMarkAt(c, `event:${bapt.id}`))]);
    }
    const isLiving = page.living.has(person.id);
    if (person.deathDate || person.deathPlace) {
        const age = ageAt(person.birthDate, person.deathDate);
        facts.push([P.died[g], glueMark(withPlace(personPageDate(person.deathDate, page.lang), person.deathPlace), factMarkAt(c, 'death'))
            + (age !== null ? ` · ${esc(P.aged(age))}` : '') + badge(!!differs?.death)]);
    } else if (isLiving && !shield) {
        const age = ageAt(person.birthDate, isoDay(c.opts.now)) ?? (() => {
            const b = parseFlexDate(person.birthDate);
            return b && !b.qualifier && !b.end ? ageBetween(person.birthDate, isoDay(c.opts.now))?.years ?? null : null;
        })();
        facts.push([P.alive, age !== null ? esc(P.living(age)) : '']);
    }
    // In the order of their dates, the undated last (K068 b)
    const jobs = shield ? [] : sortLifeEvents((person.events ?? []).filter(e => e.type === 'occupation')).map(e => {
        // An occupation's name is its note (as the editor stores it).
        const what = stripResearchIds(e.note?.trim() ?? '').text;
        const years = personPageYear(e.date, page.lang);
        const text = [what, years ? `(${years})` : ''].filter(Boolean).join(' ');
        // Each occupation is an event of its own: its own mark.
        return text ? glueMark(esc(text), factMarkAt(c, `event:${e.id}`)) : '';
    }).filter(Boolean);
    if (jobs.length) facts.push([P.occupation, jobs.join(', ')]);
    // The family line (spec 1031 §3): last; links into the app's overview in the window, plain text in a file.
    if (page.rod) facts.push([page.rod.label, rodRowHtml(c, page.rod), 'pp-fact-rod']);

    // The portrait (§3.1): a rounded square; a click shows it large (the window's viewer, the file's light box).
    let avatar: string;
    const wait = photo ? imageWaitOf(c, photo, `person:${person.id}:photo`) : null;
    if (wait && (wait.state === 'loading' || (wait.state === 'failed' && isPendingImageUrl(photo!)))) {
        // On its way: the initials in the photo's square under the veil; did not come: the same square, calm,
        // without the zoom, Try again under it (spec 116 §5, the app's window only).
        const ph = c.S.photos;
        const loading = wait.state === 'loading';
        avatar = `<span class="pp-portrait pp-portrait--wait"${imgStateAttr(loading ? 'loading' : 'none')} role="img" aria-label="${esc(loading ? ph.ariaLoading : ph.ariaFailed)}">`
            + `<span class="pp-initials-text" aria-hidden="true">${esc(shownInitials(person))}</span></span>`;
        if (!loading) {
            avatar = `<div class="pp-portrait-col">${avatar}<div class="busy-msg pp-img-msg" role="status"><span>${esc(ph.failed)}</span>`
                + `<button type="button" class="link" data-pp-img-retry="person:${esc(person.id)}:photo">${esc(c.S.busy.retry)}</button></div></div>`;
        }
    } else if (photo) {
        const corner = `<span class="pp-portrait-zoom" aria-hidden="true">⤢</span>`;
        const refresh = wait?.state === 'refresh' ? imgStateAttr('refresh') : '';
        if (c.imgs) avatar = `<a class="pp-portrait" href="#obr-p" aria-label="${esc(P.zoom)}">${imgHtml(c, photo, '', 'pp-photo')}${corner}</a>`;
        else if (c.app) avatar = `<button type="button" class="pp-portrait"${refresh} data-pp-zoom aria-label="${esc(P.zoom)}"><img class="pp-photo" ${imageAddrAttr(photo)} alt="">${corner}</button>`;
        else avatar = `<span class="pp-portrait"><img class="pp-photo" ${imageAddrAttr(photo)} alt=""></span>`;
    } else {
        // A poor person (a name and a year at most) gets the smaller initials.
        const small = facts.length <= 1 && !(person.nameVariants ?? []).length;
        const initials = esc(shownInitials(person));
        if (c.app && c.opts.mode === 'app' && c.opts.links === 'app' && c.opts.portraitPick && !c.page.readOnly) {
            // Photos at the person to cut a portrait from (spec 107 §2): the initials and a link under them open the picker.
            const label = esc(c.S.portrait.fromPhoto);
            avatar = `<div class="pp-portrait-col pp-portrait-col--pick">`
                + `<button type="button" class="pp-initials pp-initials--pick${small ? ' pp-initials--small' : ''}" data-pp-action="portrait-pick" aria-haspopup="dialog" aria-label="${label}" title="${label}">${initials}</button>`
                + `<button type="button" class="link-button pp-portrait-link" data-pp-action="portrait-pick" aria-haspopup="dialog">${label}</button></div>`;
        } else {
            avatar = `<div class="pp-initials${small ? ' pp-initials--small' : ''}" aria-hidden="true">${initials}</div>`;
        }
    }
    const aka = shield ? [] : (person.nameVariants ?? []).map(v => v.trim()).filter(Boolean);
    return `<header class="pp-hero${photo ? ' pp-hero--photo' : ''}" id="pp-sec-facts">${avatar}<div class="pp-hero-main">`
        + (c.app ? '' : `<p class="pp-eyebrow">${esc(P.eyebrow)}</p>`)
        + `<h1 class="pp-name">${glueMark(wordEndsHtml(nameHtml(person, { former: true })), nameMark)}</h1>`
        + (aka.length ? `<p class="pp-aka">${esc(P.alsoKnown)} ${esc(aka.join(', '))}</p>` : '')
        + (facts.length ? `<dl class="pp-facts">${facts.map(([k, v, cls]) => {
            const a = cls ? ` class="${cls}"` : '';
            return `<dt${a}>${esc(k)}</dt><dd${a}>${v}</dd>`;
        }).join('')}</dl>` : '')
        + originRowHtml(c)
        + (shield ? `<p class="pp-living-note">${esc(P.livingNote)}</p>` : '')
        + `</div></header>`;
}

/** The "Family line" value: lineage names as buttons into the app (window), else text (file, print). */
function rodRowHtml(c: Ctx, rod: RodRowValue): string {
    const links = c.app && c.opts.links === 'app';
    const set = setLinksOf(c.opts);
    return rod.parts.map(p => {
        if ('text' in p) return `<span class="pp-rod-join">${esc(p.text)}</span>`;
        // In a set of family pages: the lineage's page when the set has one (spec 026 §0.8).
        if (set?.rodSlug?.has(p.rodId)) return setLinkHtml(c, 'pp-link pp-rod-link', { rod: p.rodId }, esc(p.label));
        const anchor = set?.rodAnchor?.get(p.rodId);
        if (anchor) {
            const inner = esc(set?.rodAnchorLabel ? set.rodAnchorLabel(p.label) : p.label);
            const page = anchor.slice(0, Math.max(0, anchor.indexOf('--')));
            return c.app
                ? `<button type="button" class="pp-link pp-rod-link" data-sp-open="page:${esc(page)}">${inner}</button>`
                : `<a class="pp-link pp-rod-link" href="#${esc(anchor)}">${inner}</a>`;
        }
        return links
            ? `<button type="button" class="pp-link pp-rod-link" data-pp-rod="${esc(p.rodId)}">${esc(p.label)}</button>`
            : `<span class="pp-rod-name">${esc(p.label)}</span>`;
    }).join('');
}

// ── Family tree (§4) ──

/** The desktop tree's column (§4.1): geometry in px of a 680 px column, written as % so it narrows with the page. */
const FT_W = 680;
const FT_CARD = 150;
const FT_CARD_H = 50;
const FT_KID = 126;
const FT_KID_MIN = 110;
/** The gap between children's cards (round 6, point 44): 10 px everywhere, 680 and 960, narrowed cards too (5 × 126 + 4 × 10 = 670). */
export const CHILD_GAP = 10;
const FT_GROUP_GAP = 20;
const FT_KIDS_PER_ROW = 5;
/** The tree in the 960 px column (round 5 §0.8, K5-37): only the children's row is wider, up to 7 cards (CHILD_GAP apart). */
const FT_W_WIDE = 960;
const FT_KIDS_PER_ROW_WIDE = 7;
/** A wrapped row of children: ticks from its bus to the cards, the gap from a row's cards to the next row's bus (K2-2b). */
const FT_TICK = 12;
const FT_ROW_GAP = 40;
/** From this many unions the tree is drawn upright on every width (§4.1, round 2): partners to the sides would cross. */
const FT_UPRIGHT_UNIONS = 3;

/** A living person under a privacy other than full: "E. F. · * 1952", never a link (§4.1). */
function shielded(c: Ctx, pid: PersonId): boolean {
    return c.page.privacy !== 'full' && c.page.living.has(pid);
}

/** A parent who is not the biological one: "stepfather", "adoptive mother", "foster father" (parentRelTypes). */
function relKind(c: Ctx, parentId: PersonId): 'step' | 'adoptive' | 'foster' | null {
    const k = c.person.parentRelTypes?.[parentId];
    return k === 'step' || k === 'adoptive' || k === 'foster' ? k : null;
}

function relLabel(c: Ctx, parentId: PersonId): string {
    const k = relKind(c, parentId);
    return k ? c.P.rel[k][genderKey(c.tree.persons[parentId])] : '';
}

/** A card's name: its font (`.pp-ft-name`; in a column under 680 px it narrows with the cards, so the lines counted here stand), the height of its line and of the lines under it, the card's padding and border. */
const FT_NAME_FS = 13.5;
const FT_NAME_LINE = 17;
const FT_SUB_LINE = 16;
const FT_CARD_PAD_X = 22;
const FT_CARD_PAD_Y = 10;

/** Width of a text in a card's semi-bold font, a little generous (the pages are drawn in the reader's own fonts). */
function ftTextWidth(text: string): number {
    let em = 0;
    for (const ch of text.normalize('NFD')) {
        if (/\p{M}/u.test(ch)) continue;
        if (/[ijlftrI .,'’()\-]/.test(ch)) em += 0.36;
        else if (/[mwMW@]/.test(ch)) em += 0.92;
        else if (/\p{Lu}/u.test(ch)) em += 0.7;
        else if (ch >= '\u2e80') em += 1.05;
        else em += 0.59;
    }
    return em * FT_NAME_FS;
}

/** How many lines a name takes in a card `width` px wide: broken at spaces and after hyphens, a longer word anywhere. */
export function ftNameLines(name: string, width: number): number {
    const room = Math.max(20, width - FT_CARD_PAD_X);
    let lines = 1, x = 0;
    for (const part of name.match(/[^\s-]+-*\s*|[\s-]+/g) ?? []) {
        const w = ftTextWidth(part.trimEnd());
        if (x > 0 && x + w > room) { lines++; x = 0; }
        // A word nearly as wide as the card counts as broken: Linux rounds the letters to whole pixels, and there it is.
        const wide = w * 1.1;
        if (wide > room) { const more = Math.ceil(wide / room) - 1; lines += more; x = wide - more * room; }
        else x += w;
        x += ftTextWidth(part) - w;
    }
    return lines;
}

/** The height a person's card needs in the tree: the whole name, the years, the line under them; never under the usual one. */
function ftCardHeight(c: Ctx, pid: PersonId, width: number, extra = ''): number {
    const p = c.tree.persons[pid];
    if (!p) return FT_CARD_H;
    return Math.max(FT_CARD_H, FT_CARD_PAD_Y + ftNameLines(shownNameOrEmpty(p) || '?', width) * FT_NAME_LINE
        + (yearsOf(p) ? FT_SUB_LINE : 0) + (extra ? FT_SUB_LINE : 0));
}

/** A card of the family tree: the whole name (wrapped), the years, an optional line under them. */
function ftCard(c: Ctx, pid: PersonId, cls: string, style = '', extra = ''): string {
    const p = c.tree.persons[pid];
    if (!p) return '';
    const name = shownNameOrEmpty(p) || '?';
    const years = yearsOf(p);
    const classes = ['pp-ft-card', cls, shielded(c, pid) ? 'pp-ft-card--living' : ''].filter(Boolean).join(' ');
    const inner = `<span class="pp-ft-name" title="${esc(name)}">${wordEndsHtml(esc(name))}</span>`
        // Words or a range may be cut on a narrow card: the whole in the tooltip.
        + (years ? `<span class="pp-ft-years"${/^[*† ]*\d+(–\d+)?$/.test(years) ? '' : ` title="${esc(years)}"`}>${esc(years)}</span>` : '')
        + (extra ? `<span class="pp-ft-rel">${esc(extra)}</span>` : '');
    const st = style ? ` style="${style}"` : '';
    if (linkable(c, pid)) {
        if (inSet(c)) return setLinkHtml(c, `${classes} pp-ft-link`, { person: pid }, inner, st);
        return `<button type="button" class="${classes} pp-ft-link" data-pp-person="${esc(pid)}"${st}>${inner}</button>`;
    }
    return `<span class="${classes}"${st}>${inner}</span>`;
}

/** A chip of the siblings' and grandchildren's rows: "Jiří Fíšek 1938–2001", living under privacy "E. F. · * 1952". */
function ftChip(c: Ctx, pid: PersonId): string {
    const p = c.tree.persons[pid];
    if (!p) return '';
    const name = shownNameOrEmpty(p) || '?';
    const years = yearsOf(p);
    const shield = shielded(c, pid);
    const text = `<span class="pp-chip-name">${esc(name)}</span>${years ? `${shield ? ' · ' : ' '}<span class="pp-chip-years">${esc(years)}</span>` : ''}`;
    const cls = `pp-chip${shield ? ' pp-chip--living' : ''}`;
    if (linkable(c, pid)) {
        if (inSet(c)) return setLinkHtml(c, `${cls} pp-chip-link`, { person: pid }, text);
        return `<button type="button" class="${cls} pp-chip-link" data-pp-person="${esc(pid)}">${text}</button>`;
    }
    return `<span class="${cls}">${text}</span>`;
}

interface FtUnion {
    union: Partnership;
    partner: PersonId;
    kids: PersonId[];
    /** "⚭ 1883", "⚭ year unknown" (empty for partners who did not marry). */
    short: string;
    /** "children from 1886" for a union without a wedding date sorted by its first child ('' otherwise). */
    kidsFrom: string;
    /** "⚭ 10 February 1883, Lhota · divorced 1890". */
    long: string;
    /** The link to the couple's chapter at the wedding ('' when the page has no chapter for the couple). */
    story: string;
}

interface FtData {
    parents: PersonId[];
    parentsUnion: string;
    unions: FtUnion[];
    /** Children with no known other parent (in no union with a partner). */
    solo: PersonId[];
    siblings: PersonId[];
    grandchildren: PersonId[];
}

function familyTreeData(c: Ctx): FtData {
    const { P, tree, person, page } = c;
    const fam = familyOf(tree, person);
    // Father on the left, mother on the right.
    const parents = [...fam.parents].sort((a, b) => {
        const rank = (id: PersonId) => (tree.persons[id]?.gender === 'male' ? 0 : tree.persons[id]?.gender === 'female' ? 2 : 1);
        return rank(a) - rank(b);
    });
    let parentsUnion = '';
    if (parents.length === 2) {
        const pu = Object.values(tree.partnerships).find(u =>
            (u.person1Id === parents[0] && u.person2Id === parents[1]) || (u.person1Id === parents[1] && u.person2Id === parents[0]));
        if (pu && pu.status !== 'partners' && pu.status !== 'separated') {
            parentsUnion = yearOf(pu.startDate) !== null ? `⚭ ${shownYear(pu.startDate)}` : '';
        }
    }
    const placed = new Set<PersonId>();
    const unions: FtUnion[] = [];
    for (const u of fam.unions) {
        const other = u.person1Id === person.id ? u.person2Id : u.person1Id;
        const partner = other ? tree.persons[other] : undefined;
        if (!partner || partner.isPlaceholder) continue;
        const kids = fam.children.filter(k => (u.childIds ?? []).includes(k) && !placed.has(k));
        kids.forEach(k => placed.add(k));
        const unmarried = u.status === 'partners' || u.status === 'separated';
        const y = yearOf(u.startDate);
        // No wedding date (§4.5): "⚭ year unknown", with the year its children start from when they give it.
        const key = y === null ? partnershipSortKey(u, (u.childIds ?? []).map(id => tree.persons[id])) : null;
        const kidsFrom = !unmarried && key?.from === 'children' ? P.tree.kidsFrom(String(key.year)) : '';
        const short = unmarried ? '' : y !== null ? `⚭ ${shownYear(u.startDate)}` : P.tree.marUnknown;
        const parts: string[] = [];
        if (unmarried) parts.push(P.partner);
        else if (y === null) parts.push([P.tree.marUnknown, u.startPlace?.trim() ?? ''].filter(Boolean).join(', '));
        else parts.push(['⚭', [personPageDate(u.startDate, page.lang), u.startPlace?.trim() ?? ''].filter(Boolean).join(', ')].filter(Boolean).join(' '));
        if (kidsFrom) parts.push(kidsFrom);
        if (!unmarried && (u.endDate || u.status === 'divorced')) parts.push(P.divorced(personPageDate(u.endDate, page.lang)));
        unions.push({
            union: u, partner: partner.id, kids, short, kidsFrom, long: parts.join(' · '),
            story: coupleChapterLinkHtml(c, u),
        });
    }
    const solo = fam.children.filter(k => !placed.has(k));
    const grand = new Set<PersonId>();
    for (const k of fam.children) {
        for (const g of tree.persons[k]?.childIds ?? []) if (tree.persons[g] && !tree.persons[g].isPlaceholder) grand.add(g);
    }
    return { parents, parentsUnion, unions, solo, siblings: fam.siblings, grandchildren: sortByBirth([...grand], tree) };
}

/**
 * The desktop and tablet tree (§4.1, 0–2 unions): parents, the person with partners to the sides, children under their union.
 * `wide` (round 5 §0.8, K5-37): the variant for the 960 px column; the tree keeps its 680 px geometry in the middle, only
 * the children's row may use the whole width (up to 7 cards in a row, 10 px apart). Coordinates below are the 680 px
 * column's; `off` moves them into the wider one. `kids` describes the children's placement (in the 680 px coordinates),
 * to tell whether the wide variant places them otherwise at all.
 */
function familyTreeDesktopHtml(c: Ctx, d: FtData, wide = false): { html: string; kids: string } {
    const gap = CHILD_GAP;
    const W = wide ? FT_W_WIDE : FT_W;
    const off = (W - FT_W) / 2;
    const pct = (x: number): string => `${+(x / W * 100).toFixed(3)}%`;
    const perRow = wide ? FT_KIDS_PER_ROW_WIDE : FT_KIDS_PER_ROW;
    const kidsAt: string[] = [];
    const lines: string[] = [];
    const labels: string[] = [];
    const cards: string[] = [];
    const hLine = (x1: number, x2: number, y: number, dashed = false) => {
        const l = Math.min(x1, x2);
        const w = Math.abs(x2 - x1);
        if (w > 0) lines.push(`<span class="pp-ft-h${dashed ? ' pp-ft-dash' : ''}" style="left:${pct(l + off)};top:${y}px;width:${pct(w)}"></span>`);
    };
    const vLine = (x: number, y1: number, y2: number, dashed = false) => {
        const t = Math.min(y1, y2);
        const h = Math.abs(y2 - y1);
        if (h > 0) lines.push(`<span class="pp-ft-v${dashed ? ' pp-ft-dash' : ''}" style="left:${pct(x + off)};top:${t}px;height:${h}px"></span>`);
    };
    // A label between two cards never grows wider than the gap (round 3 §4.1): it would run under the cards.
    const label = (x: number, y: number, html: string, maxW = 0) => {
        if (html) labels.push(`<span class="pp-ft-lab" style="left:${pct(x + off)};top:${y}px${maxW ? `;max-width:${pct(maxW)}` : ''}">${html}</span>`);
    };
    const card = (pid: PersonId, x: number, y: number, w: number, cls: string, extra: string, h: number) =>
        cards.push(ftCard(c, pid, cls, `left:${pct(x + off)};top:${y}px;width:${pct(w)};min-height:${h}px`, extra));
    /** The height of a row of cards: its tallest one. */
    const rowHeight = (ids: PersonId[], w: number) => Math.max(...ids.map(id => ftCardHeight(c, id, w)));
    const mid = FT_W / 2;
    const meX = mid - FT_CARD / 2;
    let bottom = 0;

    // Parents (none in the data: the row is not there, §4.1 4e).
    const parentH = Math.max(FT_CARD_H + (d.parents.some(p => relKind(c, p)) ? 16 : 0), ...d.parents.map(p => ftCardHeight(c, p, FT_CARD, relLabel(c, p))));
    const meTop = d.parents.length ? parentH + 40 : 0;
    if (d.parents.length === 2) {
        const [a, b] = d.parents;
        const ly = Math.round(parentH / 2);
        card(a, mid - 25 - FT_CARD, 0, FT_CARD, 'pp-ft-card--parent', relLabel(c, a), parentH);
        card(b, mid + 25, 0, FT_CARD, 'pp-ft-card--parent', relLabel(c, b), parentH);
        hLine(mid - 25, mid, ly, !!relKind(c, a));
        hLine(mid, mid + 25, ly, !!relKind(c, b));
        vLine(mid, ly, meTop, !!relKind(c, a) && !!relKind(c, b));
        if (d.parentsUnion) label(mid, ly + 6, `<span>${esc(d.parentsUnion)}</span>`);
    } else if (d.parents.length === 1) {
        const [a] = d.parents;
        card(a, meX, 0, FT_CARD, 'pp-ft-card--parent', relLabel(c, a), parentH);
        vLine(mid, parentH, meTop, !!relKind(c, a));
    }
    const sides = d.unions.slice(0, FT_UPRIGHT_UNIONS - 1);
    const meH = rowHeight([c.person.id, ...sides.map(u => u.partner)], FT_CARD);
    card(c.person.id, meX, meTop, FT_CARD, 'pp-ft-card--me', '', meH);
    bottom = meTop + meH;

    // Partners to the sides: the 1st left, the 2nd right (3 unions and more: the upright tree, familyTreeRailHtml).
    const cy = meTop + Math.round(meH / 2);
    const stems: { kids: PersonId[]; x: number; y: number }[] = [];
    sides.forEach((u, k) => {
        const py = meTop, ly = cy;
        let px: number; let lx: number;
        if (k === 0) {
            px = 0; lx = (FT_CARD + meX) / 2;
            hLine(FT_CARD, meX, cy);
        } else {
            px = FT_W - FT_CARD; lx = (meX + FT_CARD + FT_W - FT_CARD) / 2;
            hLine(meX + FT_CARD, FT_W - FT_CARD, cy);
        }
        card(u.partner, px, py, FT_CARD, 'pp-ft-card--partner', '', meH);
        const bits = [
            u.short ? `<span>${esc(u.short)}</span>` : '',
            u.kidsFrom ? `<span class="pp-ft-from">${esc(u.kidsFrom)}</span>` : '',
            u.story,
            u.kids.length ? '' : `<span class="pp-ft-nokids">${esc(c.P.tree.noKids)}</span>`,
        ].filter(Boolean);
        if (bits.length) {
            label(lx, ly - 9, bits.join(''), meX - FT_CARD);
            bottom = Math.max(bottom, ly - 9 + bits.length * 17);
        }
        if (u.kids.length) stems.push({ kids: u.kids, x: lx, y: ly });
    });
    if (d.solo.length) {
        // Children without a known other parent: under the person, with a note.
        label(mid, meTop + meH + 4, `<span>${esc(c.P.tree.otherParent)}</span>`);
        bottom = Math.max(bottom, meTop + meH + 4 + 17);
        stems.push({ kids: d.solo, x: mid, y: meTop + meH });
    }
    stems.sort((a, b) => a.x - b.x);

    // Children under their union: groups centred under their stem and pushed inward; over 5 (wide: 7) children wrap
    // (K2-2b): every row has its own bus over its cards' centres with 12 px ticks, a trunk from the union's
    // stem runs down to the last row's bus, a shorter last row is centred under the trunk.
    if (stems.length) {
        const busY = bottom + 14;
        const kidTop = busY + FT_TICK;
        const cols = stems.map(s => Math.min(s.kids.length, perRow));
        let kw = FT_KID;
        for (;;) {
            const fixed = cols.reduce((n, k) => n + (k - 1) * gap, 0) + (stems.length - 1) * FT_GROUP_GAP;
            const sum = cols.reduce((n, k) => n + k, 0);
            kw = Math.min(FT_KID, Math.floor((W - fixed) / sum));
            if (kw >= FT_KID_MIN) break;
            const widest = cols.indexOf(Math.max(...cols));
            if (cols[widest] <= 1) { kw = Math.max(kw, 60); break; }
            cols[widest]--;
        }
        const widths = cols.map(k => k * kw + (k - 1) * gap);
        const lefts = stems.map((s, i) => s.x - widths[i] / 2);
        for (let i = 0; i < lefts.length; i++) {
            lefts[i] = Math.max(lefts[i], -off, i ? lefts[i - 1] + widths[i - 1] + FT_GROUP_GAP : -off);
        }
        let bound = FT_W + off;
        for (let i = lefts.length - 1; i >= 0; i--) {
            lefts[i] = Math.max(-off, Math.min(lefts[i], bound - widths[i]));
            bound = lefts[i] - FT_GROUP_GAP;
        }
        stems.forEach((s, i) => {
            const n = cols[i];
            const rows = Math.ceil(s.kids.length / n);
            let top = kidTop;
            let lastBus = busY;
            for (let r = 0; r < rows; r++) {
                const row = s.kids.slice(r * n, r * n + n);
                const rowW = row.length * kw + (row.length - 1) * gap;
                // A full row fills the group; a shorter one is centred under the trunk (kept inside the group).
                const left = row.length === n ? lefts[i]
                    : Math.min(Math.max(s.x - rowW / 2, lefts[i]), lefts[i] + widths[i] - rowW);
                const kidH = rowHeight(row, kw);
                const bus = top - FT_TICK;
                row.forEach((k, j) => {
                    const x = left + j * (kw + gap);
                    card(k, x, top, kw, 'pp-ft-card--kid', '', kidH);
                    kidsAt.push(`${k}:${Math.round(x)},${top},${kw}`);
                    vLine(x + kw / 2, bus, top);
                });
                const c0 = left + kw / 2;
                const c1 = left + rowW - kw / 2;
                hLine(Math.min(c0, s.x), Math.max(c1, s.x), bus);
                bottom = Math.max(bottom, top + kidH);
                lastBus = bus;
                top += kidH + FT_ROW_GAP + FT_TICK;
            }
            vLine(s.x, s.y, lastBus);
        });
    }
    return {
        html: `<div class="${wide ? 'pp-ft9' : 'pp-ft'}" style="height:${Math.ceil(bottom) + 2}px">${lines.join('')}${labels.join('')}${cards.join('')}</div>`,
        kids: kidsAt.join(' '),
    };
}

/**
 * The upright tree (§4.2): on a phone and in a window narrower than 641 px;
 * with 3 unions and more (`wide`) on every width, where a union's block is a
 * grid (§4.2, round 2): the label and the partner on the left, "Children (n)"
 * and the children in 3 columns on the right; the parents in a 4-column grid.
 */
function familyTreeRailHtml(c: Ctx, d: FtData, wide = false): string {
    const { P } = c;
    let h = '';
    if (d.parents.length) {
        h += `<p class="pp-kicker pp-rail-kicker">${esc(P.parents)}</p>`
            + `<div class="pp-rail-2 pp-rail-parents">${d.parents.map(p => ftCard(c, p, 'pp-rail-card', '', relLabel(c, p))).join('')}</div>`
            + `<span class="pp-rail-stem" aria-hidden="true"></span>`;
    }
    h += ftCard(c, c.person.id, 'pp-rail-card pp-ft-card--me');
    const kidsHtml = (kids: PersonId[]) => `<div class="pp-rail-kids">` + (kids.length
        ? `<p class="pp-rail-lab">${esc(P.children(kids.length))}</p><div class="pp-rail-2 pp-rail-kidgrid">${kids.map(k => ftCard(c, k, 'pp-rail-card')).join('')}</div>`
        : `<p class="pp-rail-lab">${esc(P.tree.noKids)}</p>`) + `</div>`;
    for (const u of d.unions) {
        const story = u.story;
        // "· story ↓" stays one piece after the date (round 3 §4.2).
        h += `<div class="pp-rail-u"><div class="pp-rail-side"><p class="pp-rail-lab"><span>${esc(u.long)}</span>${story ? `<span class="pp-rail-story">· ${story}</span>` : ''}</p>`
            + ftCard(c, u.partner, 'pp-rail-card') + `</div>` + kidsHtml(u.kids) + `</div>`;
    }
    if (d.solo.length) {
        h += `<div class="pp-rail-u"><div class="pp-rail-side"><p class="pp-rail-lab">${esc(P.tree.otherParent)}</p></div>${kidsHtml(d.solo)}</div>`;
    }
    return `<div class="pp-rail${wide ? ' pp-rail--wide' : ''}">${h}</div>`;
}

/** Under the tree: siblings (folded over 3) and grandchildren (folded), as chips. */
function familyTreeMoreHtml(c: Ctx, d: FtData): string {
    const { P } = c;
    const rows: string[] = [];
    const chips = (ids: PersonId[]) => `<div class="pp-chips">${ids.map(id => ftChip(c, id)).join('')}</div>`;
    if (d.siblings.length) {
        const title = P.tree.siblings(d.siblings.length);
        rows.push(d.siblings.length <= 3
            ? `<div class="pp-ft-row pp-ft-row--open"><span class="pp-ft-row-h">${esc(title)}</span>${chips(d.siblings)}</div>`
            : fold(c, {
                key: 'sibs', id: 'pp-sibs', cls: 'pp-ft-row pp-sibs',
                head: `<span class="pp-disc--inline">${esc(title)} ${foldState('▸', '▴')}</span>`, body: chips(d.siblings),
            }));
    }
    if (d.grandchildren.length) {
        rows.push(fold(c, {
            key: 'grand', id: 'pp-grand', cls: 'pp-ft-row pp-grand',
            head: `<span class="pp-disc--inline">${esc(P.tree.grandchildren(d.grandchildren.length))} ${foldState('▸', '▴')}</span>`,
            body: chips(d.grandchildren),
        }));
    }
    return rows.length ? `<div class="pp-ft-more">${rows.join('')}</div>` : '';
}

/**
 * The desktop tree, and when its children would sit otherwise in the 960 px column (more than 5 in a union, a group
 * pushed inward at 680) also the wide variant `.pp-ft9` (round 5, K5-37); the CSS shows it from a 1280 px window.
 * Both use the same gap (CHILD_GAP), so the children sitting where they sit at 680 need no second tree.
 */
function familyTreeDesktopBothHtml(c: Ctx, d: FtData): string {
    const narrow = familyTreeDesktopHtml(c, d);
    const wide = familyTreeDesktopHtml(c, d, true);
    return wide.kids === narrow.kids ? narrow.html : wide.html + narrow.html;
}

/**
 * The family as a small tree (§4): `.pp-ft` on a page wider than 640 px,
 * `.pp-rail` below that (the CSS picks one by the window's or file's width),
 * the siblings' and grandchildren's rows under both.
 */
function familyTreeHtml(c: Ctx): string {
    const d = familyTreeData(c);
    const any = d.parents.length || d.unions.length || d.solo.length || d.siblings.length || d.grandchildren.length;
    const blocks = familyPageBlocksHtml(c);
    if (!any && !blocks) return '';
    // 0–2 unions: the tree to the sides (the upright one under 641 px); 3 and more: upright on every width.
    const upright = d.unions.length >= FT_UPRIGHT_UNIONS;
    const core = !(d.parents.length || d.unions.length || d.solo.length) ? ''
        : upright ? familyTreeRailHtml(c, d, true) : familyTreeDesktopBothHtml(c, d) + familyTreeRailHtml(c, d);
    const tree = any ? `<div class="pp-fam pp-wide">${core}${familyTreeMoreHtml(c, d)}</div>` : '';
    // The order of the marriages (spec 152 §2): the window's link with two marriages or more, the person editable;
    // its quiet note when the order set by hand goes against the dates. Never in a file or print.
    const inWindow = c.app && c.opts.links === 'app';
    const link = inWindow && c.page.canEdit && d.unions.length >= 2
        ? `<button type="button" class="pp-act" data-pp-action="marriage-order">${esc(c.P.marriageOrderLink)}</button>` : '';
    const head = link ? `<div class="pp-sec-head"><h2>${esc(c.P.sec.family)}</h2>${link}</div>` : '';
    const note = inWindow && c.page.marriageClash && d.unions.length >= 2
        ? `<p class="mo-ppnote"><span class="mo-dot" aria-hidden="true"></span>${esc(c.S.marriageOrder.clashPage)}</p>` : '';
    return section('family', c.P.sec.family, `${note}${tree}${blocks}`, head);
}

/**
 * The person's families in a set of family pages (spec 026 §2.4), under the
 * family tree: a family with a page is a card leading to it, one without a
 * page (a single parent, a section of the person page) a tinted block with
 * the partner and the children; the parents' family first. In the app's
 * window (025) only the cards of the families whose page exists
 * (`familyPages`). Elsewhere nothing: the standalone page stays as it is.
 */
function familyPageBlocksHtml(c: Ctx): string {
    const set = setLinksOf(c.opts);
    const win = !set && c.app && c.opts.links === 'app' ? c.opts.familyPages : undefined;
    if (!set && !win?.size) return '';
    const F = c.S.familyPages;
    const tree = c.tree;
    const p = c.person;
    const real = (id: PersonId | undefined | null): Person | undefined => {
        const x = id ? tree.persons[id] : undefined;
        return x && !x.isPlaceholder ? x : undefined;
    };
    const hasPage = (uid: PartnershipId): boolean => set ? !!set.familySlug?.get(uid) : win!.has(uid);
    const card = (uid: PartnershipId, title: string, meta: string): string => {
        const inner = `<span class="sp-famcard-t">${title}</span>${meta ? `<span class="sp-famcard-m">${esc(meta)}</span>` : ''}`
            + `<span class="sp-famcard-go">${esc(F.fam.card)}</span>`;
        return set ? setLinkHtml(c, 'sp-famcard', { family: uid }, inner)
            : `<button type="button" class="sp-famcard" data-sp-open="family:${esc(uid)}">${inner}</button>`;
    };
    const line = (id: PersonId): string => {
        const x = tree.persons[id];
        const yrs = x ? yearsOf(x) : '';
        return `<li>${personLink(c, esc(nameOf(c, id) || '?'), id)}${yrs ? ` <span class="sp-yrs">(${esc(yrs)})</span>` : ''}</li>`;
    };
    const block = (label: string, title: string, lines: string[]): string =>
        `<div class="sp-oddil"><span class="sp-oddil-k">${esc(label)}</span>${title ? `<span class="sp-oddil-t">${title}</span>` : ''}`
        + (lines.length ? `<ul class="sp-oddil-l">${lines.join('')}</ul>` : '') + '</div>';
    const husbandFirst = (u: Partnership): Person[] => [u.person1Id, u.person2Id].map(real).filter((x): x is Person => !!x)
        .sort((a, b) => (a.gender === 'female' ? 1 : 0) - (b.gender === 'female' ? 1 : 0));
    const out: string[] = [];
    // The parents' family (the page's tree keeps the parents' marriage without its children).
    const pids = (p.parentIds ?? []).filter(id => !!real(id));
    const parents = pids.length === 2
        ? (tree.persons[pids[0]]?.partnerships ?? []).map(id => tree.partnerships[id]).find(u => !!u && (u.person1Id === pids[1] || u.person2Id === pids[1]))
        : undefined;
    if (parents && hasPage(parents.id)) {
        const names = husbandFirst(parents).map(x => x.firstName?.trim() || x.lastName?.trim() || '?').join(` ${c.S.book.and} `);
        out.push(card(parents.id, esc(F.fam.parentsOf(names)), ''));
    } else if (set && pids.length) {
        const ps = pids.map(id => tree.persons[id]).sort((a, b) => (a.gender === 'female' ? 1 : 0) - (b.gender === 'female' ? 1 : 0));
        const lines = ps.map(x => line(x.id));
        if (ps.length === 1) lines.push(`<li>${esc(ps[0].gender === 'female' ? F.fatherUnknown : F.motherUnknown)}</li>`);
        out.push(block(F.fam.parents, '', lines));
    }
    // The person's own families, in their order.
    const unions = partnershipsInOrder(tree, p.partnerships.map(id => tree.partnerships[id]).filter((u): u is Partnership => !!u), p.id);
    let own = 0;
    for (const u of unions) {
        const other = real(u.person1Id === p.id ? u.person2Id : u.person1Id);
        const kids = (u.childIds ?? []).filter(id => !!real(id));
        if (!other && !kids.length) continue;
        own++;
        const wedding = u.status === 'married' || u.status === 'divorced';
        const y = wedding ? yearOf(u.startDate) : null;
        const page = hasPage(u.id);
        // The wedding's mark after its year (spec 167 §2), only where the card is drawn; inside the window's card (a button) a span.
        const wed = y !== null && (page || set) ? glueMark(`⚭ ${y}`, factMarkAt(c, 'marriage', u.id, page && c.app)) : '';
        const title = other ? `${wed ? `${wed} ` : ''}${esc(nameOf(c, other.id) || '?')}`
            : esc(p.gender === 'female' ? F.fatherUnknown : F.motherUnknown);
        const meta = kids.length ? F.nKids(kids.length) : F.noKids;
        if (page) out.push(card(u.id, title, meta));
        else if (set) out.push(block(F.famOddil, `${title} · ${esc(meta)}`, kids.map(line)));
    }
    // No union in the data (§2.4, §9.2): a neutral line, never "unmarried" - a missing record is no fact.
    if (set && !own) out.push(`<p class="sp-pfam-none">${esc(F.fam.noUnion)}</p>`);
    return out.length ? `<div class="sp-pfam">${out.join('')}</div>` : '';
}

// ── Ancestors (spec 029 §8) ──

/** Screen px of the section's fan surface on a desktop (§8.2): the labels of a file are fitted for it. */
const FAN_BOX_W = 680;
const FAN_BOX_H = 380;

/** A protected living ancestor: "Living person", no years (§8.3); the page's own person follows the page. */
function fanProtect(page: PersonPageData): ((p: Person) => boolean) | undefined {
    if (page.privacy === 'full') return undefined;
    return p => p.id !== page.personId && page.living.has(p.id);
}

/** A sector's anchor in a set of pages (§8.4): an ancestor whose page is in the set, never a protected living one. */
function fanLinkFor(page: PersonPageData, opts: PersonPageOptions): ((pid: PersonId) => string | null) | undefined {
    const a = page.ancestors;
    const set = setLinksOf(opts);
    if (!a || opts.mode !== 'file') return undefined;
    const prot = fanProtect(page);
    if (set) {
        return pid => {
            const p = a.tree.persons[pid];
            const slug = set.personSlug.get(pid);
            return !p || pid === page.personId || !slug || prot?.(p) ? null : `#${slug}`;
        };
    }
    if (opts.links !== 'set' || !opts.setMembers) return undefined;
    return pid => {
        const p = a.tree.persons[pid];
        if (!p || pid === page.personId || !opts.setMembers!.has(pid) || prot?.(p)) return null;
        return `#${personPageFileName({ ...page, personId: pid, tree: a.tree }).replace(/\.html$/, '')}`;
    };
}

/** The fan's model (null: no section): its shape as the page draws it (personPageFanShape). */
export function personPageFanModel(page: PersonPageData, opts: Pick<PersonPageOptions, 'fan'> = {}): FanModel | null {
    const a = page.ancestors;
    if (!a) return null;
    const shape = personPageFanShape(page, opts);
    let models = fanModels.get(page);
    if (!models) fanModels.set(page, models = new Map());
    let model = models.get(shape);
    if (model === undefined) {
        model = buildFanModel(a.tree, page.personId, {
            generations: PERSON_PAGE_FAN_GENERATIONS, shape, ...(shape === 'two' ? { descGenerations: PERSON_PAGE_FAN_DESC_GENERATIONS } : {}),
        });
        models.set(shape, model);
    }
    return model;
}

/** A page's fan models by shape (the zoom draws the fan again at each scale). */
const fanModels = new WeakMap<PersonPageData, Map<PersonPageFanShape, FanModel | null>>();
const fanRods = new WeakMap<FanModel, FanRodAssignment>();

/** The fan's colours on a page and whether "Family lines" is offered (two lines drawn or more). */
export interface PersonPageFanLook {
    mode: FanColorMode;
    rods: FanRodAssignment;
    rodOffered: boolean;
}

/**
 * The fan's colours (1. 12. 2026): as chosen, by family lines by default; by
 * sex when the drawn fan shows one line or none (a chosen "Family lines" too).
 * The lines are the whole tree's (the page's protected tree), so a line keeps
 * its place among the tree's lines.
 */
export function personPageFanLook(page: PersonPageData, opts: Pick<PersonPageOptions, 'fan'>, model: FanModel): PersonPageFanLook {
    let rods = fanRods.get(model);
    if (!rods) fanRods.set(model, rods = assignFanRodColors(model, page.ancestors?.lineages ?? buildLineages(model.data)));
    const rodOffered = rods.rods.length >= 2;
    const chosen = opts.fan?.color;
    const mode: FanColorMode = chosen === 'line' || chosen === 'gender' ? chosen
        : chosen === 'rod' ? (rodOffered ? 'rod' : 'gender')
        : fanDefaultColorMode(model, rods);
    return { mode, rods, rodOffered };
}

/** The SVG id of a page's fan (unique among the pages of a set). */
export function personPageFanUid(page: PersonPageData): string {
    return `ppfan-${asciiSlug(String(page.personId)) || 'x'}`;
}

/** The fan surface's height in a file (px of a desktop): the two-way fan is taller. */
const FAN_BOX_H_TWO = 560;

/**
 * The Ancestors fan's SVG (§8.2): its colours as chosen (personPageFanLook),
 * never editable; the file embeds its light colours, the window follows the
 * app's theme. The window draws it again for the zoom's scale and visible
 * part (`view`).
 */
export function personPageFanSvg(page: PersonPageData, opts: PersonPageOptions, view: { ppu?: number; viewport?: FanBounds; phone?: boolean } = {}): string {
    const model = personPageFanModel(page, opts);
    if (!model) return '';
    const b = model.bounds;
    const boxH = model.shape === 'two' ? FAN_BOX_H_TWO : FAN_BOX_H;
    const ppu = view.ppu && view.ppu > 0 ? view.ppu : Math.min((opts.chartWidth ?? FAN_BOX_W) / b.w, boxH / b.h);
    const protect = fanProtect(page);
    const linkFor = fanLinkFor(page, opts);
    const look = personPageFanLook(page, opts, model);
    const S = getStringsForLang(page.lang);
    // The fan speaks the interface's language; a page in another one lends it its own for the drawing.
    const ui = getCurrentLanguage();
    if (ui !== page.lang) setLanguage(page.lang);
    try {
        // Inline SVG in HTML needs no namespace; the file then names no address but its links.
        return buildFanSvg(model, {
            esc, editable: false, addParentLabel: '', colorMode: look.mode, embedStyles: opts.mode !== 'app', shortDates: true,
            ...(look.mode === 'rod' ? { rodColors: look.rods } : {}),
            uid: personPageFanUid(page), ppu, sizes: fanScreenSizes(!!view.phone),
            relTypeLabel: t => S.parentRelType[t],
            ...(view.viewport ? { viewport: view.viewport } : {}),
            ...(protect ? { protect } : {}),
            ...(linkFor ? { linkFor } : {}),
        }).replace(' xmlns="http://www.w3.org/2000/svg"', '');
    } finally {
        if (ui !== page.lang) setLanguage(ui);
    }
}

/**
 * The fan's legend under it (1. 12. 2026): by family lines a part per side
 * after its heading, then the other lines; by lines the four grandparents'
 * lines. By sex none (the colours say it). The window gives each swatch its
 * light and dark colour (the theme picks), a file and print the light one.
 * The family pages' "Ancestors of" page (spec 169 §5) draws its fan's legend
 * the same way: `page` is only the language and the tree's lines.
 */
export function fanLegendHtml(page: FanLegendPage, model: FanModel, look: PersonPageFanLook, app: boolean): string {
    if (look.mode === 'gender') return '';
    const ui = getCurrentLanguage();
    if (ui !== page.lang) setLanguage(page.lang);
    let light: PosterLegendPart[], dark: PosterLegendPart[] | null;
    try {
        const index = page.ancestors?.lineages;
        light = fanLegendParts(model, look.mode, 'light', index);
        dark = app ? fanLegendParts(model, look.mode, 'dark', index) : null;
    } finally {
        if (ui !== page.lang) setLanguage(ui);
    }
    const parts = light.map((part, pi) => {
        const items = part.items.map((it, ii) => {
            const d = dark?.[pi]?.items[ii];
            const sw = it.hatch ? '<i class="pp-anc-sw pp-anc-sw--rep" aria-hidden="true"></i>'
                : `<i class="pp-anc-sw" aria-hidden="true" style="--sw:${esc(swatchCss(it.color, it.color2))}`
                    + `${d && (d.color !== it.color || d.color2 !== it.color2) ? `;--swd:${esc(swatchCss(d.color, d.color2))}` : ''}"></i>`;
            return `<li class="pp-anc-lg-i${it.strong ? ' pp-anc-lg-i--hl' : ''}">${sw}<span>${esc(it.text)}</span></li>`;
        }).join('');
        return `<div class="pp-anc-lg-part">${part.head ? `<div class="pp-anc-lg-h">${esc(part.head)}</div>` : ''}<ul class="pp-anc-lg-items">${items}</ul></div>`;
    }).join('');
    return parts ? `<div class="pp-anc-legend">${parts}</div>` : '';
}

/** What a fan's legend reads of its page: the language and the tree's lines (the fan's data a reduced copy). */
export interface FanLegendPage {
    lang: Language;
    ancestors?: { lineages?: LineageIndex } | null;
}

/** A swatch's background: one colour, or two halves (the line mode's inner and outer ring). */
function swatchCss(color?: string, color2?: string): string {
    const a = color ?? 'transparent';
    return color2 && color2 !== a ? `linear-gradient(90deg, ${a} 50%, ${color2} 50%)` : a;
}

/**
 * The fan's switch in the window (1. 12. 2026): Ancestors · Two-way (the
 * latter only for a person with descendants) and the colours Family lines ·
 * Sex · Lines ("Family lines" only with two lines or more). Remembered for
 * person pages on this device; a saved page and print draw the choice.
 */
function fanSwitchHtml(c: Ctx, look: PersonPageFanLook, shape: PersonPageFanShape): string {
    const a = c.page.ancestors;
    if (!a) return '';
    const F = c.S.fan;
    const P = c.P;
    const seg = (label: string, attr: string, items: Array<[string, string, boolean]>) =>
        `<div class="pp-fsw" role="group" aria-label="${esc(label)}">`
        + items.map(([v, text, on]) => `<button type="button" class="pp-fsw-b" aria-pressed="${on}" ${attr}="${v}">${esc(text)}</button>`).join('')
        + '</div>';
    const shapes = a.descGens
        ? seg(P.ancestors.shapeLabel, 'data-pp-fan-shape', [['half', P.sec.ancestors, shape === 'half'], ['two', F.shapeTwo, shape === 'two']])
        : '';
    const colors: Array<[string, string, boolean]> = [];
    if (look.rodOffered) colors.push(['rod', F.colorRod, look.mode === 'rod']);
    colors.push(['gender', F.colorGender, look.mode === 'gender'], ['line', F.colorLine, look.mode === 'line']);
    return `<div class="pp-anc-switch">${shapes}${seg(F.colors, 'data-pp-fan-color', colors)}</div>`;
}

/**
 * The Ancestors section (§8.1): under the family, "4 generations · 30 people"
 * (the two-way fan: of ancestors and of descendants), the switch of shape and
 * colours (the window), the fan with ＋ − ⛶ and the Ctrl hint (none in print),
 * its legend, on touch a line on what a tap does. No known parent: no section
 * (§8.6).
 */
function ancestorsHtml(c: Ctx): string {
    const a = c.page.ancestors;
    if (!a) return '';
    const svg = personPageFanSvg(c.page, c.opts);
    const model = personPageFanModel(c.page, c.opts);
    if (!svg || !model) return '';
    const { P } = c;
    const F = c.S.fan;
    const print = c.opts.mode === 'print';
    const two = model.shape === 'two';
    const look = personPageFanLook(c.page, c.opts, model);
    const btn = (act: string, glyph: string, label: string) =>
        `<button type="button" class="pp-anc-zbtn pp-anc-z${act}" data-fan-zoom-act="${act}" title="${esc(label)}" aria-label="${esc(label)}">${glyph}</button>`;
    // The buttons' corner stays free of the whole fan: nothing of the half circle is under y = 0 but the focus disc;
    // the two-way fan's descendants reach its bottom, so the buttons keep below all of it.
    const floor = two ? Number((model.bounds.y + model.bounds.h).toFixed(3)) : 0;
    const controls = print ? '' : `<div class="pp-anc-zoom" data-fan-zoom-reserve="${floor}">${btn('in', '＋', F.zoomIn)}${btn('out', '−', F.zoomOut)}${btn('fit', '⛶', F.zoomFit)}</div>`
        + `<div class="pp-anc-hint" data-fan-zoom-hint hidden aria-live="polite" data-mac="${esc(F.ctrlHint('⌘'))}">${esc(F.ctrlHint('Ctrl'))}</div>`;
    // A tap leads somewhere in the window, and in a file only through the anchors of a set.
    const taps = c.app || svg.includes('<a href=');
    const meta = two ? P.ancestors.metaTwo(PERSON_PAGE_FAN_GENERATIONS, a.descGens, a.count + a.descCount)
        : P.ancestors.meta(PERSON_PAGE_FAN_GENERATIONS, a.count);
    // The heading says what the fan shows: the ancestors, or with the two-way fan the descendants too (157 P1).
    const head = `<span class="pp-sum-main"><span class="pp-h2-text">${esc(two ? P.ancestors.titleTwo : P.sec.ancestors)}</span> `
        + `<span class="pp-anc-meta">${esc(meta)}</span></span>`
        + foldState('▸', '▾');
    // A deep fan's zoom reaches the scale where its outer ring holds a name (fanZoomMax; the phone's minimum, 1129).
    const namePpu = print ? 0 : fanNameZoomPpu(model.sectors, fanScreenSizes(true).min);
    const zoomAttr = print ? '' : ` data-fan-zoom${namePpu > 0 ? ` data-fan-zoom-ppu="${namePpu.toFixed(3)}"` : ''}`;
    const body = (c.app && !print ? fanSwitchHtml(c, look, model.shape === 'two' ? 'two' : 'half') : '')
        + `<div class="pp-anc-fan${two ? ' pp-anc-fan--two' : ''}${taps ? ' pp-anc-fan--links' : ''}"${zoomAttr} role="group" aria-label="${esc(two ? P.ancestors.fanLabelTwo : P.ancestors.fanLabel)}">${svg}${controls}</div>`
        + fanLegendHtml(c.page, model, look, c.app)
        + (taps && !print ? `<p class="pp-anc-tap">${esc(two ? P.ancestors.tapHintTwo : P.ancestors.tapHint)}</p>` : '');
    return `<section class="pp-sec pp-sec--ancestors" id="pp-sec-ancestors">`
        + fold(c, { key: 'ancestors', id: c.app ? 'pp-ancestors' : 'pp-ancestors-fold', cls: 'pp-ancestors', head, heading: true, body, defaultOpen: true })
        + `</section>`;
}

function section(key: PersonPageSection['key'], title: string, body: string, head = ''): string {
    const h = head || `<h2>${esc(title)}</h2>`;
    return `<section class="pp-sec pp-sec--${key}" id="pp-sec-${key}">${h}${body}</section>`;
}

// ── Story, notes ──

/**
 * A story not approved yet is shown too, marked as a draft in the app's own window (as the story reader does).
 * An output (the file, print, the family pages) prints a draft as the story (spec 145 T8, Milan 28. 11.: the draft is
 * the researcher's word that it is not to be rewritten, not a mark for readers).
 */
function storyDraftTagged(c: Ctx): boolean {
    return c.app && c.opts.links === 'app';
}

function draftTag(c: Ctx, st: Story): string {
    return st.status === 'draft' && storyDraftTagged(c) ? ` <span class="pp-draft-tag">${esc(c.S.story.statusDraft)}</span>` : '';
}

/**
 * What the story's text is based on, one section folded under the prose (spec
 * 1104): the sources it rests on (its pointers and the codes its facts cite,
 * each once; only with the page's Sources group, as every other source of the
 * page), its facts readable, the author's caveat. The window folds it with a
 * button, the file with <details>; print leaves it out (the sources are in the
 * page's Sources section, the facts in the life).
 */
function storyBasisHtml(c: Ctx, st: Story, key: string, id: string): string {
    if (c.opts.mode === 'print') return '';
    const { page, S } = c;
    // The researchers' section still lists the research ids the facts carry.
    for (const f of st.facts ?? []) stripResearchIds(f).ids.forEach(rid => c.ids.add(rid));
    const b = storyBasisShown(page.groups.sources ? c.tree.sources : undefined, st,
        f => stripResearchIds(storyFactText(f, S, page.lang)).text, t => stripResearchIds(t).text);
    if (storyBasisEmpty(b)) return '';
    const L = storyBasisWords(S);
    return fold(c, {
        key, id, cls: 'pp-basis',
        head: `<span class="pp-disc--inline">${esc(storyBasisHead(b, L))} ${foldState('▸', '▾')}</span>`,
        body: `<div class="pp-basis-body">${storyBasisBodyHtml(b, L, { cls: 'pp-basis' })}</div>`,
    });
}

// ── Couple's chapters (spec 027 §5–§6) ──
// A couple's story (Partnership.story) is told whole on both partners' pages,
// as a chapter "Story of the marriage" under the person's own story, in the
// order of the marriages. coupleChapterHtml is a pure block (data → HTML), to
// be reused by a couple's page; the window folds with a button (the open set
// of the page, so Back restores it), the file with <details>, print unfolds.

/** The anchor id of a couple's chapter on the person page (stable: the family tree links to it). */
export function coupleChapterId(unionId: string): string {
    return `pp-story-${unionId.replace(/[^\w-]/g, '_')}`;
}

/** The key of a chapter's fold in the window's open set. */
function coupleChapterFoldKey(unionId: string): string {
    return `story-${unionId.replace(/[^\w-]/g, '_')}`;
}

/**
 * The label of a link to a couple's chapter (the family tree at the wedding,
 * round 3 §4.1): always the fixed "story ↓", never the title (it would run
 * under the cards); '' when the couple has no story.
 */
export function coupleChapterLinkLabel(u: Partnership, lang: Language): string {
    if (!u.story?.text?.trim()) return '';
    return getStringsForLang(lang).personPage.story.link;
}

/** The tooltip and accessible name of that link: "Story of the marriage: {title}" ({name} and {name} without one), a draft marked in the app. */
export function coupleChapterLinkTip(ch: CoupleChapterData, lang: Language, draftTag = true): string {
    const S = getStringsForLang(lang);
    const what = ch.title || (ch.partnerShort ? S.story.couple(ch.selfShort, ch.partnerShort) : ch.selfShort);
    return S.personPage.story.treeTip(what, ch.draft && draftTag);
}

/** What a couple's chapter shows, from the person's side (coupleChapterHtml renders it). */
export interface CoupleChapterData {
    unionId: string;
    /** The page's person first, the partner second (monogram, the names line). */
    selfName: string;
    partnerName: string;
    /** First names for short labels ("Jan and Rozálie"). */
    selfShort: string;
    partnerShort: string;
    selfInitials: string;
    partnerInitials: string;
    partnerId?: PersonId;
    /** "1885–1910" (wedding → end of the union or the first death). */
    years: string;
    /** The title without research ids ('' = none: the two names are the heading). */
    title: string;
    /** The prose as HTML, research ids removed. */
    prose: string;
    draft: boolean;
    /** Research ids the story carried (for the researchers' section). */
    ids: string[];
}

export interface CoupleChapterContext {
    lang: Language;
    /** Window: a button folds the rest; file: <details>; print: all unfolded. */
    mode: PersonPageMode;
    /** Folded to its first paragraph (the chapter follows the person's own story). */
    foldable: boolean;
    /** Window: the chapter is unfolded now. */
    open: boolean;
    /** The partner's name as HTML for "The same story is also on …" ('' = no such line). */
    partnerHtml: string;
    /** Under the prose (inside the fold when folded), e.g. the story's basis. */
    basisHtml?: string;
    /** The app's own window: a draft is tagged (an output prints it as the story, spec 145 T8). */
    draftTag?: boolean;
    /** Two or more chapters on the page (own story + marriages): the tinted surface and the double monogram. */
    tint: boolean;
}

/** The chapter's data from a tree: the person and one of the person's couples with a story (null: none). */
export function coupleChapterData(tree: StromData, person: Person, u: Partnership, lang: Language): CoupleChapterData | null {
    const st = u.story;
    if (!st?.text?.trim()) return null;
    const pid = u.person1Id === person.id ? u.person2Id : u.person1Id;
    const partner = pid ? tree.persons[pid] : undefined;
    const real = partner && !partner.isPlaceholder ? partner : undefined;
    // A bare source code reads as the source's title; the researchers' section still gets the code.
    const stripped = { text: stripResearchIds(nameSourceCodes(st.text, tree.sources)).text, ids: stripResearchIds(st.text).ids };
    const title = st.title?.trim() ? stripResearchIds(st.title).text.trim() : '';
    const short = (p: Person) => p.firstName?.trim() || shownNameOrEmpty(p);
    return {
        unionId: u.id,
        selfName: shownNameOrEmpty(person), partnerName: real ? shownNameOrEmpty(real) : '',
        selfShort: short(person), partnerShort: real ? short(real) : '',
        selfInitials: shownInitials(person),
        partnerInitials: real ? shownInitials(real) : '',
        ...(real ? { partnerId: real.id } : {}),
        years: coupleStoryYears(tree, u, getStringsForLang(lang).personPage.story.until),
        title,
        prose: storyProseHtml(stripped.text, { title: title || undefined, headingLevel: 4 }),
        draft: st.status === 'draft',
        ids: stripped.ids,
    };
}

/** A couple's chapter: kicker with the years (always), title, prose, "also on …"; tinted with a double monogram from two chapters. */
export function coupleChapterHtml(ch: CoupleChapterData, cx: CoupleChapterContext): string {
    const S = getStringsForLang(cx.lang);
    const P = S.personPage;
    const id = coupleChapterId(ch.unionId);
    const pair = ch.partnerName ? S.story.couple(ch.selfName, ch.partnerName) : ch.selfName;
    const mono = !cx.tint ? '' : `<span class="pp-ch-mono" aria-hidden="true"><span>${esc(ch.selfInitials || '?')}</span>`
        + (ch.partnerName ? `<span>${esc(ch.partnerInitials || '?')}</span>` : '') + `</span>`;
    const tag = ch.draft && cx.draftTag ? ` <span class="pp-draft-tag">${esc(S.story.statusDraft)}</span>` : '';
    const head = `<div class="pp-ch-head">${mono}<div class="pp-ch-headtext">`
        + `<p class="pp-kicker pp-ch-kicker">${esc(P.story.couple(ch.years))}</p>`
        + (ch.title ? `<p class="pp-ch-pair">${esc(pair)}</p>` : '')
        + `</div></div><h3 class="pp-ch-title">${esc(ch.title || pair)}${tag}</h3>`;
    const basis = cx.basisHtml ?? '';
    const { lead, rest } = cx.foldable && cx.mode !== 'print' ? splitProseLead(ch.prose) : { lead: ch.prose, rest: '' };
    const label = (closed: string, open: string) =>
        `<span class="pp-st-closed">${esc(closed)}</span><span class="pp-st-open">${esc(open)}</span>`;
    let text: string;
    let toggle = '';
    if (!rest) {
        text = `<div class="pp-prose">${lead}</div>${basis}`;
    } else if (cx.mode === 'app') {
        text = `<div class="pp-prose">${lead}</div>`
            + `<div class="pp-ch-rest" id="${id}-rest"${cx.open ? '' : ' hidden'}><div class="pp-prose">${rest}</div>${basis}</div>`;
        toggle = `<button type="button" class="pp-ch-more" aria-expanded="${cx.open}" aria-controls="${id}-rest" `
            + `data-pp-toggle="${esc(coupleChapterFoldKey(ch.unionId))}">${label(P.story.readAll, P.story.collapse)}</button>`;
    } else {
        // The file: the first paragraph outside, the rest in <details> (the summary reads as a link).
        // Opened, the summary gives way to "Collapse ▴" at the chapter's end, as in the window (the
        // file's script closes the fold; without a script the summary stays the one control).
        text = `<div class="pp-prose">${lead}</div>`
            + `<details class="pp-ch-fold"><summary class="pp-ch-more">${label(P.story.readAll, P.story.collapse)}</summary>`
            + `<div class="pp-prose">${rest}</div>${basis}</details>`;
        toggle = `<button type="button" class="pp-ch-more pp-ch-less js-only" data-pp-fold-close>${esc(P.story.collapse)}</button>`;
    }
    const also = cx.partnerHtml
        ? `<span class="pp-ch-also">${esc(P.story.also('\u0000')).replace('\u0000', cx.partnerHtml)}</span>` : '';
    const lessOnly = !also && toggle.includes('pp-ch-less');
    const foot = toggle || also ? `<p class="pp-ch-foot${lessOnly ? ' pp-ch-foot--less' : ''}">${toggle}${also}</p>` : '';
    return `<div class="pp-couple-story${cx.tint ? ' pp-couple-story--tint' : ''}" id="${id}" tabindex="-1">${head}${text}${foot}</div>`;
}

/** A link that unfolds a couple's chapter and scrolls to it (window: a button; file: an anchor). */
function storyJumpHtml(c: Ctx, unionId: string, label: string, cls = 'pp-story-jump', tip = '', inner = ''): string {
    const id = coupleChapterId(unionId);
    const t = tip ? ` title="${esc(tip)}" aria-label="${esc(tip)}"` : '';
    const content = inner || esc(label);
    if (c.app) return `<button type="button" class="pp-link ${cls}" data-pp-story="${esc(id)}"${t}>${content}</button>`;
    return `<a class="${cls}" href="#${esc(id)}" data-pp-story="${esc(id)}"${t}>${content}</a>`;
}

/**
 * The family tree's link to a couple's chapter at the wedding (§5.1, round 3
 * §4.1): "story ↓" with the title in the tooltip; where the gap between the
 * cards is narrow only "↓" (CSS); '' when the page has no chapter for the
 * couple (no story, or privacy left it out with a living partner).
 */
function coupleChapterLinkHtml(c: Ctx, u: Partnership): string {
    const shown = c.tree.partnerships[u.id];
    if (!shown || !c.person.partnerships.includes(u.id)) return '';
    const label = coupleChapterLinkLabel(shown, c.page.lang);
    const ch = label ? coupleChapterData(c.tree, c.person, shown, c.page.lang) : null;
    if (!ch) return '';
    const inner = `<span class="pp-ft-story-l">${esc(label)}</span><span class="pp-ft-story-s" aria-hidden="true">↓</span>`;
    return storyJumpHtml(c, u.id, label, 'pp-ft-story', coupleChapterLinkTip(ch, c.page.lang, storyDraftTagged(c)), inner);
}

/**
 * Under the person's story (spec 145 T4): "House No. N ›" for each house the person lived in that has a
 * story, a draft too, leading to the house's story (its text is not repeated here); '' without one, or in a file without the
 * house's page.
 */
function storyHousesHtml(c: Ctx): string {
    const has = c.opts.houseStory;
    if (!has) return '';
    const I = c.S.houses.integration;
    const seen = new Set<HouseId>();
    const links: string[] = [];
    for (const h of c.page.houses?.list ?? []) {
        if (seen.has(h.id)) continue;
        seen.add(h.id);
        if (!has(h.id)) continue;
        const link = houseLinkHtml(c, h.id, esc(I.houseLink(houseLabel(h.text))), I.houseTip(h.text), 'story');
        if (link) links.push(link);
    }
    return links.length ? `<p class="pp-story-houses">${links.join(' ')}</p>` : '';
}

function storyHtml(c: Ctx): string {
    const { P, S, person } = c;
    const own = person.story?.text?.trim() ? person.story : undefined;
    const chapters = coupleStories(c.tree, person)
        .map(u => ({ u, ch: coupleChapterData(c.tree, person, u, c.page.lang) }))
        .filter((x): x is { u: Partnership; ch: CoupleChapterData } => !!x.ch);
    if (!own && !chapters.length) return '';
    let head = `<h2 class="pp-kicker pp-story-kicker">${esc(P.sec.story)}</h2>`;
    let body = '';
    if (own) {
        stripResearchIds(own.text).ids.forEach(id => c.ids.add(id));
        // A bare source code reads as the source's title.
        const stripped = stripResearchIds(nameSourceCodes(own.text, c.tree.sources));
        const title = own.title?.trim() ? stripResearchIds(own.title).text : '';
        const tag = draftTag(c, own);
        head = title
            ? `<p class="pp-kicker">${esc(P.sec.story)}${tag}</p><h2 class="pp-story-title">${esc(title)}</h2>`
            : `<h2 class="pp-kicker pp-story-kicker">${esc(P.sec.story)}${tag}</h2>`;
        body += `<div class="pp-prose">${storyProseHtml(stripped.text, { title: title || undefined, headingLevel: 3 })}</div>`
            + storyBasisHtml(c, own, 'basis', 'pp-basis');
        // Continued reading (§6.1): the own story leads on to the marriages' chapters.
        if (chapters.length) {
            const links = chapters.map(({ u, ch }) =>
                storyJumpHtml(c, u.id, `${ch.title || (ch.partnerShort ? S.story.couple(ch.selfShort, ch.partnerShort) : ch.selfShort)} ↓`));
            body += `<p class="pp-story-cont"><span>${esc(P.story.continues)}</span> ${links.join(' ')}</p>`;
        }
    }
    for (const { u, ch } of chapters) {
        ch.ids.forEach(id => c.ids.add(id));
        const uid = u.id.replace(/[^\w-]/g, '_');
        body += coupleChapterHtml(ch, {
            lang: c.page.lang, mode: c.opts.mode, draftTag: storyDraftTagged(c),
            // After the person's own story a chapter folds to its first paragraph; alone it is whole.
            foldable: !!own, open: isOpen(c, coupleChapterFoldKey(u.id)),
            // Every chapter on the page counts (round 2): the tone from two.
            tint: (own ? 1 : 0) + chapters.length >= 2,
            partnerHtml: ch.partnerId ? personLink(c, esc(ch.partnerName), ch.partnerId) : '',
            basisHtml: storyBasisHtml(c, u.story!, `basis-${uid}`, `pp-basis-${uid}`),
        });
    }
    body += storyHousesHtml(c);
    return section('story', P.sec.story, body, head);
}

function notesHtml(c: Ctx): string {
    const notes = c.person.notes?.trim();
    // The person's contact (spec 134 K0.10): in the app's window only, never in a page a file carries.
    const emails = c.app ? cleanEmails(c.person.emails) ?? [] : [];
    if (!notes && emails.length === 0) return '';
    let body = '';
    if (notes) {
        const stripped = stripResearchIds(notes);
        stripped.ids.forEach(id => c.ids.add(id));
        body += `<p class="pp-notes-text">${esc(stripped.text)}</p>`;
    }
    if (emails.length > 0) {
        const links = emails.map(e => `<a href="${esc(`mailto:${encodeURIComponent(e).replace(/%40/g, '@')}`)}">${esc(e)}</a>`);
        body += `<p class="pp-contact">${esc(c.S.labels.emails)}: ${links.join(', ')}</p>`;
    }
    return section('notes', c.P.sec.notes, body);
}

// ── Timeline ──

/** The year column: a span of years ("1950–1960") may break after the dash, never under the marker. */
/**
 * A span of years (round 3 §2.8). `cell` (the timeline's narrow year column):
 * always two lines, the start in bold, "–1790" under it, never a dash left at
 * a line's end; `inline` (labels, a card's footer): one piece that does not
 * break. The same year twice is the year alone.
 */
export function yearRangeHtml(a: string, b: string, mode: 'cell' | 'inline'): string {
    if (!b || a === b) return esc(a);
    if (mode === 'inline') return `<span class="pp-nw">${esc(`${a}–${b}`)}</span>`;
    return `<span class="pp-yr"><b>${esc(a)}</b><small>–${esc(b)}</small></span>`;
}

function yearCell(label: string): string {
    const range = label.match(/^(.+?)–(.+)$/);
    if (range) return `<span class="pp-y">${yearRangeHtml(range[1], range[2], 'cell')}</span>`;
    // A worded year ("před 1965", "um 1965"): the word small above the year, as a range's end below it.
    const worded = label.match(/^(\D+?)\s+(\d+)$/);
    return `<span class="pp-y">${worded ? `<span class="pp-yr"><small>${esc(worded[1])}</small><b>${esc(worded[2])}</b></span>` : esc(label)}</span>`;
}

/**
 * A timeline row's year: the row's date keeps its precision ("před 1965", "um 1798", "1950–1960"), as in the
 * header; a birth, a wedding or a child's birth as an event (spec 166 C19).
 */
function rowYearText(c: Ctx, pt: LifelinePoint): string {
    const date = pointDate(c, pt);
    if (yearOf(date) === pt.year) {
        const precise = personPageYear(date, c.page.lang);
        if (precise && precise !== String(pt.year)) return precise;
    }
    return pt.yearLabel ?? String(pt.year);
}

/** Rows of a moment: a range of their date is how uncertain it is, not how long it lasted. */
const MOMENT_KINDS = new Set<LifelinePoint['kind']>(['birth', 'death', 'marriage', 'divorce', 'child']);

/**
 * A row's year short as a bound of its segment, its uncertainty kept ("~1798", "<1850"; spec 166 C19). A range
 * stays whole at a moment ("1802–1804": born then); an event's range or period (a teacher 1902–1944) gives the
 * year it began, as a bound of a span is no span.
 */
function rowShortYear(c: Ctx, r: PersonPageTimelineRow): string {
    if (r.kind === 'hist') return String(r.item.year);
    const date = pointDate(c, r.point);
    const d = parseFlexDate(date);
    if (!d || d.year !== r.point.year) return String(r.point.year);
    if (d.end && (d.period || !MOMENT_KINDS.has(r.point.kind))) return d.period ? `${d.qualifier}${d.year}` : String(d.year);
    return shownYear(date);
}

/**
 * A titled segment's years ("vor der Heirat ~1798", "1823–<1850"): its first and last year as the person's rows
 * of that year show it (an exact one first); a history row gives the bare year.
 */
function segYearsText(c: Ctx, s: PersonPageTimelineSegment): string {
    const label = (y: number): string => {
        const labels = s.rows.filter(r => r.kind !== 'hist' && rowYear(r) === y).map(r => rowShortYear(c, r));
        return labels.find(l => l === String(y)) ?? labels[0] ?? String(y);
    };
    return yearSpanText({ from: s.from, to: s.to, fromLabel: label(s.from), toLabel: label(s.to) });
}

function eventOf(c: Ctx, pt: LifelinePoint): LifeEvent | undefined {
    return pt.eventId ? c.person.events?.find(e => e.id === pt.eventId) : undefined;
}

function pointDate(c: Ctx, pt: LifelinePoint): string | undefined {
    const u = pt.partnershipId ? c.tree.partnerships[pt.partnershipId] : undefined;
    switch (pt.kind) {
        case 'birth': return c.person.birthDate;
        case 'death': return c.person.deathDate;
        case 'marriage': return u?.startDate;
        case 'divorce': return u?.endDate;
        case 'child': return pt.relatedId ? c.tree.persons[pt.relatedId as PersonId]?.birthDate : undefined;
        case 'event': return eventOf(c, pt)?.date;
        case 'participation': return pt.participation?.date;
        case 'coupleEvent': return u?.events?.find(e => e.id === pt.eventId)?.date;
        case 'childEvent': {
            const kid = pt.relatedId ? c.tree.persons[pt.relatedId as PersonId] : undefined;
            if (pt.childEvent === 'death') return kid?.deathDate;
            if (pt.childEvent === 'burial') return kid?.events?.find(e => e.type === 'burial')?.date;
            return undefined;
        }
    }
}

function exactDate(c: Ctx, value: string | undefined): string {
    const d = parseFlexDate(value);
    return d && d.month !== undefined ? personPageDate(value, c.page.lang) : '';
}

function participantNames(c: Ctx, list: readonly EventParticipant[] | undefined, role?: EventParticipant['role']): string {
    return (list ?? []).filter(p => !role || p.role === role).map(p => {
        const linked = p.personId ? c.tree.persons[p.personId] : undefined;
        const name = linked ? shownNameOrEmpty(linked) : p.name?.trim() ?? '';
        return name ? personLink(c, esc(name), linked?.id) : '';
    }).filter(Boolean).join(', ');
}

/**
 * The age a record gives at a row's event (deathAge, an event's age, the age at
 * a wedding), only when it differs from the age the dates give or the dates give
 * none (§0.6); '' otherwise. A plain number of years is worded, anything else
 * ("3 měsíce", "kojenec") is quoted as written.
 */
function recordedAgeText(c: Ctx, recorded: string | undefined, eventDate: string | undefined): string {
    const text = recorded?.trim();
    if (!text) return '';
    if (recordedAgeGap(text, ageBirthDate(c.person), eventDate) === 0) return '';
    const a = readRecordedAge(text);
    return a?.kind === 'span' && !a.qualifier && !a.months && !a.weeks && !a.days
        ? c.P.detail.recordedAge(a.years) : c.P.detail.recordedAs(text);
}

function detailsLine(c: Ctx, pt: LifelinePoint, merged?: LifelinePoint): string {
    const { P } = c;
    const parts: string[] = [];
    const date = exactDate(c, pointDate(c, pt));
    // A part at another's event: its date alone, no marks, sources or ages (spec 085 §5).
    if (pt.kind === 'participation') return date ? `<span class="pp-dt">${esc(date)}</span>` : '';
    // The row's fact's mark after its date (spec 167 §2; without a date it stands after the row's text, rowText).
    if (date) parts.push(glueMark(esc(date), pointMark(c, pt)));
    if (merged) {
        const md = pointDate(c, merged);
        const label = merged.eventType === 'baptism' ? P.detail.baptism : P.detail.burial;
        const mdText = personPageDate(md, c.page.lang);
        // The merged baptism's or burial's own mark after its date and place.
        if (mdText) {
            parts.push(glueMark(esc(label(mdText)) + (merged.place && merged.place !== pt.place ? `, ${placeLink(c, merged.place)}` : ''),
                pointMark(c, merged)));
        }
    }
    const ev = eventOf(c, pt);
    const bapt = merged ? eventOf(c, merged) : undefined;
    const u = pt.partnershipId ? c.tree.partnerships[pt.partnershipId] : undefined;
    const godSrc = ev?.type === 'baptism' ? ev : bapt?.type === 'baptism' ? bapt : undefined;
    // The book's Brief and Normal detail leave the people around out (§4.4).
    const people = !c.book || c.book.people;
    if (godSrc && people) {
        const g = participantNames(c, godSrc.participants, 'godparent');
        if (g) parts.push(P.detail.godparents('\u0000').split('\u0000').map(esc).join(g));
    }
    const witnessList = pt.kind === 'marriage' ? u?.participants
        : pt.kind === 'coupleEvent' ? u?.events?.find(e => e.id === pt.eventId)?.participants : ev?.participants;
    const w = people ? participantNames(c, witnessList, 'witness') : '';
    if (w) parts.push(P.detail.witnesses('\u0000').split('\u0000').map(esc).join(w));
    if (ev && ev.type !== 'baptism' && people) {
        const others = participantNames(c, ev.participants?.filter(p => p.role !== 'witness' && p.role !== 'godparent'));
        if (others) parts.push(c.S.personModal.lifelineWith('\u0000').split('\u0000').map(esc).join(others));
    }
    if (pt.details?.cause) parts.push(esc(pt.details.cause));
    const age = recordedAgeText(c, pt.details?.age, pointDate(c, pt));
    if (age) parts.push(esc(age));
    const mergedAge = merged && merged.details?.age?.trim() !== pt.details?.age?.trim()
        ? recordedAgeText(c, merged.details?.age, pointDate(c, merged)) : '';
    if (mergedAge) parts.push(esc(mergedAge));
    const note = pt.kind === 'event' && ev?.note?.trim() && !pt.detail ? ev.note.trim()
        : pt.kind === 'marriage' ? u?.note?.trim() : '';
    if (note) parts.push(esc(stripResearchIds(note).text));
    if (pt.details?.address) parts.push(houseAddressHtml(c, pt.place, pt.details.address));
    if (!parts.length) return '';
    const line = parts.join(' · ');
    const plainLen = line.replace(/<[^>]*>/g, '').length;
    if (plainLen <= 140 || c.book) return `<span class="pp-dt">${line}</span>`;
    return `<details class="pp-dtx"><summary><span class="pp-dt">${line}</span><span class="pp-more">${esc(P.more)} ▸</span></summary></details>`;
}

/** How the rows of `points` say the relation to the person (spec 164 §12): the page's language and links, the twin names. */
function kinCtxOf(c: Ctx, points: readonly LifelinePoint[]): KinRowCtx {
    return {
        data: c.tree, xId: c.person.id, lang: c.page.lang, S: c.S, esc,
        twins: twinNames(points, c.tree),
        nameHtml: (id, name) => personLink(c, esc(nameOf(c, id as PersonId) || name), id as PersonId),
        shielded: id => shielded(c, id as PersonId),
    };
}

function rowText(c: Ctx, pt: LifelinePoint, merged?: LifelinePoint): string {
    const text = rowTextOnly(c, pt, merged);
    // A row without an exact date: the fact's mark after the row's text (its place); with one, after the date (detailsLine).
    if (!c.page.marks || pt.kind === 'participation' || exactDate(c, pointDate(c, pt))) return text;
    return glueMark(text, pointMark(c, pt));
}

function rowTextOnly(c: Ctx, pt: LifelinePoint, merged?: LifelinePoint): string {
    const { S, P } = c;
    const pm = S.personModal;
    const place = pt.place ? ` <span class="pp-place">· ${placeLink(c, pt.place)}</span>` : '';
    const kin = c.kin ?? kinCtxOf(c, [pt]);
    const text = kinPointHtml(kin, pt, !!merged);
    if (text !== null) return `${text}${pt.kind === 'child' ? '' : place}`;
    switch (pt.kind) {
        case 'birth': return `${esc(merged ? P.ev.birthBaptism : pm.lifelineBorn)}${place}`;
        case 'death': return `${esc(merged ? P.ev.deathBurial : pm.lifelineDied)}${place}`;
        case 'participation': {
            const part = pt.participation;
            if (!part) return '';
            const role = esc(derivedRoleLabel(part, c.person.gender, S));
            // In the app the role opens the event at whose it is (a baptism at the child, a wedding at the couple).
            const open = c.app && c.opts.links === 'app' && !c.page.readOnly;
            const head = open
                ? `<button type="button" class="pp-part-open" data-pp-action="derived-event" data-pp-event="${esc(part.eventId)}"`
                    + (part.ownerPersonId ? ` data-pp-owner="${esc(part.ownerPersonId)}"` : ` data-pp-union="${esc(part.partnershipId ?? '')}"`)
                    + ` title="${esc(S.events.derivedOpen(derivedEventWord(part, S), part.subjects.map(pid => nameOf(c, pid)).filter(Boolean).join(', ')))}">${role}</button>`
                : `<span class="pp-part-role">${role}</span>`;
            // A relative the event is of: the relation before the name (spec 164 §12).
            return `${head} ${kinNamesHtml(kin, part.subjects)}${place}`;
        }
        case 'coupleEvent': {
            const label = esc(coupleEventLabelIn({ type: pt.coupleType ?? 'custom', customLabel: pt.customLabel }, S));
            return `${kinCoupleEventHtml(kin, pt, label)}${place}`;
        }
        default: {
            const label = lifeEventLabel({ type: pt.eventType ?? 'custom', customLabel: pt.customLabel }, S);
            const detail = pt.detail ? `: ${esc(stripResearchIds(pt.detail).text)}` : '';
            return `${esc(label)}${detail}${place}`;
        }
    }
}

/** The persons a part at another's event is of ("Anežka Hurdálková", "Václav Hurdálek a Ludmila Kalinová"), each a link to their page. */
function participationNames(c: Ctx, part: DerivedParticipation): string {
    const names = part.subjects.filter(pid => c.tree.persons[pid])
        .map(pid => personLink(c, esc(nameOf(c, pid) || '?'), pid));
    return names.length ? joinAnd(c.page.lang, names) : '';
}

/** A row's mark in the circle on the line: the person card's own glyph (one definition), 13 px. */
function markOf(pt: LifelinePoint): string {
    return lifelineGlyphOrDot(pt, 13);
}

/**
 * The first excerpt of the first source cited at a birth / marriage / death
 * row: each list in the order shown (spec 095 K1.1 — the main citation, the
 * event's own record), the fact's own before the merged event's.
 */
function mainExcerpt(c: Ctx, pt: LifelinePoint, merged?: LifelinePoint): { source: Source; excerpt: SourceExcerpt; event: PersonPageCaptionEvent } | null {
    if (!c.page.groups.excerpts) return null;
    const ids: string[] = [];
    let event: PersonPageCaptionEvent;
    const personId = c.person.id;
    const mergedIds = (): string[] => {
        const ev = merged ? eventOf(c, merged) : undefined;
        return ev ? shownCitationsOn(c.tree, c.person, { personId, eventId: ev.id }, ev.sourceIds) : [];
    };
    if (pt.kind === 'birth') {
        ids.push(...shownCitationsOn(c.tree, c.person, { personId, fact: 'birth' }, c.person.birthSourceIds), ...mergedIds());
        event = merged ? 'birthBaptism' : 'birth';
    } else if (pt.kind === 'death') {
        ids.push(...shownCitationsOn(c.tree, c.person, { personId, fact: 'death' }, c.person.deathSourceIds), ...mergedIds());
        event = merged ? 'deathBurial' : 'death';
    } else if (pt.kind === 'marriage' && pt.partnershipId) {
        const u = c.tree.partnerships[pt.partnershipId];
        if (u) ids.push(...shownCitationsOn(c.tree, u, { partnershipId: u.id }, u.sourceIds));
        event = 'marriage';
    } else return null;
    for (const sid of ids) {
        if (c.mainEx.has(sid)) continue;
        const s = c.tree.sources?.[sid];
        const e = s?.excerpts?.[0];
        if (s && e && safeImage(e.dataUrl)) return { source: s, excerpt: e, event };
    }
    return null;
}

/** An excerpt's link to its scan in the archive: its own page, else (an event's excerpt) the source's page. */
function scanLink(c: Ctx, e: SourceExcerpt, sourceUrl?: string): string {
    return extLink(e.pageUrl, c.P.sources.archiveScan) || extLink(sourceUrl, c.P.sources.archivePage);
}

function figureHtml(c: Ctx, src: string, caption: string, id?: string, link = ''): string {
    const idAttr = id ? ` id="${id}"` : '';
    const scan = link ? `<p class="pp-fig-scan">${link}</p>` : '';
    if (c.imgs) {
        // The file: the image's class (embedded once), a link into its light box when the gallery has it.
        const n = c.galIndex.get(src.replace(/\s+/g, ''));
        const img = imgHtml(c, src, caption, 'pp-fig-img');
        const pic = n
            ? `<a class="pp-fig-link" href="#obr-${n}" aria-label="${esc(`${c.P.zoom}: ${caption}`)}">${img}<span class="pp-zoom" aria-hidden="true">⤢</span></a>`
            : img;
        return `<figure class="pp-fig"${idAttr}>${pic}<figcaption>${esc(caption)}</figcaption>${scan}</figure>`;
    }
    const tile = waitTileHtml(c, src, 'pp-fig-img', 'div');
    if (tile) return `<figure class="pp-fig"${idAttr}>${tile}<figcaption>${esc(caption)}</figcaption>${scan}</figure>`;
    const zoom = c.app ? `<button type="button" class="pp-zoom" data-pp-zoom aria-label="${esc(c.P.zoom)}">⤢</button>` : '';
    return `<figure class="pp-fig"${idAttr}><img ${imageAddrAttr(src)} alt="${esc(caption)}" loading="lazy">${zoom}`
        + `<figcaption>${esc(caption)}</figcaption>${scan}</figure>`;
}

/** A history event's mark on the page: the research's own records, the place's history, else the region's. */
function histScope(ev: LifelineHistoryItem['ev']): 'region' | 'place' | 'local' {
    return ev.scope === 'local' ? 'local' : ev.scope === 'place' ? 'place' : 'region';
}

function histRowHtml(c: Ctx, item: LifelineHistoryItem): string {
    const { S } = c;
    const ev = item.ev;
    const scope = histScope(ev);
    const kindName = S.history.kinds[ev.kind] ?? ev.kind;
    const opticalDy = HISTORY_KIND_OPTICAL_DY[ev.kind] ?? 0;
    const meta: string[] = [];
    meta.push(`<span class="pp-hist-kind">${esc(kindName)}</span>`);
    // "age 24–39" is one piece: the footer wraps it whole to the next line (round 3 §2.8).
    if (item.age) meta.push(`<span class="pp-nw">${esc(item.age)}</span>`);
    if (item.regionLabel) meta.push(esc(item.regionLabel));
    if (item.byParents) meta.push(esc(S.history.byParents));
    if (ev.source) {
        const link = extLink(ev.source.url, historySourceLabel(ev.source));
        if (link) meta.push(`${esc(S.history.source)} ${link}`);
    } else if (ev.local?.cite) {
        meta.push(`${esc(S.history.source)} ${esc(stripResearchIds(ev.local.cite).text)}`);
    }
    const quote = ev.source?.quote?.trim();
    if (quote) {
        meta.push(`<details class="pp-quote"${c.app ? '' : ' open'}><summary>${esc(S.history.quote)} ▸</summary>`
            + `<blockquote>${esc(S.history.quoted(quote))}</blockquote></details>`);
    }
    const langAttr = item.textLang && item.textLang !== c.page.lang ? ` lang="${esc(item.textLang)}"` : '';
    return `<div class="pp-row pp-row--hist"${anchorAttr(c, chartHistAnchorId(ev.id))}>${yearCell(item.yearLabel ?? String(item.year))}`
        // The kind's symbol in the circle (the origin's colour), the origin (◇ ▲ ■) small at its corner (round 3 §10, 10c).
        // Optically centred in the circle (Kolo 4 point 5): a per-kind nudge, via --dy on the circle.
        + `<span class="pp-m"><span class="pp-mk pp-mk-h is-${scope}"${opticalDy ? ` style="--dy:${opticalDy}px"` : ''} title="${esc(kindName)}" aria-hidden="true">`
        + `${historyKindSvg(ev.kind, 14)}<span class="pp-mk-o" aria-hidden="true"></span></span></span>`
        + `<div class="pp-t"><div class="pp-hist"><p${langAttr}>${esc(stripResearchIds(item.text).text)}</p>`
        + `<div class="pp-hist-meta">${meta.join('<span aria-hidden="true">·</span>')}</div></div></div></div>`;
}

/**
 * The "with Terezie, Bohumil, Anežka" line of a shared event (spec 085 §2b):
 * the given names lead to those persons' pages, the whole name in the
 * title; in print the whole names, plain. In the app's window the rest of
 * the line opens the event's editor from this person's side.
 */
function sharedLineOf(c: Ctx, pt: LifelinePoint): string {
    return pt.kind === 'event' && pt.eventId ? sharedLineFor(c, pt.eventId, true) : '';
}

/** The line of the person's event `eventId` ('' for an event of one person); `canOpen`: the line may open the editor. */
function sharedLineFor(c: Ctx, eventId: string, canOpen: boolean): string {
    const line = c.page.shared?.get(eventId);
    if (!line) return '';
    const print = c.opts.mode === 'print' || !!c.book;
    const nameHtml = (n: SharedWithLine['names'][number]): string => {
        const text = esc(n.text);
        const title = n.full !== n.text ? ` title="${esc(n.full)}"` : '';
        if (!linkable(c, n.personId)) return title ? `<span${title}>${text}</span>` : text;
        if (inSet(c)) return setLinkHtml(c, 'pp-link', { person: n.personId }, text, title);
        return `<button type="button" class="pp-link" data-pp-person="${esc(n.personId)}"${title}>${text}</button>`;
    };
    const open = canOpen && c.app && c.opts.links === 'app' && !c.page.readOnly;
    const attrs = open
        ? ` data-pp-action="shared-event" data-pp-event="${esc(eventId)}" title="${esc(c.S.events.sharedLineOpen)}"`
        : '';
    return sharedWithLineHtml(line, {
        lead: c.S.events.sharedLine, more: c.S.events.sharedLineMore, esc, nameHtml, mark: !print, attrs, open,
    });
}

function timelineHtml(c: Ctx): string {
    const { P, page, person } = c;
    const points = computePersonLifeline(page.tree, page.personId, {
        childEvents: page.groups.childEvents, participations: page.participations,
    });
    const segs = personPageTimeline(points, page.history, {
        childEvents: page.groups.childEvents, history: page.groups.history, living: page.living.has(person.id),
    });
    c.kin = kinCtxOf(c, points);
    if (!segs.length) return '';
    let marriageNo = 0;
    const rowHtml = (r: PersonPageTimelineRow): string => {
        if (r.kind === 'hist') return histRowHtml(c, r.item);
        const pt = r.point;
        const cls = r.kind === 'kid' ? 'pp-row--kid' : pt.kind === 'participation' ? 'pp-row--own pp-row--part' : 'pp-row--own';
        const ex = r.kind === 'own' ? mainExcerpt(c, pt, r.merged) : null;
        let fig = '';
        if (ex) {
            const anchor = pt.kind === 'birth' ? 'pp-ex-birth' : pt.kind === 'death' ? 'pp-ex-death' : `pp-ex-marriage-${++marriageNo}`;
            const label = pt.kind === 'marriage' ? c.S.personSources.citeUnion(pt.year)
                : `${r.merged ? (pt.kind === 'birth' ? P.ev.birthBaptism : P.ev.deathBurial) : c.S.events.types[pt.kind === 'birth' ? 'birth' : 'death']} ${pt.year}`;
            c.mainEx.set(ex.source.id, { anchor, label });
            const caption = P.excerptCaption(ex.event, registerKindOf(ex.source.title), pt.place ?? '', pt.year);
            fig = figureHtml(c, shownExcerpt(ex.excerpt), caption, anchor, scanLink(c, ex.excerpt, ex.source.url));
        }
        // The life chart's and the places list's anchors (#osa-…): the row, and inside it the point merged in.
        const id = anchorAttr(c, chartAnchorId(pt.sortKey));
        const mergedId = r.merged ? anchorAttr(c, chartAnchorId(r.merged.sortKey)) : '';
        return `<div class="pp-row ${cls}"${id}>${yearCell(rowYearText(c, pt))}`
            + `<span class="pp-m"><span class="pp-mk" aria-hidden="true">${markOf(pt)}</span></span>`
            + `<div class="pp-t">${mergedId ? `<span class="pp-osa-anchor"${mergedId}></span>` : ''}`
            + `${rowText(c, pt, r.merged)}${detailsLine(c, pt, r.merged)}${sharedLineOf(c, pt)}${fig}</div></div>`;
    };
    const segHtml = segs.map(s => {
        const has = new Set(s.rows.map(r => r.kind));
        const cls = ['pp-seg', ...[...has].map(k => `pp-seg--${k}`)].join(' ');
        const title = s.titled
            ? `<div class="pp-seg-title">${esc(segTitle(P, s))}<span class="pp-seg-years">${esc(segYearsText(c, s))}</span></div>`
            : '';
        return `<div class="${cls}">${title}${s.rows.map(rowHtml).join('')}</div>`;
    }).join('');
    // The switches apply to the life chart too (its history row, the children's lines).
    const chart = c.chart;
    const hasHist = segs.some(s => s.rows.some(r => r.kind === 'hist')) || !!chart?.history.length;
    const hasKid = segs.some(s => s.rows.some(r => r.kind === 'kid')) || !!chart?.lines.some(l => l.kind === 'child');
    const sw = (key: 'history' | 'childEvents', label: string) =>
        `<button type="button" class="pp-toggle${c.app ? '' : ' js-only'}" role="switch" aria-checked="${c.opts.toggles[key]}" data-pp-switch="${key}">${esc(label)}</button>`;
    const toggles = [hasHist ? sw('history', P.toggle.history) : '', hasKid ? sw('childEvents', P.toggle.childEvents) : ''].join('');
    const head = `<div class="pp-sec-head"><h2>${esc(P.sec.timeline)}</h2>${toggles ? `<div class="pp-toggles">${toggles}</div>` : ''}</div>`;
    // The legend names only the marks the rows carry (a page with regional history alone shows "◇ Regional history").
    const scopes = new Set(segs.flatMap(s => s.rows.flatMap(r => r.kind === 'hist' ? [histScope(r.item.ev)] : [])));
    const legendItems = ([['region', '◇'], ['place', '▲'], ['local', '■']] as const).filter(([k]) => scopes.has(k))
        .map(([k, mark]) => `<span><span class="pp-hm pp-hm--${k}" aria-hidden="true">${mark}</span>${esc(P.legend[k])}</span>`);
    // Under it the kinds the page shows (text rows and the chart's history row), in HISTORY_KINDS order:
    // in the file and in print the only key to the symbols (round 3 §10).
    const kindsShown = new Set<string>([
        ...segs.flatMap(s => s.rows.flatMap(r => r.kind === 'hist' ? [r.item.ev.kind as string] : [])),
        ...(chart?.history ?? []).map(h => h.kind),
    ]);
    const kindItems = HISTORY_KINDS.filter(k => kindsShown.has(k))
        .map(k => `<span><span class="pp-lk" aria-hidden="true">${historyKindSvg(k, 12)}</span>${esc(c.S.history.kinds[k] ?? k)}</span>`);
    const legend = (legendItems.length ? `<p class="pp-legend">${legendItems.join('')}</p>` : '')
        + (kindItems.length ? `<p class="pp-legend-kinds">${kindItems.join('')}</p>` : '');
    // Slot 7 (§2.1): the life chart above the text timeline.
    const chartHtml = chart
        ? `<div class="pp-chart-host pp-wide">${lifeChartHtml(chart, { lang: c.page.lang, mode: c.app ? 'app' : 'file', ...(c.opts.chartWidth ? { width: c.opts.chartWidth } : {}) })}</div>`
        : '';
    return section('timeline', P.sec.timeline, chartHtml + legend + segHtml + historyNoPlaceHtml(c), head);
}

/** "Neither this person nor the parents have a place with a year…" under the rows (spec 166 D7; the card's sentence). */
function historyNoPlaceHtml(c: Ctx): string {
    return c.page.historyNoPlace && c.page.groups.history ? `<p class="pp-hist-none">${esc(c.S.history.stateNoPlace)}</p>` : '';
}

// ── The family book's print blocks (1031 §5.5): the same rows, set for paper ──

/** What the book's person block takes from the timeline (§4.4). */
export interface PersonBookTimelineOptions {
    /**
     * 'main': birth, baptism, marriages, the children's births (merged), moves, occupations, censuses, military service,
     * naturalization, the events shared with others, the parts at others' events, death, burial; 'all': every row.
     */
    rows: 'main' | 'all';
    /** The main excerpts (birth, marriage, death) under their rows. */
    figures: boolean;
    /** The people around (godparents, witnesses) in the rows' details. */
    people: boolean;
    /** History rows at most (0: none). */
    historyMax: number;
    /** "and 4 more children until 1857" after the first child's row ('main'); the year as shown ("~1857"). */
    moreChildren: (n: number, until: string) => string;
    /** A marker after a figure's caption (the book's source number). */
    cite?: (sourceId: string) => string;
    /** Shared events the family's "Family together" block already tells (spec 085 §2h): their rows are left out. */
    skipShares?: ReadonlySet<string>;
}

/** The person's own events of the book's main rows; any event shared with others is one too (spec 166 B-N3). */
const BOOK_MAIN_EVENTS = new Set(['baptism', 'burial', 'residence', 'occupation', 'emigration', 'immigration', 'census', 'military', 'naturalization']);

/**
 * The person's timeline for the family book: the segments with their titles
 * and the rows of the page's timeline, without the section, switches, legend,
 * anchors or folds (a book holds many people). '' for a shielded person.
 */
export function personBookTimelineHtml(page: PersonPageData, opts: PersonPageOptions, o: PersonBookTimelineOptions): string {
    const c = makeCtx(page, opts);
    if (!c || shielded(c, c.person.id)) return '';
    c.book = { people: o.people };
    const { P } = c;
    // The parts at others' events (godparent, witness; spec 166 C25) as on the person page's timeline: from the
    // protected tree, a living person's events gone with the privacy, a wedding with a living partner left out.
    const points = computePersonLifeline(page.tree, page.personId, { childEvents: false, participations: page.participations });
    const hist = o.historyMax > 0 ? page.history.slice(0, o.historyMax) : [];
    let segs = personPageTimeline(points, hist, { childEvents: false, history: hist.length > 0, living: page.living.has(c.person.id) });
    c.kin = kinCtxOf(c, points);
    const suffix = new Map<LifelinePoint, string>();
    // The segments' years from all their rows, before the book leaves some out (spec 166 C19).
    const segYears = new Map(segs.map(s => [s.key, segYearsText(c, s)]));
    if (o.rows === 'main') {
        const kids = segs.flatMap(s => s.rows).filter((r): r is Extract<PersonPageTimelineRow, { kind: 'own' }> => r.kind === 'own' && r.point.kind === 'child');
        const first = kids[0];
        if (first && first.kind === 'own' && kids.length > 1) {
            const last = kids[kids.length - 1];
            suffix.set(first.point, o.moreChildren(kids.length - 1, rowShortYear(c, last)));
        }
        const keep = (r: PersonPageTimelineRow): boolean => {
            if (r.kind !== 'own') return r.kind === 'hist';
            const pt = r.point;
            if (pt.kind === 'child') return pt === first?.point;
            if (pt.kind === 'event') return BOOK_MAIN_EVENTS.has(pt.eventType ?? '') || !!eventOf(c, pt)?.shareId;
            return pt.kind === 'birth' || pt.kind === 'death' || pt.kind === 'marriage' || pt.kind === 'divorce' || pt.kind === 'participation';
        };
        segs = segs.map(s => ({ ...s, rows: s.rows.filter(keep) })).filter(s => s.rows.length > 0);
    }
    const skip = o.skipShares;
    if (skip?.size) {
        const told = (r: PersonPageTimelineRow): boolean => {
            if (r.kind !== 'own' || r.point.kind !== 'event') return false;
            const share = eventOf(c, r.point)?.shareId;
            return !!share && skip.has(share);
        };
        segs = segs.map(s => ({ ...s, rows: s.rows.filter(r => !told(r)) })).filter(s => s.rows.length > 0);
    }
    if (!segs.length) return '';
    const rowHtml = (r: PersonPageTimelineRow): string => {
        if (r.kind === 'hist') {
            const ev = r.item.ev;
            return `<div class="pp-row pp-row--hist">${yearCell(r.item.yearLabel ?? String(r.item.year))}`
                + `<span class="pp-m"><span class="pp-mk pp-mk-h" aria-hidden="true">${historyKindSvg(ev.kind, 14)}</span></span>`
                + `<div class="pp-t"><p class="pp-hist-text">${esc(stripResearchIds(r.item.text).text)}</p>`
                + (r.item.byParents ? `<div class="pp-hist-meta">${esc(c.S.history.byParents)}</div>` : '') + '</div></div>';
        }
        const pt = r.point;
        let fig = '';
        const ex = o.figures && r.kind === 'own' ? mainExcerpt(c, pt, r.merged) : null;
        if (ex) {
            const src = shownExcerpt(ex.excerpt);
            const caption = P.excerptCaption(ex.event, registerKindOf(ex.source.title), pt.place ?? '', pt.year);
            if (src) {
                fig = `<figure class="pp-fig book-clip"><img ${imageAddrAttr(src)} alt="${esc(caption)}">`
                    + `<figcaption>${esc(caption)}${o.cite?.(ex.source.id) ?? ''}</figcaption></figure>`;
            }
        }
        const more = suffix.get(pt);
        return `<div class="pp-row pp-row--${r.kind}">${yearCell(rowYearText(c, pt))}`
            + `<span class="pp-m"><span class="pp-mk" aria-hidden="true">${markOf(pt)}</span></span>`
            + `<div class="pp-t">${rowText(c, pt, r.merged)}${more ? ` <span class="pp-more-kids">· ${esc(more)}</span>` : ''}`
            + `${detailsLine(c, pt, r.merged)}${sharedLineOf(c, pt)}${fig}</div></div>`;
    };
    return segs.map(s => {
        const title = s.titled
            ? `<div class="pp-seg-title">${esc(segTitle(P, s))}<span class="pp-seg-years">${esc(segYears.get(s.key) ?? segYearsText(c, s))}</span></div>`
            : '';
        return `<div class="pp-seg">${title}${s.rows.map(rowHtml).join('')}</div>`;
    }).join('') + (o.historyMax > 0 ? historyNoPlaceHtml(c) : '');
}

/**
 * Every excerpt of the person's sources for the family book's "all" detail
 * (§4.4): a grid of three, each captioned with its event and the book's
 * source number. '' for a shielded person or without excerpts.
 */
export function personBookClipsHtml(page: PersonPageData, opts: PersonPageOptions, cite?: (sourceId: string) => string): string {
    const c = makeCtx(page, opts);
    if (!c || shielded(c, c.person.id) || !c.page.groups.excerpts) return '';
    const { P } = c;
    const figs: string[] = [];
    for (const row of personSourceRows(page.tree, page.personId, c.S, { stories: true })) {
        const s = page.tree.sources?.[row.source.id];
        if (!s?.excerpts?.length) continue;
        const ev = excerptEvent(c, s.id);
        const title = peekTitle(s.title);
        for (const e of s.excerpts) {
            const src = shownExcerpt(e);
            if (!src || !safeImage(e.dataUrl)) continue;
            const caption = ev?.event
                ? P.excerptCaption(ev.event, registerKindOf(s.title), ev.place, ev.year)
                : stripResearchIds(e.caption?.trim() ?? '').text || [ev?.label ?? '', title].filter(Boolean).join(', ');
            figs.push(`<figure class="pp-fig book-clip"><img ${imageAddrAttr(src)} alt="${esc(caption)}">`
                + `<figcaption>${esc(caption)}${cite?.(s.id) ?? ''}</figcaption></figure>`);
        }
    }
    return figs.length ? `<div class="book-clips">${figs.join('')}</div>` : '';
}

/**
 * The person's life chart for the family book ('' when not drawn): the set of
 * `width` px for paper and a wide screen, the phone's set under 640 px.
 */
export function personBookChartHtml(page: PersonPageData, now: Date, width: number): string {
    return lifeChartHtml(personPageChartInput(page, now), { lang: page.lang, mode: 'book', width });
}

/**
 * The researcher's view of a person for the family book (1031 §4.5): open
 * conflicts, hypotheses and how many facts are sourced, as one
 * plain list without links into the research ('' when there is nothing).
 */
export function personBookResearchHtml(page: PersonPageData, _opts: PersonPageOptions): string {
    const items = researchItems(page, page.lang);
    const list = [...items.conflicts, ...items.hypotheses, ...(items.sourced ? [items.sourced] : [])];
    return list.length ? `<ul class="book-research-list">${list.map(x => `<li>${x}</li>`).join('')}</ul>` : '';
}

// ── Images embedded once (§3.2: the file's <style> holds each image, everything else names its class) ──

/** An image's pixel size from its data URL's header (moved to photo.ts, used here and by family-pages). */
export { dataUrlImageSize };

const CSS_SAFE_IMAGE = /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/;

/** The file's entry of an image (registered on first use); null in the window and in print. */
function imgEntry(c: Ctx, src: string): ImgEntry | null {
    if (!c.imgs) return null;
    const clean = src.replace(/\s+/g, '');
    if (!CSS_SAFE_IMAGE.test(clean)) return null;
    let e = c.imgs.get(clean);
    if (!e) {
        if (c.opts.images) {
            // The set's registry (spec 026 §0.4): one class per image across all pages, its rule in the set's <style>.
            const n = c.opts.images.number(clean, clipSources(c).has(clean) ? 'clip' : 'photo');
            if (n === null) return null;
            e = { n, src: clean, ratio: null };
        } else {
            const size = dataUrlImageSize(clean);
            e = { n: c.imgs.size + 1, src: clean, ratio: size ? `${size.w} / ${size.h}` : null };
        }
        c.imgs.set(clean, e);
    }
    return e;
}

/** The page's record excerpts (white space removed): the registry tells them from photos. */
function clipSources(c: Ctx): Set<string> {
    if (!c.clips) {
        c.clips = new Set();
        for (const s of Object.values(c.tree.sources ?? {})) {
            for (const e of s.excerpts ?? []) {
                for (const url of [shownExcerpt(e), e.dataUrl]) if (url) c.clips.add(url.replace(/\s+/g, ''));
            }
        }
    }
    return c.clips;
}

/** An image: `<img>` in the window, in the file a span painted by the image's class. */
function imgHtml(c: Ctx, src: string, alt: string, cls: string, focus?: string): string {
    const e = imgEntry(c, src);
    // A set's registry that carries no images of the kind: none (the file stays without them).
    if (!e && c.imgs && c.opts.images) return '';
    if (!e) return `<img class="${cls}" ${imageAddrAttr(src)} alt="${esc(alt)}" loading="lazy"${focus ? ` style="object-position:${focus}"` : ''}>`;
    return `<span class="pp-img ${cls} img-${e.n}"${focus ? ` style="background-position:${focus}"` : ''}`
        + `${alt ? ` role="img" aria-label="${esc(alt)}"` : ' aria-hidden="true"'}></span>`;
}

/** An image's state in the app's window while the tree's images come (null: none, a file, print). */
function imageWaitOf(c: Ctx, src: string, key?: string): PageImageWait | null {
    if (!c.app || c.imgs) return null;
    // A stand-in the window cannot ask about is shown as not come, never as a broken image.
    if (!c.opts.imageWait) return isPendingImageUrl(src) ? { state: 'failed' } : null;
    const w = c.opts.imageWait(src, key);
    return w.state === 'none' || w.state === 'loaded' ? null : w;
}

/** The size of an image still on its way (its reference's), null when not known or not waiting. */
function waitSize(c: Ctx, src: string): { w: number; h: number } | null {
    if (!isPendingImageUrl(src)) return null;
    const w = imageWaitOf(c, src);
    return w?.w && w.h ? { w: w.w, h: w.h } : null;
}

/**
 * A tile in the place of an image still on its way, or that did not come
 * (spec 116 §1.4): the image's own ratio when known, the glyph (did not
 * come: crossed out, "Not loaded"); '' for an image that is there.
 */
function waitTileHtml(c: Ctx, src: string, cls: string, tag: 'div' | 'span'): string {
    if (!isPendingImageUrl(src)) return '';
    const w = imageWaitOf(c, src);
    // It stays in the research: drawn as an image, the window puts its small picture in.
    if (!w && c.app && !c.imgs && c.opts.imageWait) return '';
    const state = w?.state === 'loading' ? 'loading' : 'failed';
    const ph = c.S.photos;
    const ar = w?.w && w.h ? ` style="--pp-ar:${Math.round(w.w)} / ${Math.round(w.h)}"` : '';
    const glyph = state === 'loading' ? imgGlyphHtml('image') : imgGlyphHtml('image-off', ph.tileFailed);
    return `<${tag} class="${cls} pp-img-wait"${imgStateAttr(state)}${ar} role="img" aria-label="${esc(state === 'loading' ? ph.ariaLoading : ph.ariaFailed)}">${glyph}</${tag}>`;
}

/** The file's one <style> of images (each data URL once). */
function imgStyles(c: Ctx): string {
    // A set's images are in its one <style> (the registry's css()).
    if (!c.imgs?.size || c.opts.images) return '';
    const rules = [...c.imgs.values()]
        .map(e => `.img-${e.n}{background-image:url("${e.src}")${e.ratio ? `;--pp-ar:${e.ratio}` : ''}}`).join('\n');
    return `<style>\n${rules}\n</style>`;
}

// ── Gallery (§3.2) ──

interface GalleryItem {
    src: string;
    kind: 'record' | 'document' | 'photo';
    caption: string;
    sub: string;
    year: number | null;
    /** A record or document at least twice as wide as high (round 4, K4-31): a tile over two columns. */
    wide: boolean;
    /** The preview aimed at the person's frame (spec 188 §8): its centre, "x% y%". */
    focus?: string;
    /** The attachment the image is (the viewer shows its frames, the person's at once). */
    attachmentId?: string;
}

/** Width : height from which a record or document is a wide tile (a register line). */
const GAL_WIDE_RATIO = 2;

function isWide(kind: GalleryItem['kind'], w: number, h: number): boolean {
    return kind !== 'photo' && w > 0 && h > 0 && w / h >= GAL_WIDE_RATIO;
}

interface PdfItem {
    name: string;
    href: string | null;
    pages: number | null;
    year: number | null;
}

const YEAR_IN_TEXT = /\b(1[5-9]\d\d|20\d\d)\b/;
const DOCUMENT_WORDS = /scan|sken|list|dokument|document|urkunde|zeugnis|certific|osvědč|vysvědč|smlouv|contract|vertrag|passport|\bpas\b|dopis|letter|brief|register|matrik|zápis|record|akt/i;

function cap(s: string): string {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** The excerpt's event: a main event (with its record wording) or another event's label, its year and place. */
function excerptEvent(c: Ctx, sid: string): { event: PersonPageCaptionEvent | null; label: string; year: number | null; place: string } | null {
    const p = c.person;
    const bapt = p.events?.find(e => e.type === 'baptism');
    const bur = p.events?.find(e => e.type === 'burial');
    if (p.birthSourceIds?.includes(sid) || bapt?.sourceIds?.includes(sid)) {
        return {
            event: bapt?.sourceIds?.includes(sid) ? 'birthBaptism' : 'birth', label: '',
            year: yearOf(p.birthDate) ?? yearOf(bapt?.date), place: p.birthPlace?.trim() || bapt?.place?.trim() || '',
        };
    }
    if (p.deathSourceIds?.includes(sid) || bur?.sourceIds?.includes(sid)) {
        return {
            event: bur?.sourceIds?.includes(sid) ? 'deathBurial' : 'death', label: '',
            year: yearOf(p.deathDate) ?? yearOf(bur?.date), place: p.deathPlace?.trim() || bur?.place?.trim() || '',
        };
    }
    for (const uid of p.partnerships) {
        const u = c.tree.partnerships[uid];
        if (u?.sourceIds?.includes(sid)) return { event: 'marriage', label: '', year: yearOf(u.startDate), place: u.startPlace?.trim() ?? '' };
        if (u?.divorceSourceIds?.includes(sid)) return { event: null, label: c.S.fields.divorceRow, year: yearOf(u.endDate), place: u.endPlace?.trim() ?? '' };
    }
    const ev = p.events?.find(e => e.sourceIds?.includes(sid));
    if (ev) return { event: null, label: lifeEventLabel(ev, c.S), year: yearOf(ev.date), place: ev.place?.trim() ?? '' };
    return null;
}

/**
 * The photos of the person's couples (spec 107 §8), first in the gallery in
 * the order of the unions: a couple with a living partner has none in a
 * protected page (the privacy took it).
 */
function couplePhotoItems(c: Ctx): GalleryItem[] {
    if (!c.page.groups.materials) return [];
    const unions = partnershipsInOrder(c.tree, c.person.partnerships.map(id => c.tree.partnerships[id]).filter((u): u is Partnership => !!u), c.person.id);
    const out: GalleryItem[] = [];
    for (const u of unions) {
        const src = safeImage(u.photo);
        if (!src) continue;
        out.push({ src, kind: 'photo', caption: unionPhotoCaption(c.tree, u, c.S), sub: '', year: yearOf(u.startDate), wide: false });
    }
    return out;
}

/** Every image of the person: the couples' photos, then the excerpts of the person's sources and the image attachments by year (none last). */
function galleryItems(c: Ctx, rows: PersonSourceRow[]): GalleryItem[] {
    const { P } = c;
    const out: GalleryItem[] = [];
    if (c.page.groups.excerpts) {
        for (const row of rows) {
            const s = c.tree.sources?.[row.source.id];
            if (!s?.excerpts?.length) continue;
            const title = stripResearchIds(s.title || '').text.trim();
            const reg = registerKindOf(s.title);
            const ev = excerptEvent(c, s.id);
            const year = ev?.year ?? yearOf(s.recordDate);
            const where = [ev?.place ?? '', year !== null ? String(year) : ''].filter(Boolean).join(' ');
            const sub = [reg ? cap(P.gal.register(reg)) : peekTitle(title), where].filter(Boolean).join(', ');
            const main = ev?.event ? P.gal.recordOf(ev.event) : ev?.label ?? '';
            const kind: GalleryItem['kind'] = reg || ev?.event ? 'record' : 'document';
            for (const e of s.excerpts) {
                const src = shownExcerpt(e);
                if (!src) continue;
                const caption = main || stripResearchIds(e.caption?.trim() ?? '').text || peekTitle(title);
                const size = e.width > 0 && e.height > 0 ? { w: e.width, h: e.height } : imageSize(src);
                out.push({ src, kind, caption, sub: sub === caption ? '' : sub, year, wide: !!size && isWide(kind, size.w, size.h) });
            }
        }
    }
    out.push(...attachmentImageItems(c));
    return [...couplePhotoItems(c), ...byYear(out)];
}

/** Items by year, none last, the order kept within a year. */
function byYear(items: GalleryItem[]): GalleryItem[] {
    return items
        .map((it, i) => ({ it, i }))
        .sort((x, y) => (x.it.year ?? Infinity) - (y.it.year ?? Infinity) || x.i - y.i)
        .map(x => x.it);
}

/** The person's image attachments the file carries (not a PDF, not one kept only as the research's original), in the tree's order. */
function attachmentImageItems(c: Ctx): GalleryItem[] {
    const out: GalleryItem[] = [];
    for (const a of personMedia(c.tree, c.person.id)) {
        if (isPdfAttachment(a) || isOriginalOnlyAttachment(a) || !a.mimeType.startsWith('image/')) continue;
        const src = safeImage(a.dataUrl);
        if (!src) continue;
        // A titled file: its title, whole (spec 102 §2, Q1), its kind and its date's year.
        const title = a.title?.trim();
        const caption = title || stripResearchIds(a.note?.trim() || a.name.replace(/\.[^.]+$/, '')).text.trim() || a.name;
        const m = YEAR_IN_TEXT.exec(a.date ?? '') ?? YEAR_IN_TEXT.exec(`${title ?? ''} ${a.note ?? ''} ${a.name}`);
        const year = m ? Number(m[1]) : null;
        const sourceId = mediaSourceId(a);
        const s = sourceId ? c.tree.sources?.[sourceId] : undefined;
        // The person's confirmed frame on the photo (spec 188 §8): the preview aimed at it, the others counted.
        const frame = personFrameOn(a.regions, c.person.id);
        const others = frame ? othersOnPhoto(a.regions, c.person.id) : 0;
        const sub = [
            [s ? peekTitle(s.title) : '', year !== null && !caption.includes(String(year)) ? String(year) : ''].filter(Boolean).join(', '),
            others ? c.S.materials.regions.othersOnPhoto(others) : '',
        ].filter(Boolean).join(' · ');
        const kind: GalleryItem['kind'] = a.kind === 'photo' || a.kind === 'document' || a.kind === 'record' ? a.kind
            : sourceId || DOCUMENT_WORDS.test(`${a.name} ${a.note ?? ''}`) ? 'document' : 'photo';
        const size = waitSize(c, src) ?? imageSize(src);
        out.push({
            src, kind, caption, sub, year, wide: !!size && isWide(kind, size.w, size.h), attachmentId: a.id,
            ...(frame ? { focus: regionFocus(frame) } : {}),
        });
    }
    return out;
}

/**
 * The person's own images and PDF documents for the family book (spec 166
 * C33): the person page gallery's files under the same rules (the page's
 * groups `materials` and `pdf`, a protected living person's files gone with
 * the privacy), by year; the images in a grid of three with their kind,
 * caption and year, the documents as a list of names with their pages and
 * year. The couples' photos and the excerpts are not here: the book shows
 * them with the couple and under the timeline. '' for a shielded person or
 * without files.
 */
export function personBookMaterialsHtml(page: PersonPageData, opts: PersonPageOptions): string {
    const c = makeCtx(page, opts);
    if (!c || shielded(c, c.person.id)) return '';
    const { P } = c;
    const images = c.page.groups.materials ? byYear(attachmentImageItems(c)) : [];
    const docs = pdfItems(c);
    if (!images.length && !docs.length) return '';
    const fig = (it: GalleryItem): string =>
        `<figure class="book-mat book-mat--${it.kind}${it.wide ? ' book-mat--wide' : ''}"><img ${imageAddrAttr(it.src)} alt="${esc(it.caption)}">`
        + `<figcaption>${galleryCaption(it, P)}</figcaption></figure>`;
    const doc = (f: PdfItem): string => {
        const meta = P.gal.pdf(f.pages, f.year);
        return `<li class="book-doc"><span class="book-doc-ic" aria-hidden="true">PDF</span><span class="book-doc-name">${esc(f.name)}</span>`
            + (meta ? ` <span class="book-doc-meta">${esc(meta)}</span>` : '') + '</li>';
    };
    return `<div class="book-mats-block"><h4 class="book-sub">${esc(P.sec.materials)}</h4>`
        + (images.length ? `<div class="book-mats">${images.map(fig).join('')}</div>` : '')
        + (docs.length ? `<ul class="book-docs">${docs.map(doc).join('')}</ul>` : '')
        + '</div>';
}

/** An image's pixel size: a data URL's header, a pooled image's catalog entry (turned or not: as stored). */
function imageSize(src: string): { w: number; h: number } | null {
    const key = poolKeyOf(src);
    return dataUrlImageSize(key ? POOL_REF + poolKeyParts(key).id : src);
}

/** Pages of a PDF's bytes as a binary string (its page objects), null when none. */
function pdfPagesOfBinary(bin: string): number | null {
    const n = (bin.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
    return n > 0 ? n : null;
}

/** Pages of a PDF data URL (its page objects), null when it cannot be read. */
function pdfPages(dataUrl: string): number | null {
    const comma = dataUrl.indexOf(',');
    if (comma < 0 || dataUrl.length > 30_000_000) return null;
    try {
        return pdfPagesOfBinary(atob(dataUrl.slice(comma + 1).replace(/\s+/g, '')));
    } catch {
        return null;
    }
}

/** Pages of a PDF's bytes (a pooled file, PersonPageOptions.pdfPages), as pdfPages reads its data URL. */
export function pdfPageCount(bytes: Uint8Array): number | null {
    if (bytes.length > 22_500_000) return null;
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return pdfPagesOfBinary(bin);
}

function pdfItems(c: Ctx): PdfItem[] {
    if (!c.page.groups.pdf) return [];
    return personMedia(c.tree, c.person.id).filter(isPdfAttachment).map(a => {
        const href = safePdf(a);
        const title = a.title?.trim();
        const m = YEAR_IN_TEXT.exec(a.date ?? '') ?? YEAR_IN_TEXT.exec(`${title ?? ''} ${a.note ?? ''} ${a.name}`);
        const name = title || stripResearchIds(a.note?.trim() || a.name).text.trim() || a.name;
        const pages = !href ? null : poolIdOf(href) ? c.opts.pdfPages?.(href) ?? null : pdfPages(href);
        return { name, href, pages, year: m ? Number(m[1]) : null };
    });
}

function galleryCaption(it: GalleryItem, P: PP): string {
    return `<span class="pp-gal-kind">${esc(P.gal.kind[it.kind])}</span>`
        + `<span class="pp-gal-cap">${esc(it.caption)}</span>`
        + (it.sub ? `<span class="pp-gal-sub">${esc(it.sub)}</span>` : '');
}

/** A preview aimed at the person's frame (spec 188 §8): its `object-position`. */
function focusStyle(it: GalleryItem): string {
    return it.focus ? ` style="object-position:${it.focus}"` : '';
}

function galleryHtml(c: Ctx): string {
    const { P } = c;
    const items = c.gal;
    const pdfs = pdfItems(c);
    if (!items.length && !pdfs.length) return '';
    const thumb = (it: GalleryItem, i: number): string => {
        let pic: string;
        if (c.imgs) {
            pic = `<a class="pp-gal-thumb" href="#obr-${i + 1}" aria-label="${esc(`${P.zoom}: ${it.caption}`)}">${imgHtml(c, it.src, it.caption, 'pp-gal-img', it.focus)}</a>`;
        } else if (waitTileHtml(c, it.src, 'pp-gal-thumb', 'span')) {
            pic = waitTileHtml(c, it.src, 'pp-gal-thumb', 'span');
        } else if (c.app) {
            const att = it.attachmentId ? ` data-pp-att="${esc(it.attachmentId)}"` : '';
            pic = `<button type="button" class="pp-gal-thumb" data-pp-zoom${att} aria-label="${esc(`${P.zoom}: ${it.caption}`)}">`
                + `<img class="pp-gal-img" ${imageAddrAttr(it.src)} alt="${esc(it.caption)}" loading="lazy"${focusStyle(it)}></button>`;
        } else {
            pic = `<span class="pp-gal-thumb"><img class="pp-gal-img" ${imageAddrAttr(it.src)} alt="${esc(it.caption)}" loading="lazy"${focusStyle(it)}></span>`;
        }
        return `<figure class="pp-gal-item pp-gal-item--${it.kind}${it.wide ? ' pp-gal-item--wide' : ''}">${pic}<figcaption>${galleryCaption(it, P)}</figcaption></figure>`;
    };
    const first = c.opts.mode === 'print' ? items : items.slice(0, 6);
    const rest = c.opts.mode === 'print' ? [] : items.slice(6);
    let body = first.length ? `<div class="pp-gal pp-wide">${first.map(thumb).join('')}</div>` : '';
    if (rest.length) {
        body += fold(c, {
            key: 'gal', id: 'pp-gal-more', cls: 'pp-gal-more pp-wide',
            head: `<span class="pp-disc--inline">${foldState(`${P.gal.more(rest.length)} ▾`, `${P.gal.less} ▴`)}</span>`,
            body: `<div class="pp-gal pp-wide">${rest.map((it, i) => thumb(it, i + 6)).join('')}</div>`,
        });
    }
    if (pdfs.length) {
        const row = (f: PdfItem): string => {
            let name: string;
            if (c.app && !c.page.readOnly) name = `<button type="button" class="pp-pdf-name pp-link" data-pp-action="materials">${esc(f.name)}</button>`;
            else if (!c.app && f.href) name = `<a class="pp-pdf-name" href="${esc(f.href)}" download="${esc(safeFileName(f.name.replace(/\.pdf$/i, ''), 'document'))}.pdf">${esc(f.name)}</a>`;
            else name = `<span class="pp-pdf-name">${esc(f.name)}</span>`;
            const meta = [P.gal.pdf(f.pages, f.year), !c.app && !f.href ? P.gal.pdfOff : ''].filter(Boolean).join(' · ');
            return `<li class="pp-pdf"><span class="pp-pdf-ic" aria-hidden="true">PDF</span>`
                + `<span class="pp-pdf-main">${name}<span class="pp-pdf-meta">${esc(meta)}</span></span></li>`;
        };
        body += `<ul class="pp-pdfs">${pdfs.map(row).join('')}</ul>`;
    }
    const open = c.app && !c.page.readOnly
        ? `<button type="button" class="pp-act pp-gal-open" data-pp-action="materials">${esc(P.materials.open)} ›</button>` : '';
    const head = `<div class="pp-sec-head"><h2>${esc(P.sec.materials)} <span class="pp-count">${items.length + pdfs.length}</span></h2>${open}</div>`;
    return section('materials', P.sec.materials, body, head);
}

/** The file's light boxes (§3.4): one per gallery image, shown by :target, with the counter and ‹ › anchors. */
function lightboxHtml(c: Ctx): string {
    if (!c.imgs) return '';
    const { P } = c;
    const m = c.gal.length;
    return c.gal.map((it, i) => {
        const n = i + 1;
        const prev = n > 1 ? `<a class="pp-lb-nav" href="#obr-${n - 1}" data-pp-lb="prev">${esc(P.gal.prev)}</a>` : '';
        const next = n < m ? `<a class="pp-lb-nav" href="#obr-${n + 1}" data-pp-lb="next">${esc(P.gal.next)}</a>` : '';
        return `<div class="pp-lb" id="obr-${n}" role="dialog" aria-label="${esc(it.caption)}">`
            + `<div class="pp-lb-top"><span class="pp-lb-count">${esc(P.gal.counter(n, m))}</span>`
            + `<a class="pp-lb-close" href="#pp-sec-materials" data-pp-lb="close">${esc(P.gal.closeZoom)}</a></div>`
            + imgHtml(c, it.src, it.caption, 'pp-lb-img')
            + `<div class="pp-lb-foot"><span class="pp-lb-cap">${esc([it.caption, it.sub].filter(Boolean).join(' · '))}</span>`
            + `<span class="pp-lb-navs">${prev}${next}</span></div></div>`;
    }).join('');
}

/**
 * The whole photo the person's portrait is cut from, when the file carries it
 * (an attachment of the person or the couple's photo; a file without
 * attachments has no portrait source at all).
 */
export function portraitWholeImage(tree: Pick<StromData, 'partnerships' | 'media'>, person: Person): string | null {
    const src = person.photo ? person.photoSource : undefined;
    if (!src) return null;
    if (src.attachmentId) {
        const att = personMediaById(tree, person.id, src.attachmentId);
        return att && !att.originalOnly && att.mimeType.startsWith('image/') ? safeImage(att.dataUrl) : null;
    }
    if (src.partnershipId) return safeImage(tree.partnerships[src.partnershipId]?.photo);
    return null;
}

/** The file's light box of the portrait, and of the whole photo it is cut from (Portrait | Whole photo, spec 107 §2). */
function portraitLightbox(c: Ctx, photo: string | null): string {
    if (!c.imgs || !photo) return '';
    const name = nameOf(c, c.person.id);
    const wholeSrc = portraitWholeImage(c.tree, c.person);
    const whole = wholeSrc ? imgHtml(c, wholeSrc, name, 'pp-lb-img') : '';
    const box = (id: string, img: string, nav: string): string =>
        `<div class="pp-lb" id="${id}" role="dialog" aria-label="${esc(name)}">`
        + `<div class="pp-lb-top"><span class="pp-lb-count"></span><a class="pp-lb-close" href="#pp-sec-facts" data-pp-lb="close">${esc(c.P.gal.closeZoom)}</a></div>`
        + img
        + `<div class="pp-lb-foot"><span class="pp-lb-cap">${esc(name)}</span>${nav}</div></div>`;
    if (!whole) return box('obr-p', imgHtml(c, photo, name, 'pp-lb-img'), '');
    return box('obr-p', imgHtml(c, photo, name, 'pp-lb-img'),
        `<span class="pp-lb-navs"><a class="pp-lb-nav" href="#obr-p-full" data-pp-lb="whole">${esc(c.P.wholePhoto)}</a></span>`)
        + box('obr-p-full', whole,
            `<span class="pp-lb-navs"><a class="pp-lb-nav" href="#obr-p" data-pp-lb="portrait">${esc(c.P.portrait)}</a></span>`);
}

// ── In brief (§0.3) ──

function summaryHtml(c: Ctx): string {
    const { P, person, page, tree } = c;
    if (shielded(c, person.id)) return '';
    const g = genderKey(person);
    const living = page.living.has(person.id);
    const cells: [string, string][] = [];

    // 1. Age at death (living: age today, in the window only).
    if (!living) {
        const exact = ageAt(person.birthDate, person.deathDate);
        const b = yearOf(person.birthDate);
        const d = yearOf(person.deathDate);
        if (exact !== null) cells.push([P.summary.years(exact), P.summary.age]);
        else if (b !== null && d !== null && d >= b) cells.push([P.summary.aboutYears(d - b), P.summary.age]);
    } else if (c.app) {
        const today = isoDay(c.opts.now);
        const exact = ageBetween(person.birthDate, today);
        const bd = parseFlexDate(person.birthDate);
        if (bd && !bd.qualifier && !bd.end && bd.month !== undefined && exact) cells.push([P.summary.years(exact.years), P.summary.ageNow]);
        else if (bd) cells.push([P.summary.aboutYears(c.opts.now.getFullYear() - bd.year), P.summary.ageNow]);
    }

    // 2. Marriages.
    const fam = familyOf(tree, person);
    const unions = fam.unions.filter(u => {
        const other = u.person1Id === person.id ? u.person2Id : u.person1Id;
        return !!other && !!tree.persons[other] && !tree.persons[other].isPlaceholder;
    });
    const married = unions.filter(u => u.status !== 'partners' && u.status !== 'separated');
    const ageOfMarriage = (u: Partnership): number | null => {
        const a = ageAt(person.birthDate, u.startDate);
        if (a !== null) return a;
        const rec = parseInt(u.ages?.[person.id] ?? '', 10);
        return Number.isFinite(rec) ? rec : null;
    };
    const marriedAt = (list: Partnership[]) => {
        const ages = list.map(ageOfMarriage);
        return ages.every((a): a is number => a !== null) ? P.summary.marriedAt[g](ages as number[]) : '';
    };
    if (married.length >= 2) {
        cells.push([P.summary.marriages(married.length), marriedAt(married)]);
    } else if (married.length === 1) {
        const u = married[0];
        const other = tree.persons[(u.person1Id === person.id ? u.person2Id : u.person1Id) as PersonId];
        const deaths = [person.deathDate, other?.deathDate].filter((x): x is string => !!x)
            .sort((a, b) => (yearOf(a) ?? Infinity) - (yearOf(b) ?? Infinity));
        const end = u.endDate ?? deaths[0];
        const years = end ? ageAt(u.startDate, end) ?? (() => {
            const s = yearOf(u.startDate);
            const e = yearOf(end);
            return s !== null && e !== null && e >= s ? e - s : null;
        })() : null;
        if (years !== null && years > 0) cells.push([P.summary.marriageYears(years), marriedAt([u])]);
        else cells.push([P.summary.marriages(1), marriedAt([u])]);
    } else if (unions.length) {
        cells.push([P.summary.partnership, '']);
    }

    // 3. Children (who outlived the person only when it can be told for every child).
    const kids = fam.children;
    if (kids.length) {
        let label = '';
        const dy = yearOf(person.deathDate);
        if (!living && dy !== null) {
            const decided = kids.map(k => {
                if (page.living.has(k)) return true;
                const ky = yearOf(tree.persons[k]?.deathDate);
                if (ky === null || ky === dy) return null;
                return ky > dy;
            });
            if (decided.every(x => x !== null)) {
                const n = decided.filter(Boolean).length;
                if (n > 0) label = P.summary.survived[g](n);
            }
        }
        if (!label) {
            const withKids = unions.filter(u => kids.some(k => (u.childIds ?? []).includes(k))).length;
            if (withKids >= 2) label = P.summary.fromMarriages(withKids);
        }
        cells.push([P.summary.children(kids.length), label]);
    }

    // 4. The longest occupation with a period, else the places of a life (3 and more).
    let job: { years: number; label: string } | null = null;
    for (const e of person.events ?? []) {
        if (e.type !== 'occupation') continue;
        const d = parseFlexDate(e.date);
        const years = d?.end ? d.end.year - d.year : 0;
        if (years > 0 && (!job || years > job.years)) {
            const what = stripResearchIds(e.note?.trim() ?? '').text.trim();
            job = { years, label: [what, e.place?.trim() ?? ''].filter(Boolean).join(', ') };
        }
    }
    if (job) {
        cells.push([P.summary.years(job.years), job.label]);
    } else {
        const points = residencePoints(computePersonLifeline(tree, person.id, { childEvents: false }), person.birthPlace);
        const places = new Set(points.map(p => placeKey(p.place)).filter(Boolean));
        if (places.size >= 3) cells.push([P.summary.places(places.size), P.summary.lifelong]);
    }

    if (cells.length < 3) return '';
    return `<div class="pp-sum${cells.length === 3 ? ' pp-sum--3' : ''} pp-wide" role="list" aria-label="${esc(P.summary.label)}">`
        + cells.map(([big, label]) => `<div class="pp-sum-cell" role="listitem"><span class="pp-sum-big">${esc(big)}</span>`
            + (label ? `<span class="pp-sum-lab">${esc(label)}</span>` : '') + `</div>`).join('')
        + `</div>`;
}

// ── Open question (§0.4) ──

function questionHtml(c: Ctx): string {
    const q = c.person.question?.trim();
    if (!q) return '';
    // In the file only for the deceased (Milan, 30 Oct): a question about a living person stays in the app.
    if (!c.app && c.page.living.has(c.person.id)) return '';
    return `<section class="pp-sec pp-sec--question" id="pp-sec-question"><div class="pp-question">`
        + `<h2 class="pp-kicker">${esc(c.P.question)}</h2><p class="pp-question-text">${esc(stripResearchIds(q).text)}</p></div></section>`;
}

// ── People around (§0.5) ──

const GODCHILDREN_SHOWN = 6;

function peopleAroundHtml(c: Ctx): string {
    const { P, person, tree, page } = c;
    const rows: { label: string; items: string[] }[] = [];
    let names = 0;
    // The role stands in the group's heading (round 2); a name carries only its note ("Václav Dvořák, sedlák").
    const item = (p: EventParticipant): string => {
        if (p.personId && shielded(c, p.personId)) return '';
        const linked = p.personId ? tree.persons[p.personId] : undefined;
        const name = linked ? shownNameOrEmpty(linked) : p.name?.trim() ?? '';
        if (!name) return '';
        names++;
        const note = p.note?.trim() ? stripResearchIds(p.note).text.trim() : '';
        return `<strong>${personLink(c, esc(name), linked?.id)}</strong>${note ? `, ${esc(note)}` : ''}`;
    };
    const group = (label: string, list: readonly EventParticipant[]): void => {
        const items = list.map(item).filter(Boolean);
        if (items.length) rows.push({ label, items });
    };
    const yearText = (date: string | undefined): string => (yearOf(date) !== null ? personPageYear(date, page.lang) : '');
    const bapt = (person.events ?? []).find(e => e.type === 'baptism' && e.participants?.length);
    if (bapt) {
        const y = yearText(bapt.date);
        group(P.people.godparents(y), bapt.participants!.filter(p => p.role === 'godparent'));
        group(P.people.othersBaptism(y), bapt.participants!.filter(p => p.role !== 'godparent'));
    }
    for (const u of familyOf(tree, person).unions) {
        const y = yearText(u.startDate);
        group(P.people.witnesses(y), (u.participants ?? []).filter(p => p.role === 'witness'));
        group(P.people.others(y), (u.participants ?? []).filter(p => p.role !== 'witness'));
    }
    // "Godparent and witness for" (spec 085 §5b): every linked part, "Anežka Hurdálková · godparent · baptism 1909".
    const parts = page.participations.filter(pt => pt.subjects.some(pid => tree.persons[pid]) && !pt.subjects.some(pid => shielded(c, pid)));
    if (parts.length) {
        const items = parts.slice(0, GODCHILDREN_SHOWN).map(pt => {
            names++;
            const year = yearText(pt.date);
            const what = `${derivedRoleWord(pt, person.gender, c.S)} · ${derivedEventWord(pt, c.S)}${year ? ` ${year}` : ''}`;
            return `<strong>${participationNames(c, pt)}</strong> <span class="pp-people-note">· ${esc(what)}</span>`;
        });
        if (parts.length > GODCHILDREN_SHOWN) items.push(`<span class="pp-people-more">${esc(P.people.more(parts.length - GODCHILDREN_SHOWN))}</span>`);
        rows.push({ label: P.people.godparentWitness[genderKey(person)], items });
    }
    if (names < 2) return '';
    // Names in a row separated by " · " (the separator is text, so a copied or read line keeps it).
    const sep = '<span class="pp-people-sep" aria-hidden="true"> · </span>';
    return section('people', P.people.title, `<dl class="pp-people">${rows.map(r =>
        `<div class="pp-people-row"><dt>${esc(r.label)}</dt><dd><ul>${r.items.map((it, i) => `<li>${i ? sep : ''}${it}</li>`).join('')}</ul></dd></div>`).join('')}</dl>`);
}

// ── Sources ──

/** Source titles the folded Sources section names before "and N more", each cut to a short line. */
const SOURCES_PEEK = 3;
const SOURCES_PEEK_TITLE = 60;

function peekTitle(title: string): string {
    const t = stripResearchIds(title || '?').text.trim();
    if (t.length <= SOURCES_PEEK_TITLE) return t;
    const cut = clipText(t, SOURCES_PEEK_TITLE - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > SOURCES_PEEK_TITLE / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.(–-]+$/, '')}…`;
}

/** A citation of a fact (an event, birth, death, a marriage, a divorce), not the person's own nor a story's. */
function isFactCite(x: PersonSourceCite): boolean {
    return !x.story && !('personId' in x.ctx && !x.ctx.eventId && !x.ctx.fact);
}

/** The fact a citation stands at, as one key (sources citing the same fact share it). */
function citeFactKey(x: PersonSourceCite): string {
    const ctx = x.ctx;
    return `${'personId' in ctx ? `p:${ctx.personId}` : `u:${ctx.partnershipId}`}|${ctx.eventId ?? ''}|${ctx.fact ?? ''}`;
}

/** The fact of a citation as the window's "Mark as main" carries it (runPersonPageAction reads it back). */
function citeCtxAttrs(x: PersonSourceCite): string {
    const ctx = x.ctx;
    return ('personId' in ctx ? ` data-pp-cite-person="${esc(ctx.personId)}"` : ` data-pp-cite-union="${esc(ctx.partnershipId)}"`)
        + (ctx.eventId ? ` data-pp-cite-event="${esc(ctx.eventId)}"` : '')
        + (ctx.fact ? ` data-pp-cite-fact="${esc(ctx.fact)}"` : '');
}

/** A citation's reliability (spec 077) as the person's sources name it, in the page's language. */
function qualityTag(c: Ctx, q: number | undefined): string {
    if (q === undefined) return '';
    const S = c.S.sources;
    const word = q >= 3 ? S.quality3 : q === 2 ? S.quality2 : S.quality1;
    return ` <span class="pp-src-q">${esc(word)}</span>`;
}

function sourcesHtml(c: Ctx, rows: PersonSourceRow[]): string {
    if (!c.page.groups.sources || !rows.length) return '';
    const { P } = c;
    // As the person's sources (spec 166 B-N5): a fact's main citation ★ where one may be marked (spec 095 R6, R12),
    // the reliability once for the row or at each fact where they differ (spec 077), in view mode too (spec 166 C11).
    const mainShown = !!c.opts.citationMain;
    // "Mark as main" in the app's window only, where the person may be edited (not in view mode), and only at a
    // fact with two citations or more (as the viewer's citation bar, spec 095 §2).
    const offerMain = mainShown && c.app && c.page.canEdit && !c.page.readOnly && !c.page.browse;
    const perFact = new Map<string, number>();
    if (offerMain) {
        for (const row of rows) {
            for (const k of new Set(row.cites.filter(isFactCite).map(citeFactKey))) perFact.set(k, (perFact.get(k) ?? 0) + 1);
        }
    }
    const cards = rows.map(row => {
        const s = row.source;
        const title = stripResearchIds(s.title || '?').text;
        const whole = rowQuality(row);
        const supCites = row.cites.map(x => {
            const star = x.main && mainShown
                ? `&nbsp;<span class="pp-src-main" role="img" aria-label="${esc(c.S.sources.mainMark)}">\u2605\uFE0E</span>` : '';
            const label = esc(x.label) + star;
            const own = whole === null && !x.story ? qualityTag(c, x.quality) : '';
            // A fact and its own reliability wrap as one, never apart on a narrow screen.
            return own ? `<span class="pp-src-cite">${label}${own}</span>` : label;
        });
        const sup = row.cites.length
            ? `${esc(P.sources.supports)}: ${supCites.join(' · ')}${whole !== null ? qualityTag(c, whole) : ''}` : '';
        // Archive · call number · folio · image · the rest (an older source: archive · location), spec 075 §4.
        const ref = sourcePlaceLine(s, 'long', c.opts.lang);
        const body: string[] = [];
        const main = c.mainEx.get(s.id);
        // Each excerpt shown here links its own scan; the card's link below is another page, or none.
        const linked = new Set<string>();
        (s.excerpts ?? []).forEach((e, i) => {
            if (main && i === 0) return;
            const img = safeImage(e.dataUrl);
            if (!img) return;
            const href = safeHttpUrl(e.pageUrl);
            if (href) linked.add(href);
            body.push(figureHtml(c, shownExcerpt(e), e.caption?.trim() || title, undefined, scanLink(c, e)));
        });
        if (main) {
            body.push(`<p>${esc(P.excerptAbove('\u0000')).replace('\u0000', `<a href="#${main.anchor}">${esc(main.label)}</a>`)}</p>`);
        }
        if (s.transcript?.trim()) {
            body.push(`<div><p class="pp-kicker">${esc(P.sources.transcript)}</p><p class="pp-transcript">${esc(stripResearchIds(s.transcript).text)}</p></div>`);
        }
        // The research's translation of the transcript (a section of the source's note): folded under it.
        const translation = sourceTranslation(s.note);
        if (translation) {
            body.push(`<details class="pp-translation"><summary class="pp-kicker">${esc(P.sources.translation)}</summary><p class="pp-transcript pp-translation-text">${esc(stripResearchIds(translation).text)}</p></details>`);
        }
        const pageUrl = [s.url, ...(s.excerpts ?? []).map(e => e.pageUrl)].map(safeHttpUrl).find(u => u && !linked.has(u));
        const page = extLink(pageUrl ?? undefined, P.sources.archivePage);
        if (page) body.push(`<p>${page}</p>`);
        if (c.app) {
            // "Open source" first, then "Mark as main" at each fact that may get it.
            const acts = [`<button type="button" class="pp-act" data-pp-action="source" data-pp-source="${esc(s.id)}">${esc(P.sources.open)} ›</button>`];
            if (offerMain) {
                const facts = row.cites.filter(isFactCite);
                for (const x of facts) {
                    if (x.main || (perFact.get(citeFactKey(x)) ?? 0) < 2) continue;
                    // A source at several facts: each button names its fact.
                    const what = facts.length > 1 ? ` · ${esc(x.label)}` : '';
                    acts.push(`<button type="button" class="pp-act pp-src-setmain" data-pp-action="cite-main" data-pp-source="${esc(s.id)}"${citeCtxAttrs(x)}>`
                        + `<span aria-hidden="true">\u2606\uFE0E </span>${esc(c.S.sources.setMain)}${what}</button>`);
                }
            }
            body.push(acts.length > 1 ? `<div class="pp-src-acts">${acts.join('')}</div>` : acts[0]);
        }
        const from = c.app ? c.opts.handedNames?.(row) ?? [] : [];
        const head = `<span class="pp-src-lines"><span class="pp-src-title">${esc(title)}</span>`
            + (sup ? `<span class="pp-src-sup">${sup}</span>` : '')
            + (ref ? `<span class="pp-src-ref">${esc(ref)}</span>` : '')
            + (from.length ? `<span class="pp-src-from">${esc(from.map(c.S.live.handover.originFrom).join(' '))}</span>` : '') + `</span>`
            + foldState('▸', '▾');
        return `<li class="pp-src">${fold(c, { key: `s:${s.id}`, id: `pp-src-${asciiSlug(s.id) || 'x'}`, cls: 'pp-src-card', head, body: `<div class="pp-src-body">${body.join('')}</div>` })}</li>`;
    }).join('');
    // Folded: a few titles under the heading in plain text, the rest counted.
    const peekTitles = rows.slice(0, SOURCES_PEEK).map(r => peekTitle(r.source.title));
    if (rows.length > SOURCES_PEEK) peekTitles.push(P.sources.peekMore(rows.length - SOURCES_PEEK));
    const peek = `<span class="pp-peek">${esc(peekTitles.join(' · '))}</span>`;
    const head = `<span class="pp-sum-main"><span class="pp-h2-text">${esc(P.sec.sources)}</span> <span class="pp-count">${rows.length}</span></span>`
        + foldState(`${P.expand} ▸`, `${P.collapse} ▾`);
    const body = `<p class="pp-src-intro">${esc(P.sources.intro)}</p><ol class="pp-src-list">${cards}</ol>`;
    return `<section class="pp-sec pp-sec--sources" id="pp-sec-sources">`
        + fold(c, { key: 'sources', id: c.app ? 'pp-sources' : 'pp-sources-fold', cls: 'pp-sources', head, heading: true, after: peek, body })
        + `</section>`;
}

// ── For researchers ──

/**
 * "Person check · {state}" (spec 184 §4): the dot of unread AI findings, the newest report's day and steps (or
 * its AI run waiting / running / done), "Report ›" while one is kept, a new check where one can start.
 */
function personHealthHtml(c: Ctx): string {
    const hr = c.page.health;
    if (!c.app || !hr) return '';
    const h = c.S.health;
    const state = !hr.reportId ? h.pageNone
        : hr.ai === 'queued' ? h.pageQueued(hr.ahead ?? null)
        : hr.ai === 'running' ? (hr.total ? h.pageRunning(hr.done ?? 0, hr.total) : h.lineRunning)
        : hr.ai === 'new' ? h.pageNew(hr.aiNew ?? 0)
        : `${hr.day ?? ''} · ${h.stepsCount(hr.steps ?? 0)}`;
    const active = hr.ai === 'queued' || hr.ai === 'running';
    const acts = (hr.reportId ? `<button type="button" class="pp-act" data-pp-action="health:open">${esc(h.pageOpen)}</button>` : '')
        + (hr.canCheck && !active
            ? `<button type="button" class="pp-act" data-pp-action="health:check">${esc(hr.reportId ? h.checkAgain : h.pageCheck)}</button>` : '');
    return `<p class="pp-health">`
        + `<span class="pp-health-text">${hr.ai === 'new' ? '<span class="kst-dot" aria-hidden="true"></span>' : ''}`
        + `<span class="pp-health-t">${esc(h.pageTitle)}</span> <span class="pp-health-last">· ${esc(state)}</span></span>`
        + (acts ? `<span class="pp-health-acts">${acts}</span>` : '') + '</p>';
}

function researchHtml(c: Ctx, items: ResearchItems, rows: PersonSourceRow[]): string {
    // The person's check (spec 184 §4) is the app's row: also without the research's own content (no research,
    // view mode, a preview), the section then holds only it.
    const health = personHealthHtml(c);
    if (!c.page.groups.research) {
        if (!health) return '';
        const head = `<span class="pp-sum-main"><span class="pp-h2-text">${esc(c.P.sec.research)}</span></span>` + foldState(`${c.P.expand} ▸`, `${c.P.collapse} ▾`);
        return `<section class="pp-sec pp-sec--research" id="pp-sec-research">`
            + fold(c, { key: 'research', id: 'pp-research', cls: 'pp-research', head, heading: true, body: health, detailsOpen: c.page.health?.ai === 'new' })
            + `</section>`;
    }
    const { P } = c;
    const group = (title: string, list: string[], cls = '') =>
        list.length ? `<div class="pp-rgroup${cls}"><p class="pp-kicker">${esc(title)}</p><ul>${list.map(x => `<li>${x}</li>`).join('')}</ul></div>` : '';
    const ids: string[] = [];
    if (c.page.groups.sources) {
        for (const r of rows) {
            if (r.source.refn) ids.push(`<code>${esc(r.source.refn)}</code><span>${esc(stripResearchIds(r.source.title).text)}</span>`);
        }
    }
    const known = new Set(rows.map(r => r.source.refn).filter(Boolean));
    for (const id of c.ids) if (!known.has(id)) ids.push(`<code>${esc(id)}</code>`);
    const body = group(P.research.conflicts, items.conflicts) + group(P.research.tips, items.tips)
        + group(P.research.pending, items.pending) + group(P.research.hypotheses, items.hypotheses)
        + group(P.research.certainty, items.sourced ? [items.sourced] : [])
        + group(P.research.ids, ids, ' pp-ids');
    if (!body && !health) return '';
    const head = `<span class="pp-sum-main"><span class="pp-h2-text">${esc(P.sec.research)}</span></span>` + foldState(`${P.expand} ▸`, `${P.collapse} ▾`);
    const intro = `<span class="pp-research-intro">${esc(P.research.intro)}</span>`;
    return `<section class="pp-sec pp-sec--research" id="pp-sec-research">`
        // Unread AI findings of the person's check open the section, so its dot is seen (spec 184 §4).
        + fold(c, { key: 'research', id: 'pp-research', cls: 'pp-research', head, heading: true, after: intro, body: body + health, detailsOpen: c.page.health?.ai === 'new' })
        + `</section>`;
}

// ── Whole body ──

function footerHtml(c: Ctx): string {
    const { P, page } = c;
    // A page of a set with marks: " · What the marks mean", to the key on the set's introduction (spec 167 §3).
    const key = setLinksOf(c.opts)?.marksKey;
    const keyLink = key
        ? (c.app ? `<button type="button" class="pp-link" data-sp-open="${esc(key.open)}">` : `<a class="pp-link" href="${esc(key.href)}">`)
            + esc(c.S.reliability.help) + (c.app ? '</button>' : '</a>')
        : '';
    if (c.app) {
        const changed = page.changedAt ? esc(P.changed(formatFlexDate(page.changedAt.slice(0, 10), page.lang))) : '';
        if (!changed && !keyLink) return '';
        return `<footer class="pp-foot">${[changed, keyLink].filter(Boolean).join(' · ')}</footer>`;
    }
    return `<footer class="pp-foot">${createdWithStromHtml(page.lang, formatFlexDate(isoDay(c.opts.now), page.lang))}${keyLink ? ` · ${keyLink}` : ''}</footer>`;
}

/**
 * The footer's "Created with the Strom app · {date}" with the app's name as
 * an ordinary link to the website in the page's language (no script: the
 * saved file works offline, the link only leads out when clicked).
 */
export function createdWithStromHtml(lang: Language, date: string): string {
    const text = getStringsForLang(lang).personPage.created(date);
    const at = text.indexOf(APP_NAME);
    if (at < 0) return esc(text);
    const link = `<a class="pp-site" href="${websiteUrl(lang)}" rel="noopener noreferrer" target="_blank">${esc(APP_NAME)}</a>`;
    return esc(text.slice(0, at)) + link + esc(text.slice(at + APP_NAME.length));
}

/** The app's name as the footers write it (a name, the same in every language). */
const APP_NAME = 'Strom';

function makeCtx(page: PersonPageData, opts: PersonPageOptions): Ctx | null {
    const person = page.tree.persons[page.personId];
    if (!person) return null;
    const S = getStringsForLang(page.lang);
    return {
        page, opts, S, P: S.personPage, app: opts.mode === 'app', tree: page.tree, person,
        mainEx: new Map(), ids: new Set(),
        imgs: opts.mode === 'file' ? new Map() : null, gal: [], galIndex: new Map(),
        placeKeys: new Set(), anchors: new Set(), chart: null, marked: new Set(), marksShown: [],
    };
}

/** Is the life chart's / places map's content protected (a file with a privacy other than full data)? */
function protects(page: PersonPageData): boolean {
    return page.privacy !== 'full';
}

/**
 * The places the Places section names (§1): the person's own places when
 * there are at least two, and with Children's places on and two own places on
 * the map, the relatives' places that have a position.
 */
function placesSectionKeys(page: PersonPageData, kidPlaces: boolean): Set<string> {
    const own = new Set(page.places.filter(p => !p.rel).map(p => p.placeKey));
    if (own.size <= 1) return new Set();
    const out = new Set(own);
    const onMap = [...own].filter(k => page.geo[k]).length;
    if (kidPlaces && onMap >= 2) {
        for (const p of page.places) if (p.rel && page.geo[p.placeKey]) out.add(p.placeKey);
    }
    return out;
}

/** The life chart's input for a page (null: not drawn). The window redraws the chart with it when its width changes. */
export function personPageChartInput(page: PersonPageData, now: Date): LifeChartInput | null {
    if (!page.tree.persons[page.personId]) return null;
    return lifeChartInput(page.tree, page.personId, {
        living: page.living, protect: protects(page), history: page.history,
        now: now.getFullYear() + now.getMonth() / 12,
    });
}

/**
 * The switches a saved file starts with: exactly the window's at the moment of
 * saving — History, Children's events and Children's places (what is visible
 * is what gets saved). The file's own switches can still turn them back on.
 */
export function personPageFileToggles(shown: { history: boolean; childEvents: boolean; kidPlaces?: boolean }): PersonPageOptions['toggles'] {
    return { history: shown.history, childEvents: shown.childEvents, kidPlaces: shown.kidPlaces !== false };
}

/**
 * The page's body: `<article class="pp">…</article>`. With `opts.idPrefix`
 * (a page of a set, spec 026 §0.3) every id in it and every reference to one
 * carries the prefix; without, the standalone page's body unchanged.
 */
export function buildPersonPageBody(page: PersonPageData, opts: PersonPageOptions): string {
    const html = personPageBodyHtml(page, opts);
    if (!opts.idPrefix) return html;
    const set = setLinksOf(opts);
    const slugs = new Set<string>(set ? [...set.personSlug.values(), ...(set.familySlug?.values() ?? []), ...(set.rodSlug?.values() ?? [])] : []);
    return prefixPageIds(html, opts.idPrefix, slugs);
}

/** Ids the page's own blocks give out (sections, folds, light boxes, timeline rows, the fan, sources). */
const PAGE_OWN_ID = /^(?:pp-|obr-|osa-|ppfan-)/;

/**
 * Every id of a page's HTML as `{prefix}--{id}` (spec 026 §0.3), and every
 * reference to one: `href="#…"`, `aria-controls`, `aria-labelledby`,
 * `aria-describedby`, `for`, `data-pp-osa`, `data-pp-story` and `url(#…)`.
 * A fragment link that is neither an id of the page nor one of its own kind
 * (a page of the set, `keep`) stays as it is.
 */
export function prefixPageIds(html: string, prefix: string, keep: ReadonlySet<string> = new Set()): string {
    if (!prefix) return html;
    const ids = new Set<string>();
    for (const m of html.matchAll(/\sid="([^"]+)"/g)) ids.add(m[1]);
    const own = (id: string): boolean => ids.has(id) || (!keep.has(id) && PAGE_OWN_ID.test(id));
    const p = (id: string): string => (own(id) ? `${prefix}--${id}` : id);
    return html
        .replace(/(\s)id="([^"]+)"/g, (_m, sp: string, id: string) => `${sp}id="${prefix}--${id}"`)
        .replace(/(\s(?:xlink:)?href)="#([^"]+)"/g, (m, attr: string, id: string) => (own(id) ? `${attr}="#${prefix}--${id}"` : m))
        .replace(/(\s(?:aria-controls|aria-labelledby|aria-describedby|for|data-pp-osa|data-pp-story))="([^"]+)"/g,
            (_m, attr: string, v: string) => `${attr}="${v.split(' ').map(x => (x ? p(x) : x)).join(' ')}"`)
        .replace(/url\(#([^)"']+)\)/g, (m, id: string) => (ids.has(id) ? `url(#${prefix}--${id})` : m))
        // An embedded stylesheet scoped by an own id (the Ancestors fan's colours) follows its element.
        .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g, (_m, open: string, css: string, close: string) =>
            `${open}${css.replace(/#([A-Za-z][\w-]*)/g, (m, id: string) => (ids.has(id) ? `#${prefix}--${id}` : m))}${close}`);
}

/**
 * The page's header alone (the portrait, the name, the facts): the view
 * mode's person detail (spec 153 §2), without the research's badges.
 */
export function personPageHeaderHtml(page: PersonPageData, opts: PersonPageOptions): string {
    const c = makeCtx(page, opts);
    return c ? headerHtml(c, null) : '';
}

function personPageBodyHtml(page: PersonPageData, opts: PersonPageOptions): string {
    if (page.omitted) return `<article class="pp"><p class="pp-living-note">${esc(getStringsForLang(page.lang).personPage.omitLeft)}</p></article>`;
    const c = makeCtx(page, opts);
    if (!c) return '<article class="pp"></article>';
    const rows = personSourceRows(page.tree, page.personId, c.S, { stories: true }).filter(r => page.tree.sources?.[r.source.id]);
    const items = researchItems(page, page.lang, c);
    const differs = page.groups.research && !page.browse ? { birth: items.differsBirth, death: items.differsDeath } : null;
    const footer = footerHtml(c);
    const cls = ['pp', opts.toggles.history ? '' : 'pp-no-history', opts.toggles.childEvents ? '' : 'pp-no-kids'].filter(Boolean).join(' ');
    const open = `<article class="${cls}" data-pp-close="${esc(c.P.close)}">`;
    // A living person in a protected file (§0, 0f): the header ("E. F.", the birth year, a note) alone.
    if (shielded(c, c.person.id)) return `${open}${headerHtml(c, null)}${footer}</article>`;
    c.gal = galleryItems(c, rows);
    c.gal.forEach((it, i) => {
        const key = it.src.replace(/\s+/g, '');
        if (!c.galIndex.has(key)) c.galIndex.set(key, i + 1);
    });
    // The places map first: a place in the header or the timeline leads to it (§1.6).
    const kidPlaces = opts.toggles.kidPlaces !== false;
    const places = placesMapHtml(page.places, page.geo, {
        lang: page.lang, mode: c.app ? 'app' : 'file', kidPlaces,
        ...(opts.mapKinds ? { kinds: new Set(opts.mapKinds) } : {}),
        ...(c.app && opts.selectedPlace ? { selected: opts.selectedPlace } : {}),
        ...(c.app && opts.mapPath ? { path: opts.mapPath } : {}),
        // The places manager keeps one position per name and no candidates: nothing to tell.
        ambiguous: new Set<string>(),
        // A shared event's place keeps the person's own point; its row names the others (spec 085 §2g).
        sharedLine: eventId => sharedLineFor(c, eventId, false),
    });
    if (places) c.placeKeys = placesSectionKeys(page, kidPlaces);
    // Without the section (at most one own place) the ancestors' path keeps its link on a row of its own.
    const mapPathRow = !places && c.app && opts.mapPath === 'on' ? mapPathRowHtml(page.lang) : '';
    c.chart = personPageChartInput(page, opts.now);
    // Order of building: the timeline places the main excerpts the sources refer to,
    // the story collects the ids the researchers' section lists.
    const header = headerHtml(c, differs);
    const summary = summaryHtml(c);
    const family = familyTreeHtml(c);
    const ancestors = ancestorsHtml(c);
    const story = storyHtml(c);
    const question = questionHtml(c);
    // Slot 6, the places of a life (placesMapHtml, §1), after the question; slot 7, the life chart, opens the timeline.
    const timeline = timelineHtml(c);
    const gallery = galleryHtml(c);
    const people = peopleAroundHtml(c);
    const notes = notesHtml(c);
    const sources = sourcesHtml(c, rows);
    const research = researchHtml(c, items, rows);
    const boxes = portraitLightbox(c, safeImage(c.person.photo)) + lightboxHtml(c);
    // Last: every image of the page is registered by now.
    const styles = imgStyles(c);
    // The person's houses (spec 030 §12): a row of the Places section, a row of its own without the section.
    const houses = housesRowHtml(c);
    const placesWithHouses = houses && places ? places.replace(/<\/section>$/, `${houses}</section>`) : places || houses;
    const content = `${summary}${family}${ancestors}${story}${question}${placesWithHouses}${mapPathRow}${timeline}${gallery}${people}${notes}${sources}${research}`;
    // The file's contents on a phone and in a narrow window (§0.7): a fold under the header.
    const tocM = opts.toc && !c.app ? tocFoldHtml(personPageTocItems(content, page.lang), page.lang) : '';
    // The key of the marks the page drew (spec 167 §2): before the footer, not an entry of the contents.
    const legend = marksLegendHtml(c, items.conflicts.length > 0);
    return `${open}${styles}${header}${tocM}${content}${legend}${footer}${boxes}</article>`;
}

/**
 * The entries of the contents "On this page" (the window and the file, §0.7):
 * the header's details, then the sections the page has; none under four
 * sections. Section names only, never a person's name.
 */
export function personPageTocItems(body: string, lang: Language): { id: string; label: string }[] {
    const sections = personPageSections(body, lang);
    if (sections.length < 4) return [];
    return [{ id: 'pp-sec-facts', label: getStringsForLang(lang).personPage.sec.facts }, ...sections];
}

/** The file's contents beside the page (≥ 900 px, §0.7): plain anchors, no script. */
function tocNavHtml(items: readonly { id: string; label: string }[], lang: Language): string {
    if (!items.length) return '';
    const P = getStringsForLang(lang).personPage;
    return `<nav class="pp-toc" aria-label="${esc(P.toc)}"><div class="pp-toc-h">${esc(P.toc)}</div><ol>`
        + items.map(s => `<li><a class="pp-toc-link sel-tab" data-sel-dir="side" href="#${esc(s.id)}"><span class="sel-l" data-label="${esc(s.label)}">${esc(s.label)}</span></a></li>`).join('')
        + '</ol></nav>';
}

/** The file's contents under the header (< 900 px, §0.7): a closed fold. */
function tocFoldHtml(items: readonly { id: string; label: string }[], lang: Language): string {
    if (!items.length) return '';
    const P = getStringsForLang(lang).personPage;
    return `<details class="pp-toc-m"><summary>${esc(P.toc)}<span class="pp-toc-m-arr" aria-hidden="true">▾</span></summary>`
        + `<nav aria-label="${esc(P.toc)}"><ol>`
        + items.map(s => `<li><a class="pp-toc-m-link" href="#${esc(s.id)}">${esc(s.label)}</a></li>`).join('')
        + '</ol></nav></details>';
}

/** The sections on the page, in order (the window's table of contents). */
export function personPageSections(body: string, lang: Language): PersonPageSection[] {
    const P = getStringsForLang(lang).personPage;
    // The open question is part of the story's reading, not an entry of its own.
    const keys = ['family', 'ancestors', 'story', 'places', 'timeline', 'materials', 'people', 'notes', 'sources', 'research'] as const;
    // The fan's section named as its heading: with the two-way fan the descendants too.
    const twoWay = body.includes('class="pp-anc-fan pp-anc-fan--two');
    return keys.filter(k => body.includes(`id="pp-sec-${k}"`))
        .map(k => ({
            key: k, id: `pp-sec-${k}`,
            label: k === 'people' ? P.people.title : k === 'places' ? P.map.title : k === 'ancestors' && twoWay ? P.ancestors.titleTwo : P.sec[k],
        }));
}

/**
 * The section the contents mark (K1, Milan 30. 10.): the last one whose top
 * has passed the reading line a quarter down the view; scrolled to the end,
 * the last section, however short (it may never reach the line). Tops are
 * offsets in the scrolled content, in page order.
 */
export function personPageTocCurrent(
    sections: readonly { id: string; top: number }[],
    view: { scrollTop: number; clientHeight: number; scrollHeight: number },
): string | null {
    if (sections.length === 0) return null;
    // A page that does not scroll is all in view: its top.
    if (view.scrollHeight - view.clientHeight <= 1) return sections[0].id;
    if (view.scrollTop >= view.scrollHeight - view.clientHeight - 2) return sections[sections.length - 1].id;
    const line = view.scrollTop + view.clientHeight * 0.25;
    let current = sections[0].id;
    for (const s of sections) if (s.top <= line) current = s.id;
    return current;
}

/** The document title: "Jan Fíšek (1860–1910)". */
function documentTitle(page: PersonPageData): string {
    const p = page.tree.persons[page.personId];
    if (!p) return getStringsForLang(page.lang).personPage.title;
    // "1798–1850", "* 1798" or "† 1850" (never an open "1798–").
    const years = yearsOf(p);
    const name = shownNameOrEmpty(p) || getStringsForLang(page.lang).personPage.title;
    return years ? `${name} (${years})` : name;
}

/** The file's frame around a body (separate, so a set of pages wraps its pages once, §8). */
/**
 * What a file of many pages adds to the frame (spec 026 §0.2): its own rules
 * after the page's, the class of <main>, markup before and after <main> and
 * a script after the page's. None: the person page's file as it always was.
 */
export interface PersonPageShellExtras {
    css?: string;
    mainClass?: string;
    beforeMain?: string;
    afterMain?: string;
    script?: string;
}

export function personPageDocumentShell(lang: Language, title: string, body: string, fontCss = '', toc = '', extras: PersonPageShellExtras = {}): string {
    const main = `<main class="${esc(extras.mainClass ?? 'pp-file')}">${body}</main>`;
    return `<!doctype html><html lang="${esc(lang)}" class="no-js"><head>`
        + `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
        + `<meta name="generator" content="Strom"><title>${esc(title)}</title>`
        + `<style>${personPageFileCss(fontCss, extras.css ?? '')}</style>`
        + `</head><body><script>document.documentElement.className='js'</script>`
        + (extras.beforeMain ?? '')
        + (toc ? `<div class="pp-file-layout">${toc}${main}</div>` : main)
        + (extras.afterMain ?? '')
        + `<script>${PERSON_PAGE_SCRIPT}</script><script>${PERSON_PAGE_STORY_SCRIPT}</script>`
        + (body.includes('class="pp-sec pp-sec--places') ? `<script>${PLACES_MAP_SCRIPT}</script>` : '')
        // One zoom script for every fan of the document (a set of pages has one per page).
        + (body.includes(' data-fan-zoom ') ? `<script>${fanZoomInlineScript()}</script>` : '')
        + (extras.script ? `<script>${extras.script}</script>` : '')
        + '</body></html>';
}

/** The whole saved file (§5.6). */
export function buildPersonPageDocument(page: PersonPageData, opts: PersonPageOptions): string {
    const body = buildPersonPageBody(page, { ...opts, mode: opts.mode === 'app' ? 'file' : opts.mode });
    const toc = opts.toc ? tocNavHtml(personPageTocItems(body, page.lang), page.lang) : '';
    return personPageDocumentShell(page.lang, documentTitle(page), body, opts.fontCss ?? '', toc);
}

/**
 * "jan-fisek-1860-1910.html" (no birth year: no numbers); a living person
 * under a privacy other than full: "stranka-osoby-e-f-1952.html".
 */
export function personPageFileName(page: Pick<PersonPageData, 'lang' | 'tree' | 'personId' | 'privacy' | 'living'>): string {
    const P = getStringsForLang(page.lang).personPage;
    const prefix = asciiSlug(P.title) || 'person-page';
    const p = page.tree.persons[page.personId];
    if (!p) return `${prefix}.html`;
    const name = asciiSlug(shownName(p, '', false));
    const b = yearOf(p.birthDate);
    const d = yearOf(p.deathDate);
    if (page.privacy !== 'full' && page.living.has(p.id)) {
        return `${safeFileName([prefix, name, b !== null ? String(b) : ''].filter(Boolean).join('-'), prefix)}.html`;
    }
    const stem = b !== null ? [name, String(b), d !== null ? String(d) : ''].filter(Boolean).join('-') : name;
    return `${safeFileName(stem, prefix)}.html`;
}

/**
 * The saved file's size in bytes (UTF-8) and the images "Attach images"
 * adds: the excerpts and image attachments, each once (the portrait in the
 * header is not one of them), so the dialog's two numbers agree.
 */
export function estimatePersonPageSize(page: PersonPageData, opts: PersonPageOptions): { bytes: number; images: number } {
    const html = buildPersonPageDocument(page, opts);
    return { bytes: utf8Length(html), images: attachedImageCount(html) };
}

/** Distinct excerpt and attachment images of a page's HTML (file: one class per image; window: the src). */
function attachedImageCount(html: string): number {
    const seen = new Set<string>();
    for (const m of html.matchAll(/class="pp-img pp-(?:fig|gal)-img img-(\d+)"/g)) seen.add(`n${m[1]}`);
    for (const m of html.matchAll(/<img class="pp-(?:fig|gal)-img" src="([^"]*)"(?: data-pool-ref="([^"]*)")?/g)) seen.add(m[2] ? `r${m[2]}` : `s${m[1]}`);
    return seen.size;
}

/** "2,4" (cs, de) / "2.4" (en): the saved file's size in MB, one decimal, 0.1 at least (§5.1). */
export function personPageSizeMb(bytes: number, lang: Language): string {
    const mb = Math.max(0.1, Math.round(Math.max(0, bytes) / 100_000) / 10);
    const text = mb.toFixed(1);
    return lang === 'en' ? text : text.replace('.', ',');
}

/**
 * The living people on the page (who the privacy choice is about), in page
 * order, each with the relation to the page's person: "Eva Fíšková (vnučka)".
 * The relation is found in `data` (the whole tree, so a grandchild named at
 * an event is still "vnučka"), else among the page's people; the person
 * itself, or someone no relation connects, is the name alone.
 */
export function personPageLivingNames(page: PersonPageData, data?: StromData): string[] {
    // A living ancestor of the fan is not among the page's people: its view in the fan's tree.
    return [...page.living].map(id => page.tree.persons[id] ?? page.ancestors?.tree.persons[id]).filter((p): p is Person => !!p).map(p => {
        const relation = p.id === page.personId ? null
            : (data?.persons[page.personId] && data.persons[p.id] ? findRelationship(data, page.personId, p.id) : null)
                ?? findRelationship(page.tree, page.personId, p.id);
        return relation ? `${shownName(p)} (${relation.term[page.lang]})` : shownName(p);
    });
}
