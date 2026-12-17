// Access to the prices and tariffs (Task 20, GDD 5.1 and 5.2). No numbers
// here: they are all in src/data/prices.json (type PricesData in types.ts),
// loaded by sim/prices.ts and sent to the UI in FullState.prices.
//
// Used by the sim and the UI, so this file must not import Three.js,
// React, or touch the DOM.
import type { EquipmentPrice, PricesData } from './types';

const NO_PRICE: EquipmentPrice = { price: 0, opCostPerHour: 0, servicePrice: 0, repairPrice: 0 };

/** The price of an equipment item (id in equipment.json), or 0 for an unknown one. */
export function equipmentPrice(prices: PricesData, equipmentId: string): EquipmentPrice {
  return prices.equipment[equipmentId] ?? NO_PRICE;
}
