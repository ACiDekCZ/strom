/**
 * Texts never address the user (SPEC "Pravidla textů"): no vykání or
 * tykání in Czech (no "váš", "jste", no imperative to "you"), no "you/your"
 * in English, no "Sie/Ihr" or "du" in German, no "ty/twój/Pan/Pani" or
 * second-person verbs in Polish — in every group of texts.
 * Texts for an AI agent or a terminal are the exceptions, named below.
 */

import { describe, it, expect } from 'vitest';
import { getStringsForLang, Language } from '../strings.js';

const ADDRESS: Record<'en' | 'cs' | 'de' | 'pl', RegExp> = {
    en: /\b(you|your|yours|yourself)\b/i,
    de: /\b(Sie|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres|Ihnen|du|dein|deine|deinen|deinem|deiner|dir|dich)\b/,
    // Pronouns; verbs of the second person: the plural imperative ("vyberte", "spusťte", "zkuste"),
    // the present ("máte"), the singular ("pošleš", "vyžádej"). "jej" and "dítěte" only look like them.
    cs: new RegExp('(?<![\\p{L}])(vy|vás|vám|vámi|vaše|váš|vaši|vaší|vašeho|vašem|vašich|vaším|vašim|vašemu|jste|byste|tvůj|tvé|tvoje|tvoji|tvou|tvá|tvém|tvým|tvých|tvému|tobě|tebe|tebou|tvého|ti|tě)(?![\\p{L}])'
        + '|(?<![\\p{L}])(?!(?:jej|dítěte)(?![\\p{L}]))[\\p{L}]+(rte|ťte|žte|zte|dte|nte|cte|uste|ijte|lte|pte|šte|hte|vte|mte|bte|íte|ete|áte|ějte|ejte|ujte|ěte|ďte|řte|ňte'
        + '|uješ|(?<!sp|li)íš|eš|áš|ej)(?![\\p{L}])', 'iu'),
    // Pronouns (the polite Pan/Pani/Państwo only capitalised); verbs of the second person: the present
    // ("masz", "możesz", "widzisz") and the past ("dodałeś", "zrobiłaś"). Command labels (buttons) use the
    // imperative as Polish UIs do (the glossary), so the imperative alone is not counted.
    pl: new RegExp('(?<![\\p{L}])(ty|ciebie|cię|tobie|tobą|twój|twoja|twoje|twojego|twojej|twoim|twoją|twoich|twoimi|twym|twych'
        + '|wy|was|wam|wami|wasz|wasza|wasze|waszego|waszej|waszym|waszą|waszych|waszymi)(?![\\p{L}])'
        + '|(?<![\\p{L}])(Pan|Pani|Pana|Panu|Panią|Państwo|Państwa|Państwu)(?![\\p{L}])'
        + '|(?<![\\p{L}])(masz|możesz|chcesz|musisz|widzisz|wiesz|jesteś|będziesz|znajdziesz|dodasz|zobaczysz|wybierzesz|otworzysz|zapiszesz|klikniesz|potrzebujesz|[\\p{L}]+łeś|[\\p{L}]+łaś)(?![\\p{L}])', 'u'),
};

/** Per language: texts quoting another program, and words that only look like an address (group.key). */
const EXCEPTIONS: Record<'en' | 'cs' | 'de' | 'pl', Set<string>> = {
    // The sample message the sender writes to a relative; the gift's cover letter (a letter to the recipient, spec 093 §6).
    en: new Set(['share.messagePlaceholder', 'giftTree.template.none', 'giftTree.template.xmas']),
    // The sample message the sender writes to a relative; the gift's cover letter.
    cs: new Set(['share.messagePlaceholder', 'giftTree.template.none', 'giftTree.template.xmas',
        // The key "Delete" in the keys of marking frames (spec 188 §2).
        'materials.regions.modeKeysSel']),
    // A sentence-initial "Sie" meaning "it/they" (the changes, the source, the backup, the originals, the research).
    de: new Set(['sync.notWrittenListed', 'sync.notWrittenToast', 'research.reviewIntro', 'treeSettings.guideDesc', 'sources.deleteConfirm',
        'snapshots.restoreConfirm', 'mediaQueue.browserOnly', 'mediaQueue.bridgeDownSince', 'mediaQueue.staleSub',
        // "Sie" the parents folded aside for shown children.
        'focus.parentsFoldedBody',
        // "Sie" the window management permission.
        'win.screenDenied',
        // "Sie" the tasks going back to the agent (spec 089).
        'live.waitingRetry.confirm',
        // The sample message the sender writes to a relative; the gift's cover letter.
        'share.messagePlaceholder', 'giftTree.template.none', 'giftTree.template.xmas']),
    // The sample message the sender writes to a relative; the gift's cover letter.
    pl: new Set(['share.messagePlaceholder', 'giftTree.template.none', 'giftTree.template.xmas']),
};

/** Every text of an object as "path → text"; a function's text is its source (the template it returns). */
function texts(value: unknown, path: string, out: [string, string][]): void {
    if (typeof value === 'string') out.push([path, value]);
    else if (typeof value === 'function') out.push([path, String(value)]);
    else if (Array.isArray(value)) value.forEach((v, i) => texts(v, `${path}.${i}`, out));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) texts(v, `${path}.${k}`, out);
}

describe('texts never address the user', () => {
    for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
        it(lang, () => {
            const pack = getStringsForLang(lang as Language) as unknown as Record<string, unknown>;
            const found: string[] = [];
            for (const g of Object.keys(pack)) {
                const all: [string, string][] = [];
                texts(pack[g], g, all);
                for (const [path, text] of all) {
                    const key = path.replace(/\.\d+$/, '');
                    if (EXCEPTIONS[lang].has(key)) continue;
                    const m = ADDRESS[lang].exec(text);
                    if (m) found.push(`${path}: …${text.slice(Math.max(0, m.index - 30), m.index + 30)}…`);
                }
            }
            expect(found).toEqual([]);
        });
    }
});

/**
 * German names the people a file goes to or comes from without the generic
 * masculine ("der Empfänger", "er öffnet sie"): "Verwandte", "beim Öffnen".
 * A document role of the read results ("addressee" of a letter) is a term.
 */
describe('German texts about the people a file goes to are gender-neutral', () => {
    const MASCULINE = /\b(Empfänger|Empfängers|Absender|Absenders|einen Verwandten|einem Verwandten|Ein Verwandter)\b|\ber (öffnet|ergänzt|weiß|schickt)\b/;
    const TERMS = new Set(['read.roles.addressee']);
    it('de', () => {
        const pack = getStringsForLang('de' as Language) as unknown as Record<string, unknown>;
        const found: string[] = [];
        for (const g of Object.keys(pack)) {
            const all: [string, string][] = [];
            texts(pack[g], g, all);
            for (const [path, text] of all) {
                if (TERMS.has(path)) continue;
                const m = MASCULINE.exec(text);
                if (m) found.push(`${path}: …${text.slice(Math.max(0, m.index - 30), m.index + 30)}…`);
            }
        }
        expect(found).toEqual([]);
    });
});

/**
 * Czech names the people a file goes to or comes from without the generic
 * masculine ("příbuznému", "příjemce", "odesílatele"): "rodině", "při otevření",
 * "Někdo z rodiny". A document role of the read results is a term; a godparent
 * who "bývá příbuzný" is a person in a record, not the reader.
 */
describe('Czech texts about the people a file goes to are gender-neutral', () => {
    const MASCULINE = /(?<![\p{L}])(příbuznému|Příbuzný|[Pp]říjemce|příjemci|[Oo]desílatel|odesílatele|odesílateli)(?![\p{L}])/u;
    it('cs', () => {
        const pack = getStringsForLang('cs' as Language) as unknown as Record<string, unknown>;
        const found: string[] = [];
        for (const g of Object.keys(pack)) {
            const all: [string, string][] = [];
            texts(pack[g], g, all);
            for (const [path, text] of all) {
                if (path.startsWith('read.roles.')) continue;
                const m = MASCULINE.exec(text);
                if (m) found.push(`${path}: …${text.slice(Math.max(0, m.index - 30), m.index + 30)}…`);
            }
        }
        expect(found).toEqual([]);
    });
});

/**
 * The unknown-sender fallback ("Někdo z rodiny", "A relative", "Ein
 * Familienmitglied") is a whole phrase that cannot be declined or lowercased:
 * every sentence with the sender's name starts with it or quotes it after a
 * colon or in parentheses (a real name is not declined there either).
 */
describe('Sentences with the sender name read well with the unknown sender', () => {
    for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
        it(lang, () => {
            const s = getStringsForLang(lang as Language);
            const who = s.share.unknownSender;
            const sentences = [
                s.share.welcomeTitle(who), s.share.collabBar(who), s.share.replyTitle(who),
                s.shareDiff.previewTitle(who), s.auditLog.appliedChanges(who), s.undo.applyChanges(who),
            ];
            const bad = sentences.filter(t => !(t.startsWith(who) || t.includes(`: ${who}`) || t.includes(`(${who})`)));
            expect(bad).toEqual([]);
        });
    }
});

/**
 * Frames on a photo (spec 188) never say a face was recognised or identified: a frame is marked by a person or
 * proposed by the agent; every text of `materials.regions`, the research's setting and the viewer's key hint.
 */
describe('frames on a photo never claim recognition', () => {
    const NOT = /rozpozn|identifik|recogni|identif|erkannt/i;
    for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
        it(lang, () => {
            const pack = getStringsForLang(lang as Language);
            const all: [string, string][] = [];
            texts(pack.materials.regions, 'materials.regions', all);
            texts([pack.history.regionsAutoTitle, pack.history.regionsAutoDesc, pack.imageViewer.hintNames], 'more', all);
            const r = pack.materials.regions;
            all.push(['count', r.count(13, 2, 1)], ['unknownN', r.unknownN(2)], ['findDone', r.findDone(14, 1)],
                ['propsRow', r.propsRow(3, 1)], ['others', r.othersOnPhoto(14)], ['queued', r.findQueued(2)]);
            expect(all.length).toBeGreaterThan(80);
            expect(all.filter(([, t]) => NOT.test(t)).map(([p]) => p)).toEqual([]);
        });
    }

    it('counts read in every language', () => {
        const en = getStringsForLang('en').materials.regions;
        const cs = getStringsForLang('cs').materials.regions;
        const de = getStringsForLang('de').materials.regions;
        const pl = getStringsForLang('pl').materials.regions;
        expect(en.count(13, 2, 1)).toBe('13 people · 2 unknown · 1 house');
        expect(cs.count(13, 2, 1)).toBe('13 osob · 2 neurčené · 1 dům');
        expect(de.count(13, 2, 1)).toBe('13 Personen · 2 unbestimmt · 1 Haus');
        expect(pl.count(13, 2, 1)).toBe('13 osób · 2 nieokreślone · 1 dom');
        expect(en.count(1, 0, 0)).toBe('1 person');
        expect(cs.findDone(14, 1)).toBe('Agent navrhl 14 osob a 1 dům');
        expect(en.findDone(1, 0)).toBe('The agent proposed 1 person');
        expect(de.findDone(0, 2)).toBe('Der Agent hat 2 Häuser vorgeschlagen');
        expect(pl.findDone(2, 0)).toBe('Agent zaproponował 2 osoby');
        expect(en.propsRow(3, 0)).toBe('Agent’s proposals: 3');
        expect(cs.propsRow(3, 1)).toBe('Návrhy agenta: 3 (1 nejistý)');
        expect(cs.othersOnPhoto(1)).toBe('a 1 další na fotce');
        expect(cs.othersOnPhoto(14)).toBe('a dalších 14 na fotce');
        expect(pl.othersOnPhoto(14)).toBe('i 14 innych osób na zdjęciu');
        expect(cs.findQueued(2)).toBe('Hledání čeká ve frontě agenta, před ním 2 úkoly.');
        expect(en.findRefused('No agent.')).toBe('The research refused the search: No agent.');
    });
});
