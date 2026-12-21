// Every model of src/render/models/, for the asset gallery (?gallery,
// render/gallery.ts). A new model file adds its entries here, with the
// data it is built from added to ModelSpecs (src/gallery.ts reads it from
// src/data/, which render/ may not import).
import type * as THREE from 'three';
import type { ContainerSpec, EquipmentItem, ShipClass, ShippingLine } from '../../shared/types';
import { CONTAINER_FALLBACK, NO_TINT } from '../palette';
import type { ModelLods } from './build';
import { buildContainerModel } from './container';
import { buildFeederShipModel, feederHeightM, hasShipModel } from './feederShip';
import { buildHmcModel, hasHmcModel, hmcHeightM, poseHmc } from './hmc';

/** The data the models are built from. */
export interface ModelSpecs {
  container: ContainerSpec; // containers.json
  lines: ShippingLine[]; // shipping-lines.json: container colors
  ships: ShipClass[]; // ships.json classes: those with a model spec get a model
  equipment: EquipmentItem[]; // equipment.json: the items with a model spec get a model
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

export function galleryEntries(specs: ModelSpecs): GalleryEntry[] {
  const c = specs.container;
  const c20 = buildContainerModel(c, 20);
  const c40 = buildContainerModel(c, 40);
  const color = specs.lines[0]?.color ?? CONTAINER_FALLBACK;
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
  const cranes = specs.equipment.filter(hasHmcModel).map((item): GalleryEntry => {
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
      // A slow demo: slew round, luff in and out, the hook down and up, 20 ft and 40 ft.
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
  });
  return [
    ...cranes,
    ...ships,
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
