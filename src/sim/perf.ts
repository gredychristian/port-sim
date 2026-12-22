// Dev perf test (docs/architecture.md section 14, Task 6; GDD 8.2).
// Only used when the game is opened with ?perf=1.
//
// 1. Fills yard blocks on the temporary land strip with 20,000 containers
//    (20 ft and 40 ft, stacks up to tier 5). Sent once via getFullState().
//    Blocks follow the yard rule of GDD 4.3: each slot lane (the same slot
//    in every row, one line across the block) is a 20 ft lane or a 40 ft
//    lane, on the same fixed slot grid. A slot holds two 20 ft stacks or
//    one 40 ft stack (centered), and the lane size never changes. About
//    2/3 of the TEU are 40 ft (rules.json containerMix, GDD 3.3).
// 2. Drives 200 boxes (stand-ins for trucks) around a ring. Their positions
//    go out in every snapshot as a Float32Array.
// 3. When switched on, moves 50 random containers per real second. The
//    moves go out as containerChanges.
//
// The numbers below belong to this test only, not to the game rules, so
// they are not in src/data/. The 40 ft share is a game rule: rules.json.
import { BAYS_PER_SLOT, MAP_SIZE_M, yardBlockSizeM } from '../shared/geometry';
import { MOVER_STRIDE, MoverKind } from '../shared/protocol';
import type {
  Container,
  ContainerSize,
  ShippingLinesData,
  Vec2,
  RulesData,
  YardBlock,
  YardSlotSize,
} from '../shared/types';
import linesJson from '../data/shipping-lines.json';
import rulesJson from '../data/rules.json';
import { moveContainer } from './cargo';
import { containerCode } from './containerCode';
import type { World } from './world';

const lines: ShippingLinesData = linesJson;
const rules: RulesData = rulesJson;

export const PERF_CONTAINERS = 20_000;
export const PERF_TRUCKS = 200;
export const PERF_MAX_TIER = 5;
const BLOCK_SLOTS = 21; // slots per row (21 lanes split 14 : 7 for a 2/3 share)
const BLOCK_BAYS = BLOCK_SLOTS * BAYS_PER_SLOT;
const BLOCK_ROWS = 6;
const BLOCK_COLUMNS = 6; // blocks side by side, east to west
const GAP_ALONG_M = 25; // road between blocks, end to end
const GAP_ACROSS_M = 20; // road between blocks, side by side
const YARD_CENTER: Vec2 = { x: MAP_SIZE_M / 2, z: -1250 }; // middle of the temporary land strip
const RING_RADIUS_M = 900; // truck ring around the whole yard
const TRUCK_SPEED_MS = 8; // game m/s
const SHUFFLE_PER_REAL_SEC = 50;

/**
 * One stack position in one row: a 20 ft bay (half a slot) in a 20 ft
 * lane, or a whole slot in a 40 ft lane. Its size is the lane size and
 * never changes.
 */
export interface PerfStack {
  blockId: number;
  bay: number;
  row: number;
  size: ContainerSize;
  ids: number[]; // bottom (tier 1) first
}

export interface PerfState {
  stacks: PerfStack[];
  trucks: { id: number; angle: number }[]; // angle on the ring, radians
  shuffle: boolean;
  shuffleDebt: number; // containers owed to the shuffle (fraction)
}

/** Fills the world with the perf test yard, containers, and trucks. */
export function setupPerf(w: World): void {
  const rng = w.rng;
  const blocks: YardBlock[] = [];
  const stacks: PerfStack[] = [];
  let made = 0;
  const lanes = { all: 0, of40: 0 }; // slot lanes made so far, for the 40 ft share

  while (made < PERF_CONTAINERS) {
    const slotSizes = laneSizes(w, lanes);
    const block: YardBlock = {
      id: w.nextId++,
      origin: { x: 0, z: 0 }, // placed below, once the block count is known
      rotation: 0,
      bays: BLOCK_BAYS,
      rows: BLOCK_ROWS,
      slotSizes,
      use: rng.next() < 0.5 ? 'import' : 'export',
    };
    blocks.push(block);

    for (let row = 0; row < BLOCK_ROWS; row++) {
      for (let slot = 0; slot < BLOCK_SLOTS; slot++) {
        // 40 ft lane: one stack at the even bay. 20 ft lane: two stacks
        // side by side (even and odd bay).
        const size = slotSizes[slot]!;
        const first = slot * BAYS_PER_SLOT;
        const bays = size === 40 ? [first] : [first, first + 1];
        for (const bay of bays) {
          const stack: PerfStack = { blockId: block.id, bay, row, size, ids: [] };
          const height = Math.min(rng.int(1, PERF_MAX_TIER + 1), PERF_CONTAINERS - made);
          for (let tier = 1; tier <= height; tier++) {
            const c = makeContainer(w, block, stack, tier);
            w.containers.set(c.id, c);
            stack.ids.push(c.id);
          }
          made += height;
          stacks.push(stack);
        }
      }
    }
  }

  placeBlocks(blocks);
  w.yardBlocks.push(...blocks);

  const trucks = [];
  for (let i = 0; i < PERF_TRUCKS; i++) {
    trucks.push({ id: w.nextId++, angle: (2 * Math.PI * i) / PERF_TRUCKS });
  }

  w.perf = { stacks, trucks, shuffle: false, shuffleDebt: 0 };
}

/**
 * Sizes of the slot lanes of one block. A 40 ft lane and a 20 ft lane hold
 * the same TEU per stack level (one 2 TEU stack vs two 1 TEU stacks), so
 * the TEU share of 40 ft equals the share of 40 ft lanes. The count is kept
 * on target across blocks; the order inside a block is shuffled.
 */
function laneSizes(w: World, lanes: { all: number; of40: number }): YardSlotSize[] {
  const share = rules.containerMix.teuShare40ft;
  const of40 = Math.round(share * (lanes.all + BLOCK_SLOTS)) - lanes.of40;
  lanes.all += BLOCK_SLOTS;
  lanes.of40 += of40;
  const sizes: YardSlotSize[] = [];
  for (let i = 0; i < BLOCK_SLOTS; i++) sizes.push(i < of40 ? 40 : 20);
  for (let i = sizes.length - 1; i > 0; i--) {
    const j = w.rng.int(0, i + 1);
    [sizes[i], sizes[j]] = [sizes[j]!, sizes[i]!];
  }
  return sizes;
}

function makeContainer(w: World, block: YardBlock, stack: PerfStack, tier: number): Container {
  const rng = w.rng;
  const line = lines.lines[rng.int(0, lines.lines.length)];
  if (!line) throw new Error('shipping-lines.json has no lines');
  return {
    id: w.nextId++,
    code: containerCode(`${line.kodePrefix}U`, rng.int(0, 1_000_000)),
    size: stack.size,
    highCube: false, // mixed heights in one stack come with the yard system
    weightT: rng.int(4, 31),
    flow: block.use,
    lineId: line.id,
    contractId: 0,
    loc: { at: 'yard', blockId: block.id, bay: stack.bay, row: stack.row, tier },
    arrivedAt: 0,
  };
}

/** Lays the blocks out in a grid centered on YARD_CENTER. */
function placeBlocks(blocks: YardBlock[]): void {
  const { lengthM, widthM } = yardBlockSizeM({ bays: BLOCK_BAYS, rows: BLOCK_ROWS });
  const gridRows = Math.ceil(blocks.length / BLOCK_COLUMNS);
  const gridW = BLOCK_COLUMNS * lengthM + (BLOCK_COLUMNS - 1) * GAP_ALONG_M;
  const gridH = gridRows * widthM + (gridRows - 1) * GAP_ACROSS_M;
  const west = YARD_CENTER.x - gridW / 2;
  const south = YARD_CENTER.z + gridH / 2;
  blocks.forEach((b, i) => {
    const col = i % BLOCK_COLUMNS;
    const row = Math.floor(i / BLOCK_COLUMNS);
    // rotation 0: bays go east, rows go north (-z) from the origin.
    b.origin = {
      x: west + col * (lengthM + GAP_ALONG_M),
      z: south - row * (widthM + GAP_ACROSS_M),
    };
  });
}

/** Moves the trucks along the ring. Called once per sim step. */
export function perfStep(w: World, dt: number): void {
  if (!w.perf) return;
  const turn = (TRUCK_SPEED_MS * dt) / RING_RADIUS_M;
  for (const t of w.perf.trucks) t.angle = (t.angle + turn) % (2 * Math.PI);
}

/** Truck positions packed for Snapshot.movers: [id, kind, x, z, heading, extra]. */
export function perfMovers(w: World): Float32Array {
  const trucks = w.perf?.trucks ?? [];
  const out = new Float32Array(trucks.length * MOVER_STRIDE);
  trucks.forEach((t, i) => {
    const o = i * MOVER_STRIDE;
    out[o] = t.id;
    out[o + 1] = MoverKind.truck;
    // Counter-clockwise ring (seen from above). z = -sin because north is -z.
    out[o + 2] = YARD_CENTER.x + RING_RADIUS_M * Math.cos(t.angle);
    out[o + 3] = YARD_CENTER.z - RING_RADIUS_M * Math.sin(t.angle);
    out[o + 4] = t.angle + Math.PI / 2; // heading along the ring
    out[o + 5] = 0;
  });
  return out;
}

/**
 * Moves SHUFFLE_PER_REAL_SEC random containers per real second while the
 * shuffle is on. Real time on purpose: the test is about how many changes
 * the renderer can take, whatever the game speed.
 */
export function perfShuffle(w: World, realMs: number): void {
  const p = w.perf;
  if (!p || !p.shuffle) return;
  p.shuffleDebt += (realMs / 1000) * SHUFFLE_PER_REAL_SEC;
  const count = Math.floor(p.shuffleDebt);
  p.shuffleDebt -= count;
  for (let i = 0; i < count; i++) moveRandomContainer(w, p);
}

const MAX_TRIES = 50;

function randomStack(w: World, p: PerfState, ok: (s: PerfStack) => boolean): PerfStack | null {
  for (let i = 0; i < MAX_TRIES; i++) {
    const s = p.stacks[w.rng.int(0, p.stacks.length)];
    if (s && ok(s)) return s;
  }
  return null;
}

/** Takes the top container of a random stack and puts it on another stack of the same size. */
function moveRandomContainer(w: World, p: PerfState): void {
  const from = randomStack(w, p, (s) => s.ids.length > 0);
  if (!from) return;
  const to = randomStack(
    w,
    p,
    (s) => s !== from && s.size === from.size && s.ids.length < PERF_MAX_TIER,
  );
  if (!to) return;
  const id = from.ids.pop();
  const c = id === undefined ? undefined : w.containers.get(id);
  if (!c || id === undefined) return;
  to.ids.push(id);
  moveContainer(w, c, {
    at: 'yard',
    blockId: to.blockId,
    bay: to.bay,
    row: to.row,
    tier: to.ids.length,
  });
}
