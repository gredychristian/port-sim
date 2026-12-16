// Root React component. Only HUD and panels live here, never the 3D world.
import { PerfPanel } from './hud/PerfPanel';
import { TopBar } from './hud/TopBar';
import { useGameStore } from './store';

export function App() {
  const perf = useGameStore((s) => s.perf);
  return (
    <>
      <TopBar />
      {perf && <PerfPanel />}
    </>
  );
}
