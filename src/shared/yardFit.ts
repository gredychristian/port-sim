// Which yard machines fit which container yard (GDD 3.5.1.3, 3.5.1.4, and
// 4.3.3). The sim decides (sim/systems/units.ts assignUnit); the UI asks
// the same questions to grey out what does not fit and to warn before the
// player pays (ui/panels/UnitPanel.tsx, EquipmentPanel.tsx, DesignPanel.tsx).
//
// - An RTG spans a fixed number of rows (equipment.json specs.spanRows, the
//   "6" of "RTG 6+1") plus the truck lane. It is posted only to a yard with
//   exactly that many rows, an old yard too (only RTGs already posted to an
//   old yard keep working there with their old span).
// - A reach stacker works in a yard of any size, from outside it beside the
//   truck lane. A new yard needs a free strip rules.json
//   yard.reachStackerApronM wide beyond its truck lane edge, along its whole
//   length (apronRect): no structure (road, building) may overlap it. An
//   old yard has the 15 m drive lane inside it instead.
import { convexPolygonsOverlap, rectCorners } from './geometry';
import { shapePieces } from './plan';
import type { EquipmentItem, RectShape, Structure, YardBlockShape, YardRules } from './types';
import { isLegacyYard, yardLayout } from './yard';
import { areaPoint } from './yardMachines';

type Yard = Structure & YardBlockShape;

/** The strip a reach stacker works from: beyond the truck lane edge (the right side), along the yard. */
export function apronRect(
  shape: RectShape,
  rules: Pick<YardRules, 'reachStackerApronM'>,
): RectShape {
  const apron = rules.reachStackerApronM;
  return {
    center: areaPoint(shape, 0, -shape.widthM / 2 - apron / 2),
    rotation: shape.rotation,
    lengthM: shape.lengthM,
    widthM: apron,
  };
}

/** The first other structure that covers part of a yard's reach stacker strip, or null. */
export function apronBlocker(
  yard: Yard,
  structures: readonly Structure[],
  rules: Pick<YardRules, 'reachStackerApronM'>,
): Structure | null {
  const a = apronRect(yard, rules);
  const strip = rectCorners(a.center, a.rotation, a.lengthM, a.widthM);
  for (const s of structures) {
    if (s.id === yard.id) continue;
    if (shapePieces(s).some((p) => convexPolygonsOverlap(p, strip))) return s;
  }
  return null;
}

/**
 * Why a yard machine cannot be posted to this yard (see the top of this
 * file), or null when it can. Other kinds: null.
 */
export function yardMachineProblem(
  item: Pick<EquipmentItem, 'kind' | 'model' | 'specs'>,
  yard: Yard,
  structures: readonly Structure[],
  rules: YardRules,
): string | null {
  if (item.kind === 'rtg') {
    const span = item.specs.spanRows;
    const rows = yardLayout(yard, rules).rows;
    if (span !== undefined && rows !== span) {
      return `${item.model} butuh CY ${span} baris. ${yard.name} punya ${rows} baris.`;
    }
    return null;
  }
  if (item.kind === 'reachStacker' && !isLegacyYard(yard)) {
    const blocker = apronBlocker(yard, structures, rules);
    if (blocker) {
      return `Reach stacker bekerja dari luar CY: strip ${rules.reachStackerApronM} m di luar jalur truk ${yard.name} harus kosong, tetapi terisi ${blocker.name}.`;
    }
  }
  return null;
}

/**
 * The yard machines of the catalog that fit a yard of `rows` rows, for the
 * player: "6 baris: RTG 6+1 atau reach stacker", "8 baris: hanya reach stacker".
 */
export function yardFitText(
  rows: number,
  catalog: readonly Pick<EquipmentItem, 'kind' | 'model' | 'specs'>[],
): string {
  const rtgs = catalog.filter((i) => i.kind === 'rtg' && i.specs.spanRows === rows);
  const stacker = catalog.some((i) => i.kind === 'reachStacker');
  const names = [...rtgs.map((i) => i.model), ...(stacker ? ['reach stacker'] : [])];
  if (names.length === 0) return `${rows} baris: belum ada alat yard yang cocok`;
  if (rtgs.length === 0) return `${rows} baris: hanya reach stacker`;
  return `${rows} baris: ${names.join(' atau ')}`;
}

/**
 * A warning for the catalog before buying a yard machine (GDD 3.5.1.3): no
 * container yard it fits is built yet. null when one is, or for other
 * kinds. Buying is still allowed.
 */
export function noYardFitText(
  item: Pick<EquipmentItem, 'kind' | 'model' | 'specs'>,
  structures: readonly Structure[],
  rules: YardRules,
): string | null {
  if (item.kind !== 'rtg' && item.kind !== 'reachStacker') return null;
  const fits = structures.some(
    (s) => s.type === 'yardBlock' && yardMachineProblem(item, s, structures, rules) === null,
  );
  if (fits) return null;
  if (item.kind === 'rtg' && item.specs.spanRows !== undefined) {
    return `Belum ada container yard yang cocok: ${item.model} butuh CY ${item.specs.spanRows} baris + 1 jalur truk.`;
  }
  return `Belum ada container yard yang cocok: reach stacker butuh strip ${rules.reachStackerApronM} m yang kosong di luar jalur truk CY.`;
}
