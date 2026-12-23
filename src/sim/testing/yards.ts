// Container yards for tests: sized in boxes like the game draws them
// (GDD 4.3.3, shared/yard.ts yardShapeSize). Not used by the game.
import type { ContainerFlow, Vec2, YardBlockShape } from '../../shared/types';
import { yardShapeSize } from '../../shared/yard';
import rules from '../../data/rules.json';

/** A new container yard of `slots` slots and `rows` rows (+ 1 truck lane). */
export function testYard(
  center: Vec2,
  slots = 15,
  rows = 6,
  rotation = 0,
  use: ContainerFlow = 'import',
): YardBlockShape {
  return {
    type: 'yardBlock',
    center: { ...center },
    rotation,
    ...yardShapeSize(slots, rows, rules.yard),
    use,
  };
}
