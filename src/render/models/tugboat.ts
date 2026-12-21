// Model: harbour tugboat, ASD type (GDD 3.4 and 7.1, Task 37).
//
// Built along +x (the heading), y up from the keel, z across; the pivot
// is the middle of the keel, so the movers layer sinks it by draftM to put
// the waterline on the sea surface. Every size comes from
// src/data/equipment.json (the item's footprint and tugModel); none is
// written here. The few shares below only shape the lines of the hull.
//
// The footprint is the whole boat with its fenders: the hull lies inside it
// by fender.thicknessM all round, and the bow and stern fenders reach the
// footprint's ends (and the bow fender its sides, at the shoulder).
//
// Short and wide: a transom stern with cut corners, straight sides, and a
// round bow (a quarter ellipse each side). A raised forecastle carries the
// deckhouse and, on top of it, the high wheelhouse with windows all round,
// the mast, and two exhaust stacks. The low aft deck has the towing winch
// and the towing post (H-bitt).
//
// - LOD0: the hull in two colors (antifouling below the waterline), the
//   bulwark with its inside face, the decks, thick rubber fenders round the
//   bow and stern, a rubbing band and hung tyres along the sides, the
//   deckhouse with portholes, the wheelhouse with window frames and an
//   overhanging roof, mast and radar, exhausts, winches, towing post,
//   bollards;
// - LOD1: the silhouette: the hull, one dark fender band all round, the
//   decks at the bulwark top, the superstructure as boxes, the mast, the
//   exhausts, and the towing post.
//
// The tugboat has no moving parts.
import * as THREE from 'three';
import type { EquipmentItem, TugModelSpec } from '../../shared/types';
import { TUG } from '../palette';
import { merge, painted, Surface, uprightCylinder, type ModelLods, type Vec3 } from './build';

/** An item with what the model needs. */
export type TugItem = EquipmentItem & { tugModel: TugModelSpec };

export function hasTugModel(item: EquipmentItem): item is TugItem {
  return item.kind === 'tug' && item.tugModel !== undefined;
}

// Hull shape: how much smaller the outline is at the keel and at the
// waterline than at the deck (across, forward of the middle, aft of it).
const KEEL_SHAPE = { across: 0.55, fore: 0.8, aft: 0.93 };
const WATERLINE_SHAPE = { across: 0.98, fore: 0.97, aft: 0.99 };
/** Thickness of the bulwark plate and of the deckhouse roof. */
const PLATE_M = 0.15;
/** The lamp on the mast top. */
const TOP_LIGHT_M = 0.2;

/** The hull's size and where its parts begin along it. */
interface HullFrame {
  halfL: number; // the hull's half length (without the fenders)
  hw: number; // the hull's half width at the deck
  bowX: number; // where the round bow begins
  fcX: number; // the forecastle's aft end (its front wall)
  deckY: number; // main deck at the side
  fcY: number; // forecastle deck
}

function frameOf(item: TugItem): HullFrame {
  const m = item.tugModel;
  const t = m.fender.thicknessM;
  const halfL = item.footprint.lengthM / 2 - t;
  return {
    halfL,
    hw: item.footprint.widthM / 2 - t,
    bowX: halfL - m.bowM,
    fcX: halfL - m.forecastle.lengthM,
    deckY: m.depthM,
    fcY: m.depthM + m.forecastle.heightM,
  };
}

/** One point of the deck outline on the +z side, with its outward normal (plan view). */
interface Station {
  x: number;
  hw: number;
  nx: number;
  nz: number;
}

type Plan = { x: number; z: number };

const unit = (x: number, z: number): Plan => {
  const l = Math.hypot(x, z) || 1;
  return { x: x / l, z: z / l };
};

/** The corner normal between two faces, long enough to keep a thickness all round (a miter). */
function miter(a: Plan, b: Plan): Plan {
  const d = 1 + a.x * b.x + a.z * b.z;
  return { x: (a.x + b.x) / d, z: (a.z + b.z) / d };
}

/** Half width and outward normal of the deck outline at x (the +z side). */
function outlineAt(f: HullFrame, m: TugModelSpec, x: number): Station {
  const c = m.sternCornerM;
  if (x < -f.halfL + c) {
    const n = unit(-1, 1); // the cut corner, at 45 degrees
    return { x, hw: f.hw - c + (x + f.halfL), nx: n.x, nz: n.z };
  }
  if (x <= f.bowX) return { x, hw: f.hw, nx: 0, nz: 1 };
  // A quarter ellipse: x = bowX + bowM sin a, z = hw cos a.
  const s = Math.min(1, (x - f.bowX) / m.bowM);
  const cos = Math.sqrt(1 - s * s);
  const n = unit(s / m.bowM, cos / f.hw);
  return { x, hw: f.hw * cos, nx: n.x, nz: n.z };
}

/** The deck outline from the transom to the bow tip, the forecastle's end among the stations. */
function stations(f: HullFrame, m: TugModelSpec, bowSteps: number): Station[] {
  const c = m.sternCornerM;
  const xs = [-f.halfL, -f.halfL + c, f.bowX];
  for (let i = 1; i <= bowSteps; i++) {
    xs.push(f.bowX + m.bowM * Math.sin(((i / bowSteps) * Math.PI) / 2));
  }
  const inside = f.fcX > -f.halfL + 0.05 && f.fcX < f.halfL - 0.05;
  if (inside && xs.every((x) => Math.abs(x - f.fcX) > 0.05)) xs.push(f.fcX);
  xs.sort((a, b) => a - b);
  const list = xs.map((x) => outlineAt(f, m, x));
  // The two stern corners turn sharply: miter normals there.
  const transom = { x: -1, z: 0 };
  const corner = { x: list[0]!.nx, z: list[0]!.nz };
  const m0 = miter(transom, corner);
  const m1 = miter(corner, { x: 0, z: 1 });
  list[0] = { ...list[0]!, nx: m0.x, nz: m0.z };
  list[1] = { ...list[1]!, nx: m1.x, nz: m1.z };
  return list;
}

/** The hull's outline shrinks below the deck: the scale at height y. */
function shapeAt(y: number, m: TugModelSpec): { across: number; fore: number; aft: number } {
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const mix = (
    p: typeof KEEL_SHAPE,
    q: typeof KEEL_SHAPE,
    t: number,
  ): { across: number; fore: number; aft: number } => ({
    across: lerp(p.across, q.across, t),
    fore: lerp(p.fore, q.fore, t),
    aft: lerp(p.aft, q.aft, t),
  });
  const deck = { across: 1, fore: 1, aft: 1 };
  if (y >= m.depthM) return deck;
  if (y >= m.draftM) return mix(WATERLINE_SHAPE, deck, (y - m.draftM) / (m.depthM - m.draftM));
  return mix(KEEL_SHAPE, WATERLINE_SHAPE, Math.max(0, y) / m.draftM);
}

/** The hull's side at station s, height y, on side (1: +z, -1: -z). */
function hullPoint(s: Station, y: number, side: number, m: TugModelSpec): Vec3 {
  const k = shapeAt(y, m);
  return [s.x * (s.x > 0 ? k.fore : k.aft), y, side * s.hw * k.across];
}

const SIDES = [1, -1] as const;

/**
 * The hull's sides (and transom) between two heights. yLo and yHi may
 * differ per segment (given its middle x): the bulwark top steps up at the
 * forecastle.
 */
function hullBand(
  s: Surface,
  st: Station[],
  m: TugModelSpec,
  yLo: (x: number) => number,
  yHi: (x: number) => number,
): void {
  for (let i = 0; i + 1 < st.length; i++) {
    const a = st[i]!;
    const b = st[i + 1]!;
    const mid = (a.x + b.x) / 2;
    const y0 = yLo(mid);
    const y1 = yHi(mid);
    for (const side of SIDES) {
      s.quad(
        hullPoint(a, y0, side, m),
        hullPoint(b, y0, side, m),
        hullPoint(b, y1, side, m),
        hullPoint(a, y1, side, m),
        [a.nx + b.nx, 0, side * (a.nz + b.nz)],
      );
    }
  }
  const t = st[0]!;
  const y0 = yLo(t.x);
  const y1 = yHi(t.x);
  s.quad(
    hullPoint(t, y0, 1, m),
    hullPoint(t, y0, -1, m),
    hullPoint(t, y1, -1, m),
    hullPoint(t, y1, 1, m),
    [-1, 0, 0],
  );
}

/** Station s moved in by d along its normal (the inside of the bulwark), on side. */
function inner(s: Station, d: number, side: number): Plan {
  return { x: s.x - s.nx * d, z: side * Math.max(0, s.hw - s.nz * d) };
}

/** A flat deck at height y over the stations from..to (inclusive), pulled in by d. */
function deckCap(s: Surface, st: Station[], from: number, to: number, d: number, y: number): void {
  const ring: Plan[] = [];
  for (let i = from; i <= to; i++) ring.push(inner(st[i]!, d, 1));
  for (let i = to; i >= from; i--) {
    const p = inner(st[i]!, d, -1);
    const last = ring[ring.length - 1]!;
    if (Math.abs(p.x - last.x) > 1e-6 || Math.abs(p.z - last.z) > 1e-6) ring.push(p);
  }
  const c = ring.reduce(
    (acc, p) => ({ x: acc.x + p.x / ring.length, z: acc.z + p.z / ring.length }),
    {
      x: 0,
      z: 0,
    },
  );
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    s.tri([c.x, y, c.z], [p.x, y, p.z], [q.x, y, q.z], [0, 1, 0]);
  }
}

/**
 * A band of rubber round the hull: along the stations (plan points with
 * their outward normals), from y0 to y1, thick outward. Its base follows
 * the hull at each height; the outer face, top, bottom, and both ends.
 */
function fenderBand(
  s: Surface,
  points: { st: Station; side: number; n: Plan }[],
  m: TugModelSpec,
  thick: number,
  y0: number,
  y1: number,
  closed = false,
): void {
  const at = (i: number, y: number, out: boolean): Vec3 => {
    const p = points[i]!;
    const base = hullPoint(p.st, y, p.side, m);
    const d = out ? thick : 0;
    return [base[0] + p.n.x * d, y, base[2] + p.n.z * d];
  };
  const n = points.length;
  const segments = closed ? n : n - 1;
  for (let k = 0; k < segments; k++) {
    const i = k;
    const j = (k + 1) % n;
    const out: Vec3 = [points[i]!.n.x + points[j]!.n.x, 0, points[i]!.n.z + points[j]!.n.z];
    s.quad(at(i, y0, true), at(j, y0, true), at(j, y1, true), at(i, y1, true), out);
    s.quad(at(i, y1, false), at(j, y1, false), at(j, y1, true), at(i, y1, true), [0, 1, 0]);
    s.quad(at(i, y0, false), at(j, y0, false), at(j, y0, true), at(i, y0, true), [0, -1, 0]);
  }
  if (!closed && n > 1) {
    // The end faces look along the band, away from it.
    for (const [i, j] of [
      [0, 1],
      [n - 1, n - 2],
    ] as const) {
      const a = at(i, y0, false);
      const b = at(j, y0, false);
      const along: Vec3 = [a[0] - b[0], 0, a[2] - b[2]];
      s.quad(a, at(i, y0, true), at(i, y1, true), at(i, y1, false), along);
    }
  }
}

/** Plan points of the stations on one side, with their own normals. */
const onSide = (list: Station[], side: number) =>
  list.map((st) => ({ st, side, n: { x: st.nx, z: side * st.nz } }));

/** All stations round the boat: the +z side from the stern to the bow, the -z side back. */
function ringPoints(st: Station[]): { st: Station; side: number; n: Plan }[] {
  const plus = onSide(st, 1);
  const minus = onSide(st.slice(0, -1), -1).reverse(); // the tip once
  return [...plus, ...minus];
}

const box = (min: Vec3, max: Vec3, color: number, skip: Parameters<Surface['box']>[2] = []) =>
  new Surface(color).box(min, max, skip).geometry();

/** A box centered on (x, z), from y0 up, without its bottom. */
const block = (
  x: number,
  z: number,
  lx: number,
  lz: number,
  y0: number,
  h: number,
  color: number,
) => box([x - lx / 2, y0, z - lz / 2], [x + lx / 2, y0 + h, z + lz / 2], color, ['ny']);

/** A cylinder lying across (its axis along z), centered at (x, y, z). */
function crossCylinder(
  r: number,
  w: number,
  x: number,
  y: number,
  z: number,
  color: number,
  seg: number,
) {
  const g = new THREE.CylinderGeometry(r, r, w, seg);
  g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return painted(g, color);
}

/** The hull: sides, bulwark, decks, forecastle front, and the fenders. */
function hull(item: TugItem, near: boolean): THREE.BufferGeometry[] {
  const m = item.tugModel;
  const f = frameOf(item);
  const st = stations(f, m, near ? 8 : 4);
  // The forecastle's front station (none: a flush deck).
  const fc = st.findIndex((s) => Math.abs(s.x - f.fcX) < 0.06);
  const k = fc < 0 ? st.length - 1 : fc;
  const fore = (x: number) => fc >= 0 && x > f.fcX;
  const deckAt = (x: number) => (fore(x) ? f.fcY : f.deckY);
  const topAt = (x: number) => deckAt(x) + m.bulwarkM;
  const parts: THREE.BufferGeometry[] = [];

  const bottom = new Surface(TUG.bottom);
  const topside = new Surface(TUG.topside);
  const deck = new Surface(TUG.deck);
  const inside = new Surface(TUG.bulwarkInside);
  const rubber = new Surface(TUG.rubber);
  const t = m.fender.thicknessM;

  if (near) {
    hullBand(
      bottom,
      st,
      m,
      () => 0,
      () => m.draftM,
    );
    hullBand(topside, st, m, () => m.draftM, topAt);
    // The bulwark's inside face and its top.
    for (let i = 0; i + 1 < st.length; i++) {
      const a = st[i]!;
      const b = st[i + 1]!;
      const mid = (a.x + b.x) / 2;
      const y0 = deckAt(mid);
      const y1 = topAt(mid);
      for (const side of SIDES) {
        const p = inner(a, PLATE_M, side);
        const q = inner(b, PLATE_M, side);
        const into: Vec3 = [-(a.nx + b.nx), 0, -side * (a.nz + b.nz)];
        inside.quad([p.x, y0, p.z], [q.x, y0, q.z], [q.x, y1, q.z], [p.x, y1, p.z], into);
        topside.quad(
          [a.x, y1, side * a.hw],
          [b.x, y1, side * b.hw],
          [q.x, y1, q.z],
          [p.x, y1, p.z],
          [0, 1, 0],
        );
      }
    }
    // The transom's inside and top.
    const s0 = st[0]!;
    const pl = inner(s0, PLATE_M, 1);
    const mi = inner(s0, PLATE_M, -1);
    const y1 = topAt(s0.x);
    inside.quad(
      [pl.x, f.deckY, pl.z],
      [mi.x, f.deckY, mi.z],
      [mi.x, y1, mi.z],
      [pl.x, y1, pl.z],
      [1, 0, 0],
    );
    topside.quad(
      [s0.x, y1, s0.hw],
      [s0.x, y1, -s0.hw],
      [mi.x, y1, mi.z],
      [pl.x, y1, pl.z],
      [0, 1, 0],
    );
    deckCap(deck, st, 0, k, PLATE_M, f.deckY);
    if (fc >= 0) {
      deckCap(deck, st, k, st.length - 1, PLATE_M, f.fcY);
      // The forecastle's front wall across the deck, and the bulwark's step at its sides.
      const a = st[k]!;
      const p = inner(a, PLATE_M, 1);
      inside.quad(
        [p.x, f.deckY, p.z],
        [p.x, f.deckY, -p.z],
        [p.x, f.fcY, -p.z],
        [p.x, f.fcY, p.z],
        [-1, 0, 0],
      );
      for (const side of SIDES) {
        const q = inner(a, PLATE_M, side);
        topside.quad(
          [a.x, f.deckY + m.bulwarkM, side * a.hw],
          [q.x, f.deckY + m.bulwarkM, q.z],
          [q.x, f.fcY + m.bulwarkM, q.z],
          [a.x, f.fcY + m.bulwarkM, side * a.hw],
          [-1, 0, 0],
        );
      }
    }

    // Fenders. Round the bow: a thick rubber band at the top, block fenders under it.
    const bow = st.filter((s) => s.x >= f.bowX - 1e-6);
    const bowPoints = [...onSide(bow, -1), ...onSide(bow.slice(0, -1), 1).reverse()];
    const bowTop = f.fcY + m.bulwarkM / 2;
    fenderBand(rubber, bowPoints, m, t, bowTop - m.fender.heightM, bowTop);
    fenderBand(rubber, bowPoints, m, t * 0.6, m.draftM + 0.3, bowTop - m.fender.heightM);
    // Round the stern: over the transom and the cut corners.
    const sternTop = f.deckY + m.bulwarkM / 2;
    const corner = { x: st[0]!.nx, z: st[0]!.nz };
    const c = unit(-1, 1);
    const sternPoints = [
      { st: st[1]!, side: -1, n: { x: c.x, z: -c.z } },
      { st: st[0]!, side: -1, n: { x: corner.x, z: -corner.z } },
      { st: st[0]!, side: 1, n: corner },
      { st: st[1]!, side: 1, n: c },
    ];
    fenderBand(rubber, sternPoints, m, t, sternTop - m.fender.heightM, sternTop);
    // The rubbing band along each side, at the main deck, between the two.
    const sides = st.filter((s) => s.x >= st[1]!.x - 1e-6 && s.x <= f.bowX + 1e-6);
    for (const side of SIDES) {
      fenderBand(rubber, onSide(sides, side), m, m.fender.stripM, f.deckY - 0.45, f.deckY);
    }
  } else {
    hullBand(
      bottom,
      st,
      m,
      () => 0,
      () => m.draftM,
    );
    hullBand(topside, st, m, () => m.draftM, topAt);
    // Far away the decks lie at the bulwark top.
    deckCap(deck, st, 0, k, 0, f.deckY + m.bulwarkM);
    if (fc >= 0) {
      deckCap(deck, st, k, st.length - 1, 0, f.fcY + m.bulwarkM);
      const a = st[k]!;
      const y0 = f.deckY + m.bulwarkM;
      const y1 = f.fcY + m.bulwarkM;
      inside.quad([a.x, y0, a.hw], [a.x, y0, -a.hw], [a.x, y1, -a.hw], [a.x, y1, a.hw], [-1, 0, 0]);
    }
    // One dark band all round: the fenders.
    const y1 = f.deckY + m.bulwarkM / 2;
    fenderBand(rubber, ringPoints(st), m, t, y1 - m.fender.heightM, y1, true);
  }
  for (const surface of [bottom, topside, deck, inside, rubber]) {
    const g = surface.geometry();
    if (g.getAttribute('position').count > 0) parts.push(g);
    else g.dispose();
  }

  // Tyres hung on the bulwark along the straight sides (not over the forecastle's step).
  if (near) {
    const r = m.fender.tyreM / 2;
    const w = m.fender.tyreWidthM;
    const from = -f.halfL + m.sternCornerM;
    const n = Math.floor((f.bowX - from) / m.fender.tyreSpacingM);
    for (let i = 0; i < n; i++) {
      const x = from + m.fender.tyreSpacingM * (i + 0.5);
      if (fc >= 0 && Math.abs(x - f.fcX) < r + 0.3) continue;
      const y = deckAt(x) + m.bulwarkM / 2;
      for (const side of SIDES) {
        parts.push(crossCylinder(r, w, x, y, side * (f.hw + w / 2), TUG.tyre, 8));
      }
    }
  }
  return parts;
}

/** Deck fittings: towing post, winches, bollards (LOD0); the towing post only (LOD1). */
function fittings(item: TugItem, near: boolean): THREE.BufferGeometry[] {
  const m = item.tugModel;
  const f = frameOf(item);
  const parts: THREE.BufferGeometry[] = [];
  const p = m.towingPost;
  const post = 0.5;
  if (!near) {
    parts.push(block(p.forwardM, 0, post, p.widthM + post, f.deckY, p.heightM, TUG.towingPost));
    return parts;
  }
  // The H-bitt: two posts and a cross bar near their top.
  for (const side of SIDES) {
    parts.push(
      block(p.forwardM, (side * p.widthM) / 2, post, post, f.deckY, p.heightM, TUG.towingPost),
    );
  }
  parts.push(
    box(
      [p.forwardM - 0.18, f.deckY + p.heightM * 0.72, -p.widthM / 2 - 0.35],
      [p.forwardM + 0.18, f.deckY + p.heightM * 0.72 + 0.32, p.widthM / 2 + 0.35],
      TUG.towingPost,
    ),
  );
  // The towing winch: a base, two side frames, and the drum across.
  const w = m.winch;
  parts.push(block(w.forwardM, 0, w.lengthM, w.widthM, f.deckY, 0.3, TUG.winch));
  for (const side of SIDES) {
    parts.push(
      block(
        w.forwardM,
        (side * (w.widthM - 0.2)) / 2,
        w.lengthM * 0.8,
        0.2,
        f.deckY + 0.3,
        w.heightM - 0.3,
        TUG.winch,
      ),
    );
  }
  const drumR = (w.heightM - 0.3) / 2 - 0.05;
  parts.push(
    crossCylinder(
      drumR,
      w.widthM - 0.4,
      w.forwardM,
      f.deckY + 0.3 + drumR + 0.05,
      0,
      TUG.bollard,
      10,
    ),
  );
  // A smaller winch on the forecastle, ahead of the deckhouse.
  const dh = m.deckhouse;
  const bowWinchX = dh.forwardM + dh.lengthM / 2 + w.lengthM * 0.8;
  parts.push(
    block(bowWinchX, 0, w.lengthM * 0.7, w.widthM * 0.6, f.fcY, w.heightM * 0.7, TUG.winch),
  );
  // Bollards (two short posts, closed on top): at each stern corner, and on
  // the forecastle ahead of the deckhouse.
  const bollard = (x: number, z: number, y: number) => {
    for (const dx of [-0.35, 0.35]) {
      const g = new THREE.CylinderGeometry(0.18, 0.18, 0.55, 8);
      g.translate(x + dx, y + 0.275, z);
      parts.push(painted(g, TUG.bollard));
    }
  };
  const foreX = dh.forwardM + dh.lengthM / 2 + 0.8;
  const foreHw = outlineAt(f, m, foreX + 0.35).hw;
  for (const side of SIDES) {
    bollard(-f.halfL + m.sternCornerM + 1, side * (f.hw - 0.9), f.deckY);
    bollard(foreX, side * (foreHw - 0.9), f.fcY);
  }
  return parts;
}

/** The deckhouse, the wheelhouse, the mast, and the exhausts. */
function superstructure(item: TugItem, near: boolean): THREE.BufferGeometry[] {
  const m = item.tugModel;
  const f = frameOf(item);
  const dh = m.deckhouse;
  const wh = m.wheelhouse;
  const parts: THREE.BufferGeometry[] = [];
  const roofY = f.fcY + dh.heightM; // top of the deckhouse
  const whY = roofY + PLATE_M; // the wheelhouse stands on the roof plate
  const whRoofT = 0.25;
  const sillY = whY + wh.heightM - whRoofT - wh.windowM;
  const whTop = whY + wh.heightM;

  parts.push(block(dh.forwardM, 0, dh.lengthM, dh.widthM, f.fcY, dh.heightM, TUG.house));
  const over = near ? 0.15 : 0;
  parts.push(
    block(dh.forwardM, 0, dh.lengthM + over * 2, dh.widthM + over * 2, roofY, PLATE_M, TUG.roof),
  );
  // The wheelhouse: the wall under the windows, the window band, the roof over it.
  parts.push(block(wh.forwardM, 0, wh.lengthM, wh.widthM, whY, sillY - whY, TUG.house));
  parts.push(block(wh.forwardM, 0, wh.lengthM, wh.widthM, sillY, wh.windowM, TUG.window));
  const roofOver = near ? 0.4 : 0.2;
  parts.push(
    block(
      wh.forwardM,
      0,
      wh.lengthM + roofOver * 2,
      wh.widthM + roofOver * 2,
      whTop - whRoofT,
      whRoofT,
      TUG.roof,
    ),
  );

  // The mast on the wheelhouse roof, aft of its middle.
  const mastX = wh.forwardM - wh.lengthM * 0.25;
  if (near) {
    parts.push(uprightCylinder(0.12, whTop, whTop + m.mast.heightM, mastX, 0, TUG.mast, 6));
    const yardY = whTop + m.mast.heightM * 0.7;
    parts.push(box([mastX - 0.08, yardY, -1.3], [mastX + 0.08, yardY + 0.12, 1.3], TUG.mast));
    parts.push(block(mastX, 0, 0.3, 0.3, whTop + m.mast.heightM, TOP_LIGHT_M, TUG.exhaustTop));
    // The radar: a scanner bar on a short pedestal at the roof's front.
    const radarX = wh.forwardM + wh.lengthM * 0.25;
    parts.push(uprightCylinder(0.15, whTop, whTop + 0.5, radarX, 0, TUG.mast, 6));
    parts.push(block(radarX, 0, 0.3, 2.4, whTop + 0.5, 0.2, TUG.exhaustTop));
  } else {
    parts.push(block(mastX, 0, 0.25, 0.25, whTop, m.mast.heightM + TOP_LIGHT_M, TUG.mast));
  }

  // Two exhaust stacks behind the wheelhouse, a dark band at the top.
  const ex = m.exhaust;
  const exX = wh.forwardM - wh.lengthM / 2 - ex.diameterM;
  const exZ = dh.widthM / 2 - ex.diameterM;
  for (const side of SIDES) {
    const z = side * exZ;
    if (near) {
      parts.push(
        uprightCylinder(ex.diameterM / 2, roofY, roofY + ex.heightM - 0.35, exX, z, TUG.exhaust, 8),
      );
      const top = new THREE.CylinderGeometry(ex.diameterM / 2, ex.diameterM / 2, 0.35, 8);
      top.translate(exX, roofY + ex.heightM - 0.175, z);
      parts.push(painted(top, TUG.exhaustTop));
    } else {
      parts.push(block(exX, z, ex.diameterM, ex.diameterM, roofY, ex.heightM, TUG.exhaust));
    }
  }

  if (near) {
    // Window frames: thin posts across the window band, on each face.
    const postY0 = sillY;
    const postY1 = sillY + wh.windowM;
    const out = 0.03;
    const fx = wh.widthM / 4;
    for (let i = 1; i < 4; i++) {
      const z = -wh.widthM / 2 + fx * i;
      for (const end of SIDES) {
        const x = wh.forwardM + end * (wh.lengthM / 2 + out);
        parts.push(box([x - 0.05, postY0, z - 0.07], [x + 0.05, postY1, z + 0.07], TUG.house));
      }
    }
    const fl = wh.lengthM / 3;
    for (let i = 1; i < 3; i++) {
      const x = wh.forwardM - wh.lengthM / 2 + fl * i;
      for (const side of SIDES) {
        const z = side * (wh.widthM / 2 + out);
        parts.push(box([x - 0.07, postY0, z - 0.05], [x + 0.07, postY1, z + 0.05], TUG.house));
      }
    }
    // Portholes along the deckhouse sides, and a door at its aft end.
    const holes = 4;
    for (let i = 0; i < holes; i++) {
      const x = dh.forwardM - dh.lengthM / 2 + (dh.lengthM / holes) * (i + 0.5);
      const y = f.fcY + dh.heightM * 0.62;
      for (const side of SIDES) {
        const z = side * (dh.widthM / 2 + 0.02);
        parts.push(box([x - 0.25, y - 0.25, z - 0.03], [x + 0.25, y + 0.25, z + 0.03], TUG.window));
      }
    }
    const doorX = dh.forwardM - dh.lengthM / 2 - 0.03;
    parts.push(box([doorX - 0.03, f.fcY, -0.45], [doorX + 0.03, f.fcY + 1.9, 0.45], TUG.winch));
  }
  return parts;
}

/** The tugboat model: both LODs from the item's footprint and tugModel. */
export function buildTugboatModel(item: TugItem): ModelLods {
  const lod = (near: boolean) =>
    merge([...hull(item, near), ...fittings(item, near), ...superstructure(item, near)]);
  return { lod0: lod(true), lod1: lod(false) };
}

/** Keel to the top of the mast. */
export function tugHeightM(item: TugItem): number {
  const m = item.tugModel;
  return (
    m.depthM +
    m.forecastle.heightM +
    m.deckhouse.heightM +
    PLATE_M +
    m.wheelhouse.heightM +
    m.mast.heightM +
    TOP_LIGHT_M
  );
}
