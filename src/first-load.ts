/**
 * The first load of a research's tree, noted while it runs (0102): a phone may take the page's memory away in the
 * middle of it, and the page then starts anew with nothing said. What the note names is loaded again by itself when
 * the page is back; after MAX_BY_ITSELF loads that ended the page one after another, only when the person asks.
 * localStorage: written at once, whatever happens to the page next.
 */

const KEY = 'strom-first-load';
/** Loads in a row that ended the page, after which none starts by itself. */
const MAX_BY_ITSELF = 2;

interface FirstLoadNote {
    /** The research's id. */
    research: string;
    /** The loads begun in a row, this one included. */
    tries: number;
}

function read(): FirstLoadNote | null {
    try {
        const note = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<FirstLoadNote> | null;
        return note && typeof note.research === 'string' && typeof note.tries === 'number' ? { research: note.research, tries: note.tries } : null;
    } catch {
        return null;
    }
}

/** A first load of the research begins. */
export function firstLoadBegins(researchId: string): void {
    const research = researchId.toLowerCase();
    const before = read();
    try {
        localStorage.setItem(KEY, JSON.stringify({ research, tries: before?.research === research ? before.tries + 1 : 1 } satisfies FirstLoadNote));
    } catch { /* no storage: nothing is loaded again by itself */ }
}

/** It ended in this page, whatever its end (the tree stored, cancelled, its failure said). */
export function firstLoadEnded(researchId: string): void {
    if (read()?.research !== researchId.toLowerCase()) return;
    try { localStorage.removeItem(KEY); } catch { /* no storage */ }
}

/** The page ended during a first load of this research. */
export function firstLoadInterrupted(researchId: string): boolean {
    return read()?.research === researchId.toLowerCase();
}

/** Another load of it may start by itself. */
export function firstLoadMayRepeat(researchId: string): boolean {
    const note = read();
    return note?.research !== researchId.toLowerCase() || note.tries <= MAX_BY_ITSELF;
}
