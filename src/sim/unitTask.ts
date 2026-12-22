// What a unit at its post is doing now, or waiting for, in words (the unit
// panel, UnitView.task): "Menunggu tugas", "Menunggu HMC 2", "Menunggu
// diangkat di CY 1". For an HMC, an RTG or reach stacker, and a terminal
// truck that is idle or working at its post; null for anything else (on its
// way, broken, a tugboat: the panel's status says it then).
// Read from the jobs (systems/jobs.ts) and the cranes' covers (sim/hatches.ts).
// No state of its own, nothing saved, no random numbers.
import type { Job, JobStage, Unit } from '../shared/types';
import { hatchOfCrane } from './hatches';
import { keptDischarge, loadsOf } from './systems/cranes';
import { cranesStopped } from './systems/weather';
import { poolAt, usablePools } from './truckPools';
import type { World } from './world';

/** The order of a job's stages for a terminal truck: the earliest one leads. */
const TRUCK_STAGES: Record<'discharge' | 'load', JobStage[]> = {
  discharge: ['quay', 'toYard', 'yard'],
  load: ['toBlock', 'yard', 'quay'],
};

function unitName(w: World, id: number | undefined, fallback: string): string {
  return w.units.find((u) => u.id === id)?.name ?? fallback;
}

function shipName(w: World, id: number | undefined): string {
  return w.ships.find((s) => s.id === id)?.name ?? 'kapal';
}

function blockName(w: World, id: number | undefined): string {
  return w.structures.find((s) => s.id === id)?.name ?? 'container yard';
}

/** The yard block of a job: where its container goes (discharge) or stands (load). */
function blockOf(w: World, j: Job): number | undefined {
  if (j.to) return j.to.blockId;
  const c = w.containers.get(j.containerId);
  return c?.loc.at === 'yard' ? c.loc.blockId : undefined;
}

/** An idle truck: on its way home to a truck pool, parked there, or waiting where it is. */
function homeTask(w: World, u: Unit): string {
  const onRoad = w.vehicles.some((v) => v.id === u.id);
  const pool = u.parkAt ? poolAt(w, u.parkAt) : onRoad ? undefined : poolAt(w, u.pos);
  if (pool) return u.parkAt ? `Pulang ke ${pool.name}` : `Parkir di ${pool.name}, menunggu tugas`;
  if (onRoad && usablePools(w).length > 0) return 'Pulang ke pool truk';
  return 'Menunggu tugas';
}

function truckTask(w: World, u: Unit): string {
  const jobs = (u.truckJobs ?? []).flatMap((id) => w.jobs.filter((j) => j.id === id));
  const mine = jobs.filter((j) => j.kind === 'discharge' || j.kind === 'load');
  if (mine.length === 0) return homeTask(w, u);
  const kind = mine[0]!.kind as 'discharge' | 'load';
  const order = TRUCK_STAGES[kind];
  const rank = (j: Job) => {
    const i = order.indexOf(j.stage);
    return i < 0 ? order.length : i;
  };
  const lead = [...mine].sort((a, b) => rank(a) - rank(b))[0]!;
  const crane = unitName(w, lead.craneId, 'HMC');
  const block = blockName(
    w,
    mine.map((j) => blockOf(w, j)).find((id) => id !== undefined),
  );
  if (kind === 'discharge') {
    if (lead.stage === 'quay') return lead.truckParked ? `Menunggu ${crane}` : `Menuju ${crane}`;
    if (lead.stage === 'toYard') return `Membawa container impor ke ${block}`;
    return `Menunggu diangkat di ${block}`;
  }
  if (lead.stage === 'toBlock') return `Menuju ${block} untuk mengambil container ekspor`;
  if (lead.stage === 'yard') return `Menunggu dimuati di ${block}`;
  return lead.truckParked ? `Menunggu ${crane}` : `Membawa container ekspor ke ${crane}`;
}

function craneTask(w: World, u: Unit): string {
  const job = u.jobId === undefined ? undefined : w.jobs.find((j) => j.id === u.jobId);
  if (job) {
    const truck = unitName(w, job.truckId, 'truk terminal');
    const ship = shipName(w, job.shipId);
    // The truck under it is not there yet: the crane waits for it.
    const onTruck = w.containers.get(job.containerId)?.loc.at === 'unit';
    if (job.kind === 'discharge') {
      return job.truckParked || onTruck ? `Membongkar ${ship}` : `Menunggu ${truck}`;
    }
    return job.truckParked ? `Memuat ke ${ship}` : `Menunggu ${truck}`;
  }
  const hatch = hatchOfCrane(w, u);
  if (hatch) return `Memindah tutup palka ${hatch.ship.name}`;
  const kept = keptDischarge(w, u);
  if (kept) return `Membongkar ${shipName(w, kept.shipId)}`;
  const loads = loadsOf(w, u);
  if (loads.length > 0) {
    return `Menunggu ${unitName(w, loads[0]!.truckId, 'truk terminal')} membawa container ekspor`;
  }
  if (cranesStopped(w)) return 'Berhenti: angin terlalu kencang';
  return 'Menunggu tugas';
}

function yardTask(w: World, u: Unit): string {
  const job = u.jobId === undefined ? undefined : w.jobs.find((j) => j.id === u.jobId);
  if (!job) return 'Menunggu tugas';
  if (job.kind === 'discharge' || job.kind === 'receive') {
    return 'Menurunkan container dari truk ke tumpukan';
  }
  if (job.rehandleTo) return 'Memindahkan container yang menumpuk di atasnya';
  if (job.kind === 'load') {
    return `Menaikkan container ekspor ke ${unitName(w, job.truckId, 'truk terminal')}`;
  }
  return 'Menaikkan container ke truk pemilik barang';
}

/** What the unit is doing or waiting for at its post, or null (see the top). */
export function unitTask(w: World, u: Unit): string | null {
  if (!u.post || (u.state !== 'idle' && u.state !== 'working')) return null;
  switch (u.kind) {
    case 'terminalTruck':
      return truckTask(w, u);
    case 'hmc':
      return craneTask(w, u);
    case 'rtg':
    case 'reachStacker':
      return yardTask(w, u);
    default:
      return null;
  }
}
