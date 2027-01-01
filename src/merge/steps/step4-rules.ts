/**
 * Step 4 – What applies (spec 134 §7, spec 204 §7). The conflicts of
 * relations as questions with the names of both trees, several of one kind
 * answered at once with exceptions; then one sentence on the other details
 * (which tree applies, an example) and the details a bulk rule never
 * overwrites. The rules themselves wait behind one link: for the whole merge
 * as five tiles, by kind of detail and by person (with where each result
 * comes from; a value chosen by a click). Scopes a) and b) have no rules:
 * the questions and the sentence, or why there is nothing to decide (7e).
 * The rules and choices live in WizardChoices (rules, relations); the plan
 * (plan-rules.ts) works out what they do.
 */

import { strings } from '../../strings.js';
import type { StepContext } from './context.js';
import { escapeHtml } from './context.js';
import type { MatchDecision, MergeState } from '../types.js';
import { endsOfPlan } from '../plan.js';
import type { FieldKind, MergePlan, PlanRules, PlanSource, RuleChoice, RuleSource } from '../plan.js';
import {
    FIELD_KINDS, afterText, mergeDifferences, relationConflicts, relationRows, resolveField, ruleCounts, samePersonOf, sinceShare,
    type FieldDifference, type Protection, type RelChoice, type RelConflict, type RuleExample,
} from '../plan-rules.js';
import { step4Need } from '../wizard-steps.js';
import { isTreeSource, sourceBy, sourceFrom, sourceName } from '../wizard-text.js';
import type { PartnershipStatus, Person, PersonId } from '../../types.js';
import { shownName } from '../../person-name.js';
import { formatFlexDate, yearOf } from '../../dates.js';
import { yearsText } from './step3-model.js';
import { reliabilityHtml } from '../../ui/fact-status.js';
import { isGender } from '../../model-values.js';
import { pendingImageOf } from '../../research-image-refs.js';
import { imgStateOf, smallPortraitHtml, type ImgState, shownPhoto } from '../../ui/image-slot.js';
import { personPhotoKey } from '../../ui/person-photo-model.js';
import { personInitials } from '../../initials.js';
import { imageLoads } from '../../image-loads.js';
import { imgSrcAttr } from '../../image-src.js';
import { poolKeyOf } from '../../image-ref.js';

const RULES: readonly RuleChoice[] = ['mine', 'import', 'both', 'precise', 'each'];
/** How many persons "By person" draws before "Show n more". */
const PAGE = 40;

type Tab = 'kinds' | 'persons';

interface View {
    tab: Tab;
    exceptions: boolean;
    query: string;
    shown: number;
    diffsOpen: boolean;
    /** The rules by kind of detail and by person are open. */
    rulesOpen: boolean;
    /** The kinds of questions whose every row is shown (the rest shows the first and the exceptions). */
    relOpen: Set<string>;
    relQuery: string;
}

/** The view of one comparison (the plan is built anew at every change). */
const views = new WeakMap<MergeState, View>();

function viewOf(ctx: StepContext): View {
    let v = views.get(ctx.state);
    if (!v) {
        // Rules set before (a merge left open, a saved rule) are seen at once.
        const rules = rulesOf(ctx);
        const plain = rules.all === (ctx.choices.scope === 's' ? 'precise' : 'mine')
            && ![rules.kind, rules.person, rules.value].some(x => x && Object.keys(x).length);
        v = { tab: 'kinds', exceptions: false, query: '', shown: PAGE, diffsOpen: false, rulesOpen: !plain, relOpen: new Set(), relQuery: '' };
        views.set(ctx.state, v);
    }
    return v;
}

// ==================== TEXTS ====================

/** A rule by its name; the import's side by the name of its tree or file. */
export function ruleName(c: RuleChoice, source: PlanSource): string {
    const W = strings.mergeWizard;
    return { mine: W.rMine, import: W.rImportNamed(isTreeSource(source), source.label), both: W.rBoth, precise: W.rPrecise, each: W.rEach }[c];
}

function kindName(k: FieldKind): string {
    return strings.mergeWizard.kinds[FIELD_KINDS.indexOf(k)] ?? k;
}

function fieldLabel(field: string): string {
    if (field === 'marriage') return kindName('marriage');
    return (strings.mergeWizard.fieldNames as Record<string, string>)[field] ?? field;
}

function nameOf(p: Person | undefined): string {
    return p ? shownName(p, '?') : '?';
}

/** A value of a detail as it reads (a date in words, the sex by its name, a long note cut). */
function valueText(field: string, v: string): string {
    if (!v) return '—';
    if (field.endsWith('Date')) return formatFlexDate(v) || v;
    if (field === 'gender') return isGender(v) ? strings.gender[v] : v;
    if (field === 'notes') return v.length > 80 ? `${v.slice(0, 79)}…` : v;
    return v;
}

/** Where a result comes from ("whole merge: My tree wins", "Places: The import wins", …). */
export function sourceText(s: RuleSource, kind: FieldKind, source: PlanSource): string {
    const W = strings.mergeWizard;
    switch (s.level) {
        case 'value': return W.fromValue;
        case 'person': return W.fromPerson(ruleName(s.choice, source));
        case 'kind': return W.fromKind(kindName(kind), ruleName(s.choice, source));
        default: return W.fromAll(ruleName(s.choice, source));
    }
}

/** The pill of a protected value (the marks of reliability: Proven, Confirmed; the research's in words). */
function protectionMark(p: Protection): string {
    if (p === 'proven') return reliabilityHtml({ step: 'proven', dots: 1 }, strings.reliability.proven, { inert: true });
    if (p === 'human') return reliabilityHtml({ step: 'human' }, strings.reliability.titleHuman, { inert: true });
    return `<span class="merge-s4-research">${escapeHtml(strings.mergeWizard.protResearch)}</span>`;
}

/** A tile's example on one person ("Josef Modřín, Born: 1871 → 1872"). */
function exampleText(state: MergeState, ex: RuleExample | null): string {
    if (!ex) return '';
    const W = strings.mergeWizard;
    const p = nameOf(state.existingData.persons[ex.person]);
    const f = fieldLabel(ex.field);
    const a = valueText(ex.field, ex.before);
    const b = valueText(ex.field, afterText(ex.field, ex.before, ex.after));
    if (ex.result === 'import') return W.exChange(p, f, a, b);
    if (ex.result === 'both') return W.exSide(p, f, b);
    if (ex.result === 'walk') return '';
    return W.exStays(p, f, a);
}

/** A portrait of a "photo against photo" difference (moved here from the old conflict dialog). */
export function conflictPhotoHtml(v: string | undefined, initials: string, state: ImgState): string {
    const pending = state === 'loading' || state === 'refresh' || state === 'failed';
    const standIn = v ? pendingImageOf(v) : null;
    if (pending || (standIn && !imageLoads.thumbOfSha(standIn.sha))) {
        const shown = pending ? state : imageLoads.stateOfSha(standIn!.sha)?.state === 'pending' ? 'loading' : 'failed';
        return smallPortraitHtml('conflict-photo', v, initials, shown, strings.photos.failed) || '—';
    }
    // A data URL, or a pooled image's reference (put in by the image hydrator).
    if (v && (v.startsWith('data:') || poolKeyOf(v))) {
        return `<img class="conflict-photo" ${imgSrcAttr(v)} alt="${escapeHtml(strings.labels.photo)}">`;
    }
    return '—';
}

// ==================== DATA ====================

function rulesOf(ctx: StepContext): PlanRules {
    return ctx.choices.rules ?? { all: 'mine' };
}

/** The plan's conflicts of relations with what each is about, and the choice that holds. */
function planRelations(plan: MergePlan, state: MergeState): Array<{ c: RelConflict; choice: RelChoice }> {
    const chosen = new Map<string, RelChoice>();
    for (const i of plan.items) if (i.kind === 'relation') chosen.set(i.key, i.choice);
    if (!chosen.size) return [];
    state = sinceShare(state, plan.scope);
    return relationConflicts(state, endsOfPlan(plan, state), plan.scope === 'c' || plan.scope === 'd' || plan.scope === 's')
        .filter(c => chosen.has(c.key)).map(c => ({ c, choice: chosen.get(c.key)! }));
}

/** A difference is an exception when a narrower rule than the whole merge's decides it, or it is protected from it. */
function isException(d: FieldDifference, rules: PlanRules): boolean {
    const r = resolveField(d, rules);
    return r.source.level !== 'all' || !!r.held;
}

// ==================== RENDER ====================

export function renderStep4(host: HTMLElement, ctx: StepContext): void {
    const plan = ctx.plan;
    if (!plan) {
        host.innerHTML = '';
        return;
    }
    const v = viewOf(ctx);
    const focusKey = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-fk]')?.dataset.fk;
    const scroll = host.querySelector<HTMLElement>('.merge-s4-panel')?.scrollTop ?? 0;
    const need = step4Need(plan);
    const rels = planRelations(plan, ctx.state);
    let html: string;
    // Unknown parents replaced by real ones ask nothing, but opened from the summary they can be kept.
    if (need === 'skip' && !rels.length) html = skippedHtml(ctx, v);
    else if (need !== 'full') {
        const diffs = mergeDifferences(ctx.state, ctx.choices.scope).filter(d => d.field !== 'marriage');
        html = `<div class="merge-s4 is-rels-only">${relationsHtml(ctx, v, rels)}${joinedSameHtml(ctx)}`
            + `${diffs.length ? `<div class="merge-s4-default"><p class="merge-s4-line">${escapeHtml(defaultLine(ctx, diffs, { all: 'mine' }))}</p></div>` : ''}</div>`;
    } else html = fullHtml(ctx, v, rels);
    host.innerHTML = html;
    wire(host, ctx, v);
    const panel = host.querySelector<HTMLElement>('.merge-s4-panel');
    if (panel) panel.scrollTop = scroll;
    if (focusKey) host.querySelector<HTMLElement>(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

function scopeLabel(plan: MergePlan): string {
    const W = strings.mergeWizard;
    return plan.scope === 'b' ? W.scopeB : W.scopeA;
}

/** 7e: the step is skipped by the scope; the differences can be read. */
function skippedHtml(ctx: StepContext, v: View): string {
    const W = strings.mergeWizard;
    const diffs = mergeDifferences(ctx.state, ctx.choices.scope);
    const list = v.diffsOpen ? `<ul class="merge-s4-diffs">${diffs.map(d =>
        `<li><span class="merge-s4-pname">${escapeHtml(nameOf(ctx.state.existingData.persons[d.person]))}</span>, ${escapeHtml(fieldLabel(d.field))}: `
        + `<span class="tnum">${escapeHtml(valueText(d.field, d.before))} → ${escapeHtml(valueText(d.field, afterText(d.field, d.before, d.after)))}</span></li>`).join('')}</ul>` : '';
    // "Same person" here resolved the conflicts of relations: said so, not "skipped" and "there are none".
    const joined = joinedSameHtml(ctx);
    return `<div class="merge-s4 is-skipped"><h4 class="merge-s4-skip-t">${escapeHtml(joined ? W.s4ResolvedTitle : W.s4SkippedTitle)}</h4>`
        + `<p class="merge-s4-note">${escapeHtml(W.step4Skipped(scopeLabel(ctx.plan!), diffs.length))}`
        + (diffs.length && !v.diffsOpen ? ` <button type="button" class="link-button merge-s4-showdiffs" data-fk="showdiffs">${escapeHtml(W.showDiffs)}</button>` : '')
        + `</p>${list}${joined ? '' : `<p class="merge-s4-note">${escapeHtml(W.noRelConf)}</p>`}${joined}</div>`;
}

function fullHtml(ctx: StepContext, v: View, rels: Array<{ c: RelConflict; choice: RelChoice }>): string {
    const W = strings.mergeWizard;
    const { state } = ctx;
    const rules = rulesOf(ctx);
    const counts = ruleCounts(state, rules, ctx.choices.scope);
    const all = mergeDifferences(state, ctx.choices.scope);
    const diffs = all.filter(d => d.field !== 'marriage');
    const persons = personsOf(diffs);
    const tile = (c: RuleChoice): string => {
        const t = counts.tiles[c];
        const n = c === 'mine' ? `${W.rDefault} · ${W.rStays(t.stays)}`
            : c === 'import' || c === 'precise' ? W.rChanges(t.changes, t.protected)
            : c === 'both' ? W.rSide(t.side) : W.rWalk(t.walk);
        const ex = exampleText(state, t.example);
        return `<button type="button" class="sel-opt merge-s4-tile" data-sel-form="tile" role="radio" aria-checked="${rules.all === c}" data-rule="${c}" data-fk="rule-${c}">`
            + `<span class="merge-s4-tile-t">${escapeHtml(ruleName(c, ctx.choices.source))}</span><span class="merge-s4-tile-n">${escapeHtml(n)}</span>`
            + (ex ? `<span class="merge-s4-tile-ex">${escapeHtml(ex)}</span>` : '') + '</button>';
    };
    const marks = [...new Set(all.flatMap(d => d.protection ? [d.protection] : []))];
    const prot = counts.protected > 0
        ? `<p class="merge-s4-prot"><span>${escapeHtml(W.protectedLine(counts.protected))}</span> ${marks.map(protectionMark).join(' ')} `
            + `<button type="button" class="link-button merge-s4-protshow" data-fk="protshow">${escapeHtml(W.s4Show)}</button></p>` : '';
    const tab = (t: Tab, label: string, n?: number): string =>
        `<button type="button" class="merge-tab sel-tab" role="tab" data-sel-dir="down" data-tab="${t}" id="merge-s4-tab-${t}" aria-controls="merge-s4-${t}" aria-selected="${v.tab === t}" tabindex="${v.tab === t ? 0 : -1}" data-fk="tab-${t}">`
        + `<span class="merge-tab-label">${escapeHtml(label)}</span>${n !== undefined ? ` <span class="cnt">${n.toLocaleString()}</span>` : ''}</button>`;
    const panel = v.tab === 'kinds' ? kindsHtml(counts.byKind, rules, ctx.choices.source) : personsHtml(ctx, v, diffs, persons, rules);
    const rulesHtml = v.rulesOpen
        ? `<div class="merge-s4-rules" id="merge-s4-rules">`
            + `<div class="merge-s4-head"><span class="merge-s4-h" id="merge-s4-all-l">${escapeHtml(W.ruleAll)}</span><span class="merge-s4-order">${escapeHtml(W.ruleOrder)}</span></div>`
            + `<div class="merge-s4-tiles" role="radiogroup" aria-labelledby="merge-s4-all-l">${RULES.map(tile).join('')}</div>`
            + `<div class="merge-s4-bar"><div class="merge-s4-tabs" role="tablist">${tab('kinds', W.byKind)}${tab('persons', W.byPerson, persons.length)}</div>`
            + `<input type="search" class="merge-s4-search" placeholder="${escapeHtml(W.s4Search)}" aria-label="${escapeHtml(W.s4Search)}" value="${escapeHtml(v.query)}" data-fk="search"></div>`
            + `<div class="merge-s4-panel" role="tabpanel" id="merge-s4-${v.tab}" aria-labelledby="merge-s4-tab-${v.tab}">${panel}</div></div>` : '';
    return `<div class="merge-s4">${relationsHtml(ctx, v, rels)}${joinedSameHtml(ctx)}`
        + `<div class="merge-s4-default"><p class="merge-s4-line">${escapeHtml(defaultLine(ctx, diffs, rules))}</p>`
        + prot
        // A reply to a share (spec 179 §5): what its default does, and that a detail the tree has a reason for waits here.
        + (ctx.choices.scope === 's' ? `<p class="merge-s4-note" id="merge-s4-share-note">${escapeHtml(W.shareRuleNote)}</p>` : '')
        + `<button type="button" class="link-button merge-s4-rulesmore" aria-expanded="${v.rulesOpen}"${v.rulesOpen ? ' aria-controls="merge-s4-rules"' : ''} data-fk="rulesmore">${escapeHtml(W.rulesMore)}</button></div>`
        + `${rulesHtml}</div>`;
}

/** What happens with the details that differ, in one sentence with an example (nothing differing: that). */
function defaultLine(ctx: StepContext, diffs: readonly FieldDifference[], rules: PlanRules): string {
    const W = strings.mergeWizard;
    if (!diffs.length) return W.s4NoDiffs;
    const ex = exampleText(ctx.state, ruleCounts(ctx.state, rules, ctx.choices.scope).tiles[rules.all].example);
    if (rules.all === 'mine') return W.ruleDefaultLine(ctx.choices.targetName, ex);
    return W.ruleOtherLine(ruleName(rules.all, ctx.choices.source), ex);
}

type PersonRow = { person: PersonId; source: PersonId; diffs: FieldDifference[] };

/** The tree's persons with differences, in the import's order. */
function personsOf(diffs: readonly FieldDifference[]): PersonRow[] {
    const out = new Map<PersonId, PersonRow>();
    for (const d of diffs) {
        let row = out.get(d.person);
        if (!row) { row = { person: d.person, source: d.source, diffs: [] }; out.set(d.person, row); }
        row.diffs.push(d);
    }
    return [...out.values()];
}

function ruleSelect(attrs: string, current: RuleChoice | undefined, inherit: string, label: string, source: PlanSource): string {
    return `<select class="merge-s4-select" ${attrs} aria-label="${escapeHtml(label)}">`
        + `<option value=""${current ? '' : ' selected'}>${escapeHtml(inherit)}</option>`
        + RULES.map(c => `<option value="${c}"${current === c ? ' selected' : ''}>${escapeHtml(ruleName(c, source))}</option>`).join('')
        + '</select>';
}

/** By kind of detail: nine rows with the count, where the rule comes from, and the rule. */
function kindsHtml(byKind: ReturnType<typeof ruleCounts>['byKind'], rules: PlanRules, source: PlanSource): string {
    const W = strings.mergeWizard;
    return `<div class="merge-s4-kinds">${FIELD_KINDS.map(k => {
        const own = rules.kind?.[k];
        const from = own ? `<span class="merge-s4-from is-own">${escapeHtml(W.ownRule)}</span>` : `<span class="merge-s4-from">${escapeHtml(W.fromAll(ruleName(rules.all, source)))}</span>`;
        return `<div class="merge-s4-krow" data-kind="${k}"><span class="merge-s4-kname">${escapeHtml(kindName(k))}</span>`
            + `<span class="merge-s4-kcount">${byKind[k].differences.toLocaleString()}</span>${from}`
            + ruleSelect(`data-kind="${k}" data-fk="kind-${k}"`, own, W.fromAll(ruleName(rules.all, source)), kindName(k), source) + '</div>';
    }).join('')}</div>`;
}

/** By person (7b): each person's differences, the result and where it comes from; the person's own rule. */
function personsHtml(ctx: StepContext, v: View, diffs: readonly FieldDifference[], persons: PersonRow[], rules: PlanRules): string {
    const W = strings.mergeWizard;
    const { state } = ctx;
    if (!diffs.length) return `<p class="merge-s4-note">${escapeHtml(W.s4NoDiffs)}</p>`;
    const exceptions = persons.filter(p => p.diffs.some(d => isException(d, rules)));
    const q = v.query.trim().toLocaleLowerCase();
    let shown = v.exceptions ? exceptions : persons;
    if (q) shown = shown.filter(p => nameOf(state.existingData.persons[p.person]).toLocaleLowerCase().includes(q));
    const head = `<div class="merge-s4-phead"><span class="merge-s4-pcount">${escapeHtml(W.personsWithDiffs(persons.length))}</span>`
        + `<div class="sel-seg" role="radiogroup" aria-label="${escapeHtml(W.byPerson)}">`
        + `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" aria-checked="${!v.exceptions}" data-filter="all" data-fk="f-all">${escapeHtml(W.fAllPersons)}</button>`
        + `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" aria-checked="${v.exceptions}" data-filter="exceptions" data-fk="f-exc">${escapeHtml(W.fExceptions(exceptions.length))}</button>`
        + '</div></div>';
    const cards = shown.slice(0, v.shown).map(p => personHtml(ctx, p, rules)).join('');
    const more = shown.length > v.shown
        ? `<button type="button" class="link-button merge-s4-more" data-fk="more">${escapeHtml(W.s4More(Math.min(PAGE, shown.length - v.shown)))}</button>` : '';
    return head + (shown.length ? cards : `<p class="merge-s4-note">${escapeHtml(W.s4NoHit)}</p>`) + more;
}

function personHtml(ctx: StepContext, p: PersonRow, rules: PlanRules): string {
    const W = strings.mergeWizard;
    const { state } = ctx;
    const target = ctx.choices.targetName;
    const { source } = ctx.choices;
    const tree = state.existingData.persons[p.person];
    const inc = state.incomingData.persons[p.source];
    const name = nameOf(tree);
    const rows = p.diffs.map(d => {
        const r = resolveField(d, rules);
        const key = `${d.person}|${d.field}`;
        const value = rules.value?.[key];
        const photo = d.field === 'photo';
        const mineHtml = photo
            ? conflictPhotoHtml(shownPhoto(personPhotoKey(d.person), tree?.photo), tree ? personInitials(tree.firstName, tree.lastName) : '', imgStateOf(personPhotoKey(d.person), !!tree?.photo))
            : escapeHtml(valueText(d.field, d.before)) + (d.protection ? ` ${protectionMark(d.protection)}` : '');
        const theirsHtml = photo
            ? conflictPhotoHtml(inc?.photo, inc ? personInitials(inc.firstName, inc.lastName) : '', 'none')
            : escapeHtml(valueText(d.field, d.after));
        const before = valueText(d.field, d.before);
        const after = valueText(d.field, d.after);
        let result: string;
        if (r.result === 'import') result = photo ? source.label : after;
        else if (r.result === 'both') result = photo ? W.resBothPhoto(sourceFrom(source)) : W.resBoth(before, after, source.label);
        else if (r.result === 'walk') result = '—';
        else result = photo ? target : W.resStays(before);
        const from = r.held ? W.heldBy(W.protKinds[d.protection!]) : r.result === 'walk' ? W.resWalk : sourceText(r.source, d.kind, source);
        return `<div class="merge-s4-row" data-person="${escapeHtml(d.person)}" data-field="${escapeHtml(d.field)}">`
            + `<span class="merge-s4-k">${escapeHtml(fieldLabel(d.field))}</span>`
            + `<button type="button" class="merge-s4-v" data-pick="mine" data-col="${escapeHtml(target)}" aria-pressed="${value === 'mine'}" data-fk="v-${escapeHtml(key)}-mine">${mineHtml}</button>`
            + `<button type="button" class="merge-s4-v" data-pick="import" data-col="${escapeHtml(source.label)}" aria-pressed="${value === 'import'}" data-fk="v-${escapeHtml(key)}-import">${theirsHtml}</button>`
            + `<span class="merge-s4-res"><span class="merge-s4-res-v">${escapeHtml(result)}</span>`
            + `<span class="merge-s4-res-from${r.result === 'walk' ? ' is-walk' : ''}">${escapeHtml(from)}</span></span></div>`;
    }).join('');
    const own = rules.person?.[p.person];
    const seg = ([['', W.byRules], ['mine', W.rMine], ['import', ruleName('import', source)], ['both', W.rBoth]] as const).map(([c, label]) =>
        `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" aria-checked="${(own ?? '') === c}" data-prule="${c}" data-fk="pr-${escapeHtml(p.person)}-${c || 'rules'}">${escapeHtml(label)}</button>`).join('');
    return `<section class="merge-s4-person" data-person="${escapeHtml(p.person)}" aria-label="${escapeHtml(name)}">`
        + `<div class="merge-s4-grid"><div class="merge-s4-row merge-s4-hrow" aria-hidden="true"><span class="merge-s4-pname" title="${escapeHtml(name)}">${escapeHtml(name)}</span>`
        + `<span title="${escapeHtml(target)}">${escapeHtml(target)}</span><span title="${escapeHtml(source.label)}">${escapeHtml(source.label)}</span><span>${escapeHtml(W.resultFrom)}</span></div>`
        + `<h4 class="merge-s4-pname merge-s4-ptitle">${escapeHtml(name)}</h4>${rows}</div>`
        + `<div class="merge-s4-pwhole"><span class="merge-s4-pwhole-l">${escapeHtml(W.personWhole(name))}</span>`
        + `<div class="sel-seg" role="radiogroup" aria-label="${escapeHtml(W.personWhole(name))}">${seg}</div></div></section>`;
}

/** The names (or the marriage's details) on one side of a conflict of relations. */
function relSide(ctx: StepContext, c: RelConflict, side: 'mine' | 'theirs'): string {
    const W = strings.mergeWizard;
    const { state } = ctx;
    const tree = (id: PersonId): string => nameOf(state.existingData.persons[id]);
    const src = (id: PersonId): string => nameOf(state.incomingData.persons[id]);
    if (c.kind === 'loop') {
        return side === 'mine' ? W.loopMine(tree(c.mine[0]), tree(c.person)) : W.loopTheirs(src(c.theirs[0]), tree(c.person));
    }
    if (c.kind === 'marriage') {
        const status = (v: string): string => v in strings.partnershipStatus ? strings.partnershipStatus[v as PartnershipStatus] : v;
        return c.fields.map(f => {
            const v = side === 'mine' ? f.mine : f.theirs;
            const shown = f.field === 'status' ? status(v) : f.field === 'startDate' || f.field === 'endDate' ? formatFlexDate(v) || v : v;
            return `${strings.merge.partnershipFields[f.field]}: ${shown || '—'}`;
        }).join(', ');
    }
    // Each person with the years, an import's person new to the tree marked so:
    // two sides with the same names stay told apart (a third parent of the same name).
    const withYears = (p: Person | undefined, isNew: boolean): string => {
        const years = p ? yearsText({ born: yearOf(p.birthDate), died: yearOf(p.deathDate) }) : '';
        const extra = [years, isNew ? W.pickNew : ''].filter(Boolean).join(', ');
        return extra ? `${nameOf(p)} (${extra})` : nameOf(p);
    };
    const names = side === 'mine'
        ? c.mine.map(id => withYears(state.existingData.persons[id], false))
        : c.theirs.map((id, i) => withYears(state.incomingData.persons[id], c.theirsAt[i] === null));
    return W.relJoin(names) || '—';
}

/** How many children's names a question about one couple's children says before "+n" (K10.8). */
const ROW_NAMES = 3;
/** So many questions of one kind are all shown; of more, the first and the exceptions. */
const REL_SHOWN = 3;
/** So many shown questions of one kind get a search. */
const REL_SEARCH = 10;

type RelItem = { c: RelConflict; choice: RelChoice };
/** What a question asks: who the parents are (other or third ones alike), unknown parents, the partner, the marriage, a loop. */
type RelAsk = 'parents' | 'unknown' | 'partner' | 'marriage' | 'loop';

function askOf(c: RelConflict): RelAsk {
    return c.kind === 'third-parent' ? 'parents' : c.kind === 'unknown-parents' ? 'unknown' : c.kind;
}

/** The one choice of a row (the children of one couple), null when they differ. */
function rowChoice(row: readonly RelItem[]): RelChoice | null {
    return row.every(r => r.choice === row[0].choice) ? row[0].choice : null;
}

/** What most of the rows chose, the tree's own by a tie: what "The same for all" shows; the others are exceptions. */
function commonChoice(rows: readonly RelItem[][]): RelChoice {
    const n = { mine: 0, import: 0, both: 0 };
    for (const r of rows) { const c = rowChoice(r); if (c) n[c]++; }
    return n.import > n.mine && n.import >= n.both ? 'import' : n.both > n.mine ? 'both' : 'mine';
}

function relNames(state: MergeState, c: RelConflict): string {
    const tree = (id: PersonId): string => nameOf(state.existingData.persons[id]);
    return c.kind === 'loop' ? `${tree(c.mine[0])} ↔ ${tree(c.person)}` : tree(c.person);
}

/** The decided conflicts of relations `keys` for the summary: whose they are and what applies. */
export function relationRowsOf(ctx: StepContext, keys: readonly string[]): Array<{ name: string; years: string; text: string; living: boolean }> {
    if (!keys.length || !ctx.plan) return [];
    const want = new Set(keys);
    const W = strings.mergeWizard;
    return planRelations(ctx.plan, ctx.state).filter(r => want.has(r.c.key)).map(({ c, choice }) => ({
        name: relNames(ctx.state, c), years: '', living: false,
        text: c.kind === 'loop' ? relSide(ctx, c, 'mine')
            : choice === 'both' ? W.relBoth(c.kind === 'partner')
            : choice === 'mine' ? W.relOption(relSide(ctx, c, 'mine'), W.colTree(ctx.choices.targetName))
            : W.relOption(relSide(ctx, c, 'theirs'), sourceName(ctx.choices.source)),
    }));
}

/** The question of a row: "Who are the parents of …?". */
function relQuestion(ask: RelAsk, names: string, n: number): string {
    const W = strings.mergeWizard;
    return ask === 'partner' ? W.relQPartner(names) : ask === 'marriage' ? W.relQMarriage(names) : ask === 'loop' ? names : W.relQParents(names, n);
}

function keepUnknown(c: RelConflict): string {
    return strings.mergeWizard.relKeepUnknown(c.mine.length === (c.fill?.fills.length ?? 0));
}

/**
 * One question (§7): the choices in full words, each with its tree. The
 * children of one couple whose parents conflict the same way share it,
 * decided once (K10.8). A third parent or a second partner new to the tree,
 * with one person of the tree on the other side, also offers Same person:
 * the two are joined as a decision of step 2 (K10.7). A loop asks nothing.
 */
function relRowHtml(ctx: StepContext, row: readonly RelItem[], common: RelChoice | null): string {
    const W = strings.mergeWizard;
    const { state } = ctx;
    const { c } = row[0];
    const ask = askOf(c);
    const all = row.map(r => relNames(state, r.c));
    const names = all.length > ROW_NAMES ? `${all.slice(0, ROW_NAMES).join(', ')} +${all.length - ROW_NAMES}` : all.join(', ');
    const question = relQuestion(ask, names, all.length);
    const fk = escapeHtml(c.key);
    const head = `<h4 class="merge-s4-q"${all.length > ROW_NAMES ? ` title="${escapeHtml(all.join(', '))}"` : ''}>${escapeHtml(question)}</h4>`;
    const open = `<div class="merge-s4-rel" data-rel-kind="${c.kind}" data-key="${fk}"${row.length > 1 ? ` data-count="${row.length}"` : ''}>${head}`;
    if (ask === 'loop') {
        return `${open}<p class="merge-s4-note">${escapeHtml(relSide(ctx, c, 'mine'))}. <span class="merge-s4-loop">${escapeHtml(W.loopNever)}</span></p></div>`;
    }
    const choice = rowChoice(row);
    const target = W.colTree(ctx.choices.targetName);
    const text: Record<RelChoice, string> = {
        mine: ask === 'unknown' ? keepUnknown(c) : W.relOption(relSide(ctx, c, 'mine'), target),
        import: W.relOption(relSide(ctx, c, 'theirs'), sourceName(ctx.choices.source)),
        both: W.relBoth(ask === 'partner'),
    };
    const ends = ctx.plan ? endsOfPlan(ctx.plan, state) : null;
    const same = ends ? samePersonOf(state, c, ends) : null;
    const opt = (checked: boolean, attrs: string, label: string): string =>
        `<button type="button" class="sel-opt merge-s4-opt" data-sel-form="tile" role="radio" aria-checked="${checked}" ${attrs}><span class="merge-s4-dot" aria-hidden="true"></span><span>${escapeHtml(label)}</span></button>`;
    const keys = escapeHtml(row.map(r => r.c.key).join(' '));
    const options = c.options.map(o => opt(choice === o, `data-rel="${keys}" data-choice="${o}" data-fk="rel-${fk}-${o}"`, text[o])).join('')
        + (same ? opt(false, `data-same="${escapeHtml(same.source)}" data-same-to="${escapeHtml(same.tree)}" data-fk="same-${escapeHtml(same.source)}"`,
            W.relSame(nameOf(state.incomingData.persons[same.source]), nameOf(state.existingData.persons[same.tree]))) : '');
    const exception = common && choice && choice !== common
        ? `<p class="merge-s4-exc">${escapeHtml(W.relException(choice === 'both' ? W.both : ask === 'unknown' && choice === 'mine' ? keepUnknown(c) : choice === 'mine' ? W.relByTree(ctx.choices.targetName) : sourceBy(ctx.choices.source)))}</p>` : '';
    return `${open}<div class="merge-s4-opts" role="radiogroup" aria-label="${escapeHtml(question)}">${options}</div>${exception}</div>`;
}

/** The questions about relations, by what they ask; two and more of one kind get one answer for all, the rows below are its exceptions. */
function relationsHtml(ctx: StepContext, v: View, rels: readonly RelItem[]): string {
    const W = strings.mergeWizard;
    const groups = new Map<RelAsk, RelItem[][]>();
    for (const row of relationRows(rels)) {
        const ask = askOf(row[0].c);
        groups.set(ask, [...(groups.get(ask) ?? []), [...row]]);
    }
    if (!groups.size) return '';
    const html = [...groups].map(([ask, rows]) => {
        if (ask === 'loop' || rows.length < 2) return rows.map(r => relRowHtml(ctx, r, null)).join('');
        const common = commonChoice(rows);
        const label = `${W.relAsk[ask]} ${W.relAllSame(rows.flat().length)}`;
        const bulk = (['import', 'mine'] as const).map(o => `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" aria-checked="${common === o}" data-rel-all="${ask}" data-choice="${o}" data-fk="all-${ask}-${o}">`
            + `${escapeHtml(o === 'import' ? sourceBy(ctx.choices.source) : ask === 'unknown' ? keepUnknown(rows[0][0].c) : W.relByTree(ctx.choices.targetName))}</button>`).join('');
        const open = rows.length <= REL_SHOWN || v.relOpen.has(ask);
        const q = v.relQuery.trim().toLocaleLowerCase();
        const search = open && rows.length > REL_SEARCH;
        const exceptions = rows.filter(r => rowChoice(r) !== common);
        const shown = !open ? (exceptions.length ? exceptions : rows.slice(0, 1))
            : search && q ? rows.filter(r => r.some(x => relNames(ctx.state, x.c).toLocaleLowerCase().includes(q))) : rows;
        const rest = open ? 0 : rows.flat().length - shown.flat().length;
        return `<div class="merge-s4-relgroup" data-ask="${ask}"><div class="merge-s4-all"><span class="merge-s4-q">${escapeHtml(label)}</span>`
            + `<div class="sel-seg" role="radiogroup" aria-label="${escapeHtml(label)}">${bulk}</div></div>`
            + `<p class="merge-s4-note">${escapeHtml(W.relExceptions)}</p>`
            + (search ? `<input type="search" class="merge-s4-search merge-s4-relsearch" placeholder="${escapeHtml(W.s4Search)}" aria-label="${escapeHtml(W.s4Search)}" value="${escapeHtml(v.relQuery)}" data-fk="relsearch">` : '')
            + (shown.length ? shown.map(r => relRowHtml(ctx, r, common)).join('') : `<p class="merge-s4-note">${escapeHtml(W.s4NoHit)}</p>`)
            + (rest ? `<button type="button" class="link-button merge-s4-relmore" data-relmore="${ask}" data-fk="relmore-${ask}">${escapeHtml(W.relMoreSame(rest))}</button>` : '') + '</div>';
    }).join('');
    return `<div class="merge-s4-rels">${html}</div>`;
}

/** The import's persons joined by Same person in this step (K10.7), each with Undo. */
function joinedSameHtml(ctx: StepContext): string {
    const W = strings.mergeWizard;
    const { state } = ctx;
    const lines: string[] = [];
    for (const [id, d] of state.decisions) {
        if (d.type !== 'manual_match' || d.via !== 'step4') continue;
        const text = W.joinedSame(nameOf(state.incomingData.persons[id]), nameOf(state.existingData.persons[d.targetId]));
        lines.push(`<li class="merge-s4-joined"><span>${escapeHtml(text)}</span> `
            + `<button type="button" class="link-button merge-s4-unsame" data-unsame="${escapeHtml(id)}" data-fk="same-${escapeHtml(id)}">${escapeHtml(W.undoSame)}</button></li>`);
    }
    return lines.length ? `<ul class="merge-s4-joinedlist">${lines.join('')}</ul>` : '';
}

/** "Same person": the import's person joined with the tree's as step 2's decision, the one it replaces kept for Undo. */
function joinSame(ctx: StepContext, source: PersonId, tree: PersonId): void {
    const was = ctx.state.decisions.get(source);
    const prev: MatchDecision | undefined = was?.type === 'manual_match' ? { type: 'manual_match', targetId: was.targetId } : was;
    ctx.step2?.decide(source, { type: 'manual_match', targetId: tree, via: 'step4', ...(prev ? { prev } : {}) });
}

/** Undo of "Same person": the decision it replaced again (none: undecided). */
function undoSame(ctx: StepContext, source: PersonId): void {
    const d = ctx.state.decisions.get(source);
    if (d?.type !== 'manual_match' || d.via !== 'step4') return;
    const prev = d.prev;
    ctx.step2?.decide(source, !prev ? null : prev.type === 'manual_match' ? prev : prev.type);
}

// ==================== EVENTS ====================

function setRules(ctx: StepContext, change: (r: PlanRules) => void): void {
    const r = rulesOf(ctx);
    const next: PlanRules = {
        all: r.all,
        ...(r.kind ? { kind: { ...r.kind } } : {}),
        ...(r.person ? { person: { ...r.person } } : {}),
        ...(r.value ? { value: { ...r.value } } : {}),
    };
    change(next);
    ctx.update({ rules: next });
}

function wire(host: HTMLElement, ctx: StepContext, v: View): void {
    const root = host.querySelector<HTMLElement>('.merge-s4');
    if (!root) return;
    root.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('button');
        if (!b) return;
        if (b.classList.contains('merge-s4-showdiffs')) { v.diffsOpen = true; renderStep4(host, ctx); return; }
        if (b.dataset.rule) { const c = b.dataset.rule as RuleChoice; setRules(ctx, r => { r.all = c; }); return; }
        if (b.dataset.tab) { v.tab = b.dataset.tab as Tab; renderStep4(host, ctx); return; }
        if (b.classList.contains('merge-s4-protshow')) { v.rulesOpen = true; v.tab = 'persons'; v.exceptions = true; v.shown = PAGE; renderStep4(host, ctx); return; }
        if (b.dataset.filter) { v.exceptions = b.dataset.filter === 'exceptions'; v.shown = PAGE; renderStep4(host, ctx); return; }
        if (b.classList.contains('merge-s4-more')) { v.shown += PAGE; renderStep4(host, ctx); return; }
        if (b.dataset.prule !== undefined) {
            const person = b.closest<HTMLElement>('.merge-s4-person')?.dataset.person;
            if (!person) return;
            const c = b.dataset.prule as RuleChoice | '';
            setRules(ctx, r => {
                if (c) r.person = { ...r.person, [person]: c };
                else if (r.person) { delete r.person[person]; if (!Object.keys(r.person).length) delete r.person; }
            });
            return;
        }
        if (b.dataset.pick) { pickValue(ctx, b); return; }
        if (b.classList.contains('merge-s4-rulesmore')) { v.rulesOpen = !v.rulesOpen; renderStep4(host, ctx); return; }
        if (b.dataset.relmore) {
            v.relOpen.add(b.dataset.relmore);
            renderStep4(host, ctx);
            host.querySelector<HTMLElement>(`[data-ask="${b.dataset.relmore}"] .merge-s4-opt`)?.focus({ preventScroll: true });
            return;
        }
        if (b.dataset.relAll) {
            // Every question of the kind the same way; a single one changed later is an exception.
            const next = { ...ctx.choices.relations };
            for (const { c } of planRelations(ctx.plan!, ctx.state)) if (askOf(c) === b.dataset.relAll) next[c.key] = b.dataset.choice as RelChoice;
            ctx.update({ relations: next });
            return;
        }
        if (b.dataset.same && b.dataset.sameTo) { joinSame(ctx, b.dataset.same as PersonId, b.dataset.sameTo as PersonId); return; }
        if (b.dataset.unsame) { undoSame(ctx, b.dataset.unsame as PersonId); return; }
        if (b.dataset.rel) {
            // One row decides every conflict it holds (the children of one couple, K10.8).
            const choice = b.dataset.choice as RelChoice;
            const next = { ...ctx.choices.relations };
            for (const key of b.dataset.rel.split(' ')) next[key] = choice;
            ctx.update({ relations: next });
        }
    });
    root.addEventListener('change', e => {
        const s = (e.target as HTMLElement).closest<HTMLSelectElement>('select[data-kind]');
        if (!s) return;
        const k = s.dataset.kind as FieldKind;
        setRules(ctx, r => {
            if (s.value) r.kind = { ...r.kind, [k]: s.value as RuleChoice };
            else if (r.kind) { delete r.kind[k]; if (!Object.keys(r.kind).length) delete r.kind; }
        });
    });
    root.querySelector<HTMLElement>('.merge-s4-tabs')?.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const order: Tab[] = ['kinds', 'persons'];
        const i = order.indexOf(v.tab);
        v.tab = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
        renderStep4(host, ctx);
        host.querySelector<HTMLElement>(`#merge-s4-tab-${v.tab}`)?.focus();
    });
    const relSearch = root.querySelector<HTMLInputElement>('.merge-s4-relsearch');
    relSearch?.addEventListener('input', () => {
        v.relQuery = relSearch.value;
        renderStep4(host, ctx);
        const again = host.querySelector<HTMLInputElement>('.merge-s4-relsearch');
        if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
    const search = root.querySelector<HTMLInputElement>('.merge-s4-bar .merge-s4-search');
    search?.addEventListener('input', () => {
        v.query = search.value;
        v.shown = PAGE;
        if (v.tab === 'kinds') v.tab = 'persons';
        renderStep4(host, ctx);
        const again = host.querySelector<HTMLInputElement>('.merge-s4-bar .merge-s4-search');
        if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
}

/** A click on a value chooses it for that one detail; a click on the chosen one gives it back to the rules. A protected value asks first (7c). */
function pickValue(ctx: StepContext, b: HTMLElement): void {
    const row = b.closest<HTMLElement>('.merge-s4-row');
    const person = row?.dataset.person as PersonId | undefined;
    const field = row?.dataset.field;
    if (!person || !field) return;
    const key = `${person}|${field}`;
    const pick = b.dataset.pick as 'mine' | 'import';
    const set = (c: RuleChoice | null): void => setRules(ctx, r => {
        if (c) r.value = { ...r.value, [key]: c };
        else if (r.value) { delete r.value[key]; if (!Object.keys(r.value).length) delete r.value; }
    });
    if (rulesOf(ctx).value?.[key] === pick) { set(null); return; }
    const d = mergeDifferences(ctx.state, ctx.choices.scope).find(x => x.person === person && x.field === field);
    if (pick === 'import' && d?.protection) { openProtected(ctx, d, () => set('import'), () => set('mine')); return; }
    set(pick);
}

// ==================== 7c: A PROTECTED VALUE CHANGED ONE BY ONE ====================

let returnFocus: HTMLElement | null = null;

function closeDialog(overlay: HTMLElement): void {
    overlay.classList.remove('active');
    overlay.remove();
    const back = returnFocus;
    returnFocus = null;
    if (back?.isConnected) back.focus();
}

function openProtected(ctx: StepContext, d: FieldDifference, use: () => void, keep: () => void): void {
    const W = strings.mergeWizard;
    const { state } = ctx;
    const tree = state.existingData.persons[d.person];
    const v = valueText(d.field, d.before);
    const w = valueText(d.field, afterText(d.field, d.before, d.after));
    const src = (tree?.sourceIds ?? []).map(id => state.existingData.sources?.[id]?.title).find(Boolean) ?? W.protMarked(W.protKinds[d.protection!]);
    const html = `<div class="modal-header"><h2 id="merge-s4-prot-t">${escapeHtml(W.protTitle)}</h2></div>`
        + `<p class="merge-s4-prot-text">${escapeHtml(W.protText(nameOf(tree), fieldLabel(d.field), v, src, w, isTreeSource(ctx.choices.source), ctx.choices.source.label))} ${protectionMark(d.protection!)}</p>`
        + `<p class="merge-s4-note">${escapeHtml(W.protAfter)}</p>`
        + `<div class="buttons"><button type="button" class="secondary" data-act="keep">${escapeHtml(W.keepV(v))}</button>`
        + `<button type="button" class="primary" data-act="use">${escapeHtml(W.useV(w))}</button></div>`;
    document.getElementById('merge-s4-prot')?.remove();
    returnFocus = document.activeElement as HTMLElement | null;
    const overlay = document.createElement('div');
    // merge-s3-dialog: above the guide and closed by Esc, like step 3's dialogs.
    overlay.className = 'modal-overlay merge-s3-dialog';
    overlay.id = 'merge-s4-prot';
    overlay.innerHTML = `<div class="modal modal--sm" role="dialog" aria-modal="true" aria-labelledby="merge-s4-prot-t" data-dialog-kind="decision">${html}</div>`;
    overlay.addEventListener('click', e => { if (e.target === overlay) closeDialog(overlay); });
    overlay.querySelector('[data-act="keep"]')!.addEventListener('click', () => { closeDialog(overlay); keep(); });
    overlay.querySelector('[data-act="use"]')!.addEventListener('click', () => { closeDialog(overlay); use(); });
    document.body.appendChild(overlay);
    overlay.classList.add('active');
    overlay.querySelector<HTMLElement>('[data-act="keep"]')?.focus();
}
