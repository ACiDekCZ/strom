/**
 * The kinds of a person's other forms of the name (spec 178 K11, §18).
 *
 * The forms themselves stay in `Person.nameVariants` (a list of strings, as
 * before: search, merge matching, the research and an older app read them
 * there). Their kind is a note beside them, `Person.nameFormKinds`, keyed by
 * the form (nameFormKey): a nickname, the Czech "jméno po chalupě" (the name
 * a family was known by after its farm) or a Latin form of a register. A form
 * with no note is "another spelling", which is what every form of a tree
 * written before data version 30 was: nothing is rewritten when such a tree
 * is read.
 *
 * A note whose form is no longer in the list says nothing and is dropped by
 * the next write (tidyNameFormKinds), so code that only filters or appends
 * `nameVariants` cannot give a form a wrong kind.
 */

import type { NameFormKind, Person } from './types.js';

/** The kinds a form can be given; "other spelling" is the absence of a kind. */
export const NAME_FORM_KINDS: readonly NameFormKind[] = ['nickname', 'houseName', 'latin'];
/** Every kind in the order the editor offers them, `other` last. */
export type NameFormChoice = NameFormKind | 'other';
export const NAME_FORM_CHOICES: readonly NameFormChoice[] = ['nickname', 'houseName', 'latin', 'other'];

export interface NameForm {
    value: string;
    kind: NameFormChoice;
}

export const isNameFormKind = (v: unknown): v is NameFormKind =>
    typeof v === 'string' && (NAME_FORM_KINDS as readonly string[]).includes(v);

/** The key a form's kind is kept under: spaces folded, NFC, lower case. */
export function nameFormKey(value: string): string {
    return value.replace(/\s+/g, ' ').trim().normalize('NFC').toLocaleLowerCase();
}

type FormsOf = Pick<Person, 'nameVariants' | 'nameFormKinds'>;

/** The kind of one of the person's forms (`other` without a note). */
export function nameFormKind(person: FormsOf, value: string): NameFormChoice {
    const kind = person.nameFormKinds?.[nameFormKey(value)];
    return isNameFormKind(kind) ? kind : 'other';
}

/** The person's other forms of the name with their kinds, in the list's order. */
export function nameFormsOf(person: FormsOf): NameForm[] {
    return (person.nameVariants ?? [])
        .map(v => v.trim())
        .filter(Boolean)
        .map(value => ({ value, kind: nameFormKind(person, value) }));
}

/**
 * The kinds of the forms the person has now, each note once; none = absent.
 * Notes of forms no longer in the list and unknown kinds go.
 */
export function tidyNameFormKinds(variants: readonly string[] | undefined,
    kinds: Readonly<Record<string, unknown>> | undefined): Record<string, NameFormKind> | undefined {
    if (!kinds || !variants?.length) return undefined;
    const out: Record<string, NameFormKind> = {};
    for (const v of variants) {
        const key = nameFormKey(v);
        const kind = kinds[key];
        if (key && isNameFormKind(kind)) out[key] = kind;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/** Write the person's forms (as the editor gives them): the list and the kinds, empty = none. */
export function setNameForms(person: FormsOf, forms: readonly NameForm[]): void {
    const values: string[] = [];
    const kinds: Record<string, NameFormKind> = {};
    const seen = new Set<string>();
    for (const f of forms) {
        const value = f.value.replace(/\s+/g, ' ').trim();
        const key = nameFormKey(value);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        values.push(value);
        if (isNameFormKind(f.kind)) kinds[key] = f.kind;
    }
    if (values.length > 0) person.nameVariants = values;
    else delete person.nameVariants;
    if (Object.keys(kinds).length > 0) person.nameFormKinds = kinds;
    else delete person.nameFormKinds;
}

/**
 * Bring another person's forms into `into` (a merge of two people, a merge of
 * trees, a relative's reply): each form once, with its kind; a form `into`
 * already has keeps its own kind unless it had none.
 */
export function addNameForms(into: FormsOf, from: FormsOf): void {
    const forms = nameFormsOf(into);
    const at = new Map(forms.map((f, i) => [nameFormKey(f.value), i] as const));
    for (const f of nameFormsOf(from)) {
        const i = at.get(nameFormKey(f.value));
        if (i === undefined) {
            at.set(nameFormKey(f.value), forms.length);
            forms.push(f);
        } else if (forms[i].kind === 'other' && f.kind !== 'other') {
            forms[i] = { ...forms[i], kind: f.kind };
        }
    }
    // The list as it was, spelled as it was: only appended to.
    const before = into.nameVariants ?? [];
    const values = [...before];
    const have = new Set(before.map(nameFormKey));
    for (const f of forms) if (!have.has(nameFormKey(f.value))) { values.push(f.value); have.add(nameFormKey(f.value)); }
    if (values.length > 0) into.nameVariants = values;
    const kinds: Record<string, NameFormKind> = {};
    for (const f of forms) if (isNameFormKind(f.kind)) kinds[nameFormKey(f.value)] = f.kind;
    const tidy = tidyNameFormKinds(into.nameVariants, kinds);
    if (tidy) into.nameFormKinds = tidy;
    else delete into.nameFormKinds;
}

/**
 * The nicknames a file's NICK lines give (spec 178 K11). GEDCOM 5.5.1 makes
 * NICK a list ("Kája, Karlík" is two nicknames, ověření 178 P3 N2). Strom
 * writes each nickname also as a NAME with its kind (`forms`, read before
 * this): a NICK that is the list of those, or one that is a form already
 * (one with a comma in it), says nothing new and is not split.
 */
export function nicknamesOfNick(nicks: readonly string[], forms: readonly NameForm[]): string[] {
    const tidy = (v: string) => v.replace(/\s+/g, ' ').trim();
    const have = new Set(forms.map(f => nameFormKey(f.value)));
    const listed = forms.filter(f => f.kind === 'nickname').map(f => tidy(f.value));
    const list = listed.length > 0 ? nameFormKey(listed.join(', ')) : null;
    const out: string[] = [];
    for (const nick of nicks) {
        const whole = tidy(nick);
        if (!whole) continue;
        const key = nameFormKey(whole);
        if (key === list) continue;
        if (have.has(key)) { out.push(whole); continue; }
        for (const part of whole.split(',').map(tidy)) if (part) out.push(part);
    }
    return out;
}
