/**
 * dialogs UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { setResearchActionLabel, setResearchOpenLabel } from './research-open-mark.js';
import type { ResearchActionMark } from '../research-link.js';
import { isBusy, runBusy } from './busy.js';
import { DataManager, auditPersonName } from '../data.js';
import { sharedEventTitle, sharedDeleteLines } from '../shared-event-editor.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker
} from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { strings } from '../strings.js';
import { parseGedcom, convertToStrom, GedcomConversionResult } from '../ged-parser.js';
import {
    validateJsonImport,
    ValidationResult,
    MergerUI,
    getCurrentMergeInfo,
    listMergeSessionsInfo,
    deleteMergeSession,
    renameMergeSession
} from '../merge/index.js';
import { PersonPicker } from '../person-picker.js';
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog } from '../types.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { shownName } from '../person-name.js';
import { personMedia, placePersonId } from '../media.js';
import { viewLinkTreeSide } from '../view-links.js';

/** Options of UI.showConfirm (see there). */
export interface ConfirmOptions {
    /** Confirm button text; for destructive actions the verb ("Delete tree"). */
    confirmLabel?: string;
    /** Older alias of confirmLabel. */
    ok?: string;
    cancel?: string;
    /** 'danger' paints the confirm button in --danger instead of the primary green. */
    variant?: 'default' | 'danger';
    /** A small line under the message, with a label before it when given (a delete in a research archive). */
    note?: { tag?: string; text: string };
    /**
     * A checkbox under the message ("Also discard the original waiting…");
     * its state at the confirm is in `UI.confirmChecked`.
     */
    checkbox?: { label: string; hint?: string; checked: boolean };
    /**
     * A list under the message (the persons a shared event disappears for,
     * the shared events that stay with others), an optional lead before it
     * and a sentence after it.
     */
    list?: { lead?: string; items: string[]; after?: string };
    /** The quiet sentence of an output for oneself, right after the message (spec 151 §11, K3.1). */
    selfLine?: string;
    /**
     * More checkboxes under the message (spec 145 T31 §2.3), marked like `checkbox`; their states at the confirm are
     * in `UI.confirmChecks` by their `id`.
     */
    checkboxes?: ConfirmCheckbox[];
    /**
     * A change of one of `checkboxes`: what it returns replaces the message and the list (`list: null` takes it
     * away). A promise is waited for with the confirm button busy (`aria-disabled`) meanwhile.
     */
    onCheck?: (id: string, checked: boolean) => ConfirmCheckUpdate | void | Promise<ConfirmCheckUpdate | void>;
    /** The confirm button's label as markup (a research action with its mark), in place of `confirmLabel`. */
    confirmHtml?: string;
}

/** A checkbox of `ConfirmOptions.checkboxes`. */
export interface ConfirmCheckbox {
    id: string;
    label: string;
    hint?: string;
    checked: boolean;
}

/** What `ConfirmOptions.onCheck` changes in the open dialog. */
export interface ConfirmCheckUpdate {
    message?: string;
    list?: ConfirmOptions['list'] | null;
    /** The confirm button's label as markup (its mark changed by a checkbox, spec 145 T34 §4). */
    confirmHtml?: string;
    /** The confirm button not usable (nothing chosen to do, spec 145 T35 §6); false: usable again. */
    disabled?: boolean;
}

export const dialogsMethods = uiModule({
    /**
     * Show a custom alert dialog (replacement for native alert())
     * @param message The message to display
     * @param type Dialog type: 'info', 'warning', 'error'
     * @param title Optional custom title
     */
    showAlert(message: string, type: 'info' | 'warning' | 'error' = 'info', title?: string): Promise<void> {
        return new Promise((resolve) => {
            const modal = document.getElementById('confirmation-modal');
            const titleEl = document.getElementById('confirm-title');
            const messageEl = document.getElementById('confirm-message');
            const buttonsEl = document.getElementById('confirm-buttons');
            const optionsEl = document.getElementById('confirm-options');

            if (!modal || !titleEl || !messageEl || !buttonsEl) {
                resolve();
                return;
            }

            // Set dialog type class
            modal.className = 'modal-overlay dialog-' + type;

            // Severity now reads from the dialog's type class + a colored dot.
            const titles = {
                info: strings.dialog.info,
                warning: strings.dialog.warning,
                error: strings.dialog.error
            };

            titleEl.innerHTML = `<span class="dialog-dot" aria-hidden="true"></span>${title || titles[type]}`;
            messageEl.textContent = message;

            // Hide options (not used for alert)
            if (optionsEl) optionsEl.innerHTML = '';

            // Show only OK button
            buttonsEl.innerHTML = `
                <button class="primary" id="confirm-ok-btn">${strings.buttons.ok}</button>
            `;

            const okBtn = document.getElementById('confirm-ok-btn');
            const close = () => {
                this.confirmEscape = null;
                modal.classList.remove('active');
                this.returnToParentDialog();
                resolve();
            };
            if (okBtn) okBtn.onclick = close;
            // A previous confirm/prompt left its overlay handler here — it
            // would settle THAT (long gone) promise and close this alert.
            modal.onclick = null;
            // Escape acknowledges the alert like OK does.
            this.confirmEscape = close;

            // Add to dialog stack
            this.pushDialog('confirmation-modal');
            modal.classList.add('active');
        });
    },

    /**
     * Show a custom confirm dialog (replacement for native confirm())
     * @param message The message to display
     * @param title Optional custom title — for a destructive action it names
     *   the object ("Delete Jan Novák?").
     * @param options Button labels and variant:
     *   - `confirmLabel` (alias `ok`): the confirm button's text. A destructive
     *     confirm says the verb ("Delete person"), never "Yes"/"OK".
     *   - `cancel`: the cancel button's text.
     *   - `variant: 'danger'`: the confirm button is painted in --danger, so a
     *     destructive dialog never offers a green primary button.
     */
    showConfirm(message: string, title?: string, options?: ConfirmOptions): Promise<boolean> {
        return new Promise((resolve) => {
            const modal = document.getElementById('confirmation-modal');
            const titleEl = document.getElementById('confirm-title');
            const messageEl = document.getElementById('confirm-message');
            const buttonsEl = document.getElementById('confirm-buttons');
            const optionsEl = document.getElementById('confirm-options');

            if (!modal || !titleEl || !messageEl || !buttonsEl) {
                resolve(false);
                return;
            }

            const danger = options?.variant === 'danger';
            // Set dialog type class
            modal.className = 'modal-overlay dialog-confirm' + (danger ? ' dialog-danger' : '');

            titleEl.textContent = title || strings.dialog.confirm;
            messageEl.textContent = message;

            // No options in a simple confirm; a note goes there when given.
            if (optionsEl) {
                const note = options?.note
                    ? `<p class="confirm-note">${options.note.tag
                        ? `<span class="research-sync-tag research-sync-tag--inline">${this.escapeHtml(options.note.tag)}</span> ` : ''}${this.escapeHtml(options.note.text)}</p>`
                    : '';
                const check = options?.checkbox ? `
                    <label class="confirm-check">
                        <input type="checkbox" id="confirm-check-input"${options.checkbox.checked ? ' checked' : ''}>
                        <span><span class="confirm-check-label">${this.escapeHtml(options.checkbox.label)}</span>${options.checkbox.hint
                            ? `<span class="confirm-check-hint">${this.escapeHtml(options.checkbox.hint)}</span>` : ''}</span>
                    </label>` : '';
                const checks = (options?.checkboxes ?? []).map(c => `
                    <label class="confirm-check">
                        <input type="checkbox" id="confirm-check-${this.escapeHtml(c.id)}" data-check="${this.escapeHtml(c.id)}"${c.checked ? ' checked' : ''}>
                        <span><span class="confirm-check-label">${this.escapeHtml(c.label)}</span>${c.hint
                            ? `<span class="confirm-check-hint">${this.escapeHtml(c.hint)}</span>` : ''}</span>
                    </label>`).join('');
                const list = this.confirmListHtml(options?.list);
                const self = options?.selfLine ? `<p class="pv-self confirm-self">${this.escapeHtml(options.selfLine)}</p>` : '';
                // A list a checkbox can change sits in its own box (redrawn without touching the checkboxes).
                optionsEl.innerHTML = self + (options?.onCheck ? `<div id="confirm-list-host">${list}</div>` : list) + check + checks + note;
            }
            this.confirmChecked = !!options?.checkbox?.checked;
            this.confirmChecks = Object.fromEntries((options?.checkboxes ?? []).map(c => [c.id, c.checked]));

            // Show Cancel and OK buttons
            const cancelLabel = options?.cancel || strings.buttons.cancel;
            const okLabel = options?.confirmLabel || options?.ok || strings.buttons.yes;

            buttonsEl.innerHTML = `
                <button class="secondary" id="confirm-cancel-btn">${this.escapeHtml(cancelLabel)}</button>
                <button class="primary${danger ? ' is-danger' : ''}" id="confirm-ok-btn">${options?.confirmHtml ?? this.escapeHtml(okLabel)}</button>
            `;

            const cancelBtn = document.getElementById('confirm-cancel-btn');
            const okBtn = document.getElementById('confirm-ok-btn');

            // A checkbox of `checkboxes`: its state kept, then `onCheck` redraws the message and the list.
            const apply = (u: ConfirmCheckUpdate | void): void => {
                if (!u) return;
                if (u.message !== undefined) messageEl.textContent = u.message;
                if (u.list !== undefined) {
                    const host = document.getElementById('confirm-list-host');
                    if (host) host.innerHTML = this.confirmListHtml(u.list ?? undefined);
                }
                if (u.confirmHtml !== undefined && okBtn) okBtn.innerHTML = u.confirmHtml;
                if (u.disabled !== undefined && okBtn) (okBtn as HTMLButtonElement).disabled = u.disabled;
            };
            // Redraws still under way: OK stays locked until the last one is done (a change during an earlier one is never lost).
            let redraws = 0;
            for (const c of options?.checkboxes ?? []) {
                const box = document.getElementById(`confirm-check-${c.id}`) as HTMLInputElement | null;
                if (!box) continue;
                box.onchange = () => {
                    this.confirmChecks[c.id] = box.checked;
                    const got = options?.onCheck?.(c.id, box.checked);
                    if (!got || typeof (got as Promise<unknown>).then !== 'function') { apply(got as ConfirmCheckUpdate | void); return; }
                    redraws++;
                    okBtn?.setAttribute('aria-disabled', 'true');
                    const done = (): void => { if (--redraws === 0) okBtn?.removeAttribute('aria-disabled'); };
                    // The busy state is shown once; a redraw that starts while it runs is waited for directly.
                    const wait = okBtn && !isBusy(okBtn)
                        ? runBusy(okBtn, () => got as Promise<ConfirmCheckUpdate | void>, { label: strings.busy.generic, kind: 'bridge' })
                        : got as Promise<ConfirmCheckUpdate | void>;
                    void wait.then(u => { apply(u); done(); }, done);
                };
            }

            // Helper to close and return to parent
            const closeAndReturn = () => {
                this.confirmEscape = null;
                modal.classList.remove('active');
                this.returnToParentDialog();
            };
            const cancel = () => {
                closeAndReturn();
                resolve(false);
            };

            if (cancelBtn) cancelBtn.onclick = cancel;

            if (okBtn) {
                okBtn.onclick = () => {
                    // The redraw of a checkbox's change is still under way.
                    if (okBtn.getAttribute('aria-disabled') === 'true') return;
                    const box = document.getElementById('confirm-check-input') as HTMLInputElement | null;
                    if (box) this.confirmChecked = box.checked;
                    for (const c of options?.checkboxes ?? []) {
                        const el = document.getElementById(`confirm-check-${c.id}`) as HTMLInputElement | null;
                        if (el) this.confirmChecks[c.id] = el.checked;
                    }
                    closeAndReturn();
                    resolve(true);
                };
            }

            // Also close on overlay click
            modal.onclick = (e) => {
                if (e.target === modal) cancel();
            };
            // Escape cancels — the awaiting caller must not hang forever.
            this.confirmEscape = cancel;

            // Add to dialog stack
            this.pushDialog('confirmation-modal');
            modal.classList.add('active');
        });
    },

    /** The list of a confirm (an optional lead, the items, a sentence after), '' without items. */
    confirmListHtml(list: ConfirmOptions['list'] | undefined): string {
        return list && list.items.length > 0
            ? `${list.lead ? `<p class="confirm-list-lead">${this.escapeHtml(list.lead)}</p>` : ''}`
                + `<ul class="confirm-list">${list.items.map(i => `<li>${this.escapeHtml(i)}</li>`).join('')}</ul>`
                + `${list.after ? `<p class="confirm-list-after">${this.escapeHtml(list.after)}</p>` : ''}`
            : '';
    },

    /**
     * A question with more than two answers. Resolves with the chosen
     * choice's `id`, or null when cancelled (Cancel button, Escape, overlay).
     * Choices are laid out left to right; the last one is the primary button.
     */
    showChoice(
        message: string,
        title: string,
        /** `research`: the choice opens the research (its mark at the end, §6). */
        choices: { id: string; label: string; variant?: 'default' | 'danger'; research?: boolean }[],
        checkbox?: { label: string; checked: boolean; detail?: string },
        extra: {
            /** A destructive answer set apart below the buttons, with a quiet second line. */
            aside?: { id: string; label: string; sub?: string };
            /** A link under the message (it runs and closes the dialog as cancelled). */
            link?: { label: string; run: () => void; research?: boolean };
            /** A link under the message that does not close the dialog (its state shows on itself), with what it does under it. */
            stayLink?: { label: string; mark: ResearchActionMark; note: string; run: (el: HTMLElement) => void };
            /** The Cancel button's text. */
            cancelLabel?: string;
            /** Shown above the message, small (what the dialog is about). */
            subtitle?: string;
            /** `warning`: something did not happen — the warning dot before the title. */
            tone?: 'warning';
            /** Long answers: a button that does not fit goes to the next row whole, its words on one line. */
            wrapButtons?: boolean;
        } = {}
    ): Promise<string | null> {
        return new Promise((resolve) => {
            const modal = document.getElementById('confirmation-modal');
            const titleEl = document.getElementById('confirm-title');
            const messageEl = document.getElementById('confirm-message');
            const buttonsEl = document.getElementById('confirm-buttons');
            const optionsEl = document.getElementById('confirm-options');
            if (!modal || !titleEl || !messageEl || !buttonsEl) {
                resolve(null);
                return;
            }
            modal.className = 'modal-overlay ' + (extra.tone === 'warning' ? 'dialog-warning' : 'dialog-confirm') + (extra.aside ? ' dialog-has-aside' : '') + (extra.wrapButtons ? ' dialog-wraps-buttons' : '');
            if (extra.tone === 'warning') titleEl.innerHTML = `<span class="dialog-dot" aria-hidden="true"></span>${this.escapeHtml(title)}`;
            else titleEl.textContent = title;
            messageEl.textContent = message;
            if (extra.subtitle) {
                const sub = document.createElement('span');
                sub.className = 'confirm-subtitle';
                sub.textContent = extra.subtitle;
                messageEl.prepend(sub);
            }
            if (optionsEl) optionsEl.innerHTML = '';
            // Optional checkbox under the message; its state is read back
            // through choiceCheckboxChecked once the dialog settles.
            let checkEl: HTMLInputElement | null = null;
            if (checkbox && optionsEl) {
                optionsEl.innerHTML = `<label class="confirm-check"><input type="checkbox" id="confirm-choice-check"${checkbox.checked ? ' checked' : ''}>
                    <span>${this.escapeHtml(checkbox.label)}</span>${checkbox.detail
                        ? ` <span class="confirm-check-detail">${this.escapeHtml(checkbox.detail)}</span>` : ''}</label>`;
                checkEl = optionsEl.querySelector('input');
            }
            this.choiceCheckboxChecked = checkbox?.checked ?? false;

            buttonsEl.innerHTML = '';
            const closeAndReturn = () => {
                this.confirmEscape = null;
                modal.classList.remove('active');
                this.returnToParentDialog();
            };
            const settle = (value: string | null) => {
                if (checkEl) this.choiceCheckboxChecked = checkEl.checked;
                closeAndReturn();
                resolve(value);
            };
            if (extra.link && optionsEl) {
                const { label, run, research } = extra.link;
                const link = document.createElement('button');
                link.type = 'button';
                link.className = 'link-button confirm-link';
                if (research) setResearchOpenLabel(link, label);
                else link.textContent = label;
                link.onclick = () => { settle(null); run(); };
                optionsEl.appendChild(link);
            }
            if (extra.stayLink && optionsEl) {
                const { label, mark, note, run } = extra.stayLink;
                const box = document.createElement('div');
                box.className = 'confirm-ask';
                const link = document.createElement('button');
                link.type = 'button';
                link.className = 'link-button confirm-link';
                setResearchActionLabel(link, label, mark);
                link.setAttribute('aria-describedby', 'confirm-ask-note');
                link.onclick = () => run(link);
                const text = document.createElement('p');
                text.className = 'confirm-ask-note';
                text.id = 'confirm-ask-note';
                text.textContent = note;
                box.append(link, text);
                optionsEl.appendChild(box);
            }
            const cancelBtn = document.createElement('button');
            cancelBtn.className = 'secondary';
            cancelBtn.id = 'confirm-cancel-btn';
            cancelBtn.textContent = extra.cancelLabel ?? strings.buttons.cancel;
            cancelBtn.onclick = () => settle(null);
            buttonsEl.appendChild(cancelBtn);
            choices.forEach((choice, i) => {
                const btn = document.createElement('button');
                const primary = i === choices.length - 1;
                btn.className = (primary ? 'primary' : 'secondary') + (choice.variant === 'danger' ? ' is-danger' : '');
                btn.dataset.choice = choice.id;
                if (choice.research) setResearchOpenLabel(btn, choice.label);
                else btn.textContent = choice.label;
                btn.onclick = () => settle(choice.id);
                buttonsEl.appendChild(btn);
            });
            if (extra.aside) {
                const { id, label, sub } = extra.aside;
                const row = document.createElement('div');
                row.className = 'confirm-aside';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'confirm-aside-btn';
                btn.dataset.choice = id;
                btn.textContent = label;
                btn.onclick = () => settle(id);
                row.appendChild(btn);
                if (sub) {
                    const note = document.createElement('span');
                    note.className = 'confirm-aside-sub';
                    note.textContent = sub;
                    row.appendChild(note);
                }
                buttonsEl.appendChild(row);
            }

            modal.onclick = (e) => {
                if (e.target === modal) settle(null);
            };
            this.confirmEscape = () => settle(null);
            this.pushDialog('confirmation-modal');
            modal.classList.add('active');
        });
    },

    /**
     * Ask before deleting a person: title names them, the message lists the
     * links that vanish with them (and a shown link "linked in the view
     * only" that stands on them), and says Undo brings it all back.
     * @param lead optional sentence put before the links (e.g. "has no
     *   relationships left" when offered after removing the last one).
     */
    confirmDeletePersonDialog(personId: PersonId, lead?: string, cancelLabel?: string): Promise<boolean> {
        const person = DataManager.getPerson(personId);
        if (!person) return Promise.resolve(false);
        const d = strings.danger;
        const name = shownName(person);
        const birthYear = person.birthDate?.split('-')[0];
        const label = birthYear ? `${name} (*${birthYear})` : name;
        const partners = new Set<string>();
        for (const pid of person.partnerships) {
            const ps = DataManager.getPartnership(pid);
            if (!ps) continue;
            const other = ps.person1Id === personId ? ps.person2Id : ps.person1Id;
            if (other) partners.add(other);
        }
        const links = d.personLinks(person.gender, person.parentIds.length, partners.size, person.childIds.length);
        // A link "linked in the view only" that stands on the person: it no longer holds afterwards.
        const shown = (TreeRenderer.getViewLayer()?.links ?? []).filter(l => viewLinkTreeSide(l).includes(personId) || l.islandIds.includes(personId));
        const viewLinks = shown.map(l => strings.viewLinks.deleteNote(l.hypo, l.variant)).join(' ');
        // Its files (spec 102 §9g): those with other places stay without it, those only with it go with it.
        const files = personMedia(DataManager.getData(), personId);
        // With an archive the files stay there either way (spec 102 §9g): one sentence for all of them.
        const only = this.materialsContext()?.caps.list ? 0 : files.filter(a => a.places.every(p => placePersonId(p) === personId)).length;
        const filesText = [files.length > only ? strings.personModal.deleteFiles(files.length - only) : '', only ? strings.personModal.deleteFilesOnly(only) : ''];
        const message = [lead, links, viewLinks, ...filesText, d.undoHint].filter(Boolean).join(' ');
        // The shared events stay with the others (spec 085 §3d): "Census 1921 (Prokop, Terezie)".
        const shared = DataManager.personSharedEvents(personId).map(se => {
            const title = sharedEventTitle({ type: se.type, customLabel: se.customLabel,
                date: se.year !== null ? String(se.year) : undefined }, strings.events.types[se.type]);
            const others = se.otherPersonIds.map(id => DataManager.getPerson(id))
                .filter((p): p is NonNullable<typeof p> => !!p)
                .map(p => p.firstName?.trim() || shownName(p));
            return others.length > 0 ? `${title} (${others.join(', ')})` : title;
        });
        return this.showConfirm(message, d.deletePersonTitle(label), {
            confirmLabel: d.deletePerson,
            cancel: cancelLabel,
            variant: 'danger',
            note: this.researchArchiveDeleteNote(),
            list: shared.length > 0 ? { lead: strings.person.deleteShared, items: sharedDeleteLines(shared) } : undefined,
        });
    },

    /**
     * Put the confirm box's default Cancel / OK pair back. Dialogs that reuse
     * the confirmation modal for a pick-one list (search results, hidden
     * partners) would otherwise inherit the last confirm's buttons — a red
     * "Delete person" offering to focus a search hit.
     */
    resetConfirmButtons(okLabel: string = strings.buttons.ok): void {
        const modal = document.getElementById('confirmation-modal');
        const buttonsEl = document.getElementById('confirm-buttons');
        if (modal) modal.className = 'modal-overlay dialog-confirm' + (modal.classList.contains('active') ? ' active' : '');
        if (!buttonsEl) return;
        buttonsEl.innerHTML = `
            <button class="secondary" id="confirm-cancel-btn">${this.escapeHtml(strings.buttons.cancel)}</button>
            <button class="primary" id="confirm-ok-btn">${this.escapeHtml(okLabel)}</button>
        `;
    },

    /**
     * Show prompt dialog with input field
     */
    showPrompt(message: string, defaultValue?: string): Promise<string | null> {
        return new Promise((resolve) => {
            const modal = document.getElementById('confirmation-modal');
            const titleEl = document.getElementById('confirm-title');
            const messageEl = document.getElementById('confirm-message');
            const buttonsEl = document.getElementById('confirm-buttons');
            const optionsEl = document.getElementById('confirm-options');

            if (!modal || !titleEl || !messageEl || !buttonsEl) {
                resolve(null);
                return;
            }

            // Set dialog type class
            modal.className = 'modal-overlay dialog-prompt';

            titleEl.textContent = strings.dialog.confirm;
            messageEl.textContent = message;

            // Add input field in options area
            if (optionsEl) {
                optionsEl.innerHTML = `
                    <input type="text" id="prompt-input" class="prompt-input" value="${this.escapeHtml(defaultValue || '')}" autocomplete="off">
                `;
            }

            // Show Cancel and OK buttons
            buttonsEl.innerHTML = `
                <button class="secondary" id="confirm-cancel-btn">${strings.buttons.cancel}</button>
                <button class="primary" id="confirm-ok-btn">${strings.buttons.save}</button>
            `;

            const cancelBtn = document.getElementById('confirm-cancel-btn');
            const okBtn = document.getElementById('confirm-ok-btn');
            const inputEl = document.getElementById('prompt-input') as HTMLInputElement;

            // Helper to close and return to parent
            const closeAndReturn = () => {
                this.confirmEscape = null;
                modal.classList.remove('active');
                this.returnToParentDialog();
            };
            const cancel = () => {
                closeAndReturn();
                resolve(null);
            };

            if (cancelBtn) cancelBtn.onclick = cancel;

            if (okBtn) {
                okBtn.onclick = () => {
                    const value = inputEl?.value?.trim() || null;
                    closeAndReturn();
                    resolve(value);
                };
            }

            // Handle enter key
            if (inputEl) {
                inputEl.onkeydown = (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        okBtn?.click();
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        // Handled here — the global Escape handler must not
                        // then close the dialog underneath as well.
                        e.stopPropagation();
                        cancelBtn?.click();
                    }
                };
            }

            // Also close on overlay click
            modal.onclick = (e) => {
                if (e.target === modal) cancel();
            };
            // Escape cancels — the awaiting caller must not hang forever.
            this.confirmEscape = cancel;

            // Add to dialog stack
            this.pushDialog('confirmation-modal');
            modal.classList.add('active');

            // Focus input
            setTimeout(() => inputEl?.select(), 50);
        });
    },
});
