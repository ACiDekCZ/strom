/**
 * A satellite's ⧉ menu (spec 162, Milan's word of 2 Dec 2026): "Open another
 * window" (where the window has it), then "Remember this window" — or, once
 * remembered, "Remember this window again" and "Forget this window". The
 * window is kept as it stands now (kind, section, place, size, screen) in its
 * tree's layout (window-layout.ts) by the main window; a move after that is
 * not kept. Without the main window nothing can be written: the items are
 * there, unavailable, with the reason in their title.
 *
 * The same menu sits in a view's window (sat-header.ts, ⧉ beside Undo/Redo)
 * and in the Research overview's window and its section windows (their
 * heading's ⧉).
 */

import { strings } from '../strings.js';
import { menuKeyTarget } from './sat-header.js';
import { askScreens, currentScreenOf, rememberScreenStep, screensNow, watchScreens, windowOffPrimary } from './window-screens.js';
import { askScreenFirst, type ScreenAskDeps } from './window-screen-ask.js';
import { putToast } from '../ui/toast.js';

/** What the remember items read of the window's client (SatelliteClient). */
export interface RememberClient {
    readonly connection: string;
    readonly remembered: boolean;
    remember(forget: boolean, extra?: { inner?: { width: number; height: number }; screen?: unknown }): Promise<boolean>;
}

/**
 * The remember items' side for a satellite: its size and screen as it stands now go with it. Off the primary
 * screen with the permission not asked yet, the sentence and the browser's question come first (K1.3); denied,
 * it is remembered without its screen and the toast says where the permission is allowed.
 */
export function rememberDeps(
    client: RememberClient, win: Window | null, toast: (text: string) => void,
    ask: ScreenAskDeps = { toast: putToast, ask: askScreens },
): Pick<WindowMenuDeps, 'remembered' | 'canRemember' | 'remember' | 'toast'> {
    return {
        remembered: () => client.remembered,
        canRemember: () => client.connection === 'connected',
        remember: async (forget) => {
            if (forget || !win) return client.remember(forget);
            await watchScreens().catch(() => undefined);
            const step = rememberScreenStep(screensNow(), windowOffPrimary());
            if (step === 'ask') await askScreenFirst(ask);
            const bounds = { left: win.screenX, top: win.screenY, width: win.outerWidth, height: win.outerHeight };
            const screen = await currentScreenOf(bounds).catch(() => null);
            const ok = await client.remember(false, { inner: { width: win.innerWidth, height: win.innerHeight }, ...(screen ? { screen } : {}) });
            // Refused (now or before): it opens on the main screen; said with where it is allowed.
            if (ok && !screen && step !== 'none' && screensNow().permission === 'denied') return strings.win.rememberedNoScreen;
            return ok;
        },
        toast,
    };
}

export interface WindowMenuDeps {
    /** "Open another window" (absent: not in the menu). */
    openAnother?: () => void;
    /** Why another window cannot open now ('' when it can). */
    anotherBlocked?: () => string;
    /** This window's kind (and section) is remembered for its tree now. */
    remembered: () => boolean;
    /** The main window is there to write it. */
    canRemember: () => boolean;
    /** Remember (false) or forget (true): true when it was written (a text: written, said with it). */
    remember: (forget: boolean) => Promise<boolean | string>;
    /** A short message in this window. */
    toast: (text: string) => void;
}

export interface WindowMenu {
    /** The button's state again (its name, whether it works). */
    refresh(): void;
    close(returnFocus: boolean): void;
    readonly isOpen: boolean;
}

/** The menu's items as the window is now (kept apart from the DOM for its test). */
export interface WindowMenuItem {
    key: 'another' | 'remember' | 'again' | 'forget';
    label: string;
    disabled: boolean;
    /** The reason it cannot be used (its title). */
    why?: string;
}

/** What the menu offers now. */
export function windowMenuItems(deps: Pick<WindowMenuDeps, 'openAnother' | 'anotherBlocked' | 'remembered' | 'canRemember'>): WindowMenuItem[] {
    const out: WindowMenuItem[] = [];
    if (deps.openAnother) {
        const why = deps.anotherBlocked?.() ?? '';
        out.push({ key: 'another', label: strings.win.openAnother, disabled: !!why, ...(why ? { why } : {}) });
    }
    const can = deps.canRemember();
    const why = can ? undefined : strings.win.rememberNoMain;
    if (deps.remembered()) {
        out.push({ key: 'again', label: strings.win.rememberAgain, disabled: !can, ...(why ? { why } : {}) });
        out.push({ key: 'forget', label: strings.win.forgetWindow, disabled: !can, ...(why ? { why } : {}) });
    } else {
        out.push({ key: 'remember', label: strings.win.rememberWindow, disabled: !can, ...(why ? { why } : {}) });
    }
    return out;
}

/** ⧉ opens the window's menu (the button is the caller's, drawn as before). */
export function attachWindowMenu(doc: Document, button: HTMLButtonElement, deps: WindowMenuDeps): WindowMenu {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    let menu: HTMLElement | null = null;
    let busy = false;

    const items = (): HTMLElement[] => (menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : []);
    const onOutside = (e: Event): void => {
        const t = e.target as Node | null;
        if (menu && t && !menu.contains(t) && !button.contains(t)) close(false);
    };
    function close(returnFocus: boolean): void {
        if (!menu) return;
        menu.remove();
        menu = null;
        button.setAttribute('aria-expanded', 'false');
        button.classList.remove('is-open');
        doc.removeEventListener('pointerdown', onOutside, true);
        if (returnFocus) button.focus();
    }

    const pick = (key: WindowMenuItem['key']): void => {
        if (key === 'another') {
            deps.openAnother?.();
            return;
        }
        if (busy) return;
        busy = true;
        const forget = key === 'forget';
        void deps.remember(forget).then((ok) => {
            busy = false;
            deps.toast(!ok ? strings.win.rememberNoMain : typeof ok === 'string' ? ok : forget ? strings.win.windowForgotten : strings.win.windowRemembered);
        });
    };

    const fill = (m: HTMLElement): void => {
        m.replaceChildren();
        const list = windowMenuItems(deps);
        list.forEach((it, i) => {
            if (i > 0 && list[i - 1].key === 'another') {
                const sep = doc.createElement('div');
                sep.className = 'view-window-sep';
                m.appendChild(sep);
            }
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'view-window-item';
            b.setAttribute('role', 'menuitem');
            b.dataset.key = it.key;
            if (it.disabled) b.setAttribute('aria-disabled', 'true');
            if (it.why) b.title = it.why;
            const l = doc.createElement('span');
            l.className = 'view-window-item-label';
            l.textContent = it.label;
            b.appendChild(l);
            b.addEventListener('click', () => {
                if (b.getAttribute('aria-disabled') === 'true') return;
                close(true);
                pick(it.key);
            });
            m.appendChild(b);
        });
    };

    const place = (m: HTMLElement): void => {
        const r = button.getBoundingClientRect();
        const vw = doc.defaultView?.innerWidth ?? 320;
        const w = Math.min(300, vw - 16);
        const left = Math.max(8, Math.min(r.right - w, vw - w - 8));
        m.style.width = `${w}px`;
        m.style.top = `${Math.round(r.bottom + 6)}px`;
        m.style.left = `${Math.round(left)}px`;
        m.style.maxHeight = `calc(100vh - ${Math.round(r.bottom + 6)}px - 12px)`;
    };

    const open = (focus: 'first' | 'last'): void => {
        if (menu) return;
        const m = doc.createElement('div');
        m.className = 'view-window-menu sat-window-menu';
        m.setAttribute('role', 'menu');
        m.setAttribute('aria-label', strings.win.windowMenu);
        fill(m);
        m.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close(true);
                return;
            }
            if (e.key === 'Tab') { close(false); return; }
            const list = items();
            const next = menuKeyTarget(e.key, list.indexOf(doc.activeElement as HTMLElement), list.length);
            if (next < 0) return;
            e.preventDefault();
            list[next].focus();
        });
        doc.body.appendChild(m);
        place(m);
        menu = m;
        button.setAttribute('aria-expanded', 'true');
        button.classList.add('is-open');
        doc.addEventListener('pointerdown', onOutside, true);
        const list = items();
        list[focus === 'first' ? 0 : list.length - 1]?.focus();
    };

    button.addEventListener('click', () => { if (menu) close(false); else open('first'); });
    button.addEventListener('keydown', (e) => {
        if (menu) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); open('first'); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); open('last'); }
    });
    doc.defaultView?.addEventListener('resize', () => close(false));

    const refresh = (): void => {
        button.setAttribute('aria-label', strings.win.windowMenu);
        button.title = strings.win.windowMenu;
        if (menu) {
            const at = items().indexOf(doc.activeElement as HTMLElement);
            fill(menu);
            items()[Math.max(0, at)]?.focus();
        }
    };
    refresh();
    return {
        refresh,
        close,
        get isOpen() { return menu !== null; },
    };
}
