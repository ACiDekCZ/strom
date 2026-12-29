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
