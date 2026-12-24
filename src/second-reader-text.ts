/**
 * The sentences of who read an image (spec 193 §4, §5): the line under a source's transcript and its details,
 * the line under an excerpt, the summary of a source with several images, the field in the materials' viewer.
 * Only what the research said: a model it did not name is left out, a reader not known is said so.
 */

import { strings, getCurrentLanguage } from './strings.js';
import { choiceThoroughText, choiceWhyText } from './choice-text.js';
import type { ReadChoices } from './read-choices.js';
import {
    imageNumber, readersCount, readersOfImage,
    type ImageReading, type ReadersImage,
} from './second-reader.js';

/** A day as a person reads it (the app's long date). */
export type DayText = (at: Date, lang: string) => string;

/** The model as a person reads it: what the agent said it ran on, else its name in the offer; '' not known. */
function modelText(r: ImageReading, choices: ReadChoices | null): string {
    if (r.modelName) return r.modelName;
    if (!r.model) return '';
    return choices?.agents.find(a => a.id === r.agent)?.models.find(m => m.id === r.model)?.name ?? '';
}

/** "Claude Code (Opus, higher)"; `model` false: without it; `short`: the name alone. */
function readerText(r: ImageReading, choices: ReadChoices | null, o: { model: boolean; short: boolean }): string {
    if (!r.agent) return strings.read.whoUnknown;
    const name = r.name || r.agent;
    if (o.short) return name;
    const parts = [o.model ? modelText(r, choices) : '', r.effort ? choiceThoroughText(r.effort) : ''].filter(Boolean);
    return parts.length ? `${name} (${parts.join(', ')})` : name;
}

/** A reading's day as a person reads it; '' not given. A day alone is that day everywhere (not the evening before, west of Greenwich). */
function readingDay(r: ImageReading, day: DayText): string {
    const at = /^\d{4}-\d{2}-\d{2}$/.test(r.at) ? new Date(`${r.at}T12:00:00`) : r.at ? new Date(r.at) : null;
    return at ? day(at, getCurrentLanguage()) : '';
}

/**
 * Of a research that says nothing of agents (`o.when`: an archive): that the image was read and when, "read on
 * 20 Dec 2026"; null when a reader is given or nobody read it (then as elsewhere).
 */
function readWhen(image: Pick<ReadersImage, 'readings'>, when: DayText | undefined): string | null {
    const { first, blind } = readersOfImage(image);
    const one = first ?? blind;
    if (!when || !one || first?.agent || blind?.agent) return null;
    return first && blind ? strings.read.whenBoth(readingDay(first, when), readingDay(blind, when)) : strings.read.whenOne(readingDay(one, when));
}

/** Why the extra check did not run ("the agent's limit", "sign-in expired"). */
function skippedWhy(why: string): string {
    const t = strings.read;
    return why === 'limit' ? t.whoLimit : why === 'model' ? t.whoModelRefused : choiceWhyText(why, '');
}

/** How the second reading ended, as a sentence ('' none said); `short`: without what followed. */
export function readersResult(image: Pick<ReadersImage, 'second'>, o: { short?: boolean } = {}): string {
    const t = strings.read;
    const s = image.second;
    if (!s) return '';
    if (s.state === 'agrees') return t.whoAgree;
    if (s.state === 'differs') return o.short ? t.whoDifferShort : t.whoDiffer;
    if (s.state === 'clear') return t.whoClear;
    return t.whoSkipped(skippedWhy(s.why));
}

/** "Claude Code (Opus, higher), independently Codex (higher)" without "Read by"; '' nobody read it. `when`: an archive, the days alone. */
export function readersNames(image: Pick<ReadersImage, 'readings'>, choices: ReadChoices | null,
    o: { short?: boolean; when?: DayText } = {}): string {
    const { first, blind } = readersOfImage(image);
    const short = !!o.short;
    const one = first ?? blind;
    if (!one) return '';
    if (o.when && !first?.agent && !blind?.agent) {
        const day = (r: ImageReading): string => readingDay(r, o.when!) || strings.read.whenNoDate;
        return first && blind ? strings.read.whoPair(day(first), day(blind)) : day(one);
    }
    const a = readerText(one, choices, { model: true, short });
    return first && blind ? strings.read.whoPair(a, readerText(blind, choices, { model: false, short })) : a;
}

/**
 * "Read by Claude Code (Opus, higher), independently by Codex (higher) · The readings agree."; '' nobody read
 * it. `short` (a phone): the names alone; `shortResult` (under an excerpt): the result without what followed;
 * `when` (an archive): "Read on 20 Dec 2026".
 */
export function readersSentence(image: Pick<ReadersImage, 'readings' | 'second'>, choices: ReadChoices | null,
    o: { short?: boolean; shortResult?: boolean; when?: DayText } = {}): string {
    const t = strings.read;
    const { first, blind } = readersOfImage(image);
    const one = first ?? blind;
    if (!one) return '';
    const short = !!o.short;
    const a = readerText(one, choices, { model: true, short });
    const when = readWhen(image, o.when);
    const read = when !== null ? when.charAt(0).toLocaleUpperCase() + when.slice(1)
        : first && blind ? t.whoBoth(a, readerText(blind, choices, { model: false, short })) : t.whoOne(a);
    const result = readersResult(image, { short: short || !!o.shortResult });
    return result ? `${read} · ${result}` : read;
}

/** "Image 118" (the label's own word is the research's, so its number alone is taken). */
export function imageText(label: string): string {
    return strings.read.whoImage(imageNumber(label) || label);
}

/** One reading in the details: "20 Dec 2026 · first reading · Claude Code · Opus 5.5 · higher"; `archive`: no word of a reader not given. */
export function readingLine(r: ImageReading, choices: ReadChoices | null, day: DayText, archive = false): string {
    const t = strings.read;
    const parts = [readingDay(r, day), r.kind === 'blind' ? t.whoBlind : t.whoFirst];
    if (!r.agent) parts.push(archive ? '' : t.whoNoReader);
    else {
        parts.push(r.name || r.agent);
        if (r.modelName || r.model) parts.push(modelText(r, choices) || r.model!);
        else if (r.model === '') parts.push(t.whoOwnModel);
        if (r.effort) parts.push(choiceThoroughText(r.effort));
    }
    return parts.filter(Boolean).join(' · ');
}

/** What of an image follows its name in the source's list: "Claude Code, independently Codex · differ"; `when` (an archive): "read on 20 Dec 2026". */
export function imageLine(image: ReadersImage, when?: DayText): string {
    const t = strings.read;
    const names = readWhen(image, when) ?? readersNames(image, null, { short: true });
    if (!names) return t.whoNone;
    const s = image.second?.state;
    const word = s === 'agrees' ? t.whoWordAgree : s === 'differs' ? t.whoWordDiffer : s === 'clear' ? t.whoWordClear : s === 'skipped' ? t.whoWordSkipped : '';
    return word ? `${names} · ${word}` : names;
}

/** "24 images, 6 also read independently". */
export function readersSummary(images: readonly ReadersImage[]): string {
    const n = readersCount(images);
    return strings.read.whoSummary(n.images, n.both);
}
