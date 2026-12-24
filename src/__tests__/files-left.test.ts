import { describe, it, expect } from 'vitest';
import { filesCarried, filesLeftAfterSend, filesNotTaken, filesToldAfterSend, noFileTakenOff, noteFilesChanged, FILES_TOLD_MAX, type FilesLeft, type FilesTold, type ToldKinds } from '../files-told.js';
import { researchHoldsMoreFiles } from '../research-link.js';
import type { Attachment, MediaPlace, StromData } from '../types.js';

/** Files the research was sent and wrote nothing of (0 changes, no reason, 1223): told only when it really holds one taken off here. */

const KINDS: ToldKinds = { put: ['file', 'text'], off: ['file', 'text'] };
const P1 = { personId: 'p1' } as MediaPlace, P2 = { personId: 'p2' } as MediaPlace;
const PIC = 'data:image/jpeg;base64,AAAA', OTHER = 'data:image/jpeg;base64,BBBB';
const file = (id: string, dataUrl = PIC, places = [P1], extra: Partial<Attachment> = {}): Attachment =>
    ({ id, name: `${id}.jpg`, mimeType: 'image/jpeg', dataUrl, sizeBytes: 4, places, ...extra }) as Attachment;
const treeOf = (files: Attachment[], people = ['p1', 'p2']): StromData =>
    ({ persons: Object.fromEntries(people.map(id => [id, { id }])), partnerships: { u1: { id: 'u1' } }, media: Object.fromEntries(files.map(f => [f.id, f])) }) as unknown as StromData;

/** The tree and its sends, as the app keeps them; the answer is the test's. */
class Sends {
    told: FilesTold | undefined;
    left: FilesLeft | undefined;
    constructor(public data: StromData) {}
    step(files: Attachment[], people?: string[]): this {
        const next = treeOf(files, people);
        this.told = noteFilesChanged(this.told, this.data, next);
        this.data = next;
        return this;
    }
    /** `other`: a change of something else went with it and was written. */
    send(answer: { files?: boolean; other?: boolean; offUnsaid?: boolean } = {}): boolean {
        const carried = filesCarried(this.told, this.data, KINDS);
        this.told = filesToldAfterSend(this.told, this.data, this.data, KINDS);
        // As stored between the pages.
        this.left = JSON.parse(JSON.stringify(filesLeftAfterSend(this.left, carried, { nothing: !answer.files && !answer.other, files: answer.files, offUnsaid: answer.offUnsaid }) ?? null)) ?? undefined;
        return filesNotTaken(this.left);
    }
}

describe('files not taken', () => {
    const held = () => new Sends(treeOf([file('m1')]));

    it.each([[false], [true]])('the same file put back as a new one, with another change %s', other => {
        const s = held().step([]).step([file('m2')]);
        expect(s.send({ other })).toBe(false);
        expect(s.send({ other: true })).toBe(false);
        expect(s.send()).toBe(false);
    });
    it.each([[false], [true]])('taken off and not taken, then the same file added again, with another change %s', other => {
        const s = held().step([]);
        expect(s.send()).toBe(true);
        expect(s.step([file('m2')]).send({ other })).toBe(false);
        // That one taken off too: the research holds the file, the tree has none.
        expect(s.step([]).send()).toBe(true);
    });
    it.each([[false], [true]])('the same file a second time and one of the two off again, with another change %s', other => {
        for (const stays of ['m1', 'm2']) {
            const s = held().step([file('m1'), file('m2')]);
            expect(s.send({ other })).toBe(false);
            expect(s.step([file(stays)]).send()).toBe(false);
        }
        const s = held().step([file('m1'), file('m2')]);
        s.send({ other });
        expect(s.step([]).send()).toBe(true);
    });
    it('the second one with another picture of the same original', () => {
        const original = { sha256: 'a'.repeat(64) } as Attachment['original'];
        const s = new Sends(treeOf([file('m1', PIC, [P1], { original }), file('m2', OTHER, [P1], { original })])).step([file('m1', PIC, [P1], { original })]);
        expect(s.send()).toBe(false);
    });
    it('only a name, or a file added: the research has it', () => {
        expect(held().step([file('m1', PIC, [P1], { title: 'Wedding' })]).send()).toBe(false);
        expect(new Sends(treeOf([])).step([file('m1')]).send()).toBe(false);
    });
    it('taken off and not taken: told, over sends of other things, until written, put back or its person is gone', () => {
        const s = held().step([]);
        expect(s.send()).toBe(true);
        expect(s.send()).toBe(true);
        expect(s.send({ other: true })).toBe(true);
        expect(s.step([file('m1')]).send()).toBe(false);
        expect(s.step([]).send()).toBe(true);
        expect(s.send({ files: true })).toBe(false);
        expect(held().step([], ['p2']).send()).toBe(false);
    });
    it('another picture of the person, or the same one of somebody else, is not in its place', () => {
        const s = new Sends(treeOf([file('m1'), file('m2', OTHER), file('m3', PIC, [P2])]));
        expect(s.step([file('m2', OTHER), file('m3', PIC, [P2])]).send()).toBe(true);
    });
    it('added and written, then taken off and not taken', () => {
        const s = new Sends(treeOf([])).step([file('m1')]);
        expect(s.send({ files: true })).toBe(false);
        expect(s.step([]).send()).toBe(true);
    });
    it('kept by the build before: an exchange or a second one settles by itself', () => {
        expect(filesNotTaken({ 'm1|': 'off', 'm1|p:p1': 'off', 'm2|': 'add' })).toBe(false);
        expect(filesNotTaken({ 'm2|': 'add' })).toBe(false);
    });
    it.each([
        ['a person', { personId: 'p2' }], ['a couple', { partnershipId: 'u1' }], ['a source', { sourceId: 's1' }],
    ] as [string, MediaPlace][])('added to %s and moved before the send to where the same file is: nothing taken off', (_, first) => {
        for (const [from, to] of [[first, P1], [P2, first]]) {
            const there = file('m1', PIC, [to]);
            const s = new Sends(treeOf([there]));
            s.step([there, file('m2', PIC, [from])]).step([there, file('m2', PIC, [from, to])]).step([there, file('m2', PIC, [to])]);
            expect(s.send()).toBe(false);
            expect(s.send()).toBe(false);
            // The one the research has taken off there is still told.
            if (!('sourceId' in to)) expect(s.step([]).send()).toBe(true);
        }
    });
    it('moved and kept by the build before: settles by itself; a file the research has, off one of its places, is told', () => {
        expect(filesNotTaken({ 'm2|p:p2': 'off', 'm2|': 'add', 'm2|p:p1': 'add' })).toBe(false);
        expect(filesNotTaken({ 'm1|p:p2': 'off', 'm2|': 'add', 'm2|p:p1': 'add' })).toBe(true);
    });
    it('taken off and the same file added to another in one send, the answer naming only the one added: told (1224)', () => {
        const s = held().step([file('m2', PIC, [P2])]);
        expect(s.send({ files: true, offUnsaid: true })).toBe(true);
        expect(s.send()).toBe(true);
        // The added one is written: off again and not taken, it is told of its own.
        expect(s.step([file('m1')]).send()).toBe(false);
        // An answer that does not say what it wrote, or names one taken off: as written.
        expect(held().step([file('m2', PIC, [P2])]).send({ files: true })).toBe(false);
        // Another file in its place: not known.
        expect(held().step([file('m2', OTHER)]).send({ files: true, offUnsaid: true })).toBe(false);
        // Added and written so, then off and not taken.
        const t = new Sends(treeOf([])).step([file('m1')]);
        expect(t.send({ files: true, offUnsaid: true })).toBe(false);
        expect(t.step([]).send()).toBe(true);
    });
    it('no file taken off: only of an answer that names every one', () => {
        const add = { kind: 'media.attachment' };
        expect(noFileTakenOff([add], 1)).toBe(true);
        expect(noFileTakenOff([add], 2)).toBe(false);
        expect(noFileTakenOff([], 0)).toBe(false);
        for (const kind of ['media.attachment.removed', 'media.unlink', 'media.photo.removed']) expect(noFileTakenOff([add, { kind }], 2)).toBe(false);
    });
    it('never above the limit', () => {
        const many = Array.from({ length: FILES_TOLD_MAX + 5 }, (_, i) => ({ key: `m${i}|`, how: 'add' as const }));
        expect(Object.keys(filesLeftAfterSend(undefined, many, { nothing: true })!)).toHaveLength(FILES_TOLD_MAX);
    });
});

describe('the research holds more files than the tree', () => {
    const tree = (files: Attachment[]) => {
        const d = treeOf(files) as unknown as { persons: Record<string, object>; partnerships: Record<string, object> };
        d.persons = { p1: { id: 'p1', refn: 'P0001' } };
        d.partnerships = { u1: { id: 'u1', researchId: 'F0001' } };
        return d as unknown as StromData;
    };
    it.each([['a person', P1], ['a couple', { partnershipId: 'u1' } as MediaPlace]])('one taken off of %s (1224)', (_, at) => {
        const with1 = tree([file('m1', PIC, [at])]);
        expect(researchHoldsMoreFiles(with1, tree([]))).toBe(true);
        expect(researchHoldsMoreFiles(with1, with1)).toBe(false);
        expect(researchHoldsMoreFiles(tree([]), with1)).toBe(false);
        expect(researchHoldsMoreFiles(tree([file('m1', 'data:image/pending', [at])]), tree([file('m1', 'data:image/pending', [at])]))).toBe(false);
    });
});
