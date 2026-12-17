import { describe, expect, it } from 'vitest';
import { pointInPolygon, rectCorners } from '../../shared/geometry';
import rules from '../../data/rules.json';
import { equipmentItem } from '../equipment';
import { fleetView } from '../snapshot';
import { GATE, build, runTo, runUntil, seaWorld, terminal } from '../testing/terminal';
import type { World } from '../world';
import { buyEquipment, leadS } from './deliveries';
import { NO_GATE } from './gate';

const GAP_S = rules.deliveries.batchGapH * 3600;
const TRUCK = 'terminal-truck'; // by road, 4 per batch
const LEAD_S = leadS(equipmentItem(TRUCK)!);

const gatePoly = rectCorners(GATE.center, GATE.rotation, GATE.lengthM, GATE.widthM);
const inGate = (w: World) => w.units.filter((u) => pointInPolygon(u.pos, gatePoly));

describe('equipment from the dealer, by road', () => {
  it('drives in from the city through the gate, one at a time, batch by batch', () => {
    const { w } = terminal();
    expect(buyEquipment(w, TRUCK, 6).ok).toBe(true);
    runTo(w, LEAD_S);
    expect(w.units).toEqual([]);

    // One new vehicle per step at most, at the city entry (the city road is at x = 50).
    runUntil(w, () => w.units.length > 0, 5);
    expect(w.units).toHaveLength(1);
    const first = w.units[0]!;
    expect(first.state).toBe('delivering');
    expect(first.pos.x).toBeLessThan(80);
    expect(w.vehicles.map((v) => v.id)).toContain(first.id);

    runUntil(w, () => w.units.length === 4 && w.units.every((u) => u.state === 'idle'));
    expect(inGate(w)).toHaveLength(4);
    expect(w.vehicles).toEqual([]); // parked off the road
    expect(w.events.filter((e) => e.type === 'equipmentDelivered')).toHaveLength(4);
    expect(w.gameTime).toBeLessThan(LEAD_S + GAP_S); // the second batch is not due yet
    expect(w.orders[0]!.sent).toBe(4);

    runUntil(w, () => w.units.length === 6 && w.units.every((u) => u.state === 'idle'));
    expect(w.gameTime).toBeGreaterThanOrEqual(LEAD_S + GAP_S);
    expect(w.orders).toEqual([]);
    // Parked apart from each other.
    for (const a of w.units) {
      for (const b of w.units) {
        if (a !== b) expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThan(5);
      }
    }
  });

  it('waits at the dealer while no gate is reached from the city', () => {
    const w = seaWorld();
    build(w, GATE); // no road to it
    buyEquipment(w, TRUCK, 2);
    runTo(w, LEAD_S + 100);
    expect(w.units).toEqual([]);
    expect(fleetView(w).orders).toEqual([
      expect.objectContaining({ count: 2, sent: 0, nextDueAt: LEAD_S, held: NO_GATE }),
    ]);
  });

  it('appears right in the gate on a map without city roads', () => {
    const w = seaWorld();
    w.map = null;
    build(w, GATE);
    buyEquipment(w, TRUCK, 1);
    runTo(w, LEAD_S + 1);
    expect(w.units).toHaveLength(1);
    runUntil(w, () => w.units[0]!.state === 'idle', 3);
    expect(inGate(w)).toHaveLength(1);
  });
});
