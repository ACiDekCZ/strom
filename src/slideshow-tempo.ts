/**
 * How long the slideshow stays at each stop (spec 056 §3) and how long the
 * whole show takes. The one place with its times: the show, the dialog's
 * estimate and the e2e specs read them from here.
 */

import { flightMsBetween, type HouseSpot } from './slideshow-map.js';
import { nameGroups, type FrameBox } from './slideshow-photo.js';

export type SlideshowPace = 'slow' | 'medium' | 'fast';

/** Times in milliseconds. */
export const SLIDESHOW_TEMPO = {
    fadeOutMs: 400, fadeInMs: 800, flightMs: 800, flightMaxMs: 3000, housePictureMs: 1000, reducedMs: 150,
    introMs: 5000, controlsIdleMs: 3000, extraAtMs: 4000, quietTailMs: 2000, faceNamesAtMs: 3000,
    /** A crowd is named row by row; a zoom starts when the names were read, goes to a face, stays, and goes back. */
    nameRowMs: 3000, zoomAfterNamesMs: 1500, zoomMoveMs: 1600, zoomStayMs: 1400, yearCardMs: 3000,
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
    | { kind: 'house'; families?: readonly unknown[]; period?: unknown; picture?: unknown; bornHere?: readonly string[]; story?: string; location?: { lat: number; lng: number; exact: boolean }; town?: string }
    | { kind: 'photo'; faces?: readonly FrameBox[]; zooms?: readonly unknown[] };

function storyMs(story: string | undefined): number {
    const words = story?.trim().split(/\s+/).filter(Boolean).length ?? 0;
    return Math.min(words * SLIDESHOW_TEMPO.storyMsPerWord, SLIDESHOW_TEMPO.storyMaxMs);
}

/** The times of a photo, from the start of its stop (ms). */
export interface PhotoTimes {
    /** When each group of names comes (nameGroups); one too late for the quiet end does not come at all. */
    names: number[];
    /** When the picture starts to move to each face; `back` = to the whole again. */
    zooms: number[];
    back: number | null;
    /** How long a move takes. */
    moveMs: number;
    /** The whole time of the stop, its fade included. */
    hold: number;
}

/** A photo's pace is its time on the screen; zooming to faces adds what it takes. */
export function photoTimes(stop: TimedStop & { kind: 'photo' }, pace: SlideshowPace): PhotoTimes {
    const T = SLIDESHOW_TEMPO;
    let hold = T.fadeInMs + T.photoMs[pace];
    const names = nameGroups(stop.faces ?? []).map((_g, i) => T.faceNamesAtMs + i * T.nameRowMs)
        .filter(at => at + T.fadeOutMs <= hold - T.quietTailMs);
    const moveMs = Math.round(T.zoomMoveMs * T.paceFactor[pace]);
    const step = moveMs + Math.round(T.zoomStayMs * T.paceFactor[pace]);
    const from = names.length ? names[names.length - 1] + T.zoomAfterNamesMs : T.faceNamesAtMs;
    const zooms = (stop.zooms ?? []).map((_z, i) => from + i * step);
    const back = zooms.length ? zooms[zooms.length - 1] + step : null;
    if (back !== null) hold = Math.max(hold, back + moveMs + T.quietTailMs);
    return { names, zooms, back, moveMs, hold };
}

/** How long the stop stands (ms), its fades not counted. */
export function stopDuration(stop: TimedStop, pace: SlideshowPace): number {
    const T = SLIDESHOW_TEMPO;
    if (stop.kind === 'photo') return photoTimes(stop, pace).hold - T.fadeInMs;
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

/** How long a stop stays on the screen altogether: its fades and the time it stands. `flightMs` = the map's flight before a house, longer than the fade. */
export function stopHold(stop: TimedStop, pace: SlideshowPace, flightMs = 0): number {
    // One photo comes in over the other: there is no fade out before it.
    return (stop.kind === 'photo' ? 0 : beforeText(stop, flightMs)) + SLIDESHOW_TEMPO.fadeInMs + stopDuration(stop, pace);
}

/** When the text of a stop starts to come in (ms from the stop's start). */
function beforeText(stop: TimedStop, flightMs: number): number {
    return stop.kind === 'house' ? Math.max(SLIDESHOW_TEMPO.fadeOutMs, flightMs) : SLIDESHOW_TEMPO.fadeOutMs;
}

/** When the detail beside the text comes in (ms from the stop's start); null when it would fall into the stop's quiet end. */
export function extraAt(stop: TimedStop, pace: SlideshowPace, flightMs = 0): number | null {
    // The picture of a house comes a second after its text.
    const at = stop.kind === 'house' ? beforeText(stop, flightMs) + SLIDESHOW_TEMPO.fadeInMs + SLIDESHOW_TEMPO.housePictureMs
        : Math.round(SLIDESHOW_TEMPO.extraAtMs * SLIDESHOW_TEMPO.paceFactor[pace]);
    return at + SLIDESHOW_TEMPO.fadeOutMs <= stopHold(stop, pace, flightMs) - SLIDESHOW_TEMPO.quietTailMs ? at : null;
}

/** The whole show in minutes, rounded up (at least 1): its stops, the fades between them, the opening slide and the cards with a year. */
export function estimateMinutes(stops: Iterable<TimedStop>, opts: { pace: SlideshowPace; intro: boolean; yearCards?: number }): number {
    let spot: HouseSpot | null = null;
    const fades = SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs;
    let ms = opts.intro ? SLIDESHOW_TEMPO.introMs + fades : 0;
    ms += (opts.yearCards ?? 0) * (SLIDESHOW_TEMPO.yearCardMs + SLIDESHOW_TEMPO.fadeInMs);
    for (const stop of stops) {
        const to: HouseSpot | null = stop.kind === 'house' && stop.location ? { ...stop.location, town: stop.town ?? '' } : null;
        ms += stopHold(stop, opts.pace, flightMsBetween(spot, to));
        spot = to ?? spot;
    }
    return Math.max(1, Math.ceil(ms / 60000));
}
