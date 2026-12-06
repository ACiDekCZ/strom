/**
 * The gift's book and the ancestor fan page (spec 169 D1, §7): off until the giver turns it on in the book; on,
 * its centre is the recipient (the book's main person), never a centre remembered from another book; the look as
 * the package is given it. Invented data.
 */

import { describe, expect, it } from 'vitest';
import { buildGiftPackage, type GiftPackageEnv } from '../gift-package.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import type { PersonId, StromData } from '../types.js';
import { blobBytes, zipFiles } from './helpers/zip-read.js';

const NOW = new Date(2026, 10, 20, 12, 0, 0);

/** The Ravelsk line: Odric (1801–1871) ⚭ Mirela, Tobiah (1830–1899), Senna (1862–1931), Halvard (1921–2010), Ivo (b. 1955, the recipient). */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            od: { ...base, id: 'od', firstName: 'Odric', lastName: 'Ravelsk', gender: 'male', birthDate: '1801', deathDate: '1871', partnerships: ['u1'], childIds: ['to'] },
            mi: { ...base, id: 'mi', firstName: 'Mirela', lastName: 'Ravelsk', gender: 'female', birthDate: '1805', deathDate: '1870', partnerships: ['u1'], childIds: ['to'] },
            to: { ...base, id: 'to', firstName: 'Tobiah', lastName: 'Ravelsk', gender: 'male', birthDate: '1830', deathDate: '1899', partnerships: ['u2'], parentIds: ['od', 'mi'], childIds: ['se'] },
            se: { ...base, id: 'se', firstName: 'Senna', lastName: 'Ravelsk', gender: 'male', birthDate: '1862', deathDate: '1931', partnerships: ['u3'], parentIds: ['to'], childIds: ['ha'] },
            ha: { ...base, id: 'ha', firstName: 'Halvard', lastName: 'Ravelsk', gender: 'male', birthDate: '1921', deathDate: '2010', partnerships: ['u4'], parentIds: ['se'], childIds: ['iv'] },
            iv: { ...base, id: 'iv', firstName: 'Ivo', lastName: 'Ravelsk', gender: 'male', birthDate: '1955', parentIds: ['ha'] },
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'od', person2Id: 'mi', status: 'married', childIds: ['to'] },
            u2: { id: 'u2', person1Id: 'to', person2Id: '', status: 'married', childIds: ['se'] },
            u3: { id: 'u3', person1Id: 'se', person2Id: '', status: 'married', childIds: ['ha'] },
            u4: { id: 'u4', person1Id: 'ha', person2Id: '', status: 'married', childIds: ['iv'] },
        },
    } as unknown as StromData;
}

async function giftBook(env: Partial<GiftPackageEnv>): Promise<string> {
    const settings: GiftSettings = {
        cut: { recipients: ['iv' as PersonId], depth: 'all', branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), app: false, pages: false, fan: false, gedcom: false, book: true },
        photos: false,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'en', motif: 'xmas', salutation: 'Dear Ivo', message: 'Happy holidays.', signature: 'Gran', date: '2026-12-20' },
    };
    const r = await buildGiftPackage({ data: tree(), settings, treeName: 'Ravelsk', env: { now: NOW, cover: () => '<html></html>', ...env } });
    const dec = new TextDecoder();
    for (const [path, bytes] of zipFiles(await blobBytes(r.blob))) {
        const text = path.endsWith('.html') ? dec.decode(bytes) : '';
        if (text.includes('id="book-title-page"')) return text;
    }
    return '';
}

describe('the gift\'s book and the ancestor fan (spec 169 D1, §7)', () => {
    it('off by default: no fan page', async () => {
        const html = await giftBook({});
        expect(html).toContain('id="book-title-page"');
        expect(html).not.toContain('id="book-fan"');
    });

    it('turned on in the book: the recipient in the centre, not the centre remembered from another book', async () => {
        const html = await giftBook({ book: { parts: { fan: true }, fanCenter: 'to' as PersonId }, bookFanLook: { style: 'mono', kekule: false } });
        expect(html).toContain('id="book-fan"');
        // Ivo's father is ancestor 2; with Tobiah in the centre it would be Odric.
        expect(html).toMatch(/data-fan-ahnentafel="2" data-fan-person="ha"/);
        expect(html).not.toMatch(/data-fan-ahnentafel="2" data-fan-person="od"/);
    });
});
