// Asset gallery entry (?gallery, dev server only, see main.tsx): every
// model of src/render/models/ on a 1 m grid (render/gallery.ts). It reads
// the model data from src/data/ here, because render/ may not import it;
// in the game the same data comes from the sim in the full state.
import containersJson from './data/containers.json';
import equipmentJson from './data/equipment.json';
import rulesJson from './data/rules.json';
import linesJson from './data/shipping-lines.json';
import shipsJson from './data/ships.json';
import structureModelsJson from './data/structure-models.json';
import { createGallery } from './render/gallery';
import { galleryEntries } from './render/models';
import type {
  ContainerSpec,
  EquipmentData,
  RulesData,
  ShippingLinesData,
  ShipsData,
  StructureModelsData,
} from './shared/types';
import './ui/theme.css';

const container: ContainerSpec = containersJson;
const lines: ShippingLinesData = linesJson;
const ships: ShipsData = shipsJson;
const equipment = equipmentJson as EquipmentData;
const rules: RulesData = rulesJson;
const structureModels: StructureModelsData = structureModelsJson;

const scene = document.getElementById('scene');
const root = document.getElementById('root');
if (!scene || !root) throw new Error('#scene atau #root tidak ada di index.html');
document.title = 'Galeri aset · Port Sim';
createGallery(
  scene,
  root,
  galleryEntries({
    container,
    lines: lines.lines,
    ships: ships.classes,
    equipment: equipment.items,
    gateTrucks: rules.gateTrucks,
    yard: rules.yard,
    gate: rules.gate,
    structureModels,
  }),
);
