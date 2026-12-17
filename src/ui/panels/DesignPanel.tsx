// Plan panel of the design mode (GDD 4.5): tools and their options (angle
// snap, use of new yard blocks, road width, direction, straight or curved,
// gate angle), the
// numbers of the object being drawn or selected (size, angle, water depth,
// largest ship, yard slots), the plan's objects, places no road reaches
// after the plan (warnings), total cost against the money, and Setujui /
// Batal / Hapus objek.
import { useState } from 'react';
import { resizeCost, shapeCost, type PlanItem } from '../../shared/plan';
import { minCurveRadiusM, roadLengthM } from '../../shared/road';
import type {
  BerthRules,
  BuildCosts,
  RectShape,
  ShipClass,
  Structure,
  StructureShape,
  Vec2,
} from '../../shared/types';
import { formatMoney, formatNumber } from '../../shared/units';
import {
  TEST_BOX_SIZE,
  approvePlan,
  canRemoveSelected,
  cancelPlan,
  demolishSelected,
  draftOf,
  DRAFT_KEY,
  focusInfoOf,
  GATE_TURN_DEG,
  isDrawTool,
  isMarkedForDemolish,
  pathProblemText,
  previewPathProblemsOf,
  removeSelected,
  selectPlanItem,
  selectStructure,
  setAngleMode,
  setFixedAngleDeg,
  setGateAngleDeg,
  setPlanTool,
  setRoadCurve,
  setRoadOneWay,
  setRoadWidth,
  shapeLabel,
  flowLabel,
  turnGate,
  usePlanCheck,
  type FocusInfo,
} from '../design';
import { normalizeAngle } from '../drawRect';
import { useGameStore, type PlanTool } from '../store';

const TOOLS: { tool: PlanTool; label: string }[] = [
  { tool: 'select', label: 'Pilih' },
  { tool: 'quay', label: 'Dermaga' },
  { tool: 'trestle', label: 'Trestle' },
  { tool: 'yardBlock', label: 'Container yard' },
  { tool: 'road', label: 'Jalan' },
  { tool: 'gate', label: 'Gate' },
  { tool: 'testBox', label: 'Kotak uji' },
];

/** What to do next, by tool and by how many points are already clicked. */
function hintFor(tool: PlanTool, clicked: number, curve: boolean, resizing: boolean): string {
  if (resizing) {
    return 'Gerakkan kursor untuk memindah sisi ini, lalu klik. Sisi menempel ke garis sisi lain di dekatnya (garis putus-putus). Klik kanan untuk batal.';
  }
  if (tool === 'select') {
    return 'Klik objek untuk memilihnya. Dermaga atau container yard yang terpilih punya kotak putih di tiap sisi: klik kotak itu untuk mengubah ukurannya.';
  }
  if (tool === 'testBox') {
    return `Klik daratan untuk menaruh kotak uji ${TEST_BOX_SIZE.lengthM} × ${TEST_BOX_SIZE.widthM} m.`;
  }
  if (tool === 'road') {
    if (clicked === 0) {
      return 'Klik titik awal jalan. Titik menempel (lingkaran biru) ke ujung jalan, badan jalan lain (jadi pertigaan atau perempatan), ujung gate, tepi container yard atau dermaga, trestle, atau jalan kota di dekatnya.';
    }
    if (curve && clicked === 1) {
      return 'Klik titik sudut tikungan: tempat dua garis lurus dari ujung-ujung jalan bertemu.';
    }
    return 'Klik titik akhir jalan. Titik juga menempel ke badan jalan lain dan ke tepi container yard atau dermaga. Jalan berikutnya mulai dari sini; klik kanan untuk berhenti.';
  }
  if (tool === 'gate') {
    return 'Klik daratan untuk menaruh gate. Di dekat ujung jalan, gate menyambung ke jalan itu. R memutar gate.';
  }
  const start = {
    quay: 'Klik titik awal sisi panjang dermaga, sebaiknya di garis pantai atau di ujung trestle.',
    trestle: 'Klik titik awal trestle di daratan.',
    yardBlock:
      'Klik titik awal sisi panjang container yard. Sisi pertama ini menjadi jalur alat. Impor atau ekspor diatur nanti di tampilan 3D.',
  }[tool];
  const steps = [
    start,
    'Klik titik akhir sisi itu (panjang dan arah).',
    'Gerakkan kursor ke samping, lalu klik untuk lebarnya. Klik kanan untuk batal.',
  ];
  return steps[Math.min(clicked, 2)]!;
}

/** Meters for the player: "120 m", "12,5 m". */
function meters(v: number): string {
  return `${String(Math.round(v * 10) / 10).replace('.', ',')} m`;
}

function shipText(ship: ShipClass): string {
  return `${ship.name} (${meters(ship.lengthM)}, draft ${meters(ship.draftM)})`;
}

/** Whole numbers with dots between thousands: "12.500". */
function count(v: number): string {
  return formatNumber(v);
}

/**
 * Direction of a side as the player reads it: 0 to 180 degrees (a line
 * at 30 degrees is also at 210), 0 = east, counter-clockwise.
 */
function lineDegrees(angle: number): string {
  const d = ((normalizeAngle(angle) * 180) / Math.PI) % 180;
  return `${String(Math.round(d * 10) / 10).replace('.', ',')}°`;
}

function lineAngle(a: Vec2, b: Vec2): number {
  return Math.atan2(a.z - b.z, b.x - a.x);
}

/** Length of a shape for the player: a road along its curve. */
function lengthOf(s: StructureShape): number {
  return s.type === 'road' ? roadLengthM(s) : s.lengthM;
}

function itemLabel(item: PlanItem, structures: readonly Structure[]): string {
  switch (item.action) {
    case 'build': {
      const s = item.shape;
      const extras = [
        s.type === 'yardBlock' ? flowLabel(s.use) : null,
        s.type === 'road' && s.bend ? 'lengkung' : null,
        s.type === 'road' && s.oneWay ? 'satu arah' : null,
      ].filter((x) => x !== null);
      const extra = extras.length > 0 ? ` (${extras.join(', ')})` : '';
      return `${shapeLabel(s)}${extra} ${meters(lengthOf(s))} × ${meters(s.widthM)}`;
    }
    case 'demolish':
      return `Bongkar bangunan #${item.structureId}`;
    case 'setYardUse':
      return `Container yard #${item.structureId} jadi ${flowLabel(item.use)}`;
    case 'resize': {
      const built = structures.find((x) => x.id === item.structureId);
      const name = built ? shapeLabel(built) : 'Bangunan';
      return `Ubah ukuran ${name} #${item.structureId} jadi ${meters(item.rect.lengthM)} × ${meters(item.rect.widthM)}`;
    }
  }
}

/** Cost of one plan item (a resize may be below 0: a refund). */
function itemCost(item: PlanItem, structures: readonly Structure[], costs: BuildCosts): number {
  if (item.action === 'build') return shapeCost(item.shape, costs);
  if (item.action === 'resize') {
    const built = structures.find((x) => x.id === item.structureId);
    return built ? resizeCost(built, item.rect, costs) : 0;
  }
  return 0;
}

export function DesignPanel() {
  const plan = useGameStore((s) => s.plan);
  const tool = useGameStore((s) => s.planTool);
  const clicked = useGameStore((s) => s.draftPoints.length);
  const curve = useGameStore((s) => s.roadCurve);
  const resizing = useGameStore((s) => s.resizing !== null);
  const structures = useGameStore((s) => s.structures);
  const guide = useGameStore((s) => draftOf(s).guide);
  const selection = useGameStore((s) => s.planSelection);
  const money = useGameStore((s) => s.money);
  const sandbox = useGameStore((s) => s.mode === 'sandbox');
  const rules = useGameStore((s) => s.buildRules);
  const shipClasses = useGameStore((s) => s.shipClasses);
  const busy = useGameStore((s) => s.planBusy);
  const message = useGameStore((s) => s.planMessage);
  const canRemove = useGameStore(canRemoveSelected);
  const focus = useGameStore(focusInfoOf);
  const check = usePlanCheck();

  const cost = check?.cost ?? 0;
  const issues = check?.issues ?? [];
  const reasonOf = (key: number) => issues.find((i) => i.key === key)?.reason;
  // An empty plan is not an error to show; the hint says what to do.
  const planIssues = issues.filter((i) => i.key === null && plan.items.length > 0);
  const canApprove = !busy && check !== null && issues.length === 0;

  const isMarked = useGameStore(
    (s) => selection?.kind === 'structure' && isMarkedForDemolish(s, selection.id),
  );

  return (
    <div className="design-panel">
      <h2>Mode desain</h2>

      <div className="design-tools" role="group" aria-label="Alat">
        {TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            aria-pressed={tool === t.tool}
            onClick={() => setPlanTool(t.tool)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="design-hint">{hintFor(tool, clicked, curve, resizing)}</p>
      {(isDrawTool(tool) || tool === 'road') && <AngleOptions />}
      {tool === 'road' && <RoadOptions />}
      {tool === 'gate' && <GateOptions />}
      {guide?.length === 2 && <GuideText a={guide[0]!} b={guide[1]!} road={tool === 'road'} />}

      {focus && (
        <FocusBlock
          focus={focus}
          berth={rules?.berth ?? null}
          tiers={rules?.yard.capacityTiers ?? 0}
          shipClasses={shipClasses}
          canDemolish={selection?.kind === 'structure' && !isMarked}
        />
      )}

      <div className="design-section">
        <div className="design-section-title">Rencana ({plan.items.length} objek)</div>
        {plan.items.length === 0 && <p className="design-hint">Belum ada objek.</p>}
        <ul className="design-items">
          {plan.items.map((item) => {
            const reason = reasonOf(item.key);
            const selected =
              (selection?.kind === 'item' && selection.key === item.key) ||
              (selection?.kind === 'structure' &&
                item.action !== 'build' &&
                item.structureId === selection.id);
            const label = itemLabel(item, structures);
            const cost = rules ? itemCost(item, structures, rules.buildCost) : 0;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  className={selected ? 'selected' : undefined}
                  onClick={() => selectPlanItem(item.key)}
                >
                  <span>{label}</span>
                  <span className="design-money">{formatMoney(cost)}</span>
                </button>
                {reason && <div className="design-problem">{reason}</div>}
              </li>
            );
          })}
        </ul>
      </div>

      <PathWarnings />

      <dl className="design-totals">
        <dt>{cost < 0 ? 'Total pengembalian' : 'Total biaya'}</dt>
        <dd>{formatMoney(Math.abs(cost))}</dd>
        <dt>Uang</dt>
        <dd>{sandbox ? 'Tak terbatas (Sandbox)' : formatMoney(money)}</dd>
        {!sandbox && (
          <>
            <dt>Uang tersisa</dt>
            <dd className={money - cost < 0 ? 'design-negative' : undefined}>
              {formatMoney(money - cost)}
            </dd>
          </>
        )}
      </dl>

      {planIssues.map((i) => (
        <div key={i.reason} className="design-problem">
          {i.reason}
        </div>
      ))}
      {message && <div className="design-problem">Ditolak: {message}</div>}

      <div className="design-actions">
        <button
          type="button"
          className="primary"
          disabled={!canApprove}
          onClick={() => void approvePlan()}
        >
          Setujui
        </button>
        <button type="button" disabled={plan.items.length === 0} onClick={cancelPlan}>
          Batal
        </button>
        <button
          type="button"
          disabled={!canRemove}
          title="Hapus objek terpilih dari rencana (Delete)"
          onClick={removeSelected}
        >
          Hapus objek
        </button>
      </div>
    </div>
  );
}

/** Length and angle of the line being drawn: a rectangle's first side, or toward a road's bend. */
function GuideText(props: { a: Vec2; b: Vec2; road: boolean }) {
  const { a, b, road } = props;
  return (
    <p className="design-hint">
      {road ? 'Ke titik sudut' : 'Sisi pertama'}: {meters(Math.hypot(b.x - a.x, b.z - a.z))}, sudut{' '}
      {lineDegrees(lineAngle(a, b))}
    </p>
  );
}

/** Angle snap of the drawn side: 15 degree steps, or a typed angle. */
function AngleOptions() {
  const mode = useGameStore((s) => s.angleMode);
  const fixedDeg = useGameStore((s) => s.fixedAngleDeg);
  // The text as typed; the store only takes valid numbers.
  const [text, setText] = useState(String(fixedDeg));
  return (
    <div className="design-options" role="radiogroup" aria-label="Sudut sisi">
      <span>Sudut:</span>
      <label>
        <input
          type="radio"
          name="angle-mode"
          checked={mode === 'step'}
          onChange={() => setAngleMode('step')}
        />
        per 15°
      </label>
      <label>
        <input
          type="radio"
          name="angle-mode"
          checked={mode === 'fixed'}
          onChange={() => setAngleMode('fixed')}
        />
        tetap
      </label>
      <label title="Tanpa snap sudut: arah mengikuti kursor">
        <input
          type="radio"
          name="angle-mode"
          checked={mode === 'free'}
          onChange={() => setAngleMode('free')}
        />
        bebas
      </label>
      <input
        type="number"
        className="design-angle"
        step="any"
        value={text}
        aria-label="Sudut tetap dalam derajat"
        title="0° = timur, 90° = utara"
        onFocus={() => setAngleMode('fixed')}
        onChange={(e) => {
          setText(e.target.value);
          setFixedAngleDeg(Number.parseFloat(e.target.value.replace(',', '.')));
        }}
      />
      °
    </div>
  );
}

/** Width and direction of the next road drawn. */
function RoadOptions() {
  const width = useGameStore((s) => s.roadWidthM);
  const oneWay = useGameStore((s) => s.roadOneWay);
  const curve = useGameStore((s) => s.roadCurve);
  const limits = useGameStore((s) => s.buildRules?.road);
  const [text, setText] = useState(String(width));
  return (
    <div className="design-options">
      <label>
        Lebar
        <input
          type="number"
          className="design-angle"
          min={limits?.minWidthM}
          max={limits?.maxWidthM}
          step={1}
          value={text}
          aria-label="Lebar jalan dalam meter"
          onChange={(e) => {
            setText(e.target.value);
            setRoadWidth(Number.parseFloat(e.target.value.replace(',', '.')));
          }}
        />
        m
      </label>
      <span className="design-use" role="group" aria-label="Arah jalan">
        <button type="button" aria-pressed={!oneWay} onClick={() => setRoadOneWay(false)}>
          Dua arah
        </button>
        <button
          type="button"
          aria-pressed={oneWay}
          title="Kendaraan hanya boleh lewat dari titik awal ke titik akhir"
          onClick={() => setRoadOneWay(true)}
        >
          Satu arah
        </button>
      </span>
      <span className="design-use" role="group" aria-label="Bentuk jalan">
        <button
          type="button"
          aria-pressed={!curve}
          title="Dua klik: titik awal dan titik akhir (tombol C)"
          onClick={() => setRoadCurve(false)}
        >
          Lurus
        </button>
        <button
          type="button"
          aria-pressed={curve}
          title="Tiga klik: titik awal, titik sudut tikungan, dan titik akhir (tombol C)"
          onClick={() => setRoadCurve(true)}
        >
          Lengkung
        </button>
      </span>
    </div>
  );
}

/** Turn of the next gate placed. */
function GateOptions() {
  const deg = useGameStore((s) => s.gateAngleDeg);
  const size = useGameStore((s) => s.buildRules?.gate);
  // The text as typed; it follows the store when R turns the gate.
  const [text, setText] = useState(String(deg));
  const [shown, setShown] = useState(deg);
  if (deg !== shown) {
    setShown(deg);
    setText(String(deg));
  }
  return (
    <div className="design-options">
      {size && (
        <span>
          Ukuran {meters(size.lengthM)} × {meters(size.widthM)}
        </span>
      )}
      <label>
        Sudut
        <input
          type="number"
          className="design-angle"
          step="any"
          value={text}
          aria-label="Sudut gate dalam derajat"
          title="Arah truk lewat. 0° = timur, 90° = utara"
          onChange={(e) => {
            setText(e.target.value);
            setGateAngleDeg(Number.parseFloat(e.target.value.replace(',', '.')));
          }}
        />
        °
      </label>
      <button type="button" onClick={turnGate} title="Tombol R">
        Putar {GATE_TURN_DEG}°
      </button>
    </div>
  );
}

/**
 * Places no road reaches after the plan. Warnings only: the plan can still
 * be approved, but trucks cannot get there yet.
 */
function PathWarnings() {
  const problems = useGameStore(previewPathProblemsOf);
  const structures = useGameStore((s) => s.structures);
  const items = useGameStore((s) => s.plan.items);
  const listed = problems.filter((p) => p.tag.kind === 'structure' || p.tag.key !== DRAFT_KEY);
  if (listed.length === 0) return null;
  return (
    <div className="design-section">
      <div className="design-section-title">Peringatan jalan ({listed.length})</div>
      <p className="design-hint">Rencana tetap bisa disetujui, tetapi truk belum bisa ke sana.</p>
      <ul className="design-items">
        {listed.map((p) => {
          const tag = p.tag;
          const name = (() => {
            if (tag.kind === 'structure') {
              const s = structures.find((x) => x.id === tag.id);
              return s ? `${shapeLabel(s)} #${tag.id}` : `#${tag.id}`;
            }
            const item = items.find((i) => i.key === tag.key);
            return item?.action === 'build' ? `${shapeLabel(item.shape)} (rencana)` : '';
          })();
          return (
            <li key={tag.kind === 'structure' ? `s${tag.id}` : `i${tag.key}`}>
              <button
                type="button"
                onClick={() =>
                  tag.kind === 'structure' ? selectStructure(tag.id) : selectPlanItem(tag.key)
                }
              >
                <span>{name}</span>
              </button>
              <div className="design-warning">{pathProblemText(p.reason)}</div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Numbers of the object being drawn or selected. */
function FocusBlock(props: {
  focus: FocusInfo;
  berth: BerthRules | null;
  tiers: number; // stack height of the yard capacity shown
  shipClasses: readonly ShipClass[];
  canDemolish: boolean;
}) {
  const { focus, berth, tiers, shipClasses, canDemolish } = props;
  const quay = focus.quay;
  const yard = focus.yard;
  const shape: RectShape = focus.shape;
  const smallest = [...shipClasses].sort((a, b) => a.lengthM - b.lengthM)[0];
  return (
    <div className="design-section design-focus">
      <div className="design-section-title">{focus.title}</div>
      <dl className="design-totals">
        <dt>Panjang</dt>
        <dd>{meters(lengthOf(focus.shape))}</dd>
        <dt>Lebar</dt>
        <dd>{meters(focus.shape.widthM)}</dd>
        <dt>Sudut</dt>
        <dd>{lineDegrees(shape.rotation)}</dd>
        {focus.shape.type === 'road' && (
          <>
            <dt>Arah</dt>
            <dd>{focus.shape.oneWay ? 'Satu arah' : 'Dua arah'}</dd>
          </>
        )}
        {focus.shape.type === 'road' && focus.shape.bend && (
          <>
            <dt>Jari-jari tikungan</dt>
            <dd>{meters(minCurveRadiusM(focus.shape))}</dd>
          </>
        )}
        {focus.cost !== 0 && (
          <>
            <dt>{focus.cost < 0 ? 'Pengembalian' : 'Biaya'}</dt>
            <dd>{formatMoney(Math.abs(focus.cost))}</dd>
          </>
        )}
        {quay && (
          <>
            <dt>Kedalaman di depan</dt>
            <dd>
              {quay.minDepthM === quay.maxDepthM
                ? meters(quay.minDepthM)
                : `${meters(quay.minDepthM)} – ${meters(quay.maxDepthM)}`}
            </dd>
          </>
        )}
        {yard && (
          <>
            <dt>Row</dt>
            <dd>{count(yard.layout.rows)}</dd>
            <dt>Lajur slot</dt>
            <dd>{count(yard.layout.lanes)}</dd>
            <dt>Slot</dt>
            <dd>{count(yard.layout.slots)}</dd>
            <dt>Kapasitas ({tiers} tier)</dt>
            <dd>{count(yard.layout.capacityTeu)} TEU</dd>
          </>
        )}
      </dl>
      {yard && (
        <div className="design-options">
          <span>Peruntukan:</span>
          <strong>{flowLabel(yard.use)}</strong>
          <span className="design-hint">(ubah di tampilan 3D: klik container yard)</span>
        </div>
      )}
      {quay && (
        <div>
          Kapal terbesar:{' '}
          {quay.largest ? <strong>{shipText(quay.largest)}</strong> : 'belum ada yang bisa sandar.'}
          {!quay.largest && smallest && berth && (
            <div className="design-hint">
              {smallest.name} butuh sisi depan {meters(smallest.lengthM + berth.safetyLengthM)}{' '}
              {berth.checkDepth
                ? `dengan kedalaman paling sedikit ${meters(smallest.draftM + berth.depthMarginM)}.`
                : 'yang menghadap air.'}
            </div>
          )}
        </div>
      )}
      {focus.problem && <div className="design-problem">{focus.problem}</div>}
      {focus.pathProblem && <div className="design-warning">{focus.pathProblem}</div>}
      {canDemolish && (
        <button type="button" onClick={demolishSelected}>
          Bongkar
        </button>
      )}
    </div>
  );
}
