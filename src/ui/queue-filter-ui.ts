/**
 * The overview's Queue filtered by its tags (spec 180 K2.1–K2.3; spec 065 K7.4 before it): the kind of work
 * (Registers, Verification, …), the state (Up next, Parked) and, with a research that takes several values at
 * once (`queue.kinds`), several lines. Within a group the tags are "or", between the groups "and"; a research
 * without `queue.kinds` takes one kind at a time (the group says so) and one line, as before.
 *
 * Under the lines' chips stands the filter's row: "Filter ▾" (its popover; a phone: a sheet with the lines too),
 * the tags picked with × beside it, "Clear filter", and on its right the place of the row's own end
 * (`.queue-filter-row__end`: the selection's "Select"). A row's tag of a task (its kind, "up next", its line)
 * adds itself to the filter.
 *
 * The filter is kept here, outside the drawing, for the bridge it was made with (another research forgets it):
 * it lasts through the overview's refreshes and in its own window (that window's own filter), and ends when the
 * overview closes or the following ends. Never stored on the device.
 */

import { QUEUE_KIND_FEATURE, QUEUE_KINDS_FEATURE, QUEUE_OWN_NEXT_FEATURE, QUEUE_TASK_KINDS, type LiveQueueCounts, type LiveQueueItem, type QueueTaskKind } from '../research-link.js';
import type { QueueFilter } from '../research-queue-pages.js';
import { strings } from '../strings.js';
import { el } from './research-ui.js';

/** The state the queue is narrowed to: the tasks a person put up next, or the parked ones. */
export type QueueStateFilter = 'next-own' | 'parked';

/** What a session needs to be asked about its filter. */
export interface QueueFilterSession {
    features?: readonly string[] | null;
    bridge: { base: string };
    queueCounts?: LiveQueueCounts;
    ended?: boolean;
}

interface Picked {
    base: string;
    kinds: QueueTaskKind[];
    /** Two or more lines picked at once (`queue.kinds`); one line is the overview's selected line. */
    lines: string[];
    state: QueueStateFilter | null;
}

let picked: Picked | null = null;

/** The research names each task's kind of work (`queue.kind`). */
export function queueKindsSaid(s: Pick<QueueFilterSession, 'features'> | null | undefined): boolean {
    return !!s?.features?.includes(QUEUE_KIND_FEATURE);
}

/** The research takes several kinds and lines at once (`queue.kinds`). */
export function queueManyTags(s: Pick<QueueFilterSession, 'features'> | null | undefined): boolean {
    return !!s?.features?.includes(QUEUE_KINDS_FEATURE);
}

/** The research narrows the queue to the tasks put up next itself (`queue.ownNext`). */
export function queueOwnNextSaid(s: Pick<QueueFilterSession, 'features'> | null | undefined): boolean {
    return !!s?.features?.includes(QUEUE_OWN_NEXT_FEATURE);
}

function held(s: QueueFilterSession | null | undefined): Picked | null {
    if (!picked || !s || s.ended || picked.base !== s.bridge.base) return null;
    return picked;
}

function edit(s: QueueFilterSession | null | undefined, fn: (p: Picked) => void): void {
    if (!s) return;
    const p: Picked = held(s) ?? { base: s.bridge.base, kinds: [], lines: [], state: null };
    fn(p);
    picked = p.kinds.length > 0 || p.lines.length > 0 || p.state ? p : null;
}

/** The kinds picked, in their fixed order (none without `queue.kind`; the first alone without `queue.kinds`). */
export function queueFilterKindsOf(s: QueueFilterSession | null | undefined): QueueTaskKind[] {
    const p = held(s);
    if (!p || !queueKindsSaid(s)) return [];
    const kinds = QUEUE_TASK_KINDS.filter(k => p.kinds.includes(k));
    return queueManyTags(s) ? kinds : kinds.slice(0, 1);
}

/** The lines picked at once (two or more, `queue.kinds` only; none: the overview's selected line counts). */
export function queueFilterLinesOf(s: QueueFilterSession | null | undefined): string[] {
    const p = held(s);
    return p && queueManyTags(s) && p.lines.length >= 2 ? [...p.lines] : [];
}

/** The state picked (null: none). */
export function queueStateFilterOf(s: QueueFilterSession | null | undefined): QueueStateFilter | null {
    return held(s)?.state ?? null;
}

/** The queue narrowed to these kinds alone (none: every kind); the state is left as it is. */
export function setQueueFilterKinds(s: QueueFilterSession | null | undefined, kinds: readonly QueueTaskKind[]): void {
    edit(s, p => { p.kinds = QUEUE_TASK_KINDS.filter(k => kinds.includes(k)); });
}

/**
 * The queue narrowed to one kind of work from elsewhere ("Show in the queue", History's "N tasks of history in the
 * queue"): that kind alone, no state (null: every kind again).
 */
export function setQueueKindFilter(s: QueueFilterSession | null | undefined, kind: QueueTaskKind | null): void {
    edit(s, p => {
        p.kinds = kind ? [kind] : [];
        if (kind) p.state = null;
    });
}

/** A kind's chip of the popover pressed: on or off (one at a time without `queue.kinds`: it replaces the other). */
export function toggleQueueFilterKind(s: QueueFilterSession | null | undefined, kind: QueueTaskKind): void {
    const many = queueManyTags(s);
    const now = queueFilterKindsOf(s);
    const on = now.includes(kind);
    setQueueFilterKinds(s, on ? now.filter(k => k !== kind) : many ? [...now, kind] : [kind]);
}

/** A row's kind tag pressed: the kind added to the filter (one at a time: it replaces the other). */
export function addQueueFilterKind(s: QueueFilterSession | null | undefined, kind: QueueTaskKind): void {
    const now = queueFilterKindsOf(s);
    if (now.includes(kind)) return;
    setQueueFilterKinds(s, queueManyTags(s) ? [...now, kind] : [kind]);
}

/** A state's chip pressed: that state, or none when it was picked (`toggle`); a row's tag only sets it. */
export function pickQueueFilterState(s: QueueFilterSession | null | undefined, state: QueueStateFilter, toggle = true): void {
    edit(s, p => { p.state = toggle && p.state === state ? null : state; });
}

/** Two or more lines picked at once (`queue.kinds`); fewer: none kept here (one is the overview's selected line). */
export function setQueueFilterLines(s: QueueFilterSession | null | undefined, lines: readonly string[]): void {
    const many = [...new Set(lines)];
    edit(s, p => { p.lines = many.length >= 2 ? many : []; });
}

/** The lines picked at once forgotten (another line selected, or All). */
export function clearQueueFilterLines(): void {
    if (!picked) return;
    picked.lines = [];
    if (picked.kinds.length === 0 && !picked.state) picked = null;
}

/** "Clear filter": the kinds and the state (with `lines` the lines picked at once too). */
export function clearQueueFilter(s: QueueFilterSession | null | undefined, lines = false): void {
    edit(s, p => {
        p.kinds = [];
        p.state = null;
        if (lines) p.lines = [];
    });
}

/** The overview closed, the following ended, a test: the whole filter forgotten, its popover closed. */
export function resetQueueFilter(): void {
    picked = null;
    closeQueueFilter(false);
}

/** The filter as it goes along to the overview's own window (spec 180 K2.3); no bridge's address in it. */
export interface QueueFilterHandover {
    kinds: QueueTaskKind[];
    lines: string[];
    state: QueueStateFilter | null;
}

/** The filter here for its handover to the overview's own window (null: none picked). */
export function queueFilterHandover(s: QueueFilterSession | null | undefined): QueueFilterHandover | null {
    const p = held(s);
    return p ? { kinds: [...p.kinds], lines: [...p.lines], state: p.state } : null;
}

/**
 * The overview's own window, its first snapshot of a research: the filter handed over by the main window, checked
 * (anything else, or none: no filter; another research's is forgotten, the window's bridge has no address of its own).
 */
export function applyQueueFilterHandover(v: unknown, s: QueueFilterSession | null | undefined): void {
    picked = null;
    if (!s || !v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const kinds = Array.isArray(o.kinds) ? QUEUE_TASK_KINDS.filter(k => (o.kinds as unknown[]).includes(k)) : [];
    const lines = Array.isArray(o.lines) ? o.lines.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 64).slice(0, 50) : [];
    const state = o.state === 'next-own' || o.state === 'parked' ? o.state : null;
    edit(s, p => {
        p.kinds = kinds;
        p.lines = lines.length >= 2 ? lines : [];
        p.state = state;
    });
}

/** The lines a queue is narrowed to: the lines picked at once, else the selected one ('all': none). */
export function queueLinesNarrowed(selected: string, many: readonly string[]): string[] {
    return many.length >= 2 ? [...many] : selected !== 'all' ? [selected] : [];
}

/** Where the queue's list stands: a branch (it replaces the lines), the lines, the kinds, the state. */
export interface QueueNarrowing {
    branch: string | null;
    lines: readonly string[];
    kinds: readonly QueueTaskKind[];
    state: QueueStateFilter | null;
}

/**
 * The list a narrowing is read by from the bridge (null: none, the whole queue). One line or one kind goes as
 * `research` / `kind`, more as `researches` / `kinds`; "Up next" as `own=next` only to a research with
 * `queue.ownNext` (`ownNext`), else the app picks those tasks itself out of what it read.
 */
export function queueFilterFor(n: QueueNarrowing, ownNext: boolean): QueueFilter | null {
    const f: QueueFilter = {};
    if (n.branch) f.branch = n.branch;
    else if (n.lines.length === 1) f.research = n.lines[0];
    else if (n.lines.length > 1) f.researches = [...n.lines];
    const kinds = QUEUE_TASK_KINDS.filter(k => n.kinds.includes(k));
    if (kinds.length === 1) f.kind = kinds[0];
    else if (kinds.length > 1) f.kinds = kinds;
    if (n.state === 'parked') f.state = 'parked';
    else if (n.state === 'next-own' && ownNext) f.own = 'next';
    return Object.keys(f).length > 0 ? f : null;
}

/** A task the narrowing leaves (the status's window and the lists read are narrowed by it alike). */
export function queueItemNarrowed(q: Pick<LiveQueueItem, 'branch' | 'research' | 'taskKind' | 'state' | 'own'>, n: QueueNarrowing): boolean {
    if (n.branch ? q.branch !== n.branch : n.lines.length > 0 && !n.lines.includes(q.research ?? '')) return false;
    if (n.kinds.length > 0 && !(q.taskKind && n.kinds.includes(q.taskKind))) return false;
    if (n.state === 'parked') return q.state === 'parked';
    if (n.state === 'next-own') return q.state === 'next' && q.own === 'next';
    return true;
}

/**
 * The kinds' chips: the kinds with a task in their fixed order, each with its count; a picked one stays (with 0)
 * when its last task went. `shown`: the counts the chips say (a list's `counts`), else those of `counts`.
 */
export function queueKindChips(counts: Pick<LiveQueueCounts, 'kind'> | null | undefined,
    pickedKinds: readonly QueueTaskKind[], shown?: Partial<Record<QueueTaskKind, number>> | null): { kind: QueueTaskKind; n: number }[] {
    const by = counts?.kind ?? {};
    return QUEUE_TASK_KINDS
        .filter(kind => (by[kind] ?? 0) > 0 || pickedKinds.includes(kind) || (shown?.[kind] ?? 0) > 0)
        .map(kind => ({ kind, n: (shown ?? by)[kind] ?? 0 }));
}

/**
 * How many tasks a person put up next among those read (they stand first in the queue): `plus` when every task
 * read up next is one of them and more follow unread ("3+").
 */
export function queueOwnNextCount(items: readonly Pick<LiveQueueItem, 'id' | 'state' | 'own'>[], more: boolean): { n: number; plus: boolean } {
    const next = items.filter(q => q.state === 'next');
    const n = new Set(next.filter(q => q.own === 'next').map(q => q.id)).size;
    return { n, plus: more && n > 0 && next.length > 0 && next[next.length - 1].own === 'next' };
}

/** A kind's name ("Verification"), the same word as its chip and its row's tag. */
export function queueKindName(kind: QueueTaskKind): string {
    return strings.live.taskKinds[kind] ?? kind;
}

// ==================== THE ROW AND THE POPOVER ====================

/** One chip of the filter (in the popover, or picked beside "Filter ▾"). */
export interface QueueFilterChip {
    /** Unique in the filter (`kind:records`, `line:G0001`, `state:parked`): the focus follows it through a redraw. */
    id: string;
    label: string;
    /** Its count in the popover ('3', '3+'; absent: none said). */
    count?: string;
    on: boolean;
    /** Nothing of it found by the search: dashed and faint, still choosable. */
    empty?: boolean;
    /** `data-*` of the chip (`taskKind`, `direction`, `queueState`). */
    data: Record<string, string>;
    pick: () => void;
}

export interface QueueFilterGroup {
    /** The Queue's groups; Awaiting action's place and phase (the same row, spec 180 K2.1). */
    id: 'lines' | 'kinds' | 'state' | 'place' | 'phase';
    title: string;
    /** One at a time (radio chips); `oneSaid`: the heading says so ("· one at a time"). */
    one: boolean;
    oneSaid?: boolean;
    chips: QueueFilterChip[];
}

export interface QueueFilterModel {
    groups: QueueFilterGroup[];
    /** The tags picked, beside "Filter ▾" with × (pressed: taken off). */
    tags: QueueFilterChip[];
    /** How many tags are picked ("Filter · 2"). */
    count: number;
    /** The tasks the filter shows, for the phone's sheet ("Show 16 tasks"; null: not known). */
    shown: number | null;
    clear: () => void;
    /** The sheet's "Show n …" in the words of its section (absent: the Queue's tasks). */
    showLabel?: (n: number) => string;
}

/** Which section's row: the Queue's, or Awaiting action's (each its own popover's button and focus). */
export type QueueFilterRowKey = 'queue' | 'waiting';

/** The row's options beyond its model: its section, its name for a screen reader, its own controls on the left. */
export interface QueueFilterRowOpts {
    key?: QueueFilterRowKey;
    /** The row's and its popover's name (absent: "Queue filter"). */
    label?: string;
    /** Before "Filter ▾" (Awaiting action's order, "⇅ Recommended ▾"). */
    start?: readonly HTMLElement[];
}

const FUNNEL = '<svg class="queue-filter-btn__icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    + 'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8.5V19l-4 2.5v-8L3 5z"/></svg>';

/** The open popover (a phone: a sheet), its button and what it shows. */
let pop: {
    box: HTMLElement; layer: HTMLElement; sheet: boolean; anchor: HTMLButtonElement; model: QueueFilterModel; key: QueueFilterRowKey; cleanup: () => void;
} | null = null;

/** The filter's button of a section's row as drawn now. */
function filterBtnOf(key: QueueFilterRowKey): HTMLElement | null {
    return document.querySelector<HTMLElement>(`#research-overview .queue-filter-row[data-filter-row="${key}"] .queue-filter-btn, `
        + `.research-overview .queue-filter-row[data-filter-row="${key}"] .queue-filter-btn`);
}

/** The popover is open. */
export function queueFilterOpen(): boolean {
    return !!pop;
}

/**
 * The filter's row (null: nothing to filter and no end). `end`: the row's own controls on its right (the
 * selection's "Select"), kept in `.queue-filter-row__end`. `sheet`: "Filter ▾" opens a sheet from below (a phone).
 */
export function queueFilterRow(model: QueueFilterModel | null, end: readonly HTMLElement[] = [], sheet = false,
    opts: QueueFilterRowOpts = {}): HTMLElement | null {
    const offered = !!model && model.groups.some(g => g.chips.length > 0);
    const start = opts.start ?? [];
    if (!offered && end.length === 0 && start.length === 0) return null;
    const L = strings.live;
    const key = opts.key ?? 'queue';
    const label = opts.label ?? L.queueFilterDialog;
    const row = el('div', `queue-filter-row queue-filter-row--${key}`);
    row.dataset.filterRow = key;
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    if (start.length > 0) {
        const head = el('div', 'queue-filter-row__start');
        for (const e of start) head.appendChild(e);
        row.appendChild(head);
    }
    if (offered && model) {
        const btn = el('button', 'queue-filter-btn');
        btn.type = 'button';
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-expanded', 'false');
        btn.innerHTML = FUNNEL;
        btn.appendChild(el('span', 'queue-filter-btn__label', model.count > 0 ? L.queueFilterCount(model.count) : L.queueFilter));
        const caret = el('span', 'queue-filter-btn__caret', '▾');
        caret.setAttribute('aria-hidden', 'true');
        btn.appendChild(caret);
        btn.onclick = (e) => {
            e.stopPropagation();
            if (pop) closeQueueFilter(true);
            else openQueueFilter(btn, model, sheet, { key, label });
        };
        row.appendChild(btn);
        const tags = el('div', 'queue-filter-row__tags');
        for (const t of model.tags) {
            const chip = el('button', 'research-overview__filter sel-opt queue-filter-tag');
            chip.type = 'button';
            chip.setAttribute('aria-pressed', 'true');
            chip.dataset.filterId = t.id;
            for (const [k, v] of Object.entries(t.data)) chip.dataset[k] = v;
            chip.title = L.queueFilterRemove(t.label);
            chip.appendChild(el('span', 'queue-filter-tag__label', t.label));
            const x = el('span', 'queue-filter-tag__x', '×');
            x.setAttribute('aria-hidden', 'true');
            chip.appendChild(x);
            chip.onclick = () => {
                t.pick();
                // The tag gone: the focus on the filter's button (drawn anew).
                filterBtnOf(key)?.focus({ preventScroll: true });
            };
            tags.appendChild(chip);
        }
        if (model.count > 0) {
            const clear = el('button', 'link-button queue-filter-clear', L.queueFilterClear);
            clear.type = 'button';
            clear.dataset.do = 'filter-clear';
            clear.onclick = () => {
                model.clear();
                filterBtnOf(key)?.focus({ preventScroll: true });
            };
            tags.appendChild(clear);
        }
        row.appendChild(tags);
        // An open popover follows the redraw: its new button, its chips as they are now, the focus kept.
        if (pop && pop.key === key) syncQueueFilter(btn, model);
    }
    const tail = el('div', 'queue-filter-row__end');
    for (const e of end) tail.appendChild(e);
    row.appendChild(tail);
    return row;
}

/** "Nothing matches the filter." with Clear filter: a plain row of the list (no frame). */
export function queueFilterEmptyRow(clear: () => void, text = strings.live.queueFilterEmpty): HTMLElement {
    const L = strings.live;
    const li = el('li', 'live-queue-state queue-filter-empty');
    li.appendChild(el('span', 'live-queue-state__text', text));
    const btn = el('button', 'link-button queue-filter-clear', L.queueFilterClear);
    btn.type = 'button';
    btn.dataset.do = 'filter-clear';
    btn.onclick = clear;
    li.appendChild(btn);
    return li;
}

function drawPop(box: HTMLElement, model: QueueFilterModel, sheet: boolean): void {
    const L = strings.live;
    const focusedId = (document.activeElement as HTMLElement | null)?.closest?.('.queue-filter-pop')
        ? (document.activeElement as HTMLElement).dataset.filterId ?? (document.activeElement as HTMLElement).dataset.do ?? null : null;
    box.replaceChildren();
    if (sheet) {
        const handle = el('div', 'bottom-sheet-handle');
        handle.setAttribute('aria-hidden', 'true');
        box.appendChild(handle);
        const head = el('div', 'queue-filter-pop__head');
        head.appendChild(el('span', 'queue-filter-pop__head-title', L.queueFilter));
        const done = el('button', 'link-button queue-filter-pop__done', L.queueFilterDone);
        done.type = 'button';
        done.dataset.do = 'filter-done';
        done.onclick = () => closeQueueFilter(true);
        head.appendChild(done);
        box.appendChild(head);
    }
    const groups = model.groups.filter(g => g.chips.length > 0);
    groups.forEach((g, i) => {
        if (i > 0 && !sheet) {
            const sep = el('div', 'context-menu-divider');
            sep.setAttribute('role', 'separator');
            box.appendChild(sep);
        }
        const sec = el('div', 'queue-filter-pop__group');
        sec.dataset.group = g.id;
        const title = el('p', 'live-sec-menu__head queue-filter-pop__title');
        const name = el('b', undefined, g.title);
        name.id = `queue-filter-${g.id}`;
        title.appendChild(name);
        if (g.oneSaid) title.appendChild(el('span', 'queue-filter-pop__one', `· ${L.queueFilterOne}`));
        sec.appendChild(title);
        const chips = el('div', 'research-overview__filters queue-filter-pop__chips');
        chips.setAttribute('role', g.one ? 'radiogroup' : 'group');
        chips.setAttribute('aria-labelledby', name.id);
        for (const c of g.chips) {
            const chip = el('button', 'research-overview__filter sel-opt', c.count !== undefined ? `${c.label} ${c.count}` : c.label);
            chip.type = 'button';
            if (g.one) {
                chip.setAttribute('role', 'radio');
                chip.setAttribute('aria-checked', String(c.on));
            } else chip.setAttribute('aria-pressed', String(c.on));
            if (c.empty) chip.classList.add('research-overview__filter--empty');
            chip.dataset.filterId = c.id;
            for (const [k, v] of Object.entries(c.data)) chip.dataset[k] = v;
            chip.onclick = (e) => {
                e.stopPropagation();
                c.pick();
            };
            chips.appendChild(chip);
        }
        sec.appendChild(chips);
        box.appendChild(sec);
    });
    const foot = el('div', 'queue-filter-pop__foot');
    const clear = el('button', 'link-button queue-filter-clear', L.queueFilterClear);
    clear.type = 'button';
    clear.dataset.do = 'filter-clear';
    if (model.count === 0) clear.setAttribute('aria-disabled', 'true');
    clear.onclick = () => { if (model.count > 0) model.clear(); };
    foot.appendChild(clear);
    if (sheet && model.shown !== null) {
        const show = el('button', 'link-button queue-filter-pop__show', (model.showLabel ?? L.queueFilterShow)(model.shown));
        show.type = 'button';
        show.dataset.do = 'filter-show';
        show.onclick = () => closeQueueFilter(true);
        foot.appendChild(show);
    }
    box.appendChild(foot);
    if (focusedId) {
        const again = box.querySelector<HTMLElement>(`[data-filter-id="${CSS.escape(focusedId)}"]`)
            ?? box.querySelector<HTMLElement>(`[data-do="${CSS.escape(focusedId)}"]`);
        again?.focus({ preventScroll: true });
    }
}

function placePop(box: HTMLElement, anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(340, window.innerWidth - 16);
    box.style.width = `${width}px`;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = rect.bottom + 4;
    const room = window.innerHeight - below - 8;
    const top = room < Math.min(box.offsetHeight, 220) && rect.top > room ? Math.max(8, rect.top - box.offsetHeight - 4) : below;
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
    box.style.maxHeight = `${Math.max(160, window.innerHeight - top - 8)}px`;
}

/** Open "Filter ▾": the popover under its button (a phone: the sheet from below), the first chip focused. */
export function openQueueFilter(anchor: HTMLButtonElement, model: QueueFilterModel, sheet: boolean,
    o: { key?: QueueFilterRowKey; label?: string } = {}): void {
    closeQueueFilter(false);
    const L = strings.live;
    const key = o.key ?? 'queue';
    const box = el('div', sheet ? 'bottom-sheet queue-filter-pop queue-filter-pop--sheet' : 'context-menu queue-filter-pop');
    box.id = 'queue-filter-pop';
    box.dataset.filterRow = key;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', o.label ?? L.queueFilterDialog);
    const layer = sheet ? el('div', 'bottom-sheet-overlay queue-filter-sheet') : box;
    if (sheet) layer.appendChild(box);
    drawPop(box, model, sheet);
    document.body.appendChild(layer);
    if (sheet) requestAnimationFrame(() => layer.classList.add('active'));
    else placePop(box, anchor);
    anchor.setAttribute('aria-expanded', 'true');
    anchor.classList.add('is-open');
    const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        closeQueueFilter(true);
    };
    const onDown = (e: Event): void => {
        const t = e.target as Node;
        if (!pop) return;
        if (pop.box.contains(t) || pop.anchor.contains(t)) return;
        // A tag beside the button or a row's tag changes the filter: the popover stays and follows it.
        if ((t as HTMLElement).closest?.('.queue-filter-row, .live-queue-kind, .research-queue__tag-next, .research-overview__dir, .research-overview__waiting-filters, .live-kind[data-filter-tag]')) return;
        closeQueueFilter(false);
    };
    document.addEventListener('keydown', onKey, true);
    const arm = setTimeout(() => document.addEventListener('mousedown', onDown, true), 0);
    pop = {
        box, layer, sheet, anchor, model, key,
        cleanup: () => {
            clearTimeout(arm);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('mousedown', onDown, true);
        },
    };
    (box.querySelector<HTMLElement>('.queue-filter-pop__chips .research-overview__filter') ?? box.querySelector<HTMLElement>('button'))
        ?.focus({ preventScroll: true });
}

/** The popover drawn anew after the overview's redraw: its new button, its chips as they are now. */
function syncQueueFilter(anchor: HTMLButtonElement, model: QueueFilterModel): void {
    if (!pop) return;
    pop.anchor = anchor;
    pop.model = model;
    anchor.setAttribute('aria-expanded', 'true');
    anchor.classList.add('is-open');
    drawPop(pop.box, model, pop.sheet);
    if (!pop.sheet) requestAnimationFrame(() => { if (pop && pop.anchor.isConnected) placePop(pop.box, pop.anchor); });
}

/** After the overview's redraw: a popover whose row is no longer drawn closes. */
export function settleQueueFilter(): void {
    if (pop && !pop.anchor.isConnected) closeQueueFilter(false);
}

/** Close "Filter ▾" (`focusBack`: the focus on its button, as drawn now). */
export function closeQueueFilter(focusBack: boolean): void {
    if (!pop) return;
    const p = pop;
    pop = null;
    p.cleanup();
    p.layer.remove();
    p.anchor.setAttribute('aria-expanded', 'false');
    p.anchor.classList.remove('is-open');
    if (focusBack) p.anchor.focus({ preventScroll: true });
}
