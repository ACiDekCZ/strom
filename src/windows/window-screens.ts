/**
 * Screens and the Window Management permission (spec 162 §3), wrapped so that
 * they can be tested: where a remembered window opens again.
 *
 * - On the main window's screen (its centre there): there, whole on it.
 * - On another screen, with the permission granted: on that screen (found by
 *   its label, else by the window's place), whole on it.
 * - That screen not connected (K1.5): on the main window's screen, whole.
 * - Without the permission asked yet ('prompt'), two screens connected: the
 *   restore and ⧉ ask first, with a sentence before the browser's question
 *   (window-restore.ts, window-screen-ask.ts); Cancel: on this screen.
 * - Permission denied: on this screen, with a sentence where it is allowed.
 * - No API (Firefox, Safari): on this screen.
 *
 * "Remember this window" on a screen other than the primary one asks the same
 * way first, so that the screen is kept with it (Milan's word of 2 Dec 2026).
 *
 * The app never asks for the permission by itself: only after a click and the
 * sentence before the question. A window opened by a click cannot wait for a
 * promise, so the permission's state and the screens are read beforehand
 * (`watchScreens`) and kept here.
 */

import type { WindowBounds } from './window-bus.js';
import type { ScreenGeometry } from './window-registry.js';
import type { LayoutScreen, LayoutWindow } from './window-layout.js';

export type ScreenPermission = 'granted' | 'prompt' | 'denied' | 'unsupported';

/** An area of a screen (its available part, without the dock and the menu bar). */
export interface ScreenArea {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** A screen as the Window Management API gives it. */
export interface KnownScreen {
    label: string;
    /** The whole screen. */
    box: ScreenArea;
    /** Its available area. */
    avail: ScreenArea;
}

/** What placing a remembered window reads (a test passes its own). */
export interface ScreensNow {
    /** The browser has the Window Management API (getScreenDetails). */
    api: boolean;
    /** More than one screen (screen.isExtended; false without the API). */
    extended: boolean;
    permission: ScreenPermission;
    /** The screens, with the permission granted (null: not read). */
    screens: KnownScreen[] | null;
}

/** Where a window goes (what `window.open` takes: left, top, its content's width and height). */
export interface WindowPlace {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * Where it opens: `here` on the main window's screen as it stood, `other` on
 * its other screen, `missing` its screen not connected (said once after the
 * restore), `ask` its screen there but the permission not asked yet, `denied`
 * the permission refused (both on this screen until asked), `silent` on this
 * screen without a word (no API: unknown whether another screen is there).
 */
export type PlaceWhere = 'here' | 'other' | 'missing' | 'ask' | 'denied' | 'silent';

export interface RememberedPlace {
    place: WindowPlace;
    where: PlaceWhere;
}

/** The main window's screen's available area. */
export function mainArea(g: ScreenGeometry): ScreenArea {
    return { left: g.availLeft, top: g.availTop, width: g.availWidth, height: g.availHeight };
}

/** The window's centre lies on the area. */
export function centreOn(b: WindowBounds, a: ScreenArea): boolean {
    const x = b.left + b.width / 2;
    const y = b.top + b.height / 2;
    return x >= a.left && x < a.left + a.width && y >= a.top && y < a.top + a.height;
}

/** The window moved (and cut down when larger) so that it lies wholly on the area; its content cut down alike. */
export function clampToScreen(b: WindowBounds, a: ScreenArea, inner?: { width: number; height: number }): WindowPlace {
    const width = Math.max(200, Math.min(b.width, a.width));
    const height = Math.max(200, Math.min(b.height, a.height));
    const left = Math.max(a.left, Math.min(b.left, a.left + a.width - width));
    const top = Math.max(a.top, Math.min(b.top, a.top + a.height - height));
    const cw = inner ? Math.max(150, inner.width - (b.width - width)) : width;
    const ch = inner ? Math.max(150, inner.height - (b.height - height)) : height;
    return { left: Math.round(left), top: Math.round(top), width: Math.round(cw), height: Math.round(ch) };
}

/** The screen a window stood on: by its label, else the one with the same place and size. */
export function findScreen(stored: LayoutScreen, screens: readonly KnownScreen[]): KnownScreen | null {
    if (stored.label) {
        const byLabel = screens.find(s => s.label === stored.label);
        if (byLabel) return byLabel;
    }
    return screens.find(s => s.box.left === stored.left && s.box.top === stored.top
        && s.box.width === stored.width && s.box.height === stored.height) ?? null;
}

/** The screen a window's centre lies on (null: none of them). */
export function screenOf(b: WindowBounds, screens: readonly KnownScreen[]): KnownScreen | null {
    return screens.find(s => centreOn(b, s.box)) ?? null;
}

/** Where a remembered window opens now (see the module's head). */
export function placeRemembered(w: LayoutWindow, g: ScreenGeometry, now: ScreensNow): RememberedPlace {
    const here = mainArea(g);
    const onHere = (where: PlaceWhere): RememberedPlace => ({ place: clampToScreen(w.bounds, here, w.inner), where });
    if (centreOn(w.bounds, here)) return onHere('here');
    if (!now.api) return onHere('silent');
    if (now.permission === 'granted' && now.screens) {
        const s = (w.screen ? findScreen(w.screen, now.screens) : null) ?? screenOf(w.bounds, now.screens);
        if (!s) return onHere('missing');
        // Its own place, pulled whole onto that screen (the screens may have been arranged anew).
        return { place: clampToScreen(w.bounds, s.avail, w.inner), where: 'other' };
    }
    if (!now.extended) return onHere('missing');
    if (now.permission === 'denied') return onHere('denied');
    if (now.permission === 'prompt') return onHere('ask');
    return onHere('silent');
}

// ---- the browser's screens (kept for a click's handler) ----

interface ScreenDetailedLike {
    label?: string;
    left: number; top: number; width: number; height: number;
    availLeft: number; availTop: number; availWidth: number; availHeight: number;
}
interface ScreenDetailsLike {
    screens: readonly ScreenDetailedLike[];
    addEventListener?: (type: 'screenschange', cb: () => void) => void;
}

/** The browser's side (a test passes its own). */
export interface ScreensEnv {
    getScreenDetails?: () => Promise<ScreenDetailsLike>;
    isExtended?: () => boolean;
    queryPermission?: (name: string) => Promise<{ state: string; addEventListener?: (type: 'change', cb: () => void) => void }>;
    /** This window stands on a screen other than the primary one (read without the permission). */
    offPrimary?: () => boolean;
}

/**
 * The window's screen is not the primary one, as far as the browser tells it
 * without the permission: the primary screen starts at 0, 0 (macOS, Windows);
 * its available area only lacks the menu bar or a taskbar at its top.
 */
export function offPrimaryScreen(s: { availLeft?: number; availTop?: number; left?: number; top?: number }): boolean {
    if (typeof s.left === 'number' && typeof s.top === 'number') return s.left !== 0 || s.top !== 0;
    const l = s.availLeft ?? 0;
    const t = s.availTop ?? 0;
    return l !== 0 || t < 0 || t > PRIMARY_TOP_BAR_MAX;
}

/** The highest menu bar or taskbar at the primary screen's top (px). */
const PRIMARY_TOP_BAR_MAX = 120;

function browserEnv(): ScreensEnv {
    if (typeof window === 'undefined') return {};
    const w = window as Window & { getScreenDetails?: () => Promise<ScreenDetailsLike> };
    const env: ScreensEnv = {};
    if (typeof w.getScreenDetails === 'function') env.getScreenDetails = () => w.getScreenDetails!();
    env.isExtended = () => (screen as Screen & { isExtended?: boolean }).isExtended === true;
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
    env.offPrimary = () => offPrimaryScreen(screen as Screen & { availLeft?: number; availTop?: number; left?: number; top?: number });
    if (perms?.query) env.queryPermission = (name) => perms.query({ name } as unknown as PermissionDescriptor) as unknown as ReturnType<NonNullable<ScreensEnv['queryPermission']>>;
    return env;
}

let env: ScreensEnv | null = null;
let permission: ScreenPermission = 'unsupported';
let screens: KnownScreen[] | null = null;
let watching: Promise<void> | null = null;

function readScreens(d: ScreenDetailsLike): KnownScreen[] {
    return d.screens.map(s => ({
        label: s.label ?? '',
        box: { left: s.left, top: s.top, width: s.width, height: s.height },
        avail: { left: s.availLeft, top: s.availTop, width: s.availWidth, height: s.availHeight },
    }));
}

async function readPermission(e: ScreensEnv): Promise<ScreenPermission> {
    if (!e.getScreenDetails || !e.queryPermission) return 'unsupported';
    for (const name of ['window-management', 'window-placement']) {
        try {
            const st = await e.queryPermission(name);
            const s = st.state;
            st.addEventListener?.('change', () => { void refreshScreens(); });
            return s === 'granted' || s === 'denied' ? s : 'prompt';
        } catch { /* an older name, or none */ }
    }
    return 'unsupported';
}

/** Read again the permission and, granted, the screens (no question asked). */
export async function refreshScreens(): Promise<void> {
    const e = env ?? (env = browserEnv());
    permission = await readPermission(e);
    if (permission === 'granted' && e.getScreenDetails) {
        try {
            const d = await e.getScreenDetails();
            screens = readScreens(d);
            d.addEventListener?.('screenschange', () => { screens = readScreens(d); });
        } catch {
            screens = null;
        }
    } else {
        screens = null;
    }
}

/** Start reading the permission and the screens (once; again with `refreshScreens`). */
export function watchScreens(e?: ScreensEnv): Promise<void> {
    if (e) {
        env = e;
        watching = null;
    }
    if (!watching) watching = refreshScreens();
    return watching;
}

/** The screens as read last. */
export function screensNow(): ScreensNow {
    const e = env ?? (env = browserEnv());
    return { api: !!e.getScreenDetails, extended: e.isExtended?.() ?? false, permission, screens };
}

/**
 * The browser's question for the permission (only after a click and the
 * sentence before it): true when it was granted.
 */
export async function askScreens(): Promise<boolean> {
    const e = env ?? (env = browserEnv());
    if (!e.getScreenDetails) return false;
    try {
        const d = await e.getScreenDetails();
        screens = readScreens(d);
        permission = 'granted';
        d.addEventListener?.('screenschange', () => { screens = readScreens(d); });
        return true;
    } catch {
        await refreshScreens();
        return false;
    }
}

/** This window stands on a screen other than the primary one (false: unknown). */
export function windowOffPrimary(): boolean {
    const e = env ?? (env = browserEnv());
    try { return e.offPrimary?.() ?? false; } catch { return false; }
}

/**
 * What "Remember this window" does about the screen first: `ask` the sentence
 * and the browser's question (the permission not asked yet, the window off the
 * primary screen), `denied` it is remembered without its screen (said where
 * the permission is allowed), `none` as it is.
 */
export function rememberScreenStep(now: ScreensNow, offPrimary: boolean): 'ask' | 'denied' | 'none' {
    if (!now.api || !now.extended || !offPrimary) return 'none';
    if (now.permission === 'prompt') return 'ask';
    if (now.permission === 'denied') return 'denied';
    return 'none';
}

/**
 * The screen this window stands on, for "Remember this window" (only with the
 * permission granted; null otherwise).
 */
export async function currentScreenOf(b: WindowBounds): Promise<LayoutScreen | null> {
    await watchScreens();
    if (permission !== 'granted' || !screens) return null;
    const s = screenOf(b, screens);
    return s ? { label: s.label, ...s.box } : null;
}

/** Tests: forget what was read. */
export function resetScreensForTest(): void {
    env = null;
    permission = 'unsupported';
    screens = null;
    watching = null;
}
