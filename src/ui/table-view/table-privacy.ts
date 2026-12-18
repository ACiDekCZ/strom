/**
 * The Table's export under the protection of the living (spec 151 §8):
 * the CSV/XLSX written from the protected data. A living person's row stays
 * (the list keeps its count and order), with the name as the mode leaves it
 * and the birth year only under "initials"; every other column is empty.
 * Unions and events go as the filter leaves them (a living partner's couple
 * without its details, the living's own events gone). Under "Leave out the
 * living" (P2) a living person has no row at all. The table on screen does
 * not change. The research's columns are read from the protected data too,
 * the texts of the research's items (a task, a sent request, the agent's
 * work, a conflict) naming the living as the file does (C4, spec 163 K1.4).
 */

import { protectedPersonIds, type PrivacyMode } from '../../privacy.js';
import { protectForOutput } from '../../output-privacy.js';
import { livingNames } from '../../gift-research-trace.js';
import { strings } from '../../strings.js';
import type { StromData } from '../../types.js';
import { researchTableEnv, type ResearchTableEnv, type ResearchTableInput } from './table-research.js';
import type { ColumnDef } from './table-columns.js';
import type { TableCsvInput } from './table-export.js';
import { buildTableModel, sameRow, type TableModel, type TableRow } from './table-model.js';

/** The columns a living person's row keeps: the name as protected, the birth (a year under "initials"), the list's # and Done. */
const LIVING_KEPT = new Set(['name', 'firstName', 'surname', 'birthSurname', 'marriedSurname', 'bDate', 'num', 'done']);

/** Whether a living person's row writes this column (the protected name and birth year, the list's lead columns). */
export function livingColumnKept(col: ColumnDef): boolean {
    return LIVING_KEPT.has(col.id);
}

/**
 * The export's input under `mode` (spec 151 §8). `regroup` recomputes the
 * groups over the protected model (a group's label is a cell's text, so it
 * must come from the protected data too). "Show everything": as it is.
 */
export function protectTableExport(
    input: TableCsvInput, mode: PrivacyMode, currentYear: number = new Date().getFullYear(),
    regroup?: (model: TableModel, rows: TableRow[]) => TableCsvInput['groups'],
): TableCsvInput {
    if (mode === 'full') return input;
    const full = input.model;
    const living = new Set<string>(protectedPersonIds(full.data, currentYear));
    const data = protectForOutput(full.data, mode, 'table', { year: currentYear });
    const ctx = full.ctx;
    const model = buildTableModel(data, {
        rev: full.rev, homeId: ctx.homeId, lang: ctx.lang, reliability: ctx.reliability, year: currentYear,
    });
    // The list's # and Done, the research's columns; never the findings (they would name the living).
    model.ctx.scope = ctx.scope;
    model.ctx.research = ctx.research ? protectedResearchEnv(ctx.research, data) : null;
    model.ctx.crossTree = ctx.crossTree;
    model.ctx.checks = null;
    const rows = input.rows.map(r => sameRow(model, r)).filter((r): r is TableRow => !!r);
    const groups = input.groups
        ? (regroup ? regroup(model, rows) : input.groups
            .map(g => ({ group: g.group, row: sameRow(model, g.row) }))
            .filter((g): g is { group: string; row: TableRow } => !!g.row))
        : input.groups;
    return {
        ...input, model, rows, groups,
        blank: (row, col) => row.kind === 'person' && living.has(row.id) && !livingColumnKept(col),
    };
}

/** Keys of the research's items holding numbers, ids and kinds, never a text (they stay as they are). */
const ID_KEYS = new Set([
    'id', 'person', 'partner', 'personIds', 'research', 'kind', 'state', 'fact', 'status', 'at', 'sentAt', 'house', 'family', 'host', 'pick', 'proposal', 'take',
]);

/** Every text of an item through `scrub`; ids, numbers and anything not plain data as they are. */
function scrubItem<T>(value: T, scrub: (text: string) => string, key = ''): T {
    if (ID_KEYS.has(key)) return value;
    if (typeof value === 'string') return scrub(value) as T;
    if (Array.isArray(value)) return value.map(v => scrubItem(v, scrub)) as T;
    if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = scrubItem(v, scrub, k);
        return out as T;
    }
    return value;
}

/**
 * The research's columns of a protected export (C4): the people as the protected data has them (a protected
 * living person has no research id there), the live items' texts naming the living as the file does.
 */
export function protectedResearchEnv(env: ResearchTableEnv, data: StromData): ResearchTableEnv {
    const scrub = livingNames(data, env.data, strings.giftTree.trace.omitted);
    const input = env.input;
    const conflictsOf = input.conflictsOf;
    const safe: ResearchTableInput = {
        ...input,
        ...(input.waiting ? { waiting: scrubItem(input.waiting, scrub) } : {}),
        ...(input.working ? { working: scrubItem(input.working, scrub) } : {}),
        ...(input.queue ? { queue: scrubItem(input.queue, scrub) } : {}),
        ...(input.review ? { review: scrubItem(input.review, scrub) } : {}),
        ...(conflictsOf ? { conflictsOf: id => { const list = conflictsOf(id); return list ? scrubItem(list, scrub) : list; } } : {}),
    };
    return researchTableEnv(data, safe);
}
