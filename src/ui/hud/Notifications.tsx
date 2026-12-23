// Corner notifications (GDD 7.3.4.2): short lines for game events
// (ui/notify.ts), newest at the bottom. Each goes away by itself after a few
// seconds (longer for red ones), or with ×. A click selects the ship or unit
// it is about, or opens the screen it points to. Above them, a card that
// stays while the terminal's flow has a problem (../flowCheck.ts): no road,
// no export yard, a yard block not connected, a ship whose work stalled,
// a broken unit, and so on. While the tutorial guides the building and the
// equipment (GDD 7.5.11), that card waits until the contract steps.
import { useEffect, useState } from 'react';
import { focusObject, setSelectedId } from '../../bridge/selection';
import { flowWarnings } from '../flowCheck';
import { Icon, type IconName } from '../icons';
import type { NoticeTone, ShownNotice } from '../notify';
import { dismissNotice, useGameStore } from '../store';
import { flowCardHidden } from '../tutorial';
import { useTutorialInput } from './TutorialCard';

/** How long a notice stays, in real milliseconds. */
const SHOWN_MS: Record<NoticeTone, number> = { info: 6000, warning: 9000, danger: 12000 };

const TONE_ICON: Record<NoticeTone, IconName> = { info: 'info', warning: 'alert', danger: 'alert' };

function act(n: ShownNotice): void {
  if (!n.action) return;
  if ('select' in n.action) {
    if (n.action.focus) focusObject(n.action.select);
    else setSelectedId(n.action.select);
  } else useGameStore.setState({ screen: n.action.open });
  dismissNotice(n.id);
}

function NoticeItem({ notice }: { notice: ShownNotice }) {
  useEffect(() => {
    const timer = setTimeout(() => dismissNotice(notice.id), SHOWN_MS[notice.tone]);
    return () => clearTimeout(timer);
  }, [notice.id, notice.tone]);

  const body = (
    <>
      <Icon name={TONE_ICON[notice.tone]} />
      <span className="notice-body">
        <span className="notice-title">
          {notice.title}
          {notice.count > 1 && <span className="notice-count"> ×{notice.count}</span>}
        </span>
        {notice.text && <span className="notice-text">{notice.text}</span>}
      </span>
    </>
  );

  return (
    <li className={`notice ${notice.tone}`}>
      {notice.action ? (
        <button type="button" className="notice-main" onClick={() => act(notice)}>
          {body}
        </button>
      ) : (
        <div className="notice-main">{body}</div>
      )}
      <button
        type="button"
        className="close-button"
        title="Tutup"
        onClick={() => dismissNotice(notice.id)}
      >
        <Icon name="close" />
      </button>
    </li>
  );
}

/** The flow problems card: a title with the count, the lines below it (can be folded). */
function FlowCard() {
  const structures = useGameStore((s) => s.structures);
  const pathWarnings = useGameStore((s) => s.pathWarnings);
  const fleet = useGameStore((s) => s.fleet);
  const ships = useGameStore((s) => s.ships);
  const [open, setOpen] = useState(true);
  const tutorial = useGameStore((s) => s.tutorial);
  const tutorialInput = useTutorialInput();
  const list = flowWarnings({ structures, pathWarnings, fleet, ships });
  if (list.length === 0 || flowCardHidden(tutorialInput, tutorial)) return null;
  const title = list.every((w) => w.kind === 'held')
    ? 'Pekerjaan terhambat'
    : 'Alur terminal belum lengkap';
  return (
    <li className="notice warning flow-card">
      <div className="flow-card-inner">
        <button
          type="button"
          className="notice-main"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon name="alert" />
          <span className="notice-title">
            {title} ({list.length}) {open ? '▾' : '▸'}
          </span>
        </button>
        {open && (
          <ul className="flow-list">
            {list.map((w) => (
              <li key={w.key}>
                {w.targetId !== undefined ? (
                  <button
                    type="button"
                    className="flow-item"
                    title="Pilih objek ini"
                    onClick={() => setSelectedId(w.targetId!)}
                  >
                    {w.text}
                  </button>
                ) : (
                  <span className="flow-item">{w.text}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

export function Notifications() {
  const notices = useGameStore((s) => s.notices);
  return (
    <ul className="notices" aria-live="polite" aria-label="Notifikasi">
      <FlowCard />
      {notices.map((n) => (
        <NoticeItem key={n.id} notice={n} />
      ))}
    </ul>
  );
}
