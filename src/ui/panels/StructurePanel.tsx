// Structure panel (right side, 3D view): the inspector of a quay, trestle,
// gate, or road (a container yard has its own, YardPanel.tsx). Shows its
// name (renamed in the head, EntityHeader.tsx), kind, and size. Left click
// on the structure selects it.
import { KIND_LABEL } from '../../shared/naming';
import { roadLengthM } from '../../shared/road';
import { useGameStore } from '../store';
import { EntityHeader } from './EntityHeader';

export function StructurePanel() {
  const structure = useGameStore((s) => {
    const x = s.structures.find((v) => v.id === s.selectedId);
    return x && x.type !== 'yardBlock' ? x : null;
  });
  const designMode = useGameStore((s) => s.designMode);
  if (!structure || designMode) return null;

  const lengthM = structure.type === 'road' ? roadLengthM(structure) : structure.lengthM;
  return (
    <div className="card inspector">
      <EntityHeader key={structure.id} id={structure.id} name={structure.name} />
      <dl>
        <dt>Jenis</dt>
        <dd>
          {KIND_LABEL[structure.kind]}
          {structure.type === 'road' && structure.oneWay && ', satu arah'}
          {structure.type === 'road' && structure.lanes === 2 && ', 4 lajur'}
        </dd>
        <dt>{structure.type === 'road' ? 'Panjang × lebar' : 'Ukuran'}</dt>
        <dd>
          {Math.round(lengthM).toLocaleString('id-ID')} × {Math.round(structure.widthM)} m
        </dd>
      </dl>
    </div>
  );
}
