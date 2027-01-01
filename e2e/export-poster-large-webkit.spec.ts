/** The poster of a tree of thousands of cards in WebKit (Safari). CI installs Chromium only, so there it skips. */

import { test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { webkit } from 'playwright';
import { printsWholeLargePoster } from './large-poster.js';

const hasWebkit = (() => { try { return existsSync(webkit.executablePath()); } catch { return false; } })();
test.skip(!hasWebkit, 'WebKit is not installed here');
test.use({ browserName: 'webkit' });

test('a poster of more than three thousand cards at its full size opens the print', async ({ page }) => {
    await printsWholeLargePoster(page);
});
