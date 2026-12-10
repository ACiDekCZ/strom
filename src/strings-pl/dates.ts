/**
 * Polish strings of a date field the app cannot read (spec 178 §11).
 */

import type { StringsType } from '../strings.js';

const MONTH_NOM = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];
const MONTH_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];

export const plDates: Pick<StringsType, 'dates'> = {
    dates: {
        noSuchDay: (d: number, m: number, max: number) =>
            `${d} ${MONTH_GEN[m - 1]} nie istnieje (${MONTH_NOM[m - 1]} ma najwyżej ${max} dni).`,
        noSuchMonth: (m: number) => `Miesiąc ${m} nie istnieje.`,
        unreadable: 'Zapisu nie da się odczytać; można np. 15.5.1880, ok. 1880, przed 1900.',
        savedAsAbout: (y: string) => `zostanie zapisane jako ok. ${y}`,
    },
};
