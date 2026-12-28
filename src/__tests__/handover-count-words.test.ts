/** Every number in the windows of a task handed over has its noun, in the form the language asks for (1, 2-4, 5 and more). */
import { describe, expect, it } from 'vitest';
import { getStringsForLang } from '../strings.js';

const LANGS = ['en', 'cs', 'de', 'pl'] as const;
const words = (lang: typeof LANGS[number]) => getStringsForLang(lang).live.handover;
/** A number followed by nothing, or by punctuation only. */
const BARE = /\d(?=\s*(?:$|[.:;,·]))/;

describe('numbers with a noun', () => {
    it('what a result brings', () => {
        expect([1, 2, 5, 22].map(n => words('cs').sumNew(n))).toEqual(['1 nový záznam', '2 nové záznamy', '5 nových záznamů', '22 nových záznamů']);
        expect([1, 7].map(n => words('en').sumNew(n))).toEqual(['1 new item', '7 new items']);
        expect([1, 7].map(n => words('de').sumNew(n))).toEqual(['1 neue Angabe', '7 neue Angaben']);
        expect([1, 2, 5, 22].map(n => words('pl').sumNew(n))).toEqual(['1 nowy zapis', '2 nowe zapisy', '5 nowych zapisów', '22 nowe zapisy']);
        expect([1, 3, 6].map(n => words('cs').newRest(n))).toEqual(['1 další záznam', '3 další záznamy', '6 dalších záznamů']);
        expect([1, 3, 6].map(n => words('pl').newScanSum(n))).toEqual(['niezgodne ze skanem: 1 informacja', 'niezgodne ze skanem: 3 informacje', 'niezgodne ze skanem: 6 informacji']);
    });

    it('what is left to decide', () => {
        expect([1, 3, 6].map(n => words('cs').leftRow(2, n))).toEqual(['výsledek 2: zbývá rozhodnout 1 položku', 'výsledek 2: zbývá rozhodnout 3 položky', 'výsledek 2: zbývá rozhodnout 6 položek']);
        expect([1, 3, 6].map(n => words('pl').leftRow(2, n))).toEqual(['wynik 2: do rozstrzygnięcia została 1 pozycja', 'wynik 2: do rozstrzygnięcia zostały 3 pozycje', 'wynik 2: do rozstrzygnięcia zostało 6 pozycji']);
    });

    it('Czech "more" takes the form of its number', () => {
        const T = getStringsForLang('cs');
        expect([1, 3, 225].map(n => T.familyPages.morePlaces(n))).toEqual(['+ 1 další', '+ 3 další', '+ 225 dalších']);
    });

    for (const lang of LANGS) for (const n of [1, 3, 6]) it(`${lang}, ${n}: no number stands alone`, () => {
        const L = words(lang);
        for (const said of [
            L.sumNew(n), L.newRest(n), L.newMatchMore(n), L.newScanSum(n), L.notTakenNew(n), L.leftRow(0, n), L.autoRow(1, n), L.leftLine(n, ''),
            L.acceptLeft(n), L.reviewLeft(n, 0), L.autoDone('', '', n, ''), L.computerDecided('', '', n),
        ]) expect(said.replace(/\b1:/, ':')).not.toMatch(BARE);
        expect(getStringsForLang(lang).treeSettings.archives.groupSum(n, 'x')).toMatch(new RegExp(`${n} [Aa]rchi`));
    });
});
