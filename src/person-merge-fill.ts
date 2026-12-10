/**
 * Merging two persons by hand (Merge persons dialog): a detail only the
 * removed person has fills the kept person's gap. Nothing one side alone has
 * is lost — the dialog asks only where both sides have a value (1210 N1).
 */

import type { Person } from './types.js';
import { addEmails } from './person-contact.js';
import { factValueSignature } from './import-origin.js';

/** Plain text facts: the removed person's value fills an empty one. */
const TEXT_GAPS = [
    'birthDate', 'birthPlace', 'birthAddress', 'birthAge',
    'deathDate', 'deathPlace', 'deathCause', 'deathAge', 'deathAddress',
    'titleBefore', 'titleAfter', 'question',
] as const;

/** The status of a fact travels with the fact's value. */
const STATUS_OF = [
    ['birthStatus', ['birthDate', 'birthPlace']],
    ['deathStatus', ['deathDate', 'deathPlace']],
] as const;

const isEmpty = (v: string | undefined): boolean => !v || !v.trim();

/**
 * Fill the kept person's empty details from the removed one. Call after the
 * dialog's choices are applied and before the removed person is deleted.
 * `keepBefore` is the kept person as it was before the merge.
 */
export function fillMergeGaps(keep: Person, remove: Person, keepBefore: Person): void {
    // The name: an empty one (or a placeholder's "?") is a gap.
    if ((isEmpty(keep.firstName) || keep.firstName.trim() === '?') && !isEmpty(remove.firstName) && remove.firstName.trim() !== '?') {
        keep.firstName = remove.firstName;
    }
    if (isEmpty(keep.lastName) && !isEmpty(remove.lastName)) keep.lastName = remove.lastName;
    // An unknown sex is a missing value.
    if (keep.gender === 'unknown' && (remove.gender === 'male' || remove.gender === 'female')) keep.gender = remove.gender;

    for (const key of TEXT_GAPS) {
        if (isEmpty(keep[key]) && !isEmpty(remove[key])) keep[key] = remove[key];
    }
    for (const [status, facts] of STATUS_OF) {
        if (keep[status] || !remove[status]) continue;
        // Only when the fact's value now is the removed person's.
        if (facts.some(f => keep[f] && keep[f] === remove[f] && keepBefore[f] !== keep[f])) keep[status] = remove[status];
    }
    // How the file wrote a date taken over (keyed by the date).
    if (remove.gedcomDates) {
        const forms = { ...remove.gedcomDates, ...(keep.gedcomDates ?? {}) };
        if (Object.keys(forms).length > 0) keep.gedcomDates = forms;
    }
    if (keep.isDeceased === undefined && remove.isDeceased !== undefined) keep.isDeceased = remove.isDeceased;
    // The research number with its type.
    if (isEmpty(keep.refn) && !isEmpty(remove.refn)) {
        keep.refn = remove.refn;
        if (remove.refnType) keep.refnType = remove.refnType;
        else delete keep.refnType;
    }
    // The contact: both persons' addresses, each once.
    if (remove.emails?.length) addEmails(keep, remove.emails);
    // Other forms of the name: both persons', each once.
    for (const form of remove.nameVariants ?? []) {
        const v = form.trim();
        if (!v || (keep.nameVariants ?? []).some(x => x.trim().toLowerCase() === v.toLowerCase())) continue;
        keep.nameVariants = [...(keep.nameVariants ?? []), form];
    }
    // The story: the kept one's, else the removed one's (two texts are not joined).
    if (!keep.story?.text?.trim() && remove.story?.text?.trim()) keep.story = structuredClone(remove.story);
    // The portrait: the kept one's, else the removed one's with its name, date and crop.
    if (!keep.photo && remove.photo) {
        keep.photo = remove.photo;
        for (const key of ['photoOriginalName', 'photoDate'] as const) {
            if (remove[key]) keep[key] = remove[key];
            else delete keep[key];
        }
        if (remove.photoSource) keep.photoSource = structuredClone(remove.photoSource);
        else delete keep.photoSource;
    }
    // Links to a second family read from a file (spec 066 K3.1): both persons'.
    if (remove.alsoChildOf?.length) {
        const have = new Set((keep.alsoChildOf ?? []).map(a => JSON.stringify(a)));
        const add = remove.alsoChildOf.filter(a => !have.has(JSON.stringify(a)));
        if (add.length) keep.alsoChildOf = [...(keep.alsoChildOf ?? []), ...structuredClone(add)];
    }
    // Another program's own tags: both persons', each once.
    if (remove.gedcomExtra?.length) {
        const have = new Set((keep.gedcomExtra ?? []).map(e => JSON.stringify(e)));
        const add = remove.gedcomExtra.filter(e => !have.has(JSON.stringify(e)));
        if (add.length) keep.gedcomExtra = [...(keep.gedcomExtra ?? []), ...structuredClone(add)];
    }
    // A hand confirmation of a fact the kept person now has with the removed one's value.
    for (const [fact, conf] of Object.entries(remove.confirmed ?? {})) {
        if (keep.confirmed?.[fact]) continue;
        const now = factValueSignature(keep, fact);
        if (now && now === factValueSignature(remove, fact)) (keep.confirmed ??= {})[fact] = structuredClone(conf);
    }
}
