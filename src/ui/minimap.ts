/**
 * Overview minimap: a small canvas in the corner showing every card as a plain
 * rectangle plus a viewport frame, so large trees stay navigable. Read-only vs
 * TreeRenderer/ZoomPan — it redraws off the render cycle (updateMinimap) and off
 * ZoomPan.onChange (viewport frame), and only writes back through
 * ZoomPan.centerOnWorldPoint when the user clicks or drags inside it.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { PersonId, Position } from '../types.js';
import { STANDALONE_VIEWS } from '../model-values.js';
import { uiModule } from './module.js';
import { isMobile as isMobileViewport, isPhoneBar, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { TREE_UI_STORAGE_KEYS } from '../storage-keys.js';
import { strings } from '../strings.js';

// Panel geometry (CSS px). Kept small; the card loop is a bare fillRect sweep.
const MINIMAP_W = 180;
const MINIMAP_H = 120;
const MINIMAP_PAD = 8;
// Below this world-overflow ratio the tree fits comfortably — hide the minimap.
const FIT_MARGIN = 1.05;

/** The fold chosen on this device while storage cannot keep it (a private window): it lasts while the page is open. */
let minimapOpenMemory: boolean | null = null;

/**
 * Whether the minimap is unfolded (spec 1112 §2): the device's choice
 * (`strom-minimap-open`, one for all trees), open by default; a phone held
 * sideways without a choice starts folded (open it would take a third of the height).
 */
export function readMinimapOpen(): boolean {
    try {
        const v = localStorage.getItem(TREE_UI_STORAGE_KEYS.minimapOpen);
        if (v === '1') return true;
        if (v === '0') return false;
    } catch { /* storage unavailable: the memory below */ }
    if (minimapOpenMemory !== null) return minimapOpenMemory;
    return !(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(MQ_PHONE_LANDSCAPE).matches);
}

function writeMinimapOpen(open: boolean): void {
    minimapOpenMemory = open;
    try { localStorage.setItem(TREE_UI_STORAGE_KEYS.minimapOpen, open ? '1' : '0'); } catch { /* kept in memory */ }
}

/** What the control block holds as shown, by the decision of each part's owner. */
const controlBlockParts = { zoom: true, minimap: false };

/**
 * The bottom-right control block is a card (background, border, shadow) around
 * the minimap and the zoom buttons. With both hidden (the zoom buttons turned
 * off in settings, no minimap) the card would stay as an empty circle, so it
 * hides with them, and comes back as soon as either shows again. Each owner
 * reports its part: updateMinimap the minimap, the view-mode UI the zoom
 * buttons. Decided from that state only, never from the children's computed
 * style or size: inside the hidden block WebKit reports a shown minimap as
 * `display: none` (and nothing there has a size), so the block never came back.
 */
export function syncControlBlock(parts: Partial<typeof controlBlockParts>): void {
    Object.assign(controlBlockParts, parts);
    const block = document.querySelector<HTMLElement>('.control-block');
    if (!block) return;
    block.classList.toggle('control-block--empty', !controlBlockParts.zoom && !controlBlockParts.minimap);
}

/**
 * The minimap's tab: shown while the minimap is offered (the setting on, the
 * tree overflowing the view, a computer or a tablet), saying whether it folds
 * or unfolds; the block carries `is-minimap-collapsed` while folded.
 */
function setMinimapFold(offered: boolean, open: boolean): void {
    const block = document.querySelector<HTMLElement>('.control-block');
    const tab = document.querySelector<HTMLButtonElement>('.minimap-toggle');
    block?.classList.toggle('is-minimap-collapsed', offered && !open);
    if (block) {
        if (offered) block.dataset.minimapTip = open ? strings.minimap.collapse : strings.minimap.title;
        else delete block.dataset.minimapTip;
    }
    if (!tab) return;
    tab.hidden = !offered;
    const label = open ? strings.minimap.collapse : strings.minimap.expand;
    tab.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (tab.getAttribute('aria-label') !== label) tab.setAttribute('aria-label', label);
}

export interface WorldBox { minX: number; minY: number; maxX: number; maxY: number; }
export interface MinimapTransform { scale: number; offsetX: number; offsetY: number; }

/**
 * Fit a world box into the minimap box (uniform scale, centered). Pure so the
 * geometry is unit-testable without a DOM. worldToMinimap: mmX = wx*scale+offsetX.
 */
export function computeMinimapTransform(
    box: WorldBox, mmW: number, mmH: number, pad: number
): MinimapTransform {
    const worldW = Math.max(1, box.maxX - box.minX);
    const worldH = Math.max(1, box.maxY - box.minY);
    const innerW = Math.max(1, mmW - 2 * pad);
    const innerH = Math.max(1, mmH - 2 * pad);
    const scale = Math.min(innerW / worldW, innerH / worldH);
    const offsetX = pad + (innerW - worldW * scale) / 2 - box.minX * scale;
    const offsetY = pad + (innerH - worldH * scale) / 2 - box.minY * scale;
    return { scale, offsetX, offsetY };
}

/**
 * World bounding box over all card rectangles (pos = top-left corner); a card
 * with its own height (`heights`, the custom card "by content") is that tall.
 */
export function worldBoundingBox(
    positions: Map<PersonId, Position>, cardW: number, cardH: number, heights?: ReadonlyMap<PersonId, number>
): WorldBox | null {
    if (positions.size === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [id, pos] of positions) {
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + cardW);
        maxY = Math.max(maxY, pos.y + (heights?.get(id) ?? cardH));
    }
    return { minX, minY, maxX, maxY };
}

/**
 * Where a click or drag in the minimap may centre the view: inside the tree's
 * box, the same stop on all four sides (the frame overhangs the tree by at
 * most half of itself, and the view never lands in empty space).
 */
export function clampToBox(wx: number, wy: number, box: WorldBox | null): [number, number] {
    if (!box) return [wx, wy];
    return [Math.min(Math.max(wx, box.minX), box.maxX), Math.min(Math.max(wy, box.minY), box.maxY)];
}

/** The ghost's hatch for the minimap: thin diagonal lines (`line`) over `bg`, a 4px tile. */
function minimapHatch(ctx: CanvasRenderingContext2D, line: string, bg: string): CanvasPattern | string {
    const tile = document.createElement('canvas');
    tile.width = 4;
    tile.height = 4;
    const t = tile.getContext('2d');
    if (!t) return bg;
    t.fillStyle = bg;
    t.fillRect(0, 0, 4, 4);
    t.strokeStyle = line;
    t.lineWidth = 1;
    // 135°: from the top right down to the bottom left, continued across the tile's corners.
    t.beginPath();
    t.moveTo(4, 0); t.lineTo(0, 4);
    t.moveTo(5, 3); t.lineTo(3, 5);
    t.moveTo(1, -1); t.lineTo(-1, 1);
    t.stroke();
    return ctx.createPattern(tile, 'repeat') ?? bg;
}

/** The cards as last drawn: of which layout, its box and their picture (null: to be drawn). A move of the view only puts the frame over it. */
const drawnCards: { positions: Map<PersonId, Position> | null; box: WorldBox | null; picture: HTMLCanvasElement | null } = { positions: null, box: null, picture: null };

/** Every card as a rectangle in the minimap, on a canvas of its own. */
function drawCards(t: MinimapTransform): HTMLCanvasElement {
    const picture = document.createElement('canvas');
    picture.width = MINIMAP_W;
    picture.height = MINIMAP_H;
    const ctx = picture.getContext('2d');
    if (!ctx) return picture;
    const { cardWidth, cardHeight, personHeights } = TreeRenderer.getCardBox();
    const positions = TreeRenderer.getPosterLayout({ includeView: true }).positions;
    const data = DataManager.getData();

    // Resolve the gender + accent tokens once per render (canvas cannot use CSS vars).
    // A theme switch redraws the minimap (see initMinimap), so these stay
    // in step with the active theme's --male/--female values.
    const rootStyle = getComputedStyle(document.documentElement);
    const maleColor = rootStyle.getPropertyValue('--male').trim() || '#5b7f9e';
    const femaleColor = rootStyle.getPropertyValue('--female').trim() || '#a1706e';
    const unknownColor = rootStyle.getPropertyValue('--unknown').trim() || '#857d6c';
    // The people of a family shown "linked in the view only": hatched, framed, never filled like the real ones.
    const ghosts = TreeRenderer.getViewLayer()?.ghostIds;
    const ghostLine = rootStyle.getPropertyValue('--ghost-line').trim() || '#7a8b9d';
    const ghostHatch = ghosts?.size ? minimapHatch(ctx,
        rootStyle.getPropertyValue('--ghost-mini').trim() || '#b9c3cc',
        rootStyle.getPropertyValue('--ghost-bg').trim() || '#f2f1ec') : null;

    for (const [id, pos] of positions) {
        const person = data.persons[id];
        const w = Math.max(1, cardWidth * t.scale);
        const h = Math.max(1, (personHeights?.get(id) ?? cardHeight) * t.scale);
        const x = pos.x * t.scale + t.offsetX, y = pos.y * t.scale + t.offsetY;
        if (ghostHatch && ghosts?.has(id)) {
            // Whole pixels: the 1px frame stays one crisp pixel.
            const gx = Math.round(x), gy = Math.round(y), gw = Math.max(2, Math.round(w)), gh = Math.max(2, Math.round(h));
            ctx.fillStyle = ghostHatch;
            ctx.fillRect(gx, gy, gw, gh);
            ctx.strokeStyle = ghostLine;
            ctx.lineWidth = 1;
            ctx.strokeRect(gx + 0.5, gy + 0.5, gw - 1, gh - 1);
            continue;
        }
        ctx.fillStyle = person?.gender === 'female' ? femaleColor : person?.gender === 'unknown' ? unknownColor : maleColor;
        ctx.fillRect(x, y, w, h);
    }
    return picture;
}

export const minimapMethods = uiModule({
    /** Wire the minimap once at startup (canvas handlers + ZoomPan sync). */
    initMinimap(): void {
        const canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement | null;
        if (!canvas) return;
        canvas.width = MINIMAP_W;
        canvas.height = MINIMAP_H;

        // The tab on the block's top edge folds the minimap away and back
        // (outside the canvas, so a click there never moves the view).
        document.querySelector<HTMLButtonElement>('.minimap-toggle')?.addEventListener('click', () => {
            writeMinimapOpen(!readMinimapOpen());
            this.updateMinimap();
        });

        const toWorldAndCenter = (clientX: number, clientY: number): void => {
            const t = this.minimapTransform;
            if (!t) return;
            const rect = canvas.getBoundingClientRect();
            const mmX = clientX - rect.left;
            const mmY = clientY - rect.top;
            const [wx, wy] = clampToBox((mmX - t.offsetX) / t.scale, (mmY - t.offsetY) / t.scale, this.minimapBox);
            ZoomPan.centerOnWorldPoint(wx, wy);
        };

        canvas.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            e.stopPropagation();  // do not start a canvas pan
            this.minimapDragging = true;
            canvas.setPointerCapture(e.pointerId);
            toWorldAndCenter(e.clientX, e.clientY);
        });
        canvas.addEventListener('pointermove', (e) => {
            if (!this.minimapDragging) return;
            e.preventDefault();
            toWorldAndCenter(e.clientX, e.clientY);
        });
        const end = (e: PointerEvent) => {
            this.minimapDragging = false;
            if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
        };
        canvas.addEventListener('pointerup', end);
        canvas.addEventListener('pointercancel', end);

        // Sync the viewport frame (and re-evaluate visibility, since it depends
        // on the current zoom) during pan/zoom — throttled to stay light.
        ZoomPan.onChange(() => {
            if (this.minimapViewportTimer) return;
            this.minimapViewportTimer = setTimeout(() => {
                this.minimapViewportTimer = null;
                this.updateMinimap(true);
            }, 30);
        });

        // A theme switch flips --male/--female; redraw so the gender rectangles
        // (canvas fills, resolved fresh each draw) pick up the new values.
        new MutationObserver(() => { drawnCards.picture = null; this.drawMinimap(); }).observe(
            document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    },

    /** Full redraw after a layout change; also decides visibility. `viewOnly`: only the view moved, the cards of the same layout stay as drawn. */
    updateMinimap(viewOnly = false): void {
        const panel = document.getElementById('minimap-panel');
        const canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement | null;
        if (!panel || !canvas) return;

        const positions = TreeRenderer.getPosterLayout({ includeView: true }).positions;
        // On mobile the control block dissolves (CSS `display: contents`), so
        // the minimap has no docked home and CSS hides it — mirror that here so
        // the JS never re-shows a detached panel.
        // A phone held sideways dissolves the block the same way (only ⛶ stays).
        const isMobile = isMobileViewport() || isPhoneBar();
        // The cards as the view laid them out (a custom card's width and heights).
        const { cardWidth, cardHeight, personHeights } = TreeRenderer.getCardBox();
        const same = viewOnly && drawnCards.positions === positions;
        const box = same ? drawnCards.box : worldBoundingBox(positions, cardWidth, cardHeight, personHeights);
        if (!same) Object.assign(drawnCards, { positions, box, picture: null });

        // The minimap navigates the tree canvas; the views with their own
        // container (timeline, fan, map) have nothing for it to steer.
        if (!SettingsManager.isMinimapEnabled() || isMobile || !box
            || STANDALONE_VIEWS.includes(TreeRenderer.getViewMode())) {
            panel.style.display = 'none';
            this.minimapTransform = null;
            setMinimapFold(false, true);
            syncControlBlock({ minimap: false });
            return;
        }

        // Only worth showing when the tree overflows the viewport.
        const { width: vpW, height: vpH } = ZoomPan.getViewportSize();
        const { scale } = ZoomPan.getTransform();
        const worldVisibleW = vpW / scale, worldVisibleH = vpH / scale;
        const overflows = (box.maxX - box.minX) > worldVisibleW * FIT_MARGIN
            || (box.maxY - box.minY) > worldVisibleH * FIT_MARGIN;
        if (!overflows) {
            panel.style.display = 'none';
            this.minimapTransform = null;
            setMinimapFold(false, true);
            syncControlBlock({ minimap: false });
            return;
        }

        // Folded: the block keeps the zoom buttons and the tab, the canvas is
        // gone (display: none) and nothing is drawn. The block is anchored at
        // its bottom, so the buttons stay where they were.
        const open = readMinimapOpen();
        setMinimapFold(true, open);
        syncControlBlock({ minimap: true });
        this.minimapBox = box;
        if (!open) {
            panel.style.display = 'none';
            this.minimapTransform = null;
            return;
        }
        panel.style.display = 'block';
        this.minimapTransform = computeMinimapTransform(box, MINIMAP_W, MINIMAP_H, MINIMAP_PAD);
        this.drawMinimap();
    },

    /** Paint cards + the current viewport frame onto the minimap canvas. */
    drawMinimap(): void {
        const canvas = document.getElementById('minimap-canvas') as HTMLCanvasElement | null;
        const t = this.minimapTransform;
        const box = this.minimapBox;
        if (!canvas || !t || !box) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, MINIMAP_W, MINIMAP_H);
        drawnCards.picture ??= drawCards(t);
        ctx.drawImage(drawnCards.picture, 0, 0);
        const frameColor = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#b0703c';

        // Viewport frame: world-visible rectangle mapped into minimap space.
        const { width: vpW, height: vpH } = ZoomPan.getViewportSize();
        const { scale, tx, ty } = ZoomPan.getTransform();
        if (scale > 0) {
            const wx0 = -tx / scale, wy0 = -ty / scale;
            const vx = wx0 * t.scale + t.offsetX;
            const vy = wy0 * t.scale + t.offsetY;
            const vw = (vpW / scale) * t.scale;
            const vh = (vpH / scale) * t.scale;
            // The part of the frame inside the minimap, cut the same way on every side.
            const x0 = Math.max(0, vx), y0 = Math.max(0, vy);
            const x1 = Math.min(MINIMAP_W, vx + vw), y1 = Math.min(MINIMAP_H, vy + vh);
            ctx.strokeStyle = frameColor;
            ctx.lineWidth = 1.5;
            if (x1 > x0 && y1 > y0) ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        }
    },
});
