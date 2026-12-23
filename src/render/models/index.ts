// Every model of src/render/models/, for the asset gallery (?gallery,
// render/gallery.ts). A new model file adds its entries here, with the
// data it is built from added to ModelSpecs (src/gallery.ts reads it from
// src/data/, which render/ may not import).
import * as THREE from 'three';
import { chassisSlotOffsetM } from '../../shared/chassis';
import type {
  ContainerSize,
  ContainerSpec,
  EquipmentItem,
  GateTruckRules,
  ShipClass,
  RulesData,
  ShippingLine,
  StructureModelsData,
  TruckModelSpec,
  YardRules,
} from '../../shared/types';
import { rtgSpanM } from '../../shared/yardMachines';
import { CONTAINER_FALLBACK, NO_TINT, TRUCK } from '../palette';
import type { ModelLods } from './build';
import { buildContainerModel } from './container';
import { buildFeederShipModel, feederHeightM, hasShipModel } from './feederShip';
import { buildHmcModel, hasHmcModel, hmcHeightM, poseHmc, type HmcItem } from './hmc';
import {
  buildReachStackerModel,
  hasReachStackerModel,
  poseReachStacker,
  reachStackerHeightM,
  type ReachStackerItem,
} from './reachStacker';
import { buildRtgModel, hasRtgModel, poseRtg, type RtgItem } from './rtg';
import { buildGateModel } from './gate';
import { buildTruckPoolModel } from './truckPool';
import { buildQuayModel, buildTrestleModel } from './quay';
import { buildRoadModel } from './road';
import { buildDetailModels, type StructureModel } from './structureDetails';
import { STRUCTURE_LEVELS } from './structureLevels';
import { buildYardBlockModel } from './yardBlock';
import { yardShapeSize, yardSizeText } from '../../shared/yard';
import { buildTruckModel, setWheelTurn } from './truck';
import { buildTugboatModel, hasTugModel, tugHeightM, type TugItem } from './tugboat';

/** The data the models are built from. */
export interface ModelSpecs {
  container: ContainerSpec; // containers.json
  lines: ShippingLine[]; // shipping-lines.json: container colors
  ships: ShipClass[]; // ships.json classes: those with a model spec get a model
  equipment: EquipmentItem[]; // equipment.json: the items with a model spec get a model
  gateTrucks: GateTruckRules; // rules.json: the cargo owners' truck model
  yard: YardRules; // rules.json: where the truck stands in a block (an RTG's span)
  gate: RulesData['gate']; // rules.json: the gate's fixed size
  truckPool: RulesData['truckPool']; // rules.json: the pool's lanes and slots
  truckLengthM: number; // the longest terminal truck: a pool slot's length
  structureModels: StructureModelsData; // structure-models.json: details of the structures
}

/**
 * A built structure in the gallery, as large as given: its land level at
 * the grid (y = 0), its instanced details as one part (each detail model
 * where the game puts it).
 */
function structureEntry(
  name: string,
  model: StructureModel,
  sizeM: { length: number; width: number },
  details: ReturnType<typeof buildDetailModels>,
): GalleryEntry {
  const land = STRUCTURE_LEVELS.landY;
  model.lod0.translate(0, -land, 0);
  model.lod1.translate(0, -land, 0);
  model.lod0.computeBoundingBox();
  model.lod1.computeBoundingBox();
  const material = new THREE.MeshLambertMaterial({ color: NO_TINT, vertexColors: true });
  const near = new THREE.Group();
  const far = new THREE.Group();
  for (const d of model.details) {
    for (const [group, geometry] of [
      [near, details[d.kind].lod0],
      [far, details[d.kind].lod1],
    ] as const) {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(d.x, d.y - land, d.z);
      m.rotation.y = d.yaw;
      m.scale.y = d.scaleY;
      group.add(m);
    }
  }
  near.name = 'lod0';
  far.name = 'lod1';
  const part = new THREE.Group();
  part.name = 'details';
  part.add(near, far);
  const top = model.lod0.boundingBox!.max.y;
  return {
    name,
    sizeM: { ...sizeM, height: top },
    lods: { lod0: model.lod0, lod1: model.lod1, parts: { details: part } },
    copies: [{ color: NO_TINT }],
    showParts: true,
  };
}

/** One model in the gallery, drawn once or a few times side by side. */
export interface GalleryEntry {
  name: string;
  sizeM: { length: number; width: number; height: number };
  lods: ModelLods;
  /** Copies side by side (across, along z): instance color and height scale. */
  copies: { color: string | number; scaleY?: number }[];
  /** Draw the model's parts (in their own place) with it; false shows it without them. */
  showParts?: boolean;
  /** Moves the parts (a copy's, by name) at timeS seconds since the gallery opened. */
  animate?: (parts: Record<string, THREE.Object3D | undefined>, timeS: number) => void;
}

/**
 * A truck in the gallery: the paint in the copies' colors, the other
 * pieces and the wheels as parts, and the containers of `loads` on the
 * chassis where the game puts them (shared/chassis.ts). The wheels roll
 * and the front ones steer, slowly.
 */
function truckEntry(
  name: string,
  spec: TruckModelSpec,
  deckM: number,
  colors: readonly number[],
  loads: ContainerSize[],
  containers: Record<ContainerSize, ModelLods>,
  containerSpec: ContainerSpec,
  lineColor: string | number,
): GalleryEntry {
  const lods = buildTruckModel(spec, deckM);
  const l = lods.layout;
  if (loads.length > 0) {
    const material = new THREE.MeshLambertMaterial({ color: lineColor, vertexColors: true });
    const near = new THREE.Group();
    const far = new THREE.Group();
    loads.forEach((size, i) => {
      for (const [group, geometry] of [
        [near, containers[size].lod0],
        [far, containers[size].lod1],
      ] as const) {
        const m = new THREE.Mesh(geometry, material);
        // Two 20 ft: fore and aft, as the sim puts them; one container in the middle.
        const slot = loads.length === 2 ? (i === 0 ? 'fore' : 'aft') : undefined;
        m.position.set(l.load + chassisSlotOffsetM(slot), deckM, 0);
        group.add(m);
      }
    });
    near.name = 'lod0';
    far.name = 'lod1';
    const load = new THREE.Group();
    load.name = 'load';
    load.add(near, far);
    lods.parts!.load = load;
  }
  return {
    name,
    sizeM: {
      length: l.lengthM,
      width: l.widthM,
      height: Math.max(l.heightM, loads.length > 0 ? deckM + containerSpec.heightM : 0),
    },
    lods,
    copies: colors.map((color) => ({ color })),
    showParts: true,
    animate: (parts, t) => {
      parts.wheels?.traverse((o) => {
        if (o.name !== 'wheel') return;
        const steer = o.userData.steer ? 0.5 * Math.sin(t * 0.6) : 0;
        setWheelTurn(o, steer, -(t * 2) / (o.userData.radius as number)); // 2 m/s
      });
    },
  };
}

/** An HMC, with a slow demo: slew round, luff in and out, the hook down and up, 20 ft and 40 ft. */
function hmcEntry(item: HmcItem): GalleryEntry {
  const lods = buildHmcModel(item);
  const outreach = item.specs.outreachM ?? 0;
  return {
    name: `${item.brand} ${item.model} (${item.id})`,
    sizeM: {
      length: item.footprint.lengthM,
      width: item.footprint.widthM,
      height: hmcHeightM(item),
    },
    lods,
    copies: [{ color: NO_TINT }],
    showParts: true,
    animate: (parts, t) => {
      const k = (Math.sin(t * 0.5) + 1) / 2;
      poseHmc(parts, item, {
        slew: t * 0.15,
        radius: outreach * (0.25 + 0.7 * k),
        hookY: 4 + 18 * ((Math.cos(t * 0.8) + 1) / 2),
        yaw: Math.PI / 2,
        size: Math.floor(t / 10) % 2 === 0 ? 40 : 20,
      });
    },
  };
}

/** An RTG spanM wide (leg to leg), with a slow demo: the trolley across, the spreader down and up. */
function rtgEntry(item: RtgItem, spanM: number, suffix = ''): GalleryEntry {
  const lods = buildRtgModel(item, spanM);
  const l = lods.layout;
  const reach = l.spanM / 2 - item.rtgModel.leg.widthM - 1.5;
  return {
    name: `${item.brand} ${item.model} (${item.id})${suffix}`,
    sizeM: { length: l.lengthM, width: 2 * Math.max(-l.minZ, l.maxZ), height: l.heightM },
    lods,
    copies: [{ color: NO_TINT }],
    showParts: true,
    animate: (parts, t) => {
      poseRtg(parts, item, l, {
        trolleyZ: reach * Math.sin(t * 0.3),
        hookY: 1 + (item.rtgModel.liftHeightM - 1) * ((Math.cos(t * 0.7) + 1) / 2),
        yaw: 0,
        size: Math.floor(t / 10) % 2 === 0 ? 40 : 20,
      });
    },
  };
}

/** A reach stacker, with a slow demo: the boom out and in, the spreader down and up (across). */
function reachStackerEntry(item: ReachStackerItem, c: ContainerSpec): GalleryEntry {
  const m = item.reachStackerModel;
  const far = m.boom.maxExtensionM; // how far past its front the demo reaches
  return {
    name: `${item.brand} ${item.model} (${item.id})`,
    sizeM: {
      length: 2 * (m.frontM + far + c.widthM),
      width: c.lengthM[40],
      height: reachStackerHeightM(item),
    },
    lods: buildReachStackerModel(item),
    copies: [{ color: NO_TINT }],
    showParts: true,
    animate: (parts, t) => {
      const k = (Math.sin(t * 0.4) + 1) / 2;
      poseReachStacker(parts, item, {
        reach: m.frontM + 1.5 + far * k,
        hookY: 0.6 + 12 * ((Math.cos(t * 0.55) + 1) / 2),
        yaw: Math.PI / 2,
        size: Math.floor(t / 10) % 2 === 0 ? 40 : 20,
      });
    },
  };
}

function tugEntry(item: TugItem): GalleryEntry {
  return {
    name: `${item.brand} ${item.model} (${item.id})`,
    sizeM: {
      length: item.footprint.lengthM,
      width: item.footprint.widthM,
      height: tugHeightM(item),
    },
    lods: buildTugboatModel(item),
    copies: [{ color: NO_TINT }],
  };
}

/**
 * One item of the equipment catalog as a model, for the equipment screen's
 * viewer (render/equipmentViewer.ts): null for an item without a model
 * spec. An RTG is drawn as wide as its footprint.
 */
export function equipmentEntry(item: EquipmentItem, c: ContainerSpec): GalleryEntry | null {
  if (hasHmcModel(item)) return hmcEntry(item);
  if (hasRtgModel(item)) return rtgEntry(item, item.footprint.widthM);
  if (hasReachStackerModel(item)) return reachStackerEntry(item, c);
  if (hasTugModel(item)) return tugEntry(item);
  if (item.kind === 'terminalTruck' && item.truckModel) {
    const boxes = { 20: buildContainerModel(c, 20), 40: buildContainerModel(c, 40) };
    const deck = item.specs.deckHeightM ?? 0;
    return truckEntry(
      `${item.brand} ${item.model}`,
      item.truckModel,
      deck,
      [TRUCK.terminal],
      [],
      boxes,
      c,
      CONTAINER_FALLBACK,
    );
  }
  return null;
}

export function galleryEntries(specs: ModelSpecs): GalleryEntry[] {
  const c = specs.container;
  const c20 = buildContainerModel(c, 20);
  const c40 = buildContainerModel(c, 40);
  const color = specs.lines[0]?.color ?? CONTAINER_FALLBACK;
  const boxes = { 20: c20, 40: c40 };
  const trucks: GalleryEntry[] = [];
  const terminal = specs.equipment.find((i) => i.kind === 'terminalTruck' && i.truckModel);
  if (terminal?.truckModel) {
    const name = `${terminal.brand} ${terminal.model} (${terminal.id})`;
    const deck = terminal.specs.deckHeightM ?? 0;
    const entry = (label: string, loads: ContainerSize[]) =>
      truckEntry(label, terminal.truckModel!, deck, [TRUCK.terminal], loads, boxes, c, color);
    trucks.push(
      entry(name, []),
      entry(`${name}: 1 × 40 ft`, [40]),
      entry(`${name}: 2 × 20 ft`, [20, 20]),
    );
  }
  const g = specs.gateTrucks;
  const external = (label: string, colors: readonly number[], loads: ContainerSize[]) =>
    truckEntry(label, g.truckModel, g.deckHeightM, colors, loads, boxes, c, color);
  trucks.push(
    external(`Truk eksternal: ${TRUCK.external.length} warna`, TRUCK.external, []),
    external('Truk eksternal: 1 × 40 ft', [TRUCK.external[1]], [40]),
    external('Truk eksternal: 2 × 20 ft', [TRUCK.external[0]], [20, 20]),
  );
  const ships = specs.ships.filter(hasShipModel).flatMap((cls): GalleryEntry[] => {
    const lods = buildFeederShipModel(cls);
    const sizeM = { length: cls.lengthM, width: cls.beamM, height: feederHeightM(cls) };
    return [
      {
        name: `${cls.name} (${cls.id})`,
        sizeM,
        lods,
        copies: [{ color: NO_TINT }],
        showParts: true,
      },
      { name: `${cls.name}: palka terbuka`, sizeM, lods, copies: [{ color: NO_TINT }] },
    ];
  });
  const cranes = specs.equipment.filter(hasHmcModel).map(hmcEntry);
  const rtgs = specs.equipment.filter(hasRtgModel).map((item) => {
    // As wide as a block of its spanRows rows needs (over the truck and the rows).
    const rows = item.specs.spanRows ?? specs.yard.minRows;
    return rtgEntry(
      item,
      rtgSpanM(rows, specs.yard, item.rtgModel),
      `: ${rows} baris + 1 jalur truk`,
    );
  });
  const stackers = specs.equipment
    .filter(hasReachStackerModel)
    .map((item) => reachStackerEntry(item, c));
  // The structures, at sizes a player might draw.
  const sm = specs.structureModels;
  const lv = STRUCTURE_LEVELS;
  const details = buildDetailModels(sm);
  const yardRules = { ...specs.yard };
  const rtgModel = specs.equipment.find(hasRtgModel)?.rtgModel ?? null;
  const yardEntry = (slots: number, rows: number, use: 'import' | 'export') => {
    const size = yardShapeSize(slots, rows, yardRules);
    return structureEntry(
      `Container yard ${use === 'import' ? 'impor' : 'ekspor'} ${yardSizeText(slots, rows)}`,
      buildYardBlockModel({ ...size, use }, yardRules, sm, lv, rtgModel, 1),
      { length: size.lengthM, width: size.widthM },
      details,
    );
  };
  const structures: GalleryEntry[] = [
    structureEntry(
      'Dermaga 200 × 60 m',
      buildQuayModel({ lengthM: 200, widthM: 60 }, 1, sm, lv),
      { length: 200, width: 60 },
      details,
    ),
    structureEntry(
      'Trestle 120 × 14 m',
      buildTrestleModel({ lengthM: 120, widthM: 14 }, sm, lv),
      { length: 120, width: 14 },
      details,
    ),
    yardEntry(10, 6, 'import'),
    yardEntry(5, 10, 'export'),
    structureEntry(
      `Gate ${specs.gate.lengthM} × ${specs.gate.widthM} m`,
      buildGateModel(specs.gate, sm, lv),
      { length: specs.gate.lengthM, width: specs.gate.widthM },
      details,
    ),
    structureEntry(
      'Pool truk 60 × 25 m',
      buildTruckPoolModel({ lengthM: 60, widthM: 25 }, specs.truckPool, specs.truckLengthM, lv),
      { length: 60, width: 25 },
      details,
    ),
    structureEntry(
      'Jalan dua arah 60 × 10 m',
      buildRoadModel(
        {
          type: 'road',
          center: { x: 0, z: 0 },
          rotation: 0,
          lengthM: 60,
          widthM: 10,
          oneWay: false,
        },
        [],
        sm,
        lv,
      ),
      { length: 60, width: 10 },
      details,
    ),
    structureEntry(
      'Jalan 4 lajur 60 × 16 m',
      buildRoadModel(
        {
          type: 'road',
          center: { x: 0, z: 0 },
          rotation: 0,
          lengthM: 60,
          widthM: 16,
          oneWay: false,
          lanes: 2,
        },
        [],
        sm,
        lv,
      ),
      { length: 60, width: 16 },
      details,
    ),
    structureEntry(
      'Jalan satu arah melengkung',
      buildRoadModel(
        {
          type: 'road',
          center: { x: 0, z: 0 },
          rotation: 0,
          lengthM: 60,
          widthM: 8,
          oneWay: true,
          bend: { x: 0, z: -24 },
        },
        [],
        sm,
        lv,
      ),
      { length: 60, width: 30 },
      details,
    ),
  ];
  const tugs = specs.equipment.filter(hasTugModel).map(tugEntry);
  return [
    ...trucks,
    ...cranes,
    ...rtgs,
    ...stackers,
    ...tugs,
    ...ships,
    ...structures,
    {
      name: 'Container 20 ft',
      sizeM: { length: c.lengthM[20], width: c.widthM, height: c.heightM },
      lods: c20,
      copies: [{ color }],
    },
    {
      name: 'Container 40 ft',
      sizeM: { length: c.lengthM[40], width: c.widthM, height: c.heightM },
      lods: c40,
      copies: [{ color }],
    },
    {
      name: 'Container 40 ft high cube',
      sizeM: { length: c.lengthM[40], width: c.widthM, height: c.highCubeHeightM },
      lods: c40, // the same model, taller (as in the game)
      copies: [{ color, scaleY: c.highCubeHeightM / c.heightM }],
    },
    {
      name: `Warna ${specs.lines.length} lini (20 ft)`,
      sizeM: { length: c.lengthM[20], width: c.widthM, height: c.heightM },
      lods: c20,
      copies: specs.lines.map((l) => ({ color: l.color })),
    },
  ];
}
