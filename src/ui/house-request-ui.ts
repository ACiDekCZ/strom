/**
 * Researching a house (spec 030 §2, K2.1a; spec 145 T31 §3): the house's main action by its research state and the
 * setting "House history" (`/status.houses.on`), and the dialog of the request.
 *
 * - "Research the house…" (not researched, postponed, not known to the research) and "Research again…" (done) open
 *   the dialog. The setting on: its button asks the bridge (`POST /houses/request`, the AI badge), the task on top of
 *   the queue or in its order ("On top of the queue", `house.request.top`). The setting off: the bridge answers
 *   `403 house.link` with the terminal's link (AI + terminal mark): the research's terminal says the estimate and,
 *   on a yes, the agent works.
 * - "Research now" (queued, the setting on) moves the house's task on top of the queue at once (the AI badge).
 * - A house the research does not know (§3.4): the tree's changes are sent first, or a sentence why it is not known;
 *   a town the research has no place of: "Research with the town" (`town: "add"`, `house.request.town`).
 * - With `house.request.scope` (spec 210 §9) a request is for the sources not gone through (again) or for all of them
 *   with the residents (first); "Change scope…" unfolds the choice (`house-scope-view.ts`). The sentence, the estimate
 *   and the button follow it; nothing has to be chosen but where everything was gone through already.
 * Only houses of the tree (a person of the tree lived there), only with `house.request` in `/status.features`.
 */

import { timelineHeld, treeHouseContext, treeHouses } from '../tree-held.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { DataManager } from '../data.js';
import { findHouse, houseLabel, houseOfFact, type TreeHouse } from '../houses.js';
import { placeKey } from '../places.js';
import { houseGroupIds } from '../houses-view.js';
import {
    HOUSE_READ_TIMEOUT_MS, HOUSE_WRITE_TIMEOUT_MS, fetchHouse, houseCache, houseFeature, houseQueuePos, houseStatus, requestHouse,
    type HouseRequestOptions, type HouseRequestResult, type HouseScopeInfo,
} from '../house-bridge.js';
import { fetchHouseSources } from '../house-sources-bridge.js';
import {
    houseScopeArea, houseScopeAsked, houseScopeCountText, houseScopeDefault, houseScopeEstimate, houseScopeHtml, houseScopeOffered, houseScopeReady,
    houseScopeWhy, type HouseScopeChoice, type HouseScopeWhich,
} from './house-scope-view.js';
import {
    HOUSE_REQUEST_WITH_MAX, researchBridgeMark, researchDeviceLinkAllows, researchDeviceState, researchLinkMark,
    type LiveHouseEstimate, type ResearchActionMark, type ResearchBridgeMark,
} from '../research-link.js';
import { announcedResearchScheme } from '../research-device.js';
import { researchSyncUnsent } from '../research-sync.js';
import type { HouseId } from '../types.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { houseUsd, houseWorkDuration } from './houses-auto-view.js';
import { houseStateHtml, type HouseStateOf } from './house-state-ui.js';
import { runBusy } from './busy.js';
import { houseDiskFullText, houseRefusalReason } from './house-write-said.js';
import { uiModule } from './module.js';
import { guardEdit } from './browse-mode-ui.js';

export const HOUSE_REQUEST_DIALOG_ID = 'house-request-modal';

/** The research's default estimate (§4.5) while `/status.houses.estimate` is absent: minutes per house and per town. */
export const HOUSE_DEFAULT_MINUTES = { house: 30, town: 20 } as const;

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * What a house offers (spec 145 T31 §3.1): research it (dialog), research it now – its queued task on top (no
 * dialog), research it again (dialog, new sources only).
 */
export type HouseAction = 'research' | 'next' | 'again';

/** What decides a house's action besides its state. */
export interface HouseActionGate {
    /** `/status.houses.on`: the setting "House history". */
    on: boolean;
    /** `house.request` in `/status.features`. */
    request: boolean;
    /** The research's terminal may be opened from here (not on a device of the home network). */
    terminal: boolean;
}

/**
 * A house's action by its research state (spec 145 T31 §3.1's table): no row (the research does not know the house),
 * none, postponed → research (the setting off: only where the terminal can open); queued → research now (on only:
 * off, the bridge would answer with the terminal); done → research again; being researched, waiting (its "Answer"
 * is the badge's), taken over → none.
 */
export function houseActionOf(row: HouseStateOf | null | undefined, gate: HouseActionGate): HouseAction | null {
    if (!gate.request || row?.work === 'takeover') return null;
    switch (row?.state ?? 'none') {
        case 'none':
        case 'held': return gate.on || gate.terminal ? 'research' : null;
        // Researched already, only its look or location queued: again, as any house done.
        case 'queued': return row?.historyDone ? (gate.on || gate.terminal ? 'again' : null) : gate.on ? 'next' : null;
        case 'done': return gate.on || gate.terminal ? 'again' : null;
        default: return null;
    }
}

/** The bridge's action of a house's action (`RESEARCH_BRIDGE_MARKS`). */
const houseBridgeAction = (action: HouseAction): 'house-next' | 'house-request' => (action === 'next' ? 'house-next' : 'house-request');

/**
 * An action's mark (spec 145 T31 §3.6): through the bridge (the setting on, and "Research now") the agent works
 * without a terminal – the AI badge; through the terminal (the setting off) AI + terminal.
 */
export function houseActionMark(action: HouseAction, on: boolean): ResearchActionMark | ResearchBridgeMark {
    return action === 'next' || on ? researchBridgeMark(houseBridgeAction(action)) : researchLinkMark('house', { houseDo: 'search' });
}

/** An action's label with its mark (houseActionMark); `size` of the terminal's mark: 12 a link in text, 14 a menu item. */
export function houseActionLabel(label: string, action: HouseAction, on: boolean, size: 12 | 14 = 12): string {
    return action === 'next' || on ? researchBridgeActionLabel(label, houseBridgeAction(action))
        : researchActionLabel(label, researchLinkMark('house', { houseDo: 'search' }), { size });
}

/** A house offered to go with the request ("s ním i"): another house of the family in the same town. */
export interface HouseNeighbour {
    id: HouseId;
    /** The key the research knows it by (its row's), else the tree's. */
    key: string;
    text: string;
    overThreshold: boolean;
}

/**
 * The other houses of the family in the house's town that may go with it: not the house (nor a number joined
 * into it), not one the research is already at (queued, being researched, waiting). Houses with history first.
 */
export function houseNeighbours(house: TreeHouse, all: readonly TreeHouse[],
    rowOf: (h: TreeHouse) => (HouseStateOf & { key?: string }) | null): HouseNeighbour[] {
    const own = new Set(houseGroupIds(house));
    const out: HouseNeighbour[] = [];
    for (const h of all) {
        if (h.townKey !== house.townKey || own.has(h.id) || houseGroupIds(h).some(id => own.has(id))) continue;
        const row = rowOf(h);
        if (row && (row.state === 'queued' || row.state === 'running' || row.state === 'waiting')) continue;
        out.push({ id: h.id, key: row?.key ?? h.id, text: h.text, overThreshold: h.overThreshold });
    }
    return out.sort((a, b) => Number(b.overThreshold) - Number(a.overThreshold));
}

/** The houses chosen at first: those with history, at most two (with the house at most three, K6.3). */
export function houseNeighboursChosen(list: readonly HouseNeighbour[]): HouseId[] {
    return list.filter(n => n.overThreshold).slice(0, HOUSE_REQUEST_WITH_MAX).map(n => n.id);
}

/**
 * The estimate of a request: per house (the house and those going with it) and the town's frame when the town
 * has none yet; the price only once the research measured it (`measured`), else the time alone.
 */
export function houseRequestEstimate(est: LiveHouseEstimate | undefined, houses: number, townFramed: boolean): { minutes: number; usd: number | null } {
    const perHouse = est?.perHouse.minutes ?? HOUSE_DEFAULT_MINUTES.house;
    const perTown = est?.perTown.minutes ?? HOUSE_DEFAULT_MINUTES.town;
    const minutes = perHouse * houses + (townFramed ? 0 : perTown);
    const hu = est?.perHouse.usd;
    const tu = est?.perTown.usd;
    const usd = est?.measured && hu !== undefined && (townFramed || tu !== undefined)
        ? hu * houses + (townFramed ? 0 : tu ?? 0) : null;
    return { minutes, usd };
}

/** The dialog's cost sentence. */
export function houseRequestCostText(e: { minutes: number; usd: number | null }): string {
    return strings.houses.req.cost(houseWorkDuration(e.minutes), e.usd === null ? null : houseUsd(e.usd));
}

/**
 * The sentence of a refused request: the bridge's words when it gave them for a person, a failed write in the app's.
 * A house or town outside the research is always said in the app's own words (spec 145 T31 §3.4), never the bridge's
 * sentence; `town`: the house's town.
 */
export function houseRequestRefusal(r: Exclude<HouseRequestResult, { ok: true } | { code: 'link' }>, heldText: () => string, town = ''): string {
    const W = strings.live.waitingWrite;
    const R = strings.houses.req;
    if (r.code === 'scope') return houseScopeRefusal(r, null);
    const disk = houseDiskFullText(r);
    if (disk) return disk;
    switch (r.code) {
        case 'unknown-house': return R.unknownToast;
        case 'town': return R.townToast(town);
        case 'town-same': return R.townSame(town);
        case 'held': return heldText();
        case 'locked': return W.locked;
        case 'busy': return W.busy;
        case 'network': case 'timeout': return W.failed;
        default: return houseRefusalReason(r) || W.writeFailed;
    }
}

/** A refused scope in the app's words; the sources gone by their texts while the dialog knows them. */
function houseScopeRefusal(r: Extract<HouseRequestResult, { code: 'scope' }>, info: HouseScopeInfo | null): string {
    const S = strings.houses.req.scope;
    if (r.scope === 'empty') return S.whyNone;
    if (r.scope === 'nothing') return S.areaNone;
    if (r.scope !== 'gone') return S[r.scope];
    const one = r.sources.length === 1 ? info?.sources.find(s => s.id === r.sources[0]) : undefined;
    return one ? S.gone(one.text) : S.goneMany(r.sources.length || 1);
}

/**
 * The dialog's phase (spec 145 T31 §3.2, §3.4): `ask` the request; `unsent` the research does not know the house and
 * the tree has changes it lacks (sent first, then the request); `missing` it does not know the house and nothing waits
 * to be sent (a sentence why, Close); `town` the house's town is not a place of the research (added with it).
 */
export type HouseRequestPhase = 'ask' | 'unsent' | 'missing' | 'town';

interface RequestState {
    house: TreeHouse;
    key: string;
    again: boolean;
    neighbours: HouseNeighbour[];
    chosen: Set<HouseId>;
    busy: boolean;
    note: string | null;
    opener: HTMLElement | null;
    phase: HouseRequestPhase;
    /** "On top of the queue" (`house.request.top`, the setting on): ticked at first. */
    top: boolean;
    /** Which sources and what is searched for (spec 210 §9). */
    scope: HouseScopeChoice;
    /** The house's sources as the research said them last; null: not known (the default goes all the same). */
    info: HouseScopeInfo | null;
    /** The last reading of them failed. */
    infoFailed: boolean;
    /** Something was chosen by a person: a new reading keeps it. */
    touched: boolean;
    /** A refused scope (said at once by a reader). */
    alert: string;
}

/** "Send to the research and research" waits for the send at most this long (then the house is looked for anyway). */
const HOUSE_SEND_MAX_MS = 90_000;

/** A neighbour's line in the dialog: below the threshold with its tag (spec 145 T31 §3.2). */
export function houseNeighbourText(n: Pick<HouseNeighbour, 'text' | 'overThreshold'>): string {
    return n.overThreshold ? n.text : `${n.text} · ${strings.houses.req.belowTag}`;
}

let req: RequestState | null = null;

/** The dialog drawn anew: the same control has the focus again and the same part is in sight. */
function keepDialogPlace(modal: HTMLElement): () => void {
    const el = document.activeElement;
    const top = modal.querySelector('.hpf-body')?.scrollTop ?? 0;
    let at = '';
    if (el instanceof HTMLElement && modal.contains(el)) {
        const attr = el.id ? null : [...el.attributes].find(a => a.name.startsWith('data-hrq'));
        at = el.id ? `#${CSS.escape(el.id)}` : attr ? `${el.tagName.toLowerCase()}[${attr.name}="${CSS.escape(attr.value)}"]${el.classList[0] ? `.${CSS.escape(el.classList[0])}` : ''}` : '';
    }
    return () => {
        const body = modal.querySelector('.hpf-body');
        if (body) body.scrollTop = top;
        if (at) modal.querySelector<HTMLElement>(at)?.focus({ preventScroll: true });
    };
}

/** The family houses of a town as Places lists them (§5): its houses with history and those the research knows. */
export function townFamilyHouses(all: readonly TreeHouse[], townKey: string, known: (h: TreeHouse) => boolean): TreeHouse[] {
    return all.filter(h => h.townKey === townKey && (h.overThreshold || known(h)));
}

/** A house's line under its number in Places: its name, its years, its surnames. */
export function placeHouseMeta(h: Pick<TreeHouse, 'name' | 'period' | 'surnames'>): string {
    const years = h.period ? (h.period.from === h.period.to ? String(h.period.from) : `${h.period.from}–${h.period.to}`) : '';
    return [h.name ?? '', years, h.surnames.join(' → ')].filter(Boolean).join(' · ');
}

/** The tree's houses by town for one drawing (a list of many rows asks per row); dropped after it. */
let byTownNow: Map<string, TreeHouse[]> | null = null;
function housesByTownNow(): Map<string, TreeHouse[]> {
    if (byTownNow) return byTownNow;
    const map = new Map<string, TreeHouse[]>();
    for (const h of treeHouses()) {
        const list = map.get(h.townKey);
        if (list) list.push(h); else map.set(h.townKey, [h]);
    }
    byTownNow = map;
    queueMicrotask(() => { byTownNow = null; });
    return map;
}

/** Towns whose family houses are open in Places (town keys). */
const openTowns = new Set<string>();
/** The tree's houses by town while Places is drawn (prepared with its data). */
let townHouses: Map<string, TreeHouse[]> | null = null;

export const houseRequestMethods = uiModule({
    /** What decides the actions of the houses now (null: no research with `house`). */
    houseActionGate(): HouseActionGate | null {
        const b = this.houseResearchBridge();
        if (!b) return null;
        const status = this.researchStatusOf(b.researchId);
        return {
            on: !!houseStatus(status)?.on,
            request: houseFeature(b.features, 'house.request'),
            terminal: researchDeviceLinkAllows('house', { houseDo: 'search' }),
        };
    },

    /**
     * A house's action now, its label with its mark and its quiet second line in a menu (null: none); `size` 12 a
     * link in text, 14 a menu item. The second line (spec 145 T31 §3.1): what it does, "now 3rd in the queue" only
     * from the queue's place of the row (`house.queuePos`).
     */
    houseActionNow(house: TreeHouse, size: 12 | 14 = 12): { action: HouseAction; html: string; label: string; note?: string } | null {
        const gate = this.houseActionGate();
        const row = this.houseResearchRow(house);
        const action = gate ? houseActionOf(this.houseShownRow(house), gate) : null;
        if (!gate || !action) return null;
        const r = strings.houses.req;
        const label = action === 'next' ? r.next : action === 'again' ? r.again : r.research;
        const pos = action === 'next' ? houseQueuePos(row, this.houseResearchBridge()?.features) : null;
        const note = action === 'research' ? r.note.research : action === 'again' ? this.houseAgainNote(house) : pos ? r.note.next(pos) : undefined;
        return { action, label, html: houseActionLabel(label, action, gate.on, size), ...(note ? { note } : {}) };
    },

    /** What "Research again…" goes through, from what the research said of the house already (nothing is asked here). */
    houseAgainNote(house: TreeHouse): string {
        const b = this.houseResearchBridge();
        const first = b && this.houseScopeOn() ? houseCache(b.base).get(this.houseRequestKey(house))?.scope?.default : undefined;
        const N = strings.houses.req.note;
        return first === 'unpassed' || first === 'none' ? N.againScope(first === 'none') : N.again;
    },

    /** The request can be for some of the sources only; with the setting off only when the terminal's link carries it. */
    houseScopeOn(): boolean {
        const b = this.houseResearchBridge();
        return !!b && houseFeature(b.features, 'house.request.scope')
            && (!!houseStatus(this.researchStatusOf(b.researchId))?.on || houseFeature(b.features, 'house.request.scope.link'));
    },

    /** The action of a house as a link ('' none): `data-house-act` and the tree's house id. */
    houseActionHtml(house: TreeHouse): string {
        const now = this.houseActionNow(house);
        if (!now) {
            // A device whose gateway cannot start the agent's terminal (spec 157 K2.2): a request that goes through it
            // is said to be the computer's, no button that ends in an error.
            const gate = researchDeviceState() ? this.houseActionGate() : null;
            const there = gate && !gate.terminal ? houseActionOf(this.houseShownRow(house), { ...gate, terminal: true }) : null;
            return there ? `<span class="house-req-elsewhere">${esc(strings.device.onlyComputer)}</span>` : '';
        }
        return `<button type="button" class="house-req" data-house-act="${now.action}" data-house="${esc(house.id)}">${now.html}</button>`;
    },

    /**
     * What a house's action does: research it now over the bridge, or the dialog (research, research again). `opener`:
     * the focus back from the dialog; `busyEl`: the button that shows the bridge's wait (a menu's item is gone: a toast).
     */
    runHouseAction(house: TreeHouse, action: HouseAction, opener?: HTMLElement | null, busyEl?: HTMLElement): void {
        if (action === 'next') void this.houseMoveTop(house, busyEl);
        else this.openHouseRequest(house, action === 'again', opener);
    },

    /** The tree's house of an id (or of a number joined into it), now. */
    treeHouseOf(id: string): TreeHouse | null {
        const all = treeHouses();
        return all.find(h => h.id === id) ?? all.find(h => houseGroupIds(h).includes(id as HouseId)) ?? null;
    },

    /** A click on a house's action: true when handled. */
    houseActionClick(target: HTMLElement): boolean {
        const btn = target.closest<HTMLElement>('.house-req[data-house-act]');
        if (!btn) return false;
        const house = this.treeHouseOf(btn.dataset.house ?? '');
        if (!house) return true;
        const act = btn.dataset.houseAct;
        this.runHouseAction(house, act === 'next' || act === 'again' ? act : 'research', btn, btn);
        return true;
    },

    /** The key the research knows a house by: its row's, else the tree's id. */
    houseRequestKey(house: TreeHouse): string {
        return this.houseResearchRow(house)?.key ?? house.id;
    },

    /** The open tree has changes the research lacks (the sync state "Changes are not in the research yet"). */
    houseTreeUnsent(): boolean {
        return researchSyncUnsent(this.currentResearchSyncState().core);
    },

    /**
     * "Research now" (the setting on): the house's queued task on top of the queue over the bridge, a toast; with the
     * setting off after all, the terminal.
     */
    async houseMoveTop(house: TreeHouse, el?: HTMLElement): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b) return;
        const send = () => requestHouse(b.base, this.houseRequestKey(house), [], b.features,
            { tree: b.researchId, scheme: announcedResearchScheme() }, { top: true });
        const r = el ? await runBusy(el, send, { label: strings.busy.sending, kind: 'write', timeoutMs: HOUSE_WRITE_TIMEOUT_MS + 5000 }) : await send();
        if (!r) return;
        this.houseRequestDone(house, r, 'next');
    },

    /**
     * What a request's answer does outside the dialog: a toast (`how`: researched next, on top of the queue, in its
     * order), the terminal, or the refusal's sentence.
     */
    houseRequestDone(house: TreeHouse, r: HouseRequestResult, how: 'next' | 'top' | 'queue' = 'top'): void {
        const R = strings.houses.req;
        if (r.ok) {
            const n = houseLabel(house.text);
            this.showToast(r.kept ? strings.houses.page.unpassedRunning : how === 'next' ? R.toastNext(n) : how === 'queue' ? R.toastQueue(n) : R.toastTop(n), 6000);
            void this.loadHouseStates();
            return;
        }
        if (r.code === 'link') {
            if (r.link) void this.launchResearchLink(r.link, 'terminal');
            return;
        }
        this.showToast(houseRequestRefusal(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : ''), house.ref.town), 6000);
    },

    /**
     * The dialog of a request (§2, spec 145 T31 §3.2): what is searched, the estimate, the houses going with it, how it
     * starts. A house the research does not know (§3.4): why, and what can be done. A house without a row of its list is
     * not one yet (drobnosti 20 Dec 2026: the list leaves out the houses of the tree's facts alone): the research is
     * asked (`GET /houses/<key>`), its 404 alone says it does not know it.
     */
    openHouseRequest(house: TreeHouse, again = false, opener?: HTMLElement | null): void {
        // View mode (spec 153): not offered, also not from a key or a link.
        if (!guardEdit('research')) return;
        if (!this.houseActionGate()?.request) return;
        const active = opener ?? document.activeElement;
        const from = active instanceof HTMLElement ? active : null;
        if (again || !this.houseStatesRead() || this.houseResearchRow(house)) {
            this.showHouseRequest(house, again, from, false);
            return;
        }
        // Not answered (the bridge gone a moment): the dialog to ask, the request's own answer says the rest.
        void this.houseCheckKnown(house).then(known => this.showHouseRequest(house, again, from, known === false));
    },

    /** The request's dialog drawn: `unknown` the research said it does not know the house. */
    showHouseRequest(house: TreeHouse, again: boolean, opener: HTMLElement | null, unknown: boolean): void {
        const all = treeHouses();
        const neighbours = again ? [] : houseNeighbours(house, all, h => this.houseResearchRow(h));
        const active = opener;
        const b = this.houseResearchBridge();
        const key = this.houseRequestKey(house);
        const reads = !unknown && !!b && this.houseScopeOn();
        const info = reads ? houseCache(b.base).get(key)?.scope ?? null : null;
        const st: RequestState = req = {
            scope: houseScopeDefault(null, again), info: null, infoFailed: false, touched: false, alert: '',
            house, key, again, neighbours, chosen: new Set(houseNeighboursChosen(neighbours)),
            busy: false, note: null, opener: active instanceof HTMLElement ? active : null,
            phase: unknown ? (this.houseTreeUnsent() ? 'unsent' : 'missing') : 'ask', top: true,
        };
        this.houseRequestTakeScope(st, info);
        document.getElementById(HOUSE_REQUEST_DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = HOUSE_REQUEST_DIALOG_ID;
        overlay.innerHTML = '<div class="modal hpf-modal house-req-modal" role="dialog" data-dialog-kind="info" aria-modal="true"'
            + ' aria-labelledby="hrq-title" aria-describedby="hrq-area" data-skeleton="done"></div>';
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) this.closeHouseRequest(); });
        overlay.addEventListener('click', e => this.houseRequestClick(e));
        overlay.addEventListener('change', e => this.houseRequestChange(e));
        document.body.appendChild(overlay);
        this.pushDialog(HOUSE_REQUEST_DIALOG_ID);
        this.renderHouseRequest();
        // Nothing starts without a click: Cancel has the focus.
        overlay.querySelector<HTMLElement>('[data-hrq="cancel"].secondary')?.focus({ preventScroll: true });
        // What was read before is drawn at once; the sources as they stand now come after it.
        if (reads) void this.houseRequestReadScope(st);
    },

    /** The house's sources read again; the dialog is drawn anew unless it is on its way (or gone). */
    async houseRequestReadScope(st: RequestState): Promise<void> {
        const b = this.houseResearchBridge();
        const r = b ? await fetchHouse(b.base, st.key) : null;
        if (req !== st) return;
        st.infoFailed = !r?.ok;
        if (r?.ok) this.houseRequestTakeScope(st, r.house.scope ?? null);
        if (!st.busy) this.renderHouseRequest();
    },

    /** The sources as the research says them: the default anew, or what a person chose with what is gone left out. */
    houseRequestTakeScope(st: RequestState, info: HouseScopeInfo | null): void {
        // Open only because nothing was left: not what a person opened, so it closes again when something is.
        const byItself = houseScopeDefault(st.info, st.again).open;
        st.info = info;
        if (info) {
            st.again = info.default !== 'all';
            // Neighbours go only with a first research.
            if (st.again) { st.neighbours = []; st.chosen.clear(); }
        }
        const def = houseScopeDefault(info, st.again);
        if (!st.touched) {
            st.scope = { ...def, open: def.open || (st.scope.open && !byItself) };
            return;
        }
        const ids = new Set(info ? houseScopeOffered(info).map(s => s.id) : []);
        st.scope.picked = new Set([...st.scope.picked].filter(id => ids.has(id)));
        if (info?.default === 'none') {
            st.scope.open = true;
            if (st.scope.which === 'unpassed') st.scope.which = null;
        } else if (!info) st.scope = { ...def, what: st.scope.what };
    },

    /** The dialog offers the choice of sources: a request of a known house, its scope known to the research. */
    houseRequestScoped(st: RequestState): boolean {
        return st.phase === 'ask' && this.houseScopeOn();
    },

    /** The sentence, the estimate, the count and the button after a tick: nothing else is drawn anew. */
    houseRequestScopeSays(st: RequestState): void {
        const modal = document.getElementById(HOUSE_REQUEST_DIALOG_ID);
        if (!modal || !st.info) return;
        const say = (id: string, text: string): void => {
            const el = modal.querySelector<HTMLElement>(`#${id}`);
            if (el) { el.textContent = text; el.hidden = !text; }
        };
        const est = houseScopeEstimate(st.info, st.scope);
        const area = modal.querySelector('#hrq-area strong');
        if (area) area.textContent = houseScopeArea(st.info, st.scope, !st.again);
        say('hrq-cost', est ? houseRequestCostText(est) : '');
        say('hrq-count', houseScopeCountText(st.info, st.scope));
        say('hrq-why', houseScopeWhy(st.scope));
        const go = modal.querySelector<HTMLButtonElement>('#hrq-go');
        if (go) go.disabled = !houseScopeReady(st.scope);
        modal.querySelector('.hpf-note[role="alert"]')?.remove();
    },

    /** "Add a source to the region's list…" (spec 210 §3) over this dialog; the one added is chosen. */
    async houseRequestAddSource(el: HTMLElement): Promise<void> {
        const st = req;
        const b = this.houseResearchBridge();
        const region = st?.info?.region;
        if (!st || !b || !region || !this.houseSourcesFree()) return;
        const r = await runBusy(el, () => fetchHouseSources(b.base, region.key, b.features), { timeoutMs: HOUSE_READ_TIMEOUT_MS + 5000 });
        if (req !== st) return;
        if (!r?.ok) {
            st.alert = strings.houses.regions.src.err.loadFailed;
            this.renderHouseRequest();
            return;
        }
        this.addHouseSourceOver(b.researchId, r.list, b.base, b.features, saved => {
            if (req !== st) return;
            // In the dialog, not a toast: that one lies under it.
            st.note = saved?.said || null;
            const back = (): void => { this.renderHouseRequest(); document.querySelector<HTMLElement>(`#${HOUSE_REQUEST_DIALOG_ID} [data-hrq="scope-add"]`)?.focus({ preventScroll: true }); };
            back();
            if (!saved?.id) return;
            void this.houseRequestReadScope(st).then(() => {
                const id = `${region.key}:${saved.id}`;
                if (req !== st || !st.info || !houseScopeOffered(st.info).some(s => s.id === id)) return;
                st.scope.picked.add(id);
                st.scope.which = 'selected';
                st.touched = true;
                this.renderHouseRequest();
                const row = document.querySelector<HTMLElement>(`#${HOUSE_REQUEST_DIALOG_ID} [data-hrq-src="${CSS.escape(id)}"]`);
                row?.focus({ preventScroll: true });
                row?.scrollIntoView({ block: 'nearest' });
            });
        });
    },

    closeHouseRequest(): void {
        const opener = req?.opener;
        req = null;
        document.getElementById(HOUSE_REQUEST_DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSE_REQUEST_DIALOG_ID);
        if (opener?.isConnected) opener.focus({ preventScroll: true });
    },

    renderHouseRequest(): void {
        const modal = document.querySelector<HTMLElement>(`#${HOUSE_REQUEST_DIALOG_ID} .house-req-modal`);
        const st = req;
        const b = this.houseResearchBridge();
        if (!modal || !st || !b) return;
        const keep = keepDialogPlace(modal);
        const scoped = this.houseRequestScoped(st);
        const r = strings.houses.req;
        const status = this.researchStatusOf(b.researchId);
        const houses = houseStatus(status);
        const on = !!houses?.on;
        const town = st.house.ref.town;
        const name = houseLabel(st.house.text);
        const title = st.again ? r.titleAgain(name, town) : r.title(name, town);
        const head = '<div class="modal-header hpf-header">'
            + `<h2 id="hrq-title">${esc(title)}</h2>`
            + `<button type="button" class="close-btn" data-hrq="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`;
        const area = (text: string): string => `<p class="hpf-area" id="hrq-area"><strong>${esc(text)}</strong></p>`;
        // The first line may say the very same once the sources were read again (nothing left): once is enough.
        const said = scoped && st.phase === 'ask' ? houseScopeArea(st.info, st.scope, !st.again) : '';
        const note = (st.alert && st.alert !== said ? `<p class="hpf-note" role="alert">${esc(st.alert)}</p>` : '')
            + (st.note ? `<p class="hpf-note" role="status">${esc(st.note)}</p>` : '');
        // Not known, nothing to send (§3.4): a sentence why, Close only.
        if (st.phase === 'missing') {
            modal.innerHTML = head + '<div class="modal-content hpf-body">' + area(r.unknownMissing)
                + `<p>${esc(r.unknownMissingWhy)}</p>${note}</div>`
                + `<div class="buttons hpf-foot"><button type="button" class="secondary" data-hrq="cancel">${esc(strings.buttons.close)}</button></div>`;
            return;
        }
        const canTown = houseFeature(b.features, 'house.request.town');
        // The town's frame comes with the house when the research works on no house of it yet (a town it has no place of never).
        const townFramed = st.phase !== 'town'
            && this.houseResearchTownRows(st.house.townKey).some(row => row.state !== 'none' && row.state !== 'held');
        // Again: shared out over the chosen sources; first (or not known): per house, as before.
        const est = scoped && st.again && st.info ? houseScopeEstimate(st.info, st.scope)
            : houseRequestEstimate(houses?.estimate, 1 + st.chosen.size, townFramed);
        const cost = est ? houseRequestCostText(est) : '';
        const why = scoped && st.again && st.info ? houseScopeWhy(st.scope) : '';
        const full = st.chosen.size >= HOUSE_REQUEST_WITH_MAX;
        const withHtml = st.neighbours.length && st.phase !== 'town'
            ? `<fieldset class="hrq-with"><legend>${esc(r.neighbours)} <span class="hrq-max">· ${esc(r.max)}</span></legend>`
                + st.neighbours.map(n => {
                    const checked = st.chosen.has(n.id);
                    return `<label class="hrq-with-item"><input type="checkbox" data-hrq-with="${esc(n.id)}"${checked ? ' checked' : ''}${!checked && full ? ' disabled' : ''}>`
                        + `<span>${esc(houseNeighbourText(n))}</span></label>`;
                }).join('') + '</fieldset>'
            : '';
        const attach = !st.again && st.phase === 'ask' && houseFeature(b.features, 'house.material')
            ? `<p class="hrq-attach-line"><button type="button" class="link" data-hrq="attach">${esc(r.attach)}</button></p>` : '';
        // "On top of the queue" only where the bridge takes it (§3.2): without it the task goes on top, as before.
        const M = strings.houses.many;
        const top = on && houseFeature(b.features, 'house.request.top') && (st.phase !== 'town' || canTown)
            ? `<label class="confirm-check hrq-top"><input type="checkbox" data-hrq-top${st.top ? ' checked' : ''}>`
                + `<span><span class="confirm-check-label">${esc(M.top)}</span><span class="confirm-check-hint">${esc(M.topHint)}</span></span></label>`
            : '';
        const below = st.house.overThreshold ? '' : `<p class="hrq-below">${esc(r.below)}</p>`;
        const intro = st.phase === 'unsent' ? area(r.unknownUnsent) + `<p>${esc(r.unknownUnsentHow)}</p>`
            : st.phase === 'town' ? area(r.townArea(town)) + `<p>${esc(r.townHow)}</p>`
                : area(scoped ? houseScopeArea(st.info, st.scope, !st.again) : st.again ? r.againWhat : r.what);
        const scope = scoped ? houseScopeHtml({
            info: st.info, choice: st.scope, first: !st.again, touched: st.touched, now: new Date(), failed: st.infoFailed,
            canAdd: !!st.info?.region && houseFeature(b.features, 'house.sources') && this.houseSourcesFree(), neighbours: st.chosen.size > 0,
        }) : '';
        // The setting off: the terminal is given the scope, or (an older research) sets it itself.
        const carried = on || st.phase !== 'ask' || !houseFeature(b.features, 'house.request.scope') || (!scoped && !st.again) ? ''
            : `<p>${esc(scoped ? r.scope.terminalScope : r.scope.terminalNoScope)}</p>`;
        // A town the research has no place of, without `house.request.town`: the same sentences, Close only (§3.4).
        const goes = st.phase !== 'town' || canTown;
        const label = st.phase === 'unsent' ? r.goSend : st.phase === 'town' ? r.goTown : st.again ? r.goAgain : r.go;
        const go = goes
            ? `<button type="button" class="primary" id="hrq-go" data-hrq="go"${st.busy ? ' aria-disabled="true"' : ''}${why ? ' disabled' : ''}${scoped ? ' aria-describedby="hrq-why"' : ''}>`
                + `${houseActionLabel(label, st.again ? 'again' : 'research', on)}</button>` : '';
        modal.innerHTML = head
            + '<div class="modal-content hpf-body">'
            + intro + scope + below
            + (goes ? `<p class="hpf-cost" id="hrq-cost"${cost ? '' : ' hidden'}>${esc(cost)}</p>` : '')
            + (goes ? withHtml + attach + top + `<p class="hpf-mode">${esc(on ? r.modeQueue : r.modeTerminal)}</p>` + carried : '')
            + (scoped ? `<p class="hrq-why" id="hrq-why"${why ? '' : ' hidden'}>${esc(why)}</p>` : '')
            + note
            + '</div>'
            + '<div class="buttons hpf-foot">'
            + `<button type="button" class="secondary" data-hrq="cancel">${esc(goes ? strings.buttons.cancel : strings.buttons.close)}</button>`
            + go
            + '</div>';
        keep();
    },

    houseRequestClick(e: MouseEvent): void {
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-hrq]');
        const st = req;
        if (!el || !st) return;
        switch (el.dataset.hrq) {
            case 'cancel': this.closeHouseRequest(); return;
            case 'go': void (st.phase === 'unsent' ? this.houseRequestSendThenGo() : this.houseRequestGo()); return;
            // The material dialog over this one (§7): the request stays open under it.
            case 'attach': this.showHouseMaterialDialog(st.house); return;
            case 'scope-toggle':
                if (st.busy) return;
                if (st.scope.open) {
                    st.scope = houseScopeDefault(st.info, st.again);
                    st.touched = false;
                    st.alert = '';
                } else st.scope.open = true;
                this.renderHouseRequest();
                if (document.activeElement === document.body) document.querySelector<HTMLElement>('#hrq-scope input')?.focus({ preventScroll: true });
                return;
            case 'scope-retry': void runBusy(el, () => this.houseRequestReadScope(st), { timeoutMs: HOUSE_READ_TIMEOUT_MS + 5000 }); return;
            case 'scope-add': void this.houseRequestAddSource(el); return;
            default: return;
        }
    },

    /** A house going with it ticked or not (at most two, the others disabled once two are); "On top of the queue". */
    houseRequestChange(e: Event): void {
        const st = req;
        const target = e.target as HTMLElement;
        if (!st) return;
        const topBox = target.closest<HTMLInputElement>('input[data-hrq-top]');
        if (topBox) { st.top = topBox.checked; return; }
        const pick = target.closest<HTMLInputElement>('input[data-hrq-which], input[data-hrq-what], input[data-hrq-src]');
        if (pick) {
            st.touched = true;
            st.alert = '';
            const { hrqWhich, hrqWhat, hrqSrc } = pick.dataset;
            if (hrqSrc !== undefined) {
                if (pick.checked) st.scope.picked.add(hrqSrc); else st.scope.picked.delete(hrqSrc);
                this.houseRequestScopeSays(st);
                return;
            }
            if (hrqWhich) st.scope.which = hrqWhich as HouseScopeWhich;
            if (hrqWhat) st.scope.what = hrqWhat === 'people' ? 'people' : 'house';
            this.renderHouseRequest();
            return;
        }
        const box = target.closest<HTMLInputElement>('input[data-hrq-with]');
        if (!box) return;
        const id = box.dataset.hrqWith as HouseId;
        if (box.checked && st.chosen.size < HOUSE_REQUEST_WITH_MAX) st.chosen.add(id);
        else st.chosen.delete(id);
        this.renderHouseRequest();
        document.querySelector<HTMLElement>(`#${HOUSE_REQUEST_DIALOG_ID} input[data-hrq-with="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    },

    /** What the request asks besides its houses: on top or in order (the box), the town added (the town's phase). */
    houseRequestOptions(st: RequestState): HouseRequestOptions {
        return { top: st.top, ...(st.phase === 'town' ? { town: 'add' as const } : {}),
            ...(this.houseScopeOn() ? houseScopeAsked(st.info, st.scope, !st.again) : {}) };
    },

    /**
     * "Send to the research and research" (§3.4): the tree's changes go first (as the bar's "Send to the research"),
     * the research's houses are read again, and the house is asked for once the research knows it; a house it still
     * does not know turns the dialog to the sentence why.
     */
    async houseRequestSendThenGo(): Promise<void> {
        const st = req;
        const el = document.getElementById('hrq-go');
        if (!st || st.busy || !el) return;
        const r = await runBusy(el, async () => {
            st.busy = true;
            st.note = null;
            try {
                const out = await this.researchSendOpenTreeNow(HOUSE_SEND_MAX_MS);
                // Not sent by itself (the tree sends by hand): the bar's "Send to the research".
                // Its state is drawn on the bar's Send (or in toasts), not on this button that already waits.
                if (out === 'none' && this.houseTreeUnsent()) await this.researchSendNow({}, document.createElement('span'));
                await this.loadHouseStates();
                return true;
            } finally {
                st.busy = false;
            }
        }, { label: strings.busy.sending, kind: 'write', timeoutMs: HOUSE_SEND_MAX_MS + HOUSE_WRITE_TIMEOUT_MS + 15_000 });
        if (req !== st) return;
        if (!r) { this.renderHouseRequest(); return; }
        // Known now (its row, or a house of the tree's facts alone the research answers): the request goes.
        if (this.houseResearchRow(st.house) || await this.houseCheckKnown(st.house) !== false) {
            if (req !== st) return;
            st.key = this.houseRequestKey(st.house);
            st.phase = 'ask';
            await this.houseRequestGo();
            return;
        }
        if (req !== st) return;
        // Still not sent (refused, a preview to look at first): the send's own words say why; still sent: why not known.
        st.phase = this.houseTreeUnsent() ? 'unsent' : 'missing';
        this.renderHouseRequest();
    },

    /** The dialog's button: the bridge's request; the setting off gives the terminal's link, which opens. */
    async houseRequestGo(): Promise<void> {
        const st = req;
        const b = this.houseResearchBridge();
        if (!st || st.busy) return;
        if (st.again && st.info && this.houseRequestScoped(st) && !houseScopeReady(st.scope)) return;
        if (!b) {
            st.note = strings.live.waitingWrite.failed;
            this.renderHouseRequest();
            return;
        }
        const more = st.phase === 'town' ? [] : st.neighbours.filter(n => st.chosen.has(n.id)).map(n => n.key);
        const opts = this.houseRequestOptions(st);
        const onTop = !houseFeature(b.features, 'house.request.top') || opts.top !== false;
        const send = async (): Promise<HouseRequestResult> => {
            st.busy = true;
            st.note = null;
            st.alert = '';
            this.renderHouseRequest();
            try {
                return await requestHouse(b.base, st.key, more, b.features, { tree: b.researchId, scheme: announcedResearchScheme() }, opts);
            } finally {
                st.busy = false;
            }
        };
        const el = document.getElementById('hrq-go');
        const r = el ? await runBusy(el, send, { label: strings.busy.sending, kind: 'write', timeoutMs: HOUSE_WRITE_TIMEOUT_MS + 5000 }) : await send();
        if (req !== st) {
            // Closed while the research was busy: what became of the request is said all the same.
            if (r && (r.ok || r.code !== 'link')) this.houseRequestDone(st.house, r, onTop ? 'top' : 'queue');
            return;
        }
        if (!r) { this.renderHouseRequest(); return; }
        if (r.ok || r.code === 'link') {
            this.closeHouseRequest();
            this.houseRequestDone(st.house, r, onTop ? 'top' : 'queue');
            return;
        }
        // A house or town outside the research (§3.4): the dialog says why and what can be done, never the bridge's words.
        if (r.code === 'unknown-house') {
            this.houseSetUnknown(st.house);
            st.phase = this.houseTreeUnsent() ? 'unsent' : 'missing';
            this.renderHouseRequest();
            return;
        }
        if (r.code === 'town' && st.phase !== 'town') {
            st.phase = 'town';
            this.renderHouseRequest();
            return;
        }
        // The scope refused (spec 210 §9): why, what is chosen stays without what is gone, the sources read again.
        if (r.code === 'scope') {
            st.alert = houseScopeRefusal(r, st.info);
            for (const id of r.sources) st.scope.picked.delete(id);
            this.renderHouseRequest();
            await this.houseRequestReadScope(st);
            if (req === st && document.activeElement === document.body) {
                document.querySelector<HTMLElement>(`#${HOUSE_REQUEST_DIALOG_ID} :is(#hrq-go:not(:disabled), #hrq-scope input, .secondary)`)?.focus({ preventScroll: true });
            }
            return;
        }
        st.note = houseRequestRefusal(r, () => (r.held ? this.researchWriteHeldText(r.held, false).toast : ''), st.house.ref.town);
        this.renderHouseRequest();
    },

    // ─── An event's house (§5) ────────────────────────────────────────────

    /**
     * Finds the tree's house of an event by its place and address (null: none). The tree's houses are read once,
     * at its first address, for one drawing of the timeline.
     */
    eventHouseFinder(): (place: string | undefined, address: string | undefined) => TreeHouse | null {
        let all: { data: ReturnType<typeof DataManager.getData>; houses: readonly TreeHouse[]; ctx: ReturnType<typeof treeHouseContext> } | null = null;
        return (place, address) => {
            if (!place?.trim() || !address?.trim()) return null;
            if (!all) {
                const data = DataManager.getData();
                // A large tree not read yet: the address is its text until it is (readTimeline draws the rows again).
                if (!timelineHeld()) return null;
                all = { data, houses: treeHouses(), ctx: treeHouseContext() };
            }
            const ref = houseOfFact({ place, house: address }, all.ctx);
            return ref ? findHouse(all.data, ref.town, ref.house, all.houses) : null;
        };
    },

    /** An event's address as the link to its house. */
    houseLinkHtml(house: TreeHouse, address: string): string {
        return `<button type="button" class="link pm-house-link" data-house="${esc(house.id)}" title="${esc(strings.houses.familyHouses.menuItem(houseLabel(house.text)))}">${esc(houseLabel(address))}</button>`;
    },

    /**
     * The place menu's item of an event's house: "House history čp. 16", under it in muted text the research's
     * state (with the research, "not researched" too) and where the item goes: "house page", or "Houses window"
     * in a satellite (openHouse; spec 030 §5, question 28). The item only opens the house; no action in it.
     */
    placeMenuHouseHtml(houseId: string): string {
        const h = this.treeHouseOf(houseId);
        if (!h) return '';
        const f = strings.houses.familyHouses;
        // The research's list read when not yet (the menu may be the first view of a house): its line follows.
        if (this.houseResearchBridge()) this.houseStatesSync();
        return `<button type="button" role="menuitem" class="place-menu-item place-menu-house" data-action="house" data-house="${esc(h.id)}">`
            + `<span class="place-menu-house-name">${esc(f.menuItem(houseLabel(h.text)))}</span>`
            + `<span class="place-menu-house-line">${this.placeMenuHouseLineHtml(h)}</span></button>`;
    },

    /** The place menu item's second line: the research's state (when its list has the house) · where it opens. */
    placeMenuHouseLineHtml(h: TreeHouse): string {
        const f = strings.houses.familyHouses;
        const row = this.houseShownRow(h);
        const state = row ? `${houseStateHtml(row, { lang: getCurrentLanguage(), plain: true })} · ` : '';
        return `${state}${esc(this.houseOpenMain() ? f.windowLine : f.pageLine)}`;
    },

    /** An open place menu's house lines, from the research's list now (it came after the menu opened). */
    refreshPlaceMenuHouses(): void {
        document.querySelectorAll<HTMLElement>('.place-menu-house[data-house]').forEach(item => {
            const h = this.treeHouseOf(item.dataset.house ?? '');
            const line = item.querySelector<HTMLElement>('.place-menu-house-line');
            if (h && line) line.innerHTML = this.placeMenuHouseLineHtml(h);
        });
    },

    // ─── Places: a town's family houses (§5) ──────────────────────────────

    /** How many family houses a town has (as its "Family houses" line in Places). */
    townFamilyHouseCount(town: string): number {
        const key = placeKey(town);
        if (!key) return 0;
        return townFamilyHouses(housesByTownNow().get(key) ?? [], key, h => !!this.houseResearchRow(h)).length;
    },

    /** Places is drawn anew: the tree's houses by town, once for all its rows. */
    placeHousesPrepare(): void {
        townHouses = housesByTownNow();
    },

    /**
     * The "Family houses" line of a town ('' without a house with history or known to the research): how many,
     * the research's states, and the link that opens its houses under it — each with its state, its action (§2)
     * and "House page ›". Without the research only the houses and their pages.
     */
    placeHousesHtml(town: string): string {
        const key = placeKey(town);
        if (!townHouses) this.placeHousesPrepare();
        const houses = townFamilyHouses(townHouses?.get(key) ?? [], key, h => !!this.houseResearchRow(h));
        if (!houses.length) return '';
        const f = strings.houses.familyHouses;
        const open = openTowns.has(key);
        const subId = `place-houses-${key.replace(/[^a-z0-9]+/g, '-')}`;
        return `<div class="place-houses-wrap" data-town="${esc(key)}" data-town-name="${esc(town)}">`
            + `<div class="place-houses"><span class="place-history-label">${esc(f.label)}</span>`
            + `<span class="place-history-text">${esc(f.summary(houses.length))}${this.placeTownHouseStatesHtml(town)}</span>`
            + `<button type="button" class="link place-history-link place-houses-toggle" aria-expanded="${open}" aria-controls="${subId}">`
            + `${esc(f.link(houses.length))} <span aria-hidden="true">${open ? '▾' : '›'}</span></button></div>`
            + (open ? `<div class="place-houses-sub" id="${subId}">${houses.map(h => this.placeHouseRowHtml(h)).join('')}</div>` : '')
            + '</div>';
    },

    placeHouseRowHtml(h: TreeHouse): string {
        const row = this.houseShownRow(h);
        const badge = row && row.state !== 'none' ? houseStateHtml(row, { lang: getCurrentLanguage() }) : '';
        return `<div class="r" data-house="${esc(h.id)}"><b>${esc(houseLabel(h.text))}</b><span class="m">${esc(placeHouseMeta(h))}</span>`
            + `<span class="a">${badge}${this.houseActionHtml(h)}`
            + `<button type="button" class="link place-history-link place-house-page" data-house="${esc(h.id)}">${esc(strings.houses.familyHouses.page)}</button>`
            + '</span></div>';
    },

    /** A click in a town's family houses: true when handled. */
    placeHousesClick(target: HTMLElement): boolean {
        const toggle = target.closest<HTMLElement>('.place-houses-toggle');
        if (toggle) {
            const wrap = toggle.closest<HTMLElement>('.place-houses-wrap');
            const key = wrap?.dataset.town ?? '';
            if (openTowns.has(key)) openTowns.delete(key); else openTowns.add(key);
            this.refreshPlaceHousesRows();
            document.querySelector<HTMLElement>(`#places-modal .place-houses-wrap[data-town="${CSS.escape(key)}"] .place-houses-toggle`)?.focus({ preventScroll: true });
            return true;
        }
        if (target.closest('.place-houses-wrap .house-req')) return this.houseActionClick(target);
        const page = target.closest<HTMLElement>('.place-house-page');
        if (page?.dataset.house) {
            this.openHouse(page.dataset.house, 'places-modal');
            return true;
        }
        return false;
    },

    /** The research's houses changed (or a town opened): the open Places draws its family houses again. */
    refreshPlaceHousesRows(): void {
        document.querySelectorAll<HTMLElement>('#places-modal .place-houses-wrap[data-town]').forEach(wrap => {
            const html = this.placeHousesHtml(wrap.dataset.townName ?? '');
            if (!html) { wrap.remove(); return; }
            const tmp = document.createElement('div');
            tmp.innerHTML = html;
            if (tmp.firstElementChild) wrap.replaceWith(tmp.firstElementChild);
        });
    },
});
