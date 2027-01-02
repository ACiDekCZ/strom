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

import { canvasOrigin, canvasX } from './canvas-origin.js';
import { drawnImages, imageUrlNow, imageUrlWhileShown, IMAGE_PLACEHOLDER, POOL_REF_ATTR } from './image-src.js';
import { POOL_REF } from './image-ref.js';
import type { PersonId } from './types.js';

/** Below this height on the screen (px) the letters are only a bar. */
const TEXT_MIN_PX = 3;
/** From this scale a card's rows (11px and more) can be read: every text of every card is letters, below it every one a bar. */
export const DETAILS_READ_FROM = TEXT_MIN_PX / 11;
/** Below this the bars are too small to stand exactly where the texts do: what the cards say is not measured. */
const ROWS_FROM = TEXT_MIN_PX / 15;
/** What the cards say is measured for so many at once, and for no longer than this in one drawing (ms). */
const MEASURED_AT_ONCE = 40;
const MEASURE_MS = 60;
/** While the view moves along only so many, once in this time (ms), and none while it zooms: the rest comes once it stands still. */
const MEASURED_MOVING = 12;
const MEASURE_MOVING_EVERY_MS = 300;
/** What so many cards say is kept; over it only what is being drawn. */
const INKS_KEPT = 4000;
/** A photo whose address was let go before it was read is asked for again at most so many times. */
const PHOTO_TRIES = 3;
/** While the view zooms the picture is stretched no more than this. */
const STRETCH = 1.3;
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
    id: PersonId;
    /** The selected card is drawn larger than its place (index.html .person-card.focused). */
    grow: number;
    /** The lengths of its lines of details, for the bars. */
    details: readonly number[];
    left: number;
    top: number;
    height: number;
    /** The card's state classes, as its element would have them. */
    look: string;
    branches: readonly BranchSide[];
    name: string;
    /** The years under the name ('' with none). */
    years: string;
    /** What stands for the photo until it is read. */
    initials: string;
    /** The class of the signal's dot, null without one. */
    signal: string | null;
    /** An agent works on them: the ring in the corner, around the dot where there is one. */
    agent: boolean;
}

interface Box { left: number; right: number; top: number; bottom: number }
export interface PictureView extends Box { scale: number; moving: boolean }

interface Ring { width: number; color: string }
/** A soft shadow: moved down by `down`, soft over `blur`. */
interface Shade { color: string; down: number; blur: number }
interface Text { left: number; middle: number; size: number; font: string; color: string }
/** One text of a card where its element has it: from `left`, on the line `base`. */
interface Run { text: string; left: number; base: number; width: number; size: number; font: string; color: string }
/** A part of a card that stands on it (the status mark and its dots, a tab on the edge): a framed box. */
interface Mark { left: number; top: number; width: number; height: number; radius: number; ground: string; border: string; borderWidth: number; shade: Shade | null; dash: string }
/** What a card says, read from its element; `look`: the classes its colours came from and the zoom its rows end for. */
interface Ink { look: string; runs: Run[]; marks: Mark[]; icons: Icon[]; photo: Photo | null }
interface Icon { image: HTMLImageElement; left: number; top: number; width: number; height: number }
/** A head's photo: `key` its pool key (or its address), `image` once it can be drawn; until then the initials stand there. */
interface Photo extends Omit<Icon, 'image'> { of: PersonId; key: string; pooled: boolean; image: HTMLImageElement | null; radius: number }
/** The elements of what cards say: made (not on the page), then their names fitted on it. */
export interface PictureMeasure {
    of(cards: readonly PictureCard[]): HTMLElement[];
    fit(els: readonly HTMLElement[]): void;
}
interface Look {
    ground: string; border: string; borderWidth: number; dashed: boolean; radius: number; opacity: number;
    rings: Ring[];
    shade: Shade | null;
    outline: (Ring & { offset: number; dash: string }) | null;
    avatar: { x: number; y: number; r: number; ground: string; border: string; borderWidth: number; text: Text } | null;
    name: Text;
    years: Text;
    branch: Record<BranchSide, string>;
    dots: Map<string, { ground: string; border: string }>;
    /** The agent's ring: its ground, its faint circle and the arc on it. */
    agent: { ground: string; ring: string; arc: string };
}

export class CardPicture {
    readonly element: HTMLCanvasElement;
    private drawnFor: (Box & { scale: number; at: number; down: number; k: number; zoom: string }) | null = null;
    private looks = new Map<string, Look>();
    private inks = new Map<PersonId, Ink>();
    private icons = new Map<string, HTMLImageElement>();
    /** The photos read, by their keys: kept while the cards are read again, so none blinks. */
    private photos = new Map<string, HTMLImageElement>();
    /** The photos being read, by their keys. */
    private asked = new Map<string, Set<Photo>>();
    /** Photos that came since the last frame, and what the picture was drawn with: their heads alone are drawn again. */
    private arrived = new Set<PersonId>();
    private frame = 0;
    private last: { cards: Map<PersonId, PictureCard>; width: number; fields: boolean; shape: string } | null = null;
    private readonly photosOff: () => void;
    /** Cards of the picture not measured yet, and when some were the last time. */
    private unread = false;
    private measuredAt = 0;

    private readonly looksChanged: MutationObserver;

    /** `changed`: the theme or the shape of the lineage marks is another (or more of the cards is to be measured), it is to be drawn again. */
    constructor(private readonly tree: HTMLElement, private readonly changed: () => void) {
        this.element = document.createElement('canvas');
        this.element.className = 'cards-picture';
        this.element.setAttribute('aria-hidden', 'true');
        this.photosOff = drawnImages(key => [...this.asked.get(key) ?? []].some(p => this.shows(p)), () => {
            this.askAgain(this.inks.keys());
        });
        this.looksChanged = new MutationObserver(() => { this.forget(); changed(); });
        this.looksChanged.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        this.looksChanged.observe(document.body, { attributes: true, attributeFilter: ['data-branch-marker'] });
    }

    /** The cards' styles may be others now (drawn anew, a theme): read them again. */
    forget(): void {
        this.looks.clear();
        this.inks.clear();
        this.drawnFor = null;
    }

    /** It no longer shows what the cards would (a highlight, a signal). */
    stale(): void { this.drawnFor = null; }

    /** What it holds covers the view at this scale; while the view moves also at one near it. */
    holds(v: PictureView, moving = false): boolean {
        const d = this.drawnFor;
        if (this.unread && (!moving || (d?.scale === v.scale && performance.now() > this.measuredAt + MEASURE_MOVING_EVERY_MS))) return false;
        return !!d && this.element.isConnected
            && ((d.scale === v.scale && (moving || d.zoom === this.zoomOfRows())) || (moving && v.scale < d.scale * STRETCH && v.scale * STRETCH > d.scale))
            && v.left >= d.left && v.right <= d.right && v.top >= d.top && v.bottom <= d.bottom;
    }

    /** The zoom the styles hold now, where the rows of a card end by it: the status mark grows from far (index.html .zoom-far). */
    private zoomOfRows(): string {
        const on = this.tree.classList;
        return on.contains('zoom-tiny') ? 'tiny' : on.contains('zoom-far') ? this.tree.style.getPropertyValue('--tree-zoom') : '';
    }

    /** The tree's canvas counts from elsewhere (src/canvas-origin.ts). */
    place(): void {
        const d = this.drawnFor;
        if (d) this.element.style.transform = shiftOf(d.at, d.down, d.k);
    }

    /** Draw the cards `of` gives for the part of `tree` (the box of all cards) around the view. */
    draw(v: PictureView, tree: Box, cardWidth: number, fields: boolean,
        of: (left: number, right: number, top: number, bottom: number) => PictureCard[], measure: PictureMeasure): void {
        const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
        const k = v.scale * dpr;
        // No larger than the tree: the empty part of the screen costs nothing.
        const padX = (v.right - v.left) * MARGIN, padY = (v.bottom - v.top) * MARGIN, edge = EDGE_PX / v.scale;
        const zooms = v.moving && !!this.drawnFor && this.drawnFor.scale !== v.scale;
        const from = { left: Math.max(v.left - padX, tree.left - edge), top: Math.max(v.top - padY, tree.top - edge) };
        const to = { right: Math.min(v.right + padX, tree.right + edge), bottom: Math.min(v.bottom + padY, tree.bottom + edge) };
        // In steps, or each frame of a zoom would take a new bitmap.
        const size = (length: number): number => Math.max(1, Math.ceil(length * k / SIZE_STEP)) * SIZE_STEP;
        const wide = size(to.right - from.left), high = size(to.bottom - from.top);
        // On whole pixels of the screen: the canvas's own place on it is whole (ZoomPan rounds the pan), counted from its origin.
        const left = Math.round((from.left - canvasOrigin()) * k) / k + canvasOrigin(), top = Math.round(from.top * k) / k;
        const el = this.element;
        if (el.width !== wide || el.height !== high) { el.width = wide; el.height = high; }
        // Made small by a transform: a canvas laid out to part of a pixel is stretched to the whole one, its words blurred.
        el.style.cssText = `width:${wide}px;height:${high}px;transform:${shiftOf(left, top, k)}`;
        if (!el.isConnected) {
            const lines = this.tree.querySelector(':scope > #tree-lines');
            if (lines) lines.after(el); else this.tree.prepend(el);
        }
        const right = left + wide / k, bottom = top + high / k;
        // Past the tree there is nothing to draw: covered as well.
        this.drawnFor = {
            left: from.left > v.left ? -Infinity : left, right: to.right < v.right ? Infinity : right,
            top: from.top > v.top ? -Infinity : top, bottom: to.bottom < v.bottom ? Infinity : bottom,
            scale: v.scale, at: left, down: top, k, zoom: this.zoomOfRows(),
        };
        const ctx = el.getContext('2d');
        if (!ctx) return;
        // A mark reaches out of its card (a dot, a ring): the cards just outside too.
        const out = 2 * DOT_SCREEN_PX / v.scale;
        const cards = of(left - out, right + out, top - out, bottom + out);
        this.readLooks(cards, cardWidth, fields);
        const all = v.scale < ROWS_FROM || this.readInks(cards, v, cardWidth, measure, zooms);
        this.unread = !all;
        this.askAgain(cards.map(c => c.id));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, wide, high);
        ctx.setTransform(k, 0, 0, k, -left * k, -top * k);
        ctx.textBaseline = 'alphabetic';
        const shape = document.body.dataset.branchMarker ?? '';
        for (const c of cards) this.drawCard(ctx, c, this.looks.get(c.look)!, cardWidth, v.scale, k, shape, fields);
        this.last = { cards: new Map(cards.map(c => [c.id, c])), width: cardWidth, fields, shape };
        this.arrived.clear();
        ctx.globalAlpha = 1;
        if (!all && !v.moving) this.changed();
    }

    /** What the cards say, of those not read yet: the ones on the screen first; false when some are left for the next drawing. */
    private readInks(cards: readonly PictureCard[], v: PictureView, width: number, measure: PictureMeasure, zooms: boolean): boolean {
        const zoom = this.zoomOfRows(), lookOf = (c: PictureCard): string => `${wordsLook(c.look)}|${zoom}`;
        const other = cards.filter(c => this.inks.get(c.id)?.look !== lookOf(c));
        // Measured at another zoom: good enough until the view rests (a row ends a letter sooner or later).
        const missing = v.moving ? other.filter(c => this.inks.get(c.id)?.look.split('|')[0] !== wordsLook(c.look)) : other;
        if (missing.length < other.length && this.drawnFor) this.drawnFor.zoom = 'another';
        if (missing.length === 0) { this.dropPhotos(); return true; }
        // The photos are only of the cards it shows: each holds its decoded picture.
        const many = this.inks.size > INKS_KEPT, drawn = new Set(cards.map(c => c.id));
        let gone = false;
        for (const [id, ink] of this.inks) if ((many || ink.photo) && !drawn.has(id)) { this.inks.delete(id); gone = true; }
        if (gone) this.dropPhotos();
        const seen = (c: PictureCard): number => c.left < v.right && c.left + width > v.left && c.top < v.bottom && c.top + c.height > v.top ? 0 : 1;
        missing.sort((a, b) => seen(a) - seen(b));
        // Bars either way: about where the rows are will do until the view rests.
        if (zooms || (v.moving && v.scale < DETAILS_READ_FROM)) return false;
        const until = performance.now() + (v.moving ? 0 : MEASURE_MS), step = v.moving ? MEASURED_MOVING : MEASURED_AT_ONCE;
        for (let at = 0; at < missing.length; at += step) {
            if (at > 0 && performance.now() >= until) return false;
            const some = missing.slice(at, at + step), els = measure.of(some);
            this.tree.append(...els);
            try {
                measure.fit(els);
                const inks = els.map((el, i) => this.read(el, some[i].id));
                some.forEach((c, i) => this.keep(c.id, { look: lookOf(c), ...inks[i] }));
            } finally { for (const el of els) el.remove(); }
            this.measuredAt = performance.now();
        }
        this.dropPhotos();
        return true;
    }

    /** What a card says is known: its photo is asked for. */
    private keep(id: PersonId, ink: Ink): void {
        this.inks.set(id, ink);
        if (ink.photo && !ink.photo.image) this.ask(ink.photo);
    }

    /** What cards standing on the page say, read off them as they are: the picture that takes their place says it at once. */
    learn(cards: readonly (readonly [PictureCard, HTMLElement])[]): void {
        const zoom = this.zoomOfRows();
        for (const [c, el] of cards) if (!el.matches(':hover')) this.keep(c.id, { look: `${wordsLook(c.look)}|${zoom}`, ...this.read(el, c.id) });
    }

    /** What one card says and what stands on it. */
    private read(el: HTMLElement, id: PersonId): Omit<Ink, 'look'> {
        const at = el.getBoundingClientRect(), scale = at.width / (el.offsetWidth || 1) || 1;
        const placeOf = (part: Element): Omit<Icon, 'image'> => {
            const r = part.getBoundingClientRect();
            return { left: (r.left - at.left) / scale, top: (r.top - at.top) / scale, width: r.width / scale, height: r.height / scale };
        };
        const marks: Mark[] = [], icons: Icon[] = [];
        for (const on of el.querySelectorAll<HTMLElement>(ON_CARD)) {
            for (const part of [on, ...on.querySelectorAll<HTMLElement>('*')]) {
                if (!isSeen(part) || part.parentElement?.closest('svg')) continue;
                const place = placeOf(part);
                if (place.width === 0) continue;
                if (part instanceof SVGElement) { icons.push({ image: this.iconOf(part, place.width, place.height), ...place }); continue; }
                const f = getComputedStyle(part), grown = place.width / (part.offsetWidth || 1) || 1;
                const borderWidth = f.borderTopStyle === 'none' ? 0 : (parseFloat(f.borderTopWidth) || 0) * grown;
                if (borderWidth === 0 && f.backgroundColor === 'rgba(0, 0, 0, 0)') continue;
                const radius = f.borderTopLeftRadius;
                marks.push({
                    ...place, radius: Math.min(place.height / 2, radius.endsWith('%') ? place.width * parseFloat(radius) / 100 : (parseFloat(radius) || 0) * grown),
                    ground: f.backgroundColor, border: f.borderTopColor, borderWidth, shade: softShadow(f.boxShadow), dash: f.borderTopStyle,
                });
            }
        }
        const img = el.querySelector<HTMLImageElement>('.card-avatar img');
        let photo: Photo | null = null;
        // By its key: an element just made (or off the screen) has only the placeholder as its address.
        const pool = img?.getAttribute(POOL_REF_ATTR), key = pool || img?.getAttribute('src');
        if (img && key && key !== IMAGE_PLACEHOLDER) {
            const place = placeOf(img), f = getComputedStyle(img.parentElement!);
            const radius = f.borderTopLeftRadius;
            photo = { of: id, key, pooled: !!pool, image: this.photos.get(key) ?? null, ...place, radius: radius.endsWith('%') ? place.width * parseFloat(radius) / 100 : Math.max(0, (parseFloat(radius) || 0) - (parseFloat(f.borderTopWidth) || 0)) };
        }
        return { runs: readRuns(el), marks, icons, photo };
    }

    /** Whether a photo is still one of the picture (its card not read again nor gone). */
    private shows(p: Photo): boolean { return this.inks.get(p.of)?.photo === p; }

    /** Read a photo; once it is there the head is drawn with it. One that does not come leaves the initials. */
    private ask(p: Photo, tries = PHOTO_TRIES): void {
        let all = this.asked.get(p.key);
        if (!all) this.asked.set(p.key, all = new Set());
        all.add(p);
        const done = (image: HTMLImageElement | null): void => {
            all.delete(p);
            if (all.size === 0 && this.asked.get(p.key) === all) this.asked.delete(p.key);
            if (!image || !this.shows(p)) return;
            // The same photo of several people is held once.
            p.image = this.photos.get(p.key) ?? image;
            this.photos.set(p.key, p.image);
            this.arrived.add(p.of);
            this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.drawArrived(); });
        };
        const show = (url: string): void => {
            if (!url || !this.shows(p)) { done(null); return; }
            const image = new Image();
            image.onload = () => done(image);
            image.onerror = () => {
                // The address was let go meanwhile: read again.
                const again = p.pooled && tries > 1 && this.shows(p) && imageUrlNow(POOL_REF + p.key) !== url;
                done(null);
                if (again) this.ask(p, tries - 1);
            };
            image.src = url;
        };
        if (p.pooled) imageUrlWhileShown(p.key).then(show, () => done(null)); else show(p.key);
    }

    /** The photos that did not come (one being read is not asked for twice). */
    private askAgain(ids: Iterable<PersonId>): void {
        for (const id of ids) {
            const p = this.inks.get(id)?.photo;
            if (p && !p.image && !this.asked.get(p.key)?.has(p)) this.ask(p);
        }
    }

    /** The heads whose photos came, each in its place of the picture as it is. */
    private drawArrived(): void {
        const d = this.drawnFor, last = this.last, ctx = this.element.getContext('2d'), ids = [...this.arrived];
        this.arrived.clear();
        // To be drawn whole anyway.
        if (!d || !last || !ctx) return;
        for (const id of ids) {
            const c = last.cards.get(id), look = c && this.looks.get(c.look), a = look?.avatar;
            if (!c || !look || !a) continue;
            // On whole pixels, or its edge would stay as a faint line.
            const r = (a.r + a.borderWidth) * c.grow, down = last.fields ? 0 : (c.height - PROBE_HEIGHT) / 2;
            const x = c.left + last.width / 2 + (a.x - last.width / 2) * c.grow, y = c.top + c.height / 2 + (a.y + down - c.height / 2) * c.grow;
            const left = Math.floor((x - r - d.at) * d.k), top = Math.floor((y - r - d.down) * d.k);
            const wide = Math.ceil((x + r - d.at) * d.k) - left, high = Math.ceil((y + r - d.down) * d.k) - top;
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.beginPath();
            ctx.rect(left, top, wide, high);
            ctx.clip();
            ctx.clearRect(left, top, wide, high);
            ctx.setTransform(d.k, 0, 0, d.k, -d.at * d.k, -d.down * d.k);
            this.drawCard(ctx, c, look, last.width, d.scale, d.k, last.shape, last.fields);
            ctx.restore();
        }
    }

    /** The photos no card of the picture has any more: each holds its decoded picture. */
    private dropPhotos(): void {
        if (this.photos.size === 0) return;
        const used = new Set<string>();
        for (const ink of this.inks.values()) if (ink.photo) used.add(ink.photo.key);
        for (const key of this.photos.keys()) if (!used.has(key)) this.photos.delete(key);
    }

    /** Once it is there the cards are drawn with it. */
    private loaded(image: HTMLImageElement, src: string): HTMLImageElement {
        image.onload = () => { this.stale(); this.changed(); };
        image.src = src;
        return image;
    }

    /** An icon of the page as an image in its colours. */
    private iconOf(svg: SVGElement, width: number, height: number): HTMLImageElement {
        const f = getComputedStyle(svg), key = `${svg.outerHTML}|${f.color}|${Math.round(width)}`;
        let image = this.icons.get(key);
        if (!image) {
            const copy = svg.cloneNode(true) as SVGElement;
            copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
            // Sharp also where the card is drawn larger than it is laid out.
            copy.setAttribute('width', String(width * 2));
            copy.setAttribute('height', String(height * 2));
            copy.setAttribute('style', `color:${f.color};fill:${f.fill};stroke:${f.stroke}`);
            image = this.loaded(new Image(), `data:image/svg+xml,${encodeURIComponent(copy.outerHTML)}`);
            this.icons.set(key, image);
        }
        return image;
    }

    /** Away with it and its memory. */
    remove(): void {
        this.looksChanged.disconnect();
        this.photosOff();
        cancelAnimationFrame(this.frame);
        this.element.remove();
        this.element.width = this.element.height = 0;
        this.drawnFor = null;
        this.inks.clear();
        this.icons.clear();
        this.photos.clear();
        this.asked.clear();
        this.last = null;
    }

    private drawCard(ctx: CanvasRenderingContext2D, c: PictureCard, look: Look, w: number, scale: number, k: number,
        shape: string, fields: boolean): void {
        const { left: x, top: y, height: h } = c;
        if (c.grow !== 1) {
            ctx.save();
            ctx.translate(x + w / 2, y + h / 2);
            ctx.scale(c.grow, c.grow);
            ctx.translate(-x - w / 2, -y - h / 2);
        }
        ctx.globalAlpha = look.opacity;
        if (look.shade && scale >= ROWS_FROM) drawShade(ctx, look.shade, x, y, w, h, look.radius, k);
        // The outermost ring first: each next one covers its inside, as the page's shadows do.
        for (const r of look.rings) {
            ctx.fillStyle = r.color;
            box(ctx, x - r.width, y - r.width, w + 2 * r.width, h + 2 * r.width, look.radius + r.width, k);
            ctx.fill();
        }
        ctx.fillStyle = look.ground;
        box(ctx, x, y, w, h, look.radius, k);
        ctx.fill();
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
        if (shape) this.drawBranch(ctx, c, look, shape, k);
        if (look.outline) {
            const o = look.outline, d = o.offset + o.width / 2;
            ctx.strokeStyle = o.color;
            ctx.lineWidth = o.width;
            if (o.dash !== 'solid') ctx.setLineDash(o.dash === 'dotted' ? [o.width, o.width] : [3 * o.width, 3 * o.width]);
            box(ctx, x - d, y - d, w + 2 * d, h + 2 * d, look.radius + d, k);
            ctx.stroke();
            ctx.setLineDash([]);
        }
        const a = look.avatar, ink = scale < ROWS_FROM ? undefined : this.inks.get(c.id);
        // With details the head stands at the card's top, without them in its middle.
        const down = fields ? 0 : (h - PROBE_HEIGHT) / 2;
        if (a) {
            ctx.beginPath();
            ctx.arc(x + a.x, y + a.y + down, a.r, 0, 7);
            ctx.fillStyle = a.ground;
            ctx.fill();
            if (ink?.photo?.image) drawPhoto(ctx, ink.photo, ink.photo.image, x, y, k);
            else if (ink?.photo && c.initials) {
                ctx.fillStyle = a.text.color;
                ctx.font = a.text.font;
                const width = ctx.measureText(c.initials).width, left = x + a.x - width / 2, middle = y + a.y + down;
                if (scale >= DETAILS_READ_FROM) ctx.fillText(c.initials, left, middle + a.text.size * 0.35);
                else bar(ctx, left, middle, width, a.text.size);
                // The circle again, for its edge.
                ctx.beginPath();
                ctx.arc(x + a.x, y + a.y + down, a.r, 0, 7);
            }
            if (a.borderWidth > 0) { ctx.strokeStyle = a.border; ctx.lineWidth = a.borderWidth; ctx.stroke(); }
        }
        if (ink) {
            for (const m of ink.marks) drawMark(ctx, m, x, y, k);
            for (const i of ink.icons) if (i.image.complete && i.image.naturalWidth > 0) ctx.drawImage(i.image, x + i.left, y + i.top, i.width, i.height);
            for (const r of ink.runs) {
                ctx.fillStyle = r.color;
                if (scale >= DETAILS_READ_FROM) {
                    ctx.font = r.font;
                    ctx.fillText(r.text, x + r.left, y + r.base);
                } else bar(ctx, x + r.left, y + r.base - r.size * 0.32, r.width, r.size);
            }
        } else {
            // Too small for letters (or not measured yet): bars about where the rows are.
            const room = w - look.name.left - 9, row = (t: Text, length: number, left = t.left, middle = t.middle): void => {
                if (t.size === 0 || length === 0) return;
                ctx.fillStyle = t.color;
                bar(ctx, x + left, y + down + middle, Math.min(left === t.left ? room : w - left - 9, length * t.size * 0.5), t.size);
            };
            row(look.name, c.name.length);
            row(look.years, c.years.length);
            c.details.forEach((length, i) => {
                const at = look.years.middle + 20 + i * 17;
                if (at < h - 8) row(look.years, length, 12, at);
            });
        }
        // As on the card: none below the smallest zoom (index.html .zoom-tiny); the arc stands still.
        if (c.agent && !this.tree.classList.contains('zoom-tiny')) {
            const d = Math.max(DOT_PX, DOT_SCREEN_PX / scale), r = (c.signal ? d * 4 / 3 : d) / 2;
            const cx = x + w - 0.1 * d, cy = y + 0.1 * d;
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, 7);
            ctx.fillStyle = look.agent.ground;
            ctx.fill();
            ctx.lineWidth = 2;
            for (const [color, from, to] of [[look.agent.ring, 0, 2 * Math.PI], [look.agent.arc, -0.75 * Math.PI, 0.25 * Math.PI]] as const) {
                ctx.beginPath();
                ctx.arc(cx, cy, r - 1, from, to);
                ctx.strokeStyle = color;
                ctx.stroke();
            }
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
        if (c.grow !== 1) ctx.restore();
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
                const r = look.radius, from = y + each * i, to = from + each, in4 = r > 4 ? r - Math.sqrt(r * r - (r - 4) * (r - 4)) : 0;
                const turn = r > 4 ? Math.acos((r - 4) / r) : Math.PI / 2;
                ctx.beginPath();
                if (i === 0) { ctx.moveTo(x + 4, from + in4); ctx.arc(x + r, from + r, r, Math.PI + turn, Math.PI, true); }
                else { ctx.moveTo(x + 4, from); ctx.lineTo(x, from); }
                if (i === c.branches.length - 1) { ctx.arc(x + r, to - r, r, Math.PI, Math.PI - turn, true); ctx.lineTo(x + 4, to - in4); }
                else { ctx.lineTo(x, to); ctx.lineTo(x + 4, to); }
                ctx.closePath();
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
            // A card only to read the styles from: not one over the picture (index.html .from-far).
            el.className = `${look} picture-probe`;
            el.style.cssText = `left:0;top:0;width:${width}px;height:${PROBE_HEIGHT}px;visibility:hidden`;
            const avatar = look.includes('has-avatar')
                ? '<div class="card-avatar-wrap"><div class="card-avatar"><span class="avatar-initials">A</span></div></div>' : '';
            const name = '<div class="name"><span class="name-text">A</span></div>';
            el.innerHTML = (fields
                ? `<div class="card-body card-body--custom"><div class="card-head card-head--years">${avatar}<div class="card-head-text">${name}<div class="card-years">1</div></div></div></div>`
                : `${avatar}<div class="card-body">${name}<div class="birth-date"><span class="meta-text">1</span></div></div>`)
                + [...signals].map(s => `<span class="card-signal-dot ${s}"></span>`).join('') + '<span class="card-agent-dot"></span>';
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
    const ring = getComputedStyle(el.querySelector('.card-agent-dot')!);
    const side = (name: BranchSide): string => s.getPropertyValue(`--branch-${name}`).trim() || 'transparent';
    return {
        ground: s.backgroundColor, border: s.borderTopColor, borderWidth: parseFloat(s.borderTopWidth) || 0,
        dashed: s.borderTopStyle === 'dashed' || s.borderTopStyle === 'dotted',
        radius: parseFloat(s.borderTopLeftRadius) || 0, opacity: parseFloat(s.opacity),
        rings: shadowRings(s.boxShadow), shade: softShadow(s.boxShadow),
        outline: outline > 0 && s.outlineStyle !== 'none'
            ? { width: outline, color: s.outlineColor, offset: parseFloat(s.outlineOffset) || 0, dash: s.outlineStyle } : null,
        avatar, name: text(el.querySelector('.name-text')), years: text(el.querySelector('.meta-text, .card-years')),
        branch: { paternal: side('paternal'), maternal: side('maternal'), descendant: side('descendant') },
        dots: new Map(signals.map(name => {
            const d = getComputedStyle(el.querySelector(`.${CSS.escape(name)}`)!);
            return [name, { ground: d.backgroundColor, border: d.borderTopColor }];
        })),
        agent: { ground: ring.backgroundColor, ring: ring.borderBottomColor, arc: ring.borderTopColor },
    };
}

/** The sharp rings of a computed `box-shadow` (no offset, no blur), the widest first. */
export function shadowRings(shadow: string): Ring[] {
    const rings: Ring[] = [];
    for (const m of shadow.matchAll(/((?:rgba?|color|oklab|oklch|lab|lch|hsla?)\([^)]*\)|#[0-9a-f]+) 0px 0px 0px ([\d.]+)px(?! inset)/gi)) {
        rings.push({ color: m[1], width: parseFloat(m[2]) });
    }
    return rings.filter(r => r.width > 0).sort((a, b) => b.width - a.width);
}

/** A rounded box as the path; its corners square where the rounding would not show. */
/** Where the picture stands on the tree's canvas, a pixel of it a pixel of the screen. */
const shiftOf = (left: number, top: number, k: number): string => `translate(${canvasX(left)}px,${top}px) scale(${1 / k})`;

/** The first soft shadow of a computed `box-shadow` that falls straight down. */
export function softShadow(shadow: string): Shade | null {
    const m = /((?:rgba?|color|oklab|oklch|lab|lch|hsla?)\([^)]*\)|#[0-9a-f]+) 0px (-?[\d.]+)px ([\d.]+)px 0px(?! inset)/i.exec(shadow);
    return m && parseFloat(m[3]) > 0 ? { color: m[1], down: parseFloat(m[2]), blur: parseFloat(m[3]) } : null;
}

/** A soft shadow as three boxes over each other: a blurred one for each card would cost the smooth move. */
function drawShade(ctx: CanvasRenderingContext2D, s: Shade, x: number, y: number, w: number, h: number, r: number, k: number): void {
    const alpha = ctx.globalAlpha;
    ctx.fillStyle = s.color;
    ctx.globalAlpha = alpha / 3;
    for (const out of [s.blur / 2, s.blur / 4, 0]) {
        box(ctx, x - out, y + s.down - out, w + 2 * out, h + 2 * out, r + out, k);
        ctx.fill();
    }
    ctx.globalAlpha = alpha;
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, k: number): void {
    ctx.beginPath();
    if (r * k < 1) ctx.rect(x, y, w, h); else ctx.roundRect(x, y, w, h, r);
}

/** A row too small to be read: a bar as long as its words, around `middle`. */
function bar(ctx: CanvasRenderingContext2D, x: number, middle: number, length: number, size: number): void {
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.35;
    ctx.fillRect(x, middle - size * 0.22, length, size * 0.44);
    ctx.globalAlpha = alpha;
}

/** The classes that change what a card says or its colours: the highlights around it do not. */
function wordsLook(look: string): string {
    return look.replace(/ (?:search-|path-|sel-|window-selected|evl-|branch-|shown-here|indirect)\S*/g, '');
}

let ruler: CanvasRenderingContext2D | null = null;
/** Of a font: how high of its box the line of the letters is. */
const ascents = new Map<string, number>();

/** Every text of a card's element with its place, as the page sets it; one the page cuts ends in "…" here too. */
function readRuns(el: HTMLElement): Run[] {
    ruler ??= document.createElement('canvas').getContext('2d');
    if (!ruler) return [];
    const box = el.getBoundingClientRect(), scale = box.width / (el.offsetWidth || 1) || 1, runs: Run[] = [];
    const range = document.createRange(), texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        let text = (node.nodeValue ?? '').trimEnd();
        // Initials under a photo: they stand for it only until it is there (drawCard).
        if (!text.trim() || node.parentElement?.matches('.avatar-initials.is-under')) continue;
        range.setStart(node, 0);
        range.setEnd(node, text.length);
        const r = range.getBoundingClientRect(), parent = node.parentElement!;
        if (r.width === 0 || !isSeen(parent)) continue;
        const f = getComputedStyle(parent), mark = parent.closest<HTMLElement>('.card-status-mark');
        const size = parseFloat(f.fontSize) * (mark ? grownBy(mark, scale) : 1), font = `${f.fontStyle} ${f.fontWeight} ${size}px ${f.fontFamily}`;
        let up = ascents.get(font);
        ruler.font = font;
        if (up === undefined) {
            const m = ruler.measureText('x');
            ascents.set(font, up = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) || 0.8);
        }
        let width = r.width / scale;
        // The nearest box that cuts it.
        let end = Infinity;
        for (let e: HTMLElement | null = parent; e && e !== el; e = e.parentElement) {
            if (e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'visible') end = Math.min(end, e.getBoundingClientRect().right);
        }
        const room = (end - r.left) / scale;
        if (room <= 0) continue;
        if (width > room + 0.1) {
            // Its first letter is always there, as the page does it.
            let from = (text.codePointAt(0) ?? 0) > 0xffff ? 2 : 1, to = text.length;
            while (from < to) {
                const mid = (from + to + 1) >> 1;
                if (ruler.measureText(`${text.slice(0, mid)}…`).width <= room) from = mid; else to = mid - 1;
            }
            text = `${text.slice(0, from).replace(/[\uD800-\uDBFF]$/, '')}…`;
            width = room;
        }
        runs.push({
            text, left: (r.left - box.left) / scale, base: (r.top + r.height * up - box.top) / scale, width,
            size, font, color: f.color,
        });
    }
    return runs;
}

/** How much larger than laid out a part of a card is drawn (the status mark from far). */
const grownBy = (el: HTMLElement, scale: number): number => el.getBoundingClientRect().width / (el.offsetWidth || 1) / scale || 1;

/** What of a card stands on it besides its words and the head: the lock, the status mark, the tabs on its edges. */
const ON_CARD = ':scope > :is(.lock-icon, .card-status-mark, .card-edge)';

/** Not one the styles keep for the pointer, nor a bubble. */
function isSeen(el: Element): boolean {
    // Words kept for a screen reader alone.
    if (el instanceof HTMLElement && el.offsetWidth <= 1) return getComputedStyle(el).clipPath === 'none';
    return el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
}

/** A photo in its frame, cut to it as the page does (object-fit: cover). */
function drawPhoto(ctx: CanvasRenderingContext2D, p: Photo, image: HTMLImageElement, x: number, y: number, k: number): void {
    const { naturalWidth: w, naturalHeight: h } = image;
    if (w === 0) return;
    const part = Math.min(w / p.width, h / p.height), sw = p.width * part, sh = p.height * part;
    ctx.save();
    box(ctx, x + p.left, y + p.top, p.width, p.height, p.radius, k);
    ctx.clip();
    ctx.drawImage(image, (w - sw) / 2, (h - sh) / 2, sw, sh, x + p.left, y + p.top, p.width, p.height);
    ctx.restore();
}

function drawMark(ctx: CanvasRenderingContext2D, m: Mark, x: number, y: number, k: number): void {
    const b = m.borderWidth;
    if (m.shade) drawShade(ctx, m.shade, x + m.left, y + m.top, m.width, m.height, m.radius, k);
    box(ctx, x + m.left + b / 2, y + m.top + b / 2, m.width - b, m.height - b, Math.max(0, m.radius - b / 2), k);
    ctx.fillStyle = m.ground;
    ctx.fill();
    if (b === 0) return;
    ctx.strokeStyle = m.border;
    ctx.lineWidth = b;
    if (m.dash === 'dashed') ctx.setLineDash([3 * b, 2 * b]);
    else if (m.dash === 'dotted') ctx.setLineDash([b, 1.5 * b]);
    ctx.stroke();
    ctx.setLineDash([]);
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
