/** The research's images in the book and the saved pages (B094): which sources they ask for, and the stand-ins they are built with. */
import { describe, expect, it } from 'vitest';
import { bookImageSources } from '../book.js';
import { defaultBookOptions, type BookOptions } from '../book-options.js';
import { excerptStandIns } from '../image-standin.js';
import type { SourceExcerpt, StromData } from '../types.js';

/** Karel (1850–1910) and Jana (1855–1920) with their living son Petr and his wife; a source of each kind. */
function tree(): StromData {
    const src = (id: string, clips: string[]) => ({ id, title: id, imageHeld: 'scope', heldClips: clips });
    return {
        persons: {
            karel: { id: 'karel', firstName: 'Karel', lastName: 'Zkouška', gender: 'male', partnerships: ['u1'], parentIds: [], childIds: ['petr'],
                birthDate: '1850', birthSourceIds: ['birth', 'birth2'], deathDate: '1910', sourceIds: ['other'] },
            jana: { id: 'jana', firstName: 'Jana', lastName: 'Nová', gender: 'female', partnerships: ['u1'], parentIds: [], childIds: ['petr'], birthDate: '1855', deathDate: '1920' },
            petr: { id: 'petr', firstName: 'Petr', lastName: 'Zkouška', gender: 'male', partnerships: ['u2'], parentIds: ['karel', 'jana'], childIds: [], birthDate: '2001', birthSourceIds: ['living'] },
            eva: { id: 'eva', firstName: 'Eva', lastName: 'Malá', gender: 'female', partnerships: ['u2'], parentIds: [], childIds: [], birthDate: '2002' },
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'karel', person2Id: 'jana', childIds: ['petr'], status: 'married', startDate: '1875', sourceIds: ['wedding'] },
            u2: { id: 'u2', person1Id: 'petr', person2Id: 'eva', childIds: [], status: 'married' },
        },
        sources: Object.fromEntries([src('birth', ['c1', 'c2']), src('birth2', ['c3']), src('other', ['c4']), src('wedding', ['c5']), src('living', ['c6']), src('uncited', ['c7'])].map(s => [s.id, s])),
    } as unknown as StromData;
}
const now = new Date('2026-12-25T12:00:00Z');
const book = (more: Partial<BookOptions>): BookOptions =>
    ({ ...defaultBookOptions('en'), selection: { kind: 'tree' }, privacy: 'full', ...more });
const ask = (more: Partial<BookOptions>, data = tree(), wanted = new Set(Object.keys(data.sources!))): Record<string, string[] | undefined> =>
    Object.fromEntries(bookImageSources(data, book(more), wanted, { now }).map(s => [s.id, s.heldClips]));

describe('the sources whose images a book shows', () => {
    it('all: every cited source of the people it describes, with every image', () => {
        expect(ask({ detail: 'all' })).toEqual({ birth: ['c1', 'c2'], birth2: ['c3'], other: ['c4'], wedding: ['c5'], living: ['c6'] });
    });
    it('standard: one image under a birth, a death and a marriage', () => {
        expect(ask({ detail: 'normal' })).toEqual({ birth: ['c1'], wedding: ['c5'], living: ['c6'] });
    });
    it('brief, or nothing wanted: none', () => {
        expect(ask({ detail: 'brief' })).toEqual({});
        expect(ask({ detail: 'all' }, tree(), new Set())).toEqual({});
    });
    it.each(['anonymous', 'initials', 'omit'] as const)('a living person protected (%s): no source of theirs alone', privacy => {
        const got = ask({ detail: 'all', privacy } as Partial<BookOptions>);
        expect(got.living).toBeUndefined();
        expect(got.birth).toEqual(['c1', 'c2']);
    });
});

describe('an output’s images as stand-ins', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    it('the text carries none of the image until it is written, and gives way after the release', async () => {
        const held = await excerptStandIns({ a: [{ clip: 'c1', dataUrl: PNG } as SourceExcerpt] });
        const url = held.excerpts.a[0].dataUrl;
        expect(url).not.toBe(PNG);
        expect(url).toContain('STROMPOOL');
        expect(held.excerpts.a[0].clip).toBe('c1');
        held.release();
        held.release();
    });
    it('what is not an inline image stays as it is', async () => {
        const held = await excerptStandIns({ a: [{ clip: 'c1', dataUrl: 'x' } as SourceExcerpt] });
        expect(held.excerpts.a[0].dataUrl).toBe('x');
        held.release();
    });
});
