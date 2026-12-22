// The frame of the full screens (GDD 7.3.7): contracts, equipment,
// maintenance, finance. One look for all of them: a dim backdrop over the
// 3D view (a click on it closes the screen), a large card between the top
// bar and the bottom, a title, a short intro, and ×. Escape closes too
// (hud/TopBar.tsx). The inspector on the right stays usable above it.
// Not shown in the design mode.
import type { ReactNode } from 'react';
import { Icon } from '../icons';
import { useGameStore, type Screen } from '../store';

function close(): void {
  useGameStore.setState({ screen: null });
}

export function ScreenFrame(props: {
  screen: Screen;
  title: string;
  intro?: ReactNode;
  /** Wider than the other screens (the equipment catalog with its 3D view). */
  wide?: boolean;
  children: ReactNode;
}) {
  const open = useGameStore((s) => s.screen === props.screen && !s.designMode);
  if (!open) return null;
  return (
    <>
      <div className="screen-dim" onClick={close} />
      <section
        className={props.wide ? 'screen screen-wide' : 'screen'}
        role="dialog"
        aria-label={props.title}
      >
        <header className="screen-head">
          <h2>{props.title}</h2>
          <button type="button" className="close-button" title="Tutup (Esc)" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {props.intro && <p className="muted screen-intro">{props.intro}</p>}
        <div className="screen-body">{props.children}</div>
      </section>
    </>
  );
}
