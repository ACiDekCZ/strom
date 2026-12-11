/**
 * Other forms of the name in the person dialog (spec 178 §18, K11): under the
 * name, after "+ title" and "+ married surname", the quiet link "+ another form
 * of the name"; each form a row `[kind][form][×]` in the block "Other forms of
 * the name". The kinds: nickname, house name (the Czech "jméno po chalupě"),
 * Latin form, other spelling — every form of a tree before them is another
 * spelling. The data: Person.nameVariants with Person.nameFormKinds
 * (src/name-forms.ts).
 */

import { strings } from '../strings.js';
import type { Person } from '../types.js';
import { NAME_FORM_CHOICES, nameFormsOf, type NameForm, type NameFormChoice } from '../name-forms.js';
import { noAutofill } from './no-autofill.js';

const byId = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;

const kindLabel = (kind: NameFormChoice): string => strings.personModal.nameForms[kind];

let readOnlyNow = false;

function block(): { wrap: HTMLElement; rows: HTMLElement; more: HTMLButtonElement } | null {
    const wrap = byId<HTMLElement>('name-forms');
    const rows = byId<HTMLElement>('name-forms-rows');
    const more = byId<HTMLButtonElement>('name-forms-more');
    return wrap && rows && more ? { wrap, rows, more } : null;
}

/** The block shows while it has a row; the link while the form can be edited. */
function refresh(): void {
    const b = block();
    if (!b) return;
    b.wrap.hidden = b.rows.children.length === 0;
    b.more.hidden = readOnlyNow;
}

function makeRow(form: NameForm): HTMLElement {
    const row = document.createElement('div');
    row.className = 'name-form-row';
    const select = document.createElement('select');
    select.className = 'name-form-kind';
    select.setAttribute('aria-label', strings.personModal.nameForms.title);
    for (const kind of NAME_FORM_CHOICES) {
        const opt = document.createElement('option');
        opt.value = kind;
        opt.textContent = kindLabel(kind);
        select.append(opt);
    }
    select.value = form.kind;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'name-form-value';
    input.value = form.value;
    noAutofill(input);
    input.setAttribute('autocapitalize', 'words');
    input.setAttribute('enterkeyhint', 'next');
    input.setAttribute('aria-label', kindLabel(form.kind));
    // The field is named by its kind: a changed kind renames it.
    select.addEventListener('change', () => {
        input.setAttribute('aria-label', kindLabel(select.value as NameFormChoice));
        row.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'name-form-remove';
    remove.textContent = '×';
    remove.setAttribute('aria-label', strings.personModal.nameForms.remove);
    remove.title = strings.personModal.nameForms.remove;
    remove.addEventListener('click', () => {
        const rows = row.parentElement;
        const next = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
        row.remove();
        rows?.dispatchEvent(new Event('input', { bubbles: true }));
        refresh();
        // Focus stays in the block, or goes back to the link.
        (next?.querySelector<HTMLInputElement>('.name-form-value') ?? block()?.more)?.focus();
    });
    row.append(select, input, remove);
    applyReadOnly(row);
    return row;
}

function applyReadOnly(row: HTMLElement): void {
    const select = row.querySelector<HTMLSelectElement>('.name-form-kind');
    const input = row.querySelector<HTMLInputElement>('.name-form-value');
    const remove = row.querySelector<HTMLButtonElement>('.name-form-remove');
    if (select) select.disabled = readOnlyNow;
    if (input) input.readOnly = readOnlyNow;
    if (remove) remove.hidden = readOnlyNow;
}

export const NameFormsUI = {
    /** Show the person's forms (none for a new person). */
    fill(person: Pick<Person, 'nameVariants' | 'nameFormKinds'> | null): void {
        const b = block();
        if (!b) return;
        b.rows.replaceChildren(...(person ? nameFormsOf(person) : []).map(makeRow));
        refresh();
    },

    /** A locked person: the forms are shown, not edited. */
    setReadOnly(readOnly: boolean): void {
        readOnlyNow = readOnly;
        const b = block();
        if (!b) return;
        b.rows.querySelectorAll<HTMLElement>('.name-form-row').forEach(applyReadOnly);
        refresh();
    },

    /** The forms as typed, empty rows left out. */
    read(): NameForm[] {
        const b = block();
        if (!b) return [];
        return [...b.rows.querySelectorAll<HTMLElement>('.name-form-row')].map(row => ({
            value: row.querySelector<HTMLInputElement>('.name-form-value')?.value.replace(/\s+/g, ' ').trim() ?? '',
            kind: (row.querySelector<HTMLSelectElement>('.name-form-kind')?.value ?? 'other') as NameFormChoice,
        })).filter(f => f.value !== '');
    },

    /** The forms' values (for the married surname's suggestion, which looks among them). */
    values(): string[] {
        return this.read().map(f => f.value);
    },

    /** What the block holds, to tell an edit (the unsaved-changes check). */
    snapshot(): string {
        return JSON.stringify(this.read());
    },

    /** Wire the link once: a new row (a nickname first), its field focused. */
    setup(): void {
        const b = block();
        if (!b || b.more.dataset.wired) return;
        b.more.dataset.wired = '1';
        b.more.addEventListener('click', () => {
            const row = makeRow({ value: '', kind: 'nickname' });
            b.rows.append(row);
            refresh();
            row.querySelector<HTMLInputElement>('.name-form-value')?.focus();
        });
    },
};
