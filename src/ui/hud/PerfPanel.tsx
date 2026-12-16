// Dev panel for the perf test (?perf=1): container count and the shuffle switch.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import { useGameStore } from '../store';

export function PerfPanel() {
  const containerCount = useGameStore((s) => s.containerCount);
  const [shuffle, setShuffle] = useState(false);

  const toggle = async () => {
    const next = !shuffle;
    const result = await sendCommand({ type: 'devShuffleContainers', enabled: next });
    if (result.ok) setShuffle(next);
  };

  return (
    <div className="perf-panel">
      <div>Uji performa: {containerCount.toLocaleString('id-ID')} container, 200 truk</div>
      <button type="button" aria-pressed={shuffle} onClick={() => void toggle()}>
        {shuffle ? 'Hentikan acak container' : 'Acak 50 container/detik'}
      </button>
    </div>
  );
}
