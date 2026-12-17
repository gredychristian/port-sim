// Root React component. Only HUD and panels live here, never the 3D world.
import { useDesignKeys } from './design';
import { Attribution } from './hud/Attribution';
import { DevPanel } from './hud/DevPanel';
import { PerfPanel } from './hud/PerfPanel';
import { TopBar } from './hud/TopBar';
import { ContractPanel } from './panels/ContractPanel';
import { DesignPanel } from './panels/DesignPanel';
import { EquipmentPanel } from './panels/EquipmentPanel';
import { FinancePanel } from './panels/FinancePanel';
import { MaintenancePanel } from './panels/MaintenancePanel';
import { ShipPanel } from './panels/ShipPanel';
import { UnitPanel } from './panels/UnitPanel';
import { YardPanel } from './panels/YardPanel';
import { useGameStore } from './store';

export function App() {
  const perf = useGameStore((s) => s.perf);
  const designMode = useGameStore((s) => s.designMode);
  useDesignKeys();
  return (
    <>
      <TopBar />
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
    </>
  );
}
