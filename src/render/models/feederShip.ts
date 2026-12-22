// Model: feeder container ship (GDD 3.1 and 7.1, Task 34).
//
// Built along +x (the bow), y up from 0 at the keel, z across, centered on
// x and z: the pivot is the middle of the keel. The ships layer lowers it
// by the draft, so the waterline is at the sea surface. Every size comes
// from src/data/ships.json (the class, its stowage, and its model spec),
// none is written here; the few shares (like where along the bow a
// station lies) only shape the lines.
//
// LOD0 (near):
// - the hull, lofted through stations: a raked stem that narrows over
//   bowLengthM (finer below the deck), a transom stern whose bottom rises
//   toward it, a chamfered bilge, the antifouling color below the
//   waterline (plus bootTopM) and the topside color above;
// - the main deck with a hatch opening per 40 ft bay, a coaming round each
//   opening, and inside each hold the walls, the floor (the double
//   bottom), and the cell guides at the corners of every row, so the
//   containers in an open hold show from above;
// - the forecastle with its bulwark and a light mast;
// - the deckhouse at the stern: decks with window bands, a wider bridge
//   deck (the wings) with its window band, a light mast on its roof, and
//   the funnel behind it.
// LOD1 (far): the hull silhouette, the deck with its openings and plain
// holds, the forecastle, the deckhouse, and the funnel.
//
// The hatch covers are parts (moving parts, docs/architecture.md "Model
// 3D prosedural" 7): parts.hatch0 .. hatchN, from the bow, each a group
// with an 'lod0' and an 'lod1' mesh, placed where it lies closed (on its
// coaming). The layer moves them by the sim's hatch states.
import * as THREE from 'three';
import { CONTAINER_LENGTH_M } from '../../shared/geometry';
import { bay40X, hatchCoverM, hatchOpeningM, rowPitchM } from '../../shared/shipStowage';
import type { ShipClass, ShipModelSpec } from '../../shared/types';
import { FEEDER } from '../palette';
import { merge, modelMaterial, painted, Surface, uprightCylinder, type ModelLods } from './build';

type Spec = ShipClass & { model: ShipModelSpec };

/** One point of the hull outline at a height: where it is along, and its half width. */
interface HullPoint {
  x: number;
  hw: number;
}

/** Room between the foremost hold (its coaming) and the hull where the bow starts, m. */
const HOLD_CLEAR_M = 1;

/**
 * Where the bow may start narrowing at the hold heights: just forward of
 * the foremost hold, so the holds (walls, cell guides, coaming) stay
 * inside the full-width hull.
 */
export function holdFrontX(c: Spec): number {
  if (c.stowage.bays40 === 0) return -Infinity;
  const st = c.stowage;
  const open = hatchOpeningM(st);
  const overhang = Math.min(st.hatchMarginM, (hatchCoverM(st).lengthM - open.lengthM) / 2);
  return bay40X(c, 0) + open.lengthM / 2 + overhang + HOLD_CLEAR_M;
}

/**
 * The hull at station x and height y: the half width there, and x pulled
 * back to the stem or the stern where the hull ends earlier at that height.
 * From the hold floor up, the bow narrows only forward of the holds
 * (holdFrontX): the parallel body runs on to there.
 */
export function hullPoint(c: Spec, x: number, y: number): HullPoint {
  const m = c.model;
  const half = c.beamM / 2;
  const up = Math.min(1, y / m.depthM); // 0 at the keel, 1 at the deck
  const waterline = c.draftM + m.bootTopM;
  // The flat bottom is narrower: the bilge turns over the double bottom's height.
  let hw = y <= 0 ? half - m.doubleBottomM : half;
  // Bow: a raked stem, the hull finer below.
  const stemX = c.lengthM / 2 - m.stemRakeM * (1 - up);
  let bowLen = m.bowLengthM * (1 + 0.5 * (1 - up));
  if (y >= m.doubleBottomM - 1e-6) bowLen = Math.min(bowLen, stemX - holdFrontX(c));
  let px = Math.min(x, stemX);
  const d = stemX - px;
  if (d < bowLen) {
    const t = d / bowLen;
    hw *= 1 - (1 - t) * (1 - t);
  }
  // Stern: the transom at the waterline and above; below it the bottom rises to it.
  const below = Math.max(0, 1 - y / waterline);
  px = Math.max(px, -c.lengthM / 2 + m.sternLengthM * 0.5 * below);
  const e = px + c.lengthM / 2;
  if (e < m.sternLengthM) {
    const t = e / m.sternLengthM;
    const transom = (m.transomBeamM / 2) * (1 - below);
    hw = transom + (hw - transom) * (1 - (1 - t) * (1 - t));
  }
  return { x: px, hw: Math.max(0, hw) };
}

/** Stations along the hull, stern to bow: more of them near the ends for the near model. */
function stations(c: Spec, near: boolean): number[] {
  const m = c.model;
  const L = c.lengthM;
  const stern = (near ? [0, 0.25, 0.5, 0.75, 1] : [0, 1]).map((f) => -L / 2 + f * m.sternLengthM);
  const bowStart = m.stemRakeM + m.bowLengthM * 1.5; // the finest bow line (at the keel)
  const bow = (near ? [0, 0.35, 0.6, 0.8, 0.92, 1] : [0, 0.5, 0.85, 1]).map(
    (f) => L / 2 - bowStart * (1 - f),
  );
  // A station where the bow starts at the hold heights, so the loft is full width up to it.
  const front = holdFrontX(c);
  const all = [...stern, ...bow];
  if (front > all[0]! && front < L / 2 && !all.some((x) => Math.abs(x - front) < 1e-6)) {
    all.push(front);
  }
  return all.sort((a, b) => a - b);
}

/** Heights of the hull's horizontal lines: keel, (bilge,) waterline with boot top, deck. */
function levels(c: Spec, near: boolean): number[] {
  const m = c.model;
  const waterline = c.draftM + m.bootTopM;
  return near ? [0, m.doubleBottomM, waterline, m.depthM] : [0, waterline, m.depthM];
}

/** The hull's sides and transom. */
function hullShell(c: Spec, near: boolean): THREE.BufferGeometry[] {
  const xs = stations(c, near);
  const ys = levels(c, near);
  const waterline = c.draftM + c.model.bootTopM;
  const grid = xs.map((x) => ys.map((y) => hullPoint(c, x, y)));
  const bottom = new Surface(FEEDER.bottom);
  const top = new Surface(FEEDER.topside);
  for (let b = 0; b + 1 < ys.length; b++) {
    const s = ys[b + 1]! <= waterline + 1e-6 ? bottom : top;
    const y0 = ys[b]!;
    const y1 = ys[b + 1]!;
    for (let i = 0; i + 1 < xs.length; i++) {
      const a0 = grid[i]![b]!;
      const a1 = grid[i]![b + 1]!;
      const b0 = grid[i + 1]![b]!;
      const b1 = grid[i + 1]![b + 1]!;
      if (a0.hw + a1.hw + b0.hw + b1.hw < 1e-6) continue; // past the stem
      for (const side of [1, -1]) {
        s.quad(
          [a0.x, y0, side * a0.hw],
          [b0.x, y0, side * b0.hw],
          [b1.x, y1, side * b1.hw],
          [a1.x, y1, side * a1.hw],
          [0, 0, side],
        );
      }
    }
    // The transom (and the rising bottom under it), facing aft.
    const t0 = grid[0]![b]!;
    const t1 = grid[0]![b + 1]!;
    s.quad(
      [t0.x, y0, -t0.hw],
      [t0.x, y0, t0.hw],
      [t1.x, y1, t1.hw],
      [t1.x, y1, -t1.hw],
      [-1, 0, 0],
    );
  }
  return [bottom.geometry(), top.geometry()];
}

/** The deck outline at the deck's height, stern to bow on +z then back on -z. */
function deckOutline(c: Spec, near: boolean, fromX = -Infinity): HullPoint[] {
  const D = c.model.depthM;
  const pts = stations(c, near)
    .filter((x) => x > fromX)
    .map((x) => hullPoint(c, x, D));
  if (Number.isFinite(fromX)) pts.unshift(hullPoint(c, fromX, D));
  return pts;
}

/** A flat horizontal polygon (outline in x and half widths), with rectangular holes, at height y. */
function flatDeck(
  outline: HullPoint[],
  holes: { x0: number; x1: number; hw: number }[],
  y: number,
  color: number,
): THREE.BufferGeometry {
  // A Shape lies in x, y; turned flat, its y becomes -z.
  const shape = new THREE.Shape();
  outline.forEach((p, i) => (i === 0 ? shape.moveTo(p.x, -p.hw) : shape.lineTo(p.x, -p.hw)));
  for (let i = outline.length - 1; i >= 0; i--) shape.lineTo(outline[i]!.x, outline[i]!.hw);
  for (const h of holes) {
    const path = new THREE.Path();
    path.moveTo(h.x0, -h.hw);
    path.lineTo(h.x0, h.hw);
    path.lineTo(h.x1, h.hw);
    path.lineTo(h.x1, -h.hw);
    path.closePath();
    shape.holes.push(path);
  }
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  g.deleteAttribute('normal');
  const out = painted(g, color);
  out.computeVertexNormals();
  return out;
}

/** The hatch openings: along (x0..x1) and half width, one per 40 ft bay from the bow. */
function openings(c: Spec): { x0: number; x1: number; hw: number }[] {
  const open = hatchOpeningM(c.stowage);
  return Array.from({ length: c.stowage.bays40 }, (_, p) => {
    const cx = bay40X(c, p);
    return { x0: cx - open.lengthM / 2, x1: cx + open.lengthM / 2, hw: open.widthM / 2 };
  });
}

/**
 * The holds: a coaming round each opening (outside and its top), the hold
 * walls inside down to the double bottom, the hold floor, and (near) the
 * cell guides at both ends of every row.
 */
function holds(c: Spec, near: boolean): THREE.BufferGeometry {
  const m = c.model;
  const s = new Surface(FEEDER.holdWall);
  const floor = new Surface(FEEDER.holdFloor);
  const guides = new Surface(FEEDER.cellGuide);
  const D = m.depthM;
  const top = D + m.hatchCoamingM;
  const st = c.stowage;
  // The coaming the cover rests on: across as thick as the hatch margin;
  // along the ship no thicker than the cover's overhang, so neighbouring
  // coamings never meet.
  const ct = st.hatchMarginM;
  const ca = Math.min(ct, (hatchCoverM(st).lengthM - hatchOpeningM(st).lengthM) / 2);
  for (const o of openings(c)) {
    const { x0, x1, hw } = o;
    // Coaming: outside walls and the rim on top.
    s.box([x0 - ca, D, -hw - ct], [x1 + ca, top, hw + ct], ['py', 'ny']);
    s.quad(
      [x0 - ca, top, -hw - ct],
      [x1 + ca, top, -hw - ct],
      [x1 + ca, top, -hw],
      [x0 - ca, top, -hw],
      [0, 1, 0],
    );
    s.quad(
      [x0 - ca, top, hw],
      [x1 + ca, top, hw],
      [x1 + ca, top, hw + ct],
      [x0 - ca, top, hw + ct],
      [0, 1, 0],
    );
    s.quad([x0 - ca, top, -hw], [x0, top, -hw], [x0, top, hw], [x0 - ca, top, hw], [0, 1, 0]);
    s.quad([x1, top, -hw], [x1 + ca, top, -hw], [x1 + ca, top, hw], [x1, top, hw], [0, 1, 0]);
    // Hold walls, facing in, from the floor to the coaming's top.
    const y0 = m.doubleBottomM;
    s.quad([x0, y0, -hw], [x1, y0, -hw], [x1, top, -hw], [x0, top, -hw], [0, 0, 1]);
    s.quad([x0, y0, hw], [x1, y0, hw], [x1, top, hw], [x0, top, hw], [0, 0, -1]);
    s.quad([x0, y0, -hw], [x0, y0, hw], [x0, top, hw], [x0, top, -hw], [1, 0, 0]);
    s.quad([x1, y0, -hw], [x1, y0, hw], [x1, top, hw], [x1, top, -hw], [-1, 0, 0]);
    floor.quad([x0, y0, -hw], [x1, y0, -hw], [x1, y0, hw], [x0, y0, hw], [0, 1, 0]);
    if (!near) continue;
    // Cell guides: angle bars at both ends of each row, between the rows.
    const g = m.cellGuideM / 2;
    const cx = (x0 + x1) / 2;
    const ends = [cx - CONTAINER_LENGTH_M[40] / 2 - g, cx + CONTAINER_LENGTH_M[40] / 2 + g];
    for (let k = 0; k <= st.hold.rows; k++) {
      const z = (k - st.hold.rows / 2) * rowPitchM(st);
      for (const x of ends) guides.box([x - g, y0, z - g], [x + g, top, z + g], ['py', 'ny']);
    }
  }
  return merge([s.geometry(), floor.geometry(), guides.geometry()]);
}

/** The forecastle: raised deck at the bow, its sides, the break facing aft, and (near) a bulwark. */
function forecastle(c: Spec, near: boolean): THREE.BufferGeometry[] {
  const m = c.model;
  const D = m.depthM;
  const fy = D + m.forecastleHeightM;
  const from = c.lengthM / 2 - m.forecastleLengthM;
  const outline = deckOutline(c, near, from);
  const wall = new Surface(FEEDER.topside);
  const inner = new Surface(FEEDER.holdWall);
  const wallTop = near ? fy + m.bulwarkM : fy;
  for (let i = 0; i + 1 < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[i + 1]!;
    for (const side of [1, -1]) {
      wall.quad(
        [a.x, D, side * a.hw],
        [b.x, D, side * b.hw],
        [b.x, wallTop, side * b.hw],
        [a.x, wallTop, side * a.hw],
        [0, 0, side],
      );
      if (near) {
        inner.quad(
          [a.x, fy, side * a.hw],
          [b.x, fy, side * b.hw],
          [b.x, wallTop, side * b.hw],
          [a.x, wallTop, side * a.hw],
          [0, 0, -side],
        );
      }
    }
  }
  const back = outline[0]!;
  wall.quad(
    [back.x, D, -back.hw],
    [back.x, D, back.hw],
    [back.x, fy, back.hw],
    [back.x, fy, -back.hw],
    [-1, 0, 0],
  );
  const parts = [wall.geometry(), flatDeck(outline, [], fy, FEEDER.deck)];
  if (near) {
    parts.push(inner.geometry());
    const mast = m.foreMast;
    parts.push(
      uprightCylinder(
        mast.radiusM,
        fy,
        fy + mast.heightM,
        from + m.forecastleLengthM * 0.6,
        0,
        FEEDER.mast,
      ),
    );
  }
  return parts;
}

/** The deckhouse: its decks, the bridge with its wings, windows, a mast, and the funnel. */
function deckhouse(c: Spec, near: boolean): THREE.BufferGeometry[] {
  const m = c.model;
  const h = m.house;
  const D = m.depthM;
  const x0 = -c.lengthM / 2 + h.aftM;
  const x1 = x0 + h.lengthM;
  const bridgeY = D + (h.decks - 1) * h.deckHeightM;
  const roofY = bridgeY + h.deckHeightM;
  const house = new Surface(FEEDER.house);
  house.box([x0, D, -h.widthM / 2], [x1, bridgeY, h.widthM / 2], ['ny']);
  house.box([x0, bridgeY, -h.bridgeWidthM / 2], [x1, roofY, h.bridgeWidthM / 2], ['ny']);
  const f = m.funnel;
  const fx0 = -c.lengthM / 2 + f.aftM;
  const band = f.widthM * 0.3; // the dark top of the funnel
  const funnel = new Surface(FEEDER.funnel);
  funnel.box(
    [fx0, D, -f.widthM / 2],
    [fx0 + f.lengthM, D + f.heightM - band, f.widthM / 2],
    ['ny', 'py'],
  );
  const funnelTop = new Surface(FEEDER.funnelTop);
  funnelTop.box(
    [fx0, D + f.heightM - band, -f.widthM / 2],
    [fx0 + f.lengthM, D + f.heightM, f.widthM / 2],
    ['ny'],
  );
  const parts = [house.geometry(), funnel.geometry(), funnelTop.geometry()];
  if (!near) return parts;

  // Windows: a band round the front and the wings of the bridge, a strip on each deck below.
  const win = new Surface(FEEDER.window);
  const off = 0.02; // just off the wall, so the band is drawn over it
  const wy0 = bridgeY + (h.deckHeightM - h.windowHeightM) * 0.6;
  const wy1 = wy0 + h.windowHeightM;
  const bw = h.bridgeWidthM / 2;
  win.quad(
    [x1 + off, wy0, -bw * 0.95],
    [x1 + off, wy0, bw * 0.95],
    [x1 + off, wy1, bw * 0.95],
    [x1 + off, wy1, -bw * 0.95],
    [1, 0, 0],
  );
  for (const side of [1, -1]) {
    const z = side * (bw + off);
    win.quad(
      [x0 + h.lengthM * 0.15, wy0, z],
      [x1 - h.lengthM * 0.1, wy0, z],
      [x1 - h.lengthM * 0.1, wy1, z],
      [x0 + h.lengthM * 0.15, wy1, z],
      [0, 0, side],
    );
  }
  const strip = h.windowHeightM * 0.5;
  for (let k = 1; k < h.decks - 1; k++) {
    const y0 = D + k * h.deckHeightM + (h.deckHeightM - strip) * 0.6;
    const y1 = y0 + strip;
    const hw = h.widthM / 2;
    win.quad(
      [x1 + off, y0, -hw * 0.7],
      [x1 + off, y0, hw * 0.7],
      [x1 + off, y1, hw * 0.7],
      [x1 + off, y1, -hw * 0.7],
      [1, 0, 0],
    );
    for (const side of [1, -1]) {
      const z = side * (hw + off);
      win.quad(
        [x0 + h.lengthM * 0.2, y0, z],
        [x1 - h.lengthM * 0.2, y0, z],
        [x1 - h.lengthM * 0.2, y1, z],
        [x0 + h.lengthM * 0.2, y1, z],
        [0, 0, side],
      );
    }
  }
  parts.push(win.geometry());
  // Light mast on the bridge roof, with a yard across.
  const mast = m.mast;
  const mx = (x0 + x1) / 2;
  parts.push(uprightCylinder(mast.radiusM, roofY, roofY + mast.heightM, mx, 0, FEEDER.mast));
  const yard = new Surface(FEEDER.mast);
  const r = mast.radiusM;
  const yy = roofY + mast.heightM * 0.75;
  yard.box([mx - r, yy - r, -bw * 0.3], [mx + r, yy + r, bw * 0.3]);
  parts.push(yard.geometry());
  return parts;
}

/** One hatch cover (its pivot the middle of its bottom): the panels, and (near) the seams between them. */
function hatchCover(c: Spec, near: boolean): THREE.BufferGeometry {
  const { lengthM, widthM } = hatchCoverM(c.stowage);
  const t = c.model.hatchCoverM;
  const s = new Surface(FEEDER.hatch);
  s.box([-lengthM / 2, 0, -widthM / 2], [lengthM / 2, t, widthM / 2], ['ny']);
  if (!near) return s.geometry();
  // Three pontoons across: two seams along the cover.
  const seam = new Surface(FEEDER.hatchSeam);
  const g = c.model.cellGuideM / 2;
  for (const z of [-widthM / 6, widthM / 6]) {
    seam.quad(
      [-lengthM / 2, t + 0.005, z - g],
      [lengthM / 2, t + 0.005, z - g],
      [lengthM / 2, t + 0.005, z + g],
      [-lengthM / 2, t + 0.005, z + g],
      [0, 1, 0],
    );
  }
  return merge([s.geometry(), seam.geometry()]);
}

/** Height of the top of a feeder's funnel above its keel (the model's height). */
export function feederHeightM(c: Spec): number {
  return (
    c.model.depthM +
    Math.max(
      c.model.funnel.heightM,
      c.model.house.decks * c.model.house.deckHeightM + c.model.mast.heightM,
    )
  );
}

/** True when a class has the sizes of a detailed model. */
export function hasShipModel(c: ShipClass): c is Spec {
  return c.model !== undefined;
}

/**
 * The feeder model of a class (its model spec, stowage, and sizes). The
 * hatch cover parts share one material, white like modelMaterial.
 */
export function buildFeederShipModel(c: Spec): ModelLods {
  const build = (near: boolean) =>
    merge([
      ...hullShell(c, near),
      flatDeck(deckOutline(c, near), openings(c), c.model.depthM, FEEDER.deck),
      holds(c, near),
      ...forecastle(c, near),
      ...deckhouse(c, near),
    ]);
  const cover0 = hatchCover(c, true);
  const cover1 = hatchCover(c, false);
  const material = modelMaterial();
  const parts: Record<string, THREE.Object3D> = {};
  const y = c.model.depthM + c.model.hatchCoamingM;
  for (let p = 0; p < c.stowage.bays40; p++) {
    const g = new THREE.Group();
    g.name = `hatch${p}`;
    const near = new THREE.Mesh(cover0, material);
    near.name = 'lod0';
    const far = new THREE.Mesh(cover1, material);
    far.name = 'lod1';
    g.add(near, far);
    g.position.set(bay40X(c, p), y, 0);
    parts[g.name] = g;
  }
  return { lod0: build(true), lod1: build(false), parts };
}

/** How far the waterplane stays inside the hull, so no sea hole shows beside it, m. */
const WATERPLANE_INSET_M = 0.05;

/**
 * The hull's outline at the waterline (y = draftM, the sea surface once the
 * ships layer lowers the ship), a flat polygon: drawn into the stencil
 * only, it keeps the sea out of the hull (render/waterCut.ts).
 */
export function buildWaterplane(c: Spec): THREE.BufferGeometry {
  const outline = stations(c, true).map((x) => {
    const p = hullPoint(c, x, c.draftM);
    return { x: p.x, hw: Math.max(0, p.hw - WATERPLANE_INSET_M) };
  });
  return flatDeck(outline, [], c.draftM, FEEDER.deck);
}
