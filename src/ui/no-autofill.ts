/**
 * The fields of a person (names, dates, places, addresses) are no contact of
 * the user's own: the browser must not offer the address book or its saved
 * addresses in them ("Manage addresses…" under the given name of a new child).
 *
 * Chrome ignores autocomplete="off" on a field its heuristics take for a name
 * or an address (by id, label or placeholder) and offers its address profiles
 * there anyway. An autocomplete token it does not know (HTML_TYPE_UNRECOGNIZED)
 * keeps its address suggestions off the field; the app's own lists (the
 * <datalist> of places, religions) are no autofill and stay. Password managers that fill
 * names have their own marks to leave a field alone (1Password, LastPass,
 * Dashlane). One place for all of it: every field of the person dialogs gets
 * these attributes from here.
 */

/** Not a token of the HTML autocomplete list: Chrome then offers no saved address in the field. */
export const NO_AUTOFILL_TOKEN = 'strom-person';

const MARKS: ReadonlyArray<readonly [string, string]> = [
    ['autocomplete', NO_AUTOFILL_TOKEN],
    ['data-1p-ignore', ''],
    ['data-lpignore', 'true'],
    ['data-form-type', 'other'],
];

/** The same attributes for an HTML template (the field built as a string). */
export const NO_AUTOFILL_ATTRS = MARKS.map(([k, v]) => (v ? `${k}="${v}"` : k)).join(' ');

/** Text-like fields: what a browser or a password manager would fill. */
const TEXT_FIELDS = 'input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], textarea';

/** Marks one field. */
export function noAutofill(el: HTMLInputElement | HTMLTextAreaElement): void {
    for (const [k, v] of MARKS) {
        if (el.getAttribute(k) !== v) el.setAttribute(k, v);
    }
}

/** Marks every text field under `root` (a dialog on opening: its static and rendered fields). */
export function noAutofillIn(root: ParentNode | null | undefined): void {
    root?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TEXT_FIELDS).forEach(noAutofill);
}
