/**
 * The backups and the shares' baselines older versions wrote, kept in today's
 * smaller form: in the background a while after the start, and after an
 * unlock. One run at a time, in one tab (the pool's lock guards each record).
 */

import { convertOldBaselines } from './share-baselines.js';
import { convertOldSnapshots } from './snapshots.js';
import { collectPoolGarbage } from './media-pool.js';

let running: Promise<void> | null = null;

export function convertOldRecords(): Promise<void> {
    running ??= (async () => {
        const baselines = await convertOldBaselines();
        await convertOldSnapshots();
        // Images stored for a record that then could not be written.
        if (baselines) await collectPoolGarbage();
    })().catch(err => console.warn('Converting older records failed', err)).finally(() => { running = null; });
    return running;
}
