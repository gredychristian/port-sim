// Root React component. Only HUD and panels live here, never the 3D world.
import { useDesignKeys } from './design';
import { Attribution } from './hud/Attribution';
import { PerfPanel } from './hud/PerfPanel';
import { TopBar } from './hud/TopBar';
import { DesignPanel } from './panels/DesignPanel';
import { useGameStore } from './store';

export function App() {
  const perf = useGameStore((s) => s.perf);
  const designMode = useGameStore((s) => s.designMode);
  useDesignKeys();
  return (
    <>
      <TopBar />
      {designMode && <DesignPanel />}
      <Attribution />
      {perf && <PerfPanel />}
    </>
  );
}
