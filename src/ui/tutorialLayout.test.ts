import { describe, expect, it } from 'vitest';
import type { BuildRules, StructureShape, TutorialLayout, Vec2 } from '../shared/types';
import { shapePolygon } from '../shared/plan';
import { centerLine } from '../shared/roadGraph';
import {
  rectFromPoints,
  rectFromSide,
  sideOf,
  snapEnd,
  snapYardLength,
  snapYardWidth,
} from './drawRect';
import { fitRoadEnds, gateAt, roadFromPoints } from './drawRoad';
import {
  EXAMPLE_SNAP_PX,
  exampleBlocked,
  exampleDone,
  exampleGuide,
  exampleObjects,
  exampleSeaPoint,
  exampleShapesToAdd,
  nextClick,
  sameAsExample,
  snapToExample,
  stepExamples,
  type ExampleObject,
} from './tutorialLayout';

// The rules the example needs (the same numbers as rules.json).
const RULES = {
  yard: { nearEdgeM: 6, farEdgeM: 2.4, minRows: 6, maxRows: 10, endBufferM: 12.192 },
  gate: { lengthM: 30, widthM: 36 },
} as unknown as BuildRules;

// The Surabaya example of src/data/tutorial.json.
const LAYOUT: TutorialLayout = {
  yardSlots: 15,
  yardRows: 6,
  roadWidthM: 10,
  quay: [
    [6990, -5250],
    [6990, -4910],
    [6930, -4910],
  ],
  yards: [
    { use: 'import', start: [7020, -5040], lengthDir: 'east', widthDir: 'north' },
    { use: 'export', start: [7020, -5075], lengthDir: 'east', widthDir: 'north' },
  ],
  gate: { center: [7280, -5080], angleDeg: 0 },
  roads: [
    {
      id: 'A',
      oneWay: false,
      points: [
        [6990, -5080],
        [7015, -5080],
      ],
    },
    {
      id: 'B',
      oneWay: true,
      points: [
        [7243.124, -5080],
        [7243.124, -5120],
        [7015, -5120],
        [7015, -5020],
        [7243.124, -5020],
        [7243.124, -5080],
      ],
    },
    {
      id: 'C',
      oneWay: false,
      points: [
        [7243.124, -5080],
        [7265, -5080],
      ],
    },
    {
      id: 'D',
      oneWay: false,
      points: [
        [7295, -5080],
        [7647.1, -5080],
      ],
    },
  ],
  pool: [
    [7100, -4995],
    [7160, -4995],
    [7160, -5015],
  ],
};

const OBJECTS = exampleObjects(LAYOUT, RULES);
const obj = (key: string) => OBJECTS.find((o) => o.key === key)!;
const STEP = { kind: 'step' } as const;

function expectSameRect(a: StructureShape, b: StructureShape) {
  expect(a.type).toBe(b.type);
  expect(a.center.x).toBeCloseTo(b.center.x, 6);
  expect(a.center.z).toBeCloseTo(b.center.z, 6);
  expect(a.rotation).toBeCloseTo(b.rotation, 6);
  expect(a.lengthM).toBeCloseTo(b.lengthM, 6);
  expect(a.widthM).toBeCloseTo(b.widthM, 6);
}

/** All example shapes but those of the given keys (what stands once those are left to draw). */
const allBut = (...keys: string[]) =>
  OBJECTS.filter((o) => !keys.includes(o.key)).flatMap((o) => o.shapes);

describe('example shapes are what the drawing tools make of the clicks', () => {
  it('has every object of the layout, in drawing order', () => {
    expect(OBJECTS.map((o) => o.key)).toEqual([
      'quay',
      'yard:0',
      'yard:1',
      'gate',
      'road:A',
      'road:B',
      'road:C',
      'road:D',
      'pool',
    ]);
    expect(obj('road:B').shapes).toHaveLength(5);
    expect(obj('road:B').road).toEqual({ id: 'B', oneWay: true, widthM: 10 });
  });

  it('quay and pool: three clicks through the 15 degree snap, as drawRect.ts draws them', () => {
    for (const [key, type] of [
      ['quay', 'quay'],
      ['pool', 'truckPool'],
    ] as const) {
      const [a, p, c] = obj(key).clicks as [Vec2, Vec2, Vec2];
      const b = snapEnd(a, p, STEP); // click 2 through the angle snap
      expectSameRect({ type, ...rectFromPoints(a, b, c)! }, obj(key).shapes[0]!);
    }
    const quay = obj('quay').shapes[0]!;
    expect([quay.lengthM, quay.widthM]).toEqual([340, 60]);
  });

  it('container yards: whole slots and rows, 15 x 6, the truck lane on side A-B', () => {
    for (const key of ['yard:0', 'yard:1']) {
      const [a, p, c] = obj(key).clicks as [Vec2, Vec2, Vec2];
      // As ui/design.ts: click 2 snapped to whole slots, click 3 to whole rows.
      const raw = snapEnd(a, p, STEP);
      const len = snapYardLength(Math.hypot(raw.x - a.x, raw.z - a.z), RULES.yard);
      const dir = {
        x: (raw.x - a.x) / Math.hypot(raw.x - a.x, raw.z - a.z),
        z: (raw.z - a.z) / Math.hypot(raw.x - a.x, raw.z - a.z),
      };
      const b = { x: a.x + dir.x * len, z: a.z + dir.z * len };
      const side = sideOf(a, b, c);
      const r = rectFromSide(
        a,
        b,
        len,
        Math.sign(side) * snapYardWidth(Math.abs(side), RULES.yard),
      )!;
      expectSameRect({ type: 'yardBlock', ...r, use: 'import' }, obj(key).shapes[0]!);
      expect(obj(key).shapes[0]!.lengthM).toBeCloseTo(218.1, 1); // 15 slots + 2 end buffers
      expect(obj(key).shapes[0]!.widthM).toBeCloseTo(25.4, 1);
    }
    // Side A-B (the truck lane) on z = -5040 and -5075, the width to its left: both yards
    // run east from the quay, so trucks come in at the end nearest it (GDD 4.3.3). Their
    // short sides touch road B's legs at x = 7015 and 7243.124.
    expect(obj('yard:0').clicks[0]).toEqual({ x: 7020, z: -5040 });
    expect(obj('yard:1').clicks[0]).toEqual({ x: 7020, z: -5075 });
    for (const key of ['yard:0', 'yard:1']) expect(obj(key).shapes[0]!.rotation).toBeCloseTo(0, 9);
  });

  it('gate: one click, as gateAt places it away from any road end', () => {
    const gate = gateAt({ x: 7280, z: -5080 }, 0, RULES.gate, [], 2);
    expectSameRect(gate, obj('gate').shapes[0]!);
  });

  it('roads: one road per two clicks, the ends fitted to the quay (fitRoadEnds)', () => {
    const quay = obj('quay').shapes[0]!;
    const outline = [quay, ...obj('yard:0').shapes, ...obj('yard:1').shapes].map((s) =>
      shapePolygon(s),
    );
    const [a, b] = fitRoadEnds({ x: 6990, z: -5080 }, { x: 7015, z: -5080 }, 10, outline);
    expect(a.x).toBeCloseTo(6990.1, 6); // pulled just off the quay's edge
    const roadA = roadFromPoints(a, b, 10, false)!;
    expectSameRect(roadA, obj('road:A').shapes[0]!);
    // Road B is one-way, its five roads click after click, back to its start.
    const ends = obj('road:B').shapes.map((s) => centerLine(s));
    expect(ends[0]![0]).toEqual({ x: 7243.124, z: -5080 });
    expect(ends[4]![1].x).toBeCloseTo(7243.124, 6);
    expect(ends[4]![1].z).toBeCloseTo(-5080, 6);
    expect(obj('road:B').shapes.every((s) => s.type === 'road' && s.oneWay)).toBe(true);
  });
});

describe('matching, blocking, and the road stretch', () => {
  it('a built or planned copy is the example, also drawn from the other side', () => {
    const quay = obj('quay').shapes[0]!;
    expect(sameAsExample(quay, { ...quay, rotation: quay.rotation + Math.PI })).toBe(true);
    expect(
      sameAsExample(quay, { ...quay, center: { x: quay.center.x + 5, z: quay.center.z } }),
    ).toBe(false);
    const a = obj('road:A').shapes[0]!;
    // A two-way road drawn the other way round still counts; a one-way road must run its way.
    expect(sameAsExample(a, { ...a, rotation: a.rotation + Math.PI })).toBe(true);
    const b0 = obj('road:B').shapes[0]!;
    expect(sameAsExample(b0, { ...b0, rotation: b0.rotation + Math.PI })).toBe(false);
  });

  it('done once every shape stands; hidden when something else is in the way', () => {
    expect(exampleDone(obj('quay'), [])).toBe(false);
    expect(exampleDone(obj('quay'), obj('quay').shapes)).toBe(true);
    const inTheWay: StructureShape = {
      type: 'testBox',
      center: { x: 7100, z: -5060 },
      rotation: 0,
      lengthM: 20,
      widthM: 20,
    };
    expect(exampleBlocked(obj('yard:0'), [inTheWay])).toBe(true);
    expect(exampleBlocked(obj('yard:1'), [inTheWay])).toBe(false);
    // Roads may overlap roads: the example road is not hidden by another road.
    const road: StructureShape = { ...obj('road:A').shapes[0]!, widthM: 14 };
    expect(exampleBlocked(obj('road:A'), [road])).toBe(false);
  });

  it('the road step shows one stretch at a time, A to D', () => {
    const roads = (...done: string[]) =>
      stepExamples(
        'roads',
        OBJECTS,
        allBut('road:A', 'road:B', 'road:C', 'road:D').concat(done.flatMap((k) => obj(k).shapes)),
      ).map((o) => o.key);
    expect(roads()).toEqual(['road:A']);
    expect(roads('road:A')).toEqual(['road:B']);
    expect(roads('road:A', 'road:B')).toEqual(['road:C']);
    expect(roads('road:A', 'road:B', 'road:C', 'road:D')).toEqual([]);
    // Half of road B drawn: still B, its next click after the roads drawn.
    const half = allBut('road:B', 'road:C', 'road:D').concat(obj('road:B').shapes.slice(0, 2));
    expect(stepExamples('roads', OBJECTS, half).map((o) => o.key)).toEqual(['road:B']);
    expect(nextClick(obj('road:B'), [], half)).toBe(2);
    expect(nextClick(obj('road:B'), [{ x: 7015, z: -5120 }], half)).toBe(3);
  });

  it('a step with no example data, or all of it drawn, shows nothing', () => {
    expect(exampleGuide('quay', [], [], [])).toBeNull();
    expect(exampleGuide('quay', OBJECTS, obj('quay').shapes, [])).toBeNull();
  });
});

describe('the guide and its numbered points', () => {
  it('numbers the clicks, the next one after the draft', () => {
    const guide = exampleGuide('quay', OBJECTS, [], [])!;
    expect(guide.points.map((p) => [p.n, p.next])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    const after = exampleGuide('quay', OBJECTS, [], [obj('quay').clicks[0]!])!;
    expect(after.points.map((p) => p.next)).toEqual([false, true, false]);
    // A draft somewhere else: no point pulses.
    const elsewhere = exampleGuide('quay', OBJECTS, [], [{ x: 0, z: 0 }])!;
    expect(elsewhere.points.some((p) => p.next)).toBe(false);
  });

  it('two yards: both drawn, the one being drawn pulses', () => {
    const guide = exampleGuide('yards', OBJECTS, [], [obj('yard:1').clicks[0]!])!;
    expect(guide.shapes).toHaveLength(2);
    expect(guide.points.filter((p) => p.next)).toEqual([
      { at: obj('yard:1').clicks[1], n: 2, next: true },
    ]);
  });

  it('arrows only on a one-way road', () => {
    const standing = allBut('road:A', 'road:B', 'road:C', 'road:D');
    expect(exampleGuide('roads', OBJECTS, standing, [])!.arrows).toEqual([]);
    const b = exampleGuide('roads', OBJECTS, standing.concat(obj('road:A').shapes), [])!;
    expect(b.arrows).toHaveLength(5);
    expect(b.points).toHaveLength(6);
  });

  it('a click within 20 px of a numbered point lands on it exactly', () => {
    const guide: ExampleObject[] = OBJECTS;
    const g = exampleGuide('quay', guide, [], [])!;
    const mpp = 0.5; // 20 px = 10 m
    expect(EXAMPLE_SNAP_PX).toBe(20);
    expect(snapToExample(g, { x: 6997, z: -5245 }, mpp)).toEqual({ x: 6990, z: -5250 });
    expect(snapToExample(g, { x: 7002, z: -5250 }, mpp)).toBeNull(); // 12 m away
    expect(snapToExample(null, { x: 6990, z: -5250 }, mpp)).toBeNull();
    // Zoomed out, the reach grows with the zoom.
    expect(snapToExample(g, { x: 7002, z: -5250 }, 1)).toEqual({ x: 6990, z: -5250 });
  });
});

describe('Gambarkan untuk saya', () => {
  it('adds the shapes the step shows, not those drawn already', () => {
    expect(exampleShapesToAdd('yards', OBJECTS, [])).toHaveLength(2);
    expect(exampleShapesToAdd('yards', OBJECTS, obj('yard:0').shapes)).toEqual(
      obj('yard:1').shapes,
    );
    // The road step adds its active stretch: B's five roads once A stands.
    const standing = allBut('road:B', 'road:C', 'road:D');
    expect(exampleShapesToAdd('roads', OBJECTS, standing)).toEqual(obj('road:B').shapes);
    expect(exampleShapesToAdd('gate', OBJECTS, [])).toEqual(obj('gate').shapes);
  });

  it('adds nothing that is hidden', () => {
    const inTheWay: StructureShape = {
      type: 'testBox',
      center: { x: 7280, z: -5080 },
      rotation: 0,
      lengthM: 10,
      widthM: 10,
    };
    expect(exampleShapesToAdd('gate', OBJECTS, [inTheWay])).toEqual([]);
  });
});

describe('pointer places', () => {
  it('the sea lies in front of the quay, on the third click side', () => {
    const sea = exampleSeaPoint(LAYOUT, 200);
    expect(sea.x).toBeCloseTo(6930 - 200, 6);
    expect(sea.z).toBeCloseTo(-5080, 6);
  });
});
