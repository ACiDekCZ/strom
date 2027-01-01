/**
 * A big tree stored in parts (spec 160 U3a): under the limit a tree is one
 * record in the `trees` store as it always was; above it (more than 20 000
 * people or 40 MB of JSON, back under 15 000 people and 30 MB) it is a head
 * and parts of about 2000 people each, so an edit writes only the parts it
 * changed. The whole tree is still put together in memory when it is read:
 * nothing else in the app sees the parts.
 *
 * Records of a tree `<id>` in parts (the record `<id>` itself is not there,
 * so an older app finds no tree to read or write; its index says the tree
 * was saved by a newer version):
 *   <id>~h    the head: the number of parts, a generation (another window
 *             wrote since?), the data version and the pooled images' sizes
 *             and catalog. `pooled: 1` and `media` as a tree record with
 *             images has them, so the image pool's cleanup of any version
 *             keeps the images the tree names.
 *   <id>~b    the body: everything of the tree but its people and couples
 *             (sources, places, lists…), with the order of their keys;
 *             written only when it changed. `{ head, order }`, or
 *             `{ encrypted }` (the order, a line break, the head's JSON).
 *   <id>~p<k> part k: `{ json }` with the people of the part and the couples
 *             whose first partner is in it, or `{ encrypted }` (each part
 *             its own IV).
 *   <id>~f    where the tree was last looked at (lastFocus*): a change of
 *             the focus writes only this small record.
 * The people of a part are chosen walking the family from the default
 * person, so a person and the people around them share few parts; a new
 * person joins a relative's part.
 */
import { runToEnd } from './steps.js';
import type { StromData, Person, Partnership } from './types.js';

/**
 * The data version that brought storing in parts (src/version.ts v29). The
 * data themselves are those of the version before: a tree joined back into
 * one record for an older app (TreeManager.joinTreeParts) is stamped so.
 */
export const PARTS_DATA_VERSION = 29;

/** The head of a tree stored in parts. */
export const PARTS_HEAD = '~h';
/** The body of a tree stored in parts (all but its people and couples). */
export const PARTS_BODY = '~b';
/** The view state (last focus) of a tree stored in parts. */
export const PARTS_VIEW = '~f';

export function partsHeadKey(treeId: string): string { return treeId + PARTS_HEAD; }
export function partsBodyKey(treeId: string): string { return treeId + PARTS_BODY; }
export function partKey(treeId: string, k: number): string { return `${treeId}~p${k}`; }
export function viewStateKey(treeId: string): string { return treeId + PARTS_VIEW; }

/** The key range of every side record of a tree (head, parts, view state): `<id>~…`. */
export function treeSideRange(treeId: string): { lower: string; upper: string } {
    return { lower: `${treeId}~`, upper: `${treeId}~￿` };
}

/** A part, the body or the view state of a tree stored in parts (never a tree record nor a head). */
export function isTreePartKey(key: string): boolean {
    return /~p\d+$/.test(key) || key.endsWith(PARTS_VIEW) || key.endsWith(PARTS_BODY);
}

/** The tree id of a head's key, or null for any other key. */
export function treeIdOfHeadKey(key: string): string | null {
    return key.endsWith(PARTS_HEAD) ? key.slice(0, -PARTS_HEAD.length) : null;
}

/** The head record of a tree stored in parts. */
export interface PartsHead {
    pooled: 1;
    chunked: 1;
    /** The data version the tree was saved with (its StromData.version). */
    version: number;
    /** Raised by every write: another window's write is told by it. */
    gen: number;
    /** How many parts (keys <id>~p0 … p<parts-1>). */
    parts: number;
    /** The body and parts are encrypted. */
    sealed?: 1;
    media: Record<string, number>;
    imageMeta?: unknown;
}

/** The body of a tree stored in parts. */
export interface BodyRecord {
    /** The tree's JSON without its people and couples. */
    head?: string;
    /** The order of the people's and couples' keys (see splitTree). */
    order?: string;
    /** Encrypted: the order, a line break and the head's JSON. */
    encrypted?: import('./crypto.js').EncryptedData;
}

/** The body as one text (what is encrypted, and hashed). */
export function bodyText(order: string, head: string): string {
    return order + '\n' + head;
}

export function splitBodyText(text: string): { order: string; head: string } {
    const at = text.indexOf('\n');
    return at < 0 ? { order: '', head: text } : { order: text.slice(0, at), head: text.slice(at + 1) };
}

export function isPartsHead(raw: unknown): raw is PartsHead {
    return !!raw && typeof raw === 'object' && (raw as { chunked?: unknown }).chunked === 1;
}

/** A part record: the JSON of its people and couples, or that JSON encrypted. */
export interface PartRecord {
    json?: string;
    encrypted?: import('./crypto.js').EncryptedData;
}

/** The view state of a tree stored in parts: plain, or its JSON encrypted. */
export interface ViewStateRecord {
    state?: ViewState;
    encrypted?: import('./crypto.js').EncryptedData;
}

/** Where a tree was last looked at (StromData's lastFocus fields). */
export type ViewState = Pick<StromData, 'lastFocusPersonId' | 'lastFocusDepthUp' | 'lastFocusDepthDown'>;

export const VIEW_STATE_KEYS = ['lastFocusPersonId', 'lastFocusDepthUp', 'lastFocusDepthDown'] as const;

export function viewStateOf(data: StromData): ViewState {
    const out: ViewState = {};
    for (const k of VIEW_STATE_KEYS) if (data[k] !== undefined) (out as Record<string, unknown>)[k] = data[k];
    return out;
}

/** The view state put over a tree's data as read (fields it does not name are left out). */
export function applyViewState(data: StromData, state: ViewState): void {
    for (const k of VIEW_STATE_KEYS) {
        const v = state[k];
        if (v === undefined) delete data[k];
        else (data as unknown as Record<string, unknown>)[k] = v;
    }
}

// ---- when a tree goes into parts ----

export interface PartLimits {
    /** In parts above this many people … */
    persons: number;
    /** … or above this many bytes of JSON. */
    bytes: number;
    /** Back to one record only under both of these (hysteresis: a tree at the limit does not swap forms). */
    backPersons: number;
    backBytes: number;
    /** People per part. */
    partSize: number;
}

const MB = 1024 * 1024;
export const DEFAULT_PART_LIMITS: Readonly<PartLimits> = {
    persons: 20_000, bytes: 40 * MB, backPersons: 15_000, backBytes: 30 * MB, partSize: 2000,
};

/** The limits, or a test's (globalThis.__STROM_PARTS, e2e: a small tree in parts). */
export function partLimits(): PartLimits {
    const set = (globalThis as { __STROM_PARTS?: Partial<PartLimits> }).__STROM_PARTS;
    if (!set || typeof set !== 'object') return DEFAULT_PART_LIMITS;
    const out = { ...DEFAULT_PART_LIMITS };
    for (const k of Object.keys(out) as (keyof PartLimits)[]) {
        const v = set[k];
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v;
    }
    if (out.partSize < 1) out.partSize = 1;
    return out;
}

/** Whether a tree of `persons` people and `bytes` of JSON is stored in parts (`inParts`: it is now). */
export function wantsParts(inParts: boolean, persons: number, bytes: number): boolean {
    const l = partLimits();
    if (inParts) return !(persons < l.backPersons && bytes < l.backBytes);
    return persons > l.persons || bytes > l.bytes;
}

// ---- which person is in which part ----

/** Which part each person is in. */
export interface PartPlan {
    of: Map<string, number>;
    /** People per part. */
    sizes: number[];
}

/**
 * The parts of a tree split for the first time: people in the order of a
 * walk through the family (parents, children, partners) from the default
 * person, `partSize` per part; anyone the walk does not reach (another
 * family in the same tree) after, from the first such in the tree's order.
 */
export function planParts(data: StromData, partSize: number): PartPlan {
    const persons = data.persons ?? {};
    const unions = data.partnerships ?? {};
    const order: string[] = [];
    const seen = new Set<string>();
    const has = (id: string): boolean => Object.prototype.hasOwnProperty.call(persons, id);
    const walk = (start: string): void => {
        if (seen.has(start) || !has(start)) return;
        seen.add(start);
        const queue = [start];
        for (let i = 0; i < queue.length; i++) {
            const id = queue[i];
            order.push(id);
            for (const n of relatives(persons[id as keyof typeof persons] as Person | undefined, id, unions)) {
                if (!seen.has(n) && has(n)) { seen.add(n); queue.push(n); }
            }
        }
    };
    const start = typeof data.defaultPersonId === 'string' ? data.defaultPersonId : undefined;
    if (start) walk(start);
    for (const id of Object.keys(persons)) walk(id);
    const plan: PartPlan = { of: new Map(), sizes: [] };
    order.forEach((id, i) => put(plan, id, Math.floor(i / partSize)));
    return plan;
}

function relatives(p: Person | undefined, id: string, unions: StromData['partnerships']): string[] {
    if (!p) return [];
    const out: string[] = [];
    for (const x of p.parentIds ?? []) out.push(x);
    for (const x of p.childIds ?? []) out.push(x);
    for (const uid of p.partnerships ?? []) {
        const u = unions?.[uid] as Partnership | undefined;
        if (u) out.push(u.person1Id === id ? u.person2Id : u.person1Id);
    }
    return out;
}

function put(plan: PartPlan, id: string, k: number): void {
    plan.of.set(id, k);
    while (plan.sizes.length <= k) plan.sizes.push(0);
    plan.sizes[k]++;
}

/**
 * The plan brought up to the tree: people gone leave their part, a new person
 * joins the part of a relative already placed (one with room: up to half a
 * part more), else the last part, else a new one.
 */
export function updatePlan(plan: PartPlan, data: StromData, partSize: number): void {
    const persons = data.persons ?? {};
    for (const [id, k] of plan.of) {
        if (!Object.prototype.hasOwnProperty.call(persons, id)) {
            plan.of.delete(id);
            plan.sizes[k]--;
        }
    }
    const roomy = Math.ceil(partSize * 1.5);
    for (const id of Object.keys(persons)) {
        if (plan.of.has(id)) continue;
        let part = -1;
        for (const n of relatives(persons[id as keyof typeof persons] as Person, id, data.partnerships)) {
            const k = plan.of.get(n);
            if (k !== undefined && plan.sizes[k] < roomy) { part = k; break; }
        }
        if (part < 0) {
            const last = plan.sizes.length - 1;
            part = last >= 0 && plan.sizes[last] < partSize ? last : plan.sizes.length;
        }
        put(plan, id, part);
    }
}

/** The plan of a tree read from its parts: each person in the part that holds them. */
export function planFromParts(parts: readonly { persons: Record<string, unknown> }[]): PartPlan {
    const plan: PartPlan = { of: new Map(), sizes: parts.map(() => 0) };
    parts.forEach((p, k) => { for (const id of Object.keys(p.persons ?? {})) put(plan, id, k); });
    return plan;
}

// ---- the records ----

/** A tree split into its head and parts, as JSON. */
export interface SplitTree {
    head: string;
    order: string;
    parts: string[];
}

/**
 * Split a tree by its plan. `stringify` writes the JSON (the image pool's
 * references in place of pooled images). A couple goes with its first
 * partner (with the second when the first is not in the tree, to part 0 when
 * neither is). The order keeps the keys' order of the people and couples as
 * runs of parts ("2:2000,0:13|…"): the tree is put together exactly as it
 * was, even where something reads "the first person".
 */
export function splitTree(data: StromData, plan: PartPlan, stringify: (value: unknown) => string = JSON.stringify): SplitTree {
    return runToEnd(splitTreeSteps(data, plan, stringify));
}

/** splitTree with a step after each part written; `data` nobody edits meanwhile (the snapshot being stored). */
export function* splitTreeSteps(
    data: StromData, plan: PartPlan, stringify: (value: unknown) => string = JSON.stringify,
): Generator<void, SplitTree, void> {
    const count = Math.max(1, plan.sizes.length);
    const persons: Record<string, unknown>[] = [];
    const unions: Record<string, unknown>[] = [];
    for (let k = 0; k < count; k++) { persons.push({}); unions.push({}); }
    const runs: Array<[number, number]> = [];
    const step = (list: Array<[number, number]>, k: number): void => {
        const last = list[list.length - 1];
        if (last && last[0] === k) last[1]++;
        else list.push([k, 1]);
    };
    const people = data.persons ?? {};
    for (const id of Object.keys(people)) {
        const k = plan.of.get(id) ?? count - 1;
        persons[k][id] = people[id as keyof typeof people];
        step(runs, k);
    }
    const uruns: Array<[number, number]> = [];
    const couples = data.partnerships ?? {};
    for (const id of Object.keys(couples)) {
        const u = couples[id as keyof typeof couples] as Partnership;
        const k = plan.of.get(u?.person1Id) ?? plan.of.get(u?.person2Id) ?? 0;
        unions[k][id] = u;
        step(uruns, k);
    }
    const head: Record<string, unknown> = {};
    for (const key of Object.keys(data)) {
        head[key] = key === 'persons' || key === 'partnerships' ? 0 : (data as unknown as Record<string, unknown>)[key];
    }
    const enc = (list: Array<[number, number]>): string => list.map(([k, n]) => `${k}:${n}`).join(',');
    const parts: string[] = [];
    yield;
    for (let k = 0; k < count; k++) {
        parts.push(stringify({ persons: persons[k], partnerships: unions[k] }));
        yield;
    }
    return { head: stringify(head), order: `${enc(runs)}|${enc(uruns)}`, parts };
}

function decodeRuns(text: string): Array<[number, number]> {
    if (!text) return [];
    const out: Array<[number, number]> = [];
    for (const item of text.split(',')) {
        const [k, n] = item.split(':').map(Number);
        if (Number.isInteger(k) && Number.isInteger(n) && k >= 0 && n > 0) out.push([k, n]);
    }
    return out;
}

/** A part's people and couples, parsed. */
export interface ParsedPart {
    persons: Record<string, unknown>;
    partnerships: Record<string, unknown>;
}

export function parsePart(json: string): ParsedPart {
    const p = JSON.parse(json) as Partial<ParsedPart> | null;
    return { persons: p?.persons ?? {}, partnerships: p?.partnerships ?? {} };
}

/** Whether each part holds as many people and couples as the order counts in it (fewer: a part is damaged). */
export function partsHoldOrder(order: string, parts: readonly ParsedPart[]): boolean {
    const [pText = '', uText = ''] = order.split('|');
    const holds = (field: 'persons' | 'partnerships', runs: Array<[number, number]>): boolean => {
        const want = parts.map(() => 0);
        for (const [k, n] of runs) want[k] = (want[k] ?? 0) + n;
        return want.every((n, k) => n <= (parts[k] ? Object.keys(parts[k][field]).length : 0));
    };
    return holds('persons', decodeRuns(pText)) && holds('partnerships', decodeRuns(uText));
}

/**
 * The tree put together from its head and parts (the reverse of splitTree):
 * people and couples in their order. Anything the order does not account for
 * (never expected) is added after, nothing is left out.
 */
export function assembleTree(headJson: string, order: string, parts: readonly ParsedPart[]): StromData {
    const head = JSON.parse(headJson) as Record<string, unknown>;
    const [pText = '', uText = ''] = order.split('|');
    const gather = (field: 'persons' | 'partnerships', runs: Array<[number, number]>): Record<string, unknown> => {
        const keys = parts.map(p => Object.keys(p[field]));
        const at = parts.map(() => 0);
        const out: Record<string, unknown> = {};
        for (const [k, n] of runs) {
            const list = keys[k];
            if (!list) continue;
            for (let i = 0; i < n && at[k] < list.length; i++) {
                const id = list[at[k]++];
                out[id] = parts[k][field][id];
            }
        }
        parts.forEach((p, k) => {
            const list = keys[k];
            for (; at[k] < list.length; at[k]++) {
                const id = list[at[k]];
                if (!(id in out)) out[id] = p[field][id];
            }
        });
        return out;
    };
    const persons = gather('persons', decodeRuns(pText));
    const partnerships = gather('partnerships', decodeRuns(uText));
    if ('persons' in head) head.persons = persons;
    else if (Object.keys(persons).length > 0) head.persons = persons;
    if ('partnerships' in head) head.partnerships = partnerships;
    else if (Object.keys(partnerships).length > 0) head.partnerships = partnerships;
    return head as unknown as StromData;
}

/**
 * A fingerprint of a part's JSON: its length and a 53-bit hash (cyrb53).
 * Equal fingerprints = the part as stored, nothing to write.
 */
export function partHash(text: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${text.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}
