/**
 * The sentence before the browser's question for the Window Management
 * permission (spec 162 §3, K1.3; Milan's word of 2 Dec 2026), outside the
 * restore's bar:
 *
 * - "Remember this window" on a screen other than the primary one, the
 *   permission not asked yet: the sentence (Continue / Cancel); Continue asks
 *   the browser in its click, granted the screen is kept with the window;
 *   Cancel remembers it as before (without its screen).
 * - ⧉ (or Ctrl/⌘+click) opening a remembered window whose place is on another
 *   screen, not asked yet: the same sentence, then the window on its screen;
 *   Cancel opens it on this one. When the click's activation ran out while the
 *   browser asked, one click "Open window" opens it.
 * - Permission denied: on this screen, with a short sentence where it is
 *   allowed (the icon next to the address › Site settings).
 */

import { strings } from '../strings.js';
import type { ToastOptions } from '../ui/toast.js';
import type { PlaceWhere } from './window-screens.js';

/** The sentence stays this long (as the restore's bar). */
export const SCREEN_ASK_MS = 60_000;
/** "Without the permission … on this screen" and "one more click opens it" stay this long. */
export const SCREEN_SAY_MS = 10_000;

export interface ScreenAskDeps {
    /** A toast now (putToast); its element. */
    toast(message: string, ms: number, opts: ToastOptions): HTMLElement;
    /** The browser's question (askScreens): true when granted. */
    ask(): Promise<boolean>;
    /** Wait (setInterval; a test passes its own). */
    every?(cb: () => void, ms: number): () => void;
}

/**
 * The sentence, then (Continue) the browser's question. Resolves `asked` once
 * the browser answered, `cancel` on Cancel or when the sentence went without
 * an answer (its time, another toast in its place).
 */
export function askScreenFirst(deps: ScreenAskDeps): Promise<'asked' | 'cancel'> {
    return new Promise((resolve) => {
        let settled = false;
        let stop: () => void = () => {};
        const done = (r: 'asked' | 'cancel'): void => {
            if (settled) return;
            settled = true;
            stop();
            resolve(r);
        };
        const el = deps.toast(strings.win.screenPermission, SCREEN_ASK_MS, {
            kind: 'win-screen-ask',
            actionsBelow: true,
            action: {
                label: strings.win.continue,
                // The question in the click (its activation); the answer may take a while.
                run: () => {
                    if (settled) return;
                    settled = true;
                    stop();
                    void deps.ask().catch(() => false).then(() => resolve('asked'));
                },
            },
            more: { label: strings.buttons.cancel, run: () => done('cancel') },
        });
        el.dataset.ask = '';
        const every = deps.every ?? ((cb: () => void, ms: number) => {
            const t = setInterval(cb, ms);
            return () => clearInterval(t);
        });
        stop = every(() => { if (!el.isConnected) done('cancel'); }, 1000);
    });
}

/** What ⧉ opening a window needs (a test passes its own). */
export interface OpenAskDeps extends ScreenAskDeps {
    /** Where a remembered window of the kind opens now (null: none remembered). */
    where(): PlaceWhere | null;
    /** Open it now: its id, or null (blocked). */
    open(): string | null;
    /** Blocked without the question before: the toast with "Try again". */
    blocked(): void;
    /** It opened (`said`: a sentence about its screen is on the screen now). */
    opened(said: boolean): void;
}

/**
 * ⧉ (or Ctrl/⌘+click) opens a window of a kind (from a click's handler): a remembered one whose screen needs
 * the permission not asked yet gets the sentence and the browser's question first; refused, it opens on this
 * screen with the sentence where the permission is allowed.
 */
export function openWithScreenAsk(d: OpenAskDeps): void {
    const attempt = (afterAsk: boolean): void => {
        const where = d.where();
        if (!d.open()) {
            if (!afterAsk) { d.blocked(); return; }
            // The click's activation ran out while the browser asked: one click opens it.
            d.toast(strings.win.screenOpenClick, SCREEN_SAY_MS, {
                kind: 'win-screen-open',
                closable: true,
                action: { label: strings.win.openWindowNow, run: () => attempt(false) },
            });
            return;
        }
        const denied = where === 'denied';
        if (denied) d.toast(strings.win.screenDeniedOne, SCREEN_SAY_MS, { closable: true, kind: 'win-screen' });
        d.opened(denied);
    };
    if (d.where() === 'ask') {
        void askScreenFirst(d).then(() => attempt(true));
        return;
    }
    attempt(false);
}
