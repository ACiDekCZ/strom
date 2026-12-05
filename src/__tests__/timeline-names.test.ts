import { describe, it, expect } from 'vitest';
import {
    planTimelineLabels, nameVariants, twoLineVariants, initials, firstPlusInitials, labelYears, posterLabelW,
    timelineLabelBounds, estimateNameWidth,
} from '../timeline-names.js';
import type { TimelineRow } from '../timeline.js';

/** A fixed-width measure: 6.5 px a character at 12 px, scaled by the size. */
const measure = (t: string, px: number): number => Array.from(t).length * 6.5 * (px / 12);

function row(id: string, given: string, surname: string, birth = 1700, death: number | null = 1760, titles = ''): TimelineRow {
    const name = [titles, given, surname].filter(Boolean).join(' ');
    return {
        personId: id, name, nameParts: { titles, given, surname }, gender: 'female',
        startYear: birth, endYear: death ?? 2026, isLiving: death === null, endKnown: true, events: [],
    };
}

const SAMPLE = [
    row('max', 'Maximiliána', 'Novotná-Habsburská', 1705, 1760),
    row('vojtech', 'Vojtěch', 'Bramborník', 1670, 1731),
    row('ludmila', 'Ludmila', 'Hrachovcová', 1678, 1744),
    row('bedriska', 'Bedřiška', 'Kedlubnová-Bramborníková', 1703, 1771),
    row('ferda', 'Ferdinand Maxmilián', 'Ječný', 1735, 1801),
    row('jan', 'Jan', 'Ječný', 1728, 1790),
];

/** Every row's shown name has its whole surname (or its two parts across the lines). */
function keepsSurname(rows: readonly TimelineRow[], byId: Map<string, { lines: string[] }>): void {
    for (const r of rows) {
        const text = byId.get(r.personId)!.lines.join('');
        expect(text.replace(/\s/g, '')).toContain(r.nameParts!.surname.replace(/\s/g, ''));
    }
}

describe('name variants (DEV osa-jmena §2)', () => {
    it('initials by grapheme, a hyphenated given name per part', () => {
        expect(initials('Ferdinand Maxmilián')).toBe('F. M.');
        expect(initials('Žofie Chrudoš')).toBe('Ž. C.');
        expect(initials('Jean-Paul')).toBe('J.-P.');
        expect(firstPlusInitials('Ferdinand Maxmilián')).toBe('Ferdinand M.');
        expect(firstPlusInitials('Jan')).toBe('Jan');
    });

    it('whole, without titles, first + initials, initials — in this order, no duplicates', () => {
        const parts = { titles: 'Ing. arch.', given: 'Ferdinand Maxmilián', surname: 'Ječný' };
        expect(nameVariants('Ing. arch. Ferdinand Maxmilián Ječný', parts)).toEqual([
            'Ing. arch. Ferdinand Maxmilián Ječný', 'Ferdinand Maxmilián Ječný', 'Ferdinand M. Ječný', 'F. M. Ječný',
        ]);
        expect(nameVariants('Jan Ječný', { titles: '', given: 'Jan', surname: 'Ječný' })).toEqual(['Jan Ječný', 'J. Ječný']);
    });

    it('two lines break the surname only at its hyphen', () => {
        const v = twoLineVariants({ titles: '', given: 'Maximiliána', surname: 'Novotná-Habsburská' });
        expect(v[0]).toEqual(['Maximiliána', 'Novotná-Habsburská']);
        expect(v).toContainEqual(['M. Novotná-', 'Habsburská']);
        for (const [, b] of v) expect(['Novotná-Habsburská', 'Habsburská']).toContain(b);
        // No hyphen: never broken.
        for (const [a, b] of twoLineVariants({ titles: '', given: 'Vojtěch', surname: 'Bramborník' })) {
            expect(b).toBe('Bramborník');
            expect(a).not.toContain('Bramb');
        }
    });

    it('years under a name: a range, a living person open, no birth year the death', () => {
        expect(labelYears(row('a', 'A', 'B', 1705, 1760))).toBe('1705–1760');
        expect(labelYears(row('a', 'A', 'B', 1950, null))).toBe('1950–');
        const nb: TimelineRow = { ...row('l', 'Leopold', 'Bramborník'), noBirth: true, startYear: NaN, endYear: NaN, deathYear: 1709 };
        expect(labelYears(nb)).toBe('† 1709');
    });
});

describe('planTimelineLabels (DEV osa-jmena §1, §3)', () => {
    it('bounds by the mode', () => {
        expect(timelineLabelBounds({ narrow: true, width: 390 })).toEqual({ min: 96, max: 130 });
        expect(timelineLabelBounds({ narrow: false, width: 768 })).toEqual({ min: 160, max: 220 });
        expect(timelineLabelBounds({ narrow: false, width: 1024 })).toEqual({ min: 160, max: 256 });
        expect(timelineLabelBounds({ narrow: false, width: 1440 })).toEqual({ min: 160, max: 300 });
        expect(timelineLabelBounds({ narrow: true, width: 390, printing: true })).toEqual({ min: 160, max: 300 });
    });

    it('a wide screen: one line with the years when every row fits, nothing shortened', () => {
        const p = planTimelineLabels(SAMPLE.filter(r => r.personId !== 'bedriska'), { narrow: false, width: 1440, measure });
        expect(p.layout).toBe('line');
        expect(p.rowH).toBe(30);
        for (const r of SAMPLE.filter(rr => rr.personId !== 'bedriska')) expect(p.byId.get(r.personId)!.lines).toEqual([r.name]);
        expect(p.labelW).toBeGreaterThanOrEqual(160);
        expect(p.labelW).toBeLessThanOrEqual(300);
    });

    it('a name too long for one line with its years: the years go under, the name whole', () => {
        const p = planTimelineLabels(SAMPLE, { narrow: false, width: 1024, measure });
        expect(p.layout).toBe('under');
        for (const r of SAMPLE) expect(p.byId.get(r.personId)!.lines).toEqual([r.name]);
        expect(p.byId.get('max')!.sub).toBe('1705–1760');
    });

    it('a phone: at most a third of the window, two lines where needed, the surname whole, rows one height', () => {
        const p = planTimelineLabels(SAMPLE, { narrow: true, width: 390, measure });
        expect(p.labelW).toBeLessThanOrEqual(130);
        expect(p.layout).toBe('two');
        expect(p.rowH).toBe(40);
        keepsSurname(SAMPLE, p.byId);
        expect(p.byId.get('max')!.lines).toEqual(['M. Novotná-', 'Habsburská']);
        expect(p.byId.get('max')!.sub).toBe('1705–1760');
        // Every line fits the column.
        for (const l of p.byId.values()) for (const t of l.lines) expect(measure(t, 12) + 10).toBeLessThanOrEqual(p.labelW);
    });

    it('a phone: the note of spec 164 under the name, the years where there is none', () => {
        const p = planTimelineLabels(SAMPLE, { narrow: true, width: 390, measure, subOf: (r) => r.personId === 'vojtech' ? 'otec · † když jí bylo 26' : '' });
        expect(p.byId.get('vojtech')!.sub).toBe('otec · † když jí bylo 26');
        expect(p.byId.get('jan')!.sub).toBe('1728–1790');
    });

    it('titles go first', () => {
        const r = row('t', 'Maximiliána', 'Novotná-Habsburská', 1705, 1760, 'Ing. arch.');
        const p = planTimelineLabels([r], { narrow: false, width: 768, measure });
        expect(p.byId.get('t')!.lines.join(' ')).not.toContain('Ing.');
        expect(p.byId.get('t')!.lines.join(' ')).toContain('Maximiliána');
    });

    it('two rows shortened alike both keep their whole given name', () => {
        const rows = [row('a', 'Ludmila', 'Hrachovcovská'), row('b', 'Lucie', 'Hrachovcovská'), row('m', 'Maximiliána', 'Novotná-Habsburská')];
        const p = planTimelineLabels(rows, { narrow: true, width: 390, measure });
        const a = p.byId.get('a')!.lines.join(' '), b = p.byId.get('b')!.lines.join(' ');
        expect(a).not.toBe(b);
        expect(a).toContain('Ludmila');
        expect(b).toContain('Lucie');
    });

    it('the ellipsis only when nothing else fits', () => {
        const long = row('x', 'Wolfgangxxxxxxxxxxxxxxxxx', 'Kürbisbauerxxxxxxxxxxxxxxxxxxxxxx');
        const p = planTimelineLabels([long], { narrow: true, width: 390, measure });
        expect(p.byId.get('x')!.lines.some(l => l.endsWith('…'))).toBe(true);
        const p2 = planTimelineLabels(SAMPLE, { narrow: true, width: 390, measure });
        for (const l of p2.byId.values()) for (const t of l.lines) expect(t).not.toContain('…');
    });

    it('the lineage signs take their slot from the name', () => {
        const signed = planTimelineLabels(SAMPLE, { narrow: false, width: 1440, measure, slotOf: () => 24 });
        for (const l of signed.byId.values()) for (const t of l.lines) expect(measure(t, 12) + 24 + 10).toBeLessThanOrEqual(signed.labelW);
    });

    it('German: "Hildegunde Kürbisbauer-Rübenacker" on a phone breaks at the hyphen', () => {
        const r = row('h', 'Hildegunde', 'Kürbisbauer-Rübenacker');
        const p = planTimelineLabels([r], { narrow: true, width: 390, measure });
        expect(p.byId.get('h')!.lines).toEqual(['H. Kürbisbauer-', 'Rübenacker']);
    });
});

describe('posterLabelW (DEV osa-jmena §7)', () => {
    it('the longest whole name with its years, 190–360 px', () => {
        const w = posterLabelW(SAMPLE);
        expect(w).toBeGreaterThanOrEqual(190);
        expect(w).toBeLessThanOrEqual(360);
        expect(w).toBeGreaterThanOrEqual(Math.ceil(estimateNameWidth('Bedřiška Kedlubnová-Bramborníková', 12)));
        expect(posterLabelW([row('a', 'Jan', 'Ječný')])).toBe(190);
    });
});
