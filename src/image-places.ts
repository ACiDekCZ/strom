/**
 * The places of a tree's data where an image may be: the one list of them.
 * The pool and its cleanup, backups, outputs, the sizes and the check on
 * load (validation.ts dropStrayPoolRefs) all go by it, so an image one of
 * them keeps is never a stray one for another. Pure: no storage, no DOM.
 */

import type { HouseUserData, StromData } from './types.js';

export type ImageHolder = Record<string, unknown>;

/** The pictures a house may keep: its portrait, its own photo (spec 145 T14), the view from above beside a street snapshot (T28). */
export const HOUSE_IMAGE_FIELDS = ['portrait', 'photo', 'topView'] as const satisfies readonly (keyof HouseUserData)[];

/** Every place an image may be: its holder object and the key under which it stands. */
export function forEachImagePlace(data: StromData, fn: (holder: ImageHolder, key: string) => void): void {
    const visit = (holder: unknown, key: string): void => {
        if (holder && typeof holder === 'object' && !Array.isArray(holder)) fn(holder as ImageHolder, key);
    };
    for (const p of Object.values(data.persons ?? {})) visit(p, 'photo');
    for (const u of Object.values(data.partnerships ?? {})) visit(u, 'photo');
    for (const a of Object.values(data.media ?? {})) visit(a, 'dataUrl');
    for (const src of Object.values(data.sources ?? {})) {
        const list = src && typeof src === 'object' ? (src as { excerpts?: unknown }).excerpts : undefined;
        if (Array.isArray(list)) for (const e of list) visit(e, 'dataUrl');
    }
    for (const h of Object.values(data.houses ?? {})) for (const key of HOUSE_IMAGE_FIELDS) visit(h, key);
}
