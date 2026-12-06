/**
 * "Research on" (spec 064): a switch per research tree (the research panel,
 * the tree manager) that shows whether its bridge runs and switches it off
 * (`POST /live {"do": "stop"}`, feature `live.stop`) or on (the link
 * `live?tree=…&do=start`, feature `live.start`: no window, no terminal, so no
 * mark); and Settings' choice for the computer how long a bridge stays on
 * without work (`POST /live {"idleMinutes"}`, feature `live.idle`).
 *
 * Without a feature the switch only shows the state and says the command for
 * the terminal; nothing is sent. While the bridge is off its features are
 * those it last said: only when they are the research's word as it is now
 * (`liveFeaturesWord`: said with its version, nothing newer known) does a
 * missing `live.start` leave only the command; unknown or out of date (an
 * update since), the start link is offered (an older research knows `live`
 * as well) and its answer says the features. Phones and tablets have no switch (the
 * research runs on a computer). The state is the bridge's real one: it answers
 * (on) or not (off); how it ended is remembered per research for the text.
 *
 * The idle panel's slot while the research is off (`start`) has no switch:
 * a "Switch on" button (the same link) and under it the one command for the
 * terminal, in case the link does nothing.
 *
 * Every switch is drawn into a slot (`[data-research-live]`): the panels and
 * the manager place one, and each answer of a bridge redraws the slots whose
 * state changed (in place, so focus stays).
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings } from '../strings.js';
import { storedResearchBridge, announcedResearchScheme, isBridgelessWindow } from '../research-device.js';
import { researchBadgeActs, researchBadgeKind, type ResearchBadgeKind } from '../research-badge.js';
import { deviceConnection } from '../device/device-connection.js';
import { deviceComputerName } from './device-mode-ui.js';
import {
    LIVE_IDLE_FEATURE, LIVE_START_FEATURE, LIVE_STOP_FEATURE, inShowcase, parseLiveBridge, researchDeviceAgentLink, researchSchemeUrl, type LiveStatus,
} from '../research-link.js';
import {
    LIVE_IDLE_FOREVER, LIVE_IDLE_TWO_HOURS, liveEndKind, liveFeaturesWord, noteLiveEnded, noteLiveStatus, postLiveIdle, postLiveStop,
    storedLiveState, type LiveWriteRefusal,
} from '../research-live.js';
import { el, overviewViewing, researchDevice, researchHere } from './research-ui.js';
import { startPend, endPend, dropPend, pendOf, applyPend, pendStatusEl } from './switch-pend.js';
import { announceBusy, busySpinHtml } from './busy.js';
import { onBridgeStatus } from './research-sync-ui.js';
import { uiModule } from './module.js';
import { runResearchCameUp } from './research-came-up.js';
import {
    noteQueueStartStatus, queueStartOf, queueStartsOf, retryQueueStart, runStartProven, startQueueWork, QUEUE_SCOPE, QUEUE_START_MS, type QueueStartView,
} from './queue-start.js';
import { runLinesOn } from '../research-runs.js';
import { overviewChanged, overviewInWindow } from '../windows/overview-window.js';
import type { TreeId } from '../types.js';

/** How often a switch asks its bridge while it waits for it to go or come (ms), and for how long at most. */
const CONFIRM_EVERY_MS = 1500;
const STOP_CONFIRM_MS = 20_000;
const START_CONFIRM_MS = 30_000;
/** The Research overview's Turn on: its sentence within ~10 s (1126: after a restart nothing seemed to happen). */
export const OVERVIEW_START_MS = 10_000;
const ASK_TIMEOUT_MS = 3000;

/** A switch on its way (switching off or on) — until the bridge's answer says it went. */
interface Pending {
    kind: 'stopping' | 'starting';
    until: number;
    /** Its limit (ms): the timed-out sentence names it. */
    limitMs: number;
}

/** A word under a switch after a click (a failure, or the command where the switch cannot do it). */
interface SwitchNote {
    text: string;
    command?: string;
    /** The state it was said in (on or off): a change of the state takes it away. */
    on: boolean;
    /** A refusal or a limit passed (6.1): said as an alert when first drawn, with "Try again". */
    retry?: boolean;
    /** Switched on, and the research did not answer within the limit (the overview says "did not switch on"). */
    notStarted?: boolean;
    /** When it was said (the overview's alert once per sentence). */
    at?: number;
}

const pending = new Map<string, Pending>();
const notes = new Map<string, SwitchNote>();
/** The refusals already said (an alert once: a redraw does not say it again). */
const noteSaid = new WeakSet<SwitchNote>();

/** The key of a switch's write state (6.1, switch-pend). */
function pendKey(researchId: string): string {
    return `live:${key(researchId)}`;
}

/** A switch on its way: on (or off) at once, dashed and locked, its words after 120 ms, "Waiting for the research" after 5 s. */
function setPending(researchId: string, kind: Pending['kind'], ms: number, redraw: () => void, onLimit: () => void): void {
    pending.set(key(researchId), { kind, until: Date.now() + ms, limitMs: ms });
    const L = strings.researchLive;
    startPend(pendKey(researchId), { label: kind === 'stopping' ? L.stopping : L.starting, limitMs: ms, onLimit, redraw });
}

/** The switch at rest again (its answer came, or its time passed). */
function clearPending(researchId: string): void {
    pending.delete(key(researchId));
    dropPend(pendKey(researchId));
}
/** What the overview showed of the open tree's switch last (redrawn when it changes). */
let overviewSwitchKey = '';
/** Settings' choice being written (6.1: the chosen one dashed, the radios locked until the bridge answers). */
let idleWriting = false;
/** The choice on its way (shown chosen meanwhile). */
let idleSending: number | null = null;
let idleNote = '';
const IDLE_PEND = 'live:idle';

const COMMAND_START = 'strom live start';

/** What a mark "Research off" (spec 172) shows now; null: no mark. */
export interface ResearchBadgeState {
    kind: ResearchBadgeKind;
    researchId: string;
    /** The switch's words on its way (empty before 120 ms). */
    pendWords: string;
}

/** The researches whose mark showed (switched on later: the windows take in what the research knows, §2). */
const badgeShown = new Set<string>();
/** A number for each mark's sentence (aria-describedby). */
let badgeSeq = 0;
/** Marks whose "why" or "how" line is open (kept across a redraw). */
const BADGE_OPEN_ATTR = 'data-badge-open';
const COMMAND_STOP = 'strom live stop';
const idleCommand = (minutes: number): string => `strom config set live.idleMinutes ${minutes}`;

/** What a switch shows now (null: no switch — not known, refused by the browser, a phone). */
interface SwitchState {
    on: boolean;
    pending: Pending['kind'] | null;
    /** The words of a switch on its way (empty before 120 ms). */
    pendWords: string;
    canStop: boolean;
    canStart: boolean;
    ended: 'stopped' | 'idle' | null;
    note: SwitchNote | null;
}

function key(id: string): string {
    return id.toLowerCase();
}

function bridgeBase(researchId: string): string | null {
    return parseLiveBridge(storedResearchBridge(researchId)?.base)?.base ?? null;
}

function refusalText(r: LiveWriteRefusal): string {
    const L = strings.researchLive;
    if (r.code === 'busy') return L.busy;
    if (r.code === 'network') return L.noAnswer;
    return r.reason;
}

/** A command for the terminal with a small "Copy" beside it. */
export function commandLine(command: string, onCopy: (cmd: string) => void, label?: string): HTMLElement {
    const line = el('span', 'research-live-command');
    if (label) line.appendChild(el('span', 'research-live-command-label', label));
    line.appendChild(el('code', undefined, command));
    const copy = el('button', 'link-button research-live-copy', strings.researchLive.copy);
    copy.type = 'button';
    copy.onclick = (e) => {
        e.stopPropagation();
        onCopy(command);
    };
    line.appendChild(copy);
    return line;
}

export const researchLiveMethods = uiModule({
    /** Keep what a bridge says for its switch while it is off, and redraw the switches (once, at start). */
    initResearchLive(): void {
        // The marks "Research off" (spec 172): one listener for all of them, also those drawn from strings.
        document.addEventListener('click', (e) => {
            const t = e.target as Element | null;
            const btn = t?.closest?.<HTMLElement>('.research-live--badge > button.rs-mark');
            if (btn) {
                e.stopPropagation();
                this.researchLiveBadgeClick(btn);
                return;
            }
            const copy = t?.closest?.<HTMLElement>('.research-live--badge .research-live-copy');
            if (copy) {
                e.stopPropagation();
                this.copyResearchLiveCommand(copy.closest('.research-live-command')?.querySelector('code')?.textContent ?? COMMAND_START);
            }
        }, true);
        onBridgeStatus((researchId: string, status: LiveStatus) => {
            // A session or a run at work ends the start of the queue's work (its row takes the place).
            noteQueueStartStatus(researchId, status);
            // With its version and a newer research out: the remembered features are its word only while nothing newer is known.
            noteLiveStatus(researchId, status);
            const p = pending.get(key(researchId));
            if (p?.kind === 'starting') clearPending(researchId);
            this.refreshResearchLiveSwitches();
        });
    },

    // ==================== STARTING THE QUEUE'S WORK (waiting buttons §3.2) ====================

    /**
     * "Open terminal" of "Work on the queue" (`scope` absent) or "Start" of a direction's own run (`scope`: its
     * id, spec 126 U10): the link handed over quietly (Now says the state, queue-start.ts), its proof the link's
     * handoff or the run of the scope at work (an older research: a session or a run), at most 30 s.
     */
    beginRunWork(url: string, scope?: string): void {
        const rid = this.activeResearchId();
        if (!rid) return;
        // A device of the home network: started through the gateway, its state kept by device-agent.ts (spec 094 K3.15).
        if (researchDeviceAgentLink(url)) {
            void this.startAgentFromDevice(url, { tree: rid });
            return;
        }
        const at = this.queueWorkMenuState()?.state as { working?: readonly unknown[]; features?: readonly string[] | null } | undefined;
        // An older research where someone works already: no session can prove this start, the link's own state says it
        // (a toast). With runs side by side (`run.lines`) the start always shows in Now.
        if (!runLinesOn(at?.features) && (at?.working?.length ?? 0) > 0) {
            void this.launchResearchLink(url, 'agent', document.createElement('span'), { timeoutMs: QUEUE_START_MS });
            return;
        }
        const sc = scope ?? QUEUE_SCOPE;
        // Now says the state where the overview is seen (here or in its own window); without it a toast does.
        const shown = overviewInWindow() || (document.getElementById('research-overview')?.getClientRects().length ?? 0) > 0;
        startQueueWork(rid, {
            launch: ({ limitMs, onLateProof }) => this.launchResearchLink(url, 'agent', document.createElement('span'), {
                timeoutMs: limitMs, quiet: shown, onLateProof, proof: (st) => runStartProven(st, sc),
            }),
            changed: () => {
                this.renderLivePanel();
                overviewChanged();
            },
        }, Date.now(), sc);
    },

    /** The start of the open tree's queue work as Now draws it (null: none). */
    queueStartNow(): QueueStartView | null {
        return queueStartOf(this.activeResearchId());
    },

    /** Every start of the open tree's work, the general run's (scope 'queue') and the directions' runs (their ids). */
    runStartsNow(): Array<{ scope: string; view: QueueStartView }> {
        return queueStartsOf(this.activeResearchId());
    },

    /** Try again after "Did the queue work not start?" (`scope`: a direction's run). */
    retryQueueWork(scope?: string): void {
        const rid = this.activeResearchId();
        if (rid) retryQueueStart(rid, scope ?? QUEUE_SCOPE);
    },

    /** The bridge's `end` event (followed): how it ended, kept for the switch's text. */
    noteResearchLiveEnd(researchId: string, reason: string, by?: 'app'): void {
        const kind = liveEndKind(reason);
        if (!kind) return;
        noteLiveEnded(researchId, kind, by);
        if (pending.get(key(researchId))?.kind === 'stopping') clearPending(researchId);
        this.refreshResearchLiveSwitches();
    },

    /** A tree's switch state (null: no switch here). */
    researchLiveState(treeId: string): SwitchState | null {
        if (!researchHere() || DataManager.isViewMode()) return null;
        const link = TreeManager.getTreeMetadata(treeId as TreeId)?.research;
        if (!link?.id || link.copy || !bridgeBase(link.id)) return null;
        const rid = link.id;
        const answer = this.researchAnswerOf(rid);
        const p = pending.get(key(rid)) ?? null;
        if (p && p.until < Date.now()) clearPending(rid);
        const live = pending.get(key(rid)) ?? null;
        if (!answer || answer.result === 'denied') {
            // Not known yet: a switch on its way still shows (its answer comes).
            if (!live) return null;
        }
        const on = answer?.result === 'up';
        const said = notes.get(key(rid));
        if (said && said.on !== on) notes.delete(key(rid));
        const stored = storedLiveState(rid);
        const features = on ? (answer?.status?.features ?? []) : (stored?.features ?? []);
        const canStop = features.includes(LIVE_STOP_FEATURE);
        // Off: the start link unless the research said, as it is now, that it has none (an update since may have brought it).
        const startSaid = features.includes(LIVE_START_FEATURE) || (!on && liveFeaturesWord(rid) !== 'said');
        const canStart = startSaid && this.researchLinkAvailable('live');
        return {
            on,
            pending: live?.kind ?? null,
            pendWords: live ? (pendOf(pendKey(rid))?.phase === 'lock' ? '' : pendOf(pendKey(rid))?.label ?? '') : '',
            canStop,
            canStart,
            ended: on ? null : stored?.ended?.kind ?? null,
            note: notes.get(key(rid)) ?? null,
        };
    },

    /**
     * A slot for a tree's switch (filled now and on each answer). `idle`: the
     * idle panel's (first in it while the research runs), `start`: the same
     * after the panel's state line while it is off; in both, off is a button and
     * the command instead of the switch (also when it goes off in place).
     */
    researchLiveSlot(treeId: string, where: 'panel' | 'manager' | 'idle' | 'start'): HTMLElement {
        const slot = el('div', where === 'manager' ? 'research-live research-live--manager'
            : `research-live research-live--panel${where === 'start' ? ' research-live--start' : ''}`);
        slot.dataset.researchLive = treeId;
        if (where === 'idle' || where === 'start') slot.dataset.variant = 'start';
        this.fillResearchLiveSlot(slot);
        return slot;
    },

    /** The slot's HTML for the manager's rows (filled after the list is drawn). */
    researchLiveSlotHtml(treeId: string): string {
        return `<div class="research-live research-live--manager" data-research-live="${treeId}" hidden></div>`;
    },

    /** Draw a slot's switch (only when what it shows changed). */
    fillResearchLiveSlot(slot: HTMLElement): void {
        if (slot.dataset.variant === 'badge') {
            this.fillResearchLiveBadge(slot);
            return;
        }
        const treeId = slot.dataset.researchLive ?? '';
        const state = this.researchLiveState(treeId);
        const stateKey = state ? JSON.stringify(state) : '';
        if (slot.dataset.liveKey === stateKey && slot.dataset.liveDrawn === '1') return;
        slot.dataset.liveKey = stateKey;
        slot.dataset.liveDrawn = '1';
        const hadFocus = slot.contains(document.activeElement);
        slot.replaceChildren();
        slot.hidden = !state;
        slot.classList.toggle('is-on', !!state?.on);
        if (!state) return;
        const L = strings.researchLive;
        const rid = TreeManager.getTreeMetadata(treeId as TreeId)?.research?.id ?? '';
        if (slot.dataset.variant === 'start' && (!state.on || state.pending === 'starting')) {
            this.fillResearchLiveStart(slot, treeId, rid, state);
            if (hadFocus) slot.querySelector<HTMLElement>('.research-live-start, .research-live-copy')?.focus({ preventScroll: true });
            return;
        }
        const checked = state.pending ? state.pending === 'starting' : state.on;
        const canAct = !state.pending && (state.on ? state.canStop : state.canStart);
        const row = slot.appendChild(el('div', 'research-live-row'));
        const sw = el('button', 'view-link-switch research-live-switch');
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(checked));
        if (!canAct) sw.setAttribute('aria-disabled', 'true');
        if (state.pending) applyPend(sw, pendKey(rid));
        sw.appendChild(el('span', 'view-link-switch__label', L.switchLabel));
        const track = sw.appendChild(el('span', 'view-link-switch__track'));
        track.setAttribute('aria-hidden', 'true');
        sw.onclick = (e) => {
            e.stopPropagation();
            void this.toggleResearchLive(treeId);
        };
        row.appendChild(sw);
        // Its words after 120 ms (said once in the shared busy region), "Waiting for the research" after 5 s.
        const words = state.pending ? pendStatusEl(pendKey(rid)) : null;
        if (words) row.appendChild(words).classList.add('research-live-busy');
        // Off: how it ended, and how it comes back where the switch cannot do it.
        const note = el('p', 'research-live-note');
        if (!state.on && !state.pending) {
            if (state.ended === 'idle') note.appendChild(el('span', undefined, L.offIdle));
            else if (state.ended === 'stopped') note.appendChild(el('span', undefined, L.offStopped));
        }
        if (state.note) {
            if (note.childNodes.length) note.appendChild(document.createTextNode(' '));
            note.appendChild(el('span', 'research-live-said', state.note.text));
            this.researchLiveRetry(note, treeId, rid);
            if (state.note.command) note.append(' ', commandLine(state.note.command, c => this.copyResearchLiveCommand(c)));
        } else if (!state.on && !state.pending && !state.canStart) {
            if (note.childNodes.length) note.appendChild(document.createTextNode(' '));
            note.append(el('span', undefined, L.startHow), ' ', commandLine(COMMAND_START, c => this.copyResearchLiveCommand(c)));
        }
        if (note.childNodes.length) slot.appendChild(note);
        if (hadFocus) slot.querySelector<HTMLElement>('.research-live-switch')?.focus({ preventScroll: true });
    },

    /**
     * The idle panel while the research is off: "Switch on" (the quiet link) where the research
     * can take it, and under it one command for the terminal (the failure's own word when it said one).
     */
    fillResearchLiveStart(slot: HTMLElement, treeId: string, rid: string, state: SwitchState): void {
        const L = strings.researchLive;
        if (state.canStart || state.pending) {
            const row = slot.appendChild(el('div', 'research-live-row'));
            const btn = el('button', 'live-panel-action research-live-start', state.pending ? (state.pendWords || L.starting) : L.startButton);
            btn.type = 'button';
            if (state.pending) {
                // Locked, keeping its focus (aria-disabled); the spinner after 120 ms, "Waiting for the research" after 5 s.
                btn.setAttribute('aria-disabled', 'true');
                btn.setAttribute('aria-busy', 'true');
                if (state.pendWords) btn.insertAdjacentHTML('afterbegin', busySpinHtml(14));
            }
            btn.onclick = (e) => {
                e.stopPropagation();
                void this.toggleResearchLive(treeId);
            };
            row.appendChild(btn);
        }
        const note = slot.appendChild(el('p', 'research-live-note'));
        if (!state.pending) {
            if (state.ended === 'idle') note.append(el('span', undefined, L.offIdle), ' ');
            else if (state.ended === 'stopped') note.append(el('span', undefined, L.offStopped), ' ');
        }
        const said = state.note && !state.note.on ? state.note : null;
        const text = said?.text ?? (state.canStart || state.pending ? L.startIfNothing : L.startHow);
        note.append(el('span', said ? 'research-live-said' : undefined, text));
        if (said) this.researchLiveRetry(note, treeId, rid);
        note.append(' ', commandLine(said?.command ?? COMMAND_START, c => this.copyResearchLiveCommand(c)));
    },

    /** A refusal's or a passed limit's sentence (6.1): an alert when first drawn, with "Try again" after it. */
    researchLiveRetry(note: HTMLElement, treeId: string, rid: string): void {
        const said = notes.get(key(rid));
        if (!said?.retry) return;
        if (!noteSaid.has(said)) {
            noteSaid.add(said);
            note.setAttribute('role', 'alert');
        }
        note.classList.add('is-err');
        const retry = el('button', 'link busy-msg__retry research-live-retry', strings.busy.retry);
        retry.type = 'button';
        retry.onclick = (e) => {
            e.stopPropagation();
            void this.toggleResearchLive(treeId);
        };
        note.append(' ', retry);
    },

    /** The command that switches a research on, as a line with its "Copy" (where no switch can show). */
    researchLiveStartHow(): HTMLElement {
        const p = el('p', 'research-live-note');
        p.append(el('span', undefined, strings.researchLive.startHow), ' ', commandLine(COMMAND_START, c => this.copyResearchLiveCommand(c)));
        return p;
    },

    // ==================== THE MARK "RESEARCH OFF" (spec 172) ====================

    /**
     * A tree's mark "Research off" now (§1): only a research tree, not a copy, an archive, view mode or another
     * window of the app, and only once its bridge's answer is known (no blink at start); off by hand or after a
     * time without work alike. On a device, a phone or another computer: the mark without the action (§3).
     */
    researchLiveBadgeState(treeId: string): ResearchBadgeState | null {
        const link = treeId ? TreeManager.getTreeMetadata(treeId as TreeId)?.research : undefined;
        const rid = link?.id ?? '';
        const device = researchDevice();
        const conn = device ? (deviceConnection()?.state ?? 'connecting') : null;
        const here = researchHere();
        const live = here && rid ? this.researchLiveState(treeId) : null;
        const answer = rid ? this.researchAnswerOf(rid) : null;
        const kind = researchBadgeKind({
            hasResearch: !!rid,
            copy: !!link?.copy,
            archive: !!link && !!rid && this.researchModeOf(rid, link) === 'archive',
            viewMode: DataManager.isViewMode() || DataManager.isBrowse() || inShowcase(),
            bridgeless: isBridgelessWindow(),
            here,
            device,
            deviceConn: conn === null ? null : conn === 'connected' ? 'connected' : conn === 'connecting' ? 'connecting' : 'down',
            bridgeStored: !!rid && !!bridgeBase(rid),
            answer: answer?.result ?? null,
            pending: live?.pending ?? null,
            notStarted: !!live?.note?.notStarted,
            canStart: live?.canStart ?? false,
        });
        if (!kind) return null;
        return { kind, researchId: rid, pendWords: kind === 'starting' ? (live?.pendWords || strings.researchLive.starting) : '' };
    },

    /**
     * The mark "Research off" of a window or a section (spec 172 §1): one slot, filled now and on each answer of
     * the bridge. `why`: what the place misses while the research does not run (its description, the title).
     * `inline`: beside a heading's text; `end`: at the end of a row; `foot`: first in a dialog's buttons.
     */
    researchLiveBadgeSlot(treeId: string, why: string, opts: { inline?: boolean; end?: boolean; foot?: boolean } = {}): HTMLElement {
        const slot = el('span', `research-live research-live--badge${opts.inline ? ' is-inline' : ''}${opts.end ? ' is-end' : ''}${opts.foot ? ' is-foot' : ''}`);
        slot.dataset.researchLive = treeId;
        slot.dataset.variant = 'badge';
        slot.dataset.why = why;
        slot.dataset.badgeId = `rlb-${++badgeSeq}`;
        this.fillResearchLiveSlot(slot);
        return slot;
    },

    /** The same slot as HTML, for places drawn from strings (its clicks are taken by the page, §1). */
    researchLiveBadgeSlotHtml(treeId: string, why: string, opts: { inline?: boolean; end?: boolean; foot?: boolean } = {}): string {
        return this.researchLiveBadgeSlot(treeId, why, opts).outerHTML;
    },

    /** Draw a mark (only when what it shows changed: its focus stays). */
    fillResearchLiveBadge(slot: HTMLElement): void {
        const treeId = slot.dataset.researchLive ?? '';
        const state = this.researchLiveBadgeState(treeId);
        const stateKey = state ? `${state.kind} ${state.pendWords} ${state.kind === 'deviceDown' || state.kind === 'deviceOff' ? deviceComputerName() : ''}` : '';
        if (slot.dataset.liveKey === stateKey && slot.dataset.liveDrawn === '1') return;
        const wasShown = slot.dataset.liveDrawn === '1' && !!slot.dataset.liveKey;
        // The place around it may follow (a greyed chip, a line): told after the mark is drawn.
        if (slot.dataset.liveDrawn === '1') queueMicrotask(() => slot.dispatchEvent(new CustomEvent('researchbadgechange', { bubbles: true })));
        slot.dataset.liveKey = stateKey;
        slot.dataset.liveDrawn = '1';
        const hadFocus = slot.contains(document.activeElement);
        if (!state) {
            // Switched on (or gone) with the window open: its place stays until the window closes, nothing jumps.
            if (wasShown) {
                slot.classList.add('is-reserved');
                slot.hidden = false;
                slot.querySelectorAll('button').forEach(b => { b.tabIndex = -1; b.setAttribute('aria-hidden', 'true'); });
                if (hadFocus) {
                    const heading = slot.closest('.modal, section, [role="dialog"]')?.querySelector<HTMLElement>('h2, h3');
                    if (heading) {
                        if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
                        heading.focus({ preventScroll: true });
                    }
                }
            } else {
                slot.replaceChildren();
                slot.hidden = true;
            }
            return;
        }
        badgeShown.add(state.researchId.toLowerCase());
        slot.classList.remove('is-reserved');
        slot.hidden = false;
        slot.replaceChildren();
        const L = strings.researchLive;
        const why = slot.dataset.why ?? '';
        const id = slot.dataset.badgeId || `rlb-${++badgeSeq}`;
        slot.dataset.badgeId = id;
        const open = slot.hasAttribute(BADGE_OPEN_ATTR);
        const sr = el('span', 'sr-only', why);
        sr.id = id;
        if (state.kind === 'starting') {
            const pend = el('span', 'rs-mark rs-mark--badge rs-mark--pend');
            pend.setAttribute('role', 'status');
            pend.setAttribute('aria-busy', 'true');
            pend.innerHTML = busySpinHtml(12);
            pend.appendChild(el('span', 'rs-mark__t', state.pendWords));
            slot.append(pend, sr);
            return;
        }
        const btn = el('button', 'rs-mark rs-mark--off rs-mark--badge');
        btn.type = 'button';
        btn.dataset.badgeKind = state.kind;
        btn.setAttribute('aria-describedby', id);
        const pc = deviceComputerName();
        let reason = '';
        if (researchBadgeActs(state.kind)) {
            const text = state.kind === 'failed' ? L.badgeFailed : L.badgeOff;
            const act = state.kind === 'failed' ? L.badgeRetry : state.kind === 'old' ? L.badgeHow : L.badgeOn;
            if (state.kind === 'failed') btn.classList.add('rs-mark--failed');
            btn.title = why;
            btn.append(el('span', 'rs-mark__t', text), el('span', 'rs-mark__sep', '·'), el('span', 'rs-mark__act', act));
            btn.querySelector('.rs-mark__sep')?.setAttribute('aria-hidden', 'true');
            if (state.kind === 'old') btn.setAttribute('aria-expanded', String(open));
        } else {
            const text = state.kind === 'elsewhere' ? L.badgeElsewhere
                : state.kind === 'deviceOff' ? L.badgeDeviceOff(pc)
                : state.kind === 'deviceDown' ? strings.device.downShort(pc)
                : state.kind === 'denied' ? L.badgeDenied
                : L.badgeUnpaired;
            reason = state.kind === 'denied' ? strings.otherResearch.blockedSwitcher : L.badgeElsewhereWhy;
            btn.classList.add('rs-mark--why');
            btn.title = `${why} ${reason}`.trim();
            btn.setAttribute('aria-expanded', String(open));
            btn.appendChild(el('span', 'rs-mark__t', text));
        }
        slot.append(btn, sr);
        if (reason) {
            const line = slot.appendChild(el('span', 'research-live-badge-why', reason));
            line.hidden = !open;
        }
        if (state.kind === 'old' && open) {
            const how = this.researchLiveStartHow();
            how.classList.add('research-live-badge-cmd');
            slot.appendChild(how);
        }
        if (state.kind === 'failed') {
            const note = slot.appendChild(el('p', 'research-live-note research-live-badge-cmd'));
            note.append(el('span', undefined, L.startIfNothing), ' ', commandLine(COMMAND_START, c => this.copyResearchLiveCommand(c)));
        }
        if (hadFocus) btn.focus({ preventScroll: true });
    },

    /** A click on a mark (taken by the page: marks drawn from strings have no handlers of their own). */
    researchLiveBadgeClick(btn: HTMLElement): void {
        const slot = btn.closest<HTMLElement>('.research-live--badge');
        if (!slot || slot.classList.contains('is-reserved')) return;
        const kind = btn.dataset.badgeKind as ResearchBadgeKind | undefined;
        const treeId = slot.dataset.researchLive ?? '';
        if (kind === 'off' || kind === 'failed') {
            void this.startResearchLive(treeId);
            return;
        }
        // "How to switch on" and the marks without an action: their line opens and closes in place.
        if (slot.hasAttribute(BADGE_OPEN_ATTR)) slot.removeAttribute(BADGE_OPEN_ATTR);
        else slot.setAttribute(BADGE_OPEN_ATTR, '');
        delete slot.dataset.liveKey;
        this.fillResearchLiveBadge(slot);
        slot.querySelector<HTMLElement>('button.rs-mark')?.focus({ preventScroll: true });
    },

    /**
     * The research came up after its mark showed (§2): every open window that waits for it takes in what it
     * knows, without being opened again; one polite word says it. Windows that follow the bridge themselves
     * (houses, history, fixes, settings of the research, surnames, reading a document) need nothing here.
     */
    researchCameUp(researchId: string): void {
        runResearchCameUp(this, researchId);
        announceBusy(strings.researchLive.badgeAnnounce);
    },

    /** The researches whose mark showed and that answer now: their windows take in what the research knows. */
    researchLiveBadgeCameUp(): void {
        for (const rid of [...badgeShown]) {
            if (this.researchAnswerOf(rid)?.result !== 'up') continue;
            badgeShown.delete(rid);
            this.researchCameUp(rid);
        }
    },

    /** Redraw the switches where they show, and Settings' choice when it is open. */
    refreshResearchLiveSwitches(): void {
        document.querySelectorAll<HTMLElement>('[data-research-live]').forEach(slot => this.fillResearchLiveSlot(slot));
        this.researchLiveBadgeCameUp();
        if (document.getElementById('settings-modal')?.classList.contains('active')) this.renderResearchLiveSettings(false);
        this.overviewLiveSwitchChanged();
    },

    /**
     * The Research overview's Turn on follows the switch (1126): "Switching on…" at once, the research taken in as soon
     * as it answers, the sentence when it did not — docked (drawn again) or in its own window (a new snapshot).
     */
    overviewLiveSwitchChanged(): void {
        const docked = !!overviewViewing() && this.isResearchOverviewOpen();
        const inWindow = overviewInWindow();
        if (!docked && !inWindow) {
            overviewSwitchKey = '';
            return;
        }
        const treeId = DataManager.getCurrentTreeId() ?? '';
        const state = treeId ? this.researchLiveState(treeId) : null;
        const now = `${treeId} ${state ? JSON.stringify(state) : ''}`;
        if (now === overviewSwitchKey) return;
        overviewSwitchKey = now;
        if (docked) this.syncOverviewViewing();
        if (inWindow) overviewChanged();
    },

    /** A click on a tree's switch: off through the bridge, on by the link; else the command, nothing sent. */
    async toggleResearchLive(treeId: string): Promise<void> {
        const state = this.researchLiveState(treeId);
        const rid = TreeManager.getTreeMetadata(treeId as TreeId)?.research?.id;
        if (!state || !rid || state.pending) return;
        const L = strings.researchLive;
        notes.delete(key(rid));
        if (state.on) {
            const base = bridgeBase(rid);
            if (!state.canStop || !base) {
                notes.set(key(rid), { text: L.stopHow, command: COMMAND_STOP, on: true });
                this.refreshResearchLiveSwitches();
                return;
            }
            setPending(rid, 'stopping', STOP_CONFIRM_MS, () => this.refreshResearchLiveSwitches(), () => this.researchLiveTimedOut(rid, 'stopping'));
            this.refreshResearchLiveSwitches();
            const res = await postLiveStop(base);
            if (!res.ok) {
                clearPending(rid);
                notes.set(key(rid), { text: res.code === 'busy' ? L.busy : L.stopFailed(refusalText(res)), on: true, retry: true });
                this.refreshResearchLiveSwitches();
                return;
            }
            noteLiveEnded(rid, 'stopped', 'app');
            void this.confirmResearchLive(rid, 'stopping');
            return;
        }
        await this.startResearchLive(treeId);
    },

    /**
     * Switch a tree's research on (never off: the overview's Turn on, a button drawn before the research came up,
     * stopped it on a second click — 1126) by the quiet link; `limitMs`: how long its answer is waited for.
     */
    async startResearchLive(treeId: string, opts: { limitMs?: number } = {}): Promise<void> {
        const state = this.researchLiveState(treeId);
        const rid = TreeManager.getTreeMetadata(treeId as TreeId)?.research?.id;
        if (!state || !rid || state.pending) return;
        if (state.on) {
            // On already: only what shows it drawn again.
            this.refreshResearchLiveSwitches();
            return;
        }
        notes.delete(key(rid));
        if (!state.canStart) {
            notes.set(key(rid), { text: strings.researchLive.startHow, command: COMMAND_START, on: false });
            this.refreshResearchLiveSwitches();
            return;
        }
        const scheme = storedLiveState(rid)?.scheme ?? announcedResearchScheme();
        const url = researchSchemeUrl('live', { tree: rid, liveDo: 'start' }, scheme);
        if (!url) return;
        setPending(rid, 'starting', opts.limitMs ?? START_CONFIRM_MS, () => this.refreshResearchLiveSwitches(), () => this.researchLiveTimedOut(rid, 'starting'));
        this.refreshResearchLiveSwitches();
        this.handOverResearchLink(url);
        void this.confirmResearchLive(rid, 'starting');
    },

    /** Ask the bridge until it went (off) or came (on), at most the pending's time; then say so. */
    async confirmResearchLive(researchId: string, kind: Pending['kind']): Promise<void> {
        for (;;) {
            const p = pending.get(key(researchId));
            if (!p || p.kind !== kind) break;
            await new Promise(resolve => setTimeout(resolve, CONFIRM_EVERY_MS));
            const status = await this.askResearchBridge(researchId, ASK_TIMEOUT_MS);
            const up = !!status;
            if ((kind === 'stopping' && !up) || (kind === 'starting' && up)) {
                clearPending(researchId);
                break;
            }
            if (Date.now() > p.until) {
                this.researchLiveTimedOut(researchId, kind, false);
                break;
            }
        }
        // Every round's answer: the marks and the switches.
        this.refreshResearchMarks();
        this.refreshResearchLiveSwitches();
    },

    /**
     * Its time passed without the research's answer (switched on: 30 s): the switch back
     * as it was, the sentence at it with "Try again" and the command for the terminal.
     */
    researchLiveTimedOut(researchId: string, kind: Pending['kind'], redraw = true): void {
        const p = pending.get(key(researchId));
        if (p?.kind !== kind) return;
        clearPending(researchId);
        notes.set(key(researchId), kind === 'starting'
            ? { text: strings.busy.liveSilent(Math.round(p.limitMs / 1000)), command: COMMAND_START, on: false, retry: true, notStarted: true, at: Date.now() }
            : { text: strings.researchLive.stopFailed(''), command: COMMAND_STOP, on: true, retry: true });
        if (redraw) this.refreshResearchLiveSwitches();
    },

    copyResearchLiveCommand(command: string): void {
        const done = (): void => { this.showToast(strings.researchLive.copied, 3000); };
        try {
            void navigator.clipboard?.writeText(command).then(done, () => { /* the code stays selectable */ });
        } catch { /* the code stays selectable */ }
    },

    // ==================== SETTINGS: THE COMPUTER'S CHOICE ====================

    /**
     * The research trees on this computer (the open one first): which of their
     * bridges takes the choice now, and what the choice is as last said.
     */
    researchLiveIdleSource(): { base: string; rid: string; minutes: number; choices: number[] } | null {
        const active = TreeManager.getActiveTreeId();
        const trees = TreeManager.getTrees().filter(t => !!t.research?.id && !t.research.copy)
            .sort((a, b) => (a.id === active ? -1 : b.id === active ? 1 : 0));
        for (const t of trees) {
            const rid = t.research!.id;
            const answer = this.researchAnswerOf(rid);
            const status = answer?.result === 'up' ? answer.status : null;
            const base = bridgeBase(rid);
            if (status?.live && base && (status.features ?? []).includes(LIVE_IDLE_FEATURE)) {
                return { base, rid, minutes: status.live.idleMinutes, choices: status.live.idleChoices };
            }
        }
        return null;
    },

    /** Whether some research on this computer answers now (to tell an older research from none running). */
    researchLiveAnyUp(): boolean {
        return TreeManager.getTrees().some(t => !!t.research?.id && !t.research.copy && this.researchAnswerOf(t.research.id)?.result === 'up');
    },

    /** Settings › Research on this computer (a computer with a research tree only). `force`: draw even when nothing changed. */
    renderResearchLiveSettings(force = true): void {
        const group = document.getElementById('settings-group-research-live');
        const body = group?.querySelector<HTMLElement>('.settings-group-body');
        if (!group || !body) return;
        const show = researchHere() && !DataManager.isViewMode() && TreeManager.getTrees().some(t => !!t.research?.id && !t.research.copy);
        group.hidden = !show;
        if (!show) {
            body.replaceChildren();
            delete body.dataset.liveKey;
            return;
        }
        const source = this.researchLiveIdleSource();
        const anyUp = this.researchLiveAnyUp();
        const stateKey = JSON.stringify([source?.rid ?? '', source?.minutes ?? -1, source?.choices ?? [], anyUp, idleWriting, idleSending, pendOf(IDLE_PEND)?.phase ?? '', idleNote]);
        if (!force && body.dataset.liveKey === stateKey) return;
        body.dataset.liveKey = stateKey;
        if (force) this.kickOtherResearch();
        const L = strings.researchLive;
        const hadFocus = body.contains(document.activeElement);
        body.replaceChildren();
        const row = body.appendChild(el('div', 'settings-row settings-row-stacked research-live-idle'));
        const text = row.appendChild(el('span', 'settings-text'));
        const name = text.appendChild(el('span', 'settings-name', L.idleName));
        name.id = 'research-live-idle-name';
        if (source) {
            const seg = row.appendChild(el('div', 'settings-options settings-segment sel-seg research-live-idle-options'));
            seg.setAttribute('role', 'radiogroup');
            seg.setAttribute('aria-labelledby', name.id);
            const options: { minutes: number; label: string }[] = [
                { minutes: LIVE_IDLE_FOREVER, label: L.idleForever },
                { minutes: LIVE_IDLE_TWO_HOURS, label: L.idleTwoHours },
            ];
            // A value set in the terminal shows as it is (it is not sent back).
            if (!options.some(o => o.minutes === source.minutes)) options.push({ minutes: source.minutes, label: L.idleCustom(source.minutes) });
            for (const o of options) {
                const label = seg.appendChild(el('label', 'settings-radio sel-opt'));
                label.dataset.selForm = 'seg';
                const input = label.appendChild(el('input'));
                input.type = 'radio';
                input.name = 'research-live-idle';
                input.value = String(o.minutes);
                const chosen = o.minutes === (idleSending ?? source.minutes);
                input.checked = chosen;
                // On its way: locked (keeping the focus), a click changes nothing.
                if (idleWriting) input.setAttribute('aria-disabled', 'true');
                if (idleWriting && chosen) applyPend(label, IDLE_PEND);
                input.onchange = () => {
                    if (idleWriting) {
                        delete body.dataset.liveKey;
                        this.renderResearchLiveSettings(false);
                        return;
                    }
                    if (input.checked) void this.writeResearchLiveIdle(o.minutes);
                };
                label.appendChild(el('span', undefined, o.label));
            }
            const words = idleWriting ? pendStatusEl(IDLE_PEND) : null;
            if (words) row.appendChild(words);
            if (idleNote) {
                const said = body.appendChild(el('p', 'settings-desc research-live-idle-said', idleNote));
                said.setAttribute('role', 'status');
            }
            if (hadFocus) body.querySelector<HTMLInputElement>('input[name="research-live-idle"]:checked')?.focus({ preventScroll: true });
            return;
        }
        // No research that takes the choice runs now: the commands for the terminal, nothing sent.
        const how = row.appendChild(el('div', 'settings-desc research-live-idle-commands'));
        how.appendChild(el('p', undefined, anyUp ? L.idleOlder : L.idleNoBridge));
        for (const [minutes, label] of [[LIVE_IDLE_FOREVER, L.idleCommandForever], [LIVE_IDLE_TWO_HOURS, L.idleCommandTwoHours]] as const) {
            how.appendChild(el('p', undefined)).appendChild(commandLine(idleCommand(minutes), c => this.copyResearchLiveCommand(c), label));
        }
    },

    /** Write the computer's choice through the bridge that takes it (only 0 or 120). */
    async writeResearchLiveIdle(minutes: number): Promise<void> {
        const source = this.researchLiveIdleSource();
        if (!source || idleWriting) return;
        idleWriting = true;
        idleSending = minutes;
        idleNote = '';
        startPend(IDLE_PEND, { redraw: () => this.renderResearchLiveSettings(false) });
        this.renderResearchLiveSettings(false);
        const res = await postLiveIdle(source.base, minutes);
        await endPend(IDLE_PEND);
        idleWriting = false;
        if (res.ok) {
            // The choice as the bridge says it now (its next status says it as well).
            await this.askResearchBridge(source.rid, ASK_TIMEOUT_MS);
            idleSending = null;
        } else {
            idleSending = null;
            idleNote = res.code === 'busy' ? strings.researchLive.busy : strings.researchLive.idleFailed(refusalText(res));
        }
        this.renderResearchLiveSettings(true);
    },
});
