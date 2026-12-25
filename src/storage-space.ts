/**
 * How full the browser's storage is, for everything that gives space back by
 * itself: the backups (snapshots.ts) and the images loaded from the research
 * (research-images.ts) follow the same two limits.
 */

/** Browser storage this full (usage / quota) is nearly full: the app gives space back. */
export const STORAGE_PRESSURE_RATIO = 0.8;

/** The full storage counts as freed only this far below; between the two nothing changes. */
export const STORAGE_FREED_RATIO = 0.7;

/** The browser's storage estimate, or null when unknown. */
export async function storageEstimate(): Promise<{ usage?: number; quota?: number } | null> {
    try {
        const nav = typeof navigator !== 'undefined'
            ? navigator as { storage?: { estimate?: () => Promise<{ usage?: number; quota?: number }> } }
            : undefined;
        return (await nav?.storage?.estimate?.()) ?? null;
    } catch {
        return null;
    }
}
