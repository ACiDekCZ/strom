/**
 * "+ N more" at the places of the family pages (1228): the fold and what it
 * opens in the saved file and in the set of files (ZIP), the whole list on
 * one axis, the labels in four languages, and the living: a place only a
 * protected living person has is in neither part, nor in the count.
 */

import { describe, expect, it } from 'vitest';
import { buildPageSet, PageSet } from '../family-pages.js';
import { buildPageSetFilesAsync, buildPageSetHtml } from '../family-pages-html.js';
import { getStringsForLang } from '../strings.js';
import { Person, PersonId, StromData } from '../types.js';
import { denseLineFixture } from './helpers/dense-line-fixture.js';
import { TP_NOW } from './helpers/tree-pages-fixture.js';

const SECRET = 'Tajnůvka nad Skrytkou';

/** The crowded line with its last member living, in a hamlet nobody else has. */
function withLiving(): StromData {
    const { data } = denseLineFixture();
    const ids = Object.keys(data.persons) as PersonId[];
    const last = data.persons[ids[ids.length - 1]];
    const child = {
        id: 'dl-live' as PersonId, firstName: 'Radovan', lastName: 'Lhotecký', gender: 'male', isPlaceholder: false, isLiving: true,
        parentIds: [last.id], childIds: [], partnerships: [], birthDate: '2001', birthPlace: SECRET,
        events: [{ id: 'dl-live-1', type: 'residence', date: '2019', place: SECRET }],
    } as unknown as Person;
    last.childIds = [child.id];
    data.persons[child.id] = child;
    return data;
}
const pageSet = (data: StromData, privacy: 'full' | 'protected' | undefined): PageSet => buildPageSet(data, { kind: 'tree' }, {
    lang: 'cs', now: TP_NOW, timelines: true, ...(privacy ? { privacy } : {}),
} as Parameters<typeof buildPageSet>[2]);
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;
const folds = (html: string): string[] => [...html.matchAll(/<span class="sp-morepl-n">([^<]*)<\/span><span class="sp-morepl-less">([^<]*)</g)].map(m => `${m[1]}|${m[2]}`);

describe('"+ N more" places', () => {
    const fx = denseLineFixture();

    it('the saved file: four folds with every place behind them', () => {
        const html = buildPageSetHtml(pageSet(fx.data, 'full'));
        // The introduction, the line's header, its chart, its timeline.
        expect(folds(html)).toEqual(['+ 228 dalších|Méně', '+ 228 dalších|Méně', '+ 225 dalších|Méně', '+ 225 dalších|Méně']);
        expect(count(html, /class="sp-bar-row sp-bar-row--place"/g)).toBe(231);
        expect(count(html, /class="sp-tl-lab sp-tl-lab--pl[ "]/g)).toBe(231);
        expect(count(html, /class="sp-tl-r sp-tl-r--pl[ "]/g)).toBe(231);
        // A fold inside a paragraph would end it.
        for (const p of html.matchAll(/<p[ >][\s\S]*?<\/p>/g)) expect(p[0]).not.toContain('<details');
    });

    it('the set of files (ZIP) has them in its pages', async () => {
        const files = await buildPageSetFilesAsync(pageSet(fx.data, 'full'));
        const pages = files.filter(f => f.path.endsWith('.html') && typeof f.data === 'string');
        expect(pages.flatMap(f => folds(f.data as string)).sort()).toEqual(['+ 225 dalších|Méně', '+ 225 dalších|Méně', '+ 228 dalších|Méně', '+ 228 dalších|Méně']);
        const css = files.filter(f => f.path.endsWith('.css')).map(f => f.data).join('');
        expect(css).toContain('.sp-morepl[open] ~ .sp-rest');
    });

    it('a place of a protected living person alone is neither shown, opened nor counted', async () => {
        const open = buildPageSetHtml(pageSet(withLiving(), 'full'));
        expect(open).toContain(SECRET);
        expect(folds(open)[0]).toBe('+ 229 dalších|Méně');
        const set = pageSet(withLiving(), undefined);
        const html = buildPageSetHtml(set);
        expect(html).not.toContain('Tajnůvka');
        expect(folds(html)).toEqual(['+ 228 dalších|Méně', '+ 228 dalších|Méně', '+ 225 dalších|Méně', '+ 225 dalších|Méně']);
        for (const f of await buildPageSetFilesAsync(set)) if (typeof f.data === 'string') expect(f.data, f.path).not.toContain('Tajnůvka');
    });

    it('the labels', () => {
        const at = (lang: 'cs' | 'en' | 'de' | 'pl'): string[] => {
            const F = getStringsForLang(lang).familyPages;
            return [...[1, 3, 46].map(n => F.morePlaces(n)), F.fewerPlaces];
        };
        expect(at('cs')).toEqual(['+ 1 další', '+ 3 další', '+ 46 dalších', 'Méně']);
        expect(at('en')).toEqual(['+ 1 more', '+ 3 more', '+ 46 more', 'Less']);
        expect(at('de')).toEqual(['+ 1 weiterer', '+ 3 weitere', '+ 46 weitere', 'Weniger']);
        expect(at('pl')).toEqual(['+ 1 kolejna', '+ 3 kolejne', '+ 46 kolejnych', 'Mniej']);
    });
});
