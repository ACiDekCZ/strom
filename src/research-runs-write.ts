/**
 * The runs of the directions written through the research's bridge (spec 126 U10): stop one run
 * (`POST <token>/runs/stop {run}`, with `run.stop` in `features`) and the most runs at once
 * (`POST <token>/settings/runs {max}`, with `run.limit`). No terminal and no new agent: neither carries
 * a mark (`RESEARCH_BRIDGE_MARKS`). Answers come typed as the directions' writes do (researchBridgeWrite).
 */

import { LiveRunLimits, LiveRunWire, researchRunRef, sanitizeRunLimits, sanitizeRuns } from './research-link.js';
import { BridgeWriteResult, bridgeWriteNotSent, researchBridgeWrite } from './research-directions-write.js';
import { sanitizeSecondReader, secondReaderBody, type SecondReader, type SecondReaderChange } from './second-reader.js';
import { agentDefaultBody, sanitizeRunChoices, type AgentDefaultChange, type RunChoices } from './run-choices.js';

/** The fewest and the most "most runs at once" the app writes (the research's `cap` may lower the most). */
export const RUN_LIMIT_MIN = 1;
export const RUN_LIMIT_MAX = 99;

/**
 * Stop one run: it finishes the task it works on and takes no next one (its terminal window closes by
 * itself). `run`: the run as the research answers it (state `finishing`; null: not said or not valid).
 * 404 `runs.unknown` (code `none`): the run is gone.
 */
export function postRunStop(base: string, runId: string): Promise<BridgeWriteResult<{ run: LiveRunWire | null }>> {
    const run = researchRunRef(runId);
    if (!run || run !== runId) return Promise.resolve(bridgeWriteNotSent());
    return researchBridgeWrite(base, 'POST', 'runs/stop', { run }, r => ({ run: sanitizeRuns([r.run])?.[0] ?? null }));
}

/**
 * End one run at once (`run.finish`, spec 157 K3.3): the agent writes what it found for the task and the run ends;
 * a download under way finishes only its image; the task stays queued. Asked once, it stays so after a plain stop.
 */
export function postRunFinish(base: string, runId: string): Promise<BridgeWriteResult<{ run: LiveRunWire | null }>> {
    const run = researchRunRef(runId);
    if (!run || run !== runId) return Promise.resolve(bridgeWriteNotSent());
    return researchBridgeWrite(base, 'POST', 'runs/stop', { run, finish: true }, r => ({ run: sanitizeRuns([r.run])?.[0] ?? null }));
}

/**
 * Write the most runs at once (`run.parallel`, a whole number 1–99; the research takes 1 to its `cap`).
 * The app may only lower it: the research answers its new `limits` (null: not said or not valid), and
 * lowering it below the runs working stops none of them. Raising it is the person's in the terminal
 * (each run spends the agent's subscription): 403 `runs.raise` with the command (runLimitRaise). Out of
 * the research's range: 400 `runs.max` (code `bad-body`).
 */
export function postRunLimit(base: string, max: number): Promise<BridgeWriteResult<{ limits: LiveRunLimits | null }>> {
    if (!Number.isInteger(max) || max < RUN_LIMIT_MIN || max > RUN_LIMIT_MAX) return Promise.resolve(bridgeWriteNotSent());
    return researchBridgeWrite(base, 'POST', 'settings/runs', { max }, r => ({ limits: sanitizeRunLimits(r.limits) }));
}

/** A refused raise of the most runs at once: the terminal command that raises it (null: not said), else null (another answer). */
export function runLimitRaise(r: BridgeWriteResult<object>): { command: string | null } | null {
    return !r.ok && r.errorCode === 'runs.raise' ? { command: r.command ?? null } : null;
}

/**
 * Write the default agent, model and effort (`settings.agent`, spec 181): for all trees on this computer (`all`)
 * or only this tree (`tree`); a model or effort left out stays as the agent has it (K1.3). The research answers
 * its new offer (`work.choices`; null: not said or not valid). Refused: 409 `settings.agent.ready` (the agent cannot
 * be chosen now, `why`), 409 `settings.agent.archive`, 403 `settings.agent.device`, 503 `research.busy`.
 */
export function postAgentDefault(base: string, change: AgentDefaultChange): Promise<BridgeWriteResult<{ choices: RunChoices | null }>> {
    const body = agentDefaultBody(change);
    if (!body) return Promise.resolve(bridgeWriteNotSent());
    return researchBridgeWrite(base, 'POST', 'settings/agent', body, r => {
        const work = r.work && typeof r.work === 'object' && !Array.isArray(r.work) ? r.work as Record<string, unknown> : null;
        return { choices: sanitizeRunChoices(work?.choices) };
    });
}

/**
 * Write the second reader of the scans (`settings.secondReader`, spec 193 V2): only what changes, for all trees on
 * this computer (`all`) or this tree (`tree`); an agent alone brings its own model and effort. The research answers
 * its setting as `/status` says it. Refused: 400 `settings.second.reader` (turned on without a reader), 400
 * `settings.second.with`, 403 `settings.second.raise` (a phone turns it only off), 409 `settings.second.ready`
 * (`why`), 409 `settings.second.archive`, 503 `research.busy`.
 */
export function postSecondReader(base: string, change: SecondReaderChange): Promise<BridgeWriteResult<{ secondReader: SecondReader | null }>> {
    const body = secondReaderBody(change);
    if (!body) return Promise.resolve(bridgeWriteNotSent());
    return researchBridgeWrite(base, 'POST', 'settings/second-reader', body, r => ({ secondReader: sanitizeSecondReader(r.secondReader) }));
}
