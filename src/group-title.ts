/**
 * The height of a group's title in the Research overview. A module of its own
 * with no imports: the settings know the groups (knows-group.ts) and must not
 * bring in the waiting tasks (research-waiting.ts) with them.
 */

/** About how many characters of a group's title one line of a column holds (the guessed height only). */
export const GROUP_TITLE_LINE_CHARS = 70;
/** The lines a group's title takes at most before "…" and "more" (spec 105 U4 §1; a phone and the panel 4). */
export const GROUP_TITLE_LINES = 3;
