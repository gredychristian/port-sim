// Top bar of the HUD: game date and clock, plus the speed buttons.
// Keyboard (GDD UI): Space = pause/resume, 1 / 2 / 3 = 1x / 5x / 10x.
import { useEffect } from 'react';
import { sendCommand } from '../../bridge/simClient';
import type { Speed } from '../../shared/protocol';
import { formatGameClock, formatGameDate, gameTimeToDate } from '../../shared/time';
import { useGameStore } from '../store';

const SPEEDS: { speed: Speed; label: string; title: string }[] = [
  { speed: 0, label: '❚❚', title: 'Pause (Spasi)' },
  { speed: 1, label: '1x', title: '1x (tombol 1)' },
  { speed: 5, label: '5x', title: '5x (tombol 2)' },
  { speed: 10, label: '10x', title: '10x (tombol 3)' },
];

const KEY_SPEEDS: Record<string, Speed> = { Digit1: 1, Digit2: 5, Digit3: 10 };

function setSpeed(speed: Speed): void {
  void sendCommand({ type: 'setSpeed', speed });
}

/** Keyboard shortcuts for speed. Space toggles pause and resumes at the last speed. */
function useSpeedKeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      // Do not steal keys while the player types in a text field.
      const t = e.target;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;

      if (e.code === 'Space') {
        e.preventDefault(); // stop Space from also clicking a focused button
        const { speed, lastRunningSpeed } = useGameStore.getState();
        setSpeed(speed === 0 ? lastRunningSpeed : 0);
        return;
      }
      const keySpeed = KEY_SPEEDS[e.code];
      if (keySpeed !== undefined) setSpeed(keySpeed);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

export function TopBar() {
  const startDate = useGameStore((s) => s.startDate);
  const gameTime = useGameStore((s) => s.gameTime);
  const speed = useGameStore((s) => s.speed);
  useSpeedKeys();

  const date = startDate ? gameTimeToDate(gameTime, startDate) : null;

  return (
    <div className="topbar">
      <div className="topbar-time">
        <span>{date ? formatGameDate(date) : '…'}</span>
        <span className="topbar-clock">{date ? formatGameClock(date) : '--:--'}</span>
      </div>
      <div className="topbar-speed" role="group" aria-label="Kecepatan">
        {SPEEDS.map((s) => (
          <button
            key={s.speed}
            type="button"
            title={s.title}
            aria-pressed={speed === s.speed}
            className={speed === s.speed ? 'active' : undefined}
            onClick={() => setSpeed(s.speed)}
          >
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}
