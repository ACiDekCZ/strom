import { test } from '@playwright/test';
import { k062Tests } from './verify-k062.js';

/** K062 (spec 066 K7.3–K7.5) in Chromium; WebKit: verify-k062-webkit.spec.ts. */
k062Tests(test);
