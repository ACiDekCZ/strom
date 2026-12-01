/**
 * A fan sector's context menu by the cursor (spec 029 §5.4, spec 158): the
 * person's name and sub line in its head, the items below, the first one
 * focused (Enter runs it). Arrows, Home and End move between the items;
 * Esc and Tab close it; a press outside it, a resize or leaving the window
 * close it too. Shared by the Fan view and the person page's fan.
 */

/** A finger, not a mouse: the menu comes as a bottom sheet. */
export function coarsePointer(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

export interface FanContextMenuItem {
    id: string;
    label: string;
    kbd?: string;
}

export interface FanContextMenuSpec {
    title: string;
    sub: string;
    items: readonly FanContextMenuItem[];
}

export interface FanContextMenuHandlers {
    esc: (text: string) => string;
    /** An item chosen (the caller closes the menu and runs it). */
    run: (index: number) => void;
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
        + spec.items.map((it, i) => `<div class="context-menu-item" role="menuitem" tabindex="-1" data-fan-menu="${esc(it.id)}" data-i="${i}">`
            + `<span>${esc(it.label)}</span>${it.kbd ? `<kbd class="menu-kbd">${esc(it.kbd)}</kbd>` : ''}</div>`).join('');
    document.body.appendChild(menu);
    const M = 8, w = menu.offsetWidth, ht = menu.offsetHeight;
    let x = at.x + 10, y = at.y + 10;
    if (x + w > window.innerWidth - M) x = Math.max(M, at.x - w - 10);
    if (y + ht > window.innerHeight - M) y = Math.max(M, at.y - ht - 10);
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;

    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    menu.addEventListener('click', (e) => {
        const item = (e.target as Element).closest<HTMLElement>('[role="menuitem"]');
        if (item) h.run(Number(item.dataset.i));
    });
    // The mouse moves the focus with it: one item marked, the one Enter would run.
    menu.addEventListener('pointerover', (e) => {
        if (e.pointerType !== 'mouse') return;
        const item = (e.target as Element).closest<HTMLElement>('[role="menuitem"]');
        if (item && item !== document.activeElement) item.focus({ preventScroll: true });
    });
    const onKey = (e: KeyboardEvent) => {
        const i = items.indexOf(document.activeElement as HTMLElement);
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); h.dismiss(true); return; }
        if (e.key === 'Tab') { e.preventDefault(); h.dismiss(true); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault(); e.stopPropagation();
            const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
                : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[n]?.focus();
            return;
        }
        if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); e.stopPropagation(); h.run(Number(items[i].dataset.i)); }
    };
    const onDown = (e: PointerEvent) => {
        if (menu.contains(e.target as Node)) return;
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
        window.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('resize', onLeave);
        window.removeEventListener('blur', onLeave);
        menu.remove();
    };
    items[0]?.focus({ preventScroll: true });
    return { el: menu, close };
}
