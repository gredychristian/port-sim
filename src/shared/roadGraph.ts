// Road graph and path checks (GDD 3.6, docs/architecture.md section 8).
//
// Pure functions, used twice like shared/plan.ts:
// - by the sim (sim/nav/roadGraph.ts), which keeps the graph of the built
//   roads in the world and warns about places no road reaches;
// - by the UI, for the same warnings while the player draws a plan.
//
// Road pieces ("links") are the straight center lines of roads, gates
// (trucks drive through them along their length), and trestles (the
// bridge to a quay out at sea). Each link has a width.
//
// Building the graph:
// 1. The two ends of every link are points on it.
// 2. Two links whose center lines cross get a point on each at the
//    crossing, joined (a crossroads).
// 3. A link end that lies on another link (within half its width plus
//    rules.json road.joinToleranceM) gets a point on that link, joined
//    (a T-junction, or two roads that meet end to end).
// 4. A link that touches an existing city road of the map gets an "entry"
//    point: where outside trucks come in from the city.
//    A link that touches a service target (quay, yard block, gate) gets a
//    point where it comes closest to the target's center: its service
//    point, where vehicles stop for it.
// 5. Joined points and points closer than MERGE_M on one link become one
//    node. Neighbouring nodes along a link get an edge: both ways, or only
//    from end A to end B on a one-way road.
//
// Service targets (quays, yard blocks, gates) connect to the nearest node
// of the links that touch them: their service point. A gate is fine when trucks can come in
// from the city to it and leave again. A quay or yard block is fine when
// trucks can drive to it from a good gate and back. Roads may be one-way,
// so both directions are searched (BFS).
import {
  angleToDir,
  closestOnSegment,
  convexPolygonsTouch,
  rectCorners,
  segmentCrossing,
  segmentDistance,
} from './geometry';
import type { MapPreset, MapRoad, RectShape, RoadRules, StructureShape, Vec2 } from './types';

/** Points on one link closer than this (meters) are one node. */
export const MERGE_M = 0.01;

/** One straight road piece: its center line from a to b, and its width. */
export interface RoadLink {
  a: Vec2;
  b: Vec2;
  widthM: number;
  oneWay: boolean; // drive only from a to b
  poly: Vec2[]; // outline on the ground
}

export interface RoadNode {
  pos: Vec2;
  entry: boolean; // touches a city road: outside trucks come in here
}

/** One-way edge of the graph. A two-way road has an edge each way. */
export interface RoadEdge {
  from: number; // node index
  to: number;
  lengthM: number;
  widthM: number; // of the road piece it lies on
  oneWay: boolean; // no edge back: vehicles drive in the middle
}

export interface RoadGraph {
  nodes: RoadNode[];
  edges: RoadEdge[];
  out: number[][]; // per node: indexes of the edges that leave it
  in: number[][]; // per node: indexes of the edges that arrive at it
  /** Per link (in the order given): the link and its nodes from a to b. */
  links: { link: RoadLink; nodes: number[] }[];
}

/** Ends A and B of a shape's center line along its length (direction of rotation). */
export function centerLine(shape: RectShape): [Vec2, Vec2] {
  const d = angleToDir(shape.rotation);
  const h = shape.lengthM / 2;
  return [
    { x: shape.center.x - d.x * h, z: shape.center.z - d.z * h },
    { x: shape.center.x + d.x * h, z: shape.center.z + d.z * h },
  ];
}

/** The road piece of a road, gate, or trestle; null for anything else. */
export function linkOf(shape: StructureShape): RoadLink | null {
  const poly = rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  switch (shape.type) {
    case 'road': {
      const [a, b] = centerLine(shape);
      return { a, b, widthM: shape.widthM, oneWay: shape.oneWay, poly };
    }
    case 'gate': {
      const [a, b] = centerLine(shape);
      return { a, b, widthM: shape.widthM, oneWay: false, poly };
    }
    case 'trestle': {
      // Along its long side, which may have been drawn as the width.
      const long = shape.lengthM >= shape.widthM;
      const [a, b] = centerLine(
        long
          ? shape
          : {
              ...shape,
              rotation: shape.rotation + Math.PI / 2,
              lengthM: shape.widthM,
              widthM: shape.lengthM,
            },
      );
      return { a, b, widthM: Math.min(shape.lengthM, shape.widthM), oneWay: false, poly };
    }
    default:
      return null;
  }
}

/** True for the shapes trucks must be able to reach: quays, yard blocks, and gates. */
export function isPathTarget(shape: StructureShape): boolean {
  return shape.type === 'quay' || shape.type === 'yardBlock' || shape.type === 'gate';
}

interface Point {
  link: number;
  t: number; // fraction along the link, 0 = a, 1 = b
  pos: Vec2;
  entry: boolean;
}

/** Builds the graph of these road pieces (see the top of this file). */
export function buildRoadGraph(
  links: readonly RoadLink[],
  cityRoads: readonly MapRoad[],
  tolM: number,
  targets: readonly { center: Vec2; poly: readonly Vec2[] }[] = [],
): RoadGraph {
  const points: Point[] = [];
  const parent: number[] = [];
  const add = (link: number, t: number, entry = false): number => {
    const { a, b } = links[link]!;
    points.push({ link, t, pos: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, entry });
    parent.push(parent.length);
    return parent.length - 1;
  };
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  // The lower index stays the root, so the result does not depend on the order of joins.
  const union = (i: number, j: number) => {
    const a = find(i);
    const b = find(j);
    if (a < b) parent[b] = a;
    else if (b < a) parent[a] = b;
  };

  // 1. Ends: link i has points 2i (end a) and 2i + 1 (end b).
  links.forEach((_, i) => {
    add(i, 0);
    add(i, 1);
  });

  // 2 and 3. Crossings, and ends that lie on another link.
  for (let i = 0; i < links.length; i++) {
    for (let j = i + 1; j < links.length; j++) {
      const li = links[i]!;
      const lj = links[j]!;
      const crossing = segmentCrossing(li.a, li.b, lj.a, lj.b);
      if (crossing) union(add(i, crossing.ta), add(j, crossing.tb));
      for (const [k, other] of [
        [i, j],
        [j, i],
      ] as const) {
        const lk = links[k]!;
        const lo = links[other]!;
        [lk.a, lk.b].forEach((end, e) => {
          const c = closestOnSegment(end, lo.a, lo.b);
          if (c.dist <= lo.widthM / 2 + tolM) union(2 * k + e, add(other, c.t));
        });
      }
    }
  }

  // 4. Entries from the city roads: one per link and city road, where they come closest.
  links.forEach((link, i) => {
    for (const road of cityRoads) {
      const reach = (road.width + link.widthM) / 2 + tolM;
      const best = closestToPolyline(link, road, reach);
      if (best !== null) add(i, best, true);
    }
  });

  // 4b. Service points of the targets.
  for (const target of targets) {
    links.forEach((link, i) => {
      if (!convexPolygonsTouch(target.poly, link.poly, tolM)) return;
      add(i, closestOnSegment(target.center, link.a, link.b).t);
    });
  }

  // 5. Points along each link, in order; very close ones are one node.
  const byLink: number[][] = links.map(() => []);
  points.forEach((p, idx) => byLink[p.link]!.push(idx));
  byLink.forEach((idxs, i) => {
    const link = links[i]!;
    const len = Math.hypot(link.b.x - link.a.x, link.b.z - link.a.z);
    idxs.sort((p, q) => points[p]!.t - points[q]!.t || p - q);
    for (let k = 1; k < idxs.length; k++) {
      const prev = idxs[k - 1]!;
      const cur = idxs[k]!;
      if ((points[cur]!.t - points[prev]!.t) * len < MERGE_M) union(prev, cur);
    }
  });

  const nodes: RoadNode[] = [];
  const nodeOf = new Map<number, number>(); // root point -> node index
  const nodeAt = (idx: number): number => {
    const root = find(idx);
    let node = nodeOf.get(root);
    if (node === undefined) {
      node = nodes.length;
      nodeOf.set(root, node);
      nodes.push({ pos: points[root]!.pos, entry: false });
    }
    return node;
  };
  points.forEach((p, idx) => {
    const node = nodeAt(idx);
    if (p.entry) nodes[node]!.entry = true;
  });

  const edges: RoadEdge[] = [];
  const out: number[][] = nodes.map(() => []);
  const inn: number[][] = nodes.map(() => []);
  const addEdge = (from: number, to: number, link: RoadLink) => {
    const a = nodes[from]!.pos;
    const b = nodes[to]!.pos;
    out[from]!.push(edges.length);
    inn[to]!.push(edges.length);
    edges.push({
      from,
      to,
      lengthM: Math.hypot(b.x - a.x, b.z - a.z),
      widthM: link.widthM,
      oneWay: link.oneWay,
    });
  };
  const graphLinks = byLink.map((idxs, i) => {
    const link = links[i]!;
    const along: number[] = [];
    for (const idx of idxs) {
      const node = nodeAt(idx);
      if (along[along.length - 1] !== node) along.push(node);
    }
    for (let k = 1; k < along.length; k++) {
      addEdge(along[k - 1]!, along[k]!, link);
      if (!link.oneWay) addEdge(along[k]!, along[k - 1]!, link);
    }
    return { link, nodes: along };
  });

  return { nodes, edges, out, in: inn, links: graphLinks };
}

/**
 * Where along the link (fraction, 0 = a) it comes closest to a city road,
 * if that is within reach meters; null otherwise.
 */
function closestToPolyline(link: RoadLink, road: MapRoad, reach: number): number | null {
  const minX = Math.min(link.a.x, link.b.x) - reach;
  const maxX = Math.max(link.a.x, link.b.x) + reach;
  const minZ = Math.min(link.a.z, link.b.z) - reach;
  const maxZ = Math.max(link.a.z, link.b.z) + reach;
  let best: { dist: number; ta: number } | null = null;
  for (let k = 0; k + 1 < road.points.length; k++) {
    const [ax, az] = road.points[k]!;
    const [bx, bz] = road.points[k + 1]!;
    // Quick skip: the city segment is nowhere near the link.
    if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX) continue;
    if (Math.max(az, bz) < minZ || Math.min(az, bz) > maxZ) continue;
    const d = segmentDistance(link.a, link.b, { x: ax, z: az }, { x: bx, z: bz });
    if (d.dist <= reach && (!best || d.dist < best.dist)) best = d;
  }
  return best ? best.ta : null;
}

/** The graph of the road pieces among these shapes (roads, gates, trestles), in their order. */
export function buildRoadNetwork(
  shapes: readonly StructureShape[],
  map: MapPreset | null,
  rules: RoadRules,
): RoadGraph {
  const links = shapes.flatMap((s) => {
    const link = linkOf(s);
    return link ? [link] : [];
  });
  const targets = shapes.filter(isPathTarget).map((s) => ({
    center: s.center,
    poly: rectCorners(s.center, s.rotation, s.lengthM, s.widthM),
  }));
  return buildRoadGraph(links, map?.roads ?? [], rules.joinToleranceM, targets);
}

/**
 * Which nodes can be reached from the start nodes: driving forward along
 * the edges, or backward (= which nodes can drive to a start node).
 */
export function reachable(
  graph: RoadGraph,
  starts: Iterable<number>,
  direction: 'forward' | 'backward',
): boolean[] {
  const seen: boolean[] = graph.nodes.map(() => false);
  const queue: number[] = [];
  for (const s of starts) {
    if (!seen[s]) {
      seen[s] = true;
      queue.push(s);
    }
  }
  const forward = direction === 'forward';
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!;
    for (const e of (forward ? graph.out : graph.in)[node]!) {
      const edge = graph.edges[e]!;
      const next = forward ? edge.to : edge.from;
      if (!seen[next]) {
        seen[next] = true;
        queue.push(next);
      }
    }
  }
  return seen;
}

/**
 * The node a target (quay, yard block, gate) connects to: of the links
 * that touch it, the node nearest its center. null when no link touches it.
 */
export function targetNode(graph: RoadGraph, shape: StructureShape, tolM: number): number | null {
  const poly = rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  let best: number | null = null;
  let bestDist = Infinity;
  for (const { link, nodes } of graph.links) {
    if (!convexPolygonsTouch(poly, link.poly, tolM)) continue;
    for (const n of nodes) {
      const p = graph.nodes[n]!.pos;
      const d = Math.hypot(p.x - shape.center.x, p.z - shape.center.z);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
  }
  return best;
}

/**
 * Why trucks cannot use a target:
 * - noRoad: no road touches it;
 * - noCity: a gate that trucks cannot reach from the city roads, or leave back to them;
 * - noGate: a quay or yard block that trucks cannot reach from a good gate, or leave back to it.
 */
export type PathProblemReason = 'noRoad' | 'noCity' | 'noGate';

export interface PathProblem<T> {
  tag: T; // what the caller gave to name the target
  at: Vec2; // where to put the warning mark
  reason: PathProblemReason;
}

/**
 * The targets trucks cannot use (see the top of this file). Shapes that
 * are not targets (isPathTarget) are skipped. hasCity = false (no map, or
 * a map without city roads): every gate counts as reached from the city.
 */
export function pathProblems<T>(
  graph: RoadGraph,
  targets: readonly { tag: T; shape: StructureShape }[],
  hasCity: boolean,
  tolM: number,
): PathProblem<T>[] {
  const list = targets
    .filter((t) => isPathTarget(t.shape))
    .map((t) => ({ ...t, node: targetNode(graph, t.shape, tolM) }));

  const entries = graph.nodes.flatMap((n, i) => (n.entry ? [i] : []));
  const fromCity = reachable(graph, entries, 'forward');
  const toCity = reachable(graph, entries, 'backward');
  const goodGate = (node: number | null) =>
    node !== null && (!hasCity || (fromCity[node]! && toCity[node]!));

  const gates = list.filter((t) => t.shape.type === 'gate' && goodGate(t.node));
  const gateNodes = gates.map((t) => t.node!);
  const fromGate = reachable(graph, gateNodes, 'forward');
  const toGate = reachable(graph, gateNodes, 'backward');

  const problems: PathProblem<T>[] = [];
  for (const t of list) {
    let reason: PathProblemReason | null = null;
    if (t.node === null) reason = 'noRoad';
    else if (t.shape.type === 'gate') reason = goodGate(t.node) ? null : 'noCity';
    else if (!fromGate[t.node] || !toGate[t.node]) reason = 'noGate';
    if (reason) problems.push({ tag: t.tag, at: { ...t.shape.center }, reason });
  }
  return problems;
}

/** True when the map has city roads a gate can connect to. */
export function mapHasCityRoads(map: MapPreset | null): boolean {
  return map !== null && map.roads.length > 0;
}
