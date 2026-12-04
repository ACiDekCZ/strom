import { describe, it, expect } from 'vitest';
import { snippet, matchRanges, FT_SNIPPET_MAX } from '../fulltext-snippet.js';
import { parseQuery } from '../fulltext-query.js';

const plain = (html: string): string => html.replace(/<\/?mark>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

describe('snippet', () => {
    it('marks every occurrence of a word, folded', () => {
        expect(snippet('Mlynář v Brodci, mlynářka taky', parseQuery('mlynar')))
            .toBe('<mark>Mlynář</mark> v Brodci, <mark>mlynář</mark>ka taky');
    });
    it('marks a whole phrase as one', () => {
        expect(snippet('Když mlýn vyhořel, postavil nový.', parseQuery('"mlýn vyhořel"')))
            .toBe('Když <mark>mlýn vyhořel</mark>, postavil nový.');
    });
    it('marks across ß → ss in the original text', () => {
        expect(snippet('aus Großhof bei Talvín', parseQuery('grosshof'))).toBe('aus <mark>Großhof</mark> bei Talvín');
        expect(snippet('Großhof', parseQuery('gros'))).toBe('<mark>Groß</mark>hof');
    });
    it('shows a text that fits whole, never cut before its match', () => {
        const title = 'Přepis: oddací matrika Čapkov 1838–1861 (Fíšek, Hrotek)';
        expect(snippet(title, parseQuery('fisek'), title.length))
            .toBe('Přepis: oddací matrika Čapkov 1838–1861 (<mark>Fíšek</mark>, Hrotek)');
        expect(plain(snippet(title, parseQuery('hrotek')))).toBe(title);
    });
    it('escapes HTML', () => {
        expect(snippet('<b>mlýn</b> & "řeka"', parseQuery('mlyn'))).toBe('&lt;b&gt;<mark>mlýn</mark>&lt;/b&gt; &amp; &quot;řeka&quot;');
    });
    it('starts at a word about a third before the match, "…" where it cuts', () => {
        const words = Array.from({ length: 60 }, (_, i) => `slovo${i}`);
        words[40] = 'MLÝN';
        const text = words.join(' ');
        const out = snippet(text, parseQuery('mlyn'));
        expect(out.startsWith('…slovo')).toBe(true);
        expect(out.endsWith('…')).toBe(true);
        const body = plain(out).slice(1, -1);
        expect(body.length).toBeLessThanOrEqual(FT_SNIPPET_MAX);
        // Whole words at both ends.
        expect(text.includes(body)).toBe(true);
        expect(text[text.indexOf(body) - 1]).toBe(' ');
        const before = body.indexOf('MLÝN');
        expect(before).toBeGreaterThan(FT_SNIPPET_MAX / 3 - 12);
        expect(before).toBeLessThanOrEqual(FT_SNIPPET_MAX / 3);
    });
    it('white space reads as one space; no match: the beginning', () => {
        expect(snippet('mlýn\n\n  vyhořel', parseQuery('vyhorel'))).toBe('mlýn <mark>vyhořel</mark>');
        expect(snippet('  Krátký text', parseQuery('nic'))).toBe('Krátký text');
        expect(snippet('', parseQuery('nic'))).toBe('');
    });
    it('matchRanges joins touching and overlapping matches', () => {
        expect(matchRanges('mlynarka', parseQuery('mlyn nark'))).toEqual([[0, 7]]);
    });
});
