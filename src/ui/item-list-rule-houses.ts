/**
 * The editors of the conditions of a rule of a list of houses (spec 202 §3), built of the controls the
 * people's conditions have: the houses of a family line, a research line, a list of people or a person (one
 * condition, four rows of the catalog; the number of people and the years under a link), married into, has
 * a fact, with history, count, town and surroundings, recorded in a period, a particular house, another
 * list of houses and a text in the name. Offered only when the tree has a house.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { houseTitle } from '../houses.js';
import { itemRuleKnown, peopleCond } from '../item-list-rules.js';
import type { LineageIndex } from '../lineage.js';
import { condMissing, housesOf, listCycle, ruleHouseOf, rulePlaceChoices, yearsAreGiven } from '../person-list-rules.js';
import { shownName } from '../person-name.js';
import type { ItemListKind } from '../list-kinds.js';
import type { ItemPeople, PersonId, RuleCond, RuleGroup, RuleParamsMap, RuleYears } from '../types.js';
import { countOffered } from './item-lists-ui.js';
import { rulePersonText, ruleResearchTree } from './person-list-rule-cond-editors.js';
import {
    ctlPick, ctlSeg, ctlSelect, ctlUnit, escHtml, readYears, registerRuleCondEditor, ruleCondEditor, typedInt, yearsEditor, yearsUnitHtml,
    type RuleCondEditor, type RuleCondVariant, type RuleEditorCtx, type RulePickRow,
} from './person-list-rule-editors.js';
import { nearFieldChange, nearFieldClick, nearFieldsHtml, nearNoCenterHtml } from './person-list-rule-near.js';

const NUMBER_MAX = 999;

const hasHouses = (index: LineageIndex): boolean => housesOf(index).list.length > 0;
const countOf = (n: number, kind: ItemListKind = 'houses'): string => strings.lists.items.sum[kind](n);

/** The parameters with the years typed (none when both ends are empty). */
function typedYears<P extends { years?: RuleYears }>(p: P, el: HTMLInputElement | HTMLSelectElement): P | null {
    const years = readYears({ p: p.years ?? {} }, el);
    if (!years) return null;
    const { years: _old, ...rest } = p;
    return (yearsAreGiven(years) ? { ...rest, years } : rest) as P;
}

function numberHtml(ctx: RuleEditorCtx, name: string, value: number, min: number, label: string): string {
    return `<input type="number" class="pln-ctl plr-num" data-pc="${name}" data-key="${escHtml(ctx.key(name))}" min="${min}" max="${NUMBER_MAX}" step="1"`
        + ` inputmode="numeric" value="${Number.isFinite(value) ? value : ''}" aria-label="${escHtml(label)}">`;
}

// ---------------------------------------------------------------------------
// Whose houses: a family line, a research line, a list of people, a person
// ---------------------------------------------------------------------------

type People = RuleParamsMap['hPeople'];
type By = People['by'];

/** The rows whose number of people and years are shown though none is given (path and kind). */
const unfolded = new Set<string>();
const foldKey = (p: People, ctx: RuleEditorCtx): string => `${ctx.path}|${p.by}`;
const refined = (p: People): boolean => p.min !== undefined || yearsAreGiven(p.years);
const peopleOpen = (p: People, ctx: RuleEditorCtx): boolean => refined(p) || unfolded.has(foldKey(p, ctx));

/** The same people of another choice: the number and the years stay. */
function withPeople(p: People, who: object): People {
    return { by: p.by, ...who, ...(p.min !== undefined ? { min: p.min } : {}), ...(p.years ? { years: p.years } : {}) } as People;
}

type Start = { index: LineageIndex; focusId: PersonId | null };

/** Whose the items are at the start: what the people's own condition starts with ("Family line" and the others), or the person in focus. */
export function itemPeopleStart(by: By, ctx: Start): ItemPeople {
    if (by !== 'person') return { by, ...ruleCondEditor(by)!.create(ctx) } as ItemPeople;
    const p = ctx.focusId ? ctx.index.data.persons[ctx.focusId] : undefined;
    return { by, personId: p?.id ?? '' as PersonId, personName: p ? shownName(p) : '' };
}

/** The control with whose the items are. */
export function itemPeopleHtml(p: ItemPeople, ctx: RuleEditorCtx): string {
    const own = peopleCond(p);
    if (own) return ruleCondEditor(own.c)!.paramsHtml(own as never, ctx);
    const at = p as Extract<ItemPeople, { by: 'person' }>;
    const { text, missing, gone } = rulePersonText(ctx, at.personId, at.personName);
    return ctlPick(ctx, 'person', strings.lists.rules.pick.person, text, missing, '', gone);
}

/** A click on that control; `set` gets whom to put in place. */
export function itemPeopleClick(p: ItemPeople, el: HTMLElement, ctx: RuleEditorCtx, set: (who: object) => void): void {
    const own = peopleCond(p);
    if (own) {
        ruleCondEditor(own.c)!.click!(own as never, el, { ...ctx, update: next => set(next.p) });
        return;
    }
    if (el.dataset.pc !== 'person') return;
    ctx.pickPerson(el, (p as Extract<ItemPeople, { by: 'person' }>).personId || null, (id) => {
        const person = ctx.index.data.persons[id];
        if (person) set({ personId: id, personName: shownName(person) });
    });
}

const PEOPLE: ReadonlyArray<RuleCondVariant<'hPeople'>> = [
    { v: 'rod', order: 0, available: i => hasHouses(i) && !!ruleCondEditor('rod')!.available!(i), create: ctx => itemPeopleStart('rod', ctx) as People, firstControl: 'rod' },
    { v: 'line', order: 1, available: i => hasHouses(i) && !!ruleCondEditor('line')!.available!(i), create: ctx => itemPeopleStart('line', ctx) as People, firstControl: 'line' },
    {
        v: 'list', order: 2, available: i => hasHouses(i) && DataManager.getPersonLists().length > 0,
        create: ctx => itemPeopleStart('list', ctx) as People, firstControl: 'list', openOnAdd: true,
    },
    {
        v: 'person', order: 3, available: hasHouses,
        create: ctx => itemPeopleStart('person', ctx) as People,
        firstControl: 'person',
    },
];

function readPeople(p: People, el: HTMLInputElement | HTMLSelectElement, ctx: RuleEditorCtx): People | null {
    let next: People | null;
    if (el.dataset.pc === 'min') {
        const min = typedInt(el.value, 1, NUMBER_MAX);
        const { min: _old, ...rest } = p;
        next = (min === undefined || min === 1 ? rest : { ...rest, min }) as People;
        const unit = el.nextElementSibling;
        if (unit) unit.textContent = strings.lists.rules.h.people1(min || 1);
    } else next = typedYears(p, el);
    // A field just emptied stays where it is.
    if (next) unfolded.add(foldKey(p, ctx));
    return next;
}

registerRuleCondEditor('hPeople', {
    group: 'a', order: 0,
    variants: PEOPLE,
    variantOf: cond => cond.p.by,
    create: ctx => PEOPLE[3]!.create(ctx),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const p = cond.p;
        const who = itemPeopleHtml(p, ctx);
        if (!peopleOpen(p, ctx)) return who;
        const min = p.min ?? 1;
        return who
            + ctlUnit(`<span class="plr-u">${escHtml(t.h.atLeast)}</span>` + numberHtml(ctx, 'min', min, 1, t.h.minAria)
                + `<span class="plr-u">${escHtml(t.h.people1(min || 1))}</span>`)
            + yearsUnitHtml(t.h.inYears, p.years ?? {}, ctx);
    },
    change: (cond, el, ctx) => readPeople(cond.p, el, ctx),
    input: (cond, el, ctx) => readPeople(cond.p, el, ctx),
    click: (cond, el, ctx) => {
        const p = cond.p;
        if (el.dataset.pc === 'more') {
            const k = foldKey(p, ctx);
            if (unfolded.has(k)) unfolded.delete(k); else unfolded.add(k);
            ctx.update(cond);
            return;
        }
        itemPeopleClick(p, el, ctx, who => ctx.update({ ...cond, p: withPeople(p, who) }));
    },
    hintHtml: (cond, ctx) => {
        // Nothing to hide while a number or a year is given.
        if (refined(cond.p)) return '';
        const t = strings.lists.rules;
        const open = peopleOpen(cond.p, ctx);
        return `<button type="button" class="pl-link plr-link" data-pc="more" data-key="${escHtml(ctx.key('more'))}" aria-expanded="${open}">${escHtml(open ? t.peopleLess : t.peopleMore)}</button>`;
    },
    liveHint: true,
}, 'houses');

registerRuleCondEditor('hMarriedIn', {
    group: 'a', order: 4,
    available: hasHouses,
    create: () => ({}),
    paramsHtml: (cond, ctx) => yearsUnitHtml(strings.lists.rules.h.inYears, cond.p.years ?? {}, ctx),
    change: (cond, el) => typedYears(cond.p, el),
    input: (cond, el) => typedYears(cond.p, el),
    firstControl: 'from',
}, 'houses');

// ---------------------------------------------------------------------------
// The house itself
// ---------------------------------------------------------------------------

type HouseHas = RuleParamsMap['hHas']['what'];

/** The facts of a house the choice offers: a research's only in a research tree (the one chosen stays). */
export function houseHasChoices(research: boolean, keep?: HouseHas): HouseHas[] {
    return (['portrait', 'location', 'name', 'story', 'research'] as const)
        .filter(w => (w !== 'story' && w !== 'research') || research || w === keep);
}

/** What only the research knows may not have been read yet: no count then, and the reason. */
const unknownHint = (cond: RuleCond, ctx: RuleEditorCtx): string =>
    itemRuleKnown(ctx.index, { t: 'group', op: 'all', items: [cond] }) ? '' : strings.lists.rules.unknownHint;

registerRuleCondEditor('hHas', {
    group: 'b', order: 0,
    available: hasHouses,
    create: () => ({ have: true, what: 'portrait' }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        return ctlSeg(ctx, 'have', t.has.aria, [['1', t.has.yes], ['0', t.has.no]], cond.p.have ? '1' : '0')
            + ctlPick(ctx, 'what', t.has.aria, t.h.has[cond.p.what]);
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc === 'have') {
            const have = el.dataset.v === '1';
            if (have !== cond.p.have) ctx.update({ ...cond, p: { ...cond.p, have } });
            return;
        }
        if (el.dataset.pc !== 'what') return;
        const t = strings.lists.rules;
        const rows: RulePickRow[] = houseHasChoices(ruleResearchTree(), cond.p.what).map(w => ({ id: w, label: t.h.has[w], checked: w === cond.p.what }));
        ctx.menu(el, t.has.aria, rows, (id) => {
            if (id !== cond.p.what) ctx.update({ ...cond, p: { ...cond.p, what: id as HouseHas } });
        });
    },
    hint: unknownHint,
    firstControl: 'have-1',
}, 'houses');

registerRuleCondEditor('hHistory', {
    group: 'b', order: 1,
    available: hasHouses,
    create: () => ({}),
    paramsHtml: () => '',
    hint: () => strings.lists.rules.h.sub.hHistory,
}, 'houses');

registerRuleCondEditor('hCount', {
    group: 'b', order: 2,
    available: hasHouses,
    create: () => ({ what: 'persons', cmp: 'min', n: 5 }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        return ctlSelect(ctx, 'what', t.countWhatAria, (['persons', 'generations'] as const).map(w => [w, t.h.countWhat[w]]), cond.p.what)
            + ctlSeg(ctx, 'cmp', t.countAria, [['min', t.cmp.min], ['max', t.cmp.max]], cond.p.cmp)
            + numberHtml(ctx, 'n', cond.p.n, 0, t.countAria);
    },
    change: (cond, el) => el.dataset.pc === 'what' ? { ...cond.p, what: el.value === 'generations' ? 'generations' : 'persons' }
        : el.dataset.pc === 'n' ? { ...cond.p, n: typedInt(el.value, 0, NUMBER_MAX) ?? NaN } : null,
    input: (cond, el) => el.dataset.pc === 'n' ? { ...cond.p, n: typedInt(el.value, 0, NUMBER_MAX) ?? NaN } : null,
    click: (cond, el, ctx) => {
        const cmp = el.dataset.v === 'max' ? 'max' : 'min';
        if (el.dataset.pc === 'cmp' && cmp !== cond.p.cmp) ctx.update({ ...cond, p: { ...cond.p, cmp } });
    },
    firstControl: 'what',
}, 'houses');

// ---------------------------------------------------------------------------
// Place and time
// ---------------------------------------------------------------------------

/** The places to choose from: the towns with houses first (with their houses), then the tree's other places. */
export function houseTownRows(index: LineageIndex, chosen: string): RulePickRow[] {
    const places = rulePlaceChoices(index);
    const names = new Map(places.map(p => [p.key, p.name]));
    const towns = new Map<string, { name: string; houses: number }>();
    for (const h of housesOf(index).list) {
        const at = towns.get(h.townKey);
        if (at) at.houses++; else towns.set(h.townKey, { name: names.get(h.townKey) ?? h.ref.town, houses: 1 });
    }
    return [
        ...[...towns].sort(([, a], [, b]) => b.houses - a.houses || a.name.localeCompare(b.name))
            .map(([id, x]): RulePickRow => ({ id, label: x.name, value: countOf(x.houses), checked: id === chosen })),
        ...places.filter(p => !towns.has(p.key))
            .map((p, i): RulePickRow => ({ id: p.key, label: p.name, value: strings.lists.persons(p.persons), checked: p.key === chosen, ...(i === 0 && towns.size ? { sep: true } : {}) })),
    ];
}

registerRuleCondEditor('hNear', {
    group: 'c', order: 0,
    available: hasHouses,
    create: () => ({ placeKey: '', placeName: '', km: 0 }),
    paramsHtml: (cond, ctx) => nearFieldsHtml(cond.p, !!condMissing(ctx.index, cond), ctx),
    change: (cond, el) => nearFieldChange(cond.p, el),
    input: (cond, el) => el.dataset.pc === 'kmn' ? nearFieldChange(cond.p, el) : null,
    click: (cond, el, ctx) => nearFieldClick(cond.p, el, ctx, () => houseTownRows(ctx.index, cond.p.placeKey), p => ctx.update({ ...cond, p })),
    hintHtml: (cond, ctx) => nearNoCenterHtml(cond.p, ctx) || escHtml(unknownHint(cond, ctx)),
    liveHint: true,
    firstControl: 'place',
    openOnAdd: true,
}, 'houses');

registerRuleCondEditor('hYears', { ...yearsEditor() as unknown as RuleCondEditor<'hYears'>, group: 'c', order: 1, available: hasHouses }, 'houses');

// ---------------------------------------------------------------------------
// Other: one house, another list, a text
// ---------------------------------------------------------------------------

registerRuleCondEditor('hItem', {
    group: 'd', order: 0,
    available: hasHouses,
    create: () => ({ house: '', houseName: '' }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const { house: id, houseName } = cond.p;
        const house = ruleHouseOf(ctx.index, id);
        return ctlPick(ctx, 'house', t.pick.house, id ? house ? houseTitle(house) : houseName || id : t.pick.choose, !id, 'plr-pick--wide', !!condMissing(ctx.index, cond));
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc !== 'house') return;
        const t = strings.lists.rules;
        const now = ruleHouseOf(ctx.index, cond.p.house)?.id;
        const rows: RulePickRow[] = housesOf(ctx.index).list.map(h => ({ id: h.id, label: houseTitle(h), value: strings.lists.persons(h.persons), checked: h.id === now }));
        ctx.menu(el, t.pick.house, rows, (id) => {
            const row = rows.find(r => r.id === id);
            if (row && id !== now) ctx.update({ ...cond, p: { house: id, houseName: row.label } });
        }, { wide: true, search: t.pick.search });
    },
    firstControl: 'house',
    openOnAdd: true,
}, 'houses');

/** The lists of a kind to choose from, with what they hold; one leading back to the list being edited is off, with the loop's path. */
export function itemListRows(kind: ItemListKind, ctx: RuleEditorCtx, chosen: string, idOf: (id: string) => string = id => id): RulePickRow[] {
    const all = DataManager.getAllLists();
    const lists = DataManager.getItemLists(kind);
    const others = lists.filter(l => l.id !== ctx.listId);
    return (others.length ? others : lists).map((l): RulePickRow => {
        const loop = ctx.listId ? listCycle(all, ctx.listId, l.id) : null;
        const why = loop ? strings.lists.rules.cycle(loop.join(' → ')) : '';
        const n = countOffered(l);
        return {
            id: idOf(l.id), label: l.name, value: n === '–' ? n : countOf(n, kind), checked: l.id === chosen,
            ...(why ? { disabled: true, why, sub: why } : {}),
        };
    });
}

/** The control with the list of a kind chosen. */
export function itemListPick(kind: ItemListKind, ctx: RuleEditorCtx, listId: string, listName: string, label: string): string {
    const list = DataManager.getItemLists(kind).find(l => l.id === listId);
    return ctlPick(ctx, 'list', label, list?.name ?? (listId ? listName || '?' : strings.lists.rules.pick.choose), !listId, '', !list && !!listId);
}

/** "Another list of houses" and "Another list of items": the parameters and the choice. */
export function otherListEditor(kind: ItemListKind): Pick<RuleCondEditor<'hList'>, 'group' | 'create' | 'paramsHtml' | 'click' | 'firstControl' | 'openOnAdd'> {
    const label = (): string => strings.lists.rules.pick[kind === 'houses' ? 'houseList' : 'mediaList'];
    return {
        group: 'd',
        create: () => ({ listId: '', listName: '' }),
        paramsHtml: (cond, ctx) => itemListPick(kind, ctx, cond.p.listId, cond.p.listName, label()),
        click: (cond, el, ctx) => {
            if (el.dataset.pc !== 'list') return;
            const rows = itemListRows(kind, ctx, cond.p.listId);
            ctx.menu(el, label(), rows, (id) => {
                const row = rows.find(r => r.id === id);
                if (row && id !== cond.p.listId) ctx.update({ ...cond, p: { listId: id, listName: row.label } } as RuleCond);
            }, { search: rows.length > 8 ? strings.lists.rules.pick.search : undefined });
        },
        firstControl: 'list',
        openOnAdd: true,
    };
}

registerRuleCondEditor('hList', {
    ...otherListEditor('houses'),
    order: 1,
    available: index => hasHouses(index) && DataManager.getItemLists('houses').length > 0,
}, 'houses');

/** "Text in the name": the text typed. */
export function nameTextEditor(): RuleCondEditor<'hText'> {
    return {
        group: 'd', order: 2,
        create: () => ({ query: '' }),
        paramsHtml: (cond, ctx) => `<input type="text" class="pln-ctl plr-txt" data-pc="query" data-key="${escHtml(ctx.key('query'))}" maxlength="200"`
            + ` value="${escHtml(cond.p.query)}" aria-label="${escHtml(strings.lists.rules.textAria)}" autocomplete="off" spellcheck="false">`,
        change: (_cond, el) => el.dataset.pc === 'query' ? { query: el.value } : null,
        input: (_cond, el) => el.dataset.pc === 'query' ? { query: el.value } : null,
        hint: () => strings.lists.rules.textHint,
        firstControl: 'query',
    };
}

registerRuleCondEditor('hText', { ...nameTextEditor(), available: hasHouses }, 'houses');
