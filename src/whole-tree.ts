/**
 * The rule of the open tree: who holds its data holds all of it (spec 160 B1).
 * While the open tree is not whole, asking for its data throws; nothing ever
 * gets a part of it, or an empty tree, in its place. A `catch` that answers a
 * failure with something a result could be (null, an empty list, "nothing
 * changed") lets this one error through with `rethrowNotWhole`.
 */

import type { TreeId } from './types.js';

/** The open tree's data were asked for while the tree is not whole. */
export class TreeNotWholeError extends Error {
    constructor() {
        super('The open tree is not whole; its data cannot be read or saved yet');
        this.name = 'TreeNotWholeError';
    }
}

/** The tree open in this window while it is not whole (the data manager says so); null: none. */
let openNotWhole: () => TreeId | null = () => null;

/** The data manager, the one that holds the open tree, says how it is. */
export function registerOpenNotWhole(ask: () => TreeId | null): void {
    openNotWhole = ask;
}

/** This window holds tree `id` and not whole: nothing may be stored under it. */
export function isTreeNotWhole(id: TreeId): boolean {
    return openNotWhole() === id;
}

/** First in a `catch` that would give a stand-in for a result: TreeNotWholeError goes on, any other error stays. */
export function rethrowNotWhole(err: unknown): void {
    if (err instanceof TreeNotWholeError) throw err;
}
