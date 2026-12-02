/**
 * The remembered windows (spec 162, Milan's word of 2 Dec 2026): kept only by
 * "Remember this window" (one per kind and section, again replaces it),
 * forgotten one by one or all ("Forget the layout" with Undo), by tree, at
 * most 20 trees; where a remembered window opens again (its screen, the main
 * one when it is gone, whole on it); the restore after the start (D1: one
 * tried at once, all with pop-ups allowed, else the bar one per click), the
 * sections with the overview, the permission's question only after a click.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
    LAYOUT_KEY, MAX_LAYOUT_TREES, forgetLayout, forgetWindow, layoutKey, layoutListLabel, missingWindows, readLayout,
    rememberWindow, rememberedKeys, rememberedWindow, restoreLayout, setWindowInMain, writeLayout, type LayoutWindow,
} from '../window-layout.js';
import {
    clampToScreen, findScreen, offPrimaryScreen, placeRemembered, rememberScreenStep, resetScreensForTest, watchScreens,
    type KnownScreen, type ScreensEnv, type ScreensNow,
} from '../window-screens.js';
import { openWithScreenAsk, type OpenAskDeps } from '../window-screen-ask.js';
import { WindowRestore, RESTORE_WAIT_MS, type RestoreHost } from '../window-restore.js';
import { rememberDeps, windowMenuItems } from '../window-menu.js';
import type { ScreenGeometry } from '../window-registry.js';
import type { ToastOptions } from '../../ui/toast.js';
import { strings } from '../../strings.js';

function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => { m.set(k, v); },
        removeItem: (k: string) => { m.delete(k); },
        clear: () => m.clear(),
        key: () => null,
        get length() { return m.size; },
    } as Storage;
}

const T = 'tree-a';
const box = (left: number, top: number, width = 800, height = 600) => ({ left, top, width, height });
const G: ScreenGeometry = { screenX: 0, screenY: 0, outerWidth: 1000, outerHeight: 900, availLeft: 0, availTop: 25, availWidth: 1920, availHeight: 1055 };
const NO_API: ScreensNow = { api: false, extended: false, permission: 'unsupported', screens: null };

let s: Storage;
beforeEach(() => { s = memoryStorage(); });

describe('the tree\'s remembered windows', () => {
    it('one per kind and section: remembering again replaces it in its place; a section is its own', () => {
        rememberWindow(T, { kind: 'table', bounds: box(100, 100) }, s, 1);
        rememberWindow(T, { kind: 'overview', section: 'queue', bounds: box(1200, 80, 480, 800) }, s, 2);
        rememberWindow(T, { kind: 'overview', bounds: box(300, 50) }, s, 3);
        rememberWindow(T, { kind: 'table', bounds: box(400, 200), inner: { width: 790, height: 520 } }, s, 4);
        expect(rememberedKeys(T, s)).toEqual(['table', 'overview:queue', 'overview']);
        expect(rememberedWindow(T, 'table', null, s)).toEqual({ kind: 'table', bounds: box(400, 200), inner: { width: 790, height: 520 } });
        expect(rememberedWindow(T, 'overview', 'queue', s)?.bounds).toEqual(box(1200, 80, 480, 800));
        expect(readLayout(T, s)?.savedAt).toBe(4);
    });

    it('by tree: another tree has its own, none of this one', () => {
        rememberWindow(T, { kind: 'map', bounds: box(0, 0) }, s);
        expect(readLayout('tree-b', s)).toBeNull();
        expect(rememberedWindow('tree-b', 'map', null, s)).toBeNull();
    });

    it('"Forget this window" takes only it; the last one gone leaves no layout', () => {
        rememberWindow(T, { kind: 'map', bounds: box(0, 0) }, s);
        rememberWindow(T, { kind: 'table', bounds: box(0, 0) }, s);
        expect(forgetWindow(T, 'map', null, s)).toBe(true);
        expect(forgetWindow(T, 'map', null, s)).toBe(false);
        expect(rememberedKeys(T, s)).toEqual(['table']);
        forgetWindow(T, 'table', null, s);
        expect(readLayout(T, s)).toBeNull();
    });

    it('"Forget the layout" gives the old one back for Undo', () => {
        rememberWindow(T, { kind: 'map', bounds: box(0, 0) }, s);
        rememberWindow(T, { kind: 'fan', bounds: box(10, 10) }, s);
        const old = forgetLayout(T, s);
        expect(readLayout(T, s)).toBeNull();
        restoreLayout(T, old!, s);
        expect(rememberedKeys(T, s)).toEqual(['map', 'fan']);
        expect(forgetLayout('none', s)).toBeNull();
    });

    it('at most 20 trees: the one written longest ago goes', () => {
        for (let i = 0; i <= MAX_LAYOUT_TREES; i++) rememberWindow(`t${i}`, { kind: 'map', bounds: box(0, 0) }, s, 100 + i);
        expect(readLayout('t0', s)).toBeNull();
        expect(readLayout('t1', s)).not.toBeNull();
        expect(readLayout(`t${MAX_LAYOUT_TREES}`, s)).not.toBeNull();
    });

    it('broken JSON, an unknown version or a bad window read as none (nothing thrown)', () => {
        s.setItem(LAYOUT_KEY, '{oops');
        expect(readLayout(T, s)).toBeNull();
        s.setItem(LAYOUT_KEY, JSON.stringify({ v: 2, trees: { [T]: { v: 1, savedAt: 1, windows: [{ kind: 'map', bounds: box(0, 0) }] } } }));
        expect(readLayout(T, s)).toBeNull();
        s.setItem(LAYOUT_KEY, JSON.stringify({ v: 1, trees: { [T]: { v: 1, savedAt: 1, windows: [
            { kind: 'book', bounds: box(0, 0) }, { kind: 'map', bounds: box(0, 0, 20, 20) }, { kind: 'table', bounds: box(0, 0) },
            { kind: 'overview', section: 'nonsense', bounds: box(0, 0) },
        ] } } }));
        expect(readLayout(T, s)?.windows).toEqual([{ kind: 'table', bounds: box(0, 0) }, { kind: 'overview', bounds: box(0, 0) }]);
        rememberWindow(T, { kind: 'map', bounds: 'x' } as unknown as LayoutWindow, s);
        expect(rememberedKeys(T, s)).toEqual(['table', 'overview']);
    });

    it('the missing ones: each running window of the same kind and section takes one away', () => {
        rememberWindow(T, { kind: 'table', bounds: box(0, 0) }, s);
        rememberWindow(T, { kind: 'overview', section: 'now', bounds: box(0, 0) }, s);
        rememberWindow(T, { kind: 'overview', bounds: box(0, 0) }, s);
        const l = readLayout(T, s);
        expect(missingWindows(l, [{ kind: 'overview' }]).map(w => layoutKey(w.kind, w.section))).toEqual(['table', 'overview:now']);
        expect(missingWindows(l, [{ kind: 'overview', section: 'now' }, { kind: 'table' }])).toEqual([{ kind: 'overview', bounds: box(0, 0) }]);
        expect(missingWindows(null, [])).toEqual([]);
    });

    it('the list: three names, then "+ N"', () => {
        const ws = (['table', 'map', 'fan', 'timeline', 'family'] as const).map(kind => ({ kind }));
        expect(layoutListLabel(ws.slice(0, 2), k => k, n => `+ ${n}`)).toBe('table, map');
        expect(layoutListLabel(ws, k => k, n => `+ ${n}`)).toBe('table, map, fan + 2');
    });
});

describe('where a remembered window opens', () => {
    const second: KnownScreen = { label: 'DELL U2720Q', box: { left: 1920, top: 0, width: 2560, height: 1440 }, avail: { left: 1920, top: 0, width: 2560, height: 1440 } };
    const main: KnownScreen = { label: 'Built-in', box: { left: 0, top: 0, width: 1920, height: 1080 }, avail: { left: 0, top: 25, width: 1920, height: 1055 } };

    it('on this screen: where it stood, its content\'s size', () => {
        const w: LayoutWindow = { kind: 'table', bounds: box(200, 100, 820, 640), inner: { width: 800, height: 580 } };
        expect(placeRemembered(w, G, NO_API)).toEqual({ where: 'here', place: { left: 200, top: 100, width: 800, height: 580 } });
    });

    it('larger than the screen or partly off it: whole on it', () => {
        expect(clampToScreen(box(1500, 900, 800, 600), { left: 0, top: 25, width: 1920, height: 1055 })).toEqual({ left: 1120, top: 480, width: 800, height: 600 });
        expect(clampToScreen(box(-50, 0, 2400, 1200), { left: 0, top: 25, width: 1920, height: 1055 }, { width: 2380, height: 1140 }))
            .toEqual({ left: 0, top: 25, width: 1900, height: 995 });
    });

    it('on the second screen with the permission: there (by its label); the screen gone: here, said', () => {
        const w: LayoutWindow = { kind: 'map', bounds: box(2100, 100), screen: { label: 'DELL U2720Q', ...second.box } };
        const granted: ScreensNow = { api: true, extended: true, permission: 'granted', screens: [main, second] };
        expect(placeRemembered(w, G, granted)).toEqual({ where: 'other', place: { left: 2100, top: 100, width: 800, height: 600 } });
        const gone: ScreensNow = { api: true, extended: false, permission: 'granted', screens: [main] };
        expect(placeRemembered(w, G, gone)).toEqual({ where: 'missing', place: { left: 1120, top: 100, width: 800, height: 600 } });
        expect(findScreen({ label: '', ...second.box }, [main, second])).toBe(second);
    });

    it('two screens, the permission not asked: here, to ask; denied: here; no API: here, silently', () => {
        const w: LayoutWindow = { kind: 'map', bounds: box(2100, 100) };
        expect(placeRemembered(w, G, { api: true, extended: true, permission: 'prompt', screens: null }).where).toBe('ask');
        expect(placeRemembered(w, G, { api: true, extended: true, permission: 'denied', screens: null }).where).toBe('denied');
        expect(placeRemembered(w, G, { api: true, extended: false, permission: 'prompt', screens: null }).where).toBe('missing');
        expect(placeRemembered(w, G, NO_API).where).toBe('silent');
    });
});

describe('the restore after the start', () => {
    interface Harness { r: WindowRestore; opened: LayoutWindow[]; toasts: { message: string; opts: ToastOptions; el: HTMLElement }[]; allow: () => boolean; running: { kind: LayoutWindow['kind']; section?: LayoutWindow['section'] }[]; timers: (() => void)[] }
    function harness(over: Partial<RestoreHost> & { allow?: () => boolean } = {}): Harness {
        const h = { opened: [] as LayoutWindow[], toasts: [] as Harness['toasts'], running: [] as Harness['running'], timers: [] as (() => void)[], allow: over.allow ?? (() => true) } as Harness;
        h.r = new WindowRestore({
            treeId: () => T,
            running: () => h.running,
            canOverview: () => true,
            geometry: () => G,
            screens: () => NO_API,
            open: (w) => {
                if (!h.allow()) return null;
                h.opened.push(w);
                h.running.push({ kind: w.kind, ...(w.section ? { section: w.section } : {}) });
                return `id${h.opened.length}`;
            },
            label: (k, sec) => sec ?? k,
            toast: (message, _ms, opts) => {
                const el = { isConnected: true, dataset: {} as DOMStringMap, remove() { (el as { isConnected: boolean }).isConnected = false; } } as unknown as HTMLElement;
                h.toasts.push({ message, opts, el });
                return el;
            },
            layout: (id) => readLayout(id, s),
            later: (cb) => { h.timers.push(cb); },
            ...over,
        });
        return h;
    }
    const lastToast = (h: Harness) => h.toasts[h.toasts.length - 1];
    const click = (h: Harness) => lastToast(h).opts.action!.run();

    beforeEach(() => {
        rememberWindow(T, { kind: 'table', bounds: box(100, 100) }, s);
        rememberWindow(T, { kind: 'map', bounds: box(300, 100) }, s);
        rememberWindow(T, { kind: 'overview', section: 'now', bounds: box(900, 100, 480, 800) }, s);
    });

    it('pop-ups allowed: all open by themselves after the windows\' hello, no bar', () => {
        const h = harness();
        h.r.start();
        expect(h.opened).toHaveLength(0);
        expect(RESTORE_WAIT_MS).toBe(2000);
        h.timers.forEach(t => t());
        expect(h.opened.map(w => layoutKey(w.kind, w.section))).toEqual(['table', 'map', 'overview:now']);
        expect(h.toasts).toHaveLength(0);
    });

    it('without pop-ups: the bar lists them; one window per click, then "Restore next window (N left)" with the note', () => {
        let budget = 0;
        const h = harness({ allow: () => budget-- > 0 });
        h.r.offer();
        expect(h.opened).toHaveLength(0);
        expect(lastToast(h).message).toBe(strings.win.restoreLead('table, map, now'));
        expect(lastToast(h).opts).toMatchObject({ kind: 'win-restore', closable: true, escCloses: true, closeLabel: strings.win.restoreHide, action: { label: strings.win.restoreWindows(3) } });
        budget = 1; click(h);
        expect(h.opened.map(w => w.kind)).toEqual(['table']);
        expect(lastToast(h).opts).toMatchObject({ action: { label: strings.win.restoreNext(2) }, note: strings.win.restoreOnePerClick });
        expect(lastToast(h).message).toBe(strings.win.restoreLead('map, now'));
        budget = 1; click(h);
        budget = 1; click(h);
        expect(h.opened).toHaveLength(3);
        expect(h.r.barElement).toBeNull();
    });

    it('offered once per run and tree; nothing missing: no bar; the running ones are not offered', () => {
        const h = harness({ allow: () => false });
        h.running.push({ kind: 'table' }, { kind: 'map' }, { kind: 'overview', section: 'now' });
        h.r.offer();
        expect(h.toasts).toHaveLength(0);
        h.running.splice(0, 1);
        h.r.offer();
        expect(lastToast(h).message).toBe(strings.win.restoreLead('table'));
        h.r.hide();
        h.r.offer();
        expect(h.toasts).toHaveLength(1);
    });

    it('a window opened another way takes the bar away', () => {
        const h = harness({ allow: () => false });
        h.r.offer();
        expect(h.r.barElement).not.toBeNull();
        h.r.otherOpened();
        expect(h.r.barElement).toBeNull();
    });

    it('no research: the overview\'s windows are not offered', () => {
        const h = harness({ allow: () => false, canOverview: () => false });
        h.r.offer();
        expect(lastToast(h).message).toBe(strings.win.restoreLead('table, map'));
    });

    it('the overview opened: its remembered sections open (one per click), the rest the bar offers', () => {
        rememberWindow(T, { kind: 'overview', section: 'queue', bounds: box(1400, 100, 480, 800) }, s);
        let budget = 1;
        const h = harness({ allow: () => budget-- > 0 });
        h.r.openSections();
        expect(h.opened.map(w => w.section)).toEqual(['now']);
        expect(lastToast(h).message).toBe(strings.win.restoreLead('queue'));
        expect(lastToast(h).opts.action!.label).toBe(strings.win.restoreNext(1));
        budget = 1; click(h);
        expect(h.opened.map(w => w.section)).toEqual(['now', 'queue']);
        h.r.openSections();
        expect(h.opened).toHaveLength(2);
    });

    it('⧉ "Restore windows" opens the missing ones in its click', () => {
        const h = harness();
        h.running.push({ kind: 'map' });
        h.r.restoreFromClick();
        expect(h.opened.map(w => layoutKey(w.kind, w.section))).toEqual(['table', 'overview:now']);
    });

    it('another screen, the permission not asked: the click asks first; Cancel opens it here, said at the end', async () => {
        forgetLayout(T, s);
        rememberWindow(T, { kind: 'map', bounds: box(2100, 100) }, s);
        let perm: ScreensNow = { api: true, extended: true, permission: 'prompt', screens: null };
        let asked = 0;
        const h = harness({ screens: () => perm, ask: async () => { asked++; perm = { ...perm, permission: 'granted', screens: [] }; return true; } });
        h.r.offer();
        // Not without a click: the bar.
        expect(h.opened).toHaveLength(0);
        click(h);
        expect(lastToast(h).message).toBe(strings.win.screenPermission);
        expect(lastToast(h).opts).toMatchObject({ action: { label: strings.win.continue }, more: { label: strings.buttons.cancel } });
        expect(lastToast(h).opts.closable).toBeUndefined();
        expect(asked).toBe(0);
        lastToast(h).opts.more!.run();
        expect(h.opened.map(w => w.kind)).toEqual(['map']);
        expect(lastToast(h).message).toBe(strings.win.screenNotAllowed(1));
    });

    it('the permission denied: on this screen, the end says where it is allowed', () => {
        forgetLayout(T, s);
        rememberWindow(T, { kind: 'map', bounds: box(2100, 100) }, s);
        const h = harness({ screens: () => ({ api: true, extended: true, permission: 'denied', screens: null }) });
        h.r.offer();
        expect(h.opened.map(w => w.kind)).toEqual(['map']);
        expect(lastToast(h).message).toBe(`${strings.win.screenNotAllowed(1)} ${strings.win.screenAllowHow}`);
    });

    it('a window back in the main window is not offered (its place stays)', () => {
        const all = readLayout(T, s)!;
        writeLayout(T, { ...all, windows: all.windows.map(w => (w.kind === 'map' ? { ...w, inMain: true as const } : w)) }, s);
        const h = harness({ allow: () => false });
        h.r.offer();
        expect(lastToast(h).message).toBe(strings.win.restoreLead('table, now'));
        expect(lastToast(h).opts.action!.label).toBe(strings.win.restoreWindows(2));
        expect(rememberedWindow(T, 'map', null, s)?.bounds).toEqual(box(300, 100));
    });

    it('Continue: the browser\'s question, then the window on its screen', async () => {
        forgetLayout(T, s);
        rememberWindow(T, { kind: 'map', bounds: box(2100, 100) }, s);
        const second: KnownScreen = { label: 'B', box: { left: 1920, top: 0, width: 2560, height: 1440 }, avail: { left: 1920, top: 0, width: 2560, height: 1440 } };
        let perm: ScreensNow = { api: true, extended: true, permission: 'prompt', screens: null };
        const places: unknown[] = [];
        const h = harness({ screens: () => perm, ask: async () => { perm = { ...perm, permission: 'granted', screens: [second] }; return true; } });
        const open = h.r as unknown as { host: RestoreHost };
        const orig = open.host.open;
        open.host.open = (w, p) => { places.push(p); return orig(w, p); };
        h.r.offer();
        click(h);
        lastToast(h).opts.action!.run();
        await Promise.resolve();
        await Promise.resolve();
        expect(places).toEqual([{ left: 2100, top: 100, width: 800, height: 600 }]);
    });
});

describe('the satellite\'s ⧉ menu', () => {
    it('"Open another window", then Remember; remembered: Remember again and Forget; without the main window unavailable', () => {
        const base = { openAnother: () => {}, anotherBlocked: () => '', remembered: () => false, canRemember: () => true };
        expect(windowMenuItems(base).map(i => i.label)).toEqual([strings.win.openAnother, strings.win.rememberWindow]);
        expect(windowMenuItems({ ...base, remembered: () => true }).map(i => i.key)).toEqual(['another', 'again', 'forget']);
        const off = windowMenuItems({ ...base, canRemember: () => false });
        expect(off[1]).toMatchObject({ key: 'remember', disabled: true, why: strings.win.rememberNoMain });
        expect(windowMenuItems({ remembered: () => false, canRemember: () => true }).map(i => i.key)).toEqual(['remember']);
    });
});

/** A toast as the tests see it: its element can go (the time, another in its place). */
interface SeenToast { message: string; opts: ToastOptions; el: HTMLElement & { isConnected: boolean } }
function toastSpy() {
    const toasts: SeenToast[] = [];
    let tick: (() => void) | null = null;
    return {
        toasts,
        toast: (message: string, _ms: number, opts: ToastOptions) => {
            const el = { isConnected: true, dataset: {} as DOMStringMap } as unknown as SeenToast['el'];
            toasts.push({ message, opts, el });
            return el;
        },
        every: (cb: () => void) => { tick = cb; return () => { tick = null; }; },
        tick: () => tick?.(),
        last: () => toasts[toasts.length - 1],
    };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('the screen of a remembered window (K1.3, Milan\'s word of 2 Dec 2026)', () => {
    afterEach(() => { resetScreensForTest(); });

    it('off the primary screen: told without the permission (the primary starts at 0, 0; a menu bar at its top)', () => {
        expect(offPrimaryScreen({ availLeft: 0, availTop: 25 })).toBe(false);
        expect(offPrimaryScreen({ availLeft: 1920, availTop: 0 })).toBe(true);
        expect(offPrimaryScreen({ availLeft: -2560, availTop: 25 })).toBe(true);
        expect(offPrimaryScreen({ availLeft: 0, availTop: 1080 })).toBe(true);
        expect(offPrimaryScreen({ left: 0, top: 0, availLeft: 0, availTop: 38 })).toBe(false);
    });

    it('"Remember this window" asks first only off the primary screen, two screens, not asked yet', () => {
        const prompt: ScreensNow = { api: true, extended: true, permission: 'prompt', screens: null };
        expect(rememberScreenStep(prompt, true)).toBe('ask');
        expect(rememberScreenStep(prompt, false)).toBe('none');
        expect(rememberScreenStep({ ...prompt, extended: false }, true)).toBe('none');
        expect(rememberScreenStep({ ...prompt, permission: 'denied' }, true)).toBe('denied');
        expect(rememberScreenStep({ ...prompt, permission: 'granted', screens: [] }, true)).toBe('none');
        expect(rememberScreenStep(NO_API, true)).toBe('none');
    });

    /** Two screens side by side; the window on the second; the permission as given. */
    function twoScreens(state: 'prompt' | 'denied', answer: 'granted' | 'denied' = 'granted') {
        let perm: string = state;
        const env: ScreensEnv = {
            isExtended: () => true,
            offPrimary: () => true,
            queryPermission: async () => ({ state: perm }),
            getScreenDetails: async () => {
                if (answer === 'denied') { perm = 'denied'; throw new Error('NotAllowedError'); }
                perm = 'granted';
                return { screens: [
                    { label: 'Built-in', left: 0, top: 0, width: 1920, height: 1080, availLeft: 0, availTop: 25, availWidth: 1920, availHeight: 1055 },
                    { label: 'DELL U2720Q', left: 1920, top: 0, width: 2560, height: 1440, availLeft: 1920, availTop: 0, availWidth: 2560, availHeight: 1440 },
                ] };
            },
        };
        resetScreensForTest();
        void watchScreens(env);
        return env;
    }
    const satWin = { screenX: 2100, screenY: 100, outerWidth: 820, outerHeight: 640, innerWidth: 800, innerHeight: 580 } as unknown as Window;
    function client() {
        const calls: { forget: boolean; extra?: { screen?: unknown } }[] = [];
        return {
            calls,
            c: { connection: 'connected', remembered: false, remember: async (forget: boolean, extra?: { screen?: unknown }) => { calls.push({ forget, extra }); return true; } },
        };
    }

    it('"Remember this window", the permission not asked: the sentence, Continue asks in its click, the screen kept', async () => {
        twoScreens('prompt');
        const t = toastSpy();
        const { c, calls } = client();
        let asked = 0;
        const deps = rememberDeps(c, satWin, () => {}, { toast: t.toast, every: t.every, ask: async () => { asked++; const { askScreens } = await import('../window-screens.js'); return askScreens(); } });
        const done = deps.remember(false);
        await flush();
        expect(t.last().message).toBe(strings.win.screenPermission);
        expect(t.last().opts).toMatchObject({ action: { label: strings.win.continue }, more: { label: strings.buttons.cancel } });
        expect(calls).toHaveLength(0);
        t.last().opts.action!.run();
        expect(asked).toBe(1);
        expect(await done).toBe(true);
        expect(calls[0].extra?.screen).toEqual({ label: 'DELL U2720Q', left: 1920, top: 0, width: 2560, height: 1440 });
    });

    it('"Remember this window": Cancel remembers it as before (without its screen); on the primary screen no sentence', async () => {
        twoScreens('prompt');
        const t = toastSpy();
        const { c, calls } = client();
        const deps = rememberDeps(c, satWin, () => {}, { toast: t.toast, every: t.every, ask: async () => true });
        const done = deps.remember(false);
        await flush();
        t.last().opts.more!.run();
        expect(await done).toBe(true);
        expect(calls[0].extra?.screen).toBeUndefined();
        // The sentence gone without an answer (its time): as Cancel.
        const again = deps.remember(false);
        await flush();
        t.last().el.isConnected = false;
        t.tick();
        expect(await again).toBe(true);
        expect(t.toasts).toHaveLength(2);
    });

    it('"Remember this window", the permission denied: kept without its screen, said where it is allowed', async () => {
        twoScreens('denied');
        const t = toastSpy();
        const { c, calls } = client();
        const deps = rememberDeps(c, satWin, () => {}, { toast: t.toast, every: t.every, ask: async () => true });
        expect(await deps.remember(false)).toBe(strings.win.rememberedNoScreen);
        expect(t.toasts).toHaveLength(0);
        expect(calls[0].extra?.screen).toBeUndefined();
    });

    function opener(where: () => ReturnType<OpenAskDeps['where']>, allow: () => boolean) {
        const t = toastSpy();
        const log: string[] = [];
        let asked = 0;
        const deps: OpenAskDeps = {
            toast: t.toast, every: t.every,
            ask: async () => { asked++; return true; },
            where,
            open: () => { if (!allow()) { log.push('blocked'); return null; } log.push('open'); return 'w1'; },
            blocked: () => log.push('try-again'),
            opened: (said) => log.push(said ? 'opened+said' : 'opened'),
        };
        return { t, log, deps, asked: () => asked };
    }

    it('⧉, the remembered place on another screen, not asked: the sentence, the question, then the window', async () => {
        let where: ReturnType<OpenAskDeps['where']> = 'ask';
        const o = opener(() => where, () => true);
        o.deps.ask = async () => { where = 'other'; return true; };
        openWithScreenAsk(o.deps);
        expect(o.log).toEqual([]);
        expect(o.t.last().message).toBe(strings.win.screenPermission);
        o.t.last().opts.action!.run();
        await flush();
        expect(o.log).toEqual(['open', 'opened']);
    });

    it('⧉ after the question: the click\'s activation ran out, one click "Open window" opens it; Cancel opens it here', async () => {
        let budget = 0;
        const o = opener(() => 'ask', () => budget-- > 0);
        openWithScreenAsk(o.deps);
        o.t.last().opts.action!.run();
        await flush();
        expect(o.log).toEqual(['blocked']);
        expect(o.t.last()).toMatchObject({ message: strings.win.screenOpenClick, opts: { action: { label: strings.win.openWindowNow } } });
        budget = 1;
        o.t.last().opts.action!.run();
        expect(o.log).toEqual(['blocked', 'open', 'opened']);
        const c = opener(() => 'ask', () => true);
        openWithScreenAsk(c.deps);
        c.t.last().opts.more!.run();
        await flush();
        expect(c.asked()).toBe(0);
        expect(c.log).toEqual(['open', 'opened']);
    });

    it('⧉, the permission denied: on this screen, with where it is allowed; none remembered or granted: no word', () => {
        const d = opener(() => 'denied', () => true);
        openWithScreenAsk(d.deps);
        expect(d.log).toEqual(['open', 'opened+said']);
        expect(d.t.last().message).toBe(strings.win.screenDeniedOne);
        for (const w of [null, 'other', 'here', 'silent'] as const) {
            const n = opener(() => w, () => true);
            openWithScreenAsk(n.deps);
            expect(n.t.toasts).toHaveLength(0);
            expect(n.log).toEqual(['open', 'opened']);
        }
        const b = opener(() => null, () => false);
        openWithScreenAsk(b.deps);
        expect(b.log).toEqual(['blocked', 'try-again']);
    });

    it('back in the main window: set and cleared on the remembered one only, its place kept', () => {
        rememberWindow(T, { kind: 'table', bounds: box(100, 100) }, s);
        expect(setWindowInMain(T, 'table', null, true, s)).toBe(true);
        expect(setWindowInMain(T, 'table', null, true, s)).toBe(false);
        expect(setWindowInMain(T, 'map', null, true, s)).toBe(false);
        expect(rememberedWindow(T, 'table', null, s)).toMatchObject({ inMain: true, bounds: box(100, 100) });
        expect(missingWindows(readLayout(T, s), [])).toEqual([]);
        // Remembered again: out of the main window.
        rememberWindow(T, { kind: 'table', bounds: box(200, 100) }, s);
        expect(rememberedWindow(T, 'table', null, s)?.inMain).toBeUndefined();
        setWindowInMain(T, 'table', null, true, s);
        expect(setWindowInMain(T, 'table', null, false, s)).toBe(true);
        expect(missingWindows(readLayout(T, s), []).map(w => w.kind)).toEqual(['table']);
    });
});
