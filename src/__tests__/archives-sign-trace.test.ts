/**
 * The way at one's own risk is never offered (spec 206 §9.2): an archive by hand only says its state and its reason.
 * The one trace is the last row of its detail, only where the running research has just said it can be signed; the
 * list, the group, the last known state, a device and every other text of the app say no word of it.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import fixture from './fixtures/research-archives.json';
import { sanitizeArchivesList } from '../research-archives.js';
import { getStringsForLang, setLanguage, type Language } from '../strings.js';
import { archiveDetailHtml, archivesGroupHtml, archivesListHtml } from '../ui/archives-settings-view.js';

const WORDS = /podpis|podeps|odpovědnost|signable|signature|\bsign(ed|ing)?\b|own[ -]risk|unterschr|eigene Verantwortung|podpisa|odpowiedzialność/i;
/** The same, narrow enough for the whole app (a file is signed, a photo has a signature). */
const OFFER = /vlastní odpovědnost|own risk|eigene (Verantwortung|Gefahr)|eigenes Risiko|własną odpowiedzialność|własne ryzyko|archives?[ -]sign/i;
const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];
const items = [...fixture.list.items, ...fixture.extra] as (Record<string, unknown> & { key: string })[];
const read = (signable: boolean) => sanitizeArchivesList({ ...fixture.list, items: items.map(({ signable: s, ...rest }) => (signable && s ? { ...rest, signable: true } : rest)) })!;
const KEYS = new Set(items.filter(i => i.signable).map(i => i.key));
const ROW = /<button type="button" class="link-button archives-own-risk" id="archives-own-risk">[^<]*<\/button>$/;

afterEach(() => setLanguage('en'));

/** Every text of a language's strings (a function called with plain arguments), but for `skip`. */
function texts(value: unknown, path: string, skip: (path: string) => boolean, out: [string, string][] = []): [string, string][] {
    if (skip(path)) return out;
    if (typeof value === 'string') out.push([path, value]);
    // A text made by a function: its source has the words, whatever it is called with.
    else if (typeof value === 'function') out.push([path, String(value)]);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) texts(v, path ? `${path}.${k}` : k, skip, out);
    return out;
}

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name === '__tests__' ? []
        : e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);
}

describe('no trace of a signature', () => {
    for (const lang of LANGS) {
        it(`${lang}: the list, the group and the detail`, () => {
            setLanguage(lang);
            expect(KEYS.size).toBeGreaterThan(3);
            const draw = (raw: boolean, over: { up?: boolean; device?: boolean; failed?: 'failed' | null; fresh?: boolean } = {}): string[] => {
                const v = {
                    list: read(raw), at: 1_766_000_000_000, up: over.up ?? true, failed: over.failed ?? null, lang, write: false,
                    device: over.device ?? false, ...(over.fresh ? { signable: KEYS } : {}),
                };
                return [archivesGroupHtml({ used: 5, common: 'auto', open: true }), archivesListHtml(v, ''), ...v.list.items.map(i => archiveDetailHtml(i, v))];
            };
            for (const over of [{}, { up: false }, { up: false, fresh: true }, { device: true, fresh: true }, { failed: 'failed' as const, fresh: true }]) {
                expect(draw(true, over)).toEqual(draw(false, over));
                for (const html of draw(true, over)) expect(html).not.toMatch(WORDS);
            }
            // Fresh from the running research: one row more, the last of the detail, and nothing else changes.
            const plain = draw(true);
            const fresh = draw(true, { fresh: true });
            expect(fresh.map(h => h.replace(ROW, ''))).toEqual(plain);
            expect(fresh.filter(h => ROW.test(h))).toHaveLength(KEYS.size);
        });

        it(`${lang}: no other text of the app`, () => {
            const found = texts(getStringsForLang(lang), '', p => p === 'treeSettings.archives').filter(([, t]) => OFFER.test(t));
            expect(found.map(([p, t]) => `${p}: ${t.slice(0, 120)}`)).toEqual([]);
        });
    }

    it('its texts and its step are used only by the window of the archives', () => {
        const own = /[/\\]ui[/\\]archives-(sign|settings)-(ui|view)\.ts$/;
        const users = sources('src').filter(f => !own.test(f) && !/[/\\]strings(-pl[/\\]part2)?\.ts$/.test(f))
            .filter(f => /openArchiveSignStep|startArchiveSign|\.ownRisk\b|archives\.signTitle|archives\.sButton|archives-own-risk/.test(readFileSync(f, 'utf8')));
        expect(users).toEqual([]);
        // The one way to the step is the click on the row itself.
        const calls = sources('src').flatMap(f => [...readFileSync(f, 'utf8').matchAll(/this\.openArchiveSignStep\(/g)].map(() => f));
        expect(calls).toHaveLength(1);
    });

    it('nor the news, the README and the page itself', () => {
        for (const f of ['CHANGELOG.md', 'README.md', 'index.html']) if (existsSync(f)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/vlastní odpovědnost|own risk/i);
    });
});
