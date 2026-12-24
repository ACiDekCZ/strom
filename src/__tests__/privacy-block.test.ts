/**
 * The one block "Protecting living people" (spec 151 §1, src/ui/privacy-block.ts):
 * the same heading, the four modes in PRIVACY_ORDER, the sentence of the chosen
 * mode and the deceased staying whole; an output without living people only
 * says so (B2); where the mode came from; the mode the outputs start with
 * (Settings, K1.3, default Initials).
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '../types.js';
import { PRIVACY_ORDER, privacyModeDesc, privacyModeLabel, type PrivacyMode } from '../privacy.js';
import { setLanguage, strings } from '../strings.js';
import { SettingsManager } from '../settings.js';
import { SETTINGS_KEY } from '../model-values.js';
import { bindPrivacyBlock, privacyBlockHtml, privacyCountText, privacyDescText, privacyTvRows, windowPrintFooterCss } from '../ui/privacy-block.js';
import { HELP_TOPICS } from '../help/topics.js';

const base = { name: 'export-pv', origin: null, heading: 'field' as const, living: 3 };

/** The radios' values in their order and the one checked. */
function radios(html: string): { values: string[]; checked: string[] } {
    const values = [...html.matchAll(/<input type="radio" name="[^"]+" value="([a-z]+)"( checked)?>/g)];
    return { values: values.map(m => m[1]), checked: values.filter(m => m[2]).map(m => m[1]) };
}

describe('privacyBlockHtml (spec 151 §1)', () => {
    beforeAll(() => { setLanguage('en'); });

    it('the modes in one order, mildest first', () => {
        expect(PRIVACY_ORDER).toEqual(['full', 'initials', 'minimal', 'anonymous', 'omit']);
    });

    for (const mode of PRIVACY_ORDER) {
        it(`${mode}: the heading, the five radios in order with ${mode} checked, its sentence and the deceased staying whole`, () => {
            const html = privacyBlockHtml({ ...base, mode });
            expect(html).toContain('<span class="pv-t" id="export-pv-h">Protecting living people</span>');
            expect(html).toContain('class="help-mark"');
            expect(html).toContain(`aria-label="${strings.help.mark(strings.help.topics.privacy)}"`);
            const r = radios(html);
            expect(r.values).toEqual([...PRIVACY_ORDER]);
            expect(r.checked).toEqual([mode]);
            expect(html).toContain(`<p class="pv-desc">${privacyModeDesc(mode)} The deceased stay complete, sources included${mode === 'full' ? '' : '; a living person’s full name in their texts is written as elsewhere in the output'}.</p>`);
            expect(html).not.toContain('pv-none');
        });
    }

    it('the names of the modes, long and short', () => {
        expect(PRIVACY_ORDER.map(m => privacyModeLabel(m))).toEqual(['Full details', 'Initials + birth year', 'Surname only', 'Hide names', 'Leave out the living']);
        expect(PRIVACY_ORDER.map(m => privacyModeLabel(m, true))).toEqual(['Full', 'Initials', 'Surname', 'No names', 'No living']);
        const html = privacyBlockHtml({ ...base, mode: 'initials', short: true });
        expect(html).toContain('<span>No names</span>');
    });

    it('no living people in the output (B2): one sentence, nothing to choose', () => {
        const html = privacyBlockHtml({ ...base, mode: 'initials', living: 0 });
        expect(html).toContain('<p class="pv-none">There are no living people in this output.</p>');
        expect(html).not.toContain('type="radio"');
        expect(html).not.toContain('pv-desc');
    });

    it('where the mode came from: Settings with its link, this tree, or no label', () => {
        const s = privacyBlockHtml({ ...base, mode: 'initials', origin: 'settings' });
        expect(s).toContain('<span class="pv-origin">default from <button type="button" class="link-button" data-pv-settings>Settings</button></span>');
        const t = privacyBlockHtml({ ...base, mode: 'initials', origin: 'tree' });
        expect(t).toContain('<span class="pv-origin">last used for this tree</span>');
        expect(privacyBlockHtml({ ...base, mode: 'initials' })).not.toContain('pv-origin');
    });

    it('the heading takes the host\'s form; touch, the line for oneself and the host\'s own extra', () => {
        expect(privacyBlockHtml({ ...base, mode: 'full', heading: 'section' })).toMatch(/^<div class="pv" [^>]*>.*class="pv-t pv-t--sec"/);
        expect(privacyBlockHtml({ ...base, mode: 'full', heading: 'setting' })).toMatch(/^<div class="settings-row pv pv-set" .*class="pv-t pv-t--set"/);
        expect(privacyBlockHtml({ ...base, mode: 'full' })).toMatch(/^<div class="form-group pv" /);
        expect(privacyBlockHtml({ ...base, mode: 'full', touch: true })).toMatch(/^<div class="form-group pv pv--touch" /);
        const self = privacyBlockHtml({ ...base, mode: 'full', selfLine: true, extraHtml: '<p class="x">more</p>' });
        expect(self).toContain(`<p class="pv-self">${strings.privacy.selfOnly}</p><p class="x">more</p></div>`);
    });

    it('P2.5: the check "The output includes N living people: <mode>" under the modes of an output, not in Settings', () => {
        const html = privacyBlockHtml({ ...base, mode: 'initials', living: 12 });
        expect(html).toContain('<p class="pv-count" aria-live="polite" data-pv-living="12">The output includes <b>12 living people</b>: Initials + birth year</p>');
        expect(privacyBlockHtml({ ...base, mode: 'omit', living: 1 })).toContain('<b>1 living person</b> left out');
        expect(privacyBlockHtml({ ...base, mode: 'initials', heading: 'setting' })).not.toContain('pv-count');
        expect(privacyBlockHtml({ ...base, mode: 'initials', noCount: true })).not.toContain('pv-count');
        expect(privacyBlockHtml({ ...base, mode: 'initials', living: 0 })).not.toContain('pv-count');
        expect(privacyTvRows({ mode: 'omit', origin: null, living: 3 })).toContain('<b>3 living people</b> left out');
    });

    it('P2: "Leave out the living" is the fifth mode, last in the order', () => {
        expect(PRIVACY_ORDER).toEqual(['full', 'initials', 'minimal', 'anonymous', 'omit']);
        const html = privacyBlockHtml({ ...base, mode: 'omit' });
        expect(html).toContain('<input type="radio" name="export-pv" value="omit" checked><span>Leave out the living</span>');
        expect(html).toContain(privacyDescText('omit'));
    });

    it('names and sentences escaped', () => {
        const html = privacyBlockHtml({ ...base, name: 'a"b', mode: 'full' });
        expect(html).toContain('name="a&quot;b"');
    });

    it('the help mark leads to the chapter of the privacy of the living', () => {
        expect(HELP_TOPICS.privacy).toBe('S11');
    });

    it('the table\'s rows (§8): the same modes as tv-xopt radio buttons, the checked one the tab stop', () => {
        const html = privacyTvRows({ mode: 'minimal', origin: 'settings', living: 2 });
        const picks = [...html.matchAll(/data-pv-mode="([a-z]+)" aria-checked="(true|false)" tabindex="(-?\d)"/g)];
        expect(picks.map(m => m[1])).toEqual([...PRIVACY_ORDER]);
        expect(picks.filter(m => m[2] === 'true').map(m => m[1])).toEqual(['minimal']);
        expect(picks.find(m => m[1] === 'minimal')![3]).toBe('0');
        expect(html).toContain(`<p class="pv-desc">${privacyDescText('minimal')}</p>`);
        expect(privacyTvRows({ mode: 'minimal', origin: null, living: 0 })).toContain('pv-none');
    });
});

describe('the block in four languages', () => {
    afterAll(() => { setLanguage('en'); });
    const expected: Record<'cs' | 'de' | 'pl', [string, string[], string]> = {
        cs: ['Ochrana žijících osob', ['Plná data', 'Iniciály + rok narození', 'Jen příjmení', 'Skrýt jména', 'Vynechat žijící'], 'Zemřelí zůstávají celí, i s prameny; celé jméno žijícího v jejich textech se píše stejně jako jinde ve výstupu.'],
        de: ['Schutz lebender Personen', ['Alle Angaben', 'Initialen + Geburtsjahr', 'Nur Nachname', 'Namen ausblenden', 'Lebende weglassen'], 'Verstorbene bleiben vollständig, auch mit Quellen; der volle Name einer lebenden Person in ihren Texten steht wie sonst in der Ausgabe.'],
        pl: ['Ochrona osób żyjących', ['Pełne dane', 'Inicjały + rok urodzenia', 'Tylko nazwisko', 'Ukryj imiona i nazwiska', 'Pomiń żyjących'], 'Zmarli pozostają w całości, także ze źródłami; pełne imię i nazwisko osoby żyjącej w ich tekstach jest zapisane tak jak w reszcie pliku.'],
    };
    for (const [lang, [label, modes, stay]] of Object.entries(expected)) {
        it(lang, () => {
            setLanguage(lang as 'cs' | 'de' | 'pl');
            const html = privacyBlockHtml({ ...base, mode: 'initials', origin: 'settings' });
            expect(html).toContain(`>${label}</span>`);
            expect(PRIVACY_ORDER.map(m => privacyModeLabel(m))).toEqual(modes);
            expect(html).toContain(stay);
            for (const m of PRIVACY_ORDER) expect(strings.privacy.desc[m].length).toBeGreaterThan(20);
        });
    }
    const counts: Record<'cs' | 'de' | 'pl', [number, string][]> = {
        cs: [[1, 'Ve výstupu je <b>1 žijící osoba</b>: Jen příjmení'], [3, 'Ve výstupu jsou <b>3 žijící osoby</b>: Jen příjmení'], [12, 'Ve výstupu je <b>12 žijících osob</b>: Jen příjmení']],
        de: [[1, 'In der Ausgabe ist <b>1 lebende Person</b>: Nur Nachname'], [12, 'In der Ausgabe sind <b>12 lebende Personen</b>: Nur Nachname']],
        pl: [[1, 'W eksporcie jest <b>1 osoba żyjąca</b>: Tylko nazwisko'], [3, 'W eksporcie są <b>3 osoby żyjące</b>: Tylko nazwisko'], [12, 'W eksporcie jest <b>12 osób żyjących</b>: Tylko nazwisko']],
    };
    for (const [lang, rows] of Object.entries(counts)) {
        it(`${lang}: the count line in its grammar`, () => {
            setLanguage(lang as 'cs' | 'de' | 'pl');
            for (const [n, text] of rows) expect(privacyCountText(n, 'minimal')).toBe(text);
        });
    }
});

describe('bindPrivacyBlock: a change of the radio writes the sentence anew', () => {
    beforeAll(() => { setLanguage('en'); });

    type Listener = (e: { target: unknown; preventDefault(): void }) => void;
    function fakeBlock() {
        const listeners: Record<string, Listener[]> = {};
        const desc = { textContent: privacyDescText('initials') };
        const block = {
            matches: (sel: string) => sel === '.pv',
            querySelectorAll: () => [],
            querySelector: (sel: string) => (sel === '.pv-desc' ? desc : null),
            addEventListener: (type: string, fn: Listener) => { (listeners[type] ??= []).push(fn); },
        };
        const fire = (value: string, type = 'radio') => listeners.change?.forEach(fn => fn({ target: { type, value }, preventDefault() {} }));
        return { block, desc, fire };
    }

    it('the new mode\'s sentence and the callback; anything else no change', () => {
        const { block, desc, fire } = fakeBlock();
        const seen: PrivacyMode[] = [];
        bindPrivacyBlock(block as unknown as HTMLElement, m => seen.push(m));
        fire('anonymous');
        expect(desc.textContent).toBe(privacyDescText('anonymous'));
        expect(desc.textContent).toContain('without a name');
        fire('full');
        expect(desc.textContent).toBe(`${strings.privacy.desc.full} ${strings.privacy.deceasedStay}`);
        fire('omit');
        expect(desc.textContent).toBe(privacyDescText('omit'));
        fire('nonsense');
        fire('initials', 'checkbox');
        expect(seen).toEqual(['anonymous', 'full', 'omit']);
    });
});

describe('the setting "Protecting living people in outputs" (spec 151 K1.3)', () => {
    let store: Map<string, string>;
    const internals = SettingsManager as unknown as { load(): void; settings: AppSettings };
    const restart = (): void => {
        internals.settings = { theme: 'system', language: 'system', encryption: false, auditLog: false };
        internals.load();
    };
    beforeEach(() => {
        store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
        });
        restart();
    });
    afterEach(() => { restart(); vi.unstubAllGlobals(); });

    it('Initials by default; a choice is remembered after a restart; a broken value falls back to Initials', () => {
        expect(SettingsManager.getOutputPrivacy()).toBe('initials');
        SettingsManager.setOutputPrivacy('anonymous');
        expect(JSON.parse(store.get(SETTINGS_KEY) ?? '{}').outputPrivacy).toBe('anonymous');
        restart();
        expect(SettingsManager.getOutputPrivacy()).toBe('anonymous');
        SettingsManager.setOutputPrivacy('full');
        restart();
        expect(SettingsManager.getOutputPrivacy()).toBe('full');
        // The fifth mode (P2) is a valid choice now.
        store.set(SETTINGS_KEY, JSON.stringify({ outputPrivacy: 'omit' }));
        restart();
        expect(SettingsManager.getOutputPrivacy()).toBe('omit');
        store.set(SETTINGS_KEY, JSON.stringify({ outputPrivacy: 'drop' }));
        restart();
        expect(SettingsManager.getOutputPrivacy()).toBe('initials');
    });
});

describe('windowPrintFooterCss (spec 151 §5, §6: the print footer from a window)', () => {
    afterAll(() => { setLanguage('en'); });
    const parts = ['Orvald Tarnweck', 'Family pages'];

    it('"<title> · <kind> · protected: <mode> · page N" in the footer of every printed page, in four languages', () => {
        const expected: Record<string, string> = {
            en: 'Orvald Tarnweck · Family pages · protected: Initials + birth year · page ',
            cs: 'Orvald Tarnweck · Family pages · chráněno: Iniciály + rok narození · strana ',
            de: 'Orvald Tarnweck · Family pages · geschützt: Initialen + Geburtsjahr · Seite ',
            pl: 'Orvald Tarnweck · Family pages · chronione: Inicjały + rok urodzenia · strona ',
        };
        for (const [lang, text] of Object.entries(expected)) {
            setLanguage(lang as never);
            const css = windowPrintFooterCss(parts, 'initials', 2);
            expect(css, lang).toContain(`@bottom-center { content: "${text}" counter(page);`);
            expect(css.startsWith('@page {'), lang).toBe(true);
        }
    });

    it('the mode the window shows; empty parts left out; quotes and angle brackets escaped', () => {
        setLanguage('en');
        expect(windowPrintFooterCss(['A "B" </style>', '  '], 'anonymous', 1))
            .toContain('content: "A \\"B\\" \\3c /style\\3e  · protected: Hide names · page " counter(page);');
    });

    it('nothing at Full details or without living people on the page (the print stays as it was)', () => {
        setLanguage('en');
        expect(windowPrintFooterCss(parts, 'full', 3)).toBe('');
        expect(windowPrintFooterCss(parts, 'minimal', 0)).toBe('');
    });
});
