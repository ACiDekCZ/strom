/**
 * ZoomPan - Pan and zoom controls for the tree canvas
 * Optimized for both mouse and touch devices
 */

import { PersonId } from './types.js';
import type { Rect } from './children-transition.js';
import { CardBox, cardPlaces, cardViewMoved, ensureCard, waitingCardBoxes } from './card-drawing.js';
import { canvasOrigin, followCanvasOrigin } from './canvas-origin.js';
import { jumpView, JumpViewPlan } from './jump-view.js';
import { ClearRect, PILL_CLEARANCE, pillClearShift } from './pill-clearance.js';

/** The pills floating over the tree (a highlighted group or family line, the follow pill). */
const TREE_PILLS = '#evidence-pill, .live-follow-pill';

/** The pills' boxes on screen (a hidden pill has none). */
function treePillRects(): ClearRect[] {
    const out: ClearRect[] = [];
    document.querySelectorAll<HTMLElement>(TREE_PILLS).forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    });
    return out;
}

/**
 * The bar fixed over the tree's edge: the focus bar ("Focused on"), above
 * the tree in a gift's or an HTML file's app. Fitting the tree keeps its cards out from under them, as from
 * under the pills.
 */
const TREE_EDGE_BARS = '#focus-controls';

/** The pills' and the edge bars' boxes on screen (a hidden one has none). */
function treeCoverRects(): ClearRect[] {
    const out = treePillRects();
    document.querySelectorAll<HTMLElement>(TREE_EDGE_BARS).forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
        out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    });
    return out;
}

// Import dynamically to avoid circular dependency
let getTreeRenderer: () => { getFocusPersonId: () => PersonId | null } | null = () => null;

export function setTreeRendererGetter(getter: () => { getFocusPersonId: () => PersonId | null }): void {
    getTreeRenderer = getter;
}

// Constants for touch handling
const TAP_THRESHOLD_MS = 200;  // Max time for a tap
const TAP_THRESHOLD_PX = 10;   // Max movement for a tap
/**
 * A press on a person card stays the card's (click, menu, long-press) until it
 * moves this far; past it the drag pans the canvas (T38: on a dense tree, on a
 * phone above all, there is hardly any empty canvas to grab). The long-press
 * gives up at the same distance (src/ui/bottom-sheet.ts).
 */
export const CARD_PAN_THRESHOLD_PX = 8;
/** After a pan that started on a card, the click its release makes is swallowed within this time. */
const CARD_PAN_CLICK_SWALLOW_MS = 500;
/** Class on #tree-container while a drag that started on a card pans it (grabbing cursor). */
const CARD_PANNING_CLASS = 'is-card-panning';
/**
 * Class on the person card the pointer rests on when a drag from a card ends:
 * its hover card stays hidden until the pointer leaves that card, so letting
 * go of a pan does not pop the hint up (the hover card is for pointing at a
 * person, not for holding one). While the drag lasts, CARD_PANNING_CLASS hides it.
 */
const TOOLTIP_QUIET_CLASS = 'tooltip-quiet';
/**
 * Manual zoom floor (wheel, pinch, the − button) for a tree that fits the
 * screen at this scale or above. A wider tree lowers the floor to its own fit
 * scale (see minScale), so "fit to screen" shows all of it and zooming out by
 * hand still reaches that view (T04: wide custom cards on a phone).
 */
const MIN_SCALE = 0.15;
/** Hard floor of the fit scale: below it cards are specks (and --zoom-inv stops growing). */
const FIT_MIN_SCALE = 0.05;
/** Fit to screen never zooms a small tree in past this. */
const FIT_MAX_SCALE = 1.5;
/** Margin (world px) around the cards when the whole tree is fitted to the screen. */
const FIT_PADDING = 50;
const MAX_SCALE = 4;
/**
 * The scale a tree opens at (centred on the focus with its family around)
 * and the lowest one a jump to a card lands on (jumpToBoxes): the cards
 * readable, their badges whole (above ZOOM_FAR).
 */
const CONTEXT_SCALE = 0.75;

/** A card's box as it stands on the page, in the tree's places. */
function drawnBox(card: HTMLElement): CardBox {
    return {
        left: (parseFloat(card.style.left) || 0) + canvasOrigin(), top: parseFloat(card.style.top) || 0,
        width: card.offsetWidth, height: card.offsetHeight,
    };
}

/**
 * Where to put the middle of the view over a tree that does not fit it at the
 * lowest scale: on the tree's middle when a card shows there; else, along the
 * axis that does not fit, on the focused person's card, or with none on the
 * card nearest the middle. `view` is the view's size in the tree's places.
 */
export function fitCentre(bounds: Rect, view: { width: number; height: number }, cards: readonly CardBox[], focus: CardBox | null): { x: number; y: number } {
    const x = (bounds.left + bounds.right) / 2, y = (bounds.top + bounds.bottom) / 2;
    /** How far a card's middle is from the tree's middle, in halves of the view: under 1 it shows. */
    const away = (c: CardBox): number => Math.max(Math.abs(c.left + c.width / 2 - x) / view.width, Math.abs(c.top + c.height / 2 - y) / view.height) * 2;
    let nearest: CardBox | null = null, least = Infinity;
    for (const c of cards) {
        const d = away(c);
        if (d < 1) return { x, y };
        if (d < least) { least = d; nearest = c; }
    }
    const to = focus ?? nearest;
    if (!to) return { x, y };
    return {
        x: bounds.right - bounds.left > view.width ? to.left + to.width / 2 : x,
        y: bounds.bottom - bounds.top > view.height ? to.top + to.height / 2 : y,
    };
}

/** Every card's box, those of a large tree still waiting to be drawn too. */
function cardBoxes(canvas: HTMLElement): Array<CardBox & { id: string }> {
    const drawn = [...canvas.querySelectorAll<HTMLElement>('.person-card')].map(card => ({ id: card.dataset.id ?? '', ...drawnBox(card) }));
    return [...drawn, ...waitingCardBoxes()];
}

/** One person's card; null when the view has none. */
function personBox(id: string): CardBox | null {
    ensureCard(id);
    const places = cardPlaces();
    if (places) return places.box(id);
    const card = document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${CSS.escape(id)}"]`);
    return card ? drawnBox(card) : null;
}

/** The rectangle around every card of the tree; null with none. */
function treeBounds(canvas: HTMLElement): Rect | null {
    const places = cardPlaces();
    if (places) return places.bounds();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const b of cardBoxes(canvas)) {
        left = Math.min(left, b.left);
        top = Math.min(top, b.top);
        right = Math.max(right, b.left + b.width);
        bottom = Math.max(bottom, b.top + b.height);
    }
    return Number.isFinite(left) ? { left, top, right, bottom } : null;
}

/**
 * The lowest scale a jump shows several cards together at (a couple of
 * parents on a phone): the cards whole, their badges not yet dots.
 */
const JUMP_TOGETHER_SCALE = 0.6;
/** Glide of a jump to a card elsewhere in the view (ms). */
const JUMP_GLIDE_MS = 300;
/** Below this scale the card badges become dots and the status mark grows to stay readable (spec 066 P4 §7). */
export const ZOOM_FAR = 0.55;
/** Below this scale the status mark hides too: the cards are specks (spec 066 P4 §7). */
export const ZOOM_TINY = 0.3;
/** Below this scale the research edge's stub becomes a stretch of the card's top edge. */
const ZOOM_EDGE_BAR = 0.6;
/** From this scale on the stub has its word (a hair under 1: a reset lands on 1 exactly). */
const ZOOM_EDGE_LABELS = 0.999;
/** Below this scale the marriage-order pill hides (T13). */
const ZOOM_UNION_ORDER_HIDDEN = 0.6;
const ZOOM_BUTTON_FACTOR = 1.3;
const ZOOM_ANIMATION_DURATION = 200; // ms
/**
 * A wheel zoom has no end event: the canvas keeps its compositor layer until
 * the wheel has been quiet this long, then it is drawn sharp again.
 */
const WHEEL_IDLE_MS = 150;
/**
 * Class on #tree-canvas while its scale changes (pinch, wheel, animation): will-change: transform.
 * A pan (drag, one finger) moves it without the class, as the minimap does: see beginMotion.
 */
const MOVING_CLASS = 'is-moving';
/** Views drawn in their own container over the (hidden) tree canvas. */
// The welcome of an empty tree scrolls itself too (a phone held sideways is shorter than it).
// The Timeline's detail (the panel beside the axis and the larger detail, .tld) stands in
// #tree-container beside .timeline-container and scrolls itself; so do its hover card and zoom bar.
const STANDALONE_VIEW_SELECTOR = '.timeline-container, .fan-container, .map-container, .table-container, #empty-state, .tld, .tl-hover, .tl-fzoom';

/** Keep the hover card of the person card at (x, y) hidden until the pointer leaves it. */
function quietTooltipUntilLeave(x: number, y: number): void {
    const cardEl = document.elementFromPoint(x, y)?.closest<HTMLElement>('.person-card');
    if (!cardEl || cardEl.classList.contains(TOOLTIP_QUIET_CLASS)) return;
    cardEl.classList.add(TOOLTIP_QUIET_CLASS);
    cardEl.addEventListener('mouseleave', () => cardEl.classList.remove(TOOLTIP_QUIET_CLASS), { once: true });
}

interface TouchState {
    startTime: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    isTap: boolean;
    isPanning: boolean;
    /** Started on a person card: pans only past CARD_PAN_THRESHOLD_PX (T38). */
    fromCard?: boolean;
}

class ZoomPanClass {
    private scale = 1;
    private tx = 0;
    private ty = 0;

    // Mouse dragging
    private dragging = false;
    private dragStartX = 0;
    private dragStartY = 0;
    /** A mouse press on a person card that has not moved past CARD_PAN_THRESHOLD_PX yet. */
    private cardPress: { x: number; y: number } | null = null;
    /** The running mouse drag started on a card. */
    private dragFromCard = false;
    /** Until then (performance.now()) the next click is the end of a pan from a card: swallowed. */
    private swallowClickUntil = 0;

    // Touch handling
    private touchState: TouchState | null = null;
    private lastPinchDistance = 0;
    private lastPinchCenterX = 0;
    private lastPinchCenterY = 0;

    // Animation
    private animationFrame: number | null = null;
    /**
     * The scale the running button zoom (animateZoom) heads for: a further
     * + or − pressed before it lands builds on it, so quick presses add up
     * instead of restarting from the scale reached so far.
     */
    private zoomTarget: number | null = null;
    /**
     * The running zoom around a world point (zoomAroundWorldPoint): where it
     * heads, so a settle lands on it with that point kept on the screen.
     */
    private zoomAround: { wx: number; wy: number; target: number } | null = null;

    // Wheel zoom idle timer (the layer hint stays on until it fires)
    private wheelIdleTimer: ReturnType<typeof setTimeout> | null = null;

    // Listeners notified after every transform change (minimap viewport sync).
    private changeListeners: Array<() => void> = [];
    // Listeners told when a drag that started on a card becomes a pan (live follow: the user takes the tree).
    private cardPanListeners: Array<() => void> = [];

    init(): void {
        const container = document.getElementById('tree-container');
        if (!container) return;

        // Mouse events
        container.addEventListener('mousedown', (e) => this.onMouseDown(e));
        container.addEventListener('mousemove', (e) => this.onMouseMove(e));
        container.addEventListener('mouseup', (e) => this.onMouseUp(e));
        container.addEventListener('mouseleave', (e) => this.onMouseUp(e));
        container.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });

        // Touch events - use passive: false only where needed
        container.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: false });
        container.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false });
        container.addEventListener('touchend', (e) => this.onTouchEnd(e));
        container.addEventListener('touchcancel', () => this.onTouchCancel());

        // A card's photo must not start a native image drag (it would take the
        // mouse away from the pan); a pan that started on a card ends without
        // the click its release makes (no menu, no selection).
        container.addEventListener('dragstart', (e) => {
            if ((e.target as Element | null)?.closest?.('.person-card')) e.preventDefault();
        });
        window.addEventListener('click', (e) => {
            if (this.swallowClickUntil === 0) return;
            const fresh = performance.now() <= this.swallowClickUntil;
            this.swallowClickUntil = 0;
            if (!fresh) return;
            e.preventDefault();
            e.stopPropagation();
        }, true);
    }

    /**
     * Let the current single-finger touch go: a long-press on a card has opened
     * its sheet, so the finger moving on must not pan the canvas under it.
     */
    releaseTouch(): void {
        if (this.touchState?.isPanning) return;   // already a pan: it keeps it
        this.touchState = null;
    }

    /** A press here may become a pan from a card (T38): a card on the tree canvas, not a view drawn over it. */
    private isCardPress(target: HTMLElement): boolean {
        return !!target.closest('.person-card')
            && !target.closest(STANDALONE_VIEW_SELECTOR)
            && !target.closest('.context-menu, input, select, textarea');
    }

    private endCardPan(at?: { x: number; y: number }): void {
        this.swallowClickUntil = performance.now() + CARD_PAN_CLICK_SWALLOW_MS;
        document.getElementById('tree-container')?.classList.remove(CARD_PANNING_CLASS);
        if (at) quietTooltipUntilLeave(at.x, at.y);
    }

    // ==================== MOUSE EVENTS ====================

    private onMouseDown(e: MouseEvent): void {
        const target = e.target as HTMLElement;
        // On a card: its click unless the press moves past the threshold (onMouseMove).
        if (e.button === 0 && this.isCardPress(target)) {
            this.cardPress = { x: e.clientX, y: e.clientY };
            return;
        }
        // Don't start drag on the context menu or interactive elements
        if (this.isInteractiveElement(target)) return;

        this.dragging = true;
        this.dragStartX = e.clientX - this.tx;
        this.dragStartY = e.clientY - this.ty;
    }

    private onMouseMove(e: MouseEvent): void {
        if (this.cardPress && !this.dragging) {
            if ((e.buttons & 1) === 0) { this.cardPress = null; return; }   // released elsewhere
            const { x, y } = this.cardPress;
            if (Math.hypot(e.clientX - x, e.clientY - y) <= CARD_PAN_THRESHOLD_PX) return;
            // Past the threshold: a pan, anchored where the press began.
            this.cardPress = null;
            this.dragging = true;
            this.dragFromCard = true;
            this.dragStartX = x - this.tx;
            this.dragStartY = y - this.ty;
            document.getElementById('tree-container')?.classList.add(CARD_PANNING_CLASS);
            this.notifyCardPanStart();
        }
        if (!this.dragging) return;
        // A pan only moves the canvas: no layer hint (see beginMotion).
        this.tx = e.clientX - this.dragStartX;
        this.ty = e.clientY - this.dragStartY;
        this.apply();
    }

    private onMouseUp(e: MouseEvent): void {
        this.cardPress = null;
        if (this.dragFromCard) {
            this.dragFromCard = false;
            this.endCardPan({ x: e.clientX, y: e.clientY });
        }
        this.dragging = false;
        this.endMotion();
    }

    private onWheel(e: WheelEvent): void {
        // Timeline and fan scroll natively and the map zooms itself — never
        // hijack their wheel events (it zoomed the hidden tree canvas).
        if ((e.target as HTMLElement).closest?.(STANDALONE_VIEW_SELECTOR)) return;
        e.preventDefault();

        const container = document.getElementById('tree-container');
        if (!container) return;

        // Get mouse position relative to container
        const rect = container.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        // Calculate zoom factor
        const delta = e.deltaY > 0 ? 0.9 : 1.1;

        this.beginMotion();
        if (this.wheelIdleTimer !== null) clearTimeout(this.wheelIdleTimer);
        this.wheelIdleTimer = setTimeout(() => {
            this.wheelIdleTimer = null;
            this.endMotion();
        }, WHEEL_IDLE_MS);

        // Zoom toward mouse position
        this.zoomToPoint(mouseX, mouseY, delta);
    }

    // ==================== TOUCH EVENTS ====================

    private onTouchStart(e: TouchEvent): void {
        const target = e.target as HTMLElement;

        // Leave the context menu and the views over the canvas (timeline:
        // native touch scrolling) alone. A single finger on a person card is
        // watched but not taken: below CARD_PAN_THRESHOLD_PX it stays the
        // card's tap / long-press, past it it pans (T38). A two-finger pinch
        // that starts on cards zooms (on dense trees cards cover most of the
        // screen and pinch otherwise never engages).
        if (e.touches.length === 1
            && (target.closest('.context-menu') || target.closest(STANDALONE_VIEW_SELECTOR))) {
            return;
        }
        if (e.touches.length > 1 && target.closest(STANDALONE_VIEW_SELECTOR)) {
            return;   // timeline/fan/map pinch stays theirs
        }

        if (e.touches.length === 1) {
            // Single finger - potential tap or pan
            const touch = e.touches[0];
            this.touchState = {
                startTime: Date.now(),
                startX: touch.clientX,
                startY: touch.clientY,
                lastX: touch.clientX,
                lastY: touch.clientY,
                isTap: true,
                isPanning: false,
                fromCard: this.isCardPress(target),
            };
            // Don't prevent default yet - wait to see if it's a tap or pan
        } else if (e.touches.length === 2) {
            // Two fingers - pinch zoom
            e.preventDefault();
            this.touchState = null; // Cancel any single-finger state

            this.lastPinchDistance = this.getTouchDistance(e.touches);
            const center = this.getTouchCenter(e.touches);
            this.lastPinchCenterX = center.x;
            this.lastPinchCenterY = center.y;
            this.beginMotion();
        }
    }

    private onTouchMove(e: TouchEvent): void {
        // Timeline/fan scroll natively, the map pans itself.
        if ((e.target as HTMLElement).closest?.(STANDALONE_VIEW_SELECTOR)) return;
        if (e.touches.length === 1 && this.touchState) {
            const touch = e.touches[0];
            const dx = touch.clientX - this.touchState.startX;
            const dy = touch.clientY - this.touchState.startY;
            const distance = Math.sqrt(dx * dx + dy * dy);

            // Check if moved enough to be a pan
            if (distance > (this.touchState.fromCard ? CARD_PAN_THRESHOLD_PX : TAP_THRESHOLD_PX)) {
                this.touchState.isTap = false;

                if (!this.touchState.isPanning) {
                    // Start panning
                    this.touchState.isPanning = true;
                    if (this.touchState.fromCard) {
                        document.getElementById('tree-container')?.classList.add(CARD_PANNING_CLASS);
                        this.notifyCardPanStart();
                    }
                    // A pan only moves the canvas: no layer hint (see beginMotion).
                    this.touchState.lastX = touch.clientX;
                    this.touchState.lastY = touch.clientY;
                }
            }

            if (this.touchState.isPanning) {
                e.preventDefault(); // Only prevent default when actually panning

                // Calculate delta from last position
                const moveX = touch.clientX - this.touchState.lastX;
                const moveY = touch.clientY - this.touchState.lastY;

                this.tx += moveX;
                this.ty += moveY;
                this.apply();

                this.touchState.lastX = touch.clientX;
                this.touchState.lastY = touch.clientY;
            }
        } else if (e.touches.length === 2) {
            // Pinch zoom
            e.preventDefault();

            const newDistance = this.getTouchDistance(e.touches);
            const center = this.getTouchCenter(e.touches);

            if (this.lastPinchDistance > 0) {
                const scaleFactor = newDistance / this.lastPinchDistance;

                // Get container for coordinate calculation
                const container = document.getElementById('tree-container');
                if (container) {
                    const rect = container.getBoundingClientRect();
                    const centerX = center.x - rect.left;
                    const centerY = center.y - rect.top;

                    // Zoom toward pinch center
                    this.zoomToPoint(centerX, centerY, scaleFactor);
                }
            }

            this.lastPinchDistance = newDistance;
            this.lastPinchCenterX = center.x;
            this.lastPinchCenterY = center.y;
        }
    }

    private onTouchEnd(e: TouchEvent): void {
        // Check for remaining touches (for multi-touch scenarios)
        if (e.touches.length === 0) {
            // All fingers lifted. A pan that started on a card: no tap after it.
            if (this.touchState?.fromCard && this.touchState.isPanning) {
                if (e.cancelable) e.preventDefault();
                this.endCardPan();
            }
            this.lastPinchDistance = 0;
            this.touchState = null;
            this.endMotion();
        } else if (e.touches.length === 1 && this.lastPinchDistance > 0) {
            // Went from pinch to single finger - reset to pan mode
            this.lastPinchDistance = 0;
            this.endMotion();
            const touch = e.touches[0];
            this.touchState = {
                startTime: Date.now(),
                startX: touch.clientX,
                startY: touch.clientY,
                lastX: touch.clientX,
                lastY: touch.clientY,
                isTap: false, // Not a tap since we were pinching
                isPanning: true
            };
        }
    }

    private onTouchCancel(): void {
        if (this.touchState?.fromCard && this.touchState.isPanning) this.endCardPan();
        this.touchState = null;
        this.lastPinchDistance = 0;
        this.endMotion();
    }

    // ==================== LAYER HINT ====================

    /**
     * While the canvas zooms it is its own compositor layer (will-change:
     * transform), so pinch, wheel and animated zooms stay smooth. A layer kept
     * for good is drawn once and then only scaled, which blurs the cards; at
     * rest the hint is dropped and the browser draws the cards sharp at the
     * current scale.
     *
     * A pan (mouse drag, one finger) takes no hint: it only moves the canvas,
     * as the minimap does. As a layer of its own the canvas forced the
     * generation labels (#gen-labels, between the lines and the cards, with a
     * transform of their own) into a layer too, and with them every card
     * painted over them: those cards gained and lost layers of their own as
     * the pan went on and were drawn anew, and on a large tree they flickered
     * (zoomed out to where the labels still show, 0.3-0.55 on a real tree).
     */
    private beginMotion(): void {
        document.getElementById('tree-canvas')?.classList.add(MOVING_CLASS);
    }

    /** Drop the layer hint and show the scale's classes and variables, unless something still zooms the canvas. */
    private endMotion(): void {
        if (this.isZooming()) return;
        const canvas = document.getElementById('tree-canvas');
        if (!canvas) return;
        canvas.classList.remove(MOVING_CLASS);
        // The scale's classes and variables the zoom left out (see apply).
        this.applyScaleStyle(canvas);
    }

    /**
     * Stop a running zoom or glide before the view jumps. Left running, its
     * next frame puts back the transform it was heading for and undoes the
     * jump: a view-mode switch right after + or − recentered the chart, and
     * the zoom's next frame threw it back off-screen. A button zoom lands on
     * the scale it was heading for, so the zoom asked for is kept.
     */
    private settleAnimation(): void {
        if (this.animationFrame === null) return;
        cancelAnimationFrame(this.animationFrame);
        this.animationFrame = null;
        if (this.zoomTarget !== null) this.scale = this.zoomTarget;
        this.zoomTarget = null;
        const around = this.zoomAround;
        this.zoomAround = null;
        if (around) this.setScaleAround(around.wx, around.wy, around.target);
        this.endMotion();
    }

    // ==================== HELPER METHODS ====================

    private isInteractiveElement(target: HTMLElement): boolean {
        return !!(
            target.closest(STANDALONE_VIEW_SELECTOR) ||
            target.closest('.person-card') ||
            target.closest('.context-menu') ||
            target.closest('.modal') ||
            target.closest('.toolbar') ||
            target.closest('.focus-controls') ||
            target.closest('.zoom-controls') ||
            target.closest('button') ||
            target.closest('input') ||
            target.closest('select')
        );
    }

    private getTouchDistance(touches: TouchList): number {
        const dx = touches[0].clientX - touches[1].clientX;
        const dy = touches[0].clientY - touches[1].clientY;
        return Math.sqrt(dx * dx + dy * dy);
    }

    private getTouchCenter(touches: TouchList): { x: number; y: number } {
        return {
            x: (touches[0].clientX + touches[1].clientX) / 2,
            y: (touches[0].clientY + touches[1].clientY) / 2
        };
    }

    /**
     * Zoom toward a specific point in container coordinates
     */
    private zoomToPoint(pointX: number, pointY: number, scaleFactor: number): void {
        const oldScale = this.scale;
        const newScale = Math.max(this.zoomOutFloor(oldScale * scaleFactor),
            Math.min(MAX_SCALE, oldScale * scaleFactor));

        if (newScale === oldScale) return;

        // Calculate the point in canvas coordinates before zoom
        // point_canvas = (point_container - tx) / scale
        const canvasX = (pointX - this.tx) / oldScale;
        const canvasY = (pointY - this.ty) / oldScale;

        // Update scale
        this.scale = newScale;

        // Adjust translation so the point stays in the same place
        // point_container = point_canvas * newScale + new_tx
        // We want point_container to be the same, so:
        // new_tx = point_container - point_canvas * newScale
        this.tx = pointX - canvasX * newScale;
        this.ty = pointY - canvasY * newScale;

        this.apply();
    }

    /**
     * Animate zoom to a target scale, centered on viewport center
     */
    private animateZoom(targetScale: number, duration: number = ZOOM_ANIMATION_DURATION): void {
        const container = document.getElementById('tree-container');
        if (!container) return;

        // Cancel any existing animation
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
        }
        this.zoomAround = null;
        this.zoomTarget = targetScale;

        const startScale = this.scale;
        const startTx = this.tx;
        const startTy = this.ty;
        const startTime = performance.now();

        // Get viewport center
        const centerX = container.clientWidth / 2;
        const centerY = container.clientHeight / 2;

        // Calculate the canvas point at viewport center
        const canvasX = (centerX - startTx) / startScale;
        const canvasY = (centerY - startTy) / startScale;

        const animate = (currentTime: number) => {
            // A frame's time is its start: before this click when the frame was long already.
            const elapsed = Math.max(0, currentTime - startTime);
            const progress = Math.min(elapsed / duration, 1);

            // Ease out cubic
            const eased = 1 - Math.pow(1 - progress, 3);

            // Interpolate scale
            this.scale = startScale + (targetScale - startScale) * eased;

            // Keep viewport center pointing at the same canvas location
            this.tx = centerX - canvasX * this.scale;
            this.ty = centerY - canvasY * this.scale;

            this.apply();

            if (progress < 1) {
                this.animationFrame = requestAnimationFrame(animate);
            } else {
                this.animationFrame = null;
                this.zoomTarget = null;
                this.endMotion();
            }
        };

        this.beginMotion();
        this.animationFrame = requestAnimationFrame(animate);
    }

    // ==================== PUBLIC CONTROLS ====================

    /**
     * True while a standalone view (timeline, fan, map) replaces the tree
     * canvas: zoom keys/buttons would only move the hidden canvas then.
     */
    private isStandaloneViewActive(): boolean {
        const canvas = document.getElementById('tree-canvas');
        return !!canvas && canvas.style.display === 'none';
    }

    /** The scale a button zoom starts from: the running button zoom's target, else the current scale. */
    private zoomBase(): number {
        return this.animationFrame !== null && this.zoomTarget !== null ? this.zoomTarget : this.scale;
    }

    zoomIn(): void {
        if (this.isStandaloneViewActive()) return;
        const targetScale = Math.min(MAX_SCALE, this.zoomBase() * ZOOM_BUTTON_FACTOR);
        this.animateZoom(targetScale);
    }

    zoomOut(): void {
        if (this.isStandaloneViewActive()) return;
        const base = this.zoomBase();
        const wanted = base / ZOOM_BUTTON_FACTOR;
        const targetScale = Math.max(this.zoomOutFloor(wanted), wanted);
        if (targetScale === base) return;
        this.animateZoom(targetScale);
    }

    reset(): void {
        if (this.isStandaloneViewActive()) return;
        // A pending zoom animation would overwrite the reset on its next frame
        this.settleAnimation();
        this.scale = 1;
        this.tx = 0;
        this.ty = 0;
        this.apply();

        // Center on focused person if available
        const renderer = getTreeRenderer();
        const focusedId = renderer?.getFocusPersonId();
        if (focusedId) {
            // Small delay to ensure DOM is updated
            setTimeout(() => this.centerOnPerson(focusedId), 0);
        }
    }

    /**
     * Center on focused person with context zoom (0.75x) - ideal for initial view
     * Shows the focused person plus surrounding family members
     */
    centerOnFocusWithContext(): void {
        const renderer = getTreeRenderer();
        const focusedId = renderer?.getFocusPersonId();
        if (focusedId) {
            this.settleAnimation();
            this.scale = CONTEXT_SCALE;
            this.tx = 0;
            this.ty = 0;
            this.apply();
            this.centerOnPerson(focusedId);
        } else {
            // Fallback to fit to screen if no focus person
            this.fitToScreen();
        }
    }

    /**
     * The scale and centre that show every card with a margin, clear of the
     * floating pills (the band between them), or null when nothing is
     * rendered. The scale is not clamped.
     */
    private computeFit(): { scale: number; centerX: number; centerY: number; bandTop: number; bandBottom: number } | null {
        const container = document.getElementById('tree-container');
        const canvas = document.getElementById('tree-canvas');
        if (!container || !canvas) return null;

        const bounds = treeBounds(canvas);
        if (!bounds) return null;
        const { left: minX, top: minY, right: maxX, bottom: maxY } = bounds;

        const treeWidth = maxX - minX + 2 * FIT_PADDING;
        const treeHeight = maxY - minY + 2 * FIT_PADDING;
        const band = this.pillFreeBand(container);
        const scale = Math.min(container.clientWidth / treeWidth, (band.bottom - band.top) / treeHeight);
        if (!isFinite(scale) || scale <= 0) return null;
        return { scale, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2, bandTop: band.top, bandBottom: band.bottom };
    }

    /**
     * The tree's rows free of the floating pills (the selection's or a
     * highlighted group's, the follow pill), in the container's coordinates:
     * a pill in the upper half (a computer, a tablet) moves the top edge
     * below it, one in the lower half (a phone, above the bottom bar) the
     * bottom edge above it. The bars fixed over the tree (a file's banner,
     * the focus bar) count as pills. The whole height when none is up.
     */
    private pillFreeBand(container: HTMLElement): { top: number; bottom: number } {
        const h = container.clientHeight;
        let top = 0, bottom = h;
        const cr = container.getBoundingClientRect();
        for (const p of treeCoverRects()) {
            const pTop = p.top - cr.top, pBottom = p.bottom - cr.top;
            if (pBottom <= 0 || pTop >= h || p.right <= cr.left || p.left >= cr.left + container.clientWidth) continue;
            if ((pTop + pBottom) / 2 < h / 2) top = Math.max(top, pBottom + PILL_CLEARANCE);
            else bottom = Math.min(bottom, pTop - PILL_CLEARANCE);
        }
        // A pill taking most of the view (a tiny window): the whole height, as before.
        return bottom - top < h / 2 ? { top: 0, bottom: h } : { top, bottom };
    }

    /**
     * The manual zoom floor: MIN_SCALE, or the fit scale of a tree too big to
     * fit at MIN_SCALE, so zooming out by hand reaches the fit-to-screen view.
     */
    private minScale(): number {
        const fit = this.computeFit();
        if (!fit) return MIN_SCALE;
        return Math.min(MIN_SCALE, Math.max(FIT_MIN_SCALE, fit.scale));
    }

    /**
     * Lowest scale a zoom-out step towards `wanted` may land on. The fit is
     * measured only when the step would go below MIN_SCALE. A view already
     * below the floor (the tree got narrower since) never jumps back in: the
     * floor is then the current scale.
     */
    private zoomOutFloor(wanted: number): number {
        if (wanted >= MIN_SCALE) return MIN_SCALE;
        return Math.min(this.minScale(), this.scale);
    }

    /**
     * Fit the entire tree to screen with optimal zoom level. A tree too wide
     * or tall for MIN_SCALE goes below it (down to FIT_MIN_SCALE), so all of
     * it is on screen (T04). One too large for that scale too never leaves
     * the view empty: see fitCentre.
     */
    fitToScreen(): void {
        const container = document.getElementById('tree-container');
        const fit = this.computeFit();
        if (!container || !fit) return;
        this.settleAnimation();

        // Don't zoom in too much if the tree is small
        this.scale = Math.max(FIT_MIN_SCALE, Math.min(FIT_MAX_SCALE, fit.scale));
        const centre = fit.scale < FIT_MIN_SCALE
            ? this.centreOnCards(container.clientWidth, fit.bandBottom - fit.bandTop) ?? { x: fit.centerX, y: fit.centerY }
            : { x: fit.centerX, y: fit.centerY };
        this.tx = container.clientWidth / 2 - centre.x * this.scale;
        this.ty = (fit.bandTop + fit.bandBottom) / 2 - centre.y * this.scale;

        this.apply();
    }

    /** fitCentre of the drawn tree in a view of this size (screen px) at the current scale. */
    private centreOnCards(width: number, height: number): { x: number; y: number } | null {
        const canvas = document.getElementById('tree-canvas');
        const bounds = canvas && treeBounds(canvas);
        if (!canvas || !bounds) return null;
        const places = cardPlaces();
        const cards = places
            ? places.within(bounds.left, bounds.right, bounds.top, bounds.bottom).flatMap(id => places.box(id) ?? [])
            : cardBoxes(canvas);
        const focusId = getTreeRenderer()?.getFocusPersonId();
        const focus = focusId ? (places ? places.box(focusId) : personBox(focusId)) : null;
        return fitCentre(bounds, { width: width / this.scale, height: height / this.scale }, cards, focus);
    }

    /**
     * Center the whole tree in the viewport WITHOUT changing the current zoom
     * level. Used by the descendants chart. The usable area starts below any
     * floating bar overlapping the top (the descendants badge); a chart
     * shorter than the viewport is centered in the remaining space instead of
     * being pinned under the bar.
     *
     * Horizontal framing:
     * - When the chart is NARROWER than the viewport it is centered on its
     *   content bounding box and clamped so no card is ever clipped.
     * - When the chart is WIDER than the viewport, centering the full bounding
     *   box would shove the top generation (the focus) off the left edge,
     *   because deep descendant rows sprawl far to the right and drag the box
     *   centre with them. Instead we anchor the LEFT edge of the top
     *   generation near the left margin so the focus is always the first thing
     *   read, then clamp so the content still fills the viewport (no empty
     *   gutter appears on either side).
     */
    centerTreeTopKeepScale(): void {
        const container = document.getElementById('tree-container');
        const canvas = document.getElementById('tree-canvas');
        if (!container || !canvas) return;

        const bounds = treeBounds(canvas);
        if (!bounds) return;
        this.settleAnimation();
        const { left: minX, top: minY, right: maxX, bottom: maxY } = bounds;

        // Left edge of the top generation (the focus row): cards sharing the
        // topmost Y band. Used as the horizontal anchor for wide charts.
        const TOP_BAND_TOL = 2;
        const topMinX = cardPlaces()?.topRowLeft(TOP_BAND_TOL)
            ?? Math.min(...cardBoxes(canvas).filter(card => card.top <= minY + TOP_BAND_TOL).map(card => card.left));

        const containerRect = container.getBoundingClientRect();
        const MARGIN = 16;
        let topLimit = MARGIN;
        const badge = document.getElementById('descendants-badge');
        if (badge) {
            const br = badge.getBoundingClientRect();
            if (br.height > 0) topLimit = Math.max(topLimit, br.bottom - containerRect.top + 12);
        }
        // A pill at the top of the tree (a highlighted group or family line): the chart starts below it too.
        for (const p of treePillRects()) {
            if (p.top < containerRect.top + container.clientHeight / 2) topLimit = Math.max(topLimit, p.bottom - containerRect.top + 12);
        }

        const treeH = (maxY - minY) * this.scale;
        const availH = container.clientHeight - topLimit - MARGIN;
        const top = treeH < availH ? topLimit + (availH - treeH) / 2 : topLimit;

        const viewW = container.clientWidth;
        const scaledW = (maxX - minX) * this.scale;
        const availW = viewW - 2 * MARGIN;

        let tx: number;
        if (scaledW <= availW) {
            // Fits: centre the content box, then clamp as a safety net so no
            // card ever pokes past the left/right margin.
            tx = viewW / 2 - ((minX + maxX) / 2) * this.scale;
            const leftScreen = minX * this.scale + tx;
            if (leftScreen < MARGIN) tx += MARGIN - leftScreen;
            const rightScreen = maxX * this.scale + tx;
            if (rightScreen > viewW - MARGIN) tx -= rightScreen - (viewW - MARGIN);
        } else {
            // Wider than the viewport: anchor the top generation's left edge at
            // the margin, then clamp into the valid pan range so the content
            // keeps filling the viewport (no empty gutter on either side).
            tx = MARGIN - topMinX * this.scale;
            const minTx = (viewW - MARGIN) - maxX * this.scale; // right edge at right margin
            const maxTx = MARGIN - minX * this.scale;           // left edge at left margin
            tx = Math.min(Math.max(tx, minTx), maxTx);
        }

        this.tx = tx;
        this.ty = top - minY * this.scale;
        this.apply();
        // A pill at the bottom (the phone's): the cards clear of it, the focus kept in the view.
        this.keepCardsClearOfPills(getTreeRenderer()?.getFocusPersonId());
    }

    /**
     * Center the view on a specific person card
     */
    /**
     * Animate BOTH pan and zoom so a person ends up centred at `targetScale`.
     * The slideshow's building block: centerOnPerson jumps, this glides.
     * Returns false when the card isn't rendered (nothing to fly to).
     */
    flyToPerson(personId: PersonId, targetScale: number, duration = 1600): boolean {
        const container = document.getElementById('tree-container');
        const box = personBox(personId);
        if (!container || !box) return false;

        const cardCenterX = box.left + box.width / 2;
        const cardCenterY = box.top + box.height / 2;
        const endScale = Math.max(Math.min(MIN_SCALE, this.scale), Math.min(MAX_SCALE, targetScale));
        const endTx = container.clientWidth / 2 - cardCenterX * endScale;
        const endTy = container.clientHeight / 2 - cardCenterY * endScale;

        if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
        this.zoomAround = null;
        this.zoomTarget = null;
        const startScale = this.scale, startTx = this.tx, startTy = this.ty;
        const startTime = performance.now();

        const animate = (now: number) => {
            const progress = Math.min((now - startTime) / duration, 1);
            // Ease in-out: a gentle glide reads better on a TV than a snap.
            const eased = progress < 0.5
                ? 4 * progress ** 3
                : 1 - Math.pow(-2 * progress + 2, 3) / 2;
            this.scale = startScale + (endScale - startScale) * eased;
            this.tx = startTx + (endTx - startTx) * eased;
            this.ty = startTy + (endTy - startTy) * eased;
            this.apply();
            this.animationFrame = progress < 1 ? requestAnimationFrame(animate) : null;
            if (this.animationFrame === null) this.endMotion();
        };
        this.beginMotion();
        this.animationFrame = requestAnimationFrame(animate);
        return true;
    }

    /**
     * Glide to centre a person (ease-out), optionally at another scale;
     * reduced motion: jump. Returns false when the card isn't rendered.
     */
    glideToPerson(personId: PersonId, targetScale = this.scale, duration = 300): boolean {
        const container = document.getElementById('tree-container');
        const box = personBox(personId);
        if (!container || !box) return false;
        const cx = box.left + box.width / 2;
        const cy = box.top + box.height / 2;
        // A view fitted below MIN_SCALE keeps its scale (no jump in).
        const endScale = Math.max(Math.min(MIN_SCALE, this.scale), Math.min(MAX_SCALE, targetScale));
        this.glideToWorldPoint(cx, cy, endScale, duration);
        return true;
    }

    /**
     * A jump to cards drawn elsewhere in the view (a line link's other end,
     * a child drawn elsewhere): glide to them at a readable scale, one card
     * never below CONTEXT_SCALE, several together never below
     * JUMP_TOGETHER_SCALE (jumpView). `boxes` are the cards in the world.
     * Returns the plan (null: the view stays, also when it already stands there).
     */
    jumpToBoxes(boxes: readonly Rect[]): JumpViewPlan | null {
        if (this.isStandaloneViewActive()) return null;
        const container = document.getElementById('tree-container');
        if (!container) return null;
        const plan = jumpView({
            scale: this.scale, tx: this.tx, ty: this.ty,
            view: { width: container.clientWidth, height: container.clientHeight },
            targets: boxes, minScale: CONTEXT_SCALE, togetherMinScale: JUMP_TOGETHER_SCALE, maxScale: MAX_SCALE, padding: FIT_PADDING / 2,
        });
        if (!plan) return null;
        const endTx = container.clientWidth / 2 - plan.centerX * plan.scale;
        const endTy = container.clientHeight / 2 - plan.centerY * plan.scale;
        if (Math.abs(plan.scale - this.scale) < 1e-3 && Math.abs(endTx - this.tx) < 0.5 && Math.abs(endTy - this.ty) < 0.5) return null;
        this.glideToWorldPoint(plan.centerX, plan.centerY, plan.scale, JUMP_GLIDE_MS);
        return plan;
    }

    /**
     * Glide (ease-out) so the world point stands in the middle of the view at
     * `endScale`; reduced motion or no duration: at once.
     */
    private glideToWorldPoint(cx: number, cy: number, endScale: number, duration: number): void {
        const container = document.getElementById('tree-container');
        if (!container) return;
        const endTx = container.clientWidth / 2 - cx * endScale;
        const endTy = container.clientHeight / 2 - cy * endScale;
        if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
        this.zoomAround = null;
        this.animationFrame = null;
        this.zoomTarget = null;
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || duration <= 0) {
            this.scale = endScale;
            this.tx = endTx;
            this.ty = endTy;
            this.apply();
            this.endMotion();
            return;
        }
        const startScale = this.scale, startTx = this.tx, startTy = this.ty;
        const startTime = performance.now();
        const step = (now: number) => {
            const progress = Math.min((now - startTime) / duration, 1);
            const eased = 1 - Math.pow(1 - progress, 3);
            this.scale = startScale + (endScale - startScale) * eased;
            this.tx = startTx + (endTx - startTx) * eased;
            this.ty = startTy + (endTy - startTy) * eased;
            this.apply();
            this.animationFrame = progress < 1 ? requestAnimationFrame(step) : null;
            if (this.animationFrame === null) this.endMotion();
        };
        this.beginMotion();
        this.animationFrame = requestAnimationFrame(step);
    }

    centerOnPerson(personId: PersonId, opts: { avoid?: Element | null } = {}): void {
        const container = document.getElementById('tree-container');
        const box = personBox(personId);
        if (!container || !box) return;
        this.settleAnimation();

        // The centre of the card in the tree
        const cardCenterX = box.left + box.width / 2;
        const cardCenterY = box.top + box.height / 2;

        // Get container dimensions
        const containerWidth = container.clientWidth;
        const containerHeight = container.clientHeight;

        // Calculate translation to center the card
        // We want: cardCenter * scale + tx = containerCenter
        // So: tx = containerCenter - cardCenter * scale
        // `avoid` (a panel over the tree): the middle of the part it leaves free,
        // left of a panel on the right, above a card at the bottom.
        let midX = containerWidth / 2;
        let midY = containerHeight / 2;
        const av = opts.avoid?.getBoundingClientRect();
        if (av && av.width > 0 && av.height > 0) {
            const cr = container.getBoundingClientRect();
            if (av.left > cr.left + cr.width / 2) midX = Math.max(0, av.left - cr.left) / 2;
            else if (av.top > cr.top + cr.height / 3) midY = Math.max(0, av.top - cr.top) / 2;
        }
        this.tx = midX - cardCenterX * this.scale;
        this.ty = midY - cardCenterY * this.scale;

        this.apply();
        this.keepCardsClearOfPills(personId);
    }

    /**
     * No card under a floating pill (a highlighted group's or family line's,
     * the follow pill): the tree pans up or down the least it takes, `keepId`'s
     * card staying whole in the view. Nothing moves when no pan up to a third
     * of the view does it, or no pill is up.
     */
    keepCardsClearOfPills(keepId?: PersonId | null): void {
        const container = document.getElementById('tree-container');
        const canvas = document.getElementById('tree-canvas');
        if (!container || !canvas || this.isStandaloneViewActive()) return;
        const pills = treePillRects();
        if (!pills.length) return;
        this.settleAnimation();
        const cr = container.getBoundingClientRect();
        const cards: ClearRect[] = [];
        let keep: ClearRect | null = null;
        const maxShift = container.clientHeight / 3;
        this.boxesNearView(container, canvas, maxShift, keepId).forEach(card => {
            const left = card.left * this.scale + this.tx + cr.left;
            const top = card.top * this.scale + this.ty + cr.top;
            const r = { left, top, right: left + card.width * this.scale, bottom: top + card.height * this.scale };
            cards.push(r);
            if (keepId && card.id === keepId) keep = r;
        });
        if (!cards.length) return;
        const view = { top: cr.top + PILL_CLEARANCE, bottom: cr.top + container.clientHeight - PILL_CLEARANCE };
        // A card to keep that is out of the view already (panned away) does not hold the pan.
        const kept = keep as ClearRect | null;
        const dy = pillClearShift(cards, pills, view,
            { keep: kept && kept.top >= view.top && kept.bottom <= view.bottom ? kept : null, maxShift });
        if (!dy) return;
        this.ty += dy;
        this.apply();
    }

    /** The cards a pan by at most `reach` px up or down can bring into the view, and `also`'s: of a smaller tree all of them. */
    private boxesNearView(container: HTMLElement, canvas: HTMLElement, reach: number, also?: PersonId | null): Array<CardBox & { id: string }> {
        const places = cardPlaces();
        if (!places) return cardBoxes(canvas);
        const ids = new Set<PersonId>(places.within(-this.tx / this.scale, (container.clientWidth - this.tx) / this.scale,
            (-reach - this.ty) / this.scale, (container.clientHeight + reach - this.ty) / this.scale));
        if (also) ids.add(also);
        return [...ids].flatMap(id => {
            const box = places.box(id);
            return box ? [{ id, ...box }] : [];
        });
    }

    /**
     * Bring these people's cards into the view together: nothing moves when
     * they are all on screen already; else centred on them, zoomed out as far
     * as they need (never zoomed in). Cards not drawn are left out.
     */
    fitPersons(personIds: readonly PersonId[]): void {
        if (this.isStandaloneViewActive()) return;
        const container = document.getElementById('tree-container');
        if (!container) return;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const id of personIds) {
            const box = cardPlaces()?.box(id) ?? personBox(id);
            if (!box) continue;
            minX = Math.min(minX, box.left);
            minY = Math.min(minY, box.top);
            maxX = Math.max(maxX, box.left + box.width);
            maxY = Math.max(maxY, box.top + box.height);
        }
        if (!Number.isFinite(minX)) return;
        const pad = FIT_PADDING / 2;
        const cw = container.clientWidth, ch = container.clientHeight;
        const inView = minX * this.scale + this.tx >= pad && maxX * this.scale + this.tx <= cw - pad
            && minY * this.scale + this.ty >= pad && maxY * this.scale + this.ty <= ch - pad;
        if (inView) return;
        this.settleAnimation();
        const fit = Math.min(cw / (maxX - minX + 2 * FIT_PADDING), ch / (maxY - minY + 2 * FIT_PADDING));
        if (Number.isFinite(fit) && fit > 0) this.scale = Math.max(FIT_MIN_SCALE, Math.min(this.scale, fit));
        this.tx = cw / 2 - ((minX + maxX) / 2) * this.scale;
        this.ty = ch / 2 - ((minY + maxY) / 2) * this.scale;
        this.apply();
    }

    /**
     * Temporarily highlight a person card
     */
    highlightPerson(personId: PersonId, duration: number = 2000): void {
        ensureCard(personId);
        const card = document.querySelector(`.person-card[data-id="${personId}"]`) as HTMLElement;
        if (!card) return;

        card.classList.add('highlighted');
        setTimeout(() => {
            card.classList.remove('highlighted');
        }, duration);
    }

    /**
     * Get current scale (for UI display)
     */
    getScale(): number {
        return this.scale;
    }

    /** Current transform (world→container: containerPt = worldPt * scale + t). */
    getTransform(): { scale: number; tx: number; ty: number } {
        return { scale: this.scale, tx: this.tx, ty: this.ty };
    }

    /**
     * CSS transform for a layer inside #tree-canvas that undoes the canvas's
     * own pan/zoom (the same whole-pixel pan as apply()), so the layer's
     * coordinates are the container's screen pixels — the sticky generation
     * labels, drawn between the tree's lines and its cards.
     */
    screenLayerTransform(): string {
        return `scale(${1 / this.scale}) translate(${-this.canvasPanX()}px, ${-Math.round(this.ty)}px)`;
    }

    /** The canvas's own pan across, whole pixels: it counts from its origin, not from the tree's (src/canvas-origin.ts). */
    private canvasPanX(): number {
        return Math.round(this.tx + canvasOrigin() * this.scale);
    }

    /** Size of the pannable viewport (the tree container), in CSS pixels. */
    getViewportSize(): { width: number; height: number } {
        const container = document.getElementById('tree-container');
        if (!container) return { width: 0, height: 0 };
        const rect = container.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
    }

    /** Register a listener fired after every transform change. */
    /** Call `cb` whenever a drag that started on a person card turns into a pan (past CARD_PAN_THRESHOLD_PX). */
    onCardPanStart(cb: () => void): void {
        this.cardPanListeners.push(cb);
    }

    private notifyCardPanStart(): void {
        for (const cb of this.cardPanListeners) cb();
    }

    onChange(cb: () => void): void {
        this.changeListeners.push(cb);
    }

    /**
     * Pan so that what stood at a world point now stands where the point
     * moved by (dx, dy): a card the layout moved keeps its place on the screen.
     */
    shiftWorld(dx: number, dy: number): void {
        if (!dx && !dy) return;
        this.settleAnimation();
        this.tx -= dx * this.scale;
        this.ty -= dy * this.scale;
        this.apply();
    }

    /** The lowest scale a zoom may go to (MIN_SCALE, lower for a tree too big to fit at it). */
    zoomFloor(): number {
        return this.minScale();
    }

    /** Set the scale, keeping what stands at a world point where it stands on the screen. */
    private setScaleAround(wx: number, wy: number, s: number): void {
        const px = wx * this.scale + this.tx, py = wy * this.scale + this.ty;
        this.scale = s;
        this.tx = px - wx * s;
        this.ty = py - wy * s;
        this.apply();
    }

    /**
     * Zoom to `targetScale` around a world point (it keeps its place on the
     * screen), over `duration` ms with `ease` (0 or less: at once). A pan
     * meanwhile moves the point along; a zoom by hand stops it where it is.
     * A settle (settleAnimation, finishAnimation) lands on the target.
     */
    zoomAroundWorldPoint(wx: number, wy: number, targetScale: number, duration: number, ease: (t: number) => number): void {
        this.settleAnimation();
        if (targetScale === this.scale) return;
        if (duration <= 0) {
            this.setScaleAround(wx, wy, targetScale);
            return;
        }
        const state = { wx, wy, target: targetScale };
        this.zoomAround = state;
        const startScale = this.scale;
        const startTime = performance.now();
        let last = startScale;
        const stop = () => {
            this.animationFrame = null;
            this.zoomAround = null;
            this.endMotion();
        };
        const step = (now: number) => {
            if (this.zoomAround !== state) return;
            if (this.scale !== last) { stop(); return; }   // zoomed by hand
            const progress = Math.min((now - startTime) / duration, 1);
            this.setScaleAround(wx, wy, progress >= 1 ? targetScale : startScale + (targetScale - startScale) * ease(progress));
            last = this.scale;
            if (progress < 1) this.animationFrame = requestAnimationFrame(step);
            else stop();
        };
        this.beginMotion();
        this.animationFrame = requestAnimationFrame(step);
    }

    /** End a running zoom or glide on its target at once. */
    finishAnimation(): void {
        this.settleAnimation();
    }

    /** The world point in the middle of the view (what another window of the view centres on, spec 079 §1). */
    viewCenterWorld(): { x: number; y: number } {
        const { width, height } = this.getViewportSize();
        return { x: (width / 2 - this.tx) / this.scale, y: (height / 2 - this.ty) / this.scale };
    }

    /**
     * A satellite window's start (spec 079 §1): the scale and the world point
     * in the middle of the view as the main window had them (the scale kept
     * within this window's limits).
     */
    restoreView(scale: number, worldX: number, worldY: number): void {
        this.settleAnimation();
        this.scale = Math.max(this.zoomFloor(), Math.min(MAX_SCALE, scale));
        this.centerOnWorldPoint(worldX, worldY);
    }

    /** Center the viewport on a world-space point, keeping the current scale. */
    centerOnWorldPoint(worldX: number, worldY: number): void {
        this.settleAnimation();
        const { width, height } = this.getViewportSize();
        this.tx = width / 2 - worldX * this.scale;
        this.ty = height / 2 - worldY * this.scale;
        this.apply();
    }

    /**
     * The canvas's transform, and the scale's classes and variables when no
     * zoom is running. While one runs (a pinch, a wheel, an animated zoom or
     * glide) only the transform changes: the scale's classes (zoom-far, …)
     * and variables (--zoom-inv, --tree-zoom) are read by every card, and
     * setting them restyles the whole canvas, on a large rendered family
     * thousands of elements, frame after frame (NALEZY 3. 12.: the pinch and
     * the +/− buttons stuttered on a phone, the pan did not). They follow
     * once the zoom ends (endMotion), so the view at rest is as before.
     */
    private apply(): void {
        const canvas = document.getElementById('tree-canvas');
        if (canvas) {
            // The left edge of the view says enough of where it looks (its middle would read the page's layout).
            followCanvasOrigin(-this.tx / this.scale);
            // Whole-pixel pan: a fractional translate puts every card between
            // device pixels and blurs its text and borders.
            canvas.style.transform = `translate(${this.canvasPanX()}px, ${Math.round(this.ty)}px) scale(${this.scale})`;
            if (!this.isZooming()) this.applyScaleStyle(canvas);
            // Fonts scale naturally with CSS transform - no counter-scaling needed
        }
        cardViewMoved();
        for (const cb of this.changeListeners) cb();
    }

    /** A zoom runs: a pinch, a wheel not yet quiet, an animated zoom or glide. */
    private isZooming(): boolean {
        return this.lastPinchDistance > 0 || this.animationFrame !== null || this.wheelIdleTimer !== null;
    }

    /** The scale as the canvas showed it last (its classes and variables), null before the first. */
    private styledScale: number | null = null;

    /**
     * How many times the scale's classes and variables were set anew (each
     * restyles the whole canvas): read by the tests (a pinch sets them once,
     * when it ends).
     */
    scaleStyleWrites = 0;

    /** The scale's classes and variables on the canvas, for the current scale (nothing when they are). */
    private applyScaleStyle(canvas: HTMLElement): void {
        if (this.styledScale === this.scale) return;
        this.styledScale = this.scale;
        this.scaleStyleWrites++;
        // Far out the card badges turn into dots that keep a readable size.
        canvas.classList.toggle('zoom-far', this.scale < ZOOM_FAR);
        canvas.classList.toggle('zoom-tiny', this.scale < ZOOM_TINY);
        // The research edge: a stretch of the top edge far out, its words from 100 %.
        canvas.classList.toggle('zoom-edge-bar', this.scale < ZOOM_EDGE_BAR);
        canvas.classList.toggle('zoom-edge-labels', this.scale >= ZOOM_EDGE_LABELS);
        // The marriage-order pill: whole from 60 %, none below.
        canvas.classList.toggle('zoom-order-hidden', this.scale < ZOOM_UNION_ORDER_HIDDEN);
        canvas.style.setProperty('--zoom-inv', String(1 / Math.max(this.scale, 0.05)));
        // The scale itself: far out the status mark grows by 0.85 / zoom (about 10px on screen).
        canvas.style.setProperty('--tree-zoom', String(Math.max(this.scale, 0.05)));
    }
}

export const ZoomPan = new ZoomPanClass();
