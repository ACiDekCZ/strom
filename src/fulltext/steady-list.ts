/**
 * A list that never changes under the hand (the search at the top of the
 * tree): it is filled in while it is open, and a press still takes what was
 * seen under the pointer when it was made.
 *
 * - Between a press and its click nothing is redrawn (`pressed`, `onRelease`).
 * - A press made while the page was computing reaches it only after the list
 *   changed: its time (`event.timeStamp`) is older than the moment the new
 *   list was painted, so it belongs to the list before; its row is found by
 *   the place, and when that cannot be told, nothing is opened.
 * - `patchRows` puts in only the rows that differ: the others stay the same
 *   elements, in their places.
 */

/** What of a list was where, before it was changed. */
interface SeenList {
    /** When it was surely on the screen (null: never painted). */
    shownAt: number | null;
    /** What was searched for in it. */
    query: string;
    /** The list's visible part (rows scrolled out of it were not seen). */
    clip: DOMRect;
    spots: { el: HTMLElement; rect: DOMRect; inList: boolean }[];
}

interface Press {
    /** What was pressed; null: nothing, or it cannot be told. */
    target: HTMLElement | null;
    query: string;
    /** It belongs to a list that is not there any more. */
    stale: boolean;
    /** The control pressed as the page has it now (a press dragged to another one is no click). */
    from: HTMLElement | null;
}

export interface SteadyListOptions {
    /** The whole dropdown (the chips, the rows, the foot). */
    root: HTMLElement;
    /** The scrolled rows in it. */
    list: HTMLElement;
    /** What can be pressed. */
    actions: string;
    /** Controls that never move or change (a press on them is always theirs). */
    fixed?: string;
    /** Do what the control says; `query`: what its list was searched for. */
    act(el: HTMLElement, query: string): void;
    /** A press ended: what waited may be drawn. */
    onRelease(): void;
}

/** How many lists back a late press is looked for. */
const SEEN_MAX = 4;
/** A finger's click may come a moment after the finger is up. */
const CLICK_WAIT_MS = { mouse: 50, touch: 350 };

const inside = (r: DOMRect, x: number, y: number): boolean => x >= r.left && x < r.right && y >= r.top && y < r.bottom;

export class SteadyList {
    private seen: SeenList[] = [];
    private query = '';
    /** The list as it is now: painted for certain since `shownAt`, not before `frameAt`. */
    private shownAt: number | null = null;
    private frameAt: number | null = null;
    private seq = 0;
    private press: Press | null = null;
    private releaseTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly onUp = (e: PointerEvent): void => this.up(e);

    constructor(private readonly opts: SteadyListOptions) {
        opts.root.addEventListener('pointerdown', e => this.down(e), true);
        opts.root.addEventListener('click', e => this.click(e), true);
        // A press that may open nothing does not take the focus from the field either.
        opts.root.addEventListener('mousedown', e => { if (this.press?.stale) e.preventDefault(); }, true);
    }

    /** A press is under way: nothing of the list may change now. */
    get pressed(): boolean {
        return !!this.press;
    }

    /** Change the list (`draw`), remembering where everything was. */
    change(query: string, draw: () => void): void {
        this.remember();
        draw();
        this.query = query;
        this.shownAt = null;
        this.frameAt = null;
        const seq = ++this.seq;
        const shown = (): void => { if (seq === this.seq) this.shownAt = performance.now(); };
        if (typeof requestAnimationFrame !== 'function') { shown(); return; }
        requestAnimationFrame(() => {
            if (seq === this.seq) this.frameAt = performance.now();
            const after = new MessageChannel();
            after.port1.onmessage = () => { after.port1.close(); shown(); };
            after.port2.postMessage(0);
        });
    }

    /** The list closed: nothing of it was seen any more. */
    reset(): void {
        this.seen = [];
        this.seq++;
        this.shownAt = null;
        this.frameAt = null;
        this.end();
    }

    private remember(): void {
        const { root, list, actions } = this.opts;
        // Never painted: nobody pressed it.
        if (this.shownAt === null && this.frameAt === null) return;
        if (!root.getClientRects().length) return;
        const clip = list.getBoundingClientRect();
        const spots: SeenList['spots'] = [];
        for (const el of root.querySelectorAll<HTMLElement>(actions)) {
            const rect = el.getBoundingClientRect();
            const inList = list.contains(el);
            if (!rect.width || (inList && (rect.bottom <= clip.top || rect.top >= clip.bottom))) continue;
            spots.push({ el, rect, inList });
        }
        this.seen.push({ shownAt: this.shownAt ?? this.frameAt, query: this.query, clip, spots });
        if (this.seen.length > SEEN_MAX) this.seen.shift();
    }

    private control(target: EventTarget | null): HTMLElement | null {
        const el = target instanceof Element ? target.closest<HTMLElement>(this.opts.actions) : null;
        return el && this.opts.root.contains(el) ? el : null;
    }

    /** The control at a place of the list seen at `time`; null when none was there or no list was. */
    private seenAt(time: number, x: number, y: number): { el: HTMLElement; query: string } | null {
        for (let i = this.seen.length - 1; i >= 0; i--) {
            const s = this.seen[i];
            if (s.shownAt === null || s.shownAt > time) continue;
            // A button lies over its row: the last one in the document's order.
            const spot = s.spots.filter(p => inside(p.rect, x, y) && (!p.inList || inside(s.clip, x, y))).pop();
            return spot ? { el: spot.el, query: s.query } : null;
        }
        return null;
    }

    private down(e: PointerEvent): void {
        if (!e.isPrimary || e.button !== 0) return;
        if (this.opts.fixed && e.target instanceof Element && e.target.closest(this.opts.fixed)) return;
        this.end();
        const from = this.control(e.target);
        const now: Press = { target: from, query: this.query, stale: false, from };
        if (this.shownAt !== null && e.timeStamp >= this.shownAt) this.press = now;
        else {
            const before = this.seenAt(e.timeStamp, e.clientX, e.clientY);
            // Between the two: on the screen already, or not yet. Only what both lists have there is certain.
            const unsure = this.frameAt !== null && e.timeStamp >= this.frameAt;
            if (unsure && before?.el === from && from) this.press = now;
            else this.press = { target: unsure ? null : before?.el ?? null, query: before?.query ?? '', stale: true, from };
        }
        window.addEventListener('pointerup', this.onUp, true);
        window.addEventListener('pointercancel', this.onUp, true);
    }

    private up(e: PointerEvent): void {
        if (!this.press || this.releaseTimer) return;
        const wait = e.type === 'pointercancel' ? 0 : e.pointerType === 'mouse' ? CLICK_WAIT_MS.mouse : CLICK_WAIT_MS.touch;
        this.releaseTimer = setTimeout(() => { this.end(); this.opts.onRelease(); }, wait);
    }

    /** Forget the press. */
    private end(): void {
        if (this.releaseTimer) clearTimeout(this.releaseTimer);
        this.releaseTimer = null;
        this.press = null;
        window.removeEventListener('pointerup', this.onUp, true);
        window.removeEventListener('pointercancel', this.onUp, true);
    }

    private click(e: MouseEvent): void {
        const press = this.press;
        const at = this.control(e.target);
        // By the keyboard, a reader of the screen or a script: what it says itself.
        if (!press || e.detail === 0) {
            if (at) this.run(at, this.query, e);
            return;
        }
        this.end();
        const target = at === press.from ? press.target : null;
        if (press.stale) {
            // Whatever lies there now was not what was pressed.
            e.stopPropagation();
            e.preventDefault();
        }
        if (target) this.run(target, press.query, e);
        this.opts.onRelease();
    }

    private run(el: HTMLElement, query: string, e: MouseEvent): void {
        // A button's click is the button's alone; a row's goes on, as any click on the page.
        if (el.tagName === 'BUTTON') e.stopPropagation();
        this.opts.act(el, query);
    }
}

/** The HTML each row was made of (the classes and attributes it got since do not count). */
const madeOf = new WeakMap<Element, string>();

/** What an element of the list is, whatever its contents: a row by its record, a heading by its group, else its kind. */
function patchKey(el: HTMLElement): string {
    const d = el.dataset;
    const own = d.id ? `id:${d.id}` : d.hit ? `hit:${d.hit}` : d.res ? `res:${d.res}` : d.house ? `house:${d.house}`
        : d.group ? `group:${d.group}` : d.sub ? `sub:${d.sub}` : '';
    return own || `${el.classList[0] ?? el.tagName}:${d.type ?? ''}`;
}

/** Make `list` hold what `html` says, keeping every element that is the same. */
export function patchRows(list: HTMLElement, html: string): void {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const old = new Map<string, HTMLElement[]>();
    for (const el of [...list.children] as HTMLElement[]) {
        const key = patchKey(el);
        const same = old.get(key);
        if (same) same.push(el); else old.set(key, [el]);
    }
    // Text between the rows carries nothing; the first patch of a list drops what was there without an element.
    for (const n of [...list.childNodes]) if (n.nodeType !== 1) n.remove();
    let at = list.firstElementChild;
    for (const el of [...tpl.content.children] as HTMLElement[]) {
        const made = el.outerHTML;
        const key = patchKey(el);
        const same = old.get(key);
        const i = same ? same.findIndex(o => madeOf.get(o) === made) : -1;
        if (same && i >= 0) {
            const keep = same.splice(i, 1)[0];
            if (keep === at) at = at.nextElementSibling;
            else list.insertBefore(keep, at);
            continue;
        }
        madeOf.set(el, made);
        list.insertBefore(el, at);
    }
    for (const rest of old.values()) for (const el of rest) el.remove();
}
