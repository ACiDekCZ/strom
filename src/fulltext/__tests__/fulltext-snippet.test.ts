import { describe, it, expect } from 'vitest';
import { snippet, matchRanges, FT_SNIPPET_MAX, ftHitSnippet, ftProseText } from '../fulltext-snippet.js';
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
    it('a story\'s markdown is left out, the match marked in the plain text (spec 165 §2)', () => {
        const story = (text: string, q: string): string => ftHitSnippet({ fieldKey: 'text', snippetSource: text }, parseQuery(q));
        expect(story('Marie se narodila **14. ledna 1931** v [Brodci](https://example.org/brodec).', 'ledna'))
            .toBe('Marie se narodila 14. <mark>ledna</mark> 1931 v Brodci.');
        expect(ftHitSnippet({ fieldKey: 'note', snippetSource: '## Dětství\n- narodila se **v Brodci**' }, parseQuery('"narodila se v brodci"')))
            .toBe('Dětství <mark>narodila se v Brodci</mark>');
        // A long story: the snippet's place counts in the plain text, no mark is cut into it.
        const long = `${'**Slovo** '.repeat(40)}a **mlýn vyhořel** roku 1842.${' Další věta.'.repeat(20)}`;
        const out = story(long, '"mlyn vyhorel"');
        expect(out).toContain('<mark>mlýn vyhořel</mark>');
        expect(out).not.toContain('*');
        expect(out.startsWith('…Slovo')).toBe(true);
    });
    it('a field that is not a story or a note is shown as written (spec 165 §2, N1)', () => {
        // A file's name, a REFN, a source's reference, a call number, a name: their underscores and stars stay.
        expect(ftHitSnippet({ fieldKey: 'mediaName', snippetSource: '_scan_.jpg' }, parseQuery('scan'))).toBe('_<mark>scan</mark>_.jpg');
        expect(ftHitSnippet({ fieldKey: 'refn', snippetSource: '__init__' }, parseQuery('init'))).toBe('__<mark>init</mark>__');
        expect(ftHitSnippet({ fieldKey: 'reference', snippetSource: 'C:\\archiv\\_x_\\matrika.pdf' }, parseQuery('matrika')))
            .toBe('C:\\archiv\\_x_\\<mark>matrika</mark>.pdf');
        expect(ftHitSnippet({ fieldKey: 'callNumber', snippetSource: 'https://example.org/_x_/kv-n-3' }, parseQuery('kv')))
            .toBe('https://example.org/_x_/<mark>kv</mark>-n-3');
        expect(ftHitSnippet({ fieldKey: 'name', snippetSource: 'Jan *Hrotek*' }, parseQuery('jan'))).toBe('<mark>Jan</mark> *Hrotek*');
        expect(ftProseText('mediaName', '_scan_.jpg')).toBe('_scan_.jpg');
        // A story with the same name in it still loses its bold.
        expect(ftHitSnippet({ fieldKey: 'text', snippetSource: 'Snímek **_scan_.jpg** z matriky' }, parseQuery('matriky')))
            .not.toContain('**');
    });
    it('matchRanges joins touching and overlapping matches', () => {
        expect(matchRanges('mlynarka', parseQuery('mlyn nark'))).toEqual([[0, 7]]);
    });
});
