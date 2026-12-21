import { describe, expect, it } from 'vitest';
import { getStringsForLang, type Language } from '../strings.js';

describe('a list\'s tour beside the recipient\'s Browse (1221, ZADANI_UIX_uvod-obdarovaneho question 10)', () => {
    it('in every language the tour of a list is not the main Browse ("Rundgang ▶" beside "Ansehen" in German)', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as Language[]) {
            const S = getStringsForLang(lang);
            const tour = S.lists.alert.tourList.replace(/\s*▶$/, '').trim().toLowerCase();
            const browse = S.share.welcomeBrowse.trim().toLowerCase();
            expect(tour, lang).not.toBe(browse);
            expect(tour.split(/\s+/)[0], lang).not.toBe(browse.split(/\s+/)[0]);
        }
        expect(getStringsForLang('de').lists.alert.tourList).toBe('Rundgang ▶');
        expect(getStringsForLang('de').share.welcomeBrowse).toBe('Ansehen');
    });
});
