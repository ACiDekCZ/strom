/**
 * The family book dialog's memory and its entry rules (1031 §4.8).
 *
 * Remembered per tree on this device (`localStorage` key `strom.book.{treeId}`):
 * the preset, the parts, the detail, notes, researcher data, the facts' marks (spec 167 §3), privacy and the
 * book's language, the ancestor fan's generations and centre (spec 169 §1), the Custom preset's own values (§4.9) — plus the last choice of lineages, which the menu entry
 * offers again while those lineages still exist, the output (the book or
 * the linked family pages, spec 026 §6.6) and the pages' own choices
 * (families, the person pages' groups, images, what they include; 1102
 * §4.4 moved the old `include.sources` / `include.stories` into `groups`).
 * Never remembered: the
 * selection itself (whole tree, ancestors, descendants, the person) and the
 * title. The book's options never touch the person card's settings or
 * `lifelineDefaults`: this module writes its own key and nothing else.
 *
 * Pure apart from the storage handed in (tests pass a fake one).
 */

import { PersonId, StromData } from './types.js';
import { PRIVACY_ORDER, PrivacyMode } from './privacy.js';
import { LineageIndex, RodId } from './lineage.js';
import { chapterRods } from './book-model.js';
import { ImageChoice } from './image-registry.js';
import type { BookPresetValues } from './book-preset.js';
import {
    BOOK_PART_KEYS, BookDetail, BookLang, BookOptions, BookPartKey, BookParts, BookPreset, BookSelectionSpec,
    applyBookPreset, bookPresetOf, clampBookFanGenerations, defaultBookOptions, defaultBookParts,
} from './book-options.js';

/** The generations of a book of ancestors or descendants (§4.2): 1–12, 4 by default. */
export const BOOK_GENERATIONS_MIN = 1;
export const BOOK_GENERATIONS_MAX = 12;
export const BOOK_GENERATIONS_DEFAULT = 4;

/** What one tree's book dialog remembers. */
export interface BookMemory {
    preset: BookPreset;
    parts: BookParts;
    detail: BookDetail;
    notes: boolean;
    research: boolean;
    /** The facts' marks (spec 167 §3); absent (an entry from before them) = as Settings say. */
    reliability?: boolean;
    privacy: PrivacyMode;
    lang: BookLang;
    /** A book of a house: people of the last ~100 years by name only (spec 030 K1.4a); absent = on. */
    houseRecent?: boolean;
    /** The Houses chapter's locations (spec 145 T3); absent = on. */
    houseMaps?: boolean;
    /** The stories of houses with a living person in them (spec 145 T8); absent = on. */
    houseStoriesLiving?: boolean;
    /** The ancestor fan's generations (spec 169 §1), 4–6; absent (an entry from before it) = 5. */
    fanGenerations?: number;
    /** The ancestor fan's centre of a book without a main person (D1); absent = the person in focus. */
    fanCenter?: PersonId;
    /** The Custom preset's own values (§4.9), null before Custom is first chosen. */
    custom?: BookPresetValues | null;
    /** The last lineages chosen (kind 'rods'), offered again from the menu. */
    lastRods?: RodId[];
    /** The dialog's output: the book to print or the linked family pages (spec 026 §6.1). */
    output?: BookOutput;
    /** The family pages' own choices (§6.2). */
    pages?: PagesChoices;
}

export type BookOutput = 'book' | 'pages';

/** What the family pages include besides the pages and the indexes (1102 §4.4). */
export interface PagesInclude { map: boolean; timelines: boolean }

/** What the person pages of a set carry (1102 §4.4); stories and sources also on the family pages. */
export interface PagesGroups {
    history: boolean; childEvents: boolean; stories: boolean; sources: boolean; materials: boolean; pdf: boolean;
    /** The facts' marks (spec 167 §3); absent (an entry from before them) = as Settings say (pagesChoicesFromMemory). */
    reliability?: boolean;
}

export const PAGES_GROUP_KEYS: readonly (keyof PagesGroups)[] = ['history', 'childEvents', 'stories', 'sources', 'materials', 'pdf', 'reliability'];

/** The family pages' rows of the dialog (§6.2). */
export interface PagesChoices {
    families: 'pages' | 'section';
    clips: ImageChoice;
    photos: ImageChoice;
    groups: PagesGroups;
    include: PagesInclude;
    /** The houses (spec 145 T6): pages linked with the people, only a mention, none. */
    houses: PagesHouses;
    /** The house pages' stories with a living person in them (spec 145 T8); absent = on. */
    houseStoriesLiving?: boolean;
    /** The houses' portraits for private use shown whole (spec 145 T15); absent = only their link. */
    privatePictures?: boolean;
}

/** The option Houses of the family pages (spec 145 T6), as PageSetOptions.houses. */
export type PagesHouses = 'pages' | 'mention' | 'none';

/**
 * The pages' rows when nothing is remembered: families as pages where it makes sense, images as they are, everything in;
 * the facts' marks as Settings say (`reliabilityDefault`, SettingsManager.isOutputReliability; absent: left to the caller).
 */
export function defaultPagesChoices(reliabilityDefault?: boolean): PagesChoices {
    return {
        families: 'pages', clips: 'full', photos: 'full',
        groups: {
            history: true, childEvents: true, stories: true, sources: true, materials: true, pdf: true,
            ...(reliabilityDefault !== undefined ? { reliability: reliabilityDefault } : {}),
        },
        include: { map: true, timelines: true },
        houses: 'pages',
    };
}

/** How the dialog was opened (§4.8): the entry decides the first selection. */
export type BookEntry =
    | { kind: 'menu' }
    | { kind: 'rods'; rods: readonly RodId[] }
    | { kind: 'person'; person: PersonId };

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function bookMemoryKey(treeId: string): string {
    return `strom.book.${treeId}`;
}

const LANGS: readonly BookLang[] = ['cs', 'en', 'de', 'pl'];
const DETAILS: readonly BookDetail[] = ['brief', 'normal', 'all'];
const PRESETS: readonly BookPreset[] = ['family', 'research', 'custom'];
const OUTPUTS: readonly BookOutput[] = ['book', 'pages'];
const FAMILIES: readonly PagesChoices['families'][] = ['pages', 'section'];
const IMAGES: readonly ImageChoice[] = ['full', 'small', 'none'];
const INCLUDE_KEYS: readonly (keyof PagesInclude)[] = ['map', 'timelines'];
const HOUSES: readonly PagesHouses[] = ['pages', 'mention', 'none'];

function oneOf<T extends string>(list: readonly T[], x: unknown): T | undefined {
    return typeof x === 'string' && (list as readonly string[]).includes(x) ? x as T : undefined;
}

/**
 * The remembered fields of a stored entry, each checked on its own: a field
 * that is missing or malformed is left out (the default stands), so an old or
 * damaged entry never breaks the dialog. Null when nothing usable is stored.
 */
export function parseBookMemory(raw: string | null | undefined): Partial<BookMemory> | null {
    if (!raw) return null;
    let v: unknown;
    try { v = JSON.parse(raw); } catch { return null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    const out: Partial<BookMemory> = {};
    const preset = oneOf(PRESETS, o.preset);
    if (preset) out.preset = preset;
    const detail = oneOf(DETAILS, o.detail);
    if (detail) out.detail = detail;
    const privacy = oneOf(PRIVACY_ORDER, o.privacy);
    if (privacy) out.privacy = privacy;
    const lang = oneOf(LANGS, o.lang);
    if (lang) out.lang = lang;
    if (typeof o.notes === 'boolean') out.notes = o.notes;
    if (typeof o.research === 'boolean') out.research = o.research;
    if (typeof o.reliability === 'boolean') out.reliability = o.reliability;
    if (typeof o.houseRecent === 'boolean') out.houseRecent = o.houseRecent;
    if (typeof o.houseMaps === 'boolean') out.houseMaps = o.houseMaps;
    if (typeof o.houseStoriesLiving === 'boolean') out.houseStoriesLiving = o.houseStoriesLiving;
    if (typeof o.fanGenerations === 'number' && Number.isFinite(o.fanGenerations)) out.fanGenerations = clampBookFanGenerations(o.fanGenerations);
    if (typeof o.fanCenter === 'string' && o.fanCenter) out.fanCenter = o.fanCenter as PersonId;
    const parts = parseParts(o.parts);
    if (parts) out.parts = parts as BookParts;
    if (o.custom === null) out.custom = null;
    else {
        const custom = parseCustom(o.custom);
        if (custom) out.custom = custom;
    }
    // An entry from before Custom kept its own values: Custom's are the ones stored.
    if (out.preset === 'custom' && !out.custom) {
        out.custom = {
            detail: out.detail ?? 'normal', notes: out.notes ?? false, research: out.research ?? false,
            ...(out.reliability !== undefined ? { reliability: out.reliability } : {}),
            parts: { ...allParts(), ...out.parts, families: true },
        };
    }
    if (Array.isArray(o.lastRods)) {
        const ids = o.lastRods.filter((x): x is RodId => typeof x === 'string' && x.length > 0);
        if (ids.length) out.lastRods = ids;
    }
    const output = oneOf(OUTPUTS, o.output);
    if (output) out.output = output;
    const pages = parsePagesChoices(o.pages);
    if (pages) out.pages = pages;
    return Object.keys(out).length ? out : null;
}

/** The stored parts that are booleans; null when none is. */
function parseParts(v: unknown): Partial<BookParts> | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const src = v as Record<string, unknown>;
    const parts: Partial<BookParts> = {};
    let any = false;
    for (const k of BOOK_PART_KEYS) {
        if (typeof src[k] === 'boolean') { parts[k] = src[k] as boolean; any = true; }
    }
    return any ? parts : null;
}

/** A part missing from a stored entry takes its default (the index of houses, newer than most entries, off). */
function allParts(): BookParts {
    return defaultBookParts();
}

/** Custom's stored values: the detail and both switches must be there; a missing part takes its default. */
function parseCustom(v: unknown): BookPresetValues | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    const detail = oneOf(DETAILS, o.detail);
    if (!detail || typeof o.notes !== 'boolean' || typeof o.research !== 'boolean') return null;
    return {
        detail, notes: o.notes, research: o.research, ...(typeof o.reliability === 'boolean' ? { reliability: o.reliability } : {}),
        parts: { ...allParts(), ...parseParts(o.parts), families: true },
    };
}

/** The pages' choices of a stored entry, each field checked on its own over the defaults; null when none is usable. */
function parsePagesChoices(v: unknown): PagesChoices | null {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    const out = defaultPagesChoices();
    let any = false;
    const families = oneOf(FAMILIES, o.families);
    if (families) { out.families = families; any = true; }
    const clips = oneOf(IMAGES, o.clips);
    if (clips) { out.clips = clips; any = true; }
    const photos = oneOf(IMAGES, o.photos);
    if (photos) { out.photos = photos; any = true; }
    const houses = oneOf(HOUSES, o.houses);
    if (houses) { out.houses = houses; any = true; }
    if (typeof o.houseStoriesLiving === 'boolean') { out.houseStoriesLiving = o.houseStoriesLiving; any = true; }
    if (typeof o.privatePictures === 'boolean') { out.privatePictures = o.privatePictures; any = true; }
    if (o.include && typeof o.include === 'object' && !Array.isArray(o.include)) {
        const src = o.include as Record<string, unknown>;
        for (const k of INCLUDE_KEYS) if (typeof src[k] === 'boolean') { out.include[k] = src[k] as boolean; any = true; }
        // Before 1102 the sources and the stories were rows of "Includes": now groups of the person pages.
        for (const k of ['sources', 'stories'] as const) if (typeof src[k] === 'boolean') { out.groups[k] = src[k] as boolean; any = true; }
    }
    if (o.groups && typeof o.groups === 'object' && !Array.isArray(o.groups)) {
        const src = o.groups as Record<string, unknown>;
        for (const k of PAGES_GROUP_KEYS) if (typeof src[k] === 'boolean') { out.groups[k] = src[k] as boolean; any = true; }
    }
    return any ? out : null;
}

/** This tree's memory, or null (nothing stored, storage unavailable or unreadable). */
export function loadBookMemory(storage: StorageLike | null | undefined, treeId: string | null | undefined): Partial<BookMemory> | null {
    if (!storage || !treeId) return null;
    try { return parseBookMemory(storage.getItem(bookMemoryKey(treeId))); } catch { return null; }
}

/**
 * Remember the options for this tree: everything but the selection and the
 * title. The preset, when not given, is the one the options match; Custom's
 * values, the output and the pages' choices, when not given, stay as stored. A choice of lineages becomes `lastRods`; another kind of selection
 * keeps the previous `lastRods`. Storage errors are swallowed (not kept). `reliabilityDefault`: the facts' marks as
 * Settings say (the preset the options match).
 */
export function saveBookMemory(
    storage: StorageLike | null | undefined, treeId: string | null | undefined, options: BookOptions,
    extra: {
        output?: BookOutput; pages?: PagesChoices; preset?: BookPreset; custom?: BookPresetValues | null; omitParts?: readonly BookPartKey[];
        reliabilityDefault?: boolean;
    } = {},
): void {
    if (!storage || !treeId) return;
    try {
        const prev = loadBookMemory(storage, treeId);
        const lastRods = options.selection.kind === 'rods' && options.selection.rods.length
            ? [...options.selection.rods] : prev?.lastRods;
        const custom = extra.custom !== undefined ? extra.custom : prev?.custom;
        const memory: BookMemory = {
            preset: extra.preset ?? bookPresetOf(options, extra.reliabilityDefault ?? false),
            parts: withoutParts(options.parts, extra.omitParts),
            detail: options.detail,
            notes: options.notes,
            research: options.research,
            reliability: options.reliability,
            privacy: options.privacy,
            lang: options.lang,
            ...(options.houseRecent !== undefined ? { houseRecent: options.houseRecent } : {}),
            ...(options.houseMaps !== undefined ? { houseMaps: options.houseMaps } : {}),
            ...(options.houseStoriesLiving !== undefined ? { houseStoriesLiving: options.houseStoriesLiving } : {}),
            ...(options.fanGenerations !== undefined ? { fanGenerations: clampBookFanGenerations(options.fanGenerations) } : {}),
            ...(options.fanCenter ? { fanCenter: options.fanCenter } : {}),
            ...(custom !== undefined ? { custom: custom ? { ...custom, parts: { ...custom.parts } } : null } : {}),
            ...(lastRods?.length ? { lastRods } : {}),
            ...((extra.output ?? prev?.output) ? { output: extra.output ?? prev?.output } : {}),
            ...((extra.pages ?? prev?.pages) ? { pages: clonePages((extra.pages ?? prev?.pages)!) } : {}),
        };
        storage.setItem(bookMemoryKey(treeId), JSON.stringify(memory));
    } catch { /* not kept */ }
}

/**
 * The parts to keep: a part the tree could not have when it was saved (the Houses chapter, the index of houses) is
 * not kept, so its default, which follows the tree's houses, still applies later (spec 030 §8).
 */
function withoutParts(parts: BookParts, omit: readonly BookPartKey[] | undefined): BookParts {
    const out = { ...parts };
    for (const k of omit ?? []) delete (out as Partial<BookParts>)[k];
    return out;
}

function clonePages(p: PagesChoices): PagesChoices {
    return { ...p, groups: { ...p.groups }, include: { ...p.include } };
}

/**
 * The pages' choices on opening: the remembered ones, else the defaults; the facts' marks remembered, else as
 * Settings say (`reliabilityDefault`, spec 167 §3).
 */
export function pagesChoicesFromMemory(memory: Partial<BookMemory> | null, reliabilityDefault = false): PagesChoices {
    const out = memory?.pages ? clonePages(memory.pages) : defaultPagesChoices();
    out.groups.reliability = out.groups.reliability ?? reliabilityDefault;
    return out;
}

/**
 * The dialog's options on opening: the defaults (§4.6, §4.7), the remembered
 * fields over them, the entry's selection, no title (automatic). A remembered
 * preset without its parts (an entry cut short) is applied as a preset. The facts' marks (spec 167 §3): "For the
 * family" takes them from Settings (`reliabilityDefault`), "For researchers" has them on, Custom or no preset keeps
 * the remembered switch (an entry from before it: Settings). The ancestor fan (spec 169 §1): its generations as
 * remembered (an old entry: off and 5); its centre only while `data` still has that person (without `data` kept).
 */
export function bookOptionsFromMemory(
    appLang: BookLang, memory: Partial<BookMemory> | null, selection: BookSelectionSpec, houseDefault = false, reliabilityDefault = false,
    data?: Pick<StromData, 'persons'>,
): BookOptions {
    // The house parts on by default when the tree has a house with its history done (bookHouseDefaults).
    let base = { ...defaultBookOptions(memory?.lang ?? appLang, reliabilityDefault), parts: defaultBookParts(houseDefault) };
    if (memory?.preset && memory.preset !== 'custom' && !memory.parts) base = applyBookPreset(base, memory.preset, reliabilityDefault);
    const reliability = memory?.preset === 'family' ? reliabilityDefault
        : memory?.preset === 'research' ? true
            : memory?.reliability ?? reliabilityDefault;
    return {
        ...base,
        ...(memory?.parts ? { parts: { ...base.parts, ...memory.parts, families: true } } : {}),
        ...(memory?.detail ? { detail: memory.detail } : {}),
        ...(memory?.notes !== undefined ? { notes: memory.notes } : {}),
        ...(memory?.research !== undefined ? { research: memory.research } : {}),
        reliability,
        ...(memory?.privacy ? { privacy: memory.privacy } : {}),
        ...(memory?.houseRecent !== undefined ? { houseRecent: memory.houseRecent } : {}),
        ...(memory?.houseMaps !== undefined ? { houseMaps: memory.houseMaps } : {}),
        ...(memory?.houseStoriesLiving !== undefined ? { houseStoriesLiving: memory.houseStoriesLiving } : {}),
        ...(memory?.fanGenerations !== undefined ? { fanGenerations: clampBookFanGenerations(memory.fanGenerations) } : {}),
        ...(memory?.fanCenter && (!data || (data.persons[memory.fanCenter] && !data.persons[memory.fanCenter].isPlaceholder))
            ? { fanCenter: memory.fanCenter } : {}),
        selection,
    };
}

/** The lineages a book of lineages can choose from (§4.2: small ones are not listed). */
export function bookRodChoices(index: LineageIndex): RodId[] {
    return chapterRods(index).map(r => r.id);
}

/**
 * The first selection by entry (§4.8): from a lineage → that lineage; from a
 * person → their descendants, 4 generations; from the menu, Export or the
 * bottom sheet → the last lineages chosen when they all still exist (as
 * lineages a book can choose), else the whole tree.
 */
export function bookEntrySelection(entry: BookEntry, index: LineageIndex, lastRods?: readonly RodId[]): BookSelectionSpec {
    switch (entry.kind) {
        case 'rods': return { kind: 'rods', rods: [...entry.rods] };
        case 'person': return { kind: 'descendants', person: entry.person, generations: BOOK_GENERATIONS_DEFAULT };
        case 'menu': {
            const choosable = new Set(bookRodChoices(index));
            if (lastRods?.length && lastRods.every(id => choosable.has(id))) return { kind: 'rods', rods: [...lastRods] };
            return { kind: 'tree' };
        }
    }
}

/** Generations clamped to 1–12. */
export function clampBookGenerations(n: number): number {
    if (!Number.isFinite(n)) return BOOK_GENERATIONS_DEFAULT;
    return Math.min(BOOK_GENERATIONS_MAX, Math.max(BOOK_GENERATIONS_MIN, Math.round(n)));
}
