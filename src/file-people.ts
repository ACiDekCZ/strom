/**
 * The people of a file of the tree: whom it is attached to and whom somebody
 * named at a face on it. Pure; used by the slideshow (what a photo may say,
 * whom of the living it shows).
 */

import type { Attachment, PersonId, StromData } from './types.js';

/** People a file belongs to: its places (a couple's both) and the people named at faces. */
export function peopleOfFile(data: StromData, file: Attachment): PersonId[] {
    const out = new Set<PersonId>();
    for (const place of file.places ?? []) {
        if ('personId' in place) out.add(place.personId);
        else if ('partnershipId' in place) {
            const u = data.partnerships[place.partnershipId];
            if (u) { out.add(u.person1Id); out.add(u.person2Id); }
        }
    }
    for (const r of file.regions ?? []) if (r.kind === 'person' && r.state === 'confirmed' && r.personId) out.add(r.personId);
    return [...out].filter(id => !!data.persons[id] && !data.persons[id].isPlaceholder);
}
