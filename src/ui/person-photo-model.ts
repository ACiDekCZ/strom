/**
 * The person dialog's portrait as a value of its own (spec 116, PLAN I2):
 * the dialog never takes the portrait from what its preview shows. A photo
 * still coming from the research shows there as "loading" (or the stored
 * one under a veil), and one that comes while the dialog is open goes into
 * the preview; Save writes the portrait only when it was changed in the
 * dialog (another photo, a new crop, Remove), so a photo on its way is
 * neither emptied nor overwritten with the older one. A change made in the
 * dialog wins: on Save the field leaves the evidence (no photo comes over
 * it any more); Cancel keeps waiting for it.
 */

import { imageLoads, type FieldKey } from '../image-loads.js';
import { imgStateOf, type ImgState } from './image-slot.js';
import { onImagesInterned } from '../image-intern.js';
import { registerMemoryImages, poolIdsOf } from '../pool-memory.js';

export interface PhotoModel {
    /** The portrait the dialog holds (a data URL), or none. */
    value: string | undefined;
    /** Changed in the dialog (chosen, cropped, removed): only then does Save write it. */
    touched: boolean;
    /** The field in the evidence of images on their way (null: a person not saved yet). */
    key: FieldKey | null;
}

/** The evidence key of a person's portrait. */
export function personPhotoKey(personId: string): FieldKey {
    return `person:${personId}:photo`;
}

/** The model of the dialog opened last (one person dialog at a time). */
let latest: PhotoModel | null = null;

/** The model of a dialog opened on `personId` (null: a new person) whose portrait is `photo` now. */
export function openPhotoModel(personId: string | null, photo: string | undefined): PhotoModel {
    latest = { value: photo || undefined, touched: false, key: personId ? personPhotoKey(personId) : null };
    return latest;
}

/**
 * The tree's images stored meanwhile (spec 135, D6): an untouched portrait
 * the dialog holds takes its pool reference as the person does, so it stays
 * the person's own portrait (a portrait changed in the dialog stays as it is).
 */
export function photoInterned(model: PhotoModel, map: ReadonlyMap<string, string>): boolean {
    const next = !model.touched && model.value !== undefined ? map.get(model.value) : undefined;
    if (next === undefined) return false;
    model.value = next;
    return true;
}

/**
 * Models held beside the open dialog's: the portrait of a new relative, the
 * one a person was just saved with, a form waiting under a relative's window
 * (spec 200). They follow the pool as the open one does, until released.
 */
const held = new Set<PhotoModel>();

export function holdPhotoModel(model: PhotoModel): PhotoModel {
    held.add(model);
    return model;
}

export function releasePhotoModel(model: PhotoModel | null | undefined): void {
    if (model) held.delete(model);
}

onImagesInterned((_treeId, map) => {
    for (const model of new Set([...held, ...(latest ? [latest] : [])])) photoInterned(model, map);
});
// The pool's cleanup keeps the portrait the dialog holds (spec 135, D7).
registerMemoryImages(() => poolIdsOf([latest?.value, ...[...held].map(m => m.value)]));

/** A portrait put in the dialog (from the editor), or none (Remove). */
export function setModelPhoto(model: PhotoModel, value: string | undefined): void {
    model.value = value || undefined;
    model.touched = true;
}

/**
 * The portrait written at once from the dialog (spec 178 §13): the dialog
 * holds it as the person's stored one — not a change of its own, so Save
 * does not write it again and Cancel has nothing to keep.
 */
export function photoStored(model: PhotoModel, value: string | undefined): void {
    model.value = value || undefined;
    model.touched = false;
}

/**
 * How the dialog shows its portrait: as the evidence says while it was not
 * changed in the dialog ('loading', 'refresh', 'failed'), else 'none' (the
 * dialog's own value, as always). A photo that came is 'none' too.
 */
export function photoModelState(model: PhotoModel): ImgState | 'research' {
    if (model.touched || !model.key) return 'none';
    // It stays in the research and was opened with the dialog (spec 160 K5.2): on its way, or there while that is away.
    if (imageLoads.thumbOf(model.key)) return imageLoads.isPending(model.key) ? (model.value ? 'refresh' : 'loading') : 'research';
    const state = imgStateOf(model.key, !!model.value);
    return state === 'loaded' ? 'none' : state;
}

/**
 * Images came (`keys`) while the dialog is open: an untouched portrait takes
 * the one the person holds now (`current`). True when the preview is to show
 * it; a portrait changed in the dialog stays as it is.
 */
export function photoArrived(model: PhotoModel, keys: readonly FieldKey[], current: string | undefined): boolean {
    if (model.touched || !model.key || !keys.includes(model.key)) return false;
    const next = current || undefined;
    if (next === model.value) return false;
    model.value = next;
    return true;
}

/** The person's data changed under the open dialog (a research's version): an untouched portrait follows it. */
export function photoFollowsData(model: PhotoModel, current: string | undefined): boolean {
    if (model.touched) return false;
    const next = current || undefined;
    if (next === model.value) return false;
    model.value = next;
    return true;
}

/** What Save writes of the portrait: it only when it was changed in the dialog (none: '' removes it). */
export function photoSaveFields(model: PhotoModel): { photo?: string } {
    return model.touched ? { photo: model.value ?? '' } : {};
}

/** After Save: a portrait changed in the dialog is no longer waited for (the person's choice wins). */
export function photoSaved(model: PhotoModel): void {
    if (model.touched && model.key) imageLoads.drop(model.key);
}

/** Does the dialog hold a change of the portrait (against `stored`, the portrait when it opened)? */
export function photoChanged(model: PhotoModel, stored: string): boolean {
    return model.touched && (model.value ?? '') !== stored;
}

/** May the crop be edited now: a portrait there, not one still on its way (refresh: the older one under the veil). */
export function canRecropPhoto(model: PhotoModel): boolean {
    if (!model.value) return false;
    const state = photoModelState(model);
    return state !== 'loading' && state !== 'refresh' && state !== 'research';
}
