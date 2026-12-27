/**
 * Guard against silently dropping a field.
 *
 * Every path where data is copied rather than passed wholesale is a place a
 * field can vanish without a word:
 *   - migrateData() — every load goes through it (tree switch, app restart,
 *     import, opening a shared file),
 *   - DataManager.updatePerson() — every edit from the person modal,
 *   - executeMerge() — merging two trees builds the result by hand,
 *   - extractSubtree() — split / "tree from current view" extracts by hand.
 *
 * That has already cost users data three times: Person.refn/question were
 * invisible again the moment the modal was reopened, StromData.places threw
 * away every coordinate a person had looked up (hotfix 1.10.1), and merge
 * dropped places AND surnameVariants of both trees.
 *
 * The fixtures below are typed `Required<...>`, so TypeScript refuses to compile
 * this file the moment a new field appears on StromData or Person. Filling it in
 * then makes the test fail until the field is actually carried through. That is
 * the point: you cannot add a field and forget.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { DataManager, migrateData } from '../data.js';
import { validateJsonImport } from '../merge/validation.js';
import { validateTreeData } from '../validation.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { executeMerge } from '../merge/executor.js';
import { MergeState } from '../merge/types.js';
import { StorageManager } from '../storage.js';
import { extractSubtree } from '../subtree.js';
import { decomposeIntoFamilies, seedIdsFor } from '../split-families.js';
import {
    StromData, Person, Partnership, PersonId, PartnershipId, TreeId,
} from '../types.js';
import { toPersonId, toPartnershipId } from '../ids.js';
import { LAST_FOCUSED } from '../model-values.js';
import { STROM_DATA_VERSION } from '../version.js';

const ALICE = toPersonId('p_alice');
const BOB = toPersonId('p_bob');
const UNION = toPartnershipId('u_alice_bob');

function person(id: PersonId, firstName: string): Person {
    return {
        id, firstName, lastName: 'Novak', gender: 'female',
        titleBefore: 'Ing.', titleAfter: 'ml.', marriedSurname: 'Dvořáková',
        isPlaceholder: false, partnerships: [UNION], parentIds: [], childIds: [],
        // extractSubtree prunes coordinates to used places and sources to live
        // citations, so the fixture must actually use both ('kolin', 's1').
        birthPlace: 'Kolín',
        sourceIds: ['s1'],
        birthSourceIds: ['s1'],
        deathSourceIds: ['s1'],
    };
}

function partnership(): Partnership {
    return { id: UNION, person1Id: BOB, person2Id: ALICE, childIds: [], status: 'married' };
}

/**
 * Every field of StromData with a value distinguishable from the default —
 * shared by the migrate, merge and split guards below. `Required` is what
 * makes this a guard: a new StromData field breaks the build here first.
 */
function fullTree(): Required<StromData> {
    return {
        version: STROM_DATA_VERSION,
        persons: {
            // Alice holds the full page the source excerpt was cut from.
            [ALICE]: { ...person(ALICE, 'Alice'), importId: 'I1', importedValues: { firstName: { from: 'I1', value: 'Alice' } }, addedAt: '2026-11-01T08:30:00.000Z',
            // Her portrait cut from that page, turned and straightened (spec 107, data v23).
            photo: 'data:image/jpeg;base64,AA==', photoSource: { attachmentId: 'att1', region: { x: 0.2, y: 0.1, w: 0.3, h: 0.3 }, quarterTurns: 1, angle: 3.5 },
            // One census of both (spec 085, data v20; its main citation, spec 095, v21): the share, a role of one's own, a godparent's own
            // record of a part at a baptism, a participant once rejected as Bob.
            events: [
                { id: 'ev_census_a', type: 'census', date: '1921-02-15', place: 'Kolín', age: '38', sourceIds: ['s1'], citationMain: { sourceIds: 's1' }, shareId: 'SH7K2QX' },
                { id: 'ev_god_a', type: 'godparent', date: '1909-03-14', roleAt: { role: 'godparent', personId: BOB, eventType: 'baptism', eventId: 'ev_bapt_b' } },
                { id: 'ev_wit_a', type: 'weddingWitness', roleAt: { role: 'witness', partnershipId: UNION, eventType: 'marriage', eventId: 'marriage' } },
                { id: 'ev_bapt_a', type: 'baptism', participants: [{ id: 'pt1', role: 'godparent', name: 'Bob Novak', linkRejected: [BOB] }] },
            ] },
            [BOB]: { ...person(BOB, 'Bob'), events: [
                { id: 'ev_census_b', type: 'census', date: '1921-02-15', place: 'Kolín', age: '42', sourceIds: ['s1'], citationMain: { sourceIds: 's1' }, shareId: 'SH7K2QX', shareRole: 'lodger' },
                { id: 'ev_bapt_b', type: 'baptism', date: '1909-03-14' },
            ] },
        },
        // The tree's files (data v24, spec 102): Alice's page, a document of the source too.
        media: {
            att1: {
                id: 'att1', name: 'page-57.jpg', mimeType: 'image/jpeg',
                dataUrl: 'data:image/jpeg;base64,AA==', sizeBytes: 1,
                original: { sha256: 'b'.repeat(64), name: 'page-57.tif', mimeType: 'image/tiff', bytes: 148_000_000, orientation: 6 },
                title: 'Page 57', kind: 'record', addedAt: '2026-11-01T08:31:00.000Z',
                places: [{ personId: ALICE }, { sourceId: 's1' }],
            },
        },
        // The couple's photo (spec 107, data v23).
        partnerships: { [UNION]: { ...partnership(), importId: 'I1', photo: 'data:image/png;base64,iVBORw0KGgo=', photoOriginalName: 'wedding.png', photoDate: '1924-06-14' } },
        sources: {
            s1: {
                id: 's1', title: 'Parish register, Kolín', quality: 3,
                transcript: 'Jan, syn Josefa', recordDate: '1865-03-12', refn: 'S0042', events: ['BIRT', 'CHR'],
                excerpts: [{
                    id: 'exc1', dataUrl: 'data:image/jpeg;base64,AA==', width: 10, height: 4,
                    sizeBytes: 1, fromAttachmentId: 'att1', region: { x: 0.1, y: 0.2, w: 0.5, h: 0.1 },
                    pageUrl: 'https://archive.example/page/57', caption: 'left page',
                    originalSha: 'b'.repeat(64),
                }],
            },
        },
        places: {
            'kolin': { lat: 50.0281, lon: 15.2003, label: 'Kolín, Česko', byTown: 'Kolín', townChoices: 2,
                origin: 'hand', at: '2026-11-02', keptAt: 'abc123' },
        },
        placeRecords: {
            L0012: {
                id: 'L0012', names: [{ name: 'Kolín' }, { name: 'Kolin', lang: 'de', to: 1945 }],
                coords: { lat: 50.0281, lon: 15.2003 }, jurisdictions: [{ kind: 'parish', name: 'Kolín', from: 1784 }],
                by: 'research', at: '2026-11-01', why: 'Parish of the baptisms.', source: { title: 'Register', url: 'https://example.org/r' },
                verified: '2026-11-01',
            },
        },
        placeRefs: { kolin: 'L0012' },
        placeAliases: { kolin: ['Kolin a. E.'] },
        placesMissed: { lhotka: { at: '2026-12-01', q: ['Lhotka u Jinova'] } },
        surnameVariants: [['Fíšek', 'Fyšek', 'Fischek']],
        surnameRejections: [{ forms: ['Lhoták', 'Lhota'], id: 'sg_lhotak_lhota', at: '2026-10-20T10:00:00.000Z' }],
        qualityDismissed: [{ kind: 'possibleDuplicate', persons: [ALICE, BOB].sort(), at: '2026-10-21T09:00:00.000Z', sync: 'sent' }],
        healthReports: [{
            id: 'hr-1', at: '2026-11-28T10:00:00.000Z', scope: { kind: 'tree' }, ai: [], persons: 2,
            errors: { errors: 0, warnings: 1, traces: 0 }, sources: [{ id: 'errors', state: 'found', count: 1 }], steps: [],
        }],
        lineageOverrides: { founders: [BOB], notCarriers: [ALICE] },
        lineNamesKnown: true,
        tableViews: [{
            id: 'tv-1', name: 'Births 1840–1870', rowType: 'persons', columns: [{ id: 'name', width: 240 }, { id: 'bDate' }], pinned: 1,
            collapsedGroups: ['birth'], coverageRow: false, filter: { op: 'and', items: [{ chip: 'deceased' }] },
            sort: [{ col: 'bDate', dir: -1 }], unions: { collapsed: true, except: [ALICE] },
            scope: { listId: 'pl-1' }, group: { by: 'rod', collapsed: ['r1'] }, updated: '2026-11-10T09:00:00.000Z',
        }],
        // Lists of people (spec 084, data v22): a fixed checklist with its rule of origin, the ready-made one deleted.
        personLists: [{
            id: 'pl-1', name: 'Archive request', dynamic: false, rule: { kind: 'ancestors', personId: ALICE, generations: 3, personName: 'Alice' },
            personIds: [ALICE], removed: [BOB], sort: 'manual', checklist: true, done: [ALICE], updated: '2026-11-12T10:00:00.000Z',
        }],
        personListsDropped: ['added30'],
        // Lists and views deleted here, until the research gives the deletion back (spec 168 U3, data v29).
        personListsDeleted: [{ id: 'pl-gone', at: '2026-12-01T10:00:00.000Z' }],
        tableViewsDeleted: [{ id: 'tv-gone', at: '2026-12-02T10:00:00.000Z' }],
        // What a GEDCOM file just read said of the app's records: never stored (TRANSIENT).
        appRecordsIn: { lists: true, views: true },
        researchAsOf: '2026-09-20',
        researchDirections: {
            complete: true,
            lines: [{ id: 'G0001', name: 'Line one', kind: 'ancestors', focus: 'P0001', state: 'active' }],
            branches: [{ id: 'B-P0004', person: 'P0004', via: { person: 'P0002', rel: 'sibling' }, nearest: 'G0001', mode: 'occasional' }],
        },
        imports: [{ id: 'I1', program: 'Rodokmenář 5', version: '5.2', fileDate: '12 MAR 2024', at: '2026-11-08', file: 'rodokmen.ged', encoding: 'windows-1250' }],
        // The merges into the tree (spec 134 §0.3, data v26): one partly undone, with its changes and prints.
        merges: [{
            id: 'mp-1', at: '2026-11-20T10:00:00.000Z',
            source: { kind: 'ged', label: 'rodokmen.ged', program: 'Rodokmenář 5', importId: 'I1', persons: 2 },
            target: { name: 'Tree', newTree: false },
            counts: { joined: 1, added: 1, skipped: 0, pending: 0, total: 2, fieldChanges: 1, fieldFills: 0, differencesKept: 0, alongside: 0, partnerships: 0, links: 1, sourcesJoined: 0 },
            state: 'partial', added: [BOB], joined: [[ALICE, 'I-1' as PersonId]],
            fields: [{ person: ALICE, field: 'birthPlace', before: '', after: 'Kolín' }],
            partnerships: [], sources: ['s1'], places: ['kolin'], media: [],
            edits: [{ in: 'persons', id: ALICE, key: 'birthPlace', after: 'Kolín' }],
            prints: { [BOB]: 'abc123' }, backupId: 'snap-1', sentToResearch: 'I0412',
            undone: [{ at: '2026-11-21T10:00:00.000Z', items: ['s:s1'] }],
        }],
        // What was said about houses (spec 030, data v27): a name and a house joined under its old number.
        houses: { 'kolin|12': { name: 'U Lípy', merged: ['kolin|7'] } },
        defaultPersonId: LAST_FOCUSED,
        defaultView: 'last',
        lastFocusPersonId: ALICE,
        lastFocusDepthUp: 3,
        lastFocusDepthDown: 4,
    };
}

/** Fields a load drops on purpose: set while a file is read and merged, never stored. */
const TRANSIENT: (keyof StromData)[] = ['appRecordsIn'];

describe('migrateData keeps every StromData field', () => {
    const full = fullTree();

    /**
     * `version` is deliberately not carried: the app re-stamps it on save, so a
     * load is where an old version number is meant to disappear.
     */
    const CARRIED = (Object.keys(full) as (keyof StromData)[]).filter(k => k !== 'version' && !TRANSIENT.includes(k));

    it('carries every field through a load', () => {
        const loaded = migrateData(structuredClone(full));
        // Field by field rather than one toEqual, so a failure names the field
        // that was dropped instead of printing the whole tree.
        for (const key of CARRIED) {
            expect({ [key]: loaded[key] }).toEqual({ [key]: full[key] });
        }
    });

    it('drops nothing and invents nothing', () => {
        const loaded = migrateData(structuredClone(full));
        expect(Object.keys(loaded).sort()).toEqual([...CARRIED].sort());
    });

    it('survives data that is missing everything optional', () => {
        const bare = { persons: {}, partnerships: {} };
        expect(migrateData(bare)).toEqual({ persons: {}, partnerships: {} });
    });

    it('turns junk into an empty tree rather than throwing', () => {
        expect(migrateData(null)).toEqual({ persons: {}, partnerships: {} });
        expect(migrateData('nonsense')).toEqual({ persons: {}, partnerships: {} });
        expect(migrateData(undefined)).toEqual({ persons: {}, partnerships: {} });
    });

    it('fills in a partnership status that predates the field', () => {
        const old = {
            persons: {},
            partnerships: { [UNION]: { id: UNION, person1Id: BOB, person2Id: ALICE, childIds: [] } },
        };
        expect(migrateData(old).partnerships[UNION].status).toBe('married');
    });
});


// ==================== validateJsonImport ====================

/**
 * Importing a JSON file is a COPY of that file: every field the file carried
 * must land in the tree, focus fields included (unlike merge, which starts a
 * fresh combined tree). This is the fourth place data was copied by hand and
 * quietly lost — validateJsonImport once rebuilt the tree from an ancient
 * whitelist (id/name/gender + birth/death only), throwing away photos, notes,
 * events, sources, attachments and every tree-level registry, corrupting even
 * the app's own export→import roundtrip. It now routes through migrateData;
 * this guard keeps it that way.
 */
describe('validateJsonImport keeps every StromData field', () => {
    const full = fullTree();

    // version is re-stamped on save, so an import is where an old version number
    // is meant to disappear; every other field is a faithful copy of the file.
    const CARRIED = (Object.keys(full) as (keyof StromData)[]).filter(k => k !== 'version' && !TRANSIENT.includes(k));

    it('carries every field through an import', () => {
        const result = validateJsonImport(JSON.stringify(full));
        expect(result.valid).toBe(true);
        expect(result.data).toBeDefined();
        // Field by field, so a failure names the one that was dropped.
        for (const key of CARRIED) {
            expect({ [key]: result.data![key] }).toEqual({ [key]: full[key] });
        }
    });

    it('drops nothing and invents nothing', () => {
        const result = validateJsonImport(JSON.stringify(full));
        expect(Object.keys(result.data!).sort()).toEqual([...CARRIED].sort());
    });
});

describe('validateJsonImport repairs dangling references it carries', () => {
    // A file whose links point at persons/partnerships that are not present.
    // migrateData carries them faithfully, so the import step must repair them,
    // or validateTreeData would reject the freshly imported tree.
    function treeWithDanglingRefs(): unknown {
        const ghost = toPersonId('p_ghost');
        const ghostUnion = toPartnershipId('u_ghost');
        return {
            version: STROM_DATA_VERSION,
            persons: {
                [ALICE]: {
                    ...person(ALICE, 'Alice'),
                    parentIds: [ghost],                 // dangling parent
                    childIds: [ghost],                  // dangling child
                    partnerships: [UNION, ghostUnion],  // dangling partnership
                    parentRelTypes: { [ghost]: 'adoptive' },
                    events: [{
                        id: 'e1', type: 'baptism',
                        participants: [
                            { role: 'godparent', personId: ghost },       // dangling link
                            { role: 'godparent', name: 'Written Name' },  // pure name, kept
                        ],
                    }],
                },
                [BOB]: person(BOB, 'Bob'),
            },
            partnerships: {
                [UNION]: partnership(),
                [ghostUnion]: { id: ghostUnion, person1Id: ALICE, person2Id: ghost, childIds: [ghost], status: 'married' },
            },
        };
    }

    it('drops every dangling ref and reports a warning for each', () => {
        const result = validateJsonImport(JSON.stringify(treeWithDanglingRefs()));
        expect(result.valid).toBe(true);
        const kinds = result.warnings.map(w => w.split(':')[0]);
        expect(kinds).toContain('invalidParentRef');
        expect(kinds).toContain('invalidChildRef');
        expect(kinds).toContain('invalidPartnershipRef');
        expect(kinds).toContain('invalidParticipantRef');
        expect(kinds).toContain('invalidPerson2Ref');
    });

    it('produces a tree validateTreeData accepts without orphan-ref errors', () => {
        const result = validateJsonImport(JSON.stringify(treeWithDanglingRefs()));
        const orphanTypes = new Set([
            'orphanedParentRef', 'orphanedChildRef', 'orphanedPartnershipRef',
            'orphanedParticipantRef', 'orphanedPartnerRef', 'orphanedPartnershipChildRef',
        ]);
        const orphans = validateTreeData(result.data!).issues.filter(i => orphanTypes.has(i.type));
        expect(orphans).toEqual([]);
        // The written participant name (no personId) is preserved.
        const alice = result.data!.persons[ALICE];
        expect(alice.events?.[0].participants?.some(p => p.name === 'Written Name')).toBe(true);
    });
});

// ==================== real fixture regression ====================

/**
 * The bug was found forensically on a real export: importing it dropped photos,
 * notes, life events, sources, places, surnameVariants and defaultPersonId.
 * This drives the real file through the actual import entry point and asserts
 * the rich content survives. The fixture is committed; skip gracefully if a
 * checkout somehow lacks it (matches the layout harness convention).
 */
describe('validateJsonImport on the real devel-demo fixture', () => {
    const path = join(process.cwd(), 'test', 'devel-demo.json');
    const maybe = existsSync(path) ? it : it.skip;

    maybe('carries the whole tree — photos, notes, events, registries', () => {
        const result = validateJsonImport(readFileSync(path, 'utf-8'));
        expect(result.valid).toBe(true);
        const data = result.data!;

        const withPhoto = Object.values(data.persons).filter(p => p.photo);
        expect(withPhoto.length).toBe(18);

        expect(data.defaultPersonId).toBe('pavel_dvorak');

        const josef = data.persons[toPersonId('josef_dvorak')];
        expect(josef).toBeDefined();
        expect(josef.notes && josef.notes.length).toBeGreaterThan(0);

        // At least one event carries participants (godparents / witnesses).
        const eventsWithParticipants = Object.values(data.persons)
            .flatMap(p => p.events ?? [])
            .filter(e => (e.participants ?? []).length > 0);
        expect(eventsWithParticipants.length).toBeGreaterThan(0);

        expect(Object.keys(data.sources ?? {}).length).toBeGreaterThan(0);
        expect(Object.keys(data.places ?? {}).length).toBeGreaterThan(0);
        expect((data.surnameVariants ?? []).length).toBeGreaterThan(0);

        // A clean real export must import without orphan-ref errors.
        const orphans = validateTreeData(data).issues.filter(i => i.type.startsWith('orphaned'));
        expect(orphans).toEqual([]);
    });
});


// ==================== updatePerson ====================

/**
 * Which Person fields `updatePerson` is responsible for. Everything a user can
 * change in the person modal belongs here.
 */
type EditedByUpdatePerson =
    | 'firstName' | 'lastName' | 'titleBefore' | 'titleAfter' | 'marriedSurname' | 'primaryName' | 'dismissedMarriedSuggestion' | 'gender' | 'nameVariants' | 'nameFormKinds'
    | 'birthDate' | 'birthPlace' | 'birthAddress' | 'deathDate' | 'deathPlace'
    | 'deathCause' | 'deathAge' | 'deathAddress'
    | 'notes' | 'refn' | 'question' | 'emails' | 'isDeceased' | 'isLocked' | 'photo' | 'photoSource' | 'story';

/**
 * Fields updatePerson deliberately does NOT touch, and who owns them instead.
 * Structural links are maintained by the relation APIs; the rest have their own
 * editors, which is why a plain field-copy would be wrong for them.
 */
type OwnedElsewhere =
    | 'id'                  // assigned once, never edited
    | 'isPlaceholder'       // derived: cleared when a real first name arrives
    | 'partnerships'        // createPartnership / removePartnership
    | 'parentIds'           // addParentChild / removeParentChild
    | 'childIds'            // addParentChild / removeParentChild
    | 'parentRelTypes'      // setParentRelType
    | 'events'              // addLifeEvent / updateLifeEvent / removeLifeEvent
    | 'sourceIds'           // citePerson / uncitePerson
    | 'birthSourceIds'      // citePerson / uncitePerson with the birth
    | 'deathSourceIds'      // citePerson / uncitePerson with the death
    | 'photoOriginalName'   // set with the photo itself (import / upload)
    | 'photoDate'           // GEDCOM import only (G8): the portrait's date from the file, dropped with a new photo
    | 'photoCropHeld'       // GEDCOM import only (spec 168 U3): a crop whose original is not here, dropped with a new photo or crop
    | 'refnType'            // GEDCOM import only; updatePerson drops it with a changed refn
    | 'research'            // written by Strom Research only (GEDCOM import), never edited
    | 'birthStatus'         // the research's status of the birth (GEDCOM import), never edited
    | 'birthAge'            // a Strom file's BIRT > AGE (GEDCOM import), kept for the way back, never edited
    | 'deathStatus'         // …and of the death
    | 'nameStatus'          // …and of the name (GEDCOM import, 066 K6.3), never edited
    | 'marriedNameStatus'   // …and of the name after marriage
    | 'gedcomDates'         // GEDCOM import only; a changed date simply has no entry
    | 'importId'            // GEDCOM import only (spec 066): the import the person came from
    | 'importedValues'      // GEDCOM import only: an edit ends the mark by changing the value
    | 'importedParents'     // GEDCOM import only: the parent links from the file
    | 'originalIds'         // GEDCOM import only (K3.2): the person's ids in the loaded files
    | 'gedcomExtra'         // GEDCOM import only (G8): another program's own tags, for "Back to {prog}"
    | 'alsoChildOf'         // GEDCOM import only (066): a second family that also lists the person as a child
    | 'marriedFirstName'    // GEDCOM import only (066): the married name's own given names; goes with the married surname
    | 'citationQuay'        // GEDCOM import only (spec 077): a citation's own QUAY; follows its list (merge, removal)
    | 'citationMain'        // setCitationMain (spec 095): the main citation of the birth / death; follows its list (merge, removal)
    | 'researchOrigins'     // written by Strom Research only (GEDCOM import), never edited
    | 'confirmed'           // confirmFact / unconfirmFact (spec 065); a changed value ends it by itself
    | 'researchVerify'      // written by Strom Research only (GEDCOM import, spec 065), never edited
    | 'addedAt'             // written when the person comes into the tree (spec 084 §8), never edited
    | 'changedAt'           // stamped by the DataManager on every edit of the person (spec 136 D4), never edited
    | 'marriageOrderManual'; // setMarriageOrder / clearMarriageOrder (spec 152), with the order of `partnerships`

/**
 * Compile-time proof that the two lists together cover Person exactly. Add a
 * field to Person and this stops compiling until it is classified — which is
 * the moment to ask "does updatePerson need to apply it?". Person.refn and
 * Person.question once slipped through and were invisible the moment the modal
 * was reopened.
 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;
type _PersonFieldsAreClassified = Expect<Equal<EditedByUpdatePerson | OwnedElsewhere, keyof Person>>;

const TREE = 'guard-test-tree' as TreeId;

function reset(): void {
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    const dm = DataManager as unknown as {
        data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null;
    };
    dm.data = { persons: {}, partnerships: {} };
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

describe('updatePerson applies every field it owns', () => {
    beforeEach(reset);

    /**
     * Every editable field, each with a value different from the default.
     *
     * isLocked is applied on its own below, not in this batch: locking takes
     * effect immediately and then blocks the rest of the same call, by design.
     * The UI only ever toggles it alone (context menu), never alongside edits.
     */
    const edits: Required<Pick<Person, EditedByUpdatePerson>> = {
        firstName: 'Marie',
        lastName: 'Nováková',
        titleBefore: 'MUDr.',
        titleAfter: 'st.',
        marriedSurname: 'Dvořáková',
        primaryName: 'birth',
        dismissedMarriedSuggestion: 'Nováková',
        gender: 'female',
        nameVariants: ['Fischek', 'u Kováře'],
        nameFormKinds: { 'u kováře': 'houseName' },
        birthDate: '1901-02-03',
        birthPlace: 'Kolín',
        birthAddress: 'čp. 13',
        deathDate: '1980-04-05',
        deathPlace: 'Beroun',
        deathCause: 'souchotiny',
        deathAge: '79 let',
        deathAddress: 'čp. 7',
        notes: 'Kept bees.',
        refn: 'box 12/1880',
        question: 'Who were her parents?',
        // The contact (data v26, spec 134 K0.10).
        emails: ['hromoslav@example.org', 'h.ozubec@example.org'],
        isDeceased: true,
        isLocked: true,
        photo: 'data:image/png;base64,iVBORw0KGgo=',
        // Saved with the portrait from the crop editor (spec 107); its original is the person's attachment (given below).
        photoSource: { attachmentId: 'att-src', region: { x: 0.1, y: 0, w: 0.5, h: 1 }, angle: -2.5, mirror: true },
        story: {
            kind: 'vypraveni',
            title: 'Včelařka z Kolína',
            status: 'draft',
            text: 'První odstavec.\n\nDruhý odstavec.',
            facts: ['BIRT 3 FEB 1901 [M-04]'],
            note: 'Není pramen.',
        },
    };

    const { isLocked: _lock, ...editable } = edits;

    /** A new person holding the image photoSource above names as its original. */
    function createWithOriginal(): Person {
        const created = DataManager.createPerson({ firstName: 'Jan', lastName: 'Novak', gender: 'male' });
        const att = DataManager.addAttachment(created.id, { name: 'studio.jpg', mimeType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=', sizeBytes: 8 })!;
        // The record under the id photoSource names (StromData.media is keyed by it).
        const media = DataManager.getData().media!;
        delete media[att.id];
        media['att-src'] = { ...att, id: 'att-src' };
        return created;
    }

    it('writes back every one of them', () => {
        const created = createWithOriginal();
        DataManager.updatePerson(created.id, editable);

        const saved = DataManager.getPerson(created.id);
        // Field by field, so a failure names the one that was dropped.
        for (const key of Object.keys(editable) as (keyof typeof editable)[]) {
            expect({ [key]: saved?.[key] }).toEqual({ [key]: editable[key] });
        }
    });

    it('applies the lock too, on its own', () => {
        const created = DataManager.createPerson({ firstName: 'Jan', lastName: 'Novak', gender: 'male' });
        DataManager.updatePerson(created.id, { isLocked: true });
        expect(DataManager.getPerson(created.id)?.isLocked).toBe(true);
    });

    it('survives a load with all of them intact', () => {
        const created = createWithOriginal();
        DataManager.updatePerson(created.id, editable);

        // The two whitelists in one go: edited, then carried through a load.
        const reloaded = migrateData(structuredClone(DataManager.getData()));
        expect(reloaded.persons[created.id]).toEqual(DataManager.getPerson(created.id));
    });

    it('a new photo drops the date the old one came with from a file; other edits keep it', () => {
        const created = DataManager.createPerson({ firstName: 'Jan', lastName: 'Novak', gender: 'male' });
        const p = DataManager.getData().persons[created.id];
        p.photo = 'data:image/png;base64,AAAA';
        p.photoDate = '24 JUL 2007';
        DataManager.updatePerson(created.id, { notes: 'Kept bees.', photo: 'data:image/png;base64,AAAA' });
        expect(DataManager.getPerson(created.id)?.photoDate).toBe('24 JUL 2007');
        DataManager.updatePerson(created.id, { photo: 'data:image/png;base64,BBBB' });
        expect(DataManager.getPerson(created.id)?.photoDate).toBeUndefined();
    });

    it('the married name’s own given names stay through other edits, go with the married surname or an edited given name', () => {
        const created = DataManager.createPerson({ firstName: 'Libuna', lastName: 'Šťovíková', gender: 'female', marriedSurname: 'Ozubcová' });
        const p = DataManager.getData().persons[created.id];
        p.marriedFirstName = 'Libuna Mlhoslava';
        DataManager.updatePerson(created.id, { firstName: 'Libuna', marriedSurname: 'Ozubcová', notes: 'Kept bees.' });
        expect(DataManager.getPerson(created.id)?.marriedFirstName).toBe('Libuna Mlhoslava');
        DataManager.updatePerson(created.id, { firstName: 'Libunka' });
        expect(DataManager.getPerson(created.id)?.marriedFirstName).toBeUndefined();
        DataManager.getData().persons[created.id].marriedFirstName = 'Libuna Mlhoslava';
        DataManager.updatePerson(created.id, { marriedSurname: '' });
        expect(DataManager.getPerson(created.id)?.marriedFirstName).toBeUndefined();
    });
});


// ==================== merge and split ====================

/**
 * Merge and split build their result by hand instead of passing data
 * wholesale, so they are exactly where a new field silently vanishes —
 * places and surnameVariants already did (found in the 1.15 review).
 * Focus fields are the exception: merge clears them on purpose (a merged
 * tree starts fresh), split has no meaningful focus to inherit.
 */
const FOCUS_FIELDS: (keyof StromData)[] =
    ['defaultPersonId', 'defaultView', 'lastFocusPersonId', 'lastFocusDepthUp', 'lastFocusDepthDown'];

const skipAll = (data: StromData): MergeState['decisions'] =>
    new Map(Object.keys(data.persons).map(id => [id as PersonId, { type: 'skip' as const }]));

describe('merge keeps every tree-level field', () => {
    beforeEach(() => {
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
    });

    it('the existing tree loses nothing but focus', async () => {
        const full = fullTree();
        const state: MergeState = {
            existingData: full,
            incomingData: { persons: {}, partnerships: {} },
            matches: [], unmatchedExisting: [], unmatchedIncoming: [],
            decisions: new Map(), conflictResolutions: new Map(), phase: 'executing',
        };
        const result = await executeMerge(state);
        expect(result.success).toBe(true);
        const carried = (Object.keys(full) as (keyof StromData)[])
            .filter(k => !FOCUS_FIELDS.includes(k));
        for (const key of carried) {
            expect({ [key]: result.mergedData[key] }).toEqual({ [key]: full[key] });
        }
    });

    it('the incoming tree’s registries come along too', async () => {
        const incoming = fullTree();
        incoming.places = { 'beroun': { lat: 49.96, lon: 14.07, label: 'Beroun' } };
        incoming.surnameVariants = [['Svoboda', 'Swoboda']];
        const state: MergeState = {
            existingData: fullTree(),
            incomingData: incoming,
            matches: [], unmatchedExisting: [], unmatchedIncoming: [],
            // Only the registries matter here: the incoming persons are skipped
            // (left out by a decision, never silently lost — spec 134 K0.2).
            decisions: skipAll(incoming), conflictResolutions: new Map(), phase: 'executing',
        };
        const result = await executeMerge(state);
        expect(result.success).toBe(true);
        expect(result.mergedData.places?.['beroun']).toBeDefined();
        expect(result.mergedData.places?.['kolin']).toBeDefined();
        expect(result.mergedData.surnameVariants).toContainEqual(['Svoboda', 'Swoboda']);
        expect(result.mergedData.surnameVariants).toContainEqual(['Fíšek', 'Fyšek', 'Fischek']);
    });

    it('the incoming tree’s research place records come along, the existing ones win', async () => {
        const incoming = fullTree();
        incoming.placeRecords = {
            L0012: { id: 'L0012', names: [{ name: 'Jinov' }] },
            L0013: { id: 'L0013', names: [{ name: 'Lhotov' }], parent: 'L0014' },
            L0014: { id: 'L0014', names: [{ name: 'Horní Lhota' }] },
        };
        incoming.placeRefs = { kolin: 'L0012', lhotov: 'L0013', jinov: 'L0012' };
        const state: MergeState = {
            existingData: fullTree(),
            incomingData: incoming,
            matches: [], unmatchedExisting: [], unmatchedIncoming: [],
            // Only the registries matter here: the incoming persons are skipped
            // (left out by a decision, never silently lost — spec 134 K0.2).
            decisions: skipAll(incoming), conflictResolutions: new Map(), phase: 'executing',
        };
        const result = await executeMerge(state);
        expect(result.mergedData.placeRecords?.['L0012']).toEqual(fullTree().placeRecords['L0012']);
        expect(result.mergedData.placeRefs).toEqual({ kolin: 'L0012', lhotov: 'L0013' });
        expect(Object.keys(result.mergedData.placeRecords ?? {}).sort()).toEqual(['L0012', 'L0013', 'L0014']);
    });
});

describe('split (extractSubtree) keeps every tree-level field', () => {
    it('carries registries and sources for the kept half', () => {
        const full = fullTree();
        const out = extractSubtree(full, new Set([ALICE, BOB]));
        // Everything except focus + version (re-stamped on save) must survive.
        const carried = (Object.keys(full) as (keyof StromData)[])
            .filter(k => !FOCUS_FIELDS.includes(k) && k !== 'version');
        for (const key of carried) {
            expect({ [key]: out[key] }).toBeDefined();
        }
        expect(out.places?.['kolin']).toEqual(full.places['kolin']);
        expect(out.placeRecords).toEqual(full.placeRecords);
        expect(out.placeRefs).toEqual(full.placeRefs);
        expect(out.surnameVariants).toEqual(full.surnameVariants);
        expect(out.sources?.['s1']).toBeDefined();
    });

    it('prunes coordinates of places the kept half never uses', () => {
        const full = fullTree();
        full.places['praha'] = { lat: 50.08, lon: 14.43, label: 'Praha' };
        const out = extractSubtree(full, new Set([ALICE, BOB]));
        expect(out.places?.['kolin']).toBeDefined();
        expect(out.places?.['praha']).toBeUndefined();
    });

    it('prunes research place records the kept half never uses', () => {
        const full = fullTree();
        full.placeRecords['L0099'] = { id: 'L0099', names: [{ name: 'Lhotínek' }] };
        full.placeRefs['lhotinek'] = 'L0099';
        const out = extractSubtree(full, new Set([ALICE, BOB]));
        expect(out.placeRefs).toEqual({ kolin: 'L0012' });
        expect(Object.keys(out.placeRecords ?? {})).toEqual(['L0012']);
    });
});

/**
 * "Split into families" (N4) makes each family's tree the very same way as the
 * hand-built split above: decompose, then extractSubtree over the family's seed
 * ids (its persons plus the connector anchor). This guards that path — every
 * tree-level field must survive the pass, exactly like the import section.
 */
describe('split into families keeps every tree-level field per component', () => {
    it('carries registries, sources and the connector anchor through a component', () => {
        const full = fullTree();
        const components = decomposeIntoFamilies(full, ALICE);
        // One connected couple → a single family covering both.
        const seen = new Set<PersonId>();
        for (const c of components) c.personIds.forEach(id => seen.add(id));
        expect(seen).toEqual(new Set([ALICE, BOB]));

        // The path that builds each new tree.
        const out = extractSubtree(full, seedIdsFor(components[0]));
        const carried = (Object.keys(full) as (keyof StromData)[])
            .filter(k => !FOCUS_FIELDS.includes(k) && k !== 'version');
        for (const key of carried) {
            expect({ [key]: out[key] }).toBeDefined();
        }
        expect(out.places?.['kolin']).toEqual(full.places['kolin']);
        expect(out.surnameVariants).toEqual(full.surnameVariants);
        expect(out.sources?.['s1']).toBeDefined();
    });
});
