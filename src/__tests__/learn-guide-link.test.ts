/**
 * The beginners' guide on the website (spec 101 U6): Help and the empty tree
 * link it in the app's language, at the website's addresses (English without
 * a prefix, the other languages of the site under theirs).
 */
import { describe, expect, it } from 'vitest';
import { learnGuideUrl } from '../about-links.js';
import { getStringsForLang } from '../strings.js';

describe('learnGuideUrl', () => {
    it('English at /learn/, cs/de/pl under their prefix', () => {
        expect(learnGuideUrl('en')).toBe('https://stromapp.info/learn/');
        expect(learnGuideUrl('cs')).toBe('https://stromapp.info/cs/learn/');
        expect(learnGuideUrl('de')).toBe('https://stromapp.info/de/learn/');
        expect(learnGuideUrl('pl')).toBe('https://stromapp.info/pl/learn/');
    });

    it('has the link text in every language', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            const s = getStringsForLang(lang);
            expect(s.help.learn.length).toBeGreaterThan(5);
            expect(s.emptyState.learn.length).toBeGreaterThan(5);
        }
    });
});
