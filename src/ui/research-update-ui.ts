/**
 * An older Strom Research (1.11 and before: its bridge says nothing of what it
 * takes; or one that does not keep what the tree has: 1.12 no titles, 1.37 no house names or hidden locations
 * and no order of marriages set by hand, prod 3.33.0 N3): a quiet line "The research has an older version… How to update…"
 * (the research menu's state block), in Research for this tree and by the Attachments heading, and
 * the dialog with the one command for every install (`strom update`), the npm
 * one, and the install line as the way when that fails. "Check again" asks
 * the bridge; updated, the tree goes on by itself and the line goes.
 */

import { strings } from '../strings.js';
import { storedResearchBridge } from '../research-device.js';
import { researchLosesOf, type ResearchLost } from '../research-link.js';
import { DataManager } from '../data.js';
import { researchHere } from './research-ui.js';
import { installChannel, npmUpdateCommand } from '../research-install.js';
import { isBetaBuildHere } from '../pwa.js';
import { uiModule } from './module.js';

const DIALOG_ID = 'research-update-modal';
const UPDATE_COMMAND = 'strom update';
/** How long "Check again" waits for the bridge. */
const CHECK_TIMEOUT_MS = 4000;

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** What an older research does not keep, in words ("titles and house names…"); `one`: a single thing (the order). */
function lostWords(lost: readonly ResearchLost[]): { what: string; one: boolean } {
    const u = strings.researchOlder;
    const words = lost.map(k => u.lostWords[k]);
    const what = words.length > 1 ? `${words.slice(0, -1).join(', ')}${u.lostAnd}${words[words.length - 1]}` : words[0] ?? '';
    return { what, one: lost.length === 1 && lost[0] === 'order' };
}

/** The update dialog's first sentence: what the research does not keep, when that is why. */
function lostIntro(lost: readonly ResearchLost[] | undefined, version: string): string {
    const u = strings.researchOlder;
    if (!lost?.length) return u.intro(version);
    const w = lostWords(lost);
    return u.lostIntro(version, w.what, w.one);
}

export const researchUpdateMethods = uiModule({
    /**
     * The open tree's research is an older version: its bridge is known on
     * this computer and it never said what it takes. Its version when it
     * answered in this page ('' = not known). Null: not older (or not known).
     */
    researchOlderVersion(): { version: string; lost?: ResearchLost[] } | null {
        const ctx = this.researchSyncLink();
        if (!ctx || !researchHere()) return null;
        const id = ctx.link.id;
        if (!storedResearchBridge(id)?.base) return null;
        if (!this.researchSyncCapable(id)) return { version: this.researchBridgeVersion(id) };
        // One that sends, but does not keep what this tree has — titles (1.12, B-1), house names or a hidden
        // location, an order of marriages set by hand (1.37, prod 3.33.0 N3): they stay here only.
        const lost = researchLosesOf(DataManager.getData(), this.researchStatusOf(id)?.features);
        if (lost.length) return { version: this.researchBridgeVersion(id), lost };
        return null;
    },


    /** The quiet line with its "How to update…" link (HTML; '' when the research is not older). */
    researchOlderLineHtml(where: 'settings' | 'attachments'): string {
        const older = this.researchOlderVersion();
        // What it does not keep is no matter of the attachments.
        if (!older || (older.lost && where === 'attachments')) return '';
        const u = strings.researchOlder;
        const lost = older.lost ? lostWords(older.lost) : null;
        const text = where === 'attachments' ? strings.media.olderResearch : lost ? u.lostLine(older.version, lost.what, lost.one) : u.line(older.version);
        return `<span class="research-older-text">${esc(text)}</span> `
            + `<button type="button" class="link-button research-older-how" data-research-update="${where}" onclick="window.Strom.UI.showResearchUpdateHelp()">${esc(u.how)}</button>`;
    },

    /**
     * The research menu's state block for an older research: an amber dot (the chat and a send by its
     * link go on), the fact, what waits for the update, "Update…" on the right; the whole sentence
     * with the version is its hint ('' when the research is not older; menu 1020 D15).
     */
    researchOlderBlockHtml(): string {
        const older = this.researchOlderVersion();
        if (!older) return '';
        const u = strings.researchOlder;
        const title = u.blockTitle('');
        const lost = older.lost ? lostWords(older.lost) : null;
        const sub = lost ? u.lostSub(lost.what, lost.one) : u.blockSub;
        const note = esc(lost ? u.lostLine(older.version, lost.what, lost.one) : u.line(older.version));
        return `<div class="research-sync-block research-sync-block--warn research-older-block" id="research-older-block" role="group" aria-label="${esc(title)}">`
            + '<span class="research-sync-dot" aria-hidden="true"></span>'
            + `<div class="research-sync-status" id="research-older-status" title="${note}" aria-description="${note}"><div class="research-sync-title">${esc(title)}</div>`
            + `<div class="research-sync-sub">${esc(sub)}</div></div>`
            + `<button type="button" class="research-sync-link research-sync-main research-older-how" role="menuitem" data-research-update="menu"`
            + ` aria-describedby="research-older-status" onclick="window.Strom.UI.showResearchUpdateHelp()">${esc(u.blockHow)}</button>`
            + '</div>';
    },

    /** How to update the research; `forAsk`: from the help, one before 1.40 that does not answer questions about Strom (spec 099). */
    showResearchUpdateHelp(forAsk = false): void {
        this.closeActionsMenu();
        document.getElementById(DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.id = DIALOG_ID;
        if (forAsk) overlay.dataset.ask = '1';
        overlay.className = 'modal-overlay active';
        document.body.appendChild(overlay);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) this.closeResearchUpdateHelp(); });
        this.renderResearchUpdateHelp('');
        this.pushDialog(DIALOG_ID);
    },

    renderResearchUpdateHelp(note: string): void {
        const overlay = document.getElementById(DIALOG_ID);
        if (!overlay) return;
        const u = strings.researchOlder;
        const older = this.researchOlderVersion();
        const version = older?.version ?? '';
        const row = (cmd: string): string => `
            <div class="install-line-row">
                <code class="install-line" tabindex="0" data-line="${esc(cmd)}">${esc(cmd)}</code>
                <button type="button" class="install-copy" data-act="copy">${esc(strings.install.copy)}</button>
            </div>`;
        overlay.innerHTML = `
            <div class="modal modal--md research-update-dialog" role="dialog" aria-modal="true" aria-labelledby="research-update-title">
                <div class="modal-header">
                    <h2 id="research-update-title">${esc(u.title)}</h2>
                    <button type="button" class="close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="modal-content">
                    <p class="research-update-intro">${esc(overlay.dataset.ask ? strings.helpAsk.older : lostIntro(older?.lost, version))}</p>
                    <p class="research-update-label">${esc(u.runInTerminal)}</p>
                    ${row(UPDATE_COMMAND)}
                    <p class="research-update-label">${esc(u.npm)}</p>
                    ${row(npmUpdateCommand(installChannel(isBetaBuildHere())))}
                    <p class="research-update-hint">${esc(u.restart)}</p>
                    <p class="research-update-hint">${esc(u.fallback)} <button type="button" class="link-button" data-act="install">${esc(u.showInstall)}</button></p>
                    ${note ? `<p class="research-update-note" role="status">${esc(note)}</p>` : ''}
                </div>
                <div class="buttons">
                    <button type="button" class="secondary" data-act="close">${esc(strings.buttons.close)}</button>
                    <button type="button" class="primary" data-act="check">${esc(u.check)}</button>
                </div>
            </div>`;
        overlay.querySelector('.close-btn')?.addEventListener('click', () => this.closeResearchUpdateHelp());
        overlay.querySelectorAll<HTMLButtonElement>('[data-act]').forEach(btn => btn.addEventListener('click', () => {
            const act = btn.dataset.act;
            if (act === 'close') this.closeResearchUpdateHelp();
            else if (act === 'check') void this.checkResearchUpdated();
            else if (act === 'install') {
                this.closeResearchUpdateHelp();
                this.showResearchInstall('install');
            } else if (act === 'copy') {
                void this.copyResearchInstallLine(btn.parentElement?.querySelector<HTMLElement>('.install-line'), false);
            }
        }));
    },

    /** "Check again": ask the bridge; updated, the tree goes on by itself and the dialog closes. */
    async checkResearchUpdated(): Promise<void> {
        const ctx = this.researchSyncLink();
        if (!ctx) { this.closeResearchUpdateHelp(); return; }
        const u = strings.researchOlder;
        const btn = document.querySelector<HTMLButtonElement>(`#${DIALOG_ID} [data-act="check"]`);
        if (btn) { btn.disabled = true; btn.textContent = u.checking; }
        const status = await this.askResearchBridge(ctx.link.id, CHECK_TIMEOUT_MS);
        const stillNoAsk = !!document.getElementById(DIALOG_ID)?.dataset.ask && this.helpAskState() === 'older';
        if (status && !stillNoAsk && this.researchSyncCapable(ctx.link.id) && !this.researchOlderVersion()?.lost) {
            this.closeResearchUpdateHelp();
            this.showToast(u.updated(status.version), 5000);
            this.researchAutoArm();
            this.refreshResearchSyncUi();
            this.renderAttachmentsList();
            void this.researchOriginalsKick();
            return;
        }
        this.renderResearchUpdateHelp(status ? u.stillOlder(status.version) : u.notAnswering);
    },

    closeResearchUpdateHelp(): void {
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
    },
});
