/**
 * A fan sector's context menu by the cursor (spec 029 §5.4, spec 158): the
 * person's name and sub line in its head, the items below, the first one
 * focused (Enter runs it). Arrows, Home and End move between the items;
 * Esc and Tab close it; a press outside it, a resize or leaving the window
 * close it too. An item with a submenu ("Select ›", spec 166 N7) opens a
 * flyout beside the menu as the tree's person menu does: on hover (after a
 * moment), click, Enter or →; ← or Esc closes it again. Shared by the Fan
 * view and the person page's fan.
 */

import { fitFlyout, FLYOUT_MARGIN } from './flyout.js';

/** A finger, not a mouse: the menu comes as a bottom sheet. */
export function coarsePointer(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

/** A row of an item's flyout: its label, a quiet count at its end, a divider before it. */
export interface FanContextSubItem {
    label: string;
    meta?: string;
    divider?: boolean;
}

export interface FanContextMenuItem {
    id: string;
    label: string;
    kbd?: string;
    /** The item opens a flyout of these rows instead of running. */
    submenu?: readonly FanContextSubItem[];
}

export interface FanContextMenuSpec {
    title: string;
    sub: string;
    items: readonly FanContextMenuItem[];
}

export interface FanContextMenuHandlers {
    esc: (text: string) => string;
    /** An item chosen (the caller closes the menu and runs it); `sub`: the row of its flyout. */
    run: (index: number, sub?: number) => void;
    /** Closed without a choice: `refocus` after a key (Esc, Tab); `target` of a press outside. */
    dismiss: (refocus: boolean, target?: Node | null) => void;
}

export interface FanContextMenu {
    el: HTMLElement;
    /** Remove the menu and its listeners (idempotent). */
    close: () => void;
}

/** Open the menu right of and below `at` (window px, +10 px), flipped at the window's edges. */
export function openFanContextMenu(spec: FanContextMenuSpec, at: { x: number; y: number }, h: FanContextMenuHandlers): FanContextMenu {
    const esc = h.esc;
    const menu = document.createElement('div');
    menu.className = 'context-menu fan-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', spec.title);
    menu.innerHTML = `<div class="context-menu-header fan-menu-head" role="presentation"><span class="fan-menu-name">${esc(spec.title)}</span>`
        + (spec.sub ? `<span class="fan-menu-sub">${esc(spec.sub)}</span>` : '') + '</div>'
        + spec.items.map((it, i) => `<div class="context-menu-item${it.submenu ? ' fan-menu-subrow' : ''}" role="menuitem" tabindex="-1" data-fan-menu="${esc(it.id)}" data-i="${i}"`
            + `${it.submenu ? ' aria-haspopup="menu" aria-expanded="false"' : ''}>`
            + `<span>${esc(it.label)}</span>${it.kbd ? `<kbd class="menu-kbd">${esc(it.kbd)}</kbd>` : ''}`
            + `${it.submenu ? '<span class="menu-item-chev" aria-hidden="true">›</span>' : ''}</div>`).join('');
    document.body.appendChild(menu);
    const M = 8, w = menu.offsetWidth, ht = menu.offsetHeight;
    let x = at.x + 10, y = at.y + 10;
    if (x + w > window.innerWidth - M) x = Math.max(M, at.x - w - 10);
    if (y + ht > window.innerHeight - M) y = Math.max(M, at.y - ht - 10);
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;

    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    // The open flyout (one at a time), its row and its rows.
    let sub: { el: HTMLElement; row: HTMLElement; rows: HTMLElement[] } | null = null;
    let hoverTimer: ReturnType<typeof setTimeout> | null = null;
    const clearHover = (): void => { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; } };
    const closeSub = (refocus: boolean): void => {
        clearHover();
        if (!sub) return;
        const { el, row } = sub;
        sub = null;
        el.remove();
        row.setAttribute('aria-expanded', 'false');
        row.classList.remove('submenu-open');
        if (refocus) row.focus({ preventScroll: true });
    };
    const openSub = (row: HTMLElement, focusFirst: boolean): void => {
        clearHover();
        const i = Number(row.dataset.i);
        const rows = spec.items[i]?.submenu;
        if (!rows) return;
        if (sub?.row === row) {
            if (focusFirst) sub.rows[0]?.focus({ preventScroll: true });
            return;
        }
        closeSub(false);
        const el = document.createElement('div');
        el.className = 'context-menu fan-menu fan-submenu';
        el.setAttribute('role', 'menu');
        el.setAttribute('aria-label', spec.items[i].label);
        el.innerHTML = rows.map((r, j) => (r.divider && j > 0 ? '<div class="context-menu-divider" role="separator"></div>' : '')
            + `<div class="context-menu-item" role="menuitem" tabindex="-1" data-i="${i}" data-sub="${j}">`
            + `<span>${esc(r.label)}</span>${r.meta ? `<span class="menu-item-meta" aria-hidden="true">${esc(r.meta)}</span>` : ''}</div>`).join('');
        document.body.appendChild(el);
        // Beside the menu (left of it when the right has no room), level with the row, fitted into the window.
        const box = menu.getBoundingClientRect();
        const rowBox = row.getBoundingClientRect();
        const width = el.offsetWidth;
        const left = box.right + 4 + width <= window.innerWidth - FLYOUT_MARGIN ? box.right + 4 : Math.max(FLYOUT_MARGIN, box.left - 4 - width);
        const top = rowBox.top - 4;
        const { shift, maxHeight } = fitFlyout(top, el.offsetHeight, window.innerHeight);
        el.style.maxHeight = `${maxHeight}px`;
        el.style.left = `${Math.round(left)}px`;
        el.style.top = `${Math.round(Math.max(FLYOUT_MARGIN, top - shift))}px`;
        el.addEventListener('click', (e) => {
            const item = (e.target as Element).closest<HTMLElement>('[data-sub]');
            if (item) h.run(i, Number(item.dataset.sub));
        });
        el.addEventListener('pointerover', (e) => {
            clearHover();
            if (e.pointerType !== 'mouse') return;
            const item = (e.target as Element).closest<HTMLElement>('[role="menuitem"]');
            if (item && item !== document.activeElement) item.focus({ preventScroll: true });
        });
        row.setAttribute('aria-expanded', 'true');
        row.classList.add('submenu-open');
        sub = { el, row, rows: [...el.querySelectorAll<HTMLElement>('[role="menuitem"]')] };
        if (focusFirst) sub.rows[0]?.focus({ preventScroll: true });
    };
    menu.addEventListener('click', (e) => {
        const item = (e.target as Element).closest<HTMLElement>('[role="menuitem"]');
        if (!item) return;
        if (item.hasAttribute('aria-haspopup')) openSub(item, true);
        else h.run(Number(item.dataset.i));
    });
    // The mouse moves the focus with it: one item marked, the one Enter would run; a row with a flyout opens it after a moment.
    menu.addEventListener('pointerover', (e) => {
        if (e.pointerType !== 'mouse') return;
        const item = (e.target as Element).closest<HTMLElement>('[role="menuitem"]');
        if (!item) return;
        if (item !== document.activeElement) item.focus({ preventScroll: true });
        clearHover();
        if (item.hasAttribute('aria-haspopup')) {
            if (sub?.row !== item) hoverTimer = setTimeout(() => openSub(item, false), 150);
        } else if (sub) {
            hoverTimer = setTimeout(() => closeSub(false), 150);
        }
    });
    const onKey = (e: KeyboardEvent) => {
        const inSub = !!sub && sub.rows.includes(document.activeElement as HTMLElement);
        const list = inSub && sub ? sub.rows : items;
        const i = list.indexOf(document.activeElement as HTMLElement);
        if (inSub && (e.key === 'Escape' || e.key === 'ArrowLeft')) { e.preventDefault(); e.stopPropagation(); closeSub(true); return; }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); h.dismiss(true); return; }
        if (e.key === 'Tab') { e.preventDefault(); h.dismiss(true); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault(); e.stopPropagation();
            const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1
                : (i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
            list[n]?.focus();
            return;
        }
        if (i < 0) return;
        const cur = list[i];
        if (!inSub && cur.hasAttribute('aria-haspopup')) {
            if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openSub(cur, true); }
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault(); e.stopPropagation();
            if (inSub) h.run(Number(cur.dataset.i), Number(cur.dataset.sub));
            else h.run(Number(cur.dataset.i));
        }
    };
    const onDown = (e: PointerEvent) => {
        if (menu.contains(e.target as Node) || sub?.el.contains(e.target as Node)) return;
        h.dismiss(false, e.target as Node | null);
    };
    const onLeave = () => h.dismiss(false);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', onLeave);
    window.addEventListener('blur', onLeave);
    let open = true;
    const close = () => {
        if (!open) return;
        open = false;
        closeSub(false);
        window.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('resize', onLeave);
        window.removeEventListener('blur', onLeave);
        menu.remove();
    };
    items[0]?.focus({ preventScroll: true });
    return { el: menu, close };
}
