import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildFtIndex, FT_TYPES, type FtType } from '../fulltext-index.js';
import { searchFt, type FtHit } from '../fulltext-search.js';
import { parseQuery } from '../fulltext-query.js';
import { ftChipsHtml, ftFieldLabel, ftGroupHeadHtml, ftHitKey, ftHitRowHtml, ftRowParts } from '../fulltext-rows.js';
import { setLanguage, getCurrentLanguage, strings } from '../../strings.js';
import { hrotekTree, VAVRINEC } from './ft-fixture.js';

let lang: ReturnType<typeof getCurrentLanguage>;
beforeAll(() => { lang = getCurrentLanguage(); setLanguage('en'); });
afterAll(() => setLanguage(lang));

function hitsOf(q: string, type: FtType): FtHit[] {
    const data = hrotekTree();
    const index = buildFtIndex(data, 1);
    return searchFt(index, parseQuery(q)).find(g => g.type === type)?.hits ?? [];
}

describe('the rows of the search of the tree (spec 165 §2)', () => {
    it('a story names its owner, its own title after the name, the match marked in the snippet', () => {
        const data = hrotekTree();
        const hit = hitsOf('postavil', 'story').find(h => h.kind !== 'couple')!;
        expect(hit).toBeTruthy();
        const parts = ftRowParts(hit, data, parseQuery('postavil'));
        expect(parts.name).toContain('Vavřinec');
        expect(parts.complement).toBe('Mlynář z Brodce');
        expect(parts.snip).toContain('<mark>');
        expect(parts.label.startsWith(`${strings.search.ft.group.story}, `)).toBe(true);
        const html = ftHitRowHtml(hit, data, parseQuery('postavil'));
        expect(html).toContain(`data-hit="${ftHitKey(hit)}"`);
        expect(html).toContain('role="option"');
        expect(html).toContain('person-picker-snip');
    });

    it('a file\'s name and a REFN stay as written in the row, a story still without its bold (N1)', () => {
        const data = hrotekTree();
        data.media!.m1.name = '_scan_.jpg';
        const person = Object.values(data.persons).find(p => p.refn)!;
        person.refn = '__init__';
        const story = Object.values(data.persons).find(p => p.story?.text)!;
        story.story!.text = `Mlýn **postavil** roku 1842. ${story.story!.text}`;
        const index = buildFtIndex(data, 1);
        const row = (q: string, type: FtType): string => {
            const hit = searchFt(index, parseQuery(q)).find(g => g.type === type)!.hits[0];
            return ftHitRowHtml(hit, data, parseQuery(q));
        };
        expect(row('scan', 'media')).toContain('· _scan_.jpg');
        expect(row('init', 'person')).toContain('__<mark>init</mark>__');
        const html = row('postavil', 'story');
        expect(html).toContain('Mlýn <mark>postavil</mark> roku 1842.');
        expect(html).not.toContain('**');
    });

    it('a hypothesis reads by its number, its person after it', () => {
        const data = hrotekTree();
        const hit = hitsOf('H22', 'research')[0];
        expect(hit).toBeTruthy();
        const parts = ftRowParts(hit, data, parseQuery('H22'));
        expect(parts.name).toBe(strings.search.ft.hypo('H22'));
        expect(parts.complement).toBe('Vavřinec Hrotek');
    });

    it('a source found by its title has no snippet, its archive after the name', () => {
        const data = hrotekTree();
        const hit = hitsOf('mlyny', 'source').find(h => h.id === 's2')!;
        expect(hit).toBeTruthy();
        const parts = ftRowParts(hit, data, parseQuery('mlyny'));
        expect(parts.name).toContain('<mark>');
        expect(parts.snip).toBe('');
        const s1 = hitsOf('talvensky', 'source').find(h => h.id === 's1')!;
        expect(ftRowParts(s1, data, parseQuery('talvensky')).complement).toBe('Archiv Talvín');
    });

    it('a row escapes what the tree holds', () => {
        const data = hrotekTree();
        data.sources!.s2.title = 'Mlýny <b>na</b> "Talvě"';
        const index = buildFtIndex(data, 2);
        const hit = searchFt(index, parseQuery('mlyny')).find(g => g.type === 'source')!.hits.find(h => h.id === 's2')!;
        const html = ftHitRowHtml(hit, data, parseQuery('mlyny'));
        expect(html).not.toContain('<b>');
        expect(html).toContain('&lt;b&gt;');
    });

    it('the field labels: occupation, transcript; a field without one', () => {
        expect(ftFieldLabel('occupation')).toBe(strings.search.ft.field.occupation);
        expect(ftFieldLabel('transcript')).toBe(strings.search.ft.field.transcript);
        expect(ftFieldLabel('name' as never)).toBe('');
    });

    it('a group heading "Stories · 3", not an option', () => {
        const html = ftGroupHeadHtml('story', 3);
        expect(html).toContain('Stories · 3');
        expect(html).toContain('role="presentation"');
        expect(html).not.toContain('role="option"');
    });
});

describe('the type chips (spec 165 §3)', () => {
    const counts = new Map<FtType, number>([['person', 4], ['story', 2], ['source', 1]]);

    it('All with the total first, then the types with results in the groups\' order', () => {
        const html = ftChipsHtml(counts, null, FT_TYPES);
        const types = [...html.matchAll(/data-type="([a-z]+)"/g)].map(m => m[1]);
        expect(types).toEqual(['all', 'person', 'story', 'source']);
        expect(html).toContain('>All 7</button>');
        expect(html).toMatch(/data-type="all" tabindex="0"/);
        expect(html.match(/role="checkbox"/g)).toHaveLength(4);
        expect(html).toMatch(/aria-checked="true" data-type="all"/);
    });

    it('a chosen type without results stays, dashed, to be turned off', () => {
        const html = ftChipsHtml(counts, new Set<FtType>(['place', 'story']), FT_TYPES);
        expect(html).toMatch(/aria-checked="false" data-type="all"/);
        expect(html).toMatch(/aria-checked="true" data-type="story"/);
        expect(html).toMatch(/research-overview__filter--empty" role="checkbox" aria-checked="true" data-type="place"/);
        expect(html).toContain('>Places 0</button>');
    });

    it('the person of the fixture is in the people group (the rows are for the other types)', () => {
        expect(hitsOf('mlynar', 'person').some(h => h.id === VAVRINEC)).toBe(true);
    });
});
