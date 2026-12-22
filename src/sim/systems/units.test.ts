import { describe, expect, it } from 'vitest';
import { pointInPolygon, rectCorners } from '../../shared/geometry';
import type { RectShape, Unit, UnitPost, Vec2 } from '../../shared/types';
import { applyPlan } from '../build';
import { applyCommand } from '../commands';
import { GATE, QUAY, YARD, build, runUntil, terminal } from '../testing/terminal';
import type { World } from '../world';
import { addTug } from './tugs';
import { assignUnit } from './units';
import { newUnitName } from '../naming';

const inside = (area: RectShape, p: Vec2) =>
  pointInPolygon(p, rectCorners(area.center, area.rotation, area.lengthM, area.widthM));

/** A unit that has arrived, idle where it stands. */
function unit(w: World, equipmentId: string, pos: Vec2): Unit {
  const u: Unit = {
    id: w.nextId++,
    equipmentId,
    ...newUnitName(w, equipmentId),
    state: 'idle',
    pos: { ...pos },
    heading: 0,
    condition: 1,
    hoursUsed: 0,
    boughtAt: 0,
  };
  w.units.push(u);
  return u;
}

const reasonOf = (w: World, id: number, post: UnitPost) => {
  const r = assignUnit(w, id, post);
  return r.ok ? null : r.reason;
};

describe('posting equipment', () => {
  it('drives an RTG from the gate to its container yard and parks it there', () => {
    const { w, yardId } = terminal();
    const rtg = unit(w, 'rtg-6-1', GATE.center);
    expect(
      applyCommand(w, {
        type: 'assignUnit',
        unitId: rtg.id,
        post: { at: 'yard', blockId: yardId },
      }),
    ).toEqual({ ok: true });
    expect(rtg.state).toBe('traveling');
    expect(rtg.post).toEqual({ at: 'yard', blockId: yardId });

    runUntil(w, () => w.vehicles.some((v) => v.id === rtg.id));
    runUntil(w, () => rtg.state === 'idle');
    expect(inside(YARD, rtg.pos)).toBe(true);
    expect(rtg.heading).toBe(YARD.rotation);
    expect(w.vehicles).toEqual([]);
  });

  it('parks two units in one place apart from each other', () => {
    const { w, yardId } = terminal();
    const a = unit(w, 'reach-stacker-45', GATE.center);
    const b = unit(w, 'reach-stacker-45', GATE.center);
    assignUnit(w, a.id, { at: 'yard', blockId: yardId });
    assignUnit(w, b.id, { at: 'yard', blockId: yardId });
    runUntil(w, () => a.state === 'idle' && b.state === 'idle');
    expect(inside(YARD, a.pos) && inside(YARD, b.pos)).toBe(true);
    expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThan(4);
  });

  it('posts a unit that already stands there at once', () => {
    const { w, quayId } = terminal();
    const hmc = unit(w, 'hmc-lhm-420', QUAY.center);
    expect(assignUnit(w, hmc.id, { at: 'quay', quayId })).toEqual({ ok: true });
    expect(hmc.state).toBe('idle');
    expect(hmc.pos).toEqual(QUAY.center);
  });

  it('puts a terminal truck in the pool where it stands', () => {
    const { w } = terminal();
    const truck = unit(w, 'terminal-truck', GATE.center);
    expect(assignUnit(w, truck.id, { at: 'pool' })).toEqual({ ok: true });
    expect(truck).toMatchObject({ state: 'idle', post: { at: 'pool' }, pos: GATE.center });
  });

  it('refuses the wrong place, a tugboat, a unit still on its way, and a place no road reaches', () => {
    const { w, quayId, yardId } = terminal();
    const hmc = unit(w, 'hmc-lhm-420', GATE.center);
    const truck = unit(w, 'terminal-truck', GATE.center);
    expect(reasonOf(w, hmc.id, { at: 'yard', blockId: yardId })).toBe(
      'HMC hanya bisa ditugaskan ke dermaga.',
    );
    expect(reasonOf(w, truck.id, { at: 'quay', quayId })).toBe(
      'Truk terminal hanya bisa ditugaskan ke pool terminal.',
    );
    expect(reasonOf(w, hmc.id, { at: 'quay', quayId: 9999 })).toBe('Dermaga tidak ditemukan.');
    expect(reasonOf(w, 9999, { at: 'pool' })).toBe('Alat tidak ditemukan.');

    const tug = addTug(w);
    if (typeof tug === 'string') throw new Error(tug);
    expect(reasonOf(w, tug.id, { at: 'pool' })).toMatch(/^Tugboat tidak ditugaskan/);

    truck.state = 'delivering';
    expect(reasonOf(w, truck.id, { at: 'pool' })).toBe('Alat ini masih dalam pengiriman.');

    // A second container yard far from any road.
    const [lonely] = build(w, { ...YARD, center: { x: 1000, z: -1700 } });
    const rs = unit(w, 'reach-stacker-45', GATE.center);
    expect(reasonOf(w, rs.id, { at: 'yard', blockId: lonely! })).toBe(
      'Belum ada jalan satu arah yang masuk ke container yard ini.',
    );
    expect(rs.post).toBeUndefined();
    expect(rs.state).toBe('idle');
  });

  it('keeps a quay or container yard with posted equipment from being demolished', () => {
    const { w, yardId } = terminal();
    const rtg = unit(w, 'rtg-6-1', YARD.center);
    assignUnit(w, rtg.id, { at: 'yard', blockId: yardId });
    const result = applyPlan(w, { items: [{ key: 1, action: 'demolish', structureId: yardId }] });
    expect(result).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/ditugaskan di sini/),
    });
    expect(w.structures.some((s) => s.id === yardId)).toBe(true);
  });
});
