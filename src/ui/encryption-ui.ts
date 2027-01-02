/**
 * encryption ui UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { runBusy, isBusy, busyStep, busyToast } from './busy.js';
import { imagesBeforeOutput, outputImagesToAwait } from './output-images.js';
import { confirmMemoryForOutput } from './memory-limit-ui.js';
import { holdLeave } from './busy-leave.js';
import { releaseImageUrls } from '../image-src.js';
import { hasTreeMedia } from '../media.js';
import { DataManager, auditPersonName, storedTreeForExport } from '../data.js';
import { TreeManager, type TreeFailure } from '../tree-manager.js';
import { listSnapshots } from '../snapshots.js';
import { firstLoadBegins, firstLoadEnded, firstLoadMayRepeat } from '../first-load.js';
import { isBridgelessWindow, storedResearchBridge } from '../research-device.js';
import { deviceModeCandidate } from '../device/device-mode.js';
import { hasPairingMark } from '../device/device-store.js';
import { startTreeLoad } from './tree-load-progress.js';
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
import { strings, getCurrentLanguage } from '../strings.js';
import { isSmall } from '../tree-held.js';
import { runToEnd } from '../steps.js';
import { paintPause, pauseWhenLong } from './in-parts.js';
import { PrivacyMode, ContentOptions, ContentPreset, CONTENT_PRESETS, matchContentPreset, contentBytesSteps, applyLivingPrivacy, applyLivingPrivacySteps, countLivingPersons, inferBirthUpperBounds, isLivingPerson } from '../privacy.js';
import { protectForOutput } from '../output-privacy.js';
import { scopedExportData } from '../subtree.js';
import { holdResearchImages } from '../research-images.js';
import { privacyBlockHtml, bindPrivacyBlock, privacyBlockMode, type PrivacyOrigin } from './privacy-block.js';
import { totalPhotoBytes } from '../photo.js';
import { totalAttachmentBytes, totalExcerptBytes } from '../attachments.js';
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
import { PERSON_CITATION_FIELDS } from '../model-values.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData, isCryptoAvailable } from '../crypto.js';
import { cryptoErrorText, cryptoFailureText, resetPasswordError, requireCrypto, showPasswordError, clearPasswordFieldErrors } from '../crypto-errors.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { overviewChanged } from '../windows/overview-window.js';
import { watchStorageNotices } from './notice-place.js';

/** A button on a storage notice. */
interface NoticeAction { label: string; run: () => void; /** A quiet text link instead of a button. */ link?: boolean }

/** Which export the dialog is for (title and lead sentence). */
export type ExportFormat = 'json' | 'html' | 'gedcom' | 'csv' | 'all';

/** The dialog is the narrowed full backup (button says "Save to file"). */
let exportQuick = false;
/** Which export the dialog is for: GEDCOM keeps the deceased's sources under a privacy mode (spec 066 §4). */
let exportFormat: ExportFormat = 'json';
/** The export takes every tree (only the current one is measured; the others may hold sources). */
let exportAllTrees = false;
/** The one tree the dialog exports (null: the open one, or every tree). */
let exportTreeIdFor: TreeId | null = null;
/**
 * The one tree exported when it is not the open one (the tree manager's export
 * of another tree): the estimate and the privacy note are its own, read from
 * storage. `data` stays null until it is read; null id: the open tree.
 */
let exportOtherTree: { id: TreeId; data: StromData | null; read?: boolean } | null = null;
/** The encryption block while taken out of the dialog (GEDCOM, CSV). */
let detachedEncryptBlock: HTMLElement | null = null;
/**
 * The protection of the living the dialog shows (spec 151 §2): preset by the
 * format (JSON Full data, an output that leaves the tree the Settings' mode)
 * until it is changed by hand (`exportPrivacyTouched`); then a switch of the
 * format leaves it as chosen.
 */
let exportPrivacyMode: PrivacyMode = 'full';
let exportPrivacyTouched = false;
/** The exported people (a view, a person's family tree, a list); null: the whole tree. */
let exportScopeIds: ReadonlySet<string> | null = null;
/** A large tree being measured protected, in parts (exportSourcesReading). */
interface SourcesReading { data: StromData; mode: PrivacyMode; done: Promise<void> }
let sourcesReading: SourcesReading | null = null;
const exportDialogOpen = (): boolean => !!document.getElementById('export-password-modal')?.classList.contains('active');
/** exportSourceIds as last counted for this dialog (`sizes`: a large tree's, measured with them). */
let exportSourcesLeft: { data: StromData; mode: PrivacyMode; ids: ReadonlySet<string>; tree?: StromData; sizes?: ContentSizes } | null = null;
interface ContentSizes { base: number; photos: number; attachments: number; excerpts: number; notes: number; sources: number }

function* contentSizesSteps(data: StromData): Generator<void, ContentSizes, void> {
    const { base, notes, sources } = yield* contentBytesSteps(data);
    return { base, photos: totalPhotoBytes(data), attachments: totalAttachmentBytes(data), excerpts: totalExcerptBytes(data), notes, sources };
}

/** JSON (a backup, a view, a person, a list, every tree): an output for oneself (spec 151 B1). */
function isSelfFormat(format: ExportFormat): boolean {
    return format === 'json' || format === 'all';
}

/** The mode a format starts with (spec 151 §2): JSON Full data, the rest the Settings' default. */
export function exportPresetPrivacy(format: ExportFormat): { mode: PrivacyMode; origin: PrivacyOrigin } {
    return isSelfFormat(format) ? { mode: 'full', origin: null } : { mode: SettingsManager.getOutputPrivacy(), origin: 'settings' };
}

/**
 * The living people of what the dialog exports (B2), counted once per opening:
 * the tree, or the people of the scope; null while unknown (every tree, or
 * another tree not read yet) — the block is shown then.
 */
export function exportLivingCount(data: StromData | null, allTrees: boolean, scope: ReadonlySet<string> | null): number | null {
    if (allTrees || !data) return null;
    if (!scope) return countLivingPersons(data);
    const year = new Date().getFullYear();
    const bounds = inferBirthUpperBounds(data);
    let n = 0;
    for (const id of scope) {
        const p = data.persons[id as PersonId];
        if (p && !p.isPlaceholder && isLivingPerson(p, year, bounds)) n++;
    }
    return n;
}

/** The tree holds anything a privacy mode leaves out of an export: sources, citations, attachments. */
function hasSourcesOrAttachments(data: StromData): boolean {
    if (Object.keys(data.sources ?? {}).length > 0) return true;
    if (hasTreeMedia(data)) return true;
    return Object.values(data.persons).some(p => PERSON_CITATION_FIELDS.some(f => (p[f]?.length ?? 0) > 0));
}

export const encryptionUiMethods = uiModule({
    // ---- ENCRYPTION ----
    /**
     * Toggle encryption on/off
     * When enabling, prompts for password
     * When disabling, requires password verification first
     */
    async toggleEncryption(enabled: boolean): Promise<void> {
        if (enabled) {
            // Show password setup dialog
            this.showPasswordSetupDialog();
        } else {
            // Disable encryption - require password verification first
            this.showDisableEncryptionPrompt();
        }
    },

    /**
     * Show password prompt to disable encryption
     */
    showDisableEncryptionPrompt(): void {
        const modal = document.getElementById('password-prompt-modal');
        const input = document.getElementById('password-prompt-input') as HTMLInputElement;
        const error = document.getElementById('password-prompt-error');

        if (!modal || !input) {
            // Reset checkbox if dialog not available
            const toggle = document.getElementById('encryption-toggle') as HTMLInputElement;
            if (toggle) toggle.checked = true;
            return;
        }

        // Clear fields (outside a secure context the notice shows at once)
        input.value = '';
        resetPasswordError(error);

        // Set callback for password verification - callback manages dialog
        this.passwordPromptCallback = async (password: string) => {
            await this.tryDisableEncryption(password);
        };
        this.passwordPromptCallbackManagesDialog = true;

        modal.classList.add('active');
        input.focus();
    },

    /**
     * Try to disable encryption with given password
     */
    async tryDisableEncryption(password: string): Promise<void> {
        const error = document.getElementById('password-prompt-error');
        const showFailure = (text: string) => {
            // Clear input for retry; the field marked and focused (audit of 16. 12. 2026, point 8)
            const input = document.getElementById('password-prompt-input') as HTMLInputElement;
            if (input) input.value = '';
            showPasswordError(error, text, input);
            // Keep checkbox checked since disable failed
            const toggle = document.getElementById('encryption-toggle') as HTMLInputElement;
            if (toggle) toggle.checked = true;
        };

        // Verify against ANY encrypted record — trees first, then backups,
        // share baselines and audit logs. Only when nothing at all is
        // encrypted is there nothing to protect; an unlocked session alone
        // used to let ANY password switch encryption off (review S13).
        const { findAnyEncryptedRecord } = await import('../encryption-migrate.js');
        const probe = await findAnyEncryptedRecord();
        if (probe) {
            try {
                await decrypt(probe, password);
                // Password verified - unlock session to decrypt data
                const salt = new Uint8Array(atob(probe.salt).split('').map(c => c.charCodeAt(0)));
                await CryptoSession.unlock(password, salt);
            } catch (err) {
                // Only an AES-GCM refusal is a wrong password (GitHub #13).
                showFailure(cryptoErrorText(err));
                return;
            }
        }

        // From here on failures are not a password issue. The dialog stays while the trees are
        // decrypted (§1: its OK working, above the footer which tree of how many), then goes.
        this.passwordPromptCallback = null;
        this.passwordPromptCallbackManagesDialog = false;
        this.passwordPromptOnCancel = null;
        const ok = document.querySelector<HTMLElement>('#password-prompt-form button[type="submit"]');
        const line = ok && isBusy(ok) ? busyStep(ok, strings.busy.decrypting) : null;
        const release = holdLeave('export');

        try {
            // Every stored record decrypted and checked (audit of 16. 12. 2026, point 1):
            // "Encryption disabled" only once nothing encrypted is left.
            const { switchEncryption } = await import('../encryption-switch.js');
            const outcome = await switchEncryption('off', (k, n) => line?.set(strings.busy.decryptingK(k, n)));
            this.updateEncryptionStatus();
            this.showEncryptionSwitchOutcome('off', outcome);
        } catch (err) {
            console.error('Disabling encryption failed', err);
            this.updateEncryptionStatus();
            this.showEncryptionSwitchOutcome('off', 'unfinished');
        } finally {
            line?.clear();
            release();
            this.clearPasswordFields();
            document.getElementById('password-prompt-modal')?.classList.remove('active');
            // Now lock the session
            CryptoSession.lock();
            // No image read with the key stays at hand.
            releaseImageUrls();
        }
    },

    /**
     * The one message after a switch of the encryption: switched, or not
     * finished (the password is still needed, the rest is converted at the
     * next opening), or switching on encrypted nothing.
     */
    showEncryptionSwitchOutcome(mode: 'on' | 'off', outcome: 'done' | 'unfinished' | 'unchanged'): void {
        // Over the Settings it was switched from, clear of its footer.
        const opts = { kind: 'encryption-switch', clearOf: '#settings-modal.active .settings-footer' };
        if (outcome === 'done') {
            this.showToast(mode === 'on' ? strings.encryption.encryptionEnabled : strings.encryption.encryptionDisabled, undefined, opts);
        } else if (outcome === 'unchanged') {
            this.showToast(strings.encryption.switchOnFailed, 8000, opts);
        } else {
            this.showToast(mode === 'on' ? strings.encryption.switchOnUnfinished : strings.encryption.switchOffUnfinished, 12000, opts);
        }
    },

    /**
     * A switch of the encryption left unfinished (a refused write, the page
     * left midway), finished once the session is unlocked: at the unlock of
     * an opening (or the banner's), before the data are read again. Switched
     * off in full, the session locks (nothing encrypted is left to read).
     */
    async finishPendingEncryptionSwitch(): Promise<void> {
        const mode = SettingsManager.getEncryptionPending();
        if (!mode || !CryptoSession.isUnlocked()) return;
        const { settlePendingSwitchAtStart } = await import('../encryption-switch.js');
        const outcome = await settlePendingSwitchAtStart();
        if (outcome === 'none' || outcome === 'needs-unlock') return;
        if (mode === 'off' && outcome === 'done') {
            CryptoSession.lock();
            releaseImageUrls();
        }
        this.updateEncryptionStatus();
        this.showEncryptionSwitchOutcome(mode, outcome);
    },

    /**
     * At an opening, before anything asks for the password: a switch left
     * pending that needs no password is settled now (switching on that
     * encrypted nothing: encryption off; switching off with nothing
     * encrypted left: confirmed). True when encrypted records wait for the
     * password (the switch finishes after the unlock).
     */
    async settleEncryptionSwitchAtStart(): Promise<boolean> {
        const mode = SettingsManager.getEncryptionPending();
        if (!mode) return false;
        const { settlePendingSwitchAtStart } = await import('../encryption-switch.js');
        const outcome = await settlePendingSwitchAtStart();
        if (outcome === 'needs-unlock') return true;
        if (outcome !== 'none') this.showEncryptionSwitchOutcome(mode, outcome);
        return false;
    },

    /**
     * The password fields of both password dialogs emptied (audit of
     * 16. 12. 2026, point 6): after the switch, a cancel, the close button,
     * so no copy of the password stays in the page.
     */
    clearPasswordFields(): void {
        for (const id of ['password-setup-input', 'password-setup-confirm', 'password-prompt-input']) {
            const input = document.getElementById(id) as HTMLInputElement | null;
            if (input) input.value = '';
        }
    },

    /**
     * Update encryption status label
     */
    updateEncryptionStatus(): void {
        const status = document.getElementById('encryption-status');
        const toggle = document.getElementById('encryption-toggle') as HTMLInputElement;
        // A switch not finished says so (audit of 16. 12. 2026, point 1); switching off
        // the data still encrypted keep the toggle on (unticking it finishes the switch).
        const pending = SettingsManager.getEncryptionPending();
        if (status) {
            status.textContent = pending === 'on' ? strings.encryption.statusOnUnfinished
                : pending === 'off' ? strings.encryption.statusOffUnfinished
                : SettingsManager.isEncryptionEnabled() ? strings.encryption.encryptionEnabled
                : strings.encryption.encryptionDisabled;
        }
        if (toggle) {
            toggle.checked = SettingsManager.isEncryptionEnabled() || pending === 'off';
        }
    },

    // ---- PASSWORD SETUP DIALOG ----
    /**
     * Show password setup dialog (for enabling encryption)
     */
    showPasswordSetupDialog(): void {
        const modal = document.getElementById('password-setup-modal');
        const input = document.getElementById('password-setup-input') as HTMLInputElement;
        const confirm = document.getElementById('password-setup-confirm') as HTMLInputElement;
        const error = document.getElementById('password-setup-error');

        if (!modal || !input || !confirm) return;

        // Clear fields (outside a secure context the notice shows at once)
        input.value = '';
        confirm.value = '';
        resetPasswordError(error);

        modal.classList.add('active');
        input.focus();

        // Handle Enter key - first input focuses second, second confirms
        input.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                confirm.focus();
            }
        };
        confirm.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.confirmPasswordSetup();
            }
        };
    },

    /**
     * Close password setup dialog
     */
    closePasswordSetupDialog(): void {
        document.getElementById('password-setup-modal')?.classList.remove('active');
        this.clearPasswordFields();
        // Reset encryption toggle if user cancels
        this.updateEncryptionStatus();
    },

    /**
     * Confirm password setup and enable encryption
     */
    async confirmPasswordSetup(): Promise<void> {
        const input = document.getElementById('password-setup-input') as HTMLInputElement;
        const confirm = document.getElementById('password-setup-confirm') as HTMLInputElement;
        const error = document.getElementById('password-setup-error');

        if (!input || !confirm) return;

        const password = input.value;
        const confirmPassword = confirm.value;

        // No Web Crypto at this address: no password can help (GitHub #13).
        if (!requireCrypto(error)) return;

        // Validate password
        if (password.length < 6) {
            showPasswordError(error, strings.encryption.minLength, input, () => input.value.length >= 6);
            return;
        }

        if (password !== confirmPassword) {
            showPasswordError(error, strings.encryption.passwordMismatch, confirm, () => confirm.value === input.value);
            return;
        }

        // The dialog's Save carries the encrypting (§1): "Encrypting…", above the footer which tree of how many.
        const btn = document.querySelector<HTMLElement>('#password-setup-form button[type="submit"]');
        if (btn && isBusy(btn)) return;
        if (!btn) { await this.encryptAllTrees(password, error, null); return; }
        await runBusy(btn, () => this.encryptAllTrees(password, error, btn), { label: strings.busy.encrypting, kind: 'local' });
    },

    /** The trees encrypted with a new password (see confirmPasswordSetup); `btn`: the line of k of n above its footer. */
    async encryptAllTrees(password: string, error: HTMLElement | null, btn: HTMLElement | null): Promise<void> {
        const line = btn ? busyStep(btn, strings.busy.encrypting) : null;
        const release = holdLeave('export');
        try {
            // Unlock session with new password
            await CryptoSession.unlock(password);

            // Every stored record encrypted and checked (audit of 16. 12. 2026, point 1):
            // "Encryption enabled" only once nothing is left in plain text.
            const { switchEncryption } = await import('../encryption-switch.js');
            const outcome = await switchEncryption('on', (k, n) => line?.set(strings.busy.encryptingK(k, n)));
            // Nothing encrypted: encryption stays off, the key is not kept.
            if (outcome === 'unchanged') CryptoSession.lock();

            // Close dialog and update UI
            this.clearPasswordFields();
            document.getElementById('password-setup-modal')?.classList.remove('active');
            this.updateEncryptionStatus();
            this.showEncryptionSwitchOutcome('on', outcome);
        } catch (err) {
            showPasswordError(error, cryptoErrorText(err, 'encrypt'));
        } finally {
            line?.clear();
            release();
        }
    },

    // ---- PASSWORD PROMPT DIALOG ----
    /**
     * Show password prompt dialog
     * @param callback Called with password when user submits
     */
    showPasswordPrompt(callback: (password: string) => void): void {
        this.passwordPromptCallback = callback;

        const modal = document.getElementById('password-prompt-modal');
        const input = document.getElementById('password-prompt-input') as HTMLInputElement;
        const error = document.getElementById('password-prompt-error');

        if (!modal || !input) return;

        // Clear fields (outside a secure context the notice shows at once)
        input.value = '';
        resetPasswordError(error);

        modal.classList.add('active');
        input.focus();

        // Handle Enter key
        input.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.submitPasswordPrompt();
            }
        };
    },

    /**
     * Submit password from prompt dialog
     */
    async submitPasswordPrompt(): Promise<void> {
        // The one working state on OK (C10): "Unlocking…" while the key is derived and the data read;
        // a second OK or Enter meanwhile does nothing.
        const ok = document.querySelector<HTMLElement>('#password-prompt-form button[type="submit"]');
        if (!ok) { await this.submitPasswordPromptNow(); return; }
        if (isBusy(ok)) return;
        await runBusy(ok, () => this.submitPasswordPromptNow(), { label: strings.busy.unlocking });
    },

    async submitPasswordPromptNow(): Promise<void> {
        const input = document.getElementById('password-prompt-input') as HTMLInputElement;
        const error = document.getElementById('password-prompt-error');

        if (!input || !this.passwordPromptCallback) return;

        const password = input.value;

        // Every prompt here ends in Web Crypto: without it (an insecure
        // address) say so instead of judging the password (GitHub #13).
        if (!requireCrypto(error)) return;

        if (!password) {
            showPasswordError(error, strings.encryption.enterPassword, input);
            return;
        }

        // Check if we have pending encrypted data to validate against
        if (this.pendingEncryptedData) {
            try {
                // Try to decrypt to validate password
                await decrypt(this.pendingEncryptedData, password);

                // Password is correct - unlock session
                const salt = new Uint8Array(atob(this.pendingEncryptedData.salt).split('').map(c => c.charCodeAt(0)));
                await CryptoSession.unlock(password, salt);

                // Close dialog (its field emptied: the password is passed on, not kept in the page)
                document.getElementById('password-prompt-modal')?.classList.remove('active');
                input.value = '';

                // Call callback
                const callback = this.passwordPromptCallback;
                this.passwordPromptCallback = null;
                this.pendingEncryptedData = null;
                this.passwordPromptOnCancel = null;
                callback(password);
            } catch (err) {
                // Wrong password, or another failure said as what it is
                showPasswordError(error, cryptoErrorText(err), input);
                input.select();
            }
        } else if (this.passwordPromptCallbackManagesDialog) {
            // Callback handles validation and closing. On success it clears
            // the managing flag (and closes the dialog); on a wrong password
            // it keeps the dialog open — the callback must survive for the
            // retry, so only drop it once the flag went false.
            await this.passwordPromptCallback(password);
            if (!this.passwordPromptCallbackManagesDialog) {
                this.passwordPromptCallback = null;
                this.passwordPromptOnCancel = null;
            }
        } else {
            // No validation data - just pass password through
            document.getElementById('password-prompt-modal')?.classList.remove('active');
            this.passwordPromptCallback(password);
            this.passwordPromptCallback = null;
        }
    },

    /**
     * Cancel password prompt
     * Resets encryption checkbox if this was for disabling encryption
     */
    cancelPasswordPrompt(): void {
        document.getElementById('password-prompt-modal')?.classList.remove('active');
        this.passwordPromptCallback = null;
        this.passwordPromptCallbackManagesDialog = false;
        this.pendingEncryptedData = null;
        this.pendingEncryptedImport = null;
        const onCancel = this.passwordPromptOnCancel;
        this.passwordPromptOnCancel = null;
        onCancel?.();

        this.clearPasswordFields();
        // The encryption toggle back as the stored state says (it was being unticked).
        this.updateEncryptionStatus();
    },

    /**
     * Set pending encrypted data for password validation
     */
    setPendingEncryptedData(data: EncryptedData): void {
        this.pendingEncryptedData = data;
    },

    // ---- LOCKED STATE / UNLOCK ENTRY ----
    /**
     * Prompt for the LOCAL encryption password (validated against a stored
     * encrypted tree; unlocks the session). Resolves true once unlocked and
     * `onUnlocked` finished, false when cancelled — cancelling leaves an
     * "Unlock" banner so the prompt can always be reopened (review V3).
     */
    async showLocalUnlockPrompt(onUnlocked?: () => Promise<void>): Promise<boolean> {
        let probe = await TreeManager.getFirstEncryptedData();
        // A switch of the encryption left pending may have encrypted only a backup or a log so far.
        if (!probe && SettingsManager.getEncryptionPending()) {
            const { findAnyEncryptedRecord } = await import('../encryption-migrate.js');
            probe = await findAnyEncryptedRecord();
        }
        if (!probe) return true;
        return new Promise<boolean>((resolve) => {
            this.setPendingEncryptedData(probe);
            this.showPasswordPrompt(async () => {
                // submitPasswordPrompt already verified + unlocked the session.
                this.hideLockedBanner();
                try {
                    await onUnlocked?.();
                } finally {
                    resolve(true);
                }
            });
            this.passwordPromptOnCancel = () => {
                this.showLockedBanner();
                resolve(false);
            };
        });
    },

    /**
     * Encryption is on but the session is locked: ask for the password
     * before an action that must write encrypted data. True when unlocked.
     */
    async ensureLocalUnlocked(): Promise<boolean> {
        if (!SettingsManager.isEncryptionEnabled() || CryptoSession.isUnlocked()) return true;
        if (!await TreeManager.hasEncryptedTrees()) return true;
        this.showToast(strings.storageSafety.unlockToContinue, 5000);
        return this.showLocalUnlockPrompt(async () => {
            await this.onLocalDataUnlocked?.();
        });
    },

    /**
     * Prompt for the password of an encrypted EMBEDDED file. Decrypts with a
     * key derived for that file only — never touches the local session
     * (review K8). The prompt stays open on a wrong password.
     */
    showEmbeddedPasswordPrompt(onDecrypted: () => Promise<void>): void {
        const modal = document.getElementById('password-prompt-modal');
        const input = document.getElementById('password-prompt-input') as HTMLInputElement;
        const error = document.getElementById('password-prompt-error');
        if (!modal || !input) return;

        input.value = '';
        resetPasswordError(error);
        this.pendingEncryptedData = null;
        this.passwordPromptCallback = async (password: string) => {
            const result = await DataManager.decryptEmbeddedData(password);
            if (result !== 'ok') {
                showPasswordError(error, cryptoFailureText(result), input);
                input.select();
                return;
            }
            document.getElementById('password-prompt-modal')?.classList.remove('active');
            this.passwordPromptCallbackManagesDialog = false;
            this.hideLockedBanner();
            await onDecrypted();
        };
        this.passwordPromptCallbackManagesDialog = true;
        this.passwordPromptOnCancel = () => {
            this.showLockedBanner(() => this.showEmbeddedPasswordPrompt(onDecrypted));
        };

        modal.classList.add('active');
        input.focus();
        input.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.submitPasswordPrompt();
            }
        };
    },

    /**
     * Non-blocking notice bar with an optional action button (shared by the
     * locked banner, the other-tab warning and storage errors).
     */
    showStorageNotice(id: string, message: string, action?: NoticeAction | NoticeAction[]): void {
        document.getElementById(id)?.remove();
        const el = document.createElement('div');
        el.id = id;
        el.className = 'storage-notice';
        el.setAttribute('role', 'status');
        const text = document.createElement('span');
        text.textContent = message;
        el.appendChild(text);
        for (const a of action ? [action].flat() : []) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = a.link ? 'link-button notice-link' : 'pwa-update-btn';
            btn.textContent = a.label;
            btn.addEventListener('click', () => a.run());
            el.appendChild(btn);
        }
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'pwa-update-close';
        close.setAttribute('aria-label', strings.buttons.close);
        close.textContent = '\u00d7';
        close.addEventListener('click', () => el.remove());
        el.appendChild(close);
        document.body.appendChild(el);
        // In the Table view it stands below the table's controls (P1a).
        watchStorageNotices();
        requestAnimationFrame(() => el.classList.add('show'));
    },

    /** "Data is locked — Unlock" bar; the button reopens the right prompt. */
    showLockedBanner(reopen?: () => void): void {
        this.lockedDataReopen = reopen ?? null;
        this.showStorageNotice('locked-data-notice', strings.storageSafety.lockedBanner, {
            label: strings.storageSafety.unlock,
            run: () => this.unlockLocalData(),
        });
        this.syncLockedState();
    },

    /**
     * Reopen the prompt that unlocks the data (the banner's and the locked
     * empty state's "Unlock"): the specific one the banner was raised with,
     * else the tree's own password or the local session password.
     */
    unlockLocalData(): void {
        const open = DataManager.getCurrentTreeId();
        if (!DataManager.isViewMode() && open && TreeManager.treeFailure(open)
            && !(SettingsManager.isEncryptionEnabled() && !CryptoSession.isUnlocked())) {
            this.handleUnreadableTree(open);
            return;
        }
        if (this.lockedDataReopen) {
            this.lockedDataReopen();
            return;
        }
        // Session already unlocked, yet the open tree is unreadable: it
        // carries another key, so its own password is needed.
        const treeId = DataManager.getCurrentTreeId();
        if (CryptoSession.isUnlocked() && treeId && TreeManager.isTreeUnreadable(treeId)) {
            this.showTreeKeyPrompt(treeId);
            return;
        }
        void this.showLocalUnlockPrompt(async () => { await this.onLocalDataUnlocked?.(); });
    },

    /**
     * Locked data is read-only like view mode: the `data-locked` body class
     * hides every edit entry point (the `.edit-only` elements and the add
     * buttons) and swaps the empty state for the Unlock message. Called on
     * every data change and whenever the Unlock banner comes or goes.
     */
    syncLockedState(): void {
        const locked = DataManager.isLocked();
        const was = document.body.classList.contains('data-locked');
        document.body.classList.toggle('data-locked', locked);
        this.syncFailureState();
        // The locked message is the answer to startup: no render comes first.
        if (locked) document.documentElement.classList.remove('app-booting');
        if (locked && !was) {
            // Close whatever edit surface was open on the stand-in tree.
            this.hideContextMenu();
            this.hideBottomSheet();
        }
        if (locked !== was) {
            this.refreshUndoRedoToolbar();
            // An overview in its own window says the tree is locked, or draws it again once it is not (spec 079 §3.6).
            overviewChanged();
        }
    },

    /**
     * A tree could not be read (strom:tree-unreadable). With a locked session
     * the usual Unlock banner applies; with an unlocked one the tree was
     * encrypted with a different key, so ask for THAT tree's password right away.
     */
    handleUnreadableTree(treeId?: TreeId): void {
        const id = treeId ?? DataManager.getCurrentTreeId();
        const failure = id ? TreeManager.treeFailure(id) : null;
        if (id && failure) {
            void this.repeatCutFirstLoad(id).then(back => {
                if (!back && TreeManager.treeFailure(id) === failure) void this.showTreeFailure(id, failure);
            });
            return;
        }
        if (!CryptoSession.isUnlocked() || !id) {
            this.showLockedBanner();
            return;
        }
        this.showTreeKeyPrompt(id);
    },

    /**
     * The tree's first load from its research was cut before the tree was stored (0102): loaded again by itself
     * through the research's bridge known here. A device's start does it itself (device-start-ui). False: the tree
     * is missing for another reason, or it did not come.
     */
    async repeatCutFirstLoad(id: TreeId): Promise<boolean> {
        const researchId = TreeManager.getTreeMetadata(id)?.research?.id;
        if (!researchId || DataManager.isViewMode() || !await TreeManager.firstLoadBroken(id)) return false;
        if (deviceModeCandidate() && hasPairingMark()) return true;
        const base = storedResearchBridge(researchId)?.base;
        if (!base || !firstLoadMayRepeat(researchId) || DataManager.getCurrentTreeId() !== id) return false;
        firstLoadBegins(researchId);
        try {
            const load = startTreeLoad({ treeId: id, retry: () => this.handleUnreadableTree(id) });
            await this.importResearchFromUrl(`${base}/tree.ged`, { takeSame: true, onlyCut: true, load });
            await TreeManager.flush(id).catch(() => undefined);
        } finally {
            firstLoadEnded(researchId);
        }
        return !TreeManager.treeFailure(id);
    },

    /**
     * The app starts with its own empty tree while a research's tree here has its first load cut: that one is opened,
     * and so loaded again (repeatCutFirstLoad). With people on the screen nothing moves: it is loaded once opened.
     */
    async openCutFirstLoad(): Promise<void> {
        const empty = (): boolean => !DataManager.isViewMode() && !TreeManager.isTreeUnreadable(DataManager.getCurrentTreeId()!)
            && Object.keys(DataManager.getData().persons).length === 0;
        if (deviceModeCandidate() || isBridgelessWindow() || !DataManager.getCurrentTreeId() || !empty()) return;
        for (const tree of TreeManager.getTrees()) {
            if (!tree.research || !storedResearchBridge(tree.research.id)?.base || !await TreeManager.firstLoadBroken(tree.id)) continue;
            if (empty()) await this.switchToTree(tree.id);
            return;
        }
    },

    /**
     * The stored tree is gone or damaged: what happened, and its backups
     * where there are any. Over an open file a dialog (the file stays
     * shown), else the notice bar with the empty state below it.
     */
    async showTreeFailure(treeId: TreeId, failure: TreeFailure): Promise<void> {
        const s = strings.storageSafety;
        const missing = failure === 'missing';
        const title = missing ? s.treeMissingTitle : s.treeDamagedTitle;
        const fromFile = DataManager.isViewMode();
        const backups = (await listSnapshots(treeId).catch(() => [])).length > 0;
        const left = missing ? null : await TreeManager.readRemains(treeId).catch(() => null);
        const remains = left && left !== 'locked' ? { persons: left.persons, of: left.of } : null;
        // Meanwhile restored, or another tree opened.
        if (TreeManager.treeFailure(treeId) !== failure || fromFile !== DataManager.isViewMode()) return;
        if (!fromFile) {
            if (DataManager.getCurrentTreeId() !== treeId) return;
            this.failedTreeBackups = { treeId, any: backups, remains };
            this.lockedDataReopen = null;
            this.showStorageNotice('locked-data-notice', `${title}.`,
                backups ? { label: s.showBackups, run: () => this.showFailedTreeBackups() } : undefined);
            const notice = document.getElementById('locked-data-notice');
            if (notice) notice.dataset.failedTree = treeId;
            this.syncLockedState();
            return;
        }
        const again = DataManager.getExistingTreeFromExport()?.id === treeId;
        const choice = await this.showChoice(
            [missing ? s.copyMissing : s.copyDamaged, backups ? s.failedBackups : '', remains ? s.remains(remains.persons, remains.of) : '', s.failedFileStays].filter(Boolean).join('\n\n'),
            title,
            [
                ...(again ? [{ id: 'again', label: strings.viewMode.startAgain }] : []),
                ...(backups ? [{ id: 'backups', label: s.showBackups }] : []),
                ...(remains ? [{ id: 'remains', label: s.saveRemains }] : []),
            ],
            undefined, { cancelLabel: strings.buttons.close, wrapButtons: true });
        if (choice === 'again') await this.updateStoredVersion();
        else if (choice === 'backups') await this.showSnapshotsDialog(treeId);
        else if (choice === 'remains') await this.saveTreeRemains(treeId);
    },

    /** What is left of a damaged tree saved as a new one, and that one opened; the damaged one stays stored. */
    async saveTreeRemains(treeId?: TreeId): Promise<void> {
        const s = strings.storageSafety;
        const id = treeId ?? DataManager.getCurrentTreeId();
        const name = id ? TreeManager.getTreeMetadata(id)?.name : undefined;
        if (!id || name === undefined) return;
        const saved = await busyToast(strings.busy.saving, () => DataManager.saveTreeRemains(id, s.remainsName(name)));
        if (!saved) {
            this.showToast(s.remainsFailed, 8000);
            return;
        }
        this.hideViewModeBanner();
        this.hideLockedBanner();
        this.refreshResearchSyncUi();
        this.updateTreeSwitcher();
        TreeRenderer.restoreFromSession();
        await TreeRenderer.renderAsync();
        this.refreshSearch();
        ZoomPan.centerOnFocusWithContext();
        this.updateUrlTreeParam(saved.treeId);
        this.showToast(s.remainsSaved(saved.persons, saved.of), 8000);
    },

    /** The backups of the open tree that is gone or damaged. */
    showFailedTreeBackups(): void {
        const id = DataManager.getCurrentTreeId();
        if (id) void this.showSnapshotsDialog(id);
    },

    /** The locked empty state's words: locked data and Unlock, or a tree gone or damaged and its backups. */
    syncFailureState(): void {
        const box = document.getElementById('empty-state-locked');
        if (!box) return;
        const id = DataManager.isViewMode() ? null : DataManager.getCurrentTreeId();
        const failure = id ? TreeManager.treeFailure(id) : null;
        // The bar of a tree gone or damaged goes with that tree.
        const notice = document.getElementById('locked-data-notice');
        if (notice?.dataset.failedTree && (!failure || notice.dataset.failedTree !== id)) notice.remove();
        const say = (el: Element | null, key: string, text: string): void => {
            if (!el || el.getAttribute('data-i18n') === key) return;
            el.setAttribute('data-i18n', key);
            el.textContent = text;
        };
        const s = strings.storageSafety;
        const e = strings.emptyState;
        say(box.querySelector('h2'), failure ? `storageSafety.${failure === 'missing' ? 'treeMissingTitle' : 'treeDamagedTitle'}` : 'emptyState.lockedTitle',
            failure ? (failure === 'missing' ? s.treeMissingTitle : s.treeDamagedTitle) : e.lockedTitle);
        say(box.querySelector('p'), failure ? `storageSafety.${failure === 'missing' ? 'treeMissing' : 'treeDamaged'}` : 'emptyState.lockedSubtitle',
            failure ? (failure === 'missing' ? s.treeMissing : s.treeDamaged) : e.lockedSubtitle);
        // Known once the backups are listed (showTreeFailure).
        const backups = failure && this.failedTreeBackups?.treeId === id ? this.failedTreeBackups.any : null;
        const note = document.getElementById('empty-state-failure-note');
        if (note) {
            note.hidden = backups === null;
            if (backups !== null) say(note, `storageSafety.${backups ? 'failedBackups' : 'failedNoBackups'}`, backups ? s.failedBackups : s.failedNoBackups);
        }
        const remains = failure && this.failedTreeBackups?.treeId === id ? this.failedTreeBackups.remains : null;
        const left = document.getElementById('empty-state-remains-note');
        if (left) {
            left.hidden = !remains;
            if (remains) left.textContent = s.remains(remains.persons, remains.of);
        }
        const save = document.getElementById('empty-state-remains-btn');
        if (save) {
            save.hidden = !remains;
            save.className = backups ? 'ghost' : 'primary';
        }
        const unlock = document.getElementById('empty-state-unlock-btn');
        // (Its parts and its backups may be encrypted: a locked session is unlocked from here.)
        if (unlock) unlock.hidden = !!failure && !(SettingsManager.isEncryptionEnabled() && !CryptoSession.isUnlocked());
        const show = document.getElementById('empty-state-backups-btn');
        if (show) show.hidden = backups !== true;
    },

    /**
     * Ask for the password of ONE tree encrypted with a different key than
     * the session. On success the tree is re-encrypted with the session key
     * (all trees share one key afterwards) and, when it is the open tree,
     * loaded. Cancel keeps it blocked behind the Unlock banner (K8).
     */
    showTreeKeyPrompt(treeId: TreeId): void {
        const modal = document.getElementById('password-prompt-modal');
        const input = document.getElementById('password-prompt-input') as HTMLInputElement;
        const error = document.getElementById('password-prompt-error');
        if (!modal || !input) {
            this.showLockedBanner(() => this.showTreeKeyPrompt(treeId));
            return;
        }

        // The shared prompt explains itself for this case; the generic text
        // comes back when the prompt closes either way.
        const description = modal.querySelector('.modal-description') as HTMLElement | null;
        const originalDescription = description?.textContent ?? null;
        if (description) description.textContent = strings.storageSafety.treeOtherKey;
        const restoreDescription = () => {
            if (description && originalDescription !== null) description.textContent = originalDescription;
        };

        input.value = '';
        resetPasswordError(error);
        this.pendingEncryptedData = null;
        this.passwordPromptCallback = async (password: string) => {
            const result = await TreeManager.recoverTreeWithPassword(treeId, password);
            if (result === 'wrong-password' || result === 'unavailable' || result === 'error') {
                showPasswordError(error, cryptoFailureText(result), input);
                input.select();
                return;
            }
            modal.classList.remove('active');
            this.passwordPromptCallbackManagesDialog = false;
            restoreDescription();
            if (result === 'locked') {
                // The session itself got locked meanwhile: the normal unlock.
                this.showLockedBanner();
                return;
            }
            this.hideLockedBanner();
            if (result === 'ok') this.showToast(strings.storageSafety.treeRecovered, 4000);
            if (treeId === DataManager.getCurrentTreeId()) await this.onLocalDataUnlocked?.();
        };
        this.passwordPromptCallbackManagesDialog = true;
        this.passwordPromptOnCancel = () => {
            restoreDescription();
            this.showLockedBanner(() => this.showTreeKeyPrompt(treeId));
        };

        modal.classList.add('active');
        input.focus();
        input.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.submitPasswordPrompt();
            }
        };
    },

    hideLockedBanner(): void {
        document.getElementById('locked-data-notice')?.remove();
        this.lockedDataReopen = null;
        this.syncLockedState();
    },

    /**
     * Check if CryptoSession is unlocked
     */
    isCryptoUnlocked(): boolean {
        return CryptoSession.isUnlocked();
    },

    // ---- EXPORT PASSWORD DIALOG ----
    /**
     * Show export password dialog
     * @param callback Called with password (or null for no password) when user confirms
     * @param includeAuditLogOption Show audit log checkbox (only for full backup / Export All)
     */
    /** The protection of the living the export dialog has (its block's choice, spec 151 §2). */
    readExportPrivacyMode(): PrivacyMode {
        // GEDCOM "Back to {prog}": everyone's full data.
        const override = this.exportGedcomPrivacyOverride();
        if (override) return override;
        const host = document.getElementById('export-privacy-section');
        // No living people (the block is one sentence): the preset stays, nothing is filtered anyway.
        return (host ? privacyBlockMode(host) : null) ?? exportPrivacyMode;
    },

    /**
     * Draw the block "Protecting living people" of the export dialog (spec 151
     * §2): the format's preset, where it came from, the sentence; JSON at Full
     * data says it is an output for oneself (K3.1). Without living people one
     * sentence (B2), and no K3.1 either.
     */
    renderExportPrivacyBlock(): void {
        const host = document.getElementById('export-privacy-section');
        if (!host) return;
        const living = exportLivingCount(this.exportMeasuredData(), exportAllTrees, exportScopeIds);
        const preset = exportPresetPrivacy(exportFormat);
        const origin: PrivacyOrigin = exportPrivacyTouched ? null : preset.origin;
        host.innerHTML = privacyBlockHtml({
            name: 'export-privacy', mode: exportPrivacyMode, origin, heading: 'field', living: living ?? 1, noCount: living === null,
        });
        // Another tree not read yet: drawn again once its living people are known.
        host.toggleAttribute('data-pending', !!exportOtherTree && !exportOtherTree.read);
        this.syncExportSelfLine();
        bindPrivacyBlock(host, (mode) => {
            exportPrivacyMode = mode;
            exportPrivacyTouched = true;
            // Chosen by hand: no longer "default from Settings".
            host.querySelector('.pv-origin')?.remove();
            this.syncExportSelfLine();
            this.syncExportPrivacyEffects();
        });
    },

    /** JSON at Full data: the block's sentence is the one of an output for oneself (spec 151 §11, K3.1). */
    syncExportSelfLine(): void {
        const desc = document.querySelector<HTMLElement>('#export-privacy-section .pv-desc');
        if (!desc) return;
        const self = isSelfFormat(exportFormat) && this.readExportPrivacyMode() === 'full';
        desc.classList.toggle('pv-self', self);
        if (self) desc.textContent = strings.privacy.selfOnly;
    },

    /**
     * Another format in the open dialog (spec 151 §2): the preset follows it
     * (JSON Full data, out the Settings' mode) unless the mode was chosen by
     * hand.
     */
    switchExportPrivacyFormat(format: ExportFormat): void {
        exportFormat = format;
        if (!exportPrivacyTouched) exportPrivacyMode = exportPresetPrivacy(format).mode;
        this.renderExportPrivacyBlock();
        this.syncExportPrivacyEffects();
    },

    /** The four export-content checkboxes as a ContentOptions object. */
    readExportContentOptions(): ContentOptions {
        // GEDCOM "Back to {prog}": its own content, the Content section hidden.
        const override = this.exportGedcomContentOverride();
        if (override) return override;
        const on = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.checked ?? true;
        return {
            photos: on('export-content-photos'),
            attachments: on('export-content-attachments'),
            notes: on('export-content-notes'),
            sources: on('export-content-sources'),
            // Source images, when the tree has images from its research (chosen apart from attachments).
            ...this.exportSourceImagesOption(exportQuick),
            // An output has no research to load from; a quick save and the backup of every tree keep the marks.
            ...(exportQuick || exportAllTrees ? {} : { dropHeldImages: true }),
            // The HTML: the houses' locations (spec 145 T10); one hidden by hand never goes out.
            ...(exportFormat === 'html' && !exportQuick ? { houseLocations: this.exportHouseLocationOn() } : {}),
            // The HTML: each fact's reliability goes with the file or is left out (spec 167 §4).
            ...(exportFormat === 'html' && !exportQuick ? { reliability: this.exportReliabilityOn() } : {}),
        };
    },

    /** The export's checkbox "Fact reliability" (spec 167 §4): as checked, from Settings › Outputs while not drawn. */
    exportReliabilityOn(): boolean {
        const box = document.getElementById('export-content-reliability') as HTMLInputElement | null;
        const row = document.getElementById('export-content-reliability-row');
        return box && row && !row.hidden ? box.checked : SettingsManager.isOutputReliability();
    },

    /** The checkbox at the dialog's opening: for the HTML only (not a quick save), from Settings › Outputs. */
    setupExportReliability(format: ExportFormat, quick: boolean): void {
        const row = document.getElementById('export-content-reliability-row');
        const box = document.getElementById('export-content-reliability') as HTMLInputElement | null;
        if (row) row.hidden = quick || format !== 'html';
        if (box) box.checked = SettingsManager.isOutputReliability();
    },

    /** The export's switch "House locations and maps" (spec 145 T10): on unless switched off (from Settings). */
    exportHouseLocationOn(): boolean {
        const b = document.querySelector<HTMLElement>('#export-house-location .osw');
        return b ? b.getAttribute('aria-checked') !== 'false' : SettingsManager.isOutputHouseLocation();
    },

    /** Flip the export's switch "House locations and maps". */
    toggleExportHouseLocation(): void {
        const b = document.querySelector<HTMLElement>('#export-house-location .osw');
        if (b) b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') === 'false'));
    },

    /**
     * The switch at the dialog's opening (spec 145 T10): for the HTML only, from Settings → Data; shown for a tree
     * with a house whose location may go out (all trees or another tree: shown, not read here).
     */
    setupExportHouseLocation(format: ExportFormat, treeId: string | null, quick: boolean): void {
        const row = document.getElementById('export-house-location');
        if (!row) return;
        const active = !treeId || treeId === TreeManager.getActiveTreeId();
        const has = exportAllTrees || !active
            || Object.values(DataManager.getData().houses ?? {}).some(h => !!h.location && !h.hideLocation);
        row.hidden = quick || format !== 'html' || !has;
        row.querySelector('.osw')?.setAttribute('aria-checked', String(SettingsManager.isOutputHouseLocation()));
    },

    /**
     * Export → HTML's switch "Open in View mode" (spec 153 §7, K2.3): for the HTML only (not a quick save),
     * on at every opening (K082) — a choice of this one file, never remembered.
     */
    setupExportViewMode(format: ExportFormat, quick: boolean): void {
        const row = document.getElementById('export-view-mode');
        if (!row) return;
        row.hidden = quick || format !== 'html';
        row.querySelector('.osw')?.setAttribute('aria-checked', 'true');
    },

    /** Flip the export's switch "Open in View mode". */
    toggleExportViewMode(): void {
        const b = document.querySelector<HTMLElement>('#export-view-mode .osw');
        if (b) b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') !== 'true'));
    },

    /** The HTML file opens in View mode: unless the switch is shown and off (a quick save has none). */
    readExportViewMode(): boolean {
        if (exportFormat !== 'html' || exportQuick) return true;
        const row = document.getElementById('export-view-mode');
        return !row || row.hidden || row.querySelector('.osw')?.getAttribute('aria-checked') !== 'false';
    },

    /** UTF-8 byte length of a string (data URLs are ASCII, notes may not be). */
    byteLength(str: string): number {
        return new TextEncoder().encode(str).length;
    },

    /**
     * Measure the tree's export size ONCE per dialog-open, split by category, so
     * the live estimate is a cheap addition afterwards. Photos/attachments come
     * from their dedicated byte counters; notes and sources are measured with a
     * single stringify pass over just those slices; `base` is the skeleton
     * (everything stripped). Stored on `this.exportContentSizes`.
     */
    readExportContentSizes(data: StromData): void {
        this.exportContentSizes = runToEnd(contentSizesSteps(data));
    },

    /** Recompute and show the estimated file size for the current checkbox state. */
    updateExportSizeEstimate(): void {
        const sizes = this.exportContentSizes;
        const el = document.getElementById('export-content-size');
        if (!sizes || !el) return;
        const opts = this.readExportContentOptions();
        // Source images offered apart: attachments count without the file's excerpts, the choice adds its own.
        // A privacy mode drops the living's sources only: the deceased keep theirs and their images (spec 151 §12).
        const images = this.exportSourceImagesBytes();
        const total = sizes.base
            + (opts.photos ? sizes.photos : 0)
            + (opts.attachments ? sizes.attachments - (images ? sizes.excerpts : 0) : 0)
            + (images && opts.sources ? images.bytes : 0)
            + (opts.notes ? sizes.notes : 0)
            + (opts.sources ? sizes.sources : 0);
        el.textContent = images?.approx && opts.sources
            ? strings.researchImages.export.estimateApprox(TreeManager.formatBytes(total))
            : strings.privacy.contentEstimate(TreeManager.formatBytes(total));
    },

    /** Highlight the preset whose checkbox pattern matches the current state (if any). */
    syncExportPresetHighlight(): void {
        const active = matchContentPreset(this.readExportContentOptions());
        document.querySelectorAll('#export-content-presets .content-preset').forEach(btn => {
            btn.classList.toggle('active', (btn as HTMLElement).dataset.preset === active);
        });
        const summary = document.getElementById('export-content-summary-value');
        if (summary) {
            const p = strings.privacy;
            summary.textContent = active === 'complete' ? p.presetComplete
                : active === 'small' ? p.presetSmall
                : active === 'skeleton' ? p.presetSkeleton : strings.encryption.contentCustom;
        }
    },

    /** Apply a named preset to the four checkboxes, then refresh estimate + highlight. */
    applyExportPreset(preset: ContentPreset): void {
        const p = CONTENT_PRESETS[preset];
        const set = (id: string, v: boolean) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (el) el.checked = v;
        };
        set('export-content-photos', p.photos);
        set('export-content-attachments', p.attachments);
        set('export-content-notes', p.notes);
        set('export-content-sources', p.sources);
        const images = document.getElementById('export-source-images');
        if (images && !images.hidden && p.sourceImages) {
            this.setExportSourceImages(p.sourceImages);
        }
        this.updateExportSizeEstimate();
        this.syncExportPresetHighlight();
        this.syncExportSourcesWarning();
    },

    /**
     * The whole of a large open tree is measured protected in parts, the dialog open meanwhile. True: not measured
     * yet (the reading goes on, its end draws the dialog's numbers); what rests on it waits (exportSourcesKnown).
     */
    exportSourcesReading(): boolean {
        return this.readExportPrivacyMode() !== 'full' && this.exportSizesReading();
    },

    /** The same for the estimate: the sizes of the tree, at Full data too. */
    exportSizesReading(): boolean {
        const mode = this.readExportPrivacyMode();
        const data = DataManager.getData();
        if (exportScopeIds || isSmall() || (exportSourcesLeft?.data === data && exportSourcesLeft.mode === mode)) return false;
        if (sourcesReading?.data === data && sourcesReading.mode === mode) return true;
        const mine: SourcesReading = sourcesReading = { data, mode, done: Promise.resolve() };
        const revision = DataManager.getContentRevision();
        const now = (): boolean => sourcesReading === mine && exportDialogOpen() && DataManager.getData() === data && this.readExportPrivacyMode() === mode;
        mine.done = (async () => {
            const pause = pauseWhenLong(40);
            await paintPause();
            const steps = (function* () {
                const out = mode === 'full' ? data : yield* applyLivingPrivacySteps(data, mode, undefined, { keepDeceasedSources: true });
                return { ids: new Set(Object.keys(out.sources ?? {})), sizes: yield* contentSizesSteps(out) };
            })();
            for (;;) {
                if (!now() || DataManager.getContentRevision() !== revision) break;
                const r = steps.next();
                if (r.done) {
                    exportSourcesLeft = { data, mode, ...r.value };
                    break;
                }
                await pause();
            }
            if (sourcesReading !== mine) return;
            sourcesReading = null;
            if (exportDialogOpen()) this.syncExportPrivacyEffects();
        })();
        return true;
    },

    /** The sources the export keeps are known (at once but for a large tree just being measured). */
    async exportSourcesKnown(): Promise<void> {
        while (exportDialogOpen() && this.exportSourcesReading()) await sourcesReading?.done;
    },

    /** The open tree's sources the export keeps after its scope and its protection of the living; null: all of them. */
    exportSourceIds(): ReadonlySet<string> | null {
        const mode = this.readExportPrivacyMode();
        if (mode === 'full' && !exportScopeIds) return null;
        const data = DataManager.getData();
        if (exportSourcesLeft?.data !== data || exportSourcesLeft.mode !== mode) {
            const cut = exportScopeIds ? scopedExportData(data, { ids: exportScopeIds as ReadonlySet<PersonId> }) : data;
            // What goes of the sources goes with the living (applyLivingPrivacy): of the whole tree the texts need no protection here.
            const out = mode === 'full' ? cut : exportScopeIds ? protectForOutput(cut, mode, 'html', { whole: data })
                : applyLivingPrivacy(data, mode, undefined, { keepDeceasedSources: true });
            exportSourcesLeft = { data, mode, ids: new Set(Object.keys(out.sources ?? {})), ...(exportScopeIds || mode === 'full' ? {} : { tree: out }) };
        }
        return exportSourcesLeft.ids;
    },

    /** The tree the export dialog measures: the exported one (null while another tree is read). */
    exportMeasuredData(): StromData | null {
        return exportOtherTree ? exportOtherTree.data : DataManager.getData();
    },

    /** Its id (null: no stored tree). */
    exportMeasuredTreeId(): TreeId | null {
        return exportOtherTree ? exportOtherTree.id : DataManager.getCurrentTreeId();
    },

    /**
     * The privacy choice changed (or the dialog opened): the estimate on what
     * remains. Every mode keeps the deceased's sources, citations and
     * attachments (spec 151 §12, K1.4), so the content's choices stay as they
     * are; the block's sentence says the deceased stay whole.
     */
    syncExportPrivacyEffects(): void {
        const mode = this.readExportPrivacyMode();
        // The images of the sources the protection leaves in.
        this.renderExportSourceImages();
        // The exported tree: another than the open one is measured once it is read.
        const data = this.exportMeasuredData();
        const section = document.getElementById('export-content-section');
        const showContent = !!section && section.style.display !== 'none';
        // A large tree: the dialog is there first, the estimate follows.
        const reading = showContent && !!data && data === DataManager.getData() && this.exportSizesReading();
        if (showContent && data && !reading) {
            // Per-category sizes computed here (open, privacy change); toggling never re-stringifies.
            const held = exportSourcesLeft?.data === data && exportSourcesLeft.mode === mode ? exportSourcesLeft : undefined;
            if (held?.sizes) this.exportContentSizes = held.sizes;
            else this.readExportContentSizes(mode === 'full' ? data
                : held?.tree ?? applyLivingPrivacy(data, mode, undefined, { keepDeceasedSources: true }));
            this.updateExportSizeEstimate();
        } else if (showContent) {
            // Another tree not read yet, or a large one not measured yet: no estimate rather than the open tree's.
            this.exportContentSizes = null;
            const el = document.getElementById('export-content-size');
            if (el) el.textContent = '';
        }
        // Measured: the protected copy is not kept while the dialog is open.
        delete exportSourcesLeft?.tree;
        // GEDCOM: the "Back" summary of the tree read, and what the choices leave out of its sources.
        this.syncExportGedcomBack();
        this.syncExportSourcesWarning();
    },

    /**
     * The tree the dialog sizes: the one exported. Another than the open tree
     * is read from storage, and the note and estimate follow once it is in.
     */
    async setExportMeasuredTree(treeId: TreeId | null): Promise<void> {
        const other = treeId && treeId !== DataManager.getCurrentTreeId() ? treeId : null;
        const target: typeof exportOtherTree = other ? { id: other, data: null } : null;
        exportOtherTree = target;
        if (!target) return;
        const data = await storedTreeForExport(target.id).catch(() => null);
        // A dialog opened meanwhile for another tree keeps its own.
        if (exportOtherTree !== target) return;
        target.data = data;
        target.read = true;
        // Its living people known now (B2): the block drawn again, the choice kept.
        exportPrivacyMode = this.readExportPrivacyMode();
        this.renderExportPrivacyBlock();
        this.syncExportPrivacyEffects();
    },

    /** A single content checkbox changed: refresh the estimate and preset highlight. */
    onExportContentChange(): void {
        this.renderExportSourceImages();
        this.updateExportSizeEstimate();
        this.syncExportPresetHighlight();
        this.syncExportSourcesWarning();
    },

    showExportPasswordDialog(
        callback: (password: string | null) => void,
        includeAuditLogOption = false,
        options: {
            passwordless?: boolean; content?: boolean;
            /**
             * The people exported when not the whole tree (a view, a person's
             * family tree, a list): the living among them decide the block (B2).
             */
            scopeIds?: Iterable<string>;
            /** Which export: sets the title and the lead sentence. */
            format?: ExportFormat;
            /**
             * The narrowed full backup (storage notice/dialog, asked to encrypt or
             * app data encrypted): one sentence, the switch already on, no
             * privacy or content choices.
             */
            quick?: { hint: string };
            /**
             * The one tree exported: it sizes the estimate and the privacy note
             * (the open tree when not given); its source images from the
             * research may be offered (the open tree only).
             */
            treeId?: TreeId;
            /** Every tree goes into the file (not only the current one). */
            allTrees?: boolean;
            /** GEDCOM: what the file is for, preselected ("back" from the What next card). */
            gedcomPurpose?: 'back' | 'share';
        } = {}
    ): void {
        this.exportPasswordCallback = callback;
        const quick = options.quick;
        exportQuick = !!quick;
        exportAllTrees = !!options.allTrees;
        exportTreeIdFor = options.treeId ?? null;
        const format = options.format ?? 'json';
        exportFormat = format;
        const e = strings.encryption;

        const title = document.getElementById('export-dialog-title');
        if (title) title.textContent = quick ? strings.fileCopy.save : e.exportTitle[format];
        const hint = document.getElementById('export-dialog-hint');
        if (hint) hint.textContent = quick ? quick.hint : e.exportLead[format];
        const privacySection = document.getElementById('export-privacy-section');
        if (privacySection) privacySection.style.display = quick ? 'none' : '';

        // Protecting living people (spec 151 §2): JSON Full data for oneself, an output that
        // leaves the tree the Settings' mode; the block is drawn once the measured tree is set below.
        exportPrivacyTouched = false;
        exportPrivacyMode = exportPresetPrivacy(format).mode;
        exportScopeIds = options.scopeIds ? new Set(options.scopeIds) : null;
        exportSourcesLeft = null;
        sourcesReading = null;

        // Encryption is an option, off by default; formats that cannot be
        // encrypted (GEDCOM, CSV) do not render it at all.
        const passwordless = options.passwordless ?? false;
        const block = this.exportEncryptBlock(!passwordless);
        const appEncrypted = SettingsManager.isEncryptionEnabled();
        const appHint = document.getElementById('export-app-encrypted-hint');
        if (appHint) appHint.hidden = !(quick && appEncrypted);
        const encryptToggle = document.getElementById('export-encrypt-toggle') as HTMLInputElement | null;
        if (encryptToggle) encryptToggle.checked = !!quick;
        this.toggleExportEncryption(!!quick, false);

        // Granular "Content" section (photos / attachments / notes / sources).
        // Formats that ignore content options (GEDCOM, CSV — passwordless) hide
        // it; every archive/JSON/HTML export shows it, defaulting to all-on. On
        // phones it starts folded to one summary line.
        const contentSection = document.getElementById('export-content-section');
        const showContent = !quick && (options.content ?? !passwordless);
        if (contentSection) {
            contentSection.style.display = showContent ? 'block' : 'none';
            contentSection.classList.remove('is-expanded');
        }
        document.getElementById('export-content-edit')?.setAttribute('aria-expanded', 'false');
        // A quick backup takes everything; so does an export that shows the section.
        if (showContent || quick) {
            for (const id of ['export-content-photos', 'export-content-attachments', 'export-content-notes', 'export-content-sources']) {
                const el = document.getElementById(id) as HTMLInputElement | null;
                if (el) el.checked = true;
            }
        }
        // Source images from the research: offered for one tree that has any (not for a quick save).
        this.setupExportSourceImages(showContent ? options.treeId ?? null : null);
        // What the chosen privacy leaves out, and the estimate on what remains: the exported tree's.
        void this.setExportMeasuredTree(exportAllTrees ? null : options.treeId ?? null);
        this.setupExportHouseLocation(format, options.treeId ?? null, !!quick);
        this.setupExportViewMode(format, !!quick);
        this.setupExportReliability(format, !!quick);
        this.renderExportPrivacyBlock();
        // GEDCOM: what the file is for (spec 066 §4); "Back" hides privacy and content.
        this.setupExportGedcomPurpose(format === 'gedcom' && !quick, options.gedcomPurpose ?? 'share');
        this.syncExportPrivacyEffects();
        if (showContent && this.exportGedcomPurpose() !== 'back') this.syncExportPresetHighlight();

        const modal = document.getElementById('export-password-modal');
        const input = block.querySelector<HTMLInputElement>('#export-password-input');
        const confirm = block.querySelector<HTMLInputElement>('#export-password-confirm');
        const error = block.querySelector<HTMLElement>('#export-password-error');

        if (!modal || !input || !confirm) return;

        // Setup dialog stack - this is a terminal dialog (no parent to return to)
        this.clearDialogStack();
        this.pushDialog('export-password-modal');

        // Clear fields
        input.value = '';
        confirm.value = '';
        if (error) {
            clearPasswordFieldErrors(error);
            error.removeAttribute('role');
            error.style.display = 'none';
            error.textContent = '';
        }
        // A quick save starts with encryption on: the insecure-address notice at once.
        if (quick) resetPasswordError(error);

        // Show audit log checkbox only for full backup (Export All) when audit logging is enabled
        const auditLogSection = document.getElementById('export-audit-log-section');
        const auditLogToggle = document.getElementById('export-audit-log-toggle') as HTMLInputElement;
        if (auditLogSection && auditLogToggle) {
            if (includeAuditLogOption && SettingsManager.isAuditLogEnabled()) {
                // hasEntries is async — testing the Promise itself was always
                // truthy. Hide first, reveal once any tree has entries.
                auditLogSection.style.display = 'none';
                const trees = TreeManager.getTrees();
                void Promise.all(trees.map(t => AuditLogManager.hasEntries(t.id).catch(() => false)))
                    .then(results => {
                        auditLogSection.style.display = results.some(Boolean) ? 'block' : 'none';
                    });
            } else {
                auditLogSection.style.display = 'none';
            }
            auditLogToggle.checked = false;
        }

        modal.classList.add('active');
        // The action has the focus — the password only when encrypting was asked for.
        if (quick) input.focus();
        else (document.getElementById('export-submit-btn') as HTMLButtonElement | null)?.focus();

        // Handle Enter key - first input focuses second, second confirms
        input.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                confirm.focus();
            }
        };
        confirm.onkeydown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.confirmExportPassword();
            }
        };
    },

    /**
     * Close export password dialog
     */
    closeExportPasswordDialog(): void {
        // Images loading before the export stop (those loaded stay).
        this.stopExportImageLoad();
        document.getElementById('export-password-modal')?.classList.remove('active');
        this.clearDialogStack();
        if (this.exportPasswordCallback) {
            this.exportPasswordCallback = null;
        }
    },

    /**
     * Export without password (no encryption)
     */
    /**
     * The encryption block (switch + password fields), in the dialog or taken
     * out of it for formats that cannot be encrypted. Returns it either way.
     */
    exportEncryptBlock(present: boolean): HTMLElement {
        const block = document.getElementById('export-encrypt-block') ?? detachedEncryptBlock!;
        // Back to its place in the markup: before the images progress, inside the
        // dialog's padded body (the buttons sit in the footer outside it).
        const anchor = document.getElementById('export-images-progress')
            ?? document.querySelector('#export-password-modal .export-buttons');
        if (present && !block.isConnected && anchor) anchor.before(block);
        if (!present && block.isConnected) {
            block.remove();
            detachedEncryptBlock = block;
        }
        return block;
    },

    /**
     * Show the password fields only while "Encrypt with a password" is on.
     * Turning it off empties them; the button says what it will do.
     */
    toggleExportEncryption(on: boolean, fromUser = true): void {
        const toggle = document.getElementById('export-encrypt-toggle') as HTMLInputElement | null;
        toggle?.setAttribute('aria-checked', String(on));
        for (const id of ['export-password-group', 'export-password-confirm-group']) {
            const el = document.getElementById(id);
            if (el) el.hidden = !on;
        }
        const input = document.getElementById('export-password-input') as HTMLInputElement | null;
        const confirm = document.getElementById('export-password-confirm') as HTMLInputElement | null;
        const error = document.getElementById('export-password-error');
        if (!on) {
            if (input) input.value = '';
            if (confirm) confirm.value = '';
            if (error) {
                clearPasswordFieldErrors(error);
                error.style.display = 'none';
            }
        } else if (!isCryptoAvailable()) {
            // Said before a password is typed: it cannot encrypt here (GitHub #13).
            resetPasswordError(error);
        }
        const btn = document.getElementById('export-submit-btn');
        if (btn) {
            const f = strings.fileCopy;
            const en = strings.encryption;
            btn.textContent = exportQuick ? (on ? f.saveEncryptedBtn : f.save) : (on ? en.exportEncryptedBtn : en.exportBtn);
        }
        if (fromUser) (on ? input : toggle)?.focus();
    },

    /** Phones: unfold the content choices from their one-line summary. */
    expandExportContent(): void {
        document.getElementById('export-content-section')?.classList.add('is-expanded');
        document.getElementById('export-content-edit')?.setAttribute('aria-expanded', 'true');
    },

    /**
     * The dialog's one button: encrypted when ticked, else a plain file. The
     * dialog stays while the file is made (2g): the button "Saving…", a line
     * above the footer with what goes into it, leaving the page asks; it goes
     * once the file is handed to the browser (its download / "Save as" shows
     * it, a toast names the file). A failure stays in the dialog with "Try again".
     */
    async confirmExport(): Promise<void> {
        // The images loaded for the file stay until it is made.
        const release = holdResearchImages();
        try {
            // "All from the research": the rest loads first (the footer shows it); stopped, the dialog stays.
            if (!(await this.loadImagesBeforeExport(exportQuick))) return;
            const encrypt = (document.getElementById('export-encrypt-toggle') as HTMLInputElement | null)?.checked;
            if (encrypt) await this.confirmExportPassword();
            else await this.exportWithoutPassword();
        } finally {
            release();
        }
    },

    async exportWithoutPassword(): Promise<void> {
        if (!this.exportPasswordCallback) return;
        await this.runExportSave(null);
    },

    /**
     * Confirm export password and proceed with encrypted export
     */
    async confirmExportPassword(): Promise<void> {
        const input = document.getElementById('export-password-input') as HTMLInputElement;
        const confirm = document.getElementById('export-password-confirm') as HTMLInputElement;
        const error = document.getElementById('export-password-error');

        if (!input || !confirm || !this.exportPasswordCallback) return;

        const password = input.value;
        const confirmPassword = confirm.value;

        // No Web Crypto at this address: an encrypted file cannot be made (GitHub #13).
        if (!requireCrypto(error)) return;

        // Password is required for encrypted export
        if (password.length < 6) {
            showPasswordError(error, strings.encryption.minLength, input, () => input.value.length >= 6);
            return;
        }

        if (password !== confirmPassword) {
            showPasswordError(error, strings.encryption.passwordMismatch, confirm, () => confirm.value === input.value);
            return;
        }

        await this.runExportSave(password);
    },

    /** What the file being made carries, for the line above the footer (2g): "Saving the backup… 2,400 people, 18 photos". */
    exportSaveStep(): string {
        const b = strings.busy;
        const backup = exportFormat === 'json' || exportFormat === 'all' || exportQuick;
        const lead = backup ? b.savingBackup : b.savingFile;
        const fmt = (n: number): string => {
            try { return new Intl.NumberFormat(getCurrentLanguage()).format(n); } catch { return String(n); }
        };
        const parts: string[] = [];
        if (exportAllTrees) {
            const people = TreeManager.getTrees().reduce((n, t) => n + (t.personCount || 0), 0);
            if (people > 0) parts.push(b.filePeople(people, fmt(people)));
        } else {
            const data = this.exportMeasuredData();
            const people = data ? Object.keys(data.persons ?? {}).length : 0;
            if (people > 0) parts.push(b.filePeople(people, fmt(people)));
            const photos = data && exportFormat !== 'csv' && this.readExportContentOptions().photos !== false
                ? Object.values(data.persons ?? {}).filter(p => p.photo).length : 0;
            if (photos > 0) parts.push(b.filePhotos(photos, fmt(photos)));
        }
        return parts.length ? `${lead} ${parts.join(', ')}` : lead;
    },

    /**
     * The file with the images near the memory limit (spec 135): Continue, Cancel, or
     * Continue without the images (the Content choices then leave them out). Whether to go on.
     * `sealed`: the file goes under a password (sealed whole, its images whole in memory).
     */
    async exportMemoryCheck(sealed = false): Promise<boolean> {
        const contentShown = document.getElementById('export-content-section')?.style.display === 'block';
        const go = await confirmMemoryForOutput({
            allTrees: exportAllTrees,
            data: exportAllTrees ? null : this.exportMeasuredData(),
            treeId: exportTreeIdFor ?? DataManager.getCurrentTreeId(),
            content: this.readExportContentOptions(),
            canLeaveOut: contentShown && this.exportGedcomPurpose() !== 'back',
            whole: sealed,
        });
        if (go === 'cancel') return false;
        if (go === 'without') {
            for (const id of ['export-content-photos', 'export-content-attachments']) {
                const el = document.getElementById(id) as HTMLInputElement | null;
                if (el) el.checked = false;
            }
            const fieldset = document.getElementById('export-source-images');
            if (fieldset && fieldset.dataset.choice) {
                this.setExportSourceImages('none');
            }
            this.onExportContentChange();
        }
        return true;
    },

    /** The export's file made while the dialog stays (see confirmExport). */
    async runExportSave(password: string | null): Promise<void> {
        const callback = this.exportPasswordCallback;
        if (!callback) return;
        const btn = document.getElementById('export-submit-btn') as HTMLElement | null;
        const backup = exportFormat === 'json' || exportFormat === 'all' || exportQuick;
        const close = (): void => {
            document.getElementById('export-password-modal')?.classList.remove('active');
            this.clearDialogStack();
            if (this.exportPasswordCallback === callback) this.exportPasswordCallback = null;
        };
        const work = async (): Promise<string | null> => {
            const release = holdLeave('export');
            let releaseImages = (): void => { /* none yet */ };
            try {
                releaseImages = await this.holdExportImages(exportQuick);
                const file = await callback(password);
                return typeof file === 'string' ? file : null;
            } finally {
                releaseImages();
                release();
            }
        };
        const saved = (file: string | null): void => {
            close();
            const failed = this.exportFailedImagesLine();
            const done = file ? (backup ? strings.busy.backupSaved(file) : strings.busy.fileSaved(file)) : '';
            if (done || failed) this.showToast([done, failed].filter(Boolean).join(' '), failed ? 8000 : 4000);
        };
        if (btn && isBusy(btn)) return;
        // The tree's photos still on their way: the file waits for them (spec 116 §8); a CSV has none.
        if (exportFormat !== 'csv') {
            const treeId = exportAllTrees ? undefined : exportTreeIdFor ?? DataManager.getCurrentTreeId();
            const of = exportAllTrees ? { allTrees: true } : { treeId };
            const waits = outputImagesToAwait(of);
            const title = exportFormat === 'gedcom' ? strings.photos.out.gedcom : strings.photos.out.backup;
            if (await imagesBeforeOutput(title, { el: btn, ...of }) === 'cancelled') return;
            if (this.exportPasswordCallback !== callback) return;
            // The tree as stored (its photos stored once they all came) is what goes into the file.
            if (waits) await TreeManager.flush();
            // The file with its images may need more memory than the page has (spec 135): asked first.
            if (!(await this.exportMemoryCheck(!!password)) || this.exportPasswordCallback !== callback) return;
        }
        if (!btn || isBusy(btn)) {
            saved(await work());
            return;
        }
        const line = busyStep(btn, this.exportSaveStep());
        await runBusy(btn, async ctl => {
            try {
                saved(await work());
            } catch (err) {
                console.error('Export failed:', err);
                const full = err instanceof DOMException && err.name === 'QuotaExceededError';
                ctl.end({
                    ok: false, kind: 'error',
                    text: full ? strings.busy.noSpace : backup ? strings.busy.backupFailed : strings.busy.fileSaveFailed,
                    retry: () => { void this.runExportSave(password); },
                });
            } finally {
                line.clear();
            }
        }, { label: strings.busy.saving, kind: 'local' });
    },

    /**
     * Get CryptoSession for external use
     */
    getCryptoSession(): typeof CryptoSession {
        return CryptoSession;
    },
});
