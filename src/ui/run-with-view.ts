/**
 * What a run works with, chosen for this run only (spec 181 §2, K2.1, K2.2, K1.3, K2.4): the block "Agent"
 * at the top of the dialog of a run's start (the whole queue, a direction's own run, chosen tasks) with the
 * research's offer (`work.choices`, `run.choose`). Collapsed: one line of what the run works with, "(default)"
 * or "one-off" with "Default", and "Change"; unfolded: the panel of the agent, the model and the thoroughness
 * (the readers' `.read-refine`). Pure: the dialog (queue-work-dialog.ts) draws and wires it; nothing of it is
 * kept (the dialog always opens with the default).
 */

import { strings } from '../strings.js';
import { CODEX_UPDATE, choiceLabel, choiceModelOf, choiceModelText, choiceThoroughText, choiceWhyText } from '../choice-text.js';
import {
    runAgent, runAgentChoosable, runChoiceChanged, runChoiceWithAgent, runDefaultChoice, runReadyCount,
    type RunChoice, type RunChoices,
} from '../run-choices.js';

export interface RunWithOption {
    value: string;
    text: string;
    /** An agent that cannot run now (the one chosen stays selectable, to show it). */
    disabled: boolean;
}

export interface RunWithView {
    /** The choice on screen. */
    chosen: RunChoice;
    /** "Claude Code · Opus (now Opus 5.5) · standard". */
    summary: string;
    /** The default as it stands (the summary's "(default)"). */
    isDefault: boolean;
    /** The choice differs from the default: "one-off" with its title. */
    changed: boolean;
    /** The default's own line, for the tag's title ("Started differently from the default (…)"). */
    defaultSummary: string;
    /** "Default" offered (changed, and the default agent can run now). */
    reset: boolean;
    /** The sentence under the line ('' none): the default cannot run (D3) or the agent chosen stopped. */
    held: string;
    /** The start is held until another agent is chosen (the agent chosen cannot run now). */
    blocks: boolean;
    /** No agent can run now: the footer says so, the start is held. */
    noAgent: boolean;
    /** The agent is a select (two or more agents of use); else the panel has only the model and the thoroughness. */
    agentSelect: boolean;
    agents: RunWithOption[];
    models: RunWithOption[];
    /** null: the agent has no thoroughness (the panel says so in its place). */
    efforts: RunWithOption[] | null;
    /** Codex older than its catalog and a model it may not know: the readers' note (it can still start). */
    unsure: boolean;
}

/** What the dialog opens with: the default, or (it cannot run now, D3) the first agent that can, with its default. */
export function runWithStart(c: RunChoices): RunChoice {
    return runDefaultChoice(c).choice;
}

/** A choice after `field` took `value`: a new agent brings its own model and thoroughness (K1.3). */
export function runWithAfter(c: RunChoices, chosen: RunChoice, field: 'agent' | 'model' | 'effort', value: string): RunChoice {
    if (field === 'agent') return runChoiceWithAgent(c, value) ?? chosen;
    return { ...chosen, [field]: value };
}

/** The block's state for the offer `c` and the choice on screen. */
export function runWithView(c: RunChoices, chosen: RunChoice): RunWithView {
    const L = strings.live;
    const dflt = L.lineRunAgentDefault;
    const agent = runAgent(c, chosen.agent);
    const defaultAgent = runAgent(c, c.default.agent);
    const noAgent = runReadyCount(c) === 0;
    const changed = runChoiceChanged(c, chosen);
    const defaultDown = !!defaultAgent && !defaultAgent.ready;
    let held = '';
    let blocks = false;
    if (!noAgent && (!agent || !agent.ready)) {
        // The agent chosen cannot run (any more): said, and the start waits for another choice.
        held = L.runAgentDown(agent?.name ?? chosen.agent, agent ? choiceWhyText(agent.why, agent.resets) : strings.research.agentWhyOther);
        blocks = true;
    } else if (!noAgent && defaultDown && agent && chosen.agent !== c.default.agent) {
        held = L.runDefaultDown(defaultAgent!.name, choiceWhyText(defaultAgent!.why, defaultAgent!.resets), agent.name);
    }
    // The agent's own default (the research's default for the default agent) said in its options.
    const own = runChoiceWithAgent(c, chosen.agent) ?? chosen;
    const mark = (text: string, isDefault: boolean): string => isDefault ? `${text} (${dflt})` : text;
    const agents = c.agents.map(a => ({
        value: a.id,
        text: `${mark(a.name, a.id === c.default.agent)}${a.ready ? '' : ` – ${choiceWhyText(a.why, a.resets)}`}`,
        disabled: !a.ready && a.id !== chosen.agent,
    }));
    const models = (agent?.models ?? []).map(m => ({ value: m.id, text: mark(choiceModelText(m), m.id === own.model), disabled: false }));
    if (!models.some(m => m.value === chosen.model)) models.unshift({ value: chosen.model, text: choiceModelOf(agent, chosen.model), disabled: false });
    let efforts: RunWithOption[] | null = null;
    if (agent ? agent.efforts.length > 0 : !!chosen.effort) {
        efforts = (agent?.efforts ?? []).map(e => ({ value: e, text: mark(choiceThoroughText(e), e === own.effort), disabled: false }));
        if (!efforts.some(e => e.value === chosen.effort)) efforts.unshift({ value: chosen.effort, text: choiceThoroughText(chosen.effort), disabled: false });
    }
    return {
        chosen: { ...chosen },
        summary: choiceLabel(agent, chosen),
        isDefault: !changed,
        changed,
        defaultSummary: choiceLabel(defaultAgent, c.default),
        reset: changed && !defaultDown,
        held, blocks, noAgent,
        // Also the agent chosen that cannot run (another is to be picked) and, with none of use, all of them disabled with why.
        agentSelect: noAgent || runAgentChoosable(c) || c.agents.filter(a => a.ready || a.id === c.default.agent || a.id === chosen.agent).length >= 2,
        agents, models, efforts,
        unsure: !!agent?.ready && !!agent.catalogNewer && !!agent.models.find(m => m.id === chosen.model)?.unsure,
    };
}

/** HTML-escape text for innerHTML (text and attribute values). */
function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The block as HTML: `open` the panel unfolded, `how` the update's steps unfolded (Codex older than its
 * catalog). Its controls carry `data-act` (`with-open`, `with-reset`, `with-how`) and the selects `data-field`.
 */
export function runWithHtml(v: RunWithView, opts: { open: boolean; how?: boolean }): string {
    const L = strings.live;
    const t = strings.read;
    const select = (field: 'agent' | 'model' | 'effort', col: string, options: RunWithOption[], value: string): string => {
        const current = options.find(o => o.value === value)?.text ?? '';
        return `<select class="read-refine-select" data-field="${field}" aria-label="${esc(col)}" title="${esc(current)}">${
            options.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}${o.disabled && o.value !== value ? ' disabled' : ''}>${esc(o.text)}</option>`).join('')}</select>`;
    };
    // Each choice is a full-width field with its name inside, on the left, at every width (the value chosen whole; N3 of 11 Dec).
    const field = (key: string, inner: string, none = false): string =>
        `<span class="read-refine-field${none ? ' read-refine-field--none' : ''}"><span class="read-refine-field-key" aria-hidden="true">${esc(key)}</span>${inner}</span>`;
    const toggle = `<button type="button" class="research-sync-link queue-work__with-toggle" data-act="with-open" aria-expanded="${opts.open}" aria-controls="queue-work-refine">${esc(L.runChange)} <span aria-hidden="true">${opts.open ? '▴' : '▾'}</span></button>`;
    const tag = v.changed ? ` <span class="read-who-tag" title="${esc(L.runOnceTitle(v.defaultSummary))}">${esc(L.runOnceTag)}</span>` : '';
    const reset = v.reset ? ` <button type="button" class="research-sync-link read-reset" data-act="with-reset">${esc(L.runReset)}</button>` : '';
    const val = `<span class="queue-work__with-val">${esc(v.summary)}${v.isDefault ? ` <small>(${esc(L.lineRunAgentDefault)})</small>` : ''}</span>`;
    const held = v.held ? `<p class="queue-work__with-held" role="status">${esc(v.held)}</p>` : '';
    let panel = '';
    if (opts.open) {
        const cols = [...(v.agentSelect ? [L.lineRunAgent] : []), t.colModel, t.colThorough];
        const effort = v.efforts
            ? field(t.colThoroughShort, select('effort', t.colThorough, v.efforts, v.chosen.effort))
            : field(t.colThoroughShort, `<span class="read-refine-noeffort">${esc(t.noThorough)}</span>`, true);
        const how = !!opts.how;
        const note = v.unsure
            ? `<div class="read-refine-note is-unsure" data-note="catalog-newer">${esc(t.oldCodex)} `
                + `<button type="button" class="research-sync-link read-how-toggle" data-act="with-how" aria-expanded="${how}" aria-controls="queue-work-how">${esc(t.howUpdate)} <span aria-hidden="true">${how ? '▴' : '▾'}</span></button>`
                + `<span class="read-how" id="queue-work-how"${how ? '' : ' hidden'}><span>${esc(t.howUpdateText)}</span> <code class="read-how-cmd">${esc(CODEX_UPDATE)}</code></span></div>`
            : '';
        panel = `
                    <div class="read-refine read-refine--run${v.agentSelect ? '' : ' is-two'}" id="queue-work-refine">
                        <div class="read-refine-cols" aria-hidden="true">${cols.map(c => `<span>${esc(c)}</span>`).join('')}</div>
                        <div class="read-refine-row">
                            ${v.agentSelect ? field(L.lineRunAgent, select('agent', L.lineRunAgent, v.agents, v.chosen.agent)) : ''}
                            ${field(t.colModel, select('model', t.colModel, v.models, v.chosen.model))}
                            ${effort}
                            ${note}
                        </div>
                        <div class="read-refine-foot"><p class="read-refine-foot-line">${esc(L.runOnce)}</p></div>
                    </div>`;
    }
    const once = !opts.open && v.changed ? `<p class="queue-work__with-once">${esc(L.runOnce)}</p>` : '';
    return `
                <div class="queue-work__with" id="queue-work-with" role="group" aria-labelledby="queue-work-with-h">
                    <div class="queue-work__agent-label" id="queue-work-with-h">${esc(L.lineRunAgent)}</div>
                    <div class="queue-work__with-line">${val}${tag}${reset} ${toggle}</div>
                    ${held}${panel}${once}
                </div>`;
}

