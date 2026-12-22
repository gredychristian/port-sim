import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SimEvent, Snapshot } from '../shared/protocol';
import { AudioBus } from './bus';
import { ROUTES, connectAudio, playEvents } from './routes';
import { SLOTS, type SlotDef, type SlotId } from './slots';

/** A tiny stand-in for the browser's AudioContext (tests run in Node). */
function fakeContext() {
  const sources: { loop: boolean; started: boolean; stopped: boolean }[] = [];
  const gains: { gain: { value: number } }[] = [];
  const ctx = {
    state: 'running',
    destination: {},
    resume: vi.fn(() => Promise.resolve()),
    createGain() {
      const g = { gain: { value: 1 }, connect: vi.fn() };
      gains.push(g);
      return g;
    },
    createBufferSource() {
      const s = {
        buffer: null as unknown,
        loop: false,
        started: false,
        stopped: false,
        onended: null as null | (() => void),
        connect: vi.fn(),
        start() {
          s.started = true;
        },
        stop() {
          s.stopped = true;
        },
      };
      sources.push(s);
      return s;
    },
    decodeAudioData: vi.fn(() => Promise.resolve({ duration: 1 })),
  };
  return { ctx: ctx as unknown as AudioContext, sources, gains };
}

/** All slots silent, except the ones given a file here. */
function slotsWith(files: Partial<Record<SlotId, string>>): Record<SlotId, SlotDef> {
  const out = { ...SLOTS } as Record<SlotId, SlotDef>;
  for (const [id, file] of Object.entries(files)) {
    out[id as SlotId] = { ...out[id as SlotId], file };
  }
  return out;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.unstubAllGlobals());

describe('SLOTS', () => {
  it('has no sound files in the MVP', () => {
    for (const def of Object.values(SLOTS)) expect(def.file).toBeNull();
  });

  it('routes only to slots that exist', () => {
    for (const slot of Object.values(ROUTES)) expect(SLOTS).toHaveProperty(slot);
  });

  it('gives every SimEvent type a slot', () => {
    // The same list as SimEvent in shared/protocol.ts; ROUTES' Record type keeps them in step.
    expect(Object.keys(ROUTES).sort()).toEqual(
      [
        'accident',
        'berthUnreachable',
        'breakdown',
        'contractOffer',
        'craneMove',
        'equipmentDelivered',
        'gameOver',
        'pathInvalid',
        'reputationWarning',
        'shipArrivedAnchorage',
        'shipBerthed',
        'shipLeftAngry',
        'shipWaitWarning',
        'terrainChanged',
        'weatherChanged',
        'weatherWarning',
      ].sort(),
    );
  });
});

describe('AudioBus', () => {
  it('stays silent and does not throw without files or Web Audio', () => {
    const bus = new AudioBus(); // Node has no AudioContext
    expect(() => bus.play('ship_horn')).not.toThrow();
    bus.unlock();
    expect(bus.unlocked).toBe(false);
    expect(() => bus.play('ship_horn', { at: { x: 0, z: 0 } })).not.toThrow();
    expect(() => bus.stop('ship_horn')).not.toThrow();
  });

  it('does not load anything for a slot without a file', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { ctx, sources } = fakeContext();
    const bus = new AudioBus({ createContext: () => ctx });
    bus.unlock();
    bus.play('ship_horn');
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sources).toHaveLength(0);
  });

  it('plays a slot with a file after unlock, loading the file once', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { ctx, sources } = fakeContext();
    const bus = new AudioBus({
      slots: slotsWith({ ship_horn: 'audio/horn.ogg' }),
      baseUrl: '/port-sim/',
      createContext: () => ctx,
    });

    bus.play('ship_horn'); // before unlock: skipped
    await flush();
    expect(sources).toHaveLength(0);

    bus.unlock();
    bus.play('ship_horn');
    bus.play('ship_horn');
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/port-sim/audio/horn.ogg');
    expect(sources).toHaveLength(2);
    expect(sources.every((s) => s.started)).toBe(true);

    bus.stop('ship_horn');
    expect(sources.every((s) => s.stopped)).toBe(true);
  });

  it('starts a looping slot only once', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
      ),
    );
    const { ctx, sources } = fakeContext();
    const bus = new AudioBus({
      slots: slotsWith({ music_main: 'audio/music.ogg' }),
      createContext: () => ctx,
    });
    bus.unlock();
    bus.play('music_main');
    await flush();
    bus.play('music_main');
    await flush();
    expect(sources).toHaveLength(1);
    expect(sources[0]!.loop).toBe(true);
  });

  it('stays silent when a file is missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 404 })),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ctx, sources } = fakeContext();
    const bus = new AudioBus({
      slots: slotsWith({ alarm: 'audio/missing.ogg' }),
      createContext: () => ctx,
    });
    bus.unlock();
    bus.play('alarm');
    await flush();
    expect(sources).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('keeps channel volumes between 0 and 1', () => {
    const { ctx, gains } = fakeContext();
    const bus = new AudioBus({ createContext: () => ctx });
    bus.setVolume('music', 0.3); // before unlock: remembered
    bus.unlock();
    expect(gains[0]!.gain.value).toBeCloseTo(0.3); // channels are made in CHANNELS order
    bus.setVolume('sfx', 2);
    expect(bus.getVolume('sfx')).toBe(1);
    bus.setVolume('ui', -1);
    expect(bus.getVolume('ui')).toBe(0);
  });
});

describe('routes', () => {
  const events: SimEvent[] = [
    { type: 'shipBerthed', shipId: 1 },
    { type: 'weatherChanged', state: 'rain' },
    { type: 'breakdown', unitId: 2 },
  ];

  it('plays the slot of each event', () => {
    const played: SlotId[] = [];
    playEvents({ play: (s) => played.push(s) }, events);
    expect(played).toEqual(['ship_horn', 'weather_change', 'alarm']);
  });

  it('listens to snapshots until stopped', () => {
    const played: SlotId[] = [];
    let listener: ((s: Pick<Snapshot, 'events'>) => void) | null = null;
    const stop = connectAudio({ play: (s) => played.push(s) }, (cb) => {
      listener = cb;
      return () => {
        listener = null;
      };
    });
    listener!({ events });
    expect(played).toEqual(['ship_horn', 'weather_change', 'alarm']);
    stop();
    expect(listener).toBeNull();
  });
});
