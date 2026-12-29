/**
 * A refused write about houses (500, 507): the app's own sentence in every language, never the research's technical
 * one with a path, never the unsent edits; a sentence for a person (4xx) stays.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { setLanguage, strings } from '../strings.js';
import { houseWriteReply } from '../house-bridge.js';
import { houseMaterialError } from '../ui/house-material-ui.js';
import { houseRequestRefusal } from '../ui/house-request-ui.js';
import { houseDiskFullText, houseRefusalReason } from '../ui/house-write-said.js';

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
