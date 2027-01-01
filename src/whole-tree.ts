/**
 * The rule of the open tree: who holds its data holds all of it (spec 160 B1).
 * While the open tree is not whole, asking for its data throws; nothing ever
 * gets a part of it, or an empty tree, in its place. A `catch` that answers a
 * failure with something a result could be (null, an empty list, "nothing
 * changed") lets this one error through with `rethrowNotWhole`.
 */

/** The open tree's data were asked for while the tree is not whole. */
export class TreeNotWholeError extends Error {
    constructor() {
        super('The open tree is not whole; its data cannot be read or saved yet');
        this.name = 'TreeNotWholeError';
    }
}

/** First in a `catch` that would give a stand-in for a result: TreeNotWholeError goes on, any other error stays. */
export function rethrowNotWhole(err: unknown): void {
    if (err instanceof TreeNotWholeError) throw err;
}
