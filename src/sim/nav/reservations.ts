// Junction reservations (GDD 3.6.5, docs/architecture.md section 8).
//
// Every node of the road graph has a box around it (systems/vehicles.ts
// sizes it). A vehicle may only drive into the box when it holds the node.
// It asks just before its stop line, and lets go once its rear is out of
// the box on the other side.
//
// Who may hold a node at the same time:
// - at a junction (not exactly two neighbouring nodes), and for any U-turn:
//   one vehicle only;
// - at a node with exactly two neighbours (a joint in a straight road):
//   two vehicles driving straight through in opposite directions, because
//   they keep to their own lanes. Two in the same direction never: the
//   second one waits behind the first. Except side by side in the two
//   lanes of a four-lane road (Movement.lane), where both lanes go on
//   apart through the node.
//
// No deadlock: the vehicle side (systems/vehicles.ts) asks for all the
// nodes up to the first edge with room for the whole vehicle behind the
// traffic on it, all at once or none. So a holder can always drive out of
// every box it holds, and a waiting vehicle holds nothing.

/** Driving through `node`, coming from neighbour `from`, going on to neighbour `to`. */
export interface Movement {
  node: number;
  from: number;
  to: number;
  /** Straight on in this lane of a four-lane road, where the two lanes stay apart through the node. */
  lane?: 0 | 1;
}

interface Holder {
  vehicle: number;
  from: number;
  to: number;
  lane?: 0 | 1;
}

export class Reservations {
  private held = new Map<number, Holder[]>();

  /** isJoint(node): the node has exactly two neighbouring nodes. */
  constructor(private isJoint: (node: number) => boolean) {}

  /** True when the vehicle may drive this movement now. */
  canHold(vehicle: number, m: Movement): boolean {
    const holders = this.held.get(m.node);
    if (!holders) return true;
    return holders.every((h) => h.vehicle === vehicle || this.compatible(m.node, h, m));
  }

  /** Reserves every movement, or none when one of them is taken. Returns true when reserved. */
  tryReserve(vehicle: number, moves: readonly Movement[]): boolean {
    if (!moves.every((m) => this.canHold(vehicle, m))) return false;
    for (const m of moves) {
      const holders = this.held.get(m.node) ?? [];
      if (!holders.some((h) => h.vehicle === vehicle)) {
        holders.push(
          m.lane === undefined
            ? { vehicle, from: m.from, to: m.to }
            : { vehicle, from: m.from, to: m.to, lane: m.lane },
        );
      }
      this.held.set(m.node, holders);
    }
    return true;
  }

  /** True when this vehicle holds the node. */
  holds(vehicle: number, node: number): boolean {
    return this.held.get(node)?.some((h) => h.vehicle === vehicle) ?? false;
  }

  /** The vehicles holding a node. */
  holdersOf(node: number): number[] {
    return (this.held.get(node) ?? []).map((h) => h.vehicle);
  }

  release(vehicle: number, node: number): void {
    const holders = this.held.get(node);
    if (!holders) return;
    const left = holders.filter((h) => h.vehicle !== vehicle);
    if (left.length > 0) this.held.set(node, left);
    else this.held.delete(node);
  }

  releaseAll(vehicle: number): void {
    for (const node of [...this.held.keys()]) this.release(vehicle, node);
  }

  private compatible(node: number, a: Holder, b: Movement): boolean {
    const straight = (h: { from: number; to: number }) => h.from !== h.to;
    const apart =
      a.from !== b.from || (a.lane !== undefined && b.lane !== undefined && a.lane !== b.lane);
    return this.isJoint(node) && straight(a) && straight(b) && apart;
  }
}
