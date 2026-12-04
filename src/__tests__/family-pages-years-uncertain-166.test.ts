/**
 * The family pages and the Gift write a year as it is known, with the book's
 * formatter (spec 166 C19, 1204-app-integrace): the tree's header, a line's
 * generations and its axis ("~1798 Geburt"), "Other families", the index of
 * places, the map of places and a place lived on the life chart keep the
 * estimate or the bound of the record a span starts or ends with
 * ("~1798–1861", "~1775–<1850"). A death's age is not exact when a date is
 * not. All people are invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildPageSet, pageSetPlaces, type PageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { collectRodPlacePoints } from '../person-page-map.js';
import { lifeChartInput, residenceLabel } from '../person-page-chart.js';
import { buildRodTimeline } from '../rod-timeline.js';
import { placeKey } from '../places.js';
import type { PersonId, StromData } from '../types.js';
import { quastTree } from './helpers/quast-tree.js';

const NOW = new Date(2026, 11, 4, 14, 0, 0);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function tree(): StromData {
    const data = quastTree();
    data.places = {
        [placeKey('Altweil')]: { lat: 50.10, lon: 14.40 },
        [placeKey('Neustein')]: { lat: 49.90, lon: 14.80 },
    };
    return data;
}

function pages(): { set: PageSet; html: string; text: string } {
    const set = buildPageSet(tree(), { kind: 'tree' }, { lang: 'de', privacy: 'full', now: NOW, timelines: true }, { treeName: 'Quast' });
    const html = buildPageSetHtml(set);
    const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
        .replace(/<[^>]+>/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/\s+/g, ' ');
    return { set, html, text };
}

/** The page section of a slug: up to the next page section. */
function section(html: string, slug: string): string {
    const open = html.lastIndexOf('<section class="sp-page', html.indexOf(`" id="${slug}"`));
    const next = html.indexOf('<section class="sp-page', open + 1);
    return html.slice(open, next < 0 ? html.length : next);
}

describe('family pages: an estimated year as "~1798" (spec 166 C19)', () => {
    it('the tree\'s header, a line\'s generations and "Other families" keep the estimate', () => {
        const { text } = pages();
        expect(text).toContain('Stammbaum Quast ~1775–1930');
        expect(text).toContain('1 Person · geboren ~1798');
        expect(text).toContain('Fenchelmoor 2 Personen · ~1775–<1850');
        expect(text).not.toMatch(/geboren 1798\b|· 1775–1850/);
    });

    it('a line\'s chart bars say the estimate in their title', () => {
        const { html } = pages();
        expect(html).toContain('title="~1798–1861"');
        expect(html).not.toContain('title="1798–1861"');
    });

    it('the index and the map of places: the first and the last year as their records show them', () => {
        const { set, html } = pages();
        const altweil = pageSetPlaces(set).find(p => p.key === placeKey('Altweil'))!;
        expect(altweil.fromLabel).toBe('~1798');
        expect(html).toContain('<span class="sp-ix-y">~1798–1861</span>');
        expect(set.mapSlug).toBeTruthy();
        const map = section(html, set.mapSlug!);
        expect(map).toMatch(/Altweil<\/b> · <span class="pp-map-ev">~1798–1861 · \d+ Personen<\/span>/);
        const point = collectRodPlacePoints(tree(), ['brunhart', 'lisandra', 'ansgarius'] as PersonId[])
            .find(p => p.placeKey === placeKey('Altweil'))!;
        expect(point).toMatchObject({ from: 1798, to: 1861, fromLabel: '~1798', yearLabel: '~1798–1861' });
        // Lisandra alone: died before 1850.
        const hers = collectRodPlacePoints(tree(), ['lisandra'] as PersonId[])[0];
        expect(hers.yearLabel).toMatch(/–<1850$/);
    });

    it('a line\'s timeline: "~1798 Geburt", ">1880 Tod", the period and the generations with the estimate; the age of a vague death only about', () => {
        const { set, html } = pages();
        const rodId = set.protectedTree.lineages.rodByPerson.get('brunhart' as PersonId)!;
        const tl = buildRodTimeline({ prot: set.protectedTree, rodId, lang: 'de', now: NOW })!;
        const of = (id: string, kind: string) => tl.events.find(e => e.personId === id && e.kind === kind)!;
        expect(of('brunhart', 'birth').yearLabel).toBe('~1798');
        expect(of('jorinde', 'death').yearLabel).toBe('>1880');
        expect(of('taddeo', 'birth').yearLabel).toBeUndefined();
        expect(tl.period?.fromLabel).toBe('~1798');
        expect(tl.generations[0]).toMatchObject({ from: 1798, to: 1861, fromLabel: '~1798', toLabel: '1861' });
        // Born about 1798, died 1861: about 62 or 63; born about 1829, died after 1880: no age.
        expect(of('brunhart', 'death').age?.kind).toBe('about');
        expect(of('jorinde', 'death').age).toBeUndefined();
        const page = html.slice(html.indexOf('class="sp-page sp-page--rodTimeline"'));
        expect(page).toContain('<span class="sp-tl-y">~1798</span>');
        expect(page).toContain('<span class="sp-tl-y">&gt;1880</span>');
        expect(page).toContain('title="I · ~1798–1861"');
        expect(page).toMatch(/Altweil, Alter etwa 6\d/);
        expect(page).not.toMatch(/<span class="sp-tl-y">1798<\/span>/);
    });

    it('a place lived on the life chart: "Altweil ~1798–1861"', () => {
        const input = lifeChartInput(tree(), 'brunhart' as PersonId, { now: NOW.getFullYear() })!;
        expect(input.residence[0]).toMatchObject({ fromLabel: '~1798', toLabel: '1861' });
        expect(residenceLabel(input.residence[0], false)).toBe('Altweil ~1798–1861');
        expect(residenceLabel({ from: 1916.2, to: 1916.9, place: 'Bristol' }, false)).toBe('Bristol 1916');
    });
});
