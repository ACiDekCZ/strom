import { test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { webkit } from 'playwright';
import { detailScrollTests } from './timeline-detail-scroll.js';

/**
 * The Timeline's detail scrolls itself, in WebKit (desktop). WebKit needs
 * `npx playwright install webkit`; CI installs Chromium only, so there it skips.
 */
const hasWebkit = (() => { try { return existsSync(webkit.executablePath()); } catch { return false; } })();
test.use({ browserName: 'webkit' });
test.skip(!hasWebkit, 'WebKit is not installed (npx playwright install webkit)');

detailScrollTests();
