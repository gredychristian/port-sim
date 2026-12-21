// Head of an inspector panel (GDD 7.3.6): the object's name and the close
// button. The player renames it here: click the name or the pencil, type,
// Enter saves, Escape (or clicking elsewhere) cancels. The UI sends
// renameEntity; the sim trims it and refuses an empty or too long name
// (sim/naming.ts), and the reason shows under the field. The new name
// comes back in the next snapshot. Under the head each panel lists Jenis,
// then Merek (equipment only), then the rest.
import { useState } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { sendCommand } from '../../bridge/simClient';
import { MAX_NAME_LENGTH } from '../../shared/naming';
import { Icon } from '../icons';

export function EntityHeader({ id, name }: { id: number; name: string }) {
  const [draft, setDraft] = useState<string | null>(null); // null = not editing
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = () => {
    setDraft(name);
    setError(null);
  };
  const cancel = () => {
    setDraft(null);
    setError(null);
  };
  const save = async () => {
    if (draft === null || busy) return;
    if (draft.trim() === name) return cancel(); // unchanged: nothing to send
    setBusy(true);
    const result = await sendCommand({ type: 'renameEntity', id, name: draft });
    setBusy(false);
    if (result.ok) cancel();
    else setError(result.reason);
  };

  return (
    <>
      <div className="card-head">
        {draft === null ? (
          <h2 className="entity-name">
            <button type="button" title="Klik untuk mengganti nama" onClick={start}>
              {name}
            </button>
          </h2>
        ) : (
          <input
            className="entity-name-input"
            aria-label="Nama"
            title={`Enter simpan, Esc batal. Paling panjang ${MAX_NAME_LENGTH} karakter.`}
            autoFocus
            value={draft}
            readOnly={busy}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void save();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation(); // Escape here only cancels the rename
                cancel();
              }
            }}
            onBlur={() => {
              if (!busy) cancel();
            }}
          />
        )}
        <div className="card-head-buttons">
          {draft === null && (
            <button
              type="button"
              className="close-button"
              title="Ganti nama"
              aria-label="Ganti nama"
              onClick={start}
            >
              <Icon name="pencil" />
            </button>
          )}
          <button
            type="button"
            className="close-button"
            title="Tutup"
            onClick={() => setSelectedId(null)}
          >
            <Icon name="close" />
          </button>
        </div>
      </div>
      {error && <div className="text-danger">{error}</div>}
    </>
  );
}
