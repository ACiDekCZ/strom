/**
 * Collaboration ("send to a relative"): the share dialog, the recipient's
 * welcome screen, the collaboration bar with the reply export, and the
 * reply-detection merge offer. Flow design: docs/PLAN_KOLABORACE.md.
 * Pure classification lives in src/share.ts. All envelope-borne content
 * (message, names) is escaped before display — it comes from a file.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { treeHasPrivatePictures } from '../houses.js';
import { bindOutputSwitches, outputSwitchHtml, outputSwitchOn } from './output-switch.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { SettingsManager } from '../settings.js';
import { AppExporter } from '../export.js';
import { MergerUI, mergeAnalysisLong, MERGE_ANALYSIS_LONG_AT } from '../merge/index.js';
import { classifyShareFile, replyProtectedIds } from '../share.js';
import { openingSurface, playHashList, tourHashScope } from '../browse-start.js';
import { playableLists, recommendBlock } from './person-list-alert-ui.js';
import { packetHeldBack, shareDateText, type ChangePacket, type HeldBackChange } from '../share-diff.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { formatFlexDate } from '../dates.js';
import { PRIVACY_ORDER, PrivacyMode, countLivingPersons, privacyModeLabel } from '../privacy.js';
import { bindPrivacyBlock, privacyBlockHtml, privacyBlockMode } from './privacy-block.js';
import { EmbeddedDataEnvelope, HeldBackEntry, HouseId, PersonId, SharePhotos, ShareRecord, StromData, TreeId } from '../types.js';
import type { BackPacket, OwnerChangeResult, ShareChoice } from '../share-owner.js';
import type { PacketSummary } from '../share-diff.js';
import type { SharedBack, Untaken } from '../shared-place-keys.js';
import { formatTreeSize } from '../format.js';
import { uiModule } from './module.js';
import { activatedElement, busyLocal, busyToast, runHeavy } from './busy.js';
import { imagesToAwait } from '../image-loads.js';
import { imagesBeforeOutput } from './output-images.js';
import { confirmMemoryForOutput } from './memory-limit-ui.js';
import { expandedData } from '../image-expand.js';
import { holdLeave } from './busy-leave.js';
import { autoGrowAll } from './autogrow.js';
import { helpMark } from './help-mark.js';
import { safeFileName } from '../filenames.js';
import { scopedExportData } from '../subtree.js';
import { SHARE_SIZE_WARN_BYTES, shareSizeSentence, shareSizeText, shareSizeWarns, type ShareSizeEstimate } from '../share-photos.js';
import { TreeNotWholeError, rethrowNotWhole } from '../whole-tree.js';

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const COLLAB_HIDE_KEY = (treeId: string) => `strom-collab-hide-${treeId}`;

/** The select's value of "Only the changes" for a named share (spec 179 K3.1). */
const OWNER_CHANGES = 'changes:';

/** The size line waits this long after a change before it counts (a quick click after another counts once). */
const SHARE_SIZE_DEBOUNCE_MS = 150;

/** The warning icon (the stroked triangle of index.html's warnings). */
const WARNING_ICON = '<span class="warning-icon" aria-hidden="true"><svg width="15" height="14" viewBox="0 0 15 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" focusable="false"><path d="M7.5 1.2 14 12.8H1z"/><path d="M7.5 5.4v3.4M7.5 10.5v.3" stroke-linecap="round"/></svg></span>';

export { SHARE_SIZE_WARN_BYTES, shareSizeText, shareSizeSentence, type ShareSizeEstimate };

/** A share's day with its year ("10. 12. 2026"): the unnamed share's name, the earlier shares' list. */
function shareFullDate(at: string | number | Date): string {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return '';
    const lang = getCurrentLanguage();
    return d.toLocaleDateString(lang, { day: 'numeric', month: lang === 'en' ? 'short' : 'numeric', year: 'numeric' });
}

/** A share's name: as typed, or the share of its date. */
function shareName(s: ShareRecord): string {
    return s.name || strings.share.unnamedShare(shareFullDate(s.createdAt));
}

/** What a share sent: the whole tree, the view's branch, a person's family tree, a list. */
function shareScopeText(s: ShareRecord): string {
    switch (s.scope) {
        case 'branch': return strings.share.scopeBranch;
        case 'person': return strings.exportMenu.personShare(s.scopeLabel ?? '');
        case 'list': return strings.exportMenu.listShare(s.scopeLabel ?? '');
        default: return strings.share.scopeWhole;
    }
}

/** What an owner's change file brings ("4 new people, 2 updated, 1 photo or file"). */
function ownerChangesWhat(s: PacketSummary): string {
    const d = strings.shareDiff;
    const parts = [
        s.newPersons.length ? d.newPeople(s.newPersons.length) : '',
        s.modifiedPersons.length ? d.updatedPeople(s.modifiedPersons.length) : '',
        s.mediaCount ? d.media(s.mediaCount) : '',
    ].filter(Boolean);
    return parts.length ? parts.join(', ') : d.fieldOther;
}

export const shareUiMethods = uiModule({
    /** Pending reply lineage when sharing back from the collaboration bar. */
    shareReplyToExportId: null as string | null,
    /** Reply envelope captured from an in-app HTML import (web-app sender path). */
    pendingReplyEnvelope: null as EmbeddedDataEnvelope | null,
    /** Change packet awaiting Accept / Review in the preview dialog. */
    pendingChangePacket: null as import('../share-diff.js').ChangePacket | null,
    /** The baseline the pending packet was built against (for the merge path). */
    pendingChangePacketBase: null as StromData | null,
    /** That baseline's key, and whether the packet is the owner's change file to the relative's tree (spec 179 K3.1). */
    pendingChangePacketTarget: null as { treeId: TreeId; baseKey: string; fromOwner: boolean } | null,
    /** The person's family tree (Export's person scope, spec 093 §10) or the list (its list scope, spec 166 N10) the share dialog sends. */
    sharePersonScope: null as { kind: 'person' | 'list'; ids: Set<PersonId>; defaultPersonId?: PersonId; name: string } | null,
    /** The protection of the living the share dialog has (spec 151 §3): the Settings' default until chosen by hand. */
    sharePrivacyMode: 'initials' as PrivacyMode,
    sharePrivacyTouched: false,
    /** The protection the original share was written with (for "Only the changes"); null: not known. */
    shareChangesPrivacy: null as PrivacyMode | null,
    /** The living people of each scope, counted once per opening (B2). */
    shareLivingCounts: new Map<string, number>(),
    /** The tree's named shares as the dialog offers them (spec 179 K3.1), newest first; read at each opening. */
    shareChoices: [] as ShareChoice[],
    /** Each share's change file, worked out once per opening (its counts and size). */
    shareOwnerPreviews: new Map<string, Promise<OwnerChangeResult>>(),
    /** The list "Earlier shares" is open. */
    shareEarlierOpen: false,
    /** The newest sentence under the select (a later one wins over a slower earlier one). */
    shareSumToken: 0,
    /** The share's photos (spec 179 §4): the last choice at each opening. */
    sharePhotos: 'small' as SharePhotos,
    /** The size line's count under way (a newer one stops it) and its wait. */
    shareSizeAbort: null as AbortController | null,
    shareSizeTimer: null as ReturnType<typeof setTimeout> | null,
    /**
     * A relative's "Send back" (spec 179 §1): the tree has the share's baseline,
     * the dialog is two tiles (Only the changes, The whole tree), no choice of
     * protection. Set at the opening of a reply until the baseline is looked at.
     */
    shareBackMode: false,
    /** The share's protection (the baseline's); null: not known or no baseline. */
    shareBackPrivacy: null as PrivacyMode | null,
    /** The change file worked out at the opening (null while counting, or none). */
    shareBackPacket: null as BackPacket | null,
    /** The newest count of the change file (a later one wins). */
    shareBackToken: 0,
    /** What the whole tree would weigh (the tile's "about …"); null while counting. */
    shareBackWholeBytes: null as number | null,
    shareBackWholeAbort: null as AbortController | null,

    // ==================== SHARE DIALOG ====================

    showShareDialog(replyToExportId?: string, scoped?: { kind: 'view' | 'list' | 'person'; ids: ReadonlySet<PersonId>; defaultPersonId?: PersonId; name: string }): void {
        const modal = document.getElementById('share-modal');
        if (!modal) return;
        this.shareReplyToExportId = replyToExportId ?? null;
        // A person's family tree (spec 093 §10) or a list (spec 166 N10) from the export dialog: its own choice of what to send.
        this.sharePersonScope = scoped?.kind === 'person' || scoped?.kind === 'list'
            ? { kind: scoped.kind, ids: new Set(scoped.ids), ...(scoped.defaultPersonId ? { defaultPersonId: scoped.defaultPersonId } : {}), name: scoped.name } : null;

        const nameInput = document.getElementById('share-sender-name') as HTMLInputElement | null;
        if (nameInput) nameInput.value = SettingsManager.getSenderName();
        const msgInput = document.getElementById('share-message') as HTMLTextAreaElement | null;
        if (msgInput) msgInput.value = '';
        const pwdInput = document.getElementById('share-password') as HTMLInputElement | null;
        if (pwdInput) pwdInput.value = '';
        const recipient = document.getElementById('share-recipient') as HTMLInputElement | null;
        if (recipient) recipient.value = '';
        this.shareChoices = [];
        this.shareOwnerPreviews = new Map();
        this.shareEarlierOpen = false;
        this.renderShareChoices();
        // The protection of the living (spec 151 §3): the Settings' default at each opening.
        this.sharePrivacyMode = SettingsManager.getOutputPrivacy();
        this.sharePrivacyTouched = false;
        this.shareChangesPrivacy = null;
        this.shareLivingCounts = new Map();
        this.sharePhotos = SettingsManager.getSharePhotos();
        const photosHost = document.getElementById('share-photos-section');
        if (photosHost) this.renderSharePhotos(photosHost, this.sharePhotos, (mode) => this.onSharePhotosChange(mode));
        // "Also private pictures" (spec 145 T15): a tree with a house portrait for private use; off at each opening.
        const privHost = document.getElementById('share-private-section');
        if (privHost) {
            const P = strings.houses.portrait;
            privHost.hidden = !treeHasPrivatePictures(DataManager.getData());
            privHost.innerHTML = privHost.hidden ? '' : outputSwitchHtml('share-private', P.privateOut, P.privateOutHint, false);
            if (!privHost.dataset.bound) { privHost.dataset.bound = '1'; bindOutputSwitches(privHost); }
        }
        const scope = document.getElementById('share-scope') as HTMLSelectElement | null;
        const personOpt = document.getElementById('share-scope-person') as HTMLOptionElement | null;
        if (personOpt) {
            personOpt.hidden = !this.sharePersonScope;
            personOpt.disabled = !this.sharePersonScope;
            const own = this.sharePersonScope;
            personOpt.textContent = !own ? '' : own.kind === 'list' ? strings.exportMenu.listShare(own.name) : strings.exportMenu.personShare(own.name);
        }
        if (scope) scope.value = this.sharePersonScope ? 'person' : scoped?.kind === 'view' ? 'branch' : replyToExportId ? 'changes' : 'whole';
        // A reply (spec 179 §1): the form "Send back" until the baseline is looked at (refreshShareScopeOption).
        this.shareBackMode = !!replyToExportId;
        this.shareBackPrivacy = null;
        this.shareBackPacket = null;
        this.shareBackToken++;
        this.shareBackWholeBytes = null;
        this.shareBackWholeAbort?.abort();
        this.shareBackWholeAbort = null;
        this.renderShareBack();
        // Reveal "send only changes" only when a baseline exists for this tree.
        void this.refreshShareScopeOption();
        this.onShareScopeChange();
        // Neither the whole tree nor a branch carries the links shown only in the view.
        this.renderViewLinksNote(modal.querySelector('.modal-description'));

        modal.classList.add('active');
        autoGrowAll(modal, '#share-message');
    },

    /** Show the "only changes" scope option when a usable baseline exists. */
    async refreshShareScopeOption(): Promise<void> {
        const opt = document.getElementById('share-scope-changes') as HTMLOptionElement | null;
        if (!opt) return;
        const treeId = TreeManager.getActiveTreeId();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId) : null;
        let show = false;
        let privacy: PrivacyMode | null = null;
        if (meta?.receivedExportId) {
            const { hasBaseline, getBaselinePrivacy } = await import('../share-baselines.js');
            show = await hasBaseline(meta.receivedExportId);
            if (show) privacy = await getBaselinePrivacy(meta.receivedExportId);
        }
        opt.style.display = show ? '' : 'none';
        this.shareChangesPrivacy = privacy;
        if (this.shareReplyToExportId && meta?.receivedExportId === this.shareReplyToExportId) {
            // Send back (spec 179 §1): with the baseline the two tiles; without it only the whole tree.
            this.shareBackMode = show;
            this.shareBackPrivacy = privacy;
            const select = document.getElementById('share-scope') as HTMLSelectElement | null;
            if (select && !show) select.value = 'whole';
            this.renderShareBack();
            if (show) {
                this.computeShareBackPacket();
                this.estimateShareBackWhole();
            }
            this.onShareScopeChange();
        }
        if ((document.getElementById('share-scope') as HTMLSelectElement | null)?.value === 'changes') this.renderSharePrivacyBlock();
        // The tree's named shares (spec 179 K3.1); not offered when a relative sends the tree back.
        const { listShareChoices } = await import('../share-owner.js');
        const choices = treeId && !this.shareReplyToExportId ? await listShareChoices(treeId) : [];
        if (TreeManager.getActiveTreeId() !== treeId) return;
        this.shareChoices = choices;
        const select = document.getElementById('share-scope') as HTMLSelectElement | null;
        const before = select?.value;
        this.renderShareChoices();
        if (select && select.value !== before) this.onShareScopeChange();
        else void this.renderShareScopeSum();
    },

    /**
     * The named shares in the dialog (spec 179 K3.1): the group "Only the
     * changes since an earlier share" of the select (a share that can take
     * only the whole file is there, off), the link "Earlier shares (N)" and
     * its list. None in an older index: the select as before.
     */
    renderShareChoices(): void {
        const select = document.getElementById('share-scope') as HTMLSelectElement | null;
        if (!select) return;
        const choices = this.shareChoices;
        let group = document.getElementById('share-scope-shares') as HTMLOptGroupElement | null;
        if (!choices.length) {
            group?.remove();
        } else {
            if (!group) {
                group = document.createElement('optgroup');
                group.id = 'share-scope-shares';
                select.appendChild(group);
            }
            group.label = strings.share.changesGroup;
            const selected = select.value;
            group.replaceChildren(...choices.map(c => {
                const o = document.createElement('option');
                o.value = OWNER_CHANGES + c.exportId;
                const d = shareDateText(Date.parse(c.createdAt));
                o.textContent = c.hasBaseline ? strings.share.changesFor(shareName(c), d, shareScopeText(c)) : strings.share.wholeOnly(shareName(c), d);
                o.disabled = !c.hasBaseline;
                return o;
            }));
            if (selected && [...select.options].some(o => o.value === selected && !o.disabled)) select.value = selected;
        }
        if (!select.value || select.selectedOptions[0]?.disabled) select.value = 'whole';
        this.renderShareEarlier();
    },

    /** The link "Earlier shares (N)" and, open, its list: rename in place, delete the record. */
    renderShareEarlier(): void {
        const toggle = document.getElementById('share-earlier-toggle') as HTMLButtonElement | null;
        const list = document.getElementById('share-earlier-list') as HTMLUListElement | null;
        if (!toggle || !list) return;
        const choices = this.shareChoices;
        const n = choices.length;
        const open = this.shareEarlierOpen && n > 0;
        toggle.hidden = n === 0;
        toggle.textContent = open ? strings.share.earlierHide : strings.share.earlier(n);
        toggle.setAttribute('aria-expanded', String(open));
        list.hidden = !open;
        list.setAttribute('aria-label', strings.share.earlier(n));
        if (!open) { list.replaceChildren(); return; }
        const s = strings.share;
        list.innerHTML = choices.map(c => `<li data-export-id="${esc(c.exportId)}">`
            + `<span class="sh-who">${esc(shareName(c))}</span>`
            + `<span class="sh-acts"><button type="button" class="link-button" data-share-act="rename">${esc(s.rename)}</button>`
            + `<button type="button" class="link-button" data-share-act="delete">${esc(s.deleteRecord)}</button></span>`
            + `<span class="sh-meta">${esc(s.recordMeta(shareFullDate(c.createdAt), shareScopeText(c), privacyModeLabel(c.privacy), c.hasBaseline))}</span>`
            + '</li>').join('');
        list.onclick = (e) => {
            const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-share-act]');
            const li = btn?.closest<HTMLLIElement>('li[data-export-id]');
            if (!btn || !li) return;
            const exportId = li.dataset.exportId ?? '';
            if (btn.dataset.shareAct === 'rename') this.startShareRename(li, exportId);
            else void this.deleteShareRecord(exportId);
        };
    },

    toggleShareEarlier(): void {
        this.shareEarlierOpen = !this.shareEarlierOpen;
        this.renderShareEarlier();
    },

    /** Rename a share in place: Enter or leaving the field keeps the name, Escape keeps the old one. */
    startShareRename(li: HTMLElement, exportId: string): void {
        const treeId = TreeManager.getActiveTreeId();
        const who = li.querySelector('.sh-who');
        const share = this.shareChoices.find(c => c.exportId === exportId);
        if (!treeId || !who || !share) return;
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 60;
        input.value = share.name ?? '';
        input.setAttribute('aria-label', strings.share.recipientLabel);
        who.replaceChildren(input);
        input.focus();
        input.select();
        let done = false;
        const finish = (keep: boolean) => {
            if (done) return;
            done = true;
            if (keep && input.value.trim() !== (share.name ?? '')) TreeManager.renameShare(treeId, exportId, input.value);
            void this.refreshShareScopeOption();
        };
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            finish(e.key === 'Enter');
        });
        input.addEventListener('blur', () => finish(true));
    },

    /** Delete a share's record and its kept state (asked first): only the whole file can go to it then. */
    async deleteShareRecord(exportId: string): Promise<void> {
        const treeId = TreeManager.getActiveTreeId();
        const share = this.shareChoices.find(c => c.exportId === exportId);
        if (!treeId || !share) return;
        const s = strings.share;
        if (!await this.showConfirm(s.deleteRecordConfirm(shareName(share)), s.deleteRecord, { confirmLabel: s.deleteRecord, variant: 'danger' })) return;
        await TreeManager.deleteShare(treeId, exportId);
        for (const key of [...this.shareOwnerPreviews.keys()]) if (key.startsWith(`${exportId}|`)) this.shareOwnerPreviews.delete(key);
        await this.refreshShareScopeOption();
    },

    /** The change file for a share, worked out once per opening (spec 179 K3.1). */
    shareOwnerPreview(exportId: string): Promise<OwnerChangeResult> {
        const photos = this.sharePhotos;
        const key = `${exportId}|${photos}`;
        const known = this.shareOwnerPreviews.get(key);
        if (known) return known;
        const made = (async (): Promise<OwnerChangeResult> => {
            const treeId = TreeManager.getActiveTreeId();
            if (!treeId) return { ok: false, reason: 'noShare' };
            const { ownerChangePreview } = await import('../share-owner.js');
            const treeName = TreeManager.getTreeMetadata(treeId)?.name;
            return ownerChangePreview(treeId, exportId, await expandedData(DataManager.getData()), { photos, ...(treeName ? { treeName } : {}) });
        })().catch((err: unknown): OwnerChangeResult => {
            // Not kept: asked again once the tree is whole.
            if (err instanceof TreeNotWholeError) this.shareOwnerPreviews.delete(key);
            rethrowNotWhole(err);
            return { ok: false, reason: 'noBaseline' };
        });
        this.shareOwnerPreviews.set(key, made);
        return made;
    },

    /**
     * The muted sentence under the select (spec 179 K3.1): for "Only the
     * changes for …" what changed since and the file's size (nothing changed:
     * the button stays off); for the whole tree to a recipient whose share can
     * take only the changes, the offer "Send only the changes"; to one whose
     * share's state is no longer kept, that the whole file goes.
     */
    async renderShareScopeSum(): Promise<void> {
        const sum = document.getElementById('share-scope-sum');
        const btn = document.getElementById('share-submit') as HTMLButtonElement | null;
        const select = document.getElementById('share-scope') as HTMLSelectElement | null;
        if (!sum || !select) return;
        const token = ++this.shareSumToken;
        const scope = select.value;
        const show = (html: string | null, text?: string) => {
            sum.hidden = html === null && !text;
            if (html !== null) sum.innerHTML = html;
            else sum.textContent = text ?? '';
        };
        if (this.shareReplyToExportId) {
            // Send back (spec 179 §1): the sentence at the top says it; without the baseline only the whole tree goes.
            if (this.shareBackMode) { show(null); this.renderShareBackTexts(); }
            else { if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); } show(null, strings.share.backNoBaseline); }
            return;
        }
        if (btn) btn.disabled = false;
        if (scope.startsWith(OWNER_CHANGES)) {
            const exportId = scope.slice(OWNER_CHANGES.length);
            show(null, strings.share.changesCounting);
            if (btn) btn.disabled = true;
            const res = await this.shareOwnerPreview(exportId);
            if (token !== this.shareSumToken) return;
            if (!res.ok) {
                const c = this.shareChoices.find(x => x.exportId === exportId);
                show(null, c ? strings.share.noBaseline(shareName(c), shareDateText(Date.parse(c.createdAt))) : '');
                return;
            }
            const since = shareDateText(res.since);
            if (res.empty) { show(null, strings.share.changesNone(since)); return; }
            show(strings.share.changesSince(esc(since), `<b>${esc(ownerChangesWhat(res.summary))}</b>`,
                esc(formatTreeSize(res.size, getCurrentLanguage())), esc(shareDateText(Date.parse(res.share.createdAt)))));
            this.showSharePacketPhotos(res.photoCount);
            if (btn) btn.disabled = false;
            return;
        }
        const typed = (document.getElementById('share-recipient') as HTMLInputElement | null)?.value.trim().toLocaleLowerCase() ?? '';
        const share = scope === 'whole' && typed && !this.shareReplyToExportId
            ? this.shareChoices.find(c => c.scope === 'whole' && c.name?.trim().toLocaleLowerCase() === typed) : undefined;
        if (share?.hasBaseline) {
            show(null);
            const res = await this.shareOwnerPreview(share.exportId);
            if (token !== this.shareSumToken || !res.ok || res.empty) return;
            show(`${strings.share.suggestChanges(esc(shareName(share)), esc(shareDateText(res.since)), esc(formatTreeSize(res.size, getCurrentLanguage())))} `
                + `<button type="button" class="link-button" id="share-suggest-changes">${esc(strings.share.suggestChangesBtn)}</button>`);
            sum.querySelector('#share-suggest-changes')?.addEventListener('click', () => {
                select.value = OWNER_CHANGES + share.exportId;
                this.onShareScopeChange();
                select.focus();
            });
            return;
        }
        if (share?.reason === 'noBaseline') {
            show(null, strings.share.noBaseline(shareName(share), shareDateText(Date.parse(share.createdAt))));
            return;
        }
        show(null);
    },

    /** The recipient typed: the offer of only the changes follows the name. */
    onShareRecipientInput(): void {
        void this.renderShareScopeSum();
    },

    /** The living people of what a scope sends (B2): the tree, the view's branch or the person's family tree. */
    shareLivingCount(scope: string): number {
        const known = this.shareLivingCounts.get(scope);
        if (known !== undefined) return known;
        const data = scope === 'branch' ? TreeRenderer.getFocusedData()
            : scope === 'person' && this.sharePersonScope ? scopedExportData(DataManager.getData(), this.sharePersonScope)
                : DataManager.getData();
        const n = data ? countLivingPersons(data) : 0;
        this.shareLivingCounts.set(scope, n);
        return n;
    },

    /**
     * The block "Protecting living people" of the share dialog (spec 151 §3):
     * the Settings' default (or the mode chosen by hand). A reply ("Send
     * back") and "Only the changes" choose nothing (spec 179 §1): one line
     * that the share's protection stays and the people added here go whole.
     */
    renderSharePrivacyBlock(): void {
        const host = document.getElementById('share-privacy-section');
        if (!host) return;
        const scope = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value || 'whole';
        if (this.shareReplyToExportId || scope === 'changes') {
            // Send back (spec 179 §1, K1.1) and "Only the changes" of a tree from a share: no choice of protection,
            // the share's stays. One line when the share protected the living (or its protection is not known),
            // none without the baseline.
            host.replaceChildren();
            const privacy = this.shareReplyToExportId ? this.shareBackPrivacy : this.shareChangesPrivacy;
            if ((this.shareBackMode || scope === 'changes') && privacy !== 'full') {
                const line = document.createElement('p');
                line.className = 'pv-line';
                line.id = 'share-back-keep';
                line.append(strings.share.backKeep, ' ', helpMark('privacy'));
                host.append(line);
            }
            return;
        }
        const owned = scope.startsWith(OWNER_CHANGES) ? this.shareChoices.find(c => OWNER_CHANGES + c.exportId === scope) : undefined;
        if (owned) {
            // "Only the changes for …" (spec 179 K3.1): the share's protection, not chosen again.
            const line = strings.share.samePrivacyAs(esc(shareDateText(Date.parse(owned.createdAt))), `<b>${esc(privacyModeLabel(owned.privacy))}</b>`);
            host.innerHTML = privacyBlockHtml({
                name: 'share-privacy', mode: owned.privacy, origin: null, heading: 'field',
                living: this.shareLivingCount('whole'), noCount: true, line,
            });
            bindPrivacyBlock(host, () => {});
            return;
        }
        host.innerHTML = privacyBlockHtml({
            name: 'share-privacy', mode: this.sharePrivacyMode, origin: this.sharePrivacyTouched ? null : 'settings',
            heading: 'field', living: this.shareLivingCount(scope),
        });
        bindPrivacyBlock(host, (mode) => {
            this.sharePrivacyMode = mode;
            this.sharePrivacyTouched = true;
            // Chosen by hand: no longer "default from Settings".
            host.querySelector('.pv-origin')?.remove();
        });
    },

    /** Change-packets carry no password and keep the original share's protection (spec 151 §3). */
    onShareScopeChange(): void {
        const scope = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value ?? 'whole';
        const isChanges = scope === 'changes';
        const owner = scope.startsWith(OWNER_CHANGES);
        const pwd = (document.getElementById('share-password') as HTMLElement | null)?.closest('.form-group') as HTMLElement | null;
        if (pwd) pwd.style.display = isChanges || owner ? 'none' : '';
        // Shared with (spec 179 K3.1): a new share only, not a change file nor a file sent back.
        const recipient = document.getElementById('share-recipient-group');
        if (recipient) recipient.hidden = isChanges || owner || !!this.shareReplyToExportId;
        const submit = document.getElementById('share-submit');
        if (submit) {
            const key = owner ? 'saveChanges' : this.shareBackMode && isChanges ? 'backSave' : 'createFile';
            submit.dataset.i18n = `share.${key}`;
            submit.textContent = strings.share[key];
        }
        this.renderSharePrivacyBlock();
        // One narration line explaining where the change file should go.
        const hint = document.getElementById('share-changes-hint') as HTMLElement | null;
        if (hint) hint.style.display = isChanges && !this.shareBackMode ? '' : 'none';
        this.markShareBackScope();
        void this.renderShareScopeSum();
        this.updateShareSize();
    },

    // ==================== SEND BACK (spec 179 §1) ====================

    /**
     * The share dialog's form for a reply (spec 179 §1): "Send back: {sender}",
     * the sentence of what goes, "What to send" as two tiles (the select
     * hidden, its value set from them), the photos under them. Outside a
     * reply the dialog as for a new share; a reply without the baseline offers
     * the whole tree alone.
     */
    renderShareBack(): void {
        const modal = document.getElementById('share-modal');
        if (!modal) return;
        const back = this.shareBackMode;
        const reply = !!this.shareReplyToExportId;
        const s = strings.share;
        modal.classList.toggle('is-back', back);
        const title = modal.querySelector<HTMLElement>('.modal-header h2');
        if (title) {
            if (reply) {
                const treeId = TreeManager.getActiveTreeId();
                const sender = (treeId ? TreeManager.getTreeMetadata(treeId)?.receivedFrom?.trim() : '') || s.unknownSender;
                title.removeAttribute('data-i18n');
                title.textContent = s.backTitle(sender);
            } else {
                title.dataset.i18n = 'share.dialogTitle';
                title.textContent = s.dialogTitle;
            }
        }
        const desc = modal.querySelector<HTMLElement>('.modal-description');
        if (desc && !back) {
            desc.dataset.i18n = 'share.dialogIntro';
            desc.textContent = s.dialogIntro;
        } else desc?.removeAttribute('data-i18n');
        // A reply without the baseline: the whole tree only (no branch, no person's tree).
        const branch = modal.querySelector<HTMLOptionElement>('#share-scope option[value="branch"]');
        if (branch) { branch.hidden = reply; branch.disabled = reply; }
        const group = document.getElementById('share-scope-group');
        if (group) group.hidden = back;
        const host = document.getElementById('share-back-scope');
        if (host) {
            host.hidden = !back;
            if (back && !host.firstChild) {
                const tile = (v: 'changes' | 'whole') => `<label class="sel-opt merge-s1-scope" data-sel-form="tile" data-back-scope="${v}">`
                    + `<input type="radio" name="share-back-scope" value="${v}">`
                    + '<span class="merge-s1-scope-text"><span class="merge-s1-scope-title"></span><span class="merge-s1-scope-desc"></span></span></label>';
                host.innerHTML = `<label id="share-back-scope-h">${esc(s.scopeLabel)}</label>`
                    + `<div class="merge-s1-scopes" role="radiogroup" aria-labelledby="share-back-scope-h">${tile('changes')}${tile('whole')}</div>`;
                host.addEventListener('change', (e) => {
                    const v = (e.target as HTMLInputElement).value;
                    const select = document.getElementById('share-scope') as HTMLSelectElement | null;
                    if (!select || (v !== 'changes' && v !== 'whole')) return;
                    select.value = v;
                    this.onShareScopeChange();
                });
            }
        }
        // The photos under "What to send" (the whole tree's file), elsewhere before the password.
        const photos = document.getElementById('share-photos-section');
        const pwd = document.getElementById('share-password')?.closest('.form-group');
        if (photos && host && pwd) {
            if (back) { if (host.nextElementSibling !== photos) host.after(photos); }
            else if (pwd.previousElementSibling !== photos) pwd.before(photos);
        }
        this.markShareBackScope();
    },

    /** The tile of the select's value chosen. */
    markShareBackScope(): void {
        if (!this.shareBackMode) return;
        const v = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value;
        document.querySelectorAll<HTMLInputElement>('#share-back-scope input[name="share-back-scope"]').forEach(i => { i.checked = i.value === v; });
    },

    /**
     * The sentence at the top, the tiles' lines and the button of "Send
     * back" (spec 179 §1): the change file's counts and size, "Nothing has
     * changed" (the button off), "Counting the changes…" (the button busy), or
     * the whole tree's size.
     */
    renderShareBackTexts(): void {
        if (!this.shareBackMode) return;
        const s = strings.share;
        const desc = document.querySelector<HTMLElement>('#share-modal .modal-description');
        const btn = document.getElementById('share-submit') as HTMLButtonElement | null;
        const scope = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value;
        const bp = this.shareBackPacket;
        const counting = !bp;
        const whole = this.shareBackWholeBytes === null ? null : esc(shareSizeText(this.shareBackWholeBytes));
        const changesLine = counting ? s.backCounting : bp.empty ? s.backNothing : s.backChangesSize(shareSizeText(bp.size));
        const host = document.getElementById('share-back-scope');
        const tileText = (v: string, title: string, line: string) => {
            const tile = host?.querySelector(`[data-back-scope="${v}"]`);
            const t = tile?.querySelector('.merge-s1-scope-title');
            const d = tile?.querySelector('.merge-s1-scope-desc');
            if (t) t.textContent = title;
            if (d) d.textContent = line;
        };
        tileText('changes', s.backChanges, changesLine);
        tileText('whole', s.backWhole(this.shareBackWholeBytes === null ? null : shareSizeText(this.shareBackWholeBytes)), s.backWholeWhy);
        if (scope === 'whole') {
            if (desc) desc.innerHTML = s.backWholeSummary(whole);
            if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
            return;
        }
        if (desc) {
            if (counting || bp.empty) desc.textContent = changesLine;
            else desc.innerHTML = s.backSummary(bp.summary.newPersons.length, bp.summary.modifiedPersons.length, bp.photos, esc(shareSizeText(bp.size)));
        }
        if (btn) {
            btn.disabled = counting || bp.empty;
            if (counting) btn.setAttribute('aria-busy', 'true');
            else btn.removeAttribute('aria-busy');
        }
    },

    /** Work out the change file of "Send back" after the dialog is up (the photos as chosen). */
    computeShareBackPacket(): void {
        const token = ++this.shareBackToken;
        this.shareBackPacket = null;
        this.renderShareBackTexts();
        const treeId = TreeManager.getActiveTreeId();
        if (!treeId) return;
        setTimeout(() => {
            if (token !== this.shareBackToken) return;
            void this.buildBackPacket(treeId).then((bp) => {
                if (token !== this.shareBackToken || !this.shareBackMode) return;
                if (!bp) {
                    // The baseline went meanwhile: only the whole tree.
                    this.shareBackMode = false;
                    const select = document.getElementById('share-scope') as HTMLSelectElement | null;
                    if (select) select.value = 'whole';
                    this.renderShareBack();
                    this.onShareScopeChange();
                    return;
                }
                this.shareBackPacket = bp;
                this.renderShareBackTexts();
            }, () => {
                if (token === this.shareBackToken) this.shareBackPacket = null;
            });
        }, 0);
    },

    /** What the whole tree would weigh (the tile "The whole tree (about …)"). */
    estimateShareBackWhole(): void {
        this.shareBackWholeAbort?.abort();
        const abort = new AbortController();
        this.shareBackWholeAbort = abort;
        void this.estimateShareSize('whole', this.sharePhotos, abort.signal).then((e) => {
            if (abort.signal.aborted) return;
            this.shareBackWholeBytes = e.total;
            this.renderShareBackTexts();
        }, () => { /* stopped, or not known: the tile without a size */ });
    },

    /**
     * The protected houses a whole file sent back to the share `exportId`
     * loses under `mode` (spec 179 K5.2, heldBackHousesOfReply); none
     * without the share's baseline.
     */
    async replyHeldHouses(exportId: string, mode: PrivacyMode): Promise<HeldBackChange[]> {
        const { loadBaseline } = await import('../share-baselines.js');
        const base = await loadBaseline(exportId);
        if (!base) return [];
        const { heldBackHousesOfReply } = await import('../share-diff.js');
        return heldBackHousesOfReply(base, DataManager.getData(), mode);
    },

    /**
     * The relative's change file (spec 179 §1): the tree against the share's
     * baseline with the share's protection, the new and changed photos as
     * chosen. null: no baseline.
     */
    async buildBackPacket(treeId: TreeId, senderName?: string, senderMessage?: string): Promise<BackPacket | null> {
        const meta = TreeManager.getTreeMetadata(treeId);
        const baseId = meta?.receivedExportId;
        if (!baseId) return null;
        const { loadBaseline, getBaselinePrivacy, getBaselineSeq } = await import('../share-baselines.js');
        const base = await loadBaseline(baseId);
        if (!base) return null;
        const { relativeBackPacket } = await import('../share-owner.js');
        const privacy = await getBaselinePrivacy(baseId);
        // The owner's change file the baseline is the state after (spec 179 K3.1): the owner diffs against the same state.
        const baseSeq = await getBaselineSeq(baseId);
        const treeName = meta?.name;
        return relativeBackPacket(base, await expandedData(DataManager.getData()), privacy, {
            baseExportId: baseId, ...(senderName ? { senderName } : {}), ...(senderMessage ? { senderMessage } : {}),
            ...(treeName ? { treeName } : {}), ...(baseSeq ? { baseSeq } : {}),
        }, this.sharePhotos);
    },

    // ==================== PHOTOS AND SIZE (spec 179 §4) ====================

    /**
     * The row Photos (Smaller · Full size · No photos) and, under it, the
     * size line and its warning into `host` (spec 179 §4). Reused by the
     * relative's "Send back" (the whole tree). `onChange` gets the choice.
     */
    renderSharePhotos(host: HTMLElement, mode: SharePhotos, onChange: (mode: SharePhotos) => void): void {
        const s = strings.share;
        const id = `${host.id || 'sh'}-label`;
        const opt = (m: SharePhotos, label: string) => `<button type="button" class="sel-opt" data-sel-form="seg" data-photos="${m}" aria-pressed="${m === mode}">${esc(label)}</button>`;
        host.innerHTML = '<div class="form-group sh-photos">'
            + `<label id="${id}">${esc(s.photosLabel)}</label>`
            + `<div class="sel-seg sh-seg" role="radiogroup" aria-labelledby="${id}">`
            + opt('small', s.photosSmall) + opt('full', s.photosFull) + opt('none', s.photosNone) + '</div>'
            + '<p class="sh-sum" data-sh-size aria-live="polite" hidden></p>'
            + '<p class="sh-warn" data-sh-warn role="status" hidden></p></div>';
        host.querySelector('.sh-seg')?.addEventListener('click', (e) => {
            const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-photos]');
            if (!btn) return;
            onChange(btn.dataset.photos as SharePhotos);
        });
    },

    /** Mark the chosen cell of a photo row. */
    markSharePhotos(host: HTMLElement, mode: SharePhotos): void {
        host.querySelectorAll<HTMLButtonElement>('button[data-photos]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.photos === mode)));
    },

    /** A photo choice in the share dialog: kept for next time, the size or the change file worked out again. */
    onSharePhotosChange(mode: SharePhotos): void {
        this.sharePhotos = mode;
        SettingsManager.setSharePhotos(mode);
        const host = document.getElementById('share-photos-section');
        if (host) this.markSharePhotos(host, mode);
        const scope = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value ?? 'whole';
        // A change file's photos change its size too (the sentence under the select).
        if (scope.startsWith(OWNER_CHANGES) || this.shareChoices.length) void this.renderShareScopeSum();
        if (this.shareBackMode) {
            // Send back: the change file's photos and the whole tree's size follow the choice.
            this.computeShareBackPacket();
            this.shareBackWholeBytes = null;
            if (scope === 'changes') this.estimateShareBackWhole();
            else this.renderShareBackTexts();
        }
        this.updateShareSize();
    },

    /** The change file's photo line (spec 179 §4): only the new and changed ones, as chosen. */
    showSharePacketPhotos(count: number): void {
        const host = document.getElementById('share-photos-section');
        const line = host?.querySelector<HTMLElement>('[data-sh-size]');
        if (!line) return;
        const s = strings.share;
        line.textContent = this.sharePhotos === 'none' ? s.packetPhotosOff
            : count ? s.packetPhotos(count, this.sharePhotos === 'small') : s.packetPhotosNone;
        line.hidden = false;
    },

    /**
     * The size line of the share dialog after a change of the scope or the
     * photos (spec 179 §4): counted after SHARE_SIZE_DEBOUNCE_MS, an older
     * count stopped. "Only the changes" (a reply's change file) shows no row;
     * an owner's change file says its photos instead (showSharePacketPhotos).
     */
    updateShareSize(): void {
        const host = document.getElementById('share-photos-section');
        if (!host) return;
        if (this.shareSizeTimer) clearTimeout(this.shareSizeTimer);
        this.shareSizeTimer = null;
        this.shareSizeAbort?.abort();
        this.shareSizeAbort = null;
        const scope = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value ?? 'whole';
        host.hidden = scope === 'changes';
        const line = host.querySelector<HTMLElement>('[data-sh-size]');
        const warn = host.querySelector<HTMLElement>('[data-sh-warn]');
        if (!line || !warn) return;
        warn.hidden = true;
        if (scope === 'changes') return;
        if (scope.startsWith(OWNER_CHANGES)) { line.hidden = true; return; }
        line.textContent = strings.share.sizeCounting;
        line.hidden = false;
        const abort = new AbortController();
        this.shareSizeAbort = abort;
        const photos = this.sharePhotos;
        this.shareSizeTimer = setTimeout(() => {
            this.shareSizeTimer = null;
            void this.estimateShareSize(scope, photos, abort.signal).then((e) => {
                if (abort.signal.aborted) return;
                line.innerHTML = shareSizeSentence(e);
                if (this.shareBackMode && scope === 'whole') { this.shareBackWholeBytes = e.total; this.renderShareBackTexts(); }
                this.showShareSizeWarning(warn, e.total, photos, scope);
            }, () => {
                // Stopped by a newer count, or the estimate failed: no line (nothing else changes).
                if (!abort.signal.aborted) line.hidden = true;
            });
        }, SHARE_SIZE_DEBOUNCE_MS);
    },

    /**
     * What a share's file will weigh (spec 179 §4): the app (its page,
     * measured once), the scope's data and its files with the photo choice
     * (share-photos.ts estimateShareData, in batches; `signal` stops it).
     */
    async estimateShareSize(scope: string, photos: SharePhotos, signal?: AbortSignal): Promise<ShareSizeEstimate> {
        const whole = DataManager.getData();
        const person = scope === 'person' ? this.sharePersonScope : null;
        const data = scope === 'branch' ? TreeRenderer.getFocusedData() : person ? scopedExportData(whole, person) : whole;
        if (!data) throw new Error('No data');
        const { estimateShareData, countImageFiles } = await import('../share-photos.js');
        const { ensureImageMeta } = await import('../media-pool.js');
        const d = await estimateShareData(data, photos, { signal, ensureMeta: ensureImageMeta });
        const app = AppExporter.appBytes();
        const scoped = data !== whole;
        return {
            total: app + d.bytes, app, rest: d.bytes, photos: d.photos, persons: d.persons,
            scoped, treePhotos: scoped ? countImageFiles(whole, photos) : d.photos,
        };
    },

    /**
     * Over SHARE_SIZE_WARN_BYTES: the warning line with the quick changes
     * (smaller photos, no photos, only the changes when a share can take
     * them). The Create button stays.
     */
    showShareSizeWarning(warn: HTMLElement, total: number, photos: SharePhotos, scope: string): void {
        if (!shareSizeWarns(total)) { warn.hidden = true; return; }
        const s = strings.share;
        const typed = (document.getElementById('share-recipient') as HTMLInputElement | null)?.value.trim().toLocaleLowerCase() ?? '';
        const usable = scope === 'whole' && !this.shareReplyToExportId ? this.shareChoices.filter(c => c.hasBaseline && !c.reason) : [];
        const changes = usable.find(c => typed && c.name?.trim().toLocaleLowerCase() === typed) ?? usable[0];
        warn.innerHTML = WARNING_ICON + esc(s.sizeWarn(shareSizeText(total)))
            + (photos === 'full' ? `<button type="button" class="link-button" data-sh-act="small">${esc(s.shrinkPhotos)}</button>` : '')
            + (photos !== 'none' ? `<button type="button" class="link-button" data-sh-act="none">${esc(s.noPhotos)}</button>` : '')
            + (changes ? `<button type="button" class="link-button" data-sh-act="changes">${esc(s.suggestChangesBtn)}</button>` : '');
        warn.hidden = false;
        warn.onclick = (e) => {
            const act = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-sh-act]')?.dataset.shAct;
            if (act === 'small' || act === 'none') this.onSharePhotosChange(act);
            else if (act === 'changes' && changes) {
                const select = document.getElementById('share-scope') as HTMLSelectElement | null;
                if (!select) return;
                select.value = OWNER_CHANGES + changes.exportId;
                this.onShareScopeChange();
                select.focus();
            }
        };
    },

    closeShareDialog(): void {
        document.getElementById('share-modal')?.classList.remove('active');
        if (this.shareSizeTimer) clearTimeout(this.shareSizeTimer);
        this.shareSizeTimer = null;
        this.shareSizeAbort?.abort();
        this.shareSizeAbort = null;
        this.shareBackWholeAbort?.abort();
        this.shareBackWholeAbort = null;
        this.shareBackToken++;
        this.shareBackMode = false;
        this.shareBackPacket = null;
        this.shareReplyToExportId = null;
        this.sharePersonScope = null;
    },

    async submitShareDialog(): Promise<void> {
        const treeId = TreeManager.getActiveTreeId();
        if (!treeId) return;

        const val = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';
        const typedName = val('share-sender-name').trim();
        // Remember only a typed name: the fallback is a placeholder, not the
        // sender's own name, and must not prefill the field next time.
        SettingsManager.setSenderName(typedName);
        const senderName = typedName || strings.share.unknownSender;
        const senderMessage = val('share-message').trim().slice(0, 500) || undefined;
        const password = val('share-password') || null;
        const host = document.getElementById('share-privacy-section');
        // No living people (the block is one sentence): the default stays, nothing is filtered anyway.
        // A reply (spec 179 §1, K1.1): the share's protection, never one chosen here; not known or no baseline: the
        // data as they arrived (what came protected is protected in the tree already).
        const privacyMode = this.shareReplyToExportId ? this.shareBackPrivacy ?? 'full'
            : (host ? privacyBlockMode(host) : null) ?? this.sharePrivacyMode;
        const scope = (document.getElementById('share-scope') as HTMLSelectElement | null)?.value || 'whole';
        // "Only the changes for …" a named share (spec 179 K3.1).
        const ownerShare = scope.startsWith(OWNER_CHANGES) ? scope.slice(OWNER_CHANGES.length) : null;
        const recipient = val('share-recipient').trim();
        const lastExportId = TreeManager.getTreeMetadata(treeId)?.lastExportId;

        // The share's photos (spec 179 §4): a reply's change file ("Only the changes") as before.
        const photos = this.sharePhotos;
        const privHost = document.getElementById('share-private-section');
        const share = {
            shared: true,
            photos,
            privatePictures: !!privHost && !privHost.hidden && outputSwitchOn(privHost, 'share-private') === true,
            senderName,
            ...(senderMessage ? { senderMessage } : {}),
            ...(this.shareReplyToExportId ? { replyToExportId: this.shareReplyToExportId } : {}),
        };

        // The dialog stays while the file is made (§1: its button "Saving…", leaving asks); it goes once the
        // file is handed to the browser, a failure stays at the button with "Try again".
        const btn = activatedElement() ?? document.querySelector<HTMLElement>('#share-modal .buttons .primary');
        // The tree's photos still on their way: the file waits for them (spec 116 §8), its button says so.
        const waits = imagesToAwait(treeId);
        if (await imagesBeforeOutput(strings.photos.out.backup, { el: btn, treeId }) === 'cancelled') return;
        if (waits) await TreeManager.flush(treeId);
        // The file with its images may need more memory than the page has (spec 135): asked first. The change
        // packet holds the tree and its shared version whole, a file under a password is sealed whole.
        const person = scope === 'person' ? this.sharePersonScope : null;
        const focused = scope === 'branch' ? TreeRenderer.getFocusedData()
            : person ? scopedExportData(DataManager.getData(), person) : null;
        if (await confirmMemoryForOutput({
            treeId, whole: scope === 'changes' || !!ownerShare || !!password, ...(focused ? { data: focused } : {}),
        }) === 'cancel') return;
        const made = await busyLocal(btn, strings.busy.saving, async () => {
            const release = holdLeave('export');
            try {
                if (ownerShare) {
                    return await this.exportOwnerChangePacket(treeId, ownerShare, senderName, senderMessage, photos) === 'saved';
                }
                if (scope === 'changes') {
                    await this.exportChangePacket(treeId, senderName, senderMessage);
                } else if (scope === 'branch' || person) {
                    const focusedData = focused;
                    const treeName = TreeManager.getActiveTreeMetadata()?.name || 'Family Tree';
                    if (focusedData) {
                        const safe = treeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                        const stem = person ? `${safe || 'strom'}-${safeFileName(person.name, person.kind)}` : safe || 'strom';
                        await AppExporter.exportFocusAsApp(focusedData, `${stem}-share.html`, password, privacyMode, false,
                            { ...share, treeName, trackTreeId: treeId, whole: DataManager.getData() });
                    }
                } else {
                    // A reply: the people added here since the share go whole (spec 179 K1.2).
                    const { addedSinceShare } = await import('../share-baselines.js');
                    const keepFull = this.shareReplyToExportId
                        ? await addedSinceShare(this.shareReplyToExportId, DataManager.getData()) : [];
                    // The protected houses changed here go named, without their details (spec 179 K5.2), as in a packet.
                    const heldBack = this.shareReplyToExportId ? await this.replyHeldHouses(this.shareReplyToExportId, privacyMode) : [];
                    await AppExporter.exportApp(treeId, password, privacyMode, false, {
                        ...share, ...(keepFull.length ? { keepFull } : {}), ...(heldBack.length ? { heldBack } : {}),
                    });
                }
                // A new share is kept under its recipient's name (spec 179 K3.1): next time only the changes can go.
                // No name typed: none kept, the share shows as the share of its date (and a reply names no one).
                const exportId = TreeManager.getTreeMetadata(treeId)?.lastExportId;
                if (scope !== 'changes' && !this.shareReplyToExportId && exportId && exportId !== lastExportId) {
                    TreeManager.recordShare(treeId, {
                        exportId, ...(recipient ? { name: recipient } : {}), createdAt: new Date().toISOString(),
                        scope: person ? person.kind : scope === 'branch' ? 'branch' : 'whole',
                        ...(person ? { scopeLabel: person.name } : {}), privacy: privacyMode, photos,
                    });
                }
                return true;
            } finally {
                release();
            }
        }, () => ({ ok: false, kind: 'error', text: strings.busy.fileSaveFailed, retry: () => { void this.submitShareDialog(); } }));
        if (made) this.closeShareDialog();
    },

    // ==================== RECIPIENT: WELCOME + COLLABORATION BAR ====================

    /**
     * Entry point from initViewMode: classify the opened embedded file and show
     * the right surface (reply merge offer > welcome screen > nothing).
     * Returns true when a share surface was shown (the caller skips extras).
     */
    maybeShowShareSurface(): boolean {
        const envelope = DataManager.getEmbeddedEnvelope();
        const kind = classifyShareFile(envelope, (id) => TreeManager.findTreeBySharedExportId(id));
        // A file in view mode opens on the recipient's start once (1221 §2); a valid "#tour=…" or "#play=…" goes straight to its tour or slideshow (an unknown list: as without it).
        const browse = DataManager.isBrowseFromFile();
        const rec = recommendBlock(this)?.rec;
        const surface = openingSurface({
            reply: kind.kind === 'reply',
            tour: tourHashScope(location.hash, rec?.lists.map(l => l.list.id) ?? []) !== null
                || playHashList(location.hash, playableLists(this, rec)) !== null,
            browseFromFile: browse,
            seen: browse && this.browseStartSeen(),
            welcome: kind.kind === 'welcome',
        });
        if (surface === 'reply' && kind.kind === 'reply') {
            this.showShareReplyDialog(kind.tree.id);
            return true;
        }
        if (surface === 'start') {
            this.showBrowseStart();
            return true;
        }
        if (surface === 'welcome') {
            this.showShareWelcome();
            return true;
        }
        return false;
    },

    showShareWelcome(): void {
        const envelope = DataManager.getEmbeddedEnvelope();
        const modal = document.getElementById('share-welcome-modal');
        if (!envelope || !modal) return;
        this.shareWelcomePlain();
        const sender = envelope.senderName || strings.share.unknownSender;
        const persons = Object.values(DataManager.getData().persons).filter(p => !p.isPlaceholder).length;

        const title = document.getElementById('share-welcome-title');
        if (title) title.textContent = strings.share.welcomeTitle(sender);
        const counts = document.getElementById('share-welcome-counts');
        if (counts) counts.textContent = strings.share.welcomeCounts(envelope.treeName, persons);
        const msg = document.getElementById('share-welcome-message');
        if (msg) {
            msg.style.display = envelope.senderMessage ? '' : 'none';
            // textContent (not innerHTML) — the message comes from the file.
            msg.textContent = envelope.senderMessage ?? '';
        }
        this.syncShareWelcomeBrowse();
        modal.classList.add('active');
    },

    /**
     * A file in View mode (spec 153 §7): "Add what I know" first and secondary, "Browse" the primary
     * (closing keeps View mode), and the sentence that changes stay in this browser; otherwise as before.
     */
    syncShareWelcomeBrowse(): void {
        const browse = DataManager.isBrowseFromFile();
        const close = document.getElementById('share-welcome-close');
        const edit = document.getElementById('share-welcome-edit');
        const local = document.getElementById('share-welcome-local');
        if (!close || !edit) return;
        const key = browse ? 'share.welcomeBrowse' : 'share.welcomeView';
        close.dataset.i18n = key;
        close.textContent = browse ? strings.share.welcomeBrowse : strings.share.welcomeView;
        close.className = browse ? 'primary' : 'secondary';
        edit.className = browse ? 'secondary' : 'primary';
        const row = close.parentElement;
        if (row) {
            if (browse) row.insertBefore(edit, close);
            else row.insertBefore(close, edit);
        }
        if (local) {
            local.hidden = !browse;
            local.textContent = strings.viewMode.localOnly;
        }
    },

    /** The window as the plain welcome (the recipient's start may have used it). */
    shareWelcomePlain(): void {
        const box = document.querySelector<HTMLElement>('#share-welcome-modal > .modal');
        if (!box?.classList.contains('sw-start')) return;
        box.classList.remove('sw-start');
        box.classList.add('modal--sm');
        const body = document.getElementById('share-welcome-body');
        if (body) { body.hidden = true; body.innerHTML = ''; }
        const x = document.getElementById('share-welcome-x');
        if (x) x.hidden = true;
        const edit = document.getElementById('share-welcome-edit');
        if (edit) edit.hidden = false;
        document.getElementById('share-welcome-local')?.setAttribute('data-i18n', 'viewMode.localOnly');
    },

    /** Browse / Close / Esc / ×: the recipient's start closes as such, the welcome as before. */
    closeShareWelcome(): void {
        if (document.querySelector('#share-welcome-modal > .modal.sw-start')) {
            this.closeBrowseStart('browse');
            return;
        }
        document.getElementById('share-welcome-modal')?.classList.remove('active');
    },

    /** Welcome → "Add what I know": save an editable copy + remember lineage. */
    async shareWelcomeEdit(): Promise<void> {
        const envelope = DataManager.getEmbeddedEnvelope();
        if (document.querySelector('#share-welcome-modal > .modal.sw-start')) this.closeBrowseStart('action');
        else this.closeShareWelcome();
        await this.importAsNew();
        const treeId = DataManager.getCurrentTreeId();
        if (envelope && treeId) {
            TreeManager.setReceivedInfo(treeId, envelope.exportId,
                envelope.senderName || strings.share.unknownSender, envelope.exportedAt || undefined);
            // Keep the received data as a baseline so B can later send only changes.
            const { saveBaseline } = await import('../share-baselines.js');
            // With the protection it was shared with: the changes sent back keep it (spec 151 §3).
            const privacy = PRIVACY_ORDER.includes(envelope.privacy as PrivacyMode) ? envelope.privacy : undefined;
            void expandedData(DataManager.getData()).then(data => saveBaseline(treeId, envelope.exportId, data, Date.now(), privacy, undefined, 'received')).catch(() => {});
            try { localStorage.removeItem(COLLAB_HIDE_KEY(treeId)); } catch { /* ignore */ }
        }
        this.updateCollabBar();
    },

    /** Show/hide the collaboration bar + badge for the current tree. */
    updateCollabBar(): void {
        const bar = document.getElementById('collab-bar');
        const badge = document.getElementById('collab-badge');
        const treeId = DataManager.getCurrentTreeId();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId) : null;
        const active = !!(meta?.receivedExportId) && !DataManager.isViewMode();
        let hidden = false;
        try { hidden = !!(treeId && localStorage.getItem(COLLAB_HIDE_KEY(treeId)) === '1'); } catch { /* ignore */ }

        if (bar) {
            bar.style.display = active && !hidden ? '' : 'none';
            if (active && !hidden) {
                const text = document.getElementById('collab-bar-text');
                if (text) text.textContent = strings.share.collabBar(meta!.receivedFrom || strings.share.unknownSender);
            }
        }
        if (badge) {
            badge.style.display = active && hidden ? '' : 'none';
            badge.title = strings.share.collabBadgeTitle;
            badge.setAttribute('aria-label', strings.share.collabBadgeTitle);
        }
    },

    hideCollabBar(): void {
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) { try { localStorage.setItem(COLLAB_HIDE_KEY(treeId), '1'); } catch { /* ignore */ } }
        this.updateCollabBar();
    },

    showCollabBarFromBadge(): void {
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) { try { localStorage.removeItem(COLLAB_HIDE_KEY(treeId)); } catch { /* ignore */ } }
        this.updateCollabBar();
    },

    /**
     * Save the relative's change file (spec 179 §1): the one worked out at the
     * opening (its signature and message as now), else made now.
     */
    async exportChangePacket(treeId: TreeId, senderName: string, senderMessage?: string): Promise<void> {
        const bp = this.shareBackPacket ?? await this.buildBackPacket(treeId);
        if (!bp) { this.showAlert(strings.shareDiff.baselineMissing, 'warning'); return; }
        if (bp.empty) { this.showToast(strings.shareDiff.noChanges); return; }
        const packet = { ...bp.packet, senderName };
        if (senderMessage) packet.senderMessage = senderMessage;
        else delete packet.senderMessage;
        const safe = safeFileName(TreeManager.getTreeMetadata(treeId)?.name, 'strom');
        const blob = new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${safe || 'strom'}.strom-changes.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        this.showToast(strings.shareDiff.packetSaved);
    },

    /**
     * The owner's change file for a named share (spec 179 K3.1): the tree
     * against the share's newest baseline, saved as
     * `{tree}-{recipient}.strom-changes.json`; then the share's baseline moves
     * on (advanceShareBaseline), so the next file holds only what changed
     * after this one. 'empty': nothing changed, nothing saved; 'unavailable':
     * only the whole file can go (no baseline, protection not known).
     */
    async exportOwnerChangePacket(treeId: TreeId, exportId: string, senderName: string, senderMessage?: string, photos: SharePhotos = 'small'): Promise<'saved' | 'empty' | 'unavailable'> {
        const { ownerChangePreview, ownerChangeFileName, advanceShareBaseline } = await import('../share-owner.js');
        const meta = TreeManager.getTreeMetadata(treeId);
        const current = await expandedData(DataManager.getData());
        const res = await ownerChangePreview(treeId, exportId, current,
            { senderName, photos, ...(senderMessage ? { senderMessage } : {}), ...(meta?.name ? { treeName: meta.name } : {}) });
        if (!res.ok) { this.showAlert(strings.shareDiff.baselineMissing, 'warning'); return 'unavailable'; }
        if (res.empty) { this.showToast(strings.shareDiff.noChanges); return 'empty'; }
        const blob = new Blob([res.json], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = ownerChangeFileName(meta?.name, res.share.name);
        a.click();
        URL.revokeObjectURL(a.href);
        // The share's next state is the tree as the file sent it (its photos as they went, spec 179 §4).
        await advanceShareBaseline(treeId, exportId, res.packet.seq ?? 1, res.sent, res.privacy);
        this.showToast(strings.shareDiff.packetSaved);
        return 'saved';
    },

    /**
     * Open a change packet: find the tree it was based on, switch to it, and show
     * a dedicated preview of what it changes. From there the user can Accept (a
     * direct, undoable apply) or Review in detail (the full merge engine). The
     * heavy merge wizard is no longer the only door.
     */
    async importChangePacket(packet: import('../share-diff.js').ChangePacket): Promise<void> {
        const { loadBaseline } = await import('../share-baselines.js');
        const { findPacketTarget, ownerPacketTaken } = await import('../share-owner.js');
        // The relative's tree saved from the owner's share (spec 179 K3.1), the tree that made the share
        // (any of its kept shares), the tree recorded on the local baseline; another share of the same sender.
        const target = await findPacketTarget(packet, TreeManager.getActiveTreeId());
        if (target.kind === 'otherShare') { this.showOtherSharePacket(packet, target.sharedAt, target.treeSharedAt); return; }
        if (target.kind === 'none') { this.showAlert(strings.shareDiff.treeNotFound, 'warning'); return; }
        const tree = target.tree;
        const base = await loadBaseline(target.baseKey);
        if (!base) { this.showAlert(strings.shareDiff.baselineMissing, 'warning'); return; }
        // The owner's change file taken already (its number is not above the baseline's): never applied twice.
        if (target.fromOwner && await ownerPacketTaken(packet, target.baseKey)) {
            await this.showAlert(strings.shareDiff.alreadyApplied, 'info');
            return;
        }

        if (TreeManager.getActiveTreeId() !== tree.id) {
            await DataManager.switchTree(tree.id);
            this.updateTreeSwitcher();
            await TreeRenderer.renderAsync();
        }

        // Summarise against the CURRENT tree — that is what the recipient gains.
        const { summarizeChangePacket } = await import('../share-diff.js');
        const summary = summarizeChangePacket(DataManager.getData(), packet, null, base);
        if (!summary.hasEffect && !summary.heldBack.length && !summary.toDecide.length) {
            // Idempotent: a packet re-opened after it was already applied.
            // (Changes of the protected living not in it are still listed, 1210 C8, and those kept as the tree has them.)
            await this.showAlert(strings.shareDiff.alreadyApplied, 'info');
            return;
        }

        this.pendingChangePacket = packet;
        this.pendingChangePacketBase = base;
        this.pendingChangePacketTarget = { treeId: tree.id, baseKey: target.baseKey, fromOwner: target.fromOwner };
        this.showChangePacketPreview(packet, summary, tree.name);
    },

    /**
     * The owner's change file of another share than the one this tree was
     * saved from (spec 179 K3.1, P3-jine-sdileni): the preview's window says
     * so, its one button closes it.
     */
    showOtherSharePacket(packet: import('../share-diff.js').ChangePacket, sharedAt: string, treeSharedAt: string): void {
        const modal = document.getElementById('share-packet-modal');
        if (!modal) return;
        this.pendingChangePacket = null;
        this.pendingChangePacketBase = null;
        this.pendingChangePacketTarget = null;
        const day = (iso: string): string => shareDateText(Date.parse(iso)) || iso;
        const title = document.getElementById('share-packet-title');
        if (title) title.textContent = strings.shareDiff.otherShareTitle;
        const intro = document.getElementById('share-packet-intro');
        if (intro) intro.textContent = strings.shareDiff.otherShare(packet.senderName || strings.share.unknownSender, day(sharedAt), day(treeSharedAt));
        const msg = document.getElementById('share-packet-message');
        if (msg) { msg.style.display = 'none'; msg.textContent = ''; }
        const body = document.getElementById('share-packet-body');
        if (body) body.innerHTML = '';
        this.setChangePacketButtons(true);
        modal.classList.add('active');
    },

    /** The preview's buttons (Cancel, Review in detail, Accept), or only Close for a file of another share. */
    setChangePacketButtons(otherShare: boolean): void {
        for (const b of document.querySelectorAll<HTMLButtonElement>('#share-packet-modal .share-welcome-buttons > button')) {
            b.hidden = b.id === 'share-packet-close' ? !otherShare : otherShare;
        }
    },

    /** Populate and show the change-packet preview dialog. */
    showChangePacketPreview(
        packet: import('../share-diff.js').ChangePacket,
        summary: import('../share-diff.js').PacketSummary,
        treeName?: string
    ): void {
        const modal = document.getElementById('share-packet-modal');
        if (!modal) return;
        const sender = packet.senderName || strings.share.unknownSender;

        const title = document.getElementById('share-packet-title');
        if (title) title.textContent = strings.shareDiff.previewTitle(sender);
        const intro = document.getElementById('share-packet-intro');
        if (intro) intro.textContent = strings.shareDiff.previewIntro(treeName || packet.treeName || '');
        const msg = document.getElementById('share-packet-message');
        if (msg) {
            msg.style.display = packet.senderMessage ? '' : 'none';
            // textContent (not innerHTML) — the message comes from the file.
            msg.textContent = packet.senderMessage ?? '';
        }
        const body = document.getElementById('share-packet-body');
        if (body) body.innerHTML = this.renderPacketSummary(summary);
        this.setChangePacketButtons(false);

        modal.classList.add('active');
    },

    /** Build the escaped HTML body of the preview (stats chips + named lists). */
    renderPacketSummary(summary: import('../share-diff.js').PacketSummary): string {
        const CAP = 25;
        const chips: string[] = [];
        if (summary.newPersons.length) chips.push(strings.shareDiff.newPeople(summary.newPersons.length));
        if (summary.modifiedPersons.length) chips.push(strings.shareDiff.updatedPeople(summary.modifiedPersons.length));
        if (summary.mediaCount) chips.push(strings.shareDiff.media(summary.mediaCount));
        if (summary.placeCount) chips.push(strings.shareDiff.placesChip(summary.placeCount));
        if (summary.surnameGroupCount) chips.push(strings.shareDiff.surnameGroups(summary.surnameGroupCount));
        if (summary.houseCount) chips.push(strings.shareDiff.houses(summary.houseCount));
        if (summary.lineageCount) chips.push(strings.shareDiff.lineageFixes(summary.lineageCount));
        if (summary.listCount) chips.push(strings.shareDiff.personLists(summary.listCount));
        if (summary.removedPersonCount) chips.push(strings.shareDiff.removed(summary.removedPersonCount));

        let html = `<div class="share-packet-stats">${chips.map(c => `<span class="share-packet-chip">${esc(c)}</span>`).join('')}</div>`;

        if (summary.newPersons.length) {
            const shown = summary.newPersons.slice(0, CAP).map(p => esc(p.name));
            if (summary.newPersons.length > CAP) shown.push(esc(strings.shareDiff.andMore(summary.newPersons.length - CAP)));
            html += `<div class="share-packet-section"><h3>${esc(strings.shareDiff.sectionNew)}</h3><p>${shown.join(', ')}</p></div>`;
        }

        if (summary.modifiedPersons.length) {
            const labels = strings.labels as unknown as Record<string, string>;
            const rows = summary.modifiedPersons.slice(0, CAP).map(m => {
                const fields = m.changedFieldKeys
                    .map(k => k === 'fieldOther' ? strings.shareDiff.fieldOther : (labels[k] ?? k))
                    .join(', ');
                const tail = fields ? ` — <span class="share-packet-fields">${esc(strings.shareDiff.changedFields(fields))}</span>` : '';
                return `<li>${esc(m.name)}${tail}</li>`;
            });
            if (summary.modifiedPersons.length > CAP) {
                rows.push(`<li>${esc(strings.shareDiff.andMore(summary.modifiedPersons.length - CAP))}</li>`);
            }
            html += `<div class="share-packet-section"><h3>${esc(strings.shareDiff.sectionUpdated)}</h3><ul>${rows.join('')}</ul></div>`;
        }

        // The sender's changes of the protected living and houses: not in the file, not taken over (1210 C8, spec 179 K5.2).
        if (summary.heldBack.length) {
            const labels = strings.labels as unknown as Record<string, string>;
            const houses = summary.heldBack.some(m => m.kind === 'house');
            const rows = summary.heldBack.slice(0, CAP).map(m => {
                const fields = m.changedFieldKeys
                    .map(k => k === 'fieldOther' ? strings.shareDiff.fieldOther : (labels[k] ?? k))
                    .join(', ');
                const text = m.kind === 'house' ? strings.shareDiff.heldHouse(fields) : strings.shareDiff.changedFields(fields);
                return `<li${m.kind === 'house' ? ' class="share-packet-house"' : ''}>${esc(m.name)} — <span class="share-packet-fields">${esc(text)}</span></li>`;
            });
            if (summary.heldBack.length > CAP) rows.push(`<li>${esc(strings.shareDiff.andMore(summary.heldBack.length - CAP))}</li>`);
            html += `<div class="share-packet-section share-packet-held"><h3>${esc(houses ? strings.shareDiff.sectionHeldBackHouses : strings.shareDiff.sectionHeldBack)}</h3>`
                + `<p class="share-packet-note">${esc(houses ? strings.shareDiff.heldBackNoteHouses : strings.shareDiff.heldBackNote)}</p><ul>${rows.join('')}</ul></div>`;
        }

        // The sender's changes of details the tree has a source for (spec 179 §5): Accept keeps the tree's.
        if (summary.toDecide.length) {
            const labels = strings.labels as unknown as Record<string, string>;
            const shown = (field: string, v: string): string => !v ? '—' : field.endsWith('Date') ? formatFlexDate(v) || v : v;
            const rows = summary.toDecide.slice(0, CAP).map(t => `<li>${esc(t.name)} — <span class="share-packet-fields">`
                + `${esc(strings.shareDiff.toDecideRow(labels[t.field] ?? t.field, shown(t.field, t.tree), shown(t.field, t.theirs)))}</span></li>`);
            if (summary.toDecide.length > CAP) rows.push(`<li>${esc(strings.shareDiff.andMore(summary.toDecide.length - CAP))}</li>`);
            html += `<div class="share-packet-section share-packet-decide"><h3>${esc(strings.shareDiff.sectionToDecide(summary.toDecide.length))}</h3>`
                + `<p class="share-packet-note">${esc(strings.shareDiff.toDecideNote)}</p><ul>${rows.join('')}</ul></div>`;
        }

        return html;
    },

    /** Accept: apply the packet directly onto the current tree, one undo step. */
    async acceptChangePacket(): Promise<void> {
        const packet = this.pendingChangePacket;
        if (!packet) return;
        // Compute the applied counts BEFORE the tree changes (for the toast).
        // §8: applied and drawn under Accept's working state, the preview open until then.
        const el = activatedElement();
        const n = Object.keys(DataManager.getData().persons).length;
        await runHeavy(el, async () => {
            const { summarizeChangePacket } = await import('../share-diff.js');
            if (this.pendingChangePacket !== packet) return;
            const target = this.pendingChangePacketTarget, base = this.pendingChangePacketBase;
            const summary = summarizeChangePacket(DataManager.getData(), packet, null, base);
            DataManager.applyChangePacketDirect(packet, base);
            // The owner's change file taken: the share's state moves on, the next reply follows it (spec 179 K3.1).
            if (target?.fromOwner && base) {
                const { advanceReceivedBaseline } = await import('../share-owner.js');
                await advanceReceivedBaseline(target.treeId, target.baseKey, base, packet).catch(() => false);
            }
            await TreeRenderer.renderAsync();
            this.closeChangePacketPreview();
            // A detail the tree has a source for stays as the tree has it: said, never silently (spec 179 §5).
            const applied = strings.shareDiff.applied(summary.newPersons.length, summary.modifiedPersons.length);
            this.showToast(summary.toDecide.length ? `${applied} · ${strings.shareDiff.appliedKept(summary.toDecide.length)}` : applied);
        }, { label: strings.busy.applyingChanges, atOnce: n >= MERGE_ANALYSIS_LONG_AT });
    },

    /** Review in detail: hand the reconstructed incoming tree to the merge engine. */
    async reviewChangePacketInMerge(): Promise<void> {
        const packet = this.pendingChangePacket;
        const base = this.pendingChangePacketBase;
        if (!packet || !base) return;
        // §8: the matching under the working state of the choice, the preview open until the wizard comes.
        const el = activatedElement();
        const { applyChangePacket } = await import('../share-diff.js');
        if (this.pendingChangePacket !== packet) return;
        const untaken: Untaken[] = [];
        const incoming = applyChangePacket(base, packet, untaken);
        const { packetHeldBack } = await import('../share-diff.js');
        const protection = await this.replyProtection(this.pendingChangePacketTarget?.baseKey ?? packet.baseExportId, incoming, packetHeldBack(packet), untaken);
        if (this.pendingChangePacket !== packet) return;
        await runHeavy(el?.isConnected ? el : null, () => {
            this.closeChangePacketPreview();
            MergerUI.startMerge(incoming, packet.senderName || strings.share.unknownSender, false, undefined, { kind: 'share' }, protection);
        }, { label: strings.merge.analyzing, atOnce: mergeAnalysisLong(DataManager.getData(), incoming) });
    },

    closeChangePacketPreview(): void {
        document.getElementById('share-packet-modal')?.classList.remove('active');
        this.pendingChangePacket = null;
        this.pendingChangePacketBase = null;
        this.pendingChangePacketTarget = null;
    },

    /** Collaboration bar → reply export with the remembered lineage. */
    shareBack(): void {
        const treeId = DataManager.getCurrentTreeId();
        const meta = treeId ? TreeManager.getTreeMetadata(treeId) : null;
        this.showShareDialog(meta?.receivedExportId);
    },

    // ==================== SENDER: REPLY DETECTION ====================

    /**
     * In-app HTML import path (the web-app sender opens the returned file via
     * Import): when the file replies to one of my trees, offer the merge here.
     * Returns true when handled (the caller skips the regular import flow).
     */
    handleImportedShareEnvelope(envelope: EmbeddedDataEnvelope): boolean {
        const kind = classifyShareFile(envelope, (id) => TreeManager.findTreeBySharedExportId(id));
        if (kind.kind !== 'reply') return false;
        if (envelope.data && typeof envelope.data === 'object' && 'encrypted' in envelope.data) {
            return false; // encrypted import path handles its own messaging
        }
        this.pendingReplyEnvelope = envelope;
        this.showShareReplyDialog(kind.tree.id, envelope);
        return true;
    },

    showShareReplyDialog(targetTreeId: TreeId, importedEnvelope?: EmbeddedDataEnvelope): void {
        const envelope = importedEnvelope ?? DataManager.getEmbeddedEnvelope();
        const modal = document.getElementById('share-reply-modal');
        if (!envelope || !modal) return;
        const sender = envelope.senderName || strings.share.unknownSender;
        const target = TreeManager.getTreeMetadata(targetTreeId);

        const title = document.getElementById('share-reply-title');
        if (title) title.textContent = strings.share.replyTitle(sender);
        const intro = document.getElementById('share-reply-intro');
        if (intro) intro.textContent = strings.share.replyIntro(target?.name || envelope.treeName);
        const msg = document.getElementById('share-reply-message');
        if (msg) {
            msg.style.display = envelope.senderMessage ? '' : 'none';
            msg.textContent = envelope.senderMessage ?? '';
        }
        modal.dataset.targetTreeId = targetTreeId;
        // What the reply brings against the share (spec 179 §5): the counts replace the sentence once counted.
        const data = envelope.data;
        const exportId = envelope.replyToExportId;
        if (intro && exportId && data && typeof data === 'object' && !('encrypted' in data)) {
            void this.replyCountsText(targetTreeId, exportId, data as StromData, target?.name || envelope.treeName).then(text => {
                if (text && modal.dataset.targetTreeId === targetTreeId && modal.classList.contains('active')) intro.textContent = text;
            }).catch(() => { /* the sentence stays */ });
        }
        // The original share's protection not known (spec 179 K5.3): how the merge treats what looks protected.
        const unknown = document.getElementById('share-reply-privacy');
        if (unknown) {
            unknown.hidden = true;
            const exportId = envelope.replyToExportId;
            if (exportId) {
                void import('../share-baselines.js').then(async ({ getBaselinePrivacy, hasBaseline }) =>
                    [await getBaselinePrivacy(exportId), await hasBaseline(exportId)] as const).then(([privacy, kept]) => {
                    if (modal.dataset.targetTreeId !== targetTreeId) return;
                    // The gift was made without it, or it was deleted since: said, the reply merges as any tree.
                    unknown.textContent = kept ? strings.share.replyUnknownPrivacy : strings.share.replyNoBaseline;
                    unknown.hidden = kept && privacy !== null;
                });
            }
        }
        modal.classList.add('active');
    },

    /**
     * The reply window's sentence with counts (spec 179 §5): what the reply
     * brings against the share's baseline, for the tree it replies to; null
     * when the baseline or the tree cannot be read, or it brings nothing.
     */
    async replyCountsText(targetTreeId: TreeId, exportId: string, incoming: StromData, treeName: string): Promise<string | null> {
        const { getBaselinePrivacy, getBaselineSavedAt, loadBaseline } = await import('../share-baselines.js');
        const base = await loadBaseline(exportId);
        if (!base) return null;
        const open = !DataManager.isViewMode() && DataManager.getCurrentTreeId() === targetTreeId;
        const tree = open ? DataManager.getData() : await TreeManager.getTreeData(targetTreeId);
        if (!tree) return null;
        const privacy = await getBaselinePrivacy(exportId);
        const { shareDateText, shareKindsText, shareReplySummary } = await import('../share-diff.js');
        await this.restoreReplyTexts(incoming = structuredClone(incoming), base, tree, privacy);
        const s = shareReplySummary(tree, incoming, base, { protectedIds: replyProtectedIds(tree, incoming, privacy) });
        if (!s.newPersons && !s.changedPersons) return null;
        // Whom the share went to, when it was kept under a name (spec 179 K3.1).
        const name = TreeManager.getShares(targetTreeId).find(r => r.exportId === exportId)?.name ?? '';
        return strings.share.replyCounts(treeName, name, shareDateText(await getBaselineSavedAt(exportId)), s.newPersons, s.changedPersons,
            shareKindsText(s.fieldKinds), s.toDecide);
    },

    closeShareReplyDialog(): void {
        document.getElementById('share-reply-modal')?.classList.remove('active');
    },

    /** Reply → merge: open my tree and start the merge wizard with the file's data. */
    async shareReplyMerge(): Promise<void> {
        const modal = document.getElementById('share-reply-modal');
        const targetTreeId = modal?.dataset.targetTreeId as TreeId | undefined;
        const imported = this.pendingReplyEnvelope;
        const envelope = imported ?? DataManager.getEmbeddedEnvelope();
        if (!targetTreeId || !envelope) return;
        const sender = envelope.senderName || strings.share.unknownSender;

        // Incoming data: from the imported file's envelope (in-app import path)
        // or from the currently viewed embedded data (file:// view-mode path) —
        // captured BEFORE leaving view mode (switchTree replaces it).
        const incoming: StromData = imported
            ? structuredClone(imported.data as StromData)
            : structuredClone(DataManager.getData());

        this.closeShareReplyDialog();
        this.pendingReplyEnvelope = null;
        // The dialog is gone with the choice: the tree read as a progress toast past 120 ms (§1).
        const opened = await busyToast(strings.busy.generic, async () => {
            if (imported) {
                if (DataManager.getCurrentTreeId() !== targetTreeId) {
                    await DataManager.switchTree(targetTreeId);
                }
                // Gone or damaged: said by the switch, no merge into the empty stand-in.
                return !TreeManager.treeFailure(targetTreeId);
            }
            if (!await DataManager.leaveViewModeToTree(targetTreeId)) return false;
            this.hideViewModeBanner();
            return true;
        });
        // My tree could not be read: the file stays shown, nothing to merge into.
        if (!opened) return;
        this.updateTreeSwitcher();
        await TreeRenderer.renderAsync();
        // A whole file's own list of the protected houses it changed (spec 179 K5.2), as a packet's.
        const fileHeld = packetHeldBack({ heldBack: envelope.heldBack } as ChangePacket).filter(h => h.kind === 'house');
        const protection = await this.replyProtection(envelope.replyToExportId, incoming, fileHeld);
        MergerUI.startMerge(incoming, sender, false, undefined, { kind: 'share' }, protection);
    },

    /**
     * The open tree's people a reply to the share `baseExportId` holds
     * protected (1210 C9: the share's protection from its baseline; not known:
     * those the reply shows protected, spec 179 K5.3), and which of them the
     * sender changed (C8: what the reply holds of them against the share,
     * with a packet's own `heldBack`), and the tree's protected houses the
     * reply changed (K5.2, `replyHeldHouses`): not taken over. Whenever the
     * share's baseline is here (K5.1), a whole returned file as a packet.
     */
    async replyProtection(baseExportId: string | undefined, incoming: StromData, packetHeld: readonly HeldBackChange[] = [], untaken: readonly Untaken[] = []): Promise<{
        replyProtected: PersonId[]; replyHeldBack: { id: PersonId; fields: string[] }[];
        replyHeldHouses: { kind: 'house'; id: HouseId; fields: string[] }[]; replyHeldPlaces: { kind: 'place'; id: string; fields: string[] }[]; replyKept: HeldBackEntry[]; replyUnknownPrivacy: boolean; replyBase: StromData | null;
        replyShareDate: number | null;
    }> {
        if (!baseExportId) return { replyProtected: [], replyHeldBack: [], replyHeldHouses: [], replyHeldPlaces: [], replyKept: [], replyUnknownPrivacy: false, replyBase: null, replyShareDate: null };
        const { getBaselinePrivacy, getBaselineSavedAt, loadBaseline } = await import('../share-baselines.js');
        const { changedDetailKeys, heldHouseFields, keptPlacesAndHouses } = await import('../share-diff.js');
        const tree = DataManager.getData();
        const privacy = await getBaselinePrivacy(baseExportId);
        const replyProtected = replyProtectedIds(tree, incoming, privacy);
        const base = await loadBaseline(baseExportId);
        const back = await this.restoreReplyTexts(incoming, base, tree, privacy);
        const held = new Map<PersonId, Set<string>>();
        for (const id of replyProtected) {
            const before = base?.persons[id], now = incoming.persons[id];
            const fields = before && now ? changedDetailKeys(before, now) : [];
            if (fields.length) held.set(id, new Set(fields));
        }
        const ours = new Set<string>(replyProtected);
        for (const h of packetHeld) {
            if (h.kind === 'house' || !ours.has(h.id) || !h.fields.length) continue;
            const set = held.get(h.id as PersonId) ?? new Set<string>();
            for (const f of h.fields) set.add(f);
            held.set(h.id as PersonId, set);
        }
        // The protected houses: what the reply changed of what the share did not carry, and the packet's own list.
        const houses = base ? heldHouseFields(tree, base, incoming.houses) : new Map<string, Set<string>>();
        for (const h of packetHeld) {
            // The sender names the house as the share wrote it.
            const id = h.kind === 'house' ? back?.houseId(h.id) ?? h.id : '';
            if (!id) continue;
            const set = houses.get(id) ?? new Set<string>();
            for (const f of h.fields) if (f === 'houseName' || f === 'location') set.add(f);
            if (set.size) houses.set(id, set);
        }
        // What was changed under words several places were shared with (B078): the tree's own stays, said.
        const places = new Set<string>();
        for (const u of [...untaken, ...(back?.untaken ?? [])]) {
            if (u.kind === 'place') places.add(u.id);
            else if (u.kind === 'house') houses.set(u.id, (houses.get(u.id) ?? new Set<string>()).add(u.field));
        }
        return {
            replyProtected,
            replyHeldBack: [...held].map(([id, f]) => ({ id, fields: [...f] })),
            replyHeldHouses: [...houses].map(([id, f]) => ({ kind: 'house' as const, id, fields: ['houseName', 'location', 'moreInfo'].filter(k => f.has(k)) })),
            replyHeldPlaces: [...places].map(id => ({ kind: 'place' as const, id, fields: ['location'] })),
            // Told once: what is held as protected or cannot be told apart is there already.
            replyKept: (base ? keptPlacesAndHouses(tree, base, incoming) : []).filter(k => k.kind === 'place' ? !places.has(k.id) : !houses.has(k.id)),
            replyUnknownPrivacy: privacy === null,
            // The share as it was shared: the merge's scope s) takes what the reply changed against it (spec 179 §5).
            replyBase: base,
            replyShareDate: base ? await getBaselineSavedAt(baseExportId) : null,
        };
    },

    /**
     * A reply's texts the sender did not touch, back as the tree shared them
     * (B078: the share shortened the names of the living in them), so they
     * are neither counted nor offered. Mutates `incoming` and `base`; without the
     * share's baseline judged by the tree as it is now. Returns the way back
     * of the places: what it does not take is told there.
     */
    async restoreReplyTexts(incoming: StromData, base: StromData | null, tree: StromData, privacy: PrivacyMode | null): Promise<SharedBack | null> {
        const { restoreReply } = await import('../share-diff.js');
        return restoreReply(incoming, base, tree, privacy);
    },

    /** Reply → import as a completely new tree (fallback). */
    async shareReplyImport(): Promise<void> {
        const imported = this.pendingReplyEnvelope;
        this.closeShareReplyDialog();
        this.pendingReplyEnvelope = null;
        if (imported) {
            await busyToast(strings.busy.importing,
                () => DataManager.importAsNewTree(structuredClone(imported.data as StromData), imported.treeName));
            this.updateTreeSwitcher();
            await TreeRenderer.renderAsync();
            return;
        }
        await this.importAsNew();
    },
});
