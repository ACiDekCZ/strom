import { describe, expect, it } from 'vitest';
import { keepSourceNotes, mergeNoteEdit, withResearchNotes } from '../source-note-keep.js';
import type { StromData } from '../types.js';

/** A source's note edited here and not sent stays when the research's version is loaded over the tree. */

const tree = (notes: Record<string, string | undefined>, prefix = 'a'): StromData => ({
    persons: {}, partnerships: {},
    sources: Object.fromEntries(Object.entries(notes).map(([refn, note]) =>
        [`${prefix}-${refn}`, { id: `${prefix}-${refn}`, title: `Matrika ${refn}`, refn, ...(note === undefined ? {} : { note }) }])),
} as unknown as StromData);
const noteOf = (d: StromData, refn: string) => Object.values(d.sources ?? {}).find(s => s.refn === refn)!.note;

describe('keepSourceNotes', () => {
    const base = tree({ S0001: 'old', S0002: undefined, S0003: 'gone' });
    it('an edited, a new and a deleted note stay; an untouched one follows the research', () => {
        const here = tree({ S0001: 'edited', S0002: 'new', S0003: undefined });
        const next = tree({ S0001: 'old', S0002: undefined, S0003: 'gone' }, 'b');
        const kept = keepSourceNotes(next, here, base);
        expect([noteOf(kept, 'S0001'), noteOf(kept, 'S0002'), noteOf(kept, 'S0003')]).toEqual(['edited', 'new', undefined]);
        expect('note' in kept.sources!['b-S0003' as never]).toBe(false);
        expect(noteOf(next, 'S0001')).toBe('old');
        const moved = tree({ S0001: 'theirs', S0002: undefined, S0003: 'gone' }, 'b');
        expect(keepSourceNotes(moved, base, base)).toBe(moved);
    });
    it('no known version to compare with, or a source the version no longer has: the version as it is', () => {
        const here = tree({ S0001: 'edited' });
        const next = tree({ S0001: 'old' }, 'b');
        expect(keepSourceNotes(next, here, null)).toBe(next);
        const without = tree({ S0002: undefined }, 'b');
        expect(keepSourceNotes(without, here, base)).toBe(without);
    });
    it('what the tree builds on keeps the research\'s own note, so the edit is still to send', () => {
        const next = tree({ S0001: 'old', S0002: undefined, S0003: 'gone' });
        const kept = keepSourceNotes(next, tree({ S0001: 'edited', S0002: 'new', S0003: undefined }), base);
        const built = withResearchNotes(kept, kept, next);
        expect(['S0001', 'S0002', 'S0003'].map(r => noteOf(built, r))).toEqual(['old', undefined, 'gone']);
        expect(withResearchNotes(next, next, next)).toBe(next);
    });
});

describe('mergeNoteEdit', () => {
    it('both changed other lines: both changes', () => {
        expect(mergeNoteEdit('a\nb\nc\nd', 'a\nB\nc\nd', 'a\nb\nc\nd\ne')).toBe('a\nB\nc\nd\ne');
        expect(mergeNoteEdit('a\nb\nc\nd', 'a\nc\nd', 'a\nb\nc\nD')).toBe('a\nc\nD');
    });
    it('both changed the same line: theirs, then the one written here', () => {
        expect(mergeNoteEdit('a\nb\nc', 'a\nhere\nc', 'a\nthere\nc')).toBe('a\nthere\nhere\nc');
    });
    it('deleted here, changed there: what the research wrote stays', () => {
        expect(mergeNoteEdit('a\nb', '', 'a\nb')).toBe('');
        expect(mergeNoteEdit('a\nb', '', 'a\nb\nc')).toBe('c');
    });
    it('any cut of the lines: one side alone gives that side, and no written line is lost', () => {
        const words = ['Žofie 👩‍👩‍👧', 'e\u0301 u\u0308', '漢字の註', 'fol. 41', '', 'x', '👍🏽', 'ř'];
        let seed = 7;
        const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
        const text = (tag: string) => Array.from({ length: 1 + rnd(6) }, (_, i) => rnd(3) ? words[rnd(words.length)] : `${tag}${i}`).join('\n');
        const trim = (s: string) => s.replace(/^\n+|\n+$/g, '');
        for (let n = 0; n < 3000; n++) {
            const [base, mine, theirs] = [text('o'), text('m'), text('t')];
            expect(mergeNoteEdit(base, mine, base)).toBe(mine);
            expect(mergeNoteEdit(base, base, theirs)).toBe(theirs);
            const out = mergeNoteEdit(base, mine, theirs);
            const [was, got] = [base.split('\n'), out.split('\n')];
            for (const l of [...trim(mine).split('\n'), ...trim(theirs).split('\n')]) if (l && !was.includes(l)) expect(got, JSON.stringify({ base, mine, theirs, out })).toContain(l);
        }
    });
});
