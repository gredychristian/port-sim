// A small made-up terminal for tests of equipment and deliveries. Not used by the game.
//
// Map: COAST_MAP (land x 0..2000, z -2000..0) with a city road running
// north-south at x = 50, a shipping lane from the south map edge, and an
// anchorage out at sea.
// Terminal: a road from the city road to a gate, a main road from the gate
// east to a quay on the coast (front facing east), and a container yard
// south of the main road.
import type { PlanItem } from '../../shared/plan';
import { COAST_MAP } from '../../shared/testing/coastMap';
import type {
  GateShape,
  MapPreset,
  QuayShape,
  RoadShape,
  StructureShape,
  YardBlockShape,
} from '../../shared/types';
import rules from '../../data/rules.json';
import { applyPlan } from '../build';
import { stepWorld } from '../clock';
import { createWorld, type World } from '../world';

export const TERMINAL_MAP: MapPreset = {
  ...COAST_MAP,
  roads: [
    {
      points: [
        [50, -1900],
        [50, -100],
      ],
      width: 10,
    },
  ],
  anchorage: [{ center: [4000, -3500], radius: 800 }],
  shippingLane: [
    [4000, -14990],
    [4000, -6000],
    [4000, -3500],
  ],
};

export function road(ax: number, az: number, bx: number, bz: number): RoadShape {
  return {
    type: 'road',
    center: { x: (ax + bx) / 2, z: (az + bz) / 2 },
    rotation: Math.atan2(az - bz, bx - ax),
    lengthM: Math.hypot(bx - ax, bz - az),
    widthM: 10,
    oneWay: false,
  };
}

export const GATE: GateShape = {
  type: 'gate',
  center: { x: 200, z: -1000 },
  rotation: 0,
  ...rules.gate,
};

/** On the east coast, running north-south; its front faces east. 300 m long. */
export const QUAY: QuayShape = {
  type: 'quay',
  center: { x: 2000, z: -1000 },
  rotation: Math.PI / 2,
  lengthM: 300,
  widthM: 30,
};

/** South of the main road, touching it. */
export const YARD: YardBlockShape = {
  type: 'yardBlock',
  center: { x: 1000, z: -1025 },
  rotation: 0,
  lengthM: 200,
  widthM: 40,
  use: 'import',
};

let key = 0;

/** Builds shapes through a plan, like the design mode. Returns their ids. */
export function build(w: World, ...shapes: StructureShape[]): number[] {
  const first = w.nextId;
  const items: PlanItem[] = shapes.map((shape) => ({ key: ++key, action: 'build', shape }));
  const result = applyPlan(w, { items });
  if (!result.ok) throw new Error(result.reason);
  return shapes.map((_, i) => first + i);
}

/** An empty world on TERMINAL_MAP with plenty of money. */
export function seaWorld(): World {
  const w = createWorld({ mapId: 'terminal-test', mode: 'sandbox', seed: 7 });
  w.map = TERMINAL_MAP;
  w.money = 1e12;
  return w;
}

export interface Terminal {
  w: World;
  gateId: number;
  quayId: number;
  yardId: number;
}

/** The whole terminal, every place reached by road (no path warnings). */
export function terminal(): Terminal {
  const w = seaWorld();
  const [gateId, , , quayId, yardId] = build(
    w,
    GATE,
    road(40, -1000, 185, -1000),
    road(215, -1000, 1985, -1000),
    QUAY,
    YARD,
  );
  if (w.pathWarnings.length > 0)
    throw new Error(`path warnings: ${JSON.stringify(w.pathWarnings)}`);
  return { w, gateId: gateId!, quayId: quayId!, yardId: yardId! };
}

/** Steps until done() (at most limit steps). Returns the steps run. */
export function runUntil(w: World, done: () => boolean, limit = 200_000): number {
  let n = 0;
  while (!done() && n < limit) {
    stepWorld(w);
    n++;
  }
  if (!done()) throw new Error(`not done after ${limit} steps`);
  return n;
}

/** Steps until gameTime reaches t. */
export function runTo(w: World, t: number): void {
  while (w.gameTime < t) stepWorld(w);
}
