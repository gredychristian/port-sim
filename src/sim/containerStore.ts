// The containers of the world (World.containers), with an index of the
// yard stacks: for each yard block, the containers of each stack, bottom
// first. Reading a block's stacks then costs nothing, instead of a pass
// over every container (systems/yard.ts stacksOf, for every job at every
// step).
//
// The index follows every change: set, delete and clear here, and a
// container moved by sim/cargo.ts moveContainer (relocated). Code that
// changes a container's loc must go through moveContainer. The index is
// never saved: loading a save fills it again (sim/save/serialize.ts).
// It holds exactly what a pass over the containers would find, in the
// same order (by tier), so the game runs the same as without it.
import type { Container } from '../shared/types';

/** A stack key: bay and row in one number. */
export const stackKey = (bay: number, row: number): number => bay * 100_000 + row;

/** The stacks of one block: stack key -> containers, bottom first. */
export type BlockStacks = ReadonlyMap<number, readonly Container[]>;

const NO_STACKS: BlockStacks = new Map();

export class ContainerStore extends Map<number, Container> {
  private readonly blocks = new Map<number, Map<number, Container[]>>();
  /** Where each container in the index is filed. */
  private readonly filed = new Map<number, { blockId: number; key: number }>();

  constructor(list: Iterable<Container> = []) {
    super();
    for (const c of list) this.set(c.id, c);
  }

  override set(id: number, c: Container): this {
    this.unfile(id);
    super.set(id, c);
    this.file(id, c);
    return this;
  }

  override delete(id: number): boolean {
    this.unfile(id);
    return super.delete(id);
  }

  override clear(): void {
    this.blocks.clear();
    this.filed.clear();
    super.clear();
  }

  /** The container's loc has changed (sim/cargo.ts moveContainer): file it again. */
  relocated(c: Container): void {
    this.unfile(c.id);
    if (super.get(c.id) === c) this.file(c.id, c);
  }

  /** The stacks of a yard block (none: empty). Read only: it changes with the containers. */
  stacksIn(blockId: number): BlockStacks {
    return this.blocks.get(blockId) ?? NO_STACKS;
  }

  private file(id: number, c: Container): void {
    const loc = c.loc;
    if (loc.at !== 'yard') return;
    const key = stackKey(loc.bay, loc.row);
    let stacks = this.blocks.get(loc.blockId);
    if (!stacks) {
      stacks = new Map();
      this.blocks.set(loc.blockId, stacks);
    }
    const list = stacks.get(key);
    if (!list) {
      stacks.set(key, [c]);
    } else {
      // After the ones of the same tier or lower: the order a stable sort by tier gives.
      let i = list.length;
      while (i > 0 && tierOf(list[i - 1]!) > loc.tier) i--;
      list.splice(i, 0, c);
    }
    this.filed.set(id, { blockId: loc.blockId, key });
  }

  private unfile(id: number): void {
    const f = this.filed.get(id);
    if (!f) return;
    this.filed.delete(id);
    const stacks = this.blocks.get(f.blockId);
    const list = stacks?.get(f.key);
    if (!stacks || !list) return;
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1);
    if (list.length === 0) stacks.delete(f.key);
    if (stacks.size === 0) this.blocks.delete(f.blockId);
  }
}

function tierOf(c: Container): number {
  return c.loc.at === 'yard' ? c.loc.tier : 0;
}
