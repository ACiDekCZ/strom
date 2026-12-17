/**
 * A list from the agent (spec 190 U4, the data part): the brief and the
 * agent's proposed people as stored (sanitizePersonListRequest,
 * sanitizeProposed), through GEDCOM `_DATA` and back, kept right when people
 * are deleted or merged and for a part of the tree; taking out by hand
 * (`removed` on a list with a brief), confirming, putting back, a copy; the
 * name taken from a brief and the tree's most frequent birthplace; a gift, a
 * share and a protected output without both fields (N2), a backup with them;
 * the DataManager's steps and toasts; the texts impersonal in four languages.
 * Invented people only.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { applyContentOptions, applyLivingPrivacy } from '../privacy.js';
import { protectForOutput, OUTPUT_STEPS, type OutputKind } from '../output-privacy.js';
import { gedcomListItems, listsFromRecords, openAppItem } from '../ged-lists.js';
import { planGiftAlerts } from '../gift-alerts.js';
import {
    LIST_REQUEST_MAX, copyAgentWork, deriveListName, onPersonDeleted, onPersonsMerged, proposedSet, sanitizePersonList,
    sanitizePersonListRequest, sanitizeProposed, subsetForSubtree, topBirthPlace, withListRequest, withNotesFitted,
    withPersonRestored, withPersonsRemoved, withProposedConfirmed, withoutAgentWork,
} from '../person-lists.js';
import { getStringsForLang, setLanguage, strings } from '../strings.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { Person, PersonId, PersonList, StromData, TreeId } from '../types.js';

const id = (s: string) => s as PersonId;
const AT = '2026-12-15T09:00:00.000Z';
const NOW = '2026-12-17T14:05:00.000Z';

function person(pid: string, firstName: string, lastName: string, extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName, lastName, gender: 'male', partnerships: [], parentIds: [], childIds: [], ...extra } as Person;
}

/** Four invented people (two deceased soldiers, a living woman, a stand-in), three born in Velnholm. */
function tree(): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: {
            orm: person('orm', 'Ormand', 'Kestrevik', { birthDate: '1890', deathDate: '1950', birthPlace: 'Velnholm' }),
            tav: person('tav', 'Tavin', 'Kestrevik', { birthDate: '1893', deathDate: '1916', birthPlace: 'Velnholm' }),
            ysa: person('ysa', 'Ysara', 'Brennquist', { gender: 'female', birthDate: '1990-04-12', birthPlace: ' Velnholm ' }),
            ulf: person('ulf', 'Ulfrik', 'Marrow', { birthDate: '1888', deathDate: '1960', birthPlace: 'Dornach' }),
            q: person('q', '?', '', { isPlaceholder: true, birthPlace: 'Dornach' }),
        } as StromData['persons'],
        partnerships: {},
    };
}

/** The soldiers' list the agent made: Ormand confirmed, Tavin and Ysara proposed. */
function agentList(over: Partial<PersonList> = {}): PersonList {
    return {
        id: 'pl1', name: 'Soldiers of the war', dynamic: false, sort: 'manual', updated: AT,
        personIds: [id('orm'), id('tav'), id('ysa')],
        request: { text: 'Soldiers of the First World War with a documented source', at: AT, task: 'T0042' },
        proposed: [
            { person: id('tav'), at: AT, sources: ['S0012'], task: 'T0042' },
            { person: id('ysa'), at: '2026-12-16T09:00:00.000Z', task: 'T0042' },
        ],
        personNotes: [{ person: id('tav'), note: 'Fell at the river (Muster roll S0012)' }],
        ...over,
    };
}

beforeEach(() => setLanguage('en'));

describe('the stored brief and proposals (spec 190, data version unchanged)', () => {
    it('a brief keeps its text cut to 2 000 characters, a valid time and a T… task only', () => {
        expect(sanitizePersonListRequest({ text: '  Soldiers\r\nwith a source  ', at: AT, task: 'T7' }))
            .toEqual({ text: 'Soldiers\nwith a source', at: AT, task: 'T7' });
        expect(sanitizePersonListRequest({ text: 'x'.repeat(LIST_REQUEST_MAX + 50), at: 'yesterday', task: 'P1' }))
            .toEqual({ text: 'x'.repeat(LIST_REQUEST_MAX), at: '' });
        // A surrogate pair at the cut is never torn apart.
        const cut = sanitizePersonListRequest({ text: 'x'.repeat(LIST_REQUEST_MAX - 1) + '😀', at: AT })!;
        expect(cut.text).toBe('x'.repeat(LIST_REQUEST_MAX - 1));
        expect(sanitizePersonListRequest({ text: '   ', at: AT })).toBeUndefined();
        expect(sanitizePersonListRequest('Soldiers')).toBeUndefined();
    });

    it('proposals keep only the list’s people, each once, S… sources (at most 20) and a T… task', () => {
        const people = ['orm', 'tav'];
        const sources = Array.from({ length: 25 }, (_, i) => `S${i + 1}`);
        expect(sanitizeProposed([
            { person: 'tav', at: AT, sources: ['S0012', 'S0012', '@S3@', 'book', 7], task: 'T1' },
            { person: 'tav', at: AT, sources: ['S9'] },
            { person: 'stranger', at: AT },
            { person: 'orm', at: 'soon', sources, task: 'x' },
            null, 'orm',
        ], people)).toEqual([
            { person: 'tav', at: AT, sources: ['S0012'], task: 'T1' },
            { person: 'orm', at: '', sources: sources.slice(0, 20) },
        ]);
        expect(sanitizeProposed([{ person: 'stranger', at: AT }], people)).toBeUndefined();
        expect(sanitizeProposed('tav', people)).toBeUndefined();
    });

    it('a fixed list keeps both; an automatic one keeps the brief as text and drops the proposals', () => {
        const fixed = sanitizePersonList(agentList())!;
        expect(fixed.request).toEqual(agentList().request);
        expect(fixed.proposed).toEqual(agentList().proposed);
        const auto = sanitizePersonList({ ...agentList(), dynamic: true, rule: { kind: 'added', days: 7 } })!;
        expect(auto.request?.text).toBe(agentList().request!.text);
        expect(auto.proposed).toBeUndefined();
        expect(auto.personNotes).toBeUndefined();
        // Reading and writing back an unchanged list changes nothing, its time neither (nothing sent for nothing).
        expect(sanitizePersonList(JSON.parse(JSON.stringify(fixed)))).toEqual(fixed);
        expect(fixed.updated).toBe(AT);
    });

    it('a newer app’s fields beside them still stay as they came', () => {
        const l = sanitizePersonList({ ...agentList(), description: { text: 'Later', at: AT, by: 'agent' } })!;
        expect((l as unknown as Record<string, unknown>).description).toEqual({ text: 'Later', at: AT, by: 'agent' });
    });

    it('withNotesFitted drops the proposals of people no longer in the list and all of an automatic list', () => {
        const l = withNotesFitted({ ...agentList(), personIds: [id('orm'), id('tav')] });
        expect(l.proposed?.map(p => p.person)).toEqual(['tav']);
        const auto = withNotesFitted({ ...agentList(), dynamic: true, rule: { kind: 'added', days: 7 } });
        expect(auto.proposed).toBeUndefined();
        expect(auto.request).toBeDefined();
        const same = agentList();
        expect(withNotesFitted(same)).toBe(same);
    });

    it('GEDCOM `_DATA` carries proposed[].person as the file’s xref and reads it back', () => {
        const d = tree();
        d.personLists = [agentList()];
        const xref: Record<string, string> = { orm: '@I1@', tav: '@I2@', ysa: '@I3@' };
        const [item] = gedcomListItems(d, {
            person: x => xref[x], family: () => undefined, isTreeId: x => x in d.persons,
        });
        const json = JSON.parse(item.data!);
        expect(json.proposed.map((p: { person: string }) => p.person)).toEqual(['@I2@', '@I3@']);
        expect(json.proposed[0].sources).toEqual(['S0012']);
        expect(json.request).toEqual(agentList().request);
        const back = Object.fromEntries(Object.entries(xref).map(([k, v]) => [v, k]));
        const rec = { ...openAppItem('list'), id: item.id, upd: item.upd, data: item.data };
        const { items } = listsFromRecords([rec], { person: x => back[x], family: () => undefined });
        expect(items[0].proposed).toEqual(agentList().proposed);
        expect(items[0].request).toEqual(agentList().request);
        // A person the file does not have (the research gave null) is no proposal.
        const gone = { ...rec, data: item.data!.replace('"@I3@"', 'null') };
        expect(listsFromRecords([gone], { person: x => back[x], family: () => undefined }).items[0].proposed?.map(p => p.person)).toEqual(['tav']);
    });
});

describe('keeping the proposals right when people go', () => {
    it('a deleted person’s proposal goes with the person', () => {
        const d = tree();
        d.personLists = [agentList()];
        expect(onPersonDeleted(d, id('ysa'))).toBe(1);
        expect(d.personLists[0].proposed?.map(p => p.person)).toEqual(['tav']);
        onPersonDeleted(d, id('tav'));
        expect(d.personLists[0].proposed).toBeUndefined();
        expect(d.personLists[0].personNotes).toBeUndefined();
    });

    it('merged: the kept person takes the proposal and the note; both proposed: one row, sources joined, the earlier time', () => {
        const d = tree();
        d.personLists = [agentList({ personIds: [id('tav'), id('ulf')], proposed: [{ person: id('tav'), at: AT, sources: ['S0012'], task: 'T0042' }] })];
        onPersonsMerged(d, id('orm'), id('tav'));
        expect(d.personLists[0].personIds).toEqual(['orm', 'ulf']);
        expect(d.personLists[0].proposed).toEqual([{ person: 'orm', at: AT, sources: ['S0012'], task: 'T0042' }]);
        expect(d.personLists[0].personNotes).toEqual([{ person: 'orm', note: 'Fell at the river (Muster roll S0012)' }]);

        const e = tree();
        e.personLists = [agentList({
            personIds: [id('tav'), id('ysa')],
            proposed: [{ person: id('tav'), at: '2026-12-16T09:00:00.000Z', sources: ['S1'] }, { person: id('ysa'), at: AT, sources: ['S2', 'S1'], task: 'T9' }],
        })];
        onPersonsMerged(e, id('tav'), id('ysa'));
        expect(e.personLists[0].proposed).toEqual([{ person: 'tav', at: AT, sources: ['S1', 'S2'], task: 'T9' }]);
    });

    it('merged with a person confirmed in the list: the merged person is confirmed', () => {
        const d = tree();
        d.personLists = [agentList()];
        // Ormand confirmed, Tavin proposed.
        onPersonsMerged(d, id('orm'), id('tav'));
        expect(d.personLists[0].proposed?.map(p => p.person)).toEqual(['ysa']);
        const e = tree();
        e.personLists = [agentList()];
        onPersonsMerged(e, id('tav'), id('orm'));
        expect(e.personLists[0].proposed?.map(p => p.person)).toEqual(['ysa']);
    });

    it('a part of the tree keeps the proposals of its people only', () => {
        const [l] = subsetForSubtree([agentList()], new Set(['orm', 'ysa']))!;
        expect(l.proposed?.map(p => p.person)).toEqual(['ysa']);
        expect(subsetForSubtree([agentList()], new Set(['orm']))![0].proposed).toBeUndefined();
    });
});

describe('the changes of a list from the agent', () => {
    it('taking out by hand writes `removed` on a list with a brief or proposals, and clears their proposal and note', () => {
        const l = withPersonsRemoved(agentList(), [id('tav')], NOW);
        expect(l.personIds).toEqual(['orm', 'ysa']);
        expect(l.removed).toEqual(['tav']);
        expect(l.proposed?.map(p => p.person)).toEqual(['ysa']);
        expect(l.personNotes).toBeUndefined();
        expect(l.updated).toBe(NOW);
        // Only proposals, no brief (the agent made the list itself).
        const { request: _r, ...noBrief } = agentList();
        expect(withPersonsRemoved(noBrief, [id('orm')], NOW).removed).toEqual(['orm']);
        // Only a brief, nothing proposed any more.
        expect(withPersonsRemoved(agentList({ proposed: undefined }), [id('orm')], NOW).removed).toEqual(['orm']);
        // A plain fixed list made by hand still keeps no `removed`.
        const plain: PersonList = { id: 'p', name: 'Plain', dynamic: false, sort: 'manual', updated: AT, personIds: [id('orm')] };
        expect(withPersonsRemoved(plain, [id('orm')], NOW).removed).toBeUndefined();
    });

    it('confirming takes people out of `proposed` only; nothing proposed among them = the list itself', () => {
        const list = agentList();
        const one = withProposedConfirmed(list, [id('tav')], NOW);
        expect(one.proposed?.map(p => p.person)).toEqual(['ysa']);
        expect(one.personIds).toEqual(list.personIds);
        expect(one.personNotes).toEqual(list.personNotes);
        expect(one.updated).toBe(NOW);
        const all = withProposedConfirmed(list, [...proposedSet(list)], NOW);
        expect(all.proposed).toBeUndefined();
        expect(withProposedConfirmed(list, [id('orm')], NOW)).toBe(list);
        expect(proposedSet(list)).toEqual(new Set(['tav', 'ysa']));
        expect(proposedSet({ ...list, proposed: undefined }).size).toBe(0);
    });

    it('put back: out of `removed`, at the end of the list, confirmed', () => {
        const out = withPersonsRemoved(agentList(), [id('tav')], AT);
        const back = withPersonRestored(out, id('tav'), NOW);
        expect(back.personIds).toEqual(['orm', 'ysa', 'tav']);
        expect(back.removed).toBeUndefined();
        expect(proposedSet(back).has(id('tav'))).toBe(false);
        expect(back.updated).toBe(NOW);
        expect(withPersonRestored(back, id('tav'), NOW)).toBe(back);
    });

    it('a brief written: `at` now, the open task kept; the same or an empty text changes nothing', () => {
        const list = agentList();
        const l = withListRequest(list, '  Soldiers of both wars ', NOW);
        expect(l.request).toEqual({ text: 'Soldiers of both wars', at: NOW, task: 'T0042' });
        expect(l.updated).toBe(NOW);
        expect(withListRequest(list, list.request!.text, NOW)).toBe(list);
        expect(withListRequest(list, '  ', NOW)).toBe(list);
        const { request: _r, ...none } = list;
        expect(withListRequest(none, 'New brief', NOW).request).toEqual({ text: 'New brief', at: NOW });
    });

    it('a copy keeps the brief without a task, given now, no proposals, the people taken out', () => {
        const copy = copyAgentWork(structuredClone(agentList({ removed: [id('ulf')] })), NOW);
        expect(copy.request).toEqual({ text: agentList().request!.text, at: NOW });
        expect(copy.proposed).toBeUndefined();
        expect(copy.removed).toEqual(['ulf']);
    });
});

describe('a name from a brief and the place of an example', () => {
    it('the first sentence, at most six words, without the punctuation at its end', () => {
        expect(deriveListName('Vojáci 1. světové války (1914–1918) s doloženým pramenem – kmenový list.')).toBe('Vojáci 1. světové války');
        expect(deriveListName('Soldiers of the First World War (1914–1918) with a documented source')).toBe('Soldiers of the First World War');
        expect(deriveListName('Emigrants to America according to sources (passenger lists).')).toBe('Emigrants to America according to sources');
        expect(deriveListName('Married women whose maiden name is missing.')).toBe('Married women whose maiden name is');
        expect(deriveListName('Women without a maiden name. Only the married ones.')).toBe('Women without a maiden name');
        expect(deriveListName('Born in Velnholm; no source')).toBe('Born in Velnholm');
        expect(deriveListName('Born in Velnholm - no source')).toBe('Born in Velnholm');
        expect(deriveListName('Soldaten im 1. Weltkrieg\nmit Quelle')).toBe('Soldaten im 1. Weltkrieg');
        expect(deriveListName('Who emigrated?')).toBe('Who emigrated');
        expect(deriveListName('   ')).toBe('');
    });

    it('the most frequent birthplace (a stand-in not counted), else null', () => {
        expect(topBirthPlace(tree())).toBe('Velnholm');
        const d = tree();
        delete d.persons[id('ysa')].birthPlace;
        // A tie: the first in alphabetical order (Dornach once without the stand-in, Velnholm twice).
        d.persons[id('orm')].birthPlace = 'Dornach';
        expect(topBirthPlace(d)).toBe('Dornach');
        expect(topBirthPlace({ persons: {} })).toBeNull();
    });
});

describe('a gift, a share and a protected output carry no brief and no proposals (N2)', () => {
    const YEAR = 2026;
    const withList = (): StromData => ({ ...tree(), personLists: [agentList({ alert: { on: true, symbol: null, where: { card: true, table: false }, gift: true } })] });
    const KINDS = Object.keys(OUTPUT_STEPS) as OutputKind[];

    it('gift, share and its packet: never, also under full data', () => {
        for (const kind of ['gift', 'share', 'sharePacket'] as OutputKind[]) {
            const out = protectForOutput(withList(), 'full', kind, { year: YEAR });
            expect(out.personLists?.[0].request, kind).toBeUndefined();
            expect(out.personLists?.[0].proposed, kind).toBeUndefined();
            expect(out.personLists?.[0].personIds, kind).toBeDefined();
        }
    });

    it('every output protecting the living leaves them out; the full file of the tree and GEDCOM keep them', () => {
        for (const kind of KINDS) {
            const out = protectForOutput(withList(), 'initials', kind, { year: YEAR });
            const l = out.personLists?.find(x => x.id === 'pl1');
            expect(l?.request, kind).toBeUndefined();
            expect(l?.proposed, kind).toBeUndefined();
        }
        for (const kind of ['html', 'gedcom'] as OutputKind[]) {
            const l = protectForOutput(withList(), 'full', kind, { year: YEAR }).personLists![0];
            expect(l.request, kind).toEqual(agentList().request);
            expect(l.proposed, kind).toEqual(agentList().proposed);
        }
    });

    it('a backup (JSON) keeps both; the gift’s own plan of the list neither', () => {
        const backup = applyContentOptions(applyLivingPrivacy(withList(), 'full'), true);
        expect(backup.personLists![0].request).toEqual(agentList().request);
        expect(backup.personLists![0].proposed).toEqual(agentList().proposed);
        const d = withList();
        const [plan] = planGiftAlerts(d, d, new Set());
        expect(plan.list?.request).toBeUndefined();
        expect(plan.list?.proposed).toBeUndefined();
        expect(withoutAgentWork(agentList())).not.toHaveProperty('request');
    });
});

describe('DataManager', () => {
    const TREE = 'lists-agent-tree' as TreeId;
    const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
    let toasts: { description: string; toast?: { text: string } }[];

    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(TreeManager, 'getActiveTreeMetadata').mockReturnValue(null);
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        dm.data = migrateData({ ...tree(), personLists: [agentList()] });
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
        toasts = [];
        DataManager.onMutationCommitted = (description, toast) => { toasts.push({ description, toast }); };
    });
    afterEach(() => {
        DataManager.onMutationCommitted = null;
        vi.restoreAllMocks();
    });

    it('loading keeps the brief and proposals and the list’s time', () => {
        const l = DataManager.getPersonList('pl1')!;
        expect(l.request).toEqual(agentList().request);
        expect(l.proposed).toEqual(agentList().proposed);
        expect(l.updated).toBe(AT);
    });

    it('taking out names the person and says the agent will not add them again; one undo step', () => {
        expect(DataManager.removePersonsFromList('pl1', [id('tav')])).toBe(true);
        expect(toasts[toasts.length - 1]?.toast?.text).toBe('Tavin Kestrevik removed from the list. The agent will not add them again.');
        expect(DataManager.getPersonList('pl1')!.removed).toEqual(['tav']);
        DataManager.undo();
        expect(DataManager.getPersonList('pl1')!.proposed).toEqual(agentList().proposed);
    });

    it('confirming one is quiet, Confirm all says how many; each one undo step', () => {
        expect(DataManager.confirmProposedInList('pl1', [id('tav')])).toBe(true);
        expect(toasts[toasts.length - 1]?.toast).toBeUndefined();
        expect(DataManager.getPersonList('pl1')!.proposed?.map(p => p.person)).toEqual(['ysa']);
        expect(DataManager.confirmProposedInList('pl1', [id('tav')])).toBe(false);
        DataManager.undo();
        expect(DataManager.confirmProposedInList('pl1', [id('tav'), id('ysa')], true)).toBe(true);
        expect(toasts[toasts.length - 1]?.toast?.text).toBe('Confirmed: 2 people.');
        expect(DataManager.getPersonList('pl1')!.proposed).toBeUndefined();
        DataManager.undo();
        expect(DataManager.getPersonList('pl1')!.proposed?.length).toBe(2);
    });

    it('editing the note of a proposed person confirms the person in the same step', () => {
        expect(DataManager.setPersonListNote('pl1', id('ysa'), 'Served as a nurse')).toBe(true);
        const l = DataManager.getPersonList('pl1')!;
        expect(l.proposed?.map(p => p.person)).toEqual(['tav']);
        expect(l.personNotes?.find(n => n.person === 'ysa')?.note).toBe('Served as a nurse');
        DataManager.undo();
        const back = DataManager.getPersonList('pl1')!;
        expect(back.proposed?.map(p => p.person)).toEqual(['tav', 'ysa']);
        expect(back.personNotes?.some(n => n.person === 'ysa')).toBe(false);
    });

    it('put back with a toast naming the person and the list', () => {
        DataManager.removePersonsFromList('pl1', [id('orm')]);
        expect(DataManager.restorePersonToList('pl1', id('orm'))).toBe(true);
        expect(toasts[toasts.length - 1]?.toast?.text).toBe('Ormand Kestrevik is back in the list “Soldiers of the war”.');
        expect(DataManager.getPersonList('pl1')!.personIds?.slice(-1)[0]).toBe('orm');
        expect(DataManager.restorePersonToList('pl1', id('orm'))).toBe(false);
    });

    it('"Save only" writes the brief keeping its task; a copy has the brief without a task and no proposals', () => {
        expect(DataManager.setPersonListRequest('pl1', 'Soldiers of both wars')).toBe(true);
        const l = DataManager.getPersonList('pl1')!;
        expect(l.request?.text).toBe('Soldiers of both wars');
        expect(l.request?.task).toBe('T0042');
        const copy = DataManager.duplicatePersonList('pl1')!;
        expect(copy.request?.text).toBe('Soldiers of both wars');
        expect(copy.request?.task).toBeUndefined();
        expect(copy.request?.at).toBe(copy.updated);
        expect(copy.proposed).toBeUndefined();
        expect(DataManager.getPersonList(copy.id)!.personIds).toEqual(l.personIds);
    });

    it('an automatic list made from it drops the proposals and keeps the brief', () => {
        DataManager.setPersonListRule('pl1', { kind: 'added', days: 30 }, true);
        const l = DataManager.getPersonList('pl1')!;
        expect(l.proposed).toBeUndefined();
        expect(l.request?.text).toBe(agentList().request!.text);
    });
});

describe('the texts (lists.agent, live.taskKinds.list)', () => {
    const LANGS = ['en', 'cs', 'de', 'pl'] as const;
    /** Every text of the block, functions called with sample values. */
    const texts = (lang: typeof LANGS[number]): string[] => {
        const a = getStringsForLang(lang).lists.agent as unknown as Record<string, unknown>;
        const out: string[] = [];
        const walk = (v: unknown) => {
            if (typeof v === 'string') out.push(v);
            else if (typeof v === 'function') out.push(String((v as (...x: unknown[]) => unknown)('Soldiers', 2, 3)), String((v as (...x: unknown[]) => unknown)(1, 1, 1)));
            else if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === 'object') Object.values(v).forEach(walk);
        };
        walk(a);
        return out;
    };

    it('the same keys in four languages, four examples each with {place} in the second', () => {
        const keys = Object.keys(getStringsForLang('en').lists.agent).sort();
        for (const lang of LANGS) {
            expect(Object.keys(getStringsForLang(lang).lists.agent).sort(), lang).toEqual(keys);
            const tpl = getStringsForLang(lang).lists.agent.tpl;
            expect(tpl.length, lang).toBe(4);
            expect(tpl[1].text, lang).toContain('{place}');
            expect(getStringsForLang(lang).live.taskKinds.list, lang).toBe({ en: 'Lists', cs: 'Seznamy', de: 'Listen', pl: 'Listy' }[lang]);
        }
    });

    it('impersonal: no you/your, vy/ty/váš, Sie/du/dein', () => {
        const bad: Record<string, RegExp> = {
            en: /\b(you|your|yours)\b/i,
            cs: /(^|[^\p{L}])(vy|ty|váš|vaše|vám|vás|tvůj|tvoje)(?![\p{L}])/iu,
            de: /\b(Sie|Ihr|Ihre|du|dein|deine)\b/,
            pl: /(^|[^\p{L}])(ty|twój|twoja|pan|pani)(?![\p{L}])/iu,
        };
        for (const lang of LANGS) for (const t of texts(lang)) expect(t, `${lang}: ${t}`).not.toMatch(bad[lang]);
    });

    it('counts are declined: cs osoba / osoby / osob, pl osoba / osoby / osób', () => {
        setLanguage('cs');
        expect(strings.lists.agent.toastArrived('Vojáci', 1, 0)).toBe('Seznam „Vojáci“ od agenta: 1 osoba, ke kontrole 0');
        expect(strings.lists.agent.toastAdded('Vojáci', 3)).toBe('Vojáci: agent přidal 3 osoby');
        expect(strings.lists.agent.toastConfirmed(5)).toBe('Potvrzeno: 5 osob.');
        expect(getStringsForLang('pl').lists.agent.toastConfirmed(5)).toBe('Potwierdzono: 5 osób.');
        expect(getStringsForLang('en').lists.agent.reqMeta('15 Dec 2026')).toBe('Given 15 Dec 2026');
        expect(getStringsForLang('en').lists.agent.reqMeta('15 Dec 2026', '17 Dec 14:05')).toBe('Given 15 Dec 2026 · agent last 17 Dec 14:05');
    });
});
