/**
 * "Second reader of images" in Research for this tree (spec 193 §1–§3, §6): what the group draws from the
 * research's setting (`work.secondReader`) and the readers' offer. Plain data in, HTML out, and the sentences
 * once saved or refused; the dialog (research-tree-settings-ui.ts) binds it and writes through the bridge.
 */

import { strings } from '../strings.js';
import { choiceModelOf, choiceModelText, choiceThoroughText, choiceWhyText } from '../choice-text.js';
import { sortEfforts, type ReadChoiceAgent, type ReadChoices } from '../read-choices.js';
import { SECOND_MODES, secondReaderSame, type SecondMode, type SecondReader } from '../second-reader.js';
import type { DirectionWriteRefused } from '../research-directions-write.js';
import type { AgentDefaultOption } from './agent-default-view.js';
import { researchLinkMark } from '../research-link.js';
import { researchActionLabel } from './research-open-mark.js';
import { pendAttrs, pendRefusalHtml, pendStatusHtml } from './switch-pend.js';

/** What of the group writes. */
export type SecondRow = 'mode' | 'verify' | 'agent' | 'model' | 'effort' | 'scope';

/** The write state of each row (switch-pend), `tree:second:<row>`. */
export const SECOND_PEND = 'tree:second:';

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface SecondReaderInput {
    /** The values shown (a write on its way: its new ones). */
    sr: SecondReader;
    choices: ReadChoices | null;
    /** A mode picked before any reader is chosen: shown, not written. */
    want?: SecondMode;
    /** The research's bridge answers (else the group rests with its last values). */
    up: boolean;
    /** A paired phone: it only turns the reader off; `pc` the computer's name. */
    device?: boolean;
    pc?: string;
    /** The row whose write is on its way. */
    sending?: SecondRow;
    /** The row lit once saved. */
    changed?: SecondRow;
    /** The research can be opened from here (its terminal). */
    canOpen?: boolean;
}

/** The rows of the reader: the same shape for the selects and for the text of a phone. */
export interface SecondReaderView {
    /** Two or more agents, or none chosen of them yet: a select; else the agent is text. */
    agentSelect: boolean;
    agents: AgentDefaultOption[];
    models: AgentDefaultOption[];
    /** null: the agent has no thoroughness (no row). */
    efforts: AgentDefaultOption[] | null;
    /** The chosen agent, '' none yet. */
    agent: string;
    text: { agent: string; model: string; effort: string };
    /** The quiet sentence under the agent; '' none. `signIn`: signing in is possible in the research. */
    note: string;
    signIn: boolean;
}

const agentText = (a: ReadChoiceAgent): string => (a.ready ? a.name : `${a.name} – ${choiceWhyText(a.why, a.resets)}`);

/** What the rows draw: the offer without the agents that are not here, the chosen one always in it. */
export function secondReaderView(choices: ReadChoices | null, sr: SecondReader): SecondReaderView {
    const t = strings.treeSettings;
    const reader = sr.reader;
    const offered = choices?.agents ?? [];
    const agent = offered.find(a => a.id === reader?.agent);
    const agents: AgentDefaultOption[] = offered.map(a => ({ value: a.id, text: agentText(a), disabled: !a.ready && a.id !== reader?.agent }));
    const why = sr.held?.why ?? (agent && !agent.ready ? agent.why : '');
    if (reader && !agent) agents.unshift({ value: reader.agent, text: why ? `${reader.agent} – ${choiceWhyText(why, sr.held?.resets ?? '')}` : reader.agent, disabled: false });
    // The setting says it cannot read, its offer not yet: the option says it too.
    const own = agents.find(a => a.value === reader?.agent);
    if (own && agent?.ready && why) own.text = `${agent.name} – ${choiceWhyText(why, sr.held?.resets ?? '')}`;
    const name = agent?.name ?? reader?.agent ?? '';
    let models: AgentDefaultOption[] = [];
    let efforts: AgentDefaultOption[] | null = null;
    if (reader) {
        models = (agent?.models ?? []).map(m => ({ value: m.id, text: choiceModelText(m), disabled: false }));
        if (!models.some(m => m.value === reader.model)) models.unshift({ value: reader.model, text: choiceModelOf(agent, reader.model), disabled: false });
        if (agent?.efforts.length) {
            efforts = sortEfforts([...agent.efforts]).map(e => ({ value: e, text: choiceThoroughText(e), disabled: false }));
            if (!efforts.some(e => e.value === reader.effort)) efforts.unshift({ value: reader.effort, text: choiceThoroughText(reader.effort), disabled: false });
        }
    }
    const single = !!reader && agents.length === 1;
    const note = !reader ? ''
        : why === 'missing' ? t.secondMissing(name)
            : why ? t.secondHeld(name, choiceWhyText(why, sr.held?.resets || agent?.resets || ''))
                : single && agent ? t.secondOnly(name)
                    : secondReaderSame(sr) ? t.secondSame : '';
    return {
        agentSelect: !single,
        agents, models, efforts, agent: reader?.agent ?? '',
        text: {
            agent: own?.text ?? '',
            model: reader ? choiceModelOf(agent, reader.model) : '',
            effort: reader && efforts ? choiceThoroughText(reader.effort) : '',
        },
        note, signIn: why === 'auth',
    };
}

export function secondModeLabel(mode: SecondMode): string {
    const t = strings.treeSettings;
    return mode === 'always' ? t.secondAlways : mode === 'smart' ? t.secondSmart : t.secondOff;
}

/** The rows under the choices: Agent, Model, Thoroughness, "Only for this tree"; '' none. */
export function secondReaderRowsHtml(o: SecondReaderInput): string {
    const t = strings.treeSettings;
    const r = strings.read;
    const mode = o.want ?? o.sr.mode;
    const picking = o.want !== undefined;
    // Turned off for this tree alone: only the switch that gives it back to the computer.
    const readerShown = mode !== 'off' && (picking || !!o.sr.reader || !o.device);
    const scopeShown = !o.device && !picking && (o.sr.from === 'tree' || (mode !== 'off' && !!o.sr.reader));
    if (!readerShown && !scopeShown) return '';
    const v = secondReaderView(o.choices, o.sr);
    const rows: string[] = [];
    const select = (name: 'agent' | 'model' | 'effort', options: AgentDefaultOption[], value: string, first = ''): string => {
        const key = `${SECOND_PEND}${name}`;
        const mine = o.sending === name;
        const off = !o.up ? ' disabled' : mine ? pendAttrs(key) : o.sending ? ' aria-disabled="true"' : '';
        const title = first || (options.find(x => x.value === value)?.text ?? '');
        return `<select class="read-refine-select research-tree-choice__select" id="research-second-${name}" data-field="${name}" title="${esc(title)}"${off}>${
            first ? `<option value="" disabled selected>${esc(first)}</option>` : ''}${
            options.map(x => `<option value="${esc(x.value)}"${!first && x.value === value ? ' selected' : ''}${x.disabled ? ' disabled' : ''}>${esc(x.text)}</option>`).join('')
        }</select>${mine ? pendStatusHtml(key) : ''}${pendRefusalHtml(key)}`;
    };
    const row = (name: 'agent' | 'model' | 'effort', label: string, body: { html: string } | { text: string; note?: string }): void => {
        if ('html' in body) {
            rows.push(`<dt class="research-tree-choice-label" data-row="${name}"><label for="research-second-${name}">${esc(label)}</label></dt>
                <dd class="research-tree-choice${o.changed === name ? ' is-changed' : ''}" data-row="${name}">${body.html}</dd>`);
        } else rows.push(`<dt data-row="${name}">${esc(label)}</dt><dd data-row="${name}">${esc(body.text)}${body.note ?? ''}</dd>`);
    };
    if (readerShown) {
        const open = v.signIn && o.canOpen && !o.device
            ? ` <button type="button" class="link-button research-second__open" id="research-second-open">${researchActionLabel(strings.sync.openResearch, researchLinkMark('open'), { size: 12 })}</button>` : '';
        const note = v.note
            ? `<p class="research-tree-choice__note is-quiet">${esc(v.note)}${v.signIn ? ` ${esc(t.secondSignIn)}${open}` : ''}</p>` : '';
        if (o.device || !v.agentSelect) row('agent', strings.install.agentRowLabel, { text: v.text.agent, note });
        else row('agent', strings.install.agentRowLabel, { html: select('agent', v.agents, v.agent, v.agent ? '' : t.secondPick) + note });
        if (v.agent && !picking) {
            row('model', r.colModel, o.device ? { text: v.text.model } : { html: select('model', v.models, o.sr.reader!.model) });
            if (v.efforts) row('effort', r.colThorough, o.device ? { text: v.text.effort } : { html: select('effort', v.efforts, o.sr.reader!.effort) });
        }
    }
    if (scopeShown) {
        const key = `${SECOND_PEND}scope`;
        const mine = o.sending === 'scope';
        const tree = o.sr.from === 'tree';
        rows.push(`<dd class="research-tree-scope" data-row="scope">
            <label class="settings-checkbox research-tree-scope__switch"${mine ? pendAttrs(key).replace(' aria-disabled="true"', '') : ''}>
                <input type="checkbox" role="switch" id="research-second-scope"${tree ? ' checked' : ''}${!o.up ? ' disabled' : o.sending ? ' aria-disabled="true"' : ''}>
                <span class="settings-text"><span class="settings-name">${esc(strings.research.agentForTree)}</span><span class="settings-desc">${
                    esc(tree ? t.secondScopeTree : t.secondScopeAll)}</span>${mine ? pendStatusHtml(key) : ''}</span>
            </label>${pendRefusalHtml(key)}</dd>`);
    }
    return `<dl class="research-tree-agent research-second__reader">${rows.join('')}</dl>`;
}

/** The whole group. */
export function secondReaderSettingHtml(o: SecondReaderInput): string {
    const t = strings.treeSettings;
    const mode = o.want ?? o.sr.mode;
    const desc: Record<SecondMode, string> = { off: t.secondOffDesc, smart: t.secondSmartDesc, always: t.secondAlwaysDesc };
    const modeKey = `${SECOND_PEND}mode`;
    const option = (v: SecondMode): string => {
        const mine = o.sending === 'mode' && v === mode;
        const off = !o.up || (o.device && v !== 'off') ? ' disabled' : o.sending ? ' aria-disabled="true"' : '';
        return `
            <label class="sel-opt research-second__opt" data-sel-form="row"${mine ? pendAttrs(modeKey).replace(' aria-disabled="true"', '') : ''}>
                <input type="radio" class="research-second__radio" id="research-second-mode-${v}" name="research-second-mode" value="${v}"${v === mode ? ' checked' : ''}${off}>
                <span class="settings-text"><span class="settings-name">${esc(secondModeLabel(v))}${v === 'off'
                    ? ` <span class="research-transcripts-default">${esc(t.default)}</span>` : ''}</span><span class="settings-desc">${esc(desc[v])}</span>${mine ? pendStatusHtml(modeKey) : ''}</span>
            </label>`;
    };
    const verifyKey = `${SECOND_PEND}verify`;
    const verifyMine = o.sending === 'verify';
    const verify = mode === 'smart' && o.want === undefined && o.sr.reader && o.sr.verify ? `
        <label class="settings-checkbox research-second__verify"${verifyMine ? pendAttrs(verifyKey).replace(' aria-disabled="true"', '') : ''}>
            <input type="checkbox" role="switch" id="research-second-verify"${o.sr.verify === 'always' ? ' checked' : ''}${!o.up || o.device ? ' disabled' : o.sending ? ' aria-disabled="true"' : ''}>
            <span class="settings-text"><span class="settings-name">${esc(t.secondVerify)}</span><span class="settings-desc">${esc(t.secondVerifyDesc)}</span>${verifyMine ? pendStatusHtml(verifyKey) : ''}</span>
        </label>${pendRefusalHtml(verifyKey)}` : '';
    const pc = o.pc ?? '';
    return `
        <fieldset class="research-transcripts research-second${o.up ? '' : ' is-down'}" id="research-second">
            <legend>${esc(t.secondGroup)}</legend>
            <p class="research-second__desc">${esc(t.secondDesc)}</p>
            ${o.device ? `<p class="research-second__device">${esc(mode === 'off' ? t.secondDeviceOff(pc) : t.secondDeviceOn(pc))}</p>` : ''}
            <div class="research-second__opts">${SECOND_MODES.map(option).join('')}</div>
            ${pendRefusalHtml(modeKey)}
            ${o.want !== undefined ? `<p class="research-second__wait" role="status">${esc(t.secondWait)}</p>` : ''}
            ${verify}
            ${secondReaderRowsHtml(o)}
        </fieldset>`;
}

/** What a reader hears once the research saved `row`. */
export function secondReaderSaved(row: SecondRow, sr: SecondReader, choices: ReadChoices | null): string {
    const t = strings.treeSettings;
    const said = strings.research.agentSaved;
    if (row === 'scope') return sr.from === 'tree' ? t.secondScopeTree : t.secondScopeAll;
    if (row === 'mode') return said(t.secondGroup, secondModeLabel(sr.mode));
    if (row === 'verify') return said(t.secondVerify, sr.verify === 'always' ? '' : t.secondOff).trim();
    const v = secondReaderView(choices, sr);
    return row === 'agent' ? said(strings.install.agentRowLabel, choices?.agents.find(a => a.id === sr.reader?.agent)?.name ?? v.text.agent)
        : row === 'model' ? said(strings.read.colModel, v.text.model) : said(strings.read.colThorough, v.text.effort);
}

/** A refused write in words; `retry`: a busy research, asked again with Try again. */
export function secondReaderRefusal(r: DirectionWriteRefused, agentName: string, pc: string): { text: string; retry: boolean } {
    const h = strings.history;
    const t = strings.treeSettings;
    if (r.code === 'busy') return { text: h.errBusy, retry: true };
    if (r.code === 'network') return { text: h.storiesBridgeDown, retry: false };
    if (r.errorCode === 'settings.second.raise') return { text: pc ? t.secondRaise(pc) : t.secondRaiseHere, retry: false };
    if (r.agentWhy) return { text: strings.research.agentCannotPick(agentName, choiceWhyText(r.agentWhy.why, r.agentWhy.resets)), retry: false };
    if (r.reason) return { text: r.reason, retry: false };
    return { text: strings.live.waitingWrite.writeFailed, retry: false };
}
