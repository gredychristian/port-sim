// Dev tools panel (dev server only): debug trucks that drive between gates
// and yard blocks, a contract offer at once whose ship comes soon (ships
// come only from contracts), free tugboats at once at the base (bought
// ones sail in after their lead time), worn equipment, and a storm soon.
import { useState } from 'react';
import { sendCommand } from '../../bridge/simClient';
import type { Command } from '../../shared/protocol';

export function DevPanel() {
  const [message, setMessage] = useState<string | null>(null);

  const send = async (cmd: Command, done: string) => {
    const result = await sendCommand(cmd);
    setMessage(result.ok ? done : result.reason);
  };

  return (
    <div className="dev-panel">
      <div>Alat dev: truk debug</div>
      <button
        type="button"
        onClick={() => void send({ type: 'devSpawnTrucks', count: 10 }, '10 truk ditambah.')}
      >
        +10 truk
      </button>
      <button type="button" onClick={() => void send({ type: 'devClearTrucks' }, 'Truk dihapus.')}>
        Hapus truk debug
      </button>
      <div>Alat dev: kontrak dan tugboat</div>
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
