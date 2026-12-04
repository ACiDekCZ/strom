/**
 * The gift's pages say how the package shows the living (spec 166 D4): the
 * recipient's household in full and the other living by the package's mode,
 * so the footer never says "full details of living people" while some of
 * them are only initials; with every living person in full it says so, in
 * the package's language. Invented data.
 */

import { describe, it, expect } from 'vitest';
import { buildGiftPackage } from '../gift-package.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, giftLivingShown, giftTreeCut, type GiftSettings } from '../gift-tree.js';
import type { PrivacyMode } from '../privacy.js';
import type { Language } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date(2026, 10, 20, 12, 0, 0);
const id = (s: string) => s as PersonId;
const uid = (s: string) => s as PartnershipId;

function p(pid: string, first: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: 'Quenby', gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

/**
 * Orvald Quenby (1900–1970) ⚭ Tamsin (1905–1980); their son Brannoxel (1930–2010) ⚭ Ysolwena (living, b. 1940);
 * their children Quendrix (living, b. 1965, the recipient) ⚭ Marisol (living, b. 1967) with Pippa (living, b. 1995),
 * and Ottavelle (living, b. 1968).
 */
function tree(): StromData {
    const persons = [
        p('or', 'Orvald', 'male', { birthDate: '1900', deathDate: '1970', partnerships: [uid('u1')], childIds: [id('ha')] }),
        p('ta', 'Tamsin', 'female', { birthDate: '1905', deathDate: '1980', partnerships: [uid('u1')], childIds: [id('ha')] }),
        p('ha', 'Brannoxel', 'male', { birthDate: '1930', deathDate: '2010', partnerships: [uid('u2')], parentIds: [id('or'), id('ta')], childIds: [id('we'), id('ot')] }),
        p('li', 'Ysolwena', 'female', { birthDate: '1940', partnerships: [uid('u2')], childIds: [id('we'), id('ot')] }),
        p('we', 'Quendrix', 'male', { birthDate: '1965', partnerships: [uid('u3')], parentIds: [id('ha'), id('li')], childIds: [id('pi')] }),
        p('ma', 'Marisol', 'female', { birthDate: '1967', partnerships: [uid('u3')], childIds: [id('pi')] }),
        p('pi', 'Pippa', 'female', { birthDate: '1995', parentIds: [id('we'), id('ma')] }),
        p('ot', 'Ottavelle', 'female', { birthDate: '1968', parentIds: [id('ha'), id('li')] }),
    ];
    const u = (i: string, a: string, b: string, kids: string[]): Partnership =>
        ({ id: uid(i), person1Id: id(a), person2Id: id(b), status: 'married', childIds: kids.map(id) }) as Partnership;
    return {
        version: 28,
        persons: Object.fromEntries(persons.map(x => [x.id, x])),
        partnerships: { u1: u('u1', 'or', 'ta', ['ha']), u2: u('u2', 'ha', 'li', ['we', 'ot']), u3: u('u3', 'we', 'ma', ['pi']) },
    } as unknown as StromData;
}

function settings(others: PrivacyMode, lang: Language = 'en'): GiftSettings {
    return {
        cut: { recipients: [id('we')], depth: 2, branches: {} },
        privacy: { ...defaultGiftPrivacy(), others },
        parts: { ...defaultGiftParts(), app: false, book: false, fan: false, gedcom: false },
        photos: false,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang, motif: 'xmas', salutation: 'Dear Quendrix', message: 'Happy holidays.', signature: 'Gran', date: '2026-12-20' },
    };
}

/** The footers of the package's pages, each once. */
async function footers(others: PrivacyMode, lang: Language = 'en'): Promise<string[]> {
    const r = await buildGiftPackage({ data: tree(), settings: settings(others, lang), treeName: 'Quenby', env: { now: NOW, cover: () => '<html></html>' } });
    const dec = new TextDecoder();
    const out = new Set<string>();
    for (const [path, bytes] of zipFiles(await blobBytes(r.blob))) {
        if (!path.endsWith('.html')) continue;
        const m = dec.decode(bytes).match(/<footer class="sp-foot">([\s\S]*?)<\/footer>/);
        if (m) out.add(m[1]);
    }
    return [...out];
}

describe('the gift\'s pages say how the package shows the living (spec 166 D4)', () => {
    it('the counts: the household in full, the mother and the sister by the others\' mode', () => {
        const s = settings('initials');
        expect(giftLivingShown(tree(), giftTreeCut(s.cut), s.privacy, 2026)).toEqual({ full: 3, others: 2, mode: 'initials' });
    });

    it('initials for the others: no "full details" of all, the real split instead', async () => {
        const feet = await footers('initials');
        expect(feet.length).toBeGreaterThan(0);
        for (const f of feet) {
            expect(f).not.toContain('Includes full details of living people.');
            expect(f).toContain('Full details of 3 living people; 2 other living people: initials and year of birth.');
        }
    });

    it('every mode of the others, every language: the split, never the sentence of full data', async () => {
        const de = await footers('initials', 'de');
        for (const f of de) {
            expect(f).not.toContain('Enthält vollständige Angaben zu lebenden Personen.');
            expect(f).toContain('Vollständige Angaben zu 3 lebenden Personen; 2 weitere lebende Personen: Initialen und Geburtsjahr.');
        }
        for (const f of await footers('omit')) expect(f).toContain('Full details of 3 living people; 2 other living people left out.');
        for (const f of await footers('initials', 'cs')) expect(f).toContain('Plné údaje 3 žijících osob; 2 další žijící osoby: iniciály a rok narození.');
        for (const f of await footers('initials', 'pl')) expect(f).toContain('Pełne dane 3 osób żyjących; 2 inne osoby żyjące: inicjały i rok urodzenia.');
    });

    it('every living person in full: the sentence of full data', async () => {
        for (const f of await footers('full')) expect(f).toContain('Includes full details of living people.');
    });
});
