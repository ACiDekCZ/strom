import { test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { webkit } from 'playwright';
import { steadySearchTests } from './search-steady.js';

/**
 * The search of the tree never changes under the hand, in WebKit at a phone's width. WebKit needs
 * `npx playwright install webkit`; CI installs Chromium only, so there it skips.
 */
const hasWebkit = (() => { try { return existsSync(webkit.executablePath()); } catch { return false; } })();
test.use({ browserName: 'webkit' });
test.skip(!hasWebkit, 'WebKit is not installed (npx playwright install webkit)');

steadySearchTests([390]);
