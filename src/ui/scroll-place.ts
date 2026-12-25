/**
 * What is on the screen stays where it is when a part is drawn anew. The research's overview, its panel and the
 * phone's Research screen are drawn again with every status of a working research; kept in pixels, the scroll let
 * a row that came or went above move everything read below it, and a part that was shorter for a while cut the
 * scroll short, back to its start.
 *
 * `holdScrollPlace` is called before the redraw: for each scrolled part (its columns and the lists scrolled inside
 * it too) it notes the rows by a lasting key (a task, a person, a direction, a section) and how far below the top
 * edge each stands. The returned function, called once the part is drawn, scrolls so that the first row that was in
 * sight stands where it stood; gone or moved elsewhere in the order, the next one that stayed. A part too short to
 * be scrolled that far gets an empty room at its end, let go as the user scrolls up. Scrolled to the very top, a
 * part stays at the top, so what is new there is seen. A selection of text is put back as well.
 *
 * The user's own scroll always wins: once a part is scrolled by anything else than this, its place is noted anew.
 */

/** Rows and controls with a lasting key. */
const KEY_ATTRS = ['data-key', 'data-id', 'data-waiting-id', 'data-task', 'data-run', 'data-direction', 'data-hypo', 'data-book', 'data-band',
    'data-group', 'data-block', 'data-field', 'data-focus-key', 'data-start-scope', 'data-filter-tag'] as const;
/** A person or a house may have more rows in one section: told apart by the row's text. */
const WEAK_ATTRS = ['data-person', 'data-house'] as const;
const SECTION_HEAD = '.live-section__head[aria-controls]';
/** A section's own box (the window's columns, the phone's screen, the tree overview). */
const SECTION_BOX = '.research-overview__sec, .phone-sec, .tov-sec';
/** A row that unfolds without a key of its own (a session of the Diary, a group of changes): told by its words. */
const GROUP_HEAD = '.research-overview__group-head';
const CANDIDATES = [...KEY_ATTRS, ...WEAK_ATTRS].map(a => `[${a}]`).join(', ') + `, li, ${GROUP_HEAD}, ${SECTION_HEAD}, ${SECTION_BOX}`;
/** What may stick to the top edge of a scrolled part: it covers rows and is no anchor itself. */
const STICKY = '.research-overview__section-head, .research-overview__summary, .phone-finds-new, .tov-head, .tov-titlebar, .tov-root';
/** The empty room at the end of a part that is shorter for now. */
const ROOM_CLASS = 'scroll-place-room';
/** How long a row that went is still awaited (its page being read again), unless the user scrolls. */
const AWAITED_MS = 15_000;

interface Row {
    key: string;
    /** The section it is in ('' none). */
    sec: string;
    /** Its top and bottom from the scrolled part's top edge. */
    top: number;
    bottom: number;
    /** It is a whole section (its box or its heading). */
    whole: boolean;
}

interface Place {
    /** Which scrolled part (the same words for the same part drawn anew). */
    id: string;
    top: number;
    left: number;
    /** From where on rows are seen (under what sticks to the top edge). */
    cover: number;
    rows: Row[];
}

interface Kept {
    places: Place[];
    /** By part: the scroll this module set, how far its row stands from where it should (rounding), and since when a row is awaited. */
    set: Map<string, { top: number; off: number; awaited: number | null }>;
    /** Lists inside scrolled by the user. */
    inner: Set<HTMLElement>;
}

const kept = new WeakMap<HTMLElement, Kept>();

function keptOf(root: HTMLElement): Kept {
    let k = kept.get(root);
    if (k) return k;
    k = { places: [], set: new Map(), inner: new Set() };
    kept.set(root, k);
    const inner = k.inner;
    // `scroll` does not bubble: heard on the way down.
    root.addEventListener('scroll', (e) => {
        const t = e.target;
        if (!(t instanceof HTMLElement) || t === root) return;
        if (!(t instanceof HTMLTextAreaElement) && !(t instanceof HTMLInputElement)) inner.add(t);
        trimRoom(t);
    }, { capture: true, passive: true });
    return k;
}

function roomOf(scroller: HTMLElement): HTMLElement | null {
    const last = scroller.lastElementChild;
    return last instanceof HTMLElement && last.classList.contains(ROOM_CLASS) ? last : null;
}

/** Scrolled up: the room under the content goes by as much. */
function trimRoom(scroller: HTMLElement): void {
    const room = roomOf(scroller);
    if (!room) return;
    const h = room.offsetHeight;
    const spare = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    if (spare < 1) return;
    if (spare >= h) room.remove();
    else room.style.height = `${h - spare}px`;
}

function sectionOf(el: Element): string {
    const body = el.closest<HTMLElement>('.live-section__body');
    if (body) return body.id;
    const box = el.closest<HTMLElement>(SECTION_BOX);
    return box ? boxKey(box) : '';
}

function boxKey(box: HTMLElement): string {
    return box.querySelector<HTMLElement>('.live-section__body')?.id || box.dataset.sec || box.dataset.section || '';
}

/** A row's words without its running times ("2 min ago"), said by their moment, and without its ▸ ▾. */
function textKey(el: HTMLElement): string {
    let text = el.textContent ?? '';
    for (const t of el.querySelectorAll<HTMLElement>('[data-ts]')) text = text.replace(t.textContent ?? '', `@${t.dataset.ts}`);
    return text.replace(/^[▸▾]/, '');
}

function keyOf(el: HTMLElement, sec: string): string | null {
    if (el.matches(SECTION_BOX)) return `sec|${boxKey(el)}`;
    if (el.matches(SECTION_HEAD)) return el.closest(SECTION_BOX) ? null : `sec|${el.getAttribute('aria-controls')}`;
    let key = '';
    for (const a of KEY_ATTRS) {
        const v = el.getAttribute(a);
        // "…#2" is a place among the like, not a name of its own.
        if (v && !(a === 'data-key' && v.includes('#'))) key += `|${a}=${v}`;
    }
    if (!key) {
        for (const a of WEAK_ATTRS) {
            const v = el.getAttribute(a);
            if (v) key += `|${a}=${v}`;
        }
        const text = textKey(el);
        if (!key && !text) return null;
        key += `|${text}`;
    }
    return `${sec}|${el.tagName}${key}`;
}

/** The rows with a key of their own under `root` (one shared by two is no key), in their order. */
function keyedRows(root: HTMLElement): Map<string, HTMLElement> {
    const out = new Map<string, HTMLElement>();
    const twice = new Set<string>();
    for (const el of root.querySelectorAll<HTMLElement>(CANDIDATES)) {
        const key = keyOf(el, sectionOf(el));
        if (!key || twice.has(key)) continue;
        if (out.has(key)) {
            out.delete(key);
            twice.add(key);
        } else out.set(key, el);
    }
    return out;
}

const isSticky = (el: Element): boolean => getComputedStyle(el).position === 'sticky';

/** The scrolled parts of `root` with their names: the main ones, then the lists scrolled inside them. */
function partsOf(root: HTMLElement, scrollers: string, k: Kept): Map<string, HTMLElement> {
    const out = new Map<string, HTMLElement>();
    for (const el of root.querySelectorAll<HTMLElement>(scrollers)) out.set(mainId(el), el);
    const main = new Set(out.values());
    for (const el of k.inner) {
        if (!el.isConnected || !root.contains(el)) k.inner.delete(el);
        else if (!main.has(el)) out.set(innerId(root, el), el);
    }
    return out;
}

function mainId(el: HTMLElement): string {
    return `main|${el.classList[0] ?? el.tagName}|${el.dataset.col ?? el.dataset.scroll ?? ''}`;
}

/** A list inside: its class, the row or section it is in and its place among the like there. */
function innerId(root: HTMLElement, el: HTMLElement): string {
    const { host, name } = innerHost(root, el);
    const sel = innerSelector(el);
    return `inner|${name}|${sel}|${[...host.querySelectorAll(sel)].indexOf(el)}`;
}

function innerSelector(el: HTMLElement): string {
    return el.classList.length > 0 ? `.${CSS.escape(el.classList[0])}` : el.tagName.toLowerCase();
}

function innerHost(root: HTMLElement, el: HTMLElement): { host: HTMLElement; name: string } {
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
        if (p.classList.contains('live-section__body')) return { host: p, name: p.id };
        if (!p.matches(CANDIDATES)) continue;
        const key = keyOf(p, sectionOf(p));
        if (key) return { host: p, name: key };
    }
    return { host: root, name: '' };
}

function findInner(root: HTMLElement, id: string, rows: ReadonlyMap<string, HTMLElement>): HTMLElement | null {
    const cut = id.lastIndexOf('|');
    const cut2 = id.lastIndexOf('|', cut - 1);
    const name = id.slice('inner|'.length, cut2);
    const host = name === '' ? root : rows.get(name) ?? root.querySelector<HTMLElement>(`#${CSS.escape(name)}`);
    return host?.querySelectorAll<HTMLElement>(id.slice(cut2 + 1, cut))[Number(id.slice(cut + 1))] ?? null;
}

/** The nearest of `parts` around `el`. */
function partAround(el: HTMLElement, parts: ReadonlySet<HTMLElement>): HTMLElement | null {
    for (let p = el.parentElement; p; p = p.parentElement) if (parts.has(p)) return p;
    return null;
}

function notePlaces(root: HTMLElement, parts: ReadonlyMap<string, HTMLElement>, k: Kept): Place[] {
    // A row awaited (its part is being read again): its place as it was, not what stands in for it now.
    const awaited = new Map<string, Place>();
    for (const [id, set] of [...k.set]) {
        const el = parts.get(id);
        if (!el || Math.abs(el.scrollTop - set.top) > 1) {
            k.set.delete(id);
            continue;
        }
        const was = set.awaited !== null && performance.now() - set.awaited < AWAITED_MS ? k.places.find(p => p.id === id) : undefined;
        if (was) awaited.set(id, { ...was, left: el.scrollLeft });
    }
    const scrolled = [...parts].filter(([id, el]) => el.scrollTop > 0 || el.scrollLeft > 0 || awaited.has(id));
    if (scrolled.length === 0) return [];
    const byRows = new Set(scrolled.filter(([, el]) => el.scrollTop > 0).map(([, el]) => el));
    const all = byRows.size > 0 ? keyedRows(root) : new Map<string, HTMLElement>();
    const stuck = new Map<Element, boolean>();
    const sticks = (el: HTMLElement): boolean => {
        const box = el.closest(STICKY);
        if (!box) return false;
        let is = stuck.get(box);
        if (is === undefined) stuck.set(box, is = isSticky(box));
        return is;
    };
    const rowsBy = new Map<HTMLElement, Row[]>();
    const topBy = new Map<HTMLElement, number>();
    for (const el of byRows) {
        rowsBy.set(el, []);
        topBy.set(el, el.getBoundingClientRect().top);
    }
    for (const [key, el] of all) {
        const part = partAround(el, byRows);
        if (!part || sticks(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.height <= 0) continue;
        const top = topBy.get(part)!;
        rowsBy.get(part)!.push({ key, sec: key.startsWith('sec|') ? key.slice(4) : sectionOf(el), top: r.top - top, bottom: r.bottom - top, whole: key.startsWith('sec|') });
    }
    return scrolled.map(([id, el]): Place => {
        const before = awaited.get(id);
        if (before) return before;
        // What rounding left over does not add up over many redraws.
        const off = k.set.get(id)?.off ?? 0;
        const top = topBy.get(el) ?? 0;
        let cover = 0;
        if (byRows.has(el)) {
            for (const s of el.querySelectorAll<HTMLElement>(STICKY)) {
                if (!isSticky(s)) continue;
                const r = s.getBoundingClientRect();
                if (r.height > 0 && r.top - top <= cover + 1 && r.bottom > top) cover = Math.max(cover, r.bottom - top);
            }
        }
        return {
            id, top: el.scrollTop, left: el.scrollLeft, cover,
            rows: (rowsBy.get(el) ?? []).map(r => (off ? { ...r, top: r.top - off, bottom: r.bottom - off } : r)),
        };
    });
}

/**
 * Which of `at` (places in the new order, in the old order) kept their order: the longest run that still goes up.
 * A row moved elsewhere (a task done first) is not in it.
 */
export function keptInOrder(at: readonly number[]): Set<number> {
    const tails: number[] = [];
    const prev: number[] = [];
    at.forEach((v, i) => {
        let lo = 0;
        let hi = tails.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (at[tails[mid]] < v) lo = mid + 1;
            else hi = mid;
        }
        prev[i] = lo > 0 ? tails[lo - 1] : -1;
        tails[lo] = i;
    });
    const out = new Set<number>();
    for (let i = tails.length > 0 ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.add(i);
    return out;
}

/** The row to hold and where: `sure` when it is the first one that was in sight. Null: none of them stayed. */
export function chooseAnchor(rows: readonly Row[], cover: number, height: number, order: ReadonlyMap<string, number>): { key: string; top: number; sure: boolean; seen: boolean } | null {
    const here = rows.filter(r => order.has(r.key));
    if (here.length === 0) return null;
    const run = keptInOrder(here.map(r => order.get(r.key)!));
    const stayed = here.filter((_, i) => run.has(i));
    const seen = (r: Row): boolean => r.top >= cover - 1 && r.top < height;
    const first = rows.find(seen);
    const inSight = stayed.find(seen);
    if (inSight) return { key: inSight.key, top: inSight.top, sure: inSight === first, seen: true };
    // A tall row that reaches over the top edge: the innermost one.
    const over = stayed.filter(r => !r.whole && r.top < cover && r.bottom > cover).pop();
    if (over) return { key: over.key, top: over.top, sure: !first, seen: true };
    // All that was in sight went: what followed takes its place, in the same section first.
    const gone = first ?? rows.filter(r => !r.whole && r.top < cover).pop();
    const at = Math.max(cover, first?.top ?? cover);
    const sec = gone?.sec ?? '';
    const next = stayed.find(r => !r.whole && r.sec === sec && r.top >= height);
    if (next) return { key: next.key, top: at, sure: false, seen: false };
    const before = stayed.filter(r => !r.whole && r.sec === sec && r.bottom <= cover).pop();
    if (before) return { key: before.key, top: before.top, sure: false, seen: false };
    const whole = stayed.find(r => r.whole && r.sec === sec);
    if (whole) return { key: whole.key, top: Math.max(0, whole.top), sure: false, seen: false };
    const after = stayed.find(r => r.top >= height);
    if (after) return { key: after.key, top: at, sure: false, seen: false };
    const last = stayed[stayed.length - 1];
    return { key: last.key, top: last.top, sure: false, seen: false };
}

/** Scroll `el` to `want`; `room`: too short for it, it gets a room at its end. */
function scrollPart(el: HTMLElement, want: number, room: boolean): void {
    const was = roomOf(el);
    const natural = el.scrollHeight - (was?.offsetHeight ?? 0);
    const missing = Math.ceil(want + el.clientHeight - natural);
    if (room && missing > 0) {
        const r = was ?? document.createElement('div');
        r.className = ROOM_CLASS;
        r.setAttribute('aria-hidden', 'true');
        r.style.height = `${missing}px`;
        if (el.lastElementChild !== r) el.appendChild(r);
    } else was?.remove();
    if (el.scrollTop !== want) el.scrollTop = want;
}

function putBack(root: HTMLElement, scrollers: string, k: Kept, again: boolean): void {
    if (k.places.length === 0 || !root.isConnected) return;
    const rows = keyedRows(root);
    const order = new Map([...rows.keys()].map((key, i) => [key, i]));
    const mains = new Map([...root.querySelectorAll<HTMLElement>(scrollers)].map(el => [mainId(el), el]));
    const done = new Set<HTMLElement>();
    const put = (p: Place, el: HTMLElement, anchor: ReturnType<typeof chooseAnchor>, id: string): void => {
        done.add(el);
        const set = k.set.get(id);
        // Scrolled meanwhile (to a row just moved, by the user): left there.
        if (again && (!set || Math.abs(el.scrollTop - set.top) > 1)) return;
        if (el.scrollLeft !== p.left) el.scrollLeft = p.left;
        if (p.top <= 0) return;
        const row = anchor ? rows.get(anchor.key) : undefined;
        const box = el.getBoundingClientRect().top;
        const want = row && anchor ? Math.max(0, el.scrollTop + row.getBoundingClientRect().top - box - anchor.top) : p.top;
        scrollPart(el, want, !!anchor?.seen);
        const off = row && anchor?.seen ? row.getBoundingClientRect().top - box - anchor.top : 0;
        k.set.set(id, {
            top: el.scrollTop, off: Math.abs(off) < 1 ? off : 0,
            awaited: anchor?.sure ? null : set?.awaited ?? performance.now(),
        });
    };
    const jobs = k.places.filter(p => p.id.startsWith('main|')).map((p) => {
        const same = mains.get(p.id) ?? null;
        const anchor = p.top > 0 ? chooseAnchor(p.rows, p.cover, same?.clientHeight ?? root.clientHeight, order) : null;
        // A section in another column now: that column holds its row.
        const row = anchor ? rows.get(anchor.key) : undefined;
        const el = row && !same?.contains(row) ? partAround(row, new Set(mains.values())) ?? same : same;
        return { p, el, anchor, id: el ? mainId(el) : p.id };
    });
    // A part's own place first, then what came to it from another.
    for (const own of [true, false]) {
        for (const j of jobs) if (j.el && (j.id === j.p.id) === own && !done.has(j.el)) put(j.p, j.el, j.anchor, j.id);
    }
    for (const p of k.places) {
        if (!p.id.startsWith('inner|')) continue;
        const el = findInner(root, p.id, rows);
        if (!el || done.has(el)) continue;
        k.inner.add(el);
        put(p, el, p.top > 0 ? chooseAnchor(p.rows, p.cover, el.clientHeight, order) : null, p.id);
    }
}

/** One end of a selection: its row and how many letters into its text. */
interface End { key: string; at: number }

function endOf(rows: ReadonlyMap<string, HTMLElement>, node: Node, offset: number): End | null {
    const el = node instanceof HTMLElement ? node : node.parentElement;
    const names = new Map([...rows].map(([key, e]) => [e, key]));
    for (let p = el; p; p = p.parentElement) {
        const key = names.get(p);
        if (!key) continue;
        const r = document.createRange();
        r.setStart(p, 0);
        r.setEnd(node, offset);
        return { key, at: r.toString().length };
    }
    return null;
}

function pointAt(el: HTMLElement, at: number): [Node, number] | null {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = at;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const len = n.nodeValue?.length ?? 0;
        if (left <= len) return [n, left];
        left -= len;
    }
    return null;
}

/** The text selected under `root`, to be selected again once drawn (unless its words changed). */
function noteSelection(root: HTMLElement): (() => void) | null {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !sel.anchorNode || !sel.focusNode || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return null;
    const text = sel.toString();
    if (!text) return null;
    const rows = keyedRows(root);
    const a = endOf(rows, sel.anchorNode, sel.anchorOffset);
    const f = endOf(rows, sel.focusNode, sel.focusOffset);
    if (!a || !f) return null;
    return () => {
        if (sel.toString() === text) return;
        const now = keyedRows(root);
        const an = now.get(a.key);
        const fn = now.get(f.key);
        const from = an && pointAt(an, a.at);
        const to = fn && pointAt(fn, f.at);
        if (!from || !to) return;
        sel.setBaseAndExtent(from[0], from[1], to[0], to[1]);
        if (sel.toString() !== text) sel.removeAllRanges();
    };
}

/**
 * Before a part is drawn anew: where its scrolled parts (`scrollers`, and the lists scrolled inside) stand. The
 * returned function puts them back once it is drawn, and once more after what the redraw left for its end (an open
 * choice, the focus). `root` stays the same element over the redraws.
 */
export function holdScrollPlace(root: HTMLElement, scrollers: string): () => void {
    const k = keptOf(root);
    const reselect = noteSelection(root);
    k.places = notePlaces(root, partsOf(root, scrollers, k), k);
    return () => {
        putBack(root, scrollers, k, false);
        if (k.places.length === 0 && !reselect) return;
        const places = k.places;
        queueMicrotask(() => {
            if (k.places !== places) return;
            putBack(root, scrollers, k, true);
            reselect?.();
        });
    };
}
