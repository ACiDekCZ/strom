/**
 * A union that never was a marriage (partners, separated) on the person page,
 * the family pages and the Gift (spec 166 X2, 1204-app-integrace): the life
 * chart marks its start with the unmarried partnership's sign "⚯" and
 * "Beginn der Beziehung", its legend says "Partnerschaft" and "Partner(innen)",
 * the map says the relationship began, the chronology's segments are "Vor der
 * Beziehung" / "Seit Beginn der Beziehung", and a lineage's union line and
 * "Other families" carry no rings. All people are invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildPersonPageBody, preparePersonPageData, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions } from '../person-page.js';
import { lifeChartInput, lifeChartHtml } from '../person-page-chart.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { unionSign, unionLead } from '../union-sign.js';
import { placeKey } from '../places.js';
import type { PartnershipId, PersonId, StromData } from '../types.js';
import { quastTree } from './helpers/quast-tree.js';

const NOW = new Date(2026, 11, 4, 14, 0, 0);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function page(data: StromData, personId: string): string {
    const op: PersonPageOptions = {
        personId: personId as PersonId, lang: 'de', mode: 'file', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
        privacy: 'full', toggles: { history: false, childEvents: true }, research: false, now: NOW,
    };
    return buildPersonPageBody(preparePersonPageData(data, op), op);
}

/** The page's section of places (the map and its rows). */
function mapSection(html: string): string {
    const at = html.indexOf('class="pp-sec pp-sec--places');
    const end = html.indexOf('class="pp-sec pp-sec--', at + 1);
    return at < 0 ? '' : html.slice(at, end < 0 ? html.length : end);
}

describe('a union without a marriage (spec 166 X2)', () => {
    it('the sign: rings for a marriage, "⚯" for partners and the separated', () => {
        expect(unionSign({ status: 'married' })).toBe('⚭');
        expect(unionSign({ status: 'divorced' })).toBe('⚭');
        expect(unionSign({ status: 'partners' })).toBe('⚯');
        expect(unionSign({ status: 'separated' })).toBe('⚯');
    });

    it('the life chart: "⚯ Beginn der Beziehung mit …", the legend "Partnerschaft" and "Partner", no "Heirat" nor "Ehe"', () => {
        const data = quastTree();
        const input = lifeChartInput(data, 'jorinde' as PersonId, { now: 2026 })!;
        expect(input.marks.find(m => m.kind === 'marriage')).toMatchObject({ unmarried: true, title: 'Kasimiro' });
        const html = lifeChartHtml(input, { lang: 'de', mode: 'file' });
        expect(html).toContain('title="Beginn der Beziehung mit Kasimiro 1852"');
        expect(html).toContain('<span class="pp-ch-gl">⚯</span>');
        expect(html).not.toMatch(/Heirat|⚭|>Ehe<|Ehemänner/);
        expect(html).toMatch(/aria-hidden="true"><\/span>Partnerschaft<\/span>/);
        expect(html).toMatch(/aria-hidden="true"><\/span>Partner<\/span>/);
        // His side: "Partnerinnen", not "Ehefrauen".
        const his = lifeChartHtml(lifeChartInput(data, 'kasimiro' as PersonId, { now: 2026 }), { lang: 'de', mode: 'file' });
        expect(his).toMatch(/<\/span>Partnerinnen<\/span>/);
        expect(his).not.toContain('Ehefrauen');
        // A married couple keeps its rings and words.
        const married = lifeChartHtml(lifeChartInput(data, 'taddeo' as PersonId, { now: 2026 }), { lang: 'de', mode: 'file' });
        expect(married).toContain('Heirat mit Quirina');
        expect(married).toContain('<span class="pp-ch-gl">⚭</span>');
        expect(married).toMatch(/<\/span>Ehe<\/span>/);
    });

    it('widowhood only after a marriage: the partner\'s death ends a partnership plainly, a separation is no divorce (1206)', () => {
        const data = quastTree();
        // Jorinde outlives Kasimiro (1890) by ten years.
        data.persons['jorinde' as PersonId].deathDate = '1900';
        const input = lifeChartInput(data, 'jorinde' as PersonId, { now: 2026 })!;
        expect(input.periods.map(p => p.kind)).not.toContain('widowed');
        expect(input.periods.find(p => p.kind === 'bereaved')).toMatchObject({ partnerGender: 'male' });
        const html = lifeChartHtml(input, { lang: 'de', mode: 'file' });
        expect(html).not.toMatch(/verwitwet|Witwenschaft|pp-ch-p--widowed/);
        expect(html).toContain('title="nach dem Tod des Partners"');
        expect(lifeChartHtml(input, { lang: 'cs', mode: 'file' })).not.toMatch(/vdov/);
        // Ended by a separation: "nach der Trennung", never "nach der Scheidung", no hatch.
        Object.assign(data.partnerships['u3' as PartnershipId], { status: 'separated', endDate: '1870' });
        const parted = lifeChartHtml(lifeChartInput(data, 'jorinde' as PersonId, { now: 2026 })!, { lang: 'de', mode: 'file' });
        expect(parted).toContain('title="nach der Trennung"');
        expect(parted).not.toMatch(/Scheidung|verwitwet|Witwenschaft|pp-ch-p--widowed/);
        // A married widow keeps her widowhood: Quirina outlives Taddeo (1899).
        const widow = lifeChartHtml(lifeChartInput(data, 'quirina' as PersonId, { now: 2026 })!, { lang: 'de', mode: 'file' });
        expect(widow).toContain('pp-ch-p--widowed');
        expect(widow).toContain('Witwenschaft');
    });

    it('the chronology\'s segments: "Vor der Beziehung", "Seit Beginn der Beziehung"; a marriage keeps "Vor der Heirat"', () => {
        const data = quastTree();
        const her = page(data, 'jorinde');
        expect(her).toContain('Vor der Beziehung');
        expect(her).toContain('Seit Beginn der Beziehung');
        expect(her).not.toMatch(/Vor der Heirat|Nach der Heirat/);
        expect(page(data, 'taddeo')).toContain('Vor der Heirat');
    });

    it('the map: the place where the relationship began, dated or not, says so, not "Heirat"', () => {
        const data = quastTree();
        data.partnerships['u3' as PartnershipId].startPlace = 'Neustein';
        data.persons['jorinde' as PersonId].birthPlace = 'Altweil';
        data.places = { [placeKey('Altweil')]: { lat: 50.10, lon: 14.40 }, [placeKey('Neustein')]: { lat: 49.90, lon: 14.80 } };
        const dated = mapSection(page(data, 'jorinde'));
        expect(dated).toContain('Beginn der Beziehung mit Kasimiro Brunhart');
        expect(dated).not.toContain('Heirat');
        delete data.partnerships['u3' as PartnershipId].startDate;
        const undated = mapSection(page(data, 'jorinde'));
        expect(undated).toContain('Beginn der Beziehung mit Kasimiro Brunhart');
        expect(undated).not.toContain('Heirat');
    });

    it('the family pages: a lineage\'s union line says "Beginn der Beziehung 1852", "Other families" no sign; no rings, no "⚯" (it reads "oo" in small print, 1206)', () => {
        const set = buildPageSet(quastTree(), { kind: 'tree' }, { lang: 'de', privacy: 'full', now: NOW }, { treeName: 'Quast' });
        const html = buildPageSetHtml(set);
        expect(html).toContain('<span class="sp-nw">Beginn der Beziehung 1852</span>');
        expect(html).not.toContain('⚭ 1852');
        // The sign stays only as the life chart's mark, with its words in the title.
        expect(html.replace(/<span class="pp-ch-gl">⚯<\/span>/g, '')).not.toContain('⚯');
        expect(html).toMatch(/<span class="sp-ofam-u"><a[^>]*>Jorinde/);
        expect(html).toContain('<span class="sp-nw">⚭ 1823</span>');
    });

    it('the lead of a union in a line: rings and year, the partners\' words with a year, nothing without one (1206)', () => {
        expect(unionLead({ status: 'married' }, '1823', 'začátek vztahu')).toBe('⚭ 1823');
        expect(unionLead({ status: 'divorced' }, '', 'začátek vztahu')).toBe('⚭');
        expect(unionLead({ status: 'partners' }, '~1852', 'začátek vztahu')).toBe('začátek vztahu ~1852');
        expect(unionLead({ status: 'separated' }, '', 'začátek vztahu')).toBe('');
    });
});
