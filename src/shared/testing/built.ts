// Tests only: a built structure from a shape, as sim/build.ts makes it
// (kind = type, a default-looking name), for tests that put structures
// straight into a world or a plan check.
import { NAME_LABEL } from '../naming';
import type { StructureShape } from '../types';

export function built<S extends StructureShape>(
  id: number,
  shape: S,
): S & { id: number; kind: S['type']; name: string } {
  return { ...shape, id, kind: shape.type, name: `${NAME_LABEL[shape.type]} ${id}` };
}
