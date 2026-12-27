/**
 * Step 1 – What to do (spec 134 §3). Left: what the import holds (for a
 * GEDCOM file today's summary of the conversion, moved here with its ids and
 * its logic: tiles, encoding, images, external media), and the line of what
 * the tree does not take over. Right (spec 204 §4): which tree changes and
 * which stays, with Swap for two trees; what happens to people already there
 * in one sentence, said on one person; behind "More options" the scopes and
 * the other ways (only compare, a new tree, Save as JSON).
 *
 * Every choice goes to the guide (`update`) or to the facade (`step1`), which
 * draws the step again; the step itself remembers only what was opened.
 */

import { strings } from '../../strings.js';
import { rulesForScope, type PlanScope, type WizardChoices } from '../plan.js';
import { shareKindsText } from '../../share-diff.js';
import { isTreeSource, notTakenLine } from '../wizard-text.js';
import { routeHtml } from '../route-view.js';
import type { Step1Env, StepContext, TargetRow } from './context.js';
import { escapeHtml } from './context.js';
import type { TreeId } from '../../types.js';
import { protectedImportLineHtml } from '../../ui/privacy-block.js';

/** Puts today's GEDCOM summary back where it lives while step 1 does not show it (the result dialog of "Insert into tree"). */
export function parkGedcomSummary(): void {
    if (typeof document === 'undefined') return;
    const node = document.getElementById('gedcom-summary');
    const home = document.getElementById('gedcom-summary-home');
    if (!node || !home) return;
    node.querySelector('.merge-not-taken')?.remove();
    if (node.parentElement !== home) home.appendChild(node);
}

type StepMode = WizardChoices['mode'] | 'json';

function modeOf(c: WizardChoices): StepMode {
    return c.json ? 'json' : c.mode;
}

/** A target's line: its people, open, its backup and what it is, said as in Manage trees (spec 139 §11.2). */
export function treeLine(row: TargetRow): string {
    return [strings.mergeWizard.treeLine(row.persons, row.open, row.origin ? false : row.research, row.backup), row.origin].filter(Boolean).join(' · ');
}

const LOCK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

function tilesHtml(tiles: Array<[string, number]>): string {
    return `<div class="gedcom-stats merge-s1-tiles">${tiles.filter(([, n], i) => i === 0 || n > 0).map(([label, n]) =>
        `<div class="stat-item"><div class="number">${n.toLocaleString()}</div><div class="label">${escapeHtml(label)}</div></div>`).join('')}</div>`;
}

/** The left column: what the import is. */
function sourceHtml(ctx: StepContext, env: Step1Env | undefined, gedcom: boolean): string {
    const W = strings.mergeWizard;
    const c = ctx.choices;
    const tree = env?.sourceTree() ?? null;
    const what = W.whatInFile(isTreeSource(c.source));
    const meta = tree ? treeLine(tree) : env?.sourceMeta() ?? '';
    const summary = [c.source.label, W.treeLine(c.source.persons, false, false, null)].join(' · ');
    // A protected file (spec 151 §13): its line under the tiles (a GEDCOM's summary has it already); on a phone, whose
    // summary is one line a tap opens, the line stands under that line while it is closed (index.html).
    const mark = env?.protectedImport() ?? null;
    return `<section class="merge-s1-src" aria-label="${escapeHtml(what)}">
            <button type="button" class="merge-s1-sumline" aria-expanded="false" title="${escapeHtml(summary)}"><span class="merge-s1-sumtext">${escapeHtml(summary)}</span><span class="merge-s1-chev" aria-hidden="true">▾</span></button>
            ${mark ? protectedImportLineHtml(mark, { cls: 'merge-s1-protected-sum' }) : ''}
            <div class="merge-s1-srcbody">
                <h4 class="merge-s1-h">${escapeHtml(what)}</h4>
                <div class="merge-s1-file"><b class="merge-s1-name" title="${escapeHtml(c.source.label)}">${escapeHtml(c.source.label)}</b>${meta ? `<span class="merge-s1-meta">${escapeHtml(meta)}</span>` : ''}</div>
                ${gedcom ? '<div class="merge-s1-summary"></div>' : tilesHtml(env?.sourceTiles() ?? [[strings.gedcom.persons, c.source.persons]])}
                ${!gedcom && mark ? protectedImportLineHtml(mark, { id: 'merge-s1-protected' }) : ''}
            </div>
        </section>`;
}

/** The line "The tree will not take over: …" with Show all and Save list… (§3, K1.6). */
function notTakenHtml(env: Step1Env | undefined): string {
    const line = notTakenLine({ droppedTags: env?.notTaken() ?? [] });
    if (!line) return '';
    const W = strings.mergeWizard;
    return `<div class="merge-not-taken"><p class="merge-not-taken-line">${escapeHtml(line)}</p>`
        + `<div class="merge-not-taken-links"><button type="button" class="link-button" data-s1="not-taken-all">${escapeHtml(W.showAll)}</button>`
        + `<button type="button" class="link-button" data-s1="not-taken-save">${escapeHtml(W.saveList)}</button></div></div>`;
}

/**
 * What was opened or closed by hand in step 1 (the list of trees, the
 * options), per merge: the step is drawn again on every choice. Absent: as
 * the choices ask for it.
 */
const opened = new Map<string, { trees?: boolean; options?: boolean }>();

function openedOf(ctx: StepContext): { trees?: boolean; options?: boolean } {
    const id = ctx.choices.planId ?? '';
    let o = opened.get(id);
    if (!o) {
        opened.clear();
        opened.set(id, o = {});
    }
    return o;
}

/** The list of trees is shown: none is chosen yet, or it is worth choosing among more of them. */
function treesShown(ctx: StepContext, env: Step1Env, rows: TargetRow[]): boolean {
    if (!rows.some(r => r.treeId === ctx.choices.targetTreeId && !r.block)) return true;
    return openedOf(ctx).trees ?? (!env.targetGiven() && rows.filter(r => !r.block).length > 1);
}

function targetsHtml(ctx: StepContext, env: Step1Env): string {
    const W = strings.mergeWizard;
    const rows = env.targets();
    const chosen = ctx.choices.targetTreeId;
    const items = rows.map(r => {
        const on = r.treeId === chosen && !r.block;
        const line = r.block ? [W.treeLine(r.persons, r.open, false, null), r.copy ? r.origin : '', r.why].filter(Boolean).join(' · ') : treeLine(r);
        return `<label class="sel-opt merge-s1-target${r.block ? ' is-blocked' : ''}" data-sel-form="tile" data-tree="${escapeHtml(r.treeId)}"${r.block ? ` aria-disabled="true" data-block="${r.block}"` : ''} title="${escapeHtml(r.block ? r.why : r.name)}">`
            + `<input type="radio" name="merge-target" value="${escapeHtml(r.treeId)}"${on ? ' checked' : ''}${r.block ? ' disabled' : ''}>`
            + `<span class="merge-s1-tname">${escapeHtml(r.name)}</span>${r.block ? `<span class="merge-s1-lock">${LOCK}</span>` : ''}`
            + `<span class="merge-s1-tline">${escapeHtml(line)}</span></label>`;
    }).join('');
    const target = rows.find(r => r.treeId === chosen && !r.block);
    const research = researchHtml(env, target ?? null);
    const locked = target && env.encLocked()
        ? `<p class="merge-s1-warn" id="merge-s1-enc"><span>${escapeHtml(W.encLocked(target.name))}</span> <button type="button" class="link-button" data-s1="unlock">${escapeHtml(strings.storageSafety.unlock)}</button></p>` : '';
    // A tree followed live from the research (2f): why, and End following, after which it takes the import.
    const liveRow = rows.find(r => r.block === 'live');
    const live = liveRow
        ? `<p class="merge-s1-warn" id="merge-s1-live"><strong>${escapeHtml(W.blockLiveTitle(liveRow.name))}</strong> <span>${escapeHtml(W.blockLive)}</span> <button type="button" class="link-button" data-s1="end-follow">${escapeHtml(W.blockLiveAction)}</button></p>` : '';
    const list = treesShown(ctx, env, rows)
        ? `<h4 class="merge-s1-h" id="merge-s1-targets-h">${escapeHtml(W.whichTree)}</h4>
        <div class="merge-s1-targets" role="radiogroup" aria-labelledby="merge-s1-targets-h">${items}</div>`
        : rows.length > 1 ? `<button type="button" class="link-button merge-s1-other" data-s1="trees">${escapeHtml(W.otherTree)}</button>` : '';
    return `${list}${live}${research}${locked}`;
}

const SWAP_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h12l-3-3"/><path d="M17 17H5l3 3"/></svg>';

/**
 * What step 1 says of the research (§11, 11f–11h, K9.5, K9.6) – nothing at
 * all when no tree of the merge is linked to one. Into a tree (`target`):
 * the target's research stays (researchKept), a copy has none (mergeNoResearch); a linked source and a target
 * without one: the link does not carry over, with Swap (11g); both linked:
 * the source's link and numbers do not carry over (11h). A new tree
 * (`target` null): it will not be linked (11f). Either way another linked
 * tree with the import's people is named (K9.5).
 */
export function researchHtml(env: Step1Env, target: TargetRow | null): string {
    const W = strings.mergeWizard;
    const source = env.sourceTree();
    const note = (text: string, id: string): string => `<p class="merge-s1-note" id="${id}">${escapeHtml(text)}</p>`;
    let html = '';
    if (target) {
        if (target.research) html += note(W.researchKept(target.name), 'merge-s1-res-kept');
        // A copy is a tree without research: nothing goes anywhere after the merge (spec 139 K5.2, K5.3).
        else if (target.copy) html += note(strings.structure.mergeNoResearch(target.name), 'merge-s1-res-none');
        if (source?.research && target.research) html += note(W.resTwo, 'merge-s1-res-two');
        if (source?.research && !target.research) {
            const swap = env.swapBlocked() ? ''
                : `<button type="button" class="secondary merge-s1-res-swap" data-s1="swap">${SWAP_ICON} ${escapeHtml(W.resSwapBtn(target.name, source.name))}</button>`;
            html += `<div class="merge-s1-res" id="merge-s1-res-swap"><p class="merge-s1-note">${escapeHtml(W.resSwap(source.name, target.name))}</p>${swap}</div>`;
        }
    } else if (source?.research) {
        html += note(W.resNewTree(source.name), 'merge-s1-res-new');
    }
    const same = env.samePeople();
    if (same) html += note(W.resSamePeople(same), 'merge-s1-res-same');
    return html;
}

/** The scope a merge starts with: a reply's own, else only the missing people. */
function defaultScope(share: boolean): PlanScope {
    return share ? 's' : 'a';
}

/**
 * What happens to people already in the tree (§4): the choice said in one
 * sentence with an example on one person; "More options" opens the scopes and
 * the other ways of the import (`ways`). Open from the start when something
 * else than the default is chosen.
 */
function scopeHtml(ctx: StepContext, env: Step1Env | undefined, ways: string): string {
    const W = strings.mergeWizard;
    const c = ctx.choices;
    const ex = env?.example() ?? null;
    const scope = c.scope;
    const share = c.source.kind === 'share' ? env?.shareInfo() ?? null : null;
    const recommended = defaultScope(!!share);
    const all: Array<[PlanScope, string, string]> = [
        ...(share ? [['s', W.scopeS, W.scopeSDesc] as [PlanScope, string, string]] : []),
        ['a', W.scopeA, W.scopeADesc], ['b', W.scopeB, W.scopeBDesc], ['c', W.scopeC, W.scopeCDesc], ['d', W.scopeD, W.scopeDDesc],
    ];
    const exampleOf = (s: PlanScope): string => ex && s !== 's' ? ex[s] : '';
    const tile = ([s, name, desc]: [PlanScope, string, string]): string => {
        const example = exampleOf(s);
        const title = s === recommended ? W.recommended(name) : name;
        // One line of description: the option said on one person of the tree when there is one (§3).
        return `<label class="sel-opt merge-s1-scope" data-sel-form="tile" data-scope="${s}" title="${escapeHtml(example ? `${desc} ${example}` : desc)}">`
            + `<input type="radio" name="merge-scope" value="${s}"${scope === s ? ' checked' : ''}>`
            + `<span class="merge-s1-scope-text"><span class="merge-s1-scope-title">${escapeHtml(title)}</span>`
            + `<span class="merge-s1-scope-desc${example ? ' is-example' : ''}">${escapeHtml(example || desc)}</span></span></label>`;
    };
    const open = openedOf(ctx).options ?? scope !== recommended;
    let said = '';
    if (!open) {
        const [, name, desc] = all.find(([s]) => s === scope) ?? all[0];
        const text = scope === 'a' && !share ? W.recA(c.targetName) : `${name}. ${desc}`;
        const example = exampleOf(scope);
        said = `<p class="merge-s1-desc" id="merge-s1-said">${escapeHtml(text)}</p>${example ? `<p class="merge-s1-example">${escapeHtml(example)}</p>` : ''}`;
    }
    // A reply to a share of unknown protection (spec 179 K5.3): how its protected-looking people merge, in place of the counts.
    const unknown = c.source.kind === 'share' && !!env?.replyUnknownPrivacy()
        ? `<p class="merge-s1-note" id="merge-s1-share-privacy">${escapeHtml(env!.replyHasBaseline() ? strings.share.replyUnknownPrivacy : strings.share.replyNoBaseline)}</p>` : '';
    let counts = unknown;
    let loses = '';
    if (share) {
        // What the reply brings against the share (spec 179 §5).
        const s = share.summary;
        counts ||= `<p class="merge-s1-note" id="merge-s1-share">${escapeHtml(W.shareCounts(share.date, s.newPersons, s.changedPersons,
            shareKindsText(s.fieldKinds), s.toDecide, s.heldBack + s.heldHouses, W.shareHeldWhat(s.heldBack, s.heldHouses)))}</p>`;
        // a), b) and d) leave the reply's fixes of people already in the tree: said where one of them is chosen.
        if (s.changedFields > 0 && (scope === 'a' || scope === 'b' || scope === 'd')) {
            const text = scope === 'b' ? W.scopeBFills(s.changedFields, W.scopeB) : W.scopeLoses(s.changedFields, scope === 'a' ? W.scopeA : W.scopeD);
            loses = `<p class="merge-s1-warn" id="merge-s1-share-warn">${escapeHtml(text)}</p>`;
        }
    }
    const heading = c.targetTreeId ? W.existingIn(c.targetName) : W.existingWhat;
    const more = `<button type="button" class="link-button merge-s1-more" data-s1="more" aria-expanded="${open}">${escapeHtml(open ? W.lessOptions : W.moreOptions)}</button>`;
    const tiles = open ? `<div class="merge-s1-scopes" role="radiogroup" aria-labelledby="merge-s1-scope-h">${all.map(tile).join('')}</div>` : '';
    const prefilled = c.prefilledFrom ? `<p class="merge-s1-note merge-s1-prefilled">${escapeHtml(W.prefilledFrom(c.prefilledFrom))}</p>` : '';
    return `<h4 class="merge-s1-h" id="merge-s1-scope-h">${escapeHtml(heading)}</h4>${said}${tiles}${counts}${loses}${prefilled}${open ? ways : ''}${more}`;
}

/** Which tree changes and which stays, with Swap for two trees (§4). */
function routeOf(ctx: StepContext, env: Step1Env): string {
    const c = ctx.choices;
    const target = env.targets().find(r => r.treeId === c.targetTreeId && !r.block);
    if (!target) return '';
    return routeHtml({
        from: { name: c.source.label, persons: c.source.persons, file: !isTreeSource(c.source) },
        to: { name: target.name, persons: target.persons },
        does: c.mode === 'compare' ? 'compares' : c.scope === 'd' ? 'fills' : 'adds',
        ...(env.sourceTree() ? { swap: { blocked: env.swapBlocked() } } : {}),
    });
}

/** The right column: what to do with the import. */
function whatHtml(ctx: StepContext, env: Step1Env | undefined, json: boolean): string {
    const W = strings.mergeWizard;
    const c = ctx.choices;
    if (c.source.persons === 0) {
        return `<section class="merge-s1-what"><p class="merge-s1-empty">${escapeHtml(W.emptySource(isTreeSource(c.source)))}</p></section>`;
    }
    const mode = modeOf(c);
    const all: Array<[StepMode, string]> = [['add', W.modeAdd], ['compare', W.optCompare], ['new', W.optNewTree]];
    if (json) all.push(['json', W.modeJson]);
    const ways = `<div class="merge-s1-ways">${all.filter(([m]) => m !== mode).map(([m, label]) =>
        `<button type="button" class="link-button" data-mode="${m}">${escapeHtml(label)}</button>`).join('')}</div>`;
    const mark = env?.protectedImport() ?? null;
    const stem = c.source.label.replace(/\.(ged|gedcom|json)$/i, '');
    const desc = mode === 'new' ? W.modeNewDesc(mark ? strings.privacy.protectedCopyName(stem) : stem, c.source.persons)
        : mode === 'json' ? W.modeJsonDesc : mode === 'compare' ? W.modeCompareDesc : '';
    const said = desc ? `<p class="merge-s1-desc">${escapeHtml(desc)}</p>${ways}` : '';
    if (mode === 'new' || mode === 'json') {
        return `<section class="merge-s1-what">${said}${env && mode === 'new' ? researchHtml(env, null) : ''}</section>`;
    }
    const repeat = env?.repeat() ?? '';
    return `<section class="merge-s1-what">
            ${env ? routeOf(ctx, env) : ''}${said}
            ${mark ? protectedImportLineHtml(mark, { merge: true, id: 'merge-s1-protected-merge' }) : ''}
            ${env ? targetsHtml(ctx, env) : ''}
            ${repeat ? `<p class="merge-s1-note">${escapeHtml(repeat)}</p>` : ''}
            ${scopeHtml(ctx, env, mode === 'add' ? ways : '')}
        </section>`;
}

/** "Show all": every kind of line not taken over, the rows wrapping (3e). */
function showNotTaken(env: Step1Env): void {
    const dialog = document.getElementById('merge-not-taken-modal');
    const list = document.getElementById('merge-not-taken-list');
    if (!dialog || !list) return;
    list.replaceChildren(...env.notTaken().filter(d => d.count > 0).map(d => {
        const li = document.createElement('li');
        const tag = document.createElement('b');
        tag.textContent = d.tag;
        const count = document.createElement('span');
        count.className = 'merge-not-taken-count';
        count.textContent = `${d.count.toLocaleString()}×`;
        const text = document.createElement('span');
        text.className = 'merge-not-taken-text';
        text.textContent = [d.label ?? '', d.example].filter(Boolean).join(' · ');
        li.append(tag, count, text);
        return li;
    }));
    dialog.classList.add('active');
    dialog.querySelector<HTMLElement>('.close-btn')?.focus();
}

/** Closes "Show all" when open (Escape, ×): true when it was. */
export function closeNotTaken(): boolean {
    const dialog = document.getElementById('merge-not-taken-modal');
    if (!dialog?.classList.contains('active')) return false;
    dialog.classList.remove('active');
    document.querySelector<HTMLElement>('#merge-step-body [data-s1="not-taken-all"]')?.focus();
    return true;
}

/**
 * The control that has the focus inside the step, as a selector that finds
 * the same control after the step is drawn again (a choice redraws it, and
 * a keyboard user must not be thrown out to the page).
 */
function focusedKey(host: HTMLElement): string | null {
    const el = typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null;
    if (!el || !host.contains(el)) return null;
    const quote = (v: string): string => `"${v.replace(/["\\]/g, '\\$&')}"`;
    if (el instanceof HTMLInputElement && el.name) return `input[name=${quote(el.name)}][value=${quote(el.value)}]`;
    if (el.dataset.mode) return '.merge-s1-ways [data-mode]';
    if (el.dataset.s1) return `[data-s1=${quote(el.dataset.s1)}]`;
    if (el.classList.contains('merge-s1-sumline')) return '.merge-s1-sumline';
    return null;
}

export function renderStep1(host: HTMLElement, ctx: StepContext): void {
    const env = ctx.step1;
    const summary = env?.gedcomSummary() ?? null;
    const focused = focusedKey(host);
    host.innerHTML = `<div class="merge-step1" data-way="${modeOf(ctx.choices)}">${sourceHtml(ctx, env, !!summary)}${whatHtml(ctx, env, ctx.choices.source.kind === 'ged' && !!summary)}</div>`;

    const lines = notTakenHtml(env);
    const slot = host.querySelector('.merge-s1-summary');
    if (summary && slot) {
        summary.querySelector('.merge-not-taken')?.remove();
        slot.appendChild(summary);
        if (lines) {
            // The line of what the tree does not take over, above today's lines about the people.
            const box = document.createElement('div');
            box.innerHTML = lines;
            const el = box.firstElementChild!;
            const detail = summary.querySelector('#gedcom-stat-detail');
            if (detail) summary.insertBefore(el, detail); else summary.appendChild(el);
        }
    } else if (lines) {
        host.querySelector('.merge-s1-srcbody')?.insertAdjacentHTML('beforeend', lines);
    }

    host.querySelector<HTMLButtonElement>('.merge-s1-sumline')?.addEventListener('click', e => {
        const b = e.currentTarget as HTMLButtonElement;
        const open = b.closest('.merge-s1-src')?.classList.toggle('is-open') ?? false;
        b.setAttribute('aria-expanded', String(open));
    });
    host.querySelectorAll<HTMLButtonElement>('.merge-s1-ways [data-mode]').forEach(b => b.addEventListener('click', () => {
        const mode = b.dataset.mode as StepMode;
        if (mode === modeOf(ctx.choices)) return;
        if (env) env.setMode(mode);
        else if (mode !== 'json') ctx.update({ mode, json: false });
    }));
    // The followed tree's tile is no dead end: pressed, it offers to turn following off and merge there.
    host.querySelectorAll<HTMLElement>('.merge-s1-target[data-block="live"]').forEach(t => t.addEventListener('click', e => {
        e.preventDefault();
        if (env && t.dataset.tree) env.endFollowAsk(t.dataset.tree as TreeId);
    }));
    host.querySelectorAll<HTMLInputElement>('input[name="merge-target"]').forEach(i => i.addEventListener('change', () => {
        if (i.checked && env) env.selectTarget(i.value as TreeId);
    }));
    host.querySelectorAll<HTMLInputElement>('input[name="merge-scope"]').forEach(i => i.addEventListener('change', () => {
        if (!i.checked) return;
        const scope = i.value as PlanScope;
        ctx.update({ scope, rules: rulesForScope(ctx.choices.rules, ctx.choices.scope, scope) });
    }));
    host.querySelector('.merge-step1')?.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-s1]');
        if (!b || b.getAttribute('aria-disabled') === 'true') return;
        switch (b.dataset.s1) {
            case 'not-taken-all': if (env) showNotTaken(env); break;
            case 'not-taken-save': env?.saveNotTaken(); break;
            case 'swap': env?.swap(); break;
            case 'unlock': env?.unlock(); break;
            case 'end-follow': env?.endFollow(); break;
            case 'more':
                openedOf(ctx).options = b.getAttribute('aria-expanded') !== 'true';
                renderStep1(host, ctx);
                break;
            case 'trees':
                openedOf(ctx).trees = true;
                renderStep1(host, ctx);
                (host.querySelector<HTMLElement>('input[name="merge-target"]:checked') ?? host.querySelector<HTMLElement>('input[name="merge-target"]:enabled'))?.focus({ preventScroll: true });
                break;
        }
    });
    if (focused) host.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true });
}
