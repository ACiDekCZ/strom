import { describe, it, expect } from 'vitest';
import {
    agentTaskChangeSections, agentTaskUndoRows, agentTaskChangesPending, agentTaskBlockedBy, agentTaskBlockedWhat, agentTasksQueueSeen, agentTasksSettle,
    instructionRest, queueInstructionIds, agentTaskFactKind, agentTaskFactText,
} from '../ui/agent-task-changes-ui.js';
import { agentTaskChangeCount, type AgentTaskChanges, type AgentTask } from '../agent-task-bridge.js';
import { strings, getStringsForLang, type Language } from '../strings.js';

/**
 * What a task for the agent changed (spec 173 U4 §3–§4, §6–§7): the overview's groups, the undo's list, the
 * "not in the tree yet" sentence, who made a later change, a queued instruction's rest, the "done" toast told
 * once. Invented data.
 */

const groups = (g: Partial<AgentTaskChanges['groups']> = {}): AgentTaskChanges['groups'] => ({
    persons: [], families: [], facts: [], sources: [], hypotheses: [], conflicts: [], places: [], tasks: [], ...g,
});
const NAMES: Record<string, string> = { P0001: 'Ilsa Quellmayerová', P0040: 'Aino Talvanen', P0041: 'Eero Talvanen' };
const nameOf = (ref: string): string => NAMES[ref] ?? ref;
const WORDS = { living: 'living', child: 'child' };

describe('the overview of changes', () => {
    it('shows only groups with rows, in the Diary\'s order: people, relationships, details, alternatives', () => {
        const c = { groups: groups({
            persons: [{ id: 'P0040', name: 'Aino Talvanen', span: '1954–', living: true }, { id: 'P0041', name: 'Eero Talvanen' }],
            families: [{ id: 'F0010', partners: ['P0001'], children: ['P0040'] }, { id: 'F0011', partners: ['P0040', 'P0041'], children: [] }],
            facts: [
                { id: 'E1', owner: 'P0040', kind: 'BIRT', text: '1954, Ostrovid' },
                { id: 'E2', owner: 'P0040', kind: 'OCCU', text: 'teacher' },
                { id: 'E3', owner: 'P0001', kind: 'DEAT', text: '1990', status: 'lead' },
            ],
        }) };
        const sections = agentTaskChangeSections(c, nameOf, WORDS);
        expect(sections.map(x => x.group)).toEqual(['persons', 'families', 'facts', 'conflicts']);
        expect(sections[0].rows[0]).toEqual({ who: 'P0040', span: '1954–', tags: ['living'] });
        expect(sections[0].rows[1]).toEqual({ who: 'P0041' });
        // A child under the parent the tree had; a couple as "A ∞ B".
        expect(sections[1].rows.map(r => r.text)).toEqual(['Ilsa Quellmayerová → child Aino Talvanen', 'Aino Talvanen ∞ Eero Talvanen']);
        // Details by their person; a lead of someone the tree had is an alternative.
        expect(sections[2].rows).toEqual([{ who: 'P0040', facts: [{ kind: 'Birth', text: '1954, Ostrovid' }, { kind: 'Occupation', text: 'teacher' }] }]);
        expect(sections[3].rows).toEqual([{ who: 'P0001', facts: [{ kind: 'Death', text: '1990', lead: true }] }]);
    });

    it('people the task only touched are no added people: not listed, not counted, theirs are alternatives', () => {
        const c = { groups: groups({
            persons: [{ id: 'P0040', name: 'Aino Talvanen' }, { id: 'P0001', name: 'Ilsa Quellmayerová', added: false }],
            families: [{ id: 'F0010', partners: ['P0040', 'P0001'], children: ['P0041'] }],
            facts: [{ id: 'E3', owner: 'P0001', kind: 'DEAT', text: '1990', status: 'lead' }],
        }) };
        const sections = agentTaskChangeSections(c, nameOf, WORDS);
        expect(sections.map(x => [x.group, x.rows.length])).toEqual([['persons', 1], ['families', 2], ['conflicts', 1]]);
        expect(sections[0].rows).toEqual([{ who: 'P0040' }]);
        // The child stands under the parent the tree had.
        expect(sections[1].rows[1].text).toBe('Ilsa Quellmayerová → child Eero Talvanen');
        expect(agentTaskChangeCount(c)).toBe(3);
        expect(agentTaskUndoRows(c)[0]).toEqual({ group: 'persons', n: 1 });
        expect(agentTaskUndoRows({ groups: groups({ persons: [{ id: 'P0001', name: 'I', added: false }] }) })).toEqual([]);
    });

    it('names a fact\'s kind in words and never repeats its tag (1206 finding 2)', () => {
        // As the research's bridge says it: kind the tag, text the tag first, date / place / value apart.
        expect(agentTaskFactKind('BIRT')).toBe('Birth');
        expect(agentTaskFactKind('MARR')).toBe('Marriage');
        expect(agentTaskFactKind('_MILT')).toBe('Military service');
        expect(agentTaskFactKind('PROP')).toBe('Property');
        expect(agentTaskFactKind('_ZZXQ')).toBe('Event');
        expect(agentTaskFactKind('Birth')).toBe('Birth');
        expect(agentTaskFactText({ kind: 'BIRT', text: 'BIRT 1878', date: '1878' })).toBe('1878');
        expect(agentTaskFactText({ kind: 'BIRT', text: 'BIRT 1878' })).toBe('1878');
        expect(agentTaskFactText({ kind: 'BIRT', text: 'BIRT' })).toBe('');
        expect(agentTaskFactText({ kind: 'OCCU', text: 'OCCU teacher', value: 'teacher' })).toBe('teacher');
        expect(agentTaskFactText({ kind: 'RESI', text: 'RESI 1900 Ostrovid', date: '1900', place: 'Ostrovid' })).toBe('1900, Ostrovid');
        expect(agentTaskFactText({ kind: 'Birth', text: '1954, Ostrovid' })).toBe('1954, Ostrovid');
        const [section] = agentTaskChangeSections({ groups: groups({ persons: [{ id: 'P0040', name: 'Aino' }],
            facts: [{ id: 'E1', owner: 'P0040', kind: 'BIRT', text: 'BIRT 1878', date: '1878' }] }) }, nameOf, WORDS).filter(x => x.group === 'facts');
        expect(section.rows[0].facts).toEqual([{ kind: 'Birth', text: '1878' }]);
        const all = section.rows[0].facts!.map(f => `${f.kind} ${f.text}`).join(' ');
        expect(all).not.toMatch(/\bBIRT\b/);
    });

    it('says nothing for a task without changes', () => {
        expect(agentTaskChangeSections({ groups: groups() }, nameOf, WORDS)).toEqual([]);
        expect(agentTaskUndoRows({ groups: groups() })).toEqual([]);
    });

    it('lists the undo\'s groups with their counts', () => {
        const c = { groups: groups({ persons: [{ id: 'P1', name: 'A' }, { id: 'P2', name: 'B' }], sources: [{ id: 'S1', title: 'Register' }] }) };
        expect(agentTaskUndoRows(c)).toEqual([{ group: 'persons', n: 2 }, { group: 'sources', n: 1 }]);
    });

    it('names every group in the four languages', () => {
        for (const g of ['persons', 'families', 'facts', 'conflicts', 'sources', 'hypotheses', 'places', 'tasks']) {
            expect(strings.agentTask.groups[g]).toBeTruthy();
        }
    });
});

describe('not in the tree yet', () => {
    const commits = [{ head: 'a1', at: '2026-12-06T10:00:00Z' }, { head: 'b2', at: '2026-12-06T10:20:00Z' }];
    it('is pending while the tree has a version before the task\'s last', () => {
        expect(agentTaskChangesPending(commits, { head: 'a1', syncedAt: '2026-12-06T10:05:00Z' })).toBe(true);
        expect(agentTaskChangesPending(commits, { head: 'zz', syncedAt: '2026-12-06T09:00:00Z' })).toBe(true);
    });
    it('is not when the tree has the task\'s last commit or a later update', () => {
        expect(agentTaskChangesPending(commits, { head: 'b2', syncedAt: '2026-12-06T10:21:00Z' })).toBe(false);
        expect(agentTaskChangesPending(commits, { head: 'c3', syncedAt: '2026-12-06T11:00:00Z' })).toBe(false);
        expect(agentTaskChangesPending([], { head: 'a1', syncedAt: '2026-12-06T10:05:00Z' })).toBe(false);
        expect(agentTaskChangesPending(commits, null)).toBe(false);
    });
});

describe('a refused undo', () => {
    const w = { byApp: 'in the app', byTerminal: 'in the terminal', byAgent: 'the agent', bySend: 'sent from the tree' };
    it('says who made the later change', () => {
        // A person's change says its place only as the research says it (1206 finding 3): never "in the app" by guess.
        expect(agentTaskBlockedBy({ id: 'E9', what: 'Birth', by: { user: true } }, w)).toBe('');
        expect(agentTaskBlockedBy({ id: 'E9', what: 'Birth', by: { user: true, via: 'app' } }, w)).toBe('in the app');
        expect(agentTaskBlockedBy({ id: 'E9', what: 'Birth', by: { user: true, via: 'terminal' } }, w)).toBe('in the terminal');
        expect(agentTaskBlockedBy({ id: 'E9', what: 'Birth', by: { send: true } }, w)).toBe('sent from the tree');
        expect(agentTaskBlockedBy({ id: 'E9', what: 'Birth', by: { session: 'N0012' } }, w)).toBe('the agent');
        expect(agentTaskBlockedBy({ id: 'E9', what: 'Birth', by: {} }, w)).toBe('');
    });
});

describe('a queued instruction', () => {
    it('shows the rest after its first line, or the whole when the first line is cut', () => {
        expect(instructionRest('Add the children.\nAlso their spouses.', 'Add the children.')).toBe('Also their spouses.');
        expect(instructionRest('Add the children.', 'Add the children.')).toBe('');
        const long = `${'x'.repeat(130)}\nmore`;
        expect(instructionRest(long, `${'x'.repeat(119)}…`)).toBe(long);
    });
    it('finds the queue\'s tasks with an instruction', () => {
        expect(queueInstructionIds([
            { id: 'T0901', taskKind: 'instruction' }, { id: 'T0100', taskKind: 'verify' },
            { id: 'T0902', instruction: { text: 'x', materials: [], from: 'cli' } },
        ])).toEqual(['T0901', 'T0902']);
    });
});

describe('the "done" toast, once per task', () => {
    const task = (id: string, state: AgentTask['state'], undone = false): Pick<AgentTask, 'id' | 'state' | 'undone'> =>
        ({ id, state, ...(undone ? { undone: { at: '2026-12-06T11:00:00Z' } } : {}) });

    it('remembers the tasks seen open and looks up those gone from the queue', () => {
        const a = agentTasksQueueSeen({ open: [], told: [] }, ['T0901', 'T0902']);
        expect(a).toEqual({ seen: { open: ['T0901', 'T0902'], told: [] }, gone: [], changed: true });
        const b = agentTasksQueueSeen(a.seen, ['T0902']);
        expect(b.gone).toEqual(['T0901']);
        expect(b.changed).toBe(false);
    });

    it('tells a done task once; forgets dropped and undone ones; keeps one still open outside the window', () => {
        const seen = { open: ['T0901', 'T0902', 'T0903', 'T0904'], told: [] };
        const r = agentTasksSettle(seen, ['T0901', 'T0902', 'T0903', 'T0904'],
            [task('T0901', 'done'), task('T0902', 'dropped'), task('T0903', 'open'), task('T0904', 'done', true)]);
        expect(r.tell).toEqual(['T0901']);
        expect(r.seen).toEqual({ open: ['T0903'], told: ['T0901'] });
        // Seen again (another window, a second status): not told twice.
        const again = agentTasksSettle({ open: ['T0901'], told: r.seen.told }, ['T0901'], [task('T0901', 'done')]);
        expect(again.tell).toEqual([]);
        expect(again.seen.open).toEqual([]);
    });
});

describe('the refused undo\'s note (drobnosti 1207, doc N1)', () => {
    it('says where the later changes are undone or adjusted as the research says it: by hand in the Strom app or at the terminal', () => {
        const words: Record<Language, string[]> = {
            cs: ['ručně upraví', 'v aplikaci Strom', 'v terminálu'],
            en: ['adjusted by hand', 'in the Strom app', 'at the terminal'],
            de: ['von Hand angepasst', 'in der Strom-App', 'im Terminal'],
            pl: ['ręcznym poprawieniu', 'w aplikacji Strom', 'w terminalu'],
        };
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const note = getStringsForLang(lang).agentTask.uDepNote;
            for (const w of words[lang]) expect(note).toContain(w);
            expect(note).not.toMatch(/ve výzkumu|in the research|in der Forschung|w badaniu/);
        }
    });
});

describe('an older research (drobnosti 1207, doc N2)', () => {
    it('keeps no sentence of the version: the action is absent as "Sort with the agent", the help says "Since" by its rules', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) expect(Object.keys(getStringsForLang(lang).agentTask)).not.toContain('helpVersion');
    });
});

describe('the family tree file left out of a task (drobnosti 1207, doc N6)', () => {
    it('is named as the Materials name the GEDCOM file, not as the tree\'s files (attachments)', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const s = getStringsForLang(lang);
            expect(s.agentTask.treeFile.toLowerCase()).toContain(s.materials.treeFile.toLowerCase());
        }
    });
});

describe('an undone task in German (drobnosti 1207, doc N7)', () => {
    it('says "zurücknehmen / zurückgenommen" everywhere, as its tag and the research\'s terminal', () => {
        const a = getStringsForLang('de').agentTask;
        const words = [a.st.undone, a.tagSt.undone, a.undoneAt('6. 12.'), a.undo, a.undoOff, a.undoPhone, a.undoneTop('heute'), a.uTitle,
            a.uLead, a.uGo, a.undoing, a.uDepNote, a.uRunErr, a.toastUndone];
        for (const w of words) {
            expect(w).not.toMatch(/rückgängig/i);
            expect(w).toMatch(/zurück(nehmen|genommen)/i);
        }
    });
});

describe('a refused undo\'s later change (drobnosti 1207, verification note 2)', () => {
    const nameOf = (refn: string) => ({ P0008: 'Ludmila Marie Drnkalová', P12: 'Jan Fíšek' } as Record<string, string>)[refn] ?? null;
    it('says a person the tree knows by name, never by the research\'s identifier; an unknown one stays', () => {
        expect(agentTaskBlockedWhat('Upraveno: Ludmila Marie Drnkalová (*1880) [P0008]', nameOf)).toBe('Upraveno: Ludmila Marie Drnkalová (*1880)');
        expect(agentTaskBlockedWhat('Úpravy poslané z aplikace Strom (s P0008 z úkolu)', nameOf)).toBe('Úpravy poslané z aplikace Strom (s Ludmila Marie Drnkalová z úkolu)');
        expect(agentTaskBlockedWhat('Edited: Ota Fíšek [P0999] (with P12 of the task)', nameOf)).toBe('Edited: Ota Fíšek [P0999] (with Jan Fíšek of the task)');
        // other records (a family, an event) and words with a P stay as said
        expect(agentTaskBlockedWhat('Family F0010 changed; P0999; Pardubice', nameOf)).toBe('Family F0010 changed; P0999; Pardubice');
    });
});
