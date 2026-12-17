/**
 * A list from the agent in the detail of Lists of people (spec 190 U4, §5–§6): the brief's block by the gate (on,
 * the research off, none, a device, read-only, automatic, a phone), its open task, the meta line; the rows the agent
 * proposed (the AI tag, ✓, the sources) and where they are not shown (the archive, view mode); the filter To check
 * and Confirm all over rows not drawn, in one undo step. Invented people and sources only.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    confirmAllHtml, confirmButtonHtml, givenDate, lastAgentRun, lastRunDate, listOpenTask, noneFoundHtml, OPEN_TASK_GRACE_MS, peopleFilterHtml,
    peopleFilterOpts, proposedShownOf, proposedSourcesHtml, proposedTagHtml, removedLinkHtml, removedMenuHtml, removedPeopleOf, reqMetaText,
    requestRowHtml, reviewIds, shownPeopleFilter, sourcesByRef, type RequestRowOpts,
} from '../ui/person-list-agent-detail.js';
import { alertSectionHtml, listHasPersonNotes, personNoteHtml } from '../ui/person-list-alert-detail.js';
import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { proposedSet } from '../person-lists.js';
import { LISTS_AGENT_FEATURE } from '../research-link.js';
import { setLanguage, strings } from '../strings.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { PendingListTask } from '../list-task-store.js';
import type { Person, PersonId, PersonList, Source, StromData, TreeId } from '../types.js';

const id = (s: string) => s as PersonId;
const AT = '2026-12-15T09:00:00.000Z';
const NOW = Date.parse('2026-12-17T14:05:00.000Z');

/** The soldiers' list the agent made: Ormand confirmed, Tavin and Ysara proposed (Tavin with a source). */
function agentList(over: Partial<PersonList> = {}): PersonList {
    return {
        id: 'pl1', name: 'Soldiers of the war', dynamic: false, sort: 'manual', updated: AT,
        personIds: [id('orm'), id('tav'), id('ysa')],
        request: { text: 'Soldiers of the First World War with a documented source', at: AT },
        proposed: [
            { person: id('tav'), at: '2026-12-16T13:05:00.000Z', sources: ['S0012', 'S0099'], task: 'T0042' },
            { person: id('ysa'), at: '2026-12-16T09:00:00.000Z', task: 'T0042' },
        ],
        personNotes: [{ person: id('tav'), note: 'Fell at the river (Muster roll)' }],
        ...over,
    };
}

const opts = (o: Partial<RequestRowOpts> = {}): RequestRowOpts => ({ gate: 'on', narrow: false, ro: false, open: null, ...o });
const a = () => strings.lists.agent;

beforeEach(() => setLanguage('en'));

describe('the brief\'s block (§5)', () => {
    it('is not drawn for a list without a brief', () => {
        expect(requestRowHtml(agentList({ request: undefined }), opts())).toBe('');
    });

    it('with the gate on: the words whole in the tooltip, Given · agent last, Add from the brief (AI) and Edit the brief…, the hint', () => {
        const html = requestRowHtml(agentList(), opts());
        expect(html).toContain('class="pl-rule pa-req"');
        expect(html).toContain(`<span class="pl-rule-k">${a().reqKey}</span>`);
        expect(html).toContain('title="Soldiers of the First World War with a documented source"');
        expect(html).toContain(`<div class="pa-req-meta">${a().reqMeta(givenDate(AT), lastRunDate('2026-12-16T13:05:00.000Z'))}</div>`);
        expect(html).toMatch(/data-act="pa-fill"[^>]*>.*research-ai-badge/);
        expect(html).not.toContain('aria-disabled');
        expect(html).toContain(`data-act="pa-edit" data-key="pa-edit">${a().menuEdit}</button>`);
        expect(html).toContain(`<div class="pa-req-hint">${a().fillHint}</div>`);
        // No terminal mark: the bridge alone.
        expect(html).not.toContain('research-open-mark');
    });

    it('the research not running: Add greyed with its reason, Edit stays', () => {
        const html = requestRowHtml(agentList(), opts({ gate: 'offRun' }));
        expect(html).toContain(`data-act="pa-fill" data-key="pa-fill" aria-disabled="true" title="${a().offRun}"`);
        expect(html).toContain('data-act="pa-edit"');
    });

    it('without the gate (no research, the archive, a satellite): the words and the day only, no agent, no links', () => {
        const html = requestRowHtml(agentList(), opts({ gate: null }));
        expect(html).toContain(`<div class="pa-req-meta">${a().reqMeta(givenDate(AT))}</div>`);
        expect(html).not.toContain('agent last');
        expect(html).not.toContain('data-act="pa-');
        expect(html).not.toContain('research-ai-badge');
        expect(html).not.toContain('pa-req-hint');
    });

    it('a read-only tree or an automatic list: the words only (an automatic list keeps its brief as text)', () => {
        for (const html of [requestRowHtml(agentList(), opts({ ro: true })), requestRowHtml(agentList({ dynamic: true, rule: { kind: 'added', days: 30 } }), opts())]) {
            expect(html).toContain('pa-req');
            expect(html).not.toContain('data-act="pa-');
            expect(html).not.toContain('research-ai-badge');
        }
    });

    it('a device (the research in the home network): "Adding works on the computer…" instead of Add, Edit stays', () => {
        const html = requestRowHtml(agentList(), opts({ gate: 'device' }));
        expect(html).not.toContain('data-act="pa-fill"');
        expect(html).not.toContain('research-ai-badge');
        expect(html).toContain('data-act="pa-edit"');
        expect(html).toContain(`<div class="pa-req-hint">${a().computerOnly}</div>`);
    });

    it('a phone: "Whole brief ›" unfolds the words in place', () => {
        expect(requestRowHtml(agentList(), opts({ narrow: true }))).toContain(`data-act="whole-rule" data-key="whole-req">${a().wholeReq}</button>`);
        expect(requestRowHtml(agentList(), opts())).not.toContain('whole-req');
    });

    it('an open task: its state (the spinner at work) and In the queue › instead of Add, no hint', () => {
        const waiting = requestRowHtml(agentList(), opts({ open: { task: 'T0050', state: 'queued' } }));
        expect(waiting).toContain(`<span class="pa-state">${a().stQueued}</span>`);
        expect(waiting).toContain(`data-act="pa-in-queue" data-key="pa-req-queue" data-task="T0050">${strings.agentTask.inQueue}</button>`);
        expect(waiting).not.toContain('data-act="pa-fill"');
        expect(waiting).not.toContain('pa-req-hint');
        const working = requestRowHtml(agentList(), opts({ open: { task: 'T0050', state: 'running' } }));
        expect(working).toMatch(/<span class="pa-state"><i class="busy-spin[^"]*"[^>]*><\/i>the agent is working<\/span>/);
    });

    it('the meta: the day given (with the year), the agent\'s last addition when known', () => {
        expect(givenDate(AT, 'cs')).toBe('15. 12. 2026');
        expect(lastAgentRun(agentList())).toBe('2026-12-16T13:05:00.000Z');
        expect(lastAgentRun(agentList({ proposed: undefined }))).toBeUndefined();
        expect(givenDate(AT, 'en')).toBe('Dec 15, 2026');
        expect(lastRunDate('2026-12-16T13:05:00.000Z', 'cs', NOW)).toMatch(/^16\. 12\. \d{1,2}:\d{2}$/);
        expect(lastRunDate('2025-12-16T13:05:00.000Z', 'cs', NOW)).toMatch(/^16\. 12\. 2025/);
        expect(reqMetaText(agentList({ proposed: undefined }), true)).toBe('Given Dec 15, 2026');
        expect(reqMetaText(agentList(), false)).toBe('Given Dec 15, 2026');
        expect(reqMetaText(agentList(), true)).toContain(' · agent last ');
    });
});

describe('the brief on one line (spec 189 K1.13 §2.3)', () => {
    it('one line: the words with the meta and the hint in the tooltip, Whole brief › after them, Add (AI, no terminal) and Edit at the end', () => {
        const html = requestRowHtml(agentList(), opts({ line: true }));
        expect(html).toContain('class="pl-rule pa-req is-line"');
        const meta = a().reqMeta(givenDate(AT), lastRunDate('2026-12-16T13:05:00.000Z'));
        expect(html).toContain(`title="Soldiers of the First World War with a documented source\n${meta}\n${a().fillHint}"`);
        expect(html).not.toContain('pa-req-meta');
        expect(html).not.toContain('pa-req-hint');
        expect(html).toContain(`data-act="rule-whole" data-key="whole-req">${a().wholeReq}</button>`);
        expect(html).toMatch(new RegExp(`data-act="pa-fill" data-key="pa-fill" title="${a().fillHint}">.*research-ai-badge`));
        expect(html).not.toContain('research-open-mark');
        expect(html).toContain('data-act="pa-edit"');
        // The words, then Whole brief ›, then the links.
        expect(html.indexOf('whole-req')).toBeLessThan(html.indexOf('pl-rule-acts'));
    });

    it('the research off keeps Add greyed with its reason; an open task its state in the place of Add', () => {
        expect(requestRowHtml(agentList(), opts({ line: true, gate: 'offRun' }))).toContain(`aria-disabled="true" title="${a().offRun}"`);
        const waiting = requestRowHtml(agentList(), opts({ line: true, open: { task: 'T0050', state: 'queued' } }));
        expect(waiting).toContain(`<span class="pa-state">${a().stQueued}</span>`);
        expect(waiting).not.toContain('data-act="pa-fill"');
    });

    it('a phone on one line: Whole brief › too (it unfolds the brief, the meta with it)', () => {
        expect(requestRowHtml(agentList(), opts({ line: true, narrow: true }))).toContain('data-act="rule-whole" data-key="whole-req"');
    });

    it('unfolded: today\'s whole block with the meta and the hint, Collapse in the place of Whole brief ›', () => {
        const html = requestRowHtml(agentList(), opts({ line: true, whole: true }));
        expect(html).toContain('class="pl-rule pa-req is-whole"');
        expect(html).toContain('title="Soldiers of the First World War with a documented source"');
        expect(html).toContain('<div class="pa-req-meta">');
        expect(html).toContain(`<div class="pa-req-hint">${a().fillHint}</div>`);
        expect(html).toContain(`data-act="rule-fold" data-key="fold-req">${strings.lists.fold}</button>`);
        expect(html).not.toContain('whole-req');
        expect(html).toMatch(/data-act="pa-fill" data-key="pa-fill">.*research-ai-badge/);
    });
});

describe('Highlight folded to its row (spec 189 K1.13 §2.5)', () => {
    const on = (over: Partial<PersonList> = {}): PersonList => agentList({
        alert: { on: true, symbol: { t: 'emoji', v: '🎖️' }, preset: 'soldier', where: { card: true, table: true }, gift: true }, ...over,
    });
    const base = { ro: false, empty: false, noteDraft: null, symOpen: false, line: true };

    it('on and folded: the switch, its title, the symbol with what it shows where, Edit › (collapsed); no grid', () => {
        const html = alertSectionHtml(on(), { ...base, open: false });
        const al = strings.lists.alert;
        expect(html).toContain('class="ua-sec is-line"');
        expect(html).toContain('role="switch" aria-checked="true"');
        expect(html).toMatch(/<span class="pln-keep-s" id="ua-sum" title="[^"]+ · Card in the tree, Table · for recipients"><span[^>]*ua-sym/);
        expect(html).toContain(`data-act="ua-edit" data-key="ua-edit" aria-expanded="false" aria-controls="ua-grid">${al.edit}</button>`);
        expect(html).not.toContain('class="ua-grid"');
    });

    it('open: the grid under the row (id ua-grid), Collapse', () => {
        const html = alertSectionHtml(on(), { ...base, open: true });
        expect(html).toContain('<div class="ua-grid" id="ua-grid">');
        expect(html).toContain(`aria-expanded="true" aria-controls="ua-grid">${strings.lists.fold}</button>`);
        expect(html.indexOf('ua-edit')).toBeLessThan(html.indexOf('class="ua-grid"'));
    });

    it('off: the switch, its title and what it would do, no link; read-only as before', () => {
        const off = alertSectionHtml(agentList(), { ...base, open: true });
        expect(off).toContain('class="pln-keep is-off-line"');
        expect(off).toContain(strings.lists.alert.offHint);
        expect(off).not.toContain('ua-edit');
        expect(off).not.toContain('ua-grid');
        const ro = alertSectionHtml(on(), { ...base, ro: true, open: true });
        expect(ro).toBe(alertSectionHtml(on(), { ro: true, empty: false, noteDraft: null, symOpen: false }));
        expect(ro).not.toContain('is-line');
    });
});

describe('the list\'s open task (§5)', () => {
    const fill = (o: Partial<PendingListTask> = {}): PendingListTask => ({
        list: 'pl1', name: 'Soldiers of the war', request: 'x', task: 'T0050', state: 'queued', at: new Date(NOW - 5000).toISOString(), fill: true, ...o,
    });

    it('the research\'s queue decides: the list\'s own task or its Add, waiting or at work', () => {
        const l = agentList({ request: { text: 'x', at: AT, task: 'T0042' } });
        expect(listOpenTask(l, [], [{ id: 'T0042', state: 'running' }], NOW)).toEqual({ task: 'T0042', state: 'running' });
        expect(listOpenTask(agentList(), [fill()], [{ id: 'T0050', state: 'queued' }], NOW)).toEqual({ task: 'T0050', state: 'queued' });
        expect(listOpenTask(l, [], [], NOW)).toBeNull();
    });

    it('an Add given moments ago waits before the status lists it; later, not listed = ended', () => {
        expect(listOpenTask(agentList(), [fill()], [], NOW)).toEqual({ task: 'T0050', state: 'queued' });
        const old = fill({ at: new Date(NOW - OPEN_TASK_GRACE_MS - 1000).toISOString() });
        expect(listOpenTask(agentList(), [old], [], NOW)).toBeNull();
        // No status known: the remembered state stands.
        expect(listOpenTask(agentList(), [old], null, NOW)).toEqual({ task: 'T0050', state: 'queued' });
        expect(listOpenTask(agentList(), [fill({ state: 'done' })], null, NOW)).toBeNull();
        // Another list's Add, or a new list (not an Add), is not this list's.
        expect(listOpenTask(agentList(), [fill({ list: 'pl2' }), fill({ fill: undefined })], null, NOW)).toBeNull();
    });
});

describe('the rows the agent proposed (§6)', () => {
    it('the AI tag ("KI" in German) with its title, hidden from a screen reader; ✓ Confirm with the person\'s name', () => {
        expect(proposedTagHtml()).toBe(`<span class="research-ai-badge" title="${a().proposedTitle}" aria-hidden="true">AI</span>`);
        setLanguage('de');
        expect(proposedTagHtml()).toContain('>KI</span>');
        setLanguage('en');
        expect(confirmButtonHtml(id('tav'), 'Tavin Kestrevik'))
            .toBe('<button type="button" class="pa-ok" data-act="pa-ok" data-key="ok-tav" aria-label="Confirm: Tavin Kestrevik" title="Confirm"><span aria-hidden="true">✓</span></button>');
    });

    it('shown without a research and beside a research with lists.agent; not beside the archive, in view mode or an exported page', () => {
        expect(proposedShownOf({ hidden: false, research: null })).toBe(true);
        expect(proposedShownOf({ hidden: false, research: { agent: true, features: [LISTS_AGENT_FEATURE] } })).toBe(true);
        expect(proposedShownOf({ hidden: false, research: { agent: true, features: null } })).toBe(true);
        // The Strom archive (no agent) and a research without the feature say nothing of the agent.
        expect(proposedShownOf({ hidden: false, research: { agent: false, features: [LISTS_AGENT_FEATURE] } })).toBe(false);
        expect(proposedShownOf({ hidden: false, research: { agent: true, features: ['tasks'] } })).toBe(false);
        expect(proposedShownOf({ hidden: true, research: null })).toBe(false);
    });

    it('the reason\'s sources the tree has, by their research id, as links; one the tree does not have adds nothing', () => {
        const sources: Record<string, Source> = {
            src_a: { id: 'src_a', title: 'Muster roll – Tavin Kestrevik', refn: 'S0012' },
            src_b: { id: 'src_b', title: 'Without a research id' },
        };
        const byRef = sourcesByRef(sources);
        expect([...byRef.keys()]).toEqual(['S0012']);
        const html = proposedSourcesHtml(agentList(), id('tav'), byRef);
        expect(html).toBe(`<span class="pa-src">${a().source}: <button type="button" class="pl-link" data-act="pa-src" data-source="src_a" data-key="src-tav-S0012">Muster roll – Tavin Kestrevik (S0012)</button></span>`);
        expect(proposedSourcesHtml(agentList(), id('ysa'), byRef)).toBe('');
        expect(proposedSourcesHtml(agentList(), id('tav'), new Map())).toBe('');
    });

    it('the reason under the name: a list with a brief or proposals keeps notes of its people, an automatic one none', () => {
        const plain: PersonList = { id: 'pl2', name: 'Plain', dynamic: false, sort: 'manual', personIds: [id('orm')], updated: AT };
        expect(listHasPersonNotes(plain)).toBe(false);
        expect(listHasPersonNotes(agentList())).toBe(true);
        expect(listHasPersonNotes(agentList({ request: undefined }))).toBe(true);
        expect(listHasPersonNotes(agentList({ proposed: undefined }))).toBe(true);
        expect(listHasPersonNotes(agentList({ dynamic: true, rule: { kind: 'added', days: 30 } }))).toBe(false);
        const src = '<span class="pa-src">Source: …</span>';
        const pn = personNoteHtml(agentList(), id('tav'), { ro: false, edit: null, src });
        expect(pn.cls).toBe(' has-ua-note');
        expect(pn.html).toMatch(/Fell at the river \(Muster roll\)<\/span><span class="pa-src">/);
        expect(personNoteHtml(agentList(), id('ysa'), { ro: false, edit: null }).cls).toBe(' has-ua-add');
        expect(personNoteHtml(plain, id('orm'), { ro: false, edit: null }).html).toBe('');
    });
});

describe('the filter To check and Confirm all (§6, §11)', () => {
    it('a fixed list: All · To check n; a checklist: one segment All · Left · Done · To check; none without proposals', () => {
        expect(peopleFilterOpts({ checklist: false, total: 3, done: 0, review: 2 }).map(o => o[1])).toEqual(['All', 'To check 2']);
        expect(peopleFilterOpts({ checklist: true, total: 6, done: 2, review: 3 }).map(o => o[0])).toEqual(['all', 'left', 'done', 'review']);
        expect(peopleFilterOpts({ checklist: false, total: 3, done: 0, review: 0 })).toEqual([]);
        expect(peopleFilterHtml([], 'all', 'x')).toBe('');
        const seg = peopleFilterHtml(peopleFilterOpts({ checklist: false, total: 3, done: 0, review: 2 }), 'review', a().proposedTitle);
        expect(seg).toContain('data-filter="review" data-key="filter-review" aria-pressed="true">To check 2</button>');
    });

    it('To check with nobody left goes back to All; Confirm all only under To check and in a list that can change', () => {
        expect(shownPeopleFilter('review', 0)).toBe('all');
        expect(shownPeopleFilter('review', 2)).toBe('review');
        expect(shownPeopleFilter('left', 0)).toBe('left');
        expect(confirmAllHtml('review', 120, false)).toContain('>Confirm all (120)</button>');
        expect(confirmAllHtml('all', 120, false)).toBe('');
        expect(confirmAllHtml('review', 120, true)).toBe('');
    });

    it('those to check in the list\'s order, only people still in it', () => {
        const proposed = proposedSet(agentList());
        expect(reviewIds([id('orm'), id('ysa'), id('tav')], proposed)).toEqual(['ysa', 'tav']);
        expect(reviewIds([id('orm')], proposed)).toEqual([]);
    });
});

describe('Confirm all over 400 people, 120 to check (DataManager)', () => {
    const TREE = 'lists-agent-detail' as TreeId;
    const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
    let toasts: { text: string; undo: boolean }[];

    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(TreeManager, 'getActiveTreeMetadata').mockReturnValue(null);
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        const persons: Record<string, Person> = {};
        const ids: PersonId[] = [];
        for (let i = 0; i < 400; i++) {
            const pid = id(`p${i}`);
            ids.push(pid);
            persons[pid] = { id: pid, firstName: `Arvid${i}`, lastName: 'Velnholm', gender: 'male', partnerships: [], parentIds: [], childIds: [] } as unknown as Person;
        }
        const list: PersonList = {
            id: 'big', name: 'Big list', dynamic: false, sort: 'manual', updated: AT, personIds: ids,
            request: { text: 'Everyone from Velnholm', at: AT },
            proposed: ids.slice(280).map(person => ({ person, at: AT })),
        };
        dm.data = migrateData({ version: STROM_DATA_VERSION, persons, partnerships: {}, personLists: [list] } as unknown as StromData);
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
        toasts = [];
        DataManager.onMutationCommitted = (_d, toast) => { if (toast) toasts.push({ text: toast.text, undo: true }); };
    });
    afterEach(() => {
        DataManager.onMutationCommitted = null;
        vi.restoreAllMocks();
    });

    it('confirms all 120 (the detail draws 200 rows, most of them not those to check) and Undo brings them back in one step', () => {
        const list = DataManager.getPersonList('big')!;
        const all = reviewIds(list.personIds ?? [], proposedSet(list));
        expect(all.length).toBe(120);
        expect(DataManager.confirmProposedInList('big', all, true)).toBe(true);
        expect(DataManager.getPersonList('big')!.proposed).toBeUndefined();
        expect(DataManager.getPersonList('big')!.personIds?.length).toBe(400);
        expect(toasts[toasts.length - 1]?.text).toBe(a().toastConfirmed(120));
        DataManager.undo();
        expect(DataManager.getPersonList('big')!.proposed?.length).toBe(120);
    });
});

describe('the people taken out by hand (§7)', () => {
    const people: Record<string, { name: string; years: string }> = {
        jar: { name: 'Jarvo Talvanen', years: '1891–1962' }, jos: { name: 'Josef Quellmar', years: '' },
    };
    const of = (pid: PersonId) => people[pid] ?? null;

    it('lists those the tree still has, once each, not those back in the list; none for an automatic or read-only list', () => {
        const l = agentList({ removed: [id('jar'), id('gone'), id('jos'), id('jar'), id('orm')] });
        expect(removedPeopleOf(l, of, false).map(p => p.id)).toEqual(['jar', 'jos']);
        expect(removedPeopleOf(l, of, true)).toEqual([]);
        expect(removedPeopleOf(agentList({ removed: [id('jar')], dynamic: true, rule: { kind: 'added', days: 30 } }), of, false)).toEqual([]);
        expect(removedPeopleOf(agentList({ removed: undefined }), of, false)).toEqual([]);
    });

    it('"Removed by hand: n ›" only with someone; its list: title, lead, name, years and Put back per person (no symbol)', () => {
        expect(removedLinkHtml(0, false)).toBe('');
        expect(removedLinkHtml(3, true)).toContain(`aria-expanded="true">${a().removedLink(3)}</button>`);
        const html = removedMenuHtml(removedPeopleOf(agentList({ removed: [id('jar'), id('jos')] }), of, false));
        expect(html).toContain(`class="pl-menu pa-rm" role="dialog" aria-label="${a().removedTitle(2)}" data-anchor="pa-removed"`);
        expect(html).toContain(`<div class="pa-rm-lead">${a().removedLead}</div>`);
        expect(html).toContain('<span class="pa-rm-name" title="Jarvo Talvanen">Jarvo Talvanen</span><span class="pa-rm-years">1891–1962</span>');
        expect(html).toContain(`data-act="pa-putback" data-pid="jos" data-key="pa-putback-jos" aria-label="${a().putBack}: Josef Quellmar">${a().putBack}</button>`);
        expect(html).not.toContain('research-ai-badge');
        expect(removedMenuHtml([])).toBe('');
    });
});

describe('the agent found nobody (§11)', () => {
    const empty = (o: Partial<PersonList> = {}) => agentList({ personIds: [], proposed: undefined, personNotes: undefined, ...o });

    it('an empty list with a brief: the words, Add from the brief (AI) and Edit the brief… as buttons', () => {
        const html = noneFoundHtml(empty(), opts());
        expect(html).toContain(`<p class="pl-empty-text">${a().noneFound}</p>`);
        expect(html).toMatch(/class="secondary" data-act="pa-fill" data-key="pa-fill-empty">.*research-ai-badge/);
        expect(html).toContain(`class="secondary" data-act="pa-edit" data-key="pa-edit-empty">${a().menuEdit}</button>`);
    });

    it('the research off greys Add; an open task or a device leave Edit only; read-only the words only', () => {
        expect(noneFoundHtml(empty(), opts({ gate: 'offRun' }))).toContain(`data-key="pa-fill-empty" aria-disabled="true" title="${a().offRun}"`);
        const open = noneFoundHtml(empty(), opts({ open: { task: 'T0042', state: 'queued' } }));
        expect(open).not.toContain('pa-fill');
        expect(open).toContain('data-act="pa-edit"');
        const device = noneFoundHtml(empty(), opts({ gate: 'device' }));
        expect(device).not.toContain('pa-fill');
        expect(device).toContain(a().computerOnly);
        const ro = noneFoundHtml(empty(), opts({ ro: true }));
        expect(ro).toContain(a().noneFound);
        expect(ro).not.toContain('data-act=');
    });

    it('not for a list with people, without a brief, without the gate or an automatic one (today\'s empty list then)', () => {
        expect(noneFoundHtml(agentList(), opts())).toBe('');
        expect(noneFoundHtml(empty({ request: undefined }), opts())).toBe('');
        expect(noneFoundHtml(empty(), opts({ gate: null }))).toBe('');
        expect(noneFoundHtml(empty({ dynamic: true, rule: { kind: 'added', days: 30 } }), opts())).toBe('');
    });
});

describe('taken out by hand and put back (§7, DataManager)', () => {
    const TREE = 'lists-agent-removed' as TreeId;
    const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
    let toasts: string[];

    function load(list: PersonList): void {
        const persons: Record<string, Person> = {};
        for (const [pid, first] of [['orm', 'Ormand'], ['tav', 'Tavin'], ['ysa', 'Ysara'], ['jar', 'Jarvo']] as const) {
            persons[pid] = { id: pid, firstName: first, lastName: 'Velnholm', gender: pid === 'ysa' ? 'female' : 'male', partnerships: [], parentIds: [], childIds: [] } as unknown as Person;
        }
        dm.data = migrateData({ version: STROM_DATA_VERSION, persons, partnerships: {}, personLists: [list] } as unknown as StromData);
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    }

    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(TreeManager, 'getActiveTreeMetadata').mockReturnValue(null);
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        toasts = [];
        DataManager.onMutationCommitted = (_d, toast) => { if (toast) toasts.push(toast.text); };
    });
    afterEach(() => {
        DataManager.onMutationCommitted = null;
        vi.restoreAllMocks();
    });

    it('a proposed person taken out: kept out (removed), not proposed, its reason gone; the toast says the agent will not add it again', () => {
        load(agentList());
        expect(DataManager.removePersonsFromList('pl1', [id('tav')])).toBe(true);
        const l = DataManager.getPersonList('pl1')!;
        expect(l.personIds).toEqual(['orm', 'ysa']);
        expect(l.removed).toEqual(['tav']);
        expect(l.proposed?.map(p => p.person)).toEqual(['ysa']);
        expect(l.personNotes).toBeUndefined();
        expect(toasts[toasts.length - 1]).toMatch(new RegExp(`${a().toastRemovedAgent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
        DataManager.undo();
        expect(DataManager.getPersonList('pl1')!.proposed?.length).toBe(2);
        expect(DataManager.getPersonList('pl1')!.removed).toBeUndefined();
    });

    it('a list without a brief or proposals: today\'s toast alone', () => {
        load(agentList({ request: undefined, proposed: undefined }));
        DataManager.removePersonsFromList('pl1', [id('orm')]);
        expect(toasts[toasts.length - 1]).not.toContain(a().toastRemovedAgent);
    });

    it('Put back in the list: at the end, no longer removed, the toast names the person and the list; Undo in one step', () => {
        load(agentList({ removed: [id('jar')] }));
        expect(DataManager.restorePersonToList('pl1', id('jar'))).toBe(true);
        const l = DataManager.getPersonList('pl1')!;
        expect(l.personIds?.[l.personIds.length - 1]).toBe('jar');
        expect(l.removed).toBeUndefined();
        expect(toasts[toasts.length - 1]).toBe(a().toastPutBack('Jarvo Velnholm', 'Soldiers of the war'));
        DataManager.undo();
        expect(DataManager.getPersonList('pl1')!.removed).toEqual(['jar']);
        expect(DataManager.getPersonList('pl1')!.personIds).not.toContain('jar');
    });
});

describe('a copy of a list with a brief (§11)', () => {
    it('the copy\'s meta: only "Given {day}" (the source list\'s name is not kept: reqMetaCopy unused, D3)', () => {
        const copy = agentList({ request: { text: 'Soldiers', at: AT }, proposed: undefined });
        expect(reqMetaText(copy, true)).toBe(a().reqMeta(givenDate(AT)));
    });
});
