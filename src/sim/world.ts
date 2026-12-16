// World object: the whole game state. Lives only in the worker.
// For now it only holds the clock and the basics; later tasks add
// structures, units, ships, containers, and so on.
import type { GameMode } from '../shared/types';
import type { SimEvent, Speed } from '../shared/protocol';
import { Rng } from './rng';

export interface World {
  mapId: string;
  mode: GameMode;
  seed: number;
  rng: Rng; // the only source of random numbers in the sim
  gameTime: number; // whole game seconds since start
  step: number; // number of sim steps run so far
  speed: Speed;
  money: number; // filled by the economy system later
  reputation: number; // 0..100, filled by the reputation system later
  nextId: number; // single counter for every object ID
  events: SimEvent[]; // events since the last snapshot
}

export function createWorld(opts: { mapId: string; mode: GameMode; seed: number }): World {
  return {
    mapId: opts.mapId,
    mode: opts.mode,
    seed: opts.seed,
    rng: new Rng(opts.seed),
    gameTime: 0,
    step: 0,
    speed: 1, // GDD 3.2: the game starts at 1x
    money: 0,
    reputation: 0,
    nextId: 1,
    events: [],
  };
}
