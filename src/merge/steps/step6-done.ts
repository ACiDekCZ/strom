/**
 * Step 6 – Done (spec 204 §9; spec 134 §9, frames 6, 14a–14k).
 *
 * Shown once the write landed: the summary's sentences in the past tense
 * (each opens on its people), the totals of the merge's record (the backup
 * line when one was made), what a research still waits for with Send…, Show
 * in the tree and Undo the merge…, and as links Save as a list of people,
 * Check the tree, the Merge history and the detailed list (step 5's, read
 * only, with its search, K7.3). The steps before cannot be opened any more;
 * Done (or Esc) closes the guide. The Merge history's record keeps its own
 * form (`renderDone`): it has no plan to say the sentences from.
 */

import { strings, getCurrentLanguage } from '../../strings.js';
import { formatDateTime } from '../../format.js';
import type { MergeRecord } from '../../types.js';
import type { Step6Env, StepContext } from './context.js';
import { escapeHtml, glyph, stepHeading } from './context.js';
import { isTreeSource } from '../wizard-text.js';
import { renderPlanListReadOnly, renderSentencesWritten } from './step5-plan.js';
import { researchLinkMark } from '../../research-link.js';
import { researchActionLabel } from '../../ui/research-open-mark.js';

const EYE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const UNDO = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';

/** When the merge was written, as the language writes a day with its year and the time. */
export function writtenWhen(at: string): string {
    const ts = Date.parse(at);
    return Number.isFinite(ts) ? formatDateTime(ts, getCurrentLanguage()) : '';
}

export function renderStep6(host: HTMLElement, ctx: StepContext): void {
    const env = ctx.step6;
    if (!env) {
        host.innerHTML = '';
        return;
    }
    const W = strings.mergeWizard;
    const link = (act: string, label: string): string => `<button type="button" class="link-button merge-s6-act" data-act="${act}">${escapeHtml(label)}</button>`;
    const button = (act: string, label: string): string => `<button type="button" class="secondary merge-s6-act" data-act="${act}">${escapeHtml(label)}</button>`;
    const notes = [...(env.noResearch ? [strings.structure.mergeNoResearch(env.treeName)] : []), ...(env.noNextCard ? [W.noNextCard] : [])];
    host.innerHTML = `<div class="merge-s6 is-sum">
  <div class="merge-sum-view">
    <div class="merge-sum-list"></div>
    <p class="merge-step-note merge-s6-totals">${escapeHtml(totalsText(env.record))}</p>
    ${researchHtml(env)}
    <div class="merge-s6-acts">${button('show', W.showInTree)}${env.intoExisting ? button('undo', W.undoMerge) : ''}</div>
    <div class="merge-sum-links">${link('list', W.saveAsList)}${link('check', W.checkTree)}${env.history ? link('history', W.menuHistory) : ''}<button type="button" class="link-button merge-sum-detail">${escapeHtml(W.sumDetail)}</button></div>
    ${notes.map(n => `<p class="merge-step-note">${escapeHtml(n)}</p>`).join('')}
  </div>
  <div class="merge-s6-detail">
    <button type="button" class="link-button merge-sum-back">${escapeHtml(W.sumBack)}</button>
    <div class="merge-s6-list"></div>
  </div>
</div>`;
    const root = host.querySelector<HTMLElement>('.merge-s6')!;
    const detail = (on: boolean): void => {
        root.classList.toggle('is-sum', !on);
        // Drawn once it shows: only the rows in its view are on the page.
        if (on) renderPlanListReadOnly(root.querySelector<HTMLElement>('.merge-s6-list')!, ctx);
        root.querySelector<HTMLElement>(on ? '.merge-sum-back' : '.merge-sum-detail')?.focus({ preventScroll: true });
    };
    renderSentencesWritten(root.querySelector<HTMLElement>('.merge-sum-list')!, ctx, () => detail(true));
    root.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
        if (b?.matches('.merge-sum-detail')) detail(true);
        else if (b?.matches('.merge-sum-back')) detail(false);
        else if (b?.dataset.act) runAct(env, b.dataset.act);
    });
}

/** Back from the detailed list of the done step (Esc); true when it was shown. */
export function closeStep6Detail(): boolean {
    const root = document.querySelector<HTMLElement>('#merge-step-body .merge-s6:not(.is-sum)');
    root?.querySelector<HTMLButtonElement>('.merge-sum-back')?.click();
    return !!root;
}

/** The record's totals and its backup. */
function totalsText(r: MergeRecord): string {
    const W = strings.mergeWizard;
    const c = r.counts;
    return `${W.doneTotals(c.total, c.joined, c.added, c.skipped, isTreeSource(r.source))}${r.backupId ? ` ${W.doneBackup}` : ''}`;
}

function runAct(env: Step6Env, act: string): void {
    switch (act) {
        case 'show': env.showInTree(); break;
        case 'list': env.saveAsList(); break;
        case 'check': env.checkTree(); break;
        case 'undo': env.undoMerge(); break;
        case 'history': env.history?.(); break;
        case 'send': env.research?.send(); break;
    }
}

/**
 * A tree with a research (§11): what stays in the app until it is sent and
 * the way to send it (What will be sent, 11a); an agent at work (11d) or an
 * older research (11e) said too. No mark on Send (11i: through the bridge, no
 * agent, no terminal), except to an older research: its terminal takes the tree.
 */
function researchHtml(env: Step6Env): string {
    const res = env.research;
    if (!res) return '';
    const W = strings.mergeWizard;
    const note = res.old !== null ? W.resOld(res.old) : res.agent !== null ? W.resAgent(res.agent, '') : '';
    const label = res.old !== null ? researchActionLabel(W.sendRes, researchLinkMark('send')) : escapeHtml(W.sendRes);
    return `<div class="merge-s6-research"><p>${escapeHtml(W.resPending(res.persons, res.links, res.changed))}</p>`
        + (note ? `<p class="merge-step-note">${escapeHtml(note)}</p>` : '')
        + `<button type="button" class="link-button merge-s6-act" data-act="send">${label}</button></div>`;
}

/** What the done view says around the record: its title, a state tag (the history's record), the side notes. */
export interface DoneHead {
    title: string;
    /** The record's state as the Merge history tags it (9b). */
    tag: { text: string; state: MergeRecord['state'] };
    notes: readonly string[];
}

/**
 * The body of a record of the Merge history (9b): the head with when, the
 * totals, the actions, the list (`fillList` draws it into its place) and the
 * notes beside it.
 */
export function renderDone(host: HTMLElement, env: Step6Env, fillList: (list: HTMLElement) => void, head: DoneHead): void {
    const W = strings.mergeWizard;
    const r = env.record;
    const when = writtenWhen(r.at);
    const bt = (act: string, label: string, icon = ''): string =>
        `<button type="button" class="secondary merge-s6-act" data-act="${act}">${icon}<span>${escapeHtml(label)}</span></button>`;
    const tag = `<span class="merge-state-tag" data-state="${head.tag.state}">${escapeHtml(head.tag.text)}</span>`;
    host.innerHTML = `<div class="merge-s6">
  <div class="merge-s6-main">
    <div class="merge-s6-head">
      <span class="merge-s6-ok" aria-hidden="true">${glyph('joined', 16)}</span>
      ${stepHeading(6, head.title)}
      ${when ? `<span class="merge-s6-at">${escapeHtml(when)}</span>` : ''}${tag}
    </div>
    <p class="merge-s6-totals">${escapeHtml(totalsText(r))}</p>
    <div class="merge-s6-acts">
      ${bt('show', W.showInTree, EYE)}${bt('list', W.saveAsList)}${bt('check', W.checkTree)}${env.intoExisting ? bt('undo', W.undoMerge, UNDO) : ''}
    </div>
    <div class="merge-s6-list"></div>
  </div>
  <div class="merge-s6-side">
    ${head.notes.map(n => `<p class="merge-s6-note">${escapeHtml(n)}</p>`).join('\n    ')}
  </div>
</div>`;
    fillList(host.querySelector<HTMLElement>('.merge-s6-list')!);
    host.querySelector('.merge-s6-acts')!.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
        if (b) runAct(env, b.dataset.act!);
    });
}
