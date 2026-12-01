/**
 * The house page under "Leave out the living" counts as it leaves out (1201 N1, N2): the dialog's count is the
 * living only (not the deceased of the last ~100 years, whose names the mode decides on too), and the page's
 * generations are the same in its header and in its summary tiles.
 */
import { describe, expect, it } from 'vitest';
import { buildHousePageDocument } from '../house-page.js';
import { collectHouses } from '../houses.js';
import { houseOutputFilter, houseOutputPeople, housePrivacyContext } from '../house-privacy.js';
import { HOUSE_ID, HOUSE_NOW, houseResearch, houseTree } from './helpers/house-book-fixture.js';

function house() {
    const data = houseTree();
    return { data, house: collectHouses(data).find(h => h.id === HOUSE_ID)! };
}

describe('house page under "Leave out the living": counts (1201 N1, N2)', () => {
    it('N1: the dialog counts the living only, the deceased of the last ~100 years apart', () => {
        const { data, house: h } = house();
        const out = houseOutputFilter(h, houseResearch(), data, HOUSE_NOW, housePrivacyContext(data, HOUSE_NOW));
        const { named, living } = houseOutputPeople(out);
        // One living person (Bohuslava, 1990) and two deceased of the last ~100 years at the house (Lubor, Vratislav).
        expect([...living]).toEqual(['bohuslava']);
        expect(named.size).toBeGreaterThanOrEqual(3);
        for (const id of ['lubor', 'vratislav']) expect(named.has(id as never), id).toBe(true);
        // The page leaves out exactly the people the dialog counts.
        const omit = houseOutputFilter(h, houseResearch(), data, HOUSE_NOW, housePrivacyContext(data, HOUSE_NOW), { omitLiving: true });
        expect(out.persons.length - omit.persons.length).toBe(living.size);
    });

    it('N2: the header and the summary tile say the same generations', () => {
        const { data, house: h } = house();
        const opts = { lang: 'en' as const, now: HOUSE_NOW };
        const gens = (html: string): { header: number; tile: number } => {
            const header = Number(/(\d+) generations?/.exec(/<header class="pp-sec hp-hero"[\s\S]*?<\/header>/.exec(html)![0])?.[1]);
            const tile = Number(/<span class="pp-sum-big">(\d+)<\/span><span class="pp-sum-lab">generations?<\/span>/.exec(html)?.[1]);
            return { header, tile };
        };
        const omit = gens(buildHousePageDocument(data, h, houseResearch(), { ...opts, privacyMode: 'omit' }));
        const initials = gens(buildHousePageDocument(data, h, houseResearch(), { ...opts, privacyMode: 'initials' }));
        expect(initials.tile).toBe(initials.header);
        expect(omit.header).toBe(initials.header - 1);
        expect(omit.tile).toBe(omit.header);
    });
});
