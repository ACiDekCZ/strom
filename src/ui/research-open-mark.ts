/**
 * The "opens in the research" mark (spec 020, symbols of history §6): an
 * action that opens the research's terminal carries a terminal window at its
 * end; one where an AI agent works carries the AI badge before it. The "↗"
 * stays only for the web in a new window (archives, sources, help). The mark
 * itself is decorative (aria-hidden): what it says rides on the `title` and,
 * where the element has no own accessible name, on a visually hidden text.
 */

import { strings } from '../strings.js';
import { graphemes } from '../text-clip.js';
import { researchOpenSvg, researchOpenSvgElement } from '../history-symbols.js';
import { researchUrlMark, researchBridgeMark, researchDeviceState, type ResearchActionMark, type ResearchBridgeAction } from '../research-link.js';

export type ResearchOpenMarkSize = 12 | 14 | 16;

export interface ResearchOpenMarkOptions {
    /** An AI agent works (costs): the AI badge before the mark. */
    ai?: boolean;
    /** 12: a link in text, 14: a menu item or button (default), 16: a bottom sheet row. */
    size?: ResearchOpenMarkSize;
    /**
     * Add the hidden text for screen readers (default). Off where the element
     * names itself (aria-label already says "opens in the research").
     */
    sr?: boolean;
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The hidden words of the mark: ", AI, opens in the research" (state 3) or ", opens in the research" (state 2). */
export function researchOpenSrText(ai = false): string {
    const r = strings.research;
    return `, ${ai ? `${r.aiBadge}, ` : ''}${r.opensInResearchSr}`;
}

/** The hidden words as their own span (for a label element the mark stands beside). */
export function researchOpenSrHtml(ai = false): string {
    return `<span class="research-open-sr">${esc(researchOpenSrText(ai))}</span>`;
}

/**
 * [hidden text][AI badge] mark: the mark is always last on screen. The hidden
 * words come first and stay inline (font-size 0, not taken out of the flow):
 * a hidden or positioned box before them would make the browser put a space
 * into the accessible name ("Open in system , opens in the research").
 */
export function researchOpenMark(opts: ResearchOpenMarkOptions = {}): string {
    const r = strings.research;
    const ai = opts.ai ? `<span class="research-ai-badge" title="${esc(r.aiCostHint)}" aria-hidden="true">${esc(r.aiBadge)}</span>` : '';
    const mark = `<span class="research-open-mark" title="${esc(r.opensInResearchTitle)}" aria-hidden="true">${researchOpenSvg(opts.size ?? 14)}</span>`;
    const sr = opts.sr === false ? '' : researchOpenSrHtml(!!opts.ai);
    return sr + ai + mark;
}

/** A label without a trailing "↗" (texts that once carried it). */
export function researchLabelText(label: string): string {
    return label.replace(/\s*↗\s*$/, '');
}

/**
 * A label followed by the mark, the last word kept with it on one line (a
 * link in running text must not leave the mark alone on the next line). One
 * span around it all: in a flex button the label stays one item (no gap
 * inside it, no space in its accessible name).
 */
export function researchOpenLabel(label: string, opts: ResearchOpenMarkOptions = {}): string {
    const text = researchLabelText(label);
    const cut = text.lastIndexOf(' ');
    const head = cut >= 0 ? text.slice(0, cut + 1) : '';
    const last = cut >= 0 ? text.slice(cut + 1) : text;
    return `<span class="research-open-text">${esc(head)}<span class="research-open-nowrap">${esc(last)}${researchOpenMark(opts)}</span></span>`;
}

/** The same for an element built in the DOM: its text replaced by the label and the mark. */
export function setResearchOpenLabel<T extends HTMLElement>(el: T, label: string, opts: ResearchOpenMarkOptions = {}): T {
    el.innerHTML = researchOpenLabel(label, opts);
    return el;
}

/** The most characters of the last word kept whole with the mark: a longer one may break, only its end stays with it. */
const NOWRAP_MAX = 20;

/**
 * The same label and mark (`researchOpenLabel`) built in the DOM, for a window that uses no markup strings (the help):
 * the label may hold what a person typed. Put into `el` in place of what is there.
 */
export function appendResearchOpenLabel<T extends HTMLElement>(el: T, label: string, opts: ResearchOpenMarkOptions = {}): T {
    const r = strings.research;
    const span = (cls: string, text = '', title = ''): HTMLElement => {
        const s = document.createElement('span');
        s.className = cls;
        if (text) s.textContent = text;
        if (title) { s.title = title; s.setAttribute('aria-hidden', 'true'); }
        return s;
    };
    const text = researchLabelText(label);
    const word = graphemes(text.slice(text.lastIndexOf(' ') + 1));
    const last = (word.length > NOWRAP_MAX ? word.slice(-2) : word).join('');
    const keep = span('research-open-nowrap');
    keep.appendChild(document.createTextNode(last));
    if (opts.sr !== false) keep.appendChild(span('research-open-sr', researchOpenSrText(!!opts.ai)));
    if (opts.ai) keep.appendChild(span('research-ai-badge', r.aiBadge, r.aiCostHint));
    const mark = span('research-open-mark', '', r.opensInResearchTitle);
    mark.appendChild(researchOpenSvgElement(opts.size ?? 14));
    keep.appendChild(mark);
    const whole = span('research-open-text');
    whole.appendChild(document.createTextNode(text.slice(0, text.length - last.length)));
    whole.appendChild(keep);
    el.replaceChildren(whole);
    return el;
}

/** The mark's options for an action's group (`RESEARCH_LINK_MARKS`); null: no mark at all. */
export function researchMarkOptions(mark: ResearchActionMark, opts: ResearchOpenMarkOptions = {}): ResearchOpenMarkOptions | null {
    if (mark === 'none') return null;
    return { ...opts, ai: mark === 'agent' };
}

/** An action's label with the mark of its group: none (plain text), the terminal, or AI and the terminal. */
export function researchActionLabel(label: string, mark: ResearchActionMark, opts: Omit<ResearchOpenMarkOptions, 'ai'> = {}): string {
    const o = researchMarkOptions(mark, opts);
    return o ? researchOpenLabel(label, o) : esc(researchLabelText(label));
}

/**
 * A label for an agent's work asked through the research's bridge, no terminal (Milan, 2 Nov 2026:
 * the AI badge alone, as the person menu's research-read): e.g. places queued for the research to
 * identify. The badge stays with the last word; the hidden words say ", AI".
 */
export function researchBridgeAgentLabel(label: string): string {
    const r = strings.research;
    const text = researchLabelText(label);
    const cut = text.lastIndexOf(' ');
    const head = cut >= 0 ? text.slice(0, cut + 1) : '';
    const last = cut >= 0 ? text.slice(cut + 1) : text;
    const badge = `<span class="research-open-sr">${esc(`, ${r.aiBadge}`)}</span>`
        + `<span class="research-ai-badge" title="${esc(r.aiCostHint)}" aria-hidden="true">${esc(r.aiBadge)}</span>`;
    return `<span class="research-open-text">${esc(head)}<span class="research-open-nowrap">${esc(last)}${badge}</span></span>`;
}

/** An action asked through the bridge (`RESEARCH_BRIDGE_MARKS`): its label with the AI badge alone, or plain. */
export function researchBridgeActionLabel(label: string, action: ResearchBridgeAction): string {
    return researchBridgeMark(action) === 'bridgeAgent' ? researchBridgeAgentLabel(label) : esc(researchLabelText(label));
}

/** The same for an element built in the DOM: its text replaced by the label with the mark of its group. */
export function setResearchActionLabel<T extends HTMLElement>(el: T, label: string, mark: ResearchActionMark, opts: Omit<ResearchOpenMarkOptions, 'ai'> = {}): T {
    el.innerHTML = researchActionLabel(label, mark, opts);
    return el;
}

/** The mark alone of an action's group (beside a label drawn by itself): nothing, the terminal, or AI and the terminal. */
export function researchActionMark(mark: ResearchActionMark, opts: Omit<ResearchOpenMarkOptions, 'ai'> = {}): string {
    const o = researchMarkOptions(mark, opts);
    return o ? researchOpenMark(o) : '';
}

/**
 * The flags of a generic control (a toast's action, a choice, a menu or sheet row) by an action's
 * group: `research` draws the terminal mark, `ai` the AI badge before it.
 */
export function researchMarkFlags(mark: ResearchActionMark): { research: boolean; ai: boolean } {
    return { research: mark !== 'none', ai: mark === 'agent' };
}

/** A toast's or a sheet's action that launches a ready link: its flags by the link's group (a link not known: the terminal). */
export function researchLinkFlags(url: string): { research: boolean; ai: boolean } {
    // A device (spec 094 §6): what it draws goes through the bridge, no mark — but the agent's work the gateway starts
    // on the computer (K3.15, `agent.start`) carries the mark it has there.
    return researchMarkFlags(researchUrlMark(url) ?? (researchDeviceState() ? 'none' : 'terminal'));
}

/** A note's link (a refused write, a switched-off search): its label, what it runs, and the group of the link it launches. */
export interface ResearchNoteLink {
    label: string;
    run: () => void;
    mark?: ResearchActionMark;
}
