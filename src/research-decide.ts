/**
 * Deciding the research's open questions from the app (spec 174 U4): a
 * conflict made by an edit in the app, by a side — keep the app's value
 * (`take: user`) or take the research's (`take: research`) —, a hypothesis
 * (a variant, the agent's proposal, none holds, left open), and several at
 * once. When a conflict can be decided here at all (canDecideInApp), how
 * (decideMode: sealed as the app paired here, through a device's gateway, a
 * link into the research, or not on this device), and the requests
 * (postDecide, postDecideBulk) with their answers and refusals typed.
 *
 * A decision is never sent unsealed to the research's bridge: on the
 * computer only through the pairing "here" (research-here.ts, device/x), on
 * a device only through its gateway's tunnel. Nothing here changes the tree:
 * a value the research's side brings only comes with loading its version.
 */

import { graphemes } from './text-clip.js';
import { Person, ResearchConflict } from './types.js';
import {
    ResearchConflictTake, researchConflictRef, researchHypothesisRef, researchPersonRef, isResearchHead, cleanText,
    withAppVersion, sanitizeWaitingMove, type WaitingMove,
} from './research-link.js';
import { hereTunnel } from './research-here.js';

// ==================== FEATURES ====================

/** `/status.features`: the bridge pairs the app here and takes its sealed decisions (device/here, device/x). */
export const DECIDE_HERE_FEATURE = 'decide.here';
/** `/status.features`: a child's parents (FAMC) decided by side, each side's family and parents in the Strom file. */
export const DECIDE_PARENTS_FEATURE = 'decide.parents';
/** `/status.features`: a person removed on one side (PERSON) decided by side, what each side does to them told. */
export const DECIDE_PERSON_FEATURE = 'decide.person';
/** `/status.features`: a decision takes the person's reason (`reasoning` / `decision` / the bulk's `note`). */
export const DECIDE_NOTE_FEATURE = 'decide.note';
/** `/status.features`: several decided at once (device/decide, at most DECIDE_BULK_MAX). */
export const DECIDE_BULK_FEATURE = 'decide.bulk';
/** `/status.features`: a 409 of a decision made meanwhile says by whom, on which device and when (`decided`). */
export const DECIDE_BY_FEATURE = 'decide.by';
/**
 * `/status.features`: a conflict of the sources (not made by an edit in the app) decided from the app (spec 177): a
 * claim by its order (`claim`, the research writes its words as the terminal does) or a conclusion in words
 * (`resolution`), always with the person's reason.
 */
export const DECIDE_CLAIMS_FEATURE = 'decide.claims';
/** `/status.features`: a hypothesis changed whose earlier links stay is refused until confirmed (409 hypothesis.stays). */
export const HYPOTHESIS_STAYS_FEATURE = 'hypothesis.stays';
/** `/status.features`: a hypothesis decided answers what it wrote on the tree and what not (`wrote`, `notWritten`). */
export const HYPOTHESIS_WROTE_FEATURE = 'hypothesis.wrote';

/** The gateway's `device.actions` on a device of the home network: decide a conflict / a hypothesis (bulk: the same). */
export const DEVICE_CONFLICT_DECIDE_ACTION = 'conflict.decide';
export const DEVICE_HYPOTHESIS_DECIDE_ACTION = 'hypothesis.decide';
/** The gateway's `device.actions`: a conflict of the sources decided by a claim or a conclusion (spec 177). */
export const DEVICE_CONFLICT_CLAIMS_ACTION = 'conflict.claims';
/**
 * The gateway's `device.actions`: several decided at once in one request (device/decide). Without it a device's
 * several go one by one (postDecideBulk), each answered as in a bulk.
 */
export const DEVICE_DECIDE_BULK_ACTION = 'decide.bulk';

/** The most claims a conflict of the sources is decided between from the app (more: in the research). */
export const CLAIMS_MAX = 20;

/** The most decided at once (the research's DECIDE_BULK_MAX). */
export const DECIDE_BULK_MAX = 50;
/** The most of a reason the app sends (the research takes up to 500). */
export const NOTE_MAX = 200;

// ==================== WHAT CAN BE DECIDED HERE ====================

/**
 * The facts a conflict decided from the app can be about: the value of an
 * event (its date, place or value — a person's or a couple's), the name, the
 * titles of the name and the sex; a child's parents (FAMC) and a person
 * removed on one side (PERSON) only with their features. Never a couple's
 * partners (FAMS, HUSB, WIFE), nor EVEN — also what a conflict says when the
 * research does not know which fact it is about.
 */
const DECIDE_FACTS: ReadonlySet<string> = new Set([
    // a person's events
    'BIRT', 'DEAT', 'BAPM', 'CHR', 'CHRA', 'CONF', 'FCOM', 'BARM', 'BASM', 'ORDN', 'EDUC', 'GRAD', 'OCCU', 'RESI',
    'EMIG', 'IMMI', 'NATU', 'RELI', 'TITL', 'NATI', 'ADOP', 'WILL', 'PROB', 'BURI', 'CREM', 'CENS', 'RETI', 'BLES',
    'CAST', 'DSCR', 'IDNO', 'NCHI', 'NMR', 'PROP', 'SSN', 'FACT',
    // a couple's events
    'MARR', 'DIV', 'MARB', 'MARC', 'MARL', 'MARS', 'ANUL', 'DIVF', 'ENGA',
    // the name, its titles, the sex
    'NAME', 'NPFX', 'NSFX', 'SEX',
]);

/** The fact of a conflict is one a side can decide from the app with these features of the research. */
export function conflictFactDecidable(fact: string, features: readonly string[] | null | undefined = []): boolean {
    const f = fact.trim().toUpperCase();
    if (f === 'FAMC') return !!features?.includes(DECIDE_PARENTS_FEATURE);
    if (f === 'PERSON') return !!features?.includes(DECIDE_PERSON_FEATURE);
    return DECIDE_FACTS.has(f);
}

/**
 * The app offers to decide this conflict by a side: it is open, the research
 * marked it decidable so (`take`, a conflict made by an edit in the app), it
 * has exactly two values — the user's and the research's (the order of the
 * values is no contract) —, its fact is one the features allow, the person
 * it is shown at is one of the research (its number), and the sides say what
 * the choice needs: a value on either side (one may be empty: deleted there);
 * a child's parents: each side's parents (their family or the pair named by
 * the research, the value's words only a fallback for the text); a person
 * removed on one side: one side keeps them, the other removes them. `asked`: the
 * research asks about something deleted in the app, or about a value an older
 * window of it sent (its waiting item says so): decided by side whatever fact
 * it is of.
 */
export function canDecideInApp(conflict: ResearchConflict | null | undefined, person: Pick<Person, 'refn'> | null | undefined,
    features: readonly string[] | null | undefined = [], asked = false): boolean {
    if (!conflict || conflict.status !== 'open' || conflict.take !== true) return false;
    if (!asked && !conflictFactDecidable(conflict.fact, features)) return false;
    if (!researchConflictRef(conflict.id)) return false;
    const sides = conflictSides(conflict);
    if (!sides || conflict.values.length !== 2) return false;
    if (researchPersonRef(person?.refn) === null) return false;
    const fact = asked ? '' : conflict.fact.trim().toUpperCase();
    if (fact === 'FAMC') {
        const said = (p: ResearchConflict['values'][number]['parents']) => !!p && (!!p.family || p.persons.length > 0);
        return said(sides.user.parents) && said(sides.research.parents);
    }
    if (fact === 'PERSON') {
        const u = sides.user.effect;
        const r = sides.research.effect;
        return !!u && !!r && u !== r;
    }
    // Both empty is no conflict of values.
    return conflict.values.some(v => typeof v.value === 'string' && v.value.trim() !== '');
}

/**
 * The app offers to decide this conflict of the sources (spec 177): it is
 * open, not made by an edit in the app (nor one of a kind, spec 066 §3), the
 * research's ids of it and of the person are known, it has two claims at
 * least, and the research decides such ones from the app (`decide.claims`,
 * taken only with `decide.here`; on a device its gateway's own right decides
 * the mode: researchClaimsDecideMode). Its fact may
 * be any (EVEN too): the research words the conclusion of a claim itself.
 */
export function canDecideClaimsInApp(conflict: ResearchConflict | null | undefined, person: Pick<Person, 'refn'> | null | undefined,
    features: readonly string[] | null | undefined = []): boolean {
    if (!conflict || conflict.status !== 'open' || conflictFromEdit(conflict) || conflict.kind) return false;
    if (!features?.includes(DECIDE_CLAIMS_FEATURE) || !features.includes(DECIDE_HERE_FEATURE)) return false;
    if (!researchConflictRef(conflict.id) || researchPersonRef(person?.refn) === null) return false;
    return conflict.values.length >= 2 && conflict.values.length <= CLAIMS_MAX;
}

/** Whether a conflict was made by an edit in the app (a side is the user's), not by sources that disagree. */
export function conflictFromEdit(conflict: Pick<ResearchConflict, 'take' | 'values'>): boolean {
    return conflict.take === true || conflict.values.some(v => v.side === 'user');
}

/** The value of each side of a conflict (null when it has not exactly one of each). */
export function conflictSides(conflict: ResearchConflict): { user: ResearchConflict['values'][number]; research: ResearchConflict['values'][number] } | null {
    const users = conflict.values.filter(v => v.side === 'user');
    const researches = conflict.values.filter(v => v.side === 'research');
    return users.length === 1 && researches.length === 1 ? { user: users[0]!, research: researches[0]! } : null;
}

// ==================== HOW IT IS DECIDED HERE ====================

/**
 * How a decidable conflict (or a hypothesis) is decided here:
 * - `here`: the research's bridge on this computer pairs the app (`decide.here`) and this browser is paired with it —
 *   sealed through device/x;
 * - `pair`: the bridge pairs the app, this browser not yet — pairing comes first (nothing is decided unpaired);
 * - `device`: a device of the home network whose gateway decides (its `device.actions`);
 * - `link`: an older research (no `decide.here`) whose links this computer takes — the link into the research;
 * - `none`: not on this device (a phone without the gateway's right, a browser away from the research).
 */
export type DecideMode = 'here' | 'pair' | 'device' | 'link' | 'none';
/** The mode of a conflict's card (the same as a hypothesis'). */
export type ConflictDecideMode = DecideMode;

export interface DecideModeEnv {
    /** The bridge's /status features as said in this page (null: it does not answer here). */
    features: readonly string[] | null | undefined;
    /** This browser is paired here with the research (herePairingFor). */
    paired: boolean;
    /** A device of the home network (the device mode). */
    device: boolean;
    /** The device mode: its gateway announced the decision (researchDeviceAllows). */
    deviceAllows: boolean;
    /** The research on this computer takes the links (researchLinkAvailable). */
    linkAvailable: boolean;
}

export function decideMode(env: DecideModeEnv): DecideMode {
    if (env.device) return env.deviceAllows ? 'device' : 'none';
    if (env.features?.includes(DECIDE_HERE_FEATURE)) return env.paired ? 'here' : 'pair';
    return env.linkAvailable ? 'link' : 'none';
}

/** A conflict's mode (decideMode). */
export const conflictDecideMode = decideMode;
/** A hypothesis' mode (decideMode with its own gateway right). */
export const hypothesisDecideMode = decideMode;

/**
 * Where a decision goes: sealed as the app paired here, or through a device's gateway (`bulk`: its
 * `device.actions` announced DEVICE_DECIDE_BULK_ACTION — several in one request; else one by one).
 */
export type DecideTarget =
    | { mode: 'here'; base: string; researchId: string }
    | { mode: 'device'; base: string; bulk?: boolean };

/**
 * The target of a mode (null: a mode that decides nothing in the app — pair, link, none). `deviceActions`: the
 * gateway's `device.actions` (the device mode).
 */
export function decideTarget(mode: DecideMode, base: string | null | undefined, researchId: string | null | undefined,
    deviceActions: readonly string[] = []): DecideTarget | null {
    if (!base) return null;
    if (mode === 'here') return researchId ? { mode: 'here', base, researchId } : null;
    if (mode === 'device') return { mode: 'device', base, ...(deviceActions.includes(DEVICE_DECIDE_BULK_ACTION) ? { bulk: true } : {}) };
    return null;
}

// ==================== THE BODIES ====================

/** What is decided: a conflict (by a side) or a hypothesis. */
export type DecideKind = 'conflict' | 'hypothesis';

export interface ConflictTakeBody {
    take: ResearchConflictTake;
    /** Why, in the person's words (at most NOTE_MAX characters; none: the research's default). */
    reasoning?: string;
    /** The person confirmed removing a person (PERSON; the bulk asks for it). */
    confirm?: 'remove';
}

/**
 * A conflict of the sources decided (spec 177): the claim that holds by its order (1 = the first, as the Strom file
 * lists them) with how many there were and its words as shown (`was`; another count or other words now: 409
 * conflict.changed), or a conclusion in the person's words; the reason is required. Never in a bulk.
 */
export type ConflictClaimBody =
    | { claim: number; claims: number; was?: string; reasoning: string }
    | { resolution: string; claims?: number; reasoning: string };

export type ConflictDecideBody = ConflictTakeBody | ConflictClaimBody;

/** The state of a hypothesis the app showed ("open", a variant's letter, "abandoned"): another now is a 409. */
interface HypothesisWas { was?: string }

export type HypothesisDecideBody =
    | ({ variant: string; decision?: string; confirm?: 'stays' } & HypothesisWas)
    | ({ proposed: true; decision?: string } & HypothesisWas)
    | ({ abandon: true; decision?: string } & HypothesisWas)
    | ({ keepOpen: true } & HypothesisWas);

export type DecideBody<K extends DecideKind> = K extends 'conflict' ? ConflictDecideBody : HypothesisDecideBody;

/** One item of a bulk decision. */
export type DecideBulkItem =
    | { kind: 'conflict'; id: string; body: ConflictDecideBody }
    | { kind: 'hypothesis'; id: string; body: HypothesisDecideBody };

/** The most code points of a reason the research takes (its DECIDE_TEXT_MAX). */
export const NOTE_CODE_POINTS_MAX = 500;

/**
 * A reason as it goes: one line — NFC, control characters (a line break too) as spaces, spaces collapsed and
 * trimmed —, cut to at most `max` characters as a person sees them (an emoji, a flag, an accent, a CJK ideograph
 * one each, never torn apart) and to what the research takes (NOTE_CODE_POINTS_MAX code points); '' for none.
 * What is cut is always the start of the line as it would go whole.
 */
export function clipDecideText(text: unknown, max = NOTE_MAX): string {
    if (typeof text !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    const flat = text.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (flat.length <= max) return flat;
    let out = '';
    let chars = 0;
    let points = 0;
    for (const g of graphemes(flat)) {
        const n = [...g].length;
        if (chars + 1 > max || points + n > NOTE_CODE_POINTS_MAX) break;
        out += g;
        chars += 1;
        points += n;
    }
    return out.trimEnd();
}

/** The research's id of what is decided, or null. */
function decideRef(kind: DecideKind, id: unknown): string | null {
    return kind === 'conflict' ? researchConflictRef(id) : researchHypothesisRef(id);
}

/** An id as the research compares it ("X0007" and "X7" alike: it writes four digits at least). */
function refKey(id: string): string {
    const m = /^([XH])0*(\d+)$/i.exec(id.trim());
    return m ? `${m[1]!.toUpperCase()}${m[2]}` : id.trim();
}

function takeOf(v: unknown): ResearchConflictTake | undefined {
    return v === 'user' || v === 'research' ? v : undefined;
}

function variantOf(v: unknown): string | undefined {
    return typeof v === 'string' && /^[A-Z]{1,3}$/.test(v.trim()) ? v.trim() : undefined;
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

function wasOf(v: unknown): string | undefined {
    return typeof v === 'string' && v.length > 0 && v.length <= 40 && /^(open|abandoned|[A-Z]{1,3})$/.test(v) ? v : undefined;
}

/** The body as it goes (JSON), or null when it is not one the research takes. */
export function decideRequestBody(kind: DecideKind, body: ConflictDecideBody | HypothesisDecideBody): Record<string, unknown> | null {
    const rec = asRecord(body);
    if (!rec) return null;
    const reason = (v: unknown, key: string): Record<string, string> => {
        const t = clipDecideText(v);
        return t ? { [key]: t } : {};
    };
    if (kind === 'conflict') {
        if (rec.claim !== undefined || rec.resolution !== undefined) {
            // A conflict of the sources (spec 177): a claim or words, never both, never without a reason.
            if (rec.take !== undefined || (rec.claim !== undefined && rec.resolution !== undefined)) return null;
            const reasoning = clipDecideText(rec.reasoning);
            if (!reasoning) return null;
            if (rec.claim !== undefined) {
                const n = rec.claim;
                const of = rec.claims;
                if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > CLAIMS_MAX) return null;
                if (typeof of !== 'number' || !Number.isInteger(of) || of < n || of > CLAIMS_MAX) return null;
                // Its words as the app showed them (the research compares them NFC, spaces collapsed): never cut.
                const was = typeof rec.was === 'string' ? rec.was.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
                return { claim: n, claims: of, ...(was && was.length <= 2000 ? { was } : {}), reasoning };
            }
            const resolution = clipDecideText(rec.resolution);
            const of = rec.claims;
            const count = typeof of === 'number' && Number.isInteger(of) && of >= 2 && of <= CLAIMS_MAX ? { claims: of } : {};
            return resolution ? { resolution, ...count, reasoning } : null;
        }
        const take = takeOf(rec.take);
        if (!take) return null;
        if (rec.confirm !== undefined && rec.confirm !== 'remove') return null;
        return { take, ...reason(rec.reasoning, 'reasoning'), ...(rec.confirm === 'remove' ? { confirm: 'remove' } : {}) };
    }
    const was = wasOf(rec.was);
    const withWas = was ? { was } : {};
    if (rec.keepOpen === true) return { keepOpen: true, ...withWas };
    if (rec.proposed === true) return { proposed: true, ...reason(rec.decision, 'decision'), ...withWas };
    if (rec.abandon === true) return { abandon: true, ...reason(rec.decision, 'decision'), ...withWas };
    const variant = variantOf(rec.variant);
    if (!variant) return null;
    if (rec.confirm !== undefined && rec.confirm !== 'stays') return null;
    return { variant, ...reason(rec.decision, 'decision'), ...(rec.confirm === 'stays' ? { confirm: 'stays' } : {}), ...withWas };
}

/**
 * The body of a bulk decision (`{items: [{conflict: "X…", take…} | {hypothesis: "H…", …}], note?}`), or null when
 * there is none to send, more than DECIDE_BULK_MAX, the same one twice, or an item the research does not take.
 */
export function decideBulkBody(items: readonly DecideBulkItem[], note?: string): Record<string, unknown> | null {
    if (items.length === 0 || items.length > DECIDE_BULK_MAX) return null;
    const out: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (const it of items) {
        const ref = decideRef(it.kind, it.id);
        // A conflict of the sources is decided one by one (spec 177), never in a bulk.
        const claims = it.kind === 'conflict' && ('claim' in it.body || 'resolution' in it.body);
        const b = ref === it.id && !claims ? decideRequestBody(it.kind, it.body) : null;
        if (!ref || !b || seen.has(refKey(ref))) return null;
        seen.add(refKey(ref));
        out.push({ [it.kind]: ref, ...b });
    }
    const n = clipDecideText(note);
    return { items: out, ...(n ? { note: n } : {}) };
}

// ==================== THE ANSWERS ====================

/** Who decided (409 `decided.by`): the terminal, an app paired here, a device, an agent ('' — not said). */
export type DecidedBy = 'terminal' | 'app' | 'device' | 'agent' | '';

/** How a conflict or a hypothesis was decided meanwhile (409 `decided`). */
export interface DecidedHow {
    by: DecidedBy;
    /** The device it was decided on (by: device). */
    device?: { id: string; name?: string };
    /** When (ISO; '' not said). */
    at: string;
    /** A conflict: its resolution in the research's words and the side taken. */
    resolution?: string;
    take?: ResearchConflictTake;
    /** A hypothesis: its state, the variant chosen and the decision in words. */
    state?: string;
    variant?: string;
    decision?: string;
}

/** A link a hypothesis wrote or did not write (`wrote`, `notWritten`, `stays`, `blocked`), as the research says it. */
export interface DecideLinkItem {
    /** child | couple | siblings | … (the research's word). */
    kind: string;
    /** The person (a child; the first of a couple). */
    person: string;
    persons?: string[];
    family?: string;
    parents?: string[];
    /** notWritten: why (merge | siblings | parents | ancestor | other). */
    code?: string;
    /**
     * notWritten 'parents' (spec 194 U4 V6, `hypothesis.move`): the person is a child of another family in the tree;
     * the research offers to move them (`postHypothesisMove`). The family now and the one the version says, with
     * the parents of each.
     */
    move?: DecideLinkMove;
}

/** A child's move a decided hypothesis offers (`notWritten[].move`). */
export type DecideLinkMove = Pick<WaitingMove, 'from' | 'to' | 'fromParents' | 'toParents'>;

/** The research wrote the decision (200). */
export interface DecideDone {
    ok: true;
    /** The id decided ("X0007" / "H0022"). */
    decided: string;
    /** A conflict: the side it was decided for. */
    take?: ResearchConflictTake;
    /** A conflict of the sources (spec 177): its conclusion as written ('' none said) and the claim by its order. */
    resolution?: string;
    claim?: number;
    /** A hypothesis: the variant chosen, and its state now. */
    variant?: string;
    state?: string;
    /** The research's version after the write ('' = not said; in a bulk: the bulk's). */
    head: string;
    /** The version before it (the tree's own head when nothing else came between; '' = not said). */
    parent: string;
    /** What it wrote, in its words (for the details; '' = not said). */
    written: string;
    /** Whose it is: the research's person ("P0012") and / or family ("F0003"); a child's parents: the child. */
    person?: string;
    family?: string;
    child?: string;
    /** A hypothesis: the links written on the tree and those not (`hypothesis.wrote`). */
    wrote?: DecideLinkItem[];
    notWritten?: DecideLinkItem[];
}

/**
 * Why nothing was decided:
 * - `conflict.none` / `hypothesis.none` (404, the research's `record.none`): no such one (any more);
 * - `conflict.decided` / `hypothesis.decided` (409; a gateway's `*.gone`, the research's `conflict.taken`): decided
 *   meanwhile elsewhere — `decided` says how, by whom and when (`decide.by`);
 * - `conflict.no-edit` (422): not decidable by a side;
 * - `conflict.refused` (422): the user's parents cannot be written — `reasonCode` parents.moved |
 *   family.own-ancestor | parents.person-gone;
 * - `conflict.removes` (409, a bulk): a person would be removed — asked again with `confirm: "remove"`;
 * - `conflict.changed` (409, spec 177): the claims of a conflict of the sources changed meanwhile — nothing written;
 * - `conflict.needs-reasoning` (400, spec 177): a conflict of the sources decided without a reason;
 * - `hypothesis.stays` (409): earlier links stay — `stays`, `blocked`; asked again with `confirm: "stays"`;
 * - `hypothesis.no-proposal` / `hypothesis.no-variant` (400): no proposal to take, no such variant;
 * - `device.computer-only` (403): a word only the computer's terminal takes;
 * - `device.body` (400): the body is not one the research takes; `decide.too-many` (400): more than 50 at once;
 * - `decide.link` (403): the bridge refused a decision not sealed (never sent so by the app);
 * - `unpaired` (401 device.unpaired): the pairing here no longer holds (forgotten) — pair again;
 * - `replay`: the request may have been written already (its nonce taken) — not sent again;
 * - `busy` (409 otherwise, or the research busy: 503 — `retryAfter` seconds when said);
 * - `locked` (423): another session holds the tree in the research;
 * - `network`: no answer (not running, unreachable, or not in time);
 * - `invalid`: not sent at all (the id, the body or the target is not one the research takes);
 * - `unknown`: any other answer (a 500 device.failed, an older bridge).
 */
export type DecideErrorCode =
    | 'conflict.none' | 'conflict.decided' | 'conflict.no-edit' | 'conflict.refused' | 'conflict.removes'
    | 'conflict.changed' | 'conflict.needs-reasoning'
    | 'hypothesis.none' | 'hypothesis.decided' | 'hypothesis.stays' | 'hypothesis.no-proposal' | 'hypothesis.no-variant'
    | 'device.computer-only' | 'device.body' | 'decide.too-many' | 'decide.link'
    // A child's move after a hypothesis decided (spec 194 U4 V6): the offer gone or changed, refused, a wrong body.
    | 'move.none' | 'move.changed' | 'move.refused' | 'move.body' | 'record.none'
    | 'unpaired' | 'replay' | 'busy' | 'locked' | 'network' | 'invalid' | 'unknown';

export interface DecideRefused {
    ok: false;
    code: DecideErrorCode;
    /** The HTTP status (0: no answer, or not sent). */
    status: number;
    /** The research's own sentence (its language: `text`, else `error`) — shown as it is ('' = none). */
    reason: string;
    /** `*.decided`: how it was decided meanwhile (by, device, at, …). */
    decided?: DecidedHow;
    /** `conflict.decided`: the decision made elsewhere in the research's words and its side (also in `decided`). */
    resolution?: string;
    take?: ResearchConflictTake;
    /** `hypothesis.decided`: the variant chosen meanwhile. */
    variant?: string;
    /** `conflict.refused`: why the user's parents cannot be written. */
    reasonCode?: string;
    /** `hypothesis.stays`: the links that stay, and those the change would need to take away. */
    stays?: DecideLinkItem[];
    blocked?: DecideLinkItem[];
    /** `device.computer-only`: the action named. */
    action?: string;
    /** `conflict.changed` (spec 177): the claims the research has now, in its order (none said: not known). */
    claims?: ChangedClaim[];
    /** `busy` of a 503: when to ask again (seconds), when said. */
    retryAfter?: number;
}

export type DecideResult = DecideDone | DecideRefused;

/** How long the research has to write a decision (it commits, maybe after a send's write). */
export const DECIDE_TIMEOUT_MS = 30_000;
/** How long it has for a bulk (a commit each). */
export const DECIDE_BULK_TIMEOUT_MS = 180_000;

const REASON_CODES: readonly string[] = ['parents.moved', 'family.own-ancestor', 'parents.person-gone', 'gone.changed'];

function linkItems(v: unknown): DecideLinkItem[] {
    if (!Array.isArray(v)) return [];
    const ids = (x: unknown): string[] => Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && /^P\d{1,9}$/.test(s)) : [];
    return v.slice(0, 200).flatMap((raw): DecideLinkItem[] => {
        const r = asRecord(raw);
        const kind = typeof r?.kind === 'string' && /^[a-z-]{1,20}$/.test(r.kind) ? r.kind : '';
        const person = researchPersonRef(r?.person);
        if (!r || !kind || !person) return [];
        const persons = ids(r.persons);
        const parents = ids(r.parents);
        const family = typeof r.family === 'string' && /^F\d{1,9}$/.test(r.family) ? r.family : '';
        const code = typeof r.code === 'string' && /^[a-z-]{1,20}$/.test(r.code) ? r.code : '';
        // A move offered (spec 194 U4 V6): only for a child not written for its parents.
        const m = code === 'parents' ? sanitizeWaitingMove(r.move, false) : null;
        const move: DecideLinkMove | null = m ? { from: m.from, to: m.to, fromParents: m.fromParents, toParents: m.toParents } : null;
        return [{
            kind, person, ...(persons.length ? { persons } : {}), ...(family ? { family } : {}),
            ...(parents.length ? { parents } : {}), ...(code ? { code } : {}), ...(move ? { move } : {}),
        }];
    });
}

function decidedHow(kind: DecideKind, v: unknown): DecidedHow | undefined {
    const r = asRecord(v);
    if (!r) return undefined;
    const by: DecidedBy = r.by === 'terminal' || r.by === 'app' || r.by === 'device' || r.by === 'agent' ? r.by : '';
    const dev = asRecord(r.device);
    const devId = typeof dev?.id === 'string' ? cleanText(dev.id, 80) : '';
    const devName = typeof dev?.name === 'string' ? cleanText(dev.name, 80) : '';
    const at = typeof r.at === 'string' && Number.isFinite(Date.parse(r.at)) ? r.at : '';
    const out: DecidedHow = { by, at, ...(devId ? { device: { id: devId, ...(devName ? { name: devName } : {}) } } : {}) };
    if (kind === 'conflict') {
        const resolution = cleanText(r.resolution, 300);
        const take = takeOf(r.take);
        return { ...out, ...(resolution ? { resolution } : {}), ...(take ? { take } : {}) };
    }
    const state = typeof r.state === 'string' && /^[a-z]{1,20}$/.test(r.state) ? r.state : '';
    const variant = variantOf(r.variant);
    const decision = cleanText(r.decision, 300);
    return { ...out, ...(state ? { state } : {}), ...(variant ? { variant } : {}), ...(decision ? { decision } : {}) };
}

/**
 * The research's answer to a decision, typed (`status`: its HTTP status — inside the sealed answer; `body`: its JSON,
 * null when none). `id`: what was asked; a 200 naming another is no decision.
 */
export function decideReply(kind: DecideKind, id: string, status: number, body: unknown, retryAfter?: number): DecideResult {
    const r = asRecord(body) ?? {};
    const code = typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const reason = cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
    const params = asRecord(r.params);
    const refused = (c: DecideErrorCode, extra: Partial<DecideRefused> = {}): DecideRefused => ({ ok: false, code: c, status, reason, ...extra });
    if (status >= 200 && status < 300) {
        const said = r.decided === undefined ? id : decideRef(kind, r.decided);
        if (!asRecord(body) || !said || refKey(said) !== refKey(id)) return refused('unknown');
        const take = kind === 'conflict' ? takeOf(r.take) : undefined;
        const resolution = kind === 'conflict' ? cleanText(r.resolution, 600) : '';
        const claim = kind === 'conflict' && typeof r.claim === 'number' && Number.isInteger(r.claim) && r.claim >= 1 && r.claim <= CLAIMS_MAX ? r.claim : undefined;
        const variant = kind === 'hypothesis' ? variantOf(r.variant) : undefined;
        const state = kind === 'hypothesis' && typeof r.state === 'string' && /^[a-z]{1,20}$/.test(r.state) ? r.state : '';
        const person = researchPersonRef(r.person);
        const child = researchPersonRef(r.child);
        const family = typeof r.family === 'string' && /^F\d{1,9}$/.test(r.family.trim()) ? r.family.trim() : null;
        const wrote = kind === 'hypothesis' && Array.isArray(r.wrote) ? linkItems(r.wrote) : undefined;
        const notWritten = kind === 'hypothesis' && Array.isArray(r.notWritten) ? linkItems(r.notWritten) : undefined;
        return {
            ok: true,
            decided: id,
            ...(take ? { take } : {}),
            ...(resolution ? { resolution } : {}),
            ...(claim !== undefined ? { claim } : {}),
            ...(variant ? { variant } : {}),
            ...(state ? { state } : {}),
            head: isResearchHead(r.head) ?? '',
            parent: isResearchHead(r.parent) ?? '',
            written: cleanText(r.written, 300),
            ...(person ? { person } : {}),
            ...(family ? { family } : {}),
            ...(child ? { child } : {}),
            ...(wrote ? { wrote } : {}),
            ...(notWritten ? { notWritten } : {}),
        };
    }
    // What was deleted here changed in the research since it asked: nothing taken away there.
    if (kind === 'conflict' && code === 'gone.changed') return refused('conflict.refused', { reasonCode: code });
    if (status === 404) {
        // The research says record.none; an older one `<kind>.none`. Without a code: an older bridge without the route.
        return code === 'record.none' || code === `${kind}.none` ? refused(`${kind}.none`) : refused('unknown');
    }
    if (status === 409) {
        // Decided meanwhile: the research's `*.decided` (and `conflict.taken`), a gateway's `*.gone` (spec 094 §2.7).
        if (code === `${kind}.decided` || code === `${kind}.gone` || (kind === 'conflict' && code === 'conflict.taken')) {
            const decided = decidedHow(kind, r.decided);
            const resolution = kind === 'conflict'
                ? decided?.resolution ?? cleanText(typeof r.resolution === 'string' ? r.resolution : params?.resolution, 300) : '';
            const take = kind === 'conflict' ? decided?.take ?? takeOf(r.take ?? params?.take) : undefined;
            const variant = kind === 'hypothesis' ? decided?.variant ?? variantOf(r.variant ?? r.chosen ?? params?.variant) : undefined;
            return refused(`${kind}.decided`, {
                ...(decided ? { decided } : {}),
                ...(resolution ? { resolution } : {}), ...(take ? { take } : {}), ...(variant ? { variant } : {}),
            });
        }
        if (kind === 'conflict' && code === 'conflict.removes') return refused('conflict.removes');
        if (kind === 'conflict' && code === 'conflict.changed') {
            const claims = claimsNow(r.claims);
            return refused('conflict.changed', claims ? { claims } : {});
        }
        if (kind === 'hypothesis' && code === 'hypothesis.stays') {
            return refused('hypothesis.stays', { stays: linkItems(r.stays), blocked: linkItems(r.blocked) });
        }
        return refused('busy');
    }
    if (status === 422 && kind === 'conflict') {
        if (code === 'conflict.no-edit') return refused('conflict.no-edit');
        // spec 177: a conflict made by an edit asked by a claim (the app's data older than the research's) — no edit.
        if (code === 'conflict.by-side') return refused('conflict.no-edit');
        if (code === 'conflict.refused') {
            const rc = typeof r.reasonCode === 'string' && REASON_CODES.includes(r.reasonCode) ? r.reasonCode : '';
            return refused('conflict.refused', rc ? { reasonCode: rc } : {});
        }
    }
    if (status === 400) {
        if (kind === 'hypothesis' && (code === 'hypothesis.no-proposal' || code === 'hypothesis.no-variant')) return refused(code);
        if (code === 'decide.too-many') return refused('decide.too-many');
        if (kind === 'conflict' && code === 'conflict.needs-reasoning') return refused('conflict.needs-reasoning');
        if (code === 'decide.one-by-one') return refused('device.body');
        if (code === 'device.body' || code === 'device.id') return refused('device.body');
    }
    if (status === 403) {
        if (code === 'device.computer-only') {
            const action = typeof r.action === 'string' ? cleanText(r.action, 80) : typeof params?.action === 'string' ? cleanText(params.action, 80) : '';
            return refused('device.computer-only', action ? { action } : {});
        }
        if (code === 'decide.link') return refused('decide.link');
    }
    if (status === 401 && code === 'device.unpaired') return refused('unpaired');
    if (status === 423) return refused('locked');
    if (status === 503) return refused('busy', retryAfter !== undefined ? { retryAfter } : {});
    return refused('unknown');
}

/** A claim as the research has it now (409 conflict.changed): its words, its source's research id (S…), retracted. */
export interface ChangedClaim { value: string; source?: string; retracted?: true }

/**
 * The claims of a conflict of the sources as the research has them now (409 conflict.changed): `{value, source?,
 * retracted?}` each — the source only one of the file (S…), retracted its source deleted in the research. Null: none
 * said or not one of them readable (the card then keeps what it shows).
 */
function claimsNow(v: unknown): ChangedClaim[] | null {
    if (!Array.isArray(v) || v.length < 1 || v.length > CLAIMS_MAX) return null;
    const out: ChangedClaim[] = [];
    for (const item of v) {
        const r = asRecord(item);
        const value = r && typeof r.value === 'string' ? cleanText(r.value, 600) : '';
        if (!r || !value) return null;
        const source = typeof r.source === 'string' && /^S\d{1,9}$/.test(r.source.trim()) ? r.source.trim() : '';
        out.push({ value, ...(source ? { source } : {}), ...(source && r.retracted === true ? { retracted: true as const } : {}) });
    }
    return out;
}

/** One result of a bulk decision: what it was about and its answer (the same as one decided alone). */
export interface DecideBulkEntry {
    kind: DecideKind;
    id: string;
    result: DecideResult;
}

/** A bulk decision answered (200): each item's result in the order sent; the head and parent of the last commit. */
export interface DecideBulkDone {
    ok: true;
    results: DecideBulkEntry[];
    /** How many were decided and refused, as counted here from the results. */
    decided: number;
    refused: number;
    head: string;
    parent: string;
}

export type DecideBulkResult = DecideBulkDone | DecideRefused;

/**
 * The answer to a bulk decision, typed per item: an item the research names that was not asked goes; an item asked
 * that the answer does not name is `unknown` (never taken for decided). A whole refusal (400, 403, 503…) as one.
 */
export function decideBulkReply(items: readonly Pick<DecideBulkItem, 'kind' | 'id'>[], status: number, body: unknown): DecideBulkResult {
    const r = asRecord(body);
    if (status < 200 || status >= 300 || !r || !Array.isArray(r.results)) {
        // A refusal of the whole: its code read as a conflict's (none of the per-record codes apply).
        const whole = decideReply('conflict', '', status === 200 ? 0 : status, body);
        return whole.ok ? { ok: false, code: 'unknown', status, reason: '' } : { ...whole, status };
    }
    const head = isResearchHead(r.head) ?? '';
    const parent = isResearchHead(r.parent) ?? '';
    const said = new Map<string, Record<string, unknown>>();
    for (const raw of r.results.slice(0, DECIDE_BULK_MAX * 2)) {
        const x = asRecord(raw);
        if (x && typeof x.id === 'string' && !said.has(refKey(x.id))) said.set(refKey(x.id), x);
    }
    const results: DecideBulkEntry[] = items.map(({ kind, id }) => {
        const x = said.get(refKey(id));
        if (!x) return { kind, id, result: { ok: false, code: 'unknown', status: 0, reason: '' } };
        if (x.ok === true) {
            const { ok: _ok, id: _id, ...rest } = x;
            void _ok; void _id;
            const one = decideReply(kind, id, 200, { decided: id, ...rest });
            // Each carries the bulk's head (the last commit's).
            return { kind, id, result: one.ok ? { ...one, head: one.head || head, parent: one.parent || parent } : one };
        }
        const st = typeof x.status === 'number' && Number.isInteger(x.status) ? x.status : 0;
        const one = decideReply(kind, id, st, x);
        return { kind, id, result: one.ok ? { ok: false, code: 'unknown', status: st, reason: '' } : one };
    });
    const decided = results.filter(e => e.result.ok).length;
    return { ok: true, results, decided, refused: results.length - decided, head, parent };
}

// ==================== THE REQUESTS ====================

/** Decisions on their way, one per target and id: a second ask while it runs gets the same answer. */
const inFlight = new Map<string, Promise<DecideResult>>();

const targetKey = (t: DecideTarget): string => t.mode === 'here' ? `here|${t.base}|${t.researchId}` : `device|${t.base}`;

function retryAfterOf(v: unknown): number | undefined {
    const n = typeof v === 'string' ? Number(v.trim()) : typeof v === 'number' ? v : NaN;
    return Number.isFinite(n) && n >= 0 && n <= 3600 ? Math.round(n) : undefined;
}

type Sent = { ok: true; status: number; json: unknown; retryAfter?: number } | DecideRefused;

/** A request through a device's gateway (its own origin: the device's fetch tunnels it). */
async function deviceSend(base: string, path: string, payload: unknown, timeoutMs: number): Promise<Sent> {
    if (typeof fetch !== 'function') return { ok: false, code: 'network', status: 0, reason: '' };
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
        const res = await fetch(withAppVersion(`${base}/${path}`), {
            method: 'POST',
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            body: JSON.stringify(payload),
            ...(ctl ? { signal: ctl.signal } : {}),
        });
        let json: unknown = null;
        try { json = await res.json(); } catch { /* no JSON: the status alone */ }
        const retryAfter = retryAfterOf(res.headers?.get?.('Retry-After'));
        return { ok: true, status: res.status, json, ...(retryAfter !== undefined ? { retryAfter } : {}) };
    } catch {
        return { ok: false, code: 'network', status: 0, reason: '' };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** A request sealed as the app paired here (device/x); the tunnel's own refusals typed. */
async function hereSend(base: string, researchId: string, path: string, payload: unknown, timeoutMs: number): Promise<Sent> {
    const r = await hereTunnel(base, researchId, { m: 'POST', p: path, b: payload }, { timeoutMs });
    if (r.ok) return { ok: true, status: r.status, json: r.json };
    const code: DecideErrorCode = r.code === 'unpaired' ? 'unpaired' : r.code === 'replay' ? 'replay' : r.code === 'network' ? 'network'
        : r.code === 'large' ? 'device.body' : 'unknown';
    return { ok: false, code, status: r.status, reason: '' };
}

function send(target: DecideTarget, path: string, payload: unknown, timeoutMs: number): Promise<Sent> {
    return target.mode === 'here'
        ? hereSend(target.base, target.researchId, path, payload, timeoutMs)
        : deviceSend(target.base, path, payload, timeoutMs);
}

function targetOk(target: DecideTarget | null | undefined): target is DecideTarget {
    if (!target || typeof target.base !== 'string' || !target.base) return false;
    if (target.mode === 'here') return typeof target.researchId === 'string' && target.researchId.length > 0;
    return target.mode === 'device';
}

/**
 * Decide a conflict or a hypothesis (`target`: sealed as the app paired here, or a device's gateway) and type the
 * answer. Never throws: no answer is `network`; no target, a wrong id or body: `invalid`, nothing sent.
 */
export function postDecide<K extends DecideKind>(target: DecideTarget | null | undefined, kind: K, id: string, body: DecideBody<K>,
    opts: { timeoutMs?: number } = {}): Promise<DecideResult> {
    const ref = decideRef(kind, id);
    const payload = decideRequestBody(kind, body);
    if (!targetOk(target) || !ref || ref !== id || !payload) return Promise.resolve({ ok: false, code: 'invalid', status: 0, reason: '' });
    const key = `${targetKey(target)}|${kind}|${ref}`;
    const running = inFlight.get(key);
    if (running) return running;
    const job = (async (): Promise<DecideResult> => {
        const sent = await send(target, `device/${kind}/${encodeURIComponent(ref)}`, payload, opts.timeoutMs ?? DECIDE_TIMEOUT_MS);
        if (!sent.ok) return sent;
        return decideReply(kind, ref, sent.status, sent.json, sent.retryAfter);
    })();
    inFlight.set(key, job);
    void job.finally(() => inFlight.delete(key));
    return job;
}

/** A refusal that stops the rest of several decided one by one (the research's bulk stops at a busy one alike). */
function stopsTheRest(r: DecideResult): boolean {
    return !r.ok && (r.code === 'network' || r.code === 'unpaired' || r.code === 'locked' || (r.code === 'busy' && r.status === 503));
}

/**
 * Several decided one by one (a device whose gateway takes no bulk): the bulk's note the reason of each that gives
 * none (not of one left open nor of the agent's proposal taken — as the research's bulk), answered as a bulk: each
 * item's result, the head and parent of the last written; the research busy, locked, unreachable or the pairing
 * gone: the rest not sent, each with that answer.
 */
async function decideOneByOne(target: DecideTarget, items: readonly DecideBulkItem[], note: string, timeoutMs: number): Promise<DecideBulkDone> {
    const results: DecideBulkEntry[] = [];
    let stop: DecideRefused | null = null;
    let head = '';
    let parent = '';
    for (const it of items) {
        if (stop) {
            results.push({ kind: it.kind, id: it.id, result: { ...stop } });
            continue;
        }
        const b = it.body as unknown as Record<string, unknown>;
        const reasonKey = it.kind === 'conflict' ? 'reasoning' : 'decision';
        const body = note && b[reasonKey] === undefined && b.keepOpen === undefined && b.proposed === undefined ? { ...b, [reasonKey]: note } : b;
        const result = await postDecide(target, it.kind, it.id, body as unknown as DecideBody<typeof it.kind>, { timeoutMs });
        results.push({ kind: it.kind, id: it.id, result });
        if (result.ok && result.head) {
            head = result.head;
            parent = result.parent;
        }
        if (stopsTheRest(result)) stop = result as DecideRefused;
    }
    const decided = results.filter(e => e.result.ok).length;
    return { ok: true, results, decided, refused: results.length - decided, head, parent };
}

/**
 * Decide several at once (device/decide; at most DECIDE_BULK_MAX, `note` the reason of each that gives none) and type
 * the answer per item; a device whose gateway takes no bulk: one by one, answered the same. Never throws; more than
 * 50, none, or one the research does not take: `invalid` (more than 50: `decide.too-many`), nothing sent.
 */
export async function postDecideBulk(target: DecideTarget | null | undefined, items: readonly DecideBulkItem[], note?: string,
    opts: { timeoutMs?: number } = {}): Promise<DecideBulkResult> {
    if (items.length > DECIDE_BULK_MAX) return { ok: false, code: 'decide.too-many', status: 0, reason: '' };
    const payload = decideBulkBody(items, note);
    if (!targetOk(target) || !payload) return { ok: false, code: 'invalid', status: 0, reason: '' };
    if (target.mode === 'device' && target.bulk !== true) {
        return decideOneByOne(target, items, typeof payload.note === 'string' ? payload.note : '', opts.timeoutMs ?? DECIDE_TIMEOUT_MS);
    }
    const sent = await send(target, 'device/decide', payload, opts.timeoutMs ?? DECIDE_BULK_TIMEOUT_MS);
    if (!sent.ok) return sent;
    return decideBulkReply(items, sent.status, sent.json);
}

// ==================== A CHILD MOVED AFTER A HYPOTHESIS (spec 194 U4 V6) ====================

/**
 * What a move asks: the person, the family they are a child of now and the one the version says; move or keep.
 * A child an agent's decision moved itself (spec 194 K5.1, `W-MV-…`): `from`/`to` as its item says them, `undo`
 * (back to `from`) or `keep` (the item only hidden).
 */
export interface HypothesisMoveBody {
    person: string;
    from: string;
    to: string;
    do: 'move' | 'keep' | 'undo';
}

/** The research moved the child (`moved`, with its commit), moved them back (`undone`) or kept them where they are (`kept`). */
export interface HypothesisMoveDone {
    ok: true;
    done: 'moved' | 'kept' | 'undone';
    head: string;
    parent: string;
    /** moved: what was written (a child of its new family), as the research says it. */
    written?: DecideLinkItem[];
}

export type HypothesisMoveResult = HypothesisMoveDone | DecideRefused;

/** The research's answer to a move, typed (`status` inside the sealed answer, `body` its JSON). */
export function hypothesisMoveReply(id: string, how: HypothesisMoveBody['do'], status: number, body: unknown, retryAfter?: number): HypothesisMoveResult {
    const r = asRecord(body) ?? {};
    const code = typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const reason = cleanText(typeof r.text === 'string' && r.text ? r.text : r.error, 400);
    const refused = (c: DecideErrorCode, extra: Partial<DecideRefused> = {}): DecideRefused => ({ ok: false, code: c, status, reason, ...extra });
    if (status >= 200 && status < 300) {
        if (!asRecord(body) || r.ok !== true) return refused('unknown');
        const written = Array.isArray(r.written) ? linkItems(r.written) : [];
        return {
            ok: true, done: how === 'keep' ? 'kept' : how === 'undo' ? 'undone' : 'moved',
            head: isResearchHead(r.head) ?? '', parent: isResearchHead(r.parent) ?? '',
            ...(written.length ? { written } : {}),
        };
    }
    if (status === 400 && code === 'move.body') return refused('move.body');
    if (status === 404 && code === 'move.none') return refused('move.none');
    if (status === 404 && (code === 'record.none' || code === 'hypothesis.none')) return refused('record.none');
    if (status === 409 && code === 'move.changed') return refused('move.changed');
    if (status === 422 && code === 'move.refused') {
        const params = asRecord(r.params);
        const said = typeof r.reasonCode === 'string' ? r.reasonCode : typeof params?.reasonCode === 'string' ? params.reasonCode : '';
        return refused('move.refused', REASON_CODES.includes(said) ? { reasonCode: said } : {});
    }
    // Decided otherwise or opened again meanwhile: as a decision's (how it was decided, its version).
    if (status === 409 && (code === 'hypothesis.decided' || code === 'hypothesis.gone')) return decideReply('hypothesis', id, status, body, retryAfter) as DecideRefused;
    const other = decideReply('hypothesis', id, status, body, retryAfter);
    return other.ok ? refused('unknown') : other;
}

/** Moves on their way, one per target, hypothesis and person: a second ask while it runs gets the same answer. */
const movesInFlight = new Map<string, Promise<HypothesisMoveResult>>();

/**
 * Move a child after a hypothesis decided, or keep them where they are (`device/hypothesis/<H>/move`, sealed as the
 * app paired here, or through a device's gateway: the same path as the decision). Never throws: no answer is
 * `network`; no target, a wrong id or body: `invalid`, nothing sent.
 */
export function postHypothesisMove(target: DecideTarget | null | undefined, id: string, body: HypothesisMoveBody,
    opts: { timeoutMs?: number } = {}): Promise<HypothesisMoveResult> {
    const ref = researchHypothesisRef(id);
    const person = researchPersonRef(body?.person);
    const fam = (v: unknown): string | null => typeof v === 'string' && /^F\d{1,9}$/.test(v) ? v : null;
    const from = fam(body?.from);
    const to = fam(body?.to);
    const how = body?.do === 'move' || body?.do === 'keep' || body?.do === 'undo' ? body.do : null;
    if (!targetOk(target) || !ref || ref !== id || !person || !from || !to || from === to || !how) {
        return Promise.resolve({ ok: false, code: 'invalid', status: 0, reason: '' });
    }
    const key = `${targetKey(target)}|move|${ref}|${person}`;
    const running = movesInFlight.get(key);
    if (running) return running;
    const job = (async (): Promise<HypothesisMoveResult> => {
        const sent = await send(target, `device/hypothesis/${encodeURIComponent(ref)}/move`, { person, from, to, do: how }, opts.timeoutMs ?? DECIDE_TIMEOUT_MS);
        if (!sent.ok) return sent;
        return hypothesisMoveReply(ref, how, sent.status, sent.json, sent.retryAfter);
    })();
    movesInFlight.set(key, job);
    void job.finally(() => movesInFlight.delete(key));
    return job;
}
