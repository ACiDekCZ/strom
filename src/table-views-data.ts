/**
 * Saved views of the Table view as the tree stores them (spec 073 §9.1,
 * data version 17): reading them back from any stored or imported tree. No
 * DOM and nothing of the table itself, so the data layer can use it.
 *
 * A malformed view is dropped, a malformed part of a view is left out (a
 * column without an id, a sort key without a column); a row type the app
 * does not know is no view at all. The table checks the column ids and the
 * filter's items against its own catalog when it opens a view.
 */

import type { StromData, TableGroupKey, TableView, TableViewRowType } from './types.js';
import { mergeViewsIn, withFields } from './ged-lists.js';

export const TABLE_VIEW_ROW_TYPES: readonly TableViewRowType[] = ['persons', 'unions', 'events', 'sources', 'houses'];

/** Every value the Table can group by (spec 084 §10, §11); a stored grouping by anything else is dropped. */
export const TABLE_GROUP_KEYS: readonly TableGroupKey[] = [
    'lines', 'rod', 'surname', 'bPlace', 'bCentury', 'bDecade', 'gen', 'sex', 'occ',
    'addedDay', 'addedMonth', 'addedYear', 'done',
    'wDecade', 'wPlace', 'uRods', 'kids',
    'evType', 'evDecade', 'evPlace',
    'hTown',
];

function isObject(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strings(v: unknown): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [];
}

/** One stored view as the app can use it, or null. */
export function sanitizeTableView(raw: unknown): TableView | null {
    if (!isObject(raw)) return null;
    const { id, name, rowType } = raw;
    if (typeof id !== 'string' || !id || typeof name !== 'string' || !name.trim()) return null;
    if (typeof rowType !== 'string' || !TABLE_VIEW_ROW_TYPES.includes(rowType as TableViewRowType)) return null;
    const columns = (Array.isArray(raw.columns) ? raw.columns : [])
        .filter(isObject)
        .filter(c => typeof c.id === 'string' && c.id !== '')
        .map(c => (typeof c.width === 'number' && Number.isFinite(c.width) && c.width > 0
            ? { id: c.id as string, width: Math.round(c.width) }
            : { id: c.id as string }));
    const pinned = typeof raw.pinned === 'number' && Number.isFinite(raw.pinned) ? Math.max(0, Math.floor(raw.pinned)) : 1;
    const filterRaw = isObject(raw.filter) ? raw.filter : {};
    const items = (Array.isArray(filterRaw.items) ? filterRaw.items : []).filter(isObject).map(i => ({ ...i }));
    const sort = (Array.isArray(raw.sort) ? raw.sort : [])
        .filter(isObject)
        .filter(s => typeof s.col === 'string' && s.col !== '')
        .map(s => ({ col: s.col as string, dir: (s.dir === -1 ? -1 : 1) as 1 | -1 }));
    const view: TableView = {
        id, name: name.trim(), rowType: rowType as TableViewRowType,
        columns, pinned,
        collapsedGroups: strings(raw.collapsedGroups),
        coverageRow: raw.coverageRow !== false,
        filter: { op: 'and', items },
        sort,
        updated: typeof raw.updated === 'string' ? raw.updated : '',
    };
    if (isObject(raw.unions)) view.unions = { collapsed: raw.unions.collapsed === true, except: strings(raw.unions.except) };
    // v22 (spec 084): one list's rows only (not for sources and houses) and the grouping.
    if (isObject(raw.scope) && typeof raw.scope.listId === 'string' && raw.scope.listId && view.rowType !== 'sources' && view.rowType !== 'houses') {
        view.scope = { listId: raw.scope.listId };
    }
    if (isObject(raw.group) && typeof raw.group.by === 'string' && TABLE_GROUP_KEYS.includes(raw.group.by as TableGroupKey)) {
        view.group = { by: raw.group.by as TableGroupKey, collapsed: strings(raw.group.collapsed) };
    }
    return view;
}

/** The stored views as the app can use them (one per id, the first wins); undefined when none. */
export function sanitizeTableViews(raw: unknown): TableView[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const seen = new Set<string>();
    const out: TableView[] = [];
    for (const r of raw) {
        const v = sanitizeTableView(r);
        if (!v || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push(v);
    }
    return out.length ? out : undefined;
}

/**
 * The saved views are the tree's own: a version the research sends keeps
 * the previous state's, unless it carries them (its `_STROM_VIEWS` mark,
 * spec 168 U3): then merged item by item (src/ged-lists.ts). Returns `next`
 * itself when nothing changes.
 */
export function keepTableViews(next: StromData, previous: StromData): StromData {
    if (!next.appRecordsIn?.views && (next.tableViews?.length || !previous.tableViews?.length) && !previous.tableViewsDeleted?.length) return next;
    return withFields({ ...next }, mergeViewsIn(next, previous));
}
