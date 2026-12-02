import { test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { webkit } from 'playwright';
import { k062Tests } from './verify-k062.js';

/**
 * K062 (spec 066 K7.3–K7.5) in WebKit (desktop Safari's engine). WebKit runs where it is installed
 * (`npx playwright install webkit`); CI installs Chromium only, so there it skips.
 */
const hasWebkit = (() => { try { return existsSync(webkit.executablePath()); } catch { return false; } })();
test.skip(!hasWebkit, 'WebKit is not installed here');
test.use({ browserName: 'webkit' });

k062Tests(test);
