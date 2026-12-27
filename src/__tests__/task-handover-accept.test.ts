/** Taking over a result (spec 201 A3): what a person chose is all that goes to the research. Invented data only. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    acceptBody, acceptButton, acceptedFrom, acceptedLead, acceptLanded, acceptLead, acceptSum, changeTakeable, chooseChanges, chooseSame, keepChoices, newWords, noChoices,
    nothingToDecide, planFieldWord, planItemTitle, undecided, undoBlockedText, writtenWords,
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
        expect(acceptSum(p, noChoices())).toEqual({ added: 8, changes: 0, leads: 1, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'later'))).toMatchObject({ added: 8, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'other'))).toMatchObject({ added: 8, join: 0 });
        expect(acceptSum(p, chooseSame(noChoices(), SAME, 'same'))).toMatchObject({ added: 7, join: 1 });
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
        expect(acceptButton(acceptSum(p, noChoices()), 'cs')).toBe('Zapsat 8 nových a 1 vodítko');
        const c = chooseSame(chooseChanges(noChoices(), [CHANGE], true), SAME, 'same');
        expect(acceptButton(acceptSum(p, c), 'cs')).toBe('Zapsat 7 nových, 1 změnu a 1 vodítko, spojit 1 osobu');
        expect(acceptButton({ added: 0, changes: 0, leads: 0, join: 0 }, 'cs')).toBe('Uložit rozhodnutí');
        expect(acceptButton({ added: 0, changes: 0, leads: 0, join: 2 }, 'cs')).toBe('Spojit 2 osoby');
        expect(acceptButton(acceptSum(p, c), 'en')).toBe('Write 7 new, 1 change and 1 lead, join 1 person');
    });
    it('the first line counts only who is left to decide', () => {
        const p = plan();
        expect(acceptLead(p, noChoices(), 'cs')).toBe('Hotový úkol. Nové se zapíše najednou, u změn stačí zaškrtnout, co se má převzít. Zbývá rozhodnout 1: možná stejná osoba.');
        expect(acceptLead(p, chooseSame(noChoices(), SAME, 'later'), 'cs')).toMatch(/Vše rozhodnuto\.$/);
        const small = plan({ changes: [], same: [], conflicts: [], leads: [], notes: [], new: [raw().new[0]], counts: { new: 1 }, result: { ...raw().result, done: false } });
        expect(nothingToDecide(small)).toBe(true);
        expect(acceptLead(small, noChoices(), 'cs')).toBe('Nedokončený úkol. Přibude 1 pramen a 1 sken; není co rozhodovat.');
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
        expect(acceptedLead(a, 'cs', 1)).toBe('Zapsáno: 7 nových, 1 změnu, 1 vodítko, 1 rozpor a 1 sken. Úkol T0042 je hotový.');
        expect(acceptedLead({ ...a, written: {}, tasks: [{ id: 'T0042', state: 'waiting' }] }, 'cs')).toBe('Nic nového se nezapsalo; rozhodnutí je uložené. Úkol T0042 se vrátil do fronty.');
        for (const lang of LANGS) expect(writtenWords(a.written, lang)).toMatch(/7 .*1 /);
    });
    it('why an acceptance cannot be undone', () => {
        const p = sanitizeHandoverUndoPreview(samples.undoPreview)!;
        expect(undoBlockedText(p, 'cs', () => '27. 12.')).toBe('Josef Vzorný: po přijetí přišla změna (Narození změněno: 13. 3. 1843; 27. 12., v aplikaci). Výzkum vrací přijetí jen celé, proto se nevrátilo nic.');
        expect(undoBlockedText({ blocked: [] }, 'cs', String)).toBe(getStringsForLang('cs').live.handover.undoCannot);
    });
});
