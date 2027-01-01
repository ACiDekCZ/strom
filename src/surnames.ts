/**
 * Surnames that mean the same family (K3 v2).
 *
 * Before about 1900 spelling was not fixed: one register writes Fíšek, the next
 * Fyšek, a German-kept one Fischek. That is a fact about the NAME, so it is
 * written down once for the whole tree (StromData.surnameVariants) — the same
 * reasoning as a place's coordinates belonging to the place rather than to
 * whoever was born there.
 *
 * A group is an EQUIVALENCE, not "the right spelling plus its variants". Your
 * great-grandfather is written Fyšek and you are Fíšek; neither is a variant of
 * the other, and a search for either has to find both. Per-person spellings
 * (Person.nameVariants) stay for what really belongs to one person: an alias, or
 * the farm a family was known by.
 */

import { Person, StromData } from './types.js';
import { getCurrentLanguage } from './strings.js';

/**
 * The feminine-surname rules below are Czech. On Bulgarian or Russian data they
 * would be wrong — there "-ova" belongs to "-ov" (Ivanova ↔ Ivanov), not to the
 * bare name — so the rules only apply when the tree is plausibly Czech: the UI
 * runs in Czech, or the surnames themselves carry Czech letters; and never on
 * a Polish tree, whatever the UI language (czechRulesApply). Groups the
 * user entered (surnameVariants) are facts, not rules, and always apply.
 * Same gating idea as isCzechRelevant in archives.ts.
 * No "ó": Polish writes it too (Wróblewska, Mróz), and a Polish tree is no Czech one.
 */
const CZECH_LETTERS = /[áéíýčďěňřšťůžúľĺŕäô]/i;

/**
 * A Polish adjectival surname: -ski/-cki/-dzki for men, -ska/-cka/-dzka for
 * women (Jaworski ↔ Jaworska). The men's form is Polish wherever it stands
 * (no Czech surname ends so), so the Czech rules never make it Jaworskiová.
 * The women's form is Polish outside a Czech tree, and on a Czech one where
 * the tree has its men's form (Jaworska beside Jaworski); otherwise there an
 * ASCII export of a Czech name (Liska of Liška) ends the same way and keeps
 * the Czech rules. With i/a only: the Czech -ský/-ská carry their accent and stay Czech.
 */
const POLISH_ADJECTIVAL = /^(.*\p{L}.*(?:sk|ck|dzk))([ia])$/iu;

/** The Polish pair of a surname, or null where it is no Polish adjectival one. */
function polishPair(surname: string): { masculine: string; feminine: string; isFeminine: boolean } | null {
    const name = surname.trim();
    const m = POLISH_ADJECTIVAL.exec(name);
    if (!m || m[1].length < 4) return null;
    const upper = m[2] === m[2].toUpperCase();
    return {
        masculine: m[1] + (upper ? 'I' : 'i'),
        feminine: m[1] + (upper ? 'A' : 'a'),
        isFeminine: m[2].toLowerCase() === 'a',
    };
}

/** A Polish adjectival surname (Jaworski, Nowicka): its own pair, never the Czech rules. */
export function isPolishAdjectival(surname: string): boolean {
    return polishPair(surname) !== null;
}

/**
 * Do the masculine/feminine rules apply to this surname in this tree? A
 * Polish adjectival one always; any other where the Czech rules apply to the
 * tree (czechRulesApply).
 */
export function genderRulesApply(surname: string, data: StromData): boolean {
    return isPolishAdjectival(surname) || czechRulesApply(data);
}

/**
 * A double-barrelled surname split at its hyphens, the separators kept
 * (["Dvořáček", "-", "Hohenstein"]); null where it is one name (no hyphen, or
 * a part without a letter).
 */
function surnameParts(surname: string): string[] | null {
    const parts = surname.trim().split(/(\s*-\s*)/);
    if (parts.length < 3) return null;
    for (let i = 0; i < parts.length; i += 2) if (!/\p{L}/u.test(parts[i])) return null;
    return parts;
}

/** The forms the rules give a surname in this tree: the masculine ones it could come from, and its feminine form. */
function ruleForms(surname: string, data: StromData): { masculine: string[]; feminine: string | null } {
    // A double-barrelled surname takes its form part by part (Dvořáček-Hohenstein →
    // Dvořáčková-Hohensteinová); a part the rules do not know stays as it is.
    const parts = surnameParts(surname);
    if (parts) {
        let feminine = '';
        let feminineChanged = false;
        let masculine = [''];
        let masculineChanged = false;
        parts.forEach((part, i) => {
            if (i % 2 === 1) {
                feminine += part;
                masculine = masculine.map(m => m + part);
                return;
            }
            const rule = singleRuleForms(part, data);
            if (rule.feminine) feminineChanged = true;
            feminine += rule.feminine ?? part;
            if (rule.masculine.length > 0) masculineChanged = true;
            const options = rule.masculine.length > 0 ? rule.masculine : [part];
            masculine = masculine.flatMap(m => options.map(o => m + o));
        });
        return { masculine: masculineChanged ? masculine : [], feminine: feminineChanged ? feminine : null };
    }
    return singleRuleForms(surname, data);
}

/** ruleForms for one name (no double-barrelled split). */
function singleRuleForms(surname: string, data: StromData): { masculine: string[]; feminine: string | null } {
    const pl = polishPair(surname);
    if (pl && !pl.isFeminine) return { masculine: [], feminine: pl.feminine };
    // A woman's -ska/-cka whose men's -ski/-cki the tree has is Polish on any tree (Jaworska of Jaworski, never Jaworsková).
    if (pl && treeSignals(data).surnames.has(surnameKey(pl.masculine))) return { masculine: [pl.masculine], feminine: null };
    if (czechRulesApply(data)) return { masculine: masculineCandidates(surname), feminine: feminineForm(surname) };
    if (pl) return { masculine: [pl.masculine], feminine: null };
    return { masculine: [], feminine: null };
}

/** The feminine form of a surname as the rules of this tree give it (Jaworski → Jaworska, Novák → Nováková), else null. */
export function feminineFormIn(surname: string, data: StromData): string | null {
    return ruleForms(surname, data).feminine;
}

/** The masculine form of a feminine surname as the rules of this tree give it (Jaworska → Jaworski, Brodská → Brodský), else null. */
export function masculineFormIn(surname: string, data: StromData): string | null {
    return ruleForms(surname, data).masculine[0] ?? null;
}

/**
 * The masculine form of a feminine surname for a man of the family (the son
 * of a Svobodová, spec 178 §1): of the forms the rules allow, the one the
 * tree already has (Svoboda rather than Svobod), else the first one
 * (Ostrovidová → Ostrovid); null where the rules give none.
 */
export function masculineFormInTree(surname: string, data: StromData): string | null {
    const forms = ruleForms(surname, data).masculine;
    if (forms.length === 0) return null;
    const known = treeSignals(data).surnames;
    const whole = forms.find(f => known.has(surnameKey(f)));
    if (whole) return whole;
    // A double-barrelled one the tree does not have whole: each part as the tree has it (Svobodová-Fíšková → Svoboda-Fíšek).
    const parts = surnameParts(surname);
    if (!parts) return forms[0];
    return parts.map((part, i) => {
        if (i % 2 === 1) return part;
        const own = singleRuleForms(part, data).masculine;
        if (own.length === 0) return part;
        return own.find(f => known.has(surnameKey(f))) ?? own[0];
    }).join('');
}

/** Polish letters; "ó" counts only in a name without a Czech letter (Czech writes it in loanwords). */
const POLISH_LETTERS = /[ąćęłńóśźż]/i;

interface TreeSignals {
    personCount: number;
    /** Surnames carrying a Czech letter (people and the tree's groups). */
    czechLetters: number;
    /** ASCII Czech feminine surnames (Novakova): an old export of a Czech tree, Czech in the Czech UI. */
    czechOva: number;
    /** Surnames that are Polish: a Polish letter, or a men's -ski/-cki/-dzki. */
    polish: number;
    /** Keys of the people's surnames (surnameKey). */
    surnames: Set<string>;
}

const signalsCache = new WeakMap<StromData, TreeSignals>();

/** What the tree's surnames say about its language, worked out once per tree size. */
function treeSignals(data: StromData): TreeSignals {
    // Inside one pass over the tree the tree does not change: no recount.
    const pass = passOf(data);
    if (pass) return pass.signals;
    const personCount = Object.keys(data.persons).length;
    const cached = signalsCache.get(data);
    if (cached && cached.personCount === personCount) return cached;
    const out: TreeSignals = { personCount, czechLetters: 0, czechOva: 0, polish: 0, surnames: new Set() };
    const count = (name: string): void => {
        if (CZECH_LETTERS.test(name)) out.czechLetters++;
        else if (POLISH_LETTERS.test(name) || polishPair(name)?.isFeminine === false) out.polish++;
        else if (/ova$/i.test(name.trim())) out.czechOva++;
    };
    for (const p of Object.values(data.persons)) {
        // Composed: an imported file may keep its letters decomposed (NFD), Č then not a Czech letter.
        const name = (p.lastName ?? '').normalize('NFC');
        if (!name.trim()) continue;
        count(name);
        out.surnames.add(surnameKey(name));
    }
    for (const g of data.surnameVariants ?? []) {
        if (g.some(n => CZECH_LETTERS.test(n.normalize('NFC')))) out.czechLetters++;
    }
    signalsCache.set(data, out);
    return out;
}

/**
 * Do the Czech rules apply to this tree? Not on a Polish tree — more Polish
 * surnames than Czech ones — in any UI language, the Czech one included
 * (Jaworska never Jaworsková, Nowak never Nowaková). Otherwise in the Czech UI
 * always, and in another one where the surnames carry Czech letters.
 */
export function czechRulesApply(data: StromData): boolean {
    // Inside one pass over the tree (a search): asked once for it, not per person.
    const pass = passOf(data);
    if (pass) return pass.relevant;
    const s = treeSignals(data);
    if (s.polish > s.czechLetters + s.czechOva) return false;
    return getCurrentLanguage() === 'cs' || s.czechLetters > 0;
}

/** A pass over one tree (withSurnameRules); passes nest, one per tree (a merge reads two). */
interface RulesPass {
    data: StromData;
    relevant: boolean;
    signals: TreeSignals;
    /** The keys of a surname's forms by the rules (sameSurname), worked out once per surname. */
    forms: Map<string, string[]>;
    outer: RulesPass | null;
}

let rulesPass: RulesPass | null = null;

/** The pass running over this tree, if any. */
function passOf(data: StromData): RulesPass | null {
    for (let pass = rulesPass; pass; pass = pass.outer) {
        if (pass.data === data) return pass;
    }
    return null;
}

/**
 * Run `fn` as one pass over the tree: czechRulesApply and the tree's surname
 * signals are worked out once for it (the tree must not change inside).
 * Counting the people on every call made a search grow with the square of
 * the tree (90 ms a keystroke at 2 500 people outside the Czech UI), and a
 * merge of two trees of 2 400 people took minutes. Passes over two trees nest.
 */
export function withSurnameRules<T>(data: StromData, fn: () => T): T {
    return surnameRulesInParts(data)(fn);
}

/**
 * One pass done in several tasks of the page (src/steps.ts): each part runs in
 * the returned function, and the rules are worked out at the first one only.
 * For one state of the tree: after a change of it a new pass is needed.
 */
export function surnameRulesInParts(data: StromData): <T>(fn: () => T) => T {
    let known: Omit<RulesPass, 'outer'> | null = null;
    return fn => {
        known ??= { data, relevant: czechRulesApply(data), signals: treeSignals(data), forms: new Map() };
        const prev = rulesPass;
        rulesPass = { ...known, outer: prev };
        try {
            return fn();
        } finally {
            rulesPass = prev;
        }
    };
}

/**
 * The masculine form of a Czech feminine surname, or null if it does not look
 * like one.
 *
 * Not a guess — Czech has rules. A woman in the family is Fíšková where the men
 * are Fíšek, and today searching "Fíšek" finds fourteen men and none of the ten
 * women, because the "e" drops when the name is made feminine. It only ever
 * worked by accident, where the feminine form happens to contain the masculine
 * one as a substring (Novák → Nováková).
 *
 * Deliberately conservative: only endings that are unmistakably Czech feminine
 * forms, so a tree in another language never sees any of this.
 */
export function masculineForm(surname: string): string | null {
    const name = surname.trim();
    // Endings are tested on a lowercase copy: registers and GEDCOM exports
    // often write NOVOTNÁ, and the rule is about the ending, not the casing.
    const t = name.toLowerCase();

    // Adjectival: Brodská → Brodský, Zelená → Zelený, Roštejnská → Roštejnský.
    if (/ská$/.test(t) || /cká$/.test(t)) return name.slice(0, -1) + 'ý';

    // -ová with a real stem: Fíšková → Fíšk…. A one- or two-letter remainder is
    // not a stem — Nová is the adjective Nový, and "N"/"Na" would pull in real
    // foreign surnames — so such names fall through to the adjectival rule.
    // ASCII "-ova" is accepted too: old exports strip diacritics, and no Czech
    // masculine surname ends in -ova.
    if (/ov[áa]$/.test(t)) {
        const stem = name.slice(0, -3);
        // The vowel that drops when the name is made feminine: Fíšek → Fíšková,
        // Adamec → Adamcová, Pavel → Pavlová. Putting it back is a guess about
        // WHICH vowel, so all candidates are offered by sameSurname below.
        if (stem.length >= 3) return stem;
    }

    // Any other -á is adjectival: Tichá → Tichý, Mokrá → Mokrý, Nová → Nový.
    // Plain -a (Svoboda, Kalina) is a noun and stays untouched — which is also
    // why the ASCII forms Ticha/Novotna cannot be helped: they are not
    // distinguishable from nouns once the diacritic is gone.
    if (/á$/.test(t)) return name.slice(0, -1) + 'ý';

    return null;
}

/** Every masculine spelling a feminine surname could have come from. */
function masculineCandidates(surname: string): string[] {
    const base = masculineForm(surname);
    if (!base) return [];
    if (/ý$/i.test(base)) return [base];   // adjectival: one answer
    // Which spelling the -ová was built from cannot be known, so offer each one
    // the rules allow and let the caller compare: Novák(ová) → "Novák";
    // Svobod(ová) → "Svoboda"; Fíšk(ová) → "Fíšek"; Adamc(ová) → "Adamec".
    const out = [base, base + 'a'];
    const last = base.slice(-1);
    const beforeLast = base.slice(-2, -1);
    if (/[^aeiouyáéíóúýůě]/i.test(last) && /[^aeiouyáéíóúýůě]/i.test(beforeLast)) {
        out.push(base.slice(0, -1) + 'e' + last);   // Fíšk → Fíšek, Adamc → Adamec
    }
    return out;
}

/** A surname that is only unreadable places of a transcription ("[?]", "[?] [nečitelné]"): an unknown surname, no form of one (1102). */
export function isGapOnlyName(text: string): boolean {
    const t = text.trim();
    return !!t && !/\p{L}/u.test(t.replace(/\[[^\]]*\]/gu, ''));
}

/**
 * The feminine form of a Czech masculine surname — the same rules read the other
 * way, so that searching either form reaches the whole family. Without it,
 * "Fíšek" found all 24 and "Fíšková" only the 10 women, which is the kind of
 * inconsistency nobody can explain to themselves.
 */
export function feminineForm(surname: string): string | null {
    const name = surname.trim();
    const t = name.toLowerCase();   // endings, not casing (NOVÁK → NOVÁKová)
    if (!name || /ov[áa]$/.test(t)) return null;   // already feminine (incl. ASCII)
    // Polish men's form: Jaworski → Jaworska (never Jaworskiová).
    const pl = polishPair(name);
    if (pl && !pl.isFeminine) return pl.feminine;
    // No ending to decline: an unreadable place of a transcription ("[?]", "Nov[?]") or no letter at the end.
    if (!/\p{L}$/u.test(name)) return null;

    // Indeclinable: Macků, Kočí, Nových are the same for everyone.
    if (/[ůí]$/.test(t) || /ých$/.test(t)) return null;

    // Adjectival: Brodský → Brodská, Zelený → Zelená.
    if (/ý$/.test(t)) return name.slice(0, -1) + 'á';
    if (/á$/.test(t)) return null;   // already feminine

    // Too short to carry an ending at all: Na, Ho, Wu are whole names, and
    // Na + ová would equate them with real Czech ones (N-ová ↔ Nová).
    if (name.length < 3) return null;

    // The vowel that drops: Fíšek → Fíšková, Adamec → Adamcová, Pavel → Pavlová.
    const dropped = /^(.*[^aeiouyáéíóúýůě])[eě]([kcl])$/i.exec(name);
    if (dropped) return `${dropped[1]}${dropped[2]}ová`;

    // Ending in -a loses it: Svoboda → Svobodová, Kopřiva → Kopřivová, Mika → Miková.
    if (/a$/.test(t)) return name.slice(0, -1) + 'ová';

    return name + 'ová';
}

/** Compare surnames the way search does: no case, no diacritics. */
export function surnameKey(raw: string): string {
    return raw
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .trim();
}

/**
 * Every written form of this surname, itself included. An unknown surname comes
 * back as just itself, so callers never need to special-case it.
 */
export function surnameForms(surname: string, data: StromData): string[] {
    const key = surnameKey(surname);
    if (!key) return [];

    // Both genders: a woman's surname carries the men's form and vice versa, so
    // searching either reaches the whole family. Rule-generated forms only where
    // the rules apply (genderRulesApply); the user's own groups always count.
    const rule = ruleForms(surname, data);
    const seeds = [surname, ...rule.masculine, ...(rule.feminine ? [rule.feminine] : [])];
    const out: string[] = [];
    const add = (n: string): void => {
        if (n && !out.some(o => surnameKey(o) === surnameKey(n))) out.push(n);
    };
    seeds.forEach(add);

    // Plus every spelling the tree groups with any of those forms.
    for (const group of data.surnameVariants ?? []) {
        const keys = group.map(surnameKey);
        if (seeds.some(f => keys.includes(surnameKey(f)))) group.forEach(add);
    }
    return out;
}

/** The keys of a surname and of its forms by the rules (once per surname within a pass). */
function formKeysOf(surname: string, data: StromData): string[] {
    const pass = passOf(data);
    const known = pass?.forms.get(surname);
    if (known) return known;
    const rule = ruleForms(surname, data);
    const forms = [surname, ...rule.masculine, rule.feminine ?? ''].map(surnameKey).filter(Boolean);
    pass?.forms.set(surname, forms);
    return forms;
}

/**
 * Do these two surnames mean the same family? True for the same name, for a
 * masculine/feminine pair (a rule), and for spellings the tree has grouped
 * (a fact the user gave us).
 */
export function sameSurname(a: string, b: string, data: StromData): boolean {
    const ka = surnameKey(a);
    const kb = surnameKey(b);
    if (!ka || !kb) return false;
    if (ka === kb) return true;

    // Fíšek and Fíšková are one family; nobody should have to say so — but only
    // where the rules apply at all (see genderRulesApply above).
    const formsA = formKeysOf(a, data);
    const formsB = formKeysOf(b, data);
    if (formsA.includes(kb) || formsB.includes(ka)) return true;

    // …and the two could be a grouped spelling of each other's masculine form.
    return (data.surnameVariants ?? []).some(g => {
        const keys = g.map(surnameKey);
        return formsA.some(x => keys.includes(x)) && formsB.some(y => keys.includes(y));
    });
}

/**
 * Add a group, merging it into any group it overlaps. Adding {Fíšek, Fyšek} when
 * {Fyšek, Fischek} exists has to end with one group of three — otherwise Fíšek
 * and Fischek would stay strangers despite both being Fyšek.
 */
export function addSurnameGroup(data: StromData, names: string[]): string[][] {
    const cleaned = [...new Set(names.map(n => n.trim()).filter(Boolean))];
    if (cleaned.length < 2) return data.surnameVariants ?? [];

    const keys = new Set(cleaned.map(surnameKey));
    const groups = data.surnameVariants ?? [];
    const untouched: string[][] = [];
    const merged: string[] = [...cleaned];
    // A group's own forms are kept as written: two that differ only in diacritics
    // (Lhoták = Lhotak, linked on purpose) stay both when the group grows.
    const exact = (s: string): string => s.normalize('NFC').trim().toLowerCase();

    for (const group of groups) {
        if (group.some(n => keys.has(surnameKey(n)))) {
            for (const name of group) {
                if (!merged.some(m => exact(m) === exact(name))) merged.push(name);
            }
        } else {
            untouched.push(group);
        }
    }
    return [...untouched, merged.sort((a, b) => a.localeCompare(b))];
}

/** Drop the group this surname belongs to. */
export function removeSurnameGroup(data: StromData, surname: string): string[][] {
    const key = surnameKey(surname);
    return (data.surnameVariants ?? []).filter(g => !g.some(n => surnameKey(n) === key));
}

/**
 * Take one form out of its spelling group (spec 1031 §2.4). A group left with
 * one form is gone (as removeSurnameGroup). `rejection` is what goes into
 * `surnameRejections`, so the research does not suggest the pair again:
 * [the removed form, the group's main form] — `main` when given and still in
 * the group, else the group's first remaining form. Null when the form is in
 * no group (nothing to do).
 */
export function removeSurnameForm(
    data: StromData,
    form: string,
    main?: string
): { variants: string[][]; rejection: string[] } | null {
    const key = surnameKey(form);
    const exact = (s: string): string => s.normalize('NFC').trim().toLowerCase();
    const groups = data.surnameVariants ?? [];
    const group = groups.find(g => g.some(n => exact(n) === exact(form)))
        ?? groups.find(g => g.some(n => surnameKey(n) === key));
    if (!group) return null;
    const removed = group.find(n => exact(n) === exact(form)) ?? group.find(n => surnameKey(n) === key)!;
    const kept = group.filter(n => n !== removed);
    const head = main && kept.some(n => exact(n) === exact(main)) ? kept.find(n => exact(n) === exact(main))! : kept[0];
    const variants = groups.flatMap(g => g !== group ? [g] : kept.length >= 2 ? [kept] : []);
    return { variants, rejection: head ? [removed, head] : [removed] };
}

/** Surnames actually used in the tree, most common first — for suggesting groups. */
export function surnamesInTree(data: StromData): { surname: string; count: number }[] {
    const counts = new Map<string, { surname: string; count: number }>();
    for (const person of Object.values(data.persons)) {
        const name = person.lastName?.trim();
        if (!name || person.isPlaceholder) continue;
        const key = surnameKey(name);
        const seen = counts.get(key);
        if (seen) seen.count++;
        else counts.set(key, { surname: name, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.surname.localeCompare(b.surname));
}

/**
 * The people who carry this surname (or another form of it, see sameSurname)
 * as their married surname — shown beside a surname's count, never added to
 * it: counts stay with the birth surname (lastName).
 */
export function marriedSurnameHolders(surname: string, data: StromData): Person[] {
    return marriedSurnameLookup(data)(surname);
}

/**
 * marriedSurnameHolders for a list of surnames: the people are gone through
 * once, and a surname is compared only with the married ones that share a
 * form or a group with it. For one pass over an unchanged tree.
 */
export function marriedSurnameLookup(data: StromData): (surname: string) => Person[] {
    const holders = new Map<string, Person[]>();
    const byForm = new Map<string, Set<string>>();
    for (const p of Object.values(data.persons)) {
        const married = p.isPlaceholder ? '' : p.marriedSurname?.trim();
        if (!married) continue;
        const known = holders.get(married);
        if (known) { known.push(p); continue; }
        holders.set(married, [p]);
        for (const form of [surnameKey(married), ...formKeysOf(married, data)]) {
            const names = byForm.get(form);
            if (names) names.add(married); else byForm.set(form, new Set([married]));
        }
    }
    const groups = (data.surnameVariants ?? []).map(g => g.map(surnameKey));
    return surname => {
        const forms = new Set([surnameKey(surname), ...formKeysOf(surname, data)]);
        for (const keys of groups) if (keys.some(k => forms.has(k))) for (const k of keys) forms.add(k);
        const names = new Set<string>();
        for (const form of forms) for (const name of byForm.get(form) ?? []) names.add(name);
        return [...names].filter(name => sameSurname(surname, name, data)).flatMap(name => holders.get(name)!)
            .sort((a, b) => (a.firstName ?? '').localeCompare(b.firstName ?? '') || a.id.localeCompare(b.id));
    };
}
