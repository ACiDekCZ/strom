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

import { protectedHouseIds, protectedPersonIds, type PrivacyMode } from '../../privacy.js';
import { protectForOutput } from '../../output-privacy.js';
import { livingNames } from '../../gift-research-trace.js';
import { strings } from '../../strings.js';
import type { StromData } from '../../types.js';
import { researchTableEnv, type ResearchTableEnv, type ResearchTableInput } from './table-research.js';
import type { ColumnDef } from './table-columns.js';
import type { TableCsvInput } from './table-export.js';
import { buildTableModel, houseRowOf, sameRow, type HouseRow, type TableModel, type TableRow } from './table-model.js';
import { housePointState } from '../../house-bridge.js';
import { hasHousePortrait, surnamesOf, type HouseNumber, type TreeHouse } from '../../houses.js';
import { houseOutputFilter, housePrivacyContext, type HousePrivacyContext } from '../../house-privacy.js';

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
    const houses = input.type === 'houses' ? protectedHouseRows(full, model, mode, new Date(currentYear, 11, 31, 12)) : null;
    const rows = input.rows.map(r => (houses ? houses.get(r.id) : sameRow(model, r))).filter((r): r is TableRow => !!r);
    const groups = input.groups
        ? (regroup ? regroup(model, rows) : input.groups
            .map(g => ({ group: g.group, row: houses ? houses.get(g.row.id) : sameRow(model, g.row) }))
            .filter((g): g is { group: string; row: TableRow } => !!g.row))
        : input.groups;
    return {
        ...input, model, rows, groups,
        blank: (row, col) => row.kind === 'person' && living.has(row.id) && !livingColumnKept(col),
    };
}

/**
 * The rows of the Houses table as an output may write them (spec 198 K1.3), by house: what the house's page shows
 * outside the app (houseOutputFilter): no fact of the living nor of the last ~100 years, the period and the families
 * of the rest; a house with no fact left has no row. The living only counted ("Leave out the living": not even
 * that). A protected house without its name after the farm (protectedHouseIds), one with its location hidden by hand
 * without it. The model answers for its houses with the whole tree's order, look and research state.
 */
function protectedHouseRows(full: TableModel, model: TableModel, mode: PrivacyMode, now: Date): Map<string, HouseRow> {
    const data = full.data;
    const ctx = housePrivacyContext(data, now);
    const nameless = protectedHouseIds(data, now.getFullYear());
    const out = new Map<string, HouseRow>();
    for (const house of full.ctx.houses().all()) {
        const cut = protectedHouse(data, house, now, ctx, mode === 'omit', nameless.has(house.id));
        if (cut) out.set(house.id, houseRowOf(cut));
    }
    const info = full.ctx.houseInfo;
    model.ctx.houses = full.ctx.houses;
    model.ctx.houseInfo = {
        point: h => (data.houses?.[h.id]?.hideLocation ? 'none' : info?.point(h) ?? housePointState(null, null, !!data.houses?.[h.id]?.location, null)),
        look: h => info?.look(h) ?? hasHousePortrait(data.houses?.[h.id]),
        state: h => info?.state(h) ?? null,
    };
    return out;
}

function protectedHouse(data: StromData, house: TreeHouse, now: Date, ctx: HousePrivacyContext, omitLiving: boolean, nameless: boolean): TreeHouse | null {
    const shown = houseOutputFilter(house, null, data, now, ctx, omitLiving ? { omitLiving } : {});
    if (!shown.facts.length) return null;
    const years = shown.facts.map(f => f.year).filter((y): y is number => y !== undefined);
    const of = new Set(shown.facts.map(f => f.personId));
    const { name, period: _p, ...rest } = house;
    // A number known only from the last ~100 years would say where the people left out live.
    const old = (n: HouseNumber): boolean => n.from !== undefined && n.from < ctx.from;
    return {
        ...rest,
        ...(name && !nameless ? { name } : {}),
        numbers: shown.hidden.facts ? house.numbers.filter(old) : house.numbers,
        facts: [...shown.facts],
        surnames: surnamesOf(data, house.personIds.filter(id => of.has(id))),
        ...(years.length ? { period: { from: Math.min(...years), to: Math.max(...years) } } : {}),
        persons: shown.persons.length,
        personIds: shown.persons.map(p => p.personId),
        marriedIn: house.marriedIn.filter(m => of.has(m.personId)),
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
