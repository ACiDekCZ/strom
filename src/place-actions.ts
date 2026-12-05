/**
 * What the map and the person card offer for a place (spec 034 §7, §8):
 * the map bar's actions before and after the map's own lookup, the
 * bubble's research blocks, the person card's place menu by state.
 *
 * Pure: the UI (ui/map-ui.ts, ui/person-modal.ts) draws what these say.
 */

import { placeSureText, type PlaceIdentity } from './place-identity.js';
import type { PlacesResearchAccess } from './places-bridge.js';
import type { Language } from './strings.js';
import type { PlaceGeo } from './types.js';
import { canCheck, hasWhyHere } from './places-dialog.js';

// ==================== MAP BAR ====================

export type MapBarAction = 'geocode' | 'research' | 'confirm' | 'places';

export interface MapBarInput {
    /** Places on the map now. */
    shown: number;
    /** Places in scope without a location. */
    missing: number;
    /** Of those, the map's own lookup asked and found nothing. */
    missingTried: number;
    access: PlacesResearchAccess;
    /** Places the research waits to have confirmed. */
    confirm: number;
    /**
     * Of the places without a location, those the research could look up (no
     * location or not identified; not queued, worked on or waiting for an answer).
     */
    look: number;
}

export interface MapBarState {
    /** The map's lookup ran and every place still missing is one it did not find. */
    after: boolean;
    /** At most three, in this order. */
    actions: MapBarAction[];
}

/**
 * The places the map's bulk "Find N places on the map" takes: those without a
 * location the map has not looked up yet. One it did not find (D2, `placesMissed`)
 * is a person's step (Search differently, Place by hand) or the research's, never
 * asked again in bulk; N counts without it.
 */
export function mapPlacesToFind<T extends { key: string }>(missing: readonly T[], missed: Readonly<Record<string, unknown>> | undefined): T[] {
    return missed ? missing.filter(p => !missed[p.key]) : [...missing];
}

/**
 * The bar's actions. Before the map's lookup: look them up on the map, in the
 * research (spec 058) and Places. After it, with places it did not find: Look
 * up in the research, "? N to confirm", Places. The research's step stands
 * with any research that has places to look up; where its steps do not go
 * (another computer, a phone, an older research) it says where they go.
 */
export function mapBarState(i: MapBarInput): MapBarState {
    const after = i.missing > 0 && i.missingTried >= i.missing;
    const research = i.access !== 'none' && i.look > 0;
    if (!after) return { after, actions: i.missing > 0 ? ['geocode', ...(research ? ['research' as const] : []), 'places'] : ['places'] };
    const actions: MapBarAction[] = [];
    if (research) actions.push('research');
    if (i.access !== 'none' && i.confirm > 0) actions.push('confirm');
    actions.push('places');
    return { after, actions };
}

// ==================== MAP BUBBLE ====================

export interface MapBubbleResearch {
    /** The ochre block: the check's reason with Keep and Change. */
    check: boolean;
    /** Check in the research. */
    checkResearch: boolean;
    /** "Why here ›": every located place, whoever gave the location (§6). */
    whyHere: boolean;
    /**
     * The sentence of how sure the location is, by its source (§1, §6); null for the research's own
     * locations (the caller says the research's why) and for a place without a location.
     */
    sure: string | null;
    /** "Check in the research works on the computer with the research." instead of the step. */
    note: boolean;
}

/** What the bubble of a located place adds to its people (§7); `geo`: its location in the tree (a kept check). */
export function mapBubbleResearch(id: PlaceIdentity, access: PlacesResearchAccess, lang: Language, geo?: PlaceGeo): MapBubbleResearch {
    const check = id.state === 'check';
    // Check: a check mark, or a location the map's own lookup found.
    const offers = canCheck(id) && (check || id.origin === 'map');
    return {
        check,
        checkResearch: offers && access === 'ok',
        whyHere: id.located && hasWhyHere(id),
        sure: placeSureText(id, lang, geo),
        note: offers && access !== 'ok' && access !== 'none',
    };
}

// ==================== PERSON CARD ====================

/**
 * A step of the place menu (§7): answer in Waiting, find on the map, look up / check in the research, remove from
 * the queue, open in Places; for a location to check: show it on the map, keep it, change it; place it by hand;
 * the event's house of the tree.
 */
export type PlaceMenuAction = 'answer' | 'find' | 'look' | 'lookAgain' | 'unqueue' | 'places' | 'house'
    | 'show' | 'keep' | 'change' | 'check' | 'hand';

export interface PlaceMenuItem {
    action: PlaceMenuAction;
    /** Drawn bold: the step the state asks for. */
    primary: boolean;
    /** A step of the research (the research here only). */
    research: boolean;
}

export interface PlaceMenu {
    items: PlaceMenuItem[];
    /** Where the research's steps go instead (§9) under the items: another computer, a phone, an older research. */
    note: boolean;
}

const RESEARCH_ACTIONS: ReadonlySet<PlaceMenuAction> = new Set(['look', 'lookAgain', 'unqueue', 'check']);

/**
 * Does the person card mark this place with its state badge? A place without a location in any state
 * (not looked up, not found by the map, queued, worked on, to confirm, undetermined) and a location to check ("!").
 */
export function placeMenuBadge(id: PlaceIdentity): boolean {
    if (id.state === 'check') return true;
    return !id.located && (id.state === 'none' || id.state === 'missed' || id.state === 'queued' || id.state === 'running'
        || id.state === 'confirm' || id.state === 'undet');
}

/**
 * The place menu on the person card (§7), by the place's state: only the steps that go. `house`: the row's event is
 * at a house of the tree (its history item last). The research's steps only with the research here; any other
 * research access says where they go instead (not for a place waiting for an answer).
 */
export function placeMenu(id: PlaceIdentity, access: PlacesResearchAccess, house = false): PlaceMenu {
    const res = access === 'ok';
    const item = (action: PlaceMenuAction, primary = false): PlaceMenuItem =>
        ({ action, primary, research: RESEARCH_ACTIONS.has(action) });
    let items: PlaceMenuItem[];
    let researchStep = false;
    switch (id.state) {
        case 'confirm':
            items = [item('answer', true), item('find'), item('places')];
            break;
        case 'queued':
            researchStep = true;
            items = [...(res ? [item('unqueue')] : []), item('places', true)];
            break;
        case 'running':
            items = [item('places', true)];
            break;
        case 'undet':
            researchStep = true;
            items = [item('places', true), ...(res ? [item('lookAgain')] : []), item('find'), item('hand')];
            break;
        case 'check': {
            // A location a person decided is never the research's to check (canCheck).
            const check = canCheck(id);
            researchStep = check;
            items = [item('show'), item('keep', true), item('change'), ...(res && check ? [item('check')] : []), item('places')];
            break;
        }
        default:
            researchStep = true;
            items = [item('find', true), ...(res ? [item('look')] : []), item('hand'), item('places')];
    }
    // The event's house of the tree (spec 030 §5): its history, last.
    if (house) items.push(item('house'));
    return { items, note: researchStep && !res && access !== 'none' };
}
