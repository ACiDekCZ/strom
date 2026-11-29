/**
 * View mode's person detail (spec 153 §2): the story's lead (whole
 * sentences, plain text) and the person menu's rows in view mode — reading
 * and the view only, no edit, add, research, archive, list or gift rows.
 * Every name is invented.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StromData, PersonId, Person, Partnership, PartnershipId } from '../types.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { contextMenuMethods, PersonMenuAction } from '../ui/context-menu.js';
import { storyLead, storySentences } from '../ui/person-read-ui.js';
import { resetViewSelection } from '../ui/view-selection-ui.js';

describe('storyLead', () => {
    it('the first two sentences when they fit', () => {
        const text = 'Jan Novak was born in a village. He worked as a carpenter. Later he moved to the town.';
        expect(storyLead(text, 80)).toBe('Jan Novak was born in a village. He worked as a carpenter.');
    });

    it('one sentence when the second does not fit', () => {
        const text = 'Jan Novak was born in a village. He worked as a carpenter for forty long years in the town.';
        expect(storyLead(text, 60)).toBe('Jan Novak was born in a village.');
    });

    it('a first sentence over the limit: cut at a word with "…"', () => {
        const text = 'Jan Novak was born in a small village near the river where his family had lived for generations';
        const lead = storyLead(text, 40);
        expect(lead.endsWith('…')).toBe(true);
        expect(lead.length).toBeLessThanOrEqual(41);
        expect(text.startsWith(lead.slice(0, -1))).toBe(true);
        expect(lead).not.toMatch(/\s…$/);
    });

    it('headings, list marks, emphasis and the source codes left out', () => {
        const text = '# Life\n\n- **Jan** was born in *Lhota* [S0164]. He married _Eva_ [S0012, S0013].\n- More.';
        expect(storyLead(text, 200)).toBe('Jan was born in Lhota. He married Eva.');
    });

    it('a story without a sentence end: the text itself; an empty one: nothing', () => {
        expect(storyLead('Jan Novak, carpenter')).toBe('Jan Novak, carpenter');
        expect(storyLead('# Heading only\n')).toBe('');
        expect(storyLead('   ')).toBe('');
    });

    it('keeps a closing quote with its sentence', () => {
        expect(storyLead('He said “Enough.” Then he left. And more text follows here.', 35)).toBe('He said “Enough.” Then he left.');
    });

    // A dot of a day, a house number, a title or an initial ends no sentence ("…v domě čp. Číst dál" in a gift).
    it('cs: a day, čp., č. p., roz. and an initial stay inside the sentence', () => {
        expect(storySentences('Byl tu 14. ledna 1850 v domě čp. 12 ve Xenu. Vzal si Evu roz. Quoxovou. J. Zyx byl svědkem.'))
            .toEqual(['Byl tu 14. ledna 1850 v domě čp. 12 ve Xenu.', 'Vzal si Evu roz. Quoxovou.', 'J. Zyx byl svědkem.']);
        expect(storyLead('Žil v č. p. 4a na návsi. Pak šel do Xenu, kde byl kovářem a pak i truhlářem.', 30))
            .toBe('Žil v č. p. 4a na návsi.');
        expect(storyLead('Žil v Praze, tj. v Karlíně. Měl tři děti.')).toBe('Žil v Praze, tj. v Karlíně. Měl tři děti.');
    });

    it('en: No., St., Dr. and an initial stay inside the sentence; a year ends one', () => {
        expect(storySentences('He lived at No. 12 Church Street near St. Mary. Dr. Brown baptised him in 1850. John F. Smith was his godfather.'))
            .toEqual(['He lived at No. 12 Church Street near St. Mary.', 'Dr. Brown baptised him in 1850.', 'John F. Smith was his godfather.']);
    });

    it('de: a day before a month, Nr., geb. and z. B. stay inside the sentence', () => {
        expect(storySentences('Er wurde am 14. Januar 1850 in Haus Nr. 16 geboren. Seine Frau Anna geb. Müller kam aus Lhota. Im 19. Jahrhundert, z. B. 1870, zogen sie fort.'))
            .toEqual(['Er wurde am 14. Januar 1850 in Haus Nr. 16 geboren.', 'Seine Frau Anna geb. Müller kam aus Lhota.',
                'Im 19. Jahrhundert, z. B. 1870, zogen sie fort.']);
    });

    it('pl: nr, ul., ur., św. and a day stay inside the sentence', () => {
        expect(storySentences('Urodził się 14. stycznia przy ul. Długiej nr. 5 w parafii św. Jana. Jego żona Anna ur. Kowalska pochodziła z Lhoty.'))
            .toEqual(['Urodził się 14. stycznia przy ul. Długiej nr. 5 w parafii św. Jana.', 'Jego żona Anna ur. Kowalska pochodziła z Lhoty.']);
    });

    it('"!", "?" and "…" end a sentence; a dot without a space after it does not', () => {
        expect(storySentences('Version 1.2 came out. Really? Yes! And then… More.'))
            .toEqual(['Version 1.2 came out.', 'Really?', 'Yes!', 'And then…', 'More.']);
    });
});

function tree(): StromData {
    const mk = (id: string, first: string, gender: 'male' | 'female', parents: string[] = []): Person => ({
        id: id as PersonId, firstName: first, lastName: 'Example', gender, isPlaceholder: false,
        partnerships: [], parentIds: parents as PersonId[], childIds: [],
    } as unknown as Person);
    const persons: Record<string, Person> = {
        jan: mk('jan', 'Jan', 'male'),
        eva: mk('eva', 'Eva', 'female'),
        petr: mk('petr', 'Petr', 'male', ['jan', 'eva']),
    };
    persons.jan.childIds.push('petr' as PersonId);
    persons.eva.childIds.push('petr' as PersonId);
    persons.jan.story = { text: 'Jan Example was a carpenter.' } as Person['story'];
    const u: Partnership = {
        id: 'u1' as PartnershipId, person1Id: 'jan' as PersonId, person2Id: 'eva' as PersonId,
        childIds: ['petr' as PersonId], status: 'married',
    } as Partnership;
    persons.jan.partnerships.push(u.id);
    persons.eva.partnerships.push(u.id);
    return { version: 13, persons, partnerships: { u1: u } } as unknown as StromData;
}

describe('the person menu in view mode (§2)', () => {
    let data: StromData;
    let browse = true;
    let sources = 0;
    let materials = 0;
    let knows: PersonMenuAction | null = null;
    // Every helper of the menu offers a row, so the view mode's menu must leave them out itself.
    const row = (action: string): PersonMenuAction[] => [{ action, label: action }];
    const host = new Proxy({} as Record<string, unknown>, {
        get(_t, prop: string) {
            if (prop === 'getPersonMenuActions') return contextMenuMethods.getPersonMenuActions;
            if (prop === 'personViewLinkMenu') return () => ({ head: row('view-link-head'), afterFocus: row('view-link') });
            if (prop === 'personResearchKnows') return () => knows;
            if (prop === 'materialsContext') return () => null;
            if (prop === 'personSourceCount') return () => sources;
            if (prop === 'personMaterialsCount') return () => materials;
            if (prop === 'materialAvailable' || prop === 'readDocumentReady' || prop === 'materialsListOn') return () => false;
            if (prop === 'parentsRows') return () => row('show-parents');
            if (prop === 'siblingsRows') return () => row('show-siblings');
            if (prop === 'otherPartnersRows') return () => row('show-partners');
            if (prop === 'bulkFamilyRows') return () => [];
            if (prop === 'elsewhereRows') return () => row('elsewhere');
            if (prop === 'researchRowsBesideSignals') return () => row('research-read');
            if (prop === 'lineJumpRows') return () => [];
            return () => [];
        },
    });
    const menu = (id: string): PersonMenuAction[] =>
        (contextMenuMethods.getPersonMenuActions as (this: unknown, p: PersonId) => PersonMenuAction[]).call(host, id as PersonId);
    const all = (rows: PersonMenuAction[]): string[] => {
        const out: string[] = [];
        const walk = (r: PersonMenuAction[]): void => r.forEach(a => { out.push(a.action); if (a.submenu) walk(a.submenu); });
        walk(rows);
        return out;
    };

    beforeEach(() => {
        data = tree();
        browse = true;
        sources = 0;
        materials = 0;
        knows = null;
        vi.spyOn(DataManager, 'getData').mockImplementation(() => data);
        vi.spyOn(DataManager, 'getCurrentTreeId').mockImplementation(() => 'example' as never);
        vi.spyOn(DataManager, 'getPerson').mockImplementation((id: PersonId) => data.persons[id]);
        vi.spyOn(DataManager, 'isBrowse').mockImplementation(() => browse);
        vi.spyOn(DataManager, 'isReadOnly').mockImplementation(() => browse);
        vi.spyOn(DataManager, 'isPersonLocked').mockImplementation(() => false);
        vi.spyOn(DataManager, 'isTreeLocked').mockImplementation(() => false);
        vi.spyOn(TreeRenderer, 'canToggleChildren').mockImplementation(() => false);
        resetViewSelection();
    });
    afterEach(() => { vi.restoreAllMocks(); resetViewSelection(); });

    it('reading and the view only: Focus, the story, the relationship, the rows shown in place', () => {
        const rows = all(menu('jan'));
        expect(rows.slice(0, 3)).toEqual(['focus', 'story', 'relationship']);
        expect(rows).toEqual(expect.arrayContaining(['show-parents', 'show-siblings', 'show-partners']));
    });

    it('no edit, add, delete, lock, merge, archive, research, list, gift or view-link row; no submenu', () => {
        sources = 2;
        materials = 1;
        const rows = menu('jan');
        const actions = all(rows);
        for (const off of ['edit', 'delete', 'lock', 'merge', 'archives', 'gift-tree', 'add', 'parent', 'partner', 'child', 'sibling',
            'add-family', 'research', 'research-read', 'more', 'elsewhere', 'view-link', 'view-link-head', 'descendants', 'page']) {
            expect(actions).not.toContain(off);
        }
        expect(rows.some(a => a.chips || (a.submenu && a.action !== 'select'))).toBe(false);
    });

    it('sources and materials only when there are some, with their counts', () => {
        expect(all(menu('eva'))).not.toContain('sources');
        expect(all(menu('eva'))).not.toContain('materials');
        sources = 3;
        materials = 2;
        const rows = menu('eva');
        expect(rows.find(a => a.action === 'sources')?.meta).toBe('3');
        expect(rows.find(a => a.action === 'materials')?.meta).toBe('2');
        // Eva has no story of her own and no couple's story: no story row.
        expect(all(rows)).not.toContain('story');
    });

    it('"What the research knows" only where it wrote something, without the count of open conflicts', () => {
        expect(all(menu('jan'))).not.toContain('research-knows');
        knows = { action: 'research-knows', label: 'What the research knows', tag: '2 open', ariaLabel: 'What the research knows, 2 open' };
        const r = menu('jan').find(a => a.action === 'research-knows');
        expect(r).toEqual({ action: 'research-knows', label: 'What the research knows' });
    });

    it('editing: the edit rows are back (the branch is the view mode\'s only)', () => {
        browse = false;
        const actions = all(menu('jan'));
        expect(actions).toContain('edit');
        expect(actions).toContain('research-read');
    });
});
