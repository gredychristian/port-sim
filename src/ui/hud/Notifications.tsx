// Corner notifications (GDD 7.3.4.2): short lines for game events
// (ui/notify.ts), newest at the bottom. Each goes away by itself after a few
// seconds (longer for red ones), or with ×. A click selects the ship or unit
// it is about, or opens the screen it points to.
import { useEffect } from 'react';
import { setSelectedId } from '../../bridge/selection';
import { Icon, type IconName } from '../icons';
import type { NoticeTone, ShownNotice } from '../notify';
import { dismissNotice, useGameStore } from '../store';

/** How long a notice stays, in real milliseconds. */
const SHOWN_MS: Record<NoticeTone, number> = { info: 6000, warning: 9000, danger: 12000 };

const TONE_ICON: Record<NoticeTone, IconName> = { info: 'info', warning: 'alert', danger: 'alert' };

function act(n: ShownNotice): void {
  if (!n.action) return;
  if ('select' in n.action) setSelectedId(n.action.select);
  else useGameStore.setState({ screen: n.action.open });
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

export function Notifications() {
  const notices = useGameStore((s) => s.notices);
  if (notices.length === 0) return null;
  return (
    <ul className="notices" aria-live="polite" aria-label="Notifikasi">
      {notices.map((n) => (
        <NoticeItem key={n.id} notice={n} />
      ))}
    </ul>
  );
}
