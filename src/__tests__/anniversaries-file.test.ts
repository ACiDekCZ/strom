/**
 * Anniversaries in a file read in view mode (a gift's app, 1224): the menu's count and dot, the yearly death
 * anniversaries as the author had them until the reader chooses, and nobody the file protects.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import type { EmbeddedDataEnvelope, Partnership, Person, PersonId, StromData, TreeId } from '../types.js';
import { anniversariesUiMethods } from '../ui/anniversaries-ui.js';
import { onThisDay, upcomingAnniversaries, withoutShielded } from '../anniversaries.js';
import { defaultGiftPrivacy, giftProtectedData } from '../gift-tree.js';

const P = (s: string) => s as PersonId;
const ui = anniversariesUiMethods as unknown as { anniversaryBadgeCount(): number; anniversaryDotLit(): boolean; markAnniversariesSeen(): void };
/** Local noon of 10 Dec 2026. */
const TODAY = new Date(2026, 11, 10, 12);

function tree(people: (Omit<Partial<Person>, 'id'> & { id: string })[], unions: (Omit<Partial<Partnership>, 'id'> & { id: string })[] = []): StromData {
    return {
        persons: Object.fromEntries(people.map(p => [p.id, {
            firstName: p.id, lastName: 'Rovná', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...p,
        }])),
        partnerships: Object.fromEntries(unions.map(u => [u.id, { childIds: [], status: 'married', ...u }])),
    } as unknown as StromData;
}

const PEOPLE = tree([
    { id: 'Albína', birthDate: '1990-12-12' },
    { id: 'Bořek', gender: 'male', birthDate: '1850-02-03', deathDate: '1913-12-11' },
]);

type Internals = {
    data: StromData; currentTreeId: TreeId | null; viewMode: boolean; browseFromFile: boolean;
    embeddedEnvelope: EmbeddedDataEnvelope | null; activeEmbeddedTreeId: string | null;
};
const dm = DataManager as unknown as Internals;
const settings = SettingsManager as unknown as { settings: { deathAnniversaries?: boolean; anniversariesRelatives?: boolean } };

function openFile(over: Partial<EmbeddedDataEnvelope> = {}, data = PEOPLE): void {
    dm.data = structuredClone(data);
    dm.currentTreeId = null;
    dm.viewMode = true;
    dm.browseFromFile = true;
    dm.activeEmbeddedTreeId = null;
    dm.embeddedEnvelope = { exportId: 'e1', exportedAt: '2026-12-01T10:00:00Z', appVersion: '3.42.0', treeName: 'Rovná', data: dm.data, gift: true, ...over };
}

function store(): Storage {
    const map = new Map<string, string>();
    return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } } as unknown as Storage;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
    vi.stubGlobal('localStorage', store());
    vi.stubGlobal('sessionStorage', store());
    delete settings.settings.deathAnniversaries;
    delete settings.settings.anniversariesRelatives;
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete settings.settings.deathAnniversaries;
    delete settings.settings.anniversariesRelatives;
    Object.assign(dm, { viewMode: false, browseFromFile: false, embeddedEnvelope: null, activeEmbeddedTreeId: null });
});

describe('the menu\'s count and dot in a file', () => {
    it('count and dot; the dot goes out once looked at, in this file only', () => {
        openFile();
        expect(ui.anniversaryBadgeCount()).toBe(1);
        expect(ui.anniversaryDotLit()).toBe(true);
        ui.markAnniversariesSeen();
        expect(ui.anniversaryBadgeCount()).toBe(1);
        expect(ui.anniversaryDotLit()).toBe(false);
        openFile({ exportId: 'e2' });
        expect(ui.anniversaryDotLit()).toBe(true);
    });

    it('localStorage refused (a file:// page): remembered in sessionStorage; both refused: nothing breaks', () => {
        const refuse = { getItem: () => { throw new Error('refused'); }, setItem: () => { throw new Error('refused'); } };
        openFile();
        vi.stubGlobal('localStorage', refuse);
        ui.markAnniversariesSeen();
        expect(ui.anniversaryDotLit()).toBe(false);
        vi.stubGlobal('sessionStorage', refuse);
        ui.markAnniversariesSeen();
        expect(ui.anniversaryDotLit()).toBe(true);
    });

    it('a file that only shows its data, not in view mode (its import blocked): none, as before', () => {
        openFile();
        dm.browseFromFile = false;
        expect(ui.anniversaryBadgeCount()).toBe(0);
        expect(ui.anniversaryDotLit()).toBe(false);
    });
});

describe('the yearly death anniversaries in a gift', () => {
    it('as the author had them; a file of an older version: as the reader\'s Settings', () => {
        openFile({ anniversaries: { deaths: true } });
        expect(DataManager.showsDeathAnniversaries()).toBe(true);
        expect(ui.anniversaryBadgeCount()).toBe(2);
        openFile({ anniversaries: { deaths: false } });
        expect(ui.anniversaryBadgeCount()).toBe(1);
        openFile();
        expect(DataManager.showsDeathAnniversaries()).toBe(false);
        settings.settings.deathAnniversaries = true;
        expect(DataManager.showsDeathAnniversaries()).toBe(true);
    });

    it('the reader\'s own choice wins, on and off', () => {
        settings.settings.deathAnniversaries = false;
        openFile({ anniversaries: { deaths: true } });
        expect(ui.anniversaryBadgeCount()).toBe(1);
        settings.settings.deathAnniversaries = true;
        openFile({ anniversaries: { deaths: false } });
        expect(ui.anniversaryBadgeCount()).toBe(2);
    });

    it('only in the file: the reader\'s own tree goes by Settings', () => {
        openFile({ anniversaries: { deaths: true } });
        dm.viewMode = false;
        dm.currentTreeId = 'own' as TreeId;
        expect(DataManager.showsDeathAnniversaries()).toBe(false);
    });
});

describe('the living a file protects', () => {
    const family = tree([
        { id: 'me', birthDate: '1980-12-10', partnerships: ['u1'] as never },
        { id: 'partner', gender: 'male', birthDate: '1979-12-10', partnerships: ['u1'] as never },
        // A sibling outside the household: living, protected by default (initials).
        { id: 'sib', birthDate: '1984-12-10', parentIds: ['mum'] as never, partnerships: ['u2'] as never },
        { id: 'sibman', gender: 'male', birthDate: '1983-12-10', partnerships: ['u2'] as never },
        { id: 'mum', birthDate: '1950-12-10', childIds: ['me', 'sib'] as never, partnerships: ['u3'] as never },
        { id: 'dad', gender: 'male', birthDate: '1948-12-10', deathDate: '2001-12-10', childIds: ['me', 'sib'] as never, partnerships: ['u3'] as never },
    ], [
        { id: 'u1', person1Id: P('me'), person2Id: P('partner'), startDate: '2005-12-10' },
        { id: 'u2', person1Id: P('sib'), person2Id: P('sibman'), startDate: '2008-12-10' },
        { id: 'u3', person1Id: P('dad'), person2Id: P('mum'), startDate: '1975-12-10', childIds: [P('me'), P('sib')] },
    ] as never);
    family.persons[P('me')]!.parentIds = [P('mum'), P('dad')];
    family.persons[P('sib')]!.parentIds = [P('mum'), P('dad')];

    it('the data a gift carries: no anniversary of a protected person, on the day, in the count nor in the list', () => {
        const cut = { recipients: [P('me')], depth: 2 as const, branches: { [P('sib')]: true } };
        const data = giftProtectedData(family, cut, defaultGiftPrivacy(), { photos: false, currentYear: 2026 });
        // They are in the gift, and without the protection they would show.
        expect(data.persons[P('sib')]).toBeDefined();
        const ids = (items: { personIds: string[] }[]) => new Set(items.flatMap(i => i.personIds));
        expect(ids(onThisDay(family, TODAY)).has('sib')).toBe(true);
        const shown = new Set([...ids(onThisDay(data, TODAY)), ...ids(upcomingAnniversaries(data, TODAY, 30, true))]);
        expect(shown.has('me')).toBe(true);
        expect(shown.has('dad')).toBe(true);
        for (const id of ['sib', 'sibman']) expect(shown.has(id)).toBe(false);
    });

    it('even were a date left in the data: whoever the file lists as protected is left out, a couple\'s too', () => {
        openFile({ reliability: { researchTree: false, shielded: [P('sib')] } }, family);
        expect(DataManager.fileShielded()?.has('sib')).toBe(true);
        const left = withoutShielded(onThisDay(family, TODAY), DataManager.fileShielded());
        expect(left.some(e => e.personIds.includes('sib'))).toBe(false);
        expect(left.some(e => e.type === 'wedding' && e.personIds.includes('me'))).toBe(true);
        // me, partner, sibman, mum: birthdays; dad: 25 years since the death; me + partner: the wedding.
        const all = upcomingAnniversaries(family, TODAY, 7).length;
        expect(ui.anniversaryBadgeCount()).toBe(all - 2);
    });
});

describe('only relatives of the default person (spec 078)', () => {
    const FAMILY = (): StromData => ({ ...tree([
        { id: 'Cilka', birthDate: '1980-01-05' }, { id: 'Albína', birthDate: '1990-12-12' },
    ]), defaultPersonId: P('Cilka') });

    it('the reader\'s own tree goes by the option; a file shows all, whatever the option says', () => {
        openFile({}, FAMILY());
        settings.settings.anniversariesRelatives = true;
        expect(DataManager.anniversaryCircle()).toBeNull();
        expect(ui.anniversaryBadgeCount()).toBe(1);
        dm.viewMode = false;
        dm.currentTreeId = 'own' as TreeId;
        expect(ui.anniversaryBadgeCount()).toBe(0);
        expect(ui.anniversaryDotLit()).toBe(false);
        settings.settings.anniversariesRelatives = false;
        expect(ui.anniversaryBadgeCount()).toBe(1);
    });

    it('worked out once for the tree and its default person; another default person at once (K1.5)', () => {
        openFile({}, FAMILY());
        dm.viewMode = false;
        dm.currentTreeId = 'own' as TreeId;
        settings.settings.anniversariesRelatives = true;
        const circle = DataManager.anniversaryCircle();
        expect(circle).not.toBeNull();
        expect(DataManager.anniversaryCircle()).toBe(circle);
        expect(ui.anniversaryBadgeCount()).toBe(0);
        dm.data.defaultPersonId = P('Albína');
        expect(DataManager.anniversaryCircle()).not.toBe(circle);
        expect(ui.anniversaryBadgeCount()).toBe(1);
    });
});
