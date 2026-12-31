/**
 * The choice of the lines left out in step 7, as plain as it can be: after
 * every omission all violations are found anew and every candidate is scored
 * against all lines. The reference omitUnroutableDrops (which keeps the
 * violations up to date instead) must agree with, pick by pick.
 */

import { PersonId } from '../../../types.js';
import { Connection, LayoutModel, SpouseLine, UnionNode } from '../../pipeline/types.js';
import { LineViolation, SegmentIndex, connectionSegments, layoutSegments } from '../../pipeline/line-geometry.js';

interface OmitCandidate {
    conn: Connection;
    childId: PersonId | null;
}

interface ScoredOmission {
    c: OmitCandidate;
    score: number;
    onLine: boolean;
    dist: number;
    single: boolean;
}

/** Leaves the lines out in place; returns the picks ("union -> child", "union -> *" for a whole line). */
export function omitByFullRecount(
    connections: Connection[], spouseLines: SpouseLine[], model: LayoutModel, focusPersonId: PersonId | undefined
): string[] {
    const check = () => {
        const index = new SegmentIndex(layoutSegments({ connections, spouseLines }));
        return { index, violations: index.violations() };
    };
    let { index, violations } = check();
    const { line, distance } = focusRelations(model, focusPersonId);
    const picks: string[] = [];
    const initial = violations.length;
    for (let round = 0; round < initial && violations.length > 0; round++) {
        const pick = bestOmission(connections, index, violations, line, distance);
        if (!pick) break;
        const { conn, childId } = pick;
        picks.push(`${conn.unionId} -> ${childId ?? '*'}`);
        const rest = childId === null ? null : withoutDrop(conn, childId);
        if (rest) Object.assign(conn, rest); else connections.splice(connections.indexOf(conn), 1);
        ({ index, violations } = check());
    }
    return picks;
}

function bestOmission(
    connections: Connection[],
    index: SegmentIndex,
    violations: LineViolation[],
    focusLine: ReadonlySet<PersonId>,
    distance: ReadonlyMap<PersonId, number>
): OmitCandidate | null {
    const byUnion = new Map<string, Connection>();
    for (const conn of connections) byUnion.set(String(conn.unionId), conn);

    // Violations each line is in, and the candidates
    const involved = new Map<string, number>();
    const candidates = new Map<string, OmitCandidate>();
    const add = (conn: Connection, childId: PersonId) => {
        const key = `${conn.unionId}\u0000${childId}`;
        if (!candidates.has(key)) candidates.set(key, { conn, childId });
    };
    for (const v of violations) {
        const owners = new Set<string>();
        for (const seg of [v.a, v.b]) {
            if (seg.kind === 'spouse') continue;
            const conn = byUnion.get(seg.owner);
            if (!conn) continue;
            owners.add(seg.owner);
            if (seg.kind === 'drop' && seg.childId) add(conn, seg.childId);
            else for (const drop of conn.drops) add(conn, drop.personId);
        }
        for (const owner of owners) involved.set(owner, (involved.get(owner) ?? 0) + 1);
    }

    let best: ScoredOmission | null = null;
    for (const c of candidates.values()) {
        const owner = String(c.conn.unionId);
        const rest = withoutDrop(c.conn, c.childId!);
        let after = 0;
        if (rest) for (const seg of connectionSegments(rest)) after += index.countViolationsWith(seg, owner);
        const score = (involved.get(owner) ?? 0) - after;
        if (score <= 0) continue;
        const entry = {
            c, score,
            onLine: focusLine.has(c.childId!),
            dist: distance.get(c.childId!) ?? Number.MAX_SAFE_INTEGER,
            single: c.conn.drops.length === 1
        };
        if (!best || betterOmission(entry, best)) best = entry;
    }
    if (best && !best.onLine) return best.c;

    // No drop off the focus's line helps on its own: the whole line of an
    // involved family (all its violations go with it), the one with the
    // fewest drops on the focus's line, then the fewest drops, then the most
    // violations cleared, by union id. It is taken over a single drop on the
    // focus's line only when none of its own drops is on that line.
    let whole: { conn: Connection; onLine: number; drops: number; score: number } | null = null;
    for (const [owner, count] of involved) {
        const conn = byUnion.get(owner)!;
        if (conn.drops.length < 2) continue; // the same as its one drop
        const entry = { conn, onLine: conn.drops.filter(d => focusLine.has(d.personId)).length, drops: conn.drops.length, score: count };
        if (!whole || betterWholeLine(entry, whole)) whole = entry;
    }
    if (whole && (!best || whole.onLine === 0)) return { conn: whole.conn, childId: null };
    return best?.c ?? null;
}

function betterWholeLine(
    a: { conn: Connection; onLine: number; drops: number; score: number },
    b: { conn: Connection; onLine: number; drops: number; score: number }
): boolean {
    if (a.onLine !== b.onLine) return a.onLine < b.onLine;
    if (a.drops !== b.drops) return a.drops < b.drops;
    if (a.score !== b.score) return a.score > b.score;
    return String(a.conn.unionId) < String(b.conn.unionId);
}

function betterOmission(a: ScoredOmission, b: ScoredOmission): boolean {
    if (a.onLine !== b.onLine) return !a.onLine;
    if (a.score !== b.score) return a.score > b.score;
    if (a.dist !== b.dist) return a.dist > b.dist;
    if (a.single !== b.single) return a.single;
    const au = String(a.c.conn.unionId), bu = String(b.c.conn.unionId);
    if (au !== bu) return au < bu;
    return a.c.childId! < b.c.childId!;
}

function withoutDrop(conn: Connection, childId: PersonId): Connection | null {
    const drops = conn.drops.filter(d => d.personId !== childId).map(d => ({ ...d }));
    if (drops.length === 0) return null;
    const branchLeftX = Math.min(...drops.map(d => d.x));
    const branchRightX = Math.max(...drops.map(d => d.x));
    const connectorToX = conn.stemX < branchLeftX ? branchLeftX
        : conn.stemX > branchRightX ? branchRightX : conn.stemX;
    return { ...conn, drops, branchLeftX, branchRightX, connectorFromX: conn.stemX, connectorToX };
}

function focusRelations(model: LayoutModel, focusPersonId: PersonId | undefined):
    { line: Set<PersonId>; distance: Map<PersonId, number> } {
    const line = new Set<PersonId>();
    const distance = new Map<PersonId, number>();
    if (!focusPersonId || !model.persons.has(focusPersonId)) return { line, distance };

    const unionsOf = new Map<PersonId, UnionNode[]>();
    for (const union of model.unions.values()) {
        for (const pid of [union.partnerA, union.partnerB]) {
            if (!pid) continue;
            const list = unionsOf.get(pid);
            if (list) list.push(union); else unionsOf.set(pid, [union]);
        }
    }
    const parentUnion = (pid: PersonId): UnionNode | undefined => {
        const uid = model.childToParentUnion.get(pid);
        return uid ? model.unions.get(uid) : undefined;
    };

    line.add(focusPersonId);
    const up: PersonId[] = [focusPersonId];
    while (up.length > 0) {
        const u = parentUnion(up.pop()!);
        if (!u) continue;
        for (const pid of [u.partnerA, u.partnerB]) {
            if (pid && !line.has(pid)) { line.add(pid); up.push(pid); }
        }
    }
    const down: PersonId[] = [focusPersonId];
    const seen = new Set<PersonId>(down);
    while (down.length > 0) {
        for (const u of unionsOf.get(down.pop()!) ?? []) {
            for (const cid of u.childIds) {
                if (seen.has(cid)) continue;
                seen.add(cid);
                line.add(cid);
                down.push(cid);
            }
        }
    }

    distance.set(focusPersonId, 0);
    const queue: PersonId[] = [focusPersonId];
    for (let head = 0; head < queue.length; head++) {
        const pid = queue[head];
        const d = distance.get(pid)!;
        const next: PersonId[] = [];
        for (const u of unionsOf.get(pid) ?? []) {
            if (u.partnerA) next.push(u.partnerA);
            if (u.partnerB) next.push(u.partnerB);
            next.push(...u.childIds);
        }
        const pu = parentUnion(pid);
        if (pu) {
            if (pu.partnerA) next.push(pu.partnerA);
            if (pu.partnerB) next.push(pu.partnerB);
            next.push(...pu.childIds);
        }
        for (const n of next) {
            if (distance.has(n)) continue;
            distance.set(n, d + 1);
            queue.push(n);
        }
    }
    return { line, distance };
}
