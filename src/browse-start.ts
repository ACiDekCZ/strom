/**
 * The recipient's start (1221 §1–§2): what a file opened in view mode has to
 * look at and what works there, when the start opens by itself, and where it
 * is remembered as seen. Pure: the UI (src/ui/browse-start-ui.ts) passes the
 * tree, the envelope and what the views count.
 */

import type { EmbeddedDataEnvelope, PersonId, StromData } from './types.js';
import type { LineageIndex } from './lineage.js';
import { ancestorGenerations, isMarriedInOnly, rodLabels, rods } from './lineage.js';
import { computeCompleteness, computeFamilyStats } from './stats.js';
import { yearOf } from './dates.js';
import { collectHouses, hasNumberedHouse } from './houses.js';

/** A gift's app, another file opened in view mode, or the own app (never opens by itself). */
export type BrowseStartKind = 'gift' | 'file' | 'own';
export type BrowseStartLookId = 'map' | 'timeline' | 'houses' | 'fan' | 'overview';
export type BrowseStartCanId = 'person' | 'search' | 'media' | 'family';
/** What a "View ›" of the start (or its help link) does. */
export type BrowseStartActionId = BrowseStartLookId | 'person' | 'search' | 'help';

export interface BrowseStartLook {
    id: BrowseStartLookId;
    /** Map: places with a position; Timeline: people with a birth year; Houses: numbered houses. */
    n?: number;
    /** Timeline: the first birth year. */
    since?: number;
    /** Fan: the person in focus and the generations the fan shows (the person's own included). */
    pid?: PersonId;
    gens?: number;
    /** Tree overview: at most three lineage names, and whether there are more. */
    names?: string[];
    more?: boolean;
}

export interface BrowseStartCan {
    id: BrowseStartCanId;
    /** Photos and documents: how many (0: only the sources). */
    n?: number;
}

export interface BrowseStartModel {
    kind: BrowseStartKind;
    /** A signature or a message came with the file: the old welcome's header and buttons. */
    withSender: boolean;
    sender: string | null;
    message: string | null;
    treeName: string;
    persons: number;
    generations: number;
    since: number | null;
    /** The recommended lists (spec 189 §11): their people and how many lists; null without them. */
    rec: { n: number; lists: number } | null;
    look: BrowseStartLook[];
    /** "How the tree reads": the person in focus and their parents (father first). */
    focus: { id: PersonId; parents: PersonId[] } | null;
    can: BrowseStartCan[];
}

export interface BrowseStartInput {
    data: StromData;
    index: LineageIndex;
    envelope: EmbeddedDataEnvelope | null;
    browseFromFile: boolean;
    focusId: PersonId | null;
    /** The places the map draws (with a position, everybody's). */
    mapPlaces: number;
    /** Photos and documents of Materials. */
    materials: number;
    sourcesOffered: boolean;
    rec: { n: number; lists: number };
}

const real = (data: StromData, id: PersonId | null | undefined): boolean =>
    !!id && !!data.persons[id] && !data.persons[id].isPlaceholder;

/** The lineage names of the overview's line: the largest real lineages, at most three. */
export function overviewNames(index: LineageIndex, max = 3): { names: string[]; more: boolean } {
    const labels = rodLabels(index);
    const all = rods(index)
        .filter(r => r.realMemberCount > 0 && !isMarriedInOnly(index, r))
        .sort((a, b) => b.realMemberCount - a.realMemberCount)
        .map(r => labels.get(r.id) ?? r.name)
        .filter((n, i, arr) => !!n && arr.indexOf(n) === i);
    return { names: all.slice(0, max), more: all.length > max };
}

/** The file carries the sender's signature or message: "Introduction and message" in the menus (1221 §3). */
export function introHasMessage(envelope: Pick<EmbeddedDataEnvelope, 'senderName' | 'senderMessage'> | null | undefined): boolean {
    return !!(envelope?.senderName?.trim() || envelope?.senderMessage?.trim());
}

export function browseStartModel(input: BrowseStartInput): BrowseStartModel {
    const { data, index, envelope } = input;
    const kind: BrowseStartKind = !input.browseFromFile ? 'own' : envelope?.gift || envelope?.view ? 'gift' : 'file';
    const sender = envelope?.senderName?.trim() || null;
    const message = envelope?.senderMessage?.trim() ? envelope.senderMessage : null;
    const persons = computeCompleteness(data).total;
    const generations = persons ? computeFamilyStats(data).generations : 0;
    const years = Object.values(data.persons)
        .filter(p => !p.isPlaceholder)
        .map(p => yearOf(p.birthDate))
        .filter((y): y is number => y !== null);
    const since = years.length ? Math.min(...years) : null;

    const look: BrowseStartLook[] = [];
    if (input.mapPlaces > 0) look.push({ id: 'map', n: input.mapPlaces });
    if (years.length >= 2 && since !== null) look.push({ id: 'timeline', n: years.length, since });
    if (hasNumberedHouse(data)) look.push({ id: 'houses', n: Math.max(1, collectHouses(data).length) });
    const focusId = real(data, input.focusId) ? input.focusId! : null;
    const parents = focusId
        ? data.persons[focusId].parentIds.filter(id => real(data, id))
            .sort((a, b) => (data.persons[a].gender === 'male' ? 0 : 1) - (data.persons[b].gender === 'male' ? 0 : 1))
        : [];
    if (focusId && parents.length) {
        look.push({ id: 'fan', pid: focusId, gens: ancestorGenerations(index, focusId).length + 1 });
    }
    look.push({ id: 'overview', ...overviewNames(index) });

    const can: BrowseStartCan[] = [{ id: 'person' }, { id: 'search' }];
    if (input.materials > 0 || input.sourcesOffered) can.push({ id: 'media', n: input.materials });
    can.push({ id: 'family' });

    return {
        kind,
        withSender: !!sender || !!message,
        sender, message,
        treeName: envelope?.treeName ?? '',
        persons, generations, since,
        rec: input.rec.n > 0 ? { ...input.rec } : null,
        look,
        focus: focusId ? { id: focusId, parents: parents.slice(0, 2) } : null,
        can,
    };
}

/** What opens over a file in view mode as it opens (1221 §2). */
export type OpeningSurface = 'newer' | 'existing' | 'reply' | 'none' | 'start' | 'welcome';

export interface OpeningInput {
    /** Data of a newer version: its own dialog, nothing else. */
    newer?: boolean;
    /** The file is a tree already saved here: "The tree exists already". */
    existing?: boolean;
    reply: boolean;
    /** A valid "#tour=…" or "#play=…" in the address (tourHashScope, playHashList): the tour or the slideshow starts, no start, nothing remembered. */
    tour: boolean;
    browseFromFile: boolean;
    seen: boolean;
    /** A shared file outside view mode with a signature or a message. */
    welcome: boolean;
}

export function openingSurface(o: OpeningInput): OpeningSurface {
    if (o.newer) return 'newer';
    if (o.existing && !o.reply) return 'existing';
    if (o.reply) return 'reply';
    if (o.tour) return 'none';
    if (o.browseFromFile) return o.seen ? 'none' : 'start';
    return o.welcome ? 'welcome' : 'none';
}

/**
 * The tour "#tour=<list>" of an address asks for: "all" or a recommended
 * list's id (with such lists); anything else (an unknown list, no lists, a
 * broken escape) is no tour, and the file opens as without the hash.
 */
export function tourHashScope(hash: string, listIds: readonly string[]): string | null {
    const m = /^#tour=(.+)$/.exec(hash);
    if (!m || !listIds.length) return null;
    let scope: string;
    try { scope = decodeURIComponent(m[1]); } catch { return null; }
    return scope === 'all' || listIds.includes(scope) ? scope : null;
}

/** The recommended list whose slideshow "#play=<list>" of an address asks for (spec 203 K3.3); null as in tourHashScope. */
export function playHashList(hash: string, listIds: readonly string[]): string | null {
    const m = /^#play=(.+)$/.exec(hash);
    if (!m) return null;
    let id: string;
    try { id = decodeURIComponent(m[1]); } catch { return null; }
    return listIds.includes(id) ? id : null;
}

/** The key the start is remembered as seen under: per file (its exportId), else per address. */
export function browseStartKey(envelope: Pick<EmbeddedDataEnvelope, 'exportId'> | null, pathname: string): string {
    return `strom.browseStart.${envelope?.exportId || pathname}`;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Seen in this browser: localStorage, else sessionStorage (a file:// page may refuse the first, or lose it); refused both: never. */
export function readBrowseStartSeen(key: string, stores: readonly (() => Store)[]): boolean {
    for (const get of stores) {
        try {
            if (get().getItem(key) === '1') return true;
        } catch { /* refused: the next one */ }
    }
    return false;
}

/**
 * Remembered in every store that takes it; true when one did. In both, as a
 * browser may lose a localStorage write made just before a reload (seen in
 * Chromium on Linux, on a file:// page): the tab's own store then still knows.
 */
export function writeBrowseStartSeen(key: string, stores: readonly (() => Store)[]): boolean {
    let kept = false;
    for (const get of stores) {
        try {
            get().setItem(key, '1');
            kept = true;
        } catch { /* refused: the next one */ }
    }
    return kept;
}
