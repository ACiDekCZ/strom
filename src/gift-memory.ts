/**
 * What the "Give a family tree" guide remembers (spec 093 §9): per tree on
 * this device (`localStorage` key `strom.gift.{treeId}`), per person or
 * couple (the sorted ids joined), the last package's settings, when it was
 * made and how many people the cut had. Never in the tree's data or exports.
 */

import type { PersonId } from './types.js';
import type { PrivacyMode } from './privacy.js';
import {
    GIFT_CARDS, GIFT_DEFAULT_CARDS, GIFT_DEFAULT_DEPTH, GIFT_DEPTHS, defaultGiftFan, defaultGiftParts, defaultGiftPrivacy,
    type GiftCardLook, type GiftCards, type GiftCut, type GiftDepth, type GiftFan, type GiftLang, type GiftLetter, type GiftMemory, type GiftParts, type GiftPrivacy, type GiftSettings,
} from './gift-tree.js';
import { FAN_STYLES } from './fan-colors.js';
import { normalizeCardDensity, normalizeCardFields, normalizeCardPhoto, type CardFieldSettings } from './card-fields.js';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** The storage key of one tree's gift memory. */
export function giftMemoryKey(treeId: string): string {
    return `strom.gift.${treeId}`;
}

/** The key of a person or a couple: the ids sorted and joined, so the order of a couple does not matter. */
export function giftPersonKey(ids: readonly PersonId[]): string {
    return [...ids].sort().join('+');
}

/** The default settings of a package for `recipients` with the given letter. */
export function defaultGiftSettings(recipients: readonly PersonId[], letter: GiftLetter): GiftSettings {
    return {
        cut: { recipients: [...recipients], depth: GIFT_DEFAULT_DEPTH, branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: defaultGiftParts(),
        photos: true,
        fan: defaultGiftFan(),
        cards: GIFT_DEFAULT_CARDS,
        letter: { ...letter },
    };
}

function defaultStorage(): StorageLike | null {
    try { return globalThis.localStorage ?? null; } catch { return null; }
}

const LANGS: readonly GiftLang[] = ['cs', 'en', 'de', 'pl'];
const MODES: readonly PrivacyMode[] = ['full', 'initials', 'anonymous', 'minimal', 'omit'];

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, fallback: string): string => typeof x === 'string' ? x : fallback;
const bool = (x: unknown, fallback: boolean): boolean => typeof x === 'boolean' ? x : fallback;

function flags<T extends object>(raw: unknown, fallback: T): T {
    const out = { ...fallback };
    if (!isObj(raw)) return out;
    for (const key of Object.keys(fallback) as (keyof T)[]) {
        const v = raw[key as string];
        if (typeof v === 'boolean') (out as Record<keyof T, unknown>)[key] = v;
    }
    return out;
}

function parseCut(raw: unknown, recipients: readonly PersonId[]): GiftCut {
    const o = isObj(raw) ? raw : {};
    const depth = GIFT_DEPTHS.includes(o.depth as GiftDepth) ? o.depth as GiftDepth : GIFT_DEFAULT_DEPTH;
    const branches: Record<PersonId, boolean> = {};
    if (isObj(o.branches)) for (const [id, on] of Object.entries(o.branches)) if (typeof on === 'boolean') branches[id as PersonId] = on;
    const cut: GiftCut = { recipients: [...recipients], depth, branches };
    // The extended cut (spec 163 K1.1): kept only when chosen, with the families left out by hand.
    if (o.extended === true) cut.extended = true;
    if (Array.isArray(o.islandsOff)) {
        const off = o.islandsOff.filter((x): x is PersonId => typeof x === 'string');
        if (off.length) cut.islandsOff = off;
    }
    return cut;
}

function parsePrivacy(raw: unknown): GiftPrivacy {
    const d = defaultGiftPrivacy();
    if (!isObj(raw)) return d;
    return {
        others: MODES.includes(raw.others as PrivacyMode) ? raw.others as PrivacyMode : d.others,
        fullIds: Array.isArray(raw.fullIds) ? raw.fullIds.filter((x): x is PersonId => typeof x === 'string') : [],
        sensitive: flags(raw.sensitive, d.sensitive),
        // An entry from before K6.5 has one set: it stays the set of those shown in full, the others take the defaults.
        othersSensitive: flags(raw.othersSensitive, d.othersSensitive),
        dead: flags(raw.dead, d.dead),
    };
}

/** The fan's choices (K5.6): the valid styles in their order, none valid → Antique; an entry from before K5.6 takes the defaults. */
export function parseGiftFan(raw: unknown): GiftFan {
    const d = defaultGiftFan();
    if (!isObj(raw)) return d;
    const listed = Array.isArray(raw.styles) ? raw.styles : [];
    const styles = FAN_STYLES.filter(st => listed.includes(st));
    return { asTree: bool(raw.asTree, d.asTree), styles: styles.length ? styles : d.styles, photos: bool(raw.photos, d.photos) };
}

function parseCards(raw: unknown): GiftCards {
    return GIFT_CARDS.includes(raw as GiftCards) ? raw as GiftCards : GIFT_DEFAULT_CARDS;
}

/**
 * The package's own card settings ("Custom…", 1221 E551) as stored, repaired as Settings repair theirs (an unknown
 * type, detail or photo choice takes its default); null when it is not such an entry at all.
 */
export function parseGiftCardLook(raw: unknown): GiftCardLook | null {
    if (!isObj(raw)) return null;
    return {
        density: normalizeCardDensity(raw.density),
        fields: normalizeCardFields(isObj(raw.fields) ? raw.fields as Partial<CardFieldSettings> : undefined),
        photo: normalizeCardPhoto(raw.photo),
        // The diagram's spacing (1221): an entry of before it, or unknown, is Normal.
        spacing: raw.spacing === 'dense' ? 'dense' : 'normal',
    };
}

/** The key of the tree's last own card settings in its memory (never a person's key: ids have no '@'). */
const CARD_LOOK_KEY = '@cardLook';
/** The key of the cards of the tree's last remembered package (1221): "Custom…" or not. */
const LAST_CARDS_KEY = '@lastCards';
/** The key of the last remembered choice of "Also private pictures" (spec 145 T15) in this tree. */
const LAST_PRIVATE_PICTURES_KEY = '@lastPrivatePictures';

/** The key of the last remembered choice of "Allow for additions from relatives" in this tree. */
const LAST_REPLIES_KEY = '@lastReplies';

function parseLetter(raw: unknown): GiftLetter {
    const o = isObj(raw) ? raw : {};
    return {
        lang: LANGS.includes(o.lang as GiftLang) ? o.lang as GiftLang : 'en',
        motif: o.motif === 'xmas' ? 'xmas' : 'none',
        salutation: str(o.salutation, ''),
        message: str(o.message, ''),
        signature: str(o.signature, ''),
        date: str(o.date, ''),
    };
}

/**
 * One stored entry, each part checked on its own (a missing or malformed
 * field takes its default), or null when it is not an entry at all. The
 * recipients come from the key, never from the stored value.
 */
export function parseGiftMemory(raw: unknown, recipients: readonly PersonId[]): GiftMemory | null {
    if (!isObj(raw) || typeof raw.lastAt !== 'string' || !isObj(raw.settings)) return null;
    const s = raw.settings;
    const settings: GiftSettings = {
        cut: parseCut(s.cut, recipients),
        privacy: parsePrivacy(s.privacy),
        parts: flags<GiftParts>(s.parts, defaultGiftParts()),
        photos: bool(s.photos, true),
        fan: parseGiftFan(s.fan),
        cards: parseCards(s.cards),
        letter: parseLetter(s.letter),
        ...cardLookPart(s.cardLook),
        ...(typeof s.fileName === 'string' && s.fileName ? { fileName: s.fileName } : {}),
        ...(typeof s.houseLocations === 'boolean' ? { houseLocations: s.houseLocations } : {}),
        ...(typeof s.houseStoriesLiving === 'boolean' ? { houseStoriesLiving: s.houseStoriesLiving } : {}),
        ...(typeof s.reliability === 'boolean' ? { reliability: s.reliability } : {}),
        ...(typeof s.privatePictures === 'boolean' ? { privatePictures: s.privatePictures } : {}),
        ...(typeof s.replies === 'boolean' ? { replies: s.replies } : {}),
        ...(typeof s.researchImages === 'boolean' ? { researchImages: s.researchImages } : {}),
    };
    // "Custom…" without its settings (a damaged entry): the default type.
    if (settings.cards === 'custom' && !settings.cardLook) settings.cards = GIFT_DEFAULT_CARDS;
    const cutSize = typeof raw.cutSize === 'number' && Number.isFinite(raw.cutSize) ? raw.cutSize : 0;
    return { lastAt: raw.lastAt, ...(typeof raw.madeAt === 'string' && raw.madeAt ? { madeAt: raw.madeAt } : {}), settings, cutSize };
}

function cardLookPart(raw: unknown): { cardLook?: GiftCardLook } {
    const look = parseGiftCardLook(raw);
    return look ? { cardLook: look } : {};
}

function readAll(storage: StorageLike, treeId: string): Record<string, unknown> {
    const raw = storage.getItem(giftMemoryKey(treeId));
    if (!raw) return {};
    try {
        const v: unknown = JSON.parse(raw);
        return isObj(v) ? v : {};
    } catch { return {}; }
}

/** The memory of a person or couple (`key` from giftPersonKey), or null (nothing stored, storage unavailable or unreadable). */
export function loadGiftMemory(treeId: string | null | undefined, key: string, storage: StorageLike | null = defaultStorage()): GiftMemory | null {
    if (!storage || !treeId || !key) return null;
    try {
        return parseGiftMemory(readAll(storage, treeId)[key], key.split('+') as PersonId[]);
    } catch { return null; }
}

/** Remember a person's or couple's settings in this tree; storage errors are swallowed (not kept). */
export function saveGiftMemory(treeId: string | null | undefined, key: string, memory: GiftMemory, storage: StorageLike | null = defaultStorage()): void {
    if (!storage || !treeId || !key) return;
    try {
        const all = readAll(storage, treeId);
        // The lists with a highlight are chosen anew each time (spec 189 D2): never kept.
        const { alertLists: _lists, ...settings } = memory.settings;
        all[key] = { ...memory, settings };
        // The own card settings of a package made "Custom…": the next package of this tree starts its "Custom…" from them.
        if (settings.cards === 'custom' && settings.cardLook) all[CARD_LOOK_KEY] = settings.cardLook;
        // Whether that package was "Custom…": the next package of a new recipient of this tree starts so (1221).
        all[LAST_CARDS_KEY] = settings.cards === 'custom' && settings.cardLook ? 'custom' : settings.cards;
        // "Also private pictures" as chosen last: a new recipient of this tree starts with it.
        if (typeof settings.privatePictures === 'boolean') all[LAST_PRIVATE_PICTURES_KEY] = settings.privatePictures;
        if (typeof settings.replies === 'boolean') all[LAST_REPLIES_KEY] = settings.replies;
        storage.setItem(giftMemoryKey(treeId), JSON.stringify(all));
    } catch { /* not kept */ }
}

/**
 * The tree's last own card settings ("Custom…", 1221 E551): what "Custom…" starts from for a package that has none
 * of its own yet; null when none was kept, the storage is unavailable or the entry unreadable.
 */
export function loadGiftCardLook(treeId: string | null | undefined, storage: StorageLike | null = defaultStorage()): GiftCardLook | null {
    if (!storage || !treeId) return null;
    try {
        return parseGiftCardLook(readAll(storage, treeId)[CARD_LOOK_KEY]);
    } catch { return null; }
}

/**
 * The tree's last package's own card settings when that package was "Custom…" (1221): a new recipient's package of
 * this tree starts on "Custom…" with them; null when the last one was another choice, none was kept, or unreadable.
 */
export function loadGiftLastCustom(treeId: string | null | undefined, storage: StorageLike | null = defaultStorage()): GiftCardLook | null {
    if (!storage || !treeId) return null;
    try {
        const all = readAll(storage, treeId);
        return all[LAST_CARDS_KEY] === 'custom' ? parseGiftCardLook(all[CARD_LOOK_KEY]) : null;
    } catch { return null; }
}

/** Whether the tree's last choice of "Also private pictures" was on: a new recipient starts so. Off until someone switches it on. */
export function loadGiftLastPrivatePictures(treeId: string | null | undefined, storage: StorageLike | null = defaultStorage()): boolean {
    if (!storage || !treeId) return false;
    try { return readAll(storage, treeId)[LAST_PRIVATE_PICTURES_KEY] === true; } catch { return false; }
}

/** Whether the tree's last gift kept the state for additions from relatives: a new recipient starts so. On until someone switches it off. */
export function loadGiftLastReplies(treeId: string | null | undefined, storage: StorageLike | null = defaultStorage()): boolean {
    if (!storage || !treeId) return true;
    try { return readAll(storage, treeId)[LAST_REPLIES_KEY] !== false; } catch { return true; }
}
