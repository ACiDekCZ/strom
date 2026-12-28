/**
 * Whether a lineage's name given by hand (spec 207) tells a surname or
 * a given name that in an output only protected people carry: as it is, in
 * the plural of a family, in a case or as whose it is ("Plšek": "Plškovi ze
 * mlýna", "Rod Plšků"; "Kvidon": "Kvidonův rod"). It rather hides more: such a name only gives way to the automatic one.
 */

import { familyForms } from './living-pairs.js';
import { namesOf } from './living-names.js';
import { nameTokens } from './name-words.js';
import type { Person } from './types.js';

/** A script without spaces between words: a surname is looked for anywhere in the name. */
const NO_SPACES = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]/u;
/** The endings after a consonant softened in the plural (Bobrník → Bobrníci, Rybak → Rybacy) or before "-in" (Zdenka → Zdenčin). */
const SOFT_ENDINGS = ['i', 'y', 'e', 'ich', 'ych', 'ech', 'im', 'in', 'ina', 'ino', 'iny', 'ine', 'inu', 'inou', 'inych'];
/** Whose it is, in the languages that say it by an ending: Vítův, Vítova, Vítowy, Evin, Evina, Veits. */
const WHOSE_ENDINGS = ['uv', 'ova', 'ovo', 'ovy', 'ove', 'ovu', 'ovou', 'ovych', 'ovym', 'owa', 'owo', 'owy', 'owe', 'owych', 'in', 'ina', 'ino', 'iny', 'ine', 'inu', 'inou', 'inych', 's'];
/** A word starting with so long a stem of the surname is taken for a form of it. */
const STEM_MIN = 4;

/** The surnames a person goes by: of birth, of marriage, their recorded spellings. */
export function surnamesOf(p: Person): string[] {
    return namesOf(p).surnames.map(words => words.join(' ')).concat((p.lastName ?? '').trim(), (p.marriedSurname ?? '').trim()).filter(Boolean);
}

/** The given names a person goes by, with their nicknames. */
export function givenNamesOf(p: Person): string[] {
    const { given, nicknames } = namesOf(p);
    return [...given, ...nicknames].map(words => words.join(' ')).concat((p.firstName ?? '').trim()).filter(Boolean);
}

/** The words of a surname as they are compared: not its particle ("von", "de"), unless it is all in small letters. */
function surnameWords(surname: string): string[] {
    const tokens = nameTokens(surname);
    const capital = tokens.filter(t => t.cap);
    return (capital.length ? capital : tokens).map(t => t.key).filter(k => k.length > 1);
}

/** The stems of a surname's word (folded): its ending off, and a fleeting "e" (Kvíčalek: Kvíčalk-). */
function stemsOf(word: string): string[] {
    const stem = word.length >= 6 && word.endsWith('ova') ? word.slice(0, -3) : /[aeiouy]$/.test(word) ? word.slice(0, -1) : word;
    return /[^aeiouy]e[lkcrn]$/.test(word) ? [stem, word.slice(0, -2) + word.slice(-1)] : [stem];
}

/** The forms of a surname's word (folded): those of a family, whose it is, and the plural with its consonant softened. */
function formsOf(word: string): Set<string> {
    const forms = familyForms(word);
    for (const stem of stemsOf(word)) {
        if (stem.length >= 2) for (const e of WHOSE_ENDINGS) forms.add(stem + e);
        const soft = /ch$/.test(stem) ? `${stem.slice(0, -2)}s` : /k$/.test(stem) ? `${stem.slice(0, -1)}c` : /[gh]$/.test(stem) ? `${stem.slice(0, -1)}z` : null;
        if (soft && soft.length >= 3) for (const e of SOFT_ENDINGS) forms.add(soft + e);
    }
    return forms;
}

/**
 * Whether `name` tells one of the `secret` names; generous: a word only
 * beginning as one tells it too. A word that is as well a form of an `open`
 * name (someone the output names carries it) tells none.
 */
export function lineNameTells(name: string, secret: readonly string[], open: readonly string[]): boolean {
    if (!secret.length) return false;
    if (secret.some(s => NO_SPACES.test(s) && name.includes(s) && !open.includes(s))) return true;
    const words = nameTokens(name).map(t => t.key);
    const told = new Set<string>();
    for (const h of new Set(secret.flatMap(surnameWords))) {
        const forms = formsOf(h), stems = stemsOf(h).filter(s => s.length >= STEM_MIN);
        for (const w of words) if (forms.has(w) || stems.some(s => w.startsWith(s))) told.add(w);
    }
    if (!told.size) return false;
    const shown = [...new Set(open.flatMap(surnameWords))].map(formsOf);
    return [...told].some(w => !shown.some(forms => forms.has(w)));
}
