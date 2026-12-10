/**
 * Spec 178 §17: a card says an estimated year in words as the history does
 * ("kolem 1855 – před 1919"), the short words only where the row is too
 * narrow ("kol. 1855 – př. 1919"), then cut by whole dates ("kol. 1855 – …");
 * the lists keep the signs. And the event type list finds a type by words of
 * its own in every language ("náboženství", "faith", "Konfession", "wyznanie"
 * find the religion event), the word that matched kept for the list to show.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cardDate, cardYear, cardYears, cardYearsCuts, cardLifeYears, type CardYearForm } from '../card-fields.js';
import { shortYearRanges } from '../dates.js';
import { setLanguage, getStringsForLang } from '../strings.js';
import { searchEventTypes, eventTypeKeywords, foldSearchText, type EventTypeOption } from '../event-type-search.js';
import type { Person, PersonId } from '../types.js';

type Lang = 'cs' | 'en' | 'de' | 'pl';

const person = (birthDate?: string, deathDate?: string): Person => ({
    id: 'p' as PersonId, firstName: 'Václav', lastName: 'Ostrovid', gender: 'male', isPlaceholder: false,
    birthDate, deathDate, partnerships: [], parentIds: [], childIds: [],
});

/** A normal card's years in a form, as the renderer builds them. */
const years = (form: CardYearForm, b: string, d: string): string => shortYearRanges(cardLifeYears(cardYear(b, form), cardYear(d, form)));

afterEach(() => setLanguage('en'));

describe('a card says an estimated year in words (spec 178 §17)', () => {
    const cases: Record<Lang, { words: string[]; short: string[] }> = {
        cs: { words: ['kolem 1957', 'před 1930', 'po 1919'], short: ['kol. 1957', 'př. 1930', 'po 1919'] },
        en: { words: ['c. 1957', 'before 1930', 'after 1919'], short: ['c. 1957', 'bef. 1930', 'aft. 1919'] },
        de: { words: ['um 1957', 'vor 1930', 'nach 1919'], short: ['um 1957', 'v. 1930', 'n. 1919'] },
        pl: { words: ['ok. 1957', 'przed 1930', 'po 1919'], short: ['ok. 1957', 'przed 1930', 'po 1919'] },
    };
    for (const lang of Object.keys(cases) as Lang[]) {
        it(`${lang}: about, before, after in words, the short words for a narrow row, the signs for the lists`, () => {
            setLanguage(lang);
            expect(['~1957', '<1930', '>1919'].map(d => cardDate(d, false))).toEqual(cases[lang].words);
            expect(['~1957', '<1930', '>1919'].map(d => cardYear(d))).toEqual(cases[lang].words);
            expect(['~1957', '<1930', '>1919'].map(d => cardYear(d, 'short'))).toEqual(cases[lang].short);
            expect(['~1957', '<1930', '>1919'].map(d => cardDate(d, false, 'signs'))).toEqual(['~1957', '<1930', '>1919']);
            // A certain year, a range of years and a whole date are as before.
            expect(cardYear('1957-03-12')).toBe('1957');
            expect(cardYear('1850..1855')).toBe('1850–1855');
            expect(cardYears(person('~1957'))).toBe(`* ${cases[lang].words[0]}`);
        });
    }

    it('cs: "kolem 1855 – před 1919" → "kol. 1855 – př. 1919" → "kol. 1855 – …"', () => {
        setLanguage('cs');
        expect(years('words', '~1855', '<1919')).toBe('kolem 1855 – před 1919');
        const short = years('short', '~1855', '<1919');
        expect(short).toBe('kol. 1855 – př. 1919');
        expect(cardYearsCuts(short)).toEqual(['kol. 1855 – …', 'kol. 1855 …']);
    });

    it('the cuts go by whole dates in every language: a word of an estimate never stays without its year', () => {
        const expected: Record<Lang, string> = { cs: 'kol. 1855 – …', en: 'c. 1855 – …', de: 'um 1855 – …', pl: 'ok. 1855 – …' };
        for (const lang of Object.keys(expected) as Lang[]) {
            setLanguage(lang);
            const short = years('short', '~1855', '<1919');
            const cuts = cardYearsCuts(short);
            expect(cuts[0], lang).toBe(expected[lang]);
            for (const cut of cuts) {
                // Every word kept is followed by its year: no "př." or "vor" left at the end.
                const kept = cut.replace(/ …$/, '').split(' ');
                expect(/\d/.test(kept[kept.length - 1]) || kept[kept.length - 1] === '–', `${lang} ${cut}`).toBe(true);
                expect(short.startsWith(cut.replace(/ …$/, '')), `${lang} ${cut}`).toBe(true);
            }
        }
        // The living and one presumed dead: the cut keeps the year with its mark.
        setLanguage('cs');
        expect(cardYearsCuts('* kol. 1855')).toEqual([]);
        expect(cardYearsCuts('kol. 1855 †')).toEqual(['kol. 1855 …']);
        expect(cardYearsCuts('? – př. 1919')).toEqual([]);
        expect(cardYearsCuts('1841 – 1922')).toEqual(['1841 – …', '1841 …']);
    });
});

describe('the event type list finds a type by words of its own (spec 178 §17)', () => {
    const options = (lang: Lang): EventTypeOption[] => {
        const t = getStringsForLang(lang).events.types as Record<string, string>;
        return ['occupation', 'residence', 'religion', 'baptism', 'burial', 'education', 'military']
            .map(v => ({ value: v, label: t[v] ?? v }));
    };

    for (const [lang, words] of [
        ['cs', ['náboženství', 'nabozenstvi', 'víra', 'religion', 'faith', 'Konfession', 'Religion', 'wyznanie', 'religia']],
        ['en', ['religion', 'faith', 'náboženství', 'Konfession', 'wyznanie', 'religia']],
        ['de', ['Religion', 'Glaube', 'náboženství', 'faith', 'wyznanie']],
        ['pl', ['wyznanie', 'religia', 'wiara', 'náboženství', 'faith', 'Konfession']],
    ] as const) {
        it(`${lang}: ${words.join(', ')} find the religion event`, () => {
            setLanguage(lang);
            for (const w of words) {
                const hits = searchEventTypes(options(lang), w, lang);
                expect(hits.map(h => h.value), `${lang} "${w}"`).toContain('religion');
                const hit = hits.find(h => h.value === 'religion')!;
                // Found by its name: no word shown; by a word: the word, as the list shows it.
                if (foldSearchText(hit.label).includes(foldSearchText(w))) expect(hit.keyword).toBeUndefined();
                else expect(foldSearchText(hit.keyword ?? ''), `${lang} "${w}"`).toContain(foldSearchText(w).slice(0, 3));
            }
        });
    }

    it('a match by name comes first, then by a word; the own language\'s words count from one letter, the others\' from three', () => {
        setLanguage('cs');
        const hits = searchEventTypes(options('cs'), 'víra', 'cs');
        expect(hits[0]).toMatchObject({ value: 'religion', keyword: 'víra' });
        // "re" is no other language's word yet: "Religion" (de) does not find Vyznání with two letters.
        expect(searchEventTypes(options('cs'), 're', 'cs').map(h => h.value)).not.toContain('religion');
        expect(searchEventTypes(options('cs'), 'rel', 'cs').map(h => h.value)).toContain('religion');
        expect(searchEventTypes(options('cs'), '', 'cs')).toHaveLength(options('cs').length);
        expect(searchEventTypes(options('cs'), 'xyzzy', 'cs')).toEqual([]);
        // The own words first, none repeated and none the name itself.
        const kw = eventTypeKeywords('religion', 'cs');
        expect(kw.own[0]).toBe('náboženství');
        expect(new Set([...kw.own, ...kw.other].map(foldSearchText)).size).toBe(kw.own.length + kw.other.length);
        expect([...kw.own, ...kw.other].map(foldSearchText)).not.toContain('vyznani');
    });
});
