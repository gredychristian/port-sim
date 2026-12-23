// Root React component. Only HUD and panels live here, never the 3D world.
// Layout (GDD 7.3): the top bar; warnings under it; the first steps card, or
// the tutorial card (GDD 7.5), on the left (3D view), or the design panel
// there and its tool bar at the bottom (design mode; the tutorial card then
// moves to the top of the right column, as with a full screen open); the full screens in
// the middle; the inspector (selected ship, unit, yard, or other structure) on the right,
// with a mark over the selected object in the view; notifications in the bottom right corner.
import { useDesignKeys } from './design';
import { ErrorBoundary } from './ErrorBoundary';
import { Attribution } from './hud/Attribution';
import { DevPanel } from './hud/DevPanel';
import { GuidePanel } from './hud/GuidePanel';
import { Notifications } from './hud/Notifications';
import { PerfPanel } from './hud/PerfPanel';
import { ReputationAlert } from './hud/ReputationAlert';
import { SelectionMarker } from './hud/SelectionMarker';
import { TopBar } from './hud/TopBar';
import { TutorialCard } from './hud/TutorialCard';
import { TutorialPointer } from './hud/TutorialPointer';
import { WeatherAlert } from './hud/WeatherAlert';
import { ContractPanel } from './panels/ContractPanel';
import { DesignPanel } from './panels/DesignPanel';
import { DesignToolbar } from './panels/DesignToolbar';
import { EquipmentPanel } from './panels/EquipmentPanel';
import { FinancePanel } from './panels/FinancePanel';
import { GameOverScreen } from './panels/GameOverScreen';
import { MaintenancePanel } from './panels/MaintenancePanel';
import { StartScreens } from './panels/StartScreens';
import { ShipPanel } from './panels/ShipPanel';
import { StructurePanel } from './panels/StructurePanel';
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
  // The intro, the title, and the new game screen first (not in the perf test): no HUD before a game starts.
  if (newGameOpen && !perf) return <StartScreens />;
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
        {designMode && <DesignToolbar />}
      </ErrorBoundary>
      <ErrorBoundary name="Langkah awal" resetKey={gameId}>
        <GuidePanel />
      </ErrorBoundary>
      <ErrorBoundary name="Penanda objek terpilih" resetKey={gameId}>
        <SelectionMarker />
      </ErrorBoundary>
      <ErrorBoundary name="Tutorial" resetKey={gameId}>
        <TutorialPointer />
        <TutorialCard side="left" />
      </ErrorBoundary>
      <ErrorBoundary name="Layar kontrak, alat, keuangan, dan perawatan" resetKey={gameId}>
        <ContractPanel />
        <EquipmentPanel />
        <FinancePanel />
        <MaintenancePanel />
      </ErrorBoundary>
      <ErrorBoundary name="Notifikasi" resetKey={gameId}>
        <Notifications />
      </ErrorBoundary>
      <Attribution />
      {perf && <PerfPanel />}
      {/* Right column: the tutorial card (design mode, full screen), dev tools (dev server only), then the selected ship, unit, or structure. */}
      <div className="hud-right">
        <ErrorBoundary name="Tutorial" resetKey={gameId}>
          <TutorialCard side="right" />
        </ErrorBoundary>
        {import.meta.env.DEV && <DevPanel />}
        <ErrorBoundary name="Panel detail" resetKey={`${gameId}-${selectedId}`}>
          <ShipPanel />
          <UnitPanel />
          <YardPanel />
          <StructurePanel />
        </ErrorBoundary>
      </div>
      <ErrorBoundary name="Layar kalah" resetKey={gameId}>
        <GameOverScreen />
      </ErrorBoundary>
    </>
  );
}
