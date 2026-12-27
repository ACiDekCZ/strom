/**
 * A lineage named by hand (spec 207 U2): which lineage a stored name belongs
 * to, one undo step, and that no way of the data drops it. Every name below
 * is invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    applyLineageChange, buildLineages, cleanRodName, previewOverride, rodOf, rodSurnames, rods, withLineagePatch, ROD_NAME_MAX,
    type LineageChange, type Rod, type RodId,
} from '../lineage.js';
import { lineagePreviewTexts } from '../lineage-preview.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { contentFingerprint, keepLineageOverrides } from '../research-link.js';
import { diffOther, sentOtherRows, RESEARCH_UNREAD_KINDS } from '../research-changes.js';
import { applyChangePacket, buildChangePacket, type ChangePacketMeta } from '../share-diff.js';
import { extractSubtree } from '../subtree.js';
import { applyLivingPrivacy } from '../privacy.js';
import { graphemes } from '../text-clip.js';
import { getCurrentLanguage, setLanguage } from '../strings.js';
import { StromData, Person, PersonId, TreeId } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';

/** id: [first name, surname, parent id, birth year] */
type Row = [string, string, string?, string?];
const P = (id: string): PersonId => id as PersonId;

function tree(rows: Record<string, Row>, names?: Record<string, string>): StromData {
    const persons: Record<string, Person> = {};
    for (const [id, [first, last, parent, born]] of Object.entries(rows)) {
        persons[id] = {
            id: P(id), firstName: first, lastName: last, gender: /á$/.test(last) ? 'female' : 'male', isPlaceholder: false,
            partnerships: [], parentIds: parent ? [P(parent)] : [], childIds: [], birthDate: born,
        } as Person;
    }
    for (const p of Object.values(persons)) for (const q of p.parentIds) persons[q].childIds.push(p.id);
    return { version: STROM_DATA_VERSION, persons, partnerships: {}, ...(names ? { lineageOverrides: { names } } : {}) } as StromData;
}

const line: Record<string, Row> = {
    a: ['Hostivít', 'Bobrník', undefined, '1700'],
    b: ['Bořivoj', 'Bobrník', 'a', '1730'],
    c: ['Radoslava', 'Bobrníková', 'a', '1732'],
    d: ['Bolemír', 'Bobrník', 'b', '1760'],
    e: ['Spytihněv', 'Bobrnik', 'b', '1762'],
};
const rodWith = (data: StromData, id: string): Rod => {
    const idx = buildLineages(data);
    return idx.rods.get(rodOf(idx, P(id))!)!;
};
const change = (data: StromData, c: LineageChange): StromData => withLineagePatch(data, applyLineageChange(buildLineages(data), c)!);
const NAME = 'Bobrníci z Podhůří';

const language = getCurrentLanguage();
beforeEach(() => setLanguage('cs'));
afterEach(() => { setLanguage(language); vi.restoreAllMocks(); });

describe('naming a lineage by hand (K2.1)', () => {
    it('stores the name under the founder, changes no surname and tells so first', () => {
        const data = tree(line);
        const pv = previewOverride(data, { kind: 'name', rodId: 'a' as RodId, name: `  ${NAME} ` });
        expect(pv.patch!.lineageOverrides).toEqual({ names: { a: NAME } });
        expect(lineagePreviewTexts(pv.lines, data, p => p.firstName)).toEqual([`Rod se bude jmenovat ${NAME}.`, 'Příjmení osob zůstanou, jak jsou zapsaná.']);
        const next = withLineagePatch(data, pv.patch!);
        expect(next.persons).toEqual(data.persons);
        expect(rodWith(next, 'd')).toMatchObject({ name: NAME, autoName: 'Bobrník', namedBy: 'a' });
    });

    it('back to the automatic one, by the button or by picking that surname', () => {
        const data = tree(line, { a: NAME });
        for (const c of [{ kind: 'revertName', rodId: 'a' as RodId }, { kind: 'name', rodId: 'a' as RodId, name: 'Bobrník' }] as LineageChange[]) {
            const pv = previewOverride(data, c);
            expect(pv.patch!.lineageOverrides).toBeUndefined();
            expect(pv.lines[0]).toEqual({ kind: 'named', label: 'Bobrník', auto: true });
        }
    });

    it('the name it has, or none, changes nothing', () => {
        for (const name of ['Bobrník', '   ']) {
            expect(previewOverride(tree(line), { kind: 'name', rodId: 'a' as RodId, name })).toMatchObject({ patch: null, lines: [{ kind: 'noChange' }] });
        }
    });

    it('offers the members\' surnames with counts, a woman\'s form with the man\'s', () => {
        const idx = buildLineages(tree(line));
        expect(rodSurnames(idx, rods(idx)[0])).toEqual([{ surname: 'Bobrník', count: 5 }]);
        const mixed = buildLineages(tree({ ...line, e: ['Spytihněv', 'Čmelda', 'b'] }));
        expect(rodSurnames(mixed, rods(mixed)[0])).toEqual([{ surname: 'Bobrník', count: 4 }, { surname: 'Čmelda', count: 1 }]);
    });

    it('is one line of at most ROD_NAME_MAX whole characters', () => {
        expect(cleanRodName('Bobrníci\n\tz  Podhůří ')).toBe(NAME);
        for (const ch of ['👩‍👩‍👧', 'x\u0301', '漢', '🇨🇿', 'ř']) {
            for (let before = ROD_NAME_MAX - 2; before <= ROD_NAME_MAX + 1; before++) {
                const out = cleanRodName('x'.repeat(before) + ch.repeat(3));
                expect(graphemes(out).length).toBe(ROD_NAME_MAX);
                expect(graphemes(out).every(g => g === 'x' || g === ch)).toBe(true);
            }
        }
    });

    it('DataManager: one undo step and an entry in the change history', () => {
        const id = 'rod-name-tree' as TreeId;
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        const log = vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        Object.assign(DataManager as unknown as Record<string, unknown>, { data: tree(line), currentTreeId: id, viewMode: false, pendingBefore: null });
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(id);
        const patch = applyLineageChange(buildLineages(DataManager.getData()), { kind: 'name', rodId: 'a' as RodId, name: NAME })!;
        expect(DataManager.applyLineagePatch(patch, 'name', { action: 'lineage.name', text: NAME })).toBe(true);
        expect(rodWith(DataManager.getData(), 'd').name).toBe(NAME);
        expect(log).toHaveBeenCalledWith(id, 'lineage.name', NAME);
        DataManager.undo();
        expect(DataManager.getData().lineageOverrides).toBeUndefined();
    });

    it('DataManager: the founder deleted, the name stays with the largest line left', () => {
        const id = 'rod-name-tree' as TreeId;
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        Object.assign(DataManager as unknown as Record<string, unknown>, { data: tree(line, { a: NAME }), currentTreeId: id, viewMode: false, pendingBefore: null });
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(id);
        expect(DataManager.deletePerson(P('a'))).toBe(true);
        expect(DataManager.getData().lineageOverrides).toEqual({ names: { b: NAME } });
        expect(rodWith(DataManager.getData(), 'd').name).toBe(NAME);
        DataManager.undo();
        expect(DataManager.getData().lineageOverrides).toEqual({ names: { a: NAME } });
    });
});

describe('which lineage a name belongs to (K2.2)', () => {
    it('stays when an older ancestor is added, of the same surname or another', () => {
        for (const last of ['Bobrník', 'Kudlibal']) {
            const data = tree({ z: ['Vratislav', last, undefined, '1670'], ...line, a: ['Hostivít', 'Bobrník', 'z', '1700'] }, { a: NAME });
            const r = rodWith(data, 'd');
            expect(r.id).toBe('z');
            expect(r).toMatchObject({ name: NAME, namedBy: 'a' });
        }
    });

    it('does not pass to a lineage of another name its line was joined to; it comes back when they part', () => {
        const others: Record<string, Row> = { k: ['Vratislav', 'Kudlibal', undefined, '1650'] };
        for (let i = 0; i < 8; i++) others[`k${i}`] = ['Slavomír', 'Kudlibal', 'k', String(1680 + i)];
        const joined = tree({ ...others, ...line, a: ['Hostivít', 'Bobrník', 'k', '1700'] }, { a: NAME });
        expect(rodWith(joined, 'a')).toMatchObject({ id: 'k', name: 'Kudlibal', namedBy: null });
        expect(joined.lineageOverrides).toEqual({ names: { a: NAME } });
        const parted = change(joined, { kind: 'split', personId: P('a') });
        expect(rodWith(parted, 'd').name).toBe(NAME);
        expect(rodWith(parted, 'k').name).toBe('Kudlibal');
    });

    it('a line split off does not take the name along, and naming it leaves the other\'s', () => {
        const parted = change(tree(line, { a: NAME }), { kind: 'split', personId: P('b') });
        expect(rodWith(parted, 'a').name).toBe(NAME);
        expect(rodWith(parted, 'd')).toMatchObject({ name: 'Bobrník', namedBy: null });
        const both = change(parted, { kind: 'name', rodId: 'b' as RodId, name: 'Bobrníci od potoka' });
        expect(both.lineageOverrides!.names).toEqual({ a: NAME, b: 'Bobrníci od potoka' });
        // Joined again: the name of the larger line, the whole one.
        const { founders: _f, ...rest } = both.lineageOverrides!;
        expect(rodWith({ ...both, lineageOverrides: rest }, 'd').name).toBe(NAME);
    });

    it('a new founder set by hand takes the name along', () => {
        const next = change(tree(line, { a: NAME }), { kind: 'founder', personId: P('b') });
        expect(next.lineageOverrides!.names).toEqual({ b: NAME });
        expect(rodWith(next, 'd').name).toBe(NAME);
    });

    it('a name of a person no longer in the tree is dropped', () => {
        expect(rodWith(tree(line, { gone: NAME }), 'd').name).toBe('Bobrník');
    });
});

describe('the name through files, shares and the research (K2.3)', () => {
    const named = (): StromData => tree(line, { a: NAME });
    const nameIn = (d: StromData): string[] => rods(buildLineages(d)).map(r => r.name);
    const research = { research: {} } as Parameters<typeof exportToGedcom>[2];

    it('a tree without one writes nothing and keeps its fingerprint: nothing to send after an update', () => {
        const data = tree(line);
        expect(exportToGedcom(data, 'X').content).not.toContain('_STROM_LINE_NAME');
        expect(contentFingerprint({ ...data, lineageOverrides: {} })).toBe(contentFingerprint(data));
        expect(diffOther(data, structuredClone(data))?.lineage).toBeUndefined();
        expect(contentFingerprint(named())).not.toBe(contentFingerprint(data));
    });

    it('GEDCOM there and back, a name cut over lines whole again', () => {
        for (const name of [NAME, `漢 ${'👩‍👩‍👧'.repeat(50)} e\u0301@ ř`]) {
            const ged = exportToGedcom(tree(line, { a: name }), 'X').content;
            expect(ged).toMatch(/\n1 _STROM_LINE_NAMES Y\r?\n/);
            expect(nameIn(convertToStrom(parseGedcom(ged)).data)).toEqual([cleanRodName(name)]);
        }
        for (let pad = 0; pad < ROD_NAME_MAX; pad++) {
            const name = 'x'.repeat(pad) + '👩‍👩‍👧'.repeat(ROD_NAME_MAX - pad);
            expect(nameIn(convertToStrom(parseGedcom(exportToGedcom(tree(line, { a: name }), 'X').content)).data)).toEqual([name]);
        }
    });

    it('an older research returns the corrections without the names: the tree keeps its own', () => {
        const old = convertToStrom(parseGedcom(exportToGedcom(tree(line), 'X', research).content.replace(/1 _STROM_LINE_NAMES Y\r?\n/, ''))).data;
        // Read back the people have new ids: the tree's own, to compare with.
        const a = Object.values(old.persons).find(p => p.firstName === 'Hostivít')!.id;
        const here = { ...old, lineageOverrides: { names: { [a]: NAME } } };
        expect(old.lineageOverrides).toEqual({});
        expect(nameIn(keepLineageOverrides(old, here))).toEqual([NAME]);
        // Without any mark as well.
        const { lineageOverrides: _o, ...silent } = old;
        expect(nameIn(keepLineageOverrides(silent as StromData, here))).toEqual([NAME]);
        // A research that knows the names: its word is the truth, "none" included.
        const says = convertToStrom(parseGedcom(exportToGedcom(tree(line), 'X', research).content)).data;
        expect(says.lineageOverrides).toEqual({ names: {} });
        expect(keepLineageOverrides(says, here)).toBe(says);
    });

    it('What will be sent: a row with the name, app-only until the research says `lineage.names`', () => {
        const other = diffOther(tree(line), named())!;
        expect(other.lineage).toEqual({ count: 1, items: [{ personId: 'a', name: 'Hostivít Bobrník', now: null, lineName: NAME }] });
        expect(sentOtherRows(other)).toContainEqual(expect.objectContaining({ type: 'lineage', appOnly: true }));
        const reads = new Set(RESEARCH_UNREAD_KINDS);
        reads.delete('lineage');
        expect(sentOtherRows(other, reads)).toContainEqual(expect.objectContaining({ appOnly: true }));
        reads.delete('lineNames');
        expect(sentOtherRows(other, reads)[0]).not.toHaveProperty('appOnly');
    });

    it('a packet of changes brings it and takes it back', () => {
        const meta = {} as ChangePacketMeta;
        const there = applyChangePacket(tree(line), buildChangePacket(tree(line), named(), meta));
        expect(there.lineageOverrides).toEqual({ names: { a: NAME } });
        const back = applyChangePacket(named(), buildChangePacket(named(), tree(line), meta));
        expect(nameIn(back)).toEqual(['Bobrník']);
    });

    it('a part of the tree without the founder keeps it', () => {
        expect(nameIn(extractSubtree(named(), new Set([P('b'), P('d'), P('e')])))).toEqual([NAME]);
    });

    it('an output that protects the living carries no name telling a surname only they have', () => {
        const rows: Record<string, Row> = { ...line, f: ['Dobroslav', 'Čmelda', 'd', '1990'] };
        const names = (name: string): unknown => applyLivingPrivacy(tree(rows, { a: name }), 'initials', 2026).lineageOverrides?.names;
        expect(names('Čmeldové')).toBeDefined();
        expect(names('Rod Čmelda')).toBeUndefined();
        expect(names(NAME)).toEqual({ a: NAME });
    });
});
