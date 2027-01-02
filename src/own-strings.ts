/**
 * The texts of data read from a file as strings of their own (spec 160 E3).
 *
 * A browser keeps a piece cut out of a long text as a view into that text: data read from a research of 28,000
 * people held its whole file (60 MB) in memory for as long as the tree was open, by names and places a few letters
 * long. Every text is replaced in place by a copy of its own, and the same text met again is the same copy.
 */

/** Values walked between two places where the page may be let go. */
const WALK_STEP = 20000;
/** A longer text is not looked for among the ones seen (its hash costs more than another copy of it). */
const SHARED_MAX = 256;

/** The same text in a string of its own (well-formed JSON keeps every character, a lone surrogate included). */
function ownCopy(text: string): string {
    return JSON.parse(JSON.stringify(text)) as string;
}

/**
 * Give every text in `root` (objects, arrays, Map and Set) a string of its own, in place. `keep`: a text left as it
 * is (an image that did not come from the file's text).
 */
export function* ownStringsSteps<T>(root: T, keep?: (text: string) => boolean): Generator<void, T, void> {
    const seen = new Map<string, string>();
    const done = new Set<object>();
    const own = (text: string): string => {
        if (!text || keep?.(text)) return text;
        if (text.length > SHARED_MAX) return ownCopy(text);
        let copy = seen.get(text);
        if (copy === undefined) {
            copy = ownCopy(text);
            seen.set(copy, copy);
        }
        return copy;
    };
    const todo: object[] = [];
    const next = (value: unknown): void => { if (value && typeof value === 'object') todo.push(value); };
    next(root);
    let walked = 0;
    while (todo.length) {
        const at = todo.pop()!;
        if (done.has(at)) continue;
        done.add(at);
        if (at instanceof Map) {
            const entries = [...at];
            at.clear();
            for (const [k, v] of entries) {
                at.set(typeof k === 'string' ? own(k) : k, typeof v === 'string' ? own(v) : v);
                next(v);
            }
            walked += entries.length;
        } else if (at instanceof Set) {
            const values = [...at];
            at.clear();
            for (const v of values) {
                at.add(typeof v === 'string' ? own(v) : v);
                next(v);
            }
            walked += values.length;
        } else if (Array.isArray(at)) {
            for (let i = 0; i < at.length; i++) {
                const v: unknown = at[i];
                if (typeof v === 'string') at[i] = own(v);
                else next(v);
            }
            walked += at.length;
        } else {
            const record = at as Record<string, unknown>;
            for (const key of Object.keys(record)) {
                const v = record[key];
                if (typeof v === 'string') record[key] = own(v);
                else next(v);
                walked++;
            }
        }
        if (walked >= WALK_STEP) {
            walked = 0;
            yield;
        }
    }
    return root;
}
