/**
 * The main window's wiring of the Research overview in a window of its own
 * (spec 079 §6, K3, 6g): it sends the overview window the research's state
 * after every change of what the overview shows (one post per tick) and at
 * once to a window that said hello; it builds nothing while no overview
 * window is open. It runs the research actions such a window asks for, and
 * tells the UI when the first overview window opens or the last one closes.
 */

import type { WindowEntry, WindowRegistry } from './window-registry.js';
import {
    readOverviewAction, setOverviewChangeListener, setOverviewWindowProbe, setSectionWindowsAccess, type OverviewAction,
} from './overview-window.js';
import type { OverviewSectionKey } from './window-role.js';

/** What the wiring needs of the app (the UI in the app, fakes in a test). */
export interface OverviewMainDeps {
    /** The research's state for the overview window now (`research-state`). */
    state(): unknown;
    /** Run a checked research action; its outcome goes back to an action sent with `reqId`. */
    run(action: OverviewAction): unknown;
    /** The first window of the whole overview opened, or the last one closed (6g; a section's window does not count). */
    openChanged(open: boolean): void;
    /**
     * The sections in windows of their own changed (spec 161 §3, §4): `closed` are those whose window went (they
     * come back into the overview). Absent: nothing to tell.
     */
    sectionsChanged?(open: readonly OverviewSectionKey[], closed: readonly OverviewSectionKey[]): void;
    /** Open a section's window from here (a click's handler; the opener says a block). Absent: sections open no window here. */
    openSection?(key: OverviewSectionKey): void;
}

type RegistryPart = Pick<WindowRegistry, 'list' | 'onChange' | 'onWindowHello' | 'postResearchState' | 'focusWindow' | 'closeWindow'>;

export interface OverviewMain {
    /** An overview window is open. */
    open(): boolean;
    /** What the overview shows may have changed: the state goes out with the next tick (only to an open window). */
    changed(): void;
    /**
     * A research action from a window: an overview action is checked and
     * run (its outcome returned); anything else (another action, arguments
     * it does not take) is not run (`handled: false`).
     */
    handle(action: string, args: unknown): { handled: boolean; result?: unknown };
    stop(): void;
}

/** The windows of the whole overview (6g): a section's window is not one. */
const overviewIds = (list: readonly WindowEntry[]): string[] => list.filter(e => e.kind === 'overview' && !e.section).map(e => e.id);
/** Every overview window, a section's too (each gets the research's state). */
const anyOverview = (list: readonly WindowEntry[]): boolean => list.some(e => e.kind === 'overview');
/** The sections in windows of their own, in the order the windows came. */
export function sectionWindowKeys(list: readonly WindowEntry[]): OverviewSectionKey[] {
    const keys: OverviewSectionKey[] = [];
    for (const e of list) if (e.kind === 'overview' && e.section && !keys.includes(e.section)) keys.push(e.section);
    return keys;
}

export function startOverviewMain(registry: RegistryPart, deps: OverviewMainDeps): OverviewMain {
    let wasOpen = false;
    let queued = false;
    let sectionsWere: OverviewSectionKey[] = [];
    /** A window of the whole overview is open (6g). */
    const fullOpen = () => overviewIds(registry.list()).length > 0;
    /** Any overview window is open, a section's too: the state goes out. */
    const open = () => anyOverview(registry.list());

    const post = () => {
        if (!open()) return;
        let state: unknown;
        try {
            state = deps.state();
        } catch (err) {
            console.error('research state for the overview window failed', err);
            return;
        }
        registry.postResearchState(state);
    };

    const changed = () => {
        if (queued || !open()) return;
        queued = true;
        queueMicrotask(() => {
            queued = false;
            post();
        });
    };

    const offChange = registry.onChange(() => {
        const sections = sectionWindowKeys(registry.list());
        const sectionsMoved = sections.length !== sectionsWere.length || sections.some(k => !sectionsWere.includes(k));
        const closed = sectionsWere.filter(k => !sections.includes(k));
        sectionsWere = sections;
        const now = fullOpen();
        if (now !== wasOpen) {
            wasOpen = now;
            try { deps.openChanged(now); } catch (err) { console.error('overview window change failed', err); }
        }
        if (sectionsMoved) {
            try { deps.sectionsChanged?.(sections, closed); } catch (err) { console.error('section window change failed', err); }
            // The overview's window draws a row for each: the state says them.
            changed();
        }
    });
    // A window that said hello (new, or reloaded) has nothing yet: the state goes now.
    const offHello = registry.onWindowHello((id, kind) => {
        if (kind !== 'overview') return;
        // One window per section (K1.4): a second one of the same section (two clicks in two windows) closes, the first comes forward.
        const list = registry.list();
        const me = list.find(e => e.id === id);
        const first = me?.section ? list.find(e => e.id !== id && e.kind === 'overview' && e.section === me.section && e.connected) : undefined;
        if (first) {
            registry.closeWindow(id);
            void registry.focusWindow(first.id);
            return;
        }
        post();
    });

    setOverviewWindowProbe({
        open: fullOpen,
        focus: () => {
            const id = overviewIds(registry.list())[0];
            if (id) void registry.focusWindow(id);
        },
    });
    const openSection = deps.openSection;
    if (openSection) {
        setSectionWindowsAccess({
            open: () => sectionWindowKeys(registry.list()),
            focus: (key) => {
                const id = registry.list().find(e => e.kind === 'overview' && e.section === key)?.id;
                if (id) void registry.focusWindow(id);
            },
            spawn: (key) => openSection(key),
        });
    }
    setOverviewChangeListener(changed);

    return {
        open,
        changed,
        handle(action, args) {
            const a = readOverviewAction(action, args);
            if (!a) return { handled: false };
            return { handled: true, result: deps.run(a) };
        },
        stop() {
            offChange();
            offHello();
            setOverviewWindowProbe(null);
            if (openSection) setSectionWindowsAccess(null);
            setOverviewChangeListener(null);
        },
    };
}
