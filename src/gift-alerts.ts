/**
 * The highlights of lists of people, and the lists of houses and files for recipients (spec 203), in a gift (spec 189 U4, §13, §16): which
 * lists with a highlight the package carries (by default those for
 * recipients, D2: never remembered), each as a fixed list in the state it has
 * when the package is made, without the protected living (no mark, no note,
 * not among the recommended), a list's note or a person's note that names a
 * protected living person (the whole tree's, by name or P-number) left out,
 * and what all that left out for the guide's summary (V6). The relation of
 * each highlighted person to the recipient (V3) for the app's panel and tour.
 * A list of houses or files is worked out over the package's own protected data: it holds only what is there, so it can
 * say nothing the package does not. Pure: the guide and the package call it.
 */

import type { LineageIndex } from './lineage.js';
import { buildLineages } from './lineage.js';
import type { ListFileItem, PersonId, PersonList, PersonListAlertSymbol, RuleNode, StromData } from './types.js';
import { collectHouses, houseGroups, houseTitle } from './houses.js';
import { startupPerson } from './default-person.js';
import { isItemList, listKindOf, peopleListsOf, type ItemList, type ItemListKind } from './list-kinds.js';
import { fileFinder, itemListAlert, itemListWithin, listItems, shownHouses, type ItemFile } from './item-lists.js';
import { itemListForOut } from './item-list-rules.js';
import { workingCopySha } from './ged-lists.js';
import { listIsAuto } from './person-lists-data.js';
import { listDisplayName, listPersonIds } from './person-lists.js';
import { listNameOut } from './lists-out.js';
import { livingNames, type CutOutside } from './gift-research-trace.js';
import { findRelationship } from './kinship.js';
import { shownName } from './person-name.js';
import { getStringsForLang, type Language } from './strings.js';

/** One list with a highlight as the gift would carry it. */
export interface GiftAlertPlan {
    listId: string;
    /** What the list is of. Of houses and files only `items` and `inCut` count, `people` stays empty. */
    kind: 'people' | ItemListKind;
    name: string;
    symbol: PersonListAlertSymbol;
    /** For recipients (preselected); otherwise a work list. */
    gift: boolean;
    /** An automatic list: saved as it is when the package is made. */
    auto: boolean;
    /** The list's people in the gift's cut; of houses and files all the list has. */
    inCut: number;
    /** What it carries: people, houses or files. */
    items: number;
    /** Of them the ones it carries (the protected living left out). */
    people: PersonId[];
    /** The houses or files it carries, by their keys in the package (to count one in two lists once). */
    itemKeys: string[];
    /** The protected living left out. */
    omitted: number;
    /** Who they are (to count a person in two lists once). */
    omittedIds: PersonId[];
    /** The list's note names a protected living person: left out. */
    noteHidden: boolean;
    /** Notes on people (houses, files) left out because they name a protected living person. */
    personNotesHidden: number;
    /** The list as the gift carries it (null: nobody left). */
    list: PersonList | null;
}

/** The lists for recipients with a highlight: a gift's default choice (D2). */
export function defaultGiftAlertLists(data: Pick<StromData, 'personLists'>): string[] {
    return highlighting(data).filter(l => l.alert!.gift).map(l => l.id);
}

/** The lists with a highlight on, in the tree's order: of people, houses and files. */
function highlighting(data: Pick<StromData, 'personLists'>): PersonList[] {
    return (data.personLists ?? []).filter(l => (isItemList(l) ? itemListAlert(l)?.on : listKindOf(l) === 'people' && l.alert?.on));
}

/** Whether the tree has a list of houses or files with a highlight. */
export function hasItemAlertLists(data: Pick<StromData, 'personLists'>): boolean {
    return highlighting(data).some(isItemList);
}

/** Whether the tree has a list with a highlight at all. */
export function hasAlertLists(data: Pick<StromData, 'personLists'>): boolean {
    return highlighting(data).length > 0;
}

function indexOf(source: StromData | LineageIndex): LineageIndex {
    return 'rodByPerson' in source ? source : buildLineages(source);
}

/**
 * An automatic list as the gift's recipient would have it (1220): a rule or
 * condition of Ancestors, Descendants or Family of `home` (the sender's home
 * person) names `recipient` instead; any other person stays, a fixed list
 * stays as it is, and so does the name. The list itself when nothing changes.
 */
export function listForRecipient(list: PersonList, home: PersonId, recipient: PersonId, data: Pick<StromData, 'persons'>): PersonList {
    if (home === recipient || !listIsAuto(list) || !data.persons[recipient]) return list;
    const personName = shownName(data.persons[recipient]);
    let changed = false;
    const node = (n: RuleNode): RuleNode => {
        if (n.t === 'group') return { ...n, items: n.items.map(node) };
        if ((n.c === 'ancestors' || n.c === 'descendants' || n.c === 'family') && n.p.personId === home) {
            changed = true;
            return { ...n, p: { ...n.p, personId: recipient, personName } } as RuleNode;
        }
        return n;
    };
    const out: PersonList = { ...list };
    if (list.custom) {
        out.custom = { ...list.custom, root: node(list.custom.root) as typeof list.custom.root };
    } else if ((list.rule?.kind === 'ancestors' || list.rule?.kind === 'descendants') && list.rule.personId === home) {
        changed = true;
        out.rule = { ...list.rule, personId: recipient, personName };
    }
    return changed ? out : list;
}

/**
 * Every list of people of the whole tree with a highlight on, as the gift of the cut
 * `sub` (the cut's own tree, giftCutData) would carry it: its people in the
 * cut (an automatic list's worked out on the whole tree), without `protectedIds`,
 * its notes without the ones naming a protected living person of the whole
 * tree (`outside`: the living outside the cut, as the output's protection
 * knows them). The lists in the tree's order; for recipients first. With
 * `recipient` (the first one of the gift), an automatic list about the sender's
 * home person (the person the tree opens on) is worked out for the recipient
 * (listForRecipient); its name stays.
 */
export function planGiftAlerts(
    source: StromData | LineageIndex, sub: StromData, protectedIds: ReadonlySet<PersonId>,
    opts: { outside?: CutOutside; omittedLabel?: string; recipient?: PersonId } = {},
): GiftAlertPlan[] {
    const whole = 'rodByPerson' in source ? source.data : source;
    const home = opts.recipient ? startupPerson(whole)?.id : undefined;
    const lists = (peopleListsOf(whole.personLists) ?? []).filter(l => l.alert?.on);
    if (lists.length === 0) return [];
    let index: LineageIndex | null = null;
    // A text that names a protected living person: the scrubber of the output changes it.
    let names: ((text: string) => string) | null = null;
    const namesProtected = (text: string): boolean => {
        if (!names) {
            const persons = { ...sub.persons };
            for (const id of protectedIds) delete persons[id];
            names = livingNames({ ...sub, persons }, sub, opts.omittedLabel ?? '…', opts.outside);
        }
        return names(text) !== text;
    };
    const out: GiftAlertPlan[] = [];
    for (const l of lists) {
        const auto = listIsAuto(l);
        const ids = listPersonIds(index ??= indexOf(source), home && opts.recipient ? listForRecipient(l, home, opts.recipient, whole) : l, { out: true });
        const inCut = ids.filter(id => !!sub.persons[id] && !sub.persons[id].isPlaceholder);
        const people = inCut.filter(id => !protectedIds.has(id));
        const alert = l.alert!;
        const noteHidden = !!alert.note && namesProtected(alert.note);
        let personNotesHidden = 0;
        const keep = new Set(people);
        const notes = auto ? [] : (l.personNotes ?? []).filter(n => keep.has(n.person)).filter(n => {
            if (!namesProtected(n.note)) return true;
            personNotesHidden++;
            return false;
        });
        let list: PersonList | null = null;
        if (people.length > 0) {
            const next: PersonList = structuredClone(l);
            // A fixed list in the state of now (an automatic one without its rule).
            next.dynamic = false;
            delete next.rule;
            delete next.custom;
            delete next.customUnknown;
            delete next.removed;
            delete next.done;
            delete next.checklist;
            delete next.origin;
            // No brief and no proposed people: the gift's list is a finished one (spec 190 N2).
            delete next.request;
            delete next.proposed;
            next.personIds = people;
            if (notes.length) next.personNotes = notes; else delete next.personNotes;
            const { note: _note, ...rest } = alert;
            next.alert = { ...rest, ...(alert.note && !noteHidden ? { note: alert.note } : {}), on: true, gift: true, where: { card: true, table: false } };
            // The name it shows (an automatic list's may come from its rule).
            // without the name of a list of houses or files, which does not go along (spec 202 K3.3).
            next.name = listNameOut(l, whole.personLists ?? []);
            list = next;
        }
        out.push({
            listId: l.id, kind: 'people', items: people.length, name: listDisplayName(l) || l.name, symbol: alert.symbol, gift: !!alert.gift, auto,
            inCut: inCut.length, people, itemKeys: [], omitted: inCut.length - people.length,
            omittedIds: inCut.filter(id => protectedIds.has(id)), noteHidden, personNotesHidden, list,
        });
    }
    return out.sort((a, b) => Number(b.gift) - Number(a.gift));
}

/** The list's files that `out` carries a picture or document of, each once, by the attachment there. */
function filesIn(out: StromData, list: ItemList): { item: ListFileItem; att: string }[] {
    const here = Object.values(out.media ?? {}).filter(a => !!a.dataUrl && !a.originalOnly);
    const files = (work: boolean): ItemFile[] => here.map(a => {
        const sha = a.original?.sha256?.toLowerCase();
        const own = work && !sha ? workingCopySha(a.dataUrl) : undefined;
        return { att: a.id, ...(sha ? { sha } : {}), ...(own ? { work: own } : {}) };
    });
    const items = list.media ?? [];
    let find = fileFinder(files(false));
    // The working copies are hashed only when an item names a file not found without it.
    if (items.some(i => i.sha && !find(i))) find = fileFinder(files(true));
    const seen = new Set<string>();
    return items.flatMap(item => {
        const att = find(item)?.att;
        if (!att || seen.has(att)) return [];
        seen.add(att);
        return [{ item, att }];
    });
}

/**
 * Every list of houses and files of the whole tree with a highlight on, as the package with the data `out` (protected,
 * without what it leaves out; `sub` the cut before the protection) would carry it: a fixed list as it is now, only of
 * the houses and files that are in `out` – by their keys there, without the research's numbers and hashes – and
 * without a note naming a protected living person, in the cut or outside it (`outside`).
 */
export function planGiftItemLists(
    source: StromData | LineageIndex, out: StromData, sub: StromData, opts: { outside?: CutOutside; omittedLabel?: string } = {},
): GiftAlertPlan[] {
    const whole = 'rodByPerson' in source ? source.data : source;
    const lists = highlighting(whole).filter(isItemList);
    if (!lists.length) return [];
    const index = indexOf(source);
    const names = livingNames(out, sub, opts.omittedLabel ?? '…', opts.outside);
    const clean = (note: string | undefined): string | undefined => (note && names(note) === note ? note : undefined);
    return lists.map((l): GiftAlertPlan => {
        const live = itemListForOut(index, l);
        const alert = itemListAlert(l)!;
        let hidden = 0;
        const noteOf = (note: string | undefined): { note?: string } => {
            const kept = clean(note);
            if (note && !kept) hidden++;
            return kept ? { note: kept } : {};
        };
        // Listed one by one: whatever else the list has (its rule, brief, description) stays home.
        let list: ItemList = {
            id: l.id, kind: l.kind, name: names(listDisplayName(l) || l.name), dynamic: false, personIds: [], sort: l.sort, updated: l.updated,
            alert: { on: true, symbol: alert.symbol, ...(alert.preset ? { preset: alert.preset } : {}), where: { card: true, table: false }, gift: true, ...(clean(alert.note) ? { note: alert.note } : {}) },
        };
        if (l.kind === 'houses') {
            const titles = new Map(collectHouses(out).map(h => [h.id, houseTitle(h)]));
            const groups = houseGroups(out);
            const houses = (itemListWithin(whole, out, { ...live, custom: undefined }, workingCopySha)?.houses ?? [])
                .map(h => ({ house: h.house, name: titles.get(groups.get(h.house) ?? h.house) ?? '', ...noteOf(h.note) }));
            list = { ...list, houses };
        } else {
            list = { ...list, media: filesIn(out, live).map(({ item, att }) => ({ att, ...noteOf(item.note) })) };
        }
        const itemKeys = l.kind === 'houses' ? shownHouses(out, list).map(r => r.house?.id ?? r.keys[0]!) : list.media!.map(m => m.att!);
        const items = itemKeys.length;
        return {
            listId: l.id, kind: l.kind, name: l.name, symbol: alert.symbol, gift: alert.gift, auto: listIsAuto(l),
            inCut: l.kind === 'houses' ? shownHouses(whole, live).filter(r => r.house).length : listItems(live).length, items,
            people: [], itemKeys, omitted: 0, omittedIds: [], noteHidden: !!alert.note && !clean(alert.note), personNotesHidden: hidden,
            list: items ? list : null,
        };
    });
}

/** The plans of every kind together: the lists for recipients first, each in the tree's order. */
export function orderedGiftPlans(data: Pick<StromData, 'personLists'>, plans: readonly GiftAlertPlan[]): GiftAlertPlan[] {
    const at = new Map((data.personLists ?? []).map((l, i) => [l.id, i]));
    return [...plans].sort((a, b) => Number(b.gift) - Number(a.gift) || (at.get(a.listId) ?? 0) - (at.get(b.listId) ?? 0));
}

/**
 * The gift's own tree with only the chosen lists (`chosen`: ids), each as its
 * plan says; every other list stays out of the package (spec 189
 * §13). Mutates and returns `sub`.
 */
export function applyGiftAlerts(sub: StromData, plans: readonly GiftAlertPlan[], chosen: readonly string[]): StromData {
    // In the order of the choice: the giver's order of the lists in the gift's app, its cover page and its tour.
    const lists = [...new Set(chosen)].map(id => plans.find(p => p.listId === id)?.list).filter((l): l is PersonList => !!l);
    if (lists.length) sub.personLists = lists; else delete sub.personLists;
    return sub;
}

/** What the gift leaves out of the chosen lists (the guide's summary, V6). */
export interface GiftAlertSummary {
    lists: { listId: string; name: string; kind: GiftAlertPlan['kind']; items: number }[];
    /** People in all the chosen lists of people (each once). */
    people: number;
    /** Houses and files in all the chosen lists of the kind (each once). */
    houses: number;
    media: number;
    /** The chosen lists of houses or files the package has nothing of: left out. */
    empty: { listId: string; name: string; kind: ItemListKind }[];
    omitted: { listId: string; name: string; count: number }[];
    /** The protected living left out of all the chosen lists (each once). */
    omittedPeople: number;
    notesHidden: { listId: string; name: string }[];
    /** Notes on people left out; `itemNotesHidden`: on houses and files. */
    personNotesHidden: number;
    itemNotesHidden: number;
}

export function giftAlertSummary(plans: readonly GiftAlertPlan[], chosen: readonly string[]): GiftAlertSummary {
    const pick = new Set(chosen);
    // The lists in the order of the choice (the giver's), as the package carries them.
    const picked = [...pick].map(id => plans.find(p => p.listId === id)).filter((p): p is GiftAlertPlan => !!p);
    const on = picked.filter(p => p.items > 0);
    const itemsOf = (kind: ItemListKind): number => new Set(on.flatMap(p => (p.kind === kind ? p.itemKeys : []))).size;
    return {
        lists: on.map(p => ({ listId: p.listId, name: p.name, kind: p.kind, items: p.items })),
        empty: picked.flatMap(p => (p.items || p.kind === 'people' ? [] : [{ listId: p.listId, name: p.name, kind: p.kind }])),
        people: new Set(on.flatMap(p => p.people)).size, houses: itemsOf('houses'), media: itemsOf('media'),
        omitted: picked.filter(p => p.omitted > 0).map(p => ({ listId: p.listId, name: p.name, count: p.omitted })),
        omittedPeople: new Set(picked.flatMap(p => p.omittedIds)).size,
        notesHidden: on.filter(p => p.noteHidden).map(p => ({ listId: p.listId, name: p.name })),
        personNotesHidden: on.reduce((n, p) => n + (p.kind === 'people' ? p.personNotesHidden : 0), 0),
        itemNotesHidden: on.reduce((n, p) => n + (p.kind === 'people' ? 0 : p.personNotesHidden), 0),
    };
}

/** A highlighted person's relation to a recipient, in the package's language (V3). */
export interface GiftAlertRelation { person: PersonId; text: string }

/**
 * The relation of every person of the gift's lists to the recipients (V3):
 * the term to the first recipient that has one ("great-great-uncle"), with
 * the recipient's name for a couple. None for a person without a relation or
 * a recipient. From the package's data (the protected tree).
 */
export function giftAlertRelations(data: StromData, recipients: readonly PersonId[], lang: Language): GiftAlertRelation[] {
    const people = new Set<PersonId>();
    for (const l of peopleListsOf(data.personLists) ?? []) if (l.alert?.on) for (const id of l.personIds ?? []) people.add(id);
    const present = recipients.filter(r => !!data.persons[r]);
    if (people.size === 0 || present.length === 0) return [];
    const A = getStringsForLang(lang).giftTree.alert;
    const out: GiftAlertRelation[] = [];
    for (const id of people) {
        if (!data.persons[id] || present.includes(id)) continue;
        for (const r of present) {
            const k = findRelationship(data, r, id);
            const term = k?.term[lang as keyof typeof k.term];
            if (!term) continue;
            out.push({ person: id, text: present.length > 1 ? A.relation(term, shownName(data.persons[r]) || '?') : term });
            break;
        }
    }
    return out;
}
