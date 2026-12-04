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
});
