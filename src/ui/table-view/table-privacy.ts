/**
 * The Table's export under the protection of the living (spec 151 §8):
 * the CSV/XLSX written from the protected data. A living person's row stays
 * (the list keeps its count and order), with the name as the mode leaves it
 * and the birth year only under "initials"; every other column is empty.
 * Unions and events go as the filter leaves them (a living partner's couple
 * without its details, the living's own events gone). Under "Leave out the
 * living" (P2) a living person has no row at all. The table on screen does
 * not change.
 */

import { applyOutputPrivacy, protectedPersonIds, type PrivacyMode } from '../../privacy.js';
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
    const data = applyOutputPrivacy(full.data, mode, currentYear);
    const ctx = full.ctx;
    const model = buildTableModel(data, {
        rev: full.rev, homeId: ctx.homeId, lang: ctx.lang, reliability: ctx.reliability, year: currentYear,
    });
    // The list's # and Done, the research's columns; never the findings (they would name the living).
    model.ctx.scope = ctx.scope;
    model.ctx.research = ctx.research;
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
