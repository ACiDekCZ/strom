/**
 * The second reader of the scans (spec 193): the research's setting (`/status.work.secondReader`, feature
 * `settings.secondReader`, written with `POST <token>/settings/second-reader`) and who read an image of a
 * source (`GET <token>/readers`, feature `readings.who`).
 *
 * Data only: the group in Research for this tree, the source's viewer and the materials' viewer build on it
 * (their sentences: second-reader-text.ts). Everything from the bridge is untrusted: checked and capped here,
 * on the shape of the readers' offer (read-choices.ts). Who read an image lives only in the page's memory:
 * it never goes into the tree, its file or anything made from it.
 */

import { cleanText } from './research-link.js';
import {
    agentId, effortId, modelId, readerWithAgent, sanitizeChoiceAgents, sanitizeReadChoices,
    type ReadChoiceAgent, type ReadChoices, type ReaderChoice,
} from './read-choices.js';

/** `/status.features`: the second reader in `work.secondReader` and its write (`POST settings/second-reader`). */
export const SECOND_READER_FEATURE = 'settings.secondReader';
/** `/status.features`: who read an image (`GET readers?source=` / `?media=`). */
export const READINGS_WHO_FEATURE = 'readings.who';

export const SECOND_MODES = ['off', 'smart', 'always'] as const;
/** When an image is read a second time: never, when the first reading is uncertain, always. */
export type SecondMode = typeof SECOND_MODES[number];

/** `/status.work.secondReader`, checked. */
export interface SecondReader {
    mode: SecondMode;
    /** The images of verification tasks: as `mode`, or always; absent: the research does not say (no switch). */
    verify?: 'mode' | 'always';
    /** The second reader; absent: none chosen yet. Kept while `mode` is off. */
    reader?: ReaderChoice;
    /** What the research's agent reads with (the first reader). */
    first?: ReaderChoice;
    /** Where the value comes from: this computer's, or this tree's own. */
    from: 'computer' | 'tree';
    /** Why the second reader cannot read now (`limit`, `auth`, `missing`, `cli`, `sandbox`); only while it is on. */
    held?: { why: string; resets: string };
    /** The agents offered, when `accepts.read.choices` does not say them. */
    agents?: ReadChoiceAgent[];
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

const code = (v: unknown): string => (typeof v === 'string' && /^[a-z][a-z0-9.-]{0,40}$/.test(v) ? v : '');

const isoTime = (v: unknown): string => {
    const t = cleanText(v, 40);
    return t && Number.isFinite(Date.parse(t)) ? t : '';
};

function readerOf(v: unknown): ReaderChoice | null {
    const r = asRecord(v);
    const agent = r ? agentId(r.agent) : '';
    return r && agent ? { agent, model: modelId(r.model) ?? '', effort: effortId(r.effort) ?? '' } : null;
}

/** `work.secondReader`, or null when it is not one. A mode not known here reads as off. Untrusted. */
export function sanitizeSecondReader(value: unknown): SecondReader | null {
    const r = asRecord(value);
    if (!r || typeof r.mode !== 'string') return null;
    const mode = (SECOND_MODES as readonly string[]).includes(r.mode) ? r.mode as SecondMode : 'off';
    const reader = readerOf(r.reader);
    const first = readerOf(r.first);
    const h = asRecord(r.held);
    const why = h ? code(h.why) : '';
    const agents = sanitizeChoiceAgents(r.agents, true);
    return {
        mode,
        ...(r.verify === 'mode' || r.verify === 'always' ? { verify: r.verify } : {}),
        ...(reader ? { reader } : {}),
        ...(first ? { first } : {}),
        from: r.from === 'tree' ? 'tree' : 'computer',
        ...(why ? { held: { why, resets: isoTime(h!.resets) } } : {}),
        ...(agents ? { agents } : {}),
    };
}

/** The parts of a bridge's status the offer is made of. */
export interface SecondReaderStatus {
    accepts?: { read?: { choices?: ReadChoices } | null } | null;
    work?: { secondReader?: SecondReader } | null;
}

/**
 * The agents a second reader may be chosen from: the readers' offer (`accepts.read.choices`), else the one the
 * setting itself carries. An agent not on this computer (`missing`) is left out, but the chosen one stays.
 * Null: no offer.
 */
export function secondReaderChoices(status: SecondReaderStatus | null | undefined): ReadChoices | null {
    const sr = status?.work?.secondReader;
    const offer = status?.accepts?.read?.choices
        ?? (sr?.agents?.length ? sanitizeReadChoices({ agents: sr.agents, ...(sr.first ? { default: [sr.first] } : {}) }, true)
            ?? sanitizeReadChoices({ agents: sr.agents }, true) : null);
    if (!offer) return null;
    const agents = offer.agents.filter(a => a.why !== 'missing' || a.id === sr?.reader?.agent);
    return agents.length ? { agents, default: offer.default } : null;
}

/** What the second reader reads with once `agent` is chosen: the offer's own for the blind reader, else that agent's default. */
export function secondReaderDefault(choices: ReadChoices, agent: string): ReaderChoice | null {
    const blind = choices.default[1];
    return blind.agent === agent ? { ...blind } : readerWithAgent(choices, agent);
}

/** The second reader is the first one's agent and model (allowed; a quiet note says another finds more). */
export function secondReaderSame(sr: Pick<SecondReader, 'reader' | 'first'>): boolean {
    return !!sr.reader && !!sr.first && sr.reader.agent === sr.first.agent && sr.reader.model === sr.first.model;
}

/** A change of the setting: only what changes; `for` where it holds. */
export interface SecondReaderChange {
    mode?: SecondMode;
    verify?: 'mode' | 'always';
    agent?: string;
    model?: string;
    effort?: string;
    /** Left out only with `mode: off` alone (a paired phone: turns off what holds here). */
    for?: 'all' | 'tree';
}

/** The body of `POST settings/second-reader`, or null when it would not be one (nothing is sent then). */
export function secondReaderBody(c: SecondReaderChange): Record<string, string> | null {
    const out: Record<string, string> = {};
    if (c.mode !== undefined) {
        if (!SECOND_MODES.includes(c.mode)) return null;
        out.mode = c.mode;
    }
    if (c.verify !== undefined) {
        if (c.verify !== 'mode' && c.verify !== 'always') return null;
        out.verify = c.verify;
    }
    if (c.agent !== undefined) {
        if (!agentId(c.agent)) return null;
        out.agent = c.agent;
    }
    if (c.model !== undefined) {
        if (modelId(c.model) === null) return null;
        out.model = c.model;
    }
    if (c.effort !== undefined) {
        if (effortId(c.effort) === null) return null;
        out.effort = c.effort;
    }
    const n = Object.keys(out).length;
    if (!n) return null;
    if (c.for === undefined) return n === 1 && out.mode === 'off' ? out : null;
    if (c.for !== 'all' && c.for !== 'tree') return null;
    return { ...out, for: c.for };
}

// ==================== WHO READ AN IMAGE ====================

/** One reading of an image. What the research does not say is not here (never guessed). */
export interface ImageReading {
    /** ISO time, or only a day (an older reading); ''. */
    at: string;
    kind: 'first' | 'blind';
    /** Absent: a reader not known. */
    agent?: string;
    name?: string;
    /** '' = the agent's own model; absent: not given. */
    model?: string;
    /** What the agent itself said it ran on. */
    modelName?: string;
    effort?: string;
}

export type SecondState = 'agrees' | 'differs' | 'clear' | 'skipped';
const SECOND_STATES: readonly SecondState[] = ['agrees', 'differs', 'clear', 'skipped'];

/** An image and who read it. */
export interface ReadersImage {
    media: string;
    /** "image 118" in the research's language, a file's name, or the image's id. */
    label: string;
    /** From the oldest. */
    readings: ImageReading[];
    /** How the second reading ended; absent: none was expected. */
    second?: { state: SecondState; why: string };
    /** The marks of the excerpts cut from this image (`exc.clip`), when the research says them. */
    clips?: string[];
}

/** The answer of `GET readers`. */
export interface ReadersAnswer {
    images: ReadersImage[];
    /** Only the images the source cites are here: it has more (over 200). */
    more: boolean;
}

/** Most images and readings of one kept (the research says at most 200 images). */
const MAX_IMAGES = 500;
const MAX_READINGS = 50;

function readingOf(v: unknown): ImageReading | null {
    const r = asRecord(v);
    if (!r || (r.kind !== 'first' && r.kind !== 'blind')) return null;
    const out: ImageReading = { at: isoTime(r.at), kind: r.kind };
    const agent = agentId(r.agent);
    if (!agent) return out;
    const model = modelId(r.model);
    const effort = effortId(r.effort);
    const modelName = cleanText(r.modelName, 60);
    return {
        ...out, agent, name: cleanText(r.name, 60) || agent,
        ...(model !== null ? { model } : {}), ...(modelName ? { modelName } : {}), ...(effort !== null ? { effort } : {}),
    };
}

/** `GET readers`, or null when it is not one. Untrusted. */
export function sanitizeReaders(value: unknown): ReadersAnswer | null {
    const r = asRecord(value);
    if (!r || !Array.isArray(r.images)) return null;
    const images: ReadersImage[] = [];
    const seen = new Set<string>();
    for (const item of r.images.slice(0, MAX_IMAGES)) {
        const i = asRecord(item);
        const media = i && typeof i.media === 'string' && /^M\d{1,9}$/.test(i.media) ? i.media : '';
        if (!i || !media || seen.has(media)) continue;
        seen.add(media);
        const s = asRecord(i.second);
        const state = SECOND_STATES.find(x => x === s?.state);
        const clips = Array.isArray(i.clips)
            ? i.clips.slice(0, 200).filter((c): c is string => typeof c === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(c)) : [];
        images.push({
            media,
            label: cleanText(i.label, 120) || media,
            readings: (Array.isArray(i.readings) ? i.readings.slice(-MAX_READINGS) : []).map(readingOf).filter((x): x is ImageReading => !!x),
            ...(state ? { second: { state, why: state === 'skipped' ? code(s!.why) : '' } } : {}),
            ...(clips.length ? { clips } : {}),
        });
    }
    return { images, more: r.more === true };
}

/** The readings an image's sentence names: the last first one and the last independent one. */
export function readersOfImage(image: Pick<ReadersImage, 'readings'>): { first?: ImageReading; blind?: ImageReading } {
    const last = (kind: ImageReading['kind']): ImageReading | undefined => image.readings.filter(r => r.kind === kind).pop();
    const first = last('first');
    const blind = last('blind');
    return { ...(first ? { first } : {}), ...(blind ? { blind } : {}) };
}

/** How many images there are and how many were read independently too. */
export function readersCount(images: readonly ReadersImage[]): { images: number; both: number } {
    return { images: images.length, both: images.filter(i => { const r = readersOfImage(i); return !!r.first && !!r.blind; }).length };
}

/** The image's number out of its label ("image 118" → "118"), or '' (a file's name, an id). */
export function imageNumber(label: string): string {
    return /^\p{L}+\.?\s+(\d{1,6}[a-z]?)$/u.exec(label.trim())?.[1] ?? '';
}

/** What of an excerpt says which image it is from. */
export interface ExcerptOfImage {
    clip?: string;
    caption?: string;
}

/** Whether a caption names the image by its whole label ("Register, image 118" of "image 118", not of "image 11"). */
function captionNames(caption: string, label: string): boolean {
    if (!imageNumber(label)) return false;
    const text = caption.toLowerCase();
    const at = text.indexOf(label.trim().toLowerCase());
    if (at < 0) return false;
    const after = text.charAt(at + label.trim().length);
    const before = at > 0 ? text.charAt(at - 1) : '';
    return !/[\p{L}\d]/u.test(after) && !/[\p{L}\d]/u.test(before);
}

/**
 * The image each excerpt is from, by the excerpt's place in the list (null: not known, never guessed): by the
 * marks the research says (`clips`), the only image of the source, else the one image the excerpt's caption
 * names by its label.
 */
export function excerptImages(images: readonly ReadersImage[], excerpts: readonly ExcerptOfImage[], more = false): (ReadersImage | null)[] {
    return excerpts.map(e => {
        const said = e.clip ? images.find(i => i.clips?.includes(e.clip!)) : undefined;
        if (said) return said;
        if (images.length === 1 && !more) return images[0];
        const named = e.caption ? images.filter(i => captionNames(e.caption!, i.label)) : [];
        return named.length === 1 ? named[0] : null;
    });
}
