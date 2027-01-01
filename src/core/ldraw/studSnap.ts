// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Stud snapping: where a part goes so that its underside sits on the studs of
 * another part, as the real bricks would join.
 *
 * Studs are LDraw transforms (see matrix.ts) in the space the editing
 * happens in: origin at the stud's base (on the surface it stands on), -Y
 * along the stud. Every stud primitive (stud.dat and its kin, see
 * isSnapStud) is drawn that way; the geometry worker records them
 * (PartGeometryData.connectors).
 *
 * A part's underside is taken as a lattice of sockets, one stud apart, over
 * its footprint at its bottom (largest Y, LDraw's -Y being up), in line with
 * its own studs. For bricks, plates, tiles and slopes these are exactly where
 * the studs below go in. It is a guess from the part's shape, since parts
 * don't record their sockets: a part narrower than a stud gets one socket in
 * the middle. Where the part has tubes underneath (stud3.dat, stud4.dat and
 * their kin, see isTube), the sockets are at the tubes' open ends instead: a
 * plate with a towball, a dish turned over or a train base with buffers
 * reaches below the place its tubes stand on the studs.
 *
 * It works the other way round too (snapUnder): a part's studs go up into
 * the sockets under another part.
 */
import { compose, inverse, transformPoint } from "./matrix";

export type Vec3 = [number, number, number];

/**
 * The stud primitives a brick goes on (p/): ordinary, open, side (stud2a,
 * studa), round-part, octagonal and patterned studs, and those with a hole
 * at their edge (studh, studhl, studhr: a window or door frame's end). Not the tubes and pins
 * underneath (stud3, stud4, ...), and not Duplo, Quatro or Scala studs, which
 * are another size.
 */
const SNAP_STUDS: ReadonlySet<string> = new Set(
  ["", "2", "2a", "6", "6a", "9", "10", "13", "15", "17", "17a", "26", "a", "el", "h", "hl", "hr", "p01", "x"].map((s) => `stud${s}.dat`),
);

/**
 * Duplo's studs (p/): open and plain ones, the hollow middle one and the
 * one on a tube's top. Twice a stud apart (DUPLO_STUD), and drawn as the
 * others are (origin at its base, -Y along it); a Duplo part goes on them
 * (see Placing.duplo), and on ordinary studs as Duplo does, over four of
 * them.
 */
const DUPLO_STUDS: ReadonlySet<string> = new Set(["7", "7a", "20", "27", "27a", "28", "28a"].map((s) => `stud${s}.dat`));

/** Whether a stud primitive (as a type-1 line names it) is a Duplo one (see DUPLO_STUDS). */
export function isDuploStud(name: string): boolean {
  return DUPLO_STUDS.has(name.toLowerCase().replace(/^stu2/, "stud"));
}

/** Whether a stud primitive (as a type-1 line names it) takes a brick. The old "stu2…" names are moved to "stud…". */
export function isSnapStud(name: string): boolean {
  return SNAP_STUDS.has(name.toLowerCase().replace(/^stu2/, "stud"));
}

/**
 * The tubes under a part that studs go in beside (p/): solid (stud3) and open
 * (stud4), with their variants (no base edges, sloped, filleted, split,
 * square, snap, slot), and the underside cross (stud12). Each is drawn from
 * its top (where it meets the part, at the origin) down its -Y to its open
 * end 4 units along. Not Duplo's (stud8, stud11 and kin).
 */
const TUBE = /^stud(3|3a|4[a-z0-9]*|12|16[a-z]*|18a|21a|22a|23[a-z]*)\.dat$/;

/** Whether a primitive (as a type-1 line names it) is a tube under a part (see TUBE). The old "stu2…" names are moved to "stud…". */
export function isTube(name: string): boolean {
  return TUBE.test(name.toLowerCase().replace(/^stu2/, "stud"));
}

/**
 * The open studs (p/), hollow, that a peg goes down into: the 1 x N plate's or
 * brick's peg between its sockets (see isPeg), or a bar. Plain, for round
 * 2 x 2 parts and for octagonal ones, with and without base edges.
 */
const OPEN_STUDS: ReadonlySet<string> = new Set(["2", "2a", "6", "6a", "17", "17a"].map((s) => `stud${s}.dat`));

/** Whether a stud primitive (as a type-1 line names it) is an open one (see OPEN_STUDS). */
export function isOpenStud(name: string): boolean {
  return OPEN_STUDS.has(name.toLowerCase().replace(/^stu2/, "stud"));
}

/**
 * The solid tube under a 1 x N plate or brick, between its sockets (stud3,
 * stud3a): a peg, that goes down into an open stud (a round 1 x 1 plate with
 * an open stud: the 1 x 2 plate on it centred, half a stud off the grid).
 */
const PEG = /^stud3a?\.dat$/;

/** Whether a primitive (as a type-1 line names it) is a peg under a part (see PEG). */
export function isPeg(name: string): boolean {
  return PEG.test(name.toLowerCase().replace(/^stu2/, "stud"));
}

/** One stud apart, LDU. */
export const STUD = 20;
/** One Duplo stud apart, LDU. */
export const DUPLO_STUD = 40;

/** A part's sockets, in its own space: every (x, z) pair of the two lists, at height y. */
export interface Sockets {
  xs: number[];
  zs: number[];
  y: number;
}

/**
 * A part's sockets from its bounds (part space, studs included), its studs
 * and its tubes (part space, as drawn: see isTube). Along each way, the
 * lattice fills its bounds where they are a whole number of studs across
 * (within 1 LDU), so an offset plate or jumper, its studs half a stud off,
 * goes on the studs its footprint covers; where they aren't, it lines up with
 * its upright studs (those pointing up the part's -Y), and without any, with
 * its bounds' edges. It is at the open ends of its upright tubes (those reaching
 * down its +Y), the lowest of them; without any, at its bottom. `pitch`:
 * how far apart they are (Duplo's: DUPLO_STUD, with its Duplo studs).
 */
export function socketsOf(
  min: Vec3,
  max: Vec3,
  studs: readonly (readonly number[])[],
  tubes: readonly (readonly number[])[] = [],
  pitch = STUD,
): Sockets {
  const upright = studs.find((s) => {
    const len = Math.hypot(s[1], s[4], s[7]);
    return len > 0 && s[4] / len > 0.99;
  });
  const mod = (v: number) => ((v % pitch) + pitch) % pitch;
  // A footprint a whole number of studs across is filled, whatever its studs do: a jumper's are half a stud
  // off it. One that isn't follows the studs: a plate with a clip sticking out at the side.
  const whole = (lo: number, hi: number) => Math.abs((hi - lo) / pitch - Math.round((hi - lo) / pitch)) <= 1 / pitch;
  const phase = (lo: number, hi: number, at: number | undefined) => (at === undefined || whole(lo, hi) ? mod(lo + pitch / 2) : mod(at));
  const phaseX = phase(min[0], max[0], upright?.[9]);
  const phaseZ = phase(min[2], max[2], upright?.[11]);
  const axis = (lo: number, hi: number, phase: number) => {
    const out: number[] = [];
    // Socket centres half a stud in from the edges (1 LDU of slack for parts a little under size).
    for (let v = phase + pitch * Math.ceil((lo + pitch / 2 - 1 - phase) / pitch); v <= hi - pitch / 2 + 1; v += pitch) out.push(v);
    // Narrower than a stud: in the middle (in line with its studs, if it has any).
    if (out.length === 0) out.push(upright ? phase + pitch * Math.round(((lo + hi) / 2 - phase) / pitch) : (lo + hi) / 2);
    return out;
  };
  // A tube's open end: 4 along its -Y, which points down the part's +Y.
  const ends = tubes.filter((t) => -t[4] / (Math.hypot(t[1], t[4], t[7]) || 1) > 0.99).map((t) => t[10] - 4 * t[4]);
  const y = ends.length ? Math.min(max[1], Math.max(...ends)) : max[1];
  return { xs: axis(min[0], max[0], phaseX), zs: axis(min[2], max[2], phaseZ), y };
}

/** Where a part's pegs (isPeg: transforms as drawn, pointing down its +Y) are across its underside, x and z. */
export function pegsOf(pegs: readonly (readonly number[])[]): [number, number][] {
  return pegs.filter((t) => -t[4] / (Math.hypot(t[1], t[4], t[7]) || 1) > 0.99).map((t) => [t[9], t[11]]);
}

/** The part being placed. */
export interface Placing {
  sockets: Sockets;
  /**
   * The point (part space) that should end up nearest the pointer: the point
   * grabbed, or the middle of the underside for a new part.
   */
  handle: Vec3;
  /** Its transform now: the result keeps the turn about the stud closest to it. */
  m: readonly number[];
  /** A Duplo part's: its sockets for Duplo studs, a Duplo stud apart (`sockets`: for ordinary ones). */
  duplo?: Sockets;
  /** Its own studs (part space), to go up into another part's sockets (see snapUnder); its Duplo ones apart. */
  studs?: readonly (readonly number[])[];
  /** Which of its studs are open (see isOpenStud), by index: another part's peg goes down into one (see snapUnder). */
  open?: readonly boolean[];
  /** Its pegs (part space, x and z; see pegsOf): each goes down into an open stud, as a socket goes onto any. */
  pegs?: readonly (readonly [number, number])[];
  duploStuds?: readonly (readonly number[])[];
}

export interface Snap {
  /** The part's new transform. */
  m: number[];
  /** Which stud its socket went on (index into the studs given). */
  stud: number;
}

/** The four quarter turns about Y. */
const TURNS = [
  [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [0, 0, 1, 0, 1, 0, -1, 0, 0],
  [-1, 0, 0, 0, 1, 0, 0, 0, -1],
  [0, 0, -1, 0, 1, 0, 1, 0, 0],
];

/**
 * How much nearer the pointer (squared LDU) a place with all of a part's
 * sockets on studs counts as being than one with none on them: between two
 * places about as near, the one it sits on more studs at (a 2 x 6 brick
 * pointed at a stud of a well 2 studs wide: down in it, not half in its side).
 */
const ON_STUDS = 200;

/** How far (LDU, across the stud's surface) a free place may be from the pointer, when some are taken (see snapToStuds). */
export const FREE_REACH = 60;

/**
 * Where `part` goes on one of `studs` so that its handle is nearest `point`
 * (measured across the stud's surface), with one of its sockets on the stud.
 * Its up (-Y) goes along the stud; of the four quarter turns about it, the
 * one closest to how the part is turned now. Null without studs.
 *
 * With `accept` (collision detection), places it says no to are passed over
 * for the next nearest, up to FREE_REACH from the pointer; null if none will do.
 */
export function snapToStuds(
  part: Placing,
  studs: readonly (readonly number[])[],
  point: Vec3,
  accept?: (m: number[]) => boolean,
  /** Which of `studs` are open (see isOpenStud), by index: the part's pegs go down into those too. */
  open: readonly boolean[] = [],
): Snap | null {
  const { xs, zs, y } = part.sockets;
  const pegs = part.pegs ?? [];
  /** The k values in a list nearest v. */
  const nearest = (list: number[], v: number, k: number) => [...list].sort((a, b) => Math.abs(a - v) - Math.abs(b - v)).slice(0, k);
  const candidates: { cost: number; snap: Snap }[] = [];
  studs.forEach((s, index) => {
    const r = orthonormal(s);
    if (!r) return;
    // The quarter turn closest to the part's own turn (largest trace of R^T R0).
    let rot = r;
    let score = -Infinity;
    for (const t of TURNS) {
      const c = compose([...r, 0, 0, 0], [...t, 0, 0, 0]);
      let d = 0;
      for (let i = 0; i < 9; i++) d += c[i] * part.m[i];
      if (d > score + 1e-9) {
        score = d;
        rot = c.slice(0, 9);
      }
    }
    // The point, in the part's space as it would sit with its origin on the stud.
    const q = transformPoint(inverse([...rot, s[9], s[10], s[11]]), point);
    // The socket that brings the handle nearest it, P = handle - q on the lattice (and, to pass over taken places, the next nearest).
    const k = accept ? 3 : 2;
    // (And the studs at the height pointed at first: a well's, not the rim's above it; not a stud on a side.)
    const off = q[1] * q[1];
    for (const sx of nearest(xs, part.handle[0] - q[0], k))
      for (const sz of nearest(zs, part.handle[2] - q[2], k)) {
        const dx = part.handle[0] - sx - q[0];
        const dz = part.handle[2] - sz - q[2];
        // Socket (sx, y, sz) onto the stud's origin: t = S - R P.
        const t = transformPoint([...rot, 0, 0, 0], [sx, y, sz]);
        candidates.push({ cost: dx * dx + dz * dz + off, snap: { m: [...rot, s[9] - t[0], s[10] - t[1], s[11] - t[2]], stud: index } });
      }
    // Into an open stud: a peg, at the underside's height (its end is flush with it), as a socket.
    if (open[index])
      for (const [px, pz] of pegs) {
        const dx = part.handle[0] - px - q[0];
        const dz = part.handle[2] - pz - q[2];
        const t = transformPoint([...rot, 0, 0, 0], [px, y, pz]);
        candidates.push({ cost: dx * dx + dz * dz + off, snap: { m: [...rot, s[9] - t[0], s[10] - t[1], s[11] - t[2]], stud: index } });
      }
  });
  // Nearest first; of those about as near, the one on more studs (see ON_STUDS); the first of equals (the first stud) wins.
  candidates.sort((a, b) => a.cost - b.cost);
  const near = candidates.filter((c) => c.cost <= candidates[0].cost + ON_STUDS);
  if (near.length > 1) {
    const at = (v: readonly number[]) => v.map((x) => Math.round(x * 10)).join(" ");
    const taken = new Set(studs.map((s) => at(s.slice(9, 12))));
    const openTaken = new Set(studs.filter((_, i) => open[i]).map((s) => at(s.slice(9, 12))));
    for (const c of near) {
      let on = 0;
      for (const sx of xs) for (const sz of zs) if (taken.has(at(transformPoint(c.snap.m, [sx, y, sz])))) on++;
      // A peg in an open stud holds the part as a socket on a stud does.
      for (const [px, pz] of pegs) if (openTaken.has(at(transformPoint(c.snap.m, [px, y, pz])))) on++;
      c.cost -= (ON_STUDS * on) / (xs.length * zs.length + pegs.length);
    }
    candidates.sort((a, b) => a.cost - b.cost);
  }
  if (!accept) return candidates[0]?.snap ?? null;
  for (const c of candidates) {
    if (c.cost > FREE_REACH * FREE_REACH) break;
    if (accept(c.snap.m)) return c.snap;
  }
  return null;
}

/**
 * Where `part` goes so that its `studs` (part space) go up into the sockets
 * under `target` (placed by `target.m`, the same space as `part.m`), with its
 * handle nearest `point`: snapToStuds with the two the other way round, the
 * target onto the part's studs, and that turned back into where the part goes.
 * Of the four quarter turns, the one closest to how the part is turned now.
 */
export function snapUnder(
  part: Placing,
  studs: readonly (readonly number[])[],
  target: { sockets: Sockets; m: readonly number[]; pegs?: readonly (readonly [number, number])[] },
  point: Vec3,
  accept?: (m: number[]) => boolean,
): Snap | null {
  // Where the target sits on the part's studs, in the part's space: r, so that the part goes at target.m r^-1.
  const back = (r: readonly number[]) => compose(target.m, inverse(r));
  const snap = snapToStuds(
    // The target's handle: the point, in its space; it should end up at the part's handle.
    { sockets: target.sockets, pegs: target.pegs, handle: transformPoint(inverse(target.m), point), m: compose(inverse(part.m), target.m) },
    studs,
    part.handle,
    accept && ((r) => accept(back(r))),
    part.open,
  );
  return snap && { m: back(snap.m), stud: snap.stud };
}

/** A stud's rotation with unit, square axes (Gram-Schmidt from Y, then X); null if degenerate. */
function orthonormal(s: readonly number[]): number[] | null {
  const col = (j: number): Vec3 => [s[j], s[3 + j], s[6 + j]];
  const norm = (v: Vec3): Vec3 | null => {
    const l = Math.hypot(...v);
    return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : null;
  };
  const yy = norm(col(1));
  if (!yy) return null;
  const x0 = col(0);
  const d = x0[0] * yy[0] + x0[1] * yy[1] + x0[2] * yy[2];
  const xx = norm([x0[0] - d * yy[0], x0[1] - d * yy[1], x0[2] - d * yy[2]]);
  if (!xx) return null;
  // z = x × y, so (x, y, z) keeps LDraw's handedness.
  const zz: Vec3 = [xx[1] * yy[2] - xx[2] * yy[1], xx[2] * yy[0] - xx[0] * yy[2], xx[0] * yy[1] - xx[1] * yy[0]];
  return [xx[0], yy[0], zz[0], xx[1], yy[1], zz[1], xx[2], yy[2], zz[2]];
}
