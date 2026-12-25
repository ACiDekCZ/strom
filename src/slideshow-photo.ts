/**
 * A photo of the slideshow (spec 056 §7) as numbers: how large it stands,
 * which names come in together, where their labels lie, where a slow zoom to
 * a face goes, and before which photos a card with the year stands. Pure: the
 * drawing is ui/slideshow-stage.ts, the times slideshow-tempo.ts.
 */

import type { PhotoFace, SlideshowStop } from './slideshow-stop.js';

export interface FrameBox { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }

/** Over so many named faces only given names are shown, row by row. */
export const NAMES_AT_ONCE = 8;
/** The most names of one row standing together. */
export const NAMES_IN_ROW = 7;
/** A picture narrower than this has room for given names only (CSS px). */
export const NARROW_PICTURE_PX = 700;
/** The most faces a photo is zoomed to. */
export const ZOOMS_MAX = 4;
/** No picture is shown over twice its own pixels, zoomed in or not. */
const MAX_ENLARGED = 2;
/** Every other label of a row lies lower by this part of the picture's height. */
const STAGGER = 0.075;
/** A face zoomed to takes this part of the picture's height; a smaller step than MIN_ZOOM is no zoom. */
const FACE_PART = 0.42;
const MAX_ZOOM = 3;
const MIN_ZOOM = 1.12;

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Faces standing side by side, rows from the top, each from the left. */
export function faceRows<T extends FrameBox>(faces: readonly T[]): T[][] {
    const near = median(faces.map(f => f.h)) * 0.75;
    const rows: { y: number; faces: T[] }[] = [];
    for (const face of [...faces].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2))) {
        const y = face.y + face.h / 2;
        const row = rows[rows.length - 1];
        if (row && y - row.y <= near) {
            row.faces.push(face);
            row.y += (y - row.y) / row.faces.length;
        } else rows.push({ y, faces: [face] });
    }
    return rows.map(r => r.faces.sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2)));
}

/** The names that stand together, one group after another: all of up to eight faces, else the rows in parts of at most seven. */
export function nameGroups<T extends FrameBox>(faces: readonly T[]): T[][] {
    if (!faces.length) return [];
    if (faces.length <= NAMES_AT_ONCE) return [[...faces]];
    return faceRows(faces).flatMap(row => {
        const parts = Math.ceil(row.length / NAMES_IN_ROW);
        const size = Math.ceil(row.length / parts);
        return Array.from({ length: parts }, (_, i) => row.slice(i * size, (i + 1) * size));
    });
}

/** Whether a face is named by the given name alone: a crowd, a narrow picture, or ages beside the names. */
export function givenNamesOnly(faces: readonly PhotoFace[], pictureWidth: number): boolean {
    return faces.length > NAMES_AT_ONCE || pictureWidth < NARROW_PICTURE_PX || faces.some(f => !!f.age);
}

/** The faces a photo is zoomed to: up to four, the largest ones, in their reading order. */
export function zoomFaces<T extends FrameBox>(faces: readonly T[]): T[] {
    const largest = new Set([...faces].sort((a, b) => b.w * b.h - a.w * a.h).slice(0, ZOOMS_MAX));
    return faces.filter(f => largest.has(f));
}

/** The size of a picture on the screen: whole within its place, never over twice its pixels (`dpr` = the display's). */
export function pictureSize(natural: Size, place: Size, dpr = 1): Size {
    const scale = Math.max(0, Math.min(place.w / natural.w, place.h / natural.h, MAX_ENLARGED / dpr));
    return { w: Math.round(natural.w * scale), h: Math.round(natural.h * scale) };
}

/** The picture's scale and shift (px, from its top left corner) with the face in the middle; null = there is nothing to gain. */
export function zoomView(face: FrameBox, picture: Size, natural: Size, dpr = 1): { scale: number; x: number; y: number } | null {
    const sharpest = MAX_ENLARGED * natural.w / (dpr * picture.w);
    const scale = Math.min(sharpest, FACE_PART / face.h, MAX_ZOOM);
    if (!(scale >= MIN_ZOOM)) return null;
    const shift = (at: number, size: number): number => Math.min(0, Math.max(size - size * scale, size / 2 - at * size * scale));
    // A label lies under the chin: the middle is a little below the face's.
    return { scale, x: shift(face.x + face.w / 2, picture.w), y: shift(face.y + face.h * 0.7, picture.h) };
}

/**
 * Where the labels lie in the picture (px): under the chin, every other one
 * of a row lower when `stagger`; one over another goes down, at the lower
 * edge up. A label never leaves the picture.
 */
export function placeNames(faces: readonly FrameBox[], sizes: readonly Size[], picture: Size, stagger: boolean): { left: number; top: number }[] {
    const gap = 2;
    const rows = faceRows(faces);
    const lower = new Set(stagger ? rows.flatMap(row => row.filter((_f, i) => i % 2 === 1)) : []);
    const placed: { left: number; top: number; w: number; h: number }[] = [];
    const out = new Map<FrameBox, { left: number; top: number }>();
    for (const face of rows.flat()) {
        const { w, h } = sizes[faces.indexOf(face)];
        const left = Math.max(0, Math.min(picture.w - w, (face.x + face.w / 2) * picture.w - w / 2));
        const most = Math.max(0, picture.h - h);
        const start = Math.min(most, (face.y + face.h + (lower.has(face) ? STAGGER : 0)) * picture.h);
        const hit = (top: number) => placed.find(p => left < p.left + p.w + gap && p.left < left + w + gap && top < p.top + p.h + gap && p.top < top + h + gap);
        let top = start;
        for (let other = hit(top); other && top <= most; other = hit(top)) top = other.top + other.h + gap;
        if (top > most) {
            top = start;
            for (let other = hit(top); other && top > 0; other = hit(top)) top = other.top - h - gap;
            if (top < 0) top = start;
        }
        placed.push({ left, top, w, h });
        out.set(face, { left, top });
    }
    return faces.map(f => out.get(f)!);
}

/** Cards with the year are worth it when the photos go by date and at least two thirds of them have a year. */
export function yearCardsFit(byDate: boolean, dated: number, all: number): boolean {
    return byDate && all > 1 && dated * 3 >= all * 2;
}

/** Before which photos (by position) a card stands, and what is on it: between photos of different years, the undated passed over. */
export function yearCardsBefore(stops: readonly (SlideshowStop | null)[], byDate: boolean): Map<number, string> {
    const out = new Map<number, string>();
    const years = stops.map(s => (s?.kind === 'photo' ? s.year : undefined));
    if (!yearCardsFit(byDate, years.filter(y => y !== undefined).length, stops.length)) return out;
    let last: number | undefined;
    years.forEach((year, i) => {
        if (year === undefined) return;
        if (last !== undefined && year !== last) {
            // A year only guessed stays a guess on the card, unless a photo of the same year has it for sure.
            const words = [];
            for (let k = i; k < stops.length && (years[k] === year || years[k] === undefined); k++) {
                const s = stops[k];
                if (s?.kind === 'photo' && s.yearText) words.push(s.yearText);
            }
            out.set(i, words.includes(String(year)) ? String(year) : words[0] ?? String(year));
        }
        last = year;
    });
    return out;
}
