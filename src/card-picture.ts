/**
 * The cards of a large tree seen from far (spec 160): hundreds to thousands of
 * them fit the screen, each a few pixels tall. One picture the size of the
 * screen shows them, with the grounds, edges, lineage marks and dimming of the
 * cards' own styles (read from the stylesheet, so a theme or a setting is
 * followed without a word here) and the names while they can be read. It lies
 * in the tree among the lines and the cards, moves and zooms with it and is
 * drawn anew only when the view leaves it or the scale changes.
 *
 * The card under the pointer, the one tapped and the focused one are real
 * cards over it: the bubble, the menu and the keyboard need nothing of their own.
 */

import { canvasX } from './canvas-origin.js';
import type { PersonId } from './types.js';

/** Below this height on the screen (px) the letters are only a bar. */
const TEXT_MIN_PX = 3;
/** The picture reaches this part of the view's size past each of its edges (a small pan draws nothing). */
const MARGIN = 0.12;
/** Room for the marks that reach out of the outermost cards (px on the screen). */
const EDGE_PX = 16;
/** The bitmap's sides are multiples of this (px). */
const SIZE_STEP = 256;
/** More pixels per point than this cost memory and show nothing. */
const MAX_DPR = 2;
/** The page's own `max(12px, 8px / scale)` of a signal's dot (index.html .zoom-far .card-signal-dot). */
const DOT_PX = 12, DOT_SCREEN_PX = 8;

export type BranchSide = 'paternal' | 'maternal' | 'descendant';

export interface PictureCard {
    left: number;
    top: number;
    height: number;
    /** The card's state classes, as its element would have them. */
    look: string;
    branches: readonly BranchSide[];
    name: string;
    /** The years under the name ('' with none). */
    years: string;
    initials: string;
    /** The class of the signal's dot, null without one. */
    signal: string | null;
}

interface Box { left: number; right: number; top: number; bottom: number }
export interface PictureView extends Box { scale: number }

interface Ring { width: number; color: string }
interface Text { left: number; middle: number; size: number; font: string; color: string }
interface Look {
    ground: string; border: string; borderWidth: number; dashed: boolean; radius: number; opacity: number;
    rings: Ring[];
    outline: (Ring & { offset: number; dash: string }) | null;
    avatar: { x: number; y: number; r: number; ground: string; border: string; borderWidth: number; text: Text } | null;
    name: Text;
    years: Text;
    branch: Record<BranchSide, string>;
    dots: Map<string, { ground: string; border: string }>;
}

export class CardPicture {
    readonly element: HTMLCanvasElement;
    private drawnFor: (Box & { scale: number; at: number }) | null = null;
    private looks = new Map<string, Look>();

    private readonly looksChanged: MutationObserver;

    /** `changed`: the theme or the shape of the lineage marks is another, it is to be drawn again. */
    constructor(private readonly tree: HTMLElement, changed: () => void) {
        this.element = document.createElement('canvas');
        this.element.className = 'cards-picture';
        this.element.setAttribute('aria-hidden', 'true');
        this.looksChanged = new MutationObserver(() => { this.forget(); changed(); });
        this.looksChanged.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        this.looksChanged.observe(document.body, { attributes: true, attributeFilter: ['data-branch-marker'] });
    }

    /** The cards' styles may be others now (drawn anew, a theme): read them again. */
    forget(): void {
        this.looks.clear();
        this.drawnFor = null;
    }

    /** It no longer shows what the cards would (a highlight, a signal). */
    stale(): void { this.drawnFor = null; }

    /** What it holds covers the view at this scale. */
    holds(v: PictureView): boolean {
        const d = this.drawnFor;
        return !!d && this.element.isConnected && d.scale === v.scale
            && v.left >= d.left && v.right <= d.right && v.top >= d.top && v.bottom <= d.bottom;
    }

    /** The tree's canvas counts from elsewhere (src/canvas-origin.ts). */
    place(): void {
        const d = this.drawnFor;
        if (d) this.element.style.left = `${canvasX(d.at)}px`;
    }

    /** Draw the cards `of` gives for the part of `tree` (the box of all cards) around the view. */
    draw(v: PictureView, tree: Box, cardWidth: number, fields: boolean,
        of: (left: number, right: number, top: number, bottom: number) => PictureCard[]): void {
        const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
        const k = v.scale * dpr;
        // No larger than the tree: the empty part of the screen costs nothing.
        const padX = (v.right - v.left) * MARGIN, padY = (v.bottom - v.top) * MARGIN, edge = EDGE_PX / v.scale;
        const from = { left: Math.max(v.left - padX, tree.left - edge), top: Math.max(v.top - padY, tree.top - edge) };
        const to = { right: Math.min(v.right + padX, tree.right + edge), bottom: Math.min(v.bottom + padY, tree.bottom + edge) };
        // In steps, or each frame of a zoom would take a new bitmap.
        const size = (length: number): number => Math.max(1, Math.ceil(length * k / SIZE_STEP)) * SIZE_STEP;
        const wide = size(to.right - from.left), high = size(to.bottom - from.top);
        // On whole pixels of the screen: the canvas's own place on it is whole (ZoomPan rounds the pan).
        const left = Math.round(from.left * k) / k, top = Math.round(from.top * k) / k;
        const el = this.element;
        if (el.width !== wide || el.height !== high) { el.width = wide; el.height = high; }
        el.style.cssText = `left:${canvasX(left)}px;top:${top}px;width:${wide / k}px;height:${high / k}px`;
        if (!el.isConnected) {
            const lines = this.tree.querySelector(':scope > #tree-lines');
            if (lines) lines.after(el); else this.tree.prepend(el);
        }
        const right = left + wide / k, bottom = top + high / k;
        // Past the tree there is nothing to draw: covered as well.
        this.drawnFor = {
            left: from.left > v.left ? -Infinity : left, right: to.right < v.right ? Infinity : right,
            top: from.top > v.top ? -Infinity : top, bottom: to.bottom < v.bottom ? Infinity : bottom,
            scale: v.scale, at: left,
        };
        const ctx = el.getContext('2d');
        if (!ctx) return;
        // A mark reaches out of its card (a dot, a ring): the cards just outside too.
        const out = 2 * DOT_SCREEN_PX / v.scale;
        const cards = of(left - out, right + out, top - out, bottom + out);
        this.readLooks(cards, cardWidth, fields);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, wide, high);
        ctx.setTransform(k, 0, 0, k, -left * k, -top * k);
        ctx.textBaseline = 'middle';
        const shape = document.body.dataset.branchMarker ?? '';
        for (const c of cards) this.drawCard(ctx, c, this.looks.get(c.look)!, cardWidth, v.scale, k, shape, fields);
        ctx.globalAlpha = 1;
    }

    /** Away with it and its memory. */
    remove(): void {
        this.looksChanged.disconnect();
        this.element.remove();
        this.element.width = this.element.height = 0;
        this.drawnFor = null;
    }

    private drawCard(ctx: CanvasRenderingContext2D, c: PictureCard, look: Look, w: number, scale: number, k: number,
        shape: string, fields: boolean): void {
        const { left: x, top: y, height: h } = c;
        ctx.globalAlpha = look.opacity;
        // The outermost ring first: each next one covers its inside, as the page's shadows do.
        for (const r of look.rings) {
            ctx.fillStyle = r.color;
            box(ctx, x - r.width, y - r.width, w + 2 * r.width, h + 2 * r.width, look.radius + r.width, k);
            ctx.fill();
        }
        ctx.fillStyle = look.ground;
        box(ctx, x, y, w, h, look.radius, k);
        ctx.fill();
        if (shape) this.drawBranch(ctx, c, look, shape, k);
        if (look.borderWidth > 0) {
            // An edge thinner than a pixel stays one faint pixel, as the page draws it.
            const b = look.borderWidth;
            ctx.strokeStyle = look.border;
            ctx.lineWidth = b;
            if (look.dashed) ctx.setLineDash([3 * b, 3 * b]);
            box(ctx, x + b / 2, y + b / 2, w - b, h - b, look.radius - b / 2, k);
            ctx.stroke();
            if (look.dashed) ctx.setLineDash([]);
        }
        if (look.outline) {
            const o = look.outline, d = o.offset + o.width / 2;
            ctx.strokeStyle = o.color;
            ctx.lineWidth = o.width;
            if (o.dash !== 'solid') ctx.setLineDash(o.dash === 'dotted' ? [o.width, o.width] : [3 * o.width, 3 * o.width]);
            box(ctx, x - d, y - d, w + 2 * d, h + 2 * d, look.radius + d, k);
            ctx.stroke();
            ctx.setLineDash([]);
        }
        const a = look.avatar;
        // With details the head stands at the card's top, without them in its middle.
        const down = fields ? 0 : (h - PROBE_HEIGHT) / 2;
        if (a) {
            ctx.beginPath();
            ctx.arc(x + a.x, y + a.y + down, a.r, 0, 7);
            ctx.fillStyle = a.ground;
            ctx.fill();
            if (a.borderWidth > 0) { ctx.strokeStyle = a.border; ctx.lineWidth = a.borderWidth; ctx.stroke(); }
            if (a.text.size * scale >= TEXT_MIN_PX) {
                ctx.font = a.text.font;
                ctx.fillStyle = a.text.color;
                ctx.textAlign = 'center';
                ctx.fillText(c.initials, x + a.x, y + a.y + down, 2 * a.r);
                ctx.textAlign = 'left';
            }
        }
        const room = w - look.name.left - 9;
        words(ctx, c.name, look.name, x, y + down, room, scale);
        if (c.years) words(ctx, c.years, look.years, x, y + down, room, scale);
        if (fields) {
            // The lines of details: bars, at any scale this is drawn at.
            ctx.fillStyle = look.years.color;
            const alpha = ctx.globalAlpha;
            ctx.globalAlpha = alpha * 0.35;
            for (let at = look.years.middle + 20; at < h - 8; at += 16) ctx.fillRect(x + 10, y + at - 2.5, w * 0.7, 5);
            ctx.globalAlpha = alpha;
        }
        if (c.signal) {
            const dot = look.dots.get(c.signal), d = Math.max(DOT_PX, DOT_SCREEN_PX / scale);
            if (dot) {
                ctx.beginPath();
                ctx.arc(x + w + 0.4 * d - d / 2, y - 0.4 * d + d / 2, d / 2, 0, 7);
                ctx.fillStyle = dot.border;
                ctx.fill();
                ctx.beginPath();
                ctx.arc(x + w + 0.4 * d - d / 2, y - 0.4 * d + d / 2, d / 2 - 2, 0, 7);
                ctx.fillStyle = dot.ground;
                ctx.fill();
            }
        }
    }

    /** The lineage mark in the shape of the Settings, at its far size (index.html .zoom-far …branch-*). */
    private drawBranch(ctx: CanvasRenderingContext2D, c: PictureCard, look: Look, shape: string, k: number): void {
        if (c.branches.length === 0) return;
        const { left: x, top: y, height: h } = c;
        const each = h / c.branches.length;
        c.branches.forEach((side, i) => {
            ctx.fillStyle = look.branch[side];
            if (shape === 'tag') {
                const tall = c.branches.length > 1 ? 26 : 32;
                box(ctx, x - 13, y + each * (i + 0.5) - tall / 2, 26, tall, 4, k);
                ctx.fill();
            } else if (shape === 'corner') {
                if (i > 0) return;
                ctx.beginPath();
                ctx.moveTo(x, y); ctx.lineTo(x + 36, y); ctx.lineTo(x, y + 36); ctx.closePath();
                if (side === 'descendant') { ctx.moveTo(x + 8, y + 8); ctx.lineTo(x + 8, y + 20); ctx.lineTo(x + 20, y + 8); ctx.closePath(); }
                ctx.fill();
            } else if (shape === 'stripe') {
                // Solid, dashed and dotted: as the stripe tells the lines apart.
                const on = side === 'maternal' ? 12 : 6, step = side === 'paternal' ? each : side === 'maternal' ? 20 : 12;
                const from = y + each * i + (i === 0 ? 4 : 1), to = y + each * (i + 1) - (i === c.branches.length - 1 ? 4 : 1);
                for (let at = from; at < to; at += step) ctx.fillRect(x + 1, at, 10, Math.min(side === 'paternal' ? to - at : on, to - at));
            } else {
                // Along the card's rounded left edge.
                const r = Math.min(4, look.radius);
                ctx.beginPath();
                ctx.roundRect(x, y + each * i, 4, each, [i === 0 ? r : 0, 0, 0, i === c.branches.length - 1 ? r : 0]);
                ctx.fill();
            }
        });
    }

    /** The styles of the looks not met yet, all measured at once. */
    private readLooks(cards: readonly PictureCard[], width: number, fields: boolean): void {
        const missing = new Map<string, Set<string>>();
        for (const c of cards) {
            const known = this.looks.get(c.look);
            if (known && (!c.signal || known.dots.has(c.signal))) continue;
            const signals = missing.get(c.look) ?? new Set(known?.dots.keys());
            if (c.signal) signals.add(c.signal);
            missing.set(c.look, signals);
        }
        if (missing.size === 0) return;
        const host = document.createDocumentFragment();
        const probes: HTMLElement[] = [];
        for (const [look, signals] of missing) {
            const el = document.createElement('div');
            el.className = look;
            el.style.cssText = `left:0;top:0;width:${width}px;height:${PROBE_HEIGHT}px;visibility:hidden`;
            const avatar = look.includes('has-avatar')
                ? '<div class="card-avatar-wrap"><div class="card-avatar"><span class="avatar-initials">A</span></div></div>' : '';
            const name = '<div class="name"><span class="name-text">A</span></div>';
            el.innerHTML = (fields
                ? `<div class="card-body card-body--custom"><div class="card-head card-head--years">${avatar}<div class="card-head-text">${name}<div class="card-years">1</div></div></div></div>`
                : `${avatar}<div class="card-body">${name}<div class="birth-date"><span class="meta-text">1</span></div></div>`)
                + [...signals].map(s => `<span class="card-signal-dot ${s}"></span>`).join('');
            probes.push(el);
            host.append(el);
        }
        this.tree.append(host);
        [...missing.entries()].forEach(([look, signals], i) => this.looks.set(look, readLook(probes[i], [...signals])));
        for (const el of probes) el.remove();
    }
}

/** The height the looks are measured at: a card without details. */
const PROBE_HEIGHT = 64;

function readLook(el: HTMLElement, signals: readonly string[]): Look {
    const s = getComputedStyle(el), box = el.getBoundingClientRect(), scale = box.width / (el.offsetWidth || 1) || 1;
    const text = (t: Element | null): Text => {
        if (!t) return { left: 9, middle: PROBE_HEIGHT / 2, size: 0, font: '', color: 'transparent' };
        const r = t.getBoundingClientRect(), f = getComputedStyle(t);
        return {
            left: (r.left - box.left) / scale, middle: (r.top + r.height / 2 - box.top) / scale,
            size: parseFloat(f.fontSize), font: `${f.fontStyle} ${f.fontWeight} ${f.fontSize} ${f.fontFamily}`, color: f.color,
        };
    };
    const circle = el.querySelector('.card-avatar');
    let avatar: Look['avatar'] = null;
    if (circle) {
        const r = circle.getBoundingClientRect(), c = getComputedStyle(circle), b = parseFloat(c.borderTopWidth) || 0;
        if (r.width > 0) avatar = {
            x: (r.left + r.width / 2 - box.left) / scale, y: (r.top + r.height / 2 - box.top) / scale, r: r.width / 2 / scale - b / 2,
            ground: c.backgroundColor, border: c.borderTopColor, borderWidth: b, text: text(circle.querySelector('.avatar-initials')),
        };
    }
    const outline = parseFloat(s.outlineWidth) || 0;
    const side = (name: BranchSide): string => s.getPropertyValue(`--branch-${name}`).trim() || 'transparent';
    return {
        ground: s.backgroundColor, border: s.borderTopColor, borderWidth: parseFloat(s.borderTopWidth) || 0,
        dashed: s.borderTopStyle === 'dashed' || s.borderTopStyle === 'dotted',
        radius: parseFloat(s.borderTopLeftRadius) || 0, opacity: parseFloat(s.opacity),
        rings: shadowRings(s.boxShadow),
        outline: outline > 0 && s.outlineStyle !== 'none'
            ? { width: outline, color: s.outlineColor, offset: parseFloat(s.outlineOffset) || 0, dash: s.outlineStyle } : null,
        avatar, name: text(el.querySelector('.name-text')), years: text(el.querySelector('.meta-text, .card-years')),
        branch: { paternal: side('paternal'), maternal: side('maternal'), descendant: side('descendant') },
        dots: new Map(signals.map(name => {
            const d = getComputedStyle(el.querySelector(`.${CSS.escape(name)}`)!);
            return [name, { ground: d.backgroundColor, border: d.borderTopColor }];
        })),
    };
}

/** The sharp rings of a computed `box-shadow` (no offset, no blur), the widest first; its soft shadows are not seen from far. */
export function shadowRings(shadow: string): Ring[] {
    const rings: Ring[] = [];
    for (const m of shadow.matchAll(/((?:rgba?|color|oklab|oklch|lab|lch|hsla?)\([^)]*\)|#[0-9a-f]+) 0px 0px 0px ([\d.]+)px(?! inset)/gi)) {
        rings.push({ color: m[1], width: parseFloat(m[2]) });
    }
    return rings.filter(r => r.width > 0).sort((a, b) => b.width - a.width);
}

/** A rounded box as the path; its corners square where the rounding would not show. */
function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, k: number): void {
    ctx.beginPath();
    if (r * k < 1) ctx.rect(x, y, w, h); else ctx.roundRect(x, y, w, h, r);
}

/** A row of the card: its words while they can be read, else a bar about as long. */
function words(ctx: CanvasRenderingContext2D, what: string, t: Text, x: number, y: number, room: number, scale: number): void {
    if (t.size === 0 || !what) return;
    ctx.fillStyle = t.color;
    if (t.size * scale >= TEXT_MIN_PX) {
        ctx.font = t.font;
        ctx.fillText(what, x + t.left, y + t.middle, room);
        return;
    }
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.35;
    ctx.fillRect(x + t.left, y + t.middle - t.size * 0.22, Math.min(room, what.length * t.size * 0.5), t.size * 0.44);
    ctx.globalAlpha = alpha;
}

/** A press that moved this far (px) is a drag. */
const DRAG_PX = 5;

/** What the picture needs of its host for the pointer: who stands at a place of the screen, and their real card. */
export interface PicturePointer {
    personAt(x: number, y: number): PersonId | null;
    /** Their card on the page, over the picture. */
    raise(id: PersonId): HTMLElement | null;
}

/** The mouse over a drawn card brings the real one; a click or a tap is that card's. */
export function wirePicture(el: HTMLElement, host: PicturePointer): void {
    el.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch' || e.buttons !== 0) return;
        const id = host.personAt(e.clientX, e.clientY);
        if (id) host.raise(id);
    });
    // A drag of the tree that started and ended over the picture is no click on who lies there.
    let pressed = { x: 0, y: 0 };
    el.addEventListener('pointerdown', (e) => { pressed = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('click', (e) => {
        const held = el.dataset.suppressClick === '1' || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > DRAG_PX;
        const id = held ? null : host.personAt(e.clientX, e.clientY);
        if (!id && !held) return;
        e.preventDefault();
        e.stopPropagation();
        if (!id) return;
        host.raise(id)?.dispatchEvent(new MouseEvent('click', {
            bubbles: true, cancelable: true, composed: true, view: window, detail: 1, clientX: e.clientX, clientY: e.clientY,
        }));
    });
}
