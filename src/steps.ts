/**
 * A long computation as a generator: it yields where the page may be let go
 * (src/ui/in-parts.ts runs it so), or it is run at once by `runToEnd`. Both
 * give the same result.
 */
export function runToEnd<T>(steps: Generator<unknown, T, void>): T {
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
    }
}
