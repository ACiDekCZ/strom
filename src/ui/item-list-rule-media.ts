/**
 * The editors of the conditions of a rule of a list of materials (spec 202 §4), beside those of houses and built
 * of the same controls: the materials of a family line, a research line, a list of people or a person, without a
 * person, of a house (or of the houses of a list), of a kind, a batch, with a date or added in a period, a
 * particular file, another list of materials and a text in the name or description. They mean what the filter
 * of the Materials window does. Offered only when there is a file not hidden; while the files are not known they stay, without a count.
 */

import { DataManager } from '../data.js';
import { formatFlexDate } from '../dates.js';
import { houseTitle } from '../houses.js';
import { itemRuleKnown } from '../item-list-rules.js';
import { mediaFactsNow, mediaFileOf, mediaKindName, type MediaCond, type RuleFile } from '../item-list-rules-media.js';
import type { LineageIndex } from '../lineage.js';
import { condMissing, ruleHouseChoices, ruleHouseOf } from '../person-list-rules.js';
import { getCurrentLanguage, strings } from '../strings.js';
import type { MediaKindName, PersonId, RuleCond, RuleParamsMap } from '../types.js';
import { itemListRows, itemPeopleClick, itemPeopleHtml, itemPeopleStart, nameTextEditor, otherListEditor } from './item-list-rule-houses.js';
import { periodEditor } from './person-list-rule-cond-editors.js';
import {
    ctlPick, registerRuleCondEditor, ruleCondEditor, yearsEditor, type RuleCondEditor, type RuleCondVariant, type RuleEditorCtx, type RulePickRow,
} from './person-list-rule-editors.js';

const KINDS: readonly MediaKindName[] = ['photo', 'document', 'record', 'other', 'none', 'tree'];

/** The files a condition can give: those not hidden (null: not known now). */
const shownFiles = (index: LineageIndex): RuleFile[] | null => mediaFactsNow(index.data)?.files.filter(f => !f.hidden) ?? null;

/** Whether there is a material to choose (true also while that is not known). */
export function hasMaterials(index: LineageIndex): boolean {
    const facts = mediaFactsNow(index.data);
    return !facts || facts.files.some(f => !f.hidden);
}

/** Why the condition has no count now, or `own`: what its line under says otherwise. */
const hintOf = (own: () => string = () => '') => (cond: RuleCond, ctx: RuleEditorCtx): string =>
    itemRuleKnown(ctx.index, { t: 'group', op: 'all', items: [cond] }) ? own() : strings.lists.rules.unknownHint;

function register<C extends MediaCond['c']>(c: C, editor: RuleCondEditor<C>): void {
    registerRuleCondEditor(c, editor, 'media');
}

// ---------------------------------------------------------------------------
// People: whose, without a person
// ---------------------------------------------------------------------------

type People = RuleParamsMap['mPeople'];

const variant = (v: People['by'], order: number, offered: (index: LineageIndex) => boolean, more: Partial<RuleCondVariant<'mPeople'>> = {}): RuleCondVariant<'mPeople'> => ({
    v, order, available: i => hasMaterials(i) && offered(i), create: ctx => itemPeopleStart(v, ctx), firstControl: v, ...more,
});

register('mPeople', {
    group: 'a', order: 0,
    variants: [
        variant('rod', 0, i => !!ruleCondEditor('rod')!.available!(i)),
        variant('line', 1, i => !!ruleCondEditor('line')!.available!(i)),
        variant('list', 2, () => DataManager.getPersonLists().length > 0, { openOnAdd: true }),
        variant('person', 3, () => true),
    ],
    variantOf: cond => cond.p.by,
    create: ctx => itemPeopleStart('person', ctx),
    paramsHtml: (cond, ctx) => itemPeopleHtml(cond.p, ctx),
    click: (cond, el, ctx) => itemPeopleClick(cond.p, el, ctx, who => ctx.update({ ...cond, p: { by: cond.p.by, ...who } as People })),
    hint: hintOf(),
});

register('mNoPerson', {
    group: 'a', order: 4,
    available: hasMaterials,
    create: () => ({}),
    paramsHtml: () => '',
    hint: hintOf(),
});

// ---------------------------------------------------------------------------
// Houses
// ---------------------------------------------------------------------------

/** Over the houses the lists of houses, as in "Lived in the house", then any house. */
function houseRows(p: RuleParamsMap['mHouse'], ctx: RuleEditorCtx): RulePickRow[] {
    const t = strings.lists.rules.pick;
    const lists = itemListRows('houses', ctx, p.by === 'list' ? p.listId : '', id => `list:${id}`);
    if (lists.length) lists[0]!.head = t.fromHouseList;
    const now = p.by === 'house' ? ruleHouseOf(ctx.index, p.house)?.id : undefined;
    return [
        ...lists,
        { id: 'any', label: strings.houses.integration.ruleAnyHouse, checked: p.by === 'any', ...(lists.length ? { sep: true } : {}) },
        ...ruleHouseChoices(ctx.index).map((h, i): RulePickRow => ({
            id: `house:${h.id}`, label: h.name, value: strings.lists.persons(h.persons), checked: h.id === now, ...(i === 0 ? { head: t.oneHouse } : {}),
        })),
    ];
}

register('mHouse', {
    group: 'b', order: 0,
    // Which files belong to a house only the research says.
    available: index => !!shownFiles(index)?.some(f => f.houses.length),
    create: () => ({ by: 'house', house: '', houseName: '' }),
    paramsHtml: (cond, ctx) => {
        const p = cond.p;
        const t = strings.lists.rules;
        const list = p.by === 'list' ? DataManager.getItemLists('houses').find(l => l.id === p.listId) : undefined;
        const house = p.by === 'house' && p.house ? ruleHouseOf(ctx.index, p.house) : null;
        const text = p.by === 'any' ? strings.houses.integration.ruleAnyHouse
            : p.by === 'list' ? list?.name ?? (p.listId ? p.listName || '?' : '')
                : house ? houseTitle(house) : p.houseName || p.house;
        return ctlPick(ctx, 'house', t.m.cond.mHouse, text || t.pick.choose, !text, 'plr-pick--wide', !!condMissing(ctx.index, cond));
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc !== 'house') return;
        const t = strings.lists.rules;
        const rows = houseRows(cond.p, ctx);
        ctx.menu(el, t.m.cond.mHouse, rows, (id) => {
            const row = rows.find(r => r.id === id);
            if (!row || row.checked) return;
            const at = id.slice(id.indexOf(':') + 1);
            ctx.update({
                ...cond,
                p: id === 'any' ? { by: 'any' } : id.startsWith('list:') ? { by: 'list', listId: at, listName: row.label } : { by: 'house', house: at, houseName: row.label },
            } as RuleCond);
        }, { wide: true, search: t.pick.search });
    },
    hint: hintOf(),
    firstControl: 'house',
    openOnAdd: true,
});

// ---------------------------------------------------------------------------
// The file: kind, batch, date, when it came
// ---------------------------------------------------------------------------

register('mKind', {
    group: 'c', order: 0,
    available: hasMaterials,
    create: () => ({ kinds: [] }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const { kinds } = cond.p;
        return ctlPick(ctx, 'kinds', t.pick.kind, kinds.length ? kinds.map(mediaKindName).join(', ') : t.pick.choose, !kinds.length, 'plr-pick--wide');
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc !== 'kinds') return;
        let kinds = [...cond.p.kinds];
        // The kinds there are, as in the Materials window; one chosen and gone since stays, to be taken away.
        const has = shownFiles(ctx.index)?.map(f => f.kind);
        const seen = has ? new Set([...has, ...kinds]) : new Set(KINDS);
        const rows: RulePickRow[] = KINDS.filter(k => seen.has(k)).map(k => ({
            id: k, label: mediaKindName(k), checked: kinds.includes(k),
            ...(has ? { value: strings.lists.items.sum.media(has.filter(x => x === k).length) } : {}),
        }));
        let changed = false;
        ctx.menu(el, strings.lists.rules.pick.kind, rows, (id) => {
            const k = id as MediaKindName;
            kinds = kinds.includes(k) ? kinds.filter(x => x !== k) : KINDS.filter(x => x === k || kinds.includes(x));
            changed = true;
            ctx.update({ ...cond, p: { kinds } }, { render: false });
        }, { multi: true, onClose: () => { if (changed) ctx.update({ ...cond, p: { kinds } }); } });
    },
    hint: hintOf(),
    firstControl: 'kinds',
    openOnAdd: true,
});

register('mBatch', {
    group: 'c', order: 1,
    available: index => hasMaterials(index) && !!mediaFactsNow(index.data)?.batches.size,
    create: () => ({ batch: '', batchName: '' }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const { batch, batchName } = cond.p;
        const name = mediaFactsNow(ctx.index.data)?.batches.get(batch) ?? (batchName || batch);
        return ctlPick(ctx, 'batch', t.pick.batch, name || t.pick.choose, !batch, 'plr-pick--wide', !!condMissing(ctx.index, cond));
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc !== 'batch') return;
        const t = strings.lists.rules;
        const counts = new Map<string, number>();
        for (const f of shownFiles(ctx.index) ?? []) if (f.batch) counts.set(f.batch, (counts.get(f.batch) ?? 0) + 1);
        const rows = [...mediaFactsNow(ctx.index.data)?.batches ?? []].map(([id, name]): RulePickRow =>
            ({ id, label: name, value: strings.lists.items.sum.media(counts.get(id) ?? 0), checked: id === cond.p.batch }));
        ctx.menu(el, t.pick.batch, rows, (id) => {
            const row = rows.find(r => r.id === id);
            if (row && id !== cond.p.batch) ctx.update({ ...cond, p: { batch: id, batchName: row.label } });
        }, { wide: true, search: rows.length > 8 ? t.pick.search : undefined });
    },
    hint: hintOf(),
    firstControl: 'batch',
    openOnAdd: true,
});

register('mYears', {
    ...yearsEditor() as unknown as RuleCondEditor<'mYears'>,
    group: 'c', order: 2,
    available: hasMaterials,
    hint: hintOf(() => strings.lists.rules.m.noDate),
});

register('mAdded', {
    ...periodEditor('added', 3) as unknown as RuleCondEditor<'mAdded'>,
    group: 'c',
    available: hasMaterials,
    hint: hintOf(),
});

// ---------------------------------------------------------------------------
// Other: one file, another list, a text
// ---------------------------------------------------------------------------

register('mItem', {
    group: 'd', order: 0,
    available: hasMaterials,
    create: () => ({ name: '' }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const { sha, att, file, name } = cond.p;
        const chosen = !!(sha || att || file);
        return ctlPick(ctx, 'file', t.pick.file, chosen ? mediaFileOf(ctx.index.data, cond.p)?.name || name || '?' : t.pick.choose, !chosen, 'plr-pick--wide', !!condMissing(ctx.index, cond));
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc !== 'file') return;
        const t = strings.lists.rules;
        const now = mediaFileOf(ctx.index.data, cond.p);
        const same = (f: RuleFile): boolean => f.id === now?.id || (!!f.sha && f.sha === now?.sha);
        // Two files of the same content are one of a list.
        const shas = new Set<string>();
        const files = (shownFiles(ctx.index) ?? []).filter(f => !f.sha || (!shas.has(f.sha) && !!shas.add(f.sha)));
        const lang = getCurrentLanguage();
        const rows = files.map((f): RulePickRow => ({ id: f.id, label: f.name || '?', ...(f.flex ? { value: formatFlexDate(f.flex, lang) } : {}), checked: same(f) }));
        ctx.menu(el, t.pick.file, rows, (id) => {
            const f = files.find(x => x.id === id);
            if (!f || same(f)) return;
            const { sha, att, file, name } = f;
            ctx.update({ ...cond, p: { ...(sha ? { sha } : {}), ...(att ? { att } : {}), ...(file ? { file } : {}), name } });
        }, { wide: true, search: t.pick.search });
    },
    hint: hintOf(),
    firstControl: 'file',
    openOnAdd: true,
});

register('mList', {
    ...otherListEditor('media') as unknown as RuleCondEditor<'mList'>,
    order: 1,
    available: index => hasMaterials(index) && DataManager.getItemLists('media').length > 1,
    hint: hintOf(),
});

register('mText', { ...nameTextEditor() as unknown as RuleCondEditor<'mText'>, available: hasMaterials, hint: hintOf(() => strings.lists.rules.textHint) });
