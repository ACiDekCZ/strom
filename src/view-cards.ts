/**
 * The cards of a large tree (spec 160): the page holds only those the view
 * shows and a few around it. What comes into the view is drawn as the view
 * moves, what went far from it is taken away, so a tree of tens of thousands
 * of people costs what the screen costs. Once the view is drawn nothing runs:
 * no timer, no frame asked for.
 *
 * Whoever needs a card asks ensureCard() as with a tree drawn in parts
 * (src/card-drawing.ts); the card then stays for a while. A card in use (the
 * keyboard in it, the pointer on it, a bubble or a menu open at it) stays as
 * long as it is used.
 */

import { type CardsOnPage, putOnPage, takenOffPage } from './card-drawing.js';
import type { PersonId } from './types.js';

/** Cards drawn ahead around the view, those on the screen counted in. */
export const AROUND_CARDS = 120;
/** So many more than wanted may stay before the page is cleared of them: a small move back and forth draws nothing. */
const SPARE_CARDS = 40;
/** The people asked for last keep their cards out of the view (a jump on its way, the neighbours by Tab). */
const ASKED_CARDS = 16;
/** The time of one step while the view moves (the frame is the pan's) and at rest (a drag may start any time). */
const MOVING_MS = 12;
const REST_MS = 24;
/** The very first drawing: about so much before its first frame, the rest right after it. */
const FIRST_MS = 120;
/** The view counts as moving this long after its last change. */
const MOVED_MS = 160;
/** A frame that does not come (a covered window): the drawing goes on without it. */
const FRAME_WAIT_MS = 250;
/** Cards of one go before their cost is known. */
const FIRST_COUNT = 6;

export interface ViewCardsHost {
    /** Every person of the view, in the order of the cards on the page. */
    order: readonly PersonId[];
    /** The people whose cards are on the page. */
    drawn: { has(id: PersonId): boolean; keys(): Iterable<PersonId>; readonly size: number };
    draw(ids: readonly PersonId[]): void;
    remove(ids: readonly PersonId[]): void;
    /** On the screen and, up to `count` with them, around it; nearest the middle of the view first.
     *  `spare`: so many more may stay, when not SPARE_CARDS. */
    wanted(count: number): { screen: PersonId[]; around: PersonId[]; spare?: number };
    inUse(id: PersonId): boolean;
    /** What else follows the view (the lines), before the cards; true: once more when the view rests. */
    follow(moving: boolean): boolean;
    /** Everything wanted is on the page. */
    settled(): void;
    /** Everything on the screen in the first frame (a tree drawn again is never seen part empty), or only what fits it. */
    wholeFirstFrame: boolean;
}

/** What a card costs to draw here (ms), as the last ones did; 0: none drawn yet. */
let cost = 0;
export function cardCost(): number { return cost; }

export class ViewCards implements CardsOnPage {
    private screen: PersonId[] = [];
    private around: PersonId[] = [];
    private spare = SPARE_CARDS;
    /** The view moved since `screen` and `around` were read. */
    private stale = true;
    private firstFrame = true;
    /** The last step was of a moving view. */
    private lookedMoving = false;
    private movedAt = -Infinity;
    private perCard = 0;
    private asked: PersonId[] = [];
    private readonly drawing = new Set<PersonId>();
    private frame: number | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private ended = false;
    private busy = true;
    private done!: Promise<void>;
    private resolveDone!: () => void;

    constructor(private readonly host: ViewCardsHost) { this.newDone(); }

    /** Start: the cards on the screen come before the next frame, after the caller placed the view. */
    start(): void {
        putOnPage(this);
        document.addEventListener('keydown', this.onKey, true);
        window.addEventListener('beforeprint', this.onPrint);
        if (document.hidden) this.drawAll();
        this.schedule();
    }

    cancel(): void {
        if (this.ended) return;
        this.ended = true;
        this.stopWaiting();
        document.removeEventListener('keydown', this.onKey, true);
        window.removeEventListener('beforeprint', this.onPrint);
        takenOffPage(this);
        this.resolveDone();
    }

    waiting(): boolean { return this.busy; }
    whenDone(): Promise<void> { return this.done; }
    /** The places come from the layout (cardPlaces). */
    boxes(): [] { return []; }

    /** These now, whatever the time; they stay for a while. */
    drawNow(ids: Iterable<PersonId>): void {
        if (this.ended) return;
        const now = [...ids];
        this.asked = [...this.asked.filter(id => !now.includes(id)), ...now].slice(-ASKED_CARDS);
        this.draw(now);
    }

    /** One asked for is no longer needed: it goes unless it is in use. */
    letGo(id: PersonId): void {
        if (this.ended || !this.host.drawn.has(id) || this.host.inUse(id)) return;
        this.asked = this.asked.filter(a => a !== id);
        this.host.remove([id]);
    }

    /** Everything on the screen, now. */
    drawAll(): void {
        if (this.ended) return;
        this.look();
        this.draw(this.screen);
    }

    viewMoved(): void {
        if (this.ended) return;
        this.stale = true;
        if (!this.firstFrame) this.movedAt = performance.now();
        this.schedule();
    }

    private newDone(): void {
        this.done = new Promise(resolve => { this.resolveDone = resolve; });
    }

    private look(): void {
        if (!this.stale) return;
        this.stale = false;
        ({ screen: this.screen, around: this.around, spare: this.spare = SPARE_CARDS } = this.host.wanted(AROUND_CARDS));
        if (!this.busy && !(this.screen.every(id => this.host.drawn.has(id)) && this.around.every(id => this.host.drawn.has(id)))) {
            this.busy = true;
            this.newDone();
        }
    }

    private draw(ids: readonly PersonId[]): void {
        this.put(ids.filter(id => !this.host.drawn.has(id)));
    }

    /** A card looked up from within its own drawing is not drawn twice. */
    private put(ids: readonly PersonId[]): void {
        const take = ids.filter(id => !this.drawing.has(id));
        if (take.length === 0) return;
        for (const id of take) this.drawing.add(id);
        try { this.host.draw(take); } finally { for (const id of take) this.drawing.delete(id); }
    }

    private schedule(): void {
        if (this.ended || this.frame !== null) return;
        this.stopWaiting();
        this.frame = requestAnimationFrame(() => this.step());
        this.timer = setTimeout(() => this.step(), FRAME_WAIT_MS);
    }

    private stopWaiting(): void {
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        if (this.timer !== null) clearTimeout(this.timer);
        this.frame = this.timer = null;
    }

    private step(): void {
        this.stopWaiting();
        if (this.ended) return;
        const from = performance.now();
        const moving = from - this.movedAt < MOVED_MS;
        // At rest the view may be seen another way than while it moved (the picture or the cards): what it wants is read again.
        if (this.lookedMoving && !moving) this.stale = true;
        this.lookedMoving = moving;
        const again = this.host.follow(moving);
        this.look();
        const first = this.firstFrame;
        this.firstFrame = false;
        if (first && this.host.wholeFirstFrame) this.draw(this.screen);
        const until = from + (first ? this.host.wholeFirstFrame ? 0 : FIRST_MS : moving ? MOVING_MS : REST_MS);
        const left = this.drawUntil(this.screen, until) || this.drawUntil(this.around, until);
        if (this.ended) return;
        this.clear();
        if (left || this.stale) { this.schedule(); return; }
        if (again) {
            // The view may be seen another way once it rests.
            if (!this.busy) { this.busy = true; this.newDone(); }
            this.timer = setTimeout(() => { this.stale = true; this.step(); }, MOVED_MS);
            return;
        }
        if (!this.busy) return;
        this.busy = false;
        this.resolveDone();
        this.host.settled();
    }

    /** As many of them as fit the time, at least a few; true: some are left. */
    private drawUntil(ids: readonly PersonId[], until: number): boolean {
        const missing = ids.filter(id => !this.host.drawn.has(id));
        for (let at = 0; at < missing.length;) {
            const now = performance.now(), room = until - now;
            if (room <= 0) return true;
            const count = this.perCard > 0 ? Math.max(1, Math.floor(room / this.perCard)) : FIRST_COUNT;
            const take = missing.slice(at, at + count);
            this.put(take);
            if (this.ended) return false;
            at += take.length;
            this.perCard = Math.max((performance.now() - now) / take.length, 0.05);
            // Smoothed: one slow batch does not change what the view is drawn with.
            cost = cost > 0 ? cost * 0.8 + this.perCard * 0.2 : this.perCard;
        }
        return false;
    }

    /** The cards far from the view go once there are enough of them. */
    private clear(): void {
        const keep = new Set<PersonId>([...this.screen, ...this.around]);
        if (this.host.drawn.size <= keep.size + this.spare) return;
        for (const id of this.asked) keep.add(id);
        const gone = [...this.host.drawn.keys()].filter(id => !keep.has(id) && !this.host.inUse(id));
        if (gone.length > 0) this.host.remove(gone);
    }

    /** The browser prints what the view shows. */
    private readonly onPrint = (): void => {
        this.host.follow(false);
        this.drawAll();
        this.draw(this.around);
    };

    /** Tab walks the cards in their order: the neighbours of the focused one are there (from outside, the first and the last). */
    private readonly onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Tab') return;
        const order = this.host.order;
        const card = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.person-card');
        const at = card?.dataset.id ? order.indexOf(card.dataset.id as PersonId) : -1;
        const ids = at < 0 ? [order[0], order[order.length - 1]] : [order[at - 1], order[at + 1]];
        this.drawNow(ids.filter(id => id !== undefined));
    };
}
