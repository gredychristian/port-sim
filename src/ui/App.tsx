// Root React component. Only HUD and panels live here, never the 3D world.
import { useDesignKeys } from './design';
import { ErrorBoundary } from './ErrorBoundary';
import { Attribution } from './hud/Attribution';
import { DevPanel } from './hud/DevPanel';
import { PerfPanel } from './hud/PerfPanel';
import { ReputationAlert } from './hud/ReputationAlert';
import { TopBar } from './hud/TopBar';
import { WeatherAlert } from './hud/WeatherAlert';
import { ContractPanel } from './panels/ContractPanel';
import { DesignPanel } from './panels/DesignPanel';
import { EquipmentPanel } from './panels/EquipmentPanel';
import { FinancePanel } from './panels/FinancePanel';
import { GameOverScreen } from './panels/GameOverScreen';
import { MaintenancePanel } from './panels/MaintenancePanel';
import { NewGameScreen } from './panels/NewGameScreen';
import { ShipPanel } from './panels/ShipPanel';
import { UnitPanel } from './panels/UnitPanel';
import { YardPanel } from './panels/YardPanel';
import { useGameStore } from './store';

export function App() {
  const perf = useGameStore((s) => s.perf);
  const designMode = useGameStore((s) => s.designMode);
  const newGameOpen = useGameStore((s) => s.newGameOpen);
  const gameId = useGameStore((s) => s.gameId);
  const selectedId = useGameStore((s) => s.selectedId);
  useDesignKeys();
  // The new game screen first (not in the perf test): no HUD before a game starts.
  if (newGameOpen && !perf) return <NewGameScreen />;
  // Each part in its own error boundary: one that fails does not take the
  // other menus down. They try again in a new game (or, for the selection
  // panels, when something else is selected).
  return (
    <>
      <ErrorBoundary name="Bar atas" resetKey={gameId}>
        <TopBar />
      </ErrorBoundary>
      <div className="hud-alerts">
        <ErrorBoundary name="Peringatan" resetKey={gameId}>
          <ReputationAlert />
          <WeatherAlert />
        </ErrorBoundary>
      </div>
      <ErrorBoundary name="Mode desain" resetKey={gameId}>
        {designMode && <DesignPanel />}
      </ErrorBoundary>
      <ErrorBoundary name="Layar kontrak, alat, keuangan, dan perawatan" resetKey={gameId}>
        <ContractPanel />
        <EquipmentPanel />
        <FinancePanel />
        <MaintenancePanel />
      </ErrorBoundary>
      <Attribution />
      {perf && <PerfPanel />}
      {/* Right column: dev tools (dev server only), then the selected ship, unit, or container yard. */}
      <div className="hud-right">
        {import.meta.env.DEV && <DevPanel />}
        <ErrorBoundary name="Panel detail" resetKey={`${gameId}-${selectedId}`}>
          <ShipPanel />
          <UnitPanel />
          <YardPanel />
        </ErrorBoundary>
      </div>
      <ErrorBoundary name="Layar kalah" resetKey={gameId}>
        <GameOverScreen />
      </ErrorBoundary>
    </>
  );
}
