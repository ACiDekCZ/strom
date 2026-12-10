/**
 * The search of the event type list (spec 178 §17): a type is found by its
 * name and by words of its own (strings.events.keywords: "náboženství",
 * "faith", "Konfession" find the denomination). The words of every language
 * count in any language, so "religion" typed in a Czech tree finds Vyznání;
 * the list then shows the word that matched, muted, beside the type.
 *
 * Pure: the options are the select's own (its optgroups and disabled ones
 * as they are), so a couple's types and a shared event's locked ones are
 * searched as the list offers them.
 */

import { getCurrentLanguage, getStringsForLang, SUPPORTED_LANGUAGES, type Language } from './strings.js';
import type { LifeEventType } from './types.js';

/** An option of the type list. */
export interface EventTypeOption {
    value: string;
    label: string;
    /** The optgroup's label, when the option stands in one. */
    group?: string;
    disabled?: boolean;
}

/** A type found: the option and, when the name did not match, the word that did. */
export interface EventTypeHit extends EventTypeOption {
    keyword?: string;
}

/** Lower case without accents: "Náboženství" and "nabozenstvi" are one word to the search. */
export function foldSearchText(text: string): string {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim();
}

/** Whether a word of `text` (or the whole of it) starts with the folded query. */
function startsWord(text: string, q: string): boolean {
    const t = foldSearchText(text);
    return t.startsWith(q) || t.split(/[^\p{L}\p{N}]+/u).some(w => w.startsWith(q));
}

/**
 * The words that find a type besides its name in `lang`: its own words in
 * `lang` first, then the names and words of the other languages ("Religion",
 * "wyznanie"); none repeated, none the same as the name.
 */
export function eventTypeKeywords(type: string, lang: Language = getCurrentLanguage()): { own: string[]; other: string[] } {
    const pack = (l: Language) => getStringsForLang(l).events;
    const name = foldSearchText((pack(lang).types as Record<string, string>)[type] ?? '');
    const seen = new Set<string>(name ? [name] : []);
    const take = (words: readonly string[] | undefined): string[] => (words ?? []).filter(w => {
        const k = foldSearchText(w);
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
    });
    const own = take((pack(lang).keywords as Partial<Record<LifeEventType, readonly string[]>>)[type as LifeEventType]);
    const other: string[] = [];
    for (const { code } of SUPPORTED_LANGUAGES) {
        if (code === lang) continue;
        const p = pack(code);
        other.push(...take([(p.types as Record<string, string>)[type] ?? '']));
        other.push(...take((p.keywords as Partial<Record<LifeEventType, readonly string[]>>)[type as LifeEventType]));
    }
    return { own, other };
}

/** The other languages' words count from this many letters on (fewer would find half the list). */
const OTHER_LANGUAGE_MIN = 3;

/**
 * The options that match the query, in the list's order: those whose name
 * contains it first, then those found by a word of their own (the word kept
 * for the list to show). An empty query is the whole list.
 */
export function searchEventTypes(options: readonly EventTypeOption[], query: string,
    lang: Language = getCurrentLanguage()): EventTypeHit[] {
    const q = foldSearchText(query);
    if (!q) return [...options];
    const byName: EventTypeHit[] = [];
    const byWord: EventTypeHit[] = [];
    for (const o of options) {
        if (foldSearchText(o.label).includes(q)) {
            byName.push({ ...o });
            continue;
        }
        const { own, other } = eventTypeKeywords(o.value, lang);
        const word = own.find(w => startsWord(w, q))
            ?? (q.length >= OTHER_LANGUAGE_MIN ? other.find(w => startsWord(w, q)) : undefined);
        if (word) byWord.push({ ...o, keyword: word });
    }
    return [...byName, ...byWord];
}
