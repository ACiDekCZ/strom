/**
 * A large tree draws its cards in parts (src/card-drawing.ts): a card read
 * straight from the page may not be there yet. So every file that looks a
 * card up asks ensureCard()/ensureAllCards() first; the ones that need not
 * are named here with the reason.
 */
import { expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const NOT_NEEDED: Record<string, string> = {
    'src/ui/portrait-editor.ts': 'the sample card of its own dialog',
    'src/ui/import-next-ui.ts': 'the focused card: drawn first, before anything else',
    'src/ui/research-promo-ui.ts': 'the focused card: drawn first, before anything else',
    'src/ui/live-follow-ui.ts': 'only whether the bubble of a pointed card is open',
    'src/ui/misc.ts': 'the legend waits for the last card (cardsWaiting)',
};

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.name === '__tests__' ? [] : e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);

it('a card is looked up on the page only after it is asked for', () => {
    const bare = files('src').filter(f => {
        const src = readFileSync(f, 'utf8');
        return /querySelector(?:All)?(?:<[^>]*>)?\([^;]*?\.person-card/.test(src) && !/ensure(?:Card|AllCards)\(/.test(src);
    });
    expect(bare.sort()).toEqual(Object.keys(NOT_NEEDED).sort());
});
