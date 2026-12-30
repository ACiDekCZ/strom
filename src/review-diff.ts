/** A task's wording changed, word by word: for the overview and for a phone's screen (which loads no tree). */

/**
 * The words of the new wording against the old one (§2): what went `<del>`, what came `<ins>`, the rest as it
 * was; everything escaped. Long texts whose table would be too large: the old one out, the new one in.
 */
export function reviewDiffHtml(old: string, neu: string): string {
    const a = old.split(/\s+/).filter(Boolean);
    const b = neu.split(/\s+/).filter(Boolean);
    const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    type Op = { kind: 'same' | 'del' | 'ins'; word: string };
    const ops: Op[] = [];
    if (a.length * b.length > 250_000) {
        for (const w of a) ops.push({ kind: 'del', word: w });
        for (const w of b) ops.push({ kind: 'ins', word: w });
    } else {
        // The longest common run of words from each place on (suffixes), walked from the start: a change's old words first.
        const n = a.length;
        const m = b.length;
        const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
            }
        }
        let i = 0;
        let j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && a[i] === b[j]) { ops.push({ kind: 'same', word: a[i] }); i++; j++; }
            else if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) { ops.push({ kind: 'del', word: a[i] }); i++; }
            else { ops.push({ kind: 'ins', word: b[j] }); j++; }
        }
    }
    const parts: string[] = [];
    for (let k = 0; k < ops.length;) {
        const kind = ops[k].kind;
        const words: string[] = [];
        while (k < ops.length && ops[k].kind === kind) words.push(esc(ops[k++].word));
        const text = words.join(' ');
        parts.push(kind === 'same' ? text : `<${kind}>${text}</${kind}>`);
    }
    return parts.join(' ');
}
