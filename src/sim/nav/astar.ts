// A* on the road graph (GDD 3.6.2, docs/architecture.md section 8).
//
// Vehicles find their own route; the player never sets it. The cost of an
// edge is the time to drive it (length / speed) plus a penalty for the
// vehicles already on it, so traffic spreads over other roads when one is
// busy. The guess for the rest of the way is the straight-line distance
// at full speed: never more than the real cost, so A* finds the cheapest
// route.
//
// Routes are kept in a RouteCache: emptied when the graph changes, and
// each route is found again after rules.json traffic.routeCacheS, so the
// congestion it was found with does not stay forever.
import type { RoadGraph } from '../../shared/roadGraph';

/** A route: the edges to drive, in order, and their total cost. */
export interface Route {
  edges: number[];
  cost: number;
}

/**
 * The cheapest route from node start to node goal, or null when there is
 * none. edgeCost gives the cost of an edge (index); minCostPerM is the
 * lowest cost of one meter (1 / top speed), for the guess.
 */
export function findRoute(
  graph: RoadGraph,
  start: number,
  goal: number,
  edgeCost: (edge: number) => number,
  minCostPerM: number,
): Route | null {
  const n = graph.nodes.length;
  if (start < 0 || start >= n || goal < 0 || goal >= n) return null;
  const goalPos = graph.nodes[goal]!.pos;
  const guess = (node: number) => {
    const p = graph.nodes[node]!.pos;
    return Math.hypot(p.x - goalPos.x, p.z - goalPos.z) * minCostPerM;
  };

  const best = new Float64Array(n).fill(Infinity); // cheapest cost found to each node
  const via = new Int32Array(n).fill(-1); // edge used to get there
  const done = new Uint8Array(n);
  const open = new MinHeap();
  best[start] = 0;
  open.push(guess(start), start);

  while (open.size > 0) {
    const node = open.pop();
    if (done[node]) continue;
    if (node === goal) break;
    done[node] = 1;
    for (const e of graph.out[node]!) {
      const edge = graph.edges[e]!;
      const cost = best[node]! + edgeCost(e);
      if (cost < best[edge.to]!) {
        best[edge.to] = cost;
        via[edge.to] = e;
        open.push(cost + guess(edge.to), edge.to);
      }
    }
  }
  if (best[goal] === Infinity) return null;

  const edges: number[] = [];
  for (let node = goal; node !== start;) {
    const e = via[node]!;
    edges.push(e);
    node = graph.edges[e]!.from;
  }
  edges.reverse();
  return { edges, cost: best[goal]! };
}

/**
 * Binary min-heap of nodes by priority. Equal priorities come out by the
 * lower node first, so routes never depend on insertion luck.
 */
class MinHeap {
  private keys: number[] = [];
  private nodes: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(key: number, node: number): void {
    this.keys.push(key);
    this.nodes.push(node);
    let i = this.nodes.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    const top = this.nodes[0]!;
    const lastKey = this.keys.pop()!;
    const lastNode = this.nodes.pop()!;
    if (this.nodes.length > 0) {
      this.keys[0] = lastKey;
      this.nodes[0] = lastNode;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.nodes.length && this.less(l, m)) m = l;
        if (r < this.nodes.length && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private less(a: number, b: number): boolean {
    return (
      this.keys[a]! < this.keys[b]! ||
      (this.keys[a] === this.keys[b] && this.nodes[a]! < this.nodes[b]!)
    );
  }

  private swap(a: number, b: number): void {
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
    [this.nodes[a], this.nodes[b]] = [this.nodes[b]!, this.nodes[a]!];
  }
}

/**
 * Found routes by (start, goal), for one graph. A route older than maxAgeS
 * game seconds is found again. Use clear() when the graph changes.
 */
export class RouteCache {
  private routes = new Map<string, { route: Route | null; foundAt: number }>();
  hits = 0; // routes served from the cache (for tests and tuning)

  constructor(private maxAgeS: number) {}

  /** The cached route, or a new one from find(). */
  get(start: number, goal: number, now: number, find: () => Route | null): Route | null {
    const key = `${start}>${goal}`;
    const cached = this.routes.get(key);
    if (cached && now - cached.foundAt < this.maxAgeS) {
      this.hits++;
      return cached.route;
    }
    return this.put(start, goal, now, find());
  }

  /** Stores a route found outside the cache (a vehicle that rerouted). */
  put(start: number, goal: number, now: number, route: Route | null): Route | null {
    this.routes.set(`${start}>${goal}`, { route, foundAt: now });
    return route;
  }

  clear(): void {
    this.routes.clear();
  }
}
