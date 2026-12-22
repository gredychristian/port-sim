// Bottom bar of the design mode (GDD 7.3.5): the build tools by
// category. The chosen tool's options and the plan are in the panel on the
// left (DesignPanel.tsx).
import { setPlanTool } from '../design';
import { Icon, type IconName } from '../icons';
import { useGameStore, type PlanTool } from '../store';

interface ToolButton {
  tool: PlanTool;
  label: string;
  icon: IconName;
  title: string;
}

const GROUPS: { label: string; tools: ToolButton[] }[] = [
  {
    label: 'Umum',
    tools: [
      {
        tool: 'select',
        label: 'Pilih',
        icon: 'cursor',
        title: 'Pilih objek untuk melihat, mengubah ukuran, atau membongkarnya',
      },
    ],
  },
  {
    label: 'Laut',
    tools: [
      { tool: 'quay', label: 'Dermaga', icon: 'pier', title: 'Dermaga tempat kapal sandar' },
      {
        tool: 'trestle',
        label: 'Trestle',
        icon: 'bridge',
        title: 'Jembatan dari darat ke dermaga',
      },
    ],
  },
  {
    label: 'Darat',
    tools: [
      {
        tool: 'yardBlock',
        label: 'Container yard',
        icon: 'grid',
        title: 'Lapangan penumpukan container',
      },
      { tool: 'gate', label: 'Gate', icon: 'gate', title: 'Pintu masuk truk dari luar terminal' },
      {
        tool: 'truckPool',
        label: 'Pool truk',
        icon: 'parking',
        title: 'Lapangan parkir truk terminal saat menganggur',
      },
    ],
  },
  {
    label: 'Jalan',
    tools: [
      {
        tool: 'road',
        label: 'Jalan',
        icon: 'road',
        title: 'Jalan untuk truk (tombol C: lurus atau lengkung)',
      },
    ],
  },
  {
    label: 'Uji',
    tools: [
      {
        tool: 'testBox',
        label: 'Kotak uji',
        icon: 'box',
        title: 'Kotak untuk mencoba alur rencana',
      },
    ],
  },
];

export function DesignToolbar() {
  const tool = useGameStore((s) => s.planTool);
  return (
    <nav className="toolbar" aria-label="Alat desain">
      {GROUPS.map((g) => (
        <div key={g.label} className="toolbar-group" role="group" aria-label={g.label}>
          <span className="toolbar-label">{g.label}</span>
          <div className="toolbar-tools">
            {g.tools.map((t) => (
              <button
                key={t.tool}
                type="button"
                className="tool-button"
                aria-pressed={tool === t.tool}
                title={t.title}
                onClick={() => setPlanTool(t.tool)}
              >
                <Icon name={t.icon} />
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}
