/**
 * "Send material…" to Strom Research — files about a person or a source
 * (letters, photos, scans of a document) that the research keeps with them
 * and turns into a task for the agent (in an archive: just keeps them).
 * Nothing is added to the tree unless "Also add as an attachment" is ticked.
 *
 * The files go the way originals go (originals-ui.ts): straight to a running
 * bridge (`GET` then `PUT /media/<sha256>` with the person's or source's
 * research number and the note), else they wait in the browser's queue —
 * never for an encrypted tree or in Safari, which then need the research
 * running. Only on a computer, only for a research that takes originals.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { PersonId, MediaOriginal } from '../types.js';
import { SettingsManager } from '../settings.js';
import { sha256OfBlob } from '../sha256.js';
import { exifOrientation, originalTargets } from '../originals.js';
import { dataUrlByteSize } from '../photo.js';
import { compressImageAttachment, readFileAsDataUrl, MAX_PDF_BYTES, ATTACHMENT_IMAGE_TYPES } from '../attachments.js';
import { personSubtitle } from './person-sources-ui.js';
import { formatBytesShort, QueueOutcome, researchKnownAdded, researchRefusalOf, researchReplyId, researchReplyTask } from './originals-ui.js';
import { mediaCodesOn, mediaRefusalText } from '../media-refusal.js';
import { bridgeFailure } from './research-ui.js';
import { uiModule } from './module.js';
import { researchBridgeMark, researchSendsLists, researchSendsSourceLists } from '../research-link.js';
import { materialListFacts, materialListSnapshot, type MaterialListFacts, type MaterialListSnapshot } from '../material-list.js';
import { listDisplayName, listKind, ruleLabel } from '../person-lists.js';
import { shownName } from '../person-name.js';
import { yearOf } from '../dates.js';
import { selectionIndex } from './view-selection-ui.js';
import { closeConcernMenu, concernFieldHtml, concernListRows, concernMenuOpen, openConcernMenu, type ConcernShown } from './material-concern-ui.js';
import { RESEARCH_DIALOG_ACTION, satMainForward } from '../windows/window-sat-research.js';

const DIALOG_ID = 'material-modal';
/** At most this many files in one go (more: a whole folder belongs to "Add materials"). */
export const MATERIAL_MAX_FILES = 20;
export const MATERIAL_NOTE_MAX = 500;
/** What the research never takes: programs, keys, archives (ZIP comes with batches), family trees (they go by /sync). */
const REFUSED_EXT = /\.(exe|msi|bat|cmd|com|scr|ps1|sh|app|dmg|pkg|jar|apk|dll|so|dylib|pem|key|p12|pfx|gpg|asc|zip|rar|7z|tar|gz|tgz|bz2|xz|ged|gdz)$/i;

type MaterialTarget = { personId: PersonId } | { sourceId: string };

/** Is a file one the research may take (by its accepted types when it says them, else not a refused kind)? */
export function materialAccepted(name: string, type: string, accepted: { mime: string; ext: string[] }[] | null): boolean {
    if (REFUSED_EXT.test(name)) return false;
    if (!accepted || accepted.length === 0) return true;
    const ext = (/\.[^.]+$/.exec(name)?.[0] ?? '').toLowerCase();
    return accepted.some(t => t.mime === type || t.ext.map(e => e.toLowerCase()).includes(ext));
}

/** The dialog's files while it is open. */
let picked: File[] = [];
let rejected = 0;
let busy = false;
/** "Also save to the tree" (an archive whose materials are shown): ticked on every opening, kept only for this save. */
let alsoTree = true;

/** A file "Also save to the tree" takes: an image or a PDF up to 2 MB (larger and other kinds stay in the archive only). */
export function alsoTreeEligible(file: Pick<File, 'type' | 'size'>): boolean {
    return (ATTACHMENT_IMAGE_TYPES.includes(file.type) || file.type === 'application/pdf') && file.size <= MAX_PDF_BYTES;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Where a name goes bold in a text of the dialog (the texts stay plain; the dialog makes it `<b>`). */
const NAME_MARK = '\u0000';

/** The situation of the info box for a list (spec 137 §6.4, §7). */
export interface MaterialListBoxCase {
    /** What the research does with the files: a task, waiting in Materials, or keeping them (an archive). */
    mode: 'agent' | 'wait' | 'archive';
    /** The files go into the tree too: as attachments, or "Also save to the tree" of an archive. */
    attach: 'none' | 'attach' | 'tree';
    /** The dialog was opened for a source. */
    source: boolean;
    /** An automatic list (above 50 people the research gets its rule). */
    auto: boolean;
    facts: MaterialListFacts;
}

/** The info box's text for a list; `p` stands for the dialog's person (bold in the dialog). */
export function materialListBoxText(c: MaterialListBoxCase, p: string): string {
    const m = strings.material;
    const n = c.facts.count;
    const w = c.source ? (c.facts.big ? m.whereSourceListBig(n) : m.whereSourceList(n)) : (c.facts.big ? m.whereListBig(n) : m.whereList(n));
    let text: string;
    if (c.attach === 'tree') text = m.infoArchiveTreeAt(w, p);
    else if (c.attach === 'attach') text = c.mode === 'archive' ? m.infoArchiveAttachAt(w, p) : c.mode === 'wait' ? m.infoWaitAttachAt(w, p) : m.infoAgentAttachAt(w, p);
    else text = c.mode === 'archive' ? m.infoArchiveAt(w) : c.mode === 'wait' ? m.infoWaitAt(w) : m.infoAgentAt(w);
    const tails = [text];
    if (c.facts.big) tails.push(c.auto ? m.bigRule : m.bigPersons);
    if (c.facts.missing > 0) tails.push(m.missingNote(c.facts.missing));
    return tails.join(' ');
}

/** "TIFF", "PDF", "JPG" — the type tile's letters. */
function typeLetters(file: File): string {
    const ext = /\.([^.]+)$/.exec(file.name)?.[1];
    return (ext ?? file.type.split('/')[1] ?? '?').slice(0, 4).toUpperCase();
}

export const materialMethods = uiModule({
    /** "Send material…" is offered: a tree linked to a research that takes originals from here (not from a paired device, K3.6). */
    materialAvailable(): boolean {
        const link = this.researchOriginalsLink();
        return !!link && !!this.researchMediaAccepts(link.researchId) && this.originalsGoFromHere();
    },

    showMaterialDialog(target: MaterialTarget): void {
        if (!this.materialAvailable()) return;
        // A window of its own: the files are sent from the main window, which holds the bridge (sent at once, or
        // waiting there as its own); that window comes forward with the dialog.
        const main = satMainForward();
        if (main) {
            this.closeActionsMenu();
            this.hideContextMenu?.();
            main.run(RESEARCH_DIALOG_ACTION, { dialog: 'material', ...target }, true);
            return;
        }
        this.closeActionsMenu();
        this.hideContextMenu?.();
        document.getElementById(DIALOG_ID)?.remove();
        picked = [];
        rejected = 0;
        busy = false;
        alsoTree = true;
        const overlay = document.createElement('div');
        overlay.id = DIALOG_ID;
        overlay.className = 'modal-overlay active';
        overlay.dataset.target = JSON.stringify(target);
        // "Concerns" starts with the person / the source on every opening (spec 137 §6.3).
        overlay.dataset.concern = '';
        document.body.appendChild(overlay);
        overlay.addEventListener('click', (e) => {
            if (e.target !== overlay) return;
            // A click beside the dialog closes the open menu first, the dialog only with the next one.
            if (closeConcernMenu()) return;
            this.closeMaterialDialog();
        });
        // A press elsewhere in the dialog closes the popover (the field itself toggles it).
        overlay.addEventListener('pointerdown', (e) => {
            if (!concernMenuOpen() || e.target === overlay) return;
            const t = e.target as HTMLElement;
            if (t.closest('#material-concern-menu, #material-concern-backdrop, #material-concern')) return;
            closeConcernMenu();
        }, true);
        this.renderMaterialDialog();
        this.pushDialog(DIALOG_ID);
    },

    materialTarget(): MaterialTarget | null {
        const raw = document.getElementById(DIALOG_ID)?.dataset.target;
        try { return raw ? JSON.parse(raw) as MaterialTarget : null; } catch { return null; }
    },

    /**
     * The list "Concerns" says now (spec 137 §6.3): only when the research takes lists (from a source: lists with
     * a source) and the tree has some; null = the person / the source alone.
     */
    materialConcernList(): { id: string; name: string; ids: PersonId[]; facts: MaterialListFacts } | null {
        const overlay = document.getElementById(DIALOG_ID);
        const target = this.materialTarget();
        const link = this.researchOriginalsLink();
        const id = overlay?.dataset.concern;
        if (!overlay || !target || !link || !id || !this.materialConcernOffered()) return null;
        const list = DataManager.getPersonList(id);
        if (!list) return null;
        const ids = DataManager.getPersonListIds(id);
        if (ids.length === 0) return null;
        return { id, name: listDisplayName(list), ids, facts: materialListFacts(DataManager.getData(), ids) };
    },

    /** "Concerns" is offered: lists in the tree, a research that takes them (§6.5: from a source with its own feature). */
    materialConcernOffered(): boolean {
        const target = this.materialTarget();
        const link = this.researchOriginalsLink();
        if (!target || !link || DataManager.getPersonLists().length === 0) return false;
        const status = this.researchStatusOf(link.researchId);
        return 'personId' in target ? researchSendsLists(status) : researchSendsSourceLists(status);
    },

    /** The dialog's state: the files, the note, the box and the main button for the situation. */
    renderMaterialDialog(): void {
        const overlay = document.getElementById(DIALOG_ID);
        const target = this.materialTarget();
        const link = this.researchOriginalsLink();
        if (!overlay || !target || !link) return;
        // The menu lives in the overlay: it goes with the old content.
        closeConcernMenu();
        const m = strings.material;
        const data = DataManager.getData();
        const isPerson = 'personId' in target;
        const chosen = this.materialConcernList();
        const personName = isPerson ? (DataManager.getPerson(target.personId) ? shownName(DataManager.getPerson(target.personId)!) : '?') : '';
        const sourceTitle = isPerson ? '' : data.sources?.[target.sourceId]?.title ?? '';
        const subtitle = chosen
            ? (isPerson ? m.toList(chosen.name, chosen.facts.count) : `${m.toSource(sourceTitle)} · ${m.toList(chosen.name, chosen.facts.count)}`)
            : isPerson ? m.toPerson(personSubtitle(target.personId), '') : m.toSource(sourceTitle);
        /** A text of the dialog as HTML: the person's name in bold where the text marks it. */
        const html = (text: string): string => esc(text).split(NAME_MARK).join(`<b>${esc(personName)}</b>`);
        // An archive, or a research waiting for its agent: it saves as an archive.
        const archive = this.researchAgentlessFor(link.researchId);
        // An archive whose materials the app shows: "Save material", saved also to the tree by default (§2.6).
        const kept = archive && this.materialsListOn();
        const up = this.researchBridgeUp(link.researchId);
        const ready = originalTargets(isPerson ? { personId: target.personId } : { sourceId: target.sourceId }, data).ready;
        const bytes = picked.reduce((sum, f) => sum + f.size, 0);
        const eligible = picked.filter(alsoTreeEligible).length;
        const cantWait = !up && (SettingsManager.isEncryptionEnabled() || bridgeFailure(null) === 'safari');
        let box: string;
        /** The box with the person's attach box ticked (alsoAttach / alsoTree): the files go into the tree too. */
        let boxAttach: string | null = null;
        let primary: { label: string; act: string };
        const saveLabel = kept && picked.length ? m.saveN(picked.length) : m.saveArchive;
        // A list the research knows somebody of (else the files go as before, to the person alone, §6.4).
        const listed = chosen && chosen.facts.known > 0 ? chosen : null;
        const listCase = (mode: MaterialListBoxCase['mode'], attach: MaterialListBoxCase['attach']): string => listed
            ? materialListBoxText({ mode, attach, source: !isPerson, auto: listKind(DataManager.getPersonList(listed.id)!) === 'auto', facts: listed.facts }, NAME_MARK)
            : '';
        if (archive && up && ready) {
            box = listed ? listCase('archive', 'none') : m.infoArchive;
            boxAttach = listed ? listCase('archive', kept ? 'tree' : 'attach') : kept ? m.infoArchiveTree : m.infoArchiveAttach;
            primary = { label: saveLabel, act: 'send' };
        } else if (cantWait) {
            box = m.cantWait(formatBytesShort(bytes));
            primary = { label: strings.sync.startResearch, act: 'start' };
        } else if (!ready) {
            // A person the research does not know yet: the files wait in the browser (also in an archive).
            box = archive ? m.infoNoIdArchive : m.infoNoId;
            primary = archive ? { label: saveLabel, act: 'send' }
                : { label: picked.length ? m.sendN(picked.length) : m.sendFiles, act: 'send' };
        } else if (!up) {
            box = m.infoQueue;
            primary = { label: m.sendLater, act: 'send' };
        } else {
            // Sorted by the agent only when the research's setting says so (spec 130 K1.3).
            const waits = !archive && this.researchIntakeSorting(link.researchId) === 'manual';
            const mode = archive ? 'archive' : waits ? 'wait' : 'agent';
            box = listed ? listCase(mode, 'none')
                : archive ? m.infoArchive : waits ? (isPerson ? m.infoWait : m.infoWaitSource) : isPerson ? m.infoAgent : m.infoAgentSource;
            boxAttach = listed ? listCase(mode, archive && kept ? 'tree' : 'attach')
                : archive ? (kept ? m.infoArchiveTree : m.infoArchiveAttach) : waits ? m.infoWaitAttach : m.infoAgentAttach;
            primary = { label: archive ? saveLabel : picked.length ? m.sendN(picked.length) : m.sendFiles, act: 'send' };
        }
        const note = (overlay.querySelector('#material-note') as HTMLTextAreaElement | null)?.value ?? '';
        const attach = (overlay.querySelector('#material-attach') as HTMLInputElement | null)?.checked ?? false;
        const attachOn = isPerson && (kept ? alsoTree && eligible > 0 : attach);
        // A list the research knows nobody of: the files go to the person alone, said so (§6.4).
        if (chosen && !listed && !cantWait) box = `${box} ${m.missingNote(chosen.facts.missing)}`;
        /** The box's text for the attach box as it is now (only a person's dialog has one). */
        const boxText = (on: boolean): string => isPerson && on && boxAttach ? boxAttach : box;
        const attachHint = listed ? (kept ? m.alsoTreeListHint(eligible, picked.length, NAME_MARK) : m.alsoAttachListHint(NAME_MARK))
            : kept ? m.alsoTreeHint(eligible, picked.length) : m.alsoAttachHint;
        /** "Concerns": the first field, when the research takes lists and the tree has some (not while it cannot wait). */
        const concernShown: ConcernShown = chosen ? { kind: 'list', name: chosen.name, listKind: listKind(DataManager.getPersonList(chosen.id)!), count: chosen.facts.count }
            : isPerson ? { kind: 'person', name: personName, years: this.materialPersonYears(target.personId) } : { kind: 'source' };
        const concernField = this.materialConcernOffered() && !cantWait ? concernFieldHtml(concernShown) : '';
        const attachBox = !isPerson ? '' : kept ? `
                    <label class="confirm-check material-attach${eligible === 0 ? ' is-disabled' : ''}">
                        <input type="checkbox" id="material-attach"${alsoTree && eligible > 0 ? ' checked' : ''}${eligible === 0 ? ' disabled' : ''}>
                        <span><span class="confirm-check-label">${esc(m.alsoTree)}</span><span class="confirm-check-hint">${html(attachHint)}</span></span>
                    </label>` : `
                    <label class="confirm-check material-attach">
                        <input type="checkbox" id="material-attach"${attach ? ' checked' : ''}>
                        <span><span class="confirm-check-label">${esc(m.alsoAttach)}</span><span class="confirm-check-hint">${html(attachHint)}</span></span>
                    </label>`;
        overlay.innerHTML = `
            <div class="modal modal--md material-dialog" role="dialog" data-dialog-kind="form" aria-modal="true" aria-labelledby="material-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="material-title">${esc(kept ? m.titleArchive : m.title)}</h2>
                        <div class="audit-log-subtitle">${esc(subtitle)}</div>
                    </div>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content">
                    ${concernField}
                    <div class="material-drop" tabindex="-1">
                        <button type="button" class="secondary material-pick">${esc(m.pick)}</button>
                        <span class="material-drop-hint">${esc(m.dropHint)}</span>
                        <input type="file" id="material-input" multiple hidden>
                    </div>
                    ${picked.length ? `<ul class="material-list">${picked.map((f, i) => `
                        <li class="material-item">
                            <span class="material-tile" aria-hidden="true">${esc(typeLetters(f))}</span>
                            <span class="material-name">${esc(f.name)}</span>
                            <span class="material-size">${esc(formatBytesShort(f.size))}</span>
                            <button type="button" class="material-remove" data-index="${i}" aria-label="${esc(strings.relationships.remove)}">&times;</button>
                        </li>`).join('')}</ul>` : ''}
                    ${rejected ? `<p class="material-rejected">${esc(m.rejectedTypes(rejected))}</p>` : ''}
                    ${this.batchAvailable() ? `<button type="button" class="research-sync-link material-big-batch">${esc(m.bigBatch)}</button>` : ''}
                    <label class="material-note-label" for="material-note">${esc(kept ? m.noteArchive : m.note)}</label>
                    <textarea id="material-note" rows="2" maxlength="${MATERIAL_NOTE_MAX}">${esc(note)}</textarea>
                    <div class="material-note-count">${note.length} / ${MATERIAL_NOTE_MAX}</div>
                    ${attachBox}
                    <p class="material-box${cantWait ? ' is-warn' : ''}"><span class="research-not-retroactive-icon" aria-hidden="true">i</span><span class="material-box-text">${html(boxText(attachOn))}</span></p>
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary material-go" data-act="${primary.act}"${picked.length === 0 && primary.act === 'send' ? ' disabled' : ''}>${busy ? esc(m.sendingK(0, picked.length)) : primary.act === 'start' ? this.researchSyncActionLabel('startResearch', primary.label) : esc(primary.label)}</button>
                </div>
            </div>`;
        const input = overlay.querySelector<HTMLInputElement>('#material-input');
        overlay.querySelector('.close-btn')?.addEventListener('click', () => this.closeMaterialDialog());
        overlay.querySelector('[data-dismiss]')?.addEventListener('click', () => this.closeMaterialDialog());
        overlay.querySelector('.material-pick')?.addEventListener('click', () => input?.click());
        overlay.querySelector('.material-big-batch')?.addEventListener('click', () => {
            const personId = 'personId' in target ? target.personId : undefined;
            this.closeMaterialDialog();
            this.showBatchDialog(personId ? { personId } : {});
        });
        input?.addEventListener('change', () => { this.addMaterialFiles(Array.from(input.files ?? [])); });
        const drop = overlay.querySelector<HTMLElement>('.material-drop');
        drop?.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
        drop?.addEventListener('dragleave', () => drop.classList.remove('is-over'));
        drop?.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            drop.classList.remove('is-over');
            this.addMaterialFiles(Array.from(e.dataTransfer?.files ?? []));
        });
        overlay.querySelectorAll<HTMLButtonElement>('.material-remove').forEach(btn => btn.addEventListener('click', () => {
            picked.splice(Number(btn.dataset.index), 1);
            this.renderMaterialDialog();
        }));
        // Unticking holds for this save only (the next opening is ticked again).
        // The box says at once whether the files go into the tree too.
        overlay.querySelector<HTMLInputElement>('#material-attach')?.addEventListener('change', (e) => {
            const box = e.currentTarget as HTMLInputElement;
            if (kept && !box.disabled) alsoTree = box.checked;
            const text = overlay.querySelector('.material-box-text');
            if (text) text.innerHTML = html(boxText(box.checked && !box.disabled));
        });
        const field = overlay.querySelector<HTMLButtonElement>('#material-concern');
        const openMenu = (): void => {
            if (!field || busy) return;
            openConcernMenu({
                overlay, field,
                first: isPerson ? { kind: 'person', name: personName, years: this.materialPersonYears(target.personId) } : { kind: 'source' },
                lists: concernListRows(),
                current: chosen?.id ?? '',
                onChoose: (id) => {
                    overlay.dataset.concern = id;
                    this.renderMaterialDialog();
                    overlay.querySelector<HTMLButtonElement>('#material-concern')?.focus();
                },
            });
        };
        field?.addEventListener('click', () => { if (!closeConcernMenu(true)) openMenu(); });
        field?.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(); }
        });
        const noteEl = overlay.querySelector<HTMLTextAreaElement>('#material-note');
        noteEl?.addEventListener('input', () => {
            const count = overlay.querySelector('.material-note-count');
            if (count) count.textContent = `${noteEl.value.length} / ${MATERIAL_NOTE_MAX}`;
        });
        overlay.querySelector<HTMLButtonElement>('.material-go')?.addEventListener('click', (e) => {
            const act = (e.currentTarget as HTMLElement).dataset.act;
            if (act === 'start') this.researchSyncAction('startResearch');
            else void this.sendMaterial();
        });
    },

    /** "1865–1932" of the dialog's person ('' when no year is known). */
    materialPersonYears(personId: PersonId): string {
        const p = DataManager.getPerson(personId);
        const born = yearOf(p?.birthDate);
        const died = yearOf(p?.deathDate);
        return born !== null || died !== null ? `${born ?? ''}–${died ?? ''}` : '';
    },

    /** The snapshot of the chosen list at Send (null: no list, or one the research knows nobody of). */
    materialListAtSend(): MaterialListSnapshot | null {
        const chosen = this.materialConcernList();
        const target = this.materialTarget();
        if (!chosen || !target) return null;
        const list = DataManager.getPersonList(chosen.id);
        if (!list) return null;
        return materialListSnapshot({
            list, name: chosen.name, ids: chosen.ids, data: DataManager.getData(),
            dialogPersonId: 'personId' in target ? target.personId : null,
            ruleText: list.rule ? ruleLabel(list.rule, selectionIndex().index) : undefined,
            now: new Date().toISOString(),
        });
    },

    /** Add picked / dropped files: up to 20, kinds the research takes. */
    addMaterialFiles(files: File[]): void {
        const link = this.researchOriginalsLink();
        if (!link) return;
        const accepted = this.researchAcceptsOf(link.researchId)?.mediaTypes ?? null;
        for (const f of files) {
            if (!materialAccepted(f.name, f.type, accepted)) { rejected++; continue; }
            if (picked.length >= MATERIAL_MAX_FILES) break;
            if (picked.some(p => p.name === f.name && p.size === f.size)) continue;
            picked.push(f);
        }
        this.renderMaterialDialog();
    },

    /**
     * Send (or queue) every picked file with the person or source and the
     * note; with "Also add as an attachment", the person gets attachments too
     * (their originals are the same files: nothing goes twice).
     */
    async sendMaterial(): Promise<void> {
        const overlay = document.getElementById(DIALOG_ID);
        const target = this.materialTarget();
        const link = this.researchOriginalsLink();
        if (!overlay || !target || !link || busy || picked.length === 0) return;
        const m = strings.material;
        busy = true;
        closeConcernMenu();
        // The list as it is now (spec 137 §6.6): to a running research before the files; waiting files carry it.
        const list = this.materialListAtSend();
        const listCount = list ? this.materialConcernList()?.facts.count ?? 0 : 0;
        if (list) {
            const go = overlay.querySelector<HTMLButtonElement>('.material-go');
            if (go) go.disabled = true;
            if (await this.putMaterialListNow(link.researchId, list) === 'refused') {
                busy = false;
                if (go) go.disabled = false;
                this.showToast(m.listFailed, 8000, { closable: true });
                return;
            }
        }
        const note = (overlay.querySelector('#material-note') as HTMLTextAreaElement | null)?.value.trim().slice(0, MATERIAL_NOTE_MAX) ?? '';
        const attach = 'personId' in target && !!(overlay.querySelector('#material-attach') as HTMLInputElement | null)?.checked;
        const files = [...picked];
        const go = overlay.querySelector<HTMLButtonElement>('.material-go');
        const queuedShas: string[] = [];
        let known = 0;
        const filled = { person: false, note: false };
        let filledN = 0;
        /** Files not sent nor waiting, with why (the first one is named). */
        const failed: { name: string; why: string }[] = [];
        // An archive, or a research waiting for its agent: "saved into the archive".
        const archive = this.researchAgentlessFor(link.researchId);
        const kept = archive && this.materialsListOn();
        /** What the research took (its id known): into the remembered list at once. */
        const saved: { id: string; name: string; sha: string; mime: string; bytes: number; note: string }[] = [];
        /** Whether the research made a task of each file it took now (spec 130 K1.3; an older bridge says nothing). */
        const taskedReplies: boolean[] = [];
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            if (go) { go.disabled = true; go.textContent = m.sendingK(i + 1, files.length); }
            let original: MediaOriginal;
            try {
                const sha256 = await sha256OfBlob(file);
                const orientation = exifOrientation(new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()));
                original = { sha256, name: file.name, mimeType: file.type || 'application/octet-stream', bytes: file.size,
                    ...(orientation > 1 ? { orientation } : {}) };
            } catch {
                failed.push({ name: file.name, why: m.whyUnreadable });
                continue;
            }
            // An archive whose materials are shown: only images and PDFs up to 2 MB go into the tree too.
            if (attach && 'personId' in target && (!kept || alsoTreeEligible(file))) await this.attachMaterialFile(target.personId, file, original);
            const outcome = await this.queueOriginal(original, file, { ...target, note, material: true, ...(list ? { list } : {}) });
            const replyId = outcome === 'sent' || outcome === 'known' || outcome === 'knownFilled' ? researchReplyId(original.sha256) : null;
            if (replyId) saved.push({ id: replyId, name: file.name, sha: original.sha256, mime: original.mimeType, bytes: file.size, note });
            if (outcome === 'sent') {
                const tasked = researchReplyTask(original.sha256);
                if (tasked !== undefined) taskedReplies.push(tasked);
            }
            if (outcome === 'queued') queuedShas.push(original.sha256);
            else if (outcome === 'known') known++;
            else if (outcome === 'knownFilled') {
                known++;
                filledN++;
                const a = researchKnownAdded(original.sha256);
                if (a?.person) filled.person = true;
                if (a?.note) filled.note = true;
            }
            else if (outcome !== 'sent') failed.push({ name: file.name, why: this.materialWhy(outcome, link.researchId, original.sha256) });
        }
        // What waits goes now when the bridge runs (one at a time); waited for, so the toast tells what is left.
        if (queuedShas.length) await this.researchOriginalsKick();
        const stillWaiting = queuedShas.filter(sha => this.originalStillQueued(link.treeId, sha)).length;
        busy = false;
        this.closeMaterialDialog();
        this.renderAttachmentsList();
        // The person's materials show what was saved at once, then the research's own answer.
        if ('personId' in target) void this.materialsSaved(target.personId, saved);
        const name = 'personId' in target ? personSubtitle(target.personId).split(' · ')[0]
            : DataManager.getData().sources?.[target.sourceId]?.title ?? '';
        const ready = originalTargets('personId' in target ? { personId: target.personId } : { sourceId: target.sourceId }, DataManager.getData()).ready;
        const done = files.length - stillWaiting - failed.length;
        const sent = done - known;
        // The research had some already: said so (no task comes of them), never as "sent".
        const knownPart = known > 0 ? ` ${m.alreadyHadPart(known)}` : '';
        if (failed.length) {
            this.showToast(m.partialToast(done, files.length, failed[0].name, failed[0].why) + knownPart, 8000, { closable: true });
        } else if (stillWaiting > 0) {
            this.showToast((ready ? m.queuedToast(stillWaiting) : m.noIdToast(stillWaiting)) + knownPart, 6000, { closable: true });
        } else if (sent === 0 && known > 0) {
            // It had them: what it added from this send (a person, the note), or that it has them already.
            this.showToast(filledN > 0
                ? m.alreadyHadFilledToast(known, filled.person && filled.note ? m.filledBoth : filled.person ? m.filledPerson : m.filledNote)
                : m.alreadyHadToast(known), 6000, { closable: true });
        } else {
            // "Show": the person's materials (a source: the materials window).
            const show = this.materialsListOn() ? { action: { label: strings.materials.show,
                run: () => ('personId' in target ? this.showPersonMaterials(target.personId) : this.openMaterials()) } } : {};
            // Not sorted by itself (spec 130 K1.3): they wait in Materials, Sort with the agent… offered for them.
            const waits = !archive && this.researchIntakeSorting(link.researchId, taskedReplies) === 'manual';
            if (waits) {
                const ids = saved.map(f => f.id);
                const sort = this.materialsListOn() && this.materialSortGate() === 'on' && ids.length
                    ? { action: { label: this.materialSortWords().sort, ai: researchBridgeMark('material-sort') === 'bridgeAgent', run: () => void this.openSortForFiles(ids, 'personId' in target ? DataManager.getPerson(target.personId)?.refn : undefined) },
                        ...('action' in show ? { more: show.action } : {}) }
                    : show;
                this.showToast((list ? m.sentWaitToastList(sent, list.body.name) : m.sentWaitToast(sent, name, !('personId' in target))) + knownPart, 8000, { closable: true, ...sort });
                return;
            }
            const text = list
                ? archive ? m.savedArchiveToastList(sent, list.body.name, listCount) : m.sentToastList(sent, list.body.name, listCount)
                : archive ? m.savedArchiveToast(sent, name, !('personId' in target)) : m.sentToast(sent, name, !('personId' in target));
            this.showToast(text + knownPart, 6000, { closable: true, ...show });
        }
    },

    /**
     * Why a file of the material went nowhere: the app's own reason (it never reached the research),
     * or the research's when it refused the file (L3: in the app's language by its code).
     */
    materialWhy(outcome: QueueOutcome, researchId: string, sha: string): string {
        const m = strings.material;
        switch (outcome) {
            case 'refused': return mediaRefusalText(researchRefusalOf(sha), mediaCodesOn(this.researchStatusOf(researchId)?.features), m.whyRefused);
            case 'tooLarge': return m.whyTooLarge(formatBytesShort(this.researchMediaAccepts(researchId)?.maxBytes ?? 0));
            case 'noRoom': return m.whyNoRoom;
            case 'safari': return m.whySafari;
            case 'encrypted': return m.whyEncrypted;
            case 'notTaken': case 'notLinked': return m.whyNotTaken;
            default: return m.whyFailed;
        }
    },

    /** "Also add as an attachment": a preview in the tree like a normal attachment (an image or a PDF). */
    async attachMaterialFile(personId: PersonId, file: File, original: MediaOriginal): Promise<void> {
        try {
            let dataUrl: string;
            let mimeType: string;
            if (ATTACHMENT_IMAGE_TYPES.includes(file.type)) {
                dataUrl = await compressImageAttachment(file);
                mimeType = 'image/jpeg';
            } else if (file.type === 'application/pdf' && file.size <= MAX_PDF_BYTES) {
                dataUrl = await readFileAsDataUrl(file);
                mimeType = 'application/pdf';
            } else {
                return;
            }
            DataManager.addAttachment(personId, { name: file.name, mimeType, dataUrl, sizeBytes: dataUrlByteSize(dataUrl), original });
        } catch (err) {
            console.warn('Adding the material as an attachment failed', err);
        }
    },

    closeMaterialDialog(): void {
        closeConcernMenu();
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
        picked = [];
        rejected = 0;
    },
});
