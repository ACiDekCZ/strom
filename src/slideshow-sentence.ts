/**
 * The sentence the slideshow makes of a person's facts where nobody wrote a
 * story (spec 056 §5): the occupation, the partner and the children, the age.
 * Only of what the stop has (personStop's whitelist) and without a guess: no
 * names are declined, an unknown sex gets a form without a gender, and the
 * children are told as the couple's only when all of them are. What a living
 * person has is told in the present tense (PersonStop.living).
 */

import type { PersonStop } from './slideshow-stop.js';
import { getStringsForLang, type Language } from './strings.js';

/** '' when there is nothing to say or the person has a story. */
export function factSentence(stop: Pick<PersonStop, 'living' | 'sex' | 'occupation' | 'partner' | 'children' | 'ageAtDeath' | 'story'>, lang: Language): string {
    if (stop.story) return '';
    const s = getStringsForLang(lang).slideshow.sentence;
    const { living, sex, partner, children } = stop;
    const out: string[] = [];
    if (stop.occupation) out.push(s.occupation(stop.occupation));
    const together = partner?.allChildren && children ? s.partnerChildren(partner.name, children, sex, living) : null;
    if (together) out.push(together);
    else {
        if (partner) out.push(s.partner(partner.name, partner.sex, partner.wed));
        if (children) out.push(s.children(children, sex, living));
    }
    if (stop.ageAtDeath) out.push(s.lived(stop.ageAtDeath.years, sex, stop.ageAtDeath.approx));
    // A name or a job that ends with a full stop ("Z. Ž.") ends its sentence with the same one.
    return out.join(' ').replace(/(?<!\.)\.\.(?!\.)/g, '.');
}
