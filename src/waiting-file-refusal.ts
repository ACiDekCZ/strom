/**
 * A file of a waiting task the research does not take for good (spec 157 N1, N2): which refusals are that, and why,
 * in the app's language. Another try of the same file changes nothing: it is taken out or replaced. What passes by
 * itself (the research busy, away, held, its disk full) is not one of these.
 */

import { strings } from './strings';
import { mediaRefusalText } from './media-refusal';
import { imageRanges } from './research-waiting';
import type { WaitingWriteRefused } from './research-waiting-write';

/** What is kept of such a refusal (codes and numbers, so the sentence follows the language). */
export type WaitingFileRefusal = Pick<WaitingWriteRefused, 'code' | 'media' | 'image' | 'want' | 'missing' | 'same' | 'sameImage'>;

/** The refusal when it is of the file itself, for good; null: it may pass, or it is of the task. */
export function fileRefusalOf(r: WaitingFileRefusal): WaitingFileRefusal | null {
    switch (r.code) {
        case 'file-refused': case 'too-large': case 'type': case 'pdf': case 'no-file': case 'no-images': case 'bad-body':
        case 'image-exists': case 'image-unwanted': case 'image-unknown': case 'image-same': {
            const { code, media, image, want, missing, same, sameImage } = r;
            return Object.fromEntries(Object.entries({ code, media, image, want, missing, same, sameImage }).filter(([, v]) => v !== undefined)) as unknown as WaitingFileRefusal;
        }
        default: return null;
    }
}

/** A sentence of its own: a capital first, a full stop last. */
const sentence = (text: string): string => {
    const [first = '', ...rest] = [...text.trim()];
    return `${first.toLocaleUpperCase()}${rest.join('')}${/[.!?…]$/u.test(text.trim()) ? '' : '.'}`;
};

/** Why the research does not take the file (without its name). */
export function fileRefusalWhy(r: WaitingFileRefusal): string {
    const T = strings.live.waitingTask;
    const W = strings.live.waitingWrite;
    if (r.media) return sentence(mediaRefusalText(r.media, true, W.fileOther));
    switch (r.code) {
        case 'too-large': return W.fileTooLarge;
        case 'type': return W.fileType;
        case 'pdf': return T.pdfUnreadable;
        case 'no-file': case 'no-images': return W.fileNotTaken;
        case 'image-unknown': {
            const nums = r.missing ?? [];
            return nums.length ? W.fileNoNumber(imageRanges(nums), nums.length, nums[0]) : W.fileNoNumberAny;
        }
        case 'image-unwanted': return r.want?.length ? T.unwanted(imageRanges(r.want), r.want.length) : W.fileNotTaken;
        case 'image-same': return T.sameAs(r.sameImage ?? null, r.same ?? '');
        case 'image-exists': return T.alreadySaved(r.image ? imageRanges([r.image]) : null, r.image ? 1 : 0);
        default: return W.fileOther;
    }
}

/** The file by its name and why it is not taken ("scan.jpg: The JPEG file is not complete."). */
export function fileRefusedText(name: string, r: WaitingFileRefusal): string {
    return `${name}: ${fileRefusalWhy(r)}`;
}
