/**
 * The summary of a merge in a few sentences (spec 204 §8): what the write
 * does, and once written what it did. Every number is what really changes in
 * the tree; a sentence with nothing to say is left out. No DOM.
 *
 * `keys` names the lines of the detailed list (`planList`) a sentence stands
 * for, so it opens exactly on those; a decided conflict of relations has no
 * line there and comes as `relations`.
 */

import { strings } from '../strings.js';
import type { PersonId } from '../types.js';
import { isGender } from '../model-values.js';
import { changesValue, planCounts, planOwnTrees, type MergePlan, type PlanItem } from './plan.js';
import { coupleName, displayName } from './plan-select.js';
import type { PlanGroupKey } from './steps/step5-plan.js';
import type { MergeState } from './types.js';
import type { WizardStep } from './wizard-steps.js';
import { isTreeSource } from './wizard-text.js';
import { newTreeName } from './write.js';

type Item<K extends PlanItem['kind']> = Extract<PlanItem, { kind: K }>;

export type SummaryKey = 'added' | 'joined' | 'links' | 'fills' | 'couples' | 'changes' | 'placeholders' | 'decided' | 'skipped' | 'research' | 'kept';

export interface SummaryLine {
    key: SummaryKey;
    text: string;
    /** The step its "Change" opens; null: nothing to change. */
    step: WizardStep | null;
    /** The groups of the detailed list it is told in; none: it does not open. */
    groups: PlanGroupKey[];
    /** The keys of its lines there (`PlanLine.key`). */
    keys: string[];
    /** The decided conflicts of relations (their keys, `RelConflict.key`). */
    relations: string[];
}

/** At most this many people are named in the sentence itself. */
const NAMED = 2;

/** The unknown parents ("?") the import knows, a family each (spec 204 §7). */
export function unknownParentFamilies(plan: MergePlan, state: MergeState): Map<PersonId, Array<Item<'stand-in-fill'>>> {
    const out = new Map<PersonId, Array<Item<'stand-in-fill'>>>();
    for (const i of plan.items) {
        if (i.kind !== 'stand-in-fill' || state.incomingData.persons[i.by]?.isPlaceholder) continue;
        const key = i.children[0];
        out.set(key, [...(out.get(key) ?? []), i]);
    }
    return out;
}

/** The sentence about the unknown parents: whose they are, three by name. */
export function unknownParentsText(families: ReadonlyMap<PersonId, ReadonlyArray<Item<'stand-in-fill'>>>, state: MergeState, past = false): string {
    const W = strings.mergeWizard;
    const names = [...families.keys()].map(id => displayName(state.existingData.persons[id]) || '?');
    const shown = names.length > 3 ? `${names.slice(0, 3).join(', ')} +${(names.length - 3).toLocaleString()}` : names.join(', ');
    return (past ? W.sumPlaceholdersPast : W.sumPlaceholders)([...families.values()].every(f => f.length === 2), shown);
}

/** One difference between the import and the tree (a detail or a relation) and whose side holds. */
export interface Difference {
    side: 'mine' | 'import' | 'both';
    /** Its line of the detailed list; a relation's own key instead. */
    key: string;
    relation: boolean;
}

/**
 * The differences of the merge with the side that holds for each: the one
 * count of them the guide tells, on What applies and in the summary. Details
 * only where What applies asks about them (c, d, a reply to a share); unknown
 * parents are no choice between the two, one still to decide is not decided.
 */
export function decidedDifferences(plan: MergePlan): Difference[] {
    const details = plan.scope === 'c' || plan.scope === 'd' || plan.scope === 's';
    const out: Difference[] = [];
    for (const i of plan.items) {
        if (i.kind === 'relation' && i.rel !== 'unknown-parents') {
            // A loop is never written: the tree's side holds.
            out.push({ side: i.rel === 'loop' ? 'mine' : i.choice, key: i.key, relation: true });
        } else if (details && i.kind === 'field-both') {
            out.push({ side: 'both', key: `f:${i.person}|${i.field}`, relation: false });
        } else if (details && i.kind === 'field' && i.before !== '' && i.field !== 'notes' && !i.walk && changesValue(i)) {
            out.push({ side: i.on ? 'import' : 'mine', key: `f:${i.person}|${i.field}`, relation: false });
        }
    }
    return out;
}

/** The links the write adds between people the tree already has (a couple, a parent). */
function linksInTree(plan: MergePlan, state: MergeState): string[] {
    const joined = new Set(plan.items.flatMap(i => i.kind === 'person-join' && i.on ? [i.id] : []));
    const out: string[] = [];
    for (const i of plan.items) {
        if (i.kind === 'partnership-add' && i.on) {
            const u = state.incomingData.partnerships[i.id as keyof typeof state.incomingData.partnerships];
            if (u && joined.has(u.person1Id) && joined.has(u.person2Id)) out.push(`l:${i.id}`);
        } else if (i.kind === 'link-add' && i.on) {
            if (i.id.split('<').every(id => joined.has(id as PersonId))) out.push(`l:${i.id}`);
        }
    }
    return out;
}

/** People whose details change, by name while they are few; the sex chosen for a pair is said (spec 204 §5). */
function changedWho(people: ReadonlySet<PersonId>, items: readonly Item<'field' | 'field-both'>[], state: MergeState): string {
    if (people.size > NAMED) return '';
    const W = strings.mergeWizard;
    return [...people].map(id => {
        const p = state.existingData.persons[id];
        const name = displayName(p) || '?';
        const own = items.filter(i => i.person === id);
        const sex = own.length === 1 && own[0].kind === 'field' && own[0].field === 'gender' && own[0].rule.level === 'value' ? own[0].after : '';
        return isGender(sex) ? W.sumChosenSex(name, W.sexWord[sex]) : name;
    }).join(', ');
}

/** The sentences of the summary, in their order; `past` once the merge is written. */
export function summaryLines(plan: MergePlan, state: MergeState, tense: 'future' | 'past'): SummaryLine[] {
    const W = strings.mergeWizard;
    const past = tense === 'past';
    const c = planCounts(plan);
    const out: SummaryLine[] = [];
    const say = (key: SummaryKey, text: string, step: WizardStep | null, groups: PlanGroupKey[], keys: string[], relations: string[] = []): void => {
        out.push({ key, text, step, groups, keys, relations });
    };
    const intoNew = plan.mode === 'new' || (plan.mode === 'add' && state.wizard?.choices.into === 'new');
    const target = intoNew ? newTreeName(plan) : plan.target.name;
    const share = plan.scope === 's';
    const details: PlanGroupKey[] = share ? ['shareFixes', 'decided4'] : ['fields'];

    // New people: into the tree, and those of a group that gets a tree of its own.
    const fresh = plan.items.filter((i): i is Item<'person-add'> => i.kind === 'person-add' && i.on);
    const here = fresh.filter(i => !i.ownTree);
    const added = past ? W.sumAddedPast(here.length, target) : plan.mode === 'new' ? W.taskNewTree(target, here.length) : W.sumAdded(here.length, target);
    if (here.length) say('added', added, 3, ['new'], here.map(i => `p:${i.id}`));
    for (const [group, ids] of planOwnTrees(plan)) {
        const name = plan.groups?.find(g => g.key === group)?.ownTreeName ?? '';
        if (ids.length) say('added', past ? `${W.doneTitleNew(name)}.` : W.taskNewTree(name, ids.length), 3, ['new'], ids.map(id => `p:${id}`));
    }

    if (c.joined) {
        const ids = plan.items.flatMap(i => i.kind === 'person-join' && i.on && !i.standIn ? [i.id] : []);
        const decided = ids.filter(id => ['confirm', 'manual_match'].includes(state.decisions.get(id)?.type ?? '')).length;
        say('joined', past ? W.sumJoinedPast(c.joined) : W.sumJoined(c.joined, c.joined - decided, decided), 2, ['joined'], ids.map(id => `j:${id}`));
    }
    const links = linksInTree(plan, state);
    if (links.length) say('links', (past ? W.sumLinksPast : W.sumLinks)(links.length), null, ['links'], links);

    // Details of the tree's people: the empty ones filled, the others changed (one person can be in both).
    const written = plan.items.filter((i): i is Item<'field' | 'field-both'> => (i.kind === 'field' && i.on && changesValue(i)) || (i.kind === 'field-both' && i.on));
    const gaps = written.filter(i => i.kind === 'field' && i.before === '');
    const others = written.filter(i => !gaps.includes(i));
    const fills = plan.items.filter((i): i is Item<'fill'> => i.kind === 'fill');
    const filled = new Set([...gaps, ...fills].map(i => i.person));
    const rules = plan.scope === 'c' || plan.scope === 'd' || share;
    if (filled.size) {
        say('fills', (past ? W.sumFilledPast : W.sumFilled)(filled.size), rules ? 4 : 1, [...details, 'fills'],
            [...gaps.map(i => `f:${i.person}|${i.field}`), ...fills.map(i => `i:${i.person}|${i.field}`)]);
    }
    const coupleFills = plan.items.filter((i): i is Item<'couple-fill'> => i.kind === 'couple-fill');
    const couples = [...new Set(coupleFills.map(i => i.couple))];
    if (couples.length) {
        const who = couples.length > NAMED ? '' : couples.map(id => coupleName(state.existingData, state.existingData.partnerships[id], '?')).join(', ');
        say('couples', (past ? W.sumCouplesPast : W.sumCouples)(couples.length, who), rules ? 4 : 1, ['coupleFills'], coupleFills.map(i => `m:${i.couple}|${i.field}`));
    }
    const changed = new Set(others.map(i => i.person));
    if (changed.size) {
        // Without the rules only the sex chosen at a pair changes: it is changed there.
        const step = others.every(i => i.kind === 'field' && i.field === 'gender' && i.rule.level === 'value') ? 2 : 4;
        say('changes', (past ? W.sumChangedPast : W.sumChanged)(changed.size, changedWho(changed, others, state)), step, details, others.map(i => `f:${i.person}|${i.field}`));
    }

    const families = unknownParentFamilies(plan, state);
    if (families.size) say('placeholders', unknownParentsText(families, state, past), 4, ['unknownParents'], [...families.keys()].map(id => `u:${id}`));

    // The differences and the conflicts of relations with the choice that holds for each.
    const decided = decidedDifferences(plan);
    if (decided.length) {
        say('decided', W.sumDecided(decided.length), 4, details,
            decided.filter(d => !d.relation).map(d => d.key), decided.filter(d => d.relation).map(d => d.key));
    }

    if (c.skipped) {
        const why = plan.items.flatMap(i => i.kind === 'skip' ? [{ id: i.id, reason: i.reason as string }] : i.kind === 'person-join' && !i.on && !i.standIn ? [{ id: i.id, reason: 'step2' }] : []);
        const all = (reason: string): boolean => why.length > 0 && why.every(w => w.reason === reason);
        say('skipped', (past ? W.sumSkippedPast : W.sumSkipped)(c.skipped), all('scope') ? 1 : all('step2') ? 2 : 3, ['skipped'], why.map(w => `s:${w.id}`));
    }

    if (!past && plan.mode === 'add' && !intoNew && plan.target.research) say('research', W.resStep5(plan.target.name), null, [], []);

    const tree = isTreeSource(plan.source);
    say('kept', (tree ? (past ? W.sumKeptPast : W.sumKept) : (past ? W.sumKeptFilePast : W.sumKeptFile))(plan.source.label), null, [], []);
    // Written into a new tree: the one it starts from stays too.
    if (plan.mode === 'add' && intoNew) say('kept', (past ? W.sumKeptPast : W.sumKept)(plan.target.name), null, [], []);
    return out;
}
