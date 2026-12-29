/**
 * The default agent, model and thoroughness in Research for this tree (spec 181 §1, K1.1–K1.4): what the
 * agent's box draws from the research's offer (`work.choices` with `settings.agent`), the body of each write
 * (`POST <token>/settings/agent`), its sentence once saved and the sentence of a refusal. Pure: the dialog
 * (research-tree-settings-ui.ts) draws and writes with it.
 */

import { strings } from '../strings.js';
import { choiceModelOf, choiceModelText, choiceThoroughText, choiceWhyText } from '../choice-text.js';
import { runAgent, runAgentChoosable, runChoiceWithAgent, type AgentDefaultChange, type RunChoice, type RunChoices } from '../run-choices.js';
import type { DirectionWriteRefused } from '../research-directions-write.js';
import { houseDiskFullText, houseRefusalReason } from './house-write-said.js';

/** The rows of the box that write: the three choices and "Only for this tree". */
export type AgentDefaultRow = 'agent' | 'model' | 'effort' | 'scope';

export interface AgentDefaultOption {
    value: string;
    text: string;
    /** Not offered now (an agent that cannot run here); the one chosen stays selectable to show it. */
    disabled: boolean;
}

export interface AgentDefaultView {
    /** The agent is a select (two or more agents of use); else its row stays today's text. */
    agentSelect: boolean;
    agents: AgentDefaultOption[];
    models: AgentDefaultOption[];
    /** null: the agent has no thoroughness (no row). */
    efforts: AgentDefaultOption[] | null;
    /** What the rows show. */
    shown: RunChoice;
    /** "Only for this tree" on. */
    forTree: boolean;
    /** The default agent cannot run now (it stays chosen): its sentence under the select; '' none. */
    defaultDown: string;
    /** The rows as text (a device, D4): the agent, the model, the thoroughness ('' none). */
    text: { agent: string; model: string; effort: string };
}

/** Whether the tree has its own value (the switch is on before anything is written). */
export function agentDefaultForTree(c: RunChoices): boolean {
    return c.own.agent || c.own.model || c.own.effort;
}

/**
 * What the box draws: `shown` the values on screen (a write on its way shows its new value at once; else the
 * research's default), `forTree` the switch (absent: as the research says the tree's own value).
 */
export function agentDefaultView(c: RunChoices, shown: RunChoice = c.default, forTree: boolean = agentDefaultForTree(c)): AgentDefaultView {
    const agent = runAgent(c, shown.agent);
    const agents = c.agents.map(a => ({
        value: a.id,
        text: a.ready ? a.name : `${a.name} – ${choiceWhyText(a.why, a.resets)}`,
        disabled: !a.ready && a.id !== shown.agent,
    }));
    const models = (agent?.models ?? []).map(m => ({ value: m.id, text: choiceModelText(m), disabled: false }));
    if (!models.some(m => m.value === shown.model)) models.unshift({ value: shown.model, text: choiceModelOf(agent, shown.model), disabled: false });
    let efforts: AgentDefaultOption[] | null = null;
    if (agent?.efforts.length) {
        efforts = agent.efforts.map(e => ({ value: e, text: choiceThoroughText(e), disabled: false }));
        if (!efforts.some(e => e.value === shown.effort)) efforts.unshift({ value: shown.effort, text: choiceThoroughText(shown.effort), disabled: false });
    }
    const down = agent && !agent.ready && agent.id === c.default.agent ? agent : undefined;
    return {
        agentSelect: runAgentChoosable(c),
        agents, models, efforts, shown: { ...shown }, forTree,
        defaultDown: down ? strings.research.agentDefaultDown(down.name, choiceWhyText(down.why, down.resets)) : '',
        text: {
            agent: agent?.name ?? shown.agent,
            model: choiceModelOf(agent, shown.model),
            effort: efforts ? choiceThoroughText(shown.effort) : '',
        },
    };
}

/** The values shown once `row` took `value`: a new agent brings its own model and thoroughness (K1.3). */
export function agentDefaultAfter(c: RunChoices, shown: RunChoice, row: Exclude<AgentDefaultRow, 'scope'>, value: string): RunChoice {
    if (row === 'agent') return runChoiceWithAgent(c, value) ?? shown;
    return { ...shown, [row]: value };
}

/**
 * The body of the write of `row`: the agent alone (the research keeps the model and thoroughness it has for
 * it), the agent with the model or with the thoroughness, or (the switch) all three; `for` by the switch.
 */
export function agentDefaultChange(row: AgentDefaultRow, shown: RunChoice, forTree: boolean): AgentDefaultChange {
    const scope = forTree ? 'tree' : 'all';
    if (row === 'agent') return { agent: shown.agent, for: scope };
    if (row === 'model') return { agent: shown.agent, model: shown.model, for: scope };
    if (row === 'effort') return { agent: shown.agent, effort: shown.effort, for: scope };
    return { agent: shown.agent, model: shown.model, effort: shown.effort, for: scope };
}

/** The label of a row (the select's and the sentence once saved). */
export function agentDefaultLabel(row: AgentDefaultRow): string {
    return row === 'agent' ? strings.install.agentRowLabel : row === 'model' ? strings.read.colModel
        : row === 'effort' ? strings.read.colThorough : strings.research.agentForTree;
}

/** What a reader hears once the research saved `row` ("Saved: Model Sonnet"; the switch: its sentence). */
export function agentDefaultSaved(c: RunChoices, row: AgentDefaultRow, shown: RunChoice, forTree: boolean): string {
    const r = strings.research;
    if (row === 'scope') return forTree ? r.agentScopeTree : r.agentScopeAll;
    const v = agentDefaultView(c, shown, forTree);
    return r.agentSaved(agentDefaultLabel(row), row === 'agent' ? v.text.agent : row === 'model' ? v.text.model : choiceThoroughText(shown.effort));
}

/**
 * A refused write: `away` the research said the tree is an archive (the box becomes today's text), else the
 * sentence under the row (`retry`: with Try again, a busy research). `agentName`: the agent asked for;
 * `pc`: the computer's name (a device refused).
 */
export function agentDefaultRefusal(r: DirectionWriteRefused, agentName: string, pc: string): { away: true } | { away: false; text: string; retry: boolean } {
    const h = strings.history;
    if (r.code === 'archive') return { away: true };
    if (r.code === 'busy') return { away: false, text: h.errBusy, retry: true };
    if (r.code === 'network') return { away: false, text: h.storiesBridgeDown, retry: false };
    const said = houseDiskFullText(r) ?? houseRefusalReason(r);
    if (said) return { away: false, text: said, retry: false };
    if (r.agentWhy) return { away: false, text: strings.research.agentCannotPick(agentName, choiceWhyText(r.agentWhy.why, r.agentWhy.resets)), retry: false };
    if (r.errorCode === 'settings.agent.device') return { away: false, text: strings.research.agentOnPc(pc), retry: false };
    return { away: false, text: strings.live.waitingWrite.writeFailed, retry: false };
}
