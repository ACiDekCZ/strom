import { describe, it, expect, afterEach, vi } from 'vitest';
import { healthErrorsFileHtml, healthLivingNames, healthLivingReplacements, HEALTH_ERRORS_FILE_CSS, healthCountsText, healthCountsHtml, validationSummaryText } from '../tree-health-file.js';
import { healthDay, healthReportDays, healthWhen } from '../tree-health.js';
import { setLanguage, strings } from '../strings.js';
import { translateValidationType, type ValidationIssue } from '../validation.js';
import type { Gender, Person, PersonId, StromData } from '../types.js';

/**
 * The saved report of the tree check (verification 091, findings 1 and 2):
 * Data issues by its own template, and the older reports of one day told
 * apart by their time.
 */

function person(id: string, first: string, last: string, gender: Gender, birthDate?: string, deathDate?: string): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [],
        ...(birthDate ? { birthDate } : {}), ...(deathDate ? { deathDate } : {}),
    };
}

const DATA: StromData = {
    persons: Object.fromEntries([
        person('p1', 'Bělomíra', 'Ostružinová-Hlohová', 'female', '1850', '1840'),
        person('p2', 'Bohumil', 'Vřetenář-Šťastný', 'male', '1801', '1899'),
        person('p3', 'Vendelín', 'Lhotecký', 'male', '1820'),
        person('p4', 'Vendelín', 'Lhotecký', 'male', '1820'),
    ].map(p => [p.id, p])) as StromData['persons'],
    partnerships: {},
};

const issue = (id: string, severity: ValidationIssue['severity'], type: string, personIds: string[], detail?: string): ValidationIssue => ({
    id, severity, type, message: `${type} (English sentence of the app)`, personIds: personIds as PersonId[], ...(detail ? { detail } : {}),
});

const ISSUES: ValidationIssue[] = [
    issue('i1', 'error', 'deathBeforeBirth', ['p1'], '† 1840 < * 1850'),
    issue('i2', 'warning', 'implausibleLifespan', ['p2'], '98'),
    issue('i3', 'info', 'possibleDuplicate', ['p3', 'p4']),
];

const count = (html: string, re: RegExp): number => (html.match(re) ?? []).length;

afterEach(() => {
    setLanguage('en');
    vi.useRealTimers();
});

describe('healthErrorsFileHtml (the saved report\'s Data issues)', () => {
    it('groups under the severities, the window\'s words, a finding a line (cs)', () => {
        setLanguage('cs');
        const html = healthErrorsFileHtml({ issues: ISSUES, data: DATA, dismissed: 2 });
        const sev = [...html.matchAll(/<h3 class="kf-sev-h">.*?<\/h3>/g)].map(m => m[0].replace(/<[^>]+>/g, '').trim());
        expect(sev).toEqual(['Chyby 1', 'K ověření 1', 'Stopy 1']);
        const groups = [...html.matchAll(/<h4 class="kf-group-h">(.*?) <span/g)].map(m => m[1]);
        expect(groups).toEqual([
            translateValidationType('deathBeforeBirth'), translateValidationType('implausibleLifespan'), strings.treeManager.valGroupPossibleDuplicate,
        ]);
        expect(count(html, /<li class="kf-row/g)).toBe(3);
        expect(html).toContain('<li class="kf-row kf-row--error">');
        expect(html).toContain('<li class="kf-row kf-row--trace">');
        // The leads' two sentences with a space between them.
        expect(html).toContain('při pátrání. Nehlásí se');
        expect(html).toContain(strings.treeManager.dismissedRow(2));
    });

    it('the name, its years and the detail apart; names as text, no links or ids of the app', () => {
        const html = healthErrorsFileHtml({ issues: ISSUES, data: DATA });
        expect(html).toContain('<span class="kf-name">Bělomíra Ostružinová-Hlohová</span> <span class="kf-years">(* 1850, † 1840)</span>');
        expect(html).toContain('<span class="kf-detail">† 1840 &lt; * 1850</span>');
        // A pair of possible duplicates: "×" between them.
        expect(html).toMatch(/Vendelín Lhotecký<\/span> <span class="kf-years">\(\* 1820\)<\/span> ×<\/span> <span class="kf-person">/);
        expect(html).not.toMatch(/href=/);
        expect(html).not.toMatch(/data-person-id|data-tree-id/);
        expect(html).not.toMatch(/<a\b|<button|<script/);
        // No English sentence of the app (the group's title says it).
        expect(html).not.toContain('English sentence');
        // No two sentences glued together (".X" without a space).
        const text = html.replace(/<[^>]+>/g, ' ');
        expect(text).not.toMatch(/[a-zá-ž]\.[A-ZÁ-Ž]/);
    });

    it('the research\'s word on a row, its order, people hidden where the sentence names them', () => {
        const html = healthErrorsFileHtml({
            issues: ISSUES, data: DATA,
            extra: i => i.id === 'i3' ? { text: 'Same person · same parents', hideDetail: true } : i.id === 'i2' ? { text: 'Census 1921 · date differs', hidePeople: true } : null,
        });
        expect(html).toContain('<span class="kf-text">Same person · same parents</span>');
        expect(html).not.toContain('Bohumil');
        expect(html).toContain('<span class="kf-text">Census 1921 · date differs</span>');
    });

    it('German: the window\'s words of the severities', () => {
        setLanguage('de');
        const html = healthErrorsFileHtml({ issues: ISSUES, data: DATA });
        const sev = [...html.matchAll(/<h3 class="kf-sev-h">.*?<\/h3>/g)].map(m => m[0].replace(/<[^>]+>/g, '').trim());
        expect(sev).toEqual(['Fehler 1', 'Zu prüfen 1', 'Hinweise 1']);
    });

    it('nothing found: the window\'s sentence, no headings', () => {
        const html = healthErrorsFileHtml({ issues: [], data: DATA });
        expect(html).toContain(strings.treeManager.validationPassed);
        expect(html).not.toContain('<h3');
    });

    it('the styles on the file\'s tokens, the rows wrap', () => {
        expect(HEALTH_ERRORS_FILE_CSS).toContain('var(--kf-error)');
        expect(HEALTH_ERRORS_FILE_CSS).toContain('overflow-wrap:anywhere');
        expect(HEALTH_ERRORS_FILE_CSS).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    });
});

describe('healthReportDays ("Older reports ▾")', () => {
    it('two reports of one day: their times too, so they differ', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-28T15:00:00Z'));
        const reports = [{ at: '2026-11-28T13:40:00Z' }, { at: '2026-11-28T09:15:00Z' }, { at: '2026-11-21T10:00:00Z' }];
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const days = healthReportDays(reports, lang);
            expect(days[0]).not.toBe(days[1]);
            expect(days[0].startsWith(healthDay(reports[0].at, lang))).toBe(true);
            expect(days[0]).toMatch(/ \d{2}:\d{2}$/);
            expect(days[1]).toMatch(/ \d{2}:\d{2}$/);
            // Another day alone: as before, the day only.
            expect(days[2]).toBe(healthDay(reports[2].at, lang));
        }
    });

    it('reports of different days: the day only, as before', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-28T15:00:00Z'));
        const reports = [{ at: '2026-11-28T13:40:00Z' }, { at: '2026-11-20T09:15:00Z' }];
        expect(healthReportDays(reports, 'cs')).toEqual(reports.map(r => healthDay(r.at, 'cs')));
    });
});

describe('the living left out of a saved report (spec 151 K1.1, K1.3)', () => {
    // A grandfather with no dates of his own, a son born 1890: certainly dead by the inferred bound;
    // a granddaughter born 1990 living; a man marked deceased by hand; a placeholder never named.
    const data: StromData = {
        persons: {
            g: { ...person('g', 'Radomil', 'Kořínek', 'male'), childIds: ['s' as PersonId] },
            s: { ...person('s', 'Hostivít', 'Kořínek', 'male', '1890'), parentIds: ['g' as PersonId] },
            d: person('d', 'Zbyslava', 'Kořínková-Lánská', 'female', '1990'),
            m: { ...person('m', 'Ctibor', 'Lánský', 'male', '1995'), isDeceased: true },
            x: { ...person('x', 'Neznámý', 'Placeholder', 'male'), isPlaceholder: true },
        } as StromData['persons'],
        partnerships: {},
    };

    it('names the living by the one rule, the inferred births included, longest first', () => {
        expect(healthLivingNames(data, 'initials', 2026)).toEqual(['Zbyslava Kořínková-Lánská']);
    });

    it('takes the mode of Settings: full data leaves no name out, any other mode the same people', () => {
        expect(healthLivingNames(data, 'full', 2026)).toEqual([]);
        for (const mode of ['minimal', 'anonymous'] as const) expect(healthLivingNames(data, mode, 2026)).toEqual(['Zbyslava Kořínková-Lánská']);
    });

    it('a saved or printed report names the living as the mode of Settings does (spec 151, N12)', () => {
        expect(healthLivingReplacements(data, 'full', 2026)).toEqual([]);
        expect(healthLivingReplacements(data, 'initials', 2026)).toEqual([['Zbyslava Kořínková-Lánská', 'Z. K.']]);
        expect(healthLivingReplacements(data, 'minimal', 2026)).toEqual([['Zbyslava Kořínková-Lánská', 'Living person Kořínková-Lánská']]);
        for (const mode of ['anonymous', 'omit'] as const) expect(healthLivingReplacements(data, mode, 2026)).toEqual([['Zbyslava Kořínková-Lánská', 'Living person']]);
    });
});

describe('the report\'s rows of a protected living person (spec 166 K1.5, finding 1 of the check of 4 Dec 2026)', () => {
    // An invented living woman born 1950 with two findings, and her deceased father.
    const LIVE: StromData = {
        persons: Object.fromEntries([
            { ...person('l1', 'Ysmira', 'Quellbrand', 'female', '1950-04-12'), parentIds: ['f1' as PersonId] },
            { ...person('f1', 'Oswin', 'Quellbrand', 'male', '1960', '2001'), childIds: ['l1' as PersonId] },
            person('l2', 'Ysmira', 'Quellbrand', 'female', '1950'),
        ].map(p => [p.id, p])) as StromData['persons'],
        partnerships: {},
    };
    const FINDINGS: ValidationIssue[] = [
        issue('j1', 'error', 'parentYoungerThanChild', ['f1', 'l1'], '* 1960 > * 12. 4. 1950'),
        issue('j2', 'info', 'possibleDuplicate', ['l1', 'l2'], 'Ysmira Quellbrand * 1950 / Ysmira Quellbrand * 1950'),
    ];
    const file = (privacy: 'full' | 'initials' | 'minimal' | 'anonymous' | 'omit'): string =>
        healthErrorsFileHtml({ issues: FINDINGS, data: LIVE, privacy, year: 2026 });

    it('names her as the mode does, without her birth year where the mode leaves none, and without the detail', () => {
        for (const mode of ['minimal', 'anonymous', 'omit'] as const) {
            const html = file(mode);
            expect(html, mode).not.toContain('Ysmira');
            expect(html, mode).not.toContain('1950');
        }
        expect(file('initials')).toContain('Y. Q.');
        expect(file('initials')).not.toContain('Ysmira');
        expect(file('initials')).not.toContain('12. 4. 1950');
        // Full data: the report as before.
        expect(file('full')).toContain('Ysmira Quellbrand');
        expect(file('full')).toContain('* 12. 4. 1950');
    });

    it('under "Leave out the living" a finding of the living alone is not in the file, the deceased keeps his', () => {
        const html = file('omit');
        expect(html).toContain('Oswin Quellbrand');
        expect(count(html, /class="kf-row /g)).toBe(1);
        expect(html).not.toContain('Living person');
    });
});


describe('spec 184 §1: the counts of the data issues in one form', () => {
    it('0, 1, 2 and 5 in every language: errors and what to check, the leads after " · "', () => {
        const c = (n: number) => ({ errors: n, warnings: n, traces: n });
        expect([0, 1, 2, 5].map(n => healthCountsText(c(n), 'cs'))).toEqual([
            'bez chyb', '1 chyba, 1 k ověření · 1 stopa', '2 chyby, 2 k ověření · 2 stopy', '5 chyb, 5 k ověření · 5 stop',
        ]);
        expect([0, 1, 2, 5].map(n => healthCountsText(c(n), 'en'))).toEqual([
            'no errors', '1 error, 1 to check · 1 lead', '2 errors, 2 to check · 2 leads', '5 errors, 5 to check · 5 leads',
        ]);
        expect([0, 1, 2, 5].map(n => healthCountsText(c(n), 'de'))).toEqual([
            'keine Fehler', '1 Fehler, 1 zu prüfen · 1 Hinweis', '2 Fehler, 2 zu prüfen · 2 Hinweise', '5 Fehler, 5 zu prüfen · 5 Hinweise',
        ]);
        expect([0, 1, 2, 5].map(n => healthCountsText(c(n), 'pl'))).toEqual([
            'bez błędów', '1 błąd, 1 do sprawdzenia · 1 wskazówka', '2 błędy, 2 do sprawdzenia · 2 wskazówki', '5 błędów, 5 do sprawdzenia · 5 wskazówek',
        ]);
        // The design's tree: the leads never added to the number.
        expect(healthCountsText({ errors: 2, warnings: 7, traces: 11 }, 'cs')).toBe('2 chyby, 7 k ověření · 11 stop');
        expect(healthCountsText({ errors: 0, warnings: 7, traces: 0 }, 'en')).toBe('7 to check');
        expect(healthCountsText({ errors: 0, warnings: 0, traces: 11 }, 'en')).toBe('11 leads');
    });

    it('the same text as HTML (the errors red) and as the Data issues\' summary', () => {
        setLanguage('cs');
        const c = { errors: 2, warnings: 7, traces: 11 };
        expect(healthCountsHtml(c)).toBe('<span class="tov-sum-err">2 chyby</span>, 7 k ověření · 11 stop');
        expect(healthCountsHtml({ errors: 0, warnings: 7, traces: 11 })).toBe('7 k ověření · 11 stop');
        expect(validationSummaryText(c)).toBe('2 chyby, 7 k ověření · 11 stop');
        expect(validationSummaryText({ errors: 0, warnings: 0, traces: 0 })).toBe(strings.treeManager.validationPassed);
    });

    it('stepFix: the number once ("66 Čeká oprav Stromu (66)" never)', () => {
        const said = { en: '', cs: 'Čekající opravy Stromu: 66', de: '', pl: 'Czekające poprawki Stromu: 66' };
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const text = strings.health.stepFix(66);
            expect(text.match(/66/g)).toHaveLength(1);
            if (said[lang]) expect(text).toBe(said[lang]);
        }
    });
});

describe('a report\'s day and time (header = list, 1219)', () => {
    it('en: "18 Dec 22:37" in the header as in the list, never the American "12/18/2026 10:37 PM"', () => {
        const now = new Date(2026, 11, 19, 12, 0);
        const at = new Date(2026, 11, 18, 22, 37).toISOString();
        expect(healthWhen(at, 'en', now)).toBe('18 Dec 22:37');
        expect(healthWhen(at, 'cs', now)).toBe('18. 12. 22:37');
        expect(healthWhen(new Date(2025, 11, 18, 9, 5).toISOString(), 'en', now)).toBe('18 Dec 2025 09:05');
    });
});
