/**
 * TreeRenderer - Rendering of family tree
 * Uses layout module for position computation, handles SVG rendering
 */

import { DataManager } from './data.js';
import { IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT, imageLoads, personsByNearness } from './image-loads.js';
import { cardAvatarHtml, cardImageRowHtml, cardImageView, cardTooltipPhotoHtml, imgPhaseDelay, imgStateOf, setImgState, shownPhoto, withImgAria, type CardImageView } from './ui/image-slot.js';
import { setPreviewsFull } from './image-src.js';
import { PREVIEW_PX } from './image-ref.js';
import { sameImgSource, showsImage } from './image-src.js';
import { getUI } from './ui-ref.js';
import { cardStatusAria, cardStatusWords, statusMarkHtml } from './ui/fact-status.js';
import { ZOOM_FAR, ZoomPan } from './zoom.js';
import { canvasOrigin, canvasX, onCanvasOriginMoved } from './canvas-origin.js';
import { ViewCards, cardCost } from './view-cards.js';
import { ChildrenSign, ChildrenSigns, SIGN_GAP, SIGN_HEIGHT, childrenOutOfView } from './children-signs.js';
import { CardPicture, DETAILS_READ_FROM, PictureCard, wirePicture } from './card-picture.js';
import { CARDS_FROM_LAYOUT, CardDrawing, CardPlaces, DRAW_IN_PARTS, cancelCardDrawing, cardPlaces, cardViewMoved, cardsDrawn, ensureAllCards, ensureCard, setCardPlaces, ensureCards, waitingCardBoxes } from './card-drawing.js';
import { getCurrentLanguage, strings } from './strings.js';
import {
    Person,
    PersonId,
    PartnershipId,
    Position,
    LayoutConfig,
    TreeSpacing,
    TreeId,
    StromData,
} from './types.js';
import { DEFAULT_LAYOUT_CONFIG, layoutConfigFor, personCardHeight } from './layout-config.js';
import { TreeManager } from './tree-manager.js';
import { chainLinkSvg, iconSvg } from './icons.js';
import * as CrossTree from './cross-tree.js';
import { ViewMode, ResearchEdgeMode, ResearchEdgeHypo, CardPhotoSize, CardPhotoShape } from './types.js';
import { NORMAL_PHOTO_BOX } from './layout-config.js';
import { STANDALONE_VIEWS } from './model-values.js';
import { cardLines, CardLine, cardLineHtml, cardYears, cardYear, cardYearsCuts, cardLifeYears, CardLineStyle, cardDateReferences, cardAge, formatAge, isFieldCardDensity } from './card-fields.js';
import {
    CustomCardMetrics, CardLineRows, CardHead, customCardMetrics, customCardRows, customCardViewHeight, customCardSpouseLineY,
    measureCardTexts, cardFontsPending, CARD_HEAD_HEIGHT, CARD_EDGE_PILL_ROOM, CARD_STATUS_MARK_ROOM,
    cardNameMaxRows, normalCardHeights, normalCardNameRows, rowSeparators, NormalCardName, CARD_LOCK_NAME_ROOM,
    normalCardTextWidth, cardAvatarSize, CARD_AVATAR_SIZE,
} from './card-width.js';
import { checkRecordedAge, ageBirthDate } from './recorded-age.js';
import { treeKnowsOrigin, CardStatusClass } from './reliability.js';
import { cardActionMarksHtml, actionSignalText, clipText, markTipHtml } from './card-signal-marks.js';
import { alertDotHtml, alertIndexOf, alertNames, alertPillHtml, alertSymbolHtml, noteAlertsDrawn, type AlertCtx, type AlertMark } from './person-list-alerts.js';
import { AGENT_DONE_MS, AGENT_DONE_FADE_MS, AGENT_SPIN_MS, CardSignalContext, CardSignalInfo, cardSignalInfo, researchCardInfoNow, sharedPhaseDelay, storyFoldHtml, storySignalText, StoryMark } from './card-signals.js';
import { EvidenceLevel, treeHasAnySource, unionsByPerson } from './evidence-level.js';
import { personMediaCounts } from './media.js';
import { EdgeHypoFamilyLink, EdgeView, edgeHypoFamilies, edgeMoves, edgeNamedOptions, edgeView } from './research-edge.js';
import {
    LayoutRequest,
    LayoutResult,
    LARGE_TREE_CARDS,
    PipelineInput,
    Connection,
    SpouseLine,
    OmittedEdge,
    DisplayPolicy,
    runLayoutPipelineWithDebug,
    planShownChildrenFolding,
    planShownChildrenFoldingSteps,
    runLayoutPipelineSteps,
    selectedPersonIds,
    pipelineInputFromRequest,
    collectBloodDescendants,
    DebugOptions,
    DebugSnapshot,
    LayoutDebugContext,
    GenerationBand as LayoutBand,
    drawnPersonIds
} from './layout/index.js';
import { sameReach, type SelectionReach } from './selection-reach.js';
import { renderDebugOverlay, clearDebugOverlay } from './debug-overlay.js';
import { debugPanel } from './debug-panel.js';
import { yearOf, displayYear, formatFlexDate, shortYearRanges } from './dates.js';
import { computeTimelineModel, clampTimelineView, isWholeTimelineView, zoomTimelineView, panTimelineView, lifeTimelineView } from './timeline.js';
import { buildTimelineSvg, buildTimelineOverlaySvg, timelinePinnedIds, TIMELINE_RULER_H, timelineRowsTop, timelineRowTops, timelineRowAt, timelineRowSub, TimelineBranchSigns, TimelineSvgOptions } from './timeline-chart.js';
import { planTimelineLabels, type TimelineNameMeasure } from './timeline-names.js';
import { branchSignLines, branchSignWidth } from './branch-sign.js';
import type { TimelineModel, TimelineAxis } from './timeline.js';
import { HISTORY_CHANGED_EVENT } from './ui/history-ui.js';
import { TIMELINE_HISTORY_OPTIONS_EVENT } from './ui/timeline-history-ui.js';
import { sortLifeEvents } from './events.js';
import { classifyBranches, BranchSet } from './branch-colors.js';
import { applyBranchMarkerAttrs, branchAriaId } from './branch-marker-attrs.js';
import { presumedDeceasedSet } from './privacy.js';
import { placeList } from './places.js';
import { SettingsManager } from './settings.js';
import { chooseStartView, readLastView, recordLastView, recordReloadPoint, takeReloadPoint } from './resume-view.js';
import { personInitials } from './initials.js';
import { shownName, shownNameParts, shownNameFull, birthNoteText } from './person-name.js';
import { extractSubtree } from './subtree.js';
import {
    FanShape, FAN_SHAPES, FAN_MIN_GENERATIONS, FAN_MAX_GENERATIONS, FAN_DEFAULT_GENERATIONS, fanKnownGenerations,
    FAN_MIN_DESC_GENERATIONS, FAN_MAX_DESC_GENERATIONS, FAN_DEFAULT_DESC_GENERATIONS,
} from './fan-chart.js';
import { FanColorMode, FAN_COLOR_MODES, FanStyle } from './fan-colors.js';
import { FanRodScope } from './fan-rod-assign.js';
import { FanContent } from './fan-labels.js';
import { FanLook, FanLookState, FanLookStore } from './fan-look.js';
import { FanViewController } from './ui/fan-view.js';
import { FAN_STORAGE_KEYS } from './storage-keys.js';
import { computeIndirectIds } from './indirect.js';
import { isMobile as isMobileViewport, isPhoneBar, TABLET_MAX } from './breakpoints.js';
import { parentRelKind, parentRelDash, connectionDash } from './parent-rel-style.js';
import { isDiagramStandIn } from './layout/pipeline/placeholders.js';
import {
    unionOrderBadges, UnionOrderBadge, hiddenRelativesTabs, hiddenChildIds, newlyShownChildIds, BranchTab, lineLinksOf, lineLinkTabs, LineLinks, placeUnionOrderPill, PillPlacement, REL_LINK_ICON_WIDTH,
    viewLineSegments, segmentsNearCard, EDGE_INSET, PillLabel, PillLabelForm, PillSegment, pillLabelForms, pillLabelWidths, unionSummaries,
    childrenDrawnElsewhere, siblingOrderMark, SiblingOrderMark,
    siblingsTabState, SiblingsTabState, newlyShownSiblingIds, siblingGroups, firstUnionOfChild, ShownChildrenContext, HiddenRelativesTab, unionChildIdSet, branchTabsInOrder,
    offeredPartners, OfferedPartner, childrenByUnion, childrenComeWithPartners, otherFamilyChildrenElsewhere, marriagesInOrder,
} from './marriage-order.js';
import { BulkFamily, bulkAddedKeys, bulkBroughtInByParent, bulkKeysShown, bulkNewIds, bulkParents, bulkStepWhole, collectBulkFamily } from './bulk-family.js';
import { partnerIdsShownInPlace, selectSubgraph } from './layout/pipeline/1-select-subgraph.js';
import { measureUnionOrderPills, applyUnionOrderGlyphLift, measureTabRows, rowKey, unionOrderPillKey, unionOrderPillPartsHtml, pillFontsPending, branchTabRestHtml, tabsForm, tabsFormClass, bubblePlacement, bubbleBox, touchBubbleBox, touchBubbleBounds, touchBubbleSide, bubbleOpensBelow, BUBBLE_WINDOW_MARGIN, BUBBLE_LOW_WINDOW_NAMES, BUBBLE_LOW_WINDOW_HEIGHT, bubbleNameCounts, bubbleNamesToFit } from './union-order-measure.js';
import { yieldToPage } from './heavy-work.js';
import { prepareBubble, showBubble, hideBubble, closeOpenBubble, openBubble, openBubbleOwner } from './bubble-layer.js';
import { LiveDiff, diffLive, liveChangeCount, realPeople } from './live-diff.js';
import { playLiveScene } from './live-scene.js';
import { LIVE, edgeNotchSpot, EdgeSide, liveMotionOn, cardTrailOpacity } from './live-transition.js';
import { getLiveMotion } from './live-follow-prefs.js';
import { announceLive } from './ui/live-announce.js';
import { CardIndex } from './card-index.js';
import { busyToast } from './ui/busy.js';
import { paintPause } from './ui/in-parts.js';
import { runToEnd } from './steps.js';
import { MOBILE_MAX, MQ_PHONE_LANDSCAPE } from './breakpoints.js';
import { updateBulkFamilySwitches } from './ui/bulk-family-ui.js';
import { pillUnderFinger } from './card-tap.js';
import { showFocusToast, hideFocusToast } from './focus-toast.js';
import { VIEW_STEP_EVENT } from './windows/window-focus.js';
import { getWindowRole } from './windows/window-role.js';
import { PERSON_CHOSEN_EVENT } from './windows/window-selection.js';
import { openCardMenuFromKeyboard } from './ui/keyboard-access.js';
import { syncDepthStepper } from './ui/depth-stepper.js';
import { rememberOpenedFocus, updateDefaultFocusButtons } from './ui/default-focus.js';
import {
    ViewLink, ViewLinkCandidate, loadViewLinks, isViewLinksMaster, viewLinksToDraw, viewLinksAvailable, viewLinkContext, viewLinkCandidates, familyGroups,
    viewLinkChildOf, viewLinkHolder,
} from './view-links.js';
import { LineSegment, chainSegments, labelSpot, polylinePath, splitBus } from './view-link-lines.js';
import { maxGenerationsWithSiblings } from './focus-depth.js';
import {
    CHILDREN_EASE, childrenEase, ChildrenTransitionDir, childrenTransitionTiming, isCompactMotion, pickAnimated, Rect as ChildrenRect,
    rectsOverlap, STEM_SCALE, staggerDelay, widenedView, Window, zoomOutScale,
} from './children-transition.js';
import type { LayoutViewLayer, ViewLineFlag } from './layout/index.js';
import { buildViewLayer } from './layout/index.js';
import { ViewHistory, ViewHistoryEntry, ViewTransform, ViewStandIn, ShownChildrenSnapshot, BulkStep, emptyViewHistory, pushViewStep, stepViewHistory, sameShown, samePartnerUnions, shownKey, sameTransform, historyView } from './view-history.js';

/** A group of names in a tab's bubble: its own lines (a group label) before its names (nameGroupsHtml). */
interface BubbleNameGroup {
    pre: string;
    items: readonly string[];
}

/**
 * One generation band's world-space geometry, consumed by the sticky HTML
 * label overlay (src/ui/gen-labels.ts). All Y values are in canvas/world
 * coordinates; the overlay projects them to the screen on every pan/zoom.
 */
export interface GenerationBand {
    label: string;
    rowCenterY: number;   // where the label sits when the row is on screen
    bandTopY: number;     // top boundary of the band's span
    bandBottomY: number;  // bottom boundary of the band's span
    /** The boundary rule at bandTopY; the overlay breaks it around the band's name. */
    guideLine?: SVGLineElement;
    guideLeftX?: number;  // world X where the rule starts
    guideRightX?: number; // world X where the rule ends
}

/** The custom card's measures for a view: one width, the view's height, each card's own height ("by content"). */
type CustomCardViewMetrics = CustomCardMetrics & { cardHeight: number; personHeights?: Map<PersonId, number> };
/** The card box a layout is made for (the image export and the book draw it). */
type CardBox = Pick<LayoutConfig, 'cardWidth' | 'cardHeight' | 'personHeights' | 'spouseLineY'>;
/** The custom card measured for a set of people (src/card-width.ts): what the cards draw. */
interface CustomCardsMeasure {
    metrics: CustomCardViewMetrics;
    lines: Map<PersonId, CardLine[]>;
    rows: Map<CardLine, CardLineRows>;
    heads: Map<PersonId, CardHead>;
    wrapped: boolean;
    style: CardLineStyle;
    /** The cards measured with room for the pills on their bottom edge (below their text, in either height). */
    edgeRoomIds: Set<PersonId>;
    /** How much the view's one card height grew for that room (0 with the height by content). */
    viewEdgeRoom: number;
    /** The cards whose last line was wrapped clear of the status mark (CARD_STATUS_MARK_ROOM) and of no pill. */
    statusRoomIds: Set<PersonId>;
}
/**
 * What the outputs draw (the poster, the book's tree, the people of the
 * view): the layout without the links "linked in the view only", with the
 * card box measured for the people it holds (a custom card as wide as the
 * longest text of those people, not of a shown family's), without the room
 * the screen keeps for the pills on a card's bottom edge.
 */
/**
 * A layout configuration with another spacing's gaps (layoutConfigFor), its
 * card sizes, partner line and card heights kept.
 */
/** A step of the view's own (a step of its history, Back / Forward, another view): the run of another window's centres ends. */
function viewStep(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(VIEW_STEP_EVENT));
}

function withSpacing(config: LayoutConfig, spacing: TreeSpacing): LayoutConfig {
    const { dense: _dense, ...rest } = config;
    const gaps = layoutConfigFor(spacing);
    return {
        ...rest, horizontalGap: gaps.horizontalGap, verticalGap: gaps.verticalGap, partnerGap: gaps.partnerGap,
        ...(gaps.dense ? { dense: true } : {}),
    };
}

interface OutputLayout {
    positions: Map<PersonId, Position>;
    connections: Connection[];
    spouseLines: SpouseLine[];
    /** The lines left out (step 7): the image labels their cards instead. */
    omittedEdges: OmittedEdge[];
    box: CardBox;
    custom: CustomCardMetrics | null;
    /** The photo size its cards were laid out with (spec 096): the screen's, small when nobody it draws has an avatar (viewHasAvatar). */
    photo: CardPhotoSize;
    /** Its cards were laid out with the photo above the name (spec 176 K2.2): the screen's, never when nobody it draws has an avatar. */
    above: boolean;
}

/** How a tree line is drawn; `view` marks a line of the view layer (links "linked in the view only"). */
interface LineStyle {
    dashArray?: string;
    color?: string;
    className?: string;
    title?: string;
    view?: ViewLineFlag;
    viewLink?: ViewLink | null;
}

/** How far under a couple's cards (px, to its middle) the label of a partner shown "linked in the view only" sits. */
const VIEW_LABEL_BELOW = 18;
/** The line a child's label leaves showing at both ends of the horizontal stretch it sits on (px, together). */
const VIEW_LABEL_LINE_ENDS = 24;
/**
 * The gap kept under the top couple of a family outside the tree for its
 * button "Show linked to the tree" and the line under it (px). MUST match
 * index.html .view-link-island: 26 (the caption above it) + 32 (the button)
 * + 4 + 15 (the line) = 77, and 11 clear above the next row's cards.
 */
const VIEW_LINK_ISLAND_ROOM = 88;
/** How much larger the selected card is drawn on a touch screen (index.html .person-card.focused). */
const FOCUSED_CARD_SCALE = 1.05;
/** The "+ child" tab at rest (a 22 px square) and its gap to the bottom-right pills (index.html .card-edge). */
const CHILD_ADD_TAB = 22;
const CHILD_ADD_GAP = 4;
/** How long the cards of children just shown (or one glided to) glow (ms). */
export const CHILDREN_GLOW_MS = 1600;
/** The "▾ children" bubble stays this long after the pointer left it (ms), so the pointer can reach its rows. */
const CHILDREN_BUBBLE_CLOSE_MS = 150;
/** §5: the margin the new children keep from the tree's edges and from the controls over it. */
const ZOOM_FIT_MARGIN = 24;
/** A tree of this many people is first drawn in tasks of its own (renderInternal). */
const FIRST_DRAW_IN_TASKS = 300;
/** From this many people every drawing has what its cards read worked out before it, in parts. */
const READ_AHEAD_FROM = 3000;
/** The layout in steps lets the page go after this much work (ms). */
const LAYOUT_SLICE_MS = 16;
/** Names of the Normal card measured in one step of it. */
const NAMES_MEASURED_AT_ONCE = 1000;
/** The cards drawn first reach this far around the screen (px; the partner lines and pills at its edge). */
const ON_SCREEN_MARGIN_PX = 48;
/**
 * One picture shows the cards of a large tree (src/card-picture.ts) once more
 * of them are on the screen than the device draws in this time (ms): its own
 * measured cost of a card says how many, within the two bounds.
 */
const SCREEN_OF_CARDS_MS = 160;
/** `PICTURE_CARDS` until the cost is known. */
const PICTURE_CARDS = 160, PICTURE_CARDS_MIN = 100, PICTURE_CARDS_MAX = 400;
/** Back to the cards only under this part of that number, so a small move never goes to and fro. */
const CARDS_AGAIN = 0.75;
/** So few of it that the cards come back while the view still moves. */
const CARDS_AT_ONCE = 0.3;
/** The lines of a large tree are drawn this far around the view (of its size, on each side). */
const LINES_AROUND = 0.6;
/** Cards whose names are fitted again in one task. */
const REFIT_COUNT = 40;
/** Who a view draws: a layout's positions, or the people chosen for it before it has any. */
interface DrawnPeople { keys(): Iterable<PersonId>; has(id: PersonId): boolean }
/** Puts a card of a drawing in parts on its place among the others. */
interface CardParts { place(card: HTMLElement, id: PersonId): void }

/** The view before a change of the children shown (TreeRenderer.captureChildrenScene). */
interface ChildrenScene {
    positions: Map<PersonId, Position>;
    connections: Connection[];
    /** The cards' elements (a card that leaves moves into the transition's layer). */
    cards: Map<PersonId, HTMLElement>;
    /** A copy of the lines, for the ghost. */
    lines: SVGSVGElement;
    /** Where the canvas counted from then (src/canvas-origin.ts). */
    origin: number;
}

/**
 * A live load in progress (TreeRenderer.renderLive): the tree as it stood
 * and the cards as they get matched to the new drawing by person id.
 */
interface LiveRender {
    /** The data shown before the load. */
    previous: StromData;
    /** No scene, no rings (a second pass of the same data). */
    quiet: boolean;
    positions: Map<PersonId, Position>;
    connections: Connection[];
    spouseLines: SpouseLine[];
    /** A copy of the lines, for the ghost, and their markup to tell a change. */
    lines: SVGSVGElement;
    linesHtml: string;
    /** Where the canvas counted from then (src/canvas-origin.ts). */
    origin: number;
    /** The view's shift that keeps the anchor in place, once it is made. */
    shifted?: { anchorId: PersonId | null; x: number; y: number };
    /** The cards before; the ones matched are taken out as the new drawing goes. */
    cards: Map<PersonId, HTMLElement>;
    /** Every card before (the scene takes the ones that leave from here). */
    allCards: Map<PersonId, HTMLElement>;
    /** Cards kept as they were (their element stays). */
    kept: Set<PersonId>;
    /** Cards drawn anew (their content changed). */
    redrawn: Set<PersonId>;
    /** New elements: their names are fitted at once. */
    fresh: HTMLElement[];
    /** The card placed last, to put a new one after it. */
    last: HTMLElement | null;
}

/** What a live load tells the rest of the app (src/ui/live-follow-ui.ts sets it). */
/** The Timeline as it stands (spec 128 §3): the open detail, the rows' and the panel's scroll. */
export interface TimelineState {
    detail: { personId: PersonId; ev?: { year: number; type?: string }; big?: boolean } | null;
    /** The years shown (spec 128 §7); null: the whole axis. */
    view?: { from: number; to: number } | null;
    scrollTop: number;
    scrollLeft: number;
    panelScroll: number;
}

export interface LiveRenderHooks {
    /** The colour (a CSS value) of the session a person's change belongs to. */
    colorOf?: (id: PersonId) => string;
    /** The people following is about to jump to: no edge notch for them. */
    jumpTargets?: () => ReadonlySet<PersonId>;
    /** A live load was drawn: who came, went and changed. */
    onLoaded?: (diff: LiveDiff) => void;
    /** The trail on the cards: the newest first, each with its colour. */
    cardTrail?: () => ReadonlyArray<{ personId: PersonId; kind: 'added' | 'changed'; color: string }>;
}

/** Measures the meta row's "…" (fitCardMetaYears); made on first use. */
let metaMeasure: CanvasRenderingContext2D | null | undefined;

/** A multiple of every dash a line of the tree has (8,4 · 4,4 · 2,2 · 3,4 …): a line cut there keeps its dashes where they were. */
const DASH_STEP = 840;

/** A line from `a` to `b` without what is under `min` and over `max`. */
function cutLine(a: number, b: number, min: number, max: number): [number, number] {
    const start = a < b
        ? a + Math.max(0, Math.floor((min - a) / DASH_STEP)) * DASH_STEP
        : a - Math.max(0, Math.floor((a - max) / DASH_STEP)) * DASH_STEP;
    return [start, a < b ? Math.min(b, max) : Math.max(b, min)];
}

/** What the cards drawn in batches need with each. */
interface CardBatches {
    /** The phases of the running marks, before a batch. */
    phases: () => void;
    /** A card came out with other pills than it was measured with. */
    edgeRoomStale: () => boolean;
    /** Everything on the screen in the first frame. */
    wholeFirstFrame: boolean;
    /** The cards have lines of details. */
    fields: boolean;
    /** What the picture of the cards draws of someone (src/card-picture.ts). */
    seenFromFar: (id: PersonId) => PictureCard | null;
    /** What those cards say, as elements to be measured (not on the page yet). */
    measured: (cards: readonly PictureCard[]) => HTMLElement[];
}

/** `left` of a layer that keeps what was drawn when the canvas counted from `origin`. */
function ghostLeft(origin: number): string {
    return origin === canvasOrigin() ? '' : `${origin - canvasOrigin()}px`;
}

/** The one phase of the agent's arcs now. */
function spinPhase(): string {
    return sharedPhaseDelay(AGENT_SPIN_MS, document.timeline?.currentTime as number ?? performance.now());
}

/** What moves on a card for longer than a moment: the agent's arcs, the check after its work, the veil of a portrait on its way. */
const MOVING_MARKS = '.card-agent, .card-agent-dot, .card-done, [data-img-state]';
/** So many cards have their marks started at once: each start is a style and a layer of its own. */
const MARKS_AT_ONCE = 200;

/**
 * The marks of the cards that come in parts stand still till the last card is
 * there (index.html .marks-still), then they start in the window's one phase, a
 * check where its countdown is by then. Even one that runs, or is only
 * paused, has WebKit go over every card on the page in every frame.
 */
class StillMarks {
    private readonly cards = new Set<HTMLElement>();
    private readonly since = Date.now();
    private started = false;

    constructor(private readonly finished: () => void) {}

    hold(card: HTMLElement): void {
        if (this.started || this.cards.has(card) || !card.querySelector(MOVING_MARKS)) return;
        card.classList.add('marks-still');
        this.cards.add(card);
    }

    /** All the cards are there, or another drawing took this one's place. */
    start(): void {
        if (this.started) return;
        this.started = true;
        // The agent's arc first: it says where the work goes on.
        const waiting = [...this.cards].sort((a, b) => Number(!!b.querySelector('.card-agent')) - Number(!!a.querySelector('.card-agent')));
        this.cards.clear();
        const step = (): void => {
            for (const card of waiting.splice(0, MARKS_AT_ONCE)) if (card.isConnected) this.startOn(card);
            next();
        };
        // A task of its own: the last cards are on the screen before the first marks move.
        const next = (): void => {
            if (waiting.some(card => card.isConnected)) setTimeout(step, 0);
            else this.finished();
        };
        next();
    }

    private startOn(card: HTMLElement): void {
        const spin = spinPhase(), pulse = imgPhaseDelay();
        for (const arc of card.querySelectorAll<HTMLElement>('.card-agent, .card-agent-dot')) arc.style.animationDelay = spin;
        for (const host of card.querySelectorAll<HTMLElement>('[data-img-state]')) host.style.setProperty('--img-phase', pulse);
        const stood = Date.now() - this.since;
        for (const check of card.querySelectorAll<HTMLElement>('.card-done')) {
            check.style.animationDelay = `${(parseFloat(check.style.animationDelay) || 0) - stood}ms`;
        }
        card.classList.remove('marks-still');
    }
}

/** The badge of a person in other trees fades in with a card that is seen coming (in place at once when motion is reduced). */
function enterBadge(card: HTMLElement): void {
    const badge = card.querySelector<HTMLElement>('.cross-tree-badge');
    if (!badge || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    badge.animate?.(
        [{ opacity: 0, transform: 'scale(0.8)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 300, easing: 'ease' });
}

/** A card's content for telling whether a live load changed it (its place and running animations' phase left out). */
function cardSignature(card: HTMLElement): string {
    const left = card.style.left, top = card.style.top;
    card.style.left = '';
    card.style.top = '';
    const shell = (card.cloneNode(false) as HTMLElement).outerHTML;
    card.style.left = left;
    card.style.top = top;
    return imageBySha(shell, card.innerHTML).replace(/animation-delay:[^;"]*/g, '');
}

/**
 * A card's shell and content with its portrait told by the image's hash
 * where the portrait is one a load brings (data-img-sha): the image that
 * came is no change of the research's (spec 116, I7).
 */
export function imageBySha(shell: string, inner: string): string {
    if (!inner.includes('data-img-sha="')) return shell + inner;
    // The state of the portrait on its way (spec 116 §1.3, §2: the avatar's
    // state and phase, the tooltip's column and row, the aria-label's end)
    // is no change either, drawn anew or set in place (updateCardImages).
    return withImgAria(shell.replace(/(class="[^"]*?) has-photo\b/, '$1'), null)
        + inner.replace(/<div class="card-avatar"[^>]*?\sdata-img-sha="([^"]*)"[^>]*>[\s\S]*?<\/div>/g, '<div class="card-avatar" data-img-sha="$1"></div>')
            .replace(/<div class="card-tooltip(?: has-photo)?"( data-img-sha="[^"]*")>(?:<img class="tt-photo"[^>]*>|<span class="tt-photo"[^>]*><span class="avatar-initials">[^<]*<\/span><\/span>)?/g, '<div class="card-tooltip"$1>')
            .replace(/<div class="tt-line tt-img-state[^"]*">[\s\S]*?<\/div>/g, '');
}

/** How often a view drawn its own way is drawn again while images come (ms). */
const IMAGE_VIEW_REDRAW_MS = 600;
/**
 * A Timeline of more rows draws only those in view and TIMELINE_WINDOW_MARGIN
 * rows on each side (spec 098 §11a: the Whole tree of a 5 000-person tree);
 * a scroll that brings rows within TIMELINE_WINDOW_SLACK of the drawn ones'
 * edge into view draws them anew.
 */
const TIMELINE_WINDOW_MIN_ROWS = 150;
const TIMELINE_WINDOW_MARGIN = 20;
const TIMELINE_WINDOW_SLACK = 5;
/** A zoom or pan gesture settles this long after its last step: then the labels are drawn (spec 128 §7). */
const TIMELINE_SETTLE_MS = 120;
/** How often a pan or a zoom orders the queue of images anew (ms). */
const IMAGE_PRIORITY_MS = 250;
/** The cards this far around the view (px) get their portraits' state too (updateCardImages), as the hydrator reads ahead. */
const CARD_IMAGES_MARGIN_PX = 300;
/** The card tooltip's photo (index.html .card-tooltip .tt-photo, px). */
const TOOLTIP_PHOTO_PX = 56;

/**
 * The cards (world rectangles) that stand in the view of `view` (the
 * container's size, px) under the pan and zoom `t`, nearest the view's
 * middle first (spec 116 K1.6: the images on screen come first).
 */
export function cardsOnScreen<T extends string>(cards: ReadonlyArray<{ id: T; x: number; y: number; w: number; h: number }>,
    t: { scale: number; tx: number; ty: number }, view: { width: number; height: number }): T[] {
    if (view.width <= 0 || view.height <= 0 || t.scale <= 0) return [];
    const cx = view.width / 2, cy = view.height / 2;
    const out: Array<{ id: T; d: number }> = [];
    for (const c of cards) {
        const left = c.x * t.scale + t.tx, top = c.y * t.scale + t.ty;
        const right = left + c.w * t.scale, bottom = top + c.h * t.scale;
        if (right < 0 || bottom < 0 || left > view.width || top > view.height) continue;
        const dx = (left + right) / 2 - cx, dy = (top + bottom) / 2 - cy;
        out.push({ id: c.id, d: dx * dx + dy * dy });
    }
    return out.sort((a, b) => a.d - b.d).map(o => o.id);
}

/**
 * Whether the cards of `persons` take the view's photo size (spec 096 D3):
 * someone has an avatar — a photo, the initials (spec 103 K2.1), a portrait
 * still on its way alike (spec 116 §1.3: the cards do not grow when it
 * comes); the Compact card never has one, nor any card with no photo on the
 * card (`shown` false, Settings → Photo on the card, spec 176 K2.1).
 */
export function viewHasAvatar(persons: Iterable<Pick<Person, 'isPlaceholder'> | null | undefined>, density: string,
    shown = true): boolean {
    if (density === 'compact' || !shown) return false;
    for (const person of persons) if (person && !person.isPlaceholder) return true;
    return false;
}

/** A placeholder's portrait: none, nothing on its way. */
const NO_CARD_IMAGE: CardImageView = cardImageView('none', false);

/** The texts of a card's rows, for marking the ones a live load changed (.live-field). */
function cardRows(card: HTMLElement): Array<[HTMLElement, string]> {
    const rows: Array<[HTMLElement, string]> = [];
    const name = card.querySelector<HTMLElement>('.name-text');
    if (name) rows.push([name.closest<HTMLElement>('.name') ?? name, `${name.dataset.given ?? ''} ${name.dataset.surname ?? ''}`]);
    const birth = card.querySelector<HTMLElement>('.card-birth');
    if (birth) rows.push([birth, birth.dataset.birth ?? birth.textContent ?? '']);
    const meta = card.querySelector<HTMLElement>('.birth-date');
    if (meta) rows.push([meta, meta.dataset.full ?? meta.querySelector('.meta-text')?.textContent ?? meta.textContent ?? '']);
    const years = card.querySelector<HTMLElement>('.card-years');
    if (years) rows.push([years, years.textContent ?? '']);
    card.querySelectorAll<HTMLElement>('.card-lines > *').forEach((row, i) => rows.push([row, `${i}:${row.textContent ?? ''}`]));
    return rows;
}

/** Mark the rows of `fresh` whose text differs from the same row of `old` (by kind and order). */
function markChangedRows(old: HTMLElement, fresh: HTMLElement): void {
    const kindOf = (el: HTMLElement) => el.className.split(' ')[0];
    const before = new Map<string, string>();
    const seen = new Map<string, number>();
    for (const [el, text] of cardRows(old)) {
        const k = kindOf(el);
        const n = seen.get(k) ?? 0;
        seen.set(k, n + 1);
        before.set(`${k}#${n}`, text);
    }
    seen.clear();
    for (const [el, text] of cardRows(fresh)) {
        const k = kindOf(el);
        const n = seen.get(k) ?? 0;
        seen.set(k, n + 1);
        const was = before.get(`${k}#${n}`);
        if (was !== undefined && was !== text) el.classList.add('live-field');
        if (was === undefined && text.trim()) el.classList.add('live-field');
    }
}

/** A bubble's own height, not the one its max-height cuts it to. */
function bubbleOwnHeight(bubble: HTMLElement): number {
    const was = bubble.style.maxHeight;
    bubble.style.maxHeight = 'none';
    const h = bubble.getBoundingClientRect().height;
    bubble.style.maxHeight = was;
    return h;
}

/**
 * A line a bubble opened by touch always keeps (round 5 §38): its header,
 * the names it lists with their groups' lines, "and n more" and its last
 * line, what a click does. The others (a note, rows of those drawn
 * elsewhere, "◎ Focus on …") a low window leaves out (placeTouchBubble).
 */
function isEssentialBubbleRow(el: HTMLElement): boolean {
    return el.matches('.badge-tooltip-header, [data-name-group], [data-group-head], .badge-tooltip-more, .bubble-menu-more, .badge-tooltip-action');
}

/** Whether two layouts give each of `ids` the same card box (no new layout needed). */
function sameCardSizes(a: LayoutConfig, b: LayoutConfig, ids: Iterable<PersonId>): boolean {
    if (a.cardWidth !== b.cardWidth || a.cardHeight !== b.cardHeight) return false;
    if (!a.personHeights !== !b.personHeights) return false;
    if (!b.personHeights) return true;
    for (const id of ids) if (personCardHeight(a, id) !== personCardHeight(b, id)) return false;
    return true;
}


/** A fan setting from localStorage, or the default when missing or invalid. */
function readFanSetting<T>(key: string, parse: (v: string) => T | null, fallback: T): T {
    try {
        const v = localStorage.getItem(key);
        return v == null ? fallback : parse(v) ?? fallback;
    } catch { return fallback; }
}

/** localStorage or sessionStorage, or null where the browser blocks it. */
function webStore(kind: 'local' | 'session'): FanLookStore | null {
    try { return kind === 'local' ? localStorage : sessionStorage; } catch { return null; }
}

/** A fan setting kept on the device; a satellite window keeps its own in its memory only (spec 079 §0). */
function writeFanSetting(key: string, value: string): void {
    if (DataManager.isWindowCopy()) return;
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

class TreeRendererClass {
    private config = DEFAULT_LAYOUT_CONFIG;
    /**
     * The custom card's width, date column and height for the current view
     * (null in other densities); with the height "by content" each drawn
     * person's own card height too (the layout's personHeights).
     */
    private customMetrics: CustomCardViewMetrics | null = null;
    /**
     * The Normal cards of the drawn view whose name takes more than two rows
     * and their height (src/card-width.ts normalCardHeights, T40; null: none,
     * every card 64px). The next render starts from them (usually the same).
     */
    private normalHeights: Map<PersonId, number> | null = null;
    /**
     * Whether someone drawn in the view has an avatar (not a placeholder):
     * the medium and large photo sizes apply only then (spec 096 D3; since
     * spec 103 K2.1 the initials of a card without a photo take the photo's
     * size too). The next render starts from it (usually the same).
     */
    private viewHasAvatar = false;
    /** viewHasAvatar of the drawing on the screen. */
    private drawnHasAvatar = false;
    /** The custom card's lines per drawn person, computed once per render. */
    private customLines = new Map<PersonId, CardLine[]>();
    /** The custom card lines' rows (src/card-width.ts customCardRows): what wraps, what is cut. */
    private customRows = new Map<CardLine, CardLineRows>();
    /** The details wrap into rows (not the one-row card): the cards draw the computed rows. */
    private customWrapped = false;
    /** The custom card's line style (marks or labels) the view was measured in. */
    private customStyle: CardLineStyle = 'marks';
    /** The custom card's header per drawn person: the name's rows, the years under it. */
    private customHeads = new Map<PersonId, CardHead>();
    /**
     * The cards measured with room for pills on their bottom edge (a card of
     * details as tall as its content grows by CARD_EDGE_PILL_ROOM, a view of
     * one height makes that room below its text, so the pills cover no text);
     * the image export draws no pills and leaves it out.
     */
    private edgeRoomIds = new Set<PersonId>();
    /**
     * How much taller the view's one card height was made for the pills on
     * bottom edges (the outputs leave it out; 0 with the height by content).
     */
    private viewEdgeRoom = 0;
    /** The cards whose last line was wrapped clear of the status mark alone (CARD_STATUS_MARK_ROOM). */
    private statusRoomIds = new Set<PersonId>();
    /** The other trees the last cards were matched against (the ⇄ pill); the next measure reads them. */
    private lastCrossTrees: Map<TreeId, { name: string; data: StromData }> | null = null;
    /** The last render was the one more render asked for by pills measured otherwise (never twice in a row). */
    private edgeRoomRetried = false;
    /** The render that asks for that one more render once it is done. */
    private edgeRoomRerenderSeq = -1;
    private positions = new Map<PersonId, Position>();

    /** Generation bands for the sticky label overlay (rebuilt each render). */
    private generationBands: GenerationBand[] = [];
    /** The layout's generation bands (LayoutResult.bands): each as tall as its tallest card. */
    private layoutBands: LayoutBand[] = [];
    /** The gaps the dense spacing grew for their bus lanes (LayoutResult.gapExtra). */
    private layoutGapExtra: ReadonlyMap<number, number> | null = null;

    // Connections for line rendering from layout engine
    private connections: Connection[] = [];
    /** The lines the layout left out (LayoutResult.omittedEdges) and their other ends, per card. */
    private omittedEdges: OmittedEdge[] = [];
    private lineLinks = new Map<PersonId, LineLinks>();
    /**
     * Links "linked in the view only" the current render laid out (null:
     * none — another view, the feature not available, the main switch off).
     */
    private viewLayer: LayoutViewLayer | null = null;
    /** The live bridge the tree follows, for whether the view links are available (null: from the data alone). */
    private viewLinksBridge: (() => { features: readonly string[] | null } | null) | null = null;
    /**
     * The current render's layout without the view links (outputs, the people
     * of the view), per spacing (the image export may take the other one),
     * made when first asked.
     */
    private outputLayoutCache = new Map<TreeSpacing, { seq: number; output: OutputLayout }>();
    /** The browser prints the tree: laid out without the view links until it is done (setPrinting). */
    private printing = false;
    /** The focus depth before the print, given back after it. */
    private printDepth: { up: number; down: number } | null = null;
    /** The research edge above each drawn person that has one (per render). */
    private edgeViews = new Map<PersonId, EdgeView>();
    /** The lines that exist only in the view, per link, gathered while the lines are drawn (drawn hollow after them). */
    private virtualSegments = new Map<ViewLink | null, LineSegment[]>();
    /** Where each link's label goes when not on its line's segments (a `partners` link: under the couple). */
    private viewLabelSpots = new Map<ViewLink, { x: number; y: number }>();

    // Spouse lines from layout engine (only adjacent partners)
    private spouseLines: SpouseLine[] = [];

    // Focus mode state
    private focusPersonId: PersonId | null = null;

    /**
     * The view's back/forward history (browser style), per tree: a new
     * focus, children shown or hidden, a jump to a card elsewhere
     * (src/view-history.ts).
     */
    private history: ViewHistory = emptyViewHistory();
    private suppressHistoryPush = false;
    /** Bumped by every new step: a jump that moves the view late (a glide) adds its step only when none came between. */
    private historySeq = 0;
    /** The children a focus from the history shows again (setFocus applies them with the new focus). */
    private pendingShown: readonly ShownChildrenSnapshot[] | null = null;
    /** After a step back or forward over a new focus (centred on it): the pan and zoom that focus left, while the view stays. */
    private viewStandIn: ViewStandIn | null = null;
    /** Search highlight: hits get 'search-hit', everyone else 'search-dim'. */
    private highlightIds: Set<PersonId> | null = null;
    /** The person selected in another window (spec 079 §2): their card's ring, the focus unchanged. */
    private windowSelectedId: PersonId | null = null;
    /** What a live load tells the rest of the app (setLiveHooks). */
    private liveHooks: LiveRenderHooks = {};
    /** Each card's content as drawn (cardSignature): a live load keeps a card whose content is the same. */
    private cardSigs = new WeakMap<HTMLElement, string>();
    /** The edge notches of the last live load (a new person out of view), their timer. */
    private liveEdgeTimer: ReturnType<typeof setTimeout> | null = null;
    /** "Show in tree" from the tree overview: these people stand out, the rest dims. Not kept over a reload. */
    private evidenceIds: Set<PersonId> | null = null;
    /** Shown faintly beside the highlighted people (a lineage's married-in spouses): neither framed nor dimmed. */
    private evidenceFaintIds: Set<PersonId> | null = null;
    /** The Evidence mode: every card framed by its level (null: off). */
    private evidenceLevelMap: Map<PersonId, EvidenceLevel> | null = null;
    private focusDepthUp: number = 3;
    private focusDepthDown: number = 3;

    // Debug overlay for visual verification of anchor points
    private debugOverlay: boolean = false;

    // Debug mode options (from URL params)
    private debugOptions: DebugOptions | null = null;
    private currentDebugSnapshot: DebugSnapshot | null = null;

    // Expanded display mode: persons whose all partnerships are shown inline
    private showAllPartnerships = true;

    /**
     * Display view mode. 'family' is the default focus-centric view (ancestors +
     * descendants + relatives). 'descendants' shows only the focus person's
     * descendants and their partners (a classic descendants chart). 'timeline'
     * shows the same selection as a set of life-bars on a year axis (no layout
     * pipeline). 'fan' is the classic semicircular ancestor chart (own SVG,
     * no layout pipeline). 'map' plots the places of the same people (own
     * container, needs the internet for tiles). Persisted per tree in
     * localStorage.
     */
    private viewMode: ViewMode = 'family';
    /** "Hide others" of the window's selection (spec 098 §8, setPersonFilter): the people laid out, null: everyone. */
    private personFilter: ReadonlySet<PersonId> | null = null;
    /** The filter applies to the Fan too (a selection of ancestors, spec 098 §11b): the others' sectors empty outlines. */
    private personFilterFan = false;
    /** The paths that join the filter's selection to the focus (K1.13 §1.2, PipelineInput.filterReach); null: none. */
    private personFilterReach: SelectionReach | null = null;
    /** A satellite window's one view (setWindowView), else null. */
    private windowView: ViewMode | null = null;

    /**
     * Descendants view: show partners' whole families (their other unions and
     * step-children, de-emphasized)? null = not yet resolved; the first use
     * takes the default from settings. The badge toggle flips it ad hoc.
     */
    private descendantsFullFamilies: boolean | null = null;

    /** Blood descendants of the focus (incl. focus) — filled in descendants view. */
    private bloodDescendantIds: Set<PersonId> | null = null;
    /**
     * Persons whose children the family view shows in place (the card's
     * children tab, PipelineInput.expandChildrenOf), in the order shown.
     * A view of its own: cleared with a new focus, view mode or tree.
     */
    private childrenShownIds: PersonId[] = [];
    /** Per shown person: their children the view drew before the click (the tab never names them). */
    private childrenVisibleBefore = new Map<PersonId, ReadonlySet<PersonId>>();
    /**
     * Persons whose children a click drew none of: the tab and the menu row
     * are not offered again in this view (a safety net; the layout draws the
     * children it is asked for, childrenShownFull.test.ts).
     */
    private childrenUnshowable = new Set<PersonId>();
    /** Per shown person: the cards their click brought into view (closing them closes the expansions among those). */
    private childrenBroughtIn = new Map<PersonId, ReadonlySet<PersonId>>();
    /**
     * Siblings shown in place (the card's siblings tab, §1): the person whose
     * tab was clicked → the parents whose children that click showed (one
     * step: they are in childrenShownIds and close together). Only for the
     * tab's look and the step; the layout knows the parents alone.
     */
    private siblingsShownFor = new Map<PersonId, PersonId[]>();
    /**
     * Children and siblings at once (src/bulk-family.ts): each person whose
     * children such a step showed → the step. The persons of one step make
     * one step of "Hide shown · n" and of the history; each still closes on
     * its own (its tab, a new step), leaving the rest of the step shown.
     */
    private bulkShownFor = new Map<PersonId, BulkStep>();
    /** The last step of children and siblings at once (BulkStep.seq). */
    private bulkSeq = 0;
    /** The plans of children and siblings at once worked out for the view as drawn (bulkFamilyPlan), by person and generations. */
    private bulkPlanCache: { positions: ReadonlyMap<PersonId, Position>; request: LayoutRequest | null; shown: readonly PersonId[];
        plans: Map<string, { family: BulkFamily; parents: PersonId[]; newIds: PersonId[] }> } | null = null;
    /** The request of the screen's last layout (computeTreeLayout): a step's count lays out the same view with it. */
    private screenLayoutRequest: LayoutRequest | null = null;
    /**
     * Parents shown in place beyond the depth (§4, the "▸ parents" of an
     * ancestor at the edge of the depth, PipelineInput.extraDepthFor): the
     * persons whose parents the view shows one generation above the depth,
     * in the order shown. Cleared with the children shown.
     */
    private parentsShownIds: PersonId[] = [];
    /** Per person of parentsShownIds: the cards the click brought into view (closing them closes the expansions among those). */
    private parentsBroughtIn = new Map<PersonId, ReadonlySet<PersonId>>();
    /**
     * The persons of parentsShownIds whose parents came with their siblings
     * (the "▸ siblings" of an edge ancestor: one step with siblingsShownFor,
     * closed with it; no "▾ parents" tab of its own).
     */
    private parentsWithSiblings = new Set<PersonId>();
    /** Persons whose click drew none of their parents: the tab is not offered again in this view (a safety net, parentsShownFull.test.ts). */
    private parentsUnshowable = new Set<PersonId>();
    /** Per person of parentsShownIds whose click zoomed the view out (§5): the scale before and the scale it left. */
    private parentsZoom = new Map<PersonId, { before: number; after: number }>();
    /** Where the card of each person of parentsShownIds stood on the screen before its click (hide all brings it back there). */
    private parentsAnchorScreen = new Map<PersonId, { x: number; y: number }>();
    /**
     * Other partners shown in place (§5, the "▸ ∞" pill,
     * PipelineInput.showPartnersOf): the persons whose partners of unions
     * without children the view shows as further marriages beside them, in
     * the order shown. Cleared with the children shown.
     */
    private partnersShownIds: PersonId[] = [];
    /** Per person of partnersShownIds: the cards the click brought into view (closing them closes the expansions among those). */
    private partnersBroughtIn = new Map<PersonId, ReadonlySet<PersonId>>();
    /** Persons whose click drew none of their partners: the pill is not offered again in this view (a safety net, partnersShownFull.test.ts). */
    private partnersUnshowable = new Set<PersonId>();
    /** Per person of partnersShownIds whose click zoomed the view out (§5 of round 1): the scale before and the scale it left. */
    private partnersZoom = new Map<PersonId, { before: number; after: number }>();
    /** Where the card of each person of partnersShownIds stood on the screen before its click. */
    private partnersAnchorScreen = new Map<PersonId, { x: number; y: number }>();
    /**
     * Per person of partnersShownIds whose "▸ ∞" offered a marriage with
     * children (a child shown in place in the standard display, round 5 §36,
     * partnerOffers): the unions it showed (PipelineInput.showPartnerUnions;
     * those with children come with the children and take the place of the
     * partner the child stood with). The others go by showPartnersOf.
     */
    private partnersShownUnions = new Map<PersonId, PartnershipId[]>();
    /**
     * Per person of partnersShownUnions: the marriages the first click of
     * its "▸ ∞" offered (round 6 §42). A click on one name shows that one;
     * while any of the rest stands out of view the pill offers them
     * ("▸ ∞ n", partnersRemaining) and a click on it or on a name adds them
     * to the same expansion, as a step of its own.
     */
    private partnersOffered = new Map<PersonId, PartnershipId[]>();
    /** Marriages a click on their name drew none of (the safety net): not offered again in this view. */
    private partnerUnionsUnshowable = new Set<PartnershipId>();
    /**
     * While a click that shows relatives in place renders before it knows
     * which cards it brought (showChildrenOf, showParentsOf, showPartnersOf):
     * the cards in view before the click. The cards new against them carry
     * the hatch from that first render on (shownHereIds).
     */
    private shownStepBefore: ReadonlyMap<PersonId, unknown> | null = null;
    /** The drawn persons whose parents the "▸ parents" shows in place: out of view only because of the depth (LayoutResult.ancestorDepthEdge) or left out by a pedigree collapse (parentsNotBuilt), per screen layout. */
    private depthEdge: ReadonlySet<PersonId> = new Set();
    /** The drawn persons whose parents are selected but got no place (LayoutResult.parentsNotBuilt): their "▸ parents" offers the focus too. */
    private parentsNotBuilt: ReadonlySet<PersonId> = new Set();
    /**
     * While any children are shown: how far each card has moved on the screen
     * since the first expansion, in world units (a click keeps its own card
     * in place, others may shift). "Hide all shown children" puts the first
     * expansion's card back where it stood, so the view returns as it was.
     */
    private childrenShownDrift = new Map<PersonId, { x: number; y: number }>();
    /**
     * The ancestors folded away while children are shown (§2, from
     * planShownChildrenFolding, per screen layout): each person whose
     * ancestors are folded → the shown person whose children folded them,
     * and the reverse lists. Empty without children shown.
     */
    private foldedFor = new Map<PersonId, PersonId>();
    private foldedAncestorsOf = new Map<PersonId, PersonId[]>();
    /** Per shown person whose click zoomed the view out (§5): the scale before and the scale it left. */
    private childrenZoom = new Map<PersonId, { before: number; after: number }>();
    /** Where each shown person's card centre stood on the screen (container px) before its click: hide all brings it back there with the scale (§5). */
    private childrenAnchorScreen = new Map<PersonId, { x: number; y: number }>();
    /** The running transition of children shown or hidden (§1): finish() ends it at once. */
    private childrenTransition: { finish: () => void } | null = null;
    /** The children hanging on a drawn parent line (drops of the drawn connections), per drawn view. */
    private dropIdsCache: { connections: unknown; ids: Set<PersonId> } | null = null;
    /** Incremented per render; stale async renders bail out (see renderInternal). */
    private renderSeq = 0;
    /** Something was drawn since the page opened (the first drawing is cut into tasks). */
    private drawnOnce = false;
    /** Signature of the last places datalist, to skip rebuilding it unchanged. */
    private placesDatalistSig: string | null = null;
    private placesDatalistQueued = false;
    private placesDatalistOf: { data: StromData; revision: number; lang: string; count: number } | null = null;

    /** Fan chart: how many ancestor rings to draw (persisted on the device): a number from 3, or 'all' — as many as the person in the centre has. */
    private fanGenerations = readFanSetting<number | 'all'>(FAN_STORAGE_KEYS.generations, v => {
        if (v === 'all') return 'all';
        const n = parseInt(v, 10);
        return Number.isFinite(n) ? Math.max(FAN_MIN_GENERATIONS, Math.min(FAN_MAX_GENERATIONS, n)) : null;
    }, FAN_DEFAULT_GENERATIONS);
    /** Fan chart: descendant depth of the two-way shape (1–5). */
    private fanDescGenerations = readFanSetting(FAN_STORAGE_KEYS.descGenerations, v => {
        const n = parseInt(v, 10);
        return Number.isFinite(n) ? Math.max(FAN_MIN_DESC_GENERATIONS, Math.min(FAN_MAX_DESC_GENERATIONS, n)) : null;
    }, FAN_DEFAULT_DESC_GENERATIONS);
    /** Fan chart: half circle, full circle or two-way. */
    private fanShape: FanShape = readFanSetting(FAN_STORAGE_KEYS.shape,
        v => (FAN_SHAPES as readonly string[]).includes(v) ? v as FanShape : null, 'half');
    /** Fan chart: colour by sex, by grandparent lines or by family lines. */
    private fanColorMode: FanColorMode = readFanSetting(FAN_STORAGE_KEYS.color,
        v => (FAN_COLOR_MODES as readonly string[]).includes(v) ? v as FanColorMode : null, 'gender');
    /**
     * Fan chart: the look (spec 118 §10): the default on the device (Settings),
     * the current one in the session (the Appearance panel). A satellite window
     * keeps its current look in its memory; only "Save as default" writes there.
     */
    private fanLookState = new FanLookState({
        local: () => webStore('local'),
        session: () => DataManager.isWindowCopy() ? null : webStore('session'),
    });

    /**
     * Set debug options for pipeline visualization.
     */
    setDebugOptions(options: DebugOptions): void {
        this.debugOptions = options;
    }

    render(): void {
        // render() stays sync externally - the async part (cross-tree matching) is handled internally
        void this.renderAfterLive();
    }

    /** Draw; a live load that did not draw yet ends with this drawing, so the focus it keeps in its place stays there. */
    private renderAfterLive(): Promise<void> {
        const focus = this.liveWaiting ? this.focusPersonId : null;
        const drawn = this.renderInternal();
        if (!focus) return drawn;
        const seq = this.renderSeq, before = new Map(this.positions);
        return drawn.then(() => { if (seq === this.renderSeq) this.keepCardInPlace(focus, before, false); });
    }

    /** A live load's drawing started and nothing was drawn since: the tree shown is the one before the load. */
    private liveWaiting = false;

    /**
     * Async render that resolves when rendering is complete: the view stands
     * with its cards, also when a newer drawing took this one's place meanwhile.
     */
    renderAsync(): Promise<void> {
        return this.renderToEnd(() => this.renderAfterLive());
    }

    /** The drawing started last, and the wait for it that every caller shares. */
    private newestDraw: Promise<void> = Promise.resolve();
    private drawnToEnd: Promise<void> | null = null;

    /**
     * Draw, and resolve only once the newest drawing stands. A drawing that a
     * newer one replaces ends before it drew anything; a caller that centred
     * then found no card, and the newer one (a plain render()) centres nothing:
     * the view stayed on an empty place. One wait for all, so the callers go
     * on in the order they asked and the last one has the last word.
     */
    private renderToEnd(draw: () => Promise<void> = () => this.renderInternal()): Promise<void> {
        // A drawing that failed is told by the wait below; its own promise has nobody else to hear it.
        draw().catch(() => undefined);
        return this.drawnToEnd ??= (async () => {
            try {
                for (let last: Promise<void> | null = null; last !== this.newestDraw;) {
                    last = this.newestDraw;
                    try {
                        await last;
                    } catch (err) {
                        if (last === this.newestDraw) throw err;
                    }
                }
            } finally {
                this.drawnToEnd = null;
            }
        })();
    }

    /**
     * A live load of the research's tree (spec 055): the tree just loaded
     * replaces the one shown without an empty frame — the cards are matched
     * by person id (one whose content did not change keeps its element, its
     * photo and fitted name), and the change plays as a short scene
     * (src/live-scene.ts): cards move, new people grow out of their line with
     * the light along it, changed cards get a ring. Other views (timeline,
     * fan, map) draw as usual. `previous`: the data shown before the load.
     */
    renderLive(previous: StromData | null): Promise<void> {
        if (!previous || STANDALONE_VIEWS.includes(this.viewMode)) return this.renderInternal();
        return this.renderInternal({ previous, quiet: false });
    }

    /** Hooks of a live load (colours of the sessions, the trail, the following's jump targets). */
    setLiveHooks(hooks: LiveRenderHooks): void {
        this.liveHooks = hooks;
    }

    /** The Table view in its own container; the other views' containers and the canvas hidden. */
    private showTableView(canvas: HTMLElement): void {
        this.fanView?.deactivate();
        document.body.dataset.viewMode = 'table';
        for (const id of ['timeline-container', 'fan-container', 'map-container']) {
            const other = document.getElementById(id);
            if (other) other.style.display = 'none';
        }
        canvas.querySelectorAll('.person-card').forEach(c => c.remove());
        canvas.style.display = 'none';
        const el = document.getElementById('table-container');
        if (el) {
            el.style.display = 'flex';
            getUI().renderTableView?.(el);
        }
        this.updateFocusUI();
        getUI().updateViewModeUI?.();
        // A followed research's card stands below the table's bar (fitted again whenever the bar's height changes).
        getUI().placeLivePanel?.();
        getUI().updateMinimap?.();
        getUI().updateGenLabels?.();
        getUI().updateViewLinksIndicator?.();
    }

    /**
     * What a view leaves behind when another one is drawn: the Fan's way back
     * (§5.2), the Timeline's history popover (spec 121 §2), its zoom column and
     * the wheel's hint (the zoom itself stays, spec 128 §7) and the person's
     * detail on the axis (spec 128 §1: the panel, the larger detail, the
     * phone's sheet). Called before any early return, the Table view's too:
     * back on the Timeline the detail does not open again.
     */
    private leaveOtherViews(): void {
        if (this.viewMode !== 'fan') this.fanView?.deactivate();
        // A town's houses on the map (spec 145 T13) end with the map.
        if (this.viewMode !== 'map') getUI().endMapTownView?.(false);
        if (this.viewMode === 'timeline') return;
        getUI().closeTimelinePopover?.();
        this.timelineCursor = null;
        getUI().resetTimelineZoomVisit?.();
        getUI().syncTimelineZoom?.();
        if (this.timelineDetail) {
            this.timelineDetail = null;
            getUI().syncTimelineDetail?.();
        }
    }

    /**
     * One drawing. Its promise may resolve with nothing drawn, when a newer
     * one started meanwhile: what moves the view to a card uses renderToEnd().
     */
    private renderInternal(liveLoad: { previous: StromData; quiet: boolean } | null = null): Promise<void> {
        if (liveLoad) this.liveWaiting = true;
        return this.newestDraw = this.drawOnce(liveLoad);
    }

    private async drawOnce(liveLoad: { previous: StromData; quiet: boolean } | null): Promise<void> {
        // Sequence token: a newer render started while this one awaited must
        // win, or both append their cards to the same canvas (duplicates).
        const seq = ++this.renderSeq;
        // The highlights drawn now (spec 189): a change of the lists alone draws again (alertMarksChanged).
        noteAlertsDrawn(DataManager.getData());
        const canvas = document.getElementById('tree-canvas');
        const svg = document.getElementById('tree-lines') as SVGSVGElement | null;
        const empty = document.getElementById('empty-state');

        if (!canvas || !svg) return;

        if (!liveLoad) {
            // A transition of children shown in place ends with any new drawing
            this.finishChildrenTransition();
            // The cards go: an open bubble (in the top layer) with them
            closeOpenBubble();
            // A re-render invalidates the anchor of the cross-tree chooser (its
            // badge card is about to be removed) — close it first.
            getUI().hideCrossTreeChooser?.();
        }

        // The other trees the cards are matched against (IndexedDB) are read
        // BEFORE anything is taken off: from here on the drawing runs in one
        // go, so no frame ever shows the canvas empty (spec 055).
        const allTrees = STANDALONE_VIEWS.includes(this.viewMode) ? null : await this.getAllTreesForCrossTreeMatching();
        if (seq !== this.renderSeq) return;
        // A drawing in parts that still runs: a live load matches every card, any other drawing starts anew.
        if (liveLoad) ensureAllCards();

        // The first drawing of a page (nothing drawn yet, so nothing to keep on
        // the screen): in tasks of its own, the page answers between them.
        // Later ones run in one go, no frame shows the canvas empty.
        // A small tree is not cut; a hidden page, whose timers wait, neither.
        const firstDraw = !liveLoad && !this.printing && !this.drawnOnce && !document.hidden
            && DataManager.getAllPersons().length >= FIRST_DRAW_IN_TASKS;
        // Between two pieces of the first drawing; true: a newer one started meanwhile.
        const replaced = async (): Promise<boolean> => {
            if (firstDraw) await yieldToPage();
            return seq !== this.renderSeq;
        };
        if (firstDraw) {
            if (await replaced()) return;
            // The cards with a highlighting list read it: worked out on its own (kept for this state of the data).
            // Without one they do not wait for it, it is made ready for the lists once they stand (below).
            this.cardAlertMarks();
            if (await replaced()) return;
        }

        // A later drawing of a tree of thousands: what its cards read is worked out before, in parts; the drawn tree stays.
        else if (!this.printing && !document.hidden && DataManager.getAllPersons().length >= READ_AHEAD_FROM) {
            for (let i = 0; i < 3 && !await DataManager.lineageIndexAhead(); i++) if (seq !== this.renderSeq) return;
            if (seq !== this.renderSeq) return;
            this.computePresumedDeceased();
            await yieldToPage();
            if (seq !== this.renderSeq) return;
        }

        // A large tree's layout takes its time: the drawn tree stays until it is there.
        // (A smaller one is drawn in the same go, without even a promise in between.)
        const working = this.layoutAhead(seq);
        const ahead = working && await working;
        if (ahead === null || seq !== this.renderSeq) return;

        // A live load: the tree as it stands now, for matching the cards and the scene.
        let live: LiveRender | null = null;
        if (liveLoad) {
            this.finishChildrenTransition();
            const cards = new Map<PersonId, HTMLElement>();
            canvas.querySelectorAll<HTMLElement>(':scope > .person-card[data-id]').forEach(c => cards.set(c.dataset.id as PersonId, c));
            if (cards.size > 0 && !STANDALONE_VIEWS.includes(this.viewMode)) {
                live = {
                    previous: liveLoad.previous, quiet: liveLoad.quiet,
                    positions: new Map(this.positions), connections: this.connections, spouseLines: this.spouseLines,
                    lines: svg.cloneNode(true) as SVGSVGElement, linesHtml: svg.innerHTML, origin: canvasOrigin(),
                    cards, allCards: new Map(cards), kept: new Set(), redrawn: new Set(), fresh: [], last: null,
                };
            } else {
                closeOpenBubble();
                getUI().hideCrossTreeChooser?.();
            }
        }

        // Clear previous render (a live load keeps the cards: matched below)
        this.liveWaiting = false;
        cancelCardDrawing();
        setCardPlaces(null);
        this.pageCards = null;
        this.viewCards = null;
        if (!live) this.lineWindow = null;
        if (!live) canvas.querySelectorAll('.person-card').forEach(c => c.remove());
        svg.innerHTML = '';
        this.positions.clear();
        this.cardIndexCache = null;
        this.connections = [];
        this.omittedEdges = [];
        this.lineLinks = new Map();
        this.generationBands = [];
        this.layoutBands = [];
        this.layoutGapExtra = null;
        this.viewLayer = null;
        this.outputLayoutCache.clear();

        const persons = DataManager.getAllPersons();
        // Before any view returns early (the Table view, an empty tree): what the views left behind goes.
        this.leaveOtherViews();
        // The first render knows whether the tree is empty: the welcome may show now.
        document.documentElement.classList.remove('app-booting');
        if (persons.length === 0) {
            if (live) canvas.querySelectorAll('.person-card').forEach(c => c.remove());
            this.focusPersonId = null;
            // The Table view keeps its bar and says in place of the grid that it is empty (spec 073 §13a).
            if (this.viewMode === 'table') {
                if (empty) empty.style.display = 'none';
                this.showTableView(canvas);
                return;
            }
            if (empty) empty.style.display = 'block';
            const table = document.getElementById('table-container');
            if (table) table.style.display = 'none';
            this.updateFocusUI();
            getUI().updateViewLinksIndicator?.();
            return;
        }
        if (empty) empty.style.display = 'none';

        // Ensure we have a valid focus person (exists in current tree)
        if (!this.focusPersonId || !DataManager.getPerson(this.focusPersonId)) {
            this.focusPersonId = this.findDefaultFocusPerson();
            if (!this.focusPersonId) return;
        }

        // The table lists the whole tree (spec 073 §1.6): it runs no layout and
        // leaves the diagram's selection of people as it is.
        if (this.viewMode === 'table') {
            this.showTableView(canvas);
            return;
        }

        // Compute layout using the new layout engine
        // Auto-expand for gen >= -1 persons is handled by the pipeline
        // Descendants view: no ancestors, no aunts/uncles/cousins — only the
        // focus person's descendants and their partners.
        const descendantsOnly = this.viewMode === 'descendants';
        const result = ahead ?? (firstDraw
            ? await this.inTasks(this.viewLayoutSteps(descendantsOnly, seq), replaced)
            : runToEnd(this.viewLayoutSteps(descendantsOnly, seq)));
        if (!result) return;

        if (firstDraw && await replaced()) return;

        this.drawnOnce = true;

        // The view's photo size changed since the cards on the screen were drawn
        const photoChanged = this.viewHasAvatar !== this.drawnHasAvatar;
        this.drawnHasAvatar = this.viewHasAvatar;

        // Apply layout result
        this.positions = result.positions;
        this.connections = result.connections;
        this.omittedEdges = result.omittedEdges ?? [];
        this.lineLinks = lineLinksOf(this.omittedEdges);
        this.spouseLines = result.spouseLines;
        this.layoutBands = result.bands ?? [];
        this.layoutGapExtra = result.gapExtra ?? null;
        this.viewLayer = result.viewLayer ?? null;
        this.depthEdge = new Set([...(result.ancestorDepthEdge ?? []), ...(result.parentsNotBuilt ?? [])]);
        this.parentsNotBuilt = new Set(result.parentsNotBuilt ?? []);
        if (!descendantsOnly) this.pruneParentsShown(result.extraDepthDrawn ?? []);
        this.addOtherFamilyLinks();

        // Timeline, fan and map show the same person selection drawn their own
        // way, in their own container (the pipeline above only served to pick
        // which persons are visible). Everything else uses the tree canvas.
        const standalone: Partial<Record<ViewMode, { id: string; display: string; draw: (el: HTMLElement) => void }>> = {
            timeline: { id: 'timeline-container', display: 'block', draw: el => this.renderTimeline(el) },
            fan: { id: 'fan-container', display: 'flex', draw: el => this.renderFan(el) },
            map: { id: 'map-container', display: 'block', draw: el => getUI().renderMapView?.(el) },
        };
        const active = standalone[this.viewMode];
        // Chrome that belongs to some views only (the evidence pill) reads it here.
        // A followed research's card stood below the Fan's, the Timeline's or the Table view's bar: back at the top it is placed again.
        const was = document.body.dataset.viewMode;
        const leftFan = ((was === 'fan' || was === 'timeline') && this.viewMode !== was) || was === 'table';
        document.body.dataset.viewMode = this.viewMode;
        for (const [mode, view] of Object.entries(standalone)) {
            const el = document.getElementById(view.id);
            if (el) el.style.display = mode === this.viewMode ? view.display : 'none';
        }
        const table = document.getElementById('table-container');
        if (table) table.style.display = 'none';
        if (active) {
            const el = document.getElementById(active.id);
            if (el) {
                if (live) canvas.querySelectorAll('.person-card').forEach(c => c.remove());
                canvas.style.display = 'none';
                active.draw(el);
                this.updateFocusUI();
                getUI().updateViewModeUI?.();
                if (leftFan) getUI().placeLivePanel?.();
                getUI().updateMinimap?.();  // hidden outside the tree canvas
                getUI().updateGenLabels?.();  // clears labels for standalone views
                getUI().updateViewLinksIndicator?.();  // none outside the Family and Descendants views
                // The selection's pill counts who is drawn now (K1.13 §1.1)
                getUI().selectionDrawnChanged?.();
                return;
            }
        }

        canvas.style.display = '';
        if (this.positions.size >= CARDS_FROM_LAYOUT) setCardPlaces(this.layoutPlaces());

        if (firstDraw) {
            // Measured and worked out on their own, renderCards then reads them: the cards' tabs,
            // the pills of the order of marriages, who counts as deceased.
            this.measureCardTabs(this.partnershipChildIds());
            measureUnionOrderPills([...unionOrderBadges(DataManager.getData(), { positions: this.positions, spouseLines: this.spouseLines },
                DataManager.getData(), this.focusPersonId).values()].flatMap(b => this.unionOrderPillForms(b)));
            applyUnionOrderGlyphLift();
            this.computePresumedDeceased();
            if (await replaced()) return;
            // How many people the switch "Children & siblings" would add (kept for these positions). A phone has no
            // switch: counted after the first cards there.
            if (!isPhoneBar() && this.focusPersonId) {
                this.bulkFamilyState(this.focusPersonId);
                if (await replaced()) return;
            }
        }
        const inBatches = this.renderCards(canvas, allTrees, live, firstDraw);
        // The first drawing of a large tree is centred next: its lines come with the view (linesFollowView).
        if (!firstDraw || !this.pageCards) this.redrawLines(canvas, svg);
        this.renderViewLinkIslands(canvas);
        this.applyCardTrail(canvas);
        // Fit long names once, after the cards are in the DOM and measurable.
        // Printing: now, the page is printed before the next frame. A live
        // load: the new cards now (the kept ones are fitted), before a frame
        // shows them unfitted.
        if (live) {
            // The view's photo size changed (a first photo came, the last went): every card's text column did.
            if (photoChanged) this.fitCardNames(canvas);
            else if (live.fresh.length > 0) this.fitCardNames(canvas, 0, live.fresh);
        } else if (inBatches) { /* each batch fits its own */ }
        else if (this.printing) this.fitCardNames(canvas);
        else requestAnimationFrame(() => this.fitCardNames(canvas));

        // Update focus UI (shows panel with focused person name, generation controls)
        const switchesLater = firstDraw && isPhoneBar();
        this.updateFocusUI(switchesLater);
        if (switchesLater) setTimeout(() => { if (seq === this.renderSeq) updateBulkFamilySwitches(); }, 0);
        // Keep the view-mode segment + descendants badge in sync.
        getUI().updateViewModeUI?.();
        // A followed research's card stood below the fan's toolbar, fitted to that room:
        // back at the top it is fitted again with this view's chrome in place, not when
        // the hidden toolbar reports a frame or two later.
        if (leftFan) getUI().placeLivePanel?.();
        // Refresh the overview minimap for the new layout.
        getUI().updateMinimap?.();
        // Rebuild the sticky generation-label overlay for the new layout (the
        // first drawing is centred next, which places the labels: not twice).
        getUI().updateGenLabels?.(firstDraw);
        // "Linked in the view only · n" over the view, the open list in step.
        getUI().updateViewLinksIndicator?.();
        // The selection's pill: "N of M in the tree" counts the cards drawn now (K1.13 §1.1)
        getUI().selectionDrawnChanged?.();
        if (firstDraw) this.readyLineageIndex();
        // Pills on a bottom edge came out otherwise than measured: once more at their size
        // (after a live load's scene, quietly: the same data, the cards kept).
        const again = this.edgeRoomRerenderSeq === seq && seq === this.renderSeq;
        if (live) this.playLive(canvas, svg, live, again ? () => {
            if (seq === this.renderSeq) void this.renderInternal({ previous: DataManager.getData(), quiet: true });
        } : null);
        else if (again) this.render();
    }

    /** The lists' highlights on the cards; the lineage index only when a list highlights someone there. */
    private cardAlertMarks(): ReturnType<typeof alertIndexOf> {
        const ctx: AlertCtx = { mode: DataManager.isBrowse() ? 'browse' : 'edit', where: 'card' };
        return alertIndexOf(DataManager.getData(), () => DataManager.getLineageIndex(), ctx);
    }

    /** The lineage index the lists open with, worked out in parts on the idle time after the first cards. */
    private readyLineageIndex(): void {
        const run = (): void => { void DataManager.lineageIndexAhead(); };
        const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
        if (idle) idle(run, { timeout: 2000 });
        else setTimeout(run, 300);
    }

    /**
     * After a live load's drawing (renderInternal): the cards that left go,
     * the view keeps the anchor in place, the scene plays, new people out of
     * the view get a notch at the edge, the screen reader hears what changed.
     * `then`: runs once the scene ends.
     */
    private playLive(canvas: HTMLElement, svg: SVGSVGElement, live: LiveRender, then: (() => void) | null): void {
        // An open bubble stays only on a card kept on its place.
        const owner = openBubbleOwner()?.closest<HTMLElement>('.person-card');
        const ownerId = owner?.dataset.id as PersonId | undefined;
        if (owner && (!owner.isConnected || !ownerId || !live.kept.has(ownerId)
            || live.positions.get(ownerId)?.x !== this.positions.get(ownerId)?.x || live.positions.get(ownerId)?.y !== this.positions.get(ownerId)?.y)) {
            closeOpenBubble();
        }
        if (live.redrawn.size > 0 || live.cards.size > 0) getUI().hideCrossTreeChooser?.();

        const data = DataManager.getData();
        const diff = live.quiet ? { added: [], removed: [], changed: new Map(), merged: new Map(), moved: [] } as LiveDiff : diffLive(live.previous, data);
        // A person drawn anew but not in the data's change (a relation came or went): no ring.
        const container = document.getElementById('tree-container');
        const { anchorId, ...shift } = this.keepLiveAnchor(live);
        const anchorBox = anchorId ? this.cardBox(anchorId) : null;
        const anchor = anchorBox ? { x: (anchorBox.left + anchorBox.right) / 2, y: (anchorBox.top + anchorBox.bottom) / 2 } : { x: 0, y: 0 };

        const coarse = window.matchMedia?.('(pointer: coarse)').matches === true;
        const compact = isCompactMotion(window.innerWidth, coarse);
        const phone = window.innerWidth <= MOBILE_MAX || window.matchMedia?.(MQ_PHONE_LANDSCAPE).matches === true;
        const cap = childrenTransitionTiming('open', compact).cap;
        let moves = 0;
        for (const [id, p] of this.positions) {
            const was = live.positions.get(id);
            if (was && (Math.abs(was.x + shift.x - p.x) > 0.5 || Math.abs(was.y + shift.y - p.y) > 0.5)) moves++;
        }
        const canAnimate = typeof Element.prototype.animate === 'function';
        const motion = canAnimate && liveMotionOn(getLiveMotion(), this.reducedMotion()) && (this.viewMode === 'family' || this.viewMode === 'descendants');
        const overLimit = liveChangeCount(diff) > LIVE.maxChangedForScene || moves > cap * 3;
        const colorOf = (id: PersonId) => this.liveHooks.colorOf?.(id) ?? 'var(--follow-c1)';
        const leave = new Map(live.cards);

        const done = (): void => {
            if (this.childrenTransition === handle) this.childrenTransition = null;
            container?.removeEventListener('pointerdown', cut, true);
            container?.removeEventListener('wheel', cut, true);
            if (!live.quiet) this.liveHooks.onLoaded?.(diff);
            then?.();
        };
        const cut = (e: Event): void => {
            // A touch drag does not cut the scene short (the finger is often still on the glass).
            if (e.type === 'pointerdown' && (e as PointerEvent).pointerType === 'touch') return;
            handle?.finish();
        };
        let handle: { finish: () => void } | null = null;
        if (live.quiet || !container) {
            for (const el of leave.values()) el.remove();
            done();
        } else {
            handle = playLiveScene({
                diff,
                before: { positions: live.positions, connections: live.connections, spouseLines: live.spouseLines, data: live.previous, cards: live.allCards, lines: live.lines, origin: live.origin },
                after: { positions: this.positions, connections: this.connections, spouseLines: this.spouseLines, data },
                redrawn: live.redrawn, shift, anchor, linesChanged: svg.innerHTML !== live.linesHtml,
                motion: motion && !this.printing, overLimit, compact, phone, cap,
                transform: ZoomPan.getTransform(), container, canvas, svg,
                // Of a large tree only the cards on the page take part, no other is drawn for it.
                drawnIds: this.pageCards ? [...this.pageCards.keys()] : undefined,
                cardEl: id => this.pageCards ? this.drawnCard(id) : this.cardElement(id),
                cardSize: id => {
                    const el = (this.pageCards ? this.drawnCard(id) : this.cardElement(id)) ?? live.allCards.get(id);
                    return { w: el?.offsetWidth || this.config.cardWidth, h: el?.offsetHeight || this.cardHeightOf(id) };
                },
                colorOf,
                onDone: () => done(),
            });
            // The cards that left and the scene did not take: gone now.
            for (const el of leave.values()) if (el.parentElement === canvas) el.remove();
            if (handle) {
                this.childrenTransition = handle;
                container.addEventListener('pointerdown', cut, true);
                container.addEventListener('wheel', cut, { capture: true, passive: true });
            }
        }
        if (live.quiet) return;
        // A notch for a person come, not for a "?" stand-in given a new id (134 V-N6).
        this.showLiveEdges(realPeople(diff.added, data), colorOf);
        announceLive(diff, live.previous, data);
    }

    /** The view goes along with the anchor of a live load: the focus, or the kept card nearest the middle of the view. Once per load. */
    private keepLiveAnchor(live: LiveRender): { anchorId: PersonId | null; x: number; y: number } {
        if (live.shifted) return live.shifted;
        const container = document.getElementById('tree-container');
        let anchorId: PersonId | null = this.focusPersonId && live.positions.has(this.focusPersonId) && this.positions.has(this.focusPersonId) ? this.focusPersonId : null;
        if (!anchorId && container) {
            const { scale, tx, ty } = ZoomPan.getTransform();
            const cx = (container.clientWidth / 2 - tx) / scale, cy = (container.clientHeight / 2 - ty) / scale;
            let best = Infinity;
            for (const [id, p] of live.positions) {
                if (!this.positions.has(id)) continue;
                const d = Math.hypot(p.x - cx, p.y - cy);
                if (d < best) { best = d; anchorId = id; }
            }
        }
        return live.shifted = { anchorId, ...(anchorId ? this.keepCardInPlace(anchorId, live.positions, false) : { x: 0, y: 0 }) };
    }

    /**
     * §3.4: a new person out of the view gets a notch at the edge of the
     * tree's area on their side (one per side; several people: their count),
     * in the session's colour; a click glides to them. It goes after a while
     * by itself (CSS), the next load replaces it.
     */
    private showLiveEdges(added: readonly PersonId[], colorOf: (id: PersonId) => string): void {
        const container = document.getElementById('tree-container');
        if (!container) return;
        container.querySelectorAll('.live-edge').forEach(el => el.remove());
        if (this.liveEdgeTimer) clearTimeout(this.liveEdgeTimer);
        this.liveEdgeTimer = null;
        if (added.length === 0 || (this.viewMode !== 'family' && this.viewMode !== 'descendants')) return;
        const skip = this.liveHooks.jumpTargets?.() ?? new Set<PersonId>();
        const { scale, tx, ty } = ZoomPan.getTransform();
        const w = container.clientWidth, h = container.clientHeight;
        const bySide = new Map<EdgeSide, Array<{ id: PersonId; at: number; dist: number }>>();
        for (const id of added) {
            if (skip.has(id)) continue;
            const box = this.cardBox(id);
            if (!box) continue;
            const rect = { left: box.left * scale + tx, top: box.top * scale + ty, right: box.right * scale + tx, bottom: box.bottom * scale + ty };
            const spot = edgeNotchSpot(rect, w, h);
            if (!spot) continue;
            const cx = (rect.left + rect.right) / 2 - w / 2, cy = (rect.top + rect.bottom) / 2 - h / 2;
            const list = bySide.get(spot.side) ?? [];
            list.push({ id, at: spot.at, dist: Math.hypot(cx, cy) });
            bySide.set(spot.side, list);
        }
        const L = strings.live;
        for (const [side, list] of bySide) {
            list.sort((a, b) => a.dist - b.dist);
            const first = list[0];
            const person = DataManager.getPerson(first.id);
            const name = person ? shownNameFull(person, '?') : '?';
            const at = list.reduce((sum, it) => sum + it.at, 0) / list.length;
            const span = side === 'left' || side === 'right' ? h : w;
            const pos = Math.max(LIVE.edge.corner + LIVE.edge.length / 2, Math.min(span - LIVE.edge.corner - LIVE.edge.length / 2, at));
            const label = list.length === 1 ? L.edgeAdded(name) : L.edgeAddedMany(list.length);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `live-edge live-edge--${side}`;
            btn.style.setProperty('--live-c', colorOf(first.id));
            btn.style.setProperty('--live-edge-at', `${pos}px`);
            btn.setAttribute('aria-label', L.edgeShowAria(name));
            btn.innerHTML = `<span class="live-edge__mark" aria-hidden="true"></span><span class="live-edge__tip" aria-hidden="true">${this.escapeHtml(label)}</span>`;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                btn.remove();
                ZoomPan.glideToPerson(first.id);
            });
            btn.addEventListener('animationend', (e) => { if (e.animationName === 'live-edge-life') btn.remove(); });
            container.appendChild(btn);
        }
        // Without the animation's end (a hidden page, reduced motion): gone after its time anyway.
        const life = LIVE.edge.in[1] + LIVE.edge.holdMs + LIVE.edge.outMs + 200;
        this.liveEdgeTimer = setTimeout(() => {
            container.querySelectorAll<HTMLElement>('.live-edge').forEach(el => {
                if (!el.matches(':hover, :focus-visible')) {
                    el.remove();
                    return;
                }
                // Kept while pointed at or focused; afterwards gone with its animation, or at once without one.
                const later = () => { if (el.getAnimations().length === 0) el.remove(); };
                el.addEventListener('mouseleave', later, { once: true });
                el.addEventListener('blur', later, { once: true });
            });
            this.liveEdgeTimer = null;
        }, life);
    }

    /** The trail of a followed research on the cards (§3.3): a dot per person worked on lately, older ones fainter. */
    private applyCardTrail(canvas: HTMLElement, only?: ReadonlySet<PersonId>): void {
        if (!only) canvas.querySelectorAll('.live-trail-dot').forEach(el => el.remove());
        if (this.viewMode !== 'family' && this.viewMode !== 'descendants') return;
        const trail = this.liveHooks.cardTrail?.() ?? [];
        const L = strings.live;
        trail.forEach((entry, i) => {
            // A card still waiting for its batch gets its dot with it (`only`).
            if (only && !only.has(entry.personId)) return;
            const card = this.drawnCard(entry.personId);
            if (!card) return;
            const dot = document.createElement('span');
            dot.className = 'live-trail-dot';
            dot.style.setProperty('--live-c', entry.color);
            dot.style.opacity = String(cardTrailOpacity(i));
            dot.title = entry.kind === 'added' ? L.trailAdded : L.trailChanged;
            card.appendChild(dot);
        });
    }

    /** The trail on the cards changed (a load, the setting): draw it again, nothing else. */
    refreshCardTrail(): void {
        const canvas = document.getElementById('tree-canvas');
        if (canvas) this.applyCardTrail(canvas);
    }

    /**
     * Lay out the current view at the current card size (this.config), with
     * the given links "linked in the view only" laid out as if real (none:
     * the tree as it is — the outputs). `debug`: the pipeline's debug mode
     * may take it (the screen's layout only). `config`: another card size
     * (the outputs' custom card, measured for their own people).
     */
    private computeTreeLayout(descendantsOnly: boolean, viewLinks: readonly ViewLink[] = [], debug = true,
        config: LayoutConfig = this.config): LayoutResult {
        return this.layoutFor(this.treeLayoutRequest(descendantsOnly, viewLinks, debug, config), debug);
    }

    /** The screen's own layout at the configuration set now, in steps. */
    private *screenLayoutSteps(descendantsOnly: boolean, viewLinks: readonly ViewLink[]): Generator<void, LayoutResult, void> {
        const request = this.treeLayoutRequest(descendantsOnly, viewLinks, true, this.config);
        // A step of children and siblings at once counts with it
        this.screenLayoutRequest = request;
        return yield* this.layoutForSteps(request, true);
    }

    /**
     * The layout of the tree views, in steps (src/steps.ts): the card size of
     * the density and the spacing, who is drawn, the cards measured for them
     * (a photo, a long name, the fields of the card), everyone's place. Sets
     * the configuration and the look of the cards on <body>. `seq`: the
     * drawing it belongs to.
     */
    private *viewLayoutSteps(descendantsOnly: boolean, seq: number): Generator<void, LayoutResult, void> {
        // The layout engine spaces cards from the config size — keep it in sync
        // with the density (and the CSS box) or cards overlap / drift apart.
        const density = SettingsManager.getCardDensity();
        const size = SettingsManager.getCardSize(this.viewHasAvatar);
        // Detailed, Register and Custom draw lines of details (their fields: effectiveCardFields).
        const fieldCards = SettingsManager.getEffectiveCardFields(density);
        const custom = !!fieldCards && !STANDALONE_VIEWS.includes(this.viewMode);
        // The custom card is as wide as the view's longest text and (details
        // that wrap) as tall as its tallest card: start from the size the last
        // view had (usually the same), measure once laid out.
        // With the height "by content" every card is its own height (the last
        // view's, the view's tallest for one not measured yet), cards top-aligned in their band.
        const { lines: valueLines, years, height: heightMode } = fieldCards ?? SettingsManager.getCardFields();
        const ownHeights = custom && heightMode === 'content';
        const spouseLineY = custom ? customCardSpouseLineY(valueLines, years, heightMode) : undefined;
        // Spacing (Settings → Spacing): the gaps of the tree views; the views
        // drawn their own way (fan, timeline, map) keep the normal layout.
        const dense = SettingsManager.getTreeSpacing() === 'dense' && !STANDALONE_VIEWS.includes(this.viewMode);
        document.getElementById('tree-canvas')?.classList.toggle('tree-dense', dense);
        this.config = {
            ...layoutConfigFor(dense ? 'dense' : 'normal'), ...size, spouseLineY, personHeights: undefined,
            ...(custom && this.customMetrics ? { cardWidth: this.customMetrics.cardWidth, cardHeight: this.customMetrics.cardHeight } : {}),
            ...(ownHeights && this.customMetrics?.personHeights ? { personHeights: this.customMetrics.personHeights } : {}),
            ...(density === 'normal' && this.normalHeights ? { personHeights: this.normalHeights } : {}),
        };
        document.body.dataset.cardDensity = density;
        // Lineage markers (spec 112): the shape, the tint and the tag's letters on <body>.
        applyBranchMarkerAttrs(SettingsManager.getBranchMarker(), SettingsManager.isBranchTintOn());
        // The cards of details share one look (index.html body[data-card-fields]).
        if (fieldCards) document.body.dataset.cardFields = '';
        else delete document.body.dataset.cardFields;
        // The partner line (and the "+ partner" pill) at the header of a card that grows.
        if (spouseLineY !== undefined) {
            document.body.dataset.cardSpouseLine = 'head';
            document.body.style.setProperty('--card-head-line', `${spouseLineY}px`);
        } else delete document.body.dataset.cardSpouseLine;
        // The custom card's height follows how many lines it shows.
        document.body.style.setProperty('--card-custom-h', `${this.config.cardHeight}px`);
        this.schedulePlacesDatalist();
        // Links "linked in the view only": the Family and Descendants views lay them out as if real.
        const viewLinks = this.currentViewLinks();
        // The button of a family outside the tree gets its room under the family's top couple.
        const islandRoom = this.viewLinkIslandRoom(viewLinks);
        if (islandRoom) this.config = { ...this.config, roomBelow: islandRoom };
        // "Hide others": the paths of the selection for this focus and view (the Family view, K1.13 §1.2; none elsewhere)
        if (this.personFilterOn()) getUI().syncSelectionReach?.();
        const layout = (): Generator<void, LayoutResult, void> => this.screenLayoutSteps(descendantsOnly, viewLinks);
        // A large tree is laid out once: who is drawn is known before anyone has a place, the cards are measured for them.
        const ahead = this.drawnAhead(descendantsOnly, viewLinks);
        let result: LayoutResult | null = null;
        let drawn: DrawnPeople;
        if (ahead) { yield; drawn = ahead; } else { result = yield* layout(); drawn = result.positions; }
        // The photo on the card (spec 096): a medium or large avatar (a photo
        // or the initials, spec 103 K2.1) only in a view where someone drawn
        // has one (D3); the Normal card is wider then: laid out again when
        // that changed (the person set does not depend on the card size).
        const hasAvatar = this.avatarInView(drawn);
        const photoChanged = hasAvatar !== this.viewHasAvatar;
        if (photoChanged) {
            this.viewHasAvatar = hasAvatar;
            const next = SettingsManager.getCardSize(hasAvatar);
            // The photo above the name (spec 176 K2.2) changes the Normal card's height too.
            if (density === 'normal' && (next.cardWidth !== this.config.cardWidth || next.cardHeight !== this.config.cardHeight)) {
                this.config = { ...this.config, cardWidth: next.cardWidth, cardHeight: next.cardHeight };
                yield;
                result = ahead ? null : yield* layout();
            }
        }
        document.body.dataset.cardPhoto = this.viewPhotoSize();
        document.body.dataset.cardPhotoShape = SettingsManager.getCardPhoto().shape;
        // Where the photo stands (spec 176 K2.2) and a view with no photo on its cards (K2.1): index.html.
        if (this.photoAbove()) document.body.dataset.cardPhotoPlace = 'above';
        else delete document.body.dataset.cardPhotoPlace;
        if (!SettingsManager.getCardPhoto().show && density !== 'compact') document.body.dataset.cardNoPhoto = '';
        else delete document.body.dataset.cardNoPhoto;
        if (custom) {
            const metrics = this.measureCustomCards(drawn);
            this.customMetrics = metrics;
            document.body.style.setProperty('--card-custom-w', `${metrics.cardWidth}px`);
            document.body.style.setProperty('--card-custom-h', `${metrics.cardHeight}px`);
            document.body.style.setProperty('--card-date-col', `${metrics.dateColumn}px`);
            document.body.style.setProperty('--card-label-col', `${metrics.labelColumn ?? 0}px`);
            // The settings preview states the card size: keep it in step with the view.
            if (document.getElementById('settings-modal')?.classList.contains('active')) getUI().renderCardPreview?.();
            const measured: LayoutConfig = {
                ...this.config, cardWidth: metrics.cardWidth, cardHeight: metrics.cardHeight,
                personHeights: metrics.personHeights,
            };
            if (!sameCardSizes(this.config, measured, drawn.keys())) {
                // The person set does not depend on the card size: lay out again at the measured size.
                this.config = measured;
                yield;
                result = ahead ? null : yield* layout();
            } else this.config = measured;
            // Measured before the card fonts were in: measure again once they are.
            cardFontsPending()?.then(() => {
                if (seq === this.renderSeq && isFieldCardDensity(SettingsManager.getCardDensity())) this.render();
            });
        } else {
            this.customMetrics = null;
            // A Normal card whose name takes more than two rows is taller (T40):
            // measured for the people laid out, laid out again when that changes
            // a card's height.
            if (density === 'normal') {
                yield;
                const heights = yield* this.normalNameHeightSteps(drawn);
                const measured: LayoutConfig = { ...this.config, personHeights: heights ?? undefined };
                if (!sameCardSizes(this.config, measured, drawn.keys())) {
                    this.config = measured;
                    yield;
                    result = ahead ? null : yield* layout();
                } else this.config = measured;
                this.normalHeights = heights;
                // Measured before the card fonts were in: measure again once they are.
                cardFontsPending()?.then(() => {
                    if (seq !== this.renderSeq || SettingsManager.getCardDensity() !== 'normal') return;
                    const again: LayoutConfig = { ...this.config, personHeights: this.normalNameHeights(this.positions) ?? undefined };
                    if (!sameCardSizes(this.config, again, this.positions.keys())) this.render();
                });
            } else this.normalHeights = null;
            this.edgeRoomIds.clear();
            this.viewEdgeRoom = 0;
            this.statusRoomIds.clear();
            this.customLines.clear();
            this.customRows.clear();
            this.customHeads.clear();
            this.customWrapped = false;
        }
        return result ?? (yield* layout());
    }

    /** Steps run with the page let go after each (the first drawing); null once a newer drawing started. */
    private async inTasks<T>(steps: Generator<unknown, T, void>, replaced: () => Promise<boolean>): Promise<T | null> {
        let since = performance.now();
        for (;;) {
            const step = steps.next();
            if (step.done) return step.value;
            if (performance.now() - since < LAYOUT_SLICE_MS) continue;
            if (await replaced()) return null;
            since = performance.now();
        }
    }

    /**
     * The layout of a large tree worked out before the drawn one goes: the
     * page answers meanwhile ("Loading…" stands on it), and a drawing started
     * in between (another person chosen) ends this one. Undefined: not a large
     * tree, it is laid out at once; null: ended.
     */
    private layoutAhead(seq: number): Promise<LayoutResult | null> | undefined {
        if (this.printing || document.hidden || this.viewMode === 'table' || this.debugOptions?.enabled
            || DataManager.getAllPersons().length <= LARGE_TREE_CARDS) return undefined;
        if (!this.focusPersonId || !DataManager.getPerson(this.focusPersonId)) {
            this.focusPersonId = this.findDefaultFocusPerson();
            if (!this.focusPersonId) return undefined;
        }
        return busyToast(strings.busy.generic, async () => {
            for (;;) {
                const revision = DataManager.getRevision();
                let changed = false;
                const result = await this.inTasks(this.viewLayoutSteps(this.viewMode === 'descendants', seq), async () => {
                    await paintPause();
                    changed = DataManager.getRevision() !== revision;
                    return changed || seq !== this.renderSeq;
                });
                // The data changed and nothing draws them: once more with the new ones
                if (result || seq !== this.renderSeq || !changed) return result;
            }
        });
    }

    /** The people a large tree's screen will draw (above LARGE_TREE_CARDS); null: laid out first, as ever. */
    private drawnAhead(descendantsOnly: boolean, viewLinks: readonly ViewLink[]): ReadonlySet<PersonId> | null {
        if (DataManager.getAllPersons().length <= LARGE_TREE_CARDS || this.debugOptions?.enabled) return null;
        const request = this.treeLayoutRequest(descendantsOnly, viewLinks, true, this.config);
        if (request.personFilter || request.expandChildrenOf) return null;
        const ids = selectedPersonIds(pipelineInputFromRequest(request));
        return ids.size > LARGE_TREE_CARDS ? ids : null;
    }

    /**
     * The people the Family view draws now without "Hide others" (steps 1 to
     * 5, no layout): where the paths of the window's selection start from
     * (spec 189 K1.13 §1.2, selectionReach). Worked out again only when the
     * data or what the view shows change.
     */
    drawnWithoutPersonFilter(): ReadonlySet<PersonId> {
        const focus = this.focusPersonId;
        if (!focus || !DataManager.getPerson(focus)) return new Set();
        const viewLinks = this.currentViewLinks();
        const key = JSON.stringify([
            DataManager.getCurrentTreeId(), DataManager.getRevision(), focus, this.focusDepthUp, this.focusDepthDown,
            this.showAllPartnerships, this.childrenShownIds, this.parentsShownIds, this.partnersShownIds, [...this.partnersShownUnions],
            DataManager.isBrowse(), viewLinks,
        ]);
        if (this.unfilteredDrawn?.key === key) return this.unfilteredDrawn.ids;
        const { personFilter: _filter, filterReach: _reach, ...request } = this.treeLayoutRequest(false, viewLinks, true, this.config);
        const ids = drawnPersonIds(pipelineInputFromRequest(request));
        this.unfilteredDrawn = { key, ids };
        return ids;
    }

    /** drawnWithoutPersonFilter's last answer and what it was worked out for. */
    private unfilteredDrawn: { key: string; ids: ReadonlySet<PersonId> } | null = null;

    /** The layout request of the view (computeTreeLayout; `debug`: the screen's own). */
    private treeLayoutRequest(descendantsOnly: boolean, viewLinks: readonly ViewLink[], debug: boolean, config: LayoutConfig): LayoutRequest {
        return {
            data: DataManager.getData(),
            focusPersonId: this.focusPersonId!,
            policy: {
                ancestorDepth: descendantsOnly ? 0 : this.focusDepthUp,
                descendantDepth: this.focusDepthDown,
                includeAuntsUncles: !descendantsOnly,
                includeCousins: !descendantsOnly
            },
            config,
            displayPolicy: {
                mode: this.showAllPartnerships ? 'expanded' : 'standard',
                autoExpand: this.showAllPartnerships,
                expandLineageOnly: descendantsOnly && !this.isDescendantsFullFamilies()
            },
            ...(viewLinks.length > 0 ? { viewLinks } : {}),
            ...(!descendantsOnly && this.childrenShownIds.length > 0 ? { expandChildrenOf: this.childrenShownIds } : {}),
            ...(!descendantsOnly && this.parentsShownIds.length > 0 ? { extraDepthFor: this.parentsShownIds } : {}),
            ...(!descendantsOnly && this.partnersShownIds.some(id => !this.partnersShownUnions.has(id))
                ? { showPartnersOf: this.partnersShownIds.filter(id => !this.partnersShownUnions.has(id)) } : {}),
            ...(!descendantsOnly && this.partnersShownUnions.size > 0
                ? { showPartnerUnions: this.partnersShownIds.flatMap(id => this.partnersShownUnions.get(id) ?? []) } : {}),
            // "Hide others" (spec 098 §8): the screen's own layout only (the outputs draw the whole view)
            ...(debug && this.personFilterOn() ? { personFilter: this.personFilter! } : {}),
            // The paths that join the selection to the focus (K1.13 §1.2): the Family view only
            ...(debug && this.personFilterOn() && !descendantsOnly && this.personFilterReach ? { filterReach: this.personFilterReach } : {}),
            // View mode (spec 153 §2, A2): the screen draws no "?" card (the outputs stay as they are)
            ...(debug && DataManager.isBrowse() ? { browse: true } : {}),
        };
    }

    /** The layout of a request (computeTreeLayout): the debug pipeline, the folding planner of children shown in place, or the engine. */
    private layoutFor(request: LayoutRequest, debug: boolean): LayoutResult {
        return runToEnd(this.layoutForSteps(request, debug));
    }

    private *layoutForSteps(request: LayoutRequest, debug: boolean): Generator<void, LayoutResult, void> {
        // Use debug pipeline if debug mode is enabled
        if (debug && this.debugOptions?.enabled) {
            const debugResult = runLayoutPipelineWithDebug(
                {
                    data: request.data,
                    focusPersonId: request.focusPersonId,
                    config: request.config,
                    ancestorDepth: request.policy.ancestorDepth,
                    descendantDepth: request.policy.descendantDepth,
                    includeSpouseAncestors: false,
                    includeParentSiblings: request.policy.includeAuntsUncles,
                    includeParentSiblingDescendants: request.policy.includeCousins,
                    viewLinks: request.viewLinks,
                    expandChildrenOf: request.expandChildrenOf,
                    extraDepthFor: request.extraDepthFor,
                    showPartnersOf: request.showPartnersOf,
                    showPartnerUnions: request.showPartnerUnions,
                    ...(request.expandChildrenOf && this.foldedFor.size > 0 ? { foldAncestorsOf: [...this.foldedFor.keys()] } : {}),
                    ...(request.browse ? { browse: true } : {}),
                },
                this.debugOptions
            );

            // Store current snapshot (last one for the target step)
            this.currentDebugSnapshot = debugResult.snapshots[debugResult.snapshots.length - 1] || null;

            // Set global debug context for DevTools inspection
            const debugContext: LayoutDebugContext = {
                query: {
                    debug: this.debugOptions.enabled,
                    step: this.debugOptions.step
                },
                snapshots: debugResult.snapshots,
                result: debugResult.result
            };
            window.__LAYOUT_DEBUG__ = debugContext;
            return debugResult.result;
        }
        if (debug) this.currentDebugSnapshot = null;
        // Children shown in place: the planner folds the ancestors in their
        // way (§2, planShownChildrenFolding); the screen keeps which folded
        // for whom (the dashed "▸ parents" tab, the "▾ children" bubble).
        if (request.expandChildrenOf) {
            const plan = yield* planShownChildrenFoldingSteps(pipelineInputFromRequest(request));
            if (debug) {
                this.foldedFor = plan.foldedFor;
                this.foldedAncestorsOf = plan.foldedAncestorsOf;
            }
            return plan.result;
        }
        if (debug) {
            this.foldedFor = new Map();
            this.foldedAncestorsOf = new Map();
        }
        return yield* runLayoutPipelineSteps(pipelineInputFromRequest(request));
    }

    // ==================== LINKED IN THE VIEW ONLY ====================

    /**
     * The links "linked in the view only" the current view draws: only the
     * Family and Descendants views, the feature available for the tree, the
     * main switch on, each record drawn and switched on (src/view-links.ts).
     * None while the browser prints.
     */
    private currentViewLinks(): ViewLink[] {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || this.printing) return [];
        return viewLinksToDraw(DataManager.getData(), {
            viewMode: this.viewMode,
            links: loadViewLinks(treeId, DataManager.getData()),
            master: isViewLinksMaster(treeId),
            bridge: this.viewLinksBridge?.() ?? null,
        });
    }

    /** Whether "linked in the view only" shows for the tree at all (its data, the live bridge's features). */
    viewLinksOffered(): boolean {
        return viewLinksAvailable(DataManager.getData(), this.viewLinksBridge?.() ?? null);
    }

    /**
     * Draw again after a change of the stored view links (never a change of
     * the data: no undo step, nothing to send). The focus depth that reached
     * as far as it could keeps doing so (a shown family adds generations);
     * it is not written into the tree. Measured against what the last
     * drawing laid out, so a change already stored (another window, a
     * bridge's answer) counts the same.
     */
    async refreshViewLinks(change: () => void): Promise<void> {
        this.applyViewLinks(change);
        await this.renderInternal();
    }

    /** The view links changed now (the depths kept as they were); the redraw is the caller's (§8: under the overlay). */
    applyViewLinks(change: () => void): void {
        const focus = this.focusPersonId;
        const before = focus ? maxGenerationsWithSiblings(this.viewData(this.viewLayer?.links ?? []), focus) : null;
        change();
        if (focus && before) {
            const after = this.maxGenerations(focus);
            this.focusDepthUp = this.focusDepthUp >= before.up ? after.up : Math.min(this.focusDepthUp, after.up);
            this.focusDepthDown = this.focusDepthDown >= before.down ? after.down : Math.min(this.focusDepthDown, after.down);
        }
    }

    /** The live bridge the tree follows (its /status features), for whether the view links show at all. */
    setViewLinksBridge(provider: (() => { features: readonly string[] | null } | null) | null): void {
        this.viewLinksBridge = provider;
    }

    /**
     * What the current render laid out of the links "linked in the view
     * only": the links, the ghosts (people of the shown families), the data
     * the layout saw. Null: nothing shown. The drawn lines carry their own
     * flag (Connection.view, ChildDrop.view, SpouseLine.view).
     */
    getViewLayer(): LayoutViewLayer | null {
        return this.viewLayer;
    }

    /** The data the view is laid out from: with the drawn view links applied, else the tree's. */
    private viewData(links: readonly ViewLink[] = this.currentViewLinks()): StromData {
        return buildViewLayer(DataManager.getData(), links)?.data ?? DataManager.getData();
    }

    /** How far the focus depth reaches from a person in the current view (the view links count in). */
    private maxGenerations(personId: PersonId): { up: number; down: number } {
        return maxGenerationsWithSiblings(this.viewData(), personId);
    }

    /**
     * The current render laid out without the view links: what the outputs
     * draw and what "the people in the view" are (export of the view, a tree
     * from the view, sharing, the presentation). The screen's own layout when
     * no link is shown. A custom card is measured again for the people laid
     * out (the screen's is as wide as a shown family's longest text too), as
     * the screen would measure it without the links.
     */
    private outputLayout(spacing: TreeSpacing = this.getLayoutSpacing()): OutputLayout {
        const own = spacing === this.getLayoutSpacing();
        // The outputs draw the photo on the card as the screen does (spec 096
        // P2): the screen's card box, the photo's size and shape.
        const screenPhoto = this.viewPhotoSize();
        const screenAbove = this.photoAbove();
        if (!this.focusPersonId || this.positions.size === 0 || (own && !this.viewLayer && !this.config.roomBelow)) {
            return {
                positions: this.positions, connections: this.withoutEdgeRoom(this.connections, this.config, this.edgeRoomIds, this.viewEdgeRoom),
                spouseLines: this.spouseLines, omittedEdges: this.omittedEdges,
                box: this.posterBox(this.config, this.edgeRoomIds, this.viewEdgeRoom), custom: this.customMetrics, photo: screenPhoto,
                above: screenAbove,
            };
        }
        const cached = this.outputLayoutCache.get(spacing);
        if (cached?.seq === this.renderSeq) return cached.output;
        const descendantsOnly = this.viewMode === 'descendants';
        // Another spacing (the image export's own, spec 069 §4): the same
        // people at the same card sizes, laid out with that spacing's gaps.
        // The outputs draw no button of a family outside the tree: no room kept for it.
        const { roomBelow: _room, ...screen } = this.config;
        let config: LayoutConfig = own ? screen : withSpacing(screen, spacing);
        let result = this.computeTreeLayout(descendantsOnly, [], false, config);
        // Without the view links nobody laid out may have an avatar (D3): the small card then.
        let photo = screenPhoto;
        let above = screenAbove;
        if ((photo !== 'small' || above) && this.viewLayer && !this.avatarInView(result.positions)) {
            photo = 'small';
            above = false;
            if (SettingsManager.getCardDensity() === 'normal') {
                const small = this.smallPhotoConfig(screen);
                config = own ? small : withSpacing(small, spacing);
                result = this.computeTreeLayout(descendantsOnly, [], false, config);
            }
        }
        let custom: CustomCardMetrics | null = null;
        let edgeRoomIds = new Set<PersonId>();
        let viewEdgeRoom = 0;
        if (!this.viewLayer) {
            // No view link: the screen's people, their cards as the screen measured them.
            custom = this.customMetrics;
            edgeRoomIds = new Set(this.edgeRoomIds);
            viewEdgeRoom = this.viewEdgeRoom;
        } else if (this.customMetrics) {
            const measured = this.customCardsOf(result.positions, photo, above);
            const next: LayoutConfig = {
                ...config, cardWidth: measured.metrics.cardWidth, cardHeight: measured.metrics.cardHeight,
                personHeights: measured.metrics.personHeights,
            };
            // The person set does not depend on the card size: once more at the measured size.
            if (!sameCardSizes(config, next, result.positions.keys())) result = this.computeTreeLayout(descendantsOnly, [], false, next);
            config = next;
            custom = measured.metrics;
            edgeRoomIds = measured.edgeRoomIds;
            viewEdgeRoom = measured.viewEdgeRoom;
        }
        const output: OutputLayout = {
            positions: result.positions, connections: this.withoutEdgeRoom(result.connections, config, edgeRoomIds, viewEdgeRoom),
            spouseLines: result.spouseLines, omittedEdges: result.omittedEdges ?? [], box: this.posterBox(config, edgeRoomIds, viewEdgeRoom), custom,
            photo, above,
        };
        this.outputLayoutCache.set(spacing, { seq: this.renderSeq, output });
        return output;
    }

    /**
     * The people the outputs draw (outputLayout's positions): the screen's
     * own when no view link is shown (the same people, whatever the cards'
     * size), without laying the view out again for them.
     */
    private outputPeople(): ReadonlyMap<PersonId, Position> {
        return this.viewLayer ? this.outputLayout().positions : this.positions;
    }

    /**
     * A Normal card view's layout config with the small photo (an output
     * whose people have no photo, spec 096 D3): the 188px card and its own
     * heights only for names on more than two rows (T40), measured for the
     * people the screen laid out.
     */
    private smallPhotoConfig(config: LayoutConfig): LayoutConfig {
        const heights = this.normalNameHeights(this.positions, 'small', false);
        return { ...config, cardWidth: NORMAL_PHOTO_BOX.small.cardWidth, cardHeight: NORMAL_PHOTO_BOX.small.cardHeight,
            personHeights: heights ?? undefined };
    }

    /**
     * A line that starts at the bottom of a card drawn without its pills' room
     * starts that much higher: by content the cards measured with it, with one
     * height for the view every card (the view's height grew for them).
     */
    private withoutEdgeRoom(connections: Connection[], config: LayoutConfig, edgeRoomIds: ReadonlySet<PersonId>, viewEdgeRoom: number): Connection[] {
        const room = (id: PersonId): number => config.personHeights ? (edgeRoomIds.has(id) ? CARD_EDGE_PILL_ROOM : 0) : viewEdgeRoom;
        return edgeRoomIds.size === 0 ? connections : connections.map(c => {
            const r = c.stemPersonId ? room(c.stemPersonId) : 0;
            return r ? { ...c, stemTopY: c.stemTopY - r } : c;
        });
    }

    /** The card box of a layout as the image export draws it: without the room kept for the pills on a bottom edge. */
    private posterBox(config: LayoutConfig, edgeRoomIds: ReadonlySet<PersonId>, viewEdgeRoom: number): CardBox {
        const { cardWidth, cardHeight, personHeights, spouseLineY } = config;
        const box: CardBox = { cardWidth, cardHeight, ...(personHeights ? { personHeights } : {}), ...(spouseLineY !== undefined ? { spouseLineY } : {}) };
        if (!personHeights) return viewEdgeRoom > 0 ? { ...box, cardHeight: cardHeight - viewEdgeRoom } : box;
        if (edgeRoomIds.size === 0) return box;
        const heights = new Map(personHeights);
        for (const id of edgeRoomIds) {
            const h = heights.get(id);
            if (h !== undefined) heights.set(id, h - CARD_EDGE_PILL_ROOM);
        }
        return { ...box, personHeights: heights };
    }

    /**
     * The browser prints the tree (beforeprint / afterprint): while it does,
     * the view is laid out without the links "linked in the view only" — no
     * ghosts, no hole where they stood — and drawn as before afterwards.
     * Done within the event (the render's only wait, the other trees' data
     * for the ⇄ pill, is cached by then). Nothing when no link is shown.
     */
    setPrinting(on: boolean): Promise<void> {
        if (on === this.printing || (on && !this.viewLayer)) return Promise.resolve();
        this.printing = on;
        // The depth reaching the shown generations comes back with them (the
        // print's render clamps it to the tree's own).
        if (on) this.printDepth = { up: this.focusDepthUp, down: this.focusDepthDown };
        else if (this.printDepth) {
            this.focusDepthUp = this.printDepth.up;
            this.focusDepthDown = this.printDepth.down;
            this.printDepth = null;
        }
        return this.renderInternal();
    }

    /** The link a ghost card, or a line between these people, belongs to (null: none). */
    private viewLinkOf(...ids: PersonId[]): ViewLink | null {
        const layer = this.viewLayer;
        if (!layer) return null;
        for (const link of layer.links) {
            if (ids.includes(link.anchorId) && ids.some(id => link.islandIds.includes(id))) return link;
        }
        // A line down to a link's child (the drop from the parents it gives).
        for (const link of layer.links) {
            const family = viewLinkChildOf(link);
            if (family && ids.includes(family.child)) return link;
        }
        for (const id of ids) {
            const link = layer.ghostOf.get(id);
            if (link) return link;
        }
        return null;
    }

    /**
     * The custom card's lines for every drawn person (kept for the cards), the
     * width and date column they need, their rows at that width and the
     * view's card height (src/card-width.ts).
     */
    private measureCustomCards(drawn: DrawnPeople): CustomCardViewMetrics {
        const measured = this.customCardsOf(drawn);
        this.customLines = measured.lines;
        this.customRows = measured.rows;
        this.customWrapped = measured.wrapped;
        this.customStyle = measured.style;
        this.customHeads = measured.heads;
        this.edgeRoomIds = measured.edgeRoomIds;
        this.viewEdgeRoom = measured.viewEdgeRoom;
        this.statusRoomIds = measured.statusRoomIds;
        return measured.metrics;
    }

    /**
     * The custom card measured for the people of a layout (the screen's or an
     * output's), nothing kept. `view`: the photo size of the view's cards
     * (spec 096 §3; an output nobody of which has an avatar: small): a card with
     * an avatar, a photo or the initials (spec 103 K2.1), gets the avatar of a
     * medium or large one.
     */
    private customCardsOf(positions: DrawnPeople, view: CardPhotoSize = this.viewPhotoSize(),
        above: boolean = this.photoAbove()): CustomCardsMeasure {
        const data = DataManager.getData();
        const fields = SettingsManager.getEffectiveCardFields() ?? SettingsManager.getCardFields();
        // The Detailed card shows the whole name on as many rows as it needs (T40), Register and Custom two at most.
        const nameRows = cardNameMaxRows(SettingsManager.getCardDensity());
        // The years under the name say "1841 †" for one presumed dead, as the detailed card.
        const presumed = fields.years ? this.computePresumedDeceased() : null;
        const lines = new Map<PersonId, CardLine[]>();
        const ids: PersonId[] = [];
        const entries = [];
        // A card with pills on its bottom edge (∞ on the left, ⇄ and the sibling
        // order on the right) keeps their room below its text, in either height
        // (index.html .has-edge-room): its lines keep the card's whole width.
        const edgeRoomIds = new Set<PersonId>();
        // The status mark in the bottom-right corner (spec 066 P4 §2): a last line
        // that may reach its height keeps 22px clear of it (the pills' room covers it).
        const statusRoomIds = new Set<PersonId>();
        const signalCtx = this.signalContext();
        const visible = (pid: PersonId) => positions.has(pid);
        let anyBirth = false;
        // The view's largest avatar (a card with a medium or large one): every card of one height is as tall.
        let viewAvatar = CARD_AVATAR_SIZE;
        // No photo on the card (spec 176 K2.1): no card has an avatar, as a placeholder.
        const shown = SettingsManager.getCardPhoto().show;
        let anyAvatar = false;
        this.prepareCrossTreePills(positions.keys(), this.lastCrossTrees);
        for (const id of positions.keys()) {
            const person = DataManager.getPerson(id);
            if (!person) continue;
            const personLines = person.isPlaceholder ? [] : cardLines(person, data, fields);
            lines.set(id, personLines);
            ids.push(id);
            const crossPill = this.hasCrossTreePill(person, this.lastCrossTrees);
            const siblingPill = this.siblingOrderCandidate(id);
            const partnersPill = this.partnersPillOf(id, visible) !== null;
            const pills = crossPill || siblingPill || partnersPill;
            if (pills) edgeRoomIds.add(id);
            // The status mark: unless the pills' room below the text already covers it.
            const statusRoom = personLines.length > 0 && !pills && cardSignalInfo(person, signalCtx).showStatus;
            if (statusRoom) statusRoomIds.add(id);
            // The birth surname under the name (src/person-name.ts): its row never widens the card.
            const birth = birthNoteText(shownNameParts(person, '?').birthNote);
            if (birth) anyBirth = true;
            // The avatar of the view's photo size, a photo or the initials (spec 103 K2.1).
            const avatar = !person.isPlaceholder && shown;
            if (avatar) anyAvatar = true;
            const photo = view !== 'small' && avatar;
            if (photo) viewAvatar = Math.max(viewAvatar, cardAvatarSize(view));
            entries.push({
                name: shownName(person, '?'), avatar, lines: personLines,
                // The avatar above the name (spec 176 K2.2).
                ...(avatar && above ? { above: true } : {}),
                ...(birth ? { birth } : {}),
                ...(photo ? { photo: view } : {}),
                // A whole name on rows ends before the lock of a locked card (index.html, 5px).
                ...(nameRows === 0 && DataManager.isPersonLocked(id) ? { nameReserve: CARD_LOCK_NAME_ROOM } : {}),
                ...(presumed ? { years: cardYears(person, presumed.has(id)) } : {}),
                ...(statusRoom ? { lastLineReserve: CARD_STATUS_MARK_ROOM } : {}),
            });
        }
        // The chosen width's cap (narrow / medium / wide); the poster takes this width too.
        // The date column at most as wide as the language's ordinary dates; a longer date goes its own way.
        const metrics = customCardMetrics(entries, measureCardTexts, fields.widthCap, fields.lines, fields.style,
            cardDateReferences(fields.fullDate));
        const { rows, heights, heads } = customCardRows(entries, metrics, measureCardTexts, fields.lines, fields.style, nameRows);
        const measured = {
            lines, rows, wrapped: fields.lines !== 1, style: fields.style,
            heads: new Map(ids.map((id, i) => [id, heads[i]])), edgeRoomIds, statusRoomIds,
        };
        // A card with pills on its bottom edge needs CARD_EDGE_PILL_ROOM more below its text, so they cover none.
        const withRoom = (h: number, i: number): number => edgeRoomIds.has(ids[i]) ? h + CARD_EDGE_PILL_ROOM : h;
        if (fields.height === 'content') {
            // Each card as tall as its own content; the view's height is its tallest
            // (a band with no card, the CSS default).
            const own = heights.map(withRoom);
            let tallest = CARD_HEAD_HEIGHT;
            for (const h of own) tallest = Math.max(tallest, h);
            return { ...measured, viewEdgeRoom: 0, metrics: { ...metrics, cardHeight: tallest, personHeights: new Map(ids.map((id, i) => [id, own[i]])) } };
        }
        // One height for the view: as tall as the tallest card with its pills' room
        // (a one-row card is as tall as every detail on: it grows when any card has pills).
        const aboveView = above && anyAvatar;
        const plain = customCardViewHeight(fields.on.length, fields.lines, heights, fields.years, anyBirth, viewAvatar, aboveView);
        const cardHeight = fields.lines === 1
            ? plain + (edgeRoomIds.size > 0 ? CARD_EDGE_PILL_ROOM : 0)
            : customCardViewHeight(fields.on.length, fields.lines, heights.map(withRoom), fields.years, anyBirth, viewAvatar, aboveView);
        // The outputs draw no pills: without the room, unless the partner line runs
        // through the card's middle (one row a detail), which then stays there.
        const viewEdgeRoom = fields.lines === 1 ? 0 : cardHeight - plain;
        return { ...measured, viewEdgeRoom, metrics: { ...metrics, cardHeight } };
    }

    /**
     * The Normal cards among `positions` whose name takes more than two rows,
     * with their height (src/card-width.ts normalCardHeights); null: none.
     */
    private normalNameHeights(drawn: DrawnPeople,
        view: CardPhotoSize = this.viewPhotoSize(), above: boolean = this.photoAbove()): Map<PersonId, number> | null {
        return runToEnd(this.normalNameHeightSteps(drawn, view, above));
    }

    private *normalNameHeightSteps(drawn: DrawnPeople,
        view: CardPhotoSize = this.viewPhotoSize(), above: boolean = this.photoAbove()): Generator<void, Map<PersonId, number> | null, void> {
        const names = new Map<PersonId, NormalCardName>();
        let out: Map<PersonId, number> | null = null;
        const measure = (): void => {
            const heights = normalCardHeights(names, measureCardTexts);
            if (heights) out = out ? new Map([...out, ...heights]) : heights;
            names.clear();
        };
        for (const id of drawn.keys()) {
            if (names.size >= NAMES_MEASURED_AT_ONCE) { measure(); yield; }
            const person = DataManager.getPerson(id);
            if (!person) continue;
            const { given, surname } = shownNameParts(person, '?');
            names.set(id, { given, surname, ...this.normalNameColumn(person, view, above) });
        }
        measure();
        return out;
    }

    /**
     * A Normal card's avatar, text column and photo in a view of a photo
     * size (spec 096 §2): in the small view the card as it always was (126 /
     * 168px by the avatar); in a medium or large one the column of that box
     * (src/card-width.ts normalCardTextWidth) and the avatar's size, a photo
     * or the initials alike (spec 103 K2.1).
     */
    private normalNameColumn(person: Person, view: CardPhotoSize,
        above = false): Pick<NormalCardName, 'avatar' | 'textWidth' | 'photo' | 'above'> {
        // No photo on the card (spec 176 K2.1): the column of a card without an avatar.
        const avatar = !person.isPlaceholder && SettingsManager.getCardPhoto().show;
        // The photo above the name (K2.2): the narrower card's whole width, every card that box's height.
        if (above) return { avatar, textWidth: normalCardTextWidth(view, avatar, true), above: view };
        if (view === 'small') return { avatar };
        return { avatar, textWidth: normalCardTextWidth(view, avatar), ...(avatar ? { photo: view } : {}) };
    }

    /** Whether someone laid out has an avatar, a photo or the initials (not a placeholder; spec 096 D3, 103 K2.1). */
    private avatarInView(positions: DrawnPeople): boolean {
        return viewHasAvatar([...positions.keys()].map(id => DataManager.getPerson(id)), SettingsManager.getCardDensity(),
            SettingsManager.getCardPhoto().show);
    }

    /**
     * The photo size the drawn view's cards have (index.html
     * body[data-card-photo]): the chosen one where someone drawn has an
     * avatar, else small (D3); the Compact card never shows one.
     */
    private viewPhotoSize(): CardPhotoSize {
        if (!this.viewHasAvatar || SettingsManager.getCardDensity() === 'compact') return 'small';
        return SettingsManager.getCardPhoto().size;
    }

    /**
     * Whether the drawn view's cards have the photo above the name (spec 176
     * K2.2, index.html body[data-card-photo-place]): chosen, the photo shown,
     * and someone drawn has an avatar (D3); never on the Compact card.
     */
    private photoAbove(): boolean {
        if (!this.viewHasAvatar || SettingsManager.getCardDensity() === 'compact') return false;
        const photo = SettingsManager.getCardPhoto();
        return photo.show && photo.place === 'above';
    }

    /** The custom card's width and date column of the drawn view (null in other densities). */
    getCustomCardMetrics(): CustomCardMetrics | null {
        return this.customMetrics;
    }

    /**
     * The card box the drawn view is laid out with; with the height "by
     * content" each drawn person's own height (personHeights) and the partner
     * line's offset, so the image export draws every card as the screen does.
     */
    getCardBox(): CardBox {
        const { cardWidth, cardHeight, personHeights, spouseLineY } = this.config;
        return { cardWidth, cardHeight, ...(personHeights ? { personHeights } : {}), ...(spouseLineY !== undefined ? { spouseLineY } : {}) };
    }

    /**
     * The card box the image export and the book draw: their own layout's
     * (outputLayout: the screen's when no link is shown), without the room a
     * card measured with pills on its bottom edge keeps (no pills there).
     */
    getPosterCardBox(spacing?: TreeSpacing): CardBox {
        return this.outputLayout(spacing).box;
    }

    /** The custom card's width and columns the image export and the book draw (null in other densities). */
    getPosterCardMetrics(spacing?: TreeSpacing): CustomCardMetrics | null {
        return this.outputLayout(spacing).custom;
    }

    /**
     * The photo on the card the image export draws (spec 096 P2): the size
     * its cards were laid out with (small when nobody it draws has an
     * avatar), the chosen shape, and who was laid out with the avatar of
     * that size: everyone with an avatar, a photo or the initials (spec 103 K2.1).
     */
    getPosterCardPhoto(spacing?: TreeSpacing): {
        size: CardPhotoSize; shape: CardPhotoShape; photoIds: Set<PersonId>; above: boolean; hidden: boolean;
    } {
        const output = this.outputLayout(spacing);
        const photoIds = new Set<PersonId>();
        if (output.photo !== 'small' || output.above) {
            for (const id of output.positions.keys()) {
                const person = DataManager.getPerson(id);
                if (person && !person.isPlaceholder) photoIds.add(id);
            }
        }
        // No photo on the card (spec 176 K2.1); the photo above the name (K2.2).
        const photo = SettingsManager.getCardPhoto();
        return { size: output.photo, shape: photo.shape, photoIds, above: output.above, hidden: !photo.show };
    }

    /** The spacing the current view is laid out with (Settings → Spacing; the fan, timeline and map: normal). */
    getLayoutSpacing(): TreeSpacing {
        return this.config.dense ? 'dense' : 'normal';
    }

    /** A drawn person's card height: its own ("by content"), else the view's. */
    private cardHeightOf(id: PersonId): number {
        return personCardHeight(this.config, id);
    }

    /**
     * The ∞ pill of a card (§5, family view only): before a click the
     * partners of the person's unions without children out of view
     * (hiddenPartnerIds, "▸ ∞ N"), after it the ones it brought ("▾ ∞ N");
     * null without a pill (none of them, a click that drew none, another
     * view). Partners with children come with "▸ children", except on a
     * child shown in place in the standard display, which stands with one
     * partner: there the pill offers every marriage out of view (round 5
     * §36, partnerOffers). An empty "?" stand-in never counts (T11).
     */
    private partnersPillOf(id: PersonId, visible: (pid: PersonId) => boolean):
        { shown: boolean; ids: PersonId[]; offers?: OfferedPartner[]; remaining?: OfferedPartner[] } | null {
        if (this.viewMode !== 'family') return null;
        const data = DataManager.getData();
        if (!data.persons[id] || data.persons[id].isPlaceholder) return null;
        if (this.partnersShownIds.includes(id)) {
            const remaining = this.partnersRemaining(id, visible);
            return { shown: true, ids: this.partnersShownBy(id, visible), ...(remaining.length > 0 ? { remaining } : {}) };
        }
        if (this.partnersUnshowable.has(id)) return null;
        const offers = this.partnerOffers(id, visible);
        return offers.length > 0 ? { shown: false, ids: offers.map(o => o.partnerId), offers } : null;
    }

    /**
     * What a "▸ ∞" of the person offers (offeredPartners): in the standard
     * display, which draws a person with one partner, every marriage whose
     * partner is out of view (round 5 §36 on a child shown in place, round 6
     * §46 everywhere); in the expanded display the marriages without
     * children (the others come with "▸ children"). A marriage a click on
     * its name drew none of is left out (partnerUnionsUnshowable).
     */
    private partnerOffers(id: PersonId, visible: (pid: PersonId) => boolean): OfferedPartner[] {
        return offeredPartners(DataManager.getData(), id, visible, !this.showAllPartnerships)
            .filter(o => !this.partnerUnionsUnshowable.has(o.partnershipId));
    }

    /**
     * The marriages a "▸ ∞" shown one name at a time still offers (round 6
     * §42): the ones its first click offered (partnersOffered) neither shown
     * since nor drawn otherwise, in the order offered.
     */
    private partnersRemaining(id: PersonId, visible: (pid: PersonId) => boolean): OfferedPartner[] {
        const offered = this.partnersOffered.get(id);
        if (!offered) return [];
        const shown = this.partnersShownUnions.get(id) ?? [];
        const left = new Set(offered.filter(u => !shown.includes(u) && !this.partnerUnionsUnshowable.has(u)));
        return offeredPartners(DataManager.getData(), id, visible, true).filter(o => left.has(o.partnershipId));
    }

    /** The partners in view the person's "▸ ∞" brought (its "▾ ∞" names them). */
    private partnersShownBy(id: PersonId, visible: (pid: PersonId) => boolean): PersonId[] {
        const data = DataManager.getData();
        const brought = this.partnersBroughtIn.get(id);
        const unions = this.partnersShownUnions.get(id);
        const ids = unions
            ? unions.flatMap(u => {
                const union = data.partnerships[u];
                return union ? [union.person1Id === id ? union.person2Id : union.person1Id] : [];
            })
            : partnerIdsShownInPlace(data, id);
        return ids.filter(q => visible(q) && !!brought?.has(q));
    }

    /**
     * Match the people of these cards to the other trees at once (one
     * matching pass for all of them, cached): asked card by card, each would
     * work out every tree's surname rules again.
     */
    private prepareCrossTreePills(ids: Iterable<PersonId>, crossTrees: Map<TreeId, { name: string; data: StromData }> | null): void {
        const treeId = DataManager.getCurrentTreeId();
        if (!crossTrees || !treeId) return;
        const persons: Person[] = [];
        for (const id of ids) {
            const person = DataManager.getPerson(id);
            if (person) persons.push(person);
        }
        CrossTree.prepareCrossTreeMatches(treeId, persons, crossTrees);
    }

    /** The card carries the ⇄ pill (the person is in other trees too) on its bottom-right edge. */
    private hasCrossTreePill(person: Person, crossTrees: Map<TreeId, { name: string; data: StromData }> | null): boolean {
        const treeId = DataManager.getCurrentTreeId();
        return !!crossTrees && !!treeId && !person.isPlaceholder
            && CrossTree.findCrossTreeMatches(treeId, person, crossTrees).length > 0;
    }

    // ============= Focus Mode Methods =============

    /**
     * Find a default focus person when none is set.
     * Uses getStartupFocus which handles the defaultPersonId setting
     * Fallback: first person in data
     */
    private findDefaultFocusPerson(): PersonId | null {
        const persons = DataManager.getAllPersons();
        if (persons.length === 0) return null;

        // Use getStartupFocus to respect the tree's defaultPersonId setting
        const startupFocus = DataManager.getStartupFocus();
        if (startupFocus) {
            return startupFocus.personId;
        }

        // Fallback to first person
        return persons[0].id;
    }

    /**
     * Restore focus from tree data based on default person setting
     * Called during initialization and after tree switch to restore user's position
     */
    restoreFromSession(): void {
        // Tree load/switch/startup: the focus that follows is programmatic,
        // not user navigation, so history starts empty for the new tree.
        this.resetFocusHistory();
        this.resetChildrenShown();
        // Restore the per-tree display view mode on tree switch / startup.
        this.loadViewModeForCurrentTree();

        // A reload in this tab keeps the tree, the view and the person (1101);
        // only the first tree load after the page start may use it. A
        // satellite window's copy of its opener's point is not its own.
        const reload = DataManager.isWindowCopy() ? null : takeReloadPoint();

        const persons = DataManager.getAllPersons();

        if (persons.length === 0) {
            this.focusPersonId = null;
            rememberOpenedFocus(null);
            return;
        }

        if (this.applyReloadPoint(reload)) {
            this.recordReload();
            // "Last focused" leads ⌂ to the person the tree opened on (spec 111 §5).
            rememberOpenedFocus(this.focusPersonId);
            return;
        }

        // Get startup focus based on tree's defaultPersonId setting
        const startupFocus = DataManager.getStartupFocus();

        if (startupFocus) {
            // Use the specified person (and optionally saved depths)
            this.focusPersonId = startupFocus.personId;
            if (startupFocus.depthUp !== undefined) {
                this.focusDepthUp = startupFocus.depthUp;
            } else {
                const maxGen = this.maxGenerations(this.focusPersonId);
                this.focusDepthUp = maxGen.up;
            }
            if (startupFocus.depthDown !== undefined) {
                this.focusDepthDown = startupFocus.depthDown;
            } else {
                const maxGen = this.maxGenerations(this.focusPersonId);
                this.focusDepthDown = maxGen.down;
            }
        } else {
            // Fall back to first person
            this.focusPersonId = this.findDefaultFocusPerson();
            if (this.focusPersonId) {
                const maxGen = this.maxGenerations(this.focusPersonId);
                this.focusDepthUp = maxGen.up;
                this.focusDepthDown = maxGen.down;
            }
        }
        // What a load opens is what a reload keeps until the work moves on.
        this.recordReload();
        rememberOpenedFocus(this.focusPersonId);
    }

    // Public Focus Mode API
    /**
     * `reveal`: instead of centring the focused card after the render, call
     * this (it moves the view itself). Resolves once drawn and placed.
     * `agent`: a jump that follows the research agent (spec 097 §4) — not a
     * choice of a person, so the other windows do not take it as a selection.
     * `history: 'replace'`: the step takes the place of the last one (a run
     * of centres chosen in another window, spec 110 §2): the view it leaves
     * is not kept, Back goes to the view before the run.
     */
    setFocus(personId: PersonId | null, saveToData = true, reveal?: (id: PersonId) => void, opts: { agent?: boolean; history?: 'push' | 'replace' } = {}): Promise<void> {
        // Always have a focus person
        // If null is passed, find a default person
        if (!personId) {
            personId = this.findDefaultFocusPerson();
        }
        // A focus is shown on the Timeline again (its chip's × hid it, spec 128 §6).
        this.timelineFocusShown = true;
        // A new focus ends the confirmation of the previous one (§2)
        hideFocusToast();

        // View history (browser back/forward): a NORMAL navigation pushes the
        // previous view (focus + children shown) and clears the forward stack.
        // History is reset explicitly by resetFocusHistory() on tree
        // load/switch (not inferred here) — that avoids counting the
        // programmatic focus a load performs, while still counting the user's
        // very first click. goBack/goForward set suppressHistoryPush so they
        // can manage the stacks themselves.
        if (!this.suppressHistoryPush && opts.history !== 'replace' && this.focusPersonId && personId
            && this.focusPersonId !== personId) {
            const before = this.currentHistoryEntry();
            this.pushHistoryStep(before && { ...before, leftView: this.historyTransform() });
        }

        // Children shown in place belong to the view they were shown in
        // (a focus from the history brings back the ones it had)
        const focusChanged = this.focusPersonId !== personId;
        if (focusChanged) this.resetChildrenShown();
        const pendingShown = this.pendingShown;
        this.pendingShown = null;
        if (pendingShown && this.viewMode === 'family') this.applyShownSnapshot(pendingShown);
        this.focusPersonId = personId;
        // Other windows follow the person chosen here (spec 079 §2); a jump after the agent says so (spec 097 §4).
        if (focusChanged && personId && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('strom:focus-changed', { detail: opts.agent ? { personId, agent: true } : { personId } }));
        }

        // Set default depth to max available when focusing on a new person
        if (personId) {
            const maxGen = this.maxGenerations(personId);
            this.focusDepthUp = maxGen.up;
            this.focusDepthDown = maxGen.down;

            // Save to tree data if setting is LAST_FOCUSED (this DOES export)
            if (saveToData) {
                DataManager.saveLastFocus(personId, this.focusDepthUp, this.focusDepthDown);
            }
            this.recordReload();
        }

        // Render async, then center once cards are in DOM. The descendants
        // chart fits the whole chart instead (focus sits at its top edge).
        const focusId = personId;
        return this.renderToEnd().then(() => {
            this.updateFocusUI();
            if (this.viewMode === 'descendants') {
                this.centerForViewMode();
            } else if (focusId && reveal) {
                reveal(focusId);
            } else if (focusId) {
                ZoomPan.centerOnPerson(focusId);
            }
        });
    }

    // ==================== CHILDREN SHOWN IN PLACE ====================

    private childrenShownSet(): ReadonlySet<PersonId> {
        return new Set(this.childrenShownIds);
    }

    /** A new view (focus, view mode, tree): no children shown in place. */
    private resetChildrenShown(): void {
        this.childrenShownIds = [];
        this.childrenVisibleBefore.clear();
        this.childrenUnshowable.clear();
        this.childrenBroughtIn.clear();
        this.siblingsShownFor.clear();
        this.bulkShownFor.clear();
        this.childrenShownDrift.clear();
        this.childrenZoom.clear();
        this.childrenAnchorScreen.clear();
        this.parentsShownIds = [];
        this.parentsBroughtIn.clear();
        this.parentsWithSiblings.clear();
        this.parentsUnshowable.clear();
        this.parentsZoom.clear();
        this.parentsAnchorScreen.clear();
        this.partnersShownIds = [];
        this.partnersBroughtIn.clear();
        this.partnersUnshowable.clear();
        this.partnersZoom.clear();
        this.partnersAnchorScreen.clear();
        this.partnersShownUnions.clear();
        this.partnersOffered.clear();
        this.partnerUnionsUnshowable.clear();
    }

    /**
     * Parents shown beyond the depth that the view now draws without it
     * (a higher ancestor depth: the layout extended nobody for them,
     * LayoutResult.extraDepthDrawn; or the person left the view): their
     * "▾ parents" and its step go, the parents stay as the depth draws them.
     * The children shown in place stay (the siblings shown with the parents
     * keep their "▾ siblings", §1). The layout is the same with or without
     * them, so the cards are drawn from this render's state.
     */
    private pruneParentsShown(drawn: readonly PersonId[]): void {
        const keep = new Set(drawn);
        const gone = this.parentsShownIds.filter(id => !keep.has(id));
        if (gone.length === 0) return;
        this.parentsShownIds = this.parentsShownIds.filter(id => keep.has(id));
        for (const id of gone) {
            this.parentsBroughtIn.delete(id);
            this.parentsWithSiblings.delete(id);
            this.parentsZoom.delete(id);
            this.parentsAnchorScreen.delete(id);
        }
    }

    /** Whether the view shows anyone's children, parents or other partners in place. */
    private anyShown(): boolean {
        return this.childrenShownIds.length > 0 || this.parentsShownIds.length > 0 || this.partnersShownIds.length > 0;
    }

    /** What the tabs need to know about the children shown in place (hiddenRelativesTabs). */
    private shownChildrenContext(): ShownChildrenContext {
        const drops = this.dropIds();
        return {
            visibleBefore: pid => this.childrenVisibleBefore.get(pid), hangsOnLine: id => drops.has(id), parentsFolded: id => this.foldedFor.has(id),
            atDepthEdge: id => this.viewMode === 'family' && this.depthEdge.has(id) && !this.parentsUnshowable.has(id),
            parentsShown: id => this.parentsShownIds.includes(id) && !this.parentsWithSiblings.has(id),
        };
    }

    /**
     * "Hide others" of the window's selection (spec 098 §8): the tree laid
     * out anew from these people alone (the focus always with them,
     * PipelineInput.personFilter), in Family and Descendants; null: everyone.
     * The tabs of hidden relatives and children and siblings at once count
     * only these people (tabInView). `fan`: in the Fan too, the sectors of
     * the others left as empty outlines in their places (a selection of
     * ancestors, §11b). `reach`: the paths that join the selection to the
     * focus (spec 189 K1.13 §1.2): the Family view shows them in place for
     * the layout alone (PipelineInput.filterReach; nothing is kept in the
     * children or parents shown, so switching the filter off brings back the
     * view as it was). `quiet`: kept for the layout about to run, nothing
     * drawn for it.
     */
    setPersonFilter(ids: ReadonlySet<PersonId> | null, opts: { fan?: boolean; reach?: SelectionReach | null; quiet?: boolean } = {}): void {
        const before = this.personFilter;
        const fan = !!ids && !!opts.fan;
        const fanBefore = this.personFilterFan;
        this.personFilterFan = fan;
        const reach = ids && opts.reach ? opts.reach : null;
        const reachBefore = this.personFilterReach;
        this.personFilterReach = reach;
        const same = before === ids || (!!before && !!ids && before.size === ids.size && [...ids].every(id => before.has(id)));
        if (same && sameReach(reach, reachBefore)) {
            if (fan !== fanBefore && this.viewMode === 'fan') this.fanView?.redraw();
            return;
        }
        this.personFilter = ids ? new Set(ids) : null;
        // Quiet: the layout about to run takes it (renderInternal's syncSelectionReach)
        if (opts.quiet) return;
        if (this.viewMode === 'family' || this.viewMode === 'descendants') this.filterRendering = this.renderForFilter();
        else if (this.viewMode === 'fan' && (fan || fanBefore)) this.fanView?.redraw();
    }

    /** The drawing of the last change of the filter (restoreHideOthers waits for it). */
    private filterRendering: Promise<void> | null = null;

    /** The people whose sectors the Fan keeps under "Hide others" (§11b); null: all. */
    private fanKeepOnly(): ReadonlySet<PersonId> | null {
        return this.personFilterFan && this.personFilter ? this.personFilter : null;
    }

    /** The Fan's "Hide others" set for an output of the view (the poster draws as the screen does); null: all. */
    getFanKeepOnly(): ReadonlySet<PersonId> | null {
        return this.fanKeepOnly();
    }

    /**
     * Laid out anew for "Hide others": the card nearest the screen's middle
     * stays in its place when it is still drawn, else the focus (always
     * drawn); the zoom does not change. Then no card under the selection's
     * pill (the rows laid out anew may reach under it; the least pan).
     */
    private async renderForFilter(): Promise<void> {
        const kept = (id: PersonId): boolean => !this.personFilter || this.personFilter.has(id) || id === this.focusPersonId;
        const near = this.viewAnchorCard();
        const focus = this.focusPersonId && this.positions.has(this.focusPersonId) ? this.focusPersonId : null;
        const anchorId = near && kept(near) ? near : focus;
        const box = anchorId ? this.cardBox(anchorId) : null;
        const beforeAll = new Map(this.positions);
        await this.renderInternal();
        if (anchorId && box && this.positions.has(anchorId)) {
            this.keepCardInPlace(anchorId, beforeAll, false, { w: box.right - box.left, h: box.bottom - box.top });
            ZoomPan.keepCardsClearOfPills(anchorId);
        } else if (beforeAll.size > 0) this.centerForViewMode();
    }

    getPersonFilter(): ReadonlySet<PersonId> | null {
        return this.personFilter;
    }

    /** The filter of "Hide others" applies to this view. */
    private personFilterOn(): boolean {
        return !!this.personFilter && (this.viewMode === 'family' || this.viewMode === 'descendants');
    }

    /** Left out by "Hide others": not of the selection (the focus never). */
    private filteredOut(id: PersonId): boolean {
        return this.personFilterOn() && !this.personFilter!.has(id) && id !== this.focusPersonId;
    }

    /**
     * Drawn, or left out by "Hide others" (spec 098 §8): a relative not of the
     * selection is no hidden relative, so the tabs on the cards and children
     * and siblings at once count only the selection's people.
     */
    private readonly tabInView = (id: PersonId): boolean => this.positions.has(id) || this.filteredOut(id);

    /** The hidden-relatives tabs of a drawn card in this view (hiddenRelativesTabs). */
    private relativesTabs(id: PersonId, unionChildIds: ReadonlySet<PersonId>): HiddenRelativesTab[] {
        return hiddenRelativesTabs(DataManager.getData(), id, this.tabInView, unionChildIds,
            this.childrenShownSet(), this.childrenUnshowable, this.shownChildrenContext());
    }

    /** The siblings tab of a drawn card in the family view (siblingsTabState), or null. */
    private siblingsTab(personId: PersonId): SiblingsTabState | null {
        if (this.viewMode !== 'family' || !this.positions.has(personId)) return null;
        const data = DataManager.getData();
        return siblingsTabState(data, personId, this.tabInView, unionChildIdSet(data),
            this.childrenShownSet(), this.childrenUnshowable, this.shownChildrenContext());
    }

    /** Whether the family view shows the person's siblings in place: all of them, through the parents' children ("▾ siblings"). */
    isSiblingsShown(personId: PersonId): boolean {
        return this.siblingsTab(personId)?.kind === 'siblingsShown';
    }

    /** Whether the person's card offers the siblings tab in place (a parent in view): "▸ siblings" or "▾ siblings". */
    canToggleSiblings(personId: PersonId): boolean {
        const kind = this.siblingsTab(personId)?.kind;
        return kind === 'siblingsHere' || kind === 'siblingsShown';
    }

    /** How many siblings "▸ siblings" would show in place (0: none to show). */
    siblingsToShowCount(personId: PersonId): number {
        const tab = this.siblingsTab(personId);
        return tab?.kind === 'siblingsHere' ? tab.promised.length : 0;
    }

    /** The parents in view whose children show the person's siblings in place (the "▾ siblings" bubble and sheet). */
    siblingsShownParents(personId: PersonId): PersonId[] {
        return (DataManager.getPerson(personId)?.parentIds ?? []).filter(q => this.childrenShownIds.includes(q));
    }

    /**
     * Show the person's siblings in place — the children of the parents in
     * view, of every marriage, in one step (the parents' "▸ children"; the
     * person's card keeps its place) — or hide them again: the parents'
     * children shown, whichever click showed them.
     */
    async toggleSiblingsShown(personId: PersonId): Promise<void> {
        const tab = this.siblingsTab(personId);
        if (tab?.kind === 'siblingsShown') {
            await this.closeChildrenShown(this.siblingsShownParents(personId), personId);
            return;
        }
        if (tab?.kind !== 'siblingsHere') return;
        // An ancestor at the edge of the depth: the parents come into view with their children (§4)
        if (tab.beyondDepth) await this.showParentsOf(personId, true);
        else await this.showChildrenOf(tab.parents, personId, personId);
    }

    // ---------- §4 parents shown in place beyond the depth ----------

    /** The parents tab in place of a drawn card in the family view: "▸ parents" (parentsHere), "▾ parents" (parentsShown) or null. */
    private parentsTab(personId: PersonId): 'parentsHere' | 'parentsShown' | null {
        if (this.viewMode !== 'family' || !this.positions.has(personId)) return null;
        const tabs = this.relativesTabs(personId, unionChildIdSet(DataManager.getData()));
        return tabs.includes('parentsShown') ? 'parentsShown' : tabs.includes('parentsHere') ? 'parentsHere' : null;
    }

    /** Whether the family view shows the person's parents in place beyond the depth by the person's "▸ parents" ("▾ parents"). */
    isParentsShown(personId: PersonId): boolean {
        return this.parentsTab(personId) === 'parentsShown';
    }

    /** Whether the person's card offers the parents tab in place (an ancestor at the edge of the depth): "▸ parents" or "▾ parents". */
    canToggleParents(personId: PersonId): boolean {
        return this.parentsTab(personId) !== null;
    }

    /** The person's parents in view while their "▾ parents" shows them (its bubble and the sheet). */
    shownParentsOf(personId: PersonId): PersonId[] {
        return (DataManager.getPerson(personId)?.parentIds ?? []).filter(q => this.positions.has(q) && !DataManager.getPerson(q)?.isPlaceholder);
    }

    /**
     * Show the parents of an ancestor at the edge of the depth in place (one
     * generation more above that branch alone; the person's card keeps its
     * place, one step back), or hide them again with what they brought.
     */
    async toggleParentsShown(personId: PersonId): Promise<void> {
        const tab = this.parentsTab(personId);
        if (tab === 'parentsShown') await this.closeShown([], [personId], personId);
        else if (tab === 'parentsHere') await this.showParentsOf(personId, false);
    }

    /**
     * Show the parents of `personId` beyond the depth in one render and one
     * step of the history (PipelineInput.extraDepthFor); `withSiblings`: the
     * person's "▸ siblings" — their children too in the same step
     * (expandChildrenOf, closed together, siblingsShownFor). The card keeps
     * its place on the screen. A click that draws none of the parents gives
     * the view back and leaves the tab out (parentsUnshowable); a parent
     * whose children it promised none of is left out of the children shown
     * (childrenUnshowable). After the transition the new cards glow.
     */
    private async showParentsOf(personId: PersonId, withSiblings: boolean): Promise<void> {
        this.finishChildrenTransition();
        const historyBefore = this.currentHistoryEntry();
        const scene = this.captureChildrenScene();
        const data = DataManager.getData();
        const beforeAll = new Map(this.positions);
        const screenBefore = this.cardScreenCenter(personId);
        const inView = this.tabInView;
        const parents = (data.persons[personId]?.parentIds ?? []).filter(q => !!data.persons[q] && !data.persons[q].isPlaceholder);
        const promised = new Map(parents.map(q => [q, hiddenChildIds(data, q, inView).filter(id => id !== personId)] as const));
        const visible = new Map(parents.map(q => [q, new Set((data.persons[q]?.childIds ?? []).filter(inView))] as const));
        this.parentsShownIds = [...this.parentsShownIds, personId];
        this.shownStepBefore = beforeAll;
        if (withSiblings) {
            this.parentsWithSiblings.add(personId);
            this.childrenShownIds = [...this.childrenShownIds, ...parents];
            for (const q of parents) this.childrenVisibleBefore.set(q, visible.get(q)!);
            this.siblingsShownFor.set(personId, [...parents]);
        }
        await this.renderInternal();
        const drawn = parents.some(inView);
        const failed = withSiblings ? parents.filter(q => !drawn || !promised.get(q)!.some(inView)) : [];
        if (failed.length > 0) {
            this.childrenShownIds = this.childrenShownIds.filter(id => !failed.includes(id));
            for (const q of failed) {
                this.childrenVisibleBefore.delete(q);
                if (drawn) this.childrenUnshowable.add(q);
            }
            const kept = parents.filter(q => !failed.includes(q));
            if (kept.length > 0) this.siblingsShownFor.set(personId, kept);
            else {
                this.siblingsShownFor.delete(personId);
                this.parentsWithSiblings.delete(personId);
            }
        }
        if (!drawn) {
            this.parentsShownIds = this.parentsShownIds.filter(id => id !== personId);
            this.parentsWithSiblings.delete(personId);
            this.parentsUnshowable.add(personId);
        }
        if (failed.length > 0 || !drawn) {
            if (!drawn) this.shownStepBefore = null;
            await this.renderInternal();
            if (!drawn) {
                this.keepCardInPlace(personId, beforeAll, false);
                return;
            }
        }
        if (historyBefore) this.pushHistoryStep({ ...historyBefore, anchorId: personId });
        const broughtIn = new Set([...this.positions.keys()].filter(id => !beforeAll.has(id)));
        this.parentsBroughtIn.set(personId, broughtIn);
        this.shownStepBefore = null;
        const shown = withSiblings ? parents.filter(q => this.childrenShownIds.includes(q)) : [];
        for (const q of shown) this.childrenBroughtIn.set(q, broughtIn);
        if (screenBefore) this.parentsAnchorScreen.set(personId, screenBefore);
        const shift = this.keepCardInPlace(personId, beforeAll, false);
        // §5: zoom out around the card as far as the new cards need (desktop)
        const scaleBefore = ZoomPan.getScale();
        const zoomTo = this.childrenZoomOut(personId, [...broughtIn]);
        if (zoomTo !== null) this.parentsZoom.set(personId, { before: scaleBefore, after: zoomTo });
        const glow = () => this.glowParents(personId, shown);
        this.playChildrenTransition(scene, 'open', personId, shift, this.parentsInvolved(personId, broughtIn), zoomTo, glow);
    }

    /** The person's other partners in view while their "▾ ∞" shows them (the ones its click brought). */
    shownPartnersOf(personId: PersonId): PersonId[] {
        return this.partnersShownBy(personId, q => this.positions.has(q));
    }

    /** Whether the person's "▸ ∞" showed a marriage with children here (its partner came with the children, round 5 §36, round 6 §46). */
    private partnersShowedChildren(personId: PersonId): boolean {
        const data = DataManager.getData();
        return (this.partnersShownUnions.get(personId) ?? []).some(u => (data.partnerships[u]?.childIds.length ?? 0) > 0);
    }

    /** Whether the view shows the person's other partners in place ("▾ ∞"). */
    isPartnersShown(personId: PersonId): boolean {
        return this.partnersShownIds.includes(personId);
    }

    /**
     * The marriages a "▸ ∞" of the person would show: before its first
     * click what it offers (partnerOffers; none outside the family view or
     * after a click that drew none), after a click on one name the rest
     * (partnersRemaining, round 6 §42).
     */
    private partnersToShow(personId: PersonId): OfferedPartner[] {
        if (this.viewMode !== 'family') return [];
        const inView = this.tabInView;
        if (this.partnersShownIds.includes(personId)) return this.partnersRemaining(personId, inView);
        if (this.partnersUnshowable.has(personId)) return [];
        return this.partnerOffers(personId, inView);
    }

    /**
     * The "▸ ∞" pill (§5): show the person's other partners (of unions
     * without children; in the standard display every marriage, round 5
     * §36, round 6 §46) in place, as further marriages beside the card, or
     * hide them again with what they brought. After a click on one name
     * (round 6 §42) the pill shows the rest while any is left ("▸ ∞ n"),
     * then hides them all.
     */
    async togglePartnersShown(personId: PersonId): Promise<void> {
        const rest = this.partnersToShow(personId);
        if (rest.length > 0) await this.showPartnersOf(personId);
        else if (this.partnersShownIds.includes(personId)) await this.closeShown([], [], personId, false, [personId]);
    }

    /**
     * A name in the "▸ ∞" bubble (round 6 §42): show only that marriage —
     * the partner with the marriage's children (on a child shown in place in
     * the standard display in place of the partner the child stood with, as
     * the pill does), a partner without children beside the card. One step
     * of the history, as the pill's; the pill then offers the rest.
     */
    async showPartnerHere(personId: PersonId, partnershipId: PartnershipId): Promise<void> {
        if (!this.partnersToShow(personId).some(o => o.partnershipId === partnershipId)) return;
        await this.showPartnersOf(personId, partnershipId);
    }

    /**
     * The names the person menu's "∞ Other partners" offers (round 7 §50):
     * the ones the card's "▸ ∞" bubble offers as buttons (partnersToShow) —
     * before a click every marriage the pill shows, after a click on one
     * name the rest — each with the count of the marriage's children; none
     * when the card has no such pill.
     */
    partnersMenuOffers(personId: PersonId): OfferedPartner[] {
        if (!this.positions.has(personId)) return [];
        return this.partnersToShow(personId).filter(o => DataManager.getPerson(o.partnerId) !== null);
    }

    /**
     * Show the other partners of `personId` in one render and one step of
     * the history (PipelineInput.showPartnersOf): the card keeps its place
     * on the screen, the partners carry the hatch of the cards shown here
     * and glow for a moment. A click that draws none of them gives the view
     * back and leaves the pill out (partnersUnshowable). With a marriage
     * with children among the offered ones (round 5 §36) the step goes by
     * its unions (PipelineInput.showPartnerUnions): such a partner comes
     * with the children, as "▸ children" brings that marriage, and takes
     * the place of the partner the child stood with.
     *
     * `only` (a name in the bubble, round 6 §42): that marriage alone, by
     * its union; the marriages offered are kept (partnersOffered) and a
     * later click on the pill or a name adds the rest to the same
     * expansion, as a step of its own (its cards join the ones brought, the
     * zoom and the card's place before the first click stay).
     */
    private async showPartnersOf(personId: PersonId, only: PartnershipId | null = null): Promise<void> {
        this.finishChildrenTransition();
        const historyBefore = this.currentHistoryEntry();
        const scene = this.captureChildrenScene();
        const beforeAll = new Map(this.positions);
        const screenBefore = this.cardScreenCenter(personId);
        const adding = this.partnersShownIds.includes(personId);
        const offers = this.partnersToShow(personId);
        const picked = only ? offers.filter(o => o.partnershipId === only) : offers;
        const promised = picked.map(o => o.partnerId);
        const unionsBefore = this.partnersShownUnions.get(personId);
        const broughtBefore = this.partnersBroughtIn.get(personId) ?? new Set<PersonId>();
        // By the unions: a marriage with children among the offered (round 5 §36), one name, or the rest after one
        const byUnions = adding || only !== null || offers.some(o => o.childCount > 0);
        if (byUnions) {
            if (!adding) this.partnersOffered.set(personId, offers.map(o => o.partnershipId));
            this.partnersShownUnions.set(personId, [...(unionsBefore ?? []), ...picked.map(o => o.partnershipId)]);
        }
        if (!adding) this.partnersShownIds = [...this.partnersShownIds, personId];
        // The partners promised carry the hatch from the first render (the cards brought in replace them below)
        this.partnersBroughtIn.set(personId, new Set([...broughtBefore, ...promised]));
        this.shownStepBefore = beforeAll;
        await this.renderInternal();
        if (!promised.some(id => this.positions.has(id))) {
            this.shownStepBefore = null;
            if (adding) {
                this.partnersBroughtIn.set(personId, broughtBefore);
                if (unionsBefore) this.partnersShownUnions.set(personId, unionsBefore);
            } else {
                this.partnersBroughtIn.delete(personId);
                this.partnersShownUnions.delete(personId);
                this.partnersOffered.delete(personId);
                this.partnersShownIds = this.partnersShownIds.filter(id => id !== personId);
            }
            // The safety net: the marriages picked (the person's whole pill after a click on it)
            if (adding || only !== null) for (const o of picked) this.partnerUnionsUnshowable.add(o.partnershipId);
            else this.partnersUnshowable.add(personId);
            await this.renderInternal();
            this.keepCardInPlace(personId, beforeAll, false);
            return;
        }
        if (historyBefore) this.pushHistoryStep({ ...historyBefore, anchorId: personId });
        const broughtIn = new Set([...broughtBefore, ...[...this.positions.keys()].filter(id => !beforeAll.has(id))]);
        this.partnersBroughtIn.set(personId, broughtIn);
        this.shownStepBefore = null;
        if (screenBefore && !adding) this.partnersAnchorScreen.set(personId, screenBefore);
        const shift = this.keepCardInPlace(personId, beforeAll, false);
        const scaleBefore = ZoomPan.getScale();
        const zoomTo = this.childrenZoomOut(personId, [...broughtIn]);
        if (zoomTo !== null) {
            const first = adding ? this.partnersZoom.get(personId) : undefined;
            this.partnersZoom.set(personId, { before: first?.before ?? scaleBefore, after: zoomTo });
        }
        const glow = () => this.highlightCards(this.shownPartnersOf(personId), CHILDREN_GLOW_MS);
        this.playChildrenTransition(scene, 'open', personId, shift, new Map([[personId, broughtIn]]), zoomTo, glow);
    }

    /** For the transition of a parents step: each parent of the person with the cards the step brought (they grow out of the parents' stem). */
    private parentsInvolved(personId: PersonId, broughtIn: ReadonlySet<PersonId>): Map<PersonId, ReadonlySet<PersonId>> {
        return new Map((DataManager.getPerson(personId)?.parentIds ?? []).map(q => [q, broughtIn] as const));
    }

    /**
     * After a click that showed the person's parents: the parents glow for a
     * moment with the person's active tab ("▾ parents"); with their children
     * shown in the same step (`withChildren`) as after the siblings tab.
     */
    private glowParents(personId: PersonId, withChildren: readonly PersonId[]): void {
        this.highlightCards(this.shownParentsOf(personId), CHILDREN_GLOW_MS);
        if (withChildren.length > 0) {
            this.glowShown(withChildren, personId);
            return;
        }
        const tab = this.cardElement(personId)?.querySelector<HTMLElement>('.branch-tab.parents-tab.active');
        if (!tab) return;
        tab.classList.add('tab-glow-anim');
        void tab.offsetWidth;
        tab.classList.add('tab-glow');
        setTimeout(() => tab.classList.remove('tab-glow'), CHILDREN_GLOW_MS);
    }

    /** Whether the family view shows the person's children in place (the children tab). */
    isChildrenShown(personId: PersonId): boolean {
        return this.childrenShownIds.includes(personId);
    }

    /**
     * Whether the person's card offers the children tab: the family view,
     * the person drawn, their children shown in place or any of them out of
     * view (unless a click drew none of them in this view).
     */
    canToggleChildren(personId: PersonId): boolean {
        if (this.viewMode !== 'family' || !this.positions.has(personId)) return false;
        if (this.isChildrenShown(personId)) return true;
        return !this.childrenUnshowable.has(personId)
            && hiddenChildIds(DataManager.getData(), personId, this.tabInView).length > 0;
    }

    /**
     * Show the person's children in place, or hide the shown ones again. The
     * focus, depth and zoom stay; the person's card keeps its place on the
     * screen. Hiding lays the view out as it was before (with the expansions
     * of the children it brought into view, closeChildrenShown). A click that
     * draws none of the children it promised gives the view back and leaves
     * the tab out (the safety net, childrenUnshowable). After a click that
     * shows them, the person's children in view glow for a moment.
     */
    async toggleChildrenShown(personId: PersonId): Promise<void> {
        if (this.isChildrenShown(personId)) {
            await this.closeChildrenShown([personId], personId);
            return;
        }
        await this.showChildrenOf([personId], personId, null);
    }

    /**
     * Show the children of `parents` in place in one render and one step of
     * the history (the children tab: one person; the siblings tab: the
     * parents in view, `siblingsOf` the person whose tab it is). `anchorId`'s
     * card keeps its place on the screen. A parent whose click draws none of
     * the children it promised is left out again (the safety net,
     * childrenUnshowable); when none is left, the view comes back and no
     * step is made. After the transition the children in view glow.
     * `bulk` (children and siblings at once, showBulkFamily): the parents
     * make that one step; the zoom stays, and each parent keeps the cards
     * its own children brought (it closes alone).
     */
    private async showChildrenOf(parents: readonly PersonId[], anchorId: PersonId, siblingsOf: PersonId | null,
        bulk: BulkStep | null = null): Promise<void> {
        this.finishChildrenTransition();
        const historyBefore = this.currentHistoryEntry();
        const scene = this.captureChildrenScene();
        const data = DataManager.getData();
        const beforeAll = new Map(this.positions);
        const screenBefore = new Map(parents.map(q => [q, this.cardScreenCenter(q)] as const));
        const inView = this.tabInView;
        const promised = new Map(parents.map(q => [q, hiddenChildIds(data, q, inView)] as const));
        const visible = new Map(parents.map(q => [q, new Set((data.persons[q]?.childIds ?? []).filter(inView))] as const));
        this.childrenShownIds = [...this.childrenShownIds, ...parents];
        for (const q of parents) this.childrenVisibleBefore.set(q, visible.get(q)!);
        // One step (the focus bar's count) from the first render on
        if (siblingsOf) this.siblingsShownFor.set(siblingsOf, [...parents]);
        if (bulk) for (const q of parents) this.bulkShownFor.set(q, bulk);
        this.shownStepBefore = beforeAll;
        await this.renderInternal();
        const failed = parents.filter(q => !promised.get(q)!.some(inView));
        const shown = parents.filter(q => !failed.includes(q));
        if (failed.length > 0) {
            this.childrenShownIds = this.childrenShownIds.filter(id => !failed.includes(id));
            for (const q of failed) {
                this.childrenVisibleBefore.delete(q);
                this.childrenUnshowable.add(q);
                this.bulkShownFor.delete(q);
            }
            if (siblingsOf && shown.length > 0) this.siblingsShownFor.set(siblingsOf, shown);
            else if (siblingsOf) this.siblingsShownFor.delete(siblingsOf);
            // The step stands whole with what the rest of it shows (bulkStepOf)
            if (bulk && shown.length > 0) {
                const rest: BulkStep = { ...bulk, added: bulkKeysShown(data, bulk.added, new Set(shown)) };
                for (const q of shown) this.bulkShownFor.set(q, rest);
            }
            if (shown.length === 0) this.shownStepBefore = null;
            await this.renderInternal();
            if (shown.length === 0) {
                this.keepCardInPlace(anchorId, beforeAll, false);
                return;
            }
        }
        // A step of the history (the safety net above showed nothing: no step)
        if (historyBefore) this.pushHistoryStep({ ...historyBefore, anchorId });
        const broughtIn = new Set([...this.positions.keys()].filter(id => !beforeAll.has(id)));
        this.shownStepBefore = null;
        const ownBroughtIn = bulk ? bulkBroughtInByParent(data, shown, broughtIn) : null;
        for (const q of shown) {
            this.childrenBroughtIn.set(q, ownBroughtIn?.get(q) ?? broughtIn);
            const at = screenBefore.get(q);
            if (at) this.childrenAnchorScreen.set(q, at);
        }
        const shift = this.keepCardInPlace(anchorId, beforeAll, false);
        // §5: zoom out around the card as far as the new children need (desktop); never for a bulk step
        const scaleBefore = ZoomPan.getScale();
        const kids = shown.flatMap(q => newlyShownChildIds(data, q, inView, visible.get(q)!)).filter(id => id !== anchorId);
        const zoomTo = bulk ? null : this.childrenZoomOut(anchorId, kids);
        if (zoomTo !== null) this.childrenZoom.set(shown[0], { before: scaleBefore, after: zoomTo });
        // §6: the children in view, of every marriage, glow once the cards stand (§1: and the active tabs)
        const glow = () => this.glowShown(shown, siblingsOf);
        this.playChildrenTransition(scene, 'open', anchorId, shift, new Map(shown.map(q => [q, ownBroughtIn?.get(q) ?? broughtIn] as const)), zoomTo, glow);
    }

    // ---------- children and siblings at once (src/bulk-family.ts) ----------

    /** The depth a bulk step belongs to (BulkStep.depth). */
    private bulkDepthKey(): string {
        return `${this.focusDepthUp}/${this.focusDepthDown}`;
    }

    /**
     * What a step of children and siblings at once for `personId` would do
     * in this view (none outside the family view or for a card not drawn):
     * who (collectBulkFamily), the persons whose children it shows (the ones
     * shown already and the safety net's left out), the people it adds (the
     * cards the view would draw then and does not now, bulkNewIds: the
     * screen's own layout request with the step's children shown, worked
     * out once per drawing). `maxGeneration`: only the siblings up to that
     * many generations above (bulk.two).
     */
    bulkFamilyPlan(personId: PersonId, maxGeneration = Infinity): { family: BulkFamily; parents: PersonId[]; newIds: PersonId[] } {
        const empty = { family: { childrenOf: new Set<PersonId>(), siblingsOf: new Set<PersonId>() }, parents: [], newIds: [] };
        if (this.viewMode !== 'family' || !this.positions.has(personId)) return empty;
        const cache = this.bulkPlanCache;
        if (!cache || cache.positions !== this.positions || cache.request !== this.screenLayoutRequest || cache.shown !== this.childrenShownIds) {
            this.bulkPlanCache = { positions: this.positions, request: this.screenLayoutRequest, shown: this.childrenShownIds, plans: new Map() };
        }
        const key = `${personId}\u0000${maxGeneration}`;
        const cached = this.bulkPlanCache!.plans.get(key);
        if (cached) return cached;
        const data = DataManager.getData();
        const inView = this.tabInView;
        const family = collectBulkFamily(data, personId, inView, maxGeneration);
        const parents = bulkParents(data, family, inView, q => !this.childrenShownIds.includes(q) && !this.childrenUnshowable.has(q));
        const input = this.bulkLayoutInput(parents);
        const plan = { family, parents, newIds: input ? bulkNewIds(input, parents, new Set(this.positions.keys())) : [] };
        this.bulkPlanCache!.plans.set(key, plan);
        return plan;
    }

    /**
     * The screen's layout input with the children of `parents` shown too
     * (null without a screen layout or parents). The view's folds stand,
     * except the ancestors of a person whose parents show their children
     * (never folded then, planShownChildrenFolding); `withFolds` false: none
     * (the planner decides them, as a step's own layout does).
     */
    private bulkLayoutInput(parents: readonly PersonId[], withFolds = true): PipelineInput | null {
        const request = this.screenLayoutRequest;
        if (!request || parents.length === 0) return null;
        const shown = [...(request.expandChildrenOf ?? []), ...parents];
        const folds = withFolds ? [...this.foldedFor.keys()].filter(id =>
            !(request.data.persons[id]?.parentIds ?? []).some(q => shown.includes(q))) : [];
        const { foldAncestorsOf: _none, ...input } = pipelineInputFromRequest(request);
        return { ...input, expandChildrenOf: shown, ...(folds.length > 0 ? { foldAncestorsOf: folds } : {}) };
    }

    /** How many people a step of children and siblings at once for `personId` adds (the menu row's and the switch's "+n"). */
    bulkFamilyCount(personId: PersonId, maxGeneration = Infinity): number {
        return this.bulkFamilyPlan(personId, maxGeneration).newIds.length;
    }

    /**
     * The person's step of children and siblings at once that still stands
     * (the latest, made at this depth), or null. (a) and (b) share it: the
     * focus's menu row and the switch read the same step.
     */
    bulkStepOf(personId: PersonId): BulkStep | null {
        let out: BulkStep | null = null;
        const depth = this.bulkDepthKey();
        for (const b of this.bulkShownFor.values()) {
            if (b.personId === personId && b.depth === depth && (!out || b.seq > out.seq)) out = b;
        }
        return this.viewMode === 'family' ? out : null;
    }

    /**
     * Whether the person's standing step still shows everything it showed
     * (bulkStepWhole): a family of it closed by its tab leaves the rest
     * standing, but not whole.
     */
    private bulkStepIsWhole(step: BulkStep): boolean {
        const shown = new Set([...this.bulkShownFor].filter(([, b]) => b.seq === step.seq).map(([id]) => id));
        return bulkStepWhole(DataManager.getData(), step.added, shown);
    }

    /**
     * The state of children and siblings at once for `personId` (the focus
     * bar's switch with the focus, the person menu's row): 'offer' with n
     * people to add; 'on' with nothing to add while its step stands whole (a
     * click takes the step back, undoBulkFamily); 'none' otherwise (nothing
     * to add, no step or one left partial; outside the family view too).
     */
    bulkFamilyState(personId: PersonId): { state: 'offer' | 'on' | 'none'; n: number; step: BulkStep | null } {
        const n = this.bulkFamilyCount(personId);
        const step = this.bulkStepOf(personId);
        // A step left partial (a family of it closed by its tab) with nothing to add is not "on":
        // its parents folded away, the ✓ would claim families no longer shown (the rest stays shown;
        // "Hide shown" and the tabs close it)
        return { state: n > 0 ? 'offer' : step && this.bulkStepIsWhole(step) ? 'on' : 'none', n, step };
    }

    /**
     * How wide the view grows with a step (the bubble over 150): the step's
     * own layout worked out (no drawing; rare, a step over 150 people), its
     * width in screen widths at today's zoom, rounded up.
     */
    bulkFamilyScreens(personId: PersonId, maxGeneration = Infinity): number {
        const input = this.bulkLayoutInput(this.bulkFamilyPlan(personId, maxGeneration).parents, false);
        const canvas = document.getElementById('tree-container')?.clientWidth || window.innerWidth || 1;
        if (!input) return 1;
        const { positions } = planShownChildrenFolding(input).result;
        let left = Infinity, right = -Infinity;
        for (const pos of positions.values()) {
            left = Math.min(left, pos.x);
            right = Math.max(right, pos.x + this.config.cardWidth);
        }
        const width = right > left ? (right - left) * ZoomPan.getScale() : 0;
        return Math.max(1, Math.ceil(width / canvas));
    }

    /**
     * How wide the Family view grows when the window's selection is laid out
     * whole (spec 189 K1.13 §1.6, the bubble over 150 cards): the layout of
     * the people `ids` with the paths of `reach` worked out (no drawing), its
     * width in screen widths at today's zoom, rounded up (as bulkFamilyScreens).
     */
    selectionLayoutScreens(ids: ReadonlySet<PersonId>, reach: SelectionReach): number {
        const canvas = document.getElementById('tree-container')?.clientWidth || window.innerWidth || 1;
        if (!this.focusPersonId || !DataManager.getPerson(this.focusPersonId)) return 1;
        const request: LayoutRequest = {
            ...this.treeLayoutRequest(false, this.currentViewLinks(), false, this.config),
            personFilter: ids,
            filterReach: reach,
        };
        const { positions } = this.layoutFor(request, false);
        let left = Infinity, right = -Infinity;
        for (const pos of positions.values()) {
            left = Math.min(left, pos.x);
            right = Math.max(right, pos.x + this.config.cardWidth);
        }
        const width = right > left ? (right - left) * ZoomPan.getScale() : 0;
        return Math.max(1, Math.ceil(width / canvas));
    }

    /**
     * "Next person ›" of the window's selection on a person the Family view
     * does not draw (spec 189 K1.13 §1.4): the path to them shown in place
     * in one render and one step of the history, the children of
     * `expandChildrenOf` and the parents of `extraDepthFor` (as their tabs
     * would show them, so the tabs and "Hide shown" close them). The nearest
     * drawn person on the path keeps their card where it stood. False, and
     * the view as it was, when the render does not draw `targetId` (another
     * view, nothing to show, the safety net of the layout).
     */
    async showPathInPlace(expandChildrenOf: readonly PersonId[], extraDepthFor: readonly PersonId[], targetId: PersonId): Promise<boolean> {
        if (this.viewMode !== 'family' || this.personFilterOn()) return false;
        if (this.positions.has(targetId)) return true;
        this.finishChildrenTransition();
        const parents = [...new Set(expandChildrenOf)].filter(q => !this.childrenShownIds.includes(q));
        const ups = [...new Set(extraDepthFor)].filter(q => !this.parentsShownIds.includes(q));
        if (parents.length === 0 && ups.length === 0) return false;
        const historyBefore = this.currentHistoryEntry();
        const data = DataManager.getData();
        const beforeAll = new Map(this.positions);
        const anchorId = [...expandChildrenOf, ...extraDepthFor].find(q => beforeAll.has(q)) ?? this.focusPersonId;
        if (!anchorId) return false;
        const inView = this.tabInView;
        const screenBefore = new Map([...parents, ...ups].map(q => [q, this.cardScreenCenter(q)] as const));
        const visible = new Map(parents.map(q => [q, new Set((data.persons[q]?.childIds ?? []).filter(inView))] as const));
        const shownBefore = { children: this.childrenShownIds, parents: this.parentsShownIds };
        this.childrenShownIds = [...this.childrenShownIds, ...parents];
        for (const q of parents) this.childrenVisibleBefore.set(q, visible.get(q)!);
        this.parentsShownIds = [...this.parentsShownIds, ...ups];
        this.shownStepBefore = beforeAll;
        await this.renderInternal();
        if (!this.positions.has(targetId)) {
            // Nothing of the path came out: the view as it was, no step
            this.childrenShownIds = shownBefore.children;
            this.parentsShownIds = shownBefore.parents;
            for (const q of parents) this.childrenVisibleBefore.delete(q);
            this.shownStepBefore = null;
            await this.renderInternal();
            this.keepCardInPlace(anchorId, beforeAll, false);
            return false;
        }
        if (historyBefore) this.pushHistoryStep({ ...historyBefore, anchorId });
        const broughtIn = new Set([...this.positions.keys()].filter(id => !beforeAll.has(id)));
        this.shownStepBefore = null;
        for (const q of parents) {
            this.childrenBroughtIn.set(q, broughtIn);
            const at = screenBefore.get(q);
            if (at) this.childrenAnchorScreen.set(q, at);
        }
        for (const q of ups) {
            this.parentsBroughtIn.set(q, broughtIn);
            const at = screenBefore.get(q);
            if (at) this.parentsAnchorScreen.set(q, at);
        }
        this.keepCardInPlace(anchorId, beforeAll, false);
        return true;
    }

    /**
     * Children and siblings at once for `personId` (source 'a' the person
     * menu, 'b' the focus bar's switch): the children of every person of
     * the plan in one layout, one render and one step of the history and
     * of "Hide shown · n". The focus, the depth and the zoom stay; the
     * person's card keeps its place on the screen. `maxGeneration`: bulk.two.
     */
    async showBulkFamily(personId: PersonId, source: 'a' | 'b', maxGeneration = Infinity): Promise<void> {
        const { family, parents } = this.bulkFamilyPlan(personId, maxGeneration);
        if (parents.length === 0) return;
        const inView = this.tabInView;
        const step: BulkStep = {
            seq: ++this.bulkSeq, source, personId, depth: this.bulkDepthKey(),
            added: bulkAddedKeys(DataManager.getData(), family, parents, inView),
        };
        await this.showChildrenOf(parents, personId, null, step);
    }

    /**
     * Take the person's standing step of children and siblings at once back
     * (the switch "on", the menu's "Collapse children and siblings"): its
     * families close in one render, a new step of the history; the card
     * keeps its place.
     */
    async undoBulkFamily(personId: PersonId): Promise<void> {
        const step = this.bulkStepOf(personId);
        if (!step) return;
        const ids = [...this.bulkShownFor].filter(([, b]) => b.seq === step.seq).map(([id]) => id);
        await this.closeChildrenShown(ids, personId);
    }

    /**
     * After a click that showed the children of `parents`: their children in
     * view glow for a moment (the person whose siblings they are left out);
     * after the siblings tab its active tabs glow too — the parents'
     * "▾ children" and the person's "▾ siblings" (§1).
     */
    private glowShown(parents: readonly PersonId[], siblingsOf: PersonId | null): void {
        const data = DataManager.getData();
        const kids = new Set(parents.flatMap(q => (data.persons[q]?.childIds ?? []).filter(id => this.positions.has(id) && id !== siblingsOf)));
        this.highlightCards([...kids], CHILDREN_GLOW_MS);
        if (!siblingsOf) return;
        const tabs: HTMLElement[] = [];
        for (const q of parents) {
            const t = this.cardElement(q)?.querySelector<HTMLElement>('.branch-tab.children-tab.active');
            if (t) tabs.push(t);
        }
        const own = this.cardElement(siblingsOf)?.querySelector<HTMLElement>('.branch-tab.siblings-tab.active');
        if (own) tabs.push(own);
        for (const t of tabs) {
            t.classList.add('tab-glow-anim');
            void t.offsetWidth;
            t.classList.add('tab-glow');
        }
        setTimeout(() => { for (const t of tabs) t.classList.remove('tab-glow'); }, CHILDREN_GLOW_MS);
    }

    /**
     * The steps that close together with the children shown for `childIds`,
     * the parents shown for `parentIds` and the other partners shown for
     * `partnerIds`: a siblings step goes as one
     * (both parents; for an edge ancestor its parents too), closing parents
     * closes their children shown, and whatever the closing steps brought
     * into view closes its own expansions (as childrenShownClosing: a card
     * shown without its line would stand alone).
     */
    private shownClosing(childIds: readonly PersonId[], parentIds: readonly PersonId[], partnerIds: readonly PersonId[] = []):
        { children: Set<PersonId>; parents: Set<PersonId>; partners: Set<PersonId> } {
        const children = new Set(childIds.filter(id => this.childrenShownIds.includes(id)));
        const parents = new Set(parentIds.filter(id => this.parentsShownIds.includes(id)));
        const partners = new Set(partnerIds.filter(id => this.partnersShownIds.includes(id)));
        let grew = true;
        const add = (set: Set<PersonId>, id: PersonId) => {
            if (set.has(id)) return;
            set.add(id);
            grew = true;
        };
        while (grew) {
            grew = false;
            for (const [p, qs] of this.siblingsShownFor) {
                const tied = this.parentsWithSiblings.has(p);
                if (!qs.some(q => children.has(q)) && !(tied && parents.has(p))) continue;
                for (const q of qs) if (this.childrenShownIds.includes(q)) add(children, q);
                if (tied && this.parentsShownIds.includes(p)) add(parents, p);
            }
            for (const p of parents) {
                for (const q of DataManager.getPerson(p)?.parentIds ?? []) if (this.childrenShownIds.includes(q)) add(children, q);
            }
            // A person's children shown and a "▸ ∞" of theirs that showed a marriage with
            // children (round 6 §46) show the same family: one closes with the other
            for (const p of this.partnersShownIds) {
                if (!this.partnersShowedChildren(p)) continue;
                if (children.has(p)) add(partners, p);
                if (partners.has(p) && this.childrenShownIds.includes(p)) add(children, p);
            }
            const brought = [
                ...[...children].map(id => this.childrenBroughtIn.get(id)),
                ...[...parents].map(id => this.parentsBroughtIn.get(id)),
                ...[...partners].map(id => this.partnersBroughtIn.get(id)),
            ].filter((b): b is ReadonlySet<PersonId> => !!b);
            for (const id of this.childrenShownIds) if (brought.some(b => b.has(id))) add(children, id);
            for (const id of this.parentsShownIds) if (brought.some(b => b.has(id))) add(parents, id);
            for (const id of this.partnersShownIds) if (brought.some(b => b.has(id))) add(partners, id);
        }
        return { children, parents, partners };
    }

    /**
     * Hide the children shown for `ids` in one render, together with the
     * expansions of the persons those brought into view (shownClosing).
     * Every way of hiding children comes here: the tab, the menu, the dashed
     * "▸ parents", "Hide shown children".
     */
    async closeChildrenShown(ids: readonly PersonId[], anchorId: PersonId, restoreView = false): Promise<void> {
        await this.closeShown(ids, [], anchorId, restoreView);
    }

    /**
     * Hide the children shown for `childIds`, the parents shown beyond the
     * depth for `parentIds` and the other partners shown for `partnerIds` in
     * one render, with everything that closes with them (shownClosing). The anchor's card keeps its place on the screen;
     * with `restoreView` it goes back where it stood before the first
     * expansion (hide all). The scale a click zoomed out from comes back
     * unless it was changed since (§5).
     */
    private async closeShown(childIds: readonly PersonId[], parentIds: readonly PersonId[], anchorId: PersonId, restoreView = false,
        partnerIds: readonly PersonId[] = []): Promise<void> {
        const { children: closing, parents: closingParents, partners: closingPartners } = this.shownClosing(childIds, parentIds, partnerIds);
        if (closing.size === 0 && closingParents.size === 0 && closingPartners.size === 0) return;
        this.finishChildrenTransition();
        const historyBefore = this.currentHistoryEntry();
        const anchorAt = restoreView ? this.cardScreenCenter(anchorId) : null;
        if (historyBefore) this.pushHistoryStep({ ...historyBefore, anchorId, ...(restoreView ? { restoreView: true } : {}), ...(anchorAt ? { anchorAt } : {}) });
        const scene = this.captureChildrenScene();
        const beforeAll = new Map(this.positions);
        const zooms = [
            ...this.childrenShownIds.filter(id => closing.has(id)).map(id => this.childrenZoom.get(id)),
            ...this.parentsShownIds.filter(id => closingParents.has(id)).map(id => this.parentsZoom.get(id)),
            ...this.partnersShownIds.filter(id => closingPartners.has(id)).map(id => this.partnersZoom.get(id)),
        ].filter(z => !!z);
        const involved = new Map([...closing].map(id => [id, this.childrenBroughtIn.get(id) ?? new Set<PersonId>()] as const));
        for (const p of closingParents) {
            for (const [q, b] of this.parentsInvolved(p, this.parentsBroughtIn.get(p) ?? new Set())) if (!involved.has(q)) involved.set(q, b);
        }
        for (const p of closingPartners) if (!involved.has(p)) involved.set(p, this.partnersBroughtIn.get(p) ?? new Set());
        const anchorScreen = this.childrenAnchorScreen.get(anchorId) ?? this.parentsAnchorScreen.get(anchorId) ?? this.partnersAnchorScreen.get(anchorId);
        this.forgetShown(closing, closingParents, closingPartners);
        await this.renderInternal();
        const shift = this.keepCardInPlace(anchorId, beforeAll, restoreView);
        // §5: the scale before the first of these clicks, when the last one's zoom still stands
        const zoomTo = zooms.length > 0 && ZoomPan.getScale() === zooms[zooms.length - 1].after ? zooms[0].before : null;
        // Hide all with that scale back: the anchor's card goes where it stood before its click
        // (zooms around other cards moved it on the screen; the pivot that lands it there)
        const pivot = restoreView && zoomTo !== null && anchorScreen ? this.landingPivot(anchorId, anchorScreen, zoomTo) : null;
        this.playChildrenTransition(scene, 'close', anchorId, shift, involved, zoomTo, undefined, pivot);
    }

    /**
     * Leave out the children shown for `children`, the parents shown for
     * `parents` and the other partners shown for `partners` (no render, no
     * step of the history): what closing them (closeShown) or another depth
     * (forgetBulkSteps) does to the view's state.
     */
    private forgetShown(children: ReadonlySet<PersonId>, parents: ReadonlySet<PersonId>, partners: ReadonlySet<PersonId>): void {
        this.childrenShownIds = this.childrenShownIds.filter(id => !children.has(id));
        for (const id of children) {
            this.childrenVisibleBefore.delete(id);
            this.childrenBroughtIn.delete(id);
            this.childrenZoom.delete(id);
            this.childrenAnchorScreen.delete(id);
            this.bulkShownFor.delete(id);
        }
        for (const [p, qs] of this.siblingsShownFor) {
            if (qs.some(q => children.has(q))) this.siblingsShownFor.delete(p);
        }
        this.parentsShownIds = this.parentsShownIds.filter(id => !parents.has(id));
        for (const id of parents) {
            this.parentsBroughtIn.delete(id);
            this.parentsWithSiblings.delete(id);
            this.parentsZoom.delete(id);
            this.parentsAnchorScreen.delete(id);
        }
        this.partnersShownIds = this.partnersShownIds.filter(id => !partners.has(id));
        for (const id of partners) {
            this.partnersBroughtIn.delete(id);
            this.partnersZoom.delete(id);
            this.partnersAnchorScreen.delete(id);
            this.partnersShownUnions.delete(id);
            this.partnersOffered.delete(id);
        }
    }

    /**
     * Another depth (decision 5: a step of children and siblings at once is
     * one-off, a new focus or another depth ends it): every such step, (a)
     * and (b), goes with what closes with it (the expansions on the cards it
     * brought, shownClosing); the families shown card by card stay. No step
     * of the history (the history does not keep the depth).
     */
    private forgetBulkSteps(): void {
        if (this.bulkShownFor.size === 0) return;
        const { children, parents, partners } = this.shownClosing([...this.bulkShownFor.keys()], []);
        this.forgetShown(children, parents, partners);
    }

    /**
     * "▾ Hide shown · n" (the focus bar's button on the desktop, the
     * floating chip below it): while the family view shows anything in place,
     * n the steps (shownChildrenCount).
     */
    private updateChildrenShownUI(switchesLater = false): void {
        const n = this.viewMode === 'family' ? this.shownChildrenCount() : 0;
        for (const id of ['hide-shown-children', 'hide-shown-children-chip']) {
            const el = document.getElementById(id);
            if (!el) continue;
            el.hidden = n === 0;
            if (n === 0) continue;
            const text = el.querySelector('.hsc-text');
            if (text) text.textContent = strings.focus.hideAllShown(n);
            el.setAttribute('aria-label', strings.focus.hideAllShownAria(n));
        }
        // The focus bar's switch "Children & siblings" counts again after every render
        if (!switchesLater) updateBulkFamilySwitches();
    }

    /**
     * How many steps show relatives in place in this view: a person whose
     * children are shown counts once, the parents of a siblings step
     * ("▸ siblings") count once together, so do the parents and the other
     * partners shown of a person.
     */
    shownChildrenCount(): number {
        const grouped = new Set([...this.siblingsShownFor.values()].flat());
        for (const id of this.bulkShownFor.keys()) grouped.add(id);
        const bulkSteps = new Set([...this.bulkShownFor.values()].map(b => b.seq)).size;
        return this.childrenShownIds.filter(id => !grouped.has(id)).length + this.siblingsShownFor.size + bulkSteps
            + this.parentsShownIds.filter(id => !this.parentsWithSiblings.has(id)).length
            + this.partnersShownIds.length;
    }

    /**
     * Hide every child shown in place, in one render: the view as it was
     * before the first expansion (its card where it stood on the screen).
     */
    async hideAllShownChildren(): Promise<void> {
        if (!this.anyShown()) return;
        // The first step's card: a parents step came first when the first children shown came with it
        const firstParents = this.parentsShownIds[0];
        const firstChildren = this.childrenShownIds[0];
        let anchor = firstParents !== undefined && (firstChildren === undefined
            || this.parentsBroughtIn.get(firstParents)?.has(firstChildren)
            || this.siblingsShownFor.get(firstParents)?.includes(firstChildren))
            ? firstParents : firstChildren;
        // Partners shown first: before every step that shows a card they brought
        const firstPartners = this.partnersShownIds[0];
        if (firstPartners !== undefined && (anchor === undefined || this.partnersBroughtIn.get(firstPartners)?.has(anchor))) anchor = firstPartners;
        await this.closeShown([...this.childrenShownIds], [...this.parentsShownIds], anchor, true, [...this.partnersShownIds]);
    }

    /**
     * After a render that showed or hid children: shift the view so the
     * anchor's card stays where it stood on the screen (ZoomPan.shiftWorld),
     * or with `restore` where it stood before the first expansion, and keep
     * every card's drift on the screen for that. Returns the shift (world
     * units: what stood at a world point now stands at the point plus it).
     */
    private keepCardInPlace(anchorId: PersonId, beforeAll: ReadonlyMap<PersonId, Position>, restore: boolean,
        beforeSize?: { w: number; h: number }): { x: number; y: number } {
        const before = beforeAll.get(anchorId), after = this.positions.get(anchorId);
        let sx = 0, sy = 0;
        if (before && after) {
            sx = after.x - before.x;
            sy = after.y - before.y;
            // Anchored on the card's centre: the card itself may have changed its size (card type).
            const box = beforeSize ? this.cardBox(anchorId) : null;
            if (beforeSize && box) {
                sx += (box.right - box.left - beforeSize.w) / 2;
                sy += (box.bottom - box.top - beforeSize.h) / 2;
            }
            const drift = this.childrenShownDrift.get(anchorId);
            if (restore && drift) { sx += drift.x; sy += drift.y; }
        }
        if (!this.anyShown()) this.childrenShownDrift.clear();
        else {
            const next = new Map<PersonId, { x: number; y: number }>();
            for (const [id, p] of this.positions) {
                const was = beforeAll.get(id);
                if (!was) continue;
                const drift = this.childrenShownDrift.get(id) ?? { x: 0, y: 0 };
                next.set(id, { x: drift.x + (p.x - was.x) - sx, y: drift.y + (p.y - was.y) - sy });
            }
            this.childrenShownDrift = next;
        }
        if (sx || sy) ZoomPan.shiftWorld(sx, sy);
        return { x: sx, y: sy };
    }

    /**
     * The card that holds the view when the whole tree is laid out anew
     * (spacing, card type): the focus when its card is wholly in the view,
     * otherwise the card whose centre is nearest the view's centre. Null in
     * the views of their own (fan, timeline, map, table) or with no card drawn.
     */
    private viewAnchorCard(): PersonId | null {
        if (STANDALONE_VIEWS.includes(this.viewMode)) return null;
        const container = document.getElementById('tree-container');
        if (!container || this.positions.size === 0) return null;
        const { scale, tx, ty } = ZoomPan.getTransform();
        const vw = container.clientWidth, vh = container.clientHeight;
        if (vw <= 0 || vh <= 0) return null;
        const screenBox = (box: ChildrenRect) => ({
            left: box.left * scale + tx, top: box.top * scale + ty,
            right: box.right * scale + tx, bottom: box.bottom * scale + ty,
        });
        const focus = this.focusPersonId;
        const focusBox = focus ? this.cardBox(focus) : null;
        if (focus && focusBox) {
            const b = screenBox(focusBox);
            if (b.left >= 0 && b.top >= 0 && b.right <= vw && b.bottom <= vh) return focus;
        }
        if (cardPlaces()) return this.onScreenPersonIds(Math.max(vw, vh))[0] ?? null;
        const sizes = new Map<string, { w: number; h: number }>();
        document.querySelectorAll<HTMLElement>('#tree-canvas .person-card[data-id]').forEach(el => {
            if (el.dataset.id) sizes.set(el.dataset.id, { w: el.offsetWidth, h: el.offsetHeight });
        });
        for (const b of waitingCardBoxes()) sizes.set(b.id, { w: b.width, h: b.height });
        let best: PersonId | null = null, bestD = Infinity;
        for (const [id, p] of this.positions) {
            const size = sizes.get(id);
            if (!size) continue;
            const dx = (p.x + size.w / 2) * scale + tx - vw / 2;
            const dy = (p.y + size.h / 2) * scale + ty - vh / 2;
            const d = dx * dx + dy * dy;
            if (d < bestD) { bestD = d; best = id; }
        }
        return best;
    }

    /**
     * Draw the view again after a change that lays the whole tree out anew
     * (tree spacing, card type), at once and without a transition, keeping
     * the anchor card's centre on the same place of the screen (spec 069 D3).
     * The zoom does not change.
     */
    async renderKeepingView(): Promise<void> {
        const anchorId = this.viewAnchorCard();
        const box = anchorId ? this.cardBox(anchorId) : null;
        const beforeAll = new Map(this.positions);
        await this.renderInternal();
        if (!anchorId || !box || !this.positions.has(anchorId)) return;
        this.keepCardInPlace(anchorId, beforeAll, false, { w: box.right - box.left, h: box.bottom - box.top });
    }

    // ---------- §1 the transition, §5 the zoom ----------

    /** A card's centre on the screen (container px), or null when it is not drawn. */
    private cardScreenCenter(id: PersonId): { x: number; y: number } | null {
        const box = this.cardBox(id);
        if (!box) return null;
        const { scale, tx, ty } = ZoomPan.getTransform();
        return { x: (box.left + box.right) / 2 * scale + tx, y: (box.top + box.bottom) / 2 * scale + ty };
    }

    /**
     * The world point to zoom around from the current scale to `scale` so
     * the card's centre lands on `screen` (null: the scales are equal, or
     * the card is not drawn).
     */
    private landingPivot(id: PersonId, screen: { x: number; y: number }, scale: number): { x: number; y: number } | null {
        const box = this.cardBox(id);
        const { scale: s, tx, ty } = ZoomPan.getTransform();
        if (!box || s === scale) return null;
        const wx = (box.left + box.right) / 2, wy = (box.top + box.bottom) / 2;
        return { x: (screen.x - tx - scale * wx) / (s - scale), y: (screen.y - ty - scale * wy) / (s - scale) };
    }

    /** The motion is reduced (the OS setting): every change in one frame. */
    private reducedMotion(): boolean {
        return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    }

    /**
     * What the view looks like before a change of the children shown, for
     * the transition (null: none — reduced motion, another view): the
     * cards' places and elements, the lines (a copy, for the ghost) and the
     * parent lines' stems.
     */
    private captureChildrenScene(): ChildrenScene | null {
        if (this.reducedMotion() || this.viewMode !== 'family' || typeof Element.prototype.animate !== 'function') return null;
        const canvas = document.getElementById('tree-canvas');
        const svg = document.getElementById('tree-lines');
        if (!canvas || !svg) return null;
        const cards = new Map<PersonId, HTMLElement>();
        canvas.querySelectorAll<HTMLElement>('.person-card[data-id]').forEach(c => cards.set(c.dataset.id as PersonId, c));
        return {
            positions: new Map(this.positions), connections: this.connections, cards,
            lines: svg.cloneNode(true) as SVGSVGElement, origin: canvasOrigin(),
        };
    }

    /**
     * §5: the scale a click that shows children zooms out to (around the
     * clicked card) so the new children stand within the tree's area, or
     * null when they do already or the device is not a desktop. The motion
     * runs with the transition (playChildrenTransition).
     */
    private childrenZoomOut(personId: PersonId, kids: readonly PersonId[]): number | null {
        if (window.innerWidth <= TABLET_MAX || window.matchMedia?.('(pointer: coarse)').matches) return null;
        const container = document.getElementById('tree-container');
        const anchor = this.cardBox(personId);
        if (!container || !anchor || kids.length === 0) return null;
        let target: ChildrenRect | null = null;
        for (const id of kids) {
            const box = this.cardBox(id);
            if (!box) continue;
            target = target
                ? { left: Math.min(target.left, box.left), top: Math.min(target.top, box.top), right: Math.max(target.right, box.right), bottom: Math.max(target.bottom, box.bottom) }
                : box;
        }
        if (!target) return null;
        const { scale, tx, ty } = ZoomPan.getTransform();
        const c = container.getBoundingClientRect();
        const pivotWorld = { x: (anchor.left + anchor.right) / 2, y: (anchor.top + anchor.bottom) / 2 };
        const avoid: ChildrenRect[] = [];
        for (const el of document.querySelectorAll<HTMLElement>('.control-block, #focus-back-btn, #focus-forward-btn')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
            avoid.push({ left: r.left - c.left - ZOOM_FIT_MARGIN, top: r.top - c.top - ZOOM_FIT_MARGIN, right: r.right - c.left + ZOOM_FIT_MARGIN, bottom: r.bottom - c.top + ZOOM_FIT_MARGIN });
        }
        const s = zoomOutScale({
            scale, minScale: ZoomPan.zoomFloor(),
            pivotScreen: { x: pivotWorld.x * scale + tx, y: pivotWorld.y * scale + ty }, pivotWorld, target,
            area: { left: ZOOM_FIT_MARGIN, top: ZOOM_FIT_MARGIN, right: c.width - ZOOM_FIT_MARGIN, bottom: c.height - ZOOM_FIT_MARGIN },
            avoid,
        });
        return s < scale ? s : null;
    }

    /** A drawn card's box in the world (its element's size), or null. */
    private cardBox(id: PersonId): ChildrenRect | null {
        const pos = this.positions.get(id);
        if (!pos) return null;
        const el = cardPlaces() ? null : this.drawnCard(id);
        const w = el?.offsetWidth || this.config.cardWidth;
        const h = el?.offsetHeight || this.cardHeightOf(id);
        return { left: pos.x, top: pos.y, right: pos.x + w, bottom: pos.y + h };
    }

    private cardElement(id: PersonId): HTMLElement | null {
        ensureCard(id);
        return this.drawnCard(id);
    }

    /** The card as it is on the page: null too for one still waiting for its batch. */
    private drawnCard(id: PersonId): HTMLElement | null {
        if (this.pageCards) return this.pageCards.get(id) ?? null;
        return document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${CSS.escape(id)}"]`);
    }

    /**
     * Where a card a click brings in grows from (or a card it hides shrinks
     * into): for a child of a person in `involved`, the stem of the line down
     * to it at the top of its row; for another card that click brought in (a
     * child's partner), the stem of that person's line at the card's row;
     * null for any other card (it fades).
     */
    private stemOf(id: PersonId, connections: readonly Connection[], positions: ReadonlyMap<PersonId, Position>,
        involved: ReadonlyMap<PersonId, ReadonlySet<PersonId>>): { x: number; y: number } | null {
        const data = DataManager.getData();
        const pos = positions.get(id);
        if (!pos) return null;
        const parents = data.persons[id]?.parentIds ?? [];
        for (const [shownId, broughtIn] of involved) {
            const kids = new Set(data.persons[shownId]?.childIds ?? []);
            if (parents.includes(shownId)) {
                for (const c of connections) {
                    const drop = c.drops.find(d => d.personId === id);
                    if (drop) return { x: c.stemX, y: drop.bottomY };
                }
            }
            if (parents.includes(shownId) || broughtIn.has(id)) {
                const line = connections.find(c => c.drops.some(d => kids.has(d.personId)));
                if (line) return { x: line.stemX, y: pos.y };
            }
        }
        return null;
    }

    /** The cards of a large tree a transition shows at its start (`t0`, from where they stood before) or at its end (`t1`). */
    private drawForTransition(scene: ChildrenScene, shift: { x: number; y: number }, t0: ViewTransform, t1: ViewTransform): void {
        const from = this.worldView(0, t0), ids = new Set<PersonId>();
        for (const t of [t0, t1]) {
            const v = this.worldView(ON_SCREEN_MARGIN_PX, t);
            for (const id of this.cardIndex().within(v.left, v.right, v.top, v.bottom)) ids.add(id);
        }
        const w = this.config.cardWidth, h = this.config.cardHeight;
        for (const [id, p] of scene.positions) {
            const x = p.x + shift.x, y = p.y + shift.y;
            if (x < from.right && x + w > from.left && y < from.bottom && y + h > from.top && this.positions.has(id)) ids.add(id);
        }
        ensureCards(ids);
    }

    /** End the running transition at once: every card on its new place, the zoom on its target. */
    private finishChildrenTransition(): void {
        this.childrenTransition?.finish();
    }

    /**
     * §1: animate from the scene before (captureChildrenScene) to the view
     * just drawn. The cards that stay move from where they stood on the
     * screen (the view was shifted by `shift` to keep the anchor's card in
     * place); the cards the expansion brought in grow out of its stem, the
     * ones it takes away shrink into it in a layer of their own, other cards
     * fade; the old lines fade out over the new ones. Only cards near the
     * view move, at most the timing's cap (the nearest to the anchor); the
     * rest stand at once. The zoom of §5 (`zoomTo`) runs along. Without a
     * scene (reduced motion) the new view stands at once, the zoom too.
     * `onDone` runs once the cards stand (not when another change cuts in).
     */
    private playChildrenTransition(scene: ChildrenScene | null, dir: ChildrenTransitionDir, anchorId: PersonId,
        shift: { x: number; y: number }, involved: ReadonlyMap<PersonId, ReadonlySet<PersonId>>,
        zoomTo: number | null, onDone?: () => void, zoomPivot: { x: number; y: number } | null = null): void {
        const canvas = document.getElementById('tree-canvas');
        const svg = document.getElementById('tree-lines');
        const container = document.getElementById('tree-container');
        const anchor = this.cardBox(anchorId);
        const mid = anchor ? { x: (anchor.left + anchor.right) / 2, y: (anchor.top + anchor.bottom) / 2 } : null;
        const pivot = zoomPivot ?? mid;
        if (!scene || !canvas || !svg || !container || !pivot) {
            if (zoomTo !== null && pivot) ZoomPan.zoomAroundWorldPoint(pivot.x, pivot.y, zoomTo, 0, childrenEase);
            onDone?.();
            return;
        }
        const timing = childrenTransitionTiming(dir, isCompactMotion(window.innerWidth, window.matchMedia?.('(pointer: coarse)').matches === true));
        const { duration } = timing;
        const t0 = ZoomPan.getTransform();
        const s1 = zoomTo ?? t0.scale;
        // The transform at the end: zoomed around the anchor's centre
        const t1 = { scale: s1, tx: pivot.x * t0.scale + t0.tx - pivot.x * s1, ty: pivot.y * t0.scale + t0.ty - pivot.y * s1 };
        const view = widenedView(container.clientWidth, container.clientHeight);
        const onScreen = (x: number, y: number, w: number, h: number, t: { scale: number; tx: number; ty: number }) =>
            rectsOverlap({ left: x * t.scale + t.tx, top: y * t.scale + t.ty, right: (x + w) * t.scale + t.tx, bottom: (y + h) * t.scale + t.ty }, view);

        type Item = { dist: number; near: boolean; run: () => Animation[] };
        const items: Item[] = [];
        const ease = { duration, easing: CHILDREN_EASE };
        const fade = (el: Element, from: number, to: number, [a, b]: Window, delay = 0, fill: FillMode = 'none'): Animation => {
            const end = Math.max(b, 1);
            return el.animate([
                { opacity: from, offset: 0 }, { opacity: from, offset: Math.min(a / end, 1) }, { opacity: to, offset: 1 },
            ], { duration: end, delay, easing: 'linear', fill });
        };
        const grow: Array<{ el: HTMLElement; stem: { x: number; y: number }; pos: Position; dist: number; near: boolean }> = [];
        // A large tree draws its cards in parts: those that take part are there now, the rest comes with no motion.
        if (this.pageCards) this.drawForTransition(scene, shift, t0, t1);
        for (const b of waitingCardBoxes()) {
            const from = scene.positions.get(b.id);
            if (onScreen(b.left, b.top, b.width, b.height, t1)
                || (from && onScreen(from.x + shift.x, from.y + shift.y, b.width, b.height, t0))) ensureCard(b.id);
        }
        for (const id of (this.pageCards ?? this.positions).keys()) {
            const el = this.drawnCard(id), pos = this.positions.get(id);
            if (!el || !pos) continue;
            const w = el.offsetWidth, h = el.offsetHeight;
            const dist = Math.hypot(pos.x - (mid ?? pivot).x, pos.y - (mid ?? pivot).y);
            const was = scene.positions.get(id);
            if (was) {
                const dx = was.x + shift.x - pos.x, dy = was.y + shift.y - pos.y;
                if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
                const near = onScreen(was.x + shift.x, was.y + shift.y, w, h, t0) || onScreen(pos.x, pos.y, w, h, t1);
                items.push({ dist, near, run: () => [el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], ease)] });
                continue;
            }
            const near = onScreen(pos.x, pos.y, w, h, t1);
            const stem = this.stemOf(id, this.connections, this.positions, involved);
            if (stem) grow.push({ el, stem, pos, dist, near });
            else items.push({ dist, near, run: () => [fade(el, 0, 1, timing.fadeIn, 0, 'backwards')] });
        }
        // New cards out of the stem, the nearest first (+20 ms each, none with many)
        grow.sort((a, b) => Math.hypot(a.pos.x - a.stem.x, a.pos.y - a.stem.y) - Math.hypot(b.pos.x - b.stem.x, b.pos.y - b.stem.y));
        grow.forEach((g, rank) => {
            const delay = staggerDelay(rank, grow.length);
            const from = `translate(${g.stem.x - g.el.offsetWidth / 2 - g.pos.x}px, ${g.stem.y - g.pos.y}px) scale(${STEM_SCALE})`;
            items.push({
                dist: g.dist, near: g.near, run: () => [
                    g.el.animate([{ transform: from, transformOrigin: '50% 0' }, { transform: 'none', transformOrigin: '50% 0' }], { ...ease, delay, fill: 'backwards' }),
                    fade(g.el, 0, 1, timing.fadeIn, delay, 'backwards'),
                ],
            });
        });
        // Cards that leave: into a layer over the cards, in the old places (shifted with the view)
        const layer = document.createElement('div');
        layer.className = 'children-leaving';
        layer.style.left = ghostLeft(scene.origin);
        layer.style.transform = `translate(${shift.x}px, ${shift.y}px)`;
        for (const [id, was] of scene.positions) {
            if (this.positions.has(id)) continue;
            const el = scene.cards.get(id);
            if (!el) continue;
            const dist = Math.hypot(was.x + shift.x - (mid ?? pivot).x, was.y + shift.y - (mid ?? pivot).y);
            const w = this.config.cardWidth, h = this.config.cardHeight;
            const near = onScreen(was.x + shift.x, was.y + shift.y, w, h, t0);
            const stem = this.stemOf(id, scene.connections, scene.positions, involved);
            items.push({
                dist, near, run: () => {
                    el.removeAttribute('data-id');
                    el.classList.remove('children-glow', 'children-glow-anim');
                    layer.appendChild(el);
                    if (!stem) return [fade(el, 1, 0, timing.fadeOut, 0, 'forwards')];
                    const to = `translate(${stem.x - el.offsetWidth / 2 - was.x}px, ${stem.y - was.y}px) scale(${STEM_SCALE})`;
                    return [
                        el.animate([{ transform: 'none', transformOrigin: '50% 0' }, { transform: to, transformOrigin: '50% 0' }], { ...ease, fill: 'forwards' }),
                        fade(el, 1, 0, timing.fadeOut, 0, 'forwards'),
                    ];
                },
            });
        }
        const animated = pickAnimated(items, timing.cap);
        if (animated.size > 0 || zoomTo !== null) canvas.appendChild(layer);
        const animations: Animation[] = [];
        const moving: HTMLElement[] = [];
        for (const item of animated) {
            for (const a of item.run()) {
                animations.push(a);
                const target = (a.effect as KeyframeEffect | null)?.target;
                if (target instanceof HTMLElement && !moving.includes(target)) {
                    target.style.willChange = 'transform';
                    moving.push(target);
                }
            }
        }
        // The lines: the old drawing a ghost over the new one, never recomputed per frame
        const ghost = scene.lines;
        ghost.removeAttribute('id');
        ghost.setAttribute('class', 'tree-lines-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.style.left = ghostLeft(scene.origin);
        ghost.style.transform = `translate(${shift.x}px, ${shift.y}px)`;
        svg.after(ghost);
        animations.push(fade(ghost, 1, 0, timing.ghostOut, 0, 'forwards'), fade(svg, 0, 1, timing.linesIn));
        if (zoomTo !== null) ZoomPan.zoomAroundWorldPoint(pivot.x, pivot.y, zoomTo, duration, childrenEase);

        let ended = false;
        const end = (finished: boolean): void => {
            if (ended) return;
            ended = true;
            if (this.childrenTransition === transition) this.childrenTransition = null;
            for (const el of moving) el.style.willChange = '';
            ghost.remove();
            layer.remove();
            if (finished) onDone?.();
        };
        const transition = {
            finish: (): void => {
                for (const a of animations) {
                    try { a.finish(); } catch { /* an animation without an end */ }
                }
                if (zoomTo !== null) ZoomPan.finishAnimation();
                end(false);
            },
        };
        this.childrenTransition = transition;
        void Promise.all(animations.map(a => a.finished.catch(() => undefined))).then(() => end(true));
    }
    /**
     * The children of another family drawn elsewhere (§5, in place of the
     * former ⌂): a person whose other union's partner is out of view and
     * whose children of it all stand elsewhere in the family view gets a
     * "children ↗" jump to them (a line link's tab), when no "▸ children" /
     * "▾ children" of the card speaks of the children already.
     */
    private addOtherFamilyLinks(): void {
        if (this.viewMode !== 'family') return;
        const data = DataManager.getData();
        const inView = (id: PersonId) => this.positions.has(id);
        const drops = this.dropIds();
        for (const id of this.positions.keys()) {
            const person = data.persons[id];
            if (!person || person.isPlaceholder || person.partnerships.length === 0) continue;
            if (this.childrenShownIds.includes(id) || hiddenChildIds(data, id, inView).length > 0) continue;
            const kids = otherFamilyChildrenElsewhere(data, id, inView, cid => drops.has(cid));
            if (kids.length === 0) continue;
            const links = this.lineLinks.get(id) ?? { parentIds: [], childIds: [] };
            this.lineLinks.set(id, { parentIds: links.parentIds, childIds: [...links.childIds, ...kids.filter(k => !links.childIds.includes(k))] });
        }
    }

    /** The drawn view's cards by place (src/card-index.ts), built when first asked for. */
    private cardIndex(): CardIndex {
        if (this.cardIndexCache?.positions !== this.positions) {
            this.cardIndexCache = { positions: this.positions, index: new CardIndex(this.positions, this.config.cardWidth, id => this.cardHeightOf(id)) };
        }
        return this.cardIndexCache.index;
    }

    /** cardIndex's last answer and the positions it was built from. */
    private cardIndexCache: { positions: ReadonlyMap<PersonId, Position>; index: CardIndex } | null = null;

    /** The children hanging on a drawn parent line in the drawn view. */
    private dropIds(): Set<PersonId> {
        if (this.dropIdsCache?.connections !== this.connections) {
            this.dropIdsCache = { connections: this.connections, ids: new Set(this.connections.flatMap(c => c.drops.map(d => d.personId))) };
        }
        return this.dropIdsCache.ids;
    }

    /**
     * The person's children the family view draws elsewhere in the tree (in
     * view, no line from this family: a daughter as a wife in another branch).
     */
    childrenElsewhereOf(personId: PersonId): PersonId[] {
        if (this.viewMode !== 'family' || !this.positions.has(personId)) return [];
        const drops = this.dropIds();
        return childrenDrawnElsewhere(DataManager.getData(), personId, id => this.positions.has(id), id => drops.has(id));
    }

    /** Glide the view to a child drawn elsewhere (readable, glideToCards) and let its card glow for a moment. */
    showChildElsewhere(childId: PersonId): boolean {
        const { shown, moves } = this.glideToCards([childId]);
        if (shown.length > 0) this.highlightCards([childId], CHILDREN_GLOW_MS);
        return moves;
    }

    /**
     * Let the drawn cards of `ids` glow (a ring in the primary colour, 500 ms
     * in, none under reduced motion, index.html .children-glow). With
     * `holdMs` the glow goes by itself; the returned function ends it sooner
     * (or holds it while a pointer is over a control). A render draws new
     * cards without it.
     */
    highlightCards(ids: readonly PersonId[], holdMs?: number): () => void {
        const cards = ids
            .map(id => this.cardElement(id))
            .filter((c): c is HTMLElement => !!c);
        for (const card of cards) {
            card.classList.add('children-glow-anim');
            void card.offsetWidth;
            card.dataset.glow = String((Number(card.dataset.glow) || 0) + 1);
            card.classList.add('children-glow');
        }
        let released = false;
        const release = (): void => {
            if (released) return;
            released = true;
            for (const card of cards) {
                const n = (Number(card.dataset.glow) || 1) - 1;
                if (n > 0) { card.dataset.glow = String(n); continue; }
                delete card.dataset.glow;
                card.classList.remove('children-glow');
            }
        };
        if (holdMs !== undefined) setTimeout(release, holdMs);
        return release;
    }

    /** A person line of a bubble: the name and the year of birth. */
    private bubbleItemHtml(p: Person): string {
        const year = displayYear(p.birthDate);
        return `<div class="badge-tooltip-item"><span class="badge-tooltip-name">${this.escapeHtml(shownName(p, '?'))}</span>${year ? `<span class="badge-tooltip-detail"> *${this.escapeHtml(year)}</span>` : ''}</div>`;
    }

    /**
     * "Already in the tree elsewhere" in a "▾" bubble (§4 of round 1): a row
     * per card the view draws elsewhere, a click glides the view to it.
     */
    private elsewhereSectionHtml(ids: readonly PersonId[]): string {
        const rows = ids
            .map(cid => DataManager.getPerson(cid))
            .filter((c): c is Person => c !== null)
            .map(c => {
                const name = shownName(c, '?');
                const year = displayYear(c.birthDate);
                return `<button type="button" class="children-elsewhere-row" data-person-id="${this.escapeHtml(c.id)}" aria-label="${this.escapeHtml(strings.focus.childrenElsewhereAria(name))}">`
                    + `<span class="children-elsewhere-label"><span class="badge-tooltip-name">${this.escapeHtml(name)}</span>${year ? `<span class="badge-tooltip-detail"> *${this.escapeHtml(year)}</span>` : ''}</span>`
                    + `<span class="children-elsewhere-go" aria-hidden="true">↗</span></button>`;
            }).join('');
        return rows
            ? `<div class="children-elsewhere"><div class="badge-tooltip-header">${strings.focus.childrenElsewhereHeader}</div>${rows}<div class="badge-tooltip-hint">${strings.focus.childrenElsewhereHint}</div></div>`
            : '';
    }

    /** The generation of a drawn card counted from the focus's (0; ancestors negative, LayoutResult.bands), or null. */
    private generationOf(id: PersonId): number | null {
        const pos = this.positions.get(id);
        if (!pos) return null;
        return this.layoutBands.find(b => pos.y >= b.top - 1 && pos.y < b.top + b.height)?.generation ?? null;
    }

    /**
     * Whether what the anchor's "▾" tab shows is a nested expansion (§6):
     * the anchor is itself a card shown here (by another expansion), or it
     * stands more than three generations from the focus. Its bubble then
     * offers "◎ Focus on …" (nestedFocusHtml; the sheet has its "Focus" tile). The tab's kind:
     * the siblings of an anchor shown as a child of the same parents, and
     * the children of parents shown with them by an edge ancestor's
     * "▸ siblings" (§4), are that one expansion, not a nested one.
     */
    private isNestedShown(anchorId: PersonId, shownHere: ReadonlySet<PersonId>, tab: 'children' | 'siblings' | 'other'): boolean {
        if (this.viewMode !== 'family' || anchorId === this.focusPersonId || !this.positions.has(anchorId)) return false;
        const generation = this.generationOf(anchorId);
        if (generation !== null && Math.abs(generation) > 3) return true;
        if (!shownHere.has(anchorId)) return false;
        if (tab === 'siblings') return !this.siblingsShownParents(anchorId).some(q => this.childrenBroughtIn.get(q)?.has(anchorId));
        if (tab === 'children') return ![...this.parentsWithSiblings].some(p => this.siblingsShownFor.get(p)?.includes(anchorId));
        return true;
    }

    /**
     * "◎ Focus on …" in a "▾" bubble of a nested expansion (§6): a row
     * button that sets the focus on the anchor (a conscious choice: no
     * confirmation toast), with what it does under it.
     */
    private nestedFocusHtml(anchorId: PersonId): string {
        const person = DataManager.getPerson(anchorId);
        if (!person) return '';
        const label = strings.focus.nestedFocusRow(shownName(person, '?'));
        return `<div class="badge-tooltip-nested"><button type="button" class="nested-focus-row" data-person-id="${this.escapeHtml(anchorId)}">`
            + `<span class="nested-focus-glyph" aria-hidden="true">◎</span><span class="nested-focus-label">${this.escapeHtml(label)}</span></button>`
            + `<div class="badge-tooltip-body">${this.escapeHtml(strings.focus.nestedFocusHint)}</div></div>`;
    }

    /**
     * The person's siblings in a bubble (§6): by the union they were born
     * to — the full siblings, then the half siblings of each other marriage
     * of a parent — with a group line only when there is more than one group.
     */
    private siblingGroupsHtml(personId: PersonId, ids: readonly PersonId[]): string {
        return this.nameGroupsHtml(this.siblingNameGroups(personId, ids));
    }

    /** The groups of siblingGroupsHtml: each group's line (none when there is one group) and its names. */
    private siblingNameGroups(personId: PersonId, ids: readonly PersonId[]): BubbleNameGroup[] {
        const groups = siblingGroups(DataManager.getData(), personId, ids, ids.length ? DataManager.derived('first-union-of-child', '', firstUnionOfChild) : undefined);
        const nameOf = (id: PersonId | null) => {
            const p = id ? DataManager.getPerson(id) : null;
            return p ? shownName(p, '?') : '?';
        };
        return groups.map(g => {
            const label = groups.length < 2 ? ''
                : g.full ? strings.focus.siblingsGroupFull
                    : g.parentId ? strings.focus.siblingsGroupHalf(nameOf(g.parentId), nameOf(g.partnerId)) : '';
            return {
                pre: label ? `<div class="badge-tooltip-group">${this.escapeHtml(label)}</div>` : '',
                items: this.bubbleItems(g.ids),
            };
        });
    }

    /** The bubble lines of these persons (bubbleItemHtml), the missing left out. */
    private bubbleItems(ids: readonly PersonId[]): string[] {
        return ids.map(id => DataManager.getPerson(id)).filter((p): p is Person => p !== null).map(p => this.bubbleItemHtml(p));
    }

    /**
     * The names of a bubble by group (each group's own lines before its
     * names), at most BUBBLE_MAX_NAMES in all, each group in proportion and
     * with one name at least (bubbleNameCounts); the rest as one line
     * "and n more". The menu and the sheet name everyone.
     */
    private nameGroupsHtml(groups: readonly BubbleNameGroup[]): string {
        const sizes = groups.map(g => g.items.length);
        const counts = bubbleNameCounts(sizes);
        let more = 0;
        const html = groups.map((g, i) => {
            more += g.items.length - counts[i];
            if (g.items.length > 0 && counts[i] === 0) return '';
            // Each name tagged with its group: fitBubbleNames lists fewer in a low window
            // (and its label, hidden with its last name)
            return g.pre.replace(/<div class="badge-tooltip-group"/g, `<div data-group-head="${i}" class="badge-tooltip-group"`)
                + g.items.slice(0, counts[i]).map(item => item.replace(/^<div /, `<div data-name-group="${i}" `)).join('');
        }).join('');
        if (sizes.every(n => n === 0)) return html;
        // "and n more", hidden while every name is listed (fitBubbleNames shows it when it lists fewer)
        return `${html}<div class="badge-tooltip-more" data-name-sizes="${sizes.join(',')}"${more > 0 ? '' : ' hidden'}>`
            + `${more > 0 ? this.escapeHtml(strings.focus.tabMoreNames(more)) : ''}</div>`;
    }

    /**
     * A bubble taller than the window lists fewer names, so it stands whole
     * in it with its header, "and n more" and its last line (what a click
     * does; round 3 §17, §25): bubbleNamesToFit, each group in proportion,
     * one name a group at least; "and n more" counts the rest. Every opening
     * starts from all the names nameGroupsHtml lists (a larger window lists
     * them again). Only a bubble that does not fit even then is cut.
     * `maxNames`: it lists that many at most (by touch in a low window,
     * round 4 §30), in proportion as well. `leastNames`: fewer in all down
     * to that many (by touch one, round 5 §38; bubbleNamesToFit).
     */
    private fitBubbleNames(bubble: HTMLElement, maxHeight: number, maxNames?: number, leastNames?: number): void {
        const more = bubble.querySelector<HTMLElement>('.badge-tooltip-more[data-name-sizes]');
        if (!more) return;
        const sizes = (more.dataset.nameSizes ?? '').split(',').map(Number);
        const items = [...bubble.querySelectorAll<HTMLElement>('[data-name-group]')];
        const groupOf = (el: HTMLElement) => Number(el.dataset.nameGroup);
        const listed = sizes.map((_, i) => items.filter(el => groupOf(el) === i).length);
        const shown = maxNames === undefined ? listed : bubbleNameCounts(sizes, maxNames).map((n, i) => Math.min(n, listed[i]));
        const total = sizes.reduce((a, b) => a + b, 0);
        const apply = (counts: number[]): void => {
            const seen = sizes.map(() => 0);
            for (const el of items) {
                const g = groupOf(el);
                el.hidden = seen[g]++ >= counts[g];
            }
            for (const head of bubble.querySelectorAll<HTMLElement>('[data-group-head]')) head.hidden = counts[Number(head.dataset.groupHead)] === 0;
            const rest = total - counts.reduce((a, b) => a + b, 0);
            more.hidden = rest <= 0;
            more.textContent = rest > 0 ? strings.focus.tabMoreNames(rest) : '';
        };
        // Its own height, not the one its max-height cuts it to
        const height = (): number => {
            bubble.style.maxHeight = 'none';
            const h = bubble.getBoundingClientRect().height;
            bubble.style.maxHeight = '';
            return h;
        };
        apply(bubbleNamesToFit(sizes, shown, counts => {
            apply(counts);
            return height() <= maxHeight;
        }, leastNames));
    }

    /**
     * The person's siblings the parents' children show in place, drawn
     * elsewhere in the tree (childrenDrawnElsewhere of each parent in view,
     * each once, the person left out). Also the rows of the person menu and
     * the sheet.
     */
    siblingsElsewhereOf(personId: PersonId): PersonId[] {
        const out: PersonId[] = [];
        for (const q of DataManager.getPerson(personId)?.parentIds ?? []) {
            for (const id of this.childrenElsewhereOf(q)) if (id !== personId && !out.includes(id)) out.push(id);
        }
        return out;
    }

    /** The person's siblings in view while the siblings tab shows them (the parents' children, the person left out): they glow while its bubble is open. */
    private shownSiblingsInView(personId: PersonId): PersonId[] {
        const data = DataManager.getData();
        const out = new Set<PersonId>();
        for (const q of this.siblingsShownParents(personId)) {
            for (const id of data.persons[q]?.childIds ?? []) if (id !== personId && this.positions.has(id)) out.add(id);
        }
        return [...out];
    }

    /**
     * The siblings tab in place (§1, a parent in view): "▸ siblings" with its
     * bubble inside (who, by group; the same people as the parents'
     * "▸ children"; what a click does), or "▾ siblings" (active) with the
     * bubble beside it (who was shown, through which parents, the siblings
     * drawn elsewhere as rows that glide to them; a click hides them again,
     * on the parents too).
     */
    private siblingsTabHtml(personId: PersonId, shown: boolean, fullTitle: string, unionChildIds: ReadonlySet<PersonId>, nested = false): string {
        const data = DataManager.getData();
        const inView = this.tabInView;
        const elsewhere = this.siblingsElsewhereOf(personId);
        const aria = (shown ? strings.focus.siblingsTabHideAria : strings.focus.siblingsTabShowAria)(fullTitle);
        const tabHtml = `<button type="button" class="branch-tab sel-tab siblings-tab kind-place${shown ? ' active' : ''}" data-sel-dir="down" data-action="toggle-siblings" aria-pressed="${shown}" aria-label="${this.escapeHtml(aria)}">`
            + branchTabRestHtml(shown ? 'siblingsShown' : 'siblingsHere');
        if (!shown) {
            const state = siblingsTabState(data, personId, inView, unionChildIds, this.childrenShownSet(), this.childrenUnshowable, this.shownChildrenContext());
            const elsewhereLine = elsewhere.length ? `<div class="badge-tooltip-elsewhere">${this.escapeHtml(strings.focus.childrenElsewhereCount(elsewhere.length))}</div>` : '';
            return `${tabHtml}<div class="badge-tooltip"><div class="badge-tooltip-header">${strings.focus.hiddenSiblingsTooltip}</div>`
                + this.siblingGroupsHtml(personId, state?.promised ?? [])
                + `<div class="badge-tooltip-body">${this.escapeHtml(state?.beyondDepth ? strings.focus.siblingsWithParents : strings.focus.siblingsSameAsChildren)}</div>${elsewhereLine}`
                + `<div class="badge-tooltip-action">${strings.focus.placeShowHint}</div></div></button>`;
        }
        const ids = newlyShownSiblingIds(data, personId, inView, this.childrenShownSet(), q => this.childrenVisibleBefore.get(q));
        const via = this.siblingsShownParents(personId)
            .map(q => DataManager.getPerson(q)).filter((p): p is Person => p !== null).map(p => shownNameFull(p, '?')).join(', ');
        return `${tabHtml}</button><div class="badge-tooltip children-bubble siblings-bubble" data-bubble="siblings"><div class="badge-tooltip-header">${strings.focus.siblingsShownTooltip}</div>`
            + this.siblingGroupsHtml(personId, ids)
            + (via ? `<div class="badge-tooltip-body">${this.escapeHtml(strings.focus.siblingsShownVia(via))}</div>` : '')
            + this.elsewhereSectionHtml(elsewhere)
            + (nested ? this.nestedFocusHtml(personId) : '')
            + `<div class="badge-tooltip-action">${strings.focus.siblingsTabHideHint}</div></div>`;
    }

    /**
     * The parents tab in place (§4, an ancestor at the edge of the depth, or
     * a person whose parents a pedigree collapse left out, spec 176):
     * "▸ parents" with its bubble (the parents out of view, what a click
     * does), or "▾ parents" (active) naming the parents shown here; a click
     * hides them again with what they brought.
     */
    private parentsTabHtml(personId: PersonId, shown: boolean, fullTitle: string, nested = false): string {
        const parentIds = DataManager.getPerson(personId)?.parentIds ?? [];
        const items = this.nameGroupsHtml([{ pre: '', items: (shown ? this.shownParentsOf(personId) : parentIds.filter(q => !this.tabInView(q)))
            .map(q => DataManager.getPerson(q))
            .filter((p): p is Person => p !== null && !p.isPlaceholder)
            .map(p => this.bubbleItemHtml(p)) }]);
        const aria = (shown ? strings.focus.parentsTabHideAria : strings.focus.parentsTabShowAria)(fullTitle);
        const button = `<button type="button" class="branch-tab sel-tab parents-tab kind-place${shown ? ' active' : ''}" data-sel-dir="down" data-action="toggle-parents" aria-pressed="${shown}" aria-label="${this.escapeHtml(aria)}">`
            + branchTabRestHtml(shown ? 'parentsShown' : 'parentsHere');
        // Parents laid out but not drawn (a pedigree collapse, LayoutResult.parentsNotBuilt):
        // why, and the focus on the person as the other way (spec 176 K1.1)
        const otherLine = !shown && this.parentsNotBuilt.has(personId);
        const why = otherLine ? `<div class="badge-tooltip-body">${this.escapeHtml(strings.focus.parentsOtherLine)}</div>` : '';
        const body = `<div class="badge-tooltip-header">${shown ? strings.focus.parentsShownTooltip : strings.focus.hiddenParentsTooltip}</div>${items}${why}`;
        const action = `<div class="badge-tooltip-action">${shown ? strings.focus.placeHideHint : strings.focus.placeShowHint}</div>`;
        // Nested (§6), or the parents of a pedigree collapse: the bubble beside the tab, its "◎ Focus on …" a button of its own
        if ((shown && nested) || otherLine) return `${button}</button><div class="badge-tooltip children-bubble" data-bubble="parents">${body}${this.nestedFocusHtml(personId)}${action}</div>`;
        return `${button}<div class="badge-tooltip">${body}${action}</div></button>`;
    }

    /**
     * A tab's bubble opens above the tab; a long one (groups of siblings, a
     * family) near the top went under the bars over the tree or off the
     * screen. Where the room above is too small it opens beside the card
     * (right, else left; .beside-*, its top edge at the card's top, on a low
     * screen moved up as far as it needs), and only where it fits on
     * neither side below the tab (.below, when the room below is larger);
     * by touch (a long press) always below the tab, never above it nor
     * beside the card (round 3 §22, round 4 §30; placeTouchBubble):
     * measured when it opens (bubblePlacement). In the top layer
     * (bubble-layer.ts) it stands at scale 1 in screen pixels whatever the
     * zoom, over the zoom buttons and the bars, whole in the window
     * (bubbleBox); without the top layer it stays on the canvas, above or
     * below its tab. False: by touch no room for the bubble even with one
     * name (placeTouchBubble), the person's menu opens instead.
     */
    private placeBubble(tab: HTMLElement, bubble: HTMLElement, touch = false): boolean {
        bubble.classList.remove('below', 'beside-right', 'beside-left');
        bubble.style.maxHeight = '';
        // The lines a low window left out by touch come back, "More in the person menu" goes (placeTouchBubble)
        for (const el of bubble.querySelectorAll<HTMLElement>(':scope > [data-dropped]')) {
            el.hidden = false;
            delete el.dataset.dropped;
        }
        bubble.querySelectorAll(':scope > .bubble-menu-more').forEach(el => el.remove());
        const layered = bubble.hasAttribute('popover') && bubble.matches(':popover-open');
        const cardEl = tab.closest<HTMLElement>('.person-card');
        // The card grows under the pointer (:hover scale), its tab with it:
        // measured as they will stand once that ends.
        const grown = this.cardGrowth(cardEl);
        const r = grown(tab.getBoundingClientRect());
        const card = grown((cardEl ?? tab).getBoundingClientRect());
        const container = document.getElementById('tree-container')?.getBoundingClientRect();
        const vw = window.innerWidth, vh = window.innerHeight, m = BUBBLE_WINDOW_MARGIN;
        let roomTop = container?.top ?? 0;
        // The bars standing over the tree above the tab (the toolbar, the focus bar, the "Hide shown" button or chip)
        const reach = 130;
        for (const sel of ['.toolbar', '#focus-controls', '#hide-shown-children', '#hide-shown-children-chip']) {
            const el = document.querySelector<HTMLElement>(sel);
            if (!el || el.hidden || el.getClientRects().length === 0) continue;
            const bar = el.getBoundingClientRect();
            if (bar.width === 0 || bar.bottom > r.top || bar.right < r.left - reach || bar.left > r.right + reach) continue;
            roomTop = Math.max(roomTop, bar.bottom);
        }
        // The visible tree under the bars, inside the window's margin (#tree-container may reach under its bottom edge)
        const room = {
            top: Math.max(roomTop, m), bottom: Math.min(container?.bottom ?? vh, vh - m),
            left: Math.max(container?.left ?? 0, m), right: Math.min(container?.right ?? vw, vw - m),
        };
        if (layered && touch) return this.placeTouchBubble(bubble, r, room.top, cardEl?.dataset.id as PersonId | undefined);
        // In the top layer whole in the window: as many names as fit there
        if (layered) this.fitBubbleNames(bubble, vh - 2 * m);
        const measure = (): DOMRect => {
            if (layered) return bubble.getBoundingClientRect();
            const shown = getComputedStyle(bubble).display !== 'none';
            if (!shown) { bubble.style.visibility = 'hidden'; bubble.style.display = 'block'; }
            const rect = grown(bubble.getBoundingClientRect());
            if (!shown) { bubble.style.display = ''; bubble.style.visibility = ''; }
            return rect;
        };
        const b = measure();
        if (b.height === 0) return true;
        const place = bubblePlacement(r, card, { width: b.width, height: b.height }, room, { touch });
        if (!layered) {
            // On the canvas: above the tab or below it, never beside the card
            const below = place === 'below' || (place !== 'above' && bubbleOpensBelow(r, b.height, room.top, room.bottom));
            if (below) bubble.classList.add('below');
            return true;
        }
        // As tall as the window lets it (max-height): cut without a scrollbar
        bubble.classList.toggle('bubble-clipped', b.height >= vh - 2 * m - 0.5);
        const box = bubbleBox(place, r, card, { width: b.width, height: b.height }, room, { width: vw, height: vh });
        bubble.style.left = `${box.left}px`;
        bubble.style.top = `${box.top}px`;
        const beside = place === 'right' || place === 'left';
        bubble.style.setProperty(beside ? '--beside-arrow' : '--arrow-x', `${box.arrow}px`);
        bubble.style.removeProperty(beside ? '--arrow-x' : '--beside-arrow');
        if (place !== 'above') bubble.classList.add(beside ? `beside-${place}` : 'below');
        bubble.classList.toggle('no-arrow', box.noArrow === true);
        return true;
    }

    /**
     * A bubble opened by touch in the top layer (round 5 §33, §34, §38;
     * touchBubbleSide): whole below its tab where it fits there, else whole
     * above it (its arrow at its bottom, on the tab), else on the side with
     * more room listing fewer names, one at least, with "and n more" and its
     * last line (what a click does); the lines between them (a note, the
     * rows of those drawn elsewhere, "◎ Focus on …") are left out from the
     * last one up while it is still too tall, so nothing in it is cut. Never
     * over the app's top bar nor the bars over the tree (`barsTop`, the
     * room's top) nor the bottom navigation (8 px over its top edge, its
     * safe area included; touchBubbleBounds). It lists 8 names at most, in a
     * low window (500 px high or less, whatever its width) 4. A bubble that
     * lists fewer names than it has (by the room, or by that cap: "and n
     * more", round 7 §54) or leaves lines out carries one more line under
     * its names, "More in the person menu" (round 6 §41, insertMenuMoreRow).
     * That line counts in its height always, also where the bubble then
     * shows whole and goes without it, so whether the menu opens in its
     * place does not hang on it. False where not even one name fits on
     * either side: no bubble, the person's menu opens instead
     * (openBubbleByTouch).
     */
    private placeTouchBubble(bubble: HTMLElement, tab: DOMRect, barsTop: number, personId?: PersonId): boolean {
        const vw = window.innerWidth, vh = window.innerHeight;
        const toolbar = document.querySelector<HTMLElement>('.toolbar');
        const barsBottom = Math.max(barsTop, toolbar && toolbar.getClientRects().length > 0 ? toolbar.getBoundingClientRect().bottom : 0);
        const nav = document.querySelector<HTMLElement>('.bottom-bar');
        const navBox = nav && nav.getClientRects().length > 0 && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect() : null;
        const bounds = touchBubbleBounds(barsBottom, { width: vw, height: vh }, navBox);
        const maxNames = vh <= BUBBLE_LOW_WINDOW_HEIGHT ? BUBBLE_LOW_WINDOW_NAMES : undefined;
        bubble.classList.remove('bubble-clipped');
        // All the names it lists at most, then the least it may show (one name)
        const sideOf = (): { side: ReturnType<typeof touchBubbleSide>['side']; room: number; namesCut: boolean } => {
            this.fitBubbleNames(bubble, Infinity, maxNames);
            // Fewer names than it has: some hidden, or "and n more" (also the cap of 8 names, round 7 §54)
            const more = bubble.querySelector<HTMLElement>(':scope > .badge-tooltip-more');
            const namesCut = (!!more && !more.hidden && more.textContent !== '')
                || [...bubble.querySelectorAll<HTMLElement>('[data-name-group]')].some(el => el.hidden);
            const height = bubbleOwnHeight(bubble);
            const fit = touchBubbleSide(tab, height, this.bubbleLeastHeight(bubble, maxNames), bounds);
            return { ...fit, namesCut: namesCut || (fit.side !== 'menu' && height > fit.room + 0.5) };
        };
        // The way to the rest, measured with the bubble always (round 7 §54)
        if (personId) this.insertMenuMoreRow(bubble, personId);
        let { side, room, namesCut } = sideOf();
        // Shown whole (all the names, no line left out): without it
        if (!namesCut && side !== 'menu' && personId) {
            bubble.querySelectorAll(':scope > .bubble-menu-more').forEach(el => el.remove());
            ({ side, room } = sideOf());
        }
        if (side === 'menu') return false;
        this.fitBubbleNames(bubble, room, maxNames, 1);
        const optional = [...bubble.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.hidden && !isEssentialBubbleRow(el));
        while (optional.length > 0 && bubbleOwnHeight(bubble) > room + 0.5) {
            const el = optional.pop()!;
            el.hidden = true;
            el.dataset.dropped = '';
        }
        bubble.style.maxHeight = 'none';
        const b = bubble.getBoundingClientRect();
        const box = touchBubbleBox(side, tab, { width: b.width, height: b.height }, bounds);
        bubble.style.maxHeight = `${box.maxHeight}px`;
        // A safeguard: a bubble still taller than its room is cut, its last line kept
        bubble.classList.toggle('bubble-clipped', b.height > box.maxHeight + 0.5);
        bubble.style.left = `${box.left}px`;
        bubble.style.top = `${box.top}px`;
        bubble.style.setProperty('--arrow-x', `${box.arrow}px`);
        bubble.style.removeProperty('--beside-arrow');
        bubble.classList.toggle('below', side === 'below');
        bubble.classList.toggle('no-arrow', box.noArrow === true);
        return true;
    }

    /**
     * "More in the person menu" (round 6 §41): a line of a bubble opened by
     * touch that is shortened (placeTouchBubble), under its last name ("and
     * n more"), over its last line; a tap closes the bubble and opens the
     * person's menu, as a long press on the card does. Placed anew each time
     * the bubble opens (placeBubble takes it out).
     */
    private insertMenuMoreRow(bubble: HTMLElement, personId: PersonId): void {
        const row = document.createElement('div');
        row.className = 'bubble-menu-more';
        row.setAttribute('role', 'button');
        row.textContent = strings.focus.bubbleMoreInMenu;
        row.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            closeOpenBubble();
            getUI().showPersonBottomSheet(personId, true);
        });
        const more = bubble.querySelector<HTMLElement>(':scope > .badge-tooltip-more');
        const names = [...bubble.querySelectorAll<HTMLElement>(':scope > [data-name-group]')];
        const after = more ?? names[names.length - 1] ?? null;
        if (after) after.after(row);
        else bubble.insertBefore(row, bubble.querySelector(':scope > .badge-tooltip-action'));
    }

    /**
     * The least a bubble opened by touch shows (touchBubbleSide's `least`,
     * round 5 §38): its header, one name (with its group's line), "and n
     * more" and its last line, what a click does. Measured with the names
     * cut to one and its other lines hidden for a moment, those put back as
     * they were (the names placeTouchBubble fits again).
     */
    private bubbleLeastHeight(bubble: HTMLElement, maxNames?: number): number {
        this.fitBubbleNames(bubble, 0, maxNames, 1);
        const rows = [...bubble.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !isEssentialBubbleRow(el));
        const was = rows.map(el => el.hidden);
        rows.forEach(el => { el.hidden = true; });
        const h = bubbleOwnHeight(bubble);
        rows.forEach((el, i) => { el.hidden = was[i]; });
        return h;
    }

    /**
     * A rect inside the card as it will stand once the card's running scale
     * transition (the :hover growth) ends: scaled about the card's centre by
     * the ratio of the end scale to the present one; unchanged when none runs.
     */
    private cardGrowth(cardEl: HTMLElement | null): (rect: DOMRect) => DOMRect {
        const same = (rect: DOMRect): DOMRect => rect;
        const run = cardEl?.getAnimations?.().find(a => (a as CSSTransition).transitionProperty === 'transform');
        if (!cardEl || !run || typeof DOMMatrixReadOnly === 'undefined') return same;
        const frames = (run.effect as KeyframeEffect | null)?.getKeyframes() ?? [];
        const end = frames[frames.length - 1]?.transform;
        if (typeof end !== 'string') return same;
        try {
            const k = new DOMMatrixReadOnly(end).a / new DOMMatrixReadOnly(getComputedStyle(cardEl).transform).a;
            if (!Number.isFinite(k) || Math.abs(k - 1) < 1e-3) return same;
            const c = cardEl.getBoundingClientRect();
            const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
            return rect => new DOMRect(cx + (rect.left - cx) * k, cy + (rect.top - cy) * k, rect.width * k, rect.height * k);
        } catch {
            return same;
        }
    }

    /** What a long press on a tab opens: the tab's bubble (bindTabBubble, bindChildrenBubble); false where it found no room (placeTouchBubble). */
    private bubbleOpeners = new WeakMap<HTMLElement, () => boolean>();

    /**
     * A long press on a card at (x, y): on a tab with a bubble, the bubble
     * opens (true); else, and where the bubble has no room even for one
     * name (round 5 §38), the card's sheet, the person's menu.
     */
    private openBubbleByTouch(x: number, y: number): boolean {
        const pill = pillUnderFinger(x, y);
        const opener = pill ? this.bubbleOpeners.get(pill) : undefined;
        return opener ? opener() : false;
    }

    /**
     * The bubble inside a tab (who, what a click does): with a mouse while
     * the pointer is over the tab, from the keyboard while the tab has the
     * focus (Escape closes it), by touch after a long press until a press
     * elsewhere (a tap on the bubble only closes it). In the top layer
     * (bubble-layer.ts); without it the stylesheet shows it on the canvas.
     */
    private bindTabBubble(host: HTMLElement, tip: HTMLElement): void {
        if (!prepareBubble(tip)) {
            host.addEventListener('mouseenter', () => this.placeBubble(host, tip));
            host.addEventListener('focus', () => this.placeBubble(host, tip));
            return;
        }
        const hover = window.matchMedia?.('(hover: hover)').matches ?? false;
        let byTouch = false;
        const close = (): void => { byTouch = false; hideBubble(tip); };
        const open = (touch = false): boolean => {
            byTouch = touch;
            showBubble(tip, host, close);
            if (this.placeBubble(host, tip, touch)) return true;
            close();
            return false;
        };
        if (hover) {
            host.addEventListener('mouseenter', () => open());
            host.addEventListener('mouseleave', () => { if (!host.matches(':focus-visible')) close(); });
        }
        host.addEventListener('focus', () => { if (host.matches(':focus-visible')) open(); });
        host.addEventListener('blur', () => { if (!(hover && host.matches(':hover'))) close(); });
        host.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || openBubble() !== tip) return;
            e.stopPropagation();
            close();
        });
        tip.addEventListener('click', (e) => {
            if (!byTouch) return;
            e.preventDefault();
            e.stopPropagation();
            close();
        });
        this.bubbleOpeners.set(host, () => open(true));
    }

    /**
     * The "▾ children" bubble beside its tab: opens while a mouse is over the
     * tab or the bubble (the way between them closes it after 150 ms, so the
     * pointer reaches the rows) and while the tab or a row has the keyboard
     * focus; while it is open the card keeps its hover look (index.html), so
     * the bubble stands still the whole way between the tab and its rows; Escape closes it and gives the focus back to the tab. While it
     * is open the person's children in view glow (§6). A row glides the view
     * to the child drawn elsewhere (§4). By touch a long press on the tab
     * opens it below the tab, until a press elsewhere.
     */
    private bindChildrenBubble(personId: PersonId, tab: HTMLElement, bubble: HTMLElement,
        glowIds: () => PersonId[] = () => (DataManager.getPerson(personId)?.childIds ?? []).filter(cid => this.positions.has(cid))): void {
        let closeTimer: ReturnType<typeof setTimeout> | null = null;
        let releaseGlow: (() => void) | null = null;
        const hover = window.matchMedia?.('(hover: hover)').matches ?? false;
        const layered = prepareBubble(bubble);
        const open = (touch = false): boolean => {
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
            if (bubble.classList.contains('open')) return true;
            if (layered) {
                showBubble(bubble, tab, close);
            } else {
                // Measured from the edge row's right side: the row is anchored there
                // and grows to the left (the card's hover shows the relations pill
                // left of the tabs), so the bubble stays over the tab whether or not
                // the card is under the pointer — a bubble that moved with the hover
                // shows and hides under a still pointer at its edge (a hover loop).
                const row = tab.offsetParent as HTMLElement | null;
                const fromRight = (row?.clientWidth ?? 0) - (tab.offsetLeft + tab.offsetWidth / 2);
                bubble.style.left = row ? `calc(100% - ${fromRight}px)` : `${tab.offsetLeft + tab.offsetWidth / 2}px`;
            }
            if (!this.placeBubble(tab, bubble, touch)) {
                close();
                return false;
            }
            bubble.classList.add('open');
            releaseGlow = this.highlightCards(glowIds());
            return true;
        };
        const close = (): void => {
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
            bubble.classList.remove('open');
            hideBubble(bubble);
            releaseGlow?.();
            releaseGlow = null;
        };
        if (layered) this.bubbleOpeners.set(tab, () => open(true));
        const closeSoon = (): void => {
            if (closeTimer) clearTimeout(closeTimer);
            closeTimer = setTimeout(close, CHILDREN_BUBBLE_CLOSE_MS);
        };
        if (hover) {
            for (const el of [tab, bubble]) {
                el.addEventListener('mouseenter', () => open());
                el.addEventListener('mouseleave', closeSoon);
            }
        }
        tab.addEventListener('focus', () => { if (tab.matches(':focus-visible')) open(); });
        for (const el of [tab, bubble]) {
            el.addEventListener('focusout', (e) => {
                const next = (e as FocusEvent).relatedTarget as Node | null;
                if (next && (tab.contains(next) || bubble.contains(next))) return;
                // A click on a row may take the focus from the tab without giving it to the row (Safari)
                if (hover && (bubble.matches(':hover') || tab.matches(':hover'))) return;
                close();
            });
            el.addEventListener('keydown', (e) => {
                if ((e as KeyboardEvent).key !== 'Escape' || !bubble.classList.contains('open')) return;
                e.stopPropagation();
                close();
                tab.focus();
            });
        }
        // The tab's click hides the children (a new render); the bubble's clicks are its own
        tab.addEventListener('click', close);
        bubble.addEventListener('click', (e) => e.stopPropagation());
        bubble.querySelectorAll<HTMLElement>('.children-elsewhere-row').forEach(row => {
            row.addEventListener('click', () => {
                close();
                this.showChildElsewhereStep(row.dataset.personId as PersonId);
            });
        });
        // "◎ Focus on …" of a nested expansion (§6): a new focus, no confirmation (a conscious choice)
        bubble.querySelector<HTMLElement>('.nested-focus-row')?.addEventListener('click', () => {
            close();
            void this.setFocus(personId);
        });
    }

    /**
     * The sibling-order mark of a drawn card (siblingOrderMark): the family
     * view with children shown in place. A candidate (the direct line of a
     * shown family) keeps room on its bottom-right edge whether or not the
     * layout put it out of birth order.
     */
    private siblingOrderOf(id: PersonId): SiblingOrderMark | null {
        if (!this.siblingOrderCandidate(id)) return null;
        const drops = this.dropIds();
        return siblingOrderMark(DataManager.getData(), id, this.positions, this.childrenShownSet(),
            pid => this.childrenVisibleBefore.get(pid), cid => drops.has(cid));
    }

    /**
     * The cards in view only thanks to an expansion in place (children,
     * siblings, parents beyond the depth, other partners; at every level):
     * every card a click of those brought into view, as long as it stays —
     * the children and siblings themselves, the parents and the partners
     * the layout draws with them (a parent's other partner, a shown
     * parent's further marriages). They carry the hatch of the cards shown
     * here (`shown-here`) until the step that brought them is closed. A "?"
     * stand-in keeps its own look.
     */
    private shownHereIds(): ReadonlySet<PersonId> {
        const out = new Set<PersonId>();
        if (this.viewMode !== 'family') return out;
        const data = DataManager.getData();
        const shownCard = (id: PersonId) => this.positions.has(id) && !!data.persons[id] && !data.persons[id].isPlaceholder;
        for (const brought of [this.childrenBroughtIn, this.parentsBroughtIn, this.partnersBroughtIn]) {
            for (const ids of brought.values()) for (const id of ids) if (shownCard(id)) out.add(id);
        }
        // A click rendering for the first time: what is new against the view before it
        const before = this.shownStepBefore;
        if (before) for (const id of this.positions.keys()) if (!before.has(id) && shownCard(id)) out.add(id);
        // The relatives each step promised (the bubbles' lists) are always among them
        for (const pid of this.childrenShownIds) {
            for (const cid of newlyShownChildIds(data, pid, id => this.positions.has(id), this.childrenVisibleBefore.get(pid) ?? new Set())) out.add(cid);
        }
        for (const id of this.parentsShownIds) for (const q of this.shownParentsOf(id)) out.add(q);
        for (const id of this.partnersShownIds) for (const q of this.shownPartnersOf(id)) out.add(q);
        return out;
    }

    /** The card may carry the sibling-order pill: a child its shown parent's view drew before the click. */
    private siblingOrderCandidate(id: PersonId): boolean {
        if (this.viewMode !== 'family' || this.childrenShownIds.length === 0) return false;
        const person = DataManager.getPerson(id);
        return !!person && !person.isPlaceholder && person.parentIds.some(pid =>
            this.childrenShownIds.includes(pid) && !!this.childrenVisibleBefore.get(pid)?.has(id));
    }

    setFocusDepth(up: number, down: number): void {
        if (up !== this.focusDepthUp || down !== this.focusDepthDown) this.forgetBulkSteps();
        this.focusDepthUp = up;
        this.focusDepthDown = down;

        // Save to tree data if setting is LAST_FOCUSED (this DOES export)
        if (this.focusPersonId) {
            DataManager.saveLastFocus(this.focusPersonId, up, down);
            this.recordReload();
            this.render();
        }
    }

    isFocusMode(): boolean {
        // Always in focus mode
        return true;
    }

    getFocusPersonId(): PersonId | null {
        return this.focusPersonId;
    }

    // ==================== DISPLAY VIEW MODE ====================

    getViewMode(): ViewMode {
        return this.viewMode;
    }

    /** Current ancestor depth (generations up) — used for the poster view label. */
    getFocusDepthUp(): number {
        return this.focusDepthUp;
    }

    /** Current descendant depth (generations down) — used for the poster view label. */
    getFocusDepthDown(): number {
        return this.focusDepthDown;
    }

    /** How far the depth steppers reach from the focus now (spec 178 §12: a new ancestor beyond the depth). */
    getMaxFocusDepth(): { up: number; down: number } {
        return this.focusPersonId ? this.maxGenerations(this.focusPersonId) : { up: 0, down: 0 };
    }

    /** A drawn card whose parents the Family view leaves out only for the ancestor depth (the last drawing). */
    isAtDepthEdge(id: PersonId): boolean {
        return this.viewMode === 'family' && this.depthEdge.has(id);
    }

    /**
     * Set + persist the view mode WITHOUT rendering. For callers that follow
     * up with setFocus (which renders) — avoids two overlapping renders.
     */
    presetViewMode(mode: ViewMode): void {
        if (this.viewMode === mode) return;
        if (this.windowView) this.windowView = mode;
        this.viewMode = mode;
        this.resetChildrenShown();
        this.persistViewMode();
    }

    /**
     * A satellite window's view (spec 079 §2): every tree load opens it, and
     * nothing of it is remembered (the main window's last view stays). A
     * switch of the view in the window (setViewMode) becomes its view.
     */
    setWindowView(mode: ViewMode): void {
        this.windowView = mode;
        this.viewMode = mode;
    }

    /**
     * A satellite window's start (spec 079 §1): the person in the centre and
     * the generations the main window had, before the first drawing. Nothing
     * is stored and the view history stays empty (the window's own from now).
     */
    setWindowStart(personId: PersonId, up: number, down: number): void {
        this.focusPersonId = personId;
        this.focusDepthUp = up;
        this.focusDepthDown = down;
    }

    /** A satellite window's start: the fan as the main window had it, kept in this window only (nothing stored). */
    setWindowFan(fan: { generations: number; allGenerations?: boolean; descGenerations: number; shape: string; colorMode: string } & Partial<Record<keyof FanLook, unknown>>): void {
        if (fan.allGenerations) this.fanGenerations = 'all';
        else if (Number.isFinite(fan.generations)) this.fanGenerations = Math.max(FAN_MIN_GENERATIONS, Math.min(FAN_MAX_GENERATIONS, Math.floor(fan.generations)));
        if (Number.isFinite(fan.descGenerations)) this.fanDescGenerations = Math.max(FAN_MIN_DESC_GENERATIONS, Math.min(FAN_MAX_DESC_GENERATIONS, Math.floor(fan.descGenerations)));
        if ((FAN_SHAPES as readonly string[]).includes(fan.shape)) this.fanShape = fan.shape as FanShape;
        if ((FAN_COLOR_MODES as readonly string[]).includes(fan.colorMode)) this.fanColorMode = fan.colorMode as FanColorMode;
        // The main window's current look (spec 118 §10); each invalid field keeps this window's.
        this.fanLookState.set({ style: fan.style, rodScope: fan.rodScope, content: fan.content, portraits: fan.portraits });
    }

    /** Switch the display view mode and re-render. Persisted per tree. */
    /**
     * Resolves when the view is drawn (the canvas overlay waits for it, §8 C5). The mode is the new one at once;
     * `beforeLayout` (the overlay painted) is awaited before the layout.
     */
    async setViewMode(mode: ViewMode, beforeLayout?: () => Promise<void>): Promise<void> {
        if (this.viewMode === mode) return;
        viewStep();
        // The Table view and the others share the person in focus (spec 073 U9):
        // the table's active row's person goes along, and the table opens at the focus.
        const fromTable = this.viewMode === 'table' ? getUI().tableFocusPerson?.(this.focusPersonId) ?? null : null;
        if (mode === 'table') getUI().tableTakeFocus?.(this.focusPersonId);
        // A satellite window's view is switched in its header (spec 079 §2 K2): another tree opens in it too.
        if (this.windowView) this.windowView = mode;
        this.viewMode = mode;
        this.resetChildrenShown();
        this.persistViewMode();
        // Following the research agent opens the fan around its own centre
        // (the person focused before following, a pinned or a chosen one).
        const centre = mode === 'fan' ? getUI().liveFollowFanCenter?.() ?? null : null;
        if (centre && centre !== this.focusPersonId && DataManager.getPerson(centre)) {
            this.fanView?.deactivate();
            await beforeLayout?.();
            // Following's own centre, not a choice of a person (spec 097 §4).
            return this.setFocus(centre, false, undefined, { agent: true });
        }
        if (fromTable && fromTable !== this.focusPersonId && DataManager.getPerson(fromTable)) {
            await beforeLayout?.();
            return this.setFocus(fromTable, true, () => this.centerForViewMode());
        }
        // The modes lay the tree out in different coordinate frames — the
        // pan/zoom state from the previous mode can leave every card outside
        // the viewport (reported on a live tree: switching to descendants
        // showed an empty canvas). Center AFTER the async render finishes so
        // the new cards are measurable. Timeline has its own scroll container.
        await beforeLayout?.();
        await this.renderToEnd();
        this.centerForViewMode();
    }

    /** Re-center the viewport for the current view mode (after a render). */
    centerForViewMode(): void {
        if (STANDALONE_VIEWS.includes(this.viewMode)) return;
        // The descendants chart is focus-at-top: center it and align its top
        // edge, but KEEP the user's current zoom level (user feedback —
        // fitting to screen kept re-zooming under their hands).
        if (this.viewMode === 'descendants') ZoomPan.centerTreeTopKeepScale();
        else ZoomPan.centerOnFocusWithContext();
    }

    /**
     * The view is remembered per tree on this device, for a tree that opens
     * in its last used view (1101), and for a reload of the page.
     */
    private persistViewMode(): void {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || DataManager.isViewMode() || DataManager.isWindowCopy()) return;
        recordLastView(treeId, this.viewMode);
        this.recordReload();
    }

    /**
     * The view a tree load (start, opening or switching a tree) opens in
     * (1101): the family view, or the view last used with the tree on this
     * device when the tree's "Default view" says so. The person always comes
     * from the tree's default person (restoreFromSession).
     */
    loadViewModeForCurrentTree(): void {
        if (this.windowView) {
            this.viewMode = this.windowView;
            return;
        }
        const treeId = DataManager.getCurrentTreeId();
        this.viewMode = chooseStartView(DataManager.getData().defaultView, treeId ? readLastView(treeId) : null);
    }

    /** Note where the work in this tab stands, for a reload of the page (1101). */
    private recordReload(): void {
        const treeId = DataManager.getCurrentTreeId();
        if (!treeId || !this.focusPersonId || DataManager.isViewMode() || DataManager.isWindowCopy()) return;
        recordReloadPoint({
            tree: treeId, person: this.focusPersonId, view: this.viewMode,
            up: this.focusDepthUp, down: this.focusDepthDown,
        });
    }

    /**
     * After a reload of the page: the tree's view, person and depths as they
     * were before it (1101). False (nothing changed) for another tree or a
     * person no longer there (or only a placeholder).
     */
    private applyReloadPoint(point: ReturnType<typeof takeReloadPoint>): boolean {
        if (!point || point.tree !== DataManager.getCurrentTreeId()) return false;
        const person = DataManager.getPerson(point.person as PersonId);
        if (!person || person.isPlaceholder) return false;
        this.viewMode = point.view;
        this.focusPersonId = person.id;
        const maxGen = this.maxGenerations(person.id);
        this.focusDepthUp = point.up ?? maxGen.up;
        this.focusDepthDown = point.down ?? maxGen.down;
        return true;
    }

    /**
     * Clear the focus back/forward history. Called on tree load/switch so the
     * programmatic focus a load performs doesn't seed history; stale entries
     * from another tree would be skipped anyway, this just keeps it tidy.
     */
    resetFocusHistory(): void {
        this.fanView?.deactivate();
        this.history = emptyViewHistory();
        this.viewStandIn = null;
        this.historySeq++;
        this.updateNavButtons();
    }

    /** Is there a previous view to go back to? */
    canGoBack(): boolean {
        return this.history.back.length > 0;
    }

    /** Is there a view to go forward to (after going back)? */
    canGoForward(): boolean {
        return this.history.forward.length > 0;
    }

    /** The view as a history entry: the focus and the children shown (null: no focus). */
    private currentHistoryEntry(): ViewHistoryEntry | null {
        if (!this.focusPersonId) return null;
        return {
            focus: this.focusPersonId,
            shown: this.childrenShownIds.map(id => {
                const zoom = this.childrenZoom.get(id), anchorScreen = this.childrenAnchorScreen.get(id);
                const siblingsOf = [...this.siblingsShownFor].find(([, parents]) => parents.includes(id))?.[0];
                const bulk = this.bulkShownFor.get(id);
                return {
                    id,
                    visibleBefore: this.childrenVisibleBefore.get(id) ?? new Set<PersonId>(),
                    broughtIn: this.childrenBroughtIn.get(id) ?? new Set<PersonId>(),
                    ...(zoom ? { zoom } : {}),
                    ...(anchorScreen ? { anchorScreen } : {}),
                    ...(siblingsOf ? { siblingsOf } : {}),
                    ...(bulk ? { bulk } : {}),
                };
            }).concat(this.parentsShownIds.map(id => {
                const zoom = this.parentsZoom.get(id), anchorScreen = this.parentsAnchorScreen.get(id);
                return {
                    id,
                    parents: true as const,
                    visibleBefore: new Set<PersonId>(),
                    broughtIn: this.parentsBroughtIn.get(id) ?? new Set<PersonId>(),
                    ...(zoom ? { zoom } : {}),
                    ...(anchorScreen ? { anchorScreen } : {}),
                    ...(this.parentsWithSiblings.has(id) ? { siblingsOf: id } : {}),
                };
            })).concat(this.partnersShownIds.map(id => {
                const zoom = this.partnersZoom.get(id), anchorScreen = this.partnersAnchorScreen.get(id);
                const partnerUnions = this.partnersShownUnions.get(id), partnerOffered = this.partnersOffered.get(id);
                return {
                    id,
                    partners: true as const,
                    visibleBefore: new Set<PersonId>(),
                    broughtIn: this.partnersBroughtIn.get(id) ?? new Set<PersonId>(),
                    ...(zoom ? { zoom } : {}),
                    ...(anchorScreen ? { anchorScreen } : {}),
                    ...(partnerUnions ? { partnerUnions: [...partnerUnions] } : {}),
                    ...(partnerOffered ? { partnerOffered } : {}),
                };
            })),
        };
    }

    /** A new step of the history: the view before it goes back, forward is cleared, ↩ shows. */
    private pushHistoryStep(before: ViewHistoryEntry | null): void {
        if (!before) return;
        pushViewStep(this.history, before);
        this.viewStandIn = null;
        this.historySeq++;
        this.updateNavButtons();
        viewStep();
    }

    /** The pan and zoom the history takes the view for (historyView: the stand-in after a step over a new focus). */
    private historyTransform(): ViewTransform {
        return historyView(ZoomPan.getTransform(), this.viewStandIn);
    }

    /** Set the children shown in place as a history entry has them (no render). */
    private applyShownSnapshot(all: readonly ShownChildrenSnapshot[]): void {
        const parents = all.filter(s => s.parents);
        this.parentsShownIds = parents.map(s => s.id);
        this.parentsBroughtIn = new Map(parents.map(s => [s.id, s.broughtIn] as const));
        this.parentsZoom = new Map(parents.filter(s => s.zoom).map(s => [s.id, s.zoom!] as const));
        this.parentsAnchorScreen = new Map(parents.filter(s => s.anchorScreen).map(s => [s.id, s.anchorScreen!] as const));
        this.parentsWithSiblings = new Set(parents.filter(s => s.siblingsOf).map(s => s.id));
        const partners = all.filter(s => s.partners);
        this.partnersShownIds = partners.map(s => s.id);
        this.partnersBroughtIn = new Map(partners.map(s => [s.id, s.broughtIn] as const));
        this.partnersZoom = new Map(partners.filter(s => s.zoom).map(s => [s.id, s.zoom!] as const));
        this.partnersAnchorScreen = new Map(partners.filter(s => s.anchorScreen).map(s => [s.id, s.anchorScreen!] as const));
        this.partnersShownUnions = new Map(partners.filter(s => s.partnerUnions).map(s => [s.id, [...s.partnerUnions!]] as const));
        this.partnersOffered = new Map(partners.filter(s => s.partnerOffered).map(s => [s.id, [...s.partnerOffered!]] as const));
        const shown = all.filter(s => !s.parents && !s.partners);
        this.childrenShownIds = shown.map(s => s.id);
        this.childrenVisibleBefore = new Map(shown.map(s => [s.id, s.visibleBefore] as const));
        this.childrenBroughtIn = new Map(shown.map(s => [s.id, s.broughtIn] as const));
        this.childrenZoom = new Map(shown.filter(s => s.zoom).map(s => [s.id, s.zoom!] as const));
        this.childrenAnchorScreen = new Map(shown.filter(s => s.anchorScreen).map(s => [s.id, s.anchorScreen!] as const));
        this.siblingsShownFor = new Map();
        for (const s of shown) {
            if (s.siblingsOf) this.siblingsShownFor.set(s.siblingsOf, [...(this.siblingsShownFor.get(s.siblingsOf) ?? []), s.id]);
        }
        this.bulkShownFor = new Map(shown.filter(s => s.bulk).map(s => [s.id, s.bulk!] as const));
        if (all.length === 0) this.childrenShownDrift.clear();
    }

    /**
     * Navigate one step through the view history. A view with another focus
     * comes back with the children it showed (centred on the focus, as a new
     * focus is; the pan and zoom it had when it was left stand in for the
     * centred view while it stays, so a jump before it goes forward to where
     * it landed); within the focus the children shown change as a click
     * changes them (the transition of §1, the step's card in place, the zoom
     * of §5 back); a jump's pan and zoom come back as they were. Outside the
     * family view a step of the children shown alone is skipped. Skips
     * persons deleted meanwhile.
     */
    private async navigateHistory(dir: 'back' | 'forward'): Promise<void> {
        viewStep();
        const entry = this.currentHistoryEntry();
        if (!entry) {
            this.updateNavButtons();
            return;
        }
        // How "Hide others" and the view stand now: a step of the selection laid out whole retraces them (K1.13 §1.2)
        const current: ViewHistoryEntry = {
            ...entry, hideOthers: getUI().selectionHideOthers?.() ?? false,
            ...(this.viewMode === 'family' || this.viewMode === 'descendants' ? { viewMode: this.viewMode } : {}),
        };
        this.finishChildrenTransition();
        const family = this.viewMode === 'family';
        const currentView = this.historyTransform();
        const target = stepViewHistory(this.history, dir, current, currentView,
            id => !!DataManager.getPerson(id),
            // outside the family view a step of the children alone is skipped; so is a view that is the current one
            e => e.focus !== current.focus || e.hideOthers !== undefined || (family && (!sameShown(e.shown, current.shown) || !!e.view)),
            id => this.cardScreenCenter(id));
        if (!target) {
            this.updateNavButtons();
            return;
        }
        this.historySeq++;
        this.viewStandIn = null;
        if (target.hideOthers !== undefined && target.focus === current.focus && sameShown(target.shown, current.shown)) {
            await this.restoreHideOthers(target);
            this.updateNavButtons();
            return;
        }
        if (target.focus !== current.focus) {
            this.pendingShown = target.shown;
            this.suppressHistoryPush = true;
            try {
                await this.setFocus(target.focus);
            } finally {
                this.suppressHistoryPush = false;
                this.pendingShown = null;
            }
            // Centred on the focus: the view the focus had when it was left stands in for this one
            if (target.leftView) this.viewStandIn = { view: target.leftView, landed: ZoomPan.getTransform() };
            return;
        }
        if (!sameShown(target.shown, current.shown)) {
            await this.restoreChildrenShown(current.shown, target, target.anchorId ?? target.shown[0]?.id ?? current.shown[0]?.id ?? target.focus);
        } else if (target.view) {
            this.restoreTransform(target.view);
        }
        this.updateNavButtons();
    }

    /**
     * Change the children shown from `current` to the history entry's, in one
     * render, as the click of that step would (or its opposite): the cards
     * move, grow out of their stem or shrink into it (§1); the step's card
     * keeps its place on the screen ("Hide shown children" again: the first
     * card where it stood before); the zoom of §5 goes back as closing gives
     * it back, and comes again when its scale still stands.
     */
    private async restoreChildrenShown(current: readonly ShownChildrenSnapshot[], target: ViewHistoryEntry, anchorId: PersonId): Promise<void> {
        const targetKeys = new Set(target.shown.map(shownKey));
        const currentKeys = new Set(current.map(shownKey));
        const closing = current.filter(s => !targetKeys.has(shownKey(s)));
        const opening = target.shown.filter(s => !currentKeys.has(shownKey(s)));
        // A "▸ ∞" whose names were shown one by one (round 6 §42): fewer marriages close, more open
        for (const s of current) {
            const t = target.shown.find(x => shownKey(x) === shownKey(s));
            if (!t || samePartnerUnions(s, t)) continue;
            if ((t.partnerUnions?.length ?? 0) > (s.partnerUnions?.length ?? 0)) opening.push(t);
            else closing.push(s);
        }
        const scene = this.captureChildrenScene();
        const beforeAll = new Map(this.positions);
        const anchorScreen = this.childrenAnchorScreen.get(anchorId) ?? this.parentsAnchorScreen.get(anchorId) ?? this.partnersAnchorScreen.get(anchorId);
        const involved = new Map<PersonId, ReadonlySet<PersonId>>();
        for (const s of [...closing, ...opening]) {
            if (!s.parents) involved.set(s.id, s.broughtIn);
            else for (const [q, b] of this.parentsInvolved(s.id, s.broughtIn)) if (!involved.has(q)) involved.set(q, b);
        }
        this.applyShownSnapshot(target.shown);
        await this.renderInternal();
        const dir: ChildrenTransitionDir = opening.length > 0 ? 'open' : 'close';
        const restoreView = dir === 'close' && !!target.restoreView;
        const shift = this.keepCardInPlace(anchorId, beforeAll, restoreView);
        const scale = ZoomPan.getScale();
        let zoomTo: number | null = null;
        if (dir === 'close') {
            const zooms = closing.map(s => s.zoom).filter(z => !!z);
            if (zooms.length > 0 && scale === zooms[zooms.length - 1].after) zoomTo = zooms[0].before;
        } else {
            const zooms = opening.map(s => s.zoom).filter(z => !!z);
            if (zooms.length > 0 && scale === zooms[0].before) zoomTo = zooms[zooms.length - 1].after;
        }
        // Back over "Hide shown children": the step's card where it stood before it
        const landAt = dir === 'open' && target.restoreView ? target.anchorAt ?? null : null;
        let pivot = restoreView && zoomTo !== null && anchorScreen ? this.landingPivot(anchorId, anchorScreen, zoomTo) : null;
        if (landAt && zoomTo !== null) pivot = this.landingPivot(anchorId, landAt, zoomTo);
        else if (landAt) {
            const now = this.cardScreenCenter(anchorId);
            if (now) {
                const dx = (now.x - landAt.x) / scale, dy = (now.y - landAt.y) / scale;
                ZoomPan.shiftWorld(dx, dy);
                shift.x += dx;
                shift.y += dy;
            }
        }
        const siblingsStep = opening.filter(s => s.siblingsOf === anchorId && !s.parents).map(s => s.id);
        const parentsStep = opening.some(s => s.parents && s.id === anchorId);
        const partnersStep = opening.some(s => s.partners && s.id === anchorId);
        const glow = dir !== 'open' ? undefined
            : partnersStep ? () => this.highlightCards(this.shownPartnersOf(anchorId), CHILDREN_GLOW_MS)
            : parentsStep ? () => this.glowParents(anchorId, siblingsStep)
                : siblingsStep.length > 0 ? () => this.glowShown(siblingsStep, anchorId)
                    : opening.some(s => s.id === anchorId) ? () => this.glowShown([anchorId], null) : undefined;
        this.playChildrenTransition(scene, dir, anchorId, shift, involved, zoomTo, glow, pivot);
    }

    /**
     * A step of the window's selection laid out whole (spec 189 K1.13 §1.2),
     * back or forward: the view it left (the Descendants, CH1) and "Hide
     * others" as they were, in one drawing, then the pan and zoom.
     */
    private async restoreHideOthers(target: ViewHistoryEntry): Promise<void> {
        const view = target.viewMode && target.viewMode !== this.viewMode ? target.viewMode : null;
        if (view) {
            this.presetViewMode(view);
            getUI().updateViewModeUI?.();
        }
        this.filterRendering = null;
        getUI().setSelectionHideOthers?.(target.hideOthers ?? false);
        // The filter changed: its drawing runs (renderForFilter); else the view drawn anew
        if (this.filterRendering) await this.filterRendering;
        else if (view) await this.renderInternal();
        if (target.view) this.restoreTransform(target.view);
    }

    /**
     * Before the window's selection is laid out whole ("K not shown ›", spec
     * 189 K1.13 §1.2): the view as it stands, with "Hide others" as it is and
     * the view it leaves (`viewMode`, the Descendants), as one step of the
     * history (↩ puts them back).
     */
    pushHideOthersStep(hideOthers: boolean, viewMode?: 'family' | 'descendants'): void {
        const before = this.currentHistoryEntry();
        if (!before) return;
        this.pushHistoryStep({ ...before, hideOthers, ...(viewMode ? { viewMode } : {}), view: this.historyTransform() });
    }

    /** Put the pan and zoom back as a history entry has them (at once). */
    private restoreTransform(view: ViewTransform): void {
        ZoomPan.finishAnimation();
        ZoomPan.zoomAroundWorldPoint(0, 0, view.scale, 0, t => t);
        const t = ZoomPan.getTransform();
        ZoomPan.shiftWorld((t.tx - view.tx) / t.scale, (t.ty - view.ty) / t.scale);
    }

    /**
     * Run a move of the view to a card drawn elsewhere (a line link's
     * "child ↗", a row of "Already in the tree elsewhere") as a step of the
     * history: the pan and zoom before it come back with ↩. `move` says
     * whether it moves the view (a glide still under way counts); one that
     * moves nothing (the cards stood in view) adds no step.
     */
    private jumpStep(move: () => boolean): void {
        const before = this.currentHistoryEntry();
        const view = ZoomPan.getTransform();
        if (move() && before) this.pushHistoryStep({ ...before, view });
    }

    /** Move the view to a child drawn elsewhere in the tree (§4), as a step of the history. */
    showChildElsewhereStep(childId: PersonId): void {
        this.jumpStep(() => this.showChildElsewhere(childId));
    }

    /**
     * The line-link tabs of a card ("parents ↗", "child ↗", "children ↗"),
     * in the card's order, each with the people at the other end of its
     * left-out line (the person menu's "↗ Go to …" rows, round 6 §40).
     */
    lineJumpsOf(personId: PersonId): Array<{ kind: 'linkParents' | 'linkChild' | 'linkChildren'; ids: PersonId[] }> {
        const links = this.lineLinks.get(personId);
        return lineLinkTabs(links).map(kind => ({ kind, ids: [...(kind === 'linkParents' ? links!.parentIds : links!.childIds)] }));
    }

    /** What a card's line-link tab does (lineLinkTabHtml): the view to the other end, as a step of the history; the focus stays. */
    jumpAlongLine(personId: PersonId, toParents: boolean): void {
        const links = this.lineLinks.get(personId);
        if (!links) return;
        this.jumpStep(() => this.jumpToPersons(toParents ? links.parentIds : links.childIds));
    }

    /**
     * A focus set from a card's tab (§2: ◎ parents / siblings / family,
     * "+ family"): the tree is rebuilt around the person and the confirmation
     * "◎ Focused on {name} | ↩ Back" offers the previous view. A focus from
     * the menu, the fan, the timeline or the search is a choice of its own
     * and goes without it (setFocus).
     */
    async focusFromTab(personId: PersonId): Promise<void> {
        const person = DataManager.getPerson(personId);
        if (!person || personId === this.focusPersonId) return this.setFocus(personId);
        await this.setFocus(personId);
        if (this.focusPersonId !== personId || !this.canGoBack()) return;
        showFocusToast(shownNameFull(person, '?'), () => { void this.goBack(); });
    }

    /** Navigate to the previous view (browser back); resolves once the view is drawn and placed. */
    goBack(): Promise<void> {
        return this.navigateHistory('back');
    }

    /** Navigate to the next view after going back (browser forward). */
    goForward(): Promise<void> {
        return this.navigateHistory('forward');
    }

    /** Show/hide the floating back & forward buttons to match history state. */
    updateNavButtons(): void {
        const canBack = this.canGoBack();
        const canForward = this.canGoForward();
        const back = document.getElementById('focus-back-btn');
        if (back) back.style.display = canBack ? '' : 'none';
        const fwd = document.getElementById('focus-forward-btn');
        if (fwd) fwd.style.display = canForward ? '' : 'none';
        // The legend pill shares the bottom-left corner: it moves above the buttons while they show.
        document.body.classList.toggle('focus-nav-shown', canBack || canForward);
        // The map's status bar makes room for forward too. A class, not a :has() on the button's
        // style: such a :has() restyled the whole page on every step of a pan or a zoom on a phone
        // (any inline style written, the canvas's transform too; NALEZY 3. 12.).
        document.body.classList.toggle('focus-nav-forward', canForward);
    }

    /** @deprecated use updateNavButtons */
    updateBackButton(): void {
        this.updateNavButtons();
    }

    /**
     * Refill the shared place suggestions from the tree's own places, so typing
     * a place offers what this family already uses (see src/places.ts — nothing
     * is downloaded). Most-used first: the browser keeps datalist order.
     */
    /**
     * The place suggestions after a render, on the idle time: they read the
     * whole tree, and only a place field typed into needs them (spec 160 U2).
     */
    schedulePlacesDatalist(): void {
        if (this.placesDatalistQueued) return;
        this.placesDatalistQueued = true;
        const run = (): void => {
            this.placesDatalistQueued = false;
            this.updatePlacesDatalist();
        };
        const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
        if (idle) idle(run, { timeout: 2000 });
        else setTimeout(run, 0);
    }

    updatePlacesDatalist(): void {
        const list = document.getElementById('places-datalist');
        if (!list) return;
        // The tree's places only once per state of the data: every render
        // walked the whole tree for them (spec 160 U2b).
        const data = DataManager.getData();
        const revision = DataManager.getRevision();
        const lang = getCurrentLanguage();   // the order is by the language
        const seen = this.placesDatalistOf;
        if (seen && seen.data === data && seen.revision === revision && seen.lang === lang
            && list.childElementCount === seen.count) return;
        const places = placeList(data, lang);
        this.placesDatalistOf = { data, revision, lang, count: places.length };
        // Rebuilding the datalist on every render is wasted DOM work; only
        // refresh it when the place list actually changed.
        const sig = places.map(p => p.display).join('\u0001');
        if (sig === this.placesDatalistSig && list.childElementCount === places.length) return;
        this.placesDatalistSig = sig;
        list.innerHTML = places
            .map(p => `<option value="${this.escapeHtml(p.display)}"></option>`)
            .join('');
    }

    /** Number of visible (non-placeholder) persons — used by the descendants badge. Nobody seen only through a view link counts. */
    getVisiblePersonCount(): number {
        let count = 0;
        for (const id of this.outputPeople().keys()) {
            if (!DataManager.getPerson(id)?.isPlaceholder) count++;
        }
        return count;
    }

    /**
     * Descendants badge count: BLOOD descendants only (focus excluded) —
     * partners and step-relatives are visible context, not descendants.
     */
    getDescendantCount(): number {
        if (!this.bloodDescendantIds) return this.getVisiblePersonCount();
        let count = 0;
        for (const id of this.outputPeople().keys()) {
            if (id === this.focusPersonId) continue;
            if (this.bloodDescendantIds.has(id) && !DataManager.getPerson(id)?.isPlaceholder) count++;
        }
        return count;
    }

    isDescendantsFullFamilies(): boolean {
        if (this.descendantsFullFamilies === null) {
            this.descendantsFullFamilies = SettingsManager.isDescendantsFullFamiliesDefault();
        }
        return this.descendantsFullFamilies;
    }

    /** Ad hoc override from the badge toggle (does not touch the setting). */
    setDescendantsFullFamilies(enabled: boolean): void {
        this.descendantsFullFamilies = enabled;
    }

    /**
     * The person selected in another window (null: none), marked now and at
     * every draw: their card's ring, their sectors of the Fan, their row of
     * the Timeline, their places on the Map.
     */
    setWindowSelected(id: PersonId | null): void {
        const changed = id !== this.windowSelectedId;
        this.windowSelectedId = id;
        if (changed) this.pictureStale();
        document.querySelectorAll<HTMLElement>('.person-card').forEach(card => {
            card.classList.toggle('window-selected', !!id && card.dataset.id === id);
        });
        this.markTimelineWindowSelected();
        if (!changed) return;
        if (this.viewMode === 'fan') this.fanView?.redraw();
        if (this.viewMode === 'map') getUI().revealMapPerson(null);
    }

    /** The Timeline's row of the person selected in another window. */
    private markTimelineWindowSelected(): SVGGElement | null {
        const id = this.windowSelectedId;
        let row: SVGGElement | null = null;
        document.querySelectorAll<SVGGElement>('#timeline-container .timeline-bar[data-person-id]').forEach(g => {
            const on = !!id && g.dataset.personId === id;
            g.classList.toggle('window-selected', on);
            if (on) row = g;
        });
        return row;
    }

    /**
     * Another window's selection in the Fan, the Timeline or the Map (spec
     * 079 §2): marked, and the view moves (its zoom kept) only when the mark
     * is out of view; the focus never changes.
     */
    revealWindowSelected(id: PersonId): void {
        if (this.viewMode === 'fan') {
            this.fanView?.revealPerson(id);
        } else if (this.viewMode === 'timeline') {
            this.markTimelineWindowSelected();
            this.scrollTimelineToPerson(id);
        } else if (this.viewMode === 'map') {
            getUI().revealMapPerson(id);
        }
    }

    /** The Timeline scrolled to the person's row when it is out of view (a centre chosen in another window, spec 110 §3). */
    revealTimelinePerson(id: PersonId): void {
        if (this.viewMode !== 'timeline') return;
        this.scrollTimelineToPerson(id);
    }

    /**
     * The Timeline scrolled to a person's row when it is out of view (below
     * the sticky bar); a long timeline's row not drawn yet is found by its
     * place among the rows and drawn by the scroll.
     */
    private scrollTimelineToPerson(id: PersonId, behavior: ScrollBehavior = 'smooth'): void {
        const d = this.timelineDraw;
        const g = this.timelineGeometry();
        if (!d || !g || !d.container.isConnected) return;
        const i = d.model.rows.findIndex(r => r.personId === id);
        if (i < 0) return;
        const box = d.container;
        const rowTop = g.rowsTop + g.tops[i];
        // The whole row (an open one is taller), as far as it fits under the bar.
        // Under the bar the pinned row may stand (spec 128 §6); over the bottom a phone's sheet (§11).
        const over = this.timelineStickyHeight();
        const under = getUI().timelineSheetInset();
        const rowH = Math.min(g.tops[i + 1] - g.tops[i], box.clientHeight - g.bar - over - under - 16);
        const viewTop = box.scrollTop + g.bar + over;
        const viewBottom = box.scrollTop + box.clientHeight - under;
        if (rowTop < viewTop) box.scrollBy({ top: rowTop - viewTop - 8, behavior });
        else if (rowTop + rowH > viewBottom) box.scrollBy({ top: rowTop + rowH - viewBottom + 8, behavior });
    }

    getWindowSelected(): PersonId | null {
        return this.windowSelectedId;
    }

    /**
     * Highlight a set of persons in the tree (search results): matched cards get
     * 'search-hit', all others 'search-dim'. Pass null to clear. Pure DOM class
     * toggling — the layout is never recomputed.
     */
    setHighlight(ids: Set<PersonId> | null): void {
        // An empty set is an active search with no match: dim everything.
        // Only null (no search) clears the highlight.
        this.highlightIds = ids;
        this.pictureStale();
        document.querySelectorAll('.person-card').forEach(el => {
            const card = el as HTMLElement;
            card.classList.remove('search-hit', 'search-dim');
            if (!this.highlightIds || card.classList.contains('placeholder')) return;
            const id = card.dataset.id as PersonId | undefined;
            if (id) card.classList.add(this.highlightIds.has(id) ? 'search-hit' : 'search-dim');
        });
        // Timeline bars mirror the same highlight classes.
        document.querySelectorAll('.timeline-bar').forEach(el => {
            const bar = el as SVGElement;
            bar.classList.remove('search-hit', 'search-dim');
            if (!this.highlightIds) return;
            const id = bar.getAttribute('data-person-id') as PersonId | null;
            if (id) bar.classList.add(this.highlightIds.has(id) ? 'search-hit' : 'search-dim');
        });
    }

    /**
     * "Where evidence is missing → Show in tree": the people in `ids` get a
     * dashed frame, everyone else dims (cards and fan sectors). Null ends it.
     * Class toggling only; re-applied on every render. `faint`: people shown
     * beside them with a lighter frame instead of dimmed. `selection`: the
     * window's selection (spec 098 §9): the focus is never dimmed, outside it
     * the card carries the tag "outside the selection". `connecting`: of the
     * faint, the people who join the selection to the focus (fainter, with
     * the tag "connecting person", also in the accessible name; spec 189
     * K1.13 §1.2).
     */
    setEvidenceHighlight(ids: Set<PersonId> | null, faint: Set<PersonId> | null = null, selection = false,
        connecting: ReadonlySet<PersonId> | null = null): void {
        this.evidenceIds = ids;
        this.evidenceFaintIds = ids ? faint : null;
        this.evidenceIsSelection = !!ids && selection;
        this.evidenceConnectingIds = ids && selection ? connecting : null;
        this.applyEvidenceHighlight();
        // The fan's legend chip names a highlighted family line (spec 114 §6).
        this.fanView?.refreshLegend();
    }

    /** The Evidence mode: each card framed by its level (full / partial / none); null ends it. */
    setEvidenceLevels(levels: Map<PersonId, EvidenceLevel> | null): void {
        this.evidenceLevelMap = levels;
        this.applyEvidenceHighlight();
    }

    getEvidenceHighlight(): ReadonlySet<PersonId> | null {
        return this.evidenceIds;
    }

    /**
     * The fan's preview of a family line under the mouse (spec 114 §5): its
     * sectors marked as when highlighted, the others less dimmed; it covers
     * the highlighted group while it lasts. Null ends it.
     */
    setFanRodPreview(group: { hit: ReadonlySet<PersonId>; faint: ReadonlySet<PersonId> } | null): void {
        if (!group && !this.fanRodPreview) return;
        this.fanRodPreview = group;
        this.applyEvidenceHighlight();
    }

    private fanRodPreview: { hit: ReadonlySet<PersonId>; faint: ReadonlySet<PersonId> } | null = null;
    /** The highlight is the window's selection's (setEvidenceHighlight). */
    private evidenceIsSelection = false;
    /** Of the selection's faint people, those who join it to the focus (K1.13 §1.2): their cards say so. */
    private evidenceConnectingIds: ReadonlySet<PersonId> | null = null;

    /** A card's class while a group is highlighted: in it, shown faintly beside it, or dimmed (the selection's focus never). */
    private evidenceClass(id: PersonId): string {
        if (this.evidenceIds?.has(id)) return 'evidence-hit';
        if (this.evidenceFaintIds?.has(id)) return 'evidence-faint';
        return this.evidenceIsSelection && id === this.focusPersonId ? '' : 'evidence-dim';
    }

    /**
     * The focused person outside the window's selection (spec 098 §9): fully
     * shown with the tag "outside the selection" on the card's top edge, said
     * in its accessible name too. Not in the fan (its centre only undimmed).
     */
    private markOutsideSelection(card: HTMLElement): void {
        const id = card.dataset.id as PersonId | undefined;
        const outside = !!id && this.evidenceIsSelection && id === this.focusPersonId
            && !this.evidenceIds?.has(id) && !this.evidenceFaintIds?.has(id);
        const had = !!card.querySelector(':scope > .card-tag--outside');
        card.classList.toggle('sel-outside', outside);
        this.markSelectionCenter(card, outside);
        // A person who joins the selection to the focus (spec 189 K1.13 §1.2): fainter than the selection's
        // spouses, the tag "connecting person" on the card's top edge and in the accessible name (CH2)
        const connecting = !!id && !outside && this.evidenceIsSelection && !!this.evidenceConnectingIds?.has(id);
        this.markSelectionAria(card, outside ? 'outside' : connecting ? 'connecting' : null);
        this.markConnecting(card, connecting);
        if (outside === had) return;
        if (outside) {
            const tag = document.createElement('span');
            tag.className = 'card-tag card-tag--outside';
            tag.setAttribute('aria-hidden', 'true');
            tag.textContent = strings.selection.outside;
            card.append(tag);
        } else {
            card.querySelectorAll(':scope > .card-tag--outside').forEach(t => t.remove());
        }
    }

    /** The connecting person's look (markOutsideSelection): class and tag, only the card's appearance (no layout). */
    private markConnecting(card: HTMLElement, connecting: boolean): void {
        card.classList.toggle('sel-connecting', connecting);
        const tag = card.querySelector(':scope > .card-tag--connecting');
        if (connecting === !!tag) return;
        if (!connecting) {
            tag?.remove();
            return;
        }
        const t = document.createElement('span');
        t.className = 'card-tag card-tag--connecting';
        t.setAttribute('aria-hidden', 'true');
        t.textContent = strings.selection.connectingTag;
        card.append(t);
    }

    /**
     * The card's accessible name with what it is to the window's selection:
     * "– outside the selection" (the focus outside it), "– connecting person"
     * (K1.13 §1.2), or its own name. The own name is kept beside the one set,
     * so a name the card got anew since is taken as its own.
     */
    private markSelectionAria(card: HTMLElement, what: 'outside' | 'connecting' | null): void {
        const now = card.getAttribute('aria-label');
        if (now === null) return;
        const ours = card.dataset.ariaSet !== undefined && now === card.dataset.ariaSet;
        const base = ours ? card.dataset.ariaBase ?? now : now;
        const want = what === 'outside' ? strings.selection.outsideAria(base) : what === 'connecting' ? strings.selection.connecting(base) : base;
        if (want === base) {
            if (ours) card.setAttribute('aria-label', base);
            delete card.dataset.ariaBase;
            delete card.dataset.ariaSet;
            return;
        }
        card.dataset.ariaBase = base;
        card.dataset.ariaSet = want;
        card.setAttribute('aria-label', want);
    }

    /**
     * "◎ Focus on {name}" on the bottom edge of the focused card outside the
     * window's selection (spec 098 §13): the focus to the selection's centre
     * (UI.selectionCenterOffer says whether and whom: Family or Descendants,
     * part of the selection drawn, no agent followed, a centre that is not
     * the focus). A tab on the card's bottom edge (hidden children) keeps its
     * place: the button ends before it.
     */
    private markSelectionCenter(card: HTMLElement, outside: boolean): void {
        const offer = outside ? getUI().selectionCenterOffer?.() ?? null : null;
        let btn = card.querySelector<HTMLButtonElement>(':scope > .card-tag--center');
        if (!offer) {
            if (btn) {
                btn.remove();
                this.placeChildAddTab(card);
            }
            return;
        }
        const text = strings.selection.focusCenter(offer.name);
        const aria = strings.selection.focusCenterAria(offer.name, offer.label);
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'card-tag card-tag--center';
            btn.dataset.action = 'focus-selection-center';
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                getUI().focusSelectionCenter?.();
            });
            // The card's own keys (Enter opens its menu) stay out of the button's.
            btn.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
            });
            card.append(btn);
        }
        if (btn.dataset.center !== offer.id || btn.dataset.text !== text) {
            btn.dataset.center = offer.id;
            btn.dataset.text = text;
            const mark = document.createElement('span');
            mark.className = 'card-tag-mark';
            mark.setAttribute('aria-hidden', 'true');
            mark.textContent = '◎';
            const words = document.createElement('span');
            words.className = 'card-tag-text';
            words.textContent = text;
            btn.replaceChildren(mark, words);
        }
        btn.setAttribute('aria-label', aria);
        btn.title = aria;
        this.fitCenterButton(card, btn);
        this.placeChildAddTab(card);
    }

    /**
     * The centre's button ends before a tab on the card's bottom edge
     * (measured as drawn; none: its own max-width). Under a mouse, when it
     * reaches the "+ child" tab's place, it also leaves room for that tab
     * just right of it (placeChildAddTab): the tab, shown while the pointer
     * is on the card, never covers the button, whatever the font.
     */
    private fitCenterButton(card: HTMLElement, btn: HTMLElement): void {
        btn.style.removeProperty('max-width');
        const cr = card.getBoundingClientRect();
        if (cr.width === 0 || card.offsetWidth === 0) return;
        const scale = cr.width / card.offsetWidth;
        const br = btn.getBoundingClientRect();
        let limit = Infinity;
        for (const el of card.querySelectorAll<HTMLElement>(':scope > .branch-tab, :scope > .line-link')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.bottom <= br.top || r.top >= br.bottom || r.left <= br.left) continue;
            limit = Math.min(limit, (r.left - br.left) / scale - 4);
        }
        const slot = this.childAddSlot(card);
        if (slot && btn.offsetLeft + btn.offsetWidth + CHILD_ADD_GAP > slot.left) {
            limit = Math.min(limit, slot.end - CHILD_ADD_TAB - CHILD_ADD_GAP - btn.offsetLeft);
        }
        if (limit < Infinity) btn.style.maxWidth = `${Math.max(0, Math.floor(limit))}px`;
    }

    /**
     * Where the "+ child" tab stands at rest (card px from the padding edge):
     * `left` in the middle of the bottom edge, or just left of the
     * bottom-right pills when they reach the middle; `end` = the right end
     * of its row (the pills, else the status corner or the edges' inset).
     * null: no tab here (none on the card, or no mouse to show it).
     */
    private childAddSlot(card: HTMLElement): { left: number; end: number } | null {
        if (!card.querySelector(':scope > .edge-bottom-center')) return null;
        if (typeof window.matchMedia === 'function' && !window.matchMedia('(hover: hover)').matches) return null;
        const width = card.clientWidth;
        const pills = card.querySelector<HTMLElement>(':scope > .edge-bottom-right');
        if (pills && pills.offsetWidth) {
            const end = pills.offsetLeft - CHILD_ADD_GAP;
            return { left: Math.min(width / 2, end - CHILD_ADD_TAB / 2) - CHILD_ADD_TAB / 2, end };
        }
        return { left: width / 2 - CHILD_ADD_TAB / 2, end: width - (card.classList.contains('has-status') ? 40 : 12) };
    }

    /** The centre's button again (the following of the agent switched on or off, §13). */
    refreshSelectionCenter(): void {
        const id = this.focusPersonId;
        if (!id) return;
        const card = this.cardElement(id);
        if (card) this.markOutsideSelection(card);
    }

    private applyEvidenceHighlight(): void {
        this.pictureStale();
        const mark = (el: Element, id: string | null | undefined): void => {
            el.classList.remove('evidence-hit', 'evidence-faint', 'evidence-dim');
            if (!this.evidenceIds || !id) return;
            const cls = this.evidenceClass(id as PersonId);
            if (cls) el.classList.add(cls);
        };
        document.querySelectorAll<HTMLElement>('.person-card').forEach(card => {
            mark(card, card.dataset.id);
            this.markOutsideSelection(card);
            card.classList.remove('evl-full', 'evl-partial', 'evl-none');
            const level = card.dataset.id ? this.evidenceLevelMap?.get(card.dataset.id as PersonId) : undefined;
            if (level) card.classList.add(`evl-${level}`);
        });
        const preview = this.fanRodPreview;
        document.querySelectorAll<HTMLElement>('[data-fan-person]').forEach(seg => {
            const id = seg.dataset.fanPerson as PersonId | undefined;
            if (!preview || !seg.closest('#fan-chart')) { mark(seg, id); return; }
            seg.classList.remove('evidence-hit', 'evidence-faint', 'evidence-dim');
            if (id) seg.classList.add(preview.hit.has(id) ? 'evidence-hit' : preview.faint.has(id) ? 'evidence-faint' : 'evidence-dim');
        });
        document.getElementById('fan-chart')?.classList.toggle('fan-rod-preview', !!preview);
        this.applyFanHighlightEdges();
        document.body.classList.toggle('evidence-mode', !!this.evidenceIds || !!this.evidenceLevelMap);
    }

    /**
     * The highlighted sectors of the fan outlined in a layer over all of them
     * (spec 114 §5): a dashed copy of each one's outline, whole (a stroke on
     * the sector itself hides under its neighbours' gaps).
     */
    private applyFanHighlightEdges(): void {
        const svg = document.querySelector<SVGSVGElement>('#fan-chart svg.fan-svg');
        if (!svg) return;
        svg.querySelectorAll('.fan-hl-layer').forEach(e => e.remove());
        const hits = svg.querySelectorAll<SVGGElement>('[data-fan-person].evidence-hit');
        if (!hits.length) return;
        const NS = 'http://www.w3.org/2000/svg';
        const layer = document.createElementNS(NS, 'g');
        layer.setAttribute('class', 'fan-hl-layer');
        layer.setAttribute('pointer-events', 'none');
        layer.setAttribute('aria-hidden', 'true');
        for (const g of hits) {
            const shape = g.querySelector<SVGElement>('.fan-fill, .fan-focus-disc');
            if (!shape) continue;
            const edge = document.createElementNS(NS, shape.tagName === 'circle' ? 'circle' : 'path');
            for (const a of shape.tagName === 'circle' ? ['cx', 'cy', 'r'] : ['d']) {
                const v = shape.getAttribute(a);
                if (v !== null) edge.setAttribute(a, v);
            }
            edge.setAttribute('class', 'fan-hl-edge');
            layer.appendChild(edge);
        }
        svg.appendChild(layer);
    }

    private updateFocusUI(switchesLater = false): void {
        this.updateNavButtons();
        this.updateChildrenShownUI(switchesLater);
        updateDefaultFocusButtons();
        const focusControls = document.getElementById('focus-controls');
        const focusName = document.getElementById('focus-name');
        const focusCount = document.getElementById('focus-person-count');
        const depthUpSelect = document.getElementById('focus-depth-up') as HTMLSelectElement | null;
        const depthDownSelect = document.getElementById('focus-depth-down') as HTMLSelectElement | null;

        // Toolbar focus elements (for tablet landscape)
        const toolbarFocusName = document.getElementById('toolbar-focus-name');
        const toolbarFocusCount = document.getElementById('toolbar-focus-count');
        const toolbarDepthUp = document.getElementById('toolbar-depth-up') as HTMLSelectElement | null;
        const toolbarDepthDown = document.getElementById('toolbar-depth-down') as HTMLSelectElement | null;
        // Descendants badge depth (↓ only — the chart forces ancestorDepth=0).
        const descDepthDown = document.getElementById('descendants-depth-down') as HTMLSelectElement | null;

        if (!focusControls) return;

        // Get toolbar-focus element for tablet view
        const toolbarFocus = document.querySelector('.toolbar-focus') as HTMLElement | null;

        // Hide everything if there are no persons in the tree
        const totalCount = DataManager.getAllPersons().length;
        if (totalCount === 0) {
            focusControls.classList.add('hidden');
            document.body.classList.remove('has-focus-panel');
            if (toolbarFocus) toolbarFocus.style.display = 'none';
            if (toolbarFocusName) toolbarFocusName.textContent = '';
            if (toolbarFocusCount) toolbarFocusCount.textContent = '';
            // No name of a tree gone from view stays behind (a locked tree's copy in a satellite).
            if (focusName) focusName.textContent = '';
            if (focusCount) focusCount.textContent = '';
            return;
        }

        // Show toolbar-focus if it was hidden (and we have persons)
        if (toolbarFocus) toolbarFocus.style.display = '';

        if (this.focusPersonId) {
            const person = DataManager.getPerson(this.focusPersonId);
            const displayName = person ? shownName(person) : '?';

            // Update floating focus controls
            if (focusName) {
                focusName.textContent = displayName;
            }
            // Update toolbar focus (tablet)
            if (toolbarFocusName) {
                toolbarFocusName.textContent = displayName;
            }

            // Update person count (visible / total) — people, not the "?" stand-ins for unknown parents.
            // Nobody seen only through a link "linked in the view only": the counts are the tree's.
            const isPerson = (id: PersonId): boolean => !DataManager.getPerson(id)?.isPlaceholder;
            const visibleCount = [...this.outputPeople().keys()].filter(isPerson).length;
            const countText = strings.focus.personCount(visibleCount, DataManager.getAllPersons().filter(p => !p.isPlaceholder).length);

            if (focusCount) {
                focusCount.textContent = countText;
            }
            if (toolbarFocusCount) {
                toolbarFocusCount.textContent = countText;
            }

            // Update generation select options based on available data
            const maxGen = this.maxGenerations(this.focusPersonId);
            this.updateGenerationSelect(depthUpSelect, maxGen.up, this.focusDepthUp);
            this.updateGenerationSelect(depthDownSelect, maxGen.down, this.focusDepthDown);
            // Also update toolbar selects
            this.updateGenerationSelect(toolbarDepthUp, maxGen.up, this.focusDepthUp);
            this.updateGenerationSelect(toolbarDepthDown, maxGen.down, this.focusDepthDown);
            // Descendants badge depth select (mirrors focus-depth-down).
            this.updateGenerationSelect(descDepthDown, maxGen.down, this.focusDepthDown);

            focusControls.classList.remove('hidden');
            // The phone draws the tree under the panel row (CSS).
            document.body.classList.add('has-focus-panel');
        } else {
            focusControls.classList.add('hidden');
            document.body.classList.remove('has-focus-panel');
            // Clear toolbar focus display when no focus person
            if (toolbarFocusName) toolbarFocusName.textContent = '';
            if (toolbarFocusCount) toolbarFocusCount.textContent = '';
        }

        // Toggle tree-locked body class
        document.body.classList.toggle('tree-locked', DataManager.isTreeLocked());
    }

    /**
     * Update a generation select element with options from 1 to maxValue.
     */
    private updateGenerationSelect(select: HTMLSelectElement | null, maxValue: number, currentValue: number): void {
        if (!select) return;

        // Clear existing options
        select.innerHTML = '';

        // Add options from 1 to maxValue
        for (let i = 1; i <= maxValue; i++) {
            const option = document.createElement('option');
            option.value = String(i);
            option.textContent = String(i);
            select.appendChild(option);
        }

        // Set current value (clamped to available range)
        const clampedValue = Math.min(currentValue, maxValue);
        select.value = String(clampedValue);

        // Update internal state if clamped
        if (select.id === 'focus-depth-up' && clampedValue !== this.focusDepthUp) {
            this.focusDepthUp = clampedValue;
        } else if (select.id === 'focus-depth-down' && clampedValue !== this.focusDepthDown) {
            this.focusDepthDown = clampedValue;
        }

        // The visible "− n +" stepper fronting this (hidden) select.
        syncDepthStepper(select);
    }

    exportFocusedData(): void {
        if (!this.focusPersonId) return;

        // The people of the view as laid out (layout algorithm determines
        // visibility via selectFocusSubgraph), nobody seen only through a
        // link "linked in the view only"
        const visibleIds = this.getVisiblePersonIds();

        DataManager.exportFocusedJSON(visibleIds);
    }

    /**
     * Current layout geometry (positions/connections/spouse lines) for the
     * poster export, the book and the minimap. Empty when nothing is rendered.
     * The outputs lay out WITHOUT the links "linked in the view only" (their
     * own layout of the view; `includeView: true` — the minimap — takes the
     * screen's, ghosts and all). `spacing`: laid out with that spacing (the
     * image export's own, spec 069 §4); the view's when absent.
     */
    getPosterLayout(opts: { includeView?: boolean; spacing?: TreeSpacing } = {}): {
        positions: Map<PersonId, Position>; connections: Connection[]; spouseLines: SpouseLine[]; omittedEdges: OmittedEdge[];
    } {
        if (!opts.includeView) {
            const { positions, connections, spouseLines, omittedEdges } = this.outputLayout(opts.spacing);
            return { positions, connections, spouseLines, omittedEdges };
        }
        return {
            positions: this.positions,
            connections: this.withoutEdgeRoom(this.connections, this.config, this.edgeRoomIds, this.viewEdgeRoom),
            spouseLines: this.spouseLines,
            omittedEdges: this.omittedEdges,
        };
    }

    /**
     * The focus depth the outputs name (the poster's footer): the view's, at
     * most as far as the tree itself reaches — a shown family's generations
     * count on screen only.
     */
    getOutputFocusDepth(): { up: number; down: number } {
        const focus = this.focusPersonId;
        if (!this.viewLayer || !focus) return { up: this.focusDepthUp, down: this.focusDepthDown };
        const max = maxGenerationsWithSiblings(DataManager.getData(), focus);
        return { up: Math.min(this.focusDepthUp, max.up), down: Math.min(this.focusDepthDown, max.down) };
    }

    /**
     * Get focused data as StromData object (for creating new tree from focus)
     */
    getFocusedData(): import('./types.js').StromData | null {
        if (!this.focusPersonId || this.positions.size === 0) return null;
        // Shared, self-consistent slice logic (glue + cleaned relations +
        // pruned sources) — same as "make a tree from this view".
        // Nobody seen only through a link "linked in the view only".
        return extractSubtree(DataManager.getData(), this.getVisiblePersonIds());
    }

    /** Every partnership shown inline (the expanded display), as the layout's DisplayPolicy.autoExpand. */
    showsAllPartnerships(): boolean {
        return this.showAllPartnerships;
    }

    /**
     * Toggle showing all partnerships inline.
     */
    toggleShowAllPartnerships(): void {
        this.showAllPartnerships = !this.showAllPartnerships;
        this.render();
    }

    /**
     * Compute set of persons who are presumed deceased:
     * - Has death date, OR
     * - Birth year is more than 120 years ago, OR
     * - Is an ancestor of someone who is presumed deceased
     */
    private computePresumedDeceased(): Set<PersonId> {
        // Shared with the poster export (single source of the † rule).
        // Once per state of the tree and year (spec 160 U2); the set is shared, never changed.
        const year = new Date().getFullYear();
        return DataManager.derived('presumed-deceased', String(year), data => presumedDeceasedSet(data, year)) as Set<PersonId>;
    }

    /**
     * Get all trees for cross-tree matching
     * Returns a Map of treeId -> { name, data }
     * Only available when not in view mode and there are multiple visible trees
     */
    private async getAllTreesForCrossTreeMatching(): Promise<Map<TreeId, { name: string; data: StromData }> | null> {
        // Don't do cross-tree matching in view mode, or when the user turned
        // the connection badges off (also skips the per-tree decrypt cost).
        if (DataManager.isViewMode()) return null;
        if (!SettingsManager.getCardSignals().crossTree) return null;
        // A window of its own shows one tree (its ⇄ would switch that window to another tree): no ⇄ there.
        if (getWindowRole() === 'satellite') return null;

        // Cached per tree (stamped by lastModifiedAt): loading + decrypting
        // every tree's data on every render was a real cost on big setups.
        return CrossTree.getTreesDataForMatching(TreeManager);
    }

    /** The people that are a child of some partnership. */
    private partnershipChildIds(): Set<PersonId> {
        return new Set(Object.values(DataManager.getData().partnerships).flatMap(p => p.childIds));
    }

    /**
     * Draw the cards (synchronous: the other trees were read before,
     * renderInternal). A live load (`live`) matches them to the cards drawn
     * by person id instead of drawing all anew (placeCard). True: the cards
     * come in batches, each fitted on its own.
     */
    private renderCards(canvas: HTMLElement, allTrees: Map<TreeId, { name: string; data: StromData }> | null, live: LiveRender | null, firstDraw = false): boolean {
        const currentTreeId = DataManager.getCurrentTreeId();
        this.pathIds = null;
        const inParts = this.drawsInParts(live);
        if (!this.drawsInView()) this.dropPicture();
        this.childrenSigns?.clear();
        this.childrenSigns = null;
        let parts: CardParts | null = null;

        // Optional lineage markers: classify once per render (the Timeline draws no cards; its signs: timelineBranchSigns).
        // A link "linked in the view only" stands as if real: the family it shows takes its branch.
        const layoutData = this.viewLayer?.data ?? DataManager.getData();
        const branches = (SettingsManager.isBranchMarkingOn() && this.viewMode !== 'timeline' && this.focusPersonId)
            ? classifyBranches(layoutData, this.focusPersonId)
            : null;
        const branchMap: Map<PersonId, BranchSet> | null = branches?.map ?? null;
        // R5: two same-gender parents → the lines are numbered (tag letters 1 / 2).
        canvas.classList.toggle('branch-numbered', !!branches?.numbered);

        // Descendants / family views de-emphasize context-only people (step-
        // relatives, or in-laws shown only for context). The membership rule is
        // shared verbatim with the poster export via computeIndirectIds — the
        // single source of truth for the `indirect` set. Descendants view also
        // keeps the blood set for the badge count.
        this.bloodDescendantIds = null;
        let indirectIds: Set<PersonId> | null = null;
        if (this.focusPersonId && (this.viewMode === 'descendants' || this.viewMode === 'family')) {
            const data = DataManager.getData();
            if (this.viewMode === 'descendants') {
                this.bloodDescendantIds = collectBloodDescendants(data, this.focusPersonId);
            }
            // The family a view link shows is no context-only relative: read as laid out.
            indirectIds = computeIndirectIds(layoutData, this.focusPersonId, this.viewMode, this.positions.keys());
        }

        // Persons that are a child of some partnership (the layout engine only
        // treats those as siblings) — computed once, not per card.
        const partnershipChildIds = this.partnershipChildIds();
        // Deceased cue without a death date (same rule as the poster export).
        const presumedDeceased = this.computePresumedDeceased();
        // At-a-glance signals (evidence, story, action badge): shared context.
        let signalCtx = this.signalContext();
        this.signalsStale = false;
        // Citations in a tree that knows its facts' origin were made in Strom (the bubble says so).
        const originKnown = treeKnowsOrigin(signalCtx.data, signalCtx.reliability);
        this.edgeViews = this.computeEdgeViews(signalCtx);
        const edgeAll = this.researchEdgeMode() === 'all';
        const edgeMotion = this.researchEdgeMotion();
        canvas.querySelectorAll('.edge-link-pill, .view-link-label').forEach(el => el.remove());
        // The agent's arcs turn in step (one phase for every card, kept across redraws).
        let spinDelay = spinPhase();
        // The veils of portraits on their way pulse in one phase (spec 116 §1.1): the canvas's, each host's own
        // too (a card kept by a live load keeps its phase), so a veil drawn later pulses with the others.
        let imgPhase = imgPhaseDelay();
        canvas.style.setProperty('--img-phase', imgPhase);
        this.wireImageLoads();
        this.scheduleImagePriority();
        // The previews whole or small for the cards just drawn (their avatar's size may have changed).
        this.scheduleCardImagesInView();
        let renderedAt = Date.now();
        this.observeTreeOnScreen();
        // The lines of details the card type draws (Detailed, Register, Custom), null for Compact and Normal.
        const cardFields = SettingsManager.getEffectiveCardFields();
        // The next measure reads the other trees the cards are matched against now (the ⇄ pill).
        this.lastCrossTrees = allTrees;
        // Cards of details were measured with room for the pills on their bottom
        // edge; a card whose pills came out otherwise (the other trees were not
        // read yet) asks for one more render.
        const measuresEdgeRoom = !!this.customMetrics;
        let edgeRoomStale = false;
        // Marriage-order pills (T13): one per union, at most one per card, at
        // the corner pointing to the person whose marriages it counts; laid
        // out with the card's top-edge tabs (placeUnionOrderPill).
        const orderBadges = unionOrderBadges(DataManager.getData(),
            { positions: this.positions, spouseLines: this.spouseLines }, DataManager.getData(), this.focusPersonId);
        const orderSlots = this.unionOrderSlots(orderBadges, partnershipChildIds, signalCtx);
        this.measureCardTabs(partnershipChildIds);
        const shownHere = this.shownHereIds();
        // The ⇄ pills of all the cards in one matching pass (findCrossTreeMatches below reads the cache).
        this.prepareCrossTreePills(this.positions.keys(), allTrees);

        const normalCard = SettingsManager.getCardDensity() === 'normal';
        // No photo on the card (spec 176 K2.1): no avatar on any card, its signals on the card's corner (as on Compact).
        const photoShown = SettingsManager.getCardPhoto().show;
        // View mode (spec 153 §2): the cards keep their size (the classes as today), without their edit and research marks.
        const browse = DataManager.isBrowse();
        // The lists that highlight people on the card (spec 189 §6): in view mode only those for recipients.
        const alertMarks = this.cardAlertMarks();
        /** The card's classes by what the person is in this view (without the photo and the signals): its element's and its drawing's from far. */
        const stateClasses = (id: PersonId, person: Person, avatar: string): string => {
            let classes = 'person-card' + (person.isPlaceholder ? ' placeholder' : ' ' + person.gender) + avatar;
            // Add focused class if this is the focus person
            if (this.focusPersonId && id === this.focusPersonId) {
                classes += ' focused';
            }
            if (this.windowSelectedId && id === this.windowSelectedId) classes += ' window-selected';
            // Add locked class if person is locked
            if (DataManager.isPersonLocked(id)) {
                classes += ' locked';
            }
            // Search highlight (re-applied on every render so it survives one).
            if (this.highlightIds && !person.isPlaceholder) {
                classes += this.highlightIds.has(id) ? ' search-hit' : ' search-dim';
            }
            // A person of a family shown "linked in the view only" (the hook of its look: package C).
            if (this.viewLayer?.ghostIds.has(id) && this.viewLayer.ghostOf.get(id)) classes += ' view-ghost';
            if (shownHere.has(id)) classes += ' shown-here';
            if (this.evidenceIds) classes += ` ${this.evidenceClass(id)}`;
            const evl = this.evidenceLevelMap?.get(id);
            if (evl) classes += ` evl-${evl}`;
            // Optional lineage marker (focus and placeholders never tagged); R4: both lines at once.
            const branchSet = branchMap && !person.isPlaceholder ? branchMap.get(id) : undefined;
            if (branchSet?.paternal) classes += ' branch-paternal';
            if (branchSet?.maternal) classes += ' branch-maternal';
            if (branchSet?.descendant) classes += ' branch-descendant';
            // Descendants/family view: de-emphasize context-only relatives.
            if (indirectIds?.has(id)) {
                classes += ' indirect';
            }
            return classes;
        };
        const drawOne = (id: PersonId, pos: Position): void => {
            const person = DataManager.getPerson(id);
            if (!person) return;
            // The portrait a load of images brings (spec 116): its state on the avatar, in the tooltip and the aria-label.
            const imgView = person.isPlaceholder ? NO_CARD_IMAGE
                : cardImageView(imgStateOf(`person:${id}:photo`, !!person.photo), !!shownPhoto(`person:${id}:photo`, person.photo));

            const card = document.createElement('div');
            let avatar = '';
            // The avatar circle is always present in normal/detailed density
            // (initials by default); a photo just fills it instead. `has-photo`
            // marks the photo case for styling/tests; `has-avatar` every card
            // with the avatar, which takes the view's photo size (index.html
            // body[data-card-photo], spec 103 K2.1). A portrait on its way
            // counts as a photo (spec 116 §1.3).
            if (!person.isPlaceholder && SettingsManager.getCardDensity() !== 'compact' && photoShown) {
                avatar = imgView.photo ? ' has-avatar has-photo' : ' has-avatar';
            }
            let classes = stateClasses(id, person, avatar);
            // A person of a family shown "linked in the view only".
            const ghostOf = this.viewLayer?.ghostIds.has(id) ? this.viewLayer.ghostOf.get(id) : undefined;
            const signals = cardSignalInfo(person, signalCtx);
            // The other trees the person is also in (the ⇄ pill, its bubble row, the aria-label).
            const crossTreeMatches: CrossTree.CrossTreeMatch[] = allTrees && currentTreeId && !person.isPlaceholder
                ? CrossTree.findCrossTreeMatches(currentTreeId, person, allTrees) : [];
            const crossTreeGroups = CrossTree.groupCrossTreeMatches(crossTreeMatches);
            if (signals.action || signals.showAgent || signals.doneSince !== null) classes += ' has-signal';
            if (signals.actions.length >= 2) classes += ' has-signal-stack';
            // The one mark of sources and reliability (spec 066 P4 §1), bottom right inside the card.
            const statusMark = signals.showStatus ? statusMarkHtml(signals.status, { mark: true }) : '';
            if (statusMark) classes += ' has-status';
            // View mode keeps it: reliability is no check (spec 166 K2.7).
            const statusHtml = statusMark;
            if (statusHtml && signals.status) this.statusAriaShown.set(id, cardStatusAria(signals.status));
            else this.statusAriaShown.delete(id);
            // A narrow card (compact): the bottom-right edge's pills take their short forms (spec 066 P4 §2).
            if (this.config.cardWidth < 160) classes += ' edge-narrow';
            card.className = classes;
            card.style.left = canvasX(pos.x) + 'px';
            card.style.top = pos.y + 'px';
            // The height "by content": the card's own height (top-aligned in its band).
            // A Normal card whose name takes more than two rows: its own height (T40).
            if (this.config.personHeights && normalCard) {
                if (this.config.personHeights.has(id)) card.style.height = `${this.cardHeightOf(id)}px`;
            } else if (this.config.personHeights) card.style.setProperty('--card-custom-h', `${this.cardHeightOf(id)}px`);
            card.dataset.id = id;
            // The lineage in words for screen readers (the marker itself is a pseudo-element, never read).
            const branchSet = branchMap && !person.isPlaceholder ? branchMap.get(id) : undefined;
            const branchAria = branchAriaId(branchSet, !!branches?.numbered);
            if (branchAria) card.setAttribute('aria-describedby', branchAria);
            else card.removeAttribute('aria-describedby');
            if (ghostOf) {
                card.dataset.viewGhost = '';
                card.dataset.viewHypo = ghostOf.hypo;
                card.dataset.viewVariant = ghostOf.variant;
            }

            card.onclick = (e) => {
                // A long-press just opened the bottom sheet — swallow this click.
                if (card.dataset.suppressClick) { delete card.dataset.suppressClick; return; }
                const target = e.target as HTMLElement;
                if (target.classList.contains('add-btn') || target.classList.contains('branch-tab')) return;
                // Don't open context menu when clicking on badge buttons or their children
                if (target.closest('.hidden-partners-btn')) return;
                // A mark of the card (spec 066 P4 §5 round 2): by touch its bubble with its action;
                // with a mouse what it signals — the badge, the agent, the story — and the lock and
                // the sibling order as the card. The status mark is the status tip's (status-tip.ts).
                const mark = target.closest<HTMLElement>('[data-mark]');
                const kind = mark?.dataset.mark;
                // The stack of badges (two or three signals): by mouse, finger or keyboard (a click
                // without a pointer) the menu of what to open, or straight what the research knows.
                // The highlight's mark (spec 189 §6): its panel, by mouse, finger or keyboard.
                // During the tour (1221 §2): a person of its range moves the tour; another one's bubble makes the card small.
                if (mark && kind === 'ua') {
                    e.stopPropagation();
                    if (getUI().alertTourGoTo(id)) return;
                    getUI().openAlertPanel(id, null, mark, { focus: e.detail === 0 ? '[data-ua]' : undefined });
                    getUI().alertTourMinimize();
                    return;
                }
                // The count of a collapsed part (§9): the part shown, then the panel at its first highlighted person.
                if (mark && kind === 'ua-branch') {
                    e.stopPropagation();
                    const first = mark.dataset.personId as PersonId | undefined;
                    const tab = mark.nextElementSibling as HTMLElement | null;
                    if (tab?.classList.contains('branch-tab')) tab.click();
                    if (first) setTimeout(() => getUI().openAlertPanel(first, null), 0);
                    return;
                }
                if (mark && kind === 'badge-stack') {
                    e.stopPropagation();
                    getUI().openCardSignalsMenu(id, mark, e.detail === 0);
                    return;
                }
                if (mark && kind !== 'status') {
                    if (window.matchMedia?.('(pointer: coarse)').matches) {
                        e.stopPropagation();
                        getUI().openCardMarkTip(id, mark);
                        return;
                    }
                    if (kind === 'badge' || kind === 'agent' || kind === 'story') {
                        e.stopPropagation();
                        if (kind === 'story') getUI().openPersonStory(id);
                        else getUI().openCardSignal(id, kind === 'agent' ? 'agent' : mark.dataset.signal ?? '');
                        return;
                    }
                }
                getUI().showContextMenu(id, e);
            };

            // Keyboard (review S37): the card is a button; Space (the menu key,
            // Shift+F10) opens the same person menu as a click, Enter the
            // person's editor (spec 178 §12). setAttribute keeps the name
            // plain text (never parsed as HTML).
            card.tabIndex = 0;
            card.setAttribute('role', 'button');
            const personAlerts = person.isPlaceholder ? [] : alertMarks.get(id) ?? [];
            card.setAttribute('aria-label', this.cardAriaLabel(person, signals, {
                years: cardFields ? '' : cardYears(person),
                crossTrees: crossTreeGroups.length,
                locked: DataManager.isPersonLocked(id),
                alerts: personAlerts.length ? alertNames(personAlerts) : '',
            }));
            card.addEventListener('keydown', (e) => {
                // ↓ on the stack of badges opens its menu, as Enter and Space do (their click).
                const stack = e.key === 'ArrowDown' ? (e.target as HTMLElement).closest?.<HTMLElement>('.card-signal-stack') : null;
                if (stack) {
                    e.preventDefault();
                    getUI().openCardSignalsMenu(id, stack, true);
                    return;
                }
                if (e.target !== card) return;
                // Enter edits the person (spec 178 §12) where the tree can be edited; Space, the menu key and
                // Shift+F10 open the person menu (Enter too in view mode and a copy to read only).
                const menuKey = e.key === ' ' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
                if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !DataManager.isReadOnly()) {
                    e.preventDefault();
                    getUI().openPersonEditorFromCard(id);
                    return;
                }
                if (!menuKey && e.key !== 'Enter') return;
                e.preventDefault();
                openCardMenuFromKeyboard(card);
            });

            // Touch: long-press opens the mobile bottom sheet (coarse pointer only).
            getUI().attachCardLongPress(card, id, (x, y) => this.openBubbleByTouch(x, y));

            // The name as shown: the given name with the title before it, the
            // person's own lastName (maiden name for women) with the title
            // after it (src/person-name.ts) — the two lines of a split name.
            // With a married surname and Settings → "Surname display" on 'both',
            // the birth surname is a quiet row of its own (.card-birth) on the
            // normal and the field cards; never on the compact one.
            const { given: displayName, surname: displaySurname, birthNote } = shownNameParts(person, '?');
            // Tooltip and screen reader: the whole name with the note ("Marie Nováková (roz. Dvořáková)").
            const fullTitle = shownNameFull(person, '?');

            // Birth year for the card meta row (the year range replaces the dagger).
            // An estimate in words (spec 178 §17): "kolem 1855 – před 1919".
            const birthYear = person.birthDate ? cardYear(person.birthDate) : '';

            const partnerships = DataManager.getPartnerships(id);

            // Hidden parents, siblings (children of a union, as the layout
            // counts them) or children: a branch tab each (one rule with the
            // marriage-order pill's layout, src/marriage-order.ts).
            const hiddenTabs = this.relativesTabs(id, partnershipChildIds);
            const hasHiddenChildren = hiddenTabs.includes('children');
            const childrenShown = hiddenTabs.includes('childrenShown');
            // Siblings in place (a parent in view, §1): "▸ siblings" / "▾ siblings"
            const siblingsHere = hiddenTabs.includes('siblingsHere');
            const siblingsShown = hiddenTabs.includes('siblingsShown');

            let html = '';

            // The descendants chart hides relatives BY DESIGN — "hidden relative"
            // badges would be noise there, and their click action (re-focus)
            // changes nothing inside the filtered view. Skip them entirely.
            const showHiddenBadges = this.viewMode !== 'descendants';

            // Branch tabs (top-right edge slot): one pill per hidden direction,
            // in the order of the generations (parents, siblings, children; a
            // line link at its relation's place, branchTabsInOrder), each in
            // the look of what its click does (§2: in place, focus, jump).
            // Built into a string here; assembled into the edge container below.
            let branchTabsHtml = '';
            const tabHtml = new Map<BranchTab, string>();
            if (showHiddenBadges) {
                // Parents folded away for children shown in place (§2): the dashed
                // tab hides those children again and brings the parents back
                const foldedBy = hiddenTabs.includes('parentsFolded') ? this.foldedFor.get(id) : undefined;
                const foldedByPerson = foldedBy ? DataManager.getPerson(foldedBy) : null;
                if (foldedBy && foldedByPerson) {
                    const byName = shownNameFull(foldedByPerson, '?');
                    tabHtml.set('parentsFolded', `<button type="button" class="branch-tab sel-tab kind-place folded" data-sel-dir="down" data-action="unfold-parents" data-shown-id="${this.escapeHtml(foldedBy)}" aria-label="${this.escapeHtml(strings.focus.parentsFoldedAria(byName))}">`
                        + branchTabRestHtml('parentsFolded')
                        + `<div class="badge-tooltip"><div class="badge-tooltip-header">${strings.focus.parentsFoldedHeader}</div>`
                        + `<div class="badge-tooltip-body">${this.escapeHtml(strings.focus.parentsFoldedBody(byName))}</div>`
                        + `<div class="badge-tooltip-action">${strings.focus.parentsFoldedHint}</div></div></button>`);
                }
                // An ancestor at the edge of the depth (§4): its parents in place
                const parentsPlace = hiddenTabs.includes('parentsShown') ? 'parentsShown' : hiddenTabs.includes('parentsHere') ? 'parentsHere' : null;
                if (parentsPlace) tabHtml.set(parentsPlace, this.parentsTabHtml(id, parentsPlace === 'parentsShown', fullTitle, this.isNestedShown(id, shownHere, 'other')));
                // The family of origin out of view (no anchor in it): a focus on the person (§4)
                for (const kind of ['family', 'parents', 'siblings'] as const) {
                    if (hiddenTabs.includes(kind)) tabHtml.set(kind, this.focusTabHtml(id, kind, partnershipChildIds));
                }
                if (siblingsHere || siblingsShown) {
                    tabHtml.set(siblingsShown ? 'siblingsShown' : 'siblingsHere',
                        this.siblingsTabHtml(id, siblingsShown, fullTitle, partnershipChildIds, siblingsShown && this.isNestedShown(id, shownHere, 'siblings')));
                }
                // Children: shown in place and hidden again (the view stays)
                if (hasHiddenChildren || childrenShown) {
                    // Shown: only the children the click brought into view
                    const ids = childrenShown
                        ? newlyShownChildIds(DataManager.getData(), id, cid => this.positions.has(cid), this.childrenVisibleBefore.get(id) ?? new Set())
                        : hiddenChildIds(DataManager.getData(), id, this.tabInView);
                    const childItems = this.childrenByUnionHtml(id, ids);
                    const header = childrenShown ? strings.focus.childrenShownTooltip : strings.focus.hiddenChildrenTooltip;
                    // Children of a union whose partner is out of view bring the partner along (§5)
                    const hint = childrenShown ? strings.focus.placeHideHint
                        : childrenComeWithPartners(DataManager.getData(), id, ids, cid => this.positions.has(cid))
                            ? strings.focus.childrenWithPartnersHint : strings.focus.placeShowHint;
                    const aria = (childrenShown ? strings.focus.childrenTabHideAria : strings.focus.childrenTabShowAria)(fullTitle);
                    // Children the view draws elsewhere in the tree (§4): counted
                    // before the click; after it, rows that glide to them
                    const elsewhere = this.childrenElsewhereOf(id);
                    const kind = childrenShown ? 'childrenShown' : 'children';
                    const button = `<button type="button" class="branch-tab sel-tab children-tab kind-place${childrenShown ? ' active' : ''}" data-sel-dir="down" data-action="toggle-children" aria-pressed="${childrenShown}" aria-label="${this.escapeHtml(aria)}">`
                        + branchTabRestHtml(kind);
                    if (!childrenShown) {
                        const elsewhereLine = elsewhere.length ? `<div class="badge-tooltip-elsewhere">${this.escapeHtml(strings.focus.childrenElsewhereCount(elsewhere.length))}</div>` : '';
                        tabHtml.set(kind, `${button}<div class="badge-tooltip"><div class="badge-tooltip-header">${header}</div>${childItems}${elsewhereLine}<div class="badge-tooltip-action">${hint}</div></div></button>`);
                    } else {
                        // The bubble beside the tab, not in it: its rows are buttons of their own
                        const elsewhereHtml = this.elsewhereSectionHtml(elsewhere);
                        // The ancestors folded away for these children (§2)
                        const foldedHtml = (this.foldedAncestorsOf.get(id) ?? [])
                            .map(qid => DataManager.getPerson(qid))
                            .filter((q): q is Person => q !== null)
                            .map(q => `<div class="badge-tooltip-folded">${this.escapeHtml(strings.focus.childrenShownFoldedLine(shownNameFull(q, '?')))}</div>`)
                            .join('');
                        const nestedHtml = this.isNestedShown(id, shownHere, 'children') ? this.nestedFocusHtml(id) : '';
                        tabHtml.set(kind, `${button}</button><div class="badge-tooltip children-bubble" data-bubble="children"><div class="badge-tooltip-header">${header}</div>${childItems}${foldedHtml}${elsewhereHtml}${nestedHtml}<div class="badge-tooltip-action">${hint}</div></div>`);
                    }
                }
                // Highlighted people in the collapsed part (spec 189 §9): their count beside the tab, their names in its bubble.
                if (alertMarks.size > 0) {
                    const data = DataManager.getData();
                    const addAlerts = (kind: BranchTab, seeds: PersonId[], up: boolean): void => {
                        const tab = tabHtml.get(kind);
                        const found = tab ? this.alertBranchHtml(seeds, up, alertMarks) : null;
                        if (!tab || !found) return;
                        const at = tab.indexOf('<div class="badge-tooltip-action">');
                        tabHtml.set(kind, found.pill + (at < 0 ? tab : tab.slice(0, at) + found.line + tab.slice(at)));
                    };
                    if (hasHiddenChildren && !childrenShown) addAlerts('children', hiddenChildIds(data, id, this.tabInView), false);
                    if (siblingsHere && !siblingsShown) {
                        const sibs = new Set<PersonId>();
                        for (const q of person.parentIds) for (const c of data.persons[q]?.childIds ?? []) if (c !== id && !this.positions.has(c)) sibs.add(c);
                        addAlerts('siblingsHere', [...sibs], false);
                    }
                    if (parentsPlace === 'parentsHere') addAlerts('parentsHere', person.parentIds.filter(q => !this.positions.has(q)), true);
                }
            }

            // Line links (in every view, the descendants chart too): a line the
            // layout left out because it could not be drawn without crossing or
            // running along another family's line (step 7). A click jumps to
            // the other end.
            const linkTabs = lineLinkTabs(this.lineLinks.get(id));
            for (const kind of linkTabs) tabHtml.set(kind, this.lineLinkTabHtml(id, kind));
            const tabKinds = branchTabsInOrder(showHiddenBadges ? hiddenTabs : [], linkTabs);
            for (const kind of tabKinds) branchTabsHtml += tabHtml.get(kind) ?? '';

            // Other partners (bottom-left edge slot, §5): "▸ ∞ N" shows the
            // partners of unions without children in place, "▾ ∞ N" hides them.
            const partnersPill = this.partnersPillOf(id, this.tabInView);
            const hiddenIndicatorsHtml = partnersPill
                ? this.partnersPillHtml(id, partnersPill, fullTitle, partnersPill.shown && this.isNestedShown(id, shownHere, 'other')) : '';

            const isLocked = DataManager.isPersonLocked(id);

            // Density decides what fits: compact = names only (no avatar/meta),
            // normal = avatar + name + life-year meta; detailed, register and
            // custom = the avatar, the name and a line per detail (their fields).
            const density = SettingsManager.getCardDensity();
            const customLines = cardFields
                ? (this.customLines.get(id)
                    ?? (person.isPlaceholder ? [] : cardLines(person, DataManager.getData(), cardFields)))
                : null;
            if (customLines?.length) {
                card.setAttribute('aria-label',
                    [this.cardAriaLabel(person, signals), ...customLines.map(l => l.spoken)].join(', '));
            }
            // A ghost says last that it stands here only in the view.
            if (ghostOf) card.setAttribute('aria-label', `${card.getAttribute('aria-label') ?? ''}. ${strings.viewLinks.aria}`);
            // Placeholders are a dashed frame with no avatar (nothing to depict).
            const showAvatar = density !== 'compact' && !person.isPlaceholder && photoShown;
            // Also one that stays in the research, shown by its small picture (spec 160 K5.2).
            const showPhoto = showAvatar && !!shownPhoto(`person:${id}:photo`, person.photo);

            // Full name on one row (never shrunk — overflow ellipsizes).
            const fullName = `${displayName} ${displaySurname}`.trim();
            // Avatar initials (first name + surname, never a title), used when there is no photo.
            const initials = personInitials(person.firstName, shownNameParts(person, '', false).surname) || '?';

            // Meta row (row 2): life-year range. The year range carries the
            // "deceased" cue (the † dagger is gone from the name row): a dead
            // person reads "1902 – 1968", a living one "* 1958".
            const deathYear = person.deathDate ? cardYear(person.deathDate) : '';
            let metaYears = '';
            const presumedDead = !person.isPlaceholder && presumedDeceased.has(id);
            if (deathYear || birthYear) metaYears = cardLifeYears(birthYear, deathYear, presumedDead);
            else if (presumedDead) metaYears = '†';
            const metaPlace = person.birthPlace?.trim() ?? '';
            // Normal cards pack "years · place" onto one ellipsized meta row.
            const metaText = [metaYears, metaPlace].filter(Boolean).join(' · ');
            // The years with their ranges and the words of an estimate short, for a row too narrow
            // for them whole (fitCardMetaYears): "kol. 1855 – př. 1919"; an estimate's row always
            // has it, as it may still be cut by whole dates ("kol. 1855 – …").
            const estimated = birthYear !== cardYear(person.birthDate, 'signs') || deathYear !== cardYear(person.deathDate, 'signs');
            const metaYearsShort = estimated && metaYears !== '†'
                ? shortYearRanges(cardLifeYears(cardYear(person.birthDate, 'short'), cardYear(person.deathDate, 'short'), presumedDead))
                : shortYearRanges(metaYears);

            // Person status: the story's fold in the card's bottom-right corner, in
            // every density (decoration; the tooltip and aria-label say it).
            const stateHtml = storyFoldHtml(signals.showStory ? signals.story : null, false, true);
            const c = strings.card;
            // Each mark's own bubble (spec 066 P4 §5 round 2): a mouse over the mark shows it, the card's bubble steps aside.
            const markTip = (kind: string, head: string, lines: string[], click: string, below = false): string =>
                markTipHtml(id, kind, head, lines, click, below);
            const storyTip = stateHtml && signals.story
                ? markTip('story', c.story.own(''), [storySignalText(signals.story, c.story), c.tipStoryKind], c.tipClickStory, true) : '';
            // The fold takes the very corner; without it the status mark moves into it (index.html).
            if (stateHtml) card.classList.add('has-story');
            // The action badge on the avatar's corner (a dot on the card's
            // corner where there is no avatar, or when zoomed far out). The
            // agent at work: its arc circling the avatar (a small ring at the
            // card's corner; around the badge's dot when there is one), beside
            // the badge too. Without either: the check once it is done with the person.
            // Two or three signals: a stack of badges, its bubble a row per signal (src/card-signal-marks.ts).
            let badgeHtml = '';
            let dotHtml = '';
            const actionMarks = cardActionMarksHtml(id, signals,
                signals.actions.length >= 2 && signals.waiting ? getUI().waitingCountOf(id) : 1);
            const agentHtml = signals.showAgent
                ? `<span class="card-agent-mark" data-mark="agent"><span class="card-agent" style="animation-delay:${spinDelay}" aria-hidden="true"></span></span>`
                    + markTip('agent', c.tipAgentHead, [clipText(signals.agent ?? '')], c.tipClickAgent) : '';
            const agentDotHtml = signals.showAgent
                ? `<span class="card-agent-dot${actionMarks ? ' card-agent-dot--badge' : ''}" style="animation-delay:${spinDelay}" aria-hidden="true"></span>` : '';
            if (actionMarks) {
                badgeHtml = agentHtml + actionMarks.badgeHtml;
                dotHtml = agentDotHtml + actionMarks.dotHtml;
            } else if (signals.showAgent) {
                badgeHtml = agentHtml;
                dotHtml = agentDotHtml;
            } else if (signals.doneSince !== null) {
                const since = Math.min(renderedAt - signals.doneSince, AGENT_DONE_MS + AGENT_DONE_FADE_MS);
                const fade = `animation-delay:-${Math.max(0, since)}ms`;
                badgeHtml = `<span class="card-signal card-done" style="${fade}" aria-hidden="true">✓</span>`;
                dotHtml = `<span class="card-signal-dot card-done" style="${fade}" aria-hidden="true"></span>`;
            }
            if (browse) { badgeHtml = ''; dotHtml = ''; }

            // The portrait a load of images brings: the card tells it by its hash (cardSignature, I7), its state on the avatar (spec 116).
            const imgSha = showAvatar ? imageLoads.entryOf(`person:${id}:photo`)?.sha : undefined;
            const avatarHtml = showAvatar
                ? `<div class="card-avatar-wrap">${cardAvatarHtml(imgView, showPhoto ? shownPhoto(`person:${id}:photo`, person.photo) : undefined, initials, imgSha, imgPhase)}${badgeHtml}</div>` : '';
            const nameAttrs = `title="${this.escapeHtml(fullTitle)}" data-given="${this.escapeHtml(displayName)}" data-surname="${this.escapeHtml(displaySurname)}"`;
            const nameHtml = `<div class="name"><span class="name-text" ${nameAttrs}>${this.escapeHtml(fullName)}</span></div>`;
            const head = customLines ? this.customHeads.get(id) : undefined;
            // The birth surname's row (only with a note: no note, no element).
            const birthHtml = birthNote && density !== 'compact'
                ? `<div class="card-birth" data-birth="${this.escapeHtml(birthNote)}">${this.escapeHtml(birthNoteText(birthNote))}</div>` : '';

            // Custom: the avatar and the name (and the years under it) on one
            // row, then one line per chosen event (src/card-fields.ts). When
            // details may wrap, a long name takes the two rows computed with
            // the card's height (src/card-width.ts), as the image export does.
            html += customLines ? `
                <div class="card-body card-body--custom">
                    <div class="card-head${head?.years ? ' card-head--years' : ''}">${avatarHtml}<div class="card-head-text">${head && this.customWrapped
                        ? `<div class="name name--rows"><span class="name-text" ${nameAttrs}>${head.name.map(r =>
                            `<span class="name-row">${this.escapeHtml(r)}</span>`).join('')}</span></div>`
                        : nameHtml}${birthHtml}${head?.years ? `<div class="card-years">${this.escapeHtml(head.years)}</div>` : ''}</div></div>
                    <div class="card-lines${this.customWrapped ? ' card-lines--rows' : ''}">${customLines.map(l => {
                        const rows = this.customRows.get(l);
                        return cardLineHtml(l, t => this.escapeHtml(t), !!rows?.cut, this.customWrapped ? rows : undefined, this.customStyle,
                            !!rows?.longDate);
                    }).join('')}</div>
                </div>` : `
                ${avatarHtml}
                <div class="card-body">
                    ${nameHtml}${birthHtml}
                    ${density !== 'compact' && metaText ? `<div class="birth-date" data-years="${this.escapeHtml(metaYears)}"${metaYearsShort !== metaYears || estimated ? ` data-years-short="${this.escapeHtml(metaYearsShort)}"` : ''}><span class="meta-text">${this.escapeHtml(metaText)}</span></div>` : ''}
                </div>
            `;
            // The lock, the status mark, the fold and the corner dot: on every card type, the custom one too (N34).
            const lockHtml = isLocked && !browse
                ? `<span class="lock-icon" data-mark="lock">${iconSvg('lock', { size: 10 })}</span>${markTip('lock', c.tipLockHead, [c.tipLock], '')}` : '';
            html += `${lockHtml}${statusHtml}${stateHtml}${storyTip}${dotHtml}`;

            // Chain-link "relations" tab — lives in the top-right edge slot,
            // to the LEFT of the branch tabs so those (always visible, pinned to
            // the card's right corner) never shift when the chain appears or
            // expands on hover.
            const chainHtml = !isLocked && !browse
                ? `<button class="rel-link-icon" data-action="relationships" title="${strings.buttons.manageRelationships}" aria-label="${strings.buttons.manageRelationships}"><span class="rel-link-glyph">${chainLinkSvg({ stroke: 'currentColor', size: 13, strokeWidth: 3 })}</span><span class="rel-link-label">${strings.card.relTab}</span></button>`
                : '';

            // Add tabs (hidden for locked persons). Each rests as a small circle
            // and expands into a labelled pill on hover. The former left "sibling"
            // tab is retired — the action stays available in the context menu.
            const addTab = (dir: string, action: string, title: string, label: string): string =>
                `<button class="add-btn ${dir}" data-action="${action}" title="${title}">`
                + `<span class="add-btn-glyph">+</span>`
                + `<span class="add-btn-label">${label}</span></button>`;
            const parentAddHtml = (!isLocked && !browse && person.parentIds.length < 2)
                ? addTab('top', 'parent', strings.contextMenu.addParent, strings.card.addTabParent) : '';
            const partnerAddHtml = !isLocked && !browse
                ? addTab('right', 'partner', strings.contextMenu.addPartner, strings.card.addTabPartner) : '';
            // "+ Family" (spec 178 §12): someone with no parents, partner or children has the family wizard on the
            // bottom edge, always shown, until someone is added (the "+ child" tab gives it the place).
            const familyAddHtml = !isLocked && !browse && !person.isPlaceholder && person.parentIds.length === 0
                && person.partnerships.length === 0 && person.childIds.length === 0
                ? `<button type="button" class="add-btn add-family-tab" data-action="family" title="${this.escapeHtml(strings.familyWizard.menu)}"`
                    + ` aria-label="${this.escapeHtml(strings.familyWizard.menu)}">${this.escapeHtml(strings.card.addFamily)}</button>`
                : '';
            const childAddHtml = !isLocked && !browse && !familyAddHtml
                ? addTab('bottom', 'child', strings.contextMenu.addChild, strings.card.addTabChild) : '';

            // Cross-tree badge (bottom-right edge slot) if the person exists elsewhere.
            let crossTreeHtml = '';
            {
                if (crossTreeMatches.length > 0) {
                    // Trees, not people: another tree may hold the same person twice (the bubble says so).
                    const trees = CrossTree.crossTreeCount(crossTreeMatches);
                    // "⇄ N": another tree in the app (no ↗, spec 066 P4 §6), its bubble names the trees and what a click does
                    crossTreeHtml = `<div class="cross-tree-badge" data-mark="cross" data-person-id="${this.escapeHtml(id)}" aria-label="${this.escapeHtml(strings.crossTree.badgeTitle(trees))}">
                        <span class="pill-glyph">⇄</span><span class="pill-count">${trees}</span>
                        <div class="cross-tree-tooltip">
                            ${CrossTree.crossTreeBubbleHtml(crossTreeMatches, t => this.escapeHtml(t))}
                            <div class="cross-tree-tooltip-hint badge-tooltip-action">${strings.focus.crossTreeHint}</div>
                        </div>
                    </div>`;
                }
            }

            // The marriage-order pill (T13), where placeUnionOrderPill put it:
            // on the edge at the left corner (the "+ parent" tab appears
            // beside it on hover), on the edge just inside the branch tabs
            // pinned to the right corner, or above the tabs.
            const orderBadge = orderBadges.get(id);
            const orderSlot = orderSlots.get(id);
            const orderHtml = orderBadge && orderSlot ? this.unionOrderPillHtml(orderBadge, orderSlot.label) : '';
            const leftOrderHtml = orderSlot?.row === 'edge' && orderBadge!.side === 'left' ? orderHtml : '';
            const rightOrderHtml = orderSlot?.row === 'edge' && orderBadge!.side === 'right' ? orderHtml : '';
            if (orderSlot) card.classList.add(orderSlot.row === 'edge' ? 'has-order-edge' : 'has-order-above');

            // Assemble one flex container per card edge. Containers are
            // pointer-events:none (children re-enable auto) so the gaps between
            // pills never steal a click meant for the card.
            // The highlight's mark first on the edge (spec 189 §6), its dot on the corner zoomed far out.
            const alertHtml = personAlerts.length ? alertPillHtml(id, personAlerts, this.config.cardWidth < 160) : '';
            if (alertHtml || leftOrderHtml || parentAddHtml) html += `<div class="card-edge edge-top-left">${alertHtml}${leftOrderHtml}${parentAddHtml}</div>`;
            if (personAlerts.length) html += alertDotHtml(personAlerts);
            // Tabs too wide for the card (§3): the short forms, then the glyphs alone (the whole card at once)
            const formClass = tabsFormClass(tabsForm(tabKinds, this.tabRoom(id, card.classList.contains('has-signal'))));
            if (chainHtml || rightOrderHtml || branchTabsHtml) html += `<div class="card-edge edge-top-right${formClass ? ` ${formClass}` : ''}">${chainHtml}${rightOrderHtml}${branchTabsHtml}</div>`;
            // Above the tabs: placed from the card's padding edge (the border inside the box).
            if (orderSlot?.row === 'above') html += `<div class="card-edge edge-top-above" style="left:${(orderSlot.x - orderSlot.border).toFixed(2)}px">${orderHtml}</div>`;
            if (hiddenIndicatorsHtml) {
                html += `<div class="card-edge edge-bottom-left">${hiddenIndicatorsHtml}</div>`;
                // The pills reach 9 px into the card: a card of details is measured taller for them.
                card.classList.add('has-edge-bl');
            }
            // The sibling-order pill (§3): the direct-line card out of its birth place among the shown siblings
            const siblingOrder = this.siblingOrderOf(id);
            const siblingOrderHtml = siblingOrder
                ? `<span class="sibling-order-pill" data-mark="order" aria-hidden="true"><span class="so-text">${this.escapeHtml(strings.focus.siblingOrderPill(siblingOrder.n, siblingOrder.total))}</span>`
                    + `<span class="so-short">${this.escapeHtml(strings.focus.siblingOrderPillShort(siblingOrder.n, siblingOrder.total))}</span>`
                    + `<span class="badge-tooltip so-tip below"><span class="badge-tooltip-header">${this.escapeHtml(strings.card.tipSibHead)}</span>`
                    + `<span class="badge-tooltip-body">${this.escapeHtml(strings.card.tipSib(siblingOrder.n, siblingOrder.total))}</span></span></span>`
                : '';
            if (siblingOrder) card.setAttribute('aria-label', `${card.getAttribute('aria-label') ?? ''}. ${strings.focus.siblingOrderTooltip(siblingOrder.n, siblingOrder.total)}`);
            // A candidate keeps the pill's room whether or not the pill is drawn (measured before the layout)
            const siblingRoom = this.siblingOrderCandidate(id);
            if (crossTreeHtml || siblingOrderHtml) {
                html += `<div class="card-edge edge-bottom-right">${siblingOrderHtml}${crossTreeHtml}</div>`;
                // The pills reach 9 px into the card, 40 px before its corner (the status mark stays there).
                card.classList.add('has-edge-br');
            }
            const rightPills = !!crossTreeHtml || siblingRoom;
            // A card of details measured with the pills' room keeps its text above them (index.html .has-edge-room).
            if (this.edgeRoomIds.has(id)) card.classList.add('has-edge-room');
            // Its last line wrapped clear of the status mark alone (index.html .has-status-room).
            if (this.statusRoomIds.has(id)) card.classList.add('has-status-room');
            if (measuresEdgeRoom && this.edgeRoomIds.has(id) !== !!(hiddenIndicatorsHtml || rightPills)) edgeRoomStale = true;
            // The research edge above the card (a stub, or a label by the dashed line to the parents).
            const edge = this.edgeViews.get(id);
            if (edge) {
                html += this.researchEdgeHtml(id, edge, edgeAll, edgeMotion);
                card.classList.add('has-research-edge');
            }
            const island = edgeAll && !person.isPlaceholder ? person.research?.island : undefined;
            if (island) {
                card.classList.add('research-island');
                // A ghost stands in the tree: no "outside the tree" under it.
                if (!ghostOf) html += `<div class="island-caption">${this.escapeHtml(strings.researchEdge.islandCaption(island.size, island.held ?? 0))}</div>`;
            }
            if (partnerAddHtml) html += `<div class="card-edge edge-right-center">${partnerAddHtml}</div>`;
            if (childAddHtml) html += `<div class="card-edge edge-bottom-center">${childAddHtml}</div>`;
            else if (familyAddHtml) html += `<div class="card-edge edge-bottom-center edge-family">${familyAddHtml}</div>`;

            // Default hover tooltip (round 6): a fixed 5-part structure —
            //   1. full name (serif)
            //   2. * birth date, place
            //   3. † death date, place (age)   [deceased only]
            //   4. ∞ partner · N children, a line per union   [when either exists]
            //   5. footer: the real card gesture
            // Date and place are shown independently: knowing the village but not
            // the date is ordinary in parish work (a damaged register, an entry
            // not yet found). The tooltip is skipped entirely when there is no
            // life detail to show (a bare name gets no hover card).
            const ttBirthDate = person.birthDate ? this.formatDateFull(person.birthDate) : '';
            const ttBirthPlace = person.birthPlace?.trim() ?? '';
            let ttBirthLine = '';
            if (ttBirthDate || ttBirthPlace) {
                ttBirthLine = `* ${[ttBirthDate, ttBirthPlace].filter(Boolean).join(', ')}`;
            } else {
                // No birth recorded, only the baptism (the register's own entry).
                const baptism = sortLifeEvents((person.events ?? []).filter(e => e.type === 'baptism' && (e.date || e.place)))[0];
                if (baptism) {
                    const bits = [baptism.date ? this.formatDateFull(baptism.date) : '', baptism.place?.trim() ?? ''];
                    ttBirthLine = `≈ ${strings.card.ttBaptized(bits.filter(Boolean).join(', '), person.gender)}`;
                }
            }

            const ttDeathDate = person.deathDate ? this.formatDateFull(person.deathDate) : '';
            const ttDeathPlace = person.deathPlace?.trim() ?? '';
            let ttDeathLine = '';
            if (ttDeathDate || ttDeathPlace) {
                const ttAge = cardAge(person);
                // The plural follows the number said last ("55–58 years").
                const agePart = ttAge !== null
                    ? ` ${strings.tooltip.yearsOld(ttAge.max ?? ttAge.years, formatAge(ttAge))}` : '';
                ttDeathLine = `† ${[ttDeathDate, ttDeathPlace].filter(Boolean).join(', ')}${agePart}`;
            }
            // The cause after a dot; the age the register gave only when it
            // differs from the dates — a lead worth seeing (src/recorded-age.ts).
            const ttCause = person.deathCause?.trim() ?? '';
            if (ttCause) ttDeathLine = ttDeathLine ? `${ttDeathLine} · ${ttCause}` : `† ${ttCause}`;
            const ttRecorded = person.deathAge?.trim()
                && checkRecordedAge(person.deathAge, ageBirthDate(person), person.deathDate)?.differs
                ? strings.fields.ageRecorded(person.deathAge.trim()) : '';

            // Relationship summary (T37): one line per union in the order of
            // the marriages, numbered as the marriage-order pills count them
            // when there are two or more ("1. ∞ 1857 Jiří Klaus · 6 dětí"),
            // each with that union's children; at most three, then "and N
            // more"; children outside them on a line of their own.
            const ttRelLines: string[] = [];
            const ttUnions = unionSummaries(DataManager.getData(), id);
            const TT_MAX_UNIONS = 3;
            const ttNumbered = ttUnions.unions.length > 1;
            for (const u of ttUnions.unions.slice(0, TT_MAX_UNIONS)) {
                const pp = u.partnerId ? DataManager.getPerson(u.partnerId) : null;
                const head = ttNumbered
                    ? `${strings.focus.unionOrdinal(u.number)} ∞${u.year ? ` ${u.year}` : ''}` : '∞';
                const bits = [this.escapeHtml(`${head} ${pp ? shownName(pp, '?') : '?'}`)];
                if (u.childCount > 0) bits.push(strings.tooltip.childrenCount(u.childCount));
                ttRelLines.push(bits.join(' · '));
            }
            if (ttUnions.unions.length > TT_MAX_UNIONS) {
                ttRelLines.push(strings.tooltip.moreUnions(ttUnions.unions.length - TT_MAX_UNIONS));
            }
            if (ttUnions.otherChildren > 0) {
                ttRelLines.push(ttUnions.unions.length > 0
                    ? strings.tooltip.moreChildrenCount(ttUnions.otherChildren)
                    : strings.tooltip.childrenCount(ttUnions.otherChildren));
            }

            const ttSignals = this.tooltipSignalRows(signals, originKnown, crossTreeGroups);
            // A ghost's last row: linked in the view only, by which hypothesis and version.
            const ttViewLink = ghostOf
                ? `<div class="tt-line tt-view-link"><span class="view-link-icon" aria-hidden="true"></span>${this.escapeHtml(strings.viewLinks.tooltip(ghostOf.hypo, ghostOf.variant))}</div>`
                : '';
            // The portrait's state (spec 116 §2): on its way or not come.
            const ttImgRow = cardImageRowHtml(imgView.ttRow);
            if (ttBirthLine || ttDeathLine || ttRelLines.length > 0 || ttSignals || ttViewLink || ttImgRow) {
                const rows = [
                    `<div class="tt-name">${this.escapeHtml(fullTitle)}</div>`,
                    ttBirthLine ? `<div class="tt-line">${this.escapeHtml(ttBirthLine)}</div>` : '',
                    ttDeathLine ? `<div class="tt-line">${this.escapeHtml(ttDeathLine)}</div>` : '',
                    ttRecorded ? `<div class="tt-line tt-warn">${this.escapeHtml(ttRecorded)}</div>` : '',
                    ...ttRelLines.map(line => `<div class="tt-line tt-rel">${line}</div>`),
                    ttSignals ? `<div class="tt-signals">${ttSignals}</div>` : '',
                    // The sibling order, shown here only when its pill had to give way (index.html .so-retreat).
                    siblingOrder ? `<div class="tt-line tt-so">${this.escapeHtml(strings.focus.siblingOrderTooltip(siblingOrder.n, siblingOrder.total))}</div>` : '',
                    ttViewLink,
                    ttImgRow,
                    // Enter edits where the tree can be edited (spec 178 §12).
                    `<div class="tt-foot">${this.escapeHtml(DataManager.isReadOnly() ? strings.card.ttFooter : strings.card.tooltipFoot)}</div>`,
                ].filter(Boolean).join('');
                // A photo (round 9): reuse the SAME thumbnail the card avatar shows
                // (person.photo) — no extra load, so the hover card never waits on
                // a fresh fetch. No photo → no column at all (initials live on the
                // card below the tooltip, not here). A portrait on its way keeps
                // its column with the initials (it comes without a jump, spec 116 §2).
                const ttPhoto = cardTooltipPhotoHtml(imgView, shownPhoto(`person:${id}:photo`, person.photo), initials);
                const ttHasPhoto = ttPhoto !== '';
                const ttSha = imageLoads.entryOf(`person:${id}:photo`)?.sha;
                html += `<div class="card-tooltip${ttHasPhoto ? ' has-photo' : ''}"${ttSha ? ` data-img-sha="${this.escapeHtml(ttSha)}"` : ''}>${ttPhoto}<div class="tt-body">${rows}</div></div>`;
            }

            // The portrait's state at the end of the card's accessible name (spec 116 §2).
            if (imgView.aria) card.setAttribute('aria-label', withImgAria(card.getAttribute('aria-label') ?? '', imgView.aria));
            card.innerHTML = html;
            const edgeButton = card.querySelector<HTMLElement>('.research-edge');
            if (edgeButton) getUI().bindResearchEdge(id, edgeButton);

            // Tooltip flip: the default hover card sits ~30px above the card, but
            // near the top of the viewport it would be clipped. On first hover we
            // measure the (already-laid-out, visibility-hidden) tooltip and flip it
            // below the card when there is not enough room above. getBoundingClientRect
            // is in screen space, so pan/zoom transforms are accounted for.
            const tooltipEl = card.querySelector<HTMLElement>('.card-tooltip');
            if (tooltipEl) {
                card.addEventListener('mouseenter', () => {
                    const cardTop = card.getBoundingClientRect().top;
                    const needed = tooltipEl.offsetHeight + 30;
                    card.classList.toggle('tooltip-below', cardTop - needed < 4);
                });
            }

            // The bubbles inside the tabs (hover, keyboard) open below when there is no room above
            card.querySelectorAll<HTMLElement>('.branch-tab, .hidden-partners-btn').forEach(host => {
                const tip = host.querySelector<HTMLElement>(':scope > .badge-tooltip');
                if (tip) this.bindTabBubble(host, tip);
            });
            // The dense spacing's short marriage-order pill ("∞ 2", D1): its bubble
            // says it all, by a mouse, the keyboard, a long press and a tap
            const shortOrder = card.querySelector<HTMLElement>('.union-order-pill[data-label="short"]');
            const shortOrderTip = shortOrder?.querySelector<HTMLElement>(':scope > .uo-tip');
            if (shortOrder && shortOrderTip) {
                this.bindTabBubble(shortOrder, shortOrderTip);
                shortOrder.addEventListener('click', (e) => {
                    if ((e as PointerEvent).pointerType !== 'touch' || e.target instanceof Element && e.target.closest('.uo-tip')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    this.bubbleOpeners.get(shortOrder)?.();
                });
            }

            // The children tab shows (hides) the children in place
            const childrenTab = card.querySelector<HTMLElement>('.branch-tab.children-tab');
            childrenTab?.addEventListener('click', (e) => {
                e.stopPropagation();
                void this.toggleChildrenShown(id);
            });
            const childrenBubble = card.querySelector<HTMLElement>('.children-bubble[data-bubble="children"]');
            if (childrenTab && childrenBubble) this.bindChildrenBubble(id, childrenTab, childrenBubble);
            // The siblings tab in place (§1): the parents' children, one step
            const siblingsTab = card.querySelector<HTMLElement>('.branch-tab.siblings-tab');
            siblingsTab?.addEventListener('click', (e) => {
                e.stopPropagation();
                void this.toggleSiblingsShown(id);
            });
            const siblingsBubble = card.querySelector<HTMLElement>('.siblings-bubble');
            if (siblingsTab && siblingsBubble) {
                this.bindChildrenBubble(id, siblingsTab, siblingsBubble, () => this.shownSiblingsInView(id));
            }
            // The parents tab in place (§4): the parents beyond the depth, one step
            const parentsTab = card.querySelector<HTMLElement>('.branch-tab.parents-tab');
            parentsTab?.addEventListener('click', (e) => {
                e.stopPropagation();
                void this.toggleParentsShown(id);
            });
            // Its bubble beside it when nested (§6: "◎ Focus on …")
            const parentsBubble = card.querySelector<HTMLElement>('.children-bubble[data-bubble="parents"]');
            if (parentsTab && parentsBubble) this.bindChildrenBubble(id, parentsTab, parentsBubble, () => this.shownParentsOf(id));
            // The dashed "▸ parents" (§2): hide the children that folded the parents away
            card.querySelector<HTMLElement>('.branch-tab.folded')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const shownId = (e.currentTarget as HTMLElement).dataset.shownId as PersonId | undefined;
                if (shownId && this.isChildrenShown(shownId)) void this.closeChildrenShown([shownId], shownId);
            });
            // The focus tabs (◎ parents / siblings / family) focus on this person, with ↩ offered
            card.querySelectorAll('.branch-tab.kind-focus').forEach(tab => {
                tab.addEventListener('click', (e) => {
                    e.stopPropagation();
                    void this.focusFromTab(id);
                });
            });
            // Line links jump to the other end of the left-out line; the focus stays
            card.querySelectorAll<HTMLElement>('.branch-tab.line-link').forEach(tab => {
                tab.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.jumpAlongLine(id, tab.dataset.action === 'jump-parents');
                });
            });

            // Attach event listener for relationships icon
            const relIcon = card.querySelector('.rel-link-icon');
            if (relIcon) {
                relIcon.addEventListener('click', (e) => {
                    e.stopPropagation();
                    getUI().showRelationshipsPanel(id);
                });
            }

            // ∞ other partners (§5): shown here and hidden again, the view stays
            const partnersBtn = card.querySelector<HTMLElement>('.hidden-partners-btn');
            partnersBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                void this.togglePartnersShown(id);
            });
            const partnersBubble = card.querySelector<HTMLElement>('.children-bubble[data-bubble="partners"]');
            if (partnersBtn && partnersBubble) this.bindChildrenBubble(id, partnersBtn, partnersBubble, () => this.shownPartnersOf(id));
            // A name in its bubble shows that partner alone (round 6 §42); the row below the ones shown hides them
            partnersBubble?.querySelectorAll<HTMLElement>('.partner-pick').forEach(row => {
                row.addEventListener('click', () => {
                    closeOpenBubble();
                    void this.showPartnerHere(id, row.dataset.partnershipId as PartnershipId);
                });
            });
            partnersBubble?.querySelector<HTMLElement>('.partner-hide-row')?.addEventListener('click', () => {
                closeOpenBubble();
                void this.closeShown([], [], id, false, [id]);
            });

            // Attach event listeners to add buttons
            // "+ child" placed clear of the bottom-right pills and the "◎ Focus on …" button when the pointer comes (it shows only then).
            if (childAddHtml) card.addEventListener('pointerenter', () => this.placeChildAddTab(card));
            card.querySelectorAll('.add-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const action = (btn as HTMLElement).dataset.action as 'parent' | 'child' | 'partner' | 'sibling' | 'family';
                    if (action === 'family') getUI().showFamilyWizard(id);
                    else getUI().addRelation(id, action);
                });
            });

            // Attach event listener for cross-tree badge.
            // One match → switch directly. More than one → open a chooser so
            // the user picks which tree to open (no blind cycling).
            const crossTreeBadge = card.querySelector<HTMLElement>('.cross-tree-badge');
            if (!parts) enterBadge(card);
            if (crossTreeBadge && currentTreeId && crossTreeMatches.length > 0) {
                crossTreeBadge.addEventListener('click', (e) => {
                    e.stopPropagation();
                    // By touch its bubble first, with "Go to the tree" as its button.
                    if (window.matchMedia?.('(pointer: coarse)').matches) {
                        getUI().openCardMarkTip(id, crossTreeBadge as HTMLElement);
                        return;
                    }
                    if (crossTreeMatches.length === 1) {
                        getUI().switchToTreeAndFocus(crossTreeMatches[0].treeId, crossTreeMatches[0].personId);
                    } else {
                        getUI().showCrossTreeChooser(crossTreeMatches, crossTreeBadge as HTMLElement);
                    }
                });
            }

            if (parts) parts.place(card, id);
            else this.placeCard(canvas, card, id, live);
        };
        const batches: CardBatches = {
            phases: () => {
                spinDelay = spinPhase();
                imgPhase = imgPhaseDelay();
                renderedAt = Date.now();
                // A card drawn later says what the others were told meanwhile (refreshCardStatus).
                if (this.signalsStale) { signalCtx = this.signalContext(); this.signalsStale = false; }
            },
            edgeRoomStale: () => edgeRoomStale,
            wholeFirstFrame: !firstDraw,
            fields: !!cardFields,
            seenFromFar: id => {
                const person = DataManager.getPerson(id), pos = this.positions.get(id);
                if (!person || !pos) return null;
                const avatar = !person.isPlaceholder && SettingsManager.getCardDensity() !== 'compact' && photoShown;
                const { given, surname } = shownNameParts(person, '?');
                // Only who can have a signal is asked for it: the person's status would be worked out for everyone on the screen.
                const signals = !browse && (person.refn || person.question || person.research) ? cardSignalInfo(person, signalCtx) : null;
                const branches = branchMap && !person.isPlaceholder ? branchMap.get(id) : undefined;
                const lines = cardFields
                    ? (this.customLines.get(id) ?? (person.isPlaceholder ? [] : cardLines(person, DataManager.getData(), cardFields))) : null;
                return {
                    id, left: pos.x, top: pos.y, height: this.cardHeightOf(id),
                    grow: id === this.focusPersonId ? FOCUSED_CARD_SCALE : 1,
                    details: lines?.map(l => l.text.length) ?? [],
                    look: stateClasses(id, person, avatar ? ' has-avatar' : ''),
                    branches: branches ? (['paternal', 'maternal', 'descendant'] as const).filter(b => branches[b]) : [],
                    name: `${given} ${surname}`.trim(),
                    years: SettingsManager.getCardDensity() === 'compact' ? '' : cardYears(person, presumedDeceased.has(id)),
                    initials: avatar ? personInitials(person.firstName, shownNameParts(person, '', false).surname) || '?' : '',
                    signal: signals?.action ? `signal-${signals.action}` : null,
                    agent: !!signals?.showAgent,
                };
            },
            // The cards themselves, put nowhere: what the picture says and where is theirs.
            measured: cards => cards.map(c => {
                const placeOn = parts;
                let el = document.createElement('div');
                parts = { place: card => { el = card as HTMLDivElement; } };
                try { drawOne(c.id, this.positions.get(c.id)!); } finally { parts = placeOn; }
                if (!this.pageCards?.has(c.id)) this.statusAriaShown.delete(c.id);
                el.classList.add('picture-probe');
                el.style.left = el.style.top = '0';
                return el;
            }),
        };
        if (this.drawsInView()) {
            this.drawCardsInView(canvas, drawOne, p => { parts = p; }, batches, live);
            return true;
        }
        if (inParts) {
            this.drawCardsInParts(canvas, drawOne, p => { parts = p; }, batches);
            return true;
        }
        for (const [id, pos] of this.positions) drawOne(id, pos);
        // The focus outside the window's selection: its tag (spec 098 §9), on the cards as placed
        for (const card of canvas.querySelectorAll<HTMLElement>(':scope > .person-card')) this.markOutsideSelection(card);
        this.yieldSiblingOrderPills([...canvas.querySelectorAll<HTMLElement>(':scope > .person-card')]);
        // Measure again with the pills as drawn (once: the second render knows them).
        if (edgeRoomStale && !this.edgeRoomRetried) {
            this.edgeRoomRetried = true;
            this.edgeRoomRerenderSeq = this.renderSeq;
        } else this.edgeRoomRetried = false;
        return false;
    }

    /** Whether the page holds only the cards the view shows (src/view-cards.ts): a large tree, never the one printed whole. */
    private drawsInView(): boolean {
        return !this.printing && this.positions.size >= CARDS_FROM_LAYOUT;
    }

    /** Whether the cards of this drawing come in parts (src/card-drawing.ts): a large tree on a page that is seen. */
    private drawsInParts(live: LiveRender | null): boolean {
        return !live && !this.printing && !document.hidden && this.positions.size >= DRAW_IN_PARTS;
    }

    /**
     * The cards of a large tree in parts (spec 160 K1.2): the focus now, those
     * on the screen before the next frame, the rest in batches. Each batch ends
     * as the whole drawing does at once (the names fitted, the pills and the
     * tags settled), each card stands in its place in the order of the page.
     */
    private drawCardsInParts(canvas: HTMLElement, drawOne: (id: PersonId, pos: Position) => void,
        placeWith: (parts: CardParts) => void, o: CardBatches): void {
        const order = [...this.positions.keys()];
        const at = new Map(order.map((id, i) => [id, i]));
        const drawn: Array<HTMLElement | undefined> = new Array(order.length);
        // Where the last card of the page goes before it is drawn: what is drawn next (the pills of the lines) stands after the cards.
        const last = document.createComment('');
        canvas.appendChild(last);
        const ground = this.hitGround(order);
        canvas.prepend(ground);
        const marks = this.stillMarks = new StillMarks(() => ground.remove());
        /** Seen coming: the focus and the cards of the first frame. */
        let entering: ReadonlySet<PersonId> = new Set(this.focusPersonId ? [this.focusPersonId] : []);
        let batch: HTMLElement[] = [];
        placeWith({
            place: (card, id) => {
                this.cardSigs.set(card, cardSignature(card));
                const i = at.get(id)!;
                let next: Node = last;
                for (let n = i + 1; n < drawn.length; n++) {
                    const c = drawn[n];
                    if (c && c.parentNode === canvas) { next = c; break; }
                }
                canvas.insertBefore(card, next);
                drawn[i] = card;
                batch.push(card);
            },
        });
        let previews = false, started = false;
        const draw = (ids: readonly PersonId[]): void => {
            batch = [];
            o.phases();
            for (const id of ids) {
                const pos = this.positions.get(id);
                if (pos) drawOne(id, pos);
            }
            const cards = batch;
            for (const card of cards) {
                marks.hold(card);
                this.markOutsideSelection(card);
                if (this.pathIds) this.markPath(card);
                if (entering.has(card.dataset.id as PersonId)) enterBadge(card);
            }
            this.applyCardTrail(canvas, new Set(ids));
            this.fitCardNames(canvas, 0, cards, true);
            this.yieldSiblingOrderPills(cards);
            if (!previews && cards.some(c => c.querySelector('.card-avatar'))) {
                previews = true;
                this.updatePreviewsFull();
            }
            // Measured with other pills than drawn: once more at their size, without waiting for the rest.
            if (o.edgeRoomStale() && !this.edgeRoomRetried) {
                this.edgeRoomRetried = true;
                if (started) this.render();
                else this.edgeRoomRerenderSeq = this.renderSeq;
            }
        };
        const centre = (): { x: number; y: number } => {
            const box = document.getElementById('tree-container');
            const { scale, tx, ty } = ZoomPan.getTransform();
            return { x: ((box?.clientWidth ?? 0) / 2 - tx) / scale, y: ((box?.clientHeight ?? 0) / 2 - ty) / scale };
        };
        const drawing = new CardDrawing({
            order, draw,
            onScreen: waiting => {
                const ids = this.onScreenPersonIds(ON_SCREEN_MARGIN_PX).filter(id => waiting.has(id));
                entering = new Set(ids);
                return ids;
            },
            nearest: waiting => {
                const c = centre();
                const w = this.config.cardWidth;
                const far = (id: PersonId): number => {
                    const p = this.positions.get(id)!;
                    return Math.hypot(p.x + w / 2 - c.x, p.y + this.cardHeightOf(id) / 2 - c.y);
                };
                return [...waiting].map(id => ({ id, d: far(id) })).sort((a, b) => a.d - b.d).map(e => e.id);
            },
            box: id => {
                const p = this.positions.get(id)!;
                return { left: p.x, top: p.y, width: this.config.cardWidth, height: this.cardHeightOf(id) };
            },
            finished: () => {
                last.remove();
                marks.start();
                this.edgeRoomRetried = false;
                // The legend names the marks the cards show: all of them are there now.
                getUI().updateTreeLegend?.();
            },
            wholeFirstFrame: o.wholeFirstFrame,
        });
        if (this.focusPersonId) drawing.drawNow([this.focusPersonId]);
        started = true;
        drawing.start();
        // Replaced by another drawing: finished() never comes.
        void drawing.whenDone().then(() => marks.start());
    }

    /**
     * The cards of a large tree: only those the view shows and a few around
     * it, each in its place in the order of the page (src/view-cards.ts). A
     * live load keeps the ones on the page and matches them as ever.
     */
    private drawCardsInView(canvas: HTMLElement, drawOne: (id: PersonId, pos: Position) => void,
        placeWith: (parts: CardParts) => void, o: CardBatches, live: LiveRender | null): void {
        const order = [...this.positions.keys()];
        const at = new Map(order.map((id, i) => [id, i]));
        const page = this.pageCards = new Map<PersonId, HTMLElement>();
        /** The numbers (in `order`) of the cards on the page, ascending. */
        const placed: number[] = [];
        /** Where the number `i` is or belongs in `placed`. */
        const slot = (i: number): number => {
            let from = 0, to = placed.length;
            while (from < to) {
                const mid = (from + to) >> 1;
                if (placed[mid] < i) from = mid + 1; else to = mid;
            }
            return from;
        };
        this.stillMarks = null;
        this.picture?.forget();
        this.cardsEnd?.remove();
        // What stands after the cards (the pills of the lines) stays after them.
        const end = this.cardsEnd = document.createComment('');
        /** Seen coming: the focus and the cards of the first frame. */
        let entering: ReadonlySet<PersonId> | null = null;
        let batch: HTMLElement[] = [];
        let matching = live;
        placeWith({
            place: (card, id) => {
                const i = at.get(id)!, k = slot(i);
                if (matching) {
                    enterBadge(card);
                    this.placeCard(canvas, card, id, matching);
                    card = matching.last as HTMLElement;
                } else {
                    this.cardSigs.set(card, cardSignature(card));
                    const next = k < placed.length ? page.get(order[placed[k]]) : undefined;
                    canvas.insertBefore(card, next?.parentNode === canvas ? next : end);
                }
                placed.splice(k, 0, i);
                page.set(id, card);
                batch.push(card);
            },
        });
        let previews = false, started = false, settled = false;
        const draw = (ids: readonly PersonId[]): void => {
            batch = [];
            o.phases();
            for (const id of ids) {
                const pos = this.positions.get(id);
                if (pos && !page.has(id)) drawOne(id, pos);
            }
            const cards = batch;
            for (const card of cards) {
                this.markOutsideSelection(card);
                if (this.pathIds) this.markPath(card);
                if (!matching && !settled && (!entering || entering.has(card.dataset.id as PersonId))) enterBadge(card);
            }
            if (!matching) {
                this.applyCardTrail(canvas, new Set(ids));
                this.fitCardNames(canvas, 0, cards, true);
            }
            this.yieldSiblingOrderPills(cards);
            if (!previews && cards.some(c => c.querySelector('.card-avatar'))) {
                previews = true;
                this.updatePreviewsFull();
            }
            // Measured with other pills than drawn: once more at their size (told by the first view of the tree).
            if (!settled && o.edgeRoomStale() && !this.edgeRoomRetried) {
                this.edgeRoomRetried = true;
                if (started) this.render();
                else this.edgeRoomRerenderSeq = this.renderSeq;
            }
        };
        if (live) {
            this.keepLiveAnchor(live);
            const seen = new Set(this.onScreenPersonIds(ON_SCREEN_MARGIN_PX));
            const ids = order.filter(id => live.cards.has(id) || seen.has(id));
            draw(ids);
            matching = null;
            const last = placed.length > 0 ? page.get(order[placed[placed.length - 1]]) : undefined;
            if (last) last.after(end); else canvas.appendChild(end);
        } else canvas.appendChild(end);
        const drawing = this.viewCards = new ViewCards({
            order, drawn: page, draw,
            remove: ids => {
                for (const id of ids) {
                    const card = page.get(id)!;
                    page.delete(id);
                    placed.splice(slot(at.get(id)!), 1);
                    this.statusAriaShown.delete(id);
                    card.remove();
                    // The decoded picture goes now, not once the element is collected.
                    for (const img of card.querySelectorAll('img')) img.removeAttribute('src');
                }
            },
            wanted: count => {
                const screen = this.onScreenPersonIds(ON_SCREEN_MARGIN_PX);
                entering ??= new Set(screen);
                // Seen from far the picture shows them: of the cards only the focus (the keyboard, its look), and who is asked for.
                if (this.fromFar) return { screen: screen.filter(id => id === this.focusPersonId), around: [], spare: 0 };
                if (screen.length >= count) return { screen, around: [] };
                const v = this.worldView(0), w = v.right - v.left, h = v.bottom - v.top, here = new Set(screen);
                const x = v.left + w / 2 - this.config.cardWidth / 2, y = v.top + h / 2 - this.config.cardHeight / 2;
                const near = this.cardIndex().within(v.left - w, v.right + w, v.top - h, v.bottom + h).filter(id => !here.has(id))
                    .map(id => { const p = this.positions.get(id)!; return { id, d: Math.hypot((p.x - x) / w, (p.y - y) / h) }; })
                    .sort((a, b) => a.d - b.d).slice(0, count - screen.length);
                return { screen, around: near.map(e => e.id) };
            },
            inUse: id => {
                const card = page.get(id)!;
                return card.contains(document.activeElement) || card.matches(':hover') || !!card.querySelector('[aria-expanded="true"]')
                    || card.contains(openBubbleOwner() ?? null);
            },
            follow: moving => {
                this.linesFollowView();
                const again = this.pictureFollowsView(o, moving);
                this.childrenSignsFollowView(canvas);
                return again;
            },
            settled: () => {
                if (!this.fromFar) this.dropPicture();
                if (!settled) this.edgeRoomRetried = false;
                settled = true;
                // The legend names the marks the cards show.
                getUI().updateTreeLegend?.();
            },
            wholeFirstFrame: o.wholeFirstFrame,
        });
        if (this.focusPersonId && !live) draw([this.focusPersonId]);
        started = true;
        drawing.start();
    }

    /** How many cards at once this device draws well. */
    private screenOfCards(): number {
        const cost = cardCost();
        return Math.round(Math.min(PICTURE_CARDS_MAX, Math.max(PICTURE_CARDS_MIN, cost > 0 ? SCREEN_OF_CARDS_MS / cost : PICTURE_CARDS)));
    }

    /**
     * Whether the picture shows the cards on the screen: they are too small
     * to be read, or too many to be elements for this device. Going back to
     * the cards waits for the view to rest, unless only a few are left.
     */
    private seesFromFar(moving: boolean): boolean {
        if (ZoomPan.getTransform().scale < DETAILS_READ_FROM) return true;
        const count = this.onScreenPersonIds(ON_SCREEN_MARGIN_PX).length;
        if (!moving || this.cardsLimit === 0) this.cardsLimit = this.screenOfCards();
        if (!this.fromFar) return count > this.cardsLimit;
        return count > this.cardsLimit * (moving ? CARDS_AT_ONCE : CARDS_AGAIN);
    }

    /**
     * The picture of the cards with the view of a large tree: drawn when it
     * does not cover it, away once the cards themselves are there. True: once
     * the view rests it is to be looked at again.
     */
    private pictureFollowsView(o: CardBatches, moving: boolean): boolean {
        const canvas = document.getElementById('tree-canvas');
        if (!canvas) return false;
        this.fromFar = this.seesFromFar(moving);
        const scale = ZoomPan.getTransform().scale;
        const taken = this.fromFar && !this.picture && scale >= DETAILS_READ_FROM ? this.onScreenPersonIds(0).flatMap(id => {
            const el = this.pageCards?.get(id), card = el && o.seenFromFar(id);
            return card ? [[card, el] as const] : [];
        }) : [];
        const fresh = this.fromFar && !this.picture ? new CardPicture(canvas, () => cardViewMoved()) : null;
        fresh?.learn(taken);
        // The cards over the picture leave what they say to it (index.html .from-far).
        canvas.classList.toggle('from-far', this.fromFar);
        if (!this.fromFar) {
            if (this.picture && this.onScreenPersonIds(ON_SCREEN_MARGIN_PX).every(id => this.pageCards?.has(id))) this.dropPicture();
            return moving;
        }
        let picture = this.picture;
        if (!picture) {
            picture = this.picture = fresh!;
            const at = (x: number, y: number): PersonId | null => this.personAtPoint(x, y);
            wirePicture(picture.element, { personAt: at, raise: id => this.raiseFromPicture(id) });
            getUI().attachCardLongPress(picture.element, at);
        }
        const view = { ...this.worldView(0), scale, moving };
        const tree = this.cardIndex().bounds();
        // While the view zooms what is drawn is stretched, as long as it covers the view.
        if (!tree || picture.holds(view, moving)) return moving;
        o.phases();
        picture.draw(view, tree, this.config.cardWidth, o.fields, (left, right, top, bottom) => {
            const cards: PictureCard[] = [];
            for (const id of this.cardIndex().within(left, right, top, bottom)) {
                const card = o.seenFromFar(id);
                if (!card) continue;
                if (this.pathIds) card.look += this.pathIds.has(id) ? ' path-highlight' : ' path-dimmed';
                if (this.evidenceIsSelection && this.evidenceConnectingIds?.has(id)) card.look += ' sel-connecting';
                cards.push(card);
            }
            return cards;
        }, { of: o.measured, fit: els => { this.fitCardNames(canvas, 0, els, true); this.yieldSiblingOrderPills([...els]); } });
        return moving;
    }

    /** What the cards look like changed (a highlight, a signal): the picture of them is drawn anew. */
    private pictureStale(): void {
        if (!this.picture) return;
        this.picture.stale();
        cardViewMoved();
    }

    private dropPicture(): void {
        this.picture?.remove();
        this.picture = null;
        this.fromFar = false;
        document.getElementById('tree-canvas')?.classList.remove('from-far');
        this.raised = null;
    }

    /** Of a very large tree: which way the children are, where a couple's line runs out of the view (src/children-signs.ts). */
    private childrenSignsFollowView(canvas: HTMLElement): void {
        if (this.positions.size <= LARGE_TREE_CARDS) return;
        const coupleOf = (sign: ChildrenSign): PersonId[] => (DataManager.getPerson(sign.childIds[0])?.parentIds ?? []).filter(pid => this.positions.has(pid));
        this.childrenSigns ??= new ChildrenSigns(canvas, {
            topOf: sign => {
                const [id] = coupleOf(sign);
                return id ? this.positions.get(id)!.y + this.cardHeightOf(id) : null;
            },
            cardOf: sign => {
                const cards = coupleOf(sign).map(id => this.pageCards?.get(id)).filter((c): c is HTMLElement => c?.parentNode === canvas);
                return cards.reduce<HTMLElement | null>((a, b) => a && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? a : b, null);
            },
            reachOf: (sign, top) => this.roomAround(sign, top + SIGN_GAP),
            text: count => strings.tooltip.childrenCount(count),
            label: sign => {
                const names = coupleOf(sign).map(pid => DataManager.getPerson(pid)).filter((p): p is Person => !!p && !p.isPlaceholder).map(p => shownNameFull(p, '?'));
                const kids = sign.childIds.slice(0, 3).map(pid => DataManager.getPerson(pid)).filter((p): p is Person => !!p).map(p => shownNameFull(p, '?'));
                return `${strings.focus.linkChildrenAria(names.join(' & ') || '?')}: ${strings.tooltip.childrenCount(sign.childIds.length)} (${kids.join(', ')}${sign.childIds.length > kids.length ? '…' : ''})`;
            },
            open: (sign, byKeyboard) => this.openChildrenSign(sign, byKeyboard),
        });
        const near = ZoomPan.getTransform().scale >= ZOOM_FAR;
        this.childrenSigns.show(near ? childrenOutOfView(this.connections, this.worldView(0), this.config.cardWidth) : []);
    }

    /** How far above and under a sign of the children no card stands, in the tree's pixels: a finger's reach ends there. */
    private roomAround(sign: ChildrenSign, top: number): { above: number; below: number } {
        // Wider than the sign with its reach at the farthest zoom that shows it.
        const WIDTH = 200, FAR = 100, bottom = top + SIGN_HEIGHT;
        const [left, right] = sign.side === 'left' ? [sign.x - WIDTH, sign.x] : [sign.x, sign.x + WIDTH];
        let above = SIGN_GAP, below = FAR;
        for (const id of this.cardIndex().within(left, right, top - 2 * SIGN_GAP, bottom + FAR)) {
            // The selected card is drawn larger than its place (index.html .person-card.focused).
            const height = this.cardHeightOf(id), over = id === this.focusPersonId ? height * (FOCUSED_CARD_SCALE - 1) / 2 : 0;
            const y = this.positions.get(id)!.y - over, end = y + height + 2 * over;
            if (y >= bottom) below = Math.min(below, y - bottom);
            else above = Math.max(0, Math.min(above, top - end));
        }
        return { above, below };
    }

    /** To the nearest child that way, as a step of the history; the keyboard goes with the view. */
    private openChildrenSign(sign: ChildrenSign, byKeyboard: boolean): void {
        const child = sign.childIds[0];
        this.jumpStep(() => this.jumpToPersons([child]));
        if (!byKeyboard) return;
        ensureCard(child);
        const card = this.pageCards?.get(child);
        if (!card) return;
        if (!card.hasAttribute('tabindex')) card.tabIndex = -1;
        card.focus({ preventScroll: true });
    }

    /** Whose card stands at this place of the screen. */
    private personAtPoint(clientX: number, clientY: number): PersonId | null {
        const box = document.getElementById('tree-container')?.getBoundingClientRect();
        if (!box) return null;
        const t = ZoomPan.getTransform(), x = (clientX - box.left - t.tx) / t.scale, y = (clientY - box.top - t.ty) / t.scale;
        return this.cardIndex().within(x, x, y, y)[0] ?? null;
    }

    /** The real card of someone in the picture, over it; the one before goes unless it is in use. */
    private raiseFromPicture(id: PersonId): HTMLElement | null {
        ensureCard(id);
        if (this.raised && this.raised !== id && this.raised !== this.focusPersonId) this.viewCards?.letGo(this.raised);
        this.raised = id;
        return this.pageCards?.get(id) ?? null;
    }

    /**
     * An empty surface under all the cards while they come in parts. Once
     * anything on a card animates (a badge that fades in; the arcs and the
     * veils stand still, StillMarks), WebKit adds up the area the page answers to from every card,
     * one by one, in every frame: quadratic with the cards on the page. Over a
     * surface that holds them all each card costs nothing. It catches what the
     * container would (the listeners are the container's).
     */
    private hitGround(ids: readonly PersonId[]): HTMLElement {
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const id of ids) {
            const p = this.positions.get(id)!;
            left = Math.min(left, p.x);
            top = Math.min(top, p.y);
            right = Math.max(right, p.x + this.config.cardWidth);
            bottom = Math.max(bottom, p.y + this.cardHeightOf(id));
        }
        const ground = document.createElement('div');
        ground.className = 'hit-ground';
        // The tabs, pills and the enlarged focus reach out of the cards.
        const out = 200;
        ground.style.cssText = `position:absolute;left:${canvasX(left - out)}px;top:${top - out}px;`
            + `width:${right - left + 2 * out}px;height:${bottom - top + 2 * out}px`;
        return ground;
    }

    /** All the cards of the view are on the page (a large tree draws them in parts). */
    cardsDrawn(): Promise<void> {
        return cardsDrawn();
    }

    /**
     * The bottom edge of a card (spec 066 P4 §2): when the bottom-right pills
     * (⇄ N, the sibling order) reach the ∞ pills on the left, the sibling
     * order gives way to the card's bubble. Only cards with pills on both
     * sides are read.
     */
    private yieldSiblingOrderPills(cards: readonly HTMLElement[]): void {
        for (const card of cards) {
            if (!card.classList.contains('has-edge-bl')) continue;
            const pill = card.querySelector<HTMLElement>(':scope > .edge-bottom-right .sibling-order-pill');
            const left = card.querySelector<HTMLElement>(':scope > .edge-bottom-left');
            card.classList.remove('so-retreat');
            if (!pill || !left) continue;
            if (left.getBoundingClientRect().right + 4 > pill.getBoundingClientRect().left) card.classList.add('so-retreat');
        }
    }

    /**
     * The "+ child" tab in the middle of a card's bottom edge, shown under a
     * mouse: when the bottom-right pills (the sibling order "2 of 6", ⇄ N)
     * reach the middle, it stands just left of them, anchored by its right
     * side so its label grows away from them (the ∞ pills on the left give
     * way while it is pointed at). When the "◎ Focus on …" button (spec 098
     * §13) reaches its place, it stands just right of the button, anchored
     * by its left side (the button keeps that room, fitCenterButton). Read
     * when the pointer comes onto the card, so a render never waits for the
     * layout, and when the button is drawn or taken away.
     */
    private placeChildAddTab(card: HTMLElement): void {
        const add = card.querySelector<HTMLElement>(':scope > .edge-bottom-center');
        const pills = card.querySelector<HTMLElement>(':scope > .edge-bottom-right');
        if (!add) return;
        add.classList.remove('is-beside', 'is-after');
        add.style.removeProperty('right');
        add.style.removeProperty('left');
        const center = card.querySelector<HTMLElement>(':scope > .card-tag--center');
        const slot = center?.offsetWidth ? this.childAddSlot(card) : null;
        if (center && slot) {
            const after = center.offsetLeft + center.offsetWidth + CHILD_ADD_GAP;
            if (after > slot.left) {
                add.classList.add('is-after');
                add.style.left = `${Math.round(after)}px`;
                return;
            }
        }
        if (!pills || !pills.offsetWidth) return;
        const width = card.clientWidth;
        const end = pills.offsetLeft - CHILD_ADD_GAP;
        if (width / 2 + CHILD_ADD_TAB / 2 <= end) return;
        add.classList.add('is-beside');
        add.style.right = `${Math.round(width - end)}px`;
    }

    /**
     * Put a card just built into the canvas. A live load matches it to the
     * card drawn for the same person: the same content keeps the old element
     * (its photo decoded, its name fitted, its animations running) on its new
     * place; other content replaces it (the photo element moves across) with
     * the changed rows marked; a new person's card goes in after the one
     * placed before it.
     */
    private placeCard(canvas: HTMLElement, card: HTMLElement, id: PersonId, live: LiveRender | null): void {
        const sig = cardSignature(card);
        this.cardSigs.set(card, sig);
        if (!live) {
            canvas.appendChild(card);
            return;
        }
        const old = live.cards.get(id);
        if (!old) {
            const next = live.last ? live.last.nextElementSibling : canvas.querySelector(':scope > .person-card');
            if (next) canvas.insertBefore(card, next);
            else canvas.appendChild(card);
            live.fresh.push(card);
            live.last = card;
            return;
        }
        live.cards.delete(id);
        if (this.cardSigs.get(old) === sig) {
            old.className = card.className;
            old.style.left = card.style.left;
            old.style.top = card.style.top;
            live.kept.add(id);
            live.last = old;
            return;
        }
        const oldImg = old.querySelector<HTMLImageElement>('.card-avatar img');
        const newImg = card.querySelector<HTMLImageElement>('.card-avatar img');
        if (oldImg && newImg && sameImgSource(oldImg, newImg)) newImg.replaceWith(oldImg);
        markChangedRows(old, card);
        old.replaceWith(card);
        live.redrawn.add(id);
        live.fresh.push(card);
        live.last = card;
    }

    /**
     * Staged long-name fitting against the card's text column. Runs ONCE per
     * render pass (from a single requestAnimationFrame after the cards are in
     * the DOM), never per frame. When the canvas is not measurable yet (hidden
     * or zero width) it retries for a few frames — the only measurability
     * lesson kept from the old fit-tight mechanism.
     *
     * Steps (see the .name-fit-* CSS): 0 = 15px; 1 = 14px then 13px (floor);
     * 2 = two lines (given name / surname, 12.5px) plus the meta shortened to
     * years only; 3 = a line still too wide goes on rows of its own, never
     * shortened (T40: src/card-width.ts normalCardNameRows, the rows the card's
     * height was laid out for, normalCardHeights). The Compact card ends in
     * "…" instead. The full name always stays in the name-text title attribute.
     */
    private fitCardNames(canvas: HTMLElement, attempt = 0, only?: readonly HTMLElement[], inBatch = false): void {
        // In parts the cards themselves say whether they can be measured: fitted with their batch, never seen unfitted.
        const measurable = inBatch ? !!only?.some(c => c.offsetWidth > 0) : canvas.clientWidth !== 0;
        if (!measurable && attempt < 5) {
            requestAnimationFrame(() => this.fitCardNames(canvas, attempt + 1, only, inBatch));
            return;
        }
        // Fitted in the fallback font before the card fonts were in: fit again
        // once they are (the serif name is wider, it would end up clipped).
        const fonts = this.fontRefit ? null : cardFontsPending();
        if (fonts) {
            this.fontRefit = true;
            void fonts.then(() => {
                this.fontRefit = false;
                if (canvas.isConnected) void this.refitCardNames(canvas);
                this.picture?.forget();
                this.pictureStale();
            });
        }
        // Fitted as at 100 %, whatever the zoom: far out (.zoom-far) the rows
        // the grown status mark reaches end before it, a matter of the zoom
        // the CSS applies on top. Fitted against that room, a name rendered
        // far out stayed shrunk or on two lines after zooming back in. No
        // frame is painted between the two changes. Said on the cards, not by
        // taking the class off the canvas: that restyles every card of the
        // page, with each batch of a large tree drawn in parts again.
        const far = !canvas.classList.contains('zoom-far') ? []
            : only ?? [...canvas.querySelectorAll<HTMLElement>('.person-card.has-status')];
        for (const card of far) card.classList.add('is-fitting');
        try {
            this.fitCardNamesNow(canvas, only);
            this.markGapRows(canvas, only);
        } finally {
            for (const card of far) card.classList.remove('is-fitting');
        }
    }

    /** Every card's name fitted again; a large tree's in parts, the page answers between them. */
    private async refitCardNames(canvas: HTMLElement): Promise<void> {
        const cards = [...canvas.querySelectorAll<HTMLElement>(':scope > .person-card')];
        if (cards.length < DRAW_IN_PARTS) { this.fitCardNames(canvas); return; }
        for (let at = 0; at < cards.length; at += REFIT_COUNT) {
            // Another drawing may have come: the cards it kept (a live load) still wait for this, the gone ones do not
            const here = cards.slice(at, at + REFIT_COUNT).filter(c => c.isConnected);
            if (here.length === 0) continue;
            this.fitCardNames(canvas, 0, here, true);
            await yieldToPage();
        }
    }

    /**
     * How far above the status mark's bottom edge each row of a card with
     * the mark ends (--mark-gap, layout px). Far out the mark grows from
     * that edge (12px × 0.85 / zoom); the CSS (#tree-canvas.zoom-far,
     * --far-step) keeps only the rows it reaches clear of it, so a name above
     * the mark stays whole at every zoom.
     */
    private markGapRows(canvas: HTMLElement, only?: readonly HTMLElement[]): void {
        const cards = only
            ? only.filter(c => c.isConnected && c.classList.contains('has-status'))
            : [...canvas.querySelectorAll<HTMLElement>('.person-card.has-status')];
        const gaps: Array<[HTMLElement, number]> = [];
        for (const card of cards) {
            const mark = card.querySelector<HTMLElement>(':scope > .card-status-mark');
            if (!mark) continue;
            const markBottom = mark.offsetTop + mark.offsetHeight;
            const rows = card.querySelectorAll<HTMLElement>(
                '.card-body:not(.card-body--custom) > *, .name-fit-2lines .name-surname, .name-fit-2lines .name-surname > .name-row, '
                // A details card's header: its name (or the name's rows) and the years under it.
                + '.card-head-text > .name, .card-head-text > .name--rows .name-row, .card-head-text > .card-years');
            for (const row of rows) {
                let top = 0;
                let e: HTMLElement | null = row;
                while (e && e !== card) {
                    top += e.offsetTop;
                    e = e.offsetParent as HTMLElement | null;
                }
                if (e !== card) continue;
                gaps.push([row, markBottom - (top + row.offsetHeight)]);
            }
        }
        for (const [row, gap] of gaps) row.style.setProperty('--mark-gap', String(Math.round(gap * 100) / 100));
    }

    private fitCardNamesNow(canvas: HTMLElement, only?: readonly HTMLElement[]): void {
        // `only`: these cards (a live load's new ones), the rest stay as fitted.
        const names = only
            ? only.filter(c => c.isConnected).flatMap(c => [...c.querySelectorAll<HTMLElement>('.name')])
            : [...canvas.querySelectorAll<HTMLElement>('.person-card .name')];
        // In passes over all cards (each card fits on its own: fixed width,
        // absolutely placed): every write of a step, then one round of reads.
        // A write and a read per card forced a layout of the page per card
        // (2.7 s for 1 500 cards); now one layout per step.
        type Item = { nameEl: HTMLElement; textEl: HTMLElement; given: string; surname: string;
            meta: HTMLElement | null; metaText: HTMLElement | null };
        const items: Item[] = [];
        names.forEach(nameEl => {
            const textEl = nameEl.querySelector<HTMLElement>('.name-text');
            // A custom card's name in computed rows is drawn as it is (src/card-width.ts).
            if (!textEl || nameEl.classList.contains('name--rows')) return;
            const given = textEl.dataset.given ?? '';
            const surname = textEl.dataset.surname ?? '';
            const full = `${given} ${surname}`.trim();

            // Start from a clean single-line state (idempotent across retries).
            nameEl.classList.remove('name-fit-1', 'name-fit-13', 'name-fit-2lines', 'name-fit-wrap');
            if (textEl.dataset.split === '1') {
                textEl.textContent = full;
                delete textEl.dataset.split;
            }
            const card = nameEl.closest('.person-card');
            const meta = card?.querySelector<HTMLElement>('.birth-date') ?? null;
            // The text part only: the status icons after it stay.
            const metaText = meta?.querySelector<HTMLElement>('.meta-text') ?? meta;
            if (meta && metaText) {
                meta.classList.remove('meta-short');
                if (meta.dataset.full !== undefined) {
                    metaText.textContent = meta.dataset.full;
                    delete meta.dataset.full;
                }
            }
            items.push({ nameEl, textEl, given, surname, meta, metaText });
        });

        // Fractional measurement: the ellipsis triggers on ANY layout
        // overflow, even sub-pixel ("Maria Laroulková" is 128.14px in a
        // 128px column — clipped to "Maria Laroulko…"), while the integer
        // scrollWidth rounds that overflow away AND never reports below the
        // box width. Range rects give the true glyph width; both sides come
        // from the same (possibly zoom-transformed) space, so the
        // comparison holds at any canvas scale.
        const fits = (textEl: HTMLElement): boolean => {
            const range = document.createRange();
            range.selectNodeContents(textEl);
            let contentW = 0;
            for (const r of range.getClientRects()) contentW = Math.max(contentW, r.width);
            return contentW <= textEl.getBoundingClientRect().width + 0.01;
        };
        const overflowing = (list: Item[]): Item[] => list.filter(it => !fits(it.textEl));

        // Step 0: 15px (a detached card, no width, is left as it is).
        let left = overflowing(items.filter(it => it.nameEl.clientWidth !== 0));
        // Step 1: 14px.
        left.forEach(it => it.nameEl.classList.add('name-fit-1'));
        left = overflowing(left);
        // Step 1: 13px floor.
        left.forEach(it => { it.nameEl.classList.remove('name-fit-1'); it.nameEl.classList.add('name-fit-13'); });
        left = overflowing(left);

        // Compact cards are a single centred line in a 44px box: the two-line
        // step does not apply. Once the 12.5px floor still overflows, the base
        // ellipsis takes over (the compact-scoped .name-fit-* CSS shrinks to
        // that floor at matching specificity).
        // The custom card has one name row above its lines: no two-line step either.
        const density = SettingsManager.getCardDensity();
        if (density === 'compact' || isFieldCardDensity(density)) {
            this.fitCardMetaYears(items);
            this.fitCardBirths(canvas, only);
            return;
        }

        // Step 2: two lines (break between given name and surname) + years-only meta.
        // Step 3: a line wider than the column on rows of its own (the rows the
        // card's height was laid out for; between them the space the name had).
        // The text column of the view's photo size (spec 096 §2), as the card's height was laid out for.
        const view = this.viewPhotoSize();
        // The photo above the name (spec 176 K2.2): the narrower card's whole width.
        const above = this.photoAbove();
        const rowsOf = normalCardNameRows(left.map(it => {
            const card = it.nameEl.closest('.person-card');
            const avatar = !!card?.querySelector('.card-avatar');
            return { given: it.given, surname: it.surname, avatar,
                ...(view === 'small' && !above ? {} : { textWidth: normalCardTextWidth(view, avatar, above) }) };
        }), measureCardTexts);
        const lineOf = (cls: string, text: string, rows: readonly string[]): HTMLElement => {
            const line = document.createElement('span');
            line.className = `name-line ${cls}`;
            if (rows.length <= 1) {
                line.textContent = text;
                return line;
            }
            const gaps = rowSeparators(text, rows);
            rows.forEach((r, i) => {
                if (i > 0 && gaps[i - 1]) line.appendChild(document.createTextNode(gaps[i - 1]));
                const row = document.createElement('span');
                row.className = 'name-row';
                row.textContent = r;
                line.appendChild(row);
            });
            return line;
        };
        left.forEach(({ nameEl, textEl, given, surname, meta, metaText }, i) => {
            nameEl.classList.remove('name-fit-13');
            nameEl.classList.add('name-fit-2lines');
            const rows = rowsOf[i];
            if (rows.given.length > 1 || rows.surname.length > 1) nameEl.classList.add('name-fit-wrap');
            textEl.textContent = '';
            textEl.appendChild(lineOf('name-given', given, rows.given));
            textEl.appendChild(lineOf('name-surname', surname, rows.surname));
            textEl.dataset.split = '1';
            if (meta && metaText && meta.dataset.years !== undefined) {
                meta.dataset.full = metaText.textContent ?? '';
                metaText.textContent = meta.dataset.years;
                meta.classList.add('meta-short');
            }
        });
        this.fitCardMetaYears(items);
        this.fitCardBirths(canvas, only);
    }

    /**
     * The years of a meta row that do not show whole (a range at birth and
     * at death, beside the status mark: "1650–1655 – 1720–1725 · Hořice")
     * take their short form ("1650–55 – 1720–25 · Hořice") instead of losing
     * the death year to the ellipsis; when even those and the "…" after them
     * do not fit, the place leaves the row (as on a card whose name takes two
     * rows; the tooltip keeps it). Whole means the row fits, or the years and
     * the "…" do. Reads, then the writes, once per step. The full text stays
     * in data-full (restored by the next fitting, read by the live-load row
     * marks).
     */
    private fitCardMetaYears(items: ReadonlyArray<{ meta: HTMLElement | null; metaText: HTMLElement | null }>): void {
        type Row = { meta: HTMLElement; metaText: HTMLElement; text: Text; years: string; short: string };
        const ellipsis = new Map<string, number>();
        /** Whether the first `chars` of the row show whole (the row fits, or they and the "…" do). */
        const showsWhole = ({ meta, text }: Row, chars: number): boolean => {
            const box = meta.getBoundingClientRect().width;
            // In the canvas' (possibly zoomed) space, as the rects of the text.
            const width = (end: number): number => {
                const range = document.createRange();
                range.setStart(text, 0);
                range.setEnd(text, end);
                // One line: the widest rect (an ellipsized row may report its text twice).
                let w = 0;
                for (const r of range.getClientRects()) w = Math.max(w, r.width);
                return w;
            };
            if (width(text.data.length) <= box + 0.01) return true;
            const cs = getComputedStyle(meta);
            const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            let ell = ellipsis.get(font);
            if (ell === undefined) {
                metaMeasure ??= document.createElement('canvas').getContext('2d');
                if (metaMeasure) metaMeasure.font = font;
                ell = metaMeasure?.measureText('…').width ?? 0;
                ellipsis.set(font, ell);
            }
            return width(chars) + ell * (box / meta.offsetWidth) <= box + 0.01;
        };
        const rows: Row[] = [];
        for (const { meta, metaText } of items) {
            const years = meta?.dataset.years;
            const short = meta?.dataset.yearsShort;
            const text = metaText?.firstChild;
            if (!meta || !metaText || !years || !short || !(text instanceof Text) || !text.data.startsWith(years)
                || meta.offsetWidth === 0) continue;
            rows.push({ meta, metaText, text, years, short });
        }
        const shorten = rows.filter(row => !showsWhole(row, row.years.length));
        for (const { meta, metaText, years, short } of shorten) {
            const now = metaText.textContent ?? '';
            if (meta.dataset.full === undefined) meta.dataset.full = now;
            metaText.textContent = short + now.slice(years.length);
        }
        const yearsOnly = shorten.filter(row => {
            const text = row.metaText.firstChild;
            if (!(text instanceof Text) || text.data === row.short) return false;
            return !showsWhole({ ...row, text }, row.short.length);
        });
        for (const { metaText, short } of yearsOnly) metaText.textContent = short;
        // Not even the short years alone (a narrow card, two estimates): cut by whole dates,
        // never in the middle of a word (spec 178 §17): "kol. 1855 – …". Each step a write
        // and a read for the rows still too wide; the last cut stays (its ellipsis then CSS's).
        const fitsAlone = (row: Row): boolean => {
            const text = row.metaText.firstChild;
            return text instanceof Text && showsWhole({ ...row, text }, text.data.length);
        };
        let cutting = rows
            .filter(row => (row.metaText.textContent ?? '') === row.short && !fitsAlone(row))
            .map(row => ({ row, cuts: cardYearsCuts(row.short) }))
            .filter(c => c.cuts.length > 0);
        for (let step = 0; cutting.length > 0; step++) {
            for (const { row, cuts } of cutting) {
                if (row.meta.dataset.full === undefined) row.meta.dataset.full = row.metaText.textContent ?? '';
                row.metaText.textContent = cuts[step];
            }
            cutting = cutting.filter(({ row, cuts }) => step + 1 < cuts.length && !fitsAlone(row));
        }
    }

    /**
     * The birth surname's row under a name ("roz. Dvořáková", .card-birth)
     * shortens with "…" (CSS); when less than 4 letters of the surname would
     * show, the row is left out (the full name stays in the tooltip). Reads
     * only after the name has been fitted, one layout for all cards.
     */
    private fitCardBirths(canvas: HTMLElement, only?: readonly HTMLElement[]): void {
        const rows = only
            ? only.filter(c => c.isConnected).flatMap(c => [...c.querySelectorAll<HTMLElement>('.card-birth')])
            : [...canvas.querySelectorAll<HTMLElement>('.person-card .card-birth')];
        if (!rows.length) return;
        rows.forEach(el => el.classList.remove('is-dropped'));
        const drop: HTMLElement[] = [];
        for (const el of rows) {
            const text = el.firstChild;
            const box = el.getBoundingClientRect().width;
            if (!text || text.nodeType !== Node.TEXT_NODE || box === 0) continue;
            const full = text.textContent ?? '';
            const birth = el.dataset.birth ?? '';
            // "roz. " and the surname's first 4 letters, and the ellipsis after them when the rest is cut.
            const keep = Math.min(full.length, full.length - birth.length + Math.min(4, birth.length));
            const range = document.createRange();
            range.setStart(text, 0);
            range.setEnd(text, full.length);
            const fullW = range.getBoundingClientRect().width;
            if (fullW <= box + 0.01) continue;
            range.setEnd(text, keep);
            const keepW = range.getBoundingClientRect().width;
            const ellipsisW = keepW / Math.max(1, keep);
            if (keepW + ellipsisW > box) drop.push(el);
        }
        drop.forEach(el => el.classList.add('is-dropped'));
    }

    // ============= Research edge =============

    private researchEdgeMode(): ResearchEdgeMode {
        const treeId = DataManager.getCurrentTreeId();
        return treeId ? TreeManager.getResearchEdgeMode(treeId) : 'all';
    }

    /** Whether a working edge may move now (see edgeMoves). */
    private researchEdgeMotion(): { live: boolean; motion: boolean; reducedMotion: boolean } {
        const treeId = DataManager.getCurrentTreeId();
        return {
            live: DataManager.isLiveFollowing(),
            motion: !!treeId && TreeManager.isResearchEdgeMotion(treeId),
            reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
        };
    }

    /**
     * The edge of every drawn person the research wrote one for. A person who
     * meanwhile got the parents the edge misses (added by hand) has none.
     */
    private computeEdgeViews(ctx: CardSignalContext): Map<PersonId, EdgeView> {
        const out = new Map<PersonId, EdgeView>();
        const mode = this.researchEdgeMode();
        if (mode === 'off') return out;
        // Parents shown "linked in the view only" stand where the stub would: it comes back when they are
        // unlinked, or in a view that does not draw them (the Descendants of the person).
        const shownParents = new Set((this.viewLayer?.links ?? []).map(viewLinkChildOf)
            .filter(f => !!f && f.parents.some(pid => this.positions.has(pid))).map(f => f!.child));
        for (const id of this.positions.keys()) {
            const p = DataManager.getPerson(id);
            const edge = p?.research?.edge;
            if (!p || !edge || p.isPlaceholder || shownParents.has(id)) continue;
            // The stand-in partner of a single parent (src/single-parent.ts) is no parent: with the mother
            // alone in the tree, "father not given" still shows on the father's side.
            const parents = p.parentIds.filter(pid => !DataManager.getPerson(pid)?.isPlaceholder).length;
            if (edge.missing === 'parents' ? parents > 0 : edge.missing !== 'proof' && parents >= 2) continue;
            const live = p.refn ? ctx.research.get(p.refn) : undefined;
            const view = edgeView(edge, mode, { working: !!live?.agent, waiting: !!live?.waiting, queued: !!live?.queued }, edgeNamedOptions(p));
            if (view) out.set(id, view);
        }
        return out;
    }

    /** The edge's button above the card: the stub (or the "proof" label) and its short word. */
    private researchEdgeHtml(id: PersonId, v: EdgeView, all: boolean, motion: ReturnType<TreeRendererClass['researchEdgeMotion']>): string {
        const cls = ['research-edge', `edge-kind-${v.kind}`, `edge-${v.shape}`, `tone-${v.tone}`, `side-${v.side}`];
        if (edgeMoves(v, motion)) cls.push('is-moving');
        // Parents named, not linked: two hollow circles on top of the open stub; a click pins its bubble.
        if (v.named) cls.push('edge-named');
        const dots = v.named ? '<span class="research-edge-dots"></span>' : '';
        const label = v.label && (all || v.kind !== 'proof') ? `<span class="research-edge-label">${this.escapeHtml(v.label)}</span>` : '';
        const popup = v.named ? ' aria-haspopup="dialog"' : '';
        // Dense: a line of another family closer than 24px over the stub (a bus in a lane
        // toward the cards) shortens it, so it still ends 4px below that line (spec 069 §3)
        const cap = this.denseEdgeCap(id, v);
        const style = cap !== null ? ` style="--edge-cap:${cap.toFixed(1)}px"` : '';
        return `<button type="button" class="${cls.join(' ')}" data-edge-person="${this.escapeHtml(id)}" aria-label="${this.escapeHtml(v.aria)}"${popup}${style}>`
            + `<i class="research-edge-line" aria-hidden="true">${dots}</i>${label}</button>`;
    }

    /** Where a person's stub ends, in canvas coordinates (null: not drawn). */
    edgeStubTip(id: PersonId): { x: number; y: number } | null {
        const v = this.edgeViews.get(id);
        const pos = this.positions.get(id);
        if (!v || !pos || v.kind === 'proof') return null;
        const h = v.kind === 'muted' ? 14 : v.shape === 'closed' ? 18 : this.config.dense ? 20 : v.named ? 37 : 26;
        const cap = this.denseEdgeCap(id, v);
        return { x: this.edgeStubX(pos.x, v), y: pos.y - (cap !== null ? Math.min(h, cap) : h) };
    }

    /** The x of a person's stub (canvas coordinates): over the missing parent's side, else the middle. */
    private edgeStubX(cardX: number, v: EdgeView): number {
        const w = this.config.cardWidth;
        return cardX + (v.side === 'father' ? w * 40 / 188 : v.side === 'mother' ? w * 148 / 188 : w / 2);
    }

    /** The lines across the view (buses, connectors, partner lines), for denseEdgeCap; per set of connections. */
    private denseEdgeLines: { of: Connection[]; lines: PillSegment[] } | null = null;

    /**
     * In the dense spacing the stub is 20px and the bus of its gap 24px over
     * the card; a bus in a lane toward the cards (16px over them) or another
     * line over the stub lower than 24px leaves it the room down to 4px below
     * that line (px; null: the whole stub fits, or the normal spacing).
     */
    private denseEdgeCap(id: PersonId, v: EdgeView): number | null {
        const pos = this.positions.get(id);
        if (!this.config.dense || !pos || v.kind === 'proof') return null;
        if (this.denseEdgeLines?.of !== this.connections) {
            const lines = viewLineSegments({ connections: this.connections, spouseLines: this.spouseLines })
                .filter(l => Math.abs(l.y1 - l.y2) < 0.5);
            this.denseEdgeLines = { of: this.connections, lines };
        }
        const x = this.edgeStubX(pos.x, v);
        let room = Infinity;
        for (const l of this.denseEdgeLines.lines) {
            if (x < Math.min(l.x1, l.x2) - 1.5 || x > Math.max(l.x1, l.x2) + 1.5) continue;
            const d = pos.y - l.y1;
            if (d > 0 && d < 24) room = Math.min(room, d - 4);
        }
        return room === Infinity ? null : Math.max(4, room);
    }

    /**
     * Possible links of the edge to a family outside the tree (hypotheses
     * with a person to join; "all" only). The family drawn: a dashed curve
     * from the stub to its card, "possible link · H0001" in the middle. Not
     * drawn: "+ family · 29" at the stub's end. Either pill opens a small
     * menu — show the family linked in the view only, or go to it — where
     * the view links are offered (src/ui/view-links-ui.ts), else the pill goes
     * to that person. A person whose stub names the parents (`named`) has
     * neither: the versions are in its bubble.
     */
    private renderEdgeLinks(svg: SVGSVGElement, canvas: HTMLElement): void {
        canvas.querySelectorAll('.edge-link-pill').forEach(el => el.remove());
        if (this.edgeViews.size === 0 || this.researchEdgeMode() !== 'all') return;
        const byRefn = new Map<string, PersonId>();
        for (const p of DataManager.getAllPersons()) if (p.refn) byRefn.set(p.refn, p.id);
        const re = strings.researchEdge;
        let group: Map<PersonId, number> | null = null;
        const familyOf = (refn: string): number | undefined => {
            const pid = byRefn.get(refn);
            if (!pid) return undefined;
            group ??= familyGroups(DataManager.getData());
            return group.get(pid);
        };
        const personOf = (refn: string): Person | null => {
            const pid = byRefn.get(refn);
            return pid ? DataManager.getPerson(pid) : null;
        };
        for (const [id, v] of this.edgeViews) {
            const person = DataManager.getPerson(id);
            // The island's own edges point back to the tree: the tree's side draws the link.
            if (!person || person.research?.island || v.kind === 'proof' || v.named) continue;
            const tip = this.edgeStubTip(id);
            if (!tip) continue;
            let hypo: ResearchEdgeHypo | undefined, families: EdgeHypoFamilyLink[] = [];
            for (const h of person.research?.edge?.hypos ?? []) {
                if (!h.join) continue;
                families = edgeHypoFamilies(h, personOf, familyOf);
                if (families.length > 0) { hypo = h; break; }
            }
            if (!hypo) continue;
            // A family shown "linked in the view only" stands linked: no pill, no curve to any.
            if (families.some(f => this.viewLayer?.ghostOf.has(byRefn.get(f.join)!))) continue;
            const several = families.length > 1;
            // Families drawn: a curve to each; the rest one pill at the stub's end.
            const away = families.filter(f => !this.positions.has(byRefn.get(f.join)!));
            for (const f of families.filter(x => !away.includes(x))) {
                const joinId = byRefn.get(f.join)!;
                const target = this.positions.get(joinId)!;
                const pill = document.createElement('button');
                pill.type = 'button';
                const w = this.config.cardWidth, h = this.cardHeightOf(joinId);
                // Into the island card's nearest side (its top when it is above).
                const above = target.y + h < tip.y;
                const tx = above ? target.x + w / 2 : (target.x + w / 2 < tip.x ? target.x + w : target.x);
                const ty = above ? target.y + h : target.y + h / 2;
                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                const midY = Math.min(tip.y, ty) - 30;
                path.setAttribute('d', `M ${canvasX(tip.x)} ${tip.y} C ${canvasX(tip.x)} ${midY}, ${canvasX(tx)} ${midY}, ${canvasX(tx)} ${ty}`);
                path.setAttribute('class', 'edge-link-curve');
                path.setAttribute('fill', 'none');
                svg.appendChild(path);
                pill.className = 'edge-link-pill edge-link-pill--link';
                // Several families: which version reaches this one.
                pill.textContent = re.linkPill(several && f.variants.length > 0 ? `${hypo.id} ${f.variants.join(', ')}` : hypo.id);
                // The curve's midpoint (t = 0.5 of the cubic above).
                pill.style.left = `${canvasX((tip.x + tx) / 2)}px`;
                pill.style.top = `${0.125 * tip.y + 0.75 * midY + 0.125 * ty}px`;
                pill.dataset.edgePerson = id;
                pill.dataset.edgeHypo = hypo.id;
                canvas.appendChild(pill);
                getUI().bindEdgeLinkPill(id, pill, joinId, hypo.id);
            }
            if (away.length === 0) continue;
            const pill = document.createElement('button');
            pill.type = 'button';
            if (away.length > 1) {
                // One of several: the pill offers each (src/ui/view-links-ui.ts).
                pill.className = 'edge-link-pill edge-link-pill--family edge-link-pill--families';
                pill.textContent = re.familiesPill(away.length);
                pill.setAttribute('aria-label', re.familiesPillSr(away.length));
            } else {
                // As many people as reaching the family shows (its own count, not the hypothesis').
                const size = away[0].size;
                if (!size) continue;
                pill.className = 'edge-link-pill edge-link-pill--family';
                pill.textContent = re.familyPill(size);
                pill.setAttribute('aria-label', re.familyPillSr(size));
            }
            pill.style.left = `${canvasX(tip.x)}px`;
            pill.style.top = `${tip.y - 4}px`;
            pill.dataset.edgePerson = id;
            pill.dataset.edgeHypo = hypo.id;
            canvas.appendChild(pill);
            getUI().bindEdgeLinkPill(id, pill, byRefn.get(away[0].join)!, hypo.id, away.length > 1
                ? away.map(f => ({ personId: byRefn.get(f.join)!, variants: f.variants, size: f.size })) : undefined);
        }
    }

    /**
     * The family's own way back (a family outside the tree in view, the
     * research edge "all"): under the caption of its top couple, once per
     * family, "Show linked to the tree" with the version it would be linked
     * by (several: a menu of them, src/ui/view-links-ui.ts). Not drawn while
     * the family is shown linked (it stands in the tree then).
     */
    private renderViewLinkIslands(canvas: HTMLElement): void {
        canvas.querySelectorAll('.view-link-island').forEach(el => el.remove());
        const data = DataManager.getData();
        const families = this.viewLinkIslandFamilies(this.viewLayer?.links ?? [], [...this.positions.keys()]);
        const w = this.config.cardWidth;
        const v = strings.viewLinks;
        for (const [g, { ids: all, offers }] of families) {
            const ids = all.filter(id => this.positions.has(id) && !this.viewLayer?.ghostIds.has(id));
            if (ids.length === 0) continue;
            // The top row of the family, its leftmost card and that card's partner beside it.
            const top = Math.min(...ids.map(id => this.positions.get(id)!.y));
            const row = ids.filter(id => this.positions.get(id)!.y === top).sort((a, b) => this.positions.get(a)!.x - this.positions.get(b)!.x);
            const first = row[0];
            const partner = row.find(id => id !== first && Object.values(data.partnerships ?? {}).some(u => !!u
                && ((u.person1Id === first && u.person2Id === id) || (u.person2Id === first && u.person1Id === id))));
            const couple = partner ? [first, partner] : [first];
            const xs = couple.map(id => this.positions.get(id)!.x);
            const left = Math.min(...xs), right = Math.max(...xs) + w;
            const bottom = Math.max(...couple.map(id => this.positions.get(id)!.y + this.cardHeightOf(id)));
            const wrap = document.createElement('div');
            wrap.className = 'view-link-island';
            wrap.dataset.islandOf = first;
            wrap.style.left = `${canvasX((left + right) / 2)}px`;
            wrap.style.top = `${bottom}px`;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'view-link-island-btn';
            btn.innerHTML = `<span class="view-link-icon view-link-icon--12" aria-hidden="true"></span><span>${this.escapeHtml(v.showFromIsland)}</span>`;
            const sub = document.createElement('div');
            sub.className = 'view-link-island-sub';
            sub.textContent = offers.length === 1 ? this.viewLinkIslandTo(offers[0]) : offers.map(o => `${o.hypo} ${o.variant}`).join(' · ');
            sub.id = `view-link-island-sub-${g}`;
            btn.setAttribute('aria-describedby', sub.id);
            if (offers.length > 1) btn.setAttribute('aria-haspopup', 'menu');
            wrap.append(btn, sub);
            canvas.appendChild(wrap);
            btn.onclick = (e) => {
                e.stopPropagation();
                getUI().showViewLinkFromIsland(btn, offers);
            };
        }
    }

    /**
     * The families outside the tree that get their own button
     * (renderViewLinkIslands), by family group: the people of the family
     * among `inView` (not a "?" stand-in) and the versions that would link it
     * to the tree. None outside the research edge "all", without the view
     * links, or for a family shown linked (`shown`: the links laid out).
     */
    private viewLinkIslandFamilies(shown: readonly ViewLink[], inView: Iterable<PersonId>): Map<number, { ids: PersonId[]; offers: ViewLinkCandidate[] }> {
        const families = new Map<number, { ids: PersonId[]; offers: ViewLinkCandidate[] }>();
        if (this.researchEdgeMode() !== 'all') return families;
        const data = DataManager.getData();
        const islandIds = [...inView].filter(id => {
            const p = data.persons[id];
            return !!p?.research?.island && !p.isPlaceholder;
        });
        if (islandIds.length === 0 || !this.viewLinksOffered()) return families;
        const ctx = viewLinkContext(data);
        const candidates = viewLinkCandidates(data, ctx).filter(c => c.state === 'draw');
        if (candidates.length === 0) return families;
        const shownGroups = new Set(shown.flatMap(l => l.islandIds.map(id => ctx.group.get(id))));
        for (const id of islandIds) {
            const g = ctx.group.get(id);
            if (g === undefined || shownGroups.has(g)) continue;
            const family = families.get(g) ?? { ids: [], offers: candidates.filter(c => c.islandIds.some(x => ctx.group.get(x) === g)) };
            family.ids.push(id);
            families.set(g, family);
        }
        for (const [g, family] of families) if (family.offers.length === 0) families.delete(g);
        return families;
    }

    /**
     * The room kept under the top couple of a family outside the tree for its
     * button (LayoutConfig.roomBelow): only with the focus in such a family
     * (a family outside the tree is never laid out together with the tree
     * unless shown linked, and then it has no button).
     */
    private viewLinkIslandRoom(viewLinks: readonly ViewLink[]): LayoutConfig['roomBelow'] {
        const data = DataManager.getData();
        const focus = this.focusPersonId ? data.persons[this.focusPersonId] : undefined;
        if (!focus?.research?.island) return undefined;
        const shown = viewLinks.length > 0 ? buildViewLayer(data, viewLinks)?.links ?? [] : [];
        const families = this.viewLinkIslandFamilies(shown, Object.keys(data.persons) as PersonId[]);
        if (families.size === 0) return undefined;
        return [...families.values()].map(f => ({ personIds: new Set(f.ids), px: VIEW_LINK_ISLAND_ROOM }));
    }

    /** "H0022 B · to Václav Horák (1818)": what the family's button would link it to. */
    private viewLinkIslandTo(c: ViewLinkCandidate): string {
        const anchor = DataManager.getPerson(c.anchorId);
        return strings.viewLinks.islandTo(c.hypo, c.variant, anchor ? shownName(anchor) : '?', yearOf(anchor?.birthDate));
    }

    /** What every card's signals are evaluated against (once per render). */
    private signalContext(): CardSignalContext {
        const data = DataManager.getData();
        const fileShielded = DataManager.fileShielded();
        // What reads the whole tree is worked out once per state of its content, not at each render (spec 160 U2).
        return {
            data,
            unions: DataManager.derived('unions-by-person', '', unionsByPerson),
            treeHasSources: DataManager.derived('tree-has-sources', '', treeHasAnySource),
            mediaCounts: DataManager.derived('person-media-counts', '', personMediaCounts),
            reliability: getUI().reliabilityOptionsNow(),
            // A file that carries its facts' reliability shows the cards' marks, whatever the Settings say (spec 167 §4).
            settings: DataManager.fileReliability() ? { ...SettingsManager.getCardSignals(), status: true } : SettingsManager.getCardSignals(),
            research: researchCardInfoNow(),
            // A file that protects its living (or a gift's app listing them) marks none of them, whatever it carries (spec 167 §4).
            ...(fileShielded ? { shielded: fileShielded } : {}),
        };
    }

    private treeObserver: IntersectionObserver | null = null;
    /** The path highlighted now (highlightPath), for cards drawn meanwhile. */
    private pathIds: ReadonlySet<string> | null = null;
    /** The names are fitted again once the card fonts are in (fitCardNames). */
    private fontRefit = false;

    private imageLoadsWired = false;
    /** The marks of the drawing in parts that stand still (the last one's). */
    private stillMarks: StillMarks | null = null;
    /** The cards on the page of a tree so large that it holds only some of them (drawCardsInView); null: all are there. */
    private pageCards: Map<PersonId, HTMLElement> | null = null;
    /** The picture that stands for them while the view is far (src/card-picture.ts). */
    private picture: CardPicture | null = null;
    private fromFar = false;
    /** More cards on the screen than this are a picture (seesFromFar); 0: not known yet. */
    private cardsLimit = 0;
    private childrenSigns: ChildrenSigns | null = null;
    /** The last card brought over the picture. */
    private raised: PersonId | null = null;
    private viewCards: ViewCards | null = null;
    /** The mark after the last of them. */
    private cardsEnd: Comment | null = null;
    /** The part of such a tree whose lines are on the page; null: all of them. */
    private lineWindow: ChildrenRect | null = null;
    /** The steps of the facts changed since the cards' signals were read (refreshCardStatus). */
    private signalsStale = false;
    private cardImagesQueued = false;
    private inViewQueued = false;
    /** Cards off screen missed an update of their portraits (updateCardImages): a pan or a zoom brings it. */
    private cardImagesStale = false;
    private imageRenderTimer: ReturnType<typeof setTimeout> | null = null;
    private imagePriorityTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * Images coming after the tree (spec 116): a state or an image that came
     * updates the cards in place (no redraw of the tree, the photo fades in);
     * the views drawn their own way are drawn again, now and then. A pan or
     * a zoom orders the queue anew by the cards on screen (K1.6).
     */
    private wireImageLoads(): void {
        if (this.imageLoadsWired || typeof window === 'undefined') return;
        this.imageLoadsWired = true;
        onCanvasOriginMoved(() => this.originMoved());
        let failed = 0;
        const onImages = (arrived: boolean) => {
            if (STANDALONE_VIEWS.includes(this.viewMode)) {
                // Images that came, or that did not (a table's photo cell says so, spec 116 §5).
                const now = imageLoads.snapshot().failed;
                if (arrived || now !== failed) this.scheduleImageRender();
                failed = now;
                return;
            }
            this.scheduleCardImages();
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, () => onImages(true));
        window.addEventListener(IMAGES_STATE_EVENT, () => onImages(false));
        ZoomPan.onChange(() => {
            this.scheduleImagePriority();
            this.scheduleCardImagesInView();
        });
    }

    /**
     * After a pan or a zoom (one per frame): the cards that came into view get
     * the portraits' state they missed off screen (updateCardImages), and the
     * cards' previews are shown whole once a portrait is larger on the screen
     * than its preview (spec 159 U4), small again below that.
     */
    private scheduleCardImagesInView(): void {
        if (this.inViewQueued) return;
        this.inViewQueued = true;
        requestAnimationFrame(() => {
            this.inViewQueued = false;
            if (this.cardImagesStale) this.updateCardImages();
            this.updatePreviewsFull();
        });
    }

    /**
     * Whether the cards show their portraits whole: the avatar (or the
     * tooltip's photo, 56 px) at the zoom and the screen's pixel ratio is
     * larger than PREVIEW_PX by a quarter; it goes back below a tenth more
     * (no switching to and fro at the edge).
     */
    private updatePreviewsFull(): void {
        const canvas = document.getElementById('tree-canvas');
        if (!canvas || STANDALONE_VIEWS.includes(this.viewMode)) return;
        const avatar = canvas.querySelector<HTMLElement>(':scope > .person-card .card-avatar');
        const px = Math.max(TOOLTIP_PHOTO_PX, avatar?.offsetWidth ?? 0) * ZoomPan.getTransform().scale * (window.devicePixelRatio || 1);
        const full = canvas.hasAttribute('data-preview-full') ? px > PREVIEW_PX * 1.1 : px > PREVIEW_PX * 1.25;
        setPreviewsFull(canvas, full);
    }

    private scheduleCardImages(): void {
        if (this.cardImagesQueued) return;
        this.cardImagesQueued = true;
        requestAnimationFrame(() => {
            this.cardImagesQueued = false;
            this.updateCardImages();
        });
    }

    /** A view drawn its own way (table, fan, timeline, map) draws the images that came at most every IMAGE_VIEW_REDRAW_MS. */
    private scheduleImageRender(): void {
        if (this.imageRenderTimer) return;
        this.imageRenderTimer = setTimeout(() => {
            this.imageRenderTimer = null;
            if (STANDALONE_VIEWS.includes(this.viewMode)) this.render();
        }, IMAGE_VIEW_REDRAW_MS);
    }

    /**
     * The cards' portraits as the load of images has them now (spec 116
     * §1.3, §2), set in place: the state on the avatar, the image that came
     * (fading in), `has-photo`, the tooltip's column and row, the end of the
     * aria-label. Writes only what differs; cards no load concerns are
     * passed by.
     */
    updateCardImages(): void {
        const canvas = document.getElementById('tree-canvas');
        if (!canvas || STANDALONE_VIEWS.includes(this.viewMode)) return;
        // Only the cards in view and near it (spec 159 U4): a portrait set off screen would be read and decoded for
        // nothing; those cards get theirs when a pan or a zoom brings them in (scheduleCardImagesInView).
        const near = new Set<string>(this.onScreenPersonIds(CARD_IMAGES_MARGIN_PX));
        this.cardImagesStale = near.size < this.positions.size;
        canvas.querySelectorAll<HTMLElement>(':scope > .person-card[data-id]').forEach(card => {
            const id = card.dataset.id as PersonId;
            if (!near.has(id)) return;
            const person = DataManager.getPerson(id);
            if (!person || person.isPlaceholder) return;
            const entry = imageLoads.entryOf(`person:${id}:photo`);
            const avatar = card.querySelector<HTMLElement>('.card-avatar');
            const tooltip = card.querySelector<HTMLElement>('.card-tooltip');
            if (!entry && !avatar?.hasAttribute('data-img-sha') && !tooltip?.hasAttribute('data-img-sha')) return;
            // A pooled photo is shown from its preview (spec 159 U4), as the card was built.
            const photo = shownPhoto(`person:${id}:photo`, person.photo || undefined);
            const view = cardImageView(imgStateOf(`person:${id}:photo`, !!photo), !!photo);
            const initials = () => personInitials(person.firstName, shownNameParts(person, '', false).surname) || '?';
            if (entry) {
                if (avatar && avatar.getAttribute('data-img-sha') !== entry.sha) avatar.setAttribute('data-img-sha', entry.sha);
                if (tooltip && tooltip.getAttribute('data-img-sha') !== entry.sha) tooltip.setAttribute('data-img-sha', entry.sha);
            }
            if (card.classList.contains('has-avatar') && card.classList.contains('has-photo') !== view.photo) {
                card.classList.toggle('has-photo', view.photo);
            }
            if (avatar) {
                if (view.avatar === 'loading' || view.avatar === 'refresh') {
                    if (view.avatar === 'loading' && avatar.querySelector('img')) {
                        avatar.innerHTML = `<span class="avatar-initials">${this.escapeHtml(initials())}</span>`;
                    }
                    setImgState(avatar, view.avatar);
                    this.stillMarks?.hold(card);
                } else if (photo) {
                    setImgState(avatar, 'loaded', photo);
                } else {
                    setImgState(avatar, 'none');
                    if (avatar.querySelector('img')) avatar.innerHTML = `<span class="avatar-initials">${this.escapeHtml(initials())}</span>`;
                }
            }
            const label = card.getAttribute('aria-label');
            if (label !== null) {
                const next = withImgAria(label, view.aria);
                if (next !== label) card.setAttribute('aria-label', next);
            }
            if (tooltip) this.updateTooltipImage(tooltip, view, photo, initials);
        });
    }

    /** The tooltip's photo column and its row of the portrait's state, set in place. */
    private updateTooltipImage(tooltip: HTMLElement, view: CardImageView, photo: string | undefined, initials: () => string): void {
        const col = tooltip.querySelector<HTMLElement>(':scope > .tt-photo');
        const want = view.ttPhoto === 'img' && !photo ? null : view.ttPhoto;
        const same = want === null ? !col
            : want === 'img' ? col?.tagName === 'IMG' && !!photo && showsImage(col, photo)
                : col?.tagName === 'SPAN';
        if (!same) {
            col?.remove();
            const html = cardTooltipPhotoHtml(view, photo, want === 'initials' ? initials() : '');
            if (html) tooltip.insertAdjacentHTML('afterbegin', html);
        }
        if (tooltip.classList.contains('has-photo') !== (want !== null)) tooltip.classList.toggle('has-photo', want !== null);
        const body = tooltip.querySelector<HTMLElement>(':scope > .tt-body');
        if (!body) return;
        const row = body.querySelector<HTMLElement>(':scope > .tt-img-state');
        const rowHtml = cardImageRowHtml(view.ttRow);
        if ((row?.outerHTML ?? '') === rowHtml) return;
        row?.remove();
        if (!rowHtml) return;
        const foot = body.querySelector<HTMLElement>(':scope > .tt-foot');
        if (foot) foot.insertAdjacentHTML('beforebegin', rowHtml);
        else body.insertAdjacentHTML('beforeend', rowHtml);
    }

    /**
     * The people whose images a load asks for first (K1.6): the cards on
     * screen now (nearest the middle of the view first), then the focus and
     * those around it by generations, then the rest of the view.
     */
    imagePriority(): string[] {
        return personsByNearness(DataManager.getData(), this.focusPersonId, [...this.onScreenPersonIds(), ...this.positions.keys()]);
    }

    /** The drawn cards on screen now (the tree's container; `margin` px around it too), nearest the middle of the view first. */
    onScreenPersonIds(margin = 0): PersonId[] {
        const container = document.getElementById('tree-container');
        if (!container || STANDALONE_VIEWS.includes(this.viewMode)) return [];
        const view = { width: container.clientWidth, height: container.clientHeight };
        if (view.width <= 0 || view.height <= 0) return [];
        const w = this.config.cardWidth;
        const t = ZoomPan.getTransform();
        const near = this.positions.size < CARDS_FROM_LAYOUT ? [...this.positions]
            : this.cardIndex().within((-margin - t.tx) / t.scale, (view.width + margin - t.tx) / t.scale,
                (-margin - t.ty) / t.scale, (view.height + margin - t.ty) / t.scale).map(id => [id, this.positions.get(id)!] as const);
        return cardsOnScreen(near.map(([id, p]) => ({ id, x: p.x, y: p.y, w, h: this.cardHeightOf(id) })),
            { scale: t.scale, tx: t.tx + margin, ty: t.ty + margin }, { width: view.width + 2 * margin, height: view.height + 2 * margin });
    }

    /** After a pan or a zoom (at most every IMAGE_PRIORITY_MS): the queue of a load running takes the cards on screen first. */
    private scheduleImagePriority(): void {
        if (this.imagePriorityTimer || imageLoads.snapshot().phase !== 'running') return;
        this.imagePriorityTimer = setTimeout(() => {
            this.imagePriorityTimer = null;
            if (imageLoads.snapshot().phase === 'running') imageLoads.setPriority(this.imagePriority());
        }, IMAGE_PRIORITY_MS);
    }

    /**
     * The agent's arcs stop turning while the tree is off screen (one
     * observer on the tree's container, not one per card; a hidden tab
     * pauses them on its own).
     */
    private observeTreeOnScreen(): void {
        if (this.treeObserver || typeof IntersectionObserver !== 'function') return;
        const container = document.getElementById('tree-container');
        if (!container) return;
        this.treeObserver = new IntersectionObserver((entries) => {
            for (const e of entries) container.classList.toggle('tree-offscreen', !e.isIntersecting);
        });
        this.treeObserver.observe(container);
    }

    /** The other trees a person is also in, as the card's ⇄ pill counts them (none: the pill is off or not shown). */
    crossTreeMatchesFor(personId: PersonId): CrossTree.CrossTreeMatch[] {
        const person = DataManager.getPerson(personId);
        const treeId = DataManager.getCurrentTreeId();
        if (!person || person.isPlaceholder || !treeId || !this.lastCrossTrees) return [];
        return CrossTree.findCrossTreeMatches(treeId, person, this.lastCrossTrees);
    }

    /** Citations in this tree were made in Strom: the tree knows where its facts came from. */
    treeKnowsOriginNow(): boolean {
        const ctx = this.signalContext();
        return treeKnowsOrigin(ctx.data, ctx.reliability);
    }

    /**
     * The marks the image export and the poster draw in the cards' corner
     * (spec 066 P4 §7): the status mark and the story's fold, each only where
     * the card shows it (Settings → Show on card). The badges, the agent, ⇄
     * and the lock are this device's state and stay on screen.
     */
    posterCardMarks(ids: Iterable<PersonId>): Map<string, { status?: CardStatusClass; story?: StoryMark }> {
        const ctx = this.signalContext();
        const out = new Map<string, { status?: CardStatusClass; story?: StoryMark }>();
        for (const id of ids) {
            const person = DataManager.getPerson(id);
            if (!person) continue;
            const info = cardSignalInfo(person, ctx);
            const status = info.showStatus && info.status ? info.status.cls : undefined;
            const story = info.showStory && info.story ? { kind: info.story.kind, final: info.story.final } : undefined;
            if (status || story) out.set(id, { ...(status ? { status } : {}), ...(story ? { story } : {}) });
        }
        return out;
    }

    /** One person's signals, as their card shows them (the person menu leads with them). */
    cardSignalsFor(personId: PersonId): CardSignalInfo | null {
        const person = DataManager.getPerson(personId);
        return person ? cardSignalInfo(person, this.signalContext()) : null;
    }

    /** The status mark's words in each drawn card's accessible name (refreshCardStatus swaps them). */
    private statusAriaShown = new Map<PersonId, string>();

    /**
     * One person's status mark drawn again from the facts' steps now, without
     * a render (066 K6.3 §4.2): a confirmation the research's bridge took
     * stands over the tree until its next version comes, and the card says it
     * at once. The mark and its words in the card's accessible name change in
     * place; a mark that comes or goes changes the card's room, so the tree is
     * drawn anew. A person without a card on the canvas: nothing.
     */
    refreshCardStatus(personId: PersonId): void {
        this.signalsStale = true;
        this.pictureStale();
        // Of a large tree a card not on the page is drawn with its status when the view comes to it.
        if (this.pageCards && !this.pageCards.has(personId)) return;
        ensureCard(personId);
        const cards = [...document.querySelectorAll<HTMLElement>(`#tree-canvas .person-card[data-id="${CSS.escape(personId)}"]`)];
        if (cards.length === 0) return;
        const s = this.cardSignalsFor(personId);
        const status = s?.showStatus ? s.status : null;
        const html = status ? statusMarkHtml(status, { mark: true }) : '';
        if (cards.some(card => !card.querySelector(':scope > .card-status-mark') !== !html)) {
            this.render();
            return;
        }
        if (!status) return;
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const fresh = tpl.content.firstElementChild as HTMLElement;
        const aria = cardStatusAria(status);
        const was = this.statusAriaShown.get(personId);
        for (const card of cards) {
            // The same element (a tip open at it stays anchored): its class, step and glyphs.
            const mark = card.querySelector<HTMLElement>(':scope > .card-status-mark')!;
            mark.className = fresh.className;
            mark.dataset.status = fresh.dataset.status;
            mark.innerHTML = fresh.innerHTML;
            const label = card.getAttribute('aria-label');
            if (label && was && was !== aria) card.setAttribute('aria-label', label.replace(was, aria));
        }
        this.statusAriaShown.set(personId, aria);
    }

    /** One action signal in words (badge label, tooltip row). */
    private signalText(s: CardSignalInfo, which: 'waiting' | 'conflict' | 'question' | 'agent' | 'queued'): string {
        return actionSignalText(s, which);
    }

    /**
     * The tooltip's signal rows (HTML) in the card map's order (spec 066 P4 §5):
     * the mark in words (and a quieter line of where its citations came from),
     * the story and attachments, what waits, the other trees.
     */
    private tooltipSignalRows(s: CardSignalInfo, originKnown: boolean, crossTrees: readonly CrossTree.CrossTreeGroup[]): string {
        const c = strings.card;
        const rows: string[] = [];
        // The bubble keeps the mark's words when the card does not show it (Settings → Show on card).
        if (s.status) {
            const w = cardStatusWords(s.status, originKnown);
            rows.push(`<div class="tt-line tt-status">${statusMarkHtml(s.status, { className: 'card-status-mark--inline' })}`
                + `<span class="tt-status-text"><span>${this.escapeHtml(w.main)}</span>`
                + `${w.sub ? `<span class="tt-status-sub">${this.escapeHtml(w.sub)}</span>` : ''}</span></div>`);
        }
        // A linked tree that shows materials: "Materials N" in place of the attachments.
        const files = s.materials ?? s.attachments;
        if (s.story || files > 0) {
            const bits: string[] = [];
            if (s.story) bits.push(storySignalText(s.story, c.story));
            if (files > 0) bits.push(s.materials !== null ? c.ttMaterials(files) : c.ttAttachments(files));
            rows.push(`<div class="tt-line tt-story">${storyFoldHtml(s.story, true)}${this.escapeHtml(bits.join(' · '))}</div>`);
        }
        const action = (text: string): string => `<div class="tt-line tt-action">${this.escapeHtml(text)}</div>`;
        if (s.waiting) rows.push(action(this.signalText(s, 'waiting')));
        if (s.conflicts > 0 || s.hypotheses > 0) {
            rows.push(action([
                s.conflicts > 0 ? c.ttConflicts(s.conflicts) : '',
                s.hypotheses > 0 ? c.ttHypotheses(s.hypotheses) : '',
            ].filter(Boolean).join(' · ')));
        }
        if (s.question) rows.push(action(this.signalText(s, 'question')));
        // The agent: a still arc as its mark (it turns on the card only).
        const agent = (text: string): string =>
            `<div class="tt-line tt-agent"><span class="agent-mark" aria-hidden="true"></span>${this.escapeHtml(text)}</div>`;
        if (s.agent) rows.push(agent(this.signalText(s, 'agent')));
        else if (s.queued) rows.push(agent(this.signalText(s, 'queued')));
        // The other trees (shown with the ⇄ pill only): one by its name, more by their number.
        if (crossTrees.length > 0) {
            const text = crossTrees.length === 1 ? c.ttCross(crossTrees[0].treeName) : c.ttCrossN(crossTrees.length);
            rows.push(`<div class="tt-line tt-cross"><span class="tt-cross-glyph" aria-hidden="true">⇄</span>${this.escapeHtml(text)}</div>`);
        }
        return rows.join('');
    }

    /**
     * The card's accessible name in the card map's order (spec 066 P4 §5):
     * the name, the years, the mark in words; then the story, what waits, the
     * other trees and the lock, each after a semicolon (the mark's facts
     * are a list of their own).
     */
    private cardAriaLabel(person: Person, s: CardSignalInfo, extra: { years?: string; crossTrees?: number; locked?: boolean; alerts?: string } = {}): string {
        const c = strings.card;
        // View mode (spec 153 §2): the marks it does not draw are not read either.
        const browse = DataManager.isBrowse();
        const head = [shownNameFull(person)];
        if (extra.years) head.push(extra.years);
        if (s.showStatus && s.status) head.push(cardStatusAria(s.status));
        // ", highlights: Soldiers, To verify" (spec 189 §6)
        if (extra.alerts) head[head.length - 1] += strings.lists.alert.cardAria(extra.alerts);
        const tail: string[] = [];
        if (s.showStory && s.story) tail.push(storySignalText(s.story, c.story));
        if (browse) {
            if (extra.crossTrees) tail.push(c.ariaCross(extra.crossTrees));
            return [head.join(', '), ...tail].join('; ');
        }
        if (s.action === 'waiting') tail.push(c.ariaWaiting);
        else if (s.action === 'conflict') tail.push(c.ariaConflict);
        else if (s.action === 'question') tail.push(c.ariaQuestion);
        if (s.showAgent) tail.push(c.ariaAgent);
        if (extra.crossTrees) tail.push(c.ariaCross(extra.crossTrees));
        if (extra.locked) tail.push(strings.lock.lockedTooltip.toLocaleLowerCase());
        return [head.join(', '), ...tail].join('; ');
    }

    /**
     * The highlighted people of a collapsed part (spec 189 §9): from the
     * seeds down through their children (or up through their parents), the
     * people not drawn; the count beside the branch tab (one list: its
     * symbol, more: the general mark) and the line of names for its bubble.
     */
    private alertBranchHtml(seeds: PersonId[], up: boolean, marks: ReadonlyMap<PersonId, readonly AlertMark[]>): { pill: string; line: string } | null {
        const data = DataManager.getData();
        const seen = new Set<PersonId>();
        const queue = [...seeds];
        const hits: PersonId[] = [];
        // A far collapsed part is walked only so far: the count is of what is near.
        while (queue.length > 0 && seen.size < 4000) {
            const q = queue.shift()!;
            if (seen.has(q) || this.positions.has(q)) continue;
            seen.add(q);
            const p = data.persons[q];
            if (!p) continue;
            if (!p.isPlaceholder && marks.has(q)) hits.push(q);
            for (const n of up ? p.parentIds : p.childIds) if (!seen.has(n)) queue.push(n);
        }
        if (hits.length === 0) return null;
        const lists = new Set(hits.flatMap(h => (marks.get(h) ?? []).map(m => m.listId)));
        const first = marks.get(hits[0])![0];
        const a = strings.lists.alert;
        const names = hits.slice(0, 3).map(h => shownNameFull(data.persons[h], '?')).join(', ')
            + (hits.length > 3 ? ` ${a.more(hits.length - 3)}` : '');
        const pill = `<button type="button" class="ua-branch" data-mark="ua-branch" data-person-id="${this.escapeHtml(hits[0])}" aria-label="${this.escapeHtml(a.branch(hits.length))}">`
            + `${alertSymbolHtml(lists.size === 1 ? first.symbol : null)}<span>${hits.length}</span></button>`;
        return { pill, line: `<div class="badge-tooltip-body ua-branch-line">${this.escapeHtml(a.branchLine(names))}</div>` };
    }

    /** True when the person is currently rendered on the canvas. */
    isVisible(personId: PersonId): boolean {
        return this.positions.has(personId);
    }

    /**
     * Highlight a kinship path: cards on the path glow, the rest dim.
     * Cleared automatically on the next render or by clicking the canvas.
     */
    highlightPath(personIds: PersonId[]): void {
        const ids = new Set(personIds as string[]);
        // Kept for the cards still waiting for their batch (a render starts without it).
        this.pathIds = ids;
        this.pictureStale();
        document.querySelectorAll<HTMLElement>('.person-card').forEach(card => this.markPath(card));
        const clear = () => {
            this.pathIds = null;
            this.pictureStale();
            document.querySelectorAll('.person-card').forEach(card => {
                card.classList.remove('path-highlight', 'path-dimmed');
            });
            document.removeEventListener('click', clear, true);
        };
        setTimeout(() => document.addEventListener('click', clear, true), 0);
    }

    private markPath(card: HTMLElement): void {
        const onPath = card.dataset.id !== undefined && !!this.pathIds?.has(card.dataset.id);
        card.classList.toggle('path-highlight', onPath);
        card.classList.toggle('path-dimmed', !onPath);
    }

    /**
     * Map a generation offset relative to the focus person to a small-caps label.
     * 0 = focus generation; negative = ancestors (drawn above), positive = descendants.
     */
    private generationLabel(offset: number): string {
        const g = strings.generationLabels;
        switch (offset) {
            case -2: return g.grandparents;
            case -1: return g.parents;
            case 0: return g.focus;
            case 1: return g.children;
            case 2: return g.grandchildren;
            default: return g.generationN(offset);
        }
    }

    /**
     * Draw faint horizontal generation guide rules across the tree. The rules
     * stay in the transformed SVG layer (they pan and zoom with the cards). The
     * band LABELS are no longer drawn here — they live in a fixed HTML overlay
     * (see src/ui/gen-labels.ts) so they stick to the left edge while the tree
     * scrolls underneath. This method records each band's world geometry into
     * `generationBands` for that overlay to project.
     */
    private renderGenerationGuides(svg: SVGSVGElement): void {
        if (this.lineWindow && this.generationBands.length > 0) {
            this.moveGenerationGuides(svg, this.lineWindow);
            return;
        }
        this.generationBands = [];
        if (this.viewMode !== 'family' && this.viewMode !== 'descendants') return;
        if (!this.focusPersonId || this.positions.size === 0) return;
        const focusPos = this.positions.get(this.focusPersonId);
        if (!focusPos) return;
        // The layout's bands (each as tall as its tallest card, generations counted
        // from the focus); only those with a card drawn get a rule and a label.
        const bands = this.drawnBands(focusPos.y);
        let minX = Infinity, maxX = -Infinity;
        for (const pos of this.positions.values()) {
            if (pos.x < minX) minX = pos.x;
            if (pos.x + this.config.cardWidth > maxX) maxX = pos.x + this.config.cardWidth;
        }
        if (!isFinite(minX) || bands.length === 0) return;

        const pad = 48, win = this.lineWindow;
        const lineLeft = Math.max(minX - pad, win?.left ?? -Infinity);
        const lineRight = Math.max(lineLeft, Math.min(maxX + pad, win?.right ?? Infinity));
        const halfGap = this.config.verticalGap / 2;
        // Half the gap between a band and the next one; a gap of the dense
        // spacing grown for its bus lanes (LayoutResult.gapExtra) is taller.
        const halfGapBelow = (generation: number): number => {
            const extra = this.layoutGapExtra?.get(generation) ?? 0;
            return extra > 0 ? (this.config.verticalGap + extra) / 2 : halfGap;
        };

        for (const band of bands) {
            // Boundary rule just above the band.
            const boundaryY = band.top - halfGapBelow(band.generation - 1);
            const guideLine = this.drawLine(svg, lineLeft, boundaryY, lineRight, boundaryY, { className: 'gen-guide-line' });
            // Record the band for the sticky HTML label overlay.
            this.generationBands.push({
                label: this.generationLabel(band.generation),
                rowCenterY: band.top + band.height / 2,
                bandTopY: boundaryY,
                bandBottomY: band.top + band.height + halfGapBelow(band.generation),
                guideLine: guideLine ?? undefined,
                guideLeftX: lineLeft,
                guideRightX: lineRight,
            });
        }
    }

    /** The rules of the bands known already, over the part of a large tree drawn now (the labels hold the bands). */
    private moveGenerationGuides(svg: SVGSVGElement, win: ChildrenRect): void {
        const all = this.cardIndex().bounds();
        if (!all) return;
        const left = Math.max(all.left - 48, win.left), right = Math.max(left, Math.min(all.right + 48, win.right));
        for (const band of this.generationBands) {
            band.guideLine = this.drawLine(svg, left, band.bandTopY, right, band.bandTopY, { className: 'gen-guide-line' }) ?? undefined;
            band.guideLeftX = left;
            band.guideRightX = right;
        }
    }

    /**
     * The generation bands that have a card drawn, top to bottom: the
     * layout's (LayoutResult.bands); a result without them (a debug step
     * before the end) has one card height a band, counted from the focus row.
     */
    private drawnBands(focusY: number): LayoutBand[] {
        const tops = new Set<number>();
        for (const pos of this.positions.values()) tops.add(Math.round(pos.y));
        if (this.layoutBands.length > 0) return this.layoutBands.filter(b => tops.has(Math.round(b.top)));
        const step = this.config.cardHeight + this.config.verticalGap;
        if (step <= 0) return [];
        return [...tops].sort((a, b) => a - b).map(top => ({
            generation: Math.round((top - focusY) / step), top, height: this.config.cardHeight,
        }));
    }

    private renderLines(svg: SVGSVGElement): void {
        // In debug mode with step < 7, don't render lines (only boxes)
        const skipLines = this.debugOptions?.enabled && this.debugOptions.step < 7;
        this.virtualSegments = new Map();
        this.viewLabelSpots = new Map();
        const win = this.lineWindow;

        if (!skipLines) {
            // Generation guides sit behind everything (appended first).
            this.renderGenerationGuides(svg);

            // PHASE 1: Draw spouse lines from layout engine
            // Collect all card X ranges at each Y for gap detection
            const cardGap = 4; // px gap before/after intermediate cards
            for (const spouseLine of this.spouseLines) {
                if (win && !spouseLine.view && (spouseLine.xMax < win.left || spouseLine.xMin > win.right || spouseLine.y < win.top || spouseLine.y > win.bottom)) continue;
                const partnership = spouseLine.partnershipId
                    ? DataManager.getPartnership(spouseLine.partnershipId)
                    : null;
                const lineStyle: LineStyle = partnership
                    ? this.getLineStyleForStatus(partnership.status)
                    : {};
                if (spouseLine.view) {
                    lineStyle.view = spouseLine.view;
                    lineStyle.viewLink = this.viewLinkOf(spouseLine.person1Id, spouseLine.person2Id);
                    // A partner shown "linked in the view only": the label under the couple (the line between
                    // the cards is too short for it, and on it the label would cover both cards).
                    const link = lineStyle.viewLink;
                    if (spouseLine.view === 'virtual' && link?.kind === 'partners' && !this.viewLabelSpots.has(link)) {
                        const bottom = Math.max(...[spouseLine.person1Id, spouseLine.person2Id].map(pid =>
                            (this.positions.get(pid)?.y ?? spouseLine.y) + this.cardHeightOf(pid)));
                        this.viewLabelSpots.set(link, { x: (spouseLine.xMin + spouseLine.xMax) / 2, y: bottom + VIEW_LABEL_BELOW });
                    }
                }

                // Find intermediate cards that this line passes through
                const gaps: { left: number; right: number }[] = [];
                // Card overlaps line's X range and is at same Y (within 2px of the card)
                for (const personId of this.cardIndex().within(spouseLine.xMin, spouseLine.xMax, spouseLine.y - 2, spouseLine.y + 2)) {
                    if (personId === spouseLine.person1Id || personId === spouseLine.person2Id) continue;
                    const cardLeft = this.positions.get(personId)!.x;
                    gaps.push({ left: cardLeft - cardGap, right: cardLeft + this.config.cardWidth + cardGap });
                }

                if (gaps.length === 0) {
                    this.drawTreeLine(svg, spouseLine.xMin, spouseLine.y, spouseLine.xMax, spouseLine.y, lineStyle);
                } else {
                    // Sort gaps by left edge and draw segments between them
                    gaps.sort((a, b) => a.left - b.left);
                    let currentX = spouseLine.xMin;
                    for (const gap of gaps) {
                        if (gap.left > currentX) {
                            this.drawTreeLine(svg, currentX, spouseLine.y, gap.left, spouseLine.y, lineStyle);
                        }
                        currentX = Math.max(currentX, gap.right);
                    }
                    if (currentX < spouseLine.xMax) {
                        this.drawTreeLine(svg, currentX, spouseLine.y, spouseLine.xMax, spouseLine.y, lineStyle);
                    }
                }

            }

            // PHASE 2: Render cluster connections (simple lines, no jump detection)
            // Note: Single-parent children are handled by the layout engine via buildDescendantBlocksFallback
            this.renderClusterConnections(svg);

            // PHASE 3: the lines that exist only in the view, hollow, over the rest.
            this.renderVirtualLines(svg);
        }

        // Render debug overlay if enabled (after clearing lines)
        this.renderDebugOverlay(svg);

        // Render pipeline debug overlay if debug mode active
        this.renderPipelineDebugOverlay(svg);
    }

    /**
     * Render connections using bus routing (T-shape layout)
     * Uses pre-calculated connections from layout engine
     *
     * Structure: stem (vertical) → connector (horizontal, at connectorY) →
     *            junction (vertical, connectorY to branchY) → bus (at branchY) → drops
     */
    private renderClusterConnections(svg: SVGSVGElement): void {
        const win = this.lineWindow;
        for (const conn of this.connections) {
            // Out of the part drawn (the stretches are cut in drawLine); a line of the view's own is drawn whole.
            if (win && !conn.view && Math.max(conn.branchRightX, conn.stemX, conn.connectorToX) < win.left
                && !conn.drops.some(d => d.view)) continue;
            if (win && !conn.view && Math.min(conn.branchLeftX, conn.stemX, conn.connectorToX) > win.right
                && !conn.drops.some(d => d.view)) continue;
            // When every child is adopted (step/foster), the whole path is
            // dashed, not just the drops; with a biological sibling the shared
            // part stays solid.
            const sharedDash = connectionDash(conn.drops.map(d => parentRelKind(DataManager.getPerson(d.personId) ?? undefined)));
            const shared: LineStyle = { dashArray: sharedDash, className: 'child-link' };
            // Links "linked in the view only": the stem and bus of a line that exists only in the view, or of a shown family.
            if (conn.view) {
                shared.view = conn.view;
                shared.viewLink = this.viewLinkOf(...conn.drops.map(d => d.personId));
            }

            // Vertical stem from parent down to connectorY (= stemBottomY)
            this.drawTreeLine(svg, conn.stemX, conn.stemTopY, conn.stemX, conn.connectorY, shared);

            // Horizontal connector from stem to bus junction point (if stem outside bus range)
            if (conn.connectorFromX !== conn.connectorToX) {
                this.drawTreeLine(svg, conn.connectorFromX, conn.connectorY, conn.connectorToX, conn.connectorY, shared);

                // Vertical junction from connectorY to branchY (if connector on different lane)
                if (Math.abs(conn.connectorY - conn.branchY) > 0.5) {
                    this.drawTreeLine(svg, conn.connectorToX, conn.connectorY, conn.connectorToX, conn.branchY, shared);
                }
            } else {
                // Stem is within bus range - extend stem to branchY if needed
                if (Math.abs(conn.connectorY - conn.branchY) > 0.5) {
                    this.drawTreeLine(svg, conn.stemX, conn.connectorY, conn.stemX, conn.branchY, shared);
                }
            }

            // Horizontal bus (branch) - only over children. A family's bus
            // (shown, or of the tree) that also reaches a link's child: the
            // stretch out to that child exists only in the view.
            const anchorDrops = conn.view !== 'virtual' ? conn.drops.filter(d => d.view === 'virtual') : [];
            if (anchorDrops.length > 0) {
                const junctionX = conn.connectorFromX !== conn.connectorToX ? conn.connectorToX : conn.stemX;
                const own = conn.drops.filter(d => d.view !== 'virtual').map(d => d.x);
                const bus = splitBus(conn.branchLeftX, conn.branchRightX, [junctionX, ...own], anchorDrops.map(d => d.x));
                if (bus.ghost) this.drawTreeLine(svg, bus.ghost[0], conn.branchY, bus.ghost[1], conn.branchY, shared);
                for (const [from, to] of bus.virtual) {
                    const anchor = anchorDrops.find(d => Math.abs(d.x - from) < 0.5 || Math.abs(d.x - to) < 0.5) ?? anchorDrops[0];
                    this.drawTreeLine(svg, from, conn.branchY, to, conn.branchY,
                        { className: 'child-link', view: 'virtual', viewLink: this.viewLinkOf(anchor.personId) });
                }
            } else {
                this.drawTreeLine(svg, conn.branchLeftX, conn.branchY, conn.branchRightX, conn.branchY, shared);
            }

            // Drops to each child - simple vertical lines from bus. The stroke
            // style reflects the parent→child relationship type (adoptive/step/
            // foster); geometry is unchanged.
            for (const drop of conn.drops) {
                // Parents no record documents: the drop is dashed (research edge "proof").
                const style: LineStyle = this.edgeViews.get(drop.personId)?.kind === 'proof'
                    ? { dashArray: '3,4', className: 'child-drop edge-proof-drop' }
                    : this.getParentRelDropStyle(drop.personId);
                if (drop.view) {
                    style.view = drop.view;
                    style.viewLink = this.viewLinkOf(drop.personId);
                }
                this.drawTreeLine(svg, drop.x, conn.branchY, drop.x, drop.bottomY, style);
            }
        }
    }

    /**
     * Toggle debug overlay for visual verification of anchor points and junctions
     */
    setDebugOverlay(enabled: boolean): void {
        this.debugOverlay = enabled;
        this.render();
    }

    /**
     * Render pipeline debug overlay with geometry visualization.
     */
    private renderPipelineDebugOverlay(svg: SVGSVGElement): void {
        if (!this.debugOptions?.enabled || !this.currentDebugSnapshot) {
            clearDebugOverlay(svg);
            debugPanel.hide();
            return;
        }

        const snapshot = this.currentDebugSnapshot;

        // Render SVG overlay if geometry is available
        if (snapshot.geometry) {
            renderDebugOverlay(svg, snapshot.geometry);
        }

        // Update debug panel
        debugPanel.update(snapshot, this.debugOptions, this.config);
    }

    /**
     * Render debug overlay showing anchor points on cards and junction points on connections
     */
    private renderDebugOverlay(svg: SVGSVGElement): void {
        if (!this.debugOverlay) return;

        const { cardWidth } = this.config;

        // Anchor points on cards
        for (const [personId, pos] of this.positions) {
            const cardHeight = this.cardHeightOf(personId);
            // topCenter (green) - where connections from parents arrive
            this.drawDebugDot(svg, pos.x + cardWidth / 2, pos.y, '#00FF00');
            // bottomCenter (blue) - where connections to children depart
            this.drawDebugDot(svg, pos.x + cardWidth / 2, pos.y + cardHeight, '#0000FF');
            // leftCenter/rightCenter (yellow) - for spouse lines
            this.drawDebugDot(svg, pos.x, pos.y + cardHeight / 2, '#FFFF00');
            this.drawDebugDot(svg, pos.x + cardWidth, pos.y + cardHeight / 2, '#FFFF00');
        }

        // Spouse line centers (magenta) - where stems should start for couples
        for (const sl of this.spouseLines) {
            const centerX = (sl.xMin + sl.xMax) / 2;
            this.drawDebugDot(svg, centerX, sl.y, '#FF00FF', 5);
        }

        // Junction points on connections (red)
        for (const conn of this.connections) {
            // Stem-to-branch junction
            this.drawDebugDot(svg, conn.stemX, conn.branchY, '#FF0000', 4);
            // Branch-to-drop junctions
            for (const drop of conn.drops) {
                this.drawDebugDot(svg, drop.x, conn.branchY, '#FF0000', 4);
            }
        }
    }

    private drawDebugDot(svg: SVGSVGElement, x: number, y: number, color: string, radius: number = 3): void {
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', String(canvasX(x)));
        circle.setAttribute('cy', String(y));
        circle.setAttribute('r', String(radius));
        circle.setAttribute('fill', color);
        circle.setAttribute('stroke', '#000');
        circle.setAttribute('stroke-width', '0.5');
        circle.setAttribute('opacity', '0.8');
        svg.appendChild(circle);
    }

    private getLineStyleForStatus(status: import('./types.js').PartnershipStatus): LineStyle {
        switch (status) {
            case 'divorced':
                return { dashArray: '8,4', color: '#999' };
            case 'separated':
                return { dashArray: '4,4', color: '#999' };
            case 'partners':
                return { dashArray: '2,2' };
            case 'married':
            default:
                return {};
        }
    }

    /**
     * A line of the tree: drawn now, or — when it exists only in the view
     * (a link "linked in the view only") — kept for renderVirtualLines,
     * which draws such lines hollow once they are all known.
     */
    private drawTreeLine(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, style?: LineStyle): void {
        if (style?.view !== 'virtual') {
            this.drawLine(svg, x1, y1, x2, y2, style);
            return;
        }
        const key = style.viewLink ?? null;
        const list = this.virtualSegments.get(key);
        if (list) list.push({ x1, y1, x2, y2 });
        else this.virtualSegments.set(key, [{ x1, y1, x2, y2 }]);
    }

    /**
     * The lines that exist only in the view: hollow — each link's segments
     * chained into polylines, every wide stroke first, then every narrow one
     * in the canvas colour over them (so no wide stroke covers another
     * line's hollow). No dash, whatever the relation's own line has.
     */
    private renderVirtualLines(svg: SVGSVGElement): void {
        const outer: SVGPathElement[] = [];
        const inner: SVGPathElement[] = [];
        for (const [link, segments] of this.virtualSegments) {
            for (const points of chainSegments(segments)) {
                for (const [part, list] of [['outer', outer], ['inner', inner]] as const) {
                    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                    path.setAttribute('d', polylinePath(points.map(p => ({ x: canvasX(p.x), y: p.y }))));
                    path.setAttribute('class', `view-virtual view-virtual-${part}`);
                    path.dataset.view = 'virtual';
                    path.dataset.viewPart = part;
                    if (link) {
                        path.dataset.viewHypo = link.hypo;
                        path.dataset.viewVariant = link.variant;
                    }
                    list.push(path);
                }
            }
        }
        for (const path of [...outer, ...inner]) svg.appendChild(path);
    }

    /**
     * "unproven · H0022 B" on each link's line: a button that opens the
     * anchor's "What research knows" at the hypothesis (the dialog takes the
     * hypothesis and version: showPersonResearchDialog `hypo`). Not drawn
     * far out (CSS: .zoom-far), where the hatch and the hollow line still say it.
     */
    private renderViewLinkLabels(canvas: HTMLElement): void {
        canvas.querySelectorAll('.view-link-label').forEach(el => el.remove());
        const v = strings.viewLinks;
        const links = new Set<ViewLink>([...this.viewLabelSpots.keys()]);
        for (const link of this.virtualSegments.keys()) if (link) links.add(link);
        for (const link of links) {
            const label = document.createElement('button');
            label.type = 'button';
            label.className = 'view-link-label';
            label.setAttribute('role', 'button');
            label.textContent = v.lineLabel(link.hypo, link.variant);
            label.setAttribute('aria-label', v.lineAria(link.hypo, link.variant));
            label.dataset.viewHypo = link.hypo;
            label.dataset.viewVariant = link.variant;
            label.dataset.viewAnchor = link.anchorId;
            canvas.appendChild(label);
            // A partner's label was placed with the couple's line; a child's sits on a horizontal stretch
            // of its line as long as the label (with some line showing at both ends), else on the vertical.
            const spot = this.viewLabelSpots.get(link)
                ?? labelSpot(this.virtualSegments.get(link) ?? [], label.offsetWidth + VIEW_LABEL_LINE_ENDS);
            if (!spot) {
                label.remove();
                continue;
            }
            label.style.left = `${canvasX(spot.x)}px`;
            label.style.top = `${spot.y}px`;
            label.onclick = (e) => {
                e.stopPropagation();
                getUI().showPersonResearchDialog(viewLinkHolder(DataManager.getData(), link), { hypo: { id: link.hypo, variant: link.variant } });
            };
        }
    }

    private drawLine(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, style?: LineStyle): SVGLineElement | null {
        if (this.lineWindow) {
            const w = this.lineWindow;
            if (Math.max(x1, x2) < w.left || Math.min(x1, x2) > w.right || Math.max(y1, y2) < w.top || Math.min(y1, y2) > w.bottom) return null;
            // The lines run across or down: what is out of the part drawn is cut off.
            if (y1 === y2) [x1, x2] = cutLine(x1, x2, w.left, w.right);
            else if (x1 === x2) [y1, y2] = cutLine(y1, y2, w.top, w.bottom);
        }
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', String(canvasX(x1)));
        line.setAttribute('y1', String(y1));
        line.setAttribute('x2', String(canvasX(x2)));
        line.setAttribute('y2', String(y2));
        if (style?.dashArray) {
            line.setAttribute('stroke-dasharray', style.dashArray);
        }
        if (style?.color) {
            line.setAttribute('stroke', style.color);
        }
        // A line of the view layer: `view-virtual` (only in the view) or `view-ghost` (inside a shown family), with its link.
        const className = [style?.className, style?.view ? `view-${style.view}` : ''].filter(Boolean).join(' ');
        if (className) {
            line.setAttribute('class', className);
        }
        if (style?.view) {
            line.dataset.view = style.view;
            if (style.viewLink) {
                line.dataset.viewHypo = style.viewLink.hypo;
                line.dataset.viewVariant = style.viewLink.variant;
            }
        }
        if (style?.title) {
            const t = document.createElementNS('http://www.w3.org/2000/svg', 'title');
            t.textContent = style.title;
            line.appendChild(t);
        }
        svg.appendChild(line);
        return line;
    }

    /**
     * Line style for the vertical drop to a child, based on the child's
     * parent→child relationship type. Adoptive = dashed, step/foster = dotted;
     * colour unchanged. Only the drop's stroke changes — never its geometry.
     */
    private getParentRelDropStyle(childId: PersonId): LineStyle {
        const kind = parentRelKind(DataManager.getPerson(childId) ?? undefined);
        if (!kind) return { className: 'child-drop' };
        const title = kind === 'adoptive' ? strings.parentRelType.adoptive
            : kind === 'foster' ? strings.parentRelType.foster : strings.parentRelType.step;
        return { dashArray: parentRelDash(kind), className: 'child-drop', title };
    }

    private updateSVGSize(svg: SVGSVGElement): void {
        // Of a large tree the lines follow the view: they are drawn out of the element's own box (overflow: visible).
        if (this.lineWindow) {
            svg.setAttribute('width', '500');
            svg.setAttribute('height', '500');
            return;
        }
        let maxX = 500;
        let maxY = 500;

        for (const [id, pos] of this.positions) {
            maxX = Math.max(maxX, pos.x + this.config.cardWidth + 100);
            maxY = Math.max(maxY, pos.y + this.cardHeightOf(id) + 100);
        }

        svg.setAttribute('width', String(canvasOrigin() ? 500 : maxX));
        svg.setAttribute('height', String(maxY));
    }

    /**
     * The canvas counts from another place now (src/canvas-origin.ts): what is
     * on it goes where it belongs, the screen looks the same.
     */
    private originMoved(): void {
        const canvas = document.getElementById('tree-canvas');
        const svg = document.getElementById('tree-lines') as SVGSVGElement | null;
        if (!canvas || !svg || STANDALONE_VIEWS.includes(this.viewMode)) return;
        this.finishChildrenTransition();
        canvas.querySelector(':scope > .hit-ground')?.remove();
        for (const card of canvas.querySelectorAll<HTMLElement>(':scope > .person-card[data-id]')) {
            const pos = this.positions.get(card.dataset.id as PersonId);
            if (pos) card.style.left = `${canvasX(pos.x)}px`;
        }
        this.lineWindow = null;
        this.picture?.place();
        this.redrawLines(canvas, svg);
        this.renderViewLinkIslands(canvas);
        getUI().positionGenLabels?.();
    }

    /** The lines and what stands on them, without the cards. */
    private redrawLines(canvas: HTMLElement, svg: SVGSVGElement): void {
        // Of a large tree those of the view and some way around it.
        if (!this.pageCards) this.lineWindow = null;
        else if (!this.lineWindowHolds()) {
            const v = this.worldView(0), w = (v.right - v.left) * LINES_AROUND, h = (v.bottom - v.top) * LINES_AROUND;
            this.lineWindow = { left: v.left - w, right: v.right + w, top: v.top - h, bottom: v.bottom + h };
        }
        svg.innerHTML = '';
        this.renderLines(svg);
        this.renderEdgeLinks(svg, canvas);
        this.renderViewLinkLabels(canvas);
        this.updateSVGSize(svg);
    }

    /** What the screen shows of the tree, `margin` px around it too. */
    private worldView(margin: number, t: ViewTransform = ZoomPan.getTransform()): ChildrenRect {
        const box = ZoomPan.getViewportSize();
        return {
            left: (-margin - t.tx) / t.scale, right: (box.width + margin - t.tx) / t.scale,
            top: (-margin - t.ty) / t.scale, bottom: (box.height + margin - t.ty) / t.scale,
        };
    }

    /** The lines on the page cover the view, and not a far larger part of the tree (the view zoomed in). */
    private lineWindowHolds(): boolean {
        const w = this.lineWindow;
        if (!w) return false;
        const v = this.worldView(0);
        return v.left >= w.left && v.right <= w.right && v.top >= w.top && v.bottom <= w.bottom
            && w.right - w.left <= (v.right - v.left) * 6;
    }

    /** The view of a large tree moved: once it leaves the part whose lines are drawn, the lines of its surroundings come. */
    private linesFollowView(): void {
        if (!this.pageCards || this.lineWindowHolds()) return;
        const canvas = document.getElementById('tree-canvas');
        const svg = document.getElementById('tree-lines') as SVGSVGElement | null;
        if (!canvas || !svg) return;
        this.redrawLines(canvas, svg);
        getUI().positionGenLabels?.();
    }

    /** The cards' places for whoever needs them without the page (a large tree). */
    private layoutPlaces(): CardPlaces {
        return {
            box: id => {
                const pos = this.positions.get(id as PersonId);
                return pos ? { left: pos.x, top: pos.y, width: this.config.cardWidth, height: this.cardHeightOf(id as PersonId) } : null;
            },
            bounds: () => this.cardIndex().bounds(),
            topRowLeft: within => this.cardIndex().topRowLeft(within),
            within: (left, right, top, bottom) => this.cardIndex().within(left, right, top, bottom),
        };
    }

    private formatDateFull(dateStr: string): string {
        // Shared formatter: qualifiers ('about 1880') and ranges read as text.
        return formatFlexDate(dateStr);
    }

    /**
     * A gift's app read from its file (1220): the person it opens on with every ancestor of the gift, in the
     * Family view and in the Fan view (all its rings); nothing stored, the next opening starts so again.
     */
    openGiftDepths(): void {
        const personId = this.focusPersonId && DataManager.getPerson(this.focusPersonId) ? this.focusPersonId : this.findDefaultFocusPerson();
        if (!personId) return;
        this.focusPersonId = personId;
        const up = this.maxGenerations(personId).up;
        this.focusDepthUp = up;
        this.fanGenerations = 'all';
    }

    // ==================== TIMELINE VIEW ====================

    /** Render the timeline (life-bars on a year axis) into its own container. */
    /** Fan chart: how many rings are drawn ("All": as many as the person in the centre has); setter re-renders + persists. */
    getFanGenerations(): number {
        return this.fanGenerations === 'all' ? Math.max(FAN_MIN_GENERATIONS, this.fanKnownGenerations()) : this.fanGenerations;
    }

    /** The choice is "All": the rings follow the person in the centre. */
    isFanAllGenerations(): boolean {
        return this.fanGenerations === 'all';
    }

    /** The ring of the furthest known ancestor of the person in the centre (the last number offered). */
    private fanKnownGenerations(): number {
        return this.focusPersonId ? fanKnownGenerations(DataManager.getData(), this.focusPersonId) : 0;
    }

    setFanGenerations(gens: number | 'all'): void {
        const v = gens === 'all' ? gens : Math.max(FAN_MIN_GENERATIONS, Math.min(FAN_MAX_GENERATIONS, Math.floor(gens)));
        if ((v !== 'all' && !Number.isFinite(v)) || v === this.fanGenerations) return;
        this.fanGenerations = v;
        // A gift read from its file keeps its rings until it is closed (1220): the reader's own setting stays.
        if (!DataManager.isGiftFile()) writeFanSetting(FAN_STORAGE_KEYS.generations, String(v));
        if (this.viewMode === 'fan') this.render();
    }

    /** Fan chart: descendant depth of the two-way shape (1–5). */
    getFanDescGenerations(): number {
        return this.fanDescGenerations;
    }

    setFanDescGenerations(gens: number): void {
        const v = Math.max(FAN_MIN_DESC_GENERATIONS, Math.min(FAN_MAX_DESC_GENERATIONS, Math.floor(gens)));
        if (!Number.isFinite(v) || v === this.fanDescGenerations) return;
        this.fanDescGenerations = v;
        writeFanSetting(FAN_STORAGE_KEYS.descGenerations, String(v));
        if (this.viewMode === 'fan' && this.fanShape === 'two') this.render();
    }

    /** Fan chart shape: 'half', 'full' or 'two'. */
    getFanShape(): FanShape {
        return this.fanShape;
    }

    setFanShape(shape: FanShape): void {
        if (!FAN_SHAPES.includes(shape) || shape === this.fanShape) return;
        this.fanShape = shape;
        writeFanSetting(FAN_STORAGE_KEYS.shape, shape);
        if (this.viewMode === 'fan') this.render();
    }

    /** Fan chart colour mode: 'gender', 'line' or 'rod'. */
    getFanColorMode(): FanColorMode {
        return this.fanColorMode;
    }

    setFanColorMode(mode: FanColorMode): void {
        if (!FAN_COLOR_MODES.includes(mode) || mode === this.fanColorMode) return;
        this.fanColorMode = mode;
        writeFanSetting(FAN_STORAGE_KEYS.color, mode);
        // Colours do not move a sector: the fan is drawn again with the zoom kept.
        if (this.viewMode === 'fan') this.fanView?.redraw();
    }

    // ---- the fan's look (spec 118 §10): no edit of the tree, so it works read-only, while following and in a saved page

    /** The current look of the fan (the screen). */
    getFanLook(): FanLook {
        return this.fanLookState.look();
    }

    /** The current look changed (the panel): kept in the session (a satellite window: in its memory), the fan drawn again with its zoom. */
    setFanLook(partial: Partial<FanLook>): void {
        if (this.fanLookState.set(partial)) this.fanLookChanged();
    }

    /** The default look (Settings). */
    getFanLookDefault(): FanLook {
        return this.fanLookState.defaults();
    }

    /** The default changed (Settings): the current look follows only when it did not differ from the old default. */
    setFanLookDefault(look: Partial<FanLook>): void {
        if (this.fanLookState.setDefault(look)) this.fanLookChanged();
    }

    /** "Save as default" of the panel. */
    saveFanLookAsDefault(): void {
        if (this.fanLookState.saveAsDefault()) this.fanLookChanged();
    }

    /** "Reset to default" of the panel. */
    resetFanLookToDefault(): void {
        if (this.fanLookState.resetToDefault()) this.fanLookChanged();
    }

    /** The current look is not the default (the panel's mark). */
    fanLookDiffers(): boolean {
        return this.fanLookState.differs();
    }

    getFanStyle(): FanStyle { return this.fanLookState.look().style; }
    getFanRodScope(): FanRodScope { return this.fanLookState.look().rodScope; }
    getFanContent(): FanContent { return this.fanLookState.look().content; }
    getFanPortraits(): boolean { return this.fanLookState.look().portraits; }
    setFanStyle(style: FanStyle): void { this.setFanLook({ style }); }
    setFanRodScope(rodScope: FanRodScope): void { this.setFanLook({ rodScope }); }
    setFanContent(content: FanContent): void { this.setFanLook({ content }); }
    setFanPortraits(portraits: boolean): void { this.setFanLook({ portraits }); }

    /** The look does not move a sector: the fan is drawn again with the zoom kept (the panel's state with it). */
    private fanLookChanged(): void {
        if (this.viewMode === 'fan') this.fanView?.redraw();
        else this.fanView?.refreshLook();
    }

    /** The Fan view (toolbar, zoom, legend, print): created on its first draw. */
    private fanView: FanViewController | null = null;

    /** The Fan view's controller (tests and the B2 hooks reach the zoom and the model through it). */
    getFanView(): FanViewController | null {
        return this.fanView;
    }

    /** Render the fan chart into its container (fan view mode). */
    private renderFan(container: HTMLElement): void {
        if (!this.fanView) {
            this.fanView = new FanViewController({
                data: () => DataManager.getData(),
                focusId: () => this.focusPersonId,
                settings: () => ({
                    generations: this.getFanGenerations(), allGenerations: this.isFanAllGenerations(),
                    knownGenerations: this.fanKnownGenerations(), descGenerations: this.fanDescGenerations,
                    shape: this.fanShape, colorMode: this.fanColorMode,
                    ...this.fanLookState.look(),
                }),
                setGenerations: n => this.setFanGenerations(n),
                setDescGenerations: n => this.setFanDescGenerations(n),
                setShape: shape => this.setFanShape(shape),
                setColorMode: mode => this.setFanColorMode(mode),
                setStyle: style => this.setFanStyle(style),
                setRodScope: scope => this.setFanRodScope(scope),
                setContent: content => this.setFanContent(content),
                setPortraits: on => this.setFanPortraits(on),
                lookDiffers: () => this.fanLookDiffers(),
                saveLookAsDefault: () => {
                    this.saveFanLookAsDefault();
                    getUI().showToast(strings.fan.lookSavedToast, 3000);
                },
                resetLookToDefault: () => this.resetFanLookToDefault(),
                openSettings: () => getUI().showSettingsDialog('fan'),
                active: () => this.viewMode === 'fan',
                setFocus: id => this.setFocus(id),
                addParent: (childId, gender) => getUI().addRelation(childId, 'parent', gender),
                editable: () => !DataManager.isReadOnly() && !DataManager.isTreeLocked(),
                showKekule: () => SettingsManager.isFanKekuleEnabled(),
                esc: (t) => this.escapeHtml(t),
                relTypeLabel: (t) => strings.parentRelType[t],
                addParentLabel: () => strings.contextMenu.addParent,
                afterDraw: () => {
                    if (this.evidenceIds || this.evidenceLevelMap || this.fanRodPreview) this.applyEvidenceHighlight();
                    getUI().applyFanFollowMarks?.();
                    // The selection's pill counts the sectors drawn (K1.13 §1.1)
                    getUI().selectionDrawnChanged?.();
                },
                pinnedCenter: () => getUI().liveFollowPinned?.() ?? null,
                menuExtra: (id, isCentre) => getUI().fanFollowMenuItems?.(id, isCentre) ?? [],
                selectMenu: id => getUI().fanSelectionMenuItems?.(id) ?? [],
                unpinCenter: () => getUI().unpinFanCenter?.(),
                homeChanged: () => updateDefaultFocusButtons(),
                menuClosed: () => getUI().fanFollowMenuClosed?.(),
                selectedRod: () => getUI().selectedRod(),
                highlightedRod: () => (getUI().evidenceHighlightKind() === 'selection' ? getUI().selectedRod() : null),
                keepOnly: () => this.fanKeepOnly(),
                selectRod: id => getUI().selectRodFromFan(id),
                previewRod: group => this.setFanRodPreview(group),
                // View mode (spec 153 §2): the detail to read, never the edit form
                personDetail: id => (DataManager.isBrowse() ? getUI().showPersonReadDetail(id, null) : getUI().runPersonMenuAction(id, 'edit')),
                personPage: id => getUI().runPersonMenuAction(id, 'page'),
                menuSheet: (menu, onClose) => getUI().presentMenuSheet(menu.title, [
                    {
                        rows: menu.items.map(it => ({
                            label: it.label, run: it.run, id: `fan-menu-${it.id}`,
                            // "Select ›" (spec 166 N7): its rows on a second page of the sheet, as the tree's person sheet.
                            ...(it.submenu ? { page: { title: it.label, rows: it.submenu.map(r => ({ label: r.label, run: r.run, ...(r.meta ? { value: r.meta } : {}) })) } } : {}),
                        })),
                    },
                    { divider: true, rows: [{ label: strings.fan.menuCancel, run: () => { /* closes */ }, id: 'fan-menu-cancel' }] },
                ], { subtitle: menu.sub, overlayClass: 'fan-menu-sheet', onClose }),
                hideMenuSheet: () => getUI().hideBottomSheet(),
                remembersPrefs: () => !DataManager.isWindowCopy(),
                windowSelected: () => this.windowSelectedId,
                // The main window tells its satellites the family lines' colours it remembers (spec 114 §3).
                rodColorsChanged: memory => {
                    if (!DataManager.isWindowCopy()) window.dispatchEvent(new CustomEvent('strom:fan-rod-colors', { detail: memory }));
                },
            });
        }
        this.fanView.render(container);
    }

    /** The timeline's last markup (a redraw with nothing new leaves the DOM alone). */
    private timelineHtml = '';
    private timelineMeasureCtx: CanvasRenderingContext2D | null | undefined;

    private timelineEventCtx: CanvasRenderingContext2D | null | undefined;

    /** An event label's width in the timeline's font (10.5 px, spec 128 §7), for laying the labels of a row. */
    private timelineEventMeasure(container: HTMLElement): ((text: string) => number) | undefined {
        if (this.timelineEventCtx === undefined) this.timelineEventCtx = document.createElement('canvas').getContext('2d');
        const ctx = this.timelineEventCtx;
        if (!ctx) return undefined;
        ctx.font = `400 10.5px ${getComputedStyle(container).fontFamily || 'sans-serif'}`;
        return (text) => Math.ceil(ctx.measureText(text).width) + 1;
    }

    private timelineNameCtx: CanvasRenderingContext2D | null | undefined;
    private timelineNameFont = '';
    /**
     * A name label's width in the timeline's own font (DEV osa-jmena §1): any size and weight; a
     * pixel more than measured. Without a canvas an estimate (graphemes × px × 0.58).
     */
    private timelineNameMeasure(container: HTMLElement): TimelineNameMeasure {
        if (this.timelineNameCtx === undefined) this.timelineNameCtx = document.createElement('canvas').getContext('2d');
        const ctx = this.timelineNameCtx;
        const family = getComputedStyle(container).fontFamily || 'sans-serif';
        if (!ctx) return (text, px) => Math.ceil(Array.from(text).length * px * 0.58);
        return (text, px, weight) => {
            const f = `${weight} ${px}px ${family}`;
            if (f !== this.timelineNameFont) { ctx.font = f; this.timelineNameFont = f; }
            return Math.ceil(ctx.measureText(text).width) + 1;
        };
    }

    private timelineFontsWait: Promise<void> | null = null;
    /** Waited for the faces once: whatever came (a face may fail), the column is planned with what there is. */
    private timelineFontsSettled = false;

    /**
     * Null when the name column's faces (semibold names, regular years) are loaded;
     * otherwise one promise that settles once they are (a face that fails settles it too).
     */
    private timelineFontsPending(container: HTMLElement): Promise<void> | null {
        const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
        if (this.timelineFontsSettled || !fonts?.check || !fonts.load) return null;
        const family = getComputedStyle(container).fontFamily || 'sans-serif';
        const faces = [`600 12px ${family}`, `400 11px ${family}`];
        try {
            if (faces.every(f => fonts.check(f))) return null;
        } catch {
            return null;
        }
        if (!this.timelineFontsWait) {
            this.timelineFontsWait = Promise.all(faces.map(f => fonts.load(f).catch(() => [])))
                .then(() => undefined)
                .finally(() => { this.timelineFontsWait = null; this.timelineFontsSettled = true; });
        }
        return this.timelineFontsWait;
    }

    /** A shared mark's label width in the timeline's own font (semibold 11.5 px), for placing it beside other marks. */
    private timelineLabelMeasure(container: HTMLElement): ((text: string) => number) | undefined {
        if (this.timelineMeasureCtx === undefined) this.timelineMeasureCtx = document.createElement('canvas').getContext('2d');
        const ctx = this.timelineMeasureCtx;
        if (!ctx) return undefined;
        ctx.font = `600 11.5px ${getComputedStyle(container).fontFamily || 'sans-serif'}`;
        // A pixel more than measured: the label's halo and a rounding of the drawn text.
        return (text) => Math.ceil(ctx.measureText(text).width) + 1;
    }

    /**
     * The Timeline's lineage signs (spec 112 §3): the marker chosen in the
     * settings and each person's lines relative to the focused person, as the
     * cards would carry them; null while the markers are off.
     */
    private timelineBranchSigns(): TimelineBranchSigns | null {
        const marker = SettingsManager.getBranchMarker();
        if (marker === 'none' || !this.focusPersonId) return null;
        const data = this.viewLayer?.data ?? DataManager.getData();
        if (!data.persons[this.focusPersonId]) return null;
        const { map, numbered } = classifyBranches(data, this.focusPersonId);
        return { marker, numbered, lines: map as ReadonlyMap<string, BranchSet> };
    }

    private renderTimeline(container: HTMLElement): void {
        // The view's bar (scope, spec 098 §11a) stays; the chart is drawn into the body under it.
        const body = getUI().timelineChrome(container);
        // Delegate bar clicks once (safe against odd person ids in JSON imports).
        if (!container.dataset.wired) {
            container.dataset.wired = '1';
            // A cluster of the history row (spec 121 §2): a popover at it, a sheet on a phone.
            const histCluster = (e: Event): boolean => {
                const c = (e.target as Element).closest('.tl-hist[data-hist-ids]');
                if (!c) return false;
                const ids = (c.getAttribute('data-hist-ids') ?? '').split(' ').filter(Boolean).map(decodeURIComponent);
                getUI().openTimelineHistoryRow(ids, this.focusPersonId, c);
                return true;
            };
            // Zoom and pan (spec 128 §7, §11): the wheel, a drag, two fingers, a double tap.
            getUI().wireTimelineZoom(container);
            container.addEventListener('click', (e) => {
                // The view's bar and the choice of a selection under it handle their own clicks.
                if ((e.target as Element).closest('#timeline-toolbar, .scope-pick')) return;
                // The click that ends a drag of the years is no click on the axis.
                if (getUI().timelineClickSwallowed()) return;
                // The line of time (spec 128 §8): a pinned year's ×, a pinned year off the years shown.
                const pinTag = (e.target as Element).closest<SVGGElement>('.tl-pin-tag[data-pin]');
                if (pinTag) { this.unpinTimelineYear(Number(pinTag.dataset.pin)); return; }
                const pinOff = (e.target as Element).closest<SVGGElement>('.tl-pin-off[data-pin-off]');
                if (pinOff) { this.showTimelineYear(Number(pinOff.dataset.pinOff)); return; }
                if (histCluster(e)) return;
                // The row's label opens its options (spec 121 §5); "Clear filter" of an empty filter (§10).
                const histBtn = (e.target as Element).closest<HTMLElement>('.tl-hist-btn');
                if (histBtn) { getUI().toggleTimelineHistoryOptions(histBtn); return; }
                if ((e.target as Element).closest('.tl-hist-clear')) { getUI().clearTimelineHistoryFilter(); return; }
                if ((e.target as Element).closest('.tl-hist-row')) return;
                // A local symbol on a life line (spec 121 §7): that person's card on the event's row, a sheet on touch.
                const loc = (e.target as Element).closest('.tl-loc[data-hist-ids]');
                const locRow = loc?.closest<SVGGElement>('[data-person-id]');
                if (loc && locRow?.dataset.personId) {
                    const ids = (loc.getAttribute('data-hist-ids') ?? '').split(' ').filter(Boolean).map(decodeURIComponent);
                    getUI().openTimelineHistory(locRow.dataset.personId, ids);
                    return;
                }
                // The open row's chart (spec 128 §1): its links do not leave the page; "N children ›" opens more.
                const target = e.target as Element;
                if (target.closest('.tl-chart')) {
                    if (target.closest('.tl-kids-more')) { e.preventDefault(); getUI().timelineKidsMore(); return; }
                    if (target.closest('a')) e.preventDefault();
                    return;
                }
                // The line, the name or a dot opens the person's detail on the axis (spec 128 §1); the focus,
                // the selection and the span stay. The rest of the row, after the line's end, is no click.
                const g = target.closest<SVGGElement>('.timeline-bar[data-person-id]');
                const id = g?.dataset.personId as PersonId | undefined;
                const dot = target.closest<SVGElement>('.tl-dot[data-ev]');
                const onLine = !!dot || !!target.closest('.tl-bar-hit, .tl-bar-rect, .tl-name, .tl-arrow');
                if (id && onLine) lastLineClick = { id, t: performance.now() };
                if (id && dot) {
                    // A dot: the detail at its event, and its year pinned (spec 128 §8).
                    this.openTimelineDetail(id, { ev: { year: Number(dot.dataset.ev), type: dot.dataset.evType } });
                    this.pinTimelineYear(Number(dot.dataset.ev));
                } else if (id && onLine) {
                    this.openTimelineDetail(id);
                } else {
                    // The ruler, or the empty plot past a line's end (a mouse; a finger only on the ruler): the year pinned.
                    const p = this.getTimelinePlot();
                    const year = this.timelineYearAt(e.clientX);
                    if (!p || year === null || e.clientY < p.svgTop) return;
                    const onRuler = e.clientY < p.svgTop + TIMELINE_RULER_H;
                    const touch = (e as PointerEvent).pointerType === 'touch' || (e as PointerEvent).pointerType === 'pen';
                    if (onRuler || !touch) this.pinTimelineYear(year);
                    // A tap beside the lines with the phone's sheet open closes it (spec 128 §11).
                    else if (this.timelineDetail && getUI().timelineSheetOpen()) this.closeTimelineDetail();
                }
            });
            // A double click on a line: zoom to that life (spec 128 §7).
            // The first click opened the detail and drew the rows anew: the second may land on the new drawing
            // (the open row's chart), so the line of the first click counts.
            let lastLineClick: { id: PersonId; t: number } | null = null;
            container.addEventListener('dblclick', (e) => {
                const target = e.target as Element;
                const id = target.closest<SVGGElement>('.timeline-bar[data-person-id]')?.dataset.personId as PersonId | undefined;
                if (id && target.closest('.tl-bar-hit, .tl-bar-rect, .tl-dot, .tl-name')) this.zoomTimelineToLife(id);
                else if (lastLineClick && performance.now() - lastLineClick.t < 800) this.zoomTimelineToLife(lastLineClick.id);
                lastLineClick = null;
            });
            container.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                if (!(e.target as Element).matches?.('.tl-hist')) return;
                e.preventDefault();
                histCluster(e);
            });
            // The history row follows what the card's layer shows (a read, a hiding, the chip, Settings).
            const redraw = (): void => {
                if (this.viewMode === 'timeline' && container.isConnected) this.renderTimeline(container);
            };
            window.addEventListener(HISTORY_CHANGED_EVENT, redraw);
            // The row's options changed (spec 121 §5): drawn from what was computed, nothing read anew.
            window.addEventListener(TIMELINE_HISTORY_OPTIONS_EVENT, redraw);
            // A long timeline draws the rows in view: scrolled, the rows coming into view are drawn.
            // The pinned row under the bar follows (spec 128 §6); the hover card goes (§5).
            let scrollFrame = 0;
            container.addEventListener('scroll', () => {
                getUI().hideTimelineHover();
                if (scrollFrame) return;
                scrollFrame = requestAnimationFrame(() => {
                    scrollFrame = 0;
                    if (this.viewMode !== 'timeline') return;
                    if (this.timelineDraw?.windowed && this.timelineWindowStale()) this.drawTimelineRows();
                    this.syncTimelineSticky();
                });
            }, { passive: true });
            // The rows by the keyboard (spec 128 §10): ↑ / ↓ the row before / after, Enter / Space its detail.
            container.addEventListener('focusin', (e) => {
                const g = (e.target as Element).closest?.<SVGGElement>('.timeline-bar:not(.is-pinned)[data-person-id]');
                if (g?.dataset.personId) this.noteTimelineKbdRow(g.dataset.personId as PersonId);
            });
            container.addEventListener('keydown', (e) => {
                if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
                const g = (e.target as Element).closest?.<SVGGElement>('.timeline-bar:not(.is-pinned)[data-person-id]');
                const id = g?.dataset.personId as PersonId | undefined;
                if (!g || !id || e.target !== g) return;
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.openTimelineDetail(id);
                    getUI().focusTimelineDetailName();
                    return;
                }
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const delta = e.key === 'ArrowDown' ? 1 : -1;
                if (this.timelineDetail && !this.timelineDetail.big) {
                    // With a detail open the arrows switch it; the keyboard goes with the row.
                    this.stepTimelineDetail(delta);
                    const now = this.timelineDetail?.personId;
                    if (now) this.timelineDraw?.container.querySelector<SVGGElement>(`.timeline-bar:not(.is-pinned)[data-person-id="${CSS.escape(now)}"]`)?.focus({ preventScroll: true });
                    return;
                }
                this.focusTimelineRowStep(id, delta);
            });
            // Paper gets every row (index.html prints the whole timeline), the screen its window again after.
            // The browser's print is the whole axis (spec 128 §9): no zoom, no open row; drawn as it was afterwards.
            const printRedraw = (): void => {
                if (this.viewMode !== 'timeline') return;
                if (this.timelineViewState || this.timelineDetail) this.redrawTimeline();
                else if (this.timelineDraw?.windowed) this.drawTimelineRows();
            };
            window.addEventListener('beforeprint', () => {
                this.timelinePrinting = true;
                printRedraw();
            });
            window.addEventListener('afterprint', () => {
                this.timelinePrinting = false;
                printRedraw();
            });
        }

        // The rows of the Timeline's scope (spec 098 §11a): This view, the selection or the whole tree.
        const ids = getUI().timelineScopePersons() as unknown as string[];
        const todayYear = new Date().getFullYear();
        const data = DataManager.getData();
        // A detail of a person no longer in the tree is closed (a tree switched, the person deleted).
        if (this.timelineDetail && !data.persons[this.timelineDetail.personId]) this.timelineDetail = null;
        // The history row's life line (spec 128 §6): the person whose detail is open, else the focused one while shown.
        const lifeId = this.timelineDetail?.personId ?? (this.timelineFocusShown ? this.focusPersonId : null);
        // The history row of the whole timeline (spec 121 §1): kept while the rows and the data stay, the focus only its line.
        const history = getUI().timelineHistoryAll(ids, lifeId);
        // A person's family on the axis (spec 164 §4): the time each relative shared with them; their people without a birth year at the end (O3).
        const family = getUI().timelineFamilyShared();
        // The events' houses in their tooltips (spec 030 §12).
        const model = computeTimelineModel(DataManager.getData(), ids, todayYear, {
            houses: true, ...(history ? { history } : {}), ...(family ? { noBirthIds: family.ids } : {}),
        });
        getUI().setTimelineHistoryDrawn(model.history?.events ?? [], model.rows.map(r => r.personId), model.history);
        // The window's selection highlighted with This view or the Whole tree (11a·2).
        const selection = getUI().timelineHighlightIds();
        getUI().renderTimelineNote(model.rows.length, model.omittedCount, !!selection);

        const isMobile = isMobileViewport();
        // The detail's panel takes its width on the right before the axis is measured (spec 128 §1).
        // The browser's print (spec 128 §9): the whole axis without the detail (its panel hidden by @media print).
        const printing = this.timelinePrinting;
        getUI().applyTimelineDetailWidth(!!this.timelineDetail && !printing);
        const W = Math.max(320, container.clientWidth || 800);
        // The name column from the names as measured (DEV osa-jmena §1–§3): its width, the rows' one height, each label.
        const signs = this.timelineBranchSigns();
        const sharedOpt = family ? { xId: family.xId, byId: family.byId } : null;
        const labels = planTimelineLabels(model.rows, {
            narrow: isMobile, width: W, printing,
            ...(signs && signs.marker !== 'none'
                // The sign's slot as drawn: the signs (18 px at least), its margin 2, the gap 4.
                ? { slotOf: (r) => branchSignWidth(branchSignLines(signs.lines.get(r.personId), signs.marker), signs.marker) + 6 }
                : {}),
            measure: this.timelineNameMeasure(container),
            subOf: (r) => timelineRowSub(r, { mode: 'screen', shared: sharedOpt, narrow: isMobile }),
        });
        // Planned before the name's font was in (the canvas measured a fallback face): drawn again once it is.
        this.timelineFontsPending(container)?.then(() => this.redrawTimeline());
        const ROW_H = labels.rowH;
        const LABEL_W = labels.labelW;
        // The open row (its life chart in the axis' scale) and the focused person's row pinned on top (spec 128 §1, §6).
        const openId = printing ? undefined : this.timelineDetail?.personId;
        const openIndex = openId ? model.rows.findIndex(r => r.personId === openId) : -1;
        // The years shown (spec 128 §7): the zoom kept across view switches, clamped to this model's axis.
        const view = printing ? null : this.timelineViewFor(model.axis);
        const shown = view ?? model.axis;
        const openRow = openIndex >= 0
            ? getUI().timelineOpenRow(model.rows[openIndex], {
                plotW: Math.max(40, W - LABEL_W - 16), axis: { from: shown.minYear, to: shown.maxYear }, rowH: ROW_H, narrow: isMobile,
                labelW: LABEL_W, slotW: signs && signs.marker !== 'none'
                    ? branchSignWidth(branchSignLines(signs.lines.get(model.rows[openIndex].personId), signs.marker), signs.marker) + 6 : 0,
            })
            : null;
        // The person whose family is on the axis on top, then the focused one (spec 164 §4, spec 128 §6).
        const pinnedIds = timelinePinnedIds(model.rows, this.timelineFocusShown ? this.focusPersonId : null, openId, family?.xId);

        // The on-screen SVG is built by the shared pure builder (screen mode:
        // CSS classes + foreignObject labels). The poster reuses the same
        // builder in 'poster' mode; see src/timeline-chart.ts.
        const opts: TimelineSvgOptions = {
            esc: (t) => this.escapeHtml(t),
            width: W,
            rowH: ROW_H,
            labelW: LABEL_W,
            mode: 'screen',
            focusId: this.focusPersonId,
            // Screen SVG is inline in the DOM, so the gender tokens resolve
            // themselves and follow the active theme.
            maleColor: 'var(--male)',
            femaleColor: 'var(--female)',
            unknownColor: 'var(--unknown)',
            narrow: isMobile,
            measureLabel: this.timelineLabelMeasure(container),
            branches: signs,
            labels,
            selection,
            openRow,
            pinnedIds,
            view,
            ...(this.timelineGesture ? { detail: 'dots' as const } : {}),
            measureEvent: this.timelineEventMeasure(container),
            // The keyboard's row (spec 128 §10): the open detail's, else the one last focused.
            kbdId: openId ?? this.timelineKbdId,
            detailPanelId: 'tl-detail',
            shared: sharedOpt,
            // The pinned row stays under the bar while the rows scroll (spec 128 §6): a wide screen.
            sticky: !isMobile && pinnedIds.length > 0,
        };
        this.timelineDraw = {
            model, opts, container, body,
            windowed: model.rows.length > TIMELINE_WINDOW_MIN_ROWS,
            drawn: null,
            tops: timelineRowTops(model.rows.length, ROW_H, openRow ? { index: openIndex, height: openRow.height } : null, pinnedIds.length),
        };
        this.drawTimelineRows();
        // The panel and the chips on the bar follow the state just drawn; the zoom's controls the years.
        getUI().syncTimelineDetail();
        getUI().syncTimelineZoom();
    }

    // ── The person's detail on the axis (spec 128 §1–§3, §6) ──

    /** The open detail: its person, the point a dot opened, the panel's scroll, the larger detail (spec 128 §4). */
    private timelineDetail: { personId: PersonId; ev?: { year: number; type?: string }; panelScroll: number; big?: boolean } | null = null;
    /** The row the keyboard was last on (spec 128 §10): its tab stop while no detail is open. */
    private timelineKbdId: PersonId | null = null;
    /** The focused person shown on the Timeline (the chip, the pinned row, the history row's line); its chip's × hides it. */
    private timelineFocusShown = true;

    /** The Timeline's model as last drawn (its rows, the history row); null: not drawn. */
    getTimelineModel(): TimelineModel | null {
        return this.timelineDraw?.model ?? null;
    }

    /** The family's shared time as last drawn (spec 164 §4); null: none on the axis. */
    getTimelineShared(): TimelineSvgOptions['shared'] {
        return this.timelineDraw?.opts.shared ?? null;
    }

    /** The person whose detail is open on the Timeline, the point a dot opened (null: none). */
    getTimelineDetail(): { personId: PersonId; ev?: { year: number; type?: string }; big?: boolean } | null {
        return this.timelineDetail;
    }

    /**
     * The larger detail on and off (spec 128 §4): the axis stays as it is under
     * it (its scroll, its years), only the detail is drawn anew.
     */
    setTimelineDetailBig(big: boolean): void {
        if (!this.timelineDetail || !!this.timelineDetail.big === big) return;
        this.timelineDetail = { ...this.timelineDetail, big };
        getUI().syncTimelineDetail();
    }

    /** The lineage signs of the rows as last drawn (the detail's head shows the person's, spec 112). */
    getTimelineBranchSigns(): TimelineBranchSigns | null {
        return this.timelineDraw?.opts.branches ?? null;
    }

    /** The row the keyboard is on now (spec 128 §10): kept as its tab stop. */
    noteTimelineKbdRow(id: PersonId): void {
        this.timelineKbdId = id;
        const d = this.timelineDraw;
        if (d) d.opts = { ...d.opts, kbdId: this.timelineDetail?.personId ?? id };
    }

    /**
     * The keyboard on the row `delta` away from `fromId` (↑ / ↓, spec 128 §10):
     * a row out of the drawn window is scrolled to and drawn first.
     */
    focusTimelineRowStep(fromId: PersonId, delta: 1 | -1): void {
        const d = this.timelineDraw;
        if (!d) return;
        const i = d.model.rows.findIndex(r => r.personId === fromId);
        const next = d.model.rows[i + delta];
        if (i < 0 || !next) return;
        const id = next.personId as PersonId;
        this.noteTimelineKbdRow(id);
        const sel = `.timeline-bar:not(.is-pinned)[data-person-id="${CSS.escape(id)}"]`;
        this.scrollTimelineToPerson(id, 'auto');
        if (d.windowed && (!d.container.querySelector(sel) || this.timelineWindowStale())) this.drawTimelineRows();
        // The tab stop moves with the keyboard (no redraw for it).
        d.container.querySelectorAll<SVGGElement>('.timeline-bar[tabindex="0"]').forEach(g => g.setAttribute('tabindex', '-1'));
        const row = d.container.querySelector<SVGGElement>(sel);
        if (!row) return;
        row.setAttribute('tabindex', '0');
        row.focus({ preventScroll: true });
    }

    /**
     * Open a person's detail on the axis (spec 128 §1): their row opens with
     * the life chart, the panel on the right (a sheet on a phone) tells the
     * life. The focus, the window's selection and the span do not change;
     * another row switches the detail.
     */
    openTimelineDetail(id: PersonId, opts: { ev?: { year: number; type?: string } } = {}): void {
        if (this.viewMode !== 'timeline') return;
        const same = this.timelineDetail?.personId === id;
        // Another person from the larger detail stays in it (spec 128 §4).
        const big = !!this.timelineDetail?.big;
        this.timelineDetail = { personId: id, ...(opts.ev ? { ev: opts.ev } : {}), panelScroll: same ? this.timelineDetail!.panelScroll : 0, ...(big ? { big } : {}) };
        this.redrawTimeline();
        this.scrollTimelineToPerson(id);
        // A person chosen here: a satellite shares the choice with the other windows (spec 079 §2), the focus stays.
        if (!same) window.dispatchEvent(new CustomEvent(PERSON_CHOSEN_EVENT, { detail: { personId: id } }));
    }

    /** Close the detail; `restoreFocus`: the keyboard back on the row it was of. */
    closeTimelineDetail(opts: { restoreFocus?: boolean } = {}): void {
        const id = this.timelineDetail?.personId;
        if (!id) return;
        this.timelineDetail = null;
        // The row stays the keyboard's stop (spec 128 §10).
        this.timelineKbdId = id;
        this.redrawTimeline();
        if (!opts.restoreFocus) return;
        const row = this.timelineDraw?.container.querySelector<SVGGElement>(`.timeline-bar:not(.is-pinned)[data-person-id="${CSS.escape(id)}"]`);
        row?.focus({ preventScroll: true });
    }

    /** A row brought into view (above the phone's sheet, under the pinned row). */
    revealTimelineRow(id: PersonId): void {
        this.scrollTimelineToPerson(id);
    }

    /** The detail of the previous / next row (↑ / ↓ while a detail is open). */
    stepTimelineDetail(delta: 1 | -1): void {
        const d = this.timelineDraw;
        const id = this.timelineDetail?.personId;
        if (!d || !id) return;
        const i = d.model.rows.findIndex(r => r.personId === id);
        const next = d.model.rows[i + delta];
        if (i < 0 || !next) return;
        this.openTimelineDetail(next.personId as PersonId);
    }

    /** The chip's × (spec 128 §6): the focused person no longer shown on the axis; the focus stays. */
    hideTimelineFocus(): void {
        this.timelineFocusShown = false;
        this.redrawTimeline();
    }

    isTimelineFocusShown(): boolean {
        return this.timelineFocusShown;
    }

    /** The Timeline drawn anew from the data (its scope, the detail, the chips). */
    redrawTimeline(): void {
        if (this.viewMode !== 'timeline') return;
        const container = this.timelineDraw?.container ?? document.getElementById('timeline-container');
        if (container?.isConnected) this.renderTimeline(container);
    }

    // ── The axis' zoom and pan (spec 128 §7) ──

    /** The years shown (null: the whole axis) and the tree they belong to; kept across view switches, not across trees. */
    private timelineViewState: { view: TimelineAxis; treeId: string | null } | null = null;
    /** A gesture is on (a pinch, Ctrl + wheel, a drag): the rows drawn without their labels until it settles. */
    private timelineGesture = false;
    private timelineSettleTimer: ReturnType<typeof setTimeout> | null = null;
    private timelineFrame = 0;

    /** The view as it stands for the model's axis: clamped into it, null when it shows it all or belongs to another tree. */
    private timelineViewFor(axis: TimelineAxis): TimelineAxis | null {
        const st = this.timelineViewState;
        if (!st) return null;
        if (st.treeId !== (DataManager.getCurrentTreeId() ?? null)) { this.timelineViewState = null; return null; }
        const v = clampTimelineView(st.view, axis);
        return isWholeTimelineView(v, axis) ? null : v;
    }

    /** The years the Timeline shows now (spec 128 §7): null for the whole axis. */
    getTimelineView(): { from: number; to: number } | null {
        const axis = this.timelineDraw?.model.axis;
        const v = axis ? this.timelineViewFor(axis) : this.timelineViewState?.view ?? null;
        return v ? { from: v.minYear, to: v.maxYear } : null;
    }

    /** The years of the model's whole axis (null: not drawn). */
    getTimelineAxis(): { from: number; to: number } | null {
        const a = this.timelineDraw?.model.axis;
        return a ? { from: a.minYear, to: a.maxYear } : null;
    }

    /**
     * Show the years `view` (spec 128 §7): clamped to the axis (at least 10
     * years), null or the whole axis is no zoom. `gesture`: drawn in the next
     * frame without labels, the whole 120 ms after the last call.
     */
    setTimelineView(view: { from: number; to: number } | null, o: { gesture?: boolean; announce?: boolean } = {}): void {
        const axis = this.timelineDraw?.model.axis;
        let next: TimelineAxis | null = null;
        if (view && axis) {
            const v = clampTimelineView({ minYear: view.from, maxYear: view.to }, axis);
            next = isWholeTimelineView(v, axis) ? null : v;
        }
        const before = this.getTimelineView();
        this.timelineViewState = next ? { view: next, treeId: DataManager.getCurrentTreeId() ?? null } : null;
        const after = this.getTimelineView();
        const same = (!before && !after) || (!!before && !!after
            && Math.abs(before.from - after.from) < 1e-6 && Math.abs(before.to - after.to) < 1e-6);
        if (o.gesture) {
            this.timelineGesture = true;
            if (this.timelineSettleTimer) clearTimeout(this.timelineSettleTimer);
            this.timelineSettleTimer = setTimeout(() => this.settleTimelineGesture(), TIMELINE_SETTLE_MS);
            if (!same && !this.timelineFrame) {
                this.timelineFrame = requestAnimationFrame(() => {
                    this.timelineFrame = 0;
                    this.drawTimelineGestureFrame();
                });
            }
            return;
        }
        if (same && !this.timelineGesture) return;
        this.timelineGesture = false;
        if (this.timelineSettleTimer) { clearTimeout(this.timelineSettleTimer); this.timelineSettleTimer = null; }
        this.redrawTimeline();
        if (o.announce !== false) getUI().announceTimelineView();
    }

    /** A gesture's frame: the rows in view drawn anew from the last computation, the new years, no labels. */
    private drawTimelineGestureFrame(): void {
        const d = this.timelineDraw;
        if (!d || this.viewMode !== 'timeline') return;
        d.opts = { ...d.opts, view: this.timelineViewFor(d.model.axis), detail: 'dots' };
        this.drawTimelineRows();
        getUI().syncTimelineZoom();
    }

    /** The gesture settled: everything drawn again (labels, the open row's chart in the new years). */
    private settleTimelineGesture(): void {
        this.timelineSettleTimer = null;
        if (!this.timelineGesture) return;
        this.timelineGesture = false;
        if (this.timelineFrame) { cancelAnimationFrame(this.timelineFrame); this.timelineFrame = 0; }
        this.redrawTimeline();
        getUI().announceTimelineView();
    }

    /** Whether a zoom or a pan gesture is on (its frames carry no labels). */
    isTimelineGesture(): boolean {
        return this.timelineGesture;
    }

    /** Zoom by `factor` (above 1 in) around `anchorYear` (default: the middle of the years shown). */
    zoomTimeline(factor: number, anchorYear?: number, o: { gesture?: boolean } = {}): void {
        const axis = this.timelineDraw?.model.axis;
        if (!axis || !this.timelineDraw?.model.rows.length) return;
        const cur = this.timelineViewFor(axis) ?? axis;
        const anchor = anchorYear ?? (cur.minYear + cur.maxYear) / 2;
        const v = zoomTimelineView(cur, factor, anchor, axis);
        this.setTimelineView({ from: v.minYear, to: v.maxYear }, o);
    }

    /** Move the years shown by `years` (a drag, Shift + wheel, ← / →); nothing on the whole axis. */
    panTimeline(years: number, o: { gesture?: boolean } = {}): void {
        const axis = this.timelineDraw?.model.axis;
        if (!axis) return;
        const cur = this.timelineViewFor(axis);
        if (!cur) return;
        const v = panTimelineView(cur, years, axis);
        this.setTimelineView({ from: v.minYear, to: v.maxYear }, o);
    }

    /** "Zoom to the life" (spec 128 §7): the person's years with 5 % on each side (a double click, the detail's action). */
    zoomTimelineToLife(id: PersonId): void {
        const d = this.timelineDraw;
        const row = d?.model.rows.find(r => r.personId === id);
        // A row without a birth year has no life to zoom to (spec 164 O3).
        if (!d || !row || row.noBirth) return;
        const v = lifeTimelineView(row.startYear, row.endYear, d.model.axis);
        this.setTimelineView({ from: v.minYear, to: v.maxYear });
    }

    /** The whole axis again (Whole axis, the key 0). */
    resetTimelineView(): void {
        this.setTimelineView(null);
    }

    // ── The line of time (spec 128 §8) ──

    /** The years pinned (at most two, the older first) and the tree they belong to. */
    private timelinePinState: { pins: number[]; treeId: string | null } = { pins: [], treeId: null };
    /** The year under the mouse over the plot, null off it. */
    private timelineCursor: number | null = null;
    private timelineOverlayFrame = 0;

    /** The years pinned now (another tree's are forgotten). */
    getTimelinePins(): number[] {
        const tree = DataManager.getCurrentTreeId() ?? null;
        if (this.timelinePinState.treeId !== tree) this.timelinePinState = { pins: [], treeId: tree };
        return [...this.timelinePinState.pins];
    }

    /** The year under the mouse (null: none). */
    getTimelineCursor(): number | null {
        return this.timelineCursor;
    }

    /** Pin a year (a click on the ruler, on the empty plot, on a dot): a third replaces the older of two. */
    pinTimelineYear(year: number, o: { announce?: boolean } = {}): void {
        const y = Math.round(year);
        const pins = this.getTimelinePins();
        if (pins.includes(y)) return;
        const next = pins.length >= 2 ? [pins[1], y] : [...pins, y];
        this.timelinePinState = { pins: next, treeId: DataManager.getCurrentTreeId() ?? null };
        this.drawTimelineOverlay();
        if (o.announce !== false) getUI().announceTimelinePin(y);
    }

    unpinTimelineYear(year: number): void {
        const pins = this.getTimelinePins();
        if (!pins.includes(year)) return;
        this.timelinePinState = { pins: pins.filter(p => p !== year), treeId: DataManager.getCurrentTreeId() ?? null };
        this.drawTimelineOverlay();
    }

    clearTimelinePins(): void {
        if (!this.getTimelinePins().length) return;
        this.timelinePinState = { pins: [], treeId: DataManager.getCurrentTreeId() ?? null };
        this.drawTimelineOverlay();
    }

    /** The mouse's year over the plot (null when it left): the overlay in the next frame. */
    setTimelineCursor(year: number | null): void {
        const y = year === null ? null : Math.round(year);
        if (y === this.timelineCursor) return;
        this.timelineCursor = y;
        if (this.timelineOverlayFrame) return;
        this.timelineOverlayFrame = requestAnimationFrame(() => {
            this.timelineOverlayFrame = 0;
            this.drawTimelineOverlay();
        });
    }

    /** A slice being dragged on the ruler (spec 128 §9): its whole years, null without. */
    private timelineDrag: { from: number; to: number } | null = null;

    /** The slice dragged on the ruler (null: none, or the drag ended): drawn in the next frame. */
    setTimelineDrag(drag: { from: number; to: number } | null): void {
        const next = drag ? { from: Math.round(Math.min(drag.from, drag.to)), to: Math.round(Math.max(drag.from, drag.to)) } : null;
        const prev = this.timelineDrag;
        if ((!prev && !next) || (prev && next && prev.from === next.from && prev.to === next.to)) return;
        this.timelineDrag = next;
        if (this.timelineOverlayFrame) return;
        this.timelineOverlayFrame = requestAnimationFrame(() => {
            this.timelineOverlayFrame = 0;
            this.drawTimelineOverlay();
        });
    }

    /** The slice being dragged (null: none). */
    getTimelineDrag(): { from: number; to: number } | null {
        return this.timelineDrag ? { ...this.timelineDrag } : null;
    }

    /** A year brought into the years shown (a pinned year off them was clicked): the same span around it. */
    showTimelineYear(year: number): void {
        const v = this.getTimelineView();
        if (!v) return;
        const half = (v.to - v.from) / 2;
        this.setTimelineView({ from: year - half, to: year + half });
    }

    /**
     * The line of time drawn over the axis (spec 128 §8): its own SVG in the
     * body, the rows untouched; the bar's note follows. Not on paper.
     */
    private drawTimelineOverlay(): void {
        const d = this.timelineDraw;
        if (!d || this.viewMode !== 'timeline') return;
        const svg = d.body.querySelector<SVGSVGElement>(':scope > svg.timeline-svg');
        const pins = this.getTimelinePins();
        const cursor = this.timelineCursor;
        const drag = this.timelineDrag;
        let over = '', under = '', top = 0;
        if (svg && !this.timelinePrinting && (pins.length || cursor !== null || drag)) {
            top = svg.getBoundingClientRect().top - d.body.getBoundingClientRect().top;
            const H = Number(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
            const rowsTop = timelineRowsTop(d.model, d.opts);
            // The ages at the rows drawn (a long timeline: its window), the pinned copies on top; not the open row.
            const rows: { row: TimelineModel['rows'][number]; top: number }[] = [];
            (d.opts.pinnedIds ?? []).forEach((id, k) => {
                const row = d.model.rows.find(r => r.personId === id);
                if (row) rows.push({ row, top: k * d.opts.rowH });
            });
            const openId = d.opts.openRow ? this.timelineDetail?.personId : undefined;
            const from = d.drawn?.from ?? 0, to = d.drawn?.to ?? d.model.rows.length;
            for (let i = from; i < to; i++) {
                const row = d.model.rows[i];
                if (row && row.personId !== openId) rows.push({ row, top: d.tops[i] });
            }
            const T = strings.timeline.time;
            ({ over, under } = buildTimelineOverlaySvg({
                esc: (t) => this.escapeHtml(t), width: d.opts.width, height: H, labelW: d.opts.labelW, rowH: d.opts.rowH,
                rowsTop, view: d.opts.view ?? d.model.axis, rows, cursor, pins,
                about: T.about, unpinLabel: T.unpin, showYearLabel: T.showYear, drag,
            }));
        }
        // Over the rows: the lines, the tags, the ages; under them: the band between two years.
        const layer = (cls: string, html: string): void => {
            let el = d.body.querySelector<HTMLElement>(`:scope > .${cls}`);
            if (!html) { el?.remove(); return; }
            if (!el) {
                el = document.createElement('div');
                el.className = cls;
                d.body.appendChild(el);
            }
            el.style.top = `${top}px`;
            if (el.innerHTML !== html) el.innerHTML = html;
        };
        layer('tl-overlay-box', over);
        layer('tl-underlay-box', under);
        this.syncTimelineSticky();
        // An age at a line covers no event label (spec 128 §8): the label under it waits while the age stands there.
        d.body.querySelectorAll('.is-under-age').forEach(el => el.classList.remove('is-under-age'));
        const ages = [...d.body.querySelectorAll<SVGTextElement>(':scope > .tl-overlay-box .tl-age')].map(a => a.getBoundingClientRect());
        if (ages.length) {
            const left = Math.min(...ages.map(a => a.left)) - 2, right = Math.max(...ages.map(a => a.right)) + 2;
            d.body.querySelectorAll<SVGTextElement>(':scope > svg.timeline-svg .tl-dot-lbl, :scope > svg.timeline-svg .tl-shared-label').forEach(lbl => {
                const b = lbl.getBoundingClientRect();
                if (b.right < left || b.left > right) return;
                if (ages.some(a => a.left < b.right + 2 && a.right > b.left - 2 && a.top < b.bottom && a.bottom > b.top)) lbl.classList.add('is-under-age');
            });
        }
        getUI().syncTimelineTimeNote();
    }

    /**
     * The plot of the drawn axis on the screen (spec 128 §7–§9): its left edge
     * and width in client px, the years across it, where the rows start.
     */
    getTimelinePlot(): { left: number; width: number; from: number; to: number; svgTop: number; rowsTop: number } | null {
        const d = this.timelineDraw;
        const svg = d?.body.querySelector<SVGSVGElement>('svg.timeline-svg');
        if (!d || !svg) return null;
        const box = svg.getBoundingClientRect();
        const view = d.opts.view ?? d.model.axis;
        const plotW = Math.max(40, d.opts.width - d.opts.labelW - 16);
        return {
            left: box.left + d.opts.labelW, width: plotW, from: view.minYear, to: view.maxYear,
            svgTop: box.top, rowsTop: box.top + timelineRowsTop(d.model, d.opts),
        };
    }

    /** The year under a client x on the plot (fractional), null off it. */
    timelineYearAt(clientX: number): number | null {
        const p = this.getTimelinePlot();
        if (!p) return null;
        const f = (clientX - p.left) / p.width;
        if (f < 0 || f > 1) return null;
        return p.from + f * (p.to - p.from);
    }

    /**
     * The axis as it stands (spec 128 §3): the open detail and the point it
     * opened on, the scroll of the rows and of the panel — what a return from
     * the person page brings back.
     */
    getTimelineState(): TimelineState {
        const c = this.timelineDraw?.container;
        return {
            detail: this.timelineDetail ? {
                personId: this.timelineDetail.personId, ...(this.timelineDetail.ev ? { ev: this.timelineDetail.ev } : {}),
                ...(this.timelineDetail.big ? { big: true } : {}),
            } : null,
            view: this.getTimelineView(),
            scrollTop: c?.scrollTop ?? 0,
            scrollLeft: c?.scrollLeft ?? 0,
            panelScroll: getUI().timelineDetailPanelScroll(),
        };
    }

    setTimelineState(st: TimelineState): void {
        if (this.viewMode !== 'timeline') return;
        this.timelineDetail = st.detail && DataManager.getData().persons[st.detail.personId]
            ? { personId: st.detail.personId, ...(st.detail.ev ? { ev: st.detail.ev } : {}), panelScroll: st.panelScroll, ...(st.detail.big ? { big: true } : {}) } : null;
        if (st.view !== undefined) {
            this.timelineViewState = st.view
                ? { view: { minYear: st.view.from, maxYear: st.view.to }, treeId: DataManager.getCurrentTreeId() ?? null } : null;
        }
        this.redrawTimeline();
        const c = this.timelineDraw?.container;
        if (c) {
            c.scrollTop = st.scrollTop;
            c.scrollLeft = st.scrollLeft;
            if (this.timelineDraw?.windowed) this.drawTimelineRows();
        }
        getUI().setTimelineDetailPanelScroll(st.panelScroll);
    }

    /** The Timeline as last computed (its rows, the chart's options): a scroll draws the rows in view from it. */
    private timelineDraw: {
        model: TimelineModel;
        opts: TimelineSvgOptions;
        container: HTMLElement;
        body: HTMLElement;
        /** Only the rows in view (and a margin) are drawn: a long timeline (spec 098 §11a). */
        windowed: boolean;
        /** The rows drawn [from, to) (null: all). */
        drawn: { from: number; to: number } | null;
        /** Where each row starts below the rows' top (the open row taller, the pinned ones on top). */
        tops: number[];
    } | null = null;
    /** The browser prints: every row drawn. */
    private timelinePrinting = false;

    /** Where the Timeline's rows start in its scrolled content, the bar's height and the rows' height (px). */
    private timelineGeometry(): { rowsTop: number; bar: number; rowH: number; tops: readonly number[] } | null {
        const d = this.timelineDraw;
        if (!d) return null;
        const box = d.container.getBoundingClientRect();
        const bodyTop = d.body.getBoundingClientRect().top - box.top + d.container.scrollTop
            + (parseFloat(getComputedStyle(d.body).paddingTop) || 0);
        const bar = d.container.querySelector<HTMLElement>(':scope > #timeline-toolbar')?.offsetHeight ?? 0;
        return { rowsTop: bodyTop + timelineRowsTop(d.model, d.opts), bar, rowH: d.opts.rowH, tops: d.tops };
    }

    /** The rows in view now [first, last] (behind the sticky bar is not in view). */
    private timelineRowsInView(): { first: number; last: number } | null {
        const d = this.timelineDraw;
        const g = this.timelineGeometry();
        if (!d || !g) return null;
        const top = d.container.scrollTop + g.bar - g.rowsTop;
        const bottom = d.container.scrollTop + d.container.clientHeight - g.rowsTop;
        const n = d.model.rows.length;
        // The rows' heights differ (the open row is taller): found by binary search.
        return {
            first: Math.max(0, Math.min(n - 1, timelineRowAt(g.tops, top))),
            last: Math.max(0, Math.min(n - 1, timelineRowAt(g.tops, bottom))),
        };
    }

    /** A scroll brought rows near the edge of the drawn ones into view: they are drawn anew. */
    private timelineWindowStale(): boolean {
        const d = this.timelineDraw;
        const view = this.timelineRowsInView();
        if (!d?.drawn || !view) return false;
        const n = d.model.rows.length;
        const need = { from: Math.max(0, view.first - TIMELINE_WINDOW_SLACK), to: Math.min(n, view.last + 1 + TIMELINE_WINDOW_SLACK) };
        return need.from < d.drawn.from || need.to > d.drawn.to;
    }

    /**
     * Draw the Timeline's rows from the last computation: all of them, or
     * of a long timeline the rows in view and TIMELINE_WINDOW_MARGIN on each
     * side (the height, the axis and the grid are the whole timeline's).
     */
    private drawTimelineRows(): void {
        const d = this.timelineDraw;
        if (!d) return;
        const { model, body, container } = d;
        let win: { from: number; to: number } | null = null;
        if (d.windowed && !this.timelinePrinting) {
            const view = this.timelineRowsInView() ?? { first: 0, last: 0 };
            const n = model.rows.length;
            win = { from: Math.max(0, view.first - TIMELINE_WINDOW_MARGIN), to: Math.min(n, view.last + 1 + TIMELINE_WINDOW_MARGIN) };
        }
        const empty = model.rows.length === 0
            ? `<div class="tl-empty">${this.escapeHtml(strings.timeline.empty)}</div>` : '';
        const svg = buildTimelineSvg(model, { ...d.opts, highlightIds: this.highlightIds ?? null, rowWindow: win });
        d.drawn = win;

        // Nothing changed (a status that brought nothing new for the row): the DOM stays.
        const html = `${empty}${svg}`;
        if (html === this.timelineHtml && body.firstElementChild) return;
        this.timelineHtml = html;
        // A redraw keeps the keyboard on the history cluster it was on.
        const focusedCluster = (document.activeElement as Element | null)?.closest?.('#timeline-container .tl-hist')?.getAttribute('data-hist-ids');
        // …and on the row it was on (spec 128 §10).
        const focusedRow = (document.activeElement as Element | null)?.closest?.('#timeline-container .timeline-bar:not(.is-pinned)')?.getAttribute('data-person-id');
        body.innerHTML = html;
        container.dataset.rowsDrawn = win ? `${win.from}-${win.to}` : 'all';
        // The line of time over the rows just drawn (spec 128 §8).
        this.drawTimelineOverlay();
        this.markTimelineWindowSelected();
        // The row's label drawn anew: open while its options are.
        getUI().syncTimelineHistoryButton();
        if (focusedCluster) {
            container.querySelector<SVGGElement>(`.tl-hist[data-hist-ids="${CSS.escape(focusedCluster)}"]`)?.focus({ preventScroll: true });
        }
        if (focusedRow) {
            container.querySelector<SVGGElement>(`.timeline-bar:not(.is-pinned)[data-person-id="${CSS.escape(focusedRow)}"]`)?.focus({ preventScroll: true });
        }
        this.syncTimelineSticky();
    }

    /** The sticky layer's height (px): the ruler and the pinned rows (0: none, spec 128 §6). */
    private timelineStickyHeight(): number {
        const d = this.timelineDraw;
        if (!d?.opts.sticky) return 0;
        return TIMELINE_RULER_H - 4 + (d.opts.pinnedIds?.length ?? 0) * d.opts.rowH;
    }

    /**
     * The ruler and the pinned row under the view's bar once the axis' top has
     * scrolled under it (spec 128 §6): the layer `g.tl-sticky` moved down by
     * what is hidden.
     */
    private syncTimelineSticky(): void {
        const d = this.timelineDraw;
        const layer = d?.body.querySelector<SVGGElement>('svg.timeline-svg > g.tl-sticky');
        if (!d || !layer) return;
        const svg = layer.ownerSVGElement!;
        const bar = d.container.querySelector<HTMLElement>(':scope > #timeline-toolbar');
        const barBottom = bar ? bar.getBoundingClientRect().bottom : d.container.getBoundingClientRect().top;
        // Stuck once the pinned rows' own place went under the bar.
        const g = this.timelineGeometry();
        const pinnedTop = g ? g.rowsTop - d.container.scrollTop + d.container.getBoundingClientRect().top : svg.getBoundingClientRect().top;
        const dy = barBottom - svg.getBoundingClientRect().top;
        const stuck = pinnedTop < barBottom + TIMELINE_RULER_H - 4 && dy > 0;
        layer.setAttribute('visibility', stuck ? 'visible' : 'hidden');
        layer.setAttribute('transform', stuck ? `translate(0 ${dy.toFixed(1)})` : '');
        d.container.classList.toggle('tl-stuck', stuck);
        // The line of time's layer (its ages of the rows scrolled under it) stops at the stuck layer's edge.
        const over = d.body.querySelector<HTMLElement>(':scope > .tl-overlay-box');
        if (over) over.style.clipPath = stuck ? `inset(${(dy + this.timelineStickyHeight() + 2).toFixed(1)}px 0 0 0)` : '';
    }

    /**
     * The people of the Timeline's rows as it would draw them now (its scope,
     * spec 098 §11a): the poster prints the same rows.
     */
    getTimelinePersonIds(opts: { output?: boolean } = {}): string[] {
        return getUI().timelineScopePersons(opts.output ? () => this.getVisiblePersonIds() : undefined) as unknown as string[];
    }

    /**
     * A marriage-order pill (T13): "1. ∞ 1866" ("1. ∞" without a date), the
     * look of the other card-edge pills. Not clickable (a click is the
     * card's); a mouse shows its bubble, which names whose marriage the
     * number counts ("Jan Novák's 2nd marriage, 1885, Dolní Lhota"); the
     * aria-label says the same. Where the whole pill does not fit in its
     * half of the card it shows a shorter `label` ("2nd ∞", "2nd"); the
     * bubble and the aria-label still say it all.
     */
    private unionOrderPillHtml(b: UnionOrderBadge, label: PillLabel): string {
        const toward = DataManager.getPerson(b.towardId);
        const tip = strings.focus.unionOrderTip(b.number, b.year, b.place, b.married, toward ? shownName(toward, '?') : '?');
        const form = this.unionOrderPillForms(b).find(f => f.label === label)!;
        // The dense spacing's short pill ("∞ 2", D1) says the rest in its bubble: the keyboard reaches it too
        const focusable = form.short ? ' tabindex="0"' : '';
        return `<span class="union-order-pill" role="img" aria-label="${this.escapeHtml(tip)}"${focusable}`
            + ` data-union-order="${b.number}" data-toward="${this.escapeHtml(b.towardId)}" data-side="${b.side}" data-label="${label}">`
            + unionOrderPillPartsHtml(form.ordinal, form.year, form.glyph, form.short)
            + `<span class="badge-tooltip uo-tip">${this.escapeHtml(tip)}</span></span>`;
    }

    /**
     * The labels a marriage-order pill may show (pillLabelForms), longest
     * first; in the dense spacing (D1) only the short one, "∞ 2" (the
     * marriage's number, strings.marriageOrder.short), on the top edge.
     */
    private unionOrderPillForms(b: UnionOrderBadge): PillLabelForm[] {
        if (this.config.dense) {
            return [{ label: 'short', ordinal: strings.marriageOrder.short(b.number), year: '', glyph: true, short: true }];
        }
        return pillLabelForms(strings.focus.unionOrdinal(b.number), b.year);
    }

    /**
     * Where each marriage-order pill sits on its card (placeUnionOrderPill):
     * the pill and the resting branch tabs measured in the screen's styles,
     * the corner groups 12px inside the border (the compact card's right
     * group 8px further in beside a status badge), the view's lines; each
     * label of a pill measured, for the shorter one where the whole does not
     * fit in its half. A card whose half holds not even the ordinal shows none.
     */
    private unionOrderSlots(badges: Map<PersonId, UnionOrderBadge>, unionChildIds: ReadonlySet<PersonId>, signalCtx: CardSignalContext):
        Map<PersonId, PillPlacement & { border: number }> {
        const out = new Map<PersonId, PillPlacement & { border: number }>();
        if (badges.size === 0) return out;
        const data = DataManager.getData();
        const showTabs = this.viewMode !== 'descendants';
        const formsOf = (b: UnionOrderBadge) => this.unionOrderPillForms(b);
        const pills = measureUnionOrderPills([...badges.values()].flatMap(formsOf));
        applyUnionOrderGlyphLift();
        const tabsOf = new Map<PersonId, BranchTab[]>();
        for (const id of badges.keys()) {
            // The line links show in every view (the descendants chart too)
            const hidden = showTabs ? this.relativesTabs(id, unionChildIds) : [];
            tabsOf.set(id, branchTabsInOrder(hidden, lineLinkTabs(this.lineLinks.get(id))));
        }
        const formOf = new Map([...tabsOf].map(([id, kinds]) => {
            const person = DataManager.getPerson(id);
            const signals = person ? cardSignalInfo(person, signalCtx) : null;
            return [id, tabsForm(kinds, this.tabRoom(id, !!signals && (!!signals.action || signals.showAgent || signals.doneSince !== null)))];
        }));
        const rowsByForm = new Map((['full', 'short', 'glyph'] as const).map(form =>
            [form, measureTabRows([...tabsOf].filter(([id]) => formOf.get(id) === form).map(([, kinds]) => kinds), form)]));
        const segments = viewLineSegments({ connections: this.connections, spouseLines: this.spouseLines });
        const compact = SettingsManager.getCardDensity() === 'compact';
        const W = this.config.cardWidth;
        // The relations icon joins the right group on hover (a pointer that hovers; never in view mode) (N35).
        const hoverIcon = !DataManager.isViewMode() && typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches
            ? REL_LINK_ICON_WIDTH : 0;
        for (const [id, b] of badges) {
            const pos = this.positions.get(id);
            const person = DataManager.getPerson(id);
            if (!pos || !person) continue;
            const border = id === this.focusPersonId ? 2 : 1;
            const signals = compact && cardSignalInfo(person, signalCtx);
            const signal = !!signals && (!!signals.action || signals.showAgent || signals.doneSince !== null);
            const forms = formsOf(b);
            const slot = placeUnionOrderPill({
                cardWidth: W,
                side: b.side,
                ...pillLabelWidths(forms, forms.map(f => pills.get(unionOrderPillKey(f.ordinal, f.year, f.glyph, f.short))!.width)),
                leftTabs: 0,
                rightTabs: rowsByForm.get(formOf.get(id) ?? 'full')?.get(rowKey(tabsOf.get(id)!, formOf.get(id) ?? 'full')) ?? 0,
                leftInset: border + EDGE_INSET,
                rightInset: border + EDGE_INSET + (signal ? 8 : 0),
                rightHover: DataManager.isPersonLocked(id) ? 0 : hoverIcon,
                segments: segmentsNearCard(segments, pos.x, pos.y, W),
                // Dense (D1): never in the row above the tabs, which would reach the bus
                edgeOnly: !!this.config.dense,
            });
            if (slot) out.set(id, { ...slot, border });
        }
        // Measured before the pill font was in: lay the pills out again once it is.
        const seq = this.renderSeq;
        pillFontsPending()?.then(() => { if (seq === this.renderSeq) this.render(); });
        return out;
    }

    /**
     * The room of a card's top-edge tabs (tabsForm): the card's width
     * less both corner insets, the compact card's 8px beside a status badge.
     */
    private tabRoom(id: PersonId, signal: boolean): number {
        const border = id === this.focusPersonId ? 2 : 1;
        const badge = signal && SettingsManager.getCardDensity() === 'compact' ? 8 : 0;
        return this.config.cardWidth - 2 * (border + EDGE_INSET) - badge;
    }

    /**
     * The rows of tabs of all the cards measured in one round before the
     * cards go in (tabsForm then only reads them): a row first met midway
     * laid out all the cards put in by then.
     */
    private measureCardTabs(unionChildIds: ReadonlySet<PersonId>): void {
        const showHidden = this.viewMode !== 'descendants';
        const rows = [...this.positions.keys()]
            .map(id => branchTabsInOrder(showHidden ? this.relativesTabs(id, unionChildIds) : [], lineLinkTabs(this.lineLinks.get(id))))
            .filter(kinds => kinds.length > 1);
        measureTabRows(rows);
        measureTabRows(rows, 'short');
    }

    /**
     * A line-link tab of a card (lineLinkTabs, §2: a jump, "parents ↗"): the
     * branch-tab pill, its bubble naming the people at the other end of the
     * left-out line and what a click does (the view moves, the tree stays).
     */
    private lineLinkTabHtml(id: PersonId, kind: BranchTab): string {
        const links = this.lineLinks.get(id);
        if (!links) return '';
        const toParents = kind === 'linkParents';
        const people = (toParents ? links.parentIds : links.childIds)
            .map(pid => DataManager.getPerson(pid))
            .filter((p): p is Person => p !== null);
        const header = kind === 'linkParents' ? strings.focus.linkParentsTooltip
            : kind === 'linkChild' ? strings.focus.linkChildTooltip : strings.focus.linkChildrenTooltip;
        const items = this.nameGroupsHtml([{ pre: '', items: people.map(p => this.bubbleItemHtml(p)) }]);
        const self = DataManager.getPerson(id);
        const name = self ? shownNameFull(self, '?') : '?';
        const label = (kind === 'linkParents' ? strings.focus.linkParentsAria
            : kind === 'linkChild' ? strings.focus.linkChildAria : strings.focus.linkChildrenAria)(name);
        return `<button type="button" class="branch-tab sel-tab line-link kind-jump" data-sel-dir="down" data-action="${toParents ? 'jump-parents' : 'jump-child'}" aria-label="${this.escapeHtml(label)}">`
            + `${branchTabRestHtml(kind)}<div class="badge-tooltip" aria-hidden="true"><div class="badge-tooltip-header">${this.escapeHtml(header)}</div>${items}`
            + `<div class="badge-tooltip-action">${this.escapeHtml(strings.focus.jumpHint(people.length))}</div></div></button>`;
    }

    /**
     * The children in a "▸ children" / "▾ children" bubble (§5): by the
     * marriage they were born to ("2. ∞ · Berta", numbered as the
     * marriage-order pill counts) when they come from more than one, else
     * the plain list.
     */
    private childrenByUnionHtml(personId: PersonId, ids: readonly PersonId[]): string {
        const groups = childrenByUnion(DataManager.getData(), personId, ids);
        if (groups.length < 2) return this.nameGroupsHtml([{ pre: '', items: this.bubbleItems(groups[0]?.ids ?? []) }]);
        return this.nameGroupsHtml(groups.map(g => {
            const partner = g.partnerId ? DataManager.getPerson(g.partnerId) : null;
            const label = g.number > 0 ? strings.focus.childrenGroupUnion(g.number, partner ? shownName(partner, '?') : '?') : '';
            return { pre: label ? `<div class="badge-tooltip-group">${this.escapeHtml(label)}</div>` : '', items: this.bubbleItems(g.ids) };
        }));
    }

    /**
     * The ∞ pill of a card (§5, partnersPillOf): "▸ ∞ N" before a click,
     * "▾ ∞ N" (active) while the partners are shown here; its bubble names
     * them with their marriage ("2. ∞ 1890", numbered as the marriage-order
     * pill counts) and ends with what a click does.
     *
     * The bubble stands beside the pill and each name it offers is a
     * button of its own (round 6 §42, the expanded display too since round
     * 7 §50): it shows that partner alone (showPartnerHere). After such a click, while any of the
     * offered marriages is left, the pill offers the rest ("▸ ∞ n", half
     * pressed) and its bubble names them, then the partners shown here and
     * a row that hides those again.
     */
    private partnersPillHtml(id: PersonId, pill: { shown: boolean; ids: PersonId[]; offers?: OfferedPartner[]; remaining?: OfferedPartner[] },
        fullTitle: string, nested = false): string {
        const data = DataManager.getData();
        const order = marriagesInOrder(data, id);
        const shownUnions = this.partnersShownUnions.get(id);
        const partial = pill.shown && !!pill.remaining?.length;
        const item = (q: PersonId, offer: OfferedPartner | undefined): string => {
            const partner = DataManager.getPerson(q)!;
            const withPartner = (u: PartnershipId) => data.partnerships[u]?.person1Id === q || data.partnerships[u]?.person2Id === q;
            // The marriage the pill offers or showed (round 5 §36), else the one without children
            const uid = offer?.partnershipId
                ?? shownUnions?.find(withPartner)
                ?? order.find(u => withPartner(u) && data.partnerships[u].childIds.length === 0)
                ?? order.find(withPartner);
            const union = uid ? data.partnerships[uid] : undefined;
            const year = union?.startDate ? displayYear(union.startDate) : '';
            const marriage = uid ? `${strings.focus.unionOrdinal(order.indexOf(uid) + 1)} ∞${year ? ` ${year}` : ''}` : '';
            // A marriage with children: their count after the name ("Lena Fross · 1 child")
            const childCount = union ? union.childIds.filter(c => !!data.persons[c] && !data.persons[c].isPlaceholder).length : 0;
            const children = childCount > 0 ? ` · ${strings.tooltip.childrenCount(childCount)}` : '';
            const inner = `<span class="badge-tooltip-name">${this.escapeHtml(shownName(partner, '?') + children)}</span>`
                + `${marriage ? `<span class="badge-tooltip-detail"> ${this.escapeHtml(marriage)}</span>` : ''}`;
            if (!offer) return `<div class="badge-tooltip-item">${inner}</div>`;
            // A name offered: a button that shows this partner alone (round 6 §42)
            const aria = strings.focus.partnerShowOneAria(shownNameFull(partner, '?'), childCount > 0);
            return `<div class="badge-tooltip-item"><button type="button" class="partner-pick" data-partnership-id="${this.escapeHtml(offer.partnershipId)}"`
                + ` aria-label="${this.escapeHtml(aria)}">${inner}</button></div>`;
        };
        const known = (q: PersonId) => DataManager.getPerson(q) !== null;
        const offered = partial ? pill.remaining! : pill.shown ? [] : pill.offers ?? [];
        const offerOf = (q: PersonId) => offered.find(o => o.partnerId === q);
        const groups = partial
            ? [{ pre: '', items: offered.filter(o => known(o.partnerId)).map(o => item(o.partnerId, o)) },
                { pre: `<div class="badge-tooltip-group">${this.escapeHtml(strings.focus.partnersShownTooltip)}</div>`,
                    items: pill.ids.filter(known).map(q => item(q, undefined)) }]
            : [{ pre: '', items: pill.ids.filter(known).map(q => item(q, offerOf(q))) }];
        const items = this.nameGroupsHtml(groups);
        const header = pill.shown && !partial ? strings.focus.partnersShownTooltip : strings.focus.hiddenPartnersTooltip;
        const hint = partial ? strings.focus.partnersRestHint
            : pill.shown ? strings.focus.placeHideHint
                : offered.length > 1 ? strings.focus.partnersPickHint : strings.focus.placeShowHint;
        const aria = (partial ? strings.focus.partnersTabRestAria : pill.shown ? strings.focus.partnersTabHideAria : strings.focus.partnersTabShowAria)(fullTitle);
        const active = pill.shown && !partial;
        const button = `<button type="button" class="hidden-partners-btn sel-tab kind-place${active ? ' active' : ''}${partial ? ' partial' : ''}" data-sel-dir="up" data-action="toggle-partners"`
            + ` aria-pressed="${partial ? 'mixed' : active}" aria-label="${this.escapeHtml(aria)}">`
            + `<span class="pill-glyph">${active ? '▾' : '▸'}</span><span class="pill-glyph">∞</span><span class="pill-count">${partial ? offered.length : pill.ids.length}</span>`;
        const body = `<div class="badge-tooltip-header">${this.escapeHtml(header)}</div>${items}`;
        const action = `<div class="badge-tooltip-action">${this.escapeHtml(hint)}</div>`;
        // A part shown: a row that hides the partners shown here (the whole step, as "▾ ∞" would)
        const hideRow = partial ? `<div class="badge-tooltip-nested"><button type="button" class="partner-hide-row">`
            + `<span class="nested-focus-glyph" aria-hidden="true">▾</span><span class="nested-focus-label">${this.escapeHtml(strings.focus.hidePartnersHere)}</span></button></div>` : '';
        // Beside the pill: its names are buttons (§42, §50), nested (§6) its "◎ Focus on …" too
        return `${button}</button><div class="badge-tooltip children-bubble" data-bubble="partners">${body}${hideRow}${nested ? this.nestedFocusHtml(id) : ''}${action}</div>`;
    }

    /**
     * A tab that sets the focus on the card's person (§2, §4: "◎ parents",
     * "◎ siblings", "◎ family" — the family of origin out of view and no
     * anchor of it in view): the bubble names the people the new focus
     * shows (by group in the family tab) and ends with what a click does;
     * the click rebuilds the tree around the person and offers ↩ (toast).
     */
    private focusTabHtml(personId: PersonId, kind: 'parents' | 'siblings' | 'family', unionChildIds: ReadonlySet<PersonId>): string {
        const person = DataManager.getPerson(personId);
        if (!person) return '';
        const name = shownNameFull(person, '?');
        const parents = person.parentIds
            .filter(pid => !this.tabInView(pid))
            .map(pid => DataManager.getPerson(pid))
            .filter((p): p is Person => p !== null);
        const siblingIds = DataManager.getSiblings(personId)
            .filter(s => unionChildIds.has(s.id) && !this.tabInView(s.id))
            .map(s => s.id);
        const parentItems = parents.map(p => this.bubbleItemHtml(p));
        let body: string;
        if (kind === 'family') {
            // Parents and siblings: one list of names, cut at the maximum as a whole
            const siblingGroupsOf = this.siblingNameGroups(personId, siblingIds);
            const siblingsLine = `<div class="badge-tooltip-group">${strings.focus.hiddenSiblingsTooltip}</div>`;
            body = `<div class="badge-tooltip-header">${strings.focus.familyTooltip}</div>`
                + this.nameGroupsHtml([
                    { pre: `<div class="badge-tooltip-group">${strings.focus.hiddenParentsTooltip}</div>`, items: parentItems },
                    ...(siblingGroupsOf.length > 0
                        ? siblingGroupsOf.map((g, i) => (i === 0 ? { ...g, pre: siblingsLine + g.pre } : g))
                        : [{ pre: siblingsLine, items: [] }]),
                ]);
        } else if (kind === 'parents') {
            body = `<div class="badge-tooltip-header">${strings.focus.hiddenParentsTooltip}</div>${this.nameGroupsHtml([{ pre: '', items: parentItems }])}`;
        } else {
            body = `<div class="badge-tooltip-header">${strings.focus.hiddenSiblingsTooltip}</div>${this.siblingGroupsHtml(personId, siblingIds)}`;
        }
                return `<button type="button" class="branch-tab sel-tab kind-focus" data-sel-dir="down" data-action="focus-person" data-tab="${kind}" aria-label="${this.escapeHtml(strings.focus.focusTabAria(name))}">`
            + branchTabRestHtml(kind)
            + `<div class="badge-tooltip" aria-hidden="true">${body}`
            + `<div class="badge-tooltip-body">${this.escapeHtml(strings.focus.familyOfOrigin)}</div>`
            + `<div class="badge-tooltip-action">${this.escapeHtml(strings.focus.focusTabHint(name))}</div></div></button>`;
    }

    /**
     * Bring these cards into view and highlight them, without changing the
     * focus (a line link's other end): one card centred, several fitted,
     * always at a readable scale (glideToCards).
     */
    private jumpToPersons(ids: readonly PersonId[]): boolean {
        const { shown, moves } = this.glideToCards(ids);
        for (const pid of shown) ZoomPan.highlightPerson(pid);
        return moves;
    }

    /**
     * Glide the view to drawn cards elsewhere in the view (ZoomPan.jumpToBoxes:
     * centred at a readable scale, several together when they fit readably,
     * else the one nearest the view's centre). A running children transition
     * ends first, so its zoom does not land over the glide. Returns the cards
     * drawn of `ids` and whether the view moves.
     */
    private glideToCards(ids: readonly PersonId[]): { shown: PersonId[]; moves: boolean } {
        const shown = ids.filter(pid => this.positions.has(pid));
        if (shown.length === 0) return { shown, moves: false };
        this.finishChildrenTransition();
        const plan = ZoomPan.jumpToBoxes(shown.map(pid => this.cardBox(pid)).filter((b): b is ChildrenRect => b !== null));
        return { shown, moves: plan !== null };
    }

    private escapeHtml(text: string): string {
        // Must also escape quotes: callers interpolate into HTML attributes.
        return (text || '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // Public getter for positions (used by export)
    getPositions(): Map<PersonId, Position> {
        return this.positions;
    }

    /**
     * The people of the view (export of the view, a tree from it, sharing,
     * the presentation, the map of the view): without anyone seen only
     * through a link "linked in the view only" (`includeView: true`: as drawn).
     */
    getVisiblePersonIds(opts: { includeView?: boolean } = {}): Set<PersonId> {
        return new Set((opts.includeView ? this.positions : this.outputPeople()).keys());
    }

    /** The Family view's people laid out for a view drawn its own way (familyViewPersonIds), with what they were laid out for. */
    private familyPeople: { key: string; ids: ReadonlySet<PersonId> } | null = null;

    /**
     * The people the Family view lays out around the focus now, without
     * anyone seen only through a view link (the Table's "This view", spec 098
     * §11c): the screen's own where a tree view is drawn; the Table draws no
     * tree, so there they are laid out once, without drawing, and kept until
     * the data, the focus or what the view shows change. The same set is
     * returned while nothing changed.
     */
    familyViewPersonIds(): ReadonlySet<PersonId> {
        const drawn = this.viewMode !== 'table' && this.positions.size > 0;
        const key = drawn ? `drawn:${this.renderSeq}:${this.viewMode}` : JSON.stringify([
            DataManager.getCurrentTreeId(), DataManager.getRevision(), this.focusPersonId, this.focusDepthUp, this.focusDepthDown,
            this.showAllPartnerships, this.childrenShownIds, this.parentsShownIds, this.partnersShownIds, [...this.partnersShownUnions],
        ]);
        if (this.familyPeople?.key === key) return this.familyPeople.ids;
        let ids: ReadonlySet<PersonId>;
        if (drawn) ids = new Set(this.outputPeople().keys());
        else if (!this.focusPersonId || !DataManager.getPerson(this.focusPersonId)) ids = new Set();
        else ids = new Set(this.computeTreeLayout(false, [], false).positions.keys());
        this.familyPeople = { key, ids };
        return ids;
    }

    /** Generation bands for the sticky label overlay (empty outside family/descendants). */
    getGenerationBands(): GenerationBand[] {
        return this.generationBands;
    }

    /**
     * World-space rectangles of every rendered card. The sticky label overlay
     * (src/ui/gen-labels.ts) projects these to the screen to fade out any band
     * label a card has panned over — cards always take precedence over labels.
     */
    getCardWorldRects(): { x: number; y: number; w: number; h: number }[] {
        const w = this.config.cardWidth;
        const rects: { x: number; y: number; w: number; h: number }[] = [];
        for (const [id, pos] of this.positions) {
            rects.push({ x: pos.x, y: pos.y, w, h: this.cardHeightOf(id) });
        }
        return rects;
    }
}

export const TreeRenderer = new TreeRendererClass();
