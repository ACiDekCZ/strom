/**
 * The remembered windows opened again (spec 162 §1, §3; Milan's word of
 * 2 Dec 2026): after the main window's start (and after a switch to another
 * tree) the tree's remembered windows that do not run come back.
 *
 * - D1: the first is opened at once. A browser that allows this site's pop-ups
 *   opens it, and then the rest. One that does not gives null: the bar
 *   "Remembered windows: Table, Map" with "Restore windows (2)" offers them; a
 *   click opens what it can (one per click without pop-ups allowed), then the
 *   bar says "Restore next window (1 left)" with the quiet "one per click".
 * - The bar goes on ×, when a window is opened another way, and 60 s after it
 *   showed; it is offered once per run and tree. Closing a remembered window
 *   does not forget it; closed while the main window runs on, it is back in
 *   the main window (`inMain`, not offered until a window of it opens again);
 *   closed with the main window (its close, a reload), it is offered at the
 *   next start again.
 * - A window remembered on another screen (§3): with the Window Management
 *   permission there; not asked yet, the click turns the bar into the
 *   sentence before the browser's question (Continue / Cancel: on this
 *   screen); denied or the screen not connected, on this screen, said once
 *   (denied: with where the permission is allowed).
 * - The Research overview opened (here or in a window) opens the tree's
 *   remembered sections too, one per click; the rest the bar offers.
 *
 * The overview's kinds come back only where the overview can open (a tree
 * with a research). Nothing here writes the layout: only "Remember this
 * window" and "Forget …" do (window-layout.ts).
 */

import { strings } from '../strings.js';
import type { ToastOptions } from '../ui/toast.js';
import type { OverviewSectionKey, SatelliteKind } from './window-role.js';
import type { ScreenGeometry } from './window-registry.js';
import { layoutListLabel, missingWindows, readLayout, type LayoutWindow, type RunningWindow, type WindowLayout } from './window-layout.js';
import { askScreens, placeRemembered, type ScreensNow, type WindowPlace } from './window-screens.js';

/** The bar stays this long (D4). */
export const RESTORE_OFFER_MS = 60_000;
/** Before the missing windows are counted: windows of a reloaded main window say hello again (HELLO_RETRY_MS × 2). */
export const RESTORE_WAIT_MS = 2000;
/** "The second screen is not connected …" stays this long. */
export const SCREEN_NOTE_MS = 10_000;

/** What the restore needs of the main window (a test passes its own). */
export interface RestoreHost {
    treeId(): string | null;
    /** The windows running now. */
    running(): RunningWindow[];
    /** The overview can open (a tree with a research). */
    canOverview(): boolean;
    geometry(): ScreenGeometry | null;
    screens(): ScreensNow;
    /** Open a remembered window at its place: its id, or null (blocked). */
    open(w: LayoutWindow, place: WindowPlace): string | null;
    /** A window's name in a list ("Table", "Now"). */
    label(kind: SatelliteKind, section?: OverviewSectionKey): string;
    /** A toast now (UI.putToast); its element. */
    toast(message: string, ms: number, opts: ToastOptions): HTMLElement;
    /** The browser's question for the screens (askScreens). */
    ask?(): Promise<boolean>;
    /** The layout of a tree (readLayout). */
    layout?(treeId: string): WindowLayout | null;
    /** Wait (setTimeout). */
    later?(cb: () => void, ms: number): unknown;
}

/** One run of restoring (the start's offer, ⧉'s "Restore windows", the overview's sections). */
interface Run {
    treeId: string;
    /** Still to open, in the layout's order. */
    queue: LayoutWindow[];
    /** On this screen because the second is not connected / the permission is denied. */
    missing: number;
    denied: number;
    /** Of them, on this screen because the permission is refused (said with where it is allowed). */
    refused: number;
    /** "Permission denied" to be said in the next bar (once per run). */
    deniedNote: boolean;
    /** It was said in the bar (no word at the end then). */
    deniedSaid: boolean;
    /** The permission's question was answered (or skipped) in this run. */
    asked: boolean;
}

export class WindowRestore {
    private readonly host: RestoreHost;
    /** Trees whose restore was offered in this run of the app. */
    private readonly offered = new Set<string>();
    private bar: HTMLElement | null = null;
    private run: Run | null = null;
    private waiting = 0;

    constructor(host: RestoreHost) {
        this.host = host;
    }

    /** The tree's remembered windows that do not run (and can open here). */
    missing(treeId: string | null = this.host.treeId()): LayoutWindow[] {
        if (!treeId) return [];
        const layout = this.layoutOf(treeId);
        const canOv = this.host.canOverview();
        return missingWindows(layout, this.host.running()).filter(w => w.kind !== 'overview' || canOv);
    }

    /** After the start or a switch of the tree: wait for the windows' hello, then offer (once per tree). */
    start(): void {
        const id = ++this.waiting;
        this.hide();
        const later = this.host.later ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
        later(() => {
            if (id !== this.waiting) return;
            this.offer();
        }, RESTORE_WAIT_MS);
    }

    /** The start's offer now (start() after its wait; a test calls it directly). */
    offer(): void {
        const treeId = this.host.treeId();
        if (!treeId || this.offered.has(treeId)) return;
        const queue = this.missing(treeId);
        if (!queue.length) return;
        this.offered.add(treeId);
        this.run = newRun(treeId, queue);
        // D1: one window tried without a click; allowed pop-ups open the rest too.
        const first = queue[0];
        const at = this.placeOf(first);
        if (at.where === 'ask') {
            this.showBar('lead');
            return;
        }
        if (!this.openOne(first, at.place, at.where)) {
            this.showBar('lead');
            return;
        }
        this.continueRun(false);
    }

    /** ⧉'s "Restore windows (N)" (§2): every missing window, in the click. */
    restoreFromClick(): void {
        const treeId = this.host.treeId();
        if (!treeId) return;
        const queue = this.missing(treeId);
        if (!queue.length) return;
        this.offered.add(treeId);
        this.hide();
        this.run = newRun(treeId, queue);
        this.continueRun(true);
    }

    /**
     * The overview opened (here or in its window): the tree's remembered sections that do not run open too,
     * as many as the click allows; the rest the bar offers.
     */
    openSections(): void {
        const treeId = this.host.treeId();
        if (!treeId || !this.host.canOverview()) return;
        const queue = this.missing(treeId).filter(w => w.kind === 'overview' && !!w.section);
        if (!queue.length) return;
        this.hide();
        this.run = newRun(treeId, queue);
        this.continueRun(true);
    }

    /** A window opened another way (⧉, Ctrl/⌘+click, a satellite's): the bar goes. */
    otherOpened(): void {
        if (this.bar && !this.asking()) this.hide();
    }

    /** The bar away (and its run). */
    hide(): void {
        if (this.bar) {
            this.bar.remove();
            this.bar = null;
        }
        this.run = null;
    }

    /** The bar on the screen (tests). */
    get barElement(): HTMLElement | null {
        return this.bar?.isConnected ? this.bar : null;
    }

    // ---- inside ----

    private layoutOf(treeId: string): WindowLayout | null {
        return this.host.layout ? this.host.layout(treeId) : readLayout(treeId);
    }

    private asking(): boolean {
        return this.bar?.dataset.ask !== undefined;
    }

    private placeOf(w: LayoutWindow): { place: WindowPlace; where: ReturnType<typeof placeRemembered>['where'] } {
        const g = this.host.geometry();
        if (!g) return { place: { left: w.bounds.left, top: w.bounds.top, width: w.inner?.width ?? w.bounds.width, height: w.inner?.height ?? w.bounds.height }, where: 'here' };
        return placeRemembered(w, g, this.host.screens());
    }

    /** Open one; counts where it went. False: blocked (it stays in the queue). */
    private openOne(w: LayoutWindow, place: WindowPlace, where: ReturnType<typeof placeRemembered>['where'] | 'cancel'): boolean {
        const run = this.run;
        if (!run) return false;
        if (!this.host.open(w, place)) return false;
        run.queue = run.queue.filter(q => q !== w);
        if (where === 'missing') run.missing++;
        // Not asked (Cancel) or refused: on this screen without the permission.
        if (where === 'denied' || where === 'ask' || where === 'cancel') {
            run.denied++;
            if (where === 'denied') {
                run.refused++;
                if (!run.deniedSaid) run.deniedNote = true;
            }
        }
        return true;
    }

    /** Open the queue in order; at the first that cannot open the bar offers the rest. */
    private continueRun(clicked: boolean): void {
        const run = this.run;
        if (!run) return;
        while (run.queue.length) {
            if (run.treeId !== this.host.treeId()) { this.hide(); return; }
            const w = run.queue[0];
            const at = this.placeOf(w);
            if (at.where === 'ask' && !run.asked) {
                if (!clicked) { this.showBar('next'); return; }
                this.showAsk(w);
                return;
            }
            if (!this.openOne(w, at.place, at.where)) {
                this.showBar(clicked ? 'next' : 'lead');
                return;
            }
        }
        this.finish();
    }

    /** Everything opened: the bar goes; a word on the windows that came to this screen. */
    private finish(): void {
        const run = this.run;
        this.hide();
        if (!run) return;
        if (run.missing > 0) {
            this.host.toast(strings.win.screenMissing(run.missing), SCREEN_NOTE_MS, { closable: true, kind: 'win-screen' });
        } else if (run.denied > 0 && !run.deniedSaid) {
            const how = run.refused > 0 ? ` ${strings.win.screenAllowHow}` : '';
            this.host.toast(strings.win.screenNotAllowed(run.denied) + how, SCREEN_NOTE_MS, { closable: true, kind: 'win-screen' });
        }
    }

    /** The bar: "Remembered windows: …" with "Restore windows (N)", or "Restore next window (N left)" with a note. */
    private showBar(mode: 'lead' | 'next'): void {
        const run = this.run;
        if (!run || !run.queue.length) return;
        // "Permission denied" once, in place of "one per click".
        const note = mode === 'next' && run.deniedNote ? strings.win.screenDenied : undefined;
        if (note) {
            run.deniedNote = false;
            run.deniedSaid = true;
        }
        const W = strings.win;
        const n = run.queue.length;
        const keep = this.run;
        const list = layoutListLabel(run.queue, (k, s) => this.host.label(k, s), W.restoreMore);
        const opts: ToastOptions = {
            kind: 'win-restore',
            closable: true,
            closeLabel: W.restoreHide,
            escCloses: true,
            action: {
                label: mode === 'lead' ? W.restoreWindows(n) : W.restoreNext(n),
                run: () => {
                    // The toast's click: the run goes on in it (its activation opens a window).
                    this.bar = null;
                    this.run = keep;
                    this.continueRun(true);
                },
            },
            ...(mode === 'next' ? { note: note ?? W.restoreOnePerClick } : {}),
        };
        this.putBar(W.restoreLead(list), opts);
    }

    /** The sentence before the browser's question (§3, `prompt`): Continue asks, Cancel opens it on this screen. */
    private showAsk(w: LayoutWindow): void {
        const run = this.run;
        if (!run) return;
        const keep = run;
        const el = this.putBar(strings.win.screenPermission, {
            kind: 'win-restore',
            action: {
                label: strings.win.continue,
                run: () => {
                    this.bar = null;
                    this.run = keep;
                    void (this.host.ask ?? askScreens)().then(() => {
                        keep.asked = true;
                        if (this.run !== keep) return;
                        // The click's activation may have run out meanwhile: then the bar offers it again.
                        const at = this.placeOf(w);
                        if (!this.openOne(w, at.place, at.where === 'ask' ? 'cancel' : at.where)) { this.showBar('next'); return; }
                        this.continueRun(true);
                    });
                },
            },
            more: {
                label: strings.buttons.cancel,
                run: () => {
                    this.bar = null;
                    this.run = keep;
                    keep.asked = true;
                    const at = this.placeOf(w);
                    if (!this.openOne(w, at.place, at.where === 'ask' ? 'cancel' : at.where)) { this.showBar('next'); return; }
                    this.continueRun(true);
                },
            },
        });
        el.dataset.ask = '';
    }

    private putBar(message: string, opts: ToastOptions): HTMLElement {
        if (this.bar) this.bar.remove();
        const el = this.host.toast(message, RESTORE_OFFER_MS, opts);
        this.bar = el;
        return el;
    }
}

function newRun(treeId: string, queue: LayoutWindow[]): Run {
    return { treeId, queue: [...queue], missing: 0, denied: 0, refused: 0, deniedNote: false, deniedSaid: false, asked: false };
}
