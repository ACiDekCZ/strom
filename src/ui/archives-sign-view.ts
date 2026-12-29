/**
 * A signature at an archive by hand only as HTML (spec 206 §4, §5): what the
 * archive says and what a signature means, the wait for the answer in the
 * research's own window, and how the wait ended. Plain data in, HTML out;
 * `archives-sign-ui.ts` asks and watches.
 *
 * Reached only from the last row of an archive's detail, never offered: no
 * text here speaks for it, and its button is not the recommended one.
 */

import { joinAnd, strings, type Language } from '../strings.js';
import type { ArchiveItem } from '../research-archives.js';
import { researchLinkMark } from '../research-link.js';
import { archiveSaidHtml, archiveSectionHtml } from './archives-settings-view.js';
import { MODAL_BACK_CHEVRON } from './modal-back.js';
import { researchActionLabel } from './research-open-mark.js';
import { isPend, pendAttrs, pendRefusalHtml, pendStatusHtml } from './switch-pend.js';

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const T = (): typeof strings.treeSettings.archives => strings.treeSettings.archives;

/** The question's request on its way to the research. */
export function archiveSignPendKey(key: string): string {
    return `archives:sign:${key}`;
}

/** What is shown of a signature being given: the step with what it means, the wait, or how the wait ended without one. */
export type ArchiveSignPage =
    | { page: 'step'; checked: boolean }
    /** `slow`: nothing says yet that the research's window opened. `before`: the archive was signed when the question was asked. */
    | { page: 'wait'; slow: boolean; before: boolean }
    | { page: 'end'; why: 'no-answer' | 'not-opened' | 'down' };

/** Most AI programs named in a sentence (the quotation above it has them all). */
const NAMED = 4;

/** What the archive does not want, in one sentence, by what it refuses. */
export function archiveNope(item: Pick<ArchiveItem, 'name' | 'reason'>, lang: Language): string {
    const t = T();
    const r = item.reason.refuses;
    const human = r?.humanCheck ? ` ${t.humanCheck}` : '';
    if (r?.ai && r.ai.length > 0) return t.nope.ai(item.name, joinAnd(lang, r.ai.slice(0, NAMED))) + human;
    if (r?.slow) return t.nope.slow + human;
    if (r?.all) return t.nope.all + human;
    // No program named: AI tools in general.
    if (r?.ai) return t.whyAiAny + human;
    return (r?.selectedOnly ? t.nope.selectedOnly : t.nope.terms) + human;
}

const p = (text: string, cls = 'archives-p'): string => `<p class="${cls}">${esc(text)}</p>`;

/** What the archive says, what it does not want, what is allowed, what may happen, and the box to tick. */
export function archiveSignStepHtml(item: ArchiveItem, o: { lang: Language; checked: boolean; scope?: boolean }): string {
    const t = T();
    const said = [item.reason, ...item.reason.more ?? []].map(s => archiveSaidHtml(s, o.lang)).join('');
    const pend = archiveSignPendKey(item.key);
    return archiveSectionHtml('says', t.sH1, said)
        + archiveSectionHtml('nope', t.sH2, p(archiveNope(item, o.lang)))
        + archiveSectionHtml('allowed', t.sH3, p(o.scope ? t.scope.allowed : t.sAllowed))
        + archiveSectionHtml('risk', t.sH4, p(t.sRisk))
        + archiveSectionHtml('person', t.sH5, p(t.sPerson))
        + archiveSectionHtml('refuse', t.sH6, p(t.sRefuse))
        + archiveSectionHtml('valid', t.sH7, p(t.sValid(item.name)))
        + `<label class="archives-sign-check"><input type="checkbox" id="archives-sign-check"${o.checked ? ' checked' : ''}${isPend(pend) ? ' disabled' : ''}><span>${esc(t.sCheck)}</span></label>`
        + (isPend(pend) ? `<div class="archives-write">${pendStatusHtml(pend)}</div>` : pendRefusalHtml(pend));
}

/**
 * The wait for the answer in the research's window. The list may say `signed` before the wait ends (the research is
 * still taking the tasks over): that is the new signature, not one from before.
 */
export function archiveSignWaitHtml(item: ArchiveItem, slow: boolean, before: boolean): string {
    const t = T();
    const pend = archiveSignPendKey(item.key);
    return `<div class="archives-sign-wait" role="status"><p class="archives-now"><i class="busy-spin" aria-hidden="true"></i> ${esc(t.waitTitle)}</p>`
        + p(before && item.route === 'signed' ? t.scope.old.wait : t.waitText(item.name)) + p(t.waitCancelNote, 'archives-note')
        + (slow ? p(`${strings.busy.notOpened} ${strings.busy.notOpenedHint}`, 'archives-note') : '') + '</div>'
        + (isPend(pend) ? `<div class="archives-write">${pendStatusHtml(pend)}</div>` : pendRefusalHtml(pend));
}

/** The wait ended without an answer: what holds, and why. */
export function archiveSignEndHtml(item: ArchiveItem, why: 'no-answer' | 'not-opened' | 'down'): string {
    const t = T();
    // A signature from before holds until a wider one is given.
    const old = item.route === 'signed' ? t.scope.old : null;
    const text = why === 'no-answer' ? p(old?.noAnswer ?? t.noAnswer(item.name)) : why === 'down' ? p(old?.down ?? t.researchDown(item.name))
        : `<p class="archives-now">${esc(strings.busy.notOpened)}</p>` + p(old?.notApplied ?? t.notApplied(item.name)) + p(strings.busy.notOpenedHint, 'archives-note');
    return `<div class="archives-sign-end" role="status" data-end="${why}">${text}</div>`;
}

export function archiveSignBodyHtml(item: ArchiveItem, s: ArchiveSignPage, lang: Language, scope = false): string {
    return s.page === 'step' ? archiveSignStepHtml(item, { lang, checked: s.checked, scope })
        : s.page === 'wait' ? archiveSignWaitHtml(item, s.slow, s.before) : archiveSignEndHtml(item, s.why);
}

/** The header: the way back to the archive (while the question waits only "Cancel" leads out), the title, the archive. */
export function archiveSignHeadHtml(item: ArchiveItem, s: ArchiveSignPage): string {
    const back = s.page === 'wait' ? ''
        : `<button type="button" class="modal-back archives-back" id="archives-sign-back">${MODAL_BACK_CHEVRON}<span>${esc(item.name)}</span></button>`;
    return `${back}<h2 id="research-archives-title" tabindex="-1">${esc(T().signTitle)}</h2>`
        + `<div class="audit-log-subtitle">${esc([item.name, ...item.hosts].join(' · '))}</div>`;
}

/** The footer in place of "Done": both buttons the same weight, "Cancel" first and the one Escape means. */
export function archiveSignFootHtml(item: ArchiveItem, s: ArchiveSignPage): string {
    const t = T();
    const pend = archiveSignPendKey(item.key);
    if (s.page === 'end') return `<button type="button" class="secondary" id="archives-sign-to" data-dismiss>${esc(t.backTo)}</button>`;
    const cancel = `<button type="button" class="secondary" id="archives-sign-cancel" data-dismiss${s.page === 'wait' ? pendAttrs(pend) : ''}>${esc(strings.buttons.cancel)}</button>`;
    if (s.page === 'wait') return cancel;
    return `<span class="archives-sign-foot">${esc(t.sFootNote)}</span>${cancel}`
        + `<button type="button" class="secondary" id="archives-sign-go"${s.checked && !isPend(pend) ? '' : ' disabled'}>`
        + `${researchActionLabel(t.sButton, researchLinkMark('archive'), { size: 14 })}</button>`;
}
