/**
 * A fictional line of three hundred years with everything crowded (1228): ten
 * generations of the Lhotecký line in Lopuchov whose people lived in 230
 * made-up hamlets (the map of places), and 150 events of history, of the
 * region and of Lopuchov itself, some years with several (the timeline's
 * overview). Every name, place and event is made up.
 */

import { Person, PersonId, StromData } from '../../types.js';
import { HISTORY_KINDS, HistoryPayload, parseHistoryPayload } from '../../history.js';
import { placeKey } from '../../places.js';

const HEADS = ['Mlh', 'Vrš', 'Kozl', 'Bříd', 'Žab', 'Pstruž', 'Dřín', 'Hloh', 'Sýk', 'Lopuš'];
const TAILS = ['ovec', 'ínek', 'ůvka', 'iště', 'ánky', 'ečná'];
const FRONTS = ['', 'Horní ', 'Dolní ', 'Nová '];
export const DENSE_HAMLETS: readonly string[] = FRONTS.flatMap(f => HEADS.flatMap(h => TAILS.map(t => `${f}${h}${t}`))).slice(0, 229)
    .concat('Hlohová nad Lopuchovským potokem');
const GENS = 10;

export function denseLineFixture(): { data: StromData; history: HistoryPayload; founder: PersonId } {
    const persons: Record<string, Person> = {};
    const id = (g: number): PersonId => `dl${g}` as PersonId;
    const per = Math.ceil(DENSE_HAMLETS.length / GENS);
    for (let g = 0; g < GENS; g++) {
        const born = 1690 + g * 28;
        // Each their own hamlets, and the first ones shared by the later generations (points of several people).
        const own = [...DENSE_HAMLETS.slice(g * per, (g + 1) * per), ...DENSE_HAMLETS.slice(0, g * 2)];
        persons[id(g)] = {
            id: id(g), firstName: ['Vojtěch', 'Jindřich', 'Šimon'][g % 3], lastName: 'Lhotecký', gender: 'male', isPlaceholder: false,
            parentIds: g ? [id(g - 1)] : [], childIds: g < GENS - 1 ? [id(g + 1)] : [], partnerships: [],
            birthDate: String(born), birthPlace: 'Lopuchov', deathDate: String(born + 62), deathPlace: 'Lopuchov',
            events: own.map((place, i) => ({ id: `dl${g}-${i}`, type: 'residence', date: String(born + 18 + i % 40), place })),
        } as unknown as Person;
    }
    const places: Record<string, { lat: number; lon: number }> = { [placeKey('Lopuchov')]: { lat: 49.95, lon: 15.27 } };
    // Every ninth stands alone in a wide grid, the others crowd around twelve centres between.
    DENSE_HAMLETS.forEach((name, i) => {
        const n = Math.floor(i / 9), c = i % 12;
        places[placeKey(name)] = i % 9 === 0
            ? { lat: 48.6 + (n % 5) * 0.6, lon: 12.2 + Math.floor(n / 5) * 1.2 + (n % 2) * 0.2 }
            : { lat: 48.9 + (c % 4) * 0.6 + (i * 7 % 10) * 0.006, lon: 12.9 + Math.floor(c / 4) * 2.4 + (i * 3 % 10) * 0.009 };
    });

    const region = { id: 'cz-bohemia', name: { cs: 'Čechy', en: 'Bohemia', de: 'Böhmen', pl: 'Czechy' } };
    const source = { title: 'Kronika', url: 'https://example.org/kronika' };
    const lop = placeKey('Lopuchov');
    const events = Array.from({ length: 150 }, (_, i) => {
        const from = 1692 + (i * 47 % 296);
        const own = i % 3 === 0;
        const text = `${own ? 'Událost v Lopuchově' : 'Událost v zemi'} ${i + 1}`;
        return {
            source, id: `dl-h${i}`, from, ...(i % 5 === 0 ? { to: from + 1 + i % 9 } : {}), kind: HISTORY_KINDS[i % HISTORY_KINDS.length],
            ...(own ? { scope: 'place', place: { key: lop } } : { scope: 'region', region }), text: { cs: text, en: text, de: text, pl: text },
        };
    });
    const history = parseHistoryPayload({
        state: { on: true, search: 'done', at: '2026-10-27T14:05:00Z' }, lang: 'cs', hidden: [], events,
        places: { [lop]: { events: events.map(e => e.id) } },
    }, '2026-10-27T14:05:00Z')!;
    return { data: { persons, partnerships: {}, places } as unknown as StromData, history, founder: id(0) };
}
