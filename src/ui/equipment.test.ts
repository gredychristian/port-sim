import { describe, expect, it } from 'vitest';
import type { EquipmentItem, EquipmentKind } from '../shared/types';
import { EQUIPMENT_GROUPS, specRows } from './equipmentCatalog';

const KINDS: EquipmentKind[] = ['hmc', 'rtg', 'reachStacker', 'terminalTruck', 'tug'];

const crane: EquipmentItem = {
  id: 'hmc-test',
  kind: 'hmc',
  brand: 'Merek',
  model: 'Model',
  refModel: '',
  lifeYears: 25,
  delivery: { by: 'sea', leadDays: 30, batch: 4 },
  specs: { movesPerHour: 22, outreachM: 40, maxLiftT: 100 },
  footprint: { lengthM: 20, widthM: 16 },
};

describe('equipment catalog (GDD 3.5)', () => {
  it('puts every kind in exactly one group', () => {
    for (const kind of KINDS) {
      expect(EQUIPMENT_GROUPS.filter((g) => g.kinds.includes(kind))).toHaveLength(1);
    }
  });

  it('gives an item its numbers, then its size and life span', () => {
    expect(specRows(crane)).toEqual([
      ['Kecepatan kerja', '22 moves/jam'],
      ['Jangkauan', '40 m'],
      ['Daya angkat', '100 t'],
      ['Ukuran', '20 × 16 m'],
      ['Umur pakai', '25 tahun'],
    ]);
  });

  it('shows the moves per hour of the game: the catalog x the handling factor, rounded', () => {
    expect(specRows(crane, 1.2)[0]).toEqual(['Kecepatan kerja', '26 moves/jam']); // 22 x 1.2 = 26.4
    expect(specRows({ ...crane, specs: { movesPerHour: 25 } }, 1.2)[0]).toEqual([
      'Kecepatan kerja',
      '30 moves/jam',
    ]);
  });
});
