/**
 * "Tasks for an agent (all)" and "(first 10)" under Awaiting action (1219): two plain links, no choices. A click
 * makes the text at that moment (waiting-agent-text.ts) and opens it as a readable page of plain text in a new
 * tab — not a download — so an agent with computer use clicks and reads at once. The same in the overview's own
 * window (its link opens a tab of its own). Not offered on a phone (see appendWaitingAgentLinks).
 */

import { strings } from '../strings.js';
import { AGENT_TASKS_FIRST } from '../waiting-agent-text.js';

/** How long a text's address stays readable after its tab opened (the tab keeps what it loaded). */
const TEXT_URL_MS = 60_000;

/** A text as a page of plain text (UTF-8): its object URL, given up after a minute. */
export function agentTextUrl(text: string): string {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    setTimeout(() => URL.revokeObjectURL(url), TEXT_URL_MS);
    return url;
}

/**
 * The two links. Each is a real link to a new tab: its address is made when it is followed (click, Enter, a
 * middle click), so the text is always the current one; a link the browser blocks as a pop-up never happens,
 * the link is followed by the browser itself.
 */
export function waitingAgentLinksEl(make: (limit: number | null) => string): HTMLElement {
    const A = strings.live.agentTasks;
    const row = document.createElement('p');
    row.className = 'research-overview__agent-tasks';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', A.linksAria);
    const link = (label: string, limit: number | null, key: string): HTMLAnchorElement => {
        const a = document.createElement('a');
        a.className = 'research-overview__agent-link';
        a.textContent = label;
        a.target = '_blank';
        a.rel = 'noopener';
        a.dataset.agentTasks = key;
        a.href = '#';
        const fresh = (): void => { a.href = agentTextUrl(make(limit)); };
        // Before the browser follows it: a click, Enter, the middle button (auxclick fires after it, too late).
        a.addEventListener('click', fresh);
        a.addEventListener('mousedown', (e) => { if (e.button === 1) fresh(); });
        return a;
    };
    row.append(link(A.linkAll, null, 'all'), document.createTextNode(' · '), link(A.linkFirst(AGENT_TASKS_FIRST), AGENT_TASKS_FIRST, 'first'));
    return row;
}
