/**
 * The Diary's small menus (spec 142 §19, §20, §13): the period, the archive or place, and a name's menu. Built
 * as the section menus are (`live-sec-menu`, items `menuitemradio` / `menuitem`), a bottom sheet on a phone
 * (`live-sec-sheet`). ↑ ↓ Home End move, Enter and Space pick, Escape and a press outside close, the focus goes
 * back to the control it opened from. A long list can be searched in the menu (`search`).
 */

import { isPhoneBar } from '../breakpoints.js';
import { pressOnToast } from '../sheet-toasts.js';
import { el } from './research-ui.js';
import { type At, placeMenu, sheetHead, sheetOverlay } from './live-section-edit-ui.js';

export type DiaryMenuEntry =
    | { label: string; note?: string; checked?: boolean; radio?: boolean; value?: string; pick: () => void }
    | { sub: string; cls?: string }
    | { sep: true };

export interface DiaryMenuOptions {
    /** The control it opens from (the focus goes back to it; under it from the keyboard). */
    anchor: HTMLElement;
    /** Where a pointer opened it (a right click, a long press); null: under the anchor. */
    at?: At;
    /** Its head ("Period"); on a phone the sheet's title. */
    title: string;
    entries: DiaryMenuEntry[];
    /** A field over the items that keeps the items whose text holds what is typed (its placeholder). */
    search?: string;
    /** A key for tests and styles (`data-menu`). */
    name: string;
    /** The anchor's `data-diary-focus` (a redraw meanwhile drew it anew: the focus goes back to the new one). */
    focusKey?: string;
    /** After it closed: true when by Escape, a press outside or Tab (the anchor gets the focus back). */
    onClose?: (focusBack: boolean) => void;
}

let open: { close: (focusBack: boolean) => void; name: string; anchor: HTMLElement } | null = null;

/** The Diary's menu open now (its name), for the tests and the redraw. */
export function diaryMenuOpen(): string | null {
    return open?.name ?? null;
}

/** Close the Diary's menu open (none: nothing). */
export function closeDiaryMenu(focusBack = false): void {
    open?.close(focusBack);
}

/** Open a menu of the Diary (one at a time; the same one again from the same control closes it). */
export function openDiaryMenu(o: DiaryMenuOptions): void {
    if (open && open.name === o.name && open.anchor === o.anchor) {
        open.close(true);
        return;
    }
    open?.close(false);
    const doc = o.anchor.ownerDocument;
    // A sheet on a phone and in the narrow own window (§23).
    const sheet = isPhoneBar() || !!o.anchor.closest('.dv-narrow');
    const box = el('div', sheet ? 'live-sec-menu live-sec-menu--sheet live-sec-sheet dv-menu' : 'live-sec-menu dv-menu');
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', o.title);
    box.dataset.menu = o.name;
    let closed = false;
    const close = (focusBack: boolean): void => {
        if (closed) return;
        closed = true;
        if (open?.close === close) open = null;
        root.remove();
        doc.removeEventListener('keydown', onKey, true);
        doc.removeEventListener('pointerdown', onDown, true);
        clearTimeout(arm);
        o.anchor.setAttribute('aria-expanded', 'false');
        const back = o.anchor.isConnected ? o.anchor
            : o.focusKey ? doc.querySelector<HTMLElement>(`#research-overview [data-diary-focus="${o.focusKey}"]`) : null;
        if (focusBack) back?.focus({ preventScroll: true });
        o.onClose?.(focusBack);
    };
    if (sheet) sheetHead(box, o.title, () => close(true));
    else box.appendChild(el('div', 'live-sec-menu__head', o.title));
    let field: HTMLInputElement | null = null;
    if (o.search) {
        field = box.appendChild(el('input', 'live-sec-menu__search')) as HTMLInputElement;
        field.type = 'search';
        field.placeholder = o.search;
        field.setAttribute('aria-label', o.search);
    }
    const items = box.appendChild(el('div', 'live-sec-menu__items'));
    for (const e of o.entries) {
        if ('sep' in e) {
            const sep = items.appendChild(el('div', 'live-sec-menu__sep'));
            sep.setAttribute('role', 'separator');
            continue;
        }
        if ('sub' in e) {
            const sub = items.appendChild(el('div', `live-sec-menu__sub${e.cls ? ` ${e.cls}` : ''}`, e.sub));
            sub.setAttribute('role', 'presentation');
            continue;
        }
        const item = items.appendChild(el('div', 'live-sec-menu__item'));
        item.setAttribute('role', e.radio === false ? 'menuitem' : 'menuitemradio');
        if (e.radio !== false) item.setAttribute('aria-checked', String(!!e.checked));
        item.tabIndex = -1;
        if (e.value) item.dataset.value = e.value;
        // The search looks at the name alone (not its number).
        item.dataset.text = e.label.toLocaleLowerCase();
        const check = item.appendChild(el('span', 'live-sec-menu__check', e.checked ? '✓' : ''));
        check.setAttribute('aria-hidden', 'true');
        const label = item.appendChild(el('span', 'live-sec-menu__label', e.label));
        if (e.note) label.append(' ', el('span', 'dv-status', e.note));
        item.onclick = () => {
            close(false);
            e.pick();
        };
    }
    const visible = (): HTMLElement[] => [...items.querySelectorAll<HTMLElement>('.live-sec-menu__item')].filter(x => !x.hidden);
    field?.addEventListener('input', () => {
        const q = field!.value.trim().toLocaleLowerCase();
        let sub: HTMLElement | null = null;
        let subShown = false;
        const endSub = (): void => { if (sub) sub.hidden = !subShown; };
        for (const c of [...items.children] as HTMLElement[]) {
            if (c.classList.contains('live-sec-menu__sub')) {
                endSub();
                sub = c;
                subShown = false;
            } else if (c.classList.contains('live-sec-menu__item')) {
                // "All" (no value) stays.
                c.hidden = !!q && !!c.dataset.value && !(c.dataset.text ?? '').includes(q);
                if (!c.hidden && c.dataset.value) subShown = true;
            }
        }
        endSub();
    });
    box.addEventListener('keydown', (e) => {
        const list = visible();
        const i = list.indexOf(doc.activeElement as HTMLElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (i < 0) list[e.key === 'ArrowDown' ? 0 : list.length - 1]?.focus();
            else list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
        } else if ((e.key === 'Home' || e.key === 'End') && doc.activeElement !== field) {
            e.preventDefault();
            list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
        } else if ((e.key === 'Enter' || (e.key === ' ' && doc.activeElement !== field)) && i >= 0) {
            e.preventDefault();
            list[i].click();
        } else if (e.key === 'Enter' && doc.activeElement === field && list.length > 0) {
            e.preventDefault();
            list.find(x => x.dataset.value)?.click();
        } else if (e.key === 'Tab' && !sheet) {
            e.preventDefault();
            close(true);
        }
    });
    const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        close(true);
    };
    const onDown = (e: Event): void => {
        const t = e.target as HTMLElement;
        if (root.contains(t) || o.anchor.contains(t) || pressOnToast(t)) return;
        close(false);
    };
    const root = sheet ? sheetOverlay(box, () => close(true)) : box;
    doc.body.appendChild(root);
    doc.addEventListener('keydown', onKey, true);
    // Armed after the press that opened it.
    const arm = setTimeout(() => doc.addEventListener('pointerdown', onDown, true), 0);
    if (!sheet) placeMenu(box, o.anchor, o.at ?? null);
    o.anchor.setAttribute('aria-expanded', 'true');
    open = { close, name: o.name, anchor: o.anchor };
    const first = items.querySelector<HTMLElement>('[aria-checked="true"]') ?? items.querySelector<HTMLElement>('.live-sec-menu__item');
    (field ?? first)?.focus({ preventScroll: true });
}
