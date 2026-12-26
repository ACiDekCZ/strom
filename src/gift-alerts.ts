/**
 * The highlights of lists of people in a gift (spec 189 U4, §13, §16): which
 * lists with a highlight the package carries (by default those for
 * recipients, D2: never remembered), each as a fixed list in the state it has
 * when the package is made, without the protected living (no mark, no note,
 * not among the recommended), a list's note or a person's note that names a
 * protected living person (the whole tree's, by name or P-number) left out,
 * and what all that left out for the guide's summary (V6). The relation of
 * each highlighted person to the recipient (V3) for the app's panel and tour.
 * Pure: the guide and the package call it.
 */

import type { LineageIndex } from './lineage.js';
import { buildLineages } from './lineage.js';
import type { PersonId, PersonList, PersonListAlertSymbol, RuleNode, StromData } from './types.js';
import { startupPerson } from './default-person.js';
import { peopleListsOf } from './list-kinds.js';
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
    name: string;
    symbol: PersonListAlertSymbol;
    /** For recipients (preselected); otherwise a work list. */
    gift: boolean;
    /** An automatic list: saved as it is when the package is made. */
    auto: boolean;
    /** The list's people in the gift's cut. */
    inCut: number;
    /** Of them the ones it carries (the protected living left out). */
    people: PersonId[];
    /** The protected living left out. */
    omitted: number;
    /** Who they are (to count a person in two lists once). */
    omittedIds: PersonId[];
    /** The list's note names a protected living person: left out. */
    noteHidden: boolean;
    /** Notes on people left out because they name a protected living person. */
    personNotesHidden: number;
    /** The list as the gift carries it (null: nobody left). */
    list: PersonList | null;
}

/** The lists for recipients with a highlight: a gift's default choice (D2). */
export function defaultGiftAlertLists(data: Pick<StromData, 'personLists'>): string[] {
    return (peopleListsOf(data.personLists) ?? []).filter(l => l.alert?.on && l.alert.gift).map(l => l.id);
}

/** Whether the tree has a list with a highlight at all. */
export function hasAlertLists(data: Pick<StromData, 'personLists'>): boolean {
    return (peopleListsOf(data.personLists) ?? []).some(l => l.alert?.on);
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
 * Every list of the whole tree with a highlight on, as the gift of the cut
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
            listId: l.id, name: listDisplayName(l) || l.name, symbol: alert.symbol, gift: !!alert.gift, auto,
            inCut: inCut.length, people, omitted: inCut.length - people.length,
            omittedIds: inCut.filter(id => protectedIds.has(id)), noteHidden, personNotesHidden, list,
        });
    }
    return out.sort((a, b) => Number(b.gift) - Number(a.gift));
}

/**
 * The gift's own tree with only the chosen lists (`chosen`: ids), each as its
 * plan says; every other list of people stays out of the package (spec 189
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
    lists: { listId: string; name: string; people: number }[];
    /** People in all the chosen lists (each once). */
    people: number;
    omitted: { listId: string; name: string; count: number }[];
    /** The protected living left out of all the chosen lists (each once). */
    omittedPeople: number;
    notesHidden: { listId: string; name: string }[];
    personNotesHidden: number;
}

export function giftAlertSummary(plans: readonly GiftAlertPlan[], chosen: readonly string[]): GiftAlertSummary {
    const pick = new Set(chosen);
    // The lists in the order of the choice (the giver's), as the package carries them.
    const picked = [...pick].map(id => plans.find(p => p.listId === id)).filter((p): p is GiftAlertPlan => !!p);
    const on = picked.filter(p => p.people.length > 0);
    return {
        lists: on.map(p => ({ listId: p.listId, name: p.name, people: p.people.length })),
        people: new Set(on.flatMap(p => p.people)).size,
        omitted: picked.filter(p => p.omitted > 0).map(p => ({ listId: p.listId, name: p.name, count: p.omitted })),
        omittedPeople: new Set(picked.flatMap(p => p.omittedIds)).size,
        notesHidden: on.filter(p => p.noteHidden).map(p => ({ listId: p.listId, name: p.name })),
        personNotesHidden: on.reduce((n, p) => n + p.personNotesHidden, 0),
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
