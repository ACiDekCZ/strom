/**
 * relationships panel UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { remoteThumbAddr } from '../image-ref.js';
import { DataManager, auditPersonName } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    PartnershipUpdates,
    ParentChildRelType,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker,
    Partnership,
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
import { reassignGrouping, REASSIGN_GROUPS, moveCoupleOptions, filterCouples, type CoupleOption } from '../relink-candidates.js';
import { shownYear } from '../dates.js';
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog } from '../types.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { normalizeDateInput, formatDateForInput } from '../dates.js';
import { autoGrowAll } from './autogrow.js';
import { onAllDialogsClosed } from './dialog-focus.js';

import { iconSvg, chainLinkSvg } from '../icons.js';
import { extraParticipantRole } from '../godparents.js';
import { chipCitations, sourceChipOpenHtml } from './sources.js';
import { handedFromHtml } from './handed-from-ui.js';
import { factHandedFrom } from '../handed-from.js';
import { offeredDetails, refreshDetailGroup, resetDetailGroup, renderAgeCheck, ageBirthDate } from './event-details-ui.js';
import { shownName, shownNameOrEmpty, nameHtml } from '../person-name.js';
import { canEditUnionPhoto, photoKb, unionPhotoKey } from './union-photo-ui.js';
import { IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT, imageLoads, type ImagesArrivedDetail } from '../image-loads.js';
import { imgStateOf, imgGlyphHtml, imgPhaseStyle, setImgState, type ImgState } from './image-slot.js';
import { busySpinHtml } from './busy.js';
import { imgSrcAttr } from '../image-src.js';
import { unionPhotoCaption } from '../union-photo.js';
import { dialogScopeSource } from './search-scope-ui.js';
import { inBirthOrder, marriageOrder, type MarriageDateOverrides } from '../marriage-order.js';
import {
    moveInOrder, marriageOrderMoveHtml, marriageOrderStateHtml, marriageOrderNoteHtml, marriageOrderDotHtml, marriageOrderLiveHtml,
    marriageOrderShown, marriageOrderChange, saveMarriageOrder, clashingUnions, wireMarriageOrder, arrangeMarriageRows,
    afterMarriageOrderMove, afterMarriageOrderByDates, type MarriageOrderDir, type MarriageOrderState,
} from './marriage-order-ui.js';
import { guardEdit } from './browse-mode-ui.js';
import { focusFirstInvalidDate } from './date-field-check.js';
import { noAutofillIn } from './no-autofill.js';

/** The union's citations with their button, not only the quiet "+ source": advanced fields on, or something cited. */
const citationsShown = (partnership: Partnership): boolean => SettingsManager.isAdvancedFields() || !!partnership.sourceIds?.length;

/**
 * The dialog's children and siblings (`siblingIds`) by birth (inBirthOrder: "about 1840" before 1845, the data
 * order on a tie), as everywhere (spec 166 C17); the dialog has no order of children of its own.
 */
export function relKinInOrder(data: StromData, personId: PersonId, siblingIds: readonly PersonId[]): { children: PersonId[]; siblings: PersonId[] } {
    return { children: inBirthOrder(data, data.persons[personId]?.childIds ?? []), siblings: inBirthOrder(data, siblingIds) };
}

export const relationshipsPanelMethods = uiModule({
    showRelationshipsPanel(personId: PersonId, returnToEdit: boolean = false, preservePending: boolean = false): void {
        // View mode (spec 153 §0): the tree does not change.
        if (!guardEdit('edit')) return;
        // Setup dialog stack for standalone mode (when opened directly from card, not from edit dialog)
        if (!returnToEdit && !preservePending) {
            this.clearDialogStack();
            this.pushDialog('relationships-modal');
        }

        // Clear pending changes only if not preserving (e.g. on refresh after structural change)
        if (!preservePending) {
            this.pendingPartnershipChanges.clear();
            this.setRelationshipsNote('');
        }

        // Track if we should return to edit dialog when closing
        this.returnToEditPersonId = returnToEdit ? personId : null;
        const person = DataManager.getPerson(personId);
        if (!person) return;

        // A fresh open starts the staged session: immediate operations
        // (relation type, witnesses, citations, add/remove, reassign) apply
        // live, but only Save keeps them — as one undo step (review S9).
        if (!preservePending) {
            this.beginRelationshipsSession();
            this.relSessionUnions = new Set(person.partnerships);
        }

        this.relationshipsPanelPersonId = personId;

        const modal = document.getElementById('relationships-modal');
        const title = document.getElementById('relationships-title');
        const content = document.getElementById('relationships-content');

        if (!modal || !title || !content) return;

        const name = shownNameOrEmpty(person);
        // The name with its note, "(roz. …)" or "(dříve …)" (nameHtml escapes); the rest of the title as text.
        const mark = '\u0000';
        const titleParts = strings.relationships.title(mark).split(mark);
        const nameMarkup = nameHtml(person, { former: true });
        if (name && titleParts.length === 2 && nameMarkup !== this.escapeHtml(name)) {
            title.innerHTML = `${this.escapeHtml(titleParts[0])}${nameMarkup}${this.escapeHtml(titleParts[1])}`;
        } else title.textContent = strings.relationships.title(name);

        // Build relationships content
        const parents = person.parentIds
            .map(id => DataManager.getPerson(id))
            .filter((p): p is import('../types.js').Person => p !== null);

        // The partners in the order of the marriages (spec 152 §1): the session's order, the "?" stand-in families last.
        const partners = this.relPartnerUnions(personId)
            .map(uid => {
                const union = DataManager.getPartnership(uid);
                return union ? DataManager.getPerson(union.person1Id === personId ? union.person2Id : union.person1Id) : null;
            })
            .filter((p): p is import('../types.js').Person => p !== null);
        const kin = relKinInOrder(DataManager.getData(), personId, DataManager.getSiblings(personId).map(p => p.id));
        const children = kin.children
            .map(id => DataManager.getPerson(id))
            .filter((p): p is import('../types.js').Person => p !== null);

        const siblings = kin.siblings
            .map(id => DataManager.getPerson(id))
            .filter((p): p is import('../types.js').Person => p !== null);

        const isLocked = DataManager.isPersonLocked(personId);

        content.innerHTML = `
            ${this.buildRelSection('parents', strings.relationships.parents, parents, personId, DataManager.parentSlotFree(personId), isLocked)}
            ${this.buildRelSection('partners', strings.relationships.partners, partners, personId, true, isLocked)}
            ${this.buildRelSection('children', strings.relationships.children, children, personId, true, isLocked)}
            ${this.buildRelSection('siblings', strings.relationships.siblings, siblings, personId, true, isLocked)}
        `;
        // The wedding's date, place and address are no saved address of the browser's.
        noAutofillIn(content);

        // The arrows of the order of marriages and "By dates" (spec 152 §1, §3): the panel's session only.
        wireMarriageOrder(content, {
            move: (uid, dir) => this.moveRelMarriage(uid, dir),
            byDates: () => this.relMarriageByDates(),
        });

        // Attach event listeners for remove buttons
        content.querySelectorAll('.rel-remove-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                const relType = target.dataset.relType;
                const relId = target.dataset.relId as PersonId;
                this.removeRelationship(personId, relId, relType as 'parent' | 'partner' | 'child' | 'sibling');
            });
        });

        // "Reassign" moves the parent link to a different person in one step.
        content.querySelectorAll('.rel-reassign-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const target = e.currentTarget as HTMLElement;
                this.openReassignPicker(personId,
                    target.dataset.relId as PersonId,
                    target.dataset.relType as 'parent' | 'child');
            });
        });

        content.querySelector<HTMLButtonElement>('.rel-move-pair-btn')?.addEventListener('click', () => this.openMovePairPicker(personId));

        // Attach event listeners for add buttons
        content.querySelectorAll('.rel-add-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                const relType = target.dataset.relType as RelationType;
                // Hide relationships panel (don't close - keep pending changes)
                this.closeDialogById('relationships-modal');
                // Push relation-modal onto stack (relationships-modal is already there)
                this.pushDialog('relation-modal');
                this.addRelation(personId, relType);
            });
        });

        // Attach event listeners for status select (pending change, not immediate save)
        content.querySelectorAll('.rel-status-select').forEach(select => {
            select.addEventListener('change', (e) => {
                const target = e.target as HTMLSelectElement;
                const partnershipId = target.dataset.partnershipId as PartnershipId;
                const status = target.value as PartnershipStatus;
                this.setPartnershipUpdates(partnershipId, { status });
                const grid = content.querySelector<HTMLElement>(`.partnership-grid[data-partnership-id="${CSS.escape(partnershipId)}"]`);
                if (grid) this.syncPartnershipGrid(grid, status, false);
            });
        });

        // Parent→child relationship type (applied immediately — own undo action).
        content.querySelectorAll('.parent-rel-type-select').forEach(select => {
            select.addEventListener('change', (e) => {
                const target = e.target as HTMLSelectElement;
                const childId = target.dataset.relChild as PersonId;
                const parentId = target.dataset.relParent as PersonId;
                DataManager.setParentRelType(childId, parentId, target.value as ParentChildRelType);
                TreeRenderer.render();
            });
        });

        // The couple's own events: rows open the editor, "+ couple event" adds one.
        this.bindCoupleEvents(content);

        // Partnership citations: cite opens the source picker, the remove cross uncites.
        content.querySelectorAll('.partnership-cite-btn, .pg-add-source').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const partnershipId = (e.currentTarget as HTMLElement).dataset.partnershipId as PartnershipId;
                this.showSourcePickerForPartnership(partnershipId);
            });
        });
        content.querySelectorAll<HTMLElement>('.partnership-citations .source-chip-open[data-source-open]').forEach(btn => {
            btn.addEventListener('click', () => {
                const partnershipId = btn.closest<HTMLElement>('.source-chip')
                    ?.querySelector<HTMLElement>('.partnership-uncite')?.dataset.partnershipId as PartnershipId | undefined;
                this.showSourceViewer(btn.dataset.sourceOpen ?? '', partnershipId ? { partnershipId } : null);
            });
        });
        content.querySelectorAll('.partnership-uncite').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const el = e.currentTarget as HTMLElement;
                const partnershipId = el.dataset.partnershipId as PartnershipId;
                const sourceId = el.dataset.sourceId!;
                this.unciteAt({ partnershipId }, sourceId);
                this.refreshRelationshipsPanel();
            });
        });

        // Wedding witnesses: edited like godparents at a baptism (role, a name
        // as the register writes it or a link to someone in the tree, a note)
        // in their own dialog — from "+ witness" or a witness's chip; the
        // remove cross removes one.
        content.querySelectorAll<HTMLElement>('.partnership-witness-btn, .partnership-witness-open').forEach(btn => {
            btn.addEventListener('click', () => {
                this.showWeddingWitnesses(btn.dataset.partnershipId as PartnershipId);
            });
        });
        content.querySelectorAll('.partnership-witness-remove').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const el = e.currentTarget as HTMLElement;
                DataManager.removePartnershipParticipant(
                    el.dataset.partnershipId as PartnershipId, el.dataset.participantId!);
                this.refreshRelationshipsPanel();
            });
        });

        // The couple's photo (spec 107 §6): changes join the panel's session, the panel is drawn anew.
        this.bindUnionPhotoRows(content);
        this.wireRelationshipsImages();

        // Attach event listeners for partnership notes (pending change)
        content.querySelectorAll('.partnership-note').forEach(textarea => {
            textarea.addEventListener('input', (e) => {
                const target = e.target as HTMLTextAreaElement;
                const partnershipId = target.dataset.partnershipId as PartnershipId;
                this.setPartnershipUpdates(partnershipId, { note: target.value });
            });
        });
        // A register note runs to paragraphs; let the box show them.
        autoGrowAll(content, '.partnership-note');

        // Attach event listeners for start date (pending change)
        content.querySelectorAll('.partnership-start-date').forEach(input => {
            input.addEventListener('change', (e) => {
                const target = e.target as HTMLInputElement;
                const partnershipId = target.dataset.partnershipId as PartnershipId;
                const normalized = normalizeDateInput(target.value);
                target.classList.toggle('invalid', normalized === null);
                if (normalized === null) return;
                // Keep the locale's input form (15.5.1880), not raw ISO.
                target.value = formatDateForInput(normalized);
                this.setPartnershipUpdates(partnershipId, { startDate: normalized });
                this.syncRelMarriageOrder(true);
            });
        });

        // Attach event listeners for start place (pending change)
        content.querySelectorAll('.partnership-start-place').forEach(input => {
            input.addEventListener('input', (e) => {
                const target = e.target as HTMLInputElement;
                const partnershipId = target.dataset.partnershipId as PartnershipId;
                this.setPartnershipUpdates(partnershipId, { startPlace: target.value });
            });
        });

        // Attach event listeners for end date (pending change)
        content.querySelectorAll('.partnership-end-date').forEach(input => {
            input.addEventListener('change', (e) => {
                const target = e.target as HTMLInputElement;
                const partnershipId = target.dataset.partnershipId as PartnershipId;
                const normalized = normalizeDateInput(target.value);
                target.classList.toggle('invalid', normalized === null);
                if (normalized === null) return;
                target.value = formatDateForInput(normalized);
                this.setPartnershipUpdates(partnershipId, { endDate: normalized });
                this.syncRelMarriageOrder(true);
            });
        });

        // The divorce place, the wedding house and each partner's age.
        content.querySelectorAll<HTMLInputElement>('.partnership-end-place, .partnership-address').forEach(input => {
            input.addEventListener('input', () => {
                const partnershipId = input.dataset.partnershipId as PartnershipId;
                this.setPartnershipUpdates(partnershipId,
                    input.classList.contains('partnership-address') ? { address: input.value } : { endPlace: input.value });
            });
        });
        content.querySelectorAll<HTMLInputElement>('.partnership-age').forEach(input => {
            input.addEventListener('input', () => {
                const partnershipId = input.dataset.partnershipId as PartnershipId;
                this.setPartnershipUpdates(partnershipId, { ages: { [input.dataset.personId ?? '']: input.value } });
                this.updatePartnershipAgeChecks(partnershipId);
            });
        });
        content.querySelectorAll<HTMLElement>('.partnership-grid').forEach(grid => {
            const partnershipId = grid.dataset.partnershipId as PartnershipId;
            const partnership = DataManager.getData().partnerships[partnershipId];
            if (!partnership) return;
            this.syncPartnershipGrid(grid, partnership.status || 'married', true);
            grid.querySelector<HTMLButtonElement>('.pg-add-end')?.addEventListener('click', () => {
                grid.dataset.endOpen = '1';
                this.syncPartnershipGrid(grid, this.partnershipGridStatus(grid), false);
                grid.querySelector<HTMLInputElement>('.partnership-end-date')?.focus();
            });
            this.updatePartnershipAgeChecks(partnershipId);
        });
        content.querySelectorAll<HTMLInputElement>('.partnership-start-date').forEach(input => {
            input.addEventListener('input', () => this.updatePartnershipAgeChecks(input.dataset.partnershipId as PartnershipId));
        });

        // Attach event listeners for isPrimary checkbox (pending change)
        content.querySelectorAll('.partnership-primary-checkbox').forEach(checkbox => {
            checkbox.addEventListener('change', (e) => {
                const target = e.target as HTMLInputElement;
                const partnershipId = target.dataset.partnershipId as PartnershipId;
                const currentPersonId = target.dataset.personId as PersonId;
                const isChecked = target.checked;

                if (isChecked) {
                    // Unset isPrimary on all other partnerships of this person (in pending state)
                    const person = DataManager.getPerson(currentPersonId);
                    if (person) {
                        for (const otherPartnershipId of person.partnerships) {
                            if (otherPartnershipId !== partnershipId) {
                                this.setPartnershipUpdates(otherPartnershipId, { isPrimary: false });
                            }
                        }
                    }
                    // Set this one as primary (in pending state)
                    this.setPartnershipUpdates(partnershipId, { isPrimary: true });
                    // Update other checkboxes in the UI
                    content.querySelectorAll('.partnership-primary-checkbox').forEach(cb => {
                        if (cb !== target) {
                            (cb as HTMLInputElement).checked = false;
                        }
                    });
                } else {
                    this.setPartnershipUpdates(partnershipId, { isPrimary: false });
                }
            });
        });

        // Setup Enter key navigation for partnership fields (date → place → note)
        content.querySelectorAll('.partnership-start-date').forEach(input => {
            (input as HTMLInputElement).onkeydown = (e: KeyboardEvent) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const partnershipId = (input as HTMLInputElement).dataset.partnershipId;
                    const placeInput = content.querySelector(`.partnership-start-place[data-partnership-id="${CSS.escape(partnershipId ?? '')}"]`) as HTMLInputElement;
                    placeInput?.focus();
                }
            };
        });

        content.querySelectorAll('.partnership-start-place').forEach(input => {
            (input as HTMLInputElement).onkeydown = (e: KeyboardEvent) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const partnershipId = (input as HTMLInputElement).dataset.partnershipId;
                    const noteInput = content.querySelector(`.partnership-note[data-partnership-id="${CSS.escape(partnershipId ?? '')}"]`) as HTMLTextAreaElement;
                    noteInput?.focus();
                }
            };
        });

        modal.classList.add('active');
    },

    /** The wedding's citation chips: in the order shown (spec 095 K1.1), the main citation with its ★. */
    partnershipCitationChipsHtml(partnership: Partnership): string {
        const data = DataManager.getData();
        const { ids, main } = chipCitations(data, partnership.sourceIds, { partnershipId: partnership.id });
        const esc = (t: string) => this.escapeHtml(t);
        return ids.map(sid => {
            const src = data.sources?.[sid];
            if (!src) return '';
            const isMain = sid === main;
            return `<span class="source-chip ${src.excerpts?.length ? 'has-thumb' : 'has-icon'}${isMain ? ' is-main' : ''}">${sourceChipOpenHtml(src, isMain)}<button type="button" class="source-chip-remove partnership-uncite" title="${esc(strings.sources.remove)}" aria-label="${esc(strings.sources.remove)}" data-partnership-id="${esc(partnership.id)}" data-source-id="${esc(sid)}">&times;</button></span>`;
        }).join('') + handedFromHtml(factHandedFrom(partnership, 'marriage'));
    },

    /**
     * The couple's dates as a labelled grid: the wedding (date, place), the
     * divorce (date, place — shown with a divorced or separated status, or a
     * date, otherwise behind "+ divorce"), then the wedding house and each
     * partner's age as the marriage entry gives them, empty ones behind
     * "+ age, address" (src/ui/event-details-ui.ts). The husband (or the first
     * partner of a same-sex couple) stands left, as in the GEDCOM.
     */
    partnershipGridHtml(partnership: Partnership, currentPersonId: PersonId, startLabel: string, endLabel: string): string {
        const id = this.escapeHtml(partnership.id);
        const f = strings.fields;
        const [left, right] = this.partnersInGedcomOrder(partnership);
        const ageCell = (person: Person | null) => person ? `
            <div class="pg-age">
                <input type="text" class="partnership-age" autocomplete="off" data-partnership-id="${id}"
                    data-person-id="${this.escapeHtml(person.id)}" value="${this.escapeHtml(partnership.ages?.[person.id] ?? '')}"
                    placeholder="${this.escapeHtml(f.agePh)}" aria-label="${this.escapeHtml(`${f.age} — ${person.firstName || '?'}`)}"
                    aria-describedby="pg-age-${id}-${this.escapeHtml(person.id)}">
                <div class="age-check" id="pg-age-${id}-${this.escapeHtml(person.id)}" hidden></div>
            </div>` : '';
        return `
            <div class="partnership-grid detail-group" data-partnership-id="${id}" data-current-person="${this.escapeHtml(currentPersonId)}">
                <div class="pg-row">
                    <span class="pg-label pg-label-start"><span class="pg-label-text">${this.escapeHtml(f.marriageRow)}</span>${this.partnershipFactMarkHtml(partnership, 'marriage')}</span>
                    <input type="text" class="partnership-start-date flex-date" autocomplete="off"
                        placeholder="${strings.placeholders.flexDate}"
                        data-partnership-id="${id}"
                        value="${this.escapeHtml(formatDateForInput(partnership.startDate))}"
                        title="${startLabel}" aria-label="${startLabel}">
                    <input type="text" class="partnership-start-place" list="places-datalist"
                        data-partnership-id="${id}"
                        value="${this.escapeHtml(partnership.startPlace || '')}"
                        placeholder="${strings.labels.startPlace}" aria-label="${strings.labels.startPlace}">
                </div>
                <div class="pg-row pg-end">
                    <span class="pg-label pg-label-end"><span class="pg-label-text">${this.escapeHtml(f.divorceRow)}</span>${this.partnershipFactMarkHtml(partnership, 'divorce')}</span>
                    <input type="text" class="partnership-end-date flex-date" autocomplete="off"
                        placeholder="${strings.placeholders.flexDate}"
                        data-partnership-id="${id}"
                        value="${this.escapeHtml(formatDateForInput(partnership.endDate))}"
                        title="${endLabel}" aria-label="${endLabel}">
                    <input type="text" class="partnership-end-place" list="places-datalist"
                        data-partnership-id="${id}"
                        value="${this.escapeHtml(partnership.endPlace || '')}"
                        placeholder="${this.escapeHtml(f.divorcePlace)}" aria-label="${this.escapeHtml(f.divorcePlace)}">
                </div>
                <div class="pg-row detail-row">
                    <span class="pg-label">${this.escapeHtml(f.addressRow)}</span>
                    <div class="detail-field pg-span" data-detail="address">
                        <input type="text" class="partnership-address" autocomplete="off" data-partnership-id="${id}"
                            value="${this.escapeHtml(partnership.address ?? '')}"
                            placeholder="${this.escapeHtml(f.addressPh)}" aria-label="${this.escapeHtml(f.address)}">
                    </div>
                </div>
                <div class="pg-row pg-row-ages detail-row">
                    <span class="pg-label">${this.escapeHtml(f.ageRow)}</span>
                    <div class="detail-field pg-span pg-ages" data-detail="age">${ageCell(left)}${ageCell(right)}</div>
                </div>
                <div class="pg-links">
                    <button type="button" class="pg-add-end" hidden></button>
                    <button type="button" class="detail-more" hidden></button>
                    ${this.coupleEventAddLinkHtml(partnership, this.coupleEventsReadOnly(currentPersonId))}
                    ${!citationsShown(partnership) && !this.coupleEventsReadOnly(currentPersonId)
                        ? `<button type="button" class="pg-add-source" data-partnership-id="${this.escapeHtml(partnership.id)}">${this.escapeHtml(strings.sources.citeAdd)}</button>` : ''}
                </div>
                ${this.partnershipPhotoRowHtml(partnership, this.coupleEventsReadOnly(currentPersonId) || !canEditUnionPhoto(partnership.id))}
            </div>`;
    },

    /**
     * The couple's photo (spec 107 §6, 6a, 6b): a row of the union's grid.
     * Without a photo "Choose photo" and a hint; with one its thumbnail (a
     * click zooms it), Choose photo (another), Make portraits…, Remove and
     * its size. A locked person or tree shows the thumbnail and size only.
     * A photo still coming from the research (spec 116 §4.2): the thumbnail
     * waits in its shape with Choose photo and a sentence (Make portraits…
     * and Remove once it is here); one that did not come says so with Try
     * again.
     */
    partnershipPhotoRowHtml(partnership: Partnership, locked: boolean): string {
        const id = this.escapeHtml(partnership.id);
        const r = strings.relationships;
        const p = strings.photos;
        const photo = partnership.photo;
        const state = this.unionPhotoRowState(partnership);
        // It stays in the research (spec 160 K5.2): its small picture opens it; nothing is done with it until it is here.
        const remote = this.relPhotoDrops.has(unionPhotoKey(partnership.id)) ? null : imageLoads.thumbOf(unionPhotoKey(partnership.id));
        const waiting = state === 'loading' || state === 'refresh';
        const failed = state === 'failed';
        if (!photo && locked && !waiting && !failed && !remote) return '';
        const btn = (cls: string, label: string) => `<button type="button" class="secondary ${cls}" data-partnership-id="${id}">${this.escapeHtml(label)}</button>`;
        const caption = this.escapeHtml(unionPhotoCaption(DataManager.getData(), partnership));
        // The waiting thumbnail keeps the coming photo's shape (its width from the evidence's width / height).
        const ref = imageLoads.entryOf(unionPhotoKey(partnership.id))?.ref;
        const ratio = ref?.width && ref?.height ? Math.min(Math.max(ref.width / ref.height, 0.5), 96 / 56) : 4 / 3;
        const shape = `--pg-ratio:${ratio.toFixed(3)}`;
        let thumb = '';
        if (state === 'refresh' && photo) {
            thumb = `<span class="pg-photo-thumb" data-img-state="refresh" style="${shape};${imgPhaseStyle()}"><img ${imgSrcAttr(photo)} alt=""></span>`;
        } else if (photo || remote) {
            thumb = `<button type="button" class="pg-photo-thumb" data-partnership-id="${id}" aria-label="${caption}"${remote ? ` style="${shape}"` : ''}><img ${imgSrcAttr(remote ? remoteThumbAddr(remote) : photo!)} alt=""></button>`;
        } else if (waiting) {
            thumb = `<span class="pg-photo-thumb pg-photo-wait" data-img-state="loading" role="img" aria-label="${this.escapeHtml(p.ariaLoading)}" style="${shape};${imgPhaseStyle()}">${imgGlyphHtml('image', undefined, 18)}</span>`;
        } else if (failed) {
            thumb = `<span class="pg-photo-thumb pg-photo-wait" data-img-state="failed" role="img" aria-label="${this.escapeHtml(p.ariaFailed)}" style="${shape}">${imgGlyphHtml('image-off', undefined, 18)}</span>`;
        }
        const size = photo && !waiting && !remote ? `<span class="pg-photo-size">${this.escapeHtml(photoKb(photo))}</span>` : '';
        const sentence = waiting
            ? `<span class="busy-st pg-photo-state" role="status">${busySpinHtml(12)}${this.escapeHtml(photo ? p.loadingNew : p.loading)}</span>`
            : failed
                ? `<div class="busy-msg pg-photo-state" role="status"><span>${this.escapeHtml(photo ? p.failedNew : p.failed)}</span><button type="button" class="link pg-photo-retry" data-partnership-id="${id}">${this.escapeHtml(strings.busy.retry)}</button></div>`
                : '';
        const actions = locked ? size + sentence
            : waiting || remote || (failed && !photo)
                ? btn('pg-photo-choose', strings.labels.photoChoose) + sentence
                : photo
                    ? btn('pg-photo-choose', strings.labels.photoChoose) + btn('pg-photo-make', r.makePortraits) + btn('pg-photo-remove', strings.labels.photoRemove) + size + sentence
                    : btn('pg-photo-choose', strings.labels.photoChoose) + `<span class="pg-photo-hint">${this.escapeHtml(r.unionPhotoHint)}</span>`;
        return `
                <div class="pg-row pg-photo${photo || remote ? ' has-photo' : ''}" data-partnership-id="${id}" data-look="${remote ? 'remote' : state}${locked ? '-locked' : ''}">
                    <span class="pg-label">${this.escapeHtml(r.unionPhoto)}</span>
                    <div class="pg-span pg-photo-body">${thumb}<div class="pg-photo-actions">${actions}</div></div>
                </div>`;
    },

    /**
     * The couple's photo row's state: as the evidence says, unless the photo
     * was set or removed in this panel (it waits no more, once saved).
     */
    unionPhotoRowState(partnership: Partnership): ImgState {
        const key = unionPhotoKey(partnership.id);
        if (this.relPhotoDrops.has(key)) return 'none';
        const state = imgStateOf(key, !!partnership.photo);
        return state === 'loaded' ? 'none' : state;
    },

    /** The couple's photo rows' buttons (the whole panel, or one row drawn again). */
    bindUnionPhotoRows(scope: ParentNode): void {
        const redraw = () => this.refreshRelationshipsPanel();
        scope.querySelectorAll<HTMLElement>('button.pg-photo-thumb').forEach(btn => {
            btn.addEventListener('click', () => {
                const pid = btn.dataset.partnershipId as PartnershipId;
                this.openUnionPhotoViewer(pid, { readOnly: !btn.closest('.pg-photo')?.querySelector('.pg-photo-make'), done: redraw });
            });
        });
        scope.querySelectorAll<HTMLElement>('.pg-photo-choose').forEach(btn => {
            btn.addEventListener('click', () => this.chooseUnionPhoto(btn.dataset.partnershipId as PartnershipId, redraw));
        });
        scope.querySelectorAll<HTMLElement>('.pg-photo-make').forEach(btn => {
            btn.addEventListener('click', () => { void this.makeUnionPortraits(btn.dataset.partnershipId as PartnershipId, redraw); });
        });
        scope.querySelectorAll<HTMLElement>('.pg-photo-remove').forEach(btn => {
            btn.addEventListener('click', () => { void this.removeUnionPhoto(btn.dataset.partnershipId as PartnershipId, redraw); });
        });
        scope.querySelectorAll<HTMLElement>('.pg-photo-retry').forEach(btn => {
            btn.addEventListener('click', () => imageLoads.retry([unionPhotoKey(btn.dataset.partnershipId!)]));
        });
    },

    /**
     * Photos coming while the panel is open (spec 116 §4.2): a couple's photo
     * row is drawn again in place (the rest of the panel, with what is typed
     * there, stays); a photo that came fades in.
     */
    wireRelationshipsImages(): void {
        if (this.relImagesWired) return;
        this.relImagesWired = true;
        const update = (arrived: readonly string[]) => {
            const content = document.getElementById('relationships-content');
            if (!this.relationshipsPanelPersonId || !content) return;
            content.querySelectorAll<HTMLElement>('.pg-row.pg-photo[data-partnership-id]').forEach(row => {
                const pid = row.dataset.partnershipId as PartnershipId;
                const partnership = DataManager.getPartnership(pid);
                if (!partnership) return;
                const key = unionPhotoKey(pid);
                const locked = this.coupleEventsReadOnly(this.relationshipsPanelPersonId!) || !canEditUnionPhoto(pid);
                const html = this.partnershipPhotoRowHtml(partnership, locked).trim();
                const came = arrived.includes(key) && !!partnership.photo && !this.relPhotoDrops.has(key);
                const look = /data-look="([^"]*)"/.exec(html)?.[1] ?? '';
                if (!came && look === row.dataset.look) return;
                const box = document.createElement('div');
                box.innerHTML = html;
                const fresh = box.firstElementChild as HTMLElement | null;
                if (!fresh) { row.remove(); return; }
                row.replaceWith(fresh);
                this.bindUnionPhotoRows(fresh);
                const thumb = fresh.querySelector<HTMLElement>('.pg-photo-thumb');
                if (came && thumb && partnership.photo) {
                    thumb.replaceChildren();
                    setImgState(thumb, 'loaded', partnership.photo);
                }
            });
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, (e) => update((e as CustomEvent<ImagesArrivedDetail>).detail?.keys ?? []));
        window.addEventListener(IMAGES_STATE_EVENT, () => update([]));
    },

    /** A couple's events are edited unless the person or the tree is locked. */
    coupleEventsReadOnly(personId: PersonId): boolean {
        return DataManager.isPersonLocked(personId) || DataManager.isTreeLocked();
    },

    /** Both partners, husband (or first partner) first — the order of HUSB and WIFE. */
    partnersInGedcomOrder(partnership: Partnership): [Person | null, Person | null] {
        const p1 = DataManager.getPerson(partnership.person1Id);
        const p2 = DataManager.getPerson(partnership.person2Id);
        if (p1 && p2 && p1.gender !== p2.gender && p2.gender === 'male') return [p2, p1];
        return [p1, p2];
    },

    partnershipGridStatus(grid: HTMLElement): PartnershipStatus {
        const select = document.querySelector<HTMLSelectElement>(
            `.rel-status-select[data-partnership-id="${CSS.escape(grid.dataset.partnershipId ?? '')}"]`);
        return (select?.value || 'married') as PartnershipStatus;
    },

    /**
     * Labels and rows for the status: a marriage reads Marriage / Divorce, a
     * relationship Start / End; the end row shows for an ended status, a date
     * or place already there, or after "+ divorce". `reset` starts the details
     * closed (a fresh render).
     */
    syncPartnershipGrid(grid: HTMLElement, status: PartnershipStatus, reset: boolean): void {
        const f = strings.fields;
        const married = status === 'married' || status === 'divorced';
        // The text only: the research's status label sits beside it.
        const startLabel = grid.querySelector('.pg-label-start .pg-label-text');
        const endLabel = grid.querySelector('.pg-label-end .pg-label-text');
        if (startLabel) startLabel.textContent = married ? f.marriageRow : f.startRow;
        if (endLabel) endLabel.textContent = married ? f.divorceRow : f.endRow;
        const val = (sel: string) => grid.querySelector<HTMLInputElement>(sel)?.value.trim() ?? '';
        const ended = status === 'divorced' || status === 'separated';
        const showEnd = ended || !!val('.partnership-end-date') || !!val('.partnership-end-place') || grid.dataset.endOpen === '1';
        const endRow = grid.querySelector<HTMLElement>('.pg-end');
        if (endRow) endRow.hidden = !showEnd;
        const locked = DataManager.isPersonLocked((grid.dataset.currentPerson ?? '') as PersonId);
        const addEnd = grid.querySelector<HTMLButtonElement>('.pg-add-end');
        if (addEnd) {
            addEnd.hidden = showEnd || locked;
            addEnd.textContent = married ? f.addDivorce : f.addEnd;
        }
        const offered = offeredDetails(married ? 'marriage' : 'residence').filter(k => married || k !== 'address');
        if (reset) resetDetailGroup(grid, offered, locked);
        else refreshDetailGroup(grid, offered, locked);
    },

    /** "Jan · calculated 25–26 years" under each partner's age at the wedding. */
    updatePartnershipAgeChecks(partnershipId: PartnershipId): void {
        const grid = document.querySelector<HTMLElement>(`.partnership-grid[data-partnership-id="${CSS.escape(partnershipId)}"]`);
        if (!grid) return;
        const wedding = normalizeDateInput(grid.querySelector<HTMLInputElement>('.partnership-start-date')?.value ?? '');
        grid.querySelectorAll<HTMLInputElement>('.partnership-age').forEach(input => {
            const person = DataManager.getPerson((input.dataset.personId ?? '') as PersonId);
            const check = input.parentElement?.querySelector<HTMLElement>('.age-check') ?? null;
            renderAgeCheck(check, input.value, ageBirthDate(person), wedding || undefined, person?.firstName || '?');
        });
    },

    buildRelSection(type: string, title: string, persons: import('../types.js').Person[], currentPersonId: PersonId, canAdd: boolean, isLocked: boolean = false): string {
        const addBtnText: Record<string, string> = {
            parents: strings.relationships.addParent,
            partners: strings.relationships.addPartner,
            children: strings.relationships.addChild,
            siblings: strings.relationships.addSibling
        };

        const relType: Record<string, RelationType> = {
            parents: 'parent',
            partners: 'partner',
            children: 'child',
            siblings: 'sibling'
        };

        // The order of marriages (spec 152 §1): with two marriages or more a number on each, arrows to move it.
        const mo = type === 'partners' ? this.relMarriageOrderView(currentPersonId, isLocked) : null;
        const numbered = !!mo && mo.state.order.length >= 2;

        const items = persons.map(p => {
            let statusHtml = '';
            let unionId: PartnershipId | null = null;
            // The link's reliability: a parent or a partner link that came from a loaded family tree.
            let linkMarkHtml = '';
            if (type === 'parents') linkMarkHtml = this.relationLinkMarkHtml(DataManager.getPerson(currentPersonId)?.importedParents?.[p.id]);
            else if (type === 'partners') linkMarkHtml = this.relationLinkMarkHtml(DataManager.getPartnershipBetween(currentPersonId, p.id)?.importId);
            let partnershipDetailsHtml = '';
            // Parent→child relationship type select (parents/children sections).
            let relTypeHtml = '';
            if ((type === 'parents' || type === 'children') && !isLocked) {
                const childId = type === 'parents' ? currentPersonId : p.id;
                const parentId = type === 'parents' ? p.id : currentPersonId;
                const childPerson = DataManager.getPerson(childId);
                const current = childPerson?.parentRelTypes?.[parentId] ?? 'biological';
                const opt = (v: string, label: string) => `<option value="${v}" ${current === v ? 'selected' : ''}>${label}</option>`;
                relTypeHtml = `
                    <select class="parent-rel-type-select" data-rel-child="${this.escapeHtml(childId)}" data-rel-parent="${this.escapeHtml(parentId)}">
                        ${opt('biological', strings.parentRelType.biological)}
                        ${opt('adoptive', strings.parentRelType.adoptive)}
                        ${opt('step', strings.parentRelType.step)}
                        ${opt('foster', strings.parentRelType.foster)}
                    </select>
                `;
            } else if (type === 'parents' || type === 'children') {
                // A locked person reads the link's kind as text (spec 166 C27); a biological link needs no word.
                const childId = type === 'parents' ? currentPersonId : p.id;
                const parentId = type === 'parents' ? p.id : currentPersonId;
                const kind = DataManager.getPerson(childId)?.parentRelTypes?.[parentId];
                if (kind && kind !== 'biological') relTypeHtml = `<span class="parent-rel-type-text">${this.escapeHtml(strings.parentRelType[kind])}</span>`;
            }
            if (type === 'partners') {
                const partnership = DataManager.getPartnershipBetween(currentPersonId, p.id);
                if (partnership) {
                    unionId = partnership.id;
                    const status = partnership.status || 'married';
                    statusHtml = `
                        <select class="rel-status-select" data-partnership-id="${this.escapeHtml(partnership.id)}">
                            <option value="married" ${status === 'married' ? 'selected' : ''}>${strings.partnershipStatus.married}</option>
                            <option value="partners" ${status === 'partners' ? 'selected' : ''}>${strings.partnershipStatus.partners}</option>
                            <option value="divorced" ${status === 'divorced' ? 'selected' : ''}>${strings.partnershipStatus.divorced}</option>
                            <option value="separated" ${status === 'separated' ? 'selected' : ''}>${strings.partnershipStatus.separated}</option>
                        </select>
                    `;
                    const isMarriedType = status === 'married' || status === 'divorced';
                    const startDateLabel = isMarriedType ? strings.labels.startDateMarried : strings.labels.startDatePartners;
                    const endDateLabel = isMarriedType ? strings.labels.endDateMarried : strings.labels.endDatePartners;
                    // Only show primary checkbox when person has 2+ partnerships
                    const showPrimaryCheckbox = persons.length >= 2;
                    const primaryCheckboxHtml = showPrimaryCheckbox ? `
                        <label class="partnership-primary-label">
                            <input type="checkbox" class="partnership-primary-checkbox"
                                data-partnership-id="${this.escapeHtml(partnership.id)}"
                                data-person-id="${this.escapeHtml(currentPersonId)}"
                                ${partnership.isPrimary ? 'checked' : ''}>
                            ${strings.labels.isPrimary}
                        </label>
                    ` : '';

                    partnershipDetailsHtml = `
                        ${this.partnershipGridHtml(partnership, currentPersonId, startDateLabel, endDateLabel)}
                        ${this.coupleEventsBlockHtml(partnership, this.coupleEventsReadOnly(currentPersonId))}
                        ${primaryCheckboxHtml}
                        <textarea class="partnership-note" data-partnership-id="${this.escapeHtml(partnership.id)}"
                            placeholder="${strings.labels.note}…">${this.escapeHtml(partnership.note || '')}</textarea>
                        <div class="partnership-citations sources-chips"${
                            // Without advanced fields and with nothing cited, only the
                            // quiet "+ source" among the grid's links (B099).
                            citationsShown(partnership)
                                ? '' : ' style="display:none"'}>
                            ${this.partnershipCitationChipsHtml(partnership)}
                            <button type="button" class="partnership-cite-btn" data-partnership-id="${this.escapeHtml(partnership.id)}">${iconSvg('book', { size: 13 })} ${strings.sources.citePartnership}</button>
                        </div>
                        <div class="partnership-witnesses sources-chips">
                            ${(partnership.participants ?? []).map(part => {
                                const linked = part.personId ? DataManager.getPerson(part.personId) : null;
                                const name = linked ? shownNameOrEmpty(linked) : (part.name ?? '');
                                // A witness is the usual role at a wedding; any other says so.
                                const extra = extraParticipantRole(part);
                                const role = part.role === 'witness' ? ''
                                    : `${extra ? strings.events.extraRoles[extra.role] : strings.events.roles[part.role]}: `;
                                const title = [`${role}${name}`, part.note].filter(Boolean).join(' — ');
                                const link = linked ? `${chainLinkSvg({ stroke: 'currentColor', size: 10, strokeWidth: 2 })} ` : '';
                                return `<span class="source-chip${linked ? ' is-linked' : ''}"><button type="button" class="source-chip-label partnership-witness-open" title="${this.escapeHtml(title)}" data-partnership-id="${this.escapeHtml(partnership.id)}">${link}${this.escapeHtml(role + name)}</button><button type="button" class="source-chip-remove partnership-witness-remove" title="${this.escapeHtml(strings.relationships.remove)}" aria-label="${this.escapeHtml(strings.relationships.remove)}" data-partnership-id="${this.escapeHtml(partnership.id)}" data-participant-id="${this.escapeHtml(part.id)}">&times;</button></span>`;
                            }).join('')}
                            <button type="button" class="partnership-witness-btn" data-partnership-id="${this.escapeHtml(partnership.id)}">${strings.relationships.addWitness}</button>
                        </div>
                    `;
                }
            }
            if (numbered && mo && unionId) {
                // Number, icon, name (serif, its whole in the tooltip), the link's mark, the dot of a clash, ↑ ↓,
                // the status, Remove. A "?" stand-in family stands last with no number and no arrows.
                const at = mo.state.order.indexOf(unionId);
                const name = shownNameOrEmpty(p) || '?';
                const standIn = at < 0;
                return `
                <div class="rel-item mo-item" data-mo-id="${this.escapeHtml(unionId)}">
                    <span class="rel-item-name">
                        <span class="mo-n">${standIn ? '' : this.escapeHtml(strings.focus.unionOrdinal(at + 1))}</span>
                        <span class="rel-item-icon">${iconSvg('user', { size: 16 })}</span>
                        <span class="mo-name${standIn ? ' mo-name--none' : ''}" title="${this.escapeHtml(name)}">${this.escapeHtml(name)}</span>${linkMarkHtml}<span class="mo-dot-at">${mo.clash.has(unionId) ? marriageOrderDotHtml() : ''}</span>
                    </span>
                    ${!standIn && mo.canEdit ? marriageOrderMoveHtml(name, at, mo.state.order.length) : ''}
                    ${statusHtml}
                    ${!isLocked ? `<button class="rel-remove-btn" data-rel-type="${relType[type]}" data-rel-id="${this.escapeHtml(p.id)}">
                        ${strings.relationships.remove}
                    </button>` : ''}
                </div>
                ${mo.state.manual && mo.added.has(unionId) ? `<p class="mo-added" role="status">${this.escapeHtml(strings.marriageOrder.added)}</p>` : ''}
                ${partnershipDetailsHtml}
            `;
            }
            return `
                <div class="rel-item">
                    <span class="rel-item-name">
                        <span class="rel-item-icon">${iconSvg('user', { size: 16 })}</span>
                        ${this.escapeHtml(shownNameOrEmpty(p))}${linkMarkHtml}
                    </span>
                    ${statusHtml}
                    ${relTypeHtml}
                    ${!isLocked && (type === 'parents' || type === 'children')
                        ? `<button class="rel-reassign-btn" data-rel-type="${relType[type]}" data-rel-id="${this.escapeHtml(p.id)}" title="${strings.relationships.reassignHeading}">⇄ ${strings.relationships.reassign}</button>`
                        : ''}
                    ${!isLocked ? `<button class="rel-remove-btn" data-rel-type="${relType[type]}" data-rel-id="${this.escapeHtml(p.id)}">
                        ${strings.relationships.remove}
                    </button>` : ''}
                </div>
                ${partnershipDetailsHtml}
            `;
        }).join('');

        if (numbered && mo) {
            return `
            <div class="rel-section mo-sec">
                <div class="mo-head">${this.relMarriageHeadHtml(title, mo)}</div>
                ${marriageOrderNoteHtml(mo.clash.size > 0)}
                ${items}
                ${canAdd && !isLocked ? `<button class="rel-add-btn" data-rel-type="${relType[type]}">${addBtnText[type]}</button>` : ''}
                ${marriageOrderLiveHtml()}
            </div>
        `;
        }
        // Parents: "Move to another couple…" on the right of the heading (spec 178 §15).
        const movePair = type === 'parents' && !isLocked && persons.length > 0
            ? `<button type="button" class="link-button rel-move-pair-btn">${this.escapeHtml(strings.relationships.moveToPair)}</button>` : '';
        return `
            <div class="rel-section">
                ${movePair ? `<div class="rel-sec-head"><div class="rel-section-title">${title}</div>${movePair}</div>`
                    : `<div class="rel-section-title">${title}</div>`}
                ${items || `<div style="color: var(--text-light); font-size: 13px; padding: 8px 0;">—</div>`}
                ${canAdd && !isLocked ? `<button class="rel-add-btn" data-rel-type="${relType[type]}">${addBtnText[type]}</button>` : ''}
            </div>
        `;
    },

    /** The dates of the panel's unions as typed and not saved yet (the clash and "By dates" count them). */
    relMarriageOverrides(): MarriageDateOverrides {
        const overrides: Record<string, { startDate?: string; endDate?: string }> = {};
        for (const [uid, changes] of this.pendingPartnershipChanges) {
            if (changes.startDate === undefined && changes.endDate === undefined) continue;
            overrides[uid] = {
                ...(changes.startDate !== undefined ? { startDate: changes.startDate } : {}),
                ...(changes.endDate !== undefined ? { endDate: changes.endDate } : {}),
            };
        }
        return overrides as MarriageDateOverrides;
    },

    /** The order of marriages the panel shows (spec 152 §1): the session's, else as stored. */
    relMarriageState(personId: PersonId): MarriageOrderState {
        return marriageOrderShown(DataManager.getData(), personId, this.pendingMarriageOrder, this.pendingMarriageManual,
            this.relMarriageOverrides());
    },

    /** The person's unions as the Partners section lists them: the marriages in the shown order, the stand-in families last. */
    relPartnerUnions(personId: PersonId): PartnershipId[] {
        const order = this.relMarriageState(personId).order;
        const inOrder = new Set(order);
        return [...order, ...marriageOrder(DataManager.getData(), personId, { standIns: 'last' }).filter(id => !inOrder.has(id))];
    },

    /** What the Partners section draws of the order: its state, the unions of a clash, editable, the unions added in the session. */
    relMarriageOrderView(personId: PersonId, isLocked: boolean): {
        state: MarriageOrderState; clash: Set<PartnershipId>; canEdit: boolean; added: Set<PartnershipId>;
    } {
        const state = this.relMarriageState(personId);
        const start = this.relSessionUnions;
        return {
            state,
            clash: clashingUnions(DataManager.getData(), personId, state, this.relMarriageOverrides()),
            canEdit: !isLocked && !DataManager.isReadOnly(),
            added: new Set(start ? state.order.filter(id => !start.has(id)) : []),
        };
    },

    /** The head of the Partners section with two marriages or more: the title, the state and, set by hand, "By dates". */
    relMarriageHeadHtml(title: string, mo: { state: MarriageOrderState; canEdit: boolean }): string {
        return `<div class="rel-section-title">${title}</div>${marriageOrderStateHtml(mo.state.manual, mo.canEdit)}`;
    },

    /**
     * Draw the Partners section's order anew without drawing the section
     * (spec 152 §1): the rows moved into the order (what is typed in them
     * stays), the numbers, the end arrows, the dots, the state and the note.
     * `marksOnly` (a date typed): by dates nothing moves under the cursor.
     */
    syncRelMarriageOrder(marksOnly = false): void {
        const personId = this.relationshipsPanelPersonId;
        const section = document.querySelector<HTMLElement>('#relationships-content .rel-section.mo-sec');
        if (!personId || !section) return;
        const mo = this.relMarriageOrderView(personId, DataManager.isPersonLocked(personId));
        if (marksOnly && !mo.state.manual) return;
        arrangeMarriageRows(section, mo.state.order, mo.clash);
        const head = section.querySelector<HTMLElement>('.mo-head');
        const title = head?.querySelector('.rel-section-title')?.innerHTML ?? strings.relationships.partners;
        if (head) head.innerHTML = this.relMarriageHeadHtml(title, mo);
        section.querySelector('.mo-note')?.remove();
        head?.insertAdjacentHTML('afterend', marriageOrderNoteHtml(mo.clash.size > 0));
        if (!mo.state.manual) section.querySelectorAll('.mo-added').forEach(el => el.remove());
    },

    /** ↑ / ↓ on a union of the Partners section: the order set by hand in the session, the focus kept (spec 152 §1). */
    moveRelMarriage(unionId: PartnershipId, dir: MarriageOrderDir): void {
        const personId = this.relationshipsPanelPersonId;
        const content = document.getElementById('relationships-content');
        if (!personId || !content || DataManager.isPersonLocked(personId) || DataManager.isReadOnly()) return;
        const next = moveInOrder(this.relMarriageState(personId).order, unionId, dir);
        this.pendingMarriageOrder = next;
        this.pendingMarriageManual = true;
        this.syncRelMarriageOrder();
        const union = DataManager.getPartnership(unionId);
        const partner = union ? DataManager.getPerson(union.person1Id === personId ? union.person2Id : union.person1Id) : null;
        const section = content.querySelector<HTMLElement>('.rel-section.mo-sec') ?? content;
        afterMarriageOrderMove(section, unionId, dir, (partner && shownNameOrEmpty(partner)) || '?', next.indexOf(unionId) + 1, next.length);
    },

    /** "By dates" (spec 152 §3): the session back to the order by dates, the focus on the state. */
    relMarriageByDates(): void {
        const personId = this.relationshipsPanelPersonId;
        if (!personId) return;
        this.pendingMarriageManual = false;
        this.pendingMarriageOrder = null;
        this.syncRelMarriageOrder();
        const section = document.querySelector<HTMLElement>('#relationships-content .rel-section.mo-sec');
        if (section) afterMarriageOrderByDates(section);
    },

    /** The session's order of marriages forgotten (open, close, Save). */
    resetRelMarriageOrder(): void {
        this.pendingMarriageOrder = null;
        this.pendingMarriageManual = null;
        this.relSessionUnions = null;
    },

    /**
     * "I linked them to the wrong person": pick a different parent for the
     * link, nothing retyped. A 'parent' row moves THIS person's parent link;
     * a 'child' row moves that child away from this person.
     */
    openReassignPicker(personId: PersonId, relatedId: PersonId, relType: 'parent' | 'child'): void {
        const childId = relType === 'parent' ? personId : relatedId;
        const oldParentId = relType === 'parent' ? relatedId : personId;
        const child = DataManager.getPerson(childId);
        const oldParent = DataManager.getPerson(oldParentId);
        if (!child || !oldParent) return;
        const name = (p: Person) => shownName(p);

        document.getElementById('reassign-modal')?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = 'reassign-modal';
        overlay.innerHTML = `
            <div class="modal reassign-modal modal--sm" role="dialog" data-dialog-kind="picker" aria-modal="true">
                <div class="modal-header">
                    <h2>${strings.relationships.reassignHeading}</h2>
                    <button class="close-btn" id="reassign-close" aria-label="${strings.buttons.close}">&times;</button>
                </div>
                <p class="reassign-hint">${this.escapeHtml(strings.relationships.reassignHint(name(child), name(oldParent)))}</p>
                <div id="reassign-picker"></div>
                <div class="buttons">
                    <button type="button" class="secondary" id="reassign-cancel" data-dismiss>${strings.buttons.cancel}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        const close = (): void => overlay.remove();
        overlay.onclick = (e) => { if (e.target === overlay) close(); };
        (overlay.querySelector('#reassign-close') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('#reassign-cancel') as HTMLButtonElement).onclick = close;

        // Only valid new parents are offered: not the child, not its current
        // parents, and nobody from the child's own descendants (a cycle).
        const excluded = new Set<PersonId>([childId, ...child.parentIds]);
        const stack: PersonId[] = [childId];
        while (stack.length > 0) {
            const cur = DataManager.getPerson(stack.pop()!);
            for (const ch of cur?.childIds ?? []) {
                if (!excluded.has(ch)) { excluded.add(ch); stack.push(ch); }
            }
        }
        const persons = DataManager.getAllPersons().filter(p => !excluded.has(p.id as PersonId));
        // The groups (spec 178 §15), worked out once now: the other parent's partners, a fitting age, the others,
        // born after the child last and dimmed.
        const grouping = reassignGrouping(DataManager.getData(), childId, oldParentId, persons);
        const G = strings.relationships.reassignGroups;
        const order = REASSIGN_GROUPS;
        new PersonPicker({
            containerId: 'reassign-picker',
            persons,
            scope: dialogScopeSource(() => childId),
            groups: {
                labels: order.map(g => g === 'bornAfter' ? G.other : G[g]),
                of: (p) => order.indexOf(grouping.groupOf(p.id)),
                note: (p) => {
                    const g = grouping.groupOf(p.id);
                    if (g === 'bornAfter') return G.bornAfter;
                    const m = grouping.marriedTo.get(p.id);
                    const partner = m ? DataManager.getPerson(m.partnerId) : null;
                    return m && partner ? G.marriedTo(name(partner), m.year !== null ? String(m.year) : '') : '';
                },
                muted: order.indexOf('bornAfter'),
            },
            onSelect: (newParentId) => {
                close();
                const newParent = DataManager.getPerson(newParentId);
                const done = DataManager.reassignParentChild(childId, oldParentId, newParentId);
                TreeRenderer.render();
                this.refreshSearch();
                const text = done ? strings.relationships.reassignDone(name(child), newParent ? name(newParent) : '?')
                    : strings.relationships.reassignFailed;
                // Said in the dialog, not in a toast under it (spec 178 §15).
                if (this.relationshipsPanelPersonId) {
                    this.refreshRelationshipsPanel();
                    this.setRelationshipsNote(text);
                } else this.showToast(text);
            },
        });
    },

    /**
     * "Move to another couple…" (spec 178 §15): the couples nearby (the
     * parents' other unions, their siblings' and the grandparents') and the
     * others, worked out once on opening; a search narrows them. Move unlinks
     * the child from its parents and links it to both of the couple, one
     * undo step; the result is said in the Relationships dialog.
     */
    openMovePairPicker(childId: PersonId): void {
        const child = DataManager.getPerson(childId);
        if (!child) return;
        const M = strings.relationships.movePair;
        const data = DataManager.getData();
        const couples = moveCoupleOptions(data, childId, p => shownName(p), id => DataManager.isPersonLocked(id));
        const nameOf = (id: PersonId): string => {
            const p = DataManager.getPerson(id);
            return (p && shownName(p)) || '?';
        };
        const year = shownYear(child.birthDate);
        const childLabel = `${shownName(child) || '?'}${year ? ` (*${year})` : ''}`;
        const fromIds = couples.parents;
        const nowText = fromIds.length >= 2 ? M.now(childLabel, nameOf(fromIds[0]), nameOf(fromIds[1]))
            : fromIds.length === 1 ? M.nowOne(childLabel, nameOf(fromIds[0])) : '';
        const esc = (t: string): string => this.escapeHtml(t);
        const total = couples.near.length + couples.other.length;

        document.getElementById('move-pair-modal')?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = 'move-pair-modal';
        overlay.innerHTML = `
            <div class="modal move-pair-modal modal--md" role="dialog" data-dialog-kind="picker" aria-modal="true" aria-labelledby="move-pair-title">
                <div class="modal-header">
                    <h2 id="move-pair-title">${esc(M.title)}</h2>
                    <button class="close-btn" id="move-pair-close" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                ${nowText ? `<p class="reassign-hint move-pair-now">${esc(nowText)}</p>` : ''}
                ${total ? `<input type="search" class="move-pair-q" autocomplete="off" spellcheck="false" autocapitalize="off"
                    enterkeyhint="search" placeholder="${esc(M.search)}" aria-label="${esc(M.search)}">` : ''}
                <div class="move-pair-list" role="listbox" aria-label="${esc(M.title)}"></div>
                <div class="buttons">
                    <button type="button" class="secondary" id="move-pair-cancel" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary" id="move-pair-go" disabled>${esc(M.move)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        const close = (): void => overlay.remove();
        overlay.onclick = (e) => { if (e.target === overlay) close(); };
        (overlay.querySelector('#move-pair-close') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('#move-pair-cancel') as HTMLButtonElement).onclick = close;
        const list = overlay.querySelector('.move-pair-list') as HTMLElement;
        const q = overlay.querySelector('.move-pair-q') as HTMLInputElement | null;
        const go = overlay.querySelector('#move-pair-go') as HTMLButtonElement;
        let picked: PartnershipId | null = null;
        // A long tree: the first rows of Other couples, the search narrows the rest.
        const OTHER_SHOWN = 200;
        const row = (c: CoupleOption): string => {
            const meta = M.meta(c.year !== null ? String(c.year) : '', c.children);
            const on = c.id === picked;
            return `<button type="button" class="move-pair-row sel-opt" data-sel-form="row" role="option" aria-selected="${on}"
                data-union="${esc(c.id)}" aria-label="${esc(`${c.label} · ${meta}`)}">
                <span class="move-pair-names" title="${esc(c.label)}">${esc(c.label)}</span>
                <span class="move-pair-meta">${esc(meta)}</span></button>`;
        };
        const draw = (): void => {
            if (!total) { list.innerHTML = `<p class="move-pair-empty">${esc(M.none)}</p>`; return; }
            const query = q?.value ?? '';
            const near = filterCouples(couples.near, query);
            const other = filterCouples(couples.other, query);
            if (!near.length && !other.length) {
                list.innerHTML = `<p class="move-pair-empty">${esc(M.noMatch)}</p>`;
                return;
            }
            const section = (label: string): string => `<div class="source-picker-section" role="presentation">${esc(label)}</div>`;
            list.innerHTML = (near.length ? section(M.near) + near.map(row).join('') : '')
                + (other.length ? section(M.other) + other.slice(0, OTHER_SHOWN).map(row).join('') : '')
                + (other.length > OTHER_SHOWN ? `<p class="move-pair-more">${esc(M.more(other.length - OTHER_SHOWN))}</p>` : '');
        };
        draw();
        q?.addEventListener('input', draw);
        const rows = (): HTMLElement[] => [...list.querySelectorAll<HTMLElement>('.move-pair-row')];
        list.addEventListener('click', (e) => {
            const r = (e.target as HTMLElement).closest<HTMLElement>('.move-pair-row');
            if (!r) return;
            picked = r.dataset.union as PartnershipId;
            for (const el of rows()) el.setAttribute('aria-selected', String(el === r));
            go.disabled = false;
        });
        // The arrows walk the rows; ↓ from the search goes to the first one.
        list.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const all = rows();
            const at = all.indexOf(document.activeElement as HTMLElement);
            const next = e.key === 'ArrowDown' ? at + 1 : at - 1;
            e.preventDefault();
            if (next < 0) q?.focus();
            else all[Math.min(next, all.length - 1)]?.focus();
        });
        q?.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowDown') return;
            e.preventDefault();
            rows()[0]?.focus();
        });
        go.onclick = () => {
            if (!picked) return;
            const c = [...couples.near, ...couples.other].find(x => x.id === picked);
            close();
            const from = fromIds.map(nameOf).join(' + ') || '?';
            const done = DataManager.moveChildToCouple(childId, picked);
            TreeRenderer.render();
            this.refreshSearch();
            const text = done && c ? M.done(shownName(child) || '?', from, c.label) : M.failed;
            if (this.relationshipsPanelPersonId) {
                this.refreshRelationshipsPanel();
                this.setRelationshipsNote(text);
            } else this.showToast(text);
        };
        (q ?? go).focus();
    },

    /** What the dialog just did, said in it above its buttons ('' hides it). */
    setRelationshipsNote(text: string): void {
        const note = document.getElementById('relationships-note');
        if (!note) return;
        note.textContent = text;
        note.hidden = !text;
    },

    async removeRelationship(personId: PersonId, relatedId: PersonId, type: 'parent' | 'partner' | 'child' | 'sibling'): Promise<void> {
        // A locked person's links cannot change — say so instead of silently
        // doing nothing (the data layer refuses the removal).
        const involved: PersonId[] = [personId, relatedId];
        if (type === 'sibling') {
            const sib = DataManager.getPerson(relatedId);
            for (const par of DataManager.getPerson(personId)?.parentIds ?? []) {
                if (sib?.parentIds.includes(par)) involved.push(par);
            }
        }
        if (involved.some(id => DataManager.isPersonLocked(id))) {
            this.setRelationshipsNote(strings.relationships.removeLocked);
            return;
        }
        switch (type) {
            case 'parent':
                DataManager.removeParentChild(relatedId, personId);
                break;
            case 'partner': {
                // A couple with a photo asks first: the photo goes with the
                // union, the portraits cut from it stay (spec 107, 10d). One
                // without a photo goes at once, as before (undo brings it back).
                const union = DataManager.getPartnershipBetween(personId, relatedId);
                // The couple's children keep both parents (UX review 1210, O4): said with the removal.
                const children = (union?.childIds ?? []).filter(id => DataManager.getPerson(id)).length;
                const childrenStay = children > 0 ? strings.relationships.unionChildrenStay(children) : '';
                if (union?.photo) {
                    const d = strings.danger;
                    const name = (id: PersonId): string => {
                        const p = DataManager.getPerson(id);
                        return (p && shownNameOrEmpty(p)) || strings.addChild.unknownPerson;
                    };
                    const confirmed = await this.showConfirm(d.undoHint, d.deleteUnionTitle(name(personId), name(relatedId)), {
                        confirmLabel: d.deleteUnion, variant: 'danger',
                        note: { text: [d.deleteUnionPhotoNote, childrenStay].filter(Boolean).join(' ') },
                    });
                    if (!confirmed) return;
                    DataManager.removePartnership(personId, relatedId);
                    break;
                }
                if (DataManager.removePartnership(personId, relatedId) && childrenStay) this.setRelationshipsNote(childrenStay);
                break;
            }
            case 'child':
                DataManager.removeParentChild(personId, relatedId);
                break;
            case 'sibling': {
                // For siblings, we need to remove from common parents
                // This is tricky - we remove the sibling from all shared parents
                const person = DataManager.getPerson(personId);
                const sibling = DataManager.getPerson(relatedId);
                if (person && sibling) {
                    // One removal for the user, one undo step.
                    DataManager.runBatch(null, () => {
                        for (const parentId of [...person.parentIds]) {
                            if (sibling.parentIds.includes(parentId)) {
                                DataManager.removeParentChild(parentId, relatedId);
                            }
                        }
                    });
                }
                break;
            }
        }

        TreeRenderer.render();
        this.refreshSearch();

        // Check if the removed person is now an orphan (no relationships left)
        const removedPerson = DataManager.getPerson(relatedId);
        if (removedPerson && this.isOrphan(removedPerson)) {
            const name = shownNameOrEmpty(removedPerson);
            // Hide relationships panel temporarily for confirm dialog
            this.closeDialogById('relationships-modal');
            // Setup stack: relationships-modal is parent of confirmation
            const savedStack = [...this.dialogStack];
            this.clearDialogStack();
            this.pushDialog('relationships-modal');

            const shouldDelete = await this.confirmDeletePersonDialog(
                relatedId,
                strings.danger.orphanMessage(name),
                strings.relationships.orphanKeep,
            );

            if (shouldDelete) {
                DataManager.deletePerson(relatedId);
                TreeRenderer.render();
                this.refreshSearch();
            }

            // Restore stack and reopen relationships panel
            this.dialogStack = savedStack;
            this.openDialogById('relationships-modal');
        }

        // Refresh the panel (preserving pending changes for other partnerships)
        if (this.relationshipsPanelPersonId) {
            this.refreshRelationshipsPanel();
        }
    },

    /**
     * Check if a person has no remaining relationships (orphan)
     */
    isOrphan(person: Person): boolean {
        return person.parentIds.length === 0
            && person.childIds.length === 0
            && person.partnerships.length === 0;
    },

    /**
     * Helper to set pending partnership change (merges with existing pending changes)
     */
    setPartnershipUpdates(partnershipId: PartnershipId, changes: PartnershipUpdates): void {
        const existing = this.pendingPartnershipChanges.get(partnershipId) || {};
        // Ages are per partner: one partner's edit must not drop the other's.
        const ages = changes.ages ? { ...(existing.ages ?? {}), ...changes.ages } : existing.ages;
        this.pendingPartnershipChanges.set(partnershipId, { ...existing, ...changes, ...(ages ? { ages } : {}) });
    },

    /**
     * Save all pending relationship changes
     */
    saveRelationships(): void {
        // A wedding or divorce date the app cannot read keeps the dialog
        // open, the focus in the field with its sentence, as in every other
        // editor (spec 178 K6, §11): saving would drop what was typed.
        if (focusFirstInvalidDate(document.getElementById('relationships-modal'))) return;
        // Batch multiple partnership updates into one log entry
        if (this.pendingPartnershipChanges.size > 1) {
            AuditLogManager.beginBatch();
        }

        // Apply all pending partnership changes — one Save, one undo step.
        // The order of marriages goes last: moved on its own, the step is named after it (spec 152 §3).
        const orderPersonId = this.relationshipsPanelPersonId;
        DataManager.runBatch(null, () => {
            for (const [partnershipId, changes] of this.pendingPartnershipChanges) {
                DataManager.updatePartnership(partnershipId, changes);
            }
            if (orderPersonId) saveMarriageOrder(orderPersonId, this.pendingMarriageOrder, this.pendingMarriageManual);
        });
        this.resetRelMarriageOrder();

        if (this.pendingPartnershipChanges.size > 1) {
            const treeId = DataManager.getCurrentTreeId();
            AuditLogManager.endBatch(treeId, 'partnership.update',
                strings.auditLog.updatedPartnership('…', '…'));
        }

        // Clear pending changes
        this.pendingPartnershipChanges.clear();

        // Keep everything done in the dialog: ONE undo step, one save.
        if (this.relSessionOwned) {
            this.relSessionOwned = false;
            DataManager.commitEditSession(null);
        }
        // A couple's photo set or removed here: one on its way no longer comes over it (spec 116 I2).
        for (const key of this.relPhotoDrops) imageLoads.drop(key);
        this.relPhotoDrops.clear();

        // Re-render tree
        TreeRenderer.render();

        // Close panel and return to parent dialog via stack
        this.closeRelationshipsPanel();
    },

    /** Open the panel's DataManager edit session (see beginEditSession). */
    beginRelationshipsSession(): void {
        if (this.relSessionOwned) DataManager.rollbackEditSession();
        this.relPhotoDrops.clear();
        this.resetRelMarriageOrder();
        this.relSessionOwned = DataManager.beginEditSession();
        if (this.relSessionListener) return;
        this.relSessionListener = true;
        // The data was replaced under the panel (tree switch, restore, ...):
        // the data layer already dropped the session, so the panel goes too.
        window.addEventListener('strom:data-changed', () => {
            if (this.relSessionOwned && !DataManager.isEditSessionActive()) {
                this.relSessionOwned = false;
                this.pendingPartnershipChanges.clear();
                this.resetRelMarriageOrder();
                this.closeRelationshipsPanel();
            }
        });
        // Safety net: some flow closed every dialog without going through the
        // panel (e.g. "go to person" from a suggestion) — never leave the
        // session open behind a closed panel.
        onAllDialogsClosed(() => {
            if (!this.relSessionOwned) return;
            this.pendingPartnershipChanges.clear();
            this.resetRelMarriageOrder();
            this.relationshipsPanelPersonId = null;
            this.returnToEditPersonId = null;
            const idx = this.dialogStack.indexOf('relationships-modal');
            if (idx !== -1) this.dialogStack.splice(idx, 1);
            this.endRelationshipsSession();
        });
    },

    /** Discard the session's changes (no-op when nothing was changed). */
    endRelationshipsSession(): void {
        // Leaving without Save: a photo on its way still comes (spec 116 I2).
        this.relPhotoDrops.clear();
        if (!this.relSessionOwned) return;
        this.relSessionOwned = false;
        if (DataManager.rollbackEditSession()) {
            TreeRenderer.render();
            this.refreshSearch();
        }
    },

    /** Unsaved = a pending form change OR an immediate operation since open. */
    hasRelationshipsChanges(): boolean {
        const personId = this.relationshipsPanelPersonId;
        return this.pendingPartnershipChanges.size > 0
            || (this.relSessionOwned && DataManager.editSessionHasChanges())
            || (!!personId && marriageOrderChange(DataManager.getData(), personId, this.pendingMarriageOrder, this.pendingMarriageManual) !== null);
    },

    /**
     * Cancel relationship editing - check for unsaved changes first
     */
    cancelRelationshipsPanel(): void {
        if (this.hasRelationshipsChanges()) {
            this.showUnsavedChangesDialog();
            return;
        }
        // No pending changes - close normally
        this.pendingPartnershipChanges.clear();
        this.closeRelationshipsPanel();
    },

    /**
     * Show unsaved changes confirmation dialog
     */
    showUnsavedChangesDialog(): void {
        const modal = document.getElementById('confirmation-modal');
        const titleEl = document.getElementById('confirm-title');
        const messageEl = document.getElementById('confirm-message');
        const buttonsEl = document.getElementById('confirm-buttons');
        const optionsEl = document.getElementById('confirm-options');

        if (!modal || !titleEl || !messageEl || !buttonsEl) return;

        // Set dialog type class
        modal.className = 'modal-overlay dialog-warning';
        // Not a promise dialog — drop any stale Escape handler of one.
        this.confirmEscape = null;

        titleEl.innerHTML = `<span class="dialog-dot"></span>${strings.relationships.unsavedTitle}`;
        messageEl.textContent = strings.relationships.unsavedMessage;

        // Hide options
        if (optionsEl) optionsEl.innerHTML = '';

        // Three buttons: Save & Close | Discard | Stay
        buttonsEl.innerHTML = `
            <button class="secondary" id="confirm-stay-btn">${strings.relationships.unsavedStay}</button>
            <button class="secondary" id="confirm-discard-btn">${strings.relationships.unsavedDiscard}</button>
            <button class="primary" id="confirm-save-btn">${strings.relationships.unsavedSave}</button>
        `;

        const stayBtn = document.getElementById('confirm-stay-btn');
        const discardBtn = document.getElementById('confirm-discard-btn');
        const saveBtn = document.getElementById('confirm-save-btn');

        const closeConfirm = () => {
            modal.classList.remove('active');
        };

        if (stayBtn) {
            stayBtn.onclick = () => {
                closeConfirm();
                // Stay on relationships panel - do nothing
            };
        }

        if (discardBtn) {
            discardBtn.onclick = () => {
                closeConfirm();
                this.pendingPartnershipChanges.clear();
                this.closeRelationshipsPanel();
            };
        }

        if (saveBtn) {
            saveBtn.onclick = () => {
                closeConfirm();
                this.saveRelationships();
            };
        }

        // Overlay click = stay
        modal.onclick = (e) => {
            if (e.target === modal) {
                closeConfirm();
            }
        };

        modal.classList.add('active');
    },

    closeRelationshipsPanel(): void {
        document.getElementById('relationships-modal')?.classList.remove('active');
        this.resetRelMarriageOrder();
        // Closing without Save discards the staged session (after Save it is
        // already committed and this is a no-op).
        this.endRelationshipsSession();

        // Check if we should return to edit person dialog
        const returnToId = this.returnToEditPersonId;

        this.relationshipsPanelPersonId = null;
        this.returnToEditPersonId = null;
        // A phone's expanded couple-event lists start collapsed next time.
        this.expandedCoupleEvents.clear();

        // Return to parent dialog via stack
        // Remove relationships-modal from stack
        const relIdx = this.dialogStack.indexOf('relationships-modal');
        if (relIdx !== -1) {
            this.dialogStack.splice(relIdx, 1);
        }

        // If there's a parent dialog in the stack (person-modal), open it
        if (this.dialogStack.length > 0) {
            const parentDialog = this.dialogStack[this.dialogStack.length - 1];
            if (returnToId && parentDialog === 'person-modal') {
                this.openDialogById(parentDialog);
            } else {
                this.openDialogById(parentDialog);
            }
            this.dialogStack = [];
        } else if (returnToId) {
            // Fallback: reopen edit dialog if we came from there
            this.showEditPersonModal(returnToId);
        }
    },

    /**
     * Refresh relationships panel after structural change, preserving pending changes
     */
    refreshRelationshipsPanel(): void {
        if (!this.relationshipsPanelPersonId) return;

        const savedPending = new Map(this.pendingPartnershipChanges);
        const returnToEdit = this.returnToEditPersonId !== null;
        const personId = this.relationshipsPanelPersonId;

        // Rebuild panel content (preservePending=true to not clear pending map)
        this.showRelationshipsPanel(personId, returnToEdit, true);

        // Restore pending changes and apply values back to form elements
        for (const [partnershipId, changes] of savedPending) {
            this.pendingPartnershipChanges.set(partnershipId, changes);
            this.applyPendingToForm(partnershipId, changes);
        }
    },

    /**
     * Apply pending partnership changes back to form elements after a refresh
     */
    applyPendingToForm(partnershipId: PartnershipId, changes: PartnershipUpdates): void {
        const content = document.getElementById('relationships-content');
        if (!content) return;

        if (changes.status !== undefined) {
            const select = content.querySelector(`.rel-status-select[data-partnership-id="${partnershipId}"]`) as HTMLSelectElement;
            if (select) select.value = changes.status;
        }
        if (changes.startDate !== undefined) {
            const input = content.querySelector(`.partnership-start-date[data-partnership-id="${partnershipId}"]`) as HTMLInputElement;
            if (input) input.value = formatDateForInput(changes.startDate);
        }
        if (changes.startPlace !== undefined) {
            const input = content.querySelector(`.partnership-start-place[data-partnership-id="${partnershipId}"]`) as HTMLInputElement;
            if (input) input.value = changes.startPlace;
        }
        if (changes.endDate !== undefined) {
            const input = content.querySelector(`.partnership-end-date[data-partnership-id="${partnershipId}"]`) as HTMLInputElement;
            if (input) input.value = formatDateForInput(changes.endDate);
        }
        if (changes.note !== undefined) {
            const textarea = content.querySelector(`.partnership-note[data-partnership-id="${partnershipId}"]`) as HTMLTextAreaElement;
            if (textarea) textarea.value = changes.note;
        }
        if (changes.isPrimary !== undefined) {
            const checkbox = content.querySelector(`.partnership-primary-checkbox[data-partnership-id="${partnershipId}"]`) as HTMLInputElement;
            if (checkbox) checkbox.checked = changes.isPrimary;
        }
        const grid = content.querySelector<HTMLElement>(`.partnership-grid[data-partnership-id="${CSS.escape(partnershipId)}"]`);
        if (!grid) return;
        const set = (sel: string, value: string | undefined) => {
            const input = grid.querySelector<HTMLInputElement>(sel);
            if (input && value !== undefined) input.value = value;
        };
        set('.partnership-end-place', changes.endPlace);
        set('.partnership-address', changes.address);
        for (const [pid, age] of Object.entries(changes.ages ?? {})) {
            set(`.partnership-age[data-person-id="${CSS.escape(pid)}"]`, age);
        }
        this.syncPartnershipGrid(grid, changes.status ?? this.partnershipGridStatus(grid), true);
        this.updatePartnershipAgeChecks(partnershipId);
    },
});
