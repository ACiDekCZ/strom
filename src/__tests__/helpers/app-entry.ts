/**
 * The part of the app the storage safety net runs (spec 160, E3): the data and
 * their stores through their public calls, without the screen. Bundled by
 * app-page.ts once per test file, run anew for each window.
 */
export { DataManager, migrateData } from '../../data.js';
export { TreeManager } from '../../tree-manager.js';
export { StorageManager } from '../../storage.js';
export { AuditLogManager } from '../../audit-log.js';
export { SettingsManager } from '../../settings.js';
export { CryptoSession } from '../../crypto.js';
export { switchEncryption } from '../../encryption-switch.js';
export { exportToGedcom } from '../../ged-exporter.js';
export { parseGedcom, convertToStrom } from '../../ged-parser.js';
export { createSnapshot, listSnapshots, getSnapshotPayload } from '../../snapshots.js';
export { diffByPerson, diffOther, otherRowCount } from '../../research-changes.js';
export { contentFingerprint } from '../../research-link.js';
export { expandedData } from '../../image-expand.js';
export { saveBaseline, loadBaseline } from '../../share-baselines.js';
export { createMergeState } from '../../merge/matching.js';
export { executeMerge } from '../../merge/executor.js';
export { onTreeSavedElsewhere } from '../../tab-sync.js';
export { collectPoolGarbage } from '../../media-pool.js';
export { keepFetchedImages } from '../../stored-images.js';
export { writeRestore } from '../../merge/write.js';
