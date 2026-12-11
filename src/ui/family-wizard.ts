/**
 * Family wizard: one form to add a whole family around an anchor person —
 * parents, a partner, siblings and children — saved as a single undo step via
 * DataManager.addFamily. Each name row offers a duplicate hint ("use existing")
 * so the wizard never creates duplicates.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { isPurePlaceholder } from '../single-parent.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { PersonId, Gender, FamilyWizardMember, FamilyWizardSpec } from '../types.js';
import { isGender, oppositeGender } from '../model-values.js';
import { findSimilarPersons } from '../merge/matching.js';
import { normalizeDateInput } from '../dates.js';
import { checkDateField, focusFirstInvalidDate } from './date-field-check.js';
import { uiModule } from './module.js';
import { shownNameOrEmpty } from '../person-name.js';
import { feminineFormIn, masculineFormIn } from '../surnames.js';
import { guardEdit } from './browse-mode-ui.js';
import { guessGender } from '../given-name-gender.js';
import { noAutofillIn, NO_AUTOFILL_ATTRS } from './no-autofill.js';

type RowKind = 'father' | 'mother' | 'partner' | 'sibling' | 'child';

/** The wait after the last keystroke of a given name before the sex is guessed (as in Add …, spec 178 §2). */
const GUESS_DEBOUNCE_MS = 300;
/** A row's guess still waiting for the end of typing. */
const guessTimers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();

function clearGuessTimers(): void {
    for (const t of guessTimers.values()) clearTimeout(t);
    guessTimers.clear();
}

/** The row's sex (its hidden select holds the value; scripts and tests read it). */
function rowGender(row: HTMLElement): Gender {
    const v = (row.querySelector('.wiz-gender') as HTMLSelectElement | null)?.value;
    return isGender(v) ? v : 'unknown';
}

/** Set the row's sex: the hidden select and its segment. */
function setRowGender(row: HTMLElement, gender: Gender): void {
    const sel = row.querySelector('.wiz-gender') as HTMLSelectElement | null;
    if (sel) sel.value = gender;
    syncRowSegment(row);
}

/** The segment shows the hidden select's value. */
function syncRowSegment(row: HTMLElement): void {
    const value = rowGender(row);
    row.querySelectorAll<HTMLButtonElement>('.wiz-gender-seg .segment-btn').forEach(btn => {
        const on = btn.dataset.gender === value;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', String(on));
    });
}

/** The anchor's given name for "from …" (the whole shown name where there is none). */
function anchorCallName(anchorId: PersonId | null | undefined): string {
    const anchor = anchorId ? DataManager.getPerson(anchorId) : null;
    if (!anchor) return '';
    const first = anchor.firstName.trim();
    return first && first !== '?' ? first : shownNameOrEmpty(anchor);
}

/** The anchor's parents, siblings, partners and children (what the wizard adds), read once at its save. */
function wizardFamilyIds(anchorId: PersonId): PersonId[] {
    const anchor = DataManager.getPerson(anchorId);
    if (!anchor) return [];
    const out = new Set<PersonId>([...anchor.parentIds, ...anchor.childIds]);
    for (const pid of anchor.parentIds) for (const cid of DataManager.getPerson(pid)?.childIds ?? []) if (cid !== anchorId) out.add(cid);
    for (const u of DataManager.getPartnerships(anchorId)) out.add(u.person1Id === anchorId ? u.person2Id : u.person1Id);
    return [...out];
}

export const familyWizardMethods = uiModule({
    /**
     * Toolbar "Add family" shortcut: the wizard needs an anchor person, so it
     * opens around the current focus; on an empty tree it falls back to the
     * plain add-person dialog.
     */
    startFamilyWizardFromToolbar(): void {
        const focusId = TreeRenderer.getFocusPersonId();
        if (!focusId || !DataManager.getPerson(focusId)) {
            this.showAddPersonModal();
            return;
        }
        this.showFamilyWizard(focusId);
    },

    /** Open the wizard for the given anchor person. */
    showFamilyWizard(anchorId: PersonId): void {
        // View mode (spec 153 §0): the tree does not change.
        if (!guardEdit('edit')) return;
        const anchor = DataManager.getPerson(anchorId);
        if (!anchor || DataManager.isReadOnly()) return;
        this.clearDialogStack?.();
        this.closeMobileMenu?.();
        this.hideContextMenu?.();
        this.wizardAnchorId = anchorId;
        const fw = strings.familyWizard;

        clearGuessTimers();
        document.getElementById('family-wizard-anchor')!.textContent = fw.aroundName(shownNameOrEmpty(anchor));
        document.getElementById('wiz-parents')!.innerHTML =
            this.wizardRowHtml('father', 'male', '') + this.wizardRowHtml('mother', 'female', '');
        // A partner the opposite of a person of known sex; siblings and children unknown until set (U01).
        document.getElementById('wiz-partner')!.innerHTML = this.wizardRowHtml('partner', oppositeGender(anchor.gender), '');
        document.getElementById('wiz-siblings')!.innerHTML = this.wizardRowHtml('sibling', 'unknown', '');
        document.getElementById('wiz-children')!.innerHTML = this.wizardRowHtml('child', 'unknown', '');

        noAutofillIn(document.getElementById('family-wizard-modal'));
        document.getElementById('family-wizard-modal')!.classList.add('active');
        this.wireFamilyWizardOnce();
        this.prefillWizardParents(anchorId);
        this.refreshWizardSurnames();
        this.showWizardSurnameNote();
        this.prefillWizardPlaces();
    },

    /**
     * Once under "Around …" (spec 178 §5): where the rows' surnames come
     * from — not under every field, the grid stays quiet. "(women in the
     * feminine form)" only where the tree's rules give one.
     */
    showWizardSurnameNote(): void {
        const note = document.getElementById('family-wizard-surname-note');
        if (!note) return;
        const anchor = this.wizardAnchorId ? DataManager.getPerson(this.wizardAnchorId) : null;
        const family = this.wizardFamilySurname();
        if (!anchor || !family) { note.textContent = ''; note.hidden = true; return; }
        const feminine = (feminineFormIn(family, DataManager.getData()) ?? family) !== family;
        note.textContent = strings.familyWizard.surnameNote(shownNameOrEmpty(anchor), feminine);
        note.hidden = false;
    },

    /**
     * The siblings' and the children's birthplace start as the anchor's, with
     * where it came from and × (spec 178 §5); a place typed over or cleared is
     * the user's.
     */
    prefillWizardPlaces(): void {
        const anchor = this.wizardAnchorId ? DataManager.getPerson(this.wizardAnchorId) : null;
        const place = anchor?.birthPlace?.trim() ?? '';
        const from = place ? strings.familyWizard.fromPerson(anchorCallName(this.wizardAnchorId)) : '';
        document.querySelectorAll<HTMLElement>('#family-wizard-modal .wiz-place-row').forEach(r => {
            const input = r.querySelector('.wiz-place') as HTMLInputElement | null;
            if (!input) return;
            delete input.dataset.manual;
            input.value = place;
            input.title = from;
            this.setWizardPlaceFrom(r, from);
        });
    },

    /** The note under a section's birthplace: where it came from, or none. */
    setWizardPlaceFrom(placeRow: HTMLElement, from: string): void {
        const note = placeRow.querySelector('.wiz-place-from') as HTMLElement | null;
        if (!note) return;
        const text = note.querySelector('.rel-from-text') as HTMLElement | null;
        if (text) { text.textContent = from; text.title = from; }
        note.hidden = !from;
    },

    /** The place a sibling's or a child's row writes: its section's field. */
    wizardPlaceFor(kind: RowKind): string {
        if (kind !== 'sibling' && kind !== 'child') return '';
        const input = document.querySelector<HTMLInputElement>(`#family-wizard-modal .wiz-place-row[data-kind="${kind}"] .wiz-place`);
        return input?.value.trim() ?? '';
    },

    /**
     * The surname of the anchor's father's family: the anchor's own, a
     * woman's in its masculine form where the tree's rules give one
     * (Nováková → Novák; Smith stays Smith).
     */
    wizardFamilySurname(): string {
        const anchor = this.wizardAnchorId ? DataManager.getPerson(this.wizardAnchorId) : null;
        if (!anchor) return '';
        const surname = anchor.lastName.trim();
        return anchor.gender === 'female' ? (masculineFormIn(surname, DataManager.getData()) ?? surname) : surname;
    },

    /**
     * The surname a row starts with until it is typed in (review S1 2, 10):
     * a mother and a partner none (their surname at birth is another
     * family's); a father and a sibling the family's; a child its father's —
     * the man of the couple (the anchor, or a male partner with a surname
     * entered), else the family's. A woman gets the feminine form where the
     * tree's rules give one (Novák → Nováková; never on an English tree).
     */
    wizardSurnameFor(row: HTMLElement): string {
        return this.wizardSurnameSource(row).value;
    },

    /**
     * The row's surname suggestion with whose it is ("from …", the field's
     * title) and whether it was put in the feminine form.
     */
    wizardSurnameSource(row: HTMLElement): { value: string; from: string; feminine: boolean } {
        const kind = row.dataset.kind as RowKind | undefined;
        if (kind === 'mother' || kind === 'partner') return { value: '', from: '', feminine: false };
        let base = this.wizardFamilySurname();
        let from = anchorCallName(this.wizardAnchorId);
        if (kind === 'child') {
            const anchor = this.wizardAnchorId ? DataManager.getPerson(this.wizardAnchorId) : null;
            const partner = document.querySelector<HTMLElement>('#wiz-partner .wiz-row[data-kind="partner"]');
            const partnerFirst = (partner?.querySelector('.wiz-first') as HTMLInputElement | null)?.value.trim() ?? '';
            const partnerLast = (partner?.querySelector('.wiz-last') as HTMLInputElement | null)?.value.trim() ?? '';
            const partnerMale = !!partner && rowGender(partner) === 'male';
            if (anchor?.gender !== 'male' && partnerMale && partnerLast) {
                base = partnerLast;
                from = partnerFirst || partnerLast;
            }
        }
        const value = rowGender(row) === 'female' ? (feminineFormIn(base, DataManager.getData()) ?? base) : base;
        return { value, from: value ? from : '', feminine: value !== base };
    },

    /**
     * Fill the surname of every row not typed in (nor linked to an existing
     * person) anew, and say "Surname at birth" where a woman's is asked for
     * (the mother, a female partner).
     */
    refreshWizardSurnames(): void {
        const fw = strings.familyWizard;
        document.querySelectorAll<HTMLElement>('#family-wizard-modal .wiz-row').forEach(row => {
            const last = row.querySelector('.wiz-last') as HTMLInputElement | null;
            if (!last) return;
            const female = (row.querySelector('.wiz-gender') as HTMLSelectElement | null)?.value === 'female';
            const atBirth = row.dataset.kind === 'mother' || (row.dataset.kind === 'partner' && female);
            last.placeholder = atBirth ? fw.birthSurname : fw.lastName;
            if (row.dataset.autoLast === '1' && !row.dataset.existingId) {
                const { value, from } = this.wizardSurnameSource(row);
                last.value = value;
                row.dataset.defaultLast = value;
                // Each suggested field says whose surname it is on hover (spec 178 §5).
                last.title = value && from ? fw.fromPerson(from) : '';
            }
            this.renderWizardGuessNote(row);
        });
    },

    /**
     * Guess a row's sex from its given name (spec 178 §2, §5): a sibling, a
     * child, and a partner whose sex the anchor's did not preset — until
     * the sex is chosen by hand or the row is linked to an existing person.
     * A name the list does not know leaves the sex unknown.
     */
    applyWizardGuess(row: HTMLElement): void {
        const t = guessTimers.get(row);
        if (t !== undefined) clearTimeout(t);
        guessTimers.delete(row);
        if (row.dataset.guess !== '1' || row.dataset.genderManual === '1' || row.dataset.existingId) return;
        const typed = (row.querySelector('.wiz-first') as HTMLInputElement | null)?.value.trim() ?? '';
        const guess = typed ? guessGender(typed) : null;
        if (guess) row.dataset.guessed = guess;
        else delete row.dataset.guessed;
        const value: Gender = guess ?? 'unknown';
        if (rowGender(row) !== value) {
            setRowGender(row, value);
            // The surname's form follows, as with a choice by hand.
            this.refreshWizardSurnames();
            this.checkWizardDuplicate(row);
        } else {
            this.renderWizardGuessNote(row);
        }
    },

    /** "sex guessed from the given name (· feminine form of the surname)" under a guessed row. */
    renderWizardGuessNote(row: HTMLElement): void {
        const note = row.querySelector('.wiz-guess') as HTMLElement | null;
        if (!note) return;
        const guessed = row.dataset.guessed && row.dataset.genderManual !== '1' && !row.dataset.existingId
            && rowGender(row) === row.dataset.guessed;
        if (!guessed) { note.textContent = ''; note.hidden = true; return; }
        const fw = strings.familyWizard;
        const feminine = row.dataset.autoLast === '1' && rowGender(row) === 'female' && this.wizardSurnameSource(row).feminine;
        note.textContent = fw.genderGuessed + (feminine ? fw.feminineSurname : '');
        note.hidden = false;
    },

    /** Guesses still waiting for the end of typing are made now (before a save). */
    flushWizardGuesses(): void {
        for (const row of [...guessTimers.keys()]) this.applyWizardGuess(row);
    },

    /**
     * The anchor's existing parents fill their rows as fixed links: the wizard
     * never adds a third parent next to them, nor pairs a new father with a
     * mother who is not the anchor's (review V11). Only a free slot stays
     * editable.
     */
    prefillWizardParents(anchorId: PersonId): void {
        const anchor = DataManager.getPerson(anchorId);
        if (!anchor) return;
        const fatherRow = document.querySelector<HTMLElement>('#wiz-parents .wiz-row[data-kind="father"]');
        const motherRow = document.querySelector<HTMLElement>('#wiz-parents .wiz-row[data-kind="mother"]');
        const free = [fatherRow, motherRow];
        // A "?" stand-in is no parent to keep: its slot stays free, the parent entered takes its place.
        const parents = anchor.parentIds
            .filter(id => !isPurePlaceholder(DataManager.getData(), id))
            .map(id => DataManager.getPerson(id))
            .filter((p): p is NonNullable<typeof p> => !!p);
        const place = (parent: NonNullable<typeof parents[number]>, row: HTMLElement | null) => {
            if (!row) return;
            free.splice(free.indexOf(row), 1);
            this.useWizardExisting(row, parent.id);
            if (parent.isPlaceholder) (row.querySelector('.wiz-first') as HTMLInputElement).value = '?';
            row.querySelectorAll<HTMLInputElement>('input').forEach(i => { i.readOnly = true; });
            const gender = row.querySelector('.wiz-gender') as HTMLSelectElement | null;
            if (gender) gender.disabled = true;
            row.querySelectorAll<HTMLButtonElement>('.wiz-gender-seg .segment-btn').forEach(b => { b.disabled = true; });
            // A fixed link: no "unlink" — the parent is already the anchor's.
            row.querySelector('.wiz-unlink')?.remove();
            row.dataset.fixed = '1';
        };
        // Gender picks the row; whoever does not fit takes the row left over.
        const rest: typeof parents = [];
        for (const parent of parents) {
            const row = parent.gender === 'female' ? motherRow : fatherRow;
            if (row && free.includes(row)) place(parent, row);
            else rest.push(parent);
        }
        for (const parent of rest) place(parent, free[0] ?? null);
    },

    closeFamilyWizard(): void {
        clearGuessTimers();
        document.getElementById('family-wizard-modal')?.classList.remove('active');
        this.wizardAnchorId = null;
    },

    /**
     * Non-blocking offer (after the first person) to add the whole family. A
     * small action toast — it never steals focus or blocks the canvas, so it
     * cannot interrupt other flows. Auto-dismisses.
     */
    showFamilyOffer(personId: PersonId): void {
        document.querySelector('.family-offer')?.remove();
        const fw = strings.familyWizard;
        // Full-width, click-transparent container (pointer-events: none) so it
        // never blocks the canvas; only the visible pill inside takes clicks.
        const el = document.createElement('div');
        el.className = 'family-offer';
        const pill = document.createElement('div');
        pill.className = 'family-offer-pill';
        // data-i18n: a change of the UI language while it shows says it in the new one (initializeStrings).
        pill.innerHTML = `<span data-i18n="familyWizard.continuePrompt">${this.escapeHtml(fw.continuePrompt)}</span>`
            + `<button type="button" class="family-offer-btn" data-i18n="familyWizard.continueYes">${this.escapeHtml(fw.continueYes)}</button>`
            + `<button type="button" class="family-offer-close" data-i18n-aria-label="buttons.close" aria-label="${strings.buttons.close}">&times;</button>`;
        el.appendChild(pill);

        let done = false;
        const close = (): void => { if (done) return; done = true; clearInterval(timer); el.remove(); };
        pill.querySelector('.family-offer-btn')!.addEventListener('click', () => {
            close();
            this.showFamilyWizard(personId);
        });
        pill.querySelector('.family-offer-close')!.addEventListener('click', close);
        document.body.appendChild(el);
        requestAnimationFrame(() => el.classList.add('show'));

        // 12s of VISIBLE time. The offer is hidden while a dialog covers it
        // (CSS display:none), steps aside while a message toast shows (CSS
        // visibility:hidden) or the tab is in the background — that time must
        // not count, or the offer is gone the moment the user returns to it.
        // getClientRects() is empty exactly when an ancestor is display:none.
        let remaining = 12000;
        const tickMs = 250;
        const timer = setInterval(() => {
            if (!document.body.contains(el)) { clearInterval(timer); return; }
            // The person it offers relatives for is gone (the adding undone): nothing to offer.
            if (!DataManager.getPerson(personId)) { close(); return; }
            const hidden = document.hidden || el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden';
            if (hidden) return;
            remaining -= tickMs;
            if (remaining <= 0) close();
        }, tickMs);
    },

    /** One editable person row. `partner` also carries a wedding-year field. */
    wizardRowHtml(kind: RowKind, gender: Gender, lastName: string): string {
        const fw = strings.familyWizard;
        const label = fw.roles[kind];
        const removable = kind === 'sibling' || kind === 'child';
        const ls = this.escapeHtml(lastName);
        // The sex from the given name where the relation does not give it (spec 178 §5).
        const guess = kind === 'sibling' || kind === 'child' || (kind === 'partner' && gender === 'unknown');
        const opt = (g: Gender) => {
            const word = this.escapeHtml(strings.gender[g]);
            const on = g === gender;
            return `<button type="button" class="segment-btn sel-opt${on ? ' active' : ''}" data-sel-form="seg" data-gender="${g}"`
                + ` aria-pressed="${on}" aria-label="${word}" title="${word}">${this.escapeHtml(fw.genderShort[g])}</button>`;
        };
        return `<div class="wiz-row" data-kind="${kind}" data-default-last="${ls}" data-auto-last="1"${guess ? ' data-guess="1"' : ''}>
            <span class="wiz-role">${label}</span>
            <input class="wiz-first" type="text" ${NO_AUTOFILL_ATTRS} placeholder="${fw.firstName}" autocapitalize="words" enterkeyhint="next">
            <input class="wiz-last" type="text" ${NO_AUTOFILL_ATTRS} placeholder="${fw.lastName}" value="${ls}" autocapitalize="words" enterkeyhint="next">
            <div class="segment sel-seg gender-segment wiz-gender-seg" role="group" aria-label="${this.escapeHtml(strings.labels.gender)}">${opt('male')}${opt('female')}${opt('unknown')}</div>
            <select class="wiz-gender pm-hidden-select" tabindex="-1" aria-hidden="true">
                <option value="male"${gender === 'male' ? ' selected' : ''}>${strings.gender.male}</option>
                <option value="female"${gender === 'female' ? ' selected' : ''}>${strings.gender.female}</option>
                <option value="unknown"${gender === 'unknown' ? ' selected' : ''}>${strings.gender.unknown}</option>
            </select>
            <input class="wiz-birth" type="text" ${NO_AUTOFILL_ATTRS} placeholder="${fw.year}" enterkeyhint="next">
            ${kind === 'partner' ? `<input class="wiz-wedding" type="text" ${NO_AUTOFILL_ATTRS} placeholder="${fw.weddingYear}" enterkeyhint="next">` : ''}
            ${removable ? `<button class="wiz-remove" type="button" title="${fw.remove}" aria-label="${fw.remove}">×</button>` : '<span class="wiz-spacer"></span>'}
            <div class="pm-date-hint wiz-guess" role="status" hidden></div>
            <div class="wiz-hint"></div>
        </div>`;
    },

    /** Append another sibling/child row. */
    wizardAddRow(kind: 'sibling' | 'child'): void {
        const container = document.getElementById(kind === 'sibling' ? 'wiz-siblings' : 'wiz-children');
        container?.insertAdjacentHTML('beforeend', this.wizardRowHtml(kind, 'unknown', ''));
        this.refreshWizardSurnames();
    },

    /** Read one row into a member (empty rows collapse to a blank member). */
    readWizardRow(row: HTMLElement): FamilyWizardMember & { weddingDate?: string } {
        const val = (sel: string) => (row.querySelector(sel) as HTMLInputElement | null)?.value.trim() ?? '';
        const existingId = row.dataset.existingId as PersonId | undefined;
        // Normalize flex dates the same way the person modal does — raw input
        // like "5.6.1980" must not land in the data unparsed.
        const birth = normalizeDateInput(val('.wiz-birth'));
        const wedding = normalizeDateInput(val('.wiz-wedding'));
        // The surname is prefilled for convenience; a row with nothing but
        // that default is an untouched row, not a surname-only person
        // (otherwise every blank parent/sibling/child row became a nameless
        // relative).
        if (!existingId && !val('.wiz-first') && !birth && !wedding
            && val('.wiz-last') === (row.dataset.defaultLast ?? '').trim()) {
            return { firstName: '', lastName: '', gender: 'unknown' };
        }
        // A new sibling or child takes its section's birthplace; a linked person keeps its own.
        const place = existingId ? '' : this.wizardPlaceFor(row.dataset.kind as RowKind);
        return {
            ...(existingId ? { existingId } : {}),
            firstName: val('.wiz-first'),
            lastName: val('.wiz-last'),
            gender: rowGender(row),
            ...(birth ? { birthDate: birth } : {}),
            ...(place ? { birthPlace: place } : {}),
            ...(wedding ? { weddingDate: wedding } : {}),
        };
    },

    /**
     * Mark every date field that does not parse; true when all are valid.
     * An unreadable date used to be dropped silently (review S5) — like the
     * person modal, the wizard now refuses to save it.
     */
    validateWizardDates(): boolean {
        let ok = true;
        document.querySelectorAll<HTMLInputElement>('#family-wizard-modal .wiz-birth, #family-wizard-modal .wiz-wedding')
            .forEach(input => {
                if (!checkDateField(input)) ok = false;
            });
        return ok;
    },

    saveFamilyWizard(): void {
        const anchorId = this.wizardAnchorId;
        if (!anchorId) return;
        this.flushWizardGuesses();
        if (!this.validateWizardDates()) {
            // No window: the field that cannot be read takes the focus, its sentence under it (spec 178 §11).
            if (focusFirstInvalidDate(document.getElementById('family-wizard-modal'))) return;
            this.clearDialogStack();
            this.pushDialog('family-wizard-modal');
            this.showAlert(strings.personModal.invalidDate, 'warning');
            return;
        }
        const rows = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
        const one = (sel: string) => {
            const el = document.querySelector<HTMLElement>(sel);
            return el ? this.readWizardRow(el) : undefined;
        };

        const spec: FamilyWizardSpec = {
            anchorId,
            father: one('.wiz-row[data-kind="father"]'),
            mother: one('.wiz-row[data-kind="mother"]'),
            partner: one('.wiz-row[data-kind="partner"]'),
            siblings: rows('.wiz-row[data-kind="sibling"]').map(r => this.readWizardRow(r)),
            children: rows('.wiz-row[data-kind="child"]').map(r => this.readWizardRow(r)),
        };

        const before = new Set(wizardFamilyIds(anchorId));
        const created = DataManager.addFamily(spec);
        this.closeFamilyWizard();
        this.refreshSearch();
        this.showToast(strings.familyWizard.added(created));
        // The people the wizard put around the anchor shown and lit, "Show" on the step's pill (spec 178 §12).
        const added = wizardFamilyIds(anchorId).filter(id => !before.has(id) && !DataManager.getPerson(id)?.isPlaceholder);
        if (added.length > 0) this.revealAdded(added, anchorId);
        else TreeRenderer.render();
    },

    /** Duplicate hint for a row: suggest linking to an existing similar person. */
    checkWizardDuplicate(row: HTMLElement): void {
        const hint = row.querySelector('.wiz-hint') as HTMLElement | null;
        if (!hint || row.dataset.existingId) return;
        const first = (row.querySelector('.wiz-first') as HTMLInputElement).value.trim();
        const last = (row.querySelector('.wiz-last') as HTMLInputElement).value.trim();
        const gender = rowGender(row);
        const birthDate = (row.querySelector('.wiz-birth') as HTMLInputElement).value.trim();
        if (!first && !last) { hint.innerHTML = ''; return; }

        const matches = findSimilarPersons(DataManager.getData(), { firstName: first, lastName: last, gender, birthDate });
        const top = matches.filter(m => m.person.id !== this.wizardAnchorId).slice(0, 1)[0];
        if (!top) { hint.innerHTML = ''; return; }
        const name = shownNameOrEmpty(top.person);
        hint.innerHTML = `<span class="wiz-hint-text">${strings.familyWizard.maybe(this.escapeHtml(name))}</span>`
            + `<button class="wiz-use" type="button" data-existing="${this.escapeHtml(top.person.id)}">${strings.familyWizard.useExisting}</button>`;
    },

    /** Link a row to an existing person instead of creating a new one. */
    useWizardExisting(row: HTMLElement, personId: PersonId): void {
        const p = DataManager.getPerson(personId);
        if (!p) return;
        row.dataset.existingId = personId;
        // The person's own surname: no longer the row's suggestion.
        delete row.dataset.autoLast;
        (row.querySelector('.wiz-first') as HTMLInputElement).value = p.firstName;
        (row.querySelector('.wiz-last') as HTMLInputElement).value = p.lastName;
        setRowGender(row, p.gender);
        // The person's own sex: no guessing over it, now or after an unlink.
        row.dataset.genderManual = '1';
        (row.querySelector('.wiz-last') as HTMLInputElement).title = '';
        this.renderWizardGuessNote(row);
        row.classList.add('wiz-linked');
        const hint = row.querySelector('.wiz-hint') as HTMLElement | null;
        if (hint) hint.innerHTML = `<span class="wiz-linked-label">${strings.familyWizard.linked}</span>`
            + `<button class="wiz-unlink" type="button" title="${strings.familyWizard.unlink}" aria-label="${strings.familyWizard.unlink}">×</button>`;
    },

    /** Attach the modal's delegated listeners exactly once. */
    wireFamilyWizardOnce(): void {
        const modal = document.getElementById('family-wizard-modal');
        if (!modal || modal.dataset.wired) return;
        modal.dataset.wired = '1';

        modal.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            if (t.classList.contains('wiz-remove')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                if (row) { const timer = guessTimers.get(row); if (timer !== undefined) clearTimeout(timer); guessTimers.delete(row); row.remove(); }
                return;
            }
            // The sex chosen by hand: no more guessing in this row; the surname's form follows.
            const seg = t.closest('.wiz-gender-seg .segment-btn') as HTMLButtonElement | null;
            if (seg && !seg.disabled) {
                const row = seg.closest('.wiz-row') as HTMLElement | null;
                const g = seg.dataset.gender;
                if (row && isGender(g)) {
                    const timer = guessTimers.get(row);
                    if (timer !== undefined) clearTimeout(timer);
                    guessTimers.delete(row);
                    row.dataset.genderManual = '1';
                    setRowGender(row, g);
                    this.refreshWizardSurnames();
                    if (!row.dataset.existingId) this.checkWizardDuplicate(row);
                }
                return;
            }
            // × beside a section's birthplace: empty, and nothing fills it in again.
            if (t.closest('.wiz-place-clear')) {
                const placeRow = t.closest('.wiz-place-row') as HTMLElement | null;
                const input = placeRow?.querySelector('.wiz-place') as HTMLInputElement | null;
                if (placeRow && input) {
                    input.value = '';
                    input.dataset.manual = '1';
                    input.title = '';
                    this.setWizardPlaceFrom(placeRow, '');
                    input.focus();
                }
                return;
            }
            if (t.classList.contains('wiz-use')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                const id = t.dataset.existing as PersonId | undefined;
                if (row && id) this.useWizardExisting(row, id);
                return;
            }
            if (t.classList.contains('wiz-unlink')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                if (row) { delete row.dataset.existingId; row.classList.remove('wiz-linked'); this.checkWizardDuplicate(row); }
            }
        });
        modal.addEventListener('change', (e) => {
            const row = (e.target as HTMLElement).closest('.wiz-row') as HTMLElement | null;
            // Another sex: the surname's form follows (and a partner's sex decides the children's).
            // The hidden select changed by a script counts as a choice by hand.
            if ((e.target as HTMLElement).classList.contains('wiz-gender') && row) {
                row.dataset.genderManual = '1';
                syncRowSegment(row);
                this.refreshWizardSurnames();
            }
            if ((e.target as HTMLElement).classList.contains('wiz-first') && row) this.applyWizardGuess(row);
            if (row && !row.dataset.existingId) this.checkWizardDuplicate(row);
        });
        // Enter moves to the next field of the rows and the sections' places, as
        // in the other dialogs; the last one says "done" on a phone's keyboard
        // and Enter there adds the family (spec 178 §5, K12.2).
        const isField = (t: EventTarget | null): t is HTMLInputElement =>
            t instanceof HTMLInputElement && (!!t.closest('.wiz-row') || t.classList.contains('wiz-place'));
        const editable = (): HTMLInputElement[] => [...modal.querySelectorAll<HTMLInputElement>('.wiz-row input, .wiz-place')]
            .filter(i => !i.readOnly && !i.disabled && i.offsetParent !== null);
        modal.addEventListener('focusin', (e) => {
            const t = e.target;
            if (!isField(t)) return;
            const list = editable();
            t.setAttribute('enterkeyhint', list.indexOf(t) === list.length - 1 ? 'done' : 'next');
        });
        modal.addEventListener('keydown', (e) => {
            const t = e.target;
            if (e.key !== 'Enter' || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !isField(t)) return;
            e.preventDefault();
            const list = editable();
            const next = list[list.indexOf(t) + 1];
            if (next) next.focus();
            else this.saveFamilyWizard();
        });
        // Live red border on an unreadable date, like the person modal.
        modal.addEventListener('input', (e) => {
            const t = e.target as HTMLInputElement;
            // A surname typed in is the user's: no suggestion replaces it. The
            // partner's is the children's father's.
            if (t.classList.contains('wiz-last')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                if (row) { delete row.dataset.autoLast; t.title = ''; }
                if (row?.dataset.kind === 'partner') this.refreshWizardSurnames();
                else if (row) this.renderWizardGuessNote(row);
            }
            // The given name: the sex is guessed once typing pauses (spec 178 §5).
            if (t.classList.contains('wiz-first')) {
                const row = t.closest('.wiz-row') as HTMLElement | null;
                if (row?.dataset.kind === 'partner') this.refreshWizardSurnames();
                if (row && row.dataset.guess === '1' && row.dataset.genderManual !== '1' && !row.dataset.existingId) {
                    const prev = guessTimers.get(row);
                    if (prev !== undefined) clearTimeout(prev);
                    guessTimers.set(row, setTimeout(() => this.applyWizardGuess(row), GUESS_DEBOUNCE_MS));
                }
            }
            // A place typed over is the user's: the note of where it came from goes.
            if (t.classList.contains('wiz-place')) {
                t.dataset.manual = '1';
                t.title = '';
                const placeRow = t.closest('.wiz-place-row') as HTMLElement | null;
                if (placeRow) this.setWizardPlaceFrom(placeRow, '');
            }
        });
    },
});
