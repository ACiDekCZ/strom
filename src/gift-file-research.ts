/**
 * The research's part a gift's app file carries (1220, EmbeddedDataEnvelope.giftResearch): read while the file's
 * own tree is open (not one saved here), for the views that otherwise read the research over its bridge: the
 * Houses window, the house page, the map's houses, the Timeline's and the person page's history.
 */

import { DataManager } from './data.js';
import type { HouseId, PersonId } from './types.js';
import type { HouseResearch } from './house-bridge.js';
import type { HistoryPayload } from './history.js';
import type { GiftResearchEnvelope } from './gift-house-research.js';

/** The file's research part, or null (no file, another tree open, a file without it). */
export function giftFileResearch(): GiftResearchEnvelope | null {
    if (DataManager.getCurrentTreeId() !== null) return null;
    return DataManager.getEmbeddedEnvelope()?.giftResearch ?? null;
}

/** The research's result of a house of the file, as the package showed it; null none. */
export function giftFileHouseResearch(id: HouseId | string): HouseResearch | null {
    return giftFileResearch()?.houses?.[id] ?? null;
}

/** A picture of a house the research keeps, carried in the file (sha → data URL); null none. */
export function giftFileHousePicture(sha: string): string | null {
    return giftFileResearch()?.pictures?.[sha.toLowerCase()] ?? null;
}

/** Whether the file carries pictures of houses at all (the house page asks for them then). */
export function giftFileHasHousePictures(): boolean {
    return !!giftFileResearch()?.pictures;
}

/**
 * The history layer the file carries; `personId` given: none for a living person the package protects.
 * Null: no history in the file.
 */
export function giftFileHistory(personId?: PersonId | string): HistoryPayload | null {
    const r = giftFileResearch();
    if (!r?.history) return null;
    if (personId && r.historyShielded?.includes(personId as PersonId)) return null;
    return r.history;
}

/** The people of the file the history is never shown for. */
export function giftFileHistoryShielded(): ReadonlySet<string> {
    return new Set(giftFileResearch()?.historyShielded ?? []);
}
