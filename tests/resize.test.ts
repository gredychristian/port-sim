// Resizing a built quay or container yard from the design mode: the plan
// rules and price (shared/plan.ts), applying it in the sim (sim/build.ts),
// and lining a side up with a parallel side nearby (ui/edgeSnap.ts).
import { describe, expect, it } from 'vitest';
import { checkPlan, resizeCost, type Plan } from '../src/shared/plan';
import type { Container, RectShape, Structure } from '../src/shared/types';
import { yardLayout } from '../src/shared/yard';
import { BUILD_RULES, applyPlan } from '../src/sim/build';
import { PRICES } from '../src/sim/prices';
import {
  QUAY,
  YARD,
  addUnit,
  berthedShip,
  staffQuays,
  terminal,
} from '../src/sim/testing/terminal';
import { segmentsOf, snapEdgeOffset } from '../src/ui/edgeSnap';
import { built } from '../src/shared/testing/built';

const COSTS = BUILD_RULES.buildCost;

/** The rectangle of a shape, longer by `more` meters at its end B (the other end stays). */
function longer(s: RectShape, more: number): RectShape {
  const dx = Math.cos(s.rotation) * (more / 2);
  const dz = -Math.sin(s.rotation) * (more / 2);
  return {
    center: { x: s.center.x + dx, z: s.center.z + dz },
    rotation: s.rotation,
    lengthM: s.lengthM + more,
    widthM: s.widthM,
  };
}

const resize = (structureId: number, rect: RectShape, key = 1): Plan => ({
  items: [{ key, action: 'resize', structureId, rect }],
});

describe('resize: price', () => {
  const yard: Structure = built(1, YARD);

  it('the area gained costs the build price', () => {
    expect(resizeCost(yard, longer(yard, 20), COSTS)).toBe(20 * YARD.widthM * COSTS.yardPerM2);
  });

  it('the area lost pays back resizeRefundShare of its price', () => {
    expect(resizeCost(yard, longer(yard, -20), COSTS)).toBe(
      -Math.round(20 * YARD.widthM * COSTS.yardPerM2 * PRICES.buildCost.resizeRefundShare),
    );
  });
});

describe('resize: plan rules', () => {
  it('checks the new size like a new object: no overlap with the road it touches', () => {
    const { w, yardId } = terminal();
    const ctx = { money: 1e12, structures: w.structures, map: w.map, rules: BUILD_RULES };
    const yard = w.structures.find((s) => s.id === yardId)!;
    expect(checkPlan(resize(yardId, longer(yard, 26)), ctx).issues).toEqual([]);
    // 10 m wider toward the main road (its side at z = -1005) reaches over it.
    const wider: RectShape = {
      ...yard,
      center: { x: yard.center.x, z: yard.center.z + 5 },
      widthM: yard.widthM + 10,
    };
    expect(checkPlan(resize(yardId, wider), ctx).issues.map((i) => i.reason)).toEqual([
      'Tumpang tindih dengan bangunan yang sudah ada.',
    ]);
  });

  it('only quays and container yards, without turning them, once each', () => {
    const { w, gateId, yardId } = terminal();
    const ctx = { money: 1e12, structures: w.structures, map: w.map, rules: BUILD_RULES };
    const gate = w.structures.find((s) => s.id === gateId)!;
    const yard = w.structures.find((s) => s.id === yardId)!;
    const why = (plan: Plan) => checkPlan(plan, ctx).issues.map((i) => i.reason);
    expect(why(resize(gateId, longer(gate, 10)))).toEqual([
      'Ukuran bangunan ini tidak bisa diubah.',
    ]);
    expect(why(resize(yardId, { ...longer(yard, 10), rotation: 0.1 }))).toEqual([
      'Mengubah ukuran tidak boleh memutar bangunan.',
    ]);
    expect(
      why({
        items: [
          { key: 1, action: 'resize', structureId: yardId, rect: longer(yard, 10) },
          { key: 2, action: 'resize', structureId: yardId, rect: longer(yard, 20) },
        ],
      }),
    ).toEqual(['Ukuran bangunan ini sudah diubah di rencana ini.']);
  });
});

describe('resize: applied by the sim', () => {
  it('a bigger yard: pays, keeps its id, and gets the slot grid of its new size', () => {
    const { w, yardId } = terminal();
    const yard = w.structures.find((s) => s.id === yardId)!;
    const money = w.money;
    const rect = longer(yard, 26);
    expect(applyPlan(w, resize(yardId, rect))).toEqual({ ok: true });
    expect(w.money).toBe(money - resizeCost(yard, rect, COSTS));
    const after = w.structures.find((s) => s.id === yardId)!;
    expect(after).toMatchObject({ type: 'yardBlock', lengthM: 226, use: 'import' });
    const block = w.yardBlocks.find((b) => b.id === yardId)!;
    expect(block.slotSizes).toHaveLength(yardLayout(after, BUILD_RULES.yard).lanes);
    expect(block.slotSizes.length).toBeGreaterThan(yardLayout(yard, BUILD_RULES.yard).lanes);
  });

  it('a smaller yard pays part of its price back', () => {
    const { w, yardId } = terminal();
    const yard = w.structures.find((s) => s.id === yardId)!;
    const money = w.money;
    expect(applyPlan(w, resize(yardId, longer(yard, -50)))).toEqual({ ok: true });
    expect(w.money).toBeGreaterThan(money);
  });

  it('refuses what is in use: containers in the yard, equipment posted, a ship at the quay', () => {
    const t = terminal();
    const yard = t.w.structures.find((s) => s.id === t.yardId)!;
    t.w.containers.set(9999, {
      id: 9999,
      loc: { at: 'yard', blockId: t.yardId, bay: 0, row: 0, tier: 1 },
    } as unknown as Container);
    expect(applyPlan(t.w, resize(t.yardId, longer(yard, 26)))).toMatchObject({
      ok: false,
      reason: 'Container yard ini masih berisi container. Tunggu sampai semuanya diambil.',
    });

    const u = terminal();
    addUnit(u.w, 'reach-stacker-45', YARD.center, { at: 'yard', blockId: u.yardId });
    const uYard = u.w.structures.find((s) => s.id === u.yardId)!;
    expect(applyPlan(u.w, resize(u.yardId, longer(uYard, 26)))).toMatchObject({
      ok: false,
      reason: 'Ada alat yang ditugaskan di sini. Tugaskan alat itu ke tempat lain dulu.',
    });

    const q = terminal();
    staffQuays(q.w); // a ship berths only at a quay with an HMC (GDD 3.4.5.1)
    berthedShip(q.w, 100);
    for (const x of q.w.units) if (x.post?.at === 'quay') delete x.post; // only the ship is left
    const quay = q.w.structures.find((s) => s.id === q.quayId)!;
    expect(quay.lengthM).toBe(QUAY.lengthM);
    expect(applyPlan(q.w, resize(q.quayId, longer(quay, 50)))).toMatchObject({
      ok: false,
      reason: 'Dermaga ini sedang dipakai kapal. Tunggu sampai kapal pergi.',
    });
  });
});

describe('edge snap', () => {
  // A moving side running east-west (dir = east), moving north-south (normal = south).
  const origin = { x: 0, z: 0 };
  const east = { x: 1, z: 0 };
  const south = { x: 0, z: 1 };
  // Another block's north side at z = 50, from x = 100 to 300.
  const segments = segmentsOf([
    [
      { x: 100, z: 50 },
      { x: 300, z: 50 },
      { x: 300, z: 90 },
      { x: 100, z: 90 },
    ],
  ]);

  it('lines up with a parallel side nearby and gives a dashed guide along it', () => {
    const snap = snapEdgeOffset(origin, east, south, 47, [0, 60], segments, 5);
    expect(snap.offset).toBeCloseTo(50);
    // From the moving side's west end to the far end of the other side.
    expect(snap.guide).toEqual([
      { x: 0, z: 50 },
      { x: 300, z: 50 },
    ]);
  });

  it('picks the nearest line, and does not snap when none is within reach', () => {
    expect(snapEdgeOffset(origin, east, south, 86, [0, 60], segments, 5).offset).toBeCloseTo(90);
    const free = snapEdgeOffset(origin, east, south, 70, [0, 60], segments, 5);
    expect(free).toEqual({ offset: 70, guide: null });
  });

  it('ignores sides that are not parallel', () => {
    // The block's west and east sides run north-south: never a line for an east-west side.
    const snap = snapEdgeOffset(origin, east, south, 100, [0, 60], segments, 5);
    expect(snap.guide).toBeNull();
  });
});
