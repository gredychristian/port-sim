// Root React component. Only HUD and panels live here, never the 3D world.
import { useDesignKeys } from './design';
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
  useDesignKeys();
  // The new game screen first (not in the perf test): no HUD before a game starts.
  if (newGameOpen && !perf) return <NewGameScreen />;
  return (
    <>
      <TopBar />
      <div className="hud-alerts">
        <ReputationAlert />
        <WeatherAlert />
      </div>
      {designMode && <DesignPanel />}
      <ContractPanel />
      <EquipmentPanel />
      <FinancePanel />
      <MaintenancePanel />
      <Attribution />
      {perf && <PerfPanel />}
      {/* Right column: dev tools (dev server only), then the selected ship, unit, or container yard. */}
      <div className="hud-right">
        {import.meta.env.DEV && <DevPanel />}
        <ShipPanel />
        <UnitPanel />
        <YardPanel />
      </div>
      <GameOverScreen />
    </>
  );
}
