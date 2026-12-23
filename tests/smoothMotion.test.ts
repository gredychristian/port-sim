// The movers and ships layers with the drawing clock (render/renderClock.ts,
// docs/architecture.md section 6): at 1x the sim steps once per real
// second, but snapshots come 20 times per second, most with the same
// gameTime. Those must not stop the picture: a truck and a ship move on
// every frame.
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import shipsJson from '../src/data/ships.json';
import linesJson from '../src/data/shipping-lines.json';
import { createMoverLayer } from '../src/render/layers/movers';
import { createShipLayer } from '../src/render/layers/ships';
import { createRenderClock } from '../src/render/renderClock';
import { MOVER_STRIDE, MoverKind, type ShipView } from '../src/shared/protocol';
import type { ShipsData, ShippingLinesData } from '../src/shared/types';

const ships = shipsJson as ShipsData;
const lines = linesJson as ShippingLinesData;
const feeder = ships.classes[0]!;

const TRUCK = 5;
const SHIP = 9;
const TRUCK_MS = 8; // m per game second
const SHIP_MS = 4;

/**
 * Runs 1x for realMs: a snapshot every 50 ms (gameTime steps once per
 * second), a frame every 1/60 s. Returns where the truck and the ship are
 * drawn at each frame.
 */
function run(realMs: number): { truck: number; ship: number }[] {
  const clock = createRenderClock();
  const movers = createMoverLayer(undefined, clock);
  const shipLayer = createShipLayer(undefined, clock);
  shipLayer.setWorld(ships.classes, lines.lines);
  const camera = new THREE.PerspectiveCamera();
  const out: { truck: number; ship: number }[] = [];
  let nextSnap = 0;
  for (let now = 0; now <= realMs; now += 1000 / 60) {
    while (nextSnap <= now) {
      const gameTime = Math.floor(nextSnap / 1000); // 1x: one step per real second
      const clockTime = nextSnap / 1000;
      const data = new Float32Array(MOVER_STRIDE);
      data.set([TRUCK, MoverKind.truck, 1000 + TRUCK_MS * gameTime, -500, 0, 0]);
      clock.push(clockTime, 1, nextSnap);
      movers.push(data, gameTime);
      movers.pushCranes([], gameTime);
      movers.pushYardMachines([]);
      shipLayer.push(
        [
          {
            id: SHIP,
            classId: feeder.id,
            lineId: lines.lines[0]!.id,
            pos: { x: 2000 + SHIP_MS * gameTime, z: -3000 },
            heading: 0,
            hatches: [],
          } as unknown as ShipView,
        ],
        gameTime,
      );
      nextSnap += 50;
    }
    clock.update(now);
    movers.update(camera, false);
    shipLayer.update(camera, false);
    out.push({
      truck: movers.positionOf(TRUCK)!.x,
      ship: shipLayer.cargoHost.frameOf(SHIP)!.position.x,
    });
  }
  return out;
}

describe('smooth motion at 1x (most snapshots with the same gameTime)', () => {
  it('the truck and the ship move on every frame, at their real speed', () => {
    const frames = run(6000);
    // From 2 s on (the picture is about 1 s behind the sim at 1x).
    for (let i = 121; i < frames.length; i++) {
      const truck = frames[i]!.truck - frames[i - 1]!.truck;
      const ship = frames[i]!.ship - frames[i - 1]!.ship;
      expect(truck).toBeGreaterThan(0);
      expect(ship).toBeGreaterThan(0);
      expect(truck).toBeCloseTo(TRUCK_MS / 60, 3);
      expect(ship).toBeCloseTo(SHIP_MS / 60, 3);
    }
  });
});
