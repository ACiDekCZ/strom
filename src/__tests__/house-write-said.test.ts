/**
 * A refused write about houses (500, 507): the app's own sentence in every language, never the research's technical
 * one with a path, never the unsent edits; a sentence for a person (4xx) stays.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { setLanguage, strings } from '../strings.js';
import { houseWriteReply } from '../house-bridge.js';
import { houseMaterialError } from '../ui/house-material-ui.js';
import { houseRequestRefusal } from '../ui/house-request-ui.js';
import { houseDiskFullText, houseRefusalReason, writeHeldText, writeRefusedText } from '../ui/house-write-said.js';
import { agentDefaultRefusal } from '../ui/agent-default-view.js';
import { busyErrFromBridge } from '../ui/busy.js';
import { agentTaskUndoRefusedText } from '../ui/agent-task-changes-ui.js';
import { branchRefusedText, waitingRefusedText } from '../ui/phone-research-ui.js';
import { archiveRevokeReply } from '../research-archives-write.js';
import { decideReply } from '../research-decide.js';
import { reviewRefusal } from '../research-review-write.js';
import { experimentsOffReply } from '../history-bridge.js';
import { directionRefusal } from '../research-directions-write.js';
import { directionUndoRefused, formProblem } from '../direction-form.js';
import { directionRefusedText } from '../ui/research-directions-ui.js';
import { agentTaskRefusalText } from '../ui/agent-task-ui.js';
import { asideRefusalText } from '../research-aside.js';
import { importAskOutcomeOf } from '../research-import-ask.js';

const PATH = 'no permission to use: /invented/research/tasks.jsonl';
const refused = (status: number, code: string, features: string[] = []) => {
    const r = houseWriteReply(status, { error: PATH, code }, features);
    if (r.ok) throw new Error('refused');
    return r;
};
const held = (): string => 'HELD: edits wait unsent';

afterAll(() => setLanguage('en'));

describe('a failed write and a full disk of a request about houses', () => {
    it('the app\'s sentence in cs, en, de and pl', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const failed = strings.live.waitingWrite.writeFailed;
            const disk = strings.houses.regions.errDisk;
            for (const say of [houseMaterialError, houseRequestRefusal]) {
                expect(say(refused(500, 'house.failed') as never, held), lang).toBe(failed);
                // Announced (`disk.full`), not announced, and without a code known.
                expect(say(refused(507, 'disk.full', ['disk.full']) as never, held), lang).toBe(disk);
                expect(say(refused(507, 'disk.full') as never, held), lang).toBe(disk);
                expect(say(refused(507, 'x') as never, held), lang).toBe(disk);
                // Held for another reason: as before.
                expect(say(refused(409, 'seal.foreign', ['seal.foreign']) as never, held), lang).toBe(held());
            }
        }
    });

    it('a reason for a person stays, a path anywhere does not', () => {
        for (const reason of ['Another town.', 'The house 9/12 is in another town / village.', 'and/or']) expect(houseRefusalReason({ status: 400, reason })).toBe(reason);
        for (const reason of [PATH, '/a/b', 'open "~/Strom/x"', 'open C:\\Users\\x', 'EACCES \\\\server\\x', 'open „/a/b“']) {
            expect(houseRefusalReason({ status: 409, reason }), reason).toBe('');
        }
        expect(houseRefusalReason({ status: 500, reason: 'Not written.' })).toBe('');
        expect(houseDiskFullText({ code: 'unknown', status: 500 })).toBeNull();
    });
});

describe('a failed write and a full disk of any other request (the history, a person\'s research, the settings)', () => {
    const heldText = (): string => 'HELD';

    it('the app\'s sentence in cs, en, de and pl; a sentence for a person and what holds the write stay', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const failed = strings.live.waitingWrite.writeFailed;
            const disk = strings.houses.regions.errDisk;
            expect(writeRefusedText({ code: 'unknown', status: 500, reason: PATH }, heldText), lang).toBe(failed);
            expect(writeRefusedText({ code: 'unknown', status: 500, reason: 'Not written.' }, heldText, 'own')).toBe('own');
            expect(writeRefusedText({ code: 'full', status: 507, reason: PATH }, heldText), lang).toBe(disk);
            expect(writeRefusedText({ code: 'held', status: 507, reason: PATH, held: { kind: 'disk', said: PATH } as never }, heldText), lang).toBe(disk);
            expect(writeRefusedText({ code: 'held', status: 409, reason: '', held: { kind: 'seal' } as never }, heldText)).toBe('HELD');
            expect(writeRefusedText({ code: 'invalid', status: 400, reason: 'No such region.' }, heldText)).toBe('No such region.');
            const sealed = { code: 'held', status: 409, reason: 'Sealed elsewhere.', held: { kind: 'seal' } as never };
            expect(writeRefusedText(sealed, heldText)).toBe('Sealed elsewhere.');
            expect(writeHeldText(sealed, heldText)).toBe('HELD');
            expect(writeHeldText({ code: 'held', status: 507, reason: PATH, held: { kind: 'disk', said: PATH } as never }, heldText), lang).toBe(disk);
            expect(writeHeldText({ code: 'invalid', status: 400, reason: 'No such region.' }, heldText)).toBe('No such region.');
            expect(writeRefusedText({ code: 'invalid', status: 400, reason: PATH }, heldText)).toBe(failed);
            expect(writeRefusedText({ code: 'network', status: 0, reason: '' }, heldText)).toBe(failed);

            const agent = (code: string, status: number) => agentDefaultRefusal({ ok: false, code, status, errorCode: '', retryAfter: null, reason: PATH } as never, 'Codex', '');
            expect(agent('failed', 500), lang).toMatchObject({ text: failed });
            expect(agent('full', 507), lang).toMatchObject({ text: disk });
        }
    });

    it('the archives: a failure brings no sentence of the research, a refusal does', () => {
        expect(archiveRevokeReply(500, { error: PATH, code: 'archives.failed' })).toMatchObject({ ok: false, reason: '' });
        expect(archiveRevokeReply(400, { error: 'No such archive here.', code: 'x' })).toMatchObject({ ok: false, reason: 'No such archive here.' });
    });
});

describe('a busy research (503) is said as busy, never as a failed write', () => {
    it('whatever the request, as its answer is typed', () => {
        const body = { error: 'the research is being written: try again in a moment', code: 'research.busy', retry: 5 };
        const heldText = (): string => 'HELD';
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const replies = {
                // The handover's question and a house's family.
                decide: decideReply('hypothesis', 'H0001', 503, body),
                // The phone's review.
                review: reviewRefusal(503, body),
                // The history switched off.
                off: experimentsOffReply(503, body, [], ''),
            };
            for (const [name, r] of Object.entries(replies)) {
                expect(r, name).toMatchObject({ ok: false, status: 503 });
                expect(writeRefusedText(r as never, heldText), `${name} ${lang}`).toBe(strings.history.errBusy);
                expect(writeHeldText(r as never, heldText), `${name} ${lang}`).toBe(strings.history.errBusy);
            }
        }
        // A 409 the app types as busy keeps the research's sentence.
        expect(writeRefusedText({ code: 'busy', status: 409, reason: 'Decided meanwhile.' }, heldText)).toBe('Decided meanwhile.');
    });
});

describe('the undo of a task, a busy step and the phone', () => {
    it('the app\'s sentence for 500 and 507 in cs, en, de and pl, the research\'s for a person', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const disk = strings.houses.regions.errDisk;
            const undo = (status: number, text: string): string => agentTaskUndoRefusedText({ status, code: 'x', text });
            expect(undo(500, PATH), lang).toBe(strings.live.waitingWrite.writeFailed);
            // "Not running" only without an answer.
            expect(undo(500, PATH), lang).not.toBe(undo(0, ''));
            expect(undo(507, PATH), lang).toBe(disk);
            expect(undo(409, 'A send is not saved yet.')).toBe('A send is not saved yet.');
            // Busy: nothing failed, it can be tried again (the preview and the write).
            for (const failed of [undefined, strings.busy.failed]) {
                expect(agentTaskUndoRefusedText({ status: 503, code: 'research.busy', text: 'the research is being written: try again in a moment' }, failed), lang)
                    .toBe(strings.history.errBusy);
            }
            // The seal and the cloud in the app's language, with the research's English `text` or without one.
            for (const text of ['sealed on another computer', '']) {
                expect(agentTaskUndoRefusedText({ status: 409, code: 'seal.foreign', text }), lang).toBe(strings.sync.held.aheadSeal);
                expect(agentTaskUndoRefusedText({ status: 409, code: 'tree.not-downloaded', text, params: { n: 3 } }), lang).toBe(strings.sync.held.aheadCloud(3));
            }
            expect(undo(423, ''), lang).toBe(strings.live.waitingWrite.locked);

            const step = (status: number, reason: string) => busyErrFromBridge({ status, reason }).text;
            expect(step(500, PATH), lang).toBe(strings.busy.failed);
            expect(step(507, PATH), lang).toBe(disk);
            expect(step(400, PATH), lang).toBe(strings.busy.failed);
            expect(step(400, 'No such place.')).toBe(strings.busy.errRefused('No such place.'));

            const branch = (code: string, status: number, reason: string, extra = {}) =>
                branchRefusedText({ ok: false, code, status, errorCode: '', retryAfter: null, reason, ...extra } as never);
            expect(branch('failed', 500, PATH), lang).toBe(strings.live.dirNotSaved);
            expect(branch('held', 507, PATH, { held: { kind: 'disk', said: PATH } }), lang).toBe(disk);
            expect(branch('held', 409, '', { held: { kind: 'seal', said: 'Sealed.' } })).toBe('Sealed.');
            expect(branch('unknown', 400, 'No such line.')).toBe(strings.live.dirNotSavedSaid('No such line.'));
            expect(waitingRefusedText({ ok: false, code: 'held', status: 507, reason: '', held: { kind: 'disk', said: PATH } } as never), lang).toBe(disk);
        }
    });
});

describe('a refused write of a line, a file set aside, a question of Awaiting action and a new task for the agent', () => {
    const PERSON = 'The line ended meanwhile.';
    const line = (status: number, code: string, text = PATH, error = code) => directionRefusal(status, { code, error, text, ...(code === 'tree.not-downloaded' ? { params: { n: 3 } } : {}) });
    /** Every place's sentence of a refusal. */
    const places = (r: ReturnType<typeof line>): Record<string, string> => {
        const aside = strings.live.aside;
        const ask = importAskOutcomeOf(r, { ...strings.live.importAsk, down: 'down' });
        return {
            changed: directionRefusedText(r), created: directionRefusedText(r, true),
            form: formProblem(r, 'new', x => directionRefusedText(x, true)).text, undo: directionUndoRefused(r).text,
            aside: asideRefusalText(r, undefined, aside, 'busy', 'down'), ask: ask.ok || ask.gone ? '' : ask.text,
        };
    };

    it('a failure and a full disk in the app\'s words, the seal and the cloud in the language of the app or the research', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const L = strings.live;
            const none = { changed: L.dirNotSaved, created: L.dirNotCreated, form: L.dirNotCreated, undo: L.dirUndoFailed, aside: L.aside.notSaved, ask: L.importAsk.notSaved };
            expect(places(line(500, 'x.failed')), lang).toEqual(none);
            expect(places(line(400, 'x.other')), `${lang}: a path`).toEqual(none);
            const all = (t: string) => ({ changed: t, created: t, form: t, undo: `${L.dirUndoFailed} ${t}`, aside: t, ask: t });
            for (const code of ['disk.full', 'x']) expect(places(line(507, code)), lang).toEqual(all(strings.houses.regions.errDisk));
            // The research's sentence is `error`, `text` is English.
            expect(places(line(409, 'seal.foreign', 'English.', 'Zapečetěno jinde.')), lang).toEqual(all('Zapečetěno jinde.'));
            expect(places(line(409, 'seal.foreign', 'English.', '')), lang).toEqual(all(strings.sync.held.aheadSeal));
            expect(places(line(409, 'tree.not-downloaded', 'English.', PATH)), lang).toEqual(all(strings.sync.held.aheadCloud(3)));
            // A sentence for a person stays, a busy research says so.
            expect(places(line(409, 'x.other', PERSON)), lang).toEqual({
                changed: L.dirNotSavedSaid(PERSON), created: L.dirNotCreatedSaid(PERSON), form: L.dirRefused(PERSON), undo: L.dirUndoFailedSaid(PERSON),
                aside: L.aside.notSavedSaid(PERSON), ask: L.importAsk.notSavedSaid(PERSON),
            });
            expect(places(line(503, 'research.busy')), lang).toEqual({
                changed: L.dirBusy, created: L.dirBusy, form: L.dirBusy, undo: L.dirUndoFailed, aside: 'busy', ask: L.importAsk.busy(null),
            });
        }
    });

    it('a new task for the agent', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            setLanguage(lang);
            const say = (status: number, code: string, text = PATH, params?: Record<string, unknown>) => agentTaskRefusalText({ status, code, text, ...(params ? { params } : {}) });
            expect(say(500, 'task.failed'), lang).toBe(strings.live.waitingWrite.writeFailed);
            expect(say(507, 'disk.full'), lang).toBe(strings.houses.regions.errDisk);
            expect(say(507, 'x'), lang).toBe(strings.houses.regions.errDisk);
            expect(say(409, 'seal.foreign', 'Sealed on another computer.'), lang).toBe(strings.sync.held.aheadSeal);
            expect(say(409, 'tree.not-downloaded', 'Not here.', { n: 2 }), lang).toBe(strings.sync.held.aheadCloud(2));
            expect(say(503, 'research.busy', 'Busy.'), lang).toBe(strings.materials.errBusyResearch);
            expect(say(423, 'locked', ''), lang).toBe(strings.materials.errBusyResearch);
            expect(say(400, 'task.body'), lang).toBe(strings.materials.errGeneric);
            expect(say(400, 'task.material', 'Material I0003 is hidden.'), lang).toBe('Material I0003 is hidden.');
        }
    });
});
