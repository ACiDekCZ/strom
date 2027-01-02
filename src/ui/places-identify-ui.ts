/**
 * Place identification in the Places dialog (spec 034 §1–§5, §10): each
 * place's state from the tree, the app's own check and — with the research
 * on this computer — its live bridge; the steps "How a place gets onto the
 * map", the summary with its chips, the headings of the groups by whose turn
 * it is, the research's steps (one place, a selection, all of them after a
 * preview) with their Undo, "Keep" on a check mark and "Why here".
 *
 * The dialog itself (rows, search, rename, split, towns) is
 * ui/places-manager-ui.ts; this module owns what the research adds to it.
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { type PlaceUsage } from '../places.js';
import {
    placeIdentities, placeStateSummary, placeSummaryChips, bulkCounts, bulkPlaces, bulkTakes, bulkLookPreview, bulkCheckPreview,
    placeOriginBadge, formatPlaceDate, placeGlyphClass, PLACE_STATE_GLYPHS, type PlaceIdentity, type PlaceStateFilter, type PlaceStateSummary,
} from '../place-identity.js';
import {
    fetchBridgePlaces, postPlacesIdentify, placeCheckFlag, withBridgePlace, PLACES_IDENTIFY_FEATURE,
    PLACES_READ_TIMEOUT_MS, PLACES_BRIDGE_LIMITS,
    type BridgePlace, type BridgePlaces, type PlacesIdentifyBody, type PlacesIdentifyOk, type PlacesIdentifyResult,
    type PlacesReadResult, type PlacesWriteRefusal, type PlaceCheckFlag,
} from '../places-bridge.js';
import { relayBridgeWrite } from '../bridge-write.js';
import { PLACES_LIVE_ACTION, PLACES_QUEUE_ACTION, satResearchForward } from '../windows/window-sat-research.js';
import type { PlacesResearchContext } from './places-research-ui.js';
import { treePlaceChecks, treePlaces, treeStreets } from '../tree-held.js';
import { placeGeoHash } from '../place-records.js';
import { patchResearchAutoState, researchAutoState, storedResearchWaiting } from '../research-device.js';
import {
    canCheck, canLookUp, groupCheckState, placesOfferStep, placesStepsOpen, placeWhyRows, selectionCounts,
    type PlacesStepsScreen,
} from '../places-dialog.js';
import { placeAliasMap, placeVariantGroups } from '../place-groups.js';
import { placesStepsRefused, researchBridgeMark, researchLinkMark } from '../research-link.js';
import { researchActionLabel, researchBridgeActionLabel, researchLinkFlags } from './research-open-mark.js';
import type { PlacesResearchAccess } from '../places-bridge.js';
import type { PlaceTurn } from '../place-identity.js';
import { isMobile, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { uiModule } from './module.js';
import { helpMark } from './help-mark.js';
import { runBusy, type BusyCtl, type BusyEnd } from './busy.js';
import type { ToastWorkEnd } from './toast.js';
import { houseRefusalReason, writeRefusedText } from './house-write-said.js';

/** How long the toasts of the research's steps stand. */
const TOAST_MS = 6000;
/** A queueing step's working state at most (the bridge's own limit is 15 s, §10.3). */
export const PLACES_STEP_MS = 20_000;
/** Taking out of the queue: the step and the read of the places after it (15 s + 20 s). */
export const PLACES_UNQUEUE_MS = 40_000;
/** How long the offer after an import or a link stands (it stays while the keyboard or pointer is on it). */
const OFFER_MS = 15000;
/** The offer is being counted (one at a time). */
let offerBusy = false;
/** A dialog or an editor is open (the offer does not come over it). */
function dialogOpen(): boolean {
    return !!document.querySelector('.modal-overlay.active');
}
/** A satellite waits this long for the main window's bridge to answer a read (the bridge's own limit and a little). */
const RELAY_READ_MS = PLACES_READ_TIMEOUT_MS + 3000;

const asObject = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

/** No answer from the bridge (or from the main window that writes to it). */
const NO_ANSWER: PlacesWriteRefusal = { ok: false, code: 'network', status: 0, reason: '', bridgeCode: '', retryAfter: null };

/** A step's reply as the main window passed it on (anything else: no answer). */
function relayedIdentify(v: unknown): PlacesIdentifyResult {
    const r = asObject(v);
    if (r?.ok === true && typeof r.queued === 'number' && Array.isArray(r.skipped)) return r as unknown as PlacesIdentifyOk;
    if (r?.ok === false && typeof r.code === 'string' && typeof r.reason === 'string') return r as unknown as PlacesWriteRefusal;
    return NO_ANSWER;
}

/** The research's places as the main window read them (anything else: no answer). */
function relayedRead(v: unknown): PlacesReadResult {
    const r = asObject(v);
    const p = r?.ok === true ? asObject(r.payload) : null;
    if (p && typeof p.rev === 'string' && asObject(p.places) && asObject(p.forms) && asObject(p.formsByKey)) return r as unknown as PlacesReadResult;
    return { ok: false, code: 'network', status: 0, retryAfter: null };
}

/** A press this long on a row (touch) starts the selection. */
const LONG_PRESS_MS = 500;

/** The glyph of each chip (aria-hidden; the label says it). */
const CHIP_GLYPHS: Readonly<Record<Exclude<PlaceStateFilter, 'all'>, string>> = {
    decide: '?', research: '◌', none: '○', done: '●',
};

/** What the dialog shows of the places' states, kept over a redraw. */
/** The Places dialog of a large tree while its places are read (readPlacesManager): what runs once it is drawn. */
export const placesReading: { now: { after: (() => void)[]; end: () => void } | null } = { now: null };

export const placesView = {
    /** placeKey → its identity, as last drawn. */
    ids: new Map<string, PlaceIdentity>(),
    /** The places of the dialog (placeKey → usage), as last drawn. */
    usages: new Map<string, PlaceUsage>(),
    /** Spellings of a place shown in its group (§4): on the map as the place, not counted as places of their own. */
    same: new Set<string>(),
    /** The research's last `/places`, for the tree it was read for. */
    live: null as { researchId: string; payload: BridgePlaces } | null,
    /** Queued by this page and not yet in a newer `/places`. */
    queuedLocal: new Set<string>(),
    selecting: false,
    selected: new Set<string>(),
    menu: false,
    bulk: null as 'look' | 'check' | null,
    /** Rows with "Why here" open. */
    why: new Set<string>(),
    /** Rows in Check with their location shown on the small map. */
    checkMap: new Set<string>(),
};

/** The device's choice for the steps "How a place gets onto the map" (§3): never synced with the tree. */
const STEPS_KEY = 'strom.places.stepsOpen';
type StepsChoice = 'open' | 'closed' | 'seen';

function readStepsChoice(): StepsChoice | null {
    try {
        const v = localStorage.getItem(STEPS_KEY);
        return v === 'open' || v === 'closed' || v === 'seen' ? v : null;
    } catch { return 'seen'; }
}

function writeStepsChoice(v: StepsChoice): void {
    try { localStorage.setItem(STEPS_KEY, v); } catch { /* the rule decides next time */ }
}

/** A fresh open: no selection, menu, preview or open "Why here". */
export function resetPlacesView(): void {
    placesView.selecting = false;
    placesView.selected = new Set();
    placesView.menu = false;
    placesView.bulk = null;
    placesView.why = new Set();
    placesView.checkMap = new Set();
}

/** The texts of a place as the facts write them (what the bridge's `forms` take). */
function formsOf(keys: Iterable<string>): string[] {
    const out = new Set<string>();
    for (const k of keys) for (const v of placesView.usages.get(k)?.variants.keys() ?? []) out.add(v);
    return [...out];
}

/**
 * One text for each place, the way the research counts places: it takes texts of one place that differ in a comma or
 * a dot for two. The text its record has, else the one the facts use most.
 */
function formOfEach(keys: Iterable<string>): string[] {
    const live = placesView.live?.payload.forms;
    const out = new Set<string>();
    for (const k of keys) {
        const used = [...placesView.usages.get(k)?.variants ?? []].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
        const form = used.find(v => live?.[v]?.place) ?? used[0];
        if (form) out.add(form);
    }
    return [...out];
}

/** The read of the research's places under way (one at a time). */
let liveLoading: Promise<boolean> | null = null;
/** When the research's places were last read (for the map and the person card, which read them on opening). */
let liveReadAt: { researchId: string; at: number } | null = null;

export const placesIdentifyMethods = uiModule({
    /** The identities the summary, the context line and the previews count: one per place, its spellings not again. */
    placesCountedIds(): PlaceIdentity[] {
        return [...placesView.ids].filter(([k]) => !placesView.same.has(k)).map(([, id]) => id);
    },

    /** The places of "Look up all" / "Check all" in the chosen scope: the preview counts what its button sends. */
    placesBulkPlaces(kind: 'look' | 'check'): [string, PlaceIdentity][] {
        return bulkPlaces([...placesView.ids].filter(([k]) => !placesView.same.has(k)), kind);
    },

    /** Places with their state now (the tree, the app's check, the research's live state), not stored. */
    placeIdentitiesNow(keys: Iterable<string>): Map<string, PlaceIdentity> {
        const data = DataManager.getData();
        const ctx = this.placesResearchContext();
        const live = ctx.researchId && placesView.live?.researchId === ctx.researchId ? placesView.live.payload : null;
        const waiting = ctx.researchId ? storedResearchWaiting(ctx.researchId)?.items : undefined;
        const wanted = [...keys];
        const ids = placeIdentities(wanted, { data, live, checks: treePlaceChecks(wanted, live), waiting });
        for (const k of placesView.queuedLocal) {
            const id = ids.get(k);
            if (id && id.state !== 'queued' && id.state !== 'running') ids.set(k, { ...id, state: 'queued' });
        }
        return ids;
    },

    /** Every place of the dialog with its state now, kept for the dialog's redraws. */
    computePlaceIdentities(keys: Iterable<string>): Map<string, PlaceIdentity> {
        const ids = this.placeIdentitiesNow(keys);
        placesView.ids = ids;
        return ids;
    },

    /**
     * Read the research's places when its bridge here announces them (also
     * with the dialog closed: the map and the person card show the states).
     * One read at a time, none when the last one is younger than `maxAgeMs`;
     * true when what the research says changed. `fresh`: a read that starts
     * now (after a write), not one already on its way, which may have been
     * answered before the write.
     */
    loadPlacesLive(maxAgeMs = 0, fresh = false): Promise<boolean> {
        if (liveLoading) return fresh ? liveLoading.then(() => this.loadPlacesLive(0, true)) : liveLoading;
        const ctx = this.placesResearchContext();
        const { researchId, base } = ctx;
        // A satellite (no bridge address) reads them through the main window's bridge.
        const main = ctx.viaMain ? satResearchForward() : null;
        if (!researchId || !base && !main || !ctx.features.includes(PLACES_IDENTIFY_FEATURE)) return Promise.resolve(false);
        if (maxAgeMs > 0 && liveReadAt && liveReadAt.researchId === researchId && Date.now() - liveReadAt.at < maxAgeMs) {
            return Promise.resolve(false);
        }
        liveLoading = (async () => {
            const prev = placesView.live?.researchId === researchId ? placesView.live.payload : null;
            // Only what was queued before this read asked is in its answer: a place queued meanwhile stays queued here.
            const queuedBefore = [...placesView.queuedLocal];
            const res = main
                ? relayedRead(await main.ask(PLACES_LIVE_ACTION, prev?.rev ? { rev: prev.rev } : {}, RELAY_READ_MS))
                : await fetchBridgePlaces(base!, { rev: prev?.rev });
            if (!res.ok) return false;
            liveReadAt = { researchId, at: Date.now() };
            const hadLocal = queuedBefore.some(k => placesView.queuedLocal.has(k));
            placesView.live = { researchId, payload: res.payload };
            for (const k of queuedBefore) placesView.queuedLocal.delete(k);
            return hadLocal || JSON.stringify(prev) !== JSON.stringify(res.payload);
        })().finally(() => { liveLoading = null; });
        return liveLoading;
    },

    /**
     * Read the research's places and redraw what shows them: the open
     * dialog when a place's state, record or counts changed (an open search
     * stays otherwise), the open map and person card. Without a bridge
     * everything keeps what the tree knows.
     */
    async refreshPlacesLive(maxAgeMs = 0, fresh = false): Promise<void> {
        const before = JSON.stringify([...placesView.ids]);
        const prevCounts = JSON.stringify(this.placesLivePayload()?.counts);
        const changed = await this.loadPlacesLive(maxAgeMs, fresh);
        if (!changed) return;
        if (document.getElementById('places-modal')) {
            const after = JSON.stringify([...this.computePlaceIdentities(placesView.usages.keys())]);
            if (after !== before || JSON.stringify(this.placesLivePayload()?.counts) !== prevCounts) this.redrawPlacesKeepingSearch();
        }
        this.placesLiveChanged();
    },

    /**
     * A place as a write's reply has it (an answer in "Awaiting action"): in
     * the research's places at once, so Places and the person card show it
     * before the next read (the map's points come from the tree's data).
     */
    applyPlaceReply(place: BridgePlace): void {
        const ctx = this.placesResearchContext();
        if (!ctx.researchId || placesView.live?.researchId !== ctx.researchId) return;
        placesView.live = { researchId: ctx.researchId, payload: withBridgePlace(placesView.live.payload, place) };
        if (document.getElementById('places-modal')) {
            this.computePlaceIdentities(placesView.usages.keys());
            this.redrawPlacesKeepingSearch();
        }
        this.placesLiveChanged();
    },

    /** The research's places changed: the map and an open person card show the new states. */
    placesLiveChanged(): void {
        this.refreshMapPlaceStates();
        this.refreshPersonPlaceStates();
    },

    /**
     * Redraw the open dialog; a row with its search open opens it again. The focus goes back where it was: the
     * dialog's search being typed, its title (where the mark "Research off" leaves it once switched on), the mark.
     */
    redrawPlacesKeepingSearch(): void {
        const modal = document.getElementById('places-modal');
        if (!modal) return;
        const open = [...modal.querySelectorAll<HTMLElement>('.place-row[data-key]')]
            .find(r => r.querySelector<HTMLElement>('.place-search')?.hidden === false);
        const scroll = modal.querySelector<HTMLElement>('.modal-content')?.scrollTop ?? 0;
        const active = document.activeElement instanceof HTMLElement && modal.contains(document.activeElement) ? document.activeElement : null;
        const search = active instanceof HTMLInputElement && active.id === 'places-filter'
            ? { start: active.selectionStart, end: active.selectionEnd } : null;
        const onTitle = !!active?.matches('.modal-header > h2');
        const inMark = active?.closest('.modal-header > .research-live--badge') ? active : null;
        this.showPlacesManager(open?.dataset.key, this.placesManagerParent ?? undefined, this.placesManagerScope, { keepFilter: true });
        if (!open) {
            const content = document.querySelector<HTMLElement>('#places-modal .modal-content');
            if (content) content.scrollTop = scroll;
            const title = document.querySelector<HTMLElement>('#places-modal .modal-header > h2');
            const input = document.querySelector<HTMLInputElement>('#places-filter');
            if (search && input) {
                input.focus({ preventScroll: true });
                input.setSelectionRange(search.start, search.end);
            } else if (inMark?.isConnected) {
                inMark.focus({ preventScroll: true });
            } else if (onTitle && title) {
                title.tabIndex = -1;
                title.focus({ preventScroll: true });
            }
        }
    },

    // ==================== SUMMARY, CONTEXT, PREVIEW ====================

    /** The summary row: "N places", the state chips, and with the research here Select and ⋯. */
    placesSummaryHtml(summary: PlaceStateSummary): string {
        const d = strings.places.dialog;
        const r = strings.places.research;
        const ctx = this.placesResearchContext();
        const f = this.placesFilter.state;
        const chips = placeSummaryChips(summary, !!ctx.researchId).map(c => `
            <button type="button" class="places-chip sel-opt" data-filter="${c}" aria-pressed="${f === c}">
                <span class="places-chip-icon ${placeGlyphClass(CHIP_GLYPHS[c])}" aria-hidden="true">${CHIP_GLYPHS[c]}</span>${this.escapeHtml(d.chip[c])}
                <span class="places-chip-n">${summary[c]}</span>
            </button>`).join('');
        // The menu's numbers are the previews' ones: the places of the chosen scope.
        const count = (kind: 'look' | 'check'): number => this.placesBulkPlaces(kind).filter(([, id]) => bulkTakes(id, kind)).length;
        const counts = { offMap: count('look'), placed: count('check') };
        const acts = ctx.canResearch ? `
            <button type="button" class="places-select-btn sel-opt" aria-pressed="${placesView.selecting}">${this.escapeHtml(placesView.selecting ? d.selectDone : d.select)}</button>
            <button type="button" class="places-more-btn" aria-haspopup="menu" aria-expanded="${placesView.menu}"
                title="${this.escapeHtml(d.more)}" aria-label="${this.escapeHtml(d.more)}"><span aria-hidden="true">⋯</span></button>
            <div class="places-more" role="menu"${placesView.menu ? '' : ' hidden'}>
                <button type="button" role="menuitem" class="places-more-item is-research" data-bulk="look"${counts.offMap ? '' : ' disabled'}>
                    <span class="places-more-title">${researchBridgeActionLabel(r.lookAll(counts.offMap), 'places-queue')}</span>
                    <span class="places-more-sub">${this.escapeHtml(d.menuLookSub)}</span>
                </button>
                <button type="button" role="menuitem" class="places-more-item is-research" data-bulk="check"${counts.placed ? '' : ' disabled'}>
                    <span class="places-more-title">${researchBridgeActionLabel(r.checkAll(counts.placed), 'places-check')}</span>
                    <span class="places-more-sub">${this.escapeHtml(d.menuCheckSub)}</span>
                </button>
                <span class="places-more-sep" role="separator"></span>
                <button type="button" role="menuitem" class="places-more-item" data-more="select">${this.escapeHtml(d.selectMode)}</button>
            </div>` : '';
        return `
            <div class="places-summary">
                <div class="places-chips" role="group" aria-label="${this.escapeHtml(d.summaryLabel)}">
                    <span class="places-total">${this.escapeHtml(d.places(summary.total))}</span>
                    ${chips}
                </div>
                ${acts}
            </div>`;
    },

    // ==================== THE OFFER AFTER AN IMPORT OR A LINK ====================

    /**
     * A tree just imported or linked with a research: "N places not on the
     * map – look them up?" once its research here looks up places (spec 034
     * U5 point 7). Once per tree: armed now, done once offered.
     */
    armPlacesOffer(treeId: string): void {
        if (researchAutoState(treeId).placesOffer) return;
        patchResearchAutoState(treeId, { placesOffer: 'armed' });
        void this.maybeOfferPlaces();
    },

    /** The armed offer of the open tree, when its research here takes places (the research's status calls it too). */
    async maybeOfferPlaces(): Promise<void> {
        const treeId = DataManager.getCurrentTreeId();
        if (offerBusy || !treeId || researchAutoState(treeId).placesOffer !== 'armed') return;
        const step = placesOfferStep(true, this.placesResearchContext().stepAccess);
        if (step === 'drop') patchResearchAutoState(treeId, { placesOffer: 'done' });
        // Over a dialog it waits for the research's next status.
        if (step !== 'ask' || dialogOpen()) return;
        offerBusy = true;
        try {
            await this.loadPlacesLive();
            if (DataManager.getCurrentTreeId() !== treeId || !this.placesResearchContext().canResearch || dialogOpen()) return;
            const n = this.placesOffMapCount();
            patchResearchAutoState(treeId, { placesOffer: 'done' });
            if (n < 1) return;
            const r = strings.places.research;
            this.showToast(r.offer(n), OFFER_MS, {
                kind: 'places-offer', closable: true, hold: true, notice: true,
                action: { label: r.offerGo, run: () => this.openPlacesLookAll(), ai: researchBridgeMark('places-queue') === 'bridgeAgent' },
            });
        } finally {
            offerBusy = false;
        }
    },

    /** "Look up all not on the map (N)" for the whole tree, as the Places dialog counts it. */
    placesOffMapCount(): number {
        const live = this.placesLivePayload();
        if (live?.counts) return live.counts.offMap;
        const data = DataManager.getData();
        const places = new Map(this.placesForManager('tree').map(p => [p.key, p.usage] as const));
        const same = new Set(placeVariantGroups(places, { data, live, aliases: placeAliasMap(data), known: treeStreets() })
            .flatMap(g => g.members.filter(m => m.same).map(m => m.key)));
        const ids = this.placeIdentitiesNow(places.keys());
        return bulkCounts([...ids].filter(([k]) => !same.has(k)).map(([, id]) => id)).offMap;
    },

    /** Places of the whole tree with those not on the map, and the preview of looking them all up (as the map's button). */
    openPlacesLookAll(): void {
        this.showPlacesManager(undefined, undefined, 'tree', { unplaced: true });
        if (document.getElementById('places-modal')) this.openPlacesBulk('look');
    },

    /** The research's live places for the open tree (null: none read). */
    placesLivePayload(): BridgePlaces | null {
        const id = this.placesResearchContext().researchId;
        return id && placesView.live?.researchId === id ? placesView.live.payload : null;
    },

    /**
     * The steps "How a place gets onto the map" (DEV mista-dohledani §3, §9)
     * over the summary: the map, the research (with the research only), a
     * person. Without the research here (another computer, a phone, an old
     * research) step 2 carries the one sentence why its actions are not here.
     */
    placesStepsHtml(access: PlacesResearchAccess, open: boolean): string {
        const t = strings.places.dialog.steps;
        const ai = `<span class="research-open-sr">${this.escapeHtml(`, ${strings.research.aiBadge}`)}</span>`
            + `<span class="research-ai-badge" aria-hidden="true">${this.escapeHtml(strings.research.aiBadge)}</span>`;
        const step = (glyph: string, text: string, note = ''): string => `
                <li><span class="places-step-g" aria-hidden="true">${glyph}</span><span>${this.escapeHtml(text)}${note ? ` <span class="places-step-note">${this.escapeHtml(note)}</span>` : ''}</span></li>`;
        const note = access === 'old' ? t.old : access === 'phone' || access === 'elsewhere' ? t.away : '';
        const steps = access === 'none'
            ? step('⌖', t.map) + step('✛', t.handNoResearch)
            : step('⌖', t.map) + step(ai, t.research, note) + step('✛', t.hand);
        return `
            <div class="places-steps-box">
                <button type="button" class="places-steps-toggle" aria-expanded="${open}" aria-controls="places-steps">${this.escapeHtml(t.head)} <span aria-hidden="true">${open ? '▴' : '▾'}</span></button>
                <ol class="places-steps" id="places-steps"${open ? '' : ' hidden'}>${steps}
                </ol>
            </div>`;
    },

    /** Are the steps open now (the rule of §3 with the device's choice)? Marks Places as opened on this device. */
    placesStepsOpenNow(): boolean {
        const raw = readStepsChoice();
        const counted = this.placesCountedIds();
        const summary = placeStateSummary(counted);
        const screen: PlacesStepsScreen = window.matchMedia?.(MQ_PHONE_LANDSCAPE).matches ? 'landscape' : isMobile() ? 'phone' : 'wide';
        const open = placesStepsOpen({
            total: summary.total, done: summary.done,
            unlooked: counted.filter(id => id.state === 'none' || id.state === 'missed').length,
            firstOpen: raw === null, stored: raw === 'open' ? true : raw === 'closed' ? false : null, screen,
        });
        if (raw === null) writeStepsChoice('seen');
        return open;
    },

    /** Wire the steps' toggle; the choice is kept on this device only (never synced). */
    bindPlacesSteps(top: HTMLElement): void {
        const btn = top.querySelector<HTMLButtonElement>('.places-steps-toggle');
        const list = top.querySelector<HTMLElement>('.places-steps');
        if (!btn || !list) return;
        btn.onclick = () => {
            const open = list.hidden;
            list.hidden = !open;
            btn.setAttribute('aria-expanded', String(open));
            const arrow = btn.querySelector('span');
            if (arrow) arrow.textContent = open ? '▴' : '▾';
            writeStepsChoice(open ? 'open' : 'closed');
        };
    },

    /**
     * A group's heading in the list sorted by state (§2): whose turn it is,
     * the count, and the sentence under it — with "Handle in Waiting (N) ›"
     * for the places to confirm and "Run now" for the research's queue.
     */
    placesTurnHtml(turn: PlaceTurn, n: number, ids: readonly PlaceIdentity[]): string {
        const d = strings.places.dialog;
        const r = strings.places.research;
        let sub = '';
        if (turn === 'decide') {
            const confirm = ids.filter(id => id.state === 'confirm').length;
            sub = `<span>${this.escapeHtml(d.turnSub.decide)}</span>`
                + (confirm ? `<button type="button" class="link places-turn-act" data-act="waiting">${this.escapeHtml(d.openWaiting(confirm))}</button>` : '');
        } else if (turn === 'research') {
            const queued = ids.some(id => id.state === 'queued');
            const run = queued && this.placesResearchContext().canResearch && this.placesRunLink();
            sub = `<span>${this.escapeHtml(d.turnSub.research)}</span>`
                + (run ? `<button type="button" class="link places-turn-act is-research" data-act="run" title="${this.escapeHtml(r.runNowTitle)}">${researchActionLabel(r.runNow, researchLinkMark('places'))}</button>` : '');
        } else if (turn === 'none') {
            sub = `<span>${this.escapeHtml(d.turnSub.none)}</span>`;
        }
        return `
            <div class="places-turn" data-turn="${turn}">
                <h3 class="places-turn-head">${this.escapeHtml(d.turn[turn])}<span class="places-turn-n">${n}</span></h3>
                ${sub ? `<p class="places-turn-sub">${sub}</p>` : ''}
            </div>`;
    },

    /** Wire the headings' actions (one listener on the list). */
    bindPlacesTurns(list: HTMLElement): void {
        list.addEventListener('click', (e) => {
            const act = (e.target as HTMLElement).closest<HTMLElement>('.places-turn-act');
            if (!act) return;
            if (act.dataset.act === 'waiting') { this.closePlacesManager(); this.openWaitingPlaces(); return; }
            if (act.dataset.act === 'run') {
                const url = this.placesRunLink();
                if (url) this.launchPlacesLink(url);
            }
        });
    },

    /** The preview of "Look up all" / "Check all" (§2), '' when closed. */
    placesBulkHtml(): string {
        const kind = placesView.bulk;
        if (!kind || !this.placesResearchContext().canResearch) return '';
        const d = strings.places.dialog;
        const ids = this.placesBulkPlaces(kind).map(([, id]) => id);
        const lines: { icon: string; tone: string; text: string }[] = [];
        let head: string;
        let go: string;
        let n: number;
        if (kind === 'look') {
            const p = bulkLookPreview(ids);
            n = p.total;
            head = d.bulkLookHead(n);
            go = researchBridgeActionLabel(d.bulkLookGo(n), 'places-queue');
            lines.push({ icon: PLACE_STATE_GLYPHS.queued, tone: 'research', text: d.bulkLook(p.queue, p.again) });
            if (p.skipConfirm) lines.push({ icon: '–', tone: 'faint', text: d.bulkSkipConfirm(p.skipConfirm) });
            if (p.skipResearch) lines.push({ icon: '–', tone: 'faint', text: d.bulkSkipResearch(p.skipResearch) });
        } else {
            const p = bulkCheckPreview(ids);
            n = p.total;
            head = d.bulkCheckHead(n);
            go = researchBridgeActionLabel(d.bulkCheckGo(n), 'places-check');
            if (p.first) lines.push({ icon: '!', tone: 'warn', text: d.bulkCheckFirst(p.first) });
            if (p.hand) lines.push({ icon: '✛', tone: 'muted', text: d.bulkCheckHand(p.hand) });
            if (p.skipConfirm) lines.push({ icon: '–', tone: 'faint', text: d.bulkSkipConfirm(p.skipConfirm) });
            if (p.skipResearch) lines.push({ icon: '–', tone: 'faint', text: d.bulkSkipResearch(p.skipResearch) });
        }
        return `
            <div class="places-bulk" role="group" data-bulk="${kind}" aria-label="${this.escapeHtml(head)}">
                <div class="places-bulk-headrow"><p class="places-bulk-head">${this.escapeHtml(head)}</p></div>
                <div class="places-bulk-lines">
                    ${lines.map(l => `<p class="places-bulk-line"><span class="places-bulk-icon" data-tone="${l.tone}" aria-hidden="true">${l.icon}</span><span>${this.escapeHtml(l.text)}</span></p>`).join('')}
                </div>
                <p class="places-bulk-note">${this.escapeHtml(d.bulkNote)}</p>
                <div class="places-bulk-buttons">
                    <button type="button" id="places-bulk-go" class="places-bulk-go"${n ? '' : ' disabled'}>${go}</button>
                    <button type="button" class="places-bulk-cancel secondary">${this.escapeHtml(strings.buttons.cancel)}</button>
                </div>
            </div>`;
    },

    /** Draw the chips' states and the preview again (a chip, the menu, a step). */
    refreshPlacesTop(): void {
        const modal = document.getElementById('places-modal');
        const top = modal?.querySelector<HTMLElement>('.places-top');
        if (!modal || !top) return;
        for (const chip of top.querySelectorAll<HTMLElement>('.places-chip')) {
            chip.setAttribute('aria-pressed', String(chip.dataset.filter === this.placesFilter.state));
        }
        const bulkHost = top.querySelector<HTMLElement>('.places-bulk-host');
        if (bulkHost) bulkHost.innerHTML = this.placesBulkHtml();
        // Looking up places off the map in the research: its rule (A6.5.2), "?" last in the preview's heading row.
        bulkHost?.querySelector('.places-bulk[data-bulk="look"] .places-bulk-headrow')?.append(helpMark('mapLookup'));
        this.bindPlacesTopDynamic(top);
    },

    /** Wire the summary row (chips, Select, ⋯ and its menu). */
    bindPlacesSummary(top: HTMLElement): void {
        for (const chip of top.querySelectorAll<HTMLButtonElement>('.places-chip')) {
            chip.onclick = () => {
                const f = chip.dataset.filter as PlaceStateFilter;
                this.placesFilter.state = this.placesFilter.state === f ? 'all' : f;
                placesView.bulk = null;
                this.setPlacesMenu(false);
                this.refreshPlacesTop();
                this.applyPlacesFilter();
            };
        }
        const select = top.querySelector<HTMLButtonElement>('.places-select-btn');
        if (select) select.onclick = () => this.setPlacesSelecting(!placesView.selecting);
        const more = top.querySelector<HTMLButtonElement>('.places-more-btn');
        if (more) more.onclick = (e) => {
            e.stopPropagation();
            this.setPlacesMenu(!placesView.menu);
        };
        for (const item of top.querySelectorAll<HTMLButtonElement>('.places-more-item')) {
            item.onclick = () => {
                this.setPlacesMenu(false);
                if (item.dataset.more === 'select') { this.setPlacesSelecting(true); return; }
                this.openPlacesBulk(item.dataset.bulk === 'check' ? 'check' : 'look');
            };
        }
        this.bindPlacesTopDynamic(top);
    },

    /** Wire the preview's buttons. */
    bindPlacesTopDynamic(top: HTMLElement): void {
        const go = top.querySelector<HTMLButtonElement>('.places-bulk-go');
        // "Queue N places": one working state from the click (B149), a second click queues nothing more.
        if (go) go.onclick = () => void runBusy(go, ctl => this.runPlacesBulk(ctl), { label: strings.busy.sending, timeoutMs: PLACES_STEP_MS });
        const cancel = top.querySelector<HTMLButtonElement>('.places-bulk-cancel');
        if (cancel) cancel.onclick = () => { placesView.bulk = null; this.refreshPlacesTop(); };
    },

    setPlacesMenu(open: boolean): void {
        placesView.menu = open;
        const modal = document.getElementById('places-modal');
        const menu = modal?.querySelector<HTMLElement>('.places-more');
        if (menu) menu.hidden = !open;
        modal?.querySelector('.places-more-btn')?.setAttribute('aria-expanded', String(open));
        if (open) menu?.querySelector<HTMLButtonElement>('.places-more-item:not([disabled])')?.focus();
    },

    openPlacesBulk(kind: 'look' | 'check'): void {
        // A large tree's places are still being read: the preview opens with them.
        if (placesReading.now) { placesReading.now.after.push(() => this.openPlacesBulk(kind)); return; }
        placesView.bulk = kind;
        this.refreshPlacesTop();
        document.querySelector<HTMLButtonElement>('#places-modal .places-bulk-go:not([disabled])')?.focus();
    },

    /** "Queue N places" in the preview: the places it counts, off the map or to check. */
    async runPlacesBulk(ctl?: BusyCtl): Promise<void> {
        const kind = placesView.bulk;
        if (!kind) return;
        const keys = this.placesBulkPlaces(kind).filter(([, id]) => bulkTakes(id, kind)).map(([k]) => k);
        const forms = formOfEach(keys);
        if (!forms.length) return;
        // The very places of the preview, never `all`: that is the whole tree, also with "This view" chosen.
        const body: PlacesIdentifyBody = kind === 'look'
            ? { do: 'queue', forms }
            : { do: 'queue', forms, check: true, ...this.placeCheckFlags(keys, forms) };
        const ok = await this.sendPlacesIdentify(body, keys, kind === 'check', ctl);
        if (ok) placesView.bulk = null;
        this.refreshPlacesTop();
    },

    // ==================== RESEARCH STEPS ====================

    /** The app's check marks of the places, as the bridge's `flags` (by the forms sent). */
    placeCheckFlags(keys: readonly string[], sent: readonly string[]): { flags?: Record<string, PlaceCheckFlag> } {
        const flags: Record<string, PlaceCheckFlag> = {};
        const going = new Set(sent);
        for (const k of keys) {
            const flag = placeCheckFlag(placesView.ids.get(k)?.checks);
            if (flag) for (const form of formsOf([k])) if (going.has(form)) flags[form] = flag;
        }
        return Object.keys(flags).length ? { flags } : {};
    },

    /** Look up / Check for these places (a row, or the selection); `ctl`: a refusal is said at its element. */
    async queuePlaces(keys: readonly string[], check: boolean, ctl?: BusyCtl): Promise<boolean> {
        if (!document.getElementById('places-modal')) this.preparePlacesOutside(keys);
        const take = keys.filter(k => { const id = placesView.ids.get(k); return !!id && (check ? canCheck(id) : canLookUp(id)); });
        const forms = formOfEach(take);
        if (!forms.length) return false;
        const body: PlacesIdentifyBody = check
            ? { do: 'queue', forms, check: true, ...this.placeCheckFlags(take, forms) }
            : { do: 'queue', forms };
        return this.sendPlacesIdentify(body, take, check, ctl);
    },

    /**
     * Look up / Check from a button that has no state of its own yet (the selection bar, the map's bubble, a
     * notice on the map): working from the click until the bridge answers, a refusal said under it, a second
     * click queues nothing more (B150).
     */
    async queuePlacesFrom(el: HTMLElement | null, keys: readonly string[], check: boolean): Promise<void> {
        if (!el) { await this.queuePlaces(keys, check); return; }
        await runBusy(el, async ctl => { await this.queuePlaces(keys, check, ctl); }, { label: strings.busy.sending, timeoutMs: PLACES_STEP_MS });
    },

    /**
     * A step of the research from the map or the person card: the places' texts and states
     * from the whole tree, as the dialog would have them.
     */
    preparePlacesOutside(keys: readonly string[]): void {
        const all = treePlaces();
        placesView.usages = new Map(keys.flatMap(k => { const u = all.get(k); return u ? [[k, u] as const] : []; }));
        this.computePlaceIdentities(placesView.usages.keys());
    },

    /** "Remove from the queue" from outside the dialog: every text of the place. */
    async unqueuePlace(key: string, ctl?: BusyCtl): Promise<void> {
        const forms = [...(treePlaces().get(key)?.variants.keys() ?? [])];
        await this.unqueuePlaceForms(forms, [key], { ctl });
    },

    /**
     * Send a queueing step; on success the toast with its Undo (taking out of
     * the queue what this step put there) and a second line with what was
     * skipped. A refusal says why; nothing changes then and a selection stays.
     */
    async sendPlacesIdentify(body: PlacesIdentifyBody, keys: readonly string[], check: boolean, ctl?: BusyCtl): Promise<boolean> {
        const ctx = this.placesResearchContext();
        if (!ctx.canResearch || !ctx.base && !ctx.viaMain) return false;
        const formsOfKey = new Map(keys.map(k => [k, formsOf([k])] as const));
        const res = await this.placesIdentifyWrite(ctx, body);
        if (!res.ok) {
            if (ctl) ctl.end(this.placesRefusalEnd(res, () => void this.sendPlacesIdentify(body, keys, check)));
            else this.showPlacesRefusal(res);
            // A gateway that keeps these steps on the computer: they go from what is drawn, step 2 says where they are.
            if (placesStepsRefused()) {
                if (placesView.selecting) this.setPlacesSelecting(false);
                this.redrawPlacesKeepingSearch();
                this.placesLiveChanged();
            }
            return false;
        }
        const skippedForms = new Set(res.skipped.map(s => s.form));
        const r = strings.places.research;
        const main = res.queued > 0 ? (check ? r.checked(res.queued) : r.queued(res.queued)) : '';
        const sub = this.placesSkippedText(res);
        // The answer of a busy research may come with another tree open: said, nothing of this tree touched.
        if (this.placesResearchContext().researchId !== ctx.researchId) {
            if (main || sub) this.showToast(sub || main, TOAST_MS, sub && main ? { title: main } : {});
            return true;
        }
        const sent = body.forms ? new Set(body.forms) : null;
        const queuedKeys = keys.filter(k => (formsOfKey.get(k) ?? []).some(f => !skippedForms.has(f) && (!sent || sent.has(f))));
        for (const k of queuedKeys) placesView.queuedLocal.add(k);
        const undoForms = [...new Set(queuedKeys.flatMap(k => formsOfKey.get(k) ?? []))].filter(f => !skippedForms.has(f) && (!sent || sent.has(f)));
        if (placesView.selecting) this.setPlacesSelecting(false);
        this.redrawPlacesKeepingSearch();
        this.placesLiveChanged();
        if (main) {
            this.showToast(sub || main, TOAST_MS, {
                ...(sub ? { title: main } : {}),
                // Undo works in the toast (B152): "Undoing…", then its end there.
                ...(undoForms.length ? { action: { label: r.undo, run: () => this.unqueuePlaceForms(undoForms, queuedKeys, { inToast: true }),
                    work: { label: strings.busy.reverting, timeoutMs: PLACES_UNQUEUE_MS } } } : {}),
            });
        } else if (sub) {
            this.showToast(sub, TOAST_MS);
        }
        // A read after the step (one on its way may have been answered before it).
        void this.refreshPlacesLive(0, true);
        return true;
    },

    /**
     * A step written to the research's bridge: this window's own, or in a satellite (no bridge address) through
     * the main window's bridge, its reply as the bridge gave it (no answer in time: as a bridge that did not answer).
     */
    async placesIdentifyWrite(ctx: PlacesResearchContext, body: PlacesIdentifyBody): Promise<PlacesIdentifyResult> {
        // More places than one request takes: one after another, counted together.
        const max = PLACES_BRIDGE_LIMITS.request;
        if (body.forms && body.forms.length > max) {
            const first = await this.placesIdentifyWrite(ctx, { ...body, forms: body.forms.slice(0, max) });
            if (!first.ok) return first;
            const rest = await this.placesIdentifyWrite(ctx, { ...body, forms: body.forms.slice(max) });
            return rest.ok ? { ...rest, queued: first.queued + rest.queued, skipped: [...first.skipped, ...rest.skipped] } : first;
        }
        if (ctx.viaMain) {
            const main = satResearchForward();
            return main ? relayedIdentify(await relayBridgeWrite(main, PLACES_QUEUE_ACTION, { body })) : NO_ANSWER;
        }
        return ctx.base ? postPlacesIdentify(ctx.base, body, ctx.features, ctx.linkCheck ?? undefined) : NO_ANSWER;
    },

    /**
     * A satellite's step written through this (the main) window's bridge: the bridge's reply goes back to it; this
     * window's map, Places and person card read the new states. Null: no bridge here (the satellite hears no answer).
     */
    async placesIdentifyHere(body: PlacesIdentifyBody): Promise<PlacesIdentifyResult | null> {
        const ctx = this.placesResearchContext();
        if (ctx.viaMain || !ctx.canResearch || !ctx.base) return null;
        const res = await postPlacesIdentify(ctx.base, body, ctx.features, ctx.linkCheck ?? undefined);
        if (res.ok) void this.refreshPlacesLive(0, true);
        return res;
    },

    /** The research's places read through this (the main) window's bridge for a satellite (null: no bridge here). */
    async placesLiveHere(rev?: string): Promise<PlacesReadResult | null> {
        const ctx = this.placesResearchContext();
        if (ctx.viaMain || !ctx.base || !ctx.features.includes(PLACES_IDENTIFY_FEATURE)) return null;
        return fetchBridgePlaces(ctx.base, rev ? { rev } : {});
    },

    /** The skipped places of a reply, in one line ('' none). */
    placesSkippedText(res: PlacesIdentifyOk): string {
        const r = strings.places.research;
        const n = (whys: readonly string[]): number => res.skipped.filter(s => whys.includes(s.why)).length;
        const hand = n(['manual']);
        const queued = n(['queued', 'running']);
        const identified = n(['identified']);
        const other = n(['unknown']);
        return [
            hand ? r.skipHand(hand) : '', queued ? r.skipQueued(queued) : '',
            identified ? r.skipIdentified(identified) : '', other ? strings.places.dialog.skipped(other) : '',
        ].filter(Boolean).join(' ');
    },

    /** Why a step did not go, as a toast; a place changed meanwhile reads the places again. */
    showPlacesRefusal(res: PlacesWriteRefusal): void {
        const r = strings.places.research;
        const text = this.placesRefusalText(res);
        const link = res.code === 'link' ? res.link : undefined;
        this.showToast(text, TOAST_MS, link ? { action: { label: r.runNow, run: () => this.launchPlacesLink(link), ...researchLinkFlags(link) } } : {});
    },

    /** Why a step did not go, as the end of its element's working state (§4): the sentence, Try again where it helps. */
    placesRefusalEnd(res: PlacesWriteRefusal, retry: () => void): Extract<BusyEnd, { ok: false }> {
        const r = strings.places.research;
        const text = this.placesRefusalText(res);
        const link = res.code === 'link' ? res.link : undefined;
        const again = !placesStepsRefused() && (res.code === 'busy' || res.code === 'network' || res.code === 'locked' || res.code === 'unknown');
        return {
            ok: false, kind: res.code === 'busy' ? 'busy' : res.code === 'network' ? 'offline' : 'error', text,
            ...(again ? { retry } : {}),
            ...(link ? { alt: { label: r.runNow, run: () => this.launchPlacesLink(link), ...researchLinkFlags(link) } } : {}),
        };
    },

    /** The words of a refused step (a place changed meanwhile reads the places again). */
    placesRefusalText(res: PlacesWriteRefusal): string {
        if (placesStepsRefused()) return strings.device.onlyComputer;
        const r = strings.places.research;
        let text: string;
        switch (res.code) {
            case 'busy': text = r.errBusy; break;
            case 'locked': text = r.errLocked; break;
            case 'archive': text = houseRefusalReason(res) || r.errArchive; break;
            case 'network': text = r.errNetwork; break;
            case 'later': text = r.errUndoLater; break;
            case 'changed': text = r.errChanged; void this.refreshPlacesLive(0, true); break;
            default: text = writeRefusedText(res, held => this.researchWriteHeldText(held, false).toast, r.errFailed);
        }
        return text;
    },

    /**
     * Take these forms out of the research's queue (a step's Undo, or "Remove from the queue"). `ctl`: its
     * element's working state takes a refusal (§4); `inToast`: the toast's Undo (B152), its end given back to it.
     */
    async unqueuePlaceForms(forms: readonly string[], keys: readonly string[],
        opts: { ctl?: BusyCtl; inToast?: boolean } = {}): Promise<ToastWorkEnd | undefined> {
        const ctx = this.placesResearchContext();
        if (!ctx.canResearch || !ctx.base && !ctx.viaMain || !forms.length) return undefined;
        const res = await this.placesIdentifyWrite(ctx, { do: 'cancel', forms });
        if (!res.ok) {
            if (opts.inToast) return { ok: false, text: this.placesRefusalText(res), retry: res.code !== 'link' && res.code !== 'archive' };
            if (opts.ctl) opts.ctl.end(this.placesRefusalEnd(res, () => void this.unqueuePlaceForms(forms, keys)));
            else this.showPlacesRefusal(res);
            return undefined;
        }
        for (const k of keys) placesView.queuedLocal.delete(k);
        if (opts.inToast) {
            // The toast says its end at once; the places are read again after it.
            void this.refreshPlacesLive(0, true).then(() => { this.redrawPlacesKeepingSearch(); this.placesLiveChanged(); });
            return { ok: true, text: strings.places.research.unqueued };
        }
        this.showToast(strings.places.research.unqueued, TOAST_MS);
        await this.refreshPlacesLive(0, true);
        this.redrawPlacesKeepingSearch();
        this.placesLiveChanged();
        return undefined;
    },

    /** "Keep" on a check mark: the location stays and the mark goes until the location changes (undoable). */
    keepPlaceLocation(key: string): void {
        const geo = DataManager.getData().places?.[key];
        if (!geo) return;
        DataManager.setPlaceGeos(new Map([[key, { ...geo, keptAt: placeGeoHash(geo) }]]), strings.places.dialog.kept);
        placesView.why.delete(key);
        this.refreshPlacesManager();
    },

    // ==================== WHY HERE ====================

    /** The rows of "Why here" for a place, as HTML. */
    placeWhyHtml(key: string): string {
        const id = placesView.ids.get(key);
        if (!id) return '';
        const lang = getCurrentLanguage();
        const geo = DataManager.getData().places?.[key];
        return placeWhyRows(id, geo, lang).map(row => {
            let value: string;
            if (row.origin) {
                const date = row.at ? ` <span class="place-why-date">${this.escapeHtml(formatPlaceDate(row.at, lang))}</span>` : '';
                value = `${placeOriginBadge(row.origin, lang, row.origin === 'research' ? row.at : undefined)}${row.origin === 'research' ? '' : date}`;
            } else if (row.url) {
                value = `${this.escapeHtml(row.text)} <a class="place-why-link" href="${this.escapeHtml(row.url)}" target="_blank" rel="noopener noreferrer" aria-label="${this.escapeHtml(strings.places.dialog.dSourceOpen)}"><span aria-hidden="true">↗</span></a>`;
            } else {
                value = this.escapeHtml(row.text);
            }
            return `<span class="place-why-k">${this.escapeHtml(row.label)}</span><span class="place-why-v"${row.tone ? ` data-tone="${row.tone}"` : ''} data-kind="${row.kind}">${value}</span>`;
        }).join('');
    },

    /** Open or close a row's "Why here". */
    togglePlaceWhy(row: HTMLElement, key: string): void {
        const panel = row.querySelector<HTMLElement>('.place-why');
        if (!panel) return;
        const open = panel.hidden;
        if (open) { placesView.why.add(key); panel.innerHTML = this.placeWhyHtml(key); } else placesView.why.delete(key);
        panel.hidden = !open;
        const d = strings.places.dialog;
        for (const t of row.querySelectorAll<HTMLElement>(':scope > .place-line .place-why-toggle')) {
            t.setAttribute('aria-expanded', String(open));
            t.textContent = open ? d.hide : `${d.why} ▾`;
        }
    },

    // ==================== SELECTION ====================

    /** Select / Done: the checkboxes and the selection bar in place of the footer. */
    setPlacesSelecting(on: boolean): void {
        if (on && !this.placesResearchContext().canResearch) return;
        placesView.selecting = on;
        if (!on) placesView.selected = new Set();
        const modal = document.getElementById('places-modal');
        if (!modal) return;
        modal.querySelector('.places-modal')?.classList.toggle('is-selecting', on);
        const btn = modal.querySelector<HTMLElement>('.places-select-btn');
        if (btn) {
            btn.setAttribute('aria-pressed', String(on));
            btn.textContent = on ? strings.places.dialog.selectDone : strings.places.dialog.select;
        }
        const footer = modal.querySelector<HTMLElement>('.places-footer');
        const bar = modal.querySelector<HTMLElement>('.places-selbar');
        if (footer) footer.hidden = on;
        if (bar) bar.hidden = !on;
        this.refreshPlacesSelection();
    },

    /** Select or unselect places (a row, or a group with its houses). */
    setPlacesSelected(keys: readonly string[], on: boolean): void {
        for (const k of keys) {
            if (on) placesView.selected.add(k);
            else placesView.selected.delete(k);
        }
        this.refreshPlacesSelection();
    },

    /** The places a checkbox stands for: a group head takes the group's houses too. */
    placeSelectKeys(box: HTMLElement): string[] {
        const group = box.closest<HTMLElement>('.place-group');
        const row = box.closest<HTMLElement>('.place-row[data-key]');
        const isHead = !!group && (!row || row.classList.contains('place-group-head'));
        if (!isHead) return row?.dataset.key ? [row.dataset.key] : [];
        return [...group!.querySelectorAll<HTMLElement>('.place-group-head[data-key], .place-row-sub[data-key]')]
            .map(r => r.dataset.key ?? '').filter(Boolean);
    },

    /** The checkboxes' states and the selection bar's counts. */
    refreshPlacesSelection(): void {
        const modal = document.getElementById('places-modal');
        if (!modal) return;
        for (const box of modal.querySelectorAll<HTMLElement>('.place-select')) {
            const keys = this.placeSelectKeys(box);
            box.setAttribute('aria-checked', groupCheckState(keys.map(k => placesView.selected.has(k))));
        }
        const bar = modal.querySelector<HTMLElement>('.places-selbar');
        if (!bar) return;
        const d = strings.places.dialog;
        const n = selectionCounts([...placesView.selected].map(k => placesView.ids.get(k)).filter((x): x is PlaceIdentity => !!x));
        (bar.querySelector('.places-selbar-count') as HTMLElement).textContent = d.selected(placesView.selected.size);
        const look = bar.querySelector<HTMLButtonElement>('.places-selbar-look')!;
        const check = bar.querySelector<HTMLButtonElement>('.places-selbar-check')!;
        look.innerHTML = researchBridgeActionLabel(d.lookSelected(n.look), 'places-queue');
        check.innerHTML = researchBridgeActionLabel(d.checkSelected(n.check), 'places-check');
        look.disabled = n.look === 0;
        check.disabled = n.check === 0;
    },

    /** The selection bar's HTML (hidden until Select). */
    placesSelbarHtml(): string {
        const d = strings.places.dialog;
        return `
            <div class="places-selbar" role="group" aria-label="${this.escapeHtml(d.select)}"${placesView.selecting ? '' : ' hidden'}>
                <span class="places-selbar-count" aria-live="polite"></span>
                <button type="button" class="places-selbar-look"></button>
                <button type="button" class="places-selbar-check"></button>
                <button type="button" class="places-selbar-clear">${this.escapeHtml(d.clearSelection)}</button>
            </div>`;
    },

    /** Wire the checkboxes, the long press and the selection bar. */
    bindPlacesSelection(modal: HTMLElement): void {
        const list = modal.querySelector<HTMLElement>('.places-list');
        if (list) {
            list.addEventListener('click', (e) => {
                const box = (e.target as HTMLElement).closest<HTMLElement>('.place-select');
                if (!box) return;
                const keys = this.placeSelectKeys(box);
                this.setPlacesSelected(keys, box.getAttribute('aria-checked') !== 'true');
            });
            this.bindPlacesLongPress(list);
        }
        const bar = modal.querySelector<HTMLElement>('.places-selbar');
        if (!bar) return;
        const look = bar.querySelector<HTMLButtonElement>('.places-selbar-look')!;
        const check = bar.querySelector<HTMLButtonElement>('.places-selbar-check')!;
        look.onclick = () => void this.queuePlacesFrom(look, [...placesView.selected], false);
        check.onclick = () => void this.queuePlacesFrom(check, [...placesView.selected], true);
        (bar.querySelector('.places-selbar-clear') as HTMLButtonElement).onclick = () => this.setPlacesSelecting(false);
        this.setPlacesSelecting(placesView.selecting);
    },

    /** A long press on a row (touch) starts the selection with that row. */
    bindPlacesLongPress(list: HTMLElement): void {
        let timer: number | null = null;
        let start: { x: number; y: number } | null = null;
        const stop = (): void => { if (timer !== null) clearTimeout(timer); timer = null; start = null; };
        list.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'touch' || placesView.selecting || !this.placesResearchContext().canResearch) return;
            const target = e.target as HTMLElement;
            if (target.closest('button, a, input, select, textarea, label')) return;
            const row = target.closest<HTMLElement>('.place-row[data-key]');
            if (!row) return;
            start = { x: e.clientX, y: e.clientY };
            timer = window.setTimeout(() => {
                timer = null;
                this.setPlacesSelecting(true);
                const box = row.querySelector<HTMLElement>(':scope > .place-line .place-select');
                this.setPlacesSelected(box ? this.placeSelectKeys(box) : [row.dataset.key ?? ''], true);
            }, LONG_PRESS_MS);
        });
        list.addEventListener('pointermove', (e) => {
            if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) stop();
        });
        for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) list.addEventListener(ev, stop);
    },

    /** Escape in the Places dialog: the menu, the preview, the selection — one at a time. */
    placesEscape(): boolean {
        if (!document.getElementById('places-modal')) return false;
        if (placesView.menu) { this.setPlacesMenu(false); return true; }
        if (placesView.bulk) { placesView.bulk = null; this.refreshPlacesTop(); return true; }
        if (placesView.selecting) { this.setPlacesSelecting(false); return true; }
        return false;
    },
});
