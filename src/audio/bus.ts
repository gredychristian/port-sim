// AudioBus: channels, volume, play() (docs/architecture.md section 11).
//
// Uses the Web Audio API: one AudioContext, and one GainNode (volume knob)
// per channel, all wired to the speakers. Browsers only allow sound after
// the player has clicked or pressed a key once, so the AudioContext is made
// in unlock(), which main.tsx calls on the first input.
//
// A slot without a file is silent. play() before unlock() is silent too
// (the sound is skipped, not queued). Nothing here throws, so missing
// sounds never break the game.
import type { Vec2 } from '../shared/types';
import { CHANNELS, SLOTS, type Channel, type SlotDef, type SlotId } from './slots';

export interface AudioBusOptions {
  slots?: Record<SlotId, SlotDef>;
  /** Prefix for file paths. Default: Vite's base URL ('/port-sim/' on Pages). */
  baseUrl?: string;
  /** Makes the AudioContext. Returns null where there is no Web Audio. */
  createContext?: () => AudioContext | null;
}

function defaultContext(): AudioContext | null {
  return typeof AudioContext === 'undefined' ? null : new AudioContext();
}

export class AudioBus {
  private readonly slots: Record<SlotId, SlotDef>;
  private readonly baseUrl: string;
  private readonly createContext: () => AudioContext | null;
  private ctx: AudioContext | null = null;
  private readonly gains = new Map<Channel, GainNode>();
  private readonly volumes = new Map<Channel, number>(CHANNELS.map((c) => [c, 1]));
  private readonly buffers = new Map<string, Promise<AudioBuffer | null>>();
  private readonly playing = new Map<SlotId, Set<AudioBufferSourceNode>>();
  // Bumped by stop(), so a sound still loading when stop() runs stays quiet.
  private readonly generation = new Map<SlotId, number>();

  constructor(opts: AudioBusOptions = {}) {
    this.slots = opts.slots ?? SLOTS;
    this.baseUrl = opts.baseUrl ?? import.meta.env.BASE_URL;
    this.createContext = opts.createContext ?? defaultContext;
  }

  /** True once unlock() has made the AudioContext. */
  get unlocked(): boolean {
    return this.ctx !== null;
  }

  /** Makes (or wakes) the AudioContext. Call from a click or key press. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = this.createContext();
    if (!ctx) return;
    this.ctx = ctx;
    for (const channel of CHANNELS) {
      const gain = ctx.createGain();
      gain.gain.value = this.getVolume(channel);
      gain.connect(ctx.destination);
      this.gains.set(channel, gain);
    }
  }

  /** Volume of one channel, 0..1. */
  setVolume(channel: Channel, v: number): void {
    const volume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
    this.volumes.set(channel, volume);
    const gain = this.gains.get(channel);
    if (gain) gain.gain.value = volume;
  }

  getVolume(channel: Channel): number {
    return this.volumes.get(channel) ?? 1;
  }

  /**
   * Plays a slot. A slot without a file is silent. A looping slot that is
   * already playing is not started twice. opts.at (where the sound comes
   * from) is for fading with distance later; the MVP ignores it.
   */
  play(slot: SlotId, opts?: { at?: Vec2 }): void {
    void opts;
    const def = this.slots[slot];
    const ctx = this.ctx;
    const gain = this.gains.get(def.channel);
    if (!def.file || !ctx || !gain) return;
    if (def.loop && (this.playing.get(slot)?.size ?? 0) > 0) return;

    const gen = this.generation.get(slot) ?? 0;
    void this.load(ctx, def.file).then((buffer) => {
      if (!buffer || this.ctx !== ctx || (this.generation.get(slot) ?? 0) !== gen) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = def.loop ?? false;
      source.connect(gain);
      const set = this.playing.get(slot) ?? new Set<AudioBufferSourceNode>();
      this.playing.set(slot, set);
      set.add(source);
      source.onended = () => set.delete(source);
      source.start();
    });
  }

  /** Stops every copy of a slot that is playing or still loading. */
  stop(slot: SlotId): void {
    this.generation.set(slot, (this.generation.get(slot) ?? 0) + 1);
    const set = this.playing.get(slot);
    if (!set) return;
    for (const source of set) source.stop();
    set.clear();
  }

  /** Loads and decodes a file once. A missing or broken file gives null (silent). */
  private load(ctx: AudioContext, file: string): Promise<AudioBuffer | null> {
    let buffer = this.buffers.get(file);
    if (!buffer) {
      buffer = fetch(this.baseUrl + file)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((data) => ctx.decodeAudioData(data))
        .catch((err: unknown) => {
          console.warn(`Suara ${file} gagal dimuat:`, err);
          return null;
        });
      this.buffers.set(file, buffer);
    }
    return buffer;
  }
}
