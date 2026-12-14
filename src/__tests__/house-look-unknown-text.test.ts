/**
 * What of a house's look is not known, as the research writes it, shown to a person (1214): the research's working
 * label in front and its references to its steps by hand by their ids stay out; the rest as written.
 */
import { describe, expect, it } from 'vitest';
import { lookUnknownText } from '../house-page.js';

const manual = [{ id: 'o1' }, { id: 'o2' }];

describe('lookUnknownText (1214)', () => {
    it('the working label goes, the sentence starts with a capital', () => {
        expect(lookUnknownText('podoba: víc automaticky nejde – žádný volný obrázek ani popis'))
            .toBe('Víc automaticky nejde – žádný volný obrázek ani popis');
        expect(lookUnknownText('Look: no free picture found')).toBe('No free picture found');
    });

    it('a step by hand by its id: in parentheses or alone', () => {
        expect(lookUnknownText('podoba: víc automaticky nejde – obrázek domu nikde, indikační skica jen ručně (ruční krok o1)', manual))
            .toBe('Víc automaticky nejde – obrázek domu nikde, indikační skica jen ručně');
        expect(lookUnknownText('podoba: víc automaticky nejde – skica jen ručně, ruční krok o1', manual))
            .toBe('Víc automaticky nejde – skica jen ručně');
        expect(lookUnknownText('podoba: skica jen ručně (viz ruční krok o1, o2).', manual)).toBe('Skica jen ručně.');
        expect(lookUnknownText('podoba: skica jen ručně (o2)', manual)).toBe('Skica jen ručně');
        expect(lookUnknownText('look: the sketch by hand only, see manual step o1', manual)).toBe('The sketch by hand only');
    });

    it('nothing else changes: a text without the label and the ids as written', () => {
        expect(lookUnknownText('Jak dům vypadal před požárem 1890, není známo.')).toBe('Jak dům vypadal před požárem 1890, není známo.');
        expect(lookUnknownText('Dům č. 12 (o patro vyšší) není na snímku')).toBe('Dům č. 12 (o patro vyšší) není na snímku');
        // Nothing left but the reference: the text as written rather than none.
        expect(lookUnknownText('Podoba domu: ruční krok o1')).toBe('Podoba domu: ruční krok o1');
    });
});
