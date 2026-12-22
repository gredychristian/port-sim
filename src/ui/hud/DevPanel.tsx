// Dev tools panel (dev server only): debug trucks that drive between gates
// and yard blocks, a contract offer at once whose ship comes soon (ships
// come only from contracts), free tugboats at once at the base (bought
// ones sail in after their lead time), worn equipment, and a storm soon.
// Folds to one small bar (closed at first, remembered in the browser), so
// it does not cover the inspector while testing.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import type { Command } from '../../shared/protocol';
import { Icon } from '../icons';

const OPEN_KEY = 'port-sim.devPanelOpen';

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false; // storage blocked: closed
  }
}

export function DevPanel() {
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(readOpen);
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    } catch {
      // storage blocked: not remembered
    }
  };

  const send = async (cmd: Command, done: string) => {
    const result = await sendCommand(cmd);
    setMessage(result.ok ? done : result.reason);
  };

  return (
    <div className={open ? 'dev-panel open' : 'dev-panel'}>
      <button
        type="button"
        className="dev-panel-head"
        aria-expanded={open}
        title={open ? 'Ciutkan alat dev' : 'Buka alat dev'}
        onClick={toggle}
      >
        <Icon name="bug" />
        <span>Alat dev</span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} />
      </button>
      {open && <DevTools send={send} message={message} />}
    </div>
  );
}

function DevTools(props: {
  send: (cmd: Command, done: string) => Promise<void>;
  message: string | null;
}) {
  const { send, message } = props;
  return (
    <div className="dev-panel-body">
      <div className="dev-panel-label">Truk debug</div>
      <button
        type="button"
        onClick={() => void send({ type: 'devSpawnTrucks', count: 10 }, '10 truk ditambah.')}
      >
        +10 truk
      </button>
      <button type="button" onClick={() => void send({ type: 'devClearTrucks' }, 'Truk dihapus.')}>
        Hapus truk debug
      </button>
      <div className="dev-panel-label">Kontrak, alat, cuaca</div>
      <button
        type="button"
        onClick={() =>
          void send(
            { type: 'devOfferContract' },
            'Tawaran baru di layar Kontrak (kapal datang 1 jam setelahnya).',
          )
        }
      >
        +1 tawaran kontrak
      </button>
      <button
        type="button"
        onClick={() => void send({ type: 'devAddTug' }, 'Tugboat gratis siap di pangkalan.')}
      >
        +1 tugboat (gratis)
      </button>
      <button
        type="button"
        onClick={() =>
          void send({ type: 'devWearUnits' }, 'Kondisi semua alat turun 50 poin. Lihat Perawatan.')
        }
      >
        Alat aus −50%
      </button>
      <button
        type="button"
        onClick={() =>
          void send({ type: 'devStormSoon' }, 'Badai mulai 1 jam game lagi, selama 4 jam.')
        }
      >
        Badai 1 jam lagi
      </button>
      {message && <div className="dev-panel-message">{message}</div>}
    </div>
  );
}
