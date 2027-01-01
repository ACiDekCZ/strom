/**
 * The cards of a large tree drawn in parts (spec 160 K1.2): the ones on the
 * screen first, the rest in short batches, nearest the view first, with the
 * page answering between them. At the end the page is the same as drawn at
 * once. While a drawing runs, whoever needs a card asks for it here:
 * ensureCard() for one person, ensureAllCards() for the whole set; both draw
 * at once what is missing. With nothing waiting they cost nothing.
 *
 * No look of its own: no indicator and no stand-in for a card not drawn yet.
 */

import type { PersonId } from './types.js';

/** From this many cards a tree is drawn in parts; a smaller one in one go, as ever. */
export const DRAW_IN_PARTS = 200;
/**
 * From this many cards whoever needs the place of a card takes it from the
 * layout (cardPlaces), not from the page: the page need not have the card,
 * and reading thousands of them costs more than a frame.
 */
export const CARDS_FROM_LAYOUT = 1000;
/** How long one batch may take (ms; the cards are fitted in it too). */
export const BATCH_MS = 60;
/** A batch while the view moves: the frames of the pan go first. */
export const BATCH_MOVING_MS = 14;
/** The view counts as moving this long after its last change. */
const MOVING_MS = 160;
/** The first batch, before the cost of a card is known. */
const FIRST_COUNT = 8;
const MAX_COUNT = 120;
/** Each batch has a fixed cost too (style and layout of the page): smaller ones only make the whole longer. */
const MIN_COUNT = 4;
/** A tree comes in at most about so many batches (twice as many while the view moves): where the fixed cost alone is over the time of one, smaller ones never end. */
const MOST_BATCHES = 100;
/** A frame that does not come (a covered window): the drawing goes on without it. */
const FRAME_WAIT_MS = 250;

export interface CardBox { left: number; top: number; width: number; height: number }

export interface CardDrawingHost {
    /** Every person to draw, in the order of the cards on the page. */
    order: readonly PersonId[];
    /** Put these cards on the page, ready to be seen. */
    draw(ids: readonly PersonId[]): void;
    /** Of the waiting people: those on the screen and around it, nearest its middle first. */
    onScreen(waiting: ReadonlySet<PersonId>): PersonId[];
    /** Of the waiting people: nearest the middle of the view first. */
    nearest(waiting: ReadonlySet<PersonId>): PersonId[];
    box(id: PersonId): CardBox;
    /** All of it is on the page. */
    finished(): void;
    /** The first frame: everything on the screen in it (a tree drawn again is never seen part empty), or only what fits a batch or two. */
    wholeFirstFrame: boolean;
}

/** How many cards the next batch takes, from what the last one cost; `least`: never fewer. */
export function nextBatchCount(count: number, tookMs: number, budgetMs: number, least = MIN_COUNT): number {
    if (count <= 0) return Math.max(FIRST_COUNT, least);
    const perCard = Math.max(tookMs, 0.1) / count;
    // Never more than twice the last one: one cheap batch says little.
    return Math.max(MIN_COUNT, least, Math.min(MAX_COUNT, count * 2, Math.floor(budgetMs / perCard)));
}

/** The cards' places in the tree as laid out. */
export interface CardPlaces {
    /** Null: the view has no such card. */
    box(id: string): CardBox | null;
    /** Around every card. */
    bounds(): { left: number; top: number; right: number; bottom: number } | null;
    /** The left edge of the top generation. */
    topRowLeft(within: number): number;
    /** Everyone whose card meets the rectangle. */
    within(left: number, right: number, top: number, bottom: number): PersonId[];
}

let places: CardPlaces | null = null;
const marksSeen = new Set<string>();

/**
 * Whether a card of the tree shows this (a selector within a card). Of a large
 * tree, whose cards come and go with the view: whether one did since it was drawn.
 */
export function cardsShow(selector: string): boolean {
    if (marksSeen.has(selector)) return true;
    if (!document.querySelector(`#tree-canvas ${selector}`)) return false;
    if (places) marksSeen.add(selector);
    return true;
}

/** The places of a large tree's cards; null for a smaller one, whose cards are all on the page. */
export function cardPlaces(): CardPlaces | null {
    return places;
}

export function setCardPlaces(next: CardPlaces | null): void {
    places = next;
    marksSeen.clear();
}

/** What draws the view's cards: a tree in parts (CardDrawing), or only what the view shows (src/view-cards.ts). */
export interface CardsOnPage {
    cancel(): void;
    /** Cards to come are not on the page yet. */
    waiting(): boolean;
    /** Resolves when none is to come (or another drawing took over). */
    whenDone(): Promise<void>;
    /** The cards to come. */
    boxes(): Array<CardBox & { id: PersonId }>;
    /** These now, whatever the time. */
    drawNow(ids: Iterable<PersonId>): void;
    drawAll(): void;
    viewMoved(): void;
}

let current: CardsOnPage | null = null;

/** From now on it draws the cards, in place of the one before. */
export function putOnPage(next: CardsOnPage): void {
    current?.cancel();
    current = next;
}

export function takenOffPage(was: CardsOnPage): void {
    if (current === was) current = null;
}

export class CardDrawing implements CardsOnPage {
    private readonly toDraw: Set<PersonId>;
    private count = FIRST_COUNT;
    /** The same while the view moves: smaller, and what the rest had goes on after it. */
    private movingCount = FIRST_COUNT;
    private firstFrame = true;
    private movedAt = -Infinity;
    private frame: number | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private ended = false;
    private drawing = false;
    /** nearest(), kept until the view moves. */
    private queue: PersonId[] | null = null;
    private readonly done: Promise<void>;
    private resolveDone!: () => void;

    constructor(private readonly host: CardDrawingHost) {
        this.toDraw = new Set(host.order);
        this.done = new Promise(resolve => { this.resolveDone = resolve; });
    }

    /** Start: the cards on the screen come before the next frame, after the caller placed the view. */
    start(): void {
        putOnPage(this);
        document.addEventListener('visibilitychange', this.onHidden);
        document.addEventListener('keydown', this.onKey, true);
        window.addEventListener('beforeprint', this.onPrint);
        this.schedule(true);
    }

    /** Another drawing takes over (or the cards went): what was waiting is never drawn. */
    cancel(): void {
        if (!this.ended) this.end();
    }

    waiting(): boolean { return !this.ended; }
    whenDone(): Promise<void> { return this.done; }
    has(id: PersonId): boolean { return this.toDraw.has(id); }
    get left(): number { return this.toDraw.size; }

    boxes(): Array<CardBox & { id: PersonId }> {
        return [...this.toDraw].map(id => ({ id, ...this.host.box(id) }));
    }

    /** These now, whatever the time; people not waiting are passed by. */
    drawNow(ids: Iterable<PersonId>): void {
        if (this.ended) return;
        const now = [...ids].filter(id => this.toDraw.delete(id));
        if (now.length === 0) return;
        // A read of a card from within a batch never starts a batch of its own for the same card.
        const nested = this.drawing;
        this.drawing = true;
        try { this.host.draw(now); } finally { this.drawing = nested; }
        // The drawing may have been replaced by what it drew.
        if (!this.ended && !nested && this.toDraw.size === 0) {
            this.end();
            this.host.finished();
        }
    }

    drawAll(): void { this.drawNow(this.host.order); }

    /** The view moved: what came on the screen goes first. */
    viewMoved(): void {
        if (this.ended) return;
        this.queue = null;
        if (this.firstFrame) return;
        this.movedAt = performance.now();
        this.schedule(true);
    }

    private end(): void {
        this.ended = true;
        this.toDraw.clear();
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (this.timer !== null) clearTimeout(this.timer);
        document.removeEventListener('visibilitychange', this.onHidden);
        document.removeEventListener('keydown', this.onKey, true);
        window.removeEventListener('beforeprint', this.onPrint);
        takenOffPage(this);
        this.resolveDone();
    }

    /** A page in the background gets few timers and no frames: all at once, as ever. */
    private readonly onHidden = (): void => { if (document.hidden) this.drawAll(); };

    /** The browser prints the page: the whole tree is on the paper. */
    private readonly onPrint = (): void => { this.drawAll(); };

    /** Tab walks the cards in their order: the neighbours of the focused one are there (from outside, the first and the last). */
    private readonly onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Tab') return;
        const order = this.host.order;
        const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.person-card');
        const at = card?.dataset.id ? order.indexOf(card.dataset.id as PersonId) : -1;
        this.drawNow([order[0], order[order.length - 1], ...(at < 0 ? [] : [order[at - 1], order[at + 1]])].filter(id => id !== undefined));
    };

    private schedule(beforeFrame: boolean): void {
        if (this.ended) return;
        if (beforeFrame) {
            if (this.frame !== null) return;
            if (this.timer !== null) clearTimeout(this.timer);
            this.frame = requestAnimationFrame(() => this.step());
            this.timer = setTimeout(() => this.step(), FRAME_WAIT_MS);
        } else if (this.frame === null && this.timer === null) {
            this.timer = setTimeout(() => this.step(), 0);
        }
    }

    private step(): void {
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (this.timer !== null) clearTimeout(this.timer);
        this.frame = this.timer = null;
        if (this.ended) return;
        if (this.firstFrame) {
            this.firstFrame = false;
            const ids = this.host.onScreen(this.toDraw);
            if (this.host.wholeFirstFrame) this.drawNow(ids);
            else {
                // The very first drawing: as many as fit about two batches, the rest right after the frame.
                const from = performance.now();
                for (let at = 0; at < ids.length && performance.now() - from < 2 * BATCH_MS;) {
                    const take = ids.slice(at, at + this.count);
                    at += take.length;
                    this.batch(take, BATCH_MS);
                }
            }
        } else {
            const moving = performance.now() - this.movedAt < MOVING_MS;
            this.queue ??= this.host.nearest(this.toDraw);
            const take: PersonId[] = [];
            const count = moving ? Math.min(this.movingCount, this.count) : this.count;
            while (take.length < count && this.queue.length > 0) {
                const id = this.queue.shift()!;
                if (this.toDraw.has(id)) take.push(id);
            }
            this.batch(take, moving ? BATCH_MOVING_MS : BATCH_MS);
        }
        this.schedule(false);
    }

    private batch(ids: PersonId[], budget: number): void {
        const from = performance.now();
        this.drawNow(ids);
        const moving = budget < BATCH_MS;
        const least = Math.ceil(this.host.order.length / (moving ? 2 * MOST_BATCHES : MOST_BATCHES));
        const next = nextBatchCount(ids.length, performance.now() - from, budget, least);
        if (moving) this.movingCount = next;
        else this.count = next;
    }
}

/** The person's card is on the page after this, when the view has one. */
export function ensureCard(id: PersonId | string | null | undefined): void {
    if (current && id) current.drawNow([id as PersonId]);
}

/** The same for several people at once. */
export function ensureCards(ids: Iterable<PersonId>): void {
    current?.drawNow(ids);
}

/** Every card of the view is on the page after this (of a large tree those on the screen). */
export function ensureAllCards(): void {
    current?.drawAll();
}

/** The cards still waiting for their batch (their boxes are known: the layout gave them). */
export function waitingCardBoxes(): Array<CardBox & { id: PersonId }> {
    return current?.boxes() ?? [];
}

export function cardsWaiting(): boolean {
    return current?.waiting() ?? false;
}

/** Resolves when no card is to come (also through the ones that replaced it). */
export async function cardsDrawn(): Promise<void> {
    while (current?.waiting()) await current.whenDone();
}

/** The drawing running now ends, nothing more of it is drawn. */
export function cancelCardDrawing(): void {
    current?.cancel();
}

/** The view was panned or zoomed. */
export function cardViewMoved(): void {
    current?.viewMoved();
}
