/**
 * A made-up family with lists of custom rules for the management and the
 * responsive specs of the custom list rules (spec 136 §8, §11, §14, §15).
 *
 * Arvid Quellmoser (born in Mlýnky) and Dorota Talvanen (born in Vrbatín,
 * 6 km away) have a son born in Mlýnky, a daughter born in Horní Vranice (a place
 * without a location) and a daughter with a long double surname (born in a place
 * with a long name). The son and his wife Ostrovid have a son.
 *
 * The lists: "Mlýnky branch" (automatic, three conditions with an except,
 * from a template), "To look up" (automatic, its person deleted), "Neighbours"
 * (automatic, Another list: Mlýnky branch), "Loop A" / "Loop B" (each the
 * other's list, a loop in the stored data), "From the agent" (fixed, made by
 * the agent) "Ostrovidová-Quellmoserová family…"
 * (three levels, the long name and place) and "Wedding 2027" (fixed, by hand). Invented names only.
 */

import { expect, Locator, Page } from '@playwright/test';
import { openApp, card } from './helpers';

export const NOW = new Date('2026-11-16T10:30:00Z');

export const LONG_PLACE = 'Horní Vranice u Trnové Lhoty nad Mlýnským potokem';
export const LONG_NAME = 'Bětka Ostrovidová-Quellmoserová';
export const LONG_KEY = 'horni vranice u trnove lhoty nad mlynskym potokem';

interface Seed { firstName: string; lastName: string; gender?: 'male' | 'female'; parents?: string[]; partners?: string[]; [k: string]: unknown }

const PEOPLE: Record<string, Seed> = {
    b: { firstName: 'Benedikt', lastName: 'Quellmoser', parents: ['a', 'd'], partners: ['e'], birthDate: '1850', birthPlace: 'Mlýnky' },
    a: { firstName: 'Arvid', lastName: 'Quellmoser', partners: ['d'], birthDate: '1820', deathDate: '1880', birthPlace: 'Mlýnky' },
    d: { firstName: 'Dorota', lastName: 'Talvanen', gender: 'female', partners: ['a'], birthDate: '1825', deathDate: '1890', birthPlace: 'Vrbatín' },
    c: { firstName: 'Cilka', lastName: 'Quellmoser', gender: 'female', parents: ['a', 'd'], birthDate: '1852', birthPlace: 'Horní Vranice' },
    k: { firstName: 'Bětka', lastName: 'Ostrovidová-Quellmoserová', gender: 'female', parents: ['a', 'd'], birthDate: '1855', birthPlace: LONG_PLACE },
    e: { firstName: 'Eliška', lastName: 'Ostrovid', gender: 'female', partners: ['b'], birthDate: '1853' },
    g: { firstName: 'Gustav', lastName: 'Quellmoser', parents: ['b', 'e'], birthDate: '1880' },
};

const PLACES = {
    'mlynky': { lat: 49.5, lon: 15.0 },
    'vrbatin': { lat: 49.554, lon: 15.0 },
    [LONG_KEY]: { lat: 49.52, lon: 15.01 },
};

const cond = (c: string, p: Record<string, unknown>, not = false) => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) });
const group = (op: 'all' | 'any', ...items: unknown[]) => ({ t: 'group', op, items });
const custom = (root: unknown, auto = true) => ({ v: 1, auto, root });

/** The rule of "Mlýnky branch": descendants of Arvid, and (born 1800–1860 or (Mlýnky within 10 km and women)), except died young. */
export const MILL_ROOT = group('all',
    cond('descendants', { personId: 'a', personName: 'Arvid Quellmoser', generations: 4 }),
    group('any',
        cond('born', { from: 1800, to: 1860 }),
        group('all',
            cond('near', { placeKey: 'mlynky', placeName: 'Mlýnky', events: ['birth', 'death', 'marriage', 'residence'], km: 10 }),
            cond('gender', { value: 'female' }),
        ),
    ),
    cond('deathAge', { to: 5 }, true),
);

export const LISTS = [
    {
        id: 'l-mill', name: 'Mlýnky branch', dynamic: false, personIds: [], sort: 'old', updated: '2026-11-12T09:00:00.000Z',
        custom: custom(MILL_ROOT),
        origin: { by: 'template', template: 'nearPlace', name: 'From a place and surroundings', at: '2026-11-12T09:00:00.000Z' },
    },
    {
        id: 'l-look', name: 'To look up', dynamic: false, personIds: [], sort: 'old', updated: '2026-11-10T09:00:00.000Z',
        custom: custom(group('all', cond('ancestors', { personId: 'zz', personName: 'Ilsa Quellmoserová' }), cond('has', { have: false, what: 'source' }))),
        origin: { by: 'template', template: 'missingSource', name: 'Ancestors without a source', at: '2026-11-10T09:00:00.000Z' },
    },
    {
        id: 'l-near', name: 'Neighbours', dynamic: false, personIds: [], sort: 'old', updated: '2026-11-11T09:00:00.000Z',
        custom: custom(group('all', cond('list', { listId: 'l-mill', listName: 'Mlýnky branch' }))),
    },
    {
        id: 'l-loopa', name: 'Loop A', dynamic: false, personIds: [], sort: 'old', updated: '2026-11-11T09:00:00.000Z',
        custom: custom(group('all', cond('list', { listId: 'l-loopb', listName: 'Loop B' }))),
    },
    {
        id: 'l-loopb', name: 'Loop B', dynamic: false, personIds: [], sort: 'old', updated: '2026-11-11T09:00:00.000Z',
        custom: custom(group('all', cond('list', { listId: 'l-loopa', listName: 'Loop A' }))),
    },
    {
        id: 'l-agent', name: 'From the agent', dynamic: false, personIds: ['a', 'd'], sort: 'old', updated: '2026-11-14T09:00:00.000Z',
        origin: { by: 'agent', at: '2026-11-14T09:00:00.000Z' },
    },
    {
        // Three levels with the long name and the long place: the responsive checks.
        id: 'l-wide', name: 'Ostrovidová-Quellmoserová family around Horní Vranice u Trnové Lhoty', dynamic: false, personIds: [], sort: 'old', updated: '2026-11-15T09:00:00.000Z',
        custom: custom(group('all',
            cond('family', { personId: 'k', personName: LONG_NAME, via: 'both', width: 'line', spouses: 'none', up: 2, down: 2 }),
            group('any',
                cond('near', { placeKey: LONG_KEY, placeName: LONG_PLACE, events: ['birth', 'death'], km: 25 }),
                group('all', cond('born', { from: 1800, to: 1860 }), cond('gender', { value: 'female' })),
            ),
        )),
        origin: { by: 'template', template: 'nearPlace', name: 'From a place and surroundings', at: '2026-11-15T09:00:00.000Z' },
    },
    { id: 'l-plain', name: 'Wedding 2027', dynamic: false, personIds: ['b', 'e'], sort: 'old', updated: '2026-11-13T09:00:00.000Z' },
];

/** The family and its lists as a new tree, the focus on Benedikt. */
export async function seedFamily(page: Page, lang: 'en' | 'de' = 'en'): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    const persons: Record<string, Record<string, unknown> & { partnerships: string[]; parentIds: string[]; childIds: string[] }> = {};
    for (const [id, { parents, partners: _p, ...rest }] of Object.entries(PEOPLE)) {
        persons[id] = { id, gender: 'male', isPlaceholder: false, ...rest, partnerships: [], parentIds: [...(parents ?? [])], childIds: [] };
    }
    for (const [id, p] of Object.entries(persons)) for (const parent of p.parentIds) persons[parent].childIds.push(id);
    const partnerships: Record<string, { id: string; person1Id: string; person2Id: string; childIds: string[]; status: string }> = {};
    for (const [id, { partners }] of Object.entries(PEOPLE)) {
        for (const other of partners ?? []) {
            const uid = `u_${[id, other].sort().join('_')}`;
            if (partnerships[uid]) continue;
            const childIds = Object.keys(persons).filter(c => persons[c].parentIds.includes(id) && persons[c].parentIds.includes(other));
            partnerships[uid] = { id: uid, person1Id: id, person2Id: other, childIds, status: 'married' };
            persons[id].partnerships.push(uid);
            persons[other].partnerships.push(uid);
        }
    }
    await page.evaluate(async ({ persons, partnerships, places, personLists, lang }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, places, personLists } as never, 'Quellmoser');
        await window.Strom.TreeRenderer.setFocus('b' as never);
        if (lang !== 'en') window.Strom.UI.setLanguage(lang as never);
    }, { persons, partnerships, places: PLACES, personLists: LISTS, lang });
    await expect(card(page, 'Benedikt')).toBeVisible();
}

export const lists = (page: Page) => page.locator('#person-lists-modal');
export const form = (page: Page) => page.locator('#person-list-new');
export const listRow = (page: Page, id: string) => lists(page).locator(`.pl-row[data-list="${id}"]`);

/** The lists open, one chosen. */
export async function openList(page: Page, id: string): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showPersonLists());
    await listRow(page, id).click();
}

/** Elements of `root` wider inside than their box (text or children cut or overflowing), as "tag.class: scroll > client". */
export async function overflowing(page: Page, root: string): Promise<string[]> {
    return page.evaluate((sel) => {
        const out: string[] = [];
        for (const box of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
            for (const el of [box, ...Array.from(box.querySelectorAll<HTMLElement>('*'))]) {
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
                // A box of 1 px is a text for a screen reader only.
                // Text cut with an ellipsis is the design (the whole text is in title / aria-label).
                if (cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '') continue;
                if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 1 && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll') {
                    out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}: ${el.scrollWidth} > ${el.clientWidth}`);
                }
            }
        }
        return out;
    }, root);
}

/** Pairs of visible boxes in `root` matching `sel` that overlap (more than 1 px). */
export async function overlapping(page: Page, root: string, sel: string): Promise<string[]> {
    return page.evaluate(({ root, sel }) => {
        const els = Array.from(document.querySelectorAll<HTMLElement>(`${root} ${sel}`)).filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
        const out: string[] = [];
        for (let i = 0; i < els.length; i++) {
            for (let j = i + 1; j < els.length; j++) {
                if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
                const a = els[i].getBoundingClientRect();
                const b = els[j].getBoundingClientRect();
                const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (w > 1 && h > 1) out.push(`${els[i].className} × ${els[j].className}`);
            }
        }
        return out;
    }, { root, sel });
}

export async function noOverflow(page: Page, root: string, width: number): Promise<void> {
    expect(await overflowing(page, root), `${root} wider inside than its box`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

/** Buttons of `root` whose tap area is lower than 44 px (a phone's touch targets). */
export async function smallTargets(page: Page, root: string): Promise<string[]> {
    return page.evaluate((sel) => Array.from(document.querySelectorAll<HTMLElement>(`${sel} button, ${sel} [role="menuitem"]`))
        .filter(b => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden')
        .map(b => {
            // A tap area wider than the button (an absolute ::after reaching past it) counts.
            const a = getComputedStyle(b, '::after');
            const out = a.content !== 'none' && a.position === 'absolute' ? Math.max(0, -parseFloat(a.top) || 0) + Math.max(0, -parseFloat(a.bottom) || 0) : 0;
            return [b, b.getBoundingClientRect().height + out] as const;
        })
        .filter(([, h]) => h > 0 && h < 43.5)
        .map(([b, h]) => `${b.className || b.tagName} "${(b.textContent ?? '').trim().slice(0, 30)}" ${Math.round(h)}px`), root);
}

/** Waits until `el` stays put for three frames (a scroll or a sheet sliding in is over). */
export async function settled(el: Locator): Promise<void> {
    await el.evaluate(node => new Promise<void>(done => {
        const at = (): string => { const r = node.getBoundingClientRect(); return `${r.left},${r.top},${r.width},${r.height}`; };
        let last = at();
        let still = 0;
        const step = (): void => {
            const now = at();
            if (now === last) still += 1; else { still = 0; last = now; }
            if (still >= 3) done(); else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }));
}

/**
 * Opens a menu by its button the way a person does: the button is scrolled
 * into view first and left to settle, as a scroll of the dialog closes an open
 * menu (a click that scrolled would show the menu only for a moment); then the
 * menu (a phone's sheet slides in) settles.
 */
export async function openMenu(page: Page, button: Locator, menu: string): Promise<void> {
    await button.scrollIntoViewIfNeeded();
    await settled(button);
    await button.click();
    await expect(page.locator(menu)).toBeVisible();
    await settled(page.locator(menu));
}

/**
 * What is wrong with the look of the open computer menu `sel` (spec 136 §3,
 * §7): every row (not the hovered, focused or open one) spans the menu's inner
 * width, is left aligned, has no frame and no fill and the text colour; a
 * search field is the flat 34 px field across the top.
 */
export async function menuFaults(page: Page, sel: string): Promise<string[]> {
    return page.evaluate((s) => {
        const menu = document.querySelector<HTMLElement>(s);
        if (!menu) return ['no open menu'];
        const out: string[] = [];
        const ms = getComputedStyle(menu);
        const inner = menu.clientWidth - parseFloat(ms.paddingLeft) - parseFloat(ms.paddingRight);
        const probe = document.createElement('span');
        probe.style.color = 'var(--text)';
        menu.appendChild(probe);
        const text = getComputedStyle(probe).color;
        probe.remove();
        const rows = Array.from(menu.querySelectorAll<HTMLElement>('.pl-menu-item'))
            .filter(r => r.getClientRects().length && !r.matches(':hover, :focus, .is-open, .is-danger, [aria-disabled="true"]'));
        if (!rows.length) out.push('no rows');
        for (const r of rows) {
            const cs = getComputedStyle(r);
            const name = `"${(r.textContent ?? '').trim().slice(0, 24)}"`;
            if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') out.push(`${name} filled ${cs.backgroundColor}`);
            if (parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0) out.push(`${name} framed ${cs.borderTopWidth} ${cs.borderTopStyle}`);
            if (cs.textAlign !== 'left' && cs.textAlign !== 'start') out.push(`${name} aligned ${cs.textAlign}`);
            if (cs.color !== text) out.push(`${name} colour ${cs.color} ≠ ${text}`);
            const w = (r.closest<HTMLElement>('.plr-mrow') ?? r).getBoundingClientRect().width;
            if (Math.abs(w - inner) > 1.5) out.push(`${name} ${Math.round(w)} px wide in a menu of ${Math.round(inner)} px`);
        }
        const search = menu.querySelector<HTMLElement>('.pl-msearch');
        if (search) {
            const cs = getComputedStyle(search);
            if (parseFloat(cs.borderTopWidth) > 0) out.push(`search framed ${cs.borderTopWidth} ${cs.borderTopStyle}`);
            if (Math.abs(parseFloat(cs.height) - 34) > 0.5) out.push(`search ${cs.height} high`);
            if (Math.abs(search.getBoundingClientRect().width - menu.clientWidth) > 1.5) out.push(`search ${Math.round(search.getBoundingClientRect().width)} px wide in a menu of ${menu.clientWidth} px`);
        }
        return out;
    }, sel);
}
