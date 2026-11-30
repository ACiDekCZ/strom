/**
 * The diary names what a detail is (spec 142): an event the research sends without its TYPE label (`kind: 'EVEN'`)
 * reads as the language's word for an event, never the bare tag "even"; a label wins; an unknown tag stays in small letters.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { diaryFactKind } from '../research-diary-found.js';
import { setLanguage } from '../strings.js';

describe('diaryFactKind', () => {
    afterEach(() => setLanguage('en'));

    it.each([
        ['en', 'event'], ['cs', 'událost'], ['de', 'Ereignis'], ['pl', 'zdarzenie'],
    ] as const)('EVEN without a label in %s reads %s', (lang, word) => {
        setLanguage(lang);
        const kind = diaryFactKind({ kind: 'EVEN' });
        expect(kind).toBe(word);
        expect(kind.toLowerCase()).not.toBe('even');
    });

    it('the research label wins over the kind', () => {
        expect(diaryFactKind({ kind: 'EVEN', label: 'Confirmation' })).toBe('Confirmation');
    });

    it('a known kind and an unknown tag', () => {
        setLanguage('cs');
        expect(diaryFactKind({ kind: 'BIRT' })).toBe('narození');
        expect(diaryFactKind({ kind: 'GRAD' })).toBe('grad');
    });
});
