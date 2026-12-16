// Render layer: built structures (GDD 4.2): the test box of the design
// mode, quays, and trestles. Yard blocks, roads, and gates are added with
// their build tools.
//
// 3D view: plain low-poly concrete. A quay is a solid block from the sea
// floor to just above the land; a trestle is a deck on rows of piles.
// Design view (masterplan): the same shapes seen from above with a dark
// outline, and a blue line on the berthing front of each quay. Structures
// the plan will demolish are red, the selected one has an orange outline.
// There are few structures, so each is its own mesh, rebuilt on change.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quayFront } from '../../shared/berth';
import { shapePolygon } from '../../shared/plan';
import type { BuildRules, MapPreset, Structure, StructureShape } from '../../shared/types';
import { LAND_HEIGHT_M } from './terrain';

const TEST_BOX_HEIGHT_M = 3;
const QUAY_TOP_M = LAND_HEIGHT_M + 0.5; // a little above the land, so it shows where it overlaps
const TRESTLE_TOP_M = LAND_HEIGHT_M + 0.4;
const TRESTLE_DECK_M = 1.2; // deck thickness
const UNDERWATER_M = -4; // quay walls and piles reach this far down (the sea is y = 0)
const PILE_SIZE_M = 0.9;
const PILE_SPACING_M = 20;
const PILE_INSET_M = 1.5; // piles stand this far in from the deck edge

const COLORS: Record<StructureShape['type'], number> = {
  testBox: 0xc9c6bf,
  quay: 0xb9b5ac,
  trestle: 0xc4c0b8,
};
const DEMOLISH_COLOR = 0xe8a39d; // red tint: will be demolished by the plan
const OUTLINE_COLOR = 0x2b3035;
const DEMOLISH_OUTLINE_COLOR = 0xc0392b;
const SELECTED_OUTLINE_COLOR = 0xe08a00;
/** Berthing front of a quay in the design view. */
export const QUAY_FRONT_COLOR = 0x1d5fb4;

/** Height of a structure's top, for outlines drawn on it. */
export function structureTopY(shape: StructureShape): number {
  switch (shape.type) {
    case 'testBox':
      return LAND_HEIGHT_M + TEST_BOX_HEIGHT_M;
    case 'quay':
      return QUAY_TOP_M;
    case 'trestle':
      return TRESTLE_TOP_M;
  }
}

export interface StructureLayer {
  object: THREE.Group;
  /** Replaces all structures (from getFullState or a snapshot). */
  setStructures(list: readonly Structure[]): void;
  /** Map and rules, needed to find each quay's front. Call before setStructures. */
  setWorld(map: MapPreset | null, rules: BuildRules): void;
  /** Masterplan look (outlines, quay fronts, plan marks) on or off. */
  setDesignMode(on: boolean): void;
  /** Plan marks in the design view: structures to demolish, and the selected one. */
  setMarks(demolishIds: ReadonlySet<number>, selectedId: number | null): void;
  dispose(): void;
}

interface Drawn {
  id: number;
  type: StructureShape['type'];
  mesh: THREE.Mesh;
  lines: THREE.LineSegments; // outline
  front: THREE.Line | null; // quay front (design view only)
}

export function createStructureLayer(): StructureLayer {
  const group = new THREE.Group();
  group.name = 'structures';

  const mats = Object.fromEntries(
    Object.entries(COLORS).map(([type, color]) => [type, new THREE.MeshLambertMaterial({ color })]),
  ) as Record<StructureShape['type'], THREE.MeshLambertMaterial>;
  const demolishMat = new THREE.MeshLambertMaterial({ color: DEMOLISH_COLOR });
  const outlineMat = new THREE.LineBasicMaterial({ color: OUTLINE_COLOR });
  const demolishOutlineMat = new THREE.LineBasicMaterial({ color: DEMOLISH_OUTLINE_COLOR });
  const selectedOutlineMat = new THREE.LineBasicMaterial({ color: SELECTED_OUTLINE_COLOR });
  const frontMat = new THREE.LineBasicMaterial({ color: QUAY_FRONT_COLOR });

  let drawn: Drawn[] = [];
  let designMode = false;
  let demolish: ReadonlySet<number> = new Set();
  let selected: number | null = null;
  let map: MapPreset | null = null;
  let rules: BuildRules | null = null;

  const clear = () => {
    for (const d of drawn) {
      group.remove(d.mesh, d.lines);
      d.mesh.geometry.dispose();
      d.lines.geometry.dispose();
      if (d.front) {
        group.remove(d.front);
        d.front.geometry.dispose();
      }
    }
    drawn = [];
  };

  const applyLook = () => {
    for (const d of drawn) {
      const marked = designMode && demolish.has(d.id);
      d.mesh.material = marked ? demolishMat : mats[d.type];
      d.lines.visible = designMode;
      d.lines.material =
        d.id === selected ? selectedOutlineMat : marked ? demolishOutlineMat : outlineMat;
      if (d.front) d.front.visible = designMode;
    }
  };

  return {
    object: group,
    setWorld(m, r) {
      map = m;
      rules = r;
    },
    setStructures(list) {
      clear();
      for (const s of list) {
        const mesh = new THREE.Mesh(structureGeometry(s), mats[s.type]);
        mesh.name = `structure-${s.id}`;
        const lines = outline(shapePolygon(s), structureTopY(s) + 0.05);
        lines.visible = false;
        let front: THREE.Line | null = null;
        if (s.type === 'quay' && map && rules) {
          front = quayFrontLine(s, map, rules, structureTopY(s) + 0.1, frontMat);
          group.add(front);
        }
        group.add(mesh, lines);
        drawn.push({ id: s.id, type: s.type, mesh, lines, front });
      }
      applyLook();
    },
    setDesignMode(on) {
      designMode = on;
      applyLook();
    },
    setMarks(ids, id) {
      demolish = ids;
      selected = id;
      applyLook();
    },
    dispose() {
      clear();
      for (const m of Object.values(mats)) m.dispose();
      demolishMat.dispose();
      outlineMat.dispose();
      demolishOutlineMat.dispose();
      selectedOutlineMat.dispose();
      frontMat.dispose();
    },
  };
}

/** The 3D shape of a structure, in world position. */
function structureGeometry(s: StructureShape): THREE.BufferGeometry {
  switch (s.type) {
    case 'testBox':
      return placed(
        new THREE.BoxGeometry(s.lengthM, TEST_BOX_HEIGHT_M, s.widthM),
        s,
        LAND_HEIGHT_M,
      );
    case 'quay': {
      const h = QUAY_TOP_M - UNDERWATER_M;
      return placed(new THREE.BoxGeometry(s.lengthM, h, s.widthM), s, UNDERWATER_M);
    }
    case 'trestle':
      return trestleGeometry(s);
  }
}

/**
 * Turns and moves a geometry made around the origin (box centered on 0)
 * to the shape's place, with its bottom at bottomY.
 */
function placed(geo: THREE.BoxGeometry, s: StructureShape, bottomY: number): THREE.BufferGeometry {
  // rotation.y turns +x toward -z (north): counter-clockwise from above,
  // the same as the game's angles.
  geo.rotateY(s.rotation);
  geo.translate(s.center.x, bottomY + geo.parameters.height / 2, s.center.z);
  return geo;
}

/** Deck slab on two rows of square piles, one pile pair every PILE_SPACING_M. */
function trestleGeometry(s: StructureShape): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const deck = new THREE.BoxGeometry(s.lengthM, TRESTLE_DECK_M, s.widthM);
  deck.translate(0, TRESTLE_TOP_M - TRESTLE_DECK_M / 2, 0);
  parts.push(deck);

  const pileTop = TRESTLE_TOP_M - TRESTLE_DECK_M;
  const pileH = pileTop - UNDERWATER_M;
  const count = Math.max(2, Math.floor(s.lengthM / PILE_SPACING_M) + 1);
  const along = Math.max(0, s.lengthM / 2 - PILE_INSET_M);
  const across = Math.max(0, s.widthM / 2 - PILE_INSET_M);
  for (let i = 0; i < count; i++) {
    const x = -along + (2 * along * i) / (count - 1);
    for (const z of [-across, across]) {
      const pile = new THREE.BoxGeometry(PILE_SIZE_M, pileH, PILE_SIZE_M);
      pile.translate(x, UNDERWATER_M + pileH / 2, z);
      parts.push(pile);
    }
  }
  const geo = mergeGeometries(parts) ?? deck;
  for (const p of parts) if (p !== geo) p.dispose();
  geo.rotateY(s.rotation);
  geo.translate(s.center.x, 0, s.center.z);
  return geo;
}

/** Closed outline of a polygon at height y. */
export function outline(poly: readonly { x: number; z: number }[], y: number): THREE.LineSegments {
  const pts: number[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    pts.push(p.x, y, p.z, q.x, y, q.z);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo);
}

/** The berthing front of a quay as a line at height y. */
export function quayFrontLine(
  s: Extract<StructureShape, { type: 'quay' }>,
  map: MapPreset,
  rules: BuildRules,
  y: number,
  material: THREE.LineBasicMaterial,
): THREE.Line {
  const [a, b] = quayFront(s, map, rules.berth).edge;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([a.x, y, a.z, b.x, y, b.z], 3));
  const line = new THREE.Line(geo, material);
  line.visible = false;
  return line;
}
