/**
 * Materials: the family's files the research (or the Strom archive) keeps,
 * beside the tree's own attachments (spec 017 U5).
 *
 * - the bridge's material list (`GET /material`) as types, read defensively;
 * - one person's materials: attachments joined with the research's files by
 *   the original's hash (`personMaterials`);
 * - gates by the research's capabilities (`material.list`, `material.assign`,
 *   `material.thumb`) and the actions of one item (`materialActions`);
 * - the bridge client (list, assign, hide, previews) with quiet retries while
 *   the research is busy, and its refusals as the app's texts;
 * - a cache of the last list and of previews in IndexedDB `strom-materials`
 *   (outside the tree's data; memory when IndexedDB is not available).
 *
 * Nothing here changes the tree: attachments stay as they are.
 */

import { parseMaterialAgentTasks, type MaterialAgentTask } from './agent-task-bridge.js';
import { Attachment, MaterialKind, Person, PersonId, PhotoRegionBase, StromData } from './types.js';
import { rebaseRegions, regionEditBetween, REGIONS_MAX, sanitizePhotoRegions } from './photo-regions.js';
import { mediaPersonIds, personMedia } from './media.js';
import { cleanText, isResearchHead, researchPersonRef, researchSchemeUrl, withAppVersion, MATERIAL_LINKS_FEATURE, MEDIA_APP_FEATURE, researchDeviceAllows, REGIONS_AUTO_FEATURE } from './research-link.js';
import { strings } from './strings.js';
import { ResearchWriteHeld, writeHeldOfCode } from './research-write-held.js';
import { formatDateForInput, formatFlexDate, normalizeDateInput, parseFlexDate } from './dates.js';
import { parseGedcomDate } from './ged-parser.js';
import { foldText, queryWords, textHasWords } from './material-words.js';
import { formatGedcomDate } from './ged-exporter.js';

// ==================== CAPABILITIES ====================

export const MATERIAL_LIST_FEATURE = 'material.list';
export const MATERIAL_ASSIGN_FEATURE = 'material.assign';
export const MATERIAL_THUMB_FEATURE = 'material.thumb';
/** `?thumb=` also of GIF (first frame), TIFF (first page) and WebP (where the research's computer converts it; else 415) (research 7edba304). */
export const MATERIAL_THUMB_KINDS_FEATURE = 'material.thumb.kinds';
/** `uses {excerpts, sources, tasks}` on each file of `/material`, `GET /material/<I…>/uses` (Strom Research 1.35, spec 102). */
export const MATERIAL_USES_FEATURE = 'material.uses';
/** `POST /material/edit {ids, title?, kind?, date?}`: a file's title, kind and date (Strom Research 1.35, spec 102); `noSort?` with `material.noSort`. */
export const MATERIAL_EDIT_FEATURE = 'material.edit';
/** `POST /material/save {op, items}`: many files' details and people in one write, each item whole or not at all (1224). */
export const MATERIAL_SAVE_FEATURE = 'material.save';
/** `POST /material/sort`: the research's agent proposes titles and places for files (only a research with an agent). */
export const MATERIAL_SORT_FEATURE = 'material.sort';
/** `uses.of` on `/material` and `of` on `GET /material/<I…>/uses`: the sources whose file a file is (spec 102 K1.14, research 1.35). */
export const MATERIAL_SOURCE_OF_FEATURE = 'material.sourceOf';
/** `POST /material/sort` with 51–1500 files is a run of batches the research keeps; its `GET` and `cancel` (spec 102 K1.12). */
export const MATERIAL_SORT_RUN_FEATURE = 'material.sortRun';
/** `left {at, sort, why, said?}` on a file of `/material`: the agent left it unassigned last time (spec 102 K1.13). */
export const MATERIAL_LEFT_FEATURE = 'material.left';
/** `sameAs: "I…"` on a file of `/material`: an older file of the material has the same content (spec 102 K1.13). */
export const MATERIAL_SAME_AS_FEATURE = 'material.sameAs';
/**
 * `POST /material/sort/<id>/decided {ids, how: accepted|refused|open}`: a row of a finished sorting decided for good,
 * on every device (spec 147 K2); GET /material then says it as `left.why` accepted / refused.
 */
export const MATERIAL_DECIDED_FEATURE = 'material.decided';
/** `houses: [{id?, key}]` on a file of `/material` that is material of houses (research 1.38, 1128): the rows of `GET /houses`. */
export const MATERIAL_HOUSES_FEATURE = 'material.houses';
/** `POST /material/delete` with `dryRun` and the bridge's `confirm`: a file deleted for good (spec 102 K1.17). */
export const MATERIAL_DELETE_FEATURE = 'material.delete';
/**
 * The research lists its family tree files in Materials (`?trees=1`, `kind: "tree"`) and deletes them for
 * good together with their source (spec 117 §5–§7). Announced only with `source.retract` and
 * `material.delete`: the app takes it as all three.
 */
export const MATERIAL_TREES_FEATURE = 'material.trees';
/**
 * Frames of people and houses on the research's pictures (spec 188): `regions`, `regionsVersion` and `regionsFind`
 * on a file of `/material`, written whole by `POST /material/regions` (also in an archive: a person's work).
 */
export const MATERIAL_REGIONS_FEATURE = 'material.regions';
/** The agent's task "find people and houses" on pictures (`POST /material/regions/find`; a research with its agent only). */
export const MATERIAL_REGIONS_FIND_FEATURE = 'material.regions.find';
/**
 * A file marked Don't sort is kept in the research (1216): `noSort: true` on a file of `/material`, written by
 * `POST /material/edit {ids, noSort}` (its `was[I…].noSort` the state before).
 */
export const MATERIAL_NO_SORT_FEATURE = 'material.noSort';
/**
 * `POST /material/sort {what?}` (199): what the agent does with the files, `"data"` (title, date, links) and / or
 * `"regions"` (frames of people and houses in photos); omitted = `["data"]`, as before.
 */
export const MATERIAL_SORT_WHAT_FEATURE = 'material.sort.what';
/** `POST /material/save` writes a photo's frames and houses together with its details (199). */
export const MATERIAL_SAVE_REGIONS_FEATURE = 'material.save.regions';

/** Preview sizes the bridge makes (longer side, px). */
export const THUMB_SIZES = [128, 256, 512] as const;
export type ThumbSize = typeof THUMB_SIZES[number];

// ==================== TYPES ====================

export type { MaterialKind };
/** What a file is by its type, for its icon and label when it has no kind. */
export type MaterialType = 'image' | 'pdf' | 'audio' | 'file';
/** Why a file is hidden; 'removed': taken out of the tree (spec 102 §9, the research's M3). */
export type HiddenReason = 'unrelated' | 'duplicate' | 'removed';

export interface MaterialNote {
    at?: string;
    /** `user` = the sender's note; anything else = whoever sorted the file. */
    by?: string;
    text: string;
}

export interface MaterialHidden {
    at?: string;
    by?: string;
    reason?: HiddenReason;
}

/** One file of `GET /material` (only the fields the app reads; unknown ones are dropped). */
export interface MaterialFile {
    id: string;
    name: string;
    sha: string;
    mime?: string;
    bytes?: number;
    /** When the research received it (ISO). */
    at?: string;
    from?: string;
    /** People (REFN) the file concerns; always present, may be empty. */
    persons: string[];
    batch?: string;
    /** Path inside its batch ("Grandma/Letters/1946.jpg"). */
    path?: string;
    notes?: MaterialNote[];
    state?: 'new' | 'processed' | 'skipped';
    sorted?: { as?: string; persons?: string[]; source?: string; reason?: string };
    source?: string;
    /** false: the file is not on the research's computer (the record stays). */
    here?: boolean;
    title?: string;
    kind?: MaterialKind;
    /** The document's own date as written (GEDCOM-like text), not when it came. */
    date?: string;
    hidden?: MaterialHidden;
    /** 'app': a file of the tree (now or once), material.links. */
    origin?: 'app';
    /** Where the research has it linked (material.links): a person, family or source, maybe one of its events. */
    links?: MaterialLink[];
    /** Where the research uses it (material.uses; on every file with the gate). */
    uses?: MaterialUses;
    /** The agent left it unassigned in the last finished sorting that took it (`material.left`, spec 102 K1.13). */
    left?: MaterialLeft;
    /** The oldest other file of the material with the same content (`material.sameAs`, spec 102 K1.13). */
    sameAs?: string;
    /** The houses it is material of (`material.houses`): `key` and `id` of their rows in `GET /houses`; absent: none. */
    houses?: MaterialHouse[];
    /** A family tree file (`kind: "tree"`, only with `?trees=1` and `material.trees`, spec 117 §5): never sorted nor edited. */
    tree?: boolean;
    /** The tasks with an instruction it is attached to (`task.instruction`, spec 173 §5; only those of 14 days). */
    tasks?: MaterialAgentTask[];
    /** Frames of people and houses on the picture (`material.regions`, spec 188): only when it has some. */
    regions?: MaterialRegion[];
    /** The version of `regions` (12 hex): the base of their next write; missing = none (the base is ""). */
    regionsVersion?: string;
    /** The last task "find people and houses" of the picture (`material.regions.find`; a finished one for 14 days). */
    regionsFind?: MaterialRegionsFind;
    /**
     * When people and houses were last looked for on the picture (`material.sort.what`, 199), frames found or not:
     * a photo without frames that has it is not offered again. Missing: not looked at yet.
     */
    regionsLooked?: string;
    /** Marked Don't sort in the research (`material.noSort`, 1216): settled, not sent to the agent unless selected. */
    noSort?: true;
}

/** A frame on a picture of the research's material (spec 188): its person by the research's P…, its house by A…. */
export interface MaterialRegion extends PhotoRegionBase {
    personId?: string;
    suggestPersonId?: string;
}

/** The task "find people and houses" of one picture (`regionsFind`): `ahead` = tasks before it in the queue. */
export interface MaterialRegionsFind {
    task: string;
    state: 'queued' | 'running' | 'done' | 'dropped';
    ahead?: number;
    at: string;
}

/** A house a file is material of (`houses` of `/material`): its row's key ("belokamen|16") and record (A…). */
export interface MaterialHouse {
    key: string;
    id?: string;
}

/** A file the agent left unassigned, as the research says it (`left`). */
export interface MaterialLeft {
    at: string;
    /** The sorting that left it (sort-…). */
    sort?: string;
    /**
     * Why: the agent said nothing usable (nothing-said, nothing-new, dropped), or a person decided its
     * proposal (spec 147 K1, K2: accepted — the file has what was proposed —, refused — rejected).
     */
    why: 'nothing-said' | 'nothing-new' | 'dropped' | 'accepted' | 'refused';
    /** What its reader wrote of it. */
    said?: string;
}

export interface MaterialLink {
    type: string;
    ref: string;
    event?: string;
}

/** The research's uses of a file: excerpts cut from it, its sources, the open tasks holding it. */
export interface MaterialUses {
    excerpts: number;
    sources: string[];
    tasks: number;
    /** The sources whose file it is (`material.sourceOf`, spec 102 K1.14); one per source, by S…. */
    of?: MaterialSourceOf[];
}

/** A source whose file a file is: `input` (made from it), `excerpt` (an excerpt of it on the same content), `media` (its picture). */
export interface MaterialSourceOf {
    source: string;
    via: 'input' | 'excerpt' | 'media';
    title?: string;
    /** People (REFN) whose events or names cite the source, at most 5; `citedCount` all of them. */
    cited: string[];
    citedCount: number;
    /** The source comes to the tree (the research's `/tree.ged`). */
    inTree: boolean;
}

export interface MaterialBatch {
    id: string;
    name: string;
    at?: string;
    done?: string;
    /** Files of the batch in the answer (with `?person=` only that person's). */
    files: number;
    /** People the whole batch was sent to. */
    persons?: string[];
    note?: string;
}

export interface MaterialList {
    files: MaterialFile[];
    batches: MaterialBatch[];
    /** REFN → name as the research knows it ("Jan Novák (1901–1975)"). */
    people: Record<string, string>;
    /** When the app received it (ms). */
    fetchedAt: number;
}

/** A person kept on a file only through its batch (answer of `assign`). */
export interface MaterialKept {
    id: string;
    person: string;
    batch: string;
}

/** One row of the materials: an attachment, a research file, or both joined. */
export interface MaterialItem {
    /** 'a:<attachmentId>' | 'm:<I…>' */
    key: string;
    origin: 'tree' | 'both' | 'archive';
    attachment?: Attachment;
    file?: MaterialFile;
    /** What the file is called where it is shown: the tree's title › the research's title › the file's name (spec 102 §2). */
    title: string;
    /** The file's own name (file.name › attachment.name). */
    name: string;
    /** It has a title of its own (`title` is not just the name). */
    titled: boolean;
    kind?: MaterialKind;
    date?: string;
    mime?: string;
    bytes?: number;
    /** When it came (file.at; a file of the tree: when it was added, in the overview). */
    at?: string;
    batch?: { id: string; name: string };
    path?: string;
    /** People (REFN). */
    persons: string[];
    /** People only through the batch the file came in. */
    viaBatch: string[];
    /**
     * People only at the tree's file of it, not the research's yet (spec 147 K3; in `persons` too):
     * the list shows them, the research's assign still adds them.
     */
    treePersons?: string[];
    /**
     * People the tree's file was taken off here since the research's version (1220; left out of `persons`): the
     * research still names them through the tree until the next send writes it ("Waiting to be sent").
     */
    unsentOff?: string[];
    /** The sender's note (notes by "user"), else the attachment's note. */
    noteUser?: string;
    hidden?: { reason?: HiddenReason };
    /** The file is on the research's computer (attachments: always). */
    here: boolean;
    state?: MaterialFile['state'];
    /** How many places of the tree it is used in (the overview; src/media-uses.ts). */
    uses?: number;
    /** The first source it is evidence of or cut out for, by title (the overview; none: without a source). */
    source?: string;
    /** The tree's record of it, taken out of the tree (spec 102 §9): "Restore" brings it back with its places. */
    removedId?: string;
    /** The agent left it unassigned and it still lacks a title or a person (spec 102 §4.4; set by the Materials window). */
    agentLeft?: { why?: string; said?: string };
    /** A person decided its proposal and it still lacks a title or a person (spec 147 K1, K2; set by the Materials window): not sent again. */
    sortDecided?: 'accepted' | 'refused';
    /**
     * A person marked it Don't sort (1216; this browser's memory, ResearchAutoState.noSort; set by the Materials window
     * and the sorting dialog): settled, not sent to the agent unless selected.
     */
    noSort?: true;
    /** It has the same content as an older file (its I…) and is not sent to the agent (spec 102 §4.2; set by the Materials window). */
    copyOf?: string;
    /** The sources whose file it is (`material.sourceOf`, spec 102 §7; set by the overview with the gate): it counts as assigned. */
    sourceOf?: MaterialSourceOf[];
    /** A family tree file of the research (spec 117 §5): only Details and Delete permanently…, outside sorting and bulk actions. */
    tree?: boolean;
}

// ==================== READING THE BRIDGE'S ANSWER ====================

const FILE_ID = /^I\d{1,7}$/;
const SHA = /^[0-9a-f]{64}$/;
const KINDS: readonly MaterialKind[] = ['photo', 'document', 'record', 'other'];
const STATES = ['new', 'processed', 'skipped'] as const;

function text(v: unknown, max = 500): string | undefined {
    const s = cleanText(v, max);
    return s ? s : undefined;
}

function refs(v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const r of v) {
        const ref = researchPersonRef(r);
        if (ref && !out.includes(ref)) out.push(ref);
    }
    return out;
}

function isoTime(v: unknown): string | undefined {
    return typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? v : undefined;
}

function hiddenOf(v: unknown): MaterialHidden | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const h = v as Record<string, unknown>;
    const out: MaterialHidden = {};
    const at = isoTime(h.at);
    if (at) out.at = at;
    const by = text(h.by, 40);
    if (by) out.by = by;
    if (h.reason === 'unrelated' || h.reason === 'duplicate' || h.reason === 'removed') out.reason = h.reason;
    return out;
}

/** One file record from the bridge, or null when it is not one. */
export function parseMaterialFile(raw: unknown): MaterialFile | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    const sha = typeof r.sha === 'string' ? r.sha.trim().toLowerCase() : '';
    if (!FILE_ID.test(id) || !SHA.test(sha)) return null;
    const file: MaterialFile = { id, sha, name: text(r.name, 300) ?? id, persons: refs(r.persons) };
    const mime = text(r.mime, 120);
    if (mime && /^[\w.+-]+\/[\w.+-]+$/.test(mime)) file.mime = mime.toLowerCase();
    if (typeof r.bytes === 'number' && Number.isFinite(r.bytes) && r.bytes >= 0) file.bytes = r.bytes;
    const at = isoTime(r.at);
    if (at) file.at = at;
    const from = text(r.from, 80);
    if (from) file.from = from;
    const batch = text(r.batch, 120);
    if (batch) file.batch = batch;
    const path = text(r.path, 1000);
    if (path) file.path = path;
    if (Array.isArray(r.notes)) {
        const notes = r.notes.flatMap((n): MaterialNote[] => {
            if (!n || typeof n !== 'object') return [];
            const o = n as Record<string, unknown>;
            const t = text(o.text, 2000);
            if (!t) return [];
            const note: MaterialNote = { text: t };
            const nat = isoTime(o.at);
            if (nat) note.at = nat;
            const by = text(o.by, 40);
            if (by) note.by = by;
            return [note];
        });
        if (notes.length) file.notes = notes;
    }
    if (typeof r.state === 'string' && (STATES as readonly string[]).includes(r.state)) file.state = r.state as MaterialFile['state'];
    if (r.sorted && typeof r.sorted === 'object') {
        const s = r.sorted as Record<string, unknown>;
        const sorted: NonNullable<MaterialFile['sorted']> = {};
        const as = text(s.as, 40);
        if (as) sorted.as = as;
        const sp = refs(s.persons);
        if (sp.length) sorted.persons = sp;
        const src = text(s.source, 20);
        if (src) sorted.source = src;
        const reason = text(s.reason, 500);
        if (reason) sorted.reason = reason;
        file.sorted = sorted;
    }
    const source = text(r.source, 20);
    if (source) file.source = source;
    if (r.here === false) file.here = false;
    const title = text(r.title, 300);
    if (title) file.title = title;
    if (typeof r.kind === 'string' && (KINDS as readonly string[]).includes(r.kind)) file.kind = r.kind as MaterialKind;
    // A family tree file (spec 117 §5): its kind stays outside KINDS, so sorting and bulk edits never take it.
    else if (r.kind === 'tree') file.tree = true;
    const date = text(r.date, 60);
    if (date) file.date = date;
    const hidden = hiddenOf(r.hidden);
    if (hidden) file.hidden = hidden;
    if (r.origin === 'app') file.origin = 'app';
    if (Array.isArray(r.links)) {
        const links = r.links.slice(0, 500).flatMap((l): MaterialLink[] => {
            if (!l || typeof l !== 'object') return [];
            const o = l as Record<string, unknown>;
            const type = text(o.type, 40);
            const ref = text(o.ref, 40);
            if (!type || !ref) return [];
            const event = text(o.event, 80);
            return [{ type, ref, ...(event ? { event } : {}) }];
        });
        if (links.length) file.links = links;
    }
    const uses = usesOf(r.uses);
    if (uses) file.uses = uses;
    const left = leftOf(r.left);
    if (left) file.left = left;
    if (typeof r.sameAs === 'string' && FILE_ID.test(r.sameAs) && r.sameAs !== id) file.sameAs = r.sameAs;
    const houses = materialHousesOf(r.houses);
    if (houses) file.houses = houses;
    const tasks = parseMaterialAgentTasks(r.tasks);
    if (tasks) file.tasks = tasks;
    const regions = parseMaterialRegions(r.regions);
    if (regions) file.regions = regions;
    const version = regionsVersionOf(r.regionsVersion);
    if (version) file.regionsVersion = version;
    const find = regionsFindOf(r.regionsFind);
    if (find) file.regionsFind = find;
    const looked = text(r.regionsLooked, 40);
    if (looked && Number.isFinite(Date.parse(looked))) file.regionsLooked = looked;
    if (r.noSort === true) file.noSort = true;
    return file;
}

/** A version of a picture's regions as the research says it (hex), else undefined. */
export function regionsVersionOf(v: unknown): string | undefined {
    return typeof v === 'string' && /^[0-9a-f]{1,64}$/i.test(v) ? v : undefined;
}

/** The research's frames of a picture, read defensively (sanitizePhotoRegions with P… and A…); none: undefined. */
export function parseMaterialRegions(v: unknown): MaterialRegion[] | undefined {
    const out = sanitizePhotoRegions(v, ref => researchPersonRef(ref), ref => (/^A\d{1,9}$/.test(ref) ? ref : null)) as MaterialRegion[];
    return out.length ? out : undefined;
}

const FIND_STATES: readonly MaterialRegionsFind['state'][] = ['queued', 'running', 'done', 'dropped'];

function regionsFindOf(v: unknown): MaterialRegionsFind | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const o = v as Record<string, unknown>;
    const task = typeof o.task === 'string' && /^T\d{1,9}$/.test(o.task) ? o.task : null;
    const state = FIND_STATES.find(s => s === o.state);
    const at = isoTime(o.at);
    if (!task || !state || !at) return undefined;
    const ahead = typeof o.ahead === 'number' && Number.isInteger(o.ahead) && o.ahead >= 0 ? o.ahead : undefined;
    return { task, state, ...(ahead !== undefined ? { ahead } : {}), at };
}

/** `houses` of a file: each house once by its key ("<town>|<house>"), its A… when valid; none: undefined. */
export function materialHousesOf(v: unknown): MaterialHouse[] | undefined {
    if (!Array.isArray(v)) return undefined;
    const out: MaterialHouse[] = [];
    const seen = new Set<string>();
    for (const x of v.slice(0, 200)) {
        if (!x || typeof x !== 'object') continue;
        const o = x as Record<string, unknown>;
        const key = typeof o.key === 'string' && o.key.length <= 200 && /^[^|\s][^|]*\|[^|]+$/.test(o.key) ? o.key : '';
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({ key, ...(typeof o.id === 'string' && /^A\d{1,9}$/.test(o.id) ? { id: o.id } : {}) });
        if (out.length >= 50) break;
    }
    return out.length ? out : undefined;
}

const LEFT_WHYS: readonly MaterialLeft['why'][] = ['nothing-said', 'nothing-new', 'dropped', 'accepted', 'refused'];

function leftOf(v: unknown): MaterialLeft | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const o = v as Record<string, unknown>;
    const at = isoTime(o.at);
    if (!at || !LEFT_WHYS.includes(o.why as MaterialLeft['why'])) return undefined;
    const sort = typeof o.sort === 'string' && /^sort-[0-9A-Za-z-]{1,60}$/.test(o.sort) ? o.sort : undefined;
    const said = text(o.said, 1000);
    return { at, why: o.why as MaterialLeft['why'], ...(sort ? { sort } : {}), ...(said ? { said } : {}) };
}

const SOURCE_REF = /^S\d{1,9}$/;

function sourceOfList(v: unknown): MaterialSourceOf[] {
    if (!Array.isArray(v)) return [];
    const out: MaterialSourceOf[] = [];
    for (const x of v.slice(0, 200)) {
        if (!x || typeof x !== 'object') continue;
        const o = x as Record<string, unknown>;
        const source = typeof o.source === 'string' ? o.source.trim() : '';
        if (!SOURCE_REF.test(source) || out.some(y => y.source === source)) continue;
        const via = o.via === 'input' || o.via === 'excerpt' || o.via === 'media' ? o.via : null;
        if (!via) continue;
        const title = text(o.title, 300);
        const cited = refs(o.cited).slice(0, 5);
        out.push({ source, via, ...(title ? { title } : {}), cited, citedCount: Math.max(count(o.citedCount), cited.length), inTree: o.inTree === true });
    }
    return out;
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/**
 * The research's uses of a file: `uses` of a file in `GET /material`, or the
 * answer of `GET /material/<I…>/uses` (the same fields; `of` with `material.sourceOf`).
 */
export function parseMaterialUses(v: unknown): MaterialUses | undefined {
    return usesOf(v);
}

function usesOf(v: unknown): MaterialUses | undefined {
    if (!v || typeof v !== 'object') return undefined;
    const u = v as Record<string, unknown>;
    const sources = Array.isArray(u.sources)
        ? [...new Set(u.sources.slice(0, 500).map(x => text(x, 40)).filter((x): x is string => !!x))] : [];
    const of = sourceOfList(u.of);
    return { excerpts: count(u.excerpts), sources, tasks: count(u.tasks), ...(of.length ? { of } : {}) };
}

export function parseMaterialBatch(raw: unknown): MaterialBatch | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const id = text(r.id, 120);
    if (!id) return null;
    const batch: MaterialBatch = {
        id, name: text(r.name, 300) ?? id,
        files: typeof r.files === 'number' && Number.isFinite(r.files) && r.files >= 0 ? Math.floor(r.files) : 0,
    };
    const at = isoTime(r.at);
    if (at) batch.at = at;
    const done = isoTime(r.done);
    if (done) batch.done = done;
    const persons = refs(r.persons);
    if (persons.length) batch.persons = persons;
    const note = text(r.note, 2000);
    if (note) batch.note = note;
    return batch;
}

export function parsePeople(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const ref = researchPersonRef(k);
        const name = text(v, 200);
        if (ref && name) out[ref] = name;
    }
    return out;
}

function parseFiles(raw: unknown): MaterialFile[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: MaterialFile[] = [];
    for (const r of raw) {
        const f = parseMaterialFile(r);
        if (f && !seen.has(f.id)) { seen.add(f.id); out.push(f); }
    }
    return out;
}

/** The bridge's `GET /material` answer as a list (unknown or broken records left out). */
export function parseMaterialList(body: unknown, fetchedAt: number = Date.now()): MaterialList {
    const b = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const batches = Array.isArray(b.batches)
        ? b.batches.map(parseMaterialBatch).filter((x): x is MaterialBatch => !!x) : [];
    return { files: parseFiles(b.files), batches, people: parsePeople(b.people), fetchedAt };
}

// ==================== HELPERS ====================

/** Lowercase extension of a file name ("tif"), or ''. */
export function fileExt(name: string | undefined): string {
    const m = /\.([a-z0-9]{1,8})$/i.exec(name ?? '');
    return m ? m[1].toLowerCase() : '';
}

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'heic', 'heif', 'bmp']);
const AUDIO_EXT = new Set(['mp3', 'm4a', 'wav', 'ogg', 'oga', 'flac', 'aac', 'opus']);

/** What a file is by its type (mime, else its extension). */
export function materialType(mime: string | undefined, name?: string): MaterialType {
    const m = (mime ?? '').toLowerCase();
    if (m.startsWith('image/')) return 'image';
    if (m === 'application/pdf') return 'pdf';
    if (m.startsWith('audio/')) return 'audio';
    if (m && m !== 'application/octet-stream') return 'file';
    const ext = fileExt(name);
    if (IMAGE_EXT.has(ext)) return 'image';
    if (ext === 'pdf') return 'pdf';
    if (AUDIO_EXT.has(ext)) return 'audio';
    return 'file';
}

/** Images a research without `material.thumb.kinds` makes no preview of (`?thumb=` answers 415 `thumb.type`). */
const NO_RESEARCH_THUMB_MIME = new Set(['image/tiff', 'image/gif', 'image/webp']);
const NO_RESEARCH_THUMB_EXT = new Set(['tif', 'tiff', 'gif', 'webp']);

/**
 * Does the research make a preview of this file (`?thumb=`)? Images and PDFs; TIFF / GIF / WebP only
 * with `kinds` (`material.thumb.kinds`), an older research answers 415 for them.
 */
export function researchMakesThumb(mime: string | undefined, name?: string, kinds = false): boolean {
    const type = materialType(mime, name);
    if (type === 'pdf') return true;
    if (type !== 'image') return false;
    if (kinds) return true;
    const m = (mime ?? '').toLowerCase();
    // An image by its type, else (no type given) by its name's extension.
    return m.startsWith('image/') ? !NO_RESEARCH_THUMB_MIME.has(m) : !NO_RESEARCH_THUMB_EXT.has(fileExt(name));
}

/** The item's name for its file type ("TIFF"), shown beside an image the app cannot show. */
function rawImageSuffix(mime: string | undefined, name: string | undefined): string {
    const m = (mime ?? '').toLowerCase();
    const ext = fileExt(name);
    if (m === 'image/tiff' || ext === 'tif' || ext === 'tiff') return 'TIFF';
    if (m === 'image/heic' || m === 'image/heif' || ext === 'heic' || ext === 'heif') return 'HEIC';
    return '';
}

/** The kind as a label: its kind (Photo, Document…), else by type (Image TIFF, PDF, Audio, File). */
export function materialKindLabel(item: Pick<MaterialItem, 'kind' | 'mime' | 'file' | 'attachment'> & { name?: string; title?: string; tree?: boolean }): string {
    const m = strings.materials;
    if (item.tree || item.file?.tree) return m.treeFile;
    if (item.kind) return m.kind[item.kind] ?? m.kind.other;
    const name = item.file?.name ?? item.attachment?.name ?? item.name ?? item.title;
    const type = materialType(item.mime, name);
    const label = m.type[type] ?? m.type.file;
    const suffix = type === 'image' ? rawImageSuffix(item.mime, name) : '';
    return suffix ? `${label} ${suffix}` : label;
}

/** The folder of a path inside its batch, for showing ("Grandma / Letters"), or ''. */
export function materialFolder(path: string | undefined): string {
    if (!path) return '';
    const parts = path.split('/').map(p => p.trim()).filter(Boolean);
    parts.pop();
    return parts.join(' / ');
}

/** "batch › folder"; a file outside a batch (also the tree's own file): "Single files". */
export function batchFolderLabel(item: Pick<MaterialItem, 'batch' | 'path'> & { origin?: MaterialItem['origin'] }): string {
    // A file of the tree without its original in the research: "In the tree" (where it came from is not told apart).
    if (item.origin === 'tree') return strings.materials.inTreeTag;
    if (!item.batch) return strings.materials.loose;
    const folder = materialFolder(item.path);
    return folder ? `${item.batch.name} › ${folder}` : item.batch.name;
}

export { foldText };

/** What a search of materials looks in: the title, the file's names, its path and its notes. */
export function materialSearchText(item: MaterialItem): string {
    return [
        item.title, item.file?.name, item.attachment?.name, item.path,
        ...(item.file?.notes ?? []).map(n => n.text), item.attachment?.note,
    ].filter(Boolean).join('\n');
}

/** Does the item match a search (every word, without diacritics, in materialSearchText)? */
export function materialMatches(item: MaterialItem, query: string, words: readonly string[] = queryWords(query)): boolean {
    return textHasWords(item, () => materialSearchText(item), words);
}

/**
 * A file the research keeps at a couple (`material.links`: the family F…, or one of its events): the tree holds it
 * at that union, so it is assigned as surely as a file of a person — sorting proposes no person for it.
 */
export function fileOnCouple(file: Pick<MaterialFile, 'links'> | undefined): boolean {
    return !!file?.links?.some(l => l.type === 'family' || (l.type === 'event' && /^F\d/.test(l.ref)));
}

/**
 * A file nobody said whom it concerns: no person on it, none from sorting, none on its batch and no couple.
 * `sourceOf` (the research has `material.sourceOf`): the file of a source counts as assigned (spec 102 §7).
 */
export function fileWithoutPerson(file: MaterialFile, list: Pick<MaterialList, 'batches'>, opts: { sourceOf?: boolean } = {}): boolean {
    if (file.persons.length || file.sorted?.persons?.length || fileOnCouple(file)) return false;
    if (opts.sourceOf && file.uses?.of?.length) return false;
    const batch = file.batch ? list.batches.find(b => b.id === file.batch) : undefined;
    return !batch?.persons?.length;
}

function noteOfSender(file: MaterialFile): string | undefined {
    const notes = (file.notes ?? []).filter(n => n.by === 'user').map(n => n.text);
    return notes.length ? notes.join('\n') : undefined;
}

/**
 * The note a research file takes along when it becomes a file of the tree
 * (linked, used as a portrait or as a source's file): the sender's last note,
 * the one the research reads as the file's note in a send (a file of the
 * tree without it reads as its note taken off). A file of the tree already:
 * its own note. None: no note of the sender.
 */
export function materialRecordNote(item: Pick<MaterialItem, 'file' | 'attachment'>): string | undefined {
    if (item.attachment) return item.attachment.note || undefined;
    const last = [...(item.file?.notes ?? [])].reverse().find(n => n.by === 'user');
    return last?.text || undefined;
}

function batchMap(list: Pick<MaterialList, 'batches'>): Map<string, MaterialBatch> {
    return new Map(list.batches.map(b => [b.id, b]));
}

/** A research file as an item (joined with the tree's attachment of the same original, when there is one). */
export function materialFileItem(
    file: MaterialFile, list: Pick<MaterialList, 'batches'>, attachment?: Attachment,
    batches: Map<string, MaterialBatch> = batchMap(list),
): MaterialItem {
    const batch = file.batch ? batches.get(file.batch) : undefined;
    const direct = [...file.persons];
    for (const p of file.sorted?.persons ?? []) if (!direct.includes(p)) direct.push(p);
    const viaBatch = (batch?.persons ?? []).filter(p => !direct.includes(p));
    // A file in the tree: the tree's title, kind and date (they are written to the research with the tree).
    const title = attachment?.title?.trim() || file.title?.trim() || '';
    const item: MaterialItem = {
        key: `m:${file.id}`,
        origin: attachment ? 'both' : 'archive',
        file,
        title: title || file.name,
        name: file.name,
        titled: !!title,
        persons: [...direct, ...viaBatch],
        viaBatch,
        here: file.here !== false,
    };
    if (attachment) item.attachment = attachment;
    const kind = attachment?.kind ?? file.kind;
    if (kind) item.kind = kind;
    const date = attachment?.date || file.date;
    if (date) item.date = date;
    const mime = file.mime ?? attachment?.original?.mimeType ?? attachment?.mimeType;
    if (mime) item.mime = mime;
    const bytes = file.bytes ?? attachment?.original?.bytes;
    if (bytes !== undefined) item.bytes = bytes;
    if (file.at) item.at = file.at;
    if (file.batch) item.batch = { id: file.batch, name: batch?.name ?? file.batch };
    if (file.path) item.path = file.path;
    const note = noteOfSender(file) ?? attachment?.note;
    if (note) item.noteUser = note;
    if (file.hidden) item.hidden = file.hidden.reason ? { reason: file.hidden.reason } : {};
    if (file.state) item.state = file.state;
    if (file.tree) item.tree = true;
    return item;
}

/** A file of the tree without its original in the research (`persons`: its people's keys, or one REFN). */
export function attachmentItem(att: Attachment, persons: string | null | readonly string[]): MaterialItem {
    const item: MaterialItem = {
        key: `a:${att.id}`,
        origin: 'tree',
        attachment: att,
        title: att.title?.trim() || att.name,
        name: att.name,
        titled: !!att.title?.trim(),
        mime: att.original?.mimeType ?? att.mimeType,
        bytes: att.original?.bytes ?? att.sizeBytes,
        persons: typeof persons === 'string' ? [persons] : persons ? [...persons] : [],
        viaBatch: [],
        here: true,
    };
    if (att.kind) item.kind = att.kind;
    if (att.date) item.date = att.date;
    if (att.note) item.noteUser = att.note;
    return item;
}

/** The research names the person at the file through the app's tree (`links`: the person, an event of theirs). */
export function materialLinkedTo(file: Pick<MaterialFile, 'links'>, refn: string): boolean {
    return (file.links ?? []).some(l => l.ref === refn && (l.type === 'person' || (l.type === 'event' && l.ref.startsWith('P'))));
}

/** The people of the tree's files by the original's hash (lowercase); a file taken out of the tree has none. */
function peopleBySha(data: Pick<StromData, 'media'>): Map<string, PersonId[]> {
    const out = new Map<string, PersonId[]>();
    for (const att of Object.values(data.media ?? {})) {
        const sha = att && typeof att === 'object' ? att.original?.sha256?.toLowerCase() : undefined;
        if (!sha) continue;
        const now = att.removed ? [] : mediaPersonIds(att);
        out.set(sha, [...new Set([...(out.get(sha) ?? []), ...now])]);
    }
    return out;
}

/**
 * The people the tree's files were taken off here since the research's version `base` (1220), by the original's
 * hash: until the next send writes it, the research still names them at those files through the tree (its
 * `links`), so a list read meanwhile would put them back. A person still at another record of the same original
 * is not taken off; a file taken out of the tree is taken off all its people.
 */
export function unsentFileRemovals(base: Pick<StromData, 'media'>, now: Pick<StromData, 'media'>): Map<string, Set<PersonId>> {
    const after = peopleBySha(now);
    const out = new Map<string, Set<PersonId>>();
    for (const [sha, before] of peopleBySha(base)) {
        const still = after.get(sha) ?? [];
        const off = before.filter(p => !still.includes(p));
        if (off.length) out.set(sha, new Set(off));
    }
    return out;
}

/** The item's people as the research has them: without those only at the tree's file (`treePersons`). */
export function researchPersonsOf(item: Pick<MaterialItem, 'persons' | 'treePersons'>): string[] {
    const tree = item.treePersons;
    return tree?.length ? item.persons.filter(p => !tree.includes(p)) : item.persons;
}

/** Does the file concern the person (directly, from sorting, or through its batch)? */
export function fileConcerns(file: MaterialFile, refn: string, batches: Map<string, MaterialBatch>): boolean {
    if (file.persons.includes(refn) || file.sorted?.persons?.includes(refn)) return true;
    const batch = file.batch ? batches.get(file.batch) : undefined;
    return !!batch?.persons?.includes(refn);
}

/** Newest first by `at`; items without it at the end in their order. */
export function sortMaterialItems(items: MaterialItem[]): MaterialItem[] {
    const time = (i: MaterialItem) => i.at ? Date.parse(i.at) : NaN;
    return items
        .map((item, index) => ({ item, index, t: time(item) }))
        .sort((a, b) => {
            const at = Number.isNaN(a.t), bt = Number.isNaN(b.t);
            if (at !== bt) return at ? 1 : -1;
            if (!at && a.t !== b.t) return b.t - a.t;
            return a.index - b.index;
        })
        .map(x => x.item);
}

/**
 * One person's materials: their attachments, joined with the research's files
 * by the original's hash (`both`), the research's files concerning the person
 * (`archive`) and attachments without an original there (`tree`). A person
 * without a REFN (or without a list): attachments only. Hidden files are left
 * out unless asked for.
 */
/** A person as the materials see them: the REFN and the files at the person (data v24: StromData.media). */
export interface MaterialPerson {
    refn?: string;
    attachments?: readonly Attachment[];
}

/** The person's REFN and files, from the tree. */
export function materialPerson(data: StromData, person: Pick<Person, 'id' | 'refn'>): MaterialPerson {
    return { refn: person.refn, attachments: personMedia(data, person.id) };
}

export function personMaterials(person: MaterialPerson, list?: MaterialList | null,
    opts: { includeHidden?: boolean; unsentOff?: ReadonlyMap<string, ReadonlySet<string>> } = {}): MaterialItem[] {
    const refn = researchPersonRef(person.refn);
    const attachments = person.attachments ?? [];
    if (!list || !refn) return attachments.map(a => attachmentItem(a, refn));
    const batches = batchMap(list);
    const bySha = new Map<string, MaterialFile>();
    for (const f of list.files) if (!bySha.has(f.sha)) bySha.set(f.sha, f);
    const used = new Set<string>();
    const items: MaterialItem[] = [];
    for (const att of attachments) {
        const file = att.original?.sha256 ? bySha.get(att.original.sha256.toLowerCase()) : undefined;
        if (file && !used.has(file.id)) {
            used.add(file.id);
            items.push(materialFileItem(file, list, att, batches));
        } else {
            items.push(attachmentItem(att, refn));
        }
    }
    for (const file of list.files) {
        if (used.has(file.id) || !fileConcerns(file, refn, batches)) continue;
        // Taken off the person here and not sent yet (1220): the research names them only through the tree's file.
        if (opts.unsentOff?.get(file.sha)?.has(refn) && materialLinkedTo(file, refn)
            && !(file.batch && batches.get(file.batch)?.persons?.includes(refn))) continue;
        items.push(materialFileItem(file, list, undefined, batches));
    }
    const shown = opts.includeHidden ? items : items.filter(i => !i.hidden);
    return sortMaterialItems(shown);
}

// ==================== GATES AND ACTIONS ====================

/** What the gates look at: the research's capabilities (also remembered), the tree, the device, the bridge. */
export interface MaterialEnv {
    features?: readonly string[] | null;
    /** The tree is linked to a research (or an archive). */
    linked: boolean;
    /** A computer, not touch (the same test as the research's actions: not `(pointer: coarse)`). */
    onComputer: boolean;
    /** The research's bridge answers now. */
    bridgeUp: boolean;
}

const has = (env: MaterialEnv, f: string) => !!env.features?.includes(f);

/** Materials from the research are shown (also from the cache while the research is not running). */
export function matList(env: MaterialEnv): boolean {
    return env.linked && env.onComputer && has(env, MATERIAL_LIST_FEATURE);
}

/** The research can assign and hide (the actions are offered; they work while the bridge answers). */
export function matAssign(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_ASSIGN_FEATURE);
}

/** The research makes previews now. */
export function matThumb(env: MaterialEnv): boolean {
    return matList(env) && env.bridgeUp && has(env, MATERIAL_THUMB_FEATURE);
}

/** The research's previews also of GIF, TIFF and WebP (`material.thumb.kinds`). */
export function matThumbKinds(env: MaterialEnv): boolean {
    return matThumb(env) && has(env, MATERIAL_THUMB_KINDS_FEATURE);
}

/** The research says where each file is used (`material.uses`). */
export function matUses(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_USES_FEATURE);
}

/** The research edits a file's title, kind and date (`material.edit`). */
export function matEdit(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_EDIT_FEATURE);
}

/** The research writes many files' details and people at once (`material.save`, 1224). */
export function matSave(env: MaterialEnv): boolean {
    return matEdit(env) && matAssign(env) && has(env, MATERIAL_SAVE_FEATURE);
}

/** The research's agent sorts files (`material.sort`; never an archive or a research waiting for its agent). */
export function matSort(env: MaterialEnv): boolean {
    // Not on a device of the home network (spec 094 §6): the agent works on the computer with the research.
    return matList(env) && has(env, MATERIAL_SORT_FEATURE) && researchDeviceAllows('material-sort');
}

/** The research keeps a run of batches (`material.sortRun`): one action sends up to 1500 files. */
export function matSortRun(env: MaterialEnv): boolean {
    return matSort(env) && has(env, MATERIAL_SORT_RUN_FEATURE);
}

/** The research says which sources a file is the file of (`material.sourceOf`). */
export function matSourceOf(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_SOURCE_OF_FEATURE);
}

/** The research says which files the agent left unassigned (`material.left`). */
export function matLeft(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_LEFT_FEATURE);
}

/** The research keeps a person's decision of a sorting's row for good (`material.decided`, spec 147 K2). */
export function matDecided(env: MaterialEnv): boolean {
    return matSort(env) && has(env, MATERIAL_DECIDED_FEATURE);
}

/** The research keeps a file's Don't sort (`material.noSort`, 1216), written by its edit. */
export function matNoSort(env: MaterialEnv): boolean {
    return matEdit(env) && has(env, MATERIAL_NO_SORT_FEATURE);
}

/** The research says which houses a file is material of (`material.houses`, 1128). */
export function matHouses(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_HOUSES_FEATURE);
}

/** The research says which files have the same content as an older one (`material.sameAs`). */
export function matSameAs(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_SAME_AS_FEATURE);
}

/** The research deletes a file for good, after the dialog's confirmation (`material.delete`). */
export function matDelete(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_DELETE_FEATURE);
}

/** The research lists its family tree files and deletes them (`material.trees`, taken only with `material.delete`). */
export function matTrees(env: MaterialEnv): boolean {
    return matDelete(env) && has(env, MATERIAL_TREES_FEATURE);
}

/** Frames on the research's pictures are read and written there (spec 188). */
export function matRegions(env: MaterialEnv): boolean {
    return matList(env) && has(env, MATERIAL_REGIONS_FEATURE);
}

/** The agent may be asked to find people and houses on the research's pictures (spec 188 §5, §10). */
export function matRegionsFind(env: MaterialEnv): boolean {
    return matRegions(env) && has(env, MATERIAL_REGIONS_FIND_FEATURE);
}

/** The research's setting "propose frames when sorting photos" may be shown and written (spec 188 §9). */
export function matRegionsAuto(env: MaterialEnv): boolean {
    return matRegionsFind(env) && has(env, REGIONS_AUTO_FEATURE);
}

/** The agent is told what to do with the files: details, frames, or both (`material.sort.what`, 199). */
export function matSortWhat(env: MaterialEnv): boolean {
    return matSort(env) && has(env, MATERIAL_SORT_WHAT_FEATURE);
}

/** A sorting's row is written whole, with its frames and houses (`material.save.regions`, 199). */
export function matSaveRegions(env: MaterialEnv): boolean {
    return matSave(env) && matRegions(env) && has(env, MATERIAL_SAVE_REGIONS_FEATURE);
}

export interface MaterialCaps {
    list: boolean;
    assign: boolean;
    thumb: boolean;
    /** The research's previews also of GIF, TIFF and WebP (`material.thumb.kinds`); absent: an older research. */
    thumbKinds?: boolean;
    bridgeUp: boolean;
    /** The research keeps the files' titles and places and gives them back (`material.links`). */
    links: boolean;
    /** The research edits a file outside the tree (`material.edit`). */
    edit: boolean;
    /** The research says where each file is used (`material.uses`). */
    uses: boolean;
    /** The research's agent sorts files (`material.sort`). */
    sort: boolean;
    /** The research keeps a run of batches (`material.sortRun`). */
    sortRun: boolean;
    /** The research says which sources a file is the file of (`material.sourceOf`). */
    sourceOf: boolean;
    /** The research says which files the agent left unassigned (`material.left`). */
    left: boolean;
    /** The research says which files have the same content as an older one (`material.sameAs`). */
    sameAs: boolean;
    /** The research says which houses a file is material of (`material.houses`); absent: an older research. */
    houses?: boolean;
    /** The research keeps a sorting's rows decided for good (`material.decided`, spec 147 K2); absent: an older research. */
    decided?: boolean;
    /** The research keeps a file's Don't sort (`material.noSort`, 1216); absent: this browser keeps it. */
    noSort?: boolean;
    /** The research writes many files' details and people at once (`material.save`, 1224); absent: one file after another. */
    save?: boolean;
    /** The research deletes a file for good (`material.delete`). */
    delete: boolean;
    /** The research lists its family tree files and deletes them with their source (`material.trees`, spec 117 §5). */
    trees?: boolean;
    /** The research keeps the tree's own files (`media.app`). */
    mediaApp: boolean;
    /** The research keeps frames of people and houses on its photos (`material.regions`, spec 188); absent: an older research. */
    regions?: boolean;
    /** The agent is told what to do: details, frames, or both (`material.sort.what`, 199); absent: an older research. */
    sortWhat?: boolean;
    /** Frames and houses are written with a file's details in one save (`material.save.regions`, 199); absent: an older research. */
    saveRegions?: boolean;
    /** Links into the research open (`/status.links`, also remembered); default yes. */
    openLinks?: boolean;
}

export function materialCaps(env: MaterialEnv & { openLinks?: boolean }): MaterialCaps {
    const caps: MaterialCaps = {
        list: matList(env), assign: matAssign(env), thumb: matThumb(env), bridgeUp: env.bridgeUp,
        links: env.linked && has(env, MATERIAL_LINKS_FEATURE),
        edit: matEdit(env), uses: matUses(env), sort: matSort(env),
        sortRun: matSortRun(env), sourceOf: matSourceOf(env), left: matLeft(env), sameAs: matSameAs(env), delete: matDelete(env), trees: matTrees(env),
        mediaApp: env.linked && has(env, MEDIA_APP_FEATURE),
    };
    if (matThumbKinds(env)) caps.thumbKinds = true;
    if (matDecided(env)) caps.decided = true;
    if (matHouses(env)) caps.houses = true;
    if (matNoSort(env)) caps.noSort = true;
    if (matSave(env)) caps.save = true;
    if (matRegions(env)) caps.regions = true;
    if (matSortWhat(env)) caps.sortWhat = true;
    if (matSaveRegions(env)) caps.saveRegions = true;
    if (env.openLinks !== undefined) caps.openLinks = env.openLinks;
    return caps;
}

export type MaterialActionId =
    | 'open' | 'assign' | 'removeFromPerson' | 'hide' | 'restore'
    | 'openSystem' | 'showInBatch' | 'download' | 'useAsPortrait' | 'removeFromTree' | 'edit' | 'attach' | 'toList' | 'makeSource';

export interface MaterialAction {
    id: MaterialActionId;
    /** Offered, but not now: why. */
    disabled?: 'bridgeDown';
    /** removeFromPerson: the person is on the item only through its batch (offer removing from the whole batch). */
    viaBatch?: boolean;
}

export interface MaterialActionContext {
    /** The person whose materials are shown (REFN). */
    person?: string | null;
    /** Where the actions are shown: the item's ⋯ menu (default) or the viewer. */
    where?: 'menu' | 'viewer';
    /** The tree already has the item's file as a picture it shows (at another person): Use as portrait… needs no bridge. */
    treeCopy?: (item: MaterialItem) => boolean;
}

interface ActionRow {
    id: MaterialActionId;
    /** Offered for the item at all. */
    when: (item: MaterialItem, caps: MaterialCaps, ctx: MaterialActionContext) => boolean;
    /** Writes to the research: offered but disabled while the bridge does not answer. */
    writes?: boolean | ((item: MaterialItem, ctx: MaterialActionContext) => boolean);
    extra?: (item: MaterialItem, ctx: MaterialActionContext) => Partial<MaterialAction>;
}

const inArchive = (item: MaterialItem) => item.origin !== 'tree' && !!item.file;
/** A file with a place in the tree. */
// The tree's file (not one taken out of it, spec 102 §9).
const inTree = (item: MaterialItem) => !!item.attachment && !item.attachment.removed;

/**
 * The actions in their order (the ⋯ menu and the viewer are built from this;
 * later actions — editing, using as a portrait… — are new rows here).
 */
const ACTION_ROWS: ActionRow[] = [
    { id: 'open', when: () => true },
    // Title, kind and date (spec 102 §2): the tree's file in the tree, material outside it in the research.
    { id: 'edit', writes: (i) => !i.attachment, when: (i, c) => (i.attachment ? true : inArchive(i) && c.edit) },
    // Link to… (spec 102 §4): a file of the tree in the tree; material outside it needs its working copy from the bridge.
    { id: 'attach', writes: (i) => !inTree(i), when: (i, c) => inTree(i) || (inArchive(i) && c.assign) },
    // Add to list… (spec 191 §1): the lists are the tree's, so no bridge; never a family tree file.
    { id: 'toList', when: (i) => !i.tree },
    // Create a source from this file… (spec 102 §5): as Link to…, the file becomes the source's evidence.
    { id: 'makeSource', writes: (i) => !inTree(i), when: (i, c) => inTree(i) || (inArchive(i) && c.assign) },
    {
        id: 'removeFromPerson', writes: true,
        when: (i, c, x) => inArchive(i) && c.assign && !!x.person && i.persons.includes(x.person),
        extra: (i, x) => (x.person && i.viaBatch.includes(x.person) ? { viaBatch: true } : {}),
    },
    // Hide… only for material outside the tree; a file in it is removed from the tree instead (§9).
    { id: 'hide', writes: true, when: (i, c) => inArchive(i) && c.assign && !i.hidden && !inTree(i) },
    // Restore: a file taken out of the tree comes back to the tree with its places (no bridge needed).
    { id: 'restore', writes: (i) => !i.removedId, when: (i, c) => inArchive(i) && (c.assign || !!i.removedId) && !!i.hidden },
    { id: 'openSystem', when: (i, c) => inArchive(i) && c.openLinks !== false },
    { id: 'showInBatch', when: (i) => inArchive(i) && !!i.batch },
    { id: 'download', when: (i) => i.origin === 'tree' },
    // A picture as the person's portrait (spec 107 §4; the menu leaves it out where the person cannot change): the tree's
    // attachment, or a picture of the research the person is named in — its working copy comes over the bridge, so it
    // waits for the bridge (as Link to…) unless the tree already has the file at another person.
    {
        id: 'useAsPortrait',
        writes: (i, x) => !isPortraitCandidate(i.attachment) && !x.treeCopy?.(i),
        when: (i, c, x) => isPortraitCandidate(i.attachment) || (isMaterialPortraitCandidate(i, x.person) && (c.assign || !!x.treeCopy?.(i))),
    },
    { id: 'removeFromTree', when: (i) => inTree(i) },
];

/** An attachment that can become a portrait: a picture the tree shows (not only its original kept by the research). */
export function isPortraitCandidate(att: Attachment | undefined): boolean {
    return !!att && att.mimeType.startsWith('image/') && !att.originalOnly && !!att.dataUrl;
}

/** Pictures a portrait can be cut from (the working copy the tree makes of them shows them). */
const PORTRAIT_MIMES = ['image/jpeg', 'image/png'];

/**
 * A picture of the research that names the person (REFN) and is not the
 * tree's file at them: Use as portrait… makes it the tree's file at the person.
 */
export function isMaterialPortraitCandidate(item: MaterialItem, person: string | null | undefined): boolean {
    if (item.attachment || item.tree || item.removedId || item.hidden || !inArchive(item) || !person || !item.persons.includes(person)) return false;
    return PORTRAIT_MIMES.includes((item.mime ?? item.file?.mime ?? '').toLowerCase());
}

/** The actions of one item (P1). */
export function materialActions(item: MaterialItem, caps: MaterialCaps, ctx: MaterialActionContext = {}): MaterialAction[] {
    const out: MaterialAction[] = [];
    // A family tree file (spec 117 §5): Details only; Delete permanently… is the menu's own last row.
    if (item.tree) return [{ id: 'open' }];
    for (const row of ACTION_ROWS) {
        if (!row.when(item, caps, ctx)) continue;
        const action: MaterialAction = { id: row.id, ...(row.extra?.(item, ctx) ?? {}) };
        const writes = typeof row.writes === 'function' ? row.writes(item, ctx) : row.writes;
        if (writes && !caps.bridgeUp) action.disabled = 'bridgeDown';
        out.push(action);
    }
    return out;
}

/** Who a file names itself: its own people and those from sorting (not its batch's). */
export function directPersons(file: Pick<MaterialFile, 'persons' | 'sorted'>): string[] {
    const out = [...file.persons];
    for (const p of file.sorted?.persons ?? []) if (!out.includes(p)) out.push(p);
    return out;
}

/** Where a file came from by its `from` (a key of `materials.from`; null: not known). */
export function materialFromKey(from: string | undefined): 'app' | 'batch' | 'phone' | 'cli' | null {
    const f = (from ?? '').toLowerCase();
    if (!f) return null;
    if (f.includes('batch')) return 'batch';
    if (f.includes('phone')) return 'phone';
    if (f.includes('terminal') || f === 'cli') return 'cli';
    if (f.includes('app')) return 'app';
    return null;
}

/** The people an assign really put on files (by the records before and after), in `add`'s order. */
export function addedPersons(before: readonly MaterialFile[], after: readonly MaterialFile[], add: readonly string[]): string[] {
    const prev = new Map(before.map(f => [f.id, new Set(directPersons(f))]));
    const got = new Set<string>();
    for (const f of after) {
        const was = prev.get(f.id) ?? new Set<string>();
        for (const p of directPersons(f)) if (!was.has(p)) got.add(p);
    }
    return add.filter(p => got.has(p));
}

/**
 * The writes that take an assign back: each person off the files the
 * operation really added them to, and back on the files it really took them
 * off (not where they were before). Files with the same change share one
 * request. Pure.
 */
export function assignUndoRequests(before: readonly MaterialFile[], after: readonly MaterialFile[]): AssignRequest[] {
    const prev = new Map(before.map(f => [f.id, new Set(directPersons(f))]));
    const byFile = new Map<string, { add: string[]; remove: string[] }>();
    for (const f of after) {
        const was = prev.get(f.id);
        if (!was) continue;
        const now = new Set(directPersons(f));
        const change = { add: [...was].filter(p => !now.has(p)), remove: [...now].filter(p => !was.has(p)) };
        if (change.add.length || change.remove.length) byFile.set(f.id, change);
    }
    const groups = new Map<string, AssignRequest>();
    for (const [id, change] of byFile) {
        const key = `${[...change.add].sort().join(',')}|${[...change.remove].sort().join(',')}`;
        const req = groups.get(key);
        if (req) req.files!.push(id);
        else groups.set(key, { files: [id], ...(change.add.length ? { add: change.add } : {}), ...(change.remove.length ? { remove: change.remove } : {}) });
    }
    return [...groups.values()];
}

/** The write that takes a batch's assign back (only the people it really added or took off; null: nothing). */
export function batchUndoRequest(batch: Pick<MaterialBatch, 'id' | 'persons'>, add: readonly string[], remove: readonly string[]): AssignRequest | null {
    const had = new Set(batch.persons ?? []);
    const added = add.filter(p => !had.has(p));
    const removed = remove.filter(p => had.has(p));
    if (!added.length && !removed.length) return null;
    return { batch: batch.id, ...(removed.length ? { add: removed } : {}), ...(added.length ? { remove: added } : {}) };
}

/** How many materials the person has (menu, card tooltip): items without hidden ones; without the list: attachments. */
export function personMaterialCount(person: MaterialPerson, list: MaterialList | null | undefined, listOn: boolean): number {
    if (!listOn) return person.attachments?.length ?? 0;
    return personMaterials(person, list).length;
}

/**
 * Counts for many people at once (card tooltips): the same number as
 * `personMaterials(person, list).length`, with the list indexed once.
 */
export function materialCounter(list: MaterialList | null | undefined): (person: MaterialPerson) => number {
    if (!list) return person => person.attachments?.length ?? 0;
    const batches = batchMap(list);
    const bySha = new Map<string, MaterialFile>();
    const byRefn = new Map<string, MaterialFile[]>();
    for (const f of list.files) {
        if (!bySha.has(f.sha)) bySha.set(f.sha, f);
        const refs = new Set([...f.persons, ...(f.sorted?.persons ?? []), ...((f.batch ? batches.get(f.batch)?.persons : undefined) ?? [])]);
        for (const r of refs) {
            const files = byRefn.get(r);
            if (files) files.push(f); else byRefn.set(r, [f]);
        }
    }
    return person => {
        const refn = researchPersonRef(person.refn);
        const attachments = person.attachments ?? [];
        if (!refn) return attachments.length;
        const used = new Set<string>();
        let n = 0;
        for (const att of attachments) {
            const file = att.original?.sha256 ? bySha.get(att.original.sha256.toLowerCase()) : undefined;
            if (file && !used.has(file.id)) {
                used.add(file.id);
                if (!file.hidden) n++;
            } else {
                n++;
            }
        }
        for (const f of byRefn.get(refn) ?? []) if (!used.has(f.id) && !f.hidden) n++;
        return n;
    };
}

// ==================== BRIDGE CLIENT ====================

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface BridgeOptions {
    fetchImpl?: FetchLike;
    signal?: AbortSignal;
    /** Waiting between quiet retries (tests replace it). */
    sleep?: (ms: number) => Promise<void>;
    timeoutMs?: number;
    /** Waits after a busy answer (the research's own `Retry-After` wins, up to `MAX_RETRY_WAIT_MS`). */
    retryDelaysMs?: readonly number[];
    now?: () => number;
}

export type MaterialErrorKind =
    | 'person' | 'file' | 'batch' | 'readonly' | 'busy' | 'body' | 'query'
    | 'gone' | 'missing' | 'type' | 'size' | 'unknown' | 'down' | 'aborted'
    // Held until something is settled in the research (sealed elsewhere, files not downloaded, its disk full; 017 U7).
    | 'held'
    // spec 188: a picture's frames changed in the research meanwhile (409 material.regions-changed: `regions` the
    // research's now); a house it does not know (404 material.house); no agent to find people and houses (403 task.agent).
    | 'changed' | 'house' | 'agent';

export interface MaterialError {
    kind: MaterialErrorKind;
    /** HTTP status (0: no answer). */
    status: number;
    code?: string;
    params?: Record<string, unknown>;
    /** Seconds the research asked to wait (busy). */
    retry?: number;
    /** `held`: what holds it, with the research's sentence (its language, shown as it is). */
    held?: ResearchWriteHeld;
    /** `changed` (spec 188): the picture's frames and their version as the research has them now. */
    regions?: { regions: MaterialRegion[]; regionsVersion: string };
    /** The research's own sentence of a refusal (its language; never only its code), when it said one. */
    said?: string;
    /** `down`: no answer in the time the app waits (the research may still do it); else the connection failed. */
    timedOut?: true;
}

export type MaterialResult<T> = { ok: true; value: T } | { ok: false; error: MaterialError };

export const MATERIAL_TIMEOUT_MS = 30_000;

/** How long a request waits for the bridge (tests shorten it with `__STROM_MATERIAL_TIMEOUT_MS`). */
function materialTimeoutMs(): number {
    const t = (globalThis as { __STROM_MATERIAL_TIMEOUT_MS?: unknown }).__STROM_MATERIAL_TIMEOUT_MS;
    return typeof t === 'number' && t > 0 ? t : MATERIAL_TIMEOUT_MS;
}
export const BUSY_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;
/** The longest quiet wait for a busy research, whatever it asks for. */
export const MAX_RETRY_WAIT_MS = 10_000;

const CODE_KINDS: Record<string, MaterialErrorKind> = {
    'material.person': 'person',
    'material.file': 'file',
    'material.batch': 'batch',
    'material.readonly': 'readonly',
    'material.busy': 'busy',
    'material.body': 'body',
    // The same write's id with another content (`material.save`): never a busy research to ask again.
    'material.op': 'body',
    'material.query': 'query',
    'media.gone': 'gone',
    'thumb.type': 'type',
    'thumb.size': 'size',
    'thumb.busy': 'busy',
    'material.regions-changed': 'changed',
    'material.not-image': 'type',
    'material.house': 'house',
    'task.agent': 'agent',
};

/** A refusal of the bridge (`{error, code, text, params?}`) as an error of the app. */
export function materialErrorOf(status: number, body: unknown, retryAfter?: string | null): MaterialError {
    const b = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const code = typeof b.code === 'string' ? b.code : undefined;
    // Never a busy research to try again quietly: its sentence says what to do there.
    const held = status === 409 || status === 507 ? writeHeldOfCode(code, b.error, b.params) : null;
    if (held) return { kind: 'held', status, ...(code ? { code } : {}), held };
    let kind: MaterialErrorKind = code && CODE_KINDS[code] ? CODE_KINDS[code] : 'unknown';
    if (kind === 'unknown') {
        if (status === 409 || status === 503) kind = 'busy';
        else if (status === 410) kind = 'gone';
        else if (status === 403) kind = 'readonly';
        else if (status === 415) kind = 'type';
        else if (status === 404) kind = 'missing';
    }
    const err: MaterialError = { kind, status };
    if (code) err.code = code;
    if (b.params && typeof b.params === 'object') err.params = b.params as Record<string, unknown>;
    const fromHeader = retryAfter ? Number(retryAfter) : NaN;
    const retry = Number.isFinite(fromHeader) ? fromHeader : typeof b.retry === 'number' ? b.retry : NaN;
    if (Number.isFinite(retry) && retry >= 0) err.retry = retry;
    const sentence = cleanText(typeof b.text === 'string' && b.text ? b.text : b.error, 400);
    if (sentence && sentence !== code) err.said = sentence;
    if (kind === 'changed') {
        const now = b.regions !== undefined || b.regionsVersion !== undefined ? b : (err.params ?? {});
        err.regions = { regions: parseMaterialRegions(now.regions) ?? [], regionsVersion: regionsVersionOf(now.regionsVersion) ?? '' };
    }
    return err;
}

/** The app's text for an error (`agent`: a research with its agent, else the Strom archive). */
export function materialErrorText(err: MaterialError, agent: boolean): string {
    const m = strings.materials;
    switch (err.kind) {
        case 'person': return agent ? m.errPersonResearch : m.errPerson;
        case 'file': return agent ? m.errFileResearch : m.errFile;
        case 'readonly': return agent ? m.errReadonlyResearch : m.errReadonly;
        case 'busy': return agent ? m.errBusyResearch : m.errBusy;
        case 'gone': return agent ? m.notHereResearch : m.notHere;
        case 'held': return err.held?.said || m.errGeneric;
        default: return m.errGeneric;
    }
}

/** What the error offers: load again (the research changed), try again (busy), or nothing. */
export function materialErrorAction(err: MaterialError): 'reload' | 'retry' | null {
    if (err.kind === 'person' || err.kind === 'file' || err.kind === 'batch') return 'reload';
    if (err.kind === 'busy') return 'retry';
    return null;
}

const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> => new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});

/** A bridge's answer as read (also for the other writes of the bridge: source-retract.ts). */
export interface RawAnswer { status: number; body: unknown; retryAfter: string | null; res?: Response }

/** One request with a timeout; null body when the answer is not JSON (or `raw`: the response is kept unread). */
async function request(url: string, init: RequestInit, opts: BridgeOptions, raw = false): Promise<RawAnswer | MaterialError> {
    const fetchImpl: FetchLike = opts.fetchImpl ?? ((u, i) => fetch(u, i));
    const timeout = new AbortController();
    let late = false;
    const timer = setTimeout(() => { late = true; timeout.abort(); }, opts.timeoutMs ?? materialTimeoutMs());
    const onAbort = () => timeout.abort();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
        const res = await fetchImpl(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', ...init, signal: timeout.signal });
        const retryAfter = res.headers?.get?.('Retry-After') ?? null;
        if (raw && res.ok) return { status: res.status, body: null, retryAfter, res };
        let body: unknown = null;
        try { body = await res.json(); } catch { body = null; }
        return { status: res.status, body, retryAfter };
    } catch {
        if (opts.signal?.aborted) return { kind: 'aborted', status: 0 };
        return { kind: 'down', status: 0, ...(late ? { timedOut: true as const } : {}) };
    } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
    }
}

/**
 * A request that is asked again, quietly, while the research is busy (409):
 * three more times after 1, 2 and 4 s, or after what it asks for (capped).
 */
export async function withBusyRetry(url: string, init: RequestInit, opts: BridgeOptions, raw = false,
    retryIf: (answer: RawAnswer) => boolean = () => true): Promise<RawAnswer | MaterialError> {
    const delays = opts.retryDelaysMs ?? BUSY_RETRY_DELAYS_MS;
    const sleep = opts.sleep ?? ((ms: number) => defaultSleep(ms, opts.signal));
    for (let attempt = 0; ; attempt++) {
        const answer = await request(url, init, opts, raw);
        if ('kind' in answer) return answer;
        if (answer.status !== 409 || attempt >= delays.length || !retryIf(answer)) return answer;
        const err = materialErrorOf(answer.status, answer.body, answer.retryAfter);
        const wait = err.retry !== undefined ? Math.min(err.retry * 1000, MAX_RETRY_WAIT_MS) : delays[attempt];
        await sleep(wait);
        if (opts.signal?.aborted) return { kind: 'aborted', status: 0 };
    }
}

export function postInit(body: unknown): RequestInit {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export interface MaterialQuery {
    /** The person's REFN: their files. */
    person?: string;
    /** One batch's files. */
    batch?: string;
    /** Only batches and people, no files. */
    files0?: boolean;
    /** The family tree files too (`?trees=1`, only with `material.trees`, spec 117 §5). */
    trees?: boolean;
}

/** The URL of `GET /material` with its filters, or null when a filter is not valid (never the whole list instead). */
export function materialUrl(base: string, q: MaterialQuery = {}): string | null {
    const params: string[] = [];
    if (q.person !== undefined) {
        const ref = researchPersonRef(q.person);
        if (!ref) return null;
        params.push(`person=${ref}`);
    }
    if (q.batch !== undefined) {
        const batch = typeof q.batch === 'string' ? q.batch.trim() : '';
        if (!batch || batch.length > 120) return null;
        params.push(`batch=${encodeURIComponent(batch)}`);
    }
    if (q.files0) params.push('files=0');
    if (q.trees) params.push('trees=1');
    return withAppVersion(`${base}/material${params.length ? `?${params.join('&')}` : ''}`);
}

/**
 * The fewest `GET /material` asks that list these research files as the
 * research has them now (1128): one per batch, else per person, the whole
 * list for a file of neither or when more than `most` asks would go.
 */
export function materialFilesQueries(files: readonly Pick<MaterialFile, 'batch' | 'persons'>[], most = 3): MaterialQuery[] {
    const out = new Map<string, MaterialQuery>();
    for (const f of files) {
        const person = f.persons.map(p => researchPersonRef(p)).find((p): p is string => !!p);
        const q: MaterialQuery | null = f.batch && materialUrl('', { batch: f.batch }) ? { batch: f.batch } : person ? { person } : null;
        if (!q) return [{}];
        out.set(q.batch !== undefined ? `b:${q.batch}` : `p:${q.person}`, q);
    }
    return out.size > most ? [{}] : [...out.values()];
}

/**
 * The app's own writes into the research's records (`assign`/`hide` answers merged into the cache, 1220), by
 * tree and file id, numbered in the order they came. A list asked before one of them and answered after it
 * (a big list read while a person was taken off a file) is older than the write: the written record stays.
 */
let ownWriteSeq = 0;
const ownWrites = new Map<string, Map<string, { file: MaterialFile; seq: number; at: number }>>();
/** The last own write numbered when a list was asked (the lists `fetchMaterial` answered). */
const listAskedAt = new WeakMap<MaterialList, number>();
/** How long an own write is kept against a list asked before it. */
const OWN_WRITE_KEEP_MS = 10 * 60_000;

function noteOwnWrites(treeId: string, files: readonly MaterialFile[], now: number): void {
    const seq = ++ownWriteSeq;
    const mine = ownWrites.get(treeId) ?? new Map<string, { file: MaterialFile; seq: number; at: number }>();
    for (const [id, w] of mine) if (now - w.at > OWN_WRITE_KEEP_MS) mine.delete(id);
    for (const file of files) mine.set(file.id, { file, seq, at: now });
    ownWrites.set(treeId, mine);
}

/**
 * Records read fresh after the research took a send in (1220): a list asked before it and answered after it
 * keeps these, as it keeps the app's own writes.
 */
export function keepFreshRecords(treeId: string, files: readonly MaterialFile[], now: number = Date.now()): void {
    if (files.length) noteOwnWrites(treeId, files, now);
}

/** A list answer with the records the app wrote after it was asked put back as written (pure but for the memory). */
export function withOwnWritesSince(treeId: string, list: MaterialList, now: number = Date.now()): MaterialList {
    const asked = listAskedAt.get(list);
    const mine = ownWrites.get(treeId);
    if (asked === undefined || !mine?.size) return list;
    const newer = new Map<string, MaterialFile>();
    for (const [id, w] of mine) if (w.seq > asked && now - w.at <= OWN_WRITE_KEEP_MS) newer.set(id, w.file);
    if (!newer.size || !list.files.some(f => newer.has(f.id))) return list;
    return { ...list, files: list.files.map(f => newer.get(f.id) ?? f) };
}

/** The research's materials (`GET /material`). */
export async function fetchMaterial(base: string, q: MaterialQuery = {}, opts: BridgeOptions = {}): Promise<MaterialResult<MaterialList>> {
    const url = materialUrl(base, q);
    if (!url) return { ok: false, error: { kind: 'query', status: 0 } };
    const asked = ownWriteSeq;
    const answer = await withBusyRetry(url, { method: 'GET' }, opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const value = parseMaterialList(answer.body, (opts.now ?? Date.now)());
        listAskedAt.set(value, asked);
        return { ok: true, value };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

export interface AssignRequest {
    /** Files (I…), or a whole batch. */
    files?: string[];
    batch?: string;
    add?: string[];
    remove?: string[];
}

export interface AssignAnswer {
    files: MaterialFile[];
    people: Record<string, string>;
    kept: MaterialKept[];
    /** The research's head after the write ('' = not said). */
    head: string;
    /** The research's head the write was made on ('' = not said: an older research). */
    parent: string;
}

/** The answer to `POST /material/hide`. */
export interface HideAnswer {
    files: MaterialFile[];
    people: Record<string, string>;
    /** The research's head after the write ('' = not said). */
    head: string;
    /** The research's head the write was made on ('' = not said: an older research). */
    parent: string;
}

function parseKept(raw: unknown): MaterialKept[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((k): MaterialKept[] => {
        if (!k || typeof k !== 'object') return [];
        const o = k as Record<string, unknown>;
        const id = typeof o.id === 'string' && FILE_ID.test(o.id) ? o.id : null;
        const person = researchPersonRef(o.person);
        const batch = text(o.batch, 120);
        return id && person && batch ? [{ id, person, batch }] : [];
    });
}

const bodyError = (): MaterialResult<never> => ({ ok: false, error: { kind: 'body', status: 0 } });

/** Add or remove people on files or on a whole batch (`POST /material/assign`). */
export async function assignMaterial(base: string, req: AssignRequest, opts: BridgeOptions = {}): Promise<MaterialResult<AssignAnswer>> {
    const add = req.add ?? [];
    const remove = req.remove ?? [];
    const hasFiles = Array.isArray(req.files) && req.files.length > 0;
    if (hasFiles === !!req.batch || (add.length === 0 && remove.length === 0)) return bodyError();
    if (![...add, ...remove].every(p => researchPersonRef(p) === p)) return bodyError();
    if (hasFiles && !req.files!.every(f => FILE_ID.test(f))) return bodyError();
    const body: Record<string, unknown> = hasFiles ? { files: req.files } : { batch: req.batch };
    if (add.length) body.add = add;
    if (remove.length) body.remove = remove;
    const answer = await withBusyRetry(withAppVersion(`${base}/material/assign`), postInit(body), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        return { ok: true, value: { files: parseFiles(b.files), people: parsePeople(b.people), kept: parseKept(b.kept), head: isResearchHead(b.head) ?? '', parent: isResearchHead(b.parent) ?? '' } };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

export interface HideRequest {
    files: string[];
    hidden: boolean;
    reason?: HiddenReason;
}

/** Hide or restore files (`POST /material/hide`). */
export async function hideMaterial(base: string, req: HideRequest, opts: BridgeOptions = {}): Promise<MaterialResult<HideAnswer>> {
    if (!req.files.length || !req.files.every(f => FILE_ID.test(f))) return bodyError();
    const body: Record<string, unknown> = { files: req.files, hidden: req.hidden };
    if (req.hidden && req.reason) body.reason = req.reason;
    const answer = await withBusyRetry(withAppVersion(`${base}/material/hide`), postInit(body), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        return { ok: true, value: { files: parseFiles(b.files), people: parsePeople(b.people), head: isResearchHead(b.head) ?? '', parent: isResearchHead(b.parent) ?? '' } };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

export interface EditRequest {
    ids: string[];
    /** '' clears it. */
    title?: string;
    kind?: MaterialKind | '';
    /** GEDCOM-like text; '' clears it. */
    date?: string;
    /** Don't sort (`material.noSort`, 1216): true marks the files, false takes the mark off. */
    noSort?: boolean;
}

/** What a file had before an edit (the undo sends it back). */
export type EditWas = Record<string, { title?: string; kind?: MaterialKind | ''; date?: string; noSort?: boolean }>;

/** The answer to `POST /material/edit`. */
export interface EditAnswer {
    files: MaterialFile[];
    people: Record<string, string>;
    was: EditWas;
    head: string;
    parent: string;
}

function parseWas(raw: unknown): EditWas {
    const out: EditWas = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!FILE_ID.test(id) || !v || typeof v !== 'object') continue;
        const o = v as Record<string, unknown>;
        const was: EditWas[string] = {};
        if (typeof o.title === 'string') was.title = cleanText(o.title, 500) ?? '';
        if (o.kind === '' || (typeof o.kind === 'string' && KINDS.includes(o.kind as MaterialKind))) was.kind = o.kind as MaterialKind | '';
        if (typeof o.date === 'string') was.date = cleanText(o.date, 100) ?? '';
        if (typeof o.noSort === 'boolean') was.noSort = o.noSort;
        out[id] = was;
    }
    return out;
}

/** A file's title, kind and date outside the tree (`POST /material/edit`, `material.edit`; spec 102 §2); its Don't sort (`material.noSort`). */
export async function editMaterial(base: string, req: EditRequest, opts: BridgeOptions = {}): Promise<MaterialResult<EditAnswer>> {
    if (!req.ids.length || req.ids.length > 500 || !req.ids.every(f => FILE_ID.test(f))) return bodyError();
    const body: Record<string, unknown> = { ids: req.ids };
    if (req.title !== undefined) body.title = req.title;
    if (req.kind !== undefined) body.kind = req.kind;
    if (req.date !== undefined) body.date = req.date;
    if (req.noSort !== undefined) body.noSort = req.noSort;
    if (Object.keys(body).length === 1) return bodyError();
    const answer = await withBusyRetry(withAppVersion(`${base}/material/edit`), postInit(body), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        return { ok: true, value: { files: parseFiles(b.files), people: parsePeople(b.people), was: parseWas(b.was), head: isResearchHead(b.head) ?? '', parent: isResearchHead(b.parent) ?? '' } };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

// ==================== MANY FILES IN ONE WRITE (`material.save`, 1224) ====================

/** The most files one `POST /material/save` takes. */
export const MATERIAL_SAVE_MAX = 500;
/** Waits before the same write is sent again after a lost connection (the research answers what it did the first time). */
export const LOST_RETRY_DELAYS_MS = [1000, 3000] as const;

/** One file's part of the write: a field left out stays, '' clears it. */
export interface SaveItem {
    id: string;
    title?: string;
    kind?: MaterialKind | '';
    date?: string;
    add?: string[];
    remove?: string[];
    /** Houses (A…) the file becomes, or stops being, material of (`material.save.regions`, 199, as all below). */
    addHouses?: string[];
    removeHouses?: string[];
    /** The photo's whole list of frames after the write, made of the version `regionsBase` ('' = none). */
    regions?: Record<string, unknown>[];
    regionsBase?: string;
    /** The sorting whose proposal is taken (sort-…): a frame of it missing in `regions` is turned down. Alone it says nothing. */
    sort?: string;
}

/** What a file had before a write, its frames exactly as the research keeps them. */
export type SaveWas = EditWas[string] & { regions?: Record<string, unknown>[]; regionsVersion?: string };

/** What came of one file: written whole (`was`, `added`, `removed`… undo it), or nothing of it and why. */
export type SaveResult =
    | { id: string; ok: true; changed: boolean; was: SaveWas; added: string[]; removed: string[];
        addedHouses?: string[]; removedHouses?: string[];
        /** The version of the photo's frames after the write: what its undo is made on. */
        regionsVersion?: string }
    | { id: string; ok: false; code: string; said?: string; params?: Record<string, unknown> };

/** The answer to `POST /material/save`: a result for every file sent, in the order sent. */
export interface SaveAnswer {
    results: SaveResult[];
    files: MaterialFile[];
    people: Record<string, string>;
    head: string;
    parent: string;
}

/** Whether a file's part says anything to write. */
export function saveItemSays(item: SaveItem): boolean {
    return item.title !== undefined || item.kind !== undefined || item.date !== undefined || !!item.add?.length || !!item.remove?.length
        || !!item.addHouses?.length || !!item.removeHouses?.length || item.regions !== undefined;
}

/** Of one write with frames: at most this many photos and this much of frames (the bridge takes 4 MB). */
export const MATERIAL_SAVE_PHOTOS_MAX = 100;
export const MATERIAL_SAVE_FRAMES_BYTES = 3 * 1024 * 1024;

/** The files cut into writes: at most MATERIAL_SAVE_MAX each, a file at most once in one, frames within their limits. */
export function saveChunks(items: readonly SaveItem[], max: number = MATERIAL_SAVE_MAX): SaveItem[][] {
    const out: { items: SaveItem[]; photos: number; bytes: number }[] = [];
    for (const item of items) {
        const photo = item.regions?.length ? 1 : 0;
        const bytes = photo ? JSON.stringify(item.regions).length : 0;
        const to = out.find(c => c.items.length < max && !c.items.some(x => x.id === item.id)
            && (!photo || (c.photos < MATERIAL_SAVE_PHOTOS_MAX && c.bytes + bytes <= MATERIAL_SAVE_FRAMES_BYTES)));
        if (to) { to.items.push(item); to.photos += photo; to.bytes += bytes; } else out.push({ items: [item], photos: photo, bytes });
    }
    return out.map(c => c.items);
}

const HOUSE_REF = /^A\d{1,9}$/;
const houseRefs = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && HOUSE_REF.test(x)) : [];

/** The part of an item an older research does not know (199) is as its interface asks for it. */
function saveExtrasValid(i: SaveItem): boolean {
    const houses = [...(i.addHouses ?? []), ...(i.removeHouses ?? [])];
    return houses.every(a => HOUSE_REF.test(a)) && (i.addHouses?.length ?? 0) <= 50 && (i.removeHouses?.length ?? 0) <= 50
        && (i.regions === undefined || (i.regions.length <= REGIONS_MAX && typeof i.regionsBase === 'string'))
        && (i.sort === undefined || isSortId(i.sort));
}

function parseSaveResult(raw: unknown, id: string): SaveResult {
    const o = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const refs = (v: unknown): string[] => Array.isArray(v) ? v.flatMap(p => { const r = researchPersonRef(p); return r ? [r] : []; }) : [];
    if (o.ok === true) {
        const was: SaveWas = parseWas({ [id]: o.was })[id] ?? {};
        const w = o.was && typeof o.was === 'object' ? o.was as Record<string, unknown> : {};
        // Kept as they came: what undoes the write sends them back to the letter.
        if (Array.isArray(w.regions) && w.regions.every(r => !!r && typeof r === 'object')) {
            was.regions = w.regions as Record<string, unknown>[];
            was.regionsVersion = regionsVersionOf(w.regionsVersion) ?? '';
        }
        const addedHouses = houseRefs(o.addedHouses);
        const removedHouses = houseRefs(o.removedHouses);
        const version = o.regionsVersion === '' ? '' : regionsVersionOf(o.regionsVersion);
        return { id, ok: true, changed: o.changed !== false, was, added: refs(o.added), removed: refs(o.removed),
            ...(addedHouses.length ? { addedHouses } : {}), ...(removedHouses.length ? { removedHouses } : {}),
            ...(version !== undefined ? { regionsVersion: version } : {}) };
    }
    const said = cleanText(o.error, 400);
    const code = typeof o.code === 'string' ? o.code.slice(0, 80) : '';
    return { id, ok: false, code, ...(said && said !== code ? { said } : {}),
        ...(o.params && typeof o.params === 'object' ? { params: o.params as Record<string, unknown> } : {}) };
}

/**
 * Many files' details and people in one write (`POST /material/save`). `op`: the write's own id (a UUID); a lost
 * connection sends the very same write again, so nothing is written twice and what undoes it is not lost. An answer
 * that says nothing of a file sent counts as not written.
 */
export async function saveMaterials(base: string, op: string, items: readonly SaveItem[], opts: BridgeOptions = {}): Promise<MaterialResult<SaveAnswer>> {
    if (!op || !items.length || items.length > MATERIAL_SAVE_MAX || new Set(items.map(i => i.id)).size !== items.length) return bodyError();
    if (!items.every(i => FILE_ID.test(i.id) && saveItemSays(i) && saveExtrasValid(i) && [...(i.add ?? []), ...(i.remove ?? [])].every(p => researchPersonRef(p) === p))) return bodyError();
    const init = postInit({ op, items: items.map(i => ({
        id: i.id,
        ...(i.title !== undefined ? { title: i.title } : {}), ...(i.kind !== undefined ? { kind: i.kind } : {}), ...(i.date !== undefined ? { date: i.date } : {}),
        ...(i.add?.length ? { add: i.add } : {}), ...(i.remove?.length ? { remove: i.remove } : {}),
        ...(i.addHouses?.length ? { addHouses: i.addHouses } : {}), ...(i.removeHouses?.length ? { removeHouses: i.removeHouses } : {}),
        ...(i.regions !== undefined ? { regions: i.regions, regionsBase: i.regionsBase } : {}), ...(i.sort ? { sort: i.sort } : {}),
    })) });
    const sleep = opts.sleep ?? ((ms: number) => defaultSleep(ms, opts.signal));
    // Hundreds of files take longer than one.
    const own: BridgeOptions = { ...opts, timeoutMs: opts.timeoutMs ?? materialTimeoutMs() * 4 };
    let answer: RawAnswer | MaterialError;
    for (let lost = 0; ; lost++) {
        answer = await withBusyRetry(withAppVersion(`${base}/material/save`), init, own, false,
            a => (a.body as { code?: unknown } | null)?.code !== 'material.op');
        if (!('kind' in answer) || answer.kind !== 'down' || lost >= LOST_RETRY_DELAYS_MS.length) break;
        await sleep(LOST_RETRY_DELAYS_MS[lost]);
        if (opts.signal?.aborted) return { ok: false, error: { kind: 'aborted', status: 0 } };
    }
    if ('kind' in answer) return { ok: false, error: answer };
    const b = answer.body && typeof answer.body === 'object' ? answer.body as Record<string, unknown> : null;
    if (answer.status === 200 && b && Array.isArray(b.results)) {
        const by = new Map((b.results as unknown[]).map(r => [(r as { id?: unknown } | null)?.id, r]));
        return { ok: true, value: {
            results: items.map(i => parseSaveResult(by.get(i.id), i.id)), files: parseFiles(b.files), people: parsePeople(b.people),
            head: isResearchHead(b.head) ?? '', parent: isResearchHead(b.parent) ?? '',
        } };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** Writes whose answer never came (by research): the same files again go with the same id, for less than the day the research keeps its answers. */
interface UnansweredSave { op: string; items: SaveItem[]; at: number }
const UNANSWERED_KEEP_MS = 23 * 60 * 60 * 1000;
const unanswered = new Map<string, UnansweredSave[]>();

/** A new write's id (a UUID also where the browser has no `randomUUID`: an app not on https). */
function newSaveOp(): string {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (c?.randomUUID) return c.randomUUID();
    const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/** The writes for these files: one left without an answer again as it was (its id), the rest new ones. */
export function planSaves(researchId: string, items: readonly SaveItem[], now: number = Date.now()): UnansweredSave[] {
    const same = (a: SaveItem, b: SaveItem) => JSON.stringify(a) === JSON.stringify(b);
    let rest = [...items];
    const again: UnansweredSave[] = [];
    for (const u of (unanswered.get(researchId) ?? []).filter(x => now - x.at < UNANSWERED_KEEP_MS)) {
        if (!u.items.every(i => rest.some(r => same(r, i)))) continue;
        again.push(u);
        rest = rest.filter(r => !u.items.some(i => same(r, i)));
    }
    return [...again, ...saveChunks(rest).map(c => ({ op: newSaveOp(), items: c, at: now }))];
}

/** What came of a write: with no answer (or busy with it) it is remembered, else forgotten. */
export function noteSave(researchId: string, save: UnansweredSave, error: MaterialError | null): void {
    const rest = (unanswered.get(researchId) ?? []).filter(x => x.op !== save.op);
    if (error && (error.kind === 'down' || error.kind === 'aborted' || error.kind === 'busy')) rest.push(save);
    if (rest.length) unanswered.set(researchId, rest.slice(-20)); else unanswered.delete(researchId);
}

// ==================== FRAMES ON PICTURES (`material.regions`, spec 188) ====================

/** `POST /material/regions`: a picture's whole list of frames, on the version the app read (`base`, "" = none). */
export interface RegionsWriteRequest {
    id: string;
    regions: MaterialRegion[];
    base: string;
}

/** The answer to `POST /material/regions`. */
export interface RegionsWriteAnswer {
    files: MaterialFile[];
    /** false: the same list as the research had (nothing written). */
    changed: boolean;
    /** People (P…) the picture was assigned to by a newly named frame (K1.3), as `POST /material/assign` would. */
    assigned: string[];
    people: Record<string, string>;
    head: string;
    parent: string;
}

/** A changed list of frames is never asked again quietly (the app applies its edit on the research's list). */
const busyNotChanged = (a: RawAnswer): boolean =>
    !(a.body && typeof a.body === 'object' && (a.body as Record<string, unknown>).code === 'material.regions-changed');

/**
 * A picture's frames written whole (`POST /material/regions`, `material.regions`). A list changed in the
 * research meanwhile: error `changed` with the research's list and version (saveMaterialRegions applies the
 * edit on it and sends once more).
 */
export async function writeMaterialRegions(base: string, req: RegionsWriteRequest, opts: BridgeOptions = {}): Promise<MaterialResult<RegionsWriteAnswer>> {
    if (!FILE_ID.test(req.id) || req.regions.length > REGIONS_MAX || typeof req.base !== 'string') return bodyError();
    const body = { id: req.id, regions: req.regions, base: req.base };
    const answer = await withBusyRetry(withAppVersion(`${base}/material/regions`), postInit(body), opts, false, busyNotChanged);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        return {
            ok: true,
            value: {
                files: parseFiles(b.files), changed: b.changed !== false, assigned: refs(b.assigned), people: parsePeople(b.people),
                head: isResearchHead(b.head) ?? '', parent: isResearchHead(b.parent) ?? '',
            },
        };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** The research's frames of a picture as asked after a write gave no answer: its list, no answer, or no such file. */
export type RegionsNow = { regions: readonly MaterialRegion[]; regionsVersion: string } | 'unreachable' | 'gone';

/** What a write of frames that gave no answer does next (regionsWriteStep). */
export type RegionsWriteStep =
    | { do: 'done' }
    | { do: 'send'; regions: MaterialRegion[]; base: string }
    | { do: 'wait' }
    | { do: 'fail' };

const SAME_PLACE = 0.001;

/** Is the action (`before` → `after`) in the research's list: its frames there as it made them, the ones it took away gone. */
export function regionsEditIn(before: readonly MaterialRegion[], after: readonly MaterialRegion[], now: readonly MaterialRegion[]): boolean {
    const edit = regionEditBetween(before, after);
    const byId = new Map(now.map(r => [r.id, r]));
    const same = (a: MaterialRegion, b: MaterialRegion) => a.kind === b.kind && a.state === b.state
        && (a.personId ?? '') === (b.personId ?? '') && (a.houseId ?? '') === (b.houseId ?? '')
        && Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.y - b.y) <= SAME_PLACE
        && Math.abs(a.w - b.w) <= SAME_PLACE && Math.abs(a.h - b.h) <= SAME_PLACE;
    if (!edit.put.every(r => { const q = byId.get(r.id); return !!q && same(r, q); })) return false;
    if (edit.remove.some(id => byId.has(id))) return false;
    return !edit.clearStale || !now.some(r => r.stale);
}

/**
 * A write of frames that gave no answer in time (or lost it), decided by the research's list asked after it:
 * the action is there → done (as if the answer came); not there → sent once more, applied on the research's
 * list and version (its `base` keeps a late first write from being written twice: 409, then nothing to change);
 * not there after that too → failed. No answer to the asking: wait and ask again while `patient` (the first
 * write took longer than the app waits), else failed. The file gone: failed.
 */
export function regionsWriteStep(o: {
    before: readonly MaterialRegion[]; after: readonly MaterialRegion[]; now: RegionsNow; resent: boolean; patient: boolean;
}): RegionsWriteStep {
    if (o.now === 'gone') return { do: 'fail' };
    if (o.now === 'unreachable') return o.patient ? { do: 'wait' } : { do: 'fail' };
    if (regionsEditIn(o.before, o.after, o.now.regions)) return { do: 'done' };
    if (o.resent) return { do: 'fail' };
    return { do: 'send', regions: rebaseRegions(o.before, o.after, o.now.regions), base: o.now.regionsVersion };
}

/**
 * The people (P…) a write of frames put at the file: as the research says; for a write known only from the list
 * asked after it (no answer came), those it newly named who were not at the file (`was`) before.
 */
export function regionsAssigned(a: Pick<RegionsWriteAnswer, 'assigned' | 'files' | 'head'>, was: Pick<MaterialFile, 'id' | 'persons' | 'sorted'> | undefined,
    before: readonly MaterialRegion[], after: readonly MaterialRegion[]): string[] {
    if (a.assigned.length || a.head || !was) return a.assigned;
    const now = a.files.find(f => f.id === was.id);
    if (!now) return [];
    const had = new Map(before.map(r => [r.id, r.personId]));
    const named = new Set(after.flatMap(r => r.state === 'confirmed' && r.personId && had.get(r.id) !== r.personId ? [r.personId] : []));
    const old = new Set(directPersons(was));
    return directPersons(now).filter(p => named.has(p) && !old.has(p));
}

/** Of the people a naming put at the file (`refs`), those to take off it: still at it and named by none of its frames. */
export function regionsUnassign(file: Pick<MaterialFile, 'persons' | 'sorted' | 'regions'> | undefined, refs: readonly string[]): string[] {
    if (!file) return [];
    const at = new Set(directPersons(file));
    const framed = new Set((file.regions ?? []).flatMap(r => r.state === 'confirmed' && r.personId ? [r.personId] : []));
    return [...new Set(refs)].filter(p => at.has(p) && !framed.has(p));
}

/** Waits before asking the research again while it does not answer, and the longest wait in all (ms). */
export const REGIONS_CHECK_DELAYS_MS = [5_000, 10_000, 20_000, 30_000] as const;
export const REGIONS_CHECK_LIMIT_MS = 120_000;

/** Is it worth asking the research whether a write went through: no answer (in time, or the connection broke). */
const unsure = (err: MaterialError): boolean => err.kind === 'down';

/**
 * One action on a picture's frames (`before` the list it was made on, `after` the list it made) written to the
 * research; when the research's list changed meanwhile (409 `material.regions-changed`), the same action
 * (rebaseRegions) is applied on the research's list and sent once more. A second change: the error.
 * No answer (it took longer than the app waits, or the connection broke): the research's list of the
 * picture (`GET /material`, `query` its batch or person) decides (regionsWriteStep) — written: the answer
 * made of that list; never "failed" for a write the research made.
 */
export async function saveMaterialRegions(
    base: string,
    req: { id: string; base: string; before: readonly MaterialRegion[]; after: readonly MaterialRegion[]; query?: MaterialQuery },
    opts: BridgeOptions & { checkDelaysMs?: readonly number[]; checkLimitMs?: number } = {},
): Promise<MaterialResult<RegionsWriteAnswer>> {
    const send = (regions: MaterialRegion[], b: string) => writeMaterialRegions(base, { id: req.id, regions, base: b }, opts);
    let res = await send([...req.after], req.base);
    if (!res.ok && res.error.kind === 'changed' && res.error.regions) {
        const now = res.error.regions;
        res = await send(rebaseRegions(req.before, req.after, now.regions), now.regionsVersion);
    }
    if (res.ok || !unsure(res.error)) return res;
    const firstError = res.error;
    const delays = opts.checkDelaysMs ?? REGIONS_CHECK_DELAYS_MS;
    const limit = firstError.timedOut ? opts.checkLimitMs ?? REGIONS_CHECK_LIMIT_MS : 0;
    const sleep = opts.sleep ?? ((ms: number) => defaultSleep(ms, opts.signal));
    let waited = 0;
    let waits = 0;
    let resent = false;
    // The research's list told by a 409 to the write sent once more (then asked only for the file itself).
    let told: RegionsNow | null = null;
    for (;;) {
        if (opts.signal?.aborted) return { ok: false, error: { kind: 'aborted', status: 0 } };
        let got: { file: MaterialFile; people: Record<string, string> } | null = null;
        let now: RegionsNow;
        if (told) {
            now = told;
            told = null;
        } else {
            const asked = await regionsOfFile(base, req.id, req.query, opts);
            if (asked === 'unreachable' || asked === 'gone') now = asked;
            else {
                got = asked;
                now = { regions: asked.file.regions ?? [], regionsVersion: asked.file.regionsVersion ?? '' };
            }
        }
        const step = regionsWriteStep({ before: req.before, after: req.after, now, resent, patient: waited < limit });
        if (step.do === 'fail') return { ok: false, error: res.ok ? firstError : res.error };
        if (step.do === 'done') {
            if (!got) {
                const asked = await regionsOfFile(base, req.id, req.query, opts);
                if (asked !== 'unreachable' && asked !== 'gone') got = asked;
            }
            return { ok: true, value: { files: got ? [got.file] : [], changed: true, assigned: [], people: got?.people ?? {}, head: '', parent: '' } };
        }
        if (step.do === 'wait') {
            const ms = delays[Math.min(waits, delays.length - 1)] ?? 5_000;
            waits++;
            waited += ms;
            await sleep(ms);
            continue;
        }
        resent = true;
        res = await send(step.regions, step.base);
        if (res.ok) return res;
        // Changed meanwhile (a late first write, an agent's proposals): the research's list it told decides.
        if (res.error.kind === 'changed' && res.error.regions) {
            told = { regions: res.error.regions.regions, regionsVersion: res.error.regions.regionsVersion };
            continue;
        }
        if (!unsure(res.error)) return res;
    }
}

/** A picture's file as the research has it now (its batch's or person's list; the whole list when not there). */
async function regionsOfFile(base: string, id: string, query: MaterialQuery | undefined, opts: BridgeOptions):
    Promise<{ file: MaterialFile; people: Record<string, string> } | 'unreachable' | 'gone'> {
    const asks: MaterialQuery[] = query && (query.batch !== undefined || query.person !== undefined) ? [query, {}] : [{}];
    for (const q of asks) {
        const list = await fetchMaterial(base, q, opts);
        // No answer, or a research too busy to say: asked again later; a refusal of the asking: the file is not to be had.
        if (!list.ok) return ['down', 'busy', 'aborted', 'held'].includes(list.error.kind) ? 'unreachable' : 'gone';
        const file = list.value.files.find(f => f.id === id);
        if (file) return { file, people: list.value.people };
    }
    return 'gone';
}

/** `POST /material/regions/find`: pictures for the agent to find people and houses on (1–100). */
export interface RegionsFindRequest {
    ids: string[];
    /** The agent replaces its proposals (confirmed frames stay); pictures with frames are not skipped then. */
    replaceProposals?: boolean;
    /** On top of the queue. */
    top?: boolean;
    /** Nothing written: what it would take (pictures, tasks, the estimate). */
    preview?: boolean;
}

/** The answer to `POST /material/regions/find` (and its preview). */
export interface RegionsFindAnswer {
    preview: boolean;
    /** Pictures the agent takes. */
    photos: number;
    /** Pictures left out, by why: `has` (frames already), `notImage`, `small` (under 300 px), `queued` (a live task). */
    skipped: Record<string, number>;
    /** The tasks made (T…); a preview: none. */
    tasks: string[];
    /** How many tasks it makes (a preview) or made. */
    taskCount: number;
    /** A preview's estimate: minutes, and the price only once measured on finished tasks (`measured`). */
    estimate?: { minutes: number; usd?: number; measured: boolean };
    /** The files with their `regionsFind` now (not a preview). */
    files: MaterialFile[];
    head: string;
    parent: string;
}

/** The most pictures of one `POST /material/regions/find`. */
export const REGIONS_FIND_MAX = 100;

function skippedOf(v: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
        if (/^[A-Za-z][\w.-]{0,40}$/.test(k) && count(n) > 0) out[k] = count(n);
    }
    return out;
}

function estimateOf(v: unknown): RegionsFindAnswer['estimate'] {
    if (!v || typeof v !== 'object') return undefined;
    const o = v as Record<string, unknown>;
    if (typeof o.minutes !== 'number' || !Number.isFinite(o.minutes) || o.minutes < 0) return undefined;
    const measured = o.measured === true;
    const usd = measured && typeof o.usd === 'number' && Number.isFinite(o.usd) && o.usd >= 0 ? o.usd : undefined;
    return { minutes: o.minutes, ...(usd !== undefined ? { usd } : {}), measured };
}

/** The agent asked to find people and houses on pictures (`POST /material/regions/find`, `material.regions.find`). */
export async function findMaterialRegions(base: string, req: RegionsFindRequest, opts: BridgeOptions = {}): Promise<MaterialResult<RegionsFindAnswer>> {
    const ids = [...new Set(req.ids)];
    if (!ids.length || ids.length > REGIONS_FIND_MAX || !ids.every(f => FILE_ID.test(f))) return bodyError();
    const body = { ids, replaceProposals: !!req.replaceProposals, top: !!req.top, preview: !!req.preview };
    const answer = await withBusyRetry(withAppVersion(`${base}/material/regions/find`), postInit(body), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        const tasks = Array.isArray(b.tasks) ? b.tasks.filter((t): t is string => typeof t === 'string' && /^T\d{1,9}$/.test(t)) : [];
        const estimate = estimateOf(b.estimate);
        return {
            ok: true,
            value: {
                preview: b.preview === true, photos: count(b.photos), skipped: skippedOf(b.skipped), tasks,
                taskCount: typeof b.tasks === 'number' ? count(b.tasks) : tasks.length,
                ...(estimate ? { estimate } : {}),
                files: parseFiles(b.files), head: isResearchHead(b.head) ?? '', parent: isResearchHead(b.parent) ?? '',
            },
        };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

// ==================== DELETING FOR GOOD (`material.delete`, spec 102 §9, K1.17) ====================

/** The most files one deletion takes (the research's `DELETE_MOST_FILES`). */
export const DELETE_MAX_FILES = 500;

/** A source a file to be deleted is the file of: made of it (input), an excerpt on (excerpt) or an image of (media) its content. */
export interface DeleteImpactSource {
    id: string;
    title: string;
    via: 'input' | 'excerpt' | 'media';
    citedCount: number;
}

/** A scan of a book of the research (its media record, M…). */
const BOOK_IMAGE_ID = /^M[A-Za-z0-9_-]{1,40}$/;

/** What deleting one file takes with it (`impacts[]` of `POST /material/delete`). */
export interface DeleteImpact {
    id: string;
    name: string;
    sha: string;
    sources: DeleteImpactSource[];
    /** Excerpts of sources on images of its content (they go only with its bytes). */
    excerpts: number;
    /** The people it is of (REFN). */
    people: string[];
    /** Its places in the app's tree (taken off). */
    links: number;
    /** The tasks holding it (narrowed, or given up). */
    tasks: string[];
    /**
     * Its bytes go, or stay: another file of the research (`sameAs`), a scan of a book of the research
     * (`bookImage`, byte for byte the same) or another research keeps the same content.
     */
    bytes: 'deleted' | 'kept';
    keptWhy?: 'sameAs' | 'otherResearch' | 'bookImage';
    /** The scans of books (M…) that keep its bytes (`keptWhy: 'bookImage'`). */
    bookImages?: string[];
    /** The files of the research with the same content that keep the bytes. */
    sameAs: string[];
    /**
     * A family tree file a live source was made of (spec 117 §7): the sources (S…) that
     * have to be deleted with it (`retractSources`), else the file is never deleted.
     */
    blockedBy?: string[];
}

/** The research's list of what a deletion takes, file by file (anything not understood left out). */
export function parseDeleteImpacts(raw: unknown): DeleteImpact[] {
    if (!Array.isArray(raw)) return [];
    const out: DeleteImpact[] = [];
    for (const x of raw.slice(0, DELETE_MAX_FILES)) {
        if (!x || typeof x !== 'object') continue;
        const o = x as Record<string, unknown>;
        const id = typeof o.id === 'string' && FILE_ID.test(o.id) ? o.id : null;
        if (!id || out.some(i => i.id === id)) continue;
        const sources: DeleteImpactSource[] = [];
        for (const s of Array.isArray(o.sources) ? o.sources.slice(0, 200) : []) {
            if (!s || typeof s !== 'object') continue;
            const so = s as Record<string, unknown>;
            const sid = typeof so.id === 'string' ? so.id.trim() : '';
            const via = so.via === 'input' || so.via === 'excerpt' || so.via === 'media' ? so.via : null;
            if (!SOURCE_REF.test(sid) || !via || sources.some(y => y.id === sid && y.via === via)) continue;
            sources.push({ id: sid, title: text(so.title, 300) ?? sid, via, citedCount: count(so.citedCount) });
        }
        const tasks = Array.isArray(o.tasks)
            ? [...new Set(o.tasks.filter((t): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(t)))] : [];
        const sameAs = Array.isArray(o.sameAs)
            ? [...new Set(o.sameAs.filter((t): t is string => typeof t === 'string' && FILE_ID.test(t) && t !== id))] : [];
        const keptWhy = o.keptWhy === 'sameAs' || o.keptWhy === 'otherResearch' || o.keptWhy === 'bookImage' ? o.keptWhy : undefined;
        const bookImages = keptWhy === 'bookImage' && Array.isArray(o.bookImages)
            ? [...new Set(o.bookImages.filter((t): t is string => typeof t === 'string' && BOOK_IMAGE_ID.test(t)))].slice(0, 50) : [];
        const blockedBy = sourceRefs(o.blockedBy);
        out.push({
            id, name: text(o.name, 300) ?? id, sha: typeof o.sha === 'string' && SHA.test(o.sha) ? o.sha : '',
            sources, excerpts: count(o.excerpts), people: refs(o.people), links: count(o.links), tasks,
            // Not said as kept: the bytes go (the strict reading — the dialog never promises they stay).
            bytes: o.bytes === 'kept' ? 'kept' : 'deleted', ...(o.bytes === 'kept' && keptWhy ? { keptWhy } : {}), sameAs,
            ...(o.bytes === 'kept' && bookImages.length ? { bookImages } : {}),
            ...(blockedBy.length ? { blockedBy } : {}),
        });
    }
    return out;
}

/** The dry run's answer: what the deletion takes and the bridge's confirmation of that list (15 minutes). */
export interface DeleteDry {
    files: string[];
    impacts: DeleteImpact[];
    confirm: string;
    /**
     * With `retractSources` (spec 117 §7): the sources deleted first, and the research's list of
     * what rests on them as `/source/retract` says it (read by `parseSourceImpacts` in src/source-retract.ts).
     */
    retractSources?: string[];
    sourceImpacts?: unknown;
}

/** The deletion's answer. */
export interface DeleteDone {
    files: string[];
    deleted: string[];
    impacts: DeleteImpact[];
    /** The research's head after the write ('' = not said). */
    head: string;
    /** With `retractSources`: the sources deleted with the files (spec 117 §7). */
    retracted?: string[];
}

/**
 * A refused deletion; `changed`: the research changed since the list was
 * shown (409 `material.delete-changed`), with the new list to show and confirm again
 * (`changedSources`: the sources' new list, spec 117 §7); `live`: a family tree file
 * a live source was made of, asked without that source (409 `material.source-live`).
 */
export type DeleteResult<T> = { ok: true; value: T }
    | { ok: false; error: MaterialError; changed?: DeleteImpact[]; changedSources?: unknown; live?: string[] };

const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((f): f is string => typeof f === 'string' && FILE_ID.test(f)))] : []);
/** Sources (S…), from a list or the research's "S1,S2" of `params.sources`. */
const sourceRefs = (v: unknown): string[] => {
    const list = typeof v === 'string' ? v.split(',').map(x => x.trim()) : Array.isArray(v) ? v : [];
    return [...new Set(list.filter((x): x is string => typeof x === 'string' && SOURCE_REF.test(x)))].slice(0, 50);
};

/** The sources a deletion is asked to take with it (spec 117 §7): none, or 1–50 S…. */
const retractList = (v: readonly string[] | undefined): string[] | null => {
    if (!v?.length) return [];
    return v.length <= 50 && v.every(x => SOURCE_REF.test(x)) ? [...new Set(v)] : null;
};

/** What a 409 of a deletion carries beside its code: the new lists, or the live sources. */
function deleteRefusal(answer: RawAnswer): DeleteResult<never> | null {
    const b = answer.body && typeof answer.body === 'object' ? answer.body as Record<string, unknown> : {};
    if (answer.status === 409 && b.code === 'material.delete-changed') {
        return {
            ok: false, error: { kind: 'body', status: 409, code: 'material.delete-changed' }, changed: parseDeleteImpacts(b.impacts),
            ...(b.sourceImpacts !== undefined ? { changedSources: b.sourceImpacts } : {}),
        };
    }
    if (answer.status === 409 && b.code === 'material.source-live') {
        const params = b.params && typeof b.params === 'object' ? (b.params as Record<string, unknown>).sources : undefined;
        const live = sourceRefs(b.sources);
        return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter), live: live.length ? live : sourceRefs(params) };
    }
    return null;
}

/**
 * Busy is waited out quietly; a changed list, a file held by its live source or a source
 * deleted already (`source.*`, spec 117 §7) never (the person has to see it).
 */
const busyOnly = (a: RawAnswer): boolean => {
    const code = a.body && typeof a.body === 'object' ? (a.body as Record<string, unknown>).code : undefined;
    return code !== 'material.delete-changed' && code !== 'material.source-live' && !(typeof code === 'string' && code.startsWith('source.'));
};

/** Which sources a deletion also deletes first (spec 117 §7: only those its dry run named in `blockedBy`). */
export interface DeleteWith {
    retractSources?: string[];
}

/**
 * What deleting files would take with them (`POST /material/delete {files, dryRun: true}`): nothing is written.
 * With `retractSources` (a family tree file and the live source made of it, spec 117 §7) also what rests on the sources.
 */
export async function deleteMaterialDry(base: string, files: string[], opts: BridgeOptions & DeleteWith = {}): Promise<DeleteResult<DeleteDry>> {
    const sources = retractList(opts.retractSources);
    if (!files.length || files.length > DELETE_MAX_FILES || !files.every(f => FILE_ID.test(f)) || !sources) return bodyError();
    const body = { files, ...(sources.length ? { retractSources: sources } : {}), dryRun: true };
    const answer = await withBusyRetry(withAppVersion(`${base}/material/delete`), postInit(body), opts, false, busyOnly);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        const confirm = typeof b.confirm === 'string' && b.confirm.length <= 4096 ? b.confirm : '';
        if (b.dryRun !== true || !confirm) return bodyError();
        const value: DeleteDry = { files: ids(b.files), impacts: parseDeleteImpacts(b.impacts), confirm };
        if (sources.length) {
            value.retractSources = sourceRefs(b.retractSources);
            value.sourceImpacts = b.sourceImpacts;
        }
        return { ok: true, value };
    }
    return deleteRefusal(answer) ?? { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/**
 * Delete files for good (`POST /material/delete {files, confirm}`): only with
 * the confirmation of a dry run whose list the person saw and confirmed.
 */
export async function deleteMaterial(base: string, files: string[], confirm: string, opts: BridgeOptions & DeleteWith = {}): Promise<DeleteResult<DeleteDone>> {
    const sources = retractList(opts.retractSources);
    if (!files.length || files.length > DELETE_MAX_FILES || !files.every(f => FILE_ID.test(f)) || !confirm || !sources) return bodyError();
    const body = { files, ...(sources.length ? { retractSources: sources } : {}), confirm };
    const answer = await withBusyRetry(withAppVersion(`${base}/material/delete`), postInit(body), opts, false, busyOnly);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200 && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        const value: DeleteDone = { files: ids(b.files), deleted: ids(b.deleted), impacts: parseDeleteImpacts(b.impacts), head: isResearchHead(b.head) ?? '' };
        if (sources.length) value.retracted = sourceRefs(b.retracted);
        return { ok: true, value };
    }
    return deleteRefusal(answer) ?? { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** Files deleted for good leave the remembered list (and their batches' counts). */
export async function dropFromCache(treeId: string, gone: readonly string[], now: number = Date.now()): Promise<MaterialCacheRecord | null> {
    await primeMaterials(treeId);
    const prev = cachedMaterials(treeId);
    if (!prev || !gone.length) return prev;
    const set = new Set(gone);
    const rec = cloneRecord(prev);
    const left: MaterialFile[] = [];
    const less = new Map<string, number>();
    for (const f of rec.list.files) {
        if (!set.has(f.id)) { left.push(f); continue; }
        if (f.batch) less.set(f.batch, (less.get(f.batch) ?? 0) + 1);
    }
    rec.list.files = left;
    rec.list.batches = rec.list.batches.map(b => (less.has(b.id) ? { ...b, files: Math.max(0, b.files - less.get(b.id)!) } : b));
    return putRecord(rec, now);
}

// ==================== SORTING BY THE AGENT (`material.sort`, spec 102 §13) ====================

/** The most files one sorting takes and the longest note (the research's limits). */
export const SORT_MAX_FILES = 50;
export const SORT_MAX_TEXT = 2000;

export type SortState = 'queued' | 'working' | 'done' | 'failed' | 'cancelled';
export type SortSure = 'high' | 'medium' | 'low';

/** What the agent does with the files of a sorting (`material.sort.what`, 199). */
export type SortWhat = 'data' | 'regions';
export const SORT_WHATS: readonly SortWhat[] = ['data', 'regions'];

/** `what` as said by the research or kept here: known words once, in a fixed order; nothing known: undefined. */
export function sortWhatOf(v: unknown): SortWhat[] | undefined {
    if (!Array.isArray(v)) return undefined;
    const out = SORT_WHATS.filter(w => v.includes(w));
    return out.length ? out : undefined;
}

/**
 * The field `what` as it is sent (a sorting's start, a batch's done): details alone are sent without the field,
 * the request, its price and its answer the same as before (199).
 */
export function sortWhatField(what: readonly SortWhat[] | undefined): { what?: SortWhat[] } {
    const known = sortWhatOf(what);
    return known && known.includes('regions') ? { what: known } : {};
}

/** A link the agent proposes (research refs: P…, F…, S…, A…; `event` a GEDCOM tag of a person's or a couple's event). */
export interface SortLink {
    /** `house` (199): a house the research has; only with frames asked for. */
    type: 'person' | 'family' | 'event' | 'source' | 'house';
    ref: string;
    event?: string;
}

/** A frame the agent proposes on a photo of a sorting (199, `material.save.regions`). */
export interface SortRegion {
    id: string;
    x: number; y: number; w: number; h: number;
    kind: 'person' | 'house';
    part?: 'head' | 'figure';
    /** 'low' = unsure: it is never confirmed by an acceptance. */
    confidence: SortSure;
    suggestPersonId?: string;
    suggestHouseId?: string;
    /** How sure the suggested name is (only beside one). */
    suggestSure?: SortSure;
    /** The frame exactly as the research gave it: one that stays a proposal goes back so. */
    raw: Record<string, unknown>;
}

/** The agent's proposal for one file (`id` = the file's I…). */
export interface SortProposal {
    id: string;
    title?: string;
    date?: string;
    kind?: MaterialKind;
    links: SortLink[];
    why: string;
    sure: SortSure;
    /**
     * The agent says the file is not about the family at all (a screenshot, a
     * receipt, a stranger's photo, sent by mistake); `why` says what it saw.
     * Optional: a research that does not say it leaves the file unassigned.
     */
    unrelated?: true;
    /**
     * The back side of the same photo or page (its I…; spec 102 §10, a link
     * `{type: 'back', ref: 'I…'}`): offered as a chip, accepting gives it the
     * same places and the title with "(back)".
     */
    back?: string;
    /**
     * The file is a portrait of this person (P…; a link `{type: 'portrait',
     * ref: 'P…'}`, spec 102 §10): offered as a chip when the person has none.
     */
    portrait?: string;
    /** Frames of people and houses (199), made on the photo's frames of the version `regionsBase` ('' = none). */
    regions?: SortRegion[];
    regionsBase?: string;
    /** A part of the photo could not be examined: frames may be missing. */
    regionsPartial?: true;
    /** The sorting it is of (sort-…), and the one its back side was sent with: set where sortings are merged (sortJobsMerged). */
    sort?: string;
    backSort?: string;
}

/** A sorting as the research tells it (`GET /material/sort/<id>`). */
export interface SortJob {
    id: string;
    state: SortState;
    /** The files sent (I…). */
    files: string[];
    at: string;
    /** What the agent was asked for (`material.sort.what`); missing: an older research, details only. */
    what?: SortWhat[];
    proposals: SortProposal[];
    reason?: string;
    /**
     * While working: how many of the files the research's readers have already
     * judged (optional; a research that does not say it leaves the progress without a number).
     */
    filesDone?: number;
    /**
     * Once done: the files with no proposal, each with why (optional; a research
     * that does not say it leaves them without a reason).
     */
    unproposed?: SortUnproposed[];
}

/** Why a file of a sorting has no proposal, as the research says it. */
export type SortUnproposedWhy = 'nothing-said' | 'nothing-new' | 'dropped' | 'left-out' | 'reader-failed';
export const SORT_UNPROPOSED_WHYS: readonly SortUnproposedWhy[] = ['nothing-said', 'nothing-new', 'dropped', 'left-out', 'reader-failed'];

/** A file of a sorting with no proposal: `said` = what its reader wrote of it, `outcome` = how a failed reader ended. */
export interface SortUnproposed {
    id: string;
    why: SortUnproposedWhy;
    said?: string;
    outcome?: string;
}

/** One file without a proposal (anything off, or a reason this app does not know: null, shown without a reason). */
export function parseSortUnproposed(raw: unknown): SortUnproposed | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string' || !FILE_ID.test(o.id)) return null;
    if (!SORT_UNPROPOSED_WHYS.includes(o.why as SortUnproposedWhy)) return null;
    const said = cleanText(o.said, 1000);
    const outcome = cleanText(o.outcome, 60);
    return { id: o.id, why: o.why as SortUnproposedWhy, ...(said ? { said } : {}), ...(outcome ? { outcome } : {}) };
}

const SORT_ID = /^sort-[0-9A-Za-z-]{1,60}$/;
const SORT_STATES: readonly SortState[] = ['queued', 'working', 'done', 'failed', 'cancelled'];
const LINK_REF = /^[PFSA]\d{1,9}$/;

export function isSortId(id: unknown): id is string {
    return typeof id === 'string' && SORT_ID.test(id);
}

function parseSortLink(raw: unknown): SortLink | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const type = o.type;
    if (type !== 'person' && type !== 'family' && type !== 'event' && type !== 'source' && type !== 'house') return null;
    const ref = typeof o.ref === 'string' ? o.ref.trim() : '';
    if (!LINK_REF.test(ref)) return null;
    if (type === 'person' && ref[0] !== 'P') return null;
    if (type === 'family' && ref[0] !== 'F') return null;
    if (type === 'source' && ref[0] !== 'S') return null;
    if (type === 'house' && ref[0] !== 'A') return null;
    if (type === 'event' && ref[0] !== 'P' && ref[0] !== 'F') return null;
    const event = typeof o.event === 'string' && /^[A-Z_][A-Z0-9_]{1,15}$/.test(o.event) ? o.event : undefined;
    if (type === 'event' && !event) return null;
    return { type, ref, ...(event ? { event } : {}) };
}

/**
 * The frames of a proposal. One of them off, or no version they were made of: none of them, since a frame left out
 * of an acceptance is turned down for good.
 */
function parseSortRegions(raw: unknown, base: unknown): { regions: SortRegion[]; regionsBase: string } | null {
    const regionsBase = base === '' ? '' : regionsVersionOf(base);
    if (!Array.isArray(raw) || !raw.length || regionsBase === undefined) return null;
    const plain = sanitizePhotoRegions(raw, ref => researchPersonRef(ref), ref => (/^A\d{1,9}$/.test(ref) ? ref : null));
    if (plain.length !== raw.length || plain.some(r => r.state !== 'proposal')) return null;
    const sureOf = (v: unknown): SortSure | undefined => v === 'high' || v === 'medium' || v === 'low' ? v : undefined;
    const regions = plain.map((r, i): SortRegion => {
        const o = raw[i] as Record<string, unknown>;
        const named = r.suggestPersonId ?? r.suggestHouseId;
        const sure = named ? sureOf(o.suggestSure) : undefined;
        return {
            id: r.id, x: r.x, y: r.y, w: r.w, h: r.h, kind: r.kind, ...(r.part ? { part: r.part } : {}),
            confidence: sureOf(o.confidence) ?? 'high',
            ...(r.suggestPersonId ? { suggestPersonId: r.suggestPersonId } : {}), ...(r.suggestHouseId ? { suggestHouseId: r.suggestHouseId } : {}),
            ...(sure ? { suggestSure: sure } : {}), raw: o,
        };
    });
    return { regions, regionsBase };
}

/** One proposal as the research gives it (anything off: dropped, never shown on a guess). */
export function parseSortProposal(raw: unknown): SortProposal | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const id = typeof o.id === 'string' && FILE_ID.test(o.id) ? o.id : null;
    if (!id) return null;
    const title = cleanText(o.title, 200);
    const date = cleanText(o.date, 100);
    const kind = typeof o.kind === 'string' && KINDS.includes(o.kind as MaterialKind) ? o.kind as MaterialKind : undefined;
    const links = Array.isArray(o.links) ? o.links.map(parseSortLink).filter((l): l is SortLink => !!l).slice(0, 20) : [];
    // The back side: the first link to another file of the research.
    const backLink = Array.isArray(o.links) ? o.links.find((l): l is { type: 'back'; ref: string } => !!l && typeof l === 'object'
        && (l as Record<string, unknown>).type === 'back' && typeof (l as Record<string, unknown>).ref === 'string'
        && FILE_ID.test(((l as Record<string, unknown>).ref as string).trim()) && ((l as Record<string, unknown>).ref as string).trim() !== id) : undefined;
    const portraitLink = Array.isArray(o.links) ? o.links.find((l): l is { type: 'portrait'; ref: string } => !!l && typeof l === 'object'
        && (l as Record<string, unknown>).type === 'portrait' && typeof (l as Record<string, unknown>).ref === 'string'
        && /^P\d{1,9}$/.test(((l as Record<string, unknown>).ref as string).trim())) : undefined;
    const sure: SortSure = o.sure === 'high' || o.sure === 'low' ? o.sure : 'medium';
    const frames = parseSortRegions(o.regions, o.regionsBase);
    return {
        id, links, sure, why: cleanText(o.why, 500) ?? '',
        ...(title ? { title } : {}), ...(date ? { date } : {}), ...(kind ? { kind } : {}),
        ...(o.unrelated === true ? { unrelated: true as const } : {}),
        ...(backLink ? { back: backLink.ref.trim() } : {}),
        ...(portraitLink ? { portrait: portraitLink.ref.trim() } : {}),
        ...(frames ?? {}), ...(o.regionsPartial === true ? { regionsPartial: true as const } : {}),
    };
}

/** A sorting's state (null: not a sorting's answer). */
export function parseSortJob(raw: unknown): SortJob | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (!isSortId(o.id) || !SORT_STATES.includes(o.state as SortState)) return null;
    const files = Array.isArray(o.files) ? o.files.filter((f): f is string => typeof f === 'string' && FILE_ID.test(f)) : [];
    const seen = new Set<string>();
    const proposals = (Array.isArray(o.proposals) ? o.proposals : []).map(parseSortProposal)
        .filter((p): p is SortProposal => !!p && !seen.has(p.id) && !!seen.add(p.id));
    const reason = cleanText(o.reason, 300);
    const what = sortWhatOf(o.what);
    const filesDone = typeof o.filesDone === 'number' && Number.isFinite(o.filesDone) && o.filesDone >= 0 ? Math.floor(o.filesDone) : undefined;
    const known = new Set<string>();
    const unproposed = (Array.isArray(o.unproposed) ? o.unproposed : []).map(parseSortUnproposed)
        .filter((u): u is SortUnproposed => !!u && !known.has(u.id) && !!known.add(u.id));
    return {
        id: o.id, state: o.state as SortState, files, at: typeof o.at === 'string' ? o.at : '', proposals,
        ...(what ? { what } : {}),
        ...(reason ? { reason } : {}),
        ...(filesDone !== undefined ? { filesDone } : {}),
        ...(unproposed.length ? { unproposed } : {}),
    };
}

/**
 * Start the agent's sorting (`POST /material/sort {ids, text, what?}`). Sent once
 * (never retried quietly): it uses the subscription or credit. `what` only for a
 * research with `material.sort.what`.
 */
export async function startMaterialSort(base: string, req: { ids: string[]; text: string; run?: boolean; what?: readonly SortWhat[] }, opts: BridgeOptions = {}): Promise<MaterialResult<{ id: string; state: SortState; run?: string; parts?: string[] }>> {
    // Over 50 files only as a run of batches (behind material.sortRun, spec 102 §3).
    const most = req.run ? SORT_RUN_MAX_FILES : SORT_MAX_FILES;
    if (!req.ids.length || req.ids.length > most || !req.ids.every(f => FILE_ID.test(f))) return bodyError();
    const text = req.text.slice(0, SORT_MAX_TEXT);
    const answer = await request(withAppVersion(`${base}/material/sort`), postInit({ ids: req.ids, text, ...sortWhatField(req.what) }), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if ((answer.status === 202 || answer.status === 200) && answer.body && typeof answer.body === 'object') {
        const b = answer.body as Record<string, unknown>;
        if (!isSortId(b.id)) return bodyError();
        const state = SORT_STATES.includes(b.state as SortState) ? b.state as SortState : 'queued';
        if (req.ids.length <= SORT_MAX_FILES) return { ok: true, value: { id: b.id, state } };
        // A run: its id and the sortings of its batches, in order (the first is `id`).
        const parts = Array.isArray(b.parts) ? b.parts.filter(isSortId) : [];
        if (!isRunId(b.run) || !parts.length || parts[0] !== b.id) return bodyError();
        return { ok: true, value: { id: b.id, state, run: b.run, parts } };
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** A sorting's state and proposal (`GET /material/sort/<id>`). */
export async function fetchMaterialSort(base: string, id: string, opts: BridgeOptions = {}): Promise<MaterialResult<SortJob>> {
    if (!isSortId(id)) return bodyError();
    const answer = await request(withAppVersion(`${base}/material/sort/${encodeURIComponent(id)}`), { method: 'GET' }, opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200) {
        const job = parseSortJob(answer.body);
        return job ? { ok: true, value: job } : bodyError();
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** Stop a sorting (`POST /material/sort/<id>/cancel`). */
export async function cancelMaterialSort(base: string, id: string, opts: BridgeOptions = {}): Promise<MaterialResult<true>> {
    if (!isSortId(id)) return bodyError();
    const answer = await request(withAppVersion(`${base}/material/sort/${encodeURIComponent(id)}/cancel`), postInit({}), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status >= 200 && answer.status < 300) return { ok: true, value: true };
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** How a person decided a sorting's row (spec 147 K2); `open`: the decision taken back. */
export type SortDecision = 'accepted' | 'refused' | 'open';

/**
 * A sorting's rows decided for good (`POST /material/sort/<sort-…|run-…>/decided`, behind material.decided):
 * kept beside the research, so the next sorting does not offer them again on any device.
 */
export async function decideMaterialSort(base: string, id: string, ids: readonly string[], how: SortDecision, opts: BridgeOptions = {}): Promise<MaterialResult<true>> {
    if (!(isSortId(id) || isRunId(id)) || !ids.length || ids.some(x => !FILE_ID.test(x))) return bodyError();
    const answer = await request(withAppVersion(`${base}/material/sort/${encodeURIComponent(id)}/decided`), postInit({ ids: [...ids], how }), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status >= 200 && answer.status < 300) return { ok: true, value: true };
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** One batch of a run as the run says it (spec 102 §3). */
export interface SortRunPart {
    id: string;
    /** 1…n */
    part: number;
    state: SortState;
    files: number;
    filesDone?: number;
}

/** A run of batches (`GET /material/sort/<run-…>`, behind material.sortRun). */
export interface SortRunState {
    id: string;
    state: SortState;
    files: number;
    filesDone: number;
    parts: SortRunPart[];
    /** Why a batch waits to start (the readers' limit, read.app…) and when it tries again (s). */
    waiting?: { why: string; retry?: number };
}

const RUN_ID = /^run-[0-9A-Za-z-]{1,60}$/;
/** The most files one run takes (30 batches of 50). */
export const SORT_RUN_MAX_FILES = 1500;

export function isRunId(id: unknown): id is string {
    return typeof id === 'string' && RUN_ID.test(id);
}

const runCount = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;

export function parseSortRun(raw: unknown): SortRunState | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (!isRunId(o.id) || !SORT_STATES.includes(o.state as SortState)) return null;
    const seen = new Set<string>();
    const parts = (Array.isArray(o.parts) ? o.parts : []).map((p): SortRunPart | null => {
        if (!p || typeof p !== 'object') return null;
        const q = p as Record<string, unknown>;
        if (!isSortId(q.id) || seen.has(q.id) || !SORT_STATES.includes(q.state as SortState)) return null;
        seen.add(q.id);
        const done = runCount(q.filesDone);
        return { id: q.id, part: runCount(q.part) ?? seen.size, state: q.state as SortState, files: runCount(q.files) ?? 0, ...(done !== undefined ? { filesDone: done } : {}) };
    }).filter((p): p is SortRunPart => !!p).sort((a, b) => a.part - b.part);
    const w = o.waiting && typeof o.waiting === 'object' ? o.waiting as Record<string, unknown> : null;
    const why = w ? cleanText(w.why, 80) : '';
    const retry = w ? runCount(w.retry) : undefined;
    return {
        id: o.id, state: o.state as SortState, files: runCount(o.files) ?? parts.reduce((t, p) => t + p.files, 0),
        filesDone: runCount(o.filesDone) ?? 0, parts,
        ...(w ? { waiting: { why, ...(retry !== undefined ? { retry } : {}) } } : {}),
    };
}

/** A run's state (`GET /material/sort/<run-…>`); each finished batch's proposal is its own sorting's. */
export async function fetchMaterialSortRun(base: string, id: string, opts: BridgeOptions = {}): Promise<MaterialResult<SortRunState>> {
    if (!isRunId(id)) return bodyError();
    const answer = await request(withAppVersion(`${base}/material/sort/${encodeURIComponent(id)}`), { method: 'GET' }, opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status === 200) {
        const run = parseSortRun(answer.body);
        return run ? { ok: true, value: run } : bodyError();
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** Stop a whole run (`POST /material/sort/<run-…>/cancel`): the batch at work stops, the waiting ones do not start. */
export async function cancelMaterialSortRun(base: string, id: string, opts: BridgeOptions = {}): Promise<MaterialResult<true>> {
    if (!isRunId(id)) return bodyError();
    const answer = await request(withAppVersion(`${base}/material/sort/${encodeURIComponent(id)}/cancel`), postInit({}), opts);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.status >= 200 && answer.status < 300) return { ok: true, value: true };
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

/** The preview's URL (`GET /media/<sha>?thumb=<px>`). */
export function thumbUrl(base: string, sha: string, px: ThumbSize): string {
    return withAppVersion(`${base}/media/${sha}?thumb=${px}`);
}

/** The file itself (`GET /media/<sha>?file=1`; 410 when it is not on the computer). */
export function fileUrl(base: string, sha: string): string {
    return withAppVersion(`${base}/media/${sha}?file=1`);
}

/** The file opened by the system's program through the research (`strom-research://media?tree=&sha=`). */
export function materialSystemLink(treeId: string, sha: string, scheme?: string): string | null {
    return researchSchemeUrl('media', { tree: treeId, sha }, scheme);
}

/** A preview from the bridge (415: a type it cannot preview; 503: busy — not retried here, the queue decides). */
export async function fetchThumb(base: string, sha: string, px: ThumbSize, opts: BridgeOptions = {}): Promise<MaterialResult<Blob>> {
    if (!SHA.test(sha) || !THUMB_SIZES.includes(px)) return { ok: false, error: { kind: 'size', status: 0 } };
    const answer = await request(thumbUrl(base, sha, px), { method: 'GET', cache: 'default' }, opts, true);
    if ('kind' in answer) return { ok: false, error: answer };
    if (answer.res && answer.status === 200) {
        try {
            return { ok: true, value: await answer.res.blob() };
        } catch {
            return { ok: false, error: { kind: 'down', status: 0 } };
        }
    }
    return { ok: false, error: materialErrorOf(answer.status, answer.body, answer.retryAfter) };
}

// ==================== CACHE (IndexedDB `strom-materials`) ====================

export const MATERIALS_EVENT = 'materials-changed';
/** The cached list's limit; over it only batches (and batches opened lately) are kept. */
export const LIST_CACHE_LIMIT = 5 * 1024 * 1024;
export const OPENED_BATCH_DAYS = 30;
export const THUMB_CACHE_LIMIT = 50 * 1024 * 1024;

/** The research's list as last seen, per tree (metadata only). */
export interface MaterialCacheRecord {
    treeId: string;
    list: MaterialList;
    /** `list.files` is the whole list (not only some people's or batches' files). */
    full: boolean;
    /** Batch id → when it was last opened (ms). */
    opened: Record<string, number>;
}

export interface ThumbMeta {
    key: string;
    treeId: string;
    sha: string;
    px: number;
    bytes: number;
    usedAt: number;
}

export interface ThumbRow extends ThumbMeta {
    blob: Blob;
}

/**
 * A preview as IndexedDB keeps it: its Blob, or (a storage that refuses a
 * Blob: WebKit's temporary storage, Safari's private window) its bytes and type.
 */
type StoredThumbRow = ThumbMeta & ({ blob: Blob } | { data: ArrayBuffer; type: string });

function thumbFromStored(row: StoredThumbRow): ThumbRow | null {
    if ('blob' in row && row.blob instanceof Blob) return row;
    if ('data' in row && row.data instanceof ArrayBuffer) {
        const { data, type, ...meta } = row;
        return { ...meta, blob: new Blob([data], { type }) };
    }
    return null;
}

export interface MaterialsBackend {
    getList(treeId: string): Promise<MaterialCacheRecord | null>;
    putList(record: MaterialCacheRecord): Promise<void>;
    deleteList(treeId: string): Promise<void>;
    getThumb(key: string): Promise<ThumbRow | null>;
    putThumb(row: ThumbRow): Promise<void>;
    thumbs(treeId: string): Promise<ThumbMeta[]>;
    deleteThumbs(keys: string[]): Promise<void>;
}

const DB_NAME = 'strom-materials';
const LISTS = 'lists';
const THUMBS = 'thumbs';

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/** Its own database: the app's main one stays at its version. */
function indexedDbBackend(): MaterialsBackend {
    let dbPromise: Promise<IDBDatabase> | null = null;
    const open = (): Promise<IDBDatabase> => {
        if (!dbPromise) {
            dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(LISTS)) db.createObjectStore(LISTS, { keyPath: 'treeId' });
                    if (!db.objectStoreNames.contains(THUMBS)) {
                        db.createObjectStore(THUMBS, { keyPath: 'key' }).createIndex('treeId', 'treeId');
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            }).catch(err => {
                dbPromise = null;
                throw err;
            });
        }
        return dbPromise;
    };
    const tx = async (store: string, mode: IDBTransactionMode): Promise<IDBObjectStore> =>
        (await open()).transaction(store, mode).objectStore(store);
    return {
        async getList(treeId) {
            return (await idbRequest((await tx(LISTS, 'readonly')).get(treeId)) as MaterialCacheRecord | undefined) ?? null;
        },
        async putList(record) { await idbRequest((await tx(LISTS, 'readwrite')).put(record)); },
        async deleteList(treeId) { await idbRequest((await tx(LISTS, 'readwrite')).delete(treeId)); },
        async getThumb(key) {
            const row = await idbRequest((await tx(THUMBS, 'readonly')).get(key)) as StoredThumbRow | undefined;
            return row ? thumbFromStored(row) : null;
        },
        async putThumb(row) {
            try {
                await idbRequest((await tx(THUMBS, 'readwrite')).put(row));
            } catch {
                // No Blob in this storage (a private window): the bytes go instead.
                const { blob, ...meta } = row;
                const stored: StoredThumbRow = { ...meta, data: await blob.arrayBuffer(), type: blob.type };
                await idbRequest((await tx(THUMBS, 'readwrite')).put(stored));
            }
        },
        async thumbs(treeId) {
            const rows = await idbRequest((await tx(THUMBS, 'readonly')).index('treeId').getAll(treeId)) as ThumbRow[];
            return rows.map(({ key, treeId: t, sha, px, bytes, usedAt }) => ({ key, treeId: t, sha, px, bytes, usedAt }));
        },
        async deleteThumbs(keys) {
            if (keys.length === 0) return;
            const store = await tx(THUMBS, 'readwrite');
            await Promise.all(keys.map(k => idbRequest(store.delete(k))));
        },
    };
}

/** An in-memory store (tests, or a browser without IndexedDB: kept for the tab only). */
export function memoryMaterialsBackend(): MaterialsBackend {
    const lists = new Map<string, MaterialCacheRecord>();
    const thumbs = new Map<string, ThumbRow>();
    return {
        async getList(treeId) { return lists.get(treeId) ?? null; },
        async putList(record) { lists.set(record.treeId, record); },
        async deleteList(treeId) { lists.delete(treeId); },
        async getThumb(key) { return thumbs.get(key) ?? null; },
        async putThumb(row) { thumbs.set(row.key, row); },
        async thumbs(treeId) {
            return [...thumbs.values()].filter(r => r.treeId === treeId)
                .map(({ key, treeId: t, sha, px, bytes, usedAt }) => ({ key, treeId: t, sha, px, bytes, usedAt }));
        },
        async deleteThumbs(keys) { keys.forEach(k => thumbs.delete(k)); },
    };
}

let backend: MaterialsBackend | null = null;
let fallenBack = false;
function store(): MaterialsBackend {
    if (!backend) backend = typeof indexedDB !== 'undefined' ? indexedDbBackend() : memoryMaterialsBackend();
    return backend;
}

/** Run on the store; when IndexedDB fails (private window, blocked), go on in memory for this tab. */
async function safely<T>(op: (b: MaterialsBackend) => Promise<T>): Promise<T> {
    try {
        return await op(store());
    } catch (err) {
        if (fallenBack) throw err;
        console.warn('Materials cache: IndexedDB unavailable, keeping it in memory', err);
        fallenBack = true;
        backend = memoryMaterialsBackend();
        return op(backend);
    }
}

/** Tree id → its cached list (sync for rendering, after `primeMaterials`). */
const lists = new Map<string, MaterialCacheRecord | null>();
const priming = new Map<string, Promise<void>>();

/** Replace the storage (tests); clears what is cached in memory. */
export function setMaterialsBackend(next: MaterialsBackend | null): void {
    backend = next;
    fallenBack = false;
    lists.clear();
    priming.clear();
}

function notify(treeId: string): void {
    if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
    window.dispatchEvent(new CustomEvent(MATERIALS_EVENT, { detail: { treeId } }));
}

/** Read a tree's cached list into memory (once; later calls wait for the same read). */
export function primeMaterials(treeId: string): Promise<MaterialCacheRecord | null> {
    let p = priming.get(treeId);
    if (!p) {
        p = safely(b => b.getList(treeId)).then(rec => {
            const ok = rec && rec.list && Array.isArray(rec.list.files) ? rec : null;
            if (!lists.has(treeId)) lists.set(treeId, ok);
        }).catch(err => {
            console.warn('Reading the materials cache failed', err);
            if (!lists.has(treeId)) lists.set(treeId, null);
        });
        priming.set(treeId, p);
    }
    return p.then(() => lists.get(treeId) ?? null);
}

/** The tree's cached record (null: nothing cached or not read yet). */
export function cachedMaterials(treeId: string | null | undefined): MaterialCacheRecord | null {
    return treeId ? lists.get(treeId) ?? null : null;
}

/** The tree's cached list (null: the research never answered `/material` here). */
export function cachedMaterialList(treeId: string | null | undefined): MaterialList | null {
    return cachedMaterials(treeId)?.list ?? null;
}

function emptyRecord(treeId: string): MaterialCacheRecord {
    return { treeId, list: { files: [], batches: [], people: {}, fetchedAt: 0 }, full: false, opened: {} };
}

function cloneRecord(rec: MaterialCacheRecord): MaterialCacheRecord {
    return {
        treeId: rec.treeId,
        list: { files: [...rec.list.files], batches: [...rec.list.batches], people: { ...rec.list.people }, fetchedAt: rec.list.fetchedAt },
        full: rec.full,
        opened: { ...rec.opened },
    };
}

/** Replace files with the same id (others stay), add new ones at the end. */
function mergeFiles(files: MaterialFile[], fresh: MaterialFile[]): MaterialFile[] {
    const byId = new Map(fresh.map(f => [f.id, f]));
    const out = files.map(f => byId.get(f.id) ?? f);
    const known = new Set(files.map(f => f.id));
    for (const f of fresh) if (!known.has(f.id)) out.push(f);
    return out;
}

/** What a fresh answer was asked for. */
export type MaterialScope =
    | { kind: 'all' }
    | { kind: 'files0' }
    | { kind: 'person'; person: string }
    | { kind: 'batch'; batch: string };

/** The record after a fresh answer (pure). */
export function applyMaterialAnswer(prev: MaterialCacheRecord | null, treeId: string, list: MaterialList, scope: MaterialScope): MaterialCacheRecord {
    const rec = prev ? cloneRecord(prev) : emptyRecord(treeId);
    rec.list.fetchedAt = list.fetchedAt;
    Object.assign(rec.list.people, list.people);
    switch (scope.kind) {
        case 'all':
            rec.list.files = [...list.files];
            rec.list.batches = [...list.batches];
            rec.list.people = { ...list.people };
            rec.full = true;
            break;
        case 'files0':
            rec.list.batches = [...list.batches];
            break;
        case 'person': {
            const fresh = new Set(list.files.map(f => f.id));
            // A file that named the person and is no longer among theirs: the person was taken off it.
            rec.list.files = rec.list.files.map(f => {
                if (fresh.has(f.id) || !(f.persons.includes(scope.person) || f.sorted?.persons?.includes(scope.person))) return f;
                const next: MaterialFile = { ...f, persons: f.persons.filter(p => p !== scope.person) };
                if (f.sorted?.persons) next.sorted = { ...f.sorted, persons: f.sorted.persons.filter(p => p !== scope.person) };
                return next;
            });
            rec.list.files = mergeFiles(rec.list.files, list.files);
            // Batch counts in a person's answer are that person's: keep the known ones, add new batches.
            const known = new Map(rec.list.batches.map(b => [b.id, b]));
            for (const b of list.batches) {
                const old = known.get(b.id);
                known.set(b.id, old ? { ...b, files: old.files } : b);
            }
            rec.list.batches = [...known.values()];
            break;
        }
        case 'batch': {
            const fresh = new Set(list.files.map(f => f.id));
            rec.list.files = rec.list.files.filter(f => f.batch !== scope.batch || fresh.has(f.id));
            rec.list.files = mergeFiles(rec.list.files, list.files);
            const fromAnswer = list.batches.find(b => b.id === scope.batch);
            if (fromAnswer) {
                const i = rec.list.batches.findIndex(b => b.id === scope.batch);
                if (i >= 0) rec.list.batches[i] = fromAnswer; else rec.list.batches.push(fromAnswer);
            }
            rec.opened[scope.batch] = list.fetchedAt || Date.now();
            break;
        }
    }
    return rec;
}

/** Rough size of a record as stored (JSON characters). */
export function recordSize(rec: MaterialCacheRecord): number {
    return JSON.stringify(rec).length;
}

/**
 * Keep the record under the limit: over it, only batches, people and the files
 * of batches opened within the last 30 days stay (pure).
 */
export function trimListForCache(rec: MaterialCacheRecord, now: number = Date.now(), limit: number = LIST_CACHE_LIMIT): MaterialCacheRecord {
    if (recordSize(rec) <= limit) return rec;
    const since = now - OPENED_BATCH_DAYS * 86_400_000;
    const recent = new Set(Object.entries(rec.opened).filter(([, t]) => t >= since).map(([id]) => id));
    const opened: Record<string, number> = {};
    for (const id of recent) opened[id] = rec.opened[id];
    const trimmed: MaterialCacheRecord = {
        ...rec,
        list: { ...rec.list, files: rec.list.files.filter(f => !!f.batch && recent.has(f.batch)) },
        full: false,
        opened,
    };
    if (recordSize(trimmed) <= limit) return trimmed;
    return { ...trimmed, list: { ...trimmed.list, files: [] }, opened: {} };
}

async function putRecord(rec: MaterialCacheRecord, now: number): Promise<MaterialCacheRecord> {
    const kept = trimListForCache(rec, now);
    lists.set(rec.treeId, kept);
    try {
        await safely(b => b.putList(kept));
    } catch (err) {
        console.warn('Storing the materials list failed', err);
    }
    notify(rec.treeId);
    return kept;
}

/** Store a fresh answer of `GET /material` for the tree (by what it was asked for). */
export async function saveMaterialList(treeId: string, list: MaterialList, scope: MaterialScope, now: number = Date.now()): Promise<MaterialCacheRecord> {
    await primeMaterials(treeId);
    return putRecord(applyMaterialAnswer(cachedMaterials(treeId), treeId, withOwnWritesSince(treeId, list, now), scope), now);
}

/** Records from an `assign`/`hide` answer into the cache (same id replaced; people added). */
export async function mergeIntoCache(treeId: string, files: MaterialFile[], people: Record<string, string> = {}, now: number = Date.now()): Promise<MaterialCacheRecord> {
    noteOwnWrites(treeId, files, now);
    await primeMaterials(treeId);
    const rec = cloneRecord(cachedMaterials(treeId) ?? emptyRecord(treeId));
    rec.list.files = mergeFiles(rec.list.files, files);
    Object.assign(rec.list.people, people);
    return putRecord(rec, now);
}

/**
 * A person's decision on a proposal taken back: the files' "accepted" or "refused" (`left`) leaves the remembered
 * list at once, not only with the research's next one.
 */
export async function forgetSortDecided(treeId: string, ids: readonly string[], now: number = Date.now()): Promise<void> {
    const files = (cachedMaterials(treeId)?.list.files ?? []).filter(f => ids.includes(f.id) && (f.left?.why === 'accepted' || f.left?.why === 'refused'));
    if (files.length) await mergeIntoCache(treeId, files.map(({ left: _l, ...f }) => f), {}, now);
}

/** The record with a batch's people changed (an assign on the whole batch; pure). */
export function applyBatchPersons(rec: MaterialCacheRecord, batchId: string, add: readonly string[] = [], remove: readonly string[] = []): MaterialCacheRecord {
    const i = rec.list.batches.findIndex(b => b.id === batchId);
    if (i < 0) return rec;
    const next = cloneRecord(rec);
    const b = next.list.batches[i];
    const persons = (b.persons ?? []).filter(p => !remove.includes(p));
    for (const p of add) if (!persons.includes(p)) persons.push(p);
    next.list.batches[i] = { ...b, persons };
    return next;
}

/** An `assign` answer into the cache: its records, its people and (for a whole batch) the batch's people. */
export async function mergeAssignIntoCache(
    treeId: string, files: MaterialFile[], people: Record<string, string> = {},
    batch?: { id: string; add?: readonly string[]; remove?: readonly string[] }, now: number = Date.now(),
): Promise<MaterialCacheRecord> {
    noteOwnWrites(treeId, files, now);
    await primeMaterials(treeId);
    let rec = cloneRecord(cachedMaterials(treeId) ?? emptyRecord(treeId));
    rec.list.files = mergeFiles(rec.list.files, files);
    Object.assign(rec.list.people, people);
    if (batch) rec = applyBatchPersons(rec, batch.id, batch.add, batch.remove);
    return putRecord(rec, now);
}

/** Remember a batch was opened (its files stay cached for 30 days even over the limit). */
export async function markBatchOpened(treeId: string, batch: string, now: number = Date.now()): Promise<void> {
    await primeMaterials(treeId);
    const prev = cachedMaterials(treeId);
    if (!prev) return;
    const rec = cloneRecord(prev);
    rec.opened[batch] = now;
    await putRecord(rec, now);
}

export function thumbKey(treeId: string, sha: string, px: number): string {
    return `${treeId}|${sha}|${px}`;
}

/** Least recently used previews to drop so the rest fits the limit (pure). */
export function thumbsToEvict(rows: readonly ThumbMeta[], limit: number = THUMB_CACHE_LIMIT): string[] {
    let total = rows.reduce((s, r) => s + r.bytes, 0);
    if (total <= limit) return [];
    const out: string[] = [];
    for (const r of [...rows].sort((a, b) => a.usedAt - b.usedAt)) {
        if (total <= limit) break;
        out.push(r.key);
        total -= r.bytes;
    }
    return out;
}

/** Touches a used preview at most once a minute (fewer writes while scrolling). */
const TOUCH_MS = 60_000;

/** A cached preview (null: none). */
export async function getCachedThumb(treeId: string, sha: string, px: number, now: number = Date.now()): Promise<Blob | null> {
    try {
        const row = await safely(b => b.getThumb(thumbKey(treeId, sha, px)));
        if (!row) return null;
        if (now - row.usedAt > TOUCH_MS) void safely(b => b.putThumb({ ...row, usedAt: now })).catch(() => undefined);
        return row.blob;
    } catch {
        return null;
    }
}

/** The files of the tree (their hashes) with a preview of any size kept here. */
export async function cachedThumbShas(treeId: string): Promise<Set<string>> {
    try {
        return new Set((await safely(b => b.thumbs(treeId))).map(r => r.sha.toLowerCase()));
    } catch {
        return new Set();
    }
}

/** Keep a preview; the tree's least recently used ones go over 50 MB. */
export async function putCachedThumb(treeId: string, sha: string, px: number, blob: Blob, now: number = Date.now()): Promise<void> {
    try {
        await safely(b => b.putThumb({ key: thumbKey(treeId, sha, px), treeId, sha, px, bytes: blob.size, usedAt: now, blob }));
        const evict = thumbsToEvict(await safely(b => b.thumbs(treeId)));
        if (evict.length) await safely(b => b.deleteThumbs(evict));
    } catch (err) {
        console.warn('Storing a material preview failed', err);
    }
}

/** Forget the tree's cached list and previews (disconnecting, removing the tree). */
export async function clearMaterialsCache(treeId: string): Promise<void> {
    lists.set(treeId, null);
    priming.delete(treeId);
    try {
        await safely(b => b.deleteList(treeId));
        const keys = (await safely(b => b.thumbs(treeId))).map(r => r.key);
        await safely(b => b.deleteThumbs(keys));
    } catch (err) {
        console.warn('Clearing the materials cache failed', err);
    }
    lists.delete(treeId);
    notify(treeId);
}

/** The document's own date for showing (a GEDCOM-like text, else as written). */
export function materialDate(date: string): string {
    if (parseFlexDate(date)) return formatFlexDate(date);
    const flex = parseGedcomDate(date);
    return flex && parseFlexDate(flex) ? formatFlexDate(flex) : date;
}

/** A file's date (GEDCOM-like text, or the app's flex form) as the date field shows it; one it cannot read as written. */
export function materialDateForInput(date: string | undefined): string {
    if (!date) return '';
    const flex = parseGedcomDate(date);
    if (flex && parseFlexDate(flex)) return formatDateForInput(flex);
    return parseFlexDate(date) ? formatDateForInput(date) : date;
}

/**
 * The date field's text as a file's date: GEDCOM text as the research and
 * the files of other programs write it ("ABT 1910", "12 MAY 1924"); '' = no
 * date; null = it cannot be read.
 */
export function materialDateFromInput(value: string): string | null {
    const flex = normalizeDateInput(value);
    if (flex === null) return null;
    if (!flex) return '';
    return formatGedcomDate(flex) ?? flex;
}
