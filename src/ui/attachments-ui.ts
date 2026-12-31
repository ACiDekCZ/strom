/**
 * Attachments UI for the person modal: the file picker + list, inline notes,
 * a fullscreen image preview, and opening PDFs in a new tab. Each mutation goes
 * straight through DataManager (its own undoable action).
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { isPendingImageUrl } from '../research-image-refs.js';
import { imgSrcAttr } from '../image-src.js';
import { openPdfValue } from './image-file.js';
import { researchActionLabel, researchMarkFlags } from './research-open-mark.js';
import { researchLinkMark } from '../research-link.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { Attachment, PersonId } from '../types.js';
import { strings } from '../strings.js';
import { dataUrlByteSize } from '../photo.js';
import { MaterialCaps, attachmentItem, isPortraitCandidate, materialDate, personMaterials, cachedMaterialList } from '../materials.js';
import { researchPersonRef } from '../research-link.js';
import { mediaUseLabel, mediaUses } from '../media-uses.js';
import { canEditPortrait } from './portrait-actions-ui.js';
import { ORIGINAL_ONLY_DATA_URL } from '../validation.js';
import {
    compressImageAttachment, readFileAsDataUrl, personMedia,
    MAX_PDF_BYTES, ATTACHMENT_IMAGE_TYPES, kindFromFile,
} from '../attachments.js';
import { MaterialDetails, materialDetailsFields, detailsKeys } from './material-details-ui.js';
import { uiModule } from './module.js';
import { openImageViewer, ViewerOriginal } from './image-viewer.js';
import { runBusy, activatedElement, BUSY_TIMEOUTS } from './busy.js';
import { emptyStateHtml } from './empty-state.js';

import { iconSvg } from '../icons.js';
import { imageLoads } from '../image-loads.js';
import { mediaPersonIds, personMedia as shownPersonMedia } from '../media.js';
import { shownName } from '../person-name.js';
import { standInState, waitingTileHtml } from './image-slot.js';

/** What the tree takes by itself, as the file picker is told. */
const TREE_FILES = [...ATTACHMENT_IMAGE_TYPES, 'application/pdf'].join(',');

/** Kinds the app cannot preview: only the original, for a research that takes it. */
const ORIGINAL_ONLY_TYPES = ['image/tiff', 'image/heic', 'image/heif'];

function needsOriginalOnly(file: File): boolean {
    return ORIGINAL_ONLY_TYPES.includes(file.type) || /\.(tiff?|heic|heif)$/i.test(file.name)
        || (file.type === 'application/pdf' && file.size > MAX_PDF_BYTES);
}

/** The type's type-tile letters: TIFF, HEIC, PDF. */
function originalTypeLetters(name: string, mime: string): string {
    const ext = /\.([^.]+)$/.exec(name)?.[1];
    const fromMime = mime.split('/')[1] ?? '';
    return (ext ?? fromMime ?? '?').replace(/^tif$/i, 'tiff').slice(0, 4).toUpperCase();
}

function originalMimeOf(name: string): string {
    const ext = (/\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase();
    return ({ tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf' } as Record<string, string>)[ext]
        ?? 'application/octet-stream';
}

/** From this size a file for a research shows "Preparing the original…" while it is read. */
const PREPARING_MIN_BYTES = 4 * 1024 * 1024;
function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Human-readable byte size (kB / MB). */
export function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

function isImage(att: Attachment): boolean {
    return att.mimeType.startsWith('image/');
}

/**
 * Capture-phase Escape handler for the fullscreen image preview. Registered
 * only while the overlay is open so that Escape closes ONLY the preview and
 * never falls through to close the underlying edit modal. Kept at module scope
 * so it can be removed on close (no leaks / double-handling).
 */

/** Convert a data URL to a Blob (for opening PDFs via an object URL). */
/** No research: the menu offers the tree's own actions only. */
const NO_CAPS: MaterialCaps = { list: false, assign: false, thumb: false, bridgeUp: false, links: false, edit: false, uses: false, sort: false, sortRun: false, sourceOf: false, left: false, sameAs: false, delete: false, mediaApp: false };

/** The row's name: the title (the whole of it on hover), else the file's name (spec 102 §2). */
function attachmentNameHtml(att: Attachment, esc: (t: string) => string): string {
    const title = att.title?.trim();
    return title ? `<span class="attachment-name" title="${esc(title)}">${esc(title)}</span>` : `<span class="attachment-name">${esc(att.name)}</span>`;
}

/** The row's line under the name: file · kind · date · size (the file only under a title). */
function attachmentMeta(att: Attachment, size: string): string {
    return [
        att.title?.trim() ? att.name : '',
        att.kind ? strings.materials.kind[att.kind] : '',
        att.date ? materialDate(att.date) : '',
        size,
    ].filter(Boolean).join(' · ');
}

/**
 * The attachment row opened after its file was added (spec 178 §13): the
 * details form under the row's head, kept as it is (typed text, focus)
 * while the list is drawn again; the other files added at once wait their
 * turn and open after Done or Skip.
 */
interface OpenAttachmentRow {
    personId: PersonId;
    id: string;
    panel: HTMLElement;
    /** "Who is in the photo?" of a picture (spec 178 §14), drawn again with the list. */
    who: HTMLElement | null;
}
let openRow: OpenAttachmentRow | null = null;
let rowQueue: { personId: PersonId; id: string }[] = [];

/** The row's ⋯ (not on a phone, whose row keeps its own buttons). */
function attachmentMoreHtml(att: Attachment, esc: (t: string) => string): string {
    const label = strings.materials.moreActions;
    return `<button type="button" class="attachment-more" aria-haspopup="menu" aria-label="${esc(label)}" title="${esc(label)}" data-attachment-id="${esc(att.id)}">⋯</button>`;
}

export const attachmentsMethods = uiModule({
    /** The edited person's files in the Materials window, by person (spec 102 §1). */
    openPersonMaterialsWindow(): void {
        if (!this.currentId) return;
        this.openMaterials({ person: this.currentId, group: 'added' });
    },

    /** Render the attachments list + total for the currently edited person. */
    renderAttachmentsList(): void {
        const container = document.getElementById('attachments-list');
        const totalEl = document.getElementById('attachments-total');
        if (!container || !this.currentId) return;
        const person = DataManager.getPerson(this.currentId);
        if (!person) return;
        // The person's files changed: "Portrait from a photo…" offers what is there now.
        this.updatePortraitOffer();

        // The files still on their way after the tree are the person's too: their rows wait (spec 116 §5).
        const attachments = shownPersonMedia(imageLoads.view(DataManager.getData()), person.id);
        const locked = DataManager.isPersonLocked(this.currentId);
        // The opened row of another person's dialog (closed meanwhile) goes; its form keeps focus across a redraw.
        if (openRow && openRow.personId !== person.id) this.resetAttachmentRows();
        const focused = openRow && openRow.panel.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        // The attachment the portrait is cut from: its tag, and no "As portrait…" (spec 107 §4).
        const sourceId = this.portraitSourceAttachmentShown(person);
        const canPortrait = canEditPortrait(this.currentId);

        if (attachments.length === 0) {
            // Compact empty state: the "Add attachment" button sits right below.
            // Right after "Save and continue" there is nothing to say yet: only the button (spec 200 §3).
            container.innerHTML = this.continuedNew?.id === this.currentId ? '' : emptyStateHtml({
                title: strings.emptyStates.attachmentsTitle,
                text: strings.emptyStates.attachmentsText,
                className: 'attachments-empty',
                compact: true,
            });
        } else {
            container.innerHTML = attachments.map(att => {
                if (att.originalOnly) return this.originalOnlyRowHtml(att, locked);
                // On its way (or did not come): its tile waits, the row is read only until it comes (spec 116 §5).
                const waits = standInState(att.dataUrl);
                const remote = waits === 'none' && isPendingImageUrl(att.dataUrl);
                if (waits !== 'none' || remote) return `
                    <div class="attachment-row${remote ? '' : ' is-waiting'}">
                        ${!remote ? waitingTileHtml(waits, { tag: 'span', cls: 'attachment-thumb', px: 40, glyph: 16 })
                            : `<span class="attachment-thumb" data-attachment-id="${esc(att.id)}">${isImage(att) ? `<img ${imgSrcAttr(att.dataUrl)} alt="">` : iconSvg('file', { size: 18 })}</span>`}
                        <div class="attachment-main">
                            <span class="attachment-name-row">${attachmentNameHtml(att, esc)}</span>
                            <span class="attachment-size">${esc(attachmentMeta(att, formatBytes(att.sizeBytes)))}</span>
                        </div>
                    </div>`;
                const thumb = isImage(att)
                    ? `<span class="attachment-thumb" data-attachment-id="${esc(att.id)}"><img ${imgSrcAttr(att.dataUrl)} alt=""></span>`
                    : `<span class="attachment-thumb" title="PDF" data-attachment-id="${esc(att.id)}">${iconSvg('file', { size: 18 })}</span>`;
                // The note: a field on a phone's row; elsewhere its text (the Attachment dialog changes it).
                const noteField = locked
                    ? (att.note ? `<span class="attachment-size">${esc(att.note)}</span>` : '')
                    : `${att.note ? `<span class="attachment-note-text">${esc(att.note)}</span>` : ''}<input type="text" class="attachment-note-input" value="${esc(att.note ?? '')}"
                           data-i18n-placeholder="attachments.notePlaceholder"
                           data-attachment-id="${esc(att.id)}">`;
                const isSource = att.id === sourceId;
                const tag = isSource
                    ? `<span class="attachment-tag" title="${esc(strings.attachments.portraitTagTitle)}">${esc(strings.attachments.portraitTag)}</span>` : '';
                const asPortrait = canPortrait && !locked && !isSource && isPortraitCandidate(att)
                    ? `<button type="button" class="secondary attachment-portrait-btn" data-attachment-id="${esc(att.id)}">${esc(strings.attachments.asPortrait)}</button>` : '';
                const del = locked ? '' : `
                    <div class="attachment-actions">
                        ${asPortrait}
                        <button type="button" class="attachment-delete-btn" title="${esc(strings.attachments.delete)}" aria-label="${esc(strings.attachments.delete)}"
                            data-attachment-id="${esc(att.id)}">${iconSvg('trash')}</button>
                    </div>`;
                // Where its original stands (only a tree linked to a research).
                const { line: origLine, link: fullLink } = this.mediaStateHtml(
                    { sha: att.original?.sha256, bytes: att.original?.bytes, personId: this.currentId ?? undefined, previewBytes: att.sizeBytes },
                    att.original?.mimeType ?? att.mimeType, `data-attachment-id="${esc(att.id)}"`);
                return `
                    <div class="attachment-row has-more" data-row-id="${esc(att.id)}">
                        ${thumb}
                        <div class="attachment-main">
                            <span class="attachment-name-row">${attachmentNameHtml(att, esc)}${tag}</span>
                            <span class="attachment-size">${esc(attachmentMeta(att, formatBytes(att.sizeBytes)))}</span>
                            ${origLine}
                            ${noteField}
                        </div>
                        ${fullLink}
                        ${attachmentMoreHtml(att, esc)}
                        ${del}
                    </div>`;
            }).join('');
            // Attachment ids come from data files: wire handlers via data
            // attributes, never inline JS (the browser decodes &#39; back to a
            // quote inside an attribute, so escaping cannot protect onclick).
            container.querySelectorAll<HTMLElement>('.attachment-thumb[data-attachment-id]').forEach(el => {
                el.addEventListener('click', () => this.previewAttachment(el.dataset.attachmentId ?? ''));
            });
            container.querySelectorAll<HTMLInputElement>('.attachment-note-input[data-attachment-id]').forEach(el => {
                el.addEventListener('change', () => this.updateAttachmentNoteFromInput(el.dataset.attachmentId ?? '', el.value));
            });
            container.querySelectorAll<HTMLElement>('.attachment-portrait-btn[data-attachment-id]').forEach(el => {
                el.addEventListener('click', () => {
                    if (this.currentId) void this.useAttachmentAsPortrait(this.currentId, el.dataset.attachmentId ?? '');
                });
            });
            container.querySelectorAll<HTMLElement>('.attachment-delete-btn[data-attachment-id]').forEach(el => {
                el.addEventListener('click', () => { void this.removeAttachmentFromPerson(el.dataset.attachmentId ?? ''); });
            });
            container.querySelectorAll<HTMLElement>('.media-full-quality[data-attachment-id]').forEach(el => {
                el.addEventListener('click', () => this.openAttachmentFullQuality(el.dataset.attachmentId ?? ''));
            });
            container.querySelectorAll<HTMLElement>('.attachment-more[data-attachment-id]').forEach(el => {
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.showAttachmentMenu(el.dataset.attachmentId ?? '', el);
                });
            });
        }
        this.placeOpenAttachmentRow(container, locked, focused);

        // The person's files in the Materials window (a tree without a research that lists them; spec 102 §1).
        const all = document.getElementById('attachments-all-materials');
        if (all) {
            const show = attachments.length > 0 && this.materialsWindowOn() && !this.materialsListOn();
            all.hidden = !show;
            all.textContent = show ? strings.materials.allForPerson(attachments.length) : '';
        }

        // What this person brings into the file, each part named (the whole
        // tree's size belongs to the tree statistics, not to one person).
        if (totalEl) {
            // The images still on their way count as the person's (spec 116 §5).
            const view = imageLoads.view(DataManager.getData());
            const m = personMedia(view.persons[person.id] ?? person, view);
            const A = strings.attachments;
            const parts = [
                m.photoBytes > 0 ? A.partPhoto(formatBytes(m.photoBytes)) : '',
                m.attachments > 0 ? A.partAttachments(m.attachments, formatBytes(m.attachmentBytes)) : '',
                m.excerpts > 0 ? A.partExcerpts(m.excerpts, formatBytes(m.excerptBytes)) : '',
            ].filter(Boolean);
            totalEl.textContent = parts.length > 0 ? A.personTotal(parts.join(' · ')) : '';
            totalEl.className = 'attachments-total';
        }

        // A research that takes originals takes TIFF and HEIC too (only the original, no preview).
        const input = document.getElementById('input-attachment') as HTMLInputElement | null;
        const link = this.researchOriginalsLink();
        if (input) input.accept = link && this.researchMediaAccepts(link.researchId) && this.originalsGoFromHere()
            ? `${TREE_FILES},image/tiff,image/heic,image/heif,.tif,.tiff,.heic,.heif`
            : TREE_FILES;
        const addBtn = document.getElementById('btn-add-attachment');
        if (addBtn) addBtn.style.display = locked ? 'none' : '';
        // A research that does not take originals yet: one quiet line by the heading.
        const older = document.getElementById('attachments-older-research');
        if (older) {
            older.hidden = !this.researchMediaOlder();
            // Older than 1.12: the line says how to update; a newer one that takes no originals: just the line.
            const html = this.researchOlderLineHtml('attachments');
            if (html) older.innerHTML = html;
            else older.textContent = strings.media.olderResearch;
        }
        // The materials show the same attachments (with the research's files) where they are on.
        this.renderMaterialsSection();
    },

    /**
     * Handle picked files: compress images, size-check PDFs, then attach,
     * one after another; each added file's row opens for its details in turn
     * (spec 178 §13).
     */
    async handleAttachmentInput(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const files = Array.from(input.files ?? []);
        input.value = '';
        if (!files.length || !this.currentId) return;
        const personId = this.currentId;
        for (const file of files) {
            // The dialog closed or went to another person meanwhile: the rest is not added.
            if (this.currentId !== personId) return;
            // A large file for a research: its row says "Preparing the original…" while it is read (hash, preview).
            const preparing = file.size >= PREPARING_MIN_BYTES && this.researchOriginalsLink() ? this.showPreparingRow(file.name, file.size) : null;
            try {
                await this.addAttachmentFile(personId, file);
            } finally {
                preparing?.remove();
            }
        }
    },

    /** The opened row and the files waiting their turn forgotten (the dialog closed or opened on someone). */
    resetAttachmentRows(): void {
        openRow = null;
        rowQueue = [];
    },

    /** The attachment just added: its row opens for the details, or waits while another one is open (spec 178 §13). */
    openAddedAttachment(personId: PersonId, id: string): void {
        if (this.currentId !== personId || DataManager.isPersonLocked(personId) || !DataManager.canEditMedia(id)) return;
        if (openRow && openRow.personId === personId) {
            rowQueue.push({ personId, id });
            return;
        }
        this.openAttachmentRow(personId, id);
    },

    /** Open one row: the details form built once, put under the row by every drawing of the list. */
    openAttachmentRow(personId: PersonId, id: string): boolean {
        const att = DataManager.personMedia(personId).find(a => a.id === id);
        if (!att || att.originalOnly) return false;
        const before: MaterialDetails = { title: att.title ?? '', kind: att.kind ?? null, date: att.date ?? '', note: att.note ?? '' };
        const suggested = att.kind ? null : kindFromFile(att.mimeType, att.name);
        const fields = materialDetailsFields({ ...before, kind: att.kind ?? suggested },
            { hint: true, dateCollapsed: true, ...(suggested ? { kindNote: strings.attachments.kindFromFile } : {}) });
        const panel = document.createElement('div');
        panel.className = 'attachment-details';
        panel.setAttribute('role', 'group');
        panel.setAttribute('aria-label', strings.attachments.detailsOf(att.name));
        panel.appendChild(fields.root);
        const buttons = document.createElement('div');
        buttons.className = 'attachment-details-buttons';
        const skip = document.createElement('button');
        skip.type = 'button';
        skip.className = 'secondary attachment-details-skip';
        skip.textContent = strings.attachments.skip;
        const done = document.createElement('button');
        done.type = 'button';
        done.className = 'primary attachment-details-done';
        done.textContent = strings.attachments.done;
        buttons.append(skip, done);
        // A picture: "Who is in the photo?" with the people it is at, and "+ more people…" into Link to… (spec 178 §14).
        let who: HTMLElement | null = null;
        if (att.mimeType.startsWith('image/')) {
            who = document.createElement('p');
            who.className = 'attachment-details-who';
            panel.appendChild(who);
        }
        panel.appendChild(buttons);
        const save = () => {
            const after = fields.read();
            if (!after) return;
            this.saveAttachmentRow(id, before, after);
        };
        skip.addEventListener('click', () => this.closeAttachmentRow());
        done.addEventListener('click', save);
        detailsKeys(panel, save, () => this.closeAttachmentRow());
        openRow = { personId, id, panel, who };
        this.renderAttachmentsList();
        fields.title.focus();
        return true;
    },

    /** Done: what changed as one undo step "details of the attachment {name}", then the next file's row. */
    saveAttachmentRow(id: string, before: MaterialDetails, after: MaterialDetails): void {
        const changed: { title?: string; kind?: MaterialDetails['kind']; date?: string; note?: string } = {};
        if (after.title !== before.title) changed.title = after.title;
        if (after.kind !== before.kind) changed.kind = after.kind;
        if (after.date !== before.date) changed.date = after.date;
        if (after.note !== undefined && after.note !== before.note) changed.note = after.note;
        if (Object.keys(changed).length && DataManager.canEditMedia(id)) {
            const att = DataManager.getMedia(id);
            const name = after.title || att?.title || att?.name || '';
            DataManager.runBatch(strings.undo.attachmentDetails(name), () => DataManager.setMediaDetails(id, changed));
        }
        this.closeAttachmentRow();
    },

    /** Skip (or after Done): the row closes, the next file waiting opens; else the focus goes to Add attachment. */
    closeAttachmentRow(): void {
        openRow = null;
        while (rowQueue.length) {
            const next = rowQueue.shift()!;
            if (next.personId === this.currentId && this.openAttachmentRow(next.personId, next.id)) return;
        }
        this.renderAttachmentsList();
        document.getElementById('btn-add-attachment')?.focus();
    },

    /** The opened row's form under its row (drawn again), focus kept; a row gone (undone, deleted) lets the next one open. */
    placeOpenAttachmentRow(container: HTMLElement, locked: boolean, focused: HTMLElement | null): void {
        if (!openRow) return;
        const row = locked ? null : container.querySelector<HTMLElement>(`.attachment-row[data-row-id="${CSS.escape(openRow.id)}"]`);
        if (!row) {
            // Not now: the next file's turn after this drawing.
            const gone = openRow;
            openRow = null;
            if (gone.personId === this.currentId && rowQueue.length) setTimeout(() => { if (!openRow) this.closeAttachmentRow(); }, 0);
            return;
        }
        row.classList.add('is-open');
        if (openRow.who) this.fillAttachmentWho(openRow.who, openRow.personId, openRow.id);
        row.appendChild(openRow.panel);
        if (focused && openRow.panel.contains(focused)) focused.focus();
    },

    /** "Who is in the photo? {people} · + more people…" of the opened row, drawn again with the list (spec 178 §14). */
    fillAttachmentWho(who: HTMLElement, personId: PersonId, id: string): void {
        const att = DataManager.getMedia(id);
        const person = DataManager.getPerson(personId);
        if (!att || !person) return;
        const names = mediaPersonIds(att).map(pid => DataManager.getPerson(pid)).filter((p): p is NonNullable<typeof p> => !!p).map(p => shownName(p));
        const P = strings.attachments;
        const label = document.createElement('span');
        label.className = 'attachment-details-who-label';
        label.textContent = P.whoIsOnPhoto;
        const people = document.createElement('b');
        people.className = 'attachment-details-who-names';
        people.textContent = names.join(', ');
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'link-button attachment-details-more';
        more.textContent = P.morePeople;
        more.addEventListener('click', () => {
            const now = DataManager.getMedia(id);
            if (!now) return;
            this.openAttachDialog([attachmentItem(now, researchPersonRef(person.refn))], {
                personId, familyOf: personId, done: () => this.renderAttachmentsList(),
            });
        });
        who.replaceChildren(label, ' ', people, ' · ', more);
    },

    /** A row at the end of the list while a file is being prepared (removed when it is added or fails). */
    showPreparingRow(name: string, bytes: number): HTMLElement | null {
        const container = document.getElementById('attachments-list');
        if (!container) return null;
        const row = document.createElement('div');
        row.className = 'attachment-row attachment-preparing';
        row.setAttribute('role', 'status');
        row.innerHTML = `<i class="attachment-preparing-spin busy-spin" aria-hidden="true"></i>`
            + `<div class="attachment-main"><span class="attachment-name"></span><span class="media-state">${this.escapeHtml(strings.media.preparing(formatBytes(bytes)))}</span></div>`;
        row.querySelector('.attachment-name')!.textContent = name;
        container.appendChild(row);
        return row;
    },

    async addAttachmentFile(personId: PersonId, file: File): Promise<void> {
        // Only the research can take a TIFF, a HEIC or a PDF over 2 MB (no preview in the tree).
        if (needsOriginalOnly(file) && await this.addOriginalOnlyAttachment(personId, file)) return;
        // The original's identity before it is shrunk (a tree linked to a research only).
        const original = ATTACHMENT_IMAGE_TYPES.includes(file.type) || file.type === 'application/pdf'
            ? await this.prepareOriginal(file, file.name) : null;

        let dataUrl: string;
        let mimeType: string;
        try {
            if (ATTACHMENT_IMAGE_TYPES.includes(file.type)) {
                // Compressed to a bounded JPEG regardless of source image type.
                dataUrl = await compressImageAttachment(file);
                mimeType = 'image/jpeg';
            } else if (file.type === 'application/pdf') {
                if (file.size > MAX_PDF_BYTES) {
                    this.showAlert(strings.attachments.pdfTooLarge, 'warning');
                    return;
                }
                dataUrl = await readFileAsDataUrl(file);
                mimeType = 'application/pdf';
            } else {
                this.showAlert(strings.attachments.unsupportedType, 'warning');
                return;
            }
        } catch {
            this.showAlert(strings.attachments.readError, 'error');
            return;
        }

        // The same file already in the tree (spec 102 §12h): linked there instead, or asked.
        const same = await this.sameFileTwice(personId, { original, dataUrl });
        if (same && same !== 'new') return;
        const added = DataManager.addAttachment(personId, {
            name: file.name,
            mimeType,
            dataUrl,
            sizeBytes: dataUrlByteSize(dataUrl),
            ...(original ? { original } : {}),
        });
        this.renderAttachmentsList();
        // Its row opens for the title, kind and note (spec 178 §13).
        if (added) this.openAddedAttachment(personId, added.id);
        if (original) {
            const outcome = await this.queueOriginal(original, file, { personId });
            this.noteOriginalOutcome(outcome, file.size, { personId });
            this.renderAttachmentsList();
        }
    },

    /** The attachment row's ⋯ menu: the item as the materials know it (with the research's file when there is one). */
    showAttachmentMenu(attachmentId: string, anchor: HTMLElement): void {
        if (!this.currentId) return;
        const person = DataManager.getPerson(this.currentId);
        const att = person ? DataManager.personMedia(person.id).find(a => a.id === attachmentId) : undefined;
        if (!person || !att) return;
        const ctx = this.materialsContext();
        const list = ctx ? cachedMaterialList(ctx.treeId) : null;
        const refn = researchPersonRef(person.refn);
        const item = (list ? personMaterials({ refn: person.refn, attachments: DataManager.personMedia(person.id) }, list) : [])
            .find(i => i.attachment?.id === attachmentId) ?? attachmentItem(att, refn);
        this.showMaterialItemMenu(item, anchor, ctx?.caps ?? NO_CAPS, {
            open: () => (att.originalOnly ? this.openAttachmentFullQuality(att.id) : this.previewAttachment(att.id)),
        });
    },

    /** Image → fullscreen overlay; PDF → new tab via an object URL. */
    previewAttachment(attachmentId: string): void {
        if (!this.currentId) return;
        const att = DataManager.personMedia(this.currentId).find(a => a.id === attachmentId)
            ?? shownPersonMedia(imageLoads.view(DataManager.getData()), this.currentId).find(a => a.id === attachmentId);
        if (!att) return;
        if (isPendingImageUrl(att.dataUrl)) {
            openImageViewer(att.dataUrl);
        } else if (isImage(att)) {
            const sha = att.original?.sha256;
            const mode = this.fullQualityMode(sha, att.original?.mimeType ?? '', att.original?.bytes ?? 0);
            openImageViewer(att.dataUrl, undefined, mode === 'app' && sha ? this.viewerOriginal(sha) : undefined);
        } else {
            // Only a PDF is ever opened, and always as application/pdf (the tab keeps its own reference; revoked shortly after).
            const unsupported = () => this.showAlert(strings.attachments.unsupportedType, 'warning');
            if (!openPdfValue(att.dataUrl, att.mimeType, unsupported, 60_000)) unsupported();
        }
    },

    /** "Full quality" on an attachment's row: here (from the bridge) or in the research. */
    openAttachmentFullQuality(attachmentId: string): void {
        if (!this.currentId) return;
        const att = DataManager.personMedia(this.currentId).find(a => a.id === attachmentId);
        const sha = att?.original?.sha256;
        if (!att || !sha) return;
        this.openFullQuality(sha, att.original?.mimeType ?? att.mimeType, att.original?.bytes ?? 0, isImage(att) && !att.originalOnly ? att.dataUrl : null);
    },

    /**
     * Open an original in full quality: an image in the viewer (the preview
     * first, the original loading over it), a PDF in a new tab, anything else
     * (or too large, or the bridge not running) in the research.
     */
    openFullQuality(sha: string, mimeType: string, bytes: number, previewUrl: string | null): void {
        const mode = this.fullQualityMode(sha, mimeType, bytes);
        if (mode === 'external' || (mode === null && this.researchLinkAvailable('media'))) {
            this.openOriginalInResearch(sha);
            return;
        }
        if (mode !== 'app') return;
        if (mimeType === 'application/pdf') {
            // C94: the link says the download from the click (a toast when it is gone), and the tab opens now, on
            // the click (one opened after the download may be blocked), saying the load until the file is in it.
            const el = activatedElement();
            const m = strings.media;
            const tab = window.open('', '_blank');
            try {
                if (tab) {
                    tab.document.title = m.loadingOriginal;
                    tab.document.body.textContent = `${m.loadingOriginal}…`;
                }
            } catch { /* not this page's tab to write */ }
            const host = el ?? document.createElement('button');
            void runBusy(host, async (ctl) => {
                try {
                    const { url } = await this.fetchOriginal(sha, () => { /* the tab shows it when it is here */ }, ctl.signal);
                    if (tab && !tab.closed) tab.location.href = url;
                    else window.open(url, '_blank');
                    setTimeout(() => URL.revokeObjectURL(url), 60_000);
                } catch {
                    tab?.close();
                    ctl.end({ ok: false, kind: 'error', text: this.originalGone(sha) ? m.gone : m.loadFailed });
                    if (this.originalGone(sha)) this.renderAttachmentsList();
                }
            }, { label: el ? strings.busy.generic : m.loadingOriginal, kind: 'bridge', timeoutMs: BUSY_TIMEOUTS.write, atOnce: true, toastWhenGone: true });
            return;
        }
        openImageViewer(previewUrl ?? '', undefined, { ...this.viewerOriginal(sha), autoLoad: true });
    },

    /** The image viewer's "Full quality": the original fetched from the bridge, with its progress. */
    viewerOriginal(sha: string): ViewerOriginal {
        const m = strings.media;
        return {
            label: strings.research.fullQuality,
            title: strings.research.fullQualityAppTitle,
            loading: m.loadingOriginal,
            loadedOf: (a, b) => m.loadedOf(formatBytes(a), formatBytes(b)),
            chip: (w, h, size) => m.originalChip(String(w), String(h), formatBytes(size)),
            back: m.backToPreview,
            cancel: strings.buttons.cancel,
            load: (progress, signal) => this.fetchOriginal(sha, progress, signal),
            onError: (err) => {
                if ((err as Error)?.name === 'AbortError') return;
                this.showToast(this.originalGone(sha) ? m.gone : m.loadFailed, 6000);
                this.renderAttachmentsList();
            },
        };
    },

    /**
     * The third line of a row (attachment, excerpt) saying where its original
     * stands, and the "Full quality" link beside it. Empty for a tree without
     * a research.
     */
    mediaStateHtml(item: { sha?: string | null; bytes?: number; personId?: string; sourceId?: string; previewBytes?: number; fromResearch?: boolean },
        mimeType: string, dataAttr: string): { line: string; link: string } {
        const state = this.mediaStateOf({ ...item, personId: item.personId as never });
        if (!state) return { line: '', link: '' };
        const m = strings.media;
        const line = (icon: string, text: string, cls: string, title = ''): string =>
            `<span class="media-state ${cls}"${title ? ` title="${esc(title)}"` : ''}>${icon}<span>${esc(text)}</span></span>`;
        const ring = '<span class="media-ring" aria-hidden="true"></span>';
        const spin = '<i class="busy-spin s12" aria-hidden="true"></i>';
        switch (state.kind) {
            case 'queued': {
                const bigger = state.bytes > 0 && item.previewBytes !== undefined && Math.abs(state.bytes - item.previewBytes) > 1024;
                return { line: line(ring, state.noId ? m.queuedNoId : bigger ? m.queuedSize(formatBytes(state.bytes)) : m.queued, 'is-queued'), link: '' };
            }
            case 'sending': return { line: line(spin, m.sending, 'is-sending'), link: '' };
            case 'gone': return { line: line('', m.gone, 'is-quiet'), link: '' };
            case 'previewOnly': {
                const why = state.why === 'room' ? m.previewOnlyWhyRoom : state.why === 'encrypted' ? m.previewOnlyWhyEncrypted
                    : state.why === 'off' ? m.previewOnlyWhyOff : state.why === 'older' ? m.previewOnlyWhyOlder
                    : state.why === 'safari' ? m.safariPreviewOnly : state.why === 'device' ? m.previewOnlyWhyDevice : '';
                return { line: line('', m.previewOnly, 'is-quiet', why), link: '' };
            }
            case 'inResearch': {
                const mode = this.fullQualityMode(item.sha, mimeType, item.bytes ?? 0);
                if (!mode) return { line: line('<span class="media-dot" aria-hidden="true"></span>', m.inResearch, 'is-in'), link: '' };
                const label = mode === 'app' ? strings.research.fullQuality : strings.research.fullQualityExternal;
                const title = mode === 'app' ? strings.research.fullQualityAppTitle : strings.research.fullQualityTitle;
                return { line: '', link: `<button type="button" class="link-button media-full-quality" ${dataAttr} title="${esc(title)}">${researchActionLabel(label, mode === 'app' ? 'none' : researchLinkMark('media'))}</button>` };
            }
        }
    },

    /** A row of an attachment that is only its original (TIFF, HEIC, a large PDF): a type tile, no preview. */
    originalOnlyRowHtml(att: Attachment, locked: boolean): string {
        const esc = (t: string): string => this.escapeHtml(t);
        const m = strings.media;
        const letters = originalTypeLetters(att.name, att.original?.mimeType ?? att.mimeType);
        const bytes = att.original?.bytes ?? 0;
        const meta = bytes > 0 ? m.originalOnlyMeta(formatBytes(bytes), letters) : letters;
        const { line, link } = this.mediaStateHtml(
            { sha: att.original?.sha256, bytes, personId: this.currentId ?? undefined },
            att.original?.mimeType ?? att.mimeType, `data-attachment-id="${esc(att.id)}"`);
        // Not on a computer (no state there): where the original is.
        const state = line || link ? line : `<span class="media-state is-in"><span>${esc(m.inResearchOnComputer)}</span></span>`;
        const del = locked ? '' : `
                    <div class="attachment-actions">
                        <button type="button" class="attachment-delete-btn" title="${esc(strings.attachments.delete)}" aria-label="${esc(strings.attachments.delete)}"
                            data-attachment-id="${esc(att.id)}">${iconSvg('trash')}</button>
                    </div>`;
        const note = locked
            ? (att.note ? `<span class="attachment-size">${esc(att.note)}</span>` : '')
            : `${att.note ? `<span class="attachment-note-text">${esc(att.note)}</span>` : ''}<input type="text" class="attachment-note-input" value="${esc(att.note ?? '')}" placeholder="${esc(strings.attachments.notePlaceholder)}" data-attachment-id="${esc(att.id)}">`;
        return `
                    <div class="attachment-row is-original-only has-more">
                        <span class="attachment-type-tile" aria-hidden="true">${esc(letters)}</span>
                        <div class="attachment-main">
                            ${attachmentNameHtml(att, esc)}
                            <span class="attachment-size">${esc(attachmentMeta(att, meta))}</span>
                            ${state}
                            ${note}
                        </div>
                        ${link}
                        ${attachmentMoreHtml(att, esc)}
                        ${del}
                    </div>`;
    },

    /**
     * A TIFF, a HEIC or a PDF over 2 MB for a research that takes originals:
     * the original goes (or waits) and the tree keeps a row without a preview.
     * Anything else (no research, originals off, an older research): refused
     * as before. True when it was handled here.
     */
    async addOriginalOnlyAttachment(personId: PersonId, file: File): Promise<boolean> {
        const link = this.researchOriginalsLink();
        const letters = originalTypeLetters(file.name, file.type);
        const off = !!link && TreeManager.getTreeMetadata(link.treeId)?.research?.sendMedia === false;
        if (!link || !this.researchMediaAccepts(link.researchId) || off || !this.originalsGoFromHere()) return false;
        const prepared = await this.prepareOriginal(file, file.name);
        if (!prepared) {
            this.showAlert(strings.attachments.readError, 'error');
            return true;
        }
        const mimeType = file.type || originalMimeOf(file.name);
        const original = { ...prepared, mimeType };
        const same = await this.sameFileTwice(personId, { original, originalOnly: true });
        if (same && same !== 'new') return true;
        const outcome = await this.queueOriginal(original, file, { personId });
        if (outcome === 'queued' || outcome === 'sent' || outcome === 'known' || outcome === 'knownFilled') {
            DataManager.addAttachment(personId, { name: file.name, mimeType, dataUrl: ORIGINAL_ONLY_DATA_URL, sizeBytes: 0, original, originalOnly: true });
            this.renderAttachmentsList();
            this.noteOriginalOutcome(outcome, file.size, { personId });
            return true;
        }
        if (outcome === 'tooLarge') {
            this.showToast(strings.material.partialToast(0, 1, file.name,
                strings.material.whyTooLarge(formatBytes(this.researchMediaAccepts(link.researchId)?.maxBytes ?? 0))), 8000, { closable: true });
            return true;
        }
        // Neither sent nor able to wait (encrypted, Safari, no room): no attachment; start the research.
        const canStart = this.researchLinkAvailable('open') || this.researchLinkAvailable('live');
        this.showToast(strings.media.originalOnlyNeedsResearch(letters), 10000, {
            closable: true,
            ...(canStart ? { action: { label: strings.sync.pillStart, run: () => this.researchSyncAction('startResearch'), ...researchMarkFlags(this.researchSyncActionMark('startResearch')) } } : {}),
        });
        return true;
    },

    /** Fullscreen preview of an image (attachment, source excerpt): zoom and pan. */
    showAttachmentImage(dataUrl: string): void {
        openImageViewer(dataUrl);
    },

    updateAttachmentNoteFromInput(attachmentId: string, note: string): void {
        if (!this.currentId) return;
        DataManager.updateAttachmentNote(this.currentId, attachmentId, note);
    },

    /**
     * A phone's trash on the person's attachment row (spec 102 §9): the file
     * leaves this person (toast with Undo); its last place asks as Remove
     * from the tree…, or beside an archive the file stays there.
     */
    async removeAttachmentFromPerson(attachmentId: string): Promise<void> {
        const person = this.currentId ? DataManager.getPerson(this.currentId) : null;
        const att = person ? DataManager.personMedia(person.id).find(a => a.id === attachmentId) : undefined;
        if (!person || !att) return;
        const ctx = this.materialsContext();
        const list = ctx ? cachedMaterialList(ctx.treeId) : null;
        const item = (list ? personMaterials({ refn: person.refn, attachments: DataManager.personMedia(person.id) }, list) : [])
            .find(i => i.attachment?.id === attachmentId) ?? attachmentItem(att, researchPersonRef(person.refn));
        const data = DataManager.getData();
        const use = mediaUses(data, att.id).find(u => u.kind === 'person' && u.personId === person.id && u.place);
        if (!use) {
            if (await this.openRemoveFromTreeDialog(item)) this.renderAttachmentsList();
            return;
        }
        await this.removeMaterialUse(item, att.id, use, mediaUseLabel(data, use).text, ctx, {
            expanded: false, expand: () => { /* no list here */ }, where: 'dialog',
            changed: () => this.renderAttachmentsList(),
        });
    },
});
