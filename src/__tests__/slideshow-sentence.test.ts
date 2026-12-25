import { describe, expect, it } from 'vitest';
import { factSentence } from '../slideshow-sentence.js';

type Stop = Parameters<typeof factSentence>[0];
const kesmar: Stop = {
    sex: 'm', occupation: 'Kovář', partner: { name: 'Lorvina Ulbernaskel', sex: 'f', wed: true, allChildren: true }, children: 5, ageAtDeath: { years: 62, approx: false },
};

describe('the sentence made of the facts (spec 056 §5)', () => {
    it('in the four languages', () => {
        expect(factSentence(kesmar, 'cs')).toBe('Kovář. Manželka: Lorvina Ulbernaskel. Měl 5 dětí. Dožil se 62 let.');
        expect(factSentence(kesmar, 'en')).toBe('Kovář. Married to Lorvina Ulbernaskel. 5 children. Died aged 62.');
        expect(factSentence(kesmar, 'de')).toBe('Kovář. Mit Lorvina Ulbernaskel hatte er 5 Kinder. Er wurde 62 Jahre alt.');
        expect(factSentence(kesmar, 'pl')).toMatch(/Lorvina Ulbernaskel.*Miał 5 dzieci\./);
    });

    it('children of more than one couple are never told as this one’s', () => {
        const two: Stop = { ...kesmar, partner: { ...kesmar.partner!, allChildren: false } };
        expect(factSentence(two, 'de')).toBe('Kovář. Ehefrau: Lorvina Ulbernaskel. Er hatte 5 Kinder. Er wurde 62 Jahre alt.');
    });

    it('an unknown sex gets a form without a gender; no facts give nothing; a story replaces it', () => {
        expect(factSentence({ sex: 'u', children: 2, ageAtDeath: { years: 1, approx: true } }, 'cs')).toBe('Děti: 2. Věk při úmrtí: asi 1 rok.');
        expect(factSentence({ sex: 'm' }, 'cs')).toBe('');
        expect(factSentence({ ...kesmar, story: 'Příběh.' }, 'cs')).toBe('');
    });

    it('a child who died before the first birthday', () => {
        expect(factSentence({ sex: 'f', ageAtDeath: { years: 0, approx: false } }, 'cs')).toBe('Zemřela v prvním roce života.');
    });
});
