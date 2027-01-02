/**
 * @vitest-environment node
 *
 * Each of these files loads on its own, first of all and without a browser: the
 * research's tests read the app so, and an import that closes a circle through
 * the data layer shows only in what is loaded first.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const FILES: Record<string, () => Promise<unknown>> = {
    'data.ts': () => import('../data.js'),
    'ged-parser.ts': () => import('../ged-parser.js'),
    'ged-exporter.ts': () => import('../ged-exporter.js'),
    'research-link.ts': () => import('../research-link.js'),
    'person-name.ts': () => import('../person-name.js'),
    'privacy.ts': () => import('../privacy.js'),
    'person-lists.ts': () => import('../person-lists.js'),
    'tree-held.ts': () => import('../tree-held.js'),
};

describe('loaded first, outside a browser', () => {
    beforeEach(() => { vi.resetModules(); });
    for (const [name, load] of Object.entries(FILES)) {
        it(name, async () => {
            expect(typeof document).toBe('undefined');
            await expect(load()).resolves.toBeTruthy();
        }, 60_000);
    }
});
