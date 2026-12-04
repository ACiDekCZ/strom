import { describe, it, expect } from 'vitest';
import { ftResRowHtml } from '../fulltext-research-rows.js';
import { parseQuery } from '../fulltext-query.js';
import { setLanguage } from '../../strings.js';

setLanguage('en');

describe('a row of the research (spec 165 §2: the research\'s snippet without markdown)', () => {
    it('the research\'s cut loses its bold, italic and link marks, the match marked', () => {
        const html = ftResRowHtml({
            hit: {
                id: 'P12', type: 'person', label: 'Marie Hrotková', field: 'story',
                snippet: '…se narodila **14. ledna 1931** v *Brodci*, viz [matrika](https://example.org/m)…',
            },
        }, parseQuery('ledna'));
        expect(html).toContain('se narodila 14. <mark>ledna</mark> 1931 v Brodci, viz matrika…');
        expect(html).not.toContain('**');
        expect(html).not.toContain('example.org');
    });
    it('a bold run the research cut leaves no stray marks', () => {
        const html = ftResRowHtml({ hit: { id: 'P12', type: 'person', label: 'Marie', field: 'note', snippet: '…1931** v Brodci, **mlýn' } }, parseQuery('brodci'));
        expect(html).toContain('…1931 v <mark>Brodci</mark>, mlýn');
    });
    it('a name, a title or a transcript of the research is shown as written (N1)', () => {
        const row = (field: string | undefined, snip: string): string =>
            ftResRowHtml({ hit: { id: 'D3', type: 'document', label: 'Sken', ...(field ? { field } : {}), snippet: snip } }, parseQuery('scan'));
        expect(row('name', '_scan_.jpg')).toContain('_<mark>scan</mark>_.jpg');
        expect(row('transcript', 'viz __init__ a /_x_/scan')).toContain('viz __init__ a /_x_/<mark>scan</mark>');
        // A note, or a hit of an older research without a field, still read as prose.
        expect(row('note', 'nalezen **scan** matriky')).toContain('nalezen <mark>scan</mark> matriky');
        expect(row(undefined, 'nalezen **scan** matriky')).toContain('nalezen <mark>scan</mark> matriky');
    });
});
