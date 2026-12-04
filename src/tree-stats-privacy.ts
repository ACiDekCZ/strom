/**
 * The Statistics' CSV under the protection of the living (spec 151, C8): a
 * file leaves the app, so a scope with protected living people is counted
 * without them under every mode but "Full details" (a value only a living
 * person has would name them), and the file says how many it left out and
 * under which mode. The table on screen does not change.
 */

import { protectedPersonIds, type PrivacyMode } from './privacy.js';
import { protectForOutput } from './output-privacy.js';
import { statsTable, type StatsContext, type StatsOptions, type StatsTable, type StatsTopic } from './tree-stats.js';
import type { PersonId, StromData } from './types.js';

export interface StatsExport {
    /** The table the file is written from: `shown`'s table, or one counted without the living. */
    table: StatsTable;
    /** The protected living people of the scope left out of the counts (0: the table as shown). */
    living: number;
    /** The tree the file's own texts (the scope's person) name people from. */
    names: StromData;
}

/** The table a CSV of `topic` over `ids` is written from under `mode` (`shown`: the table on screen). */
export function statsExport(
    data: StromData, ids: readonly PersonId[], shown: StatsTable, opts: StatsOptions, ctx: StatsContext,
    mode: PrivacyMode, year: number,
): StatsExport {
    if (mode === 'full') return { table: shown, living: 0, names: data };
    const protectedIds = new Set<string>(protectedPersonIds(data, year));
    const kept = ids.filter(id => !protectedIds.has(id));
    const names = protectForOutput(data, mode, 'statsCsv', { year });
    if (kept.length === ids.length) return { table: shown, living: 0, names };
    return { table: statsTable(data, kept, shown.topic, opts, ctx), living: ids.length - kept.length, names };
}
