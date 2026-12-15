/**
 * K077: the tree's state (the default person and view, the last focus) and a
 * person's settings (the lock) stay when a version of the research is loaded
 * over the tree — by hand (applyResearch) or followed live: both put the
 * version over the tree through keepTreeOwn, stabilizeIds and carryOverMedia.
 * And every field of StromData is named in STROM_DATA_FIELDS, every field of
 * the tree's own survives such a load. Invented family (the Lhoták family) only.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { carryOverMedia, stabilizeIds } from '../research-link.js';
import { keepTreeOwn } from '../research-keep.js';
import { keepTreeState, copyTreeState, STROM_DATA_FIELDS, TREE_STATE_KEYS, PERSON_STATE_KEYS } from '../tree-state.js';
import { startupPerson } from '../default-person.js';
import { migrateData } from '../data.js';
import { LAST_FOCUSED } from '../model-values.js';
import type { PersonId, StromData } from '../types.js';
import { STROM_DATA_VERSION } from '../version.js';

const PEOPLE = [
    '0 @I1@ INDI', '1 NAME Jan /Lhoták/', '1 SEX M', '1 REFN P0001', '1 FAMS @F1@',
    '0 @I2@ INDI', '1 NAME Marie /Lhotáková/', '1 SEX F', '1 REFN P0002', '1 FAMS @F1@',
    '0 @I3@ INDI', '1 NAME Vojtěch /Lhoták/', '1 SEX M', '1 REFN P0003', '1 FAMC @F1@',
];
const FAM = ['0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@'];
const GED = (people: string[] = PEOPLE, fam: string[] = FAM) =>
    ['0 HEAD', '1 SOUR STROM_RESEARCH', '1 CHAR UTF-8', ...people, ...fam, '0 TRLR'].join('\n');
/** The research's version without Vojtěch. */
const GED_WITHOUT_VOJTECH = GED(PEOPLE.slice(0, 10), FAM.slice(0, 3));

const load = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
/** A research's version over the tree as every load puts it (applyResearch, following live). */
const asLoaded = (next: StromData, previous: StromData): StromData =>
    carryOverMedia(stabilizeIds(keepTreeOwn(next, previous, null, false), previous), previous).data;
const idOf = (data: StromData, firstName: string): PersonId =>
    (Object.keys(data.persons) as PersonId[]).find(id => data.persons[id].firstName === firstName)!;
/** The research's version as it comes back after a send of `tree` (its own ids). */
const roundTrip = (tree: StromData): StromData => load(exportToGedcom(tree, 'Lhotákovi', { research: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77' } }).content);

describe('K077: the default person and view through a research load', () => {
    const tree = (): StromData => {
        const d = load(GED());
        d.defaultPersonId = idOf(d, 'Vojtěch');
        d.defaultView = 'last';
        return d;
    };

    it('a specific person and the view last used stay: the tree opens on that person', () => {
        const previous = tree();
        const out = asLoaded(load(GED()), previous);
        expect(out.defaultPersonId).toBe(idOf(previous, 'Vojtěch'));
        expect(out.defaultView).toBe('last');
        expect(startupPerson(out)).toEqual({ id: idOf(previous, 'Vojtěch'), reason: 'specific' });
    });

    it('the family view (no default view) stays the family view', () => {
        const previous = tree();
        delete previous.defaultView;
        const out = asLoaded(load(GED()), previous);
        expect(out.defaultPersonId).toBe(idOf(previous, 'Vojtěch'));
        expect(out.defaultView).toBeUndefined();
    });

    it('"last viewed": the last focus and its depths stay, the tree opens where it was left', () => {
        const previous = load(GED());
        previous.defaultPersonId = LAST_FOCUSED;
        previous.lastFocusPersonId = idOf(previous, 'Marie');
        previous.lastFocusDepthUp = 3;
        previous.lastFocusDepthDown = 1;
        const out = asLoaded(load(GED()), previous);
        expect(out.defaultPersonId).toBe(LAST_FOCUSED);
        expect([out.lastFocusPersonId, out.lastFocusDepthUp, out.lastFocusDepthDown]).toEqual([idOf(previous, 'Marie'), 3, 1]);
        expect(startupPerson(out)).toEqual({ id: idOf(previous, 'Marie'), reason: 'last' });
    });

    it('the version as the research gives back what was sent keeps them too', () => {
        const previous = tree();
        const out = asLoaded(roundTrip(previous), previous);
        expect(out.defaultPersonId).toBe(idOf(previous, 'Vojtěch'));
        expect(out.defaultView).toBe('last');
    });

    it('the person set is not in the new version: the first person, no error', () => {
        const previous = tree();
        previous.lastFocusPersonId = idOf(previous, 'Vojtěch');
        const out = asLoaded(load(GED_WITHOUT_VOJTECH), previous);
        expect(out.defaultPersonId).toBeUndefined();
        expect(out.lastFocusPersonId).toBeUndefined();
        expect(out.defaultView).toBe('last');
        expect(startupPerson(out)?.reason).toBe('first');
    });

    it('"last viewed" whose person is gone: kept as the setting, the tree opens on its first person', () => {
        const previous = load(GED());
        previous.defaultPersonId = LAST_FOCUSED;
        previous.lastFocusPersonId = idOf(previous, 'Vojtěch');
        const out = asLoaded(load(GED_WITHOUT_VOJTECH), previous);
        expect(out.defaultPersonId).toBe(LAST_FOCUSED);
        expect(out.lastFocusPersonId).toBeUndefined();
        expect(startupPerson(out)?.reason).toBe('first');
    });

    it('a new tree from the research (nothing before it): as the version is, the first person', () => {
        const out = load(GED());
        expect(TREE_STATE_KEYS.map(k => out[k])).toEqual(TREE_STATE_KEYS.map(() => undefined));
        expect(startupPerson(out)?.reason).toBe('first');
    });

    it('a tree that set nothing: the version itself, nothing added', () => {
        const next = stabilizeIds(load(GED()), load(GED()));
        expect(keepTreeState(next, load(GED()))).toBe(next);
    });

    it('neither input is changed', () => {
        const previous = tree();
        const next = stabilizeIds(load(GED()), previous);
        const before = JSON.stringify(next);
        keepTreeState(next, previous);
        expect(JSON.stringify(next)).toBe(before);
        expect(previous.defaultView).toBe('last');
    });
});

describe('a person\'s settings through a research load', () => {
    it('a locked person stays locked (by hand and as sent and given back); a person gone takes nothing', () => {
        const previous = load(GED());
        previous.persons[idOf(previous, 'Jan')].isLocked = true;
        for (const next of [load(GED()), roundTrip(previous)]) {
            const out = asLoaded(next, previous);
            expect(out.persons[idOf(previous, 'Jan')].isLocked).toBe(true);
            expect(out.persons[idOf(previous, 'Marie')].isLocked).toBeUndefined();
        }
        previous.persons[idOf(previous, 'Vojtěch')].isLocked = true;
        const out = asLoaded(load(GED_WITHOUT_VOJTECH), previous);
        expect(Object.values(out.persons).filter(p => p.isLocked).map(p => p.firstName)).toEqual(['Jan']);
    });

    it('PERSON_STATE_KEYS are all the person fields of the kind', () => {
        expect([...PERSON_STATE_KEYS]).toEqual(['isLocked']);
    });
});

describe('copyTreeState (a satellite window\'s edit, a merge into the tree)', () => {
    it('takes the state as it is, a key the source lacks is removed', () => {
        const into = load(GED());
        into.defaultPersonId = idOf(into, 'Jan');
        into.lastFocusDepthUp = 4;
        const from = load(GED());
        from.defaultView = 'last';
        from.lastFocusPersonId = idOf(from, 'Marie');
        copyTreeState(into, from);
        expect(TREE_STATE_KEYS.map(k => into[k])).toEqual([idOf(from, 'Marie'), undefined, undefined, undefined, 'last']);
        expect('defaultPersonId' in into).toBe(false);
    });
});

describe('every field of StromData is named, the tree\'s own ones survive a research load', () => {
    /** The fields of `interface StromData` in src/types.ts, read from the source. */
    const declared = (): string[] => {
        const src = readFileSync(fileURLToPath(new URL('../types.ts', import.meta.url)), 'utf8');
        const start = src.indexOf('export interface StromData {');
        const body = src.slice(start, src.indexOf('\n}', start));
        return [...body.matchAll(/^ {4}(\w+)\??:/gm)].map(m => m[1]);
    };

    it('STROM_DATA_FIELDS names each field of StromData, nothing else (a new field: say what a research load does with it)', () => {
        expect(Object.keys(STROM_DATA_FIELDS).sort()).toEqual(declared().sort());
    });

    it('the tree-state fields are TREE_STATE_KEYS', () => {
        const state = Object.entries(STROM_DATA_FIELDS).filter(([, kind]) => kind === 'treeState').map(([k]) => k);
        expect(state.sort()).toEqual([...TREE_STATE_KEYS].sort());
    });

    /** A value of each field of the tree's own, for the tree below (Jan, Marie, Vojtěch). */
    const SAMPLES: Record<string, (d: StromData) => unknown> = {
        defaultPersonId: d => idOf(d, 'Marie'),
        defaultView: () => 'last',
        lastFocusPersonId: d => idOf(d, 'Vojtěch'),
        lastFocusDepthUp: () => 3,
        lastFocusDepthDown: () => 2,
        placeAliases: () => ({ 'lhota': ['Lhotta'] }),
        placesMissed: () => ({ 'zadni lhota': { at: '2026-12-01', q: ['Zadní Lhota'] } }),
        surnameVariants: () => [['Lhoták', 'Lhotak']],
        surnameRejections: () => [{ forms: ['Lhoták', 'Lhota'], id: 'sg-1', at: '2026-12-01T10:00:00.000Z' }],
        qualityDismissed: d => [{ kind: 'birthAfterDeath', persons: [idOf(d, 'Jan')], at: '2026-12-01T10:00:00.000Z' }],
        lineageOverrides: d => ({ founders: [idOf(d, 'Jan')] }),
        tableViews: () => [{ id: 'v1', name: 'Narození', rowType: 'persons', columns: [{ id: 'name' }], pinned: 1, collapsedGroups: [],
            coverageRow: false, filter: { op: 'and', items: [] }, sort: [], updated: '2026-12-01T10:00:00.000Z' }],
        tableViewsDeleted: () => [{ id: 'v0', at: '2026-12-01T10:00:00.000Z' }],
        personLists: d => [{ id: 'l1', name: 'Lhotákovi', dynamic: false, personIds: [idOf(d, 'Jan')], sort: 'manual', updated: '2026-12-01T10:00:00.000Z' }],
        personListsDropped: () => ['added30'],
        personListsDeleted: () => [{ id: 'l0', at: '2026-12-01T10:00:00.000Z' }],
        imports: () => [{ id: 'G1', program: 'Gramps', at: '2026-11-01T10:00:00.000Z', file: 'lhotakovi.ged' }],
        houses: () => ({ 'lhota|cp:12': { name: 'U Lhotáků' } }),
    };

    it('each field of the tree\'s own or of its state has a sample here (a new one: add it)', () => {
        const own = Object.entries(STROM_DATA_FIELDS).filter(([, kind]) => kind === 'treeOwn' || kind === 'treeState').map(([k]) => k);
        expect(own.filter(k => !SAMPLES[k])).toEqual([]);
    });

    for (const [field, sample] of Object.entries(SAMPLES)) {
        it(`${field}: survives a version without it and the version as sent and given back`, () => {
            const raw = load(GED());
            (raw as unknown as Record<string, unknown>)[field] = sample(raw);
            const previous = migrateData({ ...raw, version: STROM_DATA_VERSION });
            const value = (previous as unknown as Record<string, unknown>)[field];
            expect(value, 'the sample is a valid value').toBeDefined();
            for (const next of [load(GED()), roundTrip(previous)]) {
                expect((asLoaded(next, previous) as unknown as Record<string, unknown>)[field]).toEqual(value);
            }
        });
    }
});
