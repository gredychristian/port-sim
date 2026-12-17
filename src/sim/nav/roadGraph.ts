// The road graph of the world (GDD 3.6, docs/architecture.md section 8).
//
// The graph itself is made by the pure functions of shared/roadGraph.ts,
// which the UI also uses for its warnings while the player draws a plan.
// Here the sim keeps it in step with the world:
// - the graph is rebuilt only when road pieces (roads, gates, trestles)
//   are built or demolished, and after load (it is never saved);
// - after every change of the structures, the path warnings are found
//   again: quays, yard blocks, and gates that trucks cannot use. Each place
//   that newly has no road gets a pathInvalid SimEvent (notification,
//   sound); the whole list goes to the main thread in the next snapshot,
//   which marks the places in the 2D and 3D views.
import type { PathWarning } from '../../shared/protocol';
import { buildRoadNetwork, linkOf, mapHasCityRoads, pathProblems } from '../../shared/roadGraph';
import type { GateShape, RulesData, Structure, StructureShape } from '../../shared/types';
import rulesJson from '../../data/rules.json';
import type { World } from '../world';

const rules: RulesData = rulesJson;

/** True for the shapes that are part of the road graph. */
export function isRoadPiece(shape: StructureShape): boolean {
  return linkOf(shape) !== null;
}

/** Builds the road graph again from the world's structures. */
export function rebuildRoadGraph(w: World): void {
  w.roadGraph = buildRoadNetwork(w.structures, w.map, rules.road);
}

/**
 * Finds the path warnings again. events = true sends a pathInvalid event
 * for each place that was fine before (not after load: nothing is new then).
 */
export function updatePathWarnings(w: World, opts: { events: boolean }): void {
  const warnings: PathWarning[] = pathProblems(
    w.roadGraph,
    w.structures.map((s) => ({ tag: s.id, shape: s })),
    mapHasCityRoads(w.map),
    rules.road.joinToleranceM,
  ).map((p) => ({ targetId: p.tag, at: p.at, reason: p.reason }));

  if (opts.events) {
    const before = new Set(w.pathWarnings.map((x) => x.targetId));
    for (const x of warnings) {
      if (before.has(x.targetId)) continue;
      w.events.push({ type: 'pathInvalid', targetId: x.targetId, at: x.at });
    }
  }
  if (JSON.stringify(warnings) !== JSON.stringify(w.pathWarnings)) {
    w.pathWarnings = warnings;
    w.pathWarningsChanged = true;
  }
}

/**
 * Call after the structures changed. roadsChanged = road pieces were built
 * or demolished: only then is the graph rebuilt.
 */
export function afterStructuresChanged(w: World, roadsChanged: boolean): void {
  if (roadsChanged) rebuildRoadGraph(w);
  updatePathWarnings(w, { events: true });
}

/** Gates trucks can use: no path warning (a road reaches them from the city, and back). */
export function goodGates(w: World): (Structure & GateShape)[] {
  const warned = new Set(w.pathWarnings.map((p) => p.targetId));
  return w.structures.filter(
    (s): s is Structure & GateShape => s.type === 'gate' && !warned.has(s.id),
  );
}
