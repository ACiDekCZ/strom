import { defineConfig } from 'vitest/config';
import { sharedUnitFiles } from './scripts/unit-shared.mjs';
import { faultOf } from './src/__tests__/helpers/app-faults.js';
import { frozenUndoPlugin } from './src/__tests__/helpers/undo-frozen.mjs';

/** Files with no global state read the app's modules once per worker (scripts/unit-shared.mjs). */
const shared = sharedUnitFiles(import.meta.dirname);

const fault = process.env.STROM_E3_FAULT;

export default defineConfig({
    // An edit never changes a state Undo goes back to: in the tests it cannot.
    plugins: [frozenUndoPlugin(fault, fault ? faultOf(fault) : undefined)],
    test: {
        globals: true,
        experimental: {
            // Transformed modules kept on disk between runs (node_modules/
            // .experimental-vitest-cache, keyed by each module's content): a
            // local run no longer transforms strings.ts (2 MB) and the rest of
            // the sources anew, about half of a run's import time (paired runs,
            // 18 Nov 2026: 172 -> 104 s and 251 -> 214 s). CI keeps the
            // folder between runs with actions/cache (deploy.yml, unit job).
            fsModuleCache: true,
        },
        projects: [
            { extends: true, test: { name: 'own', include: ['src/**/__tests__/**/*.test.ts'], exclude: shared } },
            {
                extends: true,
                test: {
                    name: 'shared', include: shared, isolate: false,
                    setupFiles: ['src/__tests__/helpers/shared-setup.ts'],
                },
            },
        ],
    },
});
