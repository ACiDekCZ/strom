/**
 * "Who decides results of handed-over tasks" (spec 201 §2.11) in "Research at the tree": one choice for results from
 * one's own computer, one for those from another person. The person at once; the agent after a person agrees to what it
 * means — here with `decide.app` (K3.12), else in the research's terminal; until then the choice stays as the research
 * says it.
 */

import { announcedResearchScheme } from '../research-device.js';
import { DECIDE_APP_FEATURE, researchHandoverDecideUrl, researchUrlMark } from '../research-link.js';
import { handoverCan, type HandoverDecide, type HandoverRefused } from '../task-handover.js';
import { setHandoverDecide } from '../task-handover-bridge.js';
import { handoverRefusedText } from '../task-handover-view.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { inDeviceMode } from './device-mode-ui.js';
import { uiModule } from './module.js';
import { researchActionLabel } from './research-open-mark.js';
import { lastBridgeStatus } from './research-sync-ui.js';
import { dropPend, endPend, pendAttrs, pendStatusHtml, startPend } from './switch-pend.js';

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Source = 'own' | 'other';
const SOURCES: readonly Source[] = ['own', 'other'];
const HOST = '#research-tree-settings-modal #research-handover-decide-host';

interface Row {
    /** Being sent. */
    sending?: HandoverDecide;
    /** Taken by the research, its status does not say it yet. */
    want?: HandoverDecide;
    /** The answer under the choice: a sentence, with the link that confirms it or trying again. */
    note?: { text: string; link?: string; retry?: HandoverDecide; confirmed?: boolean; said?: boolean };
    /** Its question ("Let the AI decide…?") is open. */
    asking?: boolean;
}
let shown: { rid: string; rows: Record<Source, Row> } = { rid: '', rows: { own: {}, other: {} } };
const pendOf = (s: Source): string => `tree:handover-${s}`;

/** The link the research said, only when it is the one the app would build for this tree and source; built here when it said another. */
export function handoverDecideUrl(said: string | undefined, tree: string, source: Source, scheme?: string): string | null {
    const m = /^([a-z0-9-]+):\/\/handover\?([^#\s]*)$/.exec(said ?? '');
    const built = researchHandoverDecideUrl(tree, source, scheme);
    if (!m) return built;
    const q = new URLSearchParams(m[2]);
    const right = [...q.keys()].sort().join() === 'decide,source,tree' && q.get('tree') === tree && q.get('decide') === 'agent' && q.get('source') === source;
    return right ? researchHandoverDecideUrl(tree, source, m[1]) : built;
}

/** "The AI decides" is switched on here, after a question (K3.12): the research takes it and this is its computer. */
export function agentDecidesHere(features: readonly string[] | null | undefined): boolean {
    return !!features?.includes(DECIDE_APP_FEATURE) && !inDeviceMode();
}

export const handoverDecideMethods = uiModule({
    /** What "The AI decides" means, said before it is switched on here (K3.12); true: a person agreed. */
    confirmAgentDecides(what: 'own' | 'other' | 'hypotheses' | 'hypothesesTasks'): Promise<boolean> {
        const r = strings.research;
        const t = strings.live.handover;
        const [title, text] = what === 'own' ? [t.decideAskOwnTitle, t.decideAskOwn]
            : what === 'other' ? [t.decideAskOtherTitle, t.decideAskOther]
            : what === 'hypotheses' ? [r.hypoAskAgentTitle, r.hypoAskAgent]
            : [r.hypoAskAgentTasksTitle, `${r.hypoAskAgent} ${r.hypoAskAgentTasks}`];
        return this.showConfirm(text, title, { confirmLabel: strings.history.confirmSwitchOn });
    },

    /** The dialog opened for a research: nothing of the last one stays. */
    startHandoverDecideSetting(rid: string): void {
        shown = { rid, rows: { own: {}, other: {} } };
        this.renderHandoverDecideRow();
    },

    renderHandoverDecideRow(): void {
        const host = document.querySelector<HTMLElement>(HOST);
        if (!host) return;
        const { rid, rows } = shown;
        // Under an open question nothing is redrawn: the focus comes back to the choice it was asked from.
        if (host.firstElementChild && SOURCES.some(x => rows[x].asking)) return;
        const ctx = this.historyManageContext();
        const mine = ctx?.researchId === rid;
        const last = mine ? ctx.lastStatus : this.researchStatusOf(rid);
        const features = mine ? ctx.features : last?.features ?? [];
        const up = this.researchBridgeUp(rid);
        const decides = (last?.handover ?? (up ? undefined : lastBridgeStatus(rid)?.handover))?.decides;
        if (!handoverCan(features, inDeviceMode()).decide || !decides) {
            host.innerHTML = '';
            return;
        }
        const t = strings.live.handover;
        const r = strings.research;
        const focused = document.activeElement instanceof HTMLElement && host.contains(document.activeElement) ? document.activeElement.id : '';
        const group = (source: Source): string => {
            const row = rows[source];
            const said = decides[source];
            if (row.want === said) delete row.want;
            // Confirmed in the terminal meanwhile: the sentence asking for it goes.
            if (row.note?.link && said === 'agent') delete row.note;
            const value = row.sending ?? row.want ?? said;
            const option = (v: HandoverDecide): string => {
                const pend = row.sending === v;
                // The agent is confirmed at the computer: a device has no terminal to do it in.
                const off = !up || (v === 'agent' && value !== 'agent' && inDeviceMode()) ? ' disabled' : row.sending ? ' aria-disabled="true"' : '';
                return `
                <label class="settings-checkbox research-hypos-row"${pend ? pendAttrs(pendOf(source)).replace(' aria-disabled="true"', '') : ''}>
                    <input type="radio" name="research-handover-${source}" id="research-handover-${source}-${v}" value="${v}"${v === value ? ' checked' : ''}${off}>
                    <span class="settings-text"><span class="settings-name">${esc(v === 'agent' ? r.hypoDecideAgent : r.hypoDecidePerson)}${v === 'agent'
                        ? ` <span class="research-ai-badge" title="${esc(r.aiCostHint)}" aria-hidden="true">${esc(r.aiBadge)}</span>` : ''}</span>${pend ? pendStatusHtml(pendOf(source)) : ''}</span>
                </label>`;
            };
            const note = up ? row.note : undefined;
            const alert = !!note?.retry && !note.said;
            if (alert) note.said = true;
            return `
                <div class="handover-decide-group" role="radiogroup" aria-labelledby="research-handover-${source}-name">
                <p class="handover-decide-name" id="research-handover-${source}-name">${esc(source === 'own' ? t.decideOwn : t.decideOther)}</p>
                ${option('human')}${option('agent')}
                <p class="research-hypos-desc">${esc(source === 'own' ? t.decideOwnWhy : t.decideOtherWhy)}</p>
                ${note ? `<p class="research-stories-note research-hypos-note${note.retry ? ' is-err' : ''}" id="research-handover-${source}-note"${alert ? ' role="alert"' : ''}><span>${esc(note.text)}</span>${note.retry
                    ? ` <button type="button" class="link-button" id="research-handover-${source}-retry">${esc(strings.busy.retry)}</button>` : ''}${note.link
                    ? ` <button type="button" class="link-button" id="research-handover-${source}-link">${researchActionLabel(r.hypoDecideConfirmLink, researchUrlMark(note.link) ?? 'terminal', { size: 12 })}</button>` : ''}</p>` : ''}
                </div>`;
        };
        host.innerHTML = `
            <fieldset class="research-transcripts research-hypos" id="research-handover-decide">
                <legend>${esc(t.decideTitle)}</legend>
                ${SOURCES.map(group).join('')}
                <p class="research-hypos-desc">${esc(t.decideNote)}</p>${inDeviceMode() && SOURCES.some(x => decides[x] !== 'agent') ? `
                <p class="research-hypos-desc" id="research-handover-phone">${esc(t.decidePhone)}</p>` : ''}
                <p class="research-not-retroactive"><span class="research-not-retroactive-icon" aria-hidden="true">i</span><span>${esc(t.decideNotRetro)}</span></p>
            </fieldset>`;
        for (const source of SOURCES) {
            const row = rows[source];
            const now = row.sending ?? row.want ?? decides[source];
            host.querySelectorAll<HTMLInputElement>(`input[name="research-handover-${source}"]`).forEach(input => {
                input.addEventListener('change', () => { if (input.checked) void this.chooseHandoverDecide(source, input.value === 'agent' ? 'agent' : 'human'); });
                // The choice as it stands taken again (no change): the answer to the other one goes.
                input.addEventListener('click', () => {
                    if (input.value !== now || !row.note || row.sending) return;
                    delete row.note;
                    this.renderHandoverDecideRow();
                });
            });
            host.querySelector(`#research-handover-${source}-link`)?.addEventListener('click', () => { if (row.note?.link) this.launchResearchLink(row.note.link, 'terminal'); });
            host.querySelector(`#research-handover-${source}-retry`)?.addEventListener('click', () => { if (row.note?.retry) void this.setHandoverDecideSource(source, row.note.retry, row.note.confirmed); });
        }
        if (focused) host.querySelector<HTMLElement>(`#${focused}`)?.focus({ preventScroll: true });
    },

    /** A choice clicked: the agent, where it is switched on here, after its question; Cancel leaves it as it was. */
    async chooseHandoverDecide(source: Source, decide: HandoverDecide): Promise<void> {
        const at = shown;
        const row = at.rows[source];
        if (decide !== 'agent' || row.sending || !agentDecidesHere(this.historyManageContext()?.features)) {
            await this.setHandoverDecideSource(source, decide);
            return;
        }
        row.asking = true;
        let ok = false;
        try {
            ok = await this.confirmAgentDecides(source);
        } finally {
            delete row.asking;
        }
        if (at !== shown) return;
        if (ok) await this.setHandoverDecideSource(source, decide, true);
        else this.renderHandoverDecideRow();
    },

    /**
     * The choice as the research says it, until it says another. `confirmed`: a person agreed here; the agent
     * otherwise (or refused all the same) is confirmed in the research's terminal.
     */
    async setHandoverDecideSource(source: Source, decide: HandoverDecide, confirmed = false): Promise<void> {
        const at = shown;
        const row = at.rows[source];
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === at.rid ? ctx.base : null;
        if (!base || row.sending) { this.renderHandoverDecideRow(); return; }
        row.sending = decide;
        delete row.note;
        startPend(pendOf(source), { redraw: () => this.renderHandoverDecideRow() });
        this.renderHandoverDecideRow();
        const res = await setHandoverDecide(base, source, decide, confirmed);
        if (at !== shown) { dropPend(pendOf(source)); return; }
        await endPend(pendOf(source));
        delete row.sending;
        if (res.ok) row.want = res.value[source];
        else row.note = { ...this.handoverDecideNote(res.refused, at.rid, source, decide), ...(confirmed ? { confirmed } : {}) };
        this.renderHandoverDecideRow();
    },

    handoverDecideNote(refused: HandoverRefused, rid: string, source: Source, decide: HandoverDecide): NonNullable<Row['note']> {
        const link = refused.code === 'handover.decide-link' && decide === 'agent'
            ? handoverDecideUrl(refused.params.link, rid, source, announcedResearchScheme() ?? undefined) : null;
        return link ? { text: strings.research.hypoDecideConfirm, link } : { text: handoverRefusedText(refused, getCurrentLanguage()), retry: decide };
    },
});
