import { describe, expect, it } from 'vitest';
import { checkName, MAX_NAME_LENGTH } from '../shared/naming';
import { applyPlan } from './build';
import { applyCommand } from './commands';
import { buildSnapshot } from './snapshot';
import { acceptContract, makeOffer } from './systems/contracts';
import { spawnShip } from './systems/ships';
import { addTug } from './systems/tugs';
import { EXPORT_YARD, QUAY, YARD, addUnit, build, seaWorld, terminal } from './testing/terminal';
import type { World } from './world';

const rename = (w: World, id: number, name: string) =>
  applyCommand(w, { type: 'renameEntity', id, name });

describe('default names', () => {
  it('count per kind: structures, units, and tugboats each from 1', () => {
    const { w, gateId, quayId, yardId } = terminal();
    const name = (id: number) => w.structures.find((s) => s.id === id)?.name;
    expect(name(gateId)).toBe('Gate 1');
    expect(name(quayId)).toBe('Dermaga 1');
    expect(name(yardId)).toBe('Blok Yard 1');
    expect(w.structures.filter((s) => s.type === 'road').map((s) => s.name)).toEqual([
      'Jalan 1',
      'Jalan 2',
      'Jalan 3', // the yard's one-way loop
      'Jalan 4',
      'Jalan 5',
    ]);
    expect(w.structures.every((s) => s.kind === s.type)).toBe(true);
    const [exportYard] = build(w, EXPORT_YARD);
    expect(name(exportYard!)).toBe('Blok Yard 2');

    const units = [
      addUnit(w, 'hmc-lhm-420', QUAY.center),
      addUnit(w, 'terminal-truck', QUAY.center),
      addUnit(w, 'hmc-lhm-420', QUAY.center),
      addUnit(w, 'reach-stacker-45', YARD.center),
      addUnit(w, 'rtg-6-1', YARD.center),
      addUnit(w, 'terminal-truck', QUAY.center),
      addUnit(w, 'terminal-truck', QUAY.center),
    ];
    expect(units.map((u) => [u.kind, u.name])).toEqual([
      ['hmc', 'HMC 1'],
      ['terminalTruck', 'Truk 1'],
      ['hmc', 'HMC 2'],
      ['reachStacker', 'Reach Stacker 1'],
      ['rtg', 'RTG 1'],
      ['terminalTruck', 'Truk 2'],
      ['terminalTruck', 'Truk 3'],
    ]);
    const tug = addTug(w);
    if (typeof tug === 'string') throw new Error(tug);
    expect([tug.kind, tug.name]).toEqual(['tug', 'Tugboat 1']);
  });

  it('never gives a number again after its object is gone', () => {
    const { w, quayId } = terminal();
    const result = applyPlan(w, {
      items: [{ key: 1, action: 'demolish', structureId: quayId }],
    });
    expect(result.ok).toBe(true);
    const [again] = build(w, QUAY);
    expect(w.structures.find((s) => s.id === again)?.name).toBe('Dermaga 2');
  });

  it('counts ships per class, with the class name; a contract names its ship at acceptance', () => {
    const w = seaWorld();
    const ship = (classId: string) => {
      const s = spawnShip(w, { classId, lineId: '', contractId: 0 });
      if (typeof s === 'string') throw new Error(s);
      return s;
    };
    expect([ship('feeder-1000').name, ship('heavy-lift-carrier').name]).toEqual([
      'Feeder 1',
      'Kapal angkut berat 1',
    ]);
    expect(ship('feeder-1000').kind).toBe('ship');

    const offer = makeOffer(w, 3600);
    expect(offer).not.toHaveProperty('shipName'); // a rejected offer takes no number
    expect(acceptContract(w, offer.id).ok).toBe(true);
    const contract = w.contracts.active.find((c) => c.id === offer.id)!;
    expect(contract.shipName).toBe('Feeder 3');
    expect(w.nameCounters).toMatchObject({ 'ship:feeder-1000': 3, 'ship:heavy-lift-carrier': 1 });
  });
});

describe('renameEntity', () => {
  it('renames a unit, a ship, and a structure, trimmed; the snapshot carries the names', () => {
    const { w, quayId } = terminal();
    const hmc = addUnit(w, 'hmc-lhm-420', QUAY.center);
    const ship = spawnShip(w, { classId: 'feeder-1000', lineId: '', contractId: 0 });
    if (typeof ship === 'string') throw new Error(ship);
    buildSnapshot(w); // what the main thread already has

    expect(rename(w, hmc.id, '  Crane Utara  ')).toEqual({ ok: true, id: hmc.id });
    expect(rename(w, ship.id, 'Si Biru')).toEqual({ ok: true, id: ship.id });
    expect(rename(w, quayId, 'Dermaga Barat')).toEqual({ ok: true, id: quayId });
    expect(hmc.name).toBe('Crane Utara');
    expect(ship.name).toBe('Si Biru');

    const snap = buildSnapshot(w);
    expect(snap.fleet?.units.find((u) => u.id === hmc.id)?.name).toBe('Crane Utara');
    expect(snap.ships.find((s) => s.id === ship.id)?.name).toBe('Si Biru');
    expect(snap.structures?.find((s) => s.id === quayId)?.name).toBe('Dermaga Barat');
    // The kind and the default name counters do not change.
    expect(hmc.kind).toBe('hmc');
    expect(addUnit(w, 'hmc-lhm-420', QUAY.center).name).toBe('HMC 2');
  });

  it("renames the ship's contract with it", () => {
    const w = seaWorld();
    const offer = makeOffer(w, 60);
    acceptContract(w, offer.id);
    const contract = w.contracts.active[0]!;
    const ship = spawnShip(w, {
      id: contract.shipId,
      classId: contract.classId,
      lineId: contract.lineId,
      name: contract.shipName,
      contractId: contract.id,
    });
    if (typeof ship === 'string') throw new Error(ship);
    expect(rename(w, ship.id, 'Lambung Hijau').ok).toBe(true);
    expect(contract.shipName).toBe('Lambung Hijau');
  });

  it('refuses an empty name, one too long, or an object that is gone, and keeps the old name', () => {
    const { w, quayId } = terminal();
    const longest = 'x'.repeat(MAX_NAME_LENGTH);
    expect(rename(w, quayId, '')).toEqual({ ok: false, reason: 'Nama tidak boleh kosong.' });
    expect(rename(w, quayId, '   ')).toEqual({ ok: false, reason: 'Nama tidak boleh kosong.' });
    expect(rename(w, quayId, `${longest}x`)).toEqual({
      ok: false,
      reason: 'Nama paling panjang 32 karakter.',
    });
    expect(rename(w, 99_999, 'Apa saja')).toEqual({
      ok: false,
      reason: 'Objek ini sudah tidak ada.',
    });
    expect(w.structures.find((s) => s.id === quayId)?.name).toBe('Dermaga 1');
    // 32 characters (after trimming) is fine.
    expect(rename(w, quayId, ` ${longest} `).ok).toBe(true);
    expect(w.structures.find((s) => s.id === quayId)?.name).toBe(longest);
  });

  it('counts characters, not UTF-16 units', () => {
    expect(checkName('⚓'.repeat(MAX_NAME_LENGTH)).ok).toBe(true);
    expect(checkName('🚢'.repeat(MAX_NAME_LENGTH)).ok).toBe(true); // 2 UTF-16 units each
    expect(checkName('🚢'.repeat(MAX_NAME_LENGTH + 1)).ok).toBe(false);
  });
});
