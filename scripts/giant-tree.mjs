/**
 * Synthetic family trees of any size (spec 160, giant trees): invented names
 * only, the same tree for the same numbers each time. Nothing large is kept in
 * the repository: a test takes the text, a person the file.
 *
 *   node scripts/giant-tree.mjs <persons> <out.ged> [none|tiny|ref] [--rich] [--photos <dir>] [--photo-kb <n>]
 *     tiny: every fifth person has a picture of its own, 8 × 8 (a pool of many small images)
 *     ref:  every fifth person has a portrait by reference, its bytes as <dir>/<sha256>.png of about n kB
 *     --rich: as a research writes them (baptism, residences, citations with pages, a note): about 2 kB a person
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const NSRC = 300;
const GM = ['Wendomar', 'Kesmar', 'Ulbrecht', 'Bralimir', 'Kvetomil', 'Hostivít', 'Jarohněv', 'Kojata', 'Mstiboj', 'Radhost', 'Slavibor', 'Zbyhněv', 'Drahobud', 'Velemil', 'Ostrovít', 'Lubor'];
const GF = ['Lorvina', 'Pastela', 'Tovaska', 'Sefona', 'Ondrava', 'Jarvena', 'Dobroslava', 'Hostislava', 'Krasava', 'Mstiborka', 'Zbyhněva', 'Velena', 'Drahuna', 'Ostruna', 'Lubava', 'Kvetuna'];
const SN = ['Kroppwendt', 'Ulbernaskel', 'Vrastomil', 'Trubanec', 'Hlinovar', 'Zelvodny', 'Pelvorad', 'Kvítkopěv', 'Brouskal', 'Pelechran', 'Zvonivec', 'Ořechbuk', 'Tlumivar', 'Šedokvět', 'Mrholec', 'Pazderník',
    'Vlnovous', 'Kořenvít', 'Hrušťák', 'Lopuchal', 'Dřevomil', 'Sklenivar', 'Bučinek', 'Rosomal'];
const PL = ['Wulpendorf', 'Horní Zvonivá', 'Dolní Bukvarov', 'Mrholín', 'Pazderov', 'Kořenná Lhota', 'Sklenná', 'Bučinov', 'Rosomalice', 'Tlumná', 'Šedá Hora', 'Lopuchov', 'Vlnovice', 'Dřevín', 'Hruškovec', 'Brouskov'];
const OCC = ['rolník', 'kovář', 'tkadlec', 'mlynář', 'učitel', 'švec', 'tesař', 'hostinský', 'pekař', 'dělník'];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'ascii'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
function png(w, h, rnd) {
    const row = 1 + w * 3; const raw = Buffer.allocUnsafe(row * h);
    for (let i = 0; i < raw.length; i++) raw[i] = (rnd() * 256) | 0;
    for (let y = 0; y < h; y++) raw[y * row] = 0;
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Write the tree of `N` people to `sink`, in pieces of whole lines; what it holds comes back. */
export function writeGiantGedcom(N, sink, { photos = 'tiny', rich = false, photoKB = 500, onPhoto = () => {} } = {}) {
    let seed = 160160;
    const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const date = (y) => `${1 + Math.floor(rnd() * 28)} ${pick(MON)} ${y}`;
    const surnameOf = (base, sex) => sex === 'F' ? (base.endsWith('ec') ? base.slice(0, -2) + 'cová' : base + 'ová') : base;

    let persons = []; // {id, sex, by, given, sn, famc, fams:[]}
    let families = []; // {id, husb, wife, chil:[], my}
    const person = (sex, by, sn, famc) => { const p = { id: persons.length + 1, sex, by, given: pick(sex === 'M' ? GM : GF), sn, famc, fams: [] }; persons.push(p); return p; };
    const family = (h, w, my) => { const f = { id: families.length + 1, husb: h.id, wife: w.id, chil: [], my }; families.push(f); h.fams.push(f.id); w.fams.push(f.id); return f; };
    const key = (sex, by) => `${sex}${Math.floor(by / 10)}`;
    const CHILDREN = [0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 4, 5];
    const FOUNDERS = Math.max(3, Math.round(N / 4000));

    // Families grow in time (a queue by the year of the marriage), so every line reaches about the same year; the start year is
    // searched so that the youngest generation is born around 2000 whatever N (a real tree: 1600s → today).
    function build(startYear) {
        seed = 160160; persons = []; families = [];
        const singles = new Map(); // waiting for a spouse from another line: ~1/3 of marriages join two lines
        const heap = [];
        const push = (f) => { heap.push(f); let i = heap.length - 1; while (i > 0) { const pa = (i - 1) >> 1; if (heap[pa].my <= heap[i].my) break; [heap[pa], heap[i]] = [heap[i], heap[pa]]; i = pa; } };
        const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l].my < heap[m].my) m = l; if (r < heap.length && heap[r].my < heap[m].my) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
        const founder = (by) => { const sn = pick(SN); push(family(person('M', by, sn), person('F', by + 2, surnameOf(pick(SN), 'F')), by + 24)); };
        for (let k = 0; k < FOUNDERS; k++) founder(startYear + Math.floor(rnd() * 30));
        let maxBy = 0;
        while (persons.length < N) {
            if (!heap.length) founder(startYear + Math.floor(rnd() * 200));
            const f = pop();
            if (f.my > 2015) { if (!heap.length) founder(startYear + Math.floor(rnd() * 200)); continue; }
            const h = persons[f.husb - 1];
            const n = pick(CHILDREN);
            for (let c = 0; c < n && persons.length < N; c++) {
                const sex = rnd() < 0.5 ? 'M' : 'F';
                const by = f.my + 1 + c * 2 + Math.floor(rnd() * 2);
                if (by > 2015) break;
                if (by > maxBy) maxBy = by;
                const ch = person(sex, by, surnameOf(h.sn, sex), f.id);
                f.chil.push(ch.id);
                if (by > 1995 || rnd() < 0.2 || persons.length >= N) continue; // stays single
                const want = key(sex === 'M' ? 'F' : 'M', by);
                const pool = singles.get(want);
                let sp;
                if (pool && pool.length && rnd() < 0.6) sp = pool.pop();
                else if (rnd() < 0.25) { const k2 = key(sex, by); (singles.get(k2) ?? singles.set(k2, []).get(k2)).push(ch); continue; }
                else {
                    const osex = sex === 'M' ? 'F' : 'M';
                    sp = person(osex, by + Math.floor(rnd() * 6) - 2, surnameOf(pick(SN), osex));
                    if (rnd() < 0.3 && persons.length < N - 2) { // the spouse's parents (a short ancestor stub)
                        const ph = person('M', sp.by - 28, pick(SN)); const pw = person('F', sp.by - 26, surnameOf(pick(SN), 'F'));
                        const pf = family(ph, pw, sp.by - 2); pf.chil.push(sp.id); sp.famc = pf.id;
                    }
                }
                const hh = sex === 'M' ? ch : sp; const ww = sex === 'M' ? sp : ch;
                push(family(hh, ww, Math.max(hh.by, ww.by) + 20 + Math.floor(rnd() * 8)));
                if (rnd() < 0.04 && persons.length < N) { // a second marriage
                    const osex = sex === 'M' ? 'F' : 'M';
                    const sp2 = person(osex, by + 3, surnameOf(pick(SN), osex));
                    push(family(sex === 'M' ? ch : sp2, sex === 'M' ? sp2 : ch, by + 35));
                }
            }
        }
        return maxBy;
    }
    let lo = 1000, hi = 1960, startYear = 1600;
    for (let it = 0; it < 14; it++) { // the youngest born ≈ 1995–2015
        const mid = Math.round((lo + hi) / 2); const y = build(mid);
        startYear = mid;
        if (y < 1995) lo = mid; else if (y > 2012) hi = mid; else break;
    }
    const youngest = build(startYear);

    // noise PNG of ≈ photoKB kB, portrait 2:3
    const side = Math.round(Math.sqrt(photoKB * 1024 / 3 / 1.5));
    const PW = side, PH = Math.round(side * 1.5);

    let buf = [];
    const w = (s) => { buf.push(s); if (buf.length > 5000) { sink(buf.join('\n') + '\n'); buf = []; } };
    w('0 HEAD'); w('1 SOUR STROM'); w('1 GEDC'); w('2 VERS 5.5.1'); w('1 CHAR UTF-8');
    let nph = 0, photoBytes = 0;
    for (const p of persons) {
        w(`0 @I${p.id}@ INDI`); w(`1 NAME ${p.given} /${p.sn}/`); w(`1 SEX ${p.sex}`);
        w('1 BIRT'); w(`2 DATE ${date(p.by)}`); w(`2 PLAC ${pick(PL)}`); if (rich) { w(`2 SOUR @S${1 + Math.floor(rnd() * NSRC)}@`); w(`3 PAGE folio ${1 + Math.floor(rnd() * 300)}`); }
        if (p.by < 1930 || (p.by < 1990 && rnd() < 0.3)) { w('1 DEAT'); w(`2 DATE ${date(p.by + 30 + Math.floor(rnd() * 55))}`); w(`2 PLAC ${pick(PL)}`); }
        if (rnd() < 0.3) w(`1 OCCU ${pick(OCC)}`);
        if (rich) {
            const src = () => { w(`2 SOUR @S${1 + Math.floor(rnd() * NSRC)}@`); w(`3 PAGE kniha ${1 + Math.floor(rnd() * 40)}, folio ${1 + Math.floor(rnd() * 300)}, záznam ${1 + Math.floor(rnd() * 30)}`); };
            w('1 BAPM'); w(`2 DATE ${date(p.by)}`); w(`2 PLAC ${pick(PL)}`); src();
            for (let k = 0, n = 1 + Math.floor(rnd() * 3); k < n; k++) { w('1 RESI'); w(`2 DATE ${date(p.by + 20 + k * 10)}`); w(`2 PLAC ${pick(PL)}`); w(`2 ADDR čp. ${1 + Math.floor(rnd() * 120)}`); src(); }
            w(`1 NOTE ${pick(OCC)} v ${pick(PL)}; podle zápisu v matrice ${pick(PL)} uveden jako syn/dcera ${pick(GM)} ${pick(SN)}a, kmotr ${pick(GM)} ${pick(SN)}, ${pick(OCC)} z ${pick(PL)}. Poznámka faráře: zapsáno dodatečně podle výpovědi rodičů a svědků.`);
        }
        if (rnd() < 0.1) w(`1 NOTE Zápis z matriky ${pick(PL)}, kniha ${1 + Math.floor(rnd() * 40)}, folio ${1 + Math.floor(rnd() * 300)}.`);
        if (p.famc) w(`1 FAMC @F${p.famc}@`);
        for (const f of p.fams) w(`1 FAMS @F${f}@`);
        if (photos !== 'none' && p.id % 5 === 0) {
            nph++;
            if (photos === 'tiny') {
                const img = png(8, 8, rnd); photoBytes += img.length;
                w('1 OBJE'); w(`2 FILE data:image/png;base64,${img.toString('base64')}`); w('3 FORM png'); w('4 TYPE photo'); w('2 _PRIM Y');
            } else {
                const img = png(PW, PH, rnd); photoBytes += img.length;
                const sha = crypto.createHash('sha256').update(img).digest('hex');
                onPhoto(sha, img);
                w('1 OBJE'); w('2 FORM png'); w('2 _STROM_KIND photo'); w(`2 FILE strom-image:${sha}`); w('3 _MIME image/png');
                w(`3 _WIDTH ${PW}`); w(`3 _HEIGHT ${PH}`); w(`3 _BYTES ${img.length}`);
            }
        }
    }
    for (const f of families) {
        w(`0 @F${f.id}@ FAM`); w(`1 HUSB @I${f.husb}@`); w(`1 WIFE @I${f.wife}@`);
        if (f.my) { w('1 MARR'); w(`2 DATE ${date(f.my)}`); w(`2 PLAC ${pick(PL)}`); }
        for (const c of f.chil) w(`1 CHIL @I${c}@`);
    }
    if (rich) for (let s = 1; s <= NSRC; s++) { w(`0 @S${s}@ SOUR`); w(`1 TITL Matrika ${pick(PL)} ${1650 + s % 300}–${1700 + s % 300}`); w(`1 AUTH Farní úřad ${pick(PL)}`); w('1 REPO Státní oblastní archiv (smyšlený)'); }
    w('0 TRLR');
    sink(buf.join('\n') + '\n');

    // How connected it is: union-find over the families.
    const par = new Int32Array(persons.length + 1).map((_, i) => i);
    const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
    for (const f of families) { join(f.husb, f.wife); for (const c of f.chil) join(f.husb, c); }
    const comp = new Map(); for (let i = 1; i <= persons.length; i++) { const r = find(i); comp.set(r, (comp.get(r) ?? 0) + 1); }
    const biggest = Math.max(...comp.values());
    return { persons: persons.length, families: families.length, photos: nph, photoBytes, startYear, youngest, components: comp.size, biggest };
}

/** The tree as one text. */
export function giantGedcom(N, o = {}) {
    const parts = [];
    const about = writeGiantGedcom(N, s => { parts.push(s); }, o);
    return { text: parts.join(''), about };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const option = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
    const dir = option('--photos');
    const photoKB = Number(option('--photo-kb') ?? 500);
    const rich = args.includes('--rich');
    const [n, out, photos = 'tiny'] = args.filter(a => a !== '--rich');
    if (!(Number(n) > 0) || !out || !['none', 'tiny', 'ref'].includes(photos) || (photos === 'ref' && !dir)) {
        console.error('usage: node scripts/giant-tree.mjs <persons> <out.ged> [none|tiny|ref] [--rich] [--photos <dir>] [--photo-kb <n>]');
        process.exit(2);
    }
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const fd = fs.openSync(out, 'w');
    const about = writeGiantGedcom(Number(n), s => { fs.writeSync(fd, s); }, { photos, rich, photoKB, onPhoto: (sha, img) => fs.writeFileSync(path.join(dir, `${sha}.png`), img) });
    fs.closeSync(fd);
    console.log(JSON.stringify({ ...about, gedMB: +(fs.statSync(out).size / 1048576).toFixed(1) }));
}
