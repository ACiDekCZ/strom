/**
 * The event type list with a search (spec 178 §17): a click on the type
 * select (or a letter typed on it) opens, in place of the native list, a
 * list with a search field on top; a type is found by its name and by words
 * of its own (src/event-type-search.ts), the word that matched muted beside
 * it. The select stays the field's value: the list reads its options as they
 * are (a couple's groups, a shared event's locked ones) and a choice sets it
 * and fires its change, so every caller of the select works as before.
 *
 * Touch keeps the native picker, with a search field above it: typing
 * there lists the types found under the field, a tap takes one (spec 178
 * K12.3; a list floating over the dialog would close as the on-screen
 * keyboard resizes the window). Arrows move, Enter takes, Escape and Tab
 * close; Escape closes only the list.
 */

import { strings } from '../strings.js';
import { searchEventTypes, type EventTypeHit, type EventTypeOption } from '../event-type-search.js';

interface OpenList {
    select: HTMLSelectElement;
    menu: HTMLElement;
    input: HTMLInputElement;
    list: HTMLElement;
    hits: EventTypeHit[];
    active: number;
    close: () => void;
}

let open: OpenList | null = null;
let seq = 0;

const coarse = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** The select's options as the list shows them (an optgroup's label kept). */
function selectOptions(select: HTMLSelectElement): EventTypeOption[] {
    return [...select.options].map(o => ({
        value: o.value,
        label: o.textContent ?? o.value,
        ...(o.parentElement instanceof HTMLOptGroupElement ? { group: o.parentElement.label } : {}),
        ...(o.disabled ? { disabled: true } : {}),
    }));
}

/** Close an open list; true when one was open. */
export function closeEventTypeSearch(): boolean {
    if (!open) return false;
    open.close();
    return true;
}

function render(state: OpenList): void {
    const { list, input, hits } = state;
    list.replaceChildren();
    let group: string | undefined;
    hits.forEach((hit, i) => {
        if (hit.group && hit.group !== group) {
            const head = document.createElement('div');
            head.className = 'ets-group';
            head.setAttribute('role', 'presentation');
            head.textContent = hit.group;
            list.appendChild(head);
        }
        group = hit.group;
        const row = document.createElement('div');
        row.className = 'ets-row';
        row.id = `${list.id}-${i}`;
        row.setAttribute('role', 'option');
        row.dataset.i = String(i);
        if (hit.disabled) row.setAttribute('aria-disabled', 'true');
        const label = document.createElement('span');
        label.className = 'ets-label';
        label.textContent = hit.label;
        row.appendChild(label);
        if (hit.keyword) {
            const kw = document.createElement('span');
            kw.className = 'ets-kw';
            kw.textContent = hit.keyword;
            row.appendChild(kw);
        }
        list.appendChild(row);
    });
    if (hits.length === 0) {
        const none = document.createElement('div');
        none.className = 'ets-none';
        none.setAttribute('role', 'presentation');
        none.textContent = strings.events.typeSearchNone;
        list.appendChild(none);
    }
    setActive(state, state.active, false);
    input.setAttribute('aria-expanded', 'true');
}

function setActive(state: OpenList, i: number, scroll = true): void {
    state.active = state.hits.length ? Math.max(0, Math.min(i, state.hits.length - 1)) : -1;
    state.list.querySelectorAll<HTMLElement>('.ets-row').forEach(r => {
        const on = Number(r.dataset.i) === state.active;
        r.classList.toggle('is-active', on);
        r.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on && scroll) r.scrollIntoView({ block: 'nearest' });
    });
    if (state.active >= 0) state.input.setAttribute('aria-activedescendant', `${state.list.id}-${state.active}`);
    else state.input.removeAttribute('aria-activedescendant');
}

/** The next enabled hit from `from` in the direction `step` (the same one when none). */
function nextEnabled(state: OpenList, from: number, step: 1 | -1): number {
    const n = state.hits.length;
    for (let k = 1; k <= n; k++) {
        const i = (from + step * k + n * 2) % n;
        if (!state.hits[i]?.disabled) return i;
    }
    return from;
}

function choose(state: OpenList, i: number): void {
    const hit = state.hits[i];
    if (!hit || hit.disabled) return;
    const { select } = state;
    state.close();
    select.focus();
    if (select.value === hit.value) return;
    select.value = hit.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
}

function openList(select: HTMLSelectElement, typed: string): void {
    closeEventTypeSearch();
    const modal = select.closest<HTMLElement>('.modal');
    if (!modal) return;
    const menu = document.createElement('div');
    menu.className = 'sw-menu event-type-menu';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ets-input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-label', strings.events.typeSearch);
    const list = document.createElement('div');
    list.className = 'ets-list';
    list.id = `event-type-list-${++seq}`;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', strings.events.type);
    input.setAttribute('aria-controls', list.id);
    const head = document.createElement('div');
    head.className = 'ets-search';
    head.appendChild(input);
    menu.append(head, list);
    modal.appendChild(menu);

    const options = selectOptions(select);
    const scroller = select.closest<HTMLElement>('.modal-content');
    const onOutside = (ev: PointerEvent): void => {
        const t = ev.target as Node | null;
        if (t && (menu.contains(t) || t === select)) return;
        state.close();
    };
    const onAway = (): void => state.close();
    const state: OpenList = {
        select, menu, input, list, hits: options, active: Math.max(0, options.findIndex(o => o.value === select.value)),
        close: () => {
            if (open !== state) return;
            open = null;
            menu.remove();
            select.setAttribute('aria-expanded', 'false');
            document.removeEventListener('pointerdown', onOutside, true);
            window.removeEventListener('resize', onAway);
            scroller?.removeEventListener('scroll', onAway);
        },
    };
    open = state;
    select.setAttribute('aria-expanded', 'true');

    input.addEventListener('input', () => {
        state.hits = searchEventTypes(options, input.value);
        // The first that can be taken: Enter right after typing takes it.
        const first = state.hits.findIndex(h => !h.disabled);
        state.active = first;
        render(state);
        state.list.scrollTop = 0;
    });
    input.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
            ev.preventDefault();
            if (state.hits.length) setActive(state, nextEnabled(state, state.active, ev.key === 'ArrowDown' ? 1 : -1));
        } else if (ev.key === 'Enter') {
            ev.preventDefault();
            ev.stopPropagation();
            choose(state, state.active);
        } else if (ev.key === 'Escape') {
            ev.preventDefault();
            ev.stopPropagation();
            state.close();
            select.focus();
        } else if (ev.key === 'Tab') {
            state.close();
        }
    });
    // A row taken by the mouse: the field keeps the focus until then (no blur in between).
    list.addEventListener('mousedown', ev => ev.preventDefault());
    list.addEventListener('click', ev => {
        const row = (ev.target as HTMLElement).closest<HTMLElement>('.ets-row');
        if (row) choose(state, Number(row.dataset.i));
    });

    render(state);
    // Under the select (its left edge), or above it when there is more room there.
    const r = select.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 280), window.innerWidth - 16);
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const want = Math.min(menu.scrollHeight, 360);
    if (below < want && above > below) {
        menu.style.bottom = `${window.innerHeight - r.top + 4}px`;
        menu.style.maxHeight = `${Math.max(160, Math.min(360, above))}px`;
    } else {
        menu.style.top = `${r.bottom + 4}px`;
        menu.style.maxHeight = `${Math.max(160, Math.min(360, below))}px`;
    }
    setActive(state, state.active);
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('resize', onAway);
    scroller?.addEventListener('scroll', onAway, { passive: true });
    input.value = typed;
    input.focus();
    if (typed) input.dispatchEvent(new Event('input'));
}

/** How many types the touch search lists at most (the rest by typing on). */
const TOUCH_HITS = 8;

/** The touch search above the select (built once, emptied on every open). */
function wireTouchSearch(select: HTMLSelectElement): void {
    const box = document.createElement('div');
    box.className = 'ets-touch';
    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'ets-touch-input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.enterKeyHint = 'search';
    input.placeholder = strings.events.typeSearchPlaceholder;
    input.setAttribute('aria-label', strings.events.typeSearch);
    const list = document.createElement('div');
    list.className = 'ets-touch-list';
    list.id = `event-type-touch-${++seq}`;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', strings.events.type);
    list.hidden = true;
    input.setAttribute('aria-controls', list.id);
    box.append(input, list);
    select.insertAdjacentElement('beforebegin', box);

    let hits: EventTypeHit[] = [];
    const show = (): void => {
        const q = input.value.trim();
        list.replaceChildren();
        box.hidden = select.disabled;
        if (!q || select.disabled) { list.hidden = true; return; }
        hits = searchEventTypes(selectOptions(select), q).slice(0, TOUCH_HITS);
        hits.forEach((hit, i) => {
            const row = document.createElement('div');
            row.className = 'ets-row';
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', hit.value === select.value ? 'true' : 'false');
            row.dataset.i = String(i);
            if (hit.disabled) row.setAttribute('aria-disabled', 'true');
            const label = document.createElement('span');
            label.className = 'ets-label';
            label.textContent = hit.label;
            row.appendChild(label);
            if (hit.keyword) {
                const kw = document.createElement('span');
                kw.className = 'ets-kw';
                kw.textContent = hit.keyword;
                row.appendChild(kw);
            }
            list.appendChild(row);
        });
        if (hits.length === 0) {
            const none = document.createElement('div');
            none.className = 'ets-none';
            none.setAttribute('role', 'presentation');
            none.textContent = strings.events.typeSearchNone;
            list.appendChild(none);
        }
        list.hidden = false;
    };
    input.addEventListener('input', show);
    input.addEventListener('keydown', ev => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const first = hits.findIndex(h => !h.disabled);
        if (input.value.trim() && first >= 0) take(first);
    });
    const take = (i: number): void => {
        const hit = hits[i];
        if (!hit || hit.disabled) return;
        input.value = '';
        show();
        input.blur();
        if (select.value === hit.value) return;
        select.value = hit.value;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    list.addEventListener('click', ev => {
        const row = (ev.target as HTMLElement).closest<HTMLElement>('.ets-row');
        if (row) take(Number(row.dataset.i));
    });
    touchReset.set(select, () => { input.value = ''; show(); });
}

const touchReset = new WeakMap<HTMLSelectElement, () => void>();

/**
 * Give the type select its searchable list (once per element; a later call,
 * on the editor's next open, empties the touch search). A disabled select
 * keeps the native behaviour.
 */
export function wireEventTypeSearch(select: HTMLSelectElement | null): void {
    if (!select) return;
    if (select.dataset.typeSearch) { touchReset.get(select)?.(); return; }
    select.dataset.typeSearch = '1';
    select.setAttribute('aria-expanded', 'false');
    if (coarse()) wireTouchSearch(select);
    select.addEventListener('mousedown', ev => {
        if (ev.button !== 0 || select.disabled || coarse()) return;
        ev.preventDefault();
        if (open?.select === select) { open.close(); return; }
        select.focus();
        openList(select, '');
    });
    select.addEventListener('keydown', ev => {
        if (select.disabled || coarse() || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
        if (ev.key.length !== 1 || ev.key === ' ') return;
        ev.preventDefault();
        openList(select, ev.key);
    });
}
