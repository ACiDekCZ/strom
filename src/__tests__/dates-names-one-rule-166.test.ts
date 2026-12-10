/**
 * One form of a date and one rule of a name across the outputs (spec 166
 * C18, C19, C20, B-N10, C23). An estimated date is short "~1880" wherever a
 * year stands for it (fan, book, family pages, gift cover, pickers; the card
 * says it in words since spec 178 §17: "kolem 1880")
 * and long in formatFlexDate's words wherever a date is written out (person
 * page, family pages, fan labels, the timeline's reader text, by gender).
 * The shown name — married surname, primary name, titles — is the one rule
 * of person-name.ts in the table, the family pages, the book's side
 * contents and the portrait initials; the book's index alone lists the birth
 * surname (BOOK_INDEX_BY_BIRTH_SURNAME). A tree from someone else's HTML
 * file shows names as its author's app did until the reader chooses in
 * Settings. All people are invented.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { setLanguage } from '../strings.js';
import { SettingsManager } from '../settings.js';
import { cardDate, cardYears } from '../card-fields.js';
import { fanFullDate, fanYears } from '../fan-labels.js';
import { lifeYears, shownYear } from '../dates.js';
import { timelineRowAria } from '../timeline-chart.js';
import type { TimelineRow } from '../timeline.js';
import { personPageDate } from '../person-page.js';
import { BOOK_INDEX_BY_BIRTH_SURNAME, bookIndexName, bookYears } from '../book-blocks.js';
import { buildPageSet, familyFirstNames } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildGiftCover } from '../gift-cover.js';
import { defaultGiftParts } from '../gift-tree.js';
import { columnById } from '../ui/table-view/table-columns.js';
import { protectForOutput } from '../output-privacy.js';
import {
    cleanTreeNameDisplay, nameDisplayNow, setTreeNameDisplaySource, shownGivenOrSurname, shownInitials,
    shownName, surnameDisplay, titlesShown,
} from '../person-name.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData, SurnameDisplay, TreeNameDisplay } from '../types.js';

const NOW = new Date(2026, 11, 4, 14, 0, 0);

/** Josef Pelynek: Ing., born about 1880, died before 1940. */
const JOSEF: Person = {
    id: 'josef' as PersonId, firstName: 'Josef', lastName: 'Pelynek', gender: 'male', isPlaceholder: false,
    titleBefore: 'Ing.', birthDate: '~1880', deathDate: '<1940', partnerships: ['u1' as PartnershipId], parentIds: [], childIds: ['karel' as PersonId],
};
/** Marie, born Rozmarynova before 1798 (a whole date), married Jitrocelova, with a given name of her married record. */
const MARIE: Person = {
    id: 'marie' as PersonId, firstName: 'Marie', lastName: 'Rozmarynova', marriedSurname: 'Jitrocelova', marriedFirstName: 'Marie Anna',
    gender: 'female', isPlaceholder: false, birthDate: '<1798', deathDate: '1850', partnerships: ['u1' as PartnershipId], parentIds: [], childIds: ['karel' as PersonId],
};
/** Rozina: married Jitrocelova too, but goes by her birth surname (primary name). */
const ROZINA: Person = {
    id: 'rozina' as PersonId, firstName: 'Rozina', lastName: 'Pelynek', marriedSurname: 'Jitrocelova', primaryName: 'birth',
    gender: 'female', isPlaceholder: false, birthDate: '1801', deathDate: '1870', partnerships: [], parentIds: [], childIds: [],
};
const KAREL: Person = {
    id: 'karel' as PersonId, firstName: 'Karel', lastName: 'Pelynek', gender: 'male', isPlaceholder: false,
    birthDate: '1822-05-02', deathDate: '1890', partnerships: [], parentIds: [JOSEF.id, MARIE.id], childIds: [],
};
const U1: Partnership = {
    id: 'u1' as PartnershipId, person1Id: JOSEF.id, person2Id: MARIE.id, childIds: [KAREL.id], status: 'married', startDate: '~1820',
};

function tree(): StromData {
    const persons = Object.fromEntries([JOSEF, MARIE, ROZINA, KAREL].map(p => [p.id, structuredClone(p)])) as StromData['persons'];
    return { version: 1, persons, partnerships: { [U1.id]: structuredClone(U1) } as StromData['partnerships'] } as StromData;
}

let display: SurnameDisplay = 'both';
let titles = true;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    display = 'both';
    titles = true;
    vi.spyOn(SettingsManager, 'getSurnameDisplay').mockImplementation(() => display);
    vi.spyOn(SettingsManager, 'isShowTitles').mockImplementation(() => titles);
    setLanguage('cs');
});
afterEach(() => {
    setTreeNameDisplaySource(() => null);
    vi.restoreAllMocks();
    vi.useRealTimers();
    setLanguage('cs');
});

describe('C18: an estimate is short where a year stands, long where a date is written', () => {
    it('short "~1880" on the fan and every year shown, in words on the cards (spec 178 §17)', () => {
        expect(cardDate(JOSEF.birthDate, false)).toBe('kolem 1880');
        expect(cardYears(JOSEF)).toBe('kolem 1880 – před 1940');
        expect(cardYears(JOSEF, false, 'signs')).toBe('~1880 – <1940');
        expect(fanYears(JOSEF)).toBe('~1880–<1940');
        expect(shownYear('<1798')).toBe('<1798');
        expect(shownYear('nonsense')).toBe('');
        expect(lifeYears('~1880', '1940')).toBe('~1880–1940');
        expect(lifeYears('1801..1803', '1870')).toBe('1801–1803 – 1870');
        expect(lifeYears('~1880')).toBe('* ~1880');
        setLanguage('en');
        expect(cardDate(JOSEF.birthDate, false)).toBe('c. 1880');
    });

    it('long in the words of the output language: person page, fan label, the full-date card', () => {
        expect(personPageDate('~1880', 'cs')).toBe('kolem 1880');
        expect(personPageDate('<1798', 'de')).toBe('vor 1798');
        expect(personPageDate('~1880', 'pl')).toBe('ok. 1880');
        expect(personPageDate('1822-05-02', 'cs')).toBe('2. 5. 1822');
        expect(fanFullDate('<1798')).toBe('před 1798');
        expect(cardDate('~1880', true)).toBe('kolem 1880');
        setLanguage('en');
        expect(fanFullDate('~1880')).toBe('about 1880');
    });

    it('the timeline says an estimated birth by the person\'s gender and its qualifier', () => {
        const row = (p: Person, startYear: number): TimelineRow => ({
            personId: p.id, name: shownName(p), gender: p.gender, startYear, endYear: 1850, isLiving: false, endKnown: true,
            birthApprox: true, birthDate: p.birthDate, events: [],
        });
        expect(timelineRowAria(row(MARIE, 1798))).toContain('narozena před 1798');
        expect(timelineRowAria(row(JOSEF, 1880))).toContain('narozen kolem 1880');
        setLanguage('de');
        expect(timelineRowAria(row(MARIE, 1798))).toContain('geboren vor 1798');
        setLanguage('pl');
        expect(timelineRowAria(row(MARIE, 1798))).toContain('urodzona');
        setLanguage('en');
        expect(timelineRowAria(row(JOSEF, 1880))).toContain('born about 1880');
    });
});

describe('C19: years with their uncertainty where a year is shown', () => {
    it('the book and the family pages', () => {
        expect(bookYears(JOSEF)).toBe('~1880–<1940');
        expect(bookYears(MARIE)).toBe('<1798–1850');
        const set = buildPageSet(tree(), { kind: 'descendants', person: JOSEF.id }, { lang: 'cs', now: NOW });
        const html = buildPageSetHtml(set);
        expect(html).toContain('~1880');
        expect(html).toContain('&lt;1798');
        expect(html).not.toMatch(/>1880–1940</);
    });

    it('the gift cover', () => {
        const d = tree();
        const html = buildGiftCover(d, {
            lang: 'cs', recipients: [JOSEF.id], names: ['Josef Pelynek'], parts: defaultGiftParts(), files: [],
            letter: { lang: 'cs', motif: 'none', salutation: 'Josefe', message: '', signature: '', date: '2026-12-24' },
            treeName: 'Pelynek', persons: 4, photos: false, folder: 'Pelynek', now: NOW, shortened: false,
        });
        expect(html).toContain('* ~1880');
    });
});

describe('C20: one rule of the shown name', () => {
    it('the table: the surname column and the sort by what the name shows', () => {
        const surname = columnById('persons', 'surname')!;
        const name = columnById('persons', 'name')!;
        const cell = (col: typeof surname, p: Person) => col.get({} as never, { person: p } as never, null);
        expect(cell(surname, MARIE).text).toBe('Jitrocelova');
        expect(cell(surname, ROZINA).text).toBe('Pelynek');
        expect(cell(name, MARIE).sortKey).toBe('jitrocelova\u0000marie anna');
        display = 'birth';
        expect(cell(surname, MARIE).text).toBe('Rozmarynova');
        expect(cell(name, MARIE).sortKey).toBe('rozmarynova\u0000marie');
    });

    it('the family pages: the birth note only with "both", the first names as shown', () => {
        const d = tree();
        expect(familyFirstNames(d, U1, 'cs')).toBe('Josef a Marie Anna');
        const page = () => buildPageSetHtml(buildPageSet(tree(), { kind: 'descendants', person: JOSEF.id }, { lang: 'cs', now: NOW }));
        expect(page()).toContain('roz. Rozmarynova');
        display = 'married';
        expect(page()).not.toContain('roz. Rozmarynova');
        display = 'birth';
        expect(familyFirstNames(d, U1, 'cs')).toBe('Josef a Marie');
    });

    it('the book: shown given names in its contents, the index by birth surname (a named rule)', () => {
        expect(shownGivenOrSurname(MARIE)).toBe('Marie Anna');
        expect(shownGivenOrSurname(JOSEF)).toBe('Josef');
        expect(shownGivenOrSurname({ firstName: '', lastName: 'Pelynek' })).toBe('Pelynek');
        expect(BOOK_INDEX_BY_BIRTH_SURNAME).toBe(true);
        display = 'married';
        expect(bookIndexName(MARIE)).toEqual({ surname: 'Rozmarynova', given: 'Marie', name: 'Rozmarynova Marie' });
    });

    it('the portrait initials follow the shown surname', () => {
        expect(shownInitials(MARIE)).toBe('MJ');
        expect(shownInitials(ROZINA)).toBe('RP');
        display = 'birth';
        expect(shownInitials(MARIE)).toBe('MR');
    });
});

describe('C23: the saved HTML file carries how its author showed names', () => {
    it('reads only known values from a file', () => {
        expect(cleanTreeNameDisplay({ surnameDisplay: 'married', titlesShown: false })).toEqual({ surnameDisplay: 'married', titlesShown: false });
        expect(cleanTreeNameDisplay({ surnameDisplay: '<b>', titlesShown: 'yes' })).toBeNull();
        expect(cleanTreeNameDisplay(null)).toBeNull();
        expect(cleanTreeNameDisplay({ titlesShown: true })).toEqual({ titlesShown: true });
    });

    it('the author\'s display becomes the tree\'s default; Settings rules where the tree has none', () => {
        display = 'married';
        titles = false;
        const written = nameDisplayNow();
        expect(written).toEqual({ surnameDisplay: 'married', titlesShown: false });
        // The reader: Settings on their defaults, the tree from the file.
        display = 'both';
        titles = true;
        let own: TreeNameDisplay | null = cleanTreeNameDisplay(written);
        setTreeNameDisplaySource(() => own);
        expect(surnameDisplay()).toBe('married');
        expect(titlesShown()).toBe(false);
        expect(shownName(JOSEF)).toBe('Josef Pelynek');
        expect(shownName(MARIE)).toBe('Marie Anna Jitrocelova');
        // A later choice in Settings: that field follows Settings.
        own = cleanTreeNameDisplay({ titlesShown: false });
        expect(surnameDisplay()).toBe('both');
        expect(titlesShown()).toBe(false);
        // The person's own tree: Settings alone.
        own = null;
        expect(shownName(JOSEF)).toBe('Ing. Josef Pelynek');
    });

    it('the author\'s display shows only what the protected file holds of a living person', () => {
        // Living (born 1990, no death): the file's data is protected before it is written.
        const d = tree();
        const eliska = {
            id: 'eliska' as PersonId, firstName: 'Eliška', lastName: 'Rozmarynova', marriedSurname: 'Jitrocelova', titleBefore: 'MUDr.',
            gender: 'female', isPlaceholder: false, birthDate: '1990-04-04', partnerships: [], parentIds: [], childIds: [],
        } as Person;
        d.persons[eliska.id] = eliska;
        const file = protectForOutput(d, 'initials', 'html');
        const held = file.persons[eliska.id];
        setTreeNameDisplaySource(() => ({ surnameDisplay: 'married', titlesShown: true }));
        const shown = held ? shownName(held) : '';
        for (const hidden of ['Eliška', 'Rozmarynova', 'Jitrocelova', 'MUDr.']) expect(shown).not.toContain(hidden);
        // The envelope's field is only the two choices: nothing of a person.
        expect(Object.keys(nameDisplayNow()).sort()).toEqual(['surnameDisplay', 'titlesShown']);
    });
});
