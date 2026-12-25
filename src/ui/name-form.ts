/**
 * A name asked for in the place of an open menu (spec 191 §1: "New list…" of
 * "Add to list…"): a heading, one field, Cancel and Create. The menu of a
 * computer (table-view/table-headmenu.ts) and a phone's sheet
 * (bottom-sheet.ts) both show this element.
 */

import { strings } from '../strings.js';

export interface NameForm {
    title: string;
    label: string;
    /** The name offered at the start, selected whole. */
    value?: string;
    create: string;
    /** Why this name cannot be used (said under the field, Create off); null = it can. */
    check(name: string): string | null;
    submit(name: string): void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The form's element. Enter creates, Escape cancels, Tab stays inside. */
export function nameFormElement(form: NameForm, on: { cancel(): void; done(): void }): { el: HTMLElement; focus(): void } {
    const el = document.createElement('form');
    el.className = 'tvm-new';
    el.noValidate = true;
    el.innerHTML = `<div class="tvm-new-title">${esc(form.title)}</div>`
        + `<label class="tvm-new-l" for="tvm-new-name">${esc(form.label)}</label>`
        + `<input type="text" class="tvm-new-input" id="tvm-new-name" maxlength="120" autocomplete="off" spellcheck="false" value="${esc(form.value ?? '')}" aria-describedby="tvm-new-err">`
        + '<p class="tvm-new-err" id="tvm-new-err" aria-live="polite" hidden></p>'
        + `<div class="tvm-new-acts"><button type="button" class="secondary">${esc(strings.buttons.cancel)}</button>`
        + `<button type="submit" class="primary">${esc(form.create)}</button></div>`;
    const input = el.querySelector<HTMLInputElement>('input')!;
    const err = el.querySelector<HTMLElement>('.tvm-new-err')!;
    const [cancel, create] = el.querySelectorAll<HTMLButtonElement>('button');
    const check = (): void => {
        const name = input.value.trim();
        const why = name ? form.check(name) : null;
        err.hidden = !why;
        err.textContent = why ?? '';
        input.setAttribute('aria-invalid', String(!!why));
        create!.disabled = !name || !!why;
    };
    check();
    input.addEventListener('input', check);
    cancel!.addEventListener('click', () => on.cancel());
    el.addEventListener('submit', (e) => {
        e.preventDefault();
        if (create!.disabled) return;
        const name = input.value.trim();
        on.done();
        form.submit(name);
    });
    el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            on.cancel();
        } else if (e.key === 'Tab') {
            const stops = [input, cancel!, create!].filter(x => !(x as HTMLButtonElement).disabled);
            const at = stops.indexOf(document.activeElement as HTMLInputElement);
            e.preventDefault();
            stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
        }
    });
    return { el, focus: () => { input.focus({ preventScroll: true }); input.select(); } };
}
