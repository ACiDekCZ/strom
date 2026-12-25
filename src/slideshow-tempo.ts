/**
 * How long the slideshow stays at each stop (spec 056 §3) and how long the
 * whole show takes. The one place with its times: the show, the dialog's
 * estimate and the e2e specs read them from here.
 */

export type SlideshowPace = 'slow' | 'medium' | 'fast';

/** Times in milliseconds. */
export const SLIDESHOW_TEMPO = {
    fadeOutMs: 400, fadeInMs: 800, flightMs: 800, flightMaxMs: 3000, reducedMs: 150,
    introMs: 5000, controlsIdleMs: 3000, extraAtMs: 4000, quietTailMs: 2000, faceNamesAtMs: 3000,
    baseMs: 5000, occupationMs: 700, partnerMs: 900, storyMsPerWord: 300, storyMaxMs: 4500, extraMs: 1500,
    livingMs: 4000, nameOnlyMs: 4000, maxMs: 12000,
    photoMs: { slow: 15000, medium: 8000, fast: 5000 }, paceFactor: { slow: 1.5, medium: 1, fast: 0.7 },
} as const;

/** What of a stop decides its time: the fields of PersonStop, HouseStop and PhotoStop that are read for it. */
export type TimedStop =
    | {
        kind: 'person'; living?: boolean; birth?: unknown; death?: unknown; occupation?: string;
        partner?: unknown; children?: number; ageAtDeath?: unknown; story?: string; extra?: unknown;
    }
    | { kind: 'house'; families?: readonly unknown[]; period?: unknown; picture?: unknown; bornHere?: readonly string[]; story?: string }
    | { kind: 'photo' };

function storyMs(story: string | undefined): number {
    const words = story?.trim().split(/\s+/).filter(Boolean).length ?? 0;
    return Math.min(words * SLIDESHOW_TEMPO.storyMsPerWord, SLIDESHOW_TEMPO.storyMaxMs);
}

/** How long the stop stands (ms), its fades not counted. */
export function stopDuration(stop: TimedStop, pace: SlideshowPace): number {
    const T = SLIDESHOW_TEMPO;
    if (stop.kind === 'photo') return T.photoMs[pace];
    let ms: number;
    if (stop.kind === 'person') {
        const told = !!(stop.birth || stop.death || stop.occupation || stop.partner || stop.children || stop.ageAtDeath || stop.story || stop.extra);
        if (!told) ms = stop.living ? T.livingMs : T.nameOnlyMs;
        else {
            ms = T.baseMs + storyMs(stop.story) + (stop.extra ? T.extraMs : 0);
            // The sentence made of the facts stands only where no story does.
            if (!stop.story) ms += (stop.occupation ? T.occupationMs : 0) + (stop.partner || stop.children ? T.partnerMs : 0);
        }
    } else {
        const families = stop.families?.length ?? 0;
        const extra = !!stop.story || !!stop.bornHere?.length;
        if (!families && !stop.period && !stop.picture && !extra) ms = T.nameOnlyMs;
        else ms = T.baseMs + families * T.occupationMs + storyMs(stop.story) + (stop.picture || extra ? T.extraMs : 0);
    }
    return Math.round(Math.min(ms, T.maxMs) * T.paceFactor[pace]);
}

/** How long a stop stays on the screen altogether: its fades and the time it stands. */
export function stopHold(stop: TimedStop, pace: SlideshowPace): number {
    return SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs + stopDuration(stop, pace);
}

/** When the detail beside the text comes in (ms from the stop's start); null when it would fall into the stop's quiet end. */
export function extraAt(stop: TimedStop, pace: SlideshowPace): number | null {
    const at = Math.round(SLIDESHOW_TEMPO.extraAtMs * SLIDESHOW_TEMPO.paceFactor[pace]);
    return at + SLIDESHOW_TEMPO.fadeOutMs <= stopHold(stop, pace) - SLIDESHOW_TEMPO.quietTailMs ? at : null;
}

/** The whole show in minutes, rounded up (at least 1): its stops, the fades between them and the opening slide. */
export function estimateMinutes(stops: Iterable<TimedStop>, opts: { pace: SlideshowPace; intro: boolean }): number {
    const fades = SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs;
    let ms = opts.intro ? SLIDESHOW_TEMPO.introMs + fades : 0;
    for (const stop of stops) ms += stopDuration(stop, opts.pace) + fades;
    return Math.max(1, Math.ceil(ms / 60000));
}
