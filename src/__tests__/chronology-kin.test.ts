/**
 * The relation to the person in a chronology (spec 164 §12, K1.7): the word a
 * child, parent, partner or relative gets, the twin names (two sons Vlkodav
 * told apart by the birth year), and every kind of row as one sentence
 * "event · relation · name" in four languages for a man, a woman and a person
 * of unknown sex, the name never declined. Fictional people only.
 */
import { describe, it, expect } from 'vitest';
import { kinWordFor, familyRelTerm, twinNames, childAgeAtDeath, kinPointHtml, kinCoupleEventHtml, kinNamesHtml, kinFamilyHtml, type KinRowCtx } from '../chronology-kin.js';
import { computePersonLifeline, type LifelinePoint } from '../timeline.js';
import { getStringsForLang, type Language } from '../strings.js';
import type { Gender, Partnership, PartnershipId, PartnershipStatus, Person, PersonId, StromData } from '../types.js';

interface P { first: string; last: string; g?: Gender; born?: string; died?: string; parents?: string[] }

function tree(people: Record<string, P>, unions: [string, string, string, PartnershipStatus, string?, string?][]): StromData {
    const persons: Record<string, Person> = {};
    for (const [id, p] of Object.entries(people)) {
        persons[id] = {
            id: id as PersonId, firstName: p.first, lastName: p.last, ...(p.g ? { gender: p.g } : {}), isPlaceholder: false,
            partnerships: [], parentIds: (p.parents ?? []) as PersonId[], childIds: [],
            ...(p.born ? { birthDate: p.born } : {}), ...(p.died ? { deathDate: p.died } : {}),
        } as unknown as Person;
    }
    for (const p of Object.values(persons)) for (const par of p.parentIds) persons[par]?.childIds.push(p.id);
    const partnerships: Record<string, Partnership> = {};
    for (const [id, a, b, status, start, end] of unions) {
        partnerships[id] = {
            id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: [], status,
            ...(start ? { startDate: start } : {}), ...(end ? { endDate: end } : {}),
        };
        persons[a].partnerships.push(id as PartnershipId);
        persons[b].partnerships.push(id as PartnershipId);
    }
    return { version: 13, persons, partnerships } as unknown as StromData;
}

// Ctibora Lísková and Kvido Lísek; two sons Vlkodav (the first died a child), a daughter Hvězdoslava, Šiška of unknown sex;
// Ctibora's sister Hedvika and her daughter Dobroslava (Ctibora's niece); Bořivoj Kubát, no relative.
const DATA = tree({
    x: { first: 'Ctibora', last: 'Lísková', g: 'female', born: '1838', died: '1903', parents: ['fa', 'mo'] },
    fa: { first: 'Hostivít', last: 'Bramborník', g: 'male', born: '1808', died: '1873' },
    mo: { first: 'Radoslava', last: 'Bramborová', g: 'female', born: '1813', died: '1863' },
    sis: { first: 'Hedvika', last: 'Bramborová', g: 'female', born: '1841', parents: ['fa', 'mo'] },
    niece: { first: 'Dobroslava', last: 'Bramborníková', g: 'female', born: '1865', parents: ['sis'] },
    hus: { first: 'Kvido', last: 'Lísek', g: 'male', born: '1833', died: '1893' },
    son1: { first: 'Vlkodav', last: 'Lísek', g: 'male', born: '1861-03-02', died: '1863-06-01', parents: ['x', 'hus'] },
    dau: { first: 'Hvězdoslava', last: 'Lísková', g: 'female', born: '1863', parents: ['x', 'hus'] },
    son2: { first: 'Vlkodav', last: 'Lísek', g: 'male', born: '1869', parents: ['x', 'hus'] },
    kid: { first: 'Šiška', last: 'Lísek', born: '1873-03-02', died: '1873-03-20', parents: ['x', 'hus'] },
    grand: { first: 'Radim', last: 'Lísek', g: 'male', born: '1888', parents: ['son2'] },
    sil: { first: 'Zbyhněv', last: 'Bramborník', g: 'male', born: '1859' },
    dil: { first: 'Věnceslava', last: 'Kubátová', g: 'female', born: '1871' },
    stranger: { first: 'Bořivoj', last: 'Kubát', g: 'male', born: '1843' },
    ptn: { first: 'Jitka', last: 'Kubátová', g: 'female', born: '1848' },
    stranger2: { first: 'Dalibor', last: 'Kubát', g: 'male', born: '1845' },
}, [
    ['u1', 'hus', 'x', 'married', '1859'],
    ['u2', 'sil', 'dau', 'married', '1885'],
    ['u3', 'son2', 'dil', 'married', '1893', '1898'],
    ['u4', 'stranger', 'ptn', 'partners', '1873'],
    ['u5', 'son2', 'ptn', 'partners', '1899', '1901'],
]);

const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];

function ctx(lang: Language, points: readonly LifelinePoint[], xId = 'x', shielded?: (id: string) => boolean): KinRowCtx {
    const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return {
        data: DATA, xId, lang, S: getStringsForLang(lang), esc, twins: twinNames(points, DATA),
        nameHtml: (_id, name) => `<b>${esc(name)}</b>`, ...(shielded ? { shielded } : {}),
    };
}

/** The row's text without tags and with plain spaces. */
const plain = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ');

const LIFE = computePersonLifeline(DATA, 'x', { childEvents: true });
const row = (pred: (pt: LifelinePoint) => boolean): LifelinePoint => {
    const pt = LIFE.find(pred);
    if (!pt) throw new Error('no such row');
    return pt;
};
const born = (id: string) => row(pt => pt.kind === 'child' && pt.relatedId === id);
const kidEv = (id: string, ev: string) => row(pt => pt.kind === 'childEvent' && pt.relatedId === id && pt.childEvent === ev);

describe('kinWordFor (spec 164 §12)', () => {
    it('a child, a parent and a partner straight from the data, by sex', () => {
        expect(kinWordFor(DATA, 'x', 'son1', 'cs')).toEqual({ word: 'syn', g: 'm' });
        expect(kinWordFor(DATA, 'x', 'dau', 'en')).toEqual({ word: 'daughter', g: 'f' });
        expect(kinWordFor(DATA, 'x', 'kid', 'cs')).toEqual({ word: 'dítě', g: 'u' });
        expect(kinWordFor(DATA, 'x', 'kid', 'de')).toEqual({ word: 'Kind', g: 'u' });
        expect(kinWordFor(DATA, 'x', 'fa', 'pl')).toEqual({ word: 'ojciec', g: 'm' });
        expect(kinWordFor(DATA, 'x', 'mo', 'cs')?.word).toBe('matka');
        expect(kinWordFor(DATA, 'x', 'hus', 'cs')).toEqual({ word: 'manžel', g: 'm' });
        expect(kinWordFor(DATA, 'hus', 'x', 'de')?.word).toBe('Ehefrau');
    });

    it('a partner without a marriage is the partner, a divorced one the husband / wife', () => {
        expect(kinWordFor(DATA, 'stranger', 'ptn', 'cs')?.word).toBe('partnerka');
        expect(kinWordFor(DATA, 'ptn', 'stranger', 'en')?.word).toBe('partner');
        expect(kinWordFor(DATA, 'son2', 'dil', 'cs')?.word).toBe('manželka');
        // Two unions with one person: the row's own union decides.
        expect(kinWordFor(DATA, 'son2', 'ptn', 'cs', { unionId: 'u5' })?.word).toBe('partnerka');
    });

    it('the views of a family name a partner as the chronology does, not "husband / partner" (N1 of 164 U2)', () => {
        const id = (s: string) => s as PersonId;
        expect(familyRelTerm(DATA, id('x'), id('hus'))).toEqual({ cs: 'manžel', en: 'husband', de: 'Ehemann', pl: 'mąż' });
        expect(familyRelTerm(DATA, id('hus'), id('x'))).toEqual({ cs: 'manželka', en: 'wife', de: 'Ehefrau', pl: 'żona' });
        expect(familyRelTerm(DATA, id('stranger'), id('ptn'))).toEqual({ cs: 'partnerka', en: 'partner', de: 'Partnerin', pl: 'partnerka' });
        expect(familyRelTerm(DATA, id('ptn'), id('stranger'))).toEqual({ cs: 'partner', en: 'partner', de: 'Partner', pl: 'partner' });
        // A divorce ends a marriage: still the wife, as the chronology's "Divorced — wife …".
        expect(familyRelTerm(DATA, id('son2'), id('dil'))?.cs).toBe('manželka');
        // Unknown sex: the spouse.
        const d = tree({ a: { first: 'Ctibor', last: 'Lísek', g: 'male' }, b: { first: 'Vratislav', last: 'Kubát' } }, [['v', 'a', 'b', 'married']]);
        expect(familyRelTerm(d, id('a'), id('b'))).toEqual({ cs: 'choť', en: 'spouse', de: 'Ehepartner', pl: 'małżonek' });
        // Every language, by sex: the word in a chronology and in the Family section is one.
        for (const lang of ['cs', 'en', 'de', 'pl'] as Language[]) {
            for (const [a, b] of [['x', 'hus'], ['hus', 'x'], ['stranger', 'ptn'], ['ptn', 'stranger'], ['x', 'grand'], ['x', 'niece']]) {
                expect(familyRelTerm(DATA, id(a), id(b))?.[lang]).toBe(kinWordFor(DATA, a, b, lang)?.word);
            }
        }
        // Nobody related.
        expect(familyRelTerm(DATA, id('x'), id('stranger'))).toBeNull();
    });

    it('the others by findRelationship: a grandson, a niece; nobody related → null', () => {
        expect(kinWordFor(DATA, 'x', 'grand', 'cs')?.word).toBe('vnuk');
        expect(kinWordFor(DATA, 'x', 'niece', 'cs')?.word).toBe('neteř');
        expect(kinWordFor(DATA, 'x', 'niece', 'en')?.word).toBe('niece');
        expect(kinWordFor(DATA, 'x', 'stranger', 'cs')).toBeNull();
        expect(kinWordFor(DATA, 'x', 'x', 'cs')).toBeNull();
    });

    it('a child’s age at the death', () => {
        expect(childAgeAtDeath(DATA, 'son1')).toBe(2);
        expect(childAgeAtDeath(DATA, 'kid')).toBe(0);
        expect(childAgeAtDeath(DATA, 'dau')).toBeUndefined();
    });

    it('an uncertain death: "(asi 28)" / "(etwa 28)" of an estimate as the family pages say it, none of a bound (1206)', () => {
        const data = structuredClone(DATA);
        const dau = data.persons['dau' as PersonId];
        const at = (died: string, lang: Language): string => {
            dau.deathDate = died;
            const life = computePersonLifeline(data, 'x', { childEvents: true });
            const pt = life.find(p => p.kind === 'childEvent' && p.relatedId === 'dau' && p.childEvent === 'death');
            if (!pt) throw new Error('no death row');
            return plain(kinPointHtml({ ...ctx(lang, life), data }, pt)!);
        };
        expect(at('~1891', 'cs')).toContain('Hvězdoslava Lísková (asi 28)');
        expect(at('~1891', 'de')).toContain('Hvězdoslava Lísková (etwa 28)');
        expect(at('~1891', 'en')).toContain('Hvězdoslava Lísková (about 28)');
        // "After 1891" says no age (the dates give none), never a plain "(28 let)".
        expect(at('>1891', 'cs')).not.toMatch(/\(\d|let\)/);
        expect(at('1891', 'cs')).toContain('Hvězdoslava Lísková (28 let)');
        expect(childAgeAtDeath(data, 'dau')).toBe(28);
        dau.deathDate = '~1891';
        expect(childAgeAtDeath(data, 'dau')).toBeUndefined();
    });
});

describe('twinNames', () => {
    it('two sons Vlkodav Lísek: the name is a twin; a name carried once is not', () => {
        const t = twinNames(LIFE, DATA);
        expect([...t]).toEqual(['Vlkodav Lísek']);
    });

    it('one Vlkodav in the chronology (the other not named in it): no twin', () => {
        expect(twinNames(LIFE.filter(pt => pt.relatedId !== 'son1'), DATA).size).toBe(0);
    });

    it('the extra ids (the detail’s family rows) and the subjects of a part at an event count', () => {
        expect([...twinNames(LIFE.filter(pt => pt.relatedId !== 'son1'), DATA, ['son1'])]).toEqual(['Vlkodav Lísek']);
    });
});

describe('kin rows (spec 164 §12)', () => {
    it('cs: the sentences of the design, the verb by the sex, two sons Vlkodav told apart', () => {
        const k = ctx('cs', LIFE);
        expect(kinPointHtml(k, born('son1'))).toBe('Narodil se <span class="ev-rel">syn</span>&nbsp;<b>Vlkodav Lísek</b> <span class="ev-rel">(*\u00a01861)</span>');
        expect(kinPointHtml(k, born('son2'))).toBe('Narodil se <span class="ev-rel">syn</span>&nbsp;<b>Vlkodav Lísek</b> <span class="ev-rel">(*\u00a01869)</span>');
        expect(kinPointHtml(k, born('dau'))).toBe('Narodila se <span class="ev-rel">dcera</span>&nbsp;<b>Hvězdoslava Lísková</b>');
        expect(kinPointHtml(k, born('kid'))).toBe('Narodilo se <span class="ev-rel">dítě</span>&nbsp;<b>Šiška Lísek</b>');
        expect(kinPointHtml(k, kidEv('son1', 'death'))).toBe('Zemřel <span class="ev-rel">syn</span>&nbsp;<b>Vlkodav Lísek</b> <span class="ev-rel">(*\u00a01861, 2 roky)</span>');
        expect(kinPointHtml(k, kidEv('kid', 'death'))).toBe('Zemřelo <span class="ev-rel">dítě</span>&nbsp;<b>Šiška Lísek</b> <span class="ev-rel">(do 1 roku)</span>');
        expect(plain(kinPointHtml(k, kidEv('dau', 'marriage'))!)).toBe('Vdala se dcera Hvězdoslava Lísková');
        expect(plain(kinPointHtml(k, kidEv('son2', 'marriage'))!)).toBe('Oženil se syn Vlkodav Lísek (*\u00a01869)');
        expect(plain(kinPointHtml(k, kidEv('son2', 'divorce'))!)).toBe('Rozvedl se syn Vlkodav Lísek (*\u00a01869)');
        expect(kinPointHtml(k, row(pt => pt.kind === 'marriage'))).toBe('Sňatek — <span class="ev-rel">manžel</span>&nbsp;<b>Kvido Lísek</b>');
        // Rows without another person stay as they were.
        expect(kinPointHtml(k, row(pt => pt.kind === 'birth'))).toBeNull();
    });

    it('a burial merged with the death, a partnership’s end, a couple’s event', () => {
        const k = ctx('cs', LIFE);
        expect(plain(kinPointHtml(k, kidEv('son1', 'death'), true)!)).toBe('Zemřel a pohřben syn Vlkodav Lísek (*\u00a01861, 2 roky)');
        const SON2 = computePersonLifeline(DATA, 'son2', { childEvents: true });
        const kj = ctx('cs', SON2, 'son2');
        const ended = SON2.find(pt => pt.kind === 'divorce' && pt.partnershipId === 'u5')!;
        expect(plain(kinPointHtml(kj, ended)!)).toBe('Konec vztahu — partnerka Jitka Kubátová');
        const divorce = SON2.find(pt => pt.kind === 'divorce' && pt.partnershipId === 'u3')!;
        expect(plain(kinPointHtml(kj, divorce)!)).toBe('Rozvod — manželka Věnceslava Kubátová');
        const banns: LifelinePoint = { year: 1859, sortKey: 1859.1, kind: 'coupleEvent', partnershipId: 'u1' as PartnershipId, relatedId: 'hus', relatedName: 'Kvido Lísek' };
        expect(kinCoupleEventHtml(k, banns, 'Ohlášky')).toBe('Ohlášky — <span class="ev-rel">manžel</span>&nbsp;<b>Kvido Lísek</b>');
    });

    it('four languages, a man, a woman and an unknown sex: one sentence, the name whole', () => {
        // The parenthesis follows the name (en / de: before the verb).
        const want: Record<Language, string[]> = {
            cs: ['Narodil se syn Vlkodav Lísek (*\u00a01869)', 'Zemřel syn Vlkodav Lísek (*\u00a01861, 2 roky)', 'Oženil se syn Vlkodav Lísek (*\u00a01869)',
                'Narodila se dcera Hvězdoslava Lísková', 'Vdala se dcera Hvězdoslava Lísková', 'Narodilo se dítě Šiška Lísek', 'Zemřelo dítě Šiška Lísek (do 1 roku)'],
            en: ['Son Vlkodav Lísek (*\u00a01869) born', 'Son Vlkodav Lísek (*\u00a01861, 2 years) died', 'Son Vlkodav Lísek (*\u00a01869) married',
                'Daughter Hvězdoslava Lísková born', 'Daughter Hvězdoslava Lísková married', 'Child Šiška Lísek born', 'Child Šiška Lísek (under 1 year) died'],
            de: ['Sohn Vlkodav Lísek (*\u00a01869) geboren', 'Sohn Vlkodav Lísek (*\u00a01861, 2 Jahre) gestorben', 'Sohn Vlkodav Lísek (*\u00a01869) hat geheiratet',
                'Tochter Hvězdoslava Lísková geboren', 'Tochter Hvězdoslava Lísková hat geheiratet', 'Kind Šiška Lísek geboren', 'Kind Šiška Lísek (unter 1 Jahr) gestorben'],
            pl: ['Urodził się syn Vlkodav Lísek (*\u00a01869)', 'Zmarł syn Vlkodav Lísek (*\u00a01861, 2 lata)', 'Ożenił się syn Vlkodav Lísek (*\u00a01869)',
                'Urodziła się córka Hvězdoslava Lísková', 'Wyszła za mąż córka Hvězdoslava Lísková', 'Urodziło się dziecko Šiška Lísek', 'Zmarło dziecko Šiška Lísek (poniżej roku)'],
        };
        const rows = [born('son2'), kidEv('son1', 'death'), kidEv('son2', 'marriage'), born('dau'), kidEv('dau', 'marriage'), born('kid'), kidEv('kid', 'death')];
        for (const lang of LANGS) {
            const k = ctx(lang, LIFE);
            const html = rows.map(pt => kinPointHtml(k, pt)!);
            // The relation muted right before the name, a no-break space between them.
            for (const h of html) expect(h).toMatch(/<span class="ev-rel">[^<]+<\/span>&nbsp;<b>(Vlkodav Lísek|Hvězdoslava Lísková|Šiška Lísek)<\/b>/);
            expect(html.map(plain)).toEqual(want[lang]);
        }
    });

    it('the own marriage in en / de / pl takes the dash, the relation not after a preposition', () => {
        const m = row(pt => pt.kind === 'marriage');
        expect(plain(kinPointHtml(ctx('en', LIFE), m)!)).toBe('Married — husband Kvido Lísek');
        expect(plain(kinPointHtml(ctx('de', LIFE), m)!)).toBe('Heirat — Ehemann Kvido Lísek');
        expect(plain(kinPointHtml(ctx('pl', LIFE), m)!)).toBe('Ślub – mąż Kvido Lísek');
    });

    it('a couple that never married begins a relationship, no wedding, in every language (spec 166 D2)', () => {
        // Vlkodav (*1869) and Jitka Kubátová: partners from 1899. His mother's row and his own say no wedding.
        const kidStart = row(pt => pt.kind === 'childEvent' && pt.childEvent === 'marriage' && pt.relatedId === 'son2' && pt.year === 1899);
        expect(kidStart.unmarried).toBe(true);
        const SON2 = computePersonLifeline(DATA, 'son2', { childEvents: true });
        const own = SON2.find(pt => pt.kind === 'marriage' && pt.partnershipId === 'u5')!;
        expect(own.unmarried).toBe(true);
        const want: Record<Language, [string, string]> = {
            cs: ['Navázal vztah syn Vlkodav Lísek (*\u00a01869)', 'Začátek vztahu — partnerka Jitka Kubátová'],
            en: ['Son Vlkodav Lísek (*\u00a01869) began a relationship', 'Relationship began — partner Jitka Kubátová'],
            de: ['Sohn Vlkodav Lísek (*\u00a01869) ging eine Beziehung ein', 'Beginn der Beziehung — Partnerin Jitka Kubátová'],
            pl: ['Związał się syn Vlkodav Lísek (*\u00a01869)', 'Początek związku – partnerka Jitka Kubátová'],
        };
        for (const lang of LANGS) {
            expect([plain(kinPointHtml(ctx(lang, LIFE), kidStart)!), plain(kinPointHtml(ctx(lang, SON2, 'son2'), own)!)]).toEqual(want[lang]);
        }
        // The marriage of the same son stays a wedding.
        const wed = SON2.find(pt => pt.kind === 'marriage' && pt.partnershipId === 'u3')!;
        expect(wed.unmarried).toBeUndefined();
        expect(plain(kinPointHtml(ctx('de', SON2, 'son2'), wed)!)).toBe('Heirat — Ehefrau Věnceslava Kubátová');
        const pm = (lang: Language) => getStringsForLang(lang).personModal;
        expect(pm('cs').kinPartnered('f', 'dcera', 'Hvězdoslava')).toBe('Navázala vztah dcera Hvězdoslava');
        expect(pm('cs').kinPartnered('u', 'dítě', 'Šiška')).toBe('Začátek vztahu: dítě Šiška');
        expect(pm('de').lifelinePartnershipUnknown).toBe('Beginn der Beziehung');
    });

    it('an unknown sex: the neuter forms of wedding, divorce and separation', () => {
        const texts = (lang: Language) => getStringsForLang(lang).personModal;
        expect(texts('cs').kinMarried('u', 'dítě', 'Šiška')).toBe('Sňatek: dítě Šiška');
        expect(texts('cs').kinDivorced('u', 'dítě', 'Šiška')).toBe('Rozvod: dítě Šiška');
        expect(texts('cs').kinParted('u', 'dítě', 'Šiška')).toBe('Rozchod: dítě Šiška');
        expect(texts('cs').kinBuried('u', 'dítě', 'Šiška')).toBe('Pohřbeno dítě Šiška');
        expect(texts('pl').kinMarried('u', 'dziecko', 'Šiška')).toBe('Ślub: dziecko Šiška');
        expect(texts('en').kinParted('u', 'child', 'Šiška')).toBe('Child Šiška separated');
        expect(texts('de').kinBuried('f', 'Tochter', 'Hvězdoslava')).toBe('Tochter Hvězdoslava begraben');
    });

    it('a part at an event: the relation before a relative, none before a person who is no relative', () => {
        const k = ctx('cs', LIFE);
        expect(kinNamesHtml(k, ['niece'])).toBe('<span class="ev-rel">neteř</span>&nbsp;<b>Dobroslava Bramborníková</b>');
        expect(plain(kinNamesHtml(k, ['grand', 'niece']))).toBe('vnuk Radim Lísek a neteř Dobroslava Bramborníková');
        expect(kinNamesHtml(k, ['stranger', 'stranger2'])).toBe('<b>Bořivoj Kubát</b> a <b>Dalibor Kubát</b>');
    });

    it('a protected living person: the relation, no birth year or age', () => {
        const k = ctx('cs', LIFE, 'x', id => id === 'son2');
        expect(plain(kinPointHtml(k, born('son2'))!)).toBe('Narodil se syn Vlkodav Lísek');
        expect(plain(kinPointHtml(k, born('son1'))!)).toBe('Narodil se syn Vlkodav Lísek (*\u00a01861)');
    });

    it('a family row of the detail: the relation word muted in every language', () => {
        const esc = (t: string): string => t;
        for (const lang of LANGS) {
            const D = getStringsForLang(lang).timeline.detail;
            const html = kinFamilyHtml(esc, D.famDeath.father('\u0000'), '<b>Hostivít</b>');
            expect(html).toMatch(/<span class="ev-rel">[^<]+<\/span>&nbsp;<b>Hostivít<\/b>/);
        }
        expect(kinFamilyHtml(esc, getStringsForLang('cs').timeline.detail.famDeath.father('\u0000'), '<b>J</b>'))
            .toBe('zemřel <span class="ev-rel">otec</span>&nbsp;<b>J</b>');
    });

    it('the texts address nobody', () => {
        for (const lang of LANGS) {
            const pm = getStringsForLang(lang).personModal;
            const all = (['m', 'f', 'u'] as const).flatMap(g => [pm.kinBorn, pm.kinDied, pm.kinDiedBuried, pm.kinBuried, pm.kinMarried, pm.kinPartnered, pm.kinDivorced, pm.kinParted]
                .map(fn => fn(g, 'R', 'W')));
            for (const t of all) {
                expect(t).toContain('R');
                expect(t).toContain('W');
                expect(t).not.toMatch(/\b(you|your|Sie|Ihr|du|vy|váš|ty)\b/i);
            }
        }
    });
});
