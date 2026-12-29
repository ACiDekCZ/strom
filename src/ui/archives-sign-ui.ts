/**
 * A signature at an archive by hand only (spec 206 §4–§6): the step with what
 * it means, the question asked of the research and the wait for its answer,
 * and taking a signature back. Opened only from the last row of an archive's
 * detail; nothing else in the app leads here or speaks of it.
 *
 * The app never signs: it asks the bridge for a question (`POST
 * archives/sign`), opens the research's own window with it and reads
 * `/status.archives.sign` until the question ends. Whether the archive is
 * signed is only what the list of archives says then. The wait belongs to the
 * window that asked; closed, it says nothing more, the question goes on there.
 */

import { getCurrentLanguage, strings } from '../strings.js';
import { uiModule } from './module.js';
import { fetchArchives, keptArchives, type ArchiveItem, type ArchivesList, type LiveArchiveSign } from '../research-archives.js';
import { postArchiveRevoke, postArchiveSign, postArchiveSignCancel } from '../research-archives-write.js';
import { researchDeviceAllows, researchSchemeUrl, type LiveStatus } from '../research-link.js';
import { announcedResearchScheme } from '../research-device.js';
import { BRIDGE_ANSWER_MS } from '../bridge-ask.js';
import { archiveSignBodyHtml, archiveSignFootHtml, archiveSignHeadHtml, archiveSignPendKey, type ArchiveSignPage } from './archives-sign-view.js';
import { ARCHIVES_PEND, archiveRevokePendKey, type ArchivesView } from './archives-settings-view.js';
import { ARCHIVES_WINDOW_ID } from './archives-window-id.js';
import { bridgeBase } from './history-ui.js';
import { lastBridgeStatus } from './research-sync-ui.js';
import { signScopeOn } from '../source-route.js';
import { anyPend, clearPendRefusals, endPend, setPendRefusal, startPend, type PendRefusal } from './switch-pend.js';

/** The longest wait for the answer; the research ends its question by itself after the same time. */
export const ARCHIVE_SIGN_WAIT_MS = 10 * 60_000;
/** How often the research is asked while the wait is shown (no event tells of the question). */
const SIGN_ASK_MS = 1000;
/** Reads in a row without this question (or without an answer) before it counts: one may have begun before it was asked. */
const SIGN_GONE_READS = 2;

/** The signature being given in this window; null: none. */
let giving: {
    rid: string;
    key: string;
    shown: ArchiveSignPage;
    req?: string;
    since: number;
    /** Reads in a row without this question. */
    gone: number;
} | null = null;
/** What has just happened to a signature here, said in the archive's detail until it is left. */
let note: NonNullable<ArchivesView['note']> | null = null;
/** The archives the running research said can be signed, of the last fresh read. */
let signable: { rid: string; keys: Set<string> } = { rid: '', keys: new Set() };

/** The research says what a signature covers; not running, what its last known list said. */
function signScopeHere(rid: string): boolean {
    return signScopeOn(lastBridgeStatus(rid)?.features)
        || !!keptArchives(rid)?.list.items.some(i => i.signed?.covers || i.paused?.covers || i.lapsed?.covers);
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

export const archivesSignMethods = uiModule({
    /** What the detail needs to know of signatures. */
    archivesSignView(rid: string): Pick<ArchivesView, 'signable' | 'note' | 'scope'> {
        // Signed again since, from another window too: "taken back, by hand only" no longer holds (it is set only while not signed).
        if (note?.kind === 'revoked') {
            const { key } = note;
            if (keptArchives(rid)?.list.items.find(i => i.key === key)?.route === 'signed') note = null;
        }
        // "Tasks went back to the queue" holds only while the signature does.
        if (note?.kind === 'signed') {
            const { key } = note;
            if (keptArchives(rid)?.list.items.find(i => i.key === key)?.route !== 'signed') note = null;
        }
        return { signable: signable.rid === rid ? signable.keys : new Set<string>(), note, scope: signScopeHere(rid) };
    },

    /** A fresh list, straight from the research: which archives can be signed now. */
    noteArchivesSignable(rid: string, list: ArchivesList): void {
        signable = { rid, keys: new Set(list.items.filter(i => i.signable).map(i => i.key)) };
        // The step stands only while the archive can be signed.
        if (giving?.rid === rid && giving.shown.page === 'step' && !signable.keys.has(giving.key)) giving = null;
    },

    /** One archive as the research has just said it. */
    noteArchiveSignable(rid: string, item: ArchiveItem): void {
        if (signable.rid !== rid) signable = { rid, keys: new Set() };
        if (item.signable) signable.keys.add(item.key);
        else signable.keys.delete(item.key);
    },

    /** The research does not run, or its list could not be read: nothing can be signed. */
    forgetArchivesSignable(): void {
        signable = { rid: '', keys: new Set() };
    },

    /** The window or the archive's detail was left: no page of a signature, nothing said of the last one. */
    leaveArchiveSign(): void {
        giving = null;
        note = null;
    },

    /** The page of a signature shown instead of the detail of `item`, or null. */
    archiveSignPage(item: ArchiveItem | null): { head: string; body: string; foot: string } | null {
        if (!giving || !item || giving.key !== item.key) return null;
        return {
            head: archiveSignHeadHtml(item, giving.shown),
            body: archiveSignBodyHtml(item, giving.shown, getCurrentLanguage(), signScopeHere(giving.rid)),
            foot: archiveSignFootHtml(item, giving.shown),
        };
    },

    /** The clicks of the detail's last row, of its "Revoke" and of the pages of a signature. */
    bindArchiveSign(overlay: HTMLElement, key: string): void {
        const on = (id: string, run: () => void): void => {
            overlay.querySelector<HTMLElement>(`#${id}`)?.addEventListener('click', run);
        };
        on('archives-own-risk', () => this.openArchiveSignStep(key));
        on('archives-revoke', () => { void this.revokeArchiveSign(key); });
        on('archives-sign-back', () => this.closeArchiveSign());
        on('archives-sign-to', () => this.closeArchiveSign());
        on('archives-sign-cancel', () => this.archiveSignEscape());
        on('archives-sign-go', () => { void this.startArchiveSign(key); });
        // Only a click or the space bar: Enter passed on from the box or held down must not sign anything.
        overlay.querySelector('#archives-sign-go')?.addEventListener('keydown', (e) => {
            if ((e as KeyboardEvent).key === 'Enter') e.preventDefault();
        });
        overlay.querySelector<HTMLInputElement>('#archives-sign-check')?.addEventListener('change', (e) => {
            if (giving?.shown.page !== 'step') return;
            giving.shown.checked = (e.currentTarget as HTMLInputElement).checked;
            this.renderResearchArchives();
        });
    },

    /** Another page of the window: from its top, the focus on its title. */
    showArchiveSignPage(): void {
        this.renderResearchArchives();
        const overlay = document.getElementById(ARCHIVES_WINDOW_ID);
        const box = overlay?.querySelector<HTMLElement>('.modal-content');
        if (box) box.scrollTop = 0;
        overlay?.querySelector<HTMLElement>('#research-archives-title')?.focus({ preventScroll: true });
    },

    openArchiveSignStep(key: string): void {
        // Signing is a person's at the computer with the research, never on a device.
        if (!researchDeviceAllows('archives-sign') || anyPend(ARCHIVES_PEND)) return;
        clearPendRefusals(ARCHIVES_PEND);
        note = null;
        giving = { rid: this.archivesWindowResearch(), key, shown: { page: 'step', checked: false }, since: 0, gone: 0 };
        this.showArchiveSignPage();
    },

    /** Back to the archive's detail. */
    closeArchiveSign(): void {
        if (!giving) return;
        clearPendRefusals(ARCHIVES_PEND);
        giving = null;
        this.showArchiveSignPage();
        document.querySelector<HTMLElement>(`#${ARCHIVES_WINDOW_ID} #archives-own-risk`)?.focus();
    },

    /** "Cancel" and Escape: the question waiting in the research's window is called off, any other page only left. True: done here. */
    archiveSignEscape(): boolean {
        if (!giving) return false;
        if (giving.shown.page === 'wait') void this.cancelArchiveSign();
        else this.closeArchiveSign();
        return true;
    },

    /**
     * "Sign in the research window": the question is made, the research's window opened with it, and the wait shown.
     * Nothing is signed by this. Left meanwhile, the question just made is called off.
     */
    async startArchiveSign(key: string): Promise<void> {
        const g = giving;
        if (!researchDeviceAllows('archives-sign') || !g || g.key !== key || g.shown.page !== 'step' || !g.shown.checked || anyPend(ARCHIVES_PEND)) return;
        const rid = g.rid;
        const pend = archiveSignPendKey(key);
        const base = this.researchBridgeUp(rid) ? bridgeBase(rid) : null;
        clearPendRefusals(ARCHIVES_PEND);
        if (!base) {
            setPendRefusal(pend, { text: strings.treeSettings.archives.refusedDown });
            this.renderResearchArchives();
            return;
        }
        const before = keptArchives(rid)?.list.items.find(i => i.key === key)?.route === 'signed';
        startPend(pend, { label: strings.treeSettings.rtBusy, redraw: () => this.renderResearchArchives() });
        this.renderResearchArchives();
        const res = await postArchiveSign(base, key);
        const url = res.ok ? researchSchemeUrl('archive', { tree: rid, host: res.host, archiveDo: 'sign', signReq: res.req }, announcedResearchScheme()) : null;
        const changed = !res.ok && (res.code === 'sign-none' || res.code === 'unknown-archive');
        await endPend(pend, res.ok ? undefined : changed ? undefined : { text: this.archivesRefusalText(res) });
        if (giving !== g) {
            if (res.ok) void postArchiveSignCancel(base, key, res.req);
            return;
        }
        if (!res.ok) {
            if (changed) {
                if (res.item?.key === key) this.takeArchiveItem(rid, res.item);
                giving = null;
                note = { key, kind: 'changed', at: Date.now() };
                this.showArchiveSignPage();
                void this.readResearchArchives();
            } else {
                this.renderResearchArchives();
            }
            return;
        }
        if (!url) return;
        g.req = res.req;
        g.since = Date.now();
        g.shown = { page: 'wait', slow: false, before };
        this.showArchiveSignPage();
        void this.launchResearchLink(url, 'terminal', null, {
            quiet: true,
            proof: (st) => st.archives?.sign?.req === res.req && (st.archives.sign.opened === true || st.archives.sign.state !== 'waiting'),
        }).then(how => {
            if (how !== 'limit' || giving !== g || g.shown.page !== 'wait') return;
            g.shown = { ...g.shown, slow: true };
            this.renderResearchArchives();
        });
        void this.watchArchiveSign(res.req);
    },

    /** The research asked again and again until the question ends, the research stops answering or the wait is left. */
    async watchArchiveSign(req: string): Promise<void> {
        const here = (): boolean => giving?.req === req && giving.shown.page === 'wait';
        let silent = 0;
        while (here()) {
            await sleep(SIGN_ASK_MS);
            if (!here()) return;
            const rid = giving!.rid;
            const status = await this.askResearchBridge(rid, BRIDGE_ANSWER_MS, bridgeBase(rid) ?? undefined);
            if (!here()) return;
            if (status) {
                silent = 0;
                this.takeArchiveSign(status, true);
            } else if (this.researchBridgeUp(rid) || this.researchBridgeAnswer(rid)?.busy) {
                silent = 0;
            } else if (++silent >= SIGN_GONE_READS) {
                this.endArchiveSign('down');
            }
            if (here() && Date.now() - giving!.since > ARCHIVE_SIGN_WAIT_MS) this.endArchiveSign('no-answer');
        }
    },

    /**
     * What the research says of this window's question. `read`: a read of the wait itself – only those count the
     * question as gone (called off elsewhere, another window's in its place).
     */
    takeArchiveSign(status: LiveStatus, read = false): void {
        const g = giving;
        if (!g?.req || g.shown.page === 'step') return;
        const said: LiveArchiveSign | undefined = status.archives?.sign;
        if (said?.req !== g.req) {
            if (g.shown.page !== 'wait' || !read) return;
            if (++g.gone >= SIGN_GONE_READS) void this.finishArchiveSign();
            return;
        }
        g.gone = 0;
        // The wait ended here already (the research was not answering): only a signature given meanwhile changes that.
        if (g.shown.page === 'end' && said.state !== 'signed') return;
        switch (said.state) {
            case 'waiting':
                if (said.opened && g.shown.page === 'wait' && g.shown.slow) {
                    g.shown = { ...g.shown, slow: false };
                    this.renderResearchArchives();
                }
                return;
            case 'declined': void this.finishArchiveSign(Date.parse(said.at) || Date.now()); return;
            case 'timeout': this.endArchiveSign('no-answer'); return;
            case 'not-opened': this.endArchiveSign('not-opened'); return;
            case 'signed': void this.finishArchiveSign(undefined, said.requeued); return;
            default: void this.finishArchiveSign();
        }
    },

    /** The wait ended without an answer: its page says so. */
    endArchiveSign(why: 'no-answer' | 'not-opened' | 'down'): void {
        if (giving?.shown.page !== 'wait') return;
        clearPendRefusals(ARCHIVES_PEND);
        giving.shown = { page: 'end', why };
        this.showArchiveSignPage();
    },

    /** The question ended: the archive's detail as the list says it now (`declinedAt`: answered no there; `requeued`: the tasks a signature gave back to the agent). */
    async finishArchiveSign(declinedAt?: number, requeued = 0): Promise<void> {
        const g = giving;
        if (!g) return;
        const base = bridgeBase(g.rid);
        const read = base ? await fetchArchives(base) : null;
        if (giving !== g) return;
        if (read?.ok) this.takeArchivesList(g.rid, read.list);
        giving = null;
        note = declinedAt !== undefined ? { key: g.key, kind: 'declined', at: declinedAt }
            : requeued > 0 ? { key: g.key, kind: 'signed', at: Date.now(), n: requeued } : null;
        clearPendRefusals(ARCHIVES_PEND);
        this.showArchiveSignPage();
        if (!read?.ok) void this.readResearchArchives();
    },

    /** "Cancel" of the wait: the question goes; answered meanwhile, its real result is shown. */
    async cancelArchiveSign(): Promise<void> {
        const g = giving;
        const pend = g ? archiveSignPendKey(g.key) : '';
        if (!g?.req || g.shown.page !== 'wait' || anyPend(ARCHIVES_PEND)) return;
        const base = bridgeBase(g.rid);
        if (!base) { this.endArchiveSign('down'); return; }
        clearPendRefusals(ARCHIVES_PEND);
        startPend(pend, { label: strings.treeSettings.rtBusy, redraw: () => this.renderResearchArchives() });
        this.renderResearchArchives();
        const res = await postArchiveSignCancel(base, g.key, g.req);
        await endPend(pend, res.ok || res.code === 'network' || giving !== g ? undefined : { text: this.archivesRefusalText(res) });
        if (giving !== g || g.shown.page !== 'wait') return;
        if (res.ok) await this.finishArchiveSign(res.state === 'declined' ? Date.now() : undefined);
        else if (res.code === 'network') this.endArchiveSign('down');
        else this.renderResearchArchives();
    },

    /** "Revoke": at once, without a question (it only makes the way stricter); what the research answers is what holds. */
    async revokeArchiveSign(key: string): Promise<void> {
        const rid = this.archivesWindowResearch();
        const base = this.researchBridgeUp(rid) ? bridgeBase(rid) : null;
        const pend = archiveRevokePendKey(key);
        if (!base || !researchDeviceAllows('archives-revoke') || anyPend(ARCHIVES_PEND)) return;
        const again = (): void => { void this.revokeArchiveSign(key); };
        clearPendRefusals(ARCHIVES_PEND);
        note = null;
        startPend(pend, { label: strings.treeSettings.rtBusy, redraw: () => this.renderResearchArchives() });
        this.renderResearchArchives();
        const res = await postArchiveRevoke(base, key);
        let refusal: PendRefusal | undefined;
        if (res.ok) {
            if (res.item?.key === key) this.takeArchiveItem(rid, res.item);
        } else {
            // Without an answer it may have gone through: the list says it.
            const read = res.code === 'network' ? await fetchArchives(base) : null;
            if (read?.ok) this.takeArchivesList(rid, read.list);
            if (!read?.ok || read.list.items.find(i => i.key === key)?.route === 'signed') {
                refusal = { text: this.archivesRefusalText(res), ...(['network', 'busy', 'locked', 'full', 'settings'].includes(res.code) ? { retry: again } : {}) };
            }
        }
        await endPend(pend, refusal);
        if (this.archivesWindowResearch() !== rid) return;
        if (!refusal && keptArchives(rid)?.list.items.find(i => i.key === key)?.route !== 'signed') note = { key, kind: 'revoked', at: Date.now(), ...(res.ok && res.returned ? { n: res.returned } : {}) };
        // Taken back: what applies now is at the top, whatever part was in view. Refused: the reason stands at the button.
        if (refusal) this.renderResearchArchives();
        else this.showArchiveSignPage();
        void this.readResearchArchives();
    },
});
