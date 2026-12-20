/**
 * "For an agent: all · by the filter (N)" in the heading of Awaiting action, on its right (1219, 1220): quiet
 * links, seen with the section folded too. A click makes the text at that moment (waiting-agent-text.ts) and
 * opens it as a readable page of plain text in a new tab — not a download — so an agent with computer use clicks
 * and reads at once. "By the filter" only while a filter or a search narrows the section, and only with something
 * it shows. The same in the overview's own window (its link opens a tab of its own). Not offered on a phone (see
 * appendOverviewWaiting).
 */

import { strings } from '../strings.js';

/** How long a text's address stays readable after its tab opened (the tab keeps what it loaded). */
const TEXT_URL_MS = 60_000;

/** A text as a page of plain text (UTF-8): its object URL, given up after a minute. */
export function agentTextUrl(text: string): string {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    setTimeout(() => URL.revokeObjectURL(url), TEXT_URL_MS);
    return url;
}

/** The (empty) place of the links in the section's heading; filled by `fillWaitingAgentLinks` once the filter is known. */
export function waitingAgentLinksSlot(): HTMLElement {
    const row = document.createElement('span');
    row.className = 'research-overview__agent-tasks';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', strings.live.agentTasks.linksAria);
    return row;
}

/**
 * The links. Each is a real link to a new tab: its address is made when it is followed (click, Enter, a middle
 * click), so the text is always the current one; a link the browser blocks as a pop-up never happens, the link is
 * followed by the browser itself. `shown`: the ids the filter or search shows (null: nothing narrows the section).
 */
export function fillWaitingAgentLinks(row: HTMLElement, make: (shown: ReadonlySet<string> | null) => string,
    shown: ReadonlySet<string> | null): void {
    const A = strings.live.agentTasks;
    const link = (label: string, only: ReadonlySet<string> | null, key: string): HTMLAnchorElement => {
        const a = document.createElement('a');
        a.className = 'research-overview__agent-link';
        a.textContent = label;
        a.target = '_blank';
        a.rel = 'noopener';
        a.dataset.agentTasks = key;
        a.href = '#';
        const fresh = (): void => { a.href = agentTextUrl(make(only)); };
        // Before the browser follows it: a click, Enter, the middle button (auxclick fires after it, too late).
        a.addEventListener('click', fresh);
        a.addEventListener('mousedown', (e) => { if (e.button === 1) fresh(); });
        return a;
    };
    const lead = document.createElement('span');
    lead.className = 'research-overview__agent-lead';
    lead.textContent = `${A.lead} `;
    row.replaceChildren(lead, link(A.linkAll, null, 'all'));
    if (shown && shown.size > 0) row.append(document.createTextNode(' · '), link(A.linkFiltered(shown.size), shown, 'filter'));
}
