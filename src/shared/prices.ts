// Every price and tariff of the game, in one place (Task 20, GDD 5.1 and 5.2).
//
// The game currency is the Indonesian rupiah (Rp). Money in the code is a
// whole number of rupiah. The numbers are close to real prices in
// Indonesia, but not exact. They are placeholders: balanced after playtest.
//
// Used by the sim (paying, earning) and by the UI (prices in the design
// mode and the equipment screen), so this file must not import Three.js,
// React, or touch the DOM.
import type { BuildCosts, ContainerSize } from './types';

/** Money at the start of a new game: Rp 1 trillion (GDD 5.2). */
export const STARTING_MONEY = 1_000_000_000_000;

/**
 * Build prices per m² (GDD 5.2.1). A concrete quay of about 30 m wide at
 * Rp 10 million per m² is Rp 300 million per meter of quay.
 */
export const BUILD_COST: BuildCosts = {
  testBoxPerM2: 1_000_000, // test object of the design mode (Task 10)
  quayPerM2: 10_000_000, // concrete quay deck on piles
  trestlePerM2: 8_000_000, // concrete bridge on piles
  yardPerM2: 1_500_000, // heavy-duty paving, drainage, slot lines
  roadPerM2: 800_000, // rigid concrete road
  gatePerM2: 12_000_000, // canopy, booths, lanes (one fixed size, so in effect one price)
};

/** Price of one unit of equipment, and what it costs per hour while running (fuel, power). */
export interface EquipmentPrice {
  price: number;
  opCostPerHour: number;
}

/**
 * Equipment prices by item id in src/data/equipment.json (GDD 5.2.2 and
 * 5.2.3). Running cost is fuel and power only: wages are not in the MVP
 * (GDD 10.3). It is paid while the unit is working or on its way.
 */
export const EQUIPMENT_PRICES: Readonly<Record<string, EquipmentPrice>> = {
  'hmc-lhm-420': { price: 80_000_000_000, opCostPerHour: 1_100_000 },
  'rtg-6-1': { price: 30_000_000_000, opCostPerHour: 400_000 },
  'reach-stacker-45': { price: 7_000_000_000, opCostPerHour: 300_000 },
  'terminal-truck': { price: 1_500_000_000, opCostPerHour: 150_000 },
  'tug-asd-28': { price: 50_000_000_000, opCostPerHour: 4_500_000 },
};

const NO_PRICE: EquipmentPrice = { price: 0, opCostPerHour: 0 };

/** The price of an equipment item, or 0 for an unknown one. */
export function equipmentPrice(equipmentId: string): EquipmentPrice {
  return EQUIPMENT_PRICES[equipmentId] ?? NO_PRICE;
}

/** What the terminal charges its customers (GDD 5.1, income in the MVP). */
export const TARIFFS = {
  /** Stevedoring: per container taken off or put on board, by size. */
  stevedoringPerBox: { 20: 1_100_000, 40: 1_650_000 } as Readonly<Record<ContainerSize, number>>,
  /** Storage: per TEU per started day in the yard, after the free days. */
  storagePerTeuDay: 30_000,
  /** The first days in the yard are free. */
  storageFreeDays: 2,
  /** Berth fee (dockage): per meter of ship length per started hour at the quay. */
  berthPerMeterHour: 4_500,
} as const;
