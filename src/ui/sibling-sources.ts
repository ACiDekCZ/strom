/**
 * "Same book for the siblings…" (spec 178 §7): the row under the birth's
 * source in the person editor and its dialog. Each sibling ticked gets a birth
 * source of their own (another page of the person's book: archive, call
 * number, the book's link with its image counted on) and a citation at their
 * birth, the images following the person's one by one; all in one undo step.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { PersonId, Source } from '../types.js';
import { shownName, shownNameParts } from '../person-name.js';
import { yearOf } from '../dates.js';
import { citationMainOf } from '../citation-quality.js';
import { bookReference } from '../source-page.js';
import { imagePlus, siblingNamesList, siblingSourceOffer, siblingSourceRows, siblingSourceSeed } from '../sibling-sources.js';
import { uiModule } from './module.js';

const MODAL = 'sibling-sources-modal';

const esc = (text: string): string => text.replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** The dialog's person and book while it is open. */
let open: { personId: PersonId; sourceId: string } | null = null;

/** The person's birth source the siblings take their book from: the main one, else the first. */
function birthBook(personId: PersonId): Source | null {
    const person = DataManager.getPerson(personId);
    const ids = person?.birthSourceIds ?? [];
    const id = citationMainOf(person, 'birthSourceIds') ?? ids[0];
    return (id && DataManager.getData().sources?.[id]) || null;
}

function editable(): boolean {
    return !DataManager.isReadOnly() && !DataManager.isTreeLocked();
}

function rowsOf(personId: PersonId) {
    return siblingSourceRows(DataManager.getData(), personId, id => DataManager.isPersonLocked(id));
}

/** The birth's year as the dialog shows it ("*1857"), '' without one. */
function birthYear(personId: PersonId): string {
    const year = yearOf(DataManager.getPerson(personId)?.birthDate);
    return year !== null ? `*${year}` : '';
}

export const siblingSourcesMethods = uiModule({
    /**
     * The row under the birth's source chips: the offer when the person's birth
     * is cited and a sibling's is not; hidden otherwise. Its note after Add
     * (`done`) stands in its place until the chips are drawn again.
     */
    renderSiblingSourcesOffer(done?: string): void {
        const row = document.getElementById('birth-source-siblings');
        if (!row) return;
        const personId = this.currentId;
        const book = personId ? birthBook(personId) : null;
        if (done) {
            row.innerHTML = `<span class="sibling-sources-done" role="status">${esc(done)}</span>`;
            row.hidden = false;
            return;
        }
        const counts = personId && book && editable() && !DataManager.isPersonLocked(personId)
            ? siblingSourceOffer(rowsOf(personId)) : null;
        if (!personId || !book || !counts || counts.without === 0) {
            row.hidden = true;
            row.innerHTML = '';
            return;
        }
        const s = strings.siblingSources;
        row.innerHTML = `<button type="button" class="detail-more sibling-sources-open">${esc(s.offer)}</button> `
            + `<span class="sibling-sources-count">${esc(s.offerCount(counts.without, counts.total))}</span>`;
        row.hidden = false;
        row.querySelector('button')?.addEventListener('click', () => this.openSiblingSourcesDialog(personId, book.id));
    },

    /** The dialog: the book, the siblings by birth (those without a birth source ticked), folio and image each. */
    openSiblingSourcesDialog(personId: PersonId, sourceId: string): void {
        const modal = document.getElementById(MODAL);
        const book = DataManager.getData().sources?.[sourceId];
        if (!modal || !book || !editable()) return;
        open = { personId, sourceId };
        const s = strings.siblingSources;
        const bookLine = document.getElementById('sibling-sources-book');
        // The book: its call number (or the reference without its page) and archive, as the design names it.
        const callNumber = (book.callNumber ?? '').trim() || bookReference(book.reference ?? '').trim().replace(/[,;]?\s*\S+\.?$/u, '')
            || book.title;
        if (bookLine) bookLine.textContent = [callNumber, (book.repository ?? '').trim()].filter(Boolean).join(' · ');
        const folio = (book.folio ?? '').trim();
        const placeholder = folio ? s.afterFolio(folio) : '';
        const list = document.getElementById('sibling-sources-list');
        if (!list) return;
        list.innerHTML = rowsOf(personId).map(r => {
            const p = DataManager.getPerson(r.id);
            const name = p ? shownName(p) : '?';
            const head = `<span class="sibling-sources-name" title="${esc(name)}">${esc(name)}</span>`
                + `<span class="sibling-sources-year">${esc(birthYear(r.id))}</span>`;
            if (r.hasBirthSource) {
                return `<div class="sibling-sources-row is-cited">`
                    + `<label class="sibling-sources-pick"><input type="checkbox" disabled>${head}</label>`
                    + `<span class="sibling-sources-has">${esc(s.has)}</span></div>`;
            }
            return `<div class="sibling-sources-row" data-person="${esc(r.id)}">`
                + `<label class="sibling-sources-pick"><input type="checkbox" class="sibling-sources-check" checked>${head}</label>`
                + `<div class="sibling-sources-fields">`
                + `<div class="sibling-sources-cell"><input type="text" class="sibling-sources-folio" autocomplete="off" enterkeyhint="next"`
                + ` aria-label="${esc(s.folioLabel(name))}" placeholder="${esc(placeholder)}"></div>`
                + `<div class="sibling-sources-cell"><input type="text" class="sibling-sources-image" autocomplete="off" enterkeyhint="next"`
                + ` aria-label="${esc(s.imageLabel(name))}">`
                + `<div class="pm-date-hint sibling-sources-image-note" hidden></div></div>`
                + `</div></div>`;
        }).join('');
        list.querySelectorAll<HTMLInputElement>('.sibling-sources-check').forEach(cb => {
            cb.addEventListener('change', () => this.renumberSiblingSources());
        });
        list.querySelectorAll<HTMLInputElement>('.sibling-sources-image').forEach(input => {
            input.addEventListener('input', () => {
                input.dataset.manual = '1';
                const note = input.parentElement?.querySelector<HTMLElement>('.sibling-sources-image-note');
                if (note) note.hidden = true;
            });
        });
        this.renumberSiblingSources();
        this.pushDialog(MODAL);
        modal.classList.add('active');
        list.querySelector<HTMLInputElement>('.sibling-sources-folio:not(:disabled)')?.focus();
    },

    /**
     * The images of the ticked siblings one after another (the book's + 1, + 2…) where not typed by
     * hand; an unticked sibling's fields off. The Add button counts the ticked ones.
     */
    renumberSiblingSources(): void {
        const book = open ? DataManager.getData().sources?.[open.sourceId] : null;
        const list = document.getElementById('sibling-sources-list');
        if (!book || !list) return;
        let k = 0;
        list.querySelectorAll<HTMLElement>('.sibling-sources-row[data-person]').forEach(row => {
            const on = !!row.querySelector<HTMLInputElement>('.sibling-sources-check')?.checked;
            const folio = row.querySelector<HTMLInputElement>('.sibling-sources-folio');
            const image = row.querySelector<HTMLInputElement>('.sibling-sources-image');
            const note = row.querySelector<HTMLElement>('.sibling-sources-image-note');
            if (folio) folio.disabled = !on;
            if (image) image.disabled = !on;
            if (!on || !image) return;
            k++;
            if (image.dataset.manual === '1') return;
            const value = imagePlus(book.image, k);
            image.value = value ?? '';
            if (note) {
                note.textContent = value ? strings.siblingSources.imagePlus(k) : '';
                note.hidden = !value;
            }
        });
        const add = document.getElementById('sibling-sources-add') as HTMLButtonElement | null;
        if (add) {
            add.textContent = strings.siblingSources.add(k);
            add.disabled = k === 0;
        }
    },

    closeSiblingSources(): void {
        document.getElementById(MODAL)?.classList.remove('active');
        if (this.dialogStack[this.dialogStack.length - 1] === MODAL) this.dialogStack.pop();
        open = null;
    },

    /**
     * "Add sources (k)": a source "Birth – {name}, {year}" for each sibling ticked (another page of the
     * book, the folio and image as typed, "add the page" in the note without a folio) cited at the
     * sibling's birth; one undo step. The editor's row then says for whom.
     */
    addSiblingSources(): void {
        const state = open;
        const book = state ? DataManager.getData().sources?.[state.sourceId] : null;
        const list = document.getElementById('sibling-sources-list');
        if (!state || !book || !list || !editable()) return;
        const picked: { id: PersonId; folio: string; image: string }[] = [];
        list.querySelectorAll<HTMLElement>('.sibling-sources-row[data-person]').forEach(row => {
            if (!row.querySelector<HTMLInputElement>('.sibling-sources-check')?.checked) return;
            picked.push({
                id: row.dataset.person as PersonId,
                folio: row.querySelector<HTMLInputElement>('.sibling-sources-folio')?.value ?? '',
                image: row.querySelector<HTMLInputElement>('.sibling-sources-image')?.value ?? '',
            });
        });
        if (picked.length === 0) return;
        const s = strings.siblingSources;
        const done: PersonId[] = [];
        DataManager.runBatch(s.undo(picked.length), () => {
            for (const p of picked) {
                const person = DataManager.getPerson(p.id);
                if (!person) continue;
                const year = yearOf(person.birthDate);
                const title = `${strings.events.types.birth} – ${shownName(person)}${year !== null ? `, ${year}` : ''}`;
                const seed = siblingSourceSeed(book, { title, folio: p.folio, image: p.image, todoPage: s.todoPage });
                const created = DataManager.addSource(seed as Omit<Source, 'id'>);
                if (created && DataManager.citePerson(p.id, created.id, 'birth')) done.push(p.id);
            }
        // A toast of its own: made in the person editor, its Undo stands over the editor (spec 095 §2).
        }, { text: s.undo(picked.length) });
        this.closeSiblingSources();
        this.refreshCitationChips();
        if (done.length === 0) return;
        const names = siblingNamesList(done.map(id => {
            const person = DataManager.getPerson(id);
            if (!person) return { given: '?', surname: '' };
            const parts = shownNameParts(person);
            return { given: parts.given, surname: parts.surname };
        }));
        if (this.currentId === state.personId) this.renderSiblingSourcesOffer(s.done(done.length, names));
    },
});
