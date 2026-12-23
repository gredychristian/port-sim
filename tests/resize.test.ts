// Resizing a built quay or container yard from the design mode: the plan
// rules and price (shared/plan.ts), applying it in the sim (sim/build.ts),
// and lining a side up with a parallel side nearby (ui/edgeSnap.ts).
import { describe, expect, it } from 'vitest';
import { checkPlan, resizeCost, type Plan } from '../src/shared/plan';
import type { Container, RectShape, Structure } from '../src/shared/types';
import { yardLayout } from '../src/shared/yard';
import { YARD_ROW_WIDTH_M, YARD_SLOT_LENGTH_M } from '../src/shared/geometry';
import { LEGACY_YARD_RESIZE, NO_BUFFER_YARD_RESIZE } from '../src/shared/plan';
import { BUILD_RULES, applyPlan } from '../src/sim/build';
import { PRICES } from '../src/sim/prices';
import {
  QUAY,
  YARD,
  addUnit,
  berthedShip,
  build,
  makeLegacyYard,
  staffQuays,
  terminal,
} from '../src/sim/testing/terminal';
import { testYard } from '../src/sim/testing/yards';
import type { World } from '../src/sim/world';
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

/** Two slots: a container yard grows and shrinks in whole slots (GDD 4.5.5). */
const TWO_SLOTS = 2 * YARD_SLOT_LENGTH_M;

/**
 * A container yard on free land with no road at its ends: the terminal's
 * yards have roads across both ends (GDD 4.3.3), so they cannot grow there.
 */
function looseYard(w: World): Structure {
  const [id] = build(w, testYard({ x: 1000, z: -1500 }));
  return w.structures.find((s) => s.id === id)!;
}

const resize = (structureId: number, rect: RectShape, key = 1): Plan => ({
  items: [{ key, action: 'resize', structureId, rect }],
});

describe('resize: price', () => {
  const yard: Structure = built(1, YARD);

  it('the area gained costs the build price', () => {
    expect(resizeCost(yard, longer(yard, TWO_SLOTS), COSTS)).toBeCloseTo(
      TWO_SLOTS * YARD.widthM * COSTS.yardPerM2,
      -1,
    );
  });

  it('the area lost pays back resizeRefundShare of its price', () => {
    expect(resizeCost(yard, longer(yard, -TWO_SLOTS), COSTS)).toBeCloseTo(
      -Math.round(TWO_SLOTS * YARD.widthM * COSTS.yardPerM2 * PRICES.buildCost.resizeRefundShare),
      -1,
    );
  });
});

describe('resize: plan rules', () => {
  it('checks the new size like a new object: no overlap with the road it touches', () => {
    const { w, yardId } = terminal();
    const ctx = { money: 1e12, structures: w.structures, map: w.map, rules: BUILD_RULES };
    const yard = w.structures.find((s) => s.id === yardId)!;
    expect(checkPlan(resize(yardId, longer(yard, -TWO_SLOTS)), ctx).issues).toEqual([]);
    // 2 slots longer: over the road across its end (GDD 4.3.3: it touches the end).
    expect(
      checkPlan(resize(yardId, longer(yard, TWO_SLOTS)), ctx).issues.map((i) => i.reason),
    ).toEqual(['Tumpang tindih dengan bangunan yang sudah ada.']);
    // 4 rows (11.4 m) wider toward the main road, 10 m away: reaches over it.
    const wider: RectShape = {
      ...yard,
      center: { x: yard.center.x, z: yard.center.z + 2 * YARD_ROW_WIDTH_M },
      widthM: yard.widthM + 4 * YARD_ROW_WIDTH_M,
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
    expect(why(resize(yardId, { ...longer(yard, -TWO_SLOTS), rotation: 0.1 }))).toEqual([
      'Mengubah ukuran tidak boleh memutar bangunan.',
    ]);
    expect(
      why({
        items: [
          { key: 1, action: 'resize', structureId: yardId, rect: longer(yard, -TWO_SLOTS) },
          { key: 2, action: 'resize', structureId: yardId, rect: longer(yard, -2 * TWO_SLOTS) },
        ],
      }),
    ).toEqual(['Ukuran bangunan ini sudah diubah di rencana ini.']);
  });

  it('a container yard only in whole slots and rows, 6 to 10 rows', () => {
    const { w, yardId } = terminal();
    const ctx = { money: 1e12, structures: w.structures, map: w.map, rules: BUILD_RULES };
    const yard = w.structures.find((s) => s.id === yardId)!;
    const why = (rect: RectShape) =>
      checkPlan(resize(yardId, rect), ctx).issues.map((i) => i.reason);
    expect(why(longer(yard, -10))).toEqual([
      'Panjang container yard harus kelipatan slot (12,92 m) ditambah zona buffer 12,19 m di kedua ujung.',
    ]);
    // Narrower by one row, from its far side (north): 5 rows.
    const narrow = {
      ...yard,
      center: { x: yard.center.x, z: yard.center.z + YARD_ROW_WIDTH_M / 2 },
      widthM: yard.widthM - YARD_ROW_WIDTH_M,
    };
    expect(why(narrow)).toEqual([
      'Container yard terlalu sempit: paling sedikit 6 baris container + 1 jalur truk.',
    ]);
    // Wider by 2 rows on its far side: 8 rows is a good size (only the loop road behind is in the way).
    const wide = {
      ...yard,
      center: { x: yard.center.x, z: yard.center.z - YARD_ROW_WIDTH_M },
      widthM: yard.widthM + 2 * YARD_ROW_WIDTH_M,
    };
    expect(why(wide)).toEqual(['Tumpang tindih dengan bangunan yang sudah ada.']);
    // 5 more rows: 11 rows is too wide.
    const tooWide = {
      ...yard,
      center: { x: yard.center.x, z: yard.center.z - 2.5 * YARD_ROW_WIDTH_M },
      widthM: yard.widthM + 5 * YARD_ROW_WIDTH_M,
    };
    expect(why(tooWide)[0]).toBe(
      'Container yard terlalu lebar: paling banyak 10 baris container + 1 jalur truk.',
    );
  });

  it('an old container yard (the 15 m drive lane) cannot be resized', () => {
    const { w, yardId } = terminal();
    makeLegacyYard(w, yardId);
    const ctx = { money: 1e12, structures: w.structures, map: w.map, rules: BUILD_RULES };
    const yard = w.structures.find((s) => s.id === yardId)!;
    expect(
      checkPlan(resize(yardId, longer(yard, TWO_SLOTS)), ctx).issues.map((i) => i.reason),
    ).toEqual([LEGACY_YARD_RESIZE]);
  });

  it('a container yard without end buffers (an older save) cannot be resized', () => {
    const { w, yardId } = terminal();
    const yard = w.structures.find((s) => s.id === yardId)!;
    if (yard.type === 'yardBlock') yard.noEndBuffer = true;
    const ctx = { money: 1e12, structures: w.structures, map: w.map, rules: BUILD_RULES };
    expect(
      checkPlan(resize(yardId, longer(yard, -TWO_SLOTS)), ctx).issues.map((i) => i.reason),
    ).toEqual([NO_BUFFER_YARD_RESIZE]);
  });
});

describe('resize: applied by the sim', () => {
  it('a bigger yard: pays, keeps its id, and gets the slot grid of its new size', () => {
    const { w } = terminal();
    const yard = looseYard(w);
    const yardId = yard.id;
    const money = w.money;
    const rect = longer(yard, TWO_SLOTS);
    expect(applyPlan(w, resize(yardId, rect))).toEqual({ ok: true });
    expect(w.money).toBe(money - resizeCost(yard, rect, COSTS));
    const after = w.structures.find((s) => s.id === yardId)!;
    expect(after).toMatchObject({ type: 'yardBlock', use: 'import' });
    expect(after.lengthM).toBeCloseTo(17 * YARD_SLOT_LENGTH_M + 2 * BUILD_RULES.yard.endBufferM, 9);
    const block = w.yardBlocks.find((b) => b.id === yardId)!;
    expect(block.slotSizes).toHaveLength(yardLayout(after, BUILD_RULES.yard).lanes);
    expect(block.slotSizes.length).toBeGreaterThan(yardLayout(yard, BUILD_RULES.yard).lanes);
  });

  it('a smaller yard pays part of its price back', () => {
    const { w, yardId } = terminal();
    const yard = w.structures.find((s) => s.id === yardId)!;
    const money = w.money;
    expect(applyPlan(w, resize(yardId, longer(yard, -2 * TWO_SLOTS)))).toEqual({ ok: true });
    expect(w.money).toBeGreaterThan(money);
  });

  it('refuses what is in use: containers in the yard, equipment posted, a ship at the quay', () => {
    const t = terminal();
    const yard = t.w.structures.find((s) => s.id === t.yardId)!;
    t.w.containers.set(9999, {
      id: 9999,
      loc: { at: 'yard', blockId: t.yardId, bay: 0, row: 0, tier: 1 },
    } as unknown as Container);
    expect(applyPlan(t.w, resize(t.yardId, longer(yard, -TWO_SLOTS)))).toMatchObject({
      ok: false,
      reason: 'Container yard ini masih berisi container. Tunggu sampai semuanya diambil.',
    });

    const u = terminal();
    addUnit(u.w, 'reach-stacker-45', YARD.center, { at: 'yard', blockId: u.yardId });
    const uYard = u.w.structures.find((s) => s.id === u.yardId)!;
    expect(applyPlan(u.w, resize(u.yardId, longer(uYard, -TWO_SLOTS)))).toMatchObject({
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
