/**
 * The overview's Awaiting action filtered by its tags (spec 180 K2.1–K2.3), as the Queue is: the sections
 * (Images, Letters, Family, …) stay in the chips' row, several at once ("or"; none: All), kept on this device as
 * before; under them the filter's row with the order, "Filter ▾" and the tags picked, its popover the place an
 * item is done at (Place) and its phase (To do, Sent). Within a group "or", between the groups "and".
 *
 * The place and the phase are kept here, outside the drawing, for the bridge they were picked with (another
 * research forgets them): they last through the overview's refreshes and in its own window, and end when the
 * overview closes or the following ends. Never stored on the device (D7).
 */

import { WAITING_SECTIONS, type WaitingSection } from '../research-link.js';
import type { WaitingPhase, WaitingPlacePhase } from '../research-waiting.js';

/** The key the sections picked are kept under on this device (one section, as before; several: comma-separated). */
export const WAITING_FILTER_KEY = 'strom-live-overview-waiting-filter';

/** The sections a kept value picks: one (as an older app kept it) or several, comma-separated; anything else: none. */
export function parseWaitingSections(v: string | null | undefined): WaitingSection[] {
    if (!v) return [];
    const said = v.split(',').map(x => x.trim());
    return WAITING_SECTIONS.filter(s => said.includes(s));
}

/** The sections picked, as kept on this device (none: All). */
export function storedWaitingSections(): WaitingSection[] {
    try {
        return parseWaitingSections(localStorage.getItem(WAITING_FILTER_KEY));
    } catch {
        return [];
    }
}

/** Keep the sections picked (none: All, the key dropped); one is kept as before, so an older app reads it. */
export function storeWaitingSections(sections: readonly WaitingSection[]): void {
    const list = WAITING_SECTIONS.filter(s => sections.includes(s));
    try {
        if (list.length === 0) localStorage.removeItem(WAITING_FILTER_KEY);
        else localStorage.setItem(WAITING_FILTER_KEY, list.join(','));
    } catch { /* not kept */ }
}

/** A section's chip pressed: on or off beside the others (All: none). */
export function toggleWaitingSection(now: readonly WaitingSection[], section: WaitingSection | 'all'): WaitingSection[] {
    if (section === 'all') return [];
    return now.includes(section) ? now.filter(s => s !== section) : WAITING_SECTIONS.filter(s => s === section || now.includes(s));
}

/** What a session needs to be asked about its place and phase picked. */
export interface WaitingFilterSession {
    bridge: { base: string };
    ended?: boolean;
}

interface Picked {
    base: string;
    places: string[];
    /** The names the places picked were shown with (one whose items went is still named). */
    names: Record<string, string>;
    phases: WaitingPhase[];
}

let picked: Picked | null = null;

function held(s: WaitingFilterSession | null | undefined): Picked | null {
    if (!picked || !s || s.ended || picked.base !== s.bridge.base) return null;
    return picked;
}

function edit(s: WaitingFilterSession | null | undefined, fn: (p: Picked) => void): void {
    if (!s) return;
    const p: Picked = held(s) ?? { base: s.bridge.base, places: [], names: {}, phases: [] };
    fn(p);
    for (const k of Object.keys(p.names)) if (!p.places.includes(k)) delete p.names[k];
    picked = p.places.length > 0 || p.phases.length > 0 ? p : null;
}

/** The place and the phase picked (none of either: not narrowed by it). */
export function waitingPlacePhaseOf(s: WaitingFilterSession | null | undefined): WaitingPlacePhase {
    const p = held(s);
    return { places: p ? [...p.places] : [], phases: p ? (['todo', 'sent'] as WaitingPhase[]).filter(x => p.phases.includes(x)) : [] };
}

/** The name a place picked was shown with (null: not known). */
export function waitingPlaceNameOf(s: WaitingFilterSession | null | undefined, key: string): string | null {
    return held(s)?.names[key] ?? null;
}

/** A place's chip pressed: on or off beside the others (`name`: as shown, kept while it is picked). */
export function toggleWaitingPlace(s: WaitingFilterSession | null | undefined, key: string, name: string): void {
    edit(s, p => {
        if (p.places.includes(key)) p.places = p.places.filter(x => x !== key);
        else {
            p.places = [...p.places, key];
            p.names[key] = name;
        }
    });
}

/** A phase's chip pressed: on or off beside the other. */
export function toggleWaitingPhase(s: WaitingFilterSession | null | undefined, phase: WaitingPhase): void {
    edit(s, p => { p.phases = p.phases.includes(phase) ? p.phases.filter(x => x !== phase) : [...p.phases, phase]; });
}

/** "Clear filter" of the popover and the row: the place and the phase. */
export function clearWaitingPlacePhase(s: WaitingFilterSession | null | undefined): void {
    edit(s, p => {
        p.places = [];
        p.phases = [];
    });
}

/** The overview closed, the following ended, a test: the place and the phase forgotten. */
export function resetWaitingFilter(): void {
    picked = null;
}

/** The place and the phase as they go along to the overview's own window (spec 180 K2.3); no bridge's address in it. */
export interface WaitingFilterHandover {
    places: string[];
    names: Record<string, string>;
    phases: WaitingPhase[];
}

export function waitingFilterHandover(s: WaitingFilterSession | null | undefined): WaitingFilterHandover | null {
    const p = held(s);
    return p ? { places: [...p.places], names: { ...p.names }, phases: [...p.phases] } : null;
}

/** The overview's own window, its first snapshot of a research: the place and the phase handed over, checked (else none). */
export function applyWaitingFilterHandover(v: unknown, s: WaitingFilterSession | null | undefined): void {
    picked = null;
    if (!s || !v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200;
    const places = Array.isArray(o.places) ? [...new Set(o.places.filter(str))].slice(0, 100) : [];
    const rawNames = o.names && typeof o.names === 'object' ? o.names as Record<string, unknown> : {};
    const names: Record<string, string> = {};
    for (const k of places) if (str(rawNames[k])) names[k] = rawNames[k] as string;
    const phases = Array.isArray(o.phases) ? (['todo', 'sent'] as WaitingPhase[]).filter(x => (o.phases as unknown[]).includes(x)) : [];
    edit(s, p => {
        p.places = places;
        p.names = names;
        p.phases = phases;
    });
}
