/**
 * The first page of a tiled poster, "Assembly guide", for a poster of many
 * sheets: its miniature would be too small for a label in every sheet, so the
 * grid alone is drawn, in strips one under the other when it is long, with
 * the numbers of its rows and columns at a readable size. All sizes in mm.
 */

/** The labels of the miniature (9 pt) have room in a sheet of at least this size: wrapped by words, or in one line. */
const LABEL_WRAPPED = { w: 18, h: 12 };
const LABEL_ONE_LINE = { w: 38, h: 5 };

/** The numbers' size: 8 pt. */
export const GUIDE_NUMBER_MM = 2.82;
/** One digit of the numbers, and the least space between two. */
const DIGIT_MM = 1.6;
const NUMBER_GAP_MM = 1;
/** Left of a strip for the numbers of the rows, above it for those of the columns (with the space over the strip). */
const ROW_NUMBERS_MM = 9;
const COLUMN_NUMBERS_MM = 7;
/** Right of a strip: the number of its last column reaches over it. */
const RIGHT_MM = 3;
/** A sheet in the grid: its largest width, the width to wrap for, and the least size (a row takes its number). */
const CELL_MAX_W = 12;
const CELL_GOOD_W = 5;
const CELL_MIN_W = 2.2;
const CELL_MIN_H = 3.4;

/** Whether the miniature's sheets of this size take their labels. */
export function guideLabelsFit(cellW: number, cellH: number): boolean {
    return [LABEL_WRAPPED, LABEL_ONE_LINE].some(need => cellW >= need.w && cellH >= need.h);
}

/** One strip of the grid: its first row and column (from 0) and how many of them. */
export interface GuideStrip { row: number; rows: number; col: number; cols: number }

export interface GuideGrid { cellW: number; cellH: number; /** The strips of each page. */ pages: GuideStrip[][] }

/** The grid laid out on pages of this room; `ratio`: a sheet's height to its width. One page wherever it fits. */
export function guideGrid(rows: number, cols: number, ratio: number, width: number, height: number): GuideGrid {
    const roomW = width - ROW_NUMBERS_MM - RIGHT_MM;
    const strips = (rowsEach: number, colsEach: number): GuideStrip[] => {
        const out: GuideStrip[] = [];
        for (let row = 0; row < rows; row += rowsEach) {
            for (let col = 0; col < cols; col += colsEach) {
                out.push({ row, rows: Math.min(rowsEach, rows - row), col, cols: Math.min(colsEach, cols - col) });
            }
        }
        return out;
    };
    let best: GuideGrid | null = null;
    for (let n = 1; n <= cols; n++) {
        const each = Math.ceil(cols / n);
        const cellW = Math.min(CELL_MAX_W, roomW / each);
        const most = (height / n - COLUMN_NUMBERS_MM) / rows;
        if (most < CELL_MIN_H) break;
        if (cellW < CELL_MIN_W) continue;
        best = { cellW, cellH: Math.min(most, Math.max(CELL_MIN_H, cellW * ratio)), pages: [strips(rows, each)] };
        if (cellW >= CELL_GOOD_W) break;
    }
    if (best) return best;
    // Too many sheets for one page even at the least size: the strips go on over more.
    const rowsEach = Math.min(rows, Math.floor((height - COLUMN_NUMBERS_MM) / CELL_MIN_H));
    const all = strips(rowsEach, Math.floor(roomW / CELL_MIN_W));
    const perPage = Math.floor(height / (rowsEach * CELL_MIN_H + COLUMN_NUMBERS_MM));
    const pages: GuideStrip[][] = [];
    for (let i = 0; i < all.length; i += perPage) pages.push(all.slice(i, i + perPage));
    return { cellW: CELL_MIN_W, cellH: CELL_MIN_H, pages };
}

/** The columns of a strip that have their number: all, every other from the first, or the first and the multiples of 5, 10, 20… */
export function numberedColumns(strip: GuideStrip, cellW: number): number[] {
    const need = String(strip.col + strip.cols).length * DIGIT_MM + NUMBER_GAP_MM;
    const step = [1, 2, 5, 10, 20, 50].find(s => s * cellW >= need) ?? 100;
    const from = step === 2 ? strip.col + 1 : 0;
    const out: number[] = [];
    for (let n = strip.col + 1; n <= strip.col + strip.cols; n++) {
        if (out.length && ((n - from) % step !== 0 || (n - out[out.length - 1]) * cellW < need)) continue;
        out.push(n);
    }
    return out;
}

/** One strip as SVG: the sheets that print filled, the blank ones only outlined. */
export function guideStripSvg(strip: GuideStrip, grid: GuideGrid, prints: (row: number, col: number) => boolean): string {
    const { cellW, cellH } = grid, mm = (v: number): string => v.toFixed(2);
    const width = ROW_NUMBERS_MM + strip.cols * cellW + RIGHT_MM, height = COLUMN_NUMBERS_MM + strip.rows * cellH;
    let printed = '', blank = '';
    for (let r = 0; r < strip.rows; r++) {
        for (let c = 0; c < strip.cols; c++) {
            const at = `M${mm(ROW_NUMBERS_MM + c * cellW)} ${mm(COLUMN_NUMBERS_MM + r * cellH)}h${mm(cellW)}v${mm(cellH)}h-${mm(cellW)}z`;
            if (prints(strip.row + r, strip.col + c)) printed += at; else blank += at;
        }
    }
    const number = (x: number, y: number, anchor: string, n: number): string =>
        `<text x="${mm(x)}" y="${mm(y)}" text-anchor="${anchor}">${n}</text>`;
    const columns = numberedColumns(strip, cellW)
        .map(n => number(ROW_NUMBERS_MM + (n - strip.col - 0.5) * cellW, COLUMN_NUMBERS_MM - 1, 'middle', n));
    const rows = Array.from({ length: strip.rows }, (_, r) =>
        number(ROW_NUMBERS_MM - 1, COLUMN_NUMBERS_MM + (r + 0.5) * cellH + GUIDE_NUMBER_MM * 0.36, 'end', strip.row + r + 1));
    return `<svg class="poster-guide-strip" width="${mm(width)}mm" height="${mm(height)}mm" viewBox="0 0 ${mm(width)} ${mm(height)}" font-size="${GUIDE_NUMBER_MM}" fill="#333">`
        + `<path d="${blank}" fill="none" stroke="#bbb" stroke-width="0.15"/>`
        + `<path d="${printed}" fill="#f2c9c3" stroke="#c0392b" stroke-width="0.2"/>`
        + `${columns.join('')}${rows.join('')}</svg>`;
}
