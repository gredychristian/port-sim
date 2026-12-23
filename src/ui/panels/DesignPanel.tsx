// Plan panel of the design mode (GDD 4.5), on the left; the tools are in
// the bottom bar (DesignToolbar.tsx). Here: what to click next, the tool's options (angle
// snap, use of new yard blocks, road width, direction, straight or curved,
// gate angle), the
// numbers of the object being drawn or selected (size, angle,
// largest ship, yard slots), the plan's objects, places no road reaches
// after the plan (warnings), total cost against the money, and Setujui /
// Batal / Hapus objek.
import { useState } from 'react';
import { LEGACY_YARD_RESIZE, resizeCost, shapeCost, type PlanItem } from '../../shared/plan';
import { YARD_SLOT_LENGTH_M } from '../../shared/geometry';
import { yardLayout, yardSizeText } from '../../shared/yard';
import { yardFitText } from '../../shared/yardFit';
import { minCurveRadiusM, roadLengthM } from '../../shared/road';
import type {
  BerthRules,
  BuildCosts,
  RectShape,
  ShipClass,
  Structure,
  StructureShape,
  Vec2,
  YardBlockShape,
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
  setRoadCurve,
  setRoadFourLane,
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

/** What to do next, by tool and by how many points are already clicked. */
function hintFor(tool: PlanTool, clicked: number, curve: boolean, resizing: boolean): string {
  if (resizing) {
    return 'Gerakkan kursor untuk memindah sisi ini, lalu klik. Sisi menempel ke garis sisi lain di dekatnya (garis putus-putus); sisi container yard menempel per slot atau per baris. Klik kanan untuk batal.';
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
      'Klik titik awal sisi panjang container yard. Sisi pertama ini menjadi jalur truk. Impor atau ekspor diatur nanti di tampilan 3D.',
    truckPool:
      'Klik titik awal sisi panjang pool truk. Truk parkir berbaris menghadap arah garis ini (dari titik awal ke titik akhir) dan keluar di ujung akhirnya.',
  }[tool];
  const steps =
    tool === 'yardBlock'
      ? [
          start,
          'Klik titik akhir sisi itu: panjangnya menempel per slot (1 slot = 1 container 40 ft).',
          'Gerakkan kursor ke samping untuk jumlah baris container (6 sampai 10), lalu klik. Klik kanan untuk batal.',
        ]
      : [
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

/** The size of a shape for the player: a container yard in boxes (GDD 4.3.3), others in meters. */
function sizeText(s: StructureShape): string {
  if (s.type === 'yardBlock') {
    const { slots, rows } = yardSize(s);
    return yardSizeText(slots, rows);
  }
  return `${meters(lengthOf(s))} × ${meters(s.widthM)}`;
}

/** Slots and rows of a yard shape, whole (an old yard: those of its grid). */
function yardSize(s: YardBlockShape): { slots: number; rows: number } {
  const rules = useGameStore.getState().buildRules;
  if (!rules) return { slots: 0, rows: 0 };
  const layout = yardLayout(s, rules.yard);
  return { slots: layout.lanes, rows: layout.rows };
}

/** A built structure's name ("Dermaga 1"), or its id when it is gone. */
function nameOf(id: number, structures: readonly Structure[]): string {
  return structures.find((x) => x.id === id)?.name ?? `bangunan #${id}`;
}

function itemLabel(item: PlanItem, structures: readonly Structure[]): string {
  switch (item.action) {
    case 'build': {
      const s = item.shape;
      const extras = [
        s.type === 'yardBlock' ? flowLabel(s.use) : null,
        s.type === 'road' && s.bend ? 'lengkung' : null,
        s.type === 'road' && s.oneWay ? 'satu arah' : null,
        s.type === 'road' && s.lanes === 2 ? '4 lajur' : null,
      ].filter((x) => x !== null);
      const extra = extras.length > 0 ? ` (${extras.join(', ')})` : '';
      return `${shapeLabel(s)}${extra} ${sizeText(s)}`;
    }
    case 'demolish':
      return `Bongkar ${nameOf(item.structureId, structures)}`;
    case 'setYardUse':
      return `${nameOf(item.structureId, structures)} jadi ${flowLabel(item.use)}`;
    case 'resize':
      return `Ubah ukuran ${nameOf(item.structureId, structures)} jadi ${sizeText(
        structures.find((x) => x.id === item.structureId)?.type === 'yardBlock'
          ? { type: 'yardBlock', use: 'import', ...item.rect }
          : { type: 'quay', ...item.rect },
      )}`;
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

      <p className="design-hint">{hintFor(tool, clicked, curve, resizing)}</p>
      {(isDrawTool(tool) || tool === 'road') && <AngleOptions />}
      {tool === 'road' && <RoadOptions />}
      {tool === 'gate' && <GateOptions />}
      {guide?.length === 2 && (
        <GuideText a={guide[0]!} b={guide[1]!} road={tool === 'road'} yard={tool === 'yardBlock'} />
      )}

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
                {reason && <div className="text-danger">{reason}</div>}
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
            <dd className={money - cost < 0 ? 'text-danger' : undefined}>
              {formatMoney(money - cost)}
            </dd>
          </>
        )}
      </dl>

      {planIssues.map((i) => (
        <div key={i.reason} className="text-danger">
          {i.reason}
        </div>
      ))}
      {message && <div className="text-danger">Ditolak: {message}</div>}

      <div className="design-actions">
        <button
          type="button"
          className="primary"
          disabled={!canApprove}
          data-tutorial="approve"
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
function GuideText(props: { a: Vec2; b: Vec2; road: boolean; yard: boolean }) {
  const { a, b, road, yard } = props;
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  return (
    <p className="design-hint">
      {road ? 'Ke titik sudut' : 'Sisi pertama'}:{' '}
      {yard ? `${count(Math.round(len / YARD_SLOT_LENGTH_M))} slot (${meters(len)})` : meters(len)},
      sudut {lineDegrees(lineAngle(a, b))}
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
  const four = useGameStore((s) => s.roadLanes === 2);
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
        <button
          type="button"
          aria-pressed={!oneWay && !four}
          title="Satu lajur tiap arah"
          onClick={() => setRoadOneWay(false)}
        >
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
        <button
          type="button"
          aria-pressed={four}
          title={`Dua lajur tiap arah, marka ganda tegas di tengah. Paling sempit ${limits?.fourLaneMinWidthM ?? ''} m`}
          onClick={() => {
            setRoadFourLane();
            setText(String(useGameStore.getState().roadWidthM));
          }}
        >
          4 lajur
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
              return nameOf(tag.id, structures);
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
              <div className="text-warning">{pathProblemText(p.reason)}</div>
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
  const equipment = useGameStore((s) => s.equipment);
  const shape: RectShape = focus.shape;
  const smallest = [...shipClasses].sort((a, b) => a.lengthM - b.lengthM)[0];
  return (
    <div className="design-section design-focus">
      <div className="design-section-title">{focus.title}</div>
      <dl className="design-totals">
        {!yard && (
          <>
            <dt>Panjang</dt>
            <dd>{meters(lengthOf(focus.shape))}</dd>
            <dt>Lebar</dt>
            <dd>{meters(focus.shape.widthM)}</dd>
          </>
        )}
        <dt>Sudut</dt>
        <dd>{lineDegrees(shape.rotation)}</dd>
        {focus.shape.type === 'road' && (
          <>
            <dt>Arah</dt>
            <dd>
              {focus.shape.oneWay
                ? 'Satu arah'
                : focus.shape.lanes === 2
                  ? 'Dua arah, 4 lajur'
                  : 'Dua arah'}
            </dd>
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
        {yard && (
          <>
            <dt>Ukuran</dt>
            <dd>{yardSizeText(yard.layout.lanes, yard.layout.rows)}</dd>
            <dt>Slot</dt>
            <dd>{count(yard.layout.slots)}</dd>
            <dt>Kapasitas ({tiers} tier)</dt>
            <dd>{count(yard.layout.capacityTeu)} TEU</dd>
          </>
        )}
      </dl>
      {yard && !yard.legacy && (
        <div className="design-hint">
          Alat yang cocok: {yardFitText(yard.layout.rows, equipment)}
        </div>
      )}
      {yard?.legacy && <div className="design-hint">{LEGACY_YARD_RESIZE}</div>}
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
              {smallest.name} butuh sisi depan {meters(smallest.lengthM + berth.safetyLengthM)} yang
              menghadap air.
            </div>
          )}
        </div>
      )}
      {focus.problem && <div className="text-danger">{focus.problem}</div>}
      {focus.pathProblem && <div className="text-warning">{focus.pathProblem}</div>}
      {focus.seaProblem && <div className="text-warning">{focus.seaProblem}</div>}
      {canDemolish && (
        <button type="button" onClick={demolishSelected}>
          Bongkar
        </button>
      )}
    </div>
  );
}
