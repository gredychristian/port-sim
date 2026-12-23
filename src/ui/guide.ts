// First steps for a new player (Task 29, GDD 10.5.2: build the first
// terminal and serve the first ship in 10 minutes without help). The steps
// tick themselves off from what the sim sends: no extra state in the sim
// or in the save file. ui/hud/GuidePanel.tsx shows them.
import type { ContractsView, FleetView, PathWarning, ShipView } from '../shared/protocol';
import type { EquipmentItem, EquipmentKind, Structure } from '../shared/types';

export type GuideStepId = 'build' | 'roads' | 'buy' | 'assign' | 'contract' | 'tug' | 'serve';

export interface GuideStep {
  id: GuideStepId;
  title: string;
  hint: string; // what to do, shown for the current step
  done: boolean;
}

/** What the steps are read from: the same fields the store keeps. */
export interface GuideInput {
  structures: Structure[];
  pathWarnings: PathWarning[];
  equipment: EquipmentItem[];
  fleet: FleetView;
  contracts: ContractsView;
  ships: ShipView[];
}

const YARD_KINDS: EquipmentKind[] = ['rtg', 'reachStacker'];

export function guideSteps(s: GuideInput): GuideStep[] {
  const kindOf = new Map(s.equipment.map((e) => [e.id, e.kind]));
  const built = (type: Structure['type']) => s.structures.some((x) => x.type === type);
  const yardUse = (use: 'import' | 'export') =>
    s.structures.some((x) => x.type === 'yardBlock' && x.use === use);
  // Bought: on its way (an order) or here (a unit).
  const owned = (kinds: EquipmentKind[]) =>
    s.fleet.units.some((u) => kinds.includes(kindOf.get(u.equipmentId)!)) ||
    s.fleet.orders.some((o) => kinds.includes(kindOf.get(o.equipmentId)!));
  const posted = (kinds: EquipmentKind[], at: 'quay' | 'yard' | 'pool') =>
    s.fleet.units.some((u) => kinds.includes(kindOf.get(u.equipmentId)!) && u.post?.at === at);
  const served = s.contracts.history.some((r) => r.outcome !== 'missed');
  const contracted = s.contracts.active.length > 0 || s.contracts.history.length > 0;
  const towed =
    served || s.ships.some((x) => x.tugComing || x.state === 'towing' || x.state === 'berthed');

  return [
    {
      id: 'build',
      title: 'Bangun dermaga dan container yard',
      hint: 'Tekan B untuk mode desain. Gambar dermaga di garis pantai, sisi depan menghadap laut (panel desain menulis kapal terbesar yang bisa sandar). Lalu dua container yard di darat: impor dan ekspor. Tekan Setujui. Contoh ukuran yang pasti cukup: dermaga 340 x 60 m (muat satu feeder dan satu kapal pengirim alat sekaligus) dan container yard 15 slot × 6 baris + 1 jalur truk (cocok untuk RTG 6+1 dan reach stacker).',
      done: built('quay') && yardUse('import') && yardUse('export'),
    },
    {
      id: 'roads',
      title: 'Sambungkan jalan dan gate',
      hint: 'Di mode desain, taruh gate lalu gambar jalan dari jalan kota ke gate dan dari gate ke dermaga. Jalan lebar 10 m sudah cukup. Tiap container yard butuh jalan satu arah: satu masuk ke CY dan satu keluar (atau satu jalan satu arah di sepanjang sisinya). Truk masuk di ujung CY yang terdekat ke jalan masuk. Tempat yang belum tersambung diberi tanda segitiga.',
      done: built('gate') && built('road') && s.pathWarnings.length === 0,
    },
    {
      id: 'buy',
      title: 'Beli alat',
      hint: 'Buka layar Alat. Contoh yang cukup untuk kapal pertama: 1 HMC, 2 alat yard (reach stacker atau RTG, satu per container yard), 4 truk internal, dan 1 tugboat. Alat dikirim dulu, dan HMC yang paling lama datang. Sambil menunggu, pakai kecepatan 1200x (tombol 4).',
      done: owned(['hmc']) && owned(YARD_KINDS) && owned(['terminalTruck']) && owned(['tug']),
    },
    {
      id: 'assign',
      title: 'Tugaskan alat',
      hint: 'Setelah alat tiba, klik alat itu (atau barisnya di layar Alat): HMC ke dermaga, alat yard ke container yard, truk ke pool. Bangun Pool truk (mode desain, Darat) agar truk yang menganggur pulang dan parkir rapi. Tugboat menunggu di pangkalan.',
      done:
        posted(['hmc'], 'quay') && posted(YARD_KINDS, 'yard') && posted(['terminalTruck'], 'pool'),
    },
    {
      id: 'contract',
      title: 'Terima kontrak',
      hint: 'Buka layar Kontrak dan terima satu tawaran. Kapalnya baru datang belakangan (jadwalnya ada di tawaran), jadi boleh diterima sambil menunggu alat.',
      done: contracted,
    },
    {
      id: 'tug',
      title: 'Kapal dijemput tugboat',
      hint: 'Saat kapal tiba di anchorage (ikon jangkar di bar atas), tugboat yang bebas menjemputnya sendiri ke dermaga yang cocok. Bila belum dijemput, klik kapalnya untuk melihat alasannya. Kapal pergi bila menunggu terlalu lama: sisa waktunya ada di tooltip ikon jangkar.',
      done: towed,
    },
    {
      id: 'serve',
      title: 'Layani kapal pertama',
      hint: 'Bongkar muat berjalan sendiri. Setelah selesai, tugboat mengantar kapal keluar dan kontrak dibayar.',
      done: served,
    },
  ];
}

/** The first step not done yet; null when all are done. */
export function currentStep(steps: GuideStep[]): GuideStep | null {
  return steps.find((x) => !x.done) ?? null;
}
