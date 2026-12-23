// Which yard machines fit which container yard (shared/yardFit.ts, GDD
// 3.5.1.3, 3.5.1.4, 4.3.3): an RTG only its own row count, a reach stacker
// any row count but with a free strip beyond the truck lane.
import { describe, expect, it } from 'vitest';
import { convexPolygonsOverlap, rectCorners } from './geometry';
import { built } from './testing/built';
import type { EquipmentItem, Structure, YardBlockShape, YardRules } from './types';
import { yardShapeSize } from './yard';
import { apronRect, noYardFitText, yardFitText, yardMachineProblem } from './yardFit';

// As rules.json yard (shared/ does not read data/).
const RULES: YardRules = {
  endBufferM: 12.192,
  equipmentLaneM: 15,
  capacityTiers: 5,
  truckLineM: 2.2,
  truckSideM: 3.6,
  minRows: 6,
  maxRows: 10,
  truckLaneM: 4,
  wheelTrackM: 1.6,
  nearEdgeM: 6,
  farEdgeM: 2.4,
  reachStackerApronM: 10,
};

type Machine = Pick<EquipmentItem, 'kind' | 'model' | 'specs'>;
const RTG: Machine = { kind: 'rtg', model: 'RTG 6+1', specs: { spanRows: 6 } } as Machine;
const STACKER: Machine = { kind: 'reachStacker', model: 'Reach stacker', specs: {} } as Machine;

const yard = (rows: number, id = 1): Structure & YardBlockShape =>
  ({
    ...built(id, {
      type: 'yardBlock',
      center: { x: 1000, z: -1000 },
      rotation: 0,
      ...yardShapeSize(15, rows, RULES),
      use: 'import',
    }),
    name: `CY ${id}`,
  }) as Structure & YardBlockShape;

describe('yard machine fit', () => {
  it('an RTG 6+1 fits only a yard of 6 rows', () => {
    expect(yardMachineProblem(RTG, yard(6), [], RULES)).toBeNull();
    for (const rows of [7, 8, 9, 10]) {
      expect(yardMachineProblem(RTG, yard(rows, 2), [], RULES)).toBe(
        `RTG 6+1 butuh CY 6 baris. CY 2 punya ${rows} baris.`,
      );
    }
  });

  it('a reach stacker fits 6 to 10 rows', () => {
    for (const rows of [6, 7, 8, 9, 10]) {
      expect(yardMachineProblem(STACKER, yard(rows), [], RULES)).toBeNull();
    }
  });

  it('a reach stacker needs its strip free; an RTG does not', () => {
    const y = yard(6);
    const strip = apronRect(y, RULES);
    // Beyond the truck lane (the right side: +z for rotation 0), as long as the yard.
    expect(strip.lengthM).toBe(y.lengthM);
    expect(strip.widthM).toBe(10);
    expect(strip.center.z).toBeCloseTo(y.center.z + y.widthM / 2 + 5, 9);
    const onIt = built(5, {
      type: 'testBox',
      center: { x: 1000, z: strip.center.z },
      rotation: 0,
      lengthM: 20,
      widthM: 6,
    });
    const beside = built(6, {
      type: 'testBox',
      center: { x: 1000, z: strip.center.z + 10 },
      rotation: 0,
      lengthM: 20,
      widthM: 6,
    });
    const box = rectCorners(beside.center, 0, beside.lengthM, beside.widthM);
    const s = rectCorners(strip.center, 0, strip.lengthM, strip.widthM);
    expect(convexPolygonsOverlap(box, s)).toBe(false);
    expect(yardMachineProblem(STACKER, y, [y, beside], RULES)).toBeNull();
    expect(yardMachineProblem(STACKER, y, [y, onIt], RULES)).toContain('strip 10 m');
    expect(yardMachineProblem(RTG, y, [y, onIt], RULES)).toBeNull();
  });

  it('names the machines that fit a row count, from the catalog', () => {
    expect(yardFitText(6, [RTG, STACKER])).toBe('6 baris: RTG 6+1 atau reach stacker');
    expect(yardFitText(8, [RTG, STACKER])).toBe('8 baris: hanya reach stacker');
  });

  it('warns before buying when no yard fits (buying stays allowed)', () => {
    expect(noYardFitText(RTG, [yard(8)], RULES)).toBe(
      'Belum ada container yard yang cocok: RTG 6+1 butuh CY 6 baris + 1 jalur truk.',
    );
    expect(noYardFitText(RTG, [yard(8), yard(6, 2)], RULES)).toBeNull();
    expect(noYardFitText(STACKER, [yard(8)], RULES)).toBeNull();
  });
});
