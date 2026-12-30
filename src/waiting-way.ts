/**
 * Where an item of Awaiting action is answered from its row (B091): one map
 * over every kind, so no button of an item falls back to the research's own
 * menu. What can be done in the app is done in it; the rest is a research
 * link to exactly that item; nothing leads there: no button (null).
 *
 * The map is exhaustive: a new kind does not compile until it says its way,
 * and src/__tests__/waiting-way.test.ts holds that no way is the plain
 * `open` link.
 */

import { ResearchLinkAction, ResearchLinkParams, LiveWaiting, researchConflictRef, researchTaskRef } from './research-link.js';
import type { DecideMode } from './research-decide.js';

/** In the app: the story's comparison, the story approved on a paired device, the house's page, the Places window, the overview's row, the person's card, the two choices in the row. */
export type WaitingWayHere = 'compare' | 'approve' | 'house' | 'places' | 'row' | 'card' | 'choice';
/** By a research link: the item itself in the research, never its menu. */
export interface WaitingWayLink { link: ResearchLinkAction; params: Omit<ResearchLinkParams, 'tree'> }
export type WaitingWay = WaitingWayHere | WaitingWayLink;

/** What this window can do now (asked only for the kind that needs it). */
export interface WaitingWayContext {
    link(action: ResearchLinkAction): boolean;
    /** A story is approved in the page (a paired device whose gateway takes it, spec 157 K3.2). */
    approve?(): boolean;
    /** The story with its new version is in the tree. */
    story(w: LiveWaiting): boolean;
    house(w: LiveWaiting): boolean;
    /** Places are answered through the bridge here. */
    places(): boolean;
    /** The overview's row can answer it through the bridge. */
    row(): boolean;
    /** The person's card "What the research knows" has the item. */
    card(w: LiveWaiting): boolean;
    decide(): DecideMode;
}

export type WaitingKind = NonNullable<LiveWaiting['kind']> | 'none';
type WayOf = (w: LiveWaiting, c: WaitingWayContext) => WaitingWay | null;

/** The item's own task in the research; an item without a task number has none. */
const task: WayOf = (w, c) => {
    const id = researchTaskRef(w.id);
    return id && c.link('task') ? { link: 'task', params: { task: id } } : null;
};
const row: WayOf = (_w, c) => (c.row() ? 'row' : null);
const hypothesis: WayOf = (w, c) => (c.link('hypothesis') && /^H\d+$/.test(w.id) ? { link: 'hypothesis', params: { hypothesis: w.id, hypothesisDo: 'decide' } } : null);

export const WAITING_WAYS: Record<WaitingKind, WayOf> = {
    story: (w, c) => {
        if (c.story(w)) return 'compare';
        if (w.person && c.approve?.()) return 'approve';
        return w.person && c.link('story') ? { link: 'story', params: { person: w.person, ...(w.partner ? { partner: w.partner } : {}) } } : null;
    },
    houseStory: (w, c) => {
        if (c.house(w)) return 'house';
        if (w.house && /^A\d+$/.test(w.house) && c.approve?.()) return 'approve';
        return w.house && /^A\d+$/.test(w.house) && c.link('story') ? { link: 'story', params: { house: w.house } } : null;
    },
    permission: (w, c) => (w.host && c.link('archive') ? { link: 'archive', params: { host: w.host } } : task(w, c)),
    place: (w, c) => (c.places() ? 'places' : task(w, c)),
    branch: row,
    aside: row,
    import: row,
    deleted: row,
    missing: row,
    same: row,
    'result-left': row,
    move: (w, c) => row(w, c) ?? hypothesis(w, c),
    moved: row,
    hypothesis: (w, c) => (c.card(w) ? 'card' : hypothesis(w, c)),
    conflict: (w, c) => {
        const id = researchConflictRef(w.id);
        if (id && w.conflict) {
            const mode = c.decide();
            if (mode === 'here' || mode === 'pair' || mode === 'device') return 'choice';
            if (mode === 'link') return { link: 'conflict', params: { conflict: id, conflictDo: 'decide' } };
        }
        // A conflict of the sources, or of a research that does not say the sides: its card, with every way it has.
        if (c.card(w)) return 'card';
        return id && c.link('conflict') ? { link: 'conflict', params: { conflict: id, conflictDo: 'decide' } } : null;
    },
    check: task,
    images: task,
    letter: task,
    family: task,
    web: task,
    other: task,
    // Handed over (spec 201): taken back only in the research's command line.
    handed: () => null,
    // The research asks it in its own window; no link leads to the question.
    takeover: () => null,
    none: task,
};

/** Where the item's main button leads, or null: no button. */
export function waitingWay(w: LiveWaiting, c: WaitingWayContext): WaitingWay | null {
    return (WAITING_WAYS[w.kind ?? 'none'] ?? WAITING_WAYS.none)(w, c);
}

/** The way is by a research link (a mark of the terminal; nothing for a phone). */
export function isWaitingLink(way: WaitingWay | null): way is WaitingWayLink {
    return !!way && typeof way === 'object';
}
