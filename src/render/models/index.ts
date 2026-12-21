// Every model of src/render/models/, for the asset gallery (?gallery,
// render/gallery.ts). A new model file adds its entries here, with the
// data it is built from added to ModelSpecs (src/gallery.ts reads it from
// src/data/, which render/ may not import).
import type { ContainerSpec, ShippingLine } from '../../shared/types';
import { CONTAINER_FALLBACK } from '../palette';
import type { ModelLods } from './build';
import { buildContainerModel } from './container';

/** The data the models are built from. */
export interface ModelSpecs {
  container: ContainerSpec; // containers.json
  lines: ShippingLine[]; // shipping-lines.json: container colors
}

/** One model in the gallery, drawn once or a few times side by side. */
export interface GalleryEntry {
  name: string;
  sizeM: { length: number; width: number; height: number };
  lods: ModelLods;
  /** Copies side by side (across, along z): instance color and height scale. */
  copies: { color: string | number; scaleY?: number }[];
}

export function galleryEntries(specs: ModelSpecs): GalleryEntry[] {
  const c = specs.container;
  const c20 = buildContainerModel(c, 20);
  const c40 = buildContainerModel(c, 40);
  const color = specs.lines[0]?.color ?? CONTAINER_FALLBACK;
  return [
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
