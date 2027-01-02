/**
 * A place of a fact on the person card (spec 034 §8, DEV mista-dohledani §7):
 * without a location its small state badge after the name in the life
 * timeline; with one only a muted mark of who gave it (and "! suspicious"
 * before it for a location to check). The place menu a badge opens — a
 * popover by the place (300 px), a bottom sheet on a phone — offers
 * place-actions.ts' placeMenu (by state and by where the research is); the
 * name of a place with a location still opens the map.
 */

import { timelineHeld, treeSpellings } from '../tree-held.js';
import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { placeKey } from '../places.js';
import { placeStateBadge, placeOriginText, PLACE_ORIGIN_GLYPHS, type PlaceIdentity } from '../place-identity.js';
import { placeMenu, placeMenuBadge, type PlaceMenuAction } from '../place-actions.js';
import { MQ_MOBILE } from '../breakpoints.js';
import { uiModule } from './module.js';
import { PLACES_STEP_MS, PLACES_UNQUEUE_MS } from './places-identify-ui.js';
import { runBusy, type BusyCtl } from './busy.js';
import { researchBridgeActionLabel } from './research-open-mark.js';

/** A place of the open card's timeline: the map point it is drawn as, its location, its state. */
interface LifePlace {
    key: string;
    hasGeo: boolean;
    id?: PlaceIdentity;
}

/** The places of the timeline as last drawn (placeKey → state); null: worked out per place. */
let lifePlaces: Map<string, LifePlace> | null = null;

/** How old the research's places may be when a card opens before it reads them again. */
const LIVE_MAX_AGE_MS = 15000;

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const placeMenuMethods = uiModule({
    /**
     * Before the timeline is drawn: its places with their states and sources
     * (a spelling joined to a place on the map counts as located, with that
     * place's state), and the research's places read when they are older
     * than a moment.
     */
    prepareLifelinePlaces(places: readonly (string | undefined)[]): void {
        const data = DataManager.getData();
        const keys = [...new Set(places.filter((p): p is string => !!p?.trim()).map(p => placeKey(p)))];
        const own = (k: string): boolean => !!data.places?.[k];
        if (!timelineHeld()) {
            // A large tree not read yet: the rows stand with what the places themselves say, their states come after.
            lifePlaces = new Map(keys.map(k => [k, { key: k, hasGeo: own(k) }]));
            return;
        }
        const keyOf: ReadonlyMap<string, string> = keys.some(k => !own(k)) ? treeSpellings() : new Map<string, string>();
        const points = [...new Set(keys.map(k => keyOf.get(k) ?? k))];
        const ids = points.length ? this.placeIdentitiesNow(points) : new Map<string, PlaceIdentity>();
        lifePlaces = new Map(keys.map(k => {
            const point = keyOf.get(k) ?? k;
            return [k, { key: point, hasGeo: own(point), id: ids.get(point) }];
        }));
        if (points.some(k => !own(k))) void this.refreshPlacesLive(LIVE_MAX_AGE_MS);
    },

    /** A place of the timeline as drawn (worked out on its own when it was not prepared). */
    lifelinePlace(place: string): LifePlace {
        const key = placeKey(place);
        const known = lifePlaces?.get(key);
        if (known) return known;
        return { key, hasGeo: !!DataManager.getData().places?.[key] };
    },

    /**
     * What follows a place's name in the timeline (§7): without a location its small state badge; with one the
     * muted mark of its source (none for an unknown source), "! suspicious" before it for a location to check —
     * a button that opens the place menu (a plain badge in a locked tree). '' for nothing.
     */
    lifelinePlaceBadge(place: string): string {
        const info = this.lifelinePlace(place);
        const id = info.id;
        if (!id) return '';
        const lang = getCurrentLanguage();
        if (!info.hasGeo) return placeMenuBadge(id) ? placeStateBadge(id, lang, { small: true, className: 'pm-place-badge' }) : '';
        const glyph = id.origin ? PLACE_ORIGIN_GLYPHS[id.origin] : '';
        const word = id.origin ? placeOriginText(id.origin, lang, id.state === 'verified' ? undefined : id.at) : '';
        const mark = glyph ? `<span class="pm-place-origin" data-origin="${id.origin}" role="img" aria-label="${esc(word)}" title="${esc(word)}">${glyph}</span>` : '';
        if (id.state !== 'check') return mark;
        const badge = placeStateBadge(id, lang, { small: true, className: 'pm-place-badge' });
        const check = DataManager.isTreeLocked() ? badge
            : `<button type="button" class="pm-place-menu-btn" data-place="${esc(place)}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(strings.places.menu.label(place))}">${badge}</button>`;
        return mark ? `${check} ${mark}` : check;
    },

    /** The research's places changed: an open card redraws its places' badges (not under an open menu). */
    refreshPersonPlaceStates(): void {
        const modal = document.getElementById('person-modal');
        if (!this.currentId || !modal?.classList.contains('active')) return;
        if (document.querySelector('.place-menu')) return;
        if (!document.querySelector('#pm-lifeline-body .pm-place-badge, #pm-lifeline-body .pm-lifeline-link.is-place')) return;
        this.renderPersonLifeline(this.currentId, true);
    },

    /**
     * The place menu (§7) of a place without a location or of a location to check: by its state, by the place on
     * the card; a phone opens it as a sheet. Its head says the place's state and source; the research's steps only
     * where they go from here, else one sentence of where they go (§9). Without a state to show (an older tree read),
     * the Places dialog on the place as before.
     */
    openPlaceMenu(place: string, anchor: HTMLElement): void {
        if (anchor.getAttribute('aria-expanded') === 'true') { this.closeLifelineHistoryPopups(); return; }
        this.closeLifelineHistoryPopups();
        const info = this.lifelinePlace(place);
        const id = info.id;
        if (!id || !placeMenuBadge(id)) {
            this.leavePersonModalThen(() => this.showPlacesManager(info.key, undefined, 'tree'));
            return;
        }
        const lang = getCurrentLanguage();
        // The row's event at a house of the tree (spec 030 §5): its history in the menu.
        const houseId = anchor.closest('.pm-lifeline-row')?.querySelector<HTMLElement>('.pm-house-link')?.dataset.house;
        const access = this.placesResearchContext().stepAccess;
        const menu = placeMenu(id, access, !!houseId && !!this.treeHouseOf(houseId));
        const s = strings.places;
        // One verb per way (§4); the research's steps carry the AI badge alone (the agent's work through the bridge).
        const labels: Record<Exclude<PlaceMenuAction, 'house'>, string> = {
            answer: esc(s.dialog.answer), find: esc(strings.map.findOnMap),
            look: researchBridgeActionLabel(s.research.look, 'places-queue'),
            lookAgain: researchBridgeActionLabel(s.research.lookAgain, 'places-queue'),
            check: researchBridgeActionLabel(s.research.check, 'places-check'),
            unqueue: esc(s.research.unqueue), places: esc(s.menu.openPlaces), show: esc(s.dialog.showOnMap),
            keep: esc(s.dialog.keep), change: esc(s.dialog.change), hand: `<span aria-hidden="true">✛</span> ${esc(s.dialog.hand)}`,
        };
        const why = id.state === 'undet' && id.why ? `<span class="place-menu-why">${esc(id.why)}</span>` : '';
        const head = `<div class="place-menu-head" role="presentation"><strong class="place-menu-name">${esc(place)}</strong>`
            + `<span class="place-menu-state" data-state="${id.state}">${placeStateBadge(id, lang, { small: true, origin: true })}</span>${why}</div>`;
        const items = menu.items.map(it => it.action === 'house' ? (houseId ? this.placeMenuHouseHtml(houseId) : '')
            : `<button type="button" role="menuitem" class="place-menu-item${it.primary ? ' is-primary' : ''}${it.research ? ' is-research' : ''}" data-action="${it.action}">`
            + `${labels[it.action]}</button>`).join('');
        // The research here, not running (spec 172 §5): the mark "Research off" instead of where its steps go.
        const noteText = menu.note ? this.placesResearchNote(access) : '';
        const note = menu.note && access === 'off'
            ? `<p class="place-menu-note place-menu-badge">${this.researchLiveBadgeSlotHtml(DataManager.getCurrentTreeId() ?? '', s.dialog.researchOffWhy)}</p>`
            : noteText ? `<p class="place-menu-note">${esc(noteText)}</p>` : '';
        const label = s.menu.label(place);
        const run = (action: PlaceMenuAction, item?: HTMLElement): void => this.runPlaceMenu(action, info.key, id, item, anchor);

        if (window.matchMedia(MQ_MOBILE).matches) {
            const sheet = this.showLifelineHistorySheet('place-menu place-menu-sheet', 'menu', label,
                `${head}<div class="bottom-sheet-items">${items}</div>${note}`);
            sheet.addEventListener('click', (e) => {
                const row = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
                if (!row) return;
                this.hideBottomSheet();
                run(row.dataset.action as PlaceMenuAction, row);
            });
            sheet.addEventListener('keydown', (e) => placeMenuKeys(e, sheet));
            sheet.querySelector<HTMLElement>('[data-action]')?.focus({ preventScroll: true });
            return;
        }

        const el = document.createElement('div');
        el.className = 'pm-lifeline-hmenu place-menu';
        el.setAttribute('role', 'menu');
        el.setAttribute('aria-label', label);
        el.innerHTML = head + items + note;
        el.addEventListener('click', (e) => {
            const row = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
            if (!row) return;
            e.stopPropagation();
            this.closeLifelineHistoryPopups();
            run(row.dataset.action as PlaceMenuAction, row);
        });
        this.openLifelineHistoryPopup(el, anchor, (e) => placeMenuKeys(e, el));
        el.querySelector<HTMLElement>('[data-action]')?.focus();
    },

    /** One step of the place menu. */
    /**
     * `item`: the menu's item (the menu closes); `anchor`: the place it opened from, which takes the step's
     * working state and a refusal's sentence (§4, B158).
     */
    runPlaceMenu(action: PlaceMenuAction, key: string, id: PlaceIdentity, item?: HTMLElement, anchor?: HTMLElement): void {
        const step = (fn: (ctl?: BusyCtl) => Promise<unknown>, timeoutMs: number): void => {
            if (!item) { void fn(); return; }
            void runBusy(item, async ctl => { await fn(ctl); }, { label: strings.busy.sending, timeoutMs, ...(anchor ? { rowOf: anchor } : {}) });
        };
        switch (action) {
            case 'answer':
                this.leavePersonModalThen(() => this.openWaitingPlaces(id.waitingId));
                return;
            case 'find':
                // Find on the map: the row opened and its search run at once (§7).
                this.leavePersonModalThen(() => this.showPlacesManager(key, undefined, 'tree', { run: true }));
                return;
            case 'places':
                this.leavePersonModalThen(() => this.showPlacesManager(key, undefined, 'tree',
                    { focus: id.state === 'undet' || id.state === 'check' ? 'why' : 'row' }));
                return;
            case 'hand':
                // Place by hand: the row's map with the cross, at once.
                this.leavePersonModalThen(() => this.showPlacesManager(key, undefined, 'tree', { focus: 'hand' }));
                return;
            case 'change':
                // Change location: the row's search open for another name.
                this.leavePersonModalThen(() => this.showPlacesManager(key, undefined, 'tree', { focus: 'search' }));
                return;
            case 'show':
                this.leavePersonModalThen(() => this.showPlaceOnMap(key));
                return;
            case 'keep':
                // The location stays and the "!" goes until the location changes (undoable); the timeline says it at once.
                this.keepPlaceLocation(key);
                this.showToast(strings.places.dialog.kept);
                if (this.currentId) this.renderPersonLifeline(this.currentId, true);
                return;
            case 'check':
                step(ctl => this.queuePlaces([key], true, ctl), PLACES_STEP_MS);
                return;
            case 'look':
            case 'lookAgain':
                step(ctl => this.queuePlaces([key], false, ctl), PLACES_STEP_MS);
                return;
            case 'unqueue':
                step(ctl => this.unqueuePlace(key, ctl), PLACES_UNQUEUE_MS);
                return;
            case 'house': {
                const house = item?.dataset.house;
                if (house) this.leavePersonModalThen(() => this.openHouse(house));
                return;
            }
        }
    },
});

/** ↑ / ↓ (and Home / End) over the menu's items. */
function placeMenuKeys(e: KeyboardEvent, menu: HTMLElement): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const rows = [...menu.querySelectorAll<HTMLElement>('[data-action]')];
    if (!rows.length) return;
    e.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
        : e.key === 'ArrowDown' ? (at + 1) % rows.length : (at - 1 + rows.length) % rows.length;
    rows[next].focus();
}
