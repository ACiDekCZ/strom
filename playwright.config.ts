import { defineConfig, devices } from '@playwright/test';
import { basename } from 'node:path';
import { LOCAL_ONLY_SPECS } from './scripts/test-shards.mjs';

/**
 * Each checkout gets its own port: the main one keeps 8199, a worktree
 * (e.g. ../strom-beta) derives one from its folder name. With
 * reuseExistingServer a shared port would let one checkout's run silently test
 * the other checkout's strom.html. E2E_PORT overrides.
 */
function e2ePort(): number {
    if (process.env.E2E_PORT) return Number(process.env.E2E_PORT);
    const dir = basename(process.cwd());
    if (dir === 'Strom') return 8199;
    let hash = 0;
    for (const ch of dir) hash = (hash * 31 + ch.charCodeAt(0)) % 700;
    return 8200 + hash;
}
const PORT = e2ePort();

/**
 * End-to-end tests run against the real single-file build, served by
 * http-server from e2e-dist/: globalSetup copies strom.html there when a run
 * starts, so a build made during the run does not change what is tested.
 * `npm run test:e2e` (scripts/e2e.sh: one heavy run at a time on this
 * computer) builds first, then runs these. Each test
 * gets a fresh browser context (clean IndexedDB), and the locale is forced to
 * en-US so the (system-language) UI is deterministically English; a few tests
 * override the locale to cs-CZ.
 */
export default defineConfig({
    testDir: './e2e',
    // Not on CI, on purpose (they only skipped there, and were listed as files
    // with no test run):
    // - mobile-webkit: needs WebKit, and CI installs Chromium only. WebKit's
    //   system libraries (GStreamer & co.) are an apt install on every shard,
    //   the step that once took up to 5 minutes. Run it locally after
    //   `npx playwright install webkit`; the Android phone (Chromium,
    //   mobile-android.spec.ts) covers the same screens on CI.
    // - research-real-bridge: needs a real research release installed by its
    //   own install.sh (STROM_E2E_ADOPT_BRIDGE, STROM_E2E_RELEASES), which only
    //   a computer with the research's release folders has.
    // - decide-real-bridge: needs a running bridge of a synthetic research
    //   (STROM_E2E_DECIDE_BRIDGE); it skips itself without one.
    testIgnore: process.env.CI ? LOCAL_ONLY_SPECS.map((f) => `**/${f}`) : [],
    globalSetup: './e2e/global-setup.ts',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    // One retry on CI: a flake does not stop a deploy, and the run reports it
    // as "flaky" (the workflow puts the count in the job summary).
    retries: process.env.CI ? 1 : 0,
    // CI runs the suite in 12 shards (deploy.yml); a GitHub runner has 4 vCPUs,
    // and 4 Chromium workers on it overloaded it into flakes — 3 per shard.
    // Locally E2E_WORKERS overrides Playwright's default (half the cores).
    workers: process.env.CI ? 3 : process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : undefined,
    reporter: process.env.CI
        ? [['list'], ['json', { outputFile: 'e2e-results.json' }]]
        : [['list']],
    timeout: 30_000,
    use: {
        baseURL: `http://localhost:${PORT}/strom.html`,
        locale: 'en-US',
        // No animations: a glide or a fade still running when a test acts
        // was the main cause of flakes. Specs that check the motion itself
        // switch it back with page.emulateMedia({ reducedMotion: 'no-preference' }).
        contextOptions: { reducedMotion: 'reduce' },
        screenshot: 'only-on-failure',
        // A full trace (DOM snapshots before and after every action, a
        // screencast) more than doubled the CPU the suite takes, for every
        // test, though only a failing one keeps it: the main cost of a run on
        // a shared machine, and of the load flakes that came with it.
        // CI retries a failure once, and that retry records the full trace.
        // Locally (no retries) a failure keeps a light trace: the actions with
        // their timing and call logs, console, network and the sources, and
        // the failure screenshot beside it. E2E_TRACE=full keeps the full
        // trace of a failure; `--trace on` records every test.
        trace: process.env.CI
            ? 'on-first-retry'
            : process.env.E2E_TRACE === 'full'
                ? 'retain-on-failure'
                : { mode: 'retain-on-failure', snapshots: false, screenshots: false },
    },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ],
    webServer: {
        // Up before globalSetup copies the build in: ready by the folder's listing.
        command: `mkdir -p e2e-dist && npx http-server e2e-dist -p ${PORT} -c-1 --silent`,
        url: `http://localhost:${PORT}/`,
        reuseExistingServer: !process.env.CI,
        timeout: 30_000,
    },
});
