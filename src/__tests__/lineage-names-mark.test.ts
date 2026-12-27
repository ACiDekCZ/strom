/**
 * When the file for the research says "these are all the names of lineages" (`_STROM_LINE_NAMES`, spec 207): only from
 * a tree that has the word on them. The research takes a file with the mark and without a name for a name taken back,
 * so an app that has just learnt to read them would silently drop those given on another device. Invented names.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLineageChange, buildLineages, rodOf } from '../lineage.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { UndoManager } from '../undo.js';
import { AuditLogManager } from '../audit-log.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { keepLineageOverrides } from '../research-link.js';
import type { PersonId, StromData, TreeId } from '../types.js';

const NAME = 'Bobrníci z Podhůří';
const MARK = /\n1 _STROM_LINE_NAMES Y\r?\n/;
const TREE = 'tree_1700000000000_names' as TreeId;

/** The research's file: `mark` = one that keeps the names (to an app that reads them). */
const file = (mark: boolean, name = ''): string => [
    '0 HEAD', '1 SOUR STROM', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', '1 _STROM_LINES Y', ...(mark ? ['1 _STROM_LINE_NAMES Y'] : []),
    '0 @I1@ INDI', '1 NAME Hostivít /Bobrník/', '1 SEX M', '1 REFN P0001', ...(name ? [`1 _STROM_LINE_NAME ${name}`] : []), '1 FAMS @F1@',
    '0 @I2@ INDI', '1 NAME Bořivoj /Bobrník/', '1 SEX M', '1 REFN P0002', '1 FAMC @F1@',
    '0 @F1@ FAM', '1 HUSB @I1@', '1 CHIL @I2@', '0 TRLR', ''].join('\n');
const read = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
const sent = (d: StromData): string => exportToGedcom(d, 'X', { research: { id: 'r' } } as Parameters<typeof exportToGedcom>[2]).content;
const founder = (d: StromData): PersonId => Object.values(d.persons).find(p => p.firstName === 'Hostivít')!.id;
const names = (d: StromData): string[] => Object.values(d.lineageOverrides?.names ?? {});

describe('the file says of the names only what the tree knows', () => {
    it('loaded by an app that did not read them: nothing said, also after its update', () => {
        const d = read(file(false));
        expect(d.lineNamesKnown).toBeUndefined();
        expect(sent(d)).not.toMatch(MARK);
        // The bounds of the lineages are said as before.
        expect(sent(d)).toMatch(/\n1 _STROM_LINES Y/);
    });

    it('loaded from a file with the mark: "none" is said', () => {
        expect(sent(read(file(true)))).toMatch(MARK);
        const d = read(file(true, NAME));
        expect(names(d)).toEqual([NAME]);
        expect(sent(d)).toMatch(MARK);
        expect(sent(d)).toContain(`1 _STROM_LINE_NAME ${NAME}`);
    });

    it('a version without the mark takes the word from nobody', () => {
        const known = { ...read(file(true, NAME)), lineageOverrides: {} };
        const next = keepLineageOverrides(read(file(false)), known);
        expect(next.lineNamesKnown).toBe(true);
        expect(keepLineageOverrides(read(file(false)), read(file(false))).lineNamesKnown).toBeUndefined();
    });

    it('a plain export carries the mark only with a name', () => {
        expect(exportToGedcom(read(file(true)), 'X').content).not.toMatch(MARK);
        expect(exportToGedcom(read(file(true, NAME)), 'X').content).toMatch(MARK);
    });
});

describe('in the open tree', () => {
    const now = (): StromData => DataManager.getData();
    const change = (name: string | null): void => {
        const index = buildLineages(now());
        const rodId = rodOf(index, founder(now()))!;
        DataManager.applyLineagePatch(applyLineageChange(index, name ? { kind: 'name', rodId, name } : { kind: 'revertName', rodId })!, 'name');
    };
    const open = (d: StromData): void => { (DataManager as unknown as { data: StromData }).data = d; };

    beforeEach(() => {
        vi.stubGlobal('window', new EventTarget());
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => { });
        vi.spyOn(TreeManager, 'getActiveTreeId').mockReturnValue(TREE);
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => { });
        Object.assign(DataManager as unknown as Record<string, unknown>, { currentTreeId: TREE, viewMode: false });
        UndoManager.setActiveTree(TREE);
        UndoManager.clear();
        open(read(file(false)));
    });
    afterEach(() => {
        UndoManager.clear();
        Object.assign(DataManager as unknown as Record<string, unknown>, { currentTreeId: null });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it('a name given, then taken back: both are said', () => {
        change(NAME);
        expect(sent(now())).toContain(`1 _STROM_LINE_NAME ${NAME}`);
        change(null);
        expect(names(now())).toEqual([]);
        expect(sent(now())).toMatch(MARK);
    });

    it('given and undone before it went: the tree knows no more than before', () => {
        change(NAME);
        DataManager.undo();
        expect(sent(now())).not.toMatch(MARK);
        DataManager.redo();
        expect(sent(now())).toMatch(MARK);
    });

    it('undone after it went: taken back in the research too', () => {
        change(NAME);
        DataManager.noteLineNamesSent(TREE, now());
        DataManager.undo();
        expect(names(now())).toEqual([]);
        expect(sent(now())).toMatch(MARK);
    });

    it('other changes sent, and a correction of the bounds, say nothing of the names', () => {
        const index = buildLineages(now());
        const son = Object.values(now().persons).find(p => p.firstName === 'Bořivoj')!.id;
        DataManager.applyLineagePatch(applyLineageChange(index, { kind: 'split', personId: son })!, 'split');
        DataManager.noteLineNamesSent(TREE, now());
        expect(sent(now())).toMatch(/_STROM_LINE FOUNDER/);
        expect(sent(now())).not.toMatch(MARK);
    });

    it('back before the version that brought the names: nothing said again', () => {
        DataManager.loadStromData(read(file(true, NAME)), { researchVersion: true });
        expect(sent(now())).toMatch(MARK);
        DataManager.noteLineNamesSent(TREE, now());
        DataManager.undo();
        expect(names(now())).toEqual([]);
        expect(sent(now())).not.toMatch(MARK);
    });

    it('the named founder deleted: the name is taken back with them', () => {
        open({ ...read(file(false)) });
        const id = founder(now());
        now().lineageOverrides = { names: { [id]: NAME } };
        DataManager.deletePerson(id);
        expect(now().lineNamesKnown).toBe(true);
    });
});
