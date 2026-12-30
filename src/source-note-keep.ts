/**
 * A source's note edited here and not sent yet, when a version of the
 * research is loaded over the tree. The research composes that one text of
 * several notes and of lines of its own (its book, the evidence …), so the
 * edit is put into its version line by line against the version the tree
 * builds on (`base`): what the research changed meanwhile comes too, and the
 * next send never reads its new lines as taken off here. The tie still builds
 * on the research's own note (withResearchNotes), so the edit goes with the
 * next send.
 */

import type { Source, StromData } from './types.js';
import { diffLines } from './line-diff.js';

/** Lines `start`..`end` (exclusive) of the base replaced by `lines`. */
interface Hunk { start: number; end: number; lines: string[] }

const linesOf = (text: string): string[] => text ? text.replace(/\r\n?/g, '\n').split('\n') : [];

/** What `text` changes of `base`, and the lines it keeps of it as `text` writes them (by their index in the base). */
function hunksOf(base: string, text: string): { hunks: Hunk[]; same: Map<number, string> } {
    const same = new Map<number, string>();
    if (!base || !text) {
        const end = linesOf(base).length;
        const lines = linesOf(text);
        return { hunks: end || lines.length ? [{ start: 0, end, lines }] : [], same };
    }
    const hunks: Hunk[] = [];
    let at = 0;
    let open: Hunk | null = null;
    for (const part of diffLines(base, text)) {
        if (part.op === 'same') {
            same.set(at++, part.text);
            open = null;
            continue;
        }
        if (!open) hunks.push(open = { start: at, end: at, lines: [] });
        if (part.op === 'del') open.end = ++at;
        else open.lines.push(part.text);
    }
    return { hunks, same };
}

/** Do the two change the same lines (or add at the same place)? */
function meet(a: Hunk, b: Hunk): boolean {
    if (a.start === b.start && a.end === b.end) return true;
    return a.start < b.end && b.start < a.end;
}

/**
 * `theirs` with what `mine` changed of `base`, by lines. Where both changed
 * the same lines, nothing written on either side goes: theirs, then the lines
 * written here.
 */
export function mergeNoteEdit(base: string, mine: string, theirs: string): string {
    if (theirs === base || mine === theirs) return mine;
    if (mine === base) return theirs;
    const was = linesOf(base);
    const a = hunksOf(base, mine);
    const b = hunksOf(base, theirs);
    /** The lines `from`..`to` of the base as one side has them. */
    const side = (hunks: Hunk[], from: number, to: number): string[] => {
        const out: string[] = [];
        let at = from;
        for (const h of hunks) {
            out.push(...was.slice(at, h.start), ...h.lines);
            at = h.end;
        }
        out.push(...was.slice(at, to));
        return out;
    };
    const out: string[] = [];
    let [i, j, at] = [0, 0, 0];
    const keepTo = (to: number): void => { for (; at < to; at++) out.push(b.same.get(at) ?? was[at]); };
    while (i < a.hunks.length || j < b.hunks.length) {
        const x = a.hunks[i];
        const y = b.hunks[j];
        if (!x || !y || !meet(x, y)) {
            // An addition right before a changed line goes before it.
            const first = !y || (x && (x.start < y.start || (x.start === y.start && x.end <= y.end))) ? x : y;
            if (first === x) i++; else j++;
            keepTo(first.start);
            out.push(...first.lines);
            at = first.end;
            continue;
        }
        const from = Math.min(x.start, y.start);
        let to = Math.max(x.end, y.end);
        const mineOf = [x];
        const theirsOf = [y];
        i++; j++;
        for (let more = true; more;) {
            more = false;
            if (i < a.hunks.length && a.hunks[i].start < to) { to = Math.max(to, a.hunks[i].end); mineOf.push(a.hunks[i++]); more = true; }
            if (j < b.hunks.length && b.hunks[j].start < to) { to = Math.max(to, b.hunks[j].end); theirsOf.push(b.hunks[j++]); more = true; }
        }
        keepTo(from);
        const before = new Set(was.slice(from, to));
        const here = side(mineOf, from, to);
        const there = side(theirsOf, from, to);
        // Theirs without what was taken off here, then what was written here.
        out.push(...there.filter(l => !before.has(l) || here.includes(l)), ...here.filter(l => !before.has(l) && !there.includes(l)));
        at = to;
    }
    keepTo(was.length);
    return out.join('\n').replace(/^\n+|\n+$/g, '');
}

/** The sources with the research's number no other source of the tree has, by it. */
function byRefn(data: StromData): Map<string, Source> {
    const seen = new Map<string, Source | null>();
    for (const src of Object.values(data.sources ?? {})) {
        const refn = src?.refn?.trim();
        if (refn) seen.set(refn, seen.has(refn) ? null : src);
    }
    return new Map([...seen].filter((e): e is [string, Source] => !!e[1]));
}

function withNotes(data: StromData, notes: ReadonlyMap<string, string>): StromData {
    if (!notes.size) return data;
    const sources = { ...data.sources };
    for (const [id, note] of notes) {
        const { note: _was, ...rest } = sources[id as keyof typeof sources] as Source;
        // (The note stays at its place among the fields: the fingerprint counts their order.)
        sources[id as keyof typeof sources] = !note ? rest : 'note' in sources[id as keyof typeof sources]
            ? { ...sources[id as keyof typeof sources], note } : { ...rest, note };
    }
    return { ...data, sources };
}

/**
 * `next` (a version of the research) with the sources' notes edited, added or
 * taken off in `previous` since `base`, the research's version the tree
 * builds on (null: not known, or nothing unsent – `next` as it is). Sources
 * are matched by the research's number; one the version no longer has keeps
 * nothing. Neither input is changed.
 */
export function keepSourceNotes(next: StromData, previous: StromData, base: StromData | null | undefined): StromData {
    if (!base) return next;
    const [theirs, bases] = [byRefn(next), byRefn(base)];
    const notes = new Map<string, string>();
    for (const [refn, src] of byRefn(previous)) {
        const there = theirs.get(refn);
        const was = base.sources?.[src.id] ?? bases.get(refn);
        if (!there || !was) continue;
        const [before, here, now] = [was.note ?? '', src.note ?? '', there.note ?? ''];
        if (here === before) continue;
        const note = mergeNoteEdit(before, here, now);
        if (note !== now) notes.set(there.id, note);
    }
    return withNotes(next, notes);
}

/**
 * `loaded` with the research's own notes where the load kept an edit of one
 * (`kept`: the version as it was loaded, `research`: as it came): what the
 * tree builds on, so the edits kept are still to send. `loaded` itself when
 * none was kept.
 */
export function withResearchNotes(loaded: StromData, kept: StromData, research: StromData): StromData {
    const [ours, theirs] = [byRefn(kept), byRefn(research)];
    const notes = new Map<string, string>();
    for (const [refn, src] of byRefn(loaded)) {
        const there = theirs.get(refn);
        if (there && (ours.get(refn)?.note ?? '') !== (there.note ?? '')) notes.set(src.id, there.note ?? '');
    }
    return withNotes(loaded, notes);
}
