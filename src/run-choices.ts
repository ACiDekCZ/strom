/**
 * The agent, model and thoroughness a run works with (spec 181): the research's offer
 * (`/status.work.choices`, feature `run.choose`), the default it runs with when nothing is
 * chosen, the choice for one run only (the parameters of the link `work`: all three, the default
 * too) and the default written from the app (`POST <token>/settings/agent`,
 * feature `settings.agent`).
 *
 * Data only: the Research for this tree frame, the dialog of a run's start and the device's sheet
 * build on it. Nothing here is kept in the browser: the choice for one run is forgotten once the
 * dialog closes (K2.2). Everything from the bridge is untrusted: checked and capped here, on the
 * shape of the readers' offer (read-choices.ts).
 */

import {
    agentId, effortId, modelId, sanitizeChoiceAgents,
    type ReadChoiceAgent,
} from './read-choices.js';

/** `/status.features`: the offer in `work.choices`, `agent=`/`model=`/`effort=` in the link `work`, the run's model and effort in `runs[]`. */
export const RUN_CHOOSE_FEATURE = 'run.choose';
/** `/status.features`: the default agent, model and effort written through the bridge (`POST <token>/settings/agent`). */
export const SETTINGS_AGENT_FEATURE = 'settings.agent';

/** What a run works with. `model` / `effort` `''`: as the agent itself is set. */
export interface RunChoice {
    agent: string;
    model: string;
    effort: string;
}

/** `/status.work.choices`, checked. */
export interface RunChoices {
    /** All agents the research knows, the default first; one that cannot run here `ready: false` with `why` (`missing`, `cli`, `auth`, `limit`, …). */
    agents: ReadChoiceAgent[];
    /** What a run works with when nothing is chosen (today's `strom run` in this tree). */
    default: RunChoice;
    /** Whether the tree has its own value ("Only for this tree") of the agent, the model, the effort. */
    own: { agent: boolean; model: boolean; effort: boolean };
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

/**
 * `work.choices`, or null (none, not valid, no agent). A default naming no agent of the offer
 * reads as the first agent with its own default (a research says the default first). Untrusted.
 */
export function sanitizeRunChoices(value: unknown): RunChoices | null {
    const r = asRecord(value);
    const agents = r ? sanitizeChoiceAgents(r.agents, true) : null;
    if (!r || !agents) return null;
    const d = asRecord(r.default);
    const named = d ? agents.find(a => a.id === agentId(d.agent)) : undefined;
    const agent = named ?? agents[0];
    const model = named ? modelId(d!.model) ?? agent.default.model : agent.default.model;
    const effort = named ? effortId(d!.effort) ?? agent.default.effort : agent.default.effort;
    const own = asRecord(r.own) ?? {};
    return {
        agents,
        default: { agent: agent.id, model, effort },
        own: { agent: own.agent === true, model: own.model === true, effort: own.effort === true },
    };
}

/** The offer of a research that takes a run's choice (`run.choose` and `work.choices`), else null (today's dialog and frame). */
export function runChoicesOf(state: { features?: readonly string[] | null; work?: { choices?: RunChoices } } | null | undefined): RunChoices | null {
    return state?.features?.includes(RUN_CHOOSE_FEATURE) && state.work?.choices ? state.work.choices : null;
}

/** The research writes the default from the app (`settings.agent`) and offers it (`work.choices`). */
export function agentSettingsOf(state: { features?: readonly string[] | null; work?: { choices?: RunChoices } } | null | undefined): RunChoices | null {
    return state?.features?.includes(SETTINGS_AGENT_FEATURE) && state.work?.choices ? state.work.choices : null;
}

const same = (a: RunChoice, b: RunChoice): boolean => a.agent === b.agent && a.model === b.model && a.effort === b.effort;

/** The agent of the offer by its id (undefined: not offered). */
export function runAgent(c: RunChoices, id: string): ReadChoiceAgent | undefined {
    return c.agents.find(a => a.id === id);
}

/** How many agents can run now. */
export function runReadyCount(c: RunChoices): number {
    return c.agents.filter(a => a.ready).length;
}

/**
 * The agent is a choice (a select): two or more agents that can run now or are the default (one
 * agent of use: the agent stays a text, only the model and the thoroughness are chosen).
 */
export function runAgentChoosable(c: RunChoices): boolean {
    return c.agents.filter(a => a.ready || a.id === c.default.agent).length >= 2;
}

/**
 * What a run's dialog opens with: the default, or (the default agent cannot run now, D3) the first agent
 * that can with its own default, and the default agent that cannot (`defaultDown`). No agent can run:
 * the default as it is, `defaultDown` too.
 */
export function runDefaultChoice(c: RunChoices): { choice: RunChoice; defaultDown?: ReadChoiceAgent } {
    const d = runAgent(c, c.default.agent);
    if (!d || d.ready) return { choice: { ...c.default } };
    const other = c.agents.find(a => a.ready);
    return other
        ? { choice: { agent: other.id, model: other.default.model, effort: other.default.effort }, defaultDown: d }
        : { choice: { ...c.default }, defaultDown: d };
}

/** A choice with an agent just chosen: that agent's model and effort (the default's own for the default agent; K1.3). */
export function runChoiceWithAgent(c: RunChoices, agent: string): RunChoice | null {
    if (agent === c.default.agent) return { ...c.default };
    const a = runAgent(c, agent);
    return a ? { agent: a.id, model: a.default.model, effort: a.default.effort } : null;
}

/** Whether a choice differs from the default (the dialog says "one-off" and offers the way back). */
export function runChoiceChanged(c: RunChoices, r: RunChoice): boolean {
    return !same(c.default, r);
}

/** Whether the research offers the choice now: its agent can run, its model and effort are the agent's. */
export function runChoiceOffered(c: RunChoices, r: RunChoice): boolean {
    const a = runAgent(c, r.agent);
    if (!a || !a.ready || !a.models.some(m => m.id === r.model)) return false;
    return a.efforts.length ? a.efforts.includes(r.effort) : r.effort === '';
}

/**
 * The link `work`'s parameters for a choice: always all three fields the dialog shows, the default too (1212). The
 * research checks them against its own default (`checkRunChoice`: the same is today's `strom run`): a default the app
 * knows that is older than the research's (changed in Settings, its status not read again yet) never turns the choice
 * on screen into the research's other default. A model or effort `''` is sent as it is ("as the agent itself is set").
 * No offer or no choice (an older research without `run.choose`): none, the link as before.
 */
export function runChoiceParams(c: RunChoices | null | undefined, r: RunChoice | null | undefined): { agent?: string; model?: string; effort?: string } {
    if (!c || !r) return {};
    return { agent: r.agent, model: r.model, effort: r.effort };
}

/** The body of `POST <token>/settings/agent`: the agent, the fields changed (absent: kept), and for which trees. */
export interface AgentDefaultChange {
    agent: string;
    model?: string;
    effort?: string;
    for: 'all' | 'tree';
}

/** The body as sent, checked (null: not one the research takes). */
export function agentDefaultBody(change: AgentDefaultChange): Record<string, string> | null {
    const agent = agentId(change.agent);
    if (!agent || (change.for !== 'all' && change.for !== 'tree')) return null;
    if (change.model !== undefined && modelId(change.model) === null) return null;
    if (change.effort !== undefined && effortId(change.effort) === null) return null;
    return {
        agent,
        ...(change.model !== undefined ? { model: change.model } : {}),
        ...(change.effort !== undefined ? { effort: change.effort } : {}),
        for: change.for,
    };
}
