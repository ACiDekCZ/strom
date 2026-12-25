/**
 * Before every file of the "shared" project (vitest.config.ts): the language,
 * the one state its files may change, as the app has it at the start.
 */
import { setLanguage } from '../../strings.js';

setLanguage('en');
