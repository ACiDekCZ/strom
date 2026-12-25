/**
 * The dialog New list / Save as list (spec 084 §3, §6, §15d, §16c).
 *
 * New list: a name and what the list is based on — Empty (people are added
 * by hand, or the people it was opened with), a family line, the ancestors
 * or descendants of a person (with the generations), a research line (only
 * when the tree has one), the people added in a period. Only the chosen
 * option shows its controls; each option says how many people it finds.
 * "Keep up to date" makes the list automatic (the rule is worked out each
 * time); off, the people are chosen now and the rule is kept for "Add from
 * the rule".
 *
 * Save as list: the same dialog with the rule and the people given by the
 * caller (the Table's view, a family line, a research line, the results of a
 * search): a sentence with the count instead of the choice.
 *
 * A list of houses or materials (spec 202) has its own tiles — Empty, a family
 * line, the people of a list, with a picture (houses only), the custom rule —
 * and its rule is always the list's `custom` one. Each kind keeps its own
 * choice while the dialog is open.
 *
 * Edit rule: the choice of an automatic list's rule, without the name and
 * without Empty.
 *
 * The name follows the chosen rule until it is typed over. A name another
 * list has is framed and the next free one is suggested; Create takes the
 * suggested one. A read-only tree never opens the dialog.
 *
 * Custom rule (spec 136 §1): the last tile opens the builder of conditions
 * and groups (src/ui/person-list-rule-ui.ts) in place of the tiles; its
 * "Custom rule ▾" goes back to a tile (a one-condition rule the tile knows
 * takes its parameters), ⋯ clears the rule. A rule the tiles know is saved
 * as `rule` as before, anything else as the list's `custom` rule (D3).
 * Ancestors / descendants offer "More options: family of a person…" (the
 * builder with one Family of a person). Edit the rule of a list with a custom
 * rule opens the builder at once. Create / Save wait for a complete rule (the
 * reason in the footer and in the button's `title`); closing an unfinished
 * rule of more than one edited condition asks first (§15).
 *
 * On a phone the dialog fills the screen; on a phone held sideways it is a
 * 560 px sheet from below (index.html, `.pln-*`).
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { ItemListKind } from '../list-kinds.js';
import type { ItemPeople, ListTemplate, RuleCond, PersonId, PersonList, PersonListOrigin, PersonListRule, RuleGroup, RuleNode } from '../types.js';
import { listDisplayName, listIsAuto, rulePersonIds } from '../person-lists.js';
import { evalItemRuleCounts, itemRuleKnown } from '../item-list-rules.js';
import { mediaFactsNow } from '../item-list-rules-media.js';
import { customLabel, customPersonIds, customToRule, makeListTemplate, ruleNeeds, ruleToCustom } from '../person-list-rules.js';
import { cloneRuleNode, editedConditions, emptyRuleRoot, firstIncomplete, nodeAt } from '../person-list-rule-edit.js';
import { templateRoot, templatesFor, type BuiltinListTemplate } from '../person-list-templates.js';
import { ruleCondEditor, ruleCondsOffered } from './person-list-rule-editors.js';
import { itemListRefusal } from './item-list-add.js';
import { ruleResearchTree } from './person-list-rule-cond-editors.js';
import { SettingsManager } from '../settings.js';
import {
    newRuleBuilder, ruleBuilderBlock, ruleBuilderCounts, ruleBuilderCountsBusy, ruleBuilderKnown, type RuleBuilderState, type RuleMenuRow,
} from './person-list-rule-ui.js';
import { MQ_PHONE_BAR } from '../breakpoints.js';
import type { ViewMode } from '../types.js';
import { rodLabels, type RodId } from '../lineage.js';
import { rodPickerItems, rodPickerSmallItems } from '../rod-picker.js';
import { researchLinesOf, selectionLines } from './table-view/table-research.js';
import { researchTableLive } from './research-ui.js';
import { shownName } from '../person-name.js';
import { cardYears } from '../card-fields.js';
import { TreeRenderer } from '../renderer.js';
import { openPersonPopover } from './person-popover.js';
import { readRecent } from './tree-overview.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { autoGrow } from './autogrow.js';
import { newListAgentDefaultName } from './person-list-agent-ui.js';
import { uiModule } from './module.js';

const NEW_ID = 'person-list-new';
const SAVE_ID = 'person-list-save';
/** The periods offered for "Added in a period" (any other number of days is typed). */
const PERIODS = [7, 30, 90] as const;
/** Generations offered for ancestors / descendants (0 = all). */
const MAX_GENERATIONS = 10;
const MAX_DAYS = 3650;

/** Where the dialog comes from: the rule choice (new), or a view saved as a list. */
export type NewListSource = 'new' | 'table' | 'unions' | 'search' | 'rod' | 'line' | 'selection' | 'filter';

/**
 * What the dialog opens with (D3b and D4 call it with a rule or people):
 *  - `rule`: the rule chosen at the start (new) or the rule saved (save).
 *  - `personIds`: the people of the list — new: the option Empty with these
 *    people; save: the people of a fixed list in this order (the Table's rows).
 *  - `dynamic`: "Keep up to date" at the start (default off; on for a family
 *    line and a research line saved as a list).
 *  - `name`: the name at the start (else from the rule).
 *  - `source`: new (default) or the view saved as a list.
 *  - `pinOut`: the pinned rows outside the filter (names), said in amber (§6b).
 *  - `listId`: Edit rule… of this list (the choice without name and Empty).
 *  - `custom`: open the builder with this custom rule (new or edit). With `kind` it is a rule of a list
 *    of houses or materials (spec 202; an empty group starts an empty builder), kept up to date unless `dynamic`
 *    says no. `listId` of such a list edits its rule.
 *  - `kind`: the kind chosen at the start (spec 191 §5; default people).
 *  - `filterFrom`: with the source `filter` (a window's filter as a rule, spec 202 §7) what stands over the builder.
 *  - `openLists`: open Lists of people on the new list afterwards (default true).
 *  - `onSaved`: called with the list made or changed.
 */
export interface NewPersonListOptions {
    rule?: PersonListRule;
    personIds?: PersonId[];
    dynamic?: boolean;
    name?: string;
    source?: NewListSource;
    pinOut?: string;
    listId?: string;
    custom?: RuleGroup;
    /** Edit rule…: open with a new condition's place under the rule and the catalog open (§9 "Add condition…"). */
    startWith?: 'addCondition';
    kind?: ItemListKind;
    filterFrom?: string;
    openLists?: boolean;
    onSaved?: (list: PersonList) => void;
}

/** The tiles; those of a list of items (spec 202): a family line's, of the people of a list, with a picture. */
type Opt = 'empty' | 'rods' | 'ancestors' | 'descendants' | 'line' | 'added' | 'custom' | 'agent' | ItemOpt;
type ItemOpt = 'iRod' | 'iList' | 'iPic';

/** The tiles a custom rule can go back to ("Custom rule ▾"). */
const SIMPLE_OPTS: readonly Exclude<Opt, ItemOpt>[] = ['empty', 'rods', 'ancestors', 'descendants', 'line', 'added'];

/** What the new list is of (spec 191 §5). */
type NewKind = 'people' | ItemListKind;
const NEW_KINDS: readonly NewKind[] = ['people', 'houses', 'media'];

/** What is chosen for one kind: switching to another one and back returns it, and nothing of it goes to the other. */
interface KindChoice {
    opt: Opt;
    rodId: string | null;
    /** The list of people of the tile "… of people in a list". */
    peopleListId: string | null;
    dynamic: boolean;
    /** The custom rule's builder (kept while the dialog is open, also when a tile is chosen again). */
    rb: RuleBuilderState | null;
    /** The template the rule was started from (§7; kept when the rule is edited, gone with "Drop the template"). */
    origin: PersonListOrigin | null;
    /** What the template asked for: the name gets " – {person|place}" once it is filled. */
    tplNeed: 'person' | 'place' | null;
}

interface NewListState extends KindChoice {
    kind: NewKind;
    /** The kind can be chosen: a new list from nothing, not one of given people or a rule. */
    kinds: boolean;
    /** What was chosen for the other kinds. */
    parked: Partial<Record<NewKind, KindChoice>>;
    mode: 'new' | 'save' | 'edit';
    source: NewListSource;
    overlayId: string;
    listId: string | null;
    personId: PersonId | null;
    /** 0 = all generations. */
    gens: number;
    lineId: string | null;
    days: number;
    customDays: boolean;
    name: string;
    /** The name was typed: it no longer follows the rule. */
    nameTouched: boolean;
    given: PersonId[] | null;
    saveRule: PersonListRule | null;
    /** Save as list of a custom rule (a person's family, spec 164 §7): saved as it is, the builder not shown. */
    saveCustom: RuleGroup | null;
    pinOut: string;
    filterFrom: string;
    openLists: boolean;
    onSaved: ((list: PersonList) => void) | null;
    opener: HTMLElement | null;
    counts: Map<string, number>;
}

/** The lists the tile "… of people in a list" offers: the tree's own ones, the ready-made one after them; none without an own one. */
function tilePeopleLists(): PersonList[] {
    const stored = new Set(DataManager.getData().personLists?.map(l => l.id));
    const lists = DataManager.getPersonLists();
    const own = lists.filter(l => stored.has(l.id));
    return own.length ? [...own, ...lists.filter(l => !stored.has(l.id))] : [];
}

/** What a kind starts with: Empty, the largest family line and the first list of people for its tiles. */
function freshChoice(): KindChoice {
    const rods = rodChoices();
    return {
        opt: 'empty', rodId: rods.big[0]?.id ?? rods.small[0]?.id ?? null, peopleListId: tilePeopleLists()[0]?.id ?? null,
        dynamic: false, rb: null, origin: null, tplNeed: null,
    };
}

function choiceOf(st: NewListState): KindChoice {
    const { opt, rodId, peopleListId, dynamic, rb, origin, tplNeed } = st;
    return { opt, rodId, peopleListId, dynamic, rb, origin, tplNeed };
}

let state: NewListState | null = null;

/** The rule's preview in the tree (§6): what was hidden for it and the view to go back to. */
let preview: { overlays: HTMLElement[]; stack: string[]; view: ViewMode | null } | null = null;

function phoneBar(): boolean {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(MQ_PHONE_BAR).matches;
}
let closePicker: (() => void) | null = null;

function esc(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The AI badge of the tile "Brief for the agent" (said as ", AI" to a screen reader). */
function agentBadge(): string {
    const r = strings.research;
    return `<span class="research-open-sr">${esc(`, ${r.aiBadge}`)}</span><span class="research-ai-badge" title="${esc(r.aiCostHint)}" aria-hidden="true">${esc(r.aiBadge)}</span>`;
}

function rodChoices(): { big: Array<{ id: string; label: string; members: number }>; small: Array<{ id: string; label: string; members: number }> } {
    const index = DataManager.getLineageIndex();
    const lang = getCurrentLanguage();
    const labels = rodLabels(index);
    const big = rodPickerItems(index, undefined, undefined, lang)
        .filter(i => i.id !== 'tree' && i.id !== 'other')
        .map(i => ({ id: i.id as string, label: i.label, members: i.members }));
    const small = rodPickerSmallItems(index, lang, labels).map(i => ({ id: i.id as string, label: i.label, members: i.members }));
    return { big, small };
}

function rodLabel(id: string | null): string {
    if (!id) return '';
    return rodLabels(DataManager.getLineageIndex()).get(id as RodId) ?? '';
}

function researchLines(): ReadonlyArray<{ id: string; name: string }> {
    return researchLinesOf(DataManager.getData()).lines;
}

/** The lines offered to choose from: an ended one only while it is the one chosen (`keep`), as in the window's selection. */
function offeredResearchLines(keep: string | null): ReadonlyArray<{ id: string; name: string }> {
    return selectionLines(DataManager.getData(), researchTableLive().places, keep);
}

function personOf(id: PersonId | null) {
    if (!id) return null;
    const p = DataManager.getData().persons[id];
    return p && !p.isPlaceholder ? p : null;
}

/** The rule an option stands for with its controls (null: not complete, e.g. no person). */
function ruleOf(st: NewListState, opt: Opt): PersonListRule | null {
    switch (opt) {
        case 'empty': return null;
        case 'rods': return st.rodId ? { kind: 'rods', rodIds: [st.rodId] } : null;
        case 'ancestors':
        case 'descendants':
            return personOf(st.personId) ? { kind: opt, personId: st.personId!, ...(st.gens ? { generations: st.gens } : {}) } : null;
        case 'line': {
            const line = researchLines().find(l => l.id === st.lineId);
            return line ? { kind: 'line', directionId: line.id, lineName: line.name } : null;
        }
        case 'added': return { kind: 'added', days: st.days };
        case 'custom': return st.rb ? customToRule(st.rb.root) : null;
        case 'agent': return null;
        // The rules of items are conditions, never one of these.
        case 'iRod': case 'iList': case 'iPic': return null;
    }
}

/** The rule of a list of items a tile stands for with its controls (null: none, or not complete). */
function itemRootOf(st: NewListState, opt: Opt): RuleGroup | null {
    const { kind } = st;
    if (kind === 'people') return null;
    const people = (p: ItemPeople): RuleCond => (kind === 'houses' ? { t: 'cond', c: 'hPeople', p } : { t: 'cond', c: 'mPeople', p });
    const root = (cond: RuleCond): RuleGroup => ({ t: 'group', op: 'all', items: [cond] });
    switch (opt) {
        case 'iRod': return st.rodId ? root(people({ by: 'rod', rodIds: [st.rodId], rodName: rodLabel(st.rodId) })) : null;
        case 'iList': {
            const list = st.peopleListId ? DataManager.getPersonList(st.peopleListId) : undefined;
            return list ? root(people({ by: 'list', listId: list.id, listName: listDisplayName(list) })) : null;
        }
        case 'iPic': return kind !== 'houses' ? null : root({ t: 'cond', c: 'hHas', p: { have: true, what: 'portrait' } });
        case 'custom': return st.rb?.root ?? null;
        default: return null;
    }
}

/** The tile a rule of one condition belongs to, with its parameters; null for any rule a tile cannot hold whole. */
function itemTileOf(root: RuleGroup): { opt: ItemOpt; rodId?: string; peopleListId?: string } | null {
    const only = root.items.length === 1 ? root.items[0]! : null;
    if (only?.t !== 'cond' || only.not) return null;
    if (only.c === 'hHas') return only.p.have && only.p.what === 'portrait' ? { opt: 'iPic' } : null;
    if (only.c !== 'mPeople' && (only.c !== 'hPeople' || (only.p.min ?? 1) !== 1 || only.p.years)) return null;
    if (only.p.by === 'rod') return only.p.rodIds.length === 1 ? { opt: 'iRod', rodId: only.p.rodIds[0]! } : null;
    return only.p.by === 'list' && only.p.listId ? { opt: 'iList', peopleListId: only.p.listId } : null;
}

/** The tiles of a list of items besides Custom rule: what the tree has something for. */
function itemOpts(kind: ItemListKind): Opt[] {
    if (!ruleCondsOffered(DataManager.getLineageIndex(), kind).size) return ['empty'];
    return ['empty', 'iRod', ...(tilePeopleLists().length ? ['iList' as const] : []), ...(kind === 'houses' ? ['iPic' as const] : [])];
}

function itemOptLabel(kind: ItemListKind, opt: Opt): string {
    const t = strings.lists;
    return opt === 'iRod' ? t.items.tile.rod[kind] : opt === 'iList' ? t.items.tile.list[kind] : opt === 'iPic' ? t.items.tile.pic
        : opt === 'custom' ? t.new.customRule : t.new.empty;
}

/** How many items a tile's rule gives now ("–" when that is not known). */
function itemTileCount(st: NewListState, root: RuleGroup): string {
    const index = DataManager.getLineageIndex();
    if (st.kind === 'people' || !itemRuleKnown(index, root)) return '–';
    // What is known of the files may change while the dialog is open.
    const key = `${st.kind}:${st.kind === 'media' ? mediaFactsNow(index.data)?.key ?? '' : ''}:${JSON.stringify(root)}`;
    let n = st.counts.get(key);
    if (n === undefined) st.counts.set(key, n = evalItemRuleCounts(index, root, { now: Date.now() }).total);
    return strings.lists.items.sum[st.kind](n);
}

/** The rule the dialog saves now. */
function currentRule(st: NewListState): PersonListRule | null {
    return st.mode === 'save' ? st.saveRule : ruleOf(st, st.opt);
}

/** How many people a rule finds (remembered per rule while the dialog is open). */
function ruleCount(st: NewListState, rule: PersonListRule): number {
    const key = JSON.stringify(rule);
    let n = st.counts.get(key);
    if (n === undefined) {
        n = rulePersonIds(DataManager.getLineageIndex(), rule).length;
        st.counts.set(key, n);
    }
    return n;
}

/** The name an option suggests (what the name field shows until it is typed over). */
function defaultName(st: NewListState): string {
    const t = strings.lists;
    if (st.kind !== 'people') {
        const auto = t.items.autoName;
        switch (st.mode === 'save' ? 'custom' : st.opt) {
            case 'iRod': return st.rodId ? auto.rod[st.kind](rodLabel(st.rodId)) : '';
            case 'iList': {
                const list = st.peopleListId ? DataManager.getPersonList(st.peopleListId) : undefined;
                return list ? auto.list[st.kind](listDisplayName(list)) : '';
            }
            case 'iPic': return auto.pic;
            default: return '';
        }
    }
    if (st.mode === 'save') {
        const r = st.saveRule;
        if (r?.kind === 'rods') return t.rule.rod(rodLabel(r.rodIds[0]) || '?');
        if (r?.kind === 'line') return researchLines().find(l => l.id === r.directionId)?.name ?? r.lineName ?? '';
        // The window's selection of ancestors or descendants (spec 098 §2).
        if (r?.kind === 'ancestors' || r?.kind === 'descendants') {
            const p = personOf(r.personId);
            return p ? (r.kind === 'ancestors' ? t.new.nameAnc(shownName(p)) : t.new.nameDes(shownName(p))) : '';
        }
        // A person's family (spec 164 §7).
        return st.saveCustom ? familyListName(st.saveCustom) : '';
    }
    switch (st.opt) {
        case 'empty': return '';
        case 'rods': return st.rodId ? t.rule.rod(rodLabel(st.rodId)) : '';
        case 'ancestors':
        case 'descendants': {
            const p = personOf(st.personId);
            if (!p) return '';
            return st.opt === 'ancestors' ? t.new.nameAnc(shownName(p)) : t.new.nameDes(shownName(p));
        }
        case 'line': return researchLines().find(l => l.id === st.lineId)?.name ?? '';
        case 'added': return t.rule.added(st.days);
        case 'custom': {
            // From a template: its name, then " – {person|place}" once that is filled (§7).
            if (st.origin?.by === 'template') {
                const fill = st.rb && st.tplNeed ? filledParam(st.rb.root, st.tplNeed) : '';
                return fill ? `${st.origin.name} – ${fill}` : st.origin.name;
            }
            // One Family of a person: "Family – {person}" (by a circle "· circle 2", spec 164 §7); else the name is typed.
            return st.rb ? familyListName(st.rb.root) : '';
        }
        case 'agent': return newListAgentDefaultName();
        default: return '';
    }
}

/** The name of a rule of one Family of a person: "Family – {person}", by a circle "· circle 2" (spec 164 §7); else ''. */
function familyListName(root: RuleGroup): string {
    const only = root.items.length === 1 ? root.items[0] : null;
    if (only?.t !== 'cond' || only.c !== 'family' || !only.p.personId || only.not) return '';
    const p = personOf(only.p.personId);
    const name = strings.lists.new.nameFamily(p ? shownName(p) : only.p.personName);
    return only.p.ring !== undefined ? `${name} · ${strings.timeline.ring.short(only.p.ring)}` : name;
}

/** Whether "Keep up to date" can be on (an automatic list needs a rule). */
function canKeep(st: NewListState): boolean {
    if (st.mode === 'save') return (!!st.saveRule || !!st.saveCustom) && st.source !== 'search';
    return st.opt !== 'empty' && st.opt !== 'agent';
}

/** The builder's rule now (the custom option), or null. */
function customRoot(st: NewListState): RuleGroup | null {
    return st.opt === 'custom' && st.rb ? st.rb.root : null;
}

/** The first person (or place) filled in a rule, by its shown name. */
function filledParam(root: RuleGroup, need: 'person' | 'place'): string {
    const walk = (node: RuleNode): string => {
        if (node.t === 'group') {
            for (const it of node.items) { const v = walk(it); if (v) return v; }
            return '';
        }
        if (need === 'person' && (node.c === 'family' || node.c === 'ancestors' || node.c === 'descendants') && node.p.personId) {
            const p = personOf(node.p.personId);
            return p ? shownName(p) : node.p.personName;
        }
        if (need === 'place' && node.c === 'near' && node.p.placeKey) return node.p.placeName;
        if (need === 'place' && node.c === 'livedInHouse' && node.p.house) return node.p.houseName;
        return '';
    };
    return walk(root);
}

/** Whether every condition of a rule is one this tree offers (§15: a template the tree has no data for is not drawn). */
function ruleOffered(root: RuleGroup, offered: ReadonlySet<string>): boolean {
    const walk = (node: RuleNode): boolean => node.t === 'group' ? node.items.every(walk) : offered.has(node.c);
    return root.items.length > 0 && walk(root);
}

/** The templates the menu offers in this tree: the device's own, then the built-in ones (§7). */
function offeredTemplates(): { own: ListTemplate[]; builtin: BuiltinListTemplate[] } {
    const offered: ReadonlySet<string> = ruleCondsOffered(DataManager.getLineageIndex());
    return {
        own: SettingsManager.getListTemplates().filter(t => ruleOffered(t.root, offered)),
        builtin: templatesFor(ruleResearchTree()).filter(t => {
            const root = templateRoot(t.id);
            return !!root && ruleOffered(root, offered);
        }),
    };
}

/** What a template asks for first, said in the menu ("needs a person"). */
function needOf(root: RuleGroup): 'person' | 'place' | null {
    const needs = ruleNeeds(root);
    return needs.includes('person') ? 'person' : needs.includes('place') ? 'place' : null;
}

/** A template name no other template has: the name itself, else "name (2)", "name (3)", … */
function freeTemplateName(name: string, exceptId: string | null): string {
    const taken = new Set(SettingsManager.getListTemplates().filter(t => t.id !== exceptId).map(t => t.name.toLocaleLowerCase()));
    if (!taken.has(name.toLocaleLowerCase())) return name;
    for (let n = 2; ; n++) {
        const next = `${name} (${n})`;
        if (!taken.has(next.toLocaleLowerCase())) return next;
    }
}

const TPL_ID = 'person-list-template';

export const personListNewMethods = uiModule({
    /**
     * Open the dialog New list (no `source`, or 'new'), Save as list (a
     * `source` of a view) or Edit rule (`listId`). Nothing opens in a
     * read-only tree.
     */
    showNewPersonList(opts: NewPersonListOptions = {}): void {
        if (DataManager.listsReadOnly()) return;
        this.closeNewPersonList(false);
        const editItems = opts.listId ? DataManager.getItemList(opts.listId) : undefined;
        const editList: PersonList | null = opts.listId ? editItems ?? DataManager.getPersonList(opts.listId) ?? null : null;
        const source: NewListSource = opts.source ?? 'new';
        const mode: NewListState['mode'] = editList ? 'edit' : source === 'new' || source === 'filter' ? 'new' : 'save';
        const kind: NewKind = editItems?.kind ?? (mode === 'new' && opts.kind ? opts.kind : 'people');
        const rule = editList?.rule ?? opts.rule ?? null;
        // One given person ("New list with this person…") is also the person of ancestors / descendants.
        const one = opts.personIds?.length === 1 ? opts.personIds[0] : null;
        const focus = one && personOf(one) ? one : TreeRenderer.getFocusPersonId();
        const lines = offeredResearchLines(null);
        const active = document.activeElement;
        const st: NewListState = {
            kind, kinds: mode === 'new' && !opts.personIds && !opts.rule && !opts.custom, parked: {},
            mode, source, overlayId: mode === 'save' ? SAVE_ID : NEW_ID,
            listId: editList?.id ?? null,
            ...freshChoice(), personId: personOf(focus) ? focus : null, gens: 0,
            lineId: lines[0]?.id ?? null, days: 30, customDays: false,
            dynamic: editList ? listIsAuto(editList) : opts.dynamic ?? ((kind !== 'people' && !!opts.custom) || (mode === 'save' && (source === 'rod' || source === 'line' || source === 'selection'))),
            name: opts.name ?? '', nameTouched: opts.name !== undefined,
            given: opts.personIds ? [...opts.personIds] : null,
            saveRule: mode === 'save' ? opts.rule ?? null : null,
            saveCustom: mode === 'save' && opts.custom ? cloneRuleNode(opts.custom) : null,
            pinOut: opts.pinOut ?? '',
            filterFrom: opts.filterFrom ?? '',
            openLists: opts.openLists ?? true,
            onSaved: opts.onSaved ?? null,
            opener: active instanceof HTMLElement ? active : null,
            counts: new Map(),
        };
        if (mode !== 'save' && rule) {
            switch (rule.kind) {
                case 'rods': st.opt = 'rods'; st.rodId = rule.rodIds[0] ?? st.rodId; break;
                case 'ancestors':
                case 'descendants':
                    st.opt = rule.kind;
                    if (personOf(rule.personId)) st.personId = rule.personId;
                    st.gens = rule.generations ?? 0;
                    break;
                case 'line': st.opt = 'line'; st.lineId = rule.directionId; break;
                case 'added':
                    st.opt = 'added';
                    st.days = rule.days;
                    st.customDays = !(PERIODS as readonly number[]).includes(rule.days);
                    break;
                default: break;
            }
        }
        // A custom rule (the list's, or given): the builder at once. "Add condition…" (§9) of a list with a
        // one-condition rule: the builder with that condition.
        const addCond = mode === 'edit' && opts.startWith === 'addCondition' && !!editList && (!!editList.custom || !!editList.rule);
        const fromRule: RuleGroup | null = addCond && !editList!.custom && editList!.rule
            ? { t: 'group', op: 'all', items: [ruleToCustom(editList!.rule, DataManager.getLineageIndex())] } : null;
        const custom = mode === 'save' ? null : editList?.custom?.root ?? fromRule ?? opts.custom ?? (editItems ? emptyRuleRoot() : null);
        if (custom) {
            st.opt = 'custom';
            st.rb = newRuleBuilder(cloneRuleNode(custom), st.listId, editList?.custom || fromRule || source === 'filter' ? cloneRuleNode(custom) : null, kind);
        }
        if (mode === 'edit' && st.opt === 'empty') st.opt = 'ancestors';
        if (!canKeep(st)) st.dynamic = false;
        if (!st.nameTouched) st.name = defaultName(st);
        state = st;
        if (st.rb) this.newPersonListAttachRule(st.rb);

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active pln-overlay';
        overlay.id = st.overlayId;
        const wide = getCurrentLanguage() === 'de' ? ' pln-modal--de' : '';
        overlay.innerHTML = `<div class="modal modal--md pln-modal${mode === 'save' ? ' pln-modal--save' : ''}${wide}" role="dialog" aria-modal="true"`
            + ` aria-labelledby="pln-title" data-dialog-kind="form" data-skeleton="done"></div>`;
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.requestCloseNewPersonList(); });
        overlay.addEventListener('pointerdown', (e) => this.ruleBuilderPointerDown(e));
        overlay.addEventListener('click', (e) => this.onNewPersonListClick(e));
        overlay.addEventListener('change', (e) => this.onNewPersonListChange(e));
        overlay.addEventListener('input', (e) => this.onNewPersonListInput(e));
        overlay.addEventListener('keydown', (e) => this.onNewPersonListKey(e));
        document.body.appendChild(overlay);
        if (!this.isPersonListsOpen()) this.clearDialogStack();
        this.pushDialog(st.overlayId);
        this.renderNewPersonList();
        const first = overlay.querySelector<HTMLElement>(mode !== 'edit' ? '#pln-name'
            : st.opt === 'custom' ? '.plr-row, .plr [data-rb="add"]' : '.pln-opt input:checked');
        first?.focus({ preventScroll: true });
        if (first instanceof HTMLInputElement && first.type === 'text') first.select();
        if (addCond && st.opt === 'custom') this.ruleBuilderStartAdd();
    },

    /**
     * "Save filter as a list…" of the Materials or Houses window (spec 202 §7): the dialog New list with the filter's
     * rule, kept up to date; the new list opens in Lists. The window stays under both, with its keys once they close.
     */
    showNewListOfFilter(kind: ItemListKind, root: RuleGroup, window: string, labels: readonly string[], name: string): void {
        const under = [...this.dialogStack];
        const over = (open: () => void): void => {
            open();
            this.dialogStack = [...under, ...this.dialogStack.filter(d => !under.includes(d))];
        };
        over(() => this.showNewPersonList({
            kind, custom: root, source: 'filter', name: name.slice(0, 120), dynamic: true, openLists: false,
            filterFrom: strings.lists.items.fromFilter(window, labels.join(', ')),
            onSaved: list => over(() => this.showPersonLists({ kind, listId: list.id })),
        }));
    },

    isNewPersonListOpen(): boolean {
        return !!state && !!document.getElementById(state.overlayId);
    },

    /** Close without saving; the focus goes back where it was. */
    closeNewPersonList(restoreFocus = true): void {
        closePicker?.();
        closePicker = null;
        this.newListAgentReset();
        this.ruleBuilderDetach();
        const st = state;
        state = null;
        for (const id of [NEW_ID, SAVE_ID]) {
            document.getElementById(id)?.remove();
            this.dialogStack = this.dialogStack.filter(d => d !== id);
        }
        if (restoreFocus && st?.opener?.isConnected) st.opener.focus({ preventScroll: true });
    },

    /** Escape: an open menu or person choice closes on its own; then the dialog (asking first about an unfinished rule). */
    newPersonListEscape(): void {
        if (this.closeRuleMenu()) return;
        if (closePicker) { closePicker(); return; }
        // A sheet over the dialog (a phone: the highlight's symbol) closes first and only itself.
        if (this.bottomSheet) { this.hideBottomSheet(); return; }
        if (state?.opt === 'agent' && this.newListAgentEscape(() => this.renderNewPersonList())) return;
        this.requestCloseNewPersonList();
    },

    /**
     * Cancel, ×, Escape, a click beside the dialog: a custom rule with more
     * than one edited condition asks "Discard the unfinished rule?" first
     * (§15); else the dialog closes.
     */
    requestCloseNewPersonList(): void {
        const st = state;
        // A brief for the agent (spec 190 §2): nothing closes while it is being given; a written one asks first.
        const brief = st ? this.newListAgentCloseCheck() : null;
        if (brief === 'busy') return;
        if (st && brief === 'ask') {
            void this.listAgentAskDiscard().then(ok => { if (ok && state === st) this.closeNewPersonList(); });
            return;
        }
        // Also a rule left unfinished under another kind goes with the dialog.
        const edited = !st ? 0 : Math.max(0, ...[choiceOf(st), ...NEW_KINDS.flatMap(k => (k !== st.kind && st.parked[k]) || [])]
            .map(c => (c.opt === 'custom' && c.rb ? editedConditions(c.rb.start, c.rb.root) : 0)));
        if (!st || edited <= 1) { this.closeNewPersonList(); return; }
        const d = strings.lists.rules.discard;
        void this.showConfirm(d.text(edited), d.title, { confirmLabel: d.discard, cancel: d.keep, variant: 'danger' }).then(ok => {
            if (ok && state === st) this.closeNewPersonList();
        });
    },

    /** Give the builder its state and how the dialog follows its changes. */
    newPersonListAttachRule(rb: RuleBuilderState): void {
        this.ruleBuilderAttach(rb, {
            changed: (render: boolean) => {
                const st = state;
                if (!st) return;
                if (!st.nameTouched) {
                    st.name = defaultName(st);
                    if (!render) {
                        const input = document.querySelector<HTMLInputElement>(`#${st.overlayId} #pln-name`);
                        if (input) input.value = st.name;
                    }
                }
                if (render) this.renderNewPersonList();
                else this.updateNewPersonListName();
            },
        });
    },

    /** Draw the dialog from the state, keeping the focus and the scroll. */
    renderNewPersonList(): void {
        const st = state;
        const modal = document.querySelector<HTMLElement>(`#${st?.overlayId} .pln-modal`);
        if (!st || !modal) return;
        const t = strings.lists;
        const active = document.activeElement as HTMLElement | null;
        const focusKey = active && modal.contains(active) ? active.dataset.key ?? null : null;
        const scroll = modal.querySelector<HTMLElement>('.pln-body')?.scrollTop ?? 0;

        const title = st.mode === 'edit' ? t.new.editTitle
            : st.source === 'filter' ? t.items.saveFilterTitle
            : st.mode === 'new' ? (st.kind === 'people' ? t.new.title : t.items.newTitle[st.kind])
                : st.source === 'rod' ? t.save.rodTitle : st.source === 'line' ? t.save.lineTitle
                    : st.source === 'search' ? t.save.searchTitle : t.save.title;
        let body = '';
        if (st.kinds) {
            body += `<div class="pln-field pln-kind"><div class="pln-legend" id="pln-kind-l">${esc(t.items.kindLabel)}</div>`
                + `<div class="sel-seg pln-kind-seg" role="radiogroup" aria-labelledby="pln-kind-l">${NEW_KINDS.map(k =>
                    `<button type="button" class="sel-opt pl-order-opt" data-sel-form="seg" role="radio" aria-checked="${k === st.kind}" tabindex="${k === st.kind ? 0 : -1}" data-act="kind" data-kind="${k}" data-key="kind-${k}">${esc(t.items.kinds[k])}</button>`).join('')}</div></div>`;
        }
        if (st.mode !== 'edit') {
            body += `<div class="pln-field"><label class="pln-label" for="pln-name">${esc(t.new.name)}</label>`
                + `<input type="text" id="pln-name" class="pln-name" data-key="name" maxlength="120" autocomplete="off" spellcheck="false" value="${esc(st.name)}"${st.opt === 'agent' ? ` placeholder="${esc(t.agent.namePh)}"` : ''} aria-describedby="pln-name-err">`
                + `<p class="pln-err" id="pln-name-err" hidden></p></div>`;
        }
        if (st.filterFrom) body += `<p class="pln-sentence">${esc(st.filterFrom)}</p>`;
        if (st.mode === 'save') body += this.newPersonListSaveHtml();
        else body += this.newPersonListOptionsHtml();
        // A list from the agent (spec 190 §2) has no "Keep up to date": the agent keeps a fixed list.
        if ((canKeep(st) || st.mode !== 'save') && st.opt !== 'agent') body += this.newPersonListKeepHtml();

        const primary = st.mode === 'new' ? t.create : strings.buttons.save;
        const rule = st.opt === 'custom' && st.mode !== 'save';
        const agent = st.opt === 'agent';
        modal.classList.toggle('pln-modal--rule', rule);
        // The custom rule's footer: the count (or why it cannot be saved yet) on the left (§6).
        const total = rule ? `<div class="pln-total" data-count="custom" aria-live="polite"></div>${this.newPersonListFootExtraHtml()}`
            : agent ? `<div class="pln-total" aria-live="polite"><span class="pa-why"></span></div>` : '';
        // Only giving the task carries the AI badge (CLAUDE.md, marks of research actions).
        const primaryHtml = agent ? researchBridgeActionLabel(t.agent.create, 'list-task') : esc(primary);
        modal.innerHTML = `<div class="modal-header pln-head"><h2 id="pln-title">${esc(title)}</h2>`
            + `<button type="button" class="close-btn" data-act="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content pln-body">${body}</div>`
            + `<div class="buttons pln-foot">${total}<button type="button" class="secondary" data-dismiss data-act="cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="button" class="primary" data-act="create" data-key="create">${primaryHtml}</button></div>`;
        modal.querySelector<HTMLElement>('.pln-body')?.scrollTo(0, scroll);
        const area = modal.querySelector<HTMLTextAreaElement>('#pa-req');
        if (area) autoGrow(area);
        if (agent) this.newListAgentPlaceMenu(modal);
        this.updateNewPersonListName();
        if (focusKey) modal.querySelector<HTMLElement>(`[data-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
        if (rule) this.ruleBuilderFocus();
    },

    /**
     * Beside the count in a custom rule's footer: "Show in the tree" (§6;
     * hidden while nobody matches, on a phone in ⋯ instead).
     */
    newPersonListFootExtraHtml(): string {
        // Houses and materials have nothing to show in the tree.
        if (state?.kind !== 'people') return '';
        return `<button type="button" class="secondary pln-show" data-act="show-tree" data-key="show-tree" hidden>${esc(strings.lists.rules.showInTree)}</button>`;
    },

    /**
     * "Start from a template ▾" on the right of the line "Based on" (§1.2,
     * §7; new lists only, and only when the tree has a template to offer).
     * On a phone the custom rule has it in ⋯ instead (index.html).
     */
    newPersonListTemplateHtml(): string {
        const st = state;
        if (st?.mode !== 'new') return '';
        const { own, builtin } = offeredTemplates();
        if (!own.length && !builtin.length) return '';
        return `<button type="button" class="pln-tbtn" data-act="templates" data-key="templates" aria-haspopup="menu" aria-expanded="false">`
            + `${esc(strings.lists.new.fromTemplate)}<span class="pln-caret" aria-hidden="true">▾</span></button>`;
    },

    /** Over the builder of a rule started from a template: "From template: {name} · Drop the template" (§7). */
    newPersonListFromHtml(): string {
        const st = state;
        if (st?.origin?.by !== 'template' || st.mode !== 'new') return '';
        const t = strings.lists.templates;
        const [before, after = ''] = t.from('\u0001').split('\u0001');
        return `<div class="pln-from">${esc(before)}<b>${esc(st.origin.name)}</b>${esc(after)}`
            + `<button type="button" class="pl-link pln-link" data-act="template-drop" data-key="template-drop">${esc(t.cancel)}</button></div>`;
    },

    /** The templates' menu (§7): own ones first (with ⋯), then the built-in ones by their groups; no counts. */
    openNewPersonListTemplates(anchor: HTMLElement): void {
        const st = state;
        if (!st || st.mode !== 'new') return;
        const t = strings.lists.templates;
        const index = DataManager.getLineageIndex();
        const { own, builtin } = offeredTemplates();
        const needText = (root: RuleGroup | null): string | undefined => {
            const need = root ? needOf(root) : null;
            return need === 'person' ? t.needsPerson : need === 'place' ? t.needsPlace : undefined;
        };
        const rows: RuleMenuRow[] = [];
        own.forEach((x, i) => {
            const need = needText(x.root);
            rows.push({
                id: `own:${x.id}`, label: x.name, sub: customLabel(x.root, index), more: t.more,
                ...(need ? { need } : {}), ...(i === 0 ? { head: t.group.own } : {}),
            });
        });
        let last = '';
        for (const b of builtin) {
            const words = t[b.id];
            const need = needText(templateRoot(b.id));
            rows.push({
                id: b.id, label: words.name, sub: words.sub,
                ...(need ? { need } : {}), ...(b.group !== last ? { head: t.group[b.group] } : {}),
            });
            last = b.group;
        }
        this.openRuleMenu(anchor, t.menuTitle, rows, (id) => this.applyNewPersonListTemplate(id), {
            cls: 'plr-menu--tpl',
            onMore: (id) => this.openNewPersonListTemplateActions(anchor, id.replace(/^own:/, '')),
        });
    },

    /**
     * A template chosen (§7): the custom rule with its conditions, the name
     * the template's (until typed over), the first missing parameter focused
     * and its choice open (the person's search).
     */
    applyNewPersonListTemplate(id: string): void {
        const st = state;
        if (!st || st.mode !== 'new') return;
        const ownId = id.startsWith('own:') ? id.slice(4) : null;
        const own = ownId ? SettingsManager.getListTemplates().find(x => x.id === ownId) : null;
        const root = own ? cloneRuleNode(own.root) : templateRoot(id);
        if (!root) return;
        const name = own ? own.name : (strings.lists.templates as unknown as Record<string, { name: string }>)[id]?.name ?? id;
        this.closeRuleMenu();
        st.origin = { by: 'template', template: id, name, at: new Date().toISOString() };
        st.tplNeed = needOf(root);
        st.rb = newRuleBuilder(root, st.listId);
        const miss = firstIncomplete(st.rb.root);
        const missCond = miss ? nodeAt(st.rb.root, miss.path) : null;
        const ctl = missCond?.t === 'cond' ? ruleCondEditor(missCond.c)?.firstControl : undefined;
        st.rb.focus = miss ? { path: miss.path, ...(ctl ? { ctl } : {}) } : { path: '0' };
        this.setNewPersonListOpt('custom');
        if (miss && ctl) {
            const el = document.querySelector<HTMLElement>(`#${st.overlayId} .plr-row[data-path="${CSS.escape(miss.path)}"] [data-pc="${CSS.escape(ctl)}"]`);
            el?.click();
        }
    },

    /** "Drop the template": an empty builder, no origin; the name follows the rule again (§7). */
    dropNewPersonListTemplate(): void {
        const st = state;
        if (!st || st.origin?.by !== 'template') return;
        this.closeRuleMenu();
        st.origin = null;
        st.tplNeed = null;
        st.rb = newRuleBuilder(emptyRuleRoot(), st.listId);
        st.rb.focus = { add: '' };
        this.setNewPersonListOpt('custom');
    },

    /** An own template's ⋯: Rename / Delete (with Undo). */
    openNewPersonListTemplateActions(anchor: HTMLElement, id: string): void {
        const tpl = SettingsManager.getListTemplates().find(x => x.id === id);
        if (!tpl || !anchor.isConnected) return;
        const m = strings.lists.menu;
        this.openRuleMenu(anchor, tpl.name, [
            { id: 'rename', label: `${m.rename}…` },
            { id: 'delete', label: m.delete, danger: true },
        ], (act) => {
            if (act === 'rename') { this.openListTemplateNameDialog({ renameId: id, opener: anchor }); return; }
            const all = SettingsManager.getListTemplates();
            const at = all.findIndex(x => x.id === id);
            if (at < 0) return;
            const gone = all[at];
            SettingsManager.setListTemplates(all.filter(x => x.id !== id));
            this.showToast(strings.lists.templates.deleted(gone.name), 6000, {
                // Over the dialog: its Undo can be pressed.
                kind: 'over-dialog',
                clearOf: '.pln-foot',
                action: {
                    label: strings.undo.undo,
                    run: () => {
                        const now = SettingsManager.getListTemplates();
                        if (now.some(x => x.id === gone.id)) return;
                        now.splice(Math.min(at, now.length), 0, gone);
                        SettingsManager.setListTemplates(now);
                        if (state) this.renderNewPersonList();
                    },
                },
            });
            if (state) this.renderNewPersonList();
            document.querySelector<HTMLElement>(`#${state?.overlayId ?? NEW_ID} .pln-tbtn, #${state?.overlayId ?? NEW_ID} .pln-more`)?.focus({ preventScroll: true });
        });
    },

    /**
     * The small dialog "Save as template" (the rule without its people,
     * places and lists, D5; the name the list's) or "Rename template": a
     * name another template has is framed and the next free one suggested;
     * Save takes the suggested one.
     */
    openListTemplateNameDialog(o: { renameId?: string; opener: HTMLElement | null }): void {
        const st = state;
        const rename = o.renameId ? SettingsManager.getListTemplates().find(x => x.id === o.renameId) ?? null : null;
        if (!rename && !st?.rb) return;
        const root = rename ? null : cloneRuleNode(st!.rb!.root);
        if (root && !root.items.length) return;
        document.getElementById(TPL_ID)?.remove();
        const t = strings.lists.templates;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active plt-overlay';
        overlay.id = TPL_ID;
        const start = rename ? rename.name : st!.name.trim();
        overlay.innerHTML = `<div class="modal modal--sm plt-modal" role="dialog" aria-modal="true" aria-labelledby="plt-title" data-dialog-kind="decision" data-skeleton="done">`
            + `<div class="modal-header"><h2 id="plt-title">${esc(rename ? t.renameTitle : t.saveTitle)}</h2>`
            + `<button type="button" class="close-btn" data-dismiss data-act="tpl-cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content"><div class="pln-field"><label class="pln-label" for="plt-name">${esc(t.name)}</label>`
            + `<input type="text" id="plt-name" class="pln-name" maxlength="120" autocomplete="off" spellcheck="false" value="${esc(start)}" aria-describedby="plt-err">`
            + `<p class="pln-err" id="plt-err" hidden></p></div>`
            + (rename ? '' : `<p class="plt-note">${esc(t.saveNote)}</p>`) + `</div>`
            + `<div class="buttons"><button type="button" class="secondary" data-dismiss data-act="tpl-cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="button" class="primary" data-act="tpl-save">${esc(strings.buttons.save)}</button></div></div>`;
        const input = overlay.querySelector<HTMLInputElement>('#plt-name')!;
        const err = overlay.querySelector<HTMLElement>('#plt-err')!;
        const saveBtn = overlay.querySelector<HTMLButtonElement>('[data-act="tpl-save"]')!;
        const check = (): string => {
            const typed = input.value.trim();
            const free = typed ? freeTemplateName(typed, rename?.id ?? null) : '';
            const taken = !!typed && free !== typed;
            input.classList.toggle('is-taken', taken);
            input.setAttribute('aria-invalid', String(taken));
            err.hidden = !taken;
            err.textContent = taken ? t.dup(free) : '';
            saveBtn.disabled = !typed;
            return free;
        };
        const close = (): void => {
            overlay.remove();
            this.dialogStack = this.dialogStack.filter(d => d !== TPL_ID);
            if (o.opener?.isConnected) o.opener.focus({ preventScroll: true });
            else document.querySelector<HTMLElement>(`#${state?.overlayId ?? NEW_ID} .pln-more, #${state?.overlayId ?? NEW_ID} .pln-tbtn`)?.focus({ preventScroll: true });
        };
        const save = (): void => {
            const name = check();
            if (!name) return;
            const all = SettingsManager.getListTemplates();
            if (rename) {
                SettingsManager.setListTemplates(all.map(x => x.id === rename.id ? { ...x, name } : x));
            } else if (root) {
                const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
                SettingsManager.setListTemplates([...all, makeListTemplate(id, name, root, new Date().toISOString())]);
            }
            close();
            if (state) this.renderNewPersonList();
        };
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
        overlay.addEventListener('click', (e) => {
            const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
            if (act === 'tpl-cancel') close();
            else if (act === 'tpl-save') save();
        });
        input.addEventListener('input', () => { check(); });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); save(); }
        });
        document.body.appendChild(overlay);
        this.pushDialog(TPL_ID);
        check();
        input.focus({ preventScroll: true });
        input.select();
    },

    /**
     * More rows of the custom rule's ⋯ (`.pln-more`) before "Clear the rule":
     * Save as template… (§7), on a phone also Start from a template… and Show
     * in the tree (§14). Each row's id goes to newPersonListMoreAction.
     */
    newPersonListMoreRows(): RuleMenuRow[] {
        const st = state;
        // The templates and "Show in the tree" are of people.
        if (!st?.rb || st.kind !== 'people') return [];
        const t = strings.lists.templates;
        const rows: RuleMenuRow[] = [];
        if (phoneBar()) {
            if (this.newPersonListTemplateHtml()) rows.push({ id: 'templates', label: t.startMore });
            const n = ruleBuilderBlock(st.rb) === null ? ruleBuilderCounts(st.rb).total : 0;
            rows.push({ id: 'show-tree', label: strings.lists.rules.showInTree, ...(n ? {} : { disabled: true }) });
        }
        rows.push({ id: 'save-template', label: t.saveAs, ...(st.rb.root.items.length ? {} : { disabled: true }) });
        return rows;
    },

    /** A row of the custom rule's ⋯ other than "Clear the rule". */
    newPersonListMoreAction(id: string): void {
        const more = state ? document.querySelector<HTMLElement>(`#${state.overlayId} .pln-more`) : null;
        if (id === 'show-tree') this.showNewPersonListInTree();
        else if (id === 'templates' && more) this.openNewPersonListTemplates(more);
        else if (id === 'save-template') this.openListTemplateNameDialog({ opener: more });
    },

    /**
     * "Show in the tree" (§6): the dialog (and the Lists of people under it)
     * hidden, not closed; the Family view (switched to when another view is
     * on); the rule's people highlighted with "Back to the rule". Back, × and
     * Escape end the highlight, return the view and show the dialog again as
     * it was, the focus on "Show in the tree".
     */
    showNewPersonListInTree(): void {
        const st = state;
        if (!st?.rb || preview || ruleBuilderBlock(st.rb) !== null) return;
        const ids = customPersonIds(DataManager.getLineageIndex(), { v: 1, root: st.rb.root }, { now: Date.now() }, st.listId ?? undefined);
        if (!ids.length) return;
        this.closeRuleMenu();
        const overlays = [...document.querySelectorAll<HTMLElement>('.modal-overlay.active')];
        for (const o of overlays) { o.classList.remove('active'); o.hidden = true; }
        const view = TreeRenderer.getViewMode();
        preview = { overlays, stack: [...this.dialogStack], view: view === 'family' ? null : view };
        this.dialogStack = [];
        if (view !== 'family') TreeRenderer.setViewMode('family');
        const r = strings.lists.rules;
        this.highlightGroup({
            kind: 'rulePreview', title: (n: number) => r.preview(n), personIds: ids, recount: null, cite: false,
            returnTo: () => this.backToNewPersonList(), returnLabel: r.backToRule,
        });
    },

    /** Back from the rule's preview in the tree: the view as it was, the dialog shown again. */
    backToNewPersonList(): void {
        const p = preview;
        if (!p) return;
        preview = null;
        if (p.view) TreeRenderer.setViewMode(p.view);
        for (const o of p.overlays) {
            if (!o.isConnected) continue;
            o.hidden = false;
            o.classList.add('active');
        }
        this.dialogStack = [...p.stack, ...this.dialogStack.filter(d => !p.stack.includes(d))];
        const st = state;
        const modal = st ? document.querySelector<HTMLElement>(`#${st.overlayId} .pln-modal`) : null;
        const btn = modal?.querySelector<HTMLElement>('[data-act="show-tree"]:not([hidden])') ?? modal?.querySelector<HTMLElement>('.pln-more');
        btn?.focus({ preventScroll: true });
        // The dialogs shown again count as opened (dialog-focus, after these class changes): each would take the
        // focus to its first field, so the focus goes back to "Show in the tree" once that has run.
        queueMicrotask(() => { if (btn?.isConnected) btn.focus({ preventScroll: true }); });
    },

    /** The custom rule: "Based on: Custom rule ▾", the template button, ⋯, then the builder (with ⋯ alone, ⋯ is in the builder's first row). */
    newPersonListRuleHtml(): string {
        const st = state!;
        const t = strings.lists;
        // A list of items goes back to its tiles only while it is being made (it keeps no other rule); it has no templates.
        const by = st.kind !== 'people' && !st.kinds ? '' : `<span class="pln-legend pln-by-k" id="pln-based">${esc(t.new.basedOn)}:</span>`
            + `<button type="button" class="pln-ctl pln-bybtn" data-act="by" data-key="by" aria-haspopup="menu" aria-expanded="false">`
            + `<span class="pln-ctl-t">${esc(t.new.customRule)}</span><span class="pln-caret" aria-hidden="true">▾</span></button>`;
        return `<div class="pln-by${by ? '' : ' pln-by--bare'}">${by}`
            + `<span class="pln-by-gap"></span>${st.mode === 'new' && st.kind === 'people' ? this.newPersonListTemplateHtml() : ''}`
            + `<button type="button" class="pln-more" data-act="more" data-key="more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t.rules.more)}"><span aria-hidden="true">⋯</span></button>`
            + `</div>`
            + this.newPersonListFromHtml()
            + this.ruleBuilderHtml();
    },

    /** The rule choice: one tile per option, the chosen one with its controls; the count on the right. */
    newPersonListOptionsHtml(): string {
        const st = state!;
        if (st.opt === 'custom') return this.newPersonListRuleHtml();
        if (st.opt === 'agent') return this.newPersonListAgentHtml();
        const t = strings.lists;
        const n = t.new;
        const opts: Array<[Opt, string, string]> = [];
        const kind = st.kind;
        if (kind !== 'people') {
            const tiles = itemOpts(kind);
            for (const o of tiles) opts.push([o, itemOptLabel(kind, o), o === 'empty' ? t.items.tile.emptySub[kind] : '']);
            if (tiles.length > 1) opts.push(['custom', n.customRule, n.customRuleSub]);
            return this.newPersonListTilesHtml(opts, rodChoices(), null);
        }
        if (st.mode !== 'edit') opts.push(['empty', n.empty, n.emptySub]);
        const rods = rodChoices();
        opts.push(['rods', n.rod, ''], ['ancestors', n.anc, ''], ['descendants', n.des, '']);
        if (offeredResearchLines(st.lineId).length) opts.push(['line', n.line, '']);
        opts.push(['added', n.added, '']);
        opts.push(['custom', n.customRule, n.customRuleSub]);
        // The last tile (spec 190 §1): a list from the agent, only where it can be given (greyed while the research is off).
        const agentGate = st.mode === 'new' ? this.listAgentGate() : null;
        if (agentGate) opts.push(['agent', t.agent.tile, agentGate === 'offRun' ? t.agent.offRun : t.agent.tileSub]);
        return this.newPersonListTilesHtml(opts, rods, agentGate);
    },

    /** The tiles drawn: the label, what it means, the chosen one's controls, how many it gives. */
    newPersonListTilesHtml(opts: ReadonlyArray<[Opt, string, string]>, rods: ReturnType<typeof rodChoices>, agentGate: string | null): string {
        const st = state!;
        const t = strings.lists;
        const n = t.new;
        const items = st.kind !== 'people';
        const tpl = st.mode === 'new' && !items ? this.newPersonListTemplateHtml() : '';
        let html = `<div class="pln-tline"><div class="pln-legend" id="pln-based">${esc(n.basedOn)}</div>${tpl}</div>`
            + `<div class="pln-opts" role="radiogroup" aria-labelledby="pln-based">`;
        for (const [opt, label, sub] of opts) {
            const on = st.opt === opt;
            const disabled = ((opt === 'rods' || opt === 'iRod') && !rods.big.length && !rods.small.length) || (opt === 'agent' && agentGate === 'offRun');
            const rule = ruleOf(st, opt);
            const root = items && opt !== 'custom' ? itemRootOf(st, opt) : null;
            const count = items ? (root ? itemTileCount(st, root) : '–') : opt === 'empty' ? (st.given ? t.persons(st.given.length) : '–') : opt !== 'custom' && rule ? t.persons(ruleCount(st, rule)) : '–';
            html += `<div class="pln-opt sel-opt${on ? ' is-on' : ''}" data-sel-form="tile" data-opt="${opt}"${disabled ? ' aria-disabled="true"' : ''}>`
                + `<input type="radio" class="pln-radio" name="pln-rule" id="pln-o-${opt}" value="${opt}" data-key="opt-${opt}"${on ? ' checked' : ''}${disabled ? ' disabled' : ''}${items ? ` aria-describedby="pln-c-${opt}"` : ''}>`
                + `<div class="pln-opt-mid"><label class="pln-opt-label" for="pln-o-${opt}">${esc(label)}${opt === 'agent' ? agentBadge() : ''}</label>`
                + (sub ? `<span class="pln-opt-sub">${esc(sub)}</span>` : '')
                + (on ? this.newPersonListControlsHtml(opt, rods) : '')
                + `</div><span class="pln-count"${items ? ` id="pln-c-${opt}"` : ''} data-count="${opt}">${esc(count)}</span></div>`;
        }
        return html + `</div>`;
    },

    /** The controls of the chosen option. */
    newPersonListControlsHtml(opt: Opt, rods: ReturnType<typeof rodChoices>): string {
        const st = state!;
        const n = strings.lists.new;
        const select = (ctl: string, label: string, options: string): string =>
            `<select class="pln-ctl pln-select" data-ctl="${ctl}" data-key="ctl-${ctl}" aria-label="${esc(label)}">${options}</select>`;
        const option = (value: string | number, label: string, on: boolean): string =>
            `<option value="${esc(String(value))}"${on ? ' selected' : ''}>${esc(label)}</option>`;
        switch (opt) {
            case 'empty':
            case 'iPic': return '';
            case 'iList': {
                const rows = tilePeopleLists().map(l => option(l.id, `${listDisplayName(l)} (${DataManager.getPersonListIds(l.id).length})`, l.id === st.peopleListId));
                return `<div class="pln-ctls">${select('people-list', itemOptLabel(st.kind as ItemListKind, opt), rows.join(''))}</div>`;
            }
            case 'iRod':
            case 'rods': {
                const row = (r: { id: string; label: string; members: number }): string => option(r.id, `${r.label} (${r.members})`, r.id === st.rodId);
                const other = rods.small.length ? `<optgroup label="${esc(strings.familyPages.otherFams)}">${rods.small.map(row).join('')}</optgroup>` : '';
                return `<div class="pln-ctls">${select('rod', opt === 'iRod' && st.kind !== 'people' ? itemOptLabel(st.kind, opt) : n.rod, rods.big.map(row).join('') + other)}</div>`;
            }
            case 'ancestors':
            case 'descendants': {
                const p = personOf(st.personId);
                const years = p ? cardYears(p, false, 'signs') : '';
                const text = p ? (years ? `${shownName(p)} · ${years}` : shownName(p)) : n.choosePerson;
                const person = `<button type="button" class="pln-ctl pln-person" data-act="person" data-key="ctl-person" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(`${n.person}: ${text}`)}">`
                    + `<span class="pln-ctl-t">${esc(text)}</span><span class="pln-caret" aria-hidden="true">▾</span></button>`;
                let gens = option(0, n.all, st.gens === 0);
                for (let g = 1; g <= Math.max(MAX_GENERATIONS, st.gens); g++) gens += option(g, n.gens(g), st.gens === g);
                // §1.5: the builder with one Family of a person (the same people to start with).
                const more = st.mode !== 'save' ? `<button type="button" class="pl-link pln-famlink" data-act="family-more" data-key="family-more">${esc(n.moreFamily)}</button>` : '';
                return `<div class="pln-ctls">${person}${select('gens', n.generations, gens)}</div>${more}`;
            }
            case 'line':
                return `<div class="pln-ctls">${select('line', n.line, offeredResearchLines(st.lineId).map(l => option(l.id, `${l.id} ${l.name}`, l.id === st.lineId)).join(''))}</div>`;
            case 'custom':
            case 'agent': return '';
            case 'added': {
                const periods = PERIODS.map(d => option(d, n.period(d), !st.customDays && st.days === d)).join('') + option('custom', n.custom, st.customDays);
                const days = st.customDays
                    ? `<input type="number" class="pln-ctl pln-days" data-ctl="days" data-key="ctl-days" min="1" max="${MAX_DAYS}" step="1" inputmode="numeric" value="${st.days}" aria-label="${esc(n.days)}">`
                    : '';
                return `<div class="pln-ctls">${select('period', n.periodLabel, periods)}${days}</div>`;
            }
        }
    },

    /** Save as list: how many people are saved (and a pinned row left out). */
    newPersonListSaveHtml(): string {
        const st = state!;
        const t = strings.lists;
        const index = DataManager.getLineageIndex();
        const n = st.given ? st.given.length : st.saveRule ? ruleCount(st, st.saveRule)
            : st.saveCustom ? customPersonIds(index, { v: 1, root: st.saveCustom }, { now: Date.now() }).length : 0;
        // A custom rule says what it keeps: "17 people · Family: …, circle 2" (spec 164 §7).
        const sentence = st.source === 'table' ? t.save.count(n) : st.source === 'unions' ? t.save.unions(n)
            : st.saveCustom ? `${t.persons(n)} · ${customLabel(st.saveCustom, index)}` : t.persons(n);
        let html = `<p class="pln-sentence" data-count="save">${esc(sentence)}</p>`;
        if (st.pinOut) html += `<p class="pln-sentence pln-sentence--warn" role="note">${esc(t.save.pinOut(st.pinOut))}</p>`;
        return html;
    },

    /** "Keep up to date" (a Table view: "Keep in line with the filter") with its sentence. */
    newPersonListKeepHtml(): string {
        const st = state!;
        const t = strings.lists;
        const filter = st.source === 'table' || st.source === 'unions';
        const label = filter ? t.save.keepFilter : t.keep;
        const sub = filter ? (st.dynamic ? t.save.keepFilterOn : t.save.keepFilterOff) : st.kind !== 'people' ? (st.dynamic ? t.items.keepOn : t.items.keepOff)[st.kind] : (st.dynamic ? t.keepOn : t.keepOff);
        const off = !canKeep(st);
        return `<div class="pln-keep${off ? ' is-off' : ''}"><button type="button" class="pln-switch" role="switch" data-act="keep" data-key="keep"`
            + ` aria-checked="${st.dynamic}" aria-labelledby="pln-keep-t" aria-describedby="pln-keep-s"${off ? ' aria-disabled="true"' : ''}>`
            + `<span class="pln-switch-track" aria-hidden="true"></span></button>`
            + `<div class="pln-keep-text"><span class="pln-keep-t" id="pln-keep-t">${esc(label)}</span><span class="pln-keep-s" id="pln-keep-s">${esc(sub)}</span></div></div>`;
    },

    /** The name's check (§16c): a taken name is framed and the next free one suggested; Create needs a name and a rule. */
    updateNewPersonListName(): void {
        const st = state;
        const modal = document.querySelector<HTMLElement>(`#${st?.overlayId} .pln-modal`);
        if (!st || !modal) return;
        const input = modal.querySelector<HTMLInputElement>('#pln-name');
        const err = modal.querySelector<HTMLElement>('#pln-name-err');
        const name = st.name.trim();
        const agent = st.opt === 'agent' && st.mode === 'new';
        // A list from the agent (spec 190 §4): also a name the research said it has, or one of a list still being made.
        const taken = !!name && (DataManager.isPersonListNameTaken(name, st.listId ?? undefined) || (agent && this.newListAgentNameTaken(name)));
        if (input && err) {
            input.setAttribute('aria-invalid', String(taken));
            input.classList.toggle('is-taken', taken);
            err.hidden = !taken;
            err.textContent = !taken ? ''
                : strings.lists.save.dup(agent ? this.newListAgentSuggest(name) : DataManager.suggestPersonListName(name, st.listId ?? undefined));
        }
        if (agent) {
            // The task cannot be given without a brief, over 2 000 characters, with a taken name or the research off:
            // the reason in the footer and the button's title; an empty name only greys it. Busy: the button is the busy state's.
            const why = this.newListAgentWhy(taken);
            const sending = this.newListAgentSending();
            const create = modal.querySelector<HTMLButtonElement>('[data-act="create"]');
            if (create && !sending) {
                create.disabled = !name || !!why;
                if (why) create.title = why; else create.removeAttribute('title');
            }
            const whyEl = modal.querySelector<HTMLElement>('.pa-why');
            if (whyEl) whyEl.textContent = sending ? '' : why ?? '';
            return;
        }
        // A custom rule: complete, or the reason it cannot be saved yet (in the footer and the button's title).
        const block = st.opt === 'custom' && st.mode !== 'save' ? (st.rb ? ruleBuilderBlock(st.rb) : strings.lists.rules.noConditions) : null;
        const ready = (st.mode === 'edit' || !!name)
            && (st.mode === 'save' ? (!!st.saveRule || !!st.saveCustom || !!st.given)
                : st.opt === 'custom' ? block === null
                    : st.opt === 'empty' || !!(st.kind === 'people' ? currentRule(st) : itemRootOf(st, st.opt)));
        const create = modal.querySelector<HTMLButtonElement>('[data-act="create"]');
        if (create) {
            create.disabled = !ready;
            if (block) create.title = block; else create.removeAttribute('title');
        }
        const total = modal.querySelector<HTMLElement>('.pln-total');
        if (total && st.rb) {
            const r = strings.lists.rules;
            const n = block === null ? ruleBuilderCounts(st.rb).total : null;
            const busy = block === null && ruleBuilderCountsBusy(st.rb);
            const say = st.kind === 'people' ? { match: r.match, nobody: r.nobody, previous: r.previous }
                : { match: r.matchN[st.kind], nobody: r.nobodyN[st.kind], previous: r.previousN[st.kind] };
            // Not read from the research yet: neither a count nor "No house matches".
            const known = ruleBuilderKnown(st.rb);
            total.classList.toggle('is-block', block !== null);
            total.classList.toggle('is-busy', busy);
            // A slow count: "Counting…" and, quietly, the total so far (§6); no spinner.
            if (busy && known) total.innerHTML = `<span>${esc(r.computing)}</span> <span class="pln-prev">${esc(say.previous(n ?? 0))}</span>`;
            else total.textContent = block ?? (!known ? r.unknownNow : n ? say.match(n) : say.nobody);
            const show = modal.querySelector<HTMLElement>('[data-act="show-tree"]');
            if (show) show.hidden = !n;
        }
    },

    onNewPersonListClick(e: MouseEvent): void {
        const st = state;
        if (!st) return;
        const target = e.target as HTMLElement;
        const el = target.closest<HTMLElement>('[data-act]');
        const act = el?.dataset.act;
        // The tile "Brief for the agent" (spec 190 §2): its examples, highlight and stop; the name follows the brief.
        if (st.opt === 'agent' && this.newListAgentClick(act ?? '', el ?? target, () => this.newPersonListRuleChanged())) return;
        if (this.ruleBuilderClick(e)) return;
        if (act === 'cancel') { this.requestCloseNewPersonList(); return; }
        if (act === 'show-tree') { this.showNewPersonListInTree(); return; }
        if (act === 'create') { this.saveNewPersonList(); return; }
        if (act === 'kind') { this.setNewPersonListKind(el!.dataset.kind as NewKind); return; }
        if (act === 'keep') {
            if (el!.getAttribute('aria-disabled') === 'true') return;
            st.dynamic = !st.dynamic;
            this.renderNewPersonList();
            return;
        }
        if (act === 'person') { this.openNewPersonListPicker(el!); return; }
        if (act === 'family-more') { this.newPersonListToFamily(); return; }
        if (act === 'by') { this.openNewPersonListByMenu(el!); return; }
        if (act === 'more') { this.openNewPersonListMoreMenu(el!); return; }
        if (act === 'templates') { this.openNewPersonListTemplates(el!); return; }
        if (act === 'template-drop') { this.dropNewPersonListTemplate(); return; }
        // A click anywhere on a tile (not on its controls) chooses it.
        const tile = target.closest<HTMLElement>('.pln-opt');
        if (tile && !target.closest('select, input, button, label') && tile.getAttribute('aria-disabled') !== 'true') {
            const opt = tile.dataset.opt as Opt;
            if (opt !== st.opt) this.setNewPersonListOpt(opt);
            tile.querySelector<HTMLElement>('.pln-radio')?.focus({ preventScroll: true });
        }
    },

    onNewPersonListChange(e: Event): void {
        const st = state;
        if (!st) return;
        if (st.opt === 'agent' && this.newListAgentChange(e.target as HTMLElement)) return;
        if (this.ruleBuilderChange(e)) return;
        const el = e.target as HTMLInputElement | HTMLSelectElement;
        if (el.classList.contains('pln-radio')) {
            this.setNewPersonListOpt(el.value as Opt);
            return;
        }
        switch (el.dataset.ctl) {
            case 'rod': st.rodId = el.value; break;
            case 'people-list': st.peopleListId = el.value; break;
            case 'gens': st.gens = Number(el.value) || 0; break;
            case 'line': st.lineId = el.value; break;
            case 'period':
                if (el.value === 'custom') st.customDays = true;
                else { st.customDays = false; st.days = Number(el.value) || 30; }
                break;
            case 'days': {
                // Fired on leaving the field, often by pressing Create: a new render here would swallow
                // that click, so the field keeps its node and only the value and the counts change.
                const d = Math.round(Number(el.value));
                st.days = Number.isFinite(d) ? Math.min(MAX_DAYS, Math.max(1, d)) : st.days;
                if (el.value !== String(st.days)) el.value = String(st.days);
                this.refreshNewPersonListCounts();
                return;
            }
            default: return;
        }
        this.newPersonListRuleChanged();
        if (el.dataset.ctl === 'period' && st.customDays) {
            document.querySelector<HTMLInputElement>(`#${st.overlayId} .pln-days`)?.focus();
        }
    },

    onNewPersonListInput(e: Event): void {
        const st = state;
        const el = e.target as HTMLInputElement;
        if (!st) return;
        if (st.opt === 'agent' && this.newListAgentInput(el)) {
            // The brief typed: the name follows it until typed over.
            if (el.id === 'pa-req' && !st.nameTouched) {
                st.name = defaultName(st);
                const input = document.querySelector<HTMLInputElement>(`#${st.overlayId} #pln-name`);
                if (input) input.value = st.name;
            }
            this.updateNewPersonListName();
            return;
        }
        if (this.ruleBuilderInput(e)) return;
        if (el.id === 'pln-name') {
            st.name = el.value;
            st.nameTouched = el.value.trim() !== '';
            this.updateNewPersonListName();
            return;
        }
        if (el.dataset.ctl === 'days') {
            const d = Math.round(Number(el.value));
            if (!el.value || !Number.isFinite(d) || d < 1) return;
            st.days = Math.min(MAX_DAYS, d);
            this.refreshNewPersonListCounts();
        }
    },

    onNewPersonListKey(e: KeyboardEvent): void {
        const st = state;
        if (!st) return;
        const el = e.target as HTMLElement;
        // Ctrl+Z (⌘Z) outside a text field: the builder's last step back, never the tree's undo.
        if (st.opt === 'custom' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
            const typing = (el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio') || el instanceof HTMLTextAreaElement;
            if (!typing) {
                e.preventDefault();
                e.stopPropagation();
                this.ruleBuilderUndo();
                return;
            }
        }
        if (el.dataset.act === 'kind') {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            this.setNewPersonListKind(NEW_KINDS[(NEW_KINDS.indexOf(st.kind) + step + NEW_KINDS.length) % NEW_KINDS.length]!);
            return;
        }
        if (this.ruleBuilderKey(e)) return;
        if (e.key !== 'Enter') return;
        // Ctrl+Enter (⌘Enter) in the brief: Create list, as in a task for the agent.
        if (el.id === 'pa-req') {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const create = document.querySelector<HTMLButtonElement>(`#${st.overlayId} [data-act="create"]`);
            if (create && !create.disabled) this.saveNewPersonList();
            return;
        }
        if (el.id === 'pln-name' || el.classList.contains('pln-days')) {
            e.preventDefault();
            if (el.classList.contains('pln-days')) (el as HTMLInputElement).blur();
            const create = document.querySelector<HTMLButtonElement>(`#${st.overlayId} [data-act="create"]`);
            if (create && !create.disabled) this.saveNewPersonList();
        }
    },

    /** People, houses or files: each kind has its own choice; back at one, it is as it was left. */
    setNewPersonListKind(kind: NewKind): void {
        const st = state;
        if (!st || !st.kinds || kind === st.kind || (st.opt === 'agent' && this.newListAgentSending())) return;
        this.closeRuleMenu();
        st.parked[st.kind] = choiceOf(st);
        st.kind = kind;
        Object.assign(st, st.parked[kind] ?? freshChoice());
        delete st.parked[kind];
        if (st.opt === 'custom' && st.rb) this.newPersonListAttachRule(st.rb);
        else this.ruleBuilderDetach();
        if (!st.nameTouched) st.name = defaultName(st);
        this.renderNewPersonList();
        document.querySelector<HTMLElement>(`#${st.overlayId} [data-key="kind-${kind}"]`)?.focus({ preventScroll: true });
    },

    /** The files are told otherwise than before: the tiles of a list of materials say the counts of now, and a tile with nothing for it goes. */
    newPersonListFactsChanged(): void {
        const st = state;
        if (st?.kind !== 'media' || st.mode === 'save' || st.opt === 'custom') return;
        const box = document.querySelector<HTMLElement>(`#${st.overlayId} .pln-opts`);
        if (!box) return;
        const tiles = itemOpts(st.kind);
        const drawn = [...box.querySelectorAll<HTMLElement>('.pln-opt')].map(el => el.dataset.opt!).filter(o => o !== 'custom');
        if (tiles.join() !== drawn.join()) {
            if (!tiles.includes(st.opt)) { this.setNewPersonListOpt('empty'); return; }
            this.renderNewPersonList();
            return;
        }
        for (const opt of tiles) {
            const root = itemRootOf(st, opt);
            const count = box.querySelector<HTMLElement>(`.pln-count[data-count="${opt}"]`);
            if (count && root) count.textContent = itemTileCount(st, root);
        }
    },

    setNewPersonListOpt(opt: Opt): void {
        const st = state;
        if (!st) return;
        if (opt === 'custom' && !st.rb) {
            // The builder starts from the tile's rule when it is complete (the same people), else empty.
            const rule = st.kind === 'people' ? ruleOf(st, st.opt) : null;
            const given = rule ? { t: 'group' as const, op: 'all' as const, items: [ruleToCustom(rule, DataManager.getLineageIndex())] } : itemRootOf(st, st.opt);
            const root: RuleGroup = given ?? emptyRuleRoot();
            st.rb = newRuleBuilder(root, st.listId, null, st.kind);
            st.rb.focus = given ? { path: '0' } : { add: '' };
        }
        if (opt === 'custom' && st.rb) this.newPersonListAttachRule(st.rb);
        else if (st.opt === 'custom') {
            // Back to a tile: a one-condition rule it knows gives its parameters.
            this.closeRuleMenu();
            const tile = st.rb && st.kind !== 'people' ? itemTileOf(st.rb.root) : null;
            if (tile?.opt === opt) {
                if (tile.rodId) st.rodId = tile.rodId;
                if (tile.peopleListId) st.peopleListId = tile.peopleListId;
            }
            const simple = st.rb && st.kind === 'people' ? customToRule(st.rb.root) : null;
            if (simple) this.newPersonListTakeRule(simple, opt);
        }
        st.opt = opt;
        if (!canKeep(st)) st.dynamic = false;
        this.newPersonListRuleChanged();
        if (opt !== 'custom') {
            document.querySelector<HTMLElement>(`#${st.overlayId} .pln-opt[data-opt="${opt}"] .pln-radio`)?.focus({ preventScroll: true });
        }
    },

    /** A one-condition rule's parameters into the tile it belongs to (only when it is that tile). */
    newPersonListTakeRule(rule: PersonListRule, opt: Opt): void {
        const st = state;
        if (!st) return;
        switch (rule.kind) {
            case 'rods': if (opt === 'rods' && rule.rodIds[0]) st.rodId = rule.rodIds[0]; break;
            case 'ancestors':
            case 'descendants':
                if (opt === rule.kind) {
                    if (personOf(rule.personId)) st.personId = rule.personId;
                    st.gens = rule.generations ?? 0;
                }
                break;
            case 'line': if (opt === 'line') st.lineId = rule.directionId; break;
            case 'added':
                if (opt === 'added') {
                    st.days = rule.days;
                    st.customDays = !(PERIODS as readonly number[]).includes(rule.days);
                }
                break;
            default: break;
        }
    },

    /**
     * "More options: family of a person…" (§1.5): the builder with one Family
     * of a person – ancestors: up the generations, down 0; descendants the
     * other way round; the direct line, both parents, no spouses.
     */
    newPersonListToFamily(): void {
        const st = state;
        const p = st ? personOf(st.personId) : null;
        if (!st || !p || (st.opt !== 'ancestors' && st.opt !== 'descendants')) return;
        const g: number | 'all' = st.gens || 'all';
        const root: RuleGroup = {
            t: 'group', op: 'all', items: [{
                t: 'cond', c: 'family', p: {
                    personId: p.id, personName: shownName(p), via: 'both', width: 'line', spouses: 'none',
                    up: st.opt === 'ancestors' ? g : 0, down: st.opt === 'descendants' ? g : 0,
                },
            }],
        };
        const before = st.rb;
        st.rb = newRuleBuilder(root, st.listId, before?.start ?? null);
        st.rb.focus = { path: '0' };
        this.setNewPersonListOpt('custom');
    },

    /** "Custom rule ▾": back to a tile (the custom rule stays until the dialog closes). */
    openNewPersonListByMenu(anchor: HTMLElement): void {
        const st = state;
        if (!st) return;
        const n = strings.lists.new;
        if (st.kind !== 'people') {
            const kind = st.kind;
            const none = !st.rodId;
            const tiles = itemOpts(kind).map((o): RuleMenuRow => ({ id: o, label: itemOptLabel(kind, o), checked: false, ...(o === 'iRod' && none ? { disabled: true } : {}) }));
            this.openRuleMenu(anchor, n.basedOn, [...tiles, { id: 'custom', label: n.customRule, checked: true, sep: true }], (id) => {
                if (id !== st.opt) this.setNewPersonListOpt(id as Opt);
            });
            return;
        }
        const label: Record<Exclude<Opt, ItemOpt>, string> = {
            empty: n.empty, rods: n.rod, ancestors: n.anc, descendants: n.des, line: n.line, added: n.added, custom: n.customRule,
            agent: strings.lists.agent.tile,
        };
        const rods = rodChoices();
        const rows: RuleMenuRow[] = [];
        for (const opt of SIMPLE_OPTS) {
            if (opt === 'empty' && st.mode === 'edit') continue;
            if (opt === 'line' && !offeredResearchLines(st.lineId).length) continue;
            const off = opt === 'rods' && !rods.big.length && !rods.small.length;
            rows.push({ id: opt, label: label[opt], checked: false, ...(off ? { disabled: true } : {}) });
        }
        rows.push({ id: 'custom', label: n.customRule, checked: st.opt === 'custom', sep: true });
        // A list from the agent (spec 190 §1): the last row, where it can be given (greyed while the research is off).
        const agentGate = st.mode === 'new' ? this.listAgentGate() : null;
        if (agentGate) rows.push({ id: 'agent', label: label.agent, checked: st.opt === 'agent', ...(agentGate === 'offRun' && st.opt !== 'agent' ? { disabled: true } : {}) });
        this.openRuleMenu(anchor, n.basedOn, rows, (id) => {
            if (id !== st.opt) this.setNewPersonListOpt(id as Opt);
        });
    },

    /** The custom rule's ⋯: the next parts' rows, then "Clear the rule". */
    openNewPersonListMoreMenu(anchor: HTMLElement): void {
        const st = state;
        if (!st?.rb) return;
        const r = strings.lists.rules;
        const extra = this.newPersonListMoreRows();
        const rows: RuleMenuRow[] = [...extra, { id: 'clear', label: r.clear, disabled: !st.rb.root.items.length, sep: extra.length > 0 }];
        this.openRuleMenu(anchor, r.more, rows, (id) => {
            if (id === 'clear') {
                this.ruleBuilderSet(emptyRuleRoot(), { add: '' });
                return;
            }
            this.newPersonListMoreAction(id);
        });
    },

    /** The rule changed: the name follows it (until typed over) and the dialog is drawn again. */
    newPersonListRuleChanged(): void {
        const st = state;
        if (!st) return;
        if (!st.nameTouched) st.name = defaultName(st);
        this.renderNewPersonList();
    },

    /** The custom number of days typed: the counts only, the field keeps its caret. */
    refreshNewPersonListCounts(): void {
        const st = state;
        if (!st) return;
        const modal = document.querySelector<HTMLElement>(`#${st.overlayId} .pln-modal`);
        const rule = ruleOf(st, st.opt);
        const cell = modal?.querySelector<HTMLElement>(`[data-count="${st.opt}"]`);
        if (cell && rule) cell.textContent = strings.lists.persons(ruleCount(st, rule));
        if (!st.nameTouched) {
            st.name = defaultName(st);
            const input = modal?.querySelector<HTMLInputElement>('#pln-name');
            if (input) input.value = st.name;
        }
        this.updateNewPersonListName();
    },

    /** The person of ancestors / descendants: the person popover (the person in focus and the recently chosen first). */
    openNewPersonListPicker(button: HTMLElement): void {
        const st = state;
        const overlay = st ? document.getElementById(st.overlayId) : null;
        if (!st || !overlay) return;
        if (closePicker) { closePicker(); return; }
        const t = strings.treeOverview;
        const suggested: Array<{ id: PersonId; meta: string }> = [];
        if (st.personId) suggested.push({ id: st.personId, meta: '' });
        const focus = TreeRenderer.getFocusPersonId();
        if (focus) suggested.push({ id: focus, meta: t.inFocus });
        const treeId = DataManager.getCurrentTreeId();
        if (treeId) for (const id of readRecent(treeId)) suggested.push({ id, meta: t.recent });
        closePicker = openPersonPopover({
            host: overlay, anchor: button, data: DataManager.getData(), selectedId: st.personId, suggested,
            labels: { search: strings.lists.pickSearch, list: strings.lists.new.person, noMatch: t.noMatch },
            onClose: () => { closePicker = null; },
            onPick: (id) => {
                if (!state) return;
                state.personId = id;
                this.newPersonListRuleChanged();
                document.querySelector<HTMLElement>(`#${state.overlayId} .pln-person`)?.focus({ preventScroll: true });
            },
        });
    },

    /** Create (or Save) of a list of houses or files: empty, or by its rule; a refusal is said over the dialog, which stays. */
    saveNewItemList(): void {
        const st = state;
        if (!st || st.kind === 'people') return;
        if (st.opt === 'custom' && (!st.rb || ruleBuilderBlock(st.rb) !== null)) return;
        const root = itemRootOf(st, st.opt);
        if (!root && st.opt !== 'empty') return;
        const custom = root ? { v: 1 as const, root: cloneRuleNode(root), auto: st.dynamic } : null;
        const before = st.listId ? DataManager.getItemList(st.listId) ?? null : null;
        let list: PersonList;
        if (st.mode === 'edit') {
            if (!before || !custom) return;
            list = before;
            if (JSON.stringify(before.custom?.root ?? null) !== JSON.stringify(custom.root) || listIsAuto(before) !== st.dynamic) {
                const result = DataManager.setItemListCustomRule(before.id, custom);
                if (!result.ok) { this.sayNewItemListRefused(itemListRefusal(before, result)); return; }
                list = result.list;
            }
        } else {
            const name = DataManager.suggestPersonListName(st.name.trim());
            if (!name) return;
            const result = DataManager.createItemList({ kind: st.kind, name, ...(custom ? { custom } : {}) });
            if (!result.ok) { this.sayNewItemListRefused(itemListRefusal(null, result)); return; }
            list = result.list;
        }
        const { openLists, onSaved, mode } = st;
        this.closeNewPersonList(false);
        if (openLists) this.showPersonLists({ listId: list.id });
        onSaved?.(list);
        if (mode === 'edit' && !openLists) st.opener?.focus({ preventScroll: true });
    },

    sayNewItemListRefused(text: string): void {
        if (text) this.showToast(text, undefined, { kind: 'over-dialog', clearOf: '.pln-foot' });
    },

    /** Create (or Save): the list made with the suggested name when the typed one is taken. */
    saveNewPersonList(): void {
        const st = state;
        if (!st || DataManager.listsReadOnly()) return;
        if (st.kind !== 'people') {
            this.saveNewItemList();
            return;
        }
        // A list from the agent (spec 190 §2, §4): the task goes to the research; the dialog closes with its answer.
        if (st.opt === 'agent' && st.mode === 'new') {
            const name = st.name.trim();
            const taken = DataManager.isPersonListNameTaken(name) || this.newListAgentNameTaken(name);
            if (!name || this.newListAgentWhy(taken)) return;
            void this.sendNewListAgent(name, {
                close: () => { if (state === st) this.closeNewPersonList(); },
                render: () => { if (state === st) this.renderNewPersonList(); },
                button: () => document.querySelector<HTMLElement>(`#${st.overlayId} [data-act="create"]`),
            });
            return;
        }
        // A custom rule: one the tiles know is saved as `rule` (customToRule in currentRule), else as `custom` (D3).
        const root = st.mode !== 'save' ? customRoot(st) : null;
        if (root && (!st.rb || ruleBuilderBlock(st.rb) !== null)) return;
        const rule = currentRule(st);
        const custom = root && !rule ? { v: 1 as const, root: cloneRuleNode(root), auto: st.dynamic } : null;
        let list: PersonList | null = null;
        if (st.mode === 'edit') {
            const before = st.listId ? DataManager.getPersonList(st.listId) : undefined;
            if (!before || (!rule && !custom)) return;
            if (custom) {
                const same = JSON.stringify(before.custom?.root ?? null) === JSON.stringify(custom.root) && listIsAuto(before) === st.dynamic;
                if (!same) DataManager.setPersonListCustomRule(before.id, custom);
            } else if (rule) {
                const same = !before.custom && JSON.stringify(before.rule ?? null) === JSON.stringify(rule) && listIsAuto(before) === st.dynamic;
                if (!same) DataManager.setPersonListRule(before.id, rule, st.dynamic);
            }
            list = DataManager.getPersonList(before.id) ?? null;
        } else {
            const typed = st.name.trim();
            if (!typed) return;
            const name = DataManager.suggestPersonListName(typed);
            if (st.mode === 'save' && st.saveCustom) {
                // A person's family (spec 164 §7): the same rule, kept up to date or fixed with its people of now.
                const dynamic = st.dynamic && canKeep(st);
                list = DataManager.createCustomPersonList({ name, custom: { v: 1, root: cloneRuleNode(st.saveCustom), auto: dynamic } });
            } else if (st.mode === 'save') {
                const dynamic = st.dynamic && canKeep(st);
                list = DataManager.createPersonList({
                    name, dynamic, ...(st.saveRule ? { rule: st.saveRule } : {}),
                    ...(!dynamic && st.given ? { personIds: st.given } : {}),
                });
            } else if (st.opt === 'empty') {
                list = DataManager.createPersonList({ name, dynamic: false, personIds: st.given ?? [] });
            } else if (custom) {
                list = DataManager.createCustomPersonList({ name, custom, ...(st.origin ? { origin: st.origin } : {}) });
            } else if (rule) {
                list = DataManager.createPersonList({ name, dynamic: st.dynamic, rule, ...(st.origin && st.opt === 'custom' ? { origin: st.origin } : {}) });
            }
        }
        if (!list) return;
        const { openLists, onSaved, mode } = st;
        this.closeNewPersonList(false);
        if (openLists) this.showPersonLists({ listId: list.id });
        onSaved?.(list);
        if (mode === 'edit' && !openLists) st.opener?.focus({ preventScroll: true });
    },
});
