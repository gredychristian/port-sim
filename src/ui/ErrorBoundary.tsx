// Keeps one broken part of the HUD from taking the whole HUD down. React
// removes every component when one throws while rendering, so without
// this a bug in one panel made all the menus disappear. The part that
// failed shows a short note instead (the error is in the console), and
// tries again when `resetKey` changes.
import { Component, type ReactNode } from 'react';
import { Icon } from './icons';

interface Props {
  name: string; // shown to the player: which part failed
  resetKey?: unknown; // a new value clears the error (e.g. a new game)
  children: ReactNode;
}

interface State {
  error: Error | null;
  key: unknown;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error): void {
    console.error(`Bagian "${this.props.name}" gagal ditampilkan:`, error);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="hud-error" role="alert">
          <Icon name="alert" /> {this.props.name} gagal ditampilkan. Detail ada di console browser.
        </div>
      );
    }
    return this.props.children;
  }
}
