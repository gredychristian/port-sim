// Dev panel for the perf test (?perf=1): container count and the shuffle switch.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import { Icon } from '../icons';
import { useGameStore } from '../store';

export function PerfPanel() {
  const containerCount = useGameStore((s) => s.containerCount);
  const [shuffle, setShuffle] = useState(false);
  const [open, setOpen] = useState(true);

  const toggle = async () => {
    const next = !shuffle;
    const result = await sendCommand({ type: 'devShuffleContainers', enabled: next });
    if (result.ok) setShuffle(next);
  };

  return (
    <div className={open ? 'perf-panel dev-panel open' : 'perf-panel dev-panel'}>
      <button
        type="button"
        className="dev-panel-head"
        aria-expanded={open}
        title={open ? 'Ciutkan' : 'Buka'}
        onClick={() => setOpen(!open)}
      >
        <Icon name="bug" />
        <span>Uji performa</span>
        <Icon name={open ? 'chevronDown' : 'chevronUp'} />
      </button>
      {open && (
        <div className="dev-panel-body">
          <div>{containerCount.toLocaleString('id-ID')} container, 200 truk</div>
          <button type="button" aria-pressed={shuffle} onClick={() => void toggle()}>
            {shuffle ? 'Hentikan acak container' : 'Acak 50 container/detik'}
          </button>
        </div>
      )}
    </div>
  );
}
