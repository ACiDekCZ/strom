import { describe, expect, it } from 'vitest';
import { factSentence } from '../slideshow-sentence.js';

type Stop = Parameters<typeof factSentence>[0];
const kesmar: Stop = {
    living: false, sex: 'm', occupation: 'Kovář', partner: { name: 'Lorvina Ulbernaskel', sex: 'f', wed: true, allChildren: true }, children: 5, ageAtDeath: { years: 62, approx: false },
};

describe('the sentence made of the facts (spec 056 §5)', () => {
    it('in the four languages', () => {
        expect(factSentence(kesmar, 'cs')).toBe('Kovář. Manželka: Lorvina Ulbernaskel. Měl 5 dětí. Dožil se 62 let.');
        expect(factSentence(kesmar, 'en')).toBe('Kovář. Married to Lorvina Ulbernaskel. 5 children. Died aged 62.');
        expect(factSentence(kesmar, 'de')).toBe('Kovář. Mit Lorvina Ulbernaskel hatte er 5 Kinder. Wurde 62 Jahre alt.');
        expect(factSentence(kesmar, 'pl')).toMatch(/Lorvina Ulbernaskel.*Miał 5 dzieci\./);
    });

    it('what a living person has is told in the present tense, in the four languages (1225)', () => {
        const alive: Stop = { living: true, sex: 'f', occupation: 'Švadlena', partner: { name: 'Kesmar Ulbernaskel', sex: 'm', wed: true, allChildren: true }, children: 2 };
        expect(factSentence(alive, 'cs')).toBe('Švadlena. Manžel: Kesmar Ulbernaskel. Má 2 děti.');
        expect(factSentence(alive, 'en')).toBe('Švadlena. Married to Kesmar Ulbernaskel. 2 children.');
        expect(factSentence(alive, 'de')).toBe('Švadlena. Mit Kesmar Ulbernaskel hat sie 2 Kinder.');
        expect(factSentence(alive, 'pl')).toBe('Švadlena. Mąż: Kesmar Ulbernaskel. Ma 2 dzieci.');
        const only: Stop = { living: true, sex: 'm', children: 1 };
        expect((['cs', 'en', 'de', 'pl'] as const).map(l => factSentence(only, l))).toEqual(['Má 1 dítě.', '1 child.', 'Hat 1 Kind.', 'Ma 1 dziecko.']);
    });

    it('children of more than one couple are never told as this one’s', () => {
        const two: Stop = { ...kesmar, partner: { ...kesmar.partner!, allChildren: false } };
        expect(factSentence(two, 'de')).toBe('Kovář. Ehefrau: Lorvina Ulbernaskel. Hatte 5 Kinder. Wurde 62 Jahre alt.');
    });

    it('an unknown sex gets a form without a gender; no facts give nothing; a story replaces it', () => {
        expect(factSentence({ living: false, sex: 'u', children: 2, ageAtDeath: { years: 1, approx: true } }, 'cs')).toBe('Děti: 2. Věk při úmrtí: asi 1 rok.');
        expect(factSentence({ living: false, sex: 'm' }, 'cs')).toBe('');
        expect(factSentence({ ...kesmar, story: 'Příběh.' }, 'cs')).toBe('');
    });

    it('a name of initials ends its sentence with one full stop (1225 N5)', () => {
        const initials: Stop = { ...kesmar, partner: { ...kesmar.partner!, name: 'Z. Ž.', allChildren: false } };
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            expect(factSentence(initials, lang)).toContain('Z. Ž.');
            expect(factSentence(initials, lang)).not.toContain('..');
        }
        expect(factSentence(initials, 'cs')).toBe('Kovář. Manželka: Z. Ž. Měl 5 dětí. Dožil se 62 let.');
    });

    it('a child who died before the first birthday', () => {
        expect(factSentence({ living: false, sex: 'f', ageAtDeath: { years: 0, approx: false } }, 'cs')).toBe('Zemřela v prvním roce života.');
    });
});
