/**
 * The words of an agent's offer (spec 059 readers, spec 181 runs): why an agent cannot work now, a model
 * and a thoroughness as a person reads them, and a choice as one line ("Claude Code · Opus · standard").
 * Shared by the reading's dialog, the Research for this tree frame and the dialog of a run's start.
 */

import { strings, getCurrentLanguage } from './strings.js';
import type { ReadChoiceAgent, ReadChoiceModel } from './read-choices.js';

/** The command that updates Codex (shown as it is typed, never translated). */
export const CODEX_UPDATE = 'npm install -g @openai/codex@latest';

/**
 * Why an agent cannot work now, in words ("sign-in expired", "limit reached (until 14:30)", "not on this
 * computer", "desktop app only, no command line"); another code: `other`.
 */
export function choiceWhyText(why: string, resets: string, other: string = strings.research.agentWhyOther): string {
    const t = strings.read;
    if (why === 'auth') return t.agentWhyAuth;
    if (why === 'limit') {
        const at = resets ? new Date(resets) : null;
        return t.agentWhyLimit(at && Number.isFinite(at.getTime()) ? at.toLocaleTimeString(getCurrentLanguage(), { hour: '2-digit', minute: '2-digit' }) : '');
    }
    if (why === 'missing') return strings.research.agentWhyMissing;
    if (why === 'cli') return strings.research.agentWhyCli;
    return other;
}

/** A model offered as a person reads it: its name ("Opus", "as the agent is set"), with what an alias runs on now ("Opus (now Opus 5.5)"). */
export function choiceModelText(m: ReadChoiceModel): string {
    const t = strings.read;
    const name = m.id ? m.name || m.id : t.bySettings;
    return m.nowName ? t.modelNow(name, m.nowName) : name;
}

/** An effort as a person reads it: its thoroughness ("higher"); a value the app has no word for stays as it is; '' as the agent is set. */
export function choiceThoroughText(effort: string): string {
    const t = strings.read;
    return effort ? t.thorough[effort] ?? effort : t.bySettings;
}

/** A model of an agent by its id as a person reads it (a model the offer does not name: its id; '' as the agent is set). */
export function choiceModelOf(agent: ReadChoiceAgent | undefined, model: string): string {
    const m = agent?.models.find(x => x.id === model);
    return m ? choiceModelText(m) : model || strings.read.bySettings;
}

/**
 * A choice as one line: "Claude Code · Opus (now Opus 5.5) · standard". The thoroughness is left out
 * for an agent without one and when `effort` is false (a phone's narrow row).
 */
export function choiceLabel(agent: ReadChoiceAgent | undefined, r: { agent: string; model: string; effort: string }, opts: { effort?: boolean } = {}): string {
    const parts = [agent?.name ?? r.agent, choiceModelOf(agent, r.model)];
    if (opts.effort !== false && (agent ? agent.efforts.length > 0 : !!r.effort)) parts.push(choiceThoroughText(r.effort));
    return parts.join(' · ');
}
