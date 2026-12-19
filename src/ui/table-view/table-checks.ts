/**
 * Table view (spec 073 §7): the tree's findings on the cells.
 *
 * The Data quality check (`validateTreeData`) runs once for the whole tree;
 * each finding is mapped here to the cells it is about (§7.2): its people's
 * rows, the column the type names (or the fact its `field` names) and, for a
 * finding of a union, that union's cells. A finding marked "Not an error"
 * (`qualityDismissed`, the same marks Data quality reads) stays on its cells
 * as "unusual" (☆) and is no longer counted as a finding (§7.5).
 *
 * The Findings, Highest level and Unusual columns read the person's summary.
 * Nothing here touches the DOM.
 */

import type { ValidationIssue } from '../../validation.js';
import { qualityFinding, qualityFindingKey } from '../../validation.js';
import { dismissedKeys } from '../../quality-dismiss.js';
import { placeKey } from '../../places.js';
import { participantName } from '../../godparents.js';
import { findDivergentShares, shareDivergence, type ShareDivergence, type SharedEventCommonField } from '../../shared-events.js';
import { divergentCopies, fieldsOfCopy } from '../../shared-divergence.js';
import { type ParticipantRole, type Partnership, type PartnershipId, type Person, type ResearchConflict, type StromData } from '../../types.js';
import { parentSlots } from '../../model-values.js';
import type { CellSeverity, EventRow, PersonRow, TableModel, TableRow } from './table-model.js';
import { personGodparents } from './table-events.js';
import { lineCell, type GridLine } from './table-subrows.js';
import type { ColumnDef } from './table-columns.js';

/** One cell a finding is about: a row of People, Unions or Events, a column, the union of a union column. */
export interface CheckTarget {
    rows: 'persons' | 'unions' | 'events';
    /** The person's or the union's id; an event row's: `l:<person>:<event>` (a person's event). */
    id: string;
    /**
     * The column id; in the Unions table a partner's column is `age@<person>`,
     * `rec@<person>` (resolved against the row's Partner 1 and 2 when looked up).
     */
    col: string;
    /** People table: the union a union column of the row belongs to. */
    union?: string;
}

/** A finding as the cells see it. */
export interface CellFinding {
    issue: ValidationIssue;
    /** The finding's key (qualityFindingKey): what "Not an error" marks. */
    key: string;
    dismissed: boolean;
    /** The mark: the finding's level, `unusual` when marked "Not an error". */
    severity: CellSeverity;
}

/** A person's findings (§7.2 "all": Findings, Highest level, Unusual). */
export interface PersonFindings {
    /** Findings still reported (not marked "Not an error"), traces included. */
    n: number;
    /** The highest level of those; null when there is none. */
    top: 'error' | 'warning' | 'info' | null;
    /** Findings marked "Not an error". */
    unusual: number;
}

const RANK: Record<CellSeverity, number> = { error: 3, warning: 2, info: 1, unusual: 0 };

/** Which mark wins in one cell: a reported finding by its level, a marked one last. */
export function severityRank(s: CellSeverity): number {
    return RANK[s];
}

/** Event columns of the People table by the event's type (§7.2: eventBeforeBirth, eventAfterDeath). */
const EVENT_COLUMNS: Readonly<Record<string, string>> = {
    occupation: 'occ', residence: 'res', religion: 'rel', military: 'mil', emigration: 'emi', education: 'edu',
    baptism: 'bapDate', burial: 'burDate',
};

/** Place columns (§7.2 placeSpelling): every place cell whose value is the place. */
const PLACE_COLUMNS: ReadonlySet<string> = new Set(['bPlace', 'bapPlace', 'wPlace', 'divPlace', 'dPlace', 'burPlace', 'evPlace']);

/** The Events table's participant columns and their roles (§14.1, recurringGodparent). */
const PARTICIPANT_ROLE: Readonly<Record<string, ParticipantRole>> = {
    godparents: 'godparent', witnesses: 'witness', officiants: 'officiant', others: 'other',
};

/** The types about a parent's age at a child's birth: the mark goes on the child's Father's / Mother's age. */
const PARENT_AGE_TYPES: ReadonlySet<string> = new Set([
    'parentYoungerThanChild', 'parentTooYoung', 'parentTooOld',
    'motherTooYoung16', 'motherTooOld45', 'fatherTooYoung18', 'fatherTooOld60',
]);

/** The types about a person's age at a wedding (§7.2): the age cells of the union, the date for a wedding out of the lifespan. */
const WEDDING_TYPES: ReadonlySet<string> = new Set(['weddingBeforeBirth', 'weddingAfterDeath', 'childMarriage', 'marriageUnder16']);

function otherOf(u: Partnership | undefined, id: string): string | null {
    if (!u) return null;
    return u.person1Id === id ? u.person2Id : u.person2Id === id ? u.person1Id : null;
}

/** Father's or Mother's age column of a child for one of its parents (the slots the table reads, parentSlots). */
function parentAgeColumn(data: StromData, child: Person | undefined, parentId: string): string | null {
    if (!child) return null;
    const parents = child.parentIds.map(id => data.persons[id]).filter((p): p is Person => !!p);
    const [father, mother] = parentSlots(parents);
    if (mother?.id === parentId) return 'mAge';
    if (father?.id === parentId) return 'fAge';
    return null;
}

/**
 * The cells a finding is about (§7.2). A place written several ways is
 * matched by the cell's value instead (placeSpelling, see CheckIndex). Types
 * with no cell of their own (cycles, references…) give none: the finding is
 * seen in the Findings column of its people.
 */
export function issueTargets(issue: ValidationIssue, data: StromData,
    divergence: (shareId: string) => ShareDivergence | null = id => shareDivergence(data, id)): CheckTarget[] {
    if (issue.type === 'sharedCopiesDiffer') return sharedTargets(issue, divergence);
    const ids = issue.personIds ?? [];
    const uid = issue.partnershipIds?.[0];
    const u = uid ? data.partnerships[uid] : undefined;
    const P = (id: string | null | undefined, col: string | null, union?: string): CheckTarget[] =>
        id && col ? [{ rows: 'persons', id, col, ...(union ? { union } : {}) }] : [];
    const U = (col: string): CheckTarget[] => (uid && u ? [{ rows: 'unions', id: uid, col }] : []);
    const t = issue.type;
    if (t === 'deathBeforeBirth') return [...P(ids[0], 'bDate'), ...P(ids[0], 'dDate'), ...P(ids[0], 'dAge')];
    if (t === 'implausibleLifespan') return P(ids[0], 'dAge');
    if (WEDDING_TYPES.has(t)) {
        const p = ids[0];
        if (!p || !uid) return [];
        const q = otherOf(u, p);
        const dated = t === 'weddingBeforeBirth' || t === 'weddingAfterDeath';
        return [
            ...(dated ? P(p, 'wDate', uid) : []), ...P(p, 'wAge', uid), ...P(q, 'pAge', uid),
            ...(dated ? U('wDate') : []), ...U(`age@${p}`),
        ];
    }
    if (t === 'childAfterMotherDeath' || t === 'childAfterFatherDeath' || t === 'childAfterParentDeath') {
        const [child, parent] = ids;
        return [...P(child, 'bDate'), ...P(child, parentAgeColumn(data, data.persons[child], parent)), ...P(parent, 'dDate')];
    }
    if (PARENT_AGE_TYPES.has(t)) {
        const [parent, child] = ids;
        return P(child, parentAgeColumn(data, data.persons[child], parent));
    }
    if (t === 'recordedAgeMismatch') {
        const p = ids[0];
        if (issue.field === 'death') return [...P(p, 'dAgeRec'), ...P(p, 'dAgeDiff')];
        if (issue.field !== 'wedding' || !p || !uid) return [];
        const q = otherOf(u, p);
        return [...P(p, 'wAgeRec', uid), ...P(p, 'wAgeDiff', uid), ...P(q, 'pAgeRec', uid), ...P(q, 'pAgeDiff', uid), ...U(`rec@${p}`)];
    }
    if (t === 'eventBeforeBirth' || t === 'eventAfterDeath') {
        return [...P(ids[0], issue.field ? EVENT_COLUMNS[issue.field] ?? null : null), ...eventTargets(issue, data)];
    }
    if (t === 'partnerAgeGap') {
        if (!uid) return [];
        return [...ids.flatMap(id => P(id, 'partner', uid)), ...U('p2')];
    }
    if (t === 'possibleDuplicate' || t === 'sameNameSibling') return ids.flatMap(id => P(id, 'name'));
    // Spec 196: the date an alternative record differs from, both siblings' births, the wife's birth surname.
    if (t === 'altBirthDiffers') return P(ids[0], 'bDate');
    if (t === 'altDeathDiffers') return P(ids[0], 'dDate');
    if (t === 'siblingsTooClose') return ids.flatMap(id => P(id, 'bDate'));
    if (t === 'surnameAsHusband') return [...P(ids[0], 'name'), ...P(ids[0], 'birthSurname')];
    return [];
}

/** The Events table's column of a common field of a shared event (4b). */
const SHARED_FIELD_COLUMN: Readonly<Record<SharedEventCommonField, string>> = {
    type: 'evType', customLabel: 'evType', date: 'evDate', place: 'evPlace', address: 'evPlace',
    note: 'evNote', sourceIds: 'evSource', citationQuay: 'evSource', citationMain: 'evSource',
};

/**
 * A shared event whose copies differ (spec 085 4b): the Events table's
 * cells of each differing copy in the columns of the fields it differs in
 * (the row of the shared event holds every copy, so the cell is the row's).
 */
function sharedTargets(issue: ValidationIssue, divergence: (shareId: string) => ShareDivergence | null): CheckTarget[] {
    const d = issue.shareId ? divergence(issue.shareId) : null;
    if (!d) return [];
    const out: CheckTarget[] = [];
    for (const copy of divergentCopies(d)) {
        const cols = new Set(fieldsOfCopy(d, copy).map(f => SHARED_FIELD_COLUMN[f.field]));
        for (const col of cols) out.push({ rows: 'events', id: `l:${copy.personId}:${copy.eventId}`, col });
    }
    return out;
}

/**
 * The Events table's date cell of a person's event out of the lifespan: the
 * events of the finding's type whose date the finding's detail names
 * (validation writes "<type> <date> < * …" / "> † …").
 */
function eventTargets(issue: ValidationIssue, data: StromData): CheckTarget[] {
    const pid = issue.personIds?.[0];
    const person = pid ? data.persons[pid] : undefined;
    if (!person || !issue.field) return [];
    const detail = issue.detail ?? '';
    return (person.events ?? [])
        .filter(ev => ev.type === issue.field && ev.date
            && detail.startsWith(`${ev.type === 'custom' ? (ev.customLabel?.trim() || 'custom') : ev.type} ${ev.date} `))
        .map(ev => ({ rows: 'events' as const, id: `l:${person.id}:${ev.id}`, col: 'evDate' }));
}

function cellKey(rows: 'persons' | 'unions' | 'events', id: string, col: string, union?: string | null): string {
    return `${rows === 'persons' ? 'p' : rows === 'unions' ? 'u' : 'e'}|${id}|${col}|${union ?? ''}`;
}

/**
 * The cells of the People and Unions tables an event row's cell stands for
 * (§14.1: the findings of the facts it shows), and its own cells.
 */
function eventCellKeys(row: EventRow, colId: string): string[] {
    const pid = row.persons[0]?.id;
    const uid = row.union?.id;
    if (colId === 'evDate') {
        if (row.source === 'birth' && pid) return [cellKey('persons', pid, 'bDate')];
        if (row.source === 'death' && pid) return [cellKey('persons', pid, 'dDate')];
        if (row.source === 'marriage' && uid) return [cellKey('unions', uid, 'wDate')];
        if (row.source === 'life') return row.refs.map(r => cellKey('events', `l:${r.personId}:${r.eventId}`, 'evDate'));
    }
    // A person's event's own cells (a shared event's differing copies, 4b): those of each copy of the row.
    if (row.source === 'life' && LIFE_EVENT_CELLS.has(colId)) {
        return row.refs.map(r => cellKey('events', `l:${r.personId}:${r.eventId}`, colId));
    }
    if (colId === 'evAge') {
        if (row.source === 'death' && pid) return [cellKey('persons', pid, 'dAge')];
        if (row.source === 'marriage' && uid) return row.persons.map(p => cellKey('unions', uid, `age@${p.id}`));
    }
    return [];
}

/** The Events table's cells a finding can name on a person's event besides its date. */
const LIFE_EVENT_CELLS: ReadonlySet<string> = new Set(['evType', 'evPlace', 'evValue', 'evNote', 'evSource']);

/** A participant's name as recurringGodparent names it: a linked person's full name, else the written name's key. */
function participantKeys(data: StromData, x: { personId?: string; name?: string }): string[] {
    const p = x.personId ? data.persons[x.personId as Person['id']] : undefined;
    if (p) return [`p:${`${p.firstName} ${p.lastName}`.trim()}`];
    const key = participantName(x.name ?? '').key;
    return key ? [`n:${key}`] : [];
}

/** The Unions table's per-partner columns: the slot and which partner of the row. */
const UNION_PARTNER_COLUMNS: Readonly<Record<string, [string, 1 | 2]>> = {
    age1: ['age', 1], age2: ['age', 2], rec1: ['rec', 1], rec2: ['rec', 2],
};

/** The best of several findings in one cell: a reported one by its level, else a marked one. */
function topOf(list: readonly CellFinding[] | undefined): CellFinding | null {
    if (!list?.length) return null;
    let best = list[0];
    for (const f of list) if (RANK[f.severity] > RANK[best.severity]) best = f;
    return best;
}

/**
 * The findings of one tree mapped to cells and people. Built in batches
 * (`add`), so a large tree's mapping can be spread over idle time; `version`
 * changes with every build, for the caches that depend on it.
 */
export class CheckIndex {
    private static next = 0;
    readonly version = ++CheckIndex.next;
    readonly issues: ValidationIssue[] = [];
    private readonly cells = new Map<string, CellFinding[]>();
    private readonly people = new Map<string, PersonFindings>();
    /** Each person's findings (Findings, Highest level: their bubble, §7.4). */
    private readonly peopleAll = new Map<string, CellFinding[]>();
    /** placeSpelling: the place's key → its findings. */
    private readonly places = new Map<string, CellFinding[]>();
    /** recurringGodparent: the participant's name key (`p:` linked, `n:` written) → its findings. */
    private readonly recurring = new Map<string, CellFinding[]>();
    private readonly dismissed: ReadonlySet<string>;

    constructor(private readonly data: StromData) {
        this.dismissed = dismissedKeys(data);
    }

    /** Map more findings (in the order validateTreeData gave them). */
    add(issues: readonly ValidationIssue[]): void {
        for (const issue of issues) {
            this.issues.push(issue);
            const key = qualityFindingKey(qualityFinding(issue));
            const dismissed = this.dismissed.has(key);
            const f: CellFinding = { issue, key, dismissed, severity: dismissed ? 'unusual' : issue.severity };
            if (issue.type === 'placeSpelling' && issue.subject) {
                const k = placeKey(issue.subject);
                if (k) (this.places.get(k) ?? this.places.set(k, []).get(k)!).push(f);
            }
            if (issue.type === 'recurringGodparent' && issue.subject) {
                const keys = new Set([`p:${issue.subject.trim()}`, ...participantKeys(this.data, { name: issue.subject })]);
                for (const k of keys) (this.recurring.get(k) ?? this.recurring.set(k, []).get(k)!).push(f);
            }
            for (const t of issueTargets(issue, this.data, id => this.divergence(id))) {
                const k = cellKey(t.rows, t.id, t.col, t.union);
                const list = this.cells.get(k);
                if (!list) this.cells.set(k, [f]);
                else if (!list.includes(f)) list.push(f);
            }
            for (const id of new Set(issue.personIds ?? [])) {
                (this.peopleAll.get(id) ?? this.peopleAll.set(id, []).get(id)!).push(f);
                const s = this.people.get(id) ?? { n: 0, top: null, unusual: 0 };
                if (dismissed) s.unusual++;
                else {
                    s.n++;
                    if (!s.top || RANK[issue.severity] > RANK[s.top]) s.top = issue.severity;
                }
                this.people.set(id, s);
            }
        }
    }

    /** The tree's shared events whose copies differ, by share id (computed once, when a finding needs it). */
    private divergences: Map<string, ShareDivergence> | null = null;

    private divergence(shareId: string): ShareDivergence | null {
        if (!this.divergences) this.divergences = new Map(findDivergentShares(this.data).map(d => [d.shareId, d]));
        return this.divergences.get(shareId) ?? null;
    }

    /** A person's findings (none: zeros). */
    person(id: string): PersonFindings {
        return this.people.get(id) ?? { n: 0, top: null, unusual: 0 };
    }

    /**
     * A person's findings as the Findings and Highest level cells open them
     * (§7.4): the reported ones by level, then those marked "Not an error".
     */
    personAll(id: string): CellFinding[] {
        return [...(this.peopleAll.get(id) ?? [])].sort((a, b) => RANK[b.severity] - RANK[a.severity]);
    }

    /**
     * The finding shown in a cell: the People table's `union` is the union a
     * union column of the row reads; `text` is the cell's value (a place
     * column matches a place written several ways by it). Null: no finding.
     */
    cell(row: TableRow, colId: string, union: Partnership | null, text = ''): CellFinding | null {
        let list: CellFinding[] | undefined;
        if (row.kind === 'person') {
            list = this.cells.get(cellKey('persons', row.id, colId, union?.id));
            if (colId === 'godparents' && this.recurring.size) list = [...(list ?? []), ...this.personRecurring(row)];
        } else if (row.kind === 'event') {
            list = this.eventFindings(row, colId);
        } else if (row.kind === 'union') {
            const partner = UNION_PARTNER_COLUMNS[colId];
            const p = partner ? (partner[1] === 1 ? row.p1 : row.p2) : null;
            const col = partner ? (p ? `${partner[0]}@${p.id}` : '') : colId;
            if (col) list = this.cells.get(cellKey('unions', row.id, col));
        }
        let best = topOf(list);
        if (PLACE_COLUMNS.has(colId) && text && this.places.size) {
            const place = topOf(this.places.get(placeKey(text)));
            if (place && (!best || RANK[place.severity] > RANK[best.severity])) best = place;
        }
        return best;
    }

    /** All findings of a cell, the shown one first (the bubble steps through them). */
    cellAll(row: TableRow, colId: string, union: Partnership | null, text = ''): CellFinding[] {
        const out: CellFinding[] = [];
        if (row.kind === 'person') {
            out.push(...(this.cells.get(cellKey('persons', row.id, colId, union?.id)) ?? []));
            if (colId === 'godparents' && this.recurring.size) out.push(...this.personRecurring(row));
        }
        else if (row.kind === 'event') out.push(...this.eventFindings(row, colId));
        else if (row.kind === 'union') {
            const partner = UNION_PARTNER_COLUMNS[colId];
            const p = partner ? (partner[1] === 1 ? row.p1 : row.p2) : null;
            const col = partner ? (p ? `${partner[0]}@${p.id}` : '') : colId;
            if (col) out.push(...(this.cells.get(cellKey('unions', row.id, col)) ?? []));
        }
        if (PLACE_COLUMNS.has(colId) && text) out.push(...(this.places.get(placeKey(text)) ?? []));
        return out.sort((a, b) => RANK[b.severity] - RANK[a.severity]);
    }

    /** A recurring godparent among a person's godparents (§14.5: on the People table's Godparents), each once. */
    private personRecurring(row: PersonRow): CellFinding[] {
        const out: CellFinding[] = [];
        for (const x of personGodparents(row.person)) {
            for (const k of participantKeys(this.data, x)) {
                for (const f of this.recurring.get(k) ?? []) if (!out.includes(f)) out.push(f);
            }
        }
        return out;
    }

    /**
     * The findings of an event row's cell (§14.1): those of the facts it
     * shows (the birth's, the wedding's… cells), a person's event out of the
     * lifespan on its date, a recurring godparent on the participant's name
     * in the participants' column of the role. Each finding once.
     */
    private eventFindings(row: EventRow, colId: string): CellFinding[] {
        const out: CellFinding[] = [];
        const push = (list: readonly CellFinding[] | undefined) => {
            for (const f of list ?? []) if (!out.includes(f)) out.push(f);
        };
        for (const k of eventCellKeys(row, colId)) push(this.cells.get(k));
        const role = PARTICIPANT_ROLE[colId];
        if (role && this.recurring.size) {
            for (const x of row.participants) {
                if (x.role !== role) continue;
                for (const k of participantKeys(this.data, x)) push(this.recurring.get(k));
            }
        }
        return out;
    }
}

/** Map all findings at once (tests, small trees). */
export function buildCheckIndex(data: StromData, issues: readonly ValidationIssue[]): CheckIndex {
    const index = new CheckIndex(data);
    index.add(issues);
    return index;
}

/** The union a line of the People table reads in its union columns: a sub-row's, the shown one of a person's row. */
export function lineUnion(line: GridLine): Partnership | null {
    if (line.kind === 'more' || line.row.kind !== 'person' || line.union === null) return null;
    return line.row.unions[line.union] ?? null;
}

/**
 * The findings of a line's cell (§7.4): a union column of the People table
 * reads the line's union, a place cell its value. A union's sub-row shows
 * only its union's cells (§3), so the person's own cells there carry no
 * finding: those stay on the person's row.
 */
export function lineFindings(index: CheckIndex, m: TableModel, line: GridLine, col: ColumnDef): CellFinding[] {
    if (line.kind === 'more' || (line.kind === 'sub' && !col.unionScoped)) return [];
    const union = col.unionScoped ? lineUnion(line) : null;
    const text = PLACE_COLUMNS.has(col.id) ? lineCell(m, line, col).text : '';
    return index.cellAll(line.row, col.id, union, text);
}

/** The columns whose cell opens the list of the person's findings (§7.4): Findings, Highest level. */
export const PERSON_FINDINGS_COLUMNS: ReadonlySet<string> = new Set(['nFind', 'topSev']);

/** The columns whose cells read the person's findings (cached cells dropped when the findings change). */
export const CHECK_COLUMNS: readonly string[] = ['nFind', 'topSev', 'unusual'];

/**
 * Give the model the findings to show (null: the checks run). The cached
 * cells of the check columns are dropped when the findings change, so the
 * next read (and a sort by them) sees the new ones.
 */
export function applyChecks(model: TableModel, checks: CheckIndex | null): boolean {
    if (model.ctx.checks === checks) return false;
    model.ctx.checks = checks;
    for (const row of model.persons) for (const col of CHECK_COLUMNS) row.cache.delete(col);
    return true;
}

/** The highest mark among a row's cells of some columns (§4.3: a collapsed group's band). */
export function bandSeverity(index: CheckIndex | null, row: TableRow, colIds: readonly string[],
    unionOf: (colId: string) => Partnership | null, textOf: (colId: string) => string): CellSeverity | null {
    if (!index) return null;
    let best: CellSeverity | null = null;
    for (const id of colIds) {
        const f = index.cell(row, id, unionOf(id), PLACE_COLUMNS.has(id) ? textOf(id) : '');
        if (f && (best === null || RANK[f.severity] > RANK[best])) best = f.severity;
    }
    return best;
}

export function isPlaceColumn(colId: string): boolean {
    return PLACE_COLUMNS.has(colId);
}

// ==================== RESEARCH CONFLICTS ON THE CELLS (§16.3) ====================

/** What of its fact a conflict is about (ConflictScope of research-conflict-card): its date, its place or value, or both. */
export type ConflictCellScope = 'date' | 'place' | 'fact';

/** One cell an open research conflict stands on: ≠ before its value (§16.3). */
export interface ConflictCell {
    /** The People table's column. */
    col: string;
    /** A union column: the one union the conflict fits; none: the person's own cell (Partner for a couple's fact). */
    union?: PartnershipId;
    conflict: ResearchConflict;
}

/** A person's fact → its date and place columns. */
const PERSON_FACT_COLUMNS: Readonly<Record<string, readonly [string, string]>> = {
    BIRT: ['bDate', 'bPlace'], CHR: ['bapDate', 'bapPlace'], DEAT: ['dDate', 'dPlace'], BURI: ['burDate', 'burPlace'],
};
/** A couple's fact → its union's date and place columns. */
const COUPLE_FACT_COLUMNS: Readonly<Record<string, readonly [string, string]>> = {
    MARR: ['wDate', 'wPlace'], DIV: ['divDate', 'divPlace'],
};
/** Facts with one column of their own. */
const WHOLE_FACT_COLUMNS: Readonly<Record<string, string>> = { NAME: 'name', NPFX: 'titles', NSFX: 'titles', SEX: 'gender' };

const firstLifeEvent = (p: Person, type: 'baptism' | 'burial') => (p.events ?? []).find(e => e.type === type);

/** The first year (3–4 digits) a date says, in any form ("12 MAY 1890", "1890-05-12", "ABT 1890"). */
function yearOf(text: string | undefined): string {
    return /(?:^|\D)(\d{3,4})(?!\d)/.exec(text ?? '')?.[1] ?? '';
}

function looseText(text: string | undefined): string {
    return (text ?? '').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The union's value fits one of the conflict's values: the same year for a
 * date, a place one names the other for a place, either for the whole fact.
 */
function unionFits(c: ResearchConflict, scope: ConflictCellScope, date: string | undefined, place: string | undefined): boolean {
    const year = yearOf(date);
    const where = looseText(place);
    return c.values.some(v => {
        const said = looseText(v.value);
        const byDate = !!year && yearOf(v.value) === year;
        const byPlace = where.length > 1 && said.length > 1 && (said.includes(where) || where.includes(said));
        return scope === 'date' ? byDate : scope === 'place' ? byPlace : byDate || byPlace;
    });
}

/**
 * The cells an open conflict of a person stands on (§16.3): a person's
 * fact on its date and/or place by the conflict's scope (and on the birth's
 * or the death's cell where that shows the baptism or the burial instead);
 * the name, the titles, the sex on theirs; a marriage or a divorce on its
 * union's cell when its values fit exactly one of the person's unions, else
 * on the Partner cell. Other facts (EVEN, unknown) have no cell, only the
 * Conflicts column.
 */
export function conflictCells(person: Person, conflicts: readonly ResearchConflict[], unions: readonly Partnership[],
    scopeOf: (c: ResearchConflict) => ConflictCellScope): ConflictCell[] {
    const out: ConflictCell[] = [];
    for (const c of conflicts) {
        if (c.status === 'decided') continue;
        const fact = c.fact.trim().toUpperCase();
        const whole = WHOLE_FACT_COLUMNS[fact];
        if (whole) { out.push({ col: whole, conflict: c }); continue; }
        const scope = scopeOf(c);
        const onDate = scope !== 'place';
        const onPlace = scope !== 'date';
        const own = PERSON_FACT_COLUMNS[fact];
        if (own) {
            if (onDate) out.push({ col: own[0], conflict: c });
            if (onPlace) out.push({ col: own[1], conflict: c });
            // The birth's (death's) cell shows the baptism (burial) when it has no value of its own.
            const sub = fact === 'CHR' ? { ev: firstLifeEvent(person, 'baptism'), date: person.birthDate, place: person.birthPlace, cols: PERSON_FACT_COLUMNS.BIRT }
                : fact === 'BURI' ? { ev: firstLifeEvent(person, 'burial'), date: person.deathDate, place: person.deathPlace, cols: PERSON_FACT_COLUMNS.DEAT }
                : null;
            if (sub?.ev) {
                if (onDate && !sub.date && sub.ev.date) out.push({ col: sub.cols[0], conflict: c });
                if (onPlace && !sub.place?.trim() && sub.ev.place?.trim()) out.push({ col: sub.cols[1], conflict: c });
            }
            continue;
        }
        const couple = COUPLE_FACT_COLUMNS[fact];
        if (!couple) continue;
        const end = fact === 'DIV';
        const fits = unions.filter(u => unionFits(c, scope, end ? u.endDate : u.startDate, end ? u.endPlace : u.startPlace));
        if (fits.length !== 1) { out.push({ col: 'partner', conflict: c }); continue; }
        if (onDate) out.push({ col: couple[0], union: fits[0].id, conflict: c });
        if (onPlace) out.push({ col: couple[1], union: fits[0].id, conflict: c });
    }
    return out;
}
