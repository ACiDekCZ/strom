/**
 * The gift package's family pages show a fact's main citation ★ as the family
 * pages' dialog does (spec 166 B-N5): with the tree's gate on, the person page
 * of a deceased ancestor marks its main citation; without it, none (a protected
 * living person's page: person-page-citations-166.test.ts). Invented data.
 */

import { describe, it, expect } from 'vitest';
import { buildGiftPackage, type GiftPackageEnv } from '../gift-package.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date(2026, 10, 20, 12, 0, 0);
const id = (s: string) => s as PersonId;
const STAR = 'class="pp-src-main"';

function p(pid: string, first: string, last: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

/** Kvirín Pastiňák (1850–1920) ⚭ Radomila; his birth cited by a register (main) and an index; their son Ludomír (* 1990), the recipient. */
function tree(): StromData {
    const persons = [
        p('k', 'Kvirín', 'Pastiňák', 'male', {
            birthDate: '1850', deathDate: '1920', partnerships: ['u1' as PartnershipId], childIds: [id('l')],
            birthSourceIds: ['reg', 'idx'], citationMain: { birthSourceIds: 'reg' },
        }),
        p('r', 'Radomila', 'Pastiňáková', 'female', { birthDate: '1855', deathDate: '1930', partnerships: ['u1' as PartnershipId], childIds: [id('l')] }),
        p('l', 'Ludomír', 'Pastiňák', 'male', {
            birthDate: '1990', parentIds: [id('k'), id('r')],
            birthSourceIds: ['reg', 'idx'], citationMain: { birthSourceIds: 'reg' },
        }),
    ];
    const u1 = { id: 'u1' as PartnershipId, person1Id: id('k'), person2Id: id('r'), status: 'married', childIds: [id('l')] } as Partnership;
    return {
        version: 28,
        persons: Object.fromEntries(persons.map(x => [x.id, x])),
        partnerships: { u1 },
        sources: {
            reg: { id: 'reg', title: 'Matrika farnosti Pastiňákov', quality: 3 },
            idx: { id: 'idx', title: 'Rejstřík narozených', quality: 2 },
        },
    } as unknown as StromData;
}

function settings(): GiftSettings {
    return {
        cut: { recipients: [id('l')], depth: 2, branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), app: false, book: false, fan: false, gedcom: false },
        photos: false,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'cs', motif: 'xmas', salutation: 'Milý Ludomíre', message: 'Hezké svátky.', signature: 'Babička', date: '2026-12-20' },
    };
}

async function personPages(env: Partial<GiftPackageEnv>): Promise<Map<string, string>> {
    const r = await buildGiftPackage({
        data: tree(), settings: settings(), treeName: 'Pastiňák',
        env: { now: NOW, cover: () => '<html></html>', ...env },
    });
    const dec = new TextDecoder();
    const out = new Map<string, string>();
    for (const [path, bytes] of zipFiles(await blobBytes(r.blob))) {
        if (path.includes('/osoby/') && path.endsWith('.html')) out.set(path, dec.decode(bytes));
    }
    return out;
}

describe('gift package: the main citation ★ on the pages (spec 166 B-N5)', () => {
    it('with the gate, the deceased ancestor\'s page marks the main citation; without it, no page does', async () => {
        const withStar = await personPages({ citationMain: true });
        expect(withStar.size).toBeGreaterThan(0);
        const kvirin = [...withStar.values()].filter(h => h.includes('Kvirín'));
        expect(kvirin.some(h => h.includes(STAR))).toBe(true);
        const without = await personPages({});
        expect([...without.values()].some(h => h.includes(STAR))).toBe(false);
    });
});
