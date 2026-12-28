/** Taking over a result (spec 201 A3): what a person chose is all that goes to the research. Invented data only. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    changeSays, onlyStatus, acceptBody, acceptButton, acceptedFrom, acceptedLead, acceptLanded, acceptLead, acceptParts, acceptSum, changeTakeable, chooseChanges, chooseSame, keepChoices, newWords, noChoices,
    nothingToDecide, planFieldWord, planClosed, planItemTitle, planTasksNow, undecided, undoneHanded, undoneTogether, tasksListed, undoBlockedText, writtenWords,
} from '../task-handover-accept.js';
import { handoverBody } from '../task-handover-bridge.js';
import { sanitizeHandoverAccepted, sanitizeHandoverPlan, sanitizeHandoverResultState, sanitizeHandoverUndoPreview } from '../task-handover.js';
import { getStringsForLang, type Language } from '../strings.js';

type Rec = Record<string, unknown>;
const samples = JSON.parse(readFileSync(new URL('./fixtures/task-handover.json', import.meta.url), 'utf8')) as Record<string, Rec>;
const raw = (): Rec & { changes: Rec[]; same: Rec[]; new: Rec[]; result: Rec } => structuredClone(samples.plan) as never;
const plan = (over: Rec = {}) => sanitizeHandoverPlan({ ...raw(), ...over })!;
const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];
const FILE = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const CHANGE = 'c3e18a5f7d02', SAME = '5d94b0e6a1c7';

describe('what goes to the research', () => {
    it('nothing is ticked and nobody joined in advance', () => {
        const p = plan();
        expect(acceptBody(FILE, p, noChoices())).toEqual({ file: FILE, base: p.base, take: [] });
        expect(undecided(p, noChoices()).map(s => s.key)).toEqual([SAME]);
    });
    it('a change goes only while it is ticked', () => {
        const p = plan();
        const on = chooseChanges(noChoices(), [CHANGE], true);
        expect(acceptBody(FILE, p, on)).toMatchObject({ take: [CHANGE] });
        expect(acceptBody(FILE, p, chooseChanges(on, [CHANGE], false))).toMatchObject({ take: [] });
    });
    it.each(['same', 'other', 'later'] as const)('a person said to be: %s', said => {
        const p = plan();
        const b = acceptBody(FILE, p, chooseSame(noChoices(), SAME, said));
        expect(b).toEqual({ file: FILE, base: p.base, take: [], same: { [SAME]: said } });
        expect(handoverBody('accept', b)).toEqual(b);
    });
    it('joined only by a yes; anything else is a new person', () => {
        const p = plan();
        expect(acceptSum(p, noChoices())).toEqual({ added: 7, changes: 0, leads: 1, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'later'))).toMatchObject({ added: 7, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'other'))).toMatchObject({ added: 7, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'same'))).toMatchObject({ added: 6, join: 1 });
    });
    it('a person who may be the same is among the new ones already; one here since an earlier look is not', () => {
        const someone = { kind: 'person' as const, key: 'aa0000000001', title: 'Prokop Vzorný (*1853)' };
        const p = { ...plan(), new: [someone], newMore: 0, counts: { new: 1 }, same: [{ ...plan().same[0]!, result: { name: 'Prokop Vzorný', born: '1853' } }] } as ReturnType<typeof plan>;
        expect(acceptSum(p, noChoices())).toMatchObject({ added: 1, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'same'))).toMatchObject({ added: 0, join: 1 });
        const later = { ...p, new: [{ kind: 'source' as const, key: 'aa0000000002', title: 'Matrika' }] } as ReturnType<typeof plan>;
        expect(acceptSum(later, chooseSame(noChoices(), SAME, 'same'))).toMatchObject({ added: 1, join: 1 });
    });
    it('a key of no change of this plan never goes (a conflict, a lead, an old one)', () => {
        const p = plan();
        const c = chooseChanges(chooseSame(noChoices(), 'gone0000', 'same'), [CHANGE, 'e7712fd09b48', '1a6bc8d4f350', 'gone0000'], true);
        expect(acceptBody(FILE, p, c)).toEqual({ file: FILE, base: p.base, take: [CHANGE] });
    });
    it('a change this version cannot show is not taken even when ticked', () => {
        for (const over of [{ sort: 'brandnew' }, { proposed: undefined }]) {
            const p = plan({ changes: [{ ...raw().changes[0], ...over }] });
            expect(changeTakeable(p.changes[0]!)).toBe(false);
            expect(acceptBody(FILE, p, chooseChanges(noChoices(), [CHANGE], true))).toMatchObject({ take: [] });
        }
        expect(changeTakeable(plan({ changes: [{ ...raw().changes[0], sort: 'gone', proposed: undefined }] }).changes[0]!)).toBe(true);
    });
});

describe('what the other person says to a change', () => {
    const { proposed: _p, ...bare } = raw().changes[0]!;
    const one = (over: Rec) => plan({ changes: [{ ...bare, ...over }] }).changes[0]!;
    it('the reason and how certain it is', () => {
        const c = one({ now: '1820', proposed: '12. 3. 1821', status: { now: 'možné', proposed: 'doložené' }, reason: 'jiná Dorota' });
        expect(changeSays(c, 'cs')).toEqual(['jistota: možné → doložené', 'Důvod ve výsledku: jiná Dorota']);
        expect(onlyStatus(c)).toBe(false);
    });
    it('only the certainty changes: it shows and can be taken', () => {
        for (const over of [{ now: '1820', proposed: '1820' }, { now: '1820' }]) {
            const c = one({ ...over, status: { proposed: 'doložené' } });
            expect(onlyStatus(c)).toBe(true);
            expect(changeTakeable(c)).toBe(true);
            expect(changeSays(c, 'en')).toEqual(['certainty: not stated → doložené']);
        }
    });
    it('whom the record was joined into', () => {
        const c = one({ sort: 'gone', field: 'person', into: { id: 'P0009', name: 'Dorota Ukázková' } });
        for (const lang of LANGS) expect(changeSays(c, lang).join()).toContain('Dorota Ukázková');
        expect(c.into).toEqual({ id: 'P0009', name: 'Dorota Ukázková' });
    });
    it('a change and a conflict of no person are named by their title', () => {
        const p = plan({ changes: [{ ...bare, person: undefined, title: 'Dohledat svatbu', sort: 'task', field: 'task', proposed: 'Dohledat svatbu Prokopa' }],
            conflicts: [{ n: 1, key: 'e7712fd09b48', why: 'both', title: 'Matrika Lhoty', field: 'source.title', now: 'A', proposed: 'B' }] });
        expect(planItemTitle(p.changes[0]!, 'cs')).toContain('Dohledat svatbu');
        expect(planItemTitle(p.conflicts[0]!, 'cs')).toContain('Matrika Lhoty');
    });
    it('malformed ones are left out, the change stays', () => {
        const c = one({ now: '1', proposed: '2', status: { now: 'x' }, reason: 7, into: 'P0009', title: {} });
        expect(changeSays(c, 'en')).toEqual([]);
        expect(c).not.toHaveProperty('title');
    });
    it('the certainty changed meanwhile: the tick is taken back', () => {
        const with_ = (s: string) => plan({ changes: [{ ...bare, now: '1', proposed: '2', status: { proposed: s } }] });
        const kept = keepChoices(with_('a'), with_('b'), chooseChanges(noChoices(), [CHANGE], true));
        expect([...kept.choices.take]).toEqual([]);
    });
});

describe('the research changed while it was being decided', () => {
    const chosen = chooseSame(chooseChanges(noChoices(), [CHANGE], true), SAME, 'same');
    it('the same items keep what was chosen', () => {
        const m = keepChoices(plan(), plan({ base: 'dd01' }), chosen);
        expect([...m.choices.take]).toEqual([CHANGE]);
        expect([...m.choices.same]).toEqual([[SAME, 'same']]);
        expect(m.was.size + m.again.length).toBe(0);
    });
    it('another value now or proposed: the tick is taken back and what was there before is said', () => {
        for (const over of [{ now: 'asi 1841' }, { proposed: '13. 3. 1843' }, { sort: 'gone' }]) {
            const m = keepChoices(plan(), plan({ changes: [{ ...raw().changes[0], ...over }] }), chosen);
            expect(m.choices.take.size).toBe(0);
            expect(m.was.get(CHANGE)).toBe('asi 1843');
        }
    });
    it('another person offered under the same key is decided again, never joined', () => {
        const m = keepChoices(plan(), plan({ same: [{ ...raw().same[0], tree: { id: 'P0031', name: 'Marie Ukázková', born: '1846' } }] }), chosen);
        expect(m.choices.same.size).toBe(0);
        expect(m.again).toEqual([SAME]);
    });
    it('an item no longer there, and a new one, have no choice', () => {
        const m = keepChoices(plan(), plan({ changes: [{ ...raw().changes[0], key: 'aa11bb22cc33' }], same: [] }), chosen);
        expect(m.choices.take.size + m.choices.same.size).toBe(0);
    });
});

describe('how it stands after a lost answer', () => {
    const state = (over: Rec) => sanitizeHandoverResultState({ ...samples.resultState, at: '2026-12-27T10:20:00Z', written: { new: 7 }, left: 1, undo: true, ...over })!;
    it('a result taken over before stands since then, not by this click', () => {
        expect(acceptLanded(plan(), state({}))).toBe(true);
        expect(acceptLanded(plan(), state({ state: 'none' }))).toBe(false);
        expect(acceptLanded(plan(), state({ state: 'undone' }))).toBe(false);
        const again = plan({ again: { at: '2026-12-26T19:00:00Z' } });
        expect(acceptLanded(again, state({ at: '2026-12-26T19:00:00Z' }))).toBe(false);
        expect(acceptLanded(again, state({}))).toBe(true);
    });
    it('tells what was written', () => {
        expect(acceptedFrom(plan(), state({}))).toMatchObject({ written: { new: 7 }, left: 1, undo: true, tasks: [{ id: 'T0042', state: 'done' }] });
        expect(acceptedFrom(plan({ result: { ...raw().result, done: false } }), state({})).tasks[0]!.state).toBe('waiting');
    });
});

describe('the words', () => {
    it('say what one click writes', () => {
        const p = plan();
        expect(acceptButton(acceptSum(p, noChoices()), 'cs')).toBe('Zapsat 7 nových záznamů a 1 vodítko');
        const c = chooseSame(chooseChanges(noChoices(), [CHANGE], true), SAME, 'same');
        expect(acceptButton(acceptSum(p, c), 'cs')).toBe('Zapsat 6 nových záznamů, 1 změnu a 1 vodítko, spojit 1 osobu');
        expect(acceptButton({ added: 0, changes: 0, leads: 0, join: 0 }, 'cs')).toBe('Uložit rozhodnutí');
        expect(acceptButton({ added: 0, changes: 0, leads: 0, join: 2 }, 'cs')).toBe('Spojit 2 osoby');
        expect(acceptButton(acceptSum(p, c), 'en')).toBe('Write 6 new items, 1 change and 1 lead, join 1 person');
    });
    it('the first line counts only who is left to decide', () => {
        const p = plan();
        expect(acceptLead(p, noChoices(), 'cs')).toBe('Hotový úkol. Nové se zapíše najednou, u změn stačí zaškrtnout, co se má převzít. Zbývá rozhodnout 1 položku: možná stejná osoba.');
        expect(acceptLead(p, chooseSame(noChoices(), SAME, 'later'), 'cs')).toMatch(/Vše rozhodnuto\.$/);
        const small = plan({ changes: [], same: [], conflicts: [], leads: [], notes: [], new: [raw().new[0]], counts: { new: 1 }, result: { ...raw().result, done: false } });
        expect(nothingToDecide(small)).toBe(true);
        expect(acceptLead(small, noChoices(), 'cs')).toBe('Nedokončený úkol. Přibude: 1 pramen a 1 sken; není co rozhodovat.');
        expect(acceptLead(plan({ changes: [], same: [], conflicts: [], leads: [], new: [], counts: {} }), noChoices(), 'cs')).toBe('Hotový úkol. Nenese nic k zapsání.');
    });
    it('numbers of the new only when all of them are here', () => {
        expect(newWords(plan(), 'cs')).toBe('');
        expect(newWords(plan({ counts: { new: 2 } }), 'cs')).toBe('1 pramen, 1 nový údaj a 1 sken');
    });
    it('a field is a word, never the name the research has for it', () => {
        expect(planFieldWord('birth.date', 'cs')).toBe('narození');
        expect(planFieldWord('birth.place', 'cs')).toBe('narození, místo');
        expect(planFieldWord('birth.date', 'de')).toBe('Geburt');
        expect(planFieldWord('marriage.date', 'cs')).toBe('sňatek');
        expect(planFieldWord('names.given', 'cs')).toBe('křestní jméno');
        for (const lang of LANGS) {
            for (const f of ['sex', 'events.date', 'constructor', '__proto__.x', 'zz.yy', '', 'toString']) {
                const w = planFieldWord(f, lang);
                expect(typeof w).toBe('string');
                expect(w).toBeTruthy();
                if (f && f !== 'sex') expect(w).not.toContain(f);
            }
        }
        expect(planItemTitle(plan().changes[0]!, 'cs')).toBe('Josef Vzorný, narození');
        expect(planItemTitle({ title: 'Matrika' }, 'cs')).toBe('Matrika');
    });
    it('what was written and how the task stands', () => {
        const a = sanitizeHandoverAccepted(samples.accepted)!;
        expect(acceptedLead(a, 'cs', 1)).toBe('Zapsáno: 7 nových záznamů, 1 změnu, 1 vodítko, 1 rozpor a 1 sken. Úkol T0042 je hotový.');
        expect(acceptedLead({ ...a, written: {}, tasks: [{ id: 'T0042', state: 'waiting' }] }, 'cs')).toBe('Nic nového se nezapsalo; rozhodnutí je uložené. Úkol T0042 se vrátil do fronty.');
        for (const lang of LANGS) expect(writtenWords(a.written, lang)).toMatch(/7 .*1 /);
    });
    it('why an acceptance cannot be undone', () => {
        const p = sanitizeHandoverUndoPreview(samples.undoPreview)!;
        expect(undoBlockedText(p, 'cs', () => '27. 12.')).toBe('Josef Vzorný: po přijetí přišla změna (Narození změněno: 13. 3. 1843; 27. 12., v aplikaci). Výzkum vrací přijetí jen celé, proto se nevrátilo nic.');
        expect(undoBlockedText({ blocked: [] }, 'cs', String)).toBe(getStringsForLang('cs').live.handover.undoCannot);
    });
});

describe('several tasks in one result (U9)', () => {
    const TASKS = [
        { id: 'T0042', what: 'Najít křest osoby Josef Vzorný', state: 'handed', done: true },
        { id: 'T0045', what: 'Najít oddací zápis', state: 'handed', done: false },
        { id: 'T0046', what: 'Přečíst sčítání 1880', state: 'handed', done: true },
    ];
    const src = (key: string, tasks: string[]): Rec => ({ key, kind: 'source', title: `Zdroj ${key}`, tasks });
    const many = (over: Rec = {}) => plan({
        tasks: TASKS, result: { ...raw().result, done: false }, new: [src('aa01', ['T0042']), src('aa02', ['T0045', 'T0046']), src('aa03', [])],
        changes: [{ ...raw().changes[0], tasks: ['T0045'] }], same: [{ ...raw().same[0], tasks: ['T0042', 'T0046'] }], conflicts: [], leads: [], notes: [],
        counts: { new: 3, changes: 1, same: 1, conflicts: 0, leads: 0, notes: 0 }, ...over,
    });

    it('each item once: at its task, the shared ones at the end, a possible same person at the first task', () => {
        const parts = acceptParts(many());
        expect(parts.map(p => [p.key, p.new.map(n => n.key), p.changes.length, p.same.length])).toEqual([
            ['T0042', ['aa01'], 0, 1], ['T0045', [], 1, 0], ['T0046', [], 0, 0], ['shared', ['aa02'], 0, 0], ['rest', ['aa03'], 0, 0],
        ]);
        expect(parts.find(p => p.key === 'shared')!.shared).toBe(3);
        // Every item of the plan is somewhere, also one of a task nobody knows here.
        const odd = many({ new: [src('aa09', ['T0999'])], counts: { new: 1 } });
        expect(acceptParts(odd).flatMap(p => p.new)).toHaveLength(1);
        expect(acceptParts(many(), false).flatMap(p => p.new)).toEqual([]);
    });

    it('one agreement for all of it: one body with what was chosen in every part', () => {
        const p = many();
        expect(acceptBody(FILE, p, chooseSame(chooseChanges(noChoices(), [CHANGE], true), SAME, 'same'))).toEqual({ file: FILE, base: p.base, take: [CHANGE], same: { [SAME]: 'same' } });
        expect(undecided(p, noChoices())).toHaveLength(1);
    });

    it.each(LANGS)('how many are done and how many are not (%s)', l => {
        const L = getStringsForLang(l).live.handover;
        expect(acceptLead(many(), noChoices(), l).startsWith(L.acceptDoneMany(2, 1))).toBe(true);
        // Not said of each: no number is made up.
        const unsaid = many({ tasks: TASKS.map(({ done: _d, ...t }) => t) });
        expect(acceptLead(unsaid, noChoices(), l)).not.toContain(L.acceptDoneMany(0, 3));
        expect(acceptLead(unsaid, noChoices(), l)).not.toMatch(/undefined|null/);
    });

    it('a later result: those accepted before are neither counted nor asked about', () => {
        const before = { n: 1, at: '2026-12-26T18:04:00Z', notTaken: 0 };
        const later = many({ before, tasks: TASKS.map(t => (t.id === 'T0045' ? t : { ...t, state: 'done' })), new: [src('aa05', ['T0045'])], same: [], counts: { new: 1, changes: 1 } });
        expect(planTasksNow(later).map(t => t.id)).toEqual(['T0045']);
        expect(planClosed(later)).toEqual([]);
        expect(acceptParts(later).map(p => p.key)).toEqual(['T0045']);
        expect(acceptLead(later, noChoices(), 'cs')).toContain('Nedokončené úkoly: 1.');
        // Without a result before, a task done here meanwhile is asked about.
        expect(planClosed(many({ tasks: TASKS.map(t => (t.id === 'T0042' ? { ...t, state: 'done' } : t)) })).map(t => t.id)).toEqual(['T0042']);
    });

    it('after it: each task as the result returned it, many of them shortly', () => {
        const state = sanitizeHandoverResultState({ result: raw().result.id, state: 'accepted', written: { new: 3 }, left: 0, undo: true, decisions: [] })!;
        const a = acceptedFrom(many(), state)!;
        expect(a.tasks).toEqual([{ id: 'T0042', state: 'done' }, { id: 'T0045', state: 'waiting' }, { id: 'T0046', state: 'done' }]);
        const five = { ...a, tasks: [1, 2, 3, 4, 5].map(i => ({ id: `T000${i}`, state: i === 2 ? 'waiting' : 'done' })) } as typeof a;
        const said = acceptedLead(five, 'cs');
        expect(said).toContain('Přijaté úkoly: 5.');
        expect(said).toContain('T0002');
        expect(said).not.toContain('T0003');
    });

    it('undone: all its tasks are named, or how many more when they are not known', () => {
        const p = sanitizeHandoverUndoPreview(samples.undoPreview)!;
        expect(undoneTogether({ ...p, tasks: ['T0042', 'T0045'] }, [])).toEqual(['T0042', 'T0045']);
        // A later result names those accepted with one before too: only what it returned goes back with it.
        expect(undoneTogether({ task: 'T0002', tasks: ['T0001', 'T0002', 'T0004'] }, ['T0002'])).toEqual(['T0002']);
        // An older research does not name them: as known from the accepting, else the one asked about.
        expect(undoneTogether(p, ['T0042', 'T0046'])).toEqual(['T0042', 'T0046']);
        expect(undoneTogether(p, ['T0999'])).toEqual(['T0042']);
        expect(tasksListed(['T0042', 'T0045'], 'cs')).toBe('T0042, T0045');
        const seven = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
        expect(tasksListed(seven, 'en')).toBe(`T1, T2, T3, T4, T5 ${getStringsForLang('en').live.handover.andMore(2)}`);
    });

    it('after a lost answer to an undo: handed over again are only those the research says so of', () => {
        expect(undoneHanded({ tasks: [{ id: 'T0042', state: 'done' }, { id: 'T0045', state: 'handed' }] }, ['T0042', 'T0045'])).toEqual(['T0045']);
        expect(undoneHanded({ tasks: [] }, ['T0042', 'T0045'])).toEqual([]);
        expect(undoneHanded({ tasks: [] }, ['T0042'])).toEqual(['T0042']);
    });

    it('a later result with only something told before: nothing is asked about again', () => {
        const told = many({ before: { n: 1, at: '2026-12-26T18:04:00Z', notTaken: 0 }, tasks: TASKS.map((t, i) => ({ ...t, state: ['done', 'open', 'dropped'][i], told: true })) });
        expect(planClosed(told)).toEqual([]);
        // One accepted unfinished or dropped here since is not returned now; one done here by hand is asked about.
        const mixed = many({ before: { n: 1, at: '2026-12-26T18:04:00Z', notTaken: 0 }, tasks: [{ ...TASKS[0], state: 'open', told: true }, { ...TASKS[1], state: 'dropped', told: true }, { ...TASKS[2], state: 'done' }] });
        expect(planTasksNow(mixed).map(t => t.id)).toEqual(['T0046']);
        expect(planClosed(mixed).map(t => t.id)).toEqual(['T0046']);
    });
});
