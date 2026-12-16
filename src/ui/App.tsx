// Root React component. Only HUD and panels live here, never the 3D world.
import { TopBar } from './hud/TopBar';

export function App() {
  return <TopBar />;
}
