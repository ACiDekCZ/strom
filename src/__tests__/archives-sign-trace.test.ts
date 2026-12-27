/**
 * An archive by hand only says its state and its reason, nothing more (spec 206 §9.2): with and without `signable`
 * the list and the detail are the same to the letter, in every language and state, and neither says a word of a
 * signature or of one's own responsibility.
 */
import { afterEach, describe, expect, it } from 'vitest';
import fixture from './fixtures/research-archives.json';
import { sanitizeArchivesList } from '../research-archives.js';
import { setLanguage, type Language } from '../strings.js';
import { archiveDetailHtml, archivesGroupHtml, archivesListHtml } from '../ui/archives-settings-view.js';

const WORDS = /podpis|podeps|odpovědnost|signable|signature|\bsign(ed|ing)?\b|own risk|unterschr|eigene Verantwortung|podpisa|odpowiedzialność/i;
const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];
const items = [...fixture.list.items, ...fixture.extra];
const read = (signable: boolean) => sanitizeArchivesList({
    ...fixture.list, items: items.map(i => { const { signable: s, ...rest } = i as typeof i & { signable?: boolean }; return signable && s ? { ...rest, signable: true } : rest; }),
})!;

afterEach(() => setLanguage('en'));

describe('no trace of a signature', () => {
    for (const lang of LANGS) {
        it(lang, () => {
            setLanguage(lang);
            for (const up of [true, false]) {
                const draw = (signable: boolean): string[] => {
                    const v = { list: read(signable), at: 1_766_000_000_000, up, failed: null, lang, write: false };
                    return [archivesGroupHtml({ used: 5, common: 'auto', open: true }), archivesListHtml(v, ''), ...v.list.items.map(i => archiveDetailHtml(i, v))];
                };
                expect(draw(true)).toEqual(draw(false));
                for (const html of draw(true)) expect(html).not.toMatch(WORDS);
            }
        });
    }
});
