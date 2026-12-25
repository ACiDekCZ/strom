/**
 * A list of files made before the tree was tied to the research (1225, N3): its item knows only its attachment's id,
 * and a version of the research read gives every file a new one. The item goes with the file's hash, and finds the file
 * on this device and on another one, once, in its order and with its note; one taken away is never another file of its name (N5).
 */

import { describe, expect, it } from 'vitest';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { appItemsChanged, workingCopySha } from '../ged-lists.js';
import { filesWithSha, itemListBytes, listsWithFilesMoved, refreshedFiles } from '../item-lists.js';
import { migrateData } from '../data.js';
import { carryOverMedia } from '../research-link.js';
import type { ItemList } from '../list-kinds.js';
import type { Attachment, ListFileItem, PersonList, StromData } from '../types.js';

const AT = '2026-12-20T10:00:00.000Z', LATER = '2026-12-21T10:00:00.000Z';
const pic = (n: number): string => `data:image/png;base64,${Buffer.from(`not a real picture, number ${n}`).toString('base64')}`;
const H = (c: string): string => c.repeat(64);

const att = (id: string, n: number, extra: Partial<Attachment> = {}): Attachment => ({
    id, name: `${id}.png`, mimeType: 'image/png', dataUrl: pic(n), sizeBytes: 26, addedAt: AT, places: [{ personId: 'p1' }], ...extra,
} as unknown as Attachment);
const list = (media: ListFileItem[], extra: object = {}): PersonList => ({
    id: 'pl-f', name: 'Svatby', dynamic: false, personIds: [], created: AT, updated: AT, kind: 'media', media, ...extra,
} as unknown as PersonList);
const tree = (files: Attachment[], items: ListFileItem[]): StromData => migrateData({
    version: 34,
    persons: { p1: { id: 'p1', firstName: 'Karel', lastName: 'Ostrovid', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], birthDate: '1880' } },
    partnerships: {}, media: Object.fromEntries(files.map(f => [f.id, f])), personLists: [list(items)],
});
const three = (): StromData => tree([att('att_b', 2), att('att_a', 1), att('att_c', 3)],
    [{ att: 'att_a', name: 'att_a.png', note: 'n1' }, { att: 'att_c', name: 'att_c.png' }, { att: 'att_b', name: 'att_b.png', note: 'n3' }]);
const sentBy = (d: StromData): string => exportToGedcom(d, 'Ostrovid', { appRecords: true }).content;
const read = (ged: string): StromData => migrateData(convertToStrom(parseGedcom(ged)).data);
const media = (d: StromData): ListFileItem[] => (d.personLists![0] as unknown as { media: ListFileItem[] }).media;
/** What each item of the list is now: the picture found, and its note. */
const found = (d: StromData): [string | undefined, string | undefined][] => media(d).map(i => [i.att ? d.media?.[i.att]?.dataUrl : undefined, i.note]);
const ALL = [[pic(1), 'n1'], [pic(3), undefined], [pic(2), 'n3']];

/** What an app before 3.42.0-beta.3 sent: the items as kept, without a hash. */
const withoutSha = (ged: string): string => ged.replace(/,?\\?"sha\\?":\\?"[0-9a-f]{64}\\?"/g, '');

describe('sent and read back', () => {
    it('the file sent has each item\'s hash; the tree\'s own list is not changed by it', () => {
        const d = three();
        const items = filesWithSha(media(d), d.media, a => workingCopySha(a.dataUrl));
        expect(items.map(i => i.sha)).toEqual([1, 3, 2].map(n => workingCopySha(pic(n))));
        const ged = sentBy(d).replace(/\r?\n\d CONC /g, '');
        for (const n of [1, 2, 3]) expect(ged).toContain(`"sha":"${workingCopySha(pic(n))}"`);
        expect(media(d)).toEqual(media(three()));
    });

    it('the size of a list counts the hash its items will get', () => {
        const l = list([{ att: 'att_a', name: 'a' }]) as unknown as ItemList;
        expect(itemListBytes(l)).toBe(itemListBytes({ ...l, media: [{ att: 'att_a', name: 'a', sha: H('a') }] } as ItemList));
    });

    it('another device: every file once, in the order, with its note', () => {
        const other = read(sentBy(three()));
        expect(Object.keys(other.media!).some(id => /^att_[abc]$/.test(id))).toBe(false);
        expect(found(other)).toEqual(ALL);
    });

    it('this device: the same, the list\'s time stays, and reading the same version again is no change', () => {
        const mine = three();
        const once = carryOverMedia(read(sentBy(mine)), mine).data;
        expect(found(once)).toEqual(ALL);
        expect(once.personLists![0]!.updated).toBe(AT);
        const again = carryOverMedia(read(sentBy(once)), once).data;
        expect(found(again)).toEqual(ALL);
        expect(appItemsChanged(again, once)).toBe(false);
        expect(appItemsChanged({ ...again, personLists: [list(media(again), { name: 'Jinak' })] }, once)).toBe(true);
    });

    it('a list sent without a hash: found on this device by what its files were, on another one not guessed', () => {
        const mine = three();
        const old = withoutSha(sentBy(mine).replace(/\r?\n\d CONC /g, ''));
        expect(old).not.toMatch(/"sha":/);
        expect(found(carryOverMedia(read(old), mine).data)).toEqual(ALL);
        expect(found(read(old))).toEqual([[undefined, 'n1'], [undefined, undefined], [undefined, 'n3']]);
    });

    it('a file taken away, another of the same name: the item stays not found, here and on another device (N5)', () => {
        const both = tree([att('att_a', 1, { name: 'dopis.png', title: 'dopis' }), att('att_b', 2, { name: 'dopis.png', title: 'dopis' })],
            [{ att: 'att_a', name: 'dopis.png', note: 'n1' }]);
        const { att_b } = both.media!;
        const mine = { ...both, media: { att_b: att_b! } } as StromData;
        const ged = sentBy(mine);
        const once = carryOverMedia(read(ged), mine).data;
        for (const d of [read(ged), once, carryOverMedia(read(sentBy(once)), once).data]) {
            expect(Object.values(d.media!).map(a => a.dataUrl)).toEqual([pic(2)]);
            expect(found(d)).toEqual([[undefined, 'n1']]);
            expect(media(d)[0]!.sha).toBeUndefined();
        }
        // Known or not what the attachment was, its name is never enough.
        const lists = [list([{ att: 'gone', name: 'x.png', note: 'n' }])];
        const other = { b: att('b', 2, { name: 'x.png' }) };
        expect(listsWithFilesMoved(lists, undefined, other, workingCopySha, { whole: true })).toBe(lists);
        expect(listsWithFilesMoved(lists, { gone: att('gone', 1, { name: 'x.png' }) }, other, workingCopySha, { whole: true })).toBe(lists);
    });
});

describe('a step here that changes a file', () => {
    const items = (l: PersonList[] | undefined): ListFileItem[] => (l![0] as unknown as { media: ListFileItem[] }).media;
    const move = (l: PersonList[], a: Attachment[], b: Attachment[]) => listsWithFilesMoved(l,
        Object.fromEntries(a.map(x => [x.id, x])), Object.fromEntries(b.map(x => [x.id, x])), workingCopySha, { updated: LATER })!;
    const original = (c: string): Partial<Attachment> => ({ original: { sha256: H(c) } } as unknown as Partial<Attachment>);

    it('two files joined into one: the item goes to the one kept, once, both notes', () => {
        const got = move([list([{ att: 'x', note: 'n1' }, { att: 'y', note: 'n2' }])], [att('x', 1), att('y', 1)], [att('x', 1)]);
        expect(items(got)).toHaveLength(1);
        expect(items(got)[0]).toMatchObject({ att: 'x', note: 'n1 · n2' });
    });

    it('a file replaced under its id: the hash of the new one, the list newer; an unknown original by the working copy', () => {
        const l = [list([{ sha: H('a'), att: 'x', note: 'n' }])];
        const known = move(l, [att('x', 1, original('a'))], [att('x', 2, original('b'))]);
        expect(items(known)).toEqual([{ sha: H('b'), att: 'x', note: 'n' }]);
        expect(known[0]!.updated).toBe(LATER);
        expect(items(move(l, [att('x', 1, original('a'))], [att('x', 2)]))[0]!.sha).toBe(workingCopySha(pic(2)));
    });

    it('a step that touches no listed file, or takes one away for good, changes nothing', () => {
        const l = [list([{ att: 'x' }])];
        expect(move(l, [att('x', 1, original('a'))], [att('x', 1, original('a')), att('y', 2)])).toBe(l);
        expect(move(l, [att('x', 1)], [att('y', 2)])).toBe(l);
    });

    it('a file only at a house or a source goes the same way', () => {
        const at = { places: [{ sourceId: 's1' }] } as unknown as Partial<Attachment>;
        const got = listsWithFilesMoved([list([{ att: 'x', name: 'x.png' }])], { x: att('x', 1, at) }, { z: att('z', 1, at) }, workingCopySha, { whole: true })!;
        expect(items(got)).toEqual([{ sha: workingCopySha(pic(1)), att: 'z', name: 'x.png' }]);
    });

    it('the open materials name an attachment that is there; one gone gives way', () => {
        const item = [{ sha: H('a'), att: 'old', file: 'I0001' }];
        expect(refreshedFiles(item, [{ sha: H('a'), att: 'new', file: 'I0001' }])[0]!.att).toBe('new');
        expect(refreshedFiles(item, [{ sha: H('a'), att: 'new', file: 'I0001' }, { att: 'old' }])).toBe(item);
    });
});
