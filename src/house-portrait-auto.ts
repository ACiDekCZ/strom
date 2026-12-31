/**
 * A house's automatic portrait (spec 145 T14 §3, D1–D4): pure decisions, no
 * bridge, no tree. The portrait comes only from the house's picture the
 * research took over and keeps as its own file (`summary.picture`, D1), never
 * from an address alone; a portrait chosen by a person is never replaced, an
 * automatic one follows another first stored picture (another SHA, D3); a
 * portrait removed by hand (`portraitOff`) does not come back (D4). Where the
 * tree cannot change (read-only, locked, followed live), nothing is written:
 * the caller asks `canWrite`.
 */

import type { HousePortraitSource, HouseUserData } from './types.js';
import type { HouseLookImage, HousePicture, HouseWriteError } from './house-bridge.js';
import { remoteThumbAddr } from './image-ref.js';
import { strings } from './strings.js';

/** What `autoPortraitNeed` reads of a house's research: its stored picture (`housePicture`, the feature checked). */
export interface HousePortraitSummary {
    picture?: HousePicture;
}

/**
 * Whether the house's portrait is made (or made again) from the research's stored picture: a picture is stored, the
 * portrait was not removed by hand, and the house has no portrait yet or an automatic one cut from another picture.
 * A portrait a person chose (`by: 'user'`) or a street snapshot never. `canWrite` false (the tree read-only, locked or followed live):
 * never (D2).
 */
export function autoPortraitNeed(houseUser: HouseUserData | null | undefined, summary: HousePortraitSummary | null | undefined,
    canWrite = true): boolean {
    const picture = summary?.picture;
    if (!canWrite || !picture || houseUser?.portraitOff) return false;
    if (!houseUser?.portrait) return true;
    const src = houseUser.portraitSource;
    // A street snapshot is always a person's; said outright so the research's picture never replaces it (spec 145 T28 §1).
    if (src?.view === 'street') return false;
    if (src?.by !== 'auto') return false;
    return !(src.from.kind === 'research' && src.from.sha === picture.sha);
}

/**
 * A house as the app shows it (spec 145 T38): one without a portrait whose picture the research keeps shows that
 * picture at once, as its automatic portrait will (its source from `image`, the picture's record in the house's look,
 * once read). A portrait of the tree goes first, one removed by hand (`portraitOff`) stays away. The portrait it gives
 * is an address only to show (remoteThumbAddr): for the app's screens, never for a save, a send or an output.
 */
export function houseShownWithPicture(houseUser: HouseUserData | undefined, picture: HousePicture | null | undefined,
    image?: HouseLookImage | null): HouseUserData | undefined {
    if (!picture || houseUser?.portrait || houseUser?.portraitOff) return houseUser;
    return { ...houseUser, portrait: remoteThumbAddr(picture.sha.toLowerCase()), portraitSource: autoPortraitSource(picture, image) };
}

/** The source of an automatic portrait made from the research's stored picture, without its crop. */
export function autoPortraitSource(picture: HousePicture, image?: HouseLookImage | null): HousePortraitSource {
    const priv = !!(picture.private || image?.private);
    return {
        region: { x: 0, y: 0, w: 1, h: 1 }, by: 'auto', from: { kind: 'research', file: picture.file, sha: picture.sha },
        ...(image?.credit ? { credit: image.credit } : {}), ...(image?.license && !priv ? { license: image.license } : {}),
        ...(image?.url ? { source: image.url } : {}),
        // spec 145 T15: a view from the map and a picture for private use keep their kind in the tree (outputs offline).
        ...(picture.kind === 'map' || image?.kind === 'map' ? { view: 'map' as const } : {}),
        ...(priv ? { private: true as const } : {}),
    };
}

/**
 * The sentence of a refused take-over of a house's picture (§9) the research names by its reason
 * (`house.picture.none`, `house.picture.has`); null for any other refusal (the caller says it as any house write).
 */
export function housePictureRefusal(code: HouseWriteError): string | null {
    if (code === 'picture-none') return strings.houses.portrait.errNone;
    if (code === 'picture-has') return strings.houses.portrait.errHas;
    return null;
}
