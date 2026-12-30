/**
 * What the agent decided itself, on a phone (spec 194 K6.6, B097): a sheet over the Research screen with all of it,
 * as the Research overview has it on a computer — a search, what the agent did as switches, twenty rows at a time
 * read from the research (`GET review/decided` through the gateway), Undo while a decision can be taken back
 * (`POST review/undo`, no terminal: no mark). The screen says how many under what waits; none of it waits.
 */

import { strings } from '../strings.js';
import { REVIEW_DECIDED_DIDS, type LiveReview, type ReviewDecidedDid, type ReviewDecidedItem } from '../research-link.js';
import {
    DECIDED_QUERY_MAX, DECIDED_STEP, decidedKey, decidedList, decidedQuery, dropDecidedRow, lateDecidedRow, moreDecided, resetDecidedLists,
    retryDecidedList, type DecidedList, type DecidedReader,
} from '../research-decided-pages.js';
import { busyStatusEl } from './busy.js';
import { formatFlexDate, instantLocalDay } from '../dates.js';
import { reviewDiffHtml } from '../review-diff.js';
import { SectionSearch } from './section-search.js';

export const PHONE_DECIDED_ID = 'phone-decided';

/** How an Undo ended: taken back, too late (the row stays without it), or why not. */
export type PhoneUndoSaid = 'done' | 'late' | { refused: string };

export interface PhoneDecidedHost {
    /** What `decidedList` needs of the research, as known now. */
    session(): { researchId: string; features: readonly string[]; review: LiveReview };
    read: DecidedReader;
    /** A person's name; '': not known here. */
    person(ref: string): string;
    openPerson(ref: string): void;
    /** Whether this device may take a decision back at all, and whether the computer answers now. */
    undoAllowed(): boolean;
    away(): boolean;
    undo(item: ReviewDecidedItem): Promise<PhoneUndoSaid>;
}

let opened: { draw(): void; close(): void } | null = null;

/** Draws the open sheet again (the screen's data changed). */
export function refreshPhoneDecided(): void {
    if (opened && document.getElementById(PHONE_DECIDED_ID)) opened.draw();
}

export function closePhoneDecided(): void {
    opened?.close();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
    const n = document.createElement(tag);
    n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}

function button(cls: string, label: string, focusKey: string, onclick: () => void): HTMLButtonElement {
    const b = el('button', cls, label);
    b.type = 'button';
    b.dataset.focusKey = focusKey;
    b.onclick = onclick;
    return b;
}

export function openPhoneDecided(host: PhoneDecidedHost): void {
    closePhoneDecided();
    const k = strings.research.reconsider;
    const L = strings.live;
    const from = document.activeElement as HTMLElement | null;
    let dids: ReviewDecidedDid[] = [];
    const undoing = new Set<string>();
    const problems = new Map<string, string>();

    const sheet = el('div', 'modal-overlay active waiting-answer-sheet phone-decided');
    sheet.id = PHONE_DECIDED_ID;
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', `${PHONE_DECIDED_ID}-title`);
    const head = el('div', 'waiting-answer-sheet__head');
    const shut = button('waiting-answer-sheet__cancel', strings.buttons.close, 'close', () => close());
    const title = el('h2', 'waiting-answer-sheet__title', k.decided.group);
    title.id = `${PHONE_DECIDED_ID}-title`;
    head.append(shut, title, el('span', 'phone-answer__spacer'));
    const tools = el('div', 'phone-decided__tools');
    const body = el('div', 'phone-decided__body');
    const search = new SectionSearch({
        section: 'waiting', mode: 'local', placeholder: L.waitingSearchPlaceholder, ariaLabel: L.waitingSearchAria(k.decided.group),
        maxLength: DECIDED_QUERY_MAX,
        onInput: () => {
            body.scrollTop = 0;
            draw();
        },
        onArrowDown: () => {
            const first = body.querySelector<HTMLElement>('.phone-wait button');
            first?.focus();
            return !!first;
        },
    });
    const chipsBox = el('div', 'phone-decided__chips');
    search.mount(tools);
    tools.append(chipsBox);
    search.mountStatus(tools);

    function chips(list: DecidedList): HTMLElement[] {
        const kinds = REVIEW_DECIDED_DIDS.filter(d => (list.counts[d] ?? 0) > 0 || dids.includes(d));
        if (kinds.length < 2 && !dids.length) return [];
        const bar = el('div', 'research-overview__filters');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', k.decided.filterLabel);
        const add = (did: ReviewDecidedDid | null, label: string, n: number): void => {
            const on = did ? dids.includes(did) : !dids.length;
            const chip = button('research-overview__filter sel-opt', `${label} ${n}`, `did:${did ?? 'all'}`, () => {
                dids = did ? REVIEW_DECIDED_DIDS.filter(d => (d === did ? !on : dids.includes(d))) : [];
                body.scrollTop = 0;
                draw();
            });
            chip.dataset.did = did ?? 'all';
            chip.setAttribute('aria-pressed', String(on));
            bar.append(chip);
        };
        add(null, L.filterAll, REVIEW_DECIDED_DIDS.reduce((n, d) => n + (list.counts[d] ?? 0), 0));
        for (const d of kinds) add(d, k.decided.filter[d], list.counts[d] ?? 0);
        return [bar];
    }

    function rowEl(item: ReviewDecidedItem): HTMLElement {
        const key = decidedKey(item);
        const row = el('li', 'phone-wait phone-decided__row');
        row.dataset.id = item.task;
        const did = k.decided.did;
        const tags = el('div', 'phone-wait__tags');
        tags.append(el('span', 'phone-wait__tag', item.did === 'merged' ? did.merged(item.into ?? '') : did[item.did]));
        row.append(tags, el('p', 'phone-wait__text', item.text));
        const meta = el('div', 'phone-wait__meta');
        const ref = item.persons?.find(p => host.person(p));
        if (ref) meta.append(button('phone-wait__person', host.person(ref), `p:${key}`, () => {
            close();
            host.openPerson(ref);
        }));
        const when = formatFlexDate(instantLocalDay(item.at) ?? '');
        meta.append(el('span', 'phone-wait__meta-text', ref && when ? `· ${when}` : when), el('span', 'phone-wait__code', item.task));
        row.append(meta);
        if (item.why) row.append(el('p', 'phone-wait__note', strings.materials.quoted(item.why)));
        if (item.did === 'reworded' && item.was) {
            const p = el('p', 'phone-wait__note rvw-new');
            const diff = el('span', 'rvw-diff');
            diff.innerHTML = reviewDiffHtml(item.was, item.text);
            p.append(el('span', 'rvw-label', `${k.newText} `), diff);
            row.append(p);
        }
        if (!item.undo) {
            row.append(el('p', 'phone-wait__note', k.decided.late));
            return row;
        }
        if (host.undoAllowed()) {
            const acts = el('div', 'phone-wait__acts');
            const undo = button('phone-wait__btn', L.dirUndo, `u:${key}`, () => void takeBack(item));
            undo.setAttribute('aria-label', `${L.dirUndo}: ${item.task}`);
            undo.disabled = undoing.has(key) || host.away();
            acts.append(undo);
            row.append(acts);
        }
        const problem = problems.get(key);
        if (problem) {
            const p = el('p', 'phone-wait__problem', problem);
            p.setAttribute('role', 'status');
            row.append(p);
        }
        return row;
    }

    async function takeBack(item: ReviewDecidedItem): Promise<void> {
        const key = decidedKey(item);
        if (undoing.has(key) || host.away()) return;
        undoing.add(key);
        problems.delete(key);
        draw();
        let said: PhoneUndoSaid;
        try {
            said = await host.undo(item);
        } finally {
            undoing.delete(key);
        }
        if (said === 'done') dropDecidedRow(item);
        else if (said === 'late') lateDecidedRow(item);
        else problems.set(key, said.refused);
        draw();
    }

    function draw(): void {
        if (!sheet.isConnected) return;
        const list = decidedList(host.session(), { dids, q: decidedQuery(search.text) }, host.read, draw);
        // The last one taken back: nothing to show any more.
        if (list.items && !list.all && !list.loading && !list.error) return close();
        const rows = (list.items ?? []).slice(0, list.want);
        const focus = (document.activeElement as HTMLElement | null)?.dataset?.focusKey;
        const held = sheet.contains(document.activeElement) ? focus : undefined;
        const top = body.scrollTop;
        // While another narrowing is read its counts are not known: the switches stay as they were.
        if (list.items || !chipsBox.childElementCount) chipsBox.replaceChildren(...chips(list));
        else for (const c of Array.from(chipsBox.querySelectorAll<HTMLElement>('[data-did]'))) {
            c.setAttribute('aria-pressed', String(c.dataset.did === 'all' ? !dids.length : dids.includes(c.dataset.did as ReviewDecidedDid)));
        }
        const ul = el('ul', 'phone-decided__rows');
        if (list.loading) ul.setAttribute('aria-busy', 'true');
        ul.append(...rows.map(rowEl));
        const foot = el('div', 'phone-decided__foot');
        const left = list.items ? list.total - rows.length : 0;
        if (list.error) {
            const p = el('p', 'phone-sec__quiet', list.error === 'busy' ? k.decided.loadBusy : k.decided.loadFailed);
            p.setAttribute('role', 'status');
            foot.append(p, button('phone-wait__btn', L.dirRetry, 'more', () => {
                retryDecidedList(list);
                draw();
            }));
        } else if (list.loading && (!list.items || rows.length < list.want)) {
            const p = el('p', 'phone-sec__quiet');
            p.setAttribute('role', 'status');
            p.append(busyStatusEl(k.decided.loading));
            foot.append(p);
        } else if (left > 0) {
            foot.append(button('phone-wait__btn', k.moreRows(Math.min(DECIDED_STEP, left)), 'more', () => {
                moreDecided(list);
                draw();
            }));
        } else if (!rows.length) foot.append(el('p', 'phone-sec__quiet', k.decided.none));
        body.replaceChildren(ul, foot);
        body.scrollTop = top;
        if (held) {
            const same = Array.from(sheet.querySelectorAll<HTMLElement>('[data-focus-key]')).find(n => n.dataset.focusKey === held);
            if (same && !(same as HTMLButtonElement).disabled) same.focus({ preventScroll: true });
        }
        if (!decidedQuery(search.text)) search.silence();
        else if (list.items) search.announce(L.sectionSearchFound(list.total, list.all), list.total > 0);
    }

    function close(): void {
        if (opened?.close === close) opened = null;
        search.destroy();
        sheet.remove();
        resetDecidedLists();
        if (from?.isConnected) from.focus({ preventScroll: true });
    }

    sheet.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
    });
    sheet.append(head, tools, body);
    document.body.append(sheet);
    opened = { draw, close };
    draw();
    shut.focus({ preventScroll: true });
}
