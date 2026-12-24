/**
 * Who read an image, asked of the research's bridge (`GET <token>/readers`, spec 193 V4, feature `readings.who`):
 * by a source (`S…`) or by one image (`M…`). Only a read: a paired phone may ask too.
 */

import { BridgeWriteResult, bridgeWriteNotSent, researchBridgeWrite } from './research-directions-write.js';
import { sanitizeReaders, type ReadersAnswer } from './second-reader.js';

/** The answer; refused: 404 `readers.none` (code `none`: not known there), 503 `research.busy`. */
export function getReaders(base: string, of: { source: string } | { media: string }): Promise<BridgeWriteResult<{ readers: ReadersAnswer }>> {
    const query = 'source' in of ? /^S\d{1,9}$/.test(of.source) && `source=${of.source}` : /^M\d{1,9}$/.test(of.media) && `media=${of.media}`;
    if (!query) return Promise.resolve(bridgeWriteNotSent());
    return researchBridgeWrite(base, 'GET', `readers?${query}`, undefined, r => {
        const readers = sanitizeReaders(r);
        return readers ? { readers } : null;
    });
}
