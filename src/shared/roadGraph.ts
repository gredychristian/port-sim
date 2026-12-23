// Road graph and path checks (GDD 3.6, docs/architecture.md section 8).
//
// Pure functions, used twice like shared/plan.ts:
// - by the sim (sim/nav/roadGraph.ts), which keeps the graph of the built
//   roads in the world and warns about places no road reaches;
// - by the UI, for the same warnings while the player draws a plan.
//
// Road pieces ("links") are the center lines of roads, gates (trucks
// drive through them along their length), and trestles (the bridge to a
// quay out at sea). Each link has a width. A link is a polyline: straight
// (two points), or a curved road cut into short pieces (shared/road.ts).
// Points on a link are named by t, the fraction of its length from end a.
// An edge along a curve keeps the curve's points between its two nodes
// (RoadEdge.path), so vehicles follow the curve.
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
//    point, where vehicles stop for it. A new container yard gets one
//    nearest each of its two ends instead (serviceAnchors): its trucks
//    drive in at one end and out at the other (GDD 4.3.3).
// 5. Joined points and points closer than MERGE_M on one link become one
//    node. Neighbouring nodes along a link get an edge: both ways, or only
//    from end A to end B on a one-way road.
//
// Service targets (quays, yard blocks, gates) connect to the nearest node
// of the links that touch them: their service point. A gate is fine when trucks can come in
// from the city to it and leave again. A quay or yard block is fine when
// trucks can drive to it from a good gate and back. Roads may be one-way,
// so both directions are searched (BFS).
//
// A container yard has one-way truck circulation (GDD 4.3.3): only one-way
// roads serve it. Trucks come in by a one-way road that leads to the block
// (its service point has an edge arriving) and leave by one that leads
// away from it (an edge leaving): two roads, an entry ending at the block
// and an exit starting there, or one one-way road running along it. Two-way
// roads that touch a block do not serve it (serviceNodes). For a new yard
// (yardLane) the entry is the service node nearest one of its ends, and
// that end is where its trucks drive into the truck lane; when two are as
// near, the one whose road runs the way the trucks would. The exit is the
// service node nearest the other end.
// A yard with the empty buffers at its ends (save version 32, GDD 4.3.3)
// is served only at its short sides: a one-way road counts for an end
// only when it touches that end (yardEndStrip, away from the corners), so
// a road along a long side serves it at neither end. On a tie the road's
// way decides, then the start of its length (e = -1, its first click).
import { angleToDir, convexPolygonsTouch, rectCorners, segmentDistance } from './geometry';
import { closestOnPath, cumulative, pathCrossings, pathPieces, rectEnds, roadPath } from './road';
import type { GameMap, MapRoad, RectShape, RoadRules, StructureShape, Vec2 } from './types';

/** Points on one link closer than this (meters) are one node. */
export const MERGE_M = 0.01;

/** One road piece: its center line from a to b (path), and its width. */
export interface RoadLink {
  a: Vec2; // first point of path
  b: Vec2; // last point of path
  path: Vec2[]; // center line, a to b: two points when straight
  widthM: number;
  oneWay: boolean; // drive only from a to b
  lanes?: 2; // two lanes each way (RoadShape.lanes)
  pieces: Vec2[][]; // convex pieces it covers on the ground
}

export interface RoadNode {
  pos: Vec2;
  entry: boolean; // touches a city road: outside trucks come in here
  service: boolean; // a target's service point: vehicles turn off and onto the road here
}

/** One-way edge of the graph. A two-way road has an edge each way. */
export interface RoadEdge {
  from: number; // node index
  to: number;
  lengthM: number; // along the road (the curve, on a curved road)
  widthM: number; // of the road piece it lies on
  oneWay: boolean; // no edge back: vehicles drive in the middle
  /**
   * On a four-lane road each lane is an edge of its own: 0 = the lane next
   * to the middle line, 1 = the outer lane; `twin` = the other lane's edge,
   * between the same two nodes the same way. Missing on other roads.
   */
  lane?: 0 | 1;
  twin?: number;
  /** Along a curve: the points from node `from` to node `to`, and their distances (cumulative). */
  path?: Vec2[];
  cum?: number[];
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
  return rectEnds(shape);
}

/** The road piece of a road, gate, or trestle; null for anything else. */
export function linkOf(shape: StructureShape): RoadLink | null {
  const poly = rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  switch (shape.type) {
    case 'road': {
      const path = roadPath(shape);
      const pieces = shape.bend ? pathPieces(path, shape.widthM) : [poly];
      return {
        a: path[0]!,
        b: path[path.length - 1]!,
        path,
        widthM: shape.widthM,
        oneWay: shape.oneWay,
        ...(shape.lanes === 2 && !shape.oneWay ? { lanes: 2 as const } : {}),
        pieces,
      };
    }
    case 'gate': {
      const [a, b] = centerLine(shape);
      return { a, b, path: [a, b], widthM: shape.widthM, oneWay: false, pieces: [poly] };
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
      return {
        a,
        b,
        path: [a, b],
        widthM: Math.min(shape.lengthM, shape.widthM),
        oneWay: false,
        pieces: [poly],
      };
    }
    default:
      return null;
  }
}

/** True for the shapes trucks must be able to reach: quays, yard blocks, and gates. */
export function isPathTarget(shape: StructureShape): boolean {
  return (
    shape.type === 'quay' ||
    shape.type === 'yardBlock' ||
    shape.type === 'gate' ||
    shape.type === 'truckPool'
  );
}

interface Point {
  link: number;
  t: number; // fraction along the link, 0 = a, 1 = b
  pos: Vec2;
  entry: boolean;
  service: boolean;
}

/** Builds the graph of these road pieces (see the top of this file). */
export function buildRoadGraph(
  links: readonly RoadLink[],
  cityRoads: readonly MapRoad[],
  tolM: number,
  targets: readonly { anchors: readonly Vec2[]; poly: readonly Vec2[] }[] = [],
): RoadGraph {
  const points: Point[] = [];
  const parent: number[] = [];
  const cums = links.map((l) => cumulative(l.path));
  const lengths = cums.map((c) => c[c.length - 1]!);
  /** The point t (fraction of the length) along a link. */
  const posAt = (link: number, t: number): Vec2 => {
    const path = links[link]!.path;
    const cum = cums[link]!;
    const s = t * lengths[link]!;
    let i = 0;
    while (i < path.length - 2 && cum[i + 1]! < s) i++;
    const p = path[i]!;
    const q = path[i + 1]!;
    const len = cum[i + 1]! - cum[i]!;
    const f = len > 0 ? Math.min(1, Math.max(0, (s - cum[i]!) / len)) : 0;
    return { x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f };
  };
  const add = (link: number, t: number, entry = false, service = false): number => {
    const pos = t <= 0 ? links[link]!.a : t >= 1 ? links[link]!.b : posAt(link, t);
    points.push({ link, t, pos: { ...pos }, entry, service });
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
      for (const crossing of pathCrossings(li.path, lj.path)) {
        union(add(i, crossing.ta), add(j, crossing.tb));
      }
      for (const [k, other] of [
        [i, j],
        [j, i],
      ] as const) {
        const lk = links[k]!;
        const lo = links[other]!;
        [lk.a, lk.b].forEach((end, e) => {
          const c = closestOnPath(end, lo.path);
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
      if (!linkTouches(link, target.poly, tolM)) return;
      for (const at of target.anchors) add(i, closestOnPath(at, link.path).t, false, true);
    });
  }

  // 5. Points along each link, in order; very close ones are one node.
  const byLink: number[][] = links.map(() => []);
  points.forEach((p, idx) => byLink[p.link]!.push(idx));
  byLink.forEach((idxs, i) => {
    const len = lengths[i]!;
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
      nodes.push({ pos: points[root]!.pos, entry: false, service: false });
    }
    return node;
  };
  points.forEach((p, idx) => {
    const node = nodeAt(idx);
    if (p.entry) nodes[node]!.entry = true;
    if (p.service) nodes[node]!.service = true;
  });

  const edges: RoadEdge[] = [];
  const out: number[][] = nodes.map(() => []);
  const inn: number[][] = nodes.map(() => []);
  /** An edge; inner = the link's own points between the two nodes (a curve), in driving order. */
  const addLane = (from: number, to: number, link: RoadLink, inner: Vec2[], lane?: 0 | 1) => {
    const a = nodes[from]!.pos;
    const b = nodes[to]!.pos;
    out[from]!.push(edges.length);
    inn[to]!.push(edges.length);
    const own = lane === undefined ? {} : { lane };
    if (inner.length === 0) {
      edges.push({
        from,
        to,
        lengthM: Math.hypot(b.x - a.x, b.z - a.z),
        widthM: link.widthM,
        oneWay: link.oneWay,
        ...own,
      });
      return;
    }
    const path = [a, ...inner, b];
    const cum = cumulative(path);
    edges.push({
      from,
      to,
      lengthM: cum[cum.length - 1]!,
      widthM: link.widthM,
      oneWay: link.oneWay,
      ...own,
      path,
      cum,
    });
  };
  /** The edge (or, on a four-lane road, the two twin lane edges) from one node to the next. */
  const addEdge = (from: number, to: number, link: RoadLink, inner: Vec2[]) => {
    if (link.lanes !== 2) {
      addLane(from, to, link, inner);
      return;
    }
    const inside = edges.length;
    addLane(from, to, link, inner, 0);
    addLane(from, to, link, inner, 1);
    edges[inside]!.twin = inside + 1;
    edges[inside + 1]!.twin = inside;
  };
  const graphLinks = byLink.map((idxs, i) => {
    const link = links[i]!;
    const cum = cums[i]!;
    const len = lengths[i]!;
    const along: { node: number; t: number }[] = [];
    for (const idx of idxs) {
      const node = nodeAt(idx);
      if (along[along.length - 1]?.node !== node) along.push({ node, t: points[idx]!.t });
    }
    for (let k = 1; k < along.length; k++) {
      // The link's own points strictly between the two nodes.
      const s0 = along[k - 1]!.t * len + MERGE_M;
      const s1 = along[k]!.t * len - MERGE_M;
      const inner = link.path.filter((_, p) => cum[p]! > s0 && cum[p]! < s1);
      addEdge(along[k - 1]!.node, along[k]!.node, link, inner);
      if (!link.oneWay) addEdge(along[k]!.node, along[k - 1]!.node, link, [...inner].reverse());
    }
    return { link, nodes: along.map((x) => x.node) };
  });

  return { nodes, edges, out, in: inn, links: graphLinks };
}

/**
 * Where along the link (fraction, 0 = a) it comes closest to a city road,
 * if that is within reach meters; null otherwise.
 */
function closestToPolyline(link: RoadLink, road: MapRoad, reach: number): number | null {
  const xs = link.path.map((p) => p.x);
  const zs = link.path.map((p) => p.z);
  const minX = Math.min(...xs) - reach;
  const maxX = Math.max(...xs) + reach;
  const minZ = Math.min(...zs) - reach;
  const maxZ = Math.max(...zs) + reach;
  const cum = cumulative(link.path);
  const total = cum[cum.length - 1]!;
  let best: { dist: number; t: number } | null = null;
  for (let k = 0; k + 1 < road.points.length; k++) {
    const [ax, az] = road.points[k]!;
    const [bx, bz] = road.points[k + 1]!;
    // Quick skip: the city segment is nowhere near the link.
    if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX) continue;
    if (Math.max(az, bz) < minZ || Math.min(az, bz) > maxZ) continue;
    for (let i = 0; i + 1 < link.path.length; i++) {
      const d = segmentDistance(
        link.path[i]!,
        link.path[i + 1]!,
        { x: ax, z: az },
        { x: bx, z: bz },
      );
      if (d.dist > reach || (best && d.dist >= best.dist)) continue;
      const s = cum[i]! + d.ta * (cum[i + 1]! - cum[i]!);
      best = { dist: d.dist, t: total > 0 ? s / total : 0 };
    }
  }
  return best ? best.t : null;
}

/** True when a link comes within tolM meters of a convex polygon. */
export function linkTouches(link: RoadLink, poly: readonly Vec2[], tolM: number): boolean {
  return link.pieces.some((piece) => convexPolygonsTouch(poly, piece, tolM));
}

/** The graph of the road pieces among these shapes (roads, gates, trestles), in their order. */
export function buildRoadNetwork(
  shapes: readonly StructureShape[],
  map: GameMap | null,
  rules: RoadRules,
): RoadGraph {
  const links = shapes.flatMap((s) => {
    const link = linkOf(s);
    return link ? [link] : [];
  });
  const targets = shapes.filter(isPathTarget).map((s) => ({
    anchors: serviceAnchors(s),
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
    if (!linkTouches(link, poly, tolM)) continue;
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

/** Where vehicles come to a target (arrive) and where they leave it from (leave). */
export interface ServiceNodes {
  arrive: number | null;
  leave: number | null;
}

/** True for a container yard sized in slots and rows (not an old one with the 15 m lane). */
function isNewYard(shape: StructureShape): boolean {
  return shape.type === 'yardBlock' && shape.legacyLane !== true;
}

/** True for a container yard with the empty buffers at its ends (served at its short sides only). */
function isBufferedYard(shape: StructureShape): boolean {
  return isNewYard(shape) && shape.type === 'yardBlock' && shape.noEndBuffer !== true;
}

/** Meters of a yard's short side next to each corner that a road touching only there does not count for. */
export const END_CORNER_M = 2;
/** Thickness (meters, inward) of the strip along a yard's short side that a serving road touches. */
const END_STRIP_M = 0.5;

/**
 * The strip just inside one end (short side) of a yard, e = -1 at the start
 * of its length, +1 at its end: a road touching it touches that end, not
 * only a corner (END_CORNER_M kept clear of each).
 */
export function yardEndStrip(shape: RectShape, e: -1 | 1): Vec2[] {
  const d = angleToDir(shape.rotation);
  const half = shape.lengthM / 2 - END_STRIP_M / 2;
  const center = { x: shape.center.x + d.x * e * half, z: shape.center.z + d.z * e * half };
  return rectCorners(center, shape.rotation, END_STRIP_M, shape.widthM - 2 * END_CORNER_M);
}

/**
 * The two ends of a new container yard (the middles of its short sides):
 * -1 at the start of its length, +1 at the end (along its rotation).
 */
export function yardEnds(shape: RectShape): { e: -1 | 1; at: Vec2 }[] {
  const d = angleToDir(shape.rotation);
  const h = shape.lengthM / 2;
  return ([-1, 1] as const).map((e) => ({
    e,
    at: { x: shape.center.x + d.x * e * h, z: shape.center.z + d.z * e * h },
  }));
}

/** The points of a target that its service points come nearest to (see the top of this file). */
export function serviceAnchors(shape: StructureShape): Vec2[] {
  return isNewYard(shape) ? yardEnds(shape).map((x) => x.at) : [{ ...shape.center }];
}

/**
 * The truck lane of a container yard: where trucks come (arrive) and go
 * (leave), and which way they drive along it: dir 1 along the yard's
 * rotation (in at its -1 end), -1 the other way. See the top of this file.
 * An old yard: the service nodes nearest its center, dir 1.
 */
export interface YardLane extends ServiceNodes {
  dir: 1 | -1;
}

/** Ends this close (meters) count as equally near a node. */
const YARD_END_TIE_M = 0.5;

export function yardLane(graph: RoadGraph, shape: StructureShape, tolM: number): YardLane {
  const poly = rectCorners(shape.center, shape.rotation, shape.lengthM, shape.widthM);
  const anchors = isNewYard(shape) ? yardEnds(shape) : [{ e: 1 as const, at: shape.center }];
  const buffered = isBufferedYard(shape);
  const strips = buffered ? anchors.map((a) => yardEndStrip(shape, a.e)) : [];
  // Of each one-way road touching it, the node nearest each anchor; with end buffers, only
  // for the ends it touches.
  const near: { node: number; e: -1 | 1; d: number }[] = [];
  for (const { link, nodes } of graph.links) {
    if (!link.oneWay || !linkTouches(link, poly, tolM)) continue;
    for (const [i, a] of anchors.entries()) {
      if (buffered && !linkTouches(link, strips[i]!, tolM)) continue;
      let best: { node: number; d: number } | null = null;
      for (const n of nodes) {
        const p = graph.nodes[n]!.pos;
        const d = Math.hypot(p.x - a.at.x, p.z - a.at.z);
        if (!best || d < best.d) best = { node: n, d };
      }
      if (best) near.push({ ...best, e: a.e });
    }
  }
  const along = angleToDir(shape.rotation);
  // How far the roads into a node run along the yard's length (+ along its rotation).
  const flow = (n: number) => {
    let sum = 0;
    for (const e of graph.in[n]!) {
      const a = graph.nodes[graph.edges[e]!.from]!.pos;
      const b = graph.nodes[n]!.pos;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len > 0) sum += ((b.x - a.x) * along.x + (b.z - a.z) * along.z) / len;
    }
    return sum;
  };
  // An old yard: the nearest, the first found on a tie (as before version 31).
  const tie = isNewYard(shape) ? YARD_END_TIE_M : 0;
  const pick = (list: typeof near, prefer: (c: (typeof near)[number]) => number) => {
    let best: (typeof near)[number] | null = null;
    for (const c of list) {
      if (!best || c.d < best.d - tie) best = c;
      else if (Math.abs(c.d - best.d) <= tie && prefer(c) > prefer(best)) best = c;
    }
    return best;
  };
  // In at an end, the trucks drive toward the other: dir = -e. A road running that way wins a
  // tie; then, with end buffers, the start of the yard's length.
  const arrive = pick(
    near.filter((c) => graph.in[c.node]!.length > 0),
    (c) => (tie > 0 && -c.e * flow(c.node) > 0 ? 2 : 0) + (buffered && c.e === -1 ? 1 : 0),
  );
  const dir: 1 | -1 = arrive && arrive.e === 1 ? -1 : 1;
  const exitEnd = isNewYard(shape) ? dir : 1;
  const leave = pick(
    near.filter((c) => graph.out[c.node]!.length > 0 && c.e === exitEnd),
    () => 0,
  );
  return { arrive: arrive?.node ?? null, leave: leave?.node ?? null, dir };
}

/**
 * The service nodes of a target. A quay or gate: its targetNode both ways.
 * A yard block: of the one-way roads that touch it, the node of each
 * nearest the block's center; the nearest of those with an edge arriving
 * is where trucks come in, the nearest with an edge leaving where they go
 * out (see the top of this file). null where there is none.
 */
export function serviceNodes(graph: RoadGraph, shape: StructureShape, tolM: number): ServiceNodes {
  if (shape.type !== 'yardBlock') {
    const node = targetNode(graph, shape, tolM);
    return { arrive: node, leave: node };
  }
  const { arrive, leave } = yardLane(graph, shape, tolM);
  return { arrive, leave };
}

/**
 * Why trucks cannot use a target:
 * - noRoad: no road touches it;
 * - noCity: a gate that trucks cannot reach from the city roads, or leave back to them;
 * - noYardIn / noYardOut: a yard block without a one-way road leading in / out;
 * - noGate: a quay or yard block that trucks cannot reach from a good gate, or leave back to it.
 */
export type PathProblemReason = 'noRoad' | 'noCity' | 'noYardIn' | 'noYardOut' | 'noGate';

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
    .map((t) => ({
      ...t,
      node: targetNode(graph, t.shape, tolM),
      ...serviceNodes(graph, t.shape, tolM),
    }));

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
    else if (t.arrive === null) reason = 'noYardIn';
    else if (t.leave === null) reason = 'noYardOut';
    else if (!fromGate[t.arrive] || !toGate[t.leave]) reason = 'noGate';
    if (reason) problems.push({ tag: t.tag, at: { ...t.shape.center }, reason });
  }
  return problems;
}

/** True when the map has city roads a gate can connect to. */
export function mapHasCityRoads(map: GameMap | null): boolean {
  return map !== null && map.roads.length > 0;
}

/** Where three or more road pieces meet (a T-junction or a crossroads), and how far it reaches. */
export interface Junction {
  at: Vec2;
  radiusM: number; // half the width of the widest road there
}

/**
 * The junctions of a graph: nodes with three or more neighbouring nodes.
 * Road markings stop there (render/), so the junction area stays plain.
 */
export function junctionsOf(graph: RoadGraph): Junction[] {
  const out: Junction[] = [];
  graph.nodes.forEach((node, i) => {
    const neighbours = new Set<number>();
    let half = 0;
    for (const e of graph.out[i]!) {
      neighbours.add(graph.edges[e]!.to);
      half = Math.max(half, graph.edges[e]!.widthM / 2);
    }
    for (const e of graph.in[i]!) {
      neighbours.add(graph.edges[e]!.from);
      half = Math.max(half, graph.edges[e]!.widthM / 2);
    }
    if (neighbours.size >= 3) out.push({ at: { ...node.pos }, radiusM: half });
  });
  return out;
}
