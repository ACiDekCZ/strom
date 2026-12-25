/**
 * Polish UI strings (UI language "pl"). Translated by areas of the English
 * pack; every part has exactly the keys of its area, so together they make
 * the whole pack, checked against StringsType.
 */

import type { StringsType } from '../strings.js';
import { plPart1 } from './part1.js';
import { plPart2 } from './part2.js';
import { plPart3 } from './part3.js';
import { plPart4 } from './part4.js';
import { plPart5 } from './part5.js';
import { plPart6 } from './part6.js';
import { plPart7 } from './part7.js';
import { plPart8 } from './part8.js';
import { plPart9 } from './part9.js';
import { plPart10 } from './part10.js';
import { plPart11 } from './part11.js';
import { plPart12 } from './part12.js';
import { plPart13 } from './part13.js';
import { plPart14 } from './part14.js';
import { plPart15 } from './part15.js';
import { plPart16 } from './part16.js';
import { plDates } from './dates.js';

// A call marked pure: a build that does not use the pack can leave it out (a bare spread it must keep).
export const stringsPL: StringsType = /* @__PURE__ */ (() => ({
    ...plPart1,
    ...plPart2,
    ...plPart3,
    ...plPart4,
    ...plPart5,
    ...plPart6,
    ...plPart7,
    ...plPart8,
    ...plPart9,
    ...plPart10,
    ...plPart11,
    ...plPart12,
    ...plPart13,
    ...plPart14,
    ...plPart15,
    ...plPart16,
    ...plDates,
}))();
