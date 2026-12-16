/**
 * Every dialog of the page template has a name for screen readers (audit of
 * 16. 12. 2026, point 8): "Set password" and the alert had a visible heading
 * but a dialog role without a name, and the gender buttons were an unnamed
 * group. Dialogs built per open get the name of their first heading as they
 * open (ensureDialogName in src/ui/dialog-focus.ts).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname;
const html = readFileSync(join(root, 'index.html'), 'utf8');
const ids = new Set([...html.matchAll(/<[a-zA-Z][^>]*?\sid="([^"]+)"/g)].map(m => m[1]));

/** The opening tags carrying `role="<role>"`. */
function tagsWithRole(role: string): string[] {
    return [...html.matchAll(new RegExp(`<[a-zA-Z][^>]*\\brole="${role}"[^>]*>`, 'g'))].map(m => m[0]);
}

function attr(tag: string, name: string): string | null {
    return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
}

describe('index.html dialog names', () => {
    it('every dialog is named by an element that exists, or by aria-label', () => {
        const dialogs = tagsWithRole('dialog');
        expect(dialogs.length).toBeGreaterThan(40);
        const unnamed = dialogs.filter(tag => {
            // data-i18n-aria-label: the translated aria-label set as the page starts.
            if (attr(tag, 'aria-label') || attr(tag, 'data-i18n-aria-label')) return false;
            const by = attr(tag, 'aria-labelledby');
            return !by || !by.split(/\s+/).every(id => ids.has(id));
        });
        expect(unnamed).toEqual([]);
    });

    it('the alert/confirm dialog is described by its message', () => {
        const box = tagsWithRole('dialog').find(tag => attr(tag, 'aria-labelledby') === 'confirm-title');
        expect(box).toBeDefined();
        expect(attr(box!, 'aria-describedby')).toBe('confirm-message');
    });

    it('the gender buttons of the person dialog are a named group', () => {
        const group = /<div[^>]*\bid="gender-segment"[^>]*>/.exec(html)?.[0] ?? '';
        expect(attr(group, 'aria-labelledby')).toBe('gender-label');
        expect(ids.has('gender-label')).toBe(true);
    });
});
