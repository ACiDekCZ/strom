/** What undo-frozen.mjs puts around the states to go back to. */

/** Frozen to the bottom already. */
const done = new WeakSet();

/**
 * The value frozen to the bottom.
 * @template T @param {T} value @returns {T}
 */
export function frozen(value) {
    if (value === null || typeof value !== 'object' || done.has(value)) return value;
    done.add(value);
    for (const v of Object.values(value)) frozen(v);
    return Object.freeze(value);
}

/**
 * A kept state changed on purpose: the change is made in a copy, frozen again.
 * @template T @param {T} value @param {(copy: T) => void} change @returns {T}
 */
export function patched(value, change) {
    const copy = loose(value);
    change(copy);
    return frozen(copy);
}

/**
 * A copy that may be changed.
 * @template T @param {T} v @returns {T}
 */
export function loose(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return /** @type {T} */ (v.map(loose));
    return /** @type {T} */ (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, loose(x)])));
}
