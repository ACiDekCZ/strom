/**
 * CSV export: a flat person table for spreadsheets. Pure builder (no DOM).
 *
 * Semicolon-separated with a UTF-8 BOM — that is what desktop Excel expects in
 * the Czech/European locales, and Google Sheets / LibreOffice auto-detect it.
 * Dates are kept in the canonical flex form (unambiguous, sortable).
 */

import { StromData, Person, PersonId } from './types.js';
import { parentSlots } from './model-values.js';
import { unionsInOrder } from './marriage-order.js';
import { strings } from './strings.js';

const SEP = ';';

/**
 * Neutralize spreadsheet formula injection (OWASP "CSV injection"): a cell
 * starting with = + - @ (or tab/CR, which some programs skip before parsing)
 * is evaluated as a formula by Excel/LibreOffice/Sheets. Names and notes come
 * from foreign files, so such cells get a leading apostrophe and are shown as
 * text. Plain numbers (e.g. "-5") cannot be formulas and stay untouched.
 */
export function neutralizeFormula(value: string): string {
    if (!/^[=+\-@\t\r]/.test(value)) return value;
    if (/^[+-]?\d+([.,]\d+)?$/.test(value)) return value;
    return `'${value}`;
}

/** Exported for tests. */
export function csvField(raw: string): string {
    if (raw === '') return '';
    const value = neutralizeFormula(raw);
    if (/[";\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
    return value;
}

function personName(p?: Person | null): string {
    if (!p) return '';
    return `${p.firstName} ${p.lastName}`.trim();
}

/**
 * Build the CSV text for every non-placeholder person of the tree. The
 * partners stand in the order of the marriages (spec 152, as the Table);
 * `orderSource`: the tree before protection the order is read on (spec 166
 * C16), when `data` is a protected copy that may lack the wedding dates.
 */
export function buildPersonsCsv(data: StromData, orderSource: StromData = data): string {
    const s = strings.csv;
    const header = [
        s.firstName, s.lastName, s.marriedSurname, s.primaryName, s.gender, s.birthDate, s.birthPlace, s.birthAddress,
        s.deathDate, s.deathPlace, s.deathCause, s.deathAge, s.deathAddress,
        s.father, s.mother, s.partners, s.notes,
    ];

    const rows: string[][] = [header];
    const persons = Object.values(data.persons)
        .filter(p => !p.isPlaceholder)
        .sort((a, b) => a.lastName.localeCompare(b.lastName)
            || a.firstName.localeCompare(b.firstName));

    for (const p of persons) {
        const parents = p.parentIds
            .map(id => data.persons[id])
            .filter((x): x is Person => !!x && !x.isPlaceholder);
        // A parent of unknown sex in the column the other one leaves free.
        const [father, mother] = parentSlots(parents.slice(0, 2));
        const partnerNames = unionsInOrder(data, p.id, orderSource)
            .map(uid => {
                const u = data.partnerships[uid];
                if (!u) return null;
                const otherId: PersonId = u.person1Id === p.id ? u.person2Id : u.person1Id;
                const other = data.persons[otherId];
                return other && !other.isPlaceholder ? personName(other) : null;
            })
            .filter((x): x is string => !!x);

        rows.push([
            p.firstName, p.lastName, p.marriedSurname ?? '',
            // Which surname the person goes by: only with a married surname.
            p.marriedSurname?.trim() && p.primaryName === 'birth' ? s.primaryBirth
                : p.marriedSurname?.trim() && p.primaryName === 'married' ? s.primaryMarried
                : p.marriedSurname?.trim() && p.primaryName === 'both' ? s.primaryBoth : '',
            strings.gender[p.gender] ?? strings.gender.unknown,
            p.birthDate ?? '', p.birthPlace ?? '', p.birthAddress ?? '',
            // What the register adds to the death: kept as written.
            p.deathDate ?? '', p.deathPlace ?? '', p.deathCause ?? '', p.deathAge ?? '', p.deathAddress ?? '',
            personName(father), personName(mother),
            partnerNames.join(', '),
            p.notes ?? '',
        ]);
    }

    // BOM so Excel opens UTF-8 (Czech diacritics) correctly.
    return '﻿' + rows.map(r => r.map(csvField).join(SEP)).join('\r\n');
}
